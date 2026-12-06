import { API_BASE } from "./config.js";
import { cleanQuestionTitle, parseQuestionId } from "./question.js";
import { el, renderAnalysis, typeLabel } from "./render.js";

const STORAGE_PREFIX = "analysis:";

const questionEl = document.getElementById("question");
const analyzeButton = document.getElementById("analyze");
const analyzedAtEl = document.getElementById("analyzed-at");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");
const historyEl = document.getElementById("history");
const historyList = document.getElementById("history-list");

/**
 * Completed analyses by question ID, mirrored from chrome.storage.session so
 * they survive tab switches and panel reloads until the browser closes.
 * @type {Map<string, { questionId: string, title?: string, analyzedAt: number, result: object }>}
 */
const analyses = new Map();
/** Questions this panel is analyzing right now: ID → title. */
const pending = new Map();
/** The last failure per question, until it is analyzed again. */
const errors = new Map();

/** Where the reader left each question: question ID → its analysis time and view. */
const views = new Map();

/** @type {{ id: string, title?: string } | null} */
let current = null;
let shownEntry;
/** The panel is shared by all tabs in its window and follows the active one. */
const windowId = (await chrome.windows.getCurrent()).id;
let activeTab;
let refreshSeq = 0;

async function refresh() {
	const seq = ++refreshSeq;
	const [tab] = await chrome.tabs.query({ active: true, windowId });
	if (seq !== refreshSeq) return;
	activeTab = tab;
	const id = parseQuestionId(tab?.url);
	current = id ? { id, title: cleanQuestionTitle(tab.title) } : null;
	render();
}

async function analyze() {
	if (!current || pending.has(current.id)) return;
	const question = current;
	pending.set(question.id, question.title);
	errors.delete(question.id);
	render();
	try {
		const result = await requestAnalysis(question);
		const entry = {
			questionId: question.id,
			title: question.title,
			analyzedAt: Date.now(),
			result,
		};
		await chrome.storage.session.set({
			[STORAGE_PREFIX + question.id]: entry,
		});
		analyses.set(question.id, entry);
	} catch (error) {
		errors.set(question.id, error.message);
	} finally {
		pending.delete(question.id);
		render();
	}
}

async function requestAnalysis({ id, title }) {
	let response;
	try {
		response = await fetch(`${API_BASE}/api/analyze`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ questionId: id, questionTitle: title }),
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
	if (!Array.isArray(body?.judgment) || !body.certainty) {
		throw new Error("分析服务版本过旧，请重启后端（npm start）后重试。");
	}
	return body;
}

function render() {
	renderCurrent();
	renderHistory();
}

function renderCurrent() {
	if (!current) {
		questionEl.replaceChildren(
			el("p", { className: "hint" }, "请在当前标签页打开一个知乎问题页面。"),
		);
		analyzeButton.hidden = true;
		analyzedAtEl.textContent = "";
		setStatus();
		showEntry(undefined);
		return;
	}

	const entry = analyses.get(current.id);
	const busy = pending.has(current.id);
	const error = errors.get(current.id);
	questionEl.replaceChildren(
		el("p", { className: "label" }, "当前问题"),
		el("h2", {}, entry?.title ?? current.title ?? `问题 ${current.id}`),
	);
	analyzeButton.hidden = false;
	analyzeButton.disabled = busy;
	analyzeButton.textContent = entry
		? "重新分析"
		: error
			? "重试"
			: "分析这道题";
	analyzeButton.classList.toggle("secondary", Boolean(entry));
	analyzedAtEl.textContent =
		entry && !busy ? `分析于 ${formatTime(entry.analyzedAt)}` : "";
	if (busy) {
		setStatus("正在读取回答摘要并分析……");
	} else {
		setStatus(error, true);
	}
	showEntry(entry);
	resultEl.classList.toggle("stale", busy);
}

/**
 * Rebuild the result only when it changes, so open sections stay open. Each
 * question keeps its scroll position and expanded sections across tab switches.
 */
