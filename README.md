# 山竹 - 知乎观点导航 Zhihu Answer Navigator

A Chrome side panel for Zhihu question pages. It samples up to 50 answer summaries from the Zhihu Open API, has one DeepSeek call classify the question (knowledge, recommendations, methods, experiences, explanations, evaluations, or stances), write its own calibrated judgment, and group the answers, linking every sentence back to the original answers. Results are kept per question; connecting a Zhihu account saves them beyond the browser session. The panel's home view lists **分析记录**: every question analyzed in this session, and after connecting an account, its saved analyses too, with how many follow-ups each has. Click one to open the question. On a question, the clock button at the top right, between the avatar and the gear, switches to the home view and back.

After a live analysis, open **追问** at the bottom right. Send a message to scroll down to the conversation immediately below the AI judgment. Scroll up at any point to return to the judgment. Follow-ups use the same answer excerpts and link their references to the original answers. Use **引用当前回答** to attach the original answer you are viewing, or select text in the side panel or on the Zhihu page to quote it in your next message. Each question keeps its conversation through **重新分析**; connected accounts can restore it after signing in again.

While **联网搜索** in the composer is on (the default for each question), a follow-up searches the web only when the answers can't settle a checkable fact, such as a figure, policy, date or recent event. Questions of opinion or experience are never searched. The reply first says what the answers cover, then a separate **联网补充** block adds only the missing part. Marks like 网1 follow the text each page supports and open the page in the current tab; the panel stays on the question until the tab returns to Zhihu; **参考网页** lists them. The block appears only once the supplement is complete and DeepSeek has cited pages for it; otherwise it says that nothing citable was found. Later follow-ups can explain what an earlier supplement showed, marked as found on the web earlier, without searching again; a fact it doesn't cover needs a new search. Turn **联网搜索** off to keep a reply to the answers alone.

By default a hosted backend runs the analysis, so readers need no setup. Readers can instead enter their own Zhihu Open Platform Access Secret and DeepSeek API key in the settings (the gear at the panel's top right, or **选项** in the toolbar icon's menu); the extension then calls both services directly. Its **重新分析** reuses the answers it last read, without another Zhihu call. The keys stay in that browser's local storage. Use **设置 → 显示 → 侧栏字号** to set the side panel text size.

## Setup

Requires Node.js 22.13+ and Chrome 142+.

```bash
npm install
cp .env.example .env   # fill in ZHIHU_ACCESS_SECRET and DEEPSEEK_API_KEY
npm start              # http://localhost:8787
```

| Variable                   | Purpose                                                             |
| -------------------------- | ------------------------------------------------------------------- |
| `ZHIHU_ACCESS_SECRET`      | Zhihu Open API Access Secret (`question_discovery` quota)           |
| `DEEPSEEK_API_KEY`         | DeepSeek API key                                                    |
| `ZHIHU_OAUTH_APP_ID`       | Zhihu OAuth application ID                                          |
| `ZHIHU_OAUTH_APP_KEY`      | Zhihu OAuth application key, kept on the backend                    |
| `ZHIHU_OAUTH_REDIRECT_URI` | Registered HTTPS callback ending in `/api/account/callback`         |
| `HISTORY_DB_PATH`          | SQLite account and history file, default `data/history.sqlite`      |
| `ANALYZE_MODEL`            | DeepSeek model, `deepseek-flash` (default) or `deepseek-v4-pro`     |
| `ANALYZE_REASONING_EFFORT` | DeepSeek thinking: `none` (default, off), `low`, `high`, or `max`   |
| `PORT`                     | Backend port, default `8787`                                        |
| `ALLOWED_QUESTION_IDS`     | Comma-separated question IDs the backend accepts; unset allows any  |
| `ANALYZE_FIXTURE`          | Path to a fixture response; skips Zhihu and the model               |
| `TRUST_PROXY`              | `true` behind a reverse proxy, so rate limits use `X-Forwarded-For` |

The backend caches each question's answers and result for an hour and merges concurrent analyses of the same question. **重新分析** runs the model again on the cached answers, without another Zhihu call. The conversation carries on: earlier turns stay for reading, their answer numbers grayed out and no longer opening answers (web links still open), and new follow-ups use the new result. A failed rerun leaves the earlier result in place. When the model's reply fails validation or the connection drops, the analysis asks again, up to 5 times, starting no new try after 2 minutes. Analysis and follow-up requests share a limit of 20 requests per client address every 10 minutes, and at most 5 of them may be **重新分析**. A hosted follow-up uses the cached or saved analysis and calls DeepSeek once, or twice when it searches the web. Without a connected account, an expired analysis needs to be run again before following up.

