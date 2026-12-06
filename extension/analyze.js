// Runs analyses in the background worker, so they outlive the side panel: it
// closes on unrelated tabs. Progress and results go to chrome.storage.session.
// With the reader's own keys the worker calls Zhihu and DeepSeek itself;
// otherwise the hosted service does.
import { API_BASE } from "./config.js";
import { askFollowUp, FOLLOW_UP_HISTORY } from "./core/follow-up.js";
import { readLines } from "./core/lines.js";
import { DEFAULT_MODEL, DEFAULT_REASONING_EFFORT } from "./core/model.js";
import { createAnalyzer, runAnalysis } from "./core/pipeline.js";
import {
	ANALYSIS,
	ERROR,
	FOLLOW_UP,
	followUpKey,
	idsUnder,
	PENDING,
} from "./session.js";
import { loadOwnKeys } from "./settings.js";

const store = chrome.storage.session;

/** Questions this worker is analyzing right now. */
const running = new Set();

// A new worker has nothing in flight, so pending marks left in storage belong
// to a worker Chrome stopped mid-request (for example after 30 s without a
// response). Report those as interrupted before taking new requests.
const ready = store.get(null).then(async (items) => {
	const ids = idsUnder(items, PENDING);
	const interrupted = Object.fromEntries(
		Object.entries(items)
			.filter(([key, chat]) => key.startsWith(FOLLOW_UP) && chat.pending)
			.map(([key, chat]) => [
				key,
				{
					turns: chat.turns,
					failed: { ...chat.pending, message: "追问被中断，请重试。" },
				},
			]),
	);
	for (const id of ids) interrupted[ERROR + id] = "分析被中断，请重试。";
	if (Object.keys(interrupted).length > 0) await store.set(interrupted);
	if (ids.length > 0) await store.remove(ids.map((id) => PENDING + id));
});

/** @param {{ questionId: string, title?: string }} question */
export async function analyze({ questionId, title }) {
	if (running.has(questionId)) return;
	running.add(questionId);
	try {
		await ready;
		await store.set({ [PENDING + questionId]: { title } });
		await store.remove(ERROR + questionId);
		try {
			const ownKeys = await loadOwnKeys();
			const result = ownKeys
				? await runAnalysis(
						createAnalyzer({
							...ownKeys,
							model: DEFAULT_MODEL,
							reasoningEffort: DEFAULT_REASONING_EFFORT,
						}),
						{ questionId, questionTitle: title },
					)
				: await requestHosted(questionId, title);
			await store.set({
				[ANALYSIS + questionId]: {
					questionId,
					title,
					analyzedAt: result.analyzedAt,
					ownKeys: Boolean(ownKeys),
					result,
				},
			});
		} catch (error) {
			await store.set({ [ERROR + questionId]: error.message });
		}
	} finally {
		running.delete(questionId);
		await store.remove(PENDING + questionId);
	}
}

/** How often a streaming reply is saved for the panel to show. */
const PROGRESS_INTERVAL_MS = 80;

/**
 * Run a turn against the saved analysis, even if the reader switches tabs or
 * closes the panel. The reply is saved as it streams in.
 */
export async function followUp({
	questionId,
	analyzedAt,
	question,
	answerId,
	quote,
	author,
}) {
	const key = followUpKey({ questionId, analyzedAt });
	if (running.has(key)) return;
	running.add(key);
	try {
		await ready;
		const analysisKey = ANALYSIS + questionId;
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
		// Authors only label the quotes for the reader; the model never sees them.
		const asked = { question, answerId, author, quote };
		const save = (text) =>
			store.set({ [key]: { turns, pending: { ...asked, text } } });
		await save("");
		try {
			const request = {
				questionId,
				analyzedAt,
				...asked,
				turns: turns.slice(-FOLLOW_UP_HISTORY),
			};
			const events = entry.ownKeys
				? await streamWithOwnKey(entry.result, request)
				: streamHosted(request);
			let text = "";
			let truncated = false;
			let savedAt = 0;
			for await (const event of events) {
				if (event.type === "done") {
					truncated = event.truncated;
					continue;
				}
				text += event.text;
				if (Date.now() - savedAt >= PROGRESS_INTERVAL_MS) {
					savedAt = Date.now();
					await save(text);
				}
			}
			text = text.trim();
			if (!text) throw new Error("模型没有返回回复，请重试。");
			await store.set({
				[key]: {
					turns: [...turns, { ...asked, reply: { text, truncated } }],
				},
			});
		} catch (error) {
			await store.set({
				[key]: { turns, failed: { ...asked, message: error.message } },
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

/** The hosted reply streams as one JSON event per line. */
async function* streamHosted(request) {
	const response = await sendHosted("/api/follow-up", request);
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

async function requestHosted(questionId, questionTitle) {
	const body = await postHosted("/api/analyze", { questionId, questionTitle });
	// A backend started before the extension was updated returns an older shape.
	if (!Array.isArray(body?.judgment) || !body.analyzedAt) {
		throw new Error("分析服务版本过旧，请重启后端（npm start）后重试。");
	}
	return body;
}

async function postHosted(path, payload) {
	const body = await (await sendHosted(path, payload)).json().catch(() => null);
	if (!body) throw new Error("分析服务返回了无法读取的结果。");
	return body;
}

/** POST to the hosted service; failures carry its reader-facing message. */
async function sendHosted(path, payload) {
	let response;
	try {
		response = await fetch(`${API_BASE}${path}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
		});
	} catch {
		throw new Error(`无法连接分析服务（${API_BASE}），请确认后端已启动。`);
	}
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new Error(
			body?.error?.message ?? `分析服务返回错误（HTTP ${response.status}）。`,
		);
	}
	return response;
}
