/**
 * 真人音色模板 · 按语言分组的试听页生成器（CV-506）。
 *
 * ## 做什么
 *
 * 把 `docs/voice-templates/` 的 89 条真人录音，按**语言 / 国家**分节渲染成一张离线试听页，
 * 布局与 [Edge TTS 音色参考页](../voice-refs/edge-tts/index.html) 对齐：
 * 侧栏语言筛选 + 每语言一节 + 卡片网格 + 连播。
 *
 * ## 为什么不塞进 `gen-audio-library.mjs`
 *
 * `audio-library/` 是**按来源目录**分的全量清单（一节 = 一个来源目录）；本页是**按语言**分的
 * 选型台。两套切分维度不同、用途不同（一个是「这项目里有哪些音频」，一个是「挑一条中文女声
 * 来克隆」），各自成页更清楚，也避免一个页面塞两套分组逻辑。
 *
 * ## 用法
 *
 *   node scripts/gen-voice-templates-page.mjs            # 重写生成物
 *   node scripts/gen-voice-templates-page.mjs --check    # 只比对，不一致退出 1
 *
 * 生成物：`docs/voice-templates/index.html`
 *
 * 数据源：`docs/voice-templates/manifest.csv`（语言 / 性别 / 年龄 / 许可 / 来源 / 原文）。
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, '..')
const templatesDir = join(packageRoot, 'docs', 'voice-templates')
const manifestPath = join(templatesDir, 'manifest.csv')
const outFile = join(templatesDir, 'index.html')

const checkOnly = process.argv.includes('--check')

/**
 * 语言码 → [中文语言名, 国家 / 地区]。
 *
 * 与 `manifest.csv` 的 lang 取值一一对应（`check` 模式会校验两边不漂移）。
 * `zh` / `zh-CN` / `zh-TW` 中文名相同，靠国家区分，故标题统一用「语言名（国家）」。
 */
const LANG_LABEL = {
  ar: ['阿拉伯语', '阿拉伯'],
  as: ['阿萨姆语', '印度'],
  az: ['阿塞拜疆语', '阿塞拜疆'],
  bn: ['孟加拉语', '孟加拉国'],
  ckb: ['库尔德语', '伊拉克'],
  de: ['德语', '德国'],
  en: ['英语', '美国'],
  es: ['西班牙语', '西班牙'],
  fa: ['波斯语', '伊朗'],
  fr: ['法语', '法国'],
  he: ['希伯来语', '以色列'],
  hi: ['印地语', '印度'],
  'hy-AM': ['亚美尼亚语', '亚美尼亚'],
  id: ['印度尼西亚语', '印度尼西亚'],
  it: ['意大利语', '意大利'],
  ja: ['日语', '日本'],
  ka: ['格鲁吉亚语', '格鲁吉亚'],
  kmr: ['库尔德语（北）', '土耳其'],
  ko: ['韩语', '韩国'],
  ml: ['马拉雅拉姆语', '印度'],
  mr: ['马拉地语', '印度'],
  nl: ['荷兰语', '荷兰'],
  or: ['奥里亚语', '印度'],
  'pa-IN': ['旁遮普语', '印度'],
  pl: ['波兰语', '波兰'],
  ps: ['普什图语', '阿富汗'],
  pt: ['葡萄牙语', '葡萄牙'],
  ru: ['俄语', '俄罗斯'],
  ta: ['泰米尔语', '印度'],
  te: ['泰卢固语', '印度'],
  th: ['泰语', '泰国'],
  tr: ['土耳其语', '土耳其'],
  ur: ['乌尔都语', '巴基斯坦'],
  vi: ['越南语', '越南'],
  yue: ['粤语', '中国香港'],
  zh: ['中文', '中国'],
  'zh-CN': ['中文', '中国大陆'],
  'zh-TW': ['中文', '中国台湾'],
}

/** 年龄排序（按人生阶段：儿童 → 少年 → 青年 → 中年 → 中老年 → 老年），用于组内稳定排序。 */
const AGE_ORDER = ['child', 'teen', 'young', 'mid', 'senior', 'elder']
/** 解析单行 CSV（处理双引号包裹与转义）。 */
function parseCsvLine(line) {
  const cells = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { current += '"'; i += 1 } else { inQuotes = false }
      } else {
        current += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      cells.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current)
  return cells
}

