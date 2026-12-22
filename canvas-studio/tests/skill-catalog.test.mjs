/**
 * 技能广场元数据冒烟测试（CV-065 Phase B）。
 *
 * 核心保障（双向）：
 *   正向：skills/ 目录下每个已注册 skill 都能在 skill-catalog 取到展示元数据
 *         —— 新增 skill 忘记补表直接红（否则广场静默漏技能）。
 *   反向（CV-117）：catalog 每条都必须在 skills/ 下真实存在 —— 删除或改名后
 *         残留的幽灵条目直接红（否则广场出现点不动的死卡）。
 *
 * 直连 Host tsc 编译产物 lib/skill-catalog.js。
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SKILL_CATALOG, VISIBLE_CATALOG, SKILL_CATEGORY_IDS, SKILL_CATEGORY_LABELS, SKILL_ICON_IDS,
  getSkillEntry, recommendedSkills, skillCountByCategory, skillsByCategory,
} from '../lib/skill-catalog.js'
import { MINIMAX_SKILL_NAMES } from '../lib/skills/minimax-skills.js'

test('catalog：条目自身合法（name 唯一 / 字段非空 / hue 在 0-360 / icon 与 category 已声明）', () => {
  const seen = new Set()
  for (const entry of SKILL_CATALOG) {
    assert.ok(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(entry.name), `name 必须是 kebab-case：${entry.name}`)
    assert.equal(seen.has(entry.name), false, `name 重复：${entry.name}`)
    seen.add(entry.name)
    assert.ok(entry.title.length > 0 && entry.title.length <= 20, `标题过长/为空：${entry.name}`)
    assert.ok(entry.summary.length > 0 && entry.summary.length <= 60, `说明需 1-60 字：${entry.name}（${entry.summary.length}）`)
    assert.ok(SKILL_CATEGORY_IDS.includes(entry.category), `未声明的分类：${entry.category}`)
    assert.ok(SKILL_ICON_IDS.includes(entry.icon), `未声明的图标：${entry.icon}`)
    assert.ok(Number.isInteger(entry.hue) && entry.hue >= 0 && entry.hue <= 360, `hue 越界：${entry.hue}`)
    assert.equal(typeof entry.featured, 'boolean')
  }
})

test('CV-070：demo GIF 必须真实存在于 assets/style-demos/（文件名拼错/漏拷直接红）', async () => {
  const { stat } = await import('node:fs/promises')
  const { join, dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const demoDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'style-demos')
  for (const entry of SKILL_CATALOG.filter(candidate => candidate.demo !== undefined)) {
    const target = join(demoDir, entry.demo)
    let ok = true
    try { ok = (await stat(target)).isFile() } catch { ok = false }
    assert.ok(ok, `demo GIF 缺失：${entry.name} → ${target}`)
  }
})

test('catalog：覆盖 skills/ 下全部已注册 skill（漏补表直接红）', () => {
  assert.ok(MINIMAX_SKILL_NAMES.length > 0, 'skills/ 目录为空 —— 打包产物不完整')
  const missing = MINIMAX_SKILL_NAMES.filter(name => getSkillEntry(name) === null)
  assert.deepEqual(missing, [], `以下 skill 缺少展示元数据：${missing.join(', ')}`)
})

test('CV-117：反向断言 —— catalog 条目必须在 skills/ 真实存在（幽灵条目直接红）', () => {
  const registered = new Set(MINIMAX_SKILL_NAMES)
  const ghosts = SKILL_CATALOG.filter(entry => !registered.has(entry.name)).map(entry => entry.name)
  assert.deepEqual(ghosts, [], `catalog 里有 skills/ 下已不存在的条目（删除/改名后残留）：${ghosts.join(', ')}`)
})

test('CV-118：生命周期 stage 合法（试跑期必须 hidden，已上线不得 hidden）', () => {
  for (const entry of SKILL_CATALOG) {
    if (entry.stage === undefined) continue
    assert.ok(entry.stage === 'ga' || entry.stage === 'preview', `非法 stage：${entry.name} → ${entry.stage}`)
    // 2026-09-09 语义修订：preview 与可见性正交（可上广场带「试跑」角标，也可 hidden），
    // 不再强制 preview 必须 hidden。
    if (entry.stage === 'ga') {
      assert.notEqual(entry.hidden, true, `已上线技能不应 hidden：${entry.name}`)
    }
  }
})

test('getSkillEntry：未知名返回 null（不抛错、不返回 undefined）', () => {
  assert.equal(getSkillEntry('does-not-exist'), null)
  assert.equal(getSkillEntry(''), null)
})

test('skillsByCategory / skillCountByCategory：分类与计数自洽（只统计广场可见）', () => {
  const counts = skillCountByCategory()
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
  assert.equal(total, VISIBLE_CATALOG.length)
  for (const id of SKILL_CATEGORY_IDS) {
    assert.equal(skillsByCategory(id).length, counts[id], `分类 ${id} 计数不一致`)
    assert.ok(typeof SKILL_CATEGORY_LABELS[id] === 'string' && SKILL_CATEGORY_LABELS[id].length > 0)
  }
})

test('recommendedSkills：在可见条目中 featured 优先、去重、limit 生效', () => {
  const featured = VISIBLE_CATALOG.filter(entry => entry.featured)
  assert.ok(featured.length > 0, '至少要有一个广场可见的 featured 条目')

  const picked = recommendedSkills(999)
  assert.equal(new Set(picked.map(e => e.name)).size, picked.length, '推荐列表不能重复')
  // 前缀必须是全部广场可见 featured（且顺序与 catalog 一致）；默认 limit=8，故此处取全量验证
  assert.deepEqual(picked.slice(0, featured.length).map(e => e.name), featured.map(e => e.name))
  assert.equal(recommendedSkills().length, Math.min(8, VISIBLE_CATALOG.length))

  assert.equal(recommendedSkills(3).length, Math.min(3, VISIBLE_CATALOG.length))
  assert.equal(recommendedSkills(0).length, 0)
  assert.ok(recommendedSkills(999).length <= VISIBLE_CATALOG.length)
})

test('2026-12-18：广场只展示带 GIF 的官方技能，且全部归入官方精选（隐藏不影响能力）', () => {
  // 广场可见集合 = 带 demo GIF 的官方技能集合；每条都必须 featured（官方精选分区）。
  const withDemo = SKILL_CATALOG.filter(entry => entry.demo !== undefined)
  assert.deepEqual(
    VISIBLE_CATALOG.map(entry => entry.name),
    withDemo.map(entry => entry.name),
    '广场可见集合必须等于带 GIF 的官方技能集合（无 GIF 的官方技能先隐藏展示）',
  )
  for (const entry of VISIBLE_CATALOG) {
    assert.ok(entry.demo !== undefined, `广场可见技能必须有 demo GIF：${entry.name}`)
    assert.equal(entry.featured, true, `广场可见技能必须归入官方精选（featured:true）：${entry.name}`)
  }
  // 隐藏只影响展示：无 GIF 技能仍在 SKILL_CATALOG / getSkillEntry 中，能力不删。
  for (const name of ['viral-remake', 'cinematic-moves', 'action-scene-director', 'effect-test-runner']) {
    const entry = getSkillEntry(name)
    assert.ok(entry !== null, `隐藏技能仍必须可查：${name}`)
    assert.equal(entry.hidden, true, `${name} 应标记 hidden:true`)
  }
})

test('2026-12-18：广场卡片与详情不再渲染「试跑」角标（stage 数据保留）', async () => {
  const { readFileSync } = await import('node:fs')
  const { join, dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  for (const rel of ['src/client/SkillCard.tsx', 'src/client/SkillMarket.tsx']) {
    const source = readFileSync(join(root, rel), 'utf8')
    assert.doesNotMatch(source, /csSkillPreviewBadge/, `${rel} 不应再渲染「试跑」角标`)
  }
})

/** 总纲分册（骨架里的细则指针指向它们）。layout-recipes.md 为 2026-10-26 布局配方新增；style-library.md 为 2026-10-27 风格库扩展层新增（CV-374）。 */
const CREATION_BOOKLETS = [
  'clarification.md', 'toolchain.md', 'prompt-writing.md', 'style-presets.md',
  'screenplay.md', 'shot-format.md', 'consistency.md', 'look.md',
  'layout-recipes.md', 'style-library.md',
  // C2/P8（2026-11-17）：总纲分册补入 intent-card / audio-first（骨架里已被引用，此前不在守卫清单）
  'intent-card.md', 'audio-first.md',
  // CV-500 / T-24（2026-12-01）：web-native（HTML 原生渲染）逐镜 HTML 创作分册
  'web-native-authoring.md',
  // 2026-12-15（剧本单薄治理）：叙事结构模板与内容密度（两路线共用）、知识来源规则
  'structure-patterns.md', 'knowledge-sources.md',
  // P0-3（2026-12-15）：工具契约卡（字段级 参数→返回→下一步），替代「翻源码确认契约」
  'tool-contracts.md',
  // P1-3（2026-12-15）：toolchain.md 按阶段拆为 4 篇分册（各 ≤16KB），公共底座留 toolchain.md
  'toolchain-storyboard.md', 'toolchain-shots.md', 'toolchain-voice.md', 'toolchain-assemble.md',
  // CV-524（2026-12-15）：11 步知识本章卡（步骤级导航；含 web-native 分支）
  'step-cards.md',
]

