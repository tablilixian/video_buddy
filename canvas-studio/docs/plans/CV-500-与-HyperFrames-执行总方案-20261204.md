# CV-500 与 HyperFrames 执行总方案（2026-12-04）

> 定位：把两份已修正的方案（`CV-500-真机复盘与优化清单-20261204.md`、`HyperFrames-skill全量引入方案-20261204.md`）变成**可逐批执行、可验收、可提交**的工单。
> 目标：从当前工作区状态推进到两份文档列出的所有任务**全部有终态**，门禁全绿，可提交。
> 文档关系：两份原始方案是背景与证据；本文是执行顺序与终态清单。若三者冲突，以本文 + 最新代码 + 真机证据为准，并回头修正原始方案。
> 执行方式：按批次串行；批内可并行的任务并行；每批结束跑定向测试 + 全量 `test:smoke`；每批一个 commit，不 push。

---

## 0. 完成定义（DoD）

一份任务只有同时满足下面 5 条才算「完成」：

1. **有交付物**：代码 / 测试 / 文档至少一项落地，且在 `git status` 里能指出具体路径。
2. **有判据**：新增或修改的测试能证明行为；只改文案的任务要有字符串断言或文档 diff。
3. **有终态**：`完成` / `明确不做（用户拍板）` / `待真机（已写清怎么验）`。**不允许「未修」悬空。**
4. **门禁全绿**：`corepack yarn typecheck && corepack yarn build && corepack yarn verify:loader && corepack yarn test:smoke`。
5. **有记录**：涉及 CV/REQ 的，同步 `docs/STATUS.md`、`docs/canvas-ux-backlog.md`、`docs/tracking.md`；只涉及方案的，在本文 §8 勾选。

**「全量推进到全部完成」= 本文 §8 的 checkbox 全部有终态，不是所有想法都实现。** 明确不做的项必须写理由和拍板人，不能静默消失。

---

## 1. 当前基线

| 项 | 现状 |
|---|---|
| 工作区 | `M canvas-studio/src/client/canvas/WebPreviewModal.tsx`；三份 20261204 方案文档未跟踪 |
| 测试基线 | `test:smoke` 4553/4553 全绿（预览修复已跑过） |
| 真机 | 运行时 bundle 仍是 08:37 旧版，预览修复**未真机验证** |
| 已知未提交 | `WebPreviewModal.tsx` 的 flex 修复；三份方案文档；本文档 |
| 不碰 | 不 push、不碰 `~/Desktop/job/git/playsout/videobuddytest`、不 kill Electron |

### 1.1 基线记录（B0-3）

> **文档校正**：B0-3 原文写「写进本文档 §8」，但 §8 是 B5 章节 —— 基线属于本节（§1）。
> 下面这组数字就是 B0–B5 全部改动**之前**的起点，末尾另记收口时的一组。

| 时点 | `git rev-parse HEAD` | typecheck | build | verify:loader | test:smoke |
|---|---|---|---|---|---|
| 开工基线（B0 前） | `86d7f23c5f2e7ae2ceaf8eb71ba4c30e03ac45c6` | rc=0 | rc=0 | rc=0 | **4553 pass / 0 fail**（约 1m46s） |
| 收口（B6-3） | 同上（本文档未提交时的 HEAD） | rc=0 | rc=0 | rc=0 | **4636 pass / 0 fail**（+83 条新测试，136s） |

`test:smoke` 是门禁包装：两次都打印「失败集合 ⊆ 基线名单」，且基线名单（`tests/baseline-red.json`）本轮**零新增**。

**开工前先做一次干净基线**：

```sh
cd canvas-studio
corepack yarn typecheck
corepack yarn build
corepack yarn verify:loader
corepack yarn test:smoke
```

把这四条的退出码记下来；后面每批结束都跑同一组。

---

## 2. 批次总览

| 批次 | 主题 | 任务 | 依赖 | 预估 |
|---|---|---|---|---|
| **B0** | 收口与门禁基线 | B0-1 预览修复收口；B0-2 渐进披露 resolver；B0-3 基线记录 | 无 | 0.5 人日 |
| **B1** | 路线锁（P0） | B1-1 意图卡 route 持久化；B1-2 意图卡前只载总纲；B1-3 按镜 route 台账 | B0 | 1.5 人日 |
| **B2** | 声音与交付（P0/P1） | B2-1 响度输出增益校正；B2-2 TTS 合成前预检；B2-3 交付未决项自动写入 | B0 | 1.5 人日 |
| **B3** | 段指针与按镜预览（P1） | B3-1 web-native 不要求 segmentRef；B3-2 按镜预览入口；B3-3 改段来源（决策项） | B0 | 1 人日 |
| **B4** | 渲染埋点与分片（P2） | B4-1 逐段计时；B4-2 shards A/B | B0 | 1 人日 |
| **B5** | HyperFrames 文本（P2） | B5-1 vendor+manifest；B5-2 适配器；B5-3 门禁；B5-4 bash 守卫；B5-5 文档同步 | B0 | 2 人日 |
| **B6** | 收尾与真机验证 | B6-1 真机验收；B6-2 文档四步；B6-3 全量门禁；B6-4 分批提交 | B1–B5 | 0.5 人日 |

