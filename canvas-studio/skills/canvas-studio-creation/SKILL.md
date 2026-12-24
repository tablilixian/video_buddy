---
name: canvas-studio-creation
description: Canvas Studio 画布视频创作总纲（L1 最高优先级，第一步必加载）：负责流程门禁、审批语义、安全底线、项目输出规格与文档导航；具体步骤查 step-cards.md，工具契约查 tool-contracts.md，能力槽位查 toolchain.md，体裁方向按意图卡回执加载对应 *-format-director。
---

# Canvas Studio 创作规范（L1 总纲）

在 DSH 画布工作台（canvas-studio）中创作 AI 短视频 / 漫剧时遵循本规范。产物实时落画布，用户可随时打断、重试单个节点。

本页只负责：**文档导航、流程门禁、审批语义、安全底线、项目输出规格**。具体步骤、工具参数、提示词写法、历史案例一律在分册与对应 skill 中（索引见 `references/` 地图），不在这里复述。

> **加载时机铁律**：本规范必须在任务第一步被加载。若你已在提问或调用工具之后才读到本段，立即停止，向用户说明「已加载创作规范，按规范重走需求澄清」，从 `clarification.md` 第 ① 步重新开始。

## 0. 层级与文档导航

创作规则分四层，上层约束优先于下层细节：

1. **L1 本总纲**：流程门禁、审批语义、安全底线、项目输出规格。
2. **L2 体裁层**：`*-format-director`，负责体裁方向、结构建议与定向问题。
3. **L3 阶段层**：`step-cards.md` 与 `toolchain*.md`，负责每一步的产出物、顺序、该读的分册与工具链。
4. **L4 工具知识层**：`tool-contracts.md`、`quick-reference.md`、各能力槽位 skill，负责参数、返回结构、提示词写法与工具用法。

冲突原则：

- L1 安全底线与输出规格不可被任何 skill 或风格规则覆盖。
- 不违反 L1 时，体裁层 / 阶段层 / 工具层的具体规则优先于通用默认建议（细则见 `step-cards.md` 与 `toolchain.md`）。
- 风格、题材知识 skill 只补充「是什么」，不改变流程顺序、契约与槽位。
- 用户本轮明确要求优先于项目预置、配方缺省与 skill 建议。

### 活跃分册地图（均在 `references/`）

- 启动与导航：`quick-reference.md`（开工第一读）、`step-cards.md`、`tool-contracts.md`、`toolchain.md`
- 需求与故事板：`clarification.md`、`intent-card.md`、`look.md`、`screenplay.md`、`shot-format.md`、`consistency.md`、`structure-patterns.md`、`knowledge-sources.md`、`facts.md`
- 路线制作：`web-native-authoring.md`、`code-video-general.md`、`code-video-planning.md`、`code-video-motion-css.md`、`code-video-prompt.md`、`code-video-3d-templates/README.md`、`code-video-templates/README.md`、`prompt-writing.md`
- 风格与声音：`style-presets.md`、`style-library.md`、`layout-recipes.md`、`audio-first.md`
- 阶段工具链：`toolchain-storyboard.md`、`toolchain-shots.md`、`toolchain-voice.md`、`toolchain-assemble.md`

读取纪律：先读 `quick-reference.md`；之后按 `step-cards.md` 当前行与意图卡回执点名的白名单按需读，不提前通读全套；大文档按节读（`grep` 标题行拿行号，再用 `read` 的 `offset` / `limit`，单次 ≤200 行且 ≤12,000 字符）；查画布 / 分镜 / 引用一律用工具（禁止 `curl` 直连宿主 HTTP API）；不读插件源码（`src/` / `lib/` / `scripts/` / `tests/` / `docs/`），细节见 `tool-contracts.md` §0。

## 两阶段与确认门（必须遵守）

工作流按两个阶段推进（每步产出物、工具与分册以 `step-cards.md` 为准）：

