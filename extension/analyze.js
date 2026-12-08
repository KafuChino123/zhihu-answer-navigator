// Runs analyses in the background worker, so they outlive the side panel: it
// closes on unrelated tabs. Progress and results go to chrome.storage.session.
// With the reader's own keys the worker calls Zhihu and DeepSeek itself;
// otherwise the hosted service does.

import { clearAccount, loadAccount, saveHistory } from "./account.js";
import { API_BASE } from "./config.js";
import { askFollowUp, FOLLOW_UP_HISTORY } from "./core/follow-up.js";
import { readLines } from "./core/lines.js";
import { DEFAULT_MODEL, DEFAULT_REASONING_EFFORT } from "./core/model.js";
import { analyzeSample, createAnalyzer, runAnalysis } from "./core/pipeline.js";
import { STORY_TASKS } from "./core/story.js";
import { judgeSuitability } from "./core/suitability.js";
import { renumberTurn } from "./reply-text.js";
import {
	ANALYSIS,
	ERROR,
	FOLLOW_UP,
	followUpKey,
	PENDING,
	questionKey,
	questionKeyName,
	withQuestionLock,
} from "./session.js";
import { loadOwnKeys } from "./settings.js";

const store = chrome.storage.session;

/** Questions this worker is analyzing right now. */
const running = new Set();

// A new worker has nothing in flight, so pending marks left in storage belong
// to a worker Chrome stopped mid-request (for example after 30 s without a
// response). Report those as interrupted before taking new requests.
const ready = store.get(null).then(async (items) => {
	const pendingKeys = [];
	const interrupted = {};
	for (const [key, value] of Object.entries(items)) {
		const name = questionKeyName(key);
		if (name.startsWith(PENDING)) {
			pendingKeys.push(key);
			const prefix = key.slice(0, key.length - name.length);
			interrupted[prefix + ERROR + name.slice(PENDING.length)] =
				"分析被中断，请重试。";
		}
		if (name.startsWith(FOLLOW_UP) && value.pending) {
			const { pending, ...chat } = value;
			interrupted[key] = {
				...chat,
				failed: { ...pending, message: "追问被中断，请重试。" },
			};
		}
	}
	if (Object.keys(interrupted).length > 0) await store.set(interrupted);
	if (pendingKeys.length > 0) await store.remove(pendingKeys);
});

/** @param {{ questionId: string, title?: string }} question */
export async function analyze({ questionId, title }, accountId) {
	const account = await loadAccount();
	if (account?.profile.hash_id !== accountId) return;
	const analysisKey = questionKey(accountId, ANALYSIS + questionId);
	const pendingKey = questionKey(accountId, PENDING + questionId);
	const errorKey = questionKey(accountId, ERROR + questionId);
	const chatKey = questionKey(accountId, followUpKey(questionId));
	if (running.has(analysisKey)) return;
	running.add(analysisKey);
	try {
		await ready;
		const previous = await withQuestionLock(accountId, async () => {
			const { [analysisKey]: entry } = await store.get(analysisKey);
			await store.set({ [pendingKey]: { title } });
			await store.remove(errorKey);
			// With a result already shown, the reader asked to analyze again.
			return entry;
		});
		try {
			const ownKeys = await loadOwnKeys();
			const result = ownKeys
				? await analyzeOwn(
						ownKeys,
						{ questionId, questionTitle: title },
						previous,
					)
				: await requestHosted(questionId, title, Boolean(previous), account);
			const entry = {
				questionId,
				title,
				analyzedAt: result.analyzedAt,
				ownKeys: Boolean(ownKeys),
				result,
			};
			await store.set({ [analysisKey]: entry });
			const { [chatKey]: chat } = await store.get(chatKey);
			await saveHistory(account, entry, chat);
		} catch (error) {
			await store.set({ [errorKey]: error.message });
		}
	} finally {
		running.delete(analysisKey);
		await store.remove(pendingKey);
	}
}

/**
 * Analyze with the reader's own keys. Analyzing again reuses the answers the
 * last analysis read, like the hosted backend does, so it spends no Zhihu call.
 */
function analyzeOwn(ownKeys, question, previous) {
	const analyzer = createAnalyzer({
		...ownKeys,
		model: DEFAULT_MODEL,
		reasoningEffort: DEFAULT_REASONING_EFFORT,
	});
	return previous?.result.provenance === "live"
		? analyzeSample(analyzer, question, previous.result.answers)
		: runAnalysis(analyzer, question);
}

