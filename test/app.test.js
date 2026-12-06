import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../extension/core/errors.js";
import { createApp } from "../server/src/app.js";
import { loadConfig } from "../server/src/config.js";

const item = (id) => ({
	ContentType: "answer",
	ContentToken: id,
	Url: `https://www.zhihu.com/question/123/answer/${id}`,
	Summary: `摘要 ${id}`,
});

/** @param {object | (() => Promise<object>)} analysis A result, or a function producing one per call. */
function appWith(analysis, env = {}) {
	const calls = {
		pages: [],
		messages: [],
		followUps: [],
		judged: [],
		stories: [],
	};
	const analyzer = {
		fetchPage: async (questionId, offset) => {
			calls.pages.push([questionId, offset]);
			return { Items: [item("1"), item("2")], Paging: { IsEnd: true } };
		},
		analyzeAnswers: async (message) => {
			calls.messages.push(message);
			return typeof analysis === "function" ? analysis() : analysis;
		},
		judgeSuitability: async (request) => {
			calls.judged.push(request);
			return request.answers.map(({ answerId }) => ({
				answerId,
				firsthand: true,
				decision: "接工作还是读研？",
				outcome: true,
				suitable: true,
				reason: "亲历，有后续",
			}));
		},
		story: async (task, request) => {
			calls.stories.push([task, request]);
			return { task };
		},
		followUp: (analysis, request) => {
			calls.followUps.push({ analysis, request });
			return (async function* () {
				yield { type: "delta", text: "追问" };
				if (request.question === "中途失败") {
					throw new AppError(
						"model_unreachable",
						"DeepSeek 连接中断，请重试。",
						502,
					);
				}
				yield { type: "delta", text: "回复[2]" };
				yield { type: "done", truncated: false };
			})();
		},
	};
	return { app: createApp(loadConfig(env), () => analyzer), calls };
}

const post = (
	app,
	body,
	{ address = "10.0.0.1", headers = {}, path = "/api/analyze" } = {},
) =>
	app.request(
		path,
		{
			method: "POST",
			headers: { "Content-Type": "application/json", ...headers },
			body: JSON.stringify(body),
		},
		{ incoming: { socket: { remoteAddress: address } } },
	);

/** Events of an NDJSON follow-up stream. */
const readEvents = async (response) =>
	(await response.text())
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));

