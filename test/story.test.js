import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
	askStory,
	chooseGap,
	clipStory,
	findGap,
	MAX_STORY_CHARS,
	parseStory,
	storyExamples,
} from "../extension/core/story.js";

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

/** Make DeepSeek reply with this JSON, and keep the messages it was sent. */
function replyWith(json) {
	const sent = [];
	globalThis.fetch = async (_url, { body }) => {
		sent.push(JSON.parse(body).messages);
		return Response.json({
			choices: [
				{ finish_reason: "stop", message: { content: JSON.stringify(json) } },
			],
		});
	};
	return sent;
}

const options = { apiKey: "k", model: "m", reasoningEffort: "none" };

const paragraphs = [
	{ id: "p1", text: "毕业那年我拿到了浙江一家公司的录用。" },
	{ id: "p2", text: "同时我也在准备调剂读研，导师说名额还不确定。" },
	{ id: "p3", text: "最后我去了浙江。两年后公司裁员，我又回去考研了。" },
];

const reply = {
	situation: [{ text: "作者拿到了浙江的录用。", paragraphs: [1, 9] }],
	decision: "去浙江工作，还是等调剂读研？",
	options: ["去浙江工作", "等调剂读研"],
	facts: [{ text: "导师说名额不确定。", paragraphs: [2, 2] }],
	choice: { text: "去了浙江。", option: 1, paragraphs: [3] },
	outcome: [{ text: "两年后被裁员，回去考研。", paragraphs: [3] }],
	reasons: [],
	gaps: [
		{
			factor: "名额",
			kind: "askable",
			question: "调剂名额有多大把握？",
			quote: "导师说名额 还不确定",
			paragraph: 2,
		},
		{
			factor: "裁员",
			kind: "hindsight",
			question: "公司稳不稳？",
			quote: "原文里没有这句",
			paragraph: 3,
		},
	],
};

test("parseStory maps paragraph numbers to the answer's own IDs", () => {
	const story = parseStory(JSON.stringify(reply), paragraphs);
	assert.deepEqual(story.preview.situation[0].pids, ["p1"]);
	assert.deepEqual(story.preview.facts[0].pids, ["p2"]);
	assert.deepEqual(story.reveal.choice, {
		text: "去了浙江。",
		pids: ["p3"],
		option: 1,
		quote: "最后我去了浙江。",
	});
	assert.equal(
		story.reveal.outcome[0].quote,
		"两年后公司裁员，我又回去考研了。",
	);
	assert.deepEqual(story.reveal.outcome[0].pids, ["p3"]);
});

test("parseStory drops a gap whose quote is not in its paragraph", () => {
	const story = parseStory(JSON.stringify(reply), paragraphs);
	assert.deepEqual(
		story.gaps.map((gap) => [gap.factor, gap.pid]),
		[["名额", "p2"]],
	);
});

test("parseStory refuses an outcome not tied to the answer", () => {
	const unbacked = {
		...reply,
		outcome: [{ text: "后来很好。", paragraphs: [7] }],
	};
	assert.throws(
		() => parseStory(JSON.stringify(unbacked), paragraphs),
		/没有对应到原文/,
	);
	assert.throws(() => parseStory("不是 JSON", paragraphs), /无法解析/);
});

test("parseStory keeps short example questions that are not gaps", () => {
	const story = parseStory(
		JSON.stringify({
			...reply,
			examples: [
				"导师怎么说？",
				"调剂名额 有多大把握？",
				"导师怎么说？",
				"这是一个远远超过二十四个字的问题，读者不会想看这么长的例子吧？",
				"浙江的工作做什么？",
				"家里支持吗？",
			],
		}),
		paragraphs,
	);
	assert.deepEqual(story.preview.examples, [
		"导师怎么说？",
		"浙江的工作做什么？",
		"家里支持吗？",
	]);
	assert.deepEqual(
		parseStory(JSON.stringify(reply), paragraphs).preview.examples,
		[],
	);
	assert.deepEqual(storyExamples([" 一个？ "], []), ["一个？"]);
});

