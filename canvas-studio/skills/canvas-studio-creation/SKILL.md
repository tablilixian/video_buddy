---
name: canvas-studio-creation
description: Canvas Studio 画布视频创作总纲（最高优先级，第一步必加载）：凡涉及生成图片/视频、分镜规划、AI 短片或漫剧创作，第一个动作必须是 skill(name=canvas-studio-creation)，严格先于一切提问与工具调用。本规范只做三件事——路由（下一步读哪本分册、哪个能力槽位）、审批语义（何时必须停手等用户）、安全协议（不得绕过的 5 条底线）。细则一律在 references/ 分册，新增知识型 skill 只需改能力槽位绑定表一处。
---

# Canvas Studio 创作规范

在 DSH 画布工作台（canvas-studio）中创作 AI 短视频 / 漫剧时遵循本规范。产物实时落画布，用户可随时打断、重试单个节点。

> **加载时机铁律**：本规范必须在任务第一步被加载。若你已在提问或调用工具之后才读到本段，立即停止，向用户说明「已加载创作规范，按规范重走需求澄清」，从「需求澄清」第 ① 步重开始。

> **分册一览**（均在 `references/` 下）：**步骤导航（做某一步前先查对应行）`step-cards.md`** · **工具契约卡（字段级：参数→返回→下一步）`tool-contracts.md`** · **契约速查（开工第一读）`quick-reference.md`** · 澄清（含入口分流）`clarification.md` · **一次性意图卡与轮次预算** `intent-card.md` · 工具链公共底座与导览 `toolchain.md`（**按阶段分册**：`toolchain-storyboard.md` / `toolchain-shots.md` / `toolchain-voice.md` / `toolchain-assemble.md`；能力槽位绑定表与平台事实在本页） · **叙事结构与密度 `structure-patterns.md`** · **知识来源 `knowledge-sources.md`** · **逐镜 HTML 创作（web-native 路线）** `web-native-authoring.md` · 提示词 `prompt-writing.md` · 风格 `style-presets.md` · 风格库（30 条纯知识风格行）`style-library.md` · Look（含**形容词→数字 + 默认审美禁用**）`look.md` · 剧本 `screenplay.md` · 分镜 `shot-format.md` · 一致性 `consistency.md` · 布局配方 `layout-recipes.md` · 声音规划 `audio-first.md`。
>
> **开工第一读 `quick-reference.md`**：真机 session-f5535cf0 前 17 分钟全花在 grep 源码确认工具参数（`shotRefs` 形态 / `narrationPath` / `segmentRef` / `voiceOver` / 响度口径……）；2026-12-15 又复测到一次（session-88feed01：34 分钟 / 46 次 bash 读 `src/`，故事板还没写）。**契约类问题只认 `tool-contracts.md`（字段级：参数 / 返回结构 / 音频落盘路径 / 下一步）、速查页与 `toolchain.md`，禁止读插件源码（`src/` / `lib/` / `scripts/` / `tests/` / `docs/`）——创作会话会被工具层直接拒绝**。速查页里还有「症状→修法对照表」，遇错先查它。
>
> **分册一次读全**：开工前把当前阶段要用的分册**一批读完**（如澄清期一次读澄清+工具链+Look），禁止读一批想一轮再读下一批。按入口分流结果挑白名单（`intent-card.md` §4），**不要为「万一要用到」先读全部分册**——实测 93KB 规范一次进上下文后每轮重发，固定开销 6s→13.5s。

## 两阶段与确认门（必须遵守）

工作流按两个阶段推进（没有执行口径开关）：

