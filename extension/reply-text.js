const MARKER = /\[(\d{1,3}(?:\s*[,，、]\s*\d{1,3})*)\]/g;

/**
 * Split a follow-up reply into paragraphs of text and citation runs. Answer
 * numbers in markers like `[3]` or `[3][12]` become one run of numbers; a
 * marker naming an answer outside the analysis stays as text.
 * @param {string} text
 * @param {number} answerCount
 * @returns {(string | number[])[][]}
 */
export function parseReply(text, answerCount) {
	return text
		.split(/\n\s*\n/)
		.map((paragraph) => paragraph.trim())
		.filter(Boolean)
		.map((paragraph) => {
			const parts = [];
			let end = 0;
			for (const match of paragraph.matchAll(MARKER)) {
				const numbers = match[1].split(/[,，、]/).map(Number);
				if (!numbers.every((n) => n >= 1 && n <= answerCount)) continue;
				const before = paragraph.slice(end, match.index);
				const previous = parts.at(-1);
				if (!before && Array.isArray(previous)) {
					previous.push(...numbers.filter((n) => !previous.includes(n)));
				} else {
					if (before) parts.push(before);
					parts.push([...new Set(numbers)]);
				}
				end = match.index + match[0].length;
			}
			if (end < paragraph.length) parts.push(paragraph.slice(end));
			return parts;
		});
}

/**
 * @typedef {{ start: number, end: number, url: string, title: string, site?: string }} Citation
 * @typedef {{ url: string, title: string, site?: string }} WebPage
 */

/**
 * Split a web supplement into paragraphs of text and runs of page numbers,
 * each run placed where the cited text ends. Pages are numbered in reading
 * order, one number per URL.
 * @param {string} text
 * @param {Citation[]} citations UTF-16 ranges of `text`.
 * @returns {{ paragraphs: (string | number[])[][], pages: WebPage[] }}
 */
export function placeWebCitations(text, citations) {
	const pages = [];
	const pageNumber = ({ url, title, site }) => {
		let index = pages.findIndex((page) => page.url === url);
		if (index < 0)
			index = pages.push({ url, title, ...(site && { site }) }) - 1;
		return index + 1;
	};
	/** Where each run of numbers goes: after the cited text, before any whitespace it ends with. */
	const runs = new Map();
	for (const citation of citations.toSorted(
		(a, b) => a.end - b.end || a.start - b.start,
	)) {
		let end = citation.end;
		while (end > citation.start && /\s/.test(text[end - 1])) end--;
		const run = runs.get(end) ?? new Set();
		run.add(pageNumber(citation));
		runs.set(end, run);
	}
	const parts = [];
	let at = 0;
	for (const [end, run] of [...runs].sort(([a], [b]) => a - b)) {
		if (end > at) parts.push(text.slice(at, end));
		parts.push([...run].sort((a, b) => a - b));
		at = end;
	}
	parts.push(text.slice(at));

	const paragraphs = [[]];
	for (const part of parts) {
		if (Array.isArray(part)) {
			paragraphs.at(-1).push(part);
			continue;
		}
		part.split(/\n\s*\n/).forEach((piece, index) => {
			if (index > 0) paragraphs.push([]);
			if (piece) paragraphs.at(-1).push(piece);
		});
	}
	return {
		paragraphs: paragraphs
			.map((paragraph) => {
				if (typeof paragraph[0] === "string") {
					paragraph[0] = paragraph[0].trimStart();
				}
				if (typeof paragraph.at(-1) === "string") {
					paragraph[paragraph.length - 1] = paragraph.at(-1).trimEnd();
				}
				return paragraph.filter((part) => part !== "");
			})
			.filter((paragraph) =>
				paragraph.some((part) => typeof part === "string"),
			),
		pages,
	};
}

/** @typedef {{ id: string, url: string, excerpt: string }} AnswerRef */

/**
 * An earlier turn as if it had been asked of another analysis: answer numbers
 * in the reply and quoted answers are mapped by answer ID. Numbers and quotes
 * of answers the other analysis lacks are dropped.
 * @param {{ answerId?: string, quote?: { answerId?: string }, reply: { text: string } }} turn
 * @param {AnswerRef[]} from The answers the turn was answered against.
 * @param {AnswerRef[]} to
 */
export function renumberTurn(turn, from, to) {
	const numbers = new Map(to.map((answer, index) => [answer.id, index + 1]));
	const keep = (id) => (numbers.has(id) ? id : undefined);
	return {
		...turn,
		answerId: keep(turn.answerId),
		quote: turn.quote && { ...turn.quote, answerId: keep(turn.quote.answerId) },
		reply: {
			...turn.reply,
			text: turn.reply.text.replace(MARKER, (_, list) => {
				const mapped = list
					.split(/[,，、]/)
					.map((n) => numbers.get(from[Number(n) - 1]?.id))
					.filter(Boolean);
				return [...new Set(mapped)].map((n) => `[${n}]`).join("");
			}),
		},
	};
}
