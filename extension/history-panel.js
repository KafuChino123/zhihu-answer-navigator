import { ACCOUNT } from "./account.js";
import { el, typeLabel } from "./render.js";
import { ANALYSIS, followUpKey, idsUnder, PENDING } from "./session.js";

/**
 * The analyzed questions in the session store, runs in progress first, then
 * newest first. Signing in restores the account's saved analyses into the
 * store, so they are listed too.
 * @param {Record<string, any>} store
 */
export function historyItems(store) {
	const ids = new Set([
		...idsUnder(store, PENDING),
		...idsUnder(store, ANALYSIS),
	]);
	return [...ids]
		.map((id) => {
			const entry = store[ANALYSIS + id];
			return {
				id,
				title: entry?.title ?? store[PENDING + id]?.title ?? `问题 ${id}`,
				busy: PENDING + id in store,
				type: entry?.result.type,
				analyzedAt: entry?.analyzedAt,
				turns: store[followUpKey(id)]?.turns.length ?? 0,
			};
		})
		.sort(
			(a, b) => b.busy - a.busy || (b.analyzedAt ?? 0) - (a.analyzedAt ?? 0),
		);
}

/** A time of day, with the date when it isn't today and the year when it isn't this year. */
export function formatWhen(time, now = Date.now()) {
	const date = new Date(time);
	const today = new Date(now);
	const clock = date.toLocaleTimeString("zh-CN", {
		hour: "2-digit",
		minute: "2-digit",
	});
	const day = `${date.getMonth() + 1}月${date.getDate()}日`;
	if (date.getFullYear() !== today.getFullYear()) {
		return `${date.getFullYear()}年${day}`;
	}
	return date.toDateString() === today.toDateString()
		? clock
		: `${day} ${clock}`;
}

/**
 * The 分析记录 dialog, opened from the header.
 * @param {{ store: Record<string, any>, currentId: () => string | undefined, open: (id: string) => void }} options
 *   `store` is the panel's live copy of session storage.
 */
export function createHistoryPanel({ store, currentId, open }) {
	const dialog = document.getElementById("history-dialog");
	const note = document.getElementById("history-note");
	const list = document.getElementById("history-list");

	function render() {
		if (!dialog.open) return;
		note.replaceChildren(
			...(store[ACCOUNT]
				? ["分析和追问会保存到你的知乎账号。"]
				: [
						"这里是这次浏览器会话里的分析。",
						el(
							"button",
							{
								type: "button",
								className: "link-button",
								onclick: () => {
									dialog.close();
									document.getElementById("open-account").click();
								},
							},
							"连接知乎",
						),
						"后，记录会保存到账号，重新打开浏览器也能找回。",
					]),
		);
		const items = historyItems(store);
		if (items.length === 0) {
			list.replaceChildren(
				el("li", { className: "history-empty" }, "还没有分析过问题。"),
			);
			return;
		}
		const shown = currentId();
		list.replaceChildren(
			...items.map(({ id, title, busy, type, analyzedAt, turns }) =>
				el(
					"li",
					{},
					el(
						"button",
						{
							type: "button",
							className: "history-item",
							ariaCurrent: id === shown ? "page" : null,
							onclick: () => {
								dialog.close();
								if (id !== shown) open(id);
							},
						},
						el("span", { className: "history-title" }, title),
						el(
							"span",
							{ className: "history-meta" },
							[
								...(id === shown ? ["当前问题"] : []),
								...(busy
									? ["分析中……"]
									: [
											typeLabel(type),
											formatWhen(analyzedAt),
											...(turns ? [`${turns} 条追问`] : []),
										]),
							].join(" · "),
						),
					),
				),
			),
		);
	}

	document.getElementById("open-history").addEventListener("click", () => {
		dialog.showModal();
		render();
	});
	document
		.getElementById("close-history")
		.addEventListener("click", () => dialog.close());
	return { render };
}
