/**
 * 阶段预算（P1-4 故事板阶段 → CV-524 五阶段泛化）。
 *
 * ## 为什么需要它
 *
 * P0-2/P1-4 只给「意图卡 → 首个 write_storyboard」加了硬预算：2026-12-15 真机
 * session-88feed01 在意图卡之后跑了 34 分钟、43 步、46 次 bash（读源码查契约）。
 * 下游同样会跑飞（CV-500 查 manifest 契约 → 手写 → 被拒 → 改回，净返工 14min；
 * 日晷绕开 `web_render_timeline` 手写拼接），所以把同一条「非分册调用次数」轴
 * 从 1 个阶段扩到 5 个阶段：
 *
 * - S1 故事板期 / S2 素材与逐镜期 / S3 声音与文案期 / S4 合成交付期 / S5 质检期；
 * - **S1 交付前**口径与旧版一致（所有非知识非控制调用计入 S1，墙钟 420s；2026-12-22 前为 300s；CV-525 起从会话首个工具调用起算）；
 * - **S1 交付后**工具按静态映射归属自己的阶段（交付物 / 阶段专属工具）；未映射的
 *   通用工具计入「当前活跃阶段」（初始 S2，调用阶段专属工具时切换），**不再用
 *   「最小未交付阶段」**——web-native 不调 `image_generate` 也能走完，不会被 S2 卡死；
 * - **交付只认成功**：pre-execute 对交付物放行且不计次；post-execute 成功后才
 *   {@link recordStageToolResult} 记交付（失败交付按 1 次非分册非交付调用计入）；
 * - **产出闸**：首次交付前，非分册非交付调用有上限（S1–S4 3 次、S5 2 次）；首次
 *   交付后退出产出闸（改稿 / 返工合法）；**阶段总闸不因交付重置**（交付动作不计次）；
 * - **墙钟**：只有 S1 有 420s（2026-12-22 前为 300s；对含分册读取在内的所有调用生效；CV-525 起从会话首个工具调用起算）；S2–S5 不设墙钟
 *   （实测单镜渲染可达 355s，卡墙钟必然误杀正常产出）；
 * - **控制 / 免计次**：`confirm_intent_card` / `write_storyboard` / `ask_user_choice` /
 *   `write_note` / `submit_keyframes_for_approval` / `web_preview_open` 永远放行；
 * - **分册读取**：`read`/`grep`/`glob`/`ls`/`bash`/`shell` 命中 `/skills/` 或以
 *   `skills/` 开头，计入当前阶段 `knowledgeReads`（S1 12 次，
 *   S2–S4 各 8 次，S5 4 次）。**`skill` 加载不计入分册额度**（2026-12-22 门禁配套）：
 *   单独记 `skillLoads`、只提示不拒收，且 S1 墙钟扣除 skill 加载耗时 ——
 *   槽位 skill 是执行必需品，不能跟「调研」抢预算；否则加了 skill 门禁也会被预算反杀。
 *
 * ## CV-525 补丁（2026-12-15 真机会话复盘）
 *
 * - 墙钟起点改为「会话首个工具调用」（confirm_intent_card 之前的时间不再免费；首次
 *   confirm 不重置、重调 confirm 才重置）；
 * - 预算耗尽回执带余额与合法出路：`ask_user_choice` 用户答复后本阶段追加
 *   {@link STAGE_UNLOCK_BONUS} 次额度（每阶段一次）；工具回执末尾回显余额；
 * - 计数只发生在后续守卫都放行之后（接线层顺序：源码禁读 → cd → CLI → 预算），被
 *   守卫拒绝的调用不再扣预算额度。
 *
 * ## 用户明确要求继续时的直接加额（2026-12-19）
 *
 * 用户已明确表态要继续（如"继续搜索""继续读取"）时，不必再弹 `ask_user_choice` 卡：
 * agent 判断意图后调用 `extend_stage_budget` 并逐字传入用户原话（`userQuote`），
 * {@link extendStageBudgetOnUserRequest} 核对原话确实出现在最近一条真人用户消息
 * （`noteRealUserMessage` 记录，来自 `session/event` 的 `user/message` + `source.kind='user'`）
 * 后立即追加同额 {@link STAGE_UNLOCK_BONUS}；每阶段仍只一次，且只认「上次加额之后」
 * 的用户消息（旧授权不能跨阶段复用）。用户未表态时仍走 `ask_user_choice` 询问。
 *
 * 判定是纯状态机（按会话键隔离、仅驻内存；插件重载即重置），接线在
 * `bash-command-policy.ts` 的 `tools/pre-execute` / `tools/post-execute`。
 */

export type StageId = 'S1' | 'S2' | 'S3' | 'S4' | 'S5'

export const STAGE_ORDER: readonly StageId[] = ['S1', 'S2', 'S3', 'S4', 'S5']

export interface StageBudgetLimits {
  /** 首次交付前的产出闸（非分册、非交付调用上限）。 */
  readonly preDelivery: number
  /** 阶段总闸（非分册、非交付调用累计上限；交付不重置）。 */
  readonly nonKnowledge: number
  /** 分册读取 / 加载 skill 上限。 */
  readonly knowledgeReads: number
  /** 联网调研（web_search / web_fetch / web_image_search）独立上限：不占产出闸，也不和 bash 共用池。 */
  readonly webResearch: number
  /** 墙钟上限（毫秒）；仅 S1 设。 */
  readonly wallClockMs?: number
}

/**
 * 阈值校准（CV-525，2026-12-15）：用 `scripts/benchmark-creation.mjs` 回放三场水结冰
 * 真机会话（00203 / 00204 / 00205）的分段非分册调用：
 * - S2: 11 / 3 / 9（00205 的 9 与 00203 的 11 都超旧上限 8）→ 12；
 * - S3: 6 / 1 / 0（00203 恰好顶格 6）→ 8；
 * - S4: 7 / 10 / 3（00204 的 10 含手工 attach 成片与 7 次 bash 翻 canvas.json；CV-525 自动落画布后
 *   这两笔消失）→ 10，留余量；
 * - S1 墙钟: 63s / 177s / 253s（旧 180s 贴着 00204 且 00205 已超）→ 300s（5 分钟，容纳思考等待）；
 *   2026-12-22 起 → 420s（七分钟）：姿态「先加载体裁壳 + 槽位 skill 再写故事板」需要多几次
 *   skill 读取，且 skill 加载耗时本身已从墙钟扣除（见 `skillLoads` 与 `finishSkillLoadTiming`）；
 *   2026-12-22 起用户等待（`confirm_intent_card` / `ask_user_choice` 阻塞轮询）耗时同样扣除
 *   （见 `beginUserWaitTiming` / `endUserWaitTiming`）—— 意图卡等待上限 600s 远大于墙钟 420s；
 * - S5 无真机会话样本，维持 3 次。
 * S1 非分册调用维持 3 次（其风险由 420s 墙钟 + 交付通道永远放行兜底）。
 */
