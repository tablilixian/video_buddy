/**
 * 会话运行态按 sessionId 记账（2026-12-24 左栏项目状态不刷新修复）。
 *
 * 背景：旧实现用一个全局布尔只盯「当前会话」，并发会话里后台会话结束不触发
 * refreshProjects，左栏徽标停在旧的 lastRun=running，最终退成「空闲」。
 * 本文件钉住追踪器的翻转判据：任意会话 true→false（含从列表消失）都必须报 finished。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke（跑 lib/ 产物）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSessionRunTracker } from '../lib/session-run-tracker.js'

test('首次快照：空闲只登记不报翻转，已在跑的记入 started', () => {
  const tracker = createSessionRunTracker()
  const first = tracker.update([
    { id: 's-idle', running: false },
    { id: 's-running', running: true },
  ])
  assert.deepEqual(first, { started: ['s-running'], finished: [] })
  assert.equal(tracker.isRunning('s-running'), true)
  assert.equal(tracker.isRunning('s-idle'), false)
  assert.deepEqual(tracker.runningIds(), ['s-running'])
})

test('并发会话：各自结束各自报 finished，互不吞掉', () => {
  const tracker = createSessionRunTracker()
  tracker.update([
    { id: 's-a', running: true },
    { id: 's-b', running: true },
    { id: 's-c', running: true },
  ])
  // s-a 先结束：只报 s-a，s-b / s-c 仍记账为在跑。
  assert.deepEqual(tracker.update([
    { id: 's-a', running: false },
    { id: 's-b', running: true },
    { id: 's-c', running: true },
  ]), { started: [], finished: ['s-a'] })
  // s-b、s-c 后台结束（当前会话不是它们）也必须报 finished。
  assert.deepEqual(tracker.update([
    { id: 's-a', running: false },
    { id: 's-b', running: false },
    { id: 's-c', running: false },
  ]), { started: [], finished: ['s-b', 's-c'] })
  assert.deepEqual(tracker.runningIds(), [])
})

test('在跑的会话从快照消失（归档/删除）也算结束', () => {
  const tracker = createSessionRunTracker()
  tracker.update([{ id: 's-a', running: true }, { id: 's-b', running: false }])
  const change = tracker.update([{ id: 's-b', running: false }])
  assert.deepEqual(change, { started: [], finished: ['s-a'] })
  // 空闲会话消失只摘账，不报 finished。
  assert.deepEqual(tracker.update([]), { started: [], finished: [] })
})

test('新一轮开始：false→true 报 started，旧轮次不会重复报 finished', () => {
  const tracker = createSessionRunTracker()
  tracker.update([{ id: 's-a', running: false }])
  assert.deepEqual(tracker.update([{ id: 's-a', running: true }]), { started: ['s-a'], finished: [] })
  assert.deepEqual(tracker.update([{ id: 's-a', running: true }]), { started: [], finished: [] })
  assert.deepEqual(tracker.update([{ id: 's-a', running: false }]), { started: [], finished: ['s-a'] })
  assert.deepEqual(tracker.update([{ id: 's-a', running: false }]), { started: [], finished: [] })
})

test('reset 清空记账（切根 / 测试用）', () => {
  const tracker = createSessionRunTracker()
  tracker.update([{ id: 's-a', running: true }])
  tracker.reset()
  assert.deepEqual(tracker.runningIds(), [])
  // 清空后首次见到在跑按「首次」处理，仍报 started。
  assert.deepEqual(tracker.update([{ id: 's-a', running: true }]), { started: ['s-a'], finished: [] })
})
