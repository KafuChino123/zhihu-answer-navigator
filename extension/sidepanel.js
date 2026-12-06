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
const autoOpenInput = document.getElementById("auto-open");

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

/** @type {{ id: string, title?: string } | null} */
let current = null;
let shownEntry;
/** The tab this panel belongs to: Chrome opens a tab's panel while it is active. */
const [ownTab] = await chrome.tabs.query({ active: true, currentWindow: true });

function showTab(tab) {
	const id = parseQuestionId(tab.url);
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
		el("h2", {}, current.title ?? entry?.title ?? `问题 ${current.id}`),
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
		setStatus("正在读取回答摘要并归纳……切换标签页不会中断分析。");
	} else {
		setStatus(error, true);
	}
	showEntry(entry);
	resultEl.classList.toggle("stale", busy);
}

/** Rebuild the result only when it changes, so open sections stay open. */
function showEntry(entry) {
	if (entry === shownEntry) return;
	shownEntry = entry;
	resultEl.replaceChildren(...(entry ? renderAnalysis(entry.result) : []));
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
/** Show the question in its tab, opening one if needed, with its panel open. */
async function openQuestion(id) {
	const url = `https://www.zhihu.com/question/${id}`;
	const existing = (await chrome.tabs.query({ url: `${url}*` })).find(
		(candidate) => parseQuestionId(candidate.url) === id,
	);
	const tab = existing
		? await chrome.tabs.update(existing.id, { active: true })
		: await chrome.tabs.create({ url });
	await chrome.windows.update(tab.windowId, { focused: true });
	// A new tab has no panel configured yet; open() needs one, within this click.
	await chrome.sidePanel.setOptions({
		tabId: tab.id,
		path: "sidepanel.html",
		enabled: true,
	});
	await chrome.sidePanel.open({ tabId: tab.id });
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
autoOpenInput.checked =
	(await chrome.storage.local.get("autoOpen")).autoOpen === true;
autoOpenInput.addEventListener("change", () =>
	chrome.storage.local.set({ autoOpen: autoOpenInput.checked }),
);
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
	if (tabId === ownTab.id && (change.url || change.title)) showTab(tab);
});
showTab(ownTab);
