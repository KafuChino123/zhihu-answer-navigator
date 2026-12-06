import { API_BASE } from "./config.js";
import { cleanQuestionTitle, parseQuestionId } from "./question.js";

const questionEl = document.getElementById("question");
const analyzeButton = document.getElementById("analyze");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");

/** @type {{ kind: "none" } | { kind: "question", id: string, title?: string }} */
let current = { kind: "none" };
let requestSeq = 0;

async function readActiveQuestion() {
	const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
	const id = parseQuestionId(tab?.url);
	return id
		? { kind: "question", id, title: cleanQuestionTitle(tab.title) }
		: { kind: "none" };
}

async function refresh() {
	const next = await readActiveQuestion();
	if (next.kind !== current.kind || next.id !== current.id) {
		requestSeq++;
		resultEl.replaceChildren();
		setStatus();
		analyzeButton.disabled = false;
	}
	current = next;
	renderQuestion();
}

function renderQuestion() {
	if (current.kind === "none") {
		questionEl.replaceChildren(
			el(
				"p",
				{ className: "hint" },
				"请打开一个知乎问题页面，然后点击浏览器工具栏中的扩展图标。",
			),
		);
		analyzeButton.hidden = true;
		return;
	}
	questionEl.replaceChildren(
		el("p", { className: "label" }, "当前问题"),
		el("h2", {}, current.title ?? `问题 ${current.id}`),
	);
	analyzeButton.hidden = false;
}

async function analyze() {
	await refresh();
	if (current.kind !== "question") return;
	const question = current;
	const seq = ++requestSeq;

	analyzeButton.disabled = true;
	resultEl.replaceChildren();
	setStatus("正在读取回答摘要并归纳观点，通常需要 20–60 秒……");
	try {
		const result = await requestAnalysis(question);
		if (seq === requestSeq) {
			setStatus();
			renderResult(result);
		}
	} catch (error) {
		if (seq === requestSeq) setStatus(error.message, true);
	} finally {
		if (seq === requestSeq) analyzeButton.disabled = false;
	}
}

async function requestAnalysis({ id, title }) {
	let response;
	try {
		response = await fetch(`${API_BASE}/api/analyze`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ questionId: id, questionTitle: title }),
		});
	} catch {
		throw new Error(`无法连接分析服务（${API_BASE}），请确认后端已启动。`);
	}
	const body = await response.json().catch(() => null);
	if (!response.ok) {
		throw new Error(
			body?.error?.message ?? `分析服务返回错误（HTTP ${response.status}）。`,
		);
	}
	return body;
}

function renderResult({ provenance, analyzedCount, groups, answers }) {
	const indexById = new Map(answers.map((answer, i) => [answer.id, i + 1]));
	const answerById = new Map(answers.map((answer) => [answer.id, answer]));
	const assigned = new Set(groups.flatMap((group) => group.answerIds));
	const unassigned = answers.filter((answer) => !assigned.has(answer.id));

	const sourceLink = (id) =>
		el(
			"a",
			{
				className: "cite",
				href: answerById.get(id).url,
				target: "_blank",
				rel: "noopener",
				title: "查看原回答",
			},
			`#${indexById.get(id)}`,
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
					el(
						"a",
						{ href: answer.url, target: "_blank", rel: "noopener" },
						"查看原回答",
					),
				);
			}),
		);

	const groupSection = (title, count, ...body) =>
		el(
			"details",
			{ className: "group" },
			el(
				"summary",
				{},
				el("span", { className: "group-title" }, title),
				el("span", { className: "count" }, `${count} 条回答`),
			),
			...body,
		);

	resultEl.replaceChildren(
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
			"p",
			{ className: "meta" },
			`基于 ${analyzedCount} 条回答摘要 · ${groups.length} 个观点`,
		),
		...groups.map((group) =>
			groupSection(
				group.title,
				group.answerIds.length,
				el(
					"ul",
					{ className: "points" },
					...group.points.map((point) =>
						el(
							"li",
							{},
							el("span", {}, point.text),
							el(
								"span",
								{ className: "cites" },
								...point.sourceAnswerIds.map(sourceLink),
							),
						),
					),
				),
				answerList(group.answerIds),
			),
		),
		...(unassigned.length > 0
			? [
					groupSection(
						"未归入观点的回答",
						unassigned.length,
						answerList(unassigned.map((answer) => answer.id)),
					),
				]
			: []),
	);
}

function setStatus(message, isError = false) {
	statusEl.hidden = !message;
	statusEl.textContent = message ?? "";
	statusEl.classList.toggle("error", isError);
}

/** Create an element; children are always inserted as text, never HTML. */
function el(tag, props, ...children) {
	const node = Object.assign(document.createElement(tag), props);
	node.append(...children);
	return node;
}

analyzeButton.addEventListener("click", analyze);
chrome.tabs.onActivated.addListener(refresh);
chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
	if (tab.active && (change.url || change.title)) refresh();
});
refresh();
