# 知乎观点导航 Zhihu Viewpoint Navigator

A Chrome side panel for Zhihu question pages. It samples up to 30 answer summaries from the Zhihu Open API, has one DeepSeek call classify the question (viewpoints, recommendations, methods, experiences, or explanations), write its own calibrated judgment, and group the answers, linking every sentence back to the original answers. Results are kept per question for the browser session, so switching tabs never loses them.

## Setup

Requires Node.js 22+ and Chrome 142+.

```bash
npm install
cp .env.example .env   # fill in ZHIHU_ACCESS_SECRET and DEEPSEEK_API_KEY
npm start              # http://localhost:8787
```

| Variable                   | Purpose                                                            |
| -------------------------- | ------------------------------------------------------------------ |
| `ZHIHU_ACCESS_SECRET`      | Zhihu Open API Access Secret (`question_discovery` quota)          |
| `DEEPSEEK_API_KEY`         | DeepSeek API key                                                   |
| `ANALYZE_MODEL`            | DeepSeek model, `deepseek-flash` (default) or `deepseek-v4-pro`    |
| `ANALYZE_REASONING_EFFORT` | DeepSeek thinking: `none` (default, off), `low`, `high`, or `max`  |
| `PORT`                     | Backend port, default `8787`                                       |
| `ALLOWED_QUESTION_IDS`     | Comma-separated question IDs the backend accepts; unset allows any |
| `ANALYZE_FIXTURE`          | Path to a fixture response; skips Zhihu and the model              |

To try the UI without credentials, run `ANALYZE_FIXTURE=fixtures/demo-analysis.json npm start`. The panel labels fixture results as sample data.

## Load the extension

1. Open `chrome://extensions`, enable Developer mode, and click **Load unpacked**.
2. Select the `extension/` folder.
3. Open a Zhihu question and click **打开侧边栏** on the prompt (or the extension icon), then click **分析这道题**. Each question tab keeps its own panel, which hides on other tabs. Tick **在知乎问题页自动打开侧边栏** to open it on your first click on any question page.

For a backend other than `http://localhost:8787`, change `API_BASE` in `extension/config.js` and `host_permissions` in `extension/manifest.json`.

## Demo question

[年轻人还有必要买房吗？](https://www.zhihu.com/question/386853553). On a public backend, set `ALLOWED_QUESTION_IDS=386853553`.

## Development

```bash
npm run check    # Biome lint + format check
npm run format   # apply fixes
npm test         # node:test
npm run package  # dist/extension.zip
```