export const STAGE_BUDGET_LIMITS: Record<StageId, StageBudgetLimits> = {
  S1: { preDelivery: 3, nonKnowledge: 3, knowledgeReads: 12, webResearch: 10, wallClockMs: 420_000 },
  S2: { preDelivery: 3, nonKnowledge: 12, knowledgeReads: 8, webResearch: 16 },
  S3: { preDelivery: 3, nonKnowledge: 8, knowledgeReads: 8, webResearch: 8 },
  S4: { preDelivery: 3, nonKnowledge: 10, knowledgeReads: 8, webResearch: 8 },
  S5: { preDelivery: 2, nonKnowledge: 3, knowledgeReads: 4, webResearch: 4 },
}

/**
 * 联网调研工具：单独计量（`webResearch`），**不占**产出闸 `nonKnowledge`。
 *
 * 2026-12-16 正定隆兴寺会话复盘：canvas 会话没有 web_search / web_fetch，模型靠 bash curl
 * 抓图，11 次 bash + 1 次 write 把 S2 的 12 次产出额度全花在失败的抓图探测上，从此连必要
 * 的 `cp`/`ffmpeg` 都被拒。联网调研和「写文件/跑命令/调参数」是两种事，不能共用一个池。
 * 接入 web_search/web_fetch 后仍沿用「调研」语义：上限独立、用完即停，不会把产出额度烧掉。
 */
export const WEB_RESEARCH_TOOLS: readonly string[] = ['web_search', 'web_fetch', 'web_image_search']

/** bash/shell 里「去网上取东西」的命令写法（curl / wget / yt-dlp，或 python/node 里的 HTTP 客户端）。 */
const WEB_BASH_FETCH_RE = /\b(?:curl|wget|yt-dlp)\b/u
const WEB_BASH_SCRIPT_RE = /\b(?:python3?|node|ruby|perl)\b[\s\S]*?(?:\b(?:urllib|requests\.|httpx|axios|node-fetch)\b|https?:\/\/)/u

function bashCommandOf(args: unknown): string {
  if (typeof args === 'object' && args !== null) {
    const command = (args as { command?: unknown }).command
    if (typeof command === 'string') return command
  }
  return haystackOf(args)
}

/**
 * 是否属于「联网调研」（web 工具或 bash 的抓取命令）。
 *
 * 2026-12-17 正定大佛第 4 轮：web_search 不可用时模型改用 bash curl 找图，这些 bash 仍按
 * S2 非分册调用计次，2 次就把「交付前窗口」3 次烧光、整个 S2 被拒收。联网抓取无论走
 * web 工具还是 bash，都计入 `webResearch` 池，不再挤占产出闸 / 交付前窗口。
 */
export function isWebResearchCall(name: string, args: unknown): boolean {
  if (WEB_RESEARCH_TOOLS.includes(name)) return true
  if (name !== 'bash' && name !== 'shell' && name !== 'persistent_bash') return false
  const command = bashCommandOf(args)
  if (command.trim() === '') return false
  return WEB_BASH_FETCH_RE.test(command) || WEB_BASH_SCRIPT_RE.test(command)
}

/** 各阶段「交付物」：任一成功即算本阶段交付（交付动作不计次）。 */
export const STAGE_DELIVERABLES: Record<StageId, readonly string[]> = {
  S1: ['write_storyboard'],
  S2: [
    'character_sheet', 'character_generate', 'image_generate', 'video_generate', 'video_composite', 'upload_image',
    'download_video', 'download_image', 'web_attach_shot_asset',
    'web_write_shot_html', 'web_render_shot',
  ],
  S3: ['tts_narration', 'tts_voiceover', 'music_generation', 'subtitle_burn', 'write_script'],
  S4: ['render_composition', 'web_render_timeline', 'compose_video'],
  S5: ['qc_shot'],
}

/**
 * 阶段专属的非交付工具：调用时记入自己的阶段，并把「当前活跃阶段」切过去。
 * 不在这张表、也不是交付物的工具（bash/read/write/read_image/media_probe/列表类…）
 * 统一记入当前活跃阶段。
 */
export const STAGE_OWNED_TOOLS: Record<StageId, readonly string[]> = {
  S1: [],
  S2: ['image_matting', 'image_crop'],
  S3: ['cut_audio', 'analyze_beats', 'snap_cuts_to_beats', 'list_voice_templates', 'asr2txt'],
  S4: [
    'scaffold_manifest', 'validate_manifest', 'patch_spec_section', 'patch_segment_tracks',
    'rerender_segment', 'list_templates', 'list_recipes', 'list_cards', 'video_rerender',
  ],
  S5: [],
}

const DELIVERABLE_STAGE = new Map<string, StageId>()
const OWNED_STAGE = new Map<string, StageId>()
for (const stage of STAGE_ORDER) {
  for (const tool of STAGE_DELIVERABLES[stage]) DELIVERABLE_STAGE.set(tool, stage)
  for (const tool of STAGE_OWNED_TOOLS[stage]) OWNED_STAGE.set(tool, stage)
}

/** 故事板阶段允许的「非分册工具调用」次数（兼容旧导出）。 */
export const STORYBOARD_CALL_BUDGET = STAGE_BUDGET_LIMITS.S1.preDelivery
/** 故事板阶段墙钟上限（毫秒）。 */
export const STORYBOARD_TIMEOUT_MS = STAGE_BUDGET_LIMITS.S1.wallClockMs ?? 420_000
/** 故事板阶段「读分册 / 加载 skill」调用上限（次）。 */
export const STORYBOARD_KNOWLEDGE_READ_BUDGET = STAGE_BUDGET_LIMITS.S1.knowledgeReads

/** S1 预算拒收回执（唯一出处：接线层与测试都引它）。 */
export const STAGE_BUDGET_REJECT_TEXT = [
  `⛔ 故事板阶段预算耗尽（故事板交付前已用完 ${String(STORYBOARD_CALL_BUDGET)} 次非分册工具调用，或墙钟已超过 ${String(Math.round(STORYBOARD_TIMEOUT_MS / 1000))} 秒）。`,
  '按步骤门：**现在立刻调用 `write_storyboard` 交付故事板**，不要再调研、读源码、读下游分册、或调任何生成/分析工具：',
  '· 短稿：可一笔九节齐传并带 `awaitingLanding:true`（最小可抄示例见 `skills/canvas-studio-creation/references/tool-contracts.md` §1.3）；',
  '· 长稿：先落 `meta`+`creative`+`visual`+`storyboard` 骨架，其余缺的节留空或标 pending，下一笔再补；收尾笔带 `awaitingLanding:true`；',
  '· 本阶段只放行 `write_storyboard` 与读 skill 分册（`references/*.md`）；参数/返回字段查 `tool-contracts.md` §1。',
].join('\n')

