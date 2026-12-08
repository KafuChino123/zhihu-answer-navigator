import { createAccountPanel } from "./account-panel.js";
import { createFollowUpPanel } from "./follow-up-panel.js";
import { createHistoryPanel, formatWhen } from "./history-panel.js";
import {
	cleanQuestionTitle,
	parseAnswerId,
	parseQuestionId,
} from "./question.js";
import { createReadingPanel } from "./reading-panel.js";
import { el, renderAnalysis } from "./render.js";
import {
	ANALYSIS,
	ERROR,
	followUpKey,
	PAGE_QUOTE,
	PENDING,
	questionKey,
	questionKeyName,
	questionState,
	READING,
	VIEW,
} from "./session.js";
import {
	AUTO_ANALYZE,
	loadAutoAnalyze,
	loadFontSize,
	normalizeAutoAnalyze,
	normalizeFontSize,
	PANEL_FONT_SIZE,
} from "./settings.js";

const TOP = { scrollTop: 0, open: [] };
/** Offered off question pages, so a new reader can try the panel at once. */
const SAMPLE_QUESTION = { id: "386853553", title: "年轻人还有必要买房吗？" };
/** Browsers known to title the side panel with the extension's icon and name. */
const TITLED_PANEL_BRANDS = new Set(["Google Chrome", "Microsoft Edge"]);

document.querySelector(".brand").hidden = navigator.userAgentData.brands.some(
	({ brand }) => TITLED_PANEL_BRANDS.has(brand),
);

const questionEl = document.getElementById("question");
const analyzeButton = document.getElementById("analyze");
const analyzedAtEl = document.getElementById("analyzed-at");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");

/**
 * Mirror of chrome.storage.session (see session.js). It outlives the panel, so
 * results, running analyses and the reader's place survive closing it.
 */
const store = await chrome.storage.session.get(null);
let historyAccountId;
const historyKey = (key) => questionKey(historyAccountId, key);

/** @type {{ id: string, answerId: string | null, title?: string } | null} */
let current = null;
let shownEntry;
/** The panel is shared by all tabs in its window and follows the active one. */
const windowId = (await chrome.windows.getCurrent()).id;
let activeTab;
let refreshSeq = 0;
/** The question the panel opened on, until the panel moves on or analyzes it. */
let openedOn;
/** A question sent for analysis that the background has not marked pending yet. */
let starting;
/** Set when the active tab moves on, until the panel shows the new page or closes. */
let switching = false;
let favoriteTab;
/**
 * Tabs the panel sent to a web search source, with the question they came
 * from. Until such a tab is back on a question page, the panel stays on that
 * question rather than closing.
 */
const awayFrom = new Map();
/** Set while the reader looks at the home view's 分析记录 over a question. */
let browsingHistory = false;
const historyButton = document.getElementById("open-history");
const followUp = createFollowUpPanel(
	(entry, question, asked) =>
		chrome.runtime.sendMessage({
			type: "follow-up",
			accountId: historyAccountId,
			request: {
				questionId: entry.questionId,
				analyzedAt: entry.analyzedAt,
				question,
				...asked,
			},
		}),
	// A tab opened before the extension loaded has no content script to ask.
	(answerId) =>
		chrome.tabs
			.sendMessage(activeTab.id, { type: "answer-author", answerId })
			.catch(() => null),
);
document.body.append(followUp.dock, followUp.selectionAction);
const reading = createReadingPanel({
	send: (message) => chrome.runtime.sendMessage(message),
	openAnswer: (url) => openInTab(url),
});
resultEl.before(reading.section);
const accountPanel = createAccountPanel(
	(url, analyzable) => {
		awayFrom.delete(activeTab.id);
		favoriteTab = analyzable ? activeTab.id : undefined;
		chrome.tabs.update(activeTab.id, { url });
	},
	(accountId) => {
		if (accountId === historyAccountId) return;
		historyAccountId = accountId;
		starting = undefined;
		render();
	},
);
const history = createHistoryPanel({
	readStore: () => questionState(store, historyAccountId),
	currentId: () => current?.id,
	isConnected: accountPanel.isConnected,
	open: openQuestion,
	back: () => browseHistory(false),
});

chrome.storage.session.onChanged.addListener((changes) => {
	const keys = Object.keys(changes);
	for (const key of keys) {
		const { newValue } = changes[key];
		if (newValue === undefined) delete store[key];
		else store[key] = newValue;
	}
	// Saved views only matter when a result is rebuilt.
	if (!keys.every((key) => questionKeyName(key).startsWith(VIEW))) render();
});

/**
 * Show the active tab's question. While the panel follows the tab to another
 * page, close it instead of showing a page that has none.
 */
