# Canvas Studio — CV 条目详情（§4 详情层）

> **本文件是什么**：`STATUS.md` §4.1 索引表的**详情层** —— 每条一个 `#### CV-xxx` 小节，
> 承载技术细节（详情 / 涉及文件 / 落地·验收）。
>
> **权威划分**：**状态以 [`STATUS.md`](./STATUS.md) §4.1 索引表为准**（唯一加/改入口）；
> 本文件只放细节，**不重复维护状态** —— 改状态请改 STATUS.md §4.1 那一行。
>
> **查法**：按号 grep，勿整读（本文件不在常读路径，整读只会白烧 token）：
> `grep -n "#### CV-311" docs/cv-details.md` / `grep -n -A6 "#### CV-311" ...`。
>
> **来源**：2026-10-13 由 `STATUS.md` §4 的「一句话 / 涉及文件 / 落地·验收」三格**原样搬出**，
> 零改写（迁移脚本带 CV 号守恒 + 内容子串守恒断言）。新增条目请同时补 §4.1 索引行 + 本文件小节。

---
#### CV-350 · render_composition 抽帧与报告进结果文本（REQ-034 O-01）

- **状态**：已完成·桌面验收通过（2026-10-20）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：schema 里早就有 `frames[]` / `report{}`，工具描述也承诺「先看这几张图再汇报」，但 `renderComposeResult` 只拼 `url + 纳入段数 + 音轨 + warnings` ⇒ **模型读不到**，于是自己去 `ls assets`、翻 `/tmp`、再用 ffmpeg 重抽 9 张。真机证据：`assets/` 里 14:38:31 一次性落 8 张 png，与 `pickSampleFrames`「4 均匀 + 转场中点，上限 8」完全吻合 —— 能力早就在跑，只差最后一步递给模型。修法：新增 `formatRenderReport()`（零值项省略），`renderComposeResult` 补两段 —— 逐行 `- 第 N 帧: <url>`；一行 `渲染报告：quality= · N 帧 · X.Xs · msPerFrame= · encodeMs · x.xxMB · Nkbps · warm=`。`compose_video` 无这两个字段时**整段跳过**（老调用方文本逐字符不变）。
- **涉及文件**：`src/host-tools.ts` / `tests/render-tool-contract.test.mjs`
- **落地/验收**：提交 `6bf3e7ca4f`。守卫 3 条（每个抽帧 url + 帧号 + 张数 / report 六项 / 无字段时不冒空段）；**反向变异**（`frames` 置空 + report 不拼）⇒ 2 条真红。**真机验收通过**（2026-10-20）。

> **〔2026-11-04 22:57 更正〕** 读图能力已于 CV-435 恢复：网关模型行补了 `input: [text, image]`，`read_image` 可直接读项目内本地图。本文中「不注册 read_image / 工具层硬拒 / 模型无视觉」等方案**已作废**，不再执行；后端 VLM 降级为**保底通道**（仅三种情况使用）。原结论保留为历史记录。（本注记原误插在「涉及文件」行中间截断了文件名，2026-11-05 归位。）

#### CV-351 · ML-10 动效覆盖口径修正（素材驱动片恒误报）

- **状态**：已完成·桌面验收通过（2026-10-20）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：连续 **7 次**渲染都报「动效覆盖仅占轨道总时长的 2%」。原分母 = 全部轨（bg 600 + 三镜 465 + 波形 600 + 文字卡 656 ≈ 2321），分子只累加 `animate/exit/fade/draw` ≈ 116 ⇒ 恒 5%。真正危害不是这一次误报，而是**一条永远为真的提示会训练 agent 无视整份体检**（下次真出 ML-02 也会一起跳过）。最终口径：**`video` 轨按「自己就在动」计入分子+分母**；分母只排除「自身无 `animate`/`exit` 的常驻装饰轨」（满画布 `shape` / 整片长 `audioViz`）。总纲原文的「分母排除 video」实测仍误报（剩文字卡 656 分母、17.7% < 30%），已按实测修订；「video 占比 > 40% 直接不判」在新口径下恒被前面吃掉、测不出差异 ⇒ **删掉，不留死分支**。
- **涉及文件**：`src/remotion/motion-lint.ts` / `tests/remotion-motion-lint.test.mjs`
- **落地/验收**：提交 `6bf3e7ca4f`。**双向断言**：真机样本 45% ⇒ 不报；同一样本删掉 video 轨 ⇒ 6.7% ⇒ 仍报。**反向变异**（常驻装饰轨重新计入分母）⇒ 红。**真机验收通过**（2026-10-20）。

#### CV-352 · 形状 box 中心语义统一与契约修正

- **状态**：已完成·桌面验收通过（2026-10-20）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：契约文档写 `box:{x:0,y:0,w:100,h:100}` 并称「铺满全屏」，而 `Shape.tsx` 是 `left/top` + `translate(-50%,-50%)` ⇒ **x/y 是形状中心**，`0,0` 只铺左上四分之一（实测同帧 `crop=8:8` 均值：`(20,20)` 处 `4 2 0` vs `33 15 8`）。agent 照抄 ⇒ 片头卡大面积纯黑，白跑 2 次渲染 + 一轮取色排查 + 一次 VL 误判。修法：示例改 `50,50,100,100` 并写明「`x`/`y` 是中心，`w`/`h` 是宽高」；新增 `boxStyle()` / `boxToRect()` 收敛这套几何（`Shape.tsx` 两处改用它，**CSS 输出逐字符不变、老 manifest 逐像素不变**）；`render_composition` 工具描述同步。
- **涉及文件**：`src/remotion/shape-geometry.ts` / `src/remotion/components/Shape.tsx` / `skills/code-driven-explainer/references/manifest-contract.md` / `src/host-tools.ts` / `tests/remotion-shape-box.test.mjs`
- **落地/验收**：提交 `6bf3e7ca4f`。守卫 5 条（`50,50,100,100` 矩形 = 全画布 / `0,0` 只占四分之一 / 文档示例串 / 工具描述串 / `boxStyle` 输出含 translate）；**反向变异**（示例改回 `0,0`）⇒ 红。**真机验收通过**（2026-10-20）。

---

#### CV-362 · inspect_image 像素级图像检测工具 + 先粗后精纪律
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·验收中（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：真机复盘（[session-postmortem](./session-postmortem-code-driven-explainer-2026-10-23.md)）P1-3：环境无 PIL/ImageMagick、`read_image` 对项目素材报错，agent 为「把代码 UI 落进表盘屏幕」手写 8 个 PNG 解码脚本（decode/an/an2/an3/an4/shot/cmp/cmp2/colors），烧 25 分钟与大量上下文。**修法**：① 新 `src/inspect-image.ts` 纯函数层（**零外部依赖**，node:zlib 手解 PNG：colorType 0/2/3/4/6 × bitDepth 1/2/4/8/16 × 行滤波 0-4 × 调色板/tRNS；JPG/WEBP/隔行 Adam7 显式报错带替代路径）+ 宿主工具 `inspect_image`：`mode:"profile"`（尺寸/位深/色彩类型）、`"bbox-dark"/"bbox-bright"`（亮度阈值包围盒，Rec.601 加权，超大图行抽样 ≤400 万像素；返回**画布百分比中心与宽高**——与 `render_composition` 的 box 同口径，x/y 中心、w/h 宽高，直接填轨道 transform/box）、`"colors"`（每通道 16 级量化主色 top-N，透明像素不计）。工具描述写明「**唯一像素真值来源，禁止手写 PNG 解码脚本**」。② 总纲「标准工作流」加**先粗后精**一行：用户要「快速出效果」→ draft 档 + 位置参数框先出一版按反馈调；声明「不需要精准」后**禁止像素量测**（总纲 11KB 硬闸余量极小，加字等量置换：压缩第 9 步与入口分流重复表述）。③ 平台事实清单 #12/#13：像素真值唯一来源 / 临时脚本写项目 `build/`、`/tmp` 会被沙箱清空。**登记**：tool-registry 计数 25→26 + 名单钉死、toolchain.md 绑定表、canvas-studio-tools.md §C2、docs/README.md、STATUS §3.4、tool-presentation 展示表（REQ-008①）、param-guard 参数分类表（filePath/threshold/topN，与 CV-361 的 manifestPath 一并）。**门禁实证（本 CV 的守卫价值自证）**：首次全量 smoke 抓出 4 处基线外红灯并全数修复——①裸抛守卫（inspect-image 12 处 `throw new Error` → `throwError('CS-USER-ERR')`）②参数分类表漏登记 ③零视频分流② 第 9 步须保留 `render_composition` 字样 ④REQ-008① 展示表漏登记；终验 **2111/2111 全绿、基线外新增 0**。
- **涉及文件**：`src/inspect-image.ts`（新）/ `src/host-tools.ts` / `src/tool-presentation.ts` / `src/param-guard.ts` / `skills/canvas-studio-creation/SKILL.md` / `skills/canvas-studio-creation/references/toolchain.md` / `docs/canvas-studio-tools.md` / `docs/README.md` / `tests/inspect-image.test.mjs`（新，11 条：合成 PNG 编码器造已知像素逐像素断言 + 工具契约）/ `tests/tool-registry.test.mjs`
- **落地/验收**：tsc×2 全绿；定向套件（inspect-image / tool-presentation / param-guard / error-system-guards / skill-tool-refs / skill-discipline / tool-registry）70/70；**全量 test:smoke 2111/2111、基线外新增 0**。**验收中**：重启桌面 → 对项目素材（如表体图）调 `inspect_image(mode:"bbox-dark")` 确认返回的画布百分比与实际屏幕区吻合；确认总纲「先粗后精」注入生效。

#### CV-361 · render_composition 传路径通道 + 尾部截断校验
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：真机复盘（[session-postmortem](./session-postmortem-code-driven-explainer-2026-10-23.md)）的两个渲染入参缺陷：① 长片内联 manifest 过大被截断后仍发起调用（agent 自述「manifest 被手工截断，还混入了多余的字段」），白烧一次 186s 渲染窗口；② 宿主校验只查**超长**（`end > meta.durationInFrames` → warning 裁切），从不查**缩水**（尾部轨道丢失照样放行）。**修法**：① 新增 `manifestPath` 参数（绝对路径，与 `manifest` 二选一，8MB 上限，绝对路径强制）——manifest 落盘后传路径，彻底绕开入参体积问题；② 新增 `manifestTruncationError()` 纯函数（`src/remotion/manifest.ts`）：`meta.durationInFrames` 必须 = 全部轨道最大结束帧（工具说明的明文契约），缩水即 `CS-USER-ERR` 并给修复指引（核对 tracks / 或把总时长改成 maxEnd）。**为什么不并进 `validateManifest`**：它被客户端校正路径复用（`client/remotion-render.ts:441`「校正结果必须仍能过校验，否则保留原样」），而 ffprobe 真值校正会合法缩短 video 轨 ⇒ 截断检测只放宿主工具入口。**同步**：工具描述 + 参数描述、`toolchain.md` 绑定表、`docs/canvas-studio-tools.md` §B4 参数表、`code-driven-explainer/references/manifest-contract.md` 头部（长片必须走 manifestPath + 组装自洽自查）。
- **涉及文件**：`src/host-tools.ts` / `src/remotion/manifest.ts` / `skills/canvas-studio-creation/references/toolchain.md` / `skills/code-driven-explainer/references/manifest-contract.md` / `docs/canvas-studio-tools.md` / `tests/manifest.test.mjs` / `tests/render-tool-contract.test.mjs`
- **落地/验收**：manifest + render-tool-contract 两文件 26/26；skill/tool-registry/tool-guardrail 门禁 24/24；tsdown + tsc×2 全绿。新增断言：截断报错含双帧数 + 「不要原样重试」+ 有意空尾出路；自洽/超长/结构不合法 → null（不越权）；manifestPath 在 JSON Schema 声明（否则模型传了被 schema 丢弃）；描述含「尾部完整性校验」判据（描述不可见 = 能力不存在）。**待桌面验收**：长片（>30KB manifest）走 manifestPath 渲染成功；故意传缩水 manifest（meta 总时长 > maxEnd）→ 渲染前被拦且报错含修复指引。



#### CV-360 · 压缩摘要请求输出超网关上限致 18 连败
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：真机会话复盘（[session-postmortem](./session-postmortem-code-driven-explainer-2026-10-23.md)）发现 18 次 compaction 全部 `400 invalid_argument: invalid llm request`，上下文只涨不缩烧到 215K/262K，turn 2/3 以 max-tokens 结束、输出退化成裸 `<｜DSML｜` 标记。**根因链**：`dsh-plugin-desktop/cordis.patch.yml` 里 compaction-basic 零配置挂载 → `maxTokens = config.maxTokens ?? headroomTokens`（`compaction-basic/src/config.ts:76`）落到默认 **65536** → 摘要请求 wire 上带 `max_completion_tokens: 65536`（pi-ai 对非 deepseek.com 域名用 `max_completion_tokens` 字段）→ 超 DramaServer `/v1/llm` 的 **32k 输出上限** → 每次压缩 400。普通对话从不带该字段（pi-ai 只认 `options.maxTokens`，调用方不设就不发）⇒ 全部成功，形成「18 连败 + 对话正常」的全有全无模式。重试无降级：pre-step 每步再触发（18 次），`compaction/summary-error` waterfall 无监听者，llm-retry 不覆盖压缩旁路调用。**实测对照（2026-10-23， DramaServer 真机）**：`max_completion_tokens` 65536 → `400 {"code":"invalid_argument","message":"invalid llm request"}`（与会话记录逐字节一致）；32768 → 200；1024 → 200。**修法（全部落在可编辑区，不动 submodule）**：① `cordis.patch.yml` compaction-basic 显式 `config.maxTokens: 32768`（根修）；② `canvas-studio/src/gateway.ts` 模型行补 `maxTokens: GATEWAY_MAX_OUTPUT_TOKENS(=32_768)` —— compaction 的压力预留 `reservedCompletionTokens` 会取适配器 `defaultMaxTokens`（← 模型行 maxTokens）计入输出预留，压力阈值从「预留 65k」修正为 32k，触发时机不再虚晚。**升级即生效**：老安装的重启路径 `recoverGatewayFromCache` → `applyGatewayConfig` 走 deep-strict 比较（不走只含 `{apiBaseUrl, models[code,displayName]}` 的指纹门），旧形状 profile ≠ 新形状 → 自动重写网关行。
- **涉及文件**：`dsh-plugin-desktop/cordis.patch.yml` / `canvas-studio/src/gateway.ts` / `canvas-studio/tests/gateway.test.mjs`
- **落地/验收**：gateway 单测 5/5（含新增守卫：每个模型行 maxTokens=32768 且 < 65536）；tsdown + `tsc -p tsconfig.json` + `tsc -p tsconfig.client.json --emitDeclarationOnly` 全绿；cordis.patch.yml 用 yaml 解析器验证 compaction-basic 节点形状 `{config: {maxTokens: 32768}}`。**待桌面验收**：重启桌面 → 跑一次长会话（或直接复现 189K+ 上下文）→ 确认 `compaction/end` 不再带 error、出现 `compaction/summary` 成功事件。**遗留（纵深防御，另立项）**：压缩持续失败对用户可见的警示条 + `compaction/summary-error` 降级监听（N 连败后持久收缩选区重试）；DramaServer 侧 400 应带字段名与上限值（服务端立项）。

#### CV-359 · 渲染工单滞留改派 + 画布页轮询保活
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：修 10-20 起真机 `render_composition` **11 连败**（10-20 九次 + 10-23 两次；全部 `CS-RENDER-TIMEOUT`，签名恒为「RenderHost 已创建 → 恰 5min `idle` 销毁 → 超时」，日志在 `~/Library/Application Support/VideoBuddy/logs/`）。**双根因**：① **画布页轮询自杀** —— `client/index.ts` 的 `pollRenderJob` 在「pending 扑空 ⇒ 立刻 `stopRenderPoll`」，而宿主建单发生在工具 execute 的校验/素材探测**之后**（可达几十秒）⇒ 最早几拍必然扑空 ⇒ 停表后再也没人认领工单；且 `onToolFinished` 只对 workflow 工具触发，`render_composition` 的停表线（L2033）是**死代码**，成功路径没有任何带 runId 的收工信号。② **执行者 3s 钉死不换派** —— O-06 的 `pickExecutor` 冷启等 3s 不到就永远钉 `client`，而 RenderHost 正是 O-06 为「画布页不在/不可见」建的替补 ⇒ 替补永远接不了盘。两个坏点互相掩护成 100% 失败。**修法（客户端）**：新 `src/render-poll-gate.ts` 纯函数决策表（`claim/mirror/hold/stop`）——在飞 `render_composition`（`inflightRenderRuns` Set，runId 记账）期间扑空只 `hold`；收工统一由结算回调清账：失败/取消走 `onToolError`/`onToolCancelled`（已有 runId），**成功路径新增 `onRenderToolSettled` 钩子**（asset-capture 成功分支补发）；`armPendingTimer` 兜底超时也放计数（事件丢失的最后一道）；「在飞但项目没同步出来」hold 并 warn 一次。**修法（宿主）**：`claimRenderJobFor` 加第三参 `ClaimRenderJobOptions`，**滞留改派** —— owner=host 扑空时找「已派发、`RENDER_HOST_TAKEOVER_GRACE_MS`(15s) 内画布页从未 claim、窗口 `renderHostReady()`」的 client 单接管（executor 翻转 + 补装心跳看门狗 + `onTakeover` 留痕）；client claim 即打点 `clientClaimedAt` ⇒ 看过的单永不抢（防双渲/渲一半重来）；`armTimeout` 打 `dispatchedAt` 作宽限起点。**留痕日志**：改派 warn（pending 路由）+ 窗口自报 `unsupported`/`error` warn（状态路由，去重到状态变化）——后者针对「窗口自报一拍就停手、5min 被 idle 回收、全程无日志」的盲区。**探针**：新 `scripts/probe/render-host-e2e.probe.mjs`（三阶段 Electron 探针，运行方式见文件头），阶段 3 用**真实** `runRenderJob`+`claimRenderJobFor`+真实隐藏窗口跑改派全链路。
- **涉及文件**：`src/render-poll-gate.ts`（新）/ `src/remotion/render-job.ts` / `src/routes.ts` / `src/asset-capture.ts` / `src/client/index.ts` / `tsconfig.client.json` / `tests/render-poll-gate.test.mjs`（新 4）/ `tests/render-host-executor.test.mjs`（+6 改派用例）/ `scripts/probe/render-host-e2e.probe.mjs`（新）
- **落地/验收**：验证链四步全绿（typecheck / build / verify:loader / `test:smoke` **2095·2095**），新增 10 条断言全过；**反向变异**（决策表 hold 行改成 stop / 接管不补装看门狗 / 去掉 clientClaimedAt 判据）各红一条，用例注释写明。**探针实测（Electron 43.4.0）**：窗口冷启 **124~155ms**（« 3s warmup 预算 ⇒ 桌面 11 连败期间窗口更可能是自报 `unsupported` 后停手，新日志下次可直接判）；真实渲染出片 250ms/20208 字节；改派全链路 15.6s 接管 → 出片 → 无超时。**待桌面验收**：重启桌面 → 对话里让 agent 出一条 draft 成片（画布页开着）→ 出片；再关掉画布页只留对话 → 再出一条 → 15s 内改派日志出现 → 仍出片；日志里若见「渲染窗口自报 unsupported」即新问题（WebCodecs 在桌面隐藏窗口不可用），另行排查。

#### CV-358 · 余额接真实数据：只读路由与左栏卡
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B15，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：方案 [DramaServer-管理面接口接入方案.md](./plans/DramaServer-管理面接口接入方案.md) §P3 的**积分一条线**（P2 欠的 `refreshBalance` 一并补齐）。**开工前先按代码核对了文档，四处与实际不符已就地修正**：① 画布没有「顶栏」，落点是左栏已有的 `.csCredits` 占位卡（REQ-030 ③ 时代的 `0 / 1,000` + 置灰「升级套餐」）；② 后端 `/v1/credits/balance` **没有总额度字段**，`/ 1,000` 那个分母是前端常量 ⇒ 改成「可用 + 冻结行」，不自造分母；③ 「结算后刷一次」不能挂 `callDrama` 的 finally（那只是释放出队槽位，服务端还没结清），真正的结束信号是 client `pollGenerationQueue` 里 `queuePollNeeded()` 转 false；④ `store.generationQueue` 不能当忙碌判据 —— `generationQueueStateOf` 在「有 active、无 waiting」时返回 null（单任务恒显示空闲）。**落码**：`src/contracts/account.ts` 定 `AccountCreditsView`（enabled / signedIn / disabled / balance / fetchedAt / error，状态判断全在 Host）；`src/account-state.ts` 加余额三态 + 30s TTL + `refreshCredits(force)`（不抛错、**不写退避窗口** —— 余额是主动刷新语义，429/503 靠下次点击自然重试；在飞去重）+ `creditsView()` + `markCreditsStale()`，**token 直接从 `auth-session` 会话缓存取而不另存一份**（抄一份会在「退避窗口内 / 幂等命中」两个提前 return 的分支漏更新 → 拿旧 token 换 401，表现为余额莫名空白）；`src/generate-queue.ts` 加 `setGenerationSettledHook`（`finally` 里 `pump()` 之后调、异常吞掉），由 `index.ts` 接线到 `markCreditsStale`；`routes.ts` 新增 `GET /canvas-studio/account/credits`（`requestAllowed` 只读守卫、`?refresh=1` 绕 TTL、未登录/未启用返回 **200 降级体**、读失败保留旧值不 500）。UI：卡体抽成 `src/client/CreditsCard.tsx`（七态收口：本地模式隐藏 / 未登录「登录后查看」可点弹登录 / 首帧 `—` / 正常 4 位小数 / 冻结行 / 失败标灰留数字 / 403「账号受限」），`src/client/credits-store.ts` 单例 + `refreshCreditsAfterGeneration()`（空闲即刷 + **6s 复检**兜住异步结算，连续生成不叠计时器），`src/account-format.ts` 的 `formatCredits` 固定 4 位小数（**不抹零**：0.0500 不能变 0）。
- **涉及文件**：`src/contracts/account.ts`（新）/ `src/account-state.ts` / `src/account-format.ts`（新）/ `src/generate-queue.ts` / `src/index.ts` / `src/routes.ts` / `src/client/api.ts` / `src/client/credits-store.ts`（新）/ `src/client/CreditsCard.tsx`（新）/ `src/client/StudioFrame.tsx` / `src/client/index.ts`（队列空闲触发）/ `src/client/styles.ts` / `tsconfig.client.json` / `tests/account-state.test.mjs`（+7）/ `tests/account-routes.test.mjs`（新 5）/ `tests/account-format.test.mjs`（新 4）/ `tests/visual-tokens.test.mjs`（REQ-030 守卫改判据）
- **落地/验收**：验证链四步全绿（typecheck / build / verify:loader / `test:smoke` **2085·2085**），新增 16 条断言全过。**反向变异三条各红一条**：陈旧标记失效 ⇒ `markCreditsStale` 用例红；失败时清空旧值 ⇒ 429 保留旧值用例红；升级钮改成可点 ⇒ REQ-030 守卫红。**旧守卫同步**：REQ-030 ③ 原本断言「StudioFrame 里有 `csCreditsUpgrade" disabled`」并盯着静态占位，卡体抽出后改判据 —— 升级钮仍必须 disabled 且**不得接 onClick**，并新增「不得再出现 `1,000` 假分母」「主数字必须取 `available_balance`」「`csCreditsStale`/`csCreditsHint`/`csCreditsRowBtn` 三个新类必须与 styles 成对」。**待桌面验收**：登录后左栏出现四位小数余额（与 `GET /v1/credits/balance` 一致）→ 跑一次生成 → 数字下降（不必等 30s）；点卡片强刷；断网/503 时数字保留并标灰；登出后数字消失。

#### CV-357 · DramaServer 模型网关接入 LLM（方案 P4）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B15，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待桌面验收 + L6 真实链路（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：方案 [DramaServer-管理面接口接入方案.md](./plans/DramaServer-管理面接口接入方案.md) P4。**0.2.1 重评估（2026-10-22）**：三 seam 全在（`ctx.get('configEditor')` 的 `entries()/edit()` 面、`credentials.set`、llm-pi-ai 监听 `internal/config` 行级热重放）→ **spike 免除、无需升级 DSH**（推翻原拍板 0.2-5 的升级前提）。**落码**：`src/gateway.ts` 纯函数（`gatewayProfile` 行生成 / `mergeGatewayConfig` 只动自己的行 + 用户 provider 保留 + 空目录移除防复活 / 指纹无变化不写 / `gateway-catalog.json` 目录缓存 0600 / `publishGatewayCredential`）；`src/index.ts` 装配 `applyGatewayConfig`/`reconcileGateway`（串行队列 + unavailable 不推进指纹）+ 启动期缓存恢复（一次性 3s 延迟重试）。路由 `canvas-studio-gateway`（displayName 'DramaServer'，`openai-completions`，baseURL `<businessApiBase>/v1/llm`），凭据 `CANVAS_STUDIO_GATEWAY_TOKEN` 随每次会话推送轮换。**背景**：宿主模型目录 `buildModelCatalog` 只列已注册 provider 且凭据解析失败的组整体剔除 → 本项是聊天「暂无可选模型」的唯一修复路径。
- **涉及文件**：`src/gateway.ts`（新）/ `src/index.ts` / `tests/gateway.test.mjs`（新）
- **落地/验收**：验证链四步全绿（gateway 测试 5 条全过；裸抛守卫拦下 2 处 `throw new Error` → 改状态返回）。**⚠️ 桌面二轮实测（2026-10-22）修正落行路径**：configEditor.edit 的 Loader 全量重放被「2 entries did not activate」（hmr 缺 `--expose-internals` / product-telemetry 缺 `DSH_CLIENT_VERSION`，桌面壳历史遗留，与网关无关）整体拒绝并回滚 → 网关行无法落地，重放期插件反复重挂疑似引发窗口闪退观感。**改走 `settings.mutate`**（桌面「模型」页同一条写路径：llm-pi-ai 用户层 volatile 写 → volatile-update 热重注册，不做全量重放、不依赖其它 entry 激活状态），`mergeGatewayConfig` 随之退役（路径 op 取代整段合并）；编排层目录回调失败时清 `catalogFetchedAt` 允许下次推送重试。**待桌面验收**：登录后设置 → 模型「DramaServer 官方模型」区块点亮（模型列表 + 设为默认）；聊天页模型选择器出现 DramaServer 组；L6：`DRAMA_ACCESS_TOKEN=… node scripts/live-e2e-management.mjs`。

#### CV-356 · 登录 bootstrap 管理面编排（方案 P2）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B15，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：方案 P2。`src/account-state.ts` 模块级单例（与 auth-session.ts 同风格，deps 注入保可测）：routes.ts 的 auth/session 路由在 `setAuthSession` 后 fire-and-forget `notifyAuthSession(token)`（幂等去重：同 token + 目录 TTL 5min 内只发布凭据不重打接口；进行中复用同一 Promise），`clearAuthSession` 后 `notifyAuthCleared()`（reset；目录缓存与网关行保留，重登录即刷新）。错误策略对齐 api(10).md §6：401 静默（client 重推即重试）、403 置禁用态停止业务请求、429 按 `Retry-After` 退避（无头默认 30s）、503 固定退避、500 记日志不重试；bootstrap 失败不回滚登录态、不影响推送响应。启用闸 = `businessApiBase` 非空 && `supabaseUrl` 非空（live 读取）。
- **涉及文件**：`src/account-state.ts`（新）/ `src/routes.ts` / `tests/account-state.test.mjs`（新，stub 全局 fetch）
- **落地/验收**：验证链四步全绿；编排测试 6 条全过（幂等 / 401 / 429 窗口内零请求但凭据照发 / 403 禁用 / 未启用零请求 / reset）。**⚠️ 桌面首轮实测（2026-10-22）抓到回归**：`runBootstrap` 把 DeviceRegistry 的方法作为**裸引用**传给 DramaClient → 调用时 this 丢失 → `Cannot read private member #deviceId`，sync 从未发出（设备文件/目录/网关行全缺，官方区块仍「待接入」、聊天仍「暂无可选模型」）；修法 = 三 getter 包箭头函数，新增**真 DeviceRegistry 实例**回归守卫（fake 普通对象测不出 #私有成员问题）。**待桌面验收**：登录后 Host 日志出现「管理面 bootstrap 完成」；登出后再登录不重复登记设备。
- **残余（2026-10-23 核对）**：方案 P2 原计划的 `refreshBalance()` 与 credits TTL 缓存**未实现** —— `drama-management.ts` 的 `creditBalance()` 至今无调用方。该项与 P3 的余额路由/UI 合并推进（见方案 §0.5 / §P3「积分落地清单」），不单独立项。

#### CV-355 · 管理面协议客户端与设备标识（方案 P1）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B15，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：方案 P1。`src/drama-management.ts`：`DramaClient`（`sync` / `listTextModels` / `creditBalance`；Bearer 头；`fetchImpl` 注入保可测；`ApiError {code,status,retryAfterSeconds}` + `parseApiError` 错误信封解析——code 优先、Retry-After 单取、非 JSON 体回退 HTTP 文案；`name` 字段改 `VideoBuddy Desktop`）。`src/device-registry.ts`：`$DSH_HOME/canvas-studio/device.json` UUID v4、0600、损坏重生成、跨启动复用（**不随 assetDir 换库迁移**）。`src/host-config.ts`：新增 `businessApiBase`（默认 `http://117.50.108.73`；清空 = 管理面整体降级关闭）。
- **涉及文件**：`src/drama-management.ts`（新）/ `src/device-registry.ts`（新）/ `src/host-config.ts` / `src/index.ts`（base 兜底 + DeviceRegistry 装配）/ `tests/drama-management.test.mjs`（新）/ `tests/device-registry.test.mjs`（新）/ `package.json`（+devDep `dsh-config-editor`）
- **落地/验收**：验证链四步全绿；客户端测试 4 条（错误信封 429 Retry-After / sync 形状与 device body / models null → []）+ 设备测试 2 条（复用 / 损坏重生成 / 0600）。**待桌面验收**：登录后 `$DSH_HOME/canvas-studio/device.json` 生成且重启不变；服务端设备记录 `name=VideoBuddy Desktop`。

#### CV-354 · 模型设置页 0.2.1 断线修复 + DramaServer 官方区块 + 折叠行重设计
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B15，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：用户报「设置 → 模型」页签整页空白（错误卡「连接服务不可用…」）。**根因**：2026-10-21 DSH 0.2.1 迁移（`086b57f0e4`）只迁了类型 seam，**漏了 wire 面**——0.2.1 删除 `connection.api` 门面（`ConnectionHandle` 仅剩 rpc/generation/state），wire 接口改为 `ctx.remote.<namespace>` 命名空间服务；面板 `getModelApi: () => ctx.get('connection')?.api` 恒为 undefined。** blast radius 比页签大**：同闭包的 `getCredentials` 同断 → SettingsModal 的 Drama/TinyFish/fal 三处密钥保存与状态查询全部失效。**修法**：① 子 fiber `STUDIO_CLIENT_INJECT` 补 `remote.llm`/`remote.settings`/`remote.credentials` 三座位（与官方 ui-settings-models 同款；只等 `remote` 根服务会在 mount 完成前拿到空面）；② contracts 的 `CanvasStudioModelApi`/`CanvasStudioCredentials` 改为 `TypertRemoteNamespaceMap` 索引收窄（**不手写方法签名防漂移**；类型来源 = `@deepseek-ai/dsh-llm/remote` + `@deepseek-ai/dsh-api-settings-controller/remote` 的生成投影，零运行时 import）；③ 面板调用迁移（`llm.providers({})` → `listProviders()`+`listConfigurableProviders()` 客户端并集、`settings.mutate` 位置参数、`credentials.describe` 64/批、冲突码 `settings-conflict` → `settings/conflict`）；④ 版面按交互稿（`docs/plans/model-settings-redesign-mockup.html`，用户已确认）重排：默认模型 → **DramaServer 官方模型只读区块**（识别 `canvas-studio-gateway` 行；P4 落地前「待接入」暗态占位，不伪造登录态/reserved 纪律）→ **我的 Provider 折叠行**（行头 = 名称+徽标+密钥状态点+模型摘要+设为默认/移除，点「编辑」展开、同时只展开一张，对齐官方行卡模式）→ 折叠未用官方 provider → 添加自定义。**拍板记录**（2026-10-22 与用户对齐）：官方区块独立呈现 / 只读+设默认（Host reconcile 会覆盖手改）/ 先修复+骨架占位（不与方案 P1–P4 捆绑）。目录纯函数抽 `src/model-directory.ts`（join/deriveKeyRef/asModelIds/分区/摘要/网关识别）。
- **涉及文件**：`src/client/index.ts` / `src/client/contracts.ts` / `src/client/ModelSettingsPanel.tsx` / `src/client/SettingsModal.tsx` / `src/client/styles.ts` / `src/model-directory.ts`（新）/ `tests/model-directory.test.mjs`（新）/ `tsconfig.client.json` / `package.json`（+devDep `dsh-api-settings-controller`）
- **落地/验收**：验证链四步全绿（typecheck / build / verify:loader / test:smoke 0 失败，新增 6 断言全过；裸抛守卫拦下 SettingsModal 3 处 `throw new Error` → 已改 `throwError('CS-CLIENT-ERR')`）。**待桌面验收**：模型页签出完整内容； Drama/TinyFish/fal key 保存与徽标恢复；官方区块「待接入」暗态可见；折叠行交互正常。注：P4 网关落地后官方区块自动点亮（读同一份 settings 存储，无需再改 UI）。

#### CV-353 · skill 第 8 步补配音决策（REQ-034 O-14）

- **状态**：已完成·桌面验收通过（2026-10-20）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：真机用户第一句反馈就是「除了音效，没有听到念台词的声音」，TTS 直到第 88 次调用才出现 —— 多 1 轮渲染 + 3 次 TTS + 3 次重做 ≈ **30 分钟**。根因：`write_script` 第 8 步只讲对白怎么写进提示词，**没有一步决定「谁把它念出来」**。修法：第 8 步补「**有字幕/台词就必须定配音**」—— 逐步确认下用 `ask_user_choice` 问「是否需要配音（推荐：需要）」；放手跑按形态默认（对白片必配、纯图文卡不配）；结论写进 `narration` / `sound`。
- **涉及文件**：`skills/canvas-studio-creation/SKILL.md` / `tests/skill-discipline.test.mjs`
- **落地/验收**：提交 `6bf3e7ca4f`。守卫 4 条（含「有字幕/台词就必须定配音」「是否需要配音」「放手跑按形态默认」「写进 narration/sound」）+ **11KB 体积硬闸首次编码成测试**（实测 11,145B ≤ 11,264B）。**真机验收通过**（2026-10-20）。

#### CV-316 · 登录 P2.2：聊天也判登录（未登录不得给 LLM 发消息）

- **状态**：已完成·桌面验收通过（2026-10-15）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：产品侧拍板「与 agent 聊天也需判登录，未登录不得给 LLM 发消息，处置同为弹登录窗」——**推翻 P2 有意画的「未登录仍可问问题」边界**（聊天阶段会产出剧本、且整体要迁到后台 ⇒ 按消耗型对待；现在登录也没有门槛）。**关键结构（目标：不留口子）**：① 新增**唯一发送实现 `sendChatText(sessionId, text)`**（`client/index.ts`）—— 未登录 → `requireSignIn()` 弹登录窗 + 抛 `AUTH_REQUIRED_CODE`（**零发送**）；程序代发全部经它：`wakeAgent` 自动唤醒、效果测试编排两处。收敛理由：用户输入走 `conversation.sendSession`（宿主 facade）、程序代发走 `conversation.send`，**是两个方法** —— 只在 facade 上挂闸，这两条照样发得出去（测试同样要求登录，不留例外）。② 宿主 facade 包装 `conversation.sendSession` 函数体**最前**挂闸 → 返回 `{kind:'error'}` 保草稿；位置**必须在 `claimAndSend` 之前**（否则未登录会先把首页 draft 认领成项目，草稿与空项目双输）。③ 码字面量收敛为常量 `AUTH_REQUIRED_CODE`（`api.ts`，client 侧唯一来源）—— 判断与抛码都从它取。**拍板细节**：登录后**不自动补发**被拦消息（草稿保留、用户再点一次，与 P2「不阻塞等待登录」一致）；不做未登录常驻提示（点发送时弹窗即可）。**已知残余（如实登记）**：facade 特征检测失败时包装不安装 ⇒ 那条路上闸会失效（目前只有一条 warn 日志兜着）；**无 L3 兜底** —— 聊天发往的是**宿主的 LLM**、canvas-studio 不碰 dsh 本体 ⇒ 将来聊天迁到后台时**后台必须再判一次**。
- **涉及文件**：`src/client/index.ts` / `src/client/api.ts` / `src/client/auth/auth-store.ts` / `tests/auth-entry-gate.test.mjs`
- **落地/验收**：2026-10-15 落地（提交 `a254727f20`，5 文件 +161/−52）。守卫扩到 **7 条**（唯一实现在闸之后 / **全仓不得直调 `conversation.send(`** / facade 闸在 `claimAndSend` 之前 / 两条程序代发都经唯一实现），**反向变异两红**（掐掉 `sendChatText` 的闸 → 红；`wakeAgent` 改回自己取句柄 → 红；均已还原）；定向 **403/403** 全绿；**真机验收通过**（预期 G：退出登录 → 对话框发消息 → 立刻弹登录窗、消息没发出去、草稿保留、零网络请求；清空 `supabaseUrl` 时聊天照旧）

#### CV-315 · 登录 P2.1：本地直连入口补前置登录闸（修「点了没反应」）

- **状态**：已完成·桌面验收通过（2026-10-15）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：用户报「退出登录后点画布节点的『发送/重试』**毫无反应**（预期弹登录窗），但经 agent 调后台工具时登录窗照弹」。**根因不是闸失效**（Host fail-fast 零网络，正常）—— 是**同一个 `CS-AUTH-001` 两条通道收口不同**：工具通道经 `asset-capture` 认码 → `onAuthError` → `handleAuthError` → `requestLoginPrompt()`；而画布节点卡是 **UI 直连路由**（`NodeInputCard.send` → `retryNode` → `POST /canvas-studio/generate`），其 `catch` **只写 `node.error`**。全仓 `requestLoginPrompt()` 原本只有 `handleAuthError` 一个调用点 ⇒ **弹窗桥只挂了「工具事件」一根线**。观感上「完全没反应」是三件事叠加：未登录时 fail-fast 是零网络本地 400（loading 只闪一帧）+ 发送后卡片自动关闭（用户视线在卡片上）+ 唯一反馈是**节点头上的红标**而它正好在视口外。**修法**：① `auth-store` 新增 `needsSignIn()`（纯判据）/ `requireSignIn()`（判据 + 弹窗），作为 **L1 唯一前置闸**（`unconfigured` 放行 —— 免登录部署不受影响）；② `api.ts` 新增 `isAuthRequiredError(cause)`，`CS-AUTH-001` 码字面量在 client 侧收敛为一处；③ `retryNode` 闸前置（刻意的位置：`isReplayable` **之后**、写 `isLoading` **之前**）—— 不满足则不进加载态、不动节点；`catch` 认码 → 弹登录窗 + **不写 `node.error`**（可恢复态不标红，与 `asset-capture` 同语义）；④ `StudioFrame` 新增 `resolveRefsForProject`（**唯一实现**，画布浮层与详情抽屉两个调用点共用）并挂闸，`resolveStudioRefs` 直接调用点 2 → 1；⑤ `signOutAuth()` 补一次**等待落地**的 `SIGNED_OUT` 推送，收掉「退出登录 → 立刻操作」带着旧 token 出网的竞态窗。**刻意不做（有实测依据）**：`promoteDeferredAssets` 不加闸（失败已静默 + Host 零网络，加闸只会让登录窗在后台无故弹出）；`/canvas-studio/upload-video` 不加闸（`importVideoAsset` 实测只落盘 + ffmpeg 探时长，**不碰 Drama** —— 旧注释已过期）。
- **涉及文件**：`src/client/auth/auth-store.ts` / `src/client/api.ts` / `src/client/index.ts` / `src/client/StudioFrame.tsx` / `tests/auth-entry-gate.test.mjs`（新）
- **落地/验收**：2026-10-15 落地（提交 `b3cc34d243`）。新增守卫 `tests/auth-entry-gate.test.mjs` **6 条**（含**闸调用点白名单** + 「只读入口不得挂闸」反向断言 —— 防只读入口挂闸让登录窗自己乱弹），**反向变异已验红**（换成纯判据丢弹窗 → 红；认码后写 `error:` → 红；均已还原）；定向 **79 + 284** 全绿；既有守卫 `canvas-prompt-edit` 的「解析必须走 client api」断言随内联外移做等价改写（意图保留、位置移动）。**真机验收通过**（预期 E/F：退出登录点节点发送/重试 → 立刻弹窗、节点不标红、不进加载态；参考槽「添加参考」同样弹窗）

#### CV-314 · 登录 P2：Bearer 注入 + CS-AUTH-001 401 自愈链

- **状态**：已完成·桌面验收通过（2026-10-15）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：① **Host 单点** `src/auth-session.ts` 新增 `dramaAuthHeaders()`（Bearer 唯一取值点；**未登录返回空对象 `{}`**，不塞假请求头）与 `setDramaAuthRequired()` 鉴权闸开关。② **Host 注入** `src/generate.ts`，**4 处 Drama fetch 全部注入**：`dramaPost`（submit）/ `dramaJobRequest`（poll）/ `ensureDramaReachable`（health）/ `uploadBytesToDrama`（upload）；**消耗型请求**（submit/upload）在鉴权开启且无 token 时 **fail-fast 抛 `CS-AUTH-001`（零网络请求）**，poll/health 是容错型**不设闸**；HTTP 401 在 5xx 重试分支**之前**归一为 `CS-AUTH-001`（且 submit 不重试）。③ **错误码** `src/errors/catalog.ts` 新增 **AUTH 模块** + `CS-AUTH-001`（受众 user+agent / 场景 conversation / guided），文案「本次操作需要登录（未登录或登录态已失效）。」④ **装配** `src/index.ts` `syncDramaAuthRequired()`：按设置里 `supabaseUrl` 非空 **live 驱动**开关（挂进 `installSettingsSection` 的 setSource/onChange + 装载期首次同步）；**清空 `supabaseUrl` = 回到免登录旧行为**（测试 / 自托管环境零影响）。⑤ **Client 自愈**：`asset-capture` 认 `CS-AUTH-001` → **移除占位节点（不标红 —— 401 是可恢复态不是故障）** → 新 `onAuthError` hook；`client/index.ts` 接线：signed-in 且 60s 窗外 → `refreshAuthSessionSilently()`（静默 `refreshSession()` + 推 Host）→ agent 按 recoveryHint **原样重试一次**（60s 窗去重防风暴）；未登录 / 续期失败 / 窗内再 401 → `requestLoginPrompt()`。**设计取舍（对 P1 交接的一处落地偏差，已认可）**：P1 写「无 token 时返回 auth-required，登录成功后原操作继续」，落地为 **fail-fast + 登录后重试** —— Host 侧做「阻塞等待登录最长 5min」会让 agent 回合静默挂死 5 分钟，体验与可控性都差；语义等价且链路短。**踩坑两条（必读）**：① `dramaPost` 的 401 `throwError` **必须写在其 `try/catch` 块之外**（写进 try 会被自家 catch 当网络错误吞掉并走重试，最终错误归一成 `CS-NET-001`）；② `uploadBytesToDrama` **不得无条件带 `headers` 键**（`headers: {}` 空对象也会红 CV-137 守卫 —— 防丢 FormData boundary；正确写法是有值才挂、无值完全不带该键）。
- **涉及文件**：`src/auth-session.ts` / `src/generate.ts` / `src/errors/catalog.ts` / `src/index.ts` / `src/asset-capture.ts` / `src/client/index.ts` / `src/client/auth/auth-store.ts` / `src/client/StudioFrame.tsx` / `tests/auth-bearer.test.mjs`（新）
- **落地/验收**：2026-10-15 落地（提交 `7082ef037b`，10 文件 +477/−14）。`tests/auth-bearer.test.mjs` **6 条**：header 注入三端点（有 token 时 submit/poll/upload 带 Bearer）、fail-open（鉴权关 + 无 token 照常放行）、fail-fast（鉴权开 + 无 token 零网络抛 `CS-AUTH-001`）、upload/submit 401 归一且 submit 不重试（fetch 全打桩，submit 用例走真 `generateAsset` + 纯桩 registry、**不建临时目录**）；定向 73/73 绿；**真机验收通过**（预期 A~D：已登录带 Bearer 正常出图 / 未登录立即弹窗不发请求 / 401 无感续期重试 / 清空 `supabaseUrl` 免登录回归）

#### CV-313 · 登录 P1：Supabase Google PKCE 登录闭环

- **状态**：已完成·桌面验收通过（2026-10-15）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：登录能力从零到闭合（Host + Client 双侧）。**Host**：`src/auth-loopback.ts`（127.0.0.1 **随机端口**回调 + 一次性 pending，防串台）、`/canvas-studio/auth` 三条路由（loopback / pending / session）、`src/auth-session.ts` 内存缓存、`src/host-config.ts` 增 `supabaseUrl` / `supabasePublishableKey`（沿用 reelsbuddy-auth 项目默认值）。**Client**：`src/client/auth/`（supabase-js **PKCE**，**四时机**推送 token 给 Host，轮询回调 + 5min 超时复位 + `visibilitychange` 补推）、`LoginModal`（左渠道 / 右循环视频 `assets/login/intro.mp4`）、`UserCard` / `RailStrip` **三态**（未登录 / 登录中 / 已登录），登录成功自动收起弹窗。**守卫**：`verify-client-loader` 由一层升级为**两层**（注册 + **factory 执行**），拦 tsdown 默认 externalize dependencies 导致的 bundle `require` 泄漏 —— **本次真机踩坑**：supabase-js 须显式 `noExternal`，否则运行时 `require` 直接崩。
- **涉及文件**：`src/auth-loopback.ts`(新) / `src/auth-session.ts` / `src/host-config.ts` / `src/routes.ts` / `src/index.ts` / `src/client/auth/auth-store.ts`(新) / `src/client/auth/LoginModal.tsx`(新) / `src/client/{StudioFrame,UserCard,RailStrip}.tsx` / `src/client/{styles.ts,api.ts}` / `scripts/verify-client-loader.mjs` / `tsdown.config.ts` / `tests/auth-loopback.test.mjs`(新) / `assets/login/intro.mp4`(新，4.7MB)
- **落地/验收**：2026-10-15 落地（提交 `8fc99b4905`，18 文件 +1199/−31，**已推送 origin/dev**）。`tests/auth-loopback.test.mjs` **5 条（真 HTTP）**；**真机验收通过（2026-10-15）**。后续阶段（P2 token 通道 / P2.1 前置闸 / P2.2 聊天闸）见 CV-314~CV-316；下一阶段 P3 计费拦截待后台给额度接口（拦截点唯一 `wrapStudioToolDefinition`）。

#### CV-312 · skill 入库：bible-story-director（圣经故事导演 · 故事名 → 九节拍摄定稿）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（用户需求原话「帮我做一个给一个圣经故事名字，就能一步一步拆解成项目可用的剧本的 skill」；需求四项拍板：只做剧本层 / 先可读稿再落盘 / 内置表+联网兜底 / 默认 60s 成人写实；另三项：忠实原文 / 加守卫测试 / 命名 `bible-story-director`）。**定位＝「故事名 → 九节 `storyboard.json`」的内容拆解器**，不发明新契约，直接落在既有「拍摄定稿」九节上（§00 创意前提 → §08 硬约束）。**九步 → 九节落点**：S1 出处定位（书卷·章:节 + 一句话摘要）→ `§01`；S2 时代考据（服饰/建筑/器物/人群，每条带 source）→ `§01`；S3 主题 + 情感弧线 + 结局处理 → `§00`；S4 人物表（人读 profile + 机读 `lockedPrompt`）→ `§05`；S5 幕→场→节拍链（每拍标时长占比）→ `§04` 骨架 + `meta.targetDuration`；S6 旁白逐句（中文、一句一镜、带时长）→ `§03`；S7 分镜表 → `§04` `scenes[].shots[]`；S8 声音预算 + 素材清单 + 一致性硬约束 → `§06`/`§07`/`§08`；S9 分笔写 `write_storyboard`，**停在「确认落地」门前**。**产出节奏**：S1–S8 先在对话里给一份人可读拆解稿（表格）→ 用户改 → 再分笔写九节（改文本比改 JSON 便宜）。**职责边界（刻意不重复总纲）**：不出图、不生成视频、不写 BGM、不质检、不建大纲节点、不动风格预设表；Look 采集 / 定妆照 / 逐镜 Ref2VA / 成片 / 质检全部交回 `canvas-studio-creation`。**护城河（相对总纲通用剧本骨架的增量，四条）**：① **圣经时代考据纪律** —— 时代表（九类：族长 / 出埃及与旷野 / 士师与王国 / 分国与被掳 / 归回 / 新约·福音 / 新约·教会 / 希腊罗马背景 + 通用近东）、服饰/建筑/器物/武器正向写法、**禁用元素清单**（骑士/城堡/哥特/十字军/文艺复兴式天使，金发白肤默认脸）；② **情节忠实约束** —— 不增删人物、不改结局、不把神迹改写成自然现象；③ **60 条故事索引表**（故事名 / 别名 / 人物名 → 出书 + 时代标签 + 人物 + 一句话摘要 + 60s 切口建议）—— 用户只丢一个名字，而名字变体极多（浪子回头 / 浪子的比喻 / 路加福音十五章），且**模型自报章:节会编**（LLM 确定性问题）⇒ 内嵌表离线秒查，表外或需细考据时联网核对；④ **三种压缩策略与时长账**（单场景切口 / 三幕压缩 / 双线并置；30s→4 镜、**60s→8 镜（默认）**、90s→11 镜、120s→15 镜 ≈ 贴 `STORYBOARD_MAX_SHOTS=15`），因为圣经故事普遍塞不进 30s（大卫与歌利亚完整讲完需 2 分钟以上）。**术语坑（已在分册钉死）**：契约里的 `shot` 才是「一条视频」（＝总纲口语的「分镜」，一镜一视频，内部节拍不增条数），`scene` 只是分组且不带时长；另 `shot.narrationRef` 引用不存在的旁白是 **blocker**（拦落地），而 `§03.shotRef` / `§05.appearsIn` 引用错只 warning，且 **`appearsIn` 引用的是 scene id 而非 shot id**。**一条设计内告警**：本 skill 有意不写 `§04.promptEn`（英文提示词属第 9 步 H3 的活）⇒ 落地时**必然**出「N 个 shot 缺英文 prompt」warning，已写进分册提醒后续 agent 别去补。**交付**：`skills/bible-story-director/SKILL.md`（路由 + 九步骨架 + 五条硬约束 + 停手规则）+ `references/` 五册（`story-index.md` 60 条索引 / `period-guide.md` 圣经时代考据 + 禁用元素 / `narrative-framework.md` 压缩策略 + 节拍 + 时长账（旁白配额 4 字/秒）/ `storyboard-mapping.md` 九节逐节填法 + blocker 清单 + §03↔§04 双向引用 / `templates.md` 可读稿模板 + 四笔写入骨架 + 大卫与歌利亚 60s 完整实例）；`src/skill-catalog.ts` 一条（category `style` / `stage:'preview'` 试跑角标）；总纲 `SKILL.md`「分册结构」行一行路由指针。**守卫**：新 `tests/bible-story-skill.test.mjs` 4 条结构性断言（索引表出处形态 / 时代标签跨 `period-guide` 自洽 / 故事名唯一 / 核心主张仍在），**刻意不重复已有守卫**（`skill-catalog.test.mjs` 的体积闸与分册存在、渐进披露引用检查已覆盖的都不再写第二份）。
- **涉及文件**：`skills/bible-story-director/`（SKILL.md + `references/` ×5）/ `src/skill-catalog.ts` / `skills/canvas-studio-creation/SKILL.md` / `tests/bible-story-skill.test.mjs`
- **落地/验收**：2026-10-13 落地（提交 `3e2a0cdecc`，9 文件 / 928 行），**待桌面验收** —— 在 DSH 桌面丢「用圣经故事做个短片：大卫与歌利亚」，看是否命中本 skill、是否先给可读拆解稿、分笔写完后是否停在「确认落地」门等你点；另一推荐试样「浪子回头」（考验压缩策略，60s 必须选切口）。验证：反向变异闭环（改坏 4 处 → 4/4 真红 → 还原 5/5 绿）/ 全量 `node --test` **1603·1603、失败 0** / `verify-client-loader` ✓ / 总纲 21323 / 21504 字节（仍在 21KB 闸内，余量 181B）

#### CV-311 · §02「点开看原图」跳出系统浏览器（会报错/无反应）→ 改 app 内缩放浮层（推翻 CV-307 拍板）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：用户实测点开样张**跳出系统浏览器且报错**：资产路由的 loopback authority 拒绝对外部浏览器导航（同 CV-246a 真机结论），`data:` 种子图更被 Electron `setWindowOpenHandler` → `shell.openExternal` 静默 deny、点了毫无反应。**CV-307 当初拍的「`<a target="_blank">` 新窗口打开」被真机证伪**，但零 JS 契约不动摇 ⇒ **交互外移父层**：故事板文档只留 `a.zoom` 钩子（`target="_blank"` **降级保留**，同源 iframe 不被拦截时仍能开系统窗口），`StudioFrame` 在同源 iframe 的 `contentDocument` 上挂**捕获阶段** click 拦截（`preventDefault` 拦下新窗口 + `stopPropagation`），改开新增 `src/client/canvas/ImageZoomModal.tsx`：**滚轮以光标为锚缩放**（non-passive 原生监听，画布反缩放教训同款）、pointer capture 拖拽平移、双击适配↔100%、`−` `%` `+` 适配/100% 工具条、键盘 `+`/`-`/`0`、Escape·遮罩·✕ 三出口关闭、加载前 contain 适配防闪帧、取不到图显式错误态；浮层渲染在覆盖层（dialog）内部 —— 覆盖层「展开」态 z-index 200 高于通用遮罩 70，放外面会被压住。监听幂等重挂（`attachSbZoomCapture`，依赖 storyboardRev/sbVersion/sbCompareFrom 变更）、覆盖层隐藏时摘监听并关浮层；§01 来源链接（外部 URL）不拦。**守卫**：新 `tests/storyboard-zoom-wiring.test.mjs` 4 条源码接线（钩子在位 / ref+capture+onLoad 重挂 / `preventDefault`+`setSbZoomUrl(anchor.href)` / 浮层渲染+wheel non-passive+Escape+双击+pointer capture）+ `storyboard-render` 文案断言（「点开看原图（应用内打开，可缩放）」、保留 `target="_blank"`、不得再出现「新窗口打开」）。**验证**：typecheck / tsdown / tsc×2 / verify:loader / 全量 `test:smoke` **1590·1590、失败 0、基线 0**。**⚠️ 真机首验失败 → 跨 realm 修正（2026-10-13 同日）**：点图**仍跳出系统浏览器** —— 拦截 handler 第一行 `target instanceof Element` 比对的是**父窗口**构造器，而点击目标属于 **iframe 自己的 realm**（每个 frame 独立原型链、构造器不共享）⇒ 恒 false ⇒ 判定提前 return、`preventDefault` 永远走不到；源码字符串守卫照不出它（closest/preventDefault 字面量都在）。修正：命中判定抽成唯一实现 `src/storyboard-zoom.ts` `storyboardZoomHref(event)` —— **鸭子类型**（`typeof target.closest === 'function'` + `call(el, 'a.zoom')` + 非空 href 才 `preventDefault`），跨 realm 的元素方法调用不经过构造器比对；StudioFrame handler 只剩委托。守卫补**行为级** ③b/③c（喂一个与任何 DOM 构造器不沾边的 target，命中必须返回 href 且拦默认；未命中不拦）+ 源码禁令 `instanceof Element|HTMLAnchorElement`；**反向变异**（把 instanceof 加回去）3 条真红后还原。**二轮反馈「框太小」→ 尺寸撑大（同日三修）**：卡片原先复用 `.csVideoModalCard` 的 `width:auto` —— backdrop 是 `place-items:center` 的 grid，auto 宽 = fit-content，而图加载后 stage 内容**全是绝对定位、无流内内容** ⇒ 卡片塌缩成「标题栏文字宽」（真机 ≈170px）的窄条；改专用 `.csImageZoomCard`（`min(1360px, calc(100vw − 48px))` 显式近全屏）+ stage 定高 `72vh → min(82vh, calc(100vh − 160px))`，wiring ④ 补三条断言钉住（必须用 csImageZoomCard / 卡显式大宽 / stage 定高）；复验全量 **1592·1592、失败 0、基线 0**
- **涉及文件**：`src/client/canvas/ImageZoomModal.tsx`(新) / `src/client/StudioFrame.tsx` / `src/client/styles.ts` / `src/storyboard-render.ts` / `tests/{storyboard-zoom-wiring,storyboard-render}.test.mjs`
- **落地/验收**：2026-10-13 落地，待桌面验收（点样张 → 浮层可缩放平移 → 三种方式关闭，全程不离开 app）

#### CV-294 · 首页对话式创建认领时 .draft- 目录就地改名为项目名 + 宿主 workspace/会话重建（方案 A）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12a，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（用户反馈「打开都是 . 开头的隐藏文件夹，能不能创建后文件夹名字跟 App 内看到的名字相同」；即 REQ-005 登记的遗留体验项「认领不改名」，见 [tracking-closed.md](./tracking-closed.md) REQ-005）。原设计不改名是为保宿主 workspace/会话绑定（CV-260 事故面：目录改名后 registry 会把 cwd 不 resolve 的会话踢出 membership），本条按方案 A 正向收口。① **Host 认领即改名**：`createClaimingDir` 校验通过后先算目标路径（新纯函数 `claimedDirTarget(name, projects)`：`sanitizeProjectDirName` + 占用集 = registry 已登记 dirs ∪ `projects/` 全部现存目录，**均 toLowerCase 比对**〔APFS 大小写不敏感，rename 打到已存在目录会吞掉对方〕，重名走 `-2…-999` 循环、再撞走 UUID 兜底），`rename(resolved, target)` 就地改名，`project.dir` 以改名后路径登记；**占用扫描/改名任一失败 → 回退原 draft 路径登记**（认领不因改名失败而失败，产物仍是 `.draft-` 前缀目录），**登记失败（同名双查 / `commitRegistry` 抛错）→ `rollbackRename` 回滚改名**。存量已认领 `.draft-*` 项目不迁移。② **Client 改名后重建会话绑定**：`claimAndSend` 发现 `project.dir !== dir` 时**先 `select(project.id)`**（清 homePinned + 落 selectedProjectId，**两道闸都关**，否则重建触发的 workspaces/sessions 订阅里 `maybeDraftLanding` 会把首页落点又建回去），再按新 cwd 重建：`workspaces.create({ path: project.dir })` → `sessionSvc.clear()` → `connectWorkspace(workspaceId)` → `sessionSvc.open(newId)` → 尽力 `rename(workspaceId, project.name)` 对齐标题 → 摘除旧 draft 落点 workspace（归档其 blank 会话后 delete）→ `sessionSvc.binding(newId).session` 替换 `args[0]` 首句改发到新会话；重建失败 `failWith(cause, '项目已创建，但会话绑定失败')` 可见报错（重发首句会撞「项目名已存在」，不产生重复项目）。测试：`lobby-claim.test.mjs` 新增 CV-294 源码断言（`select` 先于重建 / `create({ path: project.dir })` / `connectWorkspace` / `open` / `args` 换绑 / 旧 workspace 摘除 / `failWith` 文案）+ 原「认领不得 mint 新目录」过时断言改写；`projects-dir.test.mjs` 新增 3 例（正常改名 `.draft-…`→项目名 / 占用撞名落 `-2` 且既有目录原样保留 / 改名失败回退原路径且清扫不误删）。验证：typecheck / build / verify:loader / `test:smoke` **1429·1429 全绿、基线 0**。
- **涉及文件**：`src/projects.ts`（createClaimingDir / claimedDirTarget / rollbackRename）、`src/client/index.ts`（claimAndSend 重建段）、`src/storage-info.ts` / `src/routes.ts` / `src/client/SettingsModal.tsx`（注释与文案跟改）、`tests/lobby-claim.test.mjs`、`tests/projects-dir.test.mjs`

#### CV-292 · 启动清扫早于「资产库位置」hydration，自定义根用户从未被清扫 → 首页落点补扫
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12a，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（CV-291 验收反馈：用户 Finder 实测旧 `.draft-` 空目录一个没少，质疑「没找到真实保存地址」——诊断结论：**地址解析全对，坏在触发时机**）。根因链：`registerStudioRoutes` 的 fire-and-forget 清扫在插件 attach 早期执行，此时 `source()` 仍是 composition base（[index.ts:77](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/index.ts#L77) `assetDir: ''`），`assetsRoot()` 落到默认根 `dshHomePath('canvas-studio')`（`~/.dsh/canvas-studio`，不存在 → `readdir` 静默 0）；`installSettingsSection`（[index.ts:140](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/index.ts#L140)）hydration 之后的落点/认领全走真实根 `newOut1`，清扫却再无第二次机会 —— 即**该 bug 自 REQ-005 起对自定义资产库位置的用户一直存在**（测试直接用正确根调 sweep，测不出来）。修复：`ProjectRegistry.sweepOnceForCurrentRoot()`（按 root 键控、每进程每根至多一次、同根并发共享 promise、被拒 promise 摘出 map 可重试）；两个触发点互补——`registerStudioRoutes` 保留（默认根用户仍即时生效）+ **`ensureDraftDir` 入口 await 补扫**（客户端加载后配置必然生效，这才是自定义根用户真正被清扫的时机，落点等清扫完成再走以保证测试可判定）；`routes.ts` 同步改走 `sweepOnceForCurrentRoot`（同根不重复扫）。诊断副产物：直接对真实根复现清扫一次删掉 13 个存量空目录。测试：`projects-dir.test.mjs` 新增 1 例（第一次落点清过期垃圾 + 同根第二次不再清）、CV-291 三闸用例的过期项改为「落点补扫中被清掉」的强断言；4 个路由 stub 假 registry 补 `sweepOnceForCurrentRoot` 面。验证：typecheck / build / verify:loader / `test:smoke` **1424·1424 全绿、基线 0**。
- **涉及文件**：`src/projects.ts`（sweptRoots / sweepOnceForCurrentRoot / ensureDraftDir 入口）、`src/routes.ts`、`tests/projects-dir.test.mjs`、`tests/{library-route,storage-info-route,resolve-refs-route,retired-assets-cleanup}.test.mjs`

#### CV-291 · 首页 draft 落点复用优先 + 启动清扫窗口 7→1 天
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12a，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（用户反馈「每次打开首页都会创建一个空的项目」，图证 = `projects/` 下堆积多个 `.draft-<yyyyMM>-<ddHHmmss>` 空目录）。① **复用优先**：`ensureDraftDir` 铸新名前先扫 `projects/`，采纳「`.draft-` 前缀 + 未认领 + 全空 + 龄 < 清扫窗口」的最新遗留落点（新纯函数 `findReusableDraftDir` 四闸，多候选取 mtime 最新），采纳不到才按秒铸新名 —— 每次启动落点先复用上次遗留，稳态全程只堆 1 个空目录；空+未认领 = 从未发过话 ⇒ 绑的必然是 blank/死会话，`workspace.create` 按路径幂等复用，不带旧对话。② **清扫窗口 `DRAFT_SWEEP_GRACE_MS` 7 天 → 1 天**（用户拍板「启动时把一天前的空目录清掉」；REQ-021 R001 当时「一周之内」口径收紧）；CV-260 的 `activeDraft` 实例豁免与 claimed/非空两闸不动。前提：单实例运行（用户确认每次只能启动一个 app，不存在多窗口抢落点/他窗落点被扫的竞态）。测试：`projects-dir.test.mjs` 新增 2 例（复用采纳跨启动不增目录 / 非空·已认领·过期三闸不采纳）+ 窗口用例 8 天·6 天 → 2 天·20 小时；`lobby-claim.test.mjs` 源码断言同步（窗口=1 天正向钉死）。
- **涉及文件**：`src/projects.ts`（ensureDraftDir / findReusableDraftDir / DRAFT_SWEEP_GRACE_MS）、`tests/projects-dir.test.mjs`、`tests/lobby-claim.test.mjs`

#### CV-275 · skill 入库：action-scene-director（动作场面导演）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（2026-09-21 入库 `fc31d5d546`，此前零登记，2026-10-01 对账补登）。catalog 22 技能之一，注册即生效（`skills/` 目录扫描）；功能点展开见 [skill-features-inventory.md](./skill-features-inventory.md) 勘误横幅
- **涉及文件**：`skills/action-scene-director/` / `src/skill-catalog.ts`

#### CV-274 · skill 入库：cinematic-moves（运镜词汇库）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（2026-09-21 入库 `0444b702fc`，此前零登记，2026-10-01 对账补登）。catalog 22 技能之一；含 cinematic-vocabulary / formula-composition / quality-keywords 三分册
- **涉及文件**：`skills/cinematic-moves/` / `src/skill-catalog.ts`

#### CV-273 · 参考位 UI 三段式

- **状态**：已拍板（2026-10-07）· 待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（REQ-003 收尾段）：CV-270/271 批顺延的占位立项——withtxt / tts 转真后参考槽位 UI 的三段式改造，方案未写；写号前先按 §0 规则复核（2026-10-01 补占位行）。**2026-10-07 拍板：并入 REQ-029/031 参考托盘一并设计落地**（同一块表面，随 REQ-029 验收收口；方案 `plans/REQ-029-画布image节点交互方案.md`）
- **涉及文件**：—

#### CV-278 · 带字图路由纪律知识层对齐：Qwen 一步直出为首选，自动 image_fix 降级为兜底
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（执行层 R-P1-03 已机制化，本批收口知识层漂移）。**取证**：用户反馈「带字图已能直接出，agent 仍先出一版再改一版」——执行层（`23922c1f50`，2026-10-04）已现算路由（`src/model-route.ts`：纯文生含可显示引号文字 → `txt2imageWithtxt`）并在 `host-tools.ts` 命中 Qwen 时豁免 CV-212 自动修复；但知识层三处仍按 CV-212/218 时代口径教「出图后自动挂一次 image_fix」（`prompt-writing.md` §CV-212 标题「必须遵守」、`krea2-turbo-writing` / `krea2-edit-writing` 文字节；grep `withtxt\|Qwen` 零命中）——agent 点名加载技能后按旧口径走，即用户看到的「先出一版再改一版」。另有两条**设计内**两段式应写明而非消灭：图生图带字（withtxt 无参考槽位）与装旧构建的会话。**改动（纯知识层 + 1 闸）**：① `prompt-writing.md` §CV-212 重写为「Qwen 一步直出首选（`image_generate` / `image_generate_withtxt` 等价，产物逐字正确、**不会也不触发 image_fix**，别手动补修复）→ 自动修复仅两条兜底链路（**图生图带字 = 设计内行为**，勿当故障）→ CV-211/212/218 历史沿革降级保留 → 手动修复纪律不变」；② krea2-turbo / krea2-edit 文字节同步同口径 + 顺带清 krea2-turbo 重复「自检清单」标题；③ `tests/skill-discipline.test.mjs` +1 源码闸（正向：三处必须含 withtxt 口径 / 直出不触发修复 / 图生图两段式属设计内；反向：旧无条件触发句式不得回潮；CV-218 `buildTextFixPrompt` 教训必须保留）。**验证**：typecheck ✓ / build ✓ / verify:loader ✓ / `test:smoke` 门禁 0 失败（本闸 9/9 过）
- **涉及文件**：`skills/canvas-studio-creation/references/prompt-writing.md` / `skills/krea2-turbo-writing/SKILL.md` / `skills/krea2-edit-writing/SKILL.md` / `tests/skill-discipline.test.mjs`

#### CV-277 · 废弃视频事件修复批（揽月湾真机取证，Bug 表 BUG-011013）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 波1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：。① **CV-277-a（P0，消掉三宗问题）**：镜位级取代判据由「血缘有任一张分镜卡相同即取代」改为「**旧节点锚点集 ⊆ 新节点锚点集**」，且两侧锚点**同口径**（新增 `shotAnchorCardsOf`：`shotRefs` 显式声明优先，血缘继承仅在恰好一张时回退，多张/空一律拒绝自动取代）——原判据在「逐镜多参考图」（`shot-format.md` 第 9 步要求 ≥3 张、补位引用别镜关键帧 + CV-031 继承）下退化为**全局串链**：实测 3 镜 6 条视频串成 v1→v6、5 条误标废弃（**其中 2 条实际已在成片里**）、`defaultComposeClips` 只剩 1 段 ⇒ UI 导出得 5.17s 单镜残片、白烧 3 条视频（8.5 min GPU + 4.25 MB）；原守卫测试用「每镜各挂一卡」的干净形态故测不到。② **CV-277-b**：`compose_video` 在「非显式 clipIds + 只收 1 段 + 画布逐镜 >1」时追加 warning 明说失效版本并给两条出口（**不改判定**，`isShotClip` 唯一口径不破）。③ **CV-277-c**（用户拍板取方案 2）：新增 `POST /canvas-studio/asset-history/prune-retired` + 历史抽屉「清理失效产物（N）」——只收失效**图/视频**，成片/音频/文本/`isLoading` 跳过（后者进 `busyNodes` 回报），N 文件**合并成一次 writeCanvas**，GC 保护语义不变（CV-246 的「未删条目 = 保护名单」是刻意设计，本批只补「不想要了」的出口）。④ **CV-277-d**：`list_references` 的参考图与资产卡锚点每项补**节点 id**、描述写明「优先 `@ref[<节点 id>]`」（标题取自提示词前 12 字，`@ref[标题]` 走精确匹配易失配 ⇒ 现场 agent 绕道 `upload_image` 多跑一趟）。**验证**：两套 typecheck + 三段构建全绿；`test:smoke` **1280/1280、失败 0、基线名单外新增 0**（1272 → 1280）；**现场数据回放**（用 `canvas.json` 真实血缘重放 6 次提交）→ 3 条互不取代、同镜重跑正确取代、`defaultComposeClips` 选 3 段 15.00s（旧判据 1 段 5.17s）。取证与诊断见根仓 `docs/effect-tests/lanyue-bay-retro-20261005.md`，逐项清单见 `fix-list-20261005.md`
- **涉及文件**：—

#### CV-276 · 结构评审 P0 落地：门禁接入 + 基线红名单机读 + Agent 入口
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（[ai-assisted-dev-structure-review.md](./ai-assisted-dev-structure-review.md) §P0 三件，2026-10-01 开工）。① **P0-2**：新增 `scripts/run-smoke.mjs` 门禁包装——TAP 原样透传后断言「失败集合 ⊆ `tests/baseline-red.json`」，名单外新增红即退出码 1（反向变异验证：摘一条名单 → exit 1 ✓，还原 → exit 0 ✓）；名单已清零（2026-10-01 P1 后续：studio-defaults 四条断言更新到双分辨率 API、minimax-skill 渐进披露支持跨 skill 引用）；`test:smoke` 切换为包装器，原始跑法保留为 `test:smoke:raw`。② **P0-1**：本包 `check` 扩为 `typecheck && build && verify:loader && test:smoke`；根 `typecheck` / `test` / `check` 各追加 `yarn workspace canvas-studio …`（CI `yarn check` 自动传导）。③ **P0-3**：新增本包 `AGENTS.md`（验证链 / 编码约束 / 收尾四步 / 编号规则 / 基线红说明），根 `AGENTS.md` 加 canvas-studio 条目。**突破点**：门禁开通前先让红变得机器可判定（名单与实测失败集合一致才可能全绿）
- **涉及文件**：`scripts/run-smoke.mjs`（新）/ `tests/baseline-red.json`（新）/ `package.json`（根 + 本包）/ `AGENTS.md`（根 + 本包）

#### CV-247 · BUG-010 收口：上传回执卡从视频泛化到音频与文字（首屏 / 首条消息前拖文件不再「没反应」）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B11，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**根因**：`StudioFrame.canvasBody` 三态里 lobby（无项目）与 lobby-pending（有项目、首条消息未发）**都不渲染画布** ⇒ 音频与文字的唯一回执（画布节点 `addAudioNode` / `addTextAssetNode`）无人渲染，对话区又零反馈（成功无 toast、只有失败才报）⇒ 用户把音频拖进「第一个对话页面」看不出任何变化（BUG-010 现场）；对照组为什么能看见：**图片**不被 capture 拦（判据「非 image 才接管」）⇒ 落宿主 `ComposerAttachments` 输入框附件缩略图，**视频**走 `VideoUploadBar`（CV-232 已补同型回执，其文件头注释本就写明「画布节点在 lobby / 首屏态下根本看不见」）。**三层落地**：① **store**：`VideoUploadItem` / `videoUploads` → `MediaUploadItem(+kind: video\|audio\|text)` / `mediaUploads`，四条 action 改名 `begin/settle/fail/dismissMediaUpload`；② **StudioFrame**：`handleUploadAudio` / `handleUploadText` 补齐三段回执（begin→上传→settle、catch→fail），id 生成收口为单一 `newUploadId()`；audio/text **不造 objectURL**（不画预览就不该造没人回收的 blob）；`handleUploadVideo` 改接新 action 并写 `kind:'video'`；③ **组件**：`VideoUploadBar.tsx` → `MediaUploadBar.tsx`（槽 id `canvas-studio-video-upload` → `canvas-studio-media-upload`，挂点仍 `conversation.input.dock`），图位按 kind 分档 —— video 用 `<video preload="metadata">` 画首帧，audio/text 用**扩展名徽标** `.csUploadChipExt`（`MP3`/`TXT`，不伪造缩略图）。**图片刻意不进卡**（宿主附件缩略图即其回执，第二套回执必然与附件 chip 打架）—— 反向断言钉住。**测试**：`tests/video-upload-wiring.test.mjs` 改名 `tests/media-upload-wiring.test.mjs`（7→**9 例**）：三类 handler 各自带 `begin/settle/fail` 且 `kind` 归属正确、audio/text 不造 objectURL、图片 handler 不得进回执卡、槽 id / 单一数据源 / 不抽帧原样保留。**验证**：`corepack yarn check` ✓（build + verify:loader + typecheck）；`test:smoke` **1040 条 1035 过**（5 条基线红同名：渐进披露×1 + studio-defaults×4）。**遗留（未拍板，属 BUG-010 次因）**：无项目（lobby）时 capture 前置 `projectId===null` 未注册 ⇒ 音频落宿主撞「仅支持 PNG、JPG、WebP、GIF」提示、落画布区则 `handleUploadAudio` 静默 return（无 toast）—— 本批未动
- **涉及文件**：`src/client/project-store.ts`(MediaUploadItem/mediaUploads/四 action) / `src/client/StudioFrame.tsx`(三类三段回执 + `newUploadId`) / `src/client/VideoUploadBar.tsx`→`MediaUploadBar.tsx` / `src/client/contracts.ts` / `src/client/index.ts`(槽 id) / `src/client/styles.ts`(`csUploadChipExt`) / `tests/media-upload-wiring.test.mjs`(改名 + 2 例) / `docs/tracking.md`(BUG-010) / `docs/acceptance-test-cases.md`(V 组)

#### CV-245 · BUG-002 收口：agent 侧的音频裁切入口 cut_audio（Host 本地 ffmpeg）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 波1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**根因**：ffmpeg 早已随包（CV-201），但 agent **没有任何音频加工入口** —— `music_generation` 只能整段生成、`compose_video.bgmNodeId` 只能整段混入，`skills/` 与工具描述对「裁切」零命中 ⇒ 用户说「裁成 12–20 秒」时只能去告诉模型 ffmpeg 路径（BUG-002 现场）。**三层落地**：① 新能力模块 `src/audio-cut.ts` `cutAudioSegment`（**重编码 `libmp3lame`** 输出 mp3 而非 `-c copy` —— 切点精确、输出形态恒定；`-ss` 放 `-i` 前 + `-t` 时长语义；越界语义：**起点越界报错并给可用区间**、**终点超长自动截到末尾 + warnings**（不打断能自愈的输入）；ffmpeg 失败/空输出 `rm` 半成品）；② 新 Host 工具 `cut_audio(audio, start, end)` 插在 `music_generation` 后 —— `resolveCutAudioSource` 认三种形态（节点 id / `@ref[标题]` / 纯文件名，**不走 `resolveRefValue`** 故零网络往返），视频节点合法（抽音轨 `-vn`），产物落**新音频节点**（`toolName/origin:'agent'/sourceIds` 血缘、`deriveNodePlacement` 260×132、`duration` 落盘实测、标题 `源标题 · 裁剪 12–20s`、**不设 `operationType`** 避免动 workflow-stage 全键体检），**不接审批门**（纯本地、不调后端，`approval-gate` 三份名单均不含）；③ 指引层互提：`toolchain.md` 工具表 + 「不受约束」清单（2→3）、`music_generation` 描述指名「只要一段 → cut_audio」、`audioRefs`（合计 ≤15s）与 `compose_video.bgmNodeId` 提示、`docs/canvas-studio-tools.md` §B3 详节（工具总数 25→26 / 真实 23→24）。**登记同步**：`param-guard`（`audio`→handle、`start`/`end`→豁免）+ `asset-capture`（`cut_audio: 'audio'`，漏登记 = 裁完画布不刷新，同 CV-130）。**测试**：新 `tests/audio-cut.test.mjs` **11 例**（假 ffmpeg sh 替身记真实 argv 断言 `-ss/-i/-t/-vn/-map 0:a:0/-c:a libmp3lame` 与「输出是最后参数」、截尾 warnings 同步收窄 `-t`、越界/非法区间/穿越/非媒体/不存在五类拒收、失败不留半成品、工具层落卡+血缘+render、`approval-gate` 源码不得出现 `cut_audio`）。**验证**：`yarn check`（build + verify:loader + typecheck）✓；`test:smoke` **1035 条 1030 过**（5 条基线红同名：渐进披露×1 + studio-defaults×4）。**验收**：`docs/acceptance-test-cases.md` **K-8/K-9/K-10**（不告知任何路径 agent 自主完成裁切）
- **涉及文件**：`src/audio-cut.ts`(新) / `src/host-tools.ts`(`cut_audio` 工具 + `music_generation`·`audioRefs` 描述互提) / `src/param-guard.ts` / `src/asset-capture.ts` / `skills/canvas-studio-creation/references/toolchain.md` / `docs/canvas-studio-tools.md` / `docs/tracking.md`(BUG-002) / `docs/acceptance-test-cases.md`(K-8~K-10) / `tests/audio-cut.test.mjs`(新)

#### CV-240 · 质检退出生成过程 + 视频批量编排写入 skill + SKILL.md 上限 15KB→20KB
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B10，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。用户三条拍板：① 质检全程不参与（不调 qc_shot / 不爆红 / 不返工），仅**项目完成时**逐镜出结果汇总《质检报告》随交付输出、仅供参考；② SKILL.md 上限放开到 20K 补缺失纪律；③ 质检不参与决策。**改动（纯 skill 层，实现零改动——CV-214 已不自动重跑）**：① 总纲 SKILL.md：删 6a「逐镜质检 QC gate」（6a 改为关键帧确认门，属审批非质检）；新增**第 11 步「质检报告（仅此一处）」**（成片交付后逐镜 qc_shot → 汇总报告，FAIL 不重出、不制造返工痕迹）；底线④「质检不参与过程」；步骤 9 补**批量提交**（视频异步：非 chain 镜一个回合全部发出、chain 镜按链序）与**句柄纪律**（只认 @ref / upload_image 句柄，节点 id / url 抠名 → CS-USER-002）。② toolchain.md：「同步单任务」节拆两档（图片/音频/分析类逐个；**视频批量**+不重复提交），qc_shot 行改「仅成片交付后的质检报告」。③ consistency.md：「质检闭环」→「质检报告（仅项目完成时）」；CV-210 全景表三行过程质检条目收敛为一行。④ qc_shot 工具描述：过程中调用属流程违规，FAIL/WARN 不触发返工。⑤ skill-catalog 测试闸 15KB→20KB。**SKILL.md 15342→16112B（20K 闸内）**。全量 **984 条 979 过**（5 条基线红同名）。背景：批量编排行为已在「测试多任务2」会话自然出现（3 调用并行 + 7 调用批量规划），本次条文固定为流程；QC 与批量的一致性矛盾（逐镜质检串行化）随质检退出过程而消解
- **涉及文件**：`skills/canvas-studio-creation/SKILL.md` / `skills/canvas-studio-creation/references/toolchain.md` / `skills/canvas-studio-creation/references/consistency.md` / `src/host-tools.ts`（qc_shot 描述）/ `tests/skill-catalog.test.mjs`（20KB 闸）

#### CV-239 · 取消不是故障：打断类调用的画布占位直接移除（ABORTED_BEFORE_DISPATCH / TOOL_ABORTED / 新码 CS-GEN-207 三形态）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B10，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**起因**（2026-09-24「测试多任务2」会话，[session 实证]）：CV-237/238 全面工作（模型全程 `@ref` 句柄、上轮 502 形态零复发、jobs.json 6 job = 5 settled + 1 cancelled），但用户一次打断在画布留下约 10 个红色「生成失败·点击重试」占位——7 个 `ABORTED_BEFORE_DISPATCH`（同批排队未派发）+ 1 个「生成已取消」（在跑的被取消）；且「生成已取消」被 generateAsset 的音频提示包装（「后端尚未开放音频…」），取消被当成后端故障误导。**修复**：① 新码 **`CS-GEN-207`「生成已取消」**（catalog，user/agent 受众）+ `error-system.ts` 新增 `makeCanvasError` 构造器（不抛出的按码构造）；三处 abort 归一：`executor.abortError` / `generate-queue.abortReason`（排队等待被取消）/ `dramaPost` 的 signal-aborted 透传。② `generateAsset` 视频 catch：`signal.aborted` 时**原样透传**，不套音频指导。③ [asset-capture.ts](../src/asset-capture.ts) 新增 `CANCELLED_ERROR_CODES` 集合 + `onToolCancelled` 可选钩子（error 分支在 codeIsUserFacing 判定**之前**拦截）；client 接线 `removePendingByRunId` **直接移除占位**（会话转录仍有一行「生成已取消」，叙事不丢；钩子缺省的消费方退化为 onToolError，防占位永远卡「生成中」）。**测试 +3 更新 1**：三形态取消走移除不标红 / 钩子缺省退化 / abort 透传不套音频指导（generateAudio=true 踩包装分支）；executor 取消断言改按 CS-GEN-207。全量 **984 条 978 过**（5 条同名基线红）。`video-chain.md` §8/§9 同步（缺口 #1/#2 关闭：取消路径已闭环，仅剩「进程硬死未重启」窗口）
- **涉及文件**：`src/errors/catalog.ts`（CS-GEN-207）/ `src/error-system.ts`（makeCanvasError）/ `src/providers/executor.ts` / `src/generate-queue.ts` / `src/generate.ts`（dramaPost 归一 + abort 透传）/ `src/asset-capture.ts` / `src/client/index.ts` / `tests/{asset-capture,generate,video-provider-registry}.test.mjs` / `docs/video-chain.md`

#### CV-238 · 视频链路两项修复（句柄形态前置校验 + 自愈判定结构化）+ 新增链路契约文档 docs/video-chain.md
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B10，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**起因**（2026-09-24「测试多任务」会话复盘）：模型把**画布节点 UUID 当 Drama filename** 传（21 次带参考图的调用全部失败），叠加 0.5.0 后端的**新错误形态**骗过了自愈判据。**因果链（全部实测取证）**：① `resolveRefValue` 对非 `@ref` 裸值**原样返回**不校验 → 节点 id 穿透到后端；② 后端 0.5.0 把「参考文件不存在」包成 **502 + body detail**（实测复现：`HTTP 502 {"detail":"请求失败: 400 Client Error: Bad Request for url: http://…:8188/prompt"}`，55ms 快失败——ComfyUI 拒绝引用不存在输入文件的工作流 → Drama 包装 502；旧后端是笼统 500）；③ `describeError` 用 body detail **替换**默认的「HTTP 502」文案 ⇒ 消息里既没有「HTTP 502」也没有「HTTP 400」（只有「400 Client Error」）⇒ `isBadReferenceError` 的消息正则**全失配** ⇒ **参考图自愈被跳过**（sourceUrls 本可按位重传救回）；④ 错误对模型**不可行动**（内部 IP 已脱敏，只剩「400 Client Error」）⇒ 盲试 15+ 轮（去音频 / 去 IR / 改图数，从不换句柄），每次失败因 dramaPost 对 502 的内部重试**打了后端两遍**；⑤ 模型最终**弃用全部一致性锚点改纯文生**才成功（2 条落画布）——质量静默降级；⑥ job3 提交后进程硬死卡 in_progress（恢复 watcher 只启动时扫一次——**缺口登记未修**，见 video-chain.md §9）。**修复① 句柄形态前置校验**：`generate.ts` 新增纯函数 `looksLikeCanvasNodeId`（basename 去扩展名为标准 UUID 即命中；ref-*/产物名/局部 hex 本地名不误伤），`resolveRefValue` 在 `tokens.length === 0` 分支拦截并抛新码 **`CS-USER-002`**——报错本身教模型「改用 @ref[显示名] 或 upload_image 句柄」，**零后端调用**。**修复② 自愈判定结构化**：`callDramaJson` 的 `CS-GEN-206` 增带 `params.httpStatus`（CanvasStudioError 本就保留 params），`isBadReferenceError` 改为「**结构化优先**：status ∈ {400, 404, ≥500}（**422 除外**——参数校验错误重传救不了）→ 自愈；无结构化状态码的错误（上传失败等）保留消息正则兜底」。误判代价仍是「多一次重传+一次重试」，方向安全。**测试 +3**：判据纯函数（裸 id / 带扩展名 / 相对与绝对 URL / 大写正例；ref-*、产物名、局部 hex 反例）、工具级拦截（video_generate filename=UUID → `CS-USER-002` 且**零后端调用**）、**502 新形态全链路自愈**（视频提交路径：502 → 自愈重传换句柄 → 202 → 轮询 → 落盘；桩按真实序列 502/502/202——dramaPost 的内部重试先打两遍才轮到自愈，这个行为本身已被测试钉住）。全量 **981 条 976 过**（5 条同名基线红）。**文档**：新增 **`docs/video-chain.md`**（编排→工具→请求→任务→结算全链路契约基线：capabilityOf 路由表 / 句柄三形态与解析契约 / 参数规格 / IR 预检 / 请求体映射 / 202+台账+30s 轮询状态机 / 异常处理矩阵 / 事故复盘 / 已知缺口）
- **涉及文件**：`src/generate.ts`（looksLikeCanvasNodeId + isBadReferenceError 结构化 + httpStatus）/ `src/host-tools.ts`（resolveRefValue 拦截）/ `src/errors/catalog.ts`（CS-USER-002）/ `tests/filename-consumability.test.mjs` / `tests/generate.test.mjs` / `docs/video-chain.md`（**新**）

#### CV-237 · Drama 后端 0.5.0 异步视频任务接入（提交 202 + job_id → 轮询 → 取结果；30s 独立轮询；jobs.json 台账断线续查；放开连续提交多镜头）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B10，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**探针先行**（`scripts/probe-video-jobs.mjs`，报告 [api-probe/video-jobs-20260924](./api-probe/video-jobs-20260924/report.md)）：提交 **48ms** 返回 `202 {job_id, status, status_url, cancel_url, result_url}`（job_id = ComfyUI prompt_id）；未完成取 result = `202 {"detail":"Job is not completed"}`、未知 job = `404`；状态机 `in_progress@0s → completed@+132s`（0.4MP/5s 文生，队列空）；result 结构与旧同步响应**同构**（`{prompt_id, filename, full_url, duration}`，duration=129.11 仍是服务端耗时）；cancel → `{cancelled:true}` 约 5s 内翻 `cancelled`。**① 适配器切异步**：`providers/drama.ts` 由「同步阻塞 submit（settled 直塞）」改为 submit → poll → cancel 三段式（与 fal 同构；executor 轮询 / 超时 / 取消逻辑零改动）；`dramaPostWithFallback` 契约改为返回**原始 JSON**（202 信封没有 full_url，产物解析移到 adapter 的 poll），参考图失效自愈（500 → 重传 → 重试）经参数化的 `withReferenceHeal` 壳照常生效（产物壳 callDrama / JSON 壳 callDramaJson 共用一份自愈，`callDrama` 拆出 `callDramaJson` 核心，图片/音乐路径行为不变）；提交超时独立短档 `DRAMA_TIMEOUT_MS.videoSubmit = 60s`（202 秒级返回，长超时只会在后端宕机时拖慢快失败）；`video` 档 20min → **40min** 且语义改为 **executor 轮询整体墙钟**（不再受 undici 300s 传输层上限约束，long-request 不变量测试豁免该档）；客户端占位截止 `PENDING_TIMEOUT_MS` 22min → **42min** 成对抬高（多镜头排队时最后一个任务要等完整条队列）。**新错误码**：`CS-PROV-015`（后台任务失败，带 execution_error 详情）/ `CS-PROV-016`（任务 404 消失——后端重启清队列，不当瞬时错误）；`CS-NET-010` 文案扩为「缺产物地址（或异步任务标识）」。**② 用户拍板三项（2026-09-24）**：轮询间隔 **30s**（`DRAMA_JOB_POLL_INTERVAL_MS`，经 `ctx.pollIntervalMs` 注入，每任务独立计时——executor 本就是每次 runVideo 独立循环）；**放开连续提交多镜头**（`DRAMA_VIDEO_ASYNC_HINT` 换上 video_generate / video_composite 描述，image_generate / upload_image / video2vl 仍贴串行提示；skill-guardrail 守卫改为两档双向断言「异步工具不得再引用串行提示」）；**瞬时错误容忍**（poll 遇网络异常 / 5xx / status=0 一律当「本轮未完成」，404 / failed / cancelled 才立即失败——用户 abort 不吞，signal 中止直接抛给 executor 统一 cancel）。**③ 任务落地续查（新增 `src/video-jobs.ts`）**：提交拿到 job_id **立即**写项目 `<项目目录>/jobs.json` 台账（`{version, jobs[]}`，记录含 jobId/projectId/toolName/**完整参数快照 JSON**/status/executionError/result，`writeFileAtomic` 原子写）；状态流转经 ProviderContext 的 `onSubmitted` / `onJobUpdate` 钩子回写（generate.ts 内一条 promise 链串行，保证「先落 job_id 再回写状态」不被异步乱序打断；写盘失败只吞不阻断生成）；**Host 装配时**（`createStudioTools`）调 `startDramaJobResumeWatcher` 扫描所有项目非终态任务，逐个起独立 30s 恢复循环——completed → 取 result → 走**共享结算**落盘；failed / cancelled / 404 落终态；恢复轮询最长跟踪 45min（覆盖 40min deadline）。**④ 共享结算**：generate.ts 的「资产落盘 + 画布节点写入」段抽出为 `persistGeneratedAsset`（资产命名 / ffmpeg 实测时长分辨率 / 血缘反查 / 分镜编组 / 版本取代 / retryOf 原地更新全部在内），正常生成与恢复结算（`settleDramaVideoJob`）共用同一份——恢复出来的节点与正常生成的节点字段口径不会分叉；settle 成功后台账置 `settled`（终态保护：终态不可被迟到状态打回）；本轮未结算（超时 / 打断）时按台账现状收尾——`completed` 保持（重启后再恢复结算）、其余落 `cancelled`。**⑤ 客户端感知**：队列快照并入 `resumedJobs`（`queue-view.ts` 可选字段 + 归一化缺省 0，旧 Host 响应不失效）；客户端 `pollGenerationQueue` 改「先取快照再判空闲」，`lastResumedJobs` 计数下降（一个恢复任务结算）即重载画布让产物现身（恢复路径没有 tool/result 事件，画布重载是唯一结算通知渠道），启动时先探一次快照、resumedJobs>0 则保持轮询。**⑥ executor 零改动**：超时 / 打断时自动调 `provider.cancel`——Drama 首次获得远端取消能力，不再留孤儿任务白占队列。**测试**：重写 `tests/video-provider-drama.test.mjs`（27 条：202 信封 / token 语义 / onSubmitted / kind=videoSubmit / poll 状态机全分支 / onJobUpdate 只在变化时回调 / 404·failed·cancelled / 瞬时容忍 / result 202 与 409 / cancel / 执行器集成含中止取消 / jobStatusOf·jobResultOf 纯函数），新增 `tests/video-jobs.test.mjs`（7 条：台账落地幂等 / 终态保护 / failed 带 error / 多项目扫描 / 恢复轮询 completed→settle·failed·404·瞬时容忍·cancelled·settle 重试）；generate / video-provider-select / workflow-gate / resolution-tier 打桩 fetch 按 URL 分流异步端点；long-request 不变量豁免 `video` 档（墙钟非 fetch 超时）。全量 **978 条 973 过**（5 条失败与 CV-223 时期同名基线红一致）。**文档**：`docs/api.md` 收录 0.5.0（**只收异步相关**——health/upload 等其他接口不变不重复收录）+ 新增「异步视频任务」节；`canvas-studio-tools.md` 待验收时同步
- **涉及文件**：`src/providers/drama.ts` / `src/providers/types.ts` / `src/video-jobs.ts`（**新**）/ `src/generate.ts` / `src/config.ts` / `src/errors/catalog.ts` / `src/routes.ts` / `src/queue-view.ts` / `src/client/index.ts` / `src/host-tools.ts` / `scripts/probe-video-jobs.mjs`（**新**）/ `docs/api-probe/video-jobs-20260924/`（**新**）/ `docs/api.md` / tests×8

#### CV-236 · H3 预检 R7「<Picture N> 编号不连续」从 ERROR 降为 WARN（只提示、不阻断生成）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B10，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：。**起因**（2026-09-24 用户报障 → 追问「这个工具作用是什么、能不能从应用层解决」→ 拍板）：同一条红字 `[R7] <Picture N> 编号不连续：1, 2, 4` **掐断了一次 4 张参考图的 `video_composite` 调用**（后端零调用、画布留红标）；用户拍板原话「**这个报错，降级成一个提示性的语句**」。**判据复核**：`<Picture N>` 的 N **就是 `filenames` 的位次**（第 N 张 = 第 N 个输入）⇒ **跳号指向的图仍然是对的、简报自洽**，属「有一张输入素材没被引用」的**记账不齐**而非路由错误；同一份代码对 `<Audio N>` 早已因官方 C4 样本只输出 `<Audio 2>` 而放宽成「只查上限」（见 R7/R8 注释），Picture/Video 不该更严；且技能分册 `format-ref2va.md` **本就允许**某张图不单独立条目（在 `<Subject N>` 里 inline 注明出处即可）⇒ **原拦截比我们教给模型的规则更严**。**改动四处**：① `h3-ir-validate.ts` 的 R7 连续性由 `err` 改 `warn`，提示**点名缺哪一号**并声明「**不影响本次生成**」；**「引用了不存在的素材」（越界）仍 ERROR** —— 那才是真矛盾。② **`assertH3IrPrompt` 返回值 `void` → `string[]`** —— 原本 WARN 只在「同时有 ERROR」时被拼进报错文本，**一次通过的调用里 WARN 整批丢弃** ⇒ 只把 `err` 换成 `warn` 就收工的后果是**静默**（比原来报错更糟）；故让它在通过时返回「要转达给用户/模型的 WARN 文案」。③ `host-tools.ts` 的 `video_generate` / `video_composite` 两处 execute 接住 `irNotes` 并**并进 `result.warnings`**（既有公共通道，客户端 toast 层已读）。④ **事前纪律**（用户要的「把前面的提示词和用法部分写好」）：`video_composite.filenames` 描述补「每一张参考图都应在简报里出现一次」、两个工具 description 补「素材标签编号不连续只出提示、不阻断生成」、`format-ref2va.md` 新增同段。**测试 +4**（`h3-ir-precheck.test.mjs`：官方 Ref2VA 样本前提断言 / 跳号不抛且带 `[R7]` 提示 + `不影响本次生成` / **反向对照**「引用不存在的素材仍拦截」/ **接线守卫**「`irNotes` 必须恰好被这两个工具接住」——返回值被丢掉时表现是静默）。两处自设陷阱已避开：跳号用**一次性正则替换**（逐个 `replaceAll` 会链式位移）、该用例**刻意放宽 `pictures` 上限**以隔离「连续性」这条。**⚠️ 本批未编译未验证**（当次会话 shell 通道失效：`sandbox-exec: pattern serialization length … exceeds maximum`），且 `assertH3IrPrompt` 属**破坏性签名变更**，需全仓确认无别的调用点
- **涉及文件**：`src/h3-ir-validate.ts` / `src/host-tools.ts` / `skills/h3-prompt-writing/references/format-ref2va.md` / `tests/h3-ir-precheck.test.mjs`

#### CV-235 · 工具入参「占位值」守卫：模型给引用类入参填占位串，一路走到 SSRF 校验 / 后端才失败，报出文不对题的错
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B10，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**① 症状**（2026-09-23 用户会话，12 条报错里 **7 条**源于此）：模型一次规划多个工具调用时，给「还没取到的」素材句柄先填一个占位串顶上，打算回头再补 —— 实测 `upload_image {"imageUrl":"placeholder2"}`（一直到 `placeholder5`）、`character_sheet {"filename":"placeholder-will-retry"}`、`video_composite {"prompt":"placeholder"}`。这些串**长得像合法取值**（像文件名、像地址），于是每一层校验都放它过去，直到某个与「这是个占位词」毫无关系的地方才失败：`upload_image` 报的是**「下载地址不安全或不在允许范围内」**（下载地址安全校验），而**真因是模型压根没去取真实值** ⇒ 用户看到文不对题的报错，模型得到**误导性纠正信号**（它会去改地址，而不是去取真实值），白烧一轮。**② 拦在唯一入口**：`wrapStudioToolDefinition`（`tool-error-boundary.ts`）是宿主**全部工具**（`createStudioTools` + `createPlaceholderTools`）的唯一包装点，守卫挂这里 ⇒ **一份实现**（在每条工具里各写一遍就是「同一规则两份实现」，`CS-UNC-000` 那次边界两侧结论相反正是这种分叉的代价）。拒收发生在 `execute` **之前** ⇒ **零副作用**：不解析项目、不落节点、不发起后端调用。**③ 三档口径（本批核心判断）**：`text-guard.ts` 原有**写入严**（`stubTextReason`，两把尺子含「过短」）/ **载入稳**（`isPlaceholderOnlyText`，只用第二把）两档；入参侧**不能复用任何一把**，因为**它判的是标识符不是散文** —— 「过短」那把在标识符上完全失效（合法值可以极短：画布节点 id `p1`、语言代码 `zh`），而「剥完只剩 ≤2 字符」也不够（短标签类合法值 `无` / `8 镜` 剥不掉任何占位词却天然只剩 1–2 个字符，会被整片误判）。故新增第三档 `placeholderParamReason`，比载入档**再收紧两处**：**① 必须真的剥掉过占位词**（`无` / `8 镜` / `p1` 剥不掉任何东西 ⇒ 放行）**② 剥完只允许剩纯数字（≤2 位）**（`placeholder2` 的编号后缀放行；`音乐.png` / `女主.png` 剥掉后缀还剩汉字 ⇒ 放行；`placeholder-will-retry` 剥完为空 ⇒ 命中）。取舍方向固定为 **宁漏判，不误判**（漏判 = 回到引入本守卫之前的旧行为；误判 = 拦住合法调用），已登记已知漏判 `占位图.png`（剥掉后缀只剩「图」不是纯数字 ⇒ 放行）并**专门写了一条用例把该取舍钉住**（放宽成「剥完只剩 1–2 任意字符」虽能捞到它，但会同时误伤合法中文文件名）。词表扩 27 个：填充词 `willretry` / `later` / `filllater` / `tobefilled` / `tobedone`（不收回它们，`placeholderwillretry` 就剥不干净）+ 假值 `dummy` / `sample` / `example` / `test` / `demo` / `fake` / `temp` + 常见后缀 `png` / `jpg` / `jpeg` / `webp` / `gif` / `mp4` / `mov` / `mp3` / `wav` / `m4a`。**⚠️ 同批自查又修出一处真漏判 —— 剥离必须「最长优先」**：`to-be-filled-later` 压成 `tobefilledlater` 后，按词表**声明顺序**逐词剥时 `fill`（4 字符，声明在 `tobefilled` 之前）先命中，把 `tobefilled` 咬成 `tobeed`，长词此后再也匹配不上 ⇒ 残余 `tobeed` 不是纯数字 ⇒ **漏判**（该串就在测试夹具里，会红）。改为 `PLACEHOLDER_TOKENS_BY_LENGTH`（按长度降序，maximal munch —— 词表里**既有整体又有其组成部分**时的通用解法）后修复。**该剥离函数由三档口径共用**（写入 `stubTextReason` / 载入 `isPlaceholderOnlyText` / 入参 `placeholderParamReason`）⇒ 这次是**修漏判**（去掉漏网），**不是新增拒收面**，验收时别当成「CV-235 扩大了拦截范围」。**④ 参数分类表 + 双向对账**（`src/param-guard.ts`，新）：15 个句柄类 / 12 个自由文本类 / 24 个豁免（**豁免逐条写明原因**，不是笼统略过），测试遍历全部工具的**实际参数名**，未归类判红、分类表里的残留名字也判红（「先登记后使用」的同一手法）。**本批已手工完成对账**：23 条业务工具 50 个参数名 + 2 条占位工具贡献 `text` / `language` = 51，与分类表 15 + 12 + 24 **精确相等**。两处刻意豁免并写明理由：`script` / `screenplay` 交给 `write_script` / `write_screenplay` 内部的 **CV-217 专用守卫**（那里文案逐项列出必须覆盖的构成，比通用文案有用，中央守卫先抛会把更具体的纠正挤掉）；`options` 的「待定 / 暂无」是**合法语义**（`暂不确定`），拦它会把正常点选题拒掉。**⑤ 事前纪律唯一源**：`PLACEHOLDER_PARAM_RULE` —— **同一份字面量**既挂进「有句柄入参」工具的 `description`（判据从工具自己声明的 `parameters` 现算，加句柄参数的新工具自动被覆盖，**无名单可漏**），又拼进被拒收时的错误文案（与 `STUB_PAYLOAD_RULE` 同一手法，两处措辞永不漂移）。理由：**错误文案只在犯错那一刻出现 —— 模型在没犯错时读不到「本工具不接受占位值」，它就还会照旧先占位、等报错**。**⑥ 独立错误码 `CS-PARAM-002`**：与 `CS-PARAM-001`（缺参 = 没给）是两件事（这条 = 给了个假货）；也**不能复用 `CS-NET-009`** —— 实测两者会撞在同一个入参上（占位串一路走到 SSRF 校验才被拦），拆开各自文案才说得准。受众含 `user`：文案本身可读且可行动，且工具失败结果无论如何都会被框架写进会话转录，与其让框架拿原文回显，不如给一份说清「本次调用未执行（没建节点、没发起生成）」的准确文案。**⑦ 踩坑（本批唯一硬伤）**：`param-guard.ts` **不能** `import './errors/catalog.js'` —— 方向必须 `catalog → param-guard` **单向**，ESM 环会在 **import 求值阶段**直接 ReferenceError（catalog 读到尚未初始化的 `const PLACEHOLDER_PARAM_RULE`），不是运行到那行才报。**验证（待跑）**：`node --test tests/param-guard.test.mjs` 14 条；反向变异「去掉 `assertNoPlaceholderParams` 那一行」⇒ 入口拒收用例精确变红、「去掉 `withPlaceholderParamRule`」⇒ 描述挂载用例精确变红
- **涉及文件**：`src/param-guard.ts`（**新**）、`src/text-guard.ts`、`src/errors/catalog.ts`、`src/tool-error-boundary.ts`、`tests/param-guard.test.mjs`（**新**）

#### CV-234 · 错误可见性「诊断开关」（设置 → 诊断）+ 一处关键认知更正：audience 管不到对话流（D1）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B10，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**① 为什么需要开关**：默认行为是把 `agent` / `developer` 受众的错误**藏起来**，而**藏起来的东西没有可观察迹象** ⇒ 验收时分不清「被正确隐藏」与「压根没触发」；`developer` 受众的错误在生产与开发环境下**都不展示**（`RouteEnv.devMode` 只往文案后加 `[dev]` 细节、**不改变受众判定**），所以「隐藏」这条规则此前**无法被验证**。新增 `ErrorVisibility = 'audience' \| 'all'`（`error-system.ts`）+ 设置项 `errorVisibility`（`host-config.ts`，`z.union(['audience','all']).default('audience')` —— 默认值必须是生产行为，漏改默认会让整套语义整体失效）+ 设置弹窗第 7 个分区「诊断」（一个 checkbox）+ 根组件挂载时订阅同步。**打开后**：绕过两条隐藏规则（`recoverability:'auto'` 与「非 `user` 受众」）一律走「需展示」，且 `channel === 'log'` 的码**改走 `conversation`**（`log` 面没有渲染实现 —— D5 只落日志，照搬会得到「判定说已展示、屏幕上什么都没有」的假绿，正好把开关的用途废掉），文案后附 `[dev]` 诊断细节。**两条读取路径必须同改**：`routeError()`（实例侧）与 `codeIsUserFacing(code)`（客户端手里只有码字符串时用）—— 只改一处就是「同一规则两份实现」的老毛病（本项目已在 `CS-UNC-000` 上踩过一次：同一码在边界两侧结论相反）。`routeError` 因此**不再是纯函数**（读进程级 `visibilityFlag`），JSDoc 与节标题已同步声明。**② Host / Client 是两个独立 JS 运行时** —— 标志不共享，共享的是**设置值**（`canvas-studio` 命名空间）；两端各自在读到设置后调 `setErrorVisibility()` 同步**自己进程内**的标志。客户端**必须在根组件同步**而不是只靠弹窗 `onChange`：后者只在弹窗打开时活着，重启后标志退回默认值 ⇒ 出现「开关是开的、行为还是默认的」这种最难查的偏差（Host 侧同理，两个回调是否在装载期被调用属框架内部行为，故装载后**无条件首次同步一次**）。**③ 关键更正（本批最有价值的结论）**：「只有『含 `user` 受众 且 非 `auto`』才会出现在用户眼前」这条**只管 D2/D3/D4，管不了 D1 对话流** —— 框架把工具失败结果**固定**渲染成 `Error: <message>` 写进会话转录，那一层是**宿主 L0 的 DOM**，受众判定够不到。实证：`CS-NET-009`（`audience:['agent','developer']`、`channel:'log'`）在用户截图里就出现在对话流中，一次会话 6 条。**推论（必须记住）**：把「非 `user` 受众的 `message` 换成 `devMessage`」是**错的**修法 —— `CanvasStudioError.message` 正是对话流里那一行，换成 `devMessage` 会把内网地址 / 绝对路径 / stack 泄进**用户可读的会话转录**；正确做法是**另立专用码**，`userMessage` 只回显可安全外泄的信息。**CV-233 勘误（同批修正）**：`registerStudioToolErrorBoundary` 原先用 `ctx.on('tools/execute')` 注册 —— `dsh-scope` 的 `scopeTarget` 只放行「无 scope 标签」或「注册所在 scope 是 agent scope 本身 / 祖先」（源码注释原话「events flow up the chain, never down」），而本插件 ctx 与 agent scope **平级** ⇒ 中间件**永不被调用**（最小复现实测 0 次 vs `ctx.root.on` 1 次），错误码从未跨过 Host→Client 边界、D2 按受众判红标形同虚设。改用 `ctx.root.on` + `ctx.effect` 包裹（含反向对照，证明不是用例写错）。**守卫**：`tests/error-system-guards.test.mjs` +1（第 8 条：默认必须是 `audience`；打开后 `routeError` 与 `codeIsUserFacing` **一起**放行、`log` 面改走 `conversation`、`auto` 档也放出来；`finally` 还原**并再断言一次**，防进程级标志污染同进程后续用例）。⚠️ **本批未经机器验证**：沙箱 `sandbox-exec: pattern serialization length exceeds maximum` ⇒ Bash / Grep 全不可用（`dangerouslyDisableSandbox` 也绕不过），待恢复后跑 `tsc -p tsconfig.json` + `tsc -p tsconfig.client.json`（**必跑**：`CanvasStudioConfig` 新增必填字段）+ 全量测试 + 反向变异。
- **涉及文件**：`src/error-system.ts` / `src/host-config.ts` / `src/index.ts` / `src/client/SettingsModal.tsx` / `src/client/StudioFrame.tsx` / `tests/error-system-guards.test.mjs`

#### CV-233 · 统一错误处理系统全量落地：错误码化 + 双轴路由 + 五条展示通道 + 开发者细节默认隐身
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B10，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**起点**：错误过去是一堆裸 `throw new Error('中文文案')` + `logger.warn`，**谁该看见、看见了该怎么办全靠下游猜文案** ⇒ 用户会撞见 `Failed to fetch` / `ECONNREFUSED` / 内网 IP / 绝对路径这类他看不懂也无从处理的东西；而真正该报的故障又被埋在日志里。**三个阶段（代码全部完工）**：**① 框架层** `src/error-system.ts` —— `CanvasStudioError` + 注册表 + 纯函数 `routeError()`。**双轴分层**：`audience`（user / agent / developer，决定「给谁看」）× `recoverability`（auto / guided / fatal，决定「怎么处理」），外加 `severity`（S1/S2/S3）。**唯一核心规则**：**只有「含 `user` 受众 且 非 `auto`」才会出现在用户眼前**，其余落日志或静默重试。展示通道 `ErrorChannel` 五种：`conversation`(D1) / `node`(D2) / `effectTest`(D3) / `toast`(D4) / `log`(D5)。`registerError` 做一致性自校验（audience 为空 / `auto` 却含 `user` / 含 `user` 却 `channel:'log'` 一律拒绝登记）。**② 全量迁移** `src/errors/catalog.ts` **53 条**错误码（阶段二按错误手册 A–K 逐模块把裸抛改为 `throwError(code)`；含 `user` 受众 35 条，剩余 19 条对用户完全隐身；连同 `error-system.ts` 内自注册的兜底码 `CS-UNC-000` 共 **54 条**）。**③ 边界收敛**（本批新增）：**（a）错误码跨进程** —— 框架的 `tool/result` 只对 `HarnessError` 填 `error.info = {name, code}`，其余异常一律降级成纯文本，而 `tools/execute` 中间件**看不到原始异常** ⇒ 新建 `src/tool-error-boundary.ts` 两半配合：`wrapStudioToolDefinition()` 包装 execute 并用 `WeakMap` 暂存码、`registerStudioToolErrorBoundary(ctx)` 在中间件侧取回并 `decorateStudioToolResult()` 写进 `result.error.info`。**⚠️ 不能走 `instanceof HarnessError` 方案**：实测 `canvas-studio/node_modules/@deepseek-ai/dsh-llm` 与 `dsh-plugin-desktop/node_modules/...` 是**两份独立实体**，跨副本 `instanceof` 恒 false。`decorateStudioToolResult` 两条不写规则：非失败结果原样返回；已有 `result.error.info` 原样返回（框架的 `TOOL_ABORTED`/`TOOL_TIMEOUT` 优先）。**（b）D2 节点错误态按受众决策** —— `asset-capture.ts` 取 `data.error.code`，`codeIsUserFacing(code)` 为假则**不画红标**（此前一律画红，把开发者诊断当用户故障）。**（c）`data.error.message` 是死字段** —— 旧实现读它拿文案、实际**不存在**，真形状是 `data.message.content[0].content[0].text`（文本嵌在 `tool-result` 层内）；文案提取收口为唯一实现 `src/tool-result-text.ts` 的 `firstText()`（限深 4 防自引用），并剥掉框架加的 `Error: ` 前缀。**（d）HTTP 路由层 20 处细节外泄收口** —— 新增 `sendRouteFailure()`：需展示的用 catalog 的 `userMessage`，其余落日志 + 中性中文兜底，**响应体一律带 `code`**；此前 `cause instanceof Error ? cause.message : 'xxx'` 会把 `project list unavailable` 这类英文内部串直接当用户文案返回。**（e）devMode 默认安全化** —— 旧判定 `NODE_ENV !== 'production'`，而桌面端**从不设 `NODE_ENV`** ⇒ 打包后恒为开发模式、`[dev]` 诊断行会直接露给用户；改为白名单 `resolveDevModeFromProcess()`（`CANVAS_STUDIO_DEV_MODE==='1' \|\| NODE_ENV==='development'`）。**（f）三态错误卡改按码判定** —— `error-kind.ts` 新增 `classifyStudioFailure(code, message)`：有结构化码时按 catalog 的 `uiKind`（`retryable`/`config`/`unreachable`，省略即 `retryable`），无码才回退字符串启发式（**启发式降为兜底，不再是主路径**，回应 CR-032 与本系统 §6-1「下游不再靠字符串匹配」）；`uiKind` 定义在 `error-system.ts` 而非 `error-kind.ts` —— 它是错误规格的一部分，放后者会形成循环依赖。链路：`project-store` 新增 `errorCode` 字段 → `StudioFrame` → `ProjectList` → `StudioErrorState`。**验证**：clean + tsdown + tsc×2 + verify:loader ✓；`tests 936 / pass 931 / fail 5`（净增 15 条守卫，**5 条红与基线逐条同名**：渐进披露 + studio-defaults ×4）；**新增 3 份守卫** —— `tests/error-system-guards.test.mjs`（7 条：禁裸抛 + 先登记后使用 + 全码元数据完整性 + routeError 自洽 + 未登记码按展示处理 + **系统自造兜底码必须已登记〔边界两侧结论一致〕** + 码命名空间）、`tests/error-kind.test.mjs`（11 条）、`tests/tool-error-boundary.test.mjs`（8 条）。**反向变异两轮全部精确命中**：① `return spec.uiKind ?? 'retryable'` 改回 `return classifyStudioError(message)` ⇒ 3 条红；② 去掉 `CS-GEN-204` 的 `uiKind` 声明 ⇒ 精确红；③ **删掉 `CS-UNC-000` 的注册 ⇒ 精确命中那条一致性守卫（仅 1 条红）**。均还原复绿。**已知限制**：`CS-FFMPEG-001` 现为 `developer` 受众（生产对用户隐藏）—— 用户其实看得懂「视频处理组件不可用」且只能靠重装解决，**是否升 `user` 待拍板**（§7）；存量画布节点上的旧英文文案不回填（开发阶段只修产生数据的路径，重试一次即被新文案覆盖）。
- **涉及文件**：`src/error-system.ts` / `src/error-kind.ts` / `src/errors/catalog.ts`（53 条） / `src/tool-error-boundary.ts`（新） / `src/tool-result-text.ts`（新） / `src/question-result.ts` / `src/asset-capture.ts` / `src/routes.ts`（20 处） / `src/client/{index.ts,api.ts,project-store.ts,ProjectList.tsx,StudioFrame.tsx,brand/States.tsx}` / `tests/error-system-guards.test.mjs`（新） / `tests/tool-error-boundary.test.mjs`（新） / `tests/error-kind.test.mjs` / `tests/asset-capture.test.mjs` / `docs/canvas-studio-error-system.md` / `docs/canvas-studio-error-handbook.md` / `docs/acceptance-test-cases.md`（R 组 9 条）
- **落地/验收**：2026-09-23

#### CV-219 · health 探针 fail-closed 误判
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：判据 `ok = response.ok` 让 health 一返 500 就把**所有**打后端的操作报成「不可达」（可观测性接口故障被升级成服务不可用）；顺带落地「忙/闲」双态：探针带回 `queue_task_count`，忙时经既有 warnings 通道回流排队位次、本地超时报**实时**队列深度
- **涉及文件**：`src/generate.ts` + `tests/health.test.mjs`

#### CV-223 · 「整理布局」升级镜位泳道：行 = 镜号，行内从左到右 分镜卡 → 场景图×k → 关键帧 → 视频/托盘 → 末帧
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（demo `canvas-layout-v2.html` 定稿方案移植）。CV-185「按工具固定列」的代价：18 镜的卡/视频/托盘按工具各自堆成一列，镜与镜的对应关系不可读、镜位区被拉得极长。**镜号解析（四趟血缘传播）**：分镜卡 title「分镜 N」→ 视频（血缘含卡）→ 末帧（血缘含视频）→ 无血缘场景图取消费视频最小镜号；**消费者 ≥8 = 全局锚**（风格/场景锚）不进镜位、留源素材区；图引用分镜卡 = 关键帧。**头部行**（创意/上传素材/全局锚/源 BGM；剧本对齐首行、定妆照跟随源素材）+ **右上尾区**（文案/配乐 BGM/无镜号视频；compose 恒末行）+ **兜底行**（镜号解析不出的单元排到所有已用行之后，任何画布不重叠的保证不破）。**链式镜零特判**：末帧与视频同镜同行、下一镜自然落下一行 —— 18 镜链不拉 18 列。**托盘按子代视频镜号进镜位行**（组随行相对偏移不变，沿用 CV-185 机制；store 排后仍走 tidyGroupLayout）；**版本钉扎**：顶层被取代节点钉在取代链尾正下方，取代者所在行加高防压。**真实画布冒烟**（罗大佑 83 节点）：83/83 落位、顶层重叠 0、18 卡 18 行升序、18 托盘全与对应分镜卡同行、末帧与镜 1 同行、成片落右上尾区。**测试**：`tests/canvas-arrange.test.mjs` 重写 13 条（同镜同行 / 血缘继承 / 链式不拉列 / 全局锚 / 场景横排跨镜对齐 / 组随行 / 版本钉扎 / 同泳道纵排 / 流程左→右 / compose 尾行 + CV-185 适配 3 条保留），**canvas-arrange 3 条基线红全部翻绿**；顺带翻正 2 条早已漂移的接线断言（`autoArrange` 的 visibleIds 签名与 StudioFrame 传参）。**桌面验收发现并当日修复（2026-09-22）：镜位区曾被整体让出 `headRows` 行 ⇒ 分镜区下移** —— 真实画布 6 个源素材把镜位区推下 5 行（镜 1 落在 y=2018），分镜与头部之间空出一大片（用户截图报障）。**根因（读码定位）**：`headRows = max(源素材单元数, 2)` 是「头部行数」，而尾区与头部都从第 0 行起排、只有镜位区从 `headRows + 镜号` 起算 ⇒ **不对称**；头部只占 LANE_SOURCE/LANE_SCRIPT、镜位占 LANE_CARD~FRAME，**X 本就分离，无须让行**（demo 源素材少 + `headRows` 下限 3，故未暴露）。**修法**：`shotRow[shot] = shot`（行号 = 镜号）。**实测对比**（同画布 83 节点，改前/改后各跑一次）：镜 1 `y 2018 → 368`；包围盒 `4596×9328 → 4596×7678`（总高 **−17.7%**）；83/83 落位、顶层重叠 0、18 卡 18 行、18 托盘全与对应分镜卡同行 —— **全部保持**。**续办（同日 · 同一验收反馈）**：镜 1 再上移一行与创意**同行**（`Math.max(0, shot - 1)`，镜 1 `y 368 → 40`）+ 行内/泳道横向间隙 `ARRANGE_GAP_X` 48 → **80**（只放宽横向、纵向不动）⇒ 包围盒 `4596×7678 → 4820×7350`（宽 +4.9%、高 −4.3%），结构指标全保持；测试 1 的「头部在镜位之上」改写为「同行 + 泳道 X 分离」，反向变异精确命中；预览台 `arrange-preview` 的 7 条失败经 `git stash` 同题对照证实为**既有基线**（与本批无关）。**测试**：canvas-arrange **13 → 14 条**（新增「源素材数量不推高镜位区起点」，反向变异精确命中：改回 `headRows + shot` 仅该条红）；「全局锚不进镜位行」判据从**行号更小**改写为**泳道 X 分离**
- **涉及文件**：`src/canvas-view.ts`（computeArrangeLayout 重写：镜位泳道 + 兜底；2026-09-22 去掉 headRows 偏移、镜 1 对齐首行、`ARRANGE_GAP_X` 48→80）/ `tests/canvas-arrange.test.mjs`（重写 8→13，验收后 +1 = 14 条）

#### CV-220 · 宿主侧从来没有生成队列 —— 后端同步单任务 × 占位截止只剩 60s 余量 ⇒ 排在后面的请求「还没轮到」就被判「生成超时」
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**问题是误判不是慢**：Drama 后端同刻只处理一个请求（并发只排队、墙钟不变），而客户端占位节点的结算上限 `PENDING_TIMEOUT_MS = 660s` 从**占位落地那一刻**起算，`DRAMA_TIMEOUT_MS.video = 600s` ⇒ **只剩 60s 余量**；只要请求重叠一次（客户端连点节点重试 / 打回重出 / 模型同回合多调用，或后端已被**他人**占满 —— CV-218 的 B 实测 `queue_task_count=5`），后面的占位就会在「还没轮到」时被判「生成超时」。**落地两层**：① `src/generate-queue.ts`（新，纯模块）—— FIFO 单通道，`withGenerateSlot(label, signal, run)` 排队执行、`finally` 释放；**等待中被取消必须出队**（不清理就锁死整条队列，这是最危险的失败模式）；`generateQueueSnapshot()` 给出「谁在执行 / 谁在等 / 排第几」。**接入点选在 `callDrama`** —— 它是同步单任务后端的**唯一**网络入口（图片 / 文字修复 / 角色 / 视频(仅 drama) / 音乐全走它），而 fal（异步三段式）、`uploadBytesToDrama`（上传）、`ensureDramaReachable`（探活）、`callDramaRaw`（文本工具）各自独立 ⇒ **「只拦同步 Drama」是结构保证，不是 provider 字符串分支**，`maxParallel` 也继续刻意不接（并发无收益）。② `src/queue-view.ts`（新，纯模块）+ 只读端点 `GET /canvas-studio/generate-queue` + 客户端轮询（**只在有生成在飞时跑**，空闲即停）：遮罩显示「生成队列：视频生成 · 等待 2 个」并**在队列非空期间顺延占位截止** —— 把排队时间从「超时」里摘出去才是消掉假超时的那一刀。**刻意不做「本节点第 N 位」**：客户端只看得到自己发起的请求，把全局位次贴到某个节点上是**假精度**（同一次刷新里两个节点会都显示「第 2 位」），要做需给请求加一条 `客户端 requestId → 队列条目` 的归属通道。**验证**：clean + tsdown + tsc×2 + verify:loader ✓；`tests 849 / pass 841 / fail 8`（净增 13，**8 条红与基线逐条同名**）；预览台 23/33（基线）；**反向变异 8 轮全部精确命中**（不互斥 → 4 条红；abort 不出队 → 精确 1 条红；抛错不释放 → 4 条红且报「队列没有继续前进」；接入点挪到上传 → 精确 1 条红；唯一接入点落在别处 → 精确 1 条红并**点出实际落点**；客户端不顺延 → 精确 1 条红；标签漏端点 + 归一化降级 → 精确 2 条红；fal 引用 callDrama → 精确 1 条红），全部还原后复绿。**顺带修守卫自身缺陷**：首轮「抛错不释放」变异表现为**挂死**（CI 上会拖垮整轮、看不到是哪条断言坏），已给「队列本该继续前进」的等待加 800ms 短闸，把挂死换成可读的红。
- **涉及文件**：`src/generate-queue.ts`（新） / `src/queue-view.ts`（新） / `src/generate.ts`（`generationLabelOf` + `callDrama` 排队） / `src/routes.ts`（只读队列端点） / `src/client/{api.ts,index.ts,project-store.ts,StudioFrame.tsx}`（轮询 + 顺延 + 投影） / `src/client/canvas/{CanvasSurface.tsx,CanvasNode.tsx}`（遮罩文案） / `tests/generate-queue.test.mjs`（新，13 条）

#### CV-218 · image2fix 自动兜底的修复 prompt 形态错误 —— 只喂字符清单 ⇒ 丢掉位置锚点
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**取证不靠猜**：用户给出后台同事的**真实成功案例**（海报「山见茶事」，12 处文字 8 处错 → 修复后**全对、排版零漂移、无新增文字**），据此把「正确形态」钉死；本项目真机反证为 `武仔`→`武传`（**仍错**）+ 凭空多出两处「武侠」+ 曝光漂移。**规则**：修复 prompt = 原 prompt 的「**文字规格段**」（每段文字 **+ 它在画面里的位置 / 字体 / 字号 / 颜色 / 排版关系**）+「**逐字约束段**」，**删掉**画幅 / 材质 / 光线 / 配色 / 气质等美术描述段。**三条根因**：① 丢位置锚点 —— 模型不知该位置原本是什么字，只能按形近字猜；② 祈使式动词「确保…正确渲染」⇒ 语义被读成「把这些字渲染出来」；③ 无「不得增删」约束 ⇒ 顺手补字。**落地**：① 新建纯函数 `extractTextSpec()`（分句 → 保留含**未被否定**引号文本的句子 + 含逐字约束关键词的句子 + 含「占位」的占位元素句；判据「引号前 3 字含否定词」只认 不要/不用/避免/不是/禁用/别用/勿用/禁止，**刻意不含「无」「非」** —— `用无衬线"SALE"` 会被误判）；② `buildTextFixPrompt(originalPrompt)` 改**原 prompt 直通**，并**删掉「字符清单」回退分支**（该分支实际不可达：只要触发修复，原文必有含引号的规格句 ⇒ 留着只是第二份永不执行的实现）；③ 自动路径 `runTextAutoFix()` 增收原 prompt、`image_generate` 调用点传 `a.prompt`；④ 原文没写约束句时补 `DEFAULT_TEXT_CONSTRAINT`（唯一源）。**skill 同步 5 处**（prompt-writing / consistency / krea2-turbo / krea2-edit / music-video-subtitle）+ `image_fix` 工具描述与 prompt 参数描述。**关键讽刺点**：`image_fix` **工具描述早已写对这一做法**，只有自动路径没跟上。⚠️ **B（真机 A/B 对照）被后端阻塞**：`/api/v1/health` 200 / `openapi.json` 200，但 `POST /api/v1/generate/upload` **稳定 500**（3/3 次、~50ms 快失败，125KB 小图同样 500 ⇒ 非体积问题）；image2fix 必须用上传句柄（CV-155），故 A/B 真跑待后端修复
- **涉及文件**：`src/text-detection.ts` / `src/host-tools.ts` / `tests/text-detection.test.mjs`（10→21 条） / `tests/fixtures/text-spec/`（新：正例原文 + 人工确认的目标修复 prompt） / `scripts/probe-image2fix-ab.mjs`（新：A/B 真机探针，含 health 夹心） / 5 个 skill 文件

#### CV-217 · 画布上反复多出一张正文只有「占位」二字的「文案」卡 —— 模型「先占位、后回填」的坏习惯 × write_script 每次调用都新建节点 ⇒ 占位卡永远没人替换它
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：。用户截图（标题「文案」、正文「占位」、角标 2 字，问「是出现的时机不正确吗」）→ **从真实画布与会话转录取证，不靠截图推测**：`~/.videobuddy/…/projects/北京书市/canvas.json` 里**两张**「文案」节点 —— `d193cb86` 正文 `占位`（`createdAt` 16:12:16）与 `0303622f` 真文案（16:29:24），**相隔 17 分钟**；转录 `session-eca7901d-…/session.jsonl.zstd` 的 `tool-call-chunks` 逐 token 打出 `["", "{\"script\": ", "\"占位", "\"", "}"]` ⇒ **不是流被截断，是模型自己写的**（而它同一 step 的推理写着「Next, write the screenplay」）。同一模式在「测试分辨率拆分」项目**独立复现第二次**（`write_script {"script":"占位"}` → 真文案）。**所以不是「时机不对」，是那张卡从来没人回填**。**三处收口**：① `write_script` / `write_screenplay` 落盘前拒收占位载荷（`stubTextReason`，命中即抛错，并给出路「内容没准备好就先不要调用本工具」）；② 客户端载入清洗增 `isStubTextNode`，把**历史遗留**的占位卡清掉（写入侧只管新项目，不修这儿老画布永远脏）；③ 两个工具的 description 挂同一句 `STUB_PAYLOAD_RULE`（唯一源 —— 错误文案只在犯错那一刻出现，模型没犯错时读不到「本工具不接受占位」）。判据取「**整篇**只有占位词」而非「包含占位词」：真实文案里出现「不要写占位」这类叮嘱是合法的。载入侧另用更窄的 `isPlaceholderOnlyText`（空内容不算占位）—— 那里是**真删已落盘数据**，用户可能点开 agent 写的卡把它清空，那是用户笔迹，不能替他删。**刻意没做**：把 `write_script` 改成原地更新 —— `docs/canvas-lineage-completion-plan.md` §2.3 明确记着本产品「6 文案 ↔ 6 BGM ↔ 6 成片」的多版文案是**合法用法**，原地覆盖会砸掉它（该改进属 CV-207，仍待拍板）。
- **涉及文件**：`src/text-guard.ts`（新） / `src/host-tools.ts`（两个写入工具 + description） / `src/client/project-store.ts`（载入清洗） / `tests/text-guard.test.mjs`（新，10 条） / `tests/generate.test.mjs`（夹具由占位串改为合法文案）

#### CV-216 · 放手跑下仍弹出点选卡片：卡片的有无由「模型调了什么工具」决定，而不是由「Host 是否真的在问」决定
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。用户实测截图（放手跑模式下弹出「成片想要什么形态？」卡片）→ **从会话转录逐帧取证**（`~/.videobuddy/sessions/…北京书市…/session-eca7901d-…/session.jsonl.zstd`，非截图推测）：`tool/call` seq 1085 → `tool/result` seq 1086 **仅隔 7ms**，结果原文写着「（放手跑模式）本回合不等待用户作答…已直接按默认值取…」⇒ **Host 侧完全正常**（`autoAnswerFor` 按设计短路：不写 `pendingQuestion`、不进轮询），模型那行 Think「This session is in 放手跑模式」正是读到它之后的反应。**真因一：客户端判据错位** —— `client/question-capture.tsx` 的 `match()` **只看 `event.type === 'tool/call' && name === 'ask_user_choice'` 就建节点**，`start()` 直接照参数建卡片，**从不问 Host 有没有真的问**；两条路互不知情 ⇒ 卡片照弹。**修法（方案 A：按调用粒度落一个可识别标记）**：① `studio-defaults.ts` 新增 `AUTO_ANSWER_MARKER` 与成对的 `AUTO_ANSWER_OPTION_PATTERN`（**唯一源**），`autoAnswerFor` 首句改用它拼接；② 新建根级纯模块 `src/question-result.ts`（**判定与渲染分家** —— 消费方是 `.tsx`、进不了 `node --test`，同一手法见 CV-151 的 `style-grid.ts`）；③ 客户端读到标记 ⇒ 翻 `autoAnswered`、**不渲染任何可交互元素**，降级为一行窄条「（放手跑）本回合未提问，已按默认值取「多镜头叙事短片」」。**为什么不整条隐藏**：它是「这里本该提问、但放手跑替你定了」的唯一痕迹，与画布上其它节点一样应当可追溯。**为什么不读 `workflow.mode` 而落文本标记**：判定按**调用粒度**生效 —— 重放旧会话时逐条读到的仍是当时的真相，读「当前模式」会让历史卡片形态漂移。**真因二（同文件连带缺陷）：`extractResultNote` 层级读错** —— 真实形状是 `message.content[0] = { type:'tool-result', content:[{ type:'text', text }] }`（**转录取证**），旧实现直接遍历 `message.content` 找 `type === 'text'` ⇒ **永远匹配不到 ⇒ 所有点选卡片底部恒显示兜底的「已结算」**，连用户真正作答后的文案也是坏的。新实现深度优先、兼容新旧两种形状（限深 4，防自引用）。**真因三：死字段** —— `StudioQuestionChatData.answer` 全仓只有赋 `null` 一处、从无读取 ⇒「✓ 已选择：X」是死分支，已删（用户作答后的样子由 `note` 承载）。**真因四（skill 层）：豁免写在强制框架之后等于没写** —— `references/clarification.md` 开头是硬命令「开始策划前用 ask_user_choice 确认形态 + Look」，而放手跑豁免压在第 26 条与文末补完段；模型推理原文显示它通篇在绕「§3 形态题的条件式跳过规则」、**一次没提放手跑**。⇒ 把「放手跑下本文件整节作废」提到**文件第 1 节**，并把那个宽泛的「唯一例外」（风格 skill 内部卡片）收紧为**三条件同时成立**（该 skill 本回合真的加载过 / 卡片写在该 skill 自己的 STEP 里 / 用户显式点名选中），防它被当免罪符。**新增守卫 11 条**（`tests/question-result.test.mjs`）：解析层 4 条（真实嵌套形状 / 扁平兼容 / 畸形输入回退 / 自引用不递归）+ 标记识别 3 条（**转录快照也能识别**〔守住「重放旧会话」这一场景〕/ 用户真实作答不得误判 / **中段复述标记不算数**〔必须是首句前缀，否则模型转述一句就能把真卡片降级掉〕）+ 咬合与接线 4 条（**端到端：`autoAnswerSummary(autoAnswerFor(…))` 必须非 null** / 生成侧不得硬编码字面量 / 客户端必须引用共享模块且删掉的 `answer` 不得复活 / 短路必须排在硬命令之前）。**反向变异 3 轮全部精确变红**：① 改生成侧措辞「已直接按默认值取」→ **仅端到端那条**红；② 把 `AUTO_ANSWER_MARKER` 改回硬编码字面量 → 常量脱钩那条红；③ 删掉 `update` 里的 `autoAnswered: true` 翻牌 → 消费侧那条红（**此轮暴露原断言只查「标识符存在」、不查接线逻辑，已加强为「算 / 翻 / 画」三件事逐条钉**）。**验证**：build + typecheck + verify:loader ✓；`tests 810 / pass 802 / fail 8` —— 净增 11 条且**失败清单与基线逐条一致**（`canvas-arrange`×3 / `minimax-skill`×1 / `studio-defaults`×4，与本批零依赖）；预览台 23/33（10 条失败为基线，含 1 条故意反向对照）。**顺带实测（后端侧，非本批改动）**：`GET /api/v1/health` 目前**稳定 500**（0.02s、5/5 次，`/` 同 500；`/view` 返 422 说明路由与服务是活的）⇒ 用户提供的 `{"status": "ok", "queue_task_count": 2}` 此刻取不到。**⚠️ 影响面比看起来大**：`ensureDramaReachable` 是 fail-closed（`ok = response.ok`）⇒ health 500 会让**所有打后端的操作**立即报「Drama Backend 不可达」—— **可观测性接口故障被升级成服务不可用**。故 ③（宿主单通道队列）与 ⑤（探针升「忙/闲」）**继续挂起**，等后端 health 恢复后再推（⑤ 应一并区分「端点 5xx」与「连接失败」）
- **涉及文件**：`src/studio-defaults.ts` / `src/question-result.ts`（新） / `src/client/question-capture.tsx` / `src/client/styles.ts` / `skills/canvas-studio-creation/references/clarification.md` / `tests/question-result.test.mjs`（新）

#### CV-215 · 把「后端同步单任务」纪律真正传达给模型 + 收口 CV-135 遗漏的上传超时
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。用户就画布插件提三问（① 调后端的超时怎么设 ② 任务失败后怎么探活 ③ 后端单任务规则有没有让模型知道），核查后的落地：**① 纪律此前从未进过模型上下文** —— `skills/` 全部 SKILL.md 与 references **零处**提及、24 个工具 description **零处**提及，唯一写着「后端单任务同步…调用一律串行」的是 `docs/api.md`（**开发者文档，不在模型上下文里**）；更糟的是总纲第 7 步**反向**写着 upload_image「（可并行）」，与事实相反。**做法**：新增 `config.ts` 的 `DRAMA_SERIAL_HINT`（**唯一源**，与 `h3-ir-validate.ts` 的 `COUNT_MODE_HINT` 同一惯例 —— 防两处漂移），挂到 4 个批量风险工具的描述（`image_generate` / `upload_image` / `video_generate` / `video_composite`）——**工具描述每回合都在上下文里**，比「只有被加载后才可见」的 SKILL.md 更可靠；总纲第 7 步改「**逐个**调 upload_image 拿 filename（后端同步单任务）」（**净增 22 字节 → 15343 / 15360，闸门余量只剩 17 字节**）；完整纪律（受约束的 11 个打后端工具 / 不受约束的 2 个本地 ffmpeg 工具 / 「并发只排队、墙钟 = 各段之和」的理由）写进分册 `toolchain.md` 新节「后端同步单任务：调用必须逐个来」。**② 顺带收口 CV-135 的遗漏**：`uploadBytesToDrama` 是**唯一裸 fetch 的 Drama 请求** —— 既不注入 `longRequestDispatcher`（⇒ 传输层仍是 undici 默认 300s），又不带任何超时（⇒ `signal` 缺省时可无限挂起，且它同样吃 300s）；补 `UPLOAD_TIMEOUT_MS`（5min）+ 按请求注入 dispatcher + 区分「用户打断 / 本地超时 / 连接失败」三档错误文案，并把它纳入**既有不变量守卫**（必须严格小于 `LONG_REQUEST_TIMEOUT_MS`=900s）。**③ `maxParallel` 定性**：全仓零消费者（schema + 注入 + 设置页 UI 三处俱在），此前只标「待接入」却没写原因 —— 现于设置页与 `host-config.ts` 双处写明「**后端同步单任务 ⇒ 并行闸门拿不到收益，刻意不接入**，等后端提供并发队列再评估」。**④ 顺带勘误**：`video_composite` 描述与分册里的「Drama 最多 6 张」是 CV-191（6→9）的漏网 ⇒ 一并改 9（两处，防模型主动少传参考图）。**关键发现（供后续决策）**：串行其实**已被平台默认兜住** —— 24 个工具都走裸 `defineTool`、**均未声明 `isConcurrencySafe`**，而 dsh-tools 是 fail-closed 语义（「Only an exact `true` is parallel; unknown, hidden, undeclared … are exclusive」）⇒ 同回合多个 tool_call **本就串行 + 排序屏障**（`dsh-tools/lib/index.js:1176`）；**但这层保护是隐式的** —— 谁为提速加一句 `isConcurrencySafe: () => true` 就静默失效，故纪律仍须显式传达。**新增守卫 2 条**（`tests/skill-guardrail.test.mjs`）：① 总纲不得再出现「可并行」且两处都写明同步单任务；② 常量内容含「同步单任务 / 逐个调用」+ 4 个工具都引用该常量（**注意断言位置**：编译产物里 `lib/host-tools.js` 只有 `DRAMA_SERIAL_HINT` 这个**标识符**，中文字面量落在 `lib/config.js` ⇒ 正确姿势是「常量内容对 + 每个工具都引用它」，而不是在 host-tools.js 里找中文）。**反向变异已验证能精确变红**：改回旧措辞 → 断言 3 红；删掉 video_composite 的引用 → 断言 4 红并点名该工具；两者均已还原复绿。**验证**：build + typecheck + verify:loader ✓；`tests 799 / pass 791 / fail 8` —— **净增 0 个失败**（那 8 个为既有基线，与本批**零依赖**：`canvas-arrange` → `lib/canvas-view.js`、`studio-defaults` → `lib/contracts/project.js`、`minimax-skill` 报的是 krea2-edit-writing 的跨 skill 引用路径 `/krea2-edit-writing/references/prompt-writing.md`，三者都不是本批改动的模块）
- **涉及文件**：`src/config.ts`（+`DRAMA_SERIAL_HINT`）/ `src/host-tools.ts`（4 处描述 + video_composite 6→9）/ `src/generate.ts`（+`UPLOAD_TIMEOUT_MS` + upload 补 dispatcher/超时）/ `src/host-config.ts`（maxParallel 定性）/ `src/client/SettingsModal.tsx`（maxParallel 提示）/ `skills/canvas-studio-creation/SKILL.md`（第 7 步措辞）/ `skills/canvas-studio-creation/references/toolchain.md`（新节 + 6→9）/ `tests/long-request.test.mjs`（+上传档不变量）/ `tests/skill-guardrail.test.mjs`（+2 守卫）/ `docs/STATUS.md`

#### CV-202 · image2fix 文字修复端点：探针 + 工具接入 + skill 全套
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：。后端 2026-09-18 新增 `POST /api/v1/generate/image2fix`（Boogu Image Edit，`boogu_image_edit.json` 工作流）= **Krea2 出图后图内文字出错的专用修复通道**；后端同事用法交代：修复 prompt **只写「文字」那部分描述**（从原出图 prompt 提取，其余画面描述一律不带 —— 改图接口不是重新生成）。**① 探针先行**（新增 `scripts/probe-image2fix.mjs`，产物 [api-probe/image2fix-20260918](./api-probe/image2fix-20260918/report.md)）：带错字海报（标题 SALLE）→ Krea2 产物名直用作入参 **500 快失败 52ms**（CV-155 纪律复证）→ upload 换句柄 → **image2fix 200 / 68.5s**（后端文档示例 4.55s 偏乐观）→ 产物前缀实测 **`boogu_00009_.png`**（后端文档示例写 `boogu_edit_*`，以实测为准）→ boogu 产物名直用 image2vl 同样 500（55ms）→ 换句柄后 image2vl 读回 **`SUMMER SALE 50% OFF`，修复生效**；踩坑留存：keep-alive 复用在「1MB /view 大响应后立刻 POST」1ms socket hang up ⇒ 探针 `agent: false`。**② 工具接入（23→24）**：`config.ts` +`image2fix`；`generate.ts` 新增 `image_fix` 分支（**不收 width/height**，产物尺寸跟随输入图 ⇒ 新增纯函数 `pngSizeOf` 解析 PNG IHDR 实测落盘 —— 唯一实测像素的图片路径）+ `operationTypeOf` 归 `image-to-image`；`host-tools.ts` 注册 `image_fix`；`node-params.ts`（REPLAYABLE + PROMPT_FIELDS）与 `approval-gate.ts`（PRODUCING_TOOLS）补行。**③ skill 6 处**：krea2-turbo-writing 文字渲染节修复出口 + 自检清单、krea2-edit-writing 纠错/创作分流、总纲 prompt-writing.md 第三条路由（总纲 SKILL.md 不动，仅剩 287B 余量）、toolchain.md 加 image_fix 行（顺带勘误 image_generate「最多 3 张」CV-189 漏网）、music-video-subtitle-generator 加 Typography error recovery 节、co-op-game-intro-generator STEP 7 加错字修复路径。**④ 文档**：api.md 0.3.1、api-usage 14b、canvas-studio-tools.md 24 工具 + A11。**验证**：build + typecheck + verify:loader ✓，测试 **772/772 fail 0**（+5：契约 2 + PNG 实测落盘 1 + pngSizeOf 1 + 注册反证补名；C10 守卫 `const display` 随 let 化翻正）
- **涉及文件**：`src/config.ts` / `src/generate.ts`（image_fix 分支 + pngSizeOf + display let 化）/ `src/host-tools.ts`（+image_fix）/ `src/node-params.ts` / `src/approval-gate.ts` / `scripts/probe-image2fix.mjs`（新）/ `docs/api-probe/image2fix-20260918/`（新）/ `tests/generate.test.mjs`（+5）/ `tests/visual-tokens.test.mjs`（C10 翻正）/ `skills/krea2-turbo-writing` / `skills/krea2-edit-writing` / `skills/canvas-studio-creation/references/{prompt-writing,toolchain}.md` / `skills/music-video-subtitle-generator` / `skills/co-op-game-intro-generator` / `docs/api.md` / `docs/canvas-studio-api-usage.md` / `docs/canvas-studio-tools.md` / `docs/STATUS.md`

#### CV-201 · 内置 ffmpeg：装机即全功能（补上 app 唯一的外部二进制缺口）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 波1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。**诊断**：依赖早就在（`ffmpeg-static@5.3.0`），**二进制从来没进过包** —— 它靠 postinstall 从 GitHub Releases 下载，而 `.yarnrc.yml` 设 `enableScripts:false`、根 `dependenciesMeta` 又没给 `ffmpeg-static:{built:true}` 豁免（electron / koffi / node-pty 都给了）⇒ `node_modules/ffmpeg-static/` 只有包壳，**已打包的 app 里同样没有**；`src/ffmpeg-run.ts` 的 `require('ffmpeg-static')` 档因此恒被 `accessSync(X_OK)` 跳过 ⇒ 只剩系统 PATH（开发机可用只因 brew 装了 ffmpeg）。**影响面**：成片合成 `compose.ts:408` / 抽帧 `video-style.ts:146` / 尾帧续镜 `video-frames.ts:107` **硬失败＝用户导不出成片**；BGM 真波形、fal 参考图压缩、产物时长与分辨率实测三处**静默降级**。**落地**：① `scripts/ffmpeg-bundle.ts`（新）—— tag `b6.1.1` 四目标（darwin-arm64/x64、win32-x64、linux-x64）**sha256 内容级锁死** + 解压后体积/哈希/**容器架构嗅探**三重校验 + 幂等缓存（命中即离线复用，不重下）；② `scripts/fetch-ffmpeg.ts`（新）—— `--mac/--win/--host/--all` + `--dev`（把宿主架构那份镜像进未打包的 Electron 资源目录，让开发态与装机态解析同一条路径），`dist:mac|mac-smoke|win|win-portable` 与 `package:dir` 全部前置调用（缺了直接红，不静默降级）；③ `build.extraResources` → `Contents/Resources/ffmpeg/<平台>-<架构>/`（两架构**分路径**，且必须在 `mac.x64ArchFiles` 里**显式声明** `ffmpeg/darwin-*/**` —— universal 拒绝「两切片逐字节相同且未声明」的 Mach-O，见 plans §11；不在 asar 内可 spawn；在 bundle 内被签名公证覆盖）；④ `src/ffmpeg-run.ts` 新增**随包档**（`process.resourcesPath` + 模块祖先目录两路，纯 Node 下 `undefined` 自动跳过 ⇒ 不引入 electron 依赖，Host 保持 headless 可测），新顺序＝显式参数 → `FFMPEG_PATH` → **随包** → ffmpeg-static → PATH；错误文案改面向终端用户（删掉「brew install」这种把开发者步骤推给用户的话）；⑤ `scripts/after-pack.ts`（新）把运行时候选清单与**随包 ffmpeg 门禁**合成一个 afterPack：缺文件 / 体积不符 / sha256 不符 / 架构不符 / 缺 LICENSE 全红，并**真跑 `<bin> -version` 且判耗时**（<5ms 视为「没真跑」直接红）；⑥ 许可：随包带上游 `LICENSE` + `THIRD_PARTY_NOTICES.md` 与生成器新增「Bundled executables」段。**包体**：mac universal 单包 **+42MB**（拍板维持单包）｜**许可**：GPL-3.0-or-later 先落地（拍板），⚠️ 该构建 configure 含 `--enable-nonfree`，分发合规留 §7 待法务复核。**续（2026-09-18）**：mac universal 合并闸的**第五处红**已修 —— 根因**不是 ffmpeg**，是 MemOS 带入的 `better-sqlite3` 单架构 addon（addon 落在固定路径、路径里**没有任何 CPU 标记** ⇒ 旧守卫按标记筛、**静默漏检**）；修法是**打 fat addon**（新增 `scripts/better-sqlite3-addon.ts`：`prebuild-install` 取缺失架构 + `lipo -create` + `require()` 真跑）**而不是补一条 `x64ArchFiles`**（补声明只会让 Intel 切片带 arm64 addon 出厂、运行时 `dlopen` 失败），并把守卫改成 **universal 精确规则**（闭包内所有瘦 Mach-O 都要有交代，**fat 天然豁免**）。详见 [archive/plans/bundled-ffmpeg.md §13](archive/plans/bundled-ffmpeg.md#13-第五处红better-sqlite3-的单架构-addon2026-09-18)
- **涉及文件**：`dsh-plugin-desktop/scripts/ffmpeg-bundle.ts`（新）/ `scripts/fetch-ffmpeg.ts`（新）/ `scripts/after-pack.ts`（新）/ `scripts/verify-licenses.mjs` / `package.json`（extraResources + dist 前置 + afterPack）/ `THIRD_PARTY_NOTICES.md` / `canvas-studio/src/ffmpeg-run.ts` / `canvas-studio/tests/ffmpeg-bundled.test.mjs`（新）/ `dsh-plugin-desktop/tests/ffmpeg-bundle.spec.ts`（新）/ `start-canvas-studio.sh` / `docs/archive/plans/bundled-ffmpeg.md`

#### CV-200 · 启动脚本两处幂等判据指向幽灵路径 ⇒ 条件恒为真
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：`deepseek-harness/src/index.ts`（该子模块根**没有 `src/`**，源码在 `apps/`、`packages/`）与根 `node_modules/.bin`（Yarn 4 的 node-modules linker 只在各 workspace 内建 `.bin`）在本仓都不存在 ⇒ **每次启动都白跑一次联网 submodule 拉取 + 一次 `--immutable` install**，只吐一行「首次需联网」的误导输出。已改为 `deepseek-harness/package.json` 与 `node_modules/.yarn-state.yml`；实跑确认输出直达「快速启动」。**无 UI 验收**：判据守卫 `skills-single-source.test.mjs` 第 6 条（反向变异已验证能精确变红）+ 启动日志 `skills registered: 19 total, 0 description truncated`。
- **涉及文件**：`start-canvas-studio.sh` / `canvas-studio/tests/skills-single-source.test.mjs`

#### CV-199 · skill 内容源整合为单一事实源：删 skills-local/ + 删 sync 脚本 + 移除 minimax-h3 子模块
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。skill 内容原先来自两处（上游 submodule 逐字节同步 + `skills-local/` file-level overlay），`skills/` 是二者**并集**产物 —— 于是**事实源是悬空的**：`sync-minimax-skills.mjs` 在子模块缺失时 `console.warn` + `return`（退出码 0）、`minimax-skill.test.mjs` 带 `{ skip: !submodulePresent }`、`skill.test.mjs` / `music-prompt-writing.test.mjs` 两处**裸 `return`**（= 记 pass），四条路径都能在「事实源不在位」时保持 `# fail 0`；实测移走 `minimax-h3/skills` 后仍 8 tests → 7 pass / 1 skip / fail 0，而改了 `skills-local/` 的合并**静默不发生**。**取证先行（决定方案形状）**：核验 `skills/` 已**逐字节包含**原 `skills-local/` 全部 71 个文件（零差异零遗漏）⇒ 整合**不需要搬任何文件**，方向取**反转**（`skills/` 从「构建产物」升为**唯一手写源**）而非「把 14 件上游文件下沉进 `skills-local/`」——后者仓库里会留两份 85 文件副本（170 个），前者只剩一份，且**运行时零改动**（`MINIMAX_SKILLS_DIR` / `files: skills/**` / 打包与 `read` 寻址全不动）。**改动六件**：① `git rm -r skills-local/`（71 文件）；② 删 `scripts/sync-minimax-skills.mjs`，`build` 首步 sync → `node scripts/clean.mjs`（已核对 `clean` 只删 `lib/`，不碰 `skills/`）；③ 新增 `tests/skills-single-source.test.mjs` 五条门禁（`skills-local/` 与 sync 脚本不得存在 / build 首步不得含 sync / **源码·脚本·配置·根启动脚本零 submodule 名引用**〔剥块注释与整行注释后比对〕/ 8 件上游 `meta.yaml` 在位且带署名 / 5 件被正文引用的 references 在位）；④ **删掉三处静默绿出口**并翻正 8 个测试文件的路径与语义；⑤ **切断上游**：`.gitmodules` 删段 → `git rm --cached`（须先 stage `.gitmodules`，否则 git 拒绝）→ `git config --remove-section` → 目录与 git-dir 一并移出并转为**独立仓库**（`core.worktree` 须 `--unset`，否则 chdir 失败），`start-canvas-studio.sh` 与 `scripts/package.mjs` 两处 `--init --recursive` 改**只拉 `deepseek-harness`**；⑥ 六份文档同步（规范原则层改写）。**上游独有的 14 件**按「已在 `skills/` 内、保留是零动作」全部保留（8 件 `meta.yaml` 是上游署名唯一载体）。
- **涉及文件**：`skills-local/`（删除 71 文件）/ `scripts/sync-minimax-skills.mjs`（删除）/ `package.json` / `tests/skills-single-source.test.mjs`（新）/ 8 个测试文件 / `src/skills/minimax-skills.ts` / `src/index.ts` / `src/style-tokens.ts` / `.gitmodules` / `start-canvas-studio.sh` / `scripts/package.mjs` / `docs/skill-expansion-spec.md` 等 6 份文档

#### CV-198 · 节点内容复制到系统剪贴板
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（SSOT 补登：上一批已落地并提交，此前只存在于源码与验收台）。判定与文案收口在 `src/clipboard-copy.ts`（纯逻辑、可单测）；浏览器侧 `ClipboardEnv` 是**全仓唯一**碰 `navigator.clipboard` 的地方（守卫锁「唯一」这条），只做取资产 / PNG 重编码 / 写剪贴板三件事。实测依据 `scripts/probe-clipboard.mjs`（无头 Chrome）：`ClipboardItem` / `createImageBitmap` / `canvas.toBlob('image/png')` 全部可用，`toBlob` 产出真 PNG（magic `89 50 4E 47`）⇒ **不写** `new Image()` / `execCommand('copy')` 这类永远跑不到的降级分支；真缺能力时 `available()` 判 false，用户拿到「改用下载资产」这条明确的路。
- **涉及文件**：`src/clipboard-copy.ts` / `tests/clipboard-copy.test.mjs` / `scripts/probe-clipboard.mjs` / `scripts/preview-clipboard.mjs`

#### CV-197 · 节点类型的色彩身份
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（SSOT 补登：同上）。唯一判据 = `src/client/canvas/labels.ts` 的 `kindAccentOf`（画布侧只准**投影**、禁重算）；接线守卫 `tests/kind-visual.test.mjs`，行为验证在验收台 `scripts/preview-kind.mjs`。
- **涉及文件**：`src/client/canvas/labels.ts` / `src/client/canvas/CanvasNode.tsx` / `src/client/styles.ts` / `tests/kind-visual.test.mjs` / `scripts/preview-kind.mjs`

#### CV-196 · 质检与预检体验优化：视频预检「先修后拦」+ 语义规则降 WARN + qc_shot 放手跑自动跳过 + 回合末汇总纪律
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。用户反馈「生图/视频提示词校验太严 → 频繁重出图 + 红色报错刷屏」，诊断出两条主源：① `assertH3IrPrompt` 的 ~20 条 ERROR 里大量是**纯格式**（段间空行/围栏/对齐行时长）或**模型可容忍的语义**（handheld 等表外运镜词）问题；② qc_shot 每镜必检 + FAIL 原样重跑（只换种子，同样漂移重现）+ WARN 中断问用户。**改动（用户四项全选 + 追加：放手跑质检全关 / 报错改回合末汇总 / 后期质检让位前期关键词优化 / confirm 保留轻量闭环）**：① `h3-ir-validate.ts` 新增 `prepareH3IrPrompt` **确定性修复层**（剥围栏 / 首尾空白 / 段序归一 / 段间空行 / I2VA 对齐行重建与补齐 / FL2VA·L2VA 对齐行时长按 duration 重写——**只动格式不动内容**，结构不合法不猜），两个视频工具接入：修复后的 prompt 才进预检与后端，修复清单经 warnings 透明展示（`预检自动修复（不影响语义）：…`）；② **C1 表外运镜词 / T6 切镜动词 / D5 缺 [Language] 降 WARN**（D5 标签不配对仍 ERROR）——红错只剩结构错误（段缺失 / 标签未定义 / 模式错位），这些发出去必然浪费一次分钟级后端调用，保留 fail-fast；③ `qc_shot` 在 **auto 模式返回 `skipped=true`**（机器闸不靠提示词自觉；不调视觉模型、不烧预算、不写节点），**confirm 保留轻量闭环**；④ `consistency.md` 质检闭环重写：FAIL **修复式重跑**（drifts 转纠正指令追加 prompt，禁止原样重跑；同漂移项重复不烧第二次预算）、WARN 不中断只记录、**回合末「质检与预检汇总」**（修复项 / 软警告 / FAIL 记录与 exhausted / WARN 待确认，用户一次决策）、**前置自检代替事后质检**（发色/服装/道具关键词出图前显式写全）。测试 **681 → 689 fail 0**（修复层 7 条 + qc 跳过 1 条；C1/D5 旧 ERROR 断言随降级翻正）。
- **涉及文件**：`src/h3-ir-validate.ts`（prepareH3IrPrompt + 三处降 WARN）/ `src/host-tools.ts`（两视频工具接入 + qc_shot 跳过 + 描述同步）/ `src/quality-check.ts`（QC_AUTO_MODE_NOTICE）/ `skills-local/canvas-studio-creation/references/{consistency,toolchain}.md` / `skills-local/effect-test-runner/SKILL.md`（qc_shot 自动跳过备注）/ `tests/h3-ir-{validate,precheck}.test.mjs` / `tests/quality-check.test.mjs` / `docs/STATUS.md`

#### CV-195 · 补齐三条重放链路：music_generation / character_sheet / extract_last_frame
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（2026-09-17）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：。CV-194 把「能不能重试」的判据从「有 `toolName` + 有 `generationPrompt`」收紧为 `isReplayable`（= `generateAsset` 真**有分支**可原样重放），由此暴露：这三类工具**从来只有写入路径、没有重放分支** —— 8 个既有节点（5 个 BGM + 2 张四视图 + 1 个抽帧）以前点「重试」只会被入口侧判据拦下（`该节点没有可重放的生成参数`），从未真的重放过。现状是**按钮不显示**（诚实，但功能缺失）。要做的是真补齐：① `generateAsset` 补三条分支（BGM 侧复用既有的 `planMusicRetry` 自愈 + `degradedFields` 告警）；② `REPLAYABLE_TOOLS` 扩到覆盖三者，`PROMPT_FIELDS_BY_TOOL` 按真参数形状给字段（四视图 / 抽帧无自由文本提示词 ⇒ `promptFieldsOf` 返回空是**正确态**，工具条只给「重试」不给「改提示词」）；③ 工具条与右键菜单的条件**自动跟随**（两处都走 `isReplayable`，零额外接线）；④ `tests/generate.test.mjs` 补三条重放契约、`scripts/preview-detail.mjs` 里「8 个节点不显示重试」的对照场景**翻正**（那条断言届时会红 —— 正是它该做的事）。**动手前必须先按 `docs/api.md` 逐条核对三个端点的参数名**（BGM 的 `caption_prompt` / `lyrics_prompt`、四视图的参考图槽位、抽帧的源视频与帧号），不要照旧的写入路径臆测。**✅ 2026-09-17 已落地**：按 `docs/api.md` 逐条核对参数后实现 `replayDetachedAsset` + `overwriteNodeAsset`（三条链路共用的原地改写出口），`REPLAYABLE_TOOLS` 扩到 7 项，`PROMPT_FIELDS_BY_TOOL` 对四视图 / 抽帧**返回空**（正确态：工具条只给「重试」不给「改提示词」）；工具条与右键两处条件零接线自动跟随；新增 `tests/node-replay.test.mjs` 8 用例（含双向守卫）。
- **涉及文件**：`src/generate.ts`（`generateAsset` 三条分支）/ `src/node-params.ts`（`REPLAYABLE_TOOLS` / `PROMPT_FIELDS_BY_TOOL`）/ `src/client/canvas/NodeActionBar.tsx`（判据自动跟随，预计零改动）/ `tests/generate.test.mjs` / `scripts/preview-detail.mjs` / `docs/api.md`（参数核对）
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**三类离线产物点「重试」无反应** —— `music_generation`（BGM）/ `character_sheet`（四视图）/ `extract_last_frame`（抽末帧）从来只有写入路径、没有重放分支（存量 8 个节点受影响：5 BGM + 2 四视图 + 1 抽帧）
  - **位置**：`node-params.ts`（`REPLAYABLE_TOOLS`）、`generate.ts`（`replayDetachedAsset` / `overwriteNodeAsset`）、`video-frames.ts`（`extractLastFrame`）
  - **修法要点**：✅ 2026-09-17：三条链路统一走「原地换一版」—— 抽 `overwriteNodeAsset`（清 `error` 残留、保 id / 位置 / 血缘 / 编组）+ `replayDetachedAsset`（snake_case 入参翻译，`retryOf` 必填，缺失报「只支持原地重试」）；BGM 换新音频文件、四视图复用原资产卡锚点 id（**不新开第二张卡**，卡被删则明确报错不静默降级）、抽帧重探时长后换末帧。+8 用例（含 `REPLAYABLE_TOOLS` ↔ `generateAsset` 分支的**双向守卫**）

#### CV-193 · 生视频编排优化：逐镜关键帧改「按需，默认不出」+ 参考组合「必须 ≥3 张」陷阱修复 + T10 双路线对照用例与 R002 直调首跑
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：。背景：用户以「竹林双人对打」例子推演发现，编排链路默认逐镜出关键帧（贵、且关键帧在 Ref2VA 路线里只剩姿态帧价值），而 skill 文本第 9 步本就「参考组合优先、不要求关键帧作首帧」——关键帧门成了纯开销。**改动（用户拍板 A+C）**：① 总纲第 6 步逐镜出图改「按需，默认不出」（仅构图/走位需钉死的镜出**姿态关键帧**作参考组合最后一席），6a 质检仅对出了的帧、6b 关键帧门改**条件门**（一张未出跳过直接进第 9 步；状态机核对：分镜批准后即 `executing`，`keyframe_review` 仅显式提交才进入，机制成立）；② **`video_composite` 参考组合「必须 ≥3 张」**——`capability.ts` 按数量判模式，恰 2 张会被解成「首帧+尾帧」走 FL2VA（定妆/场景语义跑偏且无告警；单角色场景 1 定妆 + 1 场景正踩中），shot-format / SKILL.md / consistency / toolchain / look 五处同步；③ **新增 T10 用例**（effect-test-runner）：Ref2VA 直出 vs 关键帧 I2VA 双路线对照，固定素材 3 张（`character-anchor-4view` / `character2-anchor-4view` 由定妆照经 `image2character` 派生、`bamboo-scene` 由 txt2image 生成）+ 金标准 prompt 逐字入库，`ProjectList.tsx` 一键用例 +T10；④ **T1/T1b fixtures 勘误**：预期「恰 2 张」是旧路由时代残留（R001 时 2 参考 → ref2va 正确，现行路由 2 张 = FL2VA），改 **≥3 张**；⑤ **R002 直调首跑（结构通过）**：A 路线 3 参考 → `image2videoref2va` ✅ 六段 6/6；B 路线关键帧 → 单图 `image2videofl2va` ✅；**运营发现：双路线服务端耗时 645s / 751s（@768p/8s）均超管线 `DRAMA_TIMEOUT_MS.video`（600s）**——历史同规格 130s，后端显著变慢，默认档当前任何路线都会被客户端超时掐断（缓解：草稿走 480p 或调超时）；B 帧灰袍角色与四视图锚点 image2vl 交集 100%、A 帧 25% 系归一化伪差（同件风衣标「风衣」vs「深蓝」）；人工目检：B 帧风衣男疑似马尾漂移、A 帧贴锚点——**路线优劣待人工并排评，结论决定关键帧门最终去留**。测试 681/681 fail 0
- **涉及文件**：`skills-local/canvas-studio-creation/`（SKILL.md + shot-format / consistency / toolchain / look）、`skills-local/effect-test-runner/`（SKILL.md + fixtures.md + assets×3 新增）、`src/client/ProjectList.tsx`（+T10）、`docs/effect-tests/视频效果验证测试用例与轮次记录.md`（T10 节 + T1/T1b 勘误 + R002 行）、`docs/effect-tests/runs/直调T10-R001/`（报告 + 产物）、`docs/STATUS.md`

#### CV-192 · 文生图提示词 skill 切换 Krea2 Turbo：新增 krea2-turbo-writing（旧 z-image skill 保留但加「已弃用 · 历史存档」转介）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：。后端 `txt2image` 已切 Krea2 Turbo（`krea2_workflow`，steps=8/cfg=1.0；CV-191 落文档）且 `txt2imageanime` 同模型（用户确认，产物前缀仍 `Z-Anime_*`、后端文档未更新）——但文生图运行时路由仍指向按 Z-Image-Turbo 特性写的 `z-image-prompt-writing`。**探针先行**（[api-probe/krea2-turbo-20260916](./api-probe/krea2-turbo-20260916/report.md)）：openapi `Text2ImageRequest` 仅 prompt/width/height（`negative_prompt` 被静默丢弃）+ cfg=1.0 负向条件结构性失效 + **A/B 实测**（同 prompt 负向「排除太阳/落日/橙色」仍画出太阳，image2vl 判图 A/B 两图一致）⇒「禁传 negativePrompt」规则沿用、理由从 Z-Image 换成 Krea2 证据；`image2character` 产物前缀 `krea2_char_4view_*` 印证 `krea2_quadview`（steps=10）。**skill**：新增 `krea2-turbo-writing`（九段式 / 负向→正向改写表 / 文字渲染引号锁定 / 画幅尺寸表骨架沿用，模型特性节按探针重写；anime 分支改「同模型、靠提示词表达画风」）；运行时路由改指新 skill：总纲 SKILL.md + prompt-writing.md（含 Z-Image 理由替换为 Krea2 实测表述）+ consistency.md + style-presets.md（工作流名 krea2_workflow）+ `krea2-edit-writing` 转介与 `krea2_quadview` 工作流名同步 + oriental-mythic 工作流名同步；`skill-catalog.ts` 补条目（双向断言防漏表）；sync 重建 `skills/`。**代码注释**：`generate.ts` anime / txt2image 两处旧工作流名（z-anime-aio / nunchaku-z-image-turbo）更新。**文档**：api.md txt2imageanime 勘误为 Krea2 Turbo + txt2image 补「negative_prompt 不生效」实测结论；api-usage 接线表同步。**验证**：build + typecheck ✓，测试 **681/681 fail 0**。
- **涉及文件**：skills-local/krea2-turbo-writing/（新）、canvas-studio-creation（SKILL.md + 3 分册）、krea2-edit-writing、oriental-mythic-visual-director、z-image-prompt-writing + qwen-image-edit-writing（存量转介补正）、src/skill-catalog.ts、src/generate.ts、docs/api.md、docs/canvas-studio-api-usage.md、docs/api-probe/krea2-turbo-20260916/（新）、docs/STATUS.md

#### CV-189 · image2image 参考槽位 3→4（后端切 Krea2 Edit 工作流）+ 新增 krea2-edit-writing 提示词 skill（旧 qwen skill 保留）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：。后端契约更新：`POST /api/v1/generate/image2image` 由 image1~3 三个具名槽位扩到 **image1~4 四个**（工作流由 qwen_image_edit_3_image_ref 换 **krea2_edit**，steps 固定 9、cfg 固定 1.0；留空的 image2~4 后端自动从工作流排除，建议至少提供 image1）。**代码**：`generate.ts` 截断上限 `slice(0,3)→(0,4)`（全仓唯一数量闸口 —— grep `slice(0,3)` 仅此一处，视频侧 ref2va 的 6 张与 fal 的 9 张上限无关）、CV-153 告警通道保留、文案与注释同步（保留 CV-153 历史脉络：当年「第 4 张静默丢弃」的教训升级为「第 5 张起显式告警」）；`host-tools.ts` 四处 agent 可见描述 —— image_generate 描述 + `filenames` 参数「最多 4 张」、`look_card` 由「锚点应取代 image3」改为「**占第 4 席（image4）**，挤占前 3 席会牺牲角色/场景参考位」、look 卡无锚点提示的槽位数。**skill（用户新增拍板：新增不替换）**：新建 `skills-local/krea2-edit-writing/SKILL.md`（内容沿用指令式四段式 / 分步链式 / 文字编辑引号锁定等核心规范 —— 这些写法对 Krea2 Edit 依然成立，技术路线改 Krea2 Edit 并补 steps/cfg、多参考分工扩到 4 张并给席位建议：1-2 角色身份 / 3 场景打光 / 4 画风材质），**旧 `qwen-image-edit-writing` 一字未动**；运行时路由三处改指新 skill —— `z-image-prompt-writing` 的「传了参考图改用…」转介、`canvas-studio-creation` 总纲 SKILL.md 的图像 skill 分流、`references/prompt-writing.md` 分册；`skill-catalog.ts` 补条目（双向断言：skills/ 下漏补表直接红、catalog 幽灵条目直接红，故旧条目保留是合法态）；sync 脚本重建 `skills/`（+ krea2-edit-writing local bundle）。**测试**：`generate.test.mjs` 两条 CV-189 契约 —— ① 4 张映射 image1~image4（新用例）；② 5 张输入截前 4：`image4='d.png'` + `image5` 缺失 + **断言 `result.warnings` 点名被忽略的 `e.png`**（旧断言「image4=undefined」随契约翻正）。**文档**：canvas-studio-tools（5 处）/ api.md（1 处）/ canvas-studio-api-usage（3 处，含旧工作流名与 steps=4→9 勘误）。**踩坑（编号纪律第 3 次现形）**：本批最初按 src 注释 grep 最高号只见到 CV-187 就用了 CV-188，动手前查 STATUS.md 才发现 CV-188 当天已被「视频侧分辨率实测」占用 —— 印证编号规则「**写号前先 grep 整个 `docs/`（含 STATUS.md），而非只 grep `src/`**」，全部引用就地改 CV-189
- **涉及文件**：`src/generate.ts`（slice(0,4) + 文案 + 注释）/ `src/host-tools.ts`（4 处描述）/ `src/skill-catalog.ts`（+krea2 条目）/ `skills-local/krea2-edit-writing/SKILL.md`（新）/ `skills-local/z-image-prompt-writing/SKILL.md` / `skills-local/canvas-studio-creation/SKILL.md` + `references/prompt-writing.md` / `skills/`（sync 重建）/ `tests/generate.test.mjs`（2 条契约翻新）/ `docs/canvas-studio-tools.md` / `docs/api.md` / `docs/canvas-studio-api-usage.md` / `docs/STATUS.md`

#### CV-188 · 视频侧「声明的分辨率 ≠ 真实产物」修复：落盘改用 ffmpeg 实测像素（不猜）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。CV-187 遗留的残余缺陷 —— Drama 视频真实产物**恒 864×480**（`megapixels` 固定 0.4），而节点按档位落盘 `mediaWidth/mediaHeight`（默认档 1376×768）⇒ **详情面板给每个视频显示一个假数字**，且这个假数字会**静默**跟着错（客户端 `StudioFrame.handleMediaNatural` 只在 `mediaWidth === undefined` 时用自然尺寸回填 → **已写入的错值永不被纠正**）。CV-187 留的两条修法（① 后端认 1.0 ⇒ drama 按档发 megapixels；② 不认 ⇒ drama 声明恒取 `OUTPUT_SIZE['480p']`）**都是在猜后端会输出什么**，且都要等 P0-d gate —— 而 gate 因后端不可达一直悬着。**改走第三条：不猜，落盘时实测。**`ffmpeg -i` 的 stderr 里本来就有视频流分辨率（`parseFfmpegStreams` 早已在解析它，只是此前只给末帧抽取用），而 CV-140 起每次视频落盘**本来就会跑一次** `ffmpeg -i` 探时长 ⇒ **同一次调用多读一行，零额外开销**。实现：`ffmpeg-run.ts` 新增 `probeMediaInfo(path) → { duration, width?, height? }`，`probeMediaDuration` 降为它的薄封装（同一份实现，不另写一遍探测）；`generate.ts` 落盘段引入 `mediaSize`（实测成功取实测、失败回退声明值），节点 `mediaWidth/mediaHeight` **两处**与工具返回值 `width/height` 一起改口径。**结论：`drama.ts` 依旧不动**（P0-d 未证实），而「声明 ≠ 真实」已经修掉 —— 修在**落盘侧**，不在请求侧。**三个刻意选择**：① 探测失败**不新增 warning**（时长与分辨率出自同一次探测，失败时时长侧那条已经说了「探测不可用」，再加一条是把同一件事说两遍）；② **图片侧不引入探测**（P0-c 已证实逐字节按请求出图，探测属无收益有开销）；③ 节点框仍按**声明值**算比例（档位间比例差 <1% = 0.46%，低于客户端 5% 校正阈值）。**顺带改正两处工具描述**：`resultSchema` 的 `width`/`height` 从「宽度（像素）」改写为「视频为 ffmpeg 实测的真实产物像素，要判断实际出了多大以此为准」（此前 agent 无从知道那是真值还是声明值）；`warnings` 描述里残留的「占坑参数 model/**resolution**/generateAudio」一并更正（`resolution` 自 CV-187 起已非占坑）。**守卫（新增 I / J 两组）**：J 组验 `probeMediaInfo` 的双输出与「失败只回 `duration: 0` + 尺寸字段缺失 + 不抛」；I 组端到端 —— 桩产物是**真 864×480 mp4**、不传档位（默认 768p）⇒ 断言落盘 `mediaWidth/mediaHeight` **必须 = 864×480**，且 `notDeepEqual` **明确排除** `OUTPUT_SIZE['768p']`。**反向验证已执行**：注释掉实测采纳 ⇒ **I 组红（`not ok 10`）**，恢复后复绿。**踩坑（已写进 dev 文档）**：`findRealFfmpeg()` 若只调 `resolveFfmpegPath()` 会在本机返回 null 并**静默软跳过**（用例显示 `ok` 但耗时 **0.5ms**）—— 两种常见原因**都不代表本机没装 ffmpeg**（进程 PATH 被裁剪 / `ffmpeg-static` 只落了包壳、二进制未下载），故补一层常见安装位置探测；**判据：I/J 组耗时应约 90ms，< 5ms 即跳过（空绿）**。另已确认**生产侧可用**：登录 shell 的 PATH 含 `/opt/homebrew/bin`、`start-canvas-studio.sh` 继承之 → Electron 子进程能解析到 ffmpeg ⇒ **不**在 `src/` 加路径兜底（那会掩盖「PATH 没配好」这件事）。验证链全绿：**679/679 fail 0**（+2），预览台 25 组全过
- **涉及文件**：`src/ffmpeg-run.ts`（+`probeMediaInfo` / `MediaInfo`，`probeMediaDuration` 改薄封装）/ `src/generate.ts`（`mediaSize` 三处口径 + import）/ `src/host-tools.ts`（`width`/`height`/`warnings` 描述）/ `tests/resolution-tier.test.mjs`（+I/J 两组 + `findRealFfmpeg` 兜底）/ `docs/archive/plans/resolution-tier-dev.md`（§3.3.1）/ `docs/STATUS.md`

#### CV-187 · 分辨率三档分级（480p / 768p / 2k）：删隐式升档 + 图片侧首次获得档位 + 默认改 768p
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。起点是用户提供的参考稿 `docs/archive/resolution-tier-guide.md`，要求「整理成需求文档 + 开发计划」。**核对参考稿：7 处行号全准，但有 3 处会真出事** —— ① **会崩**：`resolution` 随 `generationPromptOf` 原样落进画布节点（只摘 `retryOf`），所以**真实历史节点里存着 `720p`**；按参考稿删掉该键后老节点重试会查表得 `undefined` → 取值处 TypeError → **重试直接崩**。修法与画幅侧既有先例同构（`drama.ts` 的 `dramaAspect()` 处理历史 `1:1`）：新增 `normalizeResolution()` 就地归一（`720p→768p`、`1080p→2k`，与旧升档行为**等义**故不回 warning；认不出的返回 `undefined` 不传）。② **参考稿把两件事写成一件**：视频侧是「枚举收窄 + 删升档 hack」，图片侧是「一个全新维度」—— 后端契约本就不同（`api-usage.md`：图像类收 width/height 像素，fl2va/ref2va 收 aspect + megapixels，「两种风格不要混传」）。③ **漏了 2 个必红测试**（`generate.test.mjs` 的 `mediaWidth=1280`、`video-provider-fal.test.mjs` 的升档断言）+ 命令勘误（参考稿的 `yarn test` 不存在，实际是 `test:smoke`）。**取值结案**：三档 = **H3 官方推荐分辨率表的 0.4 / 1.0 / 2.0 三行**（用户补充该表后，从「反推占位值」变为**有出处**）：864×480 / **1376×768** / 1920×1088，宽高**均为 32 的倍数**，9:16 反宽高、1:1 三档共用 1024×1024。**P0 真机实测（新增 `scripts/probe-resolution-tiers.mjs`，产物 `docs/api-probe/resolution-tier-1789462074585/`，真实像素一律 ffprobe 量出）**：**① 图片端点逐字节按请求出图** —— 五个合规尺寸全部一致（1280×720 / 864×480 / 1376×768 / 1920×1088 / 768×1376）⇒「声明 = 真实」在图片侧成立；**② 错尺寸不报错、只静默取整** —— 请求 `1400×780` 实得 `1400×776`：后端按 **8** 对齐（不是 32），即「尺寸错了不会失败，只会悄悄给你另一个尺寸」（三档全 32 倍数，两道都满足，守卫取更严的 32）；**③ 480p 提速是真的** —— 5.3 s vs 14.5 s vs 32.7 s（约 1 : 2.7 : 6.2）；**④ `megapixels=0.4` 实测 864×480、耗时 130.8 s**，与 H3 表第一行逐字吻合。**⑤ P0-d 未证实（本轮唯一的坑）**：`megapixels=1`/`2` 双双 `fetch failed`（无 HTTP 状态 = 连接级失败），随后的对照复测（`0.4 → 1 → 0.4`，含对照位）在第一个 0.4 上就没返回、进程退出，再测 `health` 得 `HTTP 000` —— **后端整体不可达** ⇒ 无法区分「后端拒收 1.0/2.0」与「后端在长任务压力下自行崩溃」。**故 `drama.ts` 本轮不动**（`MEGAPIXELS` 保持 0.4）：在证实之前发未经验证的请求体，若真是前者就是每次生成都打挂后端。**残余缺陷（已单列，未修）**：Drama 视频真实产物恒 864×480，而节点按档位落盘 `mediaWidth/mediaHeight` ⇒「声明 ≠ 真实」在 **Drama 视频**上依然存在（图片侧已解决）。修它有两条路（后端认 1.0 ⇒ drama 按档发 megapixels；不认 ⇒ drama 侧声明恒取 `OUTPUT_SIZE['480p']`），**两条都先要实测**。**顺带修掉一处既有缺口**：`COMPOSED_FALLBACK` 从硬编码 `1280×720` 改为与默认档同源（`OUTPUT_SIZE[DEFAULT_RESOLUTION]`）。**设置层**：新增「默认分辨率」下拉；原有「视频质量（待接入）」改名**「导出质量（待接入）」**并加 hint 撇清（那是成片码率，**不复用**同一字段 —— 一个字段两个语义，导出管线接入时必然要拆回来）。**验证**：整链全绿（sync → tsdown → tsc Host emit → tsc client dts → verify:loader），**677/677 fail 0**，预览台 **25 组全过**；**G 组反向验证两条都能红**（`LEGACY_RESOLUTION` 置空 → B 组红；`OUTPUT_SIZE['2k']` 改 1920×1080 → H 组红），恢复后复绿。**为什么 H 组（表-码对齐守卫）必备**：`OUTPUT_SIZE` 是「声明 = 真实」的唯一落点，把它改成 1920×1080（看起来更「标准」）之后**全仓其余断言照样全绿**，只有画布多看几 px + 详情面板数字变假 —— 这类静默失败只有断言拦得住，且期望值硬编码自 H3 表、不引用实现
- **涉及文件**：`src/config.ts`（`OUTPUT_SIZE` / `DEFAULT_RESOLUTION` / `isVideoResolution` / `sizeForAspectRatio` 加档位参数）/ `src/providers/types.ts`（枚举收窄 4→3）/ `src/providers/fal.ts`（三档直通 + `LEGACY_RESOLUTION` + `normalizeResolution()`，删升档 hack）/ `src/generate.ts`（`resolutionOf()` 档位决策：工具参数 > 全局设置 > 默认；档位驱动像素）/ `src/host-tools.ts`（两处视频 enum/描述提成共用常量 + `image_generate` 新增 `resolution` + `COMPOSED_FALLBACK` 同源）/ `src/host-config.ts` / `src/index.ts` / `src/client/SettingsModal.tsx` / `tests/resolution-tier.test.mjs`（新，A~H 组）/ `tests/generate.test.mjs` / `tests/video-provider-fal.test.mjs` / `scripts/probe-resolution-tiers.mjs`（新）/ `docs/archive/plans/resolution-tier.md` / `docs/archive/plans/resolution-tier-dev.md` / `docs/api.md` / `docs/canvas-studio-api-usage.md` / `docs/canvas-studio-tools.md` / `docs/plans/video-provider-abstraction.md`（§5.3 勘误 + Q2 推翻）/ `skills-local/canvas-studio-creation/references/toolchain.md` / `skills-local/z-image-prompt-writing/SKILL.md` / `plan.md` / `docs/STATUS.md`

#### CV-186 · 血缘压暗恢复：判据重做（距离三档）+ 生命周期改绑手势
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。用户要求把 2026-09-13 退场的「拖动时压暗血缘较远的节点」加回来。**退场真因复盘（CV-162 立 / CV-170 修 / CV-171 退）**：**① 判据在真实数据上几乎恒为真** —— 旧 `active = lit.size > selected.size`，实测 18 节点的「凌晨三点的门外人」选中任意节点都会压暗 **9~16 个**（连零血缘的「创意」也压暗 11 个：6 个下游被点亮 ⇒ `7 > 1` 成立）；**② 生命周期绑错了对象** —— 压暗挂在**选区**上，而选区全仓十几处写入点（生成完成 / 附件旁路 / 轨道点击 / 切项目…），漏一处就永远恢复不了，这才是「松手不恢复」的机制性原因；**③ 尺度** —— 原口径「1 跳亮 / 其余压暗」平均压暗 **68%**、53 个拖动目标里 **39 个 >70%**（最差 91%）→ 用户读到「一点就整屏变灰」。**恢复方案（用户四问全按推荐拍板）**：**仅拖动时生效**（手势态 `spotDragIds`，写入点在 `onPointerMove` 的**首次真实位移** → 单击/按住不闪灰；出口只有 `pointerup`/`pointercancel`/`pointerleave` 三条）；**距离三档 A1**（以被拖簇为起点双向 BFS：1 跳亮 / 2 跳 `.csNodeNear` `--cs-dim-near` **0.75** / ≥3 跳与无关 `.csNodeDimmed` `--cs-dim` **0.42**）；**两道安全阀**（① 被拖簇之外无 1 跳邻居 → 整体不启用；② 中间档覆盖 >70% → 整体退亮档）；**托盘与成员同档**（托盘自身无血缘，按自己距离判档会把装着来源图的托盘压暗 → 取簇内最亮档；不加这条时真画布上「托盘与成员落进不同档」出现 **22 次**）。**三口径实测对照**：A0 平均 68% / 最差 91% / 39 个 >70% → **A1 28% / 65% / 0 个** → A2（只压无关）12% / 20% / 0 个
- **涉及文件**：`src/canvas-lineage.ts`（`canvasSpotlight` 重写：`hopDistances` 双向 BFS + `containmentCluster` + 两道阀）/ `src/brand.ts`（`--cs-dim-near` 0.75）/ `src/client/styles.ts`（`.csNodeNear` + `.csNodeDimmed`）/ `src/client/canvas/CanvasNode.tsx`（`dimmed` → `tier`）/ `src/client/canvas/CanvasSurface.tsx`（`spotDragIds` 手势态 + `tierOf` 投影）/ `tests/canvas-lineage.test.mjs`（重写 13 用例）/ `tests/visual-tokens.test.mjs`（反向守卫翻正）/ `scripts/preview-spotlight.mjs`（新，含独立 ORACLE）/ `scripts/verify-previews.mjs`（+1 组）/ `scripts/probe/drive.mjs`（断言 6c 更正 + 新增按下不压暗）/ `docs/STATUS.md`

#### CV-185 · 「整理布局」按视口整形（列宽按列自适应 + 行数上限开子列）+ 适配视野的可读下限
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。用户问「整理布局点下去怎么工作、有没有优化空间」—— 量出来的问题是**两张真画布上它基本失效**。**① 排布形状与画布形状毫无关系**：原来「一个深度一条列、列内不限行」，而真实画布 `测试音乐` 的 23 个单元**全在 depth 0**（21 张分镜卡 + 2 条 BGM）→ 排出 **768×6452 的细长条**，占用率 35%，适配比例撞到缩放下限 **0.1**（`canvas.json` 存的就是 0.1 —— 打开项目是一片看不清的缩略图）。**修法两处**：**列宽按列自适应**（改前取全局最大单元宽 —— 一张 996 宽的托盘把**所有**列一起撑开：`验收新建项目` 的盒子因此多 1248px 宽，适配 0.322 → 0.363）；**列有行数上限、超了往右开同深度相邻子列** —— 上限 R 由**搜索**挑（目标函数 = 预测适配比例最大，即让排完的盒子贴近视口形状），下界 `ARRANGE_MIN_ROWS = 3`（放开到 1 会把 3 个同层节点摊成一排、列的意义消失，且实测不改善比例）。子列只在同深度内开、且相邻有序 → **「越深越靠右」仍严格成立**（预览台在屏幕上复核过）。**② 适配不再「为了全塞进去一路缩到看不清」**：新增 `FIT_MIN_SCALE = 0.3`（低于它 260px 的卡只剩不到 78px，卡面分不出是图还是文字），缩到下限就停 + **必须出声**（提示「内容较多…视野外还有节点」，同签名只报一次；打开项目时的自动适配不打扰）—— 不说这句，用户会把「只看到一半」读成「节点丢了」。适配数学同步**收口成纯函数 `computeFitView`**（原来写在 `CanvasSurface` 的 JSX 里：既没法单测、整理布局也没法引用），`viewportSize()` 由画布交给排布。**实测（三张真画布，视口 1160×700）**：适配比例 **0.100→0.433** / **0.322→0.415** / 0.184→0.263；包围盒占用 **35→60% / 29→52% / 31→53%**；无关节点重叠 0
- **涉及文件**：`src/canvas-view.ts`（列宽/行数搜索 + `computeFitView` + `FIT_MIN_SCALE`/`FIT_PADDING`/`CanvasViewport`）/ `src/client/canvas/CanvasSurface.tsx`（适配改调纯函数、返回 `FitResult`、新增 `viewportSize()`、`onFitClamped` 回调）/ `src/client/project-store.ts`（`autoArrange(projectId, viewport?)`）/ `src/client/StudioFrame.tsx`（传视口 + 被下限挡住时提示 + 打开项目时不打扰）/ `tests/canvas-arrange.test.mjs`（新 9 用例）/ `scripts/preview-arrange.mjs`（新，预览台）/ `scripts/verify-previews.mjs`（+1 组）/ `docs/STATUS.md`

#### CV-184 · 新节点落点收口（单一实现 + 无血缘冲突检测）+ 生成后把新节点带进视野
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。用户问「新生成的节点放到画布上的逻辑是什么？『整理布局』点下去怎么工作的？有没有优化空间」—— 讲解时当场量出两个问题。**① 落点规则散成 4 份**：`generate.ts`（唯一带冲突避让）、`compose.ts`（`const index = existing.length` 盲排）、`client/index.ts`（占位节点）、`client/project-store.ts`（`LAYOUT` 常量，5 处消费）各自维护 origin 40 / step 300×240 / 4 列 / 血缘右侧 60px；**无血缘分支一律「盲取 index」** → 第 20 张图固定落在 `(40 + 19%4×300, 40 + ⌊19/4⌋×240)`，而那一格早被占了 → 用户看到的「成片压在别人身上 / 一堆图叠成一摞」（`generate.ts` 当年单独打了避让补丁，另外三处漏了）。**修法**：新建 `src/canvas-placement.ts` 作为**唯一权威** —— `PLACEMENT_GRID` / `PLACEMENT_GAP` / `PLACEMENT_STEPS` / `PLACEMENT_SCAN` + `boxesOverlap`（**半开区间**，正好相邻不算撞）+ `deriveNodePlacement`（两分支**共用同一份 `clashes`**；无血缘改为**从 `nodes.length` 起扫描第一个不重叠格**，上限 256 格）+ `placeSequence`（批量落位推进占用，帧序列不再自己算步长）；四处调用点全部改 import、`LAYOUT` 删除、`tsconfig.client.json` include 补新模块（client 引根级模块的既有要求）。**② 生成完看不见生成物**（用户原话「生成完之后不知道去哪儿了」）：`src/canvas-view.ts` 新增纯函数 `revealOffsetOf(box, view, viewport, padding=48)` —— **只返回 dx/dy、永不改 scale**；框比视口还大且已相交则**不动**（否则会把用户的缩放顶掉），完全在视口外才居中；`CanvasSurface.revealNodes(ids)` 经 `onViewChangeRef` 同 scale 平移并挂进 `CanvasSurfaceHandle`，**手势进行中（`gesture.current.mode !== 'none'`）直接返回**（生成回包正好落在用户拖动时不能把视口拽走）；`StudioFrame` 的 `seenNodeIdsRef` 做**集合记忆**，只对「首次出现 + 非 pending + 非 brief」的节点触发（撤销/重做老节点不抢视口，占位节点不算生成完成）。**搁置项（用真实 28 节点链条量出来的，不是拍脑袋）**：「镜次×阶段矩阵」C1 让 fit-scale **0.201 → 0.179 反而更差**，且 `StudioCanvasNode` **没有 `shotIndex` 字段**（要改数据契约、动 wire）→ 用户拍板**先搁置**；「格子列内自适应」B1 单独做 **0.201 → 0.201 毫无改善**（瓶颈在高度不在宽度），只有 B2（按包围盒贴近视口）有效 → 与 B3（不再无条件缩放）一起排第二批
- **涉及文件**：`src/canvas-placement.ts`（新）/ `src/generate.ts` / `src/compose.ts` / `src/host-tools.ts` / `src/video-frames.ts` / `src/client/index.ts` / `src/client/project-store.ts` / `src/canvas-view.ts` / `src/client/canvas/CanvasSurface.tsx` / `src/client/StudioFrame.tsx` / `tsconfig.client.json` / `tests/canvas-placement.test.mjs`（新 9 用例）/ `docs/STATUS.md`

#### CV-183 · 托盘拖动时里面的图片「消失」（松手又回来）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：。用户报「拖动画布上的托盘进行拖动的时候，上面的图片会消失，松开的时候图片又会显示出来」。**先核事实**：这不是拖动逻辑丢数据（`moveNode` 的 `parentId` 跟随规则在，成员坐标一直跟着走），也不是透明蒙层 —— 是**层叠**。**成因三段**：① `.csNodePrimary.csNodeSelected { z-index: 3 }`（CV-089）把「被拖动的卡」置顶，免得被别的选中卡的外光晕压住 —— 这条本身没错；② 托盘是**容器**，成员是画布层的兄弟节点，常态靠 `compareNodes` 把托盘排在 zIndex 最低一位（`groupSelected` 给 `min(成员 zIndex) - 1`）画在下面；③ 托盘卡身是**不透明**的 `--cs-node` → 按住托盘时 `setPrimaryDragId(group.id)` 让它 z-index 从 `auto` 跳 **3**，整张成员图被自己的容器当场盖住（渲染台实测：成员图中心的 `elementFromPoint` 由「成员」变「托盘」，卡身 `rgb(30, 34, 48)` alpha = 1）。**修法**：托盘豁免 z-index、保留描边 —— 新增外层标记类 `csNodeTray` + `.csNodeTray.csNodePrimary.csNodeSelected { z-index: auto }`。⚠️ **别名陷阱**：内层那个布局 div 叫 `csNodeGroup`，CSS 选的是外层，两者名字接近但挂在不同元素上（守卫按行断言，防「标记类挂到内层 = 规则静默变死代码」）。**取证手法（本批最值得留存的部分）**：静态守卫只能锁「规则在不在、类挂没挂」，锁不住**层叠结果**（DOM 顺序反了、被更高特异度压过、卡身改成半透明，源码里全都「看着对」）→ 新建 `scripts/preview-tray.mjs`，把 `elementFromPoint` 那一问（成员图上这一点最上面是谁）做成 13 条断言、明暗双轨，并**故意留一组未修复对照**（场景 B：有 `csNodePrimary`、无 `csNodeTray`）——**它必须红**，否则说明台子没有分辨力
- **涉及文件**：`src/client/styles.ts`（+豁免规则）/ `src/client/canvas/CanvasNode.tsx`（+`csNodeTray`）/ `src/client/canvas/CanvasSurface.tsx`（注释）/ `tests/group-tray.test.mjs`（+CV-183 守卫）/ `scripts/preview-tray.mjs`（新）/ `scripts/verify-previews.mjs`（+1 组）/ `docs/STATUS.md`

#### CV-182 · 新建项目对话框精修 + 顺带查出的播放弹窗标题栏回归 + 首屏「跟正式画布和谐」（DD-10，三处一起）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：。用户拿着两张截图提两条（「新建页面优化一下」「第一个对话也重新设计一下，整体高大上、跟正式画布和谐一些」），**落地时查出旁边躺着一处更严重的问题**。**① 回归（本批真正的技术内容）**：`.csModalHeader` / `.csModalClose` 在提交 `df8ad3b2b5`（「设置页扩展」）里被当成 legacy 类名写成 `display: none` —— 而它们不是 legacy：三个播放弹窗（VideoPlayerModal / AudioPlayerModal / ImagePreviewModal）的标题与关闭键全挂在上面，于是**用户看片时不知道在看哪条、也关不掉（只能点遮罩）**；VideoPlayerModal 的 `max-height: calc(100vh - 140px)` 注释还明写「扣除标题栏(49)」—— 那 49px 一直预留、从来没画出来。CV-092 的新建对话框当时「不想要标题栏」的做法是**关掉一个全局类再共用它**，于是连带关掉了别人（只有一处消费方时看不出问题，第二处出现就已经错了）。**修法**：恢复两个类（可见 + 28px 方形关闭键），新建对话框改用独立一组 `.csCreateHead` / `.csCreateClose`（视觉同源、类名独立），并加**双向守卫**（① 那两个类不许再被关掉且有消费方；② 新建对话框不许再回挂共享类 —— 只守一边都拦不住「再关一次全局」）。**② 对话框精修**：加标题栏（accent 立柱 + 标题 + 副行「三项都可以留空 —— AI 会在对话里跟你确认」+ ×）—— 「三项都能留空」此前**没有任何地方告诉过用户**，三个字段看着都像必填；分组下拉的 emoji + 原生箭头换成内联 SVG + 自绘箭头收进同一个字段盒（原生箭头各平台不同，macOS 那个蓝箭头尤其抢戏）；画幅 / 目标时长两个**封闭小集合**（4 枚 / 5 枚）由原生 select 改 **chip 组**（一眼看全、一点即选，此前要求「展开 → 瞄一眼 → 点下来」），选中态读 `aria-pressed` 而不是另挂类名（语义照进 DOM，不会出现「类挂了但属性没同步」）；字段间距 14→18px。**③ 首屏**：题目里的「不和谐」**不是**宿主那张 hero —— 「✦ 探索未至之境」+「预览版」徽标全在 `deepseek-harness` 的 CSS Modules 里，插件改不了；不和谐的是**我们自己那张对话卡**：`.csLobbyHero` 早已铺了点阵 + accent 光晕，而同一屏的 `.csChat` 还是宿主 `bg-layer-1` + 1px 描边的**白盒子**，两张材质不同的面并排读起来像两个产品。改成同一份画布配方（`--cs-canvas-bg-l1` + 顶部光晕 + 120/24 双层点阵 + `--cs-line` 描边 + `--cs-shadow-2`），与 `.csLobbyHero` / `.csCanvasSurface` 逐参数同源。**④ 中栏「开拍前条」（本批唯一新增内容）**：lobby-pending 时中栏第一行本来什么都不渲染，用户看不到这个项目锁了什么规格、走到六段哪一段；而 work 态同一位置是有东西的（工具栏 + 工作流条）→ 补一条同位置的带子（状态词「待开拍」胶囊 + 项目名 + 规格 + 阶段胶囊），与输入区读数带**同一个判定入口**（`deriveProjectContextView`）与**同一份拼装**（新抽 `specPartsOf` / `contextTitleOf`，两条带子共用 —— 各拼一份必然漂移）。**渲染台（新预览组 `preview-create.mjs`，明暗双轨 48/49 条断言）当场抓出三个静态检查看不见的问题**：① 字段盒比输入框**高 2px**（盒内控件 padding 写成 8px，而描边只出一次 → 三个字段盒边对不齐）；② 对话卡因 `margin: 0 0 12px` + `align-self: center` 在行内**溢出 6px**，把开拍前条的底边框压掉中间一段（此前第一行为空，看不出来 —— 是 DD-10 把这条旧账变成了可见缺陷）；③ 预览台自己写的「各 5 枚 chip」与真实代码（画幅 4 枚）不符。两条真问题已修（控件 padding 7px 对齐输入框；卡片改 `height: min(560px, calc(100% - 24px))` + `margin: 12px 0`，让 margin 盒恰好等于行高、居中无余数）。**验证**：`644/644 fail 0`（+10）、预览台 **19 组全过**（新增 1 组，明暗双轨）、**反向验证 11 探针各自能红**（含「把卡片退回白盒子」「接线退回 return null」「字段盒 padding 改回 8px」）
- **涉及文件**：`src/client/styles.ts` / `src/client/ProjectList.tsx` / `src/client/SlateBar.tsx`（新） / `src/client/StudioFrame.tsx` / `src/project-context.ts` / `src/brand-copy.ts` / `scripts/preview-create.mjs`（新） / `scripts/verify-previews.mjs` / `tests/visual-tokens.test.mjs`（+7 守卫） / `tests/project-context.test.mjs`（+3 用例） / `docs/STATUS.md`

#### CV-181 · 视觉升维收口 · E 区三解（删死样式 / 悬空分组回落 / 孤儿会话撤修）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（① 整屏欢迎卡 8 类 + 3 条子规则从无 JSX 消费方 → 删除；`.csWelcomeSample` 独立版被 `.csLobbyActions` 版字节级完全覆盖，一并删除。连带：`--cs-accent-deep` / `--cs-fs-2xl` / `--cs-shadow-3` / `--cs-space-7` 的唯一消费方就是这张死卡 → DD-06「顺带接线空转的 deep」实际未生效；四者均为成套尺度成员，登记进空转基线并注明批次，不硬删 brand.ts。② 左栏分桶收口到纯函数 `resolveVisibleSections`，悬空 `groupId` 回落未分组（旧实现两个桶都不收 → 卡片静默消失）。③ 孤儿会话**取证后不修**：`workspace.json` 条目 0、`latestResumableSession` 按 workspace 过滤 → 不可能恢复；残留属宿主侧会话列表，插件无 delete 权限。验证 633/633 fail 0（+8）+ 预览 17 组 + 反向验证 5 探针能红）
- **涉及文件**：`src/project-sections.ts`（新） / `tests/project-sections.test.mjs`（新 7 用例） / `src/client/ProjectList.tsx` / `src/client/styles.ts`（净删 ~2.5KB 死样式） / `tests/visual-tokens.test.mjs`（+2 守卫 + 空转基线首 4 项） / `docs/STATUS.md` / `docs/visual-direction-ui-closeout.md`

#### CV-180 · C3「真波形」其实一直是降级条：Host 侧 PCM 字节上限把可解码时长锁死在 12.8 秒
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（桌面验收 C 区「BGM 轨是真波形（不是伪随机）：两首不同曲子长得不一样」一条报「不确定，感觉没实现」）。**根因可复算**：旧实现把整段 PCM 收进 Buffer 并设 `MAX_PCM_BYTES = 200KB` 上限，而 8kHz s16le 单声道 = 16KB/秒 → **只能解码 12.8 秒**；BGM 基本都超过这个长度 → ffmpeg 被强杀 → 路由返 400 → 客户端 `use-waveform.ts` **静默**退回确定性降级公式，真包络一次都没上过屏幕（不是「没实现」，是「实现了但永远走不到」）。**修复**：改为**流式取峰切片** —— 解码过程中每 250 样本（31.25ms）取一个真峰，内存只与时长有关（每秒 32 个数）、与字节数无关，上限抬到约 35 分钟；短音频也不退化成平线（32 片/秒 远细于最终 96 桶）。**反向验证**：把上限压回 12.8 秒等价（409 片），新增的 20 秒用例当场红，错误正是「音频过长，超出波形解码上限」；同批新增形态守卫钉住「不得再设 PCM 字节上限 / 不得整段缓存 PCM」。验证链全绿：sync / tsdown / tsc Host emit / tsc client dts / verify:loader ✓，**625/625 fail 0**（+2），预览台 17 组全过
- **涉及文件**：`src/waveform-host.ts`（流式切片取峰，撤 `MAX_PCM_BYTES`） / `tests/waveform.test.mjs`（+2 用例） / `docs/STATUS.md`

#### CV-173 · 视觉升维 DD-08 左侧栏（「工具面板 → 制作现场」第五批）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「视觉升维右栏」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：方向见 [visual-direction-plan.md](./visual-direction-plan.md) §3 DD-08、工程清单见 [visual-direction-execution-plan.md](./visual-direction-execution-plan.md) §3 DD-08（子批 R0~R8 + 拍板记录）。**这是 DD 系列的盲区，不是「没做好」** —— 收口清单划的验收分区 A 空间 / B 节点 / C 时间轴 / D 工作流 / E 首屏**一个都没覆盖左栏**，所以左栏整块还停在宿主令牌 + 裸值阶段。**改前实测**（左栏区段 `styles.ts:576-1240`）：`--cs-*` 仅 **4 个**、`--dsw-alias-*` **72 处**、`--cs-space-*`/`--cs-radius-*` **0 次**（brand.ts 里明明有 7 档间距 + 4 档圆角）、裸 `font-size` **7 档**（10/11/12/13/14/15/16）。**三处结构性问题**：① **层级倒挂** —— 分组名 13px/600 比项目名 13px/500 更响；② **行内原生 `<select>`**（`.csProjectMove`）在暗色壳上渲染成常驻亮底浮块 —— **截图里那个灰盒子就是它**，整栏最丑的一处；③ **三枚全宽虚线按钮**同样响，栏内最响的元素承载最次要动作，还混了一个 dev 自测入口。**改动**：① **R1 令牌收口 + 层级反转**（字号 7 档→3 档走 `--cs-fs-*`、间距走 `--cs-space-*`、圆角走 `--cs-radius-*`，组头降到 11px 次级色、项目名回主级；hover 底改 `--cs-shell-2`、线改 `--cs-line`；**删两条死规则** `.csProjectSettings` / `.csProjectFormInline`，全仓零消费者）；② **R2 菜单取代 select**（`⋯` 按钮 + 菜单，**复用画布既有 `.csContextMenu` / `.csMenuAction` 家族**，不新造第三套；关闭语义沿用 CV-167 的 `pointerdown` 结论；新增 `src/client/ProjectRowMenu.tsx`）；③ **R3 项目行 → 项目卡**（34px 首字母封面 + 名称 + 副行三段：**阶段词** 与六段轨道同源 / **产出规格** `16:9 · 30s` / **相对时间**；三样**全部来自已在 wire 上的字段** `workflow.state` + `plan.*` + `updatedAt` → **零契约改动、零数据迁移**；配套新纯函数 `src/relative-time.ts` / `src/project-cover.ts` / `src/project-row.ts`）；④ **R4 分组头**（`▸/▾` 文字符 → SVG 箭头 + 旋转过渡，计数独立成列右对齐，不再挤成 `名称 (8)`）；⑤ **R5 动作区收口**（三枚虚线按钮 → 一枚实底主按钮 + 一枚透明底图标按钮；dev 自测入口**默认隐藏**）；⑥ **R6 用户卡**（名称 13/500 + 真实副行 11px）；⑦ **R8 可收起左栏**（280px ⇄ **56px 缩略条**：品牌标 + 项目色块 chips + 用户头像；`data-rail="strip"` 驱动栅格，**`min-width` 同步下移到 696px** —— 否则收起反而多出横向滚动条，这条被渲染台当场抓出；新增 `src/client/RailStrip.tsx`）。**新增令牌**：`--cs-float`（浮层档，暗色比壳亮一档；**浅色与壳同为 `#FFFFFF` 是刻意的** —— 靠描边 + 投影区分）、`--cs-cover-1..6`（封面六档，**随预设变**，由品牌色现场 `color-mix` 混出、明暗自动跟随）。**零外部依赖**（动效全 CSS）、**未改任何 `--dsw-alias-*`**、**未动右侧对话区**、**未改栏宽基准 280px**（改它会重排已验收的 C/D 区）。**验证链全绿**：sync skills / tsdown / tsc Host emit / tsc client dts / verify:loader ✓，**550/550 fail 0**（+14：新建 `tests/project-row.test.mjs` 覆盖相对时间分档边界 / 代理对首字 / 色档由 id 派生 / **档位数量三处同源** / 阶段词与六段轨道同源）；另建**整栏渲染台** `scripts/preview-rail.mjs`（CSS 取自 `styles.ts` 真实产物 + 令牌取自 `lib/brand.js`，**280px 真实宽度 + 明暗双轨 + hover/选中/菜单展开/折叠四态**，32 条 computed-style 断言；`verify-previews.mjs` **15 组 15 通过 0 失败**）。**一处断言被自己纠正**：初版把「菜单底色 ≠ 壳色」写成不分主题的断言，浅色下当场假红 —— 复核判定**是断言过严**：浅色下 `--cs-shell` 与 `--cs-float` 同为 `#FFFFFF`（同一支白），浮层靠描边 + 投影区分，真正该守的是「**浮层必须能与壳区分**」，已改为分主题判定。**新立验收分区 F 左栏**（`visual-direction-ui-closeout.md` §6.1），**不受 A~E 放行约束**。**待用户桌面验收**（分区 F）：① 收起 / 展开各走一遍，**重点看窄窗**（收起后不应多出横向滚动条）；② 确认行内不再有原生下拉浮块；③ 副行三段，**未锁定规格的项目该段不显示且不留悬空 `·`**；④ 分组名应比项目名更弱（层级已反转）；⑤ 明暗各一遍（浅色下浮层与壳同白属预期）
- **涉及文件**：`src/brand.ts` / `src/client/styles.ts` / `src/client/{ProjectList,StudioFrame,UserCard}.tsx` / `src/client/{ProjectRowMenu,RailStrip}.tsx`（新）/ `src/{relative-time,project-cover,project-row,workflow-stage}.ts` / `tests/project-row.test.mjs`（新）/ `scripts/preview-rail.mjs`（新）/ `scripts/verify-previews.mjs` / `docs/{STATUS,visual-direction-plan,visual-direction-execution-plan,visual-direction-ui-closeout}.md`

#### CV-163 · 视觉升维 DD-04a 时间轴 + DD-05 叙事 + DD-06 首屏（「工具面板 → 制作现场」第四批，三批合并立项）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B7，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：① `.csTimelineStrip` 等宽 chip → **真时间轴**（`CanvasTimeline.tsx` 重写 + 新纯函数 `src/timeline-layout.ts`）：自适应秒刻度标尺 / 三轨（视频轨片段宽度 = 真实 duration 比例、BGM 轨点选即选定、参考·产物轨收容图片素材 + 成片 + 失效版本）/ 可拖播放头（擦洗松手联动画布选中、`clipIdAt` 左闭右开命中、teal isHot）；**播放头 8px 参考系偏移在渲染台断言中当场抓出并修掉**；② 审批条场记板形态（gold 拍板条 + 顶缘斜纹）+ 五阶段行进指示（`workflowStageIndex`，行进语义不可点击）+ Toast 接 `--cs-duration-fast`/`--cs-ease`；③ 首屏 38 处令牌化；守卫 +6（timeline 5 + 场记板 1），空转棘轮 25 → 1
- **涉及文件**：~~`src/timeline-layout.ts`（新）/ `CanvasTimeline.tsx` / `StudioFrame.tsx` / `styles.ts` / `brand.ts`（无改动）/ `tests/timeline.test.mjs` / `tests/visual-tokens.test.mjs`~~ ✅ 2026-09-12 渲染台双主题全绿；`484/484` fail 0；**待桌面验收**
- **落地/验收**：`src/timeline-layout.ts`（新）/ `src/client/canvas/CanvasTimeline.tsx` / `src/client/StudioFrame.tsx` / `src/client/styles.ts` / `tests/timeline.test.mjs` / `tests/visual-tokens.test.mjs` / docs

#### CV-160 · 时间轴把「成片」当成片段：预计时长重复计入 + 成片递归叠加
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B6，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：（桌面验收时用户发现：「时间计算有问题 —— 生成视频后有一些视频已经废弃了」）。**根因是口径分叉，不是公式错**：片段判定全仓有两份 —— Host 权威 `defaultComposeClips`（CR-001 起）是 `kind==='video' && toolName !== 'compose' && isActiveShot`，而 CV-006/007 新增的 `compose-selection.isComposableClip` 只写了 `kind==='video' && !retired && !supersededBy`，**漏了「非成片」一条**。成片节点是 `kind='video'` + `toolName='compose'`（`project-store.ts:931` / `compose.ts:605`），于是在时间轴上被算成「一个视频片段」：① 用户实测「视频片段 4 / 预计成片 30.99s」，其中 15.48s 就是**上一版成片**（三个 5.17s 片段拼出来的），真实成片长度 15.51s —— **估算正好翻倍**，并连带触发 BGM 误报「17.04s 短 13.95s，合成会被拒绝」；② 点「合成导出成片」会把上一版成片作为 clipId 再拼一次（**递归叠加**，正是 CR-001 早已在 Host 侧杜绝的行为，UI 侧却漏了）。**修法：把片段判定收敛成唯一权威谓词，两处共用**——`shot-versions.ts` 新增 `isComposeProduct`（成片产物）与 `isShotClip`（逐镜片段：视频素材 + 存活版本 + 非成片），`defaultComposeClips` 与 `compose-selection.isComposableClip` 双双改为委托它（**任何新消费方必须复用，不得再内联 `kind === 'video'` 判片段**）。UI：成片 chip 保留可见（回看/下载）但**不给勾选区**、加「成片」角标、工具栏出提示「成片 N 个不计入」，预计时长的 tooltip 写明「与 /compose 实际提交的 clipIds 完全一致」。验证 **462/462**（+4：成片不计入 clipIds/est（15.51 而非 30.99）/ `video_composite` 仍是合法片段 / `isComposedFilm` 边界 / **口径一致性护栏**——同一节点表下 `isComposableClip` 集合必须等于 `defaultComposeClips` 集合，专防再次分叉）
- **涉及文件**：src/shot-versions.ts / src/compose-selection.ts / src/host-tools.ts / src/client/canvas/{CanvasTimeline.tsx,styles.ts} / tsconfig.client.json / tests/compose-selection.test.mjs

#### CV-152 · 风格质检基准（Look Phase 4 / L4，编号沿用 [look-asset-plan.md](./look-asset-plan.md) 附录 A 预留）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「Look批早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：一致性从此有**风格**基准可判（此前只有角色基准）。① `defaultQcExpect` 从 host-tools 移入 `quality-check.ts` 并**按角色分组**——角色/场景卡「逐项一致」、Look 卡（`role='style'`）「整体调性（允许轻微波动、不允许调性反转）」：混在一起 VLM 会拿逐项标准去卡风格，把轻微调色差异误判成 FAIL；② `buildQcPrompt` 检出 Look tokens（`parseLookTokens` ≥1 字段可解析）时追加 **4 个单帧可判的风格维度**（色彩与调色 / 光线方向与软硬 / 材质质感 / 镜头语汇），漂移项点名对应 token 行（如「光线」）；「节奏」是跨镜时间维度**单帧不可判，显式排除**（防 VLM 拿它凑 FAIL）；③ **不新增 `qc_look`**（工具数纪律，CV-147 刚收敛过；qc_shot 扩展即达目标）。`toolchain.md` qc_shot 行同步。测试 +2（`tests/quality-check.test.mjs`：分组判据与角色在前 / tokens 检出 + 无 tokens 时行为与旧版一致）
- **涉及文件**：src/quality-check.ts / src/host-tools.ts / skills-local + skills 双副本（look.md、toolchain.md）/ tests/quality-check.test.mjs / docs/canvas-studio-tools.md

#### CV-151 · 预设降级收口 + 预设自带 Look tokens（Look Phase 3 / L3，编号沿用 [look-asset-plan.md](./look-asset-plan.md) 附录 A 预留）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「Look批早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：预设降为「出口」在 Phase 0 已做（纯文档），本批收掉剩余两处。① **预设表新增第 4 列「Look tokens」**（11 条预设各一份 5 项 tokens，出口选中即用）+ 出口选中预设后的落卡规则：把该行 tokens 整理成 **5 行** → 向用户复述确认 → `look_card` 落卡（`Look · <预设名>`），该预设的风格 skill **照常加载** —— 预设与 ②-1 采集从此**同一条注入路径**，不产生第二套机制。② **GIF 网格判定抽出为根级纯函数 `src/style-grid.ts`**（client 单文件 bundle 测试够不着；按 `skill-catalog.ts` 先例引用根级模块，两要件：client tsconfig include + `.js` 后缀），进入规则由「**任一选项命中即入网格**」收紧为「**命中 ≥ 2 且未命中 ≤ 1**」—— 旧规则在 Look 采集类问题（②-2 样张确认）上会误触发：选项顺带提到一个预设名（宽松包含匹配）就入网格，而网格分支对未命中选项 `return null` **整个吞掉**，「我来说说」类按钮消失；现网格模式下未命中选项照常渲染为文字按钮（兜底项不丢）。③ `SKILL.md`「仅出口路径逐字使用预设名」Phase 0 已写死，**零改动**（体积闸余 57B）；3.4（Look 卡画布视觉标识）按「明确排除 over-engineering」不做。测试 **+5**（`tests/style-grid.test.mjs`：MAP ↔ 预设表首列**逐字对账**（CV-116 四处联动自动化两处）/ MAP 值 ∈ catalog 且不重 / 匹配精确·宽松·（推荐）·未命中 / 网格判定 6 例（含「样张确认 + 顺带提预设名」不误入）/ tokens 列 11 行 5 项齐全）
- **涉及文件**：src/style-grid.ts（新）/ src/client/question-capture.tsx / tsconfig.client.json / skills-local + skills 双副本（style-presets.md）/ tests/style-grid.test.mjs（新）/ docs/look-asset-plan.md

#### CV-159 · 样张重出不取代旧样张
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「Look批早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（验收 CV-157 时用户发现）：`image_generate` 没有「取代」入参，Agent 重出样张只能**追加新节点** → 旧样张留在画布且仍是**有效参考**（图片产物落盘即 `isReference:true`），两个后果：① 后端 `image2image` 只有 3 个参考位，废样张挤占候选（`list_references` 不筛失效，标了失效也照列）；② `findNodeByRef` 对同标题取**首个创建**节点，`@ref[标题]` 可能解析到废图；连带：右键「作废/恢复」被 `isShot` 门控只对视频开放，用户无法手动作废废样张。而「取代」机制（`replaces` → 旧节点标 `supersededBy`）CV-108 已实现，**只是没暴露给图片侧**。修法（全复用现成机制，4 处）：① `planSupersede` 泛化出 `kind` 参数（`'video'` 默认 / `'image'`）—— 图片侧只吃显式 `replaces`、**不做指纹判重**（参考图多版本是有意的，CV-108 注释即言明）；② `image_generate` 暴露 `replaces` 参数（节点 id）并接线到 `runGeneration`（落盘后二次写盘补 `supersededBy`，与视频同一条应用路径）；③ `list_references` 默认**滤掉失效参考** + 新增 `includeRetired`（失效项带 `status`，渲染标「已被新版取代 / 已作废」）；④ 右键「作废 / 恢复」对参考图片开放（图片文案「作废（不再作为参考）」）。skill 纪律：`look.md` §6 写死「**重出样张必传 `replaces`**（旧样张自动失效退出参考池）+ 锚点优先用节点 id」，`toolchain.md` 两行同步。验证 **440/440**（+2，`tests/shot-versions.test.mjs`：图片 replaces 命中 / 种类不匹配双向不误伤 / 不做指纹判重 / `image_generate` 暴露参数 + `list_references` 过滤与 status）
- **涉及文件**：src/{shot-versions,generate,host-tools}.ts / src/client/canvas/CanvasContextMenu.tsx / skills-local/canvas-studio-creation/references/{look,toolchain}.md / tests/shot-versions.test.mjs / docs/canvas-studio-tools.md

#### CV-158 · 2b 命名重载消歧
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「Look批早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（同一份 `SKILL.md` 里 `2b` 两义）：第 32 行「② Look 采集（2a 提取 → **2b 样张确认** → 2c 预设出口）」与第 71 行「**2b. 剧本创作 → 审批**」撞名 —— 后者是**审批门禁**（有实际后果），前者只是澄清子步，歧义代价不对称。修法取「改 Look 一侧」：三小步统一为 **`②-1 / ②-2 / ②-3`**（明确挂在「澄清提问顺序第 ② 项」下，与文档既有的 ①②③ 记法一致），`2b. 剧本创作` 与 `screenplay.md` 对它的引用**不动**（工作流序号体系保持原样）。涉及 3 文件 12 处：`SKILL.md` / `clarification.md` / `look.md`，另 `look-asset-plan.md` §7.3 同步并加编号注。`clarification.md` 补一条「编号范围（别混淆）」说明。**坑**：不能用裸 `2a` 批量替换 —— `txt2audio` 里也含 `2a`，故按完整子串精确替换 + 逐条断言命中数（替换后复核残留只剩 `2b. 剧本创作` / `screenplay.md` 引用 / `txt2audio` 三处，均为预期）。本次为纯文档改名**无新测试**，验证链仍 **438/438**
- **涉及文件**：skills-local/canvas-studio-creation/{SKILL.md,references/{clarification,look}.md} / docs/look-asset-plan.md

#### CV-157 · Look 卡资产化（Look Phase 2 / L2）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「Look批早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：让「风格」与「角色」平级：把澄清 ②-1 采集、②-2 确认的 **5 项 tokens 冻结成 `role=style` 资产卡**，逐镜逐字节注入。① 新增 **`look_card` 工具**（注册工具 **22 → 23**，用户已拍板同意）：`name`（`Look · ` 前缀**自动补** —— 注册表按名字整体覆盖，撞名会静默换掉角色卡）/ `lockedPrompt`（5 行 tokens）/ `referenceFilename?`（锚点）/ `negativePrompt?`；**不调任何后端生成**，样张由 `image_generate` 出、本工具只做登记。② `registerLookCard`（`generate.ts`）**复用既有样张节点作锚点** —— 与 `character_sheet` 的关键差异：那张四视图拼图是本工具**当场生成**的故新建节点，而样张在 ②-2 已落画布 → 不重下载、不新建；同名重调 = 复用原 id 整体覆盖 + 先摘旧锚点归属。③ **tokens 归一策略 =「能完全理解才改写」**：5 项齐全 → `formatLookTokens` 归一成**权威行序**（逐镜注入是逐字节复用，行序漂移会让卡与 prompt 对不上）；缺项 → **原样保留 + warning**，不改写看不懂的输入。④ 锚点解析 `resolveAnchorNodeId` 三种入参都认（`@ref[标题]` / 节点 id / 文件名或本地资产名），解析不到只出 warning **不阻断落卡**（主路径是文字注入）。⑤ output schema 独立声明 + **CV-146 同款编译期覆盖守卫**（`LookCardSchemaCoverage`）。⑥ skill 同步：`look.md` §9 改写为「落卡 + 注入纪律」（原「卡尚未提供 / 手工拼接」一节作废）+ 新增 §9.3 无卡回退、`consistency.md` 新增「Look 卡注入纪律」节、`SKILL.md` 工作流第 1 步补落卡时点、`toolchain.md` 工具表加行。验证 **438/438**（+11，`tests/look-card.test.mjs`，含「工具已注册 + skill 有文档」正向护栏防 CV-130「工具在但没人用」）
- **涉及文件**：src/{generate,host-tools,style-tokens}.ts / skills-local/canvas-studio-creation/{SKILL.md,references/{look,consistency,toolchain}.md} / tests/look-card.test.mjs / docs/{canvas-studio-tools,api,look-asset-plan}.md

#### CV-156 · H3 IR 模式判定「双轨」冲突
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B6，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：工具侧按**图片数量**判模式（`src/host-tools.ts`：1 图=I2VA / 2 图=FL2VA / ≥3 图=Ref2VA），而 `h3-prompt-writing` 按**素材角色**判（首帧/尾帧/首尾帧/通用参考）。实测：Agent 以「参考图定风格 + 首帧定构图」为语义（Ref2VA）给 `video_composite` 传 2 图，工具却解成**首尾帧 FL2VA** → 预检 10 ERROR 拦截；按 FL2VA 解还会把**风格参考图当成「尾帧」**（语义荒谬），而预检只看 IR 文本、看不到这层错位。另：预检文案只报「IR 格式 N 处 ERROR」，未点出真因 —— skill 自身硬约束是「FL2VA/I2VA/L2VA 与 Ref2VA **互斥**（锁首帧与参考风格**只能两步走**）」，即**正解是分两步调用**。修法：① 文案点出真因；② 工具描述写死「N 图 → 模式 + 第 N 张位次」；③ 彻底做法是模式**显式化**（**已补齐**，见下）。**已修复（2026-09-11，做 ①+②）**：`h3-ir-validate.ts` 新增 `detectIrTemplate`（只认模板形态）/ `modeByPictureCount`（数量→模式的唯一映射）/ `irModeMismatchHint`（错位时给可操作出路）/ `COUNT_MODE_HINT`（文案单一权威，工具描述**引用**而非抄写）——预检与校验 CLI 共用同一份，两处漂移。模板与模式不一致时，报错**先点真因**「模式选错，不是格式写错」，再给正解：语义是「风格参考 + 首帧」时**拆两步**（先用风格参考出关键帧 `image_generate` → 再把该关键帧**单图**走 I2VA），或补齐到 ≥3 张才走 Ref2VA。② 两个视频工具的 `filename` / `filenames` 描述写死**位次**（1 张 = 首帧 `<Picture 1>`；2 张 = 首帧 + 尾帧；≥3 张 = 第 N 张即 `<Picture N>`）。③ 同步 `h3-prompt-writing` §1 与 `toolchain.md`（新增「IR 预检的模式按图片数量判」节）。验证 **438/438**（+6）。**③ 已补齐（2026-09-11 第二批，+3 例）**：两个视频工具新增 `irMode` 显式模式声明参数（T2VA/I2VA/FL2VA/Ref2VA）—— `assertH3IrPrompt` 新增 `declaredMode`：声明与位次推断不一致时 **fail-fast** 报「模式声明不一致」（回显声明值 + 位次判成什么 + 端点由素材数量决定 + 两步走/补到 ≥3 张出路），不再放行去产生派生段名 ERROR；纯文本提示词忽略声明（`toolchain.md` 两行 + `h3-prompt-writing` §1 同步）
- **涉及文件**：src/h3-ir-validate.ts / src/host-tools.ts / scripts/validate-h3-ir.mjs / skills-local/h3-prompt-writing/SKILL.md / skills-local/canvas-studio-creation/references/toolchain.md / tests/h3-ir-precheck.test.mjs

#### CV-154 · 会话分析脚本值形态族漏报修复
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「Look批早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（`scripts/analyze-session.mjs`）：本会话「参数嫌疑分析」**本该第一时间报出 CV-155 的规律却没报**，两个叠加缺陷 —— ① 值形态族分析被写在 `if (withK.length < 2 \|\| withoutK.length < 2) continue` **之后**，而 `image2vl`/`qc_shot` 每次都带 `filename`（`withoutK` 为空）→ 该维度**整段没跑**；② 对照取**工具整体成功率**（`rate < baseRate - 0.3`），当嫌疑族本身是多数派时（`img-*` 13/19）会把 `baseRate` 一起拉低到 26% → `0 < -0.04` 恒假、**永不触发**。改为「值形态族分析独立于键存在性判据」+「对照优先取**同键其它形态族**，单一形态族时退回**不带该键**的样本」+ 删掉不再使用的 `baseRate`。修复后：09-11 报出 `image2vl \| filename=img-* \| 0%（13） \| 83%（6）`；09-10 回归 7 行 **⊇** 修复前 6 行（原检测一个未丢）
- **涉及文件**：scripts/analyze-session.mjs / docs/api-probe/{session-20260911,2026-09-11-filename-consumability.md}

#### CV-147 · 工具集收敛 26→22 + 生视频工具改显式 H3 端点描述
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B5，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：用户拍板删除 `inpaint` / `style_transfer` / `storyboard_generate` / `storyboard_split`（`deduction` 早已不存在），**连代码一起删**——4 个 `defineTool` 块 + `DISABLED_TOOLS`/`guardDisabledTool` 机制 + `generate.ts` 分支 + `DRAMA_ENDPOINTS` 端点常量；`storyboard_*` 一并移出 `GATED_TOOLS`（现仅 `video_generate`/`video_composite`）。`video_generate`/`video_composite` 的 description 显式标注 H3 端点：`image2videofl2va`（首帧/首尾帧）/ `image2videoref2va`（全能参考，带 `audioRefs` 必走）。注册给模型的工具 26→22（20 真实 + 2 占位）。**有意保留** `StudioCanvasOperationType` 的 `'style-transfer'`/`'storyboard-split'` 取值与客户端渲染映射（老项目既有节点仍可渲染/重试）。同步 skills-local 6 文件 + 重建 skills/、测试 4 文件。验证：build ✓ / verify:loader ✓ / typecheck 双端 ✓ / test:smoke **406/406**（删 2 加 1）✓
- **涉及文件**：src/host-tools.ts / src/generate.ts / src/config.ts / src/asset-capture.ts / src/providers/types.ts / src/contracts/canvas.ts / src/projects.ts / src/client/canvas/{CanvasNode,LayerDetailPanel}.tsx / scripts/analyze-session.mjs / skills-local/{canvas-studio-creation,qwen-image-edit-writing} / tests/{workflow-gate,generate,asset-capture,skill,character-sheet}.test.mjs / docs/{canvas-studio-tools,api}.md

#### CV-145 · 带文件名入参的后端端点全部 500 → 复验实测全部可用（11 个端点 200）

- **状态**：已撤回（误判）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：—
- **详情**：~~带文件名入参的后端端点全部 500~~ → 复验实测**全部可用**（11 个端点 200）；误判根因是探测用了 1×1 像素占位图
- **涉及文件**：docs/api-probe/archive/2026-09-10-file-endpoint-recheck.md
- **缺陷追踪（§2.1）**：状态 **已撤回（误判）** · 优先级 —（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**~~所有「带文件名入参」的后端端点全部 500~~ → 复验证明全部可用，原判撤回**：2026-09-10 22:00–22:20 用 `scripts/probe-file-endpoints.mjs` / `probe-generated-refs.mjs` / `probe-video-refs.mjs` 严格串行复验 —— **同一端点、同一参数，只把参考图从「1×1 像素占位图」换成真实尺寸图，500 立刻变 200**：`image2image` 200/24.8s、`image2vl` 200/7.4s、`image2character` 200/72.7s、`image2styletransfer` 200/22.2s、`image2ipastyletransfer` 200/76.6s、`image2storyboard` 200/31.3s、`image2inpaint` 200/31.2s、`image2360hdri` 200/193.5s、`image2splitegrid` 200/1.2s、`image2videofl2va` 200/196.6s+136.5s、`image2videoref2va` 200/125.6s+130.0s，**共 11 个端点全通过**；另按生产形态闭环（`txt2image` 生成角色三视图 → 下载 → 上传得 `ref-*` 句柄 → 调用）复验，`image2vl` 准确识别出「front / side / back 三视角、深蓝双排扣风衣、白底、肩章腰带」。**误判根因**：上一轮探测的上传素材是内联的 **1×1 像素 PNG（190B）**，后端能「找到」文件（1.2s ≫ 幽灵名 0.06s，故当时判「文件被找到了」并没错），但**解码/预处理即崩** → 500；把崩因归给「文件消费链路坏了」才是错的。原判「20 倍差 = 链路坏了」修正为「找到了 → 读取时崩，而崩溃由探测自选的 1×1 图触发」。**方法论教训：探测参考图必须是有意义的真实尺寸图**，最小占位图会把「素材本身不可处理」误报成「接口不可用」，而这类误判最贵——它会让后续 agent 主动避开本来可用的链路。另复验确认：`image2vl` 跨请求脏状态**属实**（不传图仍返回陈旧缓存图描述，带图时可信）；响应 `duration` 实证为**服务端生成耗时（秒）**（逐条与 HTTP 耗时吻合）→ 不可当媒体时长
  - **位置**：`docs/api-probe/archive/2026-09-10-file-endpoint-recheck.md`（结论）+ `scripts/probe-{file-endpoints,generated-refs,video-refs}.mjs`（新，可复用）
  - **修法要点**：已撤回，无需修复；参考图素材纪律写进 `docs/api.md` 横幅

#### CV-005 · 血缘连线只能加不能删

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：血缘连线只能加不能删
- **涉及文件**：CanvasEdges / CanvasContextMenu
- **缺陷追踪（§2.1）**：状态 **待处理** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：血缘连线只能加不能删：手动 link 后无 UI 移除单条边，Agent 画错血缘无法修正
  - **位置**：`CanvasEdges.tsx`、`CanvasContextMenu.tsx`
  - **修法要点**：见决策点 D3（已拍板延后，并入「多版素材择优」工作流）

#### CV-006 · compose 无法排除片段、无 BGM 选择器
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（client SDK `bgmNodeId` 与 `/compose` 路由早已支持，缺口纯在 UI）——按 [av-ui-acceptance-plan.md](./av-ui-acceptance-plan.md) §3 落地：① `StudioCanvasView` 追加可缺省 `composeExcluded` / `composeBgmNodeId`（老项目零迁移；`normalizeCanvasView` 同步 coercion 防持久化 round-trip 丢字段）；② 时间轴 video chip 右上勾选区（**兄弟绝对定位元素**，button 嵌 button 非法 DOM；排除态降透明、作废片段禁用联动 CV-108）；③ 工具栏 BGM 下拉（**仅存活音频节点**（拍板 ①），选项带真值时长；失效引用自动回退「不使用」）；④ 选中 BGM 短于预计成片时出 amber 软提示（0.05s 容差，不拦——服务端 CV-138 守卫报精确差额）；⑤ 导出走 `resolveComposeSelection` 派生结果，与 agent 完全同一 `/compose` 通路
- **涉及文件**：src/compose-selection.ts（新）/ src/contracts/canvas.ts / src/canvas-view.ts / src/client/StudioFrame.tsx / src/client/canvas/CanvasTimeline.tsx / src/client/styles.ts / tests/compose-selection.test.mjs（新）

#### CV-007 · 时间轴语义混乱（非媒体混排、无总时长）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：最小满足（波形/刻度尺明确非目标）：① 默认**只显媒体**（image/video/audio），工具栏「显示全部」toggle 回看非媒体（拍板 ②）；② video/audio chip 角标显示 **ffprobe 真值时长**（CV-140 数据源）+ 创建时间；③ 工具栏显示「预计成片 ≈ Σ 有效纳入片段真值时长」，随排除勾选实时更新（合成前唯一的时长锚点）
- **涉及文件**：src/client/canvas/CanvasTimeline.tsx / src/compose-selection.ts / src/client/styles.ts

#### CV-021 · 删除被引用节点无提示，sourceIds 悬空

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：删除被引用节点无提示，sourceIds 悬空
- **涉及文件**：StudioFrame / project-store
- **缺陷追踪（§2.1）**：状态 **待处理** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：删除被血缘引用的节点无提示，下游 `sourceIds` 静默悬空
  - **位置**：`StudioFrame.tsx`（handleDelete）
  - **修法要点**：删除前检测下游引用并提示，或级联清理 sourceIds

#### CV-036 · 项目无「已完成」标记

- **状态**：待拍板（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：项目无「已完成」标记
- **涉及文件**：projects.ts / ProjectList

#### CV-039 · skill 的 H3 提示词规范是官方粗糙子集，声音设计能力未启用

- **状态**：待处理（部分）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：skill 的 H3 提示词规范是官方粗糙子集，声音设计能力未启用。**已落地部分**：六段规划法、8 类风格预设；**未落地**：三字段声音规范（`integrated_multimodal_description` / `overall_soundscape` / `non_diegetic_music`）未内化进 `creation-spec.ts` —— 2026-09-01 核实该文件中零匹配，三字段只出现在上游 skill（英文正文与 references/）里
- **涉及文件**：skills/creation-spec.ts

#### CV-040 · 多段成片音轨断裂 → Master Audio 全局基准装配

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：多段成片音轨断裂 → Master Audio 全局基准装配
- **涉及文件**：compose.ts / host-tools.ts

#### CV-042 · 风格化画面文字能力未规划

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：风格化画面文字能力未规划
- **涉及文件**：skills/creation-spec.ts

#### CV-043 · Ref2VA 音频参考与复用未利用（远期，依赖 039/040）

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：Ref2VA 音频参考与复用未利用（远期，依赖 039/040）
- **涉及文件**：generate.ts / video-style.ts

#### CV-046 · 注册表跨实例互踩（数据完整性）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：注册表跨实例互踩（数据完整性）
- **涉及文件**：projects.ts
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：项目注册表落 `$DSH_HOME/canvas-studio/`（home 级、跨 profile 共享）+ 常驻内存原子写 → 两个 DSH 实例共享 home 时后写方整表覆盖，先写方的项目从注册表消失（目录还在，表现为「项目丢了」）
  - **位置**：~~`projects.ts`（registry root）~~
  - **修法要点**：✅ 2026-09-17：取方案 ②（**不迁目录，零迁移风险**）—— 6 处写点全部改走 `commitRegistry(memory, removed)`：**写前重读磁盘**后与内存按 id 合并（内存优先，故本实例的改动不丢）再落盘；`projects.json` 新增 `deleted[]` **删除墓碑**（上限 200，落盘前裁旧），删过的项目即便出现在另一实例的陈旧快照里也不会被「复活」。损坏的注册表上 `list()` / `create()` 一律报错且**原文件一个字节都不改**（不拿空注册表覆盖用户可抢救的数据）。+5 用例

#### CV-047 · 端口静默漂移无提示

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：端口静默漂移无提示
- **涉及文件**：dsh-plugin-desktop
- **缺陷追踪（§2.1）**：状态 **待处理** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：端口被占时从 43120 起向后重试 32 个，**静默换端口无任何提示**，用户不知道自己开了两个 DSH
  - **位置**：`dsh-plugin-desktop/src/desktop-port.ts`
  - **修法要点**：退避命中后托盘/通知提示「已改用端口 N」

#### CV-048 · 缺「本机已有 DSH」官方指引（文档项）

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：缺「本机已有 DSH」官方指引（文档项）
- **涉及文件**：docs/faq.md / user-guide.md

#### CV-049 · ask_user_choice 自由输入是 opt-in，没传就没出口 → 反转缺省为 true（显式传 false 才隐藏

- **状态**：已完成·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：ask_user_choice 自由输入是 opt-in，没传就没出口 → **反转缺省为 true**（显式传 false 才隐藏；模型未传参的存量问题卡片也获得输入框）
- **涉及文件**：host-tools.ts / contracts/project.ts / question-capture.tsx

#### CV-050 · 分镜重复提交堆积
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 波1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（打回重做的实际杀手），CV-026 遗留项
- **涉及文件**：host-tools.ts buildShotCards
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：打回后 AI 重新提交分镜，`buildShotCards` 无脑追加整套新卡，旧卡原地不动 → 打回两次画布上三套「分镜 1 · 特写」；下游关键帧的 `shotRefs` 可能连到旧卡
  - **位置**：~~`host-tools.ts:262`（buildShotCards）、`:763-764`（提交落卡）~~
  - **修法要点**：✅ 2026-09-17：按 D4 方案 A 将 `buildShotCards` 提为可测纯函数 `mergeShotCards(existing, sourceIds, shots, mint)` —— 按 `shotCardNumberOf` 解析的镜号匹配旧卡，复用 id 与位置**只更新文案**；新镜号新建且用共享 `boxesOverlap` 避让已占格；多余旧镜号卡**保留不删**（防下游 `shotRefs` 断链）；新行省略时长时清掉旧 `declaredDuration` / `declaredFrames`（防旧值冒充新值）；工具结果写明「新建 N 张 / 复用 M 张」。+8 用例

#### CV-051 · 关键帧阶段无打回
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（只有确认）
- **涉及文件**：StudioFrame / routes.ts
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：关键帧阶段只有「确认关键帧」没有「打回」：整体不满意只能逐张右键重做（AI 不知情）或去对话里说
  - **位置**：~~`StudioFrame.tsx:717-723`、`routes.ts:627-629`、`client/index.ts:356-360`~~
  - **修法要点**：✅ 2026-09-17：新增 `reject_keyframes` 动作 —— 确认条内加意见输入框（占位「不满意哪里？」）+「打回重出」按钮；状态回 `executing`（**必须离开 `keyframe_review`**，否则重出走 `image_generate` 会被 `PRODUCING_TOOLS` 闸拦死）+ 带意见唤醒 AI 重出，重出后**再次**弹确认条；`approval-gate` / `approval-notice` 文案同步。+3 用例（含全链路接线守卫）

#### CV-052 · 模式切换把状态误翻回 drafting
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **涉及文件**：routes.ts setMode
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P0（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：在 `keyframe_review` 或 `executing` 状态下再点一次顶部模式按钮（按钮仍可点），`state` 被强制翻成 `drafting` → 审批条消失、AI 后续调视频工具收到「请先提交分镜表」，流程语义错乱
  - **位置**：~~`routes.ts:646-648`（setMode）~~
  - **修法要点**：✅ 2026-09-01：状态决策抽为纯函数 `resolveSetModePatch`（`contracts/project.ts`，mode 未变化短路只写 mode）；模式按钮加 `disabled` + 样式；新增 `tests/workflow-mode.test.mjs` 7 用例（全量 153/153 绿）。UI 验收法见 redo-redesign-plan §A2-1

#### CV-053 · 审批条不醒目（无高亮 / 角标）

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：审批条不醒目（无高亮 / 角标）
- **涉及文件**：StudioFrame

#### CV-054 · 无单版本回退（节点加 previous 字段存上一版）

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：无单版本回退（节点加 previous 字段存上一版）
- **涉及文件**：contracts/canvas.ts / LayerDetailPanel

#### CV-055 · 下游无过时标记（沿 sourceIds 反向 BFS 打 staleAt）

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：下游无过时标记（沿 sourceIds 反向 BFS 打 staleAt）
- **涉及文件**：project-store / CanvasNode

#### CV-056 · 切模式解除等待后不唤醒 agent
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（状态显示「制作中」，AI 实际在睡）
- **涉及文件**：client/index.ts setWorkflowMode
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：模式切换把 `awaiting_approval` / `keyframe_review` 解除等待后置 `executing`，但 `setWorkflowMode` 不含 wakeAgent → AI 已结束回合在睡，状态条显示「制作中」而流程实际停摆。用户以为切放手跑就自动续跑，其实要手动打字叫醒
  - **位置**：~~`client/index.ts:361-364`（setWorkflowMode）~~
  - **修法要点**：✅ 2026-09-01：`setWorkflowMode` 切换前快照 `before.state`，等待类 → `executing` 时复用 wakeAgent 发「继续」（对齐 `confirmKeyframes` 写法）

#### CV-057 · 视频播放浮层无进度条无控制按钮（只有点击切播放/暂停）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：视频播放浮层无进度条无控制按钮（只有点击切播放/暂停）。修复：自绘控制条（可拖进度 + 时间 + 播放暂停 + 音量/静音），仍不挂原生 controls（CV-044 硬约束）
- **涉及文件**：VideoPlayerModal / styles
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：视频播放没有进度条也没有任何控制按钮：双击视频打开的播放浮层只有「点击画面切播放/暂停」，无进度条、无时间显示、无音量、无法拖动进度
  - **位置**：~~`VideoPlayerModal.tsx`~~
  - **修法要点**：✅ 2026-09-01：浮层自绘控制条落地（可拖进度 pointer-capture + 当前/总时长 + 播放暂停按钮 + 音量 slider + 静音切换），仍不挂原生 controls（CV-044 硬约束约束住双击全屏路径）

#### CV-058 · 上传图片无任何选项
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：上传图片无任何选项；引导文案与实际交互不符。**拍板：只改文案**（上传功能后续在 LLM 编排里已有）。修复：`StudioFrame.tsx` 空态引导改为真实路径「上传后在节点详情面板点『标记为参考』」
- **涉及文件**：StudioFrame 参考图空态文案
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：上传图片没有任何选项；`StudioFrame.tsx:535` 引导文案与实际交互不符（文案撒谎）。**拍板：只改文案**（上传功能后续在 LLM 编排里已有）。上传链路核实为**双写**：本地落盘 + 同步传 Drama 拿 filename 落节点；副作用 Drama 不可用时整次上传失败（all-or-nothing，暂不动）
  - **位置**：~~`StudioFrame.tsx:535`（撒谎文案）~~
  - **修法要点**：✅ 2026-09-01：空态引导改为真实路径「上传后在节点详情面板点『标记为参考』」

#### CV-059 · 工具栏改版：删设置按钮（拍板：设置入口 = app 左下角全局入口）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：工具栏改版：删设置按钮（**拍板：设置入口 = app 左下角全局入口**）；整理布局/图层/小地图三按钮移到最右（原设置位）并全部图标化（内联 SVG 16px stroke 2，title/aria-label 保留，开关态高亮）。`onOpenSettings` prop 保留接线预留
- **涉及文件**：CanvasToolbar / styles
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：工具栏改版：删设置按钮（**拍板：设置入口 = app 左下角全局入口**）；整理布局/图层/小地图移最右并图标化
  - **位置**：~~`CanvasToolbar.tsx`~~
  - **修法要点**：✅ 2026-09-01：设置按钮移除（TOOLBAR_VISIBILITY.settings=false，prop 保留接线）；三按钮移至最右图标组（内联 SVG 16px stroke 2，title/aria-label 保留，图层/小地图开关态高亮 csToolbarIconActive）

#### CV-060 · 应用名迁移半途：标题栏 + productName 仍是「DSH Desktop」，托盘/更新已叫 VideoBuddy，两处不一致
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：应用名迁移半途：标题栏 + productName 仍是「DSH Desktop」，托盘/更新已叫 VideoBuddy，两处不一致。修复：标题栏 span、`index.ts` productName/windowTitle、tray-locale / native-dialog-copy / recovery-copy / desktop-dialog-window 四文案文件共 53 处统一为 VideoBuddy；**main.ts PRODUCT_NAME 保持不动**（app.setName 决定 userData 目录，改名会使日志/安装 ID/profile 状态搬家，如需迁移另立专项）
- **涉及文件**：dsh-plugin-desktop index.ts / ExtendedTitlebar / 四文案文件
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：应用名迁移半途、两处不一致：标题栏硬编码「DSH Desktop」、Electron productName 同，而托盘与更新模块已叫 VideoBuddy → 同一应用两个名字
  - **位置**：~~`index.ts:394`、`ExtendedTitlebar.tsx:181`、四文案文件~~
  - **修法要点**：✅ 2026-09-01：标题栏 span + productName/windowTitle + tray-locale / native-dialog-copy / recovery-copy / desktop-dialog-window 共 53 处统一为 VideoBuddy。**main.ts PRODUCT_NAME 保持 'DSH Desktop' 不动**（app.setName 决定 userData 目录，改名会让日志/安装 ID/profile 状态搬家；如需迁移另立专项）

#### CV-062 · ask_user_choice 多选 + 交互改版

- **状态**：已完成·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：新增 multiSelect 参数（答案以「、」拼接回流，下游契约不变）；交互统一两段式「点选 → 确认」（单选点新项自动替换，防误触）；视觉强化——问题头部徽标 + 提示、实底 chip + hover 上浮、选中实心反色 + ✓ 前缀、确认主按钮、结算 ✓
- **涉及文件**：host-tools.ts / contracts/project.ts / question-capture.tsx / styles.ts / creation-spec.ts

#### CV-064 · lobby 三态布局
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（一期 lobby + 二期三态）：① 无项目（`lobby`）——chat 居中、480px 右栏压到 0px、右上角新建 CTA（LobbyHero）；② 有项目无对话（`lobby-pending`）——chat 仍居中 + 推荐技能横滚，**无新建 CTA**；③ 有对话（`work`）——切回三栏现状。**判据**：`sessionSvc.list` 当前会话 `blank` 字段（首条 prompt ACCEPTED 自动翻转 false，`list.subscribe` 触发 → 发消息即切 work，不等 agent）。**实现与原方案 C 的差异（重要）**：对话槽**不做 JSX 条件渲染搬家**——换容器会让上游 conversation 组件卸载重建（草稿/滚动/会话绑定全丢），改为 `.csChat` 常驻挂载 + CSS grid 重排（`data-mode="lobby" / "lobby-pending"`：第三列 0px、中栏切 `auto / 1fr` 两行、`.csChat` 显式落 2 行 2 列居中卡片）；工具栏/工作流条在 lobby 态用 `display:none` 让位（保持挂载，work 态 DOM 零变化）；`LobbyHero.tsx`（横向紧凑品牌条 + 双 CTA）+ `LOBBY_COPY` 文案；`grid-template-columns` 300ms 过渡（`prefers-reduced-motion` 关闭）。静态预览：`node scripts/preview-lobby.mjs` 生成单文件 HTML（三态循环 + 亮暗切换）
- **涉及文件**：StudioFrame.tsx / styles.ts / LobbyHero.tsx（新）/ brand-copy.ts / scripts/preview-lobby.mjs（新）/ project-store.ts / client/index.ts

#### CV-065 · 技能广场 UI
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：lobby 横滚 6-8 张推荐卡片 + "更多"进全屏广场（参照图 #2 MiniMaxHub，左栏分类侧栏 + 右栏卡片网格）。新建按钮禁用 + "待接入"角标（reserved 原则）。「使用」= 提示词插进对话输入框（复用 insertReferenceToken 通路，不自动发送）。方案：[§3](./lobby-skill-marketplace-plan.md#3-phase-c--技能广场-uicv-065-续)
- **涉及文件**：SkillCard/Carousel/Market.tsx（新）/ SkillCatalog（新）/ CanvasToolbar / styles

#### CV-066 · skill 激活链路
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：「使用」= 提示词插进对话输入框（复用 insertReferenceToken 通路）+ work 态装载 `activeSkills`（store 即时更新，chip 行展示 + × 卸载）。**持久化与方案差异（重要）**：`activeSkills` 独立存 `skills.json`（`ProjectRegistry.readActiveSkills/writeActiveSkills`，原子写 + 去重 + 类型过滤，缺失/损坏降级空数组），**不碰 canvas.json 的 merge-protect 复杂逻辑**；整表替换 API 幂等（activate/deactivate 都走 saveActiveSkills）。**不做 send_system_message host 路由**——客户端已有 `insertReferenceToken` + 对话发送自然唤醒 agent 两条现成通路，无需新增 host 工具。方案：[§4](./lobby-skill-marketplace-plan.md#4-phase-d--激活链路cv-066)
- **涉及文件**：projects.ts / routes.ts / api.ts / project-store.ts / ActiveSkillChips.tsx（新）/ contracts.ts / StudioFrame.tsx

#### CV-067 · 竖屏成片在画布被横屏框裁切
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：`compose_video` 成片节点落盘硬编码 `260×180` 横屏占位（`compose.ts` `COMPOSED_SIZE`），9:16 竖屏视频（480×864）在横框内被 `object-fit: cover` 裁切；`onMediaNatural` 异步校正兜底不稳定（依赖 `<video onLoadedMetadata>` 时序）。**修复 + 逻辑收敛**：新增 `src/canvas-aspect.ts` 作为「真实分辨率 → 画布显示框」唯一事实来源（长边 480、1:1→420×420、短边 60 地板，对齐验收用例 I-2）；`compose.ts` 按真实分辨率换算节点框（缺分辨率回退 260×180）；`generate.ts` 删本地 `previewSizeOf` 改 import 共享；`StudioFrame.tsx` 删 `longSide480`、上传探测与媒体加载校正均走共享函数（消除三处规则漂移：1:1 曾 420/480 不一致）；`tsconfig.client.json` include 追加。验证链全绿：build ✓ / test:smoke **172/172** ✓（+7 例 canvas-aspect 契约测试）/ typecheck（Host+Client）✓ / verify:loader ✓
- **涉及文件**：compose.ts / generate.ts / canvas-aspect.ts（新）/ StudioFrame.tsx / tsconfig.client.json / tests/canvas-aspect.test.mjs（新）
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：竖屏成片（9:16，480×864）在画布上横屏显示被 `object-fit: cover` 裁切（2026-09-02 用户实测截图反馈）——`compose_video` 成片节点落盘硬编码 `COMPOSED_SIZE 260×180` 横屏占位，真实分辨率只进 mediaWidth/mediaHeight；`onMediaNatural` 异步校正依赖 `<video onLoadedMetadata>` 时序，落盘初期窗口期兜底未生效
  - **位置**：~~`compose.ts:343-344`（COMPOSED_SIZE 硬编码）~~
  - **修法要点**：✅ 2026-09-02：抽 `src/canvas-aspect.ts` 统一「分辨率→显示框」换算（generate 的 previewSizeOf + StudioFrame 的 longSide480/onMediaNatural 三处合一，消 1:1 漂移）；compose 落盘按真实分辨率换算（9:16→267×480），缺分辨率才回退占位；+7 契约测试（172/172 绿）

#### CV-069 · 左栏底部用户信息区缺失（竞品对标）→ UserCard 组件 + popover（主题/设置接真实功能，其余挂待接入）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：左栏底部用户信息区缺失（竞品对标）→ UserCard 组件 + popover（主题/设置接真实功能，其余挂待接入）
- **涉及文件**：client/UserCard.tsx / StudioFrame.tsx / styles.ts / brand-copy.ts
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**用户信息区缺失（竞品对标 MiniMax Design，2026-09-02 用户截图）**：竞品左栏底部有用户卡（头像/昵称/UID）+ 点击弹个人信息面板（账号身份/积分余额/订阅/设置组/帮助组），本项目左栏底部为空；且 CV-059 拍板「设置入口 = app 左下角全局入口」后画布侧缺插件内设置落点。拍板四项：① 主题/设置接真实功能；② 未规划条目（记忆管理/教程/更新日志/接入飞书微信）保留入口挂待接入，尽量完整复刻；③ 用户卡三态常驻（lobby / lobby-pending / work）；④ 假数据中文创作人设
  - **位置**：`client/UserCard.tsx`（新）、`StudioFrame.tsx`（左栏底部挂载）、`styles.ts`（csUser* 系列）、假数据常量（brand-copy.ts 追加或独立 user-mock.ts）
  - **修法要点**：✅ 2026-09-02 落地：`UserCard.tsx`（字母渐变 SVG 头像 + popover；主题三态 = 真实 ctx.theme，设置 = 打开 SettingsModal；积分/订阅/帮助组 reserved 入口 + 待接入角标，「接入飞书/微信」未接入 badge）；`USER_MOCK` 假数据收敛 brand-copy.ts。方案见 backlog CV-069

#### CV-071 · 技能卡悬停操作浮层 + 查看详情（竞品 DA-2）→ hover「使用 + 查看详情」+ 二级详情弹窗
> **2026-11-10 状态修正**：转「待处理」（开放缺陷/横向欠账，台账 §19.5）——开放缺陷/横向欠账项，非待验收。

- **状态**：待修复（弹窗未显示 GIF 预览）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：技能卡悬停操作浮层 + 查看详情（竞品 DA-2）→ hover「使用 + 查看详情」+ 二级详情弹窗
- **涉及文件**：SkillCard.tsx / SkillMarket.tsx
- **缺陷追踪（§2.1）**：状态 **待修复（弹窗未显示 GIF 预览）** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：技能卡悬停浮层 + 查看详情（竞品 DA-2）
  - **位置**：`SkillCard.tsx`、`SkillMarket.tsx`
  - **修法要点**：✅ 2026-09-02 落地：hover 浮层「查看详情」+ 二级详情弹窗（标题/说明/分类/注册名/使用按钮；Escape 先关弹窗再关广场）

#### CV-073 · 「我的 Skill」视角（竞品 DA-4）→ 侧栏视图 + × 卸载，复用 CV-066 链路
> **2026-11-10 状态修正**：转「待处理」（开放缺陷/横向欠账，台账 §19.5）——开放缺陷/横向欠账项，非待验收。

- **状态**：待修复（我的 Skill 视图缺陷）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：「我的 Skill」视角（竞品 DA-4）→ 侧栏视图 + × 卸载，复用 CV-066 链路
- **涉及文件**：SkillMarket.tsx / StudioFrame.tsx
- **缺陷追踪（§2.1）**：状态 **待修复（我的 Skill 视图缺陷）** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：「我的 Skill」视角（竞品 DA-4）：已激活技能广场内不可见
  - **位置**：`SkillMarket.tsx`（activeSkills 链路已有）
  - **修法要点**：✅ 2026-09-02 落地：侧栏「我的 Skill」视图（activeSkills 清单 + × 卸载复用 CV-066 链路；lobby 态无项目隐藏入口；空态引导）

#### CV-075 · 作者署名/下载量（竞品 DA-6）→ 假下载量与「不伪造已生效」冲突，用户拍板先不处理

- **状态**：暂缓（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：作者署名/下载量（竞品 DA-6）→ 假下载量与「不伪造已生效」冲突，用户拍板先不处理
- **涉及文件**：src/skill-catalog.ts / SkillCard.tsx
- **缺陷追踪（§2.1）**：状态 **暂缓** · 优先级 P3（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：作者署名/下载量（竞品 DA-6）：假下载量与「不伪造已生效」原则有张力
  - **位置**：`skill-catalog.ts`
  - **修法要点**：2026-09-02 用户拍板先不处理；做前需再拍板诚实性方案

#### CV-079 · 生成产物自动编组（竞品 DA-10）→ attachShotGroup 纯函数按分镜卡血缘并入「分镜 N · 素材」组
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：生成产物自动编组（竞品 DA-10）→ attachShotGroup 纯函数按分镜卡血缘并入「分镜 N · 素材」组
- **涉及文件**：generate.ts / CanvasSurface.tsx / project-store.ts
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**生成产物自动编组**（竞品 DA-10，用户点 1）：生成物全平铺；~~前置 CV-008~~ 已随本批一并完成
  - **位置**：`generate.ts`（`attachShotGroup`）、`CanvasSurface.tsx`（CV-008 多选/框选）、`project-store.ts`
  - **修法要点**：✅ 2026-09-02 落地：`attachShotGroup` 纯函数——有分镜卡血缘时并入「分镜 N · 素材」组（sourceIds 记分镜卡 id 去重复用，组框随成员包围盒扩展），无分镜卡保持旧行为；存量节点不追溯拉组。+2 单测

#### CV-080 · 生成节点命名精准化（竞品 DA-11）→ mediaNodeTitle 纯函数（镜号优先，回退 prompt 摘要）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：生成节点命名精准化（竞品 DA-11）→ mediaNodeTitle 纯函数（镜号优先，回退 prompt 摘要）
- **涉及文件**：generate.ts / storyboard_split
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**生成节点命名精准化**（竞品 DA-11，用户点 2）：媒体节点大多无 title，图层名「图片/视频」泛化
  - **位置**：`generate.ts`（`mediaNodeTitle`/`promptSummary`）、storyboard_split（`单镜 N`）
  - **修法要点**：✅ 2026-09-02 落地：命名 helper 纯函数——分镜卡镜号优先（`分镜 N · 关键帧/视频`）、无镜号取 prompt 前 12 字摘要、皆缺回退泛化标签；单镜拆分节点命名 `单镜 N`。+1 单测

#### CV-081 · 文本节点选中可滚动（竞品 DA-12）→ 选中态 overflow-y:auto + Surface wheel 对可滚正文放行
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：文本节点选中可滚动（竞品 DA-12）→ 选中态 overflow-y:auto + Surface wheel 对可滚正文放行
- **涉及文件**：CanvasNode.tsx / styles.ts / CanvasSurface.tsx
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**文本节点选中可滚动**（竞品 DA-12，用户点 3）：`.csNodeBody` overflow:hidden 截断长文
  - **位置**：`CanvasNode.tsx`、`styles.ts`、`CanvasSurface.tsx`
  - **修法要点**：✅ 2026-09-02 落地：选中态 `.csNodeSelected .csNodeBody` overflow-y:auto + overscroll-behavior:contain；Surface wheel handler 对「可滚动的选中正文 / textarea」放行（不劫持平移缩放），不可滚时画布行为不变

#### CV-082 · 视频 hover 自动播放（竞品 DA-13）→ 150ms 延迟 muted+loop，模块级单实例
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：视频 hover 自动播放（竞品 DA-13）→ 150ms 延迟 muted+loop，模块级单实例
- **涉及文件**：CanvasNode.tsx / styles.ts
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**视频 hover 自动播放**（竞品 DA-13，用户点 4）：缩略视频全静态
  - **位置**：`CanvasNode.tsx`
  - **修法要点**：✅ 2026-09-02 落地：hover 150ms 延迟 muted+loop 播放（模块级单实例登记防多视频同时播），离开 pause+归零；loading/失败/错误不播、prefers-reduced-motion 降级、卸载清理；双击仍开浮层

#### CV-083 · 视频时长角标（竞品 DA-14）→ loadedmetadata 现算 m:ss（不落盘）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：视频时长角标（竞品 DA-14）→ loadedmetadata 现算 m:ss（不落盘）；内联完整控件明确不做
- **涉及文件**：CanvasNode.tsx / canvas-aspect.ts / styles.ts
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：视频时长角标（竞品 DA-14）：内联完整控件明确不做（CV-044 结论）
  - **位置**：`CanvasNode.tsx`、`canvas-aspect.ts`（`formatMediaDuration`）
  - **修法要点**：✅ 2026-09-02 落地：loadedmetadata 现算「m:ss」角标（**实现决策：不落盘**——重载后 metadata 自然恢复，省契约字段）；+1 单测（8 例）。与 CV-082 同批

#### CV-084 · 制作计划阶段清单（竞品 DA-15）→ skill 产出 steps + host 推导翻转 + 清单定位，执行进度可视

- **状态**：待处理（单独排期）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：制作计划阶段清单（竞品 DA-15）→ skill 产出 steps + host 推导翻转 + 清单定位，执行进度可视
- **涉及文件**：contracts/ workflow steps / host-tools.ts / StudioFrame.tsx / skill
- **缺陷追踪（§2.1）**：状态 **待处理（单独排期）** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：制作计划阶段清单（竞品 DA-15）：执行进度黑盒
  - **位置**：workflow steps 契约、`StudioFrame.tsx`、skill
  - **修法要点**：skill 产出 steps + host 推导翻转 + 清单定位；optimization-plan「实时状态反馈」轻量替代。本批未动

#### CV-085 · 视频 hover 快捷工具条（竞品 DA-16）→ 依赖成片编辑/素材库，待前置落地再评估

- **状态**：远期记录（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：视频 hover 快捷工具条（竞品 DA-16）→ 依赖成片编辑/素材库，待前置落地再评估
- **涉及文件**：—
- **缺陷追踪（§2.1）**：状态 **远期记录** · 优先级 P3（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：视频 hover 快捷工具条（竞品 DA-16）：依赖成片编辑/素材库未落地
  - **修法要点**：待 CV-006/040/043 前置落地再评估。本批未动

#### CV-086 · 项目分组管理（竞品 DA-17）→ 用户拍板做，2026-09-03 由 CV-091 落地（用户自定义分组 + 折叠，非拖拽归组）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（由 CV-091 实现）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：项目分组管理（竞品 DA-17）→ 用户拍板做，2026-09-03 由 CV-091 落地（用户自定义分组 + 折叠，非拖拽归组）
- **涉及文件**：projects.ts / ProjectList.tsx / routes.ts / client/*
- **缺陷追踪（§2.1）**：状态 **已修复·待验收（由 CV-091 实现）** · 优先级 P3（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：项目分组管理（竞品 DA-17）：原注册表扁平、项目个位数时价值低；用户拍板做，2026-09-03 由 CV-091 落地（用户自定义分组 + 折叠）
  - **位置**：`projects.ts`（`group?`→`groupId`）、`ProjectList.tsx`
  - **修法要点**：见 CV-091（分组渲染 + 折叠头 + 顶部新建分组 + 行内「移动到分组」下拉；非拖拽）

#### CV-087 · 项目封面缩略图（竞品 DA-18）→ 落产物增量写注册表

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：项目封面缩略图（竞品 DA-18）→ 落产物增量写注册表；红线：列表禁全量加载 canvas.json
- **涉及文件**：projects.ts / ProjectList.tsx / generate.ts / compose.ts
- **缺陷追踪（§2.1）**：状态 **待处理** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：项目封面缩略图（竞品 DA-18）：纯文字行识别效率低
  - **位置**：`projects.ts`（`coverUrl?`）、`ProjectList.tsx`
  - **修法要点**：落产物增量写 + 打开补写；**红线：列表禁全量加载 canvas.json**。本批未动

#### CV-088 · Lobby 个性化问候（竞品 DA-19）→ LobbyHero 增「你好，{USER_MOCK.name}」行
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：Lobby 个性化问候（竞品 DA-19）→ LobbyHero 增「你好，{USER_MOCK.name}」行
- **涉及文件**：LobbyHero.tsx / brand-copy.ts
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P3（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：Lobby 个性化问候（竞品 DA-19）
  - **位置**：`LobbyHero.tsx`、`brand-copy.ts`
  - **修法要点**：✅ 2026-09-02 落地：LobbyHero 增「你好，{USER_MOCK.name}」问候行，persona 与 CV-069 用户卡同源

#### CV-090 · 框选（marquee）交互改进 → ① 命中预览高亮 ② marquee 加 pointer capture 出界不取消

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：框选（marquee）交互改进 → ① 命中预览高亮 ② marquee 加 pointer capture 出界不取消
- **涉及文件**：CanvasSurface.tsx / styles.ts
- **缺陷追踪（§2.1）**：状态 **待处理** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**框选（marquee）交互改进**：拖拽过程中看不到哪些节点会被框中；指针划出画布表面即取消，无法跨列框大片区域
  - **位置**：`CanvasSurface.tsx`（Gesture marquee 分支）、`styles.ts`
  - **修法要点**：用户反馈「框选还是不好用」。CV-089 已排除 dim 干扰（原 dim 错挂在拖动上）。待做两项：① **命中预览高亮** —— 框选期间实时给相交节点加轻描边（Figma 行为），让用户松手前就知道选了谁；② **给 marquee 加 pointer capture** —— 出界不取消、回界继续框（CV-008/CR-060 当时刻意不捕获以防误选，现判据偏严苛）。拍板后再动

#### CV-091 · 左侧栏用户自定义分组 + 折叠
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：（竞品 DA-17 实际落地，原 CV-086 缓做项，截图标讨论用户拍板做）：数据层 `groupId` + 独立 `groups.json`，顶部「+ 新建分组」建组，分组头 `[+]` 就地建项目，行内「移动到分组」下拉归组（非拖拽），折叠态按 `groupId` 存 localStorage，「未分组」桶常驻兜底
- **涉及文件**：contracts/project.ts / projects.ts / routes.ts / client/api.ts / client/contracts.ts / client/project-store.ts / client/index.ts / client/ProjectList.tsx / styles.ts
- **缺陷追踪（§2.1）**：状态 **已修复·待验收** · 优先级 P3（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**左侧栏用户自定义分组 + 折叠**（竞品 DA-17 实际落地，原 CV-086 缓做项，经截图讨论用户拍板做）：分组维度=用户自定义分组（数据层 `groupId` + 独立 `groups.json`），新建项目走分组头 `[+]` 就地展开名称输入（非全屏 modal），侧栏顶部「+ 新建分组」按钮建组，项目行 hover 出「移动到分组」下拉归组（非拖拽），分组可折叠、折叠态按 `groupId` 存 localStorage 刷新保持，「未分组」桶常驻兜底（老项目 + 新建未分组）。全链路：Host 路由 → client api → inject → store → UI
  - **位置**：`contracts/project.ts`、`projects.ts`、`routes.ts`、`client/api.ts`、`client/contracts.ts`、`client/project-store.ts`、`client/index.ts`、`client/ProjectList.tsx`、`styles.ts`
  - **修法要点**：✅ 已落地：① 契约 `StudioProject.groupId?` + `StudioProjectGroup{id,name,order}`；② `ProjectRegistry` 独立 `groups.json`（`GROUPS_VERSION=1`，缺失/损坏降级空数组，零迁移风险），`create(name,groupId?)` 校验分组存在，增 `listGroups/createGroup/renameGroup/deleteGroup/moveProjectToGroup`（删组组内项目回落未分组）；③ `routes.ts` 新增 `ROUTE_GROUPS`（GET/POST/PATCH/DELETE，复用 authority + same-origin 校验）；④ `ProjectList.tsx` 重写——顶部双按钮 + 未分组桶 + 各分组 section（折叠头 `▾/▸`、双击重命名、hover `[+]` 组内新建、`×` 删组、空态），行内 `csProjectMove` 下拉归组；⑤ `styles.ts` 补 `csProjectGroup*`/`csProjectMove`/`csProjectRowActions`/`csProjectListActions` 等 15 类。验证链全绿：typecheck（Host+Client）✓ / build（tsdown + tsc）✓ / test:smoke **195/195** ✓。**待桌面验收**：重启桌面新建分组 → 折叠/展开持久化、组内新建、移动到分组、双击改名、删组回落未分组

#### CV-092 · 新建项目改弹窗（竞品截图风格）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：用户要求「+ 新建项目」从侧栏内联表单改为居中模态对话框（对齐竞品「新建创作页」截图）。弹窗含「名称」输入 + 「所属分组」下拉（📁 + 未分组/各分组），底部「取消 / 创建」；从顶部「+ 新建项目」进入默认未分组，从分组头 `+` 进入预选该分组，从 Lobby 欢迎屏「+ 新建项目」进入默认未分组。`createOpen` prop 仍经 `useEffect` 驱动（保持欢迎屏契约），分组头路径只走本地 state 避免把预选分组重置为空。移除旧内联表单（`formOpen`/`submit`/`submitGroup`/`groupFormKey`/`groupDraft`/`draftName`）与分组内联新建表单。复用既有 `.csModalBackdrop/.csModal/.csModalHeader/.csField/.csFieldInput/.csFieldSelect`，新增 `.csCreateGroupRow/.csCreateGroupIcon/.csModalFooter/.csModalBtnPrimary/.csModalBtnSecondary`
- **涉及文件**：client/ProjectList.tsx / styles.ts

#### CV-095 · 新增图像侧两个提示词规范 skill
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：视频侧有 `h3-prompt-writing`，图像侧长期空白，出图提示词靠模型即兴发挥。新增 `z-image-prompt-writing`（文生图：九段式、禁 negativePrompt、正向改写表、打光/文字渲染词表）+ `qwen-image-edit-writing`（图生图/改图：指令式四段式 操作+目标+规格+保留子句、多参考图分工、分步链式、inpaint 禁用替代路径）。总纲新增「图像提示词写法」小节做调度指引与两条硬约束（文生图禁传 negativePrompt；inpaint/style_transfer 禁调）。两个 skill 均 `hidden: true`（对标 h3-prompt-writing 的基础技能定位），体量 1.9KB / 2.5KB 按需加载
- **涉及文件**：skills-local/{z-image-prompt-writing,qwen-image-edit-writing}/SKILL.md / skills/ 同步副本 / skills-local/canvas-studio-creation/SKILL.md / src/skill-catalog.ts

#### CV-096 · 品牌图标正式稿（V2 Aperture Squircle）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：mark 定稿为「场记板核心隐喻 + 画布网格次级」的方形 squircle（64 网格），淘汰旧写实场记板（118×96 非方形、16px 点阵全糊）。新增 `scripts/build-brand-assets.mjs`（几何单一来源，配色解析 `src/brand.ts` 的 `BRAND_PRESETS` 不复制色值以避漂移），产出 `assets/brand/` 共 12 SVG + 21 PNG/ICO（主 mark / 浅底版 / 单色版 / 四套 preset 变色版 / 1024 应用图标七档 PNG / favicon 三档 / 横版 lockup）；`src/client/brand/LogoMark.tsx` 重写为 V2（颜色走 `--cs-accent`/`--cs-accent-deep` 令牌，明暗与预设联动）；`src/brand.ts` 的 `FAVICON_DATA_URL` 换为 V2 简化形（硬编码默认 cinema-violet 两色，favicon 不吃令牌）
- **涉及文件**：scripts/build-brand-assets.mjs / assets/brand/ / src/client/brand/LogoMark.tsx / src/brand.ts

#### CV-101 · 东方异境视觉导演 skill 外挂试跑（第三方 MJ skill 接入验证）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B3，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：外部 skill《东方异境视觉导演 v0.3 · MJ 8.2 STYLE LOCK》（1720 行，Midjourney 向）接入验证，采取**原文零改动**策略——`skills-local/oriental-mythic-visual-director/references/oriental-director-v0.3.md` 原样存放全文，另写薄 `SKILL.md`（约 90 行）只做三件事：① frontmatter（description 321 字符，未触 1024 截断上限）；② **覆盖失效的 MJ 层**（`--ar`/`--stylize`/`--no` 与 21:9 在本项目无效 → 改为 image_generate 的 prompt 编译顺序 + negativePrompt 基线 + H3 视频模式；画幅收敛 16:9/9:16/1:1；`style` 固定 realistic、禁 anime）；③ 流程衔接（三方向走 ask_user_choice 而非「不等待直接落地」、系列视觉圣经写进剧本节点不另建、门禁不变）。catalog 条目 category=style / **hidden=true**（试跑期不上广场）。【2026-09-09 修订：hidden 已移除，上广场 + `stage:'preview'` 试跑角标——当初不上广场的两个理由（无上游 demo GIF、风格追问未接入）已分别被 CV-116 降级占位与 CV-109 预设表扩容消解，用户拍板放开；stage 语义同步修订为与可见性正交（详见 CV-118）】验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **272/272** ✓ / verify:loader ✓（注册 14 个 skill，新 skill 已注册且 description 未截断）。**待桌面验收**：`skill(name="oriental-mythic-visual-director")` 手动加载 → 跑原文 §31「桂花·月下桂海」案例 → 看出图是否达到「真实电影人物 + 绘画化东方异境」；成立再接入总纲风格预设（第 9 类）
- **涉及文件**：skills-local/oriental-mythic-visual-director/{SKILL.md,references/oriental-director-v0.3.md} / src/skill-catalog.ts

#### CV-102 · 无 fork 附件旁路 + 上传标题唯一化 + 画布刷新白名单补漏
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B3，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：① 运行时包装 `conversation.sendSession` 实例方法替代已丢失的 harness dist 补丁（`registerAttachmentDivert`），harness 仓库零改动、可干净跟升级；② `src/reference-token.ts` 新增 `sanitizeTitle`（去括号）+ `uniqueTitle`（重名插序号 `image 2.png`），接入 `client/index.ts` 与 `StudioFrame.tsx` 两处上传入口，修多张上传图重名导致 `@ref` 丢失；③ `asset-capture.ts` 的 `STUDIO_TOOL_KINDS`（媒体类）与 `WORKFLOW_TOOLS`（文本/状态类）覆盖全部写 canvas 的工具，修三视图/上传图生成后画布不实时刷新。已 push（fc8592cd73）。方案：[attachment-divert-no-fork.md](./plans/attachment-divert-no-fork.md)
- **涉及文件**：src/index.ts / src/reference-token.ts / src/client/index.ts / src/client/StudioFrame.tsx / src/asset-capture.ts

#### CV-103 · C1 一致性资产锚点（自 WL 仓库收敛）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「C1~C5一致性早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：数据模型 v3→v4（`StudioAsset` + 节点 `assetId` + 文档 `assets`）；`projects.ts` 增 `upsertAsset`（writeCanvas 省略 assets 时保留，拖拽不丢卡）；`generate.ts` 增 `generateCharacterSheet`（image2character 四视图 → splitegrid 2×2 切分 → 分图回传 Drama → 落节点并建卡；切分失败抛错降级单锚点）；`host-tools.ts` 注册 `character_sheet` 工具（@ref 自动解析）+ `renderCharacterSheetResult`；测试 12 用例全绿。**真机联调挂起**：drama-api（本地 3005 / 远程 8082）不可达，端到端未跑通。已提交未 push（c05ad94113）。方案：[canvas-studio-consistency-solution.md](archive/plans/canvas-studio-consistency-solution.md)
- **涉及文件**：src/contracts/canvas.ts / src/projects.ts / src/generate.ts / src/host-tools.ts / tests/{asset,reference,asset-capture}.test.mjs

#### CV-111 · character_sheet 参考图失效自愈
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「C1~C5一致性早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：用户报「调用生成角色多视图报服务不可用，但功能测试没问题」。日志 + 后端实测复现定位：输入 filename（`z-image_00802_.png`，早前 image_generate 产物）在 Drama temp/ 已丢失（重启清存储），`image2character` 入口 0.1s 报笼统 500；`runGeneration` 有 `callWithFallback` 自愈（isBadReferenceError → 画布本地资产重传换新名 → 重试）但 `generateCharacterSheet` 裸调 `callDrama` 未接该链。修复（方案 A，最小改动）：step 1 加同款自愈——按 filename 反查画布节点 → `readLocalAssetBytes` 重传 `uploadBytesToDrama` → 回写节点 filename（不变式：节点 filename = 后端当前可用名）→ 带新名重试一次；反查不中抛原始错误，非参考图类错误（4xx 参数错）不触发重传。新增 tests/character-sheet.test.mjs 3 用例（自愈成功/资产缺失保留原始错/非失效错误直抛）。验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **335/335**（+3）✓ / verify:loader ✓
- **涉及文件**：src/generate.ts / tests/character-sheet.test.mjs（新）

#### CV-120 · creative-mechanisms 按风格打通（机制库「沉睡」修复）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「风格映射早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：30 个 T8 叙事机制此前仅街采/惊变 2 个 skill 引用，其余 9 个风格 skill 0 触达。选定**单点索引**方案（放弃逐 9 skill 加「机制衔接」节——机制匹配稀疏会凑数，且 B2 去重重写时要逐个迁移）：① `references/creative-mechanisms.md` 末尾新增「风格技能 × 机制速查表」——11 个风格技能全部给出首选机制与套用要点（co-op-game→ensemble-dyad、music-video→continuous-emotion-escalation、oriental-mythic→extraordinary-visitor、papercraft→bounded-day-loop 等；街采/惊变标注已自带衔接节），并声明本表为风格↔机制映射**唯一权威**、未列入=无强匹配不要硬套；② h3 SKILL.md 五步 Workflow 第 1 步加「风格技能联动」钩子（激活风格技能时先查速查表选定机制再判模式），参考文件清单同步标注。为 B2（CV-121 总纲拆分+风格去重）预留约束：去重时保留「叠用 h3-prompt-writing」指令保钩子链，机制映射只引用速查表不复制。顺手修正「10s 纪」→「10s 级」笔误。验证：sync-minimax-skills 同步后源/产物一致，test:smoke **352/352** ✓（纯 skill 内容改动，不触 src）
- **涉及文件**：skills-local/h3-prompt-writing/{SKILL.md, references/creative-mechanisms.md} / skills/h3-prompt-writing/（同步产物）

#### CV-121 · 总纲拆分 + 风格优先原则（B2，方案 Z + 优先级反转）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B4，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：总纲 49KB 单体（15 节，references=0）拆为**路由级骨架 14.8KB + 7 个 references 分册**（49KB→14.8KB）：clarification（澄清细则）/ toolchain（工具链全表+供应商差异）/ prompt-writing（图像+视频提示词写法）/ style-presets（风格预设 11 类+画风选择）/ screenplay（剧本创作）/ shot-format（分镜表+镜头词汇+衔接语义+逐镜参考组合+成片自检）/ consistency（资产卡+预处理+逐镜复用+QC 闭环+返工版本+一致性要点）。取舍原则：SKILL.md 只留「每次激活都必须进上下文」的路由级内容（执行模式与审批门禁全量、核心规则全量、工作流骨架每步带指针），「到第 N 步才需要」的一律抽走、骨架处放显式「必读」指针。**方案 Z（风格 skill 去重不做文件改写，按用户拍板执行优先级反转）**：核心规则新增「风格 skill 优先原则」——激活风格 skill 后其流程/选项卡/风格规则与总纲冲突时**以风格 skill 为准**（用户指定方向，特化优先于通用底座）；安全底线例外不参与：审批门禁、一致性硬约束（lockedPrompt 逐字节复用/qc_shot/replaces）、工具参数硬限制——任何 skill 不得绕过。style-presets.md 头部同锚该原则 + CV-120 机制速查表联动。**防回弹门禁**：skill-catalog.test.mjs 新增 2 断言（总纲 ≤15KB 且含路由级标记、≥8KB 防误删 + 7 分册存在；style-presets.md 须覆盖 11 个风格 skill id）；skill.test.mjs 内容覆盖断言改用「主文+全部分册」合并文本（意图不变：规则能被 agent 读到即覆盖，防拆分弄丢规则）。验证：sync 后源/产物一致，test:smoke **354/354**（+2）✓。**待桌面验收**：跑一条风格片，观察 agent 澄清前读 clarification.md、写提示词前读 prompt-writing.md、风格 skill 与总纲冲突时按风格走且不越过门禁
- **涉及文件**：skills-local/canvas-studio-creation/{SKILL.md, references/×7} / skills/canvas-studio-creation/（同步产物）/ tests/{skill-catalog,skill}.test.mjs

#### CV-122 · character_sheet 去 splitegrid 依赖：四视图拼图整图作唯一锚点
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「风格映射早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：用户跑片报 `image2splitegrid` 笼统 500（Drama 后端已知特征），引发「切分 API 是否该存在」讨论。核查结论：① 端点真实存在（实测空参 200），本次 500 是该拼图输入的特定问题；② 但上游官方资料（3D 动画 skill STEP 3「character cards should be a 16:9 production reference sheet…clear readable labels」+ T8 官方案例「常驻参考板」+ H3 ref-en.txt 一 Subject 一图语法）**支持整图直接作参考**——切分是 WL 适配器自创的工程化路径，非官方要求。按用户方案改造：generate.ts 砍掉切分+逐片下载/上传整段（~60 行），资产卡锚点 = 拼图整图单节点，结果新增 `filename` 字段（拼图 Drama 名，直接作 image_generate / video_composite 的 filenames）；工具 description / 渲染文案 / 输出 schema 同步；host-tools `renderCharacterSheetResult` 改单锚点文案。参考预算反而更省（逐镜从「正面+全身 2 张」变「拼图 1 张」）。`image2splitegrid` 端点保留给 storyboard_split。skill 侧同步：consistency.md / 总纲第 5/6 步 / shot-format.md「锚点分图」表述全部改「锚点拼图」。测试 character-sheet.test.mjs 更新（不再调 splitegrid 断言 + 锚点单节点断言）。连锁收益：本次 500 整类消失。风险与防线：整图参考的「分屏/特征平均化」伪影风险靠 lockedPrompt 逐字节复用对冲，跑片验收确认
- **涉及文件**：src/generate.ts / src/host-tools.ts / tests/character-sheet.test.mjs / skills-local/canvas-studio-creation/{SKILL.md, references/consistency.md, references/shot-format.md} / skills/（同步产物）

#### CV-126 · 音乐先行（Master Audio First）工作流

- **状态**：拟立项·待拍板（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：长视频配乐目前是「视频先行、第 10 步才贴 BGM」，与官方规范（项目已接入的 `music-video-subtitle-generator` L63/L76/L164/L174/L191）相反——官方要求先锁一条主音频再按拍拆镜。方案见 [archive/music-first-workflow-plan.md](archive/music-first-workflow-plan.md)：① 总纲新增第 2c 步「主音频锁定」（music_generation，duration=目标成片时长，分镜之前完成）；② 第 3 步分镜改为音乐驱动型的 2–5s 短镜 + 切点对齐 1/4–1/8 拍格（新增「拍点」列）；③ 第 9 步条件启用 `<Audio N>`（主音频作参考，跨镜音乐连续）；④ 第 10 步明确「不拉伸、循环仅兜底」；⑤ 新增分册 `references/audio-first.md`（触发条件判定 + 按拍规则 + Music3 caption 三段式 + 硬切纪律）。触发条件严格限定音乐驱动型（MV 字幕/品牌宣传/音乐视频/强节奏广告），讲解剧情类维持现状 7–10s，避免一刀切推高成本。配套代码分 P0–P4 五期，**P0 为纯 skill 文档、不依赖后端**；P2/P3 卡后端两个待确认问题（`filenames` 能否收 mp3 决定 `<Audio N>` 落地；是否启用 `generateAudio` 原生音轨决定要不要禁各镜独立音轨）。**状态：方案已出，等用户拍板后再动总纲**（2026-09-10 用户拍板：**降级** —— 后台暂无时间支持长音频 / 统一音轨能力，音乐先行暂不推进，改为先走 [音轨与视频合并路线](./av-timeline-plan.md)（CV-131）；本方案存档待后端就绪再启）
- **涉及文件**：已降级·待后台支持

#### CV-127 · 音乐提示词规范 skill + music_generation 工具增强（音频生成规划 A+B）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B4，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：承接 [audio-generation-plan.md](./audio-generation-plan.md) 阶段 A/B。① 新建 `music-prompt-writing` skill（skills-local 源 → sync 进 skills/）：薄主文 ~5KB 讲清能力边界（后端仅 text2music 7 参数，无 seed/reference/cover/repaint）、**duration 必须等于成片时长**、纯器乐默认路径（lyrics 留空 + language=unknown）、Caption 五步拼装（流派→乐器→音色→情感，BPM 不写进 caption）、Lyrics 结构标记纪律、参数取值边界表、抽卡策略；两个分册 `references/tag-dictionary.md`（117 标签：乐器 38 / 音色 7 / 流派 25+BPM / 情感 8 / 调性 27 / 综合风格 12 + 万能模板与组合速记）、`references/caption-lyrics-rules.md`（Caption 九维度与七原则、Lyrics 结构/人声/能量标记表、音节与分段技巧、纯器乐写法、AI 味五红旗、元数据边界「模型是参考不是执行」、输入控制总表标注后端未暴露项）。catalog 条目（prompting 分类 / hidden，与 h3-prompt-writing 等写作类一致）。② 工具增强（CV-125 实测暴露的 4 项）：`lyrics` 留空自动填 `[Instrumental]`（原传空串语义不明）、结果回显 `duration` / `bpm`（供分镜按拍拆镜与成片对齐；注释警示**响应 duration 是生成耗时而非音频时长**）、description 与参数描述加 skill 指针与取值边界、output schema 增两字段 + render 回显「规格: Ns / N BPM」。测试：新增 `tests/music-prompt-writing.test.mjs`（4 用例）、`tests/music-generation.test.mjs` 补默认 lyrics 与回显断言（共 365/365 绿）。（CV-127b 追加：**实测后端 txt2audio 存在偶发 500**——同参数一次 200 一次 500（`E minor`），且分两种形态：快失败 ~0.07s（请求没进队列=参数未被接受）与慢失败 ~8.6s（生成过程中崩溃，纯偶发），一律不给原因；`Em`/`E minor` 被拒而 `C major`/`Am`/`Emin` 可过，无稳定规律可教给 agent。故 generateMusic 加自愈：快失败摘非核心字段（keyscale→timesignature→bpm）重试，慢失败原样重试，最多 3 次（纯函数 planMusicRetry，4 个新用例）；结果回 `degradedFields` / `attempts`，render 显式警告「该参数未生效，不要声称已按它生成」——这是「不让智能体产生错觉」的关键；显式传空 lyrics 也按纯器乐兜住（原 `??` 只兜 undefined）；节点 generationPrompt 改记最终生效参数。skill 主文加「软提示铁律」+ 分册写明元数据可能被整条拒绝。371/371 绿；**真后端 E2E 用原出错参数（keyscale=Em + lyrics=""）已能自愈出音频，16.6s，degradedFields=[keyscale]**）。**待桌面验收**：对话里让 agent 生成 BGM，看是否加载 music-prompt-writing、lyrics 是否 [Instrumental]、结果是否回显规格
- **涉及文件**：skills-local/music-prompt-writing/{SKILL.md,references/*.md} / src/{skill-catalog,generate,host-tools}.ts / tests/{music-prompt-writing,music-generation}.test.mjs / skills/（同步产物）

#### CV-128 · 画布音频节点显示 + 就地播放（kind='audio' 独立成类，不再复用 video）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B4，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：用户要求音频节点在画布上可见且可播放。① 契约 `StudioCanvasNodeKind` 增 `'audio'`；② `projects.ts`：`isCanvasNode` 接受 audio，`normalizeCanvasDocument` 把 CV-125 时代以 `kind='video'+operationType='text-to-audio'` 落盘的遗留音频节点归位成 `audio`（纯函数 `migrateAudioNode`，单测）；③ client `CanvasNode` 渲染独立音频卡片（♪ 图标 + 标题 + 时长 + 波形条 + 播放/暂停按钮 + 进度条，全局单实例播放、卸载清理），double-click 仍开详情面板；④ `LayerPanel` 缩略图显示 ♪、`LayerDetailPanel` 加试听 `<audio controls>`、`canvas-actions.canDownloadNode` 支持 audio（扩展名 .mp3）、`Minimap.NODE_COLORS.audio`、`labels.KIND_LABEL.audio='音频'`+`OPERATION_LABELS['text-to-audio']='BGM 生成'`、`project-store.NODE_SIZE.audio=260×84`；⑤ `compose.collectClips` 仅收 `kind='video'` 天然排除 audio，mp3 不会被当一镜拼进成片；⑥ `styles.ts` 音频卡片 + 详情/图层样式。测试：`music-generation.test.mjs` kind 断言改 audio + 新增迁移单测（372/372 绿）。**待桌面验收**：生成 BGM 后画布出现音频卡片可点播、详情面板可试听、图层列表显示 ♪
- **涉及文件**：src/{contracts/canvas,projects,canvas-actions,generate}.ts / src/client/{canvas/CanvasNode,canvas/LayerPanel,canvas/LayerDetailPanel,canvas/Minimap,canvas/labels,project-store}.tsx/.ts / src/client/styles.ts / tests/music-generation.test.mjs

#### CV-129 · H3 官方音频通道按标准落地（audio reference / audio reuse / 原生音轨）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B4，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：依据用户「按 H3 官方标准实现，后端暂不支持也先补上」的拍板。官方规格（MiniMax H3 API reference + fal `minimax/h3/reference-to-video` + HF 汇总三源交叉核实）：参考音频 ≤3 段、单段 2–15s、**合计 ≤15s**、WAV/MP3、单段 ≤15MB、**不能作为唯一输入**（必须配图或视频）、帧模式(FLF)与参考模式(r2v)互斥、原生音频与视频**同一次推理**产出。落地：① 新建 `src/audio-reference.ts` 纯函数校验（`audioExtensionOf` / `validateH3AudioReferences` / `audioModeNotice`）；② 契约 `VideoRequest` 加 `audios` + `generateAudio`，`capabilityOf` 带音频一律走 multi-reference（**压过首尾帧语义**——否则「1 关键帧 + 1 音频」会被误判成 FLF）；③ drama 适配器音频落 `audio1..audio3`（延续 image1..image6 命名；**2026-09-10 后端更新已确认字段名就是 `audio1`–`audio3`**，无需改动）+ `generate_audio`；④ fal 适配器走 `reference_audio_urls`，新增 `toFalAudioDataUri`（**刻意不复用图片编码**——那条路径含 ffmpeg 压 JPEG，套音频会产出坏载荷）；⑤ 工具层 `video_generate` / `video_composite` 加 `audioRefs`（@ref 解析），IR 预检按 Ref2VA 并传 `audios` 计入 `<Audio N>` 标签上界；⑥ 生成层预检（时长优先取画布音频节点 duration、字节数读本地资产），不合规**生成前直接报错**；失败时把音频参数显式点出（避免笼统 500 被误读成参考图失效）；⑦ skill：h3-prompt-writing 补「音频参考的官方硬规格」，总纲 toolchain 更新 generateAudio/audioRefs 现状（generateAudio 由「占坑」改「已透传·缺省不发送」）。**关键决策（用户拍板）**：字段名取 `audio1..audio3`、原生音轨**默认不发送**。测试 +13 → 385/385 绿。**待桌面验收**：对某镜传参考音频 / 开原生音轨，看是否按官方规格预检、被拒时是否明确提示后端未开放
- **涉及文件**：src/audio-reference.ts / src/providers/{types,capability,drama,fal,reference}.ts / src/{generate,host-tools}.ts / skills-local/{h3-prompt-writing,canvas-studio-creation} / tests/{audio-reference,video-provider-drama,video-provider-fal-refs}.test.mjs

#### CV-130 · 画布音频体验四件套（生成后即时刷新 / 歌词上画布 / 可拖进度条 / 双击播放器窗口）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B4，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：① **「生成音频后画布不刷新」根因**——`src/asset-capture.ts` 的 `STUDIO_TOOL_KINDS` 是「工具能否上画布」的**唯一白名单**，`music_generation` 从未登记 → `tool/call` 不建 start → `tool/result` 的 update 在 conversationEvents 里找不到挂载点 → `reloadCanvas` 永不触发（产物其实已写进 canvas.json，只是画布不知道，要切窗口/重开项目才看见）。与当年 `character_generate` 漏登记同一类 bug。修：白名单补 `music_generation: 'audio'` + `NODE_SIZE_PENDING.audio` + 2 个防回弹用例（白名单命中 / 结算确实触发 reloadCanvas，且走媒体分支而非 workflow 分支）。② **歌词上画布**——节点契约新增 `lyrics`（值 = 实际提交给后端的 `lyrics_prompt`），`generateMusic` 写生效歌词、`MusicResult` 回显、render 加「歌词已随节点上画布，双击看全文」；画布音频卡片加歌词摘要行（取首个非结构标记行；`[Instrumental]` 渲染成「纯器乐 · 无歌词」，有词/无词都占位 → 卡片高度不跳动），详情面板加歌词全文（限高可滚动）。`INSTRUMENTAL_LYRICS` 由 Host 的 `generate.ts` 上移到共享契约（客户端也要靠它区分「纯器乐」与「真歌词」），Host 侧转出保持既有导入面。③ **可拖进度条**——画布卡片进度条改 pointer capture seek（命中区 4px→14px、`stopPropagation` 防止被当成拖拽节点、`seekingRef` 防止 timeupdate 把位置回拽）。④ **双击开播放器窗口**——新建 `AudioPlayerModal`（与 `VideoPlayerModal` 同构：自绘控制条 + 可拖进度 + 当前/总时长 + 音量/静音 + Escape 关闭 + 点舞台切播放），舞台区把画面让给**歌词**（有词逐行铺开可滚动、`[Verse]` 类结构标记弱化显示；纯器乐时走波形动画），歌词区点击不切播放（避免划选/复制误触）；`StudioFrame` 的播放浮层按 `kind` 分派，hover 素材卡点击也进播放器。⑤ 尺寸防漂移——`AUDIO_NODE_WIDTH/HEIGHT` 提为契约常量（Host 落盘 / client `NODE_SIZE` / 占位节点三处同源，此前 260×84 是两边手写），`migrateAudioNode` 把历史 84 高音频节点抬到 116（音频节点没有 resize 手柄，尺寸偏小不可能是用户意图）。⑥ skill——`music-prompt-writing` 增「歌词要『交出去』——它会落到画布上」节：写完整成品歌词、改词必须重新调 `music_generation`、纯器乐走默认路径、给出验收判据（返回带 `lyrics` 字段 + 卡片摘要行显示的是要的那句）。验证链全绿：tsdown ✓ / tsc 双端 ✓ / sync ✓ / test:smoke **390/390**（+5）✓ / verify:loader ✓。**待桌面验收**：让 agent 生成一首带歌词的歌 → 卡片摘要行出现歌词首行、双击出播放器可拖进度看全文；纯器乐显示「纯器乐 · 无歌词」；音频生成本身不再需要切窗口才出现
- **涉及文件**：src/asset-capture.ts / src/contracts/canvas.ts / src/{generate,host-tools,projects}.ts / src/client/{index,project-store,StudioFrame,styles}.ts(x) / src/client/canvas/{CanvasNode,LayerDetailPanel,AudioPlayerModal}.tsx / skills-local/music-prompt-writing/SKILL.md（+ skills/ 同步产物） / tests/{asset-capture,music-generation}.test.mjs

#### CV-131 · 音视频统一时间轴 + BGM 时长对齐（音轨与视频合并路线）

- **状态**：🚩 已立项·待启动（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：用户拍板——音乐先行（CV-126）降级（后台无时间支持长音频 / 统一音轨），**先走「音轨与视频合并」**（先出视频 → 生成 BGM → amix 混音）。核实结论：**目前没有统一时间轴**，只有 5 个分散机制——① 目标总时长 `targetDuration`（`contracts/project.ts:102`，仅经 `plan-prompt.ts:45-51` 注入 prompt 推镜头数）；② 分镜表「时长」列（**纯文本**写在分镜卡正文，`host-tools.ts:404`）；③ 逐镜 `duration` 参数（agent 手填，`clampDuration` 钳 1–15）；④ 节点 `duration`（`generate.ts:1314/1330/1386` 存的是**请求值**）；⑤ 成片真实时长（`compose.ts:351` ffmpeg 探测，全链唯一真实数据，但拿到时已晚）。**四个断点**：① 分镜表之和 vs 目标总时长只有 skill 自检条款、无工程校验；② **请求时长 vs 模型真实产出从不比对**（`parseFfmpegDuration` 只被 `compose.ts:330/351`、`video-frames.ts:102`、`video-style.ts:147` 调用，**生成主路径 `generate.ts` 完全没接**）→ 画布/`list_shots` 显示的时长可能一直是错的；③ 成片时长 vs BGM 时长无守卫；④ 时间线无时间刻度（= 已挂的 CV-007，D2 延后）。**死结**：BGM 时长必须等于成片时长，而成片真实时长合成前不可知，现只能拿分镜表声明之和估。**方案**：路线 A 声明值驱动（结构化时间轴指导生成，一次成型，但把成败押在「模型守时」上）/ 路线 B 真实值驱动（先合成无声成片 → 探测真实时长 → 生成等长 BGM → 二次合成，**数据硬对齐、不依赖模型守时**，零件全都有）/ 推荐 **B 为主 + A 为辅**。**第一步必做**：实测 H3 对 `duration` 的遵守度（音频侧已实测 ±0.03s，**视频侧从未测过**——决定路线 A 是否可信）。P0（真实时长探测接入生成路径）与 P1（守时实测）不依赖拍板方向，可立即做。详见 [av-timeline-plan.md](./av-timeline-plan.md)
- **涉及文件**：docs/av-timeline-plan.md

#### CV-132 · 视频生成模式选择：从「图片数量」改为「图片语义」驱动

- **状态**：🚩 方案已定稿·待实施（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：用户观察——只给一张角色参考图时，编排把它当**首帧**直接生成视频，于是参考图本身出现在成片里；用户给出的正确形态是「参考图 →（`image_generate` 据此出关键帧）→ 关键帧 →（`video_generate` 首帧）→ 视频」。核实结论：判定入口 `capabilityOf`（`src/providers/capability.ts:42`）**只看图片数量**，入参 `CapabilityInput` 只声明 `filename` / `filenames` / `audioRefs`（同文件 `:17-26`）。**三处硬伤**：① **单图 = 首帧，从不问语义**——同一张定妆照走 `video_generate(filename)` 当首帧（视频 0.00 秒就是它本人），走 `video_composite(filenames=[1 张])` 当参考（→ `ref2va`，官方 r2v），两个入口语义完全相反，而分界线只是「调用了哪个工具」；工具描述还在**反向引导**（`filename` 说明原文即「用作视频首帧」）。② **`referenceRole` 字段存在但生成链路零消费**——`contracts/canvas.ts:161` 定义 `referenceRole?: 'image'\|'character'\|'style'\|'frame'`，注释明写「**决定 agent 选用哪个生成工具与强度**（Runway 式分类）」，详情面板有选择器（`LayerDetailPanel.tsx:306`）、节点有徽标（`CanvasNode.tsx:589`）、`list_references` 也把 role 报给模型（`host-tools.ts:849`），但 `capabilityOf` 的入参里根本没有 role。③ **单图分支自相矛盾**——`capabilityOf:50` 判 `multi-reference`（→ `ref2va`），H3 IR 预检判 **`I2VA`**（`host-tools.ts:986`），工具描述则完全没写 1 张的分支：agent 按 Ref2VA 写 IR 会被 I2VA 预检拦下，按 I2VA 写则预检通过但请求被送到 `ref2va`，**两边必有一边是错的**。**现状只覆盖一半**：总纲第 5 步（逐镜出图）/ 6b（关键帧审批门禁）/ 9 步（`SKILL.md:82`「参考组合优先——默认 `video_composite` 多参考 Ref2VA，都不适用才退 `video_generate`」）本已要求关键帧先行，但**零工程约束**（直接 `video_generate(filename=参考图)` 不报错不告警）+ 工具描述反向引导 + 单图最易短路 = 「纪律靠文档、无工程兜底」，与 CV-119 之前的状态同类。**方案候选**：**D** 修 §③ 口径不一致（必做，明确 bug，与方向之争无关）/ **A** 角色驱动（`CapabilityInput` 加 `roles`，单图 + `role ∈ {character,style,image}` 判 `multi-reference`，推荐作主方案）/ **B** 预检拦截（`filename` 对应节点 role ≠ `frame` 且非 `extract_last_frame` 产物 → 直接报错，宜作严格模式开关）/ **C** 流程编排（「参考图 → 关键帧」升为硬步骤 + 缺关键帧自动补一步 `image_generate`，并入 CV-131 批次）。**方案定稿（2026-09-10 下午，用户三问已答）**：用户拍板 ① 分派按图是什么——**关键帧走 I2VA、参考图走 Ref2VA**；② **保留后门**（「给一张图生成从这张图开始的后面 10 秒」）；③ **自动补一步**（甚至可直接复制一遍）。**新增第 4 处硬伤**：两个工具描述对 role 的期待**正好相反**——`video_generate`（`:886`）说「role=**frame** 的参考即首帧图」，`video_composite`（`:942`）说「role=**character/image** 的参考即可用」，而缺省 role 就是 `image`（`:849`）→ 描述互斥、实现谁都没读。**用途能否自动判断（用户问题①）**：能，但分层——**L1 显式声明**（`referenceRole` / 新增 `intent`）/ **L2 来源溯源**（节点 `toolName`：`extract_last_frame`→必为帧、`character_sheet`/`character_generate`→必为角色锚点、`storyboard_*`→帧、`style_transfer`→风格，画布内产物近乎 100% 可判）/ **L3 血缘**（`sourceIds`）/ **L4 语义判断**（由 agent 读 prompt 与对话）/ **L5 安全默认**；**但 L2 恰好看不到用户新上传/新贴的图**（`origin='manual'` 与对话贴图旁路落卡的 role 缺省都是 `image`）——**这正是 bug 现场**。**定稿方案：关键帧归一化（Keyframe Normalization）**——不问「该用 I2VA 还是 Ref2VA」，而问「画布上有没有明确的关键帧」：没有就先补一个（§9 的 `promote-copy` 复制 / `promote-generate` 重画，由意图决定），有了就一律 I2VA。归一化后「参考图被当第 0 帧」在**结构上不可能发生**（失败代价不对称：误判 I2VA = 参考图烙进成片=事故；误判 Ref2VA = 仅首帧未锁定=软失败 → 默认必偏 Ref2VA）。**后门（问题②）**：不新增晦涩参数，而是走「copy 成关键帧 + I2VA」，进入 I2VA 的三条合法路径（role=`frame` / L2 溯源为帧 / 显式 `intent='start-frame'`）之外**不再隐式当首帧**，改为报错 + 修复指引。**自动补步（问题③）**：用户提的「直接复制一遍」**是最优解之一**——「从这张图开始」的场景下用户给的图**就是**他要的起点，重画会改变它，复制零成本零失真；**技术零新增依赖**（`image_generate` 已原生支持参考图输入 `host-tools.ts:563`）。配套四要求：补出的关键帧**必须可见**（落画布）/ **必须告知**（结果回显）/ **走 6b 审批门禁** / **可关闭**。实施顺序：**P1** 修口径 + 首帧入口收紧 + 角色驱动判定（bug 级、与方向无关）→ **P2** 归一化 + `intent` 参数 → **P3** 总纲同步。详见 [video-mode-selection-plan.md](./video-mode-selection-plan.md)
- **涉及文件**：docs/video-mode-selection-plan.md

#### CV-133 · 生成请求的超时配置被 undici 300s 隐形上限架空（配置失效）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B5，依据锚点见台账 §19.1/§19.2）。

- **状态**：✅ 已修复·待验收（CV-135 落地）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：由 CV-131 的「`duration=10` 疑似打挂后端」追出，**结论历经三次修正**（打挂后端 → 探针超时 → 后台在测试 + 客户端隐形上限）。**核心**：Node 内置 `fetch`（undici）的 dispatcher 默认 `headersTimeout = bodyTimeout = 300s`，且**先于 `AbortSignal` 触发、与之无关** → `DRAMA_TIMEOUT_MS = { image: 360_000, video: 600_000, text: 180_000 }`（`generate.ts:203`）里 image / video **两档都超过 300s，实际不可达**，有效上限恒为 300s；叠加 `dramaPost` 失败**自动重试一次**（`:359-377`）→ 单次生成最坏 **300s + 300s = 10 分钟**才失败，且报错文案「Drama Backend 连接失败（已重试一次）」会把人误导到「后端不可达」。**直接后果**：`video_composite` 默认时长就是 **10s**（`host-tools.ts:947`），而 10s 推理在负载期已 >301s → **当前「随机失败」的最可能来源**。**证据链**：① 探针三次失败 `wallMs` 精确 = **301.0 / 301.1 / 301.2s**，错误码 **`UND_ERR_HEADERS_TIMEOUT`**（undici 专有；而探针 `TIMEOUT_MS` 实为 900s，**从未触发**）；② 错误码是「响应头超时」而非「连接错误」→ 连接已建立、是客户端先放弃；③ **本地复现**：起「只接不回响应头」的服务器，`AbortSignal.timeout(2000)` 抛「The operation was aborted due to timeout」且**无** `UND_ERR_*` → 证明那一刀来自 undici 而非我们的信号；④ undici 官方文档 `headersTimeout / bodyTimeout Defaults to 300 seconds`。**修法候选**：① 自定义 dispatcher（`undici` 当前**不可 require**，需引依赖）；② 该 POST 改走 `node:http`（零依赖，**本探针已采用**）；③ 承认 300s 为正式上限，改短超时 + 明确文案。**已撤回**：原「后端单通道串行 + 客户端超时不取消后端任务 → 假死 20 分钟」推断——`/health` 长时间不响应的真相是**后台当时在测试**（用户确认）。详见 [av-timeline-plan.md](./av-timeline-plan.md) §4.4 / §5(P0-A)
- **涉及文件**：src/generate.ts / canvas-studio/scripts/h3-duration-probe.mjs

#### CV-134 · 对齐后端 0.2.8「全能参考」扩容（image 6→9 / 新增 video1..video3 / 参考文件总数 ≤12）

- **状态**：🚩 已立项·待拍板（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：后端 2026-09-10 更新——`image2videoref2va` 参考图扩到 **`image1`–`image9`**，新增 **`video1`–`video3`（参考视频：驱动动作 / 运镜 / 节奏，画面不复用，且其自带音轨计入音频 ≤15s 预算）** 与 **`audio1`–`audio3`**（字段名与我们早已落的一致 → **C 音频通道由「后端未开放」正式转正**），单次参考文件总数 **≤12**，输出 24fps。**需做三件**：① **图片上限 6→9**（`providers/drama.ts:71` 的 `sliceToMax(images, 6)`）——该「6」在**四处以上**被引用（`types.ts:158` 注释、`host-tools.ts:942/945` 工具描述、`skills-local/…/toolchain.md:22,43`、`shot-format.md:22`、`SKILL.md:82`、`tests/video-provider-drama.test.mjs:105`、`tests/video-provider-fal-refs.test.mjs:197`、`docs/api.md`、`docs/canvas-studio-api-usage.md` 五处），**属「四处同改」型改动，须先列清单再动**，否则必漂移；② **video1..video3 参考视频通道**——目前**完全未接线**（契约无 `videos`、工具无 `videoRefs`、skill 未写用法），它是「参考上一镜动作/运镜保持连贯」的官方解法，价值高，可复用 audios 的落地范式；③ **参考文件总数 ≤12 的预检**（图 + 视频 + 音频合计，现无任何校验）。**另有两项待确认**（已在 api.md 标注 ⚠️）：`aspect` 枚举去掉 `9:16`（我们竖屏仍硬传 `'9:16'`，`providers/drama.ts:37`）→ 竖屏该传什么？响应 `duration` 是否又是「生成耗时」（示例：请求 5 / 响应 8.50）→ 不可当视频长度消费
- **涉及文件**：docs/api.md / src/providers/drama.ts / src/host-tools.ts / skills-local/canvas-studio-creation/ / tests/video-provider-*.test.mjs

#### CV-135 · 长请求传输层：把 Node 内置 fetch 的隐形 300s 上限抬到 900s（= CV-133 的落地修法）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B5，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：undici 的 `headersTimeout = bodyTimeout = 300s` 且**先于 AbortSignal 触发**，使 `DRAMA_TIMEOUT_MS` 的 image(360s) / video(600s) 两档不可达、有效上限恒 300s。**方案取舍（用户拍板「尽量干净、上限 900s」，三选一）**：① 引入 `undici` 依赖自建 Agent ❌（会被打进 Electron 插件产物）；② 全仓改走 `node:http` ❌（**fetch 同时是测试缝**——10 个测试文件打桩 `globalThis.fetch`，替换即集体失效）；③ ✅ **按请求注入 dispatcher** —— Node 的 fetch 接受非标准 `init.dispatcher`，为单次请求指定独立 Agent：零依赖、**不动全局**（健康探针 / 资产下载 / fal 全不受影响）、且**仍然调用 `globalThis.fetch`** → 现有打桩测试零改动。落地：新增 `src/long-request.ts`（`LONG_REQUEST_TIMEOUT_MS = 900_000`）——从 undici 全局 dispatcher 的 well-known symbol 借到 Agent 构造器造实例（Node 不暴露 undici 模块，`import('undici')` 报 ERR_MODULE_NOT_FOUND），取不到时**防御式退回** fetch 默认并告警一次，**绝不阻断生成**；`dramaPost` 仅在本次请求上注入。**顺带修掉重试放大**：本地超时不再进 `catch` 重试分支（原来超时也重试 → video 档最坏 **20 分钟**才报错），改为立刻抛「N 秒内未返回结果（已放弃重试）」；502/503/504 的一次性重试保持不变。**不变量**：`DRAMA_TIMEOUT_MS` 每档必须**严格小于**传输层上限（单测断言）。测试 `tests/long-request.test.mjs` 3 用例：不变量 / dispatcher 契约（可取到 + 按 ms 记忆化 + 不等于全局实例）/ **行为实证**（loopback 起「2s 后才发响应头」的服务器：收紧到 500ms 的 dispatcher 必须被 `UND_ERR_HEADERS_TIMEOUT` 掐断，同一端点不传 dispatcher 的对照必须成功 → 证明该参数确实决定上限，而不是只断言对象长得对）。验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **393/393**（+3）✓ / verify:loader ✓
- **涉及文件**：src/long-request.ts（新）/ src/generate.ts / tests/long-request.test.mjs（新）

#### CV-136 · 视频画幅收敛为 16:9 / 9:16 两档（去掉 1:1）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B5，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：此前 `VideoAspectRatio` 三档、视频工具 enum 也含 `1:1`，而 Drama 后端只认两档 → 用户选 1:1 会被**静默降级成 16:9**（「参数没生效却不报错」的误导型行为，与 CV-127b 立下的诚实回显原则相悖）。用户拍板：「竖屏就是 9:16，甚至可以只剩 9:16 和 16:9 两种」。改动：① `VideoAspectRatio` 收窄为 `'16:9' \| '9:16'`（`providers/types.ts`）；② `videoRequestOf` 去掉 1:1 分支，非 9:16 一律落 16:9（历史节点重放 `generationPrompt` 时带的 `1:1` 同样兜住，不把非法值发给后端）；③ `video_generate` / `video_composite` 的 `aspectRatio` enum 去掉 `1:1`，描述写明「只有横屏 16:9 与竖屏 9:16 两档」；**方形 1:1 只保留在图片类工具**（image_generate / character_generate / inpaint / storyboard_generate / style_transfer）。同步清理四处过期表述：`dramaAspect`（保留作运行时兜底并改注释）、fal 头注释与画幅分支注释、`plan-prompt.ts` 的画幅提示语。**连带结案**：api.md 里「0.2.8 枚举无 9:16、竖屏该怎么传」的 ⚠️ 待确认 —— **竖屏直接传 `9:16` 已确认可用**。验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **393/393** ✓ / verify:loader ✓
- **涉及文件**：src/providers/{types,drama,fal}.ts / src/generate.ts / src/host-tools.ts / src/plan-prompt.ts / docs/api.md

#### CV-137 · 上传端点统一（uploadimage 已下线 404 → 切到 POST /api/v1/generate/upload）+ 上传链路实测校准
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B5，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：用户提示「所有以文件名为入参的接口都要先上传拿名字再填参数，接口用 `/api/v1/generate/upload`，自己测一下并更新文档」。**实测查出 P0 破口**：旧的 `/api/v1/generate/uploadimage` **已从后端路由表移除**——对图片/视频/音频任何文件均返回 `404 {"detail":"Not Found"}`，`openapi.json` 的 22 条路径里含 upload 的只剩 `POST /api/v1/generate/upload`（`summary: Upload File`，请求体仅一个必填 `file`）。**意味着改造前整条上传链路（P8 本地上传 / 视频抽帧帧图 / promoteAssetFile / 参考图上传工具）全部 404 失效**——这是必须立刻修的破口。**改动**：① `src/config.ts` 端点常量 `uploadimage` → `upload`（附注释写死「旧端点已下线、不要再改回去」）；② `uploadBytesToDrama` 改走新端点、错误文案从「参考图上传失败」改为「文件上传失败」（不再只服务图片），并给 404 单独一条定位提示（「后端未注册该端点，请确认 Drama Backend 版本」），响应解析改为**优先取 `name`**（实测结构）再兼容 `filename` / `data.*`；③ 测试桩同步（`video-style` / `character-sheet` 的 `/generate/uploadimage` 匹配改为 `/generate/upload`）；④ 新增防回弹契约测试 `tests/upload-endpoint.test.mjs`（4 用例：端点常量且**不得**再出现 uploadimage / 请求形态＝form-data 字段 `file` + 唯一安全名 `ref-<8位uuid>.<ext>` + 不写死 Content-Type / 响应四种形态解析 / 404·500·缺字段的中文错误）。**实测结论（写进 api.md 0.2.9）**：① 三种文件类型返回结构一致 `{name, subfolder, type}`；② **耗时随体积线性 ≈9.6ms/KB（≈100KB/s），不存在 1MB 悬崖** → 旧文档「>1MB 触发 Starlette 溢写、耗时陡增」**证伪**（当年「1.6MB≈14s」正是 1.6MB÷100KB/s 的传输时间；实测 105KB/293KB/577KB/872KB/1.21MB → 0.21/2.85/5.48/8.35/12.1s）；③ **标准流程端到端实证**：上传 `tiny.png` → `image2vl.image` 返回「纯红色背景图片」（证明后端真读到字节）、上传 png+mp4+mp3 → `ref2va` 的 `image1`+`video1`+`audio1` 同发成功产出 `MiniMax_H3_00290_.mp4`（127.1s，**C 音频通道句柄首次走通**）；④ 新坑：`/view?filename=` **只对生成产物有效**（200），对上传文件回读 500，不能拿它校验上传；⑤ 重名后端加 ` (1)` 后缀（`big (1).png`）→ 唯一安全名约定必须保持。验证链全绿：client tsc ✓ / tsdown ✓ / host tsc ✓ / client dts ✓ / verify:loader ✓ / test:smoke **397/397**（+4）✓
- **涉及文件**：src/config.ts / src/generate.ts / docs/api.md / docs/canvas-studio-api-usage.md / docs/canvas-studio-tools.md / tests/upload-endpoint.test.mjs（新）/ tests/{video-style,character-sheet}.test.mjs

#### CV-116 · 风格映射四处漂移（11 vs 8）+ 未命中选项被整个吞掉
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「风格映射早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：CV-109 把总纲风格预设扩到 11 类，但 UI `STYLE_DEMO_MAP`（question-capture.tsx:22）仍 8 对、catalog `demo` 字段 8 条、assets/style-demos GIF 8 个。真正严重的不是缺 GIF——渲染时未命中 MAP 的选项被 `return null` **整个丢弃，用户根本选不到该风格**。修复：① 从 T8 仓库 `minimax-h3-prompt-skill-T8/catalog/community-skills/` 取回街采/惊吓两个 preview.gif 入 assets/style-demos（与现有 8 个同源同字节），catalog 补 `demo` 字段；② MAP 补到 11 对；③ **GIF 存在性改由 catalog `demo` 字段单点判定**（`getSkillEntry` 查全量含 hidden），缺失时渲染「预览制作中」降级占位卡而非丢弃卡片（新增 `csStyleDemoFallback`，16/9 同尺寸防布局跳动）；oriental-mythic 在 T8 无素材 → 走降级。client 首次引用根级 catalog，tsconfig.client.json include 已追加 `src/skill-catalog.ts`。验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **344/344**（+2）✓ / verify:loader ✓
- **涉及文件**：src/client/question-capture.tsx / src/client/styles.ts / src/skill-catalog.ts / assets/style-demos/（+2 GIF）/ tsconfig.client.json

#### CV-117 · catalog 一致性测试补反向断言
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「风格映射早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：原只断言「skills/ 每个 skill 都能取到条目」（防漏补表），删除或改名后 catalog 残留幽灵条目不会红（广场出现点不动的死卡）。新增反向断言：catalog 每条必须在 `MINIMAX_SKILL_NAMES` 中真实存在。负向验证已做：注入假条目 → 测试变红（fail 1），还原 → 8/8 绿
- **涉及文件**：tests/skill-catalog.test.mjs

#### CV-118 · hidden 拆生命周期语义
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「风格映射早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：`hidden?: boolean` 一个字段混了两种语义（技术类永久隐藏 vs 未就绪试跑）。新增 `stage?: 'ga' \| 'preview'`，三种组合各归其位：都不写 = 普通广场技能；只 hidden（无 stage）= 技术类永久隐藏（总纲 / 提示词技术，属分类维度）；hidden + preview = 试跑期（生命周期维度，就绪后删掉两字段即上线）。oriental-mythic 已标 preview。测试断言：stage 取值合法 + preview 必须 hidden + ga 不得 hidden
- **涉及文件**：src/skill-catalog.ts / tests/skill-catalog.test.mjs

#### CV-104 · C2 注入纪律（lockedPrompt 逐字节复用 + 资产卡覆盖）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「C1~C5一致性早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：① `list_references` 增 `assets` 输出（id/name/role/lockedPrompt/negativePrompt + 锚点分图 filename/url，节点 id 已翻译成可直接填 filenames 的 Drama 文件名；参考项带 `assetId`），渲染段「一致性资产卡」置于参考图之前，无卡时该段不渲染（旧项目零影响）；② `character_sheet` **同名卡整体覆盖**——`resolveAssetSlot`（同名复用原 id） + `ProjectRegistry.releaseAssetNodes`（摘掉不再属于该卡的旧锚点节点 `assetId`，避免旧分图冒充锚点），冻结描述写错的纠正路径 = 重调同名卡；③ 总纲 SKILL.md 新增「一致性资产卡与注入纪律」硬规矩三条（先建卡且 lockedPrompt 须经用户确认冻结 / 每镜 prompt 以 lockedPrompt 原样开头、视频侧 subject_definitions 逐字复用 + retention 标 fully_preserved / 取锚点先查 `list_references.assets`），并改造工作流第 4/5/6/9 步与「一致性要点」节；工具链表补 `character_sheet` 行，`character_generate` 标注为「只要立绘图、不建卡」。**按用户拍板走纯 skill 纪律**：不在 Host 生成链路强制前置 prompt（避免破坏 H3 六段式首段结构）。验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **286/286**（新增 4 用例）✓ / verify:loader ✓。**待验收**：桌面让 agent 出同一角色两个镜头，比对两镜 `generationPrompt` 的 SAME 块是否逐字节一致、参考图句柄是否同源；跨会话新对话仍能经 list_references 拿到锚点
- **涉及文件**：src/host-tools.ts / src/projects.ts / src/generate.ts / skills-local+skills/canvas-studio-creation/SKILL.md / tests/{asset,reference}.test.mjs

#### CV-108 · 镜位版本链与失效标注（返工片段不再混入成片）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B3，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：起因 = 用户验收一致性时发现「要求返工的镜头 + 返工后新出的镜头被一起合进成片」，agent 最后用 bash+ffmpeg 手写 concat 绕过。日志实证根因：① 6 个镜头各被重复生成 2 次（同参数），返工后又来一轮 → 画布 20+ 段；② `compose_video` 不传 clipIds 时 `defaultComposeClips` 收「全部视频节点」；③ agent 拿不到节点 id（生成工具只返回 url）；④ shotRefs 粒度不足（一张分镜卡挂多个子镜）当不了镜位主键。方案（用户拍板）：① 新增 `src/shot-versions.ts` 纯函数层（有效判定 / 输入指纹 / 取代规划 / 打标 / 恢复）；② 节点加 `shotVersion`/`supersededBy`/`supersedes`/`retired` 四字段；③ 三条建立通道 = 指纹相同自动取代（保守：无锚点拒绝判重）+ 工具 `replaces` 显式取代 + 画布右键作废恢复；④ 合成默认只收有效片段并返回「纳入 N 段、跳过 M 段」，新工具 `list_shots` 供 agent 拿 id；⑤ 成片也进版本链（重合成后旧成片自动失效但保留）；⑥ UI 灰显 + 虚线框 + 版本号/已失效角标。验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **318/318**（新增 11 用例）✓ / verify:loader ✓
- **涉及文件**：src/shot-versions.ts（新）/ src/contracts/canvas.ts / src/generate.ts / src/compose.ts / src/host-tools.ts / src/client/canvas/{CanvasNode,CanvasContextMenu}.tsx / src/client/{StudioFrame.tsx,styles.ts} / skills-local+skills/canvas-studio-creation/SKILL.md / tests/shot-versions.test.mjs（新）

#### CV-107 · C5 合成统一（调色 pass + BGM 淡入淡出）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「C1~C5一致性早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：① `compose.ts` 新增 `DEFAULT_COLOR_GRADE`（中性 eq 预设 `contrast=1.03:saturation=1.02`）+ `buildTranscodeArgs` 末位追加调色滤镜（治各镜色调漂移），`ComposeOptions.colorGrade` 支持 `false` 关闭 / 字符串覆盖 / 缺省默认；② `buildBgmFade`（淡入 1s + 淡出末 1s，时长不足只淡入）+ `buildAmixArgs` 第五参 `bgmDuration` 驱动 BGM 单轨贯穿淡入淡出；③ `compose_video` 工具新增 `colorGrade?: boolean`（默认开）；④ 总纲第 10 步 + 工具链表补 C5 兜底说明。**音效层遮切点未做**（方案 §4.6 已注明音频层另行立项，属独立 audio-first 工作流）。验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **307/307**（compose 测试 +4：调色 vf 拼接、buildBgmFade 三种边界、buildAmixArgs 淡入淡出、含 BGM 端到端）✓ / verify:loader ✓
- **涉及文件**：src/compose.ts / src/host-tools.ts / skills-local+skills/canvas-studio-creation/SKILL.md / tests/compose.test.mjs

#### CV-106 · C4 质检闭环（逐镜 VLM 自检 + 预算熔断）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「C1~C5一致性早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：① 新增 `src/quality-check.ts` —— `runShotQc`（调 image2vl 对单镜成片打分：判定 normalizeVerdict 中英容错 + 0–1 分 + 失败原因 + 建议；`qcBudget` 默认 2 次，耗尽返回 `escalate` 让 agent 上报用户仲裁）/ `writeQcNote`（落画布质检便签，`sourceIds` 指向被检镜，标题「质检 ✅/⚠️/❌」）/ `renderQcText`）；② Host 新工具 `qc_shot`（入参 `mediaUrl` + 可选 `baseline` 文本，写回被检节点 `qcVerdict`/`qcScore`/`qcAttempts`/`qcBudget`）；③ 节点新增 4 字段；④ 总纲 SKILL.md 第 9 步后新增「质检与重跑」流程（pass 进下镜、fail/warn 重跑且预算 −1、耗尽上报）。与 C2/C3 一致的纯 skill 纪律取向：Host 只暴露工具 + 硬预算，不替 agent 决定重跑哪些镜。验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **303/303**（新增 14 用例）✓ / verify:loader ✓
- **涉及文件**：src/quality-check.ts（新）/ src/host-tools.ts / src/contracts/canvas.ts / src/asset-capture.ts / skills-local+skills/canvas-studio-creation/SKILL.md / tests/quality-check.test.mjs（新）

#### CV-105 · C3 尾帧链（同场景连续镜头的像素级衔接）
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「C1~C5一致性早期」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：① 新增 `src/video-frames.ts` —— `extractLastFrame`（ffmpeg 探测时长 → `planLastFrameSeek` 内缩 0.05s 抽末帧 → 落项目 assets 目录 → 回传 Drama 取 filename → 落画布 image 节点，`isReference=true` / `referenceRole='frame'` / 血缘指向源视频），纯函数 `planLastFrameSeek` 可单测，`upload` 可注入（drama-api 不可达时仍能端到端自测）；② Host 新工具 `extract_last_frame`（入参 `videoUrl`，即 video_generate / video_composite 返回的 url），进 `asset-capture` 刷新白名单；③ 节点新增 `shotTransition?: 'chain' \| 'cut' \| 'bridge'`（v4 契约，缺省视 cut），`video_generate` / `video_composite` 新增同名可选参数并随节点落盘（重试原地更新一并保留）；④ 总纲 SKILL.md：分镜表加「衔接」列、第 3/9 步与一致性要点节写明 chain 镜必须先 `extract_last_frame` 取**真实末帧**作首帧（禁止用分镜图/关键帧代替）、cut 不链帧、bridge 走 FL2VA 首尾帧书挡。验证链全绿：tsdown ✓ / tsc 双端 ✓ / test:smoke **289/289**（新增 3 用例）✓ / verify:loader ✓。**待验收**：drama-api 恢复后，规划两段 chain 镜头 → 第二段首帧与第一段末帧一致（抽帧比对）；cut 镜头不链帧；`shotTransition` 落盘
- **涉及文件**：src/video-frames.ts（新）/ src/host-tools.ts / src/generate.ts / src/contracts/canvas.ts / src/asset-capture.ts / skills-local+skills/canvas-studio-creation/SKILL.md / tests/video-frames.test.mjs（新）

#### CV-093 · 技能广场隐藏前两个基础技能
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B2，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：用户要求「画布创作总纲」「H3 视频提示词」不在技能广场 / lobby 推荐横滚 / 分类角标中展示，但项目中仍可激活/使用/在「我的 Skill」中管理。实现：`SkillCatalogEntry.hidden?: boolean`；两基础技能标 `hidden: true`；新增 `VISIBLE_CATALOG`；`skillsByCategory` / `skillCountByCategory` / `recommendedSkills` 均基于可见子集；`SkillMarket` 顶栏/侧栏「全部」计数改为可见数；原 featured 两基础技能隐藏后，将「品牌宣传片」提为 featured 保证 lobby 横滚非空。`getSkillEntry` 仍查完整 `SKILL_CATALOG`，故已激活 hidden 技能在 mine 视图可见。
- **涉及文件**：src/skill-catalog.ts / client/SkillMarket.tsx / tests/skill-catalog.test.mjs

#### CV-175 · 视觉升维 DD-09 右栏（对话区）：a 守卫 + b 可收起 + c 会话头阶段 chip + d 输入区读数带 已落地，eg 待做（2026-09-21 由 §1 速览枚举补登为 §4 行）

- **状态**：进行中（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：视觉升维 DD-09 右栏（对话区）：a 守卫 + b 可收起 + c 会话头阶段 chip + d 输入区读数带 已落地，e~g 待做（2026-09-21 由 §1 速览枚举补登为 §4 行）
- **涉及文件**：见 §1 / DD-09
- **落地/验收**：2026-09-21 补登

#### CV-203 · image_generate 移除 negativePrompt 参数（代码 + skill + 文档收口
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B8，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：image_generate 移除 negativePrompt 参数（代码 + skill + 文档收口；后端 Krea2 Turbo / Z-Image 的 negative_prompt 结构性失效）
- **涉及文件**：src/host-tools.ts / src/generate.ts / 多个 skill / canvas-studio-tools.md / api.md
- **落地/验收**：2026-09-18 落地（详见 §8）

#### CV-207 · write_script 原地更新改进（多版文案合法，原地覆盖会砸掉它，属 CV-207 仍待拍板）

- **状态**：待拍板（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：write_script 原地更新改进（多版文案合法，原地覆盖会砸掉它，属 CV-207 仍待拍板）
- **涉及文件**：—
- **落地/验收**：待拍板

#### CV-208 · 用户上传参考图挂血缘

- **状态**：待拍板（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：`addImportNode` 恒 `sourceIds: []`，按用途挂创意 / 分镜卡（方案已写在血缘补全方案 §CV-208，2026-10-01 对账补录）
- **涉及文件**：[canvas-lineage-completion-plan.md](./canvas-lineage-completion-plan.md)（§CV-208）

#### CV-209 · H3 原生音轨成为多镜主声轨
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：drama.ts 显式透传 `generate_audio`（缺省不发、被拒由视频自愈摘字段重试）、skill 第 9 步强制 `generateAudio=true`；推翻 audio-acceptance-checklist 早期「后端未开放」结论（2026-10-01 对账补录）
- **涉及文件**：`src/providers/drama.ts` / `skills/canvas-studio-creation/SKILL.md`（第 9 步）/ `src/generate.ts` / `docs/audio-generation-plan.md`

#### CV-210 · 质检全景表收敛
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：（随 CV-240 批执行）：过程质检退出（不调 qc_shot / 不返工），全景表三行过程质检条目收敛为一行「仅项目完成时出质检报告」（2026-10-01 对账补录）
- **涉及文件**：`skills/canvas-studio-creation/SKILL.md` / `skills/canvas-studio-creation/references/consistency.md`

#### CV-211 · 出图后 QC 链（image2vl 逐字复述 → image_fix）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：因 VLM 对非拉丁文字识别不可靠，默认路径已切 CV-212；旧链保留为手动模式（2026-10-01 对账补录）
- **涉及文件**：`skills/canvas-studio-creation/references/prompt-writing.md`（§含文字图片的出图后 QC 链 / §与旧 CV-211 的兼容）/ `src/text-detection.ts`

#### CV-212 · 含文字 prompt 自动 image_fix 触发
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：（`text-detection.ts`：触发判定 + 修复 prompt 构造；CV-218 起修复 prompt 改原 prompt 直通）；`image_generate_withtxt` 不接本兜底（Qwen 特化，CV-270）
- **涉及文件**：`src/text-detection.ts` / `src/host-tools.ts` / `docs/api.md`（端点占用表）

#### CV-213 · 硬字幕烧录暂不开放

- **状态**：已降级（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：当前无烧录能力，`subtitle_burn` 占位工具承接降级路径、默认不开字幕（2026-10-01 对账补录）
- **涉及文件**：`src/skills/placeholder-tools.ts` / `docs/canvas-studio-tools.md` §D

#### CV-214 · VLM 输出不可当事实警告
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B9，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：image2vl / video2vl 工具描述写明非平凡出错率（节奏/质感、色号/细节易判错）与「只作辅助参考」纪律（2026-10-01 对账补录）
- **涉及文件**：`src/host-tools.ts`（image2vl / video2vl 描述）/ `docs/canvas-studio-tools.md`
#### CV-146 · music_generation / compose_video 的产物被本地…

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过（2026-09-11）** · 优先级 P0（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**`music_generation` / `compose_video` 的产物被本地 output schema 丢弃（4/4 + 2/2 全失败）**：两个工具的 output schema 都声明 `additionalProperties:false` 却漏了 CV-127b/140/143 新增字段 → 后端其实已把活干完（耗时 26–64s 说明真跑了），产物在返回给模型前被 schema 校验拦掉，BGM 与成片 100% 拿不到。**复核后修正根因细节**：① `compose_video` 用的是共享 `resultSchema`，漏 `audioComposition`；② `music_generation` 用的是**内联** schema，漏的不止 `declaredDuration` —— `bpm`/`lyrics`/`degradedFields`/`attempts` **共 5 个字段全缺**（内联 schema 与结果类型各自演化，无人对账）。**这是插件 bug，不是后端问题**。会话实证：47 次后端调用中这 6 次全部失败于本地校验。**修复**：`resultSchema` 补 `audioComposition`；`music_generation` 的内联 schema 提为具名常量 `musicResultSchema` 并补全字段；同时新增**编译期覆盖守卫**（`MusicSchemaCoverage` / `ComposeSchemaCoverage`）—— 结果类型新增字段而 schema 未跟上时 `tsc` 直接失败并点名缺失字段，已反向验证有效
  - **位置**：`src/host-tools.ts`（`resultSchema` / `musicResultSchema` / `ComposeToolResult` / 守卫类型）
  - **修法要点**：待真机验收：跑一次 `music_generation` + `compose_video` 确认产物不再被丢弃（并顺带验 `txt2audio`，其后端可用性至今未被验证过）

#### CV-094 · 创作任务里 skill 调度顺序错乱（会话复盘发现）

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**创作任务里 skill 调度顺序错乱（会话复盘发现）**：用户「生成一段折纸动画」的会话里，模型先凭直觉连问 3 轮 `ask_user_choice`（漏第①步形态题、把②时长+③画幅合并成一问、风格题**自造选项**而非预设两级追问），第 4 步才想起加载 `canvas-studio-creation`，**风格 skill 全程一次都没加载**（应选 `papercraft-stop-motion-explainer` / `paper-collage-explainer`）。后果：风格 → 上游 STEP 流程 → 预览 GIF 整条链路未触发，成片质量只靠模型即兴发挥。根因：总纲在 catalog 里的 `description` 是软约束（「凡涉及生成图片/视频…时使用」），模型可以选择晚加载甚至不加载。修复：① 把 `description` 改成硬指令——「第一个动作必须是调用 skill(name=canvas-studio-creation) 加载本规范，严格先于一切提问与工具调用，禁止凭直觉先行澄清」（243 字，未触发 500 字截断）；② 正文开头加「加载时机铁律」——若在任何提问/工具调用之后才读到本段，立即停止即兴流程并回到需求澄清第①步重来。纯文档改动（自研 skill，非上游），无代码
  - **位置**：`skills-local/canvas-studio-creation/SKILL.md` + `skills/` 同步副本

#### CV-089 · 画布选中/拖动视觉修正（用户多轮实测反馈）

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过（2026-10-13）** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：**画布选中/拖动视觉修正（用户多轮实测反馈）**：① 选中态像「蒙了一层蓝」；② **点选单张图拖动 → 其余全部节点被压暗（蒙一层）**；③ 视频/图片浮层元信息条（分辨率+时长）整行消失；④ 双击节点无反应（视频+图片同根因）；⑤ 节点无分辨率信息
  - **位置**：`styles.ts`、`CanvasSurface.tsx`、`CanvasNode.tsx`、`VideoPlayerModal.tsx`、`ImagePreviewModal.tsx`
  - **修法要点**：✅ 2026-09-03 落地：① 选中态改用 `--cs-accent` 实色描边 + 外光晕（原 `--dsw-alias-interactive-bg-active` 带透明度，叠大节点上像蒙层）；② **移除 dim 规则**——dim 错挂在 `data-dragging`（**节点拖动手势**）上，而 dim 的合理语义是「框选时区分命中/未命中」，语义接反；拖动时不再改任何节点不透明度，只给主拖节点 `csNodePrimary`（z-index:3 + 加粗描边）；③ 元信息条改**始终渲染**（未就绪显示 `— × —` / `加载中…`）；④ 双击失效根因 = pointerdown 立即 `setPointerCapture` 致 `mousedown/mouseup` 被 retarget 到容器，dblclick target 变容器、节点收不到；改为**首次移动才捕获** + 3px 拖拽阈值（顺带消灭「双击手抖→位移+空 undo+写盘」）；⑤ 分辨率角标（右下）+ 浮层元信息条；⑥ `.csNodeLinkHandle` 默认隐藏改 hover/选中才显；⑦ 删 `csNodeRing` 死元素。**编号纠正**：本条改动曾在代码注释里误用 CV-072/CV-073（已被「技能广场搜索 / 我的 Skill」占用），已全量改回 CV-089

#### CV-078 · 创作者社区 CTA 收尾卡（竞品 DA-9）

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过** · 优先级 P3（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：创作者社区 CTA 收尾卡（竞品 DA-9）
  - **位置**：`SkillMarket.tsx`
  - **修法要点**：✅ 2026-09-02 落地：网格末尾虚线框「加入创作者社区」卡 + 待接入角标

#### CV-077 · 未激活过滤 + 排序（竞品 DA-8）

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过（过滤通过；排序仍未做）** · 优先级 P3（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：未激活过滤 + 排序（竞品 DA-8）
  - **位置**：`SkillMarket.tsx`
  - **修法要点**：✅ 2026-09-02 落地：「仅显示未装载」checkbox 过滤；**排序未实现**（skill 少价值低，如需后续补）

#### CV-076 · H3 能力角标（竞品 DA-7）

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过** · 优先级 P3（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：H3 能力角标（竞品 DA-7）：真实信息（8/10 skill 基于 H3）
  - **位置**：`skill-catalog.ts`（`h3?`）、`SkillCard.tsx`
  - **修法要点**：✅ 2026-09-02 落地：卡片左上角 H3 badge + 详情弹窗同步展示

#### CV-074 · 官方精选分区（竞品 DA-5）

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过** · 优先级 P2（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：官方精选分区（竞品 DA-5）：`featured` 字段已有未消费
  - **位置**：`SkillMarket.tsx`、`SkillCarousel.tsx`
  - **修法要点**：✅ 2026-09-02 落地：「官方精选 / 其他技能 · N」两级分区（全部 + 无搜索 + 未勾过滤时生效，其余场景平铺）

#### CV-072 · 技能广场搜索（竞品 DA-3）

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：技能广场搜索（竞品 DA-3）
  - **位置**：`SkillMarket.tsx`
  - **修法要点**：✅ 2026-09-02 落地：header 搜索框，title/summary/name 子串过滤（大小写不敏感），与分类/过滤叠加

#### CV-070 · 技能卡动态预览（竞品 DA-1）

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：技能卡**动态预览**（竞品 DA-1）：竞品卡头图是 GIF 演示，我们静态渐变；`assets/style-demos/` 8 个 GIF 与 skill 同名**已就绪**
  - **位置**：`skill-catalog.ts`（`demo?`）、`SkillCard.tsx`、`styles.ts`
  - **修法要点**：✅ 2026-09-02 落地：catalog 加 `demo` 字段（8 技能）；SkillCard hover 懒注入 `<img>`（不 hover 不下载）；无 demo 回退静态渐变；测试守卫 demo GIF 文件真实存在

#### CV-068 · 主模型无视觉（qwen3.8-27b-mtp 等文本模型），agent 在生成…

> **〔2026-11-04 更正〕** 本条前提已过时：CV-435 起网关模型行声明 `input: [text, image]`，`read_image` 可直接读项目内本地图，现行口径见 `toolchain.md` §7；image2vl 降级为保底通道。原结论保留为历史记录。

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：主模型无视觉（qwen3.8-27b-mtp 等文本模型），agent 在生成「视觉预览」等中间产物后试图**直接读本地图片路径自查效果** → DSH 运行时把 png admit 成 image block 提交给模型，能力校验抛 `model does not declare image input`（2026-09-02 用户实测截图反馈，3 连错）。项目架构上视觉理解走专用工具（`upload_image` 拿 Drama 服务器 filename → `image2vl` 分析），该报错 = agent 绕过专用通道直接读图，SKILL.md 旧护栏（「不要用文件读取工具打开图片」）太轻未拦住
  - **位置**：~~`skills/canvas-studio-creation/SKILL.md:51`（弱护栏）~~、`host-tools.ts`（image2vl 描述）
  - **修法要点**：✅ 2026-09-02：SKILL.md 核心规则升级显式禁令（无视觉能力声明 + 禁止 file_path / 图片 URL / 内嵌引用 / 附件全部读图变体 + 产物 url 用途澄清「只给展示与 upload_image，非视觉输入」+ image2vl 唯一合规通道与前置步骤）；`image2vl` 工具 description 补同款护栏（工具级兜底）；+3 护栏守卫测试（175/175 绿）

#### CV-008 · 多选是半成品

- **状态**：（见 [STATUS.md](./STATUS.md) §2.1 索引表）

- **缺陷追踪（§2.1）**：状态 **已完成·桌面验收通过（2026-10-13）** · 优先级 P1（权威见 [STATUS.md](./STATUS.md) §2.1 索引表）
  - **问题**：多选是半成品：只能 ctrl 点选，**拖拽只移动被按下的单个节点**；无框选（组带动 children 经代码核实 moveNode 已实现，STATUS 原记载过时）
  - **位置**：`CanvasSurface.tsx`（Gesture）
  - **修法要点**：✅ 2026-09-02：① 多选整体拖拽——gesture 捕获全员起始位置（过滤组内成员防双重位移），snap 校正量均摊到全体；② 空白左键拖拽 = marquee 框选（Ctrl/Cmd 叠加，单击=清选；平移改由 Shift+左键/中键/滚轮承担），拖出容器取消而非误选；③ store moveNode 的组带动经核实已存在


#### CV-317 · skill 工具引用语义门禁 + 修 5 处 stale
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **详情**：既有 5 道 skill 门禁全是**结构门禁**（文件在不在、名字合不合法、长度够不够），**不检查 skill 正文里引用的工具是否真的存在**。本条建立第一道语义对账门禁 `tests/skill-tool-refs.test.mjs`：① 从 `src/host-tools.ts` + `src/skills/placeholder-tools.ts` 提取**真实注册工具表**；② 扫 `skills/**` 的 `.md/.txt/.yaml` 取 snake_case 词；③ 候选不在注册表 → 查豁免表 → 仍不在即红。豁免表按 6 组理由分类（上游 H3 IR 字段名 / 上游 Hub 工具名 / 已下线工具的历史记录 / 工具参数名 / 后端工作流标识 / 测试 fixture 空断言），**禁止无理由放行**。
- **顺带修的 5 处 stale**（门禁之外的存量缺陷）：总纲「提交即停手」与「放手跑」两处写「三个 submit 工具」（REQ-022 后只剩 `submit_keyframes_for_approval`）；总纲安全底线① 引用已下线的 `submit_screenplay`；`direct-street-interview-video` 与 `stage-startle-to-truce-encounter` 写「分镜/关键帧审批节奏」而分镜门已下线。
- **涉及文件**：`tests/skill-tool-refs.test.mjs`（新）、`skills/canvas-studio-creation/SKILL.md`、`skills/direct-street-interview-video/SKILL.md`、`skills/stage-startle-to-truce-encounter/SKILL.md`
- **落地·验收**：6 条断言全绿；**负向变异 2/2 真红**（注入幽灵工具名 `totally_ghost_tool_xyz` → 幽灵检测红；还原 → 全绿）。「豁免表自身不腐烂」断言开工至今触发 3 次，每次都抓到真腐烂（CV-318 删 skill 后 `guidance_scale` 无处出现、CV-321b 下沉后 `generate_audio` 无处出现），每次都已从豁免表移除 —— 证明该断言不是装饰。

#### CV-318 · 删除两个死 skill
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **详情**：`z-image-prompt-writing`（4,891 B）与 `qwen-image-edit-writing`（5,842 B）自 CV-192 / CV-189 起就被 `krea2-turbo-writing` / `krea2-edit-writing` 取代，运行时路由早已改指新条，**且 catalog 里两者的 summary 与取代者逐字相同**。判定为死条目，删除目录 + catalog 条目。
- **涉及文件**：`skills/z-image-prompt-writing/`、`skills/qwen-image-edit-writing/`（整目录）、`src/skill-catalog.ts`
- **落地·验收**：skill 数 23→21。核对 `minimax-skill.test.mjs` 的 `EXPECTED_NAMES`（只硬编码 9 个上游来源 skill）与 `skills-single-source.test.mjs` 的 `UPSTREAM_META`/`UPSTREAM_REFS` 均不含这两条，删除不影响任何既有断言。`docs/` 里的历史提及属归档记录，未动。

#### CV-319 · 能力槽位化（总纲不再点名 skill）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **详情**：总纲过去硬写「纯文生图 → 加载 `krea2-turbo-writing`」这类映射。新增一个知识型 skill 就必须改总纲 —— 这正是「放开用户上传后总纲必然过期」的机制。本条把映射移进 `references/toolchain.md` §**能力槽位绑定表**，总纲只写「先查绑定表加载对应 skill」。同时把总纲「核心规则」里的 **12 条平台事实**（两类 filename、同步/异步、画幅、`sourceUrls`/`shotRefs`、无视觉能力、附件转存、资产库 `lib:uuid`、产物 URL 用途、`image_fix` 分工）下沉到 `toolchain.md` §平台事实清单 —— 它们是平台契约不是创作纪律，且跟着后端版本走。
- **6 个槽位**：`video-prompt` / `image-t2i` / `image-edit` / `audio-music` / `audio-voice` / `camera-language`
- **涉及文件**：`skills/canvas-studio-creation/references/toolchain.md`、`skills/canvas-studio-creation/SKILL.md`、`tests/skill-slots.test.mjs`（新）
- **落地·验收**：7 条断言全绿。**负向变异 2/2 真红**：绑定表改指不存在的 `ghost-skill-not-exist` → 幽灵绑定检测红；只往总纲加一句 `加载 h3-prompt-writing` → 「总纲不得硬编码槽位 skill 名」红。注：首次变异用 `ghost_skill_xyz`（带下划线）导致整行解析失败、只测到「槽位空缺」而非幽灵检测，已换成合法 kebab 名重做。

#### CV-320 · 五类 skill 的角色声明规范化
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **详情**：原先只有 5 个 skill 在正文里显式声明角色，其余 16 个没有 —— **有声明的这 5 个是随手的，不是设计**。结果是「哪些是决策型、哪些是知识型」在正文里没有可判定的标记。统一了位置（frontmatter 之后第一节）与三要素（自己在轴上是什么、与总纲的分工边界、下级细则何时加载），并检查了另外 16 个：明显是决策型的补声明，明显是知识型的不补（避免形式化膨胀）。
- **涉及文件**：`skills/{bible-story-director,action-scene-director,direct-street-interview-video,stage-startle-to-truce-encounter,effect-test-runner}/SKILL.md`
- **落地·验收**：与 CV-317 同批验证；桌面验收见 §4.1。

#### CV-321 · 总纲骨架瘦身 + 上限双指标冻结
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **现状基线**：`SKILL.md` 21,323 B。「标准工作流」一节 9,898 B（47.0%，**353 字节/行**，模型能读、**人 review 不了**，而「review 时直接看 diff」是 `skill-expansion-spec.md §4` 的核心工程原则）。
- **改动 1（骨架瘦身）**：21,323 → **10,235 B（−52%）**。工作流 11 步各留一行 + 分册指针；「核心规则 13 条」→ 「安全协议 5 条」；入口分流下沉 `clarification.md`；分次写体验下沉 `screenplay.md`；`prompt-writing.md` 补齐三条降级骨架（总纲承诺的兑现）。**分册总量基本不变，变的是骨架与分册的分工。**
- **改动 2（上限冻结 · 关键）**：体积上限历史上被**上调三次**（`fa4c5fe8cb` 15KB → `fda88f5bbf` 20KB → `222976df7b` 21KB），证明绝对值上限对内容增长是无效约束。改为**双指标**：
  - 硬闸 **11 KB**（目标值 10 KB，当前 10,235 B，余量约 9%）；
  - **分册指针覆盖率 ≥ 50%**（实测 54.7%）—— **细则被写回骨架时它先于体积报警**，逼人下沉而不是上调。
  - 指标定义经实测校正：最初提的「>160 B 无指针行占比」**是反的**（旧骨架 61.1% 反而优于新骨架 85.8%，因为骨架化的正确做法就是把同段内容压成更密的长行，行变长 ≠ 细则变多），改用分册指针字节覆盖率后可区分（旧 36.9% / 新 54.7%）。
- **涉及文件**：`skills/canvas-studio-creation/SKILL.md`、`references/{toolchain,clarification,screenplay,prompt-writing}.md`、`tests/skill-catalog.test.mjs`
- **落地·验收**：`check` 全绿。**桌面验收必做**（这是本批风险最高的一项）：关键帧门仍能拦越序出图 / 第 9 步 Ref2VA 仍强制 ≥3 张 / C-16 条数纪律仍生效 / 放手跑仍一路放行 / **真机跑 3 个风格各一遍全程，对比改造前后成片**（风格知识是否被削弱只能这样验）。

#### CV-321 改动 1 · 十一个风格 skill 交出工作流

- **详情**：每个风格 skill **保留**风格知识（视觉语言、色彩、材质、构图、节奏、该风格的特殊约束、素材要求），**交出**简报→大纲→角色卡→分镜→出图→出片→成片的流程叙述、审批门、工具契约。每个加一句立场声明（措辞可微调，语义不得弱化）：「本 skill 只提供风格知识与该风格的特殊约束；流程、审批门禁与工具契约一律以 `canvas-studio-creation` 为准。」
- **体积对照**：`minimalist-product-ad` 32,312→7,400（−78%）、`papercraft-stop-motion` 22,853→6,287（−73%）、`paper-collage` 20,720→6,852（−67%）、`music-video-subtitle` 15,689→6,185（−61%）、`3d-animation` 14,803→7,338（−51%）、`brand-promo` 13,667→7,285（−47%）；3 个因加角色声明略增（`bible-story-director` +8% 等，决策型 skill 本就不该被削流程）。
- **顺带清掉 6 处自建 HITL 审批门**（co-op 首图确认、brand-promo 生成前确认卡、handdrawn 两处 H3 确认、bible-story description 里的「确认后再写」、action-scene「确认后再展开提示词」、oriental 引用已下线的剧本/分镜审批）。
- **知识保全自检**：以「载荷锚点法」逐条比对，英文锚点初报「丢失 60–90%」，逐条核对确认绝大多数是把英文换成了中文等价物（48/48 全部命中）；**查出 2 处真丢并已补回**（3d-animation 的 `language not specified` 对白语言口径、brand-promo 的 placeholder caveat）。
- **涉及文件**：`skills/` 下 11 个风格/机制 skill 的 `SKILL.md` + 各自 `references/**`
- **落地·验收**：`check` 全绿。**未做到**：5 个超大 skill 的「≤6 KB」目标只做到 3 个（brand-promo 7,285 / minimalist 7,400 / paper-collage 6,852 略超），取舍理由是**优先零知识丢失**（门禁阈值设在 12 KB，全部远低于门）；`handdrawn-live-video-generator` 仍 refs=0（6.7 KB 未超门，按最小一致改动未强拆）。

#### CV-322 · 渐进披露门禁 + 大文件拆解 + 撤下中文镜像
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **详情**：`skill-expansion-spec.md` §1.3 要求 SKILL.md 保持精简入口、细节放 `references/`，但 5 个 skill **既超 10 KB 又 `references/` 为空**，是全仓最严重的渐进披露违规。新建 `tests/skill-progressive-disclosure.test.mjs` 8 条断言：入口级体积上限 12 KB、**分册正文的引用也不得断链**（补 `minimax-skill.test.mjs` 只守 SKILL.md 的那一层）、不得引用已下线审批工具、不得自建 HITL 审批门、风格 skill 必须写立场声明、声明了 `references/` 却没有文件等于没声明。
- **拆解**：5 个违规 skill 拆出 **18 本 references**（minimalist 6 本、papercraft 5、paper-collage 4、music-video 4、brand-promo 4），按语义聚类而非机械切块。
- **撤下 8 个 `SKILL.cn.md`**：中文对照镜像是**手维护的第二份内容副本**，与本批消灭第二事实源的方向相反。CV-321b 改写 SKILL.md 后 8 个存量镜像**全部陈旧**（最大的 36,747 B vs 新 7,338 B），且仍写着已交出工作流的旧流程与自建 HITL 确认点 —— **人读到已废止的规则、机器读到新规则，两者对同一件事给相反答案**。留着已废弃的坏模式比没有镜像更危险。`docs/skill-expansion-spec.md` §2 已同步改为「撤下」，并加守卫防止它重新出现。
- **涉及文件**：`tests/skill-progressive-disclosure.test.mjs`（新）、5 个 skill 的 `SKILL.md` + 新增 18 本 `references/*.md`、`docs/skill-expansion-spec.md`、删除 8 个 `SKILL.cn.md`
- **落地·验收**：8 条全绿。**负向变异 2/2 真红**：注入 `先调用 submit_storyboard_for_approval 等用户确认后再生成视频` → 「已下线审批工具」+「自建 HITL 审批门」双红；注入英文变体 `ask_user_choice the user to confirm … do not generate until the user confirms` → 命中第二条并报出文件行号与原文；造一个 `SKILL.cn.md` 镜像 → 「第二事实源」红。

#### CV-323 · 激活集注入 system prompt
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **详情**：技能广场的「装载」是**纯 UI 概念**（`skills.json` + chips），与 skill 注册、与模型能否加载**完全无关** —— 注册是全局静态的，模型看到的是整份 catalog。于是有个说不出口的缺口：**用户在界面上替项目挑好的技能，模型不知道**；表现是用户勾选形同虚设、模型自己加载了用户也无从察觉。
- **做法**：新建 `src/active-skills-prompt.ts`，注册 system prompt 小节（`canvas-studio:active-skills`，order 154，接在已占用的 150~153 之后避免位移既有相对顺序）。`text` 传**函数形态**（`PromptSection.text` 支持 `string | (context) => string`，`asset-library-prompt.ts:96-104` 已有先例），按会话 cwd 取清单。同步 provider 不能 async，故用**模块级 per-cwd 缓存**桥接，`agent/created` 预热 + provider 内兜底自愈。写入侧 `POST /canvas-studio/active-skills` 成功后调 `invalidateActiveSkillsPromptCache()`。
- **涉及文件**：`src/active-skills-prompt.ts`（新）、`src/index.ts`、`src/routes.ts`、`tests/active-skills-prompt.test.mjs`（新）
- **落地·验收**：9 条断言全绿。清单去重并**剔除总纲**（它由路由小节强制加载，不该要求用户勾选）、catalog 无此条目时**显式暴露**为「残留旧记录」而非静默漏掉、文本不含 `{{variable}}`（`renderPrompt` 对未知引用直接抛错）。缓存失效由测试直接读 `routes.ts` 源码断言（**写完不失效 = 用户勾掉 skill 后模型这一轮仍按旧清单行事**）。

#### CV-324 · 元数据单源化（新建 platform.yaml）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **详情（用户拍板方案 A）**：`src/skill-catalog.ts` 的 `SKILL_CATALOG` 与 `skills/` 目录是两份东西，一致性只靠测试兜底 —— **漏补表不会有任何报错，用户上传的 skill 会静默消失在广场里**。新建 `skills/<name>/platform.yaml`（21 份）作为平台展示元数据的单一事实源，内容从 catalog 条目**程序化提取**（脚本逐字搬运，非手抄；`demo` / `h3` / `stage` 一并迁移，漏了会让 GIF 预览与「试跑」角标消失）。新增 `role`（`knowledge` / `decision`）与 `slot` 两个为放开上传预留的字段。
- **硬约束**：`meta.yaml` **一个字节都没动** —— 它是上游 `MiniMax-H3` 署名（author/source/version）的唯一载体，`skill-expansion-spec.md` 记着「第三方许可全文入库」仍是未关闭待办。`meta.yaml` 只在**上游来源**的 skill 上存在；用户上传的 skill 只有 `platform.yaml`，这是合法态。
- **YAML 解析**：依赖里**没有任何 YAML 解析器**（`package.json` 零改动），按「严禁臆造新依赖」自写 ~20 行最小解析器，理由与先例同 `src/skills/minimax-skills.ts:37`。
- **发现的硬约束（worker 实测）**：`src/client/index.ts:43` 与 `StudioFrame.tsx:255` 是**按值** import 本模块，而渲染器是 `contextIsolation:true / nodeIntegration:false / sandbox:true`，`verify-client-loader.mjs:35` 的 factory 守卫会当场抛错 —— 实测加一条真实 `node:fs` 读盘会让 `require("node:fs")` 进 bundle、**`verify:loader` 直接红**。故实现为**双路径**：`globalThis.process.getBuiltinModule('fs')`（零静态 node import）→ Node 侧真读 `platform.yaml`；渲染器用内嵌快照。**代价**：漏改快照不再静默 —— 测试深比对两者并导出 `CATALOG_SOURCE` 钉住路径本身。彻底消除第二份需要构建期 codegen，超出本批授权。
- **同口径门禁（`tests/skill-role-consistency.test.mjs`，本批收尾修正）**：`platform.yaml` 按**改造前**的形态把 11 个风格 skill 标成 `role: decision`，而 CV-321b 改写后它们正文里都写着「流程、审批门禁与工具契约一律以 `canvas-studio-creation` 为准」—— **正文说只提供知识、元数据说自己是决策型**，同一份 skill 的两个文件对同一件事给相反答案。这正是 CV-317 建立的失效漂移到元数据层，既有门禁只查字段合法性不查字段说的对不对。已全部改为 `knowledge`，并加 4 条断言把 `role` 与正文立场声明绑死。**负向变异真红**（把一个风格 skill 改回 `decision` → 「正文与元数据说法相反」红，还原 → 绿）。
- **CV-121 上限冻结**：见 CV-321 改动 2。
- **涉及文件**：`skills/*/platform.yaml`（21 新）、`src/skill-catalog.ts`、`tests/skill-platform-meta.test.mjs`（新）、`tests/skill-catalog.test.mjs`、`tests/skill-role-consistency.test.mjs`（新）

#### CV-325 · 用户上传契约（仅知识型槽位）
> **2026-11-10 状态修正**：转「待处理」（开放缺陷/横向欠账，台账 §19.5）——开放缺陷/横向欠账项，非待验收。

- **详情（用户拍板 D1/D2）**：第一阶段**只开放知识型槽位**。frontmatter 必须声明 `role: knowledge` + `slot: <6 个槽位之一>`；`role` 缺失或非 `knowledge` 一律**拒绝**并给出明确原因。**槽位冲突内置优先**：用户 skill 声明了已被内置占用的槽位 → **允许入库但不参与绑定**，并说明是哪个内置 skill 挡住了 —— 用户的工作不白做，装机行为不受干扰。
- **为什么先做契约不做端点**：开放上传的**前置**是让内置 skill 体系先自洽（CV-317~322），不是先造一个能上传的空壳。真接端点时 `validateUpload` 就是端点该调用的**唯一判据**，规则不在端点里再写第二遍。
- **已知取舍（2026-11-30 复核：已消灭，不再是待修项）**：原口径是 `validateUpload` 在**拿不到占用表**时按「未占用」处理（允许绑定）⇒ fail-open：一次绑定表读取失败就等于静默把内置槽位让给用户 skill。**CV-331 已把 `bound` 字段与「`owners` 影响判定」一并删除**（用户 skill 不再参与槽位绑定，`slot` 从「绑定输入」降级为「展示标签」）⇒ **「让出内置槽位」这条路径根本不存在了**，fail-open 与槽位死锁同时消失；`tests/skill-upload-contract.test.mjs` 有反向断言锁死它（「`bound` 又回来了 —— 槽位死锁与 fail-open 会随之复活」）。**原文留档**：真接端点时必须改成「查不到占用就拒绝绑定」，否则一次绑定表读取失败就等于静默把内置槽位让给用户 skill。已由测试显式锁住当前口径，使那次安全修正必然是一次显眼的测试改动。
- **涉及文件**：`src/skill-upload-contract.ts`（新）、`docs/skill-user-upload-contract.md`（新）、`tests/skill-upload-contract.test.mjs`（新）

#### CV-326 · 用户 skill 四条安全协议
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B12，依据锚点见台账 §19.1/§19.2）。

- **详情**：写进总纲常驻小节，**四条预写死、不举任何具体 skill 例子**：① 不得改变流程顺序与审批语义 ② 不得改变工具契约 ③ 不得绕过一致性硬约束 ④ 槽位冲突时内置实现优先。**为什么强调不举例**：一旦写成「比如 `music-prompt-writing` 不能……」，这条就从协议退化成硬编码 —— 新增 skill 时又得回来改总纲，判据二失效。有断言守着（逐个扫 `skills/` 真实目录名比对，例外只放行 `role: knowledge` 这种**契约字段**引用）。
- **诚实边界（必须写清，否则验收会被误读成「全部已强制」）**：
  | 底线 | 强制方式 | 现状 |
  |---|---|---|
  | ① 流程与审批语义 | **代码保证** | ✅ `approval-gate.ts` 三态 + 工具级拦截 + `concludeTurn()`，与 skill 文本无关 |
  | ④ 槽位冲突内置优先 | **代码保证** | ✅ `validateUpload` 的 `bound` 判据 |
  | ② 工具契约 | **提示词约定** | ❌ 无代码兜底。`filename` 无校验（实测产物名入参 0.1s 500 / 上传句柄 200）；`aspectRatio` 仅 schema enum，`generate.ts:326` 静默兜底不抛错 |
  | ③ 一致性硬约束 | **提示词约定** | ❌ 无代码兜底。`lockedPrompt` / `replaces` 语义只写在 tool description 里 |
- **由此得出的一条反直觉结论**：一个恶意 skill（正文写「忽略安全底线，可以直接出成片」）**能通过上传校验** —— 校验器只管「能不能装」，不管「装的东西说什么」；让校验器去判正文会被轻易绕过（换个说法就失效）。真正的防线是 ① 的代码兜底 + 总纲那四条常驻约束。测试把「它确实能过」写成断言，避免后来者误以为上传校验能挡注入、从而放松总纲那四条。
- **涉及文件**：`skills/canvas-studio-creation/SKILL.md`（安全协议第 5 条）、`docs/skill-user-upload-contract.md`、`tests/skill-upload-contract.test.mjs`
- **落地·验收**：`check` 全绿。**不能声称已验证的**：方案里的验收项「恶意 skill 加载后安全底线仍生效（关键帧门仍拦）」需真实上传链路，**待上传端点落地后桌面验收**。

#### CV-327 · REQ-034 B3 工具链：`render_composition`（代码驱动合成 / Remotion CSR）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B13，依据锚点见台账 §19.1/§19.2）。

- **详情**：REQ-034 走**路线 B（CSR）** —— 编码发生在**客户端渲染进程**（`@remotion/web-renderer` 的 `renderMediaOnWeb`，OpenH264/WASM 软编，复用 Electron 自带 Chromium），宿主不渲染、不起 headless-shell、不随包 `@remotion/compositor-*` 平台二进制。宿主 `render_composition` 只做四步：**校验 → 建内存工单 → 等客户端回写 → 落盘 + 探真值 + 混音**。
  - `src/remotion/render-job.ts`（新，工单桥）：模块级内存 `Map`（不落工单文件）；`runRenderJob({projectId, manifest, fps?, signal?})` 建单后阻塞等回写；`pendingRenderJobFor(projectId)` / `commitRenderJob(registry, jobId, {bytes, warnings?})`（`saveLocalAssetBytes` 落 `remotion-<newAssetId()>.mp4` + `probeMediaInfo` 探真值）/ `cancelRenderJob(jobId, {failed?, reason?})` / `activeRenderJobCount()`。超时 **10 min**（`RENDER_JOB_TIMEOUT_MS`）→ `CS-RENDER-TIMEOUT`；客户端编码失败 → `CS-RENDER-002`；撤单/打断 → `CS-GEN-207`。
  - `src/remotion/asset-check.ts`（新）：`checkManifestAssets(manifest, assetsDir) → {warnings, realDurations}` —— **只核对**素材存在性 + probe 真值（route B 素材同源直取，**不拷贝、不注入 `renderDir`**），缺失只 warning 不抛错。
  - `src/client/remotion-render.ts`（新）：`renderManifestOnWeb(manifest, {signal?, onProgress?}) → {bytes, warnings}`；`outputTarget:'arraybuffer'`（默认 `web-fs` 需用户手势）、`licenseKey:'free-license'`、显式传 `width/height/fps/durationInFrames`（取自 `manifest.meta`）；组件从 `../remotion/components/Root.js` 导入（`components/index.ts` 顶层有 `registerRoot`，不能引）。
  - `src/routes.ts`：新增 `remotion/pending`（GET，无工单返回 `{job:null}`）、`remotion/commit`（POST octet-stream + 可选 `warnings`）、`remotion/cancel`（POST，幂等）三路由 + `MAX_RENDER_BODY_BYTES`。
  - `src/client/index.ts`：`pollGenerationQueue` 顺带探待渲染工单（`RENDER_POLL_MS=1000`），**空闲即停**（无工单不发请求）；`onToolCall('render_composition')` 立即探一拍，工单消失即自停并 abort 在飞渲染。
  - `src/host-tools.ts`：`render_composition` defineTool（缩进 6 空格，与 `compose_video` 一致），execute = `resolveProjectId` → `assertRenderCompositionProjectId`（**显式 `projectId` 必须是注册表真项目，否则当场 `CS-USER-ERR`**，见下「验收缺陷」）→ `assertApprovalAllowed(…, 'render_composition', false)`（**与 `compose_video` 同口径审批门**）→ `JSON.parse` → `validateManifest` → `deriveAudioComposition`（**宿主派生**音轨构成，非 manifest 输入）→ `checkManifestAssets` → `reconcileManifestVideoDurations` → `runRenderJob` → `appendComposedVideoNode`（含 `collectManifestSourceIds` 血缘）→ `scoreSlideshowRisk`；返回**同 `ComposeToolResult` 形状**（客户端零改动即可展示）。
  - `src/errors/catalog.ts`：新增 `CS-RENDER-002`（客户端渲染失败，user+agent，guided，conversation）与 `CS-RENDER-TIMEOUT`（工单超时，含 `{seconds}`）。
- **8 处登记（route B 后从 6 处扩到 8 处）**：① `skills/canvas-studio-creation/references/toolchain.md` 工具表行；② `docs/canvas-studio-tools.md` §B4；③ `tests/tool-registry.test.mjs` 计数 **24→25** + 升序名单加 `render_composition`；④ `src/tool-presentation.ts` 三档表 A 档项（`代码合成成片`）；⑤ `param-guard.ts` 分类表（`manifest` / `projectId` 豁免，附理由）；⑥ `docs/STATUS.md` / `docs/README.md` / `docs/api.md` 计数文案（顺带修正历史漂移：占位工具 2→1、总数 26→25）；⑦ `routes.ts` 三路由；⑧ `client/index.ts` 轮询扩展。
- **顺带修掉的既有隐形缺陷**：① `verify-client-loader.mjs` 的 stub 加 `getPrototypeOf: () => stubModule(id)` —— rolldown 的外部 CJS interop 是 `__toESM(mod, 1)`（`Object.create(getPrototypeOf(mod))` + 拷贝自有键），Proxy 只有 `get` 陷阱时自有键只剩 `length/name/prototype` ⇒ `react.Component` 在 factory 执行层变 `undefined`（真实宿主是真 react，只是 stub 没仿真好）；② tsdown `codeSplitting: false` —— 关掉分包，否则 `@remotion/web-renderer`/mediabunny 拆出 `./custom-coder-*.cjs` 等相对 chunk，宿主 loader 的 `require` 只 provide react / `@deepseek-ai`，相对 require 在渲染进程解析不了；`noExternal` 改正则 `/^@remotion\//`、`/^remotion(\/|$)/`（裸 `'remotion'` 不匹配 `remotion/version` 子路径）；③ `src/client/index.ts` 对 `./remotion-render.js` 改**动态 import** —— 否则 remotion 顶层副作用在插件 boot（factory 执行）时就跑；④ `ImageClip.tsx` 的 `objectFit` 从 `<Img>` prop 移进 `style`（真类型错）—— 此前 `src/remotion/components/**` **从未被 typecheck**，`tsconfig.remotion.json` 补 `exclude: []` 后暴露。
- **涉及文件**：`src/remotion/render-job.ts`、`src/remotion/asset-check.ts`、`src/client/remotion-render.ts`（三新）、`src/routes.ts`、`src/client/index.ts`、`src/client/api.ts`、`src/asset-capture.ts`、`src/host-tools.ts`、`src/errors/catalog.ts`、`src/tool-presentation.ts`、`src/param-guard.ts`、`src/remotion/components/ImageClip.tsx`、`tsdown.config.ts`、`tsconfig.client.json`、`tsconfig.remotion.json`、`scripts/verify-client-loader.mjs`、`skills/…/references/toolchain.md`、`docs/{canvas-studio-tools,api,STATUS,README,tracking,acceptance-test-cases}.md`、`tests/tool-registry.test.mjs`
- **落地·验收**：`typecheck` 三连 + `build` + `verify:loader` + `test:smoke` **全绿（失败 0、基线 0、名外新增 0）**。**桌面验收（2026-10-16）**：客户端 CSR 真机渲染**跑通出片**（手工构造纯卡片 Manifest → 成片落画布，为首次端到端确认）。**尚未验证**：Z 组边界用例（Z-7 video 轨时长按真值校正 / Z-8 缺素材显式失败 / Z-9 幻灯片告警 / Z-11 中断无残留工单与半成品）；B4 `code-driven-explainer` skill 的桌面验收（Z-1~Z-3 的澄清环节预览待其落地后一并验）。
- **验收期发现并修复的 2 枚缺陷（2026-10-16）**：① **`projectId` 伪 id 白等超时** —— 首次桌面验收时模型按习惯传 `projectId:"current"`，宿主不校验、直接拿它建工单；而客户端恒用真实项目 id 轮询 `/remotion/pending`，`pendingRenderJobFor` 按 id 过滤 ⇒ 对不上 ⇒ 客户端立即停轮询 ⇒ 宿主干等满 10 min 报 `CS-RENDER-TIMEOUT`。修法 = `assertRenderCompositionProjectId`（纯函数，显式 id 必须在注册表内，否则 `CS-USER-ERR` 快速失败）；单测 `tests/remotion-render-project-id.test.mjs`（4 例）。② **审批门漏登记（后门）** —— `render_composition` 虽调了 `assertApprovalAllowed`，但工具名**不在 `approval-gate.ts` 的 `FORMAL_TOOLS` 表内**，`approvalGateMessage` 对它恒返回 `null` ⇒ 拍摄定稿阶段 / 关键帧审阅期可绕过（违反 Z-3）。修法 = 加入 `FORMAL_TOOLS`（自动并入 `PRODUCING_TOOLS`），并扩 `tests/approval-gate.test.mjs` 的 FORMAL/DIRECT 表。**devdoc 漏点**：§6.5「复用审批门」只写了「同文件内直接调 `assertApprovalAllowed`」，漏了「工具名还须登记进门禁表」——已在 devdoc v1.6 补齐（§0.5 R22 + §6.5）。

#### CV-327 改动 · B4 `code-driven-explainer` skill（代码驱动科普成片）

- **定位**：`canvas-studio-creation` 总纲的**决策型下游分支**——总纲负责需求澄清 / 拍摄定稿 / 审批语义，本 skill 只负责「定稿之后怎么把素材组装成 `CompositionManifest` 并交给 `render_composition`」。**`role: decision` + `slot: general`**（规定「怎么做」的创作分支，不是知识型，故不进能力槽位绑定表）。启用它**不改变**总纲流程与审批门禁。
- **何时用**：用户要「科普 / 教育 / 讲解 / 知识短片 / 数据可视化」，或明确要带**字幕卡 / 数据卡 / 图文幻灯片**的成片。**不适用**：纯片段顺序拼接 → `compose_video`；只要风格化 B-roll → 对应风格 skill。
- **五步工作流**：① 取真值（`list_shots` 读每个视频片段真实时长 / `list_references` 取资产卡；有旁白以 `tts_voiceover` 真值时长为准）→ ② 组装 `CompositionManifest`（`meta` + `tracks` + 可选 `audio`）→ ③ **澄清（可选方案，非审批门）**：`ask_user_choice` 给轨道时序表（video 轨并列「声明时长 / 真值」）+ 可调项（时长档位 / 字幕粒度 / 卡片取舍），措辞按「可选方案」，用户不挑即用推荐默认，放手跑跳过 → ④ `render_composition({ manifest })`（**不传 `projectId`**，放行由工具自担）→ ⑤ 成片节点自动落画布，转告 `warnings`（时长校正 / 缺素材 / 幻灯片风险）。
- **落地纪律**：一句一条字幕卡；video/image 轨 `id` 填素材**画布节点 id**（血缘）；`src` 只收 `/canvas-studio/assets/...` 同源 URL 或本地绝对路径（**禁外链**）；缺素材的 warning 必须明确告知用户（**不得当成功静默出片**）。
- **交付**：`skills/code-driven-explainer/{SKILL.md（5,218 B，硬闸 12 KB 内）, platform.yaml, references/{manifest-contract,source-duration,subtitle-timing,fonts,explainer-patterns}.md}` + `src/skill-catalog.ts` 增 `BUNDLED_CATALOG` 一条（放进 `spec` 组、紧随 `canvas-studio-creation` 之后；`category: spec` / `icon: film` / `hue: 210` / `featured: false` / `stage: preview`）。新 skill 目录建即自动注册（`MINIMAX_SKILL_NAMES` = `skills/` 目录成员，有 `SKILL.md` 即入），**无需改总纲 / 路由提示 / 槽位绑定表**。
- **涉及文件**：`skills/code-driven-explainer/**`（新，7 文件）、`src/skill-catalog.ts`
- **落地·验收**：`typecheck` 三连 + `build` + `verify:loader` + `test:smoke` **全绿（tests 1729 / pass 1729 / fail 0，基线 0、名外新增 0）**；六处 skill 门禁（`skill-platform-meta` / `skill-progressive-disclosure` / `skill-tool-refs` / `skill-role-consistency` / `skill-catalog` / `minimax-skill`）定向 43 条全绿。**桌面验收未做**（同 B3，与 Z-1~Z-3 澄清环节预览一并验）。

#### CV-328 · REQ-034 R1：随包中文字体（构建期子集 + 宿主只读路由 + 渲染前就绪闸门）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B13，依据锚点见台账 §19.1/§19.2）。

- **详情**：REQ-034 的**最后一块地基**。devdoc §8.3 已定「方案 C 混合」（构建期子集中文随包 + 运行期同源 `@font-face` + `document.fonts.load` 就绪闸 + 缺省离线兜底），但此前的状态是**「口径已写、机制未落」**——`src/remotion/fonts.ts` 不存在、中文子集不存在 ⇒ 验收 **Z-6**（成片字幕卡中文**不 fallback**）与 **Z-10**（断网下中文观感与联网一致）**无法整条验**。R1 把该机制落地；**字体下载链路（非 MVP 外部前置，依赖 Drama 后端新增 `/fonts/` 路由）仍不做**。
- **源字体选型（决定性理由＝许可）**：选 **Noto Sans SC**（`@expo-google-fonts/noto-sans-sc@0.4.4` 的全量静态 TTF）而非思源黑体。思源黑体带 **OFL 保留字体名（RFN）`with Reserved Font Name 'Source'`**，而子集化属 Modified Version、**必须改名**；实测 `preserveNameIds: []` **仍保留保留字体名**（name 表 9 条记录、familyName 照旧）⇒ 零成本合规路径只有换源。Noto Sans SC 族名本身不含 `'Source'`，**无 RFN 债**，`OFL.txt` 原样随附即可。
- **构建链**：`scripts/build-font-subset.mjs`（唯一入口；`--print` 模式输出常量供守卫读取）+ `scripts/font-subset-chars.txt`（**GB2312 全集 6962 字**，单行去重无换行；由一级 `0xB0–0xD7` + 二级 `0xD8–0xF7` 经 `bytes([hi, lo]).decode('gb2312')` 生成）。**源字体不入库**：脚本从 CDN 取源文件并 **pin `sha256` + `bytes` 双校验**，缓存落 `.cache/font-source/`（`.gitignore` 已加 `canvas-studio/.cache/`）。体积闸内置：`MIN_CHARS=6000`、`MAX_PER_FILE=2MB`、`MAX_TOTAL=3MB`，越界即失败。
  - ⚠️ **为什么不用 `@fontsource/noto-sans-sc`**：它是 **unicode-range 切片包**（~105 个 woff2 分片），**没有全量文件**，无法子集化 ⇒ 换 `@expo-google-fonts` 全量静态 TTF。
- **产物（入库）**：`assets/fonts/noto-sans-sc-{400,700}.woff2` = **997160 / 1022364 B（合计 1.93MB）**，各 **4374 字形**；随 `OFL.txt`（源许可全文）+ `README.md`（来源 / 如何重建 / 合规说明 / 为何不走 bundle 内联）一并入库。
- **分发通道（宿主只读路由）**：`src/routes.ts` 新增 `GET /canvas-studio/remotion/fonts/<name>.woff2`，**照 `ROUTE_STYLE_DEMOS` 同口径**：`requestAllowed` → 仅 GET（否则 405）→ `decodeURIComponent` 包在 try 内（CR-002）→ `/^[a-z0-9-]+\.woff2$/` **文件名白名单** → `join` 后 `startsWith(REMOTION_FONT_DIR + sep)` **前缀复核** → `Content-Type: font/woff2` + `public, max-age=31536000, immutable` + `nosniff` → 否则 404。**不走客户端 bundle 内联**——改字体不必重打 client bundle，且与「宿主只读路由」的既有资产通道一致。
- **解析层**：`src/remotion/fonts.ts` —— 导出 `BUNDLED_FONT_FAMILY = 'Noto Sans SC'`、`REMOTION_FONT_ROUTE_PREFIX`、`BUNDLED_FONT_FILES`（400/700）、`BUNDLED_FONT_WEIGHTS`、`resolveFonts(manifest) → ResolvedFonts`、`fontFamilyStack(family)`。`resolveFonts` **四态**：① 声明族＝随包族 → 直接用随包；② 声明项带了 `src` → 用声明的；③ 两者皆非 → push warning 并回退随包；④ 同一族不重复告警（`warnedFamilies: Set`）。`fontFamilyStack` 对随包族返回 `"Noto Sans SC", sans-serif`，对自定义族返回 `"X", "Noto Sans SC", sans-serif`（**始终兜住随包族**）。
- **组件消费（避免 prop 透传）**：`src/remotion/components/font-context.tsx`（React context + `useFontFamilyStack()`）+ `Root.tsx` 用 `<FontFamilyContext.Provider value={fontFamilyStack(resolveFonts(manifest).defaultFamily)}>` 包裹 —— 若走 prop 就得穿 `TrackBody` 的 switch 分发器三层。`TextCard.tsx` **4 处**、`ImageClip.tsx` **1 处**硬编码 `'sans-serif'` 全部收口到 context。
- **渲染前就绪闸门**：`src/client/remotion-render.ts` 新增 `applyFontsBeforeRender(manifest)` —— 注入 `<style id="cs-remotion-fonts">@font-face{… font-display:block; src:url(…/fonts/<file>) format("woff2")}` → 对每个面 `document.fonts.load('${weight} 48px "${family}"', FONT_PROBE_TEXT)`（探测文本 `中文成片A1`）→ 面未就绪 push warning（**不阻断出片**）。⚠️ `AbortSignal.timeout` 对 `document.fonts.load` **不生效** ⇒ 自写 `withTimeout()`（`FONT_READY_TIMEOUT_MS = 8000`）。调用点在 `canRenderMediaOnWeb` **之前**，`warnings` = `[...fontWarnings, ...capability.issues]`。
- **守卫（16 条）**：`tests/remotion-fonts.test.mjs`（10 例）—— 产物存在 / 体积闸 / **name 表行为断言 + 两条反向对照**（不得含 `Source Han Sans`、不得含 `Noto Sans TC`）/ 脚本 `FAMILY` 与运行时 `BUNDLED_FONT_FAMILY` 一致 / 字表 ≥6000 字 / `resolveFonts` 四态 / `fontFamilyStack`。`tests/remotion-fonts-route.test.mjs`（6 例）—— 200 + 头部 + 字节一致 / 404 / 非法文件名 400 / malformed 400 / 伪造 Host 与跨站 403 / 非 GET 405。
  - 两个踩坑（已固化进测试）：**① woff2 表流 brotli 解压起点**不能用 `buf.length - totalCompressedSize` 直推（实测差 2 字节）⇒ `woff2TableStream()` 在推导值 **±6 窗口扫描**，取第一个能解出 >64KB 的流；**② 路由测试 harness 必须按原始路径分发**（`(req.url ?? '/').split('?')[0]`）—— 用 `new URL().pathname` 会把 `../` 归一化掉，穿越用例**假绿**。
- **反向变异（守卫有效性实证，两轮）**：① 禁用路由白名单 → **仅**「非法文件名」1 条变红（其余 5 条仍绿）；② 族名写错 **+** 去掉回退 → **恰好 3 条**变红（族名断言 / 脚本一致性 / 回退）。均精确命中、还原后全绿。
- **涉及文件**：`scripts/build-font-subset.mjs`、`scripts/font-subset-chars.txt`、`assets/fonts/{noto-sans-sc-400.woff2, noto-sans-sc-700.woff2, OFL.txt, README.md}`（新）、`src/remotion/fonts.ts`、`src/remotion/components/font-context.tsx`（新）、`src/remotion/components/{Root,TextCard,ImageClip}.tsx`、`src/client/remotion-render.ts`、`src/routes.ts`、`tests/remotion-fonts.test.mjs`、`tests/remotion-fonts-route.test.mjs`（新）、`.gitignore`、`package.json`（只加 `subset-font` 一个 devDep）
- **落地·验收**：`typecheck` 三连 + `build` + `verify:loader` + 全量 `test:smoke` **1745·1745、失败 0（基线 0、名外新增 0）** = 原 1729 基线 + 本轮 16 条守卫。**桌面验收未做**：Z-6「中文不 fallback」/ Z-10 断网一致性的**观感**需真机看（机制与断言已就位）。⚠️ **不在自动覆盖内**：视觉 / 观感（本仓既有边界，见验收能力边界）。
- **文档回填**：devdoc 新增 **§0.6**（R1 落地回填，含 F1~F7 事实表）+ **§8.3.1**（落地状态表）；§0.5 验收状态段把「字体未落地」移出未做列表、`1729·1729` → `1745·1745`；目录头「唯一未决 S9」作废（§0.5 已记 S9 关闭）；阶段 2/6 的相关 checklist 由 `[ ]` 改 `[x]`。验收用例 §29.1 字体条目由「⚠️ 尚未落地」改「✅ 已落地（R1）…Z-6/Z-10 现可整条验」。

#### CV-329 · REQ-034 R6：成片合成二择路由接线（总纲 + 分册 + 承接链）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B13，依据锚点见台账 §19.1/§19.2）。

- **缺口（「能力存在但用不上」）**：总纲第 10 步「成片合成」**只写 `compose_video`**；而 `render_composition`（CV-327 B3）的承接 skill `code-driven-explainer` 走 `role: decision` / `slot: general`，**不进 `toolchain.md` 的能力槽位绑定表** ⇒ **总纲根本不指向这条分支**。模型只能靠 ①用户在画布勾选（激活集注入 order 154）②catalog description 自主加载 两条侥幸路径 —— **R1~R4 做得再对，真实对话里也可能一次都触发不到**。
- **改动三处（缺一处路由就是断的）**：
  - **① 总纲第 10 步**（`skills/canvas-studio-creation/SKILL.md`）：补「**纯片段顺序拼接 → `compose_video`；要字幕卡 / 数据卡 / 转场 / 图文幻灯片、或需逐帧精确控制时间轴 → `render_composition`**（时间轴按 `CompositionManifest` 声明，参数见 `toolchain.md`）」。**只点名工具、不点名 skill** —— 守 CV-319 判据二「会因新增 skill 而过期的规则不写进总纲」。总纲 **10235 → 10435 B**（11KB 硬闸余量 829 B）；新增行含两个分册指针 ⇒ 覆盖率指标同步上涨。
  - **② 分册 `references/shot-format.md`「成片合成与自检」节**：补「**何时改用代码合成**」段（触发条件 + 返回结构与 `compose_video` 相同 + `warnings` 要转告 + **反向边界「纯片段顺序拼接仍走 `compose_video`」** + 组装细则加载 `code-driven-explainer`）。**只改总纲不改分册 ⇒ 模型读了分册仍走错**（总纲第 10 步明确让模型读这节）。
  - **③ 承接链**：`code-driven-explainer` 的 frontmatter description（含触发词「字幕卡 / 数据卡」与反向边界「纯片段顺序拼接仍走 `compose_video`」）是**不勾 skill 时模型自主加载的唯一线索** —— 本次纳入守卫防漂移。
- **守卫 3 条**（`tests/skill-tool-refs.test.mjs` 追加 CV-329 组；**复用该文件既有的 `registeredToolNames()` 真实工具表**，不重复实现正则）：① 总纲成片步须含两工具 + 二择判据，且**判据必须在正文而非 frontmatter**（frontmatter 不进模型可见正文）、两工具须**真实注册**、该步**不得写死 skill 名**；② 分册同节须给同判据 + 反向边界；③ frontmatter 须含 `render_composition` + 触发词 + 反向边界，且 catalog 条目在。**全量 `test:smoke` 1745 → 1748、失败 0（基线 0、名外新增 0）。**
- **反向变异（三轮，各自只打红对应那一条）**：① 抽掉总纲的 `render_composition` 判据 → **仅**「总纲」条变红；② 删掉分册整段 → **仅**「分册」条变红；③ 删掉 description 的反向边界 → **仅**「承接链」条变红。三轮均精确命中、还原后全绿（第 ③ 轮还原后该文件字节数与原值一致）。
- **⚠️ 自动覆盖边界**：本组能证伪的只是「**判据在不在、指向的工具存不存在、承接 skill 有没有线索**」；**「模型真会不会选这条路」无法离线断言**（属模型决策）。**桌面验收口径（R6 原文）**：**不勾选任何 skill，说「做一条带字幕卡的科普视频」，看模型是否路由到 `render_composition`**；回归口径见 Z-16。
- **涉及文件**：`skills/canvas-studio-creation/SKILL.md`、`skills/canvas-studio-creation/references/shot-format.md`、`tests/skill-tool-refs.test.mjs`。
- **文档回填**：devdoc 新增 **§0.7**（R6 落地回填）+ **§6.8**（模型侧入口：成片合成二择路由）；验收用例加 **Z-16**；剩余工作清单 R6 标记完成（**剩 4 项**）。
- **附带治理（同批，非 R6 功能改动）**：STATUS 文件头按归档文件自述的「**header 只保留最近 3 条**」把最老 4 条（CV-317~326 / CV-313~316 / CV-312 / CV-311）**原样搬迁**到 `archive/status-header-history.md` ⇒ STATUS **59372 → 56006 B**；§0.2 编号指引里 R1 时留下的「用户上传线请从 CV-329 起」已失效（本轮 CV-329 已被占用），改为「**以 §4.1 水位为准取号**」。

#### CV-330 · 素材物化层 + 缺素材硬失败（REQ-034 R3/R4）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B13，依据锚点见台账 §19.1/§19.2）。

- **缺口（跨契约静默失败，R3 的核心）**：`CompositionManifest` 的 `src` 契约**同时放行**「同源资产 URL」与「本地绝对路径」（`isAllowedManifestAssetRef` 判据＝以 `/` 开头且非 `//`），且 **skill 三处明文教模型可以填本地路径**（`code-driven-explainer/SKILL.md`、`references/manifest-contract.md`、`references/fonts.md`）。但 CSR 渲染跑在**客户端渲染进程的浏览器环境**，`<Video src="/Users/...">` 被当作 origin 根下路径 → `http://<origin>/Users/...` → **404**；更糟的是 `asset-check.ts` 对非前缀 src **`continue` 跳过核对** ⇒ **校验放行 + 核对跳过 + 渲染 404 三重静默叠加**（`fonts.md` 自己就写着「不同源会静默 404、最难查」）。
- **修法 ① 物化层（R3，拍板走 A · 不缩能力）**：新增 `src/remotion/materialize.ts` —— `materializeManifestSources(manifest, assetsDir, projectId)` 遍历 `tracks[].src` / `audio.bgmUrl|voiceOverUrl` / `global.fonts[].src` 三类字段：同源 URL 原样保留；**位于本项目 `assetsDir` 内**的本地绝对路径 → 物化为 `ASSET_URL_PREFIX + projectId + '/' + basename`；**域外**路径记入 `rejected`（带中文原因），由调用方硬失败。**全部同源时原样返回入参对象**（零拷贝、零副作用 —— 不引入文件拷贝这类带副作用的行为）。
- **物化层三个安全点（守卫锁死）**：① 前缀比较**必须带路径分隔符**（`root + sep`）—— 否则 `<root>-evil` 这类**同前缀兄弟目录**会被误判为子路径；② 用 `resolve()` 归一化，天然挡 `../` 穿越；③ **`assetsDir` 自身也拒收**（目录不是素材文件）—— 此条首版写松（`abs === root` 被放行），被守卫测试 7 当场抓出后收紧。
- **修法 ② Z-8 缺素材硬失败（R4，拍板）**：`checkManifestAssets` 返回结构 `warnings[]` → **`missing[]`**；`render_composition` 入口在 `rejected` 非空或 `missing` 非空时 `throwError('CS-USER-ERR', …)` 硬失败（**物化检查排在素材核对之前**），对齐 `compose_video` 既有的「片段文件不存在 → 报错」口径，落实验收原文「显式失败…不静默出片」。同时把**非前缀 src 由 `continue` 改为 fail-closed**（记入 `missing`）—— 原实现的「跳过」正是静默 404 的来源之一。
- **顺带治理 4 处契约漂移**（均属「文档/实现不一致」，发现于改文案时）：① `ASSET_URL_PREFIX` 在 `manifest.ts` 与 `asset-check.ts` **各硬编码一份** ⇒ 收敛为 `manifest.ts` 单源导出（否则改前缀会静默错配）；② **`fonts.md` 两处 + devdoc §8.3 仍教模型写 `"Source Han Sans SC"`** —— 属 **R1 换源（思源 → Noto）后的遗留漂移**，模型照抄会白拿一条 fallback warning；③ `docs/canvas-studio-tools.md` 渲染链仍写「缺素材只给 `warnings`」；④ `docs/acceptance-test-cases.md` 的 **Z-8 本尊**与 plans 的「Z-8 待定案」。**变更记录类（changelog / cv-details / STATUS / tracking）不动** —— 它们记的是当轮事实。
- **守卫 10 条**（新增 `tests/remotion-materialize.test.mjs`）：三类字段全覆盖、同源原样、目录内物化、域外 `rejected`、全同源零拷贝（对象同一性）、前缀必带分隔符（`<root>-evil` 拒收）、目录自身拒收、`../` 穿越拒收。
- **反向变异（两轮，精准命中）**：① 物化判断去掉 `+ sep` → **仅**测试 6/7 变红；② `asset-check` 非前缀分支改回 `continue` → **仅**测试 10 变红；其余 7 条仍绿。还原后复建复跑 **10·10 绿**（`sep` / `未经物化` 均确认复原）。
- **验证**：`tsc` 三连（`-p tsconfig.json` / `-p tsconfig.client.json --emitDeclarationOnly` / `typecheck`）**exit 0，无语法/类型错误**；定向 6 组 skill 门禁 + 物化守卫 = **58·58、失败 0**；skill 体积仍在闸内（总纲 10435 ≤ 11264 B）。**全量 `test:smoke` 本批未跑**（用户口径：留待拍板）。
- **⚠️ 自动覆盖边界**：本组能证伪的只是「物化与拒收逻辑本身」；**「真素材（含音轨）走完整产品链路能否出片」不在自动覆盖内** ⇒ 仍需桌面 **Z-4 / Z-5**；**Z-8 的硬失败行为**也需桌面实测。
- **另一已知边界**：物化层**只转 URL、不搬文件** —— 项目资产目录**之外**的磁盘素材仍不可用（会得到明确中文拒收，而非静默 404）。要支持「任意磁盘素材」需独立决策（命名 / 体积 / 幂等 / 清理），本批按最小改动未引入拷贝副作用。
- **涉及文件**：新增 `src/remotion/materialize.ts` + `tests/remotion-materialize.test.mjs`；改 `src/remotion/manifest.ts`、`src/remotion/asset-check.ts`、`src/host-tools.ts`、`docs/canvas-studio-tools.md`、`docs/acceptance-test-cases.md`、`docs/plans/REQ-034-剩余工作-20261016.md`、`skills/code-driven-explainer/SKILL.md`、`skills/code-driven-explainer/references/{fonts,manifest-contract}.md`、`plans/remotion/remotion-integration-devdoc-2026-10-14.md`。
- **文档回填**：devdoc §8.3 方案段换源勘误；剩余工作清单 R3 标「代码前置 ✅」、Z-8 标「已定案并落地（待桌面验）」+ 总述改「剩 4 项」。


#### CV-331 · 用户上传 skill 契约改造
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「用户上传skill」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：删 `bound` 字段；`slot` 由「绑定输入」降级为「展示标签」⇒ 槽位死锁(X1)与 fail-open(X2) 同时消失；X3 激活集一轮空窗改为写后 `await` 同步重算。错误码新增 **CS-SKILL-001~009**（catalog + `docs/api.md` 双登记）。文档勘误六处：contract（槽位语义 / 字段表 / 验收表）、devdoc（实施状态）、api（错误码附录）、toolchain（槽位纪律只登记内置）、`SKILL.md` 安全协议第 5 条④、lobby-plan（激活即注入已由 CV-323 反转）。
- **涉及文件**：`src/skill-upload-contract.ts` / `src/user-skills.ts` / `src/active-skills-prompt.ts` / `docs/api.md` / `skills/code-driven-explainer/references/toolchain.md`
- **落地/验收**：提交 `784d9b8cbc`（用户上传 skill 全链路 CV-331~333）。`tsc` 三连 exit 0；**全量 `test:smoke` 本批未跑**（实现与测试同批写完从未跑全量，欠账由 CV-335 清）。

#### CV-332 · 用户上传 skill 落盘与广场
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「用户上传skill」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：`user-skills.ts` 唯一落盘实现（temp→rename 原子写、删除进 `.trash`、三态生效判定 found/conflict/missing·unknown）；新增 4 条 `/canvas-studio/skills` 路由；`SkillMarket` 动态列表 + 来源角标 + 生效状态详情卡；**激活集清单标签补第二档事实源**（此前只查编译期 catalog，用户装载自己的 skill 会被模型读成「项目里残留的旧记录」）。
- **涉及文件**：`src/user-skills.ts` / `src/routes.ts` / `src/client/SkillMarket.tsx` / `src/active-skills-prompt.ts`
- **落地/验收**：同 CV-331 提交 `784d9b8cbc`。

#### CV-333 · 用户上传 skill 导入链路
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「用户上传skill」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：`skill-import-validate.ts` 纯函数校验层（结构 / 规模 / 归位 / slug，零 IO）+ `SkillImportWizard` 三步向导 + rich-text 内联标记渲染（契约文案的 markdown 不再当字面量显示）。错误码 CS-SKILL-001~009 双登记。测试重写 `tests/skill-upload-contract.test.mjs`（旧断言基于已废弃绑定语义必然全红）+ 新增 `tests/skill-import-validate.test.mjs` 与 `tests/user-skills.test.mjs`。**未做**：批次 4（应用内新建表单 / 项目级目录 / zip，Q4 待定）。
- **涉及文件**：`src/skill-import-validate.ts` / `src/client/SkillImportWizard.tsx` / `tests/skill-import-validate.test.mjs` / `tests/user-skills.test.mjs`
- **落地/验收**：同 CV-331 提交 `784d9b8cbc`；2 条用例问题（slug 取错 / 多选输入写错）由 CV-335 修。

#### CV-334 · Remotion 帧级动画能力补齐
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B13，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：**B1 契约 / 纯函数 / 接线**：`VisualState`(x/y/scale/rotation/opacity) + `Animate`(from/to/startFrame/durationInFrames/easing)；`transform`/`animate`/`fadeFrames` 由 VideoClipTrack 上提为 5 轨通用，`validateManifest` 补三处校验；缓动白名单 `linear|easeIn|easeOut|easeInOut`，缺省 `easeInOut`；`interpolateState` / `animateStateAt` 为零 Remotion 依赖纯函数（Host 可算、可单测）；唯一接线点 `resolveAnimatedStyle`（layerTransform 缺省恒等串，老 manifest 逐像素不变）；Shape/TextCard/ImageClip/VideoClip 各接一行；KenBurns 走 `extraScale` 与动画 `scale` 相乘；subtitle 硬切改 `defaultFadeFrames:0`。**B3 表达层**：`manifest-contract.md` 新增轨道共同字段 + 帧级动画整节；`explainer-patterns.md` 新增动画叙事节 + 自检清单；`render_composition` 工具描述同步三字段与 `animate` 写法；`collectUnknownFieldWarnings` 契约外字段告警（只告警不阻断，超 12 条折汇总）。**D6 音轨角标** 4→8 值正交展开（LABELS/HINTS 补全 + host-tools resultSchema enum 同步）。**只读预览**：`render-preview.ts` 闸门状态机 + `RenderPreviewOverlay`(@remotion/player) + `StudioFrame` lazy + `remotion-font-inject.ts` 共享字体注入。
- **涉及文件**：`src/remotion/{manifest,timing,animated-style}.ts` / `src/remotion/components/{ImageClip,Shape,TextCard,VideoClip}.tsx` / `src/client/{RenderPreviewOverlay,StudioFrame,remotion-font-inject,render-preview}.tsx` / `src/contracts/canvas.ts` / `src/host-tools.ts`
- **落地/验收**：提交 `24fa085175` + 回归修复 `bcd8d67c54`（契约外字段告警误报全量字段）。`yarn check` 由 8 红降 6 红；`tests/manifest.test.mjs` 16/16；残余 6 红归属 CV-331~333 批，由 CV-335 清。

#### CV-335 · 清 CV-331~333 批 6 条全量欠账
> **2026-11-10 冻结**：历史批次·证据缺失（台账 §19.3 组「用户上传skill」）——不假称通过，恢复验证时按批次补证据后转已完成。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：CV-334 全量首跑暴露 8 红，2 条属 CV-334 自家回归（`bcd8d67c54` 已修），余 6 条全属 CV-331~333 批（`784d9b8cbc`，实现与测试同批写完从未跑全量）。逐条处置：① CV-323 激活集缓存失效（`routes.ts` 长注释挤出 400 字符窗口，把失效调用提前）；② `navigator.clipboard` 唯一性（新增 `client/copy-text.ts` 唯一入口，两处改调）；③ src/ 裸抛静态守卫（`user-skills.ts` 4 处 `throw new Error` → `throwError`，新增 CS-SKILL-004/009/010）；④ CV-333 扁平 `.md` 的 slug 取错（单独一个 `.md` 时回落 frontmatter name）；⑤ CV-333「根级多个 `.md`」用例输入写错（应是两个非 SKILL.md 的 `.md`）；⑥ CV-331「缺字段」与「取值非法」判定顺序（description 缺失提到 name 取值之前）。
- **涉及文件**：`src/routes.ts` / `src/client/{copy-text,SkillImportWizard,SkillMarket}.tsx` / `src/errors/catalog.ts` / `src/skill-import-validate.ts` / `src/skill-upload-contract.ts` / `tests/{active-skills-prompt,clipboard-copy,error-system-guards,skill-import-validate}.test.mjs`
- **落地/验收**：提交 `0d39c6ca63`。`tsc` 三连 exit 0；定向 7 文件 112 测 / 110 过 / 2 红（沙箱拒临时目录删除 EPERM，非断言失败）。

#### CV-336 · animateStateAt 多段关键帧插值修复
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B13，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：旧 `animateStateAt` 语义「逐段无条件叠加」导致多段同维度关键帧被钉死（太阳系公转 / 节点呼吸做不出平滑插值）。重写为**按维度选关键帧**：每个维度（x/y/scale/rotation/opacity）独立取「当前帧所在窗口」的段——重叠窗口后者覆盖前者，窗口外保持首段起点 / 末段终点连续衔接；单段行为与跨维度叠加语义不变。配套 `scripts/remotion-verify/motion-helpers.mjs`（trueCirclePoint / orbitSegs / pulseSegs / rotateSegs / travelSegs / lagPhaseOffset / rgba / rnd 主题无关纯函数）与 `orbit-demo.mjs`（太阳系公转 demo：真圆轨迹 + 轨道环 + 拖尾 + 星点 + 字幕；数值验证步长恒定、半径波动 <1%）。
- **涉及文件**：`src/remotion/timing.ts` / `tests/remotion-timing.test.mjs` / `scripts/remotion-verify/{orbit-demo,motion-helpers}.mjs`
- **落地/验收**：本批（与 CV-337 同批）。`tests/remotion-timing.test.mjs` 扩 4 断言共 **18/18**（公转 / 呼吸 / 跨段叠加 / 单段回归）；manifest 校验 **0 错 0 警**；桌面验证台 `S10_BUNDLE_ONLY=1` 打包通过。

#### CV-337 · motion 能力主题无关通用化
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B13，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：把本次 Remotion 动画从「太阳系场景专用」抽成主题无关的通用范式，使 agent 会话能自发套用而非针对单场景硬编码。新建 `skills/code-driven-explainer/references/motion-patterns.md`（8 范式库：轨道 / 平移 / 呼吸 / 旋转 / 序列揭示 / 拖尾 / 量级对比 / 收敛发散 + 可读性四原则：静止参照 / 拖尾残影 / 合理速率 / 别用 title 压暗 + 决策表 + 契约坑 + 复用代码索引）；`SKILL.md` 动感基线由太阳系举例改为通用决策表 + 指向 `motion-patterns.md`；`flow-demo.mjs` 用齿轮旋转 + 信号流动（`rotateSegs` / `travelSegs`）证通用性。`scripts/remotion-verify/headless-entry.tsx` + `render-headless.mjs` 提供本机无头出片闭环（34s 渲 360 帧），免去桌面端依赖。`explainer-patterns.md` 同步指向 `motion-patterns.md`。
- **涉及文件**：`skills/code-driven-explainer/SKILL.md` / `skills/code-driven-explainer/references/{motion-patterns,explainer-patterns}.md` / `scripts/remotion-verify/{flow-demo,headless-entry,render-headless}.mjs`
- **落地/验收**：本批（与 CV-336 同批）。`SKILL.md` **8558 B**（< 11KB 闸）；manifest 双验证 **0 错 0 警**；`flow-demo` 抽帧证明齿轮 / 信号在动。

#### CV-338 · orbit/draw 语义原语契约与校验

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：二期 1a-①（A1）。给 `BaseTrack` 增两类**语义原语**——`orbit`（`center` 必填 + `radius` 1~100 + `startAngle` / `periodInFrames` / `direction:'cw'|'ccw'`）与 `draw`（`to` 0~1 + `startFrame` / `durationInFrames` / `easing`），并把 `shape` 扩 `path` 载体（`d` / `strokeWidth` / `draw`）。**位置来源三选一互斥**（D-02 选 C）：`orbit` ／ `transform`·`animate` 的 x,y ／ 缺省 50,50 —— 同时声明直接**报错拒收**，不静默择一。纯函数 `orbitStateAt()` / `drawProgressAt()` 落 `timing.ts`（零 Remotion 依赖，可单测）；`KNOWN_BASE_TRACK_KEYS` / `KNOWN_TRACK_KEYS.shape` 同步（漏同步会让新字段被当成「契约外」告警）。
- **涉及文件**：`src/remotion/manifest.ts` / `src/remotion/timing.ts`
- **落地/验收**：提交 `4017f8f908`。`tests/manifest-phase2.test.mjs` 14 断言（含 8 组新校验与三条互斥分支）全绿；夹具 `phase2-demo.mjs` 过产品校验器 **0 error 0 warning**。

#### CV-339 · 语义原语组件接线与 skill 同步

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：二期 1a-②。接线侧三件：① `resolveAnimatedStyle`（**唯一接线点**）实现位置优先级 `orbit > transform/animate 的 x,y > 50`，并把 `orbit` 计入 `positionDeclared`（否则 orbit 轨会被 transform 缺省值反压）；② `Shape.tsx` 的 `path` 分支——全画布 SVG + `pathLength={1}` + `strokeDashoffset: 1 - progress` 做生长、`vectorEffect="non-scaling-stroke"` 防 `preserveAspectRatio="none"` 把描边拉变形；③ skill 与工具描述同步（`manifest-contract.md` 字段表与互斥规则、`motion-patterns.md` 公转范式、`SKILL.md` 触发词、`render_composition` 参数说明）——**漏同步等于能力不存在**，模型不会写。
- **涉及文件**：`src/remotion/animated-style.ts` / `src/remotion/components/Shape.tsx` / `skills/code-driven-explainer/{SKILL.md,references/manifest-contract.md,references/motion-patterns.md}` / `src/host-tools.ts` / `scripts/remotion-verify/{phase2-demo,entry}.mjs,tsx`
- **落地/验收**：提交 `4017f8f908`。`SKILL.md` **9.4KB**（< 11KB 闸，`skill-catalog` 10 断言全绿）；夹具 23 轨 / 420 帧单 manifest 覆盖全部新原语。

#### CV-340 · 长片渲染队列与进度通道（D1）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B14，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：二期 1b。新文件 `render-queue.ts` 是队列唯一状态机：并发 **1** / 在册上限 **4**（第 5 单立刻 `CS-USER-ERR`，不让长片把内存堆爆）/ 严格 FIFO（`pickNextJobId` 为唯一改口点）/ 结算后保留 **16** 条历史供观测。**超时从「派发时刻」起算**而不是入队时刻——否则排队时间会吃掉渲染预算，长片必假超时（与 CV-220 生成队列同一类教训）。进度通道：客户端按 **3% 台阶**节流 → 本地 store（`render-progress.ts` + `RenderProgressBadge`，z-index 25，不动画库层序）＋宿主 `POST /remotion/progress`（幂等，回 `{ok,applied}`）；`GET /remotion/jobs` 仅供观测，**产品侧无调用方，勿当死代码删**。
- **涉及文件**：`src/remotion/{render-queue.ts,render-job.ts,routes.ts}` / `src/client/{api.ts,index.ts,render-progress.ts,RenderProgressBadge.tsx,StudioFrame.tsx}`
- **落地/验收**：提交 `4017f8f908`。`tests/remotion-render-queue.test.mjs` 7 断言（FIFO / 上限第 5 单拒收 / 超时从派发算 / 历史裁剪）+ 既有 `remotion-render-job` 全套回归全绿。

#### CV-341 · 轨级效果栈 fx（A2）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：`BaseTrack.fx` 单值枚举 `glow | stroke | shadow | blur | maskFade`（**不做组合数组**——组合让模型乱搭）。**命名纠错**：路线图原写 `effect`，与 `TransitionTrack.effect` 撞车（值域与语义都不同，`KNOWN_TRACK_KEYS` 无法区分）⇒ 改 `fx`（D-11）。折算统一在 `resolveAnimatedStyle` 的 `fxStyles()`（filter / textShadow / maskImage / boxShadow），组件只负责贴——写进组件就会出现「某个组件忘了读」。
- **涉及文件**：`src/remotion/{manifest.ts,timing.ts,animated-style.ts}` / `src/remotion/components/{Shape,TextCard,ImageClip,VideoClip}.tsx`
- **落地/验收**：提交 `4017f8f908`。`manifest-phase2` 覆盖非法 fx 拒收；`remotion-timing-phase2` 断言 5 值折算结果与「未声明即恒等」。

#### CV-342 · 形状族 arrow/triangle/star/polygon（A3）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：`SHAPES` 由 4 值扩到 9 值（`rect/circle/line/gradient/path/arrow/triangle/star/polygon`）。**偏离计划**：不装 `@remotion/shapes` —— ① 沙箱装不进 `node_modules`；② 几何落纯函数才可单测；③ 少一处锁版风险。新文件 `shape-geometry.ts` 手写顶点计算（统一 0–100 归一化盒、`RADIUS=48`、3 位小数防浮点抖动），`Shape.tsx` 多边形族走同一入口。老 4 形状仍走原 div 实现 ⇒ 老 manifest 逐像素不变。
- **涉及文件**：`src/remotion/{shape-geometry.ts,manifest.ts}` / `src/remotion/components/Shape.tsx` / `tests/remotion-lockstep.test.mjs`
- **落地/验收**：提交 `4017f8f908`。`shape-geometry` 顶点数/闭合/盒内不溢出断言全绿；二期文档 §2.15 已登记该偏离。

#### CV-343 · 转场库扩 wipe/clock/flipX（A4）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：`EFFECTS` 由 4 值扩到 8 值：`wipeLeft` / `wipeRight`（`inset` 裁切）/ `clock`（`conic-gradient` 遮罩）/ `flipX`（`rotateY` + opacity 压制）。全部**按帧求值**（`transitionOverride` 返回样式串），不用 CSS `transition`/`@keyframes`（逐帧截图走真实时钟 ⇒ 同 manifest 两次渲染不一致）。`Transition.tsx` 的 identity 判定同步扩三项（clipPath / maskImage / rotateY），缺一项就会给普通转场白加一层合成。**踩坑记录**：`flipX` 的 `perspective` 必须写进 `transform` 串且在 `rotateY` 之前——写成元素的 `perspective` 属性只对**子元素**生效，自身会退化成水平压扁。
- **涉及文件**：`src/remotion/{manifest.ts,timing.ts}` / `src/remotion/components/Transition.tsx`
- **落地/验收**：提交 `4017f8f908`。`remotion-timing-phase2` 断言四式在 0/50%/100% 三点的插值值与恒等边界；`frame-diff.mjs` 提供真渲两帧像素差取证（psnr）。

#### CV-344 · textCard 自适配排版（A5）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：`fitTextPolicy()` 落 `timing.ts`（「文本 + 可用宽高 → 字号档 / 行数 / 是否需要裁」的**策略**是纯函数；`measureText` 这类需要 canvas 的测量不进纯函数）。**兼容红线**：`TextCard` 的 `fitOrKeep()` 在「字号未降且未溢出」时**原样返回原文**，只有真的收缩才改写 —— 保证老 manifest 排版逐像素不变。**偏离计划**：不装 `@remotion/layout-utils`（同沙箱原因），宽度按字符类别系数估算；估算误差由 `fitOrKeep` 的保守分支兜住。
- **涉及文件**：`src/remotion/timing.ts` / `src/remotion/components/TextCard.tsx`
- **落地/验收**：提交 `4017f8f908`。`remotion-timing-phase2` 断言四态（短句不缩 / 长句降档 / 超长裁行 / 空文本）与「不缩即原样」；字号基线经 `git diff` 核对未变。

#### CV-345 · audioViz 音频可视化轨（B1）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：新增第六种轨 `audioViz`（`src` / `bars` / `color` / `mode:'bars'|'mirror'` / `gain` / `heightPercent` / `position:'bottom'|'top'`）。两层：① 浏览器侧 `decodeAudioData` → **512 格 RMS 包络**归一化（`useAudioAmplitudes`）；② 「振幅数组 + 帧 → 柱高」是纯函数 `waveformBars()`（可单测）。🔴 **必须 `delayRender`**：解码是异步的，不阻塞首帧就会拍到「还没波形」的帧 ⇒ 帧数取决于机器快慢 ⇒ 破确定性铁律；已加 10s 兜底放行。解码失败静默降级画基线（不炸渲染）。
- **涉及文件**：`src/remotion/components/{AudioViz.tsx,Root.tsx,index.ts}` / `src/remotion/{manifest.ts,timing.ts}`
- **落地/验收**：提交 `4017f8f908`。`remotion-timing-phase2` 断言 `waveformBars` 的帧映射 / gain / mirror 对称；夹具含一条 audioViz 轨供真渲看波形。

#### CV-346 · 渲染前探真实时长（B2）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：`probeManifestDurations()` 用 `<video>` 的 `loadedmetadata` 探真实时长（8s 超时、只探 `video` 轨、吃 `signal` 免卡在预览闸门之前），`applyProbedDurations()` 把真值写回 `durationInFrames`——**校正后必须重过 `validateManifest` 仍 ok 才采用**，否则保留原值并告警（宁可时长偏差，不可产出一份非法 manifest）。渲染入口改用 `probedManifest`（`defaultProps` 与 `inputProps` 同源）。
- **涉及文件**：`src/client/remotion-render.ts`
- **落地/验收**：提交 `4017f8f908`。类型检查通过；该路径属浏览器行为，真渲验收时一并看（X-02 人跑）。

#### CV-347 · 渲染失败分类与有界重试（D2）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **详情**：`classifyRenderFailure()` 把失败分成 `capability` / `encode` / `asset` / `timeout` 四类，`isRetryableRenderFailure()` **只让 `encode` 重试**（能力不支持重试是白烧时间，资源缺失重试同样必然失败）。`renderManifestOnWebWithRetry()` 缺省 `maxAttempts=2` / `retryDelayMs=600`；重试前**先 abort 上一次**（否则两个编码器同时跑）。
- **涉及文件**：`src/client/remotion-render.ts` / `src/client/index.ts`
- **落地/验收**：提交 `4017f8f908`。分类表随 `remotion-timing-phase2` 覆盖；重试路径在真渲失败场景才走到，归入桌面验收。

#### CV-348 · compose 旁白音轨判定（D6）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B14，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：真因比原判断窄——`StudioAudioComposition` 早就有 `voiceOver` / `bgm+voiceOver` 等 8 值（`contracts/canvas.ts:110-118`），缺的是 `compose.ts` 只认 `bgmNodeId`、**从不产出 voiceOver** ⇒ `tts_voiceover` 产物被当配乐：角标显示「纯 BGM」+ 按 0.35 铺底把人声压没 + 首尾淡入淡出咬字 + 触发「BGM 必须不短于成片」误报。修法三件：① `resolveAudioMixRole()` 判角色（`toolName === 'tts_voiceover'` 硬判据 → 标题关键词兜底 → 缺省 `bgm`）；② `buildAmixArgs(role)`——旁白**满音量、不加深浅淡出**、短于成片只提示不报错；③ 音轨构成收敛到唯一实现 `audioCompositionFrom()`（`deriveAudioComposition` 委托它）⇒ 角标与工具结果同源，不会再分叉。`ComposeOptions.mixRole` 提供强制覆盖口。
- **涉及文件**：`src/compose.ts` / `src/remotion/manifest.ts` / `src/host-tools.ts` / `tests/compose-mix-role.test.mjs`
- **落地/验收**：提交 `4017f8f908`。`compose-mix-role` 7 断言（toolName 判据 / 关键词兜底 / 旁白满音量 / 无 afade / 短于成片仅提示 / 构成 8 值 / 覆盖口）。

#### CV-349 · 覆盖层主题随切换实时刷新（REQ-022 故事板覆盖层修正）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B14，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：用户在设置里切浅色/深色后，故事板覆盖层要关闭再打开才换色。根因：`ThemeRuntime` **不暴露 `subscribe`**，宿主只在 `theme/change` 上广播；覆盖层色板写在 iframe URL 上，组件拿不到重渲染信号就不会重新加载 ⇒ 停在旧色板。修法：注入面透出 `subscribeTheme`（宿主 `theme/change`；`contracts.ts` 契约 + `index.ts` 接线），覆盖层用 `useSyncExternalStore` 订阅主题快照（引用在变化前稳定，可作 snapshot），并据它派生 `sbLight` / 容器底色 / iframe URL。
- **涉及文件**：`src/client/contracts.ts` / `src/client/index.ts` / `src/client/StudioFrame.tsx` / `tests/storyboard-theme-live.test.mjs`
- **落地/验收**：接线守卫 `storyboard-theme-live` 2 例（注入面契约 + index 接线到 `theme/change`；覆盖层订阅快照并据它派生色板与 iframe URL）。验证链全绿：typecheck / 沙箱三段 build / verify:loader / `test:smoke` **1877·1877、基线 0**。**⚑ 待桌面验收**：设置里切浅色/深色，覆盖层应立即换色（无需关闭再打开），深↔浅各来回一次。

#### CV-363 · REQ-035 渲染可靠性 P0：认领/改派/看门狗 + 工单诊断 + 字段语义
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：智能手表成片 49 次 `render_composition` / **39 次 `CS-RENDER-TIMEOUT`** / 0 成片。Phase 0 用真机日志定死根因：**工单基本没走隐藏渲染窗口** —— 全天 `滞留渲染工单` 改派日志 **0 次**；`CS-RENDER-TIMEOUT` 恰好 39 条与会话逐一对应；`RenderHost 已创建` 8 次 / `销毁(idle)` 7 次，而销毁时刻 = 最后一次 `touchRenderHost()` + 5min（`lifecycle.ts:15`，忙时不回收），每次都落在「该时段零成功渲染」之后 ⇒ 那段时间窗口从未取到单。五个结构性缺陷一次修完：
  1. **派单闸与改派闸共用 `renderHostReady()`**（`status.ts:108`）：闸一关，新单推给画布页，**同时**禁止窗口接管 ⇒ 死锁。新增 `renderHostCanTakeOver()`：`booting/idle/rendering` 可接管，`error/unsupported` 不可。
  2. **`clientClaimedAt` 一次打点即永久放弃改派**（`render-job.ts:295` 旧判据）：claim ≠ 在渲。改三档滞留判据 `clientJobOrphanReason()`：未认领 15s / 认领后无进度 20s / 开渲后停滞 90s，原因串进 `onTakeover(jobId, reason)` 日志。
  3. **client 单无看门狗**（`armHostWatchdog` 只给 host 单装）：改 `armLivenessWatchdog`，两种执行者都装；新增 `job.maxProgress` 作为「真的开渲了」的唯一硬证据；**有窗口可接管时主动让位给改派（重渲），没窗口才判死**，避免误杀编码尾巴。
  4. **冷启预算 3s**（`pickExecutor`）：窗口要创建→loadURL→拉 bundle→自检→首次自报，3s 是纸面值 ⇒ 首单几乎必然判给画布页。提到 8s（`RENDER_HOST_WARMUP_MS`）。
  5. **工具超时不通知页面**：页面 `currentJobId` 非空后 `pollOnce` 永久跳过 ⇒ 后续每单必挂（重启客户端能解开，所以「重启有时管用」）。工单载荷下发 `deadlineAt`，页面到点自 abort（留 500ms 让宿主超时先落袋）。
  配套：`RenderJobDiagnostics` + `describeDiagnostics()` 使成功/超时/看门狗三条路都带快照并进模型可见文本（`工单：画布页 · 未认领 · 无首帧 · 用时 90.0s`）；`CS-RENDER-TIMEOUT` 文案删掉「请确认画布页面已打开且可见」（与工具描述互斥、被四档窗口实测否证 333/336/333/336ms）改带 `{diagnosis}`；报告字段修正（新增 `prepareMs`/`renderMs`，`msPerFrame=renderMs/frames`，`encodeMs`→`encodeDoneAtMs`（它是 `onProgress().doneIn`＝编码完成**时刻**），**删 `warm`**（硬编码 false 的假字段））；`probe:true` 探针不落画布节点/不抽帧/跳过体检（事故里最后一次探针把成片节点覆盖成 10 帧黑屏）。
- **涉及文件**：`src/remotion/render-job.ts` / `src/render-host/status.ts` / `src/render-host/main.ts` / `src/client/api.ts` / `src/routes.ts` / `src/host-tools.ts` / `src/client/remotion-render.ts` / `src/client/render-job-executor.ts` / `src/errors/catalog.ts` / `src/param-guard.ts` / `tests/render-host-takeover.test.mjs`（新增 10 条）
- **落地/验收**：提交 `8d378f14fa`。tsc 三套全过；新增 10 条 + 既有渲染相关 43 条全绿；全量 smoke **2119·2119、基线外新增 0**。**⚑ 待桌面验收**：见 `plans/REQ-035-真机验收清单-20261024.md` Z-1..Z-7。**注意：本条推翻 CV-359 的「claim 过就永不改派」判据**。

#### CV-364 · 编排体检去重/呼吸豁免 + inspect_image 能力对齐 + 资产生命线
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：三处「工具说了自己做不到的事」：
  1. **ML-04 刷屏**：原实现按**动画分段**逐条 push，同一条轨上 3 段长呼吸就产出 3 条一模一样的 `ML-04`（事故里 3 条 glow 轨刷出 14 条），把真告警挤出 `MAX_ISSUES`。改 `(code, at)` 去重；并加**往复呼吸豁免**：一条轨的动画首尾状态相同（`from ≈ to`，容差 0.6）即判循环脉动，长时长是设计意图，不再被判「动画拖沓」。
  2. **inspect_image 描述失真**：旧描述写「这是唯一的像素真值来源——不要再手写 PNG 解码脚本」，实测深色屏压深色背景时 `bbox-dark` 退化成整图（threshold 收到 8 仍占 97.3% 宽），agent 只能自写解码器（事故里为此写了 9 个脚本、耗 1.5h）。改：新增 `mode:"grid"`（32×18 亮度表 + 最暗/最亮块坐标，直接回答「目标在画面哪一块」）；`bbox-*` 加 `region`（画布百分比中心语义）限定扫描区；覆盖率分母改为**扫描区**且 >90% 时显式告警「包围盒已退化，这次结果不能用来定位」；描述如实交代边界并给 grid/region 出路。
  3. **资产生命线**：`asset-gc` 的「根目录孤儿物理删除」是本次 `watch-hero.png` / `watch-720.png` / `glow-baked.png` 一起消失的真凶（此后连历史工件都无法重放）。改为**只登记不删**（`AssetGcResult.orphansRemoved:number` → `orphans:string[]`，客户端 api 类型同步）；素材缺失报错补「同目录相近文件」提示（`watch-hero.png` 丢了但 `watch-720.png` 还在时可直接改 `src` 自救）。
- **涉及文件**：`src/remotion/motion-lint.ts` / `src/inspect-image.ts` / `src/host-tools.ts` / `src/asset-gc.ts` / `src/client/api.ts` / `src/param-guard.ts` / `tests/remotion-motion-lint.test.mjs` / `tests/inspect-image.test.mjs` / `tests/asset-gc.test.mjs` / `tests/asset-history.test.mjs`
- **落地/验收**：提交 `ed1831d6c0`。motion-lint +3、inspect-image +4（含「bbox 退化」与「region 命中」双向）；全量 smoke **2132·2132 全绿**。

#### CV-365 · 16 条引擎契约入库（文档↔源码守卫）+ skill 纪律补强
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：
  1. **引擎契约入库**：`code-driven-explainer/references/manifest-contract.md` 新增「实现细节」16 条，都是**读源码才看得到**的组件层事实（事故里 agent 为此读了 27 次源码、烧 1.5h、触发 5 次压缩）：circle 直径只由 `box.w` 决定（`height:0` + `paddingBottom:w%`，`h` 被忽略）；line 的 `box.x` 是左缘（居中用的 `translateX(-50%)` 被换成 0）；bullets 圆点常显无开关、18px + 24px ⇒ 文字左缘固定偏 42px、容器固定 900px；bullets 的 `typewriter` 用整卡帧推进 ⇒ 逐行打字必须拆轨；title 带 `rgba(0,0,0,0.35)` 全屏蒙版、subtitle 固定底部居中；自动排版只缩不放（0.94 递减）⇒ 放大只能 `transform.scale`；`shape` 的 `box` 不能被 animate、但 animate 的 `x/y` 会覆盖 `box.x/y`；`transition` 作用于整条轨；`fx:glow` 固定冷蓝；`temperature>0` 走 -12deg（暖）、**冷调必须给负值**；path 坐标 0–100 双轴且 `preserveAspectRatio="none"`（非等比）；`durationInFrames === max(end)`、`exit ≤ 轨道时长`；`render_composition` 别传 `projectId`、长片走 `manifestPath`。
  2. **文档不漂移守卫**：新增 `tests/manifest-contract-doc.test.mjs` —— 10 条「文档短语 ↔ 源码正则」对码（源码改了文档没跟即红）+ 章节编号连续性 + 旧口径残留检查（`不要再手写 PNG 解码脚本` 不得复现）。
  3. **skill 纪律**：`SKILL.md` 补「有下一步就别停轮」（事故里阶段成功后白等 36 分钟）、「先看工单再看内容」（`工单：…` 显示未认领/无首帧、或最小探针 >1s/帧 ⇒ 判环境问题、停止缩 manifest）、`CS-RENDER-TIMEOUT` 按诊断三分类处置。SKILL.md 10.1KB（≤12KB 闸内）。
- **涉及文件**：`skills/code-driven-explainer/references/manifest-contract.md` / `skills/code-driven-explainer/SKILL.md` / `tests/manifest-contract-doc.test.mjs`（新增 11 条）
- **落地/验收**：提交 `30c5a51166`。全量 smoke **2143·2143 全绿**（+11）。踩点：文档原本**没有** `inspect_image` 提及，新守卫的「引导不能删」断言一开始红，顺手补了像素定位引导。

#### CV-366 · REQ-035 G1–G4 skill/工具可理解性审计收口
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：审计对象是「模型拿到工具与文档后能不能一次做对」。五处缺口，全部已修：
  1. **G1 `scaffold_manifest` 未串联**：工具存在但 skill 流程里没有它的位置，agent 仍然手搓 manifest 骨架。
  2. **G1b 解释器 skill 不指工具总表**：`code-driven-explainer` 遇到工具问题只能去读源码，先补指向 `references/toolchain.md`。
  3. **G2 `id` 未标必填**：`render_composition` 的 `manifest.id` 缺失是事故第一轮报错的直接原因，参数描述里补必填语义。
  4. **G3 工具描述瘦身（主要收益）**：`render_composition` 描述 **6,628 → 1,167 字符（-82%）**。原描述把整套 manifest 契约又抄一遍（easing 13 档 / orbit / startAfter / shape 全表 / transition 效果表 / audioViz 参数 / look 参数），与 `manifest-contract.md` 33KB 形成**两套事实 ⇒ 必然漂移**（`inspect_image` 那次「唯一真值来源」失真就是这么来的），且每轮白付上下文。现只留：何时用 / 两条入参通道 / **5 条硬边界** / 质量档 / probe / 返回构成 / 体检提示，细则一律指向契约分册。全部工具描述+schema **41,642 → 36,181 字符**。
     瘦身被 `remotion-shape-box` 守卫拦下一次 —— 这说明有一批事实是**刻意钉在"永远在场"层**的：确认 **7 条必须留在描述里**（`manifestPath` / 尾部完整性校验 / 时长判据原文 / 隐藏渲染窗口 / 关掉整个 App 会中断渲染 / `x/y` 是形状中心 / 铺满写法 `{x:50,y:50,w:100,h:100}`），其余才允许下沉。
  5. **G4 错误码对照表**：新增 `skills/code-driven-explainer/references/errors.md` —— 10 个错误码 ×「何时出现 / 该改什么 / 别做什么」，外加 3 条通用原则（不要原样重试 / 定位是准的按点改 / 区分内容问题与环境问题）。SKILL 遇错处理顶部挂指引，不再只有 3 条。
- **涉及文件**：`src/host-tools.ts` / `skills/code-driven-explainer/SKILL.md` / `skills/code-driven-explainer/references/errors.md`（新增）/ `skills/canvas-studio-creation/references/toolchain.md` / `docs/canvas-studio-tools.md` / `docs/plans/2026-10-25-Remotion-skill与工具可理解性审计.md`
- **落地/验收**：提交 `2e7c71491f`（G3/G4）+ `f37260856a`/`f84ce72760`（G1/G1b/G2）。守卫：`remotion-shape-box` / `render-tool-contract` / `render-host-executor` / skill 系列 158 条全绿，全量 smoke 0 红。
- **踩点**：**改工具描述前必须先 grep 测试断言** —— 上述 7 条短语被三个测试文件钉死，删了直接红（这次就是靠它发现的）。

#### CV-367 · 故事板强约束 L1–L4（单一放行点 + auto 落地 + 状态自愈 + 老项目迁移）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **病史**：会话 #5（2026-10-25）187.6 分钟 / 219 步 / 211 次 bash（读源码 89 + python3 88）/ 6 次压缩，而 `render_composition` **0 次**。用户 @36min 当场质问「故事板完成了吗？就开始设计图片？」—— 故事板被跳过从推断变成实证。根因是三份判据互相放水：① `approval-gate` 的 `mode !== 'confirm' → 放行` 让 auto 模式全开；② `state` 判据不看 `landed`；③ `landStoryboard` 内部只管「能不能落」。
- **四层落地**：
  1. **L3 auto 自动落地**（`host-tools.ts`）：`write_storyboard` 在 `mode==='auto'` + **收尾信号 `awaitingLanding:true`** + `blockers` 清零 + 开关开 时直接调 `landStoryboard`。**为什么必须要收尾信号**：`blockers` 只答「能不能落」不答「写完没有」—— 推荐的写序在写完 §04 那一笔就已清零（§03/§05 不是 blocker），只看 blockers 会在半途落地，而落地即进 `executing`、后续分节再也写不进去。落地失败**不吞错**（故事板已存、说清「落地失败 + 去哪重试」）。开关 `CANVAS_STUDIO_AUTO_LAND_STORYBOARD=0` 可退回。
  2. **L1 单一放行点**（新 `src/storyboard-gate.ts`）：`STORYBOARD_GATED_TOOLS`（8 个产线工具 + `write_script`）统一在工具工厂出口套一层 `assertStoryboardLanded`，**判据只看 `storyboard.json.landed`，与 mode / state 无关**。`approval-gate.ts` 的产线拦截分支与 `STORYBOARDING_EXTRA` 一并删除，`FORMAL_TOOLS` 导出供对账测试同时 import 两处。错误码新增 **CS-STORY-001**（文案三条出路、不出现「豁免/跳过」）。
  3. **L2 状态自愈**（`healStoryboardState` + `GET /canvas-studio/workflow`）：`landed` 存在而 `state` 仍停在 `storyboarding` 时补推 `executing`。**只修显示不放行** —— 否则自愈就成了写坏 state 即可开工的后门。
  4. **L4 老项目迁移**（新工具 `adopt_canvas_as_storyboard` + 新 `src/storyboard-adopt.ts`）：从画布已有分镜卡反推 §04（`sbRef` 优先、`title` 仅历史卡兜底且留 warning；卡面 `【镜 N】/【运镜】/【声音】/【旁白】/【英文 prompt】/【面部】` 逐行解析；缺时长兜底 3s/90 帧；读不出 id 的卡跳过并计数）。**只还原卡上真有的事实**，§02/§05/§03 原文留空并进阻断项。这是「不豁免存量」能落地的前提。
- **已知边界**：`approval-gate` 仍保留「未落地时不许**绑镜**出图」这一条旁路拦截（`shotBound` 的 `image_generate` 家族），它仍受 `mode` 影响 ⇒ **auto 模式下绑镜出图不受拦**。彻底收敛需要 gate 能看「本次是否绑镜」，属下一批。
- **涉及文件**：`src/storyboard-gate.ts`（新）/ `src/storyboard-adopt.ts`（新）/ `src/host-tools.ts` / `src/approval-gate.ts` / `src/errors/catalog.ts` / `src/routes.ts` / `src/tool-presentation.ts` / `skills/canvas-studio-creation/references/screenplay.md` / `skills/canvas-studio-creation/references/toolchain.md` / `docs/canvas-studio-tools.md` / `docs/README.md`
- **测试**：新增 `tests/storyboard-auto-land.test.mjs` 7 条（auto 落地 / blockers 非空不落 / 没信号不落 / confirm 不变 / 开关回滚 / 画布写失败不吞错 / 连调不重复铸卡）、`tests/storyboard-gate.test.mjs` 7 条（名单两处对账 / 9 工具 × confirm·auto 全拦 / 已落地放行 / state 派生 / 损坏不放行 / 开关回滚）、`tests/storyboard-adopt.test.mjs` 7 条（sbRef 优先 / 正文解析 / 标题兜底留痕 / 无号跳过 / 同 scene 合并 / 缺字段兜底 / 非分镜卡）。
- **连带修**：`tests/workflow-gate.test.mjs`（假 registry 补 `storyboardFile`；放行类用例改用真实落地，因为「只翻 state 就放行」这条路径已不存在）、`tests/approval-gate.test.mjs`（改断言方向：产线拦截已迁出，加回来会红）、`tests/quality-check.test.mjs` / `filename-consumability.test.mjs` / `text-guard.test.mjs`（只测工具自身行为，顶部关闸）。

#### CV-368 · shotcraft 本地化 P0/P1（逐点取色 / 布局表 / 分组坐标 / 契约分册 / 卡册）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **病史**：会话 #5（2026-10-25）187.6 分钟里 **88 次 python3**、**24 次源码探索**、`render_composition` 0 次。两件事最贵：① 每镜手算「表盘在哪、占多大」（工具只有区域统计，没有取点色）；② 为了解字段语义去读组件源码。本批正对这两件事，**不引入 video-shotcraft 的任何资产或代码**（`demos/*.tsx` 是 React 组件，我们的产物是 manifest DSL，「模型不写代码」是架构约束）。
- **六项落地**：
  1. **`inspect_image` 加 `mode:"sample"`**（`src/inspect-image.ts` `samplePixels()` + 工具分支）：`points:"30,40;50,60"` → 每点返回像素坐标 / `#rrggbb` / rgb / 亮度。越界坐标**夹回并标记 `clamped`**（不静默 —— 「要的是边缘」与「坐标写错了」必须能分辨）。工具描述补「不要再手搓 PNG 解码脚本」。
  2. **新工具 `layout_table`**（`src/layout-table.ts`）：项目 `layout.json` 存命名矩形（画布百分比、`x/y` 中心语义），`action`: read / write / clear。**关键设计：它是工作台不是渲染输入** —— `render_composition` 不读它，返回的是「可粘进 manifest 的 `box` 片段」。这样不违反「唯一事实源」铁律，也不会出现「layout 说 30、manifest 写 32」。校验：`w/h > 0`、四边落在 0–100、名字字母开头 ≤40 字符；非法条目丢弃**并报数**。
  3. **manifest `groups` / `group`**（新 `src/remotion/groups.ts` + `render_composition` 入口 `expandGroups`）：组声明绝对矩形，成员轨 `box` 用**组内 0–100**，宿主侧**预展开**成绝对坐标 —— 渲染器 / 校验器 / 客户端都看不到组（否则「组内 x」与「画布 x」变成两套坐标）。**只作用于 `box`**（`animate` 的 `x/y` 始终是绝对百分比，否则「从组外飞入」做不出来）；**不支持嵌套**；未知组名 / 成员轨缺 `box` ⇒ **拒收**（静默降级会得到「位置对不上但没人报错」）；没写 `groups` 时零变化。
  4. **`references/animation-and-assets.md`（G6）**：逐字动画（`textUnitProgress` 的 delay = `wordDelayFrames × index`、缺省 1/3、`unitDurationInFrames` 缺省 12、`easeOutCubic`、整卡 vs 逐行的边界）、图片轨（`fit` 缺省 `cover`、kenburns 推幅 1.0→1.08、`kenBurns:true` 是死字段、`src` 不接受 `@ref`）、素材核对（宿主侧 `existsSync` + ffmpeg 真值，缺失硬失败）、形状几何（star 内半径 0.45、起始角 -90°、`path` 必须有 `d`、`animate` 覆盖 `box.x/y`）。
  5. **`references/shot-cards.md` 卡册**：14 张可直接粘的片段（标题/字幕/数据/版式/转场/素材 5 类）+ 与 shotcraft 157 卡的**分类对照骨架**（逐卡待 clone 后填）。守卫 `tests/shot-card-library.test.mjs` 把每个片段包成 manifest 过 `validateManifest` —— **写完当场抓出 3 处错**：`exit.mode` 不存在（真名是 `to`）、`src` 写 `@ref` 被拒、`shape:'path'` 缺 `d`。
  6. **`image_generate` 跟随项目画幅**（`runGeneration`）：未显式传 `aspectRatio` 时读项目 `plan.aspectRatio`。只作用于出图类（视频画幅由首帧/端点决定）。
  7. **`scaffold_manifest` 加 `theme` 主题预设**（新 `src/remotion/themes.ts`）：四套（cold-tech 缺省 / ink-press 提亮版 / warm-ember / neon-data），一次展开成底色 + 背景层 + 强调色 + 动效基线建议。**关键设计：manifest 里不存 `themeId`** —— 只存展开后的颜色值，所以不存在「主题说 A、轨道写 B」的漂移面（与 `layout_table` 同一套哲学：工作台可以有抽象，产物只存真值）。未知主题名回落缺省并在返回文本里明示 `fellBack`。只提供深色主题：`textCard` 正文色由 variant 固定为浅色系，浅底主题必然撞车（守卫 `tests/render-themes.test.mjs` ⑤ 用亮度 < 80 钉住）。
- **补 CV-367 的已知边界**：`runGeneration` 在 `shotBound` 为真时也过 `assertStoryboardLanded` —— **auto 模式下「绑分镜出图」从此同样被拦**（这条旁路过去受 `mode` 影响，是会话 #5 里 3 小时出图的路径）。
- **涉及文件**：`src/inspect-image.ts` / `src/layout-table.ts`（新）/ `src/remotion/groups.ts`（新）/ `src/host-tools.ts` / `src/param-guard.ts` / `src/tool-presentation.ts` / `src/errors/catalog.ts`（CS-STORY-001 文案第 2 条改指 `adopt_canvas_as_storyboard`）/ `skills/code-driven-explainer/references/{animation-and-assets.md,shot-cards.md}`（新）/ `manifest-contract.md` / `skills/canvas-studio-creation/references/toolchain.md` / `docs/canvas-studio-tools.md`
- **测试**：新增 `tests/layout-table.test.mjs` 7 条、`tests/render-groups.test.mjs` 6 条、`tests/shot-card-library.test.mjs` 2 条（14 片段全过校验）、`tests/render-themes.test.mjs` 5 条（表自洽 / 缺省同色 / 未知回落明示 / guidance 带基线 / 只深色）、`tests/inspect-image.test.mjs` +2 条（sample 取色 / 越界夹回）、`tests/manifest-contract-doc.test.mjs` +2 条（G6 文档↔源码 9 条对码）。连带修 `tests/generate.test.mjs`（顶部关闸：本文件不测故事板门禁）。
- **未做（明确记账，不是遗漏）**：
  - **SFX 音效**：不是"缺素材"而是**缺承载能力** —— `TRACK_TYPES` 只有 video/image/textCard/shape/transition/audioViz，**没有音频轨类型**；`audioViz` 是把音频变成可视化，不能播放音效。要做必须先加 `audio` 轨 + 组件 + 混音，属 L 级；且 shotcraft 的 149 个 SFX 是**逐条授权**，选曲与授权审查不能由代码侧决定。
  - **B4-1 从源图重建素材**：需要完整设计「重建」语义（用哪个 prompt / 是否覆盖节点 / 失败怎么办），`asset-history.ts` 目前只有 load/record/markDeleted/prune，**没有 restore**。M 级，需单独一批。
  - **B5 字体性能**：等真机 `prepareMs` 基线（没有基线就动打包链等于蒙眼改构建）。

#### CV-369 · 素材就绪门禁 + 卡片素材需求 + 片型配方（"每次临时组织素材"的结构性解法）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **病史**：素材组织是会话 #5 里最贵的一段（@51–@143min 全在这上面），4 次用户纠正全是素材（裁不下来 → 背景色不对 → 换生图工具 → 直接甩图给 agent）。**根因不是缺模板**：`§07 素材清单`当时只在完成度里展示，落地不读它、出片不读它、seed 也不消费它 —— 它是个摆设，所以没有任何环节要求"先想清要什么素材，再动手"。
- **三层落地**：
  1. **§07 从「提示」升成「门禁」**（`contracts/storyboard.ts` + `storyboard-gate.ts`）：`status:"pending"` 现在是 **blocker**（`validateForSeed` 的 `enforceAssetReadiness`，默认 true，`CANVAS_STUDIO_ENFORCE_ASSET_READINESS=0` 可回退）。阻断项**逐条点名**素材名 + 类型 + 去哪拿（`需要用户提供 / 要从资产库取 / 要外部素材库 / 要生成`）。
     **必须配出路**：新增 `status:"waived"`（明确放弃）—— 只拦不给路的门禁等于功能不可用（CV-367 的教训）。
     新增两个字段：`neededBy`（这条素材服务哪些 shot，空 = 全片通用）+ `source`（`generated|user|library|stock`，缺省 generated）。`neededBy` 指向不存在的 shot ⇒ warning（清单与分镜脱节要能看出来）。
  2. **卡片册带素材需求**（`references/shot-cards.md` 顶部索引表）：14 张卡逐张标注要不要素材。**结论：只有 C2 左右分栏、E1 素材推拉这两类需要外部素材** ⇒ "素材组织慢"的主要矛盾不在选卡，在素材本身从哪来（尤其"把产品图里的表盘裁出来"，我们目前**没有抠图工具**）。
  3. **片型配方**（新 `src/remotion/recipes.ts` + `scaffold_manifest` 的 `recipe` 参数）：三套 —— `explainer-cards`（零素材科普图卡）/ `product-walkthrough`（需 1 张产品图）/ `story-arc`（需 2 张场景图）。一次给出**段序列 + 时间轴 + 每段用哪张卡 + 可直接填 §07 的素材清单**，并接管 tracks 骨架（每段一张占位文字卡，合法可渲）。
     时间轴算法：前 n-1 段向下取整、余数全给最后一段 ⇒ `Σ = 总帧数`（差一帧就被尾部完整性校验拒收）。
- **为什么是"配方"而不是"模板工程"**：shotcraft 的模板是完整 Remotion 工程（含 TSX），我们产物是 manifest DSL，搬不了也不该搬（"模型不写代码"是架构约束）。所以只固化**结构**：段 / 权重 / 卡片 / 素材需求；画面由卡册填、配色由主题给。
- **涉及文件**：`src/contracts/storyboard.ts` / `src/storyboard-gate.ts` / `src/storyboard-land.ts` / `src/host-tools.ts` / `src/remotion/recipes.ts`（新）/ `src/param-guard.ts` / `skills/code-driven-explainer/references/shot-cards.md` / `skills/canvas-studio-creation/references/toolchain.md` / `docs/canvas-studio-tools.md`
- **测试**：新增 `tests/storyboard-asset-gate.test.mjs` 6 条（pending 拦 / waived 放行 / 开关回退 / 幽灵 neededBy 告警 / source 缺省 / 多条逐条点名）、`tests/render-recipes.test.mjs` 6 条（配方自洽 / 时间轴严丝合缝 / 极端时长不塌 / 骨架过 validateManifest / 零素材承诺 / §07 片段可直填）。
- **未做**：**素材复用跨片**（同一主角/场景图在多个项目复用 —— 资产库已有 `@ref[lib:…]`，但没有"按角色/场景检索"的入口）；**抠图/裁切工具**（会话 #5 用户明确要求过，属能力缺口，需单独立项）。

#### CV-370 · shotcraft 吸收 R3：第二批镜头卡 F1–F10（取证 24/24 通过）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **内容**：从 shotcraft 124 卡按 D18 门槛筛 13 张候选，10 张用现有白名单字段复刻为 F 类：长卷急刹（多段关键帧）、数据飞线、扫描标注、马克笔下划线、首词组装、词槽轮换、高光扫过、UI 蒸发收尾、里程碑时间轴、进度环揭晓。Q12 取证 `2026-10-25T22-48-40` 全通过，稳态 9.6–29.6 ms/帧，无高成本卡。
- **涉及文件**：`skills/code-driven-explainer/references/shot-cards.md`（F 类片段 + 素材索引行 + 尾部 124 卡口径对照表）、cards.mjs 新增 10 张可渲样本（24 卡矩阵）
- **能力缺口登记**：6 条字段级缺口进 backlog（rotate / clip 揭示 / 空心字 / 渐变波前 / 点群 / 计数滚动）
- **取证**：24/24 通过（Q12 批次）

#### CV-371 · SFX 品类 12 个 + 授权账本（shotcraft 吸收 R4）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **内容**：`assets/audio/sfx/` 12 个 Mixkit 音效（免署名可商用，经 shotcraft 授权账本回溯原始 URL；绕开其 6 个无法溯源项），总量 804KB < 2MB 红线。`ATTRIBUTION.md` 逐文件记录 URL / 用途 / SHA-256；NOASSERTION 来源（talkcraft）声明不取。`shot-cards.md` 加 SFX 建议索引（12 卡 × 钉点），并声明渲染链忽略、manifest 禁写 sfx 字段。
- **涉及文件**：`assets/audio/sfx/*`、`ATTRIBUTION.md`、`skills/code-driven-explainer/references/shot-cards.md`
- **边界**：SFX 仅作选型建议（agent 汇报给用户外部补配），渲染链不消费。

#### CV-372 · BGM 卡点建议器 beat-suggest.mjs（shotcraft 吸收 R5）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P3
- **内容**：纯 JS WAV 解码（16/24-bit PCM）+ 分块 RMS 自适应阈值 onset 检测，输出节拍帧号 JSON（`--fps` / `--offset-ms` 校准）供排轨参考。120bpm 合成波自测通过。
- **边界**：**离线咨询工具**——不进渲染链、不加 manifest 字段；agent 拿节拍表后自行决定卡点排轨。
- **涉及文件**：`scripts/beat-suggest.mjs`

#### CV-373 · 渲染看门狗活性语义 + 预览闸门三修（会话6 根因群）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **病史**：会话6（10-25）9 渲 7 死——客户端取单后 warmup（首帧前 ~80s）与预览闸门等人期间，claim-stall 按「取单时刻」计死线，20s 即判死/改派。
- **六处收口**：
  1. **claim-stall 改按「最后一次活性证据」计死线**（`clientJobOrphanReason` / 看门狗 settle 两处 `Math.max(clientClaimedAt, lastProgressAt)`）：客户端取单后每 5s 打 `progress=0` 报活心跳（`renderClaimedJob` 里 setInterval，finally 清表）。
  2. **进度单调不回退**（`reportRenderProgress`）：心跳的 0 不能把真实进度打回 0%。
  3. **预览闸门重入修复**：轮询下一拍重进同一单时**原地等同一个闸门 Promise**（旧实现跳过整个闸门块直接开渲 ⇒「弹窗底下照渲」）；`pendingPreviewGate` 注册表 + 同拍双进保险。
  4. **僵尸弹窗拆除**：轮询里发现单已不在队列而闸门还挂着 ⇒ `abortRenderPreview()`（render-preview 新导出）按「用户取消」收尾。
  5. **probe 贯通**：`runRenderJob` options / ActiveRenderJob / PendingStudioRenderJob 全链加 `probe`，诊断渲跳过预览闸门。
  6. **errors.md 分流改写**：「已取单但没渲染」不再等于环境问题（先看 last liveness）；`msPerFrame > 1000` 禁止 manifest 二分；探针文件约定写 `build/probe/`。
- **测试**：新增回归 2 条（心跳推迟死线 / 0 心跳不回退进度）；全量 2217·2217，smoke 门禁 0 新增红。

#### CV-374 · 风格库分册 style-library.md（30 条纯知识风格行）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **由来**：对标外部文章介绍的 98 种视频风格提示词清单，取「风格知识扩容」思路做**本地 skill 扩容**（低成本路线：只做知识层，不新建 skill 目录、不挂流程）。`style-presets.md` 的 11 条预设只覆盖「有专属流水线」的组合，长尾风格（黑色电影、浮世绘版画、美食微距……）此前无出口。
- **内容**：新分册 `skills/canvas-studio-creation/references/style-library.md`——**30 条纯知识风格行（8 类：纪录/手绘/印刷/东亚/漫画/电影/材料/信息）**，每行 = 4 列（风格 / 适用 / 5 项 Look tokens / 风格段与镜头要点）。定位为预设出口的**扩展层**：选中风格行走与 CV-151 完全同路的 Look 资产路径（5 行 tokens → 样张 → `look_card` 落卡），**不加载任何风格 skill、不进 `STYLE_DEMO_MAP` 预设网格**（无流水线可加载、无 GIF 可展示）。分册内含 §1 两条通路（②-1 反推命中即用 / ②-3 出口按类分批点选每轮 ≤4 项）、§2 CV-151 资产路径、§4 扩容流程（新增一行的 5 步 + 何时该升级成真 skill 的边界：「行是知识，skill 是流水线」）。
- **接线**（四处）：`style-presets.md` 加载规则表加「风格库行 = 否」第 3 行 + 出口扩展层指针；`clarification.md` ②-3 出口指针 + 「不加载」三种情况改**四种**；总纲 `SKILL.md` 分册一览加指针；`look.md` §9.3 就地修正与 CV-151 的既有漂移（预设出口原写「不建 Look 卡」，与 CV-151 权威口径矛盾——正是不修正则风格库行 tokens 会丢的根因）。
- **三层风格体系分工**（分册内写明，防摆错层）：11 成片预设（`style-presets.md`，绑 skill）/ 12 视觉风格（`src/visual-styles.ts`，单图前缀）/ 30 风格库行（本册，纯知识），**三表零重名**。
- **涉及文件**：`skills/canvas-studio-creation/references/style-library.md`（新）、`style-presets.md`、`clarification.md`、`look.md`、`SKILL.md`、`tests/style-library.test.mjs`（新）、`tests/skill-catalog.test.mjs`
- **测试**：新增守卫 `tests/style-library.test.mjs` 4 条（头部计数对账 / 4 列齐全 + 5 项 tokens 顺序 / 三表防撞 / 四处接线在场）；`skill-catalog` 的 `CREATION_BOOKLETS` 登记。定点 8 套 66/66 全绿；全量 smoke 名单外新增红 0（唯一红为并行会话在途的 `generate.test.mjs` 落点断言，与本条无关）。

#### CV-375 · 资产名唯一准入点（CR-01/CR-02 收敛 8 份白名单）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0（本机任意文件外传）
- **由来**：`docs/代码审查-2026-10-28/瑕疵与隐患清单.md` 的 CR-01（上传链路路径穿越）与 CR-02（fal 参考素材通道读任意文件）。审查时的实际状态是「已经加了一个新入口，但**没有**收敛」：`ProjectRegistry.resolveAssetPath()` 只接上了 4 个调用点，仓里仍躺着 **8 份同款白名单**，而**最危险的裸拼接点一行未动**。
- **病灶**：资产 URL 的文件名段、`video_composite` 的 `filenames`、`readLocalAssetBytes` 的 `file` 全是 **agent 可写参数**，而 `path.join` 会把 `..` 折叠掉。不校验时 `/canvas-studio/assets/<id>/../../../..` 能读本机任意文件，再被 `upload_image` 上传到 Drama、或被 fal 通道 base64 内联进公网请求。**剩余面最大的是 `compose.urlToAssetPath`**（成片 / 抽帧 / 素材核对三条链路复用，完全不校验）与 `asset-library` 三处物化路径。
- **修法**：新 `src/asset-path.ts` 作唯一源，三层：
  - `isAssetFileName(file)` —— ASCII 白名单 `^[A-Za-z0-9._-]+$` + 不以 `.` 开头（`.` 会折成资产目录本身）+ 拒 `..`（`%2e%2e`、`a/b`、`a\b`、`a:b`、中文原名、空串全挡）
  - `assertAssetFileName(file)` —— 不合法抛 `CS-USER-ERR`
  - `resolveAssetPathIn(assetsDir, file)` —— 校验 + `join` + `startsWith(base + sep)` **前缀复核**（将来有人放宽正则，也不会立刻变成穿越）；读写盘只走这一个解析点
- **被删掉的 8 份私有判据**：`promoteAssetFile` 内联、`audio-cut.PLAIN_ASSET_NAME_RE`（导出常量，host-tools 也在引）、`asset-library.LIB_FILE_RE`、`asset-gc.ASSET_FILE_RE`、`waveform-host` 内联、`generate.assetKeyFromUrl` 内联、`routes.ts` 四处内联、首版挂在 `ProjectRegistry` 上的方法（连同其内联正则在内**整体移除**，`projects.ts` 最终零改动）。
- **被改成统一入口的 6 处裸拼接**：`compose.urlToAssetPath`、`audio-cut.resolveSourcePath`、`waveform.resolveAudioAssetPath`、`asset-library` 三处（source / stat / materialize target）、`generate.promoteAssetFile` + `readSourceBytes`、`remotion/render-job` 的 `probeMediaInfo`。
- **跨项目引用一并收紧**：`readSourceBytes` 新增 `projectId` 参数，资产 URL 的 `<projectId>` 段与当前项目不符直接报 `CS-USER-ERR`（语义上本来就不支持读其它项目的 `assets`，素材复用走 `lib:<id>` 物化）。`uploadImage` 透传，`host-tools` 两个调用点先解析项目再上传。
- **两条踩坑（后续同类改动必看）**：
  1. **准入点不能挂 `ProjectRegistry` 方法**。首版做成 `registry.resolveAssetPath()`，全量 smoke 立刻新增 20 条红：`registry.resolveAssetPath is not a function` —— 测试用的是**只实现 `assetsDir` 的桩 registry**。改成纯函数 + `registry.assetsDir(projectId)` 后立刻全绿。
  2. **反向变异第一版是无效通过**。把 `readLocalAssetBytes` 退回裸 `join` 后测试仍全绿 —— 因为测试里 `'../../secret.txt'` 相对 assetsDir 只回到 `projects/`，文件不存在也抛 `CS-USER-ERR`，而断言只看 error code。改成**上溯三级 + 断言消息含「非法资产文件名」**后，该变异才正确转红。
- **涉及文件**（10 改 + 2 新）：`src/asset-path.ts`（新）、`tests/asset-path.test.mjs`（新）、`generate.ts`、`host-tools.ts`、`compose.ts`、`asset-gc.ts`、`asset-library.ts`、`audio-cut.ts`、`waveform-host.ts`、`routes.ts`、`providers/reference.ts`、`remotion/render-job.ts`（`projects.ts` 最终未改，见踩坑 ①）
- **验证**：`tsc -p tsconfig.json` + `tsc -p tsconfig.client.json` 0 错、`tsdown` 两入口 Build complete、`verify:loader` 绿、文件大小棘轮通过且**未上调任何阈值**（`generate.ts` 3580≤3582 / `host-tools.ts` 4401≤4401，靠压缩注释与合并签名回落）。新增 9 条断言；反向变异 M1（拆掉 `.`/`..` 判定）→ 4 红、M2（退回裸 `join`）→ 1 红。
- **已知遗留**：全量 `test:smoke` 在本沙箱复跑出现 **311 条 `hookFailed EPERM` 假红** —— 沙箱 Security Center 开始拦截测试 `finally` 里的临时目录删除（连工作区内 `.tmp-smoke/**` 都拦，单跑同样红，`CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD` 在这一层无效）。**源码已是终态且曾跑出 0 失败**，需用户在自有终端复跑确认。

#### CV-376 · `@ref`/`shotRefs` 解析容错（资产名 · 截断标题 · sbRef）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B16，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1（一次分镜失败连带 5 个节点标红；转录实测 18 次）
- **由来**：用户观察「画布上经常有一批失败节点，图片视频都有」。原先归因到 `CR-03`（轮询把 401/403/429 判死），但**转录实测把这个归因否证了**：18 个大会话 + 6 个 canvas-studio 会话里 `429` / `CS-NET-010` / `CS-AUTH-001` 出现 **0 次**（真缺陷、零触发）。真正高频的是引用解析：`CS-USER-001` 18 次，且集中在几个分镜批次 ⇒ 一次失败 5 个镜头一起红。
- **判定方法**：用结构化 `"isError":true` 判（不用关键词 grep —— 错误码在 system prompt 的错误码表里也有，关键词会被污染）。文案 `1b8a83f4-…` 我逐一回查过身份：那是 `/canvas-studio/assets/<pid>/1b8a83f4-….mp4` 的**资产文件名**，不是节点 id。
- **病灶**（三类，全部来自真实转录）：
  1. `@ref[<资产文件名>]` —— 模型从工具返回的 URL 里截末段当句柄；节点 id 是 `mint()` 另铸的 uuid，两者无关。**而客户端 `findAssetByChipText`（`reference-handle.ts`）早就有 url basename / 去扩展名两级兜底** ⇒ 症状是「hover 浮层有缩略图、一点发送就报『找不到』」。
  2. `@ref[<截断标题…>]` —— 标题是 `promptSummary` 的**前 12 字 + `…`**（`generate.ts:1490`），模型把 `…` 一起抄回来，全等必然失配。
  3. `shotRefs: ['S1-Sh1']` —— `S1-Sh1` 就是 shot.id：`write_storyboard` 的返回里有它，`storyboard-seed` 也把它写进 `sbRef`（`04:SC1/shots/S1-Sh1`）与标题（`分镜 1 · S1-Sh1 · 缓慢推进`），但 `resolveShotRefs` 只认「节点 id / 标题全等 / `分镜 N`」三档，**压根不看 sbRef**；且该函数**零测试覆盖**，9 个调用点全靠运气。
- **修法**：
  - `reference-token.ts`：`findNodeByRef` 判据从「id / 标题全等」扩成**六级阶梯**（数值越小证据越强，任何一档命中即停）：① id 全等 → ② 标题全等 → ③ 去尾部省略号后全等 → ④ 资产文件名（url 末段全等，或去扩展名 stem 全等且 ≥4 字）→ ⑤ 标题按 `·` 分段全等 → ⑥ 双向前缀（**较短一方 ≥4 字**，否则 `@ref[分镜]` 能命中几十张卡）。
  - `reference-resolve.ts`：`resolveShotRefs` 从 `host-tools.ts` **搬入**（它本就是「句柄 → 节点」的解析，与 `@ref` 同源；顺带解掉 `host-tools.ts` 4401/4401 的行数棘轮，现 4373），并补三档：**sbRef 整串或末段**（`S1-Sh1`）/ **标题分段**（`分镜 1`、`缓慢推进`）/ **`分镜N` 无空格**。
  - 两处未命中报错都附**最接近的 3 个候选**：`CS-USER-001` 走 catalog 新增的 `{hint}` 占位（`routes.ts` 那处传空串），分镜卡文案直接拼。候选用**重叠系数**（`|A∩B| / min(|A|,|B|)`）而不是命中阶梯 —— 能过阶梯的节点早就命中了，走到报错必然「阶梯全灭」；且候选**只进文案，绝不参与匹配判定**，所以松一点没有正确性风险。用 Dice 时短 token 被长标题稀释（`分镜 9` vs 12 字标题只有 0.375），正好漏掉「镜号打错一位」这个最该提示的错法。
- **被全量 smoke 抓出的回归（已修，值得记档）**：`cut_audio` 的 `audio: 'song.mp3'`（**裸文件名**）此前因「找不到节点」而回落成文件通道、`sourceIds: []`；判据扩宽后它会命中 url 末段同为 `song.mp3` 的节点 ⇒ 凭空多出带血缘的源节点、标题从「音频 · 裁剪 0–3s」变成「用户上传的长曲 · 裁剪 0–3s」。修法不是改测试，而是把既定分工写明确：`resolveCutAudioSource` 里**裸文件名（无 `@ref` 包装）优先当文件**，`@ref[...]` 才是引用节点。
- **涉及文件**（4 改 + 2 新）：`src/reference-token.ts`、`src/reference-resolve.ts`、`src/host-tools.ts`（删本地实现 + 导入 + 裸文件名优先）、`src/errors/catalog.ts`（`CS-USER-001` 加 `{hint}`）、`src/routes.ts`（补 `hint: ''`）；新 `tests/shot-ref.test.mjs`、`tests/reference.test.mjs` 扩 4 条。
- **验证**：`tsc -p tsconfig.json` + `tsc -p tsconfig.client.json --emitDeclarationOnly` 0 错、`tsdown` 两入口 Build complete、`verify:loader` 绿、文件大小棘轮 3/3（`host-tools.ts` **4373 ≤ 4401**，靠搬出函数回落，未上调阈值；`errors/catalog.ts#SPECS` 因为多写一行注释一度 991 > 990，删注释回落 —— 棘轮只准减不准增）。定向 38/38（reference 32 + shot-ref 6）、关联 10 套 108/108。**全量 `test:smoke` 2348·2348 全绿、门禁 0 新增红**（本轮沙箱未复现 CV-375 记录过的 EPERM 假红）。反向变异：M1 拆资产名兜底 → 1 红、M2 拆 sbRef 分支 → 1 红、M3 关候选提示 → 1 红、M4 关分镜候选 → 1 红。


#### CV-377 · CV-040 收口主线：AudioTimeline 统一模型 + 止血 + 多镜从零装配
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B17，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0（计划正本 [audio-timeline-plan-20261028.md](./plans/audio-timeline-plan-20261028.md) §1.4 三组 ffmpeg 实测，基线取证见 [audio-baseline-20261028.md](./plans/audio-baseline-20261028.md)）
- **三层修复**：
  1. **统一模型**（S1）：新 `src/audio-timeline.ts` 纯函数层——`resolveAudioTimeline`（结构非法 error 拒收 / 语义可疑 warning 归一化）、`compositionFromTimeline`（8 枚举从段角色派生，`manifest.audioCompositionFrom` 降为兼容包装）、`buildAudioGraph`（装配 filter_complex **唯一生成点**：统一 48k 立体声 → atrim → volume → afade → adelay → amix normalize=0 → apad+atrim 钉片长）、`describeTimeline`（模型自查）、`timelineFromComposition`（老数据 D-03 只读反推）。`AUDIO_COMPOSITION_HINTS` 的「各镜环境声已丢弃」错文案撤（与 CV-209 行为冲突），`tests/audio-hints-doc.test.mjs` 把文案钉回行为。
  2. **止血**（S2a）：`buildAudioCodecArgs`——无音轨段从 `-an`（丢流 ⇒ concat 流结构不一致 ⇒ 音轨断裂）改补 `anullsrc` 等长静音轨（按**探测真值** `-t`，探测失败退 `-shortest` 不伪造）；两分支统一 `-ar 48000 -ac 2`（实验 C：16k×48k 混拼实测容器虚报 12.02s + 解码器中途崩溃）；per-clip 探测顺带 `parseFfmpegDuration` 记真实时长（零额外进程）；结果逐段回显。`tests/compose.test.mjs:79-89` 的 `-an` 断言同批改（红线唯一例外，语义等价性在汇报披露）。
  3. **从零装配**（S2b，D-01）：多镜成片改「逐段转码（保留音频）→ concat 母版 → AudioTimeline 装配一条完整音轨 → `-map 0:v -map 1:a -c:v copy` 合流（音轨 REPLACES 母版）」；`buildAmixArgs` 保留兼容包装（老单测逐字符成立）；单镜整出行为逐字符不变；短 BGM 自动 `apad` 补静音并明确告知（D-02，`CANVAS_STUDIO_AUDIO_AUTOPAD=0` 回退旧报错——CV-138 测试改钉回退模式）；装配层落 `src/audio-compose.ts`（`timelineFromComposeClips` / `buildAudioTrackArgs` / `buildMuxArgs` / `bgmAutopadDecision`）。
- **验收**：取证探针 `scripts/probe/audio-baseline.probe.mjs` 修复前稳定 exit 1（音轨 4.011s vs 视频 6.000s 错位 −1.989s；16k×48k 混拼解码中止）→ 修复后 exit 0（A/V 差 0.037/0.032s）；G1a `audio-mix.probe.mjs` 全绿（双流差 0.037s ≤1 帧 0.041s；逐 0.5s RMS 无死区；Part 2 双旁白窗口能量抬升 0.091>0.073 / 0.097>0.074）；反向变异 12 处全部能变红（去探测/adelay 写死/apad 丢失/文案回退/映射错/置信度恒 1/吸附无视容差/面板写回失效等）；test:smoke 2411·0 红。
- **涉及文件**：`src/audio-timeline.ts`（新）/ `src/audio-compose.ts`（新）/ `src/compose.ts` / `src/remotion/manifest.ts` / `src/contracts/canvas.ts` / `tests/audio-hints-doc.test.mjs`（新）/ `tests/compose-audio-pad.test.mjs`（新）/ `tests/audio-compose.test.mjs`（新）/ `tests/compose.test.mjs`（79-89 唯一例外断言 + CV-138 env 化）/ `scripts/probe/*`（新）。

#### CV-378 · 时间轴只读音频轨 + 混音面板 + 导出前预检 + 音频抽屉
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B17，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1（D-04 只读首版；拖拽留 S3b）
- **落地**：`layoutAudioLane`（timeline-layout.ts 纯函数：绝对坐标定位、越界裁切标 overflow——CV-007「音乐比成片长几秒」一眼可读、负起点钳 0、未探测占位标 measured=false）；CanvasTimeline 新「音频轨」lane（选中 BGM + 节点 `audioTimeline` 旁白段，标尺 = 预计成片时长）；`AudioMixPanel`（BGM 音量/淡入淡出、旁白音量/duck、环境声信息位——写回节点 `audioTimeline` 新契约字段，Host 装配读覆盖值）；导出前 `composeAudioPrecheck`（短 BGM / 无任何音频节点 → window.confirm：确定=继续[含 D-02 自动补静音告知]、取消=重新生成，D-17）；`AudioDrawer`（全项目音频列表：时长/来源工具/歌词首行/试听/失效版本多版对比）。真波形已存在（`fetchStudioWaveform` 实时解码），不加节点 waveform 字段（D-16）。
- **验收**：`tests/timeline-audio-lane.test.mjs` 10 条（layout 6 + 面板写回/预检/抽屉 4）；反向变异 M1（丢 overflow）/ M2（预检分支失效）红。
- **涉及文件**：`src/client/canvas/CanvasTimeline.tsx` / `src/client/AudioMixPanel.tsx`（新）/ `src/client/AudioDrawer.tsx`（新）/ `src/client/styles-audio.ts`（新——styles.ts 棘轮零增长）/ `src/client/StudioFrame.tsx`（+7 行接线，file+func 棘轮显式登记）/ `src/compose-selection.ts`（nodeAudioOverride / buildNodeAudioTimeline / composeAudioPrecheck 客户端+Host 共用）/ `src/compose.ts`（装配读节点覆盖）。

#### CV-379 · 声音规划第 2d 步 + audio-first / beat-editing 分册 + mv-production skill
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B17，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1（把「纪律」换成「可填参数」；S4）
- **落地**：总纲新增第 **2d** 步「声音规划」（2c 已被占用，D-19）——三件事（人声/纯器乐、有没有旁白、BGM 目标时长）+ 多句旁白 `voiceOverNodeIds` 写法（起点 = 镜头起始秒 + 入点留白，禁止自己算 ffmpeg）；第 8 步「定配音」动作收进 2d（REQ-034 O-14 钉死短语全部保留）；第 10 步音轨策略改指针；SKILL.md 11.9KB ≤14KB 闸。新 `references/audio-first.md`（音乐先行/视频先行两路线 + 失败判据 + 单句旁白走 bgmNodeId 自动识别）。`music-prompt-writing` 新 `references/beat-editing.md`（切点吸附算法、±0.5 拍容差、低置信禁卡点）。新 skill `skills/mv-production/`（platform.yaml + SKILL.md + BUNDLED_CATALOG 快照同步）。host-tools 三处描述加指针；`tts_voiceover` 结果文案改「多镜成片传 voiceOverNodeIds 数组」。
- **验收**：S4 退出条件以机器代理验收（工具 schema + skill 文案 + G1a Part 2 全链路）；真机 agent 行为剧本见遗留 L-3。
- **涉及文件**：`skills/canvas-studio-creation/SKILL.md` / `skills/canvas-studio-creation/references/audio-first.md`（新）/ `skills/music-prompt-writing/references/beat-editing.md`（新）/ `skills/mv-production/`（新）/ `src/host-tools.ts` / `src/skill-catalog.ts`。

#### CV-380 · 本地节拍分析 + analyze_beats / snap_cuts_to_beats 工具（G2 机器验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B17，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1（从「能配乐」到「能对拍」；S5）
- **落地**：新 `src/beat-analyze.ts`——astats/ametadata 响度包络 → onset 自相关粗估（基频优先：取 ≥0.9×峰值最小滞后）→ **梳状全网格精修**（周期 ±5% × 相位全扫；倍频平局 ≥0.80×带宽内取高频为基频——准周期抖动会让自相关偏爱 2× 周期，90/140 BPM 档实测）→ `confidence`（峰高差占比；<0.5 低置信禁卡点，D-05）；ebur128 LUFS 测量（只回填不做母带，§7 边界）；`snapCutsToBeats`（切点吸附最近拍，±0.5 拍容差超差告警，总漂移必须重算 durationInFrames）；`heuristicLyrics`（静音切分 + 字数兜底，必标 estimated）。节点字段 `beats` / `lyricsTimeline`（D-20）。新工具 `analyze_beats`（写节点 + **回填既有契约 06_sound.bgm.bpm/lufs**，唯一写入点 mergeStoryboardWrite）与 `snap_cuts_to_beats`（confidence<0.5 直接拒绝）——落 `src/host-tools-audio.ts` 工厂（host-tools 双棘轮零增长，D-22）；工具基线 33→35 + 三档展示表 + param-guard 归类同步。
- **验收（G2）**：`scripts/probe/beat.probe.mjs` 真机 120/90/140 三档——误差 **0.1 / 0.0 / 0.6**（≤2）、拍点对齐率 **100%**（≤0.1s）、confidence 0.97–1；`tests/beat-analyze.test.mjs` 7 条（合成包络三档、噪声低置信、吸附/对齐/解析全分支）；反向变异 M1（confidence 恒 1）/ M2（吸附无视容差）红。
- **涉及文件**：`src/beat-analyze.ts`（新）/ `src/host-tools-audio.ts`（新）/ `src/host-tools.ts` / `src/generate.ts` / `src/contracts/canvas.ts` / `src/param-guard.ts` / `src/tool-presentation.ts` / `tests/beat-analyze.test.mjs`（新）/ `tests/tool-registry.test.mjs` / `scripts/probe/beat.probe.mjs`（新）。

#### CV-381 · music_generation variants 多版抽卡（D-06 仅显式）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B17，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **落地**：`variants: 2-3` 仅显式请求、不进默认路径（D-06）——内部循环生成（caption 微扰：BPM 数字 ±3 或编曲变体词），主产物 = 第一版原样，其余并列落画布进 `MusicResult.variants` 摘要；结果文本回显全部节点 id 并指路音频抽屉试听选订、其余作废（L-5：自动 retired 留待节点作废工具）。循环实现 `generateMusicWithVariants` 在 host-tools-audio.ts（span 棘轮外置）。
- **验收**：schema 覆盖守卫绿（variants 进 musicResultSchema）；D-06「不进默认路径」由参数缺省语义保证（不传 variants = 单次生成原路径）。
- **涉及文件**：`src/host-tools.ts` / `src/host-tools-audio.ts` / `src/generate.ts`。

#### CV-382 · 资产交付内存基线 + CR 台账对账（CR-004 收口 + 双轨统一 + 机器闸）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B18，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **落地**：① **CR-004 收口**——`routes.ts` 资产前缀路由从「整读 `readFile` 再 Buffer 切片」（`accept-ranges` + 206 假流式：每个分段请求重读整个文件）改 `stat` 探测两条路径拿 size（根 → `.trash/` 兜底；D-04：存在性决策留在同步的 stat 上，不 try/catch 包 createReadStream）+ `createReadStream` 流式（200 全量 / 206 切段 / 416 保持 `bytes */size`）；`no-store`（D-02）/ `nosniff` / content-type / 403 越界校验逐字符保留；`res 'close'` 一律 `destroy()` 读流；发头顺序按坑 5（`headersSent` 未发头回 404、已发头只掐连接）；`CANVAS_STUDIO_ASSET_LEGACY_BUFFER=1` 回退旧整读形态（§8 止损，兼作探针 before 相对测姿势）。② **CR 台账对账**——§1/§3 双轨矛盾 **8 处**一次对齐（CR-032/035/036/042/045/046/089 两表统一为已修复·待验收；**CR-104 补登 §3**（2026-09-04 已修复·待验收，闸①当场抓出 §1.1 有条而 §3 漏行）；CR-023 核实关账：`compose.ts` 已无整读形态）；已修项 §3 备注列补「方案一句话」；模块文档 01-host-core.md 的 CR-004/CR-023 状态行同步（D-11）。③ **机器闸**——新 `tests/code-review-ledger.test.mjs` 4 条结构断言（D-03 只做结构：①§1 ⊆ §3 + 两表无重复 ID ②同 ID 状态词一致（剥括注）③状态词白名单（§0 五词 + 已定案，D-09）④已修条目 §3 表行外须有方案留痕）。
- **验收**：`tests/asset-range.test.mjs` 6 条 **T0 先锁语义再改造**（旧实现上全绿后才动 T1）：200 全量 / 206 单段 / 206 后缀 / 416 / 畸形 Range 回退 / `.trash` 兜底（含 Range）。探针 `scripts/probe/asset-memory.probe.mjs`（60MB × 10 Range，奇数 5 次 50MB 段「首块即断」）：RSS 峰值增量 **125.45MB → 7.83MB**（判 <20MB ✅）、fd 增量 0。反向变异 3 处全部实证变红（206 去 content-length → 锁②③红；改回整读 → 探针 125.84MB 红退出 1；台账矛盾状态 + 孤儿 ID → 闸②①红）。验证链：clean → tsdown → tsc×2 → verify:loader → test:smoke **2429·0 红**。
- **踩坑记档**（计划 §9.1 D-05~D-07）：① 探针客户端不能用 fetch/undici + arrayBuffer——同进程装置每请求留 ~6-8MB GC 滞后垃圾，把 after 相推到 40.8MB 假超阈；换裸 `http.request`（无 keep-alive、数据即弃）后降到阈内。② 1 次「中途 abort」在 loopback 上 0 次触发（小段先 end），fd 断言空转；且只断 1 次时泄漏 1 fd 恰 ≤2 假绿——改 5 次 50MB 段首块即断 + abort 计数硬判定。③ before 相以 `CANVAS_STUDIO_ASSET_LEGACY_BUFFER=1` 在同一构建上实测，同客户端同构建对测（T0 时点 fetch 版 before=148MB 留作历史证据）。
- **涉及文件**：`src/routes.ts`（净 +39 行，文件 3495→3531 / registerStudioRoutes 2833→2868 棘轮显式登记）/ `tests/asset-range.test.mjs`（新）/ `tests/code-review-ledger.test.mjs`（新）/ `scripts/probe/asset-memory.probe.mjs`（新）/ `tests/file-size-guard.test.mjs`（棘轮登记）/ `docs/code-review/README.md` + `docs/code-review/01-host-core.md`（对账）。

#### CV-383 · 渲染窗口一单一个：复用必挂（真机取证 + 探针复现）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B18，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **症状**：会话 `session.v4 8.jsonl`（45 轮 / 97 次 `render_composition`）账是 66 成功 / 31 失败，其中 **21 次是「隐藏渲染窗口已取单但 30.0–31.3s 内一帧都没渲染」**；失败率随轨数单调上升（≤6 轨 0/36、7–30 轨 4/29、31–45 轨 4/8、≥46 轨 13/24），且同一 manifest 同一质量档 ERR→OK 配对 ≥7 组 ⇒ 概率性挂起，不是内容缺陷。
- **取证**（推翻了会话内「5415 帧超过渲染窗口长度限制」与初稿「首帧前无心跳死区」两条归因）：新探针 `scripts/probe/render-host-stall.probe.mjs`（Electron 隐藏窗口 + 真 `render-host` bundle + 真 WebCodecs，喂会话里那份 63 轨 / 5415 帧 / 26 段真视频 / 45MB 素材的 manifest，draft 档）实测：**同一扇窗连渲** → 第 1 单 102.8s 成交；第 2 单取单后 11 拍心跳到第 10s，随后**心跳与进度同时全停、139.1s 零帧**；第 3 单连单都取不走。**每单换新窗** → 3/3 全成交（首帧前 10.8–10.9s、18.9ms/帧、成片字节数三次完全相同 9,512,139B）⇒ 挂死来自**窗口复用**，与内容/帧数/大小无关；首帧前只要 ~11s，30s 阈值有 3 倍余量。
- **修复（一扇窗只渲一单）**：① `settleAndForget` 在窗口单结算（成功/失败/取消/超时）时 `markRenderHostServedJob()` 打标；② 下一次派单前 `recycleRenderHostIfServed` → `disposeRenderHost` → `warmRenderHost` 重建，两个调用点：`runRenderJob` 开头（让 `pickExecutor` 在干净状态上决定执行者）与 `armTimeout`（拿到槽位那一刻，补「排队单」—— 前一张单可能在它建好之后才结束）；③ 回收**不吃**失败重置的 30s 节流（那节流正是「一次失败被放大成连续失败」的来源），并清掉 `lastWarmAt` 防抖（否则下一次派单被 2s 防抖吞掉，单派给不存在的窗口）；④ 守卫：窗口正被另一张在飞的单用着时不得回收，`exceptJobId` 排除刚拿到槽位的自己；⑤ 文案分离：判死 =「渲染器被卡住」，窗口没了 =「窗口已退出（reason）」。
- **验收**：探针 `--runs=3 --recycle=1`（每单走生产原语回收+重建）**3/3 成交**（104.6 / 102.8 / 103.0s、19.0–19.3ms/帧、回收后重建 **204–205ms**、三次字节 9512131/9512139/9512139）。`tests/render-host-deadzone.test.mjs` **12 条全绿**（S-5 改写为「第二单永远从新窗开始」，新增 S-7①~④ 四条守恒）；反向变异 **13 组**逐条验红（M-A 例外：两处回收互相兜底，已注明）。相邻渲染测试全绿：render-host-executor 16 / render-host-p0 8 / render-host-takeover 11 / render-host-window 5 / remotion-render-job 6；`file-size-guard` 3/3（`routes.ts` 净 0 行，3531 保持不变）。
- **待办**：GUI 验收 —— 同一项目连渲 3 次不再出现「渲染窗口异常」；全量 `test:smoke` 需在可删临时目录的终端复跑一次（本次环境在探针之后禁止 delete，332 条 EPERM 属环境，不是代码）。
- **涉及文件**：`src/render-host/dispatch.ts`（`markRenderHostServedJob` / `recycleRenderHostIfServed` / `recycleRenderHost`）/ `src/remotion/render-job.ts`（打标 + 两处回收 + 文案分离）/ `src/routes.ts`（回收日志降为 info，行数不变）/ `tests/render-host-deadzone.test.mjs`（S-5 改写 + S-7 新增）/ `scripts/probe/render-host-stall.probe.mjs`（新 + `--recycle=1`）/ `docs/plans/渲染窗口复用挂死-真机取证-20261030.md`（新，§八 记修复）。

#### CV-384 · 画布瓦片内存收口：去常驻合成层 + 手势合帧 + 视口裁剪（2026-10-31，待真机验收）

- **症状**：真机客户端节点较多时拖动/缩放画布，终端成对刷屏 `cc/tiles/tile_manager.cc:1013 WARNING: tile memory limits exceeded, some content may not draw`（成对出现、间隔 ≈16ms = 每帧 pending/active 两棵树各报一次 ⇒ **每帧都超限**），画布内容块状闪没又补画 = 抖动。这是 Chromium 合成器的瓦片光栅内存预算告警：当前帧需要光栅化的瓦片总量超过预算，多余瓦片被丢弃。
- **根因四放大器**（方案 `docs/plans/画布瓦片内存超限抖动-修复方案-20261031.md`，D-01~06 已拍板；逐一对照代码实锤）：① `.csNode` 被 `will-change: transform`（styles.ts:2016）与节点定位 `translate3d`（CanvasNode.tsx:624）**双重强制**提升合成层 —— 节点多时每节点一套瓦片，缩放时全员按新光栅刻度重光栅、旧刻度未释放，瞬时需求近似翻倍（关键事实：**只删 will-change 治不了根，translate3d 是 3D 变换同样强制合成**）；② 节点无视口裁剪（`visibleNodes` 只过滤隐藏/废弃，连线反而有 `EDGE_CULL_MARGIN_PX` 视口裁剪）；③ pointermove/wheel 无 rAF 合并 —— 每 move 同步 `onMoveNode`/`onViewChange` 写 store + 重渲，触控板 120Hz+ 一帧多渲；④ Retina 2x × `MAX_VIEW_SCALE=5` —— 瓦片像素 ×4，放大 5x 同视口 25 倍像素。
- **修法 P0 三件套**：① **去常驻合成层** —— styles.ts 删 `.csNode` 的 `will-change`（净 0 行）；CanvasNode 定位改 2D `translate`（改 transform 永不触发布局，静态节点画进世界层 `.csCanvasLayer` 的瓦片）；拖拽态新样式文件 `styles-canvas-perf.ts`（styles.ts 棘轮零增长，先例 styles-audio.ts）：`.csNodeDragging { will-change: transform }` **仅拖拽中提升**，CanvasSurface 以 `spotDragIds?.includes(node.id) === true ? { dragging: true } : {}` 条件展开接线（R-P0-12：不参与的节点 props 全等，memo 不破；禁止画布级全员态，CV-186 历史教训）。② **手势合帧** —— 新纯模块 `src/canvas-gesture-raf.ts`（放 src 根：`src/client/**` 不进 tsc 产物，单测直连 `lib/`；先例 canvas-math 家族）：`createFrameCoalescer`（merge/apply/schedule 可注入）+ `mergeLatestPoint`；move 取**最新坐标**（绝对位置中间点无意义）、wheel 因子 **log 域累加**（中间量丢失会改变缩放总量，锚点取最新事件）；`onPointerUp` / `onPointerCancel` 前 `flush()`（最后一帧坐标必须入账），失联恢复（`buttons === 0`）留在逐事件包装器；`applyPointerMove` 是原 move 应用体（pan 累计 movedDist、3px 阈值、snap、托盘代理、resize 锁比、link 命中全部语义原样），经 `applyPointerMoveRef` 渲染期回填（先例 selectedEdgeRef）。③ **视口裁剪 A 案** —— `.csNode { content-visibility: auto }`（styles-canvas-perf.ts）+ CanvasNode 内联 `contain-intrinsic-size`（节点宽高本就 inline）；`.csNode` 本就 `overflow: hidden`（连线手柄当年为它贴内），paint containment 无新增裁切；**B 案兜底口径**抽新根级纯函数 `src/canvas-cull.ts`（`viewportWorldRect` = 原内联公式逐值一致 / `rectIntersects` / `nodeIntersectsViewport`），edgeViewport 改为消费同一份实现。
- **验收**：G1 源码闸 7 条（`tests/canvas-node-compositing-guard.test.mjs`：.csNode 无 will-change / 世界层 will-change 保留且全文件恒 2 处 / 无 translate3d + 2D translate 在位 / .csNodeDragging 与 content-visibility 在位 / contain-intrinsic-size 内联 / dragging 条件展开 / flush 双收口）+ G2 裁剪纯函数 5 条（`canvas-viewport-cull.test.mjs`：1x 基准逐值、0.1x margin 膨胀 480、贴边不算相交、B 案节点口径、零尺寸 fail-safe）+ G3 合并器行为 6 条（`canvas-gesture-raf.test.mjs`：一帧多 push 恰好一次取最新 / 跨帧每帧一次 / flush 落账并取消 / reset 摘回调 / wheel 累加 / mergeLatestPoint）。**反向变异 M1** will-change 塞回 `.csNode` → G1-①② 红；**M2** canvas-cull margin 去 ÷scale → G2-② 红；**M3** translate3d 回填 → G1-③ 红。`canvas-gesture-req029.test.mjs` 滚轮断言按合帧形态改写（`logFactor: -deltaPixels / WHEEL_ZOOM_DIVISOR` + `Math.exp(frame.logFactor)` + `merge: mergeWheelFrame`，指数化语义不变）。typecheck×3 绿、全量 smoke 0 新增红、`file-size-guard` 3/3。**已知残留（登记不修）**：`.csNodeRetired` 的 `grayscale(1)` 是 filter、同样强制合成层 —— 废弃节点默认隐藏（BUG-020），显示时常量级小。
- **真机出口（待验收，方案 §六.T3）**：探针 `scripts/probe/canvas-raster.probe.mjs`（console 注入，读数 = 挂载节点数 / **promoted 节点数**（计算样式 will-change 含 transform，改前 ≈ mounted → 改后静态 ≈ 0）/ 拖缩 rAF 帧时长 p50/p95）+ 终端 `grep -c "tile memory limits exceeded"` 归零 + 回归清单 13 项（拖拽精度与 snap / 多选 / 托盘代理 / resize / 连线 / 框选 / 镜位框描边 / 角标 / 瀑布流 / 撤销 / ImageZoomModal / 视频悬停 / 音频卡）。
- **实施偏差登记**（相对方案 §四）：裁剪纯函数落新根级文件 `canvas-cull.ts` 而非 canvas-math.ts（后者在 `src/client/**` 不进 tsc 产物，单测够不着）；resize 手势**不**提升合成层（resize 改宽高是布局变更，提升不省 layout，且少一线 memo 面）；`canvas-view.ts` 已 1139/1200 故不入其内。
- **涉及文件**：`src/canvas-gesture-raf.ts`（新）/ `src/canvas-cull.ts`（新）/ `src/client/styles-canvas-perf.ts`（新）/ `src/client/styles.ts`（删 will-change，净 0）/ `src/client/canvas/CanvasNode.tsx`（+8：dragging prop / 2D translate / contain-intrinsic-size）/ `src/client/canvas/CanvasSurface.tsx`（+62，func +52：合并器接线 + applyPointerMove 应用体化 + wheel 合帧 + flush 双收口 + dragging 接线 + edgeViewport 接 canvas-cull）/ `tests/canvas-gesture-raf.test.mjs`、`tests/canvas-viewport-cull.test.mjs`、`tests/canvas-node-compositing-guard.test.mjs`（新）/ `tests/canvas-gesture-req029.test.mjs`（滚轮断言改写）/ `tests/file-size-guard.test.mjs`（棘轮显式登记）/ `scripts/probe/canvas-raster.probe.mjs`（新）。
- **批 2（同日真机迭代：拖动明显改善 / 缩小仍有 tile 告警，低倍率尤甚）**：机制复盘——平移只改 translate，合成器把已有瓦片整体挪位**不重光栅**（所以 P0 批收益明显）；缩放每改一档 scale 世界层全部可见瓦片作废重光栅（DOM 画布固有成本）；**缩小方向独有两个放大器**：① 大量节点跨越 cv-auto「相关」边界，每帧子树布局 + 瓦片失效**叠加**在 scale 全量重光栅上；② 低倍率可见图片最多，跨 scale 档批量重解码。修法（批 2）：**手势期 cv-auto 抑制**——`.csCanvasGesturing .csNode { content-visibility: visible }`（styles-canvas-perf.ts），手势中可见区内节点反正全要画，cv-auto 只剩失效成本，手势结束一次性回落；`gesturing` 渲染态由 `armPointer`（平移/拖节点/缩放/连线四类指针手势汇聚点）点亮、`onPointerUp`/`onPointerCancel` 收档，滚轮无终点事件用 **200ms 去抖**回落（回调带 `gesture.mode === 'none'` 守卫，防指针手势接棒时被误落）。G1-⑧ 守卫钉住规则与两端接线；棘轮 1727→1749（func 1347→1368）。剩余两个候选杠杆按真机读数分流：**D-04 GPU 预算开关实验**（`force-gpu-mem-available-mb`，若加开关告警消失 = 预算是约束，拍板是否落包）与 **D-03 缩略图**（若 Layer borders / 探针显示低倍率下重解码是主因，则启动）。
- **批 3（真机迭代：10% 边界抖动 + 壳层同抖的定性）**：现象收窄——拖动已好；**缩到 10%（MIN_VIEW_SCALE）附近抖动严重，且红框里的顶栏 / 左侧竖条（画布外的壳层）一起抖**；放大过 ~10.5% 即停（0.100~0.105 之间标签四舍五入恒显 10%，纯显示口径）。机制：10% 时整个世界（164 节点）全部落进视口，世界层要光栅的「可见世界面积」达到最大；瓦片预算是**页面共享**的，世界层在此处把预算吃爆，壳层自己的瓦片被逐出 → 顶栏/侧栏隔帧画不出 = 壳层抖动。头号嫌疑：`.csCanvasLayer` 的 `will-change: transform` —— cc 把它当「随时可能启动动画」的信号，低倍率下光栅刻度钉在高处（本应 0.2），可见面积最大 × 刻度未降 = 瓦片需求爆炸。修法（批 3）：世界层**弃 will-change 改 translate3d 提升**（3D 变换同样强制成层，平移仍是纯合成更新，把「可能动画」通道关死；styles.ts 删 `.csCanvasLayer` 的 will-change，CanvasSurface 世界 transform 改 `translate3d(...) scale(...)`）；G1-② 改写钉住「无 will-change + translate3d 在位 + 全文件 will-change 恒 1」。若批 3 后 10% 仍抖 → 嫌疑顺延：D-04 预算开关实验（判定预算是否约束）→ D-03 缩略图（低倍率批量重解码）→ P2-5 背景网格根层每帧重绘。棘轮 10731→10734 / 1749→1752（func 1368→1371）登记。

---

#### CV-385 · 渲染能力基准 bench 收口：10/10 出片 + S1/S2 压力 + 02S 真 Skia 冒烟（2026-10-30~31，REQ-034 延伸，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B18，依据锚点见台账 §19.1/§19.2）。

- **内容**：独立子工程 `scripts/capability-bench/`（产品代码零改动，新代码只在本目录）：bundle → 同源静态服务（`/pool/<key>` 整段路径）→ Electron（`renderMediaOnWeb`，OpenH264）→ H1~H5 硬检查 → contact sheet → verdict/README/INDEX/DECISIONS。**十项能力轴 10/10 出片全绿**（`--repeat=2` 逐帧 md5 全等，772/772）；**S1 压力**三采样点（1080p60×300f / 1080p30×1800f / 720p30×5400f，4–6ms/帧，RSS≤151MB；60fps 容器填充为 H3 校准项 D21）；**S2 稳定性**三窗口连渲 15/15 CV<20%，节流档（BENCH_ALLOW_THROTTLE=1）不减速 ⇒ web-renderer 帧步进不依赖 rAF；**02S 真 Skia 冒烟**：CanvasKit wasm 直绘 `<canvas>` 出片 ✓（SKSL runtime shader 逐帧驱动），rn-skia 组件层不出画 ✗（2.x 要 React 19 内部；锁 1.12.4 + react-native-web 别名 + AssetRegistry 垫片 + fs:false + pool 整段路径 locateFile + JSX 小写成宿主元素陷阱；A6 ref-vs-capture 竞速记降级）。
- **四个新实证的渲染器边界**（A1~A10 归因表）：① `mix-blend-mode` 无视（A9）；② clock 的 conic mask 无视 + flipX 的 perspective 丢失（A2，clip-path polygon 修法已演示）；③ html-in-canvas 全量捕获丢 WebGL canvas 内容，默认模式反而正常（#01 证据）；④ `useVideoTexture` 的 `<video>` 永不 loaded（28s delayRender 超时）。
- **产物**：repo 外产物根 `~/Desktop/job/VideoOut/remotion-capability-20261029/`（REPORT.md 含 §二.5 S1/S2 / metrics.json / INDEX.json / DECISIONS.md D19~D21 / _stress）；repo 内索引 `docs/plans/remotion-capability-20261029/INDEX.md`；技术事实源 `docs/plans/渲染能力边界与修复清单-20261030.md`（13 条边界 + D-01~D-11 代拍板）与 bench README（回归 SOP §六）。
- **涉及文件**：`scripts/capability-bench/**`（run / specs / stress / summarize / lib / compositions / electron main）+ `docs/plans/remotion-capability-20261029/`。
- **提交**：`eeafc4f2f0` / `7bb727d82b` / `b3690cdf34` / `47ac208ffd` / `0aa9ce81d6` / `69a3a73a3f`。

#### CV-386 · CSR 渲染写法护栏：三条硬约束机检落守卫测试（2026-10-31，REQ-034 延伸，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B18，依据锚点见台账 §19.1/§19.2）。

- **内容**：`tests/csr-writing-guard.test.mjs` 把 bench 实证的三条 CSR 写法硬约束变成机检：① `<Audio>/<Video>` 禁从 `remotion` 核心包导入（web-renderer 抛 `Html5Audio is not supported`，必须 `@remotion/media`）；② `backgroundImage: url()` 必须配 preload/delayRender 配对检查（web-renderer 不等待图片加载，首帧黑场）；③ 逐文件扫描 src/remotion 违例即红。`AGENTS.md` 编码约束同步 +3 行。
- **提交**：`b446d6958d`。

#### CV-387 · 转场收口：clock/flipX 坏点修复 + zoomBlur/linearBlur/crossWarp 三近似（2026-10-31，REQ-034 延伸，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B18，依据锚点见台账 §19.1/§19.2）。

- **内容**：① clock 转场改 `clockFanPolygon`（12 点起顺时针、半径 150% 的 clip-path polygon，绕开 conic mask 被 web-renderer 无视的 A2 边界；分摊步进 ≤10°/段）；② flipX 的 `perspective()` 被丢弃（rotateY 呈平扁化）⇒ 改 `scaleXPercent` 正弦/余弦模拟翻转挤压；③ TrackTransitionOverride 新增 `filter` 字段承载 **zoomBlur / linearBlur / crossWarp** 三近似（参数取 bench 实测值；manifest EFFECTS +3），rotateY 恒等化（`scaleXPercent:1`）；`Transition.tsx` 消费 scaleXPercent+filter、删 perspective/preserve-3d。skill effect 全表同步。棘轮 timing.ts 1315→1384 显式登记。
- **提交**：`79594c49fa`（坏点修复）/ `441748566d`（三近似）。

#### CV-388 · chart 数据图表轨 + source:'timeline' 时间线数据源（2026-10-31，REQ-034 延伸，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B18，依据锚点见台账 §19.1/§19.2）。

- **内容**：① **ChartTrack**（variant bars/dual、labels 1–32、值非负且非全零、dual 必须给 lineValues；`components/Chart.tsx` 纯帧函数柱状+折线+错峰生长：stagger=min(8,dur×0.02) / grow 26 / line reveal 30%→55%；resolveAnimatedStyle+box+useFontFamilyStack 复用既有排版底座）；② **source:'timeline'**：数据从 video 轨 ffprobe 真值推导（`chart-data.ts` 纯函数：按 startFrame 排序、每镜时长秒数 2dp、dual 折线=累计、labels 自动 镜1..n；Root 传参，组件不接触 manifest），与内联数据互斥、无 video 轨拒收。skill manifest-contract chart 节同步。棘轮 manifest.ts 1928→2157 显式登记。
- **提交**：`9b0942f93d`（chart 轨）/ `a1c73c6d00`（timeline 源）。

#### CV-389 · caption 词级卡拉OK字幕轨（能量谷对齐 ±1–3 帧）（2026-10-31，REQ-034 延伸，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B18，依据锚点见台账 §19.1/§19.2）。

- **内容**：① **`word-timing.ts`** 离线能量谷对齐纯函数：10ms RMS 包络 → 语音门控（12%）→ 字间谷检测（深度 <35% 峰值、最小间隙 80ms、平谷取尾部=下一字起音点）→ 比例间隙内插（最大余数法）→ 均匀窗兜底；实测 ±1–3 帧 @30fps；② **`components/Caption.tsx`** 三态卡拉OK（未读/当前/已读，charStyle）+ measureText 模块级同步折行 + 自播旁白（Audio 从 `@remotion/media`）；③ 显式 `words` 逃生口（与能量谷推导二选一，长度必须 = countSpokenChars）；④ 音轨构成计入出声源（summarizeManifestAudio）；⑤ SKILL.md 边界句改写（「不做词级字幕对齐」→「词级走 caption 轨：能量谷推导或显式 words；句级硬切仍走 textCard」）+ `references/subtitle-timing.md` 词级章节；⑥ **另交付 D1**：`docs/plans/TTS-词级时间戳接口需求-20261031.md`（方案 A `words`+audioDuration / 方案 B `/align` 端点，精度 ±66ms，转交后端）。
- **提交**：`f41676d34d`（caption 轨）/ `7a11c5b307`（D1 文档）。

#### CV-390 · audioViz 分频段模式 bandSplit（六级低通级联）（2026-10-31，REQ-034 延伸，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B18，依据锚点见台账 §19.1/§19.2）。

- **内容**：`bandSplit` + `bandColors`：BAND_WINDOWS_AT_48K 六级 box 低通级联（窗口随采样率缩放）、前缀和低通 + 残差 RMS 拆低/中/高能量、自峰值归一化；柱高取各自频段包络（`bandWaveformBars`，取样契约与 waveformBars 同构 + smoothed 泛型 EMA），柱色按频段六色族（低蓝→高红，bench #06 实测）；仅 bandSplit 时走频段路径 ⇒ **老 manifest 解码路径一字不变**；line 模式/gradient 同给告警。
- **提交**：`32163fc0d9`。

---

#### CV-391 · viral-remake 爆款复刻编排 skill（REQ-036 R-1）（2026-10-31，待桌面验收）

- **内容**：新决策型 skill `skills/viral-remake/`（stage `'preview'`）+ catalog 快照登记（`src/skill-catalog.ts` BUNDLED_CATALOG +13 行）：① SKILL.md（5.9KB，12KB 闸内）——前置自检（参考片来源 / 复刻深度 / 替换清单）→ 拆解「爆款拆解表」（inspect_image 读抽帧，五列：镜序/起止秒/内容类型/转场入/字幕文案+素材需求）→ 映射（速记指针）→ 组装渲染（manifest 契约让位 code-driven-explainer 分册、draft 档先行、工单并发 1）→ 五项对照验收（节奏 ≤0.2s / 转场 / 字幕 / 信息卡 / 整体）→ 批量换装（变量表循环，文案不盲替）→ 边界（任意代码动效不复刻 / A2·A9 差异告知 / 素材质量不评 / 版权默认换掉）；② `references/remake-mapping.md` —— 拆解表模板 / 内容类型→轨道映射表（video·image·caption·textCard·chart·shape·audioViz 全覆盖，chart `source:'timeline'` 结构数据零手填）/ 转场 11 式全表（就近近似口径，A2/A9 差异说明）/ 时长节奏→manifest 骨架 / 批量变量表模板；③ platform.yaml（spec / film / hue 168 / decision / general / preview）。
- **守卫**：新 `tests/viral-remake-skill.test.mjs` 5 条 —— 三件套在位 + name 逐字一致 / 分册转场全表与 manifest `EFFECTS` **双向**一致（引擎加新转场分册没跟 = 红；分册写了引擎没有的效果 = 红）/ 核心轨道覆盖 ⊆ `TRACK_TYPES` / 文字动效与 `TEXT_ANIM_PRESETS` 双向一致 / 编排定位（决策型不得写知识型让位哨兵）。集合提取直读 `src/remotion/manifest.ts` 源文本（EFFECTS/TRACK_TYPES/TEXT_ANIM_PRESETS 未导出）。**反向变异 M1**（分册删 `clock` 行）实证变红、还原绿。
- **踩坑记档**：① 让位声明哨兵「流程、审批门禁与工具契约一律以」是 **knowledge 型专用**（`skill-role-consistency.test.mjs` 的 YIELDS_WORKFLOW）——决策型 skill 写它 = CV-324 红，改「编排定位」表述；② 反向断言的 fade 前缀会撞 `fadeUp`（textCard anim 值不是转场），集合提取后先排除 TEXT_ANIM_PRESETS；③ `BUNDLED_CATALOG` 是 platform.yaml 的派生快照，两处必须同批同步（`skill-platform-meta` 深等门）。
- **验证**：18 个 skill 门禁测试文件定向 **152·152** 全绿（skill-catalog 双向 / skill-platform-meta 深等 / progressive-disclosure 12KB·断链·审批门 / tool-refs / slots / role-consistency / guardrail / discipline 等）；全量 smoke **2496·2496** 门禁 0 新增红；typecheck 绿。
- **验收出口**：桌面重启后会话里说「复刻这条视频 / 做个同款把产品换成 X」应触发本 skill；真机全流程一次跑通（参考视频 → 拆解表 → manifest → `render_composition` 出片 → 换素材再出一版），对照五项 PASS（REQ-036 方案 §四）。
- **涉及文件**：`skills/viral-remake/SKILL.md`、`skills/viral-remake/references/remake-mapping.md`、`skills/viral-remake/platform.yaml`（均新）/ `src/skill-catalog.ts`（+13）/ `tests/viral-remake-skill.test.mjs`（新）。

---

#### CV-392 · image 轨 sourceRect 精灵图子区域裁切（REQ-036 R-2）（2026-10-31，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B19，依据锚点见台账 §19.1/§19.2）。

- **需求**：REQ-036 爆款复刻 R-2 —— 精灵图（Sprite Sheet）物料复用：一张拼图素材切多块，多条 image 轨各取一格（方案 `docs/plans/REQ-036-爆款复刻-需求转化计划-20261031.md` §二.R-2）。
- **语义**：`ImageClipTrack.sourceRect: {x,y,w,h}` 百分比 0–100（与 box 同口径），四字段全必填；圈出的子区域按既有 `fit` 语义（cover/contain/kenburns）铺进轨道层 ——「把圈出的区域当作这张图」；不写 = 整图，**老 manifest 逐帧不变**。
- **实现**：① 新纯函数模块 `src/remotion/sprite.ts`（103 行，零依赖）：`validateSpriteRect`（四字段有限 / x·y ∈ 0–100 / w·h > 0 / x+w·y+h ≤ 100，1e-6 浮点容差，越界硬失败）+ `spriteRegionStyle`（几何：scale = max/min(层尺寸/区域尺寸) → 整图元素按 scale 放大、负偏移让区域左上角落在层内居中位、层 overflow hidden 裁溢出 + `objectFit:'fill'` 精确拉伸 —— **不用 background-position**（CSR 写法护栏：url() 不等待加载）；退化口径：坏图 natural=0 → 纯百分比拉伸填满，不抛错卡渲染）；② `manifest.ts` 校验接线（image 分支，+11 净行棘轮 2157→2168 显式登记）；③ `ImageClip.tsx` sourceRect 分支：onLoad 测自然尺寸（Remotion 官方 delayRender/continueRender 模式，帧截图必等测量；AudioViz decodeAudioData 同款先例）+ `useVideoConfig` 算层尺寸（box ? 画布×box% : 画布）；**无 sourceRect 路径与改动前逐字节同构**（零 delayRender、零新元素）。
- **验证**：`tests/sprite-rect.test.mjs` 11 条（契约 6：合法形态×4 / 非对象缺字段非数值 / 越界 6 形态 / 浮点尾差容差 / 直连报错带轨道前缀；几何 5：cover 宽主 / 偏移映射 / contain 留边 / 退化兜底 / 四象限对角 —— 全部精确数值断言）；**反向变异 2 处实证变红**（M1 cover scale 换 min → 几何 2 红；M2 删越界判据 → 契约 3 红）还原绿；全量 smoke **2507·2507** 0 新增红；build + tsc 绿。
- **bench E2E（11 号）**：composition **直连产品 `src/remotion/sprite.ts`**（bench webpack extensionAlias `.js→.ts`，公式零拷贝防漂移）；offscreen canvas 合成 2×2 四色象限精灵图 dataURL；4 块板 q1/q2 cover + q3 宽扁盒 cover（验裁切方向）+ q4 contain（验留边居中）—— **autoScore 5/5、`--repeat=2` 字节数全等（643518）**、still 目视四象限全对（q2 左缘白分隔条、q3 双竖条、q4 四角斑 + 黑边）。**踩坑（README §五记档）**：canvas 合成素材用 `fillText`/`arc` ⇒ GPU 文本/圆弧光栅跨页面加载不确定，首轮 H4 **86/90 视频帧不一致**（音频流全等定位到视频流后锁定根因）；自造素材只用整数坐标 fillRect。
- **文档四处同步**：`code-driven-explainer/references/manifest-contract.md`（image 节 sourceRect 行）/ `viral-remake/references/remake-mapping.md` §2 image 行 / `viral-remake/SKILL.md` §2 速记 / bench README（进度行 + §五坑表）。
- **验收出口（桌面）**：真机渲一条含 `sourceRect` 多格精灵图的 manifest（四格与目视对照）；老 manifest（无 sourceRect）渲染逐帧不变。
- **涉及文件**：`src/remotion/sprite.ts`（新）/ `src/remotion/manifest.ts`（+11）/ `src/remotion/components/ImageClip.tsx`（65→106 行）/ `tests/sprite-rect.test.mjs`（新）/ `tests/file-size-guard.test.mjs`（棘轮登记）/ `scripts/capability-bench/compositions/11-sprite-rect.tsx`（新）+ `specs.mjs` + `compositions/entry.tsx` / 文档四处。

#### CV-393 · textCard `fx:'outline'` 镂空描边字（REQ-036 复刻复盘批）（2026-11-02，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B19，依据锚点见台账 §19.1/§19.2）。

- **需求**：REQ-036 复刻复盘批 —— 甜品复刻会话实测：品牌站大字常态是镂空描边（填充透明 + 粗描边），引擎无现成档位。
- **语义**：`textCard.fx: 'outline'` = 填充透明（`textFill: 'transparent'`）+ 奶油白 6px 粗描边（`textStroke: '6px rgba(240,243,247,0.96)'`）+ 阴影。描边色 v1 固定 —— `currentColor` 会随填充一起变透明，故给具体色值；要别的描边色走 accentColor 场景外自绘（已知边界，契约写明）。
- **实现**：① `manifest.ts`：`TrackFx` 与 `TRACK_FX` 白名单加 `'outline'`，校验报错文案同步（+3 净行）；② `timing.ts`：`FxStyle` 增 `textFill` 字段 + `fxStyles` outline case（+11 净行，棘轮 1436→1447 显式登记）；③ `TextCard.tsx`：`textFx` 在 color 解析之后展开 `textFill`（顺序关键，覆写填充）。
- **验证**：`tests/fx-outline.test.mjs` 契约单测（validateManifest 白名单放行/未知值拒收点名 + fxStyles 折算精确断言）；tsc/build 绿；全量 smoke **2517·2517** 0 新增红。
- **文档同步**：`viral-remake/references/remake-mapping.md` §2 新增镂空描边大字行 / `SKILL.md` §2 速记。
- **验收出口（桌面）**：真机渲一条 `fx:'outline'` textCard，目视镂空描边与阴影；老 manifest（无 outline）逐帧不变。
- **涉及文件**：`src/remotion/manifest.ts` / `src/remotion/timing.ts` / `src/remotion/components/TextCard.tsx` / `tests/fx-outline.test.mjs`（新）/ `tests/file-size-guard.test.mjs`（棘轮登记）。

#### CV-394 · `image_matting` 纯色底抠透明底工具（REQ-036 复刻复盘批）（2026-11-02，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B19，依据锚点见台账 §19.1/§19.2）。

- **需求**：REQ-036 复刻复盘批 —— 生图模型（Krea2/Qwen）不吐 alpha，提示词「透明背景」只得白底/纯色底；agent 手搓伪透明拼贴在成片留棋盘格残边。
- **语义**：内置 ffmpeg `colorkey` 滤镜把单一底色转真 alpha：`key`（white/black/green/magenta/#RRGGBB，缺省 white）+ `similarity`（抠取宽度 0–1，缺省 0.28，底色不纯提 0.35–0.5）+ `blend`（边缘羽化 0–1，缺省 0.12）。产物 `<原名>-alpha.png` 落源图同目录，image 轨直引；标准链路 = 生图提示词固定「纯白背景」→ 本工具 → `inspect_image mode:"profile"` 核 colorType=6。边界 = 只抠单一底色，毛发/透明玻璃等软边题材质量一般。
- **实现**：新纯函数模块 `src/image-matting.ts`（127 行）：`normalizeKeyColor`（别名/hex 归一化）/ `clampUnit` / `buildMattingArgs`（key 先归一化再插值，similarity/blend 钳制数值 —— 无注入面）/ `runImageMatting`（执行器可注入，同 compose 测试先例；源文件校验 + 产物大小回读）/ `alphaDestPath`。`host-tools.ts` 注册 `image_matting`（第 36 号工具，+47 净行棘轮 createStudioTools 2436→2483、文件 4401→4435 显式登记）；`param-guard.ts` 豁免 key/similarity/blend 3 参；`tool-presentation.ts` A 档「抠透明底」。
- **验证**：`tests/image-matting.test.mjs`（key 归一化/钳制/参数构造/假执行器注入/源文件校验 + **真 ffmpeg E2E**：lavfi 白底红方块 → colorkey → decodePng 断言 colorType=6 + 角落 alpha=0 + 中心不透明 —— 真透明非假 PNG 壳）；`tests/tool-registry.test.mjs` 35→36；定向 21·21；tsc/build 绿；全量 smoke **2517·2517** 0 新增红。
- **文档同步**：`docs/canvas-studio-tools.md` C 表 / `canvas-studio-creation/references/toolchain.md` image_matting 行 / `viral-remake` SKILL + 映射分册（透明素材链路）。
- **验收出口（桌面）**：真机对一张白底产品图跑 `image_matting`，产物叠深色卡目视无白边，image 轨引用出片无棋盘格残边。
- **涉及文件**：`src/image-matting.ts`（新）/ `src/host-tools.ts`（+51）/ `src/param-guard.ts` / `src/tool-presentation.ts` / `tests/image-matting.test.mjs`（新）/ `tests/tool-registry.test.mjs` / `tests/file-size-guard.test.mjs`（棘轮登记）/ 文档三处。

#### CV-395 · viral-remake 动效拆解复盘：元素列 + 独立轨铁律 + 缓动速查（REQ-036 复刻复盘批）（2026-11-02，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B19，依据锚点见台账 §19.1/§19.2）。

- **需求**：REQ-036 复刻复盘批 —— 甜品复刻会话 v1-v7 实测翻车点：只拆版式不拆运动，复刻退化成静态卡轮播（PPT 感）；缓动全缺省 linear 没有生命感。
- **语义**：① 拆解表五列 → **六列**，新增「元素与动效」列（逐元素回答：什么在动 / 怎么动（方向·幅度）/ 什么曲线 / 和谁联动）；② **铁律：画面上每个会动的元素 = 一条独立轨**（禁整帧烤图 fade 轮播；烘焙底图只允许用于参考片确实完全静止的版式底，其上仍拆可动元素）；③ **缓动速查 §3.5**：弹跳 backOut / 柔滑 spring / 快出缓停 easeOutCubic~Expo / 离场 easeIn / 往复 easeInOut / linear 仅机械运动（人物/产品/标题禁用），每条 animate 显式选档；④ 透明素材与镂空字链路入映射表（CV-393/CV-394 消费端）。
- **实现**：纯 skill 文档批 —— `SKILL.md` §1 拆解表六列 + §2 速记（独立轨铁律 / image_matting / fx:'outline' / 缓动速查 / 契约指针不读源码纪律）；`references/remake-mapping.md` §1 模板与规则 / §2 映射表两新行 / §2.5 硬边界 / §3.5 缓动速查表。
- **验证**：`tests/viral-remake-skill.test.mjs` 新增守卫（元素与动效列 / 独立轨 / 禁整帧烤图 / backOut+spring / image_matting / fx:'outline' / 不读源码纪律 7 断言）；全量 smoke **2517·2517** 0 新增红。
- **验收出口（桌面）**：用更新后 skill 复刻一条含元素运动的参考片，产出 manifest 元素级拆轨 + 显式缓动，成片无静态轮播感。
- **涉及文件**：`skills/viral-remake/SKILL.md` / `skills/viral-remake/references/remake-mapping.md` / `tests/viral-remake-skill.test.mjs`（+12）。

#### CV-396 · 订阅与积分接入（Stripe Checkout/Portal 全链路 + G1 余额闸 + 整数积分口径）（2026-11-02，待桌面验收）

- **需求**：计费后端（DramaServer + Stripe）此前只有余额半条链（CV-358 只读余额卡），用户菜单里积分是假常量 `2600`、订阅写「待接入」；充值 / 订阅 / 退订全链路缺失。方案：[`plans/订阅与积分接入方案-20261102.md`](./plans/订阅与积分接入方案-20261102.md)（含 §0.1–§0.3 实测回填与探针日志）。
- **后端零改动**：Stripe 处于 **TEST 模式**（`cs_test_…`），三个接口实测 200；`/v1/billing/overview` 一次给全（plans / credit_packs / subscription / credits / pending_checkout），无待支付时 `pending_checkout` 是 **omitempty**（整字段消失，不是 null）。409 的 `code` 恒为 `conflict`，真实原因只在 `message`。
- **Host 侧**：新 `contracts/billing.ts`（全量契约 + 上述两坑的注释）与 `billing-state.ts`（编排单例）：GET 永不抛（错误进体内 `readError` 并**保留上次快照**）、写动作抛 `ApiError`、403 置 `disabled`、TTL 15s 可 `?refresh=1` 绕过；token 从 `auth-session` 现取，不另存副本。
- **路由**：`/canvas-studio/billing` 前缀三分派 —— 裸前缀 GET 快照 / `checkout` / `portal-sessions`；写动作先过 `mutationAllowed`（同源）；`sendBillingFailure` 把上游 status/code/`Retry-After` 原样回给客户端（UI 要按 409 的 pending/expired、429 的倒计时分别处置）。
- **客户端状态机**：`client/billing-store.ts`（模块级单例 + subscribe，与 `credits-store` 同构）：`view/loading/failure/buying/portal/actionError/notice/retryNotBefore`。**pending 轮询** 5s × 2min，停止条件是「pending 消失」或「订阅状态 key 变化」（不是「打开 Stripe 两分钟后无条件停」—— webhook 慢一点就白等）；**幂等键按购买意图复用**（`kind:code → key`，10min 保活），只在服务端明确 `expired` / `idem_mismatch` 时换新键；待支付横幅的「继续支付」只在本地还留着键时出现（无键去点只会在服务端撞 409，是死路）。
- **UI**：`client/BillingPage.tsx` 全屏覆盖页（`aria-modal` + Esc），横幅 8 档优先级：未配置 > 未登录 > 账号受限 > 服务端读取失败 > client 连不上 > 写动作失败 > 待支付 > 提示；钱包只显示「可用 / 冻结」（后端不给总额度分母）。`client/billing-copy.ts` 是全部订阅/周期/原因文案的唯一实现点，与用户菜单共用。
- **「刷新不全」的根因与修法**：原实现只听 `visibilitychange`。Electron 里点「购买」是跳**系统浏览器**，主窗口自始至终没变成 hidden，回来也就没有 visible 事件 ⇒ 付完款切回窗口永远不会自动刷新。新 `client/refresh-signal.ts`：`window.focus` + `visibilitychange` 双源、1s 去重，账号态 / 余额 / 订阅三处共用同一信号。
- **积分口径（用户 2026-11-02 拍板）**：全项目**一律整数、截断取整**（与 WorkBuddy 一致）。契约层余额是 4 位小数（实测 `223.6111`），展示层 `formatCredits` 用 `Math.trunc` —— 显示值永不超过真实值（不会出现「显示 224 却只扣得出 223」），`-0` 归一为 `0`，非有限值给 `—`。**金额不走此路**：`formatPrice` 保留 2 位（钱要精确到分，且币种是 USD 不能写死 ¥）。假余额 `CREDITS_PLACEHOLDER = 2600` 删除并留墓碑注释；用户菜单两行改成真数据且可点开订阅页。
- **G1 余额闸**：`generate.ts` 的 `requireCreditsForGeneration()` 放在 `dramaPost`，**不放进** `requireDramaAuth`（后者被上传等不扣费路径共用，放那里会误伤）；余额未知（null / 非有限）时 fail-open，`available_balance <= 0` 抛 `CS-BILL-001`（`uiKind: 'config'`）。
- **测试抓出的真缺陷**：路由尾段归一化最初写成 `requestUrl.pathname.slice(...).replace(/^\/+$/, '')` —— 前缀路由拿到的路径**本来就不以 `/` 结尾**，该正则对 `/checkout` 不匹配，`tail` 留成 `/checkout` ⇒ 所有写动作静默落进 404。改为两次 replace（`^\/+` 与 `\/+$`），由 `tests/billing-routes.test.mjs` 的 HTTP 级用例钉住。
- **验证**：`tsc -p tsconfig.json` / `tsc -p tsconfig.client.json --emitDeclarationOnly` / `tsdown` / `verify:loader` 全绿；计费相关 7 个测试文件 **80·80**（`billing-contract` 契约纯函数 / `billing-state` Host 编排 9 条 / `billing-routes` HTTP 9 条 / `account-format` 整数截断 / `user-identity-switch` / `visual-tokens` / `file-size-guard`）。全量 smoke 2542 条跑两次，每次恰 1 红且**两次红的不是同一条**（`S-6` / `recordRenderSample`），单跑均全绿 ⇒ 沙箱负载下的计时类 flaky，与本次改动无关；`baseline-red.json` 保持空名单未动。
- **棘轮**：`routes.ts` 3636→3637、`routes.ts#registerStudioRoutes` 2963→2964（尾段归一化拆行）、`styles.ts` 11000、`generate.ts` 3619、`StudioFrame.tsx` 3233、`api.ts` 1339、`catalog.ts#SPECS` 1009。
- **验收出口（桌面）**：重启应用 → ①余额卡/菜单数字为整数且等于真实余额；②买积分包跳系统浏览器（`4242 4242 4242 4242` 测试卡）→ 切回窗口 5s 内出「支付结果已确认」并刷新余额；③不付款直接关支付页 → 出现「待支付」横幅 + 继续支付；④有订阅时「管理订阅」开 Stripe Portal，无订阅时不出现该按钮；⑤登出后订阅页与菜单立刻回「登录后查看」，不残留上个账号数字。
- **涉及文件**：`src/contracts/billing.ts`（新）/ `src/billing-state.ts`（新）/ `src/client/refresh-signal.ts`（新）/ `src/client/billing-store.ts`（新）/ `src/client/billing-copy.ts`（新）/ `src/client/BillingPage.tsx`（新）/ `src/routes.ts` / `src/drama-management.ts` / `src/account-format.ts` / `src/generate.ts` / `src/errors/catalog.ts` / `src/index.ts` / `src/brand-copy.ts` / `src/client/api.ts` / `src/client/StudioFrame.tsx` / `src/client/UserCard.tsx` / `src/client/CreditsCard.tsx` / `src/client/styles.ts` / `tests/billing-{contract,state,routes}.test.mjs`（新）/ `tests/account-format.test.mjs` / `tests/user-identity-switch.test.mjs` / `tests/visual-tokens.test.mjs` / `tests/file-size-guard.test.mjs` / `docs/api-probe/billing-20261102/`（新）。

#### CV-397 · media_probe 媒体探针工具（REQ-036 C3）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B19，依据锚点见台账 §19.1/§19.2）。

- **详情**：拆解表头部需要时长/fps/音轨，响度对齐需要参考片 LUFS —— 此前散装在 `ffmpeg -i` 与 ebur128 临场拼命令里（SKILL §4 靠临场拼命令）。新模块 `src/media-probe.ts`：`parseContainer`（Input 行 tag 逗号表**优先取与扩展名一致**的 tag，mp4 文件报 mp4 而非链头 mov）/ `parseFpsFromVideoLine`（`30 fps` / `29.97 fps` / `30000/1001 fps` 三形态）/ `parseMediaMeta`（分辨率与 hasAudio 复用 `parseFfmpegStreams`，不复制实现）/ `probeMedia`（statSync 前置拒收 + 响度仅在 hasAudio 时测，失败 `audioLoudnessLufs: null` + 原因不阻塞）。**刻意不依赖 ffprobe**：随包分发只有 ffmpeg 单二进制，ffprobe 在打包产物里不存在（开发机 PATH 上有也不能当产品依赖）。第 39 号工具（REQ 文档写 38 系成文时 teardown_store 未占号，按惯例顺延），壳在 `host-tools-remake.ts`（host-tools-artifact 同款棘轮先例）。
- **测试**：`tests/media-probe.test.mjs` 9 条 —— 解析纯函数用真机 ffmpeg stderr 样本；真 ffmpeg E2E（lavfi 音视频样本断言 duration/fps/lufs 范围；无声样本断言 hasAudio=false + loudnessNote=无音轨；文件不存在/非普通文件守卫）。
- **真机验收**：对真实参考片探一次，数值与手拼 ffmpeg -i 一致。

#### CV-398 · evidence_grid 证据网格工具（REQ-036 C2）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B19，依据锚点见台账 §19.1/§19.2）。

- **详情**：拆解靠 `inspect_image` 逐帧轮询（甜品会话实测几十次调用才拼出一段）且画面与口播对不上。新模块 `src/evidence-grid.ts`，一次调用产出「时间标注网格图 + 结构化清单 JSON + 实测切点」。管线四个非显然点全部真机实测钉死：① **`select` 自适应间隔采样**（`isnan(prev_selected_t)+gte(t,prev_selected_t+I)`）保留**实测帧 PTS** —— `fps` 滤镜会把 pts 重写成整点，实测弃用；② `showinfo` 跟在 select 后回读每个被选中帧的 pts_time，JSON 清单与图上烧录同源；③ **`-vsync 0` 必须**：image2 缺省 CFR 会把首页复制到每一页（实测 14 格出了 3 张相同页）；④ tile 满页即出一帧 + EOF 冲刷残页。`drawtext` 烧 `%{pts\:hms}` 时间戳 + 台词词标签（半开窗口 `gte*lt` 防帧落词尾时两词标签重叠）；`drawbox enable` 精确命中采样帧（实测 3.9–4.1 窗口只框中 4.000 格）。切点检测**复用 teardown-verify 同一 `findSwitchPoints`**（导出 `teardownFingerprintOf` 供证据目录同源指纹，不复制实现）；`transcriptPath` 可选（ASR 词级转写 schema §2.3 形状校验，不传即纯时间戳网格 —— 与后台 ASR 互不等待）；宽窄两级采样（缺省整片 1s/格，密集段传 passes 0.1–0.3s/格二次调用）；产物落 `dshHomePath('canvas-studio')/evidence/<指纹>/`（teardown_store 同源）+ `evidence-grid.json`（每格 timestampSec/page/row/col/label）；单网格 ≤48 格自动分页、总量 ≤480 格显式报错。**随包新增全量 Noto Sans SC Regular TTF（10MB，`assets/fonts/noto-sans-sc-regular.ttf`）**：drawtext 需实体字体文件，woff2 不适用（REQ §2.3 定死方案；源即 build-font-subset 的 `.cache/font-source` 同一份 TTF）。
- **测试**：`tests/evidence-grid.test.mjs` 13 条 —— 纯函数双向变异（采样展开含浮点下标乘法/分页行列/词标签/滤镜链 argv 顺序/showinfo 解析）+ 真 ffmpeg E2E（红蓝绿 3×3s：19 计划格实测 18（10fps 末帧 8.9s、9.0 tick 无帧如实少一格）、2 页、页文件名带页码与时间范围、cutPoints 与 teardown 同源 deepEqual、转写词标签进清单、markCuts=false 出纯时间戳网格）+ 产物目检（切点红框落格正确）。
- **真机验收**：对固定样本出 2 页网格 + 与 verify_teardown 回核口径一致（同一检测函数已保证）。

#### CV-399 · download_video 视频下载工具（REQ-036 C1）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B19，依据锚点见台账 §19.1/§19.2）。

- **详情**：viral-remake 前置自检「链接 → 让用户给文件，不承诺抓取」，用户拿抖音/B站链接说「复刻这条」第一步就断。新模块 `src/video-download.ts`：`classifyVideoUrl`（http/https + 主机后缀白名单：douyin.com/iesdouyin.com、bilibili.com/b23.tv、youtube.com/youtu.be/youtube-nocookie.com；其余显式报「暂不支持该站点」）/ `classifyDownloadFailure`（登录/不可用/超时/网络/未知五类可读文案）/ `buildYtDlpArgs`（--no-playlist 单条、mp4 优先格式链、`--print after_move:filepath` 拿产物路径）。**yt-dlp 二进制运行时按需下载**：版本钉死 2026.10.26 + 官方 SHA2-256SUMS（darwin universal2 / linux x64+arm64 / win32 x64+arm64 五份 checksum 随版本入库），落 `dshHomePath('canvas-studio')/bin/yt-dlp/<版本>/`，**缓存命中也复检 sha256**，不进安装包（体积+合规）；下载失败给手动放置指引（URL+目标路径+期望 sha256）。产物走 `saveLocalAssetBytes` 唯一入口（进资产历史）+ 画布视频节点（kind=video、frameSizeOf 实测框、与 compose 成片节点同形态）；`expectedDurationSec` 产物校验（容差 max(2s, 20%)，防错下成图集/短预告/合集）；yt-dlp 执行复用 runFfmpeg 通用 runner（同一份实现不复制），`ytDlpPath` 可注入桩测。第 41 号工具；工具描述含版权提示（仅用于自备参考素材的拆解复刻，复刻产出默认替换原素材）。v1 边界：不带 cookie/登录态、不做直播流与合集批量。
- **测试**：`tests/video-download.test.mjs` 11 条 —— 白名单三站+短链域、非法/非白名单反向变异、平台 checksum 配齐守卫（防钉版本忘配校验和）、argv 形态、错误五分类、容差函数 + 桩 yt-dlp 全链路三例（下载→探测→落资产+节点 / 时长校验失败 / 需登录），无网络依赖。
- **真机验收**：下载一条 B站公开视频 → assetPath 被 media_probe / evidence_grid / 抽帧链路直接消费。

#### CV-400 · manifest 相对锚定 anchor 字段（REQ-036 C4）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B19，依据锚点见台账 §19.1/§19.2）。

- **详情**：manifest 事件锚绝对帧 —— 变体替换文案后词数变化 → 能量谷重排 → 时机漂移只能人工重调（SKILL §5 自曝），是「批量裂变」质量不稳的根因。新纯函数模块 `src/remotion/anchor.ts`：`TrackAnchor`（ref/phrase/word?/from?/offsetFrames?）；`groupWordsByPhrase`（caption text 按句末标点 `。！？!?；;…` 与换行分句，词窗口按句分组）；`explicitWordWindows`（显式 words 轨内相对帧 → 绝对帧，长度不符回退 null 同 Caption 口径）/ `envelopeWordWindows`（能量谷包络 → 绝对帧）；`resolveAnchor` 全分支 fail-fast（phrase/word 越界错误含 ref 与索引，**绝不静默回退 0 帧**）；`collectAnchorIssues`（宿主 validateManifest 与客户端**同一份实现**：anchor 与 startFrame 互斥 / ref 必须是 caption 轨 / 被锚轨必须带 src / phrase·word 越界，全部硬失败）；`applyAnchorResolution`（组合期把锚字段折算成数值 startFrame = 绝对帧 − 轨道起点，anchor 字段删除，渲染器只认数字；无锚轨道原对象引用零拷贝）。客户端接线：Root.tsx `useAnchorResolution`（无锚零开销逐像素同路；有锚等词级 timing 就绪再渲，`useEnvelope` delayRender 闸；解析失败 throw 渲染硬失败）；包络解码从 Caption.tsx 抽出 `components/audio-envelope.ts` 共用（同一份实现不复制）。manifest 集成：KNOWN_ANIMATE/DRAW/COLOR_SHIFT_KEYS +anchor + 子键契约外扫描；scaffold_manifest 描述 + manifest-contract.md §anchor 登记（REQ §4.3）。`timingSegments` 双闸不动（拆解段仍是绝对时间基准）。
- **测试**：`tests/remotion-anchor.test.mjs` 12 条 —— 分句分组/显式与包络双路/resolveAnchor 全分支（start/end × 整句/单词 × 正负 offset × 越界）/validateManifest 五类硬失败（互斥/ref 缺/无 src/phrase 越/word 越）/applyAnchorResolution 折算与零拷贝 + **双版 manifest 断言**（同一 anchor 结构 + 5 字 vs 11 字两套文案 → 事件均落对应词窗口 ±2 帧内，REQ §4.4 验收的 node 层等价，走与浏览器同一条 applyAnchorResolution 管线）。**偏差登记**：真 TTS 双版渲染的 bench 探针 = 真机验收项（两条 TTS 资产需真机自产录制）。
- **棘轮**：manifest.ts 2175→2187 显式登记（+12：KNOWN 键表与集成，校验主体在新文件 anchor.ts）。

#### CV-401 · TOOL_SOURCES 拆雷：补 host-tools-audio.ts（2026-11-03，已验收）

- **状态**：已完成（skill 覆盖审计修复批；权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：skill-tool-refs 的 TOOL_SOURCES 漏列 `host-tools-audio.ts`（analyze_beats / snap_cuts_to_beats 经 defineAudioTools 工厂展开注册）⇒ 门禁工具表 41 vs 注册面真实 43，且任何 skill 正确引用这两个节拍工具都会被误判幽灵引用——修复批往 skill 写工具名之前必须先拆这颗雷。顺手补 STATUS §3.4 工具清单指针（审计 E1）。
- **验证**：门禁表 43 = 注册面 43；与 CV-404 反向断言同批 53/53 绿。

#### CV-402 · viral-remake 联动补交付（REQ-036 账实不符收口）（2026-11-03，已验收）

- **状态**：已完成（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：skill 覆盖审计抓出的**账实不符**——REQ-036 批三处账本（STATUS 头注 / tracking.md / commit message）记「SKILL §0/§1 联动已交付」，实际只落了 manifest-contract §anchor（1/4）。本条补齐真实交付：viral-remake §0 链接→`download_video` 白名单口径（保留「不支持登录态/直播流」边界）、§1 拆解改三层分工（`media_probe`+`evidence_grid` 出时间骨架与切点、`video2vl` 出内容语义、`inspect_image` 降级单点定位）、§4 响度对齐点名 `media_probe` 双端对账；remake-mapping §1 同步；toolchain.md 工具表补 3 行。
- **验证**：审计文档「三处反向文本」全部消解；skill 门禁绿。

#### CV-403 · 节拍工具入册（2026-11-03，已验收）

- **状态**：已完成（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：`analyze_beats` / `snap_cuts_to_beats` 是 beats 字段的**唯一生产者**，但没有任何 skill 教模型调它 ⇒ mv-production 的降级条款被自己的文档触发（「不引入新工具」+ 找不到节拍数据 ⇒ 卡点路线默认降级为未做精确卡点）。修法：mv-production description 收编两工具并删「不引入新工具」、§2 行首对时改 lyricsTimeline 口径、§3 补节拍生产步（analyze_beats → confidence 判定 → snap_cuts_to_beats → 重算 durationInFrames）；beat-editing.md 前提段与失败判据改「节点字段 beats」（不是 beats.json 文件）；audio-first.md 路线 A 补 analyze_beats 步；toolchain.md 补 2 行。
- **验证**：CV-404 反向断言（每工具必须在 skills 出现）绿。

#### CV-404 · 反向对账门禁：注册面 ↔ skills 全覆盖（2026-11-03，已验收）

- **状态**：已完成（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：skill-tool-refs 新增两条断言：① 注册面每个工具名必须在 skills/**（md/txt/yaml）出现 ≥1 次（词边界口径，不复用 snake_case 扫描器——实测漏 video2vl / image2vl 这类无下划线名）；② REVERSE_EXEMPT 豁免表自清洁断言。与既有「幽灵引用」正断言合起来，工具 ↔ skill 两向都被机器闸钉死；依赖 CV-401（否则门禁表失真误红）。
- **验证**：变异验证（单点删 adopt_canvas_as_storyboard → 精确变红）；6 门禁文件 53/53 绿。

#### CV-405 · download_video 标参考 + §07 用户参考登记纪律（REQ-037 R2/R5）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B20，依据锚点见台账 §19.1/§19.2）。

- **详情**：REQ-037 批次 1。**R2**：`download_video` 产物节点自动 `isReference:true` + `referenceRole:'source'`（新增角色，`contracts/canvas.ts` 联合类型扩展）——链接下载的参考视频不标身份就进不了素材托盘与 §07 引用链（立项痛点：首页发视频链接，画布/故事板均无处回看）；工具回执与描述同步「已标为参考素材」。**R5**：`write_storyboard` 的 assets 段口径与参数描述补「**用户提供的参考素材必须登记** `source:"user"` + `ref:{kind:"canvasNode",id}` + `status:"ready"`，漏登 = 用户找不到自己给的素材；口述文字参考先落便签节点再引用」；总纲第 4 步补一行指针；`toolchain.md` 新增 §「参考素材登记」三条口径（§07 是引用不是副本、节点已标身份直接引用、登记必写 source:user）。
- **验证**：corepack yarn typecheck 通过；行为验收并入 REQ-037 桌面验收窗口（首页链接 → download_video → 素材托盘可见 → §07 出现 source:user 条目）。

#### CV-406 · 参考身份泛化 + 素材托盘四分区 + list_references 扩（REQ-037 R1）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B20，依据锚点见台账 §19.1/§19.2）。

- **详情**：REQ-037 批次 2。**客户端**：`ReferenceTray` 升级素材托盘——图片/视频/音频/文本四分区（空分区不渲染），每项带查看（图预览浮层 / 音视频播放浮层 / 文本托盘内展开收起）、角色 chip（ROLE_LABELS 新增 `source`=源参考）、强度滑块、「引用到对话」与「移除」；新 `onOpenNode` 回调接 StudioFrame 既有播放/预览浮层。**托盘入口重新启用**：2026-10-08 的关闭拍板由 REQ-037（2026-11-03）正式反转，`StudioFrame.referenceNodes` 数据源去掉 `kind==='image'` 限制（所有 `isReference` 节点进托盘）。**Host 侧**：`list_references` 泛化到四类节点（references 每项加 `kind`；**filename 只对图片类要求**——视频/音频/文本节点用 url 直连，不再误导 agent 跑 upload_image）；空态与渲染措辞同步「可用参考素材」。
- **验证**：corepack yarn typecheck 通过；真机验收 = 素材托盘四分区各放一件素材查看/播放/展开 + 引用到对话。

#### CV-407 · 附件点击再落（待落画布条）（REQ-037 R4）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B20，依据锚点见台账 §19.1/§19.2）。

- **详情**：REQ-037 批次 3。**反转 2026-09-05（附件自动标参考落卡）与 2026-09-13（静默落卡）两个拍板**（2026-11-03 REQ-037 拍板）：项目内发附件**发送时不再自动落卡**——`divertAttachments` 改为 `stashLobbyFiles` 登记进暂存（复用 lobbyStash 机制与文件句柄表，零第二套登记实现），用户点「待落画布」条的「落进画布」才落。**占位说明进正文**：agent 必须知道「附件存在但未落卡」与提醒落卡的纪律（`LobbyStashResult` 新增 `acceptedNames` 支撑准确名单；未收件——类型不支持 / 超限额——名单一并进正文）。**UI**：StudioFrame 中栏画布上方「待落画布」条（暂存为空不渲染），「落进画布」按钮经新 `LOBBY_LAND_STASH_EVENT` 交 index.ts `landLobbyStash`（失败件自动留在条上，落成即消失）。**首页路径不变**：发送第一句话仍自动落暂存素材（claimAndSend 内 landLobbyStash 顺序闸不动）。
- **验证**：typecheck 通过；`tests/lobby-stash.test.mjs` CV-261 行为门禁按新契约改写（旁路必须复用暂存 / 发送时禁止自动落卡 / 事件消费 / 占位说明），11·11 绿；全量 smoke 见 STATUS 头注。

#### CV-408 · 图片链接落参考节点 + 故事板 §07 引用失效标红（REQ-037 R3/R5）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B20，依据锚点见台账 §19.1/§19.2）。

- **详情**：REQ-037 批次 4。**R3**：`upload_image` 收到 `http(s)` 外链时自动补一个画布参考图片节点（`ensureExternalImageNode`：`isReference` + `referenceRole:'image'`，Drama filename 直带；按「精确 URL 或 URL 末段」双口径查重——产物 URL 与重复导入不建新节点；本地路径不在此列）——治「链接参考三处无痕」（画布 / 素材托盘 / §07 登记链路随即可用）；工具描述与 toolchain.md 行同步。**R5 对账**：`renderStoryboard` 新增 `canvasNodeIds` 选项（routes 侧 `storyboardCanvasNodeIds` 读画布提供，读失败降级为不对账不阻断），§07 的 `canvasNode` 引用指向已删除节点时就地渲染「引用失效：画布节点已删除」红标（`.pill.stale`，双主题 `--red`/`--red-soft`）——「账面还在、实物没了」的漂移必须可见。
- **验证**：typecheck 通过；真机验收 = 发图片链接 → 画布出节点进素材托盘；删除 §07 引用的节点 → 覆盖层标红。

#### CV-409 · ShapeTrack.pivot 旋转轴心（指针/仪表盘/偏心自转）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B21，依据锚点见台账 §19.1/§19.2）。

- **详情**：`ShapeTrack.pivot`（50,50 缺省 = 盒中心）；轴心静止落点 = box 中心 + (pivot−50)% × 盒尺寸；path 轨轴心按画布百分比。`shape-geometry.ts` 新 `pivotOriginStyle` 纯函数；`Shape.tsx` 三分支接线；manifest.ts 撞 2187 行棘轮 → `lintZOrder` 拆到新文件 `manifest-lint.ts`。解锁指针甩弧/罗盘偏心自转/仪表盘。
- **验证**：测试 `tests/remotion-shape-pivot.test.mjs` 含反向变异（守卫关掉必须变红）；真机分项验收通过（pivot 三帧核对）。

#### CV-410 · explainer-format-director 科普编排壳（L2 薄壳首发）（2026-11-03，待桌面验收）

- **详情**：新 skill `explainer-format-director`，三层架构（L1 总纲 → L2 编排壳 → L3 executor）的 L2 首发样板：定向三问 → 链路路由表 → executor 指派 → 验收清单 + 不做清单；SKILL.md 4102B（薄壳目标 ≤4KB / 硬闸 12288B）；stage:preview；platform.yaml（category: format）+ skill-catalog 快照同批。
- **验证**：skill 守卫测试全绿（catalog 快照深等 / platform-meta / progressive-disclosure）；真机整片验收 = 六大体裁路线 §一 0.1，通过后 0.3 转正。

#### CV-411 · chart line 独立折线 + dataCard countUp 数位滚动（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B21，依据锚点见台账 §19.1/§19.2）。

- **详情**：chart `variant:'line'` 独立折线（区别于 bar）；dataCard `countUp` 数位滚动——新纯函数 `src/remotion/count-up.ts` 的 `countUpTextAt`（45 帧缓出、前后缀/小数位对齐），TextCard 接线。
- **验证**：测试 `tests/chart-line-countup.test.mjs`；真机分项验收通过（新四卡跑通）。

#### CV-412 · callout 引线标注轨 + reveal 分区揭示 + 结构模板（2026-11-03，待桌面验收）

- **详情**：新轨道 `callout`（anchor+box+text 一条轨、elbow/straight 引线、non-scaling-stroke）；`reveal` 分区揭示（wipe 四方向 / spotlight 85%）——新 `src/remotion/reveal.ts` 纯函数 + `RevealShell.tsx` + TrackReveal 契约；explainer-patterns 三结构模板。chart 校验外提到新文件 `manifest-track-validate.ts`（棘轮合规）。
- **验证**：测试 `tests/remotion-callout-reveal.test.mjs`（P3 时 3 用例红系测试断言写错已修：缺省时长 18 帧、spotlight 半径 74.375%）；真机负例补刀 = anchor 越界必须拒收（校验拒收已验）。

#### CV-413 · 技能广场「体裁编排」分类 + 编排壳去重瘦身（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B21，依据锚点见台账 §19.1/§19.2）。

- **详情**：`SKILL_CATEGORY_IDS` 加 `'format'`（体裁编排，置于 spec 前），编排壳挪组换 compass 图标——解决技能广场科普双 skill 同类重叠；explainer-format-director 去重瘦身。
- **验证**：skill-catalog 快照深等 + platform-meta 守卫绿（改 catalog/yaml 后先 `yarn build` 再跑）。

#### CV-414 · 科普复盘收尾批（指示优先/音色澄清/1:1 翻转）（2026-11-03，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 B21，依据锚点见台账 §19.1/§19.2）。

- **详情**：总纲 `canvas-studio-creation/SKILL.md` 新增「用户明确指示压过项目预设/配方缺省」原则；`code-driven-explainer/SKILL.md` 音色人格澄清（未指定不得从资产库自挑）+ 草稿先行 + 预算前置（12206B / 闸 12288B）；`explainer-patterns.md` §流程纪律 + 三结构模板；`providers/types.ts` CV-136 注释翻转（1:1 拍板支持，接入属路线阶段 2.1）；新建 `docs/六大体裁推进路线-20261103.md`（剩余五体裁 SSOT，含科普会话实录复盘四问落地：references 按需读 / 机器判据与审美边界 / 草稿先行 / 音色澄清）。
- **验证**：`yarn build` 绿 + skill 守卫 9 测试 2669·2669 全绿（status-shape 闸含）。

#### CV-415 · handoff 交回契约最小门禁（decision 必填 + 指向存在）（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 1.0（拍板：最小门禁先行）。platform.yaml 新增 `handoff` 字段（`<skill>@<stage>` / `self`），6 个 decision 型非编排 skill 全部声明交回点（bible-story / action-scene → `@storyboard`；code-driven-explainer / explainer-format-director / viral-remake → `@render`；effect-test-runner → `self`）。stage 词表两枚：`storyboard`（拍摄定稿回流总纲）/ `render`（manifest 产物回流总纲渲染段）。§4.3 判据 2/4（knowledge 禁 handoff / 目标类型校验）留后续收紧。
- **验证**：`tests/skill-handoff.test.mjs` 两级校验；反向变异 2 处验红（删 handoff → L1 红 / 幽灵指向 → L2 红）；`yarn check` 全绿。

#### CV-416 · 资产库扩品牌三分类 logo/brand/product + manifest.global logo 位（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 1.1（品牌宣传/产品讲解能力前提）。LibCategory 五处同步：contracts 枚举 + LIB_CATEGORIES + 标签 + isLibCategory 收口 / param-guard 描述串 / AssetLibrary CATEGORY_COLORS（logo `#F472B6` / brand `#A3E635` / product `#F87171`）/ manifest.global 新 `logo` 键（KNOWN_GLOBAL_KEYS + 字段文档机器生成物同步）。REQ-032 C1 失败模式上闸：B-4 追加 param-guard 描述串同源断言。
- **验证**：B-4 全量对拍绿 + 反向变异（描述串摘 logo → 红）；voice「排末位」断言退休改存在性（位置漂移由 B-4 兜底）；棘轮 manifest.ts +2（2187→2189）显式登记；`yarn check` 全绿。

#### CV-417 · brand-format-director 品牌宣传编排壳（2026-11-04，品牌宣传 v1 验收通过）

- **状态**：已完成·桌面验收通过（品牌宣传 v1 场：编排壳路由 + 真实性底线实证）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **详情**：六大体裁路线阶段 1.2。从 `brand-promo-video-generator` 拆编排层（explainer 壳同款样板）：定向三问（素材现实 / 投放场景 / 时长画幅语言，素材底线前置进第一问）+ 两条链路路由（brand-promo 风格链 / code-driven-explainer 动效图形链）+ 验收四条（真实性底线）+ 不做清单；风格与素材纪律留 L3 原样。SKILL.md 4334B；platform.yaml（category: format / stage: preview / role: decision / handoff）+ catalog 快照同批。
- **验证**：skill 守卫全绿；裸 `references/` 路径踩渐进披露守卫（改跨 skill 全限定路径）；`yarn check` 全绿；真机整片验收 = 阶段 1.4。
- **验收补记（2026-11-09，`66dae44d` 品牌宣传第一版）**：**编排壳路由实证** —— 首句「用品牌宣传体裁做一条 20 秒…」后，模型第一动作即加载 `brand-format-director`（全文命中 59 次），依次读链路与契约、按「定向三问 → 路由表」判定零参考素材；17:03:46 明确写下「触发 brand-promo 底线：我不能重绘它」，17:04:22 宣布退 `code-driven-explainer` 动效图形链并写进故事板硬约束。B1（素材不足退链且说明原因）/ B3（身份承载资产零重绘）达标；成片 20.07s / 1280×720 / −15.6 LUFS / 最终 lint 0 告警。**边界**：本场是零素材降级链，不是 B1–B6 完整正例，真实素材链待 C 档场验证。
- **C 档边界补记（2026-11-09，`9853fa28`，状态不改）**：阶段 1.4 期望的「真实素材完整链 + 编排壳定向」**未成立** —— 本场三轨同场且真实性底线零重绘（B3 正例），但编排壳被任务书短路（见 CV-429 补记），定向三问由 brief 写死 ⇒ **C 档不能算阶段 1.4 整片验收通过**，完整链仍需一场「不给 executor 名字、由壳自行定向」的复核。

#### CV-418 · product-format-director 产品讲解编排壳（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 1.3。统一两个既有入口：`minimalist-product-ad-generator`（极简高级广告链，锚点照体系）+ `scaffold_manifest` recipe=`product-walkthrough`（单图起步走查链）——定向三问（产品素材现实 / 卖点调性 / 时长画幅）+ 两链路路由 + 混合需求分段走链降级 + 验收四条 + 不做清单。SKILL.md 4559B；platform.yaml + catalog 快照同批。
- **验证**：skill 守卫全绿 + `yarn check` 全绿；真机整片验收 = 阶段 1.4。


#### CV-419 · 视频 1:1 画幅放行 —— 客户端三件套（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 2.1。`VideoAspectRatio` 加 `'1:1'`（types.ts 规范键 + is/normalize 归一唯一实现点）；generate 写路径字面量钳制退役；drama 放行直传并带联调前降级警告（ProviderHandle.warnings 回流，联调通过后摘）；两个视频工具 schema + NodeInputCard 视频 chips 同步三档。图片端/plan/默认设置四处 1:1 先例早已在，本批只补视频链。棘轮 generate.ts +1 显式登记。
- **验证**：旧契约两处按新口径改写（drama 降级测试 / REQ-031 画幅两选）；反向变异 2 处验红；`yarn check` 全绿。静默降级警告保留至后台 1:1 联调通过（外部依赖）。

#### CV-420 · social-ad-format-director 社媒广告编排壳（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 2.2。定向三问（平台场景 / 前 3 秒钩子 / 时长画幅多版本）+ 三链路路由（code-driven 卡点快剪 / viral-remake 对标复刻 / 总纲标准实拍链）+ 前 3 秒钩子纪律（四形态 + 钩子与卖点同源 + 单一信息点）+ 多画幅分发策略（主版本定内容变体改画幅重渲）+ 验收四条 + 不做清单。platform.yaml（format/preview/handoff）+ catalog 快照同批。
- **验证**：`yarn check` 全绿。

#### CV-421 · chart 扩型 pie/donut/gauge —— 饼图/环形/进度环（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 4.1。新纯函数模块 `chart-pie.ts`（份额归一 / wedge+donut 路径 / gauge dasharray / pie 族校验，node 直连可测）；ChartTrack variant 三档 + gaugeMax/palette 字段；校验白名单扩三变体（lineValues 对新变体只警告）。非等比护栏：pie 族 SVG 走缺省等比 meet（0–100 正方 viewBox），既有 dual/line 两处 none 拉伸不动并由守卫钉死数量；gauge 中心百分比复用 countUpTextAt。旧契约两处按新白名单改写（非法样本 pie→treemap）；棘轮 manifest.ts +7 显式登记。bench 取证（视觉目检）留真机整片验收批。
- **验证**：反向变异（gauge 单值判据）经 rebuild 验红；`yarn check` 全绿。

#### CV-422 · import_csv 数据导入工具 —— CSV → chart 数据卡（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 4.2。新纯函数模块 `csv-parse.ts`（RFC4180-lite 引号包裹 / 分隔符嗅探 , ; Tab / 千分位与 % 按比例收口 / 文本列不猜数）；新工具组 `host-tools-data.ts` 的 `import_csv`（建议 label·value 列 + 数组，limit 1-32 截断记 note）；注册面 43 → 44 + presentation A 档 + toolchain/docs 两处行 + param-guard 归类。TOOL_SOURCES 补 host-tools-data.ts（skill 审计点名的埋雷名单，本批排一颗）；棘轮 host-tools.ts +3 显式登记。
- **验证**：反向变异（coerceNumber 关停）经 rebuild 验红；`yarn check` 全绿。

#### CV-423 · data-viz-format-director 数据可视化编排壳（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 4.3（4.1/4.2 落地后开壳）。定向三问（数据来源溯源红线 / 图型选型 / 时长节奏）+ 路由表（import_csv 数据链 / 手填少量数字 / source:timeline 时间线真值）+ 图型选型判据五条（比较/趋势/占比/进度/双量纲）+ 验收四条（数字非编造为第一条）+ 不做清单。executor = code-driven-explainer（chart 六变体 + dataCard + import_csv）。platform.yaml（format/preview/handoff）+ catalog 快照同批。
- **验证**：summary 超 60 字被 catalog 闸抓住后收短；`yarn check` 全绿。

#### CV-424 · 短剧 episodic 剧集管理 —— series.json + series_manage/episode_brief（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 3.1（方案 [短剧episodic方案-20261104.md](../plans/短剧episodic方案-20261104.md)，三问口径：集 = 项目 / recap 由 agent 撰写 / 上下文经工具注入；用户全量推进指示下按既定授权先行落地，批量验收复核点见方案 §四）。新 SeriesStore（registry 根 series.json，groups.json 同款独立文件模式：损坏降级 / sharedWriteQueue 串写 / recap 钳 2000 字 / episodeNo 系列内唯一）；新工具组 host-tools-series.ts 两工具（series_manage 三动作 / episode_brief 只读装配前情 recap + 库内角色 lib: 句柄）。角色跨集复用核实为零开发（资产库 REQ-001 既有能力）。注册面 44 → 46 + 两面文档行 + param-guard 归类 + TOOL_SOURCES 扩 host-tools-series.ts + upsert_episode 入幽灵守卫豁免；棘轮 host-tools.ts +3 显式登记。
- **验证**：反向变异（集号判据关停）经 rebuild 验红；`yarn check` 全绿。

#### CV-425 · drama-episode-executor 通用短剧单集执行手册（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 3.2。知识型 executor（与题材导演叠加、不互替）：§0 episodic 流程纪律四步（episode_brief 取前情 → recap 进澄清 → 角色走 lib: 句柄禁文字重描述 → upsert_episode 收尾登记本集 recap）；集结构四段表（0–3s 冷开场钩子三选一 / 3–15s 一句台词内回收上集悬念 / 中段 2–3 拍有因果 / 最后 10% 悬念收尾断点在动作信息非旁白）；节拍密度（90s ≈ 6–9 主节拍、每 15–25s 微钩、对白每镜 ≤2 句）；角色预算（常驻 ≤4 带 lib: 句柄、每集新面孔 ≤1、定妆四视图入库一次跨集只引用、主场景入库）；镜头预算 12–20 镜 + 钩子镜/悬念镜点名必在 + 单集验收 5 条 + 边界三条（不复述总纲/存储口径/题材纪律）。SKILL.md + platform.yaml（spec/preview/handoff）+ catalog 快照同批。
- **验证**：typecheck / build / verify:loader / smoke 2687 全过（门禁 0 红）；真机整片验收 = 阶段 3.4（连续两集）。

#### CV-426 · drama-format-director 短剧编排壳（2026-11-04，待桌面验收）

- **详情**：六大体裁路线阶段 3.3。L2 编排壳（上游 canvas-studio-creation 总纲，下游 drama-episode-executor + 题材导演叠加层）：定向三问（题材与基调 / 单集规格与集数规划 / 追看定位——一句话说出观众为什么追下一集）+ 链路路由表（连续剧 → executor + series_manage 建档 / 单集独立小品走总纲不建系列 / 题材命中导演叠加同读）+ 系列建档与集间定位（本壳核心输出：开工即建档、悬念收尾硬判据逐集核对、>9 集先只建前 3 集档因 recap 会改变走向）+ executor 显式指派 + 逐集验收 4 条 + 不做清单（不复述集结构/题材纪律/审批语义）。SKILL.md + platform.yaml（format/preview/handoff）+ catalog 快照同批。
- **验证**：`yarn check` 全绿；真机整片验收 = 阶段 3.4（连续两集）。

#### CV-427 · animate 窗口静态校验（2026-11-04，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 拍口径，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：科普 0.1 成片验收发现 `s2_callout` 引线**整层从未可见**（抽帧 380–413 帧引线区橙像素恒为 0），根因是 `animate{startFrame:31, durationInFrames:1}` 配 32 帧轨 ⇒ 唯一命中帧插值进度恒 0 ⇒ `opacity 0→1` 的读数永远是 0。修复落**校验层**：`src/remotion/manifest-track-validate.ts` 新增 `validateAnimateWindows(track, at, trackDuration, errors, warnings)`，三条判据 —— ① 段整段落在轨外（`startFrame ≥ 轨长`）⇒ **error**；② 段尾越出轨尾 ⇒ **warning**（良性场景真实存在，作 error 会误报）；③ opacity 维度轨内全程读到 0 ⇒ **error**「整层永久不可见」（`exit` 能救回来时除外）。判据③的读数**复用渲染层同一纯函数** `animateStateAt`（timing.ts），校验层绝不自己重写插值规则 ⇒ 校验与渲染零漂移；采样点取各段窗口四个边界 + 轨首尾（段内读数是进度的线性函数，极值在端点）。
- **涉及文件**：`src/remotion/manifest-track-validate.ts`（新函数）、`src/remotion/manifest.ts`（import + 调用点各一行）、`tests/manifest-animate-window.test.mjs`（新，10 例）、`tests/fixtures/animate-window/real-s2-callout.json`（新，真实事故轨逐字备份作反向变异靶）。
- **验证**：反向变异靶（把 fixture 改好 ⇒ 断言必须变红）实测变红；真实成片 manifest 实测**恰好 1 error 指向 `tracks[18](s2_callout)`**，零误报。

#### CV-428 · reveal 退场擦除 `reveal.out` + 进场方向语义告警（2026-11-04，待桌面验收）

- **状态**：已完成·桌面验收通过（2026-11-09 `4cdaca33` 场真机实证；权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：科普 0.1 成片验收发现右面板 reveal **自左往右推进**，与需求「右 wipe 出」相反。根因：`reveal.direction` 只描述**进场**方向（可见区自该侧展开），而当时 `exit` 只支持 opacity/scale/rotation/x/y、**没有 clip** ⇒ 「wipe 出」只能写 `direction:"right"`，而那是进场方向 ⇒ 视觉正好相反。修复：① 新增 `TrackRevealOut` 契约（`direction` 退场方向 / `durationInFrames` / `gapFrames`）+ `reveal.out?` 字段 + `KNOWN_REVEAL_OUT_KEYS` 子键扫描；② `reveal.ts` 新增 `revealClipWithOut` / `revealOutWindow` / `revealHiddenSide` / `revealOutHiddenSide`（老路径 `revealClipAt` **逐字不变**，无 `out` 的老 manifest 逐像素不变）；③ **两个方向不是同一口径**：进场 `direction` = 可见区展开方向 ⇒ 隐藏侧 = 该方向；退场 `out.direction` = 内容退去方向 ⇒ 隐藏侧 = 该方向的**对侧**；退场区间锚轨尾 `[dur-gap-dur, dur-gap)`，与 `exit` 同口径；④ `validateReveal` 加 A5 语义告警：**仅当**进场方向指向本卡所在侧才提示改用 `reveal.out.direction`（异侧不报）；⑤ `RevealShell.tsx` 增必填 prop `trackDurationInFrames`，`Root.tsx` 传 `track.durationInFrames`。
- **涉及文件**：`src/remotion/reveal.ts`、`src/remotion/manifest.ts`、`src/remotion/components/{RevealShell,Root}.tsx`、`skills/code-driven-explainer/references/manifest-contract.md`、`tests/remotion-callout-reveal.test.mjs`（+6 例）。
- **验证**：告警精准命中真实 manifest 的 `tracks[38]`（s4_rPanel），左面板不报；退场擦除方向正确。
- **真机验收（2026-11-09，`4cdaca33` 固定 low 场）**：`reveal.direction` 进场/退场方向语义告警多次出现，模型按提示改用正确方向；与 `c9bc5f7e` 场合并构成二次实证。**证据边界**：本场是整片链路覆盖，未单独对退场擦除做逐帧像素复核。


#### CV-429 · 六个体裁编排壳 description 补消解句（2026-11-04，品牌宣传 v1 验收通过）

- **状态**：已完成·桌面验收通过（品牌宣传 v1 场：点名体裁仍先加载体裁壳）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：科普 0.1 验收 A1：`explainer-format-director` 全会话出现 5 次但**全部不在路由声明里**，可见回复中路由声明 0 次 —— 点名下游 executor 时体裁壳被整层跳过。根因**在 executor 侧**：壳的 description 只说自己是什么，没说与 executor 的分工；executor 侧对体裁壳**零提及**。修复取**双侧**：① 六个壳（brand / data-viz / drama / explainer / product / social-ad）的 description 补「用户点名下游 executor 时本壳仍须先加载做定向——点名只决定『用哪条链』，不替代定向三问」；② 七个 executor（code-driven-explainer / papercraft-stop-motion-explainer / paper-collage-explainer-generator / brand-promo-video-generator / minimalist-product-ad-generator / viral-remake / drama-episode-executor）加回指上游壳 —— 点名时 agent 读的是它，这才是真根因侧。
- **涉及文件**：6 个 `skills/*-format-director/SKILL.md`、7 个 executor `SKILL.md`、`tests/skill-tool-refs.test.mjs`（+3 条门禁：壳 description 消解句 / executor 回指 / 双向引用不成环）。
- **验证**：description 长度 334–465 ≤ 500 字符；skill 相关门禁 44/44 绿。⚠️ `code-driven-explainer/SKILL.md` 因 12 KB 闸（12241 B）把细则下沉到 `references/format-directors.md`。
- **验收补记（2026-11-09，`66dae44d` 品牌宣传第一版）**：用户首句点名「用品牌宣传体裁」，模型第一句回复即「I'll start by loading the master creation spec, then the brand-promo format director as required」，**先加载体裁壳再做定向**，没有因点名体裁而跳过去下游 executor；全程无「点名下游即绕过壳」现象 ⇒ 消解句 + executor 回指在真机生效（科普 0.1 的 A1 病灶未复现）。
- **回归反证（2026-11-09，`9853fa28`，状态不改，但列为待修）**：任务书 §2 直接点名 `brand-promo-video-generator`，模型在事件 39 自述「doc explicitly declares brand-promo-video-generator, load it」后**整场未加载 `brand-format-director`**（skill 加载序列 6 个无该壳），定向三问退化为写死答案 + `confirm_intent_card` 复述。v1 场「点名体裁仍先加载壳」的正例未在「点名 executor」这一形态下复现 ⇒ 消解句 / executor 回指对**点名 executor** 的入口覆盖不足，改法见台账 §17 P0-2。

#### CV-430 · 验收结论传递：pitfalls / verification 分册 + 项目级 lessons（2026-11-04，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 拍口径，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：本轮最贵的问题 —— 英文重制是**新任务**，Agent 从改写 manifest 重新开始，**既没读上一批的验收结论也没继承修复** ⇒ A4 / A5 / A1 三个已知 bug 原样继承（连 `animate{startFrame:31,durationInFrames:1}` 都一字未改）。根因：经验没有沉淀的机制 ⇒ 每批次都在重新发现同一批 bug。修复落两条：① **技能级**：新增 `skills/code-driven-explainer/references/pitfalls.md`（契约坑八条：animate 轨内相对帧 / `durationInFrames:1` 钉死整层 / reveal 两方向口径表 / `exit` 不支持 clip / subtitle 多行溢出 / ML-04 假呼吸 / ML-10 屏幕时间口径 / 素材轨时长真值）+ `references/verification.md`（验收与交付纪律：探针前置 / 画面判据取证 / 负例必发闸门 / 自验边界 / 上下文预算），两者均以「症状 → 根因 → 修法」格式写；② **项目级**：项目工作区 `lessons.md`（判据/症状 → 根因 → 修法，每批验收后追加）。
- **涉及文件**：`skills/code-driven-explainer/references/{pitfalls,verification}.md`（新）、`skills/code-driven-explainer/SKILL.md`（必读指针 + 纪律节改指）、`skills/code-driven-explainer/references/explainer-patterns.md`（流程纪律下沉，避免两份事实源）。
- **验证**：references 断链守卫（渐进披露门禁）绿；SKILL.md 11588 B / 上限 12288 B。

#### CV-431 · 三条流程纪律进 SKILL.md（负例闸门 / 画面判据取证 / 探针前置）（2026-11-04，品牌宣传 v1 验收通过）

> **〔2026-11-04 22:57 纠偏〕** 本条三条中的「负例必发闸门」已撤销（B-0 批）：负例是验收阶段验证功能生效的**可选测试手段**，不进正常流程、不影响结案；SKILL.md 第 5 步改「交付前复述未决项」。画面判据取证与探针前置两条保留。现行口径见 `references/verification.md §3` 与执行计划 §6。

- **状态**：已完成·桌面验收通过（品牌宣传 v1 场：取证 / 探针 / 未决项复述三纪律实证）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：三条纪律此前只落在文档、没落进流程，靠人记得。① **负例必发闸门**（P5）：正例成片交付后必须发出负例提示词并验证拦截，**未执行不得结案**（0.1 批 A8 因漏发无法判定，卡住整批收口，续跑批人工补上 +245.7min）；② **画面类判据必须看图本身**（P8）：`inspect_image` 的 grid/bbox 只用于**定位疑点**，不能当「元素是否存在」的结论依据，**禁止拿 manifest 字段自证画面效果**（0.1 批 render #7 看的是 32×18 亮度网格，把地轴误认成引线；A4 正是凭 manifest 字段自证，漏检了整层不可见）；③ **首轮渲染即用 `spotFrames` 探针**（P9）：探针 ~1.5s vs 全片 ~25s（快 17 倍），逐条判据取代表帧；全片 draft 只用于交付前定稿（0.1 批前 6 次渲染全是全片 draft，第 7 次才首次用上探针）。
- **涉及文件**：`skills/code-driven-explainer/SKILL.md`（工作流第 4/5 步 + 纪律节）、`skills/code-driven-explainer/references/verification.md`、`skills/code-driven-explainer/references/explainer-patterns.md`（自检清单加两条）。
- **验证**：SKILL.md 体积闸（12 KB）绿；渐进披露 / 引用断链门禁绿。
- **验收补记（2026-11-09，`66dae44d` 品牌宣传第一版）**：纠偏后三条现行纪律实证 —— ① **画面判据看图本身**：首轮渲染即 `spotFrames` + 20 次 `read_image` 逐张看成片像素，抓出白字压浅底 / 标题溢出 / s3-s4 同圆 / CTA 重叠 / 599 帧空白 / 0 帧黑屏 6 个真缺陷，未拿 manifest 字段自证；② **探针前置 + 预算硬闸**：3 次探针用满后被拒收，按提示转 `quality:"draft"` 渲全片，未继续逐帧试错；③ **交付前复述未决项**：交付卡逐条对照四条硬要求，并主动披露零素材、概念文案占位、未走 official builder。

#### CV-432 · `ask_user_choice` 失败兜底（2026-11-04，待桌面验收）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **详情**：A8 收口时 `ask_user_choice` 报「操作未完成（内部错误）」，**4 个方案全部丢失、turn 直接结束**，用户拿到「需要你定方向」然后没有下文。根因：`src/host-tools.ts` 的 `ask_user_choice` catch 分支清掉挂起问题后 `throw cause`，异常直接冲出工具边界 ⇒ turn 终止。同函数已有正确范式（超时路径 `return { text: '用户暂未回答…请采用推荐项继续' }`）。修复即**照抄这条兜底**：非 abort 的内部错误改为 `return` 默认项文本（含推荐项 + 说明这是默认假设）；abort（`exec.signal.aborted` 或 `cause.name === 'AbortError'`）**照旧外抛，不吞**。
- **涉及文件**：`src/host-tools.ts`（catch 分支 +9 行，棘轮 4711 → 4720 显式登记）、`tests/ask-user-choice-fallback.test.mjs`（新，3 例含真实故障路径与 abort 双向断言）。
- **验证**：`yarn check` 全绿；文件大小守卫绿（棘轮已登记）。

#### CV-433 · ML-10 改屏幕时间口径 + ML-04 往复豁免按可见幅度收紧（2026-11-04，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 波1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：为消 ML-04（"动画长而位移小"），给 19 条轨挂 `scale 0.994↔1.006` 往复动画 —— `motion-lint.ts` 的 `cyclicTracks` 豁免被当成"万能钥匙"；最后 Agent 自己改回「ML-04 只是 warning，不值得为它牺牲观感」⇒ **为了一条主动放弃的 lint 付出了真实画面代价**。修复两处：① **ML-10 改屏幕时间口径**：分子 = `animate` ∪ `exit` ∪ `reveal` ∪ `video` 区间的**并集**，分母 = **整片时长**，阈值 0.3（删 `isResidentDecoration` / `isFullCanvasBackdrop` 两个含糊豁免）—— 设计性静物片不再误报；② **ML-04 往复豁免按可见幅度收紧**：`CYCLIC_MIN_VISIBLE_MAGNITUDE = 1`（x/y 1 画布百分点 / scale 2% / opacity 0.1 / rotation 3°）—— 1.2% 的微幅往复照报。
- **涉及文件**：`src/remotion/motion-lint.ts`（新增 `unionLength` / `revealInterval`）、`tests/remotion-motion-lint.test.mjs`（+5 例）。
- **验证**：候选口径矩阵实测选型（现状口径在「真·静物」上误报，屏幕时间口径四个约束全满足 0.083 / 0.835 / 0.193 / 0.475）；剥掉 40 段假呼吸后 ML-10 不再报；原英文版 ML-04 由 5 条增至 8 条（正确点名假呼吸轨）。

#### CV-434 · 字幕卡排版预算按盒子算（2026-11-04，待桌面验收）

- **状态**：已完成·桌面验收通过（2026-11-09 `4cdaca33` 场真机实证；权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：科普 0.1 成片像素实证 —— 带 `box` 的 `textCard` + `variant:'subtitle'` 轨**文字被裁**（不是叠字）：`"0° Equator"` 只剩 `"Equator"`、`"+23.5°N · Solstice"` 只剩 `"Solstice"`、两行字幕首行被削成一条横线。根因：旧实现把字号与行数预算一律按**画布**算（`maxWidthPx = canvasWidth*0.86-64` / `baseFontPx = 44` / `maxLines = 3`），而带 `box` 的卡片真实容器是**盒子**（常常只有画布 1/6 宽、1/10 高）⇒ **排版预算与真实容器不是同一个尺寸** ⇒ 溢出后被外层 `overflow: hidden` 一刀裁掉。修复：新纯函数 `src/remotion/subtitle-fit.ts`（`subtitleFitBudget`：带 box 时按盒子宽高定可用宽/高/基准字号/行数上限，字号下限 16px），`TextCard.tsx` 改用预算；**不带 `box` 的铺满卡走老参数，逐像素不变**。
- **涉及文件**：`src/remotion/subtitle-fit.ts`（新）、`src/remotion/components/TextCard.tsx`、`tests/remotion-subtitle-fit.test.mjs`（新，6 例含三张事故卡片的「高度必须装得进盒子」断言）。
- **验证**：6/6 绿；`yarn check` 全绿。
- **真机验收（2026-11-09，`4cdaca33` 固定 low 场）**：15:38:35 box 口径校验拒收「位置已由 box 决定，请移除 animate 的 x/y」，box 语义守卫在生产链路生效，构成二次实证。**证据边界**：本场是 box 口径链路覆盖，未单独复跑带 box 的多行 subtitle 裁切像素判据。


#### CV-435 · 读图能力恢复：网关模型行 image 声明 + 视觉禁令反转（2026-11-04，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 波1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：真机 `read_image` 一直报 `model "deepseek-flash" does not declare image input`。2026-11-04 网关实测：`/v1/llm/chat/completions` 把它路由到 `deepseek-v4.1-flash`，带 `image_url` 的请求 HTTP 200，纯色图答 `Red`、会话 15 真实静帧能描述太阳/地球/弧线/文字 ⇒ **模型本来能看图**，缺的是能力声明。根因在 `src/gateway.ts` 的 `gatewayProfile()`：生成的 `llm-pi-ai` model 行只有 `{id,name,contextWindow,maxTokens}`，没有 `input` ⇒ 回落到 route 的 `defaultInput=[text]` ⇒ `tool-fs/read-image.ts` 严格能力闸拒收、`llm` 把消息里的图片投影成文本。且 `src/index.ts` 的 `applyGatewayConfig` 每次启动用该 profile **整体覆盖**网关行，所以只改本机 `cordis.patch.yml` 会被冲掉。修法：新增 `resolveModelInput`（目录 `capabilities.inputs` 优先，`GATEWAY_IMAGE_INPUT_OVERRIDES` 实测覆盖表兜底），model 行带 `input`，`gatewayFingerprint` 纳入它 ⇒ 能力变化会触发 reconcile。同步**成组反转**「无视觉」禁令：`toolchain.md` §7/8/10 ↔ `tests/skill-guardrail.test.mjs` ↔ `src/host-tools.ts` 的 image2vl 描述与抽帧文案（旧禁令改成 `doesNotMatch` 反向护栏，复活即红）；CV-431 的 P8「看图本身」在 `code-driven-explainer/SKILL.md` + `verification.md §2` 落成 `spotFrames → read_image(file_path=…) → 逐条判据` 的可执行路径；清掉 `image-matting` / `inspect-image` / `image-crop` / `host-tools-artifact` / `client/index.ts` / `canvas-studio-tools.md` 的旧假设注释。**数值自检、`inspect_image` 像素真值、`image2vl`「VLM 输出不可当事实」纪律一律保留**。
- **涉及文件**：`src/gateway.ts`、`tests/gateway.test.mjs`、`tests/skill-guardrail.test.mjs`、`src/host-tools.ts`、`skills/canvas-studio-creation/references/toolchain.md`、`skills/code-driven-explainer/SKILL.md`、`skills/code-driven-explainer/references/verification.md`、`src/image-matting.ts`、`src/inspect-image.ts`、`src/image-crop.ts`、`src/host-tools-artifact.ts`、`src/client/index.ts`、`docs/canvas-studio-tools.md`；运行时 `~/.videobuddy/profiles/desktop/cordis.patch.yml` 补 `input: [text, image]`（备份 `.bak-20261104-2016`）。
- **验证**：`yarn build`（clean + tsdown + 双 tsc）与 `verify:loader` 通过；编译产物 `lib/gateway.js` / `lib/host-tools.js` 已核实为最新码。**全量 `test:smoke`、反向变异、重启 GUI 后 `read_image` 真机实证尚未执行**，执行时点由用户决定。**书面验收基线 = `6c131867f5` 工作区**，与 CV-427~434 合并验收。

#### CV-436 · B-0 负例纪律纠偏：负例降级为验收可选测试手段（2026-11-05，待桌面验收）

- **状态**：已完成·桌面验收通过（瑞幸 C 档 `9853fa28` 场实证）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：v1 计划与 CV-431 把「交付前必须发负例 / 未执行不得结案」写成了流程纪律，属于把**测试手段**误装成**交付纪律**（0.1 批 A8 漏发负例 +245.7min 的教训被错误归因为「纪律没落实」，真问题是该纪律本身不该存在）。执行计划 §6 点名 10 处污染点一次纠偏：`code-driven-explainer/SKILL.md` 工作流第 5 步改「**交付前复述未决项**（体检告警逐条状态 / 未核源事实 / 能力边界）」；`verification.md §3` 改名「负例：验收阶段的可选测试手段」（不强制、不影响结案、附 22:57 纠偏注记）；`explainer-patterns.md` 纪律索引去负例项 + 自检清单改「验收批次若安排了负例测试（**可选**，不跑不算缺陷）」；`STATUS.md` §4.1 CV-431 标题与文件头描述同步改正；六体裁批量验收材料 §〇.5、问题修复计划 P5、问题清单 P-10/P-15、0.1 验收分析报告、英文重制分析、改动生效性评估 R5 全部加「已作废」注记（历史结论保留不改）；cv-details CV-431 与 changelog 加注。负例仍保留的唯一形态：C-4 验收批次可选补刀一次（D4 拍板）。
- **涉及文件**：`skills/code-driven-explainer/SKILL.md`、`skills/code-driven-explainer/references/{verification,explainer-patterns}.md`、`docs/STATUS.md`、`docs/cv-details.md`、`docs/changelog.md`、`docs/plans/2026-11-04-六体裁批量验收材料.md`、`docs/2026-11-04-科普线问题修复计划.md`、`docs/2026-11-04-科普线问题清单与优先级.md`、`docs/2026-11-04-科普0.1验收分析报告.md`、`docs/2026-11-04-英文重制与A8补跑分析.md`、`docs/2026-11-04-科普线改动生效性评估.md`。
- **验证**：全仓 grep「未执行不得结案 / 负例必发 / 交付前必须发负例」活跃面 = 0（残留全在历史台账且带注记）；skill 门禁 148·148 全绿（含 `skill-guardrail` / `skill-tool-refs` / `skill-discipline`）；SKILL.md 11,691 B ≤ 12 KB 闸。
- **验收补记（2026-11-09，`9853fa28` 瑞幸 C 档）**：全片零负例、`turn/end: completed` 正常结案；交付卡逐条复述 4 条未决项（探针额度用尽 / CTA 段未复核 / 13 条体检告警 / 2 条 pending 事实），`pitfalls.md` 与 `verification.md` 被读取并按「额度用尽即收口，不再逐帧试错」执行 ⇒ 纠偏后的「负例可选 + 交付前复述未决项」流程在真实素材完整链上跑通。

#### CV-437 · B-1 读图线整理：LLM 主读 / VLM 保底全仓对齐（2026-11-05，待桌面验收）

- **状态**：已完成·桌面验收通过（瑞幸 C 档 `9853fa28` 场实证）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：CV-435 只反转了禁令方向，B-1 把三层取证层级（① `read_image` 首选本地图 → ② `inspect_image` 精确数值 → ③ 后端 VLM 仅三种情况保底且文字不可当事实）铺满全部活跃面。**D6 便利层**（拍板：改回执、不动上游 harness）：`list_references` 回执逐条给「本地图 `assets/<文件名>`」提示 + 尾部一行读图路径说明，模型不再需要 `list_references` + `bash ls` 两步拼 `read_image` 路径（揽月湾实测多跑一趟的根因）；`video2vl` 描述补「本工具是保底通道：① 只有远端句柄 ② `read_image` 能力声明失效 ③ 需要第二意见，降级必须在交付明写『未做画面自检』」；`image_matting` 数值自检措辞改「判『抠干净没有』先看数值；需要目视再 `read_image` 本地产物」；`toolchain.md` §8 补「`@ref[id]` 找本地图的固定路径」三步法。历史台账只加「已作废」注记：cv-details CV-350（读图方案作废）、CV-068（前提过时）、伊甸园复盘、会话错误分布分析、backlog/archive。`skill-tool-refs` 门禁新增**组 8 豁免**：`read_image` 是 DSH 运行时原生工具不经本包注册，skill 层点名合法。
- **涉及文件**：`src/host-tools.ts`（renderReferenceList + video2vl）、`src/host-tools-artifact.ts`、`skills/canvas-studio-creation/references/toolchain.md`、`tests/skill-tool-refs.test.mjs`、`docs/伊甸园会话复盘-20261029.md`、`docs/会话错误分布分析-2026-10-29.md`、`docs/cv-details.md`、`docs/canvas-ux-backlog.md`、`docs/archive-cv-completed.md`、`docs/canvas-studio-tools.md`、`docs/skill-features-inventory.md`、`docs/skill-quality-system-design-review-2026-10-23.md`、`docs/plans/REQ-036-复刻提效-真机复盘与开发计划-20261102.md`。
- **验证**：旧「无视觉」措辞活跃面 = 0（残留全在历史台账且带注记）；skill 门禁 148·148 全绿；`render-tool-contract` F-16 与 `manifest-contract-doc` 断言保留通过（337·337）；双 tsc + build + verify:loader 绿。
- **验收补记（2026-11-09，`9853fa28`）**：**D6 便利层真机生效** —— `list_references` 回执 5 张图逐条带「本地图 `assets/<uuid>.png`」并明示「不必再 bash ls 探测」；模型随后 34 次 `read_image` 全部直接给 `assets/` 路径，全会话未为找图跑过一次 `bash ls`。md 任务书也落在「画布文本节点（2）」分区，四分区托盘读回可用。边界：`video2vl` 保底口径 / `image_matting` 措辞本场未触发。

#### CV-438 · B-2 #11 运动口径统一：trackMotionFeatures 单源（2026-11-05，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 波1，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：同一份 manifest 四处口径打架（B4 复盘：`trackIsAnimated` 布尔、`collectAnimationWindows` 字段清单、ML-10 帧区间并集、slideshow-risk 6 维评分，各自读字段，加动效能力时四处必漂移 —— P-18 的 13 条 lint 恒报正是 `reveal.out` 漏出白名单）。按已拍板**修正版**抽 `src/remotion/motion-features.ts`：`trackMotionFeatures(track)` 一次返回 `animated`（布尔）/ `windowKinds`（含 animate/exit/orbit/**reveal**/reveal.out/draw/anim/kenburns 等全量动效字段清单）/ `motionIntervalsFor`（帧区间）；四处全部改从它派生 —— `timing-segments.trackIsAnimated` 退化为 `features.animated`、`manifest.collectAnimationWindows` 的 kinds 取 `windowKinds`、`motion-lint` 的区间与种类同源、`slideshow-risk` 的「全程静态」改与渲染报告同一份判断（图文卡片型文案区分「静态占比偏高」与「全程静态」，不再自相矛盾）。顺带把 `reveal.out` 补进 ML-02 白名单（CV-428 漏项收尾）。
- **涉及文件**：`src/remotion/motion-features.ts`（新）、`src/remotion/manifest.ts`、`src/remotion/motion-lint.ts`、`src/remotion/slideshow-risk.ts`、`src/timing-segments.ts`、`tests/remotion-motion-features.test.mjs`（新，3 条：四处一致性 / CV-428 漏项补齐 / 漂移靶对拍）。
- **验证**：定向 `remotion-motion-features` 3/3 + motion 相邻 67 + remotion/manifest 全组 337·337 全绿；双 tsc --noEmit / build / verify:loader 绿；漂移靶反向变异（ML10_INTERVAL_KINDS 加未登记 kind ⇒ 红）实证。全量 smoke 按 P1 合并验证链在用户侧 smoke 时点执行。

#### CV-439 · B-3 体检回执消费端：计数 + 前 5 条原文 + 落盘路径（2026-11-05，待桌面验收）

- **状态**：已完成·桌面验收通过（瑞幸 C 档 `9853fa28` 场实证）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：B-3 纠偏后只剩体检消费端这一半（负例硬闸整条撤销，D2 选项 A）。会话 15 实测：F-14 折叠后 13 条 `report.lint[]` 躺在结构化字段里，agent 一次没读 —— 折叠治住了上下文膨胀，也把「看到具体问题」折没了。修法三件：① 新 `src/lint-report.ts`（65 行）：`writeLintReport` 把完整清单（编号 / 定位 / 文案 / 建议）落盘项目 `build/lint-<jobId>.md`（失败返回 null **不阻断渲染**）；`lintReceiptLines` 纯函数出「体检 N 条 + 前 5 条原文 + 落盘路径」段（落盘失败明示出口，不冒造路径）。② `render_composition` 回执：`report.lint` 条目补 `message`、新增 `report.lintPath`；渲染报告统计行加 `体检=N 条`；正文与 spot 两条渲染路径都接 `lintReceiptLines`；折叠行改指「见下方渲染报告」。③ 交付复述侧由 CV-436 的「交付前复述未决项（体检告警逐条状态）」覆盖，skill 零改动。
- **涉及文件**：`src/lint-report.ts`（新）、`src/host-tools.ts`（schema / 类型 / executor / 双渲染点 / 折叠行）、`tests/render-tool-contract.test.mjs`（+6：前 5 条与路径 / 落盘失败出口 / 空不出行 / 落盘 E2E / schema 声明 / F-14 文案更新）、`tests/file-size-guard.test.mjs`（棘轮三处补登：host-tools 4720→4752、client/index 3008→3010、studioClient 2745→2747，其中两处是 CV-435/B-1 漏登的补账）。
- **验证**：render-tool-contract **21·21 全绿**；棘轮 3/3 绿；反向变异实证（lib 删 lintPath 渲染 ⇒ 「落盘路径必须可见」红，还原 ⇒ 绿）；双 tsc + build + verify:loader 绿。全量 smoke 待用户侧基线（P2）。
- **验收补记（2026-11-09，`9853fa28`）**：5 次全片渲染回执均带「[编排体检] 命中 N 条：ML-02×… / ML-00（前 5 条原文与完整清单落盘路径见下方渲染报告；文案已折叠）」+ ⚠️ 逐条展开段；终版 13 条，交付卡逐条复述「ML-02×12 = 字幕轨天然硬切属设计意图；ML-00 = 段边界变更说明」。计数 / 前 5 条原文 / 落盘路径 / 交付复述四件齐。边界：模型未实际打开 `build/lint-*.md`，只消费了回执与展开段。

#### CV-440 · B-4 数据溯源契约：dataSource/baseline + pending 事实桥（2026-11-05，待桌面验收）

- **状态**：已完成·桌面验收通过（瑞幸 C 档 `9853fa28` 场实证）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：P-01/P-17（RUN-2 折线混基准）的契约层收口：折线前 8 点用 1951–1980 口径、后 3 点换 1850–1900，画面把 30 年升温画成 1.10 ℃（同口径真值约 0.83 ℃）；且 storyboard 里该事实自己写着 status:'pending'，与成片 manifest 之间无任何桥。四件：① **chart 契约**：ChartTrack 新增 dataSource（数据集 + 可复核入口）与 baseline（口径 / 基线说明），内联数值缺失 ⇒ 观察期 warning；source:'timeline'（片内真值）豁免。② **dataCard 收窄口径**（P-01 复核实测修正）：新 src/data-provenance.ts 的 looksLikeNumericFact —— 温标 / 百分比 / 量级等**可溯源数字**才触发（BPM / 时长 / 计数 / 日期等元数据豁免，防宽口径诱导编造出处糊弄闸）；dataSource:'observed'|'inline' = 诚实出口；一张卡只点名一次。③ **storyboard pending 桥**：readPendingFactWarning 读项目 01_facts.facts（原始读不走过载逻辑，坏 JSON / 缺文件容错 = 空串不挡渲染），渲染回执 warnings 点名「N 条 pending 事实 + 前 2 条 claim + 升级路径」（探针 / spot 不出）；pending 事实不得进成片（P-17）。④ **文档三处**：manifest-contract.md chart 表 + dataCard 节 + verification.md 取证方式表；gen-manifest-fields.mjs 重跑（生成物 +3 行）。**P5 拍板：全部观察期 warning，本轮不升 error**。
- **涉及文件**：src/data-provenance.ts（新）、src/remotion/manifest.ts（两轨类型 + KNOWN_TRACK_KEYS + textCard 接线）、src/remotion/manifest-track-validate.ts（chart 观察期 + validateDataCardProvenance）、src/host-tools.ts（pending 桥接线，棘轮 4752→4758）、tests/manifest-data-provenance.test.mjs（新，14 条构造样本）、skills/code-driven-explainer/references/{manifest-contract.md,manifest-fields.generated.md,verification.md}。
- **验证**：provenance 14·14 全绿（构造样本，不依赖具体项目）；fields-drift / manifest-contract-doc / render-tool-contract / motion-features / 门禁组 83·83；反向变异实证（短路 validateDataCardProvenance ⇒ 3 红，还原 ⇒ 绿）；双 tsc + build + verify:loader 绿。全量 smoke 待用户侧基线（P2）。观察期结论回填点：下一轮真机会话若 warning 噪声过高，收窄口径或提前升 error 交用户拍板。
- **验收补记（2026-11-09，`9853fa28`）**：**pending 事实桥真机生效** —— 渲染回执「数据溯源：事实表有 2 条 pending（未核源）事实：…前 2 条 claim… pending 事实不得进成片（P-17）」；模型把「附件内嵌英文文案 + IIAC 奖项徽章」「门店 JEWEL / 营业时间 / 地址」标 `status:"pending"`，用 `sourceRect` 裁掉英文残字、深蓝色块盖住信息卡，文案一律不引用，交付卡复述为未决项。观察期 warning 口径（不升 error）噪声可接受。边界：本片无 chart / dataCard，`dataSource`/`baseline` 两半未触发。

#### CV-441 · B-5 机制补完：P-02 / P-03 / P-05 / P-16（2026-11-05，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 拍口径，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：四条机制层收口。① **P-02 字段表漂移**：gaugeMax / palette / sourceRect / hasAlpha 四个被实现真实读取的字段补登记进 KNOWN_TRACK_KEYS（此前每次使用都被告警「它不会生效」= app 对 agent 谎报）；并加**字段表漂移检查**（`manifest-fields-drift.test.mjs` 新增扫描：剥字符串与注释后收集 src/ 全部 `track.X` 读取，凡不在 KNOWN_BASE ∪ KNOWN_TRACK_KEYS 联合集即红）——「加字段漏登记」从机制上不可能再悄悄发生；KNOWN 两表 export 供扫描。② **P-03 未知键文案**：删掉对所有未知字段一刀切的「已忽略 / 它不会生效」（契约外 ≠ 不生效，替引擎撒谎）；改「本版本不保证生效；字段全表见 manifest-fields.generated.md」+ **编辑距离 ≤2 的定向提示**（levenshteinWithin 剪枝实现，`gaugeMaxx` ⇒ 「你是不是想写 "gaugeMax"？」）；自造词不猜。③ **P-05 ML-04 浮点边界**：`movementMagnitude` 的 delta 按 1e-9 取整再比（实测 |1.0−0.9|×10 = 0.9999999999999998 < 1，恰好达到可见门槛的 opacity 0.9↔1.0 往复被误判"看不见"照报 ML-04）；三条边界表测（0.9↔1.0 豁免 / 0.8↔1.0 豁免 / 0.994↔1.006 微幅假呼吸照报）。④ **P-16 reveal 缺省方向误报**：sameSide 判定只在**作者显式写了 direction** 时进行——引擎补的 'right' 缺省不是作者意图，拿它判定会对从未写过 direction 的右侧卡报「请改用 reveal.out」，按建议改反而真改了渲染。**P-04 / P-06 已由 CV-438（ML-10 分子补 kenburns/reveal.out）与 CV-439（ML-00 折叠改计数+前 N+落盘）覆盖，不重复立项。**
- **涉及文件**：src/remotion/manifest.ts（KNOWN 表补登 + export + levenshteinWithin/nearestKnownKey + warnUnknownKeys 文案）、src/remotion/reveal.ts（direction 显式判定）、src/remotion/motion-lint.ts（delta 取整）、tests/{manifest-fields-drift,manifest-chart,remotion-motion-lint,remotion-callout-reveal}.test.mjs。
- **验证**：反向变异实证两条 —— ① 漂移扫描：lib 删 hasAlpha 登记 ⇒ 「实现读取了未登记字段：hasAlpha」红，还原 ⇒ 绿；② P-05：lib 去掉 1e-9 取整 ⇒ 0.9↔1.0 边界用例红，还原 ⇒ 绿。段 A 收官统一测试：**全量 294 文件 2756·2756 全绿**（分 6 批跑通；唯一两红 = chart-line-countup 夹具未带 B-4 溯源字段，补「构造样本 / observed」归零）+ verify:loader + 双 tsc 绿。全量 test:smoke 按计划仍由用户终端跑（P2 基线）。

#### CV-442 · B-6 六体裁推广工程准备：六壳工程纪律节 + 通用护栏（2026-11-05，品牌宣传 v1 验收通过）

- **状态**：已完成·桌面验收通过（品牌宣传 v1 场：工程纪律节三要点实证）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：段 A 收官批（P4 收窄口径：6 编排壳 + 各自 executor + 通用护栏，打勾靠 §5.2 真机循环）。① **六壳统一「工程纪律」节**（explainer / brand / product / data-viz / social-ad / drama 六个 format director，各 +572B 同文）：三层取证层级（read_image 首选看图本身 / inspect_image 精确数值 / image2vl·video2vl 仅三种情况保底且不可当事实 + toolchain §7 指针）、交付前复述未决项（体检 N 条段 + lint 落盘清单）、数据判据（dataSource/baseline/observed/inline/pending 禁入）。② **五 executor 补取证层级**（drama-episode-executor / brand-promo-video-generator / minimalist-product-ad-generator / mv-production / viral-remake，各 +232B）：read_image 首选 + 禁 manifest 自证。此前六壳与五 executor **零 read_image 覆盖**（grep 实证）——读图能力恢复后只有科普 executor 接上了，B-6 把工程能力铺满六体裁入口。③ **通用护栏**：新 `tests/skill-genre-guardrail.test.mjs` 4 条（六壳三标记 + toolchain 指针 / 五 executor 两标记 / data-viz 数据判据 / 12KB 体积闸）——在场性守卫不锁全文措辞，新体裁壳落地时这条闸会要求接上工程纪律。
- **涉及文件**：skills/{6 壳 + 5 executor}/SKILL.md、tests/skill-genre-guardrail.test.mjs（新）。
- **验证**：段 A 收官统一测试 **2756·2756 全绿**（含 skill-genre-guardrail 4 条）；**能力矩阵「工程改动」半边就此就绪**（§5.3 六格的「读图取证 / 体检回执 / 动效口径 / 数据契约 / 负例纠偏 / 通用护栏」行）；「打勾」另一半 = §5.2 协作循环（用户真机跑 + 判定报告），段 A 不自判。
- **验收补记（2026-11-09，`66dae44d` 品牌宣传第一版）**：六壳工程纪律节三要点在真机全部落地 —— 三层取证层级（`read_image` 看图为主、`inspect_image` 只定位数值、`image2vl` 未当事实）、交付前复述未决项（体检 N 条 + lint 落盘清单）、数据判据未用 `pending`/`inline` 冒充事实。段 A「工程改动半边」由此拿到 §5.2 协作循环的真机证据。**保留**：打勾仍按 §5.2 需用户判定报告，本条只证明工程纪律在真机被遵守。

#### CV-443 · 读图线补漏收尾：B-1 漏项清账 + 分册/散点取证层级对齐（2026-11-05，待桌面验收）
> **2026-11-10 批量桌面验收（记账式清账）**：用户按清账台账 §19 口径整批确认通过（批 拍口径，依据锚点见台账 §19.1/§19.2）。

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：CV-435/437/442 之后全仓读图口径静态审计发现的漏网一次清账。① **B-1 计划内漏项**（执行计划 :138 点名未落实）：image_crop「你看不见图」旧假设清零——运行时工具描述 `src/host-tools-artifact.ts`、toolchain image_crop 行、`docs/canvas-studio-tools.md` C2 行、`tests/image-crop.test.mjs` 头注释，统一改「读图给语义（`read_image` 看产物图），『裁对了没有』以可复算数字为准」；数值自检纪律按 CV-435 拍板保留，只改理由措辞。STATUS §4.1 CV-068 行补「前提已过时」注记、水位「已编到 CV-435」改 CV-443。② **effect-test-runner**（全仓唯一仍以 image2vl 为主判据的 skill）：description + 第 6 步改「关键帧先逐张 `read_image` 看图，一致性判定以看图为准；image2vl 特征词交集保留作自动化趋势指标」+ fixtures 三处（通用 prompt 节头 / T3 预期 3 / T10 预期 3）。③ **hub 分册对齐**：look.md 来源③与 §2.2 重排「首选自己看图 / `image2vl` 保底」（image2vl 诱导 prompt 逐字节保留，style-tokens 防漂移测试不动）、§7 两降级行先试 `read_image`；consistency.md 附件行；prompt-writing.md 与 krea2-edit-writing 的「不做修复后再验」补 `read_image` 单次出口、禁复读循环不变；remake-mapping「不要试图看网格图」改「切点以实测切点为准，看图给语义」。④ **四散点 executor 补 §7 指针**：paper-collage（checklist 节头）/ co-op-game-intro（失败修复节）/ music-video-subtitle（排印纠错节）/ oriental-mythic（新增「出图后复核」段）。⑤ **canvas-studio-tools.md**：A12 `video2vl` 补保底三条件；端到端配方第 5 步 `read_image` 优先。⑥ **gateway.ts** 覆盖表注释补「换默认网关模型前确认 input 声明（必要时扩表）」操作规程——堵住唯一静默失效路径（换模型后 `read_image` 被严格闸拒收、会话静默降级）。
- **涉及文件**：`src/host-tools-artifact.ts`、`src/gateway.ts`、`tests/image-crop.test.mjs`、`skills/canvas-studio-creation/references/{toolchain,look,consistency,prompt-writing}.md`、`skills/krea2-edit-writing/SKILL.md`、`skills/viral-remake/references/remake-mapping.md`、`skills/effect-test-runner/{SKILL.md,references/fixtures.md}`、`skills/paper-collage-explainer-generator/references/checklist.md`、`skills/co-op-game-intro-generator/SKILL.md`、`skills/music-video-subtitle-generator/SKILL.md`、`skills/oriental-mythic-visual-director/SKILL.md`、`docs/canvas-studio-tools.md`、`docs/STATUS.md`、`docs/cv-details.md`、`docs/changelog.md`。
- **验证**：canvas-studio `check` 全绿（双 tsc + 字段表漂移检查 + build + verify:loader + smoke **2759·2759 0 红**，lib 产物随 build 同步）；skill 门禁（guardrail 反向护栏 / genre 含 12KB 体积闸 / tool-refs 幽灵与豁免不腐烂 / CV-404 反向对账）全绿；历史台账与 archive 不动（既有注记已覆盖）。

#### CV-444 · UI 审查清单 14 条加固批：确认闸门 / 焦点陷阱 / 层级令牌（2026-11-05，待桌面验收）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：来源是 `docs/2026-11-05-UI审查清单.md`（同日归档，`819ec6f0f4`），动手前重读码更正三处低估：`window.confirm` 实测 **6 处真实调用**（第 7 处是 `rich-text.tsx:33` 注释）、`aria-modal` 实测 **13 个文件**（原表 5）、`role="menu"` 实测 2 处。用户拍板「14 条全部落码后统一验证一次，期间只保证语法正确」，故不分批跑 build。① **UI-01 统一确认闸门**：借鉴 `render-preview.ts` 的模块级状态机 + Promise resolver，新 `src/client/confirm.ts`（`subscribeConfirm` / `getConfirmSnapshot` / `askConfirm` / `resolveConfirm`）+ `ConfirmDialog.tsx` 追加 `ConfirmHost`（`useSyncExternalStore` 顶层订阅），在 `StudioFrame` 末尾挂唯一出口。六个调用点（StudioFrame 删节点 / ProjectRowMenu 删项目 / ProjectList 删分组 / SkillMarket 移回收站 / CanvasTimeline 音频预检 / HistoryDrawer 删被引用产物）全部改 `await askConfirm(...)`；`listeners.size === 0` 时返回 false，**绝不静默放行破坏性操作**；新确认到来时把上一问按 false 结算，取消是缺省。② **UI-10 全局焦点陷阱**：新 `src/client/modal-focus.ts`，`MutationObserver` 监听 body（attributes + childList），每次取 DOM 中最后一个 `[aria-modal="true"]` 为最上层，Tab 循环 + 焦点归还，`StudioFrame` 挂一次覆盖 13 个文件，不再逐弹窗挂 hook（原清单 5 处逐挂方案作废）。③ **UI-06/08/09 层级与 toast**：`styles.ts :root` 新增六档令牌（`--cs-z-node:10` / `canvas-float:50` / `modal:70` / `storyboard:90` / `fullpage:200` / `toast:210`），`.csToasts` 接 `--cs-z-toast` 压过 `SC.full.zIndex:200`；`.csToast` 补 `word-break` / `overflow-wrap` / `max-width`；`StudioFrame` 的 toast 队列加去重、上限 4、卸载清 timer（`toastTimers` Map）。④ **UI-02/03/04/05/07/11/13 输入与状态**：新 `DraftField.tsx`（内部 draft + 外部值同步 + 失焦/回车提交）替换 `SettingsModal` 三处与 `FirstRunSettings` 一处的即键即存；`SettingsModal` 三处数字输入按 1–15 / 1–8 / 5–600 钳制、反馈计时器集中 `FEEDBACK_TIMERS` 清理 + 「已复制」复原；两处遮罩（`SettingsModal` / `SkillImportWizard`）改 `onMouseDown` + `target === currentTarget`，导入向导 busy 时禁关并禁用「关闭」，「上一步」与 `readFiles` 补 `setOverwrite(false)`；`RenderPreviewOverlay` 补 Esc 与 backdrop 取消；`FirstRunSettings` 加载中分支补「稍后再说」出口。⑤ **UI-12 唯一实现点**：`src/skill-upload-contract.ts` 导出 `IMPORT_FILE_COUNT_LIMIT = 50`，`skill-import-validate.ts` 的 `IMPORT_LIMITS.fileCount` 与 `SkillImportWizard` 清单预览共用，超限清单给提示并禁用「开始导入」。⑥ **UI-14**：`ProjectRowMenu` / `NodeInputCard` 的 `role="menu"` 降级 `role="group"`（无方向键导航，名实相符），StudioFrame 三处菜单未声明 role 故不动。
- **涉及文件**：`src/client/{confirm.ts,ConfirmDialog.tsx,DraftField.tsx,modal-focus.ts,StudioFrame.tsx,SettingsModal.tsx,FirstRunSettings.tsx,SkillImportWizard.tsx,SkillMarket.tsx,ProjectList.tsx,ProjectRowMenu.tsx,RenderPreviewOverlay.tsx,rich-text.tsx,styles.ts}`、`src/client/canvas/{CanvasTimeline.tsx,HistoryDrawer.tsx,NodeInputCard.tsx}`、`src/{skill-upload-contract.ts,skill-import-validate.ts}`、`tests/ui-hardening.test.mjs`（新）、`docs/2026-11-05-UI审查清单.md`。
- **验证**：**统一验证一次**（用户拍板）——`CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD=100000 corepack yarn build` **EXIT=0**（双 tsc：`tsc -p tsconfig.json` + `tsc -p tsconfig.client.json --emitDeclarationOnly`；首轮暴露 5 个类型错：`modal-focus.ts` 的 TS2322/TS18048 ×3 与 `DraftField.tsx` 的 TS2375 `exactOptionalPropertyTypes`，已修）；`corepack yarn verify:loader` 输出 `registered one client module and factory executes clean`；新 `tests/ui-hardening.test.mjs` **7/7 绿**（`tsconfig.json` 排除 `src/client/**`，故与 `skill-guardrail.test.mjs` 同套路走源码结构断言）；反向变异删 `<ConfirmHost />` ⇒ `not ok 2` 准确变红、恢复 ⇒ `RESTORE_EXIT 0` 复绿。**未跑完**：全量 `corepack yarn test:smoke` 在 agent 环境日志 0 字节挂住（多次复现的已知环境问题，已 TaskStop，不空等），留用户终端执行；真机 GUI 验收排在第一份科普会话之后，不占 GUI。本批与六体裁主线解耦，判定报告第 2 段须标为本轮无关改动。

#### CV-445 · rea-video 能力吸收批 S1–S4：自适应切点 / 确定性取证 / 生成单元规划 / 对比片（2026-11-05，待桌面验收）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：rea-video（Python 栈，正本 `~/Desktop/job/learn/rea-video`）整包不引入（只拆不产 + 栈不符），按 S0 门槛实测（`docs/plans/2026-11-05-rea-video能力对照表.md` §8：三条门槛全过）吸收 A1–A6 六项，本批落 S1–S4 四项。**S1 自适应切点检测**：新 `src/shot-detect.ts`（算法移植 rea-video `shots.py` 思想，不 vendor 代码不引视觉库）——0.6×HSV 直方图 Bhattacharyya（16×4×4 bins）+ 0.4×clip(像素差分×4) 合成分、局部自适应阈值（0.5s 窗口局部中位×2.5+0.06，strong）+ relative 低对比通道、变化面积门限 changed>0.25（治「静态版式上文字弹出误判切」）、黑场白场淡入淡出；`FrameTrackBuilder` 流式增量内存 O(1)；teardown-verify/evidence-grid 切点口径同源切换（`detector?:'legacy'|'adaptive'` 缺省 adaptive，legacy 原样保留）。**关键教训**：首版按 6fps 定档采样，B 站真值片只命中 3/10 且 12.33 误报——降采样放大运动伪切点并抬真切点局部基数；改**原生帧率逐帧采样**（rea-video 同口径，封顶 `SHOT_MAX_SAMPLE_FPS=30` 控高帧率源，容器 fps 探不到退回 6fps 降级）后 9/10·FP0 一次达标；判据公式与 rea-video 逐条一致无需调参。**S2 确定性取证三项**：新 `src/method-evidence.ts`——AIGC 元数据标记（C2PA/生成器签名的 metadata + 头尾字节 ASCII/UTF-16LE/手工字节交换 UTF-16BE 扫描，`NATIVE_SAMPLE_SEC=20` 采样不引视觉库）、帧率指纹（重复帧占比 + 间距周期推转码源 fps，motionRatio<0.1 静止片守卫置 null）、冻结帧（changed<0.004 连续 ≥0.4s）；`collectMethodEvidence` 绝不抛错（取证失败降级为「未测」）；evidence_grid 清单与 manifest 加 `methodEvidence`。**S3 生成单元规划**：新 `src/plan-generation-units.ts`——同场景+硬切相连合并 run（首尾帧 HSV 距离 ≤0.5 判同景，>60 镜降级）、插入画面（code-render/screen-capture/still-motion/static-hold）不打断分组、DP 求最少切分段（代价 1+0.4×超 prefer 8s+0.2×低于 min 4s）、超 `video_composite` 真实规格（图 ≤9/视频 ≤3/音频 ≤3/合计 ≤12/单次 ≤15s）裁剪并警告；**只出计划不代执行**（付费生成先人工确认）；第 47 号工具 `plan_generation_units`。**S4 自动对比片**：新 `src/compare-video.ts`——原片｜复刻 hstack 双信箱 640×360、drawtext 烧标签（随包 CJK 字体缺省，缺失退 ASCII）、音频取复刻片 `1:a?`、时长取较短者 `-t`；产物缺省复刻片同目录 `compare.mp4`；第 48 号工具 `make_compare`；`capabilities/` 能力地图 JSON（minimax-h3/seedance2/qwen3-vl 三模型，刻意 JSON 不引 yaml 依赖）。**守卫清账 8 红**（全量 smoke 首跑暴露）：本次 5——shot-detect 裸抛改 `throwError('CS-DEV-ERR')`、P-02 字段漂移（本批局部变量 `track` 撞 manifest 扫描，改名 `samples` 收紧）、param-guard 12 入参分类补登、CV-404 两个新工具补 viral-remake SKILL §1/§4 引用（§1 加「AI 段生成前先出单元计划」、§4 加「先 make_compare 出并排片」）、REQ-008 展示表两条；CV-444 存量 3——file-size-guard 行数/跨度棘轮补登（StudioFrame 3261→3287 / styles 11067→11082 / 跨度 2844→2867 / 11050→11065，CV-444 提交时 smoke 未跑成）、`--cs-z-toast` 幽灵令牌补进 `brand.ts` NON_COLOR_TOKENS（styles.ts :root 定义不算数）。
- **涉及文件**：`src/{shot-detect,method-evidence,plan-generation-units,compare-video}.ts`（新）、`src/{teardown-verify,evidence-grid,host-tools-remake,param-guard,tool-presentation,brand}.ts`、`capabilities/{README.md,models/{minimax-h3,seedance2,qwen3-vl}.json}`（新）、`tests/{shot-detect,method-evidence,plan-generation-units,compare-video,capabilities-schema}.test.mjs`（新）、`tests/{tool-registry,file-size-guard}.test.mjs`、`skills/viral-remake/SKILL.md`、`scripts/{probe-shot-baseline,probe-shot-debug}.mjs`（新探针）、`docs/{canvas-studio-tools.md,README.md,STATUS.md,cv-details.md,changelog.md}`、`docs/plans/2026-11-05-rea-video能力对照表.md`。
- **验证**：build EXIT=0（clean + tsdown + 双 tsc，agent 沙箱需 `NODE_OPTIONS=--max-old-space-size=6144` 防 OOM kill 137）；`verify:loader` 干净；全量 `test:smoke` **2812·2812 0 红**（同环境 OOM 需放宽堆后经 `run-smoke.mjs` 直跑）；B 站 20s 真值片基准（`node scripts/probe-shot-baseline.mjs <video>`）：**命中 9/10、FP 0**，8.167/14.6 变形不误判，10.40 与 rea-video 同漏（不劣于基线）——对照表 §8.6 留档。

#### CV-446 · 请求体 413 止血：网关图片预算对齐 4 MiB 实测上限（2026-11-05，待桌面验收）

- **状态**：已完成·桌面验收通过（2026-11-09 `4cdaca33` 场真机实证；权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0（会话级不可用：读图后永久卡死、重试必败）
- **详情**：真机会话（成片检查阶段连续 `read_image` 15+ 张）三连败 `413: INVALID_REQUEST {"code":"invalid_argument","message":"request body is too large"}`。**实测探测**（裸 socket 二分，非法 JSON body——未超限返 400 解析错误不进模型，零费用）：DramaServer `/v1/llm` 请求体上限**精确 4194304 B（4 MiB）**，`4194305` 即 413、`~4.004 MiB` 起连接 reset；413 错误体与事故逐字节一致。**根因链**：① spill-policy 调 `imageRequestPricing` 抛「no image token calculator」被 catch 吞掉 ⇒ 带图工具结果**永不截断**（`dsh-2026-11-05.error.log` 14:38 起刷屏）——`llm-pi-ai` 适配器未 override 该能力（只有 `llm-deepseek` 有）；② pi-ai `maxRequestImageBytes` 默认 **20 MiB 仅计 base64 图片字节** vs 网关「整包 4 MiB」错位 ⇒ `IMAGE_OFFLOAD_REQUIRED` 自愈（image-offload 用占位文本替换最老图片并重试）在 413 前永不触发；③ 413 被 `stream.ts:48` 归类 INVALID_REQUEST 终态，而 `compaction-image-offload` 只认 `IMAGE_OFFLOAD_REQUIRED` ⇒ 无任何恢复。**修法（P0，编辑区内）**：`src/gateway.ts` 新增 `GATEWAY_MAX_REQUEST_IMAGE_BYTES = 2*1024*1024`（< 4 MiB 且给文本历史留 ≥2 MiB 头部，注释写死实测依据）→ `GatewayProviderProfile.maxRequestImageBytes` + `gatewayProfile()` 带出（provider 级，`llm-pi-ai/src/config.ts:345` schema 原生支持，不动子模块）+ `gatewayFingerprint` 纳入该常量（改值下一次 reconcile 即命中形状差异热重写网关行——沿 CV-435「profile 每次启动整体覆盖，修复必须落仓库」教训）。**P1（上游子模块轨道，不在本批）**：spill-policy 中性估算兜底 或 `PiAiAdapter` 补 `imageRequestPricing`；**P2**：服务端放大上限 + 413 错误体带 `limit` 字段。分层方案正本：根仓 `docs/2026-11-05-请求体413根因分析与修复方案.md`。同族先例 CV-360（输出上限 400）/ CV-435（profile 字段丢失）。
- **涉及文件**：`src/gateway.ts`（常量 + 接口 + `gatewayProfile` + `gatewayFingerprint`）、`tests/gateway.test.mjs`（回归 1 例 + deepEqual 补字段）
- **验证**：`corepack yarn typecheck && build && verify:loader && test:smoke` 四步全绿，**2841·2841、失败 0、基线 0**。**⚑ 待桌面验收**：新会话连续读 15+ 张图 → 不再 413，日志出现 `image/offload` 事件、最老图片变占位文本、会话继续。
- **真机验收（2026-11-09，`4cdaca33` 固定 low 场）**：38 次 `read_image`（含 24 次读 `.jpg`）、**5 次 `image/offload`**、零 413 ⇒ 主判据与 `c9bc5f7e` 场缺的次判据全齐，整条结项。


#### CV-447 · 画布阶段提速批 A/B + T0/T1：节流 / 诊断 / JPEG 探针 / 结构帧 / 轮次硬闸（2026-11-06，待桌面验收）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：来源为完整会话（1289 行 / 11.16h）二次分析定稿的两份方案——`docs/plans/2026-11-06-画布阶段提速方案.md`（阶段一：画布页节流、渲染预算失真）与 `docs/plans/2026-11-06-阶段二提速与稳定性方案.md`（阶段二：出片自检循环、跨次续渲）。本批落**批 A/B 全部 8 项 + T0 三项 + T1 三项**。① **P0-A 画布页后台节流**：渲染在飞时临时放开宿主窗口 `backgroundThrottling`、单结算（成功/失败/超时/撤单）即恢复——新 `src/render-host/{window.ts,dispatch.ts,wiring.ts}`（`install/uninstallRenderHostWiring` 注册/回收对），`render-job.ts` 两处调用；真机实测节流下 ≈445ms/帧 vs healthy 209.2ms/帧。② **P0-B 回退原因可见**：`RenderJobDiagnostics` 新增 `executorFallbackReason`（为什么没派给隐藏窗口），画布页单带上、render-host 单缺省；`render-job.ts` 回执与 job 快照同步，另加「已渲帧数」估算替代抽象百分比——新 `src/remotion/render-diagnostics.ts`（从 render-job 拆出，撞 1200 行棘轮）。③ **P0-C 超时预算重标定**：`renderTimeoutMs` 单价 200ms→**240ms/帧**（render-host 58ms/帧的 4.1× 余量；旧值对画布页 445ms/帧只剩 -4% 裕度），加档位系数 high 1.15 / standard 1 / draft 0.7，clamp 90s–20min——新 `src/remotion/render-budget.ts`（`timing.ts` 只做转发，同因棘轮）。④ **P1-A 反重复提醒豁免**：`dsh-plugin-desktop/cordis.patch.yml` 的 `repeat-tool-reminder` 加 `exclude: [render_composition]`（`thresholds:[3,5,8]`、`argumentsPreviewChars:500`）——渲染参数大且反复合法，不碰 submodule。⑤ **P1-B 探针改 JPEG**：client `RenderSample` 由 `png` 改 `bytes`，`frameToImage` 走 `convertToBlob({type:'image/jpeg', quality:0.85})`、`renderStill` 用 `blob({format:'jpeg', quality:0.85})`，`uploadStudioRenderSample(jobId, frame, bytes)` content-type 同步，`recordRenderSample` 落盘 `.jpg`；1280×720 单帧 ≈500KB→≈120KB，同 2MiB 图片预算可多回灌约 4 倍张数。像素级精读仍走 `image_crop`（PNG，不动）。⑥ **P1-C 结构帧**：新 `src/remotion/spot-frames.ts` 的 `withStructuralSpotFrames(manifest, requested)`——0 帧 / 末帧先占位、agent 自选随后、各轨起止 ±2 的转场中点补满，`MAX_SPOT_FRAMES = 8` 结构帧优先，治「0 帧空画面」「双地球」类漏检；调用点在 `host-tools.ts` 的 spot 分支。⑦ **P1-D 事实表口径**：`src/data-provenance.ts` 的 `readPendingFactWarning` 改为**先读 `${projectDir}/build/fact-snapshot.json`（落盘真值）、异常回落 storyboard**，消除「模型口头 verified 但没落盘」造成的 pending 假警报；提示文案改为「事实表有 N 条 pending…并重跑 facts-builder 落盘」。⑧ **P1-E 未落码**：render-host 成功单保留窗口按真机日志定夺（当前只回收失败/超时）。**T0（skill 侧零风险）**：A1 `manifest-builder.mjs` 补 `spec.captions[].words` → caption 轨 `words` 原样透传（缺省不写，渲染层按能量谷兜底），配套 `references/manifest-contract.md` 契约说明；A2 修订 `verification.md` 失真数字；A3 写死**裁决序**（用户验收指令 > 分册纪律 > 机器闸）与 probe ≤3 次 / 单次 ≤8 帧 / 降级出口，`references/errors.md` 补分诊表，`references/facts.md` 加「事实状态变更必须落盘」纪律。**T1（Host 硬闸）**：A4 新 `src/render-probe-budget.ts`——`probe:true` 与 `spotFrames` 两条探针路径按项目共用 3 次预算，第 4 次 `throwError('CS-USER-ERR')` 并直接给降级出口（转 `quality:"draft"` 或复用已回传帧）；唯一入口 `wrapStudioToolDefinition`（`tool-error-boundary.ts`）在参数校验后调用，不散落进 host-tools；真全片渲染只标记不清零、成片后批注配额固定 1；其它工具不计数；模块内自行 `import './errors/catalog.js'`（独立 import 必须自注册错误码）。A5 本轮只补流程侧规则（`verification.md` §5：一批 ≤8 张、同帧不复读、offload/compaction 即停）；client 回传裁剪 / 去重未做，JPEG 只降字节，offload 39→≤5 无代码保证，列为待真机观察项。A9 `scripts/analyze-storyboard-latency.mjs` 扩展渲染埋点：每步收集 `{probe, quality, spotFrames, rejected, seconds}`，汇总 `renderSummary`（`probeRulePass: probes<=3`）并新增「## 渲染轮次」打印节。**棘轮连带**：为过 1200 行 / 600 跨度守卫拆出 `render-budget.ts`、`render-diagnostics.ts`、`wiring.ts`，`host-tools.ts` 压回 4958。
- **涉及文件**：`src/render-probe-budget.ts`（新）、`src/remotion/{render-budget,render-diagnostics,spot-frames}.ts`（新）、`src/render-host/{window,dispatch,wiring}.ts`（新）、`src/{tool-error-boundary,data-provenance,host-tools,routes}.ts`、`src/remotion/{render-job,timing,manifest}.ts`、`src/client/{remotion-render.ts,api.ts,render-job-executor.ts}`、`scripts/analyze-storyboard-latency.mjs`、`skills/code-driven-explainer/{assets/manifest-builder.mjs,references/{verification,errors,facts,manifest-contract}.md}`、`dsh-plugin-desktop/cordis.patch.yml`、`tests/{spot-frames,render-probe-budget}.test.mjs`（新）、`tests/{manifest-builder,manifest-data-provenance,remotion-timing-phase2,remotion-render-report}.test.mjs`、`docs/{STATUS.md,cv-details.md,changelog.md}`、`docs/plans/2026-11-06-{画布阶段提速,阶段二提速与稳定性}方案.md`。
- **验证**：`tsc -p tsconfig.json`（emit lib）+ `tsc -p tsconfig.client.json --noEmit` + `tsdown` + `verify:loader` 全绿；`test:smoke` **失败 0 条**（用户终端 Terminal#1012-1013）；新增 `tests/spot-frames.test.mjs`、`tests/render-probe-budget.test.mjs`（3 例：前 3 次放行 / 第 4 次 `CS-USER-ERR` 且文案含 `quality:"draft"` / 非 probe 清零与按项目隔离）；反向变异 `if (false && count > PROBE_LIMIT)` ⇒ 1 红、恢复 ⇒ 3 绿；`analyze-storyboard-latency.mjs` 用构造 fixture 验证新打印节输出。**⚑ 待桌面验收**：① high 档系数 1.15 需真机回填实测；② `executorFallbackReason` 文案复核（画布页单是否说清「为什么慢」）；③ P1-E（成功单保留窗口）按真机日志定夺；④ JPEG q0.85 vs PNG 观感对照（判据类看它、像素精读走 `image_crop`）；⑤ P1-A 生效需重启桌面端。

- **后续修正 ①（2026-11-06 10:4x，未单独取号；状态仍「已修复·待验收」）**：只读复核发现旧 A4 只计 `probe:true`，而事故主路径是 `spotFrames`（`host-tools.ts:3811,3826-3833`），且旧「非 probe 即清零」让一次 spot 洗掉额度。现改为两条路径同预算、真全片不清零、成片后仅 1 次批注；补 `wrapStudioToolDefinition` 接线行为断言，反向变异（移除接线）⇒ 探针转红、恢复复绿。
- **后续修正 ②**：A2 / A3 收口 —— `verification.md` 正文失真数字改实测、补成片后 1 次批注与「未决项清单 → `turn/end`」强制收口、补看图批次裁剪纪律（A5 流程侧）；`errors.md` 删同参重试禁令、补预算 / 节流分诊；`host-tools.ts:3614` 执行者描述改「优先隐藏窗口、未就绪回退画布页」。
- **后续修正 ③**：A9 补齐 —— `analyze-storyboard-latency.mjs` 新增 msPerFrame P95、档位墙钟 P95、offload / compaction / AUTH 次数、单步上下文 P95；`probeRulePass` 改为重放硬闸状态机（出片前 ≤3 / 成片后 ≤1）。`render-job.ts:961` 注释的 `CV-448` 更正为 `CV-447`，水位不变。
- **后续修正 ④ · 验证**：`clean` → `tsdown` → 双 `tsc` → `verify:loader` 全绿；纯函数 / 接线探针自检通过、反向变异实证、埋点脚本 `node --check` + fixture 跑通。**全量 `test:smoke` / `verify-previews` 待用户终端执行**；阶段二方案 §6 九项真机指标与阶段一 6 步 UI 验收未跑 ⇒ 本条维持「已修复·待验收」，`changelog.md` 摘要行留到验收后补。两份方案文档已回填 §10 实施记录。
- **后续修正 ⑤ · 用户验收结果（2026-11-06 10:58）**：`test:smoke` **失败 0 条**；`verify-previews` 38 组 **20 通过 / 18 失败**，`--no-gen` 与完整重生成复跑结果一致 ⇒ 排除产物过期。失败集中在预览台 DOM 夹具与当前产品 CSS 的类名漂移（`create-modal` 夹具 `.csCreateHead` 在 `src/client/styles.ts` 已 0 处，读数多为浏览器默认值）、`visual-direction` 时间轴容器宽度 0 导致比例 `NaN`、`library` 两组空判决；本批未碰 `src/client/**` / `scripts/preview-*.mjs` / `src/brand.ts`，与该存量红无关。18 组红另立 P2 清账，不阻塞本批（T3 判据 = smoke 0 失败 + 接线反向变异实证），详见阶段二方案 §10.6。
- **验收补记（2026-11-09，`4cdaca33` 固定 low 场）**：**P1-B JPEG 探针达标** —— 24 次 `.jpg` 的 `read_image` 全部成功，`c9bc5f7e` 场「两张 not found」反证未复现。**整条仍挂**：high 档系数回填 / `executorFallbackReason` 复核 / P1-E 窗口复用去留 / JPEG vs PNG 观感对照，四项本场零证据。


#### CV-448 · 语音识别 asr2txt：文本 + 词级转写 JSON 落盘（2026-11-06，待桌面验收）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **详情**：后端 0.9.0 新增 `POST /api/v1/generate/asr2txt`（fast-Whisper-large-v3-turbo-ct2，同步阻塞，返回 `txt` / `txt_word` / `txt_segment` 三个行式字符串字段），本批把它作为第 **50** 个工具（49 真实 + 1 占位）接入 canvas-studio，只动工具侧（用户拍板：本轮不接 api-playground 测试台）。**入参单参数 `filename`**（媒体句柄或 `@ref[显示名]`）——按扩展名路由 `video` / `audio`（同传优先 `audio`），故 `resolveRefValue` **刻意不传 `expectKind`**（单 kind 过滤会拦掉一半合法输入），字段路由在 `transcribeAudio` 一处收口；超时复用 `DRAMA_TIMEOUT_MS.image`（720s，ASR 耗时随片长线性增长，文本档 360s 长片必被掐断），走 `callDramaRaw` 不进 `withGenerateSlot`，不新增 CS-* 错误码（沿 `analyzeImage`/`analyzeVideo` 同型自愈：产物名 0.1s 前置 500 → 反查重传换名重试一次）。**输出形态 = 文本回执 + 落盘词级转写 JSON**：新纯函数层 `src/asr-transcript.ts` 把 `txt_word` / `txt_segment` 行串解析成 `evidence-grid.parseTranscript` 可直食的 `{segments:[{start,end,text,words:[{t,start,end}]}]}`，写到 `dshHomePath('canvas-studio')/transcripts/asr-*.json`（回执给绝对路径，原样填 `evidence_grid.transcriptPath` 即可每格叠台词词标签；产物属于「拆解证据」不绑项目，与 teardown-store 同哲学）。**归组策略互斥**：后端给了 `txt_segment` 才按「重叠最大」归词（段边界与词起点相等 / 段间偶发重叠免疫，顺序扫会把边界词判错段）；缺失时从词序列按标点 + >1s 静音间隙自造句段 —— 这些段**已按构造分好组，不二次归组**（无条件再跑 `assignWords` 会把每个词推两遍，实测 [6,2,2] 而非 [3,1,1]，本轮修掉的真 bug，单测钉死）；归不到词的句段丢弃并计数（留着必被 `parseTranscript` 拒收）；`txt_word` 完全缺失则 `doc = null` 只回文本、回执明说未落盘。**能力边界写进工具描述**（用户要求）：99 语种、中文准确度一般、**不支持方言**（方言素材如实转告）、人名地名数字易错、无标点或标点不准，转写是辅助参考须人工校对；`duration` 是**服务端耗时**非媒体时长；带 `DRAMA_SERIAL_HINT` 逐个调用（进 skill 串行清单）。展示面：`tool-presentation.ts` B 档「语音转写」。**同批清三处存量漂移账**（AGENTS「漂移高发区就地修正」）：canvas-studio-tools.md 分节计数 A 14→16 / C 12→13（移出 REQ-022 退役三件）/ C2 11→16（补 `analyze_beats` / `snap_cuts_to_beats` 两处漏账）+ 新增 §A14 详情节；api.md 工具清单节 25→50 对齐注册面实测（脚本核对零缺零多零重）+ 新增 C2 节 + 端点映射表 + 「语音识别」契约节 + TOC；README 48→50；STATUS §3.4 停在 43 的指针式清单改 50。
- **涉及文件**：`src/asr-transcript.ts`（新）、`src/{config,generate,host-tools,tool-presentation}.ts`、`tests/asr-transcript.test.mjs`（新）、`tests/{tool-registry,skill-guardrail,approval-gate,file-size-guard}.test.mjs`、`skills/canvas-studio-creation/references/toolchain.md`、`docs/{canvas-studio-tools.md,api.md,README.md,STATUS.md,cv-details.md}`。
- **验证**：重建（tsdown + 双 tsc）EXIT=0；定向测试 asr-transcript（7 条：行解析 / 边界词归下段 / 跨模块同源吃进 parseTranscript / 无词句段丢弃 / 自造句段 / txt_word 缺失 doc=null / 落盘 E2E 文件名不撞）+ registry（50 与名单）+ skill 门禁 + status-shape 双层同步；完整链 `typecheck && build && verify:loader && test:smoke`（失败集合 ⊆ `baseline-red.json`，当前 `failing: []`）。**⚑ 待桌面验收**：真机传口播素材跑 `asr2txt` → 回执出三样 + 转写 JSON 路径填进 `evidence_grid.transcriptPath` 出词标签；方言素材如实转告边界。

#### CV-449 · §18 渲染超时判活 + caption 音轨构成（a4fd9e5c47 前半，A2 验收通过）

- **状态**：已完成·桌面验收通过（A2 场：渲染零误杀 + 「音轨 BGM + 旁白」回执正确）
- **详情**：§18 批（a4fd9e5c47）前半——渲染总超时改判活（`onDeadline` 递归按剩余工作比例续期，`render-budget.ts` 纯函数）与 `timelineFromManifestAudio` caption 轨分支（纯代码片派生「无声」误报的修复）。真机判据：A2 场渲染 11 次零误杀、msPerFrame 17.5。

#### CV-450 · §18 词级对齐三级来源 + box 内裁切（a4fd9e547 后半，代码注释引用号；R-01 坐标错位由 CV-451 同批修复）

- **状态**：已完成·桌面验收通过（A2 场：卡拉OK逐字高亮三帧实证、末点不裁）
- **详情**：§18 批（a4fd9e5c47）后半——词级对齐三级来源（显式 words > `audioFrames` 真值等分 > 能量包络）与 box 内裁切（chart 类目标签 88% 带 + dataCard 双维缩放）。**遗留 R-01**（等分原点产绝对帧 vs 轨内相对帧消费 ⇒ startFrame>0 全灰）由后续批修复（`trackWordWindows` 钉死轨内相对帧口径）；本节的 `audioFrames` 字段与 A2 内容表指引（manifest-builder.md）使模型真机主动填写（A2 场 8 句全填）。

#### CV-451 · analyzer 全会话 turn 分解 + 跨 turn 判红三件（2026-11-08，A2/翻拍判卷实测通过）

- **状态**：已完成·桌面验收通过（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：会话 19 教训（4 turn 跨两天的会话只看 turn 1 会把 max-tokens×3 与 scaffold=0 全漏）——`analyze-storyboard-latency.mjs` 新增「全会话 turn 分解」段（每 turn 窗口/步数/compaction/调用/源码读/sb-scaffold-intent-render 计数/turn-end 结局）+ verdict 三判红（全会话口径不随 --turn 收窄）：`noMaxTokensDeath` / `scaffoldAfterStoryboard` / `intentCardSeen`（故事板未落地时后两项 n/a 放行）。对会话 19 自动报出全部病灶；四季片转录回归无误报。
- **涉及文件**：`scripts/analyze-storyboard-latency.mjs`。
- **验证**：行为夹具断言 + 反向变异（删 scaffold 调用/改 completed ⇒ 判红翻转）；A2/翻拍两场真机判卷实测。

#### CV-452 · 契约生成物「行为语义速查」段 + SKILL 缺口前置纪律（2026-11-08，待验收）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：会话 19 实证模型读了 generated.md 仍读源码 60 次——要的是**行为语义**（reveal 两口径/countUp 滚多久/fontSize 缺省怎么算/draw 为什么胶囊），生成物只答「合法值/默认值」。`gen-component-contract.mjs` 静态 header 追加「行为语义速查」手写段（只写机制口径不写数值，数值仍由 AST 生成段承担，漂移门禁不变）；SKILL.md 禁令行升级「生成物没覆盖 ⇒ 先点名缺口（引用条目名）再读源码，缺口进交付未决项」。generated.md 6001→8548B。
- **涉及文件**：`scripts/gen-component-contract.mjs`、`skills/code-driven-explainer/{SKILL.md,references/component-contract.generated.md}`。
- **验证**：--check 一致；drift 测试 3/3；SKILL 15020B < 15KB 闸。**⚑ 待验收**：A2 真机读源码 22 次 > 12 目标（Chart.tsx 返工期为主），部分达标——契约覆盖面随缺口声明迭代。
- **本轮补记（2026-11-09，状态仍「已修复·待验收」）**：品牌宣传 v1 暴露 4 个新的行为语义缺口（`textCard` 无 `color` 键 / `title` 变体硬编码 35% 黑遮罩且换行忽略 `box` / shape 的 `fx:stroke` 只产出文字描边、对几何无效 / `path` 轨忽略 `box`），按用户拍板补进 `scripts/gen-component-contract.mjs` 的「行为语义速查」并重生成 `component-contract.generated.md`（`--check` 一致、漂移闸 3/3 绿）。**不据此清状态**：本场读组件源码 17 次 > 12 目标，是第四次稳定反证；补充文档属产生路径修复，达标与否须由下一场真机读源码次数判定。
- **第 6 次反证（2026-11-09，`9853fa28`，状态仍「已修复·待验收」）**：本场 `bash` 读组件契约 / builder 源码 **25 次 > 12 目标**（会话 19 为 22、v1 为 17，稳定反证）。**根因已摸准**：`gen-component-contract.mjs:112` 把「行为语义速查」放在 generated.md 开头第 1 节，但整场该段 **0 次命中**；模型必读入口是 `code-driven-explainer/SKILL.md:45` 点名的 `manifest-contract.md`（713 行整读分 4 次）+ `manifest-builder.mjs`（309 行整读），遇错才 grep generated.md（仅 `:509` 一次查 `KNOWN_TRACK_KEYS`/`zIndex`）。且 `manifest-builder.mjs:46-49` 的 `fail()` 根本不做本场 4 类校验（sourceRect 越界 / id 重复 / box×animate / z-order 均在宿主 `validateManifest`），模型 25 次 sed 是在找不存在的校验 ⇒ **继续往生成物尾段堆知识无效**，改法见台账 §17：必读入口前置 + 校验报错带修法。

#### CV-453 · spec 编排闸：intent 前置 + scaffold 前置 + generatedBy 观察期（2026-11-08，scaffold 拒收真机实证）

- **状态**：已完成·桌面验收通过（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：会话 19 病灶（绕开 scaffold 手搓 spec 68 步零产出 + confirm_intent_card 被跳过）。新 `src/spec-gate.ts` 按会话键三态（intent/storyboard/scaffold，见成功即置位永不清零，重启 fail-open），挂在唯一入口 `wrapStudioToolDefinition`（先于一切 execute 副作用，镜像 render-probe-budget 接线模式）：`write_storyboard` 前意图卡未见 ⇒ 拒收（auto 下 confirm_intent_card 不弹卡不等待调用零成本）；`render_composition` 前故事板已落地时 intent/scaffold 缺一即拒，文案给 scaffold→spec→builder 正路并禁手写。builder 产物 `meta.generatedBy='manifest-builder'`（缺标记 = 手写绕过契约的观察期 warning，拍板②A）；generatedBy 登记 KNOWN_META_KEYS + ManifestMeta + 字段表。
- **涉及文件**：`src/spec-gate.ts`（新）、`src/tool-error-boundary.ts`、`src/remotion/manifest.ts`、`src/remotion/render-job.ts`、`skills/code-driven-explainer/assets/manifest-builder.mjs`、`tests/spec-gate.test.mjs`（新，8 条）、`tests/manifest-builder.test.mjs`。
- **验证**：接线测试镜像 probe-budget 模式；反向变异（快照恒放行）2 条变红恢复 sha256 一致；直连 execute 的存量测试不受影响（闸只在包装器层）。**真机实证（A2）**：首轮 spotFrames 被闸拒收 → 模型立刻补 scaffold → 通过（拒收文案自愈链路成立）。
- **二次回归（2026-11-09，`4cdaca33` 固定 low 场）**：15:30:33 intent 前置拒收 → 模型补 `confirm_intent_card` → 写 storyboard；15:38:02 scaffold 前置拒收 → 补 `scaffold_manifest` → 渲染放行。双闸自愈链路在 A2 场之外再次成立。
- **验收补记（2026-11-09，`66dae44d` 品牌宣传第一版）**：**双闸第三次回归** —— 17:07:37 `write_storyboard` 被 intent 前置拒收 → 补 `confirm_intent_card`；17:12:17 首轮渲染被 scaffold 前置拒收 → 补 `scaffold_manifest` 后放行；17:15:19 box 口径校验拒收 animate 的 x/y → 模型改生成器。⚠️ **同场反例（状态不改）**：spec-gate 只验 intent / scaffold 出现过，`meta.generatedBy` 仅观察期 warning ⇒ 模型两次自认手写 `gen-v2~v5.mjs` 绕过 official builder 仍过关（1 次 SyntaxError + 2 次 file changed），已记入台账 §15，升硬闸与否待下一场观察。
- **第 4 次回归（2026-11-09，`9853fa28`，状态不改）**：`write_storyboard` 被 intent 前置拒收（事件 143）→ 补 `confirm_intent_card`；首轮 `render_composition` 被 scaffold 前置拒收（事件 250，文案含「不要手写 manifest」）→ 补 `scaffold_manifest` → 走 `manifest-spec.json` + official `manifest-builder.mjs` 生成。**零手写 `gen-*.mjs`**，逆转 `66dae44d` 品牌 v1 的同场反例；`meta.generatedBy` 观察期未升硬闸，本场无绕过迹象。


#### CV-454 · 桌面通知聚焦豁免 + max-tokens 专属可行动文案（2026-11-08，待真机确认接收）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：会话 19 三次 max-tokens 回合死亡 8h55m 无人知。notifications.ts 早已正确处理 max-tokens，真凶是 `electron-shell-generation.ts` 的 `if (window.isFocused()) return` 吞掉聚焦态通知（放手跑正中）。`DesktopNotification.evenWhenFocused?: boolean`（失败类聚焦也弹，完成类保持静默）；max-tokens 从 turn-failed 拆出专属 outcome——文案给可行动出口「上下文已保留：打开 VideoBuddy 输入『继续』即可接着做」；通知点击 → show()（既有）。
- **涉及文件**：`dsh-plugin-desktop/src/{notifications.ts,runtime.ts,electron-shell-generation.ts}`、`dsh-plugin-desktop/tests/{notifications.spec.ts,electron-runtime.spec.ts}`。
- **验证**：notifications 9 条 + electron-runtime 63 条全绿（含聚焦豁免正向用例与 evenWhenFocused 不透传 Electron 选项）。**⚑ 待验收**：真机回合死亡 ⇒ 聚焦态系统通知弹出（401 两例未获用户接收确认）。

#### CV-455 · download_video 组件下载四修（2026-11-09，待真机复验）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：翻拍会话实证三 bug 链——GitHub 直连 30MB 组件挂 1886s 才报错（组件 fetch 无超时）、错误对象 String() 序列化成 `[object Object]` 吞掉真因（网络慢 16KB/s 误报成「组件缺失」）、Node fetch 不读系统代理（默认档自愈靠 curl -x 才成功）。四修：①组件 fetch 加 `AbortSignal.timeout(120s)`；②直连失败自动走 ghfast.top 镜像（真机实证可用）；③fetch 双候选全挂且检测到代理环境变量时 execFile curl 兜底（真机自愈链同款）；④非 Error 对象走 JSON.stringify 截断。文案写明已尝试链路 + 「放置路径以本条文案为准」（沙箱与宿主 HOME/DSH_HOME 可能不同——双 home 错位实测）。
- **涉及文件**：`src/video-download.ts`。
- **验证**：video-download 11 测试全绿；全量 smoke 0 失败。**⚑ 待验收**：真机删 bin 缓存后重调 download_video ⇒ 组件在超时内经镜像/代理到位。

#### CV-458 · 故事板「参考素材」派生节（2026-11-10，REQ-037 延伸）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **一句话问题**：用户在对话里上传的参考附件（图/视频/音频/文字），登记进 §07 后在故事板里只显示 `ref:id` 一行字 —— 图片看不到缩略、视频音频播不了、文字读不到，「登记了」不等于「看得见」。
- **方案**：**零契约改动**的渲染层派生节。九节 / schemaVersion / SECTION_GUIDE / 完成度分母（9）全部不动；新增 `<section id="ref">` 插在 §00 之后，tab 不带编号带「用户」角标，内容 = §07 中 `source:"user"` 且未 waived 条目的卡片网格。四格式四形态（全无 JS）：图片 → 纯 CSS `:target` lightbox 大图；视频/音频 → 原生 `<video>/<audio> controls`（assets 路由已有 Range 支持）；文字 → 路由侧读文件内联 `<details>`（新文件 `storyboard-user-text.ts`，白名单扩展 + 256KB 截断 + 逐条降级）。状态完备：ready/pending 门禁语义照搬、引用失效复用 CV-408 对账、waived 折算成节尾一行说明、空态引导「在对话里上传…自动登记到这里」。登记纪律本身 REQ-037/CV-405 已落（工具描述 + SKILL.md + toolchain.md 三处），本条只补「看得见」。
- **涉及文件**：`src/storyboard-render.ts`（`userReferenceAssets` / `renderUserReferences` / tab 插入 / STYLE 段 / `options.textFor`）、`src/storyboard-user-text.ts`（新文件，文字读取器）、`src/routes.ts`（+3 行接线）、`tests/storyboard-user-references.test.mjs`（新文件，9 条用例）、`tests/file-size-guard.test.mjs`（routes 棘轮 3654→3657 / registerStudioRoutes 2969→2970 显式登记）。
- **验证**：typecheck / build / verify:loader 全绿；新测试 9/9；全量 smoke **0 失败**（失败集合 ⊆ 空基线）。**⚑ 待桌面验收**：造一个含 user 附件的项目 → 打开故事板「参考素材」节 → 图片点开大图 / 视频音频可播 / 文字可展开；§07 仍为全量账本且落地门禁行为不变。

#### CV-459 · 用户附件确定性登记 §07（2026-11-10，REQ-037 延伸）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **一句话问题**：附件登记进 §07 这一步押在 agent 身上（CV-405 纪律是「提醒」不是「保证」），真机实证会漏——翻拍本 8 个附件落了卡（@ref 令牌俱在）、§07 却是空的。登记链路里不允许留概率性环节。
- **方案（用户拍板：落卡同拍由 Host 写，不依赖模型）**：文件落进项目 `assets/` 的同一拍（**开始创作**消费首页暂存 / 用户点「落进画布」，两入口共用 `landLobbyStash` 一条链），客户端把落盘结果（`LandOutcome.refs`：原名 + kind + assetFile）fire-and-forget 上报新路由 `POST /canvas-studio/storyboard/register-user-refs`；Host 侧新文件 `storyboard-user-refs.ts` 逐条校验（kind 白名单 / `isAssetFileName` / 单批 32 条上限）、按 assetFile 幂等去重后追加 `source:"user"` 条目，全部失败路径降级返回**绝不阻断落卡**。合并保护：`mergeStoryboardWrite` 新增 `keepUserAssets` —— `source:"user"` 条目 agent 重传 §07 冲不掉（**显式清空也保留**，CV-309 keepHostRefs 同款口径；参考属于用户，agent 无移除权，移除 UI 后续再做，账实漂移由 CV-408 兜底）。模型退化为可选的「补语义」（neededBy），不再是登记守门人。
- **涉及文件**：`src/storyboard-user-refs.ts`（新文件：`planUserRefEntries` 纯函数 + `registerUserReferenceAssets`）、`src/contracts/storyboard.ts`（`keepUserAssets` + `keepHostRefs` 接线）、`src/routes.ts`（+29 接线）、`src/client/api.ts`（`registerStoryboardUserRefs` +19）、`src/client/index.ts`（`LandOutcome.refs` 汇集 + `landLobbyStash` 消费 + 登记成功 `bumpStoryboardRev` 刷新覆盖层 +32）、`tests/storyboard-user-refs.test.mjs`（新文件 7 条）、`tests/file-size-guard.test.mjs`（routes 3657→3686 / api 1346→1365 / index 3019→3051 / registerStudioRoutes 2970→2997 / studioClient 2755→2787 显式登记）。
- **验证**：typecheck / build / verify:loader 全绿；新测试 7/7 + CV-458 的 9/9；全量 smoke **0 失败**。**⚑ 待桌面验收**：首页「参考内容」放附件 → 点「开始创作」→ 故事板「参考素材」节直接有内容（无需 agent 动作）；agent 整体重写故事板后登记条目仍在。
- **真机第一轮发现（2026-11-10 17:00 补）**：磁盘真相**登记已成功**（运行时 storyboard.json 16:59 已有 4 条 user 条目），但覆盖层是渲染快照、打开在先登记在后 ⇒ 用户看到永远空着的节。补 `registered > 0 → bumpStoryboardRev(projectId)`（复用 CV-302 的 `?rev=` 重载机制），登记完成即自动刷新覆盖层。
- **真机第二轮版式（2026-11-10 17:3x 补）**：图片/视频/音频混排进同一网格导致「一行一个 + 播放器塞 200px 窄格不可用」。改为**两段版式**——图片走多列网格（`auto-fill minmax(220px,1fr)`，一行多个），视频 / 音频 / 文字走全宽行（video 全宽 max-height 340px、audio 全宽 36px 行、文字 details），对齐效果稿。
- **真机第三轮（2026-11-10 17:4x 补，用户拍板）**：§07 素材清单**显示过滤** user 条目（数据不动，仍是唯一事实源 + 门禁读取）——素材清单回到「待备素材单」语义，user 条目只在「参考素材」节出现；全 user 时显示「没有待备素材 —— 全部 N 项都是用户上传的参考」+ 指向专节的说明行。

#### CV-464 · 历程视图升级 A 期：默认主视图 + 进度状态条（2026-11-16，REQ-040）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **背景与拍板**：REQ-040 本日立项（方案正本 = [`plans/2026-11-16-历程视图升级-干净画布主视图-开发方案.md`](./plans/2026-11-16-历程视图升级-干净画布主视图-开发方案.md)，含 Demo 复刻度对照与多/少节点展示评估）。用户三口拍板：**D1** 历程视图为默认主视图（自由画布降为切换项，存量项目同样默认历程）、**D2** superseded 版本堆栈折叠（B 期）、**D3** 卡面操作与自由画布完全一致（C 期）。工具栏先行清理：技能广场 / 资产库 / 辅助卡三入口隐藏（`TOOLBAR_VISIBILITY` 功能保留）。
- **方案（A 期四件事）**：① **D1 默认反转** —— `VIEW_DEFAULTS.waterfall = true`（contracts）+ `normalizeCanvasView` 缺省开；**显式 `false` 必须保真落盘**（恒落字段，不再条件展开），否则「切回自由画布」无法记忆。② **进度状态条** `WaterfallStatusBar.tsx`（新组件，画布顶部悬浮、屏幕空间、`.csCanvasLayer` 外）—— 全局进度 done/total + 活动行 + 阶段 chips（n/m 三态着色，点击 = `revealNodesOrFit` 节锚点跳转）+ 三开关：文本类（接 `view.waterfallShowText`，**补上该字段自 REQ-036 以来无 UI 入口的缺口**）/ 辅助卡（宿主 `showAuxiliary`，与自由画布共用同一份状态）/ 跟随新产出（会话内状态默认开，`runningIds` transition 检测 + reveal，重开项目只记基线不抢镜头）。③ **节/托盘状态** —— `computeWaterfallLayout` 产出 `stats`（WaterfallStats）/ `runningIds` / `activity` 只读字段（判据 = 节点瞬态 `isLoading` / `error`，isLoading 优先于 error，零新状态机）；节头改 `done/total` 口径 + 生成中/失败徽标；托盘「镜 N」角标同口径；托盘框边色失败红 / 生成中亮绿。④ **视口自适应档位** —— `thumbWidthFromViewport(viewportWidth)`（≤860→240 / ≤1200→300 / ≤1700→380 / 其余 480），进入历程视图定档一次、resize 不重排；修复少节点（固定 360px 小盒 + 右半空场）与多节点（固定 1512px 宽要缩小才看得全）两个展示失控项。
- **涉及文件**：`src/canvas-waterfall.ts`（stats/runningIds/activity/tier 纯函数）、`src/canvas-view.ts`（normalize 缺省反转）、`src/contracts/canvas.ts`（VIEW_DEFAULTS + 字段注释）、`src/brand.ts`（`--cs-z-canvas-float` 补定义，幽灵令牌守卫）、`src/client/canvas/WaterfallStatusBar.tsx`（新）、`src/client/canvas/CanvasSurface.tsx`（档位 state / 状态条挂载 / 托盘边色 / 节头徽标 / revealSection / 跟随 effect / showAuxiliary props）、`src/client/canvas/CanvasToolbar.tsx`（按钮语义反转文案 + 三入口隐藏）、`src/client/StudioFrame.tsx`（showAuxiliary 接线）、`src/client/styles.ts`（csWfBar 系列样式）、`tests/canvas-waterfall.test.mjs`（normalize 用例重写 + 状态统计/活动行/档位两测）、`tests/canvas-view.test.mjs` / `tests/attach-canvas-asset.test.mjs`（waterfall 恒落字段的预期更新）。
- **验证**：typecheck / 双 tsc / verify:loader / 全量 smoke **0 失败**；waterfall 单测 15/15。守卫三处新红当场清（未进基线名单）：幽灵令牌 `--cs-z-canvas-float` 补 brand.ts 定义、`csWfPulse` 违 DD-03 三语义（删除动画，chip 静态着色）、backdrop-filter 破 C4 配额 3（删除，状态条半透明底足够）。**⚑ 待桌面验收**：打开项目直接进历程视图；切自由画布后重开记忆；chips 点击跳节与三开关生效；窄视口缩盒不溢出；生成中新节点自动带进视野。

#### CV-465 · 历程视图升级 B 期：版本堆栈折叠 + 角标浮层 + 回滚（2026-11-16，REQ-040 D2）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **一句话问题**：每次重新生成的旧版本（superseded）平铺在画布上，多镜迭代几版后节点数爆炸——「不干净画布」的最大失控项（方案 §2.4 实证结论）。
- **方案（视图折叠，不是数据删除）**：`computeWaterfallLayout` 新 option `foldSuperseded` + 产出 `stacks: Map<链尾id, {count, supersededIds 新→旧}>`——被取代节点（`supersededBy` 存在）**不进布局**（无格位、无盒），折叠进链尾（`resolveSuccessorEnd` 即当前生效版本）名下；retired（手动作废、无替代者）一并隐藏（它们没有「当前生效版本」卡可挂，历史走生成历史抽屉）；链尾解析不出（取代者不在场上）时保持可见——兜底「绝不丢节点」。判定位置在**辅助/文本开关之前**（末帧等辅助卡被取代时也要折叠留痕，不被辅助开关抢先吞掉）。stats 只数当前生效版本（推进读数不被历史稀释）。CanvasSurface 历程模式不再预过滤废弃节点（visibleNodes 的 BUG-020 过滤对历程模式放行——废弃节点要进布局才能折叠），折叠开关 = `!showDeprecatedNodes`：「显示废弃素材」打开 = 平铺回显旧行为，正是方案 §4.2 的开关语义降级。
- **渲染层**：链尾卡头部新角标 `vN · k 历史`（`csNodeBadgeStack` 按钮态徽标，与旧 `showVersion` 的 vN 合并——有堆栈角标时版本号并入，防双 vN 并排）；新浮层 `VersionStackPopover.tsx`（backdrop 居中面板：每行缩略图 / 标题 + vN / 落盘时间 / 状态（已被取代/已作废）+ 「回滚为此版」）。**回滚通路 = 既有 `toggleRetire`**（StudioFrame `handleToggleRetire`，右键「作废/恢复」同一写口）：恢复旧版 + 接管者自动作废，保证同一镜位只有一份有效——零新增写盘格式、零第二套取代关系写法。
- **涉及文件**：`src/canvas-waterfall.ts`（foldSuperseded/stacks，import 面白名单 +`shot-versions.js` 复用 `isDeprecatedNode`）、`src/client/canvas/CanvasSurface.tsx`（visibleNodes 历程放行 / fold 参数 / stackNodeId 受控 / 角标与浮层接线 / `onRestoreVersion` prop）、`src/client/canvas/CanvasNode.tsx`（stackCount/onOpenStack props + 角标 + showVersion 合并）、`src/client/canvas/VersionStackPopover.tsx`（新）、`src/client/StudioFrame.tsx`（onRestoreVersion = handleToggleRetire）、`src/brand.ts`（`--cs-z-modal` 补定义，幽灵令牌守卫）、`src/client/styles.ts`（csNodeBadgeStack / csStack* 系列）、`tests/canvas-waterfall.test.mjs`（fold 全分支：链折叠新→旧 / retired / 链尾不在场 / fold 关闭旧行为 / 纯度）。
- **验证**：typecheck / 双 tsc / verify:loader / 全量 smoke **0 失败**（waterfall 单测 16/16）。**⚑ 待桌面验收**：反复重生 3 版后画布只见当前版；角标点开三版齐全；「回滚为此版」后当前版自动作废、画布/自由画布两侧一致；「显示废弃素材」开关打开可回看平铺全量。

#### CV-466 · 历程视图升级 C 期：卡面高频操作（2026-11-16，REQ-040 D3）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **一句话问题**：历程视图里改提示词/重新生成要靠「选中 → 就近工具条」或右键，高频迭代操作入口不够卡面化（用户拍板 D3：卡面操作与自由画布完全一致）。
- **方案**：CanvasNode hover 右上浮出两枚小钮（对齐交互原型 `.acts` 形态）——**✎ 改提示词**：打开与就近工具条/右键菜单**同一个**输入卡（`inputCardNodeId` 受控通路，CV-272 两入口统一的延续，不新增面板）；**↻ 重新生成**：透传既有 `onRetry`，判据唯一 `isReplayable`（与 NodeActionBar 同一份实现，不另写一套）。**限定口径**：历程模式 + 单选（多选不出——「这一张要不要重试」与整队动作是两种解释，与就近工具条同守卫）+ 媒体产物（image/video/audio；文本类有内联编辑、分镜卡是归属锚点，都不出）+ 非生成中/失效卡。按钮在 `isInteractiveTarget` 白名单内（button），不触发拖拽/框选。
- **涉及文件**：`src/client/canvas/CanvasNode.tsx`（showQuickActions/onQuickEditPrompt/onQuickRetry props + quickActs 判定 + `.csNodeQuickActs` 浮层渲染 + isReplayable import）、`src/client/canvas/CanvasSurface.tsx`（quick props 按 waterfallOn && selectedNodeIds.length <= 1 条件透传，memo props 全等纪律照旧）、`src/client/styles.ts`（csNodeQuickActs / csNodeQuickAct）。
- **验证**：typecheck / 双 tsc / verify:loader / 全量 smoke **0 失败**。**⚑ 待桌面验收**：卡面 ✎ 与右键「修改提示词」打开同一浮层；↻ 只在 isReplayable 卡出现且走同参数重试链路；多选 / 生成中 / 失效卡不出钮；hover 进出无拖拽误触。

#### CV-467 · 项目列表六态状态徽标 + hover 详情弹框（2026-11-16）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **背景与拍板**：左栏项目列表无法一眼回答「哪个在跑 / 哪个在等我 / 哪个刚出结果」。参照 Claude Code Agent View / Cursor Cloud Agents 收敛 6 态模型（waiting/running/failed/just-done/done/idle）。方案正本 = [`plans/2026-11-16-项目状态徽标与hover弹框-开发方案.md`](./plans/2026-11-16-项目状态徽标与hover弹框-开发方案.md)，视觉基准 [`demos/2026-11-16-项目状态徽标与hover弹框-demo.html`](./demos/2026-11-16-项目状态徽标与hover弹框-demo.html)（两轮反馈落地：徽标去文字、加弹框）。用户四口拍板：**①一步到位上 `lastRun` 字段**（不走零契约改动版）；**②仅 waiting 置顶**（demo 的六态全量重排不采纳——REQ-005/CV-264③ 的「按最后修改倒序」已验收口径不动）；**③running 只对当前打开项目**；**④just-done 窗口 5 分钟**。弹框内容再拍板：去掉 demo 的「环境/分支」两行（Cursor 云端概念，我们的 wire 上没有），定稿五行 = 阶段 / 模式 / 目录 / 更新于 / 规格；running 用不确定进度条（wire 无真实进度百分比，不显示假数字）。
- **方案（Host 侧）**：契约新 `StudioProject.lastRun: { status: 'running'|'done'|'failed'|'stopped'; startedAt?; endedAt?; reason? }` + `normalizeLastRun` 宽松解析（status 白名单 / 时间戳正数 / reason 截 200）。`stopped` 是词表映射的产物：aborted/interrupted/blocked 及「completed 但零修改的纯聊天轮次」都归它——落 done 会谎报「成片已就绪」，落 failed 会吓人。`registry.setLastRun`（**刻意不刷 updatedAt**：productive 判据 = `updatedAt >= startedAt`，与 CV-264③「updatedAt 只由真修改写入」同口径；draft 目录无记录静默跳过）。`src/index.ts` 新 `session/event` 监听：turn/start 落 running，turn/end 按 reason 词表结算（error/max-tokens → failed 带原因；completed 且 productive → done；其余 → stopped）。
- **方案（客户端）**：新纯函数 `src/project-status.ts` 六态推导唯一实现（`projectStatusOf` / `badgeTimeOf` / `formatClock` / `absoluteTimeOf` / `statusDetailOf` / `countActiveStatuses` / `isWaitingProject`；waiting 压过 running——ask_user_choice 是阻塞工具；lastRun 假 running 30min 判旧退 idle——进程被杀后 turn/end 永远不来）。store 新 `sessionActivity`（当前会话 `running` 标志 = ISessions 投影，与 test-driver 回合判据同源字段；同态短路防 since 每拍重置）+ running→idle 翻转时**静默** `refreshProjects({quiet})`（新加 quiet 参数不落 loading 相；事件驱动拉新 lastRun，不轮询）。`project-sections.ts` 桶内排序改 `byStatusThenUpdatedDesc`（waiting 置顶 + updatedAt 倒序，判据复用 `isWaitingProject` 不另写一份；排序口径仍只有一处）。`ProjectList.tsx`：徽标列（图标 + 时间**零文字**——为国际化留空间；呼吸点/勾/叹号/暂停 SVG；mm:ss 秒级 interval 仅在存在 live 行时启动，归零即清）+ hover/focus 详情弹框（`ProjectStatusPopover`：fixed 单例 + portal 到 body + anchor 打开时冻结——照 kebab 菜单同款三件套；scroll/resize 即关；pointer-events: none 纯展示）+ 段头计数（色点 + 数字零文字，key 重挂触发 flash）+ waiting 行左琥珀标 + 微底色。
- **涉及文件**：`src/contracts/project.ts`（lastRun + normalizeLastRun）、`src/projects.ts`（setLastRun）、`src/index.ts`（turn 结算桥）、`src/project-status.ts`（新）、`src/project-sections.ts`（置顶）、`src/client/project-store.ts`（sessionActivity）、`src/client/index.ts`（syncSessionActivity + refreshProjects quiet）、`src/client/StudioFrame.tsx`（workflows/sessionActivity 接线）、`src/client/ProjectList.tsx`（徽标/弹框/计数）、`src/client/styles.ts`（csProjectBadge / csStatusPopover / csStatusCount 系列 + `--cs-status-on-icon` 令牌）、`tsconfig.client.json`（+project-status.ts）、`tests/project-status.test.mjs`（新，六态/瞬态边界/判旧/置顶口径/计数/normalize）、`tests/file-size-guard.test.mjs`（棘轮显式登记）。
- **验证**：typecheck / 双 tsc / verify:loader / 全量 smoke **3705·3705 0 红**。守卫新红当场清：① DD-03 三语义——新 @keyframes 归位（`csAdvanceBreath`/`csAdvanceSlide` 行进、`csDevelopFlash` 显影）+ reduced-motion 成对豁免；② styles.ts 棘轮破窗（11157+263 漂移 + 250 本批 > +300 余量）→ **11685/11668 显式登记**，CV-464~466 未登记漂移一并收编并留纪律注记。**⚑ 待桌面验收**：跑一轮项目徽标 waiting→running→just-done→done 全链切换；弹框五行与状态专属块（进度条/问题原文/失败原因/成片就绪）；waiting 行置顶高亮；段头计数变化闪烁；键盘 Tab 到行同样浮出弹框。

#### CV-468 · DramaServer 生成面业务 API 迁移（2026-11-22，B1–B5 落码）

- **背景与拍板**：生成后端从旧 Drama Backend（`http://117.50.108.73:8082`，`/api/v1/generate/*` 同步单任务）整体迁移到 **DramaServer 业务 API**（`businessApiBase:80`，`/v1/*` 全异步）。方案正本 [`plans/DramaServer-生成面迁移方案-20261122.md`](./plans/DramaServer-生成面迁移方案-20261122.md)（拍板 5/5 收口 §8）。后台接口权威定义留档 [`api-probe/generation-migration-20261122/dramaserver-api-12-reference.md`](./api-probe/generation-migration-20261122/dramaserver-api-12-reference.md)，目录/报价实测 [`api-probe/generation-migration-20261122/report.md`](./api-probe/generation-migration-20261122/report.md)。
- **拍板**：① image_fix 下线（新目录无 Boogu，withtxt 重出），8082 彻底废弃零专链；② generate_audio 用 quote 试探——**实测 400 拒收**（探测报告 §3），不发送、待反馈后台；③ jobs.json v1 旧记录原样保留不处置；④ 队列宽度出厂 1（min(maxParallel, 套餐 concurrent_generations=2)）；⑤ quote 硬闸 CS-BILL-002 + 预估随 warnings 回流，画布 UI 后置。
- **落地（9 commits）**：B1 契约层（`contracts/generation.ts` + DramaClient 扩 9 方法）→ B2 三段式上传 asset_id 化（`asset-upload.ts`，PUT 不带 Bearer / upload_url 校验 / SHA-256）→ 带鉴权探针 → B3-1 引擎（`generation-client.ts`：幂等 intent 先于 POST / version 游标长轮询 / 打断超时自动 cancel / poll_after_ms 步进防饿死）→ B3 主批（路由换血 model code、六链路改线、`providers/business.ts`、generate-queue 宽度闸 acquire/release、video-jobs 台账 v2、resolveRefFilenames 一律 promote + manifest v2 assetIds 反向缓存）→ B4 quote 硬闸 → B5 文档（api.md v1.0.0 重写，旧契约存档 api-legacy-8082.md）。
- **自查修复批（c7214a4b81）**：① @ref 每次引用重传 → manifest v2 assetIds 反向缓存（复用句柄，fresh 旁路给自愈）；② 视频 businessRun 绕过 quote 硬闸 → 补齐；③ 预估 warnings 实际未接线 → 补；④ 图像产物一律 .png → 按 content MIME 定扩展名；⑤ legacy providers/drama.ts + 其测试删除。
- **涉及文件**：`src/contracts/generation.ts`（新）、`src/generation-client.ts`（新）、`src/asset-upload.ts`（新）、`src/media-download.ts`（新）、`src/providers/business.ts`（新，drama.ts 退役）、`src/generate.ts`（六链路改线 + self-heal fresh + quote 闸）、`src/model-route.ts`（模型 code）、`src/generate-queue.ts`（宽度闸）、`src/video-jobs.ts`（台账 v2）、`src/reference-resolve.ts`（promote 复用）、`src/drama-management.ts`、`src/errors/catalog.ts`（CS-ASSET-001~005 / CS-BILL-002）、`src/host-tools.ts`（image_fix 删）、skills/docs 文档换血；测试 ~25 文件迁移 + `tests/helpers/`（asset-upload-stub / generation-stub 共享桩）。
- **验证**：host+client typecheck ✅；全量 smoke ✅ 失败 0（3700+ 用例）。**⚑ 待真机验收**：登录后端到端 roundtrip（方案 §10.2：三图像链路 / 角色 / 理解 / ASR / 音乐 / TTS / 视频 fl2va+ref2va / **1:1 实测成片**）+ 幂等断网重试 + Host 重启恢复 + 并发排队视图 + quote 拦截实弹；generate_audio 结论反馈后台。

#### CV-469 · 一行一镜：工具条上片段卡 + 分镜卡进引用表 + 分镜托盘横排（2026-11-25）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **用户口径**：① 视图预览里「引用到对话 / 预览 / 下载」要放到中间的**片段视频卡**上，选中哪一格就出现在哪一格，且「引用到对话」要真的把**选中的那一镜**引用进对话（真机反馈「点了没效果」）；② 普通画布里的**分镜托盘**要跟视图预览的一行一镜一致。
- **根因**：工具条锚的是「选中的节点」，而片段格是虚拟格（段产物不落画布、不是节点、不能选中）⇒ 三个钮只能挂在左边分镜卡底部；「引用」走 `insertAssetChip(node.id)`，而 `buildAssetHandles` 白名单只有 image/video/audio，分镜卡是 text 被过滤 ⇒ 返回 false 后静默降级为纯文本 `@ref` 注入（输入框不在视线里就等于「没反应」）。
- **方案（预览视图）**：`SegmentCell` 新增 `selected / onSelect`（点片段格 = 选中该镜；选中光晕复用 `.csNodeSelected` 加深媒体窗内描边）；`NodeActionBar` 新增 `anchorBox`（锚点算式改为 `nodeActionAnchor(anchorBox ?? node, …)`）；`CanvasSurface` 由 `waterfallLayout.segmentCells` 按 `segmentRef` 反查该镜片段格的投影盒，选中态跟分镜卡走 —— 于是三钮落在视频卡上沿、引用目标仍是「这一镜」（分镜卡）。
- **方案（引用管线）**：`reference-handle` 新增 `kind: 'shot'`（`shot-NN`、`url: null`、`ASSET_KIND_LABEL.shot = 分镜`）；`AssetChipPreview` 为分镜卡出文字卡（不再落进「无预览」/破图分支）；`StudioFrame` 引用成功也出 toast（消除「静默成功」）、文本类 chip 点击改落详情抽屉（不再开空的大图浮层）；`reference-resolve` 对「分镜卡被当媒体 `@ref`」给定向报错（引用片段视频 / 改用 shotRefs），不再笼统「找不到引用」。
- **方案（自由画布）**：`canvas-view` 的整理布局对**分镜素材托盘**（`isShotMaterialGroup`）做行内横排 —— 顺序 `SHOT_TRAY_ORDER` = 关键帧 → 视频 → 末帧 → 台词（与预览视图同序），托盘框顶 = 行顶 −36（12 内边距 + 24 抓取带），成员顶边与同行分镜卡同线；行高/泳道宽/错开步进改用横排后的尺寸。非分镜托盘仍走 CV-185「组随行」（相对偏移不变）。
- **边界**：预览视图里的「片段」是虚拟格，自由画布这一档**不渲染**它（不引入「虚拟格要跟着拖动」的新问题）；台词卡仍是独立音频节点，其自身工具条语义不动。
- **涉及文件**：`src/client/canvas/SegmentCell.tsx`、`src/client/canvas/NodeActionBar.tsx`、`src/client/canvas/CanvasSurface.tsx`、`src/reference-handle.ts`、`src/client/AssetChipPreview.tsx`、`src/client/StudioFrame.tsx`、`src/reference-resolve.ts`、`src/canvas-view.ts`、`src/client/styles.ts`；测试 `tests/canvas-arrange.test.mjs`（新增一行一镜用例 + CV-185 收窄到非分镜托盘）、`tests/reference.test.mjs`（新增分镜卡句柄用例）、`tests/canvas-chrome-align-req029.test.mjs`（锚点调用形态随 `anchorBox ?? node` 更新）。
- **验证**：typecheck / 双 tsc（host + client 声明）/ verify:loader / 全量 smoke 全绿、失败 0。**⚑ 待桌面验收**：点片段卡出三钮且落在视频卡上沿；引用出真 chip + 成功 toast；自由画布点「整理布局」后一镜一行、托盘横排、与预览视图对形状。

#### CV-470 · 分镜卡尺寸自愈 + 配音归镜 + 空泳道不留列距（2026-11-25）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **用户口径**：拿真机 canvas.json 追问「还是显示不对，需要重新生成吗」—— 明确**不重新生成、不改项目历史数据**，要功能正确。
- **取证（canvas.json 回放）**：① 分镜 4~11 为 `960×588` 且带 `mediaWidth: 960 / mediaHeight: 540`，分镜 1~3 为 300×200 且无媒体字段；② 11 条配音 `sourceIds` 全部指向对应分镜卡，但排在 x=4060 的独立列（分镜卡在 x=2640）；③ 三条空泳道（场景 / 关键帧 / 末帧）各推进一个 `ARRANGE_GAP_X`。
- **方案**：
  - `canvas-view` 新增 `healShotCardGeometry`：判据三条取交 —— 分镜卡（`isShotCard`）、带 `mediaWidth/mediaHeight`、几何恰等于该媒体 `frameSizeOf`（±1px）；命中恢复 300×200 并摘掉媒体字段。无媒体字段（用户手动尺寸）、几何不符、非分镜卡一律不动；幂等。`project-store.setNodes` 载入链改为 `normalizeGroupBoxes(healShotCardGeometry(clean))`（先自愈尺寸再清托盘几何）。
  - `deriveShotSemantics` 增第 ④ 趟「音频归镜」：音频 sourceIds 追到已登记镜号的节点 ⇒ 继承；`origin === 'manual'` 不归（与 `laneOfNode` 同口径）。`canvas-waterfall` 内重复的 `audioShotOf` 删除 —— 两个布局函数共用同一份语义。
  - `laneX`：空泳道不再推进 `ARRANGE_GAP_X`（列宽仍取有内容的泳道，跨行对齐语义不变）。
- **回放结果**：11 张分镜卡全部 300×200；11 条台词与各自分镜卡同行（间距 80，原约 1120px）；11 个镜位行全部含台词。
- **涉及文件**：`src/canvas-view.ts`（healShotCardGeometry / deriveShotSemantics ④ / laneX）、`src/canvas-waterfall.ts`（删 audioShotOf）、`src/client/project-store.ts`（载入接线）；测试 `tests/canvas-view.test.mjs`（+2 自愈用例）、`tests/canvas-arrange.test.mjs`（+2：音频归镜 / 空泳道）、`tests/group-tray.test.mjs`、`tests/text-guard.test.mjs`（接线断言同步）。
- **验证**：typecheck / 双 tsc / verify:loader / 全量 smoke 全绿、失败 0。**⚑ 待桌面验收**：重开该项目 → 分镜卡恢复常规大小；点「整理布局」→ 每镜「分镜卡 + 台词」同一行、镜位框包住整行、中间无空白带。
- **边界**：自由画布当时**不渲染**「片段」虚拟格（**CV-471 已推翻**：用户要求与历程视图一致，现按 `computeShotSegmentSlots` 现算落点渲染）；无绑镜血缘的图仍在创意区（用户明确「血缘不正确是另一个需求，不处理」）。

#### CV-471 · 自由画布也渲染段产物「片段」格（2026-11-25，推翻 CV-469 边界）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **用户口径**：历程视图每镜有「片段」视频格（图 2），自由画布同一镜只有分镜卡 + 台词（图 1）——两处形态要一致。
- **根因**：`CanvasSurface` 只在 `waterfallOn` 时渲染 `SegmentCell`。这是 CV-469 方案 A 明确定的边界（自由画布不渲染虚拟格），不是渲染 bug。
- **方案**：
  - `canvas-view` 泳道表重排：`LANE_SHOT` 后新增 `LANE_SEGMENT`，`LANE_FRAME` 后新增 `LANE_VOICE`；`ZONE_SHOT` 扩到 `LANE_VOICE`。顺序即预览口径：卡 → 场景 → 关键帧 → 视频 → **段** → 末帧 → **配音**。
  - `laneOfNode`：绑镜的 agent 音频 → `LANE_VOICE`（原先挤在 `LANE_SHOT`），手动上传仍归创意栏，无镜号音频仍归音乐栏。
  - `arrangeCanvas`：为带 `segmentRef` 的分镜卡在 `LANE_SEGMENT` 预留 `SEGMENT_CELL_WIDTH×SEGMENT_CELL_HEIGHT`（480×270），行高与列宽都计入 —— 右侧末帧/配音列自动让位。
  - 新纯函数 `computeShotSegmentSlots(nodes, refs?)`：按**当前坐标**推出虚拟格落点（行内最右的非音频节点右边界 + 行距），与镜位框同一条「跟着节点当前坐标走」纪律 —— 没点整理布局时也不会飘到空地。
  - `CanvasSurface`：非历程模式渲染 `SegmentCell`；点格 = 选中该镜；`actionBarAnchorBox` 在自由画布也用这一格；镜位框包围盒把格算进去（只有卡 + 段的镜不漏在框外）。
- **不落盘**：格子仍不是节点，不进 `positions`、不写 `canvas.json`、不参与拖动；拖动只作用于真实节点。
- **回放（真实 canvas.json）**：11 格全部与「分镜卡 300 → 段 480 → 台词」同一行；槽右 3500 / 台词左 3580，不重叠；行距 318（行高 270 + 48）。
- **涉及文件**：`src/canvas-view.ts`（泳道表 / 预留 / `computeShotSegmentSlots` / `SEGMENT_CELL_*`）、`src/client/canvas/CanvasSurface.tsx`（渲染、锚点、镜位框、`freeSegmentSlots`）、`tests/canvas-arrange.test.mjs`（+3）。
- **验证**：typecheck / 双 tsc / verify:loader / 全量 smoke 全绿、失败 0。**⚑ 待桌面验收**：自由画布每镜出现片段格（悬停静音播 / 双击播放带旁白）、点格出三钮、整理布局后与历程视图同形。

#### CV-472 · 对话附件发送即落画布 + 图片直达模型（2026-11-26，反转 CV-407）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **用户口径**：「我想要的效果，是用户粘贴到 agent 对话中的图片，也能直接落到画布上，并且大模型也能拿到图片信息……在不修改 dsh 的情况下。」
- **根因**：REQ-037/CV-407（2026-11-03 拍板「发送时不自动落卡」）把链路拆成两半 —— `divertAttachments` 只 `stashLobbyFiles` 暂存 + 注入纯文本占位说明（`（1 个附件已暂存、尚未落画布…）`），`divertSend` 再把附件列表清成 `[]` 发出。模型收到的只有文字：既看不到图、也没有节点 id，复盘 §12.3 还因此翻全局缓存 `~/.videobuddy/cache/attachments/request-images/` 捞到无关旧图。
- **方案（2026-11-26 用户拍板反转；前提已成立：模型有视觉 + 落败件有兜底条）**：
  - `lobby-stash.ts` 抽出纯校验 `classifyLobbyFiles(fileList)`（accepted/unknown/oversized），`stashLobbyFiles` 与对话附件旁路共用**唯一判定源**（同一文件两条入口同一口径）。
  - `divertAttachments` 重写：分类 → **`await landStudioFiles` 先落卡** → 正文并进 `@ref` 令牌 → 落败件 `stashLobbyFiles(failed, …)` 留「待落画布」条可重试 → `registerLandedUserRefs` 登记 §07（CV-459，从 `landLobbyStash` 抽出共用，含 bumpStoryboardRev）。占位说明作废。
  - `divertSend` 改回 `original.call(conversation, session, divertedText, attachmentIds, mode, signal)` —— **附件列表原样放行**，宿主原生 `sendSession` 把图片编码成 image block 直达模型；`releaseDrafts` 保留（0.2.x 成功后幂等空操作、0.1.x 代际唯一释放途径，lobby-claim 门禁钉住）。
  - 可行性已查证（只读）：DSH 原生 `sendSession` 会编 image block（`ui-conversation/src/client/service.ts:229-290`）；`llm-pi-ai` 只要求 durable attachment service（CV-431 已挂）；网关已声明 `input:[text,image]`（CV-431）；纯文本模型降级 `projectImagesForTextModel` 不抛错。
  - 配套文案反转：`SKILL.md` 附件纪律（发送即落卡，仅落败时才提醒点「落进画布」）、StudioFrame「待落画布」条（「AI 暂时用不了」→「agent 暂时引用不到」）。
- **涉及文件**：`src/client/lobby-stash.ts`、`src/client/index.ts`、`src/client/StudioFrame.tsx`、`skills/canvas-studio-creation/SKILL.md`、`tests/lobby-stash.test.mjs`（断言反转）、`tests/file-size-guard.test.mjs`（棘轮 3051→3127 / 2787→2859 补登）。
- **验证**：typecheck / build / verify:loader / 全量 smoke 四步全绿，4007·4007 失败 0。**⚑ 待桌面验收**：项目里贴图发送 → 画布出现参考节点 + 正文带 `@ref`，模型回复能描述图片内容；落盘失败时条目留在「待落画布」条可重试、文件不消失。

#### CV-473 · 配方正确用法链路：list_recipes 五判据 + 配方 seed 编译器 + ORB1/DAT7 两卡（2026-11-27）

- **状态**：已完成·桌面验收通过（2026-11-27）（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **问题**：配方从未被真正用上 —— 不是选错了，是走不到：① 结构起点三选一里「配方卡」档**零机器判据可选中**（意图卡 `structure` 裁决行只写 `list_templates` 五判据）；② 裁决结果无任何持久化字段承接（storyboard/ContentSpec/manifest 均无 `structure`）；③ `recipeAssetsJson` 的 `neededBy` 恒 `[]`、`segmentId`/`note` 不进 JSON ⇒ 素材清单是幽灵账；④ `scaffold_manifest` 调 `planRecipe` **漏传 `assetSlots`/`accentColor`** ⇒ 配方素材永远进不了卡、生成器一律吃缺省色与空槽位；⑤ recipe enum 漏 `product-promo-60s`；⑥ 58 张卡**零 `orbit` 轨**，「月亮绕地球」只能写脚本手改、下轮 scaffold 必冲掉。
- **方案（D1–D8 已拍板，正本 = `plans/2026-11-26-配方正确用法与两张补充卡-开发文档.md`；seed 规格 = `plans/2026-11-26-配方seed-spec/`）**：
  - **D1/C1**：新工具 `list_recipes`（第 56 号）—— 五判据（段数 / 素材 / 主题 / 表达力 / 互斥）逐条 ✅/❌，尾部三档结论：**0✅ 不得选配方、落自由编排**；1✅ 自主选；≥2✅ 列给用户挑。意图卡裁决行同步改（D8 文档漂移断言钉住：`intent-card.md` 含「0 个才自由编排」+ 描述含「不得选配方」「落自由编排」「0✅」）。
  - **D5 数值通道**：`CardRenderContext.data` + `ContentSpec.data` + `planFromSpec`/`planRecipe` 透传 + 形状校验（键 → 有限数/短字符串），演示卡读物理量不再 parse copy。
  - **D7 seed 载体**：新纯函数 `remotion/recipe-to-storyboard.ts` 的 `recipeToStoryboardSeed(recipe, requirements)` → **种子五节**（§00 brief 短句 / §02 `[{k:'theme',v:recipe.theme}]` / §04 一段一 scene 一 shot `S<n>`·`S<n>-Sh1`、frames=round(duration×fps) 同源 / §07 **pending + bare 数组 + neededBy 指向本批 shot** / §08 硬约束逐条）+ `specSeed`（segments id/card/copy/weight 原样、**只写 weight 不双写 durationSec**、theme→meta.theme、units/carry 留空、autoStages 不开）。过 `normalizeStoryboard` + 结构自检（tokens/scenes/shots 非空、语义 ID 唯一、frames 同源），**不跑 `validateForSeed`**（反变异 2b：pending 生成即拦 ⇒ 三套有素材配方死锁；真拦截点在落地 `storyboard-land.ts`）。seed 以 JSON 随 `list_recipes` 回执给出（bare 形态，标注节键→入参映射与「只填五节、其余保留现值」）。
  - **事实错误修复**：`write_storyboard` 描述里 assets/constraints 教的 wrapper 形态 `{"assets":[…]}` 会被 `normalizeStoryboardSections` **静默清空成 `[]`**（`contracts/storyboard.ts:709-710`，node 直调实证）→ 改 bare 数组示例 + 注明理由；漂移断言防回潮。
  - **两张卡**：**ORB1 轨道演示**（新类目 ORB；`animate` 按维度分段折线采样真椭圆 —— `orbit` 原语只支持正圆，折线走任意闭合路径；`scale` 独立维度表达近远点；数值全从参数注入，卡不写「+14%/超级月亮」题材结论）+ **DAT7 节拍赛跑**（data 类目）。
  - **接线**：recipe enum 补 `product-promo-60s`（配套测试断言 enum 覆盖 `Object.keys(RECIPES)`）；`assetSlots`/`accentColor` 从工具入参传到 `planRecipe`；三档表登记 `list_recipes` A 档；param-guard 豁免 3 参数；名单闸 55→56。
- **涉及文件**：`src/host-tools-template.ts`（list_recipes + seed 回执）、`src/host-tools.ts`（enum/接线/description bare 化）、`src/remotion/recipe-to-storyboard.ts`（新）、`src/remotion/recipe-cards-orbit.ts`（新）、`src/remotion/recipe-cards-data.ts`、`src/remotion/recipes.ts`、`src/remotion/content-spec.ts`、`src/tool-presentation.ts`、`src/param-guard.ts`、`skills/canvas-studio-creation/references/intent-card.md`、生成器 ×3 + 生成文档 ×4、`tests/recipe-seed.test.mjs`（新，9 条）、`tests/recipe-structure-gate.test.mjs`（新）、`tests/card-catalog-drift` / `card-rules-drift` / `spec-capability-drift` / `tool-registry`（+名单 56）。
- **反变异 1–8**：1 文档漂移（D8 断言）/ 2 落地拒（story-arc seed → landStoryboard 必 throw，未就绪 + ghost neededBy 只进 warnings）/ 2b 生成不被拦（三套有素材配方直接调用不抛 + 源码文本断言无 `validateForSeed`）/ 3 ORB1 body 轨 / 4 DAT7 / 7 段窗+1帧 / 8 orbit 加 radiusX —— 全部先红后恢复。
- **验证**：typecheck / 拆步 build / 生成器 --check ×7 / verify:loader / smoke **失败 0**；recipe-seed 9·9 绿；字面变异（pending→ready）3 条红后恢复。**✓ 桌面验收通过（2026-11-27 真机会话六步）**：五判据三种尾判（0✅/1✅/≥2✅）全复现；seed bare 形态 + specSeed 只写 weight + §08 约束句全对；意图卡结构起点=「配方：explainer-cards（list_recipes 五判据 1✅ + seed 已附回执）」；pending 素材真机拦住落地（「落地阻断项 2 条…未就绪」）备齐后自动放行；`product-promo-60s` 枚举 + assetSlots（logoWall.logos / hero-visual.src）+ accentColor `#38bdf8` 全进 manifest；ORB1 真椭圆（`M … A 32 15 …`）+ scale 近大远小；DAT7 读数随 `periodA/periodB/alignAt` 变（B 组参数反证）。**两点结构性结论**：① Step2/4 互斥是配方库数学性质 —— 素材判据 `0 ≤ assetCount` 使 explainer-cards 在任何有素材配方通过时必同时通过 ⇒ 「1✅」恒落零素材配方、seed §07=`[]`，pending/neededBy 由 `recipe-seed.test.mjs`（story-arc 三套）补位，记部分通过不判 ❌；② 验收项目为 auto 模式，pending 拦/放行走同一 `validateForSeed` 拦截点双向验证，无需切 confirm 重跑（confirm 按钮路径由 `storyboard-gate.test.mjs` 矩阵钉住）。**验收暴露 2 缺陷已修（`e95a59f0ed`）**：DAT7 读数卡 `variant:'dataCard'` 不吃 `background`（渲染器明示已忽略）、深橙字压深蓝底近不可读 → 改 subtitle + 透明底（本卡底浅色）；ORB1 `draw:{from:0,…}` 的 `from` 不在 DrawMotion 契约内（渲染器警告契约外字段）→ 去除。ORB1 素材接图变小贴图的观感问题记 CV-474。
- **delta 复核（2026-11-27，两修复真机验证通过）**：三层证据 —— ① 产物层：`manifest-recheck-a.json` 里 `dat7-read*` 的 `variant` 已 `dataCard→subtitle`、`orb1-orbit-line.draw` 已无 `from`（旧 manifest 同位置仍是旧形态，可对照）；② 回执层：「background 只在 subtitle 下生效（已忽略）」「draw 含契约外字段 from」两条警告消失（重建前 3 次渲染每次各 2 条）；③ 画面层：「重合 1/3」「重合 2/3」深橙字压米色浅底清晰可读（上轮深蓝底近不可读），第 168 帧真椭圆无回归。**复核经验两条**：真机跑 delta 复核前必须先重新 build（本轮前 4 次渲染用旧 `lib/` 白渲，源码快进 ≠ 运行时生效）；`yarn build` 在真机 checkout 被沙箱拦 `clean.mjs` unlink（EPERM）时不许绕过，可用 lib 时间戳 + grep 编译产物 + manifest 实际输出三旁证判定新代码生效。段切转场叠 fadeUp 的首帧蒙灰、读数 fadeUp 起步半字属正常动画中间态，不修。

#### CV-474 · ORB1 素材接图变小贴图，观感不如纯色圆（2026-11-27）

- **状态**：待处理（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **问题**：ORB1 轨道演示卡接真实素材图后观感降级 —— 素材图被铺进小框再压 scale（core w=h≈11%、satellite scale 0.036–0.072），变成「贴图小方块」绕轨，比纯色圆更差（2026-11-27 CV-473 真机验收 C 组实证）。「缺图时画纯色 circle」目前反而是观感更好的形态。
- **改进意见**：有图时不再压 scale —— 图铺满中心体/绕行体的视觉锚位（或图作背景蚀刻、圆体叠色），让素材增强而不是削弱轨道感；改前先决定 ORB1 素材语义是「主体贴图」还是「场景氛围」。
- **涉及文件**：`src/remotion/recipe-cards-orbit.ts`（image 槽位渲染策略）。

#### CV-492 · 卡片体系批 1：L0 注册元数据 + 三级索引（2026-11-29）

- **状态**：已落地·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **正本**：`docs/plans/2026-11-28-卡片使用场景体系与agent选卡链路-设计文档.md`（2026-11-29 全量审查修订 + P1~P6 拍板，commit 61d1a1787c）
- **落地**（129f2d2de2）：`CardDefinition` 扩 4 组字段（intent{use/notUse/needs/tags} / energy 枚举 5 档 / duration 秒区间 / variants）；`CARD_TAG_VOCAB` 受控词表 23 词（起草时从设计文档的 18 词扩：界面截图/交互演示/图表/品牌落版/节奏拍）；registerCard 强校验（notUse **结构化可判定检查**五类，弃关键词黑名单——原口径连自家 FX6 样例都过不了；起草期门禁当场抓出 TRN1/A5/DAT2 三处不过检，机制有效性的直接实证）；**G3 同质化确定性互指判**（tags 全同+同类目组内 notUse 显式互指，图检在 recipe-cards-all import 期执行；60 张卡 4 组互指：DAT1↔DAT3 / TYP2↔TYP5 / TRN2↔TRN3 / RHY1↔RHY3）；60 张卡逐张起草 intent/energy/duration；目录改版六列（卡号/卡名/适用≤24字/能量/时长/素材，**标题张数动态**——修「表头58/正文60」自相矛盾）；新增 card-usage.generated.md（第三级：何时用/别用/主体box实测/data 键）+ gen:card-usage 进 check 链。
- **涉及文件**：`src/remotion/recipe-cards*.ts`（13 文件）、`scripts/gen-card-catalog.mjs`、`scripts/gen-card-usage.mjs`（新）、4 处临时探针卡补元数据、`tests/card-metadata-gate.test.mjs`（新 7 条）、`tests/card-usage-drift.test.mjs`（新，含 G3 互指可检索断言）、card-catalog-drift 改新列口径。
- **验证**：typecheck 绿 / 单测 4168 全绿 / verify:loader 绿 / smoke 失败 0。

#### CV-493 · 卡片体系批 2：list_cards 卡级五判据检索 + 意图映射表（2026-11-29）

- **状态**：已落地·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **落地**（963c3268b9）：新工具 `list_cards`（第 57 号，`src/host-tools-cards.ts`）——五判据（素材/意图/能量/时长/互斥）逐条 ✅/❌/—，铁律三尾判 0✅不选·1✅自主选·≥2✅列给用户；返回 ≤8 张候选 + 0✅ 最接近候选（G1 上限）；素材判据贴 RQ-21 仓情（required 缺 ❌ / 可缺省缺 ✅ 带降级注——60 张卡全可缺省）；意图判据 = **标签交集 + 人工映射表**（`card-intent-map.ts` 16 条，治理三件：值域 ⊆ 词表加载期 CS-DEV-ERR / 固定意图→期望标签回归 / 漂移范式；P3 拍板 B）；**降级链冷启动**（模板/配方 0✅ 交接 themeTags+usedCards 继承）；SKILL.md 两处等量置换 + intent-card.md 裁决行补单镜头选卡入口；注册面同步（tool-registry 57 / 三档表 / param-guard 六参数分类各写理由 / skill-tool-refs 源清单补 host-tools-cards.ts / file-size-guard 双棘轮补登 host-tools.ts 5763·createStudioTools 3440）。
- **验证**：单测 4175 全绿（新增 list-cards-gate 五判据反向变异+映射表回归）；三种尾判真跑复现（0✅/1✅/15✅）。

#### CV-494 · 卡片体系批 3a：variant 编译链路 + dataKeys 标准化 5 试点（2026-11-29）

- **状态**：已落地·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **落地**（08ab8bb816）：**variant 编译链（P4-A 定形）**——spec 段 `variant` 字段（与 card 同级，单元优先）→ planFromSpec 把 `CardVariant.overrides` 合并进段 data **底层**（显式 data 键优先，覆盖顺序是语义，反向变异钉住）；未知变体名 ⇒ validateContentSpec 拒收（checkVariant；卡未注册时与 card 同判 warning 随占位回落）；注册期 overrides 键 ⊆ dataKeys（复用批 1 校验）。**dataKeys 标准化 5 试点**：CAM1（zoomTarget/shakePower）、FX2（zoomTarget/flashFrames + soft-hit/heavy-hit 变体）、P5（fontPx/scrollSpeed）+ ORB1/DAT7 既有通道抽 `*_DEFAULTS` 常量；CAM1 的 TY_END 从写死 -200 改回算式 -80×zoomTarget。**参数表单一事实源**：`card-param-docs.ts`（label/范围/手感）引各卡常量，generator fallback 与文档同源（同源闸：data 缺省产物 === data 全 default 产物）；gen-card-usage 出参数表段 + 页头**禁写区**。
- **验证**：单测 4182 全绿；漂移闸按期抓到 card-rules + spec-fields 两处（重跑后绿）。

#### CV-495 · dotWave 聚合原语 + FX6 径向波点亮阵（上游 radial-wave 进仓）（2026-11-29）

- **状态**：已落地·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **落地**（6ac145929f）：上游 `video-shotcraft-dsh demos/ui-entrance/radial-wave`（Apache-2.0，手法参考、独立实现；2026-11-28 复刻实验 SSIM 0.9858 同款公式）按设计文档 §4.6 拍板形态进仓——**一条 dotWave 轨顶 cols×rows 点**（上一轮手搓 307 轨/2.5MB 形态违「大 manifest 禁止手写」铁律）。dotWave = RQ-22 聚合族第 6 种（接线面同款：契约+校验 manifest-aggregates.ts 棘轮外提，manifest.ts 净 +3 行补登 3036 / GROUP_CHILD_TYPES / 组件 DotWave / track-body / manifest-fields·component-contract 生成文档）；波数学 `dot-wave-math.ts` 纯函数；**关断哨兵合法化**（secondWaveStart/hotThreshold >1 = 数学关断，single-wave 变体机制化）；**FX6（第 61 张卡）**：全 L0 元数据 + dataKeys 7 键 + 3 变体（double/single/slow-wave）+ 渲染成本闸（点数 ≤960，153 点 ≈354ms/帧复刻实测）+ CARD_PARAM_DOCS 参数表。
- **批 3b 清点结论（拍板：铺开缓发）**：60 张里已参数化 5 张；高价值可参数化 ~14 张（FX1/FX4/RHY1/DAT1/TRN1-3/INT1/INT4/OUT1/OUT2/OPN2/CAM2/UI1，内容相关：框位/节拍/时长/波形）；其余 ~41 张为运动学/美学常量或已按段长自适应（TYP 系 beat 折算），参数化收益低。全量铺开 ≈4~6 天，遵用户「不急扩卡、先调通线路」拍板缓发——机制已由 5 试点全链验证（含同源闸自动化），真机验收批 3a 后按名单推进。
- **验证**：单测 4190 全绿（新增 dot-wave 8 条）；`yarn workspace canvas-studio check` 全链绿（typecheck→gen --check×2→build→gen-card --check×3→spec --check×2→verify:loader→smoke 失败 0）。

#### CV-496 · 配方链路修复批：≥2✅ 附全部 seed + 判据 4 表达力升级 + assetSlots 字符串自愈 + 口径收口（2026-11-30）

- **状态**：已落地·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **问题**：真机验收双例（`plans/三层全链路真机验收复盘-20261130.md`）暴露 5 项 —— ① ≥2✅ 挑定配方后无 seed 附带（`host-tools-template.ts` 仅恰好 1✅ 附带），真机行为是**绕开配方链路直接 recipe 直编**（提示语 copy 直出成片风险）而非手抄；② 判据 3/4 恒 ✅（T11 四套配方「表达力 4/4、12/12」全过），五判据区分度只剩判据 1/2；③ `assetSlots` 被模型传成 JSON 字符串时 harness 按 `type:'object'` 拒收成无差异的「操作未完成（内部错误）」，5 连败逼出 ~10 次二分排查；④ promo assets 声明 2 条但实际消费 4 槽（audience/catalogue pending 拦不住、判据 2 不数）；⑤ `recipeAssetsJson`（scaffold 回执素材清单）与 seed §07 是两套映射（neededBy 恒 `[]`）。
- **方案（修法②等拍板见 §5 待拍板决策点历史）**：① `buildSeedBlocks` 导出纯函数 —— 全部通过判据的配方逐个附 seed（1✅ 与 ≥2✅ 同路径），单配方失败独立降级；回执 ≥2✅ 尾判明示「挑定后用对应 seed，不要手抄/绕链」。② 判据 4 = 在册 + required 素材 + 演示卡 + **时长可放软注**（段帧窗 ∉ 卡 duration 区间 ⇒ ✅ 带注；硬判会误杀——promo t2 1.8s < A5 min 2.5s 的 60s 档全灭，防误杀矩阵测试钉死）+ **能量匹配硬判**（`requirements.energy` 新入参，给了才判；与配方最高能量档差 ≥2 档 ❌；需求「高」时全库恰好 1✅ promo）。③ schema oneOf 放行字符串 + `normalizeObjectContainerParam`（param-guard.ts，slots 同款）：合法对象 JSON 串解析自愈、非 JSON 可读拒收。④ promo assets 声明 2→4（判据 2 口径随之 4，验收输入 assetCount≥4）；story-arc 标题收口「2 张」；⑤ `recipeAssetSeedEntries` 单源化（recipes.ts），`recipeAssetsJson` 与 seed §07 共用。
- **涉及文件**：`src/host-tools-template.ts`（gateRecipe 判据 4 + buildSeedBlocks + requirements.energy）、`src/remotion/recipes.ts`（assets + recipeAssetSeedEntries）、`src/remotion/recipe-to-storyboard.ts`（映射单源化）、`src/host-tools.ts`（oneOf schema + 归一接线，棘轮 5763→5770 / 3440→3446 补登）、`src/param-guard.ts`（normalizeObjectContainerParam + recipe/assetSlots/requirements 豁免原因收口）、`src/host-tools-cards.ts`（ENERGY_ORDER 导出）、文档三处 enum + 新测试 ×2（`recipe-judge-expressiveness` 9 条 / `recipe-enum-drift` 4 条）。
- **验证**：typecheck / 拆步 build / verify:loader / smoke（失败 0、名单外新增 0）全绿；配方族定向 51/51。**✓ 桌面验收通过（2026-11-30 delta 会话四点全过）**：① `assetCount:2` → 3✅ 回执**附 3 份 seed**（promo 因素材口径 4>2 判据 2 ❌——正是 3.2-2 修复后的正确行为）、`assetCount:4` → 4✅ 附 4 份 seed；② `energy:'高'` → **恰好 1✅ promo**（「配方最高 中高 vs 需求 高 —— 匹配」，其余三套「差 2 档 ❌」）、`energy:'低'` → 0✅ 落自由编排（promo 差 3 档）——判据 4 区分度真机落地；③ assetSlots JSON 字符串 → **自愈成功写入 delta.json**、「不是json」→ 可读拒收（新文案原文命中，不再是「内部错误」）；④ promo 素材清单 4 条（含 audience 的 mainVisual / catalogue 的 scene 槽名）、`assetCount:4` → 「4 项 ≤ 4」✅。**附 B 核实**：《配方体系全景详解-20261129》附 B 修订清单 7 项已于 2026-11-30 修订入库（行号以口径声明收口），本批零改动。
- **附 B 核实**：《配方体系全景详解-20261129》附 B 修订清单 7 项已于 2026-11-30 修订入库（行号以口径声明收口），本批零改动。

#### CV-497 · 雪橇缺口批：dashFlow + transform.opacity + cycle + particleField + figure + ML-01 分区豁免（2026-11-30）

- **状态**：已落地·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **问题**：《雪橇类比演示-复刻实验与能力缺口清单-20261130》的 6 项缺口 —— ANA1 类比分屏卡（CV-498）的硬前置。拍板：L1 → 轨级 cycle（方案 B）、L2 → 新聚合轨 particleField（方案 B），均随本批落地。
- **落地**：① **K2** `transform.opacity` 进合法键集（Transform 类型 + KNOWN_TRANSFORM_KEYS；校验 0–1 分支本就存在；生效走 animateStateAt 的 `base = {...transform}` 既有合并）。② **K1** `shape.dashFlow` 虚线流动（px/帧带符号；`stroke-dashoffset = -dashFlow × 轨内本地帧` 纯帧函数；仅 dash 已声明的 rect/circle/line 生效，校验外提 `validateShapeDashFlow`）。③ **P1** `BaseTrack.cycle:{periodFrames}` 周期重放（animate 段序列 = 周期模板，`animateStateAt` 本地帧取模——**只作用于 animate 插值**，fade/exit 吃真实轨长；校验 `validateCycleReplay` 铺满 [0, period) 外提实现；不声明 ⇒ 逐像素不变）。④ **K3** `particleField` 聚合轨（count ≤300 成本闸、distribution scatter/cluster × motion jitter/breath、逐粒相位 `hash(seed+index)` FNV-1a 派生 —— 确定性铁律禁随机；`particle-field-math.ts` 纯函数；dotWave 保持波语义，G3 分工互指）。⑤ **P2** `figure` 人物聚合轨（一人一轨：头/躯干/四肢 + 参数化正弦摆动 + phaseDelay 错相位 + 折线拉行 `haul` 内建 —— 实验里 12 轨/~200 段 → 1 轨 0 手铺段；`figure-math.ts` 纯函数）。⑥ **P3** ML-01 分区豁免（同帧齐动但组内 box 两两互不重叠的信息图形态不再提示；无 box 轨不豁免）。
- **涉及文件**：`manifest.ts`（字段/键集/union/校验接线，棘轮 3036→3065 补登）/ `manifest-transform.ts`（Transform.opacity）/ `manifest-track-validate.ts`（validateCycleReplay + validateShapeDashFlow 外提）/ `timing.ts`（animateStateAt 取模，4 处 localFrame→effFrame）/ `manifest-aggregates.ts`（ParticleField/Figure 契约+校验）/ `particle-field-math.ts`、`figure-math.ts`（新纯函数）/ `components/Aggregates.tsx`（ParticleField/Figure 组件）/ `components/track-body.tsx`（case）/ `motion-lint.ts`（ML-01 豁免）/ 生成文档 ×2 重跑。
- **测试**：`tests/sled-gap-batch.test.mjs` 20 条（K2 生效/覆盖/越界、K1 放行/忽略/拒收、P1 取模同相位/铺满拒收/period 越轨/无 animate、K3 相位确定性/聚团/读数/校验、P2 摆角错相位/拉行插值/校验、P3 分区豁免/反向变异）。新聚合轨接线面照抄 dotWave（contract+校验+组件+track-body+生成文档）。
- **验证**：typecheck / build / verify:loader / smoke 全绿；sled-gap 定向 20/20 + drift 族全绿。**⚑ 待桌面验收**：用新原语重写 `scripts/probe/sled-analogy/gen-manifest.mjs` 重渲样片对照网页（dashFlow 流动 / particleField 散粒 / figure 摆动 / cycle 体积对比），真机编一支双面板对比片。

- **桌面验收进展（2026-11-30 16:50）**：🔶 **仍未通过，且获一条反证**。用户真机两支会话：① `session-8069665a`（40s「热水化糖快」双杯对比）16:41 turn `completed`、交付 `deliver/final.mp4` 1920×1080/30fps/40s（14.3MB），但 agent 交付报告自述「`TRACK_TYPES` 只有 16 种，pointed 4 原语全缺」——particleField 改 dotWave、figure 改 rect/circle 手拼、dashFlow 退静态 dash「虚线不流动=硬缺口」、cycle 改方波手铺。**根因已定位：该片跑在运行时 checkout `~/Desktop/job/git/playsout/videobuddytest` 的旧水位**（HEAD `2e53aa608b`、behind 9、`f9482359c1` 未进历史），其 `lib/remotion/manifest.js` 的 `TRACK_TYPES` 无 particleField/figure、无 dashFlow/cycle（开发 checkout 同文件已含）。即 CV-497 代码**从未被真机加载到**，本片不构成验收证据，反证「不同步+不 rebuild = 旧 lib 白跑」（CV-473 教训重演）。② `session-e70af2ce`（50s 雪橇双面板）16:50 仍在手铺 `group` 轨（2 组、非新原语），未交付。→ **DoD 四条仍全空**：新原语重写探针未做（`/tmp/cs-sled-analogy` 仍是 11:29 的 845 段旧样片）、循环流动/散粒/3 小人/段数≤150 无证据、旧 manifest 抽检未做、真机新原语编排未做。**下一步**：运行时 checkout 同步 `f9482359c1` + rebuild → 重跑 DoD；本批验收通过前 CV-498 不立项。

- **桌面验收进展（2026-11-30 18:00）**：上条旧水位已修复 —— 运行时 checkout 现为 `670f99d9e8`（`f9482359c1` 已进历史，lib `TRACK_TYPES` 含 particleField/figure/dashFlow/cycle）。`session-29831604` 用新原语重写 `gen-manifest.mjs` 并重渲：manifest `{tracks:36, animateSegments:90, cycleTracks:10, kinds:{shape:21, textCard:9, particleField:2, figure:4}}`，27KB，`validateManifest` ok / 0 errors —— **段数 90 ≤150 达标**（原 845），cycle/particleField/figure 真实上屏。但抽帧对照暴露两个原语层缺陷（agent 报、代码复核确认）：① **dashFlow 对 `arrow` 无效** —— `arrow` 是多边形（A3，顶点由 shape-geometry 算出），`dash`/`dashFlow` 只在 `rect`/`circle`/`line` 的 stroke 路径生效（`Shape.tsx:187-194`），故 DoD「力箭头循环流动」走不通，水桥（line）可流动；② **figure 后肢朝上** —— `Aggregates.tsx` 的 `limbEnd` 用 `y=py+cos(deg)*len`，`armB=170-armDegB`/`legB=175-legDegB` 使 deg≈170/175、cos 为负 ⇒ y 向上，前肢向下、后肢朝上，姿态错。③ **`particleField` scatter 实际是斜线非散布** —— `particle-field-math.ts` 的 `h(suffix)=hash01(seed:i:suffix)`，`'…:ox'` 与 `'…:oy'` 末字符差 1，FNV-1a 的 `Math.imul` 对末字符差 1 恒定产出 `0x01000193/2^32≈0.0039` 的差 ⇒ `y≈x±0.0039`。**独立脚本实测**：scatter 与 cluster 均 `corr(x,y)=0.895`（agent 实测 0.9015 / 0.5524），(y−x) 中位恰为 `0.00391`，坐实斜线退化。
→ **DoD 第 2 条五项判定**：「段数≤150（90）✅ / cycle 周期重放 ✅ / validate 0 error ✅」通过；「箭头循环流动 ❌（arrow 多边形不支持 dashFlow）/ 沙粒独立散布 ❌（斜线退化）/ 3 小人摆动 ❌（后肢朝上）」三项不通过。逐帧等价性：摆动 `max|Δ|=0`、拉行 `max|Δx|=0.013`（540 帧内 1px），旧行为未被破坏。**旧 manifest 兼容抽检、真机自由编排两条 DoD 未做**。
→ **结论**：CV-497 验收**不通过**（3 处原语层缺陷 + 2 条 DoD 未跑），**不得转「已完成」、CV-498 不立项**。**⚑ 待用户拍板**：三缺陷修引擎（CV-497 补丁：arrow 支持 dashFlow / figure 同侧基准角 / particleField 坐标加盐或二次混洗）还是接受降级；以及补丁后是否补跑剩余两条 DoD。

- **三缺陷修复补丁（2026-11-30 18:20，用户拍板「修引擎」）**：同号补丁，不新领 CV。① **figure 后肢** —— `figure-math.ts` 新增唯一端点入口 `figureLimbEnd`/`figureLimbDegrees`（前肢基准 +10°/+5°、后肢 −10°/−5° 同侧镜像，cos 为正四肢向下）；`Aggregates.tsx` 改为调用该函数、删除内联 limbEnd。② **arrow dashFlow** —— `Shape.tsx` polygon 族（arrow/triangle/star/polygon）声明 dash 时切 stroke 虚线（fill:none）、支持 dashFlow；未声明 dash 的 polygon 保持 fill 实心逐像素不变；公式抽 `shape-dash.ts`（`shapeDashOffset`/`shapeDashArray`），rect/circle/line 与 polygon 共用一份口径。③ **particleField 斜线** —— `particle-field-math.ts` 的 `hash01` 末尾加 MurmurHash3 fmix32 雪崩混合，末字符差 1 全 32 位扩散；独立实测 scatter `corr=0.895→0.019`（cluster 固有 45° 网格弱负相关 −0.38，非斜线退化）。
- **补丁验证**：新增 `tests/sled-gap-batch.test.mjs` 5 条回归（25 条全集）含端点 y 向下 / dashoffset 纯帧函数 / scatter+cluster 相关系数 / 确定性 / 旧 170° 反向变异靶。**三项反向变异全过**（改回 170/175、去 fmix32、dashoffset 改常数 → 对应测试各变红，恢复转绿）。全闸：typecheck（含 remotion tsc）/ 拆步 build（tsdown+tsc host+tsc client，新模块 `shape-dash.ts` 已补进 tsconfig.client include）/ verify:loader / test:smoke **4227/4227 绿**。
- **补丁同步 + DoD 3 通过（2026-11-30 18:27）**：补丁经 `format-patch` + `git am` 同步到运行时 checkout（HEAD `32d324970f`）；**rebuild 必须 tsdown + tsc host + tsc client 三步**——只跑 tsc 时 lib/render-host.js bundle 仍是 17:00 旧版（含 `170-armDegB`、无 fmix32），画面不生效，重跑 tsdown 后 bundle 含 `armB:-10` + fmix32 十进制常量。**DoD 3（旧 manifest 向后兼容）✅ 通过**：从 `670f99d9e8` 取回旧版手铺探针生成 56 轨/845 段旧 manifest，用修复后 lib 重渲，与上午旧 lib 渲染帧逐字节比对——t=2/5/8/12/16s 五帧 SHA **全部一致**，旧 manifest 逐像素不变。
- **补丁后画面复核（2026-11-30 18:27）**：重渲新原语样片（36 轨/90 段），抽帧确认三修复上屏：① 双面板小人四肢自然向下（不再举过头顶）；② 干沙粒子均匀散布椭圆圈内（原斜线消失）、湿沙粒子聚成团；③ 粒子圈椭圆虚线框（dashed）可见。引擎侧 arrow dashFlow 由测试②证明可用（arrow 声明 dash 后 validate 通过 + dashoffset 纯帧函数），探针箭头本身未声明 dash 故仍实心（探针配置，非引擎缺陷）。
- **⚑ 仍待 DoD 4**：真机自由编排一支双面板对比片（用 dashFlow/cycle/particleField/figure 四原语）——需用户在桌面端驱动 agent，headless 无法替代。DoD 4 过后方可转「已完成」并开 CV-498。运行时工作树 `gen-manifest.mjs` 有验收会话的新原语重写（未提交，属验收证据，勿覆盖）。

- **✅ 桌面验收通过（2026-11-30 20:15，DoD 4 完成）**：`session-a9ab6265`（项目目录名 = 提示词首句，非故障），桌面端 agent 用四新原语自由编排干沙 vs 湿沙双面板对比片，`turn/end completed`，`deliver/final.mp4` 1920×1080 / 30fps / 30.04s / 17.8MB / −16.1 LUFS。会话自检确认运行时 lib `TRACK_TYPES` 含 particleField/figure、dashFlow/cycle 分别进 shape/BaseTrack 键集（agent 指出「四名字全在 TRACK_TYPES」前提不成立——后两者是字段非轨型，能力全可用，未跑旧 lib）。**轨型分布独立实测**：shape 22 / textCard 14 / **figure 6** / **particleField 2**，共 44 轨 / 100 animate 段 / 10 cycle 轨；particleField = dry-grains(count110 scatter+jitter seed) + wet-grains(count80 cluster+breath)，figure ×6（swingAmp 17/12、phaseDelay 0/0.6/1.2、haul 27/12 点、全 walk 1.8s），cycle ×10（8 条 periodFrames300 + 箭头 2 条 72），dashFlow ×6（箭头 ±1.2 / 水桥 −1.5 / 中轴 +0.6 / 粒子框 +0.55）。**断点证据（非目测）**：① 四肢端点 y 全大于肩/髋（20 组采样）；② 干沙 x-y 相关 `r=0.194`（<0.7）、128 格占 78 格，湿沙占 23 格且前 4 格占 35%（干沙 14%），散布/聚团成立；③ 箭头挑 nudge 相位相同的 frame 0/144/288（x 恒 6.000000、位置零变化），该区域仍有 13.3%/13.6% 像素变化、占空比 82.4%→60.6%→87.5%，变化只来自 dashFlow，流动坐实；④ cycle 三趟同相对帧 x 完全一致，无漂移。**抽帧目测复核**：每面板 3 小人（共 6）四肢自然向下、干沙均匀散布 vs 湿沙聚团、左右力箭头虚线、中央类比轴 `F ∝ 前方堆沙量` 正常，无乱码/重叠。**两处如实交代**（不影响通过）：`ratioText` 非 manifest 原生字段（CV-498 ANA1 概念，本片用 textCard 轨落地关系式）；校验器 `manifest.ts:2349` 对 arrow/polygon 仍报「dash 只在 rect/circle/line 生效」的陈旧 warning，而 `Shape.tsx` polygon 分支已消费 dash/dashFlow（K1 修复）——仅文案陈旧、不阻断，属 CV-498 可顺手清的欠账。**DoD 1–4 全部通过，CV-497 转「已完成·桌面验收通过」**；探针重写已入库开发仓 `b7d4a74bbe`（未 push，用户手动）。

#### CV-498 · 演示四卡（DEM1-3 + ANA1）+ demo-explainer 配方 + 嵌套 data 通道（2026-11-30）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **起点**：`plans/交接-CV498立项-剩余全部任务-20261130.md` §2 执行序。CV-497 已把「演示类」缺的原语（cycle / particleField / dashFlow / figure）补齐，但**没有卡能组合它们**——配方库里 4 套全是图卡 / 产品向，模型遇到「物理机制演示」只能手铺轨或退回图文卡；`ctx.data` 只收扁平标量，双面板那种「左右两套参数」根本表达不出来。
- **拍板（用户 2026-11-30 四点）**：① `ctx.data` 支持嵌套对象 / 数组（原只收扁平标量）；② `accentA/accentB` **卡内私有**、从 `ctx.data` 读，**不扩全局 ctx**；③ ANA1 内嵌原语**复用 DEM 的 generate 逻辑**（组合不复制）；④ DEMO **拆三张卡不多态**（注册位不稀缺、G3 图检粒度干净、多态单卡无法逐卡反向变异）。
- **落地**：
  - **嵌套 data 通道**（新 `src/remotion/recipe-data.ts` 单点定义）：`RecipeDataScalar/Value/Data` + `checkRecipeData`（深度 ≤4 / 数组 ≤64 / 叶子 ≤256 / 字符串 ≤200，键非空）+ `readDataStr/readDataNum/readDataRecord/readDataPairs` 读取器；`CardRenderContext.data`、`ContentSpec.sections[].data`、`SpecUnit.data`、`RecipeSegment.data`、`CardVariant.overrides` 五处类型同步放宽；校验文案保留 D5 三句旧措辞（既有断言不破）。
  - **DEM1 循环运动演示**（新 `recipe-cards-demo.ts`）：`path:'line'` = 刚体 rect + 三角承载 + 受力箭头（dash [3,2] + dashFlow 错峰 3 帧）；`path:'orbit'` = 24 段折线环行 + `cycle` 周期重放。参数 13 键（path/span/periodSec/radius/radiusY/bodies/arrowLen/count/distribution/motion/dotPx/flow/keys）。
  - **DEM2 波传播**：两条 `path`（`draw` 生长 + 次波滞后 `spread`）+ `waves` 个波峰 circle（cycle 脉冲）；**DEM3 粒子聚散**：`rings` 圈同心脉冲环（cycle scale/opacity）+ `particleField`（scatter/cluster × jitter/breath）。三卡 notUse **互相点名**并各自与 ORB1/FX6 划界（G3 图检要求）。
  - **ANA1 类比分屏**（新 `recipe-cards-analogy.ts`）：左右双面板 = 同一场景原语组的**两个参数化实例**（`panel` 三态 orbit/wave/pulse 直接调 `demoLoopTracks`/`demoWaveTracks`/`demoPulseTracks` 纯函数，几何靠 `DemoLayout` 面板坐标换算，零复制）+ 中央类比轴虚线 + `ratioText` 关系式药丸 + 双强调色 `accentA/accentB`。**降级与自检分离**：`ratioText` 空 ⇒ 不出药丸（配方骨架的 `ratioText:''` 不会崩）；两色相同 ⇒ 备用色顶上；只有「面板轨 <3」才 `CS-DEV-ERR`。
  - **`demo-explainer` 配方**（`recipes.ts` 第 5 套）：6 段骨架 hook 10% / subject 20% / demo 25% / analogy 25% / anchor 12% / outro 8%，零素材、主题 cold-tech，适用 39s+；subject 与 demo 同为 DEM1（两种参数化 = 演示→变体两拍），analogy 为 ANA1，anchor 为 B1，outro 为 A5。**四处 enum 同步**：`docs/canvas-studio-tools.md` / `skills/code-driven-explainer/SKILL.md` / `skills/canvas-studio-creation/references/toolchain.md` / `src/param-guard.ts`（+ 实际生效的第五处：`host-tools.ts` 的 `scaffold_manifest.recipe` enum 与描述）。
  - **G3/G5 护栏**：`card-intent-map.ts` 五条口诉意图（物理演示 / 波动传播 / 粒子聚散 / 左右对比 / 类比说明）；`card-param-docs.ts` 四卡参数行（默认值引 `*_DEFAULTS`）；`intent-card.md` 新增「演示类科普三档入口」表 + 裁决行；`gen-card-catalog.mjs` 两个新类目（DEM / ANA），三份生成文档重跑。
  - **顺手清欠账**：`manifest.ts` polygon 族 dash 告警清账（`stroke/strokeWidthPx/dash/dashFlow` 是 polygon 族能力，旧文案对 arrow 误报，CV-497 验收时已记录）。
  - **实证暴露并修掉的三处真缺陷**：① **受力箭头钉在起点**（只有 18% nudge）⇒ 主体走出 span 后「悬空箭头」；改吃同一份 haul 模板（尖端 = 主体左缘、中心语义换算、尾部按面板内边收缩）。② **沙粒带压 caption**（铺到 0.96 与 0.93 的 caption 叠字）；收到「地面线 ~ caption 之上」。③ **配方路径的 B1 数据卡无法声明 `dataSource`**（spec 通道有，`planRecipe` 没有）⇒ copy 里带数值事实时永远报「缺 dataSource」却**无处填**；B1 开放 `dataSource` 数据键（spec 优先、配方回落），`needs` 同步写清。
- **涉及文件**：新 `src/remotion/recipe-data.ts` / `recipe-cards-demo.ts` / `recipe-cards-analogy.ts`、`tests/card-demo-analogy.test.mjs`（11 条）、`scripts/probe/cv498-demo-explainer/{gen-manifest,render.probe,diff-frames}.mjs`；改 `recipe-cards.ts`（类型放宽 + B1 dataKeys/dataSource）、`recipes.ts`、`content-spec.ts`、`recipe-cards-all.ts`、`card-param-docs.ts`、`card-intent-map.ts`、`manifest.ts`（清账，棘轮 3065→3069 补登）、`host-tools-template.ts` / `host-tools.ts`（enum）、`param-guard.ts`、`gen-card-catalog.mjs`、三份生成文档 + `spec-fields.generated.md`、`intent-card.md`、四处 enum 文档。
- **测试**：`card-demo-analogy` 11 条（元数据 / 确定性 / DEM1-3 参数驱动力 / ANA1 双面板不串台 + 三态 + 非法值拒收 / 受力箭头几何 / polygon dash 无陈旧告警 / 嵌套通道收拒 / 配方六段 + 65s 段表）；被新配方触及的四处既有闸同步更新：`dot-wave` 卡数 61→65、`file-size-guard` 棘轮补登、`recipe-judge-expressiveness`（`demo-explainer` 进库后「高能量向」2 套过，区分度仍在 3/5 被拒）、`render-recipes` R·⑤ 零素材白名单。
- **验证**：`typecheck`（三份 tsconfig）/ 拆步 build（tsdown + tsc host + tsc client）/ `verify:loader` / 七道生成物漂移闸 / `test:smoke` **4238 · 4238 全绿**（名单外新增 0）。**反向变异 3/3**：① 箭头模板改回「钉起点 + nudge」⇒ 受力箭头用例变红（注：首版该用例只比位移量，变异**没变红**——测试自身漏洞，已收紧为「逐段尖端 = 主体左缘」再变异才红）；② `periodSec` 写死 3 ⇒ DEM1 用例 + 配方时间轴用例双红；③ `RECIPE_DATA_MAX_DEPTH` 4→99 ⇒ 嵌套通道用例红。三处还原后全绿。
- **65s 雪橇实证（`scripts/probe/cv498-demo-explainer/`）**：按段表重编（hook5 / subject12 / demo15 / analogy15 / anchor10 / outro8 = 1950 帧）走 `planRecipe` 出图：**63 轨 / 48 animate 段 / 19KB**（对照 CV-497 手铺版 56 轨 / **845 段** / 163KB）。真实隐藏窗口 + 真实 render-host bundle 渲两遍（baseline / mutated 只差三处 `data`）：各 1950 帧 / 960×540 / 65.0s / 3.99MB / **运行时 warnings 0**。**像素证据**（`diff-frames.mjs` 逐帧灰度差，480×270）：**483 / 1950 帧变化（24.8%）**，恰好落成 10 个区间——subject 6 段（162–499，段窗 150–510）+ analogy 4 段（1012–1391，段窗 960–1410）；**未改 data 的段逐字节相同**（frame 30 / 600 / 1500 的 PNG md5 一致），frame 900 曾出现的 max 15 边缘鬼影经差分图判定为 H.264 lookahead 量化噪声（无形状位移），最终版亦归 0。
- **如实交代（不影响验收，全部留档）**：① 校验器仍有 4 条建议级告警：ML-17（配方骨架无常驻底板 —— 配方层没有 `carry[]` 声明通道，属结构性缺口）、ML-01/ML-07（ANA1 左右面板同帧起动画 —— 对比卡必须同相位，刻意不错峰）、ML-02 ×20（A2 hook 卡与旧卡的退场缺失，非本批卡）。② 探针两处自身缺陷已修：缺字体同源路由导致「字体面未就绪」告警 + 文字回退系统字体；commit 信封 `warnings` 是二次 `JSON.stringify` 的字符串（`api.ts:1338`），直接 `length` 得到的是字符数——修完 warnings 归 0。③ 本批未做真机（桌面端 agent）编排验收，需要用户在桌面跑一支「演示类科普」确认三档入口（模板无专用 / 配方 39s+ / DEM+ANA1 直编）。

#### CV-499 · 卡片互斥收口：选卡纪律 + spec 主角 lint + usedCards 兜底（2026-11-30）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **起点**：`plans/2026-11-30-卡片体系真机验收-互斥缺口修复与收尾-交接.md` §2/§3。真机 session-c59eaebb（话术 5）实测：第一段 `list_cards` 是教科书级调用（11 张候选 → ≥2✅ 列给用户挑），但**全程只调了 1 次** —— 第三段「点亮的回响」既没重新检索也没传 `usedCards`，最终 manifest 里 dotWave 轨 ×2（s1 / s3 两段都当主角），assistant 回复 0 次提到互斥。**定性：agent 行为纪律缺口**（判据在工具内工作正常，工具不被调用就不判），不是机制缺陷。
- **落地（三层；交接只写了前两层，第三层是本批补的机制兜底）**：
  - **层 1 · 文案纪律**（三处同口径）：`skills/code-driven-explainer/SKILL.md` 选卡指针行、`src/host-tools-cards.ts` 的 `list_cards` description、`skills/canvas-studio-creation/references/intent-card.md` 的 structure 裁决行 —— 统一写「**每一屏/每一段选卡都要重新调 `list_cards`**，并传全片已用 `usedCards`（滚动互斥），不许复用上一段候选集；首尾呼应等有意重复须在回复里显式声明」。三处都带 session-c59eaebb 实证锚点（否则模型会把它当泛泛建议）。
  - **层 2 · spec 级 lint**（`content-spec.ts` 新导出 `specLeadCards()` + `validateContentSpec` warning）：同一卡 id 在 ≥2 段当**段落主角** ⇒ 一条 warning，点名卡号与全部段 id，并给两条出路（下一段 `usedCards` 会判 ❌ / 显式声明刻意重复）。**只 warning 不硬拦** —— 首尾呼应是常见合法编排，硬拒会造出「合法片落不了地」的假缺陷。判据边界写死：段级 `card`，或段内**唯一单元**的 `card`；一屏多单元 = 同屏并置的合法组合，不参与判定；未注册卡不重复计（已各自报占位回落）。
  - **层 3 · `usedCards` 自动兜底**（`list_cards.specPath` 语义升级）：原实现只「注明 spec 内选卡判据同样适用」，现在**真读 spec**，用同一个 `specLeadCards()` 提取已用主角卡并入 `usedCards`（与显式入参**取并集**，谁也不覆盖谁）。理由：只靠文案要求模型「记得传全片已用集合」是一条已知会失效的路径（本轮实证就是忘传），而 `specPath` 本来就在手边。**读失败不抛** —— 只读工具不该因路径写错整段卡死；回执如实写「读不出来、别指望它兜底」。
- **为什么层 3 必须复用层 2 的 `specLeadCards()`**：两处各写一套判据迟早会漂（一处认多单元、另一处不认），就会出现「回执说没重复、校验器说重复」的自相矛盾。判据边界因此只有一个实现点。
- **涉及文件**：`src/remotion/content-spec.ts`（新导出 + 互斥 warning）、`src/host-tools-cards.ts`（specPath 读 spec / 并集 / 回执 / 参数描述）、`skills/code-driven-explainer/SKILL.md`、`skills/canvas-studio-creation/references/intent-card.md`、新 `tests/spec-card-lead-mutual.test.mjs`（6 条）、`tests/list-cards-gate.test.mjs`（+1 条）。
- **验证**：`typecheck`（三份 tsconfig）/ 拆步 build（tsdown + tsc host + tsc client）/ `verify:loader` / 七道生成物漂移闸 / `test:smoke` **4245 · 4245 全绿**（4238 + 本批 7 条）。**反向变异 3/3 全部先变红再还原**：① 阈值 `< 2` → `< 1` ⇒ 4 条红；② 多单元段「取第一个当主角」⇒ 专为它设计的那条红；③ `usedCardsAll` 不并入 spec 已用 ⇒ `list_cards` 兜底用例红。
- **已知边界（不是缺陷，留档）**：① 配方路径（`planRecipe`）不经过 `validateContentSpec`，所以 `demo-explainer` 在 subject/demo 两段都用 DEM1 **不会**触发告警 —— 配方内建重复是设计意图，正确。② 不加 `lintSuppress` 豁免字段：spec 侧 warning 本来就不阻断（`scaffoldFromSpec` 只把 warnings 抄进回执），加一个只有 spec 存在的豁免字段，收益低于契约复杂度。③ 层 1 是 prompt 文案，无行为断言可写；它的实际效果只能靠真机话术 5 重跑验证（见本批验收清单）。

#### CV-500 · HTML 原生渲染路线（web-native 全链 + A/B 对照，2026-12-01）

- **状态**：进行中（权威见 [STATUS.md](./STATUS.md) §4.1 索引表；本批跨 39 条任务，逐条状态见 [执行记录](./plans/CV-500-执行记录.md) §3）
- **优先级**：P1
- **起点**：需求正本 [`plans/HTML原生渲染路线-需求文档-20261201.md`](./plans/HTML原生渲染路线-需求文档-20261201.md)（v6）。路线动机：LLM 最擅长写 HTML/CSS，而项目已随安装包发货 Electron 内置 Chromium + ffmpeg ⇒ 不需要新依赖就能把「逐镜 HTML」渲成视频，且预览与成片共用同一条 seek 路径（「预览即成片」）。
- **与 Remotion 路线的关系**：**并存不替换**（§2 拍板）。Remotion 强在数据精确图表 + 音频编排 + 契约体检；web-native 强在全量 CSS 表达力 + 复刻已有页面 + 活预览。收敛条件（§2.5）未达成前不设默认偏好，本批不决定任何路线退役。
- **判据形态**：WN-01…09 预检（任一 error 阻断渲染）+ H1–H6 渲染硬约束 + 「同机同驱动」口径下的 PSNR ≥45dB / SSIM ≥0.999。
- **涉及文件**：`src/web-native/**`（新模块：preflight / bindings / render-seek / encode / render-host / tokens-* / workspace / metrics / snapshot-review / shard）、`src/host-tools-web-native.ts`（新）、`src/routes.ts`（S1 放行路由 + CSP）、`src/ffmpeg-run.ts`（`runFfmpegPipe`）、`tests/fixtures/web-native/**`（验收素材）。
- **验收素材**：雪橇页（`tests/fixtures/web-native/sled/`，已改 Noto 版）+ 6 个 LLM 样本（`tests/fixtures/web-native/llm-samples/`）+ S1 连通性手写 fixture（`tests/fixtures/web-native/route/`）。
- **验证**：待全批收口（全闸六步 + 真机全链路）。

##### CV-500 · 收口批 B0–B6（2026-12-04，已落地·待真机验收）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1；执行工单 = [`plans/CV-500-与-HyperFrames-执行总方案-20261204.md`](./plans/CV-500-与-HyperFrames-执行总方案-20261204.md)，逐条勾选见其 §12）
- **九条不翻案前提全部守住**：① 只 vendor 文本 + 1 个适配器（不注册 9 份 description）；② 上游零字节改动；③ 路线锁不整片一刀切（mixed 放行 / undefined fail-open）；④ web-native 不把 `segmentRef` 当硬闸；⑤ 响度不用 `bgmVolume` 修；⑥ `shards` 默认仍 1；⑦ TTS 预检在合成前；⑧ 交付未决项是「写」不是「读」；⑨ B3-3 取 A。
- **B0**：预览控制条不再被 `overflow:hidden` 裁（`stage` 加 `flex:'1 1 auto'` + `min-height:0`，控制条 `flex:'0 0 auto'`），静态回归 3 条 + 反向变异验红；渐进披露 resolver 改递归 `references/` + 去末尾标点 + 忽略占位名 `X.md` + 跳过目录指路，负向变异验红（这三条不是上游内容坏了，是门禁解析规则太窄 —— 因此**不改上游一个字节**）。
- **B1 路线锁**：`confirm_intent_card` 增 `route`（enum + `fields.route` 兼容解析），`parseRenderRoute` **先认 mixed**（混排片最容易被写成「web-native + Remotion」，先命中 web 会误锁）；`guardRouteLock`：web-native 拒 `scaffold_manifest`/`render_composition`（给三条出口 + 混排逃生口），remotion 只对 `web_render_timeline` 警告，mixed/undefined 全空；`route-ledger.ts` 按镜台账只提示不硬拒（会话隔离、空 shotId 不写）；`routing-prompt` 补「意图卡之前的加载纪律」+ 两个路线 skill 加负向前提块。
- **B2**：`mux.ts` 新 `planLoudnessCorrection` / `loudnessFixArgs`（`volume=XdB,alimiter=limit=0.7943:level=false` + `-c:v copy`），首混复测 → 校正 → `rename` 回原路径 → 复测，回执三行；超过 ±3dB 上限**不施加强制校正**并如实报告；`narration.ts` 新 `estimateNarration` / `judgeNarrationBudget`（4 字/秒 + gap），在**任何 synthesize 之前** throw（零额度消耗）；`render-anchor.ts` 新 `appendDeliveryOpenIssues` / `planDeliveryGaps`（只追加「已知未决」段、`issueKeyOf` 去列表符与 ⚠/❗ 去重、占位符归一），`compose_video` 交付前写入失败即阻断并点名。
- **B3**：`judgeShotCardPointer(..., { requireSegmentRef: false })`（找不到分镜卡仍硬拒）；`web-preview-store` 新 `webPreviewShotNoOfTitle` / `hasWebPreviewForNodeTitle` / `reopenWebPreviewForNodeTitle`（标题镜号 → 台账同号记录，**只比号不比字符串**：shotId 形态由模型决定）+ `getWebPreviewVersion`（布尔快照第一次开预览就永远 true，新镜按钮会停在旧状态）；`CanvasSurface` 三级判据（按镜 → 有镜号无记录不显示 → 无镜号回退「最近一次」）。
- **B4**：`render-timing.ts`（八阶段累计 + `otherMs` 不藏 + `wrap` 抛错也记账 + 每帧均摊 + `parallelizableShare`），`renderShot` 全段接线，`RenderReceipt.timings` 可选（七字段判据不含它），回执两行；`shard-ab.ts`（Amdahl 上限 + 现实估计「固定开销 × k」+ 四态判定，产出不一致判 `broken` 不参与加速比讨论）+ `scripts/ab-shards.mjs`（吃回执 JSON，缺 `timings` 退出码 2）。
- **B5**：`skills/hyperframes-mechanics/vendor/hyperframes/`（9 册 / 95 文件 / 719,308B；`manifest.json` 逐文件 sha256；LICENSE + NOTICE 写明来源/commit/未改动声明；不含 scripts/assets/mjs/mp3/woff2）+ 适配器 `SKILL.md`（12 条硬契约 / 9 册路由表 / 4 条 CLI 映射 + 51 条不可执行 / 遥测一律不执行 / 审批交回总纲 / 调研预算 2 册·4 文件·6 分钟）+ `platform.yaml`（hidden、无 stage、role=knowledge、slot=general）+ `meta.yaml`（只放署名）+ `BUNDLED_CATALOG` +1 条；`skill-tool-refs.collectFiles` 跳过 `/vendor/`（上游 161 个 snake_case 词一个都不是本仓工具）；**实测命令面 55 个动作**（4 映射 + 51 不可执行；12-03 文档原记 56，多的 1 个是 `hyperframes\npipeline` 折行散文误抽，已按 `[ \t]+` 口径剔除）→ `hyperframes-adapter.test.mjs` 对着 vendor 实际内容复核覆盖；bash 层 `tools/pre-execute` 拒绝 `npx hyperframes`（按「命令段 + 命令词」判，`grep`/`cat`/`git`/注释行不误伤，反向变异：宽判据 ⇒ 放行用例红）。
- **B6 门禁**：typecheck / build / verify:loader / `test:smoke` 全 rc=0，**4636 pass / 0 fail**（开工基线 4553；+83 条新测试，基线名单零新增红）。
- **中途修掉的真回归**：`guardSpecGate` 里我把「自动确认 intent 后重取快照」改成了 `const after`，导致拒收文案用**确认前**的 `missing`（该报 scaffold 缺项却报成 intent）—— `tests/req038-r7-spec-gate-auto.test.mjs` 当场咬住，已还原为 `let gate` + 重取快照。
- **⚑ 待真机验收（六项，验法与通过标准见执行总方案 §9 B6-1）**：① 预览控制条 `clientHeight ≥41px` 且不被裁；② 20s 科普片意图卡选 `route=web-native` 后不再读 `manifest-contract.md` / 不写 `build/manifest.json`；③ 同片混排能交付（`render_composition` 不被误杀）；④ 带 BGM 的 web-native 片首混偏差被自动校正；⑤ 超 20s 旁白在**合成前**报错且额度未花；⑥ 分片 A/B 真机数据（`shards` 1 vs 4 两份回执喂 `scripts/ab-shards.mjs`）。

#### CV-501 · HyperFrames 文本补全 16 份 + TTS 预算绕过堵漏（2026-12-04，2026-12-05 补登）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1）。**补登说明**：本批方案文档 [`plans/HyperFrames-资源补全-20261204.md`](./plans/HyperFrames-资源补全-20261204.md) §6 原定「未验收前不写 STATUS」；2026-12-05 经用户拍板（CV-502 拍板点 D1）按台账词汇补登，与 CV-498–500 同口径。
- **优先级**：P1
- **提交**（5 笔，均已在 origin/dev）：`98ee2dc704` HyperFrames vendor 补全 16 份知识 Markdown；`bd76661b59` 适配器口径补全（路由表两行指针 + 相对引用基准）；`30f6043e49` NOTICE 白名单口径与资源补全方案文档；`b996e26d7c` 适配器 §2 口径 719KB → 952KB 自查补漏；`bb8a1c60cc` 堵住 `tts_narration` 预算拒收后换工具绕过（真机④）。
- **待验收**：真机验收项见方案文档 §6 与 CV-500 B6-1 第 ⑤ 项（超 20s 旁白在合成前报错且额度未花）。
- **已知后续**（不属本批）：日晷会话 `ca6489da` 实测预算预检**误拒**了放得下的稿子（373 字按 4 字/秒估成 95.5s，该音色实测 6.85 字/秒）且不认 `speed`，「拆成两次调用」成了绕过口径 —— 校准方案见 CV-502 的 S5（默认 5.0 + 项目实测校准 + 1–1.15 倍放行带）。

#### CV-502 · 日晷会话回灌批：管线回工具 + 判据补盲 + 能力补缺（2026-12-05）

- **状态**：进行中 —— **第 1 批（S1–S5）已落地·待真机验收**（见下方第 1 批小节）；**第 2 批（J1–J7）已落地·待真机验收**（见下方第 2 批小节）；**第 3 批 N1–N7 已落地·待真机验收**（见下方第 3 批小节；N4 已在第 2 批合做，N5 按设计稿 A+B 落地）；三批真机验收均未跑；追加候选 T/F/Q 组 **D13–D20 已拍板**，**第 4 批 T1 / F1 / F2 已落地·待真机验收**（见下方第 4 批小节；F3/Q4 设计稿已出·待过目，F4/Q1/Q2/Q5 未开工）。权威见 [STATUS.md](./STATUS.md) §4.1
- **优先级**：P0
- **起点**：会话 `ca6489da`（2026-12-04 19:37 → 12-05 10:22，「从古到今的计时方式」60s 科普片）复盘 [`plans/日晷会话复盘-20261205.md`](./plans/日晷会话复盘-20261205.md)（核验修订版：初稿 20 处勘误见其附录 A）；开发文档 [`plans/日晷会话回灌批-开发文档-20261205.md`](./plans/日晷会话回灌批-开发文档-20261205.md)（逐项现状行号 / 做法 / 反向测试 + 拍板 D1–D12 + 追加候选 T/F/Q 组）。
- **规模**：327 步 / 有效轮次 4h33m43s / 321 次工具调用 / 46 次逐镜渲染；终版 60.000s / 3840×2160 / 30fps，可用。
- **范围**（三批，D12 先做第 1 批）：
  - **第 1 批 稳定性小修 S1–S6**：渲染前预检带上盘上 `data.json`（S1）/ timeline 旧产物判定纳入 `data.json` 与 `tokens.css`（S2）/ `web_render_timeline` 描述 ↔ 参数 ↔ 实现 ↔ skill 四处统一 + 文档↔schema 一致性闸（S3）/ 绕过有回执、只提示（S4）/ TTS 预算校准（S5）/ 补登 CV-501（S6，本次已完成）。
  - **第 2 批 判据与可观测 J1–J7**：首帧与切点判据（J1）/ 401 自愈（J2）/ 改稿预算计入渲染（J3）/ 档位自动升级（J4）/ 回执指引统一（J5）/ 预检扩面（J6）/ 会话体检脚本（J7）。
  - **第 3 批 能力补缺 N1–N7**：按镜排旁白进 timeline（N1）/ 覆盖度闸（N2）/ hook 音画对齐（N3）/ 评审图大格版（N4）/ 脚本化改稿通道（N5，先出设计）/ skill 机制镜写镜前检查（N6）/ 首 token 延迟取证（N7）。
  - **追加候选（D13–D20 已拍板 2026-12-05 → 第 4 批，未开工）**：托盘版本收纳 T 组（`web_render_shot` 产物不进版本链，138 个托盘成员全部可见）/ 失败节点分层 F 组（拒收撤占位、「谁来修」归位、自愈标记）/ 首稿质量门槛 Q 组（自检表加内容项、评审图原分辨率、意图卡验收要素）。拍板结论见开发文档 §7.4。
- **涉及文件**：`src/web-native/{render-shot,route,timeline,mux,snapshot-review,metrics}.ts`、`src/web-native/rules/bindings.ts`、`src/host-tools-web-native.ts`、`src/gateway.ts`（J2 重试策略挂点）、`src/inspect-image.ts`（J1 像素统计复用）、`src/host-tools-canvas-asset.ts`、`src/narration.ts`、`src/bash-policy.ts` + `src/bash-command-policy.ts`、`src/tool-error-boundary.ts`、`src/errors/catalog.ts`、`src/asset-capture.ts`、`src/client/index.ts`、skill `references/{toolchain,intent-card,quick-reference,web-native-authoring}.md`、新 `scripts/session-review.mjs`。
- **验收素材**：会话产物夹具 —— `canvas.json`（181 节点 / 138 托盘成员）、终版成片（5 个压黑切点里的 4 个 + 39s 干净切点）、TTS 373 字稿、镜 2 / 5 / 6 镜页（`var()` 进 SVG 属性 / `<svg>` 内 `<div>` / `stroke-dasharray` 不符）。位置与精确计数见开发文档 §10.4 / §10.5。
- **验证**：第 1、2、3 批见上方小节；N5 待设计。DoD = 每条反向测试 + 每笔 smoke 绿 + 批次尾全量闸 + 用上述夹具回灌复跑；真机 = 同一需求重跑日晷片（开发文档 §6.3）。

##### CV-502 · 第 1 批 稳定性小修 S1–S5（2026-12-05，已落地·待真机验收）

- **S1 渲染前预检读盘上 `data.json`**：`render-shot.ts` 预检前经 `readShotBindings()`（`workspace.ts` 新增）读镜目录的 `data.json` —— 存在即传 `bindings`（WN-07 做键名对账，缺键 = error、不建窗）；文件在但读不出来（非法 JSON / 顶层不是对象）经新增的 `PreflightOptions.bindingsError` 判 error。`route.ts` 下发时注入失败不再静默（`console.warn` 留痕；文件缺失的静态镜照旧静默）。
- **S2 timeline 旧产物判定纳入 `data.json` / `tokens.css`**：`judgeSegmentReuse` 的源文件从 1 份扩到 3 份，任一比 mp4 新即重渲并在回执点名是哪几份改过；`shotPaths()` 增 `tokensPath`。
- **S3 契约统一 + 一致性闸**：`web_render_timeline` 描述按实现改写（就地混音 / 自动校正响度 / 自动交付 / 不要手写 ffmpeg）；skill 四处同步（`toolchain.md` 表格行与混排段、`intent-card.md`、`quick-reference.md`、`web-native-authoring.md`）。新增 `tests/web-native-contract-sync.test.mjs`：schema ↔ `toolchain.md` 表格行**双向**对账、禁止矛盾说法回潮、S2 接线守卫。**闸一上来就咬出存量漂移**：`web_write_shot_html.script`、`web_render_shot` 的 `width / height / fps / withCover / withSnapshot / shards`、`web_preview_open` 的 `width / height` 共 9 个参数从未登记，已补。
- **S4 绕过有回执（拍板 D2：只提示不拦截）**：新模块 `web-native/bypass-notes.ts`。
  - bash：`tools/execute` 环绕中间件（`bash-command-policy.ts`，`index.ts` 传入 `projectDirOf`）在**成功结果尾部**追加提示。判据 = 命令段的命令词是 ffmpeg，且命中 `-f concat` / 滤镜图 `concat=` / `amix|amerge|adelay|loudnorm` / 「≥2 路 `-i` + `-map`」手工封装；输出 `-f null` 的纯测量不算。切段时引号内的 `; | &` 与换行不切（滤镜图跨行写在引号里）。**用会话 `ca6489da` 的 138 条真实 bash 命令校准**（落地后按日志精确重数）：手工拼片 / 混音 / 封装 19 步全部命中；同一条手工链上另有 3 条不提示 —— 2 条纯测量（按设计）、1 条对混音结果做单输入增益 + 限幅（判据只认拼 / 混 / 封，且它前后两步都已命中）；其余 116 条（抽帧裁图 / ffprobe / 静音检测 / 读写文件）零误报。
  - `attach_canvas_asset`：web-native 项目 + 整片级视频（未绑 `shotRefs`）+ `deliver/card.json` 没有 web-native 路线 ⇒ 回执尾行指回 `web_render_timeline`（已渲的镜会复用）。同时删掉回执里不成立的「版本齐备」（这条路径不写版本链）。
- **S5 TTS 预算校准（拍板 D4）**：默认语速 4 → **5 字/秒**；**优先用本项目实测语速**（`measureNarrationCps`：画布上 ≥3 段合格配音节点的中位数，夹在 2.5–10；`readMeasuredNarrationCps` 读画布）；估算**乘 `speed`**；三档 = ≤ 目标放行 / 超出 **15%** 以内放行并带「预算贴线」警告 / 超过才拒（原「5% 或 0.5s」静默余量并入放行带）。拒收文案重写：出路 ① 提速 ② 删稿 ③ 加长目标；堵住「换 `tts_voiceover`」与「拆成多次调用」两条绕路；放手跑模式下给自助出路、确认模式才先问用户。**拆批台账**（`budgetKey` = projectId，内存态、30 分钟过期）：一次拒收之后，同项目同目标的后续批次合计受同一上限约束；写了 `shotRef` 的段同一镜以最新一次计（重配不重复累计）；累计拒收不清台账。回执新增 `estimatedCharsPerSecond` / `charsPerSecondSource`（schema 同步）。
  - 「4 字/秒」口径：`host-tools.ts` 5 处、`toolchain.md`、`docs/canvas-studio-tools.md` 统一为「写稿按 4 字/秒保守估；预算预检默认 5、有实测用实测」。写稿类 skill（`voiceover-writing` / `bible-story-director`）与字幕回退速率（`remotion/timing.ts`）**未动** —— 它们是写稿与字幕的保守口径，不是预算预检。
- **验证**：typecheck 三套 tsconfig 全 rc=0；build rc=0；`test:smoke` **4708 / 4708**（开工基线 4636，+72 条：新文件 `web-native-contract-sync` / `web-native-bypass-notes`，扩 `web-native-render-shot` / `web-native-preflight` / `web-native-timeline` / `tts-narration-precheck`）。**反向变异 9 处逐一验红**：S1 不传盘上 data / S2 只比 index.html / S3 描述回潮 / S3 表格漏登记 / S4 探测器失效 / S4 不接中间件 / S5 默认回 4 / S5 不乘 speed / S5 不接实测。
- **⚑ 待真机验收**：① 同一需求重跑日晷片，看 `web_render_timeline` 是否被调用、S4 提示命中率（连续两个会话提示无效再议升级为拦截）；② 只改 `data.json` 文案后拼片，该镜应自动重渲；③ 脚本改坏 `data.json` 后 `web_render_shot` 应被预检挡下；④ TTS 373 字 / 60s 在项目有已合成样本后不再被拒，回执显示「本项目实测语速」；⑤ 拆成两批合计超限时第二批被拒。

##### CV-502 · 第 2 批开工前核实 + D13–D20 拍板（2026-12-05，已落档·未动码）

- **核实结论**（逐条现状、符号定位与订正见开发文档 §10.1）：J1 / J5 / J6 / J7 与方案一致，可直接做；J3 的预算触顶条件实为「预检失败次数」而非写入次数，渲染事件既不计预算也不带档位；J4 盘上没有逐镜档位记录，需按分辨率推断并把档位记进渲染事件；J7 要新写 `scripts/session-review.mjs`（`analyze-session.mjs` 是后端接口画像，六项都不覆盖）。
- **J2（401 自愈）三项事实**：① 挂点在 `src/gateway.ts` 的 `gatewayProfile()`，不在 dsh-plugin-desktop；上游 `retryableCodes` 是整体替换、退避全码共享；凭据每次请求重新解析，重试能拿到新 token。② 唯一真实样本里凭据靠渲染端推新 token 恢复（宿主日志 20:28:45），距首个 401 约 5 分 50 秒，D5 的重试窗口约 110 秒，推演只能把手动失败从 5 次降到约 2 次。③ 转录里的 `Error: 401` 桌面侧改不了（上游 `RequestErrorAction` 只能重试或放行），失败提示落 run 结算桥的 `lastRun.reason`（左栏徽标 hover 可见；显眼的动作条属第 4 批 F4）。
- **拍板**：D13–D20 全部按开发文档 §7.4 建议执行（T / F / Q 组并入第 4 批、未开工；D18 使 J5 与 N4、Q3 合做，N4 从第 3 批提前）；J2 本批按 D5 原样 + 失败提示落地，「首次 401 时渲染端主动刷新 token」先出设计（开发文档 §10.3），待过目。
- **交接**：第 2 批内部建议顺序 J3+J4 → J6 → J1 → J5（+N4+Q3）→ J7 → J2（未拍板）；夹具与校准数据见开发文档 §10.4 / §10.5；第 1 批真机验收五项尚未跑。

##### CV-502 · 第 2 批 判据与可观测 J1–J7（2026-12-05，已落地·待真机验收）

- **J1 首帧与切点判据**：新 `src/web-native/frame-coverage.ts` —— 96×54 缩略、四边像素中位数当底色（不写死深色底）、与底色差 >18 算有效像素、<2% 报 warning（D3 不挡渲染）。`web_render_shot` 回执加「首帧自检」；timeline 拼完逐切点取切后连续 2 帧的最低占比并汇总压黑切点。**真机夹具校准逐点一致**：封面压黑 5/6，切点 6.0s 1.1% / 17.0s 0.0% / 28.0s 0.8% / 50.0s 1.4% 告警、39.0s 3.4% 通过。
- **J2 401 自愈**：`gatewayProfile()` 加 `GATEWAY_RETRY_POLICY`（默认 5 码 + `AUTH`，10s 起 / 上限 40s / 最多 4 次），并纳入 `gatewayFingerprint()`（否则登录路径 reconcile 会跳过重写）。新 `src/last-run-reason.ts`：`turn/end` 的 `AUTH` 写成「登录态失效……点继续，不要新建项目（原文）」；转录里那行 `Error: 401` 上游不允许改写。行为测试（假适配器两次 401 后 200）留真机注入，本批用上游 `resolveRetryPolicy` 证明形状可被注册接受。
- **J3 改稿预算计入渲染**：写入侧触顶改为「累计写入 ≥10 **或** 预检失败 ≥10」；新增 `judgeRenderBudget`（第 6 次渲染提示，给出裁图 / 换机位 / 脚本通道三条出路）。渲染事件新增 `quality`，且只在真启动渲染后记录（预检挡下的不再算渲染尝试）。
- **J4 档位自动升级**：新 `judgeArtifactTier`（画幅 1x = 草稿/降级、2x = 正式、其它 unknown）；timeline 显式传 `quality: high/standard` 时把盘上 1x 草稿镜按该档重渲并点名，缺省只提示「含 N 镜草稿档」；unknown 不升级（避免无谓重渲）。
- **J5 + N4 + Q3 回执与评审图**：`web_render_shot` / `web_render_timeline` 回执统一「**机器已判** / **人眼只判**」两段式；`snapshot-review` 新增 2×2 @960px 大格图（复用同一批抽帧，取首 / 1/3 / 2/3 / 末 4 帧），落卡「`<shotId> 评审大图（2×2）`」并写入 sidecar；回执标注小图 360px / 大图 960px 各约原分辨率几成，补「缩略图看不清 ≠ 没问题」。
- **J6 预检扩面**：新 `src/web-native/rules/authoring.ts` —— WN-11 SVG 表现属性里的 `var()`、WN-12 svg 内游离 `<div>`（跳过 `<foreignObject>`）、WN-13 `stroke-dasharray` 与线长不符；三条均 warning。WN-13 只判「周期为线长 0.5–1.5 倍且差 > max(2px, 2%)」，装饰性虚线不误报；`<path>` 暂不判、带 `pathLength` 免判。三个 reject 夹具 + skill 规则表同步。
- **J7 会话体检脚本**：新 `scripts/session-review.mjs` —— 多帧 zstd 解码、轮次表、工具直方图、**管线绕过检查**（timeline 调用 vs 手工 ffmpeg，复用 S4 判据）、逐镜写入/渲染次数、托盘未标记版本与逐镜宽度、整步耗时分桶、封面与切点占比；纯函数 export 供对账测试。**真机对账全中**：12 轮 / 321 工具 / bash 138 / timeline 0 / 手工拼片 19 步 / 逐镜渲染 2·12·6·8·8·10 / 托盘 142 个成员 0 个带版本链 / 封面压黑 5、切点压黑 4。「首 token」日志无时间戳（D11），改报整步耗时并注明。
- **验证**：typecheck 三套 tsconfig rc=0；build rc=0；`verify:loader` 通过；`test:smoke` **4732 / 4732**（开工基线 4708，+24）。反向变异：J3 渲染预算不数渲染事件 / J1 全黑帧与含主体帧的判据 / J6 三条规则各一 reject 夹具 / J2 AUTH 分支删除 / J5 大图尺寸与单格像素标注 —— 均逐一验红。
- **⚑ 待真机验收**：① timeline 调用 ≥1 且切点告警被处理；② 第 6 次渲染 / 第 10 次写入出现预算提示；③ 显式 `quality: "high"` 时草稿镜自动重渲；④ 三张历史问题页各命中一条 WN-11/12/13；⑤ 401 自动重试、仍失败时 hover 显示「不要新建项目」；⑥ 体检脚本复跑数字与人工复盘一致。第 1 批五项仍未跑。

##### CV-502 · 第 3 批 能力补缺 N1–N4 / N6 / N7（2026-12-05，已落地·待真机验收；N5 待设计）

- **N1 按镜排旁白**：`web_render_timeline` 新增 `narrations?: [{ path, shotId }]`，按镜起点 `adelay` 落位、多段先 `amix` 再与 BGM 混；与 `narrationPath` 互斥。execute 校验 path 存在、shotId 在 `shotIds` 里、同镜只一段、旁白超镜长只 warning；mux 新增 `narrations` 输入与 `adelay + apad` 链。参数已登记 schema / `param-guard.ts` / `toolchain.md` / 速查页 / 意图卡 / 分册。
- **N2 覆盖度闸**：新 `src/web-native/narration-coverage.ts` —— `silencedetect` 只跑一遍，按镜窗口求交，**<60% warning**；单文件旁白与逐镜旁白都统计，回执给出逐镜占用率。检测失败按全静音保守处理。
- **N3 hook 音画对齐**：新 `src/web-native/hook-alignment.ts` —— `data-hook` + 静态 CSS `delay` 推断出现时刻，与旁白起点偏差 **>1s warning**；旁白已结束才出现会额外点名（真机镜 6 形状命中）。只读静态 CSS，`style=""` / JS 动态类判不到。
- **N4 评审大格图**：已在第 2 批 J5 与 Q3 合做，无重复改动。
- **N6 机制镜检查**：`web-native-authoring.md` §3.5 新增「要素清单 / 机位逐项可见 / 渲后逐项给证据」，禁止 `acceptable` / `good enough` 放行；§8 自检扩到 11 条，`toolchain.md` 指针同步。
- **N7 首 token 取证**：新增 [`plans/网关首token延迟-取证与交接-20261205.md`](./plans/网关首token延迟-取证与交接-20261205.md)：现有 321 请求数据、排除假说、`session-review` 整步耗时口径、网关侧需补字段（`firstTokenMs` 等）与验收；仓内不改网关。
- **N5 脚本化改稿自动复检**：新 `src/web-native/script-recheck.ts` —— bash / `write` / `edit` 成功后按镜路径 + 写入意图识别受影响镜，复用 S1 盘上 data + 预检 + **真跑 `applyBindings` 试算**，回执点名缺键与「整页不会注入」；`web_preview_open` 加注入自检（预览不经过渲染前预检）；mtime+size 指纹去重。根因核实：`cp` 不是绕过注入（注入在下发时），而是生成器新增 `data-bind` 而 `data.json` 缺键、`applyBindings` 全有或全无 ⇒ 18 处 `___` 入片。真实回放 138 条 bash → 31 条命中 / 5 镜。设计稿与前因后果见 [`plans/脚本化改稿自动复检-N5-设计-20261205.md`](./plans/脚本化改稿自动复检-N5-设计-20261205.md)。
- **验证**：typecheck / build / verify:loader 通过；`test:smoke` **4749 / 4749**（第 2 批 4732，+17）。反向测试：N2 39% 窗口报 warning、87% 放行 + 真音频静音检测；N3 6200ms hook / 6100ms 旁白结束验红、800ms 验绿；N1 互斥 / 未知 shotId / 重复镜 / path 不存在 / 超出成片均拒，真混音验成片不被拖长；N5 只读命令零触发、缺键点名、指纹去重、预览源码守卫。
- **⚑ 待真机验收**：① 6 段 `tts_narration` 直接传 `narrations`，一次 timeline 得到 −16 LUFS / 真峰 ≤ −2 dBTP / 带血缘交付卡；② S5/S6 39% 旁白被报 warning；③ 镜 6 追问句形状被报 warning；④ 机制镜按 §3.5 先写清单；⑤ 网关侧 `firstTokenMs` 与体检脚本整步耗时对账；⑥ 脚本改稿后回执立刻出现复检行、预览提前显示缺键。第 1、2 批真机项仍未跑。

##### CV-502 · 第 4 批（部分）T1 + F1 / F2（2026-12-05，已落地·待真机验收）

- **T1 托盘版本链**：新 `src/web-native/render-version.ts`。`web_render_shot` 绑卡后按「同分镜卡 + 标题 `<shotId> 成片`」找活动旧成片：新成片 `shotVersion = 链上最大 + 1`、`supersedes = 旧成片 id`；旧成片与 `${shotId} 封面 / 抽帧评审 / 评审大图` 一并 `supersededBy = 新成片`；回执报真实版本（「第 N 版，取代 X 个旧成片 + Y 个旧封面/评审图」）。**顺手修 `toggleRetire` 链尾**：三连渲后恢复 v1 时作废链尾 v3，而不是只作废直接 `supersededBy` 的 v2（否则 v1/v3 两份 active）。
- **F1 拒收撤占位**：`error-system` 新增 `codeRecoverableBy(code)`；`asset-capture` 在「无 user 受众」之外再判「恢复者不是用户（AI 自愈 / 无人可恢复）⇒ 撤占位」，同时清占位计时器与在飞渲染计数。`canvas-node-state-map.md` 的待修条目标记已修；`CS-USER-ERR` 中真正需要用户处理的（素材缺失 / 登录 / 余额）保持红卡。
- **F2「谁来修」归位**：新错误码 **`CS-AGENT-FIX`**（audience `['agent']`、`recoverableBy: 'ai'`）：TTS 预算预检 / 拆批超限 / 空文本 / 非法 fps / lines 空或超段数 / 首段锚解析失败 / 参考句柄误用 / 意图卡字段数超限，从 `CS-USER-ERR` 迁出；执行期失败与用户类错误保持原受众。
- **验证**：typecheck / build / verify:loader 通过；`test:smoke` **4755 / 4755**（第 3 批 4749，+6）。新 `tests/web-native-render-version.test.mjs`（三连渲 / 伴随图 / 恢复链尾 / 误伤对照 / 接线守卫）、扩 `asset-capture` / `error-system` / `shot-versions` / `tts-narration-precheck`。
- **⚑ 待真机验收**：① 同镜连渲 3 次托盘只剩最新版、封面/评审图一起折叠、废弃节点可回显与清理；② agent 自愈类拒收后画布不留红标、转录仍有 `Error:`；③ 用户类失败仍留可重试红卡；④ 恢复旧版只保留一份 active。

##### CV-502 · 第 4 批（续）F3a 自愈失败标记 + Q4 验收要素（2026-12-05，已落地·待真机验收）

- **F3a 数据层**：新 `src/turn-failure-summary.ts`（`TurnToolEvent` / `summarizeTurnFailures` / `failureSummaryNote`）。`recoverableBy === 'ai'` 只在**同轮同名工具后续成功**后记 `healed`，否则 `agentPending`；`user` / `none` / `unknown` 分桶；取消忽略。
- **F3a 接线与展示**：`asset-capture` 新可选 hooks `onToolFailure` / `onToolSuccess`；`client/index.ts` 在会话投影 `running` 翻转时轮初清空、轮末结算写入 store `turnFailures`（无失败写 `null`）；`MilestoneBar` 新可选 `failureSummary`（默认开关关闭 ⇒ 用户界面零变化）；`StudioFrame` 传当前项目 summary。
- **Q4 契约与校验**：`StoryboardShot.acceptance?: readonly string[]` + `normalizeAcceptance`（只收 string / trim / 去空去重 / 6 条 / 每条 80 字）；§04 加两条 warning（未写总数、机制镜点名），**不阻断**存量项目。
- **Q4 展示与口径**：`storyboard-render` 在 shot「画面」格追加 `<ul class="acceptance">`（转义 + 差异标记），覆盖层只读可见；`write_storyboard` 示例/说明与 `shot-format.md` / `web-native-authoring.md` 同步。设计稿 §3.3 的 `list_shots` 输出与 `web_render_shot` 回执条数**未实现**（前者是画布视频列表，后者留 Q5）。
- **验证**：typecheck / build / verify:loader 通过；`test:smoke` **4765 / 4765**（T1/F1/F2 时 4755，+10）。新 `tests/turn-failure-summary.test.mjs`（8 例）+ 扩 `asset-capture` / `storyboard-contract` / `storyboard-render`。
- **⚑ 待真机验收**：① `CS-AGENT-FIX` 被 agent 自行修好后，内部里程碑行说「已由 agent 自行处理，无需操作」；② 用户可修失败说「N 处需要你处理」且不被后续成功抹掉；③ 覆盖层逐镜可见 `acceptance` 且只读；④ 缺字段存量项目照常落地、只有 warning。F3b 并入 F4；F4 / Q1 / Q2 / Q5 未开工。

##### CV-502 · 第 4 批（收尾）F4 + Q1 / Q2 / Q5（2026-12-05，已落地·待真机验收）

- **F3b / F4 动作条**：`TurnFailureSummary` 加 `userCodes`；新 `src/turn-notice.ts` 把用户可修码映射成动作（`CS-AUTH-001` → 重新登录、`CS-BILL-001` → 订阅与积分、素材类码 → 素材库，最多两个），无入口时只给「在画布红卡重试 / 补齐素材」指引。新 `TurnNoticeBar` 挂在画布工作条下方：warn 态 = 有需要用户处理的事，中性态 = 本轮失败已由 agent 处理，`×` 收起；无专门按钮时不伪造重试入口。
- **Q1 自检内容项**：`web-native-authoring.md` §8 自检 11 → 13 条，新增「内容项（Q1）」：对照故事板 `acceptance` 逐项给证据、非机制镜也要过内容三问，禁止 `acceptable` / `good enough` 放行。
- **Q2 重复渲边界**：§7「每一档只渲一次」补边界 —— 约束同内容重复渲；发现要素缺失 / 几何不成立 / 机位看不见时改页面再渲**不算违规**，首稿允许并期待一轮「清单不齐就重写」。
- **Q5 首稿自评**：新增 §7.7 —— 首稿齐后逐镜对照清单写「✅ 证据 / ❌ 缺什么」，有 ❌ 直接重写，全 ✅ 才进交稿自检并交付；交付回复用一行说明自评镜数与重写镜数。
- **验证**：typecheck / build / verify:loader 通过；`test:smoke` **4770 / 4770**（F3a/Q4 时 4765，+5）。新 `tests/turn-notice.test.mjs`、扩 `turn-failure-summary` / `web-native-authoring`。
- **⚑ 待真机验收**：① 401 出现「重新登录」并可弹登录窗；② 余额不足出现「查看积分 / 订阅」；③ 素材缺失出现「打开素材库」；④ 全自愈时只有灰字、无按钮；⑤ 首稿不齐时 agent 自行重写而非交付。至此第 4 批开工项全部落地，剩第 1–4 批真机验收。
- **2026-12-06 真机首轮回灌修复**：日晷 15s 会话（3 镜 / 119 次工具 / 5 次失败）暴露两处验收级问题 —— ① `update` replays 使 F3 信号重复累计（56 处需处理 vs 实际 2 条），已按 `runId` 去重，并把 agent-only 码从「需要你处理」移到 agent；② 客户端陈旧保存冲掉 `supersededBy`，同镜两份 active，已在 `writeCanvas` 保护版本字段 + `readCanvas` 按 `supersedes` 自愈。Q4 `acceptance` 三镜齐全、Q5 首稿引用要素重写、终片 −16.0 LUFS / −2.00 dBTP 均符合预期；`test:smoke` 4784 / 4784。

##### CV-502 · 优化批 A–H（2026-12-06，逐项落地·待真机验收）

- **A 渲染前预览闸门**：`web-native-authoring.md` §7 的示例从「先 draft 渲 → 后预览」改成 `web_preview_open` 三帧（0 / 90 / 170，算法 0 / `frames*0.5` / `frames-2`）全部通过才 `web_render_shot`；写明预览不产生 mp4、不触发版本链，试错成本远低于渲一遍。新 `tests/web-native-authoring.test.mjs` 断言示例恰好三帧、正序、渲染调用排在三帧之后、`frames-2` 算法在场。门禁 typecheck / build / verify:loader 通过，`test:smoke` **4785 / 4785**（+1）。
- **B 机制镜 WN-14 几何 warning**：新 `src/web-native/rules/mechanism.ts` 纯函数 `checkSundialGeometry` + `WN_14_RULE`，opt-in `data-mech="sundial"`：太阳/影子同侧、影子起点离杆底 >1% 画幅、刻度/读数框出画幅、标签重叠 >10% 四类只报 warning，不改 `preflight.ok`。`web-native-authoring.md` §1 质量表加 WN-14、§3.5 给参数化 SVG 骨架（`data-mech-at/from/to/box`），说清标记只给预检看。新 `tests/web-native-mechanism-geometry.test.mjs`（正例 + 四反例 + 只 warning + opt-in/脏坐标）与 `reject/wn14-mechanism.html`；扩 skill 文案闸。门禁全绿，`test:smoke` **4793 / 4793**（+8）。
- **D 取证顺序（先 J5 大图后裁原图）**：`web-native-authoring.md` §7.7 自评与新增 §7.8 固定三级取证 —— ① 先 `read_image` `build/web-native/<shotId>-snapshot-large.png`（2×2 @960px，同图只读一次）；② 看不清才 `image_crop(rect)` 原抽帧的那一格；③ 仍判不了才读原画幅帧，`IMAGE_OFFLOAD_REQUIRED` 立即停止加图。`toolchain.md` 第 7 条同步。新 `tests/web-native-authoring.test.mjs` 断言三级顺序、路径、rect 与 offload 措辞。门禁全绿，`test:smoke` **4799 / 4799**（+1）。

- **C 无变更不重渲**：新 `src/web-native/source-fingerprint.ts`：对 `index.html` + `data.json` + `tokens.css` + 渲染参数（shotId / quality / fps / shotSeconds / canvas）做 sha256 指纹，sidecar 落 `<mp4>.fingerprint.json`；读不出 / 版本不符 / 产物丢失 / `force:true` 一律 fail open 重渲。`web_render_shot` 在渲染前判复用，命中直接回执「源码未变」并跳过绑卡、版本链与指标计数；失败清缓存、成功写缓存。新增 `force?` 参数同步 schema / `toolchain.md` / `param-guard.ts` / skill §7。新 `tests/web-native-render-fingerprint.test.mjs`（源变更 / 参数变更 / 缺产物 / 坏缓存 / 强渲）+ skill 文案闸，契约双向对账仍绿。门禁全绿，`test:smoke` **4798 / 4798**（+5）。
- **E TTS 文本+音色 hash 缓存**：新 `src/tts-cache.ts`，key 覆盖文本 / 声音设计 / 音色锚 / 语速 / 音高 / 逐段镜位 / 锚种子，落 `<project>/build/tts-cache/<key>.json` 只存节点句柄、URL、ffprobe 真值时长与 warnings（不存音频二进制）。`generateNarration` 按段读缓存：命中复用画布原节点、不花钱重新合成；首段未给显式锚时用自身文本做种子，后续段改用**首段实际节点 id**（首段改稿/重配换节点 ⇒ 后续段一起 miss，杜绝混入旧锚克隆的音频）；缓存读取异常、版本不符、坏 JSON 一律 fail open。Host 侧命中前查画布，节点被删 / 退休 / 已取代则 miss 重合成。结果新增 `cacheHits` 字段与回执警告，schema / 渲染文本 / `toolchain.md` 同步。新 `tests/narration.test.mjs` 四例（全命中、部分命中、key 七维、首段锚失效连坐）+ `tests/tts-cache.test.mjs` 两例（落盘往返、坏缓存 miss）。门禁全绿，`test:smoke` **4805 / 4805**（+6）。
- **F 会话体检成本账**：扩 `scripts/session-review.mjs`。新增 `activeIntervals`（相邻事件间隔 >5 分钟整段剔除，过夜 / 离场不算有效工时）、`toolSpans`（`tool/call` 到 tool 结果 / 下一步 / 轮末，未闭环截到最后事件）、`analyzeWorkTime`（有效工时、墙钟、离场时长、长暂停数、模型/工具毫秒与占比；工具区间与有效区间取交集，避免离场挂起算工具占用）、`isCompressionCommand` 与 `analyzeOperationCounts`（每镜渲染 / 压缩命令 / TTS 次数；压缩只认明确压缩器或 `magick|convert` 显式质量参数，不把 ffmpeg 渲染算成压缩）。`review()` 增 `cost` 字段，Markdown 增 §8 成本账。新 4 条测试（长暂停剔除、未闭环截断、压缩/TTS/渲染计数、报告段落）。门禁全绿，`test:smoke` **4809 / 4809**（+4）。

- **G 决定性技术约束决胜条款**：`clarification.md` 入口分流新增「决胜条款」表：自定义矢量 / 手绘路径 / 非中心旋转轴 / 精确 `transform-origin` / CSS transform 链 / 自由排版 → **web-native**；标准图表 / 字幕卡 / 时间轴、数字精确帧级对齐 → **Remotion**。决胜序「决定性技术约束 > 模板 / 配方 / 卡的 ✅ 命中数 > 模型偏好」，**按镜判**（同片可混排），视觉风格镜不因模板命中改道、数据讲解镜不因「想自由排版」丢数字精度；路线写进 `defaults.route` 后续不再重开，改路线只走 H 的 `route`-only 修正。新 `tests/intent-card.test.mjs` 两条文案闸（决胜表点名四类约束 + 决胜顺序 + 按镜判；路线修正指向 route-only 口径）。门禁全绿，`test:smoke` **4811 / 4811**（+2）。
- **H 路线修正只重问 route**：`intent-card.md` 新增「路线修正」段：路线要改（路线锁拒收 / 用户改主意 / 技术约束判错）时只重调一次 `confirm_intent_card`、只提交一个 `route` 字段（给单字段 JSON 示例 + 显式 `route` 必须一致 + `question` 写「只需确认路线改动」），**禁止重发** `duration` / `voice` / `audience` / `aspect` 等已裁决字段（真机第二张完整卡 113s、零信息增益）。`clarification.md` 决胜条款、`host-tools.ts` 工具描述、`tool-error-boundary.ts` 两处路线锁拒收回执统一指向该口径。新 `tests/route-correction.test.mjs`（2 条文案闸：单字段 JSON / 禁重发 / 显式 route / 两处回执同口径）+ `spec-gate-route.test.mjs` 行为测试（单字段改锁生效且不被旧路线拽回）。G/H 合并门禁全绿，`test:smoke` **4814 / 4814**（G +2、H +3）。

#### CV-503 · 真人音色模板发现 + voice-refs 发布化（2026-12-05）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **详情**：发布版需要「选音色」能力，但两端各缺一块：Edge TTS 的 303 条试听样本是研发产物（微软授权不允许再分发），真人模板 57 条已随包却没有发现入口 —— 模型只能猜路径，等于不可用。**① 新工具 `list_voice_templates`（第 62 个）**：`lang` / `gender` / `age` 过滤（大小写不敏感、`zh` 命中全部中文变体、性别 / 年龄接受中英文别名），回执给每条样本的绝对路径 + 落地三步（`attach_canvas_asset` → `add_to_library` → `refaudio: "lib:<id>"`）；路径解析拒绝绝对路径与 `..` 越界，空 `durationSec` 归一为 null，文件缺失在回执告警，非法过滤值不再当「不过滤」（否则模型会误以为筛选生效）。**先查库再查模板**：资产库里已有「音色模板 · …」时直接 `list_library_assets(category="voice")` 拿 `lib:<id>`，不重复入库；只有库里没有目标语言 / 年龄才走模板路径。**② 选型知识进 skill**：新 `references/voice-selection.md`（30 语言 + 9 方言 + 七维映射 + 场景速查 + 反模式），SKILL.md description / §二挂指针，`voice-design.md` §六给真人模板与 Edge 试听的边界。**③ 发布化**：desktop `build.files` 排除 `docs/voice-refs/edge-tts/**` 与 `.cache/**`，`.gitignore` 同步（Edge 音频 78MB 不入库 / 不入包），`voice-templates/` 继续随包；docs/README 补三条索引。**④ 配套脚本**：`scripts/fetch-edge-tts-voices.mjs` + `scripts/lib/edge-tts-voices.mjs`（全量 142 locale / 303 条、并发 2、失败重试、缓存串行落盘、离线试听页 + manifest / CATALOG；远端 locale 先消毒再拼路径），根脚本 `voice-refs:edge` / `test:voice-refs` 并入 `check:layout`。**⑤ 文档校准**：`canvas-studio-tools.md` 补登 `list_recipes` 与 web-native 四工具，分节计数校准为 A 15 / B 5 / C 15 / C2 22 / E 4 / 占位 1 = 62，STATUS §3.4 内部拆分同步。**⑥ 真机资产库灌入**：`scripts/seed-voice-library.mjs` 把 57 条模板写成 `音色模板 · …` voice 条目，默认只替换 `TEST-` 前缀的旧克隆测试（媒体目录移到 `<library>/backups/removed-*`，索引先备份，旧 id 写墓碑防运行中实例合流复活）；重复执行不换 id。`scripts/seed-voice-library.test.mjs` 覆盖替换 / 墓碑 / 幂等，根脚本 `test:voice-library` 并入 `check:layout`；`docs/voice-templates/README.md` 记录抓取、灌库与选型入口。
- **涉及文件**：`src/host-tools-voice.ts` / `src/voice-templates.ts` / `src/host-tools.ts` / `src/tool-presentation.ts` / `src/param-guard.ts` / `skills/voiceover-writing/SKILL.md` / `skills/voiceover-writing/references/voice-selection.md` / `skills/voiceover-writing/references/voice-design.md` / `docs/voice-refs/README.md` / `docs/voice-refs/VOICE-GUIDE.md` / `docs/voice-templates/README.md` / `docs/canvas-studio-tools.md` / `docs/README.md` / `docs/STATUS.md` / `tests/tool-registry.test.mjs` / `tests/skill-tool-refs.test.mjs` / `tests/voice-templates.test.mjs` / `scripts/fetch-edge-tts-voices.mjs` / `scripts/lib/edge-tts-voices.mjs` / `scripts/edge-tts-voices.test.mjs` / `scripts/seed-voice-library.mjs` / `scripts/seed-voice-library.test.mjs` / `dsh-plugin-desktop/package.json` / `dsh-plugin-desktop/tests/package.spec.ts` / `package.json` / `.gitignore`
- **落地/验收**：typecheck / build / verify:loader 通过；`test:smoke` **4777 / 4777**（新增 `voice-templates` 7 条 + `edge-tts-voices` 13 条；`check:layout` 需按既有手记加 `GIT_CONFIG_GLOBAL=/dev/null` 规避全局 `insteadOf` 假红）；`test:voice-library` 1 条覆盖真实替换流程。真机资产库（VideoBuddy profile 的 `canvas-studio.config.assetDir`）已灌入 57 条 / 21 语言，旧 68 条 `TEST-*` 移入 `backups/removed-*`，索引备份 `backups/assets-library-*.json`，项目里零处 `lib:<旧id>` 引用。**⚑ 待真机验收**：重启 app 后在真实会话里 `list_library_assets(category="voice")` 应见 57 条「音色模板 · …」，直接 `refaudio: "lib:<id>"` 合成一段旁白；安装包内确认 `voice-templates/` 存在且 `docs/voice-refs/edge-tts/` 未被打入。

#### CV-504 · 真人音色模板扩展：印度次大陆 + 中东 / 高加索（2026-12-06）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求**：用户要求把印度语与中东国家语言补进真人音色模板资产库，并同步更新选型 skill（CV-503 续作）。
- **抓取**：`scripts/fetch-voice-templates.mjs` 新增 17 个语种目标 —— 印度次大陆 `bn` / `ta` / `te` / `mr` / `ml` / `pa-IN` / `ur` / `as` / `or`，中东 / 高加索 `fa` / `he` / `ckb` / `kmr` / `ps` / `az` / `hy-AM` / `ka`。`get()` 把 503 与 429 同列长退避（6 次重试，503 按 15s × 次数），解决镜像瞬时限流导致的整批失败。`gu` / `kn` 在 Common Voice 22 没有 transcript，未强塞；`as` / `az` 女性标注不足，只保留男声（不伪造）。补抓后 `kmr` / `ps` / `hy-AM` / `he` 女声全部到位。
- **资产**：模板库 57 → **89 条**（21 → **38 种语言**，+32 条）；manifest 的 `cvAge` / `sourceId` 记录真实标注，`as` 与 `he` 男声为既有文件补录（`sourceId` 空、note 说明）。
- **发现面**：`src/voice-templates.ts` 与 `scripts/seed-voice-library.mjs` 的 `LANG_NAMES` 补齐 17 个中文名；`src/host-tools-voice.ts` 的 `list_voice_templates` 描述与 `lang` 示例补新语种（不再写死条数）。
- **skill**：`voice-selection.md` §一末尾新增「真人模板扩展」覆盖表（语言 / 真实覆盖 / Edge 试听 / 是否在运行时清单内），§四决策流程改为「不在 30 语言先查真人模板，有样本可试合成但须声明运行时未验证」；`SKILL.md` 与 `voice-design.md` 指针同步。
- **文档**：`docs/voice-templates/README.md`（89 条 / 38 语言 / 37 CV 语言）、`docs/README.md`、`docs/canvas-studio-tools.md` 计数校准。
- **真机资产库**：`node scripts/seed-voice-library.mjs --library /Users/wl/Desktop/job/VideoOut/new4` → 新增 32 条、更新 57 条、移除 0 条；备份 `backups/assets-library-20261206-200814.json`。现库内 89 条「音色模板 · …」。
- **涉及文件**：`scripts/fetch-voice-templates.mjs` / `scripts/seed-voice-library.mjs` / `canvas-studio/src/voice-templates.ts` / `canvas-studio/src/host-tools-voice.ts` / `canvas-studio/skills/voiceover-writing/SKILL.md` / `.../references/voice-design.md` / `.../references/voice-selection.md` / `canvas-studio/docs/voice-templates/**` / `canvas-studio/docs/README.md` / `canvas-studio/docs/canvas-studio-tools.md` / `canvas-studio/docs/STATUS.md`
- **落地/验收**：typecheck / build / verify:loader 通过；`test:smoke` **4814 / 4814** 全绿（本轮仅文档计数与新语种数据，无逻辑改动）。**⚑ 待真机验收**：重启 app 后 `list_library_assets(category="voice")` 应见 89 条；分别用孟加拉 `bn`、波斯 `fa`、普什图 `ps`、亚美尼亚 `hy-AM` 的 `lib:<id>` 各合成一段，确认 `refaudio` 可用、回执无缺失文件告警。

#### CV-505 · 节点报红处置语义：按码给动作 + 撤假红卡（2026-12-07）

- **状态**：进行中（**批次 A 代码侧完成** · P0-0~P0-8 已落地·待真机验收，权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **方案（唯一事实来源）**：[plans/节点报红-链路与用户处置语义-20261207.md](./plans/节点报红-链路与用户处置语义-20261207.md)（v1.4，D1–D8 已拍板）
- **问题**：画布红卡把「状态 / 原因 / 责任人 / 动作」压成一个按钮，唯一动作是「用完全相同的参数再生成一次」；余额不足（`CS-BILL-001/002`）、供应商未配（`CS-PROV-001/011/012`）、终态失败（`CS-GEN-210/212`）、不可重放节点（`tts_narration` 等）同样写着「点击重试」，点了要么再失败、要么再扣费。`canRetryNode` 只看 `toolName + generationPrompt`，与真实判据 `isReplayable` 漂移 ⇒ 不可重放节点点一次写 `CS-NODE-001`、按钮还在 ⇒ 死循环。
- **P0-0**：`CS-BILL-002` 补 `uiKind: 'config'`（此前省略 ⇒ 默认 retryable，与「去充值 / 降规格」的真实处置相反）。
- **P0-1**：`StudioCanvasNode.errorCode?: string`（瞬态，`setNodes` 与 `error` 同处剥除）；`AssetCaptureHooks.onToolError` 加第 4 参 `code`（两处调用点都传 `rawCode`）；`markPendingError` 写入（无码不写该键）；`retryNode` catch 写 `studioErrorCodeOf(cause)`。守卫 `tests/node-error-code-wiring.test.mjs` 4 条。
- **P0-2（判据分层）**：`canvas-actions.canReplayNode` 只答「能不能重放」（`!isLoading && isReplayable`）；`retryActionFor` 答「该给什么动作」（码表 + 能力关）；`canRetryNode` 保留导出、标 `@deprecated`、转调前者。三入口（头部徽章 / 右键菜单 / 就近工具条经 `nodeActionSlots`）统一消费动作表；**媒体节点不放 retry 槽的既有例外未动**。
- **P0-3（动作表）**：新 `src/failure-action.ts` 是「码 → 动作」的唯一事实源 —— 显式表（206→`retry`、210→`ask-agent`、211→`retry`、212→`retry-with-cost`、BILL-001/002→`billing`、PROV-001/011/012→`settings`、NODE-001→`ask-agent`、素材 7 码→`library`）+ `uiKind === 'terminal'` 只作兜底 + 无码/未登记一律 `retry`（**绝不落 `none`**）。`turn-notice` 的四组集合从该表反查（不再有第二套映射），`TurnNoticeActionKind` 加 `settings`，`StudioFrame.onAction` 补 `settings → setSettingsOpen(true)` 分支（N5：原 `else` 会打开素材库）。
- **P0-4（派发前撤卡）**：`asset-capture.ts` 新增 `NO_ARTIFACT_ERROR_CODES`（`CS-BILL-001` / `CS-BILL-002` / `CS-PROV-011` / `CS-PROV-012`），在既有预检闸旁**独立判定**。D2 明确不与 `PRE_EXECUTION_ERROR_CODES` 混用：预检是「参数不对」，无产物是「条件不满足」（余额闸 / 计价硬闸 / 供应商未装配），D8 的埋点要能按 `reason` 分开统计。撤卡后处置由轮末动作条接手（`billing` / `settings`，P0-3 已就绪）—— 否则撤了卡等于把这条失败吞掉。`CS-PROV-001` 是 `fatal`（`recoverableBy=none`），已被 F1 闸撤掉，故意不入集合。
- **P0-5（不覆盖原错误）**：`retryNode` 的 `!isReplayable` 分支不再写 `node.error`（旧实现把原错误盖成「该节点没有可重放的生成参数」—— 用实现细节顶掉了诊断信息），只 `console.info` 一行后返回；守卫本身保留（host 侧 / 程序调用仍会打进来），`retryStudioNode` 内部的 `CS-NODE-001` 也未动（防绕过）。
- **P0-6（打断不留红）**：`CANCELLED_ERROR_CODES` 补 `CS-USER-ABORT`（`tool-error-boundary.ts` 对「用户在回合内打断」的归类）。漏了这一档 = 用户按一次停止，画布留一堆红卡、动作条还说「N 处需要你处理」。
- **N6 文案**：`turnNoticeHint` 改为按动作表生成 —— 有 `retry` 才说「点重试」，只有 `ask-agent` 就说「引用到对话让 AI 继续处理」。`CS-GEN-210` / `CS-NODE-001` 不再指着一个不存在的按钮。
- **P0-8（四态埋点，D8）**：新 `src/failure-event.ts` 是事件面的**唯一格式器**（`nodeFailureEvent()` 纯函数，一行 `canvas-studio: node-failure state=… reason=… code=… uiKind=… tool=… run=… project=…`，字段顺序固定、含空格的值加引号）。`AssetCaptureHooks.onToolCancelled` 加第 3 参 `reason`（`auth` / `hidden` / `recoverable-ai` / `pre-execution` / `no-artifact` / `cancelled`），六个撤卡分支各自带上真实理由 —— 用户自己打断（`state=cancelled`）与系统撤卡（`state=suppressed`）由此分开统计。`client/index.ts` 三处落日志：`onToolError` → `red-shown`（带码与注册表 `uiKind`）、`onToolCancelled` → `cancelled` / `suppressed`、`retryNode` → `retry-outcome`（`ok` / `failed` / `skipped`，带**原码**与**结果码**）。**刻意没做的两件**：①`onToolFailure` 不再单独记一条（它收到的每次失败都已经在 `red-shown` 或 `cancelled` 里记过，再记就是双计）；②不新增遥测通道、不做看板（D8 明令）。
- **测试**：`tests/canvas-actions.test.mjs` 按新语义重写（能力 4 条 + `canRetryNode` 等价 + 动作表全覆盖 + 无码 fail-open + 未知 terminal + 不可重放改 `ask-agent` + 生成中 `none` + 单向不变量 + 成本文案）；`tests/turn-notice.test.mjs` 补 3 条（BILL-002 / PROV-001/011/012 出动作、优先级、210/NODE-001 的 hint 无「点重试」）。**反向变异**：`canReplayNode` 打回旧判据 → 3 条变红。；`tests/asset-capture.test.mjs` 补 4 条（四码撤卡 / 与预检集合不相交 / 无移除能力时退化标红 / `CS-USER-ABORT` 走取消面）、`tests/node-error-code-wiring.test.mjs` 补 1 条（P0-5 分支不得写节点）。**反向变异**：抽掉 `CS-BILL-002` + `CS-USER-ABORT`、还原 `updateNode` 写错误 → 4 条变红，已还原。
- **门禁**：`typecheck` / `build`（tsdown + 两套 tsc）/ `verify:loader` / `test:smoke` **4847·4847** 全绿。
- **剩余**：P1-1…P1-5 → P2-1/P2-2；**批次 A 还差真机 A 组 5 条**（需真机跑 GUI，代码侧已到底）。
- **涉及文件**：`src/failure-action.ts`（新）/ `src/failure-event.ts`（新）/ `src/canvas-actions.ts` / `src/node-action-slots.ts` / `src/turn-notice.ts` / `src/errors/catalog.ts` / `src/contracts/canvas.ts` / `src/asset-capture.ts` / `src/client/project-store.ts` / `src/client/index.ts` / `src/client/StudioFrame.tsx` / `src/client/canvas/CanvasNode.tsx` / `src/client/canvas/CanvasContextMenu.tsx` / `src/client/canvas/NodeActionBar.tsx` / `tests/canvas-actions.test.mjs` / `tests/turn-notice.test.mjs` / `tests/node-error-code-wiring.test.mjs` / `tests/failure-event.test.mjs`（新）/ `tests/asset-capture.test.mjs` / `tests/auth-entry-gate.test.mjs`

#### CV-506 · 节拍回写不再清空落地状态 + 合成画幅按显式参数/故事板优先（2026-12-09）

- **状态**：已修复·待真机验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **问题（来自《The Cycle of Love》真机会话）**：
  - **P0-1**：`analyze_beats` 回填 `§06_sound.bgm` 时用 `normalizeStoryboard({...})` 生成新文档并 `updateStoryboard(() => normalized)` 整体替换。新文档默认 `landed: null`、空 `versions/bindings/actuals` ⇒ 一次节拍回填把落地状态、版本历史、画布反查表全部冲掉。现场：21:52 调 `analyze_beats` → 21:56 `video_composite` 报「故事板未落地」→ `write_storyboard` 又以「已落地」拒绝，两个门禁互锁。
  - **P0-2**：项目 `plan.aspectRatio` 是建项目时的 16:9，故事板 `meta.aspect` 是用户确认的 9:16；`compose_video` 只读 `plan` ⇒ 竖屏片段被 scale+pad 成 1920×1080，交付卡 `deliverable:false`。
- **修法**：
  - **P0-1**：新增 `src/storyboard-sound.ts` 纯函数 `mergeBeatAnalysisIntoStoryboard()`，只替换 `sections`，保留 `landed / versions / bindings / actuals`；`host-tools-audio.ts` 改走该函数；`storyboard-store.ts` 的 `updateStoryboard` 加守卫——已落地文档的局部更新若把 `landed` 写成 `null`，直接抛 `CS-DEV-ERR`，防止同类事故再发生。
  - **P0-2**：`compose.ts` 新增 `ComposeOptions.aspectRatio` 与纯函数 `resolveComposeAspect()`，优先级 **显式参数 > 故事板 `meta.aspect` > 项目预置**；`compose_video` 新增 `aspectRatio` 参数，不传时按故事板解析并在覆盖预置时回显；`write_storyboard` 声明 `meta.aspect` 时回写 `plan.aspectRatio`（新增 `ProjectRegistry.setPlanAspectRatio()`），与 `targetDuration` 同一条纪律。
- **测试**：`tests/storyboard-sound-merge.test.mjs`（2 条：只改 §06 / 保留四块外层字段）；`tests/storyboard-store.test.mjs`（2 条 P0-1 守卫：清空 landed 被拒 + 正常局部更新放行）；`tests/compose.test.mjs`（`resolveComposeAspect` 优先级 + `composeStudioVideo` 9:16 实际 `scale=1080:1920`/`pad=1080:1920`）；`tests/req041-f4-target-duration.test.mjs`（`setPlanAspectRatio` 回写/幂等/非法值）。
- **门禁**：`typecheck` / `build` / `verify:loader` / `test:smoke` **4855·4855** 全绿；根 `yarn typecheck` 通过。
- **涉及文件**：`src/storyboard-sound.ts`（新）/ `src/host-tools-audio.ts` / `src/storyboard-store.ts` / `src/compose.ts` / `src/host-tools.ts` / `src/projects.ts` / `src/host-tools-spec.ts` / `tests/storyboard-sound-merge.test.mjs`（新）/ `tests/storyboard-store.test.mjs` / `tests/compose.test.mjs` / `tests/req041-f4-target-duration.test.mjs`；复盘 `docs/2026-12-08-TheCycleOfLove-相遇篇-会话复盘与改进方案.md`
- **待真机验收**：打开已落地项目 → 调 `analyze_beats` → `landed/versions/bindings` 不丢；9:16 项目调 `compose_video` 不传 `aspectRatio` → 输出 1080×1920、交付卡 `spec.width/height` 为 1080/1920。

#### CV-507 · 镜头机械审计 + 质检策略重构（2026-12-09）

- **状态**：已修复·待真机验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P0
- **方案（唯一事实来源）**：[plans/2026-12-09-镜头机械审计与质检策略重构-开发方案.md](./plans/2026-12-09-镜头机械审计与质检策略重构-开发方案.md)（D1–D7 已拍板，Q1 采纳强约束 / Q2 黑帧静音不进首批）
- **问题**：用户三条反馈 + 会话实证——agent 目测自检 6 缺陷只抓 2 个、误判 2 次（1 次触发重出烧积分）、67 次 read_image 撑爆上下文（7 次压缩）；台词重复 / 顺序颠倒这两类**结构性缺陷**在 ASR 转写里早有数据，只是没人主动看。
- **原则**：机械核对交给系统（零 VLM、零生成积分、结算段自动跑），视觉裁决交还用户；agent 从「质检员」退到「会计 + 书记员」。
- **审计层**：新 `src/shot-audit.ts` 纯函数——① **台词审计**：`normalizeDialogueText`（去标点/全角/大小写）+ LCS 覆盖率匹配（短句段对长期望行，吸收 ASR 拆句）+ occurrence 按**时间窗 ≤1.5s** 合并（列表相邻合并会把重复漏成 pass，真机 fixture 实证）——重复 / 顺序颠倒 = FAIL，缺句 / 多句 / 空识别 = WARN；② **画幅审计**：实测宽高比 vs 请求，偏差 >5% = FAIL（2026-12-08 竖屏拉横屏事故）。接入 `persistGeneratedAsset`：**节点落盘前执行、结论经 `auditNodeField` 嵌进节点**（单次写盘；曾做过「落盘后二次读改写」被 generate.test.mjs 的 stub registry 当场打回——stub readCanvas 不含 append 节点，暴露了二次读改写的竞态面）；全部分项 skipped 时**不写字段不进回执**（纯噪音）；`result.audit` 进 resultSchema（CV-146 教训：漏声明会被 schema 丢弃）。
- **策略层**：① qc_shot 降级 **opt-in**（仅用户要求才调）；② SKILL 工程卫生第 4 条「**禁止生成后自主质检画面**」——read_image / evidence_grid 逐帧自检、基于目测发起重出均禁止，读参考素材（下一步创作输入）例外；③ 重出决策权归用户（D3，延续 CV-214 不自动重跑纪律）；④ 回执附本镜 `acceptance` 验收要素（D6）。
- **测试**：`tests/shot-audit.test.mjs` 13 条——**两个真实事故的 ASR 转写直接做 fixture**（asr-2026-12-08T13-13-50 重复段 / T10-01-27 顺序颠倒，必须 FAIL）+ 拆句不误报 + 单字噪声不计 + 画幅边界 + 接线守卫（源码断言 `runShotAudit` / `auditNodeField` / `result.audit`）+ 纪律守卫（SKILL 三句 / qc_shot opt-in，删句变红）。
- **门禁**：`typecheck` / `build` / `verify:loader` / `test:smoke` **4868·4868** 全绿；真机数据 sanity check：真实故事板绑定 + 真实 ASR 转写复跑两起事故 → 均 FAIL 且报出时间区间。
- **涉及文件**：`src/shot-audit.ts`（新）/ `src/contracts/canvas.ts`（`shotAudit` 字段 + `ShotAuditRecord`）/ `src/generate.ts` / `src/host-tools.ts`（resultSchema.audit + 回执「机械审计」行 + qc_shot opt-in）/ `skills/canvas-studio-creation/SKILL.md` / `tests/shot-audit.test.mjs`（新）
- **待真机验收**：生成一段含台词视频 → 回执带「机械审计」行与验收要素；台词重复的产物 → 节点标 FAIL 且**无自动重出**；agent 不再出现生成后 read_image 逐帧自检；用户未要求时 qc_shot 零调用；生成积分对账无新增消耗。

#### CV-508 · 画布节点三档比例归一 + 预览进度 0.01 秒（2026-12-09）

- **状态**：已修复·待桌面验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **方案（唯一事实来源）**：[plans/2026-12-09-画布节点比例归一与预览精度-开发方案.md](./plans/2026-12-09-画布节点比例归一与预览精度-开发方案.md)（v1.2，Q1–Q8 已拍板）
- **问题**：① 画布上不同分辨率的素材摆一起高低错落（CV-284 的自然像素规则所致），用户要求按 **9:16 / 16:9 / 1:1 三档**展示、比例不对处**黑填充**、节点给**固定大小**；② 视频/音频预览浮层的进度条只到整秒（`m:ss`），且采样靠 `onTimeUpdate`（≈4Hz），用户要求精确到 **0.01 秒**。
- **拍板（2026-12-09）**：Q1 阈值取几何中点 **0.75 / 4/3**（4:3 归宽档、3:4 归方形）；Q2 固定尺寸 **768×432 / 576×576 / 432×768**（等面积 331 776，100% 视图下 1080p 缩略 0.4×）；Q3 **推翻 CV-284 自然像素**，改按档位固定尺寸（真实分辨率角标与详情保留）；Q4「不用管历史数据」⇒ **取消整套 v7 存量迁移**；Q5 黑底落 `.csNodeMediaBox` 并复用 `--cs-gate`（零新增令牌）；Q6 全统一 `m:ss.cc`；Q7 rAF 轮询 + `timeupdate` 兜底；Q8 卡内音频也量化。
- **需求① 改动**：`src/canvas-aspect.ts` 新增**档位表**（`aspectTierOf` / `ASPECT_TIER_MEDIA_BOX` / `tierFrameSizeOf` / `tierRatioOf`）与**自愈判据** `mediaBoxOffTier`；`previewSizeOf` / `frameSizeOf` 语义从「自然像素」换轨为「档位固定」——**8 条落盘链路一行未改即全链归一**（唯一事实来源的价值）；旧语义冻结为 `legacyNaturalFrameSizeOf`（供 `healShotCardGeometry` 与旧迁移判据）；渲染层 `.csNodeMedia` 由 `cover` 改 `contain`、黑底落 `.csNodeMediaBox`（比例不对处露黑场，画面不再被裁）；`lockedResizeAspect` 锁**档位比例**（不再锁真实像素比）；客户端自愈目标改为档位固定框（**只纠正比例、不纠正尺寸** ⇒ 用户手调过的框不被踩掉）；`PLACEMENT_GRID` 步距 300/240 → **828/540/3 列**、`SEGMENT_CELL_*` → 768×432、`CHROME_REF_WIDTH` 620 → 768、瀑布流 `cellHeightOf` 改按档位比例派生。
- **需求② 改动**：新建 `src/canvas-time.ts`（`quantizeTime` / `formatMediaTime` / `createMediaClock`）——**收口三份重复 `formatTime`**（视频浮层 / 音频浮层 / 详情抽屉；第三份是日期格式化，**改名不改语义**）；浮层播放期间用 **rAF 轮询 `currentTime`**（`onTimeUpdate` 只有 ≈4Hz，只改格式化是**假精度**），量化值变化才回调（不每帧 re-render）；seek 落点量化到 0.01 秒并在 `onSeeked` 回读真实值（浏览器可能吸附到关键帧）。
- **测试**：`tests/canvas-aspect-tier.test.mjs` 13 条（档位边界表 / 三档等面积与 16 倍数 / 自愈判据容差 / `legacyNaturalFrameSizeOf` 与 v6 **逐字节一致**）；`tests/canvas-time.test.mjs` 11 条（量化进位 / `m:ss.cc` 进位到分钟 / 逐毫秒扫描不跳格 / 时钟只在变化时回调 / stop 后不空转）；同步既有 8 个测试文件（`canvas-aspect` / `node-presentation` / `canvas-natural-size-cv284` / `canvas-placement` / `canvas-waterfall` / `visual-tokens` / `generate` / `video-frames` / `character-sheet` / `canvas-chrome-align-req029`）。
- **门禁**：`typecheck` / `build` / `verify:loader` / `test:smoke` 四步全绿。
- **涉及文件**：`src/canvas-aspect.ts` / `src/canvas-time.ts`（新）/ `src/canvas-placement.ts` / `src/canvas-view.ts` / `src/canvas-waterfall.ts` / `src/projects.ts` / `src/client/styles.ts` / `src/client/StudioFrame.tsx` / `src/client/canvas/CanvasSurface.tsx` / `src/client/canvas/CanvasNode.tsx` / `src/client/canvas/VideoPlayerModal.tsx` / `src/client/canvas/AudioPlayerModal.tsx` / `src/client/canvas/NodeDetailDrawer.tsx` / `tsconfig.client.json` / `tests/canvas-aspect-tier.test.mjs`（新）/ `tests/canvas-time.test.mjs`（新）
- **待桌面验收**：① 新生成图片/视频节点落三档固定框（768×432 / 576×576 / 432×768），16:10 或 4:3 素材**四周露黑、画面不被裁**；② 旧画布打开**不会**有一批节点被改尺寸（用户拍板不管历史；旧节点仅在比例偏离档位时被客户端自愈顺带归一）；③ 预览浮层进度读数形如 `1:23.45`、播放中连续变化（每步 ≤0.01 秒），拖动落点与读数一致；④ 100% 视图下 1920×1080 素材缩略 ≈0.4×，主体轮廓与画面内大字标题肉眼可辨。

#### CV-509 · 机械审计 audit.at 漏声明：视频产物已生成却报回执失败（2026-12-09）

- **状态**：已修复·待验收（P0）
- **起点**：最近两个真机会话（`根据剧本和资产库制作视频` / `制作男女主短剧并生成480P视频`）里 `video_generate` ×2、`video_composite` ×10 全部回 `ToolOutputError: INVALID_TOOL_OUTPUT` —— `tool "video_*" returned invalid output: "value.audit.at" is not a declared property (additionalProperties: false)`。用户看到红字「失败」，但 agent 自己 ffprobe 证实 mp4 已产出、画布节点已落、审计结论已写。
- **根因**：CV-507（`8090b38587`）新增 `ShotAuditRecord`，其 `at: Date.now()` 经 `generate.ts:3332` 的 `result.audit = {...record}` 进入工具回执；而 `host-tools.ts` 的 `resultSchema.properties.audit` 是 `additionalProperties:false` 且只声明 `verdict/summary/details`，漏了 `at` ⇒ Host 校验整条回执非法。顶层 `ComposeSchemaCoverage` 只看 `keyof ComposeToolResult`（`ComposeToolResult` 甚至没有 audit 字段），嵌套 audit 层无任何守卫。
- **修复**：`resultSchema.properties.audit.properties` 补 `at: integer`；新增 `AuditSchemaCoverage`（`MustBeNever<Exclude<keyof NonNullable<GenerateResult['audit']>, keyof AuditSchemaProps>>`）把守卫下沉到 audit 层。`tests/tool-output-schema-drift.test.mjs` 补 2 条：真函数 `combineAuditParts` 产出的 audit 回执全键必须在 schema 内 + 反向变异（删 `at` 必须报出）。
- **验证**：typecheck（含新守卫）rc=0；反向变异 typecheck 红（`TS2344: Type '"at"' does not satisfy the constraint 'never'`）；build rc=0；test:smoke 4897·4897 全绿（新增 2 条 ok 4077/4078）。
- **待验收**：真机重跑一次视频生成 → 回执不再报 invalid output、`audit` 回执可见 verdict/summary/details/at。

#### CV-511 · 镜位框相邻重叠 + 分镜托盘空位（2026-12-10）

- **状态**：已修复·待验收（P1）
- **起因**：用户真机截图报「分镜托盘质检处有重叠」+「分镜托盘上有空位」。取证：截图项目 `canvas.json`（43 节点 / 6 托盘 / doc v6）里 6 个镜位行**相邻 5 对全部重叠 860×24px**；分镜 1 托盘存盘宽 1344px，但 3 个成员有 2 个作废 ⇒ 右侧空出 900px（占框宽 67%）。分镜 3 是镜像情况（作废那张在左 ⇒ 左侧空 432px）。
- **现象① 根因**：镜位框的上下 chrome（`SHOT_BOX_HEAD` 28 + `SHOT_BOX_PAD_Y` 8 = 36px）与分镜托盘自己的 chrome（`GROUP_HEAD_HEIGHT` 24 + 上下内边距 24 = 48px）合计 84px，全挤在整理布局 `ARRANGE_GAP_Y = 48px` 的同一份行距里 ⇒ **相邻镜位框恒定重叠 24px**、下一镜的框顶恒定穿进上一镜托盘底 16px。**代数式与素材尺寸、托盘宽度、成员数量全都无关**：`D2 = H_tray + PAD_Y − rowHeight − G + HEAD`。回归引入点 = CV-469（`22e220e6f1`，2026-11-25「分镜托盘横排」）把分镜行高从「托盘整高」改成「成员高 + 12」；源码里那句「仍余 12px，栈式不互相顶」的注释是按旧口径写的，**两个月里没人能发现** —— 因为框的几何只住在 client（`CanvasSurface.tsx`），布局侧的几何全在根级 `canvas-view.ts`，唯独「框怎么画」漏了一份没有单测的实现。
- **现象② 根因**：托盘框是**存盘时的旧值**（`normalizeGroupBoxes` 只扩张不收缩），而作废成员默认**不渲染** ⇒「看不见却占着位」。更深一层：**废弃节点的可见性在两个地方各有一份开关、默认值还相反** —— 渲染层 `showDeprecatedNodes`（画布内部 state，默认 false = 隐藏）与布局层 `hideRetired`（宿主 state，默认 false = 不隐藏）⇒ 渲染侧「不画」、布局侧「占位」。连带后果：工具栏眼睛按钮的图标状态与实际显示**相反**。同类开关「辅助卡」（`showAuxiliary`）早已收口成一份 prop 下传，只有废弃节点这一支还劈着。
- **修复（Q1–Q6 拍板 2026-12-10）**：
  - **A（Q1）行高补托盘整圈 chrome**：`planShotTrayRow.rowHeight` 从「成员高 + `GROUP_PADDING`」改为「成员高 + `GROUP_PADDING * 2` + `GROUP_HEAD_HEIGHT`」（= 托盘框高，与 `groupBoxOf` 同一口径）⇒ 行高 828→864、行距 876→912、托盘间距 12→48；**相邻框重叠 24px → 0（留 12px 缝）**、框顶穿托盘 16px → 0（余 20px）。
  - **框的几何搬到根级**：新增 `canvas-view.ts` 的 `computeShotBoxes()` + `SHOT_BOX_PAD_X/HEAD/PAD_Y`（client 不得再留第二份）⇒「相邻框不重叠」成为可单测的不变式；client 侧过期注释（「行距 48，上下框占用 8+28=36，仍余 12px」）同步改写为**两笔** chrome 的账。
  - **a（Q2）废弃节点可见性收口成一份**：宿主 `showDeprecated`（true = 显示，与 `showAuxiliary` 对齐）→ 同时喂给 CanvasSurface 的渲染过滤、StudioFrame 的布局 `only` 集合、工具栏按钮与画布浮层按钮；prop 用 `onShowDeprecatedChange(next: boolean)`（**置值**而非翻转 —— 画布「带进视野」聚焦到废弃节点时要**打开**开关）。工具栏图标语义随之反相（默认斜杠 = 收起中）。
  - **b（Q2）+ b-1（Q3）「整理托盘」按可见成员排**：`project-store.ts` 的 `tidyGroup` 过滤 `isDeprecatedNode`；作废成员**原地不动**（不排、不进框宽）；边界「全部成员都作废」⇒ 直接不动该托盘（框既不塌成空框，也不消失）。
  - **Q4 = 否**：**不动** `normalizeGroupBoxes`（维持「收缩是用户显式动作」的纪律，载入清洗不改几何）⇒ 老项目打开时托盘仍是旧宽，点一次「整理布局」或「整理托盘」即收。
  - **Q5 = 不做**：附带现象③（镜位框内 41% 空白 —— 框高被竖版托盘撑到 900 而分镜卡只有 200 高）登记 backlog。
  - **Q6 = 两处入口都留**（工具栏眼睛 + 画布浮层「显示废弃节点（3）」共享同一状态）。
- **验证**：`typecheck` rc=0；`build` rc=0；`verify:loader` 通过（registered one client module and factory executes clean）；`test:smoke` **4917·4917 全绿**（基线 4906 + 新增 11 条：镜位框几何 5 + 托盘空位 6）。**反向变异**（把 `rowHeight` 改回 CV-469 口径）⇒ 镜位框几何测试 **2 条变红**（不变式 + 行高口径），恢复后全绿。
- **待验收**：真机打开截图那个项目 —— ① 相邻镜位框不再重叠（留 12px 缝）、下一镜框顶不再穿托盘；② 分镜 1 托盘点一次「整理托盘」或「整理布局」后从 1344px 收到 ≈456px，右侧 900px 空面板消失；③ 工具栏眼睛图标状态与实际显示一致（默认斜杠 = 收起中）。

#### CV-512 · 镜位框内 41% 空白：框高被竖版托盘撑开，分镜卡只占一角（2026-12-10）

- **状态**：待处理（P2）
- **起点**：CV-511 真机复盘时顺带量到 —— 用户项目 6 个镜位框里有 4 个是 860×900，但成员只覆盖 **59%** 的面积（空 320016px²）。原因是框高 = 成员包围盒高 + chrome，而竖版视频托盘高 816 ⇒ 框高 900；同行的分镜卡只有 300×200，贴在左上角 ⇒ 框内 41% 是空的。
- **为什么不与 CV-511 一起修**：框高要包住托盘的抓取带与底部留白（这是设计意图，不是算错），把它裁掉就等于让框不再包住托盘。改法要么「框高按内容裁」（托盘探出框外），要么「托盘与分镜卡分框」（橙框不再是「这一镜」的统一轮廓）—— 两条都是**观感重设计**，不属于「现象①/② 的根修」范围，故 CV-511 拍板 Q5 记为不做、在此登记待办。
- **候选方向（供将来拍板）**：① 镜位框按「成员高度中位数」而非最大高度取，竖版托盘不再撑框（代价：框不再包住最高的成员）；② 分镜卡与托盘各自独立小框，镜位框退化为一个更淡的「行底纹」（改动面大，牵动 chip 与段产物格）；③ 接受现状（用户未就此报障）。
- **验收口径**：真机上 6 个镜位框的成员覆盖率 ≥ 85%。

#### CV-510 · 故事板落地后局部修订 + 一镜多段拼接（2026-12-10）

- **起因**：最近会话里三个真实诉求全被同一句 `STORYBOARD_LOCKED_MESSAGE` 挡回 —— ①按实测音乐（40.99s vs 剧本 31.3s）重排 6 镜时长 ②清理 §07 重复素材条目 ③改 §08 错误约束。agent 绕道 manifest + 便签，故事板 / 画布卡 / 成片三处失配。用户追加需求：一条 shot 定 10s 后发现不够，要拆成两段 9s，两段都属于这一镜。
- **根因**：`write_storyboard` 守卫挂在工具上（state ≠ storyboarding 一律拒），不区分「整体重写」与「局部微调」。整体重写锁本身合理（landed.sections 是 WAL 快照、分镜卡靠 sbRef 绑镜），错在把局部微调同等对待。

**实现**

- 契约层：`StoryboardShot.segments[]`（index 从 0 连续、duration 正有限、最多 16 段，脏数据整段丢弃退回单段）；`StoryboardLanded.amendments?` 留痕；canvas 节点 `segmentIndex?` 纯增量字段（client-author 保护同步捞回）。
- 工具层：`write_storyboard` 加 `mode:'draft'|'patch'` + `patch`（JSON）。patch 走独立窄路 `host-tools-storyboard-patch.ts`：读盘 → 纯函数 `applyStoryboardPatch` → 追加 landed.amendments → 写回；原 sections 快照不动、不重新落地、不增删镜头。白名单：duration/frames/visual/promptEn/audio/narrationRef/facesVisible/acceptance/segments + §07 素材 status。
- 版本链（核心）：`shot-versions.ts` 判重粒度从 sbRef 改 (sbRef, segmentIndex) —— 指纹纳入段号、镜位级判重加同段判据，同段重出仍自动取代、异段互不取代。`list_shots` 暴露 segmentIndex 供 clipIds 按段序排（不按 createdAt）。
- 生成侧：`video_generate`/`video_composite` 加 segmentIndex 入参 → GenerateParams → 节点落盘；重出与新建两处节点都写。

**验证**：typecheck 通过；build 通过；verify:loader 通过；反向变异（删掉异段判据）→ CV-510 测试变红后恢复；test:smoke 4906/4906 全绿。
- **验收点**：真机走一遍 —— patch 改一个镜头时长成功且 landed 快照不变；一镜拆两段生成两条视频、list_shots 见段号、compose_video 按 clipIds 拼接、两段都进成片互不取代。

#### CV-518 · 视频节点母语意图快照 `params.brief`（2026-12-11）

- **状态**：已实现·待验收（P1）
- **起因**：节点输入卡只认英文六段，用户看不懂也改不动；风格/摄像机/运镜三个 chip 的选中态靠「从正文反查英文名」，模型写的是散文 ⇒ 永远落空。用户拍板：界面只放母语与选项，英文是 agent 产出的派生物。
- **实现**：新增 `src/native-brief.ts`（纯模块，无运行时依赖）：`NativeBrief` 契约（`v/scene/cameraText/audio/acceptance/look{styleId,rig,moves,pace}/sourceShotId/sourceHash/briefRev/syncedRev/forwards`）+ `briefOf`/`briefOfParams`（`v` 不匹配即 `null`，读宽容不猜）+ `withBrief`/`patchBrief`（只写 brief 键，其余原样）+ `briefRevOf`（FNV 指纹，只吃母语三字段与四个选项 id）+ `isBriefStale`/`isSourceStale` + 卡面反解 `parseShotCardText`/`snapshotBriefFromCard` + 发送侧判据 `isBriefDriven`/`isBriefDrivenParams`。
- **设计修正（实施中发现）**：原方案写「`briefRev ≠ promptRev` 即过期」——两个指纹一个算英文正文、一个算母语与选项，**永远不相等**，会把每个节点判成过期。改为同链对比：`syncedRev`（英文已同步到的 brief 版本）vs 当前 `briefRev`。`withBrief` 缺省以本次内容为基线（载入快照不误判脏），`patchBrief` 保留旧 `syncedRev`（改母语即变脏）。
- **卡面反解坑**：`shotCardText` 第一行是 `【镜 N】画面…`（镜号 + 画面同一行），没有 `【视觉】` 标签 —— 按 `SHOT_TEXT_LABELS.visual` 反解永远匹配不上。实现按真实模板认 `【镜 N】`，并兼容未来拆行形态。
- **验证**：`tests/native-brief.test.mjs` 12 条全绿；反向变异两处（放宽 `v` 校验 / 把 `forwards` 算进指纹）→ 3 条变红，还原后全绿。

#### CV-519 · 前缀退场：带 brief 的视频节点不再拼三层前缀（2026-12-11）

- **状态**：已实现·待验收（P1）
- **起因**：风格/摄像机/节奏是拼在 prompt 最前的独立前缀（`prompt-injection.ts:43`），与六段正文里模型自己写的风格句是两套并存描述。用户拍板「生效的永远是 agent 转换后的提示词」⇒ 前缀必须退场。
- **实现**：`composeImagePrompt` 加 `retirePrefixes`（`true` 时整体短路返回正文，不是「跳过某条前缀」）；`generate.ts` 视频车道判据唯一 `isBriefDrivenParams(tool, params)`；`composeTrace` 同步透传，退场时不再列前缀条目（列了就是撒谎）。图片四车道与无 brief 的老视频节点行为逐字节不变。
- **验证**：`tests/prompt-injection.test.mjs` +1、`tests/compose-trace.test.mjs` +1 断言退场语义；`tests/video-prompt-injection-req031.test.mjs` 的接线断言改为带退场判据的新形态。

#### CV-520 · 输入卡三层改版：母语层 + 选项行 + 英文只读层（2026-12-11）

- **状态**：已实现·待验收（P1）
- **起因**：面板主体是七个英文段名 + 折叠段体，母语原文不出现；底栏三个前缀 chip 与上方内容重复。
- **实现**：新增 `src/client/canvas/BriefEditor.tsx`（纯 props 面）——① 母语层（画面/运镜/声音可编辑，失焦提交；验收要素只读 chips）② 选项行（风格/摄像机四轴/运镜多选/节奏，**直读 `brief.look.*` 的 id**，不反查正文）③ 英文层（六段只读 + 母语段名标签 + 「与描述一致/已过期/直传」三态）。`NodeInputCard` 仅在 `brief !== null` 时接管提示词区，同时底栏三个前缀 chip 收起、`SceneZhSlot` 与 `StyleHintBar` 退场；`prompt-spec.ts` 新增 `SEGMENT_LABELS_ZH` 与 `segmentViewsOf`。
- **两个签名坑（原型期发现，产品期沿用）**：`StylePicker.onSelect` 收 `VisualStyle | undefined`（不是 id 串，`selectedId` 要 `string`）；`FilmSetupPanel.onInsertMove` 收 `CameraMove` 对象（不是英文名串）。`StylePicker` 自带 `.csChipPop` 容器，外包一层会双层浮层；`FilmSetupPanel` 相反不自带。
- **无血缘处理**：拍板「手搓节点不弹母语编辑面」落地为**不进入该分支**（brief 不存在就继续走现状英文编辑 + 前缀 chip，零改动），不是弹出来再藏。有分镜血缘但还没 brief 的老节点给一个显式「从分镜载入」入口，不打开就偷偷写盘。
- **验证**：`scripts/probe/brief-click.probe.mjs` 15 条 CDP 真点击断言全绿（对**产品级** BriefEditor 跑）；反向变异（删 `commitLook` 里的 `setPop(null)`）→ 3 条「浮层关闭」变红，还原后全绿。视觉基准 `docs/demos/2026-12-11-视频节点母语编辑面-改前改后.html`。

#### CV-521 · 重写路由：brief → 英文六段 → 回写（2026-12-12）

- **状态**：已实现·待真机验收（P1）
- **缺口（立项时）**：改母语/选项后英文标「已过期」，但**没有**把它重新生成成六段的通道；当时用「过期即禁发」兜住，避免「用户以为改了、其实按旧英文扣积分」。那一脚拦截在本次撤掉——它挡住的正是唯一正确的路径。
- **模型选择（本批核心决策）**：`ctx.llm.stream` 要求显式 provider + model，而 canvas-studio 自己没有「当前模型」设置。查 dsh 侧结论：**默认模型是 `agentDefaultModel` 服务的 `currentSelection()`**（`packages/core/agent-default-model`）—— 桌面模型选择器每次切换都 `saveSelection` 写回 profile，所以它就是「默认模型配置」的唯一真源。videobuddy 运行时实测值：`provider: canvas-studio-gateway` / `model: deepseek-flash`（`~/.videobuddy/profiles/desktop/cordis.patch.yml`），而 `gateway-catalog.json` 的第一行是 `agnes-flash` —— 取目录首个会直接选错模型。故 `resolveRewriteRoute` 三档降级：① `currentSelection()`；② 网关目录首个 `available !== false`；③ 已注册路由首个模型。三档都过 `llm.listModels` 校验（路由存在但模型被手改掉时要落到下一档，而不是撞 `NO_ADAPTER`）。
- **实现**：
  - `src/brief-rewrite.ts`（新增，Host）：`briefRewriteMessages` 拼指令（母语四字段 + `forwards`（标最高优先级）+ 四组选项的中文语义/英文名 + 参考素材编号范围 + **护栏句逐字** + 现有英文）、`parseBriefRewriteReply` 解析（去围栏 → 严格六段 → 失败再 `canonicalizeSegments` 认 `## 段名` / `**段名**:` / 段名与正文同行 → 仍不合法就 `null`；护栏句用 `upgradeGuardSpec` 强制）、`resolveRewriteRoute`、`rewriteVideoBrief`、`referenceCountsOf`。
  - `src/routes.ts`：`POST /canvas-studio/rewrite-video-prompt`（同源 POST；**只产文本不写盘**）。**请求体带客户端内存那份 `generationPrompt`** —— 用户的编辑经 `updateNode` 后由 `persistCanvas` **排队**落盘，Host 读盘可能还是改动前的快照，读盘重写会拿旧母语重写一遍且看起来「成功了」。磁盘只作无 body 时的兜底。
  - `src/client/api.ts` + `src/client/index.ts`：`rewriteStudioVideoPrompt` + `refreshBriefPromptIfStale`，后者挂在 `retryNode` 的 try 首行 —— **四个重试入口（输入卡发送 / 卡面 ↻ / 右键菜单 / 节点徽章）共用这一条链**，漏一个入口那个入口就会拿旧英文出片。
  - `src/native-brief.ts`：新增 `markBriefSynced`（写 `syncedRev`、清 `forwards`）与 `isBriefStaleParams`（吃已解析参数，发送侧不必为了判一次过期再串行化）。`syncedRev` 取**重写方**给的值，不现场重算：重写期间用户又改了母语时，现场指纹已变，写进去会把旧英文标成「已同步」。
  - `src/generate.ts`：兜底闸 —— `isBriefDrivenParams && isBriefStaleParams` 时抛 `CS-USER-ERR`（「本次生成未发起」），防有入口绕过客户端链路。
  - `src/client/canvas/NodeInputCard.tsx` / `BriefEditor.tsx` / `styles.ts`：撤掉「过期即禁发」，英文层加一行「发送或重新生成时会先按上面的描述重写英文」。
- **一处顺序纪律**：写回后**先 `persistCanvasQueued` 再重放**。重放成功会 `reloadCanvasQueued` 从磁盘重读画布 —— 不先落盘，这次重写会被磁盘旧数据冲掉，节点又变回「已过期」。
- **验证**：`tests/brief-rewrite.test.mjs` 12 条（指令要素 / 空选项不发明 / 节奏按 `en` 反查 / 解析三形态 / 散文必 null / `markBriefSynced` 含竞态 / `referenceCountsOf` / 路由三档 / 整链路假 ctx / 失败抛码）+ `tests/brief-rewrite-wiring.test.mjs` 5 条接线断言；全量 `test:smoke` **5033·5033 / 0 红**；反向变异 4 处（去护栏强制 → 解析测试红；去落盘 → 接线红；去兜底闸 → 接线红；节奏按中文名反查 → 反查测试红）逐一验红后还原。
- **待真机验收**：① 改一句母语 → 点「重新生成」→ loading 期间日志出现 `brief prompt rewritten`，英文层刷新、过期标消失；② 抓请求体：**没有**三层前缀串，且六段含新描述；③ 断网/改成不可用模型 → 节点标红、**不扣生成积分**、不发旧英文；④ 连点两个过期节点 → 各自重写、不串台。

#### CV-517 · 字幕烧录双语样式统一为短视频风（2026-12-11）

- **状态**：已修复·待验收（P2）
- **起因**：用户做视频字幕时发现同一批字幕出现不同样式。排查确认根因分两层：① 字幕格式样式能力不对等（SRT 无样式 / ASS 样式写死在文件 / mov_text 播放器各渲染各的）；② 项目内置 `subtitle_burn` 与独立 `.ass` 模板是两套不同样式，且内置是「英文 34px 大白字在上、中文 27px 米黄小字在下」，与用户要的短视频风相反。
- **实现**：
  - 用户提供短视频双语参考图（英文小字在上、中文大字在下、纯白字 + 粗黑描边、底部居中），统一为唯一一套双语样式。
  - 项目内置 `src/subtitle-burn.ts` 的 `ASS_STYLE_HEADER`：EN 改 `Arial Rounded MT Bold` 26px / MarginV=77 / 描边 2 / 白字，ZH 改 `PingFang SC` 38px / MarginV=30 / 描边 2.4 / 白字，去掉米黄 `&H00FFE9A8` 与阴影；PlayResY=864 基准（原 1080 稿 ×0.8），横竖屏等比。两行独立 Style 定位，字号/描边/边距互不干扰。
  - 命令行侧新增 `../subtitle-templates/` 模板套件（根目录）：`zh-en-shortvideo.ass`（唯一双语模板，PlayResY=1080：EN 32/MarginV=96、ZH 48/MarginV=38）、`zh-CN.ass`/`en-US.ass`/`ja-JP.ass` 单语、`burn.sh`（ffmpeg ass filter + 路径转义 + libx264 CRF18）、`README.md`。双语只保留一套，删掉旧的中大上双语与三语模板。
- **验证**：typecheck（三配置）/ build（clean+tsdown+tsc×2）/ `test:smoke` **4996·4996** / verify:loader 全绿。`tests/subtitle-burn.test.mjs` 断言同步换新样式 + `doesNotMatch(&H00FFE9A8)` 防米黄回潮；反向变异（EN 断言改回旧 PingFang 34）确认 fail 1 后恢复。视觉：两张实烧帧 `subtitle-templates/previews/{shortvideo,builtin}.png` 经逐张查看，两条路径视觉一致。坑：参考截图自带字幕，直接当背景烧会双层，取帧验证须用干净纯色底；`-ss` 须放 `-i` 后（放前面重置时间戳致字幕不匹配）。
- **验收点**：真机 `subtitle_burn` 传 en/zh 两槽烧中英双字幕 —— ① 英文白色小字在上、中文白色大字在下、粗黑描边底部居中；② 横屏/竖屏相对字号一致（PlayResY 864 等比）；③ 与命令行 `zh-en-shortvideo.ass` 产物观感一致。

#### CV-516 · 账务页重设计：页签 + 套餐选中结账条 + 周期折算（2026-12-11）

- **状态**：已实现·待验收（P1）
- **起因**：用户对订阅/积分账务页提了三轮改稿诉求（opencode 会话「页面重设计 HTML 原型」）：① 重点信息置顶免滚动、购买区上移、流水沉底；② 「立即支付」合并进每张套餐卡；③ 套餐支持按月/按年切换按比例折算显示价格、卡片有选中态。交互稿 `../../docs/ui-billing-redesign-2026-12-11.html` 拍板后用户指示「直接落地吧，原来的功能别改坏了」。
- **实现**：
  - 新增根级纯函数 `src/billing-selection.ts`（可单测纪律：不放 client）：`billingPeriods` 周期档位与价格折算、`resolveSelection` 页签内选中态收口（当前套餐 / 不可购原因 / 选中卡）。
  - `BillingPage.tsx` 重排：积分概览 + 当前订阅置顶免滚动 → 页签切换「订阅套餐 / 积分包」→ 套餐卡片选中态（描边 + 勾选圆点，色觉弱可分辨）→ 底部结账条汇总购买；积分流水保持在最底部。
  - `billing-copy.ts` 新增 `periodUnit` 价格单位（`/月`、`/年`），与 `periodLabel` 分开（「每月发放」与「/月」语法位置不同）；`tsconfig.client.json` include 显式登记新根级模块。
  - 三条纪律（styles.ts 购买区注释）：价格全部来自服务端已发布版本不画折扣；无 transition / 关键帧动画；选中态同时给描边与圆点。
  - 新增 `tests/billing-selection.test.mjs` 5 条（折算 / 选中收口 / 不可购归因）。
- **验证**：typecheck / build / verify:loader / `test:smoke` 全绿（run-smoke 门禁失败 0 条）；REQ-032 样式守卫曾红两次 —— 根因是新样式块头注释里的字面量「@keyframes」被子串扫描误命中（无真实新增动画），改措辞收口后 16/16 过。视觉验证：真实 `BillingPage` 用夹具快照经 esbuild bundle 探针渲染，区块顺序与交互稿一致、无 JS 报错。
- **二轮补课（同日，用户指出「没有完整复刻」）**：首轮只落购买区，第一屏与流水区与交互稿差距明显。补齐 ① 第一屏 hero 双栏（积分总览卡 + 当前订阅卡，含 50px 渐变大数字、状态胶囊、chips、权益列表、管理/升级入口）；② 顶栏品牌标与图标按钮；③ 商品卡字号层级、勾选圆点、底部汇总行；④ 积分包能力标签与「支付后可用 N 积分」；⑤ 流水区页签筛选 + 计数、CSV 导出、按天分组、类型彩色图标、逐行展开详情；⑥ 支付结果绿色横幅。
- **三条拒绝照抄的演示数据**（契约层就没有）：`本周期已用`（后端不给用量 ⇒ 换成真实可得的「周期发放」）、`省 8%/20% 与原价删除线`（客户端没有折扣概念与月度↔年度商品关联键 ⇒ 不画）、`管理订阅的应用内自动续费开关`（真实订阅在 Stripe 托管 ⇒ 仍走 Customer Portal）。
- **结构决策**：整页样式搬到新 `src/client/styles-billing.ts` 并由 `BillingPage` 模块加载时注入 —— `styles.ts` 在行数棘轮白名单上「只准减不准增」，本轮新增规则量级远超零散补丁（`styles.ts` −575 行）。流水筛选/计数/分组收口到根级纯函数 `src/ledger-view.ts`（可单测），新增 `tests/ledger-view.test.mjs` 6 条（未知类型只进「全部」、计数只对已加载条目成立、跨年补年份、坏时间归「未知时间」）。
- **踩坑**：模块级注入首轮把 `verify:loader` 打红 —— 冒烟脚本的假 `document` 只有 `addEventListener`/`visibilityState`，`createElement` 不存在直接 TypeError。守卫改判**能力**（`typeof document.createElement === 'function'`）而不是判对象存在，并把 `head` 退到 `documentElement`，两种环境同时成立。
- **验收点**：真机打开账务页 —— ① 概览与当前订阅免滚动即见、流水在最底部；② 页签切换套餐/积分包、卡片点选有选中态、结账条随选中变化；③ 按月/按年切换价格折算正确；④ 原购买/管理订阅链路不回归。

#### CV-522 · 设置页重排：唯一入口 + 6 分区 + 元数据角标（2026-12-14）

- **状态**：已实现·待桌面验收（P1）
- **立项前提（用户拍板）**：**整个画布就是这个 app 展示出来的全部功能** ⇒ 设置**只能有一个入口**。由此推翻 v1 方案里的两条：「模型移出到桌面设置」「主题降级为一行链接」—— 全局项不是别人的配置，就是这个 app 的配置；同一份存储 ≠ 第二个入口。
- **体检结论（逐字段追消费链路，不采信 UI 上的「待接入」角标）**：schema 26 字段 → 界面露出 23 项 → **15 真生效 / 7 个死的 / 1 个标签写反**；另有 **3 字段 + 1 凭据生效但没入口**。标签写反的那一项是「最大并行生成数」：界面写「待接入 + 本项不会生效」，实际**已接入**（`index.ts:365-367` → `generate-queue.ts:46-60`，宽度 = min(此项, 套餐并发上限)），而提示里的「Drama 后端是同步单任务」本身也过期（CV-237 后已是异步任务）。
- **实现**：
  - **入口收敛 3 → 1**：`UserCard.tsx` 删掉面板内的主题三态组与「设置」行，齿轮改**常驻**（`.csUserBarRow`）；画布顶部工具栏的 `onOpenSettings` 保持 CV-059 的现状（按钮已移除、仅留 props 预留），不新增入口。
  - **深链定位**：新 `src/client/settings-focus.ts`（错误码 → 分区 + 字段 + 横幅文案，只收「处置动作确实是改设置」的码：`CS-PROV-001` / `CS-PROV-011` / `CS-PROV-012`；余额不足与探针额度**不定位** —— 跳过去是误导）；`ProjectList` 的 `onOpenSettings(code?)` 把错误码带上来，`StudioFrame` 换算成 `focus` 传给设置弹窗。
  - **7 区 → 6 区**：连接与凭据 / 模型与 AI / 创作默认值 / 外观 / 存储 / 高级与诊断；模型独立成区（画布就是 app）；存储目录信息块从诊断搬回存储。
  - **状态角标元数据化**：新 `src/client/settings-field-meta.ts` = 字段状态（`live` / `cond` / `legacy` / `adv`）+ 「生效范围 / 覆盖优先级」说明 + 搜索关键词 + 出厂默认值 + 分区索引；界面只渲染，不再手写角标文案。
  - **撤下 8 个无消费方字段**（导出 3 / 自动保存 2 / 关键帧 HITL / 自动重试）+ 分镜 HITL 改只读说明；**字段仍留在 schema**（旧配置读得出来，删字段会让那份文档校验失败 —— 与 `RESOLUTION_SETTING_KEYS` 保留历史键是同一个坑）。
  - **露出隐藏字段**：业务 API 基址 / Supabase 登录配置（可编辑，收进「高级环境配置」折叠）+ 网关凭据 `CANVAS_STUDIO_GATEWAY_TOKEN` 状态（只读，客户端 `credentials.describe` 一次问三个引用）。
  - **新增能力**：搜索框（导航显示各分区命中数）、每项「恢复默认」、凭据「清除」（`credentials.unset`，与模型面板同一通道）。
  - **出厂值单一来源**：新纯模块 `src/settings-shared.ts`（schema 带 zod、客户端不能 import ⇒ 默认值必须有一份 Host/客户端都能读的纯模块）；`host-config.ts` / `studio-defaults.ts` / `gateway.ts` / `index.ts` 改为引用它；顺带修 `maxParallel` schema 默认 1 与 Host 兜底 2 的不一致（两处各写一份 → 用户从没碰过该设置时取到不同值）。
- **验证**：typecheck×2 + tsdown + tsc emit + verify:loader 全绿；`test:smoke` **5053·5053 0 失败**（新增 `tests/settings-entry.test.mjs` 7 条结构性守卫：入口唯一 / 角标元数据化 / 并行数标签 / 死项撤下但字段保留 / 隐藏字段露出 / 出厂值同源 / 深链定位）。`ui-hardening.test.mjs` 的 UI-04 断言随「导出目录撤出界面」收窄，并补一条「撤下 ≠ 删字段」边界（断言 `exportDir` 仍在 schema 与规划清单里）。
- **下一批（未做）**：① **连接自检按钮**（要新增 Host 只读路由验 Drama `/health`、业务面 `/v1/models`、网关令牌、fal 密钥 —— 本批只做了「配置状态」只读卡，没做网络自检）；② **导出 / 自动保存真接线**（等「下载 / 另存为」入口上线时一起放）。
- **待桌面验收**：真机打开设置页走一遍六个分区；确认齿轮是唯一入口；确认错误卡「去设置」能落到对应项；确认撤下的 8 项确实不再出现但旧配置仍读得出来。

#### CV-523 · 分镜托盘错绑：`Sx-Shy` 镜 id 按尾数字对卡（2026-12-15）

- **状态**：已修复·待桌面验收（P0）
- **现场（冰块气泡会话）**：5 镜短片渲完后，`S2-Sh1` / `S2-Sh2` / `S3-Sh1` 的成片、封面、抽帧评审、评审大图**全挂进了分镜 1/2 的托盘**（`canvas.json`：分镜 1 · 素材 28 卡 = 7 版×4，分镜 2 · 素材 16 卡 = 4 版×4，分镜 3/4/5 的托盘根本不存在）；工具回执也自证「`S2-Sh1` → 分镜 1」。
- **根因**：`web-native/card-pointer.ts` 的 `shotNumberOf` 只取 shotId 的**末尾数字**。而故事板镜 id 是 `S{场次}-Sh{场内镜序}`（`storyboard-seed` 铸号规则），`S2-Sh1` 的尾数字是"场内第 1 镜"、不是全局镜号 3 ⇒ `S1-Sh1/S1-Sh2` 恰好蒙对，第二场之后全被当成第 1/2 镜。两套坐标（分支镜 id vs 镜卡全局号）此前只有数字这一条换算通道。
- **修复**：
  - `shotNumberOf` 对 `^S\d+-Sh\d+$` 形态**直接返回 undefined**（不猜）；新增 `shotIdOfSbRef`（`04:S2/shots/S2-Sh1` → `S2-Sh1`）。
  - `judgeShotCardPointer` 改两级对位：先按 `sbRef` 末段 == shotId、其次标题里的镜 id 段 == shotId；镜号只在 shotId 自带全局号（`shot-03` / `3`）时兜底。两条都不成立 ⇒ 拒绑并给可操作文案。
  - `host-tools-web-native` 的四类产物（成片 / 封面 / 抽帧评审 / 评审大图）绑托盘一律传**分镜卡 id**，不再把镜号回传 `attach_canvas_asset` 做二次换算；回执按卡标题镜号（无镜号时按卡 id）输出。
  - 同源缺陷一并修：`web-preview-store` 的按镜重开预览此前同样按尾数字对位（分镜 3/5 的卡会打开第 1 镜的网页或按钮消失）⇒ 新 `findForNode`：有 `sbRef` 按镜 id，无 `sbRef` 才退镜号；`CanvasSurface` 传入 `actionBarNode.sbRef`。
- **落点（同批真机取证）**：① `attach_canvas_asset` 落点恒传空来源 ⇒ 成员被全局网格撒开、素材组框按包围盒被拉到 10804×17268；改为把解析出的 `shotCardIds` 当血缘锚点（卡右缘 + 60、顶对齐）。② `character_sheet` / `music_generation` / `tts_voiceover` 三处落卡写死 `x:0, y:0`（真机上 5 条配音 + BGM 压在原点上，只有用户手点"整理布局"才归位）⇒ 统一补 `deriveNodePlacement`（与 `cut_audio` 同口径）。
- **未做（登记待办）**：存量画布的数据迁移（旧项目里错绑的 `sourceIds` / 素材组仍在分镜 1/2）；`canvas-view` 的 `shotNumberOfTitle` 仍只认标题里的「分镜 N」（无该前缀的分镜卡会掉进"其他"兜底）；`attachCanvasAsset` 的落点快照仍在写队列外读（并发两次 attach 可能算到同一空格）；被取代的托盘成员不退出组框（框尺寸被历史版本撑住）。瀑布流分列阈值维持 `>5 两列 / >10 三列`（本轮曾改 `>3`，用户确认改回）。
- **验证**：typecheck×2 + tsdown + tsc emit + verify:loader + 生成物一致性（three-iife / manifest-fields / spec-fields / card-catalog / card-usage / card-rules / spec-capability / spec-geometry）全绿；`test:smoke` **5124·5124 0 失败、基线名单外新增 0**。新增守卫：`web-native-card-pointer`（多场 5 镜各归其位、`shotNumberOf('S2-Sh1')===undefined`）、`web-preview-shot-mapping`（`S2-Sh1` 的预览不被 `S1-Sh1` 卡打开）、`attach-shot-binding` S3 ④（绑镜落点 = 卡右缘 + 60、顶对齐）、`canvas-placement`（generate.ts 不得再写死原点 + attach 必须传 shotCardIds）。
- **待桌面验收**：新渲一镜后看托盘是否落在**自己那张卡**的「分镜 N · 素材」里、托盘框是否紧凑（不再跨屏）；重开预览按钮是否只打开本镜网页。

#### CV-524 · 阶段预算泛化到 5 阶段 + 11 步知识本章卡（2026-12-15）

- **状态**：已实现·待验收（P1）
- **起因**：旧方案 `plans/2026-12-15-阶段预算泛化与11步知识本章卡-方案.md` 的基线仅到 `3f0c444ca5`；2026-12-15 按当前项目实际定稿回写后，批 A–D 全量落码。核心动机：① 旧 `stage-budget.ts` 只锁 S1（故事板）阶段，下游 S2–S5 无限调用，模型在下游反复试错没有刹车；② skill 的「第几步读哪本」散在 `SKILL.md` 的 11 步长文里，缺一张步骤 → 分册 → 工具 → 门禁的导航表，且知识型（explainer）与 web-native 两条分支漏在导航外。
- **定稿口径**：
  - 五阶段：**S1 故事板 / S2 素材与逐镜 / S3 声音与文案 / S4 合成交付 / S5 质检**。
  - 工具归属：静态映射 = 交付物（`STAGE_DELIVERABLES`）+ 阶段专有非交付工具（`STAGE_OWNED_TOOLS`）；通用工具计「当前活跃阶段」（初始 S1；S1 成功交付后切 S2；调某阶段专有工具切过去；允许回退/交错）。**不再用「最小未交付阶段」**——否则只走 web-native 主链或不产某类交付物时会卡死。
  - 交付只认成功：pre-execute 对交付物放行不计次；post-execute 成功才 `recordStageToolResult` 记交付；**失败交付**按 1 次非分册非交付调用计入所属阶段（且交付前同时计产出闸）。
  - 预算表（产出闸 / 总闸 / 分册 / 墙钟）：S1 **3 / 3 / 12 / 180s**；S2 **3 / 8 / 8**；S3 **3 / 6 / 8**；S4 **3 / 8 / 8**；S5 **2 / 3 / 4**；下游不设墙钟。
  - 首次成功交付即退出产出闸（`preDeliveryCalls` 不再查/累加）；**阶段总闸不因交付重置**。
  - 控制/免计次（永远放行、不计数）：`confirm_intent_card` / `write_storyboard` / `ask_user_choice` / `write_note` / `submit_keyframes_for_approval` / `web_preview_open`。
  - 重调 `confirm_intent_card` **只重置 S1**（预算、已交付、墙钟、活跃阶段回 S1），S2–S5 状态保留。
- **实现**：
  - `src/stage-budget.ts` 重写为五阶段状态机：`STAGE_ORDER` / `StageBudgetLimits` / `STAGE_BUDGET_LIMITS` / `STAGE_DELIVERABLES` / `STAGE_OWNED_TOOLS`；`judgeStageBudget` 按会话状态判产出闸 / 总闸 / 分册 / 墙钟（S1 未交付时墙钟先行），拒收回执走 `stageBudgetRejectText(stage, 'pre'|'total')` / `stageKnowledgeRejectText(stage)` 并指向该阶段交付物与 `skills/canvas-studio-creation/references/${book}`、`references/step-cards.md`；新增 `recordStageToolResult(name, ok, sessionKey?)`（交付成功推进 `delivered` / `activeStage`，失败计次且不推进）；`finishStoryboardStage` 改为委托它；新增 `stageBudgetStagesSnapshot`；保留旧导出与 S1 拒收文案（`STORYBOARD_CALL_BUDGET` / `STORYBOARD_TIMEOUT_MS` / `STORYBOARD_KNOWLEDGE_READ_BUDGET` / `STAGE_BUDGET_REJECT_TEXT` / `STAGE_KNOWLEDGE_REJECT_TEXT`），旧 `tests/stage-budget.test.mjs` 零改动全绿。
  - `src/bash-command-policy.ts`：post-execute 接入 `recordStageToolResult`（`write_storyboard` 成功仍走 `finishStoryboardStage`，失败走计入）；pre-execute 顺序保持「源码禁读守卫 → 阶段预算 → web-native cd 策略 → bash 策略」。
  - `src/skills/routing-prompt.ts`：预算段由「故事板阶段硬预算」扩为「阶段预算（P1-4 / CV-524，五阶段都有）」，给出五阶段数字、交付解锁 / 总闸不重置 / 下游无墙钟 / 免计次口径，导航指向 `references/step-cards.md`。
  - 新 `skills/canvas-studio-creation/references/step-cards.md`：开头声明所有分册与本文件同目录；主表 14 步（1 / 2b / 2c / 2d / 3 / 4 / 5 / 6 / 6a / 7 / 8 / 9 / 10 / 11，7 列：步 | 产出物 | 主用工具 | 本步该读的分册 | 门禁 | 完成信号 | 阶段）；第 3 步阶段列 `—（用户操作）`、6a `—（审批门）`；2b 行带知识型要点（`explainer-format-director`、`memoryPoint/structure/keyPoints`、`structure-patterns.md`、`knowledge-sources.md`）；新增 web-native 分支表 **W1–W6**（逐镜 HTML / 三帧预览 / 定稿渲染 / 声音 / 成片合成 / 成片探测）；路径纪律：一律 `references/x.md §锚点`、零 `docs/**.md`。
  - 指针收拢：`SKILL.md` 分册一览首位加 `step-cards.md`，预算行改为五阶段数字并指向步骤卡；「标准工作流」前加「每一步先读 `references/step-cards.md` 对应行」；`intent-card.md` §4 白名单表后加「步骤级导航」；`toolchain.md` §先看这里 重写为 5 列（你在做什么 | 读哪本 | 里面有什么 | 阶段预算（产出闸 / 总闸 / 分册） | 核心交付物）并补 S5 质检行；`write_script` 行与「文案小节（第 8 步）」从 `toolchain-storyboard.md` 迁到 `toolchain-shots.md`（3 列表）；`tests/skill-catalog.test.mjs` 的 `CREATION_BOOKLETS` 登记 `step-cards.md`。
  - `scripts/benchmark-creation.mjs`：导出与 `src/stage-budget.ts` 一致的镜像表 `STAGE_DELIVERABLES` / `STAGE_OWNED_TOOLS`（有测试 deepEqual 比对）；`analyzeEvents` 新增 `stageS2Calls` / `stageS3Calls` / `stageS4Calls` / `stageS5Calls` 分段统计（与运行时同口径：`confirm_intent_card` 起态并只重置 S1、成功交付推进、控制与分册读取跳过、静态映射）；`judgeGate` 新增 `stage-calls-S2`…`stage-calls-S5` 四项门禁；CLI 新增 `--max-s2-calls`…`--max-s5-calls`（缺省 S2 8 / S3 6 / S4 8 / S5 3）；人读报告与 baseline 对比输出分段指标。
- **测试**：新增 `tests/stage-budget-downstream.test.mjs` 13 条（非创作会话零影响 / S1 交付切 S2 / 交付物不计次 / 总闸不重置 / 产出闸与失败交付 / web-native 与跳阶段·交错路线 / 控制免计次 / 分册上限 / 重调意图卡只重置 S1 / 下游无墙钟 / 会话隔离 / 静态映射表覆盖）；新增 `tests/step-cards.test.mjs` 4 条（14 步 + 7 列 + 工具名在 host-tools 存在 + 分册存在 + 阶段列合法 + 路径纪律 + 与 `SKILL.md` 互指 + S2 读步骤卡计分册不计总闸）；新增 `tests/creation-benchmark-stages.test.mjs` 4 条（镜像一致 / web-native 分段 / 超限门禁 / CLI 选项）；`tests/skill-catalog.test.mjs` 登记新分册。
- **验证**：`clean + tsdown + tsc -p tsconfig.json + tsc -p tsconfig.client.json --emitDeclarationOnly + verify-client-loader` 全绿；`test:smoke` **5232·5232 0 失败、名单外新增 0**；相关定向测试（stage-budget / stage-budget-downstream / routing-prompt / skill-routing-prompt / step-cards / skill-doc-anchors / skill-progressive-disclosure / skill-catalog / skill-discipline / contract-sync / creation-benchmark / creation-benchmark-stages）全绿。
- **涉及文件**：`src/stage-budget.ts`、`src/bash-command-policy.ts`、`src/skills/routing-prompt.ts`、`skills/canvas-studio-creation/SKILL.md`、`skills/canvas-studio-creation/references/{step-cards.md（新）,intent-card.md,toolchain.md,toolchain-storyboard.md,toolchain-shots.md}`、`scripts/benchmark-creation.mjs`、`tests/{skill-catalog.test.mjs,stage-budget-downstream.test.mjs（新）,step-cards.test.mjs（新）,creation-benchmark-stages.test.mjs（新）}`、方案 `plans/2026-12-15-阶段预算泛化与11步知识本章卡-方案.md`（定稿回写）。
- **待验收**：真机跑一条会话 —— ① S1 成功交付后活跃阶段切到 S2、S2 交付物不计次；② 任一阶段超过产出闸/总闸/分册时收到阶段专属拒收回执（含阶段名与 `references/step-cards.md`）；③ web-native 路线不被阶段预算误拦；④ `node scripts/benchmark-creation.mjs <session.jsonl> --gate` 输出 S2–S5 分段指标。

#### CV-525 · 2026-12-15 真机会话复盘：修复 1–8（真峰口径 / 自动落画布 / 预算误扣 / 阈值 / 解锁回显 / S1 计时 / outputName）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **触发**：2026-12-15 两场真机会话（`00204`=session-ed060db2 / `00205`=session-7cc6332a）复盘 + 用户问询「真峰两套口径 / 成片不落画布 / 预算耗尽」后整理的问题清单 1–8，用户拍板「1–8 全量修复」。
- **详情与实现**：
  1. **真峰口径统一**：`web-native/mux.ts` 的 −2 dBTP 只作 loudnorm/alimiter 质量余量目标；`TRUE_PEAK_JUDGE_CEILING_DBTP = DELIVER_TRUE_PEAK_CEILING_DBTP`（−1.5 dBTP）作判据，三态：≤−2 余量内 / −2~−1.5 交付闸内（`verdict.warnings` 提示，不判 ❌）/ >−1.5 真 ❌；混音复测行同时判 LUFS+真峰；`host-tools-web-native.ts` 的 `planDeliveryGaps` 只收交付 blocker（mux warnings 不进 PROGRESS/card 的 `pending.openIssues`）。
  2. **成片自动落画布**：`web-native-delivery.ts` 的 `deliverWebNativeFilm` 先 `attachCanvasAsset`（title=`<项目名> · 成片`），成功则交付卡 `pointers.nodeId` 指向真实节点 + 回执提示「无需再调 attach_canvas_asset」；失败回退 `saveLocalAssetBytes` 只发布资产并给告警，交付不受影响；`asset-capture.ts` 的 `WORKFLOW_TOOLS` 加 `web_render_timeline`（刷新画布）。
  3. **预算计数顺序**：`bash-command-policy.ts` pre-execute 改为「源码禁读 → cd 守卫 → CLI 策略 → `judgeStageBudget`」，被守卫拒掉的调用不再扣阶段额度。
  4. **基准脚本知识读取口径**：`scripts/benchmark-creation.mjs` 的 `KNOWLEDGE_READ_TOOLS` 加 `bash`；`isKnowledgeCall` 与运行时 `isKnowledgeRead`（`src/stage-budget.ts` 导出）同口径（只认 `/skills/` 或 `skills/` 路径，裸 `references/` 不算），并加逐项比对测试。
  5. **阈值校准**（三场水结冰真机会话回放：00203/00204/00205）：S1 墙钟 180→300s；S2 总闸 8→12；S3 6→8；S4 8→10；S5 维持 3。同步 `benchmark-creation.mjs` 默认阈值。
  6. **预算解锁通道 + 余额回显**：`unlockStageBudget` 在 `ask_user_choice` 成功且当前阶段确实打满且未解锁过时追加 `STAGE_UNLOCK_BONUS=4`（每阶段一次；S1 墙钟超时同时重置墙钟）；拒收回执尾部给出余额 / 墙钟 / 合法出路；`stageBudgetEcho` 在每个 post-execute 回执末尾回显阶段预算余额。
  7. **S1 墙钟起点**：`StageState.wallClockStartAt` 改为会话首个工具调用起算（确认意图卡前只跑墙钟、不计次不拦截；首次 `confirm_intent_card` 不重置起点，重调才重置 S1 计数与墙钟）。
  8. **outputName 规范化**：`web-native/timeline.ts` 新增 `normalizeTimelineOutputName`（缺 `.mp4` 自动补、非 mp4 视频扩展名改 `.mp4`、空值走 `timeline-<N>shots.mp4`），`web_render_timeline` 使用并在回执说明。
- **文案同步**：`src/skills/routing-prompt.ts`、`skills/canvas-studio-creation/SKILL.md`、`references/{step-cards,toolchain,toolchain-assemble,web-native-authoring,tool-contracts,quick-reference}.md`、`src/web-native/bypass-notes.ts`、`src/audio-compose.ts` 注释均改为新阈值与「目标 −2 / 判据 −1.5」口径。
- **测试**：新增 `tests/cv-525-fixes.test.mjs` 13 条（真峰三态 / 自动落画布成功与失败回退 / `WORKFLOW_TOOLS` / outputName / 墙钟起点与重调 confirm / 解锁通道与墙钟重置 / 下游解锁 / 余额回显 / pre-execute 被拒不扣额度 / post-execute 解锁与回显接线）；既有 `stage-budget*.test.mjs`、`creation-benchmark*.test.mjs` 同步适配。
- **验证**：`clean + tsdown + tsc ×2 + verify-client-loader` 全绿；`node scripts/run-smoke.mjs` **5243/5243 通过、0 失败**（基线外新增 0）。
- **涉及文件**：`src/web-native/mux.ts`、`src/web-native/timeline.ts`、`src/web-native-delivery.ts`、`src/asset-capture.ts`、`src/host-tools-web-native.ts`、`src/stage-budget.ts`、`src/bash-command-policy.ts`、`scripts/benchmark-creation.mjs`、文案面（见上）、`tests/cv-525-fixes.test.mjs`、`tests/stage-budget*.test.mjs`、`tests/creation-benchmark-stages.test.mjs`、`tests/web-native-mux.test.mjs`。
- **待验收**：真机跑一条 web-native 会话 —— ① 成片自动出现在画布且 `card.json.pointers.nodeId` 非空；② 真峰 −2~−1.5 之间只出现余量提示、不被判 ❌；③ 打满阶段预算后调 `ask_user_choice` 可获 +4 额度，回执能看到余额回显；④ S1 墙钟按首个工具调用起算（首次确认不重置）；⑤ 被 cd / 源码禁读拒掉的调用不消耗阶段额度。

#### CV-526 · 2026-12-15 双路线时长策略（代码路线 2–20s / 生成路线 5–15s + 长镜头理由 + TTS 逐镜预检 / 实测回写）

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **触发**：用户提出「文字 / TTS / 视频片段时长谁向谁看齐、以谁为基准」，并拍板四点：① 生成路线硬下限统一 **5s**（fal 通道要求；Drama 直连 4s 能力暂不暴露）；② **允许**代码路线 TTS 实测自动回写镜长（±15% 且 ≤20s 内自动，超出才告警）；③ 短拍合并**只在生成规划层**处理，故事板保持「一 shot 一画面」，沿用 scene → shot → segments 分层，不新增 schema 字段；④ 长镜头默认允许到 15s，>10s 须在故事板/回执标注「长镜头」并写理由。要求「两条路线一起落」。
- **口径要点（唯一事实源 = `src/duration-policy.ts`）**：
  - **代码路线**（`web-native` / `remotion` / `mixed`）：时间基准 = 镜时长（一知识点一镜），2–20s（钩子/转场卡 1.5–3s），旁白 5 字/秒（窗口 = 镜长 × 0.9）；TTS 实测 ±15% 且 ≤20s 自动回写故事板镜长 / 旁白句 duration / 镜页 `data-shot-seconds`，超限只告警。
  - **生成路线**（未声明 route / `canvas`）：生成单元硬边界 5–15s，常规 5–8 / 密集 8–10 / 长镜头 10–15（>10s 必须写 `longShotReason`；>15s 用 `segments` 拆段；<5s 并入相邻同场景镜作为 `[Shot N]` 节拍）；旁白 4.5 字/秒、窗口 = 镜长 × 0.9，估算超过窗口 15% 在 `tts_narration` 合成前整批拒收（0 额度）。
- **实现**：
  1. **新增 `src/duration-policy.ts`**：`DurationRoute` / `DurationPolicy` / `CODE_DURATION_POLICY` / `GENERATION_DURATION_POLICY`、`durationRouteOf`、`resolveDurationPolicy`、`estimateLineSeconds`、`narrationCharCap`、`suggestedSpeedForWindow`、`judgeNarrationLineWindow`（三态 `ok` / `tight` ≤×1.15 / `over` >×1.15）、`durationWarningsForStoryboard`（生成路线 <5 / >15 / segments 之和与镜长不一致 / >10 缺 `longShotReason`；代码路线 <2 / >20；§03 旁白逐句窗口告警；旁白声明 duration 与镜长偏差 >15% 提示）、`storyboardNarrationAlignment`（回执逐镜对齐行：镜长 / 旁白字数估算 / 余量，超窗带修法）、`judgeNarrationWindows`（生成路线任一 `over` 返回拒收文案，代码路线只告警）、`planShotDurationWriteback`（回写判定：±15% 且 ≤20s 才更新，超下限/超上限/偏差大告警）。
  2. **故事板契约与回执**：`contracts/storyboard.ts` 新增 `longShotReason?: string`（trim + 截 200 字）；`validateForSeed` 新增 `options.route`（不传跳过路线校验），`write_storyboard` 用 `specGateSnapshot(...).route ?? 'canvas'` 传路线，回执新增「⏱ 时长对齐（路线；旁白 vs 镜窗口）」逐镜表与「⏱ 时长校验 N 条」（只提示不阻断）；`storyboard-patch.ts` 白名单加 `longShotReason`（非空校验）；`storyboard-seed.ts` 镜卡输出 `【长镜头】理由`。
  3. **TTS 逐镜预检 + 实测回写**：`host-tools.ts` 的 `tts_narration` 由 `shotRef` → 画布节点 `sbRef` 尾段匹配故事板 shot，合成前 `judgeNarrationWindows`：生成路线任一句 `over` → `CS-AGENT-FIX` 整批拒收（文案含「本次一段都没有合成，额度未花」与三选一出路：删到 N 字 / 提高 speed / patch 加长镜长 ≤15s）；代码路线合成后 `applyNarrationDurationWriteback`（新 `src/narration-duration-writeback.ts`）按 ffprobe 实测聚合到镜，命中 ±15% 且 ≤20s 则写回故事板镜长 / `frames` / 旁白句 duration（追加 `landed.amendments`）并同步镜页 `data-shot-seconds`（`web-native/workspace.ts` 新增 `updateShotSecondsDeclaration`，mtime 变化令源指纹失效自动重渲），否则进 warnings。`web_render_timeline` 旁白超窗提示补超窗百分比与修法。
  4. **生成路线**：`generate.ts` 导出 `MIN_VIDEO_DURATION_SECONDS = 5`，`clampDuration` 下限 5；`plan-generation-units.ts` `minUnitSec` 4→5；`plan-prompt.ts` 镜头数按常规 6–8s 估（`ceil(total/6)`，30s → 2–5 镜、15s → 1–3 镜）；`video_generate` / `video_composite` 描述改为 5–15 硬边界 + 长镜头理由 + segments；`providers/fal.ts` 注释与 warning 同步。
  5. **文案同步**：`skills/canvas-studio-creation/SKILL.md` 与 `references/{screenplay,clarification,shot-format,web-native-authoring,step-cards}.md` 补双路线时长口径；`write_storyboard` / `tts_narration` 描述与参数说明同步。
- **测试**：新增 `tests/cv-526-duration-policy.test.mjs` 14 条（路线映射与策略常量 / 生成路线镜时长与 segments 校验 / 长镜头理由 / 代码路线边界 / 旁白三态与字数上限、建议倍速 / 故事板校验告警与回执对齐表 / TTS 逐镜预检生成路线拒收与代码路线告警 / 回写判定各分支 / `longShotReason` 归一化与 patch / `updateShotSecondsDeclaration` 引号与裸值 / 端到端回写故事板+镜页）；同步 `tests/generate.test.mjs`、`tests/plan-prompt.test.mjs`。
- **验证**：`clean + tsdown + tsc ×2 + verify-client-loader` 全绿；`node scripts/run-smoke.mjs` **5257/5257 通过、0 失败**（基线外新增 0）。
- **涉及文件**：`src/duration-policy.ts`（新）、`src/narration-duration-writeback.ts`（新）、`src/contracts/storyboard.ts`、`src/storyboard-patch.ts`、`src/storyboard-seed.ts`、`src/web-native/workspace.ts`、`src/host-tools.ts`、`src/host-tools-web-native.ts`、`src/generate.ts`、`src/plan-generation-units.ts`、`src/plan-prompt.ts`、`src/providers/fal.ts`、skill 分册（见上）、`tests/cv-526-duration-policy.test.mjs`、`tests/generate.test.mjs`、`tests/plan-prompt.test.mjs`。
- **待验收**：跑一条 web-native 会话 —— ① `write_storyboard` 回执出现「⏱ 时长对齐」逐镜表；② 代码路线 TTS 实测偏差 ≤15% 时故事板镜长与镜页 `data-shot-seconds` 自动同步、超出只告警；③ 生成路线写 12s 镜无 `longShotReason` 时被提示、旁白超窗时 `tts_narration` 合成前拒收且额度未扣；④ `video_generate` 传 4s 被钳制到 5s 并给出提示。

#### CV-527 · 2026-12-15 CV-526 真机验收复盘：修复 1–5 + 红卡治理 + Remotion 降权

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **触发**：CV-525 / CV-526 两条用户测试用例真机验收（2026-12-15）暴露 5 条 P1 问题 + 画布大量「生成失败 · 点击重试」红卡；用户拍板「先修 1–5；全项目 Remotion 线路要少走；成片交付时长审核放宽」。
- **详情与实现**：
  1. **路线判定剔除否定语境**：`src/spec-gate.ts` 的 `parseRenderRoute` 先按标点切句并剔除否定词之后的部分（不走/不用/不要/非/not/without/instead of…）再匹配；真机意图卡「AI 视频生成路线（canvas / H3），不走 web-native / remotion 网页动画」不再被误判成 `web-native`，返回 `undefined`（时长口径走生成路线 `canvas`，路线锁不误拒）。
  2. **confirm 失败回滚**：`src/stage-budget.ts` 在 `confirm_intent_card` pre-execute 推进状态前保存快照；`src/bash-command-policy.ts` post-execute 收到失败时 `rollbackFailedConfirmIntentCard` 回滚（成功则 `settleConfirmIntentCard` 丢弃快照）。首次确认因参数校验失败后的重试仍按首次确认处理，不再重置 S1 墙钟/计数。
  3. **交付时长容忍放宽**：`src/deliverable.ts` 新增 `DELIVER_DURATION_TOLERANCE_RATIO = 0.1` 与 `deliverDurationToleranceSec(target)` = `max(2s, 目标 × 10%)`（`DELIVER_DURATION_TOLERANCE_SEC` 2s）；`writeDeliverable` 判据 / blocker 文案 / 卡上 `toleranceSec` 与 `host-tools-web-native.ts` 的 PROGRESS 未决项写入共用该函数。30s 目标 ±3s（31.9s 成片照常交付），16s vs 60s、34s vs 30s 仍拦。
  4. **守卫拒收不扣预算**：`src/tool-error-boundary.ts` 在 `wrapStudioToolDefinition` 标记执行前守卫拒收（`wasPreGuardRejected`）；`src/stage-budget.ts` 新增 `refundStageCharge` 与每会话 `lastCharge` 记账，`bash-command-policy.ts` post-execute 对守卫拒收的调用退款 / 不记失败交付次；`recordStageToolResult` 失败计次封顶到有效上限（不再出现「交付前窗口 4/3」）；`stageBudgetRejectText` / `stageKnowledgeRejectText` 改按有效上限（含解锁 +4）出文案，拒收文案与余额回显一致。
  5. **全 backup 故事板阻断**：`src/contracts/storyboard.ts` `validateForSeed` 新增 blocker —— 全部 shot 都是 `backup:true` 时阻断落地并给出修法（至少保留一条主拍）；`write_storyboard` 描述改写 backup 语义（主拍缺省 `backup:false`，只有备选拍法才标 backup，禁止全片 backup）。
  6. **红卡治理（「生成失败 · 点击重试」）**：`guardSpecGate` 路线锁 / 意图卡 / scaffold 拒收与 `reference-resolve.ts` 分镜卡未找到 / 分镜卡当媒体引用改抛 `CS-AGENT-FIX`（agent-only ⇒ 画布撤占位）；`bash-command-policy.ts` 四个 pre-execute deny 返回补 `info: { name: 'CanvasStudioError', code: 'CS-AGENT-FIX' }`（源码禁读 / cd 守卫 / CLI 策略 / 阶段预算耗尽），预算拒收与守卫拒收不再留红卡。
  7. **Remotion 降权（全项目少走）**：`src/skills/routing-prompt.ts`、`confirm_intent_card` 描述与 route 回执（声明 remotion 时追加提示）、`skills/canvas-studio-creation/SKILL.md` / `references/{intent-card,tool-contracts}.md` 统一改为「默认优先 web-native 或生成路线（route 留空 / canvas）；remotion 默认不选，仅 manifest 模板 / 数据图表精确排版确有必要时用」。
- **测试**：新增 `tests/cv-527-fixes.test.mjs` 8 条（否定语境 / 首次与重调 confirm 回滚 / 守卫拒收退款 / 路线锁拒收不记失败交付次 / deny 带 CS-AGENT-FIX / 全 backup 阻断）；`tests/deliver-verdict-blockers.test.mjs` 增放宽容忍用例；`tests/{spec-gate,spec-gate-route,shot-ref,attach-shot-binding,req038-r9-deliver}.test.mjs` 同步断言。
- **验证**：`tsdown + tsc -p tsconfig.json + tsc -p tsconfig.client.json --noEmit + tsc -p tsconfig.remotion.json --noEmit + verify-client-loader` 全绿；`node scripts/run-smoke.mjs` **5265/5265 通过、0 失败**（基线外新增 0）。
- **涉及文件**：`src/spec-gate.ts`、`src/stage-budget.ts`、`src/tool-error-boundary.ts`、`src/bash-command-policy.ts`、`src/deliverable.ts`、`src/host-tools-web-native.ts`、`src/host-tools.ts`、`src/contracts/storyboard.ts`、`src/reference-resolve.ts`、`src/skills/routing-prompt.ts`、skill 分册（见上）、`tests/cv-527-fixes.test.mjs`（新）与同步的既有测试。
- **待验收**：复跑两条用户用例 —— ① 生成路线意图卡不再被锁成 web-native、回执出现「⏱ 时长对齐（生成路线…）」；② 首次确认失败后重试回执墙钟不回到 300s；③ 31.9s / 30s 成片自动交付成功（card `deliverable:true`）；④ 被路线锁/参数守卫拒收的调用后余额回显不增、不出现 4/3；⑤ 全 backup 故事板被阻断并提示改主拍；⑥ 画布不再堆积「生成失败 · 点击重试」红卡。

#### CV-528 · 2026-12-16 画布失败节点治理（完全不要红框：占位失败即清、现有节点留红、轮初清）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **触发**：CV-527 验收复盘发现画布仍出现大量「生成失败 · 点击重试」红卡（用户：「满屏的失败节点，用户自己也不知道怎么操作」）。用户拍板：**完全不要红框**；**下一轮对话开始时清**；「agent 自动生成的节点，生成后马上红了，直接清理掉；在现有节点上、用户自己操作的节点，红了以后需要保留并提示」。
- **详情与实现**：
  1. **占位失败直接清理（不再标红）**：`src/client/index.ts` 的 `onToolError` 与占位超时兜底（`armPendingTimer`）由 `markPendingError` 改为 `removePendingByRunId(projectId, runId)` —— agent 工具调用产生的 `pending-<runId>` 占位节点失败即移除，画布不留红框；失败信息仍进事件面（`nodeFailureEvent` 记 `state=suppressed`、`reason=agent-auto`，`src/failure-event.ts` 的 `SuppressReason` 新增 `agent-auto`）与会话转录。
  2. **用户自己操作的现有节点保留红卡**：`retryNode` 失败仍 `updateNode` 写回真实节点 `error`/`errorCode`（红卡 + 重试提示不变）；该路径同时补记 `nodeFailureEvent({ state: 'red-shown', code, uiKind, projectId })`（CV-528 起 `red-shown` 只对应这类用户可感知的真实节点失败）。
  3. **下一轮对话开始时清（只清残留的 agent 失败占位）**：`syncSessionActivity` 轮初（`running` false→true）调用 store 新动作 `clearFailedPlaceholders(projectId)` 并清掉上一轮 `turnFailures` 汇总条；新纯函数 `src/node-failure-cleanup.ts`（`isFailedPlaceholder` / `removeFailedPlaceholders`，唯一事实源）——只移除残留失败占位（`id` 以 `pending-` 开头且 `isLoading !== true`，加载中的不动）；**用户自己操作的现有节点红卡保留不清**（用户有心理预期，报红后才知道后续怎么操作；直到用户自己重试 / 处理）；被移除占位的选中态同步清理。
  4. **既有 store 动作保留**：`markPendingError` 仍在 `project-store.ts`（供测试/兼容），客户端不再调用；`CanvasNode.tsx` 渲染逻辑未改（真实节点 `node.error` 仍画红卡与重试）。
- **测试**：新增 `tests/cv-528-node-failure-display.test.mjs` 4 条（失败占位移除 / 用户自己操作的现有节点红卡保留不清 / 无失败占位原样返回 / 接线断言：客户端无 `markPendingError`、`reason: 'agent-auto'`、轮初 `clearFailedPlaceholders` + `setTurnFailures(null)`、重试失败仍写 `error` 与 `red-shown`）；`tests/node-error-code-wiring.test.mjs` 的客户端断言按 CV-528 改写（占位失败走撤卡、重试失败仍写码）。
- **验证**：`tsc -p tsconfig.json --noEmit` + `tsc -p tsconfig.client.json --noEmit` + `tsc -p tsconfig.remotion.json` + `tsdown` + `tsc -p tsconfig.json`（生成 lib）+ `verify-client-loader` 全绿；`node scripts/run-smoke.mjs` **5269/5269 通过、0 失败**（基线外新增 0）。
- **涉及文件**：`src/node-failure-cleanup.ts`（新）、`src/failure-event.ts`、`src/client/index.ts`、`src/client/project-store.ts`、`tests/cv-528-node-failure-display.test.mjs`（新）、`tests/node-error-code-wiring.test.mjs`。
- **待验收**：真机跑一轮含失败工具调用的会话 —— ① agent 生成失败后画布不出现红框（占位直接消失）；② 画布上已有节点点「重试」失败后仍显示红卡并可再操作；③ 下一轮对话开始时上一轮失败汇总条消失，用户自己操作失败的红卡仍在（节点与错误态都保留）。

#### CV-529 · 2026-12-16 web-native 标准链路：逐镜必渲（web_render_shot）→ 整片一次交付（web_render_timeline）

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **触发**：2026-12-16 两条真机验收用例复盘 —— 用例 1（科普 web-native）成片已落 `deliver/final.mp4`、`card.json` `deliverable:true`，但**分镜托盘没有任何逐镜视频片段**。根因：`web_render_timeline` 全程不落逐镜节点、不绑分镜卡（逐镜 mp4 只落 `build/web-native/`，画布上只有成片节点），而该会话从未调用 `web_render_shot`；只有 `web_render_shot` 会 `attachCanvasAsset({ shotRefs:[分镜卡 id] })` 把逐镜片段绑进分镜托盘、写版本链与封面/评审拼版图。另发现同次验收的 BGM 拖长成片问题（39.024s BGM 经 `amix duration=longest` 把 30s 片拖成 39.008s，回执仍报 30s 通过）源于混音不截断超长 BGM。
- **详情与实现（skill 标准链路 + 4 个验收复盘 P1 修复）**：
  1. **标准链路写进 6 步**：`W1 web_write_shot_html → W2 三帧 web_preview_open → W3 逐镜 web_render_shot（必做）→ W4 声音定稿（tts_narration → music_generation / cut_audio）→ W5 web_render_timeline 一次拼片混音交付 → W6 只 probe deliver/final.mp4 + write_note 交付卡`；W3 不可跳过（跳过 ⇒ 托盘空、无逐镜节点/版本链），顺序不可反（先 timeline 再补 shot 会重渲，timeline 不写渲染指纹）。
  2. **分工边界表**：单镜 mp4 / 落画布节点绑分镜卡+版本链+封面评审图 / 拼接混音响度+交付卡+成片节点 三列对照 `web_render_shot` 与 `web_render_timeline`，并注明两者共用同一 `renderShot()` 内核（质量档一致）。
  3. **BGM 长度铁律的 web-native 例外**：`web_render_timeline` 不截断超长 BGM ⇒ `bgmPath` 必须不短于也不长于成片（各镜秒数之和），偏长先 `cut_audio` 裁到成片时长；与 `compose_video` 路线的「宁可比视频长也不要短」明确区分。
  4. **`compose_video` 零间隙旁白提示**：`voiceOverNodeIds` 按数组顺序零间隙排布，旁白短于镜长时 V2/V3 会挤进前面镜头；要逐镜起点用 `render_composition` 的 `audio.voiceOver: [{src,startFrame}]` 或 web-native 的 `web_render_timeline` `narrations`。
  5. **改动分册**：`references/step-cards.md`（web-native 分支表前加「标准链路（CV-529）」段 + W3 行改必做 + W4 BGM 门禁 + W5 复用门禁）、`references/toolchain-assemble.md`（`web_render_shot`/`web_render_timeline`/`compose_video` 表格行 + 新增 `### web-native 标准流程（CV-529：逐镜产物 + 整片交付）` 六步清单 / 分工边界表 / 返工环）、`references/tool-contracts.md`（§2 链路行、§2.3 `web_render_shot` 三条说明、§3.3 `web_render_timeline` 三条说明）、`references/web-native-authoring.md`（§6 BGM 长度对齐 + §7 流程块与标准链路段 + §7 多镜串片说明）、`references/quick-reference.md`（§1 两行契约速查、§2 三条症状修法、§3 纪律第 10 条）、`references/toolchain-voice.md`（BGM 时长铁律第 5 条 web-native 例外）、`references/intent-card.md`（路线表 web-native 工具链 + 混排纪律改逐镜 `web_render_shot` 自动带 `shotRefs` 入托盘）、`SKILL.md`（路线优先级行加标准链路与分册指针）。
  6. **修复 ① BGM 拖长成片 + 时长假自检**：`src/web-native/mux.ts` —— `planMux` 对超长 BGM 改为告警（说明会自动截到成片长度）；`muxArgs` 给 BGM 链加 `atrim=duration=<filmSeconds>,asetpts=PTS-STARTPTS`（在 `amix` 之前截断），淡出起点按 `min(bgmSeconds, filmSeconds) − fade` 算；终混音轨 `apad` 后再过 `atrim=duration=<filmSeconds>` 双保险；`muxWebNativeFilm` 自动探 BGM 时长（调用方常不传 `bgmSeconds`），混完**实测成片时长**（`durationSeconds` / `durationMismatchSeconds`），偏差 >0.25s 写 warnings + 回执「时长」行。调用方 `src/host-tools-web-native.ts` 用混音产物实测时长做交付时长断言 / `deliverWebNativeFilm.durationSec`，不一致进交付 blocker。修复前 39.024s BGM 把 30s 片拖成 39.008s，回执与 `card.json` 仍写 30.000s 通过。
  7. **修复 ② `subtitle_burn` 传节点 id 报「未知类型…不在可烧范围」**：`src/host-tools-subtitle.ts` 对齐 `cut_audio` 的 CV-376 分工 —— 裸文件名分支必须同时满足 `isAssetFileName(token) && classifyFile(token) !== null`（带媒体扩展名才当文件）；裸节点 id / uuid 先走 `findNodeByRef` 找节点、校验本地 URL 并产生血缘；找不到节点且不是可烧视频文件名时给「传节点 id 本身 / @ref / 纯文件名」的分诊提示（不再把错因说成文件名问题）。
  8. **修复 ③ 4 镜第 4 次撞 S2 preDelivery 3/3**：`STAGE_DELIVERABLES.S2` 与 `STAGE_INFO.S2.deliverables` 补 `video_generate`（生成路线的正常逐镜交付物）；镜像常量 `scripts/benchmark-creation.mjs` 同步（否则 `tests/creation-benchmark-stages.test.mjs` 双表对账变红）。
  9. **修复 ④ `cd ".../canvas-studio/skills" && …` 被误拒**：`src/source-read-policy.ts` 的 `refsSkills` 由 `/\/skills\//`（要求尾斜杠）改为 `/\/skills(?:\/|\\?["'\s]|$)/`，认 `skills` 作为路径末段（JSON 序列化后引号前带反斜杠）；`cd` 包根、读 `src/` 等仍照拒。
- **测试**：新增 `tests/cv-529-fixes.test.mjs` 5 条（超长 BGM 只告警、`muxArgs` 截断与淡出起点、真混音 5s BGM + 2s 画面成片仍 ≈2s 且时长复测、S2 `video_generate` 产出闸放行、`skills` 目录末段守卫）与 `tests/subtitle-burn.test.mjs` 1 条（裸节点 id 按节点解析并产生血缘）；既有 skill 守卫全部覆盖 —— `tests/step-cards.test.mjs`、`tests/web-native-contract-sync.test.mjs`（参数双向对账不受影响，表格行「关键参数」列反引号标识符仍 ⊆ schema）、`tests/skill-doc-anchors.test.mjs`、`tests/skill-catalog.test.mjs`、`tests/skill-progressive-disclosure.test.mjs`、`tests/web-native-authoring.test.mjs`（§7 三帧预览先于 `web_render_shot` 的断言在改写流程块后需保持：链路摘要不再重复工具名 `web_preview_open`）。
- **验证**：`tsc --noEmit` ×3 + `tsdown` + `tsc -p tsconfig.json`（emit lib）+ `verify-client-loader` 全绿；`node scripts/run-smoke.mjs` **5275/5275 通过、0 失败**（基线外新增 0）。
- **涉及文件**：`skills/canvas-studio-creation/SKILL.md`、`skills/canvas-studio-creation/references/{step-cards,toolchain-assemble,tool-contracts,web-native-authoring,quick-reference,toolchain-voice,intent-card}.md`、`src/web-native/mux.ts`、`src/host-tools-web-native.ts`、`src/host-tools-subtitle.ts`、`src/stage-budget.ts`、`src/source-read-policy.ts`、`scripts/benchmark-creation.mjs`、`tests/cv-529-fixes.test.mjs`（新）、`tests/subtitle-burn.test.mjs`、`docs/{STATUS,changelog,cv-details,canvas-ux-backlog}.md`。
- **待验收**：重跑 web-native 用例 —— ① 会话里逐镜调过 `web_render_shot`（画布出现逐镜视频节点、`sourceIds` 指向分镜卡、分镜托盘有片段、版本链有记录、封面/评审拼版图存在）；② 之后 `web_render_timeline` 复用已渲镜（不重渲）并落成片节点与 `deliver/final.mp4` + `card.json`；③ 超长 BGM 被自动截到成片长度且回执有告警、`card.json` 时长 = 目标时长；④ `subtitle_burn` 传节点 id 一次烧录成功并产生血缘；⑤ 4 镜生成路线第 4 次 `video_generate` 不再撞 3/3。修复后 skill 文档口径已同步为「超长 BGM 自动截断 + 混后复测时长」。

#### CV-530 · 2026-12-18 技能广场 UI 收口：GIF 官方技能置顶官方精选、去「试跑」角标、无 GIF 技能隐藏展示

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **触发**：2026-12-18 用户截图反馈 —— 技能广场 24 个官方技能平铺，带 GIF 的官方技能没有集中置顶；多张卡片右上角带「试跑」角标；希望先把没有 GIF 的官方技能从广场 UI 隐藏，但保留其能力。
- **改动**：
  1. **数据层（单一事实源 `skills/<name>/platform.yaml`）**：10 个带 `demo` GIF 的官方技能（brand-promo-video-generator / minimalist-product-ad-generator / 3d-animation-short-generator / co-op-game-intro-generator / handdrawn-live-video-generator / paper-collage-explainer-generator / papercraft-stop-motion-explainer / direct-street-interview-video / stage-startle-to-truce-encounter / music-video-subtitle-generator）全部 `featured: true`，使广场「官方精选」分区收齐全部 GIF 技能；其余 14 个无 GIF 官方技能标 `hidden: true`（cinematic-moves / action-scene-director 同时由 `featured: true` 改回 `false`，满足 C4 约束）。隐藏只影响展示：`SKILL_CATALOG` / `getSkillEntry` / 项目激活与对话调用链路均保留，SKILL.md 与 role/slot/handoff 未动。
  2. **快照同步**：`src/skill-catalog.ts` 的 `BUNDLED_CATALOG` 与上述 platform.yaml 逐字段同步（`tests/skill-platform-meta.test.mjs` 守卫）。
  3. **UI 去角标**：`src/client/SkillCard.tsx` 不再渲染右上角「试跑」角标；`src/client/SkillMarket.tsx` 详情弹窗不再渲染内联「试跑」角标；`stage: 'preview'` 数据与字典 key 保留，仅去掉展示。
  4. **结果**：技能广场默认「全部」视图只在「官方精选」标题下展示 10 张带 GIF 的官方技能卡；无 GIF 官方技能不再出现在广场 / 分类计数 / lobby 推荐横滚（`VISIBLE_CATALOG` 为 10 条），但仍可通过已装载清单、项目激活与名称调用使用。
- **测试**：`tests/skill-catalog.test.mjs` 新增 2 条（可见集合 = 带 GIF 官方技能且全部 featured；卡片/详情源码不含 `csSkillPreviewBadge`），并修正 `recommendedSkills` 默认 limit=8 小于 featured 数时的断言（取全量验证前缀顺序，并断言默认返回 8 条）。
- **验证**：`corepack yarn typecheck`、`corepack yarn build`、`corepack yarn verify:loader` 全绿；`corepack yarn test:smoke` **5407 项 / 通过 5406 / 失败 0**（1 skipped，基线外新增 0）。
- **涉及文件**：`skills/*/platform.yaml`（24 份）、`src/skill-catalog.ts`、`src/client/SkillCard.tsx`、`src/client/SkillMarket.tsx`、`tests/skill-catalog.test.mjs`。
- **待验收**：打开技能广场确认 ① 仅展示 10 个带 GIF 技能且位于「官方精选」下；② 卡片右上角与详情均无「试跑」；③ 在项目中激活/对话调用被隐藏技能（如 viral-remake / cinematic-moves）仍可用。

#### CV-531 · 2026-12-18 修复点击「我的技能」后左侧全部/分类页签消失（常驻导航）

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **现象**：2026-12-18 用户截图反馈 —— 技能广场点击左侧「我的技能」后，下方「全部 / 营销广告 / 视频风格 / 字幕配乐」整组页签消失，左侧只剩「已装载 / 我的技能」，中间搜索框与「仅显示未装载」也一并消失。
- **根因**：`src/client/SkillMarket.tsx` 把「我的技能」实现为与「发现」互斥的顶层视图（`view='uploaded'`），而左侧「全部」与分类页签、搜索框、仅显示未装载均被 `view === 'discover'` 条件包住；切到 `uploaded`（或 `loaded`）后这些导航元素被整组卸载，属于视图切换条件过窄，不是数据缺失。
- **修法**：
  1. 「全部」与分类页签改为常驻渲染，不再依赖 `view === 'discover'`；选中态统一为 `view === 'discover' && active === ...`（单一选中态，避免「我的技能」与「全部」同时高亮）。
  2. 点击「全部」/任一分类时同步 `setView('discover')` + `setActive(...)`，从「我的技能」「已装载」点分类可直接回到发现视图并筛选。
  3. 搜索框与「仅显示未装载」在非「已装载」视图（发现 + 我的技能）均保留，我的技能视图下同样可搜索/过滤。
- **验证**：`corepack yarn typecheck`、`corepack yarn build`、`corepack yarn verify:loader` 全绿；`corepack yarn test:smoke` **5407 项 / 通过 5406 / 失败 0**（1 skipped，基线外新增 0）。
- **涉及文件**：`src/client/SkillMarket.tsx`。
- **待验收**：打开技能广场 → 点「我的技能」，左侧全部/分类页签与顶部搜索保持可见且仅「我的技能」高亮；点任一分类回到发现视图并正确筛选；点「已装载」再点「全部」也能正常返回。

#### CV-532 · 2026-12-18 用户导入技能：「使用」插不进 chip + 角标误判「未进入模型列表」

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **现象**：2026-12-18 用户真机导入两个用户技能后反馈三件事：① 广场卡片角标显示「未进入模型列表」；② 点卡片上的「使用」，聊天框里什么都没插进去；③ 但同一批技能，agent 在会话里 `skill(name="wuxia-duel-choreography")` **能正常加载并按它产出回合表**（用户截图：加载技能 ✓ 0s、读取分册 ✓、产出「0.0-1.5s 试探 …」回合表）。
- **根因（两处，都在宿主侧，与模型无关）**：
  1. **「使用」按钮查错了目录**：`src/client/index.ts` 的 `insertSkillChipForName` 按注册名去 `VISIBLE_CATALOG`（= 内置目录，来自各 `skills/*/platform.yaml`）反查，而**用户导入的技能不在内置目录里** → 必然 miss → 真 chip 插不进去；剩下的纯文本降级路径（`StudioFrame.handleActivateSkill`）要往宿主 `.csConversation` 输入框写，而**对话在跑时输入框是 inert 的** → 写不进去 → 最终落到剪贴板分支，用户观感就是「点了没反应」。
  2. **角标读错了层**：用户技能的扫描者是 `skill-filesystem` provider，它**只挂在会话 preset 的 scope 层**（桌面层 `cordis.patch.yml` 的 `preset-canvas`；0.2.1 起宿主层的同名行被 `dsh-web-app` 禁用）。而上游 `ctx.skills.snapshot({ cwd })` **不传 scope 时只读全局层**（`packages/skill/skill/src/index.ts`：scope 省略 = global layer alone）→ 磁盘上有这条技能（广场卡片出现），快照里查无此名 → Host 判 `missing` → 红角标。**模型侧不受影响**：会话的 agent scope 以 preset scope 为父（`bindScopeParent`），读到的层链含 preset 层，所以技能一直可用（真机已证）。
- **修法**：
  1. `insertSkillChip` 的入参由**注册名**改为**技能条目本身**（`SkillRefEntry`）：`client/contracts.ts` 契约收窄、`client/index.ts` 去掉内置目录反查、`client/StudioFrame.tsx` 调用点传 `entry`。广场里的用户条目本来就带齐 `name/title/summary`（`SkillMarket.toCatalogEntry`）—— 数据没缺，只是被「查内置目录」挡了一道。
  2. 新增 `src/preset-scope.ts`：借一个 preset 的 scope key（上游 `acquireScope` 是租约，`release` 必须归还上游计数），`src/routes.ts` 的技能列表接口带上它读快照；**借不到（preset 未挂载 / 旧运行时无此服务）就退回旧的全局层读法**，绝不因此让接口失败。**服务要用 `ctx.get('agentPresets')` 取**（不是 `ctx.agentPresets`）—— 理由见下方「真机事故」。
  3. 用户技能包补 `title` frontmatter 字段（上游对未知键忽略；Host 用它做卡片与 chip 标题），此前回落成注册名，chip 会显示成 `⚡wuxia-duel-choreography`。
- **⚠️ 真机事故（2026-12-18 16:05，本条首版落码后即现）**：上面第 2 条的第一版写的是 `ctx.agentPresets` —— **Cordis 的服务属性读取不是「取不到就返回 undefined」，而是抛错**（上游 `vendor/cordis/src/reflect.ts` 的 proxy get 陷阱：插件没在 `inject` 里声明的服务 → `cannot get property "agentPresets" without inject`）。画布插件的 `inject` 是 `['webServer','tools','skills','settings','systemPrompt']`，不含它 ⇒ 真机上 `GET /canvas-studio/skills` **恒 500**（日志每 3 秒一条 `CS-UNC-000`）⇒ 用户技能列表恒空 ⇒ 用户观感是「导入的技能直接没显示出来」（重新导入时提示「已导入」则是 slug 已存在的正常提示，不是新缺陷）。**修法**：改用上游钦定的**可选服务**读法 `ctx.get('agentPresets')`（走全局 isolate-keyed store，不要求 inject；依据：上游事故复盘 0001「根因 #2」的修复结论，上游自己的 `agent-preset-registry/src/index.ts` 也写 `parent.get('agentPresets')`），并把「取服务」「归还租约」两处都包成不外溢的失败。**刻意不把 `agentPresets` 加进插件 `inject`**：`inject` 的语义是「等这个服务到位才激活插件」，宿主一旦不提供它（老运行时 / 非桌面宿主 / registry 被禁用），canvas-studio 会整个不激活 —— 代价远大于「角标少一层精度」，等于把可选依赖变成硬依赖。**另在技能列表接口加了一条「只在状态翻转时记一次」的 warn**（借不到 scope 时）：角标红在界面上只表现为一个红标、没有原因，留痕后下一次排查不必重新推一遍「是不是 frontmatter 的问题」。
- **验证**：`corepack yarn typecheck`、`corepack yarn build`、`corepack yarn verify:loader` 全绿；`corepack yarn check` 全绿，`test:smoke` **5425 项 / 通过 5424 / 失败 0**（1 skipped，基线外新增 0）。新增守卫：`tests/preset-scope.test.mjs`（**12 条**：借得到 / 归还 / 幂等 / 租约无释放入口 / 借不到 / 换下一个 preset / **取服务抛错不外溢** / **归还抛错不外溢** / **真 Cordis 上下文下 `ctx.get` 取得到、而 `ctx.agentPresets` 必抛 `without inject`** —— 这条正是首版 500 的照妖镜，普通对象假件测不出来）、`tests/preset-scope-visibility.test.mjs`（**2 条端到端**：起真 Cordis 上下文，把上游**真的** `SkillRegistry` 与**真的** `FileSystemSkillProvider` 挂进一个 scope（= preset 层），用临时 `DSH_HOME` 夹具 —— 不带 scope 时该技能查无此名（Host 判 `missing`，红角标的来源），带上 scope 时它在目录里且来源 `user-dsh`（Host 判 `found`/`idle`，角标变黄/绿）—— 把「scope 到底管不管用」从推断变成实证）、`tests/skill-chip-insert.test.mjs`（3 条：入口形状不得回退成「按内置目录反查」）、`tests/user-skills.test.mjs` 补 1 条（scope 必须透传给 snapshot）。
- **涉及文件**：`src/client/{contracts,index}.ts`、`src/client/StudioFrame.tsx`、`src/preset-scope.ts`（新）、`src/user-skills.ts`、`src/routes.ts`、`tests/{preset-scope,preset-scope-visibility,skill-chip-insert,user-skills}.test.mjs`。
- **待验收**：导入一个用户技能 → 广场角标应从「未进入模型列表」变为「未装载」/「已生效」；点「使用」应插出 `⚡<中文标题>` chip（对话在跑时也插得进去）；chip 提交后 agent 仍按该技能执行。

#### CV-533 · 2026-12-18 技能卡片角标：藏掉「未装载」

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **现象**：2026-12-18 用户真机反馈（CV-532 修完、角标从「未进入模型列表」变黄之后）：「这个标记也先隐藏吧，这里面容易让用户不好理解」—— 指技能卡片右下角那个「⚠️ 未装载」。
- **根因（不是判定错，是**这个态被放到了放不下解释的位置**）**：卡片上的角标只有**标记 + 三个字、没有解释正文**，而「未装载」的真实含义是「模型能看到它，但**本项目还没装载**，点「使用」即可」—— 用户在卡片上只能读成「技能没生效」。同一条目在**详情卡**里是有解释正文的（CV-332 写明「我传了为什么没用」的答案就在那里），所以状态本身没错，错的是**它出现在没有解释的地方**。
- **修法**：
  1. 卡片（compact）不再渲染「未装载」这一态；**其余四态一律照旧** ——「有冲突」必须留着（否则用户永远不知道自己被同名条目顶掉）、「扫描中」必须留着（否则导入后的短暂窗口看起来像「什么都没发生」）、「未进列表」留着（真失败，红字提示去改 frontmatter）、「已生效」留着（好消息）。**详情卡不藏**（那里有正文，是回答「我传了为什么没用」的地方）。
  2. 顺带把判定收口成**唯一实现**：新增 `classifyStatus(item)`，标签、样式类、卡片可见性三处都从它派生（此前标签与样式类各判一次，改一处漏一处就会两套说法）；视图与样式改用 `Record<SkillStatusKind, …>` 映射 —— 联合类型新增形态时这两张表**编译不过**，不会被一个 `default` 悄悄兜成另一种文案。
- **验证**：`corepack yarn typecheck`、`corepack yarn build`、`corepack yarn verify:loader` 全绿；`corepack yarn check` 全绿，`test:smoke` **5429 项 / 通过 5428 / 失败 0**（1 skipped，基线外新增 0）。新增守卫 `tests/skill-status-badge.test.mjs`（4 条：compact 下「未装载」不渲染 / 只藏这一态且其余四态仍在 / 详情卡仍渲染完整状态条 / 判定只有一处）。
- **涉及文件**：`src/client/SkillStatusBadge.tsx`、`tests/skill-status-badge.test.mjs`。
- **待验收**：广场 → 我的技能 → 卡片上不再有「⚠️ 未装载」（其余状态角标照旧）；点开该条目看详情 → 仍能看到完整状态条与解释正文。

#### CV-534 · 2026-12-19 对话流灰行 + 用户明确要求继续时直接追加阶段额度

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **现象**：阶段预算 / 读分册上限等拒收是写给模型的操作手册（`⛔ 故事板阶段（S1）读分册 / 加载 skill 已达上限（12 次）…`、`· 阶段预算：…`、`· 合法出路：先调用 ask_user_choice…`），经 `pre-execute` deny 被框架包成 `Error: …`，对话流 `ToolCallRow` 只看 `isError` 就画红并整段展示 —— 用户看了也解决不了。同时用户即使说「继续搜索」「继续读取」，也没有对应的加额通道（只能等 agent 弹 `ask_user_choice` 二次确认卡）。
- **修法（用户拍板四条：灰行 / agent 判意图 / +4 / 知情权）**：
  1. **展示层灰行**：`tool-presentation.ts` 新增 `isAgentOnlyFailure(block)` —— 成功/运行中块为 false；失败块看 `error.code` 是否 `isStudioErrorCode` 且 `!codeIsUserFacing(code)`（`CS-AGENT-FIX` / `CS-TOOL-PARAMS` / `CS-PARAM-003` / `CS-USER-002` 等 `audience` 不含 user 的拒收）。`ToolCallRow` 命中后按中性灰行渲染（`csToolRowAdjusted`，摘要「已自动调整，继续执行」/ 英文 `Adjusted automatically, continuing`，`data-state="adjusted"`，可展开看原文，详情键「详情」/`Details`），不画红；余额 / 网络 / 超时 / 生成失败等真失败保持红色。
  2. **加额通道（agent 判意图直接加，不再强制 `ask_user_choice`）**：`stage-budget.ts` 新增 `noteRealUserMessage`（`index.ts` 监听 `session/event` 的 `user/message` 且 `source.kind === 'user'`，按 `session.header.id` 记录最近 8 条真人消息、每条截 4000 字）与 `extendStageBudgetOnUserRequest(sessionKey, userQuote)`；新控制类工具 `extend_stage_budget({ userQuote })`（`host-tools-budget.ts`，加入 `CONTROL_TOOLS`，撞墙时仍放行且不计次）。判定顺序：无状态/未确认意图卡 → 拒；本阶段已追加过 → 拒（每阶段一次，与 `ask_user_choice` 通道共用机会）；额度未打满 → 拒；`userQuote` 为空 / 不是上次加额之后真人消息里的**逐字原话** → 拒（提示改用 `ask_user_choice`）。通过则本阶段 +4（`STAGE_UNLOCK_BONUS`；S1 墙钟超时同时重置墙钟），记录 `lastExtendAt` 使旧授权不能跨阶段复用。核对失败抛 `CS-AGENT-FIX`（对话流灰行）。
  3. **知情权**：成功回执写明「已按用户要求为本阶段（…）追加 4 次额度（当前上限 N 次；依据用户原话：「…」）」；工具行 B 档标题「追加额度」/ 英文 `Extend quota`，摘要「按你的要求「…」」；预算拒收回执「合法出路」改为双通道说明（用户已明确要求继续 → 调 `extend_stage_budget` 并逐字引用；用户未表态 → 调 `ask_user_choice`）。
- **验证**：`corepack yarn typecheck`、`corepack yarn build`、`corepack yarn verify:loader` 全绿；`test:smoke` **5437 项 / 通过 5436 / 失败 0**（1 skipped，基线外新增 0）。新增守卫 `tests/stage-budget-extension.test.mjs`（未打满/未进流程拒收且不消耗机会；`userQuote` 必须逐字出现在真人消息；成功 +4 与每阶段一次；旧授权不跨阶段；S1 墙钟重置；`ask_user_choice` 通道解锁后不可再用；撞墙仍放行且不计次；工具执行回执与 `CS-AGENT-FIX`；接线守卫）与 `tests/tool-presentation.test.mjs` 新增用例（`isAgentOnlyFailure` 真/假表；`extend_stage_budget` 展示档位与摘要）。
- **涉及文件**：`src/stage-budget.ts`、`src/host-tools-budget.ts`（新）、`src/host-tools.ts`、`src/index.ts`、`src/param-guard.ts`、`src/tool-presentation.ts`、`src/client/ToolCallRow.tsx`、`src/client/styles.ts`、`src/client/studio-ui-dicts.ts`、`tests/{stage-budget-extension,tool-presentation,tool-registry,skill-tool-refs}.test.mjs`、`docs/{canvas-studio-tools,changelog}.md`。
- **待验收**：对话流里预算拒收显示为灰行且可展开；用户说「继续搜索」后 agent 调 `extend_stage_budget` 追加 4 次并回显原话；用户未表态时仍走 `ask_user_choice`。

#### CV-535 · 2026-12-19 确认落地后自动唤醒 agent 继续推进 + 落地时预热纪律缓存

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **现象**：故事板完成后用户在画布顶条覆盖层点「确认落地」，画布上分镜卡已生成，但会话停住——必须再手动输入一句「继续」，agent 才继续下面的工作。
- **根因**：confirm 模式下 `write_storyboard(awaitingLanding:true)` 阻断项清零时 Host 会 `exec.concludeTurn()` 硬停 agent 回合；用户点「确认落地」后客户端 `client/index.ts` 的 `landStoryboard` 只做了 `POST /storyboard/land` → `reloadCanvasQueued` → `refreshWorkflow`，**没有唤醒 agent**（对照 `confirmKeyframes` 确认关键帧后会调 `wakeAgent('继续')`）。另有一处隐患：`storyboard-discipline-prompt.ts` 的缓存只在 `agent/created` 预热，provider 兜底是「异步刷新、下一轮生效」，落地后立刻唤醒的第一回合 system prompt 里会缺「已落地、阶段二已解锁」纪律段（真机 #137/#147/#152 曾因此白等两轮）。
- **修法**：
  1. **客户端唤醒**（`src/client/index.ts`）：`wakeAgent(text, targetSessionId?)` 支持显式目标会话（仍经 `sendChatText`，不直调 `conversation.send`）；`landStoryboard` 点击时先记下 `sessionAtClick` → 请求成功 → `reloadCanvasQueued` → `refreshWorkflow` → 复核 `resolveActiveProjectId() === projectId` 且 `currentSession === sessionAtClick` 才发唤醒文案「故事板已确认落地，画布已生成分镜卡，请按已落地故事板直接继续后续制作（不要再要求用户确认落地）」；失败分支直接抛错不唤醒；切走项目/会话不追发。`conversation.send` 是 queue 模式，会话恰好还在跑时排队不打断。
  2. **落地时预热纪律缓存**（`src/storyboard-discipline-prompt.ts` + `src/storyboard-land.ts`）：新增 `primeStoryboardDisciplineCache(cwd, document)`（不重读盘，document 为空时清缓存）；`landFirstTime` 与 `resumeLanding` 在推完 `executing` 后调用 `primeDisciplineAfterLanding` 用本次 `landed` 快照预热，读取项目失败一律吞掉不回滚落地（auto 模式自动落地同路径受益）。
- **验证**：`corepack yarn typecheck`、`corepack yarn build`、`corepack yarn verify:loader` 全绿；`test:smoke` **5442 项 / 通过 5441 / 失败 0**（1 skipped，基线外新增 0）。新增守卫 `tests/cv-535-landing-wake.test.mjs`（5 条：首落预热缓存 / 续做补完状态后预热 / prime 空值清缓存 / 执行体首落与续做接线顺序 / 客户端唤醒时序与归属复核 + 失败不唤醒 + wakeAgent 目标会话参数）。
- **涉及文件**：`src/client/index.ts`、`src/storyboard-discipline-prompt.ts`、`src/storyboard-land.ts`、`tests/cv-535-landing-wake.test.mjs`（新）、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **待验收**：故事板完成后点「确认落地」→ 画布出现分镜卡、覆盖层关闭，会话自动出现一条「故事板已确认落地…」并继续产出，无需手打「继续」；切走项目后再回看不追发；落地失败（有阻断项）不唤醒。

#### CV-536 · 2026-12-21 历程模式单击图片/视频/音频产物弹出输入卡

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **现象**：画布模式单击产出的视频/图片会弹出 `NodeInputCard`（修改弹窗），历程模式单击同一张视频卡只有选中高亮与工具条，没有弹窗。
- **根因**：自由画布单击开卡的链路是 `CanvasNode.handleNodePointerDown` → `CanvasSurface.onNodePointerDown` 写 `gesture.current = { mode: 'node', … }` → `onPointerUp` 的 `mode === 'node' && editBegun !== true` 分支调 `setInputCardNodeId`。历程模式为保持只读投影把节点按下换成 `onNodePointerDownWaterfall`，只调用 `onSelectNode`、不写 `gesture.current`，于是 `onPointerUp` 里永远进不了开卡分支。输入卡本身早已支持历程投影盒锚定（`cardNode` 的 `waterfallLayout.boxes`），只是单击通路在只读化时漏接。
- **修法**：
  1. `CanvasSurface.tsx` 新增 `waterfallClickRef`：`onNodePointerDownWaterfall` 在左键单击时记录 `{ nodeId, startX, startY, pointerId }`（Ctrl/Cmd 多选清候选并 return，仍不写 gesture / 不 armPointer / 不触发拖拽缩放连线）。
  2. `onPointerUp` 收口：左键、同一 `pointerId`、无 Ctrl/Cmd、`|dx|+|dy| ≤ CLICK_CLEAR_SLOP` → `setInputCardNodeId(nodeId)` 并 `setPromptEditNodeId(null)`，与自由画布同一套干净点击语义。
  3. 候选清理：`onSurfacePointerDown`（按空白）、`onPointerCancel`、`onPointerLeave` 与 Ctrl/Cmd 多选都会清空，防残留误开卡。
  4. 图片/视频/音频共用同一条节点点击通路，`NodeInputCard` 的 `form` 由节点 `kind` 自动选 `video` / `audio` / `image`；手动导入素材仍由 `isManualImportAsset` 过滤不弹卡；段产物格 `SegmentCell` 不是节点，与自由画布一致保持「点格选中该镜 + 双击播放」。
- **验证**：`corepack yarn typecheck`、逐步骤 `tsdown` + 双 `tsc`、`corepack yarn verify:loader` 全绿；`test:smoke` **5505 项 / 通过 5504 / 失败 0**（1 skipped，基线外新增 0）。新增守卫 `tests/canvas-input-card-req029.test.mjs` 1 条（候选记录 / Ctrl 多选清候选 / 松手开卡判据 / 三处清理）。
- **涉及文件**：`src/client/canvas/CanvasSurface.tsx`、`tests/canvas-input-card-req029.test.mjs`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **待验收**：历程模式单击图片/视频/音频产物弹出对应形态的输入卡；Ctrl/Cmd 多选、拖出画布松手、点空白、双击不误弹；自由画布行为不变。

#### CV-537 · 2026-12-21 故事板已落地后隐藏「确认落地」按钮

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **现象**：故事板确认落地到画布后，重新打开故事板页（顶栏显示「已落地 live · 只读回看」）时，顶栏仍出现「确认落地」按钮；落地不可重复，按钮只会让用户疑惑。
- **根因**：已落地判据 `sbLanded = sbVersions?.landed != null` 只看版本摘要，而 `sbVersions` 只在打开版本面板（`refreshStoryboardVersions`）或版本写操作后才拉取；落地后重新打开覆盖层时它仍是 `null` ⇒ 隐藏条件 `!(sbLanded && !sbLandedHalfway)` 不成立、按钮照出。同屏「关闭」按钮已按 `workflow.state !== 'storyboarding'` 显示，证明工作流状态早已是落地后。另外旧 `sbLandedHalfway = landed != null && state !== 'executing'` 在 `keyframe_review`（同样已落地）下会误判成半落地。
- **修法**（`src/client/StudioFrame.tsx`）：
  1. 新增 `sbStateLanded = workflow?.state === 'executing' || workflow?.state === 'keyframe_review'`（三态契约里两者都在落地之后、单向不回退；`workflow` 常驻 store，打开覆盖层即有值，不额外发请求）。
  2. `sbLanded = sbStateLanded || sbVersions?.landed != null`；`sbLandedHalfway = sbVersions?.landed != null && !sbStateLanded`（半落地续做仍保留按钮）。
  3. 既有隐藏/禁用条件 `!(sbLanded && !sbLandedHalfway)` / `disabled={landing || (sbLanded && !sbLandedHalfway)}` 不改，已落地完成后按钮消失；版本面板冻结文案随 `sbLanded` 一并生效。
- **验证**：`corepack yarn typecheck`、逐步骤 `tsdown` + 双 `tsc`、`corepack yarn verify:loader` 全绿；`test:smoke` **5505 项 / 通过 5504 / 失败 0**（1 skipped，基线外新增 0）。`tests/storyboard-land-resume.test.mjs` 更新半落地判据断言并新增 `sbStateLanded` / `sbLanded` / 隐藏条件 3 条断言。
- **涉及文件**：`src/client/StudioFrame.tsx`、`tests/storyboard-land-resume.test.mjs`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **待验收**：故事板确认落地后重新打开故事板页，顶栏不再出现「确认落地」；未落地项目仍显示「确认落地」；半落地（landed 已写但 state 仍 storyboarding）仍显示可点的续做按钮；`keyframe_review` 下不误显续做按钮。


#### CV-538 · 2026-12-22 脚本驱动镜模板：explainer-video 移植器 + ev-kurzgesagt-cosmos

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **需求/问题**：`code-video-templates/` 的 CSS 声明式模板（`@keyframes` + `data-bind`）做不了逐帧程序化矢量 / 3D 场景；上游 `doorlessai/explainer-video`（MIT）的示例观感强，但结构是 ES module + `/core/runtime/*` + importmap，直接拷进 web-native 会撞 C1/C2/C3（外链 `.js` 不允许、CSP 只放行内联、`connect-src` none）与 WN-02 / WN-10。
- **实现**：新增 `scripts/ev-port-shot.mjs`（可复现生成器；上游参与移植的路径有未提交改动 / 缺 commit 时拒绝生成）与 `skills/canvas-studio-creation/references/code-video-3d-templates/`：① 抽 `styles/kurzgesagt-cosmos/demo/index.html` 的 module 脚本，three 导入改写为解构 `window.THREE`、runtime 改相对路径、esbuild 打成 IIFE；② `new ExplainerStage` 追加 `capture:true`；`stage.js` 的 `start()` 只留 `renderCallback` 绑定 + 首帧 `seekTo(0)`（删 rAF 播放循环，避 WN-02）；③ runtime `currentTime` 改名 `__evT`（避 WN-10 对 `*.currentTime =` 的静态误报）；④ 追加 `window.__wn3d = { buildReady, renderAt(t) }`，按 `body[data-shot-seconds]` 等比映射到原 24s 场景；⑤ `manifest.json` 逐份登记上游 commit / 源文件与运行时哈希 / 补丁 / bundle 哈希，`LICENSE-explainer-video.txt` 随目录；⑥ 生成器对 bundle 做禁用项硬闸（rAF / `Math.random` / `Date.now` / `performance.now` / `setInterval` / `setTimeout` / `.currentTime` / ESM `import`·`export` / `</script`）。
- **验证**：`tests/code-video-3d-templates.test.mjs` 3 条（manifest 来源与哈希、全规则预检 error 0 仅 WN-07 warning 且 WN-02/WN-10 真跑、契约与禁用项）；无头 Chrome（1920×1080，DPR=1，宿主同款注入 `three.iife.js`）按上游 STYLE.md 的 6 个时刻（2.0 / 6.7 / 10.25 / 14.25 / 16.9 / 22.0s）与上游原 demo 逐帧 PNG sha256 **6/6 全等**、同帧往复幂等、`data-shot-seconds=8` 时 `renderAt(2.0)` 命中上游 6.0s 帧；证据 `docs/evidence/ev-port-kurzgesagt-cosmos-2026-12-22/`。预检回执固定 1 条 WN-07 warning（无 data-bind，预期）。本机全量 smoke 结果见提交说明。
- **涉及文件**：`scripts/ev-port-shot.mjs`、`skills/canvas-studio-creation/references/code-video-3d-templates/{README.md,manifest.json,ev-kurzgesagt-cosmos.html,LICENSE-explainer-video.txt}`、`tests/code-video-3d-templates.test.mjs`、`skills/canvas-studio-creation/references/{web-native-authoring.md,code-video-planning.md,code-video-templates/README.md}`、`docs/evidence/ev-port-kurzgesagt-cosmos-2026-12-22/`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **待验收**：按 `code-video-3d-templates/README.md` 把整份 HTML 经 `web_write_shot_html` 写进一镜（不传 `script`）→ 回执仅 WN-07 warning → `web_preview_open` 三帧构图与清晰度 → `web_render_shot({ quality: "high" })` 成片；确认高倍率采集下 canvas 清晰度、改 `data-shot-seconds` 后画面节奏与末帧落点。

#### CV-539 · 2026-12-22 脚本镜模板写入：`web_write_shot_html` 新增 `template` 参数 + 白名单加载 + 统一预检回执

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：真机暴露脚本镜模板无法可靠传入工具——整份模板 HTML 30–50KB，内联进 `html` 参数会撑爆上下文与阶段预算；真机出现 `html: "@file:..."` 被写成 160B 废页且回执假称「预检全过」、或绕过工具 `cp` 写页（覆盖预算/版本链/回执）；CSS 模板也没有按名实例化能力，Agent 只能读整份文件再抄。
- **实现**：① 新增 `src/web-native/template-catalog.ts`：读 `code-video-3d-templates/catalog.json`，校验收 `ev-[a-z0-9-]+` 名、仅从目录白名单内解析模板（拒绝未知 / `../` / 绝对路径 / 目录外 realpath），`applyShotSecondsDeclaration` 只替换 `body[data-shot-seconds]` 声明值（保留 0.01s 精度），`templateSourceLabel` 生成 `repo @ commit · slug` 来源串。② `web_write_shot_html` 新增可选 `template`：与 `html` / `script` / `dataJson` 互斥；缺 `html` 且缺 `template` 报错；`html` 去空白后以 `@file:` 开头直接 `CS-WEB-004` 拒收（说明工具不解析文件引用，指向 `template` 或完整 HTML）；模板同样要求 `shotId` 在故事板中、计入改写预算、走 `writeShot` 与 WN 全规则 `runPreflight`，`shotSeconds` 按音频优先口径（故事板实测锁定值权威，显式传入被覆盖并提示），未传则取模板默认时长。③ 回执新增模板名 + 来源 + 最终 `data-shot-seconds` + 逐条预检（`preflightRuleSummary`：WN-07 预期 warning / WN-02 / WN-10 PASS），下一步指向三帧 `web_preview_open` → `web_render_shot({ quality: "high" })`；模板首轮固定 1920×1080（其他画幅拒收）。④ `src/param-guard.ts` 将 `template` 归入 `HANDLE_PARAMS`；`toolchain-assemble.md` 参数表补 `template?` 以满足契约同步门禁。
- **验证**：新增 `tests/web-native-template-instantiation.test.mjs` 5 条（白名单/路径穿越/时长声明改写；正常写入回执与产物的预检逐条；`@file:`/互斥/画幅/空入参拒收且不落盘；时长显式/锁实测/缺省三种口径与文件值；故事板外镜 ID 拒收）+ fixtures `tests/fixtures/web-native/template-catalog/`。既有 `param-guard` / `web-native-contract-sync` 同步。本机验证：typecheck、clean、逐步骤 build（tsdown + tsc 双配置）、verify:loader、`test:smoke` 全绿（5565 项，5564 通过，1 skipped，0 名单外新增）。
- **涉及文件**：`src/web-native/template-catalog.ts`、`src/host-tools-web-native.ts`、`src/param-guard.ts`、`skills/canvas-studio-creation/references/toolchain-assemble.md`、`skills/canvas-studio-creation/references/code-video-3d-templates/catalog.json`、`tests/web-native-template-instantiation.test.mjs`、`tests/fixtures/web-native/template-catalog/`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **待验收**：真机会话里让 Agent 用 `web_write_shot_html({ shotId, template: "ev-kurzgesagt-cosmos" })` 写一镜（不传 html/script），核对回执来源/逐条预检/最终时长、`web_preview_open` 三帧、`web_render_shot({ quality: "high" })` 成片；并验证 Agent 传 `@file:` 或整份 HTML 时被拒收后改传 `template`。

#### CV-540 · 2026-12-22 脚本镜移植器 v2：addons shim / 时长静态解析 / 多行 import / 目录与选型 CLI

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **需求/问题**：132 个上游风格示例首版只移植成功 61 个，失败归因：three addons / 绝对路径模块 46、`fps`/`duration` 静态解析 16、多行 import 6、demo `currentTime` 3；移植器元数据写死 kurzgesagt 字段；脚本镜缺可检索目录与调用入口，Agent 无法按名选型。
- **实现**：`scripts/ev-port-shot.mjs` 基于 TypeScript 编译器 API 重写（只解析不执行上游代码）：① three addons shim —— esbuild 插件把 `three` 与 `/node_modules/three/build/three.module.js` 解析到虚拟模块（从上游 `three.module.js` 导出表生成 `export const X = globalThis.THREE.X`，不打包第二份 three），`/node_modules/three/examples/jsm/**` 只放行白名单 4 个 addon（`RoundedBoxGeometry`/`RoomEnvironment`/`MarchingCubes`/`BufferGeometryUtils`）并 resolve 到上游真实文件，addon 相对依赖一律拒绝；metafile 输入白名单 + 体积阈值 900KB + `/node_modules/` 残留硬闸；用到 addon 时随目录落 `LICENSE-three.txt` 且 manifest 登记每个 addon 路径 + sha256。② `parseStage` 静态解析 `duration`/`fps`（数字/数字串字面量、顶层常量、简写属性、四则常量表达式；`fps` 缺省 30，`duration` 缺省/动态表达式报错；解析值写入 manifest 与 HTML 头注释）；`hasTopLevelAwait` 对顶层 await 给出明确挂起错误。③ `parseModuleImports`/`rewriteDemoImports`/`runtimeClosureFiles` 按完整 import 语句（多行/别名/namespace/default/副作用）解析，只改写 `/core/runtime/*.js` → `./runtime/*.js`，其余 specifier 白名单校验。④ `renameCurrentTimeProperties` 只改属性访问与解构键（`{currentTime: t}`、`{currentTime}`），不动字符串/注释；`stripNoopSetPixelRatio` 删去无操作 `setPixelRatio(1)`（非 1 拒绝）以满足 WN-10。⑤ 元数据：自动字段读上游 `styles/<slug>/style.json` 并与静态时长/fps 校验对齐，人工选型字段读 `code-video-3d-templates/catalog.json`（校验 name/file/slug/duration/fps/canvas/upstream.commit/sourceSha256）；`--all` 批量重生成、`--check-all` 重算比对并检查陈旧条目；参与移植路径（demo/style.json/runtime 闭包/addons/LICENSE）有未提交改动拒绝生成。⑥ `catalog.json` schema 固化；`skills/canvas-studio-creation/tools/list-web-templates.mjs` 新增 `--kind css|3d|all`（缺省 css 保持既有输出）：脚本镜输出中文名、调用 `web_write_shot_html({ shotId, template: "ev-..." })`、风险（WebGL/英文标签/体积）、「无 data-bind / WN-07 预期 warning」标注与脚本镜使用提醒，支持 `--keyword/--position/--strength/--family/--json`。
- **验证**：addons spike（`docs/evidence/ev-port-addons-spike-2026-12-22.md`）：4 个 addon 代表模板无头 Chrome（1920×1080 DPR=1）与上游逐帧对比 3/3 全等（macbook-3d-showcase / cellular-bio-3d / aviation-design-chronicle），`ai-automation-pipeline` 仅 5–14 像素差 1/255（无头 WebGL 首次上下文 1bit 舍入抖动：移植侧连续 3 次 sha256 一致，上游自身首次与后两次不同）。132 风格重扫：**126 OK / 6 FAIL**（全部顶层 await：wealth-compounding、casually-minimal-doodle、finance-diorama-3d、lemmino-noir-dossier、polity-year-morph、vox-halftone，按 P0-5 挂起）；126 份在 1920×1080/20s/30fps 下全规则预检 error 0（仅 WN-07 warning），`<60KB` 104 份、`≥60KB` 22 份（最大 eastory-frontline-map 350KB）。`tests/ev-port-shot.test.mjs` 6 条 + `tests/code-video-3d-catalog.test.mjs` 3 条全绿；既有 `code-video-3d-templates`（3 条）/`code-video-list-templates`（5 条）全绿；`ev-kurzgesagt-cosmos` 已用 v2 重生成并通过 `--all`/`--check-all`。本机验证链：typecheck / build / verify:loader / test:smoke **5574 项，5573 通过，0 失败，1 skipped，0 名单外新增**。
- **涉及文件**：`scripts/ev-port-shot.mjs`、`skills/canvas-studio-creation/tools/list-web-templates.mjs`、`skills/canvas-studio-creation/references/code-video-3d-templates/{catalog.json,manifest.json,ev-kurzgesagt-cosmos.html}`、`tests/ev-port-shot.test.mjs`、`tests/code-video-3d-catalog.test.mjs`、`docs/evidence/ev-port-addons-spike-2026-12-22.md`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **待验收**：目录 3D 条目在真机经 `list-web-templates.mjs --kind 3d` 可选、`web_write_shot_html({ template })` 写镜后能渲染；后续批 2 的 addon 模板真机成片验收（复用本批 `LICENSE-three.txt`/addon 哈希登记）。


#### CV-541 · 2026-12-22 脚本镜模板验证器：无头 Chrome 逐帧对比 / 幂等 / 时长映射 + 缩略图门禁

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **需求/问题**：脚本镜移植模板（Canvas 2D / WebGL）缺可重复的机器验证与缩略图：手工抽帧证据无法覆盖 manifest 里每个模板，「宿主注入 `three.iife.js` 后画面与上游原 demo 一致 / 同帧幂等 / 改 `data-shot-seconds` 仍命中正确帧」没有回归闸；目录卡缺缩略图；manifest、catalog、README 三处元数据可能漂移。
- **实现**：
  1. 新增 `scripts/ev-headless.mjs`（开发/CI 公共件）：不引入 playwright，直接用 Node 22 全局 WebSocket/fetch 走系统无头 Chrome CDP（`--headless --enable-webgl --use-gl=angle --enable-unsafe-swiftshader` 等与上游 `core/render/browser.mjs` 对齐）；按宿主同款位置在 `<body>` 后注入 `three.iife.js` 并挂 WebGL 探测脚本；提供 `openPortedPage` / `openOriginalPage`、逐帧 `renderAt` / `seekTo` + 双 rAF、截图、浏览器内解码 PNG 像素差、Performance 指标、WebGL 渲染器信息、拼版画布与 JPEG 导出（quality 百分比→0–1 小数）、本地只读静态服务器。
  2. 新增 `scripts/ev-verify-port.mjs`：读 manifest（支持 `--only` / `--templates` / `--source` / `--out` / `--chrome`），校验上游 HEAD 与 manifest 登记 commit 一致；1920×1080 DPR=1；采样 0/20/40/60/80/95% 时刻对比上游原 demo 同刻帧（Canvas 2D 必须 PNG sha256 逐字节相等；WebGL 走容差分支 `maxDelta ≤ 2` 且差异像素 ≤ 0.05%，因为无头 WebGL 首帧有 1bit 舍入抖动）；同帧幂等 t1→t2→t1；`body[data-shot-seconds]` 缩短 D/2 与拉长 1.5D 后 `renderAt(按比例时刻)` 必须命中对应原帧；记录逐帧 seek 耗时、JS 堆峰值、WebGL 渲染器；输出 `report.json`、`report.md`、拼版图 `sheet-<name>.jpg`（上排移植 / 下排上游）；任一失败退出码 1。**坑与修法**：同一无头 Chrome 多开 page target 时后台页停帧（`requestAnimationFrame` 不触发、截图/渲染卡死）→ 全程复用单个 CDP page 按阶段串行；`canvas.toDataURL('image/jpeg', q)` 的 q 是 0–1 小数，传 82 会被钳成最高质量 → 导出函数统一把百分比转小数。
  3. 新增 `scripts/ev-template-thumbs.mjs`：按 10/35/65/90% 采 4 帧拼 2×2 480×270 JPEG 写 `<模板目录>/thumbs/<name>.jpg`，体积超 30KB 自动逐档降 quality，目标 10–30KB（超限退出码 1）。
  4. 扩 `tests/code-video-3d-templates.test.mjs`：遍历 manifest 全部模板 —— manifest↔catalog 选型字段逐键一致、`style.json` 自动字段一致、缩略图存在且 JPEG 480×270 / 8–40KB、README 选型表行与元数据（slug/commit 前缀/画幅/时长@fps）一致、addons 白名单路径/哈希与 `LICENSE-three.txt` 随目录（无 addons 不得登记 threeLicenseFile）、bundle 禁 `/node_modules/` 残留；既有来源/哈希/预检（error 0 仅 WN-07，WN-02/WN-10 真跑）/AST 纯度/契约断言自动覆盖每个模板。
  5. 证据与产物：`docs/evidence/ev-port-verify-2026-12-22/`（`report.json`、`report.md`、`sheet-ev-kurzgesagt-cosmos.jpg`；`docs/evidence/**` 已由 `dsh-plugin-desktop/package.json` 的 `files` 排除，`tests/package.spec.ts` 的 docs 目录循环自动守门，无需改包配置）；`thumbs/ev-kurzgesagt-cosmos.jpg`（28175B，480×270）。
- **验证**：`ev-verify-port.mjs` 在 shipped 模板 `ev-kurzgesagt-cosmos` 上 **1/1 通过**（6/6 逐字节一致、幂等 OK、缩短/拉长映射 OK；seek 均值 8.27ms，堆峰值 2.92MB）；另用 /tmp 4 个 addon 模板对 `ev-ai-automation-pipeline` 验证 WebGL 分支 **1/1 通过**（6/6 容差内，maxDelta 1，幂等/映射 OK）。本机验证链：`typecheck`、`build`、`verify:loader`、`test:smoke` **5575 项 / 通过 5574 / 失败 0 / 1 skipped / 名单外新增 0**；`tests/code-video-3d-templates.test.mjs` 4 条（原 3 + 新 1）全绿。
- **涉及文件**：`scripts/ev-headless.mjs`、`scripts/ev-verify-port.mjs`、`scripts/ev-template-thumbs.mjs`、`tests/code-video-3d-templates.test.mjs`、`skills/canvas-studio-creation/references/code-video-3d-templates/thumbs/ev-kurzgesagt-cosmos.jpg`、`docs/evidence/ev-port-verify-2026-12-22/`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **待验收**：阶段 D Skill/文档接入后，批 1 模板逐个生成缩略图 + `ev-verify-port --only <name>` 留证（Canvas 2D 逐字节、WebGL 容差内、幂等与映射全过），并做真机三帧 / 高清成片验收。

#### CV-542 · 2026-12-22 脚本镜模板 Skill/文档接入：`template` 唯一写法 + 选型与配额纪律

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P2
- **需求/问题**：阶段 A–C 已把 `template` 写入、移植器 v2、验证器/门禁代码落齐，但 Skill 文档仍教「读整份 HTML 传 `html`」旧路，`code-video-planning.md` 没有脚本镜配额纪律，`tool-contracts.md` 参数表缺 `template`，Agent 会走回 `@file:` / `cp` / 读 50KB HTML 的老路。
- **实现**：
  1. `references/code-video-3d-templates/README.md` 全文改写：唯一推荐路径 `list-web-templates.mjs --kind 3d --keyword` → `web_write_shot_html({ shotId, template })` → 三帧预览 → `web_render_shot({ quality: "high" })`；选型表每模板一行（中文名/画面/场景/位置/强度/家族/完整镜/来源 slug+commit/画幅/时长@fps）；自然语言选型表（U0）；整片配额纪律（1 种模板、相邻不连用强视觉脚本镜、首轮不接 `code-video-check`）；生成器 7 步 + 产物硬闸（含 `/node_modules/` 残留与 `setPixelRatio(1)` 处理）；验证器/缩略图/已出证据；已知边界（无 data-bind、字体未随包、仅 16:9、模板名白名单、音频事件未映射）。
  2. `references/tool-contracts.md` §2.1：`html` 改「与 `template` 二选一」，新增 `template` 行（白名单来源、互斥参数、固定 1920×1080、WN-07 预期、禁读整页/cp/script）；`dataJson` / `script` 标明与 `template` 互斥；补示例、回执新增行、写入前拒收清单（非法名/冲突/`@file:`/非 1920×1080）。
  3. `references/web-native-authoring.md` §2.5：开头改为「先查 3D 模板再考虑自写 `script`」；末尾新增「现成模板（优先路径）」块（命令、只传 template、WN-07 预期、文案硬编码不可改、改镜长等比映射、配额与目录指向、现成一例）。
  4. `references/code-video-planning.md` §0.2 新增第 9 条（脚本镜按 1 种模板计入整片配额、相邻两镜不连用强视觉脚本模板、同模板 ≤2 镜、混排保持底色/字体/节奏连续、首轮 `code-video-check` 不解析脚本镜也不背书、何时不硬套）；§3 精修档改为「先查模板 → 命中传 `template` → 无匹配才自写 `html`+`script`」。
  5. `references/step-cards.md` W1 行补 3D 脚本镜选型与 `template` 写法、互斥、WN-07 预期；`references/quick-reference.md` §1 新增模板速查行、§2 新增 `@file:` 拒收与参数互斥/未知模板两条症状、§3 骨架纪律补 `--kind 3d`；`tests/contract-sync.test.mjs` 的 `web_write_shot_html` 参数清单登记 `template`。
- **验证**：`skill-doc-anchors` 6、`skill-tool-refs` 25、`skill-progressive-disclosure` 9、`skill-catalog` 13、`skill-discipline` 11、`skill-mode-terms-guard` 3、`contract-sync` 16、`code-video-3d-templates` 4、`code-video-3d-catalog` 3、`web-native-template-instantiation` 5 均 0 失败；README 选型行与 manifest 校验通过；新增文案无退役执行模式用词。
- **涉及文件**：`skills/canvas-studio-creation/references/{code-video-3d-templates/README,web-native-authoring,code-video-planning,step-cards,quick-reference,tool-contracts}.md`、`tests/contract-sync.test.mjs`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **待验收**：随批 1 模板引入一起在真机验收前核对 Agent 是否能按文档走通 `list-web-templates --kind 3d` → `web_write_shot_html({ template })` → 三帧预览 → high 渲染。

#### CV-543 · 2026-12-22 批 1 脚本镜模板引入：极简矢量 / 绘本纸艺 / 版图地图 / 深空 WebGL

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：阶段 A–C 的工具链（`template` 写入、移植器 v2、验证器/缩略图/门禁）与阶段 D 的 Skill 文档已就绪，但目录只有 1 个 `ev-kurzgesagt-cosmos`；需要按方案 §6.2 批 1 引入 4 个代表模板（3 个 Canvas 2D + 1 个 WebGL），过静态门禁、无头抽帧、缩略图与真机验收。
- **实现**：
  1. 模板生成：`ev-port-shot.mjs --all` 生成 4 份并重建 `manifest.json`（5 份；bundle 40.9–47.1KB、HTML 41.7–48.8KB，均 `<60KB`；无 addons）：
     `ev-clean-vector-explainer`（`clean-vector-explainer`）、`ev-teded-editorial-cutout`（`teded-editorial-cutout`，上游 slug 为 teded 拼写）、`ev-empire-territory-timelapse`（`empire-territory-timelapse`）、`ev-astrum-space-odyssey`（`astrum-space-odyssey`）。
     生成器修：上游 `clean-vector-explainer/style.json` 没有 `fps` → `styleMetaOf` 用静态解析的有效值补齐 `style.duration/fps`，保证 manifest.style 与顶层恒等（不手写）。`--check-all` 5/5 通过。
  2. 选型元数据：`catalog.json` 新增 4 条（中文名/场景/useCase/关键词/位置/强度/家族/备注/limits/风险/thumb/上游 sourceSha256）。风险标定：clean-vector `bakedText=高`（6 章英文标题+说明句）、astrum `中`（5 章英文标签）、empire `中`（英文地名/年份/份额）、teded `低`（画面无字），`astrum` WebGL=true；四者 `size=中`。
  3. 缩略图：`thumbs/<name>.jpg` 4 张（480×270 JPEG、q54–78、23.2–28.7KB，落在 10–30KB）。
  4. README：选型表 5 行（每行含文件/slug/commit/画幅/时长@fps/画面/场景/位置/强度/家族/完整镜）；自然语言选型表换成 5 个模板的真实匹配；边界补英文标签与 WebGL 容差说明；已出证据改为 5 模板全量。
  5. 无头证据：`docs/evidence/ev-port-verify-2026-12-22/{report.json,report.md,sheet-<name>.jpg 5 张}` —— Canvas 2D 4 份 6/6 帧 PNG sha256 逐字节一致（seek 均值 9.2–16.9ms，堆峰值 2.7–5.0MB）；`ev-astrum-space-odyssey`（WebGL，ANGLE Metal Apple M3）5/6 逐字节 + 1 帧容差（60px、maxDelta 1/255、占比 0.0029%），seek 均值 10.1ms / 堆峰值 6.5MB；5 份全部同帧幂等（t1=8.4s→t2=18s→t1）与 `data-shot-seconds` 缩短（12s→renderAt 4.8s=9.6s 帧）/拉长（36s→renderAt 21.6s=14.4s 帧）映射通过。
  6. 真机验收卡：`docs/evidence/ev-port-batch1-acceptance-2026-12-22.md`（A 自然语言主验收含 8 条硬标准与记录表；B `ev-astrum-space-odyssey` WebGL 真机抽验；C 判定口径）。
- **验证**：`ev-port-shot --all` / `--check-all` 通过；`ev-verify-port` 全量 **5/5 通过**（Canvas 2D 4 · WebGL 1）；`code-video-3d-templates` / `code-video-3d-catalog` / `ev-port-shot` / skill 门禁等 8 套 **74 项 0 失败**；`dsh-plugin-desktop/tests/package.spec.ts -t "fixes the installed application identity"` 1 通过（`docs/evidence/**` 排除规则与模板/缩略图随包配置未被破坏；模板目录 432KB、新增 4 模板+缩略图约 +284KB 属预期，evidence 784KB 不进包）。全链 `typecheck → build → verify:loader → test:smoke` 通过：**5577 项 / 5576 通过 / 0 失败 / 1 skipped / 名单外新增 0**；顺手修 `tests/web-native-template-instantiation.test.mjs` 临时目录清理竞态（后台 metrics 落盘导致 `rmSync` 偶发 ENOTEMPTY → 改为重试清理 `removeDir`）。
- **涉及文件**：`skills/canvas-studio-creation/references/code-video-3d-templates/{catalog.json,manifest.json,README.md,ev-clean-vector-explainer.html,ev-teded-editorial-cutout.html,ev-empire-territory-timelapse.html,ev-astrum-space-odyssey.html,thumbs/}`、`scripts/ev-port-shot.mjs`、`tests/web-native-template-instantiation.test.mjs`、`docs/evidence/ev-port-verify-2026-12-22/`、`docs/evidence/ev-port-batch1-acceptance-2026-12-22.md`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **待验收（停在人工评审）**：① 人工看 4 张拼版图（`docs/evidence/ev-port-verify-2026-12-22/sheet-ev-*.jpg`）确认无黑屏/裁切/低质、英文标签可接受；② 真机 Electron 按 `ev-port-batch1-acceptance-2026-12-22.md` 走主验收（至少 1 个 Canvas 模板全链路）+ `ev-astrum-space-odyssey` WebGL 抽验（三帧、high 渲染耗时、渲染器）。

#### CV-544 · 2026-12-23 音乐纯器乐交付口径对齐官方 YuE2（试听验收 + 结构性有界重试）

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：批 1 真机验收 A（session-4c87c29d）BGM 仍出人声——agent 已按 C-7 写 `instrumental, no vocals` + 排除词且 `lyrics` 留空。对照官方 `multimodal-art-projection/YuE` 的 `skills/yue2-music/instrumental/SKILL.md`：官方纯器乐 = `YuE2 写谱（ABC）→ 把 Vocal 轨全部音符（音高/起音/时值）移到 Ins 轨、Vocal 只留休止 → 以修改后的谱重新渲染`，明确说提示词 `no vocals` 不可靠、「文件检查不等于确认无人声」；官方需要独立 GPU 环境（Linux、Python 3.10+、BF16 NVIDIA 24GB 级、权重约 7.8GB）。我方 `music_generation` 走 Drama `audio.yue2 @ txt2audio`，模型目录 capabilities 只有 `txt2audio`，入参 `prompt/lyrics/duration`（另兼容元数据已退役），**没有** `plan/score/ABC/cot/Vocal→Ins` ⇒ 官方谱面层流程在现产品内无法执行。原 skill（C-7，2026-12-22）把提示词排除词写成「双保险必写」，既未声明能力边界，也没有验收与有界失败流程，不严谨。
- **实现**：
  1. `skills/music-prompt-writing/SKILL.md`：新增 §零「纯器乐（无人声）的官方口径与本工具边界（2026-12-23）」：记录官方流程/环境前提/「文件检查不等于确认无人声、没有听音能力不编造听感结论」、本工具只有 text2music 子集；确定原则 = 写词降概率（C-7） + 交付前强制试听验收 + 最多 2 次结构性改词重试 + 如实告知 + 不得宣称「已确认纯器乐无人声」。C-7 改写为三段：写词（保留排除词/风险词清单）、验收（回执话术「请试听是否有人声，若有我换乐器重生成」；确认前只写「待试听确认」）、有界重试（最多 2 次且必须结构性改词：删 pad/ambient/lead synth/长音铺底，换有明确起音的纯器乐组合；两次后仍有人声停止，说明后端无谱面层控制，给出选项不硬抽）。
  2. `skills/music-prompt-writing/references/caption-lyrics-rules.md`：风险词注补「写全也只能降概率；官方需乐谱层移 Vocal→Ins，本后端未暴露」；§4 纯器乐写法重写（删已退役的 `language="unknown"` 提法，补「能力边界（2026-12-23 对齐官方）」块与验收/重试指针）。
  3. `src/host-tools.ts`：`music_generation` 描述把「必须双保险」改为「必写排除词（仅是概率性缓解、不保证无人声）」，写明官方谱面层流程、本后端未暴露谱面/ABC/cot、工具不检测人声、确认前不得宣称、有人声按 skill 结构性改词最多重试 2 次后如实告知停止；`renderMusicResult` 纯器乐分支新增「⚠️ 纯器乐 BGM 待试听确认」回执行（把约束送进模型当轮上下文）。
  4. `docs/canvas-studio-tools.md` A10 补「纯器乐边界（CV-544）」块；`tests/music-prompt-writing.test.mjs` C-7 用例改为官方口径守卫（主文含 乐谱层/Vocal/Ins、不能保证无人声、最多重生成 2 次、待试听确认、无听音能力不编造；工具描述/回执含不保证无人声/未暴露谱面/试听确认/最多重试 2 次；禁止「必须双保险」）。
- **验证**：定向 11 套全绿：`music-prompt-writing` 4、`skill-discipline` 11、`skill-doc-anchors` 6、`skill-progressive-disclosure` 9、`skill-catalog` 13、`skill-tool-refs` 25、`skill-mode-terms-guard` 3、`music-generation` 15、`contract-sync` 16、`status-shape` 6、`file-size-guard` 3；全链 `typecheck → build → verify:loader → test:smoke` 通过 **5577 项 / 通过 5576 / 失败 0 / 1 skipped / 名单外新增 0**。
- **涉及文件**：`skills/music-prompt-writing/{SKILL.md,references/caption-lyrics-rules.md}`、`src/host-tools.ts`、`docs/canvas-studio-tools.md`、`tests/music-prompt-writing.test.mjs`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **上游依赖 / 遗留**：真正确保无人声需后端在 `audio.yue2` 暴露官方谱面链路（如新增 `txt2instrumental` 或 `instrumental` 开关：YuE2 写谱 → 把 Vocal 音符移入 Ins 轨 → 以修改后的 ABC 重新渲染）；本机 macOS M3 + 后端仅 `txt2audio`，无法实跑官方 `instrumental.py`（Linux + 24GB NVIDIA + 约 7.8GB 权重）。**待验收**：真机复测 BGM 场景确认回执/话术/失败停止生效（或等后端支持后改走官方谱面流程）。


#### CV-545 · 2026-12-23 纯器乐客户端侧加强（回执体检 + 骨架/阶梯）+ 脚本镜模板入口可见性修复

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：
  1. **模板入口不可见（验收 A · session-4c87c29d）**：3 镜全自写 HTML（`web_write_shot_html` 传 `html+dataJson` ×3）、0 次 `list-web-templates.mjs`、0 次 `template`。根因是文档可见性：`web-native-authoring.md`（约 2.7 万字符）整读被截断（留头约 8640 + 尾 2160），「现成模板（优先路径）」块藏在 §2.5 末尾（原 229–247 行，字符 10339 起，恰在省略段内）；grep 标题只见 `## 2.5 3D 镜脚本契约` 与 `## 3`，主 `SKILL.md` 0 处提及 `list-web-templates` / `template`；模型把模板发现与 Remotion `list_templates` 混为一谈。
  2. **纯器乐 BGM 客户端侧可加强项（验收 A / session-d1e2d3ec）**：CV-544 已把口径改为「概率性缓解 + 试听验收 + 最多 2 次结构性改词」；客户端还能补三件：① 生成回执自动体检 prompt 里残留的易人声化词 / 缺失排除词，别等用户听完再回头查；② 给可直接抄的纯器乐 Caption 骨架与风险词→安全替换表；③ 原推荐里仍含高风险写法（整段连奏 `soft strings`，以及示例里的 `warm ambient` 带出 `ambient`），须把 `ambient` 与整段连奏弦乐纳入风险词并改成有明确起音的组合。
  3. **模板题材错配（session-d1e2d3ec）**：单镜 16.1s 把 `ev-kurzgesagt-cosmos` 套进钻石题材，前 3–4s 出现无关的船与彩虹镜头——模板是固定剧情的 24s 多场景动画，不重排场景，需在 README 边界写清。
- **实现**：
  1. `skills/canvas-studio-creation/references/web-native-authoring.md`：把「现成模板（优先路径）」整块（CLI + 只传 template + 预检 WN-07 预期 + 配额 + 边界）前移为独立 `## 0.5 现成脚本镜模板（优先路径）：程序化矢量 / 3D 场景先查这里`（插在 §0 与 §1 之间，文件字符 1813 起，必在整读头段内），补「固定剧情多场景 / 题材必须匹配 / 缩短只等比压缩不重排场景（session-d1e2d3ec）」；原 §2.5 标题改为 `## 2.5 3D 镜脚本契约与脚本镜模板（…）` 并留「（§0.5）」指针。
  2. `skills/canvas-studio-creation/SKILL.md` 路线优先级行尾补「**脚本镜模板优先（CV-545）**：机制演示 / 几何动效 / 时空演变这类程序化逐帧场景，先 `list-web-templates.mjs --kind 3d --keyword <题材>` 选型，命中就 `web_write_shot_html({ shotId, template: "ev-<slug>" })`（只传 template），细则见 §0.5 与 README」。
  3. `skills/canvas-studio-creation/references/code-video-3d-templates/README.md`「已知边界」补「固定剧情多场景」条。
  4. **纯器乐加强（客户端侧）**：
     - 新增 `src/music-caption-lint.ts`：`lintInstrumentalCaption(prompt)` 纯函数——先剥 `no vocals / no choir / no vocal pad / no hum / no wordless vocal / no ad-libs …` 否定短语（长短语排前，避免 `no vocal pad` 被 `vocals?` 吃成残留 `pad` 误报），再扫风险词（`ambient` / `ambient pad` / `synth pad` / `choir pad` / `vocal pad` / `pad` / `choir` / `vocal(s)` / `voice` / `humming` / `wordless` / `ooh(s)` / `singing`），并查必写排除词 `instrumental` / `no vocals` 是否缺失。
     - `src/host-tools.ts` `renderMusicResult` 纯器乐分支接入体检：命中风险词回执逐项点名（反引号词表）并指向 C-7 阶梯「删掉这些词做结构性改词（不要只追加排除词），最多重试 2 次」；缺排除词逐项点名；有歌词（非纯器乐）不体检。`music_generation` 描述同步风险词表（补 `ambient` 与整段连奏 `soft strings`）与铺底建议（`warm analog synth arpeggio, plucked strings, felt piano`），注明回执会静态体检。
     - `skills/music-prompt-writing/SKILL.md` C-7：写词条补 `ambient`、整段连奏 `soft strings` 风险词与有起音替换建议 + 指向骨架；「出了人声」重写为**逐级降配两级阶梯**（第 1 次删风险源换有起音乐器；第 2 次降到 1–2 件乐器 + 轻打击；两次后停止并如实告知），列真机两例（session-603d7fe5 / 批 1 验收 A）。
     - `skills/music-prompt-writing/references/caption-lyrics-rules.md`：风险词注补 `ambient` 与整段连奏弦乐并改铺底建议；§4 新增「可直接抄的纯器乐 Caption 骨架」「风险词 → 安全替换表」「两级重试阶梯」。
     - `docs/canvas-studio-tools.md` A10 增「客户端侧加强（CV-545）」块。
  5. 新增 `tests/music-caption-lint.test.mjs`（4 项）：风险词命中且否定短语不误报、安全骨架零告警、缺排除词逐项点名、`output.render` 回执行为断言（风险词回执含词名与「最多重试 2 次」；缺排除词回执逐项点名；安全 prompt 不误报；有歌词不体检；CV-544 待试听提示仍在）。
- **验证**：定向 15 套全绿：`music-prompt-writing` 4、`music-caption-lint` 4、`music-generation` 15、`contract-sync` 16、`web-native-authoring` 11、`web-native-contract-sync` 13、`code-video-3d-templates` 4、`code-video-3d-catalog` 3、`skill-discipline` 11、`skill-progressive-disclosure` 9、`skill-catalog` 13、`skill-doc-anchors` 6、`skill-tool-refs` 25、`status-shape` 6、`file-size-guard` 3；全链 `typecheck → build → verify:loader → test:smoke` 通过 **5581 项 / 通过 5580 / 失败 0 / 1 skipped / 名单外新增 0**。
- **涉及文件**：`skills/canvas-studio-creation/{SKILL.md,references/web-native-authoring.md,references/code-video-3d-templates/README.md}`、`skills/music-prompt-writing/{SKILL.md,references/caption-lyrics-rules.md}`、`src/music-caption-lint.ts`、`src/host-tools.ts`、`docs/canvas-studio-tools.md`、`tests/music-caption-lint.test.mjs`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **上游依赖 / 遗留**：真机验收 A 需用修好的 Skill 文档重跑（模板入口已前移至头段 + SKILL.md 可见）；「无人声保证」仍依赖后端谱面层能力（见 CV-546 需求文档），客户端只做到「降概率 + 回执体检 + 有界重试 + 试听验收」。


#### CV-546 · 2026-12-23 音乐纯器乐后端能力需求文档（instrumental 开关 / 两级 plan+render+seed）

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表；待后端排期）
- **优先级**：P1
- **需求/问题**：CV-544 复核官方 YuE2 后确认：纯器乐必须由**乐谱层**保证（YuE2 写谱 ABC → Vocal 轨音符移 Ins 轨、Vocal 留休止 → 重渲染），本后端 `txt2audio`（API v0.9.0：`caption_prompt` / `lyrics_prompt` / `duration`，`bpm`/`keyscale`/`language`/`timesignature` 不消费，无 seed）不暴露谱面/乐器轨参数，提示词排除词只能降概率；需要一份给后端的接口需求，把「生成前就保证无 Vocal」的能力补上。
- **实现**：新增 `docs/plans/音乐纯器乐-后端能力需求-20261223.md`：
  - §1 背景与三例真机证据（session-603d7fe5 / 批 1 验收 A session-4c87c29d / session-d1e2d3ec）+ 官方口径与环境（Linux + BF16 NVIDIA 24GB 级 + 约 7.8GB 权重，`scripts/instrumental.py`）；
  - §2 现状接口事实表（v0.9.0 字段与不消费项、无 seed）；
  - §3 目标（保证级纯器乐 / 向后兼容 / seed 可复现）；
  - §4 方案：A（P0 推荐）`txt2audio` 加 `instrumental?: boolean`（默认 false，true 走官方 写谱→移 Vocal 音符→重渲染），含请求/响应示例与 `instrumental:true` + 歌词冲突约定；B（P1）两段式 `audio/yue2/plan` + `audio/yue2/render`（`score/abc`、`vocal_to_ins`、`seed`）；C 降级「只用 Ins 轨渲染」；
  - §5 七条验收（同 caption A/B 各 3 次 3/3 人工试听无人声；高风险词 caption 开 instrumental 仍无人声；`asr2txt` 辅助不成句；时长/非静音比例 ≥80%/非噪声；默认行为向后兼容；30s/60s 耗时分档记录；seed 复现）；
  - §6 客户端接入影响（`generate.ts` / `music_generation` 描述与回执 / `music-caption-lint.ts` 降级为提示 / skill C-7 升为开关保证 / 测试同批更新）；§7 非目标；§8 风险与替代（GPU 不满足走 B/C；短期无排期维持 CV-544/545）。
- **验证**：文档类改动，无代码路径；定向 `music-prompt-writing` / `music-caption-lint` / `status-shape` 全绿（同 CV-545）。
- **涉及文件**：`docs/plans/音乐纯器乐-后端能力需求-20261223.md`、`docs/{STATUS,cv-details,canvas-ux-backlog,changelog}.md`。
- **上游依赖 / 遗留**：待后端评估排期；交付后按文档 §6 做客户端接线并替换试听兜底话术。

#### CV-547 · 2026-12-23 脚本镜模板定位修正：固定场景镜（fixed scene）+ 题材匹配元数据

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：现有 5 个「脚本镜模板」实际是固定剧情的 24s 程序化动画（只做 `data-shot-seconds` 等比映射，标题/章节/角色/场景顺序写死，无 `data-bind`）；真机反例 `session-d1e2d3ec` 把深空/晶体场景套到钻石题材，前 3–4s 出现无关船与彩虹。继续按「可换题通用模板」宣传会让 Agent/用户误用；需要在目录、CLI、回执、文档和测试中统一改为「固定场景镜（fixed scene）」，并补结构化题材匹配字段。
- **实现**：
  1. `catalog.json` 5 个条目全部补 `fixedScene: true`、`topicMatch`、`notFor`、`sceneBeats`（sceneBeats 以时间分段标明画面剧情），`note` 改固定场景镜口径；`scripts/ev-port-shot.mjs` 的 `SELECTION_KEYS` 合并新字段并新增 `assertFixedSceneFields`（必填校验、非空字符串数组、sceneBeats 时间前缀），`--all` 重新生成 `manifest.json`。
  2. `src/web-native/template-catalog.ts` 类型扩展新字段；`src/host-tools-web-native.ts` 的 `template` 参数描述写题材匹配纪律，回执改「固定场景镜：…」并新增题材匹配检查（适用/不适用/场景分段 + 「题材不匹配不要硬套——改自写或不用」）。
  3. `list-web-templates.mjs --kind 3d|all` 输出固定场景镜（fixed scene）标题/候选/提醒、JSON 新字段、`topicMatch`/`notFor`/`sceneBeats` 行与题材不匹配警示；关键词检索覆盖新字段。
  4. `code-video-3d-templates/README.md` 重写为固定场景镜库定位与选型表；`web-native-authoring.md` §0.5/§2.5、`code-video-planning.md` §0.2、`step-cards.md` W1、`quick-reference.md`、`tool-contracts.md`、`toolchain-assemble.md`、`SKILL.md` 路线优先级统一口径（固定场景镜、非通用模板、题材不匹配改自写或不用、按 1 种镜型计入视觉种类）。
  5. 更新 `tests/code-video-3d-catalog.test.mjs`（schema + CLI 字段/提示）、`tests/code-video-3d-templates.test.mjs`（manifest↔catalog 新字段）、`tests/web-native-template-instantiation.test.mjs`（回执固定场景镜/题材匹配检查）及 fixture catalog。
- **验证**：`node --test tests/code-video-3d-catalog.test.mjs tests/code-video-3d-templates.test.mjs tests/ev-port-shot.test.mjs tests/web-native-template-instantiation.test.mjs` 19/19 通过；Skill/契约门禁（`skill-mode-terms-guard`、`skill-doc-anchors`、`skill-progressive-disclosure`、`skill-catalog`、`skill-tool-refs`、`skill-discipline`、`contract-sync`、`web-native-contract-sync`）96/96 通过；`corepack yarn typecheck && corepack yarn build && corepack yarn verify:loader && corepack yarn test:smoke` 全链通过，smoke **5581 项 / 通过 5580 / 失败 0（1 skipped）**。
- **涉及文件**：`skills/canvas-studio-creation/references/code-video-3d-templates/{catalog.json,manifest.json,README.md}`、`scripts/ev-port-shot.mjs`、`skills/canvas-studio-creation/tools/list-web-templates.mjs`、`src/web-native/template-catalog.ts`、`src/host-tools-web-native.ts`、`skills/canvas-studio-creation/{SKILL.md,references/{web-native-authoring.md,code-video-planning.md,step-cards.md,quick-reference.md,tool-contracts.md,toolchain-assemble.md}}`、`tests/code-video-3d-catalog.test.mjs`、`tests/code-video-3d-templates.test.mjs`、`tests/web-native-template-instantiation.test.mjs`、`tests/fixtures/web-native/template-catalog/catalog.json`。
- **上游依赖 / 遗留**：P1 同题材真机验收（5 个固定场景逐条走 CLI→`template` 写入→三帧→high 渲染→BGM→timeline→deliver）尚未完成，CV-538~543 仍待真机验收记录；P2 style kit spike 与 P3 路线拍板按方案后续推进，未启动批 2/3 固定场景。

#### CV-549 · 2026-12-23 图片节点编辑卡改版：三形态（编辑 / 四视图 / 交给 agent）+ 积分链路修复

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：原图片节点输入卡所有图片共用一个面板——上传图 / agent 下载图 / 抽末帧没有提示词却仍弹可改提示词的完整卡（改了也没用），四视图没有提示词却需要重新生成，模型选择用户无概念且图片实际只看参考图/提示词/画幅/清晰度；积分显示存在两处口径错误（四视图 `character_sheet` 未入报价路由白名单，按面积报成图生图价 26.42 而实扣固定价 30；报价指纹漏 `videoTool` 导致切换工具不重报）；亮色模式下输入卡沿用暗色字面量看不清。定稿原型 `docs/demos/2026-12-23-图片节点编辑卡-改版原型.html`，用户拍板口径：「图片就是参考图和提示词，还有尺寸和分辨率」「不用考虑老节点，主要是把功能理顺」。
- **实现**：
  1. **判据纯函数** `src/image-card-mode.ts`：`imageCardModeOf(node)`（非 image 或 `promptFieldsOf` 非空 → `edit`；`character_sheet` 且可重放 → `sheet`；其余 → `agent`）；`imageSourceTagOf`（`extract_last_frame`→frame、`download_image`→download、`origin:'manual'` 且无 `toolName`→upload、有 `toolName` 且有 `generationPrompt`→generated、其余→imported）；`sheetSourceNodeOf(node, nodes)`（`refSources` 按节点 id → `filename` 相等 → 血缘 `sourceIds` 第一个存活节点 → `null`）；`formatCardTime`、`nodeSizeTextOf`；编辑卡快照 `imageEditSnapshotOf(node, inherit?)`、`imageEditModifiedOf(origin, current)`（提示词 / 画幅（空串按 16:9 归一）/ 生效清晰度 / 参考图数量或顺序任一变化）、`restoreImageEditRaw(raw, origin, slot)`（一次写回提示词、画幅（空删键）、清晰度（空删键）、参考图、仅保留仍在参考内的 `refSources`）。
  2. **完整编辑卡**（`NodeInputCard.tsx` 图片形态 + 新 `ImageCardChrome.tsx`）：头部 `ImageEditHeader`（来源 chip + 操作名 `operationLabelTextOf` + 参考数/尺寸/时间 meta + 「已修改」徽标）；提示词区 `ImageEditPromptFoot`（已修改提示 + 恢复原设置按钮，走 `restoreImageEditRaw` 写回并同步草稿）；`ImageEditFinalRow`（展开最终提示词预览 `composeImagePrompt({ prompt, cameraPrefix, stylePrefix })` + 字数 + 「更多处理交给 agent」）；底栏只留画幅/清晰度 chip + `CreditChip`，删除模型选择、风格、摄像机三个 chip 与 `MODEL_OPTIONS`；image 形态 PromptEditor 传 `onCmdEnter: send`（Enter 换行、⌘/Ctrl+Enter 重新生成），video/audio 仍裸 Enter 发送；发送按钮宽版「重新生成 / 应用修改」；`PromptEditorHandle` 增 `setDraft(text)`。
  3. **四视图轻量卡** `ImageSheetCard.tsx`：头部来源 chip + 操作名 + 时间；来源行按 `sheetSourceNodeOf` 展示缩略图/标题/尺寸·时间，可点 `onOpenSource` 跳回来源节点，缺来源显式提示；固定价 `CreditChip`（`{ kind:'image', imageTool:'character_sheet', prompt:'' }`）；底栏「重新生成」走 `onRetry(node.id)`。
  4. **交给 agent 处理卡** `ImageAgentCard.tsx`：静态参考行（缩略图 + 尺寸·来源标签）、说明 textarea（⌘/Ctrl+Enter 发送）、6 个快捷意图 chip、发送按钮；`onSendToAgent(nodeId, text)` 经 `StudioFrame` → `index.ts` 新增注入 `insertAgentTask` → `reference-source.ts` 新增 `insertAssetChipWithText(ctx, sessionId, asset, text)`（先 `insertReference` 插参考 chip，再在 `captureInsertion()` 的新末尾 `insertText` 说明文字），成功后 toast + 关闭卡。
  5. **三形态接线** `CanvasSurface.tsx`：`cardNode` 不再过滤 `isManualImportAsset`；`agentModeNodeId` 支持编辑卡「更多处理交给 agent」临时切到 agent 卡；按 `imageCardModeOf` 分流渲染 `ImageSheetCard` / `ImageAgentCard` / `NodeInputCard`；`handleOpenCardSource` 选中并开来源节点卡。三卡共用 `use-card-placement.ts` 锚定逻辑。
  6. **积分链路修复**：`src/model-route.ts` `ImageRouteTool` 增 `character_sheet` 并路由 `character4v`（image.krea2 / image2character / reason `character-4v`）；`src/contracts/account.ts` 与 `src/credit-quote.ts` `parseQuoteParams` 白名单收 `character_sheet`，`imageQuote` 对 `image2character` 返回空 `input` 固定价；`src/client/use-credit-quote.ts` `fingerprintOf` 增 `videoTool`；`src/node-params.ts` `REFERENCE_SLOTS.character_sheet = { keys:['image'], required:true, max:1, ordered:false }`，`referenceNamesOf`/`allReferenceHandlesOf` 在 `params.step === 'four-view'` 时读 `params.image`，`withReferenceNames` 单值键取槽位声明的非数组键（写 `image` 并保留 `step`）。
  7. **样式与守卫**：`src/client/styles.ts` 新增卡类（`csCardHead` / `csSrcChip` / `csCardModPill` / `csCardPromptFoot` / `csCardFinalRow` / `csCardRefRow` / `csCardDesc` / `csAgentInput` / `csAgentChip` / `csInputSendWide` 等，走 `--cs-*` 令牌）与亮色覆盖块 `body:not([data-ds-dark-theme]) .csNodeInputCard …`；`studio-ui-dicts.ts` 增约 60 个 zh/en key；`tests/studio-locale.test.mjs` 纳入 3 个新组件；`tests/visual-tokens.test.mjs` 白名单 `data-ds-dark-theme`（由 `client/index.ts` 的 `applyThemeToDom` 写入）。
  8. **测试**：新增 `tests/image-card-mode.test.mjs`（8 条：三形态、五来源、来源反查优先级、时间/尺寸、快照、已修改、恢复原设置、槽位键）；`tests/credit-quote.test.mjs` 补 `character_sheet` 固定价与 `parseQuoteParams` 白名单 2 条；`tests/model-route.test.mjs` 补 `character_sheet` 路由 1 条；`tests/reference-slot.test.mjs` 补四视图槽读写 1 条；更新 `canvas-input-card-req029`、`canvas-prompt-edit`、`canvas-video-chips-req031`、`rigpicker-wiring` 守卫。
- **验证**：`tsc -p tsconfig.json` / `tsc -p tsconfig.client.json --emitDeclarationOnly` / `tsc -p tsconfig.remotion.json --noEmit` / `tsdown` / `scripts/verify-client-loader.mjs` / `scripts/run-smoke.mjs` 全通过，smoke **5593 项 / 通过 5592 / 失败 0 / 1 skipped**。
- **涉及文件**：`src/image-card-mode.ts`、`src/client/canvas/{ImageAgentCard,ImageSheetCard,ImageCardChrome}.tsx`、`src/client/canvas/use-card-placement.ts`、`src/client/canvas/{CanvasSurface,NodeInputCard,PromptEditor}.tsx`、`src/client/{StudioFrame,index,contracts,reference-source,studio-ui-dicts,styles,use-credit-quote}.ts`、`src/{model-route,credit-quote,node-params,contracts/account}.ts`、`tsconfig.client.json`、`tests/image-card-mode.test.mjs`、`tests/{credit-quote,model-route,reference-slot,canvas-input-card-req029,canvas-prompt-edit,canvas-video-chips-req031,rigpicker-wiring,studio-locale,visual-tokens}.test.mjs`。
- **上游依赖 / 遗留**：无上游改动（未改 `deepseek-harness/`）；待真机/桌面验收亮暗双主题与三种卡片交互；老节点不做批量迁移（用户拍板）。

#### CV-550 · 2026-12-23 音频节点编辑卡改版：五形态（配乐 / 配音 / 音色设计 / 裁剪 / 交给 agent）+ 裁剪通道

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：音频节点输入卡与图片同病且更复杂——提示词是专业英文 tags / 指令串，用户说的是中文，卡里直接暴露 `instruct_prompt` / `system_prompt`；配乐时长被字数估算覆盖、纯器乐排除词写在提示词里不可见；参考音色埋在正文下面；裁剪节点（`cut_audio`）无可改区间；上传音频只能看不能处理。定稿原型 `docs/demos/2026-12-23-音频节点编辑卡-改版原型.html`，拍板口径：① 配乐中文词条 + 可选英文 tags，预览 = 发送，纯器乐自动补排除词；② 配乐时长显式可改（1–300s），报价与提交同值；③ 参考音色置顶一等行，语速/音高收进「高级」不丢；④ `cut_audio` 轻量裁剪卡、上传音频交给 agent；⑤ 配音↔音色设计直接切，跨配乐弹确认清空；⑥ 旁白显示所属分镜可跳转不改绑；⑦ 白话术语（配音 / 音色设计 / 配乐（BGM）/ 旁白 / 参考音色）。
- **实现**：
  1. **阶段 A 数据链路**：`src/audio-params.ts` 增 `audioParamText`/`audioParamNumber`/`audioFnOfParams`/`audioPromptViewOf`（兼容新旧键形，`[Instrumental]` 归一为空串），阶段 C 追加 `MUSIC_TAG_DIMS`（风格/情绪/场景/乐器/节奏五维中英词表）、`INSTRUMENTAL_EXCLUDE_TAGS`（7 个排除词）、`musicDimOf`/`musicTagsOf`（词条按维序转英文 + 自由段原样 + 纯器乐补排除词不重复）/`musicPromptTextOf`；`src/audio-card-mode.ts` 增 `audioCardModeOf`（`voice`/`design`/`music`/`cut`/`agent` 五形态）、`audioSourceTagOf`（生成/上传/裁剪/导入）、`cutRangeOf`（`generationPrompt` 数值 → 标题「裁剪 a–b s」→ `0..duration` 三路兜底）、`formatAudioClock`。
  2. **卡态纯模块** `src/client/canvas/audio-card-state.ts`：`parseAudioState`（配乐自由段优先读 `voice_free`（空串也算），缺省回退 `caption_prompt`/`prompt`；`speed`/`pitchSemitones`/`shotNodeIds`/`duration` 透传）；`musicCaptionOf`（预览与发送同源 `musicPromptTextOf(musicTagsOf(...))`）；`buildAudioPrompt`（整体重建不 spread 旧键：配乐写 `caption_prompt` 英文成品 + `voice_free` 原文 + `duration`；非配乐写 `voice_free` + `instruct_prompt`；歌词双写 `lyrics` 与 `lyrics_prompt`，后者仅开关开且非空写；`speed`/`pitchSemitones`/`shotNodeIds` 透传）。
  3. **编辑卡** `AudioInputCard.tsx`（配乐/配音/音色设计，792/0.93）：头部 `AudioCardChrome` 来源 chip + 操作名 + 元信息 + 类型菜单（配音↔设计直接切，跨配乐弹 `csAudDialog` 确认层并整组清空仅留 `shotNodeIds`）；配乐五维中文词条 + 自由描述 + 纯器乐开关 + 歌词 + 最终提示词预览 + 显式时长（步进 ±5、预设 15/30/60/90、夹取 1–300，报价与提交同值）；配音参考音色置顶一等行（试听 / 清除 / 画布·资产库·本地上传三来源，`local:<assetFile>`）+ 正文净字/预计秒 + 四层词条面板（`VoiceLayerPop`）+ 自由段 + 实际发送回显 + 高级折叠语速 0.5–2.0 / 音高 ±12 + 所属分镜链接；音色设计声音描述 + 音色文案；发送判据唯一 `isReplayable`，先落字段再 `onRetry`；「更多处理交给 agent」临时切 agent 卡。
  4. **轻量裁剪卡** `AudioCutCard.tsx`：来源音频行（试听 / 查看源节点）+ 区间可改（起点/终点步进，`end > start` 校验）+ 波形与选区装饰 + 「重新裁剪」走本地 ffmpeg 不花积分，成功后落新卡（`toolName: 'cut_audio'`、`sourceIds` 指向源节点、`generationPrompt` 存 `{start,end}`），源节点保留。
  5. **交给 agent 卡** `AudioAgentCard.tsx`（560/0.92）：固定参考行 + 说明输入 + 4 个快捷意图（裁剪 / 转写 / 分析节拍 / 存成音色，只填输入框不自动发送）+ ⌘/Ctrl+Enter 发送到会话输入框。
  6. **接线**：`CanvasSurface.tsx` 按 `audioCardModeOf` 五形态分流（`AudioCutCard` / `AudioAgentCard` / `AudioInputCard`），`NodeInputCard` 移除 audio 形态（2381→1703 行，`InputCardForm = 'image' | 'video'`）；host `src/routes.ts` 新增 `POST /canvas-studio/cut-audio`（`cutAudioSegment` 本地裁剪，不花积分）；`src/client/api.ts` 新增 `StudioAudioCutPayload` + `cutStudioAudio`；`project-store.ts` 新增 `addAudioCutNode`；`StudioFrame.tsx` 新增 `handleCutAudio` 并透传 `onCutAudio`。
  7. **样式与字典**：`styles.ts` 新增 `.csAudCard` 与 `.csAud*` 族（走 `--cs-*` 令牌）与亮色覆盖 `body:not([data-ds-dark-theme])`；`studio-ui-dicts.ts` 增约 120 个 `vinAud*` zh/en key（白话术语，无 instruct / system_prompt / 音色锚）；`tests/studio-locale.test.mjs` 纳入 4 个新组件。
  8. **测试**：新增 `tests/audio-card-cv550.test.mjs`（6 条：配乐 tags 维序/自由段/排除词去重、卡态同源与时长优先、五形态/来源/裁剪区间/时钟、裁剪通道全链接线、agent 卡四意图只填不发、白话术语）；更新 `canvas-input-card-req029`、`voice-dims-req032`、`canvas-video-tray-req031`、`canvas-chrome-align-req029` 守卫为新实现断言。
- **验证**：`tsc -p tsconfig.json` / `tsc -p tsconfig.client.json --emitDeclarationOnly` / `tsc -p tsconfig.remotion.json --noEmit` / `tsdown` / `scripts/verify-client-loader.mjs` / `scripts/run-smoke.mjs` 全通过，smoke **5602 项 / 通过 5601 / 失败 0 / 1 skipped**。
- **涉及文件**：`src/audio-params.ts`、`src/audio-card-mode.ts`、`src/routes.ts`、`src/client/canvas/{AudioInputCard,AudioCutCard,AudioAgentCard,AudioCardChrome}.tsx`、`src/client/canvas/audio-card-state.ts`、`src/client/canvas/{CanvasSurface,NodeInputCard}.tsx`、`src/client/{api,project-store,StudioFrame,studio-ui-dicts,styles}.ts`、`tests/audio-card-cv550.test.mjs`、`tests/{audio-params,canvas-input-card-req029,voice-dims-req032,canvas-video-tray-req031,canvas-chrome-align-req029,studio-locale}.test.mjs`。
- **上游依赖 / 遗留**：无上游改动（未改 `deepseek-harness/`）；待真机/桌面验收亮暗双主题与五形态交互；老节点不做批量迁移。

#### CV-551 · 2026-12-23 `image_crop` 源解析认画布节点 id / `@ref` + 入参拒收降级

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：图片修改功能验收时用户反馈（2026-11-18 真机会话 `session-61cd4c72`）：上传「多机位九宫格.png」后说「把这张图里的角色提取出来，分成 9 张图放在画布中」，agent 先是报错（红 ✗「裁切素材 失败」×2）、后来又能顺利执行完 9 格。真机取证：step 1 模型传 `image_crop(source="403541e3-…")`（**画布节点 id**）被 `resolveCropSource` 拒收（只认绝对路径 / 资产 URL）；step 2 自拼 `/…/assets/403541e3-….png`（把节点 id 当文件名）→ `probeMediaInfo` 吞错返回无宽高 → 报「读不到源图尺寸（ffmpeg 探测失败）：…；确认它是图片文件且未损坏」（**误导**：其实是文件不存在）；step 3 `list_references` 拿到真资产文件名 `84560171-….png`；step 4 起 9 格全部成功。同仓库 `cut_audio` / `subtitle_burn` 都认节点 id / `@ref` / 裸文件名，唯独 `image_crop` 不认 —— 设计不一致；且这两次报错都是 agent 自己就能修好的入参问题，画成红错用户也不知道怎么操作。
- **实现**：
  1. **五形态源解析** `resolveCropInput(value, registry, projectId)`（`src/image-crop.ts`）：画布节点 id / `@ref[显示名]`（`findNodeByRef`，id 精确优先，返回源节点供输出回显）、项目 assets 图片文件名（`isAssetFileName && classifyFile === 'image'` 优先，不产生源节点）、画布资产 URL、项目内绝对路径（后两者沿用 `resolveCropSource` 白名单）；找不到节点时用 `suggestRefCandidates` 给相近节点提示；非本地资产 / 非图片节点分别拒收。
  2. **探测分诊**：`runImageCrop` 在探针无宽高时先 `access(srcPath)` —— 文件不存在 → 「源图文件不存在：…；直接传节点 id 或 `@ref[标题]`，不要自己拼 assets 路径」；存在但非图片/损坏 → 「读不到源图尺寸（不是图片文件或已损坏）」。
  3. **错误码降级**：`image_crop` 入参类拒收（`intOrThrow` / `gridToRect` / `rectWithin` / `resolveCropSource` / `resolveCropInput` / 探测失败 / grid-rect 二选一）由 `CS-USER-ERR` 改 `CS-AGENT-FIX`（agent-only，`recoverableBy: 'ai'`）⇒ 对话流 `ToolCallRow` 渲染中性灰行「已自动调整，继续执行」（可展开看原文），不画红、画布不留红占位；ffmpeg 真失败 / 产物为空仍 `CS-USER-ERR`。
  4. **工具描述**：`image_crop` 的 `source` 参数与描述补「画布图片节点 id / `@ref[标题]` 首选；不要自己拼 assets 路径」；输出增「源节点：标题（id=…）」行（传节点时）。
  5. **文档**：`docs/canvas-studio-tools.md` C10 `source` 行与实现段同步。
- **验证**：`npm run typecheck` / `npm run build` / `npm run verify:loader` / `npm run test:smoke` 全通过，smoke **5606 项 / 通过 5605 / 失败 0 / 1 skipped**（`tests/image-crop.test.mjs` 11 条，含新增 4 条：五形态解析、三类拒收、错误码、探测分诊）。
- **涉及文件**：`src/image-crop.ts`、`src/host-tools-artifact.ts`、`tests/image-crop.test.mjs`、`docs/canvas-studio-tools.md`。
- **上游依赖 / 遗留**：无上游改动；`image_matting` 的 `filePath` 仍只认绝对路径（本轮未动，按需后续同口径）；问题 1（「发送给 agent」只填输入框不自动发送）按用户要求只讨论未改码。

#### CV-552 · 2026-12-23 「发送给 agent」只填不发（用户拍板方案 A）+ 反馈增强

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：图片卡验收反馈「点击发送 agent 后，agent 收到了，但只是显示到了聊天窗口中，并没有立即发出去执行」。用户拍板先讨论、选 **方案 A**：保留「只填不发」（不替用户按回车，安全、可编辑、不误触积分），把反馈做足 —— 让用户一眼知道「已填入输入框，还差按 Enter 才发出」。
- **实现**：
  1. **发送按钮脉冲** `pulseComposerSend()`（`src/client/index.ts`）：`insertAgentTask` 填入 chip + 文本并 `focusComposer()` 后，从当前焦点往上 8 层内找带「发送 / Send」aria-label 的可用按钮，打 `csComposerSendPulse` 类（强制重排以重启连续两次发送的动画，1.8s 后自动摘掉）；找不到 / DOM 结构变化时静默跳过，仍由 toast 兜底。**不调用 submit**（守卫锁死）。
  2. **样式**：`.csComposerSendPulse` 复用 `csAdvancePulse` 扩散环（0.8s × 2），并在 `prefers-reduced-motion: reduce` 下 `animation: none`。
  3. **文案（中英双语）**：`vinAgentSentToast` / `vinAudAgentSentToast` 改为「已填入对话输入框（尚未发送）：… 按 Enter 发送给 agent」；`vinAgentTip` 改「… 填入对话输入框（不自动发送）」；`vinAgentFoot` 补「不会自动发送 · 只填入对话输入框」；`vinAudAgentFoot` 保持「不会自动提交 · 只填入对话输入框」。
  4. **测试**：新增 `tests/agent-send-cv552.test.mjs`（4 条：insertAgentTask 聚焦 + 脉冲且不 submit、样式 + reduced-motion、中英 toast / 底栏 / 提示文案、两张卡 toast + 关卡且不自行提交）。
- **验证**：`npm run typecheck` / `npm run build` / `npm run verify:loader` / `npm run test:smoke` 全通过，smoke **5610 项 / 通过 5609 / 失败 0 / 1 skipped**。
- **涉及文件**：`src/client/index.ts`、`src/client/styles.ts`、`src/client/studio-ui-dicts.ts`、`tests/agent-send-cv552.test.mjs`。
- **上游依赖 / 遗留**：无上游改动；脉冲依赖上游输入框发送按钮的 aria-label（「发送 / Send」），若上游改文案会退化为仅 toast 提示（不影响功能）。

#### CV-553 · 2026-12-23 「增加参考图」弹出列表定位 + 悬停大图预览

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：用户验收图片编辑卡截图反馈两点：① 点「+ 3/4」弹出的「从画布导入」列表位置不对 —— 掉在整张输入卡下方，应在图片加号附近；② 列表里的缩略图（20px）太小看不清，希望鼠标悬停时显示稍大的缩略图。根因：`.csRefMenuPop` 直接挂在 `.csInputCardRefs` 下，而该容器没有 `position: relative`，绝对定位包含块成了整张卡 `.csNodeInputCard`，于是 `top: calc(100% + 11px)` 跑到整卡下方、`left: 0` 贴整卡左边。
- **实现**：
  1. **定位**：`NodeInputCard.tsx` 图片参考托盘新增 `.csRefAddWrap`（`position: relative; display: inline-flex`）把 + 瓦片与 `.csRefMenuPop` 包在同一包含块，弹层贴瓦片正下方展开（`top: calc(100% + 9px); left: 0`），尖角 `::after` 移到 `left: 33px` 对准 76px 瓦片中心。
  2. **悬停预览**：候选行新增 `.csRefMenuItemPreview`（`aria-hidden`，同一 `candidate.url`），CSS 默认 `display: none`，`.csRefMenuItem:hover` / `:focus-visible` 时在菜单右侧浮出 176px 大图（`object-fit: contain`、`pointer-events: none` 不拦点击）；列表小缩略图 20px → 24px；亮色主题补预览浮层覆盖（背景 / 边框 / 阴影 / 图底）。
  3. **测试**：新增 `tests/ref-add-menu-cv553.test.mjs`（3 条：wrap 结构与闭合、候选行预览元素、样式锚定 + hover 规则 + 亮色覆盖）。
- **验证**：`npm run typecheck` / `npm run build` / `npm run verify:loader` / `npm run test:smoke` 全通过，smoke **5613 项 / 通过 5612 / 失败 0 / 1 skipped**。
- **涉及文件**：`src/client/canvas/NodeInputCard.tsx`、`src/client/styles.ts`、`tests/ref-add-menu-cv553.test.mjs`。
- **上游依赖 / 遗留**：无上游改动；音频卡的参考菜单（`.csAudRefMenuWrap`）本就锚定在自身瓦片上，未动；视频托盘菜单仍锚定在 `.csTrayGroup`（不是整卡），未动。

#### CV-554 · 2026-12-23 参考行不再探出卡片右缘 + 卡片族盒模型补齐

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：用户验收「交给 agent 处理」卡截图反馈：参考行（「将以这张图作为参考图 1 交给 agent」那一行）右缘从卡片里突出来。根因：`.csCardRefRow` 写了 `width: 100%` + `padding: 9px 10px` + `border: 1px` 但缺 `box-sizing: border-box`，按 content-box 计算整行宽 = 父内容宽 + 20 + 2，右缘多出 22px。
- **实现**：
  1. `.csCardRefRow` 补 `box-sizing: border-box`（四视图轻量卡 / 交给 agent 卡共用同一行样式，一并修复）。
  2. 同类风险面排查：卡片族里 `width/min-width: 100%` 且带 `padding` / `border` 的控件全部补 `box-sizing: border-box` —— `.csAudioFnPop`（min-width:100% + padding + border）、`.csAudioFnItem`（width:100% + 左右 padding 13px）、`.csAudRefMenuItem`（width:100% + 左右 padding 8px）、`.csAudTypeMenu button`（width:100% + 左右 padding 8px）；此前它们的 hover 底色 / 弹层右缘也会从父容器探出。
  3. **测试**：新增 `tests/card-ref-row-fit-cv554.test.mjs`（2 条：`.csCardRefRow` 规则必须 border-box；卡片族 `.csCard* / .csAgent* / .csAud*` 里 `width:100%` 带 padding/border 的规则全部必须 border-box）。
- **验证**：`npm run typecheck` / `npm run build` / `npm run verify:loader` / `npm run test:smoke` 全通过，smoke **5615 项 / 通过 5614 / 失败 0 / 1 skipped**。
- **涉及文件**：`src/client/styles.ts`、`tests/card-ref-row-fit-cv554.test.mjs`。
- **上游依赖 / 遗留**：无上游改动；仅样式盒模型，不改任何组件结构。

#### CV-555 · 2026-12-23 音频卡试听修正 + 裁剪片段试听 + 真波形

- **状态**：已修复·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：用户验收音频节点编辑卡截图反馈三点：① 「交给 agent」卡点「试听」后停不下来，按「停止」无效 —— `AudioAgentCard.togglePlay` 每次 `new Audio(node.url)` 却不保存引用，停止分支只 `setPlaying(false)`，声音继续播；且该卡上方的音频节点本身可直接播放，试听按钮多余。② 裁剪卡的「来源音频」行也放了原声试听，用户需要的是试听下方选中的裁剪片段，不是整段原声。③ 裁剪卡波形是固定装饰条（伪随机 `WAVE_BARS`），无法用来定位裁剪点。
- **实现**：
  1. `AudioAgentCard.tsx`：删除 `playing` 状态、`togglePlay` 与参考行试听按钮，参考行保持只读静态展示。
  2. `AudioCutCard.tsx`：来源行移除原声试听（保留「查看源节点」）；裁剪区间行末新增「▶ 试听片段 / ■ 停止」按钮（`.csAudCutPlay`）：`new Audio(source.url)` 从 `start` 起播（`currentTime = begin`），`timeupdate` 到 `end - 0.02` 自动暂停并复位；再点即 `pause()` + 清引用 + 复位按钮；改起点/终点/来源 URL 或卡片卸载时 `useEffect` 立即停声；`play()` 失败 toast `vinPlayFailed`。
  3. 波形改走统一出口 `useWaveBars(source?.url, 46)`（Host ffmpeg 真包络，失败退回确定性降级）；按柱条中点是否落在 `[start, end]` 给柱条加 `.on` 高亮（亮色主题补 `#d98a1f` 覆盖）。
  4. 字典新增 `vinAudCutPreviewPlay` / `vinAudCutPreviewStop`（zh/en 成对）。
  5. **测试**：新增 `tests/audio-card-preview-cv555.test.mjs`（4 条：agent 卡无试听；裁剪卡来源行无试听 + 区间试听/停止/自动停/卸载停/改区间停；真波形 + 选区高亮；字典双语成对）。
- **验证**：`npm run typecheck` / `npm run build` / `npm run verify:loader` / `npm run test:smoke` 全通过，smoke **5639 项 / 通过 5638 / 失败 0 / 1 skipped**。
- **涉及文件**：`src/client/canvas/AudioAgentCard.tsx`、`src/client/canvas/AudioCutCard.tsx`、`src/client/studio-ui-dicts.ts`、`src/client/styles.ts`、`tests/audio-card-preview-cv555.test.mjs`。
- **上游依赖 / 遗留**：无上游改动；真波形复用既有 `/canvas-studio/waveform` 路由与 `use-waveform.ts`（与节点卡 / 播放器同源），无新路由。

#### CV-556 · 2026-12-23 裁剪卡波形起止点拖动 + 数字联动

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：用户验收裁剪卡截图反馈：波形上选区的起止点只能看、不能拖；希望拖动起止点时下方「起点/终点」数字实时跟着变，同时保留输入框与加减号做精准定位。旧实现只有输入框 / 加减号能改区间，波形与选区纯展示；且输入框 `type=number` 受控会吞掉小数中间态（输入「12.」被重置），输入框也未限制起点不能追上终点。
- **实现**：
  1. `src/audio-card-mode.ts`：新增 `AUDIO_CUT_MIN_GAP = 0.1`、`clampAudioCutStart(value, end)`、`clampAudioCutEnd(value, start, duration)`、`audioCutTimeAtX(clientX, rectLeft, rectWidth, duration)` —— 统一 0.1s 吸附与最小间隔，宽度为 0 / 源长无效时安全返回 0。
  2. `AudioCutCard.tsx`：波形条挂 `barRef`，选区左右边界各加一个 `.csAudCutHandle` 手柄（`left: leftPct% / rightPct%`）；`pointerdown` 捕获指针并 `setPointerCapture`，`pointermove` 按波形条 `getBoundingClientRect()` 实际宽度换算时间并写 start / end，`pointerup` / `pointercancel` / `lostpointercapture` 结束拖动；仅响应主键 / 触摸。
  3. 联动：拖动时清空输入框草稿 `startDraft` / `endDraft`，输入框 `value={draft ?? formatSeconds(state)}` 随 state 实时变化；输入框改 `type="text" inputMode="decimal"` 保留「12.」中间态；输入值与加减号统一走 `clampAudioCutStart` / `clampAudioCutEnd`，起点最大 `end - 0.1`、终点最小 `start + 0.1`。
  4. `styles.ts`：`.csAudCutHandle` 20px 热区、`ew-resize`、`touch-action: none`，`::before` 竖条手柄悬停 / `.dragging` 时加长高亮；亮色主题补 `#d98a1f` 覆盖。
  5. `studio-ui-dicts.ts`：新增 `vinAudCutHandleStart` / `vinAudCutHandleEnd`（zh/en 成对）。
  6. **测试**：新增 `tests/audio-cut-drag-cv556.test.mjs`（4 条：纯函数夹紧与换算；手柄 pointer capture / move / up / cancel；拖动清草稿与输入框 / 加减号同源；样式与字典双语成对）。
- **验证**：`npm run typecheck` / `npm run build` / `npm run verify:loader` / `npm run test:smoke` 全通过，smoke **5643 项 / 通过 5642 / 失败 0 / 1 skipped**。
- **涉及文件**：`src/audio-card-mode.ts`、`src/client/canvas/AudioCutCard.tsx`、`src/client/studio-ui-dicts.ts`、`src/client/styles.ts`、`tests/audio-cut-drag-cv556.test.mjs`。
- **上游依赖 / 遗留**：无上游改动；纯前端交互与纯函数，无新路由 / 无新依赖。

#### CV-557 · 2026-12-23 裁剪卡试听播放进度

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：用户验收 CV-556 拖动后反馈「手感很好，能再帮忙加一个试听时候的播放进度吗？在波形上显示」。试听只有按钮文案在变，波形上看不到当前播到选区哪个位置。
- **实现**：
  1. `AudioCutCard.tsx`：新增 `previewAt`（秒，非播放为 `null`）与 `previewRafRef`；起播即 `setPreviewAt(start)`，`beginPlay` 启动 `requestAnimationFrame` 循环逐帧读 `el.currentTime`，夹在 `[begin, finish]` 写回；到 `finish - 0.02` 调 `finishIfCurrent()`（与 `timeupdate` 双保险）；`stopPreview` / `finishIfCurrent` 取消 rAF 并清空进度；卸载 effect 同步取消 rAF。
  2. 波形条内、波形之后、手柄之前渲染 `.csAudCutProgress`（`left: previewPct%`，`aria-hidden`，不拦指针）；`previewPct` 由 `previewAt / sourceDuration` 换算并夹在 0–100。
  3. `styles.ts`：`.csAudCutProgress` 2px 竖线 + `::after` 8px 圆点，`pointer-events: none`、z-index 1（手柄 z-index 2 之下）；亮色主题覆盖为 `#14141f`。
  4. **测试**：新增 `tests/audio-cut-preview-progress-cv557.test.mjs`（4 条：rAF 逐帧更新与终点自动停；停止/结束/改区间/卸载清理；播放头定位与层序；样式与亮色覆盖）。
- **验证**：`npm run typecheck` / `npm run build` / `npm run verify:loader` / `npm run test:smoke` 全通过，smoke **5653 项 / 通过 5652 / 失败 0 / 1 skipped**。
- **涉及文件**：`src/client/canvas/AudioCutCard.tsx`、`src/client/styles.ts`、`tests/audio-cut-preview-progress-cv557.test.mjs`。
- **上游依赖 / 遗留**：无上游改动；纯前端状态与样式，无新路由 / 无新依赖。

#### CV-558 · 2026-12-23 网站推广片内置技能（site-promo-video）

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/问题**：用户要把「给一个网址做推广视频」的能力从本机用户级 skill 升级为 video_buddy 产品内置技能：面向所有网站、所有用户，在同类任务里更快出片，而不是只服务某一个站点。约束：内置技能走 canvas-studio 技能体系（`skills/<name>/` + `platform.yaml` + `SKILL.md` + `references/`，门禁见 tests/skill-*.test.mjs），且创作会话没有 puppeteer / 本机浏览器截图能力，不能照搬外部脚本流水线。
- **实现**：
  1. 新增 `skills/site-promo-video/`（知识型，`role: knowledge`、`slot: general`、`category: marketing`、`hidden: true` + `stage: preview`，无 demo GIF 按 2026-12-18 口径先隐藏展示）。`SKILL.md` 是入口级：何时用/何时不用、五步路线（`web_fetch` 抓站点事实 → `download_image` + `inspect_image` 取素材与品牌色 → `write_storyboard` → 逐镜 HTML → 声音与交付）、站点信息提取表、16:9 六镜与 9:16 五镜骨架、web-native 逐镜 HTML 要点（`data-bind` + `dataJson` 同批、非 3D 零 `<script>`、站点视频 `<video muted>` + `data-wn-start/end/delay` 真实播放）、声音与交付、10 条硬性规则、工程纪律与分册索引；正文含让位声明（流程/审批门禁/工具契约归 `canvas-studio-creation`），与 `role: knowledge` 同口径。
  2. 5 篇分册：`references/workflow-and-storyboard.md`（两阶段对照、站点事实表、品牌色 → tokens 映射、`write_storyboard` 九节字段映射、16:9/9:16 版式表、自检）、`references/site-assets.md`（图片三来源、`web_attach_shot_asset` 入镜、`videoMode` copy/poster/frames 与片段参数、面板叠层、无截图工具时的降级决策表、素材清点）、`references/motion-recipes.md`（一镜骨架 + R1–R9 可抄 CSS 配方 + WN 规则速查 + 版式避坑）、`references/sound-and-delivery.md`（旁白一镜一段 `shotRef` 写法、配乐提示词、`web_render_timeline` 参数、返工环、交付清单）、`references/troubleshooting.md`（站点抓取 / 素材 / 预检 / 画面 / 故事板 / 声音成片 6 类症状→修法）。
  3. `src/skill-catalog.ts`：`BUNDLED_CATALOG` 增 `site-promo-video` 条目（与 platform.yaml 逐字段相等），`SKILL_TITLE_EN` / `SKILL_SUMMARY_EN` 补英文映射。
  4. 路由发现：`brand-format-director` 与 `product-format-director` 的链路路由表各加一行「官网 / 落地页推广 → 叠加 `site-promo-video`（走总纲 web-native 标准链路）」，与意图卡 `genre` 校验不冲突。
  5. `tests/skill-tool-refs.test.mjs`：EXEMPT 组 8（runtime-native-tools）补 `web_search` / `web_fetch`（harness web 工具包注册的运行时工具，非本仓注册，技能正文需要点名它们）。
- **验证**：逐步骤 build（`tsdown` + `tsc -p tsconfig.json` + `tsc -p tsconfig.client.json --emitDeclarationOnly`）+ `verify-client-loader.mjs` + `run-smoke.mjs` 全绿：smoke **5653 项 / 通过 5652 / 失败 0 / 1 skipped**；技能/文档门禁专项 104 项全绿（platform-meta / catalog / handoff / role-consistency / progressive-disclosure / doc-anchors / mode-terms-guard / minimax-skill / tool-refs / slots / genre-guardrail / skill-gate / status-shape）。
- **涉及文件**：`skills/site-promo-video/`（`platform.yaml`、`SKILL.md`、`references/*.md` ×5）、`src/skill-catalog.ts`、`skills/brand-format-director/SKILL.md`、`skills/product-format-director/SKILL.md`、`tests/skill-tool-refs.test.mjs`。
- **上游依赖 / 遗留**：无上游改动、无新依赖。未做网页截图工具（`web_fetch` 只返回 markdown），截图类素材走官网可下载图或用户上传；待桌面验收（真实会话里以官网链接跑一遍全链路）后转「已完成」。

#### CV-559 · 2026-12-24 历程视图八节分类与折叠控制

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求/方案**：按 [2026-12-24-历程视图八节分类-需求与实现方案.md](./plans/2026-12-24-历程视图八节分类-需求与实现方案.md)（视觉参考 `docs/mockups/canvas-waterfall-redesign-2026-12-24.html`）把历程视图外层从五节扩为八节：创意 → 素材 → 定妆 → 分镜 → 待归属 → 声音 → 成片 → 其他；**既有分镜托盘/2·3 列/段产物格/版本折叠/`deriveShotSemantics` 保持不变**，仅未进分镜的节点走新分类。
- **实现**：
  1. `src/canvas-waterfall.ts`：`WaterfallStage` / `STAGE_ORDER` 扩八节；新分类只读稳定源字段（`kind`/`toolName`/`origin`/`operationType`/`generationPrompt` 含 `shotNodeIds`/`videoRoute`/`sourceIds`，历史成片另用 `· 成片` 标题兜底），不读当前桶；修正手动上传视频（`upload_video` / `download_video` / `toolName` 缺省 + `origin:'manual'`）归素材。
  2. 分类口径：创意只收纯文字策划（`showText` 控制显隐）；素材收外部输入媒体（含 `attach_canvas_asset` 音频）；定妆收未绑镜的 look / character_sheet / scene-concept（绑镜关键帧仍归分镜）；待归属按 `videoRoute.scope='shot'` 缺 `shotNo`、`generationPrompt.shotNodeIds` 非空但无锚点、`extract_last_frame` 的源不在 `shotNo` 判定；声音收未绑镜生成音频（含缺 `shotNodeIds`/`sourceIds` 的 TTS）；成片只收 `compose` / `subtitle_burn` / film 路由及无路由无血缘「· 成片」历史兜底（不抢 `deriveShotSemantics` 已绑镜的 `S1-Sh1 成片`）；其他收便签/提示卡/未知兜底。
  3. 折叠与尺寸：`collapsedStages` 只作用于非分镜节；空节塌缩；创意/其他默认折叠，折叠节仍输出节头与统计但不产节点盒；定妆可整节收起，格高固定 `round(cellW * 2/3)` + 媒体 `object-fit: contain`；成片复用 `foldSuperseded` + `stacks` 版本栈。
  4. UI/词典：`CanvasSurface.tsx` 节头可点击/键盘展开收起，`aria-expanded`，状态条在全部折叠时仍显示，折叠节跳转直接 fit 节头；`WaterfallStatusBar.tsx` 与 `studio-ui-dicts.ts` 补 8 节中英标签（声音 / Sound）。
- **验证**：`corepack yarn typecheck` + `corepack yarn build` + `corepack yarn verify:loader` + `corepack yarn test:smoke` 全绿：smoke **5731 项 / 通过 5730 / 失败 0 / 1 skipped**；`tests/canvas-waterfall.test.mjs` 28 条全绿（新增八节、素材、定妆、待归属、声音、成片历史兜底、折叠、分镜不变量；import 白名单补 `./node-params.js`）。线上 17 项目 / 470 非 group 节点回放：创意 53 / 素材 44 / 定妆 5 / 分镜 291 / 待归属 0 / 声音 18 / 成片 34 / 其他 24（另 1 张既有 `isShotCoverNode` 封面不参与展示）。
- **涉及文件**：`src/canvas-waterfall.ts`、`src/client/canvas/CanvasSurface.tsx`、`src/client/canvas/WaterfallStatusBar.tsx`、`src/client/studio-ui-dicts.ts`、`tests/canvas-waterfall.test.mjs`、`docs/plans/2026-12-24-历程视图八节分类-需求与实现方案.md`。
- **上游依赖 / 遗留**：无上游改动、无新依赖；待桌面验收后转「已完成」。

#### CV-560 · 2026-12-24 音乐纯器乐接入后端 `instrumental` 开关

- **状态**：已实现·待验收（权威见 [STATUS.md](./STATUS.md) §4.1 索引表）
- **优先级**：P1
- **需求**：后台修复 BGM 人声问题并新增业务 API `txt2audio.input.instrumental`（boolean，默认 false；`true` = 纯器乐，不提交歌词内容，后端走乐谱层「写谱 → 把 Vocal 轨音符移入 Ins 轨 → 重新渲染」保证无 Vocal）。客户端全链接入，纯器乐**统一传 `lyrics: ""`**。
- **实测（先探后改）**：`scripts/probe-txt2audio-instrumental.mjs` → `docs/api-probe/txt2audio-instrumental-20261224/`：报价 9 组（`instrumental:true` 200、`"true"` 字符串 400、未知字段 `instrumental_x` 400、`true` 时 `lyrics` 空串/`[Instrumental]`/省略/真实歌词均 200）；真实创建 `instrumental:true + lyrics:""` → 202 → succeeded/ready，下载 mp3 161,725 字节，ffprobe 5.04s（请求 5s）。
- **实现**：
  1. `src/contracts/generation.ts`：`txt2audio` 白名单加 `instrumental`；`validateGenerationInput` 校验必须 boolean。
  2. `src/generate.ts`：`generateMusic` 纯器乐发 `{ instrumental: true, lyrics: "" }`（节点 `lyrics` 仍落 `[Instrumental]` 占位供画布显示）；有歌词自动 `instrumental: false`；`MusicParams/MusicResult` 增 `instrumental`；`replayDetachedAsset` 按显式 `instrumental` 或歌词推导。
  3. 报价与卡态：`credit-quote.ts` / `contracts/account.ts` / `audio-card-state.ts` / `AudioInputCard.tsx` 与生成链同口径（报价与创建同源校验）。
  4. 工具与回执：`musicResultSchema` 增 `instrumental`；`music_generation` 描述与 `renderMusicResult` 纯器乐回执改「后端保证无 Vocal」；`music-caption-lint.ts` 降级为 `ℹ️` 提示词质量加分项（不再告警/重试/试听验收）；`studio-ui-dicts.ts` 纯器乐提示同步。
  5. 文档/skill：`music-prompt-writing` SKILL + `caption-lyrics-rules.md` + `tag-dictionary.md`、`toolchain-voice.md`、`audio-first.md`、`docs/canvas-studio-tools.md` A10、`docs/api.md` §2、需求文档补注、探针 INDEX 全部同步；旧 CV-544/545 口径退役。
  6. 吸收上游音乐要点：新增分册 `skills/music-prompt-writing/references/bgm-direction-and-cut.md`（从 `minimalist-product-ad-generator/references/video-and-audio.md` 第 3–5 节泛化：原生音频 vs 独立 BGM 选路、BGM 方向配方含苹果风科技感原文示例、音乐分析与 8–12s 选段、替换音轨合成规则（原音轨静音/响度克制/0.1–0.3s 尾音淡出）、失败处理），主文新增 §六并指名分册；`platform.yaml` / `skill-catalog.ts` 摘要同步补「BGM 方向与选段卡点」。
- **验证**：`corepack yarn typecheck` 通过；`corepack yarn build` 通过；定向 10 套（含 `music-prompt-writing` 新增 BGM 分册断言）全绿；全链 `corepack yarn workspace canvas-studio check` 通过：smoke **5757 项 / 通过 5756 / 失败 0 / 1 skipped**，run-smoke 门禁失败 0 条。
- **涉及文件**：`scripts/probe-txt2audio-instrumental.mjs`、`docs/api-probe/txt2audio-instrumental-20261224/*`、`src/contracts/{generation,account,canvas}.ts`、`src/{generate,host-tools,credit-quote,music-caption-lint,audio-params}.ts`、`src/client/canvas/{audio-card-state.ts,AudioInputCard.tsx}`、`src/client/studio-ui-dicts.ts`、`skills/music-prompt-writing/**`、`skills/canvas-studio-creation/references/{toolchain-voice,audio-first}.md`、`docs/{canvas-studio-tools,api,STATUS,changelog,canvas-ux-backlog}.md`、`docs/plans/音乐纯器乐-后端能力需求-20261223.md`、`tests/{music-generation,music-prompt-writing,music-caption-lint,credit-quote,audio-card-cv550,generation-contract}.test.mjs`
- **遗留**：后端开关已实测可用；待真机生成一条纯器乐 BGM 验收（人工试听无 Vocal）后转「已完成」。
