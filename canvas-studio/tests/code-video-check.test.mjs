/**
 * code video 质检工具（`code-video-check.mjs`）的门禁。
 *
 * ## 为什么要有这道门
 *
 * 2026-12-21 真机 4 镜 30s 片：单镜都过闸、交付卡也写了 `deliverable=true`，但整片仍有
 * 4 模板配额超限、母题重复 3 镜、成片 ~15% 无字帧、交付卡未决项「（未填）」。
 * 这些结论现在由工具自动给出，所以**工具的判据本身必须被钉死**——判据一漂移，
 * 就会把有内容的镜误判成空拍（逼 agent 做无谓返工）或把真问题放过（等于没做）。
 *
 * ## 判什么
 *
 * 1. **母题检测**：从 CSS 结构反推「巨字横穿 / 满屏斜纹 / 圆环 / 三态字 / 逐字描边」，
 *    对 8 个模板逐个断言（c02 巨字+斜纹+三态、c06 逐字描边、c09 圆环、静态底版无母题）。
 * 2. **模板识别**：镜页抄了哪个模板靠关键帧名相似度，静态镜靠槽位键。
 * 3. **抽帧判定**：合成帧 → 纯色 / 满屏斜纹 / 有内容三分类（纯色帧与斜纹帧都算「无字帧」，
 *    大字压底色的帧必须判成「有内容」——这是最容易误报的一类）。
 * 4. **配额与母题计数**：整片模板种类、相邻同模板、同模板镜数、母题次数与连用。
 * 5. **交付卡字段**：`openIssues` 仍是「（未填）」而 `deliveredWithGaps=true` 必须判红。
 * 6. **整片 strip 计划**：每镜首 / 中 / 尾三帧的时刻。
 * 7. **CLI 真跑**：工具在 `skills/` 下（创作会话守卫放行），能对临时项目目录跑出 FAIL 清单。
 * 8. **2026-12-25 W7 误报修复回归**：底色提取排除透明盖层/圆角面板/嵌套层；色板只算被引用变量；
 *    抽帧分类近色合并/色板外内容/暗底 UI 非斜纹；`_src` 跳过；FILM-SKIP 判 FAIL；流式抽帧不爆内存。
 *
 * 运行：node --test tests/code-video-check.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  classifyFrame,
  detectMotifs,
  emptySpans,
  fingerprintOf,
  matchTemplate,
  planStrip,
  quotaFindings,
  cardFindings,
  paletteFindings,
  shotModel,
  parseShotCss,
  resolveCssColor,
  backgroundOf,
  usedPalette,
  backgroundDistance,
  BG_TOLERANCE,
  inspectFilm,
  checkProject,
  QUOTA,
} from '../skills/canvas-studio-creation/tools/code-video-check.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(HERE, '..')
const TEMPLATES = join(PACKAGE_ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-templates')

const readTemplate = async (id) => readFile(join(TEMPLATES, `admuse-1502-6d70-${id}.html`), 'utf8')

test('母题检测：8 个模板的强母题归属与人工判断一致', async () => {
  const expected = {
    c01: { 巨字横穿: 0, 满屏斜纹: 0, 圆环: 0, 三态字: 0, 逐字描边: 0 },
    c02: { 巨字横穿: 1, 满屏斜纹: 1, 圆环: 0, 三态字: 1, 逐字描边: 0 },
    c03: { 巨字横穿: 0, 满屏斜纹: 0, 圆环: 0, 三态字: 0, 逐字描边: 0 },
    c05: { 巨字横穿: 0, 满屏斜纹: 0, 圆环: 0, 三态字: 0, 逐字描边: 0 },
    c06: { 巨字横穿: 1, 满屏斜纹: 1, 圆环: 0, 三态字: 0, 逐字描边: 1 },
    c07: { 巨字横穿: 1, 满屏斜纹: 1, 圆环: 1, 三态字: 0, 逐字描边: 0 },
    c08: { 巨字横穿: 0, 满屏斜纹: 1, 圆环: 0, 三态字: 1, 逐字描边: 0 },
    c09: { 巨字横穿: 0, 满屏斜纹: 1, 圆环: 1, 三态字: 0, 逐字描边: 0 },
  }
  for (const [id, want] of Object.entries(expected)) {
    const { motifs } = detectMotifs(await readTemplate(id))
    for (const [motif, value] of Object.entries(want)) {
      assert.ok(
        (motifs[motif] ?? 0) > 0 === value > 0,
        `${id} 的母题「${motif}」判定与人工判断不一致：期望 ${value > 0 ? '有' : '无'}，实际 ${motifs[motif]}`,
      )
    }
  }
})

test('母题检测：静态底版（无位移的巨字）不算「巨字横穿」', async () => {
  // c03 的描边巨字 720px 但整页没有位移关键帧——静态 ≠ 横穿
  const { motifs } = detectMotifs(await readTemplate('c03'))
  assert.equal(motifs.巨字横穿, 0)
  assert.equal(motifs.满屏斜纹, 0)
})

test('模板识别：镜页抄自哪个模板靠关键帧名；静态镜靠槽位键', async () => {
  const ids = ['c01', 'c02', 'c03', 'c05', 'c06', 'c07', 'c08', 'c09']
  const candidates = []
  for (const id of ids) {
    candidates.push({ name: `admuse-1502-6d70-${id}`, fingerprint: fingerprintOf(await readTemplate(id)) })
  }
  for (const id of ids) {
    const html = await readTemplate(id)
    const matched = matchTemplate(fingerprintOf(html), candidates)
    assert.equal(matched.name, `admuse-1502-6d70-${id}`, `${id} 模板识别错了：${matched.name}`)
    assert.equal(matched.score, 1, `${id} 与自身的相似度应为 1`)
  }
  // 一页跟谁都不像的（自写镜）不得被硬套成某个模板
  const custom = '<body data-canvas="1920x1080" data-shot-seconds="3"><style>.a{color:red}</style><div class="a" data-bind="x">___</div></body>'
  const matched = matchTemplate(fingerprintOf(custom), candidates)
  assert.equal(matched.name, '自写')
})

/** 造一帧纯色 / 斜纹 / 有内容的原始 RGB 缓冲。 */
function makeFrame(width, height, painter) {
  const buffer = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = painter(x, y)
      const o = (y * width + x) * 3
      buffer[o] = r
      buffer[o + 1] = g
      buffer[o + 2] = b
    }
  }
  return buffer
}