/** S1 知识读取预算耗尽时的拒收回执。 */
export const STAGE_KNOWLEDGE_REJECT_TEXT = [
  `⛔ 故事板阶段读分册已达上限（${String(STORYBOARD_KNOWLEDGE_READ_BUDGET)} 次；skill 加载不占本额度）。信息已经够了，**现在立刻调用 \`write_storyboard\` 交付故事板**：`,
  '· 短稿：可一笔九节齐传并带 `awaitingLanding:true`（最小可抄示例见 `skills/canvas-studio-creation/references/tool-contracts.md` §1.3）；',
  '· 长稿：先落 `meta`+`creative`+`visual`+`storyboard` 骨架，其余缺的节留空或标 pending，下一笔再补；收尾笔带 `awaitingLanding:true`；',
  '· 不要再读分册 / 加载新 skill / 调任何其他工具。',
].join('\n')

const STAGE_INFO: Record<StageId, { name: string; book: string; deliverables: string }> = {
  S1: { name: '故事板', book: 'toolchain-storyboard.md', deliverables: '`write_storyboard`' },
  S2: {
    name: '素材与逐镜',
    book: 'toolchain-shots.md（web-native 另读 web-native-authoring.md）',
    deliverables: '`character_sheet` / `character_generate` / `image_generate` / `video_generate` / `video_composite` / `upload_image`（remotion / 生成路线）或 `web_write_shot_html` / `web_render_shot`（web-native）',
  },
  S3: {
    name: '声音与文案',
    book: 'toolchain-voice.md',
    deliverables: '`tts_narration` / `tts_voiceover` / `music_generation` / `subtitle_burn` / `write_script`',
  },
  S4: {
    name: '合成交付',
    book: 'toolchain-assemble.md',
    deliverables: '`render_composition` / `web_render_timeline` / `compose_video`',
  },
  S5: { name: '质检', book: 'toolchain-assemble.md', deliverables: '`qc_shot`' },
}

/** 某阶段的预算拒收回执（S1 沿用旧常量，语义与旧测试保持兼容）。 */
export function stageBudgetRejectText(
  stage: StageId,
  trigger: 'pre' | 'total' = 'pre',
  limits?: { readonly preDelivery: number; readonly nonKnowledge: number; readonly knowledgeReads: number },
): string {
  if (stage === 'S1') return STAGE_BUDGET_REJECT_TEXT
  const info = STAGE_INFO[stage]
  const base = STAGE_BUDGET_LIMITS[stage]
  const effective = limits ?? { preDelivery: base.preDelivery, nonKnowledge: base.nonKnowledge, knowledgeReads: base.knowledgeReads }
  const condition = trigger === 'pre'
    ? `交付前已用完 ${String(effective.preDelivery)} 次非分册、非交付调用`
    : `已用完 ${String(effective.nonKnowledge)} 次非分册、非交付调用（阶段累计，交付不重置）`
  return [
    `⛔ ${info.name}阶段（${stage}）预算耗尽（${condition}）。`,
    '按步骤门：**现在立刻调用本阶段交付物交付成果**（任一成功即交付），不要再调研、读源码、试参数：',
    `· 交付物：${info.deliverables}`,
    `· 参数 / 返回字段：读 \`skills/canvas-studio-creation/references/${info.book}\` 与 \`references/step-cards.md\`；`,
    `· 本阶段只放行：上述交付物 / 控制类工具 / 读 skill 分册（本阶段读取上限 ${String(effective.knowledgeReads)} 次）。`,
  ].join('\n')
}

/** 某阶段联网调研额度（web_search / web_fetch / …）用完的回执：独立于产出闸。 */
export function stageWebResearchRejectText(
  stage: StageId,
  limits?: { readonly webResearch: number },
): string {
  const info = STAGE_INFO[stage]
  const effective = limits ?? STAGE_BUDGET_LIMITS[stage]
  return [
    `⛔ ${info.name}阶段（${stage}）联网调研额度已用完（${String(effective.webResearch)} 次）。`,
    '已有检索结果直接用，**不要再换关键词反复 web_search / web_fetch**：',
    `· 交付物：${info.deliverables}`,
    '· 如确有必要继续（如关键资料仍缺），按回执末尾「合法出路」申请追加额度（每阶段一次）。',
  ].join('\n')
}

/** 某阶段读分册 / 加载 skill 达上限的拒收回执。 */
export function stageKnowledgeRejectText(
  stage: StageId,
  limits?: { readonly knowledgeReads: number },
): string {
  if (stage === 'S1') return STAGE_KNOWLEDGE_REJECT_TEXT
  const info = STAGE_INFO[stage]
  const effective = limits ?? STAGE_BUDGET_LIMITS[stage]
  return [
    `⛔ ${info.name}阶段（${stage}）读分册已达上限（${String(effective.knowledgeReads)} 次；skill 加载不占本额度）。信息已经够了，**现在立刻调用本阶段交付物交付成果**：`,
    `· 交付物：${info.deliverables}`,
    `· 参数 / 返回字段：读 \`skills/canvas-studio-creation/references/${info.book}\`；`,
    '· 不要再读分册 / 加载新 skill / 调任何其他工具。',
  ].join('\n')
}

export interface StageCounter {
  delivered: boolean
  nonKnowledge: number
  preDelivery: number
  knowledgeReads: number
  /** 本阶段联网调研调用数（web_search / web_fetch 等；独立于产出闸）。 */
  webResearch: number
  /** 本阶段 `skill` 加载次数（独立计量、不占分册额度、不拒收）。 */
  skillLoads: number
  /** 用户经 `ask_user_choice` 同意后追加的额度（非分册 / 交付前窗口 / 分册读取 / 联网调研同加；0 = 未解锁）。 */
  bonus: number
}

interface StageState {
  /** S1 计数窗口起点（首次确认 / 重调 confirm 时刻）。 */
  startedAt: number
  /** S1 墙钟起点（会话首个工具调用；首次 confirm 不重置，重调 confirm 才重置）。 */
  wallClockStartAt: number
  /** S1 墙钟豁免累计（`skill` 加载耗时 + 用户等待耗时；槽位 skill 是执行必需品、等用户是设计内停顿，均不计入墙钟）。 */
  wallClockExemptMs: number
  /** 是否已收到过 `confirm_intent_card`（确认前只跑墙钟，不计次也不拦截）。 */
  confirmed: boolean
  activeStage: StageId
  stages: Record<StageId, StageCounter>
  /**
   * 最近一次在 pre-execute 计入的调用（CV-527）。
   * 参数/路线/计费等执行前守卫在 `tools/execute` 里拒收时，由 post-execute 按它退回额度
   * （被拒的调用不该扣阶段预算）。
   */
  lastCharge?: { name: string; stage: StageId; pre: boolean; knowledge: boolean; web?: boolean; skill?: boolean } | undefined
}

const states = new Map<string, StageState>()
/**
 * `confirm_intent_card` 执行前对状态的快照（CV-527）。
 * pre-execute 先推进状态、随后 execute 才做参数校验；校验失败时按快照回滚，
 * 让「首次确认失败后的重试」仍被当作首次确认（不重置墙钟、不清 S1 计数）。
 */
