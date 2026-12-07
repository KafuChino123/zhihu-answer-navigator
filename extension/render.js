/** Layout vocabulary for each analysis type the backend returns. */
const TYPES = {
	knowledge: { label: "知识解答", unit: "个方面", heading: "分项解答" },
	recommendations: { label: "推荐清单", unit: "项推荐", heading: "推荐对象" },
	methods: { label: "方法建议", unit: "种方法", heading: "具体方法" },
	experiences: { label: "亲历体验", unit: "类体验", heading: "典型体验" },
	explanations: { label: "原因解释", unit: "种解释", heading: "主要解释" },
	evaluations: { label: "评价分析", unit: "个角度", heading: "评价角度" },
	stances: { label: "立场分歧", unit: "种立场", heading: "不同立场" },
};

const CERTAINTY_LABELS = {
	clear: "结论明确",
	leaning: "有倾向",
	depends: "视情况而定",
};

const MAX_INLINE_CITES = 3;

export const typeLabel = (type) => TYPES[type].label;

/**
 * Build the result view: the AI's judgment, one card per group, the answers
 * left out of the groups, and last the follow-up conversation if given.
 * With onRead, each group offers 先别看原文 and calls onRead(group, index).
 * @returns {Node[]}
 */
export function renderAnalysis(
	{
		provenance,
		analyzedCount,
		type,
		certainty,
		judgment,
		groups,
		unassignedReason,
		answers,
	},
	followUp,
	onRead,
) {
	const vocab = TYPES[type];
	const ranked = type === "recommendations";
	const indexById = new Map(answers.map((answer, i) => [answer.id, i + 1]));
	const answerById = new Map(answers.map((answer) => [answer.id, answer]));
	const assigned = new Set(groups.flatMap((group) => group.answerIds));
	const unassigned = answers.filter((answer) => !assigned.has(answer.id));

	const cites = (ids) => renderCitations(ids, answers);
	const prose = (className, sentences) =>
		el(
			"p",
			{ className },
			...sentences.flatMap(({ text, sourceAnswerIds }) => [
				text,
				cites(sourceAnswerIds),
			]),
		);

	const answerList = (ids) =>
		el(
			"ol",
			{ className: "answers" },
			...ids.map((id) => {
				const answer = answerById.get(id);
				return el(
					"li",
					{},
					el("span", { className: "index" }, `#${indexById.get(id)}`),
					el("p", { className: "excerpt" }, answer.excerpt),
					answerLink(answer, "查看原回答"),
				);
			}),
		);

	const groupCard = (group, i) => {
		const n = group.answerIds.length;
		return el(
			"article",
			{ className: "group" },
			el(
				"header",
				{},
				...(ranked ? [el("span", { className: "rank" }, String(i + 1))] : []),
				el("h3", {}, group.title),
				el(
					"span",
					{ className: "count" },
					`${n} 条回答${ranked ? "推荐" : ""}`,
				),
			),
			shareBar(n / analyzedCount),
			prose("points", group.points),
			// One row: the answers fold out under it, 先别看原文 sits at its end.
			el(
				"footer",
				{ className: "group-footer" },
				el(
					"details",
					{},
					el("summary", {}, `查看这 ${n} 条回答`),
					answerList(group.answerIds),
				),
				...(onRead
					? [
							el(
								"button",
								{
									type: "button",
									className: "read-start",
									title:
										"从这一组挑一条高赞的完整回答，先遮住原文，试着站在作者当时的处境里想一想",
									onclick: () => onRead(group, i),
								},
								"先别看原文",
							),
						]
					: []),
			),
		);
	};

	return [
		...(provenance === "fixture"
			? [
					el(
						"p",
						{ className: "fixture" },
						"示例数据：以下内容是本地测试样例，不是真实的知乎回答，链接不可用。",
					),
				]
			: []),
		el(
			"section",
			{ className: "overview" },
			el(
				"div",
				{ className: "overview-head" },
				el("img", {
					className: "ai-mark",
					src: "icons/icon-48.png",
					alt: "",
				}),
				el("h2", {}, "AI 综合判断"),
				el(
					"span",
					{ className: `certainty ${certainty}` },
					CERTAINTY_LABELS[certainty],
				),
			),
			prose("judgment", judgment),
			el(
				"p",
				{ className: "meta" },
				`${vocab.label} · 基于 ${analyzedCount} 条回答摘要 · ${groups.length} ${vocab.unit}`,
			),
		),
		el("h2", { className: "section-title" }, vocab.heading),
		...groups.map(groupCard),
		...(unassigned.length > 0
			? [
					el(
						"details",
						{ className: "unassigned" },
						el("summary", {}, `未归入的回答（${unassigned.length}）`),
						el(
							"p",
							{ className: "unassigned-reason" },
							unassignedReason ||
								"这些回答内容含糊、难以判断，或与问题关系不大，因此没有归入上面的分组。",
						),
						answerList(unassigned.map((answer) => answer.id)),
					),
				]
			: []),
		...(followUp ? [followUp] : []),
	];
}

export function answerLink(answer, label, className = "") {
	return el(
		"a",
		{
			className,
			href: answer.url,
			target: "_blank",
			rel: "noopener",
			title: "查看原回答",
		},
		label,
	);
}

export function renderCitations(ids, answers) {
	if (ids.length === 0) return el("span");
	return citationRun(
		ids.map((id) => {
			const index = answers.findIndex((answer) => answer.id === id);
			const answer = answers[index];
			const link = answerLink(answer, String(index + 1), "cite");
			link.ariaLabel = `查看原回答 ${index + 1}`;
			link.title = answer.excerpt.slice(0, 120);
			return link;
		}),
		{ className: "cites" },
	);
}

/** Answer numbers from a replaced analysis: kept for reading, opening nothing. */
export function renderStaleCitations(numbers) {
	return citationRun(numbers.map(String), {
		className: "cites is-stale",
		title: "重新分析之前的回答编号，不再链接到回答",
	});
}

/** A run of citations, cut to the first few with a count of the rest. */
function citationRun(items, props) {
	const shown = items.slice(0, MAX_INLINE_CITES);
	const rest = items.length - shown.length;
	return el(
		"sup",
		props,
		...shown.flatMap((item, index) => (index === 0 ? [item] : [",", item])),
		...(rest > 0
			? [el("span", { title: `另有 ${rest} 条回答` }, ` +${rest}`)]
			: []),
	);
}

function shareBar(fraction) {
	const fill = el("span");
	fill.style.width = `${Math.round(fraction * 100)}%`;
	return el("span", { className: "share", title: "占分析回答的比例" }, fill);
}

/** Create an element; children are always inserted as text, never HTML. */
export function el(tag, props = {}, ...children) {
	const node = Object.assign(document.createElement(tag), props);
	node.append(...children);
	return node;
}
