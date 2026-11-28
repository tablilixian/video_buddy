/**
 * 编排体检的「消费升级」（S7，2026-11-28 超级月亮会话）——会话级软计数。
 *
 * 现场：同一批 ML 条目（ML-17 / ML-01 / …）从第一次整片渲染起连续命中 20+ 轮，
 * 回执每轮原样重复、无任何升级，agent 一次都没消费；画面 bug 全靠联系表自查。
 * 折叠（F-14）本身是对的（省上下文），错在折叠后没有最小可行动信息、也没有
 * 重复命中升级。本模块补后一半：
 *
 *  - 首条内联由 `collapseLintWarnings` 改造完成（保留第 1 条全文）；
 *  - 这里记「同一批 ML 编号连续命中的轮数」：同一签名（排序后的唯一 ML 编号集）
 *    连续 ≥5 轮 ⇒ 升级文案「要么处置，要么把理由写进 PROGRESS『已知未决』」——
 *    与探针额度闸（L520 文案风格）对齐，**只提示不阻断**（ML 是观感建议）。
 *
 * 会话键与 `render-probe-budget` 同源（`sessionKeyOf(exec)`）；签名不同即重置
 * （模型真的修了一条 ⇒ 重新计数）。进程级内存态，重启即清零——它是提示，不是账本。
 *
 * 反向变异靶（tests/lint-consumption.test.mjs）：把 ESCALATE_AT 改大或删掉重置分支
 * ⇒ 升级用例 / 重置用例红。
 */

/** 连续命中多少轮后升级。探针额度是 3+1，体检建议放宽到 5（给正常修两轮的空间）。 */
export const LINT_ESCALATE_AFTER = 5

interface LintEscalationState {
  signature: string
  count: number
}

const states = new Map<string, LintEscalationState>()

/** 测试清账（进程级内存态；生产不需要）。 */
export function resetLintEscalationForTests(): void {
  states.clear()
}

/** 供测试断言内部状态（不改行为）。 */
export function lintEscalationStateOf(sessionKey: string | undefined): { signature: string; count: number } | undefined {
  if (sessionKey === undefined) return undefined
  return states.get(sessionKey)
}

/**
 * 本轮体检后的升级文案（undefined = 不升级）。`issues` 为空（真全绿）⇒ 清空计数。
 * **probe/spot 由调用方跳过**（host-tools 不传 []，是**不调用**本函数）——P2-5：
 * 探针是调试密集期的最高频动作，若把空 issues 当「全绿」清零，「连续 5 轮」在最
 * 有用的场景永远到不了。
 */
export function lintEscalationNote(sessionKey: string | undefined, issues: readonly { code: string }[]): string | undefined {
  if (sessionKey === undefined) return undefined
  if (issues.length === 0) {
    states.delete(sessionKey)
    return undefined
  }
  const signature = [...new Set(issues.map((issue) => issue.code))].sort().join('/')
  const state = states.get(sessionKey)
  const count = state !== undefined && state.signature === signature ? state.count + 1 : 1
  states.set(sessionKey, { signature, count })
  return escalationText(count, signature)
}

/** 纯函数版（可单测，不落进程态）：给定历史轮数与签名，算升级文案。文案与上方单一实现。 */
export function lintEscalationNotePure(previousCount: number, previousSignature: string | undefined, issues: readonly { code: string }[]): string | undefined {
  if (issues.length === 0) return undefined
  const signature = [...new Set(issues.map((issue) => issue.code))].sort().join('/')
  const count = previousSignature === signature ? previousCount + 1 : 1
  return escalationText(count, signature)
}

function escalationText(count: number, signature: string): string | undefined {
  if (count < LINT_ESCALATE_AFTER) return undefined
  return `⚠️ [编排体检] 本会话第 ${String(count)} 次命中同一批 ML 条目（${signature}）——体检不是装饰：要么处置这些条目，`
    + '要么把「为什么不修」写进 PROGRESS「已知未决」随片交付；原样再渲不会产生新信息'
}
