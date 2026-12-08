import {
	ACCOUNT,
	ACCOUNT_ERROR,
	accountRequest,
	loadAccount,
	login,
	logout,
} from "./account.js";
import { reconcileHistory } from "./account-history.js";
import { el } from "./render.js";
import { questionKey, questionState, withQuestionLock } from "./session.js";

/** Account details and the reader's Zhihu favorites. */
export function createAccountPanel(openFavorite, onAccountChange) {
	const button = document.getElementById("open-account");
	const dialog = document.getElementById("account-dialog");
	const content = document.getElementById("account-content");
	const defaultIcon = button.innerHTML;
	let account;
	let error;
	let folders;
	let favoritesError;
	let refreshingToken;
	let selected;
	let items = [];
	let nextOffset;
	let busy = false;

	function setBusy(value) {
		busy = value;
		render();
	}

	async function run(action) {
		setBusy(true);
		error = undefined;
		try {
			await action();
		} catch (cause) {
			error = cause.message;
		} finally {
			setBusy(false);
		}
	}

	async function restoreHistory(session, uploadLocal) {
		const { items: records } = await accountRequest(
			session,
			"/api/account/history",
		);
		const accountId = session.profile.hash_id;
		const upload = await withQuestionLock(accountId, async () => {
			const items = await chrome.storage.session.get(null);
			if (account?.token !== session.token) return [];
			const { restore, upload } = reconcileHistory(
				questionState(items, accountId),
				records,
				uploadLocal ? questionState(items) : undefined,
			);
			if (Object.keys(restore).length) {
				await chrome.storage.session.set(
					Object.fromEntries(
						Object.entries(restore).map(([key, value]) => [
							questionKey(accountId, key),
							value,
						]),
					),
				);
			}
			return uploadLocal ? upload : [];
		});
		for (const { entry, chat } of upload) {
			if (account?.token !== session.token) break;
			await accountRequest(
				session,
				`/api/account/history/${entry.questionId}`,
				{
					method: "PUT",
					body: JSON.stringify({ entry, chat }),
				},
			);
		}
	}

	function setAccount(nextAccount, uploadLocal = false) {
		const changed = account?.token !== nextAccount?.token;
		if (changed) {
			folders = undefined;
			favoritesError = undefined;
			selected = undefined;
			items = [];
			nextOffset = undefined;
		}
		account = nextAccount;
		render();
		if (!changed) return;
		onAccountChange(nextAccount?.profile.hash_id);
		if (!nextAccount) return;
		void restoreHistory(nextAccount, uploadLocal).catch((cause) => {
			if (account?.token !== nextAccount.token) return;
			error = cause.message;
			render();
		});
	}

	async function refreshFolders() {
		const session = account;
		if (!session || refreshingToken === session.token) return;
		const { token } = session;
		refreshingToken = token;
		const key = `favoriteFolders:${session.profile.hash_id}`;
		if (favoritesError) {
			favoritesError = undefined;
			render();
		}
		try {
			const { [key]: cached } = await chrome.storage.local.get(key);
			if (account?.token !== token) return;
			if (folders === undefined && cached !== undefined) {
				folders = cached;
				render();
			}
			const { folders: latest } = await accountRequest(
				session,
				"/api/account/favorites",
			);
			if (account?.token !== token) return;
			const snapshot = JSON.stringify(latest);
			if (snapshot !== JSON.stringify(cached)) {
				await chrome.storage.local.set({ [key]: latest });
			}
			if (account?.token !== token || snapshot === JSON.stringify(folders))
				return;
			folders = latest;
			if (selected) {
				selected = folders.find(
					(folder) => folder.UrlToken === selected.UrlToken,
				);
			}
			render();
		} catch (cause) {
			if (account?.token !== token) return;
			favoritesError = cause.message;
			render();
		} finally {
			if (refreshingToken === token) refreshingToken = undefined;
		}
	}

	async function loadFolder(folder, offset = "0") {
		const token = account.token;
		const result = await accountRequest(
			account,
			`/api/account/favorites/${folder.UrlToken}?offset=${offset}`,
		);
		if (account?.token !== token) return;
		const currentFolder = folders.find(
			({ UrlToken }) => UrlToken === folder.UrlToken,
		);
		if (!currentFolder || (offset !== "0" && selected !== currentFolder))
			return;
		items = offset === "0" ? result.items : [...items, ...result.items];
		selected = currentFolder;
		nextOffset = result.nextOffset;
	}

	function render() {
		const message = error || favoritesError;
		button.classList.toggle("has-error", Boolean(message));
		button.innerHTML = "";
		if (account?.profile.avatar_path) {
			button.append(el("img", { src: account.profile.avatar_path, alt: "" }));
		} else {
			button.innerHTML = defaultIcon;
		}
		button.title = message || (account ? account.profile.fullname : "连接知乎");
		const nodes = [];
		if (!account) {
			nodes.push(
				el(
					"p",
					{ className: "account-intro" },
					"连接知乎后，查看收藏并保存分析记录。",
				),
				el(
					"button",
					{
						className: "account-primary",
						type: "button",
						disabled: busy,
						onclick: () => run(login),
					},
					"连接知乎",
				),
			);
		} else {
			const profile = account.profile;
			nodes.push(
				el(
					"div",
					{ className: "account-profile" },
					...(profile.avatar_path
						? [el("img", { src: profile.avatar_path, alt: "" })]
						: [
								el("span", {
									className: "account-avatar-fallback",
									innerHTML: defaultIcon,
								}),
							]),
					el(
						"div",
						{},
						el("strong", {}, profile.fullname),
						el(
							"p",
							{ className: "account-profile-copy" },
							profile.headline || "已连接知乎",
						),
					),
					el(
						"button",
						{
							className: "link-button",
							type: "button",
							disabled: busy,
							onclick: () => run(logout),
						},
						"退出",
					),
				),
			);
			nodes.push(
				el(
					"div",
					{ className: "account-section-title" },
					el("h3", {}, selected ? selected.Title : "我的收藏"),
					...(selected
						? [
								el(
									"button",
									{
										className: "link-button",
										type: "button",
										onclick: () => {
											selected = undefined;
											render();
										},
									},
									"返回收藏夹",
								),
							]
						: []),
				),
			);
			if (selected) {
				if (!items.length && !busy)
					nodes.push(
						el(
							"p",
							{ className: "account-empty" },
							"这个收藏夹没有可显示的内容。",
						),
					);
				for (const item of items) {
					let url;
					try {
						url = new URL(item.Url);
					} catch {
						continue;
					}
					if (
						url.protocol !== "https:" ||
						!["www.zhihu.com", "zhuanlan.zhihu.com"].includes(url.hostname)
					)
						continue;
					const analyzable =
						item.ContentType === "answer" || item.ContentType === "question";
					nodes.push(
						el(
							"button",
							{
								className: "account-list-item",
								type: "button",
								onclick: () => {
									dialog.close();
									openFavorite(url.href, analyzable);
								},
							},
							el("span", {}, item.Title || "知乎收藏"),
							el(
								"span",
								{ className: "account-arrow" },
								analyzable ? "↗" : "暂不支持分析 ↗",
							),
						),
					);
				}
				if (nextOffset)
					nodes.push(
						el(
							"button",
							{
								className: "account-more",
								type: "button",
								disabled: busy,
								onclick: () => run(() => loadFolder(selected, nextOffset)),
							},
							"加载更多",
						),
					);
			} else if (folders) {
				if (!folders.length && !busy)
					nodes.push(
						el("p", { className: "account-empty" }, "没有可访问的收藏夹。"),
					);
				for (const folder of folders)
					nodes.push(
						el(
							"button",
							{
								className: "account-list-item",
								type: "button",
								disabled: busy,
								onclick: () => run(() => loadFolder(folder)),
							},
							el("span", {}, folder.Title),
							el("span", { className: "account-arrow" }, "›"),
						),
					);
				if (folders.length === 50)
					nodes.push(
						el("p", { className: "account-empty" }, "已显示最多 50 个收藏夹。"),
					);
			} else if (!busy && !favoritesError) {
				nodes.push(
					el(
						"p",
						{ className: "account-empty", role: "status" },
						"正在加载收藏……",
					),
				);
			}
		}
		if (busy)
			nodes.push(
				el("p", { className: "account-empty", role: "status" }, "正在加载……"),
			);
		if (message)
			nodes.push(
				el("p", { className: "account-error", role: "alert" }, message),
			);
		content.replaceChildren(...nodes);
	}

	button.addEventListener("click", async () => {
		dialog.showModal();
		await ready;
		render();
		await refreshFolders();
	});
	document
		.getElementById("close-account")
		.addEventListener("click", () => dialog.close());
	let accountChanged = false;
	chrome.storage.local.onChanged.addListener((changes) => {
		if (!(ACCOUNT in changes)) return;
		accountChanged = true;
		setAccount(changes[ACCOUNT].newValue, true);
		if (dialog.open) void refreshFolders();
	});
	chrome.storage.session.onChanged.addListener((changes) => {
		if (!(ACCOUNT_ERROR in changes)) return;
		error = changes[ACCOUNT_ERROR].newValue;
		render();
	});
	const ready = Promise.all([
		loadAccount(),
		chrome.storage.session.get(ACCOUNT_ERROR),
	]).then(([savedAccount, values]) => {
		error = values[ACCOUNT_ERROR];
		if (!accountChanged) setAccount(savedAccount);
	});
	return { isConnected: () => Boolean(account) };
}
