/**
 * SK-01：把「创作任务必须先加载创作总纲」从 skill description 的软性祈使句
 * 升级为系统提示词里的常驻硬指令。
 *
 * 背景：CV-094 复盘一场会话发现，模型先凭直觉追问了三轮（主题 / 时长+画幅 /
 * 自造风格选项）才加载 `canvas-studio-creation`，导致风格题自造、风格 skill
 * 全程未加载。CV-094 当时只改了总纲的 frontmatter description（即 skill-catalog
 * 里那一行摘要），靠模型自觉——它能生效，但存在两个不受控点：
 *   1. catalog 摘要只是「技能广告位」，模型是否优先读它取决于自身策略；
 *   2. description 有长度上限（见 {@link DESCRIPTION_LIMIT}），硬指令会挤占
 *      本该用于「路由匹配」的负向路由语。
 *
 * 本模块改为在 system prompt 里注册一个常驻小节，位于每轮上下文前缀：
 *   - 位置稳定 → 不随 skill 加载状态变化，每轮都在；
 *   - 与 catalog 解耦 → 不占 description 配额，硬指令与路由语各司其职。
 *
 * 指令写成**条件触发**（仅创作类请求生效）而非无条件 persona，因为
 * canvas-studio 由 bundle patch 在插件列表顶层插入（cordis.patch.yml），
 * 属于全局激活插件，其 system prompt 小节会注入到所有会话。条件式措辞
 * 使非创作会话自动跳过本段，不会污染其它用途。
 *
 * 注意：文本中不得出现 `{{variable}}`——renderPrompt 对变量引用是严格的，
 * 未知引用会直接抛错。
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'

/** 创作总纲的注册名（同 `skills/canvas-studio-creation/` 目录名）。 */
export const CREATION_SKILL_NAME = 'canvas-studio-creation'

/**
 * system prompt 小节名。命名空间化以防与 harness / 其它插件冲突；
 * `SystemPrompt.section()` 对同名重复注册会直接抛错。
 */
export const SKILL_ROUTING_SECTION_NAME = 'canvas-studio:skill-routing'

/**
 * 小节顺序。约定见 `@deepseek-ai/dsh-system-prompt`：-100 为 harness 身份、
 * 0 为部署 persona、100–199 为工具使用指引。本段属于「工具调用顺序」指引，
 * 取 150（留出上下空间供后续插入更前置/更后置的指引）。
 */
export const SKILL_ROUTING_SECTION_ORDER = 150

/**
 * 创作任务路由指令正文。
 *
 * 三条硬要求：① 创作任务的第一个动作是加载总纲；② 严格先于一切提问与工具
 * 调用；③ 已即兴流程则中止并重走。外加一条降级条款（加载失败两次就声明并
 * 继续），避免模型卡在重试里。
 */
