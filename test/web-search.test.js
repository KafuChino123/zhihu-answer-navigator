import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
	askFollowUp,
	FollowUpRequestSchema,
} from "../extension/core/follow-up.js";
import { streamText } from "../extension/core/model.js";
import { collect, sse, streamed } from "./sse.js";

const options = { apiKey: "k", model: "m", reasoningEffort: "none" };
const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

const analysis = {
	judgment: [{ text: "先租更灵活", sourceAnswerIds: ["72"] }],
	groups: [],
	answers: [{ id: "72", excerpt: "先租比较灵活" }],
};

const request = {
	questionId: "123",
	analyzedAt: 100,
	question: "北京首套房首付比例是多少？",
	turns: [],
};

/** Each call gets the next response; the bodies sent are kept in order. */
const respondInTurn = (...responses) => {
	const sent = [];
	globalThis.fetch = async (_url, { body }) => {
		sent.push(JSON.parse(body));
		return responses[sent.length - 1]();
	};
	return sent;
};

const source = (url, title, site_name) => ({
	type: "url",
	url,
	title,
	snippet: "摘要",
	site_name,
});

/** A web-searched reply the way DeepSeek streams it. */
const searchedReply = ({ queries, content, sources, cited }) =>
	sse([
		{ delta: { role: "assistant", content: "" }, finish_reason: null },
		{
			delta: {},
			server_tool_event: {
				type: "call_started",
				call: { action: { type: "search", queries } },
			},
			finish_reason: null,
		},
		{
			delta: {},
			server_tool_event: { type: "call_completed", call: { sources } },
			finish_reason: null,
		},
		...content.map((text) => ({
			delta: { content: text },
			finish_reason: null,
		})),
		{
			delta: {
				content: "",
				annotations: cited.map(([url, title]) => ({
					type: "url_citation",
					url_citation: { url, title, start_index: 0, end_index: 4 },
				})),
				server_tool_calls: [{ index: 0, calls: [{ sources }] }],
			},
			finish_reason: "stop",
		},
	]);

const text = (events, type) =>
	events
		.filter((event) => event.type === type)
		.map((event) => event.text)
		.join("");

test("searches the web only for what the reply marks as missing", async () => {
	const sent = respondInTurn(
		() =>
			streamed([
				"这次分析没有覆盖首付比例。\n【需",
				"要联网】北京首套房首付比例",
			]),
		() =>
			searchedReply({
				queries: ["北京 首套房 首付比例 2026"],
				content: ["北京首套房", "最低首付 15%。"],
				sources: [
					source("https://a.example/1", "北京首付新政", "甲网"),
					source("https://b.example/2", "LPR 报价", "乙网"),
				],
				cited: [
					["https://a.example/1", "title: 北京首付新政"],
					["https://a.example/1", "北京首付新政"],
				],
			}),
	);

	const events = await collect(askFollowUp(options, analysis, request));

	assert.equal(text(events, "delta"), "这次分析没有覆盖首付比例。\n");
	assert.equal(text(events, "web"), "北京首套房最低首付 15%。");
	assert.deepEqual(
		events.filter((event) => event.type === "search"),
		[
			{ type: "search", queries: [] },
			{ type: "search", queries: ["北京 首套房 首付比例 2026"] },
		],
	);
	assert.deepEqual(events.at(-2), {
		type: "web_done",
		truncated: false,
		pages: [
			{ url: "https://a.example/1", title: "北京首付新政", site: "甲网" },
		],
	});
	assert.deepEqual(events.at(-1), { type: "done", truncated: false });

	const [first, web] = sent;
	assert.equal(first.tools, undefined);
	assert.deepEqual(web.tools, [{ type: "deepseek_web_search" }]);
	assert.deepEqual(JSON.parse(web.messages[1].content), {
		question: "北京首套房首付比例是多少？",
		reply: "这次分析没有覆盖首付比例。",
		missing: "北京首套房首付比例",
	});
});

test("streams a reply without the mark in full and never searches", async () => {
	for (const deltas of [["例如【", "注】见第一条"], ["结尾停在【"]]) {
		const sent = respondInTurn(() => streamed(deltas));
		const events = await collect(askFollowUp(options, analysis, request));
		assert.equal(text(events, "delta"), deltas.join(""));
		assert.equal(sent.length, 1);
		assert.ok(!events.some((event) => event.type === "search"));
	}
});

test("withholds a supplement the model wrote without searching", async () => {
	respondInTurn(
		() => streamed(["没有覆盖。\n【需要联网】首付比例"]),
		() => streamed(["凭记忆写的数字"]),
	);
	const events = await collect(askFollowUp(options, analysis, request));
	assert.equal(text(events, "web"), "");
	assert.deepEqual(events.at(-2), {
		type: "web_failed",
		message: "没有搜到可用的网页，这部分没有补充。",
	});
	assert.deepEqual(events.at(-1), { type: "done", truncated: false });
});

test("keeps the reply when the web search fails", async () => {
	respondInTurn(
		() => streamed(["没有覆盖。\n【需要联网】首付比例"]),
		() => new Response("", { status: 500 }),
	);
	const events = await collect(askFollowUp(options, analysis, request));
	assert.equal(text(events, "delta"), "没有覆盖。\n");
	assert.deepEqual(events.at(-2), {
		type: "web_failed",
		message: "联网补充失败：DeepSeek 调用失败（HTTP 500）。",
	});
	assert.deepEqual(events.at(-1), { type: "done", truncated: false });
});

test("lists the first web pages read when the reply cites none", async () => {
	globalThis.fetch = async () =>
		searchedReply({
			queries: ["q"],
			content: ["答案"],
			sources: [
				source("ftp://x.example/", "不是网页"),
				source("https://p.example/0", "<table><tr><td>排名</td>", "某站"),
				...Array.from({ length: 5 }, (_, i) =>
					source(`https://p.example/${i + 1}`, i === 0 ? "租金报告" : ""),
				),
			],
			cited: [],
		});
	const events = await collect(
		streamText(options, [], { maxTokens: 10, webSearch: true }),
	);
	assert.deepEqual(
		events.at(-1).pages.map((page) => [page.url, page.title]),
		[
			["https://p.example/0", "某站"],
			["https://p.example/1", "租金报告"],
			["https://p.example/2", "p.example"],
			["https://p.example/3", "p.example"],
			["https://p.example/4", "p.example"],
		],
	);
});

test("sends an earlier web supplement back as labelled history", async () => {
	const turns = [
		{
			question: "利率呢？",
			reply: { text: "", web: { text: "主流利率 3.05%。" } },
		},
	];
	assert.ok(FollowUpRequestSchema.safeParse({ ...request, turns }).success);
	assert.ok(
		!FollowUpRequestSchema.safeParse({
			...request,
			turns: [{ question: "利率呢？", reply: { text: "", web: { text: "" } } }],
		}).success,
	);

	const sent = respondInTurn(() => streamed(["好的"]));
	await collect(askFollowUp(options, analysis, { ...request, turns }));
	assert.deepEqual(sent[0].messages[3], {
		role: "assistant",
		content: "联网补充：主流利率 3.05%。",
	});
});
