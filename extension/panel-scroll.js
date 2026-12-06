const DURATION_MS = 460;
const REBOUND = 1.15;

/** Let the reader interrupt the animation with the same gesture as normal scrolling. */
export function scrollWithRebound(target) {
	let frame = requestAnimationFrame((startedAt) => {
		const from = window.scrollY;
		const max = document.scrollingElement.scrollHeight - window.innerHeight;
		const to = Math.max(0, Math.min(target(), max));
		if (
			window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
			Math.abs(to - from) < 2
		) {
			window.scrollTo({ top: to, behavior: "instant" });
			return;
		}

		function paint(now) {
			const progress = Math.min(1, (now - startedAt) / DURATION_MS);
			const remaining = progress - 1;
			const eased =
				1 + (REBOUND + 1) * remaining ** 3 + REBOUND * remaining ** 2;
			window.scrollTo({ top: from + (to - from) * eased, behavior: "instant" });
			if (progress < 1) frame = requestAnimationFrame(paint);
		}
		frame = requestAnimationFrame(paint);
	});
	return () => cancelAnimationFrame(frame);
}
