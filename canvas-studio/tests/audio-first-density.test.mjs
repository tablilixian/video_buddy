/**
 * PR2 · audio-first 密度闸门口径迁移（2026-12-17）行为测试。
 *
 * 守六件事：
 * 1. 代码路线按文本侧四项判：每镜 ≥30 字（阻断，短钩子 <4s 只提示）、整片 ≥4.0 字/秒、要点词面覆盖 ≥35%、每镜 ≥1 因果/转折句；
 * 2. 去掉知识型关键词门：非知识型代码路线片也查 §03 字数，但不强制 T1–T6 / §00 骨架；
 * 3. 覆盖表与阻断文案给「字数 / 估算音频 / 预计镜长 / 还差 N 字」；
 * 4. 生成路线（canvas）完全保持旧窗口利用率口径（不受影响）；
 * 5. write_storyboard 集成：薄镜阻断文案更新，补足后放行；回执标题带 audio-first；
 * 6. 关闭开关（CANVAS_STUDIO_AUDIO_FIRST=0）退回旧口径。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createStoryboard, emptyStoryboardSections, validateForSeed } from '../lib/contracts/storyboard.js'
import {
  DENSITY_MIN_CHARS_PER_SHOT,
  densityLandingBlockers,
  formatDensityCoverage,
  knowledgeDensityReport,
} from '../lib/contracts/storyboard-density.js'
import { createStudioTools } from '../lib/host-tools.js'
import { noteIntentCard, resetSpecGateForTests } from '../lib/spec-gate.js'

const THIN = '大佛分成七段铸成。' // 10 字
const RICH = '大佛太高，一次铸不成。因为铜水离炉不久便会凝固，工匠只好把铜像分成七段，逐段制模、熔铜浇铸，再从下往上层层叠装，把每一节接缝焊合起来。'

function docOf({ text = THIN, duration = 16, genre = '科普短片', brief = '解释古代工匠如何分段铸造千手观音', keyPoints = ['一次铸不成', '分段铸造', '层层叠装'] } = {}) {
  const sections = {
    ...emptyStoryboardSections(),
    '00_creative': { brief, memoryPoint: '分段铸造 + 层层叠装', structure: 'T6 问题解决型', keyPoints },
    '02_visual': { tokens: [{ k: '色彩', v: '青铜' }] },
    '03_narration': { lines: [{ id: 'V1', text, duration: 10, shotRef: 'S1-Sh1' }] },
    '04_storyboard': {
      scenes: [{
        id: 'S1', title: '铸造', shots: [{
          id: 'S1-Sh1', duration, frames: Math.round(duration * 30), camera: '缓慢推近', visual: '分段铸造', audio: '炉火',
          narrationRef: 'V1', promptEn: 'casting', backup: false, acceptance: ['七段铜身标注清楚'],
        }],
      }],
    },
  }
  return createStoryboard({ projectId: 'p1', title: '正定大佛', meta: { genre, targetDuration: duration, aspect: '9:16' }, sections })
}

test('audio-first 密度：薄镜（<30 字）在代码路线进落地阻断项，文案给字数/音频/预计镜长/还差多少字', () => {
  const thin = docOf({ text: THIN, duration: 16 })
  const strict = validateForSeed(thin, { route: 'web-native', enforceDensity: true })
  const blockers = strict.blockers.filter((line) => /§03 旁白过薄/u.test(line))
  assert.equal(blockers.length, 1)
  assert.match(blockers[0], new RegExp(`镜 S1-Sh1 现有 9 字（≈ 音频 1\\.8s → 预计镜长 2\\.5s），每镜至少 ${String(DENSITY_MIN_CHARS_PER_SHOT)} 字（还差 21 字）`, 'u'))
  const warnings = strict.warnings.join('\n')
  assert.ok(warnings.includes('低于每镜建议下限 30 字（还差 21 字）'), warnings)
  assert.ok(warnings.includes('旁白缺因果/转折句'), warnings)

  const rich = docOf({ text: RICH, duration: 16 })
  const richStrict = validateForSeed(rich, { route: 'web-native', enforceDensity: true })
  assert.ok(!richStrict.blockers.some((line) => /旁白过薄/u.test(line)), '补到 ≥30 字且带因果句后不阻断')
})

test('audio-first 密度：短钩子/转场镜（计划镜长 <4s）旁白薄只提示、不阻断落地', () => {
  const hook = docOf({ text: '两千年前，这里还是一片沼泽。', duration: 3 })
  const strict = validateForSeed(hook, { route: 'web-native', enforceDensity: true })
  assert.ok(!strict.blockers.some((line) => /旁白过薄/u.test(line)), '短钩子镜不阻断')
  assert.ok(strict.warnings.some((line) => /S1-Sh1/u.test(line) && /短钩子\/转场/u.test(line) && /只提示不阻断落地/u.test(line)), strict.warnings.join('\n'))
})

test('audio-first 密度：非知识型短句体裁允许短句（不设 30 字/因果/字速下限、不阻断），也不强制 T1–T6 结构', () => {
  const doc = docOf({ text: '打开首页，三秒上手。', duration: 4, genre: '网站推广', brief: '官网首页产品推广片' })
  const strict = validateForSeed(doc, { route: 'web-native', enforceDensity: true })
  const warnings = strict.warnings.join('\n')
  assert.ok(!warnings.includes('缺 structure'), '非知识型片不强制结构模板')
  assert.ok(!warnings.includes('§00 缺 memoryPoint'), '非知识型片不强制 §00 骨架')
  assert.ok(!warnings.includes('低于每镜建议下限 30 字'), '短句体裁不硬卡 30 字')
  assert.ok(!warnings.includes('旁白缺因果/转折句'), '短句体裁不硬卡因果句')
  assert.ok(!strict.blockers.some((line) => /§03 旁白过薄/u.test(line)), '短句体裁不阻断落地')

  const report = knowledgeDensityReport({
    genre: '网站推广', brief: '官网首页产品推广片', memoryPoint: '一句话定位', structure: '', keyPoints: [], targetDuration: 4,
    narration: [{ id: 'V1', text: '打开首页，三秒上手。', shotRef: 'S1-Sh1' }],
    shots: [{ id: 'S1-Sh1', duration: 4, visual: '首屏', acceptance: ['首屏可见'] }],
    charsPerSecond: 5,
    durationAuthority: 'audio',
    tailSec: 0.7,
  })
  assert.equal(report.knowledgeLike, false, '报告要标明非知识型')
  assert.equal(report.shots[0].minChars, 0, '非知识型不设每镜字数下限')
  assert.deepEqual(densityLandingBlockers(report), [], '非知识型不进阻断项')
  assert.ok(formatDensityCoverage(report)[0].includes('非知识型：仅估算预览'), formatDensityCoverage(report)[0])
})

test('audio-first 密度：整片字/秒 <4.0 提示；覆盖表带 audio-first 表头与逐镜估算', () => {
  const report = knowledgeDensityReport({
    genre: '科普短片',
    brief: '解释原理',
    memoryPoint: '一句话结论',
    structure: 'T4 原理拆解型',
    keyPoints: ['水里溶着空气', '冰晶前沿把空气挤走', '气泡被冰面封住'],
    targetDuration: 30,
    narration: [{ id: 'V1', text: '水里有空气，所以会冒泡。', shotRef: 'S1-Sh1' }],
    shots: [{ id: 'S1-Sh1', duration: 10, visual: '冰晶', acceptance: ['冰晶前沿推进'] }],
    charsPerSecond: 5,
    durationAuthority: 'audio',
    tailSec: 0.7,
  })
  assert.equal(report.mode, 'audio-first')
  assert.equal(report.knowledgeLike, true, '科普片命中知识型')
  // 12 字 → 音频 2.4s → 预计镜长 3.1s → 3.87 字/秒 < 4.0
  const warnings = report.warnings.join('\n')
  assert.ok(warnings.includes('低于 4.0 字/秒'), warnings)
  const lines = formatDensityCoverage(report)
  assert.match(lines[0], /信息覆盖表（audio-first 文本侧计数；估算音频 = 字数 ÷ 5\.0 字\/秒，预计镜长 = 音频 \+ 0\.7s 尾）/u)
  assert.match(lines[0], /（下限 4\.0）/u)
  assert.ok(lines.some((line) => /S1-Sh1 旁白 12 字 ≈ 音频 2\.4s → 预计镜长 3\.1s · 因果句 1 ← 偏薄（需 ≥30 字，还差 18 字）/u.test(line)), lines.join('\n'))
  // 要点 3「气泡被冰面封住」词面覆盖不足 35% 被点名
  assert.ok(warnings.includes('低于词面覆盖阈值 35%'), warnings)
})

test('audio-first 密度：生成路线保持旧窗口口径（不受影响）', () => {
  const doc = docOf({ text: THIN, duration: 16 })
  const gen = validateForSeed(doc, { route: 'canvas', enforceDensity: true })
  const report = knowledgeDensityReport({
    genre: '科普短片',
    brief: '解释原理',
    memoryPoint: 'x',
    structure: 'T4 原理拆解型',
    keyPoints: ['水里溶着空气'],
    targetDuration: 16,
    narration: [{ id: 'V1', text: THIN, shotRef: 'S1-Sh1' }],
    shots: [{ id: 'S1-Sh1', duration: 16, visual: 'v', acceptance: ['a'] }],
    charsPerSecond: 4.5,
  })
  assert.equal(report.mode, 'window')
  assert.ok(formatDensityCoverage(report)[0].includes('信息覆盖表（确定性计数；窗口 = 镜长 × 该路线语速 × 0.9）'))
  assert.ok(gen.warnings.some((w) => w.includes('窗口约 65 字')), '生成路线仍是窗口口径')
  assert.ok(!gen.warnings.some((w) => w.includes('audio-first')), '生成路线不出现 audio-first 文案')
})

test('audio-first 密度：关闭开关退回旧窗口口径', () => {
  const previous = process.env.CANVAS_STUDIO_AUDIO_FIRST
  process.env.CANVAS_STUDIO_AUDIO_FIRST = '0'
  try {
    const doc = docOf({ text: THIN, duration: 16 })
    const legacy = validateForSeed(doc, { route: 'web-native', enforceDensity: true })
    const blockers = legacy.blockers.filter((line) => /§03 旁白过薄/u.test(line))
    assert.equal(blockers.length, 1)
    assert.match(blockers[0], /窗口 \d+ 字（利用率 \d+%，需 ≥60%/u)
    assert.ok(legacy.warnings.some((w) => w.includes('窗口约 72 字')))
  } finally {
    if (previous === undefined) delete process.env.CANVAS_STUDIO_AUDIO_FIRST
    else process.env.CANVAS_STUDIO_AUDIO_FIRST = previous
  }
})

const cfg = {
  dramaApiBase: () => 'http://localhost:9999', maxVideoSeconds: () => 15,
  resolveDramaApiKey: async () => 'fake', resolveFalApiKey: async () => '',
  defaultAspectRatio: () => '16:9', defaultVideoProvider: () => 'drama', workflowMode: () => 'confirm',
  hitlStoryboard: () => true, hitlKeyframe: () => false, autoRetry: () => true, maxParallel: () => 2,
  assetDir: () => '', autoSave: () => true, autoSaveInterval: () => 30,
}

test('write_storyboard 集成（audio-first）：薄镜阻断 + 回执 audio-first 覆盖表与时长估算；补足后阻断消失', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-audio-first-density-'))
  try {
    const project = { id: 'p1', name: 'P1', dir, createdAt: '1', updatedAt: '1', workflow: { mode: 'confirm', state: 'storyboarding' } }
    const registry = {
      list: async () => [project], getProject: async () => project,
      storyboardFile: (id) => join(dir, `${id}.storyboard.json`),
      // 2026-12-25：收尾笔会落 awaitingLandingAt（待确认落地标记）。
      updateWorkflow: async (_id, patch) => ({ ...project, workflow: { ...project.workflow, ...patch } }),
    }
    const exec = { agent: { session: { header: { cwd: dir } } }, signal: new AbortController().signal, concludeTurn: () => {} }
    resetSpecGateForTests()
    noteIntentCard(undefined, 'web-native')
    const tools = createStudioTools(registry, 0, cfg)
    const tool = tools.find((t) => t.name === 'write_storyboard')
    const argsOf = (text) => ({
      title: '《铜铸千年》',
      meta: JSON.stringify({ genre: '科普短片', targetDuration: 16, aspect: '9:16' }),
      creative: JSON.stringify({
        brief: '解释古代工匠如何分段铸造千手观音', memoryPoint: '分段铸造 + 层层叠装',
        structure: 'T6 问题解决型', keyPoints: ['一次铸不成', '分段铸造', '层层叠装'],
      }),
      visual: JSON.stringify({ tokens: [{ k: '色彩', v: '青铜' }] }),
      narration: JSON.stringify({ lines: [{ id: 'V1', text, duration: 10, shotRef: 'S1-Sh1' }] }),
      storyboard: JSON.stringify({ scenes: [{ id: 'S1', title: '铸造', shots: [{
        id: 'S1-Sh1', duration: 16, frames: 480, camera: '缓慢推近', visual: '分段铸造', audio: '炉火',
        narrationRef: 'V1', promptEn: 'casting', backup: false, acceptance: ['七段铜身标注清楚'],
      }] }] }),
      awaitingLanding: true,
    })
    const first = await tool.execute(argsOf(THIN), exec)
    assert.match(first.text, /§03 旁白过薄：镜 S1-Sh1 现有 9 字/u, '回执必须点名薄镜阻断（新口径）')
    assert.match(first.text, /每镜至少 30 字（还差 21 字）/u)
    assert.match(first.text, /信息覆盖表（audio-first 文本侧计数/u, '覆盖表表头应为 audio-first')
    assert.match(first.text, /≈ 音频 1\.8s → 预计镜长 2\.5s/u)
    assert.match(first.text, /⏱ 时长估算（代码路线 · audio-first：旁白实测定镜长/u)
    assert.doesNotMatch(first.text, /已自动落地/u, '有阻断项时不自动落地')

    const second = await tool.execute(argsOf(RICH), exec)
    assert.doesNotMatch(second.text, /§03 旁白过薄/u, '补足旁白后阻断消失')

    // 2026-12-25：模型自行写 meta.strictDuration:true 必须被忽略（默认 audio-first，防止误关）
    const body = {
      title: '《打开首页》',
      meta: JSON.stringify({ genre: '历史工程纪录片', targetDuration: 8, aspect: '16:9', strictDuration: true }),
      creative: JSON.stringify({ brief: '官网首页产品推广片' }),
      visual: JSON.stringify({ tokens: [{ k: '色彩', v: '墨黑' }] }),
      narration: JSON.stringify({ lines: [{ id: 'V1', text: '打开首页，三秒上手。', duration: 3, shotRef: 'S1-Sh1' }] }),
      storyboard: JSON.stringify({ scenes: [{ id: 'S1', title: '首屏', shots: [{
        id: 'S1-Sh1', duration: 8, frames: 240, camera: '推近', visual: '首屏', audio: '轻音',
        narrationRef: 'V1', promptEn: 'home', backup: false, acceptance: ['首屏可见'],
      }] }] }),
    }
    const flagged = await tool.execute(body, exec)
    assert.match(flagged.text, /strictDuration 已忽略/u, '回执必须说明 strictDuration 被忽略')
    const saved = JSON.parse(await readFile(join(dir, 'p1.storyboard.json'), 'utf8'))
    assert.equal(saved.meta.strictDuration, undefined, '落盘故事板不得带 strictDuration')

    // 存量/显式配置的 strictDuration 保留（不是一刀切删除）。
    await writeFile(join(dir, 'p1.storyboard.json'), JSON.stringify({ ...saved, meta: { ...saved.meta, strictDuration: true } }), 'utf8')
    const legacy = await tool.execute({ meta: JSON.stringify({ genre: '历史工程纪录片', targetDuration: 8, aspect: '16:9', strictDuration: true }) }, exec)
    assert.doesNotMatch(legacy.text, /strictDuration 已忽略/u, '存量 strict 项目不应被剥离')
    const kept = JSON.parse(await readFile(join(dir, 'p1.storyboard.json'), 'utf8'))
    assert.equal(kept.meta.strictDuration, true, '存量 strictDuration 应保留')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
