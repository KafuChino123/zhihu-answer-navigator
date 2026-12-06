import { MAX_FOLLOW_UP_LENGTH, MAX_QUOTE_LENGTH } from "./core/follow-up.js";
import { el, renderCitations } from "./render.js";
import { followUpKey } from "./session.js";

export function createFollowUpPanel(send) {
	const thread = el("ol", {
		className: "follow-up-thread",
		ariaLive: "polite",
	});
	const transcript = el(
		"section",
		{ className: "follow-up-transcript", hidden: true },
		el("h2", {}, "对话"),
		thread,
	);
	const status = el("p", {
		className: "status follow-up-status",
		role: "status",
		hidden: true,
	});
	const input = el("textarea", {
		ariaLabel: "追问当前分析",
		placeholder: "追问这道题…",
		maxLength: MAX_FOLLOW_UP_LENGTH,
		rows: 1,
		required: true,
	});
	const submit = el(
		"button",
		{
			type: "submit",
			className: "follow-up-send",
			ariaLabel: "发送",
			title: "发送",
		},
		"↑",
	);
	const focus = el("button", {
		type: "button",
		className: "follow-up-focus",
		hidden: true,
		onclick: () => setQuote(),
	});
	const launch = el(
		"button",
		{
			type: "button",
			className: "follow-up-launch",
			onclick: () => {
				if (currentAnswer && !selected)
					setQuote(currentAnswer.excerpt, currentAnswer.id);
				openComposer();
			},
		},
		"继续追问",
	);
	const collapse = el(
		"button",
		{
			type: "button",
			className: "follow-up-collapse",
			ariaLabel: "收起追问",
			title: "收起追问",
			onclick: () => {
				setExpanded(false);
				launch.focus({ preventScroll: true });
			},
		},
		"×",
	);
	const form = el(
		"form",
		{ className: "follow-up-composer", hidden: true },
		el("div", { className: "follow-up-toolbar" }, focus, collapse),
		el("div", { className: "follow-up-field" }, input, submit),
		status,
	);
	const dock = el(
		"div",
		{ className: "follow-up-dock", hidden: true },
		launch,
		form,
	);
	const dockSize = new ResizeObserver(() => {
		const clearance = dock.hidden ? 0 : dock.offsetHeight + 28;
		document.documentElement.style.setProperty(
			"--follow-up-clearance",
			`${clearance}px`,
		);
	});
	dockSize.observe(dock);

	let entry;
	let key;
	let displayedChat;
	let selected;
	let currentAnswer;
	let answers = [];
	let sendingKey;
	let analysisPending = false;
	let textSelection;
	const selectionAction = el(
		"button",
		{
			type: "button",
			className: "follow-up-selection",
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

	function setExpanded(expanded) {
		launch.hidden = expanded;
		form.hidden = !expanded;
		dock.classList.toggle("is-open", expanded);
	}

	function openComposer() {
		setExpanded(true);
		input.focus({ preventScroll: true });
	}

	function setQuote(quote, answerId) {
		selected = quote
			? { quote: quote.slice(0, MAX_QUOTE_LENGTH), answerId }
			: undefined;
		focus.hidden = !selected;
		focus.textContent = selected ? `「${selected.quote}」 ×` : "";
		focus.title = selected ? `移除引用：${selected.quote}` : "";
	}

	function selectQuote(quote, answerId) {
		setQuote(quote, answerId);
		openComposer();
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
			"#result :is(.excerpt, .points, .judgment, .follow-up-assistant p)",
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
		selectionAction.style.top = `${Math.max(8, rect.top - selectionAction.offsetHeight - 6)}px`;
	}
	document.addEventListener("selectionchange", updateSelection);
	document.addEventListener("scroll", updateSelection, { passive: true });

	function setStatus(message, failed = false) {
		status.textContent = message ?? "";
		status.hidden = !message;
		status.classList.toggle("error", failed);
	}

	function setDisabled() {
		const waiting =
			analysisPending ||
			Boolean(displayedChat?.pending) ||
			(key !== undefined && sendingKey === key);
		input.disabled = waiting;
		submit.disabled = waiting || !input.value.trim();
	}

	function turnView({ question, quote, reply }) {
		const turn = el(
			"li",
			{ className: "follow-up-turn" },
			el(
				"div",
				{ className: "follow-up-message follow-up-user" },
				...(quote
					? [el("blockquote", { className: "follow-up-quote" }, quote)]
					: []),
				el("p", {}, question),
			),
		);
		if (reply) {
			turn.append(
				el(
					"div",
					{ className: "follow-up-message follow-up-assistant" },
					el(
						"p",
						{},
						reply.text,
						renderCitations(reply.sourceAnswerIds, answers),
					),
				),
			);
		}
		return turn;
	}

	function render(nextEntry, chat, busy = false, answer) {
		const nextKey =
			nextEntry?.result.provenance === "live"
				? followUpKey(nextEntry)
				: undefined;
		const changed = nextKey !== key;
		const changedAnswer = currentAnswer?.id !== answer?.id;
		entry = nextEntry;
		key = nextKey;
		currentAnswer = answer;
		dock.hidden = !key;
		launch.textContent = answer ? "追问当前回答" : "继续追问";
		analysisPending = busy;
		answers = nextEntry?.result.answers ?? [];
		if (changed) {
			input.value = "";
			setQuote();
			selectionAction.hidden = true;
			setExpanded(Boolean(chat?.turns.length || chat?.pending || chat?.failed));
		}
		if ((changed || changedAnswer) && !form.hidden && !input.value.trim()) {
			setQuote(answer?.excerpt, answer?.id);
		}
		if (changed || displayedChat !== chat) {
			// Follow a new reply only if the reader is still at the conversation.
			const previousBottom =
				thread.lastElementChild?.getBoundingClientRect().bottom;
			const startingTurn =
				key &&
				sendingKey === key &&
				!displayedChat?.pending &&
				(chat?.pending ||
					(chat?.turns.length ?? 0) > (displayedChat?.turns.length ?? 0));
			const readingLatest =
				displayedChat?.pending &&
				previousBottom > 0 &&
				previousBottom <= window.innerHeight + 48;
			displayedChat = chat;
			const turns = chat?.turns ?? [];
			transcript.hidden = !turns.length && !chat?.pending;
			thread.replaceChildren(
				...turns.map(turnView),
				...(chat?.pending ? [turnView(chat.pending)] : []),
			);
			if (!changed && (startingTurn || readingLatest)) {
				requestAnimationFrame(() => {
					const latest = thread.lastElementChild;
					if (key !== nextKey || !latest) return;
					const bottom = latest.getBoundingClientRect().bottom;
					const clearance = dock.getBoundingClientRect().top - 12;
					window.scrollBy({ top: bottom - clearance, behavior: "instant" });
				});
			}
			setStatus(
				chat?.failed?.message ?? (chat?.pending ? "正在回复……" : ""),
				Boolean(chat?.failed),
			);
			if (chat?.failed) {
				input.value = chat.failed.question;
				setQuote(chat.failed.quote, chat.failed.answerId);
			}
		}
		setDisabled();
	}

	input.addEventListener("input", setDisabled);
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
		const context = selected;
		sendingKey = targetKey;
		input.value = "";
		setQuote();
		setDisabled();
		let error;
		try {
			error = await send(entry, question, context);
		} catch (cause) {
			error = cause.message;
		} finally {
			if (sendingKey === targetKey) sendingKey = undefined;
		}
		if (error && key === targetKey) {
			input.value = question;
			setQuote(context?.quote, context?.answerId);
			setStatus(error, true);
		}
		setDisabled();
	});

	return { dock, transcript, selectionAction, render, selectQuote };
}