/** executor 侧分册清单（code-driven-explainer）。screen-plan.md 为 2026-11-14 版面层（R7-B2）新增：
 * 与 CREATION_BOOKLETS 同纪律 —— 分册增删必须显式改这份清单，删文件/改名没同步即判红。
 * 注意：CREATION_BOOKLETS 绑的是 canvas-studio-creation（总纲），executor 侧此前无清单，本条补齐。 */
const EXPLAINER_BOOKLETS = [
  'animation-and-assets.md', 'component-contract.generated.md', 'content-spec.md', 'errors.md',
  'explainer-patterns.md', 'facts.md', 'fonts.md', 'format-directors.md',
  'manifest-builder.md', 'manifest-contract.md', 'manifest-fields.generated.md', 'motion-brief.md',
  'motion-patterns.md', 'pitfalls.md', 'product-promo-cards.md', 'screen-plan.md',
  'shot-cards.md', 'shotcraft-catalog.md', 'source-duration.md', 'subtitle-timing.md',
  'template-usage.md', 'verification.md',
]

/** 分册指针判据：提到任一分册名、提到 references/ 或用 § 指向章节，都算「已下沉」。 */
const BOOKLET_POINTER = new RegExp(
  `${CREATION_BOOKLETS.map((name) => name.replace('.', '\\.')).join('|')}|references/|§`,
  'u',
)