**并行关系**：B1 最先做（它是 B2/B3/B4 的流程前提）；B2/B3/B4/B5 在 B1 之后可并行；B6 收口。

---

## 3. B0：收口与门禁基线

### B0-1 收口 `WebPreviewModal.tsx`

| 项 | 内容 |
|---|---|
| 目标 | 只保留「stage `flex:1 1 auto; minHeight:0` + 控制条 `flex:0 0 auto`」两处修复；撤掉无关格式重排；补静态回归 |
| 文件 | `src/client/canvas/WebPreviewModal.tsx`；新增 `tests/web-preview-modal-layout.test.mjs` |
| 步骤 | ① `git diff` 逐行看，把与修复无关的 `style={{…}}` 多行重排还原；② 新增测试读 TSX 源码，断言 stage 的 `flex` / `minHeight` 与控制条的 `flex`；③ 跑四步门禁；④ commit |
| 验收 | diff 只含两处行为改动 + 一个测试；`test:smoke` 全绿 |
| 真机 | 不在 B0 做；B6-1 单独验，验不过就回滚 |

**测试写法建议**：不要试图在 node:test 里渲染 Electron；读源码字符串断言比假装有 DOM 更诚实。测试名写清「A-11 高度链回归」。

### B0-2 修渐进披露 resolver

| 项 | 内容 |
|---|---|
| 目标 | 让 `skill-progressive-disclosure` 能解析嵌套 `references/`、末尾标点、占位符；为 HyperFrames 的正向取证铺路 |
| 文件 | `tests/skill-progressive-disclosure.test.mjs`；必要时 `tests/minimax-skill.test.mjs` |
| 步骤 | ① `referenceFiles(skill)` 改成递归遍历所有 `references/`，返回相对路径；② 解析引用时去掉末尾 `.,;:`；③ 忽略 `X.md` 这类占位名；④ 加负向变异：把 `tts.md` 改成 `tts-missing.md` 必须红 |
| 验收 | 现有 skill 全绿；把上游 9 个 skill 的文本放进临时 `skills/` 后，`tts.md` / `sfx.md` / `X.md` 不再误报，`captions.md.` 被正确解析 |
| 备注 | 这是**测试修复**，不是产品代码；不要为了过门禁去改上游正文 |

### B0-3 基线记录

把四步门禁的退出码、`test:smoke` 的 pass/fail 数、当前 `git rev-parse HEAD` 写进本文档 §8 的「基线」行。后面每批对比。

---

## 4. B1：路线锁（P0）

### B1-1 意图卡持久化 `route`

| 项 | 内容 |
|---|---|
| 目标 | 让工具层知道「这次是纯 web-native / Remotion / 混排」，而不是靠自由文本猜 |
| 文件 | `src/spec-gate.ts`、`src/tool-error-boundary.ts`、`src/host-tools.ts`；新增 `tests/spec-gate-route.test.mjs` |
| 步骤 | ① `SpecGateState` 加 `route?: 'web-native' \| 'remotion' \| 'mixed'`；② `noteIntentCard(key, route?)`，`specGateSnapshot` 暴露 `route`；③ `confirm_intent_card` 增加可选 `route` 参数（enum），同时兼容 `fields` 里 key 为 `route` 的项；④ `commitSpecGate` 接收 args，把 route 写进状态；⑤ `guardSpecGate` 加路由判据 |
| 判据 | `route === 'web-native'`：`scaffold_manifest` 与 `render_composition` 都拒，回执指 `web_write_shot_html` / `web_render_shot` / `web_render_timeline`；`route === 'mixed'`：`render_composition` 放行（保留原 intent/scaffold 闸）；`route === 'remotion'`：`web_render_timeline` 只警告不硬拒；`route === undefined`：完全保持旧行为（fail-open） |
| 验收 | 新增测试覆盖五种情况：web-native 拒 scaffold / 拒 render_composition；mixed 放行；remotion 放行；undefined 旧行为；auto 模式仍能自动确认 |
| 风险 | 不能整片一刀切拒 `render_composition`——`routing.ts` 的 `MIX_RULE` 明确同片允许逐镜混排。测试里必须有一条「mixed 不被误杀」 |

