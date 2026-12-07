import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { withChrome } from "./browser.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const mode = process.argv[2] ?? "stills";
const output = resolve(process.argv[3] ?? join(root, "dist"));
const types = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript",
	".mjs": "text/javascript",
};
const layouts = [
	{ name: "desktop", width: 1440, height: 900, mobile: false },
	{ name: "mobile", width: 720, height: 880, mobile: true },
];

if (!["stills", "encode"].includes(mode)) {
	throw new Error("Choose stills or encode.");
}
await mkdir(output, { recursive: true });

const server = createServer(async (req, res) => {
	const path =
		new URL(req.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
	const allowed =
		path === "index.html" ||
		path === "scene.js" ||
		path.startsWith("node_modules/");
	const type = types[extname(path)];
	if (!allowed || !type || path.split("/").includes("..")) {
		res.writeHead(404).end();
		return;
	}
	try {
		const bytes = await readFile(join(root, path));
		res.writeHead(200, { "Content-Type": type }).end(bytes);
	} catch {
		res.writeHead(404).end();
	}
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;

try {
	await withChrome(async ({ page, evaluate, errors }) => {
		const wait = async (condition, limit) => {
			const deadline = Date.now() + limit;
			while (Date.now() < deadline) {
				if (await evaluate(condition)) return;
				if (errors.length)
					throw new Error(errors[0].exception?.description ?? errors[0].text);
				await delay(110);
			}
			throw new Error(`Chrome timed out while waiting for ${condition}`);
		};

		await page("Emulation.setDeviceMetricsOverride", {
			width: 1440,
			height: 900,
			deviceScaleFactor: 1,
			mobile: false,
		});
		await page("Page.navigate", { url: origin });
		await wait("Boolean(window.studio)", 15000);

		if (mode === "stills") {
			for (const time of [0, 0.66, 1.43, 2.46, 3, 4.2, 5.35, 6.4]) {
				await evaluate(`window.studio.frame(${time})`);
				const { data } = await page("Page.captureScreenshot", {
					format: "png",
					fromSurface: true,
				});
				await writeFile(
					join(output, `frame-${time}.png`),
					Buffer.from(data, "base64"),
				);
			}
			console.log(`Rendered ${output}`);
			return;
		}

		for (const { name, width, height, mobile } of layouts) {
			const start = "window.renderResult = null; window.renderError = null;";
			const render =
				"window.studio.encodeVideo(" +
				width +
				"," +
				height +
				"," +
				mobile +
				")";
			const settle =
				".then(data => { window.renderResult = data; }).catch(error => { window.renderError = String(error); }); true;";
			await evaluate(start + render + settle);
			await wait("Boolean(window.renderResult || window.renderError)", 240000);
			const error = await evaluate("window.renderError");
			if (error) throw new Error(error);

			const video = Buffer.from(
				await evaluate("window.renderResult"),
				"base64",
			);
			await writeFile(join(output, `story-${name}.mp4`), video);

			for (const [position, time] of [
				["start", 0],
				["end", 6.767],
			]) {
				const poster = await evaluate(
					"window.studio.frame(" +
						time +
						"); document.querySelector('canvas').toDataURL('image/webp', 0.88).split(',')[1]",
				);
				await writeFile(
					join(output, `story-${name}-${position}.webp`),
					Buffer.from(poster, "base64"),
				);
			}
			console.log(`Encoded ${name}, ${Math.round(video.length / 1024)} KB`);
		}
	});
} finally {
	server.closeAllConnections();
	server.close();
}
