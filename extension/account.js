import { completedChat } from "./account-history.js";
import { API_BASE } from "./config.js";

export const ACCOUNT = "account";
export const ACCOUNT_ERROR = "accountError";

async function request(path, { token, ...options } = {}) {
	const response = await fetch(`${API_BASE}${path}`, {
		...options,
		headers: {
			"Content-Type": "application/json",
			...(token ? { Authorization: `Bearer ${token}` } : {}),
			...options.headers,
		},
	});
	const body = await response.json();
	if (!response.ok)
		throw new Error(
			body?.error?.message ?? `请求失败（HTTP ${response.status}）。`,
		);
	return body;
}

export async function login() {
	const finishUrl = chrome.identity.getRedirectURL("oauth");
	const { url } = await request("/api/account/start", {
		method: "POST",
		body: JSON.stringify({ finishUrl }),
	});
	const redirect = await chrome.identity.launchWebAuthFlow({
		url,
		interactive: true,
	});
	const ticket = redirect && new URL(redirect).searchParams.get("ticket");
	if (!ticket) throw new Error("知乎登录未完成，请重试。");
	const account = await request("/api/account/finish", {
		method: "POST",
		body: JSON.stringify({ ticket }),
	});
	await chrome.storage.session.set({ [ACCOUNT]: account });
	return account.profile;
}

export async function logout() {
	const { [ACCOUNT]: account } = await chrome.storage.session.get(ACCOUNT);
	if (account)
		await request("/api/account/logout", {
			method: "POST",
			token: account.token,
		});
	await chrome.storage.session.remove([ACCOUNT, ACCOUNT_ERROR]);
}

export async function accountRequest(path, options = {}) {
	const { [ACCOUNT]: account } = await chrome.storage.session.get(ACCOUNT);
	if (!account) throw new Error("请先连接知乎账号。");
	return request(path, { ...options, token: account.token });
}

export function fetchFavoriteFolders({ token }) {
	return request("/api/account/favorites", { token });
}

export async function saveHistory(entry, chat) {
	const { [ACCOUNT]: account } = await chrome.storage.session.get(ACCOUNT);
	if (!account) return;
	try {
		await accountRequest(`/api/account/history/${entry.questionId}`, {
			method: "PUT",
			body: JSON.stringify({ entry, chat: completedChat(chat) }),
		});
		await chrome.storage.session.remove(ACCOUNT_ERROR);
	} catch (error) {
		await chrome.storage.session.set({
			[ACCOUNT_ERROR]: `历史记录未保存：${error.message}`,
		});
	}
}