### B1-2 意图卡前只载总纲

| 项 | 内容 |
|---|---|
| 目标 | 直接命中真机 S2 根因：`code-driven-explainer` 在意图卡之前被加载 |
| 文件 | `src/skills/routing-prompt.ts`；`skills/code-driven-explainer/SKILL.md`；`skills/explainer-format-director/SKILL.md`；`tests/routing-prompt.test.mjs`（没有就新建） |
| 步骤 | ① 在 `SKILL_ROUTING_SECTION_TEXT` 加硬规则：`confirm_intent_card` 之前只允许加载 `canvas-studio-creation`；不得加载 `code-driven-explainer` / `explainer-format-director` 等路线专用知识 skill；② 在该两个 skill 的正文加负向路由：「若意图卡 `route=web-native`，本 skill 只提供叙事结构，不提供 manifest / Remotion 工具链；不要据此写 `build/manifest.json`」；③ 测试断言这些字符串在位 |
| 验收 | `tests/routing-prompt.test.mjs` 绿；人工读一遍 prompt，确认没有「必须先读 manifest-contract」这类反向指令 |
| 备注 | 这是文本层硬规则，不是机械拦截；B1-3 的按镜台账补机械层。两者都要有，不能只做文案 |

### B1-3 按镜 route 台账（机械层）

| 项 | 内容 |
|---|---|
| 目标 | 混排片里按 `shotId` 判断该走哪条路，不靠意图卡自由文本 |
| 文件 | 新增 `src/web-native/route-ledger.ts`；`src/host-tools-web-native.ts`；`src/host-tools.ts`；`tests/web-native-route-ledger.test.mjs` |
| 步骤 | ① 内存表 `Map<sessionKey, Map<shotId, 'web-native'>>`；② `web_write_shot_html` 成功 → `noteShotRoute(shotId, 'web-native')`；③ `scaffold_manifest` 成功 → 记项目级 `remotionSeen=true`；④ `web_render_shot` 若同一 `shotId` 已被记为 Remotion，回执警告并给替代出口；⑤ 测试覆盖写入、读取、会话隔离 |
| 验收 | 混排片：web 镜能渲、Remotion 镜不被 web 台账误伤；纯 web 片：`render_composition` 被 B1-1 拒 |
| 备注 | 台账只驻内存，插件重载即重置；fail-open，不阻塞老会话 |

---

## 5. B2：声音与交付（P0/P1）

### B2-1 响度：输出增益校正 / 两遍 loudnorm

| 项 | 内容 |
|---|---|
| 目标 | 不再用 `bgmVolume` 修 loudnorm 精度；把首混偏差确定性收口 |
| 文件 | `src/web-native/mux.ts`；`tests/web-native-mux-loudness.test.mjs`；`skills/canvas-studio-creation/references/quick-reference.md` |
| 步骤 | ① 首混后读 `probe.lufs` / `probe.truePeakDbtp`；② 若 `|lufs - (-16)| > 0.1` 或真峰超 `-2`，对最终音轨做一次 `volume=<delta>dB`（真峰超限再 `alimiter`），`-c:v copy` 只重编音频；③ 复测；仍不达标才报错；④ 回执写「首混 / 校正量 / 复测」三行；⑤ `quick-reference.md` 明确「不要手写 ffmpeg 试 bgmVolume」 |
| 验收 | 合成 3s 测试音：首混偏差 > 0.1 时自动校正到 ±1 LU；`bgmVolume` 只影响 BGM 比例，不影响校正逻辑；阈值仍是 mux ±1 / −2，交付闸 ±2 / −1.5，不动 |
| 备选 | 如果输出增益校正不够稳，改两遍 `loudnorm`：第一遍 `print_format=json` 取 `measured_I/TP/LRA/thresh`，第二遍带测量值。**不要**把 `DELIVERY_LOUDNORM_FILTER` 接到 web-native mux 上 |

### B2-2 TTS 合成前预检

| 项 | 内容 |
|---|---|
| 目标 | 超时长在**花钱前**拒收，而不是合成完再拒 |
| 文件 | `src/host-tools.ts`（`tts_narration`）；`src/narration.ts` 或现有 TTS 规划模块；`tests/tts-narration-precheck.test.mjs` |
| 步骤 | ① 在 `generateNarration` 之前，用「4 字/秒 + gapSeconds」估算每段/总时长；② 目标时长优先取 `resolveDeliveryTargetDuration`，其次取新增可选参数 `maxSeconds`；③ 超了直接 `throwError('CS-USER-ERR', …)`，返回 `estimatedSeconds` / `maxChars` / `overBy` / 「删到多少字 / 拆成几段」；④ 成功回执也带 `estimatedSeconds` |
| 验收 | 构造 26.2s 文本 + 20s 目标：在调用合成前就抛错；`generateSpeech` 调用次数为 0；现有整批 `shotRef` 预校验仍绿 |
| 备注 | 复用 `host-tools.ts:3599` 起「整批先校验、任何一段写错都在花钱前报错」的形态 |

