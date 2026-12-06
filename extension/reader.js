// Content script on www.zhihu.com for 先别看原文. It fetches answers from the
// API Zhihu's own pages use, from this page with the reader's own login, so
// no credential leaves the browser and an answer need not be loaded on the
// page. It also collapses the chosen answer and places the story card
// (story-card.js) over it.
//
// The card is a separate element positioned from outside, so Zhihu
// re-rendering the answer cannot drop it.
//
// Content scripts share one global scope, so everything stays in this block.
{
	const API_FIELDS =
		"content,voteup_count,is_paid,paid_info,content_need_truncated";
	const CONCURRENCY = 3;
	const QUESTION_PAGE = 20;

	/**
	 * The answer being played, if any: its card, the page rules collapsing it,
	 * and the story view the background last sent.
	 * @type {object | null}
	 */
	let active = null;

	// Fetching.

	/**
	 * One answer's body and facts, as extension/core/capture.js RawAnswer.
	 * @param {string} answerId
	 */
	async function fetchAnswer(answerId) {
		let response;
		try {
			response = await fetch(
				`/api/v4/answers/${encodeURIComponent(answerId)}?include=${API_FIELDS}`,
				{ credentials: "include" },
			);
		} catch (error) {
			return { answerId, error: `网络错误：${error.message}` };
		}
		const data = await response.json().catch(() => null);
		if (!response.ok || !data) {
			return {
				answerId,
				httpStatus: response.status,
				error: data?.error?.message || `知乎返回错误（${response.status}）`,
			};
		}
		return rawFrom(data, answerId, response.status);
	}

	/** An answer as the API gives it, as a RawAnswer. */
	function rawFrom(data, answerId, httpStatus) {
		const body = new DOMParser().parseFromString(
			String(data.content ?? ""),
			"text/html",
		).body;
		const { paragraphs, imageCount } = extract(body);
		const paidInfo = data.paid_info;
		return {
			answerId,
			httpStatus,
			returnedId: data.id == null ? null : String(data.id),
			author: data.author?.name || null,
			voteCount: Number.isFinite(data.voteup_count) ? data.voteup_count : null,
			paragraphs,
			imageCount,
			truncated: data.content_need_truncated === true,
			paid:
				data.is_paid === true ||
				(paidInfo != null &&
					typeof paidInfo === "object" &&
					Object.keys(paidInfo).length > 0),
		};
	}

	/**
	 * The question's top answers in Zhihu's default order, with their bodies:
	 * 20 a call, as the question page loads them. Stops early at the end or on
	 * an error; what was read so far is kept.
	 * @param {string} questionId
	 * @param {number} pages
	 */
	async function fetchQuestionAnswers(questionId, pages) {
		const include = `data[*].${API_FIELDS},author.name`;
		let url = `/api/v4/questions/${encodeURIComponent(questionId)}/answers?include=${encodeURIComponent(include)}&limit=${QUESTION_PAGE}&offset=0&sort_by=default&platform=desktop`;
		const answers = [];
		for (let page = 0; page < pages && url; page++) {
			let data;
			try {
				const response = await fetch(url, { credentials: "include" });
				if (!response.ok) break;
				data = await response.json();
			} catch {
				break;
			}
			for (const item of data?.data ?? []) {
				if (item?.id == null || item.type !== "answer") continue;
				answers.push(rawFrom(item, String(item.id), 200));
			}
			const next = data?.paging?.is_end ? null : data?.paging?.next;
			// Follow the page's own next link, but only on this site.
			url = next ? new URL(next, location.origin) : null;
			if (url && url.origin !== location.origin) url = null;
		}
		return answers;
	}

	/** Fetch a few at a time, keeping the given order. */
	async function fetchAnswers(answerIds) {
		const results = new Array(answerIds.length);
		let next = 0;
		const worker = async () => {
			while (next < answerIds.length) {
				const index = next++;
				results[index] = await fetchAnswer(answerIds[index]);
			}
		};
		await Promise.all(Array.from({ length: CONCURRENCY }, worker));
		return results;
	}

	// Extraction from the answer's HTML.

	const clean = (text) =>
		text
			.replace(/​/g, "")
			.replace(/[ \t ]+/g, " ")
			.replace(/\s*\n\s*/g, "\n")
			.trim();

	const textOf = (element) => clean(element.textContent);

	const imageMarker = (figure) => {
		const caption =
			figure.querySelector("figcaption")?.textContent.trim() ||
			figure.querySelector("img")?.getAttribute("alt")?.trim() ||
			"";
		return caption ? `[图片：${caption}]` : "[图片]";
	};

	/**
	 * The answer body as ordered blocks. Paragraph IDs are Zhihu's own data-pid
	 * where present, the same IDs the page uses, so later steps can link back to
	 * the exact paragraph.
	 */
	function extract(body) {
		// The parsed document is never rendered: keep line breaks by hand, and
		// drop image fallbacks, whose markup would otherwise read as text.
		for (const node of body.querySelectorAll("noscript, script, style")) {
			node.remove();
		}
		for (const br of body.querySelectorAll("br")) br.replaceWith("\n");

		const paragraphs = [];
		let imageCount = 0;
		const push = (element, kind, text) => {
			if (!text) return;
			paragraphs.push({
				id: element.dataset?.pid || `b${paragraphs.length + 1}`,
				kind,
				text,
			});
		};
		const visit = (element) => {
			const tag = element.tagName.toLowerCase();
			if (tag === "figure" || tag === "img") {
				imageCount += 1;
				push(element, "image", imageMarker(element));
				return;
			}
			if (element.matches(".RichText-video, .video-box")) {
				push(element, "video", "[视频]");
				return;
			}
			if (tag === "ul" || tag === "ol") {
				for (const item of element.querySelectorAll(":scope > li")) {
					push(item, "list-item", textOf(item));
				}
				return;
			}
			if (tag === "table") {
				for (const row of element.querySelectorAll("tr")) {
					const cells = [...row.querySelectorAll("th, td")].map(textOf);
					push(row, "table-row", cells.join(" | "));
				}
				return;
			}
			if (tag === "hr") return;
			if (/^h[1-6]$/.test(tag)) {
				push(element, "heading", textOf(element));
				return;
			}
			if (tag === "blockquote") {
				push(element, "quote", textOf(element));
				return;
			}
			// A plain wrapper holding blocks: read its blocks in order.
			if (
				tag === "div" &&
				element.querySelector(":scope > p, :scope > figure, :scope > ul")
			) {
				for (const child of element.children) visit(child);
				return;
			}
			const images = element.querySelectorAll("img").length;
			imageCount += images;
			const text = textOf(element);
			push(element, tag === "pre" ? "code" : "paragraph", text);
			if (!text && images > 0) push(element, "image", "[图片]");
		};
		for (const child of body.children) visit(child);
		// Text sitting directly in the body, as short answers sometimes have.
		if (paragraphs.length === 0 && clean(body.textContent)) {
			paragraphs.push({ id: "b1", kind: "paragraph", text: textOf(body) });
		}
		return { paragraphs, imageCount };
	}

	// The card over the answer. The answer's body collapses to a window the
	// card fills, whatever the answer's length: a long answer must not leave a
	// long blank to scroll past. The window starts at a fixed height and grows
	// only with the card's own content (story-card.js). After the reveal the
	// reader can open the original: the answer then makes room for the card at
	// its top and continues below it.

	/** The window's starting height. */
	const WINDOW_HEIGHT = 176;
	/** Room for Zhihu's fixed header above an answer scrolled into view. */
	const SCROLL_MARGIN = 72;
	const HIGHLIGHT_MS = 2500;

	function findCard(answerId) {
		return [
			...document.querySelectorAll(
				`.AnswerItem[name="${CSS.escape(answerId)}"]`,
			),
		].find((card) => card.querySelector(".RichContent"));
	}

	/**
	 * Page rules for the answer. A style rule, unlike a change to Zhihu's own
	 * elements, survives Zhihu re-rendering the answer.
	 */
	function answerRules(answerId, height, open, highlight, barShift = 0) {
		const card = `.AnswerItem[name="${CSS.escape(answerId)}"]`;
		const body = open
			? `padding-top: ${height + 16}px !important; max-height: none !important;`
			: `height: ${height}px !important; max-height: none !important; overflow: hidden !important;`;
		return `
${card} .RichContent-inner { ${body} }
${card} .RichContent-cover,
${card} .ContentItem-expandButton,
${card} .ContentItem-more { display: none !important; }
${barShift > 0 ? `${card} .ContentItem-actions { margin-top: ${barShift}px !important; }` : ""}
${
	highlight
		? `${card} [data-pid="${CSS.escape(highlight)}"] {
	background: #fff3c4 !important; border-radius: 4px; transition: background 0.6s;
}`
		: ""
}`;
	}

	function createMask() {
		const host = document.createElement("div");
		// A white base under the card: its rounded corners would otherwise let
		// the collapsed answer show through.
		// z-index 1: above the answer (the host comes last in the page), below
		// Zhihu's pinned 赞同 bars (2), header and popups.
		host.style.cssText =
			"position:absolute;z-index:1;left:0;top:0;width:0;height:0;display:none;background:#fff;";
		const shadow = host.attachShadow({ mode: "open" });
		const send = (message) => {
			// The extension may have been reloaded since; nothing to tell then.
			if (active && chrome.runtime?.id) {
				chrome.runtime.sendMessage({ ...message, sessionId: active.sessionId });
			}
		};
		const card = globalThis.zanStoryCard.create({
			ask: (question) => send({ type: "story-ask", question }),
			reveal: (choice) => send({ type: "story-reveal", choice }),
			retry: () => send({ type: "story-retry" }),
			next: () => send({ type: "reading-next" }),
			exit: () => {
				send({ type: "reading-exit" });
				restore();
			},
			source: (pid) => openOriginal(pid),
			toggleOriginal: () => (active?.open ? closeOriginal() : openOriginal()),
		});
		const style = document.createElement("style");
		style.textContent = card.css;
		shadow.append(style, card.root);
		return { host, card };
	}

	/** Keep the answer's rules and the card's place in step with the page. */
	function placeMask() {
		if (!active) return;
		const { host, card, rules } = active;
		// Grow with the card's own content, never with the answer.
		const content = card.root.firstElementChild;
		// The card re-renders into a new element: watch whichever is current.
		if (active.resize && content && content !== active.watched) {
			if (active.watched) active.resize.unobserve(active.watched);
			active.resize.observe(content);
			active.watched = content;
		}
		const needed = Math.ceil(content?.offsetHeight ?? 0) + 2;
		const height = Math.max(WINDOW_HEIGHT, needed);
		const apply = () => {
			const text = answerRules(
				active.answerId,
				height,
				active.open,
				active.highlight,
				active.barShift,
			);
			if (text !== rules.textContent) rules.textContent = text;
		};
		apply();
		active.height = height;
		const answer = findCard(active.answerId);
		const inner = answer?.querySelector(".RichContent-inner");
		if (!inner) {
			host.style.display = "none";
			return;
		}
		const rect = inner.getBoundingClientRect();
		Object.assign(host.style, {
			display: "block",
			left: `${rect.left + window.scrollX}px`,
			top: `${rect.top + window.scrollY}px`,
			width: `${rect.width}px`,
			height: `${height}px`,
		});
		// The answer's 赞同/评论 bar must stay clear of the card. Zhihu's own
		// layout can clip the answer shorter than the window asked for; then
		// push the bar down by what the card overhangs. A bar Zhihu pins to the
		// screen is left alone.
		const bar = answer.querySelector(".ContentItem-actions");
		if (bar && getComputedStyle(bar).position !== "fixed") {
			const natural = bar.getBoundingClientRect().top - (active.barShift ?? 0);
			const shift = Math.max(0, Math.ceil(rect.top + height + 12 - natural));
			if (shift !== active.barShift) {
				active.barShift = shift;
				apply();
			}
		}
		if (active.scrollPending) {
			// Once, after collapsing, so the position is final: show the answer
			// from its author line, below Zhihu's fixed header.
			active.scrollPending = false;
			scrollToElement(findCard(active.answerId));
		}
	}

	function scrollToElement(element, extra = 0) {
		if (!element) return;
		window.scrollTo({
			top:
				element.getBoundingClientRect().top +
				window.scrollY -
				SCROLL_MARGIN -
				extra,
			behavior: "smooth",
		});
	}

	/** After the reveal: show the original below the card, at a paragraph if given. */
	function openOriginal(pid) {
		if (!active?.view?.revealed) return;
		active.open = true;
		active.highlight = pid ?? null;
		active.card.render(active.view, true);
		placeMask();
		if (pid) {
			const card = findCard(active.answerId);
			const target = card?.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
			scrollToElement(target ?? card, 16);
			const session = active;
			setTimeout(() => {
				if (active === session && session.highlight === pid) {
					session.highlight = null;
					placeMask();
				}
			}, HIGHLIGHT_MS);
		}
	}

	function closeOriginal() {
		if (!active) return;
		active.open = false;
		active.highlight = null;
		active.card.render(active.view, false);
		placeMask();
		scrollToElement(findCard(active.answerId));
	}

	/**
	 * @param {{ scroll?: boolean, view?: object | null }} [options]
	 *   scroll: bring the answer into view, now or when it loads;
	 *   view: the story so far, after a reload
	 */
	function mask(sessionId, answerId, { scroll = false, view = null } = {}) {
		restore();
		const { host, card } = createMask();
		const rules = document.createElement("style");
		document.head.append(rules);
		document.body.append(host);
		active = {
			sessionId,
			answerId,
			host,
			card,
			rules,
			view,
			open: false,
			highlight: null,
			height: 0,
			barShift: 0,
			timer: 0,
			resize: null,
			watched: null,
			scrollPending: scroll,
		};
		card.render(view, false);
		// Follow the card's size at once, so a growing card never overhangs the
		// window; the timer follows the page moving under it.
		active.resize = new ResizeObserver(() => placeMask());
		placeMask();
		active.timer = setInterval(placeMask, 250);
		return Boolean(findCard(answerId));
	}

	function showStory(sessionId, view) {
		if (!active || active.sessionId !== sessionId) return;
		if (view?.answerId && view.answerId !== active.answerId) return;
		active.view = view;
		if (!view?.revealed) active.open = false;
		active.card.render(view, active.open);
		placeMask();
	}

	function restore(sessionId) {
		if (!active || (sessionId && sessionId !== active.sessionId)) return;
		clearInterval(active.timer);
		active.resize?.disconnect();
		active.host.remove();
		active.rules.remove();
		active = null;
	}

	chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
		if (message.type === "reader-fetch") {
			Promise.all([
				fetchAnswers(message.answerIds),
				message.questionId
					? fetchQuestionAnswers(message.questionId, message.pages ?? 0)
					: [],
			]).then(
				([group, question]) => sendResponse({ group, question }),
				(error) => sendResponse({ error: `读取出错：${error.message}` }),
			);
			return true;
		}
		if (message.type === "reader-mask") {
			sendResponse({
				onPage: mask(message.sessionId, message.answerId, {
					scroll: message.scroll,
				}),
			});
			return;
		}
		if (message.type === "reader-story") {
			showStory(message.sessionId, message.view);
			sendResponse(null);
			return;
		}
		if (message.type === "reader-restore") {
			restore(message.sessionId);
			sendResponse(null);
		}
	});

	// A reload or a newly opened answer page starts without the mask: ask
	// whether this tab is in a session and collapse its primary again.
	chrome.runtime
		.sendMessage({ type: "reading-resume" })
		.then((resume) => {
			if (resume && !active) {
				mask(resume.sessionId, resume.answerId, { view: resume.view });
			}
		})
		.catch(() => {});
}
