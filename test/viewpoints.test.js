import assert from "node:assert/strict";
import { test } from "node:test";
import {
	parseGroups,
	selectEvidence,
	validateGroups,
} from "../server/src/viewpoints.js";

const sample = new Set(["1", "2", "3"]);

const group = (overrides = {}) => ({
	title: "观点",
	points: [{ text: "理由", sourceAnswerIds: ["1"] }],
	answerIds: ["1", "2"],
	...overrides,
});

test("accepts groups that cite their own sampled members", () => {
	validateGroups(
		[
			group(),
			group({
				answerIds: ["2", "3"],
				points: [{ text: "另一理由", sourceAnswerIds: ["2", "3"] }],
			}),
		],
		sample,
	);
});

test("rejects invented or mismatched answer IDs", () => {
	const cases = {
		"invented member": [group({ answerIds: ["1", "999"] })],
		"point cites outside its group": [
			group({ points: [{ text: "理由", sourceAnswerIds: ["3"] }] }),
		],
		"point cites invented ID": [
			group({ points: [{ text: "理由", sourceAnswerIds: ["999"] }] }),
		],
		"point without sources": [
			group({ points: [{ text: "理由", sourceAnswerIds: [] }] }),
		],
		"duplicate member": [group({ answerIds: ["1", "1"] })],
		"empty group": [group({ answerIds: [] })],
		"too many points": [
			group({
				points: Array(4).fill({ text: "理由", sourceAnswerIds: ["1"] }),
			}),
		],
		"no groups": [],
	};
	for (const [name, groups] of Object.entries(cases)) {
		assert.throws(
			() => validateGroups(groups, sample),
			{ code: "model_invalid" },
			name,
		);
	}
});

test("selects only the excerpts that fit the input budget", () => {
	const records = Array.from({ length: 50 }, (_, i) => ({
		id: String(i),
		excerpt: "字".repeat(1000),
		url: `https://www.zhihu.com/question/1/answer/${i}`,
	}));
	const evidence = selectEvidence(records);
	assert.equal(evidence.length, 37);
	assert.ok(evidence.every((record) => record.excerpt.length === 800));
});

test("parses the model's JSON reply", () => {
	const groups = [
		{
			title: "观点",
			points: [{ text: "理由", sourceAnswerIds: ["1"] }],
			answerIds: ["1"],
		},
	];
	assert.deepEqual(parseGroups(JSON.stringify({ groups })), groups);
});

test("rejects blank, non-JSON, or misshaped replies", () => {
	for (const content of [
		null,
		"   ",
		"{not json",
		'{"groups":[{"title":"观点"}]}',
		'{"viewpoints":[]}',
	]) {
		assert.throws(
			() => parseGroups(content),
			{ code: "model_invalid" },
			content,
		);
	}
});
