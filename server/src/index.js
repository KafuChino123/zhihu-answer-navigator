import { serve } from "@hono/node-server";
import { AppError } from "../../extension/core/errors.js";
import { createAnalyzer } from "../../extension/core/pipeline.js";
import { openAccountStore } from "./account-store.js";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const accountStore = openAccountStore(config.HISTORY_DB_PATH);

let analyzer;
function getAnalyzer() {
	if (analyzer) return analyzer;
	const zhihuAccessSecret = config.ZHIHU_ACCESS_SECRET;
	if (!zhihuAccessSecret) {
		throw new AppError(
			"config",
			"服务端未配置知乎 Access Secret（ZHIHU_ACCESS_SECRET）。",
			503,
		);
	}
	const deepseekApiKey = config.DEEPSEEK_API_KEY;
	if (!deepseekApiKey) {
		throw new AppError(
			"config",
			"服务端未配置 DeepSeek API Key（DEEPSEEK_API_KEY）。",
			503,
		);
	}
	analyzer = createAnalyzer({
		zhihuAccessSecret,
		deepseekApiKey,
		model: config.ANALYZE_MODEL,
		reasoningEffort: config.ANALYZE_REASONING_EFFORT,
	});
	return analyzer;
}

serve(
	{
		fetch: createApp(config, getAnalyzer, { accountStore }).fetch,
		port: config.PORT,
	},
	(info) => {
		const mode = config.ANALYZE_FIXTURE
			? `fixture ${config.ANALYZE_FIXTURE}`
			: `live, model ${config.ANALYZE_MODEL}, reasoning ${config.ANALYZE_REASONING_EFFORT}`;
		console.log(`Listening on http://localhost:${info.port} (${mode})`);
	},
);