async function refresh() {
	const seq = ++refreshSeq;
	const [tab] = await chrome.tabs.query({ active: true, windowId });
	if (seq !== refreshSeq) return;
	activeTab = tab;
	const url = tab?.pendingUrl ?? tab?.url;
	const id = parseQuestionId(url);
	if (id) awayFrom.delete(tab.id);
	current = id
		? { id, answerId: parseAnswerId(url), title: cleanQuestionTitle(tab.title) }
		: (awayFrom.get(tab?.id) ?? null);
	if (!current && favoriteTab === tab?.id) {
		if (tab.status !== "complete") return;
		const candidates = await chrome.tabs
			.sendMessage(tab.id, { type: "favorite-question-url" })
			.catch(() => []);
		if (seq !== refreshSeq) return;
		const canonical = candidates.find((candidate) =>
			parseQuestionId(candidate),
		);
		if (canonical) {
			await chrome.tabs.update(tab.id, { url: canonical });
			return;
		}
		favoriteTab = undefined;
		render();
		setStatus("无法识别这条收藏对应的问题，请打开问题页面后再分析。", true);
		return;
	}
	if (openedOn === undefined) openedOn = current?.id ?? null;
	if (switching && !current) {
		await chrome.sidePanel.close({ windowId });
		return;
	}
	// Only the page the switch led to ends it: a render on a storage change
	// meanwhile would show the last page's question and keep the panel open.
	switching = false;
	document.body.classList.remove("switching");
	autoAnalyze(tab);
	render();
}

/**
 * Analyze the question shown, unless it has a result, a failure or a run of
 * its own. In "on-open" mode only the question the panel opened on qualifies.
 */
function autoAnalyze(tab) {
	if (current?.id !== openedOn) openedOn = null;
	// A page still loading may show the previous page's title.
	if (!current || tab.status !== "complete") return;
	const favorite = favoriteTab === tab.id;
	if (favorite) favoriteTab = undefined;
	if (!favorite && autoAnalyzeMode === "on-open" && current.id !== openedOn)
		return;
	openedOn = null;
	const id = current.id;
	if (starting === id) return;
	if ([ANALYSIS, ERROR, PENDING].some((key) => historyKey(key + id) in store))
		return;
	analyze();
}

/**
 * Follow the active tab to another page, and close when it is not a question
 * page. The prompt on question pages offers to reopen the panel. The panel
 * blanks until it knows the new page, so the last tab's question never shows
 * over another page.
 */
function follow() {
	switching = true;
	browsingHistory = false;
	document.body.classList.add("switching");
	return refresh();
}

/** The background worker runs the analysis, so closing the panel keeps it going. */
function analyze() {
	if (!current) return;
	const { id, title } = current;
	const accountId = historyAccountId;
	starting = id;
	chrome.runtime
		.sendMessage({
			type: "analyze",
			accountId,
			question: { questionId: id, title },
		})
		.catch((error) => {
			// The background never got the request, so nothing else reports it.
			if (accountId === historyAccountId && starting === id)
				starting = undefined;
			chrome.storage.session.set({
				[questionKey(accountId, ERROR + id)]: `分析没能开始：${error.message}`,
			});
		});
}

function render() {
	renderCurrent();
	const overQuestion = browsingHistory && Boolean(current);
	document.body.classList.toggle("browsing-history", overQuestion);
	historyButton.ariaPressed = String(overQuestion);
	history.render(!current || browsingHistory);
}

/**
 * Switch between the current question and the home view's 分析记录. The
 * question's place is saved on the way out and restored on the way back.
 */
function browseHistory(show) {
	if (show) {
		clearTimeout(saveTimer);
		saveView();
	}
	browsingHistory = show;
	render();
	document.scrollingElement.scrollTop =
		show || !shownEntry
			? 0
			: (store[historyKey(VIEW + shownEntry.questionId)]?.scrollTop ?? 0);
}

function renderCurrent() {
	if (!current) {
		questionEl.replaceChildren(
			el("p", { className: "hint" }, "请在当前标签页打开一个知乎问题页面。"),
			el(
				"p",
				{ className: "hint" },
				"或者先试试示例：",
				el(
					"button",
					{
						type: "button",
						className: "link-button",
						onclick: () => openQuestion(SAMPLE_QUESTION.id),
					},
					SAMPLE_QUESTION.title,
				),
			),
		);
		analyzeButton.hidden = true;
		analyzedAtEl.textContent = "";
		setStatus();
		reading.render({});
		showEntry(undefined);
		followUp.render(undefined);
		return;
	}

	const entry = store[historyKey(ANALYSIS + current.id)];
	const pending = historyKey(PENDING + current.id) in store;
	if (pending) starting = undefined;
	const busy = pending || starting === current.id;
	const error = store[historyKey(ERROR + current.id)];
	questionEl.replaceChildren(
		el("p", { className: "label" }, "当前问题"),
		el("h2", {}, entry?.title ?? current.title ?? `问题 ${current.id}`),
	);
	// Until the page loads, the tab title may still be the previous page's.
	analyzeButton.hidden = busy || activeTab.status !== "complete";
	analyzeButton.textContent = entry
		? "重新分析"
		: error
			? "重试"
			: "分析这个问题";
	analyzedAtEl.textContent =
		entry && !busy ? `分析于 ${formatWhen(entry.analyzedAt)}` : "";
	if (busy) {
		setStatus("正在读取回答摘要并分析……");
	} else {
		setStatus(error, true);
	}
	showEntry(entry);
	reading.render({
		tabId: activeTab.id,
		questionId: current.id,
		state: store[READING + activeTab.id],
	});
	const answers = entry?.result.answers ?? [];
	const findAnswer = (id) =>
		id
			? answers.find(
					(answer) => answer.id === id || parseAnswerId(answer.url) === id,
				)
			: undefined;
	followUp.render(
		entry,
		entry && store[historyKey(followUpKey(entry.questionId))],
		busy,
		findAnswer(current.answerId),
		historyAccountId,
	);
	const quoteKey = PAGE_QUOTE + activeTab.id;
	const selection = store[quoteKey];
	if (
		entry?.result.provenance === "live" &&
		selection?.questionId === current.id
	) {
		delete store[quoteKey];
		chrome.storage.session.remove(quoteKey);
		followUp.selectQuote(
			selection.quote,
			findAnswer(selection.answerId)?.id,
			selection.author,
		);
	}
	resultEl.classList.toggle("stale", busy);
}

