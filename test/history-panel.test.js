import assert from "node:assert/strict";
import { test } from "node:test";
import { formatWhen, historyItems } from "../extension/history-panel.js";

const analysis = (questionId, analyzedAt, title) => ({
	questionId,
	title,
	analyzedAt,
	result: { type: "stances" },
});

test("lists runs in progress first, then analyses newest first", () => {
	const store = {
		"analysis:1": analysis("1", 100, "旧问题"),
		"analysis:2": analysis("2", 300, "新问题"),
		"follow-up:2": { turns: [{}, {}], answers: {} },
		// Analyzed before, and being analyzed again.
		"analysis:3": analysis("3", 200, "重新分析中"),
		"pending:3": { title: "重新分析中" },
		"pending:4": {},
		"view:2": { scrollTop: 0 },
	};
	assert.deepEqual(
		historyItems(store).map(({ id, title, busy, turns }) => [
			id,
			title,
			busy,
			turns,
		]),
		[
			["3", "重新分析中", true, 0],
			["4", "问题 4", true, 0],
			["2", "新问题", false, 2],
			["1", "旧问题", false, 0],
		],
	);
});

test("shows the date only for days other than today, and the year for other years", () => {
	const now = new Date(2026, 11, 6, 20, 0).getTime();
	assert.equal(formatWhen(new Date(2026, 11, 6, 9, 5).getTime(), now), "09:05");
	assert.equal(
		formatWhen(new Date(2026, 11, 5, 23, 40).getTime(), now),
		"12月5日 23:40",
	);
	assert.equal(
		formatWhen(new Date(2025, 0, 3, 8, 0).getTime(), now),
		"2025年1月3日",
	);
});
