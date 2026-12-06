import { z } from "../vendor/zod.js";
import { AppError } from "./errors.js";

const ANSWERS_ENDPOINT =
	"https://developer.zhihu.com/api/v1/content/question_answers";
/** The Open API rejects a larger Limit ("Limit must be between 1 and 50"). */
const PAGE_LIMIT = 50;
const REQUEST_TIMEOUT_MS = 10_000;

export const MAX_SAMPLE = 50;

const EnvelopeSchema = z.object({
	Code: z.number(),
	Message: z.string().optional(),
	Data: z.unknown(),
});

const PageSchema = z.object({
	Items: z.array(
		z.object({
			ContentType: z.string(),
			ContentToken: z.union([z.string(), z.number().int()]).transform(String),
			Url: z.string(),
			Summary: z.string(),
		}),
	),
	Paging: z.object({
		IsEnd: z.boolean(),
		NextOffset: z.number().int().optional(),
	}),
});

/** @typedef {z.infer<typeof PageSchema>} AnswerPage */
/** @typedef {{ id: string, excerpt: string, url: string }} AnswerRecord */

export function canonicalQuestionUrl(questionId) {
	return `https://www.zhihu.com/question/${questionId}`;
}

/**
 * Fetch one page of answer summaries from the Zhihu Open API.
 * @returns {Promise<AnswerPage>}
 */
export async function fetchAnswerPage(accessSecret, questionId, offset) {
	const url = new URL(ANSWERS_ENDPOINT);
	url.searchParams.set("QuestionUrl", canonicalQuestionUrl(questionId));
	url.searchParams.set("Offset", String(offset));
	url.searchParams.set("Limit", String(PAGE_LIMIT));

	let response;
	try {
		response = await fetch(url, {
			headers: {
				Authorization: `Bearer ${accessSecret}`,
				"X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
			},
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
	} catch (cause) {
		throw new AppError(
			"zhihu_unreachable",
			"无法连接知乎开放平台，请稍后重试。",
			502,
			cause,
		);
	}

	const body = await response.json().catch((cause) => {
		throw new AppError(
			"zhihu_upstream",
			`知乎开放平台返回了无法解析的响应（HTTP ${response.status}）。`,
			502,
			cause,
		);
	});
	const envelope = EnvelopeSchema.safeParse(body);
	if (!envelope.success) {
		throw new AppError(
			"zhihu_upstream",
			`知乎开放平台响应格式异常（HTTP ${response.status}）。`,
			502,
			envelope.error,
		);
	}
	const { Code, Message, Data } = envelope.data;
	if (Code !== 0) throw businessError(Code, Message);

	const page = PageSchema.safeParse(Data);
	if (!page.success) {
		throw new AppError(
			"zhihu_upstream",
			"知乎开放平台返回的回答数据格式异常。",
			502,
			page.error,
		);
	}
	return page.data;
}

function businessError(code, message) {
	const detail = `（错误码 ${code}${message ? `：${message}` : ""}）`;
	switch (code) {
		case 20001:
			return new AppError(
				"zhihu_auth",
				`知乎开放平台鉴权失败，请检查 Access Secret${detail}。`,
				502,
			);
		case 30001:
			return new AppError(
				"zhihu_quota",
				`知乎开放平台额度已用完或请求过于频繁，请稍后再试${detail}。`,
				429,
			);
		default:
			return new AppError(
				"zhihu_upstream",
				`知乎开放平台请求失败${detail}。`,
				502,
			);
	}
}

/**
 * Collect up to MAX_SAMPLE usable answers, requesting a second page only when
 * the first one is short and the upstream says more exist.
 *
 * @param {(offset: number) => Promise<AnswerPage>} fetchPage
 * @returns {Promise<AnswerRecord[]>}
 */
export async function collectSample(fetchPage) {
	const records = new Map();
	const first = await fetchPage(0);
	addUsable(records, first.Items);

	if (records.size < MAX_SAMPLE && !first.Paging.IsEnd) {
		const next = first.Paging.NextOffset;
		if (next === undefined || next <= 0) {
			throw new AppError(
				"zhihu_pagination",
				"知乎开放平台的分页信息不完整，无法获取更多回答。",
				502,
			);
		}
		const second = await fetchPage(next);
		addUsable(records, second.Items);
	}

	if (records.size === 0) {
		throw new AppError(
			"empty_sample",
			"这个问题暂时没有可用的回答摘要，换一个回答更多的问题试试。",
			404,
		);
	}
	return [...records.values()].slice(0, MAX_SAMPLE);
}

function addUsable(records, items) {
	for (const item of items) {
		if (records.has(item.ContentToken)) continue;
		const excerpt = toPlainText(item.Summary);
		if (!excerpt || !isZhihuAnswerUrl(item.Url)) continue;
		records.set(item.ContentToken, {
			id: item.ContentToken,
			excerpt,
			url: item.Url,
		});
	}
}

function toPlainText(html) {
	return html
		.replace(/<[^>]*>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function isZhihuAnswerUrl(value) {
	const url = URL.parse(value);
	return (
		url !== null &&
		url.protocol === "https:" &&
		url.hostname === "www.zhihu.com" &&
		/\/answer\/\d+\/?$/.test(url.pathname)
	);
}
