{
	const menu = document.querySelector(".hero-menu");
	const film = document.querySelector(".hero-film");
	const frame = document.querySelector(".hero-film-frame");
	const control = document.querySelector(".hero-playback");
	const icon = control.querySelector(".hero-playback-icon");
	const label = control.querySelector(".hero-playback-label");
	const motion = matchMedia("(prefers-reduced-motion: reduce)");
	const mobile = matchMedia("(max-width: 767px)");
	let resumeTime = 0;
	let autoplay = true;

	function updateControl() {
		const playing = !film.paused && !film.ended;
		icon.textContent = playing ? "Ⅱ" : film.ended ? "↻" : "▶";
		label.textContent = playing
			? "暂停动画"
			: film.ended
				? "重播动画"
				: film.currentTime > 0
					? "继续播放"
					: "播放动画";
	}

	function play() {
		film.play().catch(updateControl);
	}

	function selectFilm() {
		const previous = film.getAttribute("src");
		delete frame.dataset.ready;

		if (motion.matches) {
			film.pause();
			film.removeAttribute("src");
			film.load();
			control.hidden = true;
			return;
		}

		resumeTime = previous ? film.currentTime : 0;
		autoplay = !previous || (!film.paused && !film.ended);
		film.muted = true;
		film.src = mobile.matches
			? "intro/story-mobile.mp4"
			: "intro/story-desktop.mp4";
		control.hidden = false;
		film.load();
		updateControl();
		if (autoplay) play();
	}

	film.addEventListener("loadedmetadata", () => {
		if (motion.matches) return;
		if (resumeTime > 0) film.currentTime = Math.min(resumeTime, film.duration);
	});

	film.addEventListener("loadeddata", () => {
		if (motion.matches) return;
		frame.dataset.ready = "";
		control.hidden = false;
		updateControl();
	});

	film.addEventListener("error", () => {
		delete frame.dataset.ready;
		control.hidden = true;
	});

	for (const event of ["playing", "pause", "ended", "seeked"])
		film.addEventListener(event, updateControl);

	control.addEventListener("click", () => {
		if (film.paused || film.ended) {
			if (film.ended) film.currentTime = 0;
			play();
		} else {
			film.pause();
		}
	});

	menu.addEventListener("click", (event) => {
		if (event.target.closest("a")) menu.open = false;
	});
	document.addEventListener("pointerdown", (event) => {
		if (menu.open && !menu.contains(event.target)) menu.open = false;
	});
	document.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || !menu.open) return;
		menu.open = false;
		menu.querySelector("summary").focus();
	});

	motion.addEventListener("change", selectFilm);
	mobile.addEventListener("change", selectFilm);
	selectFilm();
}