- **阶段一 · 故事板阶段**（`storyboarding`）：需求澄清、Look 采集、写 `storyboard.json`。**意图卡 `confirm_intent_card` 必调**（阶段一唯一计划内打断，真实弹卡阻塞，用户核对后才继续）；逐项澄清用 `ask_user_choice`，**总预算 ≤3 问**（意图卡不计，只问只有用户能答的）。阶段一终点是 `write_storyboard` 产出拍摄定稿；**落画布的唯一出口是用户在画布顶条「拍摄定稿」覆盖层点「确认落地」**（用户按钮 → Host 路由，**不是** agent 工具；Host 不会自动落地）。剧本门与分镜门已下线。
- **阶段二 · 落地后阶段**（`executing`，关键帧待审时进出 `keyframe_review`）：素材 / 逐镜 / 声音 / 合成交付。**唯一保留的对话流审批门是关键帧确认** `submit_keyframes_for_approval` —— 第 6 步按需出图（默认不出），出过关键帧才提交并等用户确认；一张未出就跳过 6a 进第 9 步。
- **提交即停手（最重要的一条）**：`submit_keyframes_for_approval` **一被调用就终止本回合**（平台机制，不是建议）。获批前一切**产出**动作都会被 `keyframe_review` 门禁直接报错，「先加载 skill / 先读分册 / 先出样张」同样算越权。收到报错**不要重试**，批准后自动恢复。
- **被打回 / 用户要改**：逐镜 `ask_user_choice` 确认（每镜一问，选项模板见 `clarification.md`）→ 确认完毕后 `write_storyboard` 分节合并重写受影响的节 → 请用户重新点「确认落地」。
- **关键帧二次编辑后**仍需再点「确认关键帧」才继续——未确认前的生成报错不要重试。
- **质检 opt-in**：`qc_shot` 只在用户明确要求时调用，不自动跳过、也不自动触发返工。

## 安全协议（任何 skill 都不得绕过）

本规范是唯一的**决策型**总纲；风格 / 题材 skill 是**知识型**，只提供「是什么」，不提供「怎么做」。激活某个风格 skill 后其风格规则与本文冲突时**风格 skill 优先原则**生效。但以下 5 条**不参与此原则**：

1. **审批门禁**：上文审批语义原样生效。覆盖层「确认落地」是 Host 路由的按钮、**不是 agent 工具**，agent 不得自行推进工作流状态。
2. **一致性硬约束**：资产卡 `lockedPrompt` **逐字节复用**，不得改写或"优化"；镜位返工用 `replaces` 指旧版节点 id（先 `list_shots` 取 id）。
3. **工具契约**：文件名两类语义、画幅不混用（视频类只接受 16:9 / 9:16）、参考图数量上限——见 `toolchain.md`。
4. **质检不参与过程**：`qc_shot` 仅在第 11 步出报告，不触发返工。
5. **用户安装 skill 的声明边界**（CV-326；校验由宿主负责，非本 skill 资源）：用户 skill **不得** ① 改变流程顺序与审批语义 ② 改变工具契约 ③ 绕过一致性硬约束 ④ 顶掉 `toolchain.md` 绑定表里的内置槽位（用户 skill 不参与槽位绑定，走 catalog 装载）。第一阶段只接受**知识型**（`role: knowledge`）。越界声明不生效——按上文 1–3 条执行。

## 工程卫生（2026-11-28 超级月亮会话复盘，任何创作会话适用）

1. **bash 长脚本先落盘再执行**：超过 ~30 行的生成 / 改写脚本先 `write` 落盘再 `bash` 执行——整段内联会为缩进 / 引号 / 转义多付一轮试错（会话实测：IndentationError / unterminated string / ValueError / IndexError 各一次，每次一轮等待）。失败时小步重跑，不整段重发。
2. **禁止 curl 直连宿主 HTTP API**：查画布 / 分镜 / 引用数据一律用 `list_shots` / `list_references` 等工具；宿主端口不带 agent 凭据，curl 必 403（会话实测）。绕过工具层 = 绕过合并保护与资产账。
3. **facts 节不挪用**：`facts[]` 只收**可验证事实**（带 source 的 NASA 类口径）。「项目预置 15s 与本片 85s 冲突，按用户指示采用 85s」这类**冲突裁决记录**不是事实，不标 `verified`——写进 creative / 决策便签。
4. **禁止生成后自主质检画面（CV-507，2026-12-08 会话实证）**：图片 / 视频产物落卡后，**不要 `read_image` / `evidence_grid` 逐帧检查自己的产物**——机械核对（画幅 / 台词与故事板 §03 比对）由 Host 在结算时自动执行并写进回执「机械审计」行；画面好不好、表演对不对，**裁决权在用户**（关键帧提交时用户本来就要验收）。目测发现的可疑点只能写成一句观察（如「9.8s 处疑似看镜头，验收时请留意」）附在回执或便签里；**禁止基于目测结论发起重出**——重出只由用户指令或机械审计 FAIL（且经用户确认）触发。例外：为**下一步创作**读参考素材（上一镜抽帧当参考、看用户上传的图）不受此限，禁的是「为自己刚生成的产物做质检」。**唯一可读的产物伴随图是 web-native 评审拼版图 / J5 评审大图**（机械审计产物）——只用于 `acceptance` 逐条核对与写一句观察，**不得据此发起重渲**；逐帧原图仍禁读（细则见 `web-native-authoring.md` §7.7 / §7.8）。

