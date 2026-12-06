// Background side of 先别看原文: reads a group's answers through the tab's
// content script, picks the materials, collapses the primary answer, and runs
// the story on it: prepare, questions, choice, reveal, 一问之差. Each tab's
// session lives in chrome.storage.session under READING + tabId. A session ID
// guards every write, so a late reply from an old step never overwrites a
// newer one.
//
// The story is played in the card over the answer on the page (reader.js).
// The page gets a view of it on every change; the ending is only in that view
// once the reader has chosen to reveal it.

import { judgeStories, runStoryTask } from "./analyze.js";
import {
	canSwitch,
	classifyAnswer,
	primaryCandidates,
	selectMaterials,
} from "./core/capture.js";
import {
	chooseGap,
	MAX_HISTORY,
	MAX_QUESTION_CHARS,
	MAX_REASON_CHARS,
} from "./core/story.js";
import { clipForJudging, MAX_JUDGED } from "./core/suitability.js";
import { parseQuestionId } from "./question.js";
import { READING } from "./session.js";

const keyOf = (tabId) => READING + tabId;

async function load(tabId) {
	const key = keyOf(tabId);
	return (await chrome.storage.session.get(key))[key];
}

/** Write only if the tab still holds this session. */
async function update(tabId, sessionId, changes) {
	const current = await load(tabId);
	if (current?.sessionId !== sessionId) return null;
	const next = { ...current, ...changes };
	await chrome.storage.session.set({ [keyOf(tabId)]: next });
	return next;
}

const NO_SCRIPT = "页面还没有加载插件，请刷新知乎页面后重试";

async function sendToTab(tabId, message) {
	try {
		return await chrome.tabs.sendMessage(tabId, message);
	} catch (error) {
		if (error.message.includes("Receiving end does not exist")) {
			return { error: NO_SCRIPT };
		}
		return { error: `读取出错：${error.message}` };
	}
}

/** Pages of the question's top answers read besides the group's own: 20 each. */
const QUESTION_PAGES = 3;
/** Judging calls at most per pick, MAX_JUDGED answers each. */
const MAX_JUDGE_ROUNDS = 3;

/**
 * Read a group's answers and the question's top answers, and pick the
 * materials. The group holds only the few answers the analysis sampled, some
 * of them deleted since or too short, so the question's top answers widen the
 * choice; one from outside the group is used only once the AI judged it to
 * belong to the group's view.
 * @param {{ tabId: number, questionId: string, analyzedAt: number,
 *   groupIndex: number, groupTitle: string, groupPoints?: string[],
 *   answerIds: string[] }} request
 *   answerIds are the group's answers' IDs on Zhihu, in group order.
 */
export async function startReading(request) {
	const { tabId } = request;
	const previous = await load(tabId);
	const sessionId = crypto.randomUUID();
	await chrome.storage.session.set({
		[keyOf(tabId)]: {
			sessionId,
			questionId: request.questionId,
			analyzedAt: request.analyzedAt,
			groupIndex: request.groupIndex,
			groupTitle: request.groupTitle,
			groupPoints: request.groupPoints ?? [],
			groupAnswerIds: request.answerIds,
			phase: "reading",
			total: request.answerIds.length,
			startedAt: Date.now(),
		},
	});
	if (previous) {
		await sendToTab(tabId, {
			type: "reader-restore",
			sessionId: previous.sessionId,
		});
	}

	const fetched = await sendToTab(tabId, {
		type: "reader-fetch",
		answerIds: request.answerIds,
		questionId: request.questionId,
		pages: QUESTION_PAGES,
	});
	if (fetched.error) {
		await update(tabId, sessionId, { phase: "done", error: fetched.error });
		return;
	}
	// Zhihu's pages can overlap: keep each answer once, the group's copy first.
	const seen = new Set(request.answerIds);
	const raws = [
		...fetched.group.map((raw, i) => ({
			...raw,
			answerId: request.answerIds[i],
			inGroup: true,
		})),
		...fetched.question
			.filter((raw) => !seen.has(raw.answerId) && seen.add(raw.answerId))
			.map((raw) => ({ ...raw, inGroup: false })),
	];
	const answers = raws.map((raw) => ({
		answerId: raw.answerId,
		inGroup: raw.inGroup,
		author: raw.author ?? null,
		voteCount: raw.voteCount ?? null,
		paragraphs: raw.paragraphs ?? [],
		imageCount: raw.imageCount ?? 0,
		...classifyAnswer(raw),
	}));
	const loginNeeded =
		fetched.question.length === 0 &&
		answers.every((answer) =>
			answer.reasons.includes("需要登录知乎才能读取全文"),
		);
	if (loginNeeded) {
		await update(tabId, sessionId, {
			phase: "done",
			answers,
			error: "请先在这个浏览器里登录知乎，再试一次",
		});
		return;
	}
	const state = await update(tabId, sessionId, {
		answers,
		fetchedAt: Date.now(),
		shownPrimaryIds: [],
		judged: false,
		judgeError: null,
	});
	if (!state) return;
	const judged = await judgeUntilFound(tabId, state);
	if (judged) await pick(tabId, judged);
}