/** How often a streaming reply is saved for the panel to show. */
const PROGRESS_INTERVAL_MS = 80;

/**
 * Run a turn against the saved analysis, even if the reader switches tabs or
 * closes the panel. The reply is saved as it streams in.
 */
export async function followUp(
	{ questionId, analyzedAt, question, answerId, quote, author, webSearch },
	accountId,
) {
	const account = await loadAccount();
	if (account?.profile.hash_id !== accountId) {
		throw new Error("知乎账号已切换，请重新发起追问。");
	}
	const key = questionKey(accountId, followUpKey(questionId));
	if (running.has(key)) return;
	running.add(key);
	try {
		await ready;
		const analysisKey = questionKey(accountId, ANALYSIS + questionId);
		// Authors only label the quotes for the reader; the model never sees them.
		const asked = { question, answerId, author, quote, webSearch, analyzedAt };
		const { entry, current, turns, answers } = await withQuestionLock(
			accountId,
			async () => {
				const { [analysisKey]: entry, [key]: chat } = await store.get([
					analysisKey,
					key,
				]);
				if (
					!entry ||
					entry.analyzedAt !== analyzedAt ||
					entry.result.provenance !== "live"
				) {
					throw new Error("请先分析当前问题，再继续追问。");
				}
				const turns = chat?.turns ?? [];
				const current = entry.result.answers;
				// Earlier analyses' answers stay only while a turn still cites them.
				const answers = Object.fromEntries([
					...turns.map((turn) => [
						turn.analyzedAt,
						chat.answers[turn.analyzedAt],
					]),
					[
						analyzedAt,
						current.map(({ id, url, excerpt }) => ({ id, url, excerpt })),
					],
				]);
				await store.set({
					[key]: { turns, answers, pending: { ...asked, text: "" } },
				});
				return { entry, current, turns, answers };
			},
		);
		const save = (text, web) =>
			store.set({
				[key]: { turns, answers, pending: { ...asked, text, web } },
			});
		try {
			const request = {
				questionId,
				analyzedAt,
				...asked,
				// Turns from before a reanalysis are put in the current analysis's numbering.
				turns: turns
					.slice(-FOLLOW_UP_HISTORY)
					.map((turn) =>
						turn.analyzedAt === analyzedAt
							? turn
							: renumberTurn(turn, answers[turn.analyzedAt], current),
					),
			};
			const events = entry.ownKeys
				? await streamWithOwnKey(entry.result, request)
				: streamHosted(request, account);
			let text = "";
			let truncated = false;
			/** The searches run, then the cited supplement or why there is none. */
			let web;
			let savedAt = 0;
			for await (const event of events) {
				switch (event.type) {
					case "delta":
						text += event.text;
						break;
					case "search":
						web ??= { queries: [] };
						web.queries.push(...event.queries);
						break;
					case "web_done":
						web.text = event.text;
						web.citations = event.citations;
						web.truncated = event.truncated;
						break;
					case "web_failed":
						web.error = event.message;
						break;
					case "done":
						truncated = event.truncated;
						break;
				}
				if (Date.now() - savedAt >= PROGRESS_INTERVAL_MS) {
					savedAt = Date.now();
					await save(text, web);
				}
			}
			text = text.trim();
			// The supplement keeps its spacing: citation offsets count from its start.
			if (!text && !web?.text?.trim()) {
				throw new Error(web?.error ?? "模型没有返回回复，请重试。");
			}
			const completed = {
				turns: [...turns, { ...asked, reply: { text, truncated, web } }],
				answers,
			};
			await store.set({ [key]: completed });
			await saveHistory(account, entry, completed);
		} catch (error) {
			await store.set({
				[key]: { turns, answers, failed: { ...asked, message: error.message } },
			});
		}
	} finally {
		running.delete(key);
	}
}

async function streamWithOwnKey(analysis, request) {
	const keys = await loadOwnKeys();
	if (!keys?.deepseekApiKey) {
		throw new Error("请在设置中恢复 DeepSeek API Key，再继续追问。");
	}
	return askFollowUp(
		{
			apiKey: keys.deepseekApiKey,
			model: DEFAULT_MODEL,
			reasoningEffort: DEFAULT_REASONING_EFFORT,
		},
		analysis,
		request,
	);
}

