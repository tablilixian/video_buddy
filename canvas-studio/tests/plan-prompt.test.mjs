/**
 * CV-099/CV-100：项目预置（plan-prompt 纯函数）与工作流状态迁移（REQ-022 三态）
 * 的单元测试。直连 Host 侧编译产物 lib/。运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeWorkflow } from '../lib/contracts/project.js'
import { planSectionText, PLAN_SECTION_NAME, PLAN_SECTION_ORDER } from '../lib/plan-prompt.js'

test('CV-099 planSectionText：无预置返回空串（不注入小节）', () => {
  assert.equal(planSectionText(undefined), '')
  assert.equal(planSectionText({}), '')
})

test('CV-099 planSectionText：仅画幅时不含时长 bullet 与镜头数推导', () => {
  const text = planSectionText({ aspectRatio: '9:16' })
  assert.ok(text.includes('9:16'))
  assert.ok(!text.includes('目标总时长：'))
  assert.ok(!text.includes('建议镜头数'))
})

test('CV-099/CV-526 planSectionText：30s 预置给出 2–5 镜/生成单元推导与跳过规则', () => {
  const text = planSectionText({ aspectRatio: '16:9', targetDuration: 30 })
  assert.ok(text.includes('16:9'))
  assert.ok(text.includes('30 秒'))
  assert.ok(text.includes('2–5 镜'))
  assert.ok(text.includes('跳过'))
  // renderPrompt 严格解析变量引用，小节文本禁用 {{ }}
  assert.ok(!text.includes('{{'))
})

test('CV-099/CV-526 planSectionText：15s 下限为 1 镜（ceil(15/15)），上界按 6s 常规推为 1–3 镜', () => {
  const text = planSectionText({ targetDuration: 15 })
  assert.ok(text.includes('1–3 镜'))
})

test('CV-099 小节命名与顺序：命名空间化 + 落在工具指引带', () => {
  assert.equal(PLAN_SECTION_NAME, 'canvas-studio:project-plan')
  assert.ok(Number.isFinite(PLAN_SECTION_ORDER) && PLAN_SECTION_ORDER >= 100 && PLAN_SECTION_ORDER < 200)
})

test('REQ-022：已删状态 script_review 迁移到 storyboarding', () => {
  assert.equal(normalizeWorkflow({ mode: 'confirm', state: 'script_review' }).state, 'storyboarding')
  // 脏数据仍降级 storyboarding
  assert.equal(normalizeWorkflow({ mode: 'confirm', state: 'screenplay' }).state, 'storyboarding')
})

test('2026-12-22：旧记录的 mode 字段读时忽略，normalizeWorkflow 不产出 mode', () => {
  const workflow = normalizeWorkflow({ mode: 'auto', state: 'storyboarding' })
  assert.equal('mode' in workflow, false, '旧记录里的 mode 字段读时忽略、不落回契约')
  assert.equal(workflow.state, 'storyboarding')
  assert.equal(normalizeWorkflow({ mode: 'confirm', state: 'keyframe_review' }).state, 'keyframe_review')
})
