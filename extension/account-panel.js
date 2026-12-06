import {
	ACCOUNT,
	ACCOUNT_ERROR,
	accountRequest,
	login,
	logout,
} from "./account.js";
import { reconcileHistory } from "./account-history.js";
import { el } from "./render.js";

/** Account details and the reader's Zhihu favorites. */
export function createAccountPanel(openFavorite) {
	const button = document.getElementById("open-account");
	const dialog = document.getElementById("account-dialog");
	const content = document.getElementById("account-content");
	const defaultIcon = button.innerHTML;
	let account;
	let error;
	let folders;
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

	async function restoreHistory() {
		const { items: records } = await accountRequest("/api/account/history");
		const local = await chrome.storage.session.get(null);
		const { restore, upload } = reconcileHistory(local, records);
		if (Object.keys(restore).length) await chrome.storage.session.set(restore);
		for (const { entry, chat } of upload) {
			await accountRequest(`/api/account/history/${entry.questionId}`, {
				method: "PUT",
				body: JSON.stringify({ entry, chat }),
			});
		}
	}

	async function loadFolders() {
		const result = await accountRequest("/api/account/favorites");
		folders = result.folders;
	}

	async function loadFolder(folder, offset = "0") {
		const result = await accountRequest(
			`/api/account/favorites/${folder.UrlToken}?offset=${offset}`,
		);
		items = offset === "0" ? result.items : [...items, ...result.items];
		selected = folder;
		nextOffset = result.nextOffset;
	}

	function render() {
		button.classList.toggle("has-error", Boolean(error));
		button.innerHTML = "";
		if (account?.profile.avatar_path) {
			button.append(el("img", { src: account.profile.avatar_path, alt: "" }));
		} else {
			button.innerHTML = defaultIcon;
		}
		button.title = error || (account ? account.profile.fullname : "连接知乎");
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
						onclick: () =>
							run(async () => {
								await login();
								await restoreHistory();
								await loadFolders();
							}),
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
							onclick: () =>
								run(async () => {
									await logout();
									folders = undefined;
									selected = undefined;
									items = [];
								}),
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
			} else if (!busy) {
				nodes.push(
					el(
						"button",
						{
							className: "account-more",
							type: "button",
							onclick: () => run(loadFolders),
						},
						"读取收藏",
					),
				);
			}
		}
		if (busy)
			nodes.push(
				el("p", { className: "account-empty", role: "status" }, "正在加载……"),
			);
		if (error)
			nodes.push(el("p", { className: "account-error", role: "alert" }, error));
		content.replaceChildren(...nodes);
	}

	button.addEventListener("click", () => {
		dialog.showModal();
		render();
	});
	document
		.getElementById("close-account")
		.addEventListener("click", () => dialog.close());
	chrome.storage.session.onChanged.addListener((changes) => {
		if (ACCOUNT in changes) account = changes[ACCOUNT].newValue;
		if (ACCOUNT_ERROR in changes) error = changes[ACCOUNT_ERROR].newValue;
		if (ACCOUNT in changes || ACCOUNT_ERROR in changes) render();
	});
	chrome.storage.session.get([ACCOUNT, ACCOUNT_ERROR]).then((values) => {
		account = values[ACCOUNT];
		error = values[ACCOUNT_ERROR];
		render();
	});
}