test('抽帧判定：纯色 / 满屏斜纹 / 大字压底色 三分类（最易误报的一类必须判成有内容）', () => {
  const width = 160
  const height = 90
  const palette = [[14, 27, 58], [226, 59, 46], [244, 239, 230]]

  const solid = makeFrame(width, height, () => [14, 27, 58])
  assert.equal(classifyFrame(solid, width, height, palette).kind, 'solid')

  const stripes = makeFrame(width, height, (x, y) => (((x + y) >> 3) % 2 === 0 ? [226, 59, 46] : [14, 27, 58]))
  const stripeVerdict = classifyFrame(stripes, width, height, palette)
  assert.equal(stripeVerdict.kind, 'stripes', `斜纹帧判成了 ${stripeVerdict.kind}`)

  // 大字压在纯底色上：只有中间几行有另一种颜色，且第三色占比很小——不能误判成空拍
  const withText = makeFrame(width, height, (x, y) => {
    if (y >= 30 && y < 50 && x >= 40 && x < 120) return [244, 239, 230]
    return [14, 27, 58]
  })
  const textVerdict = classifyFrame(withText, width, height, palette)
  assert.equal(textVerdict.kind, 'content', `大字帧被误判成 ${textVerdict.kind}`)

  // 没有色板时也要能判（自己聚类）
  assert.equal(classifyFrame(solid, width, height, null).kind, 'solid')
  assert.equal(classifyFrame(stripes, width, height, null).kind, 'stripes')
})

