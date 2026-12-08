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
 * The 分析记录 section of the panel's home view.
 * @param {{ readStore: () => Record<string, any>, currentId: () => string | undefined, isConnected: () => boolean, open: (id: string) => void, back: () => void }} options
 *   `readStore` reads the current account's visible question state. `back` returns from
 *   the home view to the current question.
 */
export function createHistoryPanel({
	readStore,
	currentId,
	isConnected,
	open,
	back,
}) {
	const section = document.getElementById("history");
	const backButton = document.getElementById("history-back");
	const note = document.getElementById("history-note");
	const list = document.getElementById("history-list");

	function render(visible) {
		section.hidden = !visible;
		if (!visible) return;
		const shown = currentId();
		backButton.hidden = !shown;
		note.replaceChildren(
			...(isConnected()
				? ["分析和追问会保存到你的知乎账号。"]
				: [
						"这里是这次浏览器会话里的分析。",
						el(
							"button",
							{
								type: "button",
								className: "link-button",
								onclick: () => document.getElementById("open-account").click(),
							},
							"连接知乎",
						),
						"后，记录会保存到账号，重新打开浏览器也能找回。",
					]),
		);
		const items = historyItems(readStore());
		if (items.length === 0) {
			list.replaceChildren(
				el("li", { className: "history-empty" }, "还没有分析过问题。"),
			);
			return;
		}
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
							onclick: () => (id === shown ? back() : open(id)),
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

	backButton.addEventListener("click", back);
	return { render, section };
}
