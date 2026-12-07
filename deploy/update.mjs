#!/usr/bin/env node
/**
 * Keep the server up to date with GitHub, run by deploy/shanzhu-update.timer.
 *
 * Website pages: the repository's site/ folder on SHANZHU_BRANCH, whenever a
 *   commit there changes it, with no release needed. Files are written into
 *   <site>; ones a later commit deletes are removed; download/ and backend/
 *   are never touched. Local .js/.css/.json links in HTML pages get ?v=<commit>
 *   so browsers don't keep an old copy.
 * Download: the latest release's shanzhu-<version>.zip goes into <site>/download,
 *   with download/latest.json (version, file, size, date) for the homepage
 *   and download/shanzhu-latest.zip as a stable link to it. The previous zip
 *   stays one more release for anyone mid-download; older ones are removed.
 * Backend: the files it runs from (BACKEND_PATHS) come from the release
 *   tag's source. They are checked in a staging copy, swapped in, and the
 *   宝塔 Node project is restarted; if the health check fails, the previous
 *   files go back and that release is not retried until a newer one.
 *   .env and node_modules stay; dependencies reinstall when the lockfile
 *   changes.
 *
 * Settings come from the environment (see deploy/shanzhu-update.env):
 *   SHANZHU_REPO      owner/name               KafuChino123/zhihu-answer-navigator
 *   SHANZHU_BRANCH    branch the pages follow  main
 *   SHANZHU_SITE      website root             /www/wwwroot/shanzhu.chiran.top
 *   SHANZHU_BACKEND   backend directory        <site>/backend
 *   SHANZHU_PROJECT   宝塔 Node project name   shanzhu-backend ("" = no restart)
 *   SHANZHU_STATE     state file               /opt/shanzhu-update/state.json
 *   SHANZHU_OWNER     owner for written files  www:www
 *   GITHUB_TOKEN      optional, raises the API rate limit
 *
 *   node update.mjs            update what changed
 *   node update.mjs --force    redo the pages and the latest release, even if done or failed
 *   node update.mjs --release <file.json>   use a release object (for testing)
 */
import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

const env = process.env;
const REPO = env.SHANZHU_REPO || "KafuChino123/zhihu-answer-navigator";
const BRANCH = env.SHANZHU_BRANCH || "main";
const SITE = env.SHANZHU_SITE || "/www/wwwroot/shanzhu.chiran.top";
const BACKEND = env.SHANZHU_BACKEND || join(SITE, "backend");
const PROJECT = env.SHANZHU_PROJECT ?? "shanzhu-backend";
const STATE = env.SHANZHU_STATE || "/opt/shanzhu-update/state.json";
const OWNER = env.SHANZHU_OWNER ?? "www:www";
const SERVICE = "/www/server/panel/script/nodejs-service.py";
const BACKEND_PATHS = [
	"package.json",
	"package-lock.json",
	"server",
	"extension/core",
	"extension/vendor",
];
const ZIP = /^shanzhu-[\w.-]+\.zip$/;
/** Top-level names in the website root that the pages never write or remove. */
const RESERVED = new Set(["download", "backend", ".user.ini", ".well-known"]);

const args = process.argv.slice(2);
const force = args.includes("--force");
const releaseFile = args.includes("--release")
	? args[args.indexOf("--release") + 1]
	: null;

const log = (...parts) =>
	console.log(new Date().toISOString().slice(0, 19), ...parts);
const run = (cmd, cmdArgs, opts = {}) =>
	execFileSync(cmd, cmdArgs, { stdio: ["ignore", "pipe", "pipe"], ...opts })
		.toString()
		.trim();
const chown = (path) => OWNER && run("chown", ["-R", OWNER, path]);

function readState() {
	try {
		return JSON.parse(readFileSync(STATE, "utf8"));
	} catch {
		return {};
	}
}

function writeAtomic(path, text) {
	writeFileSync(`${path}.tmp`, text);
	renameSync(`${path}.tmp`, path);
}