function showEntry(entry) {
	if (entry === shownEntry) return;
	if (shownEntry) {
		views.set(shownEntry.questionId, {
			analyzedAt: shownEntry.analyzedAt,
			view: captureView(),
		});
	}
	shownEntry = entry;
	resultEl.replaceChildren(...(entry ? renderAnalysis(entry.result) : []));
	const saved = entry && views.get(entry.questionId);
	// A fresh analysis of the question starts at the top.
	restoreView(
		saved && saved.analyzedAt === entry.analyzedAt
			? saved.view
			: { scrollTop: 0, open: [] },
	);
}

/** The reader's place in the result: scroll offset and expanded sections. */
function captureView() {
	return {
		scrollTop: document.scrollingElement.scrollTop,
		open: [...resultEl.querySelectorAll("details")].flatMap((details, i) =>
			details.open ? [i] : [],
		),
	};
}

function restoreView({ scrollTop, open }) {
	const details = resultEl.querySelectorAll("details");
	for (const i of open) details[i].open = true;
	document.scrollingElement.scrollTop = scrollTop;
}

function renderHistory() {
	const ids = new Set([...pending.keys(), ...analyses.keys()]);
	ids.delete(current?.id);
	const items = [...ids]
		.map((id) => ({ id, entry: analyses.get(id), busy: pending.has(id) }))
		.sort(
			(a, b) =>
				b.busy - a.busy ||
				(b.entry?.analyzedAt ?? 0) - (a.entry?.analyzedAt ?? 0),
		);
	historyEl.hidden = items.length === 0;
	historyList.replaceChildren(
		...items.map(({ id, entry, busy }) =>
			el(
				"li",
				{},
				el(
					"button",
					{
						type: "button",
						className: "history-item",
						onclick: () => openQuestion(id),
					},
					el(
						"span",
						{ className: "history-title" },
						entry?.title ?? pending.get(id) ?? `问题 ${id}`,
					),
					el(
						"span",
						{ className: "history-meta" },
						busy
							? "分析中……"
							: `${typeLabel(entry.result.type)} · ${formatTime(entry.analyzedAt)}`,
					),
				),
			),
		),
	);
}

/** Focus a tab already showing the question, or open one. */
async function openQuestion(id) {
	const url = `https://www.zhihu.com/question/${id}`;
	const existing = (await chrome.tabs.query({ url: `${url}*` })).find(
		(candidate) => parseQuestionId(candidate.url) === id,
	);
	if (!existing) {
		await chrome.tabs.create({ url });
		return;
	}
	await chrome.tabs.update(existing.id, { active: true });
	await chrome.windows.update(existing.windowId, { focused: true });
}

/**
 * Show an answer in the question's own tab. The answer page belongs to the same
 * question, so the panel keeps showing this analysis where the reader left it.
 */
function openAnswer(url) {
	return chrome.tabs.update(activeTab.id, { url });
}

function setStatus(message, isError = false) {
	statusEl.hidden = !message;
	statusEl.textContent = message ?? "";
	statusEl.classList.toggle("error", isError);
}

const formatTime = (time) =>
	new Date(time).toLocaleTimeString("zh-CN", {
		hour: "2-digit",
		minute: "2-digit",
	});

for (const [key, entry] of Object.entries(
	await chrome.storage.session.get(null),
)) {
	if (key.startsWith(STORAGE_PREFIX)) analyses.set(entry.questionId, entry);
}
chrome.storage.session.onChanged.addListener((changes) => {
	for (const [key, { newValue }] of Object.entries(changes)) {
		if (!key.startsWith(STORAGE_PREFIX)) continue;
		const id = key.slice(STORAGE_PREFIX.length);
		if (newValue) analyses.set(id, newValue);
		else analyses.delete(id);
	}
	render();
});
analyzeButton.addEventListener("click", analyze);
resultEl.addEventListener("click", (event) => {
	const link = event.target.closest("a[href]");
	// Modified and middle clicks keep the browser's own new-tab behavior.
	if (!link || event.button !== 0) return;
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	openAnswer(link.href);
});
chrome.tabs.onActivated.addListener((info) => {
	if (info.windowId === windowId) refresh();
});
chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
	if (tab.active && tab.windowId === windowId && (change.url || change.title))
		refresh();
});
refresh();