/**
 * Rebuild the result only when it changes, so open sections stay open. Each
 * question reopens at the reader's saved scroll position and expanded sections.
 */
function showEntry(entry) {
	if (entry === shownEntry) return;
	shownEntry = entry;
	const chat =
		entry?.result.provenance === "live" ? followUp.transcript : undefined;
	resultEl.replaceChildren(
		...(entry
			? renderAnalysis(entry.result, chat, (group, i) =>
					reading.start(entry, group, i),
				)
			: []),
	);
	const saved = entry && store[historyKey(VIEW + entry.questionId)];
	// A fresh analysis of the question starts at the top.
	restoreView(entry && saved?.analyzedAt === entry.analyzedAt ? saved : TOP);
}

/** Save the reader's place in the shown result: scroll offset and expanded sections. */
function saveView() {
	if (!shownEntry || browsingHistory) return;
	const key = historyKey(VIEW + shownEntry.questionId);
	store[key] = {
		analyzedAt: shownEntry.analyzedAt,
		scrollTop: document.scrollingElement.scrollTop,
		open: [...resultEl.querySelectorAll("details")].flatMap((details, i) =>
			details.open ? [i] : [],
		),
	};
	chrome.storage.session.set({ [key]: store[key] });
}

function restoreView({ scrollTop, open }) {
	const details = resultEl.querySelectorAll("details");
	for (const i of open) details[i].open = true;
	document.scrollingElement.scrollTop = scrollTop;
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
function openInTab(url) {
	return chrome.tabs.update(activeTab.id, { url });
}

function applyFontSize(size) {
	document.documentElement.style.fontSize = `${size}px`;
}
let autoAnalyzeMode = await loadAutoAnalyze();
chrome.storage.local.onChanged.addListener((changes) => {
	if (PANEL_FONT_SIZE in changes) {
		applyFontSize(normalizeFontSize(changes[PANEL_FONT_SIZE].newValue));
	}
	if (AUTO_ANALYZE in changes) {
		autoAnalyzeMode = normalizeAutoAnalyze(changes[AUTO_ANALYZE].newValue);
		refresh();
	}
});
applyFontSize(await loadFontSize());

function setStatus(message, isError = false) {
	statusEl.hidden = !message;
	statusEl.textContent = message ?? "";
	statusEl.classList.toggle("error", isError);
}

analyzeButton.addEventListener("click", analyze);
historyButton.addEventListener("click", () => {
	if (current) browseHistory(!browsingHistory);
	else history.section.scrollIntoView({ behavior: "smooth" });
});
let saveTimer;
document.addEventListener("scroll", () => {
	clearTimeout(saveTimer);
	saveTimer = setTimeout(saveView, 150);
});
// toggle does not bubble.
resultEl.addEventListener("toggle", saveView, true);
resultEl.addEventListener("click", (event) => {
	const link = event.target.closest("a[href]");
	// Modified and middle clicks keep the browser's own new-tab behavior.
	if (!link || event.button !== 0) return;
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	if (link.closest(".chat-web")) {
		awayFrom.set(activeTab.id, { ...current, answerId: null });
	}
	openInTab(link.href);
});
chrome.tabs.onActivated.addListener((info) => {
	if (info.windowId === windowId) follow();
});
chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
	if (!tab.active || tab.windowId !== windowId) return;
	// Chrome hides the URL of pages outside host_permissions, so leaving Zhihu
	// shows up only as a load starting.
	if (change.url || change.status === "loading") follow();
	else if (change.title || change.status === "complete") refresh();
});
const settingsDialog = document.getElementById("settings-dialog");
const settingsFrame = settingsDialog.querySelector("iframe");
document.getElementById("open-settings").addEventListener("click", () => {
	settingsDialog.showModal();
	// The settings page shares this origin, so the frame can fit its height
	// once the open dialog lays it out.
	settingsFrame.style.height = `${settingsFrame.contentDocument.body.scrollHeight}px`;
});
document
	.getElementById("close-settings")
	.addEventListener("click", () => settingsDialog.close());
// Opened from the toolbar on another page, the panel stays until the tab moves on.
refresh();
