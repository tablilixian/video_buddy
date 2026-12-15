/**
 * 故事板内容密度体检（2026-12-15 剧本单薄治理）行为级测试。
 *
 * 守三件事：
 * 1. 判定是确定性的（纯函数、只数能数出来的东西），非知识型片零提示；
 * 2. 体检只出 warning，绝不进 blockers —— 不阻断落地、不制造「模型自评循环」；
 * 3. write_storyboard 回执单列「内容密度体检」并写明「最多补一轮」，补全后不再提示。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createStoryboard, emptyStoryboardSections, normalizeStoryboard, validateForSeed,
} from '../lib/contracts/storyboard.js'
import { knowledgeDensityWarnings } from '../lib/contracts/storyboard-density.js'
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
  assert.ok(short.some((w) => /不是 T1–T4 模板/u.test(w)))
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

test('write_storyboard 回执：密度提示单独成行 + 写明最多补一轮；补全后不再提示', async () => {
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
    assert.match(first.text, /最多补一轮/u, '必须明示防自评循环的边界')
    assert.match(first.text, /不要为提示读回全文反复自评改写/u)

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
