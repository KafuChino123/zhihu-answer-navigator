// Key prefixes in chrome.storage.session, followed by a question ID. The
// background worker writes analyses, pending marks and errors; the panel
// writes where the reader left each question.

/** @type {string} A completed analysis: { questionId, title, analyzedAt, result }. */
export const ANALYSIS = "analysis:";
/** @type {string} An analysis in flight: { title }. */
export const PENDING = "pending:";
/** @type {string} The last failure message, until the question is analyzed again. */
export const ERROR = "error:";
/** @type {string} The reader's place: { analyzedAt, scrollTop, open }. */
export const VIEW = "view:";
export const FOLLOW_UP = "follow-up:";
export const PAGE_QUOTE = "page-quote:";
/**
 * @type {string} 先别看原文 in a tab, followed by the tab ID (not a question ID):
 * { sessionId, questionId, analyzedAt, groupIndex, groupTitle, phase, answers,
 *   primaryId, supplementIds, shownPrimaryIds, skipped, error? }. Kept apart
 * from analyses.
 */
export const READING = "reading:";

/** Each version of a question's analysis has its own conversation and sources. */
export const followUpKey = ({ questionId, analyzedAt }) =>
	`${FOLLOW_UP}${questionId}:${analyzedAt}`;

/** Question IDs stored under a prefix. */
export const idsUnder = (items, prefix) =>
	Object.keys(items).flatMap((key) =>
		key.startsWith(prefix) ? [key.slice(prefix.length)] : [],
	);
