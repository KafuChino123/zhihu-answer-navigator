import { completedChat } from "./account-history.js";
import { API_BASE } from "./config.js";
import { AppError } from "./core/errors.js";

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
		throw new AppError(
			body?.error?.code ?? "account_request",
			body?.error?.message ?? `请求失败（HTTP ${response.status}）。`,
			response.status,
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
	await chrome.storage.local.setAccessLevel({
		accessLevel: "TRUSTED_CONTEXTS",
	});
	await chrome.storage.session.remove(ACCOUNT_ERROR);
	await chrome.storage.local.set({ [ACCOUNT]: account });
	return account.profile;
}

export async function loadAccount() {
	const { [ACCOUNT]: account } = await chrome.storage.local.get(ACCOUNT);
	return account;
}

export async function clearAccount(token, message) {
	if ((await loadAccount())?.token !== token) return;
	await chrome.storage.local.remove(ACCOUNT);
	if (message) await chrome.storage.session.set({ [ACCOUNT_ERROR]: message });
	else await chrome.storage.session.remove(ACCOUNT_ERROR);
}

export async function logout() {
	const account = await loadAccount();
	if (!account) return;
	await request("/api/account/logout", {
		method: "POST",
		token: account.token,
	});
	await clearAccount(account.token);
}

export async function accountRequest({ token }, path, options = {}) {
	try {
		return await request(path, { ...options, token });
	} catch (error) {
		if (error.code === "account_auth") await clearAccount(token, error.message);
		throw error;
	}
}

export async function saveHistory(account, entry, chat) {
	if (!account || (await loadAccount())?.token !== account.token) return;
	try {
		await accountRequest(account, `/api/account/history/${entry.questionId}`, {
			method: "PUT",
			body: JSON.stringify({ entry, chat: completedChat(chat) }),
		});
		if ((await loadAccount())?.token === account.token) {
			await chrome.storage.session.remove(ACCOUNT_ERROR);
		}
	} catch (error) {
		if ((await loadAccount())?.token !== account.token) return;
		await chrome.storage.session.set({
			[ACCOUNT_ERROR]: `历史记录未保存：${error.message}`,
		});
	}
}