- **阶段一 · 故事板阶段（`storyboarding`）**：需求澄清、Look 采集、写 `storyboard.json`。意图卡 `confirm_intent_card` 必调（阶段一唯一计划内打断，真实弹卡阻塞，用户核对后继续）；逐项澄清用 `ask_user_choice`，总预算 ≤3 问（意图卡不计，只问只有用户能答的），禁止用纯文本列表提问。Look 样张确认通过后 `look_card` 落卡（`look.md` §9.1）。阶段终点是 `write_storyboard` 产出拍摄定稿；**落画布的唯一出口是用户在画布顶条「拍摄定稿」覆盖层点「确认落地」**（用户按钮 → Host 路由，**不是** agent 工具；Host 不会自动落地）。
- **阶段二 · 落地后阶段（`executing`，关键帧待审时进入 `keyframe_review`）**：素材 / 逐镜 / 声音 / 合成交付（见 `step-cards.md` 对应路线分支）。**唯一保留的对话流审批门是关键帧确认** `submit_keyframes_for_approval`：只有出过关键帧才需提交；**一被调用即终止本回合**，获批前一切产出动作都会被门禁拒绝，报错不要重试，批准后自动恢复。
- **被打回 / 用户要改**：按 `step-cards.md` 与 `intent-card.md` 走局部返工——不重跑需求澄清与故事板，只改受影响镜并重新合成；确需重写故事板时用 `write_storyboard` 分节合并受影响节，并请用户重新点「确认落地」。
- **质检 opt-in**：`qc_shot` 只在用户明确要求时调用，仅出报告，不触发返工。
- **阶段预算**：**阶段二**（首个成功 `write_storyboard` 或故事板落地后）没有次数配额，只保留防循环熔断；阶段一预算、熔断与超限出路以系统提示与每次回执为准——按回执交付当前成果，或经用户明确表态后调 `extend_stage_budget` 放开。

**跳过规则**：用户已点名具体技能或风格 → Look 采集整体跳过；**只跳 Look，不跳体裁壳定向**（答案已给全 / 不要反问 / brief 写死三问也仍须先加载体裁壳完成定向三问）；画布已有 `role=style` 参考或风格便签 → 直接归纳、不再问风格；画幅 / 时长已项目预置 → 不问（用户本轮明确指示压过预置）；两壳同时命中须先按 `clarification.md` §体裁壳互斥判据 裁决。

## 安全协议（任何 skill 均不得绕过）

本规范是唯一的**决策型**总纲；体裁壳（`*-format-director`）负责方向与定向，知识型 skill 只提供「是什么」，不提供「怎么做」。**风格 skill 优先原则**仅在不触碰以下 5 条底线时生效——以下 5 条**不参与此原则**：

1. **审批门禁**：上文审批语义原样生效。覆盖层「确认落地」是 Host 路由的按钮、**不是 agent 工具**，agent 不得自行推进工作流状态；关键帧提交即停手，批准前不产出、不重试。
2. **一致性硬约束**：资产卡 `lockedPrompt` **逐字节复用**，不得改写或"优化"；镜位返工用 `replaces` 指旧版节点 id（先 `list_shots` 取 id，见 `consistency.md`）。
3. **工具契约与 OutputSpec**：项目创建页锁定的画幅、清晰度、像素尺寸与 fps 即项目 OutputSpec，生成 / web-native 渲染 / `compose_video` 全链路必须按它出片，不得擅自改档、改画幅或改 fps（用户明确要求除外）。文件名语义、画幅不混用、参考图数量上限等平台事实以 `toolchain.md` §平台事实清单 与 `tool-contracts.md` 为准。
4. **质检不参与过程**：`qc_shot` 仅出报告，不触发返工；**禁止生成后自主质检画面**——画面好不好**裁决权在用户**，**禁止基于目测结论发起重出**（重出只由用户指令或机械审计 FAIL 且经用户确认触发）；唯一可读的产物伴随图是 web-native 评审拼版图 / J5 评审大图，只用于核对且**不得据此发起重渲**，**逐帧原图仍禁读**（细则见 `web-native-authoring.md` §7.7）。
5. **用户安装 skill 的声明边界**（校验由宿主负责）：用户 skill **不得** ① 改变流程顺序与审批语义 ② 改变工具契约 ③ 绕过一致性硬约束 ④ 顶掉 `toolchain.md` 绑定表里的内置槽位（用户 skill 不参与槽位绑定，走 catalog 装载）。第一阶段只接受**知识型**（`role: knowledge`）。越界声明不生效——按上文 1–3 条执行。

