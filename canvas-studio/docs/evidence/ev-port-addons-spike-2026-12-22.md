# three addons globalThis shim spike（2026-12-22）

问题：上游 `doorlessai/explainer-video`（MIT，commit `54a75ec737d3`，three@0.170）有 20 个 demo 引用
`/node_modules/three/examples/jsm/**` addons。宿主只按 `data-wn-three` 注入 `assets/lib/three.iife.js`
（全局 `THREE`），模板产物里不能再打包第二份 three。验证「addon 源码打进 IIFE、其 `from "three"`
改由 `globalThis.THREE` 的 ESM shim 提供」能否与上游 demo 逐帧一致。

## 做法

- `scripts/ev-port-shot.mjs` 新增 esbuild 插件：`three` 与 `/node_modules/three/build/three.module.js`
  解析到虚拟模块 `ev-three:three-shim`（从上游 `three.module.js` 导出表生成 `export const X = T.X`）；
  `/node_modules/three/examples/jsm/**` 只放行白名单 4 个 addon（`RoundedBoxGeometry`、`RoomEnvironment`、
  `MarchingCubes`、`BufferGeometryUtils`），resolve 到上游真实文件一起 bundle，其内 `from "three"` 仍走 shim；
  构建期校验 metafile 输入集合（禁止出现上游 `three.module.js`、禁止未登记输入）。
- 无头 Chrome（系统 Chrome + playwright-core，1920×1080 DPR=1，与上游 `core/render/browser.mjs` 同 flags：
  `--no-sandbox --disable-dev-shm-usage --enable-webgl --ignore-gpu-blocklist --use-gl=angle
  --font-render-hinting=none --hide-scrollbars --mute-audio`）分别渲染移植模板（宿主同款注入
  `three.iife.js` 后 `window.__wn3d.renderAt(t)`）与上游原 demo（`?aspect=16:9&capture=1` +
  `window.seekTo(t)`），每个模板 3 个时刻，比较整页 PNG sha256 与像素差。

## 结果（4/4 addon 组可用）

| 模板 slug | 用到的 addon | 时刻 | PNG sha256 | 像素差 |
|---|---|---|---|---|
| `macbook-3d-showcase` | `RoomEnvironment` + `RoundedBoxGeometry` | 0.5 / 7 / 16s | 3/3 全等 | 0 |
| `cellular-bio-3d` | `MarchingCubes` | 0.5 / 8.4 / 19.2s | 3/3 全等 | 0 |
| `aviation-design-chronicle` | `RoundedBoxGeometry` + `BufferGeometryUtils` | 0.5 / 8.4 / 19.2s | 3/3 全等 | 0 |
| `ai-automation-pipeline` | `RoomEnvironment` + `RoundedBoxGeometry` | 0.5 / 7 / 16s | 3/3 不等 | 5–14 像素差 1/255（玻璃/透明体局部） |

`ai-automation-pipeline` 复测：移植产物 3 次连续渲染 sha256 完全一致；上游原 demo 自身 3 次中第 1 次与后
2 次不同（`41ee5a25487e` vs `6559499177f0`），移植产物恒等于后者的 `6559499177f0`。判定为无头
SwiftShader/ANGLE 首次 WebGL 上下文初始化的 1/255 舍入抖动（非 shim 差异），视觉一致（人眼不可辨）。
Stage C 的 WebGL 分支据此按「像素差阈值」而非逐字节 sha256 判定，并记录逐帧差值。

## 结论

- three addons 全局 shim 可行，**不排除 addons 组**；4 个白名单 addon 全部随包可用。
- 用到 addon 的模板随目录附 `LICENSE-three.txt`（上游 `node_modules/three/LICENSE`，MIT，
  Copyright © 2010-2024 three.js authors），manifest 登记每个 addon 路径 + sha256。
- 全量 132 重扫：126 个生成成功（61 → 126），剩余 6 个均为顶层 `await`（`wealth-compounding`、
  `casually-minimal-doodle`、`finance-diorama-3d`、`lemmino-noir-dossier`、`polity-year-morph`、
  `vox-halftone`），按 P0-5 单独立项挂起；126 个产物在 1920×1080 / 20s / 30fps 下全规则预检 error 0
  （仅 WN-07 warning，预期）；产物 `<60KB` 的 104 个，`≥60KB` 的 22 个（最大 `eastory-frontline-map` 350KB）。
