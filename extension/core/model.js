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

const ChunkSchema = z.object({
	choices: z.array(
		z.object({
			delta: z.object({ content: z.string().nullish() }),
			finish_reason: z.string().nullish(),
		}),
	),
});

/**
 * @typedef {{ type: "delta", text: string } | { type: "done", truncated: boolean }} StreamEvent
 */

/**
 * A plain-text reply as it is written: text deltas, then whether the reply hit
 * `maxTokens` and was cut short.
 * @param {ModelOptions} options
 * @param {Messages} messages
 * @param {{ maxTokens: number, signal?: AbortSignal }} request
 * @returns {AsyncGenerator<StreamEvent>}
 */
export async function* streamText(options, messages, { maxTokens, signal }) {
	const response = await requestCompletion(
		options,
		{ messages, max_tokens: maxTokens, stream: true },
		signal,
	);
	let finishReason;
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
			for (const choice of chunk.data.choices) {
				if (choice.delta.content) {
					yield { type: "delta", text: choice.delta.content };
				}
				finishReason = choice.finish_reason ?? finishReason;
			}
		}
	} catch (cause) {
		if (cause instanceof AppError) throw cause;
		throw connectionError(cause, signal, "DeepSeek 连接中断，请重试。");
	}
	if (finishReason !== "stop" && finishReason !== "length") {
		throw new AppError(
			"model_invalid",
			`模型没有返回完整的回复（${finishReason ?? "连接中断"}）。`,
			502,
		);
	}
	yield { type: "done", truncated: finishReason === "length" };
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