/**
 * 先别看原文: judge which answers are firsthand decision stories, with the
 * reader's own DeepSeek key if set, otherwise on the hosted service.
 * @param {import("./core/suitability.js").SuitabilityRequest} request
 * @returns {Promise<import("./core/suitability.js").Judgment[]>}
 */
export async function judgeStories(request) {
	const keys = await loadOwnKeys();
	if (keys) {
		if (!keys.deepseekApiKey) throw new Error("设置中缺少 DeepSeek API Key");
		return judgeSuitability(
			{
				apiKey: keys.deepseekApiKey,
				model: DEFAULT_MODEL,
				reasoningEffort: DEFAULT_REASONING_EFFORT,
			},
			request,
		);
	}
	let body;
	try {
		body = await postHosted("/api/suitability", request);
	} catch (error) {
		// A backend deployed before this feature has no such route.
		if (/HTTP 404/.test(error.message)) {
			throw new Error("分析服务尚未更新，暂不支持 AI 判断", { cause: error });
		}
		throw error;
	}
	const judgments = body?.judgments;
	if (
		!Array.isArray(judgments) ||
		judgments.some(
			(j) => typeof j?.answerId !== "string" || typeof j.suitable !== "boolean",
		)
	) {
		throw new Error("分析服务返回的判断无法读取");
	}
	return judgments;
}

/**
 * One of 先别看原文's AI steps (see core/story.js), with the reader's own
 * DeepSeek key if set, otherwise on the hosted service.
 * @param {keyof typeof STORY_TASKS} task
 * @param {object} request
 */
export async function runStoryTask(task, request) {
	const keys = await loadOwnKeys();
	if (keys) {
		if (!keys.deepseekApiKey) throw new Error("设置中缺少 DeepSeek API Key");
		return STORY_TASKS[task].run(
			{
				apiKey: keys.deepseekApiKey,
				model: DEFAULT_MODEL,
				reasoningEffort: DEFAULT_REASONING_EFFORT,
			},
			request,
		);
	}
	try {
		const body = await postHosted(`/api/story/${task}`, request);
		if (body?.result === undefined)
			throw new Error("分析服务返回的结果无法读取");
		return body.result;
	} catch (error) {
		if (/HTTP 404/.test(error.message)) {
			throw new Error("分析服务尚未更新，暂不支持这一步", { cause: error });
		}
		throw error;
	}
}

/** The hosted reply streams as one JSON event per line. */
async function* streamHosted(request, account) {
	const response = await sendHosted("/api/follow-up", request, account);
	try {
		for await (const line of readLines(response.body)) {
			if (!line.trim()) continue;
			const event = JSON.parse(line);
			if (event.type === "error") throw new Error(event.message);
			yield event;
		}
	} catch (cause) {
		if (cause instanceof SyntaxError || cause.name === "TypeError") {
			throw new Error("追问连接中断，请重试。", { cause });
		}
		throw cause;
	}
}

/** fresh asks the backend for a new analysis instead of the one it cached. */
async function requestHosted(questionId, questionTitle, fresh, account) {
	const body = await postHosted(
		"/api/analyze",
		{ questionId, questionTitle, fresh },
		account,
	);
	// A backend started before the extension was updated returns an older shape.
	if (!Array.isArray(body?.judgment) || !body.analyzedAt) {
		throw new Error("分析服务版本过旧，请重启后端（npm start）后重试。");
	}
	return body;
}

async function postHosted(path, payload, account) {
	const body = await (await sendHosted(path, payload, account))
		.json()
		.catch(() => null);
	if (!body) throw new Error("分析服务返回了无法读取的结果。");
	return body;
}

/** POST to the hosted service; failures carry its reader-facing message. */
async function sendHosted(path, payload, account) {
	let response;
	try {
		response = await fetch(`${API_BASE}${path}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				...(account ? { Authorization: `Bearer ${account.token}` } : {}),
			},
			body: JSON.stringify(payload),
		});
	} catch {
		throw new Error(`无法连接分析服务（${API_BASE}），请确认后端已启动。`);
	}
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		if (account && body?.error?.code === "account_auth") {
			await clearAccount(account.token, body.error.message);
		}
		throw new Error(
			body?.error?.message ?? `分析服务返回错误（HTTP ${response.status}）。`,
		);
	}
	return response;
}
