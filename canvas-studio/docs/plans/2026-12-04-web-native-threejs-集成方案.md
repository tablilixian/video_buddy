# web-native 路线接入 three.js —— 集成方案（S1 spike 之后）

> 状态：**S0 gate 已过**（2026-12-04 17:52，9/9 连跑 5 次全绿），产品代码零改动；下一步 S1。
> 依据：`/Users/wl/Desktop/job/VideoOut/web-native-3d-spike-20261204/` 的 S1 实跑（2026-12-04 17:11）+ 本仓源码逐条核对。
> 取号：落地前按 `STATUS.md §4.1` 复核 running max（`grep -oE "CV-[0-9]+" docs/STATUS.md | sort -t- -k2 -n | tail -1`），**不预领号**。

---

## 0 结论先说

**能做，但"完整无损移植"要重新定义。**

S1 spike 已证明：真 three.js + 与产品同构的 seek 协议 + 真 `capturePage()` 逐帧抓帧，**同帧连截 0/2,549,760 像素差异，绕一圈回同帧 0 差异，跨大跨度回首帧 0 差异**。逐帧路径压得住 WebGL 残影，这个最大的技术风险已经排除。

但有三件事不能照搬上游，必须说清：

1. **不移植上游运行时代码**。适配器 `skills/hyperframes-mechanics/SKILL.md:14` 明写"本仓没有 `hyperframes` 可执行文件"，`:84` 禁止下载/init。本仓只 vendor 文本（**111 份 md / 952,189 字节**，2026-12-04 实测）。移植的是**协议语义与判据**，不是上游 JS。
2. **不照搬上游的代码形态**。HyperFrames 让页面写 `<script>` 挂 `hf-seek` 监听（`vendor/.../references/runtimes.md:57`），由页面自己驱动时间轴；本仓的时间轴由**下发时注入的 seek runtime 独占**（`route.ts:286` `injectSeekRuntime`），页面脚本再自己挂监听会与它双写 `currentTime`、双发 `wn:ack`。

   ⚠️ **这不是"禁脚本"，别写成禁令**：WN-02 只禁 8 类不确定源与 `rAF`/`setTimeout`/`setInterval`，零不确定源的脚本**实测可通过预检**（`rules/nondeterministic.ts:173-189`；2026-12-04 真跑一个只做纯 DOM 写入的 `<script>` 镜页，WN-02 回执 PASS）。CSP `script-src 'unsafe-inline'` 与 iframe `sandbox="allow-scripts"` 也都放行脚本。`tests/web-native-authoring.test.mjs:96` 的"零 `<script>`"断言**只约束分册里的示例骨架**（防模型照抄坏例子），不约束模型产出的镜页。

   只能移植"纯函数 `renderAt(t)` + 异步 `waitUntil` + 种子化随机"这三条语义，理由是**时间轴归属冲突 + 场景必须由 t 纯函数求值**，不是权限禁令。"允许作者脚本"这条备选已评估、不采纳，理由见 §3.5。
3. **不承诺"完整"的 three.js 能力**。声明式方案覆盖几何体/材质/灯光/相机轨道/程序化动画；自定义 shader、后处理、GLTF、物理模拟一律不做（理由见 §6）。

**S0 真链路探针已于 2026-12-04 17:52 通过（9/9，连跑 5 次）：U1–U7 全部闭合，OBS-1 记为已知现象。方案可进 S1。**

---

## 1 真实约束账（逐条带证据）

这节是方案的地基。**每条都会改变实现选择**，不是背景资料。

