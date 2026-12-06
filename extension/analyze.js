// Runs analyses in the background worker, so they outlive the side panel: it
// closes on unrelated tabs. Progress and results go to chrome.storage.session.
// With the reader's own keys the worker calls Zhihu and DeepSeek itself;
// otherwise the hosted service does.
import { API_BASE } from "./config.js";
import { DEFAULT_MODEL, DEFAULT_REASONING_EFFORT } from "./core/model.js";
import { createAnalyzer, runAnalysis } from "./core/pipeline.js";
import { ANALYSIS, ERROR, idsUnder, PENDING } from "./session.js";
import { loadOwnKeys } from "./settings.js";

const store = chrome.storage.session;

/** Questions this worker is analyzing right now. */
const running = new Set();

// A new worker has nothing in flight, so pending marks left in storage belong
// to a worker Chrome stopped mid-request (for example after 30 s without a
// response). Report those as interrupted before taking new requests.
const ready = store.get(null).then((items) => {
	const ids = idsUnder(items, PENDING);
	if (ids.length === 0) return;
	return Promise.all([
		store.set(
			Object.fromEntries(ids.map((id) => [ERROR + id, "分析被中断，请重试。"])),
		),
		store.remove(ids.map((id) => PENDING + id)),
	]);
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

async function requestHosted(questionId, questionTitle) {
	let response;
	try {
		response = await fetch(`${API_BASE}/api/analyze`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ questionId, questionTitle }),
		});
	} catch {
		throw new Error(`无法连接分析服务（${API_BASE}），请确认后端已启动。`);
	}
	const body = await response.json().catch(() => null);
	if (!response.ok) {
		throw new Error(
			body?.error?.message ?? `分析服务返回错误（HTTP ${response.status}）。`,
		);
	}
	// A backend started before the extension was updated returns an older shape.
	if (!Array.isArray(body?.judgment) || !body.analyzedAt) {
		throw new Error("分析服务版本过旧，请重启后端（npm start）后重试。");
	}
	return body;
}
