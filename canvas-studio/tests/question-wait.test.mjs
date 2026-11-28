/**
 * question-wait 行为闸（S2，2026-11-28）：ask_user_choice / confirm_intent_card 共用的
 * 轮询等待器。守的是四件会被「顺手改坏」的事：
 *  1. 超时路径必须清 pendingQuestion（修既有泄漏：卡会永远挂在画布上，晚到的作答没人消费）；
 *  2. 等待上限 180s（600s 会重现「挂 6 分钟后用户按停止」；120s 贴着实测作答速度 113s）；
 *  3. 打断收成 aborted 且**带原始 cause**——调用方原样重抛给边界归类 CS-USER-ABORT；
 *  4. 作答后清卡；清除态 / 故障态不抛，turn 不被一次工具故障带崩。
 *
 * 全部行为断言；反向变异靶见模块头注（src/question-wait.ts）。
 * 直连 Host tsc 编译产物 `lib/*.js`；定向跑：node --test tests/question-wait.test.mjs。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { QUESTION_POLL_INTERVAL_MS, QUESTION_WAIT_MS, waitQuestionAnswer } from '../lib/question-wait.js'

function fakeIo(overrides = {}) {
  const cleared = []
  const io = {
    pending: null,
    readPending: async () => io.pending,
    clearPending: async () => { cleared.push(1) },
    signal: { aborted: false },
    waitMs: 50,
    sleep: async () => {},
    now: (() => { let t = 0; return () => (t += 10) })(),
    ...overrides,
  }
  return { io, cleared }
}

test('作答：返回 answer（trim）并清卡——不清卡则下一张卡收不到写入（删清卡此用例红）', async () => {
  const { io, cleared } = fakeIo()
  io.pending = { id: 'p1', answer: '  近大远小  ' }
  const outcome = await waitQuestionAnswer(io, 'p1')
  assert.deepEqual(outcome, { kind: 'answered', answer: '近大远小' })
  assert.equal(cleared.length, 1)
})

test('被清除：pendingQuestion 变 null ⇒ cleared，无需清卡', async () => {
  const { io, cleared } = fakeIo()
  io.pending = null
  const outcome = await waitQuestionAnswer(io, 'p1')
  assert.equal(outcome.kind, 'cleared')
  assert.equal(cleared.length, 0)
})

test('超时：到点返回 timeout，且**必须清卡**（修既有泄漏——删超时清卡此用例红）', async () => {
  const { io, cleared } = fakeIo()
  io.pending = { id: 'p1' } // 永不作答
  const outcome = await waitQuestionAnswer(io, 'p1')
  assert.equal(outcome.kind, 'timeout')
  assert.equal(cleared.length, 1, '超时不清卡 ⇒ 卡残留在画布上，用户晚到的作答永远没人消费')
})

test('等待上限是 180s（拍 1：实测作答 113s / 103s，600s 重现挂死、120s 贴边）——改回此用例红', () => {
  assert.equal(QUESTION_WAIT_MS, 180_000)
})

test('轮询间隔 3s（读单条 project 记录，等待期成本减半）', () => {
  assert.equal(QUESTION_POLL_INTERVAL_MS, 3_000)
})

test('打断（AbortError）：aborted 且带原始 cause，并清卡（归进 failed 此用例红）', async () => {
  const reason = new DOMException('aborted', 'AbortError')
  const { io, cleared } = fakeIo({ signal: { aborted: true, reason } })
  const outcome = await waitQuestionAnswer(io, 'p1')
  assert.equal(outcome.kind, 'aborted')
  assert.equal(outcome.cause, reason, '调用方要原样重抛，边界靠它判 AbortError')
  assert.equal(cleared.length, 1, '打断也要清卡，避免卡片残留')
})

test('打断（reason 是任意对象）：照样归 aborted，不靠异常名字判', async () => {
  const reason = { custom: 'framework-abort' }
  const { io } = fakeIo({ signal: { aborted: true, reason } })
  const outcome = await waitQuestionAnswer(io, 'p1')
  assert.equal(outcome.kind, 'aborted')
  assert.equal(outcome.cause, reason)
})

test('读卡故障：收成 failed 不抛，且清卡（turn 不被一次工具故障带崩）', async () => {
  const { io, cleared } = fakeIo({ readPending: async () => { throw new Error('boom') } })
  const outcome = await waitQuestionAnswer(io, 'p1')
  assert.equal(outcome.kind, 'failed')
  assert.match(String(outcome.cause), /boom/)
  assert.equal(cleared.length, 1)
})

test('轮询节奏：sleep 按 3s 档被调用（注入假 sleep / 假时钟断言间隔）', async () => {
  const sleeps = []
  const { io } = fakeIo({
    pending: { id: 'p1' },
    sleep: async (ms) => { sleeps.push(ms) },
  })
  const outcome = await waitQuestionAnswer(io, 'p1')
  assert.equal(outcome.kind, 'timeout')
  assert.ok(sleeps.length >= 1, '至少轮询过一圈')
  assert.deepEqual([...new Set(sleeps)], [QUESTION_POLL_INTERVAL_MS], '间隔必须统一走 3s 档')
})