/** 读 manifest.csv 成对象数组。 */
function readManifest() {
  const lines = readFileSync(manifestPath, 'utf8').split('\n').filter(Boolean)
  const header = parseCsvLine(lines[0])
  return lines.slice(1).map((line) => {
    const cells = parseCsvLine(line)
    const row = {}
    header.forEach((key, i) => { row[key] = cells[i] ?? '' })
    return row
  })
}

/** 转义 HTML 文本。 */
function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 秒 → 人读时长。 */
function fmtDuration(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value)) return '—'
  return `${value.toFixed(1)}s`
}

/** 体积（KB）。 */
function fmtBytes(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value)) return '—'
  return `${Math.round(value / 1024)}KB`
}

/** 语言节标题：中文名（国家）。 */
function langTitle(code) {
  const [name, country] = LANG_LABEL[code] ?? [code, '']
  return country ? `${name}（${country}）` : name
}

/** 卡片标题：文件名去掉目录与语言前缀后的槽位标识，如 `zh/zh-f-child-01.wav` → `f-child-01`。 */
function slotTitle(code, file) {
  const base = file.replace(/\.[^.]+$/, '').split('/').pop()
  const prefix = `${code.toLowerCase()}-`
  return base.startsWith(prefix) ? base.slice(prefix.length) : base
}

/** 校验 manifest 的 lang 是否都能映射（映射表与数据漂移时早失败）。 */
function assertLabels(rows) {
  const missing = [...new Set(rows.map((row) => row.lang))].filter((code) => !LANG_LABEL[code])
  if (missing.length > 0) {
    throw new Error(`LANG_LABEL 缺这些语言码：${missing.join(', ')}（与 manifest.csv 漂移了）`)
  }
}