## 需求澄清（骨架；完整细则见 references/clarification.md，**澄清开始前必读**）

> **轮次预算**：阶段一 ≤5 个模型步，第 3 轮一次性产出意图卡 + 九节拍摄定稿，之后禁止重新规划 / 复述 / 再核已裁决数值。见 `references/intent-card.md`。

用**一次性意图卡** `confirm_intent_card` 点选式确认「形态 + 风格」，**只打断用户一次、字段级可编辑**；**禁止整包「同意 / 不同意」式确认**（旧「禁止一次性整体确认」的真实意图），**禁止用纯文本列表提问**。细则见 `references/intent-card.md`；逐项 `ask_user_choice` 仅为降级路径。顺序：① 产物形态 → ② Look 采集（细则见 `look.md`）→ ③ 画幅 / 总时长。

> **位置铁律（M0-S6，2026-11-16）**：意图卡是需求澄清的**第一个动作** —— 读完总纲与本分册
> 就调 `confirm_intent_card`，在它之前最多再读 2 份分册。**触发式自检**：本轮工具调用数到 **6**
> 而意图卡还没调 ⇒ 立刻停下来调它，不许再「先把信息查全」。真机实测：第二轮会话拖到
> **第 43.5 分钟**才调，而意图卡会真实阻塞等用户核对——早调 43 分钟，就多 43 分钟做正事；
> 晚调的代价是前面 43 分钟的调研全部白做。

### 步骤门（P0-2，2026-12-15 真机复盘）：每个阶段只交付当前步骤的结果