async function github(path) {
	const res = await fetch(`https://api.github.com${path}`, {
		headers: {
			Accept: "application/vnd.github+json",
			"User-Agent": "shanzhu-updater",
			...(env.GITHUB_TOKEN && { Authorization: `Bearer ${env.GITHUB_TOKEN}` }),
		},
		signal: AbortSignal.timeout(30_000),
	});
	if (res.status === 404) return null;
	if (!res.ok) throw new Error(`GitHub ${path}: HTTP ${res.status}`);
	return res.json();
}

async function download(url, path) {
	const res = await fetch(url, {
		headers: { "User-Agent": "shanzhu-updater" },
		redirect: "follow",
		signal: AbortSignal.timeout(300_000),
	});
	if (!res.ok) throw new Error(`Download ${url}: HTTP ${res.status}`);
	writeFileSync(path, Buffer.from(await res.arrayBuffer()));
}

// Website pages, from the branch.

/** Every file under dir, as paths relative to it. */
function listFiles(dir, base = dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return listFiles(path, base);
		return entry.isFile() ? [relative(base, path)] : [];
	});
}

/** Local script, style and data links in a page get the commit, so a cached copy isn't reused. */
const versionLinks = (html, version) =>
	html.replace(
		/(\s(?:src|href)=")(?![a-z][\w+.-]*:|\/\/|#)([^"?#]+\.(?:js|css|json))(?:\?v=[^"#]*)?"/gi,
		`$1$2?v=${version}"`,
	);

async function updatePages(state, work) {
	const commits = await github(
		`/repos/${REPO}/commits?sha=${encodeURIComponent(BRANCH)}&path=site&per_page=1`,
	);
	const sha = commits?.[0]?.sha;
	if (!sha) {
		log(`pages: ${REPO}@${BRANCH} has no site/ yet`);
		return;
	}
	if (!force && state.pages === sha) return;

	const source = join(work, "pages");
	const archive = join(work, "pages.tar.gz");
	mkdirSync(source, { recursive: true });
	await download(`https://codeload.github.com/${REPO}/tar.gz/${sha}`, archive);
	run("tar", ["-xzf", archive, "-C", source, "--strip-components=1"]);
	const root = join(source, "site");
	if (!existsSync(join(root, "index.html"))) {
		throw new Error(`${sha.slice(0, 7)} has no site/index.html`);
	}
	const files = listFiles(root).filter((file) => {
		const top = file.split("/")[0];
		if (RESERVED.has(top))
			log(`pages: skipped site/${file}, ${top} is kept for the server`);
		return !RESERVED.has(top);
	});

	const version = sha.slice(0, 7);
	for (const file of files) {
		const target = join(SITE, file);
		mkdirSync(dirname(target), { recursive: true });
		if (file.endsWith(".html")) {
			writeAtomic(
				target,
				versionLinks(readFileSync(join(root, file), "utf8"), version),
			);
		} else {
			cpSync(join(root, file), `${target}.tmp`);
			renameSync(`${target}.tmp`, target);
		}
	}
	// Only files this updater wrote before are ever removed.
	const kept = new Set(files);
	for (const file of state.pageFiles ?? []) {
		if (kept.has(file) || RESERVED.has(file.split("/")[0])) continue;
		rmSync(join(SITE, file), { force: true });
		log(`pages: removed ${file}`);
	}
	for (const file of files) chown(join(SITE, file));
	state.pages = sha;
	state.pageFiles = files;
	log(`pages: ${files.length} files from ${BRANCH}@${version}`);
}

// Download, from the latest release.

async function updateDownload(release) {
	const asset = release.assets?.find((a) => ZIP.test(a.name));
	if (!asset) {
		log(`site: release ${release.tag_name} has no shanzhu-*.zip; skipped`);
		return;
	}
	const dir = join(SITE, "download");
	const target = join(dir, asset.name);
	if (!existsSync(target) || statSync(target).size !== asset.size) {
		const part = `${target}.part`;
		await download(asset.browser_download_url, part);
		if (statSync(part).size !== asset.size) {
			rmSync(part);
			throw new Error(`${asset.name}: size does not match the release`);
		}
		run("unzip", ["-tq", part]); // throws on a broken archive
		renameSync(part, target);
		log(`site: downloaded ${asset.name}`);
	}

	const latest = {
		version: release.tag_name.replace(/^v/, ""),
		tag: release.tag_name,
		file: asset.name,
		size: asset.size,
		publishedAt: release.published_at,
		releaseUrl: release.html_url,
	};
	const latestPath = join(dir, "latest.json");
	const text = `${JSON.stringify(latest, null, "\t")}\n`;
	if (!existsSync(latestPath) || readFileSync(latestPath, "utf8") !== text) {
		writeAtomic(latestPath, text);
		log(`site: latest.json → ${latest.version}`);
	}

	const link = join(dir, "shanzhu-latest.zip");
	let current = null;
	try {
		current = run("readlink", [link]);
	} catch {}
	if (current !== asset.name) {
		rmSync(`${link}.tmp`, { force: true });
		symlinkSync(asset.name, `${link}.tmp`);
		renameSync(`${link}.tmp`, link);
	}

	// Keep this release's zip and the one before it.
	const zips = readdirSync(dir)
		.filter((name) => ZIP.test(name) && name !== "shanzhu-latest.zip")
		.sort(
			(a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs,
		);
	for (const name of zips.filter((n) => n !== asset.name).slice(1)) {
		rmSync(join(dir, name));
		log(`site: removed ${name}`);
	}
	chown(dir);
}

// Backend.

function backendPort() {
	try {
		const match = readFileSync(join(BACKEND, ".env"), "utf8").match(
			/^\s*PORT\s*=\s*(\d+)/m,
		);
		if (match) return Number(match[1]);
	} catch {}
	return 8787;
}

/** The backend answers an empty analyze request with its own 400 JSON. */
async function healthy(timeoutMs = 40_000) {
	const end = Date.now() + timeoutMs;
	while (Date.now() < end) {
		try {
			const res = await fetch(`http://127.0.0.1:${backendPort()}/api/analyze`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
				signal: AbortSignal.timeout(5_000),
			});
			const body = await res.json();
			if (res.status === 400 && body?.error?.code) return true;
		} catch {}
		await new Promise((r) => setTimeout(r, 2_000));
	}
	return false;
}

/**
 * Restart the 宝塔 Node project. 宝塔 starts it with nohup in the background,
 * so it would stay in this run's cgroup, and systemd kills what is left of a
 * oneshot service once it ends: the backend would pass the health check and
 * die seconds later. Under systemd it starts in a scope of its own instead.
 */
function restart() {
	if (!PROJECT) return;
	const command = [
		"/www/server/panel/pyenv/bin/python",
		SERVICE,
		PROJECT,
		"restart",
	];
	const out =
		env.INVOCATION_ID && existsSync("/usr/bin/systemd-run")
			? run("/usr/bin/systemd-run", [
					"--scope",
					"--quiet",
					"--collect",
					`--unit=${PROJECT}-${Date.now()}`,
					...command,
				])
			: run(command[0], command.slice(1));
	if (!/SUCCESS/.test(out)) throw new Error(`restart ${PROJECT}: ${out}`);
}

const sameFile = (a, b) =>
	existsSync(a) && existsSync(b) && readFileSync(a).equals(readFileSync(b));

async function updateBackend(release, work) {
	const tag = release.tag_name;
	const source = join(work, "source");
	const archive = join(work, "source.tar.gz");
	run("mkdir", ["-p", source]);
	await download(
		release.tarball_url ??
			`https://codeload.github.com/${REPO}/tar.gz/refs/tags/${encodeURIComponent(tag)}`,
		archive,
	);
	run("tar", ["-xzf", archive, "-C", source, "--strip-components=1"]);
	for (const path of BACKEND_PATHS) {
		if (!existsSync(join(source, path)))
			throw new Error(`${tag} has no ${path}`);
	}

	// Stage: the new files, plus dependencies (reused unless the lockfile changed).
	const stage = join(work, "stage");
	for (const path of BACKEND_PATHS) {
		cpSync(join(source, path), join(stage, path), { recursive: true });
	}
	const lockChanged = !sameFile(
		join(stage, "package-lock.json"),
		join(BACKEND, "package-lock.json"),
	);
	if (lockChanged) {
		log("backend: lockfile changed, installing dependencies");
		run("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund"], { cwd: stage });
	} else {
		symlinkSync(join(BACKEND, "node_modules"), join(stage, "node_modules"));
	}
	run(
		"node",
		[
			"--input-type=module",
			"-e",
			"await import('./server/src/app.js'); await import('./server/src/config.js'); await import('./extension/core/pipeline.js');",
		],
		{ cwd: stage },
	);

	// Swap in, keeping the old files to roll back to.
	const backup = join(work, "backup");
	for (const path of [
		...BACKEND_PATHS,
		...(lockChanged ? ["node_modules"] : []),
	]) {
		const live = join(BACKEND, path);
		if (existsSync(live)) {
			run("mkdir", ["-p", dirname(join(backup, path))]);
			renameSync(live, join(backup, path));
		}
		run("mkdir", ["-p", dirname(live)]);
		cpSync(join(stage, path), live, {
			recursive: true,
			verbatimSymlinks: true,
		});
	}
	chown(BACKEND);
	let ok = false;
	try {
		restart();
		ok = !PROJECT || (await healthy());
	} catch (error) {
		log(`backend: ${error.message}`);
	}
	if (ok) {
		log(`backend: running ${tag}`);
		return;
	}

	log(`backend: ${tag} failed the health check, rolling back`);
	for (const path of [
		...BACKEND_PATHS,
		...(lockChanged ? ["node_modules"] : []),
	]) {
		const live = join(BACKEND, path);
		rmSync(live, { recursive: true, force: true });
		if (existsSync(join(backup, path))) renameSync(join(backup, path), live);
	}
	chown(BACKEND);
	restart();
	throw new Error(
		`${tag} did not start; rolled back${(await healthy()) ? "" : " — and the old version is not answering either"}`,
	);
}

