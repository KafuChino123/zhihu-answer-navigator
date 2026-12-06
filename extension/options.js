import {
	FONT_SIZE,
	loadFontSize,
	loadOwnKeys,
	normalizeFontSize,
	OWN_KEYS,
	PANEL_FONT_SIZE,
} from "./settings.js";

const form = document.getElementById("keys-form");
const modeEl = document.getElementById("keys-mode");
const clearButton = document.getElementById("clear-keys");

/** Saved keys are never shown again; typing new ones replaces them. */
function showMode(keys) {
	modeEl.textContent = keys ? "正在使用自己的密钥" : "正在使用托管服务";
	clearButton.hidden = !keys;
	for (const input of form.querySelectorAll("input")) {
		input.value = "";
		input.placeholder = keys ? "已保存，重新填写可替换" : "";
	}
}

form.addEventListener("submit", (event) => {
	event.preventDefault();
	const data = new FormData(form);
	chrome.storage.local.set({
		[OWN_KEYS]: {
			zhihuAccessSecret: data.get("zhihuAccessSecret").trim(),
			deepseekApiKey: data.get("deepseekApiKey").trim(),
		},
	});
});
clearButton.addEventListener("click", () =>
	chrome.storage.local.remove(OWN_KEYS),
);
chrome.storage.local.onChanged.addListener((changes) => {
	if (OWN_KEYS in changes) showMode(changes[OWN_KEYS].newValue);
});
const fontValue = document.getElementById("panel-font-size");
const smaller = document.getElementById("font-smaller");
const larger = document.getElementById("font-larger");
const resetFont = document.getElementById("reset-font-size");
let fontSize = await loadFontSize();

function showFontSize() {
	fontValue.value = `${fontSize} px`;
	smaller.disabled = fontSize <= FONT_SIZE.min;
	larger.disabled = fontSize >= FONT_SIZE.max;
	resetFont.hidden = fontSize === FONT_SIZE.default;
}

/** The side panel follows the stored size as it changes. */
function stepFontSize(step) {
	chrome.storage.local.set({ [PANEL_FONT_SIZE]: fontSize + step });
}
smaller.addEventListener("click", () => stepFontSize(-1));
larger.addEventListener("click", () => stepFontSize(1));
resetFont.addEventListener("click", () =>
	chrome.storage.local.remove(PANEL_FONT_SIZE),
);
chrome.storage.local.onChanged.addListener((changes) => {
	if (!(PANEL_FONT_SIZE in changes)) return;
	fontSize = normalizeFontSize(changes[PANEL_FONT_SIZE].newValue);
	showFontSize();
});
showFontSize();

showMode(await loadOwnKeys());