/**
 * 分册指针覆盖率 = 含分册指针的内容行字节数 ÷ 全部内容行字节数。
 *
 * 取字节而非行数：骨架化的正确做法恰恰是把同一段内容压成更密的长行，
 * 按行或按「长行」统计都会惩罚文风而不是结构（实测：细则堆积的旧骨架在这些
 * 指标下反而更好）。只有「多少字节的细则被留在了骨架里」才区分好坏。
 */
function bookletPointerCoverage(md) {
  const body = md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '')
  let total = 0
  let pointed = 0
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '' || /^#{1,6}\s/u.test(trimmed) || trimmed.startsWith('>')) continue
    const size = Buffer.byteLength(line)
    total += size
    if (BOOKLET_POINTER.test(trimmed)) pointed += size
  }
  return { total, pointed, ratio: total === 0 ? 0 : pointed / total }
}

test('CV-321 改动3：总纲防回弹——体积上限冻结 + 分册指针覆盖率（瘦身后的路由级骨架）', async () => {
  const { readFile, stat } = await import('node:fs/promises')
  const { join, dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const skillDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'canvas-studio-creation')

  const main = await readFile(join(skillDir, 'SKILL.md'), 'utf8')
  const bytes = Buffer.byteLength(main)

  // 指标二（第一道防线）：分册指针覆盖率。有人把细则写回骨架时，分母涨、分子不涨，
  //   覆盖率立刻掉下去 —— 它比体积先红，逼人**下沉**而不是上调闸值。阈值不再放宽。
  const coverage = bookletPointerCoverage(main)
  assert.ok(
    coverage.total > 0,
    '总纲正文解析不出任何内容行 —— 骨架被清空或格式变了，先修这个',
  )
  const percent = (coverage.ratio * 100).toFixed(1)
  assert.ok(
    coverage.ratio >= 0.5,
    `总纲分册指针覆盖率 ${percent}%（${coverage.pointed}/${coverage.total} 字节）低于 50% 阈值 ——` +
      '说明细则正在回流骨架：请把没有分册指针的成段细则下沉到 references/<分册>.md，' +
      '骨架里只留路由级一句话 + 该分册指针（阈值不要为了迁就内容而放宽）',
  )

  // 指标一（第二道防线）：绝对值硬闸 64KB（2026-11-12 开发期临时放宽）。
  //   历史曾为 11KB 并注释「不再上调」；2026-10-26 放宽到 14KB；
  //   2026-11-05 用户拍板统一放宽到 15KB（与子 skill 入口级同口径）——
  //   不为了闸值牺牲总纲的表达效果。渐进披露仍由上面的覆盖率指标（≥50%）与
  //   下沉惯例保障：闸值是兜底，不是目标。当前实测 11,255 B，余量约 24%。
  //   2026-11-12 开发期统一放宽到 64KB（与其余三处 skill 体积闸同口径）；收口时归位。
  assert.ok(
    bytes <= 64 * 1024,
    `总纲 SKILL.md 超过 64KB 硬闸（当前 ${bytes} 字节）——` +
      '新内容请优先抽到 references/ 分册；确属路由级语义（审批门/安全协议/工作流骨架）可保留',
  )

  // 骨架铁律：路由级内容必须内联（体积缩水说明被误删）
  assert.ok(bytes >= 8 * 1024, '总纲骨架异常缩水（<8KB），两阶段与确认门/核心规则/工作流骨架可能被误删')
  for (const marker of ['两阶段与确认门', '风格 skill 优先原则', '标准工作流', '需求澄清']) {
    assert.ok(main.includes(marker), '总纲缺少路由级小节/指令：' + marker)
  }

  for (const name of CREATION_BOOKLETS) {
    const p = join(skillDir, 'references', name)
    const s = await stat(p).catch(() => null)
    assert.ok(s && s.size > 200, '分册缺失或过小：references/' + name)
  }
})