### B2-3 交付未决项：自动写 / 阻断

| 项 | 内容 |
|---|---|
| 目标 | 关掉「交付卡未决项为空」的警告，不让 `deliveredWithGaps` 变成装饰字段 |
| 文件 | `src/host-tools-web-native.ts`（交付前）；`src/render-anchor.ts`（写 PROGRESS 的函数）；`src/compose-delivery.ts`；`tests/deliverable-open-issues.test.mjs` |
| 步骤 | ① 收集本轮 warnings / 未修项（`lines` 里 `⚠` 开头或显式 `pendingIssues`）；② `readDeliveryOpenIssues` 为空且 warnings 非空时：优先自动追加到 `PROGRESS.md` 的「已知未决」；写不进去则阻断交付并点名缺哪几条；③ 交付卡回执显示「自动写入 N 条 / 阻断 N 条」；④ 测试覆盖空、已填、自动写、阻断四条路径 |
| 验收 | 交付卡 `openIssues` 非空；`deliveredWithGaps` 与实际未决项一致；不覆盖用户手写的「已知未决」 |
| 备注 | 读入口已存在（`render-anchor.ts:254`、`host-tools-web-native.ts:590`），不要重复造 |

---

## 6. B3：段指针与按镜预览（P1）

### B3-1 web-native 不再把 `segmentRef` 当硬闸

| 项 | 内容 |
|---|---|
| 目标 | 消掉每镜「segmentRef 为空」的假阻断；不伪造段指针 |
| 文件 | `src/host-tools-web-native.ts:338`；`src/web-native/card-pointer.ts`；`tests/web-native-card-pointer.test.mjs`；`tests/web-native-bindings.test.mjs` |
| 步骤 | ① `judgeShotCardPointer(nodes, shotId, { requireSegmentRef: false })`；② 回执删掉「segmentRef 为空」的修法，改成「卡已对位；web-native 不要求 segmentRef」；③ 保留「找不到分镜卡」硬拒；④ 测试：卡无 `segmentRef` 但标题「分镜 N」匹配 → 通过；卡缺失 → 仍拒；⑤ 跑 `web-native-bindings` 确认自动绑卡恢复 |
| 验收 | 纯 web-native 片不再需要 6 次手工 `attach_canvas_asset`；老项目无 `sbRef` 也不被锁死（只提示） |
| 备注 | `sbRef` 是版本溯源，不是绑定硬闸；不要为了「指针齐全」去造 `spec:s1` |

### B3-2 按镜预览入口

| 项 | 内容 |
|---|---|
| 目标 | 「网页预览」按钮打开**这一镜**，而不是最近一次 |
| 文件 | `src/client/canvas/CanvasSurface.tsx:2002`；`src/client/canvas/NodeActionBar.tsx:186-194`；`src/web-preview-store.ts:152/162`；`tests/web-preview-shot-mapping.test.mjs` |
| 步骤 | ① 从节点标题「分镜 N」取镜号（复用 `cardShotNumberOf` 或等价纯函数）；② 映射 `shot-0N`；③ `hasWebPreviewFor(shotId)` 决定按钮是否显示；④ 点击 `reopenWebPreviewFor(shotId)`；⑤ 没有记录时回退到「打开预览」（`web_preview_open` 需要模型调用，UI 不直接调）；⑥ 测试覆盖 `分镜 3` / `S3 开场` / 无镜号三种标题 |
| 验收 | 分镜卡只重开自己的预览；无预览的卡不显示按钮；不影响 `hasAnyWebPreview` 的旧入口 |
| 备注 | 与 `segmentRef` 无关；不要把它和 B3-1 绑在一起 |

### B3-3 改段来源（决策项 D-01）

