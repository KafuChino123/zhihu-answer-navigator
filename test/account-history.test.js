import assert from "node:assert/strict";
import { test } from "node:test";
import { reconcileHistory } from "../extension/account-history.js";

const entry = (questionId, analyzedAt) => ({
	questionId,
	analyzedAt,
	result: { provenance: "live" },
});

test("restores saved history while preserving newer local analyses and unsaved turns", () => {
	const local = {
		"analysis:1": entry("1", 100),
		"follow-up:1": { turns: ["one", "two"], pending: { text: "unfinished" } },
		"analysis:2": entry("2", 300),
		"analysis:3": entry("3", 100),
		"analysis:4": entry("4", 100),
	};
	const records = [
		{ questionId: "1", entry: entry("1", 100), chat: { turns: ["one"] } },
		{ questionId: "2", entry: entry("2", 200) },
		{ questionId: "3", entry: entry("3", 200), chat: { turns: ["saved"] } },
	];
	const { restore, upload } = reconcileHistory(local, records);
	assert.deepEqual(restore, {
		"analysis:3": entry("3", 200),
		"follow-up:3": { turns: ["saved"] },
	});
	assert.deepEqual(
		upload.map(({ entry: value }) => value.questionId),
		["1", "2", "4"],
	);
	assert.deepEqual(upload[0].chat, { turns: ["one", "two"] });
});

test("a remote record cannot replace a follow-up that's still streaming", () => {
	const analysis = entry("1", 100);
	const savedChat = { turns: ["completed"] };
	const local = {
		"analysis:1": analysis,
		"follow-up:1": { ...savedChat, pending: { text: "partial response" } },
	};
	const { restore } = reconcileHistory(local, [
		{ questionId: "1", entry: analysis, chat: savedChat },
	]);
	assert.deepEqual(restore, {});
});