test('无字帧时段：连续的无字帧合成一段，空档短于阈值不报', () => {
  const frames = [
    { kind: 'content' },
    { kind: 'solid' },
    { kind: 'content' },
    { kind: 'stripes' },
    { kind: 'stripes' },
    { kind: 'stripes' },
  ]
  const spans = emptySpans(frames, 0.2)
  assert.equal(spans.length, 1, `应只报出 1 段，实际 ${spans.length}`)
  assert.equal(spans[0].seconds, 0.6)
  assert.equal(spans[0].kind, 'stripes')
  // 阈值放宽后不该报
  assert.deepEqual(emptySpans(frames, 0.2, 1), [])
})

test('配额检查：4 镜 4 模板 + 母题重复 → 判红；模板种类、相邻、次数都点名', () => {
  const shots = [
    { shotId: 'S1-Sh1', template: 't-a', motifs: { 巨字横穿: 1, 满屏斜纹: 1, 圆环: 0, 三态字: 1, 逐字描边: 0 } },
    { shotId: 'S1-Sh2', template: 't-b', motifs: { 巨字横穿: 1, 满屏斜纹: 1, 圆环: 0, 三态字: 0, 逐字描边: 1 } },
    { shotId: 'S2-Sh1', template: 't-c', motifs: { 巨字横穿: 0, 满屏斜纹: 1, 圆环: 0, 三态字: 1, 逐字描边: 0 } },
    { shotId: 'S2-Sh2', template: 't-d', motifs: { 巨字横穿: 1, 满屏斜纹: 1, 圆环: 1, 三态字: 0, 逐字描边: 0 } },
  ]
  const findings = quotaFindings(shots)
  const ids = findings.map((f) => f.id)
  assert.ok(ids.includes('QUOTA-KINDS'), '4 种模板应判红')
  assert.ok(ids.includes('MOTIF-COUNT'), '母题出现 3 次应判红')
  assert.ok(ids.includes('MOTIF-ADJACENT'), '母题相邻连用应判红')
  assert.equal(findings.filter((f) => f.level === 'FAIL').length > 0, true)

  // 相邻同模板 + 同模板超 2 镜
  const repeated = [
    { shotId: 'A', template: 't-a', motifs: { 巨字横穿: 0, 满屏斜纹: 0, 圆环: 0, 三态字: 0, 逐字描边: 0 } },
    { shotId: 'B', template: 't-a', motifs: { 巨字横穿: 0, 满屏斜纹: 0, 圆环: 0, 三态字: 0, 逐字描边: 0 } },
    { shotId: 'C', template: 't-a', motifs: { 巨字横穿: 0, 满屏斜纹: 0, 圆环: 0, 三态字: 0, 逐字描边: 0 } },
  ]
  const repeatedFindings = quotaFindings(repeated)
  const repeatedIds = repeatedFindings.map((f) => f.id)
  assert.ok(repeatedIds.includes('QUOTA-ADJACENT'), '相邻同模板应判红')
  assert.ok(repeatedIds.includes('QUOTA-COUNT'), '同模板 3 镜应判红')
})

test('配额检查：合规的整片不该被判红', () => {
  const shots = [
    { shotId: 'A', template: 't-main', motifs: { 巨字横穿: 1, 满屏斜纹: 0, 圆环: 0, 三态字: 0, 逐字描边: 0 } },
    { shotId: 'B', template: 't-side', motifs: { 巨字横穿: 0, 满屏斜纹: 0, 圆环: 0, 三态字: 0, 逐字描边: 0 } },
    { shotId: 'C', template: 't-main', motifs: { 巨字横穿: 0, 满屏斜纹: 0, 圆环: 0, 三态字: 0, 逐字描边: 0 } },
  ]
  const findings = quotaFindings(shots).filter((f) => f.level === 'FAIL')
  assert.deepEqual(findings, [], '合规整片不该有 FAIL：' + findings.map((f) => f.title).join(' / '))
})

