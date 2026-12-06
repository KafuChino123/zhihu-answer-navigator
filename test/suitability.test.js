import assert from "node:assert/strict";
import { test } from "node:test";
import {
	canSwitch,
	classifyAnswer,
	DELETED,
	primaryCandidates,
	selectMaterials,
} from "../extension/core/capture.js";
import {
	clipForJudging,
	MAX_JUDGED_CHARS,
	parseJudgments,
} from "../extension/core/suitability.js";

const reply = (answers) => JSON.stringify({ answers });

test("a story needs firsthand, a decision and an outcome to be suitable", () => {
	const judgments = parseJudgments(
		reply([
			{
				number: 1,
				firsthand: true,
				decision: "接工作还是调剂？",
				outcome: true,
				reason: "亲历",
			},
			{
				number: 2,
				firsthand: false,
				decision: "买不买房？",
				outcome: true,
				reason: "观点",
			},
			{
				number: 3,
				firsthand: true,
				decision: null,
				outcome: true,
				reason: "没有选择",
			},
			{
				number: 4,
				firsthand: true,
				decision: "搬不搬家？",
				outcome: false,
				reason: "没写后来",
			},
		]),
		["a", "b", "c", "d"],
	);
	assert.deepEqual(
		judgments.map((j) => [j.answerId, j.suitable]),
		[
			["a", true],
			["b", false],
			["c", false],
			["d", false],
		],
	);
	assert.equal(judgments[0].decision, "接工作还是调剂？");
});

test("an answer the reply skips is not suitable", () => {
	const [, skipped] = parseJudgments(
		reply([{ number: 1, firsthand: true, decision: "选？", outcome: true }]),
		["a", "b"],
	);
	assert.equal(skipped.answerId, "b");
	assert.equal(skipped.suitable, false);
});

test("an empty decision counts as none, and long text is cut", () => {
	const [judgment] = parseJudgments(
		reply([
			{
				number: 1,
				firsthand: true,
				decision: "  ",
				outcome: true,
				reason: "理".repeat(100),
			},
		]),
		["a"],
	);
	assert.equal(judgment.decision, null);
	assert.equal(judgment.suitable, false);
	assert.equal([...judgment.reason].length, 60);
});

test("malformed replies are model errors", () => {
	for (const content of ["不是 JSON", reply([]), "{}", reply([{ x: 1 }])]) {
		assert.throws(() => parseJudgments(content, ["a"]), {
			code: "model_invalid",
		});
	}
});

test("clips long answers to their start and end", () => {
	assert.equal(clipForJudging("  短文  "), "短文");
	const long = `${"头".repeat(3000)}${"尾".repeat(1000)}`;
	const clipped = clipForJudging(long);
	assert.ok([...clipped].length <= MAX_JUDGED_CHARS + 40);
	assert.ok(clipped.startsWith("头"));
	assert.ok(clipped.endsWith("尾".repeat(700)));
	assert.match(clipped, /中间省略/);
});

const candidate = (answerId, voteCount, suitable) => ({
	answerId,
	voteCount,
	textLength: 1000,
	status: "verified",
	...(suitable === undefined ? {} : { judgment: { suitable } }),
});

test("with AI judgments, the primary is the most-voted suitable story", () => {
	const answers = [
		candidate("opinion", 900, false),
		candidate("story", 500, true),
		candidate("unjudged", 100),
	];
	const { primary, skipped, supplements } = selectMaterials(answers, {
		requireSuitable: true,
	});
	assert.equal(primary.answerId, "story");
	assert.deepEqual(skipped, [
		{ answerId: "opinion", reason: "不是有决策和后续的亲历（AI 判断）" },
	]);
	// Supplements need not be stories: other views still help.
	assert.deepEqual(
		supplements.map((s) => s.answerId),
		["opinion", "unjudged"],
	);
});

test("unjudged answers cannot be the primary when judging ran", () => {
	const { primary, skipped } = selectMaterials(
		[candidate("opinion", 900, false), candidate("unjudged", 100)],
		{ requireSuitable: true },
	);
	assert.equal(primary, null);
	assert.equal(skipped[1].reason, "排名靠后，未经 AI 判断");
});

