import { MAX_FOLLOW_UP_LENGTH } from "./core/follow-up.js";
import { answerLink, askAboutButton, el } from "./render.js";
import { followUpKey } from "./session.js";

export function createFollowUpPanel(send) {
	const thread = el("ol", {
		className: "follow-up-thread",
		ariaLive: "polite",
	});
	const status = el("p", { className: "status", role: "status", hidden: true });
	const input = el("textarea", {
		ariaLabel: "追问当前分析",
		placeholder: "针对这次分析继续追问",
		maxLength: MAX_FOLLOW_UP_LENGTH,
		rows: 2,
		required: true,
	});
	const submit = el("button", { type: "submit" }, "发送");
	const focus = el("button", {
		type: "button",
		className: "follow-up-focus",
		hidden: true,
		onclick: () => selectAnswer(undefined),
	});
	const form = el("form", {}, focus, input, submit);
	const element = el(
		"section",
		{ className: "follow-up" },
		el("h2", {}, "继续追问"),
		thread,
		status,
		form,
	);
	let entry;
	let key;
	let displayedChat;
	let selectedId;
	let answers = [];
	let sendingKey;
	let analysisPending = false;

	function selectAnswer(id) {
		const index = answers.findIndex((answer) => answer.id === id);
		selectedId = index < 0 ? undefined : id;
		focus.hidden = !selectedId;
		focus.textContent = selectedId ? `针对回答 #${index + 1} · 取消` : "";
		if (selectedId && !input.disabled) input.focus();
	}

	function setStatus(message, failed = false) {
		status.textContent = message ?? "";
		status.hidden = !message;
		status.classList.toggle("error", failed);
	}

	function setDisabled() {
		input.disabled = submit.disabled =
			analysisPending ||
			Boolean(displayedChat?.pending) ||
			(key !== undefined && sendingKey === key);
	}

	function turnView({ question, answerId, reply }) {
		const index = answers.findIndex((answer) => answer.id === answerId);
		const references =
			reply?.sourceAnswerIds.map((id) => {
				const position = answers.findIndex((answer) => answer.id === id);
				return el(
					"span",
					{},
					answerLink(answers[position], `回答 #${position + 1}`, "cite"),
					askAboutButton(id),
				);
			}) ?? [];
		return el(
			"li",
			{ className: "follow-up-turn" },
			el(
				"p",
				{},
				el("strong", {}, index < 0 ? "你" : `你 · 回答 #${index + 1}`),
				" ",
				question,
			),
			...(reply
				? [
						el("p", {}, el("strong", {}, "AI"), " ", reply.text),
						...(references.length
							? [
									el(
										"div",
										{ className: "follow-up-references" },
										...references,
									),
								]
							: []),
					]
				: []),
		);
	}

	function render(nextEntry, chat, busy = false) {
		const nextKey =
			nextEntry?.result.provenance === "live"
				? followUpKey(nextEntry)
				: undefined;
		const changed = nextKey !== key;
		entry = nextEntry;
		key = nextKey;
		analysisPending = busy;
		answers = nextEntry?.result.answers ?? [];
		if (changed) {
			input.value = "";
			selectAnswer(undefined);
		}
		if (changed || displayedChat !== chat) {
			displayedChat = chat;
			thread.replaceChildren(
				...(chat?.turns ?? []).map(turnView),
				...(chat?.pending ? [turnView(chat.pending)] : []),
			);
			thread.scrollTop = thread.scrollHeight;
			setStatus(
				chat?.failed?.message ?? (chat?.pending ? "正在回复……" : ""),
				Boolean(chat?.failed),
			);
			if (chat?.failed) {
				input.value = chat.failed.question;
				selectAnswer(chat.failed.answerId);
			}
		}
		setDisabled();
	}

	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		const question = input.value.trim();
		if (!key || !question || submit.disabled) return;
		const targetKey = key;
		const answerId = selectedId;
		sendingKey = targetKey;
		input.value = "";
		selectAnswer(undefined);
		setDisabled();
		let error;
		try {
			error = await send(entry, question, answerId);
		} catch (cause) {
			error = cause.message;
		} finally {
			if (sendingKey === targetKey) sendingKey = undefined;
			setDisabled();
		}
		if (error && key === targetKey) {
			input.value = question;
			selectAnswer(answerId);
			setStatus(error, true);
		}
	});

	return { element, render, selectAnswer };
}
