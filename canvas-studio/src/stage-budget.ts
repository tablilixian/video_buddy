/**
 * 阶段预算状态机（2026-12-23 收敛：两阶段 + 三条熔断）。
 *
 * 数值、阈值、工具分类与路径正则全部在 `stage-budget-policy.ts`；本文件不出现额度
 * 数字字面量（`tests/stage-budget-policy-single-source.test.mjs` 扫描守卫）。
 *
 * ## 规则
 *
 * - **阶段一（故事板期）**：硬预算 —— 墙钟从会话首个工具调用起算（`skill` 加载与
 *   用户等待耗时扣除）；`skill` 加载单独计 `skillLoads`、不占额度不拒收；读分册 /
 *   联网调研 / 其余调用分池计次；控制类工具永远放行不计次。
 * - **阶段二（首个成功 `write_storyboard` 或项目已落地之后）**：**没有任何次数配额**，
 *   也不回显预算行。
 * - **全阶段三条熔断**（防死循环 / 重复烧钱，不是配额）：
 *   - F1 同一工具 + 同一规范化参数连续失败达阈值；
 *   - F2 连续只读/探测调用（期间无成功写入/生成/交付）达阈值；**授权后仍生效**（无进展空转不属于花钱额度）；
 *   - F3 同一昂贵工具 + 同一目标键成功达阈值。
 * - **授权**：`extend_stage_budget` 原话核对通过，或阶段一打满时 `ask_user_choice`
 *   答复 ⇒ `authorized = true`（本会话余下）：跳过阶段一全部配额与墙钟；三条熔断（含 F2）仍生效。
 *   不要重复追加。
 * - **用户动作**：真人用户消息 / 手动改画布（`noteUserCanvasAction`）清空三条熔断计数；
 *   不重置阶段一配额、不设 `authorized`。
 *
 * 判定是纯状态机（按会话键隔离、仅驻内存；插件重载即重置），接线在
 * `bash-command-policy.ts` 的 `tools/pre-execute` / `tools/post-execute`。
 */
import {
  STAGE_BUDGET_POLICY,
  argsHash,
  argsTextOf,
  isKnowledgeReadCall,
  isWebResearchCall,
  targetKeyOf,
} from './stage-budget-policy.js'

export type BudgetPhase = 'phase1' | 'phase2'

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
   * （如老项目 / 落地后才新开的会话），也应视为阶段二。缺省 false。
   */
  readonly landed?: boolean | undefined
  /**
   * F3 同目标计数的**内容令牌**（W3 强化 P1-1）：昂贵工具（`web_render_shot`）传入该镜
   * 源内容的摘要 ⇒ 计数键 = 目标 + 内容。改了镜页/数据/素材（内容变了）就是新目标，
   * 计次从 0 起（合法改稿不被熔断）；**同内容**反复渲仍按原阈值熔断。
   */
  readonly targetToken?: string | undefined
}

export interface StageBudgetVerdict {
  /** true ⇒ 在派发前拒掉。 */
  readonly block: boolean
  /** 拒收时给模型看的原因（放行时为空串）。 */
  readonly reason: string
}

const ALLOW: StageBudgetVerdict = { block: false, reason: '' }

const POLICY = STAGE_BUDGET_POLICY
const CONTROL_TOOLS = new Set(POLICY.tools.control)
const PROBE_TOOLS = new Set(POLICY.tools.probe)
const COST_TOOLS = new Set(POLICY.tools.cost)
const PROGRESS_TOOLS = new Set(POLICY.fuse.progressTools)
const RETRY_TOOLS = new Set(POLICY.fuse.retryTools)
const INPUT_ERROR_CODES = new Set(POLICY.fuse.inputErrorCodes)

interface Phase1Counters {
  calls: number
  knowledgeReads: number
  webResearch: number
  skillLoads: number
}

