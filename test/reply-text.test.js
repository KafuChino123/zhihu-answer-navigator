import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReply } from "../extension/reply-text.js";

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
