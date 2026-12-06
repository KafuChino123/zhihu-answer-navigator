import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Durable analysis and conversation records, keyed by the authorized account. */
export function openHistory(path) {
	if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	db.exec(`
		CREATE TABLE IF NOT EXISTS history (
			account_id TEXT NOT NULL,
			question_id TEXT NOT NULL,
			entry TEXT NOT NULL,
			chat TEXT,
			updated_at INTEGER NOT NULL,
			PRIMARY KEY (account_id, question_id)
		)
	`);
	const select = db.prepare(
		"SELECT entry, chat FROM history WHERE account_id = ? AND question_id = ?",
	);
	const list = db.prepare(
		"SELECT question_id, entry, chat FROM history WHERE account_id = ? ORDER BY updated_at DESC",
	);
	const writeEntry = db.prepare(`
		INSERT INTO history (account_id, question_id, entry, updated_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT (account_id, question_id) DO UPDATE SET
			entry = excluded.entry, updated_at = excluded.updated_at
		WHERE json_extract(excluded.entry, '$.analyzedAt') >= json_extract(history.entry, '$.analyzedAt')
	`);
	const writeChat = db.prepare(`
		UPDATE history SET chat = ?, updated_at = ?
		WHERE account_id = ? AND question_id = ?
	`);
	const unpack = (row) =>
		row && {
			entry: JSON.parse(row.entry),
			chat: row.chat === null ? undefined : JSON.parse(row.chat),
		};
	return {
		get(accountId, questionId) {
			return unpack(select.get(accountId, questionId));
		},
		list(accountId) {
			return list.all(accountId).map((row) => ({
				questionId: row.question_id,
				...unpack(row),
			}));
		},
		saveAnalysis(accountId, questionId, entry) {
			writeEntry.run(accountId, questionId, JSON.stringify(entry), Date.now());
		},
		saveConversation(accountId, questionId, chat) {
			const result = writeChat.run(
				JSON.stringify(chat),
				Date.now(),
				accountId,
				questionId,
			);
			if (result.changes !== 1)
				throw new Error("分析记录不存在，无法保存追问。");
		},
		close() {
			db.close();
		},
	};
}
