# 脚本镜移植验证报告（2026-12-22）

- 模板目录：`/Users/wl/Desktop/job/learn/video_buddy/canvas-studio/skills/canvas-studio-creation/references/code-video-3d-templates`
- 上游 checkout：`/Users/wl/Desktop/job/learn/explainer-video`（HEAD `54a75ec737d3f184998b5efeff1e823d6253c048`）
- 无头 Chrome：`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`（1920×1080 DPR=1）
- 采样时刻：0% / 20% / 40% / 60% / 80% / 95%（按各模板时长换算）
- 判定：Canvas 2D 必须 PNG sha256 逐字节相等；WebGL 若不等允许 maxDelta ≤ 2 且差异像素占比 ≤ 0.05%
- 汇总：**5/5 通过**（Canvas 2D 4 · WebGL 1）

## ev-astrum-space-odyssey · WebGL ✅

- 文件：`ev-astrum-space-odyssey.html`（42544B · sha256 `6286b86263ac8740…`）· 时长 24s @30fps
- 渲染器：Google Inc. (Apple) / ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)
- 逐帧 seek 耗时（移植 / 上游）：10.13ms / 20.5ms 均值（max 30.8ms / 33.8ms）· JS 堆峰值 6.51MB

| # | 时刻 t | 移植 vs 上游 | 像素差 | 耗时（移植 / 上游） |
|---|---|---|---|---|
| 1 | 0s | ✅ 一致 | 0（sha256 相等） | 1.8ms / 24.9ms |
| 2 | 4.8s | ✅ 一致 | 0（sha256 相等） | 2.5ms / 14.6ms |
| 3 | 9.6s | ✅ 一致 | 0（sha256 相等） | 30.8ms / 20.1ms |
| 4 | 14.4s | ✅ 一致 | 0（sha256 相等） | 4ms / 13.5ms |
| 5 | 19.2s | ✅ 一致 | 0（sha256 相等） | 8ms / 16.1ms |
| 6 | 22.8s | ✅ 容差内 | 60 px · maxDelta 1 · 占比 0.00002894 | 13.7ms / 33.8ms |

- 同帧幂等（t1=8.4s → t2=18s → t1）：✅ sha256 相等
- 时长映射 · 缩短：`data-shot-seconds=12` 时 `renderAt(4.8)` 命中 9.6s 帧 → ✅
- 时长映射 · 拉长：`data-shot-seconds=36` 时 `renderAt(21.6)` 命中 14.4s 帧 → ✅
- 拼版图：[sheet-ev-astrum-space-odyssey.jpg](sheet-ev-astrum-space-odyssey.jpg)

## ev-clean-vector-explainer · Canvas 2D ✅

- 文件：`ev-clean-vector-explainer.html`（44141B · sha256 `f688f1f7e56cf310…`）· 时长 24s @30fps
- 渲染器：Google Inc. (Apple) / ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)
- 逐帧 seek 耗时（移植 / 上游）：16.85ms / 16.73ms 均值（max 33.1ms / 27.5ms）· JS 堆峰值 2.66MB

| # | 时刻 t | 移植 vs 上游 | 像素差 | 耗时（移植 / 上游） |
|---|---|---|---|---|
| 1 | 0s | ✅ 一致 | 0（sha256 相等） | 33.1ms / 27.5ms |
| 2 | 4.8s | ✅ 一致 | 0（sha256 相等） | 27.8ms / 26.1ms |
| 3 | 9.6s | ✅ 一致 | 0（sha256 相等） | 10.3ms / 22.7ms |
| 4 | 14.4s | ✅ 一致 | 0（sha256 相等） | 8.1ms / 14ms |
| 5 | 19.2s | ✅ 一致 | 0（sha256 相等） | 15.5ms / 4.7ms |
| 6 | 22.8s | ✅ 一致 | 0（sha256 相等） | 6.3ms / 5.4ms |

- 同帧幂等（t1=8.4s → t2=18s → t1）：✅ sha256 相等
- 时长映射 · 缩短：`data-shot-seconds=12` 时 `renderAt(4.8)` 命中 9.6s 帧 → ✅
- 时长映射 · 拉长：`data-shot-seconds=36` 时 `renderAt(21.6)` 命中 14.4s 帧 → ✅
- 拼版图：[sheet-ev-clean-vector-explainer.jpg](sheet-ev-clean-vector-explainer.jpg)

## ev-empire-territory-timelapse · Canvas 2D ✅

- 文件：`ev-empire-territory-timelapse.html`（48768B · sha256 `eff2cc22fcc3bef2…`）· 时长 24s @30fps
- 渲染器：Google Inc. (Apple) / ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)
- 逐帧 seek 耗时（移植 / 上游）：14.02ms / 14.18ms 均值（max 25.9ms / 27.1ms）· JS 堆峰值 4.99MB

