import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { askFollowUp } from "../extension/core/follow-up.js";
import { analyzeAnswers } from "../extension/core/model.js";

const options = { apiKey: "k", model: "m", reasoningEffort: "none" };
const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

const respond = (status, body) => {
	globalThis.fetch = async () => Response.json(body, { status });
};

const reply = (finishReason, content) => ({
	choices: [{ finish_reason: finishReason, message: { content } }],
});

test("parses a complete reply", async () => {
	const analysis = {
		type: "stances",
		certainty: "leaning",
		judgment: [{ text: "判断", sourceAnswerIds: ["1"] }],
		groups: [],
	};
	respond(200, reply("stop", JSON.stringify(analysis)));
	const parsed = await analyzeAnswers(options, "问题");
	assert.equal(parsed.type, "stances");
});

test("maps DeepSeek failures to reader-facing errors", async () => {
	const cases = [
		[401, {}, "model_auth"],
		[402, {}, "model_balance"],
		[429, {}, "model_rate_limited"],
		[500, {}, "model_error"],
		[200, { choices: [] }, "model_error"],
		[200, reply("length", "{"), "model_invalid"],
	];
	for (const [status, body, code] of cases) {
		respond(status, body);
		await assert.rejects(analyzeAnswers(options, "问题"), { code }, code);
	}
});

const followUpAnalysis = {
	questionUrl: "https://www.zhihu.com/question/123",
	judgment: [{ text: "两种做法", sourceAnswerIds: ["72"] }],
	groups: [],
	answers: [
		{ id: "72", excerpt: "先租比较灵活" },
		{ id: "83", excerpt: "买房适合长期居住" },
	],
};

const followUpRequest = {
	questionId: "123",
	analyzedAt: 100,
	question: "展开这条回答",
	answerId: "72",
	quote: "先租比较灵活",
	turns: [
		{
			question: "先列出不同做法",
			reply: { text: "其中一条建议先租", sourceAnswerIds: ["72"] },
		},
	],
};

test("continues the conversation using numbered excerpts and the selected answer", async () => {
	const expected = {
		text: "先租的理由是保留灵活性。",
		sourceAnswerIds: ["72"],
	};
	let sent;
	globalThis.fetch = async (_url, { body }) => {
		sent = JSON.parse(body);
		return Response.json(reply("stop", JSON.stringify(expected)));
	};

	assert.deepEqual(
		await askFollowUp(options, followUpAnalysis, followUpRequest),
		expected,
	);
	const [, context, previousQuestion, previousReply, latestQuestion] =
		sent.messages;
	assert.match(
		context.content,
		/"number":1,"id":"72","excerpt":"先租比较灵活"/,
	);
	assert.match(previousQuestion.content, /先列出不同做法/);
	assert.equal(previousReply.role, "assistant");
	assert.deepEqual(
		JSON.parse(previousReply.content),
		followUpRequest.turns[0].reply,
	);
	assert.deepEqual(JSON.parse(latestQuestion.content), {
		question: "展开这条回答",
		answerId: "72",
		quote: "先租比较灵活",
	});
});

test("rejects a selected or cited answer outside the active analysis", async () => {
	let calls = 0;
	globalThis.fetch = async () => {
		calls += 1;
		return Response.json(
			reply("stop", '{"text":"错误来源","sourceAnswerIds":["999"]}'),
		);
	};
	await assert.rejects(
		askFollowUp(options, followUpAnalysis, {
			...followUpRequest,
			answerId: "999",
		}),
		{ code: "invalid_source" },
	);
	assert.equal(calls, 0);
	await assert.rejects(
		askFollowUp(options, followUpAnalysis, followUpRequest),
		{
			code: "model_invalid",
		},
	);
	assert.equal(calls, 1);
});
