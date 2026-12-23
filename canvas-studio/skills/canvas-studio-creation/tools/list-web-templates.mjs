#!/usr/bin/env node
/**
 * 模板选型 CLI（只读）：按「画面关键词 / 位置 / 强度」筛候选，并打印整片配额提醒。
 *
 * ## 为什么要有这个
 *
 * 选型表是人读的，但**整片配额是算出来的**：真机 2026-12-21 的 4 镜 30s 片，每镜都从选型表里
 * 「挑了一个最像的」，结果 4 镜 4 模板、每镜都是片头式结构、巨字横穿母题重复 3 镜——
 * 单看选型表永远看不出这个错误，因为表只回答「哪一镜最像」，不回答「整片能这么用吗」。
 *
 * 所以选型这一步要有机器入口：先把**位置**和**强度**这两个整片维度作为过滤条件
 * （而不是选完再想），选完再把配额提醒顶在眼前。CLI 只读 `catalog.json`，不改任何文件。
 *
 * ## 用法
 *
 *   node skills/canvas-studio-creation/tools/list-web-templates.mjs --position hook --strength 强
 *   node skills/canvas-studio-creation/tools/list-web-templates.mjs --keyword 图表 时间线
 *   node skills/canvas-studio-creation/tools/list-web-templates.mjs --all
 *   node skills/canvas-studio-creation/tools/list-web-templates.mjs --position mid --json
 *   node skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d [--keyword 宇宙]
 *   node skills/canvas-studio-creation/tools/list-web-templates.mjs --kind all
 *
 * 筛选是「与」的关系：位置与强度命中其一即入选（同一维度多值取并集），关键词按画面描述 /
 * 适合场景 / 槽位家族匹配。
 *
 * `--kind`：`css`（缺省，CSS 声明式模板，`code-video-templates/catalog.json`）、`3d`
 * （固定场景镜 fixed scene，`code-video-3d-templates/catalog.json`）、`all`（两类都列）。
 * 固定场景镜不套用 CSS 模板的 `data-bind` 槽位与“模板配额按槽位”字段，输出明确标注
 * “固定场景镜（fixed scene）/ 无 data-bind / WN-07 预期 warning”，调用走 `web_write_shot_html({ shotId, template })`。
 * 它们是整镜写死剧情的固定场景（只做 data-shot-seconds 等比映射），不是可任意换题的通用模板：
 * 输出带 `topicMatch` / `notFor` / `sceneBeats`，题材不匹配不要硬套——改自写或不用。
 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const TEMPLATE_DIR = resolve(HERE, '..', 'references', 'code-video-templates')
const THREE_TEMPLATE_DIR = resolve(HERE, '..', 'references', 'code-video-3d-templates')

/** 整片配额提醒（与 `code-video-planning.md` §0.2、`code-video-check.mjs` 的 QUOTA 同源）。 */
export const QUOTA_REMINDERS = [
  '整片 ≤2 种模板（上限 3 种，且主模板占 ≥50% 镜）',
  '相邻两镜不得同模板；同一模板全片最多 2 镜',
  '强母题（巨字横穿 / 满屏斜纹 / 圆环 / 三态字 / 逐字描边）每片各 ≤2 次，且不得相邻连用',
  '按「适合位置」列选：口号/CTA 类模板不做中段数据镜；静态底版（c01/c03/c05）不做完整镜',
  '画面要图 / 表 / 时间线 / 剖面 / 实拍时不要硬套文字模板——照 `code-video-general.md` 自写',
  '选完把整片母题表写进 `write_note`（色板 / 字体 / 贯穿母题 / 每镜模板·位置·强度·连续点）',
]

/** 读模板库元数据（catalog.json = 人工选型 SSOT）。 */
export async function loadCatalog(dir = TEMPLATE_DIR) {
  const path = join(dir, 'catalog.json')
  if (!existsSync(path)) throw new Error(`找不到模板选型元数据：${path}`)
  const catalog = JSON.parse(await readFile(path, 'utf8'))
  return { catalog, dir }
}

/** 固定场景镜（fixed scene，3D / 程序化）的整片使用纪律（与 CSS 模板配额分开提醒）。 */
export const THREE_QUOTA_REMINDERS = [
  '固定场景镜（fixed scene）是整镜写死剧情的固定场景，不是可换题模板：先用 topicMatch / notFor / sceneBeats 核对题材，题材不匹配不要硬套——改自写或不用',
  '调用只传 template：web_write_shot_html({ shotId, template: "ev-..." })；不要内联整份固定场景镜 HTML，也不要传 @file:（工具直接拒收）',
  '固定场景镜按 1 种镜型计入整片视觉种类；相邻两镜不连用强视觉固定场景镜，与 CSS 镜混排保持色板/字体/节奏连续',
  '无 data-bind：文案画在脚本里改不了字；改镜长传 shotSeconds（按实测锁定值权威），要改文案就换 CSS 模板或自写',
  '首轮固定 1920×1080 16:9；不接 code-video-check（机器配额检查待目录 8–12 个后评估）',
]

