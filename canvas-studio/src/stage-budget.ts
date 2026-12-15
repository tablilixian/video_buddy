/**
 * 故事板阶段调用 / 墙钟预算（P1-4）。
 *
 * ## 为什么需要它
 *
 * P0-2 把「意图卡之后下一个动作必须是 write_storyboard」写进了提示词，但提示词只是
 * 软约束：2026-12-15 真机 session-88feed01 里模型在意图卡之后仍跑了 34 分钟、43 步、
 * 46 次 bash（读源码查契约），故事板一次没写。auto（放手跑）模式下没有任何工具次数
 * 上限或阶段超时，跑飞了就只能等用户手动停。
 *
 * 这里给「故事板阶段」加**硬预算**：
 * - 起点：`confirm_intent_card`（进入故事板阶段）；
 * - 终点：首个 `write_storyboard`（交付即结束，恢复无预算）；
 * - 预算：**非分册工具调用 ≤ 3 次**，且墙钟 ≤ 180 秒；
 * - 超限：在 `tools/pre-execute` 层直接 deny 其余工具，只放行 `write_storyboard`、
 *   控制类工具与**读 skill 分册**（`read`/`grep`/`glob`/`ls` 命中 `/skills/` 或
 *   `references/`、以及 `skill` 工具本身）—— 逼它用当前已有的信息**立即交付**，
 *   而不是零产出停死。
 *
 * 判定是纯状态机（可按会话键隔离，仅驻内存；插件重载即重置），状态与判据都在本模块，
 * 接线只在 `bash-command-policy.ts` 的 `tools/pre-execute` 一处（与源码禁读守卫同层）。
 */

/** 故事板阶段允许的「非分册工具调用」次数。 */
export const STORYBOARD_CALL_BUDGET = 3
/** 故事板阶段墙钟上限（毫秒）。 */
export const STORYBOARD_TIMEOUT_MS = 180_000

/** 预算拒收回执（唯一出处：接线层与测试都引它）。 */
export const STAGE_BUDGET_REJECT_TEXT = [
  '⛔ 故事板阶段预算耗尽（意图卡之后已用完 3 次非分册工具调用，或已超过 180 秒）。',
  '按步骤门：**现在立刻调用 `write_storyboard` 交付故事板**，不要再调研、读源码、读下游分册、或调任何生成/分析工具：',
  '· 放手跑短稿：一笔九节齐传并带 `awaitingLanding:true`（最小可抄示例见 `skills/canvas-studio-creation/references/tool-contracts.md` §1.3）；',
  '· 逐步确认：先落 `meta`+`creative`+`visual`+`storyboard` 骨架，其余缺的节留空或标 pending，下一笔再补；',
  '· 本阶段只放行 `write_storyboard` 与读 skill 分册（`references/*.md`）；参数/返回字段查 `tool-contracts.md` §1。',
].join('\n')

interface StageState {
  readonly startedAt: number
  counted: number
}

const states = new Map<string, StageState>()
const FALLBACK_KEY = '_current'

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

/** 控制类工具：不算预算，也不受预算拦截（保证交付/提问通道永远开着）。 */
const CONTROL_TOOLS = new Set(['confirm_intent_card', 'write_storyboard', 'ask_user_choice'])
/** 读知识分册的工具（args 命中分册路径时不算预算）。 */
const KNOWLEDGE_READ_TOOLS = new Set(['read', 'grep', 'glob', 'ls', 'shell'])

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
  return /\/skills\//u.test(haystack) || /references\//u.test(haystack)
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
 * - `confirm_intent_card`：进入/重置故事板阶段（`startedAt=now`, `counted=0`）；
 * - 阶段内 `write_storyboard`：交付 ⇒ 阶段结束，清除状态（放行）；
 * - 阶段内其余工具：分册阅读/控制类放行且计数；其余先判墙钟与次数，再计数放行。
 */
export function judgeStageBudget(name: string, args: unknown, options: StageBudgetOptions): StageBudgetVerdict {
  if (!isRecording(options)) return ALLOW
  const now = options.now ?? Date.now()
  const key = stateKey(options)

  if (name === 'write_storyboard') {
    states.delete(key)
    return ALLOW
  }
  if (name === 'confirm_intent_card') {
    // 重新确认意图卡 = 重新进入故事板阶段（已有阶段也重新起算，避免旧计时误伤）。
    states.set(key, { startedAt: now, counted: 0 })
    return ALLOW
  }

  const state = states.get(key)
  if (state === undefined) return ALLOW
  if (CONTROL_TOOLS.has(name) || isKnowledgeRead(name, args)) return ALLOW

  const elapsed = now - state.startedAt
  if (elapsed >= STORYBOARD_TIMEOUT_MS) {
    return { block: true, reason: STAGE_BUDGET_REJECT_TEXT }
  }
  if (state.counted >= STORYBOARD_CALL_BUDGET) {
    return { block: true, reason: STAGE_BUDGET_REJECT_TEXT }
  }
  state.counted += 1
  return ALLOW
}

/** 只读快照（测试与诊断用；不改状态）。 */
export function stageBudgetSnapshot(sessionKey?: string): { active: boolean; counted: number; elapsedMs: number } {
  const state = states.get(sessionKey ?? FALLBACK_KEY)
  if (state === undefined) return { active: false, counted: 0, elapsedMs: 0 }
  return { active: true, counted: state.counted, elapsedMs: Date.now() - state.startedAt }
}

/** 测试用：清空全部会话的阶段状态。 */
export function resetStageBudgetForTests(): void {
  states.clear()
}