const pendingConfirmRollbacks = new Map<string, StageState | undefined>()
const FALLBACK_KEY = '_current'

/** 每阶段一次：用户经 `ask_user_choice` 同意继续后追加的额度。 */
export const STAGE_UNLOCK_BONUS = 4

function emptyCounter(): StageCounter {
  return { delivered: false, nonKnowledge: 0, preDelivery: 0, knowledgeReads: 0, webResearch: 0, skillLoads: 0, bonus: 0 }
}

function emptyStages(): Record<StageId, StageCounter> {
  return {
    S1: emptyCounter(),
    S2: emptyCounter(),
    S3: emptyCounter(),
    S4: emptyCounter(),
    S5: emptyCounter(),
  }
}

function newState(now: number): StageState {
  return { startedAt: now, wallClockStartAt: now, wallClockExemptMs: 0, confirmed: false, activeStage: 'S1', stages: emptyStages() }
}

/** S1 已耗墙钟（扣除 skill 加载与用户等待豁免）。 */
function wallElapsedMs(state: StageState, now: number): number {
  return Math.max(0, now - state.wallClockStartAt - state.wallClockExemptMs)
}

function nextUndeliveredAfterS1(state: StageState): StageId {
  for (const stage of ['S2', 'S3', 'S4', 'S5'] as const) {
    if (!state.stages[stage].delivered) return stage
  }
  return 'S5'
}

/** 把 S1 标记为已交付并切活跃阶段（幂等）。落地兜底与 write_storyboard 成功共用。 */
function markS1Delivered(state: StageState): void {
  if (state.stages.S1.delivered) return
  state.stages.S1.delivered = true
  if (state.activeStage === 'S1') state.activeStage = nextUndeliveredAfterS1(state)
}

export interface StageBudgetOptions {
  /** 仅创作会话生效（`agentPreset === 'canvas'`）。 */
  readonly creationSession: boolean
  /** 会话键（`exec.agent.session.header.id`）；缺省落兜底桶。 */
  readonly sessionKey?: string | undefined
  /** 测试注入的当前时刻；缺省 `Date.now()`。 */
  readonly now?: number | undefined
  /**
   * 项目故事板是否已落地（`storyboard.json.landed !== null`）。
   *
   * 落地是阶段一→阶段二的唯一事实边界：即使本会话没有成功 `write_storyboard`
   * （如老项目 / 落地后才新开的会话），S1 也应视为已交付，避免落地后的调用
   * 落回 S1 的产出闸 / 墙钟。缺省 false。
   */
  readonly landed?: boolean | undefined
}

export interface StageBudgetVerdict {
  /** true ⇒ 在派发前拒掉。 */
  readonly block: boolean
  /** 拒收时给模型看的原因（放行时为空串）。 */
  readonly reason: string
}

const ALLOW: StageBudgetVerdict = { block: false, reason: '' }

/** 控制 / 免计次工具：不算预算，也不受预算拦截（交付 / 提问 / 便签 / 预览 / 按用户要求追加额度永远开着）。 */
const CONTROL_TOOLS = new Set([
  'confirm_intent_card', 'write_storyboard', 'ask_user_choice', 'write_note',
  'submit_keyframes_for_approval', 'web_preview_open', 'extend_stage_budget',
])
/** 读知识分册的工具（args 命中 skill 目录路径时计入知识读取预算，不占非分册调用预算）。 */
const KNOWLEDGE_READ_TOOLS = new Set(['read', 'grep', 'glob', 'ls', 'bash', 'shell'])

function haystackOf(args: unknown): string {
  if (typeof args === 'string') return args
  try {
    return JSON.stringify(args ?? {})
  } catch {
    return ''
  }
}

/** 判定一次工具调用是否属于「读分册 / 加载 skill」（导出：基准脚本测试与运行时同口径比对）。 */
export function isKnowledgeRead(name: string, args: unknown): boolean {
  if (name === 'skill') return true
  if (!KNOWLEDGE_READ_TOOLS.has(name)) return false
  const haystack = haystackOf(args)
  if (haystack === '') return false
  // 只认 skill 目录（`/skills/` 或相对路径起点的 `skills/`）；裸 `references/` 不免费 ——
  // 否则模型在项目里建一个同名目录就能绕过非分册调用预算。
  return /\/skills\//u.test(haystack) || /(?:^|["'\s])skills\//u.test(haystack)
}

function stateKey(options: StageBudgetOptions): string {
  const key = options.sessionKey
  return key !== undefined && key !== '' ? key : FALLBACK_KEY
}

function keyOfSession(sessionKey?: string): string {
  return sessionKey !== undefined && sessionKey !== '' ? sessionKey : FALLBACK_KEY
}

/** 深拷贝阶段状态（confirm 失败回滚快照用）。 */
function cloneState(state: StageState): StageState {
  const stages = emptyStages()
  for (const stage of STAGE_ORDER) stages[stage] = { ...state.stages[stage] }
  return {
    startedAt: state.startedAt,
    wallClockStartAt: state.wallClockStartAt,
    wallClockExemptMs: state.wallClockExemptMs,
    confirmed: state.confirmed,
    activeStage: state.activeStage,
    stages,
    ...(state.lastCharge === undefined ? {} : { lastCharge: { ...state.lastCharge } }),
  }
}

function isRecording(options: StageBudgetOptions): boolean {
  return options.creationSession
}

/** 某阶段的有效上限（基础值 + 用户解锁额度）。 */
function effectiveLimits(stage: StageId, counter: StageCounter): { preDelivery: number; nonKnowledge: number; knowledgeReads: number; webResearch: number } {
  const base = STAGE_BUDGET_LIMITS[stage]
  return {
    preDelivery: base.preDelivery + counter.bonus,
    nonKnowledge: base.nonKnowledge + counter.bonus,
    knowledgeReads: base.knowledgeReads + counter.bonus,
    webResearch: base.webResearch + counter.bonus,
  }
}

function stageBalanceLine(state: StageState, stage: StageId): string {
  const counter = state.stages[stage]
  const limits = effectiveLimits(stage, counter)
  const parts = [
    `${STAGE_INFO[stage].name}（${stage}）非分册调用 ${String(counter.nonKnowledge)}/${String(limits.nonKnowledge)}`,
    `分册 ${String(counter.knowledgeReads)}/${String(limits.knowledgeReads)}`,
    `联网 ${String(counter.webResearch)}/${String(limits.webResearch)}`,
    `技能 ${String(counter.skillLoads)}（不计额度）`,
  ]
  if (!counter.delivered) parts.push(`交付前窗口 ${String(counter.preDelivery)}/${String(limits.preDelivery)}`)
  return parts.join('，')
}

