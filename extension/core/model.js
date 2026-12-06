import { z } from "../vendor/zod.js";
import { parseAnalysis, SYSTEM_PROMPT } from "./analysis.js";
import { AppError } from "./errors.js";
import { readLines } from "./lines.js";

const COMPLETIONS_ENDPOINT = "https://api.deepseek.com/chat/completions";

export const DEFAULT_MODEL = "deepseek-flash";
/** `none` turns DeepSeek's thinking mode off. */
export const REASONING_EFFORTS = ["none", "low", "high", "max"];
/** Thinking took ~136 s per analysis on v4-pro; off, an analysis takes seconds. */
export const DEFAULT_REASONING_EFFORT = "none";

const CompletionSchema = z.object({
	choices: z
		.array(
			z.object({
				finish_reason: z.string(),
				message: z.object({ content: z.string().nullable() }),
			}),
		)
		.min(1),
});

/**
 * Ask DeepSeek to analyze the evidence. One call per analysis.
 * @param {{ apiKey: string, model: string, reasoningEffort: string }} options
 * @param {string} userMessage
 * @returns {Promise<import("./analysis.js").Analysis>}
 */
export async function analyzeAnswers(options, userMessage) {
	return parseAnalysis(
		await completeJson(options, [
			{ role: "system", content: SYSTEM_PROMPT },
			{ role: "user", content: userMessage },
		]),
	);
}

/**
 * @typedef {{ apiKey: string, model: string, reasoningEffort: string }} ModelOptions
 * @typedef {{ role: string, content: string }[]} Messages
 */

/**
 * One complete JSON reply.
 * @param {ModelOptions} options
 * @param {Messages} messages
 * @param {AbortSignal} [signal]
 */
export async function completeJson(options, messages, signal) {
	const response = await requestCompletion(
		options,
		{ messages, response_format: { type: "json_object" } },
		signal,
	);
	const completion = CompletionSchema.safeParse(
		await response.json().catch(() => undefined),
	);
	if (!completion.success) {
		throw new AppError(
			"model_error",
			"DeepSeek 返回的响应格式异常。",
			502,
			completion.error,
		);
	}
	const [choice] = completion.data.choices;
	if (choice.finish_reason !== "stop") {
		throw new AppError(
			"model_invalid",
			`模型没有返回完整的结果（${choice.finish_reason}）。`,
			502,
		);
	}
	return choice.message.content;
}

const PageSchema = z.object({ url: z.string(), title: z.string().nullish() });
/** Offsets count Unicode code points in the whole reply; end is exclusive. */
const CitationSchema = PageSchema.extend({
	start_index: z.number().int().nonnegative(),
	end_index: z.number().int().nonnegative(),
});

const ChunkSchema = z.object({
	choices: z.array(
		z.object({
			delta: z.object({
				content: z.string().nullish(),
				annotations: z
					.array(z.object({ url_citation: CitationSchema.optional() }))
					.nullish(),
				server_tool_calls: z
					.array(
						z.object({
							calls: z.array(
								z.object({
									sources: z
										.array(
											PageSchema.extend({ site_name: z.string().nullish() }),
										)
										.nullish(),
								}),
							),
						}),
					)
					.nullish(),
			}),
			server_tool_event: z
				.object({
					type: z.string(),
					call: z
						.object({
							action: z
								.object({ queries: z.array(z.string()).nullish() })
								.nullish(),
						})
						.nullish(),
				})
				.nullish(),
			finish_reason: z.string().nullish(),
		}),
	),
});

/**
 * A web page backing the reply's text from `start` to `end`, in UTF-16 offsets.
 * @typedef {{ start: number, end: number, url: string, title: string, site?: string }} Citation
 * @typedef {{ type: "delta", text: string }
 *   | { type: "search", queries: string[] }
 *   | { type: "done", truncated: boolean, citations: Citation[] }} StreamEvent
 */

/**
 * A plain-text reply as it is written: text deltas, then whether the reply hit
 * `maxTokens` and was cut short. With `webSearch`, DeepSeek may search the web
 * first: each search is reported with its queries, and `done` lists the
 * citations DeepSeek returned. Pages it read but didn't cite are not listed.
 * @param {ModelOptions} options
 * @param {Messages} messages
 * @param {{ maxTokens: number, signal?: AbortSignal, webSearch?: boolean }} request
 * @returns {AsyncGenerator<StreamEvent>}
 */
