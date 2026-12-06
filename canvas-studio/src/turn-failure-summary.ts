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

/** 回执一句话；没有失败时返回空串（调用方不渲染）。 */
export function failureSummaryNote(summary: TurnFailureSummary): string {
  const parts: string[] = []
  if (summary.needsUser > 0) parts.push(`${String(summary.needsUser)} 处需要你处理`)
  if (summary.agentPending > 0) parts.push(`${String(summary.agentPending)} 处仍在处理（agent 可自行修正）`)
  if (summary.terminal > 0) parts.push(`${String(summary.terminal)} 处操作已终止（重试不会成功）`)
  if (summary.unknown > 0) parts.push(`${String(summary.unknown)} 处未能归类，详见会话转录`)
  if (summary.healed > 0) parts.push(`${String(summary.healed)} 处已由 agent 自行处理`)
  if (parts.length === 0) return ''
  const onlyHealed = parts.length === 1 && summary.healed > 0
  return `本轮 ${parts.join('；')}${onlyHealed ? '，无需操作' : ''}`
}