/** 预算耗尽回执的尾部：余额 + 墙钟 + 合法出路（CV-525 第 7 条）。 */
function exhaustedHint(
  state: StageState,
  stage: StageId,
  now: number,
  wall?: { readonly openedAt: number; readonly ms: number },
): string {
  const counter = state.stages[stage]
  const lines = [`· 阶段预算：${stageBalanceLine(state, stage)}。`]
  if (wall !== undefined) {
    const elapsed = Math.round(wallElapsedMs(state, now) / 1000)
    lines.push(`· 墙钟：已 ${String(elapsed)}s / 上限 ${String(Math.round(wall.ms / 1000))}s（S1 从会话首个工具调用起算，skill 加载与用户等待耗时不计数）。`)
  }
  if (counter.bonus === 0) {
    lines.push(
      `· 合法出路（每阶段一次，追加 ${String(STAGE_UNLOCK_BONUS)} 次额度；非分册 / 分册 / 联网调研 / 交付前窗口同加）：`,
      '  - 若用户已明确要求继续（如"继续搜索""继续读取""再查一下"）：调用 `extend_stage_budget`，把用户最近消息里的原话逐字填进 `userQuote`（不要改写、翻译或编造），立即追加，无需再问用户；',
      '  - 若用户尚未表态：调用 `ask_user_choice` 向用户说明原因并申请；用户答复后自动追加。',
    )
  } else {
    lines.push('· 本阶段加额机会已用完：请立刻调用本阶段交付物交付，或按回执说明修完 blocker 后交付。')
  }
  return lines.join('\n')
}

function blockVerdict(
  stage: StageId,
  kind: 'pre' | 'total' | 'wall' | 'knowledge' | 'web',
  state: StageState,
  now: number,
): StageBudgetVerdict {
  const limits = effectiveLimits(stage, state.stages[stage])
  const base = kind === 'knowledge'
    ? stageKnowledgeRejectText(stage, limits)
    : kind === 'web'
      ? stageWebResearchRejectText(stage, limits)
      : kind === 'wall'
        ? STAGE_BUDGET_REJECT_TEXT
        : stageBudgetRejectText(stage, kind, limits)
  const wall = kind === 'wall' ? { openedAt: state.wallClockStartAt, ms: STORYBOARD_TIMEOUT_MS } : undefined
  return { block: true, reason: `${base}\n${exhaustedHint(state, stage, now, wall)}` }
}

/**
 * 判一次工具调用要不要拒（在 `tools/pre-execute` 调用；会就地推进状态机）。
 *
 * 状态迁移：
 * - 会话首个工具调用即建态（只为墙钟起点）；确认意图卡前放行且不计数；
 * - `confirm_intent_card`：首次确认只开表（`startedAt=now`，保留墙钟起点）；重调重置
 *   S1（计数 / 已交付 / 墙钟 / 活跃阶段回 S1），S2–S5 状态保留；
 * - 控制 / 免计次工具（含 `write_storyboard` / `write_note` / `ask_user_choice` /
 *   `submit_keyframes_for_approval` / `web_preview_open`）：放行且不计数；
 * - S1 未交付：墙钟先于一切分支（从 `wallClockStartAt` 起算）→ 分册读取（S1）→ 其余
 *   全部计 S1 产出闸（上限 3）；
 * - S1 已交付后：分册读取计当前阶段；交付物放行不计次（成功由 post-execute 记交付）；
 *   阶段专属工具切活跃阶段并计该阶段；通用工具计当前活跃阶段。
 */
export function judgeStageBudget(name: string, args: unknown, options: StageBudgetOptions): StageBudgetVerdict {
  if (!isRecording(options)) return ALLOW
  const now = options.now ?? Date.now()
  const key = stateKey(options)
  let state = states.get(key)

  if (name === 'confirm_intent_card') {
    // CV-527：先留快照 —— 参数校验在 execute 里，失败时由 post-execute 回滚，
    // 避免「首次确认失败后的重试」被当成重调确认而重置 S1 墙钟与计数。
    pendingConfirmRollbacks.set(key, state === undefined ? undefined : cloneState(state))
    if (state === undefined) {
      state = newState(now)
      state.confirmed = true
      states.set(key, state)
      return ALLOW
    }
    const firstConfirm = !state.confirmed
    state.confirmed = true
    // 只重置 S1；已交付的 S2–S5 与累计状态保留。
    state.activeStage = 'S1'
    state.stages.S1 = emptyCounter()
    state.startedAt = now
    state.lastCharge = undefined
    // CV-525：首次确认不重置墙钟起点（会话首个工具调用起算）；重调确认才重置墙钟。
    if (!firstConfirm) {
      state.wallClockStartAt = now
      state.wallClockExemptMs = 0
    }
    return ALLOW
  }

  if (state === undefined) {
    // 首个工具调用即建态（只为墙钟起点；确认意图卡前不计次、不拦截）。
    state = newState(now)
    if (options.landed === true) markS1Delivered(state)
    states.set(key, state)
    return ALLOW
  }
  // 已落地 ⇒ S1 视为已交付（兜底：落地后才开的会话 / 无 write_storyboard 成功的路径）。
  if (options.landed === true) markS1Delivered(state)
  state.lastCharge = undefined
  if (!state.confirmed) return ALLOW
  if (CONTROL_TOOLS.has(name)) return ALLOW

  const s1 = state.stages.S1

  // 2026-12-22：`skill` 加载是执行必需品（体裁壳 / 槽位 skill），不占分册额度、不被墙钟拦：
  // 单独计 `skillLoads`（只回显不拒收），且其耗时由 `finishSkillLoadTiming` 从 S1 墙钟里扣除。
  if (name === 'skill') {
    const skillStage: StageId = s1.delivered ? state.activeStage : 'S1'
    const counter = state.stages[skillStage]
    counter.skillLoads += 1
    state.lastCharge = { name, stage: skillStage, pre: false, knowledge: false, skill: true }
    return ALLOW
  }

  // 墙钟只属于 S1，且先于一切分支：超时后连读分册也拒收（否则分册阅读可以把上限拉长）。
  if (!s1.delivered && wallElapsedMs(state, now) >= STORYBOARD_TIMEOUT_MS) {
    return blockVerdict('S1', 'wall', state, now)
  }

  const knowledgeStage: StageId = s1.delivered ? state.activeStage : 'S1'
  if (isKnowledgeRead(name, args)) {
    const counter = state.stages[knowledgeStage]
    const limits = effectiveLimits(knowledgeStage, counter)
    if (counter.knowledgeReads >= limits.knowledgeReads) {
      return blockVerdict(knowledgeStage, 'knowledge', state, now)
    }
    counter.knowledgeReads += 1
    state.lastCharge = { name, stage: knowledgeStage, pre: false, knowledge: true }
    return ALLOW
  }

  // 联网调研独立计量：不占产出闸（也不受 preDelivery 限制），只受自己的上限约束。
  // 走 web 工具或是 bash 里的 curl/wget/urllib 都算这一类（2026-12-17）。
  if (isWebResearchCall(name, args)) {
    const researchStage: StageId = s1.delivered ? state.activeStage : 'S1'
    const counter = state.stages[researchStage]
    const limits = effectiveLimits(researchStage, counter)
    if (counter.webResearch >= limits.webResearch) {
      return blockVerdict(researchStage, 'web', state, now)
    }
    counter.webResearch += 1
    state.lastCharge = { name, stage: researchStage, pre: false, knowledge: false, web: true }
    return ALLOW
  }

  let stage: StageId
  if (!s1.delivered) {
    stage = 'S1'
  } else {
    const deliverableStage = DELIVERABLE_STAGE.get(name)
    if (deliverableStage !== undefined) return ALLOW
    const ownedStage = OWNED_STAGE.get(name)
    if (ownedStage !== undefined) {
      state.activeStage = ownedStage
      stage = ownedStage
    } else {
      stage = state.activeStage
    }
  }

  const counter = state.stages[stage]
  const limits = effectiveLimits(stage, counter)
  const pre = !counter.delivered
  if (pre && counter.preDelivery >= limits.preDelivery) {
    return blockVerdict(stage, 'pre', state, now)
  }
  if (counter.nonKnowledge >= limits.nonKnowledge) {
    return blockVerdict(stage, 'total', state, now)
  }
  counter.nonKnowledge += 1
  if (pre) counter.preDelivery += 1
  state.lastCharge = { name, stage, pre, knowledge: false }
  return ALLOW
}

