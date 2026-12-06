/**
 * Zip the extension for a release.
 *
 *   npm run package              → dist/shanzhu-<version>.zip
 *   npm run package -- <out dir> → <out dir>/shanzhu-<version>.zip
 *
 * The release workflow attaches this zip to the GitHub Release; the server's
 * updater (deploy/update.mjs) then puts it on the website's download page.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = resolve(root, process.argv[2] ?? "dist");
const { version } = JSON.parse(
	readFileSync(join(root, "extension/manifest.json"), "utf8"),
);
const zip = join(out, `shanzhu-${version}.zip`);

mkdirSync(out, { recursive: true });
rmSync(zip, { force: true });
execFileSync("zip", ["-qr", zip, ".", "-x", "*.DS_Store", "-x", "_*"], {
	cwd: join(root, "extension"),
	stdio: "inherit",
});
console.log(zip);
