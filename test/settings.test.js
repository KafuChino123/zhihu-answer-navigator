import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeFontSize } from "../extension/settings.js";

test("keeps saved side panel text sizes within the available range", () => {
	assert.equal(normalizeFontSize(12), 12);
	assert.equal(normalizeFontSize(18), 18);
	assert.equal(normalizeFontSize(22), 22);
	for (const invalid of [undefined, 9, 23, 15.5, "18"]) {
		assert.equal(normalizeFontSize(invalid), 14);
	}
});