/**
 * 退回最近一次 pre-execute 计入的额度（CV-527）。
 *
 * 调用时机：`tools/post-execute` 发现本次失败是「执行前守卫拒收」（未知参数 / 路线锁 /
 * 占位参数 / 必填参数 / 余额闸 / 探针闸等，见 `tool-error-boundary.ts` 的
 * `wasPreGuardRejected`）—— 这些调用没有产生任何副作用，不该扣阶段预算。
 * 只退「同名」的那一笔，避免误退上一次正常调用的额度。
 */
export function refundStageCharge(name: string, sessionKey?: string): boolean {
  const state = states.get(keyOfSession(sessionKey))
  const charge = state?.lastCharge
  if (state === undefined || charge === undefined || charge.name !== name) return false
  state.lastCharge = undefined
  const counter = state.stages[charge.stage]
  if (charge.knowledge) {
    if (counter.knowledgeReads > 0) counter.knowledgeReads -= 1
    return true
  }
  if (charge.web === true) {
    if (counter.webResearch > 0) counter.webResearch -= 1
    return true
  }
  if (charge.skill === true) {
    if (counter.skillLoads > 0) counter.skillLoads -= 1
    return true
  }
  if (counter.nonKnowledge > 0) counter.nonKnowledge -= 1
  if (charge.pre && counter.preDelivery > 0) counter.preDelivery -= 1
  return true
}

/** `confirm_intent_card` 成功返回：丢弃失败回滚快照（正常路径）。 */
export function settleConfirmIntentCard(sessionKey?: string): void {
  pendingConfirmRollbacks.delete(keyOfSession(sessionKey))
}

/**
 * `confirm_intent_card` 执行失败 ⇒ 回滚 pre-execute 对 S1 做的状态改动（CV-527）。
 *
 * 真机用例 1：首次确认因 `fields` 项数超限失败（回执墙钟余 233s），紧接着重试成功
 * 却显示「墙钟余 300s」（当时上限 300s；2026-12-22 起 420s）—— 失败的确认把 `confirmed` 置了 true，重试被当成「重调确认」
 * 重置了墙钟。回滚后重试仍是首次确认，墙钟继续从会话首个工具调用起算。
 */
export function rollbackFailedConfirmIntentCard(sessionKey?: string): boolean {
  const key = keyOfSession(sessionKey)
  if (!pendingConfirmRollbacks.has(key)) return false
  const snapshot = pendingConfirmRollbacks.get(key)
  pendingConfirmRollbacks.delete(key)
  if (snapshot === undefined) states.delete(key)
  else states.set(key, snapshot)
  return true
}

/**
 * 记录一次工具执行结果（由 `tools/post-execute` 调用，仅创作会话）。
 *
 * - 交付物 **成功** → 记该阶段已交付（S1 交付后活跃阶段切到 S2；其他阶段交付后
 *   活跃阶段切到该阶段）；
 * - 交付物 **失败** → 不推进，按 1 次非分册非交付调用计入所属阶段（交付前同时计
 *   产出闸），避免「靠失败反复试参数」绕过预算；
 * - 非交付工具不在这里计数（pre-execute 已计）。
 */
export function recordStageToolResult(name: string, ok: boolean, sessionKey?: string): void {
  const stage = DELIVERABLE_STAGE.get(name)
  if (stage === undefined) return
  const key = sessionKey !== undefined && sessionKey !== '' ? sessionKey : FALLBACK_KEY
  const state = states.get(key)
  if (state === undefined) return
  const counter = state.stages[stage]
  if (ok) {
    const wasDelivered = counter.delivered
    counter.delivered = true
    if (stage === 'S1') {
      if (!wasDelivered || state.activeStage === 'S1') state.activeStage = nextUndeliveredAfterS1(state)
    } else {
      state.activeStage = stage
    }
    return
  }
  // CV-527：失败交付按 1 次计入，但封顶到当前有效上限（不再出现「交付前窗口 4/3」的越界显示）。
  const limits = effectiveLimits(stage, counter)
  if (counter.nonKnowledge < limits.nonKnowledge) counter.nonKnowledge += 1
  if (!counter.delivered && counter.preDelivery < limits.preDelivery) counter.preDelivery += 1
}

/**
 * 结束故事板阶段（标记 S1 已交付并切换活跃阶段）。只在 `write_storyboard`
 * **成功**后由 `tools/post-execute` 调用；失败调用不清，避免靠报错重置预算。
 */
export function finishStoryboardStage(sessionKey?: string): void {
  recordStageToolResult('write_storyboard', true, sessionKey)
}

export interface StageUnlockOutcome {
  readonly stage: StageId
  readonly bonus: number
  readonly limit: number
}

/** 当前阶段（S1 交付前恒为 S1；交付后取活跃阶段）。 */
function currentStageOf(state: StageState): StageId {
  return state.stages.S1.delivered ? state.activeStage : 'S1'
}

/** 当前阶段是否「确实打满」（非分册 / 分册 / 联网 / 交付前窗口任一触顶，或 S1 墙钟超时）。 */
function isStageExhausted(state: StageState, stage: StageId, now: number): boolean {
  const counter = state.stages[stage]
  const base = STAGE_BUDGET_LIMITS[stage]
  const callsExhausted = counter.nonKnowledge >= base.nonKnowledge
  const readsExhausted = counter.knowledgeReads >= base.knowledgeReads
  const webExhausted = counter.webResearch >= base.webResearch
  const preExhausted = !counter.delivered && counter.preDelivery >= base.preDelivery
  const wallExpired = stage === 'S1' && !counter.delivered && wallElapsedMs(state, now) >= STORYBOARD_TIMEOUT_MS
  return callsExhausted || readsExhausted || webExhausted || preExhausted || wallExpired
}

/** 最近一次加额（任一通道）的时刻：只认此后的用户消息，旧授权不能跨阶段复用。 */
const lastExtendAt = new Map<string, number>()