interface FuseState {
  /** 最近一次失败的参数哈希与连续失败计数（F1）。 */
  failHash?: string | undefined
  failStreak: number
  /** 连续只读/探测调用计数（F2）。 */
  probeStreak: number
  /** 同一昂贵工具 + 同一目标键的成功次数（F3；本用户窗口内累计）。 */
  targetSuccess: Record<string, number>
  /** 同一重/贵工具连续失败计数（F4 同工具连败熔断；成功或用户动作清零）。 */
  toolFailStreak: number
  /** 最近连续失败的工具名。 */
  failTool?: string | undefined
  /** 最近一次失败的错误码（回执点名用）。 */
  lastErrorCode?: string | undefined
}

type ChargeKind = 'calls' | 'knowledge' | 'web' | 'skill'

interface SessionBudgetState {
  createdAt: number
  startedAt: number
  phase: BudgetPhase
  confirmed: boolean
  authorized: boolean
  authorizedAt?: number | undefined
  lastUserActionAt?: number | undefined
  /** 墙钟起点（会话首个工具调用；首次 confirm 不重置，重调 confirm 才重置）。 */
  wallClockStartAt: number
  /** 墙钟豁免累计（`skill` 加载耗时 + 用户等待耗时）。 */
  wallClockExemptMs: number
  phase1: Phase1Counters
  fuse: FuseState
  /** 最近一次在 pre-execute 计入的阶段一额度（供执行前守卫拒收时退回）。 */
  lastCharge?: { readonly name: string; readonly kind: ChargeKind } | undefined
  /** 最近一次在 pre-execute 放行的调用（供回滚/清理标记）。 */
  lastAttempt?: {
    readonly name: string
    readonly hash: string
    /** F3：本次调用计入的目标键（含内容令牌；缺省 = 无令牌的旧键）。 */
    readonly targetKey?: string | undefined
  } | undefined
}

const states = new Map<string, SessionBudgetState>()
/**
 * `confirm_intent_card` 执行前对状态的快照（CV-527）。
 * 校验失败时按快照回滚，让「首次确认失败后的重试」仍被当作首次确认。
 */
const pendingConfirmRollbacks = new Map<string, SessionBudgetState | undefined>()
const FALLBACK_KEY = '_current'

function emptyPhase1(): Phase1Counters {
  return { calls: 0, knowledgeReads: 0, webResearch: 0, skillLoads: 0 }
}

function emptyFuse(): FuseState {
  return { failStreak: 0, probeStreak: 0, targetSuccess: {}, toolFailStreak: 0 }
}

function newState(now: number): SessionBudgetState {
  return {
    createdAt: now,
    startedAt: now,
    phase: 'phase1',
    confirmed: false,
    authorized: false,
    wallClockStartAt: now,
    wallClockExemptMs: 0,
    phase1: emptyPhase1(),
    fuse: emptyFuse(),
  }
}

function keyOfSession(sessionKey?: string): string {
  return sessionKey !== undefined && sessionKey !== '' ? sessionKey : FALLBACK_KEY
}

function stateKey(options: StageBudgetOptions): string {
  return keyOfSession(options.sessionKey)
}

function isRecording(options: StageBudgetOptions): boolean {
  return options.creationSession
}

function wallElapsedMs(state: SessionBudgetState, now: number): number {
  return Math.max(0, now - state.wallClockStartAt - state.wallClockExemptMs)
}

function markPhase2(state: SessionBudgetState): void {
  if (state.phase === 'phase2') return
  state.phase = 'phase2'
  state.lastCharge = undefined
}

function resetFuse(state: SessionBudgetState): void {
  state.fuse = emptyFuse()
}

/** 判定一次调用是否属于「读分册 / 加载 skill」（导出：基准脚本测试比对口径）。 */
export function isKnowledgeRead(name: string, args: unknown): boolean {
  return isKnowledgeReadCall(name, argsTextOf(args))
}

export { isWebResearchCall } from './stage-budget-policy.js'

