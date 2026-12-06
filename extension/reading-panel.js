// Side panel part of 先别看原文. A group's button starts it: the extension reads
// the group's answers and the question's top answers, has the AI pick a
// firsthand decision story that belongs to the group's view, and plays it in
// a card over that answer on the page. The panel stays light: progress, the
// pick, the story's stage, and the materials folded away for checking.
import {
	answerIdFromUrl,
	CAPTURE_STATUS_LABELS,
	canSwitch,
} from "./core/capture.js";
import { el } from "./render.js";

/** The answer's ID on Zhihu, which the API record's id may not be. */
export const pageAnswerId = (answer) =>
	answerIdFromUrl(answer.url) ?? answer.id;

const answerUrl = (questionId, answerId) =>
	`https://www.zhihu.com/question/${questionId}/answer/${answerId}`;

/**
 * @param {{
 *   send: (message: object) => Promise<unknown>,
 *   openAnswer: (url: string) => void,
 * }} actions
 */
export function createReadingPanel({ send, openAnswer }) {
	const section = el("section", { className: "reading", hidden: true });
	let last = {};
	/** Set when the reader starts a read here; the section shows once it starts. */
	let scrollPending = false;

	function render(context = last) {
		last = context;
		const { tabId, questionId, state } = context;
		if (!state || state.questionId !== questionId) {
			section.hidden = true;
			section.replaceChildren();
			return;
		}
		section.hidden = false;
		section.replaceChildren(...stateView(state, tabId));
		if (scrollPending) {
			scrollPending = false;
			section.scrollIntoView({ block: "start", behavior: "smooth" });
		}
	}

	/** Start with a group of the shown analysis. */
	function start(entry, group, groupIndex) {
		const byId = new Map(entry.result.answers.map((a) => [a.id, a]));
		const answerIds = [
			...new Set(group.answerIds.map((id) => pageAnswerId(byId.get(id)))),
		];
		send({
			type: "reading-start",
			request: {
				tabId: last.tabId,
				questionId: entry.questionId,
				analyzedAt: entry.analyzedAt,
				groupIndex,
				groupTitle: group.title,
				groupPoints: group.points.map((point) => point.text),
				answerIds,
			},
		});
		scrollPending = true;
	}

	function stateView(state, tabId) {
		const exit = () => send({ type: "reading-exit", tabId });
		const restart = () =>
			send({
				type: "reading-start",
				request: {
					tabId,
					questionId: state.questionId,
					analyzedAt: state.analyzedAt,
					groupIndex: state.groupIndex,
					groupTitle: state.groupTitle,
					groupPoints: state.groupPoints,
					answerIds:
						state.groupAnswerIds ??
						state.answers.map((answer) => answer.answerId),
				},
			});
		const head = [
			el(
				"div",
				{ className: "reading-head" },
				el("h2", {}, "先别看原文"),
				el("span", { className: "reading-group" }, state.groupTitle),
			),
			progress(state),
		].filter(Boolean);
		if (state.phase === "reading") {
			return [
				...head,
				el(
					"p",
					{ className: "reading-progress" },
					`正在读取这一组的 ${state.total} 条回答和这个问题的高赞回答……`,
				),
				actions(button("取消", exit, "quiet")),
			];
		}
		if (state.phase === "judging") {
			return [
				...head,
				el(
					"p",
					{ className: "reading-progress" },
					`已读取 ${state.answers.length} 条回答，AI 正在从其中 ${state.judging} 条里挑一篇属于这组观点、写清楚了决定和后来结果的亲历……`,
				),
				actions(button("取消", exit, "quiet")),
			];
		}
		if (state.error) {
			return [
				...head,
				el("p", { className: "reading-hint error" }, state.error),
				actions(
					...(state.answers ? [button("重新读取", restart)] : []),
					button("关闭", exit),
				),
			];
		}
		const byId = new Map(
			state.answers.map((answer) => [answer.answerId, answer]),
		);
		const primary = byId.get(state.primaryId);
		const summary = el(
			"p",
			{ className: "meta" },
			groupSummary(state.answers, state.skipped),
		);
		if (!primary) {
			return [
				...head,
				el(
					"p",
					{ className: "reading-hint error" },
					state.shownPrimaryIds.length > 0
						? "这一组没有更多合适的主回答了。"
						: state.judged
							? "这一组和这个问题下赞同较高的完整回答里，没有找到属于这组观点、写清楚了一次决定和后来结果的亲历。可以换一个观点组试试。"
							: "这一组没有合适的主回答：需要一条完整、篇幅足够的回答。可以换一个观点组试试。",
				),
				...judgeNotice(state),
				summary,
				actions(button("关闭", exit)),
			];
		}
		const supplements = state.supplementIds.map((id) => byId.get(id));
		const more = canSwitch(state.answers, {
			exclude: state.shownPrimaryIds,
			judged: state.judged,
		});
		const link = (answer) =>
			el(
				"a",
				{
					href: answerUrl(state.questionId, answer.answerId),
					onclick: (event) => {
						event.preventDefault();
						openAnswer(answerUrl(state.questionId, answer.answerId));
					},
				},
				"查看原回答",
			);
		return [
			...head,
			el(
				"div",
				{ className: "reading-primary" },
				el("p", { className: "reading-who" }, answerFacts(primary)),
				...judgmentView(primary.judgment),
			),
			el(
				"p",
				{ className: `reading-stage ${state.story?.status ?? ""}` },
				storyStage(state),
			),
			...judgeNotice(state),
			actions(
				...(more
					? [button("换一篇", () => send({ type: "reading-next", tabId }))]
					: []),
				button("重新挑选", restart, "quiet"),
				button("退出", exit, "quiet"),
			),
			el(
				"details",
				{ className: "capture-text" },
				el("summary", {}, "材料详情（供核对，含后续，会剧透）"),
				el(
					"div",
					{ className: "reading-details" },
					el(
						"p",
						{ className: `capture-status ${primary.status}` },
						`主回答：${CAPTURE_STATUS_LABELS[primary.status]}`,
					),
					el(
						"h3",
						{ className: "reading-label" },
						`补充参考（${supplements.length} 条）`,
					),
					supplements.length > 0
						? el(
								"ol",
								{ className: "reading-supplements" },
								...supplements.map((answer) =>
									el(
										"li",
										{},
										el("span", {}, answerFacts(answer)),
										link(answer),
									),
								),
							)
						: el(
								"p",
								{ className: "reading-hint" },
								"没有其他属于这组观点的完整回答可作补充，只用主回答。",
							),
					summary,
					el(
						"h3",
						{ className: "reading-label" },
						`主回答正文（${primary.paragraphs.length} 段）`,
					),
					el(
						"ol",
						{},
						...primary.paragraphs.map((paragraph) =>
							el(
								"li",
								{ className: `capture-${paragraph.kind}` },
								paragraph.text,
							),
						),
					),
				),
			),
		];
	}

	return { section, render, start };
}