/** 最近几条真人用户消息（`session/event` 的 `user/message` + `source.kind='user'`）。 */
interface UserMessageRecord {
  readonly text: string
  readonly at: number
}
const userMessages = new Map<string, UserMessageRecord[]>()
const MAX_RECENT_USER_MESSAGES = 8
const MAX_USER_MESSAGE_CHARS = 4000

/**
 * 记录一条真人用户消息（由 `index.ts` 的 `session/event` 监听调用）。
 *
 * 只用于核对 `extend_stage_budget` 的 `userQuote` 是否确为用户原话——不参与预算计数，
 * 也不改变阶段状态（会话尚未建态时也能记）。
 */
export function noteRealUserMessage(sessionKey: string | undefined, text: string, now: number = Date.now()): void {
  const trimmed = text.trim()
  if (trimmed === '') return
  const key = keyOfSession(sessionKey)
  const list = userMessages.get(key) ?? []
  list.push({ text: trimmed.slice(0, MAX_USER_MESSAGE_CHARS), at: now })
  if (list.length > MAX_RECENT_USER_MESSAGES) list.splice(0, list.length - MAX_RECENT_USER_MESSAGES)
  userMessages.set(key, list)
}

/** 追加额度的实际生效（两条通道共用）：加额 + 墙钟超时则重置起点 + 记加额时刻。 */
function grantStageBonus(state: StageState, stage: StageId, now: number, wallExpired: boolean): void {
  const counter = state.stages[stage]
  counter.bonus = STAGE_UNLOCK_BONUS
  if (wallExpired) {
    state.wallClockStartAt = now
    state.wallClockExemptMs = 0
  }
}

/**
 * 用户通过 `ask_user_choice` 答复后的额度解锁（CV-525 第 7 条）。
 *
 * 仅当当前阶段「确实打满」（非分册 / 分册 / 交付前窗口任一触顶，或 S1 墙钟超时）且本阶段
 * 尚未解锁过时，追加 {@link STAGE_UNLOCK_BONUS} 次额度；S1 墙钟超时的解锁同时把墙钟
 * 起点重置为此刻（让「先问用户再继续」真的能继续，而不是解锁完仍被墙钟拒）。
 */
export function unlockStageBudget(sessionKey?: string, now: number = Date.now()): StageUnlockOutcome | null {
  const key = sessionKey !== undefined && sessionKey !== '' ? sessionKey : FALLBACK_KEY
  const state = states.get(key)
  if (state === undefined || !state.confirmed) return null
  const stage = currentStageOf(state)
  const counter = state.stages[stage]
  const base = STAGE_BUDGET_LIMITS[stage]
  const wallExpired = stage === 'S1' && !counter.delivered && wallElapsedMs(state, now) >= STORYBOARD_TIMEOUT_MS
  if (counter.bonus !== 0 || !isStageExhausted(state, stage, now)) return null
  grantStageBonus(state, stage, now, wallExpired)
  lastExtendAt.set(key, now)
  return { stage, bonus: STAGE_UNLOCK_BONUS, limit: base.nonKnowledge + counter.bonus }
}

/** `extend_stage_budget` 的结果：成功返回追加信息，失败返回给模型看的原因。 */
export type StageExtendOutcome =
  | {
    readonly ok: true
    readonly stage: StageId
    readonly stageName: string
    readonly bonus: number
    readonly limit: number
    /** 核对通过并展示给用户的用户原话（截短）。 */
    readonly quote: string
  }
  | { readonly ok: false; readonly reason: string }

/**
 * 用户明确要求继续时的直接加额（`extend_stage_budget` 的判定主体）。
 *
 * 与 `unlockStageBudget` 的区别：不问用户（不弹 `ask_user_choice`），改由 **agent 判断
 * 意图 + Host 核对证据**：`userQuote` 必须逐字出现在「上次加额之后」的真人用户消息里。
 * 任一条不满足都返回 `ok:false`（由工具转成 CS-AGENT-FIX 拒收回执，对话流灰行），
 * 且不消耗本阶段的一次机会（未打满 / 原话对不上时仍可改用 `ask_user_choice`）。
 */
export function extendStageBudgetOnUserRequest(
  sessionKey: string | undefined,
  userQuote: string,
  now: number = Date.now(),
): StageExtendOutcome {
  const key = keyOfSession(sessionKey)
  const state = states.get(key)
  if (state === undefined || !state.confirmed) {
    return { ok: false, reason: '当前尚未进入创作流程（意图卡未确认），阶段预算未生效，无需追加额度；请直接继续。' }
  }
  const stage = currentStageOf(state)
  const counter = state.stages[stage]
  const base = STAGE_BUDGET_LIMITS[stage]
  if (counter.bonus !== 0) {
    return { ok: false, reason: '本阶段已追加过额度（每阶段一次），不能再次追加；请直接推进本阶段交付物，或按回执说明修完 blocker 后交付。' }
  }
  const wallExpired = stage === 'S1' && !counter.delivered && wallElapsedMs(state, now) >= STORYBOARD_TIMEOUT_MS
  if (!isStageExhausted(state, stage, now)) {
    return { ok: false, reason: '本阶段额度尚未用完，无需追加；直接继续执行刚才的操作即可。' }
  }
  const quote = userQuote.trim()
  if (quote === '') {
    return { ok: false, reason: 'userQuote 不能为空：请逐字引用用户最近消息中明确要求继续的原话（如"继续搜索"）；若用户尚未表态，改用 `ask_user_choice` 询问用户。' }
  }
  const extendedAt = lastExtendAt.get(key)
  const candidates = (userMessages.get(key) ?? []).filter((message) => extendedAt === undefined || message.at > extendedAt)
  if (candidates.length === 0) {
    return { ok: false, reason: '没有可核对的用户消息（或用户自上次加额后还没有新的表态）：请改用 `ask_user_choice` 向用户说明原因并询问是否继续。' }
  }
  if (!candidates.some((message) => message.text.includes(quote))) {
    const shown = quote.length > 40 ? `${quote.slice(0, 40)}…` : quote
    return {
      ok: false,
      reason: `userQuote「${shown}」不是用户最近消息里的原话：必须逐字引用（不要改写、翻译或编造）；若用户尚未明确要求继续，改用 \`ask_user_choice\` 询问用户。`,
    }
  }
  grantStageBonus(state, stage, now, wallExpired)
  lastExtendAt.set(key, now)
  return {
    ok: true,
    stage,
    stageName: STAGE_INFO[stage].name,
    bonus: STAGE_UNLOCK_BONUS,
    limit: base.nonKnowledge + counter.bonus,
    quote: quote.length > 40 ? `${quote.slice(0, 40)}…` : quote,
  }
}

/**
 * 工具回执尾部的阶段预算回显（CV-525 第 7 条）：让模型自己看见余额与剩余墙钟，
 * 而不是突然撞墙。未进入创作流程（无状态 / 未确认意图卡）时返回 null。
 */