/**
 * Judge the best unjudged candidates, a batch at a time, until one is a
 * usable primary not shown yet, or the candidates or rounds run out. Returns
 * the session as it then stands, or null if it was replaced meanwhile.
 */
async function judgeUntilFound(tabId, state) {
	for (let round = 0; round < MAX_JUDGE_ROUNDS; round++) {
		const options = { exclude: state.shownPrimaryIds, requireSuitable: true };
		if (state.judged && selectMaterials(state.answers, options).primary) {
			break;
		}
		const candidates = primaryCandidates(state.answers)
			.filter((answer) => !answer.judgment)
			.slice(0, MAX_JUDGED);
		if (candidates.length === 0) break;
		const counted = await update(tabId, state.sessionId, {
			phase: "judging",
			judging: candidates.length,
		});
		if (!counted) return null;
		const judged = await judge(state, candidates);
		if (!judged.byId) {
			// Keep what earlier rounds found; with none, pick without the AI.
			return update(tabId, state.sessionId, { judgeError: judged.error });
		}
		const next = await update(tabId, state.sessionId, {
			answers: state.answers.map((answer) => ({
				...answer,
				judgment: answer.judgment ?? judged.byId.get(answer.answerId),
			})),
			judged: true,
			judgeError: null,
		});
		if (!next) return null;
		state = next;
	}
	return state;
}

/**
 * Ask the AI which candidates are firsthand decision stories, and whether
 * each belongs to the group's view. A failure is reported, not thrown.
 */
async function judge(state, candidates) {
	try {
		const judgments = await judgeStories({
			questionId: state.questionId,
			group: {
				title: [...state.groupTitle].slice(0, 40).join(""),
				points: (state.groupPoints ?? [])
					.slice(0, 6)
					.map((point) => [...point].slice(0, 200).join("")),
			},
			answers: candidates.map((answer) => ({
				answerId: answer.answerId,
				text: clipForJudging(bodyText(answer)),
			})),
		});
		return {
			byId: new Map(judgments.map((judgment) => [judgment.answerId, judgment])),
		};
	} catch (error) {
		return { error: error.message };
	}
}

/** Pick the next primary not shown yet, and mask it on the page. */
async function pick(tabId, state) {
	const { primary, supplements, skipped } = selectMaterials(state.answers, {
		exclude: state.shownPrimaryIds,
		requireSuitable: state.judged,
	});
	const changes = {
		phase: "done",
		primaryId: primary?.answerId ?? null,
		supplementIds: supplements.map((answer) => answer.answerId),
		skipped,
		primaryOnPage: false,
	};
	if (primary) {
		changes.shownPrimaryIds = [...state.shownPrimaryIds, primary.answerId];
		const masked = await sendToTab(tabId, {
			type: "reader-mask",
			sessionId: state.sessionId,
			answerId: primary.answerId,
			scroll: true,
		});
		changes.primaryOnPage = masked?.onPage === true;
		changes.story = { answerId: primary.answerId, status: "preparing" };
		// Not loaded on this page: open the answer's own page, on the same
		// question, so the session goes on. The page collapses it on load.
		if (!changes.primaryOnPage && !masked?.error) {
			await chrome.tabs.update(tabId, {
				url: answerUrl(state.questionId, primary.answerId),
			});
			changes.primaryOnPage = true;
		}
	} else {
		await sendToTab(tabId, {
			type: "reader-restore",
			sessionId: state.sessionId,
		});
		changes.story = null;
	}
	const next = await update(tabId, state.sessionId, changes);
	if (next?.story) await prepare(tabId, next);
}

