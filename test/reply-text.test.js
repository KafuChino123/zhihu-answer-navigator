import assert from "node:assert/strict";
import { test } from "node:test";
import {
	parseReply,
	placeWebCitations,
	renumberTurn,
} from "../extension/reply-text.js";

test("splits paragraphs and turns answer markers into citation runs", () => {
	assert.deepEqual(parseReply("先租更灵活[3]。\n\n  买房看长期[1，2]  \n", 5), [
		["先租更灵活", [3], "。"],
		["买房看长期", [1, 2]],
	]);
});

test("merges adjacent markers into one run without repeats", () => {
	assert.deepEqual(parseReply("理由很多[2][4][2,5]。", 5), [
		["理由很多", [2, 4, 5], "。"],
	]);
});

test("leaves markers outside the analysis as text", () => {
	assert.deepEqual(parseReply("见[0]和[6]，以及[2][9]", 5), [
		["见[0]和[6]，以及", [2], "[9]"],
	]);
});

const page = (url) => ({ url, title: `标题 ${url}` });

test("places web references after the text each page supports, numbered by first use", () => {
	const text = "利率 3.05%。首付 15%。\n\n全国 LPR 不变。";
	const at = (part) => [text.indexOf(part), text.indexOf(part) + part.length];
	const cite = (part, url) => {
		const [start, end] = at(part);
		return { start, end, ...page(url) };
	};
	const { paragraphs, pages } = placeWebCitations(text, [
		cite("全国 LPR 不变。", "https://lpr/"),
		cite("首付 15%。", "https://down/"),
		cite("利率 3.05%。", "https://rate/"),
		cite("利率 3.05%。", "https://lpr/"),
		// The same page cited twice at one place shows once.
		cite("利率 3.05%。", "https://rate/"),
	]);
	assert.deepEqual(
		pages.map(({ url }) => url),
		["https://rate/", "https://lpr/", "https://down/"],
	);
	assert.deepEqual(paragraphs, [
		["利率 3.05%。", [1, 2], "首付 15%。", [3]],
		["全国 LPR 不变。", [2]],
	]);
});

test("keeps a web reference in the paragraph its cited text ends", () => {
	const text = "第一段。\n\n第二段[1]。";
	const { paragraphs } = placeWebCitations(text, [
		// The range runs into the paragraph break.
		{ start: 0, end: 6, ...page("https://a/") },
	]);
	// "[1]" in a supplement is text, not a Zhihu answer number.
	assert.deepEqual(paragraphs, [["第一段。", [1]], ["第二段[1]。"]]);
});

test("puts a turn from before a reanalysis in the new analysis's numbering", () => {
	const answer = (id) => ({ id, url: `https://zhihu/${id}`, excerpt: id });
	const before = ["a", "b", "c"].map(answer);
	const after = ["c", "a", "d"].map(answer);
	const turn = {
		question: "展开",
		answerId: "b",
		quote: { text: "片段", answerId: "c" },
		reply: {
			text: "先租[1]。买房[2][3]，见[1，2]。",
			web: { text: "网页[1]" },
		},
	};
	assert.deepEqual(renumberTurn(turn, before, after), {
		question: "展开",
		answerId: undefined,
		quote: { text: "片段", answerId: "c" },
		reply: { text: "先租[2]。买房[1]，见[2]。", web: { text: "网页[1]" } },
	});
});
