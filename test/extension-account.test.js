import assert from "node:assert/strict";
import { test } from "node:test";
import {
	ACCOUNT,
	ACCOUNT_ERROR,
	accountRequest,
	loadAccount,
	login,
	logout,
} from "../extension/account.js";

function createStorage(t) {
	const local = {};
	let session = {};
	const accessLevels = [];
	Object.assign(globalThis, {
		chrome: {
			identity: {
				getRedirectURL: () => "https://extension.chromiumapp.org/oauth",
				launchWebAuthFlow: async () =>
					"https://extension.chromiumapp.org/oauth?ticket=ticket",
			},
			storage: {
				local: {
					get: async (key) => ({ [key]: local[key] }),
					set: async (values) => Object.assign(local, values),
					remove: async (key) => delete local[key],
					setAccessLevel: async ({ accessLevel }) =>
						accessLevels.push(accessLevel),
				},
				session: {
					remove: async (key) => delete session[key],
					set: async (values) => Object.assign(session, values),
				},
			},
		},
	});
	t.after(() => delete globalThis.chrome);
	return {
		local,
		accessLevels,
		restart: () => {
			session = {};
		},
		get error() {
			return session[ACCOUNT_ERROR];
		},
	};
}

test("a linked extension keeps its account when Chrome discards session storage", async (t) => {
	const storage = createStorage(t);
	const account = { token: "session-token", profile: { fullname: "Reader" } };
	t.mock.method(globalThis, "fetch", async (url, options) => {
		const { pathname } = new URL(url);
		if (pathname === "/api/account/start") {
			return Response.json({ url: "https://example.com/oauth" });
		}
		if (pathname === "/api/account/finish") return Response.json(account);
		assert.equal(options.headers.Authorization, "Bearer session-token");
		assert.ok(["/api/account", "/api/account/logout"].includes(pathname));
		return Response.json({ profile: account.profile });
	});

	await login();
	assert.deepEqual(storage.accessLevels, ["TRUSTED_CONTEXTS"]);
	storage.restart();
	const saved = await loadAccount();
	assert.deepEqual(await accountRequest(saved, "/api/account"), {
		profile: account.profile,
	});
	await logout();
	storage.restart();
	assert.equal(await loadAccount(), undefined);
});

test("an expired response clears only the session that sent the request", async (t) => {
	const storage = createStorage(t);
	const expired = { token: "expired" };
	const current = { token: "current" };
	const expiredResponse = () =>
		Response.json(
			{ error: { code: "account_auth", message: "请重新登录。" } },
			{ status: 401 },
		);
	const delayed = Promise.withResolvers();
	const fetcher = t.mock.method(globalThis, "fetch", () => delayed.promise);
	storage.local[ACCOUNT] = expired;
	const older = accountRequest(expired, "/api/account");
	storage.local[ACCOUNT] = current;
	delayed.resolve(expiredResponse());
	await assert.rejects(older, /请重新登录/);
	assert.deepEqual(await loadAccount(), current);
	assert.equal(storage.error, undefined);

	fetcher.mock.mockImplementation(async () => expiredResponse());
	await assert.rejects(accountRequest(current, "/api/account"), /请重新登录/);
	assert.equal(await loadAccount(), undefined);
	assert.equal(storage.error, "请重新登录。");
});
