import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createAccountSessions } from "./account-sessions.js";
import { createHistory } from "./history.js";

export function openAccountStore(path) {
	if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	return {
		history: createHistory(db),
		sessions: createAccountSessions(db),
		close() {
			db.close();
		},
	};
}
