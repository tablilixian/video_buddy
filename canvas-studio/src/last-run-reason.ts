/**
 * 回合结束原因 → 左栏徽标上的 hover 文案（CV-502 · J2 / D5）。
 *
 * 为什么单独一层：转录里那行 `Error: 401 …` 改不了（上游 `RequestErrorAction` 只有
 * `{ kind: 'retry' } | undefined`，桌面侧只能决定重试或放行，不能改写终态文案）。
 * 唯一可落的是 run 结算桥写的 `lastRun.reason`。文案规则要可单测，所以抽成纯函数，
 * 而不是埋在 `index.ts` 的事件闭包里。
 */

export interface TurnFailureReason {
  readonly kind: string
  readonly error?: { readonly message?: string; readonly code?: string } | undefined
}

/** 登录态失效时给用户的动作（D5：不要新建项目 —— 新项目拿的还是同一份坏凭据）。 */
export const AUTH_FAILURE_HINT = '登录态失效：已自动重试仍不通。稍后在本会话点「继续」，不要新建项目'

/** max-tokens 的既有文案（P2-1 的兜底口径，保持原样）。 */
export const MAX_TOKENS_HINT = '输出长度预算用尽（max-tokens）'

/**
 * 失败回合的一句话。
 *
 * - `AUTH`：换成可照做的提示，并附上游原文前 120 字（排障要看得出是 401 还是 403）；
 * - 其他 error：保留上游原文前 200 字（既有口径）；
 * - 非错误：兜底一句话（调用方通常只对 error / max-tokens 调）。
 */
export function describeTurnFailure(reason: TurnFailureReason): string {
  if (reason.kind === 'max-tokens') return MAX_TOKENS_HINT
  if (reason.kind !== 'error') return '回合异常结束'
  const raw = (reason.error?.message ?? '').trim()
  if (reason.error?.code === 'AUTH') {
    return raw === '' ? AUTH_FAILURE_HINT : `${AUTH_FAILURE_HINT}（${raw.slice(0, 120)}）`
  }
  return raw === '' ? '回合异常结束' : raw.slice(0, 200)
}
