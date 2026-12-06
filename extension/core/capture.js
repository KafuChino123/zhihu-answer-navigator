// Judges the answers the page reader (extension/reader.js) fetched for
// 先别看原文 and picks the materials: one primary answer and a few supplements.
// The answers are the group's own (from the analysis sample) and the
// question's top answers on Zhihu; an answer from outside the group counts only
// once the AI judged it to belong to the group's view.
// The reader fetches each answer from the API Zhihu's own pages use, in the
// reader's browser with their own login. Only "verified" text counts as the
// full answer: it passed every check here, which is no guarantee from Zhihu.

/** The primary answer must be long enough to hold a decision and what followed. */
export const MIN_PRIMARY_CHARS = 400;
/** Supplements must say enough of their own to be worth a reference. */
export const MIN_SUPPLEMENT_CHARS = 300;
export const MAX_SUPPLEMENTS = 3;

/** Text below this length, with images present, may carry its story in pictures. */
const MIN_TEXT_WITH_IMAGES = 200;

/** Notices Zhihu puts at the end of a cut-off body. */
const TAIL_NOTICES = [
	/盐选专栏|盐选会员|开通会员|付费内容|购买后/,
	/登录后查看|登录即可查看|查看完整内容需登录/,
	/该回答已被删除|内容已删除|内容不予显示|暂不可见/,
];

