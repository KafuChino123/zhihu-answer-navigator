import { readFile } from "node:fs/promises";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono } from "hono";
import { stream } from "hono/streaming";
import { rateLimiter } from "hono-rate-limiter";
import { z } from "zod";
import { AppError } from "../../extension/core/errors.js";
import { FollowUpRequestSchema } from "../../extension/core/follow-up.js";
import { analyzeSample, fetchSample } from "../../extension/core/pipeline.js";
import { STORY_TASKS } from "../../extension/core/story.js";
import { SuitabilityRequestSchema } from "../../extension/core/suitability.js";
import { mountAccount } from "./account.js";

const MAX_TITLE_CHARS = 200;
/**
 * Readers share one Zhihu quota, so each question's answers are fetched at
 * most once per window. Its analysis is reused too, unless a reader asks for
 * a fresh one, which runs the model again on the same answers.
 */
const CACHE_TTL_MS = 60 * 60 * 1000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT = 20;
/** A fresh analysis can take several model calls (see MAX_RETRIES), so it gets its own, lower limit. */
const RERUN_LIMIT = 5;

const AnalyzeRequestSchema = z.object({
	questionId: z.string().regex(/^\d{1,20}$/),
	questionTitle: z
		.string()
		.optional()
		.transform((title) => title?.trim().slice(0, MAX_TITLE_CHARS) || undefined),
	fresh: z.boolean().default(false),
});

/**
 * @param {import("./config.js").Config} config
 * @param {() => import("../../extension/core/pipeline.js").Analyzer} getAnalyzer
 *   Resolves live dependencies on demand so fixture mode runs without credentials.
 */