| # | 时刻 t | 移植 vs 上游 | 像素差 | 耗时（移植 / 上游） |
|---|---|---|---|---|
| 1 | 0s | ✅ 一致 | 0（sha256 相等） | 25.9ms / 27.1ms |
| 2 | 4.8s | ✅ 一致 | 0（sha256 相等） | 15.3ms / 10.4ms |
| 3 | 9.6s | ✅ 一致 | 0（sha256 相等） | 11.7ms / 14.5ms |
| 4 | 14.4s | ✅ 一致 | 0（sha256 相等） | 3.3ms / 6.7ms |
| 5 | 19.2s | ✅ 一致 | 0（sha256 相等） | 13.5ms / 14.5ms |
| 6 | 22.8s | ✅ 一致 | 0（sha256 相等） | 14.4ms / 11.9ms |

- 同帧幂等（t1=8.4s → t2=18s → t1）：✅ sha256 相等
- 时长映射 · 缩短：`data-shot-seconds=12` 时 `renderAt(4.8)` 命中 9.6s 帧 → ✅
- 时长映射 · 拉长：`data-shot-seconds=36` 时 `renderAt(21.6)` 命中 14.4s 帧 → ✅
- 拼版图：[sheet-ev-empire-territory-timelapse.jpg](sheet-ev-empire-territory-timelapse.jpg)

## ev-kurzgesagt-cosmos · Canvas 2D ✅

- 文件：`ev-kurzgesagt-cosmos.html`（49024B · sha256 `59bd55ef8be112c2…`）· 时长 24s @30fps
- 渲染器：Google Inc. (Apple) / ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)
- 逐帧 seek 耗时（移植 / 上游）：9.15ms / 6.97ms 均值（max 19.3ms / 16.9ms）· JS 堆峰值 2.73MB

| # | 时刻 t | 移植 vs 上游 | 像素差 | 耗时（移植 / 上游） |
|---|---|---|---|---|
| 1 | 0s | ✅ 一致 | 0（sha256 相等） | 19.3ms / 16.9ms |
| 2 | 4.8s | ✅ 一致 | 0（sha256 相等） | 8ms / 7.3ms |
| 3 | 9.6s | ✅ 一致 | 0（sha256 相等） | 3ms / 3.9ms |
| 4 | 14.4s | ✅ 一致 | 0（sha256 相等） | 16.3ms / 5.7ms |
| 5 | 19.2s | ✅ 一致 | 0（sha256 相等） | 3.9ms / 5.4ms |
| 6 | 22.8s | ✅ 一致 | 0（sha256 相等） | 4.4ms / 2.6ms |

- 同帧幂等（t1=8.4s → t2=18s → t1）：✅ sha256 相等
- 时长映射 · 缩短：`data-shot-seconds=12` 时 `renderAt(4.8)` 命中 9.6s 帧 → ✅
- 时长映射 · 拉长：`data-shot-seconds=36` 时 `renderAt(21.6)` 命中 14.4s 帧 → ✅
- 拼版图：[sheet-ev-kurzgesagt-cosmos.jpg](sheet-ev-kurzgesagt-cosmos.jpg)

## ev-teded-editorial-cutout · Canvas 2D ✅

- 文件：`ev-teded-editorial-cutout.html`（46274B · sha256 `1049ec875aa3dd87…`）· 时长 24s @30fps
- 渲染器：Google Inc. (Apple) / ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)
- 逐帧 seek 耗时（移植 / 上游）：11.82ms / 12.1ms 均值（max 29.3ms / 16.6ms）· JS 堆峰值 3.15MB

| # | 时刻 t | 移植 vs 上游 | 像素差 | 耗时（移植 / 上游） |
|---|---|---|---|---|
| 1 | 0s | ✅ 一致 | 0（sha256 相等） | 29.3ms / 16.6ms |
| 2 | 4.8s | ✅ 一致 | 0（sha256 相等） | 4.5ms / 3.1ms |
| 3 | 9.6s | ✅ 一致 | 0（sha256 相等） | 10.2ms / 13.9ms |
| 4 | 14.4s | ✅ 一致 | 0（sha256 相等） | 18.2ms / 9.7ms |
| 5 | 19.2s | ✅ 一致 | 0（sha256 相等） | 3.9ms / 15.1ms |
| 6 | 22.8s | ✅ 一致 | 0（sha256 相等） | 4.8ms / 14.2ms |

- 同帧幂等（t1=8.4s → t2=18s → t1）：✅ sha256 相等
- 时长映射 · 缩短：`data-shot-seconds=12` 时 `renderAt(4.8)` 命中 9.6s 帧 → ✅
- 时长映射 · 拉长：`data-shot-seconds=36` 时 `renderAt(21.6)` 命中 14.4s 帧 → ✅
- 拼版图：[sheet-ev-teded-editorial-cutout.jpg](sheet-ev-teded-editorial-cutout.jpg)

> 说明：`docs/evidence/**` 已由 `dsh-plugin-desktop/package.json` 的 `files` 排除，不进安装包。
