/**
 * CV-526 · 双路线时长策略行为测试。
 *
 * 钉住 2026-12-15 拍板的口径：
 * ① 代码路线（web-native/remotion/mixed）：一知识点一镜 2–20s；TTS 实测 ±15% 且 ≤20s 内自动回写镜长；
 * ② 生成路线（canvas/未声明）：生成单元 5–15s；>10s 长镜头必须写 longShotReason；旁白超窗 15% 合成前拒收；
 * ③ 旁白窗口估算（代码 5 字/秒、生成 4.5 字/秒）与「镜长 → 文字 → TTS」对齐提示；
 * ④ 故事板校验只出 warning、不阻断落地。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  CODE_DURATION_POLICY,
  GENERATION_DURATION_POLICY,
  durationRouteOf,
  durationWarningsForStoryboard,
  estimateLineSeconds,
  judgeNarrationLineWindow,
  judgeNarrationWindows,
  narrationCharCap,
  planShotDurationWriteback,
  resolveDurationPolicy,
  storyboardNarrationAlignment,
  suggestedSpeedForWindow,
} from '../lib/duration-policy.js'
import {
  createStoryboard,
  emptyStoryboardSections,
  normalizeStoryboard,
  validateForSeed,
} from '../lib/contracts/storyboard.js'
import { applyStoryboardPatch } from '../lib/storyboard-patch.js'
import { updateShotSecondsDeclaration } from '../lib/web-native/workspace.js'
import { applyNarrationDurationWriteback } from '../lib/narration-duration-writeback.js'

function shot(id, duration, over = {}) {
  return {
    id,
    duration,
    frames: Math.round(duration * 30),
    camera: '缓慢推进',
    visual: '画面',
    audio: '环境音',
    promptEn: 'prompt',
    backup: false,
    ...over,
  }
}

function docWith({ shots, lines = [], targetDuration = 30, aspect = '16:9' }) {
  const sections = {
    ...emptyStoryboardSections(),
    '00_creative': { brief: '测试片' },
    '02_visual': { tokens: [{ k: '色彩', v: '冷调' }] },
    '03_narration': { lines },
    '04_storyboard': { scenes: [{ id: 'S1', title: '开场', shots }] },
  }
  return createStoryboard({
    projectId: 'p1',
    title: '测试片',
    meta: { genre: '科普短片', targetDuration, aspect },
    sections,
  })
}

test('CV-526 路线映射与策略常量：代码 2–20s / 生成 5–15s（4.5 字每秒）', () => {
  assert.equal(durationRouteOf('web-native'), 'code')
  assert.equal(durationRouteOf('remotion'), 'code')
  assert.equal(durationRouteOf('mixed'), 'code')
  assert.equal(durationRouteOf(undefined), 'generation')
  assert.equal(durationRouteOf('canvas'), 'generation')
  assert.equal(resolveDurationPolicy('web-native').route, 'code')
  assert.equal(resolveDurationPolicy(undefined).route, 'generation')
  assert.equal(CODE_DURATION_POLICY.minShotSec, 2)
  assert.equal(CODE_DURATION_POLICY.softMaxShotSec, 20)
  assert.equal(CODE_DURATION_POLICY.writebackMaxDeltaRatio, 0.15)
  assert.equal(CODE_DURATION_POLICY.writebackMaxSec, 20)
  assert.equal(GENERATION_DURATION_POLICY.unitMinSec, 5)
  assert.equal(GENERATION_DURATION_POLICY.unitMaxSec, 15)
  assert.equal(GENERATION_DURATION_POLICY.narrationCps, 4.5)
  assert.equal(GENERATION_DURATION_POLICY.writebackMaxDeltaRatio, 0)
})

test('CV-526 生成路线校验：<5s 并入提示 / >10s 长镜头理由 / >15s 拆 segments / 分段边界', () => {
  const doc = docWith({
    targetDuration: 60,
    shots: [
      shot('S1-Sh1', 4),
      shot('S1-Sh2', 12),
      shot('S1-Sh3', 12, { longShotReason: '单一连续运镜、一镜到底，不切镜' }),
      shot('S1-Sh4', 16),
      shot('S1-Sh5', 16, { segments: [{ index: 0, duration: 16 }] }),
      shot('S1-Sh6', 10, { segments: [{ index: 0, duration: 4 }, { index: 1, duration: 6 }] }),
    ],
  })
  const { blockers, warnings } = validateForSeed(doc, { route: 'canvas' })
  assert.deepEqual([...blockers], [], '时长问题只提示、不阻断落地')
  const joined = warnings.join('\n')
  assert.ok(joined.includes('shot S1-Sh1 时长 4s 低于生成单元下限 5s'), joined)
  assert.ok(joined.includes('shot S1-Sh2 时长 12.0s 属于长镜头'), joined)
  assert.ok(!joined.includes('shot S1-Sh3 时长 12.0s 属于长镜头'), '写了 longShotReason 的长镜头不再提示')
  assert.ok(joined.includes('shot S1-Sh4 单段 16.0s 超过生成上限 15s'), joined)
  assert.ok(joined.includes('shot S1-Sh5 分段 #0 时长 16s 超过单段生成上限 15s'), joined)
  assert.ok(joined.includes('shot S1-Sh6 分段 #0 时长 4s 低于生成下限 5s'), joined)
})

test('CV-526 生成路线校验：segments 之和与 shot.duration 不一致要提示', () => {
  const doc = docWith({ targetDuration: 20, shots: [shot('S1-Sh1', 14, { segments: [{ index: 0, duration: 7 }, { index: 1, duration: 9 }] })] })
  const joined = durationWarningsForStoryboard(doc.sections, { route: 'canvas' }).join('\n')
  assert.ok(joined.includes('segments 之和 16.0s 与 shot.duration 14.0s 不一致'), joined)
})

test('CV-526 代码路线校验：<2s / >20s 提示；一知识点一镜 2–20s', () => {
  const doc = docWith({ targetDuration: 40, shots: [shot('S1-Sh1', 1.5), shot('S1-Sh2', 25)] })
  const joined = durationWarningsForStoryboard(doc.sections, { route: 'web-native' }).join('\n')
  assert.ok(joined.includes('shot S1-Sh1 时长 1.5s 低于代码路线建议下限 2s'), joined)
  assert.ok(joined.includes('shot S1-Sh2 时长 25s 超过代码路线软上限 20s'), joined)
})

test('CV-526 旁白窗口判定：ok / tight（>90%）/ over（>115%）；建议 speed 与字数上限', () => {
  const policy = GENERATION_DURATION_POLICY
  // 10s 窗口、4.5 字/秒：舒适上限 10 × 4.5 × 0.9 = 40 字
  assert.equal(narrationCharCap(10, policy), 40)
  assert.equal(estimateLineSeconds('字'.repeat(40), policy), 8.89)
  const ok = judgeNarrationLineWindow({ text: '字'.repeat(40), windowSec: 10, policy })
  assert.equal(ok.tier, 'ok')
  const tight = judgeNarrationLineWindow({ text: '字'.repeat(48), windowSec: 10, policy })
  assert.equal(tight.tier, 'tight', '48 字 ≈10.67s 在 0.9–1.15 带内')
  const over = judgeNarrationLineWindow({ text: '字'.repeat(60), windowSec: 10, policy })
  assert.equal(over.tier, 'over', '60 字 ≈13.33s 超过 1.15 倍')
  assert.equal(over.maxChars, 40)
  assert.equal(suggestedSpeedForWindow('字'.repeat(60), 10, policy), 1.49)
  // 代码路线 5 字/秒：10s 窗口舒适上限 45 字
  assert.equal(narrationCharCap(10, CODE_DURATION_POLICY), 45)
})

test('CV-526 故事板校验：生成路线旁白超窗带修法与「合成前拒收」；代码路线 audio-first 不再拿估算字数卡镜窗口', () => {
  const base = {
    targetDuration: 10,
    shots: [shot('S1-Sh1', 5, { narrationRef: 'V1' })],
    lines: [{ id: 'V1', text: '字'.repeat(40), duration: 5, shotRef: 'S1-Sh1' }],
  }
  const gen = docWith(base)
  const genWarnings = validateForSeed(gen, { route: 'canvas' }).warnings.join('\n')
  assert.ok(genWarnings.includes('旁白 V1（40 字）估算 8.9s'), genWarnings)
  assert.ok(genWarnings.includes('生成路线超窗会在 TTS 合成前拒收'), genWarnings)
  assert.ok(genWarnings.includes('删到约'), genWarnings)

  // audio-first（2026-12-17）：代码路线镜长由 TTS 实测 + 尾长决定，写故事板时不再报「旁白超窗」
  const codeWarnings = validateForSeed(gen, { route: 'web-native' }).warnings.join('\n')
  assert.ok(!codeWarnings.includes('旁白 V1（40 字）估算'), codeWarnings)
  assert.ok(!codeWarnings.includes('自动回写'), codeWarnings)
})

test('CV-526 故事板校验：旁白声明 duration 与镜时长不一致提示（生成路线/旧代码路线）；audio-first 不提示', () => {
  const mismatch = docWith({
    targetDuration: 10,
    shots: [shot('S1-Sh1', 10, { narrationRef: 'V1' })],
    lines: [{ id: 'V1', text: '字'.repeat(25), duration: 2, shotRef: 'S1-Sh1' }],
  })
  // 生成路线保持原行为
  const genWarnings = durationWarningsForStoryboard(mismatch.sections, { route: 'canvas' })
  assert.ok(genWarnings.some((line) => line.includes('声明 duration 2.0s 与所属镜 S1-Sh1 的 10.0s 不一致')), genWarnings.join('\n'))
  // 代码路线 audio-first：§03 duration 只是估算，TTS 后会被实测覆盖，不报不一致
  assert.deepEqual(durationWarningsForStoryboard(mismatch.sections, { route: 'web-native' }), [])
  // 关闭开关退回旧代码路线：仍提示不一致
  const previous = process.env.CANVAS_STUDIO_AUDIO_FIRST
  process.env.CANVAS_STUDIO_AUDIO_FIRST = '0'
  try {
    const legacy = durationWarningsForStoryboard(mismatch.sections, { route: 'web-native' })
    assert.ok(legacy.some((line) => line.includes('声明 duration 2.0s 与所属镜 S1-Sh1 的 10.0s 不一致')), legacy.join('\n'))
  } finally {
    if (previous === undefined) delete process.env.CANVAS_STUDIO_AUDIO_FIRST
    else process.env.CANVAS_STUDIO_AUDIO_FIRST = previous
  }
  const aligned = docWith({
    targetDuration: 10,
    shots: [shot('S1-Sh1', 10, { narrationRef: 'V1' })],
    lines: [{ id: 'V1', text: '字'.repeat(25), duration: 10, shotRef: 'S1-Sh1' }],
  })
  assert.deepEqual(durationWarningsForStoryboard(aligned.sections, { route: 'canvas' }), [])
})

test('CV-526 回执对齐表：生成路线给余量/超窗修法；代码路线 audio-first 给「预计镜长（实测 + 尾长）」', () => {
  const aligned = docWith({
    targetDuration: 10,
    shots: [shot('S1-Sh1', 8, { narrationRef: 'V1' })],
    lines: [{ id: 'V1', text: '字'.repeat(25), duration: 8, shotRef: 'S1-Sh1' }],
  })
  const lines = storyboardNarrationAlignment(aligned.sections, 'web-native')
  assert.equal(lines.length, 1)
  // audio-first：25 字 ≈ 5.0s → 预计镜长 5.0 + 0.7 = 5.7s（按 30fps 取整 5.7）
  assert.match(lines[0], /S1-Sh1 镜 8\.0s（估算）· 旁白 V1 25 字 ≈ 5\.0s（5 字\/秒） → 预计镜长 5\.7s（实测 \+ 0\.7s 尾；TTS 后按实测确定）/u)
  const over = docWith({
    targetDuration: 10,
    shots: [shot('S1-Sh1', 4, { narrationRef: 'V1' })],
    lines: [{ id: 'V1', text: '字'.repeat(40), duration: 4, shotRef: 'S1-Sh1' }],
  })
  const overLines = storyboardNarrationAlignment(over.sections, 'canvas')
  assert.match(overLines[0], /⚠ 超窗/u)
  assert.match(overLines[0], /删到约/u)
  assert.match(overLines[0], /speed≈/u)
})

test('CV-526 TTS 逐镜预检：生成路线超窗拒收；代码路线 audio-first 不按窗口拦截，只给单句长度提示', () => {
  const lines = [{ text: '字'.repeat(60), windowSec: 10, shotId: 'S1-Sh1' }]
  const gen = judgeNarrationWindows({ lines, policy: GENERATION_DURATION_POLICY })
  assert.ok(gen.rejectMessage !== null)
  assert.match(gen.rejectMessage, /本次一段都没有合成，额度未花/u)
  assert.match(gen.rejectMessage, /删到约 40 字/u)
  assert.match(gen.rejectMessage, /speed≥/u)
  assert.match(gen.rejectMessage, /不要改用 tts_voiceover/u)

  // 代码路线 audio-first：60 字不拦截也不报超窗（只对 >60 字 / <8 字给长度提示）
  const code = judgeNarrationWindows({ lines, policy: CODE_DURATION_POLICY })
  assert.equal(code.rejectMessage, null, '代码路线不拦截 TTS（实测回写）')
  assert.deepEqual(code.warnings, [])
  const longLine = judgeNarrationWindows({ lines: [{ text: '字'.repeat(70), windowSec: 10, shotId: 'S1-Sh1' }], policy: CODE_DURATION_POLICY })
  assert.equal(longLine.rejectMessage, null)
  assert.ok(longLine.warnings.some((line) => line.includes('偏长') && line.includes('不拦截')), longLine.warnings.join('\n'))
  const thinLine = judgeNarrationWindows({ lines: [{ text: '字'.repeat(5), windowSec: 10, shotId: 'S1-Sh1' }], policy: CODE_DURATION_POLICY })
  assert.ok(thinLine.warnings.some((line) => line.includes('知识点太薄')), thinLine.warnings.join('\n'))

  // 关闭开关：退回旧代码路线（只警告不拒收，带「自动回写」提示）
  const legacy = judgeNarrationWindows({ lines, policy: resolveDurationPolicy('web-native', false) })
  assert.equal(legacy.rejectMessage, null)
  assert.ok(legacy.warnings.some((line) => line.includes('代码路线不拦截') && line.includes('自动回写')), legacy.warnings.join('\n'))

  // 没写 shotRef / 没有镜时长：跳过逐镜判定
  const skipped = judgeNarrationWindows({ lines: [{ text: '字'.repeat(60) }], policy: GENERATION_DURATION_POLICY })
  assert.equal(skipped.rejectMessage, null)
  assert.deepEqual(skipped.warnings, [])
})

test('CV-526 TTS 逐镜预检：偏紧（>90% 但 ≤115%）放行并警告，speed 按倍率折算', () => {
  const lines = [{ text: '字'.repeat(48), windowSec: 10, shotId: 'S1-Sh1' }]
  const gen = judgeNarrationWindows({ lines, policy: GENERATION_DURATION_POLICY })
  assert.equal(gen.rejectMessage, null)
  assert.ok(gen.warnings.some((line) => line.includes('偏紧')), gen.warnings.join('\n'))
  // speed 1.2 折算后不再偏紧：48 / 4.5 / 1.2 = 8.89s ≤ 9s
  const sped = judgeNarrationWindows({ lines, policy: GENERATION_DURATION_POLICY, speed: 1.2 })
  assert.equal(sped.rejectMessage, null)
  assert.deepEqual(sped.warnings, [])
})

test('CV-526 代码路线实测回写判定：±15% 且 ≤20s 才回写；越界只告警', () => {
  const plan = planShotDurationWriteback([
    { shotId: 'S1-Sh1', plannedSec: 8, actualSec: 7.2 },
    { shotId: 'S1-Sh2', plannedSec: 8, actualSec: 8.02 },
    { shotId: 'S1-Sh3', plannedSec: 8, actualSec: 10.5 },
    { shotId: 'S1-Sh4', plannedSec: 18, actualSec: 21 },
    { shotId: 'S1-Sh5', plannedSec: 2.4, actualSec: 1.5 },
  ], CODE_DURATION_POLICY)
  assert.deepEqual(plan.updates.map((u) => u.shotId), ['S1-Sh1'])
  const joined = [...plan.notes, ...plan.warnings].join('\n')
  assert.ok(joined.includes('S1-Sh2') && joined.includes('无需回写'), joined)
  assert.ok(joined.includes('镜 S1-Sh3 旁白实测 10.5s vs 计划 8.0s 偏差 31%'), joined)
  assert.ok(joined.includes('镜 S1-Sh4 旁白实测 21.0s 超过代码路线回写上限 20s'), joined)
  assert.ok(joined.includes('镜 S1-Sh5 旁白实测 1.5s 低于代码路线镜长下限 2s'), joined)
  // 生成路线不自动回写
  const gen = planShotDurationWriteback([{ shotId: 'S1-Sh1', plannedSec: 8, actualSec: 7.2 }], GENERATION_DURATION_POLICY)
  assert.equal(gen.updates.length, 0)
})

test('CV-526 longShotReason：归一化保留；patch 白名单可改且空串拒收', () => {
  const doc = docWith({ targetDuration: 15, shots: [shot('S1-Sh1', 12, { longShotReason: '  单一连续运镜  ' })] })
  assert.equal(normalizeStoryboard(doc).sections['04_storyboard'].scenes[0].shots[0].longShotReason, '单一连续运镜')
  const patched = applyStoryboardPatch(doc.sections, { shotId: 'S1-Sh1', shot: { longShotReason: '一镜到底不切镜' } })
  assert.equal(patched.sections['04_storyboard'].scenes[0].shots[0].longShotReason, '一镜到底不切镜')
  assert.throws(() => applyStoryboardPatch(doc.sections, { shotId: 'S1-Sh1', shot: { longShotReason: '   ' } }), /longShotReason/u)
})

test('CV-526 web-native 镜页 data-shot-seconds 回写（引号/裸值），缺失声明返回 false', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cv526-page-'))
  try {
    const shotDir = join(dir, 'web-native', 'S1-Sh1')
    mkdirSync(shotDir, { recursive: true })
    writeFileSync(join(shotDir, 'index.html'), '<body data-shot-seconds="8"></body>', 'utf8')
    const first = await updateShotSecondsDeclaration({ projectDir: dir, projectId: 'p1', shotId: 'S1-Sh1', shotSeconds: 7.4 })
    assert.equal(first.updated, true)
    assert.match(readFileSync(join(shotDir, 'index.html'), 'utf8'), /data-shot-seconds="7\.4"/u)

    writeFileSync(join(shotDir, 'index.html'), '<body data-shot-seconds=8></body>', 'utf8')
    const bare = await updateShotSecondsDeclaration({ projectDir: dir, projectId: 'p1', shotId: 'S1-Sh1', shotSeconds: 6.5 })
    assert.equal(bare.updated, true)
    assert.match(readFileSync(join(shotDir, 'index.html'), 'utf8'), /data-shot-seconds=6\.5/u)

    writeFileSync(join(shotDir, 'index.html'), '<body></body>', 'utf8')
    const missing = await updateShotSecondsDeclaration({ projectDir: dir, projectId: 'p1', shotId: 'S1-Sh1', shotSeconds: 6 })
    assert.equal(missing.updated, false)
    assert.match(missing.reason ?? '', /没有 data-shot-seconds/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('CV-526 代码路线端到端回写：故事板镜长 / 旁白 duration / 镜页声明同步更新', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cv526-writeback-'))
  try {
    const sections = {
      ...emptyStoryboardSections(),
      '02_visual': { tokens: [{ k: '色彩', v: '冷调' }] },
      '03_narration': { lines: [{ id: 'V1', text: '字'.repeat(37), duration: 8, shotRef: 'S1-Sh1' }] },
      '04_storyboard': {
        scenes: [{ id: 'S1', title: '开场', shots: [shot('S1-Sh1', 8, { narrationRef: 'V1' })] }],
      },
    }
    const doc = createStoryboard({ projectId: 'p1', title: 't', meta: { genre: '科普', targetDuration: 8, aspect: '16:9' }, sections })
    writeFileSync(join(dir, 'storyboard.json'), JSON.stringify(doc), 'utf8')
    const shotDir = join(dir, 'web-native', 'S1-Sh1')
    mkdirSync(shotDir, { recursive: true })
    writeFileSync(join(shotDir, 'index.html'), '<body data-shot-seconds="8"></body>', 'utf8')

    const registry = {
      storyboardFile: () => join(dir, 'storyboard.json'),
      projectDir: () => dir,
      readCanvas: async () => ({
        nodes: [{ id: 'card-1', kind: 'text', sbRef: '04:S1/shots/S1-Sh1' }],
      }),
    }
    const outcome = await applyNarrationDurationWriteback({
      registry,
      projectId: 'p1',
      lineRefs: ['分镜 1'],
      lineCardIds: ['card-1'],
      clips: [{ duration: 7.4 }],
      policy: CODE_DURATION_POLICY,
    })
    // audio-first：镜长 = 音频实测 7.4 + 尾 0.7 = 8.1（按 30fps 帧对齐：8.1s = 243 帧）
    assert.ok(outcome.notes.some((line) => line.includes('S1-Sh1 镜长 8.00s → 8.10s')), outcome.notes.join('\n'))
    assert.ok(outcome.notes.some((line) => line.includes('音频 7.40s + 尾 0.7s')), outcome.notes.join('\n'))
    assert.deepEqual(outcome.warnings, [])
    const saved = JSON.parse(readFileSync(join(dir, 'storyboard.json'), 'utf8'))
    const updatedShot = saved.sections['04_storyboard'].scenes[0].shots[0]
    assert.equal(updatedShot.duration, 8.1)
    assert.equal(updatedShot.frames, 243)
    assert.equal(saved.sections['03_narration'].lines[0].duration, 7.4)
    assert.match(readFileSync(join(shotDir, 'index.html'), 'utf8'), /data-shot-seconds="8\.1"/u)
    // amendments 留痕
    const amendments = saved.landed?.amendments ?? []
    assert.equal(amendments.length, 0, '未落地时 landed 为 null，不写 amendments')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