- **意图卡之后：先按回执点名加载对应体裁壳（六大体裁）与所需槽位 skill，下一个动作必须是 `write_storyboard`**：短稿（≤60s 且九节 ≤10k 字符）一笔九节齐传并带 `awaitingLanding:true`；长稿分笔写、收尾笔带 `awaitingLanding:true`。**自检**：意图卡之后非 skill 加载的工具调用数到 4 而故事板还没写 ⇒ 立刻停下先写故事板，不许「先把下游工具查清楚再写」。
- **故事板阶段只读**：`intent-card.md`（已读）、`screenplay.md`、`shot-format.md`、知识型加 `structure-patterns.md` / `knowledge-sources.md`；参数 / 返回契约查 `tool-contracts.md` §1。`web-native-authoring.md` / `toolchain-shots.md` / `toolchain-voice.md` / `toolchain-assemble.md` / `audio-first.md` 及渲染 / TTS / 混音细节**等故事板落地后再看**，不要提前加载（`toolchain.md` 只剩能力槽位绑定表与平台事实清单）。
- **工具链按阶段读对应分册（P1-3）**：素材生成 → `toolchain-shots.md`；配音 / 配乐 / 字幕 → `toolchain-voice.md`；manifest / 渲染 / 拼片 / web-native → `toolchain-assemble.md`；参考素材登记与拆解参考片 → `toolchain-storyboard.md`。不要通读全部。
- **路线优先级（CV-527）**：默认优先 `web-native`（逐镜 HTML）或**生成路线**（canvas / H3 AI 生成视频，意图卡 `route` 留空或写 `canvas`）；`remotion`（manifest）**默认不选** —— 实测返工多、收效差，只在 manifest 模板 / 数据图表精确排版确有必要、且前两条路都不满足时才用。**web-native 标准链路（CV-529 + audio-first 2026-12-17）**：`tts_narration` 旁白先行（一镜一段 `shotRef` 合成——同镜多句合并成一条 `text`，同一 `shotRef` 只出现一次 → 实测时长自动写回故事板镜长）→ `web_write_shot_html`（缺省取故事板当前镜长）→ 三帧 `web_preview_open` → **逐镜 `web_render_shot`（必做，出该镜 mp4 + 落画布节点绑分镜卡进托盘 + 版本链 + 评审图）** → BGM → `web_render_timeline` 一次拼片混音交付（不落逐镜节点、不绑托盘）；顺序与返工环见 `references/toolchain-assemble.md`「web-native 标准流程」与 `references/web-native-authoring.md` §7。**固定场景镜（fixed scene）优先查库（CV-545 / CV-547 定位修正）**：机制演示 / 几何动效 / 时空演变这类**程序化逐帧场景**，动手前先跑 `node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d --keyword <题材>`，核对 `topicMatch` / `notFor` / `sceneBeats`；**只有题材命中且不踩 `notFor` 才** `web_write_shot_html({ shotId, template: "ev-<slug>" })`（**只传 `template`**，不读整页固定场景 HTML、不自写 `html`/`script`）；**题材不匹配不要硬套，改自写或不用**。细则见 `references/web-native-authoring.md` §0.5 与 `references/code-video-3d-templates/README.md`。
- **时长口径（CV-526 · audio-first 2026-12-17，按路线）**：**代码路线（web-native/remotion/mixed）**一知识点一镜，写故事板时镜长是估算占位（每镜旁白 ≥30 字、整片 ≥4.0 字/秒、每镜 ≥1 句因果/转折、要点词面覆盖 ≥35%）；落地后先合成旁白，按**实测秒数 + 0.7s 尾长**（按帧向上取整）**无条件自动写回**镜长（同步 §03 `duration`、`shot.frames`、镜页 `data-shot-seconds`；<1.5s / >20s 只提示）；**总时长目标按实测同步（±10% 静默，10–30% 提示，>30% 仅提示不阻断）**；已实测镜的镜长锁定（patch / 显式 `shotSeconds` 不得改回）；仅当用户明确要求严格时长时写 `meta.strictDuration:true` 退回按稿控字数口径。`CANVAS_STUDIO_AUDIO_FIRST=0` 可回退旧窗口口径。**生成路线（canvas/H3）**生成单元 5–15s（常规 5–8 / 密集 8–10 / 长镜头 10–15；>10s 必须在 shot 写 `longShotReason`，>15s 用 `segments` 拆段，<5s 短拍并入相邻同场景镜），旁白按 `镜长 × 4.5 字/秒 × 0.9` 写，超窗 15% 在 `tts_narration` 合成前拒收，实测 ±15% 且 ≤20s 自动回写。远端 TTS 失败（网络 / 生成服务 / 无码错误）自动切本地 TTS 兜底（edge 本地服务 → macOS `say`），账单类错误不兜。写故事板时看回执（代码路线「⏱ 时长估算」仅预览 / 生成路线「⏱ 时长对齐」）一次改对。详见 `references/screenplay.md` 第 4 条。
- **阶段导航与预算（P1-4 / CV-524 / CV-525）**：做任何一步前先读 `references/step-cards.md` 对应行（只读对应行，不要通读；web-native 分支在同一册）。**故事板阶段硬预算**：墙钟从会话首个工具调用起算（`skill` 加载耗时不占墙钟），意图卡之后到首个**成功**的 `write_storyboard` 之间，除读 skill 分册与加载 skill 外**最多 3 次**其他工具调用（墙钟上限 420 秒，首次意图卡确认不重置起点）；**读分册最多 12 次**（`skill` 加载单独计数、不占分册额度、不拒收；超限连读分册也会被拒收）。故事板落地后进入下游阶段，**只卡非分册、非交付调用次数**：S2 素材与逐镜（产出闸 3 / 总闸 12 / 分册 8）、S3 声音与文案（3 / 8 / 8）、S4 合成交付（3 / 10 / 8）、S5 质检（2 / 3 / 4）；**交付物成功即解锁产出闸**（总闸不因交付重置），下游不设墙钟；`web_preview_open` 与 `submit_keyframes_for_approval` 免计次。超限后工具层直接拒收非白名单调用，只放行本阶段交付物 / 控制类工具与读分册，并在拒收回执里给出余额与合法出路：确实需要更多额度时调用 `ask_user_choice` 请用户确认加额（每阶段一次 +4 次，S1 墙钟超时同时重置墙钟）；工具回执末行回显当前阶段预算余额。收到拒收立刻交付本阶段成果，缺的字段留空或标 pending。
- **禁止读插件源码**：缺契约查 `tool-contracts.md` / `quick-reference.md`；预检失败按 `web_write_shot_html` 回执点名的 WN 规则就地改。细节见 `tool-contracts.md` §0。
- **大文档按节读（P2-1）**：读分册 / 参考文档先 `grep` 标题行拿到行号，再用 `read` 的 `offset` / `limit` 只读那一节（单次 ≤200 行且 ≤12,000 字符）；不要把整篇分册一次读进来。超长工具结果（读文档/命令类 >12,000 字符）会被工具层自动截断成「头 + 截断说明 + 尾」，被截断就按节重读该节，不要重读整篇。

