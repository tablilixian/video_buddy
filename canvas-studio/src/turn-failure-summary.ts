/**
 * F3：一轮工具失败的归因总结（纯函数，Host / 浏览器同构）。
 *
 * ## 为什么需要
 *
 * 真机 `ca6489da`：7 次工具失败全部由 agent 下一步自行修好，但用户在转录里只看到
 * 一串 `Error:`，无法判断「这一轮到底要不要我动手」。F1/F2 已经把红标收敛，本模块
 * 在轮末给一句可核对的话。
 *
 * ## 口径（保守，不吹牛）
 *
 * - `recoverableBy === 'ai'`：先记「待处理」；**同一轮内同名工具后续成功**才转「已处理」。
 *   只按码说「AI 能修」不等于已经修好，所以没看到成功就只说「仍在处理」。
 * - `recoverableBy === 'user'`：`needsUser`，不因后续同名成功自动消掉。
 * - `recoverableBy === 'none'`：`terminal`，提示重试不会成功。
 * - 无码 / 非 canvas-studio 码：`unknown`，不声称已自愈。
 * - 取消类：忽略（不是失败，CV-239/F1）。
 *
 * 展示位置：F3a 只挂里程碑内部行；用户可见结论与 F4 动作条共用一个出口。
 */
import { codeIsUserFacing, codeRecoverableBy, isStudioErrorCode } from './error-system.js'

export type TurnToolEvent =
  | {
      readonly type: 'failure'
      readonly toolName: string
      readonly code?: string | undefined
      readonly cancelled?: boolean | undefined
    }
  | { readonly type: 'success'; readonly toolName: string }

export interface TurnFailureSummary {
  /** AI 可修，且同轮同名工具后续成功。 */
  readonly healed: number
  /** AI 可修，但本轮没有看到后续成功。 */
  readonly agentPending: number
  /** 需要用户处理，且本轮未见解决。 */
  readonly needsUser: number
  /** 终态错误：重试必然复发。 */
  readonly terminal: number
  /** 无码 / 非本系统码：不归类。 */
  readonly unknown: number
  /** 需要用户处理的具体错误码（去重、出现序；F4 动作条据此选动作）。 */
  readonly userCodes: readonly string[]
  /** 最多 3 条「工具名 · code」，供内部验收定位。 */
  readonly hints: readonly string[]
}

interface PendingFailure {
  readonly toolName: string
  readonly code: string | undefined
  readonly kind: 'agent' | 'user' | 'terminal' | 'unknown'
  resolved: boolean
}

function classify(code: string | undefined): PendingFailure['kind'] {
  if (code === undefined || !isStudioErrorCode(code)) return 'unknown'
  // F1/F3 口径一致：用户界面本来就不展示的错误（audience 无 user）不该算到
  // 「需要你处理」头上。`CS-USER-002` 这类 guided 码的恢复者其实是 agent。
  if (!codeIsUserFacing(code)) return 'agent'
  const recoverableBy = codeRecoverableBy(code)
  if (recoverableBy === 'ai') return 'agent'
  if (recoverableBy === 'none') return 'terminal'
  return 'user'
}

/**
 * 按事件顺序结算：成功事件只把**最近一条同工具未决失败**标为 resolved
 * （后一次成功不能顺手抹掉更早的独立失败）。
 */
