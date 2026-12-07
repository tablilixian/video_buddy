import assert from 'node:assert/strict'
import test from 'node:test'
import { turnNoticeActions, turnNoticeHint } from '../lib/turn-notice.js'
// catalog 自注册：`failureActionOf` 的 terminal 兜底读 uiKind。
import '../lib/errors/catalog.js'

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

test('CV-505 码表共用：CS-BILL-002 / CS-PROV-001/011/012 各自出正确动作', () => {
  const kindOf = (code) => turnNoticeActions(summary({ needsUser: 1, userCodes: [code] })).map((action) => action.kind)
  assert.deepEqual(kindOf('CS-BILL-002'), ['billing'], 'quote 硬闸也要能跳账单页（P0-0 补 uiKind 的同一股问题）')
  assert.deepEqual(kindOf('CS-PROV-001'), ['settings'])
  assert.deepEqual(kindOf('CS-PROV-011'), ['settings'])
  assert.deepEqual(kindOf('CS-PROV-012'), ['settings'])
  assert.deepEqual(kindOf('CS-BILL-001'), ['billing'])
})

test('CV-505 优先级：登录 > 余额 > 设置 > 素材，最多两个', () => {
  const capped = turnNoticeActions(summary({
    needsUser: 4,
    userCodes: ['CS-USER-001', 'CS-PROV-011', 'CS-BILL-001', 'CS-AUTH-001'],
  }))
  assert.deepEqual(capped.map((action) => action.kind), ['login', 'billing'])
  const settingsFirst = turnNoticeActions(summary({ needsUser: 2, userCodes: ['CS-LIB-001', 'CS-PROV-001'] }))
  assert.deepEqual(settingsFirst.map((action) => action.kind), ['settings', 'library'])
})

test('N6：兜底指引按动作表生成 —— CS-GEN-210 / CS-NODE-001 不再提「点重试」', () => {
  // 210 是归档失败：码表处置 ask-agent，画布红卡上根本没有重试按钮。
  // 改造前这里硬编码「可在画布红卡上点『重试』」—— 那句话在 D1 落地后就是假话。
  const terminal = turnNoticeHint(summary({ needsUser: 1, userCodes: ['CS-GEN-210'] }))
  assert.doesNotMatch(terminal, /重试/u, '210 不给重试，指引不得指向不存在的按钮')
  assert.match(terminal, /AI/u, '要给出真实可做的替代动作')
  assert.doesNotMatch(turnNoticeHint(summary({ needsUser: 1, userCodes: ['CS-NODE-001'] })), /重试/u)

  // 211 是普通重试，指引保留「点重试」（说的是真话）。
  assert.match(turnNoticeHint(summary({ needsUser: 1, userCodes: ['CS-GEN-211'] })), /重试/u)
  assert.match(turnNoticeHint(summary({ needsUser: 1, userCodes: ['CS-GEN-206'] })), /重试/u)
})