| 项 | 内容 |
|---|---|
| 问题 | 纯 web-native 片没有 `build/spec.json` 的 `sections`，也没有 manifest `meta.segments`；「对着卡说改一句」没有段落点 |
| 选项 A | **本轮不做**：web-native 用 `sbRef` + 故事板作为 SSOT，改一句走故事板/重写镜；在文档写清限制 |
| 选项 B | 新增「故事板 §04 → `build/spec.json` sections」适配器，再调 `bindSegmentsToCanvas`；这是新功能，需单独测试 |
| 拍板 | **取 A（2026-12-04 执行拍板，本轮不做 B）**。限制已写进产品文档：`skills/canvas-studio-creation/references/web-native-authoring.md` §7.6「「对着卡改一句」在 web-native 走故事板」，明确「不要为了按段改去 `scaffold_manifest` 补 sections」「要按段改就选 `route=remotion`，这是路线能力差异不是缺陷」 |
| 验收 | A：文档写明「web-native 不支持按段改，走故事板」；B：新增适配器测试 + 真实段指针 |

---

## 7. B4：渲染埋点与分片（P2）

### B4-1 逐段计时

| 项 | 内容 |
|---|---|
| 目标 | 把「355.6s 花在哪」从「未证实」变成可观测 |
| 文件 | `src/web-native/render-shot.ts`；`src/web-native/render-seek.ts`；`src/host-tools-web-native.ts`；`tests/web-native-render-timing.test.mjs` |
| 步骤 | ① 在 `load / warmup / seek / capture / encode` 五个阶段打点；② 结果加 `timings` 对象与 `totalMs`；③ `web_render_shot` 回执追加一行「耗时分布」；④ 测试断言字段存在、总和 ≤ total |
| 验收 | 真机跑 shot-03 一次，回执能读出五段占比；无埋点时不得伪报 0 |
| 备注 | 这是 B4-2 的前置；没有这组数，不要先开分片 |

### B4-2 shards A/B

| 项 | 内容 |
|---|---|
| 目标 | 用真实数据判断 `shards=3` 是否值得写进 skill 引导 |
| 文件 | 新增 `scripts/ab-shards.mjs`（或复用现有真机脚本）；`docs/plans/` 记录结果 |
| 步骤 | ① 选 shot-03；② 跑 `shards=1` 与 `shards=3` 各一次；③ 记录墙钟、帧数、时长、产物 hash/SSIM、失败率；④ 只有「3 明显更快且产物一致」才更新 skill；否则明确写「无证据，保持默认关」 |
| 验收 | 报告落文档；默认值仍是 `1`；不把 `shards:3` 写进 skill 直到 A/B 通过 |
| 备注 | 工具描述自己写「拼接路径尚未真机验收」；不要拿用户当试验品 |

---

## 8. B5：HyperFrames 文本引入（P2）

> 详细方案见 `HyperFrames-skill全量引入方案-20261204.md`。这里只列执行顺序。

### B5-1 vendor + manifest

| 项 | 内容 |
|---|---|
| 目标 | 9 个 skill 的文本只读归档，不改一个字节 |
| 落点 | `skills/hyperframes-mechanics/vendor/hyperframes/<name>/`（`SKILL.md` + 递归 `references/`） |
| 步骤 | ① 按方案 §3.1 的复制脚本落盘；② 生成 `manifest.json`（来源/commit/license/逐文件 sha256）；③ 放 `LICENSE` + `NOTICE`；④ 确认无 `scripts/` / `assets/` / `.mjs` / `.mp3` / `.woff2` |
| 验收 | `tests/vendor-manifest.test.mjs` 全绿；vendor 约 730KB |

### B5-2 适配器 skill

| 项 | 内容 |
|---|---|
| 目标 | 1 个自写入口，承载机制而不是 9 份 `description` |
| 落点 | `skills/hyperframes-mechanics/SKILL.md` + `platform.yaml` + `meta.yaml` |
| 内容 | ① 12 条硬契约；② What-to-read 路由表；③ 4 条 CLI 映射 + 52 条「不可执行 + 替代做法」；④ 遥测 beacon / feedback / report_gap 一律不执行；⑤ 审批交回总纲；⑥ 调研预算（最多读 N 个文件 / N 分钟后必须转工具调用） |
| 验收 | `tests/hyperframes-adapter.test.mjs` 断言六块都在位；`BUNDLED_CATALOG` 只补 1 条 |

### B5-3 门禁

| 项 | 内容 |
|---|---|
| 目标 | vendor 不触发 161 个幽灵词；适配器自身可审计 |
| 文件 | `tests/skill-tool-refs.test.mjs`（`collectFiles` 跳过 `/vendor/`）；`tests/minimax-skill.test.mjs`（`vendor/` 路径跳过）；新增 `tests/vendor-manifest.test.mjs`、`tests/hyperframes-adapter.test.mjs` |
| 验收 | 跳过 vendor 后 `skill-tool-refs` 0 命中；`minimax-skill` 不把 vendor 分册误判成本 skill 的 references；vendor 哈希漂移会红；适配器删一句话会红；**适配器正文不裸写上游 snake_case 名称**（要列清单就放 manifest JSON 或最小 `EXEMPT`） |

