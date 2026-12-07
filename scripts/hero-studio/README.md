# 山竹官网动画源工程

这里归档了官网 `7190c51` 版的 Three.js 场景和离线渲染工具。场景用同一套角色和道具完成「蓝盒开盖、狐狸起跳、钻进山竹壳、提灯翻卡」的连续镜头。桌面与手机成片都为 6.8 秒、30 帧/秒，各自取景。

## 本地渲染

在仓库里运行以下命令。环境需要 Node.js 22.13 或更新版本，以及可运行 WebGL 和 H.264 WebCodecs 编码的 Google Chrome。

```bash
cd scripts/hero-studio
npm ci --ignore-scripts
npm run preview
npm run render
```

`npm run preview` 在 `dist/` 生成八张关键帧截图。`npm run render` 在同一个目录写入两条 MP4、两张首帧和两张收尾 WebP。两项命令都接受一个可选的输出目录，例如 `npm run render -- ./dist/review`。

macOS 默认使用「应用程序」里的 Google Chrome。使用其他安装位置时，通过 `CHROME_PATH` 指定 Chrome 的可执行文件路径。

## 从哪里改

- `scene.js` 包含模型、材质、灯光、相机和动作时间线。`frame(seconds)` 负责在给定时刻摆放角色、盒盖、灯笼与卡片。两只前爪通过场景里的目标点跟随提环与卡片。
- `index.html` 是渲染入口。`browser.mjs` 打开独立的无界面 Chrome。`render.mjs` 批量生成关键帧和两种分辨率的成片。
- 桌面输出为 1440 × 900，手机输出为 720 × 880。文件名沿用官网的 `story-desktop`、`story-mobile`，各自有 `-start.webp` 和 `-end.webp`。

渲染输出留在 `dist/`。需要发布新版时，审阅成片后，再把对应的 MP4、首帧和收尾 WebP 成套更新到单独的官网改版分支。当前官网仍用已部署的静态站流程。 [官网目录说明](https://github.com/KafuChino123/zhihu-answer-navigator/blob/main/README.md#website)