test("parseStory forgets an option number out of range", () => {
	const story = parseStory(
		JSON.stringify({ ...reply, choice: { ...reply.choice, option: 5 } }),
		paragraphs,
	);
	assert.equal(story.reveal.choice.option, null);
});

test("clipStory keeps the opening and the closing of a long answer", () => {
	const long = Array.from({ length: 40 }, (_, i) => ({
		id: `p${i + 1}`,
		text: "字".repeat(500),
	}));
	const clipped = clipStory(long);
	const total = clipped.reduce((sum, p) => sum + p.text.length, 0);
	assert.ok(total <= MAX_STORY_CHARS);
	assert.equal(clipped[0].id, "p1");
	assert.equal(clipped.at(-1).id, "p40");
	assert.deepEqual(clipStory(paragraphs), paragraphs);
});

const askRequest = {
	questionId: "123",
	situation: ["作者拿到了浙江的录用。"],
	decision: "去浙江工作，还是等调剂读研？",
	facts: ["导师说名额不确定。", "家里希望作者早点工作。"],
	supplements: [{ author: null, text: "我当年也等过调剂。" }],
	history: [],
	question: "名额有多大把握？",
};

test("askStory sends only the preview and maps cited numbers to indexes", async () => {
	const sent = replyWith({
		answer: "作者只提到导师说名额不确定。",
		facts: [1, 1, 9],
		supplements: [1],
		covered: true,
	});
	const answer = await askStory(options, askRequest);
	assert.deepEqual(answer, {
		answer: "作者只提到导师说名额不确定。",
		facts: [0],
		supplements: [0],
		covered: true,
	});
	const context = sent[0][1].content;
	assert.match(context, /另一位答主/);
	assert.equal(sent[0].at(-1).content, "名额有多大把握？");
});

test("findGap counts a candidate the reply skips as unsure", async () => {
	replyWith({ candidates: [{ number: 1, status: "covered", inputs: [1] }] });
	const statuses = await findGap(options, {
		questionId: "123",
		candidates: [
			{ factor: "名额", question: "名额有多大把握？" },
			{ factor: "家人", question: "家里怎么想？" },
		],
		questions: ["名额稳吗？"],
	});
	assert.deepEqual(statuses, ["covered", "unsure"]);
});

test("chooseGap prefers an open askable angle, then hindsight", () => {
	const gaps = [
		{ factor: "a", kind: "hindsight" },
		{ factor: "b", kind: "askable" },
		{ factor: "c", kind: "askable" },
	];
	assert.equal(chooseGap(gaps, ["open", "covered", "open"]).factor, "c");
	assert.equal(chooseGap(gaps, ["open", "covered", "unsure"]).factor, "a");
	assert.equal(chooseGap(gaps, ["covered", "unsure", "covered"]), null);
});

test("parseStory accepts the shapes models drift into", () => {
	const drifted = {
		preview: {
			situation: "作者拿到了浙江的录用。",
			decision: { text: "去浙江工作，还是等调剂读研？" },
			options: ["去浙江工作", "等调剂读研"],
			facts: ["导师说名额不确定。"],
		},
		reveal: {
			choice: { text: "去了浙江。", option: "去浙江工作", paragraph: "第3段" },
			outcome: "两年后公司裁员，我又回去考研了。",
		},
		gaps: [{ factor: "名额", kind: "后来才知道", question: "名额稳吗？" }],
	};
	const story = parseStory(JSON.stringify(drifted), paragraphs);
	assert.equal(story.preview.situation[0].text, "作者拿到了浙江的录用。");
	assert.equal(story.preview.decision, "去浙江工作，还是等调剂读研？");
	assert.deepEqual(story.reveal.choice.pids, ["p3"]);
	assert.equal(story.reveal.choice.option, 1);
	// No numbers given: found by its wording.
	assert.deepEqual(story.reveal.outcome[0].pids, ["p3"]);
	assert.deepEqual(story.preview.facts[0].pids, ["p2"]);
	// A gap without its quote is dropped, not an error.
	assert.deepEqual(story.gaps, []);
});

test("parseStory still names what is missing", () => {
	assert.throws(
		() => parseStory(JSON.stringify({ decision: "选什么？" }), paragraphs),
		/格式不对（situation/,
	);
});