### B5-4 bash 守卫（推荐）

| 项 | 内容 |
|---|---|
| 目标 | 把「不执行上游 CLI / 遥测」从文案变成代码事实 |
| 文件 | `src/host-tools.ts` 的 bash 工具前置守卫，或独立的命令策略模块 |
| 步骤 | 匹配 `npx hyperframes` / `npx @heygen/hyperframes`，拒绝并回执适配器里的替代命令 |
| 验收 | 单测：`npx hyperframes events` 被拒；普通 `npx` 不受影响 |

### B5-5 文档同步

| 项 | 内容 |
|---|---|
| 目标 | 修正 12-03 文档的 3 项状态，不把「复制文本」写成「工具能力已落地」 |
| 文件 | `docs/plans/HyperFrames-对标差距与引入清单-20261203.md` |
| 验收 | #4 / #5 / #6 仍为 ⏳，并写清「本方案只补知识面，不补这三项工具能力」 |

---

## 9. B6：收尾与真机验证

### B6-1 真机验收

| 项 | 怎么验 | 通过标准 |
|---|---|---|
| 预览控制条 | 同步运行时 bundle，打开网页预览；DevTools 读 `#controls.clientHeight` 与 computed `flex` | 控制条完整可见，高度 ≥41px；不再被 `overflow:hidden` 裁 |
| 路线锁 | 新建一个 20s 科普片，意图卡选 `route=web-native`；观察是否还读 `manifest-contract.md` / 写 `build/manifest.json` | 不再走 Remotion manifest；直接 `web_write_shot_html` |
| 混排 | 同一片里一镜 web-native、一镜 Remotion；确认 `render_composition` 不被误杀 | 混排能交付 |
| 响度 | 跑一次带 BGM 的 web-native 片 | 首混偏差被自动校正；不再手写 ffmpeg 试 `bgmVolume` |
| TTS | 给一段超 20s 的旁白，目标 20s | 合成前就报错，额度未花 |
| 分片 | shot-03 A/B | 有真实墙钟与产物一致性数据；没有就保持默认关 |

真机验不过的项，**不要写完成**；写「待真机 + 复现步骤」，并在 §8 标记。

### B6-2 文档四步

1. `docs/STATUS.md`：状态列终态 + §8 变更记录追加一行。
2. `docs/canvas-ux-backlog.md`：对应行写清怎么实现 + 文末变更记录。
3. `docs/tracking.md`：涉 REQ/BUG 的同步；漂移高发区就地修正。
4. 本文档 §12 勾选；新增计划文档补 `docs/README.md` 索引（若该文件维护计划入口）。

### B6-3 全量门禁

```sh
cd canvas-studio
corepack yarn typecheck
corepack yarn build
corepack yarn verify:loader
corepack yarn test:smoke
```

全绿才允许提交。`test:smoke` 是门禁包装，失败集合 ⊆ `tests/baseline-red.json` 才算过；新增红必须修。

### B6-4 分批提交

| commit | 内容 |
|---|---|
| 1 | `fix(canvas-studio): 网页预览控制条不再被裁（CV-500）` + 静态回归 |
| 2 | `test(canvas-studio): 渐进披露解析支持嵌套 references 与末尾标点（CV-500）` |
| 3 | `feat(canvas-studio): 意图卡持久化渲染路线并按镜放行（CV-500）` |
| 4 | `fix(canvas-studio): 响度输出增益校正与 TTS 合成前预检（CV-500）` |
| 5 | `fix(canvas-studio): web-native 不再要求 segmentRef，按镜预览接线（CV-500）` |
| 6 | `feat(canvas-studio): 渲染逐段计时与分片 A/B（CV-500）` |
| 7 | `feat(canvas-studio): HyperFrames 文本 vendor 与适配器（CV-500）` |
| 8 | `docs(canvas-studio): CV-500 与 HyperFrames 收尾（CV-500）` |

**不 push。** 每个 commit 前跑对应定向测试；commit 信息带 CV-500。

---

## 10. 测试矩阵