function phase1Balance(state: SessionBudgetState, now: number): string {
  const limits = POLICY.phase1
  const counters = state.phase1
  const remain = Math.max(0, Math.ceil((limits.wallClockMs - wallElapsedMs(state, now)) / 1000))
  return [
    `故事板（S1）非分册 ${String(counters.calls)}/${String(limits.calls)}`,
    `分册 ${String(counters.knowledgeReads)}/${String(limits.knowledgeReads)}`,
    `联网 ${String(counters.webResearch)}/${String(limits.webResearch)}`,
    `技能 ${String(counters.skillLoads)}（不计额度）`,
    `墙钟余 ${String(remain)}s`,
  ].join(' · ')
}

function phaseLabel(state: SessionBudgetState): string {
  if (state.phase === 'phase2') return '当前阶段：阶段二（无次数配额；熔断仅防循环）'
  if (state.authorized) return '当前阶段：阶段一（已授权放开；熔断仍生效）'
  return '当前阶段：阶段一（故事板）'
}

function phase1RejectReason(state: SessionBudgetState, kind: 'wall' | 'calls' | 'knowledge' | 'web', now: number): string {
  const limits = POLICY.phase1
  const detail = kind === 'wall'
    ? `墙钟已超过 ${String(Math.round(limits.wallClockMs / 1000))} 秒`
    : kind === 'knowledge'
      ? `读分册已达上限 ${String(limits.knowledgeReads)} 次`
      : kind === 'web'
        ? `联网调研已达上限 ${String(limits.webResearch)} 次`
        : `已用完 ${String(limits.calls)} 次非分册工具调用`
  const lines = [
    `⛔ 故事板阶段预算耗尽（${detail}）。`,
    '按步骤门：**现在立刻调用 `write_storyboard` 交付故事板**，不要再调研、读分册、读源码或调任何生成/分析工具：',
  ]
  if (kind === 'knowledge' || kind === 'web') lines.push('· 现有所得已经够用：不要再读新分册 / 换关键词反复检索，先写故事板。')
  lines.push(
    '· 短稿：可一笔九节齐传并带 `awaitingLanding:true`（最小可抄示例见 `skills/canvas-studio-creation/references/tool-contracts.md` §1.3）；',
    '· 长稿：先落 `meta`+`creative`+`visual`+`storyboard` 骨架，其余缺的节留空或标 pending，下一笔再补；收尾笔带 `awaitingLanding:true`；',
    '· 确实仍需继续：若用户已明确要求继续，调 `extend_stage_budget` 并逐字引用用户最近消息里的原话（放开本会话余下的阶段一预算）；否则调 `ask_user_choice` 说明原因并问用户（用户答复后自动放开）。',
    `· 阶段预算：${phase1Balance(state, now)}`,
  )
  return lines.join('\n')
}

function fuseRejectReason(
  kind: 'sameArgs' | 'probeStreak' | 'sameTarget' | 'toolFail',
  tool: string,
  args: unknown,
  state: SessionBudgetState,
  target?: string,
  successes?: number,
): string {
  const fuse = POLICY.fuse
  if (kind === 'sameArgs') {
    const shown = argsTextOf(args).slice(0, 120)
    return [
      `⛔ 熔断（同参连续失败 ${String(fuse.sameArgsFailures)} 次）：${tool} ${shown}`,
      '· 不要重试同一调用；换参数/换方案、先交付已有成果，或 `ask_user_choice` 问用户。',
      `· ${phaseLabel(state)}`,
    ].join('\n')
  }
  if (kind === 'probeStreak') {
    return [
      `⛔ 熔断（连续 ${String(fuse.probeStreak)} 次只读/探测调用无产出）：最近 ${String(fuse.probeStreak)} 次都是探测、读取或命令，期间没有成功写入故事板/镜 HTML 或出片。`,
      '· 只有写故事板 / 写镜 HTML / 渲染出片算进展；读文档、TTS、挂素材、看预览不清零。先用一句话总结当前进度与卡点，再交付现有最好版本，或 `ask_user_choice` 问用户（继续/停止）。',
      `· ${phaseLabel(state)}`,
    ].join('\n')
  }
  if (kind === 'toolFail') {
    return [
      `⛔ 熔断（同一工具连续失败 ${String(fuse.toolFailStreak)} 次）：${tool}（最近错误码：${state.fuse.lastErrorCode ?? '未知'}）。`,
      '· 不要换参数反复重试同一个工具：先读上一条错误原文定位原因；烧字幕超时/整片失败改传 subtitles 给 web_render_timeline 一次烧，或降分辨率/裁短后再试一次；仍不通就向用户说明卡点。',
      '· 任意一次工具成功或用户新消息后计数清零。',
      `· ${phaseLabel(state)}`,
    ].join('\n')
  }
  return [
    `⛔ 熔断（同目标重复生成）：${tool} 对 ${target ?? '同一目标'} 已成功 ${String(successes ?? fuse.sameTargetSuccesses)} 次。`,
    '· 核对输入是否真的变了（例如 TTS 超窗应改稿或走预检），不要靠反复重试拟合参数；或交付现有版本 / `ask_user_choice` 问用户。',
    '· 镜页内容改过（HTML / data.json / 素材）会按新内容重新计次 —— 改稿重渲不会被这条拦；同内容反复渲先看 `web_preview_open` 三帧静帧或评审图。',
    `· ${phaseLabel(state)}`,
  ].join('\n')
}