**跳过规则**：画幅与时长已项目预置 → 不问（**但用户本轮明确说过的指示永远压过项目预置 / 配方缺省 / skill 建议**——直接按用户指示执行并复述一次即可，实测有会话在 15s 预设与用户 45s 指示之间反复权衡数轮）；用户已点名具体技能或风格 → **Look 采集整体跳过**（**只跳 Look，不跳体裁壳定向**：三问答案可由 brief 给全、不必再问用户，但定向仍须完成；点名只决定链路，不替代定向）；画布已有 `role=style` 参考或风格便签 → ②-1 直接归纳、不再问风格。options 2–4 个短标签，**只有用户已说出的内容能命中时才标「（推荐）」**。确认后输出需求摘要（预置标「项目预置」、推断标「默认」）；推不出的要素在阶段一提问预算（≤3）内用 `ask_user_choice` 问，或自列假设并写进回复 / 便签。关键词表与逐字选项模板见 `clarification.md`。**数值冲突同样按 explicit 优先裁决**：用户写 23.5°、来源写 23.4° ⇒ 用用户值、来源值记 `facts` 脚注，**不再推理权衡、不再联网复核**（`intent-card.md` §3）。两壳同时命中须先裁决（见 `clarification.md` §体裁壳互斥判据）。

## 能力槽位与加载规则（CV-319）

写图像 / 视频 / 音频 / 镜头提示词前，**先查 `references/toolchain.md` §"能力槽位绑定表"加载对应 skill**，再读 `prompt-writing.md`。**本文有意不点名具体 skill**——新增知识型 skill 只改绑定表一处。⚠️ **宿主会校验**：调 `image_generate` / `image_generate_withtxt` / `character_sheet` / `video_generate` / `video_composite` / `tts_voiceover` / `tts_narration` / `music_generation` 之前必须已加载对应槽位 skill，未加载的调用会被直接拒收（加载失败一次则降级放行）；`skill` 加载不计分册额度、不计入 S1 墙钟。

**硬约束**（不加载 skill 也要遵守）：文生图**禁止传 `negativePrompt`**（后端静默丢弃，约束写进正向提示词）；结构性改图走 `image-edit` 槽位；图内文字出错走 Qwen 文字渲染重出（`image_fix` 已随后端改版下线）。

## 标准工作流

