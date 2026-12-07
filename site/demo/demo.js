// 在线体验: the side panel on the demo question, without the extension.
// The analysis shown first is a saved real result (demo/snapshot.json), so the
// page opens instantly and costs nothing. A follow-up asks the hosted backend
// on this same domain: it first gets the backend's current analysis of the
// question (cached there for an hour), swaps it in if it is newer than the
// saved one, then streams the reply, with 联网补充 when the switch is on.
{
	const QUESTION_ID = "386853553";
	const QUESTION_TITLE = "年轻人还有必要买房吗？";
	const HISTORY = 6;
	const TYPES = {
		knowledge: ["知识解答", "个方面", "分项解答"],
		recommendations: ["推荐清单", "项推荐", "推荐对象"],
		methods: ["方法建议", "种方法", "具体方法"],
		experiences: ["亲历体验", "类体验", "典型体验"],
		explanations: ["原因解释", "种解释", "主要解释"],
		evaluations: ["评价分析", "个角度", "评价角度"],
		stances: ["立场分歧", "种立场", "不同立场"],
	};
	const CERTAINTY = {
		clear: "结论明确",
		leaning: "有倾向",
		depends: "视情况而定",
	};
	const MARKER = /\[(\d{1,3}(?:\s*[,，、]\s*\d{1,3})*)\]/g;

	const root = document.getElementById("try");
	if (!root) throw new Error("no #try");
	const $ = (sel) => root.querySelector(sel);
	const panel = $(".d-body");
	const pane = $(".d-ans");
	const form = $(".d-composer");
	const input = form.querySelector("input");
	const sendBtn = form.querySelector(".d-send");
	const webBtn = form.querySelector(".d-web");
	const chip = form.querySelector(".d-chip");
	const hints = $(".d-hints");

	const el = (tag, props = {}, ...kids) => {
		const node = Object.assign(document.createElement(tag), props);
		for (const kid of kids.flat()) {
			if (kid != null && kid !== false) node.append(kid);
		}
		return node;
	};

	let analysis = null; // what the panel shows
	let live = false; // whether it is the backend's current analysis
	let turns = []; // follow-ups answered against `analysis`
	const nodes = []; // every turn shown, kept across a newer analysis
	let quoted = null; // answer attached to the next follow-up
	let web = true;
	let busy = false;

	const numberOf = (id) => analysis.answers.findIndex((a) => a.id === id) + 1;

	function cites(numbers, onClick = showAnswer) {
		return el(
			"span",
			{ className: "d-cites" },
			numbers.map((n) =>
				el("button", {
					type: "button",
					className: "d-cite",
					textContent: n,
					title: `查看回答 ${n}`,
					onclick: () => onClick(n),
				}),
			),
		);
	}

	function sourced(text, ids) {
		const numbers = ids.map(numberOf).filter((n) => n > 0);
		return el("p", {}, text, numbers.length ? cites(numbers) : null);
	}

	/** Reply text with [n] markers turned into answer links. */
	function replyParagraphs(text) {
		const count = analysis.answers.length;
		return text
			.split(/\n\s*\n/)
			.map((p) => p.trim())
			.filter(Boolean)
			.map((paragraph) => {
				const p = el("p");
				let end = 0;
				for (const match of paragraph.matchAll(MARKER)) {
					const numbers = match[1].split(/[,，、]/).map(Number);
					if (!numbers.every((n) => n >= 1 && n <= count)) continue;
					p.append(
						paragraph.slice(end, match.index),
						cites([...new Set(numbers)]),
					);
					end = match.index + match[0].length;
				}
				p.append(paragraph.slice(end));
				return p;
			});
	}

	/** A web supplement with 网n marks after the text each page supports. */
	function webParagraphs(text, citations) {
		const pages = [];
		const runs = new Map();
		for (const c of [...citations].sort(
			(a, b) => a.end - b.end || a.start - b.start,
		)) {
			let end = c.end;
			while (end > c.start && /\s/.test(text[end - 1])) end--;
			let index = pages.findIndex((page) => page.url === c.url);
			if (index < 0) index = pages.push(c) - 1;
			const run = runs.get(end) ?? new Set();
			run.add(index + 1);
			runs.set(end, run);
		}
		const box = el("div");
		let p = el("p");
		const add = (str) => {
			str.split(/\n\s*\n/).forEach((piece, i) => {
				if (i > 0) {
					if (p.textContent.trim()) box.append(p);
					p = el("p");
				}
				p.append(i > 0 ? piece.trimStart() : piece);
			});
		};
		let at = 0;
		for (const [end, run] of [...runs].sort(([a], [b]) => a - b)) {
			add(text.slice(at, end));
			for (const n of [...run].sort((a, b) => a - b)) {
				const page = pages[n - 1];
				p.append(
					el("a", {
						className: "d-webcite",
						href: page.url,
						target: "_blank",
						rel: "noopener",
						textContent: `网${n}`,
						title: page.title,
					}),
				);
			}
			at = end;
		}
		add(text.slice(at));
		if (p.textContent.trim()) box.append(p);
		const list = el(
			"details",
			{ className: "d-pages" },
			el("summary", {}, `参考网页（${pages.length}）`),
			el(
				"ol",
				{},
				pages.map((page, i) =>
					el(
						"li",
						{},
						el(
							"a",
							{ href: page.url, target: "_blank", rel: "noopener" },
							`网${i + 1} · ${page.title || page.url}`,
						),
						page.site ? el("small", {}, ` ${page.site}`) : null,
					),
				),
			),
		);
		return [box, pages.length ? list : null];
	}

	function showAnswer(n) {
		const answer = analysis.answers[n - 1];
		if (!answer) return;
		pane.replaceChildren(
			el("button", {
				type: "button",
				className: "d-close",
				ariaLabel: "关闭",
				textContent: "×",
				onclick: () => pane.classList.remove("open"),
			}),
			el("span", { className: "d-ans-n" }, `回答 ${n}`),
			el("p", { className: "d-excerpt" }, answer.excerpt),
			el(
				"small",
				{ className: "d-note" },
				"这是知乎开放平台给出的回答摘要，山竹就是读这些摘要来分组的。",
			),
			el(
				"div",
				{ className: "d-ans-acts" },
				el(
					"a",
					{
						className: "btn ghost sm",
						href: answer.url,
						target: "_blank",
						rel: "noopener",
					},
					"去知乎读全文 ↗",
				),
				el(
					"button",
					{
						type: "button",
						className: "btn ghost sm",
						onclick: () => quote(answer),
					},
					"引用这条回答追问",
				),
			),
		);
		pane.classList.remove("flash");
		void pane.offsetWidth;
		pane.classList.add("flash", "open");
	}

	function quote(answer) {
		quoted = answer;
		chip.hidden = false;
		chip.textContent = `引用回答 ${numberOf(answer.id)} ×`;
		chip.title = "点击取消引用";
		pane.classList.remove("open");
		input.focus();
	}
	chip.addEventListener("click", () => {
		quoted = null;
		chip.hidden = true;
	});

	function render() {
		const a = analysis;
		const [label, unit, heading] = TYPES[a.type] ?? TYPES.stances;
		const date = new Date(a.analyzedAt).toLocaleString("zh-CN", {
			month: "numeric",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});
		const assigned = new Set(a.groups.flatMap((g) => g.answerIds));
		const unassigned = a.answers.filter((x) => !assigned.has(x.id));
		panel.replaceChildren(
			...[
				el(
					"section",
					{ className: "d-judge" },
					el(
						"div",
						{ className: "d-jh" },
						el("img", { src: "shanzhu.png", alt: "" }),
						"AI 综合判断",
						el("span", { className: "d-tag" }, CERTAINTY[a.certainty] ?? ""),
					),
					a.judgment.map((p) => sourced(p.text, p.sourceAnswerIds)),
					el(
						"small",
						{ className: "d-meta" },
						`${label} · 基于 ${a.analyzedCount} 条回答摘要 · ${a.groups.length} ${unit} · ${live ? "刚刚由线上服务分析" : `${date} 的真实分析结果`}`,
					),
				),
				el("section", { className: "d-chat", hidden: true }),
				el("h3", { className: "d-gtitle" }, heading),
				a.groups.map((g, i) => {
					const n = g.answerIds.length;
					const share = Math.round((n / a.analyzedCount) * 100);
					return el(
						"details",
						{ className: "d-grp", open: i === 0 },
						el(
							"summary",
							{},
							el("b", {}, g.title),
							el(
								"span",
								{ className: "meter" },
								el(
									"span",
									{},
									el("i", { style: `width:${Math.min(100, share * 2)}%` }),
								),
								`${n} 条 · ${share}%`,
							),
						),
						el(
							"ul",
							{},
							g.points.map((p) =>
								el("li", {}, sourced(p.text, p.sourceAnswerIds)),
							),
						),
						el(
							"div",
							{ className: "d-acts" },
							el(
								"details",
								{ className: "d-list" },
								el("summary", {}, `查看这 ${n} 条回答`),
								el(
									"ol",
									{},
									g.answerIds.map((id) => {
										const num = numberOf(id);
										const x = a.answers[num - 1];
										return x
											? el(
													"li",
													{},
													el(
														"button",
														{ type: "button", onclick: () => showAnswer(num) },
														el("b", {}, `${num}`),
														x.excerpt.slice(0, 46),
														"…",
													),
												)
											: null;
									}),
								),
							),
							el(
								"a",
								{
									className: "d-read",
									href: "#story",
									title: "这个功能要用你登录的知乎读全文，需要安装插件",
								},
								"先别看原文 · 需安装插件",
							),
						),
					);
				}),
				unassigned.length
					? el(
							"details",
							{ className: "d-un" },
							el("summary", {}, `未归入的回答（${unassigned.length}）`),
							el(
								"p",
								{},
								a.unassignedReason ||
									"这些回答内容含糊、难以判断，或与问题关系不大，因此没有归入上面的分组。",
							),
						)
					: null,
			]
				.flat()
				.filter(Boolean),
		);
		// Old turns referred to the old numbering; keep them for reading only.
		if (nodes.length) chatBox().append(...nodes);
	}

	function chatBox() {
		const chat = panel.querySelector(".d-chat");
		if (chat.hidden) {
			chat.hidden = false;
			chat.prepend(el("h3", { className: "d-gtitle" }, "追问"));
		}
		return chat;
	}

	async function liveAnalysis() {
		const res = await fetch("/api/analyze", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				questionId: QUESTION_ID,
				questionTitle: QUESTION_TITLE,
			}),
		});
		const body = await res.json().catch(() => null);
		if (!res.ok)
			throw new Error(
				body?.error?.message || `分析服务暂时不可用（${res.status}）`,
			);
		return body;
	}

	async function* lines(res) {
		const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
		let buf = "";
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			buf += value;
			const parts = buf.split("\n");
			buf = parts.pop();
			for (const line of parts) {
				if (line.trim()) yield JSON.parse(line);
			}
		}
		if (buf.trim()) yield JSON.parse(buf);
	}

	async function ask(question) {
		if (busy || !question.trim()) return;
		busy = true;
		sendBtn.disabled = true;
		hints.hidden = true;
		const answer = quoted;
		quoted = null;
		chip.hidden = true;
		input.value = "";

		const chat = chatBox();
		const node = el("div", { className: "d-turn" });
		const status = el("small", { className: "d-status" }, "正在准备……");
		const replyBox = el("div", { className: "d-reply" }, status);
		node.append(
			el(
				"div",
				{ className: "q" },
				answer
					? el(
							"span",
							{ className: "d-qref" },
							`引用回答 ${numberOf(answer.id)}`,
						)
					: null,
				question,
			),
			replyBox,
		);
		chat.append(node);
		nodes.push(node);
		node.scrollIntoView({ block: "nearest", behavior: "smooth" });

		let text = "";
		let webText;
		try {
			if (!live) {
				const fresh = await liveAnalysis();
				if (fresh.analyzedAt !== analysis.analyzedAt) {
					analysis = fresh;
					turns = [];
				}
				live = true;
				render();
				node.scrollIntoView({ block: "nearest" });
			}
			status.textContent = "正在回复……";
			const res = await fetch("/api/follow-up", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					questionId: QUESTION_ID,
					analyzedAt: analysis.analyzedAt,
					question,
					...(answer && { answerId: answer.id }),
					webSearch: web,
					turns: turns.slice(-HISTORY).map((t) => t.data),
				}),
			});
			if (!res.ok) {
				const body = await res.json().catch(() => null);
				if (body?.error?.code === "analysis_expired") live = false;
				throw new Error(body?.error?.message || `追问失败（${res.status}）`);
			}
			const textBox = el("div");
			replyBox.prepend(textBox);
			for await (const event of lines(res)) {
				if (event.type === "delta") {
					text += event.text;
					textBox.replaceChildren(...replyParagraphs(text));
				} else if (event.type === "search") {
					status.textContent = event.queries?.length
						? `正在联网搜索：${event.queries.join("；")}`
						: "正在联网搜索……";
				} else if (event.type === "web_writing") {
					status.textContent = "正在整理联网补充……";
				} else if (event.type === "web_done") {
					webText = event.text;
					replyBox.insertBefore(
						el(
							"div",
							{ className: "d-webbox" },
							el("b", {}, "联网补充"),
							el("small", {}, "来自网页搜索，不是知乎回答"),
							webParagraphs(event.text, event.citations),
						),
						status,
					);
				} else if (event.type === "web_failed") {
					replyBox.insertBefore(
						el("small", { className: "d-note" }, event.message),
						status,
					);
				} else if (event.type === "error") {
					throw new Error(event.message);
				}
			}
			status.remove();
			if (text.trim() || webText) {
				turns.push({
					node,
					data: {
						question,
						...(answer && { answerId: answer.id }),
						reply: {
							text: text.trim(),
							...(webText !== undefined && { web: { text: webText } }),
						},
					},
				});
			}
		} catch (error) {
			status.textContent = error.message || "出错了，请稍后再试。";
			status.classList.add("err");
		} finally {
			busy = false;
			sendBtn.disabled = false;
		}
	}

	form.addEventListener("submit", (e) => {
		e.preventDefault();
		ask(input.value);
	});
	webBtn.addEventListener("click", () => {
		web = !web;
		webBtn.setAttribute("aria-pressed", String(web));
		webBtn.title = web
			? "知乎回答答不了的事实问题，会联网补充并标出网页来源。点击关闭"
			: "不联网搜索。点击开启";
	});
	for (const hint of hints.querySelectorAll("button")) {
		hint.addEventListener("click", () => ask(hint.textContent));
	}

	// Start: the saved analysis appears after a short "analyzing" beat, as in the panel.
	$(".d-start").addEventListener("click", async (e) => {
		const btn = e.currentTarget;
		btn.disabled = true;
		btn.textContent = "分析中……";
		panel.querySelector(".d-progress").hidden = false;
		try {
			const [res] = await Promise.all([
				fetch("demo/snapshot.json"),
				new Promise((r) => setTimeout(r, 900)),
			]);
			analysis = await res.json();
			render();
			form.hidden = false;
			hints.hidden = false;
			root.classList.add("ready");
		} catch {
			btn.disabled = false;
			btn.textContent = "分析这个问题";
			panel.querySelector(".d-progress").textContent =
				"示例数据没能加载，请刷新页面再试。";
		}
	});
}
