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

/**
 * @param {Analyzer} analyzer
 * @param {{ questionId: string, questionTitle?: string }} question
 */
export async function runAnalysis(analyzer, { questionId, questionTitle }) {
	const records = await collectSample((offset) =>
		analyzer.fetchPage(questionId, offset),
	);
	const evidence = selectEvidence(records);
	const questionUrl = canonicalQuestionUrl(questionId);
	const analysis = await analyzer.analyzeAnswers(
		buildUserMessage({ questionTitle, questionUrl, evidence }),
	);
	validateAnalysis(analysis, new Set(evidence.map((record) => record.id)));
	return {
		provenance: "live",
		questionId,
		questionUrl,
		analyzedAt: Date.now(),
		analyzedCount: evidence.length,
		...analysis,
		answers: evidence,
	};
}
