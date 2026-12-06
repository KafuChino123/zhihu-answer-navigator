import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../server/src/config.js";

test("treats blank .env values as unset and applies defaults", () => {
	const config = loadConfig({
		PORT: "",
		DEEPSEEK_API_KEY: "",
		ANALYZE_MODEL: " ",
		ALLOWED_QUESTION_IDS: "",
	});
	assert.equal(config.PORT, 8787);
	assert.equal(config.DEEPSEEK_API_KEY, undefined);
	assert.equal(config.ANALYZE_MODEL, "deepseek-flash");
	assert.equal(config.ANALYZE_REASONING_EFFORT, "none");
	assert.equal(config.ALLOWED_QUESTION_IDS, undefined);
});

test("parses provided values", () => {
	const config = loadConfig({ PORT: "9000", ALLOWED_QUESTION_IDS: "1, 2" });
	assert.equal(config.PORT, 9000);
	assert.deepEqual(config.ALLOWED_QUESTION_IDS, new Set(["1", "2"]));
});

test("rejects an invalid port or reasoning effort", () => {
	assert.throws(() => loadConfig({ PORT: "abc" }));
	assert.throws(() => loadConfig({ ANALYZE_REASONING_EFFORT: "medium" }));
});
