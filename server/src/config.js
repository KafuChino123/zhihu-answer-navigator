import { z } from "zod";

const ConfigSchema = z.object({
	PORT: z.coerce.number().int().positive().default(8787),
	ZHIHU_ACCESS_SECRET: z.string().min(1).optional(),
	ANALYZE_MODEL: z.string().min(1).default("claude-opus-5-5"),
	ALLOWED_QUESTION_IDS: z
		.string()
		.optional()
		.transform((value) =>
			value ? new Set(value.split(",").map((id) => id.trim())) : undefined,
		),
	ANALYZE_FIXTURE: z.string().min(1).optional(),
});

/** @typedef {z.infer<typeof ConfigSchema>} Config */

/** @returns {Config} */
export function loadConfig(env = process.env) {
	return ConfigSchema.parse(env);
}