function cloneState(state: SessionBudgetState): SessionBudgetState {
  return {
    ...state,
    phase1: { ...state.phase1 },
    fuse: { ...state.fuse, targetSuccess: { ...state.fuse.targetSuccess } },
    ...(state.lastCharge === undefined ? {} : { lastCharge: { ...state.lastCharge } }),
    ...(state.lastAttempt === undefined ? {} : { lastAttempt: { ...state.lastAttempt } }),
  }
}

/**
 * 判一次工具调用要不要拒（在 `tools/pre-execute` 调用；会就地推进状态机）。
 */
export function judgeStageBudget(name: string, args: unknown, options: StageBudgetOptions): StageBudgetVerdict {
  if (!isRecording(options)) return ALLOW
  const now = options.now ?? Date.now()
  const key = stateKey(options)
  let state = states.get(key)

  if (name === 'confirm_intent_card') {
    // CV-527：先留快照 —— 参数校验在 execute 里，失败时由 post-execute 回滚，
    // 避免「首次确认失败后的重试」被当成重调确认而重置墙钟与计数。
    pendingConfirmRollbacks.set(key, state === undefined ? undefined : cloneState(state))
    if (state === undefined) {
      state = newState(now)
      state.confirmed = true
      states.set(key, state)
      return ALLOW
    }
    const firstConfirm = !state.confirmed
    state.confirmed = true
    // 重调确认重置阶段一计数与墙钟；阶段二/授权态保留。
    state.phase1 = emptyPhase1()
    state.startedAt = now
    state.lastCharge = undefined
    state.lastAttempt = undefined
    if (!firstConfirm) {
      state.wallClockStartAt = now
      state.wallClockExemptMs = 0
    }
    return ALLOW
  }

  if (state === undefined) {
    // 首个工具调用即建态（墙钟起点；意图卡确认前不计次、不拦截）。
    state = newState(now)
    if (options.landed === true) markPhase2(state)
    states.set(key, state)
    return ALLOW
  }
  if (options.landed === true) markPhase2(state)
  state.lastCharge = undefined
  state.lastAttempt = undefined
  if (!state.confirmed) return ALLOW
  if (CONTROL_TOOLS.has(name)) return ALLOW

  const hash = argsHash(name, args)
  const fuse = state.fuse

  // F1：同参连续失败后再次同参调用 → 熔断。
  if (fuse.failHash === hash && fuse.failStreak >= POLICY.fuse.sameArgsFailures) {
    return { block: true, reason: fuseRejectReason('sameArgs', name, args, state) }
  }
  // F4：同一重/贵工具连续失败（含换参；入参类错误不计）→ 拒收并给替代路径。
  if (RETRY_TOOLS.has(name) && fuse.failTool === name && fuse.toolFailStreak >= POLICY.fuse.toolFailStreak) {
    return { block: true, reason: fuseRejectReason('toolFail', name, args, state) }
  }
  // F3：同一昂贵工具 + 同一目标键成功次数已达阈值 → 熔断。
  // W3 强化 P1-1：带内容令牌时计数键 = 目标 + 内容摘要 —— 改稿后重新计次，同内容照旧熔断。
  let costTarget: string | undefined
  if (COST_TOOLS.has(name)) {
    const baseTarget = targetKeyOf(name, args)
    const target = options.targetToken === undefined ? baseTarget : `${baseTarget}|c:${options.targetToken}`
    costTarget = target
    const successes = fuse.targetSuccess[target] ?? 0
    if (successes >= POLICY.fuse.sameTargetSuccesses) {
      return { block: true, reason: fuseRejectReason('sameTarget', name, args, state, baseTarget, successes) }
    }
  }
  // F2：连续只读/探测调用无产出（授权不豁免：授权只放配额与墙钟，不是允许空转）。
  const probe = PROBE_TOOLS.has(name)
  if (probe && fuse.probeStreak >= POLICY.fuse.probeStreak) {
    return { block: true, reason: fuseRejectReason('probeStreak', name, args, state) }
  }

  // `skill` 加载是执行必需品：不占额度、不拒收；墙钟耗时由 finishSkillLoadTiming 扣除。
  if (name === 'skill') {
    if (state.phase === 'phase1') {
      state.phase1.skillLoads += 1
      state.lastCharge = { name, kind: 'skill' }
    }
    state.lastAttempt = { name, hash }
    return ALLOW
  }

  // 阶段一滴配额；阶段二与已授权状态不扣任何次数。
  if (state.phase === 'phase1' && !state.authorized) {
    const limits = POLICY.phase1
    if (wallElapsedMs(state, now) >= limits.wallClockMs) {
      return { block: true, reason: phase1RejectReason(state, 'wall', now) }
    }
    if (isKnowledgeRead(name, args)) {
      if (state.phase1.knowledgeReads >= limits.knowledgeReads) {
        return { block: true, reason: phase1RejectReason(state, 'knowledge', now) }
      }
      state.phase1.knowledgeReads += 1
      state.lastCharge = { name, kind: 'knowledge' }
    } else if (isWebResearchCall(name, args)) {
      if (state.phase1.webResearch >= limits.webResearch) {
        return { block: true, reason: phase1RejectReason(state, 'web', now) }
      }
      state.phase1.webResearch += 1
      state.lastCharge = { name, kind: 'web' }
    } else {
      if (state.phase1.calls >= limits.calls) {
        return { block: true, reason: phase1RejectReason(state, 'calls', now) }
      }
      state.phase1.calls += 1
      state.lastCharge = { name, kind: 'calls' }
    }
  }
  state.lastAttempt = { name, hash, ...(costTarget === undefined ? {} : { targetKey: costTarget }) }
  return ALLOW
}

