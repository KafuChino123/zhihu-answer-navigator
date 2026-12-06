import assert from "node:assert/strict";
import { test } from "node:test";
import {
	parseAnalysis,
	selectEvidence,
	validateAnalysis,
} from "../extension/core/analysis.js";

const sample = new Set(["1", "2", "3"]);

const group = (overrides = {}) => ({
	title: "观点",
	points: [{ text: "理由", sourceAnswerIds: ["1"] }],
	answerIds: ["1", "2"],
	...overrides,
});

const analysis = (overrides = {}) => ({
	type: "stances",
	certainty: "leaning",
	judgment: [
		{ text: "更倾向于……", sourceAnswerIds: [] },
		{ text: "因为……", sourceAnswerIds: ["1", "3"] },
	],
	groups: [
		group(),
		group({
			answerIds: ["2", "3"],
			points: [{ text: "另一理由", sourceAnswerIds: ["2", "3"] }],
		}),
	],
	unassignedReason: "这条回答只有调侃。",
	...overrides,
});

test("accepts an analysis grounded in the sample", () => {
	validateAnalysis(analysis(), sample);
});

test("accepts grounded output longer than the prompt asks for", () => {
	const point = { text: "理由", sourceAnswerIds: ["1"] };
	validateAnalysis(
		analysis({
			judgment: Array(6).fill(point),
			groups: Array(9).fill(group({ points: Array(5).fill(point) })),
		}),
		sample,
	);
});

test("rejects a judgment that cites nothing or invents sources", () => {
	const own = { text: "更倾向于……", sourceAnswerIds: [] };
	const cases = {
		"no judgment": [],
		"only uncited sentences": [own, own],
		"blank sentence": [own, { text: "  ", sourceAnswerIds: ["1"] }],
		"sentence cites invented ID": [
			own,
			{ text: "句", sourceAnswerIds: ["999"] },
		],
	};
	for (const [name, judgment] of Object.entries(cases)) {
		assert.throws(
			() => validateAnalysis(analysis({ judgment }), sample),
			{ code: "model_invalid" },
			name,
		);
	}
});

test("rejects groups with invented answer IDs or unsupported points", () => {
	const cases = {
		"invented member": [group({ answerIds: ["1", "999"] })],
		"point cites invented ID": [
			group({ points: [{ text: "理由", sourceAnswerIds: ["999"] }] }),
		],
		"point without sources": [
			group({ points: [{ text: "理由", sourceAnswerIds: [] }] }),
		],
		"blank title": [group({ title: " " })],
		"group without points": [group({ points: [] })],
		"no groups": [],
	};
	for (const [name, groups] of Object.entries(cases)) {
		assert.throws(
			() => validateAnalysis(analysis({ groups }), sample),
			{ code: "model_invalid" },
			name,
		);
	}
});

test("selects only the excerpts that fit the input budget", () => {
	const records = Array.from({ length: 51 }, (_, i) => ({
		id: String(i),
		excerpt: "字".repeat(1000),
		url: `https://www.zhihu.com/question/1/answer/${i}`,
	}));
	const evidence = selectEvidence(records);
	assert.equal(evidence.length, 50);
	assert.ok(evidence.every((record) => record.excerpt.length === 800));
});

test("parses the model's JSON reply", () => {
	const reply = analysis({ type: "recommendations" });
	assert.deepEqual(parseAnalysis(JSON.stringify(reply)), reply);
});

test("counts every answer a group's points cite as a member", () => {
	const reply = analysis({
		groups: [
			group({
				answerIds: ["2", "2"],
				points: [{ text: "理由", sourceAnswerIds: ["1", "2"] }],
			}),
		],
	});
	const [parsed] = parseAnalysis(JSON.stringify(reply)).groups;
	assert.deepEqual(parsed.answerIds, ["2", "1"]);
});

test("rejects blank, non-JSON, or misshaped replies", () => {
	const { certainty, judgment, groups } = analysis();
	for (const content of [
		null,
		"   ",
		"{not json",
		JSON.stringify({ type: "debates", certainty, judgment, groups }),
		JSON.stringify({ type: "stances", certainty: "sure", judgment, groups }),
		JSON.stringify({
			type: "stances",
			certainty,
			judgment: ["一句话"],
			groups,
		}),
		JSON.stringify({ type: "stances", judgment, groups }),
	]) {
		assert.throws(
			() => parseAnalysis(content),
			{ code: "model_invalid" },
			content,
		);
	}
});
