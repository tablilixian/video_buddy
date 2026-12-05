import assert from 'node:assert/strict'
import test from 'node:test'
import { turnNoticeActions, turnNoticeHint } from '../lib/turn-notice.js'

function summary(overrides = {}) {
  return {
    healed: 0, agentPending: 0, needsUser: 0, terminal: 0, unknown: 0,
    userCodes: [], hints: [],
    ...overrides,
  }
}

test('登录失效 → 重新登录；余额不足 → 查看积分/订阅', () => {
  assert.deepEqual(turnNoticeActions(summary({ needsUser: 1, userCodes: ['CS-AUTH-001'] })), [
    { kind: 'login', label: '重新登录' },
  ])
  assert.deepEqual(turnNoticeActions(summary({ needsUser: 1, userCodes: ['CS-BILL-001'] })), [
    { kind: 'billing', label: '查看积分 / 订阅' },
  ])
})

test('参考素材缺失 → 打开素材库；同码去重、最多两个动作', () => {
  const actions = turnNoticeActions(summary({
    needsUser: 2,
    userCodes: ['CS-USER-001', 'CS-REF-003'],
  }))
  assert.deepEqual(actions, [{ kind: 'library', label: '打开素材库' }])

  const capped = turnNoticeActions(summary({
    needsUser: 3,
    userCodes: ['CS-AUTH-001', 'CS-BILL-001', 'CS-USER-001'],
  }))
  assert.deepEqual(capped.map((action) => action.kind), ['login', 'billing'], '按优先级只取两个')
})

test('没有匹配入口时不伪造按钮，只给兜底指引', () => {
  const generic = summary({ needsUser: 1, userCodes: ['CS-STORY-001'] })
  assert.deepEqual(turnNoticeActions(generic), [])
  assert.match(turnNoticeHint(generic), /重试/)
  assert.match(turnNoticeHint(generic), /补齐素材/)
})

test('无需用户处理 / 已有按钮时不追加兜底指引', () => {
  assert.equal(turnNoticeHint(summary({ healed: 2 })), '')
  assert.equal(turnNoticeHint(summary({ needsUser: 1, userCodes: ['CS-AUTH-001'] })), '')
})
