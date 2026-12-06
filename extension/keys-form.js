import { loadOwnKeys, OWN_KEYS } from "./settings.js";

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
showMode(await loadOwnKeys());