| # | 约束 | 证据 | 对方案的影响 |
|---|---|---|---|
| C1 | `.js`/`.mjs` **不在**下发白名单 | `src/web-native/route.ts:49-67` `WEB_NATIVE_CONTENT_TYPES` | 外链 three.module.js 会被 403。要么扩白名单，要么内联注入 |
| C2 | 镜页 CSP 只放行 inline 脚本 | `src/web-native/csp.ts:60` `script-src 'unsafe-inline'`；`style-src`/`font-src` 才带宿主 origin | 外链 `<script src>` 即使下发成功也会被 CSP 拦。内联注入避开这一条 |
| C3 | `connect-src 'none'` | `src/web-native/csp.ts:65` | 模块内部 `fetch`/动态 import 全断；three 不得运行时取资源 |
| C4 | iframe 是 `sandbox="allow-scripts"`、**不给** `allow-same-origin` | `src/web-native/shell-page.ts:134` | opaque origin，`'self'` 匹配不到任何 URL（CSP 文件已实测）；`ACAO: null` 是必需头 |
| C5 | 下发内容锁死在镜页目录，realpath 双侧比对 | `src/web-native/route.ts:237-251` | 包内资源必须像字体一样硬链进镜页目录，不能引用包内路径 |
| C6 | 静态预检扫 `<script src>` 与本地文件存在 | `src/web-native/resources.ts:38`、`rules/media.ts:45-80`（WN-04） | 声明式场景文件要落盘，否则 WN-04 红；注入的 runtime 不在盘上，预检扫不到 |
| C7 | WN-02 扫不确定源，但**外链脚本块整块置空** | `rules/nondeterministic.ts:135-141` `maskInlineLibraries` | 外链 three 不会误报；注入 runtime 也不在扫描面 ⇒ 运行时有"特权"，但要自己守纪律 |
| C8 | WN-02 **只禁不确定源、不禁脚本**；"零 `<script>`"是写作纪律不是门禁 | `rules/nondeterministic.ts:173-189`（实测带无害 `<script>` 的镜页 PASS）；`web-native-authoring.md:62`（纪律）；`tests/web-native-authoring.test.mjs:96`（只查示例骨架） | "能不能写脚本"不是硬约束，"该不该"是工程判断；3D 走声明式是为了避开时间轴冲突（§3.5），不能用"禁令"当理由 |
| C9 | ready 门只看 shell 的 `READY` 标志 | `src/web-native/render-shot.ts:135-147`、`shell-page.ts:96` | runtime 一加载就 post `wn:ready`，**不等 three 初始化**。3D 必须把 ready 推迟到 `buildReady` 之后，否则首帧脏 |
| C10 | ack 判据不校验动画数 | `render-seek.ts:157-186` `judgeSeekAck` | 3D 镜 `animations: 0` 合法，但 `driftMs` 要回 0 而不是 NaN |
| C11 | 逐帧走 BGRA 位图而非 PNG | `render-shot.ts:395` `captureBitmap()` | spike 用 PNG 验证了像素；接产物要再验 BGRA 路径同样稳定 |
| C12 | 分片会重开窗口、重建 WebGL 上下文 | `render-shot.ts:288-306`（降级重建）、`frameRange` 语义 | 每片付一次 shader 编译；3D 镜默认关分片，或把 `buildReady` 纳入每片 load 段 |
| C13 | 体积闸 | `file-size-guard.test.mjs:59` FILE_LIMIT=2400 / FUNC_LIMIT=1200 / **RATCHET_SLACK=0**；skill 四处 40KB | 新逻辑优先独立模块（照 `route.ts` 从 `routes.ts` 抽出的先例），别往大文件塞 |
| C14 | 测试入口唯一 | `yarn test:smoke`（现 4636 条）；禁裸 `node --test` 当验证 | 新增行为断言必须进 smoke，反向变异单跑可另算 |

---

## 2 S0 / S1 已证（2026-12-04 全部跑完）

### S1 spike（repo 外顶层页，PNG 抓帧）

| 判据 | 结果 |
|---|---|
| 同帧连截 | 0 / 2,549,760 像素差异（md5 全等） |
| seek 16→17→30→45→15 回同帧 | 0 差异，**无残影** |
| 15→0 跨大跨度回首帧 | 0 差异 |
| 20 vs 40 不同时间 | 17.2% 像素不同，画面真在动 |
| 目视 | 金属扭结 + 光照正常，无脏帧 |
| 耗时 | 13 帧 / 5s（640×360，无 2x 超采样） |

### S0 真链路探针（`VideoOut/web-native-s0-probe-20261204/`，9/9，连跑 5 次全绿）

**可信度前提**：CSP / shell 桥接 / seek runtime / 注入点全部从产品 `lib/web-native/{csp,shell-page,render-seek}.js` **直接 import 原码**，不是手写简化版。只补了 three IIFE、声明式 3D runtime、本地 server（响应头照抄 `route.ts` 的 `ACAO: null` / CSP / `no-store`）。

