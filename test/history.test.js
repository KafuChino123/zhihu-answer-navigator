import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openHistory } from "../server/src/history.js";

test("restores an account's analysis and conversation after a database restart", async () => {
	const dir = await mkdtemp(join(tmpdir(), "zhihu-history-"));
	try {
		const path = join(dir, "history.sqlite");
		const first = openHistory(path);
		first.saveAnalysis("account-a", "123", { analyzedAt: 1, result: "first" });
		first.saveConversation("account-a", "123", { turns: ["follow-up"] });
		first.saveAnalysis("account-a", "123", {
			analyzedAt: 2,
			result: "refreshed",
		});
		first.saveAnalysis("account-a", "123", {
			analyzedAt: 1,
			result: "late old save",
		});
		first.saveAnalysis("account-b", "123", { analyzedAt: 1, result: "other" });
		first.close();

		const restored = openHistory(path);
		assert.deepEqual(restored.get("account-a", "123"), {
			entry: { analyzedAt: 2, result: "refreshed" },
			chat: { turns: ["follow-up"] },
		});
		assert.deepEqual(restored.list("account-b"), [
			{
				questionId: "123",
				entry: { analyzedAt: 1, result: "other" },
				chat: undefined,
			},
		]);
		assert.equal(restored.get("account-a", "999"), undefined);
		assert.throws(() => restored.saveConversation("account-a", "999", {}));
		restored.close();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