/**
 * 退回最近一次 pre-execute 计入的阶段一额度（CV-527）。
 * 调用时机：post-execute 发现本次失败是「执行前守卫拒收」——没有副作用，不该扣预算。
 */
export function refundStageCharge(name: string, sessionKey?: string): boolean {
  const state = states.get(keyOfSession(sessionKey))
  const charge = state?.lastCharge
  if (state === undefined || charge === undefined || charge.name !== name) return false
  state.lastCharge = undefined
  if (charge.kind === 'knowledge') {
    if (state.phase1.knowledgeReads > 0) state.phase1.knowledgeReads -= 1
    return true
  }
  if (charge.kind === 'web') {
    if (state.phase1.webResearch > 0) state.phase1.webResearch -= 1
    return true
  }
  if (charge.kind === 'skill') {
    if (state.phase1.skillLoads > 0) state.phase1.skillLoads -= 1
    return true
  }
  if (state.phase1.calls > 0) state.phase1.calls -= 1
  return true
}

/** 被守卫拒收的调用不进入熔断记账（清掉 pre-execute 留下的尝试标记）。 */
export function discardStageAttempt(name: string, sessionKey?: string): void {
  const state = states.get(keyOfSession(sessionKey))
  if (state?.lastAttempt !== undefined && state.lastAttempt.name === name) state.lastAttempt = undefined
}