/** 读脚本镜模板元数据（`code-video-3d-templates/catalog.json` = 人工选型 SSOT）。 */
export async function loadThreeCatalog(dir = THREE_TEMPLATE_DIR) {
  const path = join(dir, 'catalog.json')
  if (!existsSync(path)) throw new Error(`找不到脚本镜模板选型元数据：${path}`)
  const catalog = JSON.parse(await readFile(path, 'utf8'))
  return { catalog, dir }
}

/** 固定场景镜的调用提示（唯一入口：web_write_shot_html 的 template 参数）。 */
export function threeCallHint(name) {
  return `web_write_shot_html({ shotId, template: "${name}" })`
}

/** 固定场景镜候选的文本格式（中文名/题材匹配/场景分段/时长/风险/调用方式；明确标注无 data-bind）。 */
export function formatThreeCandidates(catalog, entries) {
  const lines = []
  if (entries.length === 0) {
    lines.push('没有同时满足全部条件的固定场景镜（fixed scene）：')
    lines.push('  · 题材不匹配不要硬套——按 `code-video-authoring` 自写 web-native，或不用（不要硬套固定场景镜）。')
    lines.push('  · 也可以放宽条件再试（例如去掉 --strength，或换一个关键词）。')
    return lines.join('\n')
  }
  lines.push(`候选固定场景镜（fixed scene，${entries.length} 个）：`)
  for (const entry of entries) {
    const labels = catalog.labels ?? {}
    const risk = entry.risk ?? {}
    lines.push(`  ${entry.name}   ${entry.titleZh ?? '-'}${entry.titleEn ? `（${entry.titleEn}）` : ''}`)
    lines.push(`    文件：${entry.file}   时长：${entry.duration}s   画幅：1920×1080 (${entry.canvas?.width ?? 1920}×${entry.canvas?.height ?? 1080})   类型：固定场景镜（fixed scene；程序化 Canvas/WebGL，非通用模板）`)
    lines.push(`    调用：${threeCallHint(entry.name)}（只传 template；不要内联整份 HTML 或 @file:）`)
    lines.push(`    题材匹配（topicMatch）：${(entry.topicMatch ?? []).join(' / ') || '（未登记）'}`)
    lines.push(`    不适用（notFor）：${(entry.notFor ?? []).join(' / ') || '（未登记）'}`)
    lines.push(`    场景分段（sceneBeats）：${(entry.sceneBeats ?? []).join('；') || '（未登记）'}`)
    lines.push('    提醒：题材不匹配不要硬套，改自写或不用')
    lines.push(`    适合位置：${positionText(catalog, entry)}   动效强度：${entry.strength}   家族：${entry.family}（${labels.family?.[entry.family] ?? '-'}）`)
    lines.push(`    风险：WebGL：${risk.webgl === true ? '是' : '否'}   画面英文标签：${risk.bakedText ?? '-'}   产物体积：${risk.size ?? '-'}`)
    lines.push('    槽位：无 data-bind（固定场景镜文案写死在脚本里；预检 WN-07 warning 是预期）')
    lines.push(`    画面：${entry.scene}`)
    lines.push(`    场景：${entry.useCase}`)
    if (entry.notes !== undefined && entry.notes !== '') lines.push(`    备注：${entry.notes}`)
  }
  return lines.join('\n')
}

export function formatThreeReminders() {
  return ['固定场景镜使用提醒（选完先过这一遍；题材不匹配不要硬套，改自写或不用）:', ...THREE_QUOTA_REMINDERS.map((line) => `  · ${line}`)].join('\n')
}

function threeCandidateJson(entry) {
  return {
    kind: '3d',
    name: entry.name,
    file: entry.file,
    slug: entry.slug,
    titleZh: entry.titleZh,
    titleEn: entry.titleEn,
    duration: entry.duration,
    fps: entry.fps,
    canvas: entry.canvas,
    family: entry.family,
    position: entry.position,
    strength: entry.strength,
    fullShot: entry.fullShot,
    fixedScene: entry.fixedScene === true,
    topicMatch: entry.topicMatch ?? [],
    notFor: entry.notFor ?? [],
    sceneBeats: entry.sceneBeats ?? [],
    scene: entry.scene,
    useCase: entry.useCase,
    keywords: entry.keywords,
    motifs: entry.motifs,
    notes: entry.notes,
    limits: entry.limits,
    risk: entry.risk,
    thumb: entry.thumb,
    hasDataBind: false,
    preflightNote: '无 data-bind，WN-07 warning 是预期',
    call: threeCallHint(entry.name),
  }
}

