/**
 * 一次性意图卡（confirm_intent_card）的 Host 侧行为闸。
 *
 * 守的是三件会被「顺手改坏」的事：
 * 1. confirm 模式必须真的弹卡 —— auto 判定若放宽，用户会被静默跳过核对；
 * 2. auto 模式必须把默认值 JSON 与「落便签」指令一起回给模型 —— 少了任一半，
 *    模型下一轮会再问一次（这正是 35 步的来源之一）；
 * 3. 生成侧措辞必须命中客户端窄条的摘取正则（与 question-result.test.mjs 成对）。
 *
 * 全部是行为断言：把实现里的任一半删掉都会变红，不检查「源码里有没有这行字」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AUTO_ANSWER_MARKER,
  AUTO_ANSWER_OPTION_PATTERN,
  autoIntentCardAnswerFor,
  intentCardDurationSeconds,
} from '../lib/studio-defaults.js'
import { normalizeWorkflow } from '../lib/contracts/project.js'
import { intentCardSections, intentFieldEditable, intentFieldOptions } from '../lib/intent-card-layout.js'

const FIELDS = [
  { key: 'duration', value: '45s', source: 'explicit' },
  { key: 'voice', value: '缺省女声', source: 'needsUser' },
  { key: 'audience', value: '泛科普观众', source: 'inferred' },
]

test('confirm 模式返回 null —— 必须真的弹卡，不许自动放行', () => {
  assert.equal(autoIntentCardAnswerFor({ mode: 'confirm', fields: FIELDS }), null)
})

test('auto 模式不等待用户：带标记、默认答案 JSON、并明确要求落便签后继续', () => {
  const text = autoIntentCardAnswerFor({ mode: 'auto', fields: FIELDS })
  assert.ok(text !== null)
  assert.ok(text.startsWith(AUTO_ANSWER_MARKER), '缺标记 ⇒ 客户端不会把卡片降级为窄条')
  assert.ok(text.includes('"duration":"45s"'), '默认值没回给模型 ⇒ 它下一轮只能再问一次')
  assert.ok(text.includes('"voice":"缺省女声"'))
  assert.ok(text.includes('write_note'), '没让模型落假设便签 ⇒ 意图不可追溯')
  assert.ok(text.includes('不要再向用户提出任何问题'), '没封堵再提问 ⇒ 轮次预算失效')
})

test('auto 文本命中客户端窄条的摘取正则（生成侧 / 消费侧成对）', () => {
  const text = autoIntentCardAnswerFor({ mode: 'auto', fields: FIELDS })
  const matched = AUTO_ANSWER_OPTION_PATTERN.exec(text ?? '')
  assert.ok(matched !== null, '改了措辞就摘不出默认值 —— 客户端窄条会显示空')
  assert.equal(matched[1], '全部采用默认假设')
})

test('字段为空时 auto 仍给出合法 JSON，不把 turn 带崩', () => {
  const text = autoIntentCardAnswerFor({ mode: 'auto', fields: [] })
  assert.ok(text !== null && text.includes('{}'))
})

test('normalizeWorkflow 透传意图卡字段（落盘后客户端才拿得到）', () => {
  const workflow = normalizeWorkflow({
    mode: 'confirm',
    pendingQuestion: {
      id: 'q1',
      question: '请核对',
      options: ['按卡片继续'],
      fields: [{ key: 'duration', label: '时长', value: '45s', source: 'explicit', reason: '用户原话' }],
    },
  })
  assert.equal(workflow.pendingQuestion.fields.length, 1)
  assert.deepEqual(workflow.pendingQuestion.fields[0], {
    key: 'duration', label: '时长', value: '45s', source: 'explicit', reason: '用户原话',
  })
})

test('脏字段宽松降级，不带崩工作流状态（历史/异常数据只影响新项目）', () => {
  const workflow = normalizeWorkflow({
    mode: 'confirm',
    pendingQuestion: { id: 'q2', question: 'x', options: [], fields: [null, 42, { key: 'k' }] },
  })
  assert.equal(workflow.pendingQuestion.fields.length, 3)
  assert.equal(workflow.pendingQuestion.fields[0].key, '')
  assert.equal(workflow.pendingQuestion.fields[2].source, 'inferred')
  assert.equal(workflow.pendingQuestion.fields[2].value, '')
})

test('普通单题点选不因意图卡改动多出 fields 字段', () => {
  const workflow = normalizeWorkflow({
    mode: 'confirm',
    pendingQuestion: { id: 'q3', question: 'x', options: ['A', 'B'], answer: 'A' },
  })
  assert.equal(workflow.pendingQuestion.fields, undefined)
  assert.equal(workflow.pendingQuestion.answer, 'A')
})

// ── S4（2026-11-28 拍 3）：意图卡确认时长 → 基准解析口径 ──────────────────

test('intentCardDurationSeconds：自由文本取首个「数字+秒/s」（总时长总是最先说）', () => {
  // 2026-11-27 会话第二张卡的原话形态：
  assert.equal(intentCardDurationSeconds({ duration: '68s = 钩子3s(1屏) + 4知识点各15s(4屏) + 结尾5s(1屏)' }), 68)
  // 首张卡（挂死那张）的形态：
  assert.equal(intentCardDurationSeconds({ duration: '80 秒（钩子 8s + 4 个知识点各约 15s + 收尾 8s）' }), 80)
  assert.equal(intentCardDurationSeconds({ 目标时长: '约 90 秒' }), 90)
  assert.equal(intentCardDurationSeconds({ duration: 90 }), 90)
  assert.equal(intentCardDurationSeconds({ duration: '长度自己决定' }), undefined)
  assert.equal(intentCardDurationSeconds({ other: '68s' }), undefined, '没有时长键 ⇒ 不猜')
  assert.equal(intentCardDurationSeconds(undefined), undefined)
  assert.equal(intentCardDurationSeconds({ duration: '0s' }), undefined)
})

const ALL_SECTIONS = [
  { key: 'voice', label: '音色', value: '男声', source: 'needsUser' },
  { key: 'audience', label: '受众', value: '六年级', source: 'inferred' },
  { key: 'aspect', label: '画幅', value: '16:9', source: 'explicit' },
  { key: 'duration', label: '时长', value: '80s', source: 'conflict' },
  { key: 'quality', label: '画质', value: '1080p', source: 'defaults' },
  { key: 'weird', label: '脏值', value: 'x', source: 'unknown' },
]

test('首屏只展开 needsUser / inferred，其余含脏 source 全部折叠', () => {
  const { primary, more } = intentCardSections(ALL_SECTIONS)
  assert.deepEqual(primary.map(f => f.key), ['voice', 'audience'])
  assert.deepEqual(more.map(f => f.key), ['aspect', 'duration', 'quality', 'weird'])
})

test('显式与缺省只读、冲突可改、kind:readonly 硬锁', () => {
  assert.equal(intentFieldEditable(ALL_SECTIONS[0]), true)
  assert.equal(intentFieldEditable(ALL_SECTIONS[1]), true)
  assert.equal(intentFieldEditable(ALL_SECTIONS[2]), false)
  assert.equal(intentFieldEditable(ALL_SECTIONS[3]), true)
  assert.equal(intentFieldEditable(ALL_SECTIONS[4]), false)
  assert.equal(intentFieldEditable({ ...ALL_SECTIONS[0], kind: 'readonly' }), false)
})

test('候选项过滤脏值并封顶 8 项', () => {
  assert.deepEqual(intentFieldOptions({ ...ALL_SECTIONS[0], options: [' 男声', '', '女声', null, '旁白'] }), ['男声', '女声', '旁白'])
  assert.deepEqual(intentFieldOptions(ALL_SECTIONS[0]), [])
  assert.equal(intentFieldOptions({ ...ALL_SECTIONS[0], options: Array.from({ length: 12 }, (_, i) => `o${i}`) }).length, 8)
})

test('normalizeWorkflow 透传 options，脏值只留非空字符串', () => {
  const workflow = normalizeWorkflow({
    mode: 'confirm',
    pendingQuestion: {
      id: 'q4',
      question: 'x',
      options: [],
      fields: [
        { key: 'voice', label: '音色', value: '男声', source: 'needsUser', kind: 'choice', options: ['男声', '女声'] },
        { key: 'quality', label: '画质', value: '', source: 'inferred', options: ['1080p', 3, '', '720p'] },
      ],
    },
  })
  assert.deepEqual(workflow.pendingQuestion.fields[0].options, ['男声', '女声'])
  assert.deepEqual(workflow.pendingQuestion.fields[1].options, ['1080p', '720p'])
})

// ── CV-502 · G/H 路由分流的 skill 文案闸 ──

const SKILL_REFS = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'canvas-studio-creation', 'references')
const clarificationText = readFileSync(join(SKILL_REFS, 'clarification.md'), 'utf8')

test('G 决定性技术约束决胜条款：自定义矢量/旋转轴/精确 transform-origin/自由排版 → web-native', () => {
  assert.match(clarificationText, /决胜条款（决定性技术约束，CV-502 G）/u)
  for (const term of ['自定义矢量', '非中心旋转轴', '精确 `transform-origin`', '自由排版']) {
    assert.ok(clarificationText.includes(term), `决胜表必须点名 ${term}`)
  }
  assert.match(clarificationText, /\*\*web-native\*\*（?`web_write_shot_html`/u)
  assert.match(clarificationText, /标准图表 \/ 字幕卡 \/ 时间轴/u)
  assert.match(clarificationText, /\*\*按镜判\*\*/u, '按镜判不能退化成整片一刀切')
  assert.match(clarificationText, /决定性技术约束 > 模板 \/ 配方 \/ 卡的 ✅ 命中数 > 模型偏好/u)
})

test('G 决胜条款把路线修正指向 route-only 规则，不另开第二套口径', () => {
  assert.match(clarificationText, /只按 `intent-card\.md` §「路线修正」重问 `route` 字段，禁止重发整张卡/u)
})
