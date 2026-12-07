import { randomBytes } from "node:crypto";
import { parse } from "lossless-json";
import { z } from "zod";
import { AppError } from "../../extension/core/errors.js";

const TICKET_LIFETIME_MS = 5 * 60_000;
const random = () => randomBytes(32).toString("base64url");
const questionId = z.string().regex(/^\d{1,20}$/);
const profileSchema = z.object({
	hash_id: z.string().min(1),
	fullname: z.string().min(1),
	avatar_path: z.string().optional(),
	headline: z.string().optional(),
});
const tokenSchema = z.object({
	access_token: z.string().min(1),
	expires_in: z.number().positive(),
});

/** Mount the OAuth flow and authenticated account resources. */
export function mountAccount(app, { config, history, fetcher = fetch }) {
	const pending = new Map();
	const tickets = new Map();
	const sessions = new Map();

	function take(map, key) {
		const item = map.get(key);
		map.delete(key);
		return item && item.expiresAt > Date.now() ? item : undefined;
	}

	function current(c) {
		const token = c.req.header("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
		const session = token && sessions.get(token);
		if (!session || session.expiresAt <= Date.now()) {
			if (token) sessions.delete(token);
			throw new AppError("account_auth", "知乎登录已失效，请重新登录。", 401);
		}
		return session;
	}

	app.post("/api/account/start", async (c) => {
		if (
			!config.ZHIHU_OAUTH_APP_ID ||
			!config.ZHIHU_OAUTH_APP_KEY ||
			!config.ZHIHU_OAUTH_REDIRECT_URI
		) {
			throw new AppError("account_config", "服务端尚未配置知乎登录。", 503);
		}
		const body = z
			.object({ finishUrl: z.string().url() })
			.safeParse(await c.req.json().catch(() => undefined));
		if (
			!body.success ||
			!/^https:\/\/[a-p]{32}\.chromiumapp\.org\/oauth$/.test(
				body.data.finishUrl,
			)
		) {
			throw new AppError("invalid_request", "登录回调地址无效。", 400);
		}
		const state = random();
		pending.set(state, {
			finishUrl: body.data.finishUrl,
			expiresAt: Date.now() + TICKET_LIFETIME_MS,
		});
		const url = new URL("https://openapi.zhihu.com/authorize");
		url.search = new URLSearchParams({
			app_id: config.ZHIHU_OAUTH_APP_ID,
			redirect_uri: config.ZHIHU_OAUTH_REDIRECT_URI,
			response_type: "code",
			state,
		}).toString();
		return c.json({ url: url.href });
	});

	app.get("/api/account/callback", async (c) => {
		const state = c.req.query("state");
		const request = state && take(pending, state);
		if (!request)
			throw new AppError(
				"account_state",
				"知乎授权回调无法验证，请重新登录。",
				400,
			);
		const code = c.req.query("authorization_code");
		if (!code)
			throw new AppError(
				"account_cancelled",
				"知乎授权未完成，请重新登录。",
				400,
			);
		const response = await fetcher("https://openapi.zhihu.com/access_token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				app_id: config.ZHIHU_OAUTH_APP_ID,
				app_key: config.ZHIHU_OAUTH_APP_KEY,
				grant_type: "authorization_code",
				redirect_uri: config.ZHIHU_OAUTH_REDIRECT_URI,
				code,
			}),
		});
		const token = tokenSchema.safeParse(await response.json());
		if (!response.ok || !token.success)
			throw new AppError("account_upstream", "知乎授权失败，请重试。", 502);
		const profileResponse = await fetcher("https://openapi.zhihu.com/user", {
			headers: { Authorization: `Bearer ${token.data.access_token}` },
		});
		const profile = profileSchema.safeParse(await profileResponse.json());
		if (!profileResponse.ok || !profile.success)
			throw new AppError("account_upstream", "无法读取知乎账号信息。", 502);
		const ticket = random();
		tickets.set(ticket, {
			profile: profile.data,
			accessToken: token.data.access_token,
			expiresAt: Math.min(
				Date.now() + TICKET_LIFETIME_MS,
				Date.now() + token.data.expires_in * 1000,
			),
			tokenExpiresAt: Date.now() + token.data.expires_in * 1000,
		});
		const finish = new URL(request.finishUrl);
		finish.searchParams.set("ticket", ticket);
		return c.redirect(finish.href);
	});

	app.post("/api/account/finish", async (c) => {
		const body = z
			.object({ ticket: z.string().min(1) })
			.safeParse(await c.req.json().catch(() => undefined));
		const ticket = body.success && take(tickets, body.data.ticket);
		if (!ticket)
			throw new AppError("account_ticket", "登录已过期，请重试。", 401);
		const token = random();
		const session = {
			profile: ticket.profile,
			accessToken: ticket.accessToken,
			expiresAt: ticket.tokenExpiresAt,
		};
		sessions.set(token, session);
		return c.json({ token, profile: session.profile });
	});

	app.get("/api/account", (c) => c.json({ profile: current(c).profile }));
	app.post("/api/account/logout", (c) => {
		const token = c.req.header("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
		if (token) sessions.delete(token);
		return c.json({ ok: true });
	});

	async function zhihuUserData(session, path, params) {
		if (!config.ZHIHU_ACCESS_SECRET)
			throw new AppError("config", "服务端缺少知乎 Access Secret。", 503);
		const url = new URL(`https://developer.zhihu.com/api/v1/user/${path}`);
		url.search = new URLSearchParams(params).toString();
		const response = await fetcher(url, {
			headers: {
				Authorization: `Bearer ${config.ZHIHU_ACCESS_SECRET}`,
				"X-OAuth-Token": session.accessToken,
				"X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
			},
		});
		const json = parse(await response.text(), undefined, {
			parseNumber: (value) => {
				const number = Number(value);
				return Number.isInteger(number) && !Number.isSafeInteger(number)
					? value
					: number;
			},
		});
		const body = z
			.object({ Code: z.number(), Data: z.unknown() })
			.safeParse(json);
		if (!response.ok || !body.success || body.data.Code !== 0)
			throw new AppError(
				"account_upstream",
				"无法读取知乎收藏，请检查授权和接口额度。",
				502,
			);
		return body.data.Data;
	}

	app.get("/api/account/favorites", async (c) => {
		const data = await zhihuUserData(current(c), "favlists", { Limit: "50" });
		const folders = z
			.object({
				Items: z.array(
					z.object({
						UrlToken: z.union([z.string(), z.number().int()]).transform(String),
						Title: z.string(),
						Url: z.string(),
					}),
				),
			})
			.parse(data);
		return c.json({ folders: folders.Items });
	});

	app.get("/api/account/favorites/:folderId", async (c) => {
		const id = questionId.safeParse(c.req.param("folderId"));
		const offset = z
			.string()
			.regex(/^\d{1,20}$/)
			.safeParse(c.req.query("offset") ?? "0");
		if (!id.success || !offset.success)
			throw new AppError("invalid_request", "收藏夹或分页参数无效。", 400);
		const data = await zhihuUserData(current(c), "favlist_contents", {
			FavlistUrlToken: id.data,
			Limit: "50",
			Offset: offset.data,
		});
		const result = z
			.object({
				Items: z.array(
					z.object({
						ContentType: z.string(),
						Url: z.string(),
						Title: z.string(),
					}),
				),
				Paging: z.object({
					IsEnd: z.boolean(),
					NextOffset: z
						.union([z.string(), z.number().int()])
						.transform(String)
						.optional(),
				}),
			})
			.parse(data);
		if (
			!result.Paging.IsEnd &&
			(!result.Paging.NextOffset ||
				!/^\d{1,20}$/.test(result.Paging.NextOffset) ||
				BigInt(result.Paging.NextOffset) <= BigInt(offset.data))
		)
			throw new AppError("account_upstream", "收藏夹分页信息不完整。", 502);
		return c.json({
			items: result.Items,
			nextOffset: result.Paging.IsEnd ? null : result.Paging.NextOffset,
		});
	});

	app.get("/api/account/history", (c) =>
		c.json({ items: history.list(current(c).profile.hash_id) }),
	);
	app.put("/api/account/history/:questionId", async (c) => {
		const session = current(c);
		const id = questionId.safeParse(c.req.param("questionId"));
		const body = z
			.object({
				entry: z
					.object({
						questionId,
						analyzedAt: z.number().int().positive(),
						result: z.record(z.string(), z.unknown()),
					})
					.passthrough(),
				chat: z.record(z.string(), z.unknown()).optional(),
			})
			.safeParse(await c.req.json().catch(() => undefined));
		if (!id.success || !body.success || body.data.entry.questionId !== id.data)
			throw new AppError("invalid_request", "分析记录无效。", 400);
		history.saveAnalysis(session.profile.hash_id, id.data, body.data.entry);
		if (body.data.chat)
			history.saveConversation(
				session.profile.hash_id,
				id.data,
				body.data.chat,
			);
		return c.json({ ok: true });
	});

	return { current };
}