/**
 * 按条件筛候选。
 *
 * @param {object} catalog catalog.json 内容
 * @param {{keywords?: string[], position?: string[], strength?: string[], family?: string[]}} filter
 */
export function filterTemplates(catalog, filter = {}) {
  const keywords = (filter.keywords ?? []).map((k) => k.trim().toLowerCase()).filter((k) => k !== '')
  const positions = filter.position ?? []
  const strengths = filter.strength ?? []
  const families = filter.family ?? []
  const labels = catalog.labels ?? { position: {}, strength: {}, family: {} }
  return (catalog.templates ?? []).filter((entry) => {
    if (positions.length > 0 && !entry.position.some((p) => positions.includes(p))) return false
    if (strengths.length > 0 && !strengths.includes(entry.strength)) return false
    if (families.length > 0 && !families.includes(entry.family)) return false
    if (keywords.length === 0) return true
    const haystack = [
      entry.scene ?? '',
      entry.useCase ?? '',
      entry.family,
      labels.family?.[entry.family] ?? '',
      ...(entry.keywords ?? []),
      ...(entry.motifs ?? []),
      ...(entry.topicMatch ?? []),
      ...(entry.sceneBeats ?? []),
      ...entry.position.map((p) => labels.position?.[p] ?? p),
    ].join(' ').toLowerCase()
    return keywords.every((keyword) => haystack.includes(keyword))
  })
}

/** 位置标签（hook → 钩子）。 */
export function positionText(catalog, entry) {
  const labels = catalog.labels?.position ?? {}
  return entry.position.map((p) => labels[p] ?? p).join(' / ')
}

export function formatCandidates(catalog, entries) {
  const lines = []
  if (entries.length === 0) {
    lines.push('没有同时满足全部条件的模板：')
    lines.push('  · 选型表里没有画面匹配的模板时，**不要硬套文字模板**——照 `code-video-general.md` 自写。')
    lines.push('  · 也可以放宽条件再试（例如去掉 --strength，或换一个关键词）。')
    return lines.join('\n')
  }
  lines.push(`候选模板（${entries.length} 个）：`)
  for (const entry of entries) {
    const labels = catalog.labels ?? {}
    lines.push(`  ${entry.name}`)
    lines.push(`    文件：${entry.file}   时长：${entry.duration}s   画幅：1920×1080`)
    lines.push(`    适合位置：${positionText(catalog, entry)}   动效强度：${entry.strength}   家族：${entry.family}（${labels.family?.[entry.family] ?? '-'}）`)
    lines.push(`    槽位：${[...entry.slots].sort().join('、')}   母题：${(entry.motifs ?? []).join('、') || '无'}`)
    lines.push(`    画面：${entry.scene}`)
    lines.push(`    场景：${entry.useCase}`)
  }
  return lines.join('\n')
}

/**
 * 各条件分别命中什么（当「全部条件同时命中」为空时给出）。
 * 目的是让 agent 知道该放宽哪一条，而不是只得到一句「没匹配」。
 */
export function partialMatches(catalog, filter) {
  const dimensions = [
    ['位置', filter.position ?? []],
    ['强度', filter.strength ?? []],
    ['家族', filter.family ?? []],
  ].filter(([, values]) => values.length > 0)
  const parts = []
  for (const [label, values] of dimensions) {
    const key = label === '位置' ? 'position' : label === '强度' ? 'strength' : 'family'
    const hits = filterTemplates(catalog, { [key]: values })
    if (hits.length > 0) parts.push(`按${label}（${values.join('/')}）命中：${hits.map((entry) => entry.name).join('、')}`)
  }
  const keywords = filter.keywords ?? []
  const keywordHits = filterTemplates(catalog, { keywords })
  if (keywords.length > 0 && keywordHits.length > 0) {
    parts.push(`按关键词（${keywords.join('、')}）命中：${keywordHits.map((entry) => entry.name).join('、')}`)
  }
  return parts
}

export function formatReminders() {
  return ['整片配额提醒（选完先过这一遍）:', ...QUOTA_REMINDERS.map((line) => `  · ${line}`)].join('\n')
}