const answerUrl = (questionId, answerId) =>
	`https://www.zhihu.com/question/${questionId}/answer/${answerId}`;

/**
 * A page loaded or reloaded in the tab: the primary to collapse, if the tab
 * has a session for this question.
 */
export async function resumeReading(tabId, url) {
	const state = await load(tabId);
	if (
		state?.phase !== "done" ||
		!state.primaryId ||
		parseQuestionId(url) !== state.questionId
	) {
		return null;
	}
	return {
		sessionId: state.sessionId,
		answerId: state.primaryId,
		view: storyView(state),
	};
}

// The story.

const MAX_SUPPLEMENT_CHARS = 1500;

const bodyText = (answer) =>
	answer.paragraphs
		.filter((p) => p.kind !== "image" && p.kind !== "video")
		.map((p) => p.text)
		.join("\n");

/** Save story changes and show them on the page. */
async function updateStory(tabId, sessionId, answerId, changes) {
	const current = await load(tabId);
	if (
		current?.sessionId !== sessionId ||
		current.story?.answerId !== answerId
	) {
		return null;
	}
	const next = await update(tabId, sessionId, {
		story: { ...current.story, ...changes },
	});
	if (next) await pushStory(tabId, next);
	return next;
}

async function pushStory(tabId, state) {
	await sendToTab(tabId, {
		type: "reader-story",
		sessionId: state.sessionId,
		view: storyView(state),
	});
}

/**
 * What the page shows. Before the reveal it holds no trace of the ending:
 * no reveal, no 一问之差 candidates.
 */
function storyView(state) {
	const story = state.story;
	if (!story) return null;
	const byId = new Map(
		state.answers.map((answer) => [answer.answerId, answer]),
	);
	const primary = byId.get(story.answerId);
	return {
		questionId: state.questionId,
		groupTitle: state.groupTitle,
		answerId: story.answerId,
		author: primary?.author ?? null,
		canSwitch: canSwitch(state.answers, {
			exclude: state.shownPrimaryIds,
			judged: state.judged,
		}),
		supplements: state.supplementIds.map((id) => ({
			answerId: id,
			author: byId.get(id)?.author ?? null,
		})),
		status: story.status,
		error: story.error ?? null,
		preview: story.preview ?? null,
		qa: story.qa ?? [],
		asking: story.asking ?? null,
		askError: story.askError ?? null,
		choice: story.choice ?? null,
		revealed: Boolean(story.revealed),
		...(story.revealed ? { reveal: story.reveal, gap: story.gap ?? null } : {}),
	};
}

/** Split the primary into Preview and Reveal. */
async function prepare(tabId, state) {
	const { sessionId, story } = state;
	const primary = state.answers.find((a) => a.answerId === story.answerId);
	await pushStory(tabId, state);
	try {
		const result = await runStoryTask("prepare", {
			questionId: state.questionId,
			decision: primary.judgment?.decision ?? undefined,
			paragraphs: primary.paragraphs
				.filter((p) => p.kind !== "image" && p.kind !== "video")
				.map(({ id, text }) => ({ id, text })),
		});
		await updateStory(tabId, sessionId, story.answerId, {
			status: "ready",
			...result,
			qa: [],
			revealed: false,
		});
	} catch (error) {
		await updateStory(tabId, sessionId, story.answerId, {
			status: "failed",
			error: error.message,
		});
	}
}

/** 重试 after a failed prepare. */
export async function retryStory(tabId, sessionId) {
	const state = await load(tabId);
	if (state?.sessionId !== sessionId || state.story?.status !== "failed")
		return;
	const next = await update(tabId, sessionId, {
		story: { answerId: state.story.answerId, status: "preparing" },
	});
	if (next) await prepare(tabId, next);
}