/** `confirm_intent_card` 成功返回：丢弃失败回滚快照（正常路径）。 */
export function settleConfirmIntentCard(sessionKey?: string): void {
  pendingConfirmRollbacks.delete(keyOfSession(sessionKey))
}

/** `confirm_intent_card` 执行失败 ⇒ 回滚 pre-execute 对状态做的改动（CV-527）。 */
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
 * 记录一次工具执行结果（由 `tools/post-execute` 调用，仅创作会话；被守卫拒收的走
 * `refundStageCharge` + `discardStageAttempt`，不进入本函数）。
 *
 * - 成功：probe 工具 → F2 连击 +1；非 probe 且属 progressTools 白名单 → 清 F2 连击
 *   （只有写故事板/镜 HTML/出片算进展；其他成功如 TTS/挂素材/预览既不加也不清）；
 *   昂贵工具 → F3 该目标成功计数 +1；同参成功 → 清 F1 该哈希失败计数；任意成功清同工具连败。
 * - 失败：probe 失败也计 F2 连击；F1 该哈希连续失败 +1（换参从 1 重计）；
 *   retryTools 内重/贵工具连续失败（排除 inputErrorCodes 入参类错误）→ F4 同工具连败 +1。
 *
 * @param errorCode 本次失败的已登记错误码（post-execute 从 `result.error.info.code` 取；
 *   缺省视为非入参错误；仅用于 F4 入参类错误豁免）。
 */
export function recordToolOutcome(name: string, args: unknown, ok: boolean, sessionKey?: string, errorCode?: string): void {
  const state = states.get(keyOfSession(sessionKey))
  if (state === undefined) return
  const fuse = state.fuse
  const probe = PROBE_TOOLS.has(name)
  const hash = argsHash(name, args)
  // F3 计数键取 pre-execute 算好的那个（含内容令牌）；没有令牌时回落到旧键。
  const attemptedTarget = state.lastAttempt?.name === name ? state.lastAttempt.targetKey : undefined
  if (state.lastAttempt?.name === name) state.lastAttempt = undefined

  if (ok) {
    if (probe) fuse.probeStreak += 1
    else if (PROGRESS_TOOLS.has(name)) fuse.probeStreak = 0
    fuse.toolFailStreak = 0
    fuse.failTool = undefined
    fuse.lastErrorCode = undefined
    if (COST_TOOLS.has(name)) {
      const target = attemptedTarget ?? targetKeyOf(name, args)
      fuse.targetSuccess[target] = (fuse.targetSuccess[target] ?? 0) + 1
    }
    if (fuse.failHash === hash) {
      fuse.failHash = undefined
      fuse.failStreak = 0
    }
    return
  }
  if (probe) fuse.probeStreak += 1
  if (fuse.failHash === hash) fuse.failStreak += 1
  else {
    fuse.failHash = hash
    fuse.failStreak = 1
  }
  // F4：重/贵工具连续失败（同一工具）；入参类错误不计（模型换对参数即可，属正常试错）。
  const isInputError = errorCode !== undefined && INPUT_ERROR_CODES.has(errorCode)
  if (RETRY_TOOLS.has(name) && !isInputError) {
    if (fuse.failTool === name) fuse.toolFailStreak += 1
    else {
      fuse.failTool = name
      fuse.toolFailStreak = 1
    }
    fuse.lastErrorCode = errorCode
  }
}

/**
 * 标记阶段一已交付（`write_storyboard` **成功**后由 post-execute 调用，或项目已落地）。
 * 只切阶段，不重写阶段一计数。
 */
export function markStoryboardDelivered(sessionKey?: string): void {
  const state = states.get(keyOfSession(sessionKey))
  if (state !== undefined) markPhase2(state)
}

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
 * 同时清空三条熔断计数（新工作单），**不**重置阶段一配额、不设 `authorized`。
 */