/** 生成 HTML。 */
function render(rows, generatedAt) {
  const byLang = new Map()
  for (const row of rows) {
    if (!byLang.has(row.lang)) byLang.set(row.lang, [])
    byLang.get(row.lang).push(row)
  }

  // 语言节排序：先按中文名，再按国家（zh / zh-CN / zh-TW 靠国家分开）
  const langCodes = [...byLang.keys()].sort((a, b) => {
    const [an, ac] = LANG_LABEL[a]
    const [bn, bc] = LANG_LABEL[b]
    return an === bn ? ac.localeCompare(bc, 'zh') : an.localeCompare(bn, 'zh')
  })

  const sections = langCodes.map((code) => {
    const items = byLang.get(code).slice().sort((a, b) => {
      const ageDiff = AGE_ORDER.indexOf(a.age) - AGE_ORDER.indexOf(b.age)
      if (ageDiff !== 0) return ageDiff
      return a.gender === b.gender ? a.file.localeCompare(b.file) : (a.gender === 'female' ? -1 : 1)
    })

    const cards = items.map((row) => {
      const genderCls = row.gender === 'female' ? 'f' : 'm'
      const absPath = join(templatesDir, row.file)
      const bytes = existsSync(absPath) ? statSync(absPath).size : 0
      const search = [
        code, langTitle(code), row.gender, row.genderCn, row.age, row.ageCn,
        row.license, row.source, row.sourceId, row.note, row.file,
      ].filter(Boolean).join(' ').toLowerCase()
      return `    <article class="card" data-gender="${esc(row.gender)}" data-age="${esc(row.age)}" data-locale="${esc(code)}" data-search="${esc(search)}">
      <div class="head">
        <span class="voice">${esc(slotTitle(code, row.file))}</span>
        <span class="tags"><span class="tag ${genderCls}">${esc(row.genderCn)}</span><span class="tag">${esc(row.ageCn)}</span></span>
      </div>
      <code title="点击复制文件路径">${esc(row.file)}</code>
      <audio controls preload="metadata"><source src="${esc(row.file)}" type="audio/wav"></audio>
      <p class="text">${esc(row.note)}</p>
      <p class="sub">${esc(fmtDuration(row.durationSec))} · ${esc(fmtBytes(bytes))} · ${esc(row.license)} · ${esc(row.source)}</p>
    </article>`
    })

    const licenses = [...new Set(items.map((row) => row.license))]
    const sources = [...new Set(items.map((row) => row.source))]
    return `  <section class="locale" data-locale="${esc(code)}">
    <h2>${esc(langTitle(code))} <span class="badge">${esc(code)}</span></h2>
    <p class="meta">${items.length} 条 · ${esc(licenses.join(' / '))} · ${esc(sources.join(' / '))}</p>
    <div class="grid">
${cards.join('\n')}
    </div>
  </section>`
  })

  const langOptions = langCodes
    .map((code) => `      <option value="${esc(code)}">${esc(langTitle(code))} · ${esc(code)}（${byLang.get(code).length}）</option>`)
    .join('\n')

  const totalSeconds = rows.reduce((sum, row) => sum + (Number(row.durationSec) || 0), 0)

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>真人音色模板 · 按语言</title>
<style>
:root { color-scheme: light dark; --line: #d8d8d8; --muted: #666; --accent: #2f6feb; }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; }
h1 { margin: 0 0 6px; font-size: 22px; }
h2 { margin: 26px 0 4px; font-size: 16px; }
.meta, .warn { margin: 2px 0; color: var(--muted); font-size: 12px; }
.warn { color: #a05a00; }
.badge { font-size: 11px; font-weight: 400; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px; vertical-align: middle; }
.filters { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 18px 0 6px; padding: 10px 0; background: Canvas; border-bottom: 1px solid var(--line); }
.filters input, .filters select, .filters button { font: inherit; padding: 6px 10px; border: 1px solid var(--line); border-radius: 8px; background: Canvas; color: CanvasText; }
.filters input { min-width: 240px; flex: 1 1 240px; }
.filters button { cursor: pointer; }
.filters button:disabled { opacity: .45; cursor: default; }
#count { color: var(--muted); font-size: 12px; margin-left: auto; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.card { border: 1px solid var(--line); border-radius: 12px; padding: 12px; }
.card[hidden], .locale[hidden] { display: none; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.voice { font-weight: 650; font-size: 15px; word-break: break-all; }
.tags { display: flex; flex-wrap: wrap; gap: 4px; }
.tag { font-size: 11px; padding: 1px 7px; border: 1px solid var(--line); border-radius: 999px; color: var(--muted); }
.tag.f { color: #b3356b; border-color: #e7b7c9; }
.tag.m { color: #2f6feb; border-color: #b9cdf7; }
code { display: inline-block; margin: 6px 0 8px; padding: 1px 5px; border-radius: 5px; background: color-mix(in srgb, CanvasText 7%, transparent); font-size: 12px; cursor: copy; word-break: break-all; }
audio { width: 100%; height: 36px; }
.text { margin: 8px 0 0; font-size: 12px; color: var(--muted); }
.sub { margin: 6px 0 0; font-size: 11px; color: var(--muted); }
</style>
</head>
<body>
<header>
  <h1>真人音色模板 · 按语言</h1>
  <p class="meta">共 ${rows.length} 条 · ${langCodes.length} 种语言 · 总时长 ${Math.round(totalSeconds)}s · 生成于 ${generatedAt}</p>
  <p class="warn">真人录音（Common Voice 22.0 CC0-1.0 / AISHELL-3 Apache-2.0），可商用克隆，是商业成片唯一合规的 refaudio 来源。性别 / 年龄取自录音元数据的真实年龄段，没有变声伪造。合成音参考见 <a href="../voice-refs/edge-tts/index.html">Edge TTS 音色参考</a>（微软合成音，受条款约束、不可再分发，两套不要混用）。项目全部音频见 <a href="../audio-library/index.html">项目音频清单</a>。</p>
</header>
<div class="filters">
  <input id="q" type="search" placeholder="搜索语言 / 国家 / 音色 / 原文">
  <select id="gender" aria-label="性别"><option value="">全部性别</option><option value="female">女</option><option value="male">男</option></select>
  <select id="age" aria-label="年龄"><option value="">全部年龄</option><option value="young">青年</option><option value="mid">中年</option><option value="senior">中老年</option><option value="elder">老年</option><option value="teen">少年</option><option value="child">儿童</option></select>
  <select id="locale" aria-label="语言"><option value="">全部语言</option>
${langOptions}
  </select>
  <button id="play-all" type="button">试听当前筛选</button>
  <button id="stop" type="button" disabled>停止</button>
  <span id="count"></span>
</div>
<main>
${sections.join('\n')}
</main>
<script>
(function () {
  var q = document.getElementById('q')
  var gender = document.getElementById('gender')
  var age = document.getElementById('age')
  var locale = document.getElementById('locale')
  var count = document.getElementById('count')
  var playAll = document.getElementById('play-all')
  var stop = document.getElementById('stop')
  var cards = Array.prototype.slice.call(document.querySelectorAll('.card'))
  var sections = Array.prototype.slice.call(document.querySelectorAll('.locale'))
  var queue = []
  var current = null

  function stopPlayback() {
    queue = []
    if (current !== null) { current.pause(); current = null }
    stop.disabled = true
  }

  function playNext() {
    var audio = queue.shift()
    if (audio === undefined) { current = null; stop.disabled = true; return }
    current = audio
    audio.currentTime = 0
    audio.play().catch(playNext)
  }

  function apply() {
    var term = q.value.trim().toLowerCase()
    var shown = 0
    cards.forEach(function (card) {
      var ok = (term === '' || card.dataset.search.indexOf(term) !== -1)
        && (gender.value === '' || card.dataset.gender === gender.value)
        && (age.value === '' || card.dataset.age === age.value)
        && (locale.value === '' || card.dataset.locale === locale.value)
      card.hidden = !ok
      if (ok) shown += 1
    })
    sections.forEach(function (section) {
      section.hidden = !Array.prototype.some.call(section.querySelectorAll('.card'), function (card) { return !card.hidden })
    })
    count.textContent = '显示 ' + shown + ' / ' + cards.length
    stopPlayback()
  }

  playAll.addEventListener('click', function () {
    stopPlayback()
    queue = cards.filter(function (card) { return !card.hidden })
      .map(function (card) { return card.querySelector('audio') })
      .filter(function (audio) { return audio !== null })
    stop.disabled = queue.length === 0
    playNext()
  })
  stop.addEventListener('click', stopPlayback)

  Array.prototype.forEach.call(document.querySelectorAll('audio'), function (audio) {
    audio.addEventListener('ended', function () {
      if (current === audio) playNext()
    })
  })
  Array.prototype.forEach.call(document.querySelectorAll('code'), function (code) {
    code.addEventListener('click', function () {
      var text = code.textContent || ''
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () {})
      }
      var previous = code.textContent
      code.textContent = '已复制'
      setTimeout(function () { code.textContent = previous }, 800)
    })
  })

  q.addEventListener('input', apply)
  gender.addEventListener('change', apply)
  age.addEventListener('change', apply)
  locale.addEventListener('change', apply)
  apply()
})()
</script>
</body>
</html>
`
}

function main() {
  if (!existsSync(manifestPath)) {
    console.error(`✗ 找不到清单：${manifestPath}`)
    process.exit(1)
  }
  const rows = readManifest()
  assertLabels(rows)
  const html = render(rows, new Date().toISOString())

  if (checkOnly) {
    if (!existsSync(outFile)) {
      console.error(`✗ 缺生成物：${outFile}`)
      process.exit(1)
    }
    const strip = (text) => text.replace(/生成于 [^<]*/, '生成于 <TS>')
    if (strip(readFileSync(outFile, 'utf8')) !== strip(html)) {
      console.error('✗ 生成物与当前 manifest.csv 不一致（跑 node scripts/gen-voice-templates-page.mjs 重生成）')
      process.exit(1)
    }
    console.log('✓ 一致：docs/voice-templates/index.html')
    return
  }

  mkdirSync(templatesDir, { recursive: true })
  writeFileSync(outFile, html, 'utf8')
  const langCount = new Set(rows.map((row) => row.lang)).size
  console.log(`✓ docs/voice-templates/index.html · ${rows.length} 条 · ${langCount} 种语言`)
}

main()