| 原未证项 | 结果 | 实测数据 |
|---|---|---|
| U1 opaque iframe 下 WebGL | ✅ | 反打 `parent.document` 被拦、WebGL 上线。**判据修正**：Electron 下 `location.origin` 字面不是 `"null"`（带 host），改用「反打是否被拦」判定——这才是 opaque origin 的真实安全意图 |
| U2 CSP + `ACAO: null` 下 three 加载 | ✅ | `default-src 'none'` + `script-src 'unsafe-inline'` 下 THREE/WebGL 均可用 |
| U3 2x 超采样 | ✅ | 本机 DPR=2：**960×540 DIP → capture 1920×1080**（即 2x）；5 帧 seek + BGRA 抓帧 52–78ms。⚠️ **本方案早先写的「3840×2160 采集」是错的**——2x 屏不需要再翻倍，栈里再乘 2 会变成 4x 直接 ERR_FAILED |
| U4 BGRA 路径幂等 | ✅ | 同帧连截 0 / 8,294,400 字节，sha 全等 |
| U5 `buildReady` 首帧 | ✅ | 3D 首帧 vs 回同帧 0 差异 |
| U6 多窗口 WebGL | ✅ | 双窗口无互扰，回同帧 0/0/0 |
| U7 CSS + 3D 复合帧 | ✅ | 静态叠加层 + 3D canvas 同帧连截 0 差异 |
| 附加：ack 健康 | ✅ | `animations: 0` 合法（C10）；`driftMs: 0`，不是 NaN |
| 附加：目视非空 | ✅ | `visual-f20.png` 真 3D 金属扭结 + 光照，排除「全黑也会 0 差异」的假象 |

### OBS-1 已知现象（不阻塞，必须写进 S4 文档）

带 `@keyframes ... infinite` 的镜，首帧 60 tick warmup 期间 CSS 动画继续推进，与逐帧回同帧差**恒 57600 字节（0.69%）**；去掉无限动画后 5/5 全 0。**这是既有 CSS 路线的行为，不是 3D 引入的**。S4 要在 `web-native-authoring.md` 写明：3D 镜若配无限 CSS 动画，同帧幂等会掉档。

## 3 架构设计

### 3.1 注入方案选型

| 方案 | 改动面 | 风险 | 结论 |
|---|---|---|---|
| A. 扩 `.js` 白名单 + CSP `script-src` 加宿主 origin + 硬链 three.module.js 到镜页 | 动 C1/C2/C5 三处安全面，且 ESM `import` 在 opaque origin 下还要验 CORS | 安全面扩大，回归面大 | 不推荐 |
| **B. 构建期把 three 打成 IIFE（`window.THREE`），下发时按声明内联注入** | 只动 `inject-runtime.ts` / `route.ts` / `render-seek.ts` 三个注入点；C1/C2/C6 全部绕开 | 镜页 HTML 多 **684,853 字节（0.65MB）**（minify 后 esbuild 实测，产物 `assets/lib/three.iife.js`、sha256 `3fd2faf1…`；S0 探针的 1.25MB 是未压缩产物；本地回环加载快，但每镜常驻内存要量） | **推荐** |

方案 B 与现有 seek runtime 的注入模式**完全同构**：文件仍是纯页面、diff 干净、预览与渲染吃同一份下发结果（"预览第 N 帧 = 成片第 N 帧"天然成立）。

### 3.2 数据流

```
agent 写 web_write_shot_html
   ├─ html:  <body data-canvas data-shot-seconds>
   │         <canvas data-wn-three="scene.json">     ← 声明式标记，页内无作者脚本
   └─ scene3d: { geometry, material, lights, camera, timeline }  → 落 scene.json
        ↓ 静态预检 WN-01/02/04/10/11
route.ts 下发时
   ├─ applyBindings(data.json)          （既有）
   ├─ 检测到 data-wn-three → 注入 three IIFE（内联）
   └─ injectSeekRuntime(html, shotId)   （既有，扩展 3D 分支）
        ↓ shell 页 opaque iframe
wn:seek → CSS animations seek → three.renderAt(t) → 双 rAF 门 → wn:ack
        ↓ captureBitmap() BGRA → ffmpeg
```

### 3.3 场景 schema（第一版，刻意收窄）