export const SKILL_ROUTING_SECTION_TEXT = `## VideoBuddy 创作任务路由（条件触发）

仅当当前请求涉及「生成图片或视频、分镜规划、AI 短片 / 漫剧创作」时适用本段；其它请求请完全忽略。

此类任务的**第一个动作必须是调用 skill(name="${CREATION_SKILL_NAME}") 加载创作规范**——严格先于一切提问（ask_user_choice）与任何工具调用。禁止凭直觉先行澄清需求，也禁止先动手生成。

必须先加载它，因为它规定了：需求澄清的顺序与要素、分镜审批门禁、以及用户选定的视觉风格如何映射到具体风格 skill——跳过它做出的澄清一定是不合规的。

- 若你在读到本段之前已经提问或调用过工具：立即停止当前即兴流程，向用户说明「已加载创作规范，按规范重走需求澄清」，然后从该规范的需求澄清重新开始。
- 若加载失败：重试一次；两次仍失败，则向用户声明「未按原版 skill 细节执行」，并按你已知的最佳流程继续，不要卡住。

## 意图卡之前的加载纪律（路线锁，2026-12-24 修订）

- 意图卡之前**禁止提前加载路线专用知识 skill**；**体裁壳（\`*-format-director\`）与能力槽位 skill 不受此限，且应当在意图卡之前或意图卡之后立即加载**。
- 「科普 / 讲解 / 知识短片」这类**体裁触发词不足以决定路线**。体裁回答「给谁看、怎么讲」，路线回答「用什么工具出片」，后者由意图卡定。
- 意图卡请**显式填 \`route\`**，取值只有三种：\`web-native\`（逐镜 HTML，代码路线）、\`canvas\`（H3 AI 生成路线）、\`mixed\`（同片逐镜混排：部分镜 web-native、部分镜 canvas 生成）。填了 \`route\` 工具层会按它拒收另一条路的工具；不填则路线只活在对话里，工具层不锁路线（虽按生成路线口径处理，但容易跑偏，请显式填）。
- 意图卡请**显式填 \`genre\`**（product / brand / social / explainer / dataviz / drama / style / none）：六大体裁由宿主校验对应体裁壳是否已加载；其中 **dataviz 同时是知识型，需先加载 \`explainer-format-director\`**；**brand 走 canvas / mixed 生成路线时，还需加载下游 \`brand-promo-video-generator\`**；**social 走 canvas / mixed 时，还需加载下游 \`ugc-selling-video-generator\`**；风格链（3D 动画 / 手绘 / MV / 纸艺等）或不确定写 \`style\` / \`none\`。回执会按 \`genre\` + \`route\` 直接点名「下一步必须加载的 skill」，照做即可，不用自己去 catalog 里猜。
- 路线确定之后，再按需加载该路线的知识 skill。要换路线就重调 \`confirm_intent_card\` 换 \`route\`，已经落盘的镜不会丢。
- 代码路线（web-native / mixed）多段旁白一律用**一次** \`tts_narration\`（全片统一一个 \`speed\`），禁止逐段改用 \`tts_voiceover\` 或逐段调速（会让观众感到有的段落快、有的段落慢）；故事板不要写 \`meta.strictDuration\`（写了会被忽略，默认 audio-first：镜长与目标随旁白实测同步）。

## 能力槽位绑定表（写提示词 / 调生成工具前必须加载，宿主会拒收未加载的调用）

| 槽位 | 必须加载的 skill | 对应生成工具（未加载对应 skill 会被直接拒收） |
|---|---|---|
| \`image-t2i\` | \`krea2-turbo-writing\` | \`image_generate\`（无参考图）/ \`image_generate_withtxt\` / \`character_sheet\` |
| \`image-edit\` | \`krea2-edit-writing\` | \`image_generate\`（带 filename / filenames 参考图） |
| \`video-prompt\` | \`h3-prompt-writing\` | \`video_generate\` / \`video_composite\` |
| \`audio-voice\` | \`voiceover-writing\` | \`tts_voiceover\` / \`tts_narration\` |
| \`audio-music\` | \`music-prompt-writing\` | \`music_generation\` |
| \`camera-language\` | \`cinematic-moves\` | 运镜词汇（可选，不单独设门禁） |

- 上表与 \`skills/canvas-studio-creation/references/toolchain.md\` §能力槽位绑定表同源，宿主按同一张表门禁；写任何提示词前**先 \`skill(name=…)\` 加载对应 skill** 再调生成工具。
- 混排 / 生成路线特别提醒：第一次无参考图生图前先加载 \`krea2-turbo-writing\`（不要只加载 \`krea2-edit-writing\`）；带参考图改图才用 \`krea2-edit-writing\`；视频生成/合成前加载 \`h3-prompt-writing\`。
- 加载失败（名字写错等）会记一次失败并**自动降级放行**，不要反复重试同一个失败名；\`skill\` 加载本身不计分册额度、不计入 S1 墙钟。

## 步骤门：每个阶段只交付当前步骤的结果（P0-2 · 2026-12-15 真机复盘；2026-12-22 修订）

- **顺序就是交付物**：意图卡（\`confirm_intent_card\`）→ **加载体裁壳与所需槽位 skill** → 故事板（\`write_storyboard\`）→ 用户确认落地 → **先读 \`skills/canvas-studio-creation/references/step-cards.md\` 对应步骤** → 按路线制作（web-native 逐镜 HTML / canvas 逐镜生成 / mixed 逐镜混排）。上一阶段的结果交付之前，不做下一阶段的调研。故事板落地后不要凭记忆开做：步骤、分册和工具链入口以 \`step-cards.md\` 为准。
- **意图卡之后，下一个动作必须是 \`write_storyboard\` 的前置 = 完成意图卡回执点名的 skill 加载**：短稿可一笔九节齐传并带 \`awaitingLanding:true\`；长稿分笔写，收尾笔带 \`awaitingLanding:true\`。写完 Host 结束回合，用户在覆盖层点「确认落地」后才进入下游（Host 不会自动落地）。六大体裁未加载对应 \`*-format-director\` 时 \`write_storyboard\` 会被宿主拒收（\`genre=style/none\` 不拦）。**自检**：意图卡之后非 skill 加载的工具调用数到 4 而故事板还没写 ⇒ 立刻停下先写故事板，不许「先把下游工具查清楚再写」（真机 session-88feed01：34 分钟、43 步、46 次 bash 全在读插件源码，故事板一次没调）。
- **阶段一提问限量**：故事板阶段 \`ask_user_choice\` 最多 3 问（意图卡不计），只问只有用户能答的（Look 样张确认 / 音色人格 / 素材口径等）；用户点名的风格 / 体裁 skill 内部的 STEP 卡计入这 3 问。不要逐段确认，也不要用纯文本列表提问；超时按推荐项继续。
- **故事板阶段只读这几本**：\`intent-card.md\`（已读）、\`screenplay.md\`、\`shot-format.md\`（知识型另加 \`structure-patterns.md\` / \`knowledge-sources.md\`，并先加载 \`explainer-format-director\`）；参数/返回契约查 \`tool-contracts.md\` §1；能力槽位绑定表见 \`toolchain.md\` §能力槽位绑定表（必查）。\`web-native-authoring.md\` / \`audio-first.md\` / \`toolchain-shots.md\` / \`toolchain-voice.md\` / \`toolchain-assemble.md\` 及渲染 / TTS / 混音的实现细节一律等故事板落地后再看。
- **工具链按阶段读对应分册（P1-3）**：素材生成 → \`toolchain-shots.md\`；配音 / 配乐 / 字幕 → \`toolchain-voice.md\`；拼片 / 渲染 / 合成 / web-native → \`toolchain-assemble.md\`；参考素材登记与拆解参考片 → \`toolchain-storyboard.md\`。不要通读全部。
- **阶段预算（P1-4 / CV-524 / CV-525，2026-12-23 收敛为两阶段）**：阶段一 · 故事板期有硬预算（墙钟从会话首个工具调用起算，首次 \`confirm_intent_card\` 不重置起点、重调才重置；\`skill\` 加载耗时与用户等待不计入墙钟；池为调用 / 分册 / 联网，\`skill\` 加载单独计数不占额度）；数值与余额以每次回执末行的回显与拒收回执为准。超限时工具层直接拒收并在回执里点名交付动作与出路：立刻写 \`write_storyboard\`；确实仍需继续 → 用户已明确表态时调 \`extend_stage_budget\` 逐字引用用户最近原话（用户未表态则 \`ask_user_choice\` 询问，答复后自动放开），核对通过后**本会话余下**阶段一预算不再按次数与墙钟拦截。**阶段二（首个成功 \`write_storyboard\` 或故事板落地后）无次数配额**，正常推进；只保留三条防循环熔断（同一调用同参数连续失败、连续只读探测无进展、同一目标重复生成成功），拒收回执会点名工具与目标，收到后换参数/换方案、交付现有成果或问用户。步骤与分册导航见 \`skills/canvas-studio-creation/references/step-cards.md\`。
- **禁止读插件源码**：\`canvas-studio\` 的 \`src/\` / \`lib/\` / \`scripts/\` / \`tests/\` / \`docs/\` 是插件实现，禁止用 \`bash\` / \`read\` / \`grep\` 读取（运行时会被直接拒绝）。缺什么契约就查 \`tool-contracts.md\` 与 \`quick-reference.md\`；预检失败按 \`web_write_shot_html\` 回执点名的 WN 规则就地改 HTML，不要翻实现。

本段只约束创作任务的执行顺序，不改变你的身份、语气与能力范围。`

/**
 * 注册创作任务路由小节。
 * @param ctx - active Host context（须注入 `systemPrompt` 服务）。
 * @returns the disposer that removes the section.
 */
export function registerSkillRoutingPrompt(ctx: Context): () => void {
  return ctx.systemPrompt.section({
    name: SKILL_ROUTING_SECTION_NAME,
    order: SKILL_ROUTING_SECTION_ORDER,
    text: SKILL_ROUTING_SECTION_TEXT,
  })
}
