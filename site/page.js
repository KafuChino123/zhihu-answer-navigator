// Page-level interactions: the condensing header, scroll-spy navigation,
// the question-type switcher, reveal-on-scroll and pointer highlights.
// Everything here is an enhancement; the page reads fine without it.
{
	const motion = matchMedia("(prefers-reduced-motion: no-preference)");
	const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
	const shell = document.querySelector(".hero-nav-shell");
	const heroCta = document.querySelector(".hero-copy .cta");

	/* Header: a frosted bar once the page moves, and a download button once
	   the hero's own buttons have scrolled away. */
	const markScrolled = () =>
		shell.toggleAttribute("data-scrolled", window.scrollY > 8);
	addEventListener("scroll", markScrolled, { passive: true });
	markScrolled();

	new IntersectionObserver(([entry]) => {
		shell.toggleAttribute(
			"data-past-hero",
			!entry.isIntersecting && entry.boundingClientRect.top < 0,
		);
	}).observe(heroCta);

	/* Scroll spy: mark the link whose section crosses the middle of the
	   viewport. */
	function spy(links, onChange) {
		const sections = new Map();
		for (const link of links) {
			const section = document.querySelector(link.hash);
			if (section) sections.set(section, link);
		}
		const visible = new Set();
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) visible.add(entry.target);
					else visible.delete(entry.target);
				}
				let current = null;
				for (const [section, link] of sections) {
					if (!current && visible.has(section)) current = link;
				}
				for (const link of sections.values()) {
					if (link === current) link.setAttribute("aria-current", "true");
					else link.removeAttribute("aria-current");
				}
				onChange?.(current);
			},
			{ rootMargin: "-45% 0px -50% 0px" },
		);
		for (const section of sections.keys()) observer.observe(section);
	}

	// The bar's download button steps aside while the download section is on screen.
	spy([...document.querySelectorAll(".hero-links a")], (link) => {
		shell.toggleAttribute("data-at-download", link?.hash === "#download");
	});

	const featureNav = document.querySelector(".feature-nav");
	spy([...featureNav.querySelectorAll("a")], (link) => {
		// On narrow screens the directory scrolls sideways; keep the current
		// entry in sight without moving the page.
		if (!link || featureNav.scrollWidth <= featureNav.clientWidth) return;
		featureNav.scrollTo({
			left: link.offsetLeft - (featureNav.clientWidth - link.offsetWidth) / 2,
			behavior: motion.matches ? "smooth" : "auto",
		});
	});

	/* Question types: a tab list, vertical on wide screens and a sideways row
	   on narrow ones, so both arrow pairs move between tabs. */
	const kindTabs = [...document.querySelectorAll(".kind-tab")];
	function selectKind(tab, focus) {
		for (const other of kindTabs) {
			const on = other === tab;
			other.setAttribute("aria-selected", String(on));
			other.tabIndex = on ? 0 : -1;
			document.getElementById(other.getAttribute("aria-controls")).hidden = !on;
		}
		if (focus) tab.focus();
		const row = tab.parentElement;
		if (row.scrollWidth > row.clientWidth) {
			row.scrollTo({
				left: tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2,
				behavior: motion.matches ? "smooth" : "auto",
			});
		}
	}
	for (const [index, tab] of kindTabs.entries()) {
		tab.addEventListener("click", () => selectKind(tab));
		tab.addEventListener("keydown", (event) => {
			const last = kindTabs.length - 1;
			const target = {
				ArrowUp: index === 0 ? last : index - 1,
				ArrowLeft: index === 0 ? last : index - 1,
				ArrowDown: index === last ? 0 : index + 1,
				ArrowRight: index === last ? 0 : index + 1,
				Home: 0,
				End: last,
			}[event.key];
			if (target === undefined) return;
			event.preventDefault();
			selectKind(kindTabs[target], true);
		});
	}

	/* Reveal on scroll. Items in one group come in a beat apart. */
	if (motion.matches && "IntersectionObserver" in window) {
		const groups = [
			".sec-h",
			".feature",
			".kinds",
			".handy",
			".rules li",
			".get > *",
		];
		const items = [];
		for (const selector of groups) {
			for (const [index, item] of [
				...document.querySelectorAll(selector),
			].entries()) {
				item.classList.add("reveal");
				item.style.setProperty("--reveal-delay", `${(index % 6) * 70}ms`);
				items.push(item);
			}
		}
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					entry.target.classList.add("in");
					observer.unobserve(entry.target);
				}
			},
			{ rootMargin: "0px 0px -8% 0px" },
		);
		for (const item of items) observer.observe(item);
		document.documentElement.classList.add("reveal-ready");
	}

	/* A soft light that follows the pointer across cards, and a slight tilt
	   on the product sketches. Mouse and trackpad only. */
	if (finePointer.matches) {
		for (const card of document.querySelectorAll(
			".feature, .handy li, .kind-panel",
		)) {
			card.addEventListener("pointermove", (event) => {
				const box = card.getBoundingClientRect();
				card.style.setProperty("--mx", `${event.clientX - box.left}px`);
				card.style.setProperty("--my", `${event.clientY - box.top}px`);
			});
		}

		if (motion.matches) {
			for (const figure of document.querySelectorAll(".feature .fig")) {
				const sketch = figure.firstElementChild;
				figure.addEventListener("pointermove", (event) => {
					const box = figure.getBoundingClientRect();
					const x = (event.clientX - box.left) / box.width - 0.5;
					const y = (event.clientY - box.top) / box.height - 0.5;
					sketch.style.setProperty("--ry", `${(x * 7).toFixed(2)}deg`);
					sketch.style.setProperty("--rx", `${(-y * 6).toFixed(2)}deg`);
				});
				figure.addEventListener("pointerleave", () => {
					sketch.style.removeProperty("--ry");
					sketch.style.removeProperty("--rx");
				});
			}
		}
	}
}