```json
{
  "version": 1,
  "canvas": "1920x1080",
  "geometry": { "kind": "torusKnot", "params": [0.9, 0.28, 96, 16] },
  "material": { "kind": "standard", "color": "#44aaff", "roughness": 0.35, "metalness": 0.6 },
  "lights": [
    { "kind": "directional", "color": "#ffffff", "intensity": 2.0 },
    { "kind": "ambient", "color": "#404040", "intensity": 1.5 }
  ],
  "camera": { "kind": "perspective", "fov": 50, "position": [0, 0, 5] },
  "timeline": [
    { "target": "mesh.rotation", "axis": "y", "from": 0, "to": 6.2832, "seconds": [0, 2] },
    { "target": "camera.position", "axis": "z", "from": 5, "to": 4.5, "seconds": [0, 2] }
  ],
  "randomSeed": 42
}
```

`geometry.kind` 第一版只收 `box` / `sphere` / `torusKnot` 三种；`material.kind` 只收 `standard` / `basic`。**任何 schema 外的字段一律 WN-10 error**，不静默忽略——静默忽略会让 agent 以为写了 shader 其实没有。

### 3.4 五个关键接线点

| 接线点 | 文件 | 改什么 |
|---|---|---|
| J1 构建产物 | `scripts/build-three-iife.mjs`（新）+ `assets/lib/three.iife.js` | esbuild 把 bench 子工程的 three@0.170 打成 IIFE；产物进包，sha256 进清单 |
| J2 声明识别 + 注入 | `src/web-native/route.ts:269-287` | 读 `scene.json`、校验 schema、注入 three IIFE（在 seek runtime **之前**） |
| J3 runtime 3D 分支 | `src/web-native/render-seek.ts:89` `seekRuntimeScript` | `applyTime` 后调 `window.__wn3d.renderAt(t/1000)`；`buildReady` 门；ack 带 `webgl:true` / `driftMs:0` |
| J4 ready 推迟 | `src/web-native/render-seek.ts:140` 的 `wn:ready` | 有 3D 场景时等 `buildReady` 再 post；无 3D 保持现状 |
| J5 写入 + 回执 | `src/host-tools-web-native.ts:121-185`、`src/web-native/workspace.ts:101` | `web_write_shot_html` 加 `scene3d` 入参落 `scene.json`；回执报场景摘要与预检 |

**不改**：`shell-page.ts`（桥接协议不变）、`render-shot.ts` 的逐帧循环（seek/ack 协议不变）、`encode.ts`、`mux.ts`。这是方案最值钱的地方——**主链路零改动**。

### 3.5 已评估不采纳：允许作者在镜页内联 three.js 脚本

先把事实摆正：**实现层不禁止**。CSP `script-src 'unsafe-inline'`（`csp.ts:60`）放行内联脚本；iframe `sandbox="allow-scripts"`（`shell-page.ts:134`）允许执行；WN-02 只拦 8 类不确定源与 `rAF`/`setTimeout`/`setInterval`（`rules/nondeterministic.ts:173-189`）。2026-12-04 实测：一个只做纯 DOM 写入、零不确定源的 `<script>` 镜页，WN-02 回执 PASS。所以这是**可选项**，评估后不采纳：

| # | 理由 | 证据 / 后果 |
|---|---|---|
| 1 | **时间轴归属冲突** | 注入的 runtime 会 `pause()` 全部动画并写 `currentTime`（`render-seek.ts` 的 `applyTime`）。页面脚本要响应 seek 就得自己监听 `wn:seek`，同一帧被两套逻辑写；要回 ack 就变成一帧两个 ack，`judgeSeekAck` 的 drift 校验失去意义 |
| 2 | **不可预检** | WN-02 只能做字符串模式匹配，判断不了「这个 `renderAt(t)` 是不是纯函数」「闭包里有没有可变状态」。声明式 schema 可以逐字段校验，schema 外一个字段就 error |
| 3 | **改稿 diff 不可读** | 3D 场景嵌在几十行 JS 里，每次调参 diff 都是整块代码；schema 的 diff 是一行 JSON 的数值变化 |
| 4 | **确定性不可控** | LLM 写 `new THREE.WebGLRenderer()` 时爱带 `antialias`（默认 true）、`setPixelRatio`、`alpha`，都会让同帧幂等掉档。声明式把这些参数固定在 runtime 里，作者改不到 |

