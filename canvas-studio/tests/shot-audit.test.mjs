/**
 * CV-507：镜头机械审计纯函数测试。
 *
 * fixtures 直接取自《The Cycle of Love》真机 ASR 转写（~/.videobuddy/canvas-studio/
 * transcripts/asr-2026-12-08T*.json）——两个真实事故（台词重复 / 顺序颠倒）作为
 * 回归锚点：这两个缺陷当时都靠用户肉眼发现，本审计必须自动抓到。
 *
 * 运行：node --test tests/shot-audit.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  normalizeDialogueText,
  dialogueCoverage,
  auditDialogue,
  auditAspectRatio,
  combineAuditParts,
} from '../lib/shot-audit.js'
import { isShotCard } from '../lib/contracts/canvas.js'

const u = (startSec, endSec, text) => ({ startSec, endSec, text })

// ───────────────────────── 归一化与覆盖率 ─────────────────────────

test('normalizeDialogueText：去标点/空白/全角/大小写', () => {
  assert.equal(normalizeDialogueText('好玩，可惜周日之前就得回去了！'), '好玩可惜周日之前就得回去了')
  assert.equal(normalizeDialogueText('……这么说，你是金牛座。'), '这么说你是金牛座')
  assert.equal(normalizeDialogueText('ＡＢＣ Ｄｅｆ'), 'abcdef')
  assert.equal(normalizeDialogueText('嗯。'), '嗯')
})

test('dialogueCoverage：ASR 拆句不惩罚（短串按序包含在长串里 = 高覆盖）', () => {
  const line = normalizeDialogueText('好玩，可惜周日之前就得回去了，家里要在森林里给我办生日会。')
  // 真机 ASR 把一句拆成两个句段——每段对整句的覆盖率都应该很高。
  assert.ok(dialogueCoverage(normalizeDialogueText('可惜周日之前就得回去了'), line) >= 0.6, '拆出的前半句应高覆盖')
  assert.ok(dialogueCoverage(normalizeDialogueText('家里要在森林里给我办生日会'), line) >= 0.6, '拆出的后半句应高覆盖')
  // 不相关的话不该命中。
  assert.ok(dialogueCoverage(normalizeDialogueText('你从哪儿来'), line) < 0.6, '无关句不应命中')
})

// ───────────────────────── 台词审计（真机 fixture） ─────────────────────────

test('台词审计 FAIL·重复：真机 fixture（Sh3a 回答生成两遍）', () => {
  // 期望：一句长回答（Sh3a/Sh3b 拆分前是一个 shot 的绑定台词）。
  const expected = [{ id: 'V10', text: '好玩，可惜周日之前就得回去了，家里要在森林里给我办生日会。' }]
  // 真机 ASR（asr-2026-12-08T13-13-50）：同一句说了两遍（35.58–40.28 与 42.80–47.52）。
  const utterances = [
    u(35.58, 36.18, '好玩,'),
    u(36.38, 38.12, '可惜周日之前就得回去了'),
    u(38.12, 40.28, '家里要在森林里给我办生日会'),
    u(42.8, 43.54, '好玩,'),
    u(43.44, 45.36, '可惜周日之前就得回去了'),
    u(45.36, 47.52, '家里要在森林里给我办生日会'),
  ]
  const result = auditDialogue(expected, utterances)
  assert.equal(result.verdict, 'fail', `重复必须 FAIL，实得 ${result.verdict}：${result.summary}`)
  const repetition = result.issues.find((issue) => issue.kind === 'repetition')
  assert.ok(repetition !== undefined, '必须报出 repetition 条目')
  assert.ok(repetition.message.includes('2 次'), `应报出出现次数，实得：${repetition.message}`)
})

test('台词审计 FAIL·顺序颠倒：真机 fixture（Sh3b 先答后问）', () => {
  // 期望：他先问「森林？」她才答「嗯，很大一片」（剧本原意）。
  const expected = [
    { id: 'V11', text: '森林？' },
    { id: 'V12', text: '嗯，很大一片。' },
    { id: 'V13', text: '……这么说，你是金牛座。' },
  ]
  // 真机 ASR（asr-2026-12-08T10-01-27）：先「很大一片」后「森林」——顺序反了。
  const utterances = [
    u(0, 2.22, '嗯, 很大一片'),
    u(3.92, 4.88, '森林'),
    u(6.54, 9.66, '这么说, 你是金牛座'),
  ]
  const result = auditDialogue(expected, utterances)
  assert.equal(result.verdict, 'fail', `顺序颠倒必须 FAIL，实得 ${result.verdict}：${result.summary}`)
  assert.ok(result.issues.some((issue) => issue.kind === 'order'), '必须报出 order 条目')
})

test('台词审计 PASS：正常按序（含 ASR 拆句）', () => {
  const expected = [
    { id: 'V9', text: '觉得德里好玩吗？' },
    { id: 'V10', text: '好玩，可惜周日之前就得回去了，家里要在森林里给我办生日会。' },
    { id: 'V11b', text: '……下周？' },
    { id: 'V12', text: '嗯。' },
  ]
  // 一句长台词被 ASR 拆成两个句段 + 单字句「嗯」——都不该误报。
  const utterances = [
    u(0.44, 1.58, '觉得德里好玩吗?'),
    u(2.9, 3.3, '好玩,'),
    u(3.66, 6.34, '可惜周日之前就得回去了'),
    u(7.14, 9.18, '家里要在森林里给我办生日会'),
    u(9.4, 10.0, '下周?'),
    u(10.2, 10.6, '嗯'),
  ]
  const result = auditDialogue(expected, utterances)
  assert.equal(result.verdict, 'pass', `应 PASS，实得 ${result.verdict}：${result.summary}；issues=${JSON.stringify(result.issues)}`)
})

test('台词审计 WARN：缺句不 FAIL（可能拆进了相邻镜）', () => {
  const expected = [
    { id: 'V1', text: '觉得德里好玩吗？' },
    { id: 'V2', text: '好玩，可惜周日之前就得回去了，家里要在森林里给我办生日会。' },
  ]
  const utterances = [u(0.4, 1.6, '觉得德里好玩吗?')]
  const result = auditDialogue(expected, utterances)
  assert.equal(result.verdict, 'warn')
  assert.ok(result.issues.some((issue) => issue.kind === 'missing'))
})

test('台词审计 WARN：故事板外语句；单字噪声不计', () => {
  const expected = [{ id: 'V1', text: '你从哪儿来？' }]
  const utterances = [u(0, 1, '你从哪儿来?'), u(1.5, 2.0, '嗯'), u(2.4, 3.6, '今天天气真不错呀')]
  const result = auditDialogue(expected, utterances)
  assert.equal(result.verdict, 'warn')
  const extras = result.issues.filter((issue) => issue.kind === 'extra')
  assert.equal(extras.length, 1, `单字「嗯」不该计为故事板外语句，实得 ${JSON.stringify(extras)}`)
  assert.ok(extras[0].message.includes('今天天气'))
})

test('台词审计：空识别 WARN、无期望台词 skipped', () => {
  const empty = auditDialogue([{ id: 'V1', text: '你好' }], [])
  assert.equal(empty.verdict, 'warn')
  const skipped = auditDialogue([], [u(0, 1, '你好')])
  assert.equal(skipped.verdict, 'skipped')
})

// ───────────────────────── 画幅审计 ─────────────────────────

test('auditAspectRatio：横竖屏级偏差 FAIL，容差内通过，非法请求不猜', () => {
  const vertical = auditAspectRatio('9:16', 1920, 1080)
  assert.ok(vertical !== null && vertical.includes('画幅偏离'), `9:16 请求出 1920×1080 必须 FAIL，实得 ${String(vertical)}`)
  assert.ok(auditAspectRatio('9:16', 1080, 1920) === null, '方向一致应通过')
  assert.ok(auditAspectRatio('16:9', 1280, 720) === null)
  assert.ok(auditAspectRatio('16:9', 480, 864) !== null, '反向也 FAIL')
  assert.ok(auditAspectRatio('bad', 1920, 1080) === null, '解析不出请求画幅不判')
})

// ───────────────────────── 汇总 ─────────────────────────

test('combineAuditParts：取最差判级，细节逐条进 details', () => {
  const record = combineAuditParts([
    { name: '画幅', verdict: 'pass', summary: '一致' },
    { name: '台词', verdict: 'fail', summary: '台词审计 FAIL：重复', issues: [{ message: '台词「X」出现 2 次' }] },
  ])
  assert.equal(record.verdict, 'fail')
  assert.ok(record.summary.includes('画幅') && record.summary.includes('台词'))
  assert.ok(record.details.some((line) => line.includes('【画幅】')))
  assert.ok(record.details.some((line) => line.includes('出现 2 次')))
})

// ───────────────────────── 接线与纪律守卫（反变异） ─────────────────────────

test('接线守卫：persistGeneratedAsset 结算段必须调用机械审计并嵌入节点', async () => {
  const source = await readFile(new URL('../src/generate.ts', import.meta.url), 'utf8')
  assert.ok(source.includes('await runShotAudit('), '结算段必须调用机械审计（CV-507）')
  assert.ok(source.includes('...auditNodeField'), '审计结论必须经 auditNodeField 嵌进画布节点（shotAudit）')
  assert.ok(source.includes('result.audit'), '审计结论必须随回执返回')
})

test('纪律守卫：SKILL 明文禁止生成后自主质检 + qc_shot opt-in', async () => {
  const skill = await readFile(new URL('../skills/canvas-studio-creation/SKILL.md', import.meta.url), 'utf8')
  assert.ok(skill.includes('禁止生成后自主质检画面'), 'SKILL 工程卫生必须有禁检条目（CV-507）')
  assert.ok(skill.includes('禁止基于目测结论发起重出'), '必须禁止目测触发重出（D3）')
  assert.ok(skill.includes('不得据此发起重渲'), 'web-native 评审图例外必须写明不据此重渲（与 CV-507 对齐）')
  assert.ok(skill.includes('裁决权在用户'), '视觉裁决权必须明文交还用户（D4）')
  const hostTools = await readFile(new URL('../src/host-tools.ts', import.meta.url), 'utf8')
  assert.ok(hostTools.includes('opt-in：仅当用户明确要求'), 'qc_shot 必须降级为 opt-in（D5）')
})

test('契约守卫：分镜卡判定（血缘反查台词的入参形态）', () => {
  // isShotCard 只认 SEED_SHOT_TOOL / STORYBOARD_NODE_TOOL 两个 toolName（contracts/canvas.ts）。
  assert.equal(isShotCard({ toolName: 'submit_storyboard_for_approval' }), true)
  assert.equal(isShotCard({ toolName: 'video_composite' }), false)
})