| 任务 | 新增/修改测试 | 定向命令 |
|---|---|---|
| B0-1 | `tests/web-preview-modal-layout.test.mjs` | `node --test tests/web-preview-modal-layout.test.mjs` |
| B0-2 | `tests/skill-progressive-disclosure.test.mjs` | `node --test tests/skill-progressive-disclosure.test.mjs` |
| B1-1 | `tests/spec-gate-route.test.mjs` | `node --test tests/spec-gate-route.test.mjs` |
| B1-2 | `tests/routing-prompt.test.mjs` | `node --test tests/routing-prompt.test.mjs` |
| B1-3 | `tests/web-native-route-ledger.test.mjs` | `node --test tests/web-native-route-ledger.test.mjs` |
| B2-1 | `tests/web-native-mux-loudness.test.mjs` | `node --test tests/web-native-mux-loudness.test.mjs` |
| B2-2 | `tests/tts-narration-precheck.test.mjs` | `node --test tests/tts-narration-precheck.test.mjs` |
| B2-3 | `tests/deliverable-open-issues.test.mjs` | `node --test tests/deliverable-open-issues.test.mjs` |
| B3-1 | `tests/web-native-card-pointer.test.mjs`、`tests/web-native-bindings.test.mjs` | `node --test tests/web-native-card-pointer.test.mjs` |
| B3-2 | `tests/web-preview-shot-mapping.test.mjs` | `node --test tests/web-preview-shot-mapping.test.mjs` |
| B4-1 | `tests/web-native-render-timing.test.mjs` | `node --test tests/web-native-render-timing.test.mjs` |
| B4-2 | `scripts/ab-shards.mjs` + 文档 | 真机脚本 |
| B5-1 | `tests/vendor-manifest.test.mjs` | `node --test tests/vendor-manifest.test.mjs` |
| B5-2/3 | `tests/hyperframes-adapter.test.mjs`、`tests/skill-tool-refs.test.mjs` | `node --test tests/hyperframes-adapter.test.mjs` |
| B5-4 | `tests/bash-upstream-cli-guard.test.mjs` | `node --test tests/bash-upstream-cli-guard.test.mjs` |

> 定向测试跑 `lib/` 产物；改 `src/` 后先 `corepack yarn build`（或按 `AGENTS.md` 的沙箱三步 build），再跑 `node --test`。

---

## 11. 风险与回滚

| 风险 | 触发点 | 回滚 / 缓解 |
|---|---|---|
| 路线锁误杀混排 | B1-1 `render_composition` 判据 | `route=mixed` 必须放行；测试先行；`route=undefined` fail-open |
| 意图卡 route 字段模型不填 | B1-1 | 从 `fields` 里兼容解析 `route`；不填就旧行为，不硬拒 |
| 响度二次编码损伤 | B2-1 | `-c:v copy` 只重编音频；校正量上限（如 ±3dB）；超限报错不静默 |
| TTS 预检误判 | B2-2 | 只在有明确目标时长时启用；4 字/秒是估算，回执写「估算值」 |
| 自动写未决项污染用户文本 | B2-3 | 只追加到「已知未决」段，不覆盖；写前读占位符 |
| segmentRef 放开后段产物不显示 | B3-1 | 纯 web-native 本来就没有段产物；B3-3 决策项单独处理 |
| 分片更慢 / 产物不一致 | B4-2 | 默认关；A/B 不过就不写引导 |
| vendor 体积 / 许可证 | B5-1 | 730KB；`vendor-manifest` 守哈希与 LICENSE；不打包 scripts/assets |
| bash 守卫误伤 | B5-4 | 只匹配 `npx hyperframes` / `npx @heygen/hyperframes` 前缀；单测覆盖 |
| 真机 bundle 未同步 | B6-1 | 明确写「待真机」，不写完成 |

---

## 12. 全量完成清单（逐项勾）

> **状态口径**（2026-12-04 收口）：`[x]` = 代码 + 测试落地且全量门禁绿；`[~]` = 代码/工具已就位，
> **只差真机数据**（下面每一条都写了「怎么验 + 缺什么」）；`[ ]` 本轮不存在。

### B0
- [x] B0-1 预览修复收口 + 静态回归（`tests/web-preview-modal-layout.test.mjs` 3 条；反向变异：把 `flex` 改回 `none` ⇒ 2 条红）
- [x] B0-2 渐进披露 resolver 修复 + 负向变异（递归 `references/`、去末尾标点、忽略 `X.md`；变异 `tts-missing.md` ⇒ 红）
- [x] B0-3 基线记录（→ §1.1）

### B1
- [x] B1-1 意图卡 `route` 持久化 + 五种判据测试（`tests/spec-gate-route.test.mjs` 12 条）
- [x] B1-2 意图卡前只载总纲 + 两个路线 skill 的负向路由（`tests/routing-prompt.test.mjs` 6 条 + 两份 SKILL.md 路线前提块）
- [x] B1-3 按镜 route 台账 + 会话隔离测试（`tests/web-native-route-ledger.test.mjs` 7 条）