结论：**协议上能跑，工程上不划算**。将来若真有镜必须自定义 shader，正确的加法是开「受控脚本白名单」（固定 renderer 参数、强制 `buildReady`、禁 `rAF`、只允许白名单 API），不是放开自由脚本。第一版不做。

⚠️ **措辞纪律**：对外、对模型、对用户都不许说「页面不能写脚本」。准确说法是「本路线由注入的 seek runtime 独占时间轴，作者脚本会与它冲突，所以 3D 走声明式」。

---

## 4 分阶段实施

| 阶段 | 做什么 | 通过判据 | 不过怎么办 |
|---|---|---|---|
| **S0 真链路探针** ✅ | 在 repo 外复刻真链路（opaque iframe + 产品原码 CSP/seek runtime + 2x BGRA 抓帧），验 U1–U7 | **2026-12-04 已过：9/9，连跑 5 次全绿**；判据修正见 §2 | 不再阻塞；OBS-1 带入 S4 |
| **S1 IIFE 产物** | 加 `scripts/build-three-iife.mjs`，产物 + sha256 清单；门禁验产物存在且 sha 对 | 构建可复现，`--check` 绿 | 换内联策略（把 three 源码直接拼进 runtime 字符串，体积更大但不依赖构建） |
| **S2 声明式 schema + 预检** | `scene3d.ts`（纯函数校验）、WN-10（schema）、WN-11（buildReady 声明）；`workspace.ts` 落 `scene.json` | 反向变异：删 WN-10 实现 → 定向测试红；schema 外字段必拒 | 收窄 kind 集合，不做"宽松忽略" |
| **S3 runtime 扩展** | J3/J4；ack 加 `webgl` 标记；`buildReady` 进 ready 门 | 有 3D 时 ready 晚于 shader 编译；无 3D 时既有 4636 条全绿 | 回退 J4，只保留 J3（首帧可能脏，明确告知） |
| **S4 skill + 工具** | 意图卡路由表加"要 3D/WebGL → web-native + data-wn-three"；`web-native-authoring.md` 加 §8 + 声明式骨架变体；`toolchain.md` 加 `scene3d`；HyperFrames 适配器路由表加 `types/3d.md` 指针 | 骨架变体真过闸；`web-native-authoring.test.mjs` 现有断言不破；四处 skill 体积闸 ≤40KB | 3D 章节下沉独立分册 `web-native-3d.md`，总纲只留指针 |
| **S5 回归 + 文档** | 新能力测试 + 反向变异；`STATUS` §4.1 / `cv-details` / `changelog` 三层登记；`PROJECT-NOTES` 加主题行 | `yarn test:smoke` 全绿；反向变异变红；`node scripts/status-summary.mjs` 重算 §1 | 不登记，等真机验收通过再登（按铁律：验收通过后才登记） |

**每阶段结束单独 commit，不 push**（助手只 commit，push/pull 用户手动）。

---

## 5 测试与门禁清单

| 门禁 | 新增断言 | 反向变异方式 |
|---|---|---|
| `tests/web-native-3d-schema.test.mjs`（新） | schema 外字段、未知 kind、随机种子缺失、画幅不符一律 error | 删 schema 校验分支 → 必须红 |
| `tests/web-native-3d-runtime.test.mjs`（新） | `seekRuntimeScript` 带 3D 场景时含 `renderAt` 调用与 `buildReady` 等待；无场景时字符串一字不变 | 删 `buildReady` 行 → 必须红 |
| `tests/web-native-route.test.mjs`（改） | 带 3D 的下发：three IIFE 在 seek runtime **之前**、只注入一次、无 3D 场景不下发 | 调换注入顺序 → 必须红 |
| `tests/web-native-authoring.test.mjs`（改） | 3D **示例骨架**不含 `<script>`、含 `data-wn-three`、跑全规则预检过 | 把示例骨架的 `<canvas>` 换成 `<script>` → 必须红（注意：只保骨架，不保模型产出） |
| `tests/vendor-manifest.test.mjs`（不改） | vendor 一个字节不许动 | — |
| `yarn test:smoke` | 全量，现 4636 条 | — |

