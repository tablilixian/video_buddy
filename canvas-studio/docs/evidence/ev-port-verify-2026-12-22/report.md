# 脚本镜移植验证报告（2026-12-22）

- 模板目录：`/Users/wl/Desktop/job/learn/video_buddy/canvas-studio/skills/canvas-studio-creation/references/code-video-3d-templates`
- 上游 checkout：`/Users/wl/Desktop/job/learn/explainer-video`（HEAD `54a75ec737d3f184998b5efeff1e823d6253c048`）
- 无头 Chrome：`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`（1920×1080 DPR=1）
- 采样时刻：0% / 20% / 40% / 60% / 80% / 95%（按各模板时长换算）
- 判定：Canvas 2D 必须 PNG sha256 逐字节相等；WebGL 若不等允许 maxDelta ≤ 2 且差异像素占比 ≤ 0.05%
- 汇总：**1/1 通过**（Canvas 2D 1 · WebGL 0）

## ev-kurzgesagt-cosmos · Canvas 2D ✅

- 文件：`ev-kurzgesagt-cosmos.html`（49024B · sha256 `59bd55ef8be112c2…`）· 时长 24s @30fps
- 渲染器：Google Inc. (Apple) / ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)
- 逐帧 seek 耗时（移植 / 上游）：8.27ms / 13.9ms 均值（max 24.2ms / 32.1ms）· JS 堆峰值 2.92MB

| # | 时刻 t | 移植 vs 上游 | 像素差 | 耗时（移植 / 上游） |
|---|---|---|---|---|
| 1 | 0s | ✅ 一致 | 0（sha256 相等） | 24.2ms / 32.1ms |
| 2 | 4.8s | ✅ 一致 | 0（sha256 相等） | 3ms / 16.6ms |
| 3 | 9.6s | ✅ 一致 | 0（sha256 相等） | 4ms / 16.4ms |
| 4 | 14.4s | ✅ 一致 | 0（sha256 相等） | 10.3ms / 13.7ms |
| 5 | 19.2s | ✅ 一致 | 0（sha256 相等） | 3.4ms / 1.3ms |
| 6 | 22.8s | ✅ 一致 | 0（sha256 相等） | 4.7ms / 3.3ms |

- 同帧幂等（t1=8.4s → t2=18s → t1）：✅ sha256 相等
- 时长映射 · 缩短：`data-shot-seconds=12` 时 `renderAt(4.8)` 命中 9.6s 帧 → ✅
- 时长映射 · 拉长：`data-shot-seconds=36` 时 `renderAt(21.6)` 命中 14.4s 帧 → ✅
- 拼版图：[sheet-ev-kurzgesagt-cosmos.jpg](sheet-ev-kurzgesagt-cosmos.jpg)

> 说明：`docs/evidence/**` 已由 `dsh-plugin-desktop/package.json` 的 `files` 排除，不进安装包。