The avatar beside settings opens the Zhihu account and public favorites. The extension caches the folder list locally for each linked Zhihu account and checks for changes whenever the account dialog opens. A linked account stays signed in across browser and backend restarts until Zhihu authorization expires or the user signs out. The extension stores its session token locally. The backend keeps encrypted sessions, analyses and follow-ups in its SQLite file. Saved analyses are restored when the panel opens for a linked account and can be used for follow-ups. The extension keeps each linked account's analyses and follow-ups separate, including when switching accounts. Keep the database file on persistent server storage. Zhihu authorization must return the original `state`; a callback without it is rejected. The favorites API lists at most 50 folders, and content inside a folder is paginated. Articles and other non-question items can be opened but are not analyzed.

To try the UI without credentials, run `ANALYZE_FIXTURE=fixtures/demo-analysis.json npm start`. The panel labels fixture results as sample data.

## Load the extension

1. Open `chrome://extensions`, enable Developer mode, and click **Load unpacked**.
2. Select the `extension/` folder.
3. Open a Zhihu question and click **打开侧边栏** on the prompt (or the extension icon); the panel analyzes each question it shows. The panel follows you between question pages and closes on other pages. To spare quota, set **自动分析** in settings to analyze only the question the panel opens on; others then wait for **分析这个问题**. Reopen it from the prompt and it returns to where you left each question. Answer links open in the same tab.

The extension uses the self-hosted backend at `https://shanzhu.chiran.top` (nginx proxies `/api/` to Node on port 8787; `TRUST_PROXY=true`). To use a local backend instead, change `API_BASE` in `extension/config.js` and its entry in `host_permissions` in `extension/manifest.json` to `http://localhost:8787`.

The Zhihu, DeepSeek and analysis code lives in `extension/core/` and is shared by the backend and the extension's own-key mode. The extension has no build step; it loads zod from `extension/vendor/zod.js`.

## Demo question

[年轻人还有必要买房吗？](https://www.zhihu.com/question/386853553). On a public backend, set `ALLOWED_QUESTION_IDS=386853553`.

## Development

```bash
npm run check    # Biome lint + format check
npm run format   # apply fixes
npm test         # node:test
npm run vendor   # rebuild extension/vendor/zod.js after upgrading zod
npm run package  # dist/shanzhu-<version>.zip
```

## Release

1. Bump `version` in `extension/manifest.json` and merge to `main`.
2. Tag it: `git tag v0.1.3 && git push origin v0.1.3`. The Release workflow checks that the tag matches the manifest, runs the checks and tests, and publishes a GitHub Release with `shanzhu-<version>.zip`.
3. Within five minutes the server's updater (`deploy/update.mjs`, run by `deploy/shanzhu-update.timer`) picks it up:
   - The website mirrors the ZIP in `download/` and exposes it through `shanzhu-latest.zip` for Developer Mode. The CRX tab serves a separately signed package from a versioned `.bin` URL and saves it with a `.crx` filename. The binary URL prevents Chrome from treating the download as an install request.
   - `package.json`, `package-lock.json`, `server/`, `extension/core/` and `extension/vendor/` are taken from the tag's source, checked, swapped into the backend, and the 宝塔 Node project restarts. If the health check fails, the previous files go back. `.env` and `node_modules` are kept, and dependencies reinstall only when the lockfile changes.

The restarted backend runs in a systemd scope of its own; otherwise systemd would stop it when the updater's run ends.

## Website

The website (shanzhu.chiran.top) lives in `site/`, with the 在线体验 demo in `site/demo/` (`snapshot.json` is a saved analysis of the demo question; its follow-ups call the backend on the same domain). It needs no release: within five minutes of a commit to `site/` on `main`, the updater writes the files into the web root, removes files that a commit deleted, and adds `?v=<commit>` to local script, style and data links so browsers fetch the new copy. It never touches `download/` or `backend/` there. To preview locally, run `python3 -m http.server -d site`; follow-ups need the hosted backend.

On the server, the log is `/www/wwwlogs/shanzhu-update.log`. `systemctl start shanzhu-update` checks now, and `node /opt/shanzhu-update/update.mjs --force` redoes the pages and the latest release.
