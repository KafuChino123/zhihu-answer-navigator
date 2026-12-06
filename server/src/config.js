import { z } from "zod";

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
	DEEPSEEK_API_KEY: optional,
	ANALYZE_MODEL: optional.transform((value) => value ?? "deepseek-flash"),
	ANALYZE_REASONING_EFFORT: optional
		.transform((value) => value ?? "none")
		.pipe(z.enum(["none", "low", "high", "max"])),
	ALLOWED_QUESTION_IDS: optional.transform((value) =>
		value ? new Set(value.split(",").map((id) => id.trim())) : undefined,
	),
	ANALYZE_FIXTURE: optional,
});

/** @typedef {z.infer<typeof ConfigSchema>} Config */

/** @returns {Config} */
export function loadConfig(env = process.env) {
	return ConfigSchema.parse(env);
}