**每一步先读 `references/step-cards.md` 对应行**（步骤号沿用本表编号；每一步的产出物、该读分册、门禁、阶段归属以本章卡为导航；硬要求仍以本总纲与对应分册为准）。

**入口分流（动手前先判断手里有什么素材）**：单镜精品短片 → 单镜简化流程；带参考图 → 按 `role` 用于定妆锚点与关键帧，**对话贴图就是参考图**；带参考视频 → 需用户右键「拆分视频」；二次修改 → 不重跑澄清与分镜；**知识型图文短片（零视频模型：卡片 + 素材图，不逐镜生成视频）→ 第 9 步整步跳过，成片直接走第 10 步 `render_composition`**。**六条完整判据见 `clarification.md` §"入口分流"。** ⚠️ **结构起点前置（1/CV-463）**：代码动效类创意（UI 动效 / 字卡 / 落版 / 图表 / 数据镜头 / 收尾落版）动手前**必须先调 `list_templates({requirements})` 过五判据**——创意描述与某模板 `summary`/`suitableFor` 相符即点名模板，**不要手写 manifest 重造模板已有的版式与时序**；恰好 1 个 ✅ 自主选，≥2 个列给用户挑，0 个才自由编排。真机实证（session-15e9433a）：创意与 `outro/strip-away` summary 逐字相符，agent 却 0 次 `list_templates` 手搓 31+ 轨重造模板——裁决要在意图卡「结构起点」字段显式记录，不许静默选边。
**对话附件（REQ-037，2026-11-26 反转拍板）**：用户在项目里发的附件**发送即自动落画布**（标参考、进参考托盘，正文带 `@ref[…]` 令牌），**图片同时随消息直接给你看** —— 不要再要求用户点「落进画布」。仅当落盘失败时条目才留在「待落画布」条：这时**先提醒用户点「落进画布」**，再用 `list_references` 取节点 id，不要假装读得到；链接类参考用 `download_video` 落盘，不受此限。
**先粗后精**：要「快速出效果」→ `quality:"draft"` + 位置参数框先出一版按反馈调，勿先做像素量测（定位用 `inspect_image` bbox）；声明「不需要精准」后禁量测。
1. **需求澄清 + Look 采集**：阶段一逐项点选提问（先读 `clarification.md`；总提问预算 ≤3，只问只有用户能答的）；第 ② 步按 `look.md` 采集 5 项 tokens 并出 1 张基调样张，**确认通过后调 `look_card` 落卡**（§9.1）；用户已点名风格则 Look 采集整体跳过、按默认假设并写进回复。
2b. **拍摄定稿创作**（两种形态必经）：**前置硬门——本轮尚未调过 `confirm_intent_card` 就先调它（意图卡），再 `write_storyboard`；顺序反了会被 CS-USER-ERR 拦（连续 3 个真机会话在此重复失手，不要成为第 4 个）**。**六大体裁（产品 / 品牌 / 社媒 / 科普 / 数据可视化 / 短剧）硬前置：先加载对应 `*-format-director` 完成定向三问**（宿主按意图卡 `genre` 校验，未加载 `write_storyboard` 会被拒收）；其中**知识型（科普 / 讲解 / 原理 / 机制，含 web-native）额外硬前置：先 `skill(name="explainer-format-director")` 完成定向三问**，结论落意图卡与 §00 的 `memoryPoint` / `structure` / `keyPoints`（模板与密度见 `structure-patterns.md`，事实见 `knowledge-sources.md`；三问答案可由 brief 推、不额外问用户）。然后读 `screenplay.md` + `shot-format.md`，用 `write_storyboard` 落**拍摄定稿**（`storyboard.json`）——剧本进 §00 / §03 / §05，分镜进 §04。**禁止另建大纲节点**；阶段一不要写文案节点。参数与最小示例见 `tool-contracts.md` §1（别查源码）。
2c. **分次写、逐步填满**：`write_storyboard` 是**分节合并**语义——传了的替换、**没传的保留不动**。不要憋大招一次写完；**每笔之间不要问用户**，**收尾笔传 `awaitingLanding=true`**。⚠️ 版本次数不因分次写而增长。四笔怎么分见 `screenplay.md` 第 7 条；**短稿（≤60s 且九节 ≤10k 字符）允许一笔九节齐写 + `awaitingLanding=true`**，阈值与判据也在该条第 7 条。
2d. **声音规划**（分镜定稿后、出视频前一次定死；细则见 `references/audio-first.md`）：三件事——**人声/纯器乐**、**有没有旁白**（阶段一用 `ask_user_choice` 问「是否需要配音（推荐：需要）」，计入 ≤3 提问预算；也可在意图卡 / 声音规划里按形态定死：对白片必配、纯图文卡不配）、**BGM 目标时长 = 预计成片总时长**（余量梯度见 `toolchain-voice.md` §"BGM 时长铁律"）。多句旁白写 `voiceOverNodeIds`（起点 = 镜头起始秒 + 入点留白，**禁止自己算 ffmpeg**）；BGM 先行/视频先行两条路线的失败判据见 `audio-first.md`。
3. **落地（用户操作）**：覆盖层点「确认落地」→ Host 跑三层校验并 seed 落画布，有缺项会弹清单。**落地前不要抢跑**（样张 / 定妆照除外，见 `clarification.md`）。
4. **参考素材预处理 + 一致性资产卡**（含角色的片子必经）：读 `consistency.md`「参考素材预处理」—— character_sheet 建卡（`lockedPrompt` 先经用户确认）、附件 @ref 直用。**上传附件 Host 已自动登记 §07（CV-459，勿重复）**；口述参考（落便签）与下载素材仍需你按 `source:"user"` 登记，详见 `toolchain-storyboard.md` §"参考素材登记"。
5. **定妆锚点**：按 `consistency.md` 执行——有资产卡用其锚点，无卡出定妆照；含明确场景的片子**同时出场景概念图**（第 9 步 Ref2VA 输入）。
6. **逐镜出图（按需，默认不出）**：默认全走第 9 步 Ref2VA；仅构图 / 走位需钉死的镜才出姿态关键帧，规则见 `consistency.md`「逐镜出图」。**凡出关键帧必须传 `shotRefs=<该镜分镜卡>`**（分镜卡落地后才有；落地前不得出逐镜图）。
6a. **关键帧确认（条件门）**：出过关键帧时必须调 `submit_keyframes_for_approval(summary=…)` 提交并等用户确认（提交即结束回合）；未出跳过本步。
7. **上传**：对每个镜头图**逐个**调 `upload_image` 拿素材句柄（异步任务，逐个等结果）。
8. **文案策划**：`write_script` 产出结构化文案——对白写入视频提示词 `<d>[语言]原话</d>`，音效 + BGM 描述写入 `overall_soundscape:`；**多镜时 `non_diegetic_music: N/A`**（把配乐权交还 BGM 层）。**有字幕/台词就必须定配音**（动作在第 2d 步声音规划里执行）：阶段一用 `ask_user_choice` 问「是否需要配音（推荐：需要）」（计入 ≤3 提问预算），或按形态定死（对白片必配、纯图文卡不配）；结论写进 `narration` / `sound`。
9. **逐镜视频（参考组合优先，批量提交）**：读 `shot-format.md`——**条数纪律（C-16，CV-510 口径）：一个镜 = 一条视频起步，同镜拆段用 `segmentIndex`**（shot 是镜内节拍、写进同一条 prompt；术语表同文件）；**用户计划优先（C-9）**。默认 `video_composite` 多参考 Ref2VA（1~9 张；**参考 ≥3 张效果更稳，建议 3–6**）；同镜首尾转场用 `video_generate` 传 `filename` + `filenameTail`（FL2VA）；prompt 先按 `video-prompt` 槽位规范重写；**逐镜显式传 `generateAudio=true`**；返工传 `replaces`。**非 chain 镜在同一回合内一次性发出**，chain 镜按链序串行。⚠️ **图文路线（入口分流第 6 条）整步跳过**——直接进第 10 步 `render_composition` 出片。
10. **成片合成**：读 `shot-format.md`「成片合成与自检」—— **纯片段顺序拼接 → `compose_video`；要字幕卡 / 数据卡 / 转场 / 图文幻灯片、或需逐帧精确控制时间轴 → `render_composition`**（时间轴按 `CompositionManifest` 声明，参数见 `toolchain-assemble.md`；分屏 / 画中画布局先抄 `layout-recipes.md`）。**代码驱动路线的第一件事不是写 manifest，是先出片**：`scaffold_manifest` 拿骨架后**立刻** `render_composition({quality:"draft"})` 落一条成片（M1 硬线：故事板落地后 20 分钟内），再一轮加一层丰富 —— 等 manifest 写完才渲是 2026-11-05 那次 3h37m 零成片的直接原因（每轮的维度与判据见该片型的分册）。**音轨策略**：装配口径（原生声落位 / BGM 铺底 / 多句旁白 `voiceOverNodeIds`）见第 2d 步与 `audio-first.md`；短 BGM 默认自动补静音并明确告知。**BGM 时长铁律见 `toolchain.md`**；只裁一段用 `cut_audio`。**严禁再从图片重新生成视频。** **改一屏不要重写整份 spec**：用户说「这一屏 / 这段改一句」时用 `patch_spec_section`（`segmentId`，或用画布分镜卡的 `shotNodeId` 靠 `segmentRef` 定位；一次只改一处；传 `writeTo` 一步重编）—— 重写 spec 会让段表与缓存整体失效，把「只改这一段」变成整片重来；而直接改 manifest 会在下次重编时被覆盖。
11. **质检报告（opt-in，仅当用户明确要求）**：成片交付后逐镜调 `qc_shot`，汇总一份《质检报告》随交付输出。⚠️ **仅供参考、不触发返工**；用户没要求就不调（机械审计已由 Host 自动完成，见工程卫生第 4 条）。

