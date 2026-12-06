// Content script on www.zhihu.com: the 先别看原文 card that sits over the
// primary answer (see reader.js, which places it). The whole story plays here,
// in three steps the card shows at its top: 了解情况 (the situation before the
// decision, and the reader's questions), 做出选择, 看看后来 (the author's
// choice, what followed, each next to the original sentence, and 一问之差).
// The background worker owns the story; this card shows the view it sends and
// reports what the reader does.
//
// Content scripts share one global scope: this file defines only
// globalThis.zanStoryCard.
{
	const CSS_TEXT = `
:host { all: initial; }
* { box-sizing: border-box; }
.mask {
	--blue: #1772f6; --blue-dark: #0e5ac7; --blue-soft: #eef4ff; --blue-line: #b9d3fb;
	--ink: #191b1f; --ink-2: #444a55; --mute: #8590a6; --line: #ebeced; --bg-2: #f7f8fa;
	--warm: #b06d00; --warm-soft: #fff8ec; --warm-line: #f1dcae;
	--green: #0a8a4e; --green-soft: #e8f6ee;
	width: 100%; height: 100%; overflow: hidden;
	border: 1px solid var(--line); border-radius: 10px; background: #fff;
	box-shadow: 0 1px 3px rgba(25, 27, 31, 0.04);
	font: 15px/1.75 -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
	color: var(--ink);
}
.card { display: grid; gap: 22px; padding: 18px 24px 22px; }
.card.short { min-height: 100%; align-content: center; gap: 14px; }
p, h3, ol, ul, blockquote { margin: 0; }
ol, ul { padding: 0; list-style: none; }
button { font: inherit; cursor: pointer; color: inherit; }
button:focus-visible, input:focus-visible, a:focus-visible {
	outline: 2px solid var(--blue); outline-offset: 2px;
}

/* Header */
.head { display: flex; gap: 12px; align-items: center; }
.icon {
	flex: none; display: grid; place-items: center; width: 34px; height: 34px;
	border-radius: 9px; background: var(--blue-soft); color: var(--blue);
}
.head-text { flex: 1; min-width: 0; }
.title { font-size: 15px; font-weight: 600; line-height: 1.4; }
.meta {
	color: var(--mute); font-size: 13px; line-height: 1.5;
	overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.close {
	flex: none; display: grid; place-items: center; width: 30px; height: 30px;
	border: 0; border-radius: 50%; background: transparent; color: var(--mute);
}
.close:hover { background: var(--bg-2); color: var(--ink); }

/* Steps */
.steps { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--mute); }
.step { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.step .dot {
	display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%;
	border: 1px solid #d3d6dc; line-height: 1;
	font: 600 11.5px/1 -apple-system, "Helvetica Neue", Arial, sans-serif;
	font-variant-numeric: tabular-nums;
}
.step .dot svg { display: block; }
.step.now { color: var(--ink); font-weight: 600; }
.step.now .dot { border-color: var(--blue); background: var(--blue); color: #fff; }
.step.done { color: var(--blue); }
.step.done .dot { border-color: var(--blue-line); background: var(--blue-soft); color: var(--blue); }
.step-line { flex: 1; min-width: 12px; max-width: 64px; height: 1px; background: var(--line); }

/* Sections */
.section { display: grid; gap: 10px; }
.label { color: var(--mute); font-size: 13px; font-weight: 600; letter-spacing: 0.02em; }
.prompt { font-size: 15px; font-weight: 600; color: var(--ink); }
.story { color: var(--ink-2); }
.decision {
	display: grid; gap: 2px; padding: 14px 18px; border-radius: 8px;
	background: var(--blue-soft); border-left: 3px solid var(--blue);
}
.decision .q { font-size: 17px; font-weight: 600; line-height: 1.6; color: var(--ink); }
.hint { color: var(--mute); font-size: 13px; line-height: 1.6; }
.muted { color: var(--mute); font-size: 14px; }
.error { color: #c33; font-size: 14px; }
.skeleton { display: grid; gap: 10px; }
.skeleton span {
	display: block; height: 12px; border-radius: 6px;
	background: linear-gradient(90deg, #eef0f3 25%, #f6f7f9 50%, #eef0f3 75%);
	background-size: 200% 100%; animation: shimmer 1.4s infinite linear;
}
.skeleton span:nth-child(2) { width: 86%; }
.skeleton span:nth-child(3) { width: 58%; }
@keyframes shimmer { to { background-position: -200% 0; } }

/* Questions */
.thread { display: grid; gap: 12px; }
.turn { display: grid; gap: 6px; }
.ask {
	justify-self: end; max-width: 82%; padding: 7px 13px; border-radius: 14px 14px 4px 14px;
	background: var(--blue); color: #fff; font-size: 14px; line-height: 1.6;
}
.reply {
	justify-self: start; max-width: 90%; padding: 9px 13px; border-radius: 14px 14px 14px 4px;
	background: var(--bg-2); font-size: 14px; line-height: 1.7;
}
.reply.pending { color: var(--mute); }
.answer {
	display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 8px; align-items: start;
	justify-self: start; max-width: 94%;
}
.answer .reply { max-width: none; }
.mark { width: 22px; height: 22px; border-radius: 6px; flex: none; }
.answer .mark { width: 28px; height: 28px; border-radius: 8px; margin-top: 4px; transform: scaleX(-1); }
.tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.tag {
	display: inline-flex; align-items: center; padding: 0 8px; border-radius: 4px;
	background: #fff; border: 1px solid var(--line); color: var(--ink-2);
	font-size: 12px; line-height: 22px; text-decoration: none; cursor: default;
}
.tag.source { color: var(--blue); border-color: var(--blue-line); }
.tag.none { color: var(--warm); border-color: var(--warm-line); background: var(--warm-soft); }
a.tag { cursor: pointer; }
a.tag:hover { border-color: var(--blue); color: var(--blue); }
.composer {
	display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 14px;
	border: 1px solid #d3d6dc; border-radius: 22px; background: #fff;
	transition: border-color 0.15s;
}
.composer:focus-within { border-color: var(--blue); box-shadow: 0 0 0 3px rgba(23, 114, 246, 0.1); }
.composer input {
	flex: 1; min-width: 0; height: 34px; border: 0; outline: none; background: transparent;
	font: inherit; font-size: 14px; color: inherit;
}
.composer input:disabled { color: var(--mute); }
.take {
	display: none; flex: none; padding: 0 6px; border: 1px solid var(--line); border-radius: 4px;
	background: var(--bg-2); color: var(--mute); font: 500 11px/18px -apple-system, "Helvetica Neue", Arial, sans-serif;
}
.composer:focus-within input:placeholder-shown + .take { display: block; }
.send {
	flex: none; display: grid; place-items: center; width: 34px; height: 34px;
	border: 0; border-radius: 50%; background: var(--blue); color: #fff;
}
.send:hover { background: var(--blue-dark); }
.send:disabled { background: #c5d9f8; cursor: not-allowed; }
.retry { border: 0; background: none; padding: 0 0 0 6px; color: var(--blue); font-size: 14px; }
.retry:hover { text-decoration: underline; }

/* Choice */
.choice {
	display: grid; gap: 12px; padding: 16px; border-radius: 10px;
	border: 1px solid var(--line); background: #fff;
}
.options { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 8px; }
.option {
	display: flex; align-items: center; gap: 10px; padding: 10px 14px; text-align: left;
	border: 1px solid #d3d6dc; border-radius: 8px; background: #fff; font-size: 14px; line-height: 1.5;
	transition: border-color 0.15s, background 0.15s;
}
.option:hover { border-color: var(--blue); }
.radio {
	flex: none; width: 16px; height: 16px; border-radius: 50%; border: 1.5px solid #b8bec9;
	transition: border-color 0.15s, border-width 0.15s;
}
.option[aria-checked="true"] { border-color: var(--blue); background: var(--blue-soft); color: var(--blue); font-weight: 600; }
.option[aria-checked="true"] .radio { border: 5px solid var(--blue); }
.field {
	width: 100%; height: 38px; padding: 0 12px;
	border: 1px solid #d3d6dc; border-radius: 8px; background: #fff;
	font: inherit; font-size: 14px; color: inherit;
}
.field:focus { border-color: var(--blue); outline: none; box-shadow: 0 0 0 3px rgba(23, 114, 246, 0.1); }

/* Buttons */
.actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.primary, .secondary, .text-button {
	height: 36px; padding: 0 16px; border-radius: 18px; font-size: 14px; white-space: nowrap;
}
.primary { border: 0; background: var(--blue); color: #fff; font-weight: 600; }
.primary:hover { background: var(--blue-dark); }
.primary:disabled { background: #c5d9f8; cursor: not-allowed; }
.secondary { border: 1px solid #d3d6dc; background: #fff; color: var(--ink-2); }
.secondary:hover { border-color: var(--blue); color: var(--blue); }
.text-button { border: 0; background: transparent; color: var(--mute); padding: 0 10px; }
.text-button:hover { color: var(--blue); }
.spacer { flex: 1; }

/* Reveal */
.reveal { display: grid; gap: 22px; animation: rise 0.35s ease-out; }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } }
.verdict {
	display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; padding: 10px 14px; border-radius: 8px;
	background: var(--blue-soft); color: var(--blue-dark); font-size: 15px; font-weight: 600;
}
.verdict small { color: var(--ink-2); font-size: 13px; font-weight: 400; }
.verdict.same { background: var(--green-soft); color: var(--green); }
.compare { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.side { display: grid; gap: 6px; align-content: start; padding: 12px 14px; border-radius: 8px; border: 1px solid var(--line); }
.side.author { border-color: var(--blue-line); background: #fbfcff; }
.side .pick { font-weight: 600; }
.timeline { display: grid; gap: 14px; }
.timeline li { position: relative; display: grid; gap: 6px; padding-left: 22px; }
.timeline li::before {
	content: ""; position: absolute; left: 4px; top: 9px; width: 9px; height: 9px;
	border-radius: 50%; background: var(--blue);
}
.timeline li:not(:last-child)::after {
	content: ""; position: absolute; left: 8px; top: 22px; bottom: -14px; width: 1px; background: var(--blue-line);
}
.points { display: grid; gap: 12px; }
.points li { display: grid; gap: 6px; }

/* An original sentence, which is also the way into the original. */
.quote {
	display: block; width: 100%; padding: 6px 12px; text-align: left;
	border: 0; border-left: 2px solid #d3d6dc; border-radius: 0 6px 6px 0;
	background: var(--bg-2); color: var(--ink-2); font-size: 14px; line-height: 1.7;
	transition: background 0.15s, border-color 0.15s, color 0.15s;
}
button.quote:hover { border-left-color: var(--blue); background: var(--blue-soft); color: var(--ink); }
.quote .go { margin-left: 4px; color: var(--blue); font-size: 13px; }
button.quote:hover { text-decoration: underline; text-decoration-color: var(--blue-line); text-underline-offset: 3px; }
.source-link { border: 0; background: none; padding: 0; color: var(--blue); font-size: 13px; justify-self: start; }
.source-link:hover { text-decoration: underline; }

/* 一问之差 */
.gap {
	display: grid; gap: 10px; padding: 16px 18px; border-radius: 10px;
	background: var(--warm-soft); border: 1px solid var(--warm-line);
}
.gap-head { display: flex; gap: 8px; align-items: center; }
.gap-title { font-weight: 600; }
.gap .tag { background: #fff; border-color: var(--warm-line); color: var(--warm); }
.gap-q { font-size: 16px; font-weight: 600; line-height: 1.6; }
.gap-lead { color: var(--ink-2); font-size: 14px; }
.gap-answer { color: var(--ink); }
.gap .quote { background: rgba(255, 255, 255, 0.7); border-left-color: #e6c88a; }
.gap button.quote:hover { background: #fff; border-left-color: var(--warm); }
.gap .quote .go { color: var(--warm); }

.divider { height: 1px; background: var(--line); }
@media (max-width: 560px) {
	.card { padding: 16px; }
	.compare { grid-template-columns: 1fr; }
	.steps .label-text { display: none; }
}
@media (prefers-reduced-motion: reduce) {
	.skeleton span, .reveal { animation: none; }
}
`;

	const svg = (body, size = 18) =>
		`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
	const EYE_OFF = svg(
		'<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>',
	);
	const CLOSE = svg(
		'<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
	);
	const SEND = svg(
		'<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>',
		16,
	);
	const CHECK = svg('<polyline points="20 6 9 17 4 12"/>', 12);

	/** Create an element; children are text or nodes, never HTML. */
	function h(tag, props = {}, ...children) {
		const node = document.createElement(tag);
		for (const [key, value] of Object.entries(props)) {
			if (value === undefined || value === null || value === false) continue;
			if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
			else if (key === "className") node.className = value;
			else if (key in node && key !== "type") node[key] = value;
			else node.setAttribute(key, value === true ? "" : value);
		}
		node.append(...children.flat().filter((c) => c != null && c !== false));
		return node;
	}

	/** 山竹's avatar marks what the AI says, as in the side panel. */
	const AVATAR =
		globalThis.chrome?.runtime?.getURL?.("icons/icon-48.png") ??
		"icons/icon-48.png";
	const mark = () => h("img", { className: "mark", src: AVATAR, alt: "" });
	const aiReply = (...children) =>
		h("div", { className: "answer" }, mark(), ...children);

	const answerUrl = (questionId, answerId) =>
		`https://www.zhihu.com/question/${questionId}/answer/${answerId}`;

	/**
	 * @param {{
	 *   ask: (question: string) => void,
	 *   reveal: (choice: { option: number | null, other: string | null, reason: string | null } | null) => void,
	 *   retry: () => void,
	 *   next: () => void,
	 *   exit: () => void,
	 *   source: (pid: string) => void,
	 *   toggleOriginal: () => void,
	 * }} actions
	 */
	function create(actions) {
		const root = h("div", { className: "mask" });
		/** What the reader has typed or picked; kept across re-renders. */
		const ui = { draft: "", option: null, other: "", reason: "" };
		let view = null;
		let open = false;

		/** Re-render without losing the field the reader is typing in. */
		function render(nextView = view, nextOpen = open) {
			view = nextView;
			open = nextOpen;
			const focused = root.getRootNode().activeElement;
			const focusKey = focused?.dataset?.key;
			const selection =
				focusKey && "selectionStart" in focused
					? [focused.selectionStart, focused.selectionEnd]
					: null;
			root.replaceChildren(body());
			if (focusKey) {
				const again = root.querySelector(`[data-key="${focusKey}"]`);
				if (again && !again.disabled) {
					again.focus({ preventScroll: true });
					if (selection && "setSelectionRange" in again) {
						again.setSelectionRange(...selection);
					}
				}
			}
		}

		function body() {
			if (!view) {
				return h(
					"div",
					{ className: "card short" },
					header(),
					h(
						"p",
						{ className: "muted", role: "status" },
						"这条回答写了作者后来怎么选、结果怎样，已先收起，正在准备……",
					),
				);
			}
			if (view.status === "preparing") {
				return h(
					"div",
					{ className: "card short" },
					header(),
					h(
						"p",
						{ className: "muted", role: "status" },
						"正在整理作者做决定之前的情况，大约需要十几秒……",
					),
					h("div", { className: "skeleton" }, h("span"), h("span"), h("span")),
				);
			}
			if (view.status === "failed") {
				return h(
					"div",
					{ className: "card short" },
					header(),
					h("p", { className: "error" }, `没能整理这条回答：${view.error}`),
					h(
						"div",
						{ className: "actions" },
						button("primary", "重试", actions.retry),
						view.canSwitch && button("secondary", "换一篇", actions.next),
						button("text-button", "显示原文", actions.exit),
					),
				);
			}
			return h(
				"div",
				{ className: "card" },
				header(),
				situation(),
				view.revealed ? revealed() : [questions(), choice()],
			);
		}

		const button = (className, label, onclick, props = {}) =>
			h("button", { type: "button", className, onclick, ...props }, label);

		function header() {
			const meta = view?.author
				? `${view.author} 的亲历 · 来自「${view.groupTitle}」`
				: "先想一想，再看作者怎么选";
			const stepNow = !view?.preview
				? 0
				: view.revealed
					? 3
					: ui.option !== null
						? 2
						: 1;
			return [
				h(
					"div",
					{ className: "head" },
					h("span", { className: "icon", innerHTML: EYE_OFF }),
					h(
						"div",
						{ className: "head-text" },
						h("p", { className: "title" }, "先别看原文"),
						h("p", { className: "meta", title: meta }, meta),
					),
					h("button", {
						type: "button",
						className: "close",
						title: "退出，显示原文",
						"aria-label": "退出，显示原文",
						innerHTML: CLOSE,
						onclick: actions.exit,
					}),
				),
				stepNow > 0 && steps(stepNow),
			];
		}

		function steps(now) {
			const labels = ["了解情况", "做出选择", "看看后来"];
			const items = [];
			labels.forEach((label, i) => {
				const n = i + 1;
				const state = n < now ? "done" : n === now ? "now" : "todo";
				if (i > 0) items.push(h("span", { className: "step-line" }));
				items.push(
					h(
						"li",
						{
							className: `step ${state}`,
							"aria-current": state === "now" ? "step" : null,
						},
						state === "done"
							? h("span", { className: "dot", innerHTML: CHECK })
							: h("span", { className: "dot" }, String(n)),
						h("span", { className: "label-text" }, label),
					),
				);
			});
			return h("ol", { className: "steps", "aria-label": "进度" }, items);
		}

		function situation() {
			const { preview } = view;
			return h(
				"div",
				{ className: "section" },
				h("h3", { className: "label" }, "当时的情况"),
				h(
					"p",
					{ className: "story" },
					preview.situation.map((item) => item.text).join(""),
				),
				h(
					"div",
					{ className: "decision" },
					h("span", { className: "label" }, "作者面临的选择"),
					h("p", { className: "q" }, preview.decision),
				),
			);
		}

		function questions() {
			const sending = Boolean(view.asking);
			// A question from this answer that the reader has not asked yet.
			const asked = new Set(view.qa.map((turn) => turn.question.trim()));
			const example = (view.preview.examples ?? []).find(
				(question) => !asked.has(question),
			);
			const send = () => {
				const question = ui.draft.trim();
				if (!question || sending) return;
				ui.draft = "";
				actions.ask(question);
			};
			return h(
				"div",
				{ className: "section" },
				h(
					"h3",
					{ className: view.qa.length === 0 ? "prompt" : "label" },
					view.qa.length === 0
						? "换成你，最想先弄清楚什么？"
						: `已问 ${view.qa.length} 个问题`,
				),
				view.qa.length === 0 &&
					!sending &&
					h(
						"p",
						{ className: "hint" },
						"只按作者当时知道的情况回答，不会透露后来的事。也可以不问，直接做选择。",
					),
				(view.qa.length > 0 || sending) &&
					h(
						"ol",
						{ className: "thread", "aria-live": "polite" },
						view.qa.map((turn) => turnView(turn)),
						sending &&
							h(
								"li",
								{ className: "turn" },
								h("p", { className: "ask" }, view.asking),
								aiReply(h("p", { className: "reply pending" }, "正在查原文……")),
							),
					),
				view.askError &&
					h(
						"p",
						{ className: "error" },
						`「${view.askError.question}」没能回答：${view.askError.message}`,
						button("retry", "重新发送", () =>
							actions.ask(view.askError.question),
						),
					),
				h(
					"form",
					{
						className: "composer",
						onsubmit: (event) => {
							event.preventDefault();
							send();
						},
					},
					h("input", {
						"data-key": "draft",
						value: ui.draft,
						maxLength: 200,
						placeholder: sending
							? "正在回答上一个问题……"
							: example
								? `例如：${example}`
								: view.qa.length > 0
									? "还想弄清楚什么？"
									: "例如：家里的经济情况怎样？",
						"aria-label": "你的问题",
						disabled: sending,
						oninput: (event) => {
							ui.draft = event.target.value;
						},
						// Tab on an empty box takes the example as the question.
						onkeydown: (event) => {
							const input = event.target;
							if (
								event.key !== "Tab" ||
								event.shiftKey ||
								input.value ||
								!example
							)
								return;
							event.preventDefault();
							input.value = example;
							ui.draft = example;
						},
					}),
					example &&
						!sending &&
						h("kbd", { className: "take", title: "按 Tab 用这个问题" }, "Tab"),
					h("button", {
						type: "submit",
						className: "send",
						title: "提问",
						"aria-label": "提问",
						disabled: sending,
						innerHTML: SEND,
					}),
				),
			);
		}

		function turnView(turn) {
			const facts = turn.facts
				.map((i) => view.preview.facts[i]?.text)
				.filter(Boolean);
			return h(
				"li",
				{ className: "turn" },
				h("p", { className: "ask" }, turn.question),
				aiReply(
					h(
						"div",
						{ className: "reply" },
						h("p", {}, turn.answer),
						h(
							"div",
							{ className: "tags" },
							turn.covered
								? facts.length > 0 &&
										h(
											"span",
											{
												className: "tag source",
												title: `作者写到：\n${facts.join("\n")}`,
											},
											"依据原文",
										)
								: h("span", { className: "tag none" }, "作者没有提到"),
							turn.supplements.map((i) => {
								const supplement = view.supplements[i];
								if (!supplement) return null;
								return h(
									"a",
									{
										className: "tag",
										href: answerUrl(view.questionId, supplement.answerId),
										target: "_blank",
										rel: "noopener",
										title: "另一位答主的回答，在新标签页打开",
									},
									`另一位答主 · ${supplement.author ?? "匿名"} ↗`,
								);
							}),
						),
					),
				),
			);
		}

		function choice() {
			const options = view.preview.options;
			const otherIndex = options.length;
			const chosen =
				ui.option !== null && (ui.option < otherIndex || ui.other.trim());
			const pick = (index) => {
				ui.option = index;
				render();
			};
			return h(
				"div",
				{ className: "choice" },
				h("h3", { className: "prompt" }, "换成你，会怎么选？"),
				h(
					"div",
					{
						className: "options",
						role: "radiogroup",
						"aria-label": "你的选择",
					},
					[...options, "其他想法"].map((label, index) =>
						h(
							"button",
							{
								type: "button",
								className: "option",
								role: "radio",
								"data-key": `option-${index}`,
								"aria-checked": String(ui.option === index),
								onclick: () => pick(index),
							},
							h("span", { className: "radio" }),
							label,
						),
					),
				),
				ui.option === otherIndex &&
					h("input", {
						className: "field",
						"data-key": "other",
						value: ui.other,
						maxLength: 40,
						placeholder: "写下你的选择",
						"aria-label": "其他选择",
						oninput: (event) => {
							const had = Boolean(ui.other.trim());
							ui.other = event.target.value;
							if (had !== Boolean(ui.other.trim())) render();
						},
					}),
				ui.option !== null &&
					h("input", {
						className: "field",
						"data-key": "reason",
						value: ui.reason,
						maxLength: 100,
						placeholder: "为什么？一句话就好（可选）",
						"aria-label": "选择的理由（可选）",
						oninput: (event) => {
							ui.reason = event.target.value;
						},
					}),
				h(
					"div",
					{ className: "actions" },
					button(
						"primary",
						"记录选择，看看后来怎样",
						() =>
							actions.reveal({
								option: ui.option < otherIndex ? ui.option : null,
								other: ui.option === otherIndex ? ui.other : null,
								reason: ui.reason,
							}),
						{ disabled: !chosen },
					),
					button("text-button", "不选了，直接看", () => actions.reveal(null)),
				),
			);
		}

		/**
		 * The original sentence an item rests on, as the way into the original:
		 * clicking it opens the answer at that paragraph. Without a sentence, a
		 * plain link; without a paragraph, nothing.
		 */
		function quote(text, pid) {
			if (!pid) return null;
			if (!text) {
				return button("source-link", "在原文中查看", () => actions.source(pid));
			}
			return h(
				"button",
				{
					type: "button",
					className: "quote",
					title: "在原文中查看这一句",
					onclick: () => actions.source(pid),
				},
				`「${text}」`,
				h("span", { className: "go", "aria-hidden": "true" }, "↗"),
			);
		}

		const quoted = (item) => [
			h("p", {}, item.text),
			quote(item.quote, item.pids?.[0]),
		];

		function revealed() {
			const { reveal, preview, choice: mine } = view;
			const mineText = mine
				? mine.option !== null
					? preview.options[mine.option]
					: mine.other
				: null;
			const same =
				mine &&
				mine.option !== null &&
				reveal.choice.option === mine.option + 1;
			return h(
				"div",
				{ className: "reveal" },
				h("div", { className: "divider" }),
				h(
					"div",
					{ className: "section" },
					mine &&
						h(
							"p",
							{ className: `verdict${same ? " same" : ""}` },
							same ? "你和作者做了同样的选择" : "你和作者的选择不一样",
							h(
								"small",
								{},
								same
									? "看看作者后来怎样，是否和你想的一样。"
									: "看看作者为什么这么选，后来又怎样。",
							),
						),
					h(
						"div",
						{ className: "compare" },
						h(
							"div",
							{ className: "side" },
							h("span", { className: "label" }, "你的选择"),
							mineText
								? h("p", { className: "pick" }, mineText)
								: h("p", { className: "muted" }, "没有做选择"),
							mine?.reason &&
								h("p", { className: "muted" }, `理由：${mine.reason}`),
						),
						h(
							"div",
							{ className: "side author" },
							h("span", { className: "label" }, "作者的选择"),
							h("p", { className: "pick" }, reveal.choice.text),
							quote(reveal.choice.quote, reveal.choice.pids?.[0]),
						),
					),
				),
				reveal.reasons.length > 0 &&
					h(
						"div",
						{ className: "section" },
						h("h3", { className: "label" }, "作者写下的理由"),
						h(
							"ul",
							{ className: "points" },
							reveal.reasons.map((item) => h("li", {}, quoted(item))),
						),
					),
				h(
					"div",
					{ className: "section" },
					h("h3", { className: "label" }, "后来"),
					h(
						"ol",
						{ className: "timeline" },
						reveal.outcome.map((item) => h("li", {}, quoted(item))),
					),
				),
				gapView(),
				h(
					"div",
					{ className: "actions" },
					button(
						"secondary",
						open ? "收起原文" : "阅读全文",
						actions.toggleOriginal,
					),
					view.canSwitch && button("secondary", "换一篇", actions.next),
					h("span", { className: "spacer" }),
					button("text-button", "结束", actions.exit),
				),
			);
		}

		function gapView() {
			const gap = view.gap;
			if (!gap || (gap.status === "done" && !gap.card)) return null;
			if (gap.status === "finding") {
				return h(
					"p",
					{ className: "muted", role: "status" },
					"正在对照你问过的问题，找一个还可以多问的……",
				);
			}
			const { card, hadInput } = gap;
			const hindsight = card.kind === "hindsight";
			const tag = !hadInput ? "一个延伸问题" : hindsight ? "后来才知道" : null;
			const lead = hindsight
				? "这个后续也许会让你重新想一想："
				: hadInput
					? "做决定前，还可以多问一句："
					: "做决定前，还可以考虑一个问题：";
			return h(
				"div",
				{ className: "gap", role: "note" },
				h(
					"div",
					{ className: "gap-head" },
					mark(),
					h("span", { className: "gap-title" }, "一问之差"),
					tag && h("span", { className: "tag" }, tag),
				),
				h(
					"div",
					{},
					h("p", { className: "gap-lead" }, lead),
					h("p", { className: "gap-q" }, card.question),
				),
				card.answer && h("p", { className: "gap-answer" }, card.answer),
				quote(card.quote, card.pid),
			);
		}

		render(null);
		return { root, css: CSS_TEXT, render };
	}

	globalThis.zanStoryCard = { create };
}
