const QUESTION_PATH = /^\/question\/(\d+)(?:\/answer\/(\d+))?\/?$/;

/**
 * Extract the question ID from a Zhihu question or answer page URL.
 * @param {string | undefined} value
 * @returns {string | null}
 */
export function parseQuestionId(value) {
	return parseQuestionPath(value)?.[1] ?? null;
}

export function parseAnswerId(value) {
	return parseQuestionPath(value)?.[2] ?? null;
}

function parseQuestionPath(value) {
	const url = value ? URL.parse(value) : null;
	if (url?.protocol !== "https:" || url.hostname !== "www.zhihu.com") {
		return null;
	}
	return QUESTION_PATH.exec(url.pathname);
}

/**
 * Strip Zhihu's notification counter prefix and site suffix from a tab title.
 * @param {string | undefined} title
 * @returns {string | undefined}
 */
export function cleanQuestionTitle(title) {
	const cleaned = title
		?.replace(/^\(.*?\)\s*/, "")
		.replace(/\s*-\s*知乎$/, "")
		.trim();
	return cleaned || undefined;
}
