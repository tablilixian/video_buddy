# 2026-12-22 `ev-kurzgesagt-cosmos` 移植模板 · 逐帧对比与幂等证据

> 产物：`skills/canvas-studio-creation/references/code-video-3d-templates/ev-kurzgesagt-cosmos.html`
> （由 `scripts/ev-port-shot.mjs --slug kurzgesagt-cosmos` 生成，代理上游 `doorlessai/explainer-video` @ `54a75ec737d3`）。
> 本目录是**无头 Chrome + CDP 逐帧取证**，不是 Electron 产品内真机验收（真机验收步骤见模板目录 README）。

## 方法

1. 模板本体 + 宿主同款注入：在 `<body>` 开标签后内联 `assets/lib/three.iife.js`
   （与 `src/web-native/route.ts` 的 `data-wn-three` 注入等价），视口 1920×1080、DPR=1。
2. `page.setContent` 加载 → `await window.__wn3d.buildReady` → `window.__wn3d.renderAt(t)` → 截图。
   `pageerror` 监听为 0 条；入口 `__wn3d.renderAt` 与 `window.THREE` 均存在。
3. 对照组：上游原 demo 经它自己的静态服务器打开
   `styles/kurzgesagt-cosmos/demo/index.html?aspect=16:9&capture=1` → `window.seekTo(t)` → 截图。
4. 抽帧时刻取上游 `STYLE.md` 给宿主建议的 6 个检查点：2.0 / 6.7 / 10.25 / 14.25 / 16.9 / 22.0s。

> 工具：`/Users/wl/Desktop/job/learn/explainer-video/node_modules/playwright-core`（仅本机取证用，未加入本仓依赖）
> + 系统 Chrome 无头模式。浏览器合成与字体回退在同机同环境，因此逐字节可比。

## 结果

| 时刻 (s) | 模板 PNG sha256 前 16 位 | 上游 demo 同刻 |
|---|---|---|
| 2.0 | `1430afb594fd343b` | 相等 |
| 6.7 | `1d1e3afa40374284` | 相等 |
| 10.25 | `577602347ed05933` | 相等 |
| 14.25 | `539ed2a81672d572` | 相等 |
| 16.9 | `53a1dead6105eb0c` | 相等 |
| 22.0 | `e9ad2fc63029a8b3` | 相等 |

- **逐字节一致 6/6**：模板输出与上游原 demo 的 PNG 文件 sha256 全部相同（0 像素差）。
- **同帧幂等**：t=10.25 → t=2.0 → 再回 t=10.25，两次 PNG sha256 相同。
- **时长映射**：把 `body[data-shot-seconds]` 改成 `8` 后调 `renderAt(2.0)`（应映到场景 6.0s），
  截图与上游 6.0s 帧 sha256 相同。
- **静态预检**：`runPreflight` error 0 / warning 1（WN-07 无 data-bind，预期）；
  `tests/code-video-3d-templates.test.mjs` 3 条通过。

## 文件

- `sheet.jpg`：6 帧 3×2 拼版审片图
- `frames/ev-kurzgesagt-cosmos-<t>s.jpg`：6 帧原尺寸（1920×1080，JPEG q88；sha 对比用的是无损 PNG 临时件）
