/**
 * The reader's own credentials in chrome.storage.local, never synced:
 * { zhihuAccessSecret, deepseekApiKey }. Absent means the hosted service runs
 * the analysis.
 */
export const OWN_KEYS = "ownKeys";

export async function loadOwnKeys() {
	const { [OWN_KEYS]: keys } = await chrome.storage.local.get(OWN_KEYS);
	return keys;
}

/**
 * When the panel analyzes a question by itself: "always" for every question it
 * shows, "on-open" only for the one it opens on.
 */
export const AUTO_ANALYZE = "autoAnalyze";
const AUTO_ANALYZE_MODES = new Set(["always", "on-open"]);

export function normalizeAutoAnalyze(value) {
	return AUTO_ANALYZE_MODES.has(value) ? value : "always";
}

export async function loadAutoAnalyze() {
	const { [AUTO_ANALYZE]: mode } = await chrome.storage.local.get(AUTO_ANALYZE);
	return normalizeAutoAnalyze(mode);
}

export const PANEL_FONT_SIZE = "panelFontSize";
export const FONT_SIZE = { min: 12, max: 22, default: 14 };

export function normalizeFontSize(value) {
	return Number.isInteger(value) &&
		value >= FONT_SIZE.min &&
		value <= FONT_SIZE.max
		? value
		: FONT_SIZE.default;
}

export async function loadFontSize() {
	const { [PANEL_FONT_SIZE]: size } =
		await chrome.storage.local.get(PANEL_FONT_SIZE);
	return normalizeFontSize(size);
}
