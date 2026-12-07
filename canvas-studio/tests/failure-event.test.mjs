/**
 * CV-505 P0-8（D8）：节点失败事件面的格式器（`lib/failure-event.js`）。
 *
 * 为什么要单独测格式：真机排查只有 `ELECTRON_ENABLE_LOGGING=1` 的 stdout，
 * 事件是**字符串**而不是结构化对象 —— 一旦字段名漂移、顺序乱掉或被空格撕开，
 * grep 就捞不到，而单测不会因为「日志难看」变红。这里把四态各一条锁死。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FAILURE_EVENT_PREFIX, nodeFailureEvent } from '../lib/failure-event.js'

test('四态各出一条，字段顺序固定（真机日志要能肉眼比对两次失败）', () => {
  assert.equal(
    nodeFailureEvent({ state: 'suppressed', reason: 'no-artifact', runId: 'c52', projectId: 'p1' }),
    'canvas-studio: node-failure state=suppressed reason=no-artifact run=c52 project=p1',
  )
  assert.equal(
    nodeFailureEvent({ state: 'cancelled', reason: 'cancelled', runId: 'c54', projectId: 'p1' }),
    'canvas-studio: node-failure state=cancelled reason=cancelled run=c54 project=p1',
  )
  assert.equal(
    nodeFailureEvent({ state: 'red-shown', code: 'CS-BILL-001', uiKind: 'config', runId: 'c1', projectId: 'p1' }),
    'canvas-studio: node-failure state=red-shown code=CS-BILL-001 uiKind=config run=c1 project=p1',
  )
  assert.equal(
    nodeFailureEvent({
      state: 'retry-outcome',
      result: 'failed',
      code: 'CS-GEN-206',
      resultCode: 'CS-BILL-001',
      projectId: 'p1',
    }),
    'canvas-studio: node-failure state=retry-outcome result=failed code=CS-GEN-206 resultCode=CS-BILL-001 project=p1',
  )
  assert.equal(FAILURE_EVENT_PREFIX, 'canvas-studio: node-failure')
})

test('缺字段就整段省略 —— 不留 `code=undefined` 这种假值', () => {
  assert.equal(
    nodeFailureEvent({ state: 'retry-outcome', result: 'skipped', projectId: 'p1' }),
    'canvas-studio: node-failure state=retry-outcome result=skipped project=p1',
  )
  // 空串与 undefined 一视同仁：`runId: ''` 来自 tool/result 缺 source 的退化路径。
  assert.equal(
    nodeFailureEvent({ state: 'suppressed', reason: 'hidden', runId: '', projectId: 'p1' }),
    'canvas-studio: node-failure state=suppressed reason=hidden project=p1',
  )
})

test('suppressed 缺 reason 写 `unknown`，不静默（宁可留脏也不让 grep 断档）', () => {
  assert.equal(
    nodeFailureEvent({ state: 'suppressed', projectId: 'p1' }),
    'canvas-studio: node-failure state=suppressed reason=unknown project=p1',
  )
  // 其余三态不伪造 reason。
  assert.equal(
    nodeFailureEvent({ state: 'cancelled', projectId: 'p1' }),
    'canvas-studio: node-failure state=cancelled project=p1',
  )
})

test('含空格 / 引号的值加引号 —— 一行不能被撕成两行 key=value', () => {
  assert.equal(
    nodeFailureEvent({ state: 'red-shown', code: 'my code', runId: 'c 1', projectId: 'a"b' }),
    'canvas-studio: node-failure state=red-shown code="my code" run="c 1" project="a\\"b"',
  )
})

test('纯函数：同一输入恒得同一行（事件可断言、可去重）', () => {
  const input = { state: 'suppressed', reason: 'pre-execution', runId: 'c9', projectId: 'p1' }
  const first = nodeFailureEvent(input)
  for (let i = 0; i < 3; i += 1) assert.equal(nodeFailureEvent(input), first)
})
