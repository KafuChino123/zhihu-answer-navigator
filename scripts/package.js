/**
 * Zip the extension into the website's download folder and point the site's
 * download button at it, so one deploy of the site ships the new version.
 *
 *   npm run package              → ../site/download/shanzhu-<version>.zip
 *   npm run package -- <site dir> → <site dir>/download/shanzhu-<version>.zip
 */
import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const site = resolve(root, process.argv[2] ?? "../site");
const { version } = JSON.parse(
	readFileSync(join(root, "extension/manifest.json"), "utf8"),
);
const name = `shanzhu-${version}.zip`;
const out = join(site, "download");

mkdirSync(out, { recursive: true });
for (const old of readdirSync(out)) {
	if (/^shanzhu-.*\.zip$/.test(old)) rmSync(join(out, old));
}
execFileSync(
	"zip",
	["-qr", join(out, name), ".", "-x", "*.DS_Store", "-x", "_*"],
	{
		cwd: join(root, "extension"),
		stdio: "inherit",
	},
);

const page = join(site, "index.html");
const html = readFileSync(page, "utf8");
const linked = html.replace(
	/download\/shanzhu-[^"]*\.zip/g,
	`download/${name}`,
);
if (linked === html && !html.includes(`download/${name}`)) {
	throw new Error(`${page} has no download/shanzhu-*.zip link to update`);
}
writeFileSync(page, linked);
console.log(`${join(out, name)}\n${page} → download/${name}`);
