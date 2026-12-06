// One analysis end to end. The hosted server and the extension's own-key mode
// both run this, so they return the same result.
import {
	buildUserMessage,
	selectEvidence,
	validateAnalysis,
} from "./analysis.js";
import { askFollowUp } from "./follow-up.js";
import { analyzeAnswers } from "./model.js";
import { STORY_TASKS } from "./story.js";
import { judgeSuitability } from "./suitability.js";
import {
	canonicalQuestionUrl,
	collectSample,
	fetchAnswerPage,
} from "./zhihu.js";

/**
 * @typedef {object} Analyzer
 * @property {(questionId: string, offset: number) => Promise<import("./zhihu.js").AnswerPage>} fetchPage
 * @property {(userMessage: string) => Promise<import("./analysis.js").Analysis>} analyzeAnswers
 * @property {(analysis: Awaited<ReturnType<typeof runAnalysis>>, request: import("./follow-up.js").FollowUpRequest) => AsyncGenerator<import("./model.js").StreamEvent>} followUp
 * @property {(request: import("./suitability.js").SuitabilityRequest) => Promise<import("./suitability.js").Judgment[]>} judgeSuitability
 * @property {(task: keyof typeof STORY_TASKS, request: object) => Promise<unknown>} story 先别看原文's AI steps
 */

/**
 * @param {{ zhihuAccessSecret: string, deepseekApiKey: string, model: string, reasoningEffort: string }} credentials
 * @returns {Analyzer}
 */
export function createAnalyzer({
	zhihuAccessSecret,
	deepseekApiKey,
	model,
	reasoningEffort,
}) {
	const options = { apiKey: deepseekApiKey, model, reasoningEffort };
	return {
		fetchPage: (questionId, offset) =>
			fetchAnswerPage(zhihuAccessSecret, questionId, offset),
		analyzeAnswers: (userMessage) => analyzeAnswers(options, userMessage),
		followUp: (analysis, request) => askFollowUp(options, analysis, request),
		judgeSuitability: (request) => judgeSuitability(options, request),
		story: (task, request) => STORY_TASKS[task].run(options, request),
	};
}

/** Model failures that asking again can fix: a malformed reply or a dropped connection. */
const RETRYABLE_CODES = new Set([
	"model_invalid",
	"model_error",
	"model_timeout",
	"model_unreachable",
]);
export const MAX_RETRIES = 5;
/**
 * No retry starts after this long. One more attempt then still ends well
 * within the 5 minutes Chrome lets an extension worker spend on one request.
 */
export const RETRY_WINDOW_MS = 2 * 60 * 1000;

/**
 * @param {Analyzer} analyzer
 * @param {{ questionId: string, questionTitle?: string }} question
 */
export async function runAnalysis(analyzer, question) {
	return analyzeSample(
		analyzer,
		question,
		await fetchSample(analyzer, question.questionId),
	);
}

/**
 * @param {Analyzer} analyzer
 * @param {string} questionId
 */
export function fetchSample(analyzer, questionId) {
	return collectSample((offset) => analyzer.fetchPage(questionId, offset));
}

/**
 * Analyze an answer sample, asking the model again up to MAX_RETRIES times,
 * within RETRY_WINDOW_MS, when its reply fails in a way another try can fix. The sample is never
 * fetched again, so retries cost no Zhihu quota.
 * @param {Analyzer} analyzer
 * @param {{ questionId: string, questionTitle?: string }} question
 * @param {import("./zhihu.js").AnswerRecord[]} records
 */
export async function analyzeSample(
	analyzer,
	{ questionId, questionTitle },
	records,
) {
	const evidence = selectEvidence(records);
	const questionUrl = canonicalQuestionUrl(questionId);
	const message = buildUserMessage({ questionTitle, questionUrl, evidence });
	const sampleIds = new Set(evidence.map((record) => record.id));
	const retryUntil = Date.now() + RETRY_WINDOW_MS;
	for (let retry = 0; ; retry++) {
		try {
			const analysis = await analyzer.analyzeAnswers(message);
			validateAnalysis(analysis, sampleIds);
			return {
				provenance: "live",
				questionId,
				questionUrl,
				analyzedAt: Date.now(),
				analyzedCount: evidence.length,
				...analysis,
				answers: evidence,
			};
		} catch (error) {
			if (
				retry === MAX_RETRIES ||
				!RETRYABLE_CODES.has(error.code) ||
				Date.now() >= retryUntil
			) {
				throw error;
			}
			console.warn(
				`[${error.code}] retry ${retry + 1}/${MAX_RETRIES}:`,
				error.message,
			);
		}
	}
}