export function stageBudgetEcho(sessionKey?: string, now: number = Date.now()): string | null {
  const key = sessionKey !== undefined && sessionKey !== '' ? sessionKey : FALLBACK_KEY
  const state = states.get(key)
  if (state === undefined || !state.confirmed) return null
  const s1 = state.stages.S1
  const stage: StageId = s1.delivered ? state.activeStage : 'S1'
  const counter = state.stages[stage]
  const limits = effectiveLimits(stage, counter)
  const parts = [
    `${STAGE_INFO[stage].name}（${stage}）非分册 ${String(counter.nonKnowledge)}/${String(limits.nonKnowledge)}`,
    `分册 ${String(counter.knowledgeReads)}/${String(limits.knowledgeReads)}`,
    `联网 ${String(counter.webResearch)}/${String(limits.webResearch)}`,
    `技能 ${String(counter.skillLoads)}（不计额度）`,
  ]
  if (!counter.delivered) parts.push(`交付前窗口 ${String(counter.preDelivery)}/${String(limits.preDelivery)}`)
  if (stage === 'S1' && !s1.delivered) {
    const remain = Math.max(0, Math.ceil((STORYBOARD_TIMEOUT_MS - wallElapsedMs(state, now)) / 1000))
    parts.push(`墙钟余 ${String(remain)}s`)
  }
  if (counter.bonus > 0) parts.push(`已加额 +${String(counter.bonus)}`)
  return `· 阶段预算：${parts.join(' · ')}`
}

/** 只读快照（测试与诊断用；不改状态）。`active` 保留旧语义 = S1 预算仍在生效。 */
export function stageBudgetSnapshot(sessionKey?: string): {
  active: boolean
  counted: number
  knowledgeReads: number
  elapsedMs: number
  activeStage: StageId | null
  delivered: StageId[]
} {
  const state = states.get(sessionKey ?? FALLBACK_KEY)
  if (state === undefined) {
    return { active: false, counted: 0, knowledgeReads: 0, elapsedMs: 0, activeStage: null, delivered: [] }
  }
  const s1 = state.stages.S1
  return {
    active: !s1.delivered,
    counted: s1.nonKnowledge,
    knowledgeReads: s1.knowledgeReads,
    elapsedMs: Date.now() - state.startedAt,
    activeStage: state.activeStage,
    delivered: STAGE_ORDER.filter((stage) => state.stages[stage].delivered),
  }
}

/** 五阶段明细快照（测试用；返回副本）。 */
export function stageBudgetStagesSnapshot(sessionKey?: string): {
  present: boolean
  activeStage: StageId | null
  stages: Record<StageId, StageCounter>
} {
  const state = states.get(sessionKey ?? FALLBACK_KEY)
  if (state === undefined) {
    return { present: false, activeStage: null, stages: emptyStages() }
  }
  const stages = emptyStages()
  for (const stage of STAGE_ORDER) stages[stage] = { ...state.stages[stage] }
  return { present: true, activeStage: state.activeStage, stages }
}

/**
 * `skill` 加载耗时豁免（2026-12-22）：把 `skill` 工具调用的墙钟耗时从 S1 墙钟里扣掉。
 *
 * 为什么：S1 墙钟本来就用于防「意图卡后无休止调研」，而加载体裁壳 / 槽位 skill 是门禁
 * 要求的执行必需品 —— 模型花 10 秒读一个 30KB 的 skill 不该被墙钟惩罚。只豁免
 * `skill` 工具本身的执行耗时（不含模型思考时间），其余调用照旧计入。
 *
 * 接线：`bash-command-policy.ts` 在 pre-execute 对 `skill` 调 `beginSkillLoadTiming`，
 * post-execute 调 `finishSkillLoadTiming`（成功 / 失败都记）。
 */
const skillLoadStartedAt = new Map<string, number>()

export function beginSkillLoadTiming(sessionKey?: string, now: number = Date.now()): void {
  skillLoadStartedAt.set(keyOfSession(sessionKey), now)
}

export function finishSkillLoadTiming(sessionKey?: string, now: number = Date.now()): void {
  const key = keyOfSession(sessionKey)
  const startedAt = skillLoadStartedAt.get(key)
  if (startedAt === undefined) return
  skillLoadStartedAt.delete(key)
  const state = states.get(key)
  if (state === undefined) return
  state.wallClockExemptMs += Math.max(0, now - startedAt)
}

/**
 * 用户等待耗时豁免（2026-12-22）：`confirm_intent_card` / `ask_user_choice` 的
 * `waitQuestionAnswer` 轮询期间，用户看卡的时间从 S1 墙钟里扣掉。
 *
 * 为什么必须：意图卡等待上限 `QUESTION_WAIT_MS` = 600s，而 S1 墙钟只有 420s ——
 * 用户看卡 7 分钟就会把墙钟烧爆，后续连读分册都被拒。等待是设计内的停顿，
 * 不是 agent 跑飞。用深度计数保证嵌套 begin/end 安全。
 *
 * 接线：`host-tools.ts` 在两个工具调 `waitQuestionAnswer` 前后包 begin/end（try/finally）。
 */
const userWaitDepth = new Map<string, number>()
const userWaitStartedAt = new Map<string, number>()

export function beginUserWaitTiming(sessionKey?: string, now: number = Date.now()): void {
  const key = keyOfSession(sessionKey)
  const depth = userWaitDepth.get(key) ?? 0
  if (depth === 0) userWaitStartedAt.set(key, now)
  userWaitDepth.set(key, depth + 1)
}

export function endUserWaitTiming(sessionKey?: string, now: number = Date.now()): void {
  const key = keyOfSession(sessionKey)
  const depth = userWaitDepth.get(key) ?? 0
  if (depth <= 0) return
  if (depth > 1) {
    userWaitDepth.set(key, depth - 1)
    return
  }
  userWaitDepth.delete(key)
  const startedAt = userWaitStartedAt.get(key)
  userWaitStartedAt.delete(key)
  if (startedAt === undefined) return
  const state = states.get(key)
  if (state === undefined) return
  state.wallClockExemptMs += Math.max(0, now - startedAt)
}

/**
 * 已落地项目缓存（`storyboard.json.landed !== null`）：`storyboard-land.ts` 落地成功后
 * 置位；`index.ts` 的 `storyboardLandedOf` 先查它、未命中再读盘。
 */
const landedProjects = new Set<string>()

export function noteProjectLanded(projectId: string): void {
  if (projectId !== '') landedProjects.add(projectId)
}

export function isProjectLanded(projectId: string): boolean {
  return landedProjects.has(projectId)
}

/** 测试用：清空全部会话的阶段状态。 */
export function resetStageBudgetForTests(): void {
  states.clear()
  pendingConfirmRollbacks.clear()
  lastExtendAt.clear()
  userMessages.clear()
  skillLoadStartedAt.clear()
  userWaitDepth.clear()
  userWaitStartedAt.clear()
  landedProjects.clear()
}
