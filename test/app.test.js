import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../server/src/app.js";
import { loadConfig } from "../server/src/config.js";

const item = (id) => ({
	ContentType: "answer",
	ContentToken: id,
	Url: `https://www.zhihu.com/question/123/answer/${id}`,
	Summary: `摘要 ${id}`,
});

function appWith(analysis, env = {}) {
	const calls = { pages: [], messages: [] };
	const analyzer = {
		fetchPage: async (questionId, offset) => {
			calls.pages.push([questionId, offset]);
			return { Items: [item("1"), item("2")], Paging: { IsEnd: true } };
		},
		analyzeAnswers: async (message) => {
			calls.messages.push(message);
			return analysis;
		},
	};
	return { app: createApp(loadConfig(env), () => analyzer), calls };
}

const post = (app, body) =>
	app.request("/api/analyze", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

const validAnalysis = {
	type: "viewpoints",
	certainty: "leaning",
	judgment: [{ text: "判断", sourceAnswerIds: ["1"] }],
	groups: [
		{
			title: "观点",
			points: [{ text: "理由", sourceAnswerIds: ["2"] }],
			answerIds: ["2"],
		},
	],
};

test("rejects malformed question IDs without calling upstream", async () => {
	const { app, calls } = appWith(validAnalysis);
	for (const questionId of ["12a", "", "../1", 123]) {
		const response = await post(app, { questionId });
		assert.equal(response.status, 400);
		assert.equal((await response.json()).error.code, "invalid_request");
	}
	assert.equal(calls.pages.length, 0);
});

test("returns the analysis with server-side source records", async () => {
	const { app, calls } = appWith(validAnalysis);
	const response = await post(app, {
		questionId: "123",
		questionTitle: `  ${"长".repeat(500)}  `,
	});
	assert.equal(response.status, 200);
	const body = await response.json();
	assert.equal(body.provenance, "live");
	assert.equal(body.analyzedCount, 2);
	assert.equal(body.type, "viewpoints");
	assert.equal(body.certainty, "leaning");
	assert.deepEqual(body.judgment, validAnalysis.judgment);
	assert.deepEqual(body.groups, validAnalysis.groups);
	assert.deepEqual(
		body.answers.map((answer) => answer.url),
		[item("1").Url, item("2").Url],
	);
	assert.deepEqual(calls.pages, [["123", 0]]);
	assert.equal(calls.messages.length, 1);
	assert.match(
		calls.messages[0],
		/问题链接：https:\/\/www\.zhihu\.com\/question\/123\n/,
	);
	assert.match(
		calls.messages[0],
		new RegExp(`问题标题：${"长".repeat(200)}\n`),
	);
});

test("rejects model output that cites answers outside the sample", async () => {
	const { app } = appWith({
		...validAnalysis,
		judgment: [{ text: "判断", sourceAnswerIds: ["99"] }],
	});
	const response = await post(app, { questionId: "123" });
	assert.equal(response.status, 502);
	assert.equal((await response.json()).error.code, "model_invalid");
});

test("restricts the public demo to allowed questions", async () => {
	const { app, calls } = appWith(validAnalysis, {
		ALLOWED_QUESTION_IDS: "123",
	});
	const response = await post(app, { questionId: "456" });
	assert.equal(response.status, 403);
	assert.equal(calls.pages.length, 0);
});
