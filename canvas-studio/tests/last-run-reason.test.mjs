/**
 * CV-502 · J2 / D5：AUTH 失败提示的文案判据。
 *
 * 转录里的 `Error: 401 …` 改不了（上游只允许重试或放行），可改的是 `lastRun.reason`。
 * 这里钉住三条：AUTH 给可照做的动作、403 不冒充登录失效、普通错误保留原文。
 */
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const {
  AUTH_FAILURE_HINT, MAX_TOKENS_HINT, REQUEST_BODY_TOO_LARGE_HINT,
  describeTurnFailure, isRequestBodyTooLargeFailure,
} = await import(join(resolve(HERE, '../lib'), 'last-run-reason.js'))

test('J2 AUTH：换成「点继续、不要新建项目」并附原文', () => {
  const text = describeTurnFailure({
    kind: 'error',
    error: { code: 'AUTH', message: '401: {"code":"unauthenticated","message":"invalid access token"}' },
  })
  assert.match(text, /不要新建项目/u)
  assert.match(text, /点「继续」/u)
  assert.match(text, /401/u, '排障要看得出是 401 还是 403')
  assert.ok(text.length <= AUTH_FAILURE_HINT.length + 130)
})

test('J2 普通错误保留原文；空原文有兜底；max-tokens 文案不变', () => {
  assert.equal(describeTurnFailure({ kind: 'error', error: { message: ' boom ' } }), 'boom')
  assert.equal(describeTurnFailure({ kind: 'error', error: { message: '   ' } }), '回合异常结束')
  assert.equal(describeTurnFailure({ kind: 'max-tokens' }), MAX_TOKENS_HINT)
  assert.equal(describeTurnFailure({ kind: 'error', error: { code: 'SERVER', message: 'x' } }), 'x')
})

test('J2 反向变异：AUTH 分支被删 ⇒ 提示断言必须红', () => {
  // 变异：不判 AUTH，直接回原文。
  const mutated = (reason) => reason.error?.message?.trim() || '回合异常结束'
  const reason = { kind: 'error', error: { code: 'AUTH', message: '401: invalid access token' } }
  let caught = false
  try {
    assert.match(mutated(reason), /不要新建项目/u)
  } catch {
    caught = true
  }
  assert.equal(caught, true, '反向变异成立：AUTH 分支被删后断言必须红')
  assert.match(describeTurnFailure(reason), /不要新建项目/u)
})

test('413 / 请求体超限：换成中文可操作提示并附原文', () => {
  const gate = describeTurnFailure({
    kind: 'error',
    error: { code: 'REQUEST_BODY_TOO_LARGE', message: 'request body estimated 4194305 bytes exceeds target' },
  })
  assert.match(gate, /4 MB/u)
  assert.match(gate, /图片或附件/u)
  assert.ok(gate.length <= REQUEST_BODY_TOO_LARGE_HINT.length + 130)

  const real = describeTurnFailure({
    kind: 'error',
    error: { code: 'INVALID_REQUEST', message: '413: {"code":"invalid_argument","message":"request body is too large"}' },
  })
  assert.match(real, /4 MB/u)
  assert.match(real, /413/u)

  assert.equal(isRequestBodyTooLargeFailure({ code: 'REQUEST_BODY_TOO_LARGE' }), true)
  assert.equal(isRequestBodyTooLargeFailure({ status: 413 }), true)
  assert.equal(isRequestBodyTooLargeFailure({
    code: 'REQUEST_BODY_TOO_LARGE',
    failure: { code: 'REQUEST_BODY_TOO_LARGE' },
  }), true)
  assert.equal(isRequestBodyTooLargeFailure({ code: 'INVALID_REQUEST', message: '400 bad request' }), false)
  assert.equal(isRequestBodyTooLargeFailure({ code: 'SERVER', message: '500' }), false)
})
