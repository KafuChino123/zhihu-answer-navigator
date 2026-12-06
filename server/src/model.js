import OpenAI from "openai";
import { parseAnalysis, SYSTEM_PROMPT } from "./analysis.js";
import { AppError } from "./errors.js";

const DEEPSEEK_BASE_URL = "https://api.deepseek.com";

/** @param {string} apiKey */
export function createDeepSeekClient(apiKey) {
	return new OpenAI({ apiKey, baseURL: DEEPSEEK_BASE_URL, timeout: 180_000 });
}

/**
 * Ask the configured DeepSeek model to analyze the evidence. One call per
 * analysis.
 * @param {OpenAI} client
 * @param {{ model: string, reasoningEffort: "none" | "low" | "high" | "max" }} options
 *   `none` turns DeepSeek's thinking mode off.
 * @param {string} userMessage
 * @returns {Promise<import("./analysis.js").Analysis>}
 */
export async function analyzeAnswers(
	client,
	{ model, reasoningEffort },
	userMessage,
) {
	let completion;
	try {
		completion = await client.chat.completions.create({
			model,
			reasoning_effort: reasoningEffort,
			response_format: { type: "json_object" },
			messages: [
				{ role: "system", content: SYSTEM_PROMPT },
				{ role: "user", content: userMessage },
			],
		});
	} catch (cause) {
		throw apiError(cause);
	}

	const [choice] = completion.choices;
	if (choice.finish_reason !== "stop") {
		throw new AppError(
			"model_invalid",
			`模型没有返回完整的分析结果（${choice.finish_reason}）。`,
			502,
		);
	}
	return parseAnalysis(choice.message.content);
}

function apiError(cause) {
	if (cause instanceof OpenAI.AuthenticationError) {
		return new AppError(
			"model_auth",
			"DeepSeek 鉴权失败，请检查服务端的 DEEPSEEK_API_KEY。",
			502,
			cause,
		);
	}
	if (cause instanceof OpenAI.RateLimitError) {
		return new AppError(
			"model_rate_limited",
			"DeepSeek 服务繁忙，请稍后再试。",
			429,
			cause,
		);
	}
	if (cause instanceof OpenAI.APIError && cause.status === 402) {
		return new AppError(
			"model_balance",
			"DeepSeek 账户余额不足，请充值后重试。",
			502,
			cause,
		);
	}
	if (cause instanceof OpenAI.APIError) {
		return new AppError(
			"model_error",
			`DeepSeek 调用失败（${cause.status ?? "网络错误"}）。`,
			502,
			cause,
		);
	}
	return cause;
}
