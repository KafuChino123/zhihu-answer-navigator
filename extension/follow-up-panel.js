import { MAX_FOLLOW_UP_LENGTH, MAX_QUOTE_LENGTH } from "./core/follow-up.js";
import { scrollWithRebound } from "./panel-scroll.js";
import { el, renderCitations } from "./render.js";
import { parseReply } from "./reply-text.js";
import { followUpKey } from "./session.js";

/** Gap kept above a new question when the panel scrolls to it, clear of the settings button. */
const SCROLL_MARGIN = 48;

const CLOSE_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

const SEND_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`;

/** @typedef {{ answerId: string, author?: string }} AnswerQuote A whole answer brought into the question. */
/** @typedef {{ text: string, answerId?: string, author?: string }} Passage Text the reader picked out. */
/** @typedef {{ answerId?: string, author?: string, quote?: Passage }} Attachments */

/**
 * The follow-up conversation at the end of the results, and the composer docked
 * at the bottom of the panel.
 * @param {(entry: object, question: string, attachments: Attachments) => Promise<string | null>} send
 *   Resolves to an error message, or null once the turn is under way.
 * @param {(answerId: string) => Promise<string | null>} findAuthor
 *   The author of an answer, read from the Zhihu page open in the tab.
 */
export function createFollowUpPanel(send, findAuthor) {
	const thread = el("ol", { className: "chat-thread" });
	const transcript = el(
		"section",
		{ className: "chat", hidden: true, ariaLabel: "追问" },
		el("h2", { className: "section-title" }, "追问"),
		thread,
	);

	const input = el("textarea", {
		ariaLabel: "追问这道题",
		placeholder: "就这道题继续问……",
		maxLength: MAX_FOLLOW_UP_LENGTH,
		rows: 1,
	});
	const submit = el("button", {
		type: "submit",
		className: "chat-send",
		ariaLabel: "发送",
		title: "发送（Enter）",
		innerHTML: SEND_ICON,
	});
	/** Grey offer to quote the answer open in the tab; blue once it is attached. */
	const answerChip = el("button", {
		type: "button",
		className: "chat-chip",
		onclick: () => {
			if (!answerQuote) {
				quoteCurrentAnswer();
				return;
			}
			setAnswerQuote();
			if (!form.contains(document.activeElement)) foldIfEmpty();
		},
	});
	/** A passage the reader picked out, alongside or instead of the whole answer. */
	const passageChip = el("button", {
		type: "button",
		className: "chat-chip is-active",
		onclick: () => {
			setPassage();
			if (!form.contains(document.activeElement)) foldIfEmpty();
		},
	});
	const close = el("button", {
		type: "button",
		className: "chat-close",
		ariaLabel: "收起追问",
		title: "收起追问（Esc）",
		innerHTML: CLOSE_ICON,
		onclick: () => {
			setExpanded(false);
			launch.focus({ preventScroll: true });
		},
	});
	const toolbar = el(
		"div",
		{ className: "chat-toolbar" },
		el("div", { className: "chat-chips" }, answerChip, passageChip),
		close,
	);
	const status = el("p", {
		className: "chat-error",
		role: "alert",
		hidden: true,
	});
	const form = el(
		"form",
		{ className: "chat-composer" },
		toolbar,
		el("div", { className: "chat-field" }, input, submit),
		status,
	);
	/** The composer stays folded into this capsule until the reader wants to ask. */
	const launch = el(
		"button",
		{ type: "button", className: "chat-launch", onclick: () => openComposer() },
		"追问",
	);
	const dock = el(
		"div",
		{ className: "chat-dock", hidden: true },
		launch,
		form,
	);
	new ResizeObserver(() => {
		document.documentElement.style.setProperty(
			"--follow-up-clearance",
			`${dock.hidden ? 0 : dock.offsetHeight}px`,
		);
	}).observe(dock);

	const selectionAction = el(
		"button",
		{
			type: "button",
			className: "chat-selection",
			hidden: true,
			onpointerdown: (event) => event.preventDefault(),
			onclick: () => {
				if (!textSelection) return;
				selectQuote(textSelection.quote, textSelection.answerId);
				window.getSelection()?.removeAllRanges();
			},
		},
		"追问选中内容",
	);

	let entry;
	let key;
	let answers = [];
	let currentAnswer;
	/** @type {AnswerQuote | undefined} */
	let answerQuote;
	/** @type {Passage | undefined} */
	let passage;
	let textSelection;
	/** Count changes to each attachment, so a late author lookup cannot replace a newer one. */
	let answerVersion = 0;
	let passageVersion = 0;
	let analysisPending = false;
	let sendingKey;
	/** Turns drawn in the thread. Turns only append, so a streaming update redraws just the reply. */
	let drawnCount;
	let shownChat;
	let pendingView;
	/** Set when this panel sends a question; the panel scrolls to it once it shows. */
	let scrollToNew;
	let cancelScroll;

	function setExpanded(expanded) {
		launch.hidden = expanded;
		form.hidden = !expanded;
		dock.classList.toggle("is-open", expanded);
	}

	function openComposer() {
		setExpanded(true);
		input.focus({ preventScroll: true });
	}

	/** Fold back into the capsule once the composer holds nothing. */
	function foldIfEmpty() {
		if (!input.value.trim() && !answerQuote && !passage) {
			setError();
			setExpanded(false);
		}
	}
	form.addEventListener("focusout", (event) => {
		if (!form.contains(event.relatedTarget)) foldIfEmpty();
	});
	form.addEventListener("keydown", (event) => {
		if (event.key !== "Escape") return;
		input.blur();
		foldIfEmpty();
	});

	const answerLabel = (author) =>
		`引用回答${author ? `：${author} 的回答` : ""}`;
	const passageLabel = ({ author }) =>
		`引用片段${author ? `：${author} 的回答` : ""}`;

	/** @param {AnswerQuote} [value] Detaches the answer when omitted. */
	function setAnswerQuote(value) {
		answerVersion += 1;
		answerQuote = value;
		updateChips();
	}

	/** @param {Passage} [value] Detaches the passage when omitted. */
	function setPassage(value) {
		passageVersion += 1;
		passage = value && {
			...value,
			text: value.text.slice(0, MAX_QUOTE_LENGTH),
		};
		updateChips();
	}

	/** @param {Attachments} [attachments] Clears both when omitted. */
	function restoreAttachments({ answerId, author, quote } = {}) {
		setAnswerQuote(answerId ? { answerId, author } : undefined);
		setPassage(quote);
	}

	/** Quoting a whole answer needs its author, so the reader knows what is attached. */
	async function quoteCurrentAnswer() {
		const { id } = currentAnswer;
		const version = answerVersion;
		const author = await findAuthor(id);
		if (version !== answerVersion) return;
		if (!author) {
			setError("没能在知乎页面上读到这条回答的作者，请刷新页面后再试。");
			return;
		}
		setAnswerQuote({ answerId: id, author });
		openComposer();
	}

	function updateChips() {
		answerChip.hidden = !answerQuote && !currentAnswer;
		answerChip.classList.toggle("is-active", Boolean(answerQuote));
		answerChip.ariaPressed = String(Boolean(answerQuote));
		answerChip.textContent = answerQuote
			? answerLabel(answerQuote.author)
			: "引用当前回答";
		answerChip.title = answerQuote
			? "点击取消引用"
			: "把当前打开的回答带进追问";
		passageChip.hidden = !passage;
		passageChip.textContent = passage ? passageLabel(passage) : "";
		passageChip.title = passage ? `「${passage.text}」\n点击移除` : "";
	}

	/**
	 * Attach a passage and return to the input. A passage from an answer is
	 * named by its author if the page shows it.
	 */
	async function selectQuote(text, answerId, author) {
		setPassage({ text, answerId, author });
		openComposer();
		if (!answerId || author) return;
		const version = passageVersion;
		const found = await findAuthor(answerId);
		if (found && version === passageVersion) {
			setPassage({ text, answerId, author: found });
		}
	}

	function updateSelection() {
		const selection = window.getSelection();
		const quote = selection?.toString().trim();
		selectionAction.hidden = true;
		textSelection = undefined;
		if (!key || !quote || selection.isCollapsed) return;
		const range = selection.getRangeAt(0);
		const node = range.commonAncestorContainer;
		const element =
			node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
		const paragraph = element?.closest(
			"#result :is(.excerpt, .points, .judgment, .chat-reply p)",
		);
		if (!paragraph?.contains(range.endContainer)) return;
		const origin = paragraph
			.closest(".answers li")
			?.querySelector("a[href]")
			?.getAttribute("href");
		const answer = answers.find(({ url }) => url === origin);
		const rect = range.getBoundingClientRect();
		if (rect.bottom <= 0 || rect.top >= window.innerHeight) return;
		textSelection = { quote, answerId: answer?.id };
		selectionAction.hidden = false;
		selectionAction.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - selectionAction.offsetWidth - 8))}px`;
		// Below the selection like on the Zhihu page, unless the docked composer is in the way.
		const below = rect.bottom + 6;
		const height = selectionAction.offsetHeight;
		const floor = dock.hidden
			? window.innerHeight
			: dock.getBoundingClientRect().top;
		selectionAction.style.top = `${below + height <= floor - 8 ? below : Math.max(8, rect.top - height - 6)}px`;
	}
	document.addEventListener("selectionchange", updateSelection);
	document.addEventListener("scroll", updateSelection, { passive: true });

	// The reader takes over scrolling with any gesture of their own.
	const stopScrolling = () => cancelScroll?.();
	document.addEventListener("wheel", stopScrolling, { passive: true });
	document.addEventListener("touchmove", stopScrolling, { passive: true });
	document.addEventListener("pointerdown", stopScrolling);
	document.addEventListener("keydown", (event) => {
		if (event.target.closest?.("input, textarea, [contenteditable]")) return;
		const keys = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"];
		if (keys.includes(event.key) || event.key === " ") stopScrolling();
	});

	function setError(message) {
		status.textContent = message ?? "";
		status.hidden = !message;
	}

	function setDisabled() {
		const waiting =
			analysisPending ||
			Boolean(shownChat?.pending) ||
			(key !== undefined && sendingKey === key);
		submit.disabled = waiting || !input.value.trim();
		submit.classList.toggle("is-busy", waiting);
		input.placeholder = waiting ? "正在回复……" : "就这道题继续问……";
		launch.textContent = waiting ? "正在回复……" : "追问";
	}

	function userBubble({ question, answerId, author, quote }) {
		return el(
			"div",
			{ className: "chat-question" },
			...(answerId
				? [el("span", { className: "chat-quote-label" }, answerLabel(author))]
				: []),
			...(quote
				? [
						el("span", { className: "chat-quote-label" }, passageLabel(quote)),
						el("blockquote", {}, quote.text),
					]
				: []),
			el("p", {}, question),
		);
	}

	function fillReply(body, text, { streaming = false, truncated = false }) {
		if (!text.trim()) {
			body.replaceChildren(
				el(
					"span",
					{ className: "chat-typing", ariaLabel: "正在回复" },
					el("i"),
					el("i"),
					el("i"),
				),
			);
			return;
		}
		const paragraphs = parseReply(text, answers.length).map((parts) =>
			el(
				"p",
				{},
				...parts.map((part) =>
					typeof part === "string"
						? part
						: renderCitations(
								part.map((n) => answers[n - 1].id),
								answers,
							),
				),
			),
		);
		if (streaming)
			paragraphs.at(-1).append(el("span", { className: "chat-caret" }));
		if (truncated) {
			paragraphs.push(
				el("p", { className: "chat-note" }, "回复较长，已在这里截断。"),
			);
		}
		body.replaceChildren(...paragraphs);
	}

	function turnView(turn, streaming) {
		const reply = el("div", { className: "chat-reply" });
		fillReply(reply, turn.reply?.text ?? turn.text ?? "", {
			streaming,
			truncated: turn.reply?.truncated,
		});
		const view = el("li", { className: "chat-turn" }, userBubble(turn), reply);
		view.reply = reply;
		return view;
	}

	/** Spring the new question up to the top of the panel; the reply streams in below it. */
	function scrollTo(view, firstTurn) {
		cancelScroll?.();
		cancelScroll = scrollWithRebound(
			() =>
				window.scrollY +
				(firstTurn ? transcript : view).getBoundingClientRect().top -
				SCROLL_MARGIN,
		);
	}

	function drawThread(chat) {
		const turns = chat?.turns ?? [];
		if (turns.length !== drawnCount) {
			drawnCount = turns.length;
			pendingView = undefined;
			thread.replaceChildren(...turns.map((turn) => turnView(turn, false)));
		}
		if (chat?.pending) {
			if (pendingView) {
				fillReply(pendingView.reply, chat.pending.text, { streaming: true });
			} else {
				pendingView = turnView(chat.pending, true);
				thread.append(pendingView);
				if (scrollToNew === key) {
					scrollToNew = undefined;
					scrollTo(pendingView, turns.length === 0);
				}
			}
		} else if (pendingView) {
			pendingView.remove();
			pendingView = undefined;
		}
		transcript.hidden = turns.length === 0 && !chat?.pending;
	}

	/**
	 * @param {object | undefined} nextEntry The analysis shown in the panel.
	 * @param {object | undefined} chat Its conversation from session storage.
	 * @param {boolean} busy Whether the analysis is being redone.
	 * @param {object | undefined} answer The answer open in the tab, if any.
	 */
	function render(nextEntry, chat, busy = false, answer) {
		const nextKey =
			nextEntry?.result.provenance === "live"
				? followUpKey(nextEntry)
				: undefined;
		entry = nextEntry;
		answers = nextEntry?.result.answers ?? [];
		currentAnswer = answer;
		analysisPending = busy;
		dock.hidden = !nextKey;
		if (nextKey !== key) {
			key = nextKey;
			cancelScroll?.();
			drawnCount = undefined;
			input.value = "";
			restoreAttachments();
			setExpanded(false);
			selectionAction.hidden = true;
		}
		shownChat = chat;
		drawThread(chat);
		updateChips();
		setError(chat?.failed?.message);
		if (chat?.failed && !input.value) {
			input.value = chat.failed.question;
			restoreAttachments(chat.failed);
			setExpanded(true);
		}
		setDisabled();
	}

	input.addEventListener("input", () => {
		setError();
		setDisabled();
	});
	input.addEventListener("keydown", (event) => {
		if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
			event.preventDefault();
			if (!submit.disabled) form.requestSubmit();
		}
	});
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		const question = input.value.trim();
		if (!key || !question || submit.disabled) return;
		const targetKey = key;
		/** @type {Attachments} */
		const attachments = {
			answerId: answerQuote?.answerId,
			author: answerQuote?.author,
			quote: passage,
		};
		sendingKey = targetKey;
		scrollToNew = targetKey;
		input.value = "";
		restoreAttachments();
		setError();
		setDisabled();
		let error;
		try {
			error = await send(entry, question, attachments);
		} catch (cause) {
			error = cause.message;
		} finally {
			if (sendingKey === targetKey) sendingKey = undefined;
		}
		if (error && key === targetKey) {
			scrollToNew = undefined;
			input.value = question;
			restoreAttachments(attachments);
			setError(error);
			setExpanded(true);
		}
		setDisabled();
	});

	return { dock, transcript, selectionAction, render, selectQuote };
}
