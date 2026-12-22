# 脚本驱动镜模板（从 explainer-video 移植，1 个）

> **这是什么**：`scripts/ev-port-shot.mjs` 从 [doorlessai/explainer-video](https://github.com/doorlessai/explainer-video)（MIT）的
> 风格示例里**机械移植**出来的单文件脚本镜模板（`manifest.json` 的 `origin: "ported"`）。
> 和隔壁 [`code-video-templates/`](../code-video-templates/README.md)（CSS `@keyframes` + `data-bind` 的声明式页面）
> 不是一类：这些模板自带一段内联 `<script>`，走 web-native 的 **3D 脚本镜契约**
> （`body[data-wn-three]` + `window.__wn3d = { buildReady, renderAt(t) }`），由宿主下发时注入
> `assets/lib/three.iife.js` 与 seek runtime，按帧调用 `renderAt(t)`。
>
> **什么时候用**：画面必须是程序化逐帧绘制（矢量科普场景、粒子、3D、着色器）、CSS 做不出同等观感时。
> 契约与硬禁先读 [`web-native-authoring.md`](../web-native-authoring.md) §2.5；`code-video-planning.md` §0.2
> 的「不要硬套文字模板」同样适用——能走 CSS 模板/自写 DOM 的镜不用上脚本。

## 选型表

| # | 文件 | 来源（上游 commit） | 画幅 / 时长 | 画面与动效 | 适合场景 | 适合位置 | 动效强度 | 家族 | 完整镜 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `ev-kurzgesagt-cosmos.html` | `kurzgesagt-cosmos`（`54a75ec7`） | 1920×1080 / 24s @30fps | 纯 Canvas 2D 程序化矢量插画：白光束穿过晶体 → 折射 → 色散成七色光谱；5 章字幕轨 | 整段概念讲解 / 视觉风格强的完整镜 | 钩子 / 中段 / 收尾 | 强 | scene-3d | 是 |

> 文案**不是** `data-bind` 槽位：这页的标题/章节/数字全写在脚本里（英文原稿）。它适合当「整段风格模板」直接渲，
> 或复制脚本源码改字后再用生成器重打（`data.json` 不需要传）。因此预检里 **WN-07 会有一条 warning——这是预期**，
> 不阻断渲染；其它规则必须 error 0。

## 一分钟用法（真实链路）

1. 读 [`ev-kurzgesagt-cosmos.html`](./ev-kurzgesagt-cosmos.html)，整份 HTML（含 `<script>`）作为 `html` 参数传给
   `web_write_shot_html({ shotId, html })`。
   - **不要**再传 `script` 参数，也不要把 `<script>` 抽出来塞进 `script` 参数：脚本已经在页内且自己声明了 `data-wn-three`。
   - **不要**自己引 three.js：宿主 `route.ts` 检测到 `data-wn-three` 会先内联注入 `three.iife.js`（`window.THREE`）。
2. 预检回执：应只有 `WN-07`（无 data-bind）一条 warning；`WN-02 / WN-10` 必须 PASS。
3. 三帧预览核对构图 → `web_render_shot({ shotId, quality: "high" })` 出镜；多镜用 `web_render_timeline` 拼片。
4. 改镜长：`data-shot-seconds` 可以直接改（或由 TTS 回写自动改），页内 `renderAt` 会把 `[0, 镜长]` **等比映射**到
   原 24s 场景（`sceneT = t × 24 / 镜长`）；不改这个映射就会只播前几秒。等比压缩后语速观感需出帧/听感复核。

## 来源与可复现

生成器：`node canvas-studio/scripts/ev-port-shot.mjs --slug kurzgesagt-cosmos`（`--check` 只重算比对不写盘）。
默认上游 checkout 在 `<仓库根>/../explainer-video`，或 `--source <dir>` / `EXPLAINER_VIDEO_DIR`。

生成器做的事（每条都登记在 `manifest.json` 的 `patches` 与 HTML 文件头）：

1. 抽 demo 的 `<script type="module">`：`three` 导入改写为解构 `window.THREE`、`/core/runtime/*` 改相对路径，
   esbuild 打成 IIFE（`chrome100` + `safari16`，minify，`legalComments: none`）。
2. `new ExplainerStage({ ... })` 追加 `capture: true`（关播放器 HUD/自适应缩放，1:1 逻辑画幅）。
3. `stage.js`：`start()` 只保留 `renderCallback` 绑定与首帧 `seekTo(0)`，**删掉自带 rAF 播放循环**（WN-02）。
4. `stage.js` / `player.js`：`currentTime` 字段改名 `__evT`——它是 runtime 自带时间字段，保留原名会撞
   WN-10 对作者脚本 `*.currentTime =` 的静态拦截（误报）。
5. 追加 `window.__wn3d = { buildReady: Promise.resolve(), renderAt(t) { 按 data-shot-seconds 等比映射 → stage.seekTo } }`。

产物级硬闸：bundle 若含 `requestAnimationFrame` / `Math.random` / `Date.now` / `performance.now` / `setInterval` /
`setTimeout` / `.currentTime` / ESM `import|export` / `</script` 之一，生成器直接拒绝生成。
上游参与移植的路径有未提交改动时也拒绝（来源必须对得上 commit）。上游许可全文随目录：
[`LICENSE-explainer-video.txt`](./LICENSE-explainer-video.txt)（MIT，Copyright (c) 2026 Crazy Mei）。

## 已验证（2026-12-22，本机无头 Chrome，1920×1080）

- **与上游 demo 逐字节一致**：按上游 STYLE.md 的抽帧时刻 t = 2.0 / 6.7 / 10.25 / 14.25 / 16.9 / 22.0s，
  逐帧截图 **sha256 全等**（0 像素差，6/6）。证据见
  `docs/evidence/ev-port-kurzgesagt-cosmos-2026-12-22/`。
- **同帧幂等**：渲 t=10.25 → t=2.0 → 回 t=10.25，两次 PNG sha256 相同。
- **时长映射**：`data-shot-seconds="8"` 时 `renderAt(2.0)` 与上游 6.0s 帧逐字节一致。
- **静态预检**：`runPreflight` error 0，warning 仅 WN-07；`tests/code-video-3d-templates.test.mjs` 3 条守 manifest 哈希、
  预检、契约与禁用项。

## 已知边界（这批不做，别误当成能力）

- **没有 data-bind**：文案是英文脚本常量，改文案需改源码重打（P1 可做文本注入约定）。
- **字体未随包**：canvas 用 `Inter, -apple-system, "PingFang SC", "Noto Sans SC", sans-serif` 系统回退。同机逐帧确定，
  跨机字形可能不同；要跨机像素一致得接随包 Noto（与 CSS 模板同款）。
- **只有 16:9**：`ExplainerStage` 支持 `?aspect=9:16`，但模板里画幅固定在 `1920×1080`，竖屏未验。
- **不接 `code-video-check.mjs`**：该工具的模板配额/空拍/母题/关键帧检查按 CSS `@keyframes` 与 `data-bind` 解析，
  对 canvas 脚本镜不适用（会被当作「无动画静态页」或误报）；脚本镜当前靠预检 + 抽帧 + 真机验收。
- **音频事件未映射**：上游 `events`（12 个 sfx 时刻）未落到我们的音效轨；旁白/混音仍走 `tts_narration` + `web_render_timeline`。
- **未做产品内真机验收**：Electron 的 `web_preview_open` 三帧 / `web_render_shot` 清晰度仍需用户按验收步骤实跑确认。
