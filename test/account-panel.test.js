import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createAccountPanel } from "../extension/account-panel.js";
import { questionState } from "../extension/session.js";

class Element {
	children = [];
	click;
	open = false;
	classList = { toggle() {} };

	addEventListener(name, handler) {
		if (name === "click") this.click = handler;
	}
	append(...children) {
		this.children.push(...children);
	}
	replaceChildren(...children) {
		this.children = children;
	}
	showModal() {
		this.open = true;
	}
	close() {
		this.open = false;
	}
	get textContent() {
		return this.children.map((child) => child.textContent ?? child).join("");
	}
}

const reader = (id) => ({ token: id, profile: { hash_id: id, fullname: id } });
const folder = (title) => ({
	Title: title,
	UrlToken: "42",
	Url: "https://www.zhihu.com/collection/42",
});

function createPanel(t, { account, cache = {}, history = {} } = {}) {
	const button = new Element();
	const dialog = new Element();
	const content = new Element();
	const elements = {
		"open-account": button,
		"account-dialog": dialog,
		"account-content": content,
		"close-account": new Element(),
	};
	const requests = [];
	const historyRequests = [];
	const session = {};
	let accountChanged;
	Object.assign(globalThis, {
		document: {
			getElementById: (id) => elements[id],
			createElement: () => new Element(),
		},
		chrome: {
			storage: {
				local: {
					get: async (key) => ({
						[key]: key === "account" ? account : cache[key],
					}),
					set: async (data) => Object.assign(cache, data),
					onChanged: {
						addListener: (listener) => {
							accountChanged = listener;
						},
					},
				},
				session: {
					get: async (key) =>
						key === null ? { ...session } : { [key]: session[key] },
					set: async (values) => Object.assign(session, values),
					onChanged: { addListener() {} },
				},
			},
		},
	});
	Object.defineProperty(navigator, "locks", {
		configurable: true,
		value: { request: async (_name, callback) => callback() },
	});
	t.after(() => {
		delete navigator.locks;
		delete globalThis.document;
		delete globalThis.chrome;
	});
	t.mock.method(globalThis, "fetch", (url, options) => {
		const { pathname } = new URL(url);
		const token = options.headers.Authorization;
		if (pathname === "/api/account/history") {
			historyRequests.push({ token });
			return Promise.resolve(Response.json({ items: history[token] ?? [] }));
		}
		if (
			pathname.startsWith("/api/account/history/") &&
			options.method === "PUT"
		) {
			historyRequests.push({ token, data: JSON.parse(options.body) });
			return Promise.resolve(Response.json({ ok: true }));
		}
		assert.equal(pathname, "/api/account/favorites");
		const { promise, resolve, reject } = Promise.withResolvers();
		requests.push({
			token: options.headers.Authorization,
			reply: (folders) => resolve(Response.json({ folders })),
			reject,
		});
		return promise;
	});
	createAccountPanel(
		() => {},
		() => {},
	);
	return {
		open: () => button.click(),
		close: () => dialog.close(),
		content,
		cache,
		requests,
		historyRequests,
		session,
		signIn(nextAccount) {
			const oldValue = account;
			account = nextAccount;
			accountChanged({ account: { oldValue, newValue: nextAccount } });
		},
	};
}

test("shows saved folders while refreshing and leaves unchanged rows in place", async (t) => {
	const cached = [folder("先显示的收藏夹")];
	const panel = createPanel(t, {
		account: reader("alice"),
		cache: { "favoriteFolders:alice": cached },
	});
	const opening = panel.open();
	await nextTurn();
	assert.doesNotMatch(panel.content.textContent, /读取收藏|正在加载收藏/);
	const row = panel.content.children.find(
		({ className }) => className === "account-list-item",
	);
	assert.match(row.textContent, /先显示的收藏夹/);
	panel.requests[0].reply(cached);
	await opening;
	assert.ok(panel.content.children.includes(row));
	assert.equal(panel.cache["favoriteFolders:alice"], cached);

	panel.close();
	const reopening = panel.open();
	await nextTurn();
	panel.requests[1].reject(new Error("网络连接断开"));
	await reopening;
	assert.match(panel.content.textContent, /先显示的收藏夹.*网络连接断开/);

	panel.close();
	const retrying = panel.open();
	await nextTurn();
	assert.match(panel.content.textContent, /先显示的收藏夹/);
	const latest = [folder("云端已改名")];
	panel.requests[2].reply(latest);
	await retrying;
	assert.match(panel.content.textContent, /云端已改名/);
	assert.doesNotMatch(panel.content.textContent, /先显示的收藏夹|网络连接断开/);
	assert.deepEqual(panel.cache["favoriteFolders:alice"], latest);
});

test("loads automatically on sign-in and keeps different accounts' folders separate", async (t) => {
	const panel = createPanel(t);
	await panel.open();
	assert.match(panel.content.textContent, /连接知乎/);
	panel.signIn(reader("alice"));
	await nextTurn();
	assert.match(panel.content.textContent, /正在加载收藏/);
	assert.doesNotMatch(panel.content.textContent, /读取收藏/);
	assert.equal(panel.requests[0].token, "Bearer alice");

	panel.signIn(reader("bob"));
	await nextTurn();
	panel.requests[0].reply([folder("Alice 的收藏夹")]);
	await nextTurn();
	assert.doesNotMatch(panel.content.textContent, /Alice 的收藏夹/);
	assert.equal(panel.requests[1].token, "Bearer bob");
	const latest = [folder("Bob 的收藏夹")];
	panel.requests[1].reply(latest);
	await nextTurn();
	assert.match(panel.content.textContent, /Bob 的收藏夹/);
	assert.deepEqual(panel.cache, { "favoriteFolders:bob": latest });

	panel.signIn(undefined);
	assert.doesNotMatch(panel.content.textContent, /Bob 的收藏夹/);
});

test("restored account history is never uploaded when another reader signs in", async (t) => {
	const entry = (questionId) => ({
		questionId,
		analyzedAt: 100,
		result: { provenance: "live" },
	});
	const panel = createPanel(t, {
		account: reader("alice"),
		history: {
			"Bearer alice": [
				{
					questionId: "123",
					entry: entry("123"),
					chat: { turns: [{ question: "Alice's private follow-up" }] },
				},
			],
		},
	});
	await nextTurn();
	assert.deepEqual(panel.historyRequests, [{ token: "Bearer alice" }]);
	assert.deepEqual(questionState(panel.session, "alice"), {
		"analysis:123": entry("123"),
		"follow-up:123": { turns: [{ question: "Alice's private follow-up" }] },
	});

	panel.signIn(undefined);
	assert.deepEqual(questionState(panel.session), {});
	panel.session["analysis:456"] = entry("456");
	panel.signIn(reader("bob"));
	await nextTurn();

	assert.deepEqual(panel.historyRequests.slice(1), [
		{ token: "Bearer bob" },
		{ token: "Bearer bob", data: { entry: entry("456") } },
	]);
	assert.deepEqual(questionState(panel.session, "bob"), {
		"analysis:456": entry("456"),
	});
});