export function createApp(config, getAnalyzer, options = {}) {
	const app = new Hono();
	const samples = createCache(CACHE_TTL_MS);
	const analyses = createCache(CACHE_TTL_MS);
	const { accountStore } = options;
	const account = accountStore && mountAccount(app, { config, ...options });

	const keyGenerator = (c) => clientAddress(c, config.TRUST_PROXY);
	const limit = rateLimiter({
		windowMs: RATE_WINDOW_MS,
		limit: RATE_LIMIT,
		keyGenerator,
		message: {
			error: { code: "rate_limited", message: "请求过于频繁，请稍后再试。" },
		},
	});
	const reruns = rateLimiter({
		windowMs: RATE_WINDOW_MS,
		limit: RERUN_LIMIT,
		keyGenerator,
		// Hono keeps the parsed body, so the route reads it again for free.
		skip: async (c) =>
			(await c.req.json().catch(() => undefined))?.fresh !== true,
		message: {
			error: { code: "rate_limited", message: "重新分析太频繁，请稍后再试。" },
		},
	});
	app.use("/api/analyze", limit, reruns);
	app.use("/api/follow-up", limit);
	app.use("/api/suitability", limit);
	app.use("/api/story/*", limit);

	app.post("/api/analyze", async (c) => {
		const parsed = AnalyzeRequestSchema.safeParse(
			await c.req.json().catch(() => undefined),
		);
		if (!parsed.success) {
			throw new AppError("invalid_request", "请求中的问题 ID 无效。", 400);
		}
		const question = parsed.data;

		if (config.ANALYZE_FIXTURE) {
			const fixture = JSON.parse(
				await readFile(config.ANALYZE_FIXTURE, "utf8"),
			);
			return c.json({ ...fixture, analyzedAt: Date.now() });
		}
		if (
			config.ALLOWED_QUESTION_IDS &&
			!config.ALLOWED_QUESTION_IDS.has(question.questionId)
		) {
			throw new AppError(
				"question_not_allowed",
				"演示服务只开放了指定的示例问题，请在 README 列出的问题页使用，或在设置中填写自己的密钥。",
				403,
			);
		}
		const { questionId, fresh } = question;
		return c.json(
			await analyses.get(
				questionId,
				async () =>
					analyzeSample(
						getAnalyzer(),
						question,
						await samples.get(questionId, () =>
							fetchSample(getAnalyzer(), questionId),
						),
					),
				{ fresh },
			),
		);
	});

	app.post("/api/follow-up", async (c) => {
		const parsed = FollowUpRequestSchema.safeParse(
			await c.req.json().catch(() => undefined),
		);
		if (!parsed.success) {
			throw new AppError("invalid_request", "追问内容或分析记录无效。", 400);
		}
		const request = parsed.data;
		// Only the question's current analysis takes follow-ups; while it is
		// being redone, that is still the one it replaces.
		let analysis = await analyses.find(request.questionId);
		if (!analysis && account && c.req.header("Authorization")) {
			const session = account.current(c);
			const saved = accountStore.history.get(
				session.profile.hash_id,
				request.questionId,
			);
			if (saved?.entry.analyzedAt === request.analyzedAt)
				analysis = saved.entry.result;
		}
		if (!analysis || analysis.analyzedAt !== request.analyzedAt) {
			throw new AppError(
				"analysis_expired",
				"这次分析已过期，请重新分析后再追问。",
				409,
			);
		}
		// Validates the request before the response starts, so a bad request
		// still gets its HTTP status.
		const events = getAnalyzer().followUp(analysis, request);
		c.header("Content-Type", "application/x-ndjson; charset=utf-8");
		return stream(
			c,
			async (output) => {
				for await (const event of events) {
					await output.writeln(JSON.stringify(event));
				}
			},
			// The status is already sent; report the failure as the last line.
			async (error, output) => {
				console.error(error);
				await output.writeln(
					JSON.stringify({
						type: "error",
						message:
							error instanceof AppError
								? error.message
								: "服务端发生未知错误。",
					}),
				);
			},
		);
	});

	// 先别看原文: which of a group's answers are firsthand decision stories. The
	// reader's browser fetched the texts with its own Zhihu login.
	app.post("/api/suitability", async (c) => {
		const parsed = SuitabilityRequestSchema.safeParse(
			await c.req.json().catch(() => undefined),
		);
		if (!parsed.success) {
			throw new AppError("invalid_request", "待判断的回答无效。", 400);
		}
		if (
			config.ALLOWED_QUESTION_IDS &&
			!config.ALLOWED_QUESTION_IDS.has(parsed.data.questionId)
		) {
			throw new AppError(
				"question_not_allowed",
				"演示服务只开放了指定的示例问题。",
				403,
			);
		}
		return c.json({
			judgments: await getAnalyzer().judgeSuitability(parsed.data),
		});
	});

	// 先别看原文's AI steps: prepare the story, answer a question, find 一问之差.
	app.post("/api/story/:task", async (c) => {
		const task = Object.hasOwn(STORY_TASKS, c.req.param("task"))
			? STORY_TASKS[c.req.param("task")]
			: null;
		if (!task) throw new AppError("not_found", "没有这个功能。", 404);
		const parsed = task.schema.safeParse(
			await c.req.json().catch(() => undefined),
		);
		if (!parsed.success) {
			throw new AppError("invalid_request", "请求内容无效。", 400);
		}
		if (
			config.ALLOWED_QUESTION_IDS &&
			!config.ALLOWED_QUESTION_IDS.has(parsed.data.questionId)
		) {
			throw new AppError(
				"question_not_allowed",
				"演示服务只开放了指定的示例问题。",
				403,
			);
		}
		return c.json({
			result: await getAnalyzer().story(c.req.param("task"), parsed.data),
		});
	});

	app.onError((error, c) => {
		if (error instanceof AppError) {
			console.error(`[${error.code}]`, error.message, error.cause ?? "");
			return c.json(
				{ error: { code: error.code, message: error.message } },
				error.status,
			);
		}
		console.error(error);
		return c.json(
			{ error: { code: "internal", message: "服务端发生未知错误。" } },
			500,
		);
	});

	return app;
}

/**
 * Results by key for `ttlMs`. Concurrent requests for a key share one run, and
 * a failed run is not kept: the value it was replacing, if any, comes back.
 */
function createCache(ttlMs) {
	const entries = new Map();
	return {
		/** The value for key: while a fresh run is replacing one, the one it replaces. */
		find(key) {
			const entry = entries.get(key);
			const value = entry?.settled ? entry : (entry?.replaces ?? entry);
			if (value && Date.now() - value.at < ttlMs) return value.promise;
		},
		/**
		 * The cached value, or a new run. A run in progress is always shared;
		 * fresh starts a new run in place of a finished value.
		 */
		get(key, run, { fresh = false } = {}) {
			const now = Date.now();
			for (const [k, entry] of entries) {
				if (now - entry.at >= ttlMs) entries.delete(k);
			}
			const hit = entries.get(key);
			if (hit && !(fresh && hit.settled)) return hit.promise;
			const entry = { at: now, promise: run(), settled: false, replaces: hit };
			entries.set(key, entry);
			entry.promise.then(
				() => {
					entry.settled = true;
					entry.replaces = undefined;
				},
				() => {
					if (entries.get(key) !== entry) return;
					if (hit) entries.set(key, hit);
					else entries.delete(key);
				},
			);
			return entry.promise;
		},
	};
}

/** Behind a proxy the socket is the proxy's, which appends the client's address last. */
function clientAddress(c, trustProxy) {
	const forwarded = trustProxy && c.req.header("x-forwarded-for");
	return forwarded
		? forwarded.split(",").at(-1).trim()
		: getConnInfo(c).remote.address;
}
