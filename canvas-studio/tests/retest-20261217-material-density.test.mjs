/**
 * 2026-12-17 正定大佛第 4 轮复盘的两条修复：
 * 1. 网络素材/调研：web 工具与 bash 里的 curl/wget/python HTTP 统一计入 webResearch，
 *    不再把 S2 的「交付前窗口」在找资料时烧光；
 * 2. 信息密度：知识型薄镜（已配旁白但窗口利用率 <60%）在 write_storyboard 里升级为
 *    落地阻断项；tts_narration 实际配音稿回写 storyboard §03，消除「故事板旧稿 / 成片新稿」分叉。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createStoryboard, emptyStoryboardSections, validateForSeed,
} from '../lib/contracts/storyboard.js'
import { densityLandingBlockers, knowledgeDensityReport } from '../lib/contracts/storyboard-density.js'
import {
  isWebResearchCall, judgeStageBudget, resetStageBudgetForTests, stageBudgetSnapshot,
} from '../lib/stage-budget.js'
import { applyNarrationTextWriteback } from '../lib/narration-text-writeback.js'
import { createStudioTools } from '../lib/host-tools.js'

// ── 1. 联网调研分类 ──

test('2026-12-17 联网调研：web 工具 + bash curl/wget/python HTTP 都进 webResearch 池', () => {
  assert.equal(isWebResearchCall('web_search', { queries: ['正定隆兴寺'] }), true)
  assert.equal(isWebResearchCall('web_fetch', { url: 'https://zh.wikipedia.org/wiki/x' }), true)
  assert.equal(isWebResearchCall('web_image_search', { query: 'x' }), true)
  assert.equal(isWebResearchCall('bash', { command: 'curl -sS "https://baike.baidu.com/item/x" -o /tmp/x.html' }), true)
  assert.equal(isWebResearchCall('bash', { command: 'wget -q -O assets/a.jpg https://upload.wikimedia.org/a.jpg' }), true)
  assert.equal(isWebResearchCall('bash', { command: "python3 - <<'PY'\nimport urllib.request\nprint(urllib.request.urlopen('https://x').status)\nPY" }), true)
  assert.equal(isWebResearchCall('bash', { command: 'ffmpeg -y -i a.mp4 -c copy out.mp4' }), false)
  assert.equal(isWebResearchCall('bash', { command: 'python3 build/make_narration.py' }), false)
  assert.equal(isWebResearchCall('bash', { command: 'ls -la && cat storyboard.json | head -20' }), false)
  assert.equal(isWebResearchCall('read', { file_path: 'storyboard.json' }), false)
})

test('2026-12-17 bash 抓取只进 webResearch 池，不占阶段一普通调用额度', () => {
  resetStageBudgetForTests()
  const key = 's-1217-budget'
  const base = (now) => ({ creationSession: true, sessionKey: key, now })
  judgeStageBudget('confirm_intent_card', {}, base(1_000_000))
  const before = stageBudgetSnapshot(key)
  // 阶段一内连续 5 次 bash curl：全部进 webResearch，不计普通调用（counted）
  for (let i = 0; i < 5; i += 1) {
    const verdict = judgeStageBudget('bash', { command: `curl -sS https://example.com/${i} -o /tmp/${i}.html` }, base(1_000_000 + i))
    assert.equal(verdict.block, false, `第 ${i} 次 curl 不应被拒`)
  }
  const afterWeb = stageBudgetSnapshot(key)
  assert.equal(afterWeb.webResearch, 5, '5 次 curl 计入 webResearch')
  assert.equal(afterWeb.knowledgeReads, before.knowledgeReads, '联网不计分册读取')
  assert.equal(afterWeb.counted, before.counted, '不占普通调用额度')
  // 普通 bash 仍计普通调用
  judgeStageBudget('bash', { command: 'ffmpeg -version' }, base(1_001_000))
  const afterPlain = stageBudgetSnapshot(key)
  assert.equal(afterPlain.counted, afterWeb.counted + 1)
  assert.equal(afterPlain.webResearch, afterWeb.webResearch, '普通 bash 不进联网池')
  resetStageBudgetForTests()
})

// ── 2. 密度落地闸 ──

const THIN_TEXT = '大佛无法一次铸成，工匠把它分成七段，逐段制模、熔铜浇铸。' // 29 字符 / 72 窗 ≈ 40%
const RICH_TEXT = '大佛太高，一次铸不成。因为铜水离炉不久便会凝固，工匠只好把铜像分成七段，'
  + '逐段制模、熔铜浇铸，再借助脚手架从下往上层层叠装，把每一节接缝焊合起来。' // 66 字符 / 72 窗 ≈ 92%

function knowledgeDoc(text) {
  const sections = {
    ...emptyStoryboardSections(),
    '00_creative': {
      brief: '解释古代工匠如何分段铸造千手观音',
      memoryPoint: '分段铸造 + 层层叠装',
      structure: 'T6 问题解决型',
      keyPoints: ['一次铸不成', '分段铸造', '层层叠装'],
    },
    '02_visual': { tokens: [{ k: '色彩', v: '青铜' }] },
    '03_narration': { lines: [{ id: 'V1', text, duration: 10, shotRef: 'S1-Sh1' }] },
    '04_storyboard': {
      scenes: [{
        id: 'S1', title: '铸造', shots: [{
          id: 'S1-Sh1', duration: 16, frames: 480, camera: '缓慢推近', visual: '分段铸造', audio: '炉火',
          narrationRef: 'V1', promptEn: 'casting', backup: false, acceptance: ['七段铜身标注清楚'],
        }],
      }],
    },
  }
  return createStoryboard({ projectId: 'p1', title: '正定大佛', meta: { genre: '科普短片', targetDuration: 16, aspect: '9:16' }, sections })
}

test('2026-12-17 密度落地闸（audio-first）：薄镜进 blockers 只在 enforceDensity 时（默认仍只 warning）', () => {
  const thin = knowledgeDoc(THIN_TEXT)
  const lenient = validateForSeed(thin, { route: 'web-native' })
  assert.ok(!lenient.blockers.some((line) => /旁白过薄/u.test(line)), '默认不阻断')
  assert.ok(lenient.warnings.some((line) => /S1-Sh1/u.test(line) && /低于每镜建议下限 30 字/u.test(line)), 'warning 仍点名薄镜')

  const strict = validateForSeed(thin, { route: 'web-native', enforceDensity: true })
  const denseBlockers = strict.blockers.filter((line) => /§03 旁白过薄/u.test(line))
  assert.equal(denseBlockers.length, 1, '薄镜应进落地阻断项')
  assert.match(denseBlockers[0], /S1-Sh1/u)
  assert.match(denseBlockers[0], /现有 28 字（≈ 音频 5\.6s → 预计镜长 6\.3s）/u)
  assert.match(denseBlockers[0], /每镜至少 30 字（还差 2 字）/u)

  const rich = knowledgeDoc(RICH_TEXT)
  const richStrict = validateForSeed(rich, { route: 'web-native', enforceDensity: true })
  assert.ok(!richStrict.blockers.some((line) => /旁白过薄/u.test(line)), '补足后不再阻断')

  // 2026-12-25：非知识型（网站/品牌/社媒/UGC 等短句体裁）不设 30 字/因果/字速下限、不阻断落地
  const story = createStoryboard({
    projectId: 'p1', title: '悬疑', meta: { genre: '民国悬疑', targetDuration: 16, aspect: '9:16' },
    sections: {
      ...emptyStoryboardSections(),
      '03_narration': { lines: [{ id: 'V1', text: '雨下了一夜。', duration: 3, shotRef: 'S1-Sh1' }] },
      '04_storyboard': { scenes: [{ id: 'S1', title: '雨夜', shots: [{ id: 'S1-Sh1', duration: 16, frames: 480, visual: '雨夜长街', audio: '雨声', narrationRef: 'V1', promptEn: 'rain', acceptance: ['雨丝可见'] }] }] },
    },
  })
  const storyStrict = validateForSeed(story, { route: 'web-native', enforceDensity: true })
  assert.ok(!storyStrict.warnings.some((line) => /缺 structure/u.test(line)), '非知识型片不强制 T1–T6 结构模板')
  assert.ok(!storyStrict.warnings.some((line) => /低于每镜建议下限 30 字/u.test(line)), '非知识型短句不硬卡 30 字')
  assert.ok(!storyStrict.blockers.some((line) => /§03 旁白过薄/u.test(line)), '非知识型薄旁白不阻断落地')
  const storyRich = knowledgeDoc(RICH_TEXT)
  assert.deepEqual(
    densityLandingBlockers(knowledgeDensityReport({ ...knowledgeDenseInput(storyRich), durationAuthority: 'audio' })),
    [],
    '补足后知识型也不阻断',
  )

  // 关闭开关：退回旧窗口利用率口径（含旧的非知识型关键词门）
  const previous = process.env.CANVAS_STUDIO_AUDIO_FIRST
  process.env.CANVAS_STUDIO_AUDIO_FIRST = '0'
  try {
    const legacyStrict = validateForSeed(thin, { route: 'web-native', enforceDensity: true })
    const legacyBlockers = legacyStrict.blockers.filter((line) => /§03 旁白过薄/u.test(line))
    assert.equal(legacyBlockers.length, 1)
    assert.match(legacyBlockers[0], /利用率 \d+%，需 ≥60%/u)
    assert.match(legacyBlockers[0], /至少再补 \d+ 字/u)
    assert.deepEqual(densityLandingBlockers(knowledgeDensityReport(knowledgeDenseInput(story))), [])
  } finally {
    if (previous === undefined) delete process.env.CANVAS_STUDIO_AUDIO_FIRST
    else process.env.CANVAS_STUDIO_AUDIO_FIRST = previous
  }
})

function knowledgeDenseInput(doc) {
  return {
    genre: doc.meta.genre,
    brief: doc.sections['00_creative'].brief,
    targetDuration: doc.meta.targetDuration,
    narration: doc.sections['03_narration'].lines,
    shots: doc.sections['04_storyboard'].scenes.flatMap((scene) => scene.shots),
  }
}

test('2026-12-17 write_storyboard 集成：薄镜不落地，补齐旁白后阻断消失', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cs-1217-land-'))
  try {
    const project = { id: 'p1', name: 'P1', dir, createdAt: '1', updatedAt: '1', workflow: { mode: 'confirm', state: 'storyboarding' } }
    const registry = {
      list: async () => [project], getProject: async () => project,
      storyboardFile: (id) => join(dir, `${id}.storyboard.json`),
      // 2026-12-25：收尾笔会落 awaitingLandingAt（待确认落地标记）。
      updateWorkflow: async (_id, patch) => ({ ...project, workflow: { ...project.workflow, ...patch } }),
    }
    const cfg = {
      dramaApiBase: () => 'http://localhost:9999', maxVideoSeconds: () => 15,
      resolveDramaApiKey: async () => 'fake', resolveFalApiKey: async () => '',
      defaultAspectRatio: () => '16:9', defaultVideoProvider: () => 'drama', workflowMode: () => 'confirm',
      hitlStoryboard: () => true, hitlKeyframe: () => false, autoRetry: () => true, maxParallel: () => 2,
      assetDir: () => '', autoSave: () => true, autoSaveInterval: () => 30,
    }
    const exec = { agent: { session: { header: { cwd: dir } } }, signal: new AbortController().signal, concludeTurn: () => {} }
    const tools = createStudioTools(registry, 0, cfg)
    const tool = tools.find((t) => t.name === 'write_storyboard')
    const argsOf = (text, awaitingLanding) => ({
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
      ...(awaitingLanding ? { awaitingLanding: true } : {}),
    })
    const first = await tool.execute(argsOf(THIN_TEXT, true), exec)
    assert.match(first.text, /§03 旁白过薄/u, '回执必须点名薄镜阻断')
    assert.match(first.text, /落地阻断项/u)
    assert.doesNotMatch(first.text, /已自动落地|已自动落地|拍摄定稿已落地/u)

    const second = await tool.execute(argsOf(RICH_TEXT, true), exec)
    assert.doesNotMatch(second.text, /§03 旁白过薄/u, '补足旁白后阻断消失')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ── 3. 配音稿回写 §03 ──

test('2026-12-17 tts_narration 实际文本回写 §03：同镜单句同步、别的镜不动', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cs-1217-textwb-'))
  try {
    const sections = {
      ...emptyStoryboardSections(),
      '03_narration': { lines: [
        { id: 'V1', text: '旧稿很短。', duration: 3, shotRef: 'S1-Sh1' },
        { id: 'V2', text: '第二镜旧稿。', duration: 3, shotRef: 'S2-Sh1' },
      ] },
      '04_storyboard': { scenes: [
        { id: 'S1', title: '开场', shots: [{ id: 'S1-Sh1', duration: 5, frames: 150 }] },
        { id: 'S2', title: '中段', shots: [{ id: 'S2-Sh1', duration: 5, frames: 150 }] },
      ] },
    }
    const doc = createStoryboard({ projectId: 'p1', title: 't', meta: { genre: '科普', targetDuration: 10, aspect: '16:9' }, sections })
    const file = join(dir, 'storyboard.json')
    writeFileSync(file, JSON.stringify(doc), 'utf8')
    const registry = {
      storyboardFile: () => file,
      projectDir: () => dir,
      readCanvas: async () => ({ nodes: [] }),
    }
    const nextText = '这是配音阶段重写后的旁白稿，信息量明显比故事板旧稿更足。'
    const outcome = await applyNarrationTextWriteback({
      registry, projectId: 'p1', lines: [{ text: nextText, shotRef: 'S1-Sh1' }],
    })
    assert.deepEqual(outcome.warnings, [])
    assert.ok(outcome.notes.some((line) => /旁白文本同步：1 句/u.test(line)), outcome.notes.join('\n'))
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(saved.sections['03_narration'].lines[0].text, nextText, '§03 V1 应回写为实际配音稿')
    assert.equal(saved.sections['03_narration'].lines[1].text, '第二镜旧稿。', '未配音的镜不动')

    // 同镜多句时不猜，只警告
    const multi = await applyNarrationTextWriteback({
      registry, projectId: 'p1', lines: [{ text: '另一份新稿。', shotRef: 'S1-Sh1' }],
    })
    assert.ok(multi.notes.some((line) => /旁白文本同步：1 句/u.test(line)))
    const again = await applyNarrationTextWriteback({
      registry, projectId: 'p1', lines: [{ text: '不存在的镜的稿子。', shotRef: 'S9-Sh9' }],
    })
    assert.ok(again.warnings.some((line) => /找不到对应旁白句/u.test(line)))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
