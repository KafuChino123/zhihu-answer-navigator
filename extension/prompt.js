// Content script on www.zhihu.com: invites the reader to open the side panel on
// question pages. Chrome only opens side panels in response to a user action.

const host = document.createElement("div");
const shadow = host.attachShadow({ mode: "open" });
shadow.innerHTML = `
<style>
	.card {
		position: fixed; right: 24px; bottom: 24px; z-index: 2147483647;
		display: flex; align-items: center; gap: 12px; padding: 12px 14px;
		border-radius: 8px; background: #fff; color: #191b1f;
		box-shadow: 0 4px 20px rgb(0 0 0 / 15%);
		font: 14px/1.5 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
	}
	p { margin: 0; }
	small { display: block; color: #8491a5; font-size: 12px; }
	button { font: inherit; cursor: pointer; border: 0; border-radius: 4px; }
	.open { padding: 6px 12px; background: #1772f6; color: #fff; }
	.close { padding: 0 4px; background: none; color: #8491a5; font-size: 16px; }
	[hidden] { display: none; }
	.quote {
		position: fixed; z-index: 2147483647; padding: 6px 11px; border-radius: 999px;
		background: #1772f6; color: #fff; box-shadow: 0 3px 10px #152f5140;
		font: 13px/1.5 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
	}
</style>
<div class="card" role="dialog" aria-label="山竹 - 知乎观点导航">
	<div>
		<p>用 AI 速览这个问题的回答</p>
		<small>山竹 - 知乎观点导航</small>
	</div>
	<button class="open" type="button">打开侧边栏</button>
	<button class="close" type="button" aria-label="关闭">×</button>
</div>
<button class="quote" type="button" hidden>追问选中内容</button>`;

let state = { question: false, panelOpen: false };
/** The extension was reloaded; only a page refresh brings it back. */
let stale = false;
let dismissedUrl;
let selectedText;
/** The answer card the selection sits in, if any. */
let selectedAnswer;
const card = shadow.querySelector(".card");
const quoteButton = shadow.querySelector(".quote");

/**
 * After the extension is reloaded or updated, this script keeps running in
 * open pages but can no longer reach it. Ask the reader to refresh instead of
 * throwing "Extension context invalidated".
 */
function send(message) {
	if (chrome.runtime?.id) return chrome.runtime.sendMessage(message);
	stale = true;
	card.querySelector("p").textContent = "插件已更新，请刷新页面";
	card.querySelector(".open").hidden = true;
	render();
	return Promise.resolve(undefined);
}

const openPanel = () => send({ type: "open-panel" });

function render() {
	const show =
		(stale || (state.question && !state.panelOpen)) &&
		dismissedUrl !== location.href;
	card.hidden = !show;
	quoteButton.hidden = !state.question || !selectedText;
	if (!card.hidden || !quoteButton.hidden) {
		if (!host.isConnected) document.documentElement.append(host);
	} else {
		host.remove();
	}
}

function updateSelection() {
	const selection = window.getSelection();
	const text = selection?.toString().trim();
	const range = text && !selection.isCollapsed ? selection.getRangeAt(0) : null;
	const node = range?.commonAncestorContainer;
	const element =
		node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
	selectedText =
		state.question &&
		range &&
		!element?.closest("input, textarea, [contenteditable]")
			? text
			: undefined;
	selectedAnswer = selectedText ? element?.closest(".AnswerItem") : null;
	render();
	if (selectedText) {
		const rect = range.getBoundingClientRect();
		// Zhihu shows its own selection toolbar above the text, so go below it
		// unless the viewport has no room there.
		const below = rect.bottom + 6;
		const height = quoteButton.offsetHeight;
		quoteButton.style.top = `${below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6)}px`;
		quoteButton.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - quoteButton.offsetWidth - 8))}px`;
	}
}

async function refresh() {
	state = (await send({ type: "get-state" })) ?? state;
	render();
}

document.addEventListener("selectionchange", updateSelection);
window.addEventListener(
	"scroll",
	() => {
		if (selectedText) {
			selectedText = undefined;
			render();
		}
	},
	{ passive: true },
);
quoteButton.addEventListener("pointerdown", (event) => event.preventDefault());
quoteButton.addEventListener("click", () => {
	if (!selectedText) return;
	send({
		type: "open-panel",
		quote: selectedText,
		answerId: selectedAnswer?.getAttribute("name") ?? undefined,
		author: selectedAnswer && authorOf(selectedAnswer),
	});
	window.getSelection()?.removeAllRanges();
});
shadow.querySelector(".open").addEventListener("click", openPanel);
shadow.querySelector(".close").addEventListener("click", () => {
	dismissedUrl = location.href;
	render();
});

/** Zhihu marks each answer card with its author in schema.org markup. */
function authorOf(answerCard) {
	return (
		answerCard.querySelector('[itemprop="author"] meta[itemprop="name"]')
			?.content || undefined
	);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	if (message.type === "state-changed") refresh();
	if (message.type === "favorite-question-url") {
		const canonical = document.querySelector('link[rel="canonical"]')?.href;
		const openGraph = document.querySelector(
			'meta[property="og:url"]',
		)?.content;
		sendResponse([canonical, openGraph].filter(Boolean));
	}
	if (message.type === "answer-author") {
		const card = document.querySelector(
			`.AnswerItem[name="${CSS.escape(message.answerId)}"]`,
		);
		sendResponse((card && authorOf(card)) ?? null);
	}
});
refresh();
