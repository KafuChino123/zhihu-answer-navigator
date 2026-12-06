import {
	FONT_SIZE,
	loadFontSize,
	loadOwnKeys,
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
const fontInput = document.getElementById("panel-font-size");
const fontValue = document.getElementById("panel-font-size-value");
fontInput.min = String(FONT_SIZE.min);
fontInput.max = String(FONT_SIZE.max);
fontInput.value = String(await loadFontSize());

function showFontSize() {
	fontValue.value = `${fontInput.value} px`;
}
showFontSize();
fontInput.addEventListener("input", showFontSize);
fontInput.addEventListener("change", () =>
	chrome.storage.local.set({ [PANEL_FONT_SIZE]: fontInput.valueAsNumber }),
);

showMode(await loadOwnKeys());