test('色板检查：底色跳了判红；本地色增删只告警；主题色镜不参与比对但混用会告警', () => {
  // 同底色 + 同色板 → 没问题
  const same = [
    { shotId: 'A', paletteKind: 'hex', paletteSet: ['#0e1b3a', '#e23b2e'], background: '#0e1b3a' },
    { shotId: 'B', paletteKind: 'hex', paletteSet: ['#0e1b3a', '#e23b2e'], background: '#0e1b3a' },
  ]
  assert.deepEqual(paletteFindings(same), [])

  // 底色一致、只是多一个本地强调色 → 只告警，不判红
  // （真机 2026-12-21 10:14 的 8 镜自写科普片就是这种：底色统一、每镜一个自己的强调色）
  const drift = [...same, {
    shotId: 'C', paletteKind: 'hex', paletteSet: ['#0e1b3a', '#22cc88'], background: '#0e1b3a',
  }]
  const driftFindings = paletteFindings(drift)
  assert.equal(driftFindings.length, 1)
  assert.equal(driftFindings[0].id, 'PALETTE-DRIFT')
  assert.equal(driftFindings[0].level, 'WARN')
  assert.match(driftFindings[0].detail, /#22cc88/u)

  // 底色跳了 → 判红（整片最该抓的那个）
  const jumped = [...same, {
    shotId: 'C', paletteKind: 'hex', paletteSet: ['#0e1b3a', '#e23b2e'], background: '#e23b2e',
  }]
  const jumpFindings = paletteFindings(jumped)
  assert.equal(jumpFindings.length, 1)
  assert.equal(jumpFindings[0].id, 'PALETTE-BG')
  assert.equal(jumpFindings[0].level, 'FAIL')
  assert.match(jumpFindings[0].detail, /#e23b2e/u)

  // 主题色镜（跟整片主题走、无本地色板）不参与集合比对
  const themed = [
    { shotId: 'A', paletteKind: 'hex', paletteSet: ['#0e1b3a'], background: '#0e1b3a' },
    { shotId: 'B', paletteKind: 'theme', paletteSet: [], background: '#0e1b3a' },
  ]
  const mixed = paletteFindings(themed)
  assert.equal(mixed.length, 1)
  assert.equal(mixed[0].id, 'PALETTE-MIXED')
  assert.equal(mixed[0].level, 'WARN')
})

test('底色提取：body 的 var 底色 / 满幅层的纯色 / rgb() / 渐变不算底色', () => {
  const palette = new Map([['--c-bg', '#0b1b2b'], ['--src-1', '#0e1b3a']])
  assert.equal(resolveCssColor('#0B1B2B', palette), '#0b1b2b')
  assert.equal(resolveCssColor('rgb(226, 59, 46)', palette), '#e23b2e')
  assert.equal(resolveCssColor('var(--c-bg)', palette), '#0b1b2b')
  assert.equal(resolveCssColor('var(--none)', palette), null)
  assert.equal(resolveCssColor('linear-gradient(180deg,#000,#fff)', palette), null)

  // 自写镜：body 底色走 var
  const selfShot = parseShotCss('<style>:root{--c-bg:#0b1b2b} body{background:var(--c-bg);} .stage{position:absolute;inset:0;}</style>')
  assert.equal(backgroundOf(selfShot.rules, palette)?.hex, '#0b1b2b')

  // 翻译模板：满幅层 `.l1` 才是底色（body 只是 #000 垫底）
  const translated = parseShotCss('<style>:root{--src-1:#0e1b3a;} body{background:#000;} .l1{inset:0;background-color:#0e1b3a;} .l6{inset:0;background-image:repeating-linear-gradient(45deg,red,blue);}</style>')
  assert.equal(backgroundOf(translated.rules, palette)?.hex, '#0e1b3a')

  // 渐变满幅层不算底色（那是这一镜的画意），退回 body
  const gradient = parseShotCss('<style>:root{--c-bg:#0b1b2b;} body{background:var(--c-bg);} .dawn{position:absolute;inset:0;background:linear-gradient(180deg,#0B1B2B,#C98F5E);}</style>')
  assert.equal(backgroundOf(gradient.rules, palette)?.hex, '#0b1b2b')
})

test('交付卡检查：未决项「（未填）」而 deliveredWithGaps=true 必须判红', () => {
  const card = {
    verdict: { deliverable: true, blockers: [] },
    pending: { openIssues: '（未填）', deliveredWithGaps: true },
    durationCheck: { targetDurationSec: 30, actualDurationSec: 30.1, deltaSec: 0.1, toleranceSec: 3 },
    loudnessCheck: {
      targetLufs: -16, toleranceLu: 2, measuredLufs: -16.1, truePeakCeilingDbtp: -1.5,
      measuredTruePeakDbtp: -1.8, audioMissing: false,
    },
  }
  const findings = cardFindings(card)
  const issue = findings.find((f) => f.id === 'CARD-ISSUES')
  assert.ok(issue !== undefined, '未决项没填必须报出来')
  assert.equal(issue.level, 'FAIL')

  // 填了就不该再报
  const filled = { ...card, pending: { openIssues: '无', deliveredWithGaps: false } }
  assert.equal(cardFindings(filled).some((f) => f.id === 'CARD-ISSUES'), false)

  // 响度与真峰越界要判红
  const loud = {
    ...card,
    pending: { openIssues: '无', deliveredWithGaps: false },
    loudnessCheck: { ...card.loudnessCheck, measuredLufs: -22, measuredTruePeakDbtp: -0.2 },
  }
  const loudIds = cardFindings(loud).map((f) => f.id)
  assert.ok(loudIds.includes('LOUDNESS-LUFS'))
  assert.ok(loudIds.includes('LOUDNESS-PEAK'))
})

test('整片 strip 计划：每镜取首 / 中 / 尾三帧，时刻随镜长递推', () => {
  const plan = planStrip([
    { shotId: 'A', seconds: 6 },
    { shotId: 'B', seconds: 4 },
  ])
  assert.equal(plan.frames.length, 6)
  assert.deepEqual(plan.frames.map((f) => f.label), ['首', '中', '尾', '首', '中', '尾'])
  assert.equal(plan.frames[0].t, 0.12)
  assert.equal(plan.frames[1].t, 3)
  assert.equal(plan.frames[2].t, 5.88)
  assert.equal(plan.frames[3].t, 6.12)
  assert.equal(plan.duration, 10)
})

test('镜页模型：色板、槽位、母题、模板归属一次读齐', async () => {
  const html = await readTemplate('c02')
  const candidates = [{ name: 'admuse-1502-6d70-c02', fingerprint: fingerprintOf(html) }]
  const model = shotModel(html, candidates)
  assert.equal(model.seconds, 4.542)
  assert.deepEqual(model.slots, ['l2', 'l3', 'l5', 'l8', 'l9'])
  assert.deepEqual(model.paletteSet, ['#16205e', '#e8262a', '#ffffff'])
  assert.equal(model.template, 'admuse-1502-6d70-c02')
  assert.ok(model.motifs.满屏斜纹 >= 1, 'c02 有满屏斜纹层')
})

test('质检 CLI 位于 skills/ 下（创作会话守卫放行）且能对项目目录跑出 FAIL 清单', async () => {
  const cli = join(PACKAGE_ROOT, 'skills', 'canvas-studio-creation', 'tools', 'code-video-check.mjs')
  const { judgeSourceProbe } = await import('../lib/source-read-policy.js')
  const allowed = judgeSourceProbe(
    'bash',
    { command: `node "${cli}" --project /tmp/proj --strip` },
    { creationSession: true, pluginRoot: PACKAGE_ROOT },
  )
  assert.equal(allowed.block, false, `创作会话应放行 skill 内质检工具：${allowed.reason}`)

  // 造一个临时项目：4 镜全用 c02（配额超限）+ 交付卡未决项没填
  const dir = await mkdtemp(join(tmpdir(), 'cv-check-'))
  const shotIds = ['S1-Sh1', 'S1-Sh2', 'S2-Sh1', 'S2-Sh2']
  for (const shotId of shotIds) {
    await mkdir(join(dir, 'web-native', shotId), { recursive: true })
    await writeFile(join(dir, 'web-native', shotId, 'index.html'), await readTemplate('c02'), 'utf8')
  }
  await mkdir(join(dir, 'deliver'), { recursive: true })
  await writeFile(join(dir, 'deliver', 'card.json'), JSON.stringify({
    verdict: { deliverable: true, blockers: [] },
    pending: { openIssues: '（未填）', deliveredWithGaps: true },
  }), 'utf8')

  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)
  let stdout = ''
  let failed = false
  try {
    const result = await run(process.execPath, [cli, '--project', dir, '--no-frames'])
    stdout = result.stdout
  } catch (error) {
    failed = true
    stdout = error.stdout ?? ''
  }
  assert.equal(failed, true, '有 FAIL 时 CLI 应以非 0 退出')
  assert.match(stdout, /QUOTA-COUNT/u, '同一模板 4 镜应判红')
  assert.match(stdout, /CARD-ISSUES/u, '交付卡未决项没填应判红')
  assert.match(stdout, /合计：FAIL/u)
})

test('质检 CLI 的整片 strip 会落一张拼条图', async () => {
  const cli = join(PACKAGE_ROOT, 'skills', 'canvas-studio-creation', 'tools', 'code-video-check.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'cv-strip-'))
  await mkdir(join(dir, 'web-native', 'A'), { recursive: true })
  await writeFile(join(dir, 'web-native', 'A', 'index.html'), await readTemplate('c01'), 'utf8')
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)
  // 没有成片时 strip 不应崩，且报告里说清原因
  let stdout = ''
  try {
    const result = await run(process.execPath, [cli, '--project', dir, '--strip', '--no-frames'])
    stdout = result.stdout
  } catch (error) {
    stdout = error.stdout ?? ''
  }
  assert.match(stdout, /code video 质检/u)
  assert.match(stdout, /整片拼条/u)
})

test('stripOutputPath：--out 未传（空串）时回落到 build/code-video-strip.jpg（session-bebec564 拼条失败）', async () => {
  const { stripOutputPath } = await import('../skills/canvas-studio-creation/tools/code-video-check.mjs')
  const root = '/tmp/proj'
  assert.equal(stripOutputPath(root, ''), join(root, 'build', 'code-video-strip.jpg'), '空串必须按缺省处理')
  assert.equal(stripOutputPath(root, undefined), join(root, 'build', 'code-video-strip.jpg'), 'undefined 走缺省')
  assert.equal(stripOutputPath(root, '/tmp/out.jpg'), '/tmp/out.jpg', '显式 --out 保留')
})

/* ------------------------------------------------- 2026-12-25 W7 误报修复（复盘回归） */

test('底色提取：透明盖层 / 圆角面板 / 嵌套满幅层不算底色；翻译模板 .l1 仍是底色', () => {
  const palette = new Map([['--ink', '#111210'], ['--orange', '#ff5c35'], ['--src-0', '#0e1b3a']])
  // Visit reels 2 S1-Sh1：.flash{inset:0;background:var(--orange);opacity:0} 是动画盖层
  const flash = parseShotCss('<style>:root{--ink:#111210;--orange:#ff5c35} body{background:var(--ink);} .flash{position:absolute;inset:0;background:var(--orange);opacity:0;animation:flash 1.2s linear 3.05s both}</style>')
  assert.equal(backgroundOf(flash.rules, palette)?.hex, '#111210')
  assert.equal(backgroundOf(flash.rules, palette)?.from, 'body')
  // brand2 S2-Sh3：.win{inset:0;background:#f4f1e9;border-radius:20px} 是满幅面板，不是底色
  const win = parseShotCss('<style>body{background:#111210;} .win{position:absolute;inset:0;background:#f4f1e9;border-radius:20px;overflow:hidden;box-shadow:0 60px 140px rgba(0,0,0,.7)}</style>')
  assert.equal(backgroundOf(win.rules, palette)?.hex, '#111210')
  // Visit reels 2 S3-Sh12：.preview .screen 是嵌套满幅层，不是整片底色
  const nested = parseShotCss('<style>body{background:#111210;} .preview .screen{position:absolute;inset:0;background:#000}</style>')
  assert.equal(backgroundOf(nested.rules, palette)?.hex, '#111210')
  // 翻译模板 .l1（简单选择器、无圆角、不透明、带动画）仍取它当底色
  const l1 = parseShotCss('<style>:root{--src-0:#0e1b3a} body{background:#000;} .l1{inset:0;background-color:var(--src-0);animation:l1-bg 4s linear both}</style>')
  assert.equal(backgroundOf(l1.rules, palette)?.hex, '#0e1b3a')
})

test('色板只算被引用的变量：未使用变量不进 paletteSet（--bg2 / --cyan 噪声）', () => {
  const html = '<style>:root{--bg:#0b0b16;--bg2:#0B0B0B;--accent:#d7ff63;--inline:#123456} body{background:var(--bg);color:var(--accent)}</style>'
    + '<body data-canvas="1920x1080" data-shot-seconds="3"><div class="t" data-bind="t" style="border-color:var(--inline)">x</div></body>'
  const used = usedPalette(html)
  assert.equal(used.has('--bg'), true)
  assert.equal(used.has('--bg2'), false, '未使用变量不算色板')
  assert.equal(used.has('--inline'), true, '内联 style 引用的变量也算')
  const model = shotModel(html)
  assert.deepEqual(model.paletteSet, ['#0b0b16', '#123456', '#d7ff63'])
})

test('底色近色容差：近黑之间不算跳色；真跳色仍判红', () => {
  assert.ok(backgroundDistance('#000000', '#111210') < BG_TOLERANCE, '#000 vs #111210 应算同底色')
  const shots = [
    { shotId: 'A', paletteKind: 'hex', paletteSet: ['#111210', '#ff5c35'], background: '#111210' },
    { shotId: 'B', paletteKind: 'hex', paletteSet: ['#111210', '#ff5c35'], background: '#000000' },
  ]
  assert.equal(paletteFindings(shots).some((f) => f.id === 'PALETTE-BG'), false, '近黑不算跳色')
  const jumped = [...shots, { shotId: 'C', paletteKind: 'hex', paletteSet: ['#111210', '#e23b2e'], background: '#e23b2e' }]
  assert.equal(paletteFindings(jumped).some((f) => f.id === 'PALETTE-BG'), true, '真跳色仍判红')
})

test('抽帧分类：近色色板不拆簇、色板外文字不被吞、暗底 UI 不判斜纹、真斜纹仍判 stripes', () => {
  const width = 160
  const height = 90
  const near = [[0x0b, 0x0b, 0x16], [0x0b, 0x0b, 0x0a]]
  // ① 底色 + 色板近色：合并后不拆簇 → 纯色仍 solid（不误判 stripes）
  const solid = makeFrame(width, height, () => [0x0b, 0x0b, 0x16])
  assert.equal(classifyFrame(solid, width, height, near).kind, 'solid')
  // ② 文字色不在色板（如主题前景色）：不能被吞成底色
  const withText = makeFrame(width, height, (x, y) => (y >= 40 && y < 46 && x >= 50 && x < 110 ? [0xf4, 0xf1, 0xe9] : [0x0b, 0x0b, 0x16]))
  assert.equal(classifyFrame(withText, width, height, near).kind, 'content', '色板外文字必须判有内容')
  // ③ 暗底 UI 面板（底色 ~31% / 面板 ~68%，行内多次切换）不是满屏斜纹（brand3 43.4s 误报）
  const ui = makeFrame(width, height, (x, y) => {
    if (x > 20 && x < 140 && y > 10 && y < 80) return (x % 16) < 2 || (y % 10) < 1 ? [0x8f, 0x8b, 0x80] : [0x1a, 0x1b, 0x18]
    return [0x11, 0x12, 0x10]
  })
  const uiPalette = [[0x11, 0x12, 0x10], [0x1a, 0x1b, 0x18], [0x8f, 0x8b, 0x80]]
  assert.equal(classifyFrame(ui, width, height, uiPalette).kind, 'content')
  // ④ 真 50/50 斜纹仍判 stripes
  const stripes = makeFrame(width, height, (x, y) => (((x + y) >> 3) % 2 === 0 ? [226, 59, 46] : [14, 27, 58]))
  assert.equal(classifyFrame(stripes, width, height, [[14, 27, 58], [226, 59, 46]]).kind, 'stripes')
})

test('质检目录口径：_src / .hidden 等辅助目录不当镜目录（不报 SHOT-HTML）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cv-aux-'))
  await mkdir(join(dir, 'web-native', 'S1-Sh1'), { recursive: true })
  await writeFile(join(dir, 'web-native', 'S1-Sh1', 'index.html'), await readTemplate('c01'), 'utf8')
  await mkdir(join(dir, 'web-native', '_src', 'assets'), { recursive: true })
  await mkdir(join(dir, 'web-native', '.hidden'), { recursive: true })
  const report = await checkProject(dir, { frames: false })
  assert.equal(report.findings.some((f) => f.id === 'SHOT-HTML'), false, '_src/.hidden 不能报 SHOT-HTML')
  assert.deepEqual(report.shots.map((shot) => shot.shotId), ['S1-Sh1'])
})

