import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AppError } from "./errors.js";
import { GroupsSchema, SYSTEM_PROMPT } from "./viewpoints.js";

/**
 * Ask the configured Claude model to group the evidence. One call per analysis.
 * @param {Anthropic} client
 * @param {string} model
 * @param {string} userMessage
 * @returns {Promise<import("./viewpoints.js").Groups>}
 */
export async function groupViewpoints(client, model, userMessage) {
	let response;
	try {
		response = await client.beta.messages.parse({
			model,
			max_tokens: 16_000,
			betas: ["server-side-fallback-2026-07-01"],
			fallbacks: "default",
			output_config: {
				effort: "medium",
				format: betaZodOutputFormat(GroupsSchema),
			},
			system: SYSTEM_PROMPT,
			messages: [{ role: "user", content: userMessage }],
		});
	} catch (cause) {
		if (cause instanceof Anthropic.CredentialsError) {
			throw new AppError(
				"config",
				"服务端未配置模型凭据（ANTHROPIC_API_KEY）。",
				503,
				cause,
			);
		}
		if (cause instanceof Anthropic.AuthenticationError) {
			throw new AppError(
				"model_auth",
				"模型服务鉴权失败，请检查服务端的模型凭据。",
				502,
				cause,
			);
		}
		if (cause instanceof Anthropic.RateLimitError) {
			throw new AppError(
				"model_rate_limited",
				"模型服务繁忙，请稍后再试。",
				429,
				cause,
			);
		}
		if (cause instanceof Anthropic.APIError) {
			throw new AppError(
				"model_error",
				`模型服务调用失败（${cause.status ?? "网络错误"}）。`,
				502,
				cause,
			);
		}
		throw new AppError(
			"model_invalid",
			"模型返回的内容无法解析为观点分组。",
			502,
			cause,
		);
	}

	if (response.stop_reason === "refusal") {
		throw new AppError(
			"model_refusal",
			"模型拒绝分析这道题的内容。",
			502,
			response.stop_details,
		);
	}
	if (response.stop_reason !== "end_turn" || !response.parsed_output) {
		throw new AppError(
			"model_invalid",
			`模型没有返回完整的分析结果（${response.stop_reason}）。`,
			502,
		);
	}
	return response.parsed_output.groups;
}
