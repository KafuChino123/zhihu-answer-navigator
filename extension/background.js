import { parseQuestionId } from "./question.js";

const PANEL_PATH = "sidepanel.html";
const OPEN_TABS_KEY = "openPanelTabs";

// Each question tab gets its own panel, so Chrome hides it on every other tab
// and closes it when the tab leaves Zhihu questions. No global panel exists.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
chrome.sidePanel.setOptions({ enabled: false });

async function syncTab(tabId, url) {
	const question = parseQuestionId(url) !== null;
	await chrome.sidePanel.setOptions(
		question
			? { tabId, path: PANEL_PATH, enabled: true }
			: { tabId, enabled: false },
	);
	await (question ? chrome.action.enable(tabId) : chrome.action.disable(tabId));
	await notifyTab(tabId);
}

async function openTabs() {
	const { [OPEN_TABS_KEY]: ids = [] } =
		await chrome.storage.session.get(OPEN_TABS_KEY);
	return new Set(ids);
}

async function setPanelOpen(tabId, open) {
	const ids = await openTabs();
	if (open) ids.add(tabId);
	else ids.delete(tabId);
	await chrome.storage.session.set({ [OPEN_TABS_KEY]: [...ids] });
}

/** Ask the tab's prompt to fetch its state again. */
async function notifyTab(tabId) {
	try {
		await chrome.tabs.sendMessage(tabId, { type: "state-changed" });
	} catch (error) {
		// Tabs without the prompt (other sites, not loaded yet, or closed) have
		// nothing to update; the prompt fetches its state when it loads.
		if (!/Receiving end does not exist|No tab with id/.test(error.message))
			throw error;
	}
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
	const tab = sender.tab;
	if (message.type === "get-state") {
		openTabs().then((ids) =>
			reply({
				question: parseQuestionId(tab.url) !== null,
				panelOpen: ids.has(tab.id),
			}),
		);
		return true;
	}
	if (message.type === "open-panel") {
		// Must run inside the user gesture that sent the message.
		chrome.sidePanel.open({ tabId: tab.id });
	}
});

chrome.sidePanel.onOpened.addListener(async ({ tabId }) => {
	if (tabId === undefined) return;
	await setPanelOpen(tabId, true);
	await notifyTab(tabId);
});
chrome.sidePanel.onClosed.addListener(async ({ tabId }) => {
	if (tabId === undefined) return;
	await setPanelOpen(tabId, false);
	await notifyTab(tabId);
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
	if (change.url || change.status === "loading") syncTab(tabId, tab.url);
});
chrome.tabs.onRemoved.addListener((tabId) => setPanelOpen(tabId, false));

chrome.tabs
	.query({})
	.then((tabs) => Promise.all(tabs.map((tab) => syncTab(tab.id, tab.url))));
