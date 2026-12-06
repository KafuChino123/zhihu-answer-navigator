import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { analyzeAnswers } from "../extension/core/model.js";

const options = { apiKey: "k", model: "m", reasoningEffort: "none" };
const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

const respond = (status, body) => {
	globalThis.fetch = async () => Response.json(body, { status });
};

const reply = (finishReason, content) => ({
	choices: [{ finish_reason: finishReason, message: { content } }],
});

test("parses a complete reply", async () => {
	const analysis = {
		type: "stances",
		certainty: "leaning",
		judgment: [{ text: "判断", sourceAnswerIds: ["1"] }],
		groups: [],
	};
	respond(200, reply("stop", JSON.stringify(analysis)));
	const parsed = await analyzeAnswers(options, "问题");
	assert.equal(parsed.type, "stances");
});

test("maps DeepSeek failures to reader-facing errors", async () => {
	const cases = [
		[401, {}, "model_auth"],
		[402, {}, "model_balance"],
		[429, {}, "model_rate_limited"],
		[500, {}, "model_error"],
		[200, { choices: [] }, "model_error"],
		[200, reply("length", "{"), "model_invalid"],
	];
	for (const [status, body, code] of cases) {
		respond(status, body);
		await assert.rejects(analyzeAnswers(options, "问题"), { code }, code);
	}
});
