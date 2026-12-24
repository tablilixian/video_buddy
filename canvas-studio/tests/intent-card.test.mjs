/**
 * 一次性意图卡（confirm_intent_card）的 Host 侧行为闸。
 *
 * 2026-12-22：执行模式（auto / confirm）已移除 —— 意图卡是阶段一唯一必调的计划内
 * 打断（真实弹卡阻塞）。本文件保留意图卡字段透传、时长基准解析、布局与文案守卫，
 * 以及旧会话回放用的只读兼容常量（`AUTO_ANSWER_MARKER` / `AUTO_ANSWER_OPTION_PATTERN`）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AUTO_ANSWER_MARKER,
  AUTO_ANSWER_OPTION_PATTERN,
  intentCardDurationSeconds,
} from '../lib/studio-defaults.js'
import { normalizeWorkflow } from '../lib/contracts/project.js'
import { intentCardSections, intentFieldEditable, intentFieldOptions } from '../lib/intent-card-layout.js'

const FIELDS = [
  { key: 'duration', value: '45s', source: 'explicit' },
  { key: 'voice', value: '缺省女声', source: 'needsUser' },
  { key: 'audience', value: '泛科普观众', source: 'inferred' },
]

test('旧会话回放只读兼容：标记与摘取正则保留，不再生成新 marker', () => {
  assert.equal(AUTO_ANSWER_MARKER, '（放手跑模式）')
  const legacy = `${AUTO_ANSWER_MARKER}不提问，已直接按默认值取「全部采用默认假设」的意图卡`
  const matched = AUTO_ANSWER_OPTION_PATTERN.exec(legacy)
  assert.ok(matched !== null, '旧自动应答文本必须仍能摘出默认值（客户端窄条回放依赖）')
  assert.equal(matched[1], '全部采用默认假设')
})

test('normalizeWorkflow 透传意图卡字段（落盘后客户端才拿得到）', () => {
  const workflow = normalizeWorkflow({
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
    pendingQuestion: { id: 'q2', question: 'x', options: [], fields: [null, 42, { key: 'k' }] },
  })
  assert.equal(workflow.pendingQuestion.fields.length, 3)
  assert.equal(workflow.pendingQuestion.fields[0].key, '')
  assert.equal(workflow.pendingQuestion.fields[2].source, 'inferred')
  assert.equal(workflow.pendingQuestion.fields[2].value, '')
})

test('普通单题点选不因意图卡改动多出 fields 字段', () => {
  const workflow = normalizeWorkflow({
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

test('B1 路线判定：澄清规则写清三路线与 web-native 出口，Remotion 旧口径已退出', () => {
  assert.match(clarificationText, /路线判定（2026-12-24 B1 修订）/u)
  for (const route of ['web-native', 'canvas', 'mixed']) {
    assert.ok(clarificationText.includes(route), `澄清规则必须包含路线 ${route}`)
  }
  assert.ok(clarificationText.includes('web_write_shot_html'))
  assert.ok(clarificationText.includes('web_render_timeline'))
  assert.doesNotMatch(
    clarificationText,
    /code-driven-explainer|render_composition|scaffold_manifest|manifest\.json/u,
    '退役 Remotion 路线不得继续出现在澄清主规则里',
  )
})

test('G 决胜条款把路线修正指向 route-only 规则，不另开第二套口径', () => {
  assert.match(clarificationText, /只按 `intent-card\.md` §「路线修正」重问 `route` 字段，禁止重发整张卡/u)
})

test('意图卡字段硬上限已放宽到 1–16 项（mixed 场景 13 字段不再被误拒）', () => {
  const source = readFileSync(new URL('../src/host-tools.ts', import.meta.url), 'utf8')
  assert.match(source, /fields\.length > 16/u)
  assert.match(source, /fields 需要 1–16 项/u)
  assert.match(source, /1–16 项、key 唯一/u)
})
