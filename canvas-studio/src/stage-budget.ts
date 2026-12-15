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
 * - **S1 交付前**口径与旧版完全一致（所有非知识非控制调用计入 S1，墙钟 180s）；
 * - **S1 交付后**工具按静态映射归属自己的阶段（交付物 / 阶段专属工具）；未映射的
 *   通用工具计入「当前活跃阶段」（初始 S2，调用阶段专属工具时切换），**不再用
 *   「最小未交付阶段」**——web-native 不调 `image_generate` 也能走完，不会被 S2 卡死；
 * - **交付只认成功**：pre-execute 对交付物放行且不计次；post-execute 成功后才
 *   {@link recordStageToolResult} 记交付（失败交付按 1 次非分册非交付调用计入）；
 * - **产出闸**：首次交付前，非分册非交付调用有上限（S1–S4 3 次、S5 2 次）；首次
 *   交付后退出产出闸（改稿 / 返工合法）；**阶段总闸不因交付重置**（交付动作不计次）；
 * - **墙钟**：只有 S1 有 180s（对含分册读取在内的所有调用生效）；S2–S5 不设墙钟
 *   （实测单镜渲染可达 355s，卡墙钟必然误杀正常产出）；
 * - **控制 / 免计次**：`confirm_intent_card` / `write_storyboard` / `ask_user_choice` /
 *   `write_note` / `submit_keyframes_for_approval` / `web_preview_open` 永远放行；
 * - **分册读取**：`read`/`grep`/`glob`/`ls`/`bash`/`shell` 命中 `/skills/` 或以
 *   `skills/` 开头，以及 `skill` 工具本身，计入当前阶段 `knowledgeReads`（S1 12 次，
 *   S2–S4 各 8 次，S5 4 次）。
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
  /** 墙钟上限（毫秒）；仅 S1 设。 */
  readonly wallClockMs?: number
}

export const STAGE_BUDGET_LIMITS: Record<StageId, StageBudgetLimits> = {
  S1: { preDelivery: 3, nonKnowledge: 3, knowledgeReads: 12, wallClockMs: 180_000 },
  S2: { preDelivery: 3, nonKnowledge: 8, knowledgeReads: 8 },
  S3: { preDelivery: 3, nonKnowledge: 6, knowledgeReads: 8 },
  S4: { preDelivery: 3, nonKnowledge: 8, knowledgeReads: 8 },
  S5: { preDelivery: 2, nonKnowledge: 3, knowledgeReads: 4 },
}

