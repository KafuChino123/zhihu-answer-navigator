import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

function getChromePath() {
	if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
	if (process.platform === "darwin") {
		return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
	}
	return process.platform === "win32" ? "chrome.exe" : "google-chrome";
}

export async function withChrome(run) {
	const profile = await mkdtemp(join(tmpdir(), "shanzhu-render-profile-"));
	const chrome = spawn(
		getChromePath(),
		[
			"--headless",
			"--no-first-run",
			"--no-default-browser-check",
			"--disable-background-networking",
			"--disable-extensions",
			"--disable-component-update",
			"--remote-debugging-pipe",
			`--user-data-dir=${profile}`,
			"about:blank",
		],
		{ stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
	);
	const closed = new Promise((resolve) => chrome.once("close", resolve));
	const requests = new Map();
	const errors = [];
	const decoder = new StringDecoder("utf8");
	let pendingBytes = "";
	let debug = "";
	let sequence = 0;

	chrome.stderr.on("data", (chunk) => {
		debug = (debug + chunk).slice(-2000);
	});
	const failPending = (error) => {
		for (const request of requests.values()) request.reject(error);
	};
	chrome.once("error", failPending);
	chrome.once("exit", (code, signal) => {
		failPending(new Error(`Chrome exited ${code} ${signal}\n${debug}`));
	});

	chrome.stdio[4].on("data", (chunk) => {
		pendingBytes += decoder.write(chunk);
		let separator = pendingBytes.indexOf("\0");
		while (separator >= 0) {
			const message = JSON.parse(pendingBytes.slice(0, separator));
			pendingBytes = pendingBytes.slice(separator + 1);
			separator = pendingBytes.indexOf("\0");
			if (message.method === "Runtime.exceptionThrown") {
				errors.push(message.params.exceptionDetails);
			}
			const request = requests.get(message.id);
			if (!request) continue;
			if (message.error)
				request.reject(new Error(JSON.stringify(message.error)));
			else request.resolve(message.result);
		}
	});

	function command(method, params = {}, sessionId) {
		const id = ++sequence;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				requests.delete(id);
				reject(new Error(`Chrome call timed out: ${method}\n${debug}`));
			}, 16000);
			const finish = (callback) => (value) => {
				clearTimeout(timer);
				requests.delete(id);
				callback(value);
			};
			requests.set(id, { resolve: finish(resolve), reject: finish(reject) });
			chrome.stdio[3].write(
				`${JSON.stringify({ id, method, params, sessionId })}\0`,
				(error) => {
					if (error) requests.get(id)?.reject(error);
				},
			);
		});
	}

	try {
		const { targetId } = await command("Target.createTarget", {
			url: "about:blank",
		});
		const { sessionId } = await command("Target.attachToTarget", {
			targetId,
			flatten: true,
		});
		const page = (method, params) => command(method, params, sessionId);
		const evaluate = async (expression) => {
			const response = await page("Runtime.evaluate", {
				expression,
				awaitPromise: true,
				returnByValue: true,
			});
			if (response.exceptionDetails) {
				throw new Error(
					response.exceptionDetails.exception?.description ??
						response.exceptionDetails.text,
				);
			}
			return response.result.value;
		};
		await page("Page.enable");
		await page("Runtime.enable");
		return await run({ page, evaluate, errors });
	} finally {
		if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill();
		await closed;
		await rm(profile, { recursive: true, force: true });
	}
}
