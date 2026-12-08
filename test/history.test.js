import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openAccountStore } from "../server/src/account-store.js";

test("restores an account's analysis and conversation after a database restart", async () => {
	const dir = await mkdtemp(join(tmpdir(), "zhihu-history-"));
	try {
		const path = join(dir, "history.sqlite");
		const first = openAccountStore(path);
		first.history.saveAnalysis("account-a", "123", {
			analyzedAt: 1,
			result: "first",
		});
		first.history.saveConversation("account-a", "123", {
			turns: ["follow-up"],
		});
		first.history.saveAnalysis("account-a", "123", {
			analyzedAt: 2,
			result: "refreshed",
		});
		first.history.saveAnalysis("account-a", "123", {
			analyzedAt: 1,
			result: "late old save",
		});
		first.history.saveAnalysis("account-b", "123", {
			analyzedAt: 1,
			result: "other",
		});
		first.close();

		const restored = openAccountStore(path);
		assert.deepEqual(restored.history.get("account-a", "123"), {
			entry: { analyzedAt: 2, result: "refreshed" },
			chat: { turns: ["follow-up"] },
		});
		assert.deepEqual(restored.history.list("account-b"), [
			{
				questionId: "123",
				entry: { analyzedAt: 1, result: "other" },
				chat: undefined,
			},
		]);
		assert.equal(restored.history.get("account-a", "999"), undefined);
		assert.throws(() =>
			restored.history.saveConversation("account-a", "999", {}),
		);
		restored.close();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
