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
</style>
<div class="card" role="dialog" aria-label="知乎回答导航">
	<div>
		<p>用 AI 速览这道题的回答</p>
		<small>知乎回答导航</small>
	</div>
	<button class="open" type="button">打开侧边栏</button>
	<button class="close" type="button" aria-label="关闭">×</button>
</div>`;

let state = { question: false, panelOpen: false };
let dismissedUrl;

const openPanel = () => chrome.runtime.sendMessage({ type: "open-panel" });

function render() {
	const show =
		state.question && !state.panelOpen && dismissedUrl !== location.href;
	if (show && !host.isConnected) document.documentElement.append(host);
	if (!show) host.remove();
}

async function refresh() {
	state = await chrome.runtime.sendMessage({ type: "get-state" });
	render();
}

shadow.querySelector(".open").addEventListener("click", openPanel);
shadow.querySelector(".close").addEventListener("click", () => {
	dismissedUrl = location.href;
	render();
});

chrome.runtime.onMessage.addListener((message) => {
	if (message.type === "state-changed") refresh();
});
refresh();
