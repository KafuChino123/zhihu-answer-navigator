import assert from "node:assert/strict";
import { test } from "node:test";
import {
	answerIdFromUrl,
	classifyAnswer,
	MAX_SUPPLEMENTS,
	MIN_PRIMARY_CHARS,
	MIN_SUPPLEMENT_CHARS,
	selectMaterials,
} from "../extension/core/capture.js";

const story =
	"那年考研没进第一志愿，我拿到了浙江一家公司的录用通知，月薪六千，十三薪，公司提供双人间。";

/** A fetched answer that passes every check; tests change one thing at a time. */
const good = (changes = {}) => ({
	answerId: "42",
	httpStatus: 200,
	returnedId: "42",
	author: "答主甲",
	voteCount: 100,
	paragraphs: [
		{ id: "p1", kind: "paragraph", text: story },
		{ id: "p2", kind: "paragraph", text: "后来我准备了调剂，最终去武汉读研。" },
	],
	imageCount: 0,
	truncated: false,
	paid: false,
	...changes,
});

test("a complete answer is verified and counted without whitespace", () => {
	const verdict = classifyAnswer(good());
	assert.equal(verdict.status, "verified");
	assert.deepEqual(verdict.reasons, []);
	assert.equal(verdict.textLength, [...story].length + 17);
});

test("image and video markers do not count as text", () => {
	const verdict = classifyAnswer(
		good({
			paragraphs: [
				{ id: "p1", kind: "paragraph", text: "短" },
				{ id: "p2", kind: "image", text: "[图片：很长很长的说明]" },
			],
			imageCount: 1,
		}),
	);
	assert.equal(verdict.textLength, 1);
});

test("login walls, errors, mismatches and empty bodies fail", () => {
	const login = classifyAnswer(
		good({ httpStatus: 403, error: "请您登录后查看更多专业优质内容。" }),
	);
	assert.equal(login.status, "failed");
	assert.deepEqual(login.reasons, ["需要登录知乎才能读取全文"]);
	assert.equal(
		classifyAnswer(good({ httpStatus: 404, error: "回答不存在" })).status,
		"failed",
	);
	assert.equal(classifyAnswer(good({ returnedId: "43" })).status, "failed");
	assert.equal(classifyAnswer(good({ paragraphs: [] })).status, "failed");
});

test("paid, truncated or cut-off bodies are partial", () => {
	for (const changes of [
		{ paid: true },
		{ truncated: true },
		{
			paragraphs: [
				{ id: "p1", kind: "paragraph", text: story },
				{ id: "p2", kind: "paragraph", text: "开通盐选会员即可查看全文" },
			],
		},
	]) {
		assert.equal(
			classifyAnswer(good(changes)).status,
			"partial",
			JSON.stringify(changes),
		);
	}
	assert.equal(
		classifyAnswer(good({ paid: true, truncated: true })).reasons.length,
		2,
	);
});

test("the story itself may mention logins or deletion", () => {
	const verdict = classifyAnswer(
		good({
			paragraphs: [
				{
					id: "p1",
					kind: "paragraph",
					text: `${story}那天我登录后查看，帖子已被作者删除。`,
				},
				{
					id: "p2",
					kind: "paragraph",
					text: "后来我准备了调剂，最终去武汉读研。",
				},
			],
		}),
	);
	assert.equal(verdict.status, "verified");
});

test("a picture-led body is unknown", () => {
	const verdict = classifyAnswer(
		good({
			imageCount: 3,
			paragraphs: [
				{ id: "p1", kind: "paragraph", text: "图在下面" },
				{ id: "p2", kind: "image", text: "[图片]" },
			],
		}),
	);
	assert.equal(verdict.status, "unknown");
	assert.match(verdict.reasons[0], /图片/);
});

/** A classified answer for selection tests. */
const candidate = (answerId, voteCount, textLength, status = "verified") => ({
	answerId,
	voteCount,
	textLength,
	status,
});

test("picks the most-voted complete answer that is long enough", () => {
	const answers = [
		candidate("short", 9000, 120),
		candidate("paid", 8000, 2000, "partial"),
		candidate("mid", 3000, MIN_PRIMARY_CHARS),
		candidate("top", 5000, 1500),
		candidate("small", 10, MIN_SUPPLEMENT_CHARS),
		candidate("thin", 20, MIN_SUPPLEMENT_CHARS - 1),
	];
	const { primary, supplements, skipped } = selectMaterials(answers);
	assert.equal(primary.answerId, "top");
	assert.deepEqual(
		skipped.map((s) => [s.answerId, s.reason]),
		[
			["short", "篇幅太短"],
			["paid", "正文不完整或读取失败"],
		],
	);
	// Supplements: verified, long enough to stand as a reference, by votes.
	assert.deepEqual(
		supplements.map((s) => s.answerId),
		["mid", "small"],
	);
});

test("keeps at most three supplements, the most voted", () => {
	const answers = [
		candidate("p", 100, 1000),
		...[1, 2, 3, 4, 5].map((n) => candidate(`s${n}`, n, 300)),
	];
	const { supplements } = selectMaterials(answers);
	assert.equal(supplements.length, MAX_SUPPLEMENTS);
	assert.deepEqual(
		supplements.map((s) => s.answerId),
		["s5", "s4", "s3"],
	);
});

test("answers without votes rank last, in group order", () => {
	const answers = [
		candidate("a", null, 800),
		candidate("b", null, 800),
		candidate("c", 1, 800),
	];
	assert.equal(selectMaterials(answers).primary.answerId, "c");
	assert.equal(
		selectMaterials(answers, { exclude: ["c"] }).primary.answerId,
		"a",
	);
});

test("换一篇 moves to the next primary and keeps the shown ones out", () => {
	const answers = [candidate("a", 3, 800), candidate("b", 2, 800)];
	const second = selectMaterials(answers, { exclude: ["a"] });
	assert.equal(second.primary.answerId, "b");
	// The earlier primary may support the new one.
	assert.deepEqual(
		second.supplements.map((s) => s.answerId),
		["a"],
	);
	assert.equal(selectMaterials(answers, { exclude: ["a", "b"] }).primary, null);
});

test("no primary means no supplements", () => {
	const { primary, supplements } = selectMaterials([
		candidate("a", 3, 100),
		candidate("b", 2, 300),
	]);
	assert.equal(primary, null);
	assert.deepEqual(supplements, []);
});

test("reads answer IDs from Zhihu answer URLs", () => {
	assert.equal(
		answerIdFromUrl("https://www.zhihu.com/question/1/answer/1824168489"),
		"1824168489",
	);
	assert.equal(
		answerIdFromUrl("https://www.zhihu.com/answer/77/?utm_source=x#c"),
		"77",
	);
	assert.equal(answerIdFromUrl("https://www.zhihu.com/question/1"), null);
	assert.equal(answerIdFromUrl(undefined), null);
});
