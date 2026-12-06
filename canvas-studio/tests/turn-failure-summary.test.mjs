import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeTurnFailures, failureSummaryNote } from '../lib/turn-failure-summary.js'
// 触发 catalog 自注册（codeRecoverableBy 的规格来源）。
import '../lib/errors/catalog.js'

test('取消类失败被忽略（不是故障）', () => {
  const summary = summarizeTurnFailures([
    { type: 'failure', toolName: 'image_generate', code: 'CS-GEN-207', cancelled: true },
    { type: 'failure', toolName: 'image_generate', code: 'TOOL_ABORTED', cancelled: true },
  ])
  assert.deepEqual(summary, { healed: 0, agentPending: 0, needsUser: 0, terminal: 0, unknown: 0, userCodes: [], hints: [] })
})

test('AI 可修失败只有在同轮同名工具后续成功后才算已处理', () => {
  const pending = summarizeTurnFailures([
    { type: 'failure', toolName: 'write_script', code: 'CS-AGENT-FIX' },
  ])
  assert.equal(pending.agentPending, 1)
  assert.equal(pending.healed, 0)

  const healed = summarizeTurnFailures([
    { type: 'failure', toolName: 'write_script', code: 'CS-AGENT-FIX' },
    { type: 'success', toolName: 'write_script' },
  ])
  assert.equal(healed.agentPending, 0)
  assert.equal(healed.healed, 1)
  // 其他工具的成功不能顺手抹掉这条失败。
  const otherSuccess = summarizeTurnFailures([
    { type: 'failure', toolName: 'write_script', code: 'CS-AGENT-FIX' },
    { type: 'success', toolName: 'qc_shot' },
  ])
  assert.equal(otherSuccess.agentPending, 1)
  assert.equal(otherSuccess.healed, 0)
})

test('后一次成功只结算最近一条同工具未决失败', () => {
  const summary = summarizeTurnFailures([
    { type: 'failure', toolName: 'write_script', code: 'CS-AGENT-FIX' },
    { type: 'failure', toolName: 'write_script', code: 'CS-AGENT-FIX' },
    { type: 'success', toolName: 'write_script' },
  ])
  assert.equal(summary.healed, 1)
  assert.equal(summary.agentPending, 1)
})

test('需要用户处理与终态错误分别归类，且不被后续成功自动消除', () => {
  const summary = summarizeTurnFailures([
    { type: 'failure', toolName: 'write_storyboard', code: 'CS-STORY-001' },
    { type: 'failure', toolName: 'write_storyboard', code: 'CS-STORY-002' },
    { type: 'failure', toolName: 'write_storyboard', code: 'CS-STORY-001' },
    { type: 'success', toolName: 'write_storyboard' },
  ])
  assert.equal(summary.needsUser, 2)
  assert.equal(summary.terminal, 1)
  assert.equal(summary.healed, 0)
  assert.deepEqual(summary.userCodes, ['CS-STORY-001'], '用户可修码去重并按出现序保留')
})

test('仅 agent 受众的错误不算「需要你处理」（F1/F3 口径一致）', () => {
  const summary = summarizeTurnFailures([
    { type: 'failure', toolName: 'attach_canvas_asset', code: 'CS-USER-002' },
    { type: 'failure', toolName: 'write_note', code: 'CS-TOOL-PARAMS' },
  ])
  assert.equal(summary.needsUser, 0)
  assert.deepEqual(summary.userCodes, [])
  assert.equal(summary.agentPending, 2)
})

test('无码 / 非本系统码归 unknown，不声称已自愈', () => {
  const summary = summarizeTurnFailures([
    { type: 'failure', toolName: 'image_generate' },
    { type: 'failure', toolName: 'image_generate', code: 'SOME_FRAMEWORK_CODE' },
    { type: 'success', toolName: 'image_generate' },
  ])
  assert.equal(summary.unknown, 2)
  assert.equal(summary.healed, 0)
})

test('hints 最多 3 条，含工具名与错误码', () => {
  const summary = summarizeTurnFailures([
    { type: 'failure', toolName: 'a', code: 'CS-AGENT-FIX' },
    { type: 'failure', toolName: 'b', code: 'CS-STORY-001' },
    { type: 'failure', toolName: 'c', code: 'CS-STORY-002' },
    { type: 'failure', toolName: 'd', code: 'CS-AGENT-FIX' },
  ])
  assert.deepEqual(summary.hints, ['a · CS-AGENT-FIX', 'b · CS-STORY-001', 'c · CS-STORY-002'])
})

test('回执文案：无失败为空串；仅自愈时补「无需操作」', () => {
  assert.equal(failureSummaryNote({ healed: 0, agentPending: 0, needsUser: 0, terminal: 0, unknown: 0, hints: [] }), '')

  const onlyHealed = failureSummaryNote({ healed: 2, agentPending: 0, needsUser: 0, terminal: 0, unknown: 0, hints: [] })
  assert.equal(onlyHealed, '本轮 2 处已由 agent 自行处理，无需操作')

  const mixed = failureSummaryNote({ healed: 1, agentPending: 1, needsUser: 1, terminal: 1, unknown: 1, hints: [] })
  assert.match(mixed, /1 处需要你处理/)
  assert.match(mixed, /1 处仍在处理/)
  assert.match(mixed, /1 处操作已终止/)
  assert.match(mixed, /1 处未能归类/)
  assert.match(mixed, /1 处已由 agent 自行处理/)
  assert.ok(!mixed.includes('无需操作'))
})
