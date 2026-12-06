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
/**
 * @type {string} The question's conversation, kept through reanalysis:
 * { turns, answers, pending?, failed? }. Each turn names the analysis it was
 * answered against (analyzedAt); answers holds those analyses' answer lists,
 * by analyzedAt, so earlier turns' answer numbers can be mapped into the
 * current analysis.
 */
export const FOLLOW_UP = "follow-up:";
export const PAGE_QUOTE = "page-quote:";
/**
 * @type {string} 先别看原文 in a tab, followed by the tab ID (not a question ID):
 * { sessionId, questionId, analyzedAt, groupIndex, groupTitle, phase, answers,
 *   primaryId, supplementIds, shownPrimaryIds, skipped, error? }. Kept apart
 * from analyses.
 */
export const READING = "reading:";

export const followUpKey = (questionId) => FOLLOW_UP + questionId;

/** Question IDs stored under a prefix. */
export const idsUnder = (items, prefix) =>
	Object.keys(items).flatMap((key) =>
		key.startsWith(prefix) ? [key.slice(prefix.length)] : [],
	);