export function summarizeTurnFailures(events: readonly TurnToolEvent[]): TurnFailureSummary {
  const pending: PendingFailure[] = []
  for (const event of events) {
    if (event.type === 'success') {
      for (let index = pending.length - 1; index >= 0; index -= 1) {
        const failure = pending[index]
        if (failure !== undefined && failure.toolName === event.toolName && !failure.resolved) {
          pending[index] = { ...failure, resolved: true }
          break
        }
      }
      continue
    }
    if (event.cancelled === true) continue
    pending.push({ toolName: event.toolName, code: event.code, kind: classify(event.code), resolved: false })
  }

  let healed = 0
  let agentPending = 0
  let needsUser = 0
  let terminal = 0
  let unknown = 0
  const userCodes: string[] = []
  const hints: string[] = []
  for (const failure of pending) {
    if (failure.kind === 'agent') {
      if (failure.resolved) healed += 1
      else agentPending += 1
    } else if (failure.kind === 'user') {
      needsUser += 1
      if (failure.code !== undefined && !userCodes.includes(failure.code)) userCodes.push(failure.code)
    } else if (failure.kind === 'terminal') {
      terminal += 1
    } else {
      unknown += 1
    }
    if (hints.length < 3) {
      hints.push(`${failure.toolName}${failure.code === undefined ? '' : ` · ${failure.code}`}`)
    }
  }
  return { healed, agentPending, needsUser, terminal, unknown, userCodes, hints }
}

/** 回执各段的字典 key（`studio.ui`）—— UI 按当前语言渲染。 */
export type TurnFailureNoteKey =
  | 'turnFailureNeedsUser'
  | 'turnFailureAgentPending'
  | 'turnFailureTerminal'
  | 'turnFailureUnknown'
  | 'turnFailureHealed'
  | 'turnFailureNote'
  | 'turnFailureNoteNoAction'
  | 'turnFailureSeparator'

export interface TurnFailureNotePart {
  readonly key: Exclude<TurnFailureNoteKey, 'turnFailureNote' | 'turnFailureNoteNoAction' | 'turnFailureSeparator'>
  readonly count: number
}

/** 回执的结构化读数（无失败时为 null）。 */
export interface TurnFailureNoteModel {
  readonly parts: readonly TurnFailureNotePart[]
  readonly onlyHealed: boolean
}

export function failureSummaryModel(summary: TurnFailureSummary): TurnFailureNoteModel | null {
  const parts: TurnFailureNotePart[] = []
  if (summary.needsUser > 0) parts.push({ key: 'turnFailureNeedsUser', count: summary.needsUser })
  if (summary.agentPending > 0) parts.push({ key: 'turnFailureAgentPending', count: summary.agentPending })
  if (summary.terminal > 0) parts.push({ key: 'turnFailureTerminal', count: summary.terminal })
  if (summary.unknown > 0) parts.push({ key: 'turnFailureUnknown', count: summary.unknown })
  if (summary.healed > 0) parts.push({ key: 'turnFailureHealed', count: summary.healed })
  if (parts.length === 0) return null
  return { parts, onlyHealed: parts.length === 1 && summary.healed > 0 }
}

export type TurnFailureNoteTranslate = (key: TurnFailureNoteKey, params?: Record<string, unknown>) => string

/** 按当前语言渲染结构化回执（组件侧消费）。 */
export function formatFailureSummaryNote(model: TurnFailureNoteModel, t: TurnFailureNoteTranslate): string {
  const separator = t('turnFailureSeparator')
  const parts = model.parts.map(part => t(part.key, { count: part.count })).join(separator)
  return t(model.onlyHealed ? 'turnFailureNoteNoAction' : 'turnFailureNote', { parts })
}

/** 回执一句话（中文真值，供纯函数测试 / 未安装 locale runtime 的兜底）。 */
export function failureSummaryNote(summary: TurnFailureSummary): string {
  const model = failureSummaryModel(summary)
  if (model === null) return ''
  const zh: Record<TurnFailureNoteKey, string> = {
    turnFailureNeedsUser: '{count} 处需要你处理',
    turnFailureAgentPending: '{count} 处仍在处理（agent 可自行修正）',
    turnFailureTerminal: '{count} 处操作已终止（重试不会成功）',
    turnFailureUnknown: '{count} 处未能归类，详见会话转录',
    turnFailureHealed: '{count} 处已由 agent 自行处理',
    turnFailureNote: '本轮 {parts}',
    turnFailureNoteNoAction: '本轮 {parts}，无需操作',
    turnFailureSeparator: '；',
  }
  return formatFailureSummaryNote(model, (key, params) => {
    const template = zh[key]
    if (params === undefined) return template
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in params ? String(params[name]) : match)
  })
}
