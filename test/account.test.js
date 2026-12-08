import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openAccountStore } from "../server/src/account-store.js";
import { createApp } from "../server/src/app.js";
import { loadConfig } from "../server/src/config.js";

const config = loadConfig({
	ZHIHU_OAUTH_APP_ID: "app",
	ZHIHU_OAUTH_APP_KEY: "secret",
	ZHIHU_OAUTH_REDIRECT_URI: "https://example.com/api/account/callback",
	ZHIHU_ACCESS_SECRET: "platform-secret",
});
const finishUrl = `https://${"a".repeat(32)}.chromiumapp.org/oauth`;
const post = (app, path, body, token) =>
	app.request(
		path,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				...(token && { Authorization: `Bearer ${token}` }),
			},
			body: JSON.stringify(body),
		},
		{ incoming: { socket: { remoteAddress: "127.0.0.1" } } },
	);

test("validates state, resumes an OAuth session after restart, and revokes it on logout", async (t) => {
	const directory = await mkdtemp(join(tmpdir(), "shanzhu-account-"));
	const path = join(directory, "history.sqlite");
	let accountStore = openAccountStore(path);
	t.after(async () => {
		accountStore.close();
		await rm(directory, { recursive: true, force: true });
	});
	const calls = [];
	const fetcher = async (input, init) => {
		const url = String(input);
		calls.push({ url, init });
		if (url.endsWith("/access_token"))
			return Response.json({
				access_token: "zhihu-user-secret",
				expires_in: 3600,
			});
		if (url.endsWith("/user"))
			return Response.json({ hash_id: "profile-hash", fullname: "Reader" });
		if (url.includes("/favlists?"))
			return new Response(
				'{"Code":0,"Data":{"Items":[{"UrlToken":969570047710216200,"Title":"收藏","Url":"https://www.zhihu.com/collection/1"}]}}',
			);
		if (url.includes("/favlist_contents?"))
			return Response.json({
				Code: 0,
				Data: {
					Items: [
						{
							ContentType: "answer",
							Url: "https://www.zhihu.com/question/1/answer/2",
							Title: "回答",
						},
					],
					Paging: { IsEnd: false, NextOffset: "50" },
				},
			});
		throw new Error(`unexpected ${url}`);
	};
	const analyzer = {
		fetchPage: async () => ({
			Items: ["1", "2"].map((id) => ({
				ContentType: "answer",
				ContentToken: id,
				Url: `https://www.zhihu.com/question/1/answer/${id}`,
				Summary: `摘要 ${id}`,
			})),
			Paging: { IsEnd: true },
		}),
		analyzeAnswers: async () => ({
			type: "stances",
			certainty: "leaning",
			judgment: [{ text: "判断", sourceAnswerIds: ["1"] }],
			groups: [
				{
					title: "观点",
					points: [{ text: "理由", sourceAnswerIds: ["2"] }],
					answerIds: ["2"],
				},
			],
		}),
		followUp: () =>
			(async function* () {
				yield { type: "delta", text: "继续" };
				yield { type: "done", truncated: false };
			})(),
	};
	const openApp = () =>
		createApp(config, () => analyzer, { accountStore, fetcher });
	let app = openApp();
	const missing = await app.request(
		"/api/account/callback?authorization_code=code",
	);
	assert.equal(missing.status, 400);
	assert.equal(calls.length, 0);
	const started = await (
		await post(app, "/api/account/start", { finishUrl })
	).json();
	const state = new URL(started.url).searchParams.get("state");
	const callback = await app.request(
		`/api/account/callback?state=${state}&authorization_code=code`,
	);
	assert.equal(callback.status, 302);
	const ticket = new URL(callback.headers.get("location")).searchParams.get(
		"ticket",
	);
	const finished = await (
		await post(app, "/api/account/finish", { ticket })
	).json();
	assert.equal(finished.profile.fullname, "Reader");
	assert.notEqual(finished.token, "zhihu-user-secret");
	assert.equal(
		(await post(app, "/api/account/finish", { ticket })).status,
		401,
	);
	accountStore.close();
	const persisted = await readFile(path);
	assert.equal(persisted.includes("zhihu-user-secret"), false);
	assert.equal(persisted.includes(finished.token), false);
	accountStore = openAccountStore(path);
	app = openApp();
	const auth = { Authorization: `Bearer ${finished.token}` };
	const folders = await (
		await app.request("/api/account/favorites", { headers: auth })
	).json();
	assert.equal(folders.folders[0].UrlToken, "969570047710216200");
	const contents = await (
		await app.request(`/api/account/favorites/${folders.folders[0].UrlToken}`, {
			headers: auth,
		})
	).json();
	assert.equal(contents.items[0].Title, "回答");
	assert.equal(contents.nextOffset, "50");
	assert.equal(calls.at(-1).init.headers["X-OAuth-Token"], "zhihu-user-secret");
	const entry = {
		questionId: "1",
		analyzedAt: 123,
		result: { analyzedAt: 123, answers: [] },
	};
	const saved = await app.request("/api/account/history/1", {
		method: "PUT",
		headers: { ...auth, "Content-Type": "application/json" },
		body: JSON.stringify({ entry, chat: { turns: [] } }),
	});
	assert.equal(saved.status, 200);
	const followed = await post(
		app,
		"/api/follow-up",
		{ questionId: "1", analyzedAt: 123, question: "继续", turns: [] },
		finished.token,
	);
	assert.equal(followed.status, 200);
	assert.match(await followed.text(), /继续/);
	const current = await post(app, "/api/analyze", { questionId: "1" });
	assert.equal(current.status, 200);
	const outdated = await post(
		app,
		"/api/follow-up",
		{ questionId: "1", analyzedAt: 123, question: "继续", turns: [] },
		finished.token,
	);
	assert.equal(outdated.status, 409);
	assert.equal((await outdated.json()).error.code, "analysis_expired");
	assert.equal(
		(await post(app, "/api/account/logout", {}, finished.token)).status,
		200,
	);
	accountStore.close();
	accountStore = openAccountStore(path);
	app = openApp();
	assert.equal(
		(await app.request("/api/account", { headers: auth })).status,
		401,
	);
});

test("an expired OAuth session cannot be restored", (t) => {
	const accountStore = openAccountStore(":memory:");
	t.after(() => accountStore.close());
	let now = 1_000;
	t.mock.method(Date, "now", () => now);
	accountStore.sessions.save("reader-session", {
		expiresAt: 2_000,
		profile: { hash_id: "reader" },
		accessToken: "zhihu-authorization",
	});
	assert.equal(
		accountStore.sessions.get("reader-session").profile.hash_id,
		"reader",
	);
	now = 2_000;
	assert.equal(accountStore.sessions.get("reader-session"), undefined);
});