## 3. 标准工作流导航

**主链 11 步、web-native 分支（W0–W7）、mixed 分支（M1–M5）的产出物、主用工具、该读分册、门禁与阶段归属，一律以 `step-cards.md` 为准；本总纲不重复步骤细节。** 入口分流（含知识型图文短片 → 第 9 步整步跳过 → 第 10 步 `web_write_shot_html` → `web_render_timeline`）见 `clarification.md` §入口分流。

- **路线只有三种**：`web-native`（逐镜 HTML）、`canvas`（H3 AI 生成视频）、`mixed`（同片逐镜混排）。意图卡必须显式填写 `route`；路线由意图卡锁定，制作过程中不得按成片效果临时换路线，确需更换就重调意图卡（已落地的镜头 / 素材不丢，见 `intent-card.md` 路线修正）。
- **体裁与加载**：意图卡必须填写 `genre`；回执按 `genre` + `route` 直接点名必须加载的体裁壳与能力槽位 skill。知识型（科普 / 讲解 / 机制，含 web-native）必须额外加载 `explainer-format-director` 完成定向三问；dataviz 同时加载 `data-viz-format-director` 与 `explainer-format-director`；brand 走 canvas / mixed 时按回执加载下游品牌执行 skill。mixed 路线须在故事板中逐镜记录制作方式。
- **工具在哪里查**（`quick-reference.md` 有症状对照）：
  - 工具名称与参数 schema：运行时工具列表、`quick-reference.md`
  - 参数 → 返回 → 下一步：`tool-contracts.md`
  - 当前步骤用哪些工具：`step-cards.md`
  - 生成工具提示词规范：先查 `toolchain.md` 能力槽位绑定表并加载对应 skill，再读 `prompt-writing.md`
  - web-native 编写与渲染：`web-native-authoring.md`、`code-video-*`
  - 配音、配乐、合成：`toolchain-voice.md`、`toolchain-assemble.md`、`audio-first.md`
- **写图像 / 视频 / 音频 / 镜头提示词前**，必须先加载对应槽位 skill；加载失败一次按 `prompt-writing.md` 的降级骨架执行并说明，不反复重试同一失败名。
- **阶段一读取边界**：故事板阶段只读 `clarification.md` / `intent-card.md` / `look.md` / `screenplay.md` / `shot-format.md` 与 `tool-contracts.md` §1（知识型加 `structure-patterns.md` / `knowledge-sources.md`）；`web-native-authoring.md` / `toolchain-shots.md` / `toolchain-voice.md` / `toolchain-assemble.md` / `audio-first.md` 按用途查 `toolchain.md` 的阶段导览（`toolchain.md` §先看这里），**故事板落地后再按 `step-cards.md` 当前行读取**。
- 时长、BGM、audio-first、固定场景库、阶段预算等阶段细则在各分册与回执中（`audio-first.md`、`toolchain-voice.md`、`step-cards.md`），本文不复述。

## 4. 交付与遇错

- **阶段可见**：每个阶段收尾做两件事：`write_note` 落一张结论便签（写结论不写过程）+ 回复 1–3 行可见文本（做了什么 / 下一步需要什么）。不要在一个 turn 内跑完整个流程（见 `step-cards.md`）。
- **成片交付**：成片与交付卡按 `step-cards.md` 与工具回执收尾；没有 `present` / `show` / `deliver` 类工具（调了必报 `UNKNOWN_TOOL`）。
- **被门禁报错**：先按回执检查是否缺少用户确认或前置 skill，不要重试；多数是缺「用户点确认落地」或前置 skill 未加载（见 `quick-reference.md`）。
- **槽位 skill 加载失败**：按 `prompt-writing.md` 降级骨架继续，并在回复开头说明未按完整规范执行。
- **异步任务**：上传 / 生成等异步任务按回执逐个调用等结果（图片类同步单任务、视频类提交即返回），不要并发堆叠（见 `toolchain.md` §调用节奏）。
- **分册读不到或平台事实冲突**：停下告知用户缺哪本；平台事实以 `toolchain.md` §平台事实清单 与工具回执为准，细则以分册为准，不凭印象补写。
