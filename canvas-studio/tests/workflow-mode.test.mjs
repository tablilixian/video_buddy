/**
 * workflow 契约单测：normalizeWorkflow 的宽松归一。
 *
 * 2026-12-22：执行模式（auto / confirm）已移除，`resolveSetModePatch` /
 * `normalizeWorkflowMode` 一并删除。本文件现在守三件事：
 *
 * 1. `normalizeWorkflow` 非法输入降级默认（既有语义回归）；
 * 2. 旧记录里的 `mode` 字段读时忽略、不进入返回对象（回放兼容，写回自然丢弃）；
 * 3. `pendingQuestion.options` 缺失时给出可见告警而非静默清空（CR-029）。
 *
 * 直连 Host 侧编译产物 lib/contracts/project.js。运行：
 * corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeWorkflow, WORKFLOW_DEFAULT } from '../lib/contracts/project.js'

test('normalizeWorkflow：非法输入降级默认（既有语义回归）', () => {
  assert.deepEqual(normalizeWorkflow(undefined), WORKFLOW_DEFAULT)
  assert.deepEqual(normalizeWorkflow(null), WORKFLOW_DEFAULT)
  assert.deepEqual(normalizeWorkflow('junk'), WORKFLOW_DEFAULT)
  assert.deepEqual(normalizeWorkflow({ state: 'nope' }), WORKFLOW_DEFAULT)
  assert.deepEqual(normalizeWorkflow({ state: 'keyframe_review' }), { state: 'keyframe_review' })
  assert.deepEqual(normalizeWorkflow({ state: 'executing' }), { state: 'executing' })
})

test('旧记录的 mode 字段读时忽略：不进入返回对象，写回时自然丢弃', () => {
  const workflow = normalizeWorkflow({ mode: 'auto', state: 'keyframe_review' })
  assert.deepEqual(workflow, { state: 'keyframe_review' })
  assert.equal('mode' in workflow, false)
})

test('normalizeWorkflow：pendingQuestion.options 缺失时给出可见告警而非静默清空（CR-029）', () => {
  // 正常路径（ask_user_choice）落盘前保证 options≥2；历史/脏数据缺 options 时
  // 必须打 warn，避免把空候选项静默写回 registry 造成「点选卡片无选项」。
  const warns = []
  const originalWarn = console.warn
  console.warn = (...args) => { warns.push(args) }
  try {
    const workflow = normalizeWorkflow({
      state: 'storyboarding',
      pendingQuestion: { id: 'q1', question: '选一个？' },
    })
    assert.deepEqual(workflow.pendingQuestion?.options, [], '仍以空数组降级（字段类型契约）')
  } finally {
    console.warn = originalWarn
  }
  assert.equal(warns.length, 1, 'options 缺失应触发一次可见告警')
  assert.match(String(warns[0]?.[0]), /pendingQuestion\.options/u)
})

test('normalizeWorkflow：options 为合法数组时正常归一化，不打告警（CR-029 回归）', () => {
  const warns = []
  const originalWarn = console.warn
  console.warn = (...args) => { warns.push(args) }
  try {
    const workflow = normalizeWorkflow({
      pendingQuestion: { id: 'q1', question: '选一个？', options: ['A', 'B（推荐）'] },
    })
    assert.deepEqual(workflow.pendingQuestion?.options, ['A', 'B（推荐）'])
  } finally {
    console.warn = originalWarn
  }
  assert.equal(warns.length, 0, '合法 options 不应触发告警')
})