// Main.

const state = readState();
let failed = false;

const pagesWork = mkdtempSync(join(tmpdir(), "shanzhu-pages-"));
try {
	await updatePages(state, pagesWork);
} catch (error) {
	failed = true;
	log(`pages: ${error.message}`);
} finally {
	rmSync(pagesWork, { recursive: true, force: true });
}

let release = null;
try {
	release = releaseFile
		? JSON.parse(readFileSync(releaseFile, "utf8"))
		: await github(`/repos/${REPO}/releases/latest`);
	if (!release) log(`no release in ${REPO} yet`);
} catch (error) {
	failed = true;
	log(error.message);
}

if (release) {
	const tag = release.tag_name;
	try {
		await updateDownload(release);
	} catch (error) {
		failed = true;
		log(`site: ${error.message}`);
	}

	const skip = !force && (state.backend === tag || state.backendFailed === tag);
	if (!skip) {
		const work = mkdtempSync(join(tmpdir(), "shanzhu-update-"));
		try {
			await updateBackend(release, work);
			state.backend = tag;
			delete state.backendFailed;
		} catch (error) {
			failed = true;
			state.backendFailed = tag;
			log(`backend: ${error.message}`);
		} finally {
			rmSync(work, { recursive: true, force: true });
		}
	}
	state.release = tag;
}

state.checkedAt = new Date().toISOString();
run("mkdir", ["-p", dirname(STATE)]);
writeAtomic(STATE, `${JSON.stringify(state, null, "\t")}\n`);
process.exit(failed ? 1 : 0);