const validAnalysis = {
	type: "stances",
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
	assert.equal(typeof body.analyzedAt, "number");
	assert.equal(body.analyzedCount, 2);
	assert.equal(body.type, "stances");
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

test("analyzes each question once while its result is cached", async () => {
	const { app, calls } = appWith(validAnalysis);
	const responses = await Promise.all([
		post(app, { questionId: "123" }),
		post(app, { questionId: "123" }),
	]);
	const later = await post(app, { questionId: "123" });
	const [first, second, third] = await Promise.all(
		[...responses, later].map((response) => response.json()),
	);
	assert.equal(calls.messages.length, 1);
	assert.equal(second.analyzedAt, first.analyzedAt);
	assert.equal(third.analyzedAt, first.analyzedAt);
	await post(app, { questionId: "456" });
	assert.equal(calls.messages.length, 2);
});

test("analyzes a cached question again on request, reusing its answers", async () => {
	const { app, calls } = appWith(validAnalysis);
	await post(app, { questionId: "123" });
	const fresh = await post(app, { questionId: "123", fresh: true });
	assert.equal(fresh.status, 200);
	assert.equal(calls.messages.length, 2);
	assert.deepEqual(calls.pages, [["123", 0]]);
	// Later readers get the new analysis.
	await post(app, { questionId: "123" });
	assert.equal(calls.messages.length, 2);
});

test("shares an analysis in progress with a fresh request", async () => {
	const { app, calls } = appWith(validAnalysis);
	await Promise.all([
		post(app, { questionId: "123" }),
		post(app, { questionId: "123", fresh: true }),
	]);
	assert.equal(calls.messages.length, 1);
});

/** Analyses told apart by their judgment, one per model call. */
function numberedAnalyses({ failOn } = {}) {
	let runs = 0;
	return async () => {
		runs += 1;
		if (runs === failOn) throw new Error("upstream down");
		// Keeps analyzedAt distinct between runs.
		await new Promise((resolve) => setTimeout(resolve, 2));
		return {
			...validAnalysis,
			judgment: [{ text: `判断 ${runs}`, sourceAnswerIds: ["1"] }],
		};
	};
}

const followUp = (app, analyzedAt) =>
	post(
		app,
		{ questionId: "123", analyzedAt, question: "展开理由", turns: [] },
		{ path: "/api/follow-up" },
	);

test("follow-ups after a fresh analysis use it and turn the earlier one away", async () => {
	const { app, calls } = appWith(numberedAnalyses());
	const earlier = await (await post(app, { questionId: "123" })).json();
	const fresh = await (
		await post(app, { questionId: "123", fresh: true })
	).json();
	assert.notEqual(fresh.analyzedAt, earlier.analyzedAt);

	const response = await followUp(app, fresh.analyzedAt);
	assert.equal(response.status, 200);
	await response.text();
	assert.deepEqual(calls.followUps.at(-1).analysis.judgment, fresh.judgment);

	const expired = await followUp(app, earlier.analyzedAt);
	assert.equal(expired.status, 409);
	assert.equal((await expired.json()).error.code, "analysis_expired");
	assert.equal(calls.followUps.length, 1);
});

test("a failed fresh analysis leaves the previous one in place", async () => {
	const { app, calls } = appWith(numberedAnalyses({ failOn: 2 }));
	const earlier = await (await post(app, { questionId: "123" })).json();
	const failed = await post(app, { questionId: "123", fresh: true });
	assert.equal(failed.status, 500);

	const later = await (await post(app, { questionId: "123" })).json();
	assert.equal(later.analyzedAt, earlier.analyzedAt);
	assert.equal(calls.messages.length, 2);
	const response = await followUp(app, earlier.analyzedAt);
	assert.equal(response.status, 200);
	await response.text();
});

test("a follow-up during a fresh analysis uses the one it replaces", async () => {
	let release;
	const gate = new Promise((resolve) => {
		release = resolve;
	});
	const { app, calls } = appWith(async () => {
		if (calls.messages.length === 2) {
			await gate;
			throw new Error("upstream down");
		}
		return validAnalysis;
	});
	const earlier = await (await post(app, { questionId: "123" })).json();
	const rerun = post(app, { questionId: "123", fresh: true });
	while (calls.messages.length < 2) {
		await new Promise((resolve) => setTimeout(resolve, 1));
	}
	const response = followUp(app, earlier.analyzedAt);
	// The rerun fails only once the follow-up is waiting for an analysis.
	await new Promise((resolve) => setTimeout(resolve, 20));
	release();
	assert.equal((await rerun).status, 500);
	assert.equal((await response).status, 200);
});

test("limits fresh analyses more tightly than other requests", async () => {
	const { app, calls } = appWith(validAnalysis);
	for (let n = 0; n < 5; n++) {
		const response = await post(app, { questionId: "123", fresh: true });
		assert.equal(response.status, 200);
	}
	const limited = await post(app, { questionId: "123", fresh: true });
	assert.equal(limited.status, 429);
	assert.equal((await limited.json()).error.code, "rate_limited");
	assert.equal(calls.messages.length, 5);
	assert.equal((await post(app, { questionId: "123" })).status, 200);
});

test("does not cache a failed analysis", async () => {
	let attempts = 0;
	const { app } = appWith(async () => {
		attempts += 1;
		if (attempts === 1) throw new Error("upstream down");
		return validAnalysis;
	});
	assert.equal((await post(app, { questionId: "123" })).status, 500);
	assert.equal((await post(app, { questionId: "123" })).status, 200);
});

test("rate-limits each client address", async () => {
	const { app } = appWith(validAnalysis);
	for (let i = 0; i < 20; i++) {
		assert.equal((await post(app, { questionId: "123" })).status, 200);
	}
	const limited = await post(app, { questionId: "123" });
	assert.equal(limited.status, 429);
	assert.equal((await limited.json()).error.code, "rate_limited");
	const other = await post(app, { questionId: "123" }, { address: "10.0.0.2" });
	assert.equal(other.status, 200);
});

test("behind a trusted proxy, keys rate limits on the forwarded client", async () => {
	const { app } = appWith(validAnalysis, { TRUST_PROXY: "true" });
	const from = (client) => ({
		headers: { "X-Forwarded-For": `1.2.3.4, ${client}` },
	});
	for (let i = 0; i < 20; i++) {
		await post(app, { questionId: "123" }, from("5.5.5.5"));
	}
	const limited = await post(app, { questionId: "123" }, from("5.5.5.5"));
	assert.equal(limited.status, 429);
	const other = await post(app, { questionId: "123" }, from("6.6.6.6"));
	assert.equal(other.status, 200);
});

test("uses the same version of the analysis on successive follow-ups without calling Zhihu again", async () => {
	const { app, calls } = appWith(validAnalysis);
	const analysis = await (await post(app, { questionId: "123" })).json();
	const send = (body) =>
		post(
			app,
			{
				questionId: "123",
				analyzedAt: analysis.analyzedAt,
				turns: [],
				...body,
			},
			{ path: "/api/follow-up" },
		);

	const first = await send({ question: "概括第二条回答" });
	assert.equal(first.status, 200);
	assert.match(first.headers.get("content-type"), /application\/x-ndjson/);
	const events = await readEvents(first);
	assert.deepEqual(events, [
		{ type: "delta", text: "追问" },
		{ type: "delta", text: "回复[2]" },
		{ type: "done", truncated: false },
	]);
	const turns = [
		{ question: "概括第二条回答", reply: { text: "追问回复[2]" } },
	];
	const second = await send({
		question: "展开刚才那条",
		answerId: "2",
		quote: { text: "摘要 2", answerId: "2", author: "只给读者看" },
		turns,
	});

	assert.equal(second.status, 200);
	assert.deepEqual(await readEvents(second), events);
	assert.deepEqual(calls.pages, [["123", 0]]);
	assert.equal(calls.messages.length, 1);
	assert.deepEqual(calls.followUps[1].analysis.answers, analysis.answers);
	assert.deepEqual(calls.followUps[1].request.turns, turns);
	assert.equal(calls.followUps[1].request.answerId, "2");
	assert.deepEqual(calls.followUps[1].request.quote, {
		text: "摘要 2",
		answerId: "2",
	});
});

test("rejects follow-ups for another question or an outdated analysis", async () => {
	const { app, calls } = appWith(validAnalysis);
	const { analyzedAt } = await (await post(app, { questionId: "123" })).json();
	for (const [questionId, version] of [
		["123", analyzedAt - 1],
		["456", analyzedAt],
	]) {
		const response = await post(
			app,
			{
				questionId,
				analyzedAt: version,
				question: "展开理由",
				turns: [],
			},
			{ path: "/api/follow-up" },
		);
		assert.equal(response.status, 409);
		assert.equal((await response.json()).error.code, "analysis_expired");
	}
	assert.equal(calls.followUps.length, 0);
	assert.deepEqual(calls.pages, [["123", 0]]);
});

test("ends a follow-up stream that fails midway with an error event", async () => {
	const { app } = appWith(validAnalysis);
	const { analyzedAt } = await (await post(app, { questionId: "123" })).json();
	const response = await post(
		app,
		{ questionId: "123", analyzedAt, question: "中途失败", turns: [] },
		{ path: "/api/follow-up" },
	);
	assert.equal(response.status, 200);
	assert.deepEqual(await readEvents(response), [
		{ type: "delta", text: "追问" },
		{ type: "error", message: "DeepSeek 连接中断，请重试。" },
	]);
});

test("judges 先别看原文 candidates the reader's browser sent", async () => {
	const { app, calls } = appWith(validAnalysis);
	const response = await post(
		app,
		{ questionId: "123", answers: [{ answerId: "456", text: "正文" }] },
		{ path: "/api/suitability" },
	);
	assert.equal(response.status, 200);
	const { judgments } = await response.json();
	assert.deepEqual(
		judgments.map((j) => [j.answerId, j.suitable]),
		[["456", true]],
	);
	assert.equal(calls.judged.length, 1);
	assert.equal(calls.pages.length, 0);
});

test("rejects oversized or malformed suitability requests", async () => {
	const { app, calls } = appWith(validAnalysis);
	for (const body of [
		{ questionId: "123", answers: [] },
		{ questionId: "x", answers: [{ answerId: "1", text: "正文" }] },
		{ questionId: "123", answers: [{ answerId: "../1", text: "正文" }] },
		{
			questionId: "123",
			answers: [{ answerId: "1", text: "长".repeat(4000) }],
		},
		{
			questionId: "123",
			answers: Array.from({ length: 9 }, (_, i) => ({
				answerId: String(i + 1),
				text: "正文",
			})),
		},
	]) {
		const response = await post(app, body, { path: "/api/suitability" });
		assert.equal(response.status, 400);
	}
	assert.equal(calls.judged.length, 0);
});

test("a demo backend judges only its allowed questions", async () => {
	const { app, calls } = appWith(validAnalysis, {
		ALLOWED_QUESTION_IDS: "386853553",
	});
	const response = await post(
		app,
		{ questionId: "123", answers: [{ answerId: "456", text: "正文" }] },
		{ path: "/api/suitability" },
	);
	assert.equal(response.status, 403);
	assert.equal(calls.judged.length, 0);
});

test("runs a 先别看原文 story step the reader's browser asked for", async () => {
	const { app, calls } = appWith(validAnalysis);
	const response = await post(
		app,
		{
			questionId: "123",
			candidates: [{ factor: "名额", question: "名额稳吗？" }],
			questions: ["家里怎么想？"],
		},
		{ path: "/api/story/gap" },
	);
	assert.equal(response.status, 200);
	assert.deepEqual(await response.json(), { result: { task: "gap" } });
	assert.equal(calls.stories[0][0], "gap");
});

test("rejects unknown story steps and malformed story requests", async () => {
	const { app, calls } = appWith(validAnalysis);
	const unknown = await post(
		app,
		{ questionId: "123" },
		{ path: "/api/story/reveal" },
	);
	assert.equal(unknown.status, 404);
	for (const [task, body] of [
		["prepare", { questionId: "123", paragraphs: [] }],
		[
			"prepare",
			{
				questionId: "123",
				paragraphs: [{ id: "p1", text: "长".repeat(13000) }],
			},
		],
		[
			"ask",
			{
				questionId: "123",
				situation: ["处境"],
				decision: "选择？",
				facts: [],
				supplements: [],
				history: [],
				question: "问".repeat(201),
			},
		],
		["gap", { questionId: "123", candidates: [], questions: [] }],
	]) {
		const response = await post(app, body, { path: `/api/story/${task}` });
		assert.equal(response.status, 400, `${task} should be rejected`);
	}
	assert.equal(calls.stories.length, 0);
});

test("a demo backend runs story steps only for its allowed questions", async () => {
	const { app, calls } = appWith(validAnalysis, {
		ALLOWED_QUESTION_IDS: "386853553",
	});
	const response = await post(
		app,
		{ questionId: "123", paragraphs: [{ id: "p1", text: "正文" }] },
		{ path: "/api/story/prepare" },
	);
	assert.equal(response.status, 403);
	assert.equal(calls.stories.length, 0);
});