/** What the AI found in the primary; it never says what the author chose. */
function judgmentView(judgment) {
	if (!judgment) return [];
	return [
		...(judgment.decision
			? [
					el(
						"p",
						{ className: "reading-decision" },
						el("span", { className: "reading-tag" }, "当时的选择"),
						judgment.decision,
					),
				]
			: []),
		...(judgment.reason
			? [el("p", { className: "reading-hint" }, `AI 判断：${judgment.reason}`)]
			: []),
	];
}

/** Say so when the AI could not judge, so a vote-only pick is not mistaken for one. */
function judgeNotice(state) {
	if (state.judged) return [];
	return [
		el(
			"p",
			{ className: "reading-hint warning" },
			`AI 判断暂不可用（${state.judgeError ?? "原因未知"}），只在本组回答里按赞同和篇幅挑选，没有确认是否亲历、有无决策和后续。`,
		),
	];
}

/** Where the story stands; it plays on the page, over the answer. */
function storyStage(state) {
	const story = state.story;
	if (!state.primaryOnPage) {
		return "这条回答还没出现在页面上；它加载出来时会自动收起，在那里开始。";
	}
	switch (story?.status) {
		case "preparing":
			return "正在整理作者做决定之前的情况……";
		case "failed":
			return `没能整理这条回答：${story.error}。可以在页面上重试，或换一篇。`;
		case "ready":
			return story.revealed
				? "已揭晓。可以在页面上对照原文，或换一篇。"
				: "已在原回答的位置准备好：请在页面上提问、做出选择，再看后来怎样。";
		default:
			return "已在页面上收起这条回答。";
	}
}

function answerFacts(answer) {
	return [
		answer.author ?? "作者未知",
		answer.voteCount == null ? "赞同数未知" : `${answer.voteCount} 赞同`,
		`${answer.textLength} 字`,
		...(answer.imageCount > 0 ? [`${answer.imageCount} 张图片未读文字`] : []),
	].join(" · ");
}

/** How the answers fared, so a missing pick explains itself. */
function groupSummary(answers, skipped = []) {
	const counts = new Map();
	for (const { reason } of skipped) {
		counts.set(reason, (counts.get(reason) ?? 0) + 1);
	}
	const own = answers.filter((answer) => answer.inGroup !== false).length;
	const judged = answers.filter((answer) => answer.judgment).length;
	const parts = [
		`读取本组 ${own} 条、这个问题下其他高赞回答 ${answers.length - own} 条`,
		`AI 判断了 ${judged} 条`,
	];
	for (const [reason, n] of counts) parts.push(`${n} 条${reason}`);
	return `${parts.join("，")}。`;
}

const actions = (...buttons) =>
	el("div", { className: "reading-actions" }, ...buttons);

const button = (label, onclick, kind = "secondary") =>
	el("button", { type: "button", className: kind, onclick }, label);

const STAGES = ["读取回答", "AI 挑选", "整理情况", "页面上进行"];

/** Where 先别看原文 is, as four steps; the waiting ones are the first three. */
function progress(state) {
	const status = state.story?.status;
	const now =
		state.phase === "reading"
			? 0
			: state.phase === "judging"
				? 1
				: status === "preparing"
					? 2
					: status === "ready" || status === "failed"
						? 3
						: state.error || !state.primaryId
							? -1
							: 2;
	if (now < 0) return null;
	return el(
		"ol",
		{ className: "reading-steps", "aria-label": "进度" },
		...STAGES.map((label, i) =>
			el(
				"li",
				{
					className: i < now ? "done" : i === now ? "now" : "",
					"aria-current": i === now ? "step" : undefined,
				},
				label,
			),
		),
	);
}
