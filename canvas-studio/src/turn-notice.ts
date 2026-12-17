/**
 * F4：轮末用户动作条的动作映射（纯函数，Host / 浏览器同构）。
 *
 * 输入是 F3 的 `TurnFailureSummary`，输出「用户现在能做什么」。
 * 映射出四类**有明确入口**的动作：
 * - 登录失效 → 重新登录（`CS-AUTH-001`）
 * - 余额 / 订阅不足 → 打开订阅与积分页（`CS-BILL-001/002`）
 * - 配置缺失 → 打开设置（`CS-PROV-001/011/012`）
 * - 参考素材缺失 → 打开素材库（`CS-USER-001` / `CS-REF-*` / `CS-LIB-*`）
 *
 * 码表本身**不在本文件**：`failure-action.ts` 是「码 → 动作」的唯一事实源，
 * 画布红卡（`canvas-actions.retryActionFor`）与这里都从它派生集合。改造前两边
 * 各持一份清单，`CS-BILL-002` 就从缝里漏成了「引导去充值却写着点重试」。
 *
 * 其余用户可修错误不伪造按钮：动作条的兜底文案按**动作表**生成（CV-505 P0-3）——
 * 有 `retry` 才说「点重试」，只有 `ask-agent` 就说「让 AI 继续处理」。
 */
import type { TurnFailureSummary } from './turn-failure-summary.js'
import {
  AUTH_CODES,
  BILL_CODES,
  MATERIAL_CODES,
  SETTINGS_CODES,
  failureActionOf,
  isRetryAction,
} from './failure-action.js'

export type TurnNoticeActionKind = 'login' | 'billing' | 'settings' | 'library'

export interface TurnNoticeAction {
  readonly kind: TurnNoticeActionKind
  readonly label: string
}

/**
 * 最多两个动作，按「登录 > 余额 > 设置 > 素材」优先级取；同类只出一个。
 * 没有匹配动作时返回空数组（动作条只显示文案，不放假按钮）。
 *
 * `settings` 必须与 `StudioFrame` 的 `onAction` 分支**同批**落地：那段是
 * `login / billing / else` 的三段式，新 kind 不补分支会掉进「打开素材库」（N5）。
 */
export function turnNoticeActions(summary: TurnFailureSummary): readonly TurnNoticeAction[] {
  const actions: TurnNoticeAction[] = []
  const has = (codes: ReadonlySet<string>): boolean => summary.userCodes.some((code) => codes.has(code))
  if (has(AUTH_CODES)) actions.push({ kind: 'login', label: '重新登录' })
  if (has(BILL_CODES)) actions.push({ kind: 'billing', label: '查看积分 / 订阅' })
  if (has(SETTINGS_CODES)) actions.push({ kind: 'settings', label: '打开设置' })
  if (has(MATERIAL_CODES)) actions.push({ kind: 'library', label: '打开素材库' })
  return actions.slice(0, 2)
}

/** 动作按钮文案的字典 key（`studio.ui`）—— UI 按当前语言渲染。 */
export type TurnNoticeActionLabelKey =
  | 'turnActionLogin'
  | 'turnActionBilling'
  | 'turnActionSettings'
  | 'turnActionLibrary'

export const TURN_NOTICE_ACTION_LABEL_KEYS: Readonly<Record<TurnNoticeActionKind, TurnNoticeActionLabelKey>> = {
  login: 'turnActionLogin',
  billing: 'turnActionBilling',
  settings: 'turnActionSettings',
  library: 'turnActionLibrary',
}

export function turnNoticeActionLabelKey(kind: TurnNoticeActionKind): TurnNoticeActionLabelKey {
  return TURN_NOTICE_ACTION_LABEL_KEYS[kind]
}

/** 兜底指引的字典 key（`studio.ui`）；null = 不渲染该行。 */
export type TurnNoticeHintKey = 'turnHintRetry' | 'turnHintAskAgent' | 'turnHintTranscript'

export function turnNoticeHintKey(summary: TurnFailureSummary): TurnNoticeHintKey | null {
  if (summary.needsUser === 0) return null
  if (turnNoticeActions(summary).length > 0) return null
  // N6：兜底文案必须按**动作表**生成。改造前这里硬编码「可在画布红卡上点『重试』」，
  // 而 `CS-GEN-210` / `CS-NODE-001` 的码表处置是 `ask-agent`（红卡上根本没有重试
  // 按钮）—— 那句话在 D1 落地后就变成了假话，恰好是本批要消灭的那类欺骗。
  const actions = summary.userCodes.map((code) => failureActionOf(code))
  if (actions.some((action) => isRetryAction(action))) return 'turnHintRetry'
  if (actions.includes('ask-agent')) return 'turnHintAskAgent'
  return 'turnHintTranscript'
}

/** 没有专门入口时的兜底指引（中文真值，供纯函数测试 / 兜底）；不需要用户处理 / 已有按钮时返回空串。 */
export function turnNoticeHint(summary: TurnFailureSummary): string {
  const key = turnNoticeHintKey(summary)
  if (key === null) return ''
  const zh: Record<TurnNoticeHintKey, string> = {
    turnHintRetry: '可在画布红卡上点「重试」，或补齐素材后让 AI 继续。',
    turnHintAskAgent: '可在画布上右键节点「引用到对话」，让 AI 继续处理。',
    turnHintTranscript: '详见会话转录。',
  }
  return zh[key]
}
