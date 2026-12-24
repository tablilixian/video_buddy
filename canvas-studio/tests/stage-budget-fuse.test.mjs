/**
 * 2026-12-23 阶段预算收敛：全阶段三条熔断（F1 同参失败 / F2 无进展空转 / F3 同目标重复生成）。
 *
 * 熔断不是配额：命中只说明「在死循环或重复烧钱」，拒收回执点名工具与目标；用户新动作
 * （真人消息 / 手动改画布）清空计数；`authorized` 只放开阶段一配额与墙钟，三条熔断（含 F2）仍生效。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  authorizeStageBudgetIfStuck, extendStageBudgetOnUserRequest, judgeStageBudget, markStoryboardDelivered,
  noteRealUserMessage, noteUserCanvasAction, recordToolOutcome, resetStageBudgetForTests, stageBudgetSnapshot,
} from '../lib/stage-budget.js'
import { STAGE_BUDGET_POLICY } from '../lib/stage-budget-policy.js'

const KEY = 's-fuse'
const FUSE = STAGE_BUDGET_POLICY.fuse
const base = (over = {}) => ({ creationSession: true, sessionKey: KEY, now: 1_000_000, ...over })

function enterPhase2() {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  judgeStageBudget('write_storyboard', {}, base())
  markStoryboardDelivered(KEY)
}

// ── F1 同参连续失败 ──

test('F1：同一工具 + 同一参数连续失败达阈值后，下一同参调用被拒；换参放行；用户消息清零', () => {
  enterPhase2()
  const badArgs = { command: 'ffmpeg -i missing.mp4 out.mp4' }
  for (let i = 0; i < FUSE.sameArgsFailures; i += 1) {
    assert.equal(judgeStageBudget('bash', badArgs, base()).block, false, `第 ${i + 1} 次尝试应放行让工具自己报错`)
    recordToolOutcome('bash', badArgs, false, KEY)
  }
  const blocked = judgeStageBudget('bash', badArgs, base())
  assert.equal(blocked.block, true, '连续失败达阈值后同参调用必须熔断')
  assert.match(blocked.reason, /同参连续失败/u)
  assert.match(blocked.reason, /阶段二（无次数配额；熔断仅防循环）/u)
  // 换参数放行
  assert.equal(judgeStageBudget('bash', { command: 'ffmpeg -version' }, base()).block, false, '换参应放行')
  // 换工具/换参成功不清 F1 的旧哈希；但用户新消息清空全部熔断
  noteRealUserMessage(KEY, '换个办法再试', 1_000_100)
  assert.equal(judgeStageBudget('bash', badArgs, base()).block, false, '用户新消息后同参可重试')

  // 参数键序不同视为同一调用
  recordToolOutcome('bash', { a: 1, b: 2 }, false, KEY)
  recordToolOutcome('bash', { b: 2, a: 1 }, false, KEY)
  recordToolOutcome('bash', { b: 2, a: 1 }, false, KEY)
  assert.equal(judgeStageBudget('bash', { a: 1, b: 2 }, base()).block, true, '键序不同但规范化参数相同必须视为同参')
})

test('F1：同一参数成功一次即清掉该哈希失败计数', () => {
  enterPhase2()
  const args = { command: 'ls /tmp' }
  recordToolOutcome('bash', args, false, KEY)
  recordToolOutcome('bash', args, false, KEY)
  recordToolOutcome('bash', args, true, KEY)
  recordToolOutcome('bash', args, false, KEY)
  assert.equal(judgeStageBudget('bash', args, base()).block, false, '成功后失败计数已清零，重新从 1 计')
})

// ── F2 无进展空转 ──

test('F2：连续只读/探测调用达阈值后拒收；成功写入/生成/交付即清零', () => {
  enterPhase2()
  for (let i = 0; i < FUSE.probeStreak; i += 1) {
    const args = { command: `ls dir/${String(i)}` }
    assert.equal(judgeStageBudget('bash', args, base()).block, false, `第 ${i + 1} 次探测应放行`)
    recordToolOutcome('bash', args, true, KEY)
  }
  assert.equal(stageBudgetSnapshot(KEY).fuse.probeStreak, FUSE.probeStreak)
  const blocked = judgeStageBudget('read_image', { image_path: '/tmp/a.png' }, base())
  assert.equal(blocked.block, true)
  assert.match(blocked.reason, /只读\/探测调用无产出/u)
  // 非 probe 工具成功 = 有进展，清零后探测恢复
  assert.equal(judgeStageBudget('web_write_shot_html', { shotId: 'S1-Sh1' }, base()).block, false)
  recordToolOutcome('web_write_shot_html', { shotId: 'S1-Sh1' }, true, KEY)
  assert.equal(judgeStageBudget('read_image', { image_path: '/tmp/a.png' }, base()).block, false)

  // 用户新动作清零
  for (let i = 0; i < FUSE.probeStreak; i += 1) {
    const args = { command: `ls dir2/${String(i)}` }
    judgeStageBudget('bash', args, base())
    recordToolOutcome('bash', args, true, KEY)
  }
  assert.equal(judgeStageBudget('bash', { command: 'ls dir3' }, base()).block, true)
  noteRealUserMessage(KEY, '继续', 1_000_200)
  assert.equal(judgeStageBudget('bash', { command: 'ls dir3' }, base()).block, false)
})

test('F2 用例 5 回归：改稿轮用户消息清零后，读现状的 15 次只读探查不被误拒', () => {
  enterPhase2()
  // 上一轮结束时 probeStreak 已经推到旧阈值（写交付便签不清零）
  for (let i = 0; i < FUSE.probeStreak; i += 1) {
    const args = { command: `ls old/${String(i)}` }
    judgeStageBudget('bash', args, base())
    recordToolOutcome('bash', args, true, KEY)
  }
  assert.equal(judgeStageBudget('bash', { command: 'ls old/over' }, base()).block, true, '旧阈值用满后继续探测应熔断')
  // 用户新消息（改稿指令）清空熔断计数
  noteRealUserMessage(KEY, '只修改最后一镜，前面镜头不要动', 1_000_300)
  // 本轮第一次写镜 HTML 之前，模型合法地读了 15 次项目/分镜/素材（用例 5 实测 15 次 bash）
  for (let i = 0; i < 15; i += 1) {
    const args = { command: `python3 inspect ${String(i)}` }
    assert.equal(judgeStageBudget('bash', args, base()).block, false, `改稿轮第 ${i + 1} 次读现状不应被 F2 误拒`)
    recordToolOutcome('bash', args, true, KEY)
  }
  assert.ok(stageBudgetSnapshot(KEY).fuse.probeStreak >= 15, '探针计数如实累计，未落后于阈值')
  // 用例 5 原样：第 16 次调用是 tts_narration 且因入参被拒（非 probe、无进展），随后下一次 bash 仍不应被误拒
  recordToolOutcome('tts_narration', { lines: [{ shotRef: 'S1-Sh4', text: '现在就去体验' }] }, false, KEY, 'CS-USER-002')
  assert.equal(judgeStageBudget('bash', { command: 'python3 inspect next' }, base()).block, false, 'TTS 入参错后继续读现状不应触发 F2')
})

test('F2：授权只放配额与墙钟，不关停 F2（授权后持续探测仍熔断）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  noteRealUserMessage(KEY, '额度管够，继续做完', 1_000_100)
  assert.equal(extendStageBudgetOnUserRequest(KEY, '额度管够', 1_000_200).ok, true)
  for (let i = 0; i < FUSE.probeStreak; i += 1) {
    const args = { command: `ls auth/${String(i)}` }
    assert.equal(judgeStageBudget('bash', args, base()).block, false, `第 ${i + 1} 次探测应放行`)
    recordToolOutcome('bash', args, true, KEY)
  }
  const blocked = judgeStageBudget('bash', { command: 'ls auth/over' }, base())
  assert.equal(blocked.block, true, '已授权后连续探测同样熔断（授权只放配额与墙钟，不是允许空转）')
  assert.match(blocked.reason, /只读\/探测调用无产出/u)
})

// ── F3 同目标重复生成 ──

test('F3：同一昂贵工具 + 同一 shotRef 成功达阈值后拒收；换镜放行；改 input 同目标仍算同目标', () => {
  enterPhase2()
  const limit = FUSE.sameTargetSuccesses
  for (let i = 0; i < limit; i += 1) {
    const args = { shotRef: 'S1-Sh1', text: `第 ${String(i)} 版旁白` }
    assert.equal(judgeStageBudget('tts_narration', args, base()).block, false, `第 ${i + 1} 次生成应放行`)
    recordToolOutcome('tts_narration', args, true, KEY)
  }
  const blocked = judgeStageBudget('tts_narration', { shotRef: 'S1-Sh1', text: '第 4 版旁白' }, base())
  assert.equal(blocked.block, true, '同镜成功达阈值后必须熔断')
  assert.match(blocked.reason, /同目标重复生成/u)
  assert.match(blocked.reason, /shot:S1-Sh1/u)
  // 换镜放行
  assert.equal(judgeStageBudget('tts_narration', { shotRef: 'S1-Sh2', text: 'x' }, base()).block, false)
  // 同一镜但不同昂贵工具各算各的
  assert.equal(judgeStageBudget('web_render_timeline', { shotRef: 'S1-Sh1' }, base()).block, false)

  // 用户新动作清零
  noteUserCanvasAction(KEY, 1_000_500)
  assert.equal(judgeStageBudget('tts_narration', { shotRef: 'S1-Sh1', text: '再试' }, base()).block, false)
})

test('F3：目标键支持 lines[].shotRef / nodeId / path 与参数哈希兜底', () => {
  enterPhase2()
  const limit = FUSE.sameTargetSuccesses
  // lines[].shotRef（tts 多句合成）
  for (let i = 0; i < limit; i += 1) {
    const args = { lines: [{ shotRef: 'S2-Sh3', text: `句 ${String(i)}` }] }
    assert.equal(judgeStageBudget('tts_narration', args, base()).block, false)
    recordToolOutcome('tts_narration', args, true, KEY)
  }
  assert.equal(judgeStageBudget('tts_narration', { lines: [{ shotRef: 'S2-Sh3', text: '新句' }] }, base()).block, true)
  // nodeId：image_generate 对同一节点重复
  for (let i = 0; i < limit; i += 1) {
    const args = { nodeId: 'n-42', prompt: `p${String(i)}` }
    judgeStageBudget('image_generate', args, base())
    recordToolOutcome('image_generate', args, true, KEY)
  }
  assert.equal(judgeStageBudget('image_generate', { nodeId: 'n-42', prompt: 'other' }, base()).block, true)
  // path：web_render_timeline 同一输出路径
  for (let i = 0; i < limit; i += 1) {
    const args = { path: 'deliver/final.mp4', quality: 'high' }
    judgeStageBudget('web_render_timeline', args, base())
    recordToolOutcome('web_render_timeline', args, true, KEY)
  }
  assert.equal(judgeStageBudget('web_render_timeline', { path: 'deliver/final.mp4' }, base()).block, true)
  // 无标识参数：同参算同目标，异参算不同目标
  for (let i = 0; i < limit; i += 1) {
    const args = { prompt: '同一个提示词' }
    judgeStageBudget('image_generate_withtxt', args, base())
    recordToolOutcome('image_generate_withtxt', args, true, KEY)
  }
  assert.equal(judgeStageBudget('image_generate_withtxt', { prompt: '同一个提示词' }, base()).block, true)
  assert.equal(judgeStageBudget('image_generate_withtxt', { prompt: '不同提示词' }, base()).block, false)
})

test('F3：非昂贵工具（web_write_shot_html 等）成功多次不触发；F1/F3 在授权后仍生效', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  noteRealUserMessage(KEY, '额度管够', 1_000_100)
  assert.equal(extendStageBudgetOnUserRequest(KEY, '额度管够', 1_000_200).ok, true)
  for (let i = 0; i < 6; i += 1) {
    const args = { shotId: 'S1-Sh1', html: `<div>${String(i)}</div>` }
    assert.equal(judgeStageBudget('web_write_shot_html', args, base()).block, false, '普通写文件工具不受 F3')
    recordToolOutcome('web_write_shot_html', args, true, KEY)
  }
  // 授权后 F3 仍拦昂贵工具同目标重复成功
  for (let i = 0; i < FUSE.sameTargetSuccesses; i += 1) {
    const args = { shotRef: 'S3-Sh1', quality: 'high' }
    assert.equal(judgeStageBudget('web_render_shot', args, base()).block, false)
    recordToolOutcome('web_render_shot', args, true, KEY)
  }
  assert.equal(judgeStageBudget('web_render_shot', { shotRef: 'S3-Sh1' }, base()).block, true, '授权不豁免 F3')
  // 授权后 F1 仍生效
  const bad = { command: 'false' }
  for (let i = 0; i < FUSE.sameArgsFailures; i += 1) recordToolOutcome('bash', bad, false, KEY)
  assert.equal(judgeStageBudget('bash', bad, base()).block, true, '授权不豁免 F1')
})

test('熔断计数：前置守卫拒收的调用不计入（由 discardStageAttempt 清理，不手工调用 record）', () => {
  enterPhase2()
  assert.equal(authorizeStageBudgetIfStuck(KEY, 1_000_000), false, '阶段二不触发 ask 授权')
  // 正常路径下 post-execute 对 wasPreGuardRejected 走 refund/discard，不调 recordToolOutcome；
  // 此处验证记录被拒调用不会改变计数（行为 = 不调用 record 时计为 0）
  judgeStageBudget('bash', { command: 'ls' }, base())
  assert.equal(stageBudgetSnapshot(KEY).fuse.probeStreak, 0)
})


// ── F2 进展白名单（2026-12-24 第二波真机修正）──

test('F2 进展白名单：读文档/预览不清零；生成图片/视频/TTS/BGM/挂素材成功都清零', () => {
  enterPhase2()
  for (let i = 0; i < FUSE.probeStreak - 1; i += 1) {
    const args = { command: `ls p/${String(i)}` }
    assert.equal(judgeStageBudget('bash', args, base()).block, false)
    recordToolOutcome('bash', args, true, KEY)
  }
  // 预览/便签不产出，不能给 F2 续命
  recordToolOutcome('web_preview_open', { shotId: 'S1-Sh1' }, true, KEY)
  recordToolOutcome('write_note', { title: '进度', body: 'x' }, true, KEY)
  assert.equal(stageBudgetSnapshot(KEY).fuse.probeStreak, FUSE.probeStreak - 1, '不产出工具成功既不累加也不清零')
  recordToolOutcome('web_write_shot_html', { shotId: 'S1-Sh1', html: '<div/>' }, true, KEY)
  assert.equal(stageBudgetSnapshot(KEY).fuse.probeStreak, 0, '写镜 HTML 成功清零（准备逐工具验证）')
  // 真正产出节点/文件的工具成功 → 清零（mixed / canvas 路线不再被误判“无产出”）
  for (const [tool, args] of [
    ['image_generate', { nodeId: 'n-1', prompt: 'p' }],
    ['video_composite', { shotRef: 'S1-Sh1', prompt: 'p' }],
    ['video_generate', { shotRef: 'S1-Sh1', prompt: 'p' }],
    ['tts_narration', { shotRef: 'S1-Sh1', text: '旁白' }],
    ['music_generation', { prompt: 'bgm' }],
    ['web_attach_shot_asset', { shotId: 'S1-Sh1', path: 'x.png' }],
    ['web_write_shot_html', { shotId: 'S1-Sh1', html: '<div/>' }],
  ]) {
    for (let i = 0; i < FUSE.probeStreak; i += 1) {
      const probe = { command: `ls ${tool}/${String(i)}` }
      judgeStageBudget('bash', probe, base())
      recordToolOutcome('bash', probe, true, KEY)
    }
    assert.equal(stageBudgetSnapshot(KEY).fuse.probeStreak, FUSE.probeStreak)
    recordToolOutcome(tool, args, true, KEY)
    assert.equal(stageBudgetSnapshot(KEY).fuse.probeStreak, 0, `${tool} 成功产出必须清零 F2 探针`)
  }
  assert.equal(judgeStageBudget('bash', { command: 'ls again' }, base()).block, false)
})

// ── F4 同工具连败（2026-12-24）──

test('F4 同工具连败：subtitle_burn 换参连续失败 3 次后被拒收并给替代路径；入参类错误不计；成功/用户消息清零', () => {
  enterPhase2()
  for (let i = 0; i < FUSE.toolFailStreak; i += 1) {
    const args = { video: 'S1-Sh1.mp4', cues: [{ start: 0, end: 2, zh: `第 ${String(i)} 次` }] }
    assert.equal(judgeStageBudget('subtitle_burn', args, base()).block, false, `第 ${i + 1} 次失败尝试应放行让工具自己报错`)
    recordToolOutcome('subtitle_burn', args, false, KEY, 'CS-FFMPEG-003')
  }
  const blocked = judgeStageBudget('subtitle_burn', { video: 'S1-Sh1.mp4', cues: [{ start: 0, end: 2, zh: '第 4 次' }] }, base())
  assert.equal(blocked.block, true, '同一工具连续失败达阈值后，换参调用也必须熔断')
  assert.match(blocked.reason, /同一工具连续失败/u)
  assert.match(blocked.reason, /subtitle_burn/u)
  assert.match(blocked.reason, /CS-FFMPEG-003/u)
  assert.match(blocked.reason, /subtitles/u, '回执必须给替代路径')

  // 入参类错误不计入同工具连败（模型改参数即可，属正常试错）
  noteRealUserMessage(KEY, '清一下', 1_000_100)
  for (let i = 0; i < FUSE.toolFailStreak + 2; i += 1) {
    const args = { video: 'S1-Sh1.mp4', cues: [{ start: 0, end: 2, zh: `入参错 ${String(i)}` }] }
    recordToolOutcome('subtitle_burn', args, false, KEY, 'CS-USER-ERR')
    assert.equal(judgeStageBudget('subtitle_burn', args, base()).block, false, '入参类错误不触发 F4')
  }
  // 任意一次成功清零
  recordToolOutcome('subtitle_burn', { video: 'ok.mp4' }, true, KEY)
  assert.equal(stageBudgetSnapshot(KEY).fuse.toolFailStreak, 0)

  // 不在 retryTools 的工具（写镜 HTML）反复失败不触发 F4
  for (let i = 0; i < FUSE.toolFailStreak + 2; i += 1) {
    const args = { shotId: 'S1-Sh1', html: `<div>${String(i)}</div>` }
    recordToolOutcome('web_write_shot_html', args, false, KEY, 'CS-USER-ERR')
    assert.equal(judgeStageBudget('web_write_shot_html', args, base()).block, false)
  }
  // 不同工具交替失败：计数归当前工具，不沿用前一工具的连败
  noteRealUserMessage(KEY, '再来', 1_000_200)
  for (let i = 0; i < FUSE.toolFailStreak - 1; i += 1) recordToolOutcome('subtitle_burn', { i }, false, KEY, 'CS-FFMPEG-003')
  recordToolOutcome('web_render_timeline', { shotIds: ['S1-Sh1'] }, false, KEY, 'CS-FFMPEG-003')
  assert.equal(judgeStageBudget('subtitle_burn', { again: 1 }, base()).block, false, '换工具后不沿用前一工具连败计数')
})