test("without AI judgments, votes and length decide", () => {
	const answers = [
		candidate("opinion", 900, false),
		candidate("story", 500, true),
	];
	assert.equal(selectMaterials(answers).primary.answerId, "opinion");
});

test("candidates for judging are complete, long enough, by votes", () => {
	const answers = [
		{ answerId: "short", voteCount: 9, textLength: 100, status: "verified" },
		{ answerId: "b", voteCount: 2, textLength: 800, status: "verified" },
		{ answerId: "paid", voteCount: 8, textLength: 800, status: "partial" },
		{ answerId: "a", voteCount: 5, textLength: 800, status: "verified" },
	];
	assert.deepEqual(
		primaryCandidates(answers).map((a) => a.answerId),
		["a", "b"],
	);
});

test("a reply without fits counts the answer as fitting", () => {
	const [judgment] = parseJudgments(
		reply([
			{
				number: 1,
				firsthand: true,
				decision: "买还是租？",
				outcome: true,
				reason: "亲历",
			},
		]),
		["1"],
	);
	assert.equal(judgment.fits, true);
	// An answer the reply skips is not judged to fit.
	const skipped = parseJudgments(
		reply([{ number: 2, firsthand: true, decision: "？", outcome: true }]),
		["1", "2"],
	);
	assert.equal(skipped[0].fits, false);
});

test("judgments read the shapes models drift into", () => {
	const [loose, missing] = parseJudgments(
		JSON.stringify({
			results: [
				{
					number: "1",
					firsthand: "true",
					decision: "买还是租？",
					outcome: "是",
					fits: "false",
				},
				{ number: 2 },
			],
		}),
		["a", "b"],
	);
	assert.deepEqual(
		[loose.firsthand, loose.outcome, loose.fits, loose.suitable],
		[true, true, false, true],
	);
	assert.equal(missing.suitable, false);
	assert.equal(missing.decision, null);
});

const outside = (answerId, voteCount, judgment) => ({
	...candidate(answerId, voteCount),
	inGroup: false,
	...(judgment ? { judgment } : {}),
});

test("the group's own answers come before the question's other answers", () => {
	const answers = [
		outside("9", 5000),
		candidate("1", 10),
		outside("8", 3000),
		candidate("2", 20),
	];
	assert.deepEqual(
		primaryCandidates(answers).map((a) => a.answerId),
		["2", "1", "9", "8"],
	);
});

test("an answer from outside the group needs the AI to place it in the group", () => {
	const answers = [
		candidate("1", 900, false),
		outside("7", 5000, { suitable: true, fits: false }),
		outside("8", 3000, { suitable: true, fits: true }),
		outside("9", 4000),
	];
	const { primary, supplements, skipped } = selectMaterials(answers, {
		requireSuitable: true,
	});
	assert.equal(primary.answerId, "8");
	assert.deepEqual(
		supplements.map((a) => a.answerId),
		["1"],
	);
	assert.deepEqual(
		skipped.map((s) => [s.answerId, s.reason]),
		[
			["1", "不是有决策和后续的亲历（AI 判断）"],
			["7", "不属于这一组的观点（AI 判断）"],
		],
	);
});

test("without the AI, only the group's own answers can be picked", () => {
	const answers = [outside("9", 5000), candidate("1", 10)];
	assert.equal(selectMaterials(answers).primary.answerId, "1");
	assert.equal(selectMaterials([outside("9", 5000)]).primary, null);
});

test("a deleted answer is skipped as deleted", () => {
	const deleted = {
		...classifyAnswer({
			answerId: "5",
			httpStatus: 404,
			error: "你似乎来到了没有知识存在的荒原",
		}),
		answerId: "5",
		voteCount: 999,
	};
	assert.deepEqual(deleted.reasons, [DELETED]);
	const { skipped } = selectMaterials([deleted, candidate("1", 10)]);
	assert.deepEqual(skipped, [{ answerId: "5", reason: DELETED }]);
});

test("换一篇 is offered while unjudged candidates remain", () => {
	const answers = [candidate("1", 900, true), outside("9", 50)];
	assert.equal(canSwitch(answers, { exclude: ["1"], judged: true }), true);
	assert.equal(
		canSwitch([candidate("1", 900, true)], { exclude: ["1"], judged: true }),
		false,
	);
});
