/**
 * CV-524：阶段预算泛化（S1–S5）行为级测试。
 *
 * 口径（见 docs/plans/2026-12-15-阶段预算泛化与11步知识本章卡-方案.md）：
 * - S1 交付前与旧口径一致；交付后按静态工具映射归属阶段，未映射工具计当前活跃阶段；
 * - 交付只认成功（post-execute 记录）；失败交付按 1 次非分册非交付调用计；
 * - 首次交付解锁产出闸，但阶段总闸不因交付重置；
 * - 控制 / 免计次工具（含 web_preview_open）永远放行；下游不设墙钟。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  judgeStageBudget, recordStageToolResult, finishStoryboardStage,
  resetStageBudgetForTests, stageBudgetSnapshot, stageBudgetStagesSnapshot,
  STAGE_BUDGET_LIMITS, STAGE_DELIVERABLES,
  stageBudgetRejectText, stageKnowledgeRejectText,
} from '../lib/stage-budget.js'

const KEY = 's-downstream'
const base = (over = {}) => ({ creationSession: true, sessionKey: KEY, now: 1_000_000, ...over })

function start(over = {}) {
  resetStageBudgetForTests()
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base(over)).block, false)
}

function deliver(name, over = {}) {
  const verdict = judgeStageBudget(name, {}, base(over))
  assert.equal(verdict.block, false, `交付物 ${name} 必须放行`)
  recordStageToolResult(name, true, KEY)
}

function passS1(over = {}) {
  start(over)
  deliver('write_storyboard', over)
}

function stages() {
  return stageBudgetStagesSnapshot(KEY)
}

test('CV-524：非创作会话零影响（下游也不设预算）', () => {
  resetStageBudgetForTests()
  for (const name of ['confirm_intent_card', 'write_storyboard', 'bash', 'bash', 'bash', 'bash', 'bash']) {
    assert.equal(judgeStageBudget(name, { command: 'x' }, base({ creationSession: false })).block, false)
  }
  assert.equal(stageBudgetSnapshot(KEY).active, false)
})

test('CV-524：S1 成功交付后活跃阶段切到 S2，交付物不计次', () => {
  passS1()
  assert.deepEqual(stageBudgetSnapshot(KEY).delivered, ['S1'])
  assert.equal(stageBudgetSnapshot(KEY).activeStage, 'S2')
  assert.equal(stageBudgetSnapshot(KEY).active, false, 'S1 已交付，旧快照 active=false')

  const verdict = judgeStageBudget('image_generate', { prompt: 'x' }, base())
  assert.equal(verdict.block, false)
  assert.equal(stages().stages.S2.nonKnowledge, 0, '交付物不计非分册非交付次数')
  recordStageToolResult('image_generate', true, KEY)
  assert.equal(stages().stages.S2.delivered, true, '成功交付记录 S2')
  assert.equal(stages().stages.S2.preDelivery, 0)
})

test('CV-524：S2 交付后总闸不因交付重置，超总闸的第 N+1 次非交付调用被拒且回执点名本阶段交付物', () => {
  passS1()
  // 每次交付都不计次，但也不重置总闸
  for (let i = 0; i < 3; i += 1) {
    assert.equal(judgeStageBudget('web_write_shot_html', {}, base()).block, false)
    recordStageToolResult('web_write_shot_html', true, KEY)
  }
  assert.equal(stages().stages.S2.nonKnowledge, 0)
  for (let i = 0; i < STAGE_BUDGET_LIMITS.S2.nonKnowledge; i += 1) {
    const verdict = judgeStageBudget('read_image', { image_path: '/tmp/a.png' }, base())
    assert.equal(verdict.block, false, `S2 第 ${i + 1} 次非交付调用应放行`)
  }
  const over = judgeStageBudget('read_image', { image_path: '/tmp/b.png' }, base())
  assert.equal(over.block, true, '超过 S2 总闸必须拒收')
  assert.ok(over.reason.startsWith(stageBudgetRejectText('S2', 'total')), '回执沿用阶段拒收原文案 + CV-525 余额/解锁尾部')
  assert.match(over.reason, /阶段预算：/u)
  for (const tool of ['image_generate', 'web_write_shot_html', 'web_render_shot', 'step-cards.md']) {
    assert.ok(over.reason.includes(tool), `S2 回执缺 ${tool}`)
  }
  // 交付通道仍开
  assert.equal(judgeStageBudget('web_render_shot', {}, base()).block, false)
})

test('CV-524：产出闸（交付前 3 次）超限被拒，交付成功后解锁（总闸继续累计）', () => {
  passS1()
  for (let i = 0; i < 3; i += 1) {
    assert.equal(judgeStageBudget('read_image', { image_path: `/tmp/${i}.png` }, base()).block, false)
  }
  assert.equal(stages().stages.S2.preDelivery, 3)
  const blocked = judgeStageBudget('media_probe', { path: '/tmp/a.mp4' }, base())
  assert.equal(blocked.block, true)
  assert.match(blocked.reason, /交付前已用完 3 次/u)
  assert.match(blocked.reason, /web_write_shot_html/u)
  // 交付物放行；成功交付后退出产出闸
  deliver('web_write_shot_html')
  assert.equal(stages().stages.S2.delivered, true)
  const after = judgeStageBudget('media_probe', { path: '/tmp/a.mp4' }, base())
  assert.equal(after.block, false, '交付后退出产出闸')
  assert.equal(stages().stages.S2.preDelivery, 3, 'preDelivery 不再累加')
  assert.equal(stages().stages.S2.nonKnowledge, 4, '总闸继续累计（3 次产出闸阶段 + 1）')
})

test('CV-524：失败交付不推进阶段，按 1 次非分册非交付调用计入', () => {
  passS1()
  assert.equal(judgeStageBudget('web_write_shot_html', {}, base()).block, false)
  recordStageToolResult('web_write_shot_html', false, KEY)
  assert.equal(stages().stages.S2.delivered, false, '失败不交付')
  assert.equal(stages().stages.S2.nonKnowledge, 1)
  assert.equal(stages().stages.S2.preDelivery, 1)
  for (let i = 0; i < 2; i += 1) {
    assert.equal(judgeStageBudget('read_image', {}, base()).block, false)
  }
  assert.equal(judgeStageBudget('read_image', {}, base()).block, true, '失败交付占了产出闸额度')
})

test('CV-524：web-native 路线按 S2→S3→S4 推进，不会被 S2 的 remotion 交付物卡死', () => {
  passS1()
  deliver('web_write_shot_html')
  // 预览免计次：反复预览都不计
  for (let i = 0; i < 5; i += 1) {
    assert.equal(judgeStageBudget('web_preview_open', { shotId: 'S1-Sh1' }, base()).block, false)
  }
  assert.equal(stages().stages.S2.nonKnowledge, 0, 'web_preview_open 免计次')
  assert.equal(judgeStageBudget('web_render_shot', { shotId: 'S1-Sh1', quality: 'high' }, base()).block, false)
  recordStageToolResult('web_render_shot', true, KEY)
  // 第二轮逐镜 HTML 修稿（交付物仍放行）
  deliver('web_write_shot_html')
  assert.equal(stages().stages.S2.delivered, true)
  // 声音文案
  deliver('write_script')
  deliver('tts_narration')
  assert.equal(stages().stages.S3.delivered, true)
  // 合成交付
  assert.equal(judgeStageBudget('web_render_timeline', { quality: 'high' }, base()).block, false)
  recordStageToolResult('web_render_timeline', true, KEY)
  assert.equal(stages().stages.S4.delivered, true)
  assert.equal(stageBudgetSnapshot(KEY).delivered.includes('S4'), true)
  // 成片只 probe 一次：交付后通用工具计 S4 总闸（8），不误伤
  assert.equal(judgeStageBudget('media_probe', { path: 'deliver/final.mp4' }, base()).block, false)
})

test('CV-524：跳阶段路线（scaffold→render）按静态映射记 S4，不落入 S2', () => {
  passS1()
  for (let i = 0; i < 3; i += 1) {
    assert.equal(judgeStageBudget('scaffold_manifest', {}, base()).block, false)
  }
  assert.equal(stages().stages.S4.preDelivery, 3, 'scaffold_manifest 归 S4')
  assert.equal(stages().stages.S2.preDelivery, 0, '不误记 S2')
  const blocked = judgeStageBudget('validate_manifest', {}, base())
  assert.equal(blocked.block, true)
  assert.match(blocked.reason, /合成交付/u)
  assert.match(blocked.reason, /render_composition/u)
  // render_composition 是 S4 交付物，仍放行；成功即解锁
  deliver('render_composition')
  assert.equal(stages().stages.S4.delivered, true)
  assert.equal(judgeStageBudget('patch_spec_section', {}, base()).block, false)
})

test('CV-524：交错执行（S2→S3→回 S2）状态按阶段保留，不串行化', () => {
  passS1()
  deliver('image_generate')
  deliver('tts_narration')
  assert.equal(stages().activeStage, 'S3')
  // 回 S2 改图：交付物放行，活跃阶段切回 S2
  deliver('image_generate')
  assert.equal(stages().activeStage, 'S2')
  const beforeS3 = stages().stages.S3.nonKnowledge
  // 通用工具计当前活跃阶段 S2
  assert.equal(judgeStageBudget('media_probe', {}, base()).block, false)
  assert.equal(stages().stages.S2.nonKnowledge, 1)
  assert.equal(stages().stages.S3.nonKnowledge, beforeS3, 'S3 计数不被串到')
})

test('CV-524：控制 / 免计次工具永远放行且不计数', () => {
  passS1()
  for (const [name, args] of [
    ['write_note', { title: 't', body: 'b' }],
    ['ask_user_choice', { question: 'q', options: ['a'] }],
    ['submit_keyframes_for_approval', {}],
    ['web_preview_open', { shotId: 'S1-Sh1' }],
  ]) {
    assert.equal(judgeStageBudget(name, args, base()).block, false, `${name} 必须放行`)
  }
  assert.equal(stages().stages.S2.nonKnowledge, 0)
  assert.equal(stages().stages.S2.preDelivery, 0)
})

test('CV-524：分册读取按阶段计上限（S2 第 9 次被拒，回执点名交付物）', () => {
  passS1()
  for (let i = 0; i < STAGE_BUDGET_LIMITS.S2.knowledgeReads; i += 1) {
    assert.equal(judgeStageBudget('read', { file_path: '/repo/skills/canvas-studio-creation/references/toolchain-shots.md' }, base()).block, false)
  }
  const over = judgeStageBudget('read', { file_path: '/repo/skills/canvas-studio-creation/references/web-native-authoring.md' }, base())
  assert.equal(over.block, true)
  assert.ok(over.reason.startsWith(stageKnowledgeRejectText('S2')))
  assert.match(over.reason, /阶段预算：/u)
  assert.match(over.reason, /image_generate/u)
  // 2026-12-22：skill 加载不占分册额度，分册打满后仍放行
  assert.equal(judgeStageBudget('skill', { name: 'x' }, base()).block, false)
})

test('CV-524：重调 confirm_intent_card 只重置 S1，S2–S5 状态保留', () => {
  passS1()
  deliver('image_generate')
  assert.equal(judgeStageBudget('media_probe', {}, base()).block, false)
  assert.equal(stages().stages.S2.nonKnowledge, 1)
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base()).block, false)
  assert.equal(stages().activeStage, 'S1')
  assert.equal(stages().stages.S1.delivered, false)
  assert.equal(stages().stages.S1.nonKnowledge, 0)
  assert.equal(stages().stages.S2.delivered, true, 'S2 交付态保留')
  assert.equal(stages().stages.S2.nonKnowledge, 1, 'S2 计数保留')
})

test('CV-524：下游不设墙钟（S1 交付后超过墙钟上限仍按调用数判定）', () => {
  passS1()
  const late = base({ now: 1_000_000 + 999_999 })
  assert.equal(judgeStageBudget('image_generate', {}, late).block, false, 'S2 不卡墙钟')
  deliver('image_generate', late)
  assert.equal(judgeStageBudget('read_image', {}, base({ now: 9_000_000 })).block, false, 'S2 无墙钟')
})

test('CV-524：会话隔离 + 交付物表覆盖 web-native / 写文案', () => {
  passS1()
  for (let i = 0; i < 4; i += 1) judgeStageBudget('read_image', {}, base())
  assert.equal(judgeStageBudget('read_image', {}, base({ sessionKey: 'other' })).block, false, '未开始会话不设预算')
  for (const tool of ['web_write_shot_html', 'web_render_shot', 'write_script']) {
    assert.ok(Object.values(STAGE_DELIVERABLES).some((list) => list.includes(tool)), `${tool} 必须在交付物表里`)
  }
})

test('CV-524：旧 finishStoryboardStage API 仍可结束 S1 并切到 S2', () => {
  start()
  finishStoryboardStage(KEY)
  assert.equal(stageBudgetSnapshot(KEY).active, false)
  assert.equal(stageBudgetSnapshot(KEY).activeStage, 'S2')
  assert.equal(judgeStageBudget('bash', { command: 'echo hi' }, base()).block, false)
})
