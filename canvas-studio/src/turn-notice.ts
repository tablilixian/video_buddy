/**
 * F4：轮末用户动作条的动作映射（纯函数，Host / 浏览器同构）。
 *
 * 输入是 F3 的 `TurnFailureSummary`，输出「用户现在能做什么」。
 * 只映射**有明确入口**的三类：
 * - 登录失效 → 重新登录（`CS-AUTH-001`）
 * - 余额 / 订阅不足 → 打开订阅与积分页（`CS-BILL-001`）
 * - 参考素材缺失 → 打开素材库（`CS-USER-001` / `CS-REF-*` / `CS-LIB-*`）
 *
 * 其余用户可修错误不伪造按钮：动作条的文案会提示「在画布红卡上重试 / 补齐素材」，
 * 因为重试入口就在失败节点上（CV-018），跨层再放一个按钮只会出现两个「重试」。
 */
import type { TurnFailureSummary } from './turn-failure-summary.js'

export type TurnNoticeActionKind = 'login' | 'billing' | 'library'

export interface TurnNoticeAction {
  readonly kind: TurnNoticeActionKind
  readonly label: string
}

const AUTH_CODES: ReadonlySet<string> = new Set(['CS-AUTH-001'])
const BILL_CODES: ReadonlySet<string> = new Set(['CS-BILL-001'])
/** 素材类：参考图 / 参考句柄 / 资产库条目缺失，用户能通过上传补齐。 */
const MATERIAL_CODES: ReadonlySet<string> = new Set([
  'CS-USER-001',
  'CS-REF-001',
  'CS-REF-003',
  'CS-REF-004',
  'CS-LIB-001',
  'CS-LIB-002',
  'CS-LIB-003',
])

/**
 * 最多两个动作，按「登录 > 余额 > 素材」优先级取；同类只出一个。
 * 没有匹配动作时返回空数组（动作条只显示文案，不放假按钮）。
 */
export function turnNoticeActions(summary: TurnFailureSummary): readonly TurnNoticeAction[] {
  const actions: TurnNoticeAction[] = []
  const has = (codes: ReadonlySet<string>): boolean => summary.userCodes.some((code) => codes.has(code))
  if (has(AUTH_CODES)) actions.push({ kind: 'login', label: '重新登录' })
  if (has(BILL_CODES)) actions.push({ kind: 'billing', label: '查看积分 / 订阅' })
  if (has(MATERIAL_CODES)) actions.push({ kind: 'library', label: '打开素材库' })
  return actions.slice(0, 2)
}

/** 没有专门入口时的兜底指引；不需要用户处理 / 已有按钮时返回空串。 */
export function turnNoticeHint(summary: TurnFailureSummary): string {
  if (summary.needsUser === 0) return ''
  if (turnNoticeActions(summary).length > 0) return ''
  return '可在画布红卡上点「重试」，或补齐素材后让 AI 继续。'
}