/** Answer the reader's question from the Preview and the supplements. */
export async function askStory(tabId, sessionId, rawQuestion) {
	const question = String(rawQuestion ?? "")
		.trim()
		.slice(0, MAX_QUESTION_CHARS);
	const state = await load(tabId);
	const story = state?.story;
	if (
		!question ||
		state.sessionId !== sessionId ||
		story?.status !== "ready" ||
		story.revealed ||
		story.asking
	) {
		return;
	}
	const { answerId } = story;
	await updateStory(tabId, sessionId, answerId, {
		asking: question,
		askError: null,
	});
	const byId = new Map(
		state.answers.map((answer) => [answer.answerId, answer]),
	);
	try {
		const reply = await runStoryTask("ask", {
			questionId: state.questionId,
			situation: story.preview.situation.map((item) => item.text),
			decision: story.preview.decision,
			facts: story.preview.facts.map((item) => item.text),
			supplements: state.supplementIds.map((id) => ({
				author: byId.get(id)?.author ?? null,
				text: [...bodyText(byId.get(id))]
					.slice(0, MAX_SUPPLEMENT_CHARS)
					.join(""),
			})),
			history: story.qa
				.slice(-MAX_HISTORY)
				.map(({ question, answer }) => ({ question, answer })),
			question,
		});
		const current = (await load(tabId))?.story;
		await updateStory(tabId, sessionId, answerId, {
			asking: null,
			qa: [...(current?.qa ?? []), { question, ...reply }],
		});
	} catch (error) {
		await updateStory(tabId, sessionId, answerId, {
			asking: null,
			askError: { question, message: error.message },
		});
	}
}

/**
 * Record the reader's choice, or none if they skipped, and reveal. Then look
 * for 一问之差; failing that only means no card.
 * @param {{ option: number | null, other: string | null, reason: string | null } | null} rawChoice
 */
export async function revealStory(tabId, sessionId, rawChoice) {
	const state = await load(tabId);
	const story = state?.story;
	if (
		state?.sessionId !== sessionId ||
		story?.status !== "ready" ||
		story.revealed
	) {
		return;
	}
	const options = story.preview.options;
	const text = (value, max) =>
		typeof value === "string" && value.trim()
			? value.trim().slice(0, max)
			: null;
	const option =
		Number.isInteger(rawChoice?.option) &&
		rawChoice.option >= 0 &&
		rawChoice.option < options.length
			? rawChoice.option
			: null;
	const other = option === null ? text(rawChoice?.other, 40) : null;
	const choice =
		option !== null || other
			? { option, other, reason: text(rawChoice?.reason, MAX_REASON_CHARS) }
			: null;
	const { answerId } = story;
	const questions = story.qa.map((turn) => turn.question);
	const reason = choice?.reason ?? undefined;
	const hadInput = questions.length > 0 || Boolean(reason);
	await updateStory(tabId, sessionId, answerId, {
		choice,
		revealed: true,
		gap: { status: story.gaps.length > 0 ? "finding" : "done", card: null },
	});
	if (story.gaps.length === 0) return;

	let card = null;
	try {
		if (hadInput) {
			const statuses = await runStoryTask("gap", {
				questionId: state.questionId,
				candidates: story.gaps.map(({ factor, question }) => ({
					factor,
					question,
				})),
				questions,
				reason,
			});
			card = chooseGap(story.gaps, statuses);
		} else {
			// Nothing to compare against: offer one reviewed angle as an extension,
			// never as something the reader missed.
			card = story.gaps.find((g) => g.kind === "askable") ?? story.gaps[0];
		}
		await updateStory(tabId, sessionId, answerId, {
			gap: { status: "done", card, hadInput },
		});
	} catch {
		await updateStory(tabId, sessionId, answerId, {
			gap: { status: "done", card: null, hadInput },
		});
	}
}

/** 换一篇: the next primary by votes, from the answers already read. */
export async function nextPrimary(tabId) {
	const state = await load(tabId);
	if (state?.phase !== "done" || !state.answers) return;
	const judged = state.judged ? await judgeUntilFound(tabId, state) : state;
	if (judged) await pick(tabId, judged);
}

/** End the tab's session and take the mask off. */
export async function exitReading(tabId, sessionId) {
	const current = await load(tabId);
	if (!current || (sessionId && current.sessionId !== sessionId)) return;
	await chrome.storage.session.remove(keyOf(tabId));
	await sendToTab(tabId, {
		type: "reader-restore",
		sessionId: current.sessionId,
	});
}

/** Leaving the question ends its session and takes the mask off. */
export async function followTab(tabId, url) {
	const current = await load(tabId);
	if (current && parseQuestionId(url) !== current.questionId) {
		await exitReading(tabId, current.sessionId);
	}
}

export const forgetTab = (tabId) => chrome.storage.session.remove(keyOf(tabId));