test('FILM-SKIP 判 FAIL：成片抽帧没跑成（坏成片 / 无 ffmpeg）不能按 WARN 放行', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cv-film-skip-'))
  await mkdir(join(dir, 'web-native', 'S1-Sh1'), { recursive: true })
  await writeFile(join(dir, 'web-native', 'S1-Sh1', 'index.html'), await readTemplate('c01'), 'utf8')
  await mkdir(join(dir, 'deliver'), { recursive: true })
  await writeFile(join(dir, 'deliver', 'final.mp4'), 'not-a-real-video', 'utf8')
  const report = await checkProject(dir)
  const skip = report.findings.find((f) => f.id === 'FILM-SKIP')
  assert.ok(skip !== undefined, '抽帧失败必须报 FILM-SKIP')
  assert.equal(skip.level, 'FAIL', 'FILM-SKIP 必须是 FAIL（成片未验）')
})

test('auditTimeline：无 CSS 层（canvas / 纯脚本驱动镜）跳过空拍审计，不把整段判成纯底色空拍', async () => {
  const { auditTimeline } = await import('../skills/canvas-studio-creation/tools/code-video-retime.mjs')
  const audit = auditTimeline('<body data-canvas="1920x1080" data-shot-seconds="6"><canvas id="c" width="1920" height="1080"></canvas></body>')
  assert.deepEqual(audit.gaps, [])
  assert.equal(audit.skipped, true)
})

const HAS_FFMPEG = (() => {
  try {
    return spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0
  } catch {
    return false
  }
})()

test('inspectFilm 流式抽帧：1088×1920 / 60s 竖屏长片不再因 rawvideo 超上限被跳过', { skip: HAS_FFMPEG ? false : '本机没有 ffmpeg' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cv-film-stream-'))
  const video = join(dir, 'long.mp4')
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x111210:s=1088x1920:d=60:r=5', '-pix_fmt', 'yuv420p', video])
  assert.equal(made.status, 0, `造测试成片失败：${made.stderr?.toString().slice(0, 200)}`)
  const film = await inspectFilm(video, { ffmpegPath: 'ffmpeg', maxFrames: 300 })
  assert.equal(film.available, true)
  assert.ok(film.frames.length >= 290, `应抽到 ~300 帧，实际 ${film.frames.length}`)
  assert.equal(film.frames.every((frame) => frame.kind === 'solid'), true, '纯色成片每帧都应判 solid')
})