export function noteRealUserMessage(sessionKey: string | undefined, text: string, now: number = Date.now()): void {
  const trimmed = text.trim()
  if (trimmed === '') return
  const key = keyOfSession(sessionKey)
  const list = userMessages.get(key) ?? []
  list.push({ text: trimmed.slice(0, MAX_USER_MESSAGE_CHARS), at: now })
  if (list.length > MAX_RECENT_USER_MESSAGES) list.splice(0, list.length - MAX_RECENT_USER_MESSAGES)
  userMessages.set(key, list)
  const state = states.get(key)
  if (state !== undefined) resetFuse(state)
}

/**
 * 用户手动改画布（客户端保存带 `editCause:'user'` + `sessionId`，路由 `ROUTE_CANVAS`
 * 校验后调用）：等同一条新用户消息 —— 清空三条熔断计数。
 * 不重置阶段一配额/墙钟、不设 `authorized`；查不到会话直接 no-op。
 */
export function noteUserCanvasAction(sessionKey: string | undefined, now: number = Date.now()): void {
  const state = states.get(keyOfSession(sessionKey))
  if (state === undefined) return
  state.lastUserActionAt = now
  resetFuse(state)
}

function isPhase1Exhausted(state: SessionBudgetState, now: number): boolean {
  const limits = POLICY.phase1
  return state.phase1.calls >= limits.calls
    || state.phase1.knowledgeReads >= limits.knowledgeReads
    || state.phase1.webResearch >= limits.webResearch
    || wallElapsedMs(state, now) >= limits.wallClockMs
}

/**
 * `ask_user_choice` 成功答复后的授权：仅当处于阶段一且确实打满（任一池触顶或墙钟超时）
 * 时置 `authorized`（本会话余下放开）。普通提问不产生授权副作用。
 * @returns 本次调用是否**新**授权。
 */
export function authorizeStageBudgetIfStuck(sessionKey?: string, now: number = Date.now()): boolean {
  const state = states.get(keyOfSession(sessionKey))
  if (state === undefined || !state.confirmed || state.authorized || state.phase !== 'phase1') return false
  if (!isPhase1Exhausted(state, now)) return false
  state.authorized = true
  state.authorizedAt = now
  state.fuse.probeStreak = 0
  return true
}

/** `extend_stage_budget` 的结果。 */
export type StageExtendOutcome =
  | {
    readonly ok: true
    readonly alreadyAuthorized: boolean
    readonly phase: BudgetPhase
    readonly quote: string
  }
  | { readonly ok: false; readonly reason: string }

/**
 * 用户明确要求继续 / 放开预算时的授权（`extend_stage_budget` 的判定主体）。
 *
 * `userQuote` 必须逐字出现在最近记录的真人用户消息里；核对通过即置 `authorized`
 * （本会话余下，跳过阶段一配额与墙钟；三条熔断含 F2 仍生效）。不再要求「已打满」
 * （允许预付授权），已授权后重复调用返回 `alreadyAuthorized`（成功语义，不当作拒收）。
 */
export function extendStageBudgetOnUserRequest(
  sessionKey: string | undefined,
  userQuote: string,
  now: number = Date.now(),
): StageExtendOutcome {
  const key = keyOfSession(sessionKey)
  const state = states.get(key)
  if (state === undefined || !state.confirmed) {
    return { ok: false, reason: '当前尚未进入创作流程（意图卡未确认），阶段预算未生效，无需放开；请直接继续。' }
  }
  const quote = userQuote.trim()
  const shown = quote.length > 40 ? `${quote.slice(0, 40)}…` : quote
  if (state.authorized) {
    return { ok: true, alreadyAuthorized: true, phase: state.phase, quote: shown }
  }
  if (quote === '') {
    return { ok: false, reason: 'userQuote 不能为空：请逐字引用用户最近消息中明确要求继续的原话（如"继续搜索"）；若用户尚未表态，改用 `ask_user_choice` 询问用户。' }
  }
  const candidates = userMessages.get(key) ?? []
  if (candidates.length === 0) {
    return { ok: false, reason: '没有可核对的用户消息：请改用 `ask_user_choice` 向用户说明原因并询问是否继续。' }
  }
  if (!candidates.some((message) => message.text.includes(quote))) {
    return {
      ok: false,
      reason: `userQuote「${shown}」不是用户最近消息里的原话：必须逐字引用（不要改写、翻译或编造）；若用户尚未明确要求继续，改用 \`ask_user_choice\` 询问用户。`,
    }
  }
  state.authorized = true
  state.authorizedAt = now
  state.fuse.probeStreak = 0
  return { ok: true, alreadyAuthorized: false, phase: state.phase, quote: shown }
}

