# 脚本驱动镜模板（从 explainer-video 移植，1 个）

> **这是什么**：`scripts/ev-port-shot.mjs` 从 [doorlessai/explainer-video](https://github.com/doorlessai/explainer-video)（MIT）的
> 风格示例里**机械移植**出来的单文件脚本镜模板（`manifest.json` 的 `origin: "ported"`）。
> 和隔壁 [`code-video-templates/`](../code-video-templates/README.md)（CSS `@keyframes` + `data-bind` 的声明式页面）
> 不是一类：这些模板自带一段内联 `<script>`，走 web-native 的 **3D 脚本镜契约**
> （`body[data-wn-three]` + `window.__wn3d = { buildReady, renderAt(t) }`），由宿主下发时注入
> `assets/lib/three.iife.js` 与 seek runtime，按帧调用 `renderAt(t)`。
>
> **什么时候用**：画面必须是程序化逐帧绘制（矢量科普场景、粒子、3D、着色器）、CSS 做不出同等观感时。
> 契约与硬禁先读 [`web-native-authoring.md`](../web-native-authoring.md) §2.5；`code-video-planning.md` §0 的
> 整片母题与配额纪律同样适用——能走 CSS 模板/自写 DOM 的镜不用上脚本。

## 选型表

| # | 文件 | 来源（上游 commit） | 画幅 / 时长 | 画面与动效 | 适合场景 | 适合位置 | 动效强度 | 家族 | 完整镜 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `ev-kurzgesagt-cosmos.html` | `kurzgesagt-cosmos`（`54a75ec7`） | 1920×1080 / 24s @30fps | 纯 Canvas 2D 程序化矢量插画：白光束穿过晶体 → 折射 → 色散成七色光谱；5 章字幕轨（高饱和扁平矢量科普） | 整段概念讲解 / 视觉风格强的完整镜 | 钩子 / 中段 / 收尾 | 强 | scene-3d | 是 |

> 文案**不是** `data-bind` 槽位：这页的标题/章节/数字全写在脚本里（英文原稿）。它适合当「整段风格模板」直接渲，
> 或复制脚本源码改字后再用生成器重打（`data.json` 不需要传）。因此预检里 **WN-07 会有一条 warning——这是预期**，
> 不阻断渲染；其它规则必须 error 0。

## 一分钟用法（唯一推荐路径）

```text
node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d --keyword 光谱
  → web_write_shot_html({ shotId: "S1-Sh1", template: "ev-kurzgesagt-cosmos" })
  → 回执：模板名/来源/最终 data-shot-seconds/预检逐条（error 0，WN-07 warning 预期，WN-02/WN-10 PASS）
  → web_preview_open({ shotId, atFrame }) 三帧核对构图 → web_render_shot({ shotId, quality: "high" })
```

1. **先查选型工具再写**：`list-web-templates.mjs --kind 3d [--keyword <题材>] [--position hook] [--json]` 只读、无副作用。
   不要凭文件名猜，也不要把模板 HTML 读进上下文。
2. **只传 `template`**：Host 按 `catalog.json` 白名单读取模板、把 `body[data-shot-seconds]` 写成故事板当前镜长
   （TTS 实测回写的权威值；缺省不传 `shotSeconds`），后续写盘/预检/回执与手写 HTML 走同一套路径。
   - **不要传 `html` / `script` / `dataJson`**：与 `template` 互斥（模板已自带整份 HTML + 内联脚本 + `data-wn-three`，没有 `data-bind`）。
   - **不要传 `@file:` / 不要 shell `cp` 模板**：`@file:` 被直接拒收；绕过写入工具就拿不到预检回执与阶段交付。
   - **不要自己引 three.js**：宿主检测 `data-wn-three` 会先内联注入 `three.iife.js`（`window.THREE`）。
3. **预检回执**：应只有 `WN-07`（无 data-bind）一条 warning；`WN-02 / WN-10` 必须 PASS；`error` 必须为 0。
4. **三帧预览必须真看**：`web_preview_open` 首/中/末帧，确认无黑屏、无裁切、英文标签不违和，再定稿 `web_render_shot({ shotId, quality: "high" })`
   （缺省就是 high，**不要先 draft**）；多镜用 `web_render_timeline` 拼片。
5. **改镜长**：只改 `data-shot-seconds`（TTS 回写或重新走 `web_write_shot_html` 缺省取故事板镜长）；页内 `renderAt` 把
   `[0, 镜长]` **等比映射**到模板原场景（如原 24s → 20s 时 `sceneT = t × 24 / 20`），不截断；改完重新走 写入 → 预览 → 渲染。

### 自然语言选型（用户只描述内容）

| 用户说法（示例） | 可用模板方向 |
|---|---|
| “用 20 秒讲清楚白光为什么能分出彩虹 / 扁平矢量科普风” | `ev-kurzgesagt-cosmos`（高饱和扁平矢量科普） |
| “讲一个心理/习惯/认知机制，风格干净点” | 查 `--kind 3d --keyword 矢量` 候选；目录没有就用 CSS 模板或自写 |
| “做个 3D 剖面 / 历史地图 / 深空 / 产品发布” | 先用 `list-web-templates.mjs --kind 3d --keyword <题材>` 看现有候选；**目录里没有就不要硬套**，按 `web-native-authoring.md` §2.2 通用配方自写 |

### 整片配额纪律（与 CSS 模板混排）

- 脚本镜模板按 **1 种模板**计入整片模板种类（与 CSS 模板同一个配额池，见 `code-video-planning.md` §0.2）；
- **相邻两镜不连续使用两份强视觉 3D 脚本模板**；同一模板全片最多 2 镜；
- 与 CSS 模板镜混排时，保持底色 / 字体 / 节奏连续点（脚本镜自带深色或高饱和底时，相邻镜在母题表里交代过渡）；
- **首轮 `code-video-check.mjs` 不解析脚本镜**：它按 CSS `@keyframes` / `data-bind` 解析 canvas 页，不会给脚本镜计配额、也不为它背书；
  脚本镜靠写入回执 + 三帧预览 + 抽帧评审 + 真机验收守门（目录到 8–12 个后再评估接机器配额检查）。

## 来源与可复现

目录元数据两处：`catalog.json`（人工选型字段 SSOT：中文名 / 题材 / 位置 / 强度 / 风险 / 缩略图）与
`manifest.json`（生成器产物：上游来源、runtime 哈希、补丁、bundle 哈希）。模板由
`node canvas-studio/scripts/ev-port-shot.mjs --slug <上游 slug> --out <模板目录>` 生成，`--all` 按 `catalog.json` 重建，
`--check` / `--check-all` 只重算比对不写盘；默认上游 checkout 在 `<仓库根>/../explainer-video`（或 `--source <dir>` / `EXPLAINER_VIDEO_DIR`）。

生成器做的事（每条都登记在 `manifest.json` 的 `patches` 与 HTML 文件头）：

1. 抽 demo 的 `<script type="module">`：`three` 导入改写为解构 `window.THREE`（全局 shim，**不打包第二份 three**，为 0B）、
   `/core/runtime/*` 改相对路径；白名单内 `three/examples/jsm/**` addons 以源码打入并登记路径 + sha256；
   esbuild 打成 IIFE（`chrome100` + `safari16`，minify，`legalComments: none`）。
2. 静态解析 demo 的 `duration` / `fps`（常量、简写、缺省 fps=30；解析不出直接报错，不执行上游代码）。
3. `new ExplainerStage({ ... })` 追加 `capture: true`（关播放器 HUD/自适应缩放，1:1 逻辑画幅）。
4. `stage.js`：`start()` 只保留 `renderCallback` 绑定与首帧 `seekTo(0)`，**删掉自带 rAF 播放循环**（WN-02）。
5. `stage.js` / `player.js`：`currentTime` 字段改名 `__evT`——它是 runtime 自带时间字段，保留原名会撞
   WN-10 对作者脚本 `*.currentTime =` 的静态拦截（误报）。
6. runtime 里 `setPixelRatio(1)` 无操作语句按 AST 删去（three 默认 pixelRatio 即 1；其它参数直接报错）——满足 WN-10。
7. 追加 `window.__wn3d = { buildReady: Promise.resolve(), renderAt(t) { 按 data-shot-seconds 等比映射 → stage.seekTo } }`。

产物级硬闸：bundle 若含 `requestAnimationFrame` / `Math.random` / `Date.now` / `performance.now` / `setInterval` /
`setTimeout` / `.currentTime` / ESM `import|export` / `/node_modules/` 残留 / `</script` 之一，生成器直接拒绝生成。
上游参与移植的路径有未提交改动时也拒绝（来源必须对得上 commit）。上游许可全文随目录：
[`LICENSE-explainer-video.txt`](./LICENSE-explainer-video.txt)（MIT，Copyright (c) 2026 Crazy Mei）；
带 three addons 的模板另附 `LICENSE-three.txt`（three.js MIT）。

## 验证与缩略图（开发/CI 工具，不进包）

- `node canvas-studio/scripts/ev-verify-port.mjs --only <name> --out <证据目录>`：读 `manifest.json`，校验上游 HEAD = 登记 commit；
  1920×1080 DPR=1 按 0/20/40/60/80/95% 采样对比上游原 demo 同刻帧（Canvas 2D 必须 PNG sha256 逐字节一致；WebGL 容差
  maxDelta ≤ 2 且差异像素 ≤ 0.05%），并查同帧幂等（t1→t2→t1）与 `data-shot-seconds` 缩短/拉长映射；输出 `report.json` /
  `report.md` / `sheet-<name>.jpg` 拼版图，记录 seek 耗时、JS 堆峰值与 WebGL 渲染器。
- `node canvas-studio/scripts/ev-template-thumbs.mjs [--only <name>]`：抽 4 帧拼 2×2 → 480×270 JPEG 写 `thumbs/<name>.jpg`（10–30KB）。
- `tests/code-video-3d-templates.test.mjs` 遍历 manifest 全部模板：来源/哈希/补丁、预检（error 0 仅 WN-07；WN-02/WN-10 真跑）、
  AST 纯度、禁用项、`catalog.json`↔`manifest.json`↔README 行↔缩略图一致、addons 许可。

### 已出证据

- `ev-kurzgesagt-cosmos`：无头 Chrome 1920×1080 6/6 帧逐字节一致、幂等同帧、时长映射（`data-shot-seconds="8"` 时
  `renderAt(2.0)` 命中上游 6.0s 帧）通过；证据 `docs/evidence/ev-port-verify-2026-12-22/`（`report.json` / `report.md` / 拼版图）。
- 缩略图 `thumbs/ev-kurzgesagt-cosmos.jpg`（480×270 JPEG）。

## 已知边界（这批不做，别误当成能力）

- **没有 data-bind**：文案是英文脚本常量，改文案需改源码重打（首轮不做文本注入）。
- **字体未随包**：canvas 用系统回退字体。同机逐帧确定，跨机字形可能不同；要跨机像素一致得接随包 Noto（与 CSS 模板同款）。
- **只有 16:9**：模板画幅固定 `1920×1080`（传其它 `width`/`height` 直接拒收），竖屏未验。
- **模板名只认白名单**：非法名/路径穿越/未知模板在写盘前拒收，不落半截文件。
- **不接 `code-video-check.mjs`**：脚本镜当前靠写入预检 + 三帧预览 + 抽帧评审 + 真机验收（见上「整片配额纪律」）。
- **音频事件未映射**：上游 `events`（sfx 时刻）未落到我们的音效轨；旁白/混音仍走 `tts_narration` + `web_render_timeline`。
- **未做产品内真机验收**：Electron 的 `web_preview_open` 三帧 / `web_render_shot` 清晰度仍需用户按验收步骤实跑确认。