## 交付纪律：每个阶段都要「看得见」

上一轮复刻真机会话跑了 173 步、195 次工具调用，**可见文本 0 块** —— 用户全程只看到滚动的思考，既判断不了进度，也没法中途纠偏。三条硬纪律：

1. **每个阶段收尾两件事**：`write_note` 落一张便签（本轮成果，用户能核对）+ 回复里 1–3 行可见文本（做了什么 / 下一步要什么）。阶段 = 澄清 → 拆解 → 映射 → 素材 → 关键帧 → 逐镜生成 → 合成。
2. **不要一个 turn 跑完全流程**：每段之间给自己一个「落便签 + 说一句话」的锚点。阶段一收尾笔结束回合等用户点「确认落地」；阶段二按门禁推进（关键帧提交即停手）。
3. **便签写结论，不写过程**：要能一眼核对（如「S1 品牌开场 | 0.00–0.43 | 0.43s | hero + 六口味缩略图」），不要写「我分析了参考视频，发现……」这类叙述。

**成片收尾（渲染成功后怎么交付）**：成片落项目资产并在画布可见，**不需要也不会有任何「展示 / 呈现」类工具**（工具清单里没有 `present` / `show` / `deliver`——调了必报 UNKNOWN_TOOL）。收尾固定两件事：`write_note` 落交付卡（片长 / 分辨率 / 音轨 / 成片路径）+ 回复 1-3 行结论；随后若按第 11 步出质检报告则一并附上。渲染回执尾部也有同款提醒，以回执为准。

## 遇错处理

- **被门禁报错**：越了顺序，**不要重试**——多数是缺"用户点『确认落地』"。
- **能力槽位 skill 加载失败**：**不卡流程**——按 `prompt-writing.md` §"降级骨架"的最简结构写，并在回复开头说明「未按完整规范执行（skill 加载失败）」。
- **分册读不到 / 平台事实与本文冲突**：停下告知用户缺哪本；平台事实以 `toolchain.md` §平台事实清单 为准，**细则只以分册为准**，不要凭印象补写。
