import { analyze, followUp } from "./analyze.js";
import { MAX_QUOTE_LENGTH } from "./core/follow-up.js";
import { parseQuestionId } from "./question.js";
import {
	askStory,
	exitReading,
	followTab,
	forgetTab,
	nextPrimary,
	resumeReading,
	retryStory,
	revealStory,
	startReading,
} from "./reading.js";
import { PAGE_QUOTE } from "./session.js";

const OPEN_WINDOWS_KEY = "openPanelWindows";

// One panel per window: it stays put across tab switches between question
// pages and follows the active tab, so Chrome never animates it out and back
// in. It closes itself on other pages.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

async function openWindows() {
	const { [OPEN_WINDOWS_KEY]: ids = [] } =
		await chrome.storage.session.get(OPEN_WINDOWS_KEY);
	return new Set(ids);
}

async function setPanelOpen(windowId, open) {
	const ids = await openWindows();
	if (open) ids.add(windowId);
	else ids.delete(windowId);
	await chrome.storage.session.set({ [OPEN_WINDOWS_KEY]: [...ids] });
	const tabs = await chrome.tabs.query({ windowId });
	await Promise.all(tabs.map((tab) => notifyTab(tab.id)));
}

/** Ask the tab's prompt to fetch its state again. */
async function notifyTab(tabId) {
	try {
		await chrome.tabs.sendMessage(tabId, { type: "state-changed" });
	} catch (error) {
		// Tabs without the prompt (other sites, or not loaded yet) have nothing
		// to update; the prompt fetches its state when it loads.
		if (!error.message.includes("Receiving end does not exist")) throw error;
	}
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
	const tab = sender.tab;
	if (message.type === "analyze") {
		analyze(message.question, message.accountId);
		return;
	}
	if (message.type === "follow-up") {
		followUp(message.request, message.accountId).then(
			() => reply(null),
			(error) => reply(error.message),
		);
		return true;
	}
	// 先别看原文: the panel names the tab; the page's mask names itself.
	if (message.type === "reading-start") {
		startReading(message.request);
		return;
	}
	if (message.type === "reading-exit") {
		exitReading(tab?.id ?? message.tabId, message.sessionId);
		return;
	}
	if (message.type === "reading-resume" && tab) {
		resumeReading(tab.id, tab.url).then(reply);
		return true;
	}
	if (message.type === "reading-next") {
		nextPrimary(tab?.id ?? message.tabId);
		return;
	}
	// The story, played in the card over the answer on the page.
	if (message.type === "story-ask" && tab) {
		askStory(tab.id, message.sessionId, message.question);
		return;
	}
	if (message.type === "story-reveal" && tab) {
		revealStory(tab.id, message.sessionId, message.choice);
		return;
	}
	if (message.type === "story-retry" && tab) {
		retryStory(tab.id, message.sessionId);
		return;
	}
	if (message.type === "get-state") {
		openWindows().then((ids) =>
			reply({
				question: parseQuestionId(tab.url) !== null,
				panelOpen: ids.has(tab.windowId),
			}),
		);
		return true;
	}
	if (message.type === "open-panel") {
		// Must run inside the user gesture that sent the message.
		chrome.sidePanel.open({ windowId: tab.windowId });
		const questionId = parseQuestionId(tab.url);
		const quote =
			typeof message.quote === "string"
				? message.quote.trim().slice(0, MAX_QUOTE_LENGTH)
				: "";
		if (questionId && quote) {
			const text = (value) => (typeof value === "string" ? value : undefined);
			chrome.storage.session.set({
				[PAGE_QUOTE + tab.id]: {
					questionId,
					answerId: text(message.answerId),
					author: text(message.author),
					quote,
				},
			});
		}
	}
});

chrome.sidePanel.onOpened.addListener(({ windowId }) =>
	setPanelOpen(windowId, true),
);
chrome.sidePanel.onClosed.addListener(({ windowId }) =>
	setPanelOpen(windowId, false),
);
// Zhihu moves between pages without reloading; the prompt rechecks its URL.
chrome.tabs.onUpdated.addListener((tabId, change) => {
	if (change.url) {
		notifyTab(tabId);
		followTab(tabId, change.url);
	}
});
chrome.tabs.onRemoved.addListener((tabId) => forgetTab(tabId));
chrome.windows.onRemoved.addListener((windowId) =>
	setPanelOpen(windowId, false),
);