/** 各阶段「交付物」：任一成功即算本阶段交付（交付动作不计次）。 */
export const STAGE_DELIVERABLES: Record<StageId, readonly string[]> = {
  S1: ['write_storyboard'],
  S2: [
    'character_sheet', 'character_generate', 'image_generate', 'video_composite', 'upload_image',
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
export const STORYBOARD_TIMEOUT_MS = STAGE_BUDGET_LIMITS.S1.wallClockMs ?? 180_000
/** 故事板阶段「读分册 / 加载 skill」调用上限（次）。 */
export const STORYBOARD_KNOWLEDGE_READ_BUDGET = STAGE_BUDGET_LIMITS.S1.knowledgeReads

/** S1 预算拒收回执（唯一出处：接线层与测试都引它）。 */
export const STAGE_BUDGET_REJECT_TEXT = [
  '⛔ 故事板阶段预算耗尽（意图卡之后已用完 3 次非分册工具调用，或已超过 180 秒）。',
  '按步骤门：**现在立刻调用 `write_storyboard` 交付故事板**，不要再调研、读源码、读下游分册、或调任何生成/分析工具：',
  '· 放手跑短稿：一笔九节齐传并带 `awaitingLanding:true`（最小可抄示例见 `skills/canvas-studio-creation/references/tool-contracts.md` §1.3）；',
  '· 逐步确认：先落 `meta`+`creative`+`visual`+`storyboard` 骨架，其余缺的节留空或标 pending，下一笔再补；',
  '· 本阶段只放行 `write_storyboard` 与读 skill 分册（`references/*.md`）；参数/返回字段查 `tool-contracts.md` §1。',
].join('\n')

/** S1 知识读取预算耗尽时的拒收回执。 */
export const STAGE_KNOWLEDGE_REJECT_TEXT = [
  `⛔ 故事板阶段读分册 / 加载 skill 已达上限（${String(STORYBOARD_KNOWLEDGE_READ_BUDGET)} 次）。信息已经够了，**现在立刻调用 \`write_storyboard\` 交付故事板**：`,
  '· 放手跑短稿：一笔九节齐传并带 `awaitingLanding:true`（最小可抄示例见 `skills/canvas-studio-creation/references/tool-contracts.md` §1.3）；',
  '· 逐步确认：先落 `meta`+`creative`+`visual`+`storyboard` 骨架，其余缺的节留空或标 pending，下一笔再补；',
  '· 不要再读分册 / 加载新 skill / 调任何其他工具。',
].join('\n')

const STAGE_INFO: Record<StageId, { name: string; book: string; deliverables: string }> = {
  S1: { name: '故事板', book: 'toolchain-storyboard.md', deliverables: '`write_storyboard`' },
  S2: {
    name: '素材与逐镜',
    book: 'toolchain-shots.md（web-native 另读 web-native-authoring.md）',
    deliverables: '`character_sheet` / `character_generate` / `image_generate` / `video_composite` / `upload_image`（remotion）或 `web_write_shot_html` / `web_render_shot`（web-native）',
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
export function stageBudgetRejectText(stage: StageId, trigger: 'pre' | 'total' = 'pre'): string {
  if (stage === 'S1') return STAGE_BUDGET_REJECT_TEXT
  const info = STAGE_INFO[stage]
  const limits = STAGE_BUDGET_LIMITS[stage]
  const condition = trigger === 'pre'
    ? `交付前已用完 ${String(limits.preDelivery)} 次非分册、非交付调用`
    : `已用完 ${String(limits.nonKnowledge)} 次非分册、非交付调用（阶段累计，交付不重置）`
  return [
    `⛔ ${info.name}阶段（${stage}）预算耗尽（${condition}）。`,
    '按步骤门：**现在立刻调用本阶段交付物交付成果**（任一成功即交付），不要再调研、读源码、试参数：',
    `· 交付物：${info.deliverables}`,
    `· 参数 / 返回字段：读 \`skills/canvas-studio-creation/references/${info.book}\` 与 \`references/step-cards.md\`；`,
    `· 本阶段只放行：上述交付物 / 控制类工具 / 读 skill 分册（本阶段读取上限 ${String(limits.knowledgeReads)} 次）。`,
  ].join('\n')
}

/** 某阶段读分册 / 加载 skill 达上限的拒收回执。 */
export function stageKnowledgeRejectText(stage: StageId): string {
  if (stage === 'S1') return STAGE_KNOWLEDGE_REJECT_TEXT
  const info = STAGE_INFO[stage]
  const limits = STAGE_BUDGET_LIMITS[stage]
  return [
    `⛔ ${info.name}阶段（${stage}）读分册 / 加载 skill 已达上限（${String(limits.knowledgeReads)} 次）。信息已经够了，**现在立刻调用本阶段交付物交付成果**：`,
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
}

interface StageState {
  startedAt: number
  activeStage: StageId
  stages: Record<StageId, StageCounter>
}

const states = new Map<string, StageState>()
const FALLBACK_KEY = '_current'

function emptyStages(): Record<StageId, StageCounter> {
  return {
    S1: { delivered: false, nonKnowledge: 0, preDelivery: 0, knowledgeReads: 0 },
    S2: { delivered: false, nonKnowledge: 0, preDelivery: 0, knowledgeReads: 0 },
    S3: { delivered: false, nonKnowledge: 0, preDelivery: 0, knowledgeReads: 0 },
    S4: { delivered: false, nonKnowledge: 0, preDelivery: 0, knowledgeReads: 0 },
    S5: { delivered: false, nonKnowledge: 0, preDelivery: 0, knowledgeReads: 0 },
  }
}

function nextUndeliveredAfterS1(state: StageState): StageId {
  for (const stage of ['S2', 'S3', 'S4', 'S5'] as const) {
    if (!state.stages[stage].delivered) return stage
  }
  return 'S5'
}

export interface StageBudgetOptions {
  /** 仅创作会话生效（`agentPreset === 'canvas'`）。 */
  readonly creationSession: boolean
  /** 会话键（`exec.agent.session.header.id`）；缺省落兜底桶。 */
  readonly sessionKey?: string | undefined
  /** 测试注入的当前时刻；缺省 `Date.now()`。 */
  readonly now?: number | undefined
}

export interface StageBudgetVerdict {
  /** true ⇒ 在派发前拒掉。 */
  readonly block: boolean
  /** 拒收时给模型看的原因（放行时为空串）。 */
  readonly reason: string
}

const ALLOW: StageBudgetVerdict = { block: false, reason: '' }

/** 控制 / 免计次工具：不算预算，也不受预算拦截（交付 / 提问 / 便签 / 预览通道永远开着）。 */
const CONTROL_TOOLS = new Set([
  'confirm_intent_card', 'write_storyboard', 'ask_user_choice', 'write_note',
  'submit_keyframes_for_approval', 'web_preview_open',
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

function isKnowledgeRead(name: string, args: unknown): boolean {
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

function isRecording(options: StageBudgetOptions): boolean {
  return options.creationSession
}

/**
 * 判一次工具调用要不要拒（在 `tools/pre-execute` 调用；会就地推进状态机）。
 *
 * 状态迁移：
 * - `confirm_intent_card`：进入/重置 S1（`startedAt=now`, S1 计数归零、交付态清空、
 *   `activeStage='S1'`），S2–S5 状态保留；
 * - 控制 / 免计次工具（含 `write_storyboard` / `write_note` / `ask_user_choice` /
 *   `submit_keyframes_for_approval` / `web_preview_open`）：放行且不计数；
 * - S1 未交付：墙钟先于一切分支 → 分册读取（S1）→ 其余全部计 S1 产出闸（上限 3）；
 * - S1 已交付后：分册读取计当前阶段；交付物放行不计次（成功由 post-execute 记交付）；
 *   阶段专属工具切活跃阶段并计该阶段；通用工具计当前活跃阶段。
 */
export function judgeStageBudget(name: string, args: unknown, options: StageBudgetOptions): StageBudgetVerdict {
  if (!isRecording(options)) return ALLOW
  const now = options.now ?? Date.now()
  const key = stateKey(options)

  if (name === 'confirm_intent_card') {
    const existing = states.get(key)
    if (existing === undefined) {
      const state: StageState = { startedAt: now, activeStage: 'S1', stages: emptyStages() }
      states.set(key, state)
      return ALLOW
    }
    // 只重置 S1；已交付的 S2–S5 与累计状态保留。
    existing.startedAt = now
    existing.activeStage = 'S1'
    existing.stages.S1 = { delivered: false, nonKnowledge: 0, preDelivery: 0, knowledgeReads: 0 }
    return ALLOW
  }

  const state = states.get(key)
  if (state === undefined) return ALLOW
  if (CONTROL_TOOLS.has(name)) return ALLOW

  const s1 = state.stages.S1

  // 墙钟只属于 S1，且先于一切分支：超时后连读分册也拒收（否则 12 次分册阅读
  // 可以把 180s 上限拉长）。
  if (!s1.delivered && now - state.startedAt >= STORYBOARD_TIMEOUT_MS) {
    return { block: true, reason: STAGE_BUDGET_REJECT_TEXT }
  }

  const knowledgeStage: StageId = s1.delivered ? state.activeStage : 'S1'
  if (isKnowledgeRead(name, args)) {
    const counter = state.stages[knowledgeStage]
    const limit = STAGE_BUDGET_LIMITS[knowledgeStage].knowledgeReads
    if (counter.knowledgeReads >= limit) {
      return { block: true, reason: stageKnowledgeRejectText(knowledgeStage) }
    }
    counter.knowledgeReads += 1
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
  const limits = STAGE_BUDGET_LIMITS[stage]
  const pre = !counter.delivered
  if (pre && counter.preDelivery >= limits.preDelivery) {
    return { block: true, reason: stageBudgetRejectText(stage, 'pre') }
  }
  if (counter.nonKnowledge >= limits.nonKnowledge) {
    return { block: true, reason: stageBudgetRejectText(stage, 'total') }
  }
  counter.nonKnowledge += 1
  if (pre) counter.preDelivery += 1
  return ALLOW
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
  counter.nonKnowledge += 1
  if (!counter.delivered) counter.preDelivery += 1
}

/**
 * 结束故事板阶段（标记 S1 已交付并切换活跃阶段）。只在 `write_storyboard`
 * **成功**后由 `tools/post-execute` 调用；失败调用不清，避免靠报错重置预算。
 */
export function finishStoryboardStage(sessionKey?: string): void {
  recordStageToolResult('write_storyboard', true, sessionKey)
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

/** 测试用：清空全部会话的阶段状态。 */
export function resetStageBudgetForTests(): void {
  states.clear()
}