async function main() {
  const args = process.argv.slice(2)
  const usage = '用法：node skills/canvas-studio-creation/tools/list-web-templates.mjs [--kind css|3d|all] [--keyword <词> ...] [--position hook|mid|outro|generic] [--strength 强|中|弱] [--family <家族>] [--all] [--json]'
  const listOf = (name) => {
    const out = []
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === name && args[i + 1] !== undefined && !args[i + 1].startsWith('--')) {
        out.push(args[i + 1])
        i += 1
      }
    }
    return out
  }
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage)
    return
  }
  const kindIndex = args.indexOf('--kind')
  const kind = kindIndex >= 0 ? args[kindIndex + 1] : 'css'
  if (!['css', '3d', 'all'].includes(kind)) {
    console.error(`list-web-templates: --kind 只支持 css|3d|all（收到 ${String(kind)}）\n${usage}`)
    process.exitCode = 1
    return
  }
  const filter = {
    keywords: listOf('--keyword'),
    position: listOf('--position'),
    strength: listOf('--strength'),
    family: listOf('--family'),
  }
  const filterEmpty = filter.keywords.length === 0 && filter.position.length === 0 && filter.strength.length === 0 && filter.family.length === 0
  const all = args.includes('--all') || filterEmpty

  const resolveEntries = (catalog) => {
    const entries = all ? (catalog.templates ?? []) : filterTemplates(catalog, filter)
    return entries
  }
  const printPartial = (catalog, entries, label) => {
    if (all || entries.length > 0) return
    const partial = partialMatches(catalog, filter)
    if (partial.length > 0) {
      console.log('')
      console.log(`放宽参考（没有${label}同时满足全部条件）：`)
      for (const line of partial) console.log(`  · ${line}`)
    }
  }

  if (kind === '3d' || kind === 'all') {
    const { catalog: threeCatalog } = await loadThreeCatalog()
    const threeEntries = resolveEntries(threeCatalog)
    const cssCatalog = kind === 'all' ? (await loadCatalog()).catalog : undefined
    const cssEntries = cssCatalog === undefined ? undefined : resolveEntries(cssCatalog)

    if (args.includes('--json')) {
      if (kind === '3d') {
        console.log(JSON.stringify({
          kind: '3d',
          filter,
          labels: threeCatalog.labels,
          candidates: threeEntries.map(threeCandidateJson),
          quotaReminders: THREE_QUOTA_REMINDERS,
        }, null, 2))
        return
      }
      console.log(JSON.stringify({
        kind: 'all',
        filter,
        css: {
          labels: cssCatalog.labels,
          candidates: cssEntries.map((entry) => ({
            name: entry.name,
            file: entry.file,
            duration: entry.duration,
            position: entry.position,
            positionText: positionText(cssCatalog, entry),
            strength: entry.strength,
            family: entry.family,
            slots: entry.slots,
            motifs: entry.motifs,
            scene: entry.scene,
            useCase: entry.useCase,
          })),
          quotaReminders: QUOTA_REMINDERS,
        },
        three: {
          labels: threeCatalog.labels,
          candidates: threeEntries.map(threeCandidateJson),
          quotaReminders: THREE_QUOTA_REMINDERS,
        },
      }, null, 2))
      return
    }

    if (kind === 'all') {
      console.log(`模板库全量（CSS ${cssEntries.length} 个 + 固定场景镜 ${threeEntries.length} 个）:`)
      console.log('— CSS 模板 —')
      console.log(all ? `模板库全量（${cssEntries.length} 个）:` : `筛选条件：${JSON.stringify(filter)}`)
      console.log(formatCandidates(cssCatalog, cssEntries))
      printPartial(cssCatalog, cssEntries, 'CSS 模板')
      console.log('')
      console.log(formatReminders())
      console.log('')
      console.log('— 固定场景镜（fixed scene） —')
      console.log(all ? `固定场景镜（fixed scene）库全量（${threeEntries.length} 个）:` : `筛选条件（固定场景镜）：${JSON.stringify(filter)}`)
      console.log(formatThreeCandidates(threeCatalog, threeEntries))
      printPartial(threeCatalog, threeEntries, '固定场景镜')
      console.log('')
      console.log(formatThreeReminders())
      return
    }

    const header = all ? `固定场景镜（fixed scene）库全量（${threeEntries.length} 个）:` : `筛选条件（固定场景镜）：${JSON.stringify(filter)}`
    console.log(header)
    console.log(formatThreeCandidates(threeCatalog, threeEntries))
    printPartial(threeCatalog, threeEntries, '固定场景镜')
    console.log('')
    console.log(formatThreeReminders())
    return
  }

  const { catalog } = await loadCatalog()
  const entries = resolveEntries(catalog)
  if (args.includes('--json')) {
    console.log(JSON.stringify({
      filter,
      labels: catalog.labels,
      candidates: entries.map((entry) => ({
        name: entry.name,
        file: entry.file,
        duration: entry.duration,
        position: entry.position,
        positionText: positionText(catalog, entry),
        strength: entry.strength,
        family: entry.family,
        slots: entry.slots,
        motifs: entry.motifs,
        scene: entry.scene,
        useCase: entry.useCase,
      })),
      quotaReminders: QUOTA_REMINDERS,
    }, null, 2))
    return
  }

  const header = all ? `模板库全量（${entries.length} 个）:` : `筛选条件：${JSON.stringify(filter)}`
  console.log(header)
  console.log(formatCandidates(catalog, entries))
  printPartial(catalog, entries, '模板')
  console.log('')
  console.log(formatReminders())
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