test('CV-121：风格预设表与 skill 集合对齐（加 skill 忘配预设行直接红）', async () => {
  const { readFile } = await import('node:fs/promises')
  const { join, dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const presets = await readFile(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'canvas-studio-creation', 'references', 'style-presets.md'),
    'utf8',
  )
  const styleIds = ['minimalist-product-ad-generator', '3d-animation-short-generator', 'papercraft-stop-motion-explainer',
    'brand-promo-video-generator', 'music-video-subtitle-generator', 'co-op-game-intro-generator',
    'paper-collage-explainer-generator', 'handdrawn-live-video-generator', 'oriental-mythic-visual-director',
    'direct-street-interview-video', 'stage-startle-to-truce-encounter']
  for (const id of styleIds) {
    assert.ok(presets.includes(id), '风格预设表缺少 skill 行：' + id + '（新增风格必须同步 style-presets.md）')
  }
})

test('R7-B2：executor 侧分册清单（code-driven-explainer）逐个在位，增删必须显式改 EXPLAINER_BOOKLETS', async () => {
  const { readFile, stat } = await import('node:fs/promises')
  const { join, dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const skillDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'code-driven-explainer')
  for (const name of EXPLAINER_BOOKLETS) {
    const p = join(skillDir, 'references', name)
    const s = await stat(p).catch(() => null)
    assert.ok(s && s.size > 200, '分册缺失或过小：code-driven-explainer/references/' + name)
  }
  // 屏表分册的三条硬内容：autoStages 口径、6.5s 标定指针、与分镜的三处差异
  const screenPlan = await readFile(join(skillDir, 'references', 'screen-plan.md'), 'utf8')
  for (const marker of ['autoStages', 'TARGET_STAGE_SEC', 'carry', '机器可校验']) {
    assert.ok(screenPlan.includes(marker), 'screen-plan.md 缺关键口径：' + marker)
  }
  // 真渲静帧必须在位（样例的锚点价值全靠它们）
  for (const frame of ['screen-plan-example-s1.png', 'screen-plan-example-s3.png', 'screen-plan-example-s6.png']) {
    const f = await stat(join(skillDir, 'assets', frame)).catch(() => null)
    assert.ok(f && f.size > 50 * 1024, '样例静帧缺失或过小：assets/' + frame)
  }
  // SKILL.md 必须有 R3.5 指针（版面档进了 R 阶梯）
  const skill = await readFile(join(skillDir, 'SKILL.md'), 'utf8')
  assert.ok(skill.includes('R3.5'), 'SKILL.md 缺 R3.5 版面档')
  assert.ok(Buffer.byteLength(skill) <= 64 * 1024, `SKILL.md 超过 64KB 体积闸（${Buffer.byteLength(skill)}B）`)
})
