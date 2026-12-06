import { z } from "zod";
import {
	DEFAULT_MODEL,
	DEFAULT_REASONING_EFFORT,
	REASONING_EFFORTS,
} from "../../extension/core/model.js";

/** Treat blank values (e.g. `KEY=` in .env) as unset. */
const optional = z
	.string()
	.trim()
	.optional()
	.transform((value) => value || undefined);

const ConfigSchema = z.object({
	PORT: optional
		.transform((value) => value ?? "8787")
		.pipe(z.coerce.number().int().positive()),
	ZHIHU_ACCESS_SECRET: optional,
	ZHIHU_OAUTH_APP_ID: optional,
	ZHIHU_OAUTH_APP_KEY: optional,
	ZHIHU_OAUTH_REDIRECT_URI: optional,
	HISTORY_DB_PATH: optional.transform(
		(value) => value ?? "data/history.sqlite",
	),
	DEEPSEEK_API_KEY: optional,
	ANALYZE_MODEL: optional.transform((value) => value ?? DEFAULT_MODEL),
	ANALYZE_REASONING_EFFORT: optional
		.transform((value) => value ?? DEFAULT_REASONING_EFFORT)
		.pipe(z.enum(REASONING_EFFORTS)),
	ALLOWED_QUESTION_IDS: optional.transform((value) =>
		value ? new Set(value.split(",").map((id) => id.trim())) : undefined,
	),
	ANALYZE_FIXTURE: optional,
	// Set when a reverse proxy fronts the server, so rate limits key on the
	// client address it forwards.
	TRUST_PROXY: optional.transform((value) => value === "true"),
});

/** @typedef {z.infer<typeof ConfigSchema>} Config */

/** @returns {Config} */
export function loadConfig(env = process.env) {
	return ConfigSchema.parse(env);
}