**验证顺序**：`clean` → tsdown → `tsc -p tsconfig.json` + `tsc -p tsconfig.client.json --emitDeclarationOnly` → `verify:loader` → `test:smoke`。clean 触发 bulk-delete 闸时带 `CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD=100000`。

---

## 6 风险与明确不做

| 风险 | 说明 | 处置 |
|---|---|---|
| 体积 | three IIFE 实测 **684,853 字节（0.65MB，minify）**（原记 1.25MB / 1,307,545 字节系 S0 探针未压缩产物），每镜 HTML 下发都带；多镜片是 N 倍加载 | 本地回环 + `no-store`；S1 后实测多镜加载耗时，必要时按镜缓存（注意 `no-store` 与缓存互斥，要改口径） |
| 性能 | 1920×1080 2x 超采样下每帧多一次 `renderer.render()`；真机本来 5–6 分钟/镜 | S0 必须量 60 帧耗时；超预算就限定 3D 镜用 `standard`/`draft` 档 |
| 确定性 | spike 的 0 差异用了 `antialias:false`；开抗锯齿可能掉到 CSS 那档（0.0053%） | 第一版 IIFE 固定 `antialias:false`；对外仍按"视觉确定、位级不确定"表述 |
| 表达力 | 声明式 schema 覆盖不了 shader / 后处理 / GLTF / 物理 | 明确不做。用户要这些 → 引导走 Remotion 路线（`renderMediaOnWeb` 的 bench #01 已验） |
| 多上下文 | 分片/降级重建会重开 WebGL 上下文 | 3D 镜默认 `shards:1`；回执标注 |
| 安全 | 内联 684,853 字节脚本进 opaque iframe；WN-02 扫不到注入的运行时代码（`maskInlineLibraries` 对 `>4KB` 且含 `random` 的块整块置空） | 注入源固定为包内产物、sha256 守；**作者脚本只暴露 `renderAt(t)` 单入口、不碰时间轴**（Layer 2 补 AST 预检与 API 白名单，原「场景只走 schema、作者脚本不采用」口径已随脚本路翻转作废） |

**明确不做**：① 让页面写 three.js 代码（**不是被禁**——WN-02 允许零不确定源的脚本——而是会与注入的 seek runtime 双写 `currentTime`/双发 ack，且页内代码不可预检、改稿 diff 脏，详见 §3.5）；② 支持 GLTF 外链（破 C3/C4）；③ 自定义 shader / 后处理（schema 表达不了，且确定性不可控）；④ 把 HyperFrames CLI 搬进来（适配器禁止）；⑤ 改 Remotion 路线（另一条独立链路，已支持 three.js）。

---

## 7 验收清单（真机）

新开会话，发一条 3D 镜提示词（画面形态要命中 web-native 路由：观感优先 / 渐变光效 / 大字标题动效）：

```
帮我做一镜 6 秒的 3D 片头：16:9，深蓝底，一个金属扭结在画面中央自转，
相机缓慢推近，暖色主光 + 冷色边缘光。观感优先，逐镜 HTML 路线。
先写镜页给我看卡片，确认后再渲。
```

逐条看：

1. 回执里出现 `scene3d` 写入与 WN-10/WN-11 结果；镜页有 `<canvas data-wn-three>`、**不含作者脚本**（这是设计目标，不是预检硬拒——见 §3.5）。
2. 渲染回执有 `webgl: true` 标记，分段耗时里 `load` 段包含 shader 编译时间。
3. 预览拖到中间 vs 成片同帧，目视一致。
4. 暂停后把进度条来回拖三次，再拖回同一帧，**画面不残影**。
5. 交付卡未决项若提到"3D 能力边界"，内容与实际一致（不谎称支持 GLTF）。
6. 「不外发数据」那条仍成立：3D 场景不产生任何网络请求。

---

## 8 附：本方案的副作用记录

跑能力基准时 `scripts/capability-bench/run.mjs` 自动重写了 `docs/plans/remotion-capability-20261029/INDEX.json` 与 `INDEX.md`（记录 2026-12-04 的 #01 复跑结果）。这两个改动**不属于本方案**，是基准脚本的产物；落地前请用户决定是否保留或回退。方案文档本身不触碰任何产品代码。
