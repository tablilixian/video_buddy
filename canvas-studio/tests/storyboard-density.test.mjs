/**
 * 故事板内容密度体检（2026-12-15 剧本单薄治理）行为级测试。
 *
 * 守三件事：
 * 1. 判定是确定性的（纯函数、只数能数出来的东西），非知识型片零提示；
 * 2. 体检只出 warning，绝不进 blockers —— 不阻断落地、不制造「模型自评循环」；
 * 3. write_storyboard 回执单列「内容密度体检」+「信息覆盖表」并写明按覆盖表一次补齐；补全后体检清零。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createStoryboard, emptyStoryboardSections, normalizeStoryboard, validateForSeed,
} from '../lib/contracts/storyboard.js'
import { formatDensityCoverage, knowledgeDensityReport, knowledgeDensityWarnings } from '../lib/contracts/storyboard-density.js'
import { createStudioTools } from '../lib/host-tools.js'

const RICH = {
  genre: '科普短片',
  brief: '解释水结冰时气泡是怎么被冰晶前沿封进冰里的',
  memoryPoint: '气泡是水里的空气被冰晶挤出来封进冰里的，不是冰里长出的气',
  structure: 'T4 原理拆解型',
  keyPoints: ['水里溶着空气', '冰晶前沿把空气挤走', '气泡被前进的冰面封住'],
  targetDuration: 15,
  narration: [
    { text: '水里其实溶着空气。' },
    { text: '结冰时冰晶前沿把空气挤走。' },
    { text: '所以空气聚成气泡，被冰面封住。' },
  ],
  shots: [{ id: 'S1-Sh1', visual: '冰晶前沿推进，气体分子被推向未冻结水', acceptance: ['冰晶前沿在画面内推进'] }],
}

test('内容密度体检：非知识型片零提示（存量叙事片不受影响）', () => {
  assert.deepEqual(knowledgeDensityWarnings({ ...RICH, genre: '民国悬疑', brief: '雨夜的一封信' }), [])
})

test('内容密度体检：信息骨架齐全且旁白达标 → 零提示', () => {
  assert.deepEqual(knowledgeDensityWarnings(RICH), [])
})

test('内容密度体检：空知识型片逐项点名（§00 / §03 / §04）', () => {
  const warnings = knowledgeDensityWarnings({
    genre: '科普', brief: '讲清楚一个原理', targetDuration: 15, narration: [], shots: [{ id: 'S1-Sh1', visual: '冰晶' }],
  })
  const joined = warnings.join('\n')
  assert.match(joined, /§00 缺 memoryPoint/u)
  assert.match(joined, /§00 缺 structure/u)
  assert.match(joined, /keyPoints 只有 0 条/u)
  assert.match(joined, /§03 没有旁白/u)
  assert.match(joined, /§04 镜 S1-Sh1 未写 acceptance/u)
})

test('内容密度体检：≤15s 要点下限 2 条，>15s 至少 3 条；模板写法非法要点名', () => {
  const short = knowledgeDensityWarnings({ ...RICH, targetDuration: 15, keyPoints: ['只有一条'], structure: '随便' })
  assert.ok(short.some((w) => /至少 2 条/u.test(w)), '15s 至少 2 条要点')
  assert.ok(short.some((w) => /不是 T1–T6 模板/u.test(w)))
  const long = knowledgeDensityWarnings({ ...RICH, targetDuration: 30, keyPoints: ['一', '二'] })
  assert.ok(long.some((w) => /至少 3 条/u.test(w)), '30s 至少 3 条要点')
})

test('内容密度体检：旁白字数不足 / 无因果连接词只提示（启发式）', () => {
  const thin = knowledgeDensityWarnings({
    ...RICH,
    narration: [{ text: '水结冰会冒泡。' }, { text: '这是常见现象。' }],
  })
  assert.ok(thin.some((w) => /建议至少 30 字/u.test(w)), '15s 旁白至少 30 字')
  assert.ok(thin.some((w) => /没有因果 \/ 机制连接词/u.test(w)))
})

test('归一化保留 §00 信息骨架，脏 keyPoints 过滤且封顶 8 条', () => {
  const doc = normalizeStoryboard({
    projectId: 'p1', title: 't',
    sections: { '00_creative': { brief: 'b', memoryPoint: ' 记住这个 ', structure: 'T4', keyPoints: [' a ', '', 42, 'b', 'c', 'd', 'e', 'f', 'g', 'h'] } },
  })
  assert.equal(doc.sections['00_creative'].memoryPoint, '记住这个')
  assert.equal(doc.sections['00_creative'].structure, 'T4')
  assert.deepEqual(doc.sections['00_creative'].keyPoints, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])
})

function docOf(creative, over = {}) {
  const sections = {
    ...emptyStoryboardSections(),
    '00_creative': creative,
    '02_visual': { tokens: [{ k: '色彩', v: '冰蓝' }] },
    '03_narration': { lines: [{ id: 'V1', text: '水里溶着空气。', duration: 2.5, shotRef: 'S1-Sh1' }] },
    '04_storyboard': { scenes: [{ id: 'S1', title: '气泡', shots: [{
      id: 'S1-Sh1', duration: 5, frames: 150, camera: '缓慢推近', visual: '冰晶前沿推进', audio: '水声', narrationRef: 'V1', promptEn: 'ice front', backup: false,
    }] }] },
    ...over,
  }
  return createStoryboard({ projectId: 'p1', title: 't', meta: { genre: '科普短片', targetDuration: 15, aspect: '16:9' }, sections })
}

test('validateForSeed：内容密度只进 warnings，绝不进 blockers', () => {
  const doc = docOf({ brief: '讲水结冰气泡' })
  const { blockers, warnings } = validateForSeed(doc)
  assert.deepEqual([...blockers], [], '密度缺项不能阻断落地')
  assert.ok(warnings.some((w) => w.startsWith('[内容密度]')), '应产出内容密度提示')
})

test('内容密度体检：T1–T6 模板校验 —— 编号与名称混写（T2 时间线型）被点名', () => {
  const mixed = knowledgeDensityWarnings({ ...RICH, structure: 'T2 时间线演进型' })
  assert.ok(mixed.some((w) => /编号与模板名不符/u.test(w) && /时间线型是 T3/u.test(w)), '应指出 T2 是对比型、时间线是 T3')
  assert.deepEqual(knowledgeDensityWarnings({ ...RICH, structure: 'T5 证据裁决型' }), [], 'T5 合法')
  assert.deepEqual(knowledgeDensityWarnings({ ...RICH, structure: 'T6 问题解决型' }), [], 'T6 合法')
  assert.deepEqual(knowledgeDensityWarnings({ ...RICH, structure: 'T4 原理拆解型：整体 → 逐层' }), [], '规范名后可带冒号补充')
})

test('内容密度体检：逐镜窗口利用率 —— 16s 只写 39 字被点名并给出建议区间', () => {
  const thinShot = knowledgeDensityWarnings({
    ...RICH,
    narration: [{ id: 'V1', text: '工匠先立木样，定下四十二臂的形制，再核算铜料与泥模，分段铸成。', shotRef: 'S4-Sh1' }],
    shots: [{ id: 'S4-Sh1', duration: 16, visual: '分段铸造', acceptance: ['七段铜身逐段标注'] }],
    charsPerSecond: 5,
  })
  const line = thinShot.find((w) => /S4-Sh1/u.test(w)) ?? ''
  assert.match(line, /旁白 \d+ 字，窗口约 72 字（建议 44–72 字，利用率 \d+%）/u)
  assert.ok(thinShot.some((w) => /至少写到窗口的 60%/u.test(w)))
  const fullShot = knowledgeDensityWarnings({
    ...RICH,
    targetDuration: 10,
    narration: [{ id: 'V1', text: '工匠把熔炉搬上土台，就地炼铜、就地浇铸，铜水方出炉口便灌进范模，七段铜身自下而上接榫合缝。', shotRef: 'S4-Sh1' }],
    shots: [{ id: 'S4-Sh1', duration: 10, visual: '土台熔炉', acceptance: ['熔炉位于土台之上'] }],
    charsPerSecond: 5,
  })
  assert.ok(!fullShot.some((w) => /S4-Sh1/u.test(w) && /利用率/u.test(w)), '写满窗口的镜不再报利用率不足')
})

test('内容密度体检：旁白未关联镜时按全片分镜窗口提示利用率；要点未落地被点名', () => {
  const report = knowledgeDensityReport({
    ...RICH,
    keyPoints: ['水里溶着空气', '冰晶前沿把空气挤走', '三里屯因取土烧砖成村，这个地名流传至今'],
    narration: [{ text: '水结冰会冒泡。' }, { text: '这是常见现象。' }],
    shots: [
      { id: 'S1-Sh1', duration: 10, visual: '冰晶', acceptance: ['冰晶前沿推进'] },
      { id: 'S1-Sh2', duration: 10, visual: '气泡', acceptance: ['气泡被封住'] },
    ],
    charsPerSecond: 5,
  })
  assert.ok(report.warnings.some((w) => /利用率 \d+%.*shotRef|利用率 \d+%/u.test(w) && /分镜总时长/u.test(w)), '未关联时应给全片窗口利用率提示')
  assert.ok(report.warnings.some((w) => /要点 3「三里屯/u.test(w) && /旁白里找不到对应词句/u.test(w)), '未落地要点应被点名')
  const compact = formatDensityCoverage(report)
  assert.ok(compact.some((line) => /信息覆盖表/u.test(line)))
  assert.ok(compact.some((line) => /要点 1「水里溶着空气」/u.test(line)))
})

test('内容密度体检（集成）：代码路线 audio-first 按文本侧指标判；生成路线仍按路线语速判窗口利用率', () => {
  const sections = {
    ...emptyStoryboardSections(),
    '00_creative': {
      brief: '解释古代工匠如何分段铸造千手观音',
      memoryPoint: '分段铸造 + 堆土为台 + 熔炉上台',
      structure: 'T6 问题解决型',
      keyPoints: ['整铸不可行', '范模悬空', '铜水又凉'],
    },
    '02_visual': { tokens: [{ k: '色彩', v: '青铜' }] },
    '03_narration': { lines: [{ id: 'V1', text: '大佛无法一次铸成，工匠把它分成七段，逐段制模、熔铜浇铸，直到头顶。', duration: 8, shotRef: 'S1-Sh1' }] },
    '04_storyboard': { scenes: [{ id: 'S1', title: '铸造', shots: [{ id: 'S1-Sh1', duration: 16, frames: 480, camera: '缓慢推近', visual: '分段铸造', audio: '炉火', narrationRef: 'V1', promptEn: 'casting', backup: false, acceptance: ['七段铜身标注清楚'] }] }] },
  }
  const doc = createStoryboard({ projectId: 'p1', title: '正定大佛', meta: { genre: '科普短片', targetDuration: 16, aspect: '9:16' }, sections })
  // 代码路线 audio-first：不按 16s 窗口卡（镜长由音频定），改判每镜字数 / 因果句 / 整片字/秒
  const web = validateForSeed(doc, { route: 'web-native' })
  assert.deepEqual([...web.blockers], [], '密度提示不得阻断')
  assert.ok(!web.warnings.some((w) => w.includes('窗口约 72 字')), 'audio-first 不再按 16s 窗口报')
  assert.ok(web.warnings.some((w) => w.startsWith('[内容密度]') && /S1-Sh1/u.test(w) && /缺因果\/转折句/u.test(w)), '33 字达标但缺因果/转折句要被点名')
  assert.ok(!web.warnings.some((w) => w.startsWith('[内容密度]') && /低于每镜建议下限 30 字/u.test(w)), '33 字 ≥ 30 不应判薄')
  const canvas = validateForSeed(doc, { route: 'canvas' })
  assert.ok(canvas.warnings.some((w) => /窗口约 65 字/u.test(w)), '生成路线语速 4.5 时 16s 窗口 65 字')

  // 关闭开关：代码路线退回旧窗口口径（5 字/秒 × 0.9 → 72 字）
  const previous = process.env.CANVAS_STUDIO_AUDIO_FIRST
  process.env.CANVAS_STUDIO_AUDIO_FIRST = '0'
  try {
    const legacy = validateForSeed(doc, { route: 'web-native' })
    assert.ok(legacy.warnings.some((w) => w.startsWith('[内容密度]') && /镜 S1-Sh1（16\.0s）旁白 \d+ 字，窗口约 72 字/u.test(w)), '旧口径：代码路线 16s 窗口 72 字')
  } finally {
    if (previous === undefined) delete process.env.CANVAS_STUDIO_AUDIO_FIRST
    else process.env.CANVAS_STUDIO_AUDIO_FIRST = previous
  }
})

test('内容密度体检：T4 信息覆盖表给层间转折句计数（只计数不告警）', () => {
  const report = knowledgeDensityReport({
    ...RICH,
    structure: 'T4 原理拆解型',
    narration: [
      { text: '水里其实溶着空气。' },
      { text: '结冰时冰晶前沿把空气挤走，但气泡却会被前进的冰面封住。' },
    ],
  })
  assert.equal(report.turnLines, 1)
  const lines = formatDensityCoverage(report)
  assert.ok(lines.some((line) => /结构检查：T4 原理拆解型 · 层间转折句 1/u.test(line)))
})

const cfg = {
  dramaApiBase: () => 'http://localhost:9999', maxVideoSeconds: () => 15,
  resolveDramaApiKey: async () => 'fake', resolveFalApiKey: async () => '',
  defaultAspectRatio: () => '16:9', defaultVideoProvider: () => 'drama', workflowMode: () => 'confirm',
  hitlStoryboard: () => true, hitlKeyframe: () => false, autoRetry: () => true, maxParallel: () => 2,
  assetDir: () => '', autoSave: () => true, autoSaveInterval: () => 30,
}

function makeRegistry(dir) {
  const project = { id: 'p1', name: 'P1', dir, createdAt: '1', updatedAt: '1', workflow: { mode: 'confirm', state: 'storyboarding' } }
  return {
    list: async () => [project], getProject: async () => project,
    storyboardFile: (id) => join(dir, `${id}.storyboard.json`),
  }
}

const EXEC = (cwd) => ({ agent: { session: { header: { cwd } } }, signal: new AbortController().signal, concludeTurn: () => {} })

test('write_storyboard 回执：密度提示单独成行 + 附信息覆盖表；补全后不再提示', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-density-'))
  try {
    const tools = createStudioTools(makeRegistry(dir), 0, cfg)
    const tool = tools.find((t) => t.name === 'write_storyboard')
    const baseArgs = {
      title: '为什么冰块里有气泡',
      meta: JSON.stringify({ genre: '科普短片', targetDuration: 15, aspect: '16:9' }),
      visual: JSON.stringify({ tokens: [{ k: '色彩', v: '冰蓝' }] }),
      storyboard: JSON.stringify({ scenes: [{ id: 'S1', title: '气泡', shots: [{ id: 'S1-Sh1', duration: 5, frames: 150, camera: '缓慢推近', visual: '冰晶前沿推进', audio: '水声', narrationRef: 'V1', promptEn: 'ice', backup: false }] }] }),
      narration: JSON.stringify({ lines: [{ id: 'V1', text: '水里溶着空气。', duration: 2.5, shotRef: 'S1-Sh1' }] }),
      creative: JSON.stringify({ brief: '解释水结冰气泡' }),
    }
    const first = await tool.execute(baseArgs, EXEC(dir))
    assert.match(first.text, /故事板已落盘/u)
    assert.match(first.text, /内容密度体检 \d+ 条/u, '回执必须单列密度体检')
    assert.match(first.text, /信息覆盖表/u, '回执必须附逐镜信息覆盖表')
    assert.match(first.text, /利用率 \d+%/u, '覆盖表必须给逐镜窗口利用率')
    assert.match(first.text, /一次补齐再交付/u, '补齐指引必须明确')
    assert.match(first.text, /内容密度体检[\s\S]*一次补齐再交付/u, '仍须提示按覆盖表一次补齐（不阻断）')

    const second = await tool.execute({
      ...baseArgs,
      creative: JSON.stringify({
        brief: '解释水结冰气泡',
        memoryPoint: '气泡是水里的空气被冰晶挤出来封进冰里的',
        structure: 'T4 原理拆解型',
        keyPoints: ['水里溶着空气', '冰晶前沿把空气挤走', '气泡被冰面封住'],
      }),
      narration: JSON.stringify({ lines: [
        { id: 'V1', text: '水里其实溶着空气。', duration: 2.5, shotRef: 'S1-Sh1' },
        { id: 'V2', text: '结冰时冰晶前沿把空气挤走。', duration: 2.5, shotRef: 'S1-Sh1' },
        { id: 'V3', text: '所以空气聚成气泡，被冰面封住。', duration: 3, shotRef: 'S1-Sh1' },
      ] }),
      storyboard: JSON.stringify({ scenes: [{ id: 'S1', title: '气泡', shots: [{ id: 'S1-Sh1', duration: 5, frames: 150, camera: '缓慢推近', visual: '冰晶前沿推进', audio: '水声', narrationRef: 'V1', promptEn: 'ice', backup: false, acceptance: ['冰晶前沿在画面内推进'] }] }] }),
    }, EXEC(dir))
    assert.doesNotMatch(second.text, /内容密度体检/u, '补全后密度体检应清零')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
