/**
 * S2（2026-11-28 超级月亮会话）：用户打断必须归类为 CS-USER-ABORT，不再落 CS-UNC-000。
 *
 * 现场：意图卡提交后等 6 分钟，用户按停止 → 工具按「打断是用户意图」重抛 AbortError →
 * recordStudioToolFailure 把裸异常兜进 UNCAUGHT_SPEC ⇒ 模型与用户看到
 * 「操作未完成（内部错误），请重试或联系开发。」——既吓唬用户，又诱导模型重试一个
 * 刚被取消的操作。修复后边界在此把打断归到独立档（文案「这不是故障，不要重试」）。
 *
 * 反向变异靶：删掉 recordStudioToolFailure 的打断分支 ⇒ 本文件前 3 条全红（回落 CS-UNC-000）。
 * 直连 Host tsc 编译产物 `lib/*.js`；定向跑：node --test tests/abort-classification.test.mjs。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isAbortCause } from '../lib/error-system.js'
import { recordStudioToolFailure } from '../lib/tool-error-boundary.js'

test('打断归类：AbortError + signal.aborted ⇒ CS-USER-ABORT，文案含「不要重试」', () => {
  const err = recordStudioToolFailure(new DOMException('aborted', 'AbortError'), { signal: { aborted: true } })
  assert.equal(err.code, 'CS-USER-ABORT')
  assert.match(err.message, /不要重试/)
  assert.notEqual(err.code, 'CS-UNC-000')
})

test('打断归类：signal.aborted 而 cause 是任意对象（框架 reason 形态）⇒ 同样命中', () => {
  const err = recordStudioToolFailure(
    { custom: 'framework-abort' },
    { signal: { aborted: true, reason: { custom: 'framework-abort' } } },
  )
  assert.equal(err.code, 'CS-USER-ABORT', 'reason 不保证是 Error——只靠名字判会漏，必须看 signal')
})

test('打断归类：cause 是 AbortError 但 exec 无 signal 形态 ⇒ 仍命中（名字兜底）', () => {
  const err = recordStudioToolFailure(new DOMException('aborted', 'AbortError'), {})
  assert.equal(err.code, 'CS-USER-ABORT')
})

test('回归：非打断错误仍落 CS-UNC-000（兜底行为不变）', () => {
  const err = recordStudioToolFailure(new Error('boom'), { signal: { aborted: false } })
  assert.equal(err.code, 'CS-UNC-000')
})

test('isAbortCause：只认 AbortError 名字与 signal.aborted，不误吞普通错误', () => {
  assert.equal(isAbortCause(new DOMException('x', 'AbortError')), true)
  assert.equal(isAbortCause(new Error('x'), { aborted: true }), true)
  assert.equal(isAbortCause(new Error('x'), { aborted: false }), false)
  assert.equal(isAbortCause(new Error('x')), false)
  assert.equal(isAbortCause(undefined), false)
})
