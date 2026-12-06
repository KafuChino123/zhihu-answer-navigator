import Anthropic from "@anthropic-ai/sdk";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { AppError } from "./errors.js";
import { groupViewpoints } from "./model.js";
import { fetchAnswerPage } from "./zhihu.js";

const config = loadConfig();

let analyzer;
function getAnalyzer() {
	if (analyzer) return analyzer;
	const secret = config.ZHIHU_ACCESS_SECRET;
	if (!secret) {
		throw new AppError(
			"config",
			"服务端未配置知乎 Access Secret（ZHIHU_ACCESS_SECRET）。",
			503,
		);
	}
	const client = new Anthropic();
	analyzer = {
		fetchPage: (questionId, offset) =>
			fetchAnswerPage(secret, questionId, offset),
		groupViewpoints: (userMessage) =>
			groupViewpoints(client, config.ANALYZE_MODEL, userMessage),
	};
	return analyzer;
}

serve(
	{ fetch: createApp(config, getAnalyzer).fetch, port: config.PORT },
	(info) => {
		const mode = config.ANALYZE_FIXTURE
			? `fixture ${config.ANALYZE_FIXTURE}`
			: `live, model ${config.ANALYZE_MODEL}`;
		console.log(`Listening on http://localhost:${info.port} (${mode})`);
	},
);