/**
 * 工具回执尾部的阶段预算回显：仅阶段一且未授权时回显余额与墙钟；
 * 阶段二无配额（返回 null，不追加行）；已授权给出放开说明。
 */
export function stageBudgetEcho(sessionKey?: string, now: number = Date.now()): string | null {
  const state = states.get(keyOfSession(sessionKey))
  if (state === undefined || !state.confirmed) return null
  if (state.phase === 'phase2') return null
  if (state.authorized) return '· 阶段预算：故事板（S1）已授权放开（次数与墙钟不再拦截；三条熔断含无进展空转仍生效）'
  return `· 阶段预算：${phase1Balance(state, now)}`
}

export interface StageBudgetSnapshot {
  readonly present: boolean
  readonly active: boolean
  readonly phase: BudgetPhase
  readonly authorized: boolean
  readonly counted: number
  readonly knowledgeReads: number
  readonly webResearch: number
  readonly skillLoads: number
  readonly elapsedMs: number
  readonly fuse: {
    readonly failStreak: number
    readonly probeStreak: number
    readonly targetSuccess: Readonly<Record<string, number>>
    readonly toolFailStreak: number
    readonly failTool?: string | undefined
    readonly lastErrorCode?: string | undefined
  }
}

/** 只读快照（测试与诊断用；不改状态）。 */
export function stageBudgetSnapshot(sessionKey?: string): StageBudgetSnapshot {
  const state = states.get(keyOfSession(sessionKey))
  if (state === undefined) {
    return {
      present: false,
      active: false,
      phase: 'phase1',
      authorized: false,
      counted: 0,
      knowledgeReads: 0,
      webResearch: 0,
      skillLoads: 0,
      elapsedMs: 0,
      fuse: { failStreak: 0, probeStreak: 0, targetSuccess: {}, toolFailStreak: 0 },
    }
  }
  return {
    present: true,
    active: state.phase === 'phase1' && !state.authorized,
    phase: state.phase,
    authorized: state.authorized,
    counted: state.phase1.calls,
    knowledgeReads: state.phase1.knowledgeReads,
    webResearch: state.phase1.webResearch,
    skillLoads: state.phase1.skillLoads,
    elapsedMs: Date.now() - state.startedAt,
    fuse: {
      failStreak: state.fuse.failStreak,
      probeStreak: state.fuse.probeStreak,
      targetSuccess: { ...state.fuse.targetSuccess },
      toolFailStreak: state.fuse.toolFailStreak,
      ...(state.fuse.failTool === undefined ? {} : { failTool: state.fuse.failTool }),
      ...(state.fuse.lastErrorCode === undefined ? {} : { lastErrorCode: state.fuse.lastErrorCode }),
    },
  }
}

/** `skill` 加载耗时豁免：把 `skill` 工具调用耗时从阶段一墙钟里扣掉。 */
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

/** 用户等待耗时豁免：`confirm_intent_card` / `ask_user_choice` 的等待时间从墙钟扣除。 */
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

/** 已落地项目缓存（`storyboard.json.landed !== null`）。 */
const landedProjects = new Set<string>()

export function noteProjectLanded(projectId: string): void {
  if (projectId !== '') landedProjects.add(projectId)
}

export function isProjectLanded(projectId: string): boolean {
  return landedProjects.has(projectId)
}

/** 测试用：清空全部会话状态。 */
export function resetStageBudgetForTests(): void {
  states.clear()
  pendingConfirmRollbacks.clear()
  userMessages.clear()
  skillLoadStartedAt.clear()
  userWaitDepth.clear()
  userWaitStartedAt.clear()
  landedProjects.clear()
}