### B2
- [x] B2-1 响度输出增益校正（首混复测 → `volume`+`alimiter` 校正 → 复测；`-c:v copy` 只重编音频；±3dB 上限超限报错不静默）
- [x] B2-2 TTS 合成前预检（零额度消耗；回执给「删到 N 字 / 拆成 N 段」）
- [x] B2-3 交付未决项自动写 / 阻断（只追加「已知未决」段 + 去重 + 占位符归一）

### B3
- [x] B3-1 web-native 不要求 `segmentRef`（`requireSegmentRef: false`；找不到分镜卡仍硬拒）
- [x] B3-2 按镜预览入口（标题镜号 → 台账同号记录；版本号快照修「布尔快照停住」）
- [x] B3-3 改段来源决策 = **A（本轮不做 B）**，限制写进 `web-native-authoring.md` §7.6

### B4
- [x] B4-1 逐段计时（`render-timing.ts`；回执两行「耗时分布」含每帧均摊；抛错路径也记账）
- [~] B4-2 shards A/B：**工具与判据全绿，缺真机数据**
  - 已落地：`src/web-native/shard-ab.ts`（Amdahl 上限 + 四态判定）、`scripts/ab-shards.mjs`、`docs/plans/CV-500-shards-A-B-报告-20261204.md`
  - 缺什么：真机（GUI）渲同一镜两次（`shards` 1 与 4），把两份回执喂给脚本。headless 沙箱起不了隐藏窗口。
  - 怎么验：报告 §3 的五步；判定里「帧数 / 时长」两栏必须一致，否则判 `broken`。
  - 默认值：**保持 1**，本轮不翻。

### B5
- [x] B5-1 vendor + manifest + LICENSE/NOTICE（9 skill / 95 文件 / 719,308B；逐文件 sha256）
- [x] B5-2 适配器 skill（六块内容；11KB；`hidden: true` + 无 `stage`）
- [x] B5-3 `skill-tool-refs` 跳过 vendor + vendor/adapter 测试（`vendor-manifest` 4 条 + `hyperframes-adapter` 9 条）
- [x] B5-4 bash 守卫（`tools/pre-execute` 返回 `deny`；按「命令段 + 命令词」判，`grep` / `cat` / `git` 不误伤）
- [x] B5-5 12-03 文档 3 项状态修正（#4/#5/#6 与 #review 仍 ⏳，写明「只补知识面不补工具能力」）

### B6
- [~] B6-1 真机验收：**六项全未在真机跑过**（本会话无 GUI）。每项的验法与通过标准见 §9 B6-1 表；缺的就是一次真机跑（预览控制条 `clientHeight ≥41px` / 路线锁不再写 `build/manifest.json` / 混排能交付 / 响度自动校正 / TTS 预检零额度 / 分片 A/B 数据）
- [x] B6-2 文档四步（STATUS / canvas-ux-backlog / tracking / 本文档）
- [x] B6-3 全量门禁（typecheck + build + verify:loader + test:smoke 全 rc=0，4636 pass / 0 fail）
- [x] B6-4 分批提交（8 个 commit，**未 push**）

## 13. 明确不做（防 scope creep）

1. **不引入 HyperFrames 运行时 / CLI / 云能力**：只 vendor 文本，不碰 puppeteer、bun、Chrome 158。
2. **不把 9 个 skill 注册进 `skills/`**：不新增 9 份常驻 `description`；只留 1 个适配器。
3. **不改上游一个字节**：断链通过 resolver / vendor 路径映射解决，不改原文。
4. **不默认开分片**：`shards` 默认仍为 1，用户拍板不推翻。
5. **不用 `bgmVolume` 修 loudness**：它只改人声 / BGM 比例，不是响度校正旋钮。
6. **不伪造 `segmentRef`**：没有事实源就留空 + 给下一步，不编 `spec:s1`。
7. **不整片一刀切拒 `render_composition`**：混排必须放行。
8. **不把无头测试当真人验收**：预览控制条、拖动 p95 等必须真机过，过不了写「待真机」。

---

## 14. 建议的第一天

如果只开一天，按这个顺序做，能拿到最大确定性：

1. **B0-1**（预览修复收口）—— 已有代码，只差测试和 diff 清理。
2. **B0-2**（resolver）—— 为后面所有 skill 工作铺路。
3. **B1-1**（route 持久化）—— 这是唯一能同时解释「路线漂移」和「混排不能一刀切」的改法。
4. **B1-2**（文本层前置门）—— 零代码风险，直接命中 S2 根因。

做完这四项，再决定 B2 和 B5 谁先。**不要先做 HyperFrames 全量复制**：它不解决路线漂移，还会新增 9 份常驻 `description`。
