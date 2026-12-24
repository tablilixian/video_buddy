/**
 * 左栏项目状态刷新期望（2026-12-24 第二次真机事故）：
 * 只在「会话结束」刷新不够 —— 上一轮落 done 后刷新到 done，下一轮开跑（turn/start
 * 落 running）没有刷新入口，正在执行的项目全显示绿勾。开跑与结束两个方向都要刷，
 * 且刷新后要按期望复核（落盘是异步的）。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke（跑 lib/ 产物）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  recordStatusRefresh,
  settleStatusRefresh,
  statusRefreshSatisfied,
} from '../lib/project-status-refresh.js'

test('开跑：刷新后 lastRun 还不是 running（落盘滞后）→ 继续挂起重试', () => {
  const pending = new Map()
  recordStatusRefresh(pending, 'started', ['p-1'])
  // 客户端先于 turn/start 落盘到达：拿到的还是上一轮的 done。
  assert.deepEqual(settleStatusRefresh(pending, () => 'done'), ['p-1'])
  assert.equal(pending.get('p-1'), 'running', '挂起项保留原期望')
  // 退避后重拉：running 已落盘 → 摘账。
  assert.deepEqual(settleStatusRefresh(pending, () => 'running'), [])
  assert.equal(pending.size, 0)
})

test('结束：刷新后 lastRun 仍是 running → 继续挂起；done/failed/stopped 任一都算满足', () => {
  for (const settled of ['done', 'failed', 'stopped', undefined]) {
    const pending = new Map()
    recordStatusRefresh(pending, 'finished', ['p-2'])
    assert.deepEqual(settleStatusRefresh(pending, () => 'running'), ['p-2'])
    assert.deepEqual(settleStatusRefresh(pending, () => settled), [], `${String(settled)} 应视为已结算`)
  }
})

test('同一项目短时间内既开跑又结束：后到的方向覆盖先到的期望', () => {
  const pending = new Map()
  recordStatusRefresh(pending, 'started', ['p-1'])
  recordStatusRefresh(pending, 'finished', ['p-1'])
  assert.equal(pending.get('p-1'), 'settled')
  recordStatusRefresh(pending, 'started', ['p-1'])
  assert.equal(pending.get('p-1'), 'running')
})

test('并发会话各记各的期望，互不影响', () => {
  const pending = new Map()
  recordStatusRefresh(pending, 'started', ['p-a', 'p-b'])
  recordStatusRefresh(pending, 'finished', ['p-c'])
  const statuses = { 'p-a': 'running', 'p-b': 'done', 'p-c': 'running' }
  // p-a 已满足（running），p-b 还在等落盘，p-c 已结算（running→非 running 未到）。
  assert.deepEqual(settleStatusRefresh(pending, id => statuses[id]), ['p-b', 'p-c'])
  assert.deepEqual([...pending.keys()], ['p-b', 'p-c'])
})

test('statusRefreshSatisfied：两个方向的判据互补且都不认 undefined 为 running', () => {
  assert.equal(statusRefreshSatisfied('running', 'running'), true)
  assert.equal(statusRefreshSatisfied('running', 'done'), false)
  assert.equal(statusRefreshSatisfied('running', undefined), false)
  assert.equal(statusRefreshSatisfied('settled', 'running'), false)
  assert.equal(statusRefreshSatisfied('settled', 'done'), true)
  assert.equal(statusRefreshSatisfied('settled', undefined), true)
})
