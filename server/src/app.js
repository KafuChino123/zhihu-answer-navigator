import { readFile } from "node:fs/promises";
import { Hono } from "hono";
import { z } from "zod";
import {
	buildUserMessage,
	selectEvidence,
	validateAnalysis,
} from "./analysis.js";
import { AppError } from "./errors.js";
import { canonicalQuestionUrl, collectSample } from "./zhihu.js";

const MAX_TITLE_CHARS = 200;

const AnalyzeRequestSchema = z.object({
	questionId: z.string().regex(/^\d{1,20}$/),
	questionTitle: z
		.string()
		.optional()
		.transform((title) => title?.trim().slice(0, MAX_TITLE_CHARS) || undefined),
});

/**
 * @typedef {object} Analyzer
 * @property {(questionId: string, offset: number) => Promise<import("./zhihu.js").AnswerPage>} fetchPage
 * @property {(userMessage: string) => Promise<import("./analysis.js").Analysis>} analyzeAnswers
 */

/**
 * @param {import("./config.js").Config} config
 * @param {() => Analyzer} getAnalyzer Resolves live dependencies on demand so
 *   fixture mode runs without credentials.
 */
export function createApp(config, getAnalyzer) {
	const app = new Hono();

	app.post("/api/analyze", async (c) => {
		const parsed = AnalyzeRequestSchema.safeParse(
			await c.req.json().catch(() => undefined),
		);
		if (!parsed.success) {
			throw new AppError("invalid_request", "请求中的问题 ID 无效。", 400);
		}
		const { questionId, questionTitle } = parsed.data;

		if (config.ANALYZE_FIXTURE) {
			return c.json(JSON.parse(await readFile(config.ANALYZE_FIXTURE, "utf8")));
		}
		if (
			config.ALLOWED_QUESTION_IDS &&
			!config.ALLOWED_QUESTION_IDS.has(questionId)
		) {
			throw new AppError(
				"question_not_allowed",
				"演示服务只开放了指定的示例问题，请在 README 列出的问题页使用。",
				403,
			);
		}

		const analyzer = getAnalyzer();
		const records = await collectSample((offset) =>
			analyzer.fetchPage(questionId, offset),
		);
		const evidence = selectEvidence(records);
		const questionUrl = canonicalQuestionUrl(questionId);
		const analysis = await analyzer.analyzeAnswers(
			buildUserMessage({ questionTitle, questionUrl, evidence }),
		);
		validateAnalysis(analysis, new Set(evidence.map((record) => record.id)));

		return c.json({
			provenance: "live",
			questionId,
			questionUrl,
			analyzedCount: evidence.length,
			...analysis,
			answers: evidence,
		});
	});

	app.onError((error, c) => {
		if (error instanceof AppError) {
			console.error(`[${error.code}]`, error.message, error.cause ?? "");
			return c.json(
				{ error: { code: error.code, message: error.message } },
				error.status,
			);
		}
		console.error(error);
		return c.json(
			{ error: { code: "internal", message: "服务端发生未知错误。" } },
			500,
		);
	});

	return app;
}
