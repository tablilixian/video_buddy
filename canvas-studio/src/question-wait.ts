/**
 * 阻塞问答（ask_user_choice / confirm_intent_card）共用的轮询等待器（S2，2026-11-28）。
 *
 * 为什么抽出来：两个工具此前各写一份「轮询 + 超时 + 兜底」，同一件事两份实现必分叉
 * （本仓成文规矩）。抽出的直接收益有三：
 *  1. **超时路径清 pendingQuestion**——修既有泄漏：原两处超时 return 都不清卡
 *     （只有 catch 路径清），卡会永远挂在画布上，用户答了也没人收；
 *  2. 等待上限 180s → **600s**（2026-12-07 用户要求「至少 10 分钟」）：
 *     TCOL 60s 制作会话里意图卡 180s 就超时按默认继续，用户来不及核对素材口径；
 *     历史：2026-11-27 超级月亮会话曾因挂 6 分钟被用户按停止而从 600s 降到 180s，
 *     本次按用户新要求回退到 600s（拍板记录见本文件 git history）。
 *  3. 轮询间隔 1.5s → 3s：读的是单条 project 记录，600s 窗口 200 次读，等待期成本减半。
 *
 * 打断语义：用户按停止 = 用户意图。循环内检测到 `signal.aborted` 抛出后由本函数收成
 * `{ kind: 'aborted' }`，调用方**原样重抛**——工具边界（tool-error-boundary）会把它
 * 归类为 CS-USER-ABORT「已按用户打断取消…不要重试」，而不是 CS-UNC-000「内部错误」。
 * 超时 / 其它故障 → 调用方按各自文案「按默认值 / 推荐项继续」，不把 turn 带崩。
 *
 * 反向变异靶（tests/question-wait.test.mjs）：
 *  - 删超时路径的 clearPending ⇒ 「超时也清卡」用例红；
 *  - 把 QUESTION_WAIT_MS 改回 180_000 ⇒ 上限用例红；
 *  - catch 里把 aborted 归进 failed ⇒ 打断用例红；
 *  - answered 分支不清卡 ⇒ 「作答后清卡」用例红。
 */

import { isAbortCause } from './error-system.js'

export const QUESTION_WAIT_MS = 600_000
export const QUESTION_POLL_INTERVAL_MS = 3_000

export type QuestionWaitOutcome =
  | { kind: 'answered'; answer: string }
  | { kind: 'cleared' }
  | { kind: 'timeout' }
  | { kind: 'aborted'; cause: unknown }
  | { kind: 'failed'; cause: unknown }

export interface QuestionWaitPending {
  id: string
  answer?: unknown
}

export interface QuestionWaitIo {
  /** 读当前挂起问题（null / undefined = 已被清除）。 */
  readPending(): Promise<QuestionWaitPending | null | undefined>
  /** 清挂起问题；失败可吞（卡片残留好过把等待带崩）。 */
  clearPending(): Promise<unknown>
  /** 执行信号：aborted = 用户打断。 */
  signal: { aborted: boolean; reason?: unknown }
  /** 注入点：测试传小值 + 假 sleep / 假时钟，避免真等 10 分钟。 */
  waitMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

export async function waitQuestionAnswer(io: QuestionWaitIo, pendingId: string): Promise<QuestionWaitOutcome> {
  const sleep = io.sleep ?? defaultSleep
  const now = io.now ?? Date.now
  const deadline = now() + (io.waitMs ?? QUESTION_WAIT_MS)
  try {
    while (now() < deadline) {
      if (io.signal.aborted) throw io.signal.reason ?? new DOMException('aborted', 'AbortError')
      const current = await io.readPending()
      if (current === null || current === undefined) return { kind: 'cleared' }
      if (current.id === pendingId && typeof current.answer === 'string') {
        // P2-4：答案已在内存，清卡失败可吞（与超时/catch 出口同口径）——
        // 清卡抛错会把已拿到的答案转成 failed，宿主改用默认项 = 答案丢失。
        await io.clearPending().catch(() => {})
        return { kind: 'answered', answer: (current.answer as string).trim() }
      }
      await sleep(QUESTION_POLL_INTERVAL_MS)
    }
    // 超时也清卡（与 catch 出口同口径）——这是本次修的既有泄漏：卡残留在画布上，
    // 用户晚到的作答永远没人消费。P2-4：先比对 id——挂起的若已被顶替成另一张卡
    //（并发双问 / 用户跳过后换卡），不清别人的卡。
    const current = await io.readPending()
    if (current !== null && current !== undefined && current.id === pendingId) {
      await io.clearPending().catch(() => {})
    }
    return { kind: 'timeout' }
  } catch (cause) {
    await io.clearPending().catch(() => {})
    if (isAbortCause(cause, io.signal)) return { kind: 'aborted', cause }
    return { kind: 'failed', cause }
  }
}
