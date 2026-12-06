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