/** The answer ID at the end of a Zhihu answer URL. */
export function answerIdFromUrl(url) {
	return /\/answer\/(\d+)\/?(?:[?#].*)?$/.exec(String(url ?? ""))?.[1] ?? null;
}

/**
 * @typedef {{ id: string, kind: string, text: string }} Paragraph
 * @typedef {{
 *   answerId: string,
 *   httpStatus?: number,
 *   error?: string,
 *   returnedId?: string | null,
 *   author?: string | null,
 *   voteCount?: number | null,
 *   paragraphs?: Paragraph[],
 *   imageCount?: number,
 *   truncated?: boolean,
 *   paid?: boolean,
 *   inGroup?: boolean,
 * }} RawAnswer what reader.js reports for one answer
 *
 * @typedef {"verified" | "partial" | "unknown" | "failed"} CaptureStatus
 */

/**
 * Classify one fetched answer.
 * @param {RawAnswer} raw
 * @returns {{ status: CaptureStatus, reasons: string[], textLength: number }}
 */
export function classifyAnswer(raw) {
	const paragraphs = raw.paragraphs ?? [];
	const textLength = countChars(
		paragraphs
			.filter((p) => p.kind !== "image" && p.kind !== "video")
			.map((p) => p.text)
			.join(""),
	);
	const fail = (reason) => ({
		status: "failed",
		reasons: [reason],
		textLength,
	});

	if (raw.httpStatus === 401 || raw.httpStatus === 403) {
		return fail("需要登录知乎才能读取全文");
	}
	if (raw.httpStatus === 404 || raw.httpStatus === 410) {
		return fail(DELETED);
	}
	if (raw.error) return fail(raw.error);
	if (raw.returnedId && raw.returnedId !== raw.answerId) {
		return fail("返回的回答与所选回答不一致");
	}
	if (textLength === 0) return fail("没有读到正文");

	const reasons = [];
	if (raw.paid) reasons.push("付费内容");
	if (raw.truncated) reasons.push("知乎只返回了部分正文");
	const tail = paragraphs.at(-1)?.text ?? "";
	if (TAIL_NOTICES.some((pattern) => pattern.test(tail))) {
		reasons.push("正文末尾提示内容受限");
	}
	if (reasons.length > 0) return { status: "partial", reasons, textLength };

	if ((raw.imageCount ?? 0) > 0 && textLength < MIN_TEXT_WITH_IMAGES) {
		reasons.push("正文以图片为主，图中文字没有读取");
		return { status: "unknown", reasons, textLength };
	}
	return { status: "verified", reasons, textLength };
}

export const DELETED = "回答已删除或不可见";

const inGroup = (answer) => answer.inGroup !== false;

/** The group's own answers first, then most votes; ties keep their order. */
function ranked(answers) {
	return answers
		.map((answer, order) => ({ answer, order }))
		.sort(
			(a, b) =>
				Number(inGroup(b.answer)) - Number(inGroup(a.answer)) ||
				(b.answer.voteCount ?? -1) - (a.answer.voteCount ?? -1) ||
				a.order - b.order,
		)
		.map(({ answer }) => answer);
}

/** In the group, or judged by the AI to belong to the group's view. */
const belongs = (answer) => inGroup(answer) || answer.judgment?.fits === true;

const canBePrimary = (answer) =>
	answer.status === "verified" && answer.textLength >= MIN_PRIMARY_CHARS;

/**
 * The answers worth judging as the primary, best first: complete, long enough,
 * the group's own before the question's other top answers, then by votes.
 * @template {{ status: CaptureStatus, textLength: number, voteCount?: number | null }} A
 * @param {A[]} answers in group order
 * @returns {A[]}
 */
export const primaryCandidates = (answers) =>
	ranked(answers).filter(canBePrimary);

/**
 * Pick the materials from classified answers: the most-voted verified answer
 * long enough to be the primary, then the next most-voted verified answers as
 * supplements. With requireSuitable, the primary must also be one the AI
 * judged a firsthand story with a decision and what followed. Answers from
 * outside the group must have been judged to belong to it. Skips are listed
 * for the group's own answers and judged ones; the question's other answers
 * are too many to list.
 *
 * @template {{ answerId: string, status: CaptureStatus, textLength: number,
 *   voteCount?: number | null, judgment?: { suitable: boolean } }} A
 * @param {A[]} answers in group order
 * @param {{ exclude?: Iterable<string>, requireSuitable?: boolean }} [options]
 *   exclude: primaries already shown
 * @returns {{ primary: A | null, supplements: A[],
 *   skipped: { answerId: string, reason: string }[] }}
 */
export function selectMaterials(
	answers,
	{ exclude = [], requireSuitable = false } = {},
) {
	const excluded = new Set(exclude);
	const order = ranked(answers);
	const skipped = [];
	const skip = (answer, reason) => {
		if (inGroup(answer) || answer.judgment) {
			skipped.push({ answerId: answer.answerId, reason });
		}
	};
	let primary = null;
	for (const answer of order) {
		if (answer.reasons?.includes(DELETED)) {
			skip(answer, DELETED);
		} else if (answer.status !== "verified") {
			skip(answer, "正文不完整或读取失败");
		} else if (answer.textLength < MIN_PRIMARY_CHARS) {
			skip(answer, "篇幅太短");
		} else if (excluded.has(answer.answerId)) {
			skip(answer, "已看过");
		} else if (!inGroup(answer) && !answer.judgment) {
			skip(answer, "不在这一组里，未经 AI 判断");
		} else if (requireSuitable && !answer.judgment) {
			skip(answer, "排名靠后，未经 AI 判断");
		} else if (!belongs(answer)) {
			skip(answer, "不属于这一组的观点（AI 判断）");
		} else if (requireSuitable && !answer.judgment.suitable) {
			skip(answer, "不是有决策和后续的亲历（AI 判断）");
		} else {
			primary = answer;
			break;
		}
	}
	const supplements = primary
		? order
				.filter(
					(answer) =>
						answer !== primary &&
						belongs(answer) &&
						answer.status === "verified" &&
						answer.textLength >= MIN_SUPPLEMENT_CHARS,
				)
				.slice(0, MAX_SUPPLEMENTS)
		: [];
	return { primary, supplements, skipped };
}

/**
 * Whether 换一篇 can offer another primary: one ready now, or, once judging
 * works, candidates not judged yet.
 * @param {Parameters<typeof selectMaterials>[0]} answers
 * @param {{ exclude?: string[], judged?: boolean }} state
 */
export function canSwitch(answers, { exclude = [], judged = false }) {
	if (selectMaterials(answers, { exclude, requireSuitable: judged }).primary) {
		return true;
	}
	const seen = new Set(exclude);
	return (
		judged &&
		primaryCandidates(answers).some(
			(answer) => !answer.judgment && !seen.has(answer.answerId),
		)
	);
}

/** Characters as a reader counts them: no whitespace, one per code point. */
export const countChars = (text) => [...text.replace(/\s+/g, "")].length;

/** Labels for the side panel. */
export const CAPTURE_STATUS_LABELS = {
	verified: "已读取完整正文",
	partial: "正文不完整",
	unknown: "无法确认是否完整",
	failed: "读取失败",
};
