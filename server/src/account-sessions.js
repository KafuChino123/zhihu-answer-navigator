import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
} from "node:crypto";

const IV_BYTES = 12;
const TAG_BYTES = 16;
const digest = (token) => createHash("sha256").update(token).digest();

// The database contains neither the bearer token nor the key it derives.
const encryptionKey = (token) =>
	createHash("sha256")
		.update("shanzhu account session:")
		.update(token)
		.digest();

function encrypt(token, session) {
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv("aes-256-gcm", encryptionKey(token), iv);
	const encrypted = Buffer.concat([
		cipher.update(JSON.stringify(session)),
		cipher.final(),
	]);
	return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function decrypt(token, payload) {
	const tagEnd = IV_BYTES + TAG_BYTES;
	const decipher = createDecipheriv(
		"aes-256-gcm",
		encryptionKey(token),
		payload.subarray(0, IV_BYTES),
	);
	decipher.setAuthTag(payload.subarray(IV_BYTES, tagEnd));
	return JSON.parse(
		Buffer.concat([
			decipher.update(payload.subarray(tagEnd)),
			decipher.final(),
		]).toString("utf8"),
	);
}

export function createAccountSessions(db) {
	db.exec(`
		CREATE TABLE IF NOT EXISTS account_sessions (
			token_hash BLOB PRIMARY KEY NOT NULL,
			payload BLOB NOT NULL,
			expires_at INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS account_sessions_expiry ON account_sessions (expires_at);
	`);
	const insert = db.prepare(
		"INSERT INTO account_sessions (token_hash, payload, expires_at) VALUES (?, ?, ?)",
	);
	const select = db.prepare(
		"SELECT payload FROM account_sessions WHERE token_hash = ? AND expires_at > ?",
	);
	const revoke = db.prepare(
		"DELETE FROM account_sessions WHERE token_hash = ?",
	);
	const purge = db.prepare(
		"DELETE FROM account_sessions WHERE expires_at <= ?",
	);
	purge.run(Date.now());

	return {
		save(token, { expiresAt, ...session }) {
			purge.run(Date.now());
			insert.run(digest(token), encrypt(token, session), expiresAt);
		},
		get(token) {
			const row = select.get(digest(token), Date.now());
			return row && decrypt(token, row.payload);
		},
		delete(token) {
			revoke.run(digest(token));
		},
	};
}
