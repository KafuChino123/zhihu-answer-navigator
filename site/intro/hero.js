{
	const scene = document.querySelector(".hero-scene");
	const poster = scene.querySelector(".hero-poster");
	const actors = scene.querySelector("template");
	const replay = document.querySelector(".hero-replay");
	const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

	if (!reduceMotion.matches) {
		const art = actors.content.cloneNode(true);
		const images = [...art.querySelectorAll("img"), poster];
		scene.append(art);
		scene.dataset.introState = "loading";

		let ready = false;
		const finish = () => {
			delete scene.dataset.introState;
			replay.hidden = !ready || reduceMotion.matches;
			replay.removeAttribute("aria-disabled");
		};

		const play = () => {
			if (
				!ready ||
				reduceMotion.matches ||
				scene.dataset.introState === "playing"
			)
				return;
			scene.dataset.introState = "playing";
			replay.setAttribute("aria-disabled", "true");
		};

		// Keep the still available when the extra animation art loads slowly.
		const loadingDeadline = window.setTimeout(finish, 1800);
		Promise.all(images.map((img) => img.decode()))
			.then(() => {
				ready = true;
				if (scene.dataset.introState === "loading" && !reduceMotion.matches)
					play();
				else finish();
			})
			.catch(finish)
			.finally(() => window.clearTimeout(loadingDeadline));

		poster.addEventListener("animationend", (event) => {
			if (event.animationName === "intro-finish") finish();
		});
		replay.addEventListener("click", play);
		reduceMotion.addEventListener("change", finish);
	}
}