export async function* streamText(
	options,
	messages,
	{ maxTokens, signal, webSearch = false },
) {
	const response = await requestCompletion(
		options,
		{
			messages,
			max_tokens: maxTokens,
			stream: true,
			...(webSearch && { tools: [{ type: "deepseek_web_search" }] }),
		},
		signal,
	);
	let finishReason;
	let text = "";
	const cited = [];
	const read = [];
	try {
		for await (const line of readLines(response.body)) {
			if (!line.startsWith("data:")) continue;
			const data = line.slice("data:".length).trim();
			if (data === "[DONE]") break;
			const chunk = ChunkSchema.safeParse(JSON.parse(data));
			if (!chunk.success) {
				throw new AppError(
					"model_error",
					"DeepSeek 返回的响应格式异常。",
					502,
					chunk.error,
				);
			}
			for (const { delta, server_tool_event, finish_reason } of chunk.data
				.choices) {
				if (server_tool_event?.type === "call_started") {
					yield {
						type: "search",
						queries: server_tool_event.call?.action?.queries ?? [],
					};
				}
				for (const { url_citation } of delta.annotations ?? []) {
					if (url_citation) cited.push(url_citation);
				}
				for (const { calls } of delta.server_tool_calls ?? []) {
					for (const { sources } of calls) read.push(...(sources ?? []));
				}
				if (delta.content) {
					text += delta.content;
					yield { type: "delta", text: delta.content };
				}
				finishReason = finish_reason ?? finishReason;
			}
		}
	} catch (cause) {
		if (cause instanceof AppError) throw cause;
		throw connectionError(cause, signal, "DeepSeek 连接中断，请重试。");
	}
	if (finishReason === "content_filter") {
		throw new AppError(
			"model_filtered",
			"这条回复被 DeepSeek 的内容审核拦下了，请换个问法。",
			502,
		);
	}
	if (finishReason !== "stop" && finishReason !== "length") {
		throw new AppError(
			"model_invalid",
			`模型没有返回完整的回复（${finishReason ?? "连接中断"}）。`,
			502,
		);
	}
	yield {
		type: "done",
		truncated: finishReason === "length",
		citations: toCitations(text, cited, read),
	};
}

/**
 * DeepSeek's citations as UTF-16 ranges of `text`, titled and named the way
 * the search found the page. Citations outside the text or of malformed or non-web URLs are
 * dropped.
 */
function toCitations(text, cited, read) {
	const found = new Map(read.map((page) => [page.url, page]));
	// offsets[n] is where the nth code point starts; the last entry is the end.
	const offsets = [0];
	for (const char of text) offsets.push(offsets.at(-1) + char.length);
	const citations = new Map();
	for (const { url, title, start_index, end_index } of cited) {
		const key = `${start_index}:${end_index}:${url}`;
		const parsed = URL.canParse(url) && new URL(url);
		if (
			citations.has(key) ||
			!["http:", "https:"].includes(parsed.protocol) ||
			start_index >= end_index ||
			end_index >= offsets.length
		) {
			continue;
		}
		const page = found.get(url);
		const site = page?.site_name || undefined;
		citations.set(key, {
			start: offsets[start_index],
			end: offsets[end_index],
			url,
			// Some sources are titled with the page's raw markup; an unknown title is the URL.
			title:
				[page?.title, title].find(
					(name) => name && name !== url && !name.includes("<"),
				) ??
				site ??
				parsed.hostname,
			...(site && { site }),
		});
	}
	return [...citations.values()];
}

/** @param {ModelOptions} options */
async function requestCompletion(
	{ apiKey, model, reasoningEffort },
	body,
	signal,
) {
	let response;
	try {
		response = await fetch(COMPLETIONS_ENDPOINT, {
			method: "POST",
			signal,
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				model,
				reasoning_effort: reasoningEffort,
				...body,
			}),
		});
	} catch (cause) {
		throw connectionError(cause, signal, "无法连接 DeepSeek，请稍后重试。");
	}
	if (!response.ok) throw statusError(response.status);
	return response;
}

function connectionError(cause, signal, message) {
	return signal?.aborted
		? new AppError("model_timeout", "DeepSeek 回复超时，请重试。", 504, cause)
		: new AppError("model_unreachable", message, 502, cause);
}

function statusError(status) {
	switch (status) {
		case 401:
			return new AppError(
				"model_auth",
				"DeepSeek 鉴权失败，请检查 API Key。",
				502,
			);
		case 402:
			return new AppError(
				"model_balance",
				"DeepSeek 账户余额不足，请充值后重试。",
				502,
			);
		case 429:
			return new AppError(
				"model_rate_limited",
				"DeepSeek 服务繁忙，请稍后再试。",
				429,
			);
		default:
			return new AppError(
				"model_error",
				`DeepSeek 调用失败（HTTP ${status}）。`,
				502,
			);
	}
}
