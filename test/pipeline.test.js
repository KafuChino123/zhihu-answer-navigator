import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../extension/core/errors.js";
import {
	MAX_RETRIES,
	RETRY_WINDOW_MS,
	runAnalysis,
} from "../extension/core/pipeline.js";

const valid = {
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
const outOfSample = {
	...valid,
	judgment: [{ text: "判断", sourceAnswerIds: ["99"] }],
};

/** An analyzer whose model replies come from `reply`, called once per attempt. */
function analyzerWith(reply) {
	const calls = { pages: 0, attempts: 0 };
	const item = (id) => ({
		ContentType: "answer",
		ContentToken: id,
		Url: `https://www.zhihu.com/question/123/answer/${id}`,
		Summary: `摘要 ${id}`,
	});
	return {
		calls,
		fetchPage: async () => {
			calls.pages += 1;
			return { Items: [item("1"), item("2")], Paging: { IsEnd: true } };
		},
		analyzeAnswers: async () => {
			calls.attempts += 1;
			return reply(calls.attempts);
		},
	};
}

test("asks the model again when its reply fails validation, fetching Zhihu once", async () => {
	const analyzer = analyzerWith((attempt) =>
		attempt < 3 ? outOfSample : valid,
	);
	const result = await runAnalysis(analyzer, { questionId: "123" });
	assert.deepEqual(result.judgment, valid.judgment);
	assert.equal(analyzer.calls.attempts, 3);
	assert.equal(analyzer.calls.pages, 1);
});

test("gives up after the last retry with the model's error", async () => {
	const analyzer = analyzerWith(() => {
		throw new AppError("model_timeout", "DeepSeek 回复超时，请重试。", 504);
	});
	await assert.rejects(runAnalysis(analyzer, { questionId: "123" }), {
		code: "model_timeout",
	});
	assert.equal(analyzer.calls.attempts, MAX_RETRIES + 1);
});

test("does not retry failures another try cannot fix", async () => {
	const analyzer = analyzerWith(() => {
		throw new AppError(
			"model_auth",
			"DeepSeek 鉴权失败，请检查 API Key。",
			502,
		);
	});
	await assert.rejects(runAnalysis(analyzer, { questionId: "123" }), {
		code: "model_auth",
	});
	assert.equal(analyzer.calls.attempts, 1);
});

test("starts no retry once the retry window has passed", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const analyzer = analyzerWith(() => {
		// Each failed attempt takes over half the window.
		t.mock.timers.tick(RETRY_WINDOW_MS * 0.6);
		return outOfSample;
	});
	await assert.rejects(runAnalysis(analyzer, { questionId: "123" }), {
		code: "model_invalid",
	});
	assert.equal(analyzer.calls.attempts, 2);
});
