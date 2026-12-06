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
	quote: { text: "买房适合长期居住", answerId: "83" },
	turns: [
		{ question: "先列出不同做法", reply: { text: "其中一条建议先租[1]" } },
	],
};

/** A DeepSeek SSE body: content deltas, then a finish reason. */
const streamed = (deltas, finishReason = "stop") => {
	const chunk = (delta, finish_reason = null) =>
		`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;
	const events = [
		...deltas.map((content) => chunk({ content })),
		chunk({}, finishReason),
		"data: [DONE]\n\n",
	];
	// Split across reads so lines arrive in pieces.
	const text = events.join("");
	const pieces = [text.slice(0, 17), text.slice(17, 60), text.slice(60)];
	return new Response(
		new ReadableStream({
			start(controller) {
				for (const piece of pieces) {
					controller.enqueue(new TextEncoder().encode(piece));
				}
				controller.close();
			},
		}),
	);
};

const collect = async (events) => {
	const all = [];
	for await (const event of events) all.push(event);
	return all;
};

test("streams a reply to the follow-up from numbered excerpts and history", async () => {
	let sent;
	globalThis.fetch = async (_url, { body }) => {
		sent = JSON.parse(body);
		return streamed(["先租", "更灵活[1]"]);
	};

	const events = await collect(
		askFollowUp(options, followUpAnalysis, followUpRequest),
	);

	assert.deepEqual(events, [
		{ type: "delta", text: "先租" },
		{ type: "delta", text: "更灵活[1]" },
		{ type: "done", truncated: false },
	]);
	assert.equal(sent.stream, true);
	const [, context, previousQuestion, previousReply, latestQuestion] =
		sent.messages;
	assert.match(context.content, /"number":1,"excerpt":"先租比较灵活"/);
	assert.doesNotMatch(context.content, /"72"/);
	assert.match(previousQuestion.content, /先列出不同做法/);
	assert.deepEqual(previousReply, {
		role: "assistant",
		content: "其中一条建议先租[1]",
	});
	assert.deepEqual(JSON.parse(latestQuestion.content), {
		question: "展开这条回答",
		answerNumber: 1,
		quote: { text: "买房适合长期居住", answerNumber: 2 },
	});
});

test("marks a reply cut off by the token limit as truncated", async () => {
	globalThis.fetch = async () => streamed(["很长"], "length");
	const events = await collect(
		askFollowUp(options, followUpAnalysis, followUpRequest),
	);
	assert.deepEqual(events.at(-1), { type: "done", truncated: true });
});

test("fails a reply the model stopped for another reason", async () => {
	globalThis.fetch = async () => streamed(["部分"], "content_filter");
	await assert.rejects(
		collect(askFollowUp(options, followUpAnalysis, followUpRequest)),
		{ code: "model_invalid" },
	);
});

test("rejects a quoted answer or passage from outside the analysis before calling the model", async () => {
	let calls = 0;
	globalThis.fetch = async () => {
		calls += 1;
		return streamed(["不该调用"]);
	};
	for (const outside of [
		{ answerId: "999" },
		{ quote: { text: "别处的片段", answerId: "999" } },
	]) {
		assert.throws(
			() =>
				askFollowUp(options, followUpAnalysis, {
					...followUpRequest,
					...outside,
				}),
			{ code: "invalid_source" },
		);
	}
	assert.equal(calls, 0);
});
