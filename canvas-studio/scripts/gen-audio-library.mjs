/**
 * 项目音频清单页生成器（CV-506）。
 *
 * ## 做什么
 *
 * 扫全仓音频（wav / mp3 / m4a / aac / flac / ogg / opus / aiff / wma），用 ffprobe 取
 * 时长 / 采样率 / 声道 / 码率，生成一张**离线试听页**：按来源分组、可搜索、可筛选、
 * 可连播。
 *
 * ## 为什么和 `voice-refs/edge-tts/` 分开
 *
 * Edge TTS 那 303 条是**微软合成音**，受 Microsoft / Azure 条款约束（不能入库、不能
 * 再分发），页面是 `scripts/fetch-edge-tts-voices.mjs` 生成的独立产物。本页收录的是
 * **项目其余全部音频**（真人录音模板 / 音效 / 探测样本 / 测试夹具 / 构建产物），
 * 两套授权不同，不要混用，也不要把本页当成 Edge TTS 的替代品。
 *
 * ## 用法
 *
 *   node scripts/gen-audio-library.mjs            # 重写生成物
 *   node scripts/gen-audio-library.mjs --check    # 只比对，不一致退出 1
 *
 * 生成物：`docs/audio-library/index.html`
 *
 * ⚠️ 需要 ffprobe（`brew install ffmpeg`）；PATH 里没有时回退到 /opt/homebrew/bin/ffprobe。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, '..')
const repoRoot = resolve(packageRoot, '..')
const outDir = join(packageRoot, 'docs', 'audio-library')
const outFile = join(outDir, 'index.html')

const checkOnly = process.argv.includes('--check')

const AUDIO_EXT = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.aiff', '.aif', '.wma'])
const SKIP_DIRS = new Set(['node_modules', '.git', '.yarn', '.cache', 'dist', '.next', '.venv', '__pycache__'])

/**
 * 分组定义（顺序即页面顺序）。
 *
 * `root` 是相对仓库根的扫描根；`rel` 是该组在页面里的相对路径基准（页面在
 * `canvas-studio/docs/audio-library/index.html`，故 `../` 起跳到 canvas-studio）。
 */
const GROUPS = [
  {
    id: 'voice-templates',
    title: '真人音色模板',
    badge: '89 条 · 38 语言',
    root: 'canvas-studio/docs/voice-templates',
    // 相对 audio-library/ 的路径前缀
    kind: 'voice',
    desc: 'Common Voice 22.0（CC0-1.0）+ AISHELL-3（Apache-2.0）真人录音，24 kHz 单声道 16-bit WAV，统一响度到 -18 LUFS。给 tts_voiceover / tts_narration 当 refaudio 音色锚，是商业成片的合规克隆来源。',
    note: '性别 / 年龄来自录音元数据里的真实年龄段，没有变声伪造；元数据见 voice-templates/manifest.csv。',
    noteHtml: '性别 / 年龄来自录音元数据里的真实年龄段，没有变声伪造；元数据见 voice-templates/manifest.csv。按语言 / 国家分组试听见 <a href="../voice-templates/index.html">voice-templates/index.html</a>。',
  },
  {
    id: 'audio-sfx',
    title: '音效库 · Mixkit',
    badge: '31 条',
    root: 'canvas-studio/assets/audio/sfx',
    kind: 'sfx',
    desc: 'Mixkit Sound Effects Free License（免署名、可商用）入库的音效，原始 URL 与许可逐条记录在同目录 ATTRIBUTION.md，带 SHA-256 附录钉死身份。',
    note: '每个音频都能回溯到原始 URL 与许可；无法溯源的一律不收。',
  },
  {
    id: 'sfx',
    title: '音效库 · 构建期合成',
    badge: '5 条',
    root: 'canvas-studio/assets/sfx',
    kind: 'sfx',
    desc: 'scripts/build-sfx.mjs 在构建期确定性合成的 48 kHz 立体声 WAV（零依赖手写 WAV 头）。素材入库后可随插件升级、可被 LLM 通过 type/label 选型。',
    note: '配方与 DSP 改动必须同步 SFX_ASSET_VERSION，否则 --check 判不出差异。',
  },
  {
    id: 'api-probe',
    title: 'API 探测样本',
    badge: '26 条',
    root: 'canvas-studio/docs/api-probe',
    kind: 'probe',
    desc: 'TTS / 音频节点能力探测时留下的实听样本：克隆基线与带 ref 对照、音色变体、后处理变速变调、多语种与方言对照。',
    note: '取证样本，用于复现探测结论；每批的结论见同目录 report.md / manual.md。',
  },
  {
    id: 'demos',
    title: '演示页配乐配音',
    badge: '6 条',
    root: 'canvas-studio/docs/demos',
    kind: 'demo',
    desc: '演示 / 原型页里内嵌的配音（vo）与背景音乐（bgm），随页面一起翻。',
    note: '演示用途，不代表资产库入库素材。',
  },
  {
    id: 'fixtures',
    title: '测试夹具',
    badge: '3 条',
    root: 'canvas-studio/tests/fixtures/audio',
    kind: 'fixture',
    desc: '节拍对齐类测试用的 48 kHz 单声道 WAV（90 / 120 / 140 BPM），同目录另有 mp4 音视频夹具。',
    note: '测试夹具，未纳入 git 跟踪；仅本地跑测试时存在。',
  },
  {
    id: 'playsout',
    title: 'playsout 复刻构建产物',
    badge: '158 条',
    root: 'canvas-studio/build/assets/playsout',
    kind: 'build',
    desc: 'playsout 复刻（60s 产品宣传片）staging 出来的音效与旁白，文件名形如 audio-sfx-<类目>-<原名>.mp3。素材本体不入库，须自备源工程跑 stage-assets.mjs 才有。',
    note: '构建产物（canvas-studio/build/ 已 gitignore）；跑 yarn clean 后本组会整体消失，重新 stage 后可再生成本页。',
  },
  {
    id: 'ui-replica',
    title: 'UI 复刻页素材',
    badge: '1 条',
    root: 'docs/ui-replica-assets',
    kind: 'demo',
    desc: '根 docs/ 下 UI 复刻页用的旁白 mp3。',
    note: 'docs/ui-replica-assets/ 已 gitignore，仅本地存在。',
  },
]

/** 定位 ffprobe：先看 PATH，再回退到 homebrew 常见路径。 */
function resolveFfprobe() {
  const candidates = ['ffprobe', '/opt/homebrew/bin/ffprobe', '/usr/local/bin/ffprobe']
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['-version'], { stdio: 'ignore' })
      return candidate
    } catch {
      /* 试下一个 */
    }
  }
  throw new Error('找不到 ffprobe，请先 `brew install ffmpeg`')
}

/** 递归列出目录下的音频文件（跳过 SKIP_DIRS）。 */
function listAudioFiles(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      out.push(...listAudioFiles(full))
    } else if (entry.isFile() && AUDIO_EXT.has(entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase())) {
      out.push(full)
    }
  }
  return out
}

/** ffprobe 取元数据。 */
function probe(ffprobe, file) {
  const raw = execFileSync(
    ffprobe,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', file],
    { encoding: 'utf8', maxBuffer: 1 << 24 },
  )
  const data = JSON.parse(raw)
  const stream = (data.streams ?? []).find((s) => s.codec_type === 'audio')
  const format = data.format ?? {}
  const tags = format.tags ?? {}
  return {
    codec: stream?.codec_name ?? null,
    sampleRate: stream?.sample_rate ? Number(stream.sample_rate) : null,
    channels: stream?.channels ?? null,
    bitRate: format.bit_rate ? Number(format.bit_rate) : null,
    duration: format.duration ? Number(format.duration) : null,
    bytes: format.size ? Number(format.size) : null,
    title: tags.title ?? null,
  }
}

/** 解析 voice-templates/manifest.csv（带引号字段）。 */
function readVoiceTemplatesManifest() {
  const csvPath = join(packageRoot, 'docs', 'voice-templates', 'manifest.csv')
  if (!existsSync(csvPath)) return new Map()
  const lines = readFileSync(csvPath, 'utf8').split('\n').filter(Boolean)
  const header = parseCsvLine(lines[0])
  const map = new Map()
  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line)
    const row = {}
    header.forEach((key, i) => { row[key] = cells[i] ?? '' })
    if (row.file) map.set(row.file, row)
  }
  return map
}

/** 解析 assets/sfx/manifest.json。 */
function readSfxManifest() {
  const jsonPath = join(packageRoot, 'assets', 'sfx', 'manifest.json')
  if (!existsSync(jsonPath)) return new Map()
  const data = JSON.parse(readFileSync(jsonPath, 'utf8'))
  const map = new Map()
  for (const voice of data.voices ?? []) {
    const name = voice.file ? voice.file.split('/').pop() : `${voice.id}.wav`
    map.set(name, voice)
  }
  return map
}

/** 单行 CSV 解析（处理双引号包裹与转义）。 */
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

/** 把绝对路径转成页面可用的相对路径（相对 outDir，页面与音频同在仓库内）。 */
function toPageSrc(absPath) {
  return relative(outDir, absPath).split('\\').join('/')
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
  if (!Number.isFinite(seconds)) return '—'
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds - m * 60)
  return `${m}m${String(s).padStart(2, '0')}s`
}

/** 字节 → 人读体积。 */
function fmtBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—'
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

/** 采样率 / 声道 → 人读描述。 */
function fmtFormat(meta) {
  const parts = []
  if (meta.sampleRate) parts.push(`${(meta.sampleRate / 1000).toFixed(meta.sampleRate % 1000 === 0 ? 0 : 1)}kHz`)
  if (meta.channels) parts.push(meta.channels === 1 ? '单声道' : `${meta.channels} 声道`)
  if (meta.codec) parts.push(meta.codec)
  return parts.join(' · ')
}

function mimeFor(file) {
  const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase()
  if (ext === 'wav') return 'audio/wav'
  if (ext === 'mp3') return 'audio/mpeg'
  if (ext === 'm4a') return 'audio/mp4'
  if (ext === 'aac') return 'audio/aac'
  if (ext === 'flac') return 'audio/flac'
  if (ext === 'ogg') return 'audio/ogg'
  if (ext === 'opus') return 'audio/opus'
  return 'application/octet-stream'
}

/** 人类可读标题：从文件名派生，去扩展名与冗余前缀。 */
function titleFromName(name) {
  return name.replace(/\.[^.]+$/, '')
}

/** 收集全部音频 + 元数据 + 附加信息。 */
function collect(ffprobe) {
  const vtManifest = readVoiceTemplatesManifest()
  const sfxManifest = readSfxManifest()
  const groups = []

  for (const group of GROUPS) {
    const absRoot = join(repoRoot, group.root)
    const files = listAudioFiles(absRoot).sort()
    const items = files.map((absPath) => {
      const name = absPath.slice(absPath.lastIndexOf('/') + 1)
      const meta = probe(ffprobe, absPath)
      const item = {
        name,
        title: titleFromName(name),
        src: toPageSrc(absPath),
        meta,
        bytesOnDisk: statSync(absPath).size,
        tags: [],
        subtitle: '',
        search: '',
      }

      if (group.id === 'voice-templates') {
        const rel = relative(join(repoRoot, group.root), absPath).split('\\').join('/')
        const row = vtManifest.get(rel)
        if (row) {
          item.tags.push({ text: row.genderCn || row.gender, cls: row.gender === 'female' ? 'f' : 'm' })
          item.tags.push({ text: row.ageCn || row.age })
          item.tags.push({ text: row.license || '' })
          item.subtitle = row.note ? `「${row.note}」` : ''
          item.search = `${row.lang} ${row.gender} ${row.age} ${row.license} ${row.source} ${row.note ?? ''}`
          item.meta.label = `${row.lang} · ${row.genderCn} · ${row.ageCn}`
        } else {
          item.search = rel
        }
      } else if (group.id === 'sfx') {
        const entry = sfxManifest.get(name)
        if (entry) {
          item.subtitle = entry.label ?? ''
          item.search = `${entry.id} ${entry.label ?? ''} ${entry.recipe ?? ''}`
          item.tags.push({ text: entry.recipe ?? '' })
        } else {
          item.search = name
        }
      } else if (group.id === 'playsout') {
        const base = item.title.replace(/^audio-sfx-/, '')
        const dash = base.indexOf('-')
        const category = dash > 0 ? base.slice(0, dash) : ''
        const rest = dash > 0 ? base.slice(dash + 1) : base
        item.title = rest
        item.tags.push({ text: category })
        item.search = `${category} ${rest} playsout`
      } else {
        item.search = name
      }

      return item
    })
    groups.push({ ...group, items })
  }
  return groups
}

/** 生成 HTML。 */
function render(groups, generatedAt) {
  const total = groups.reduce((sum, group) => sum + group.items.length, 0)
  const totalSeconds = groups.reduce(
    (sum, group) => sum + group.items.reduce((s, item) => s + (item.meta.duration ?? 0), 0),
    0,
  )
  const kinds = [...new Set(groups.map((group) => group.kind))]

  const sections = groups.map((group) => {
    const noteHtml = group.noteHtml ?? esc(group.note)
    const cards = group.items.map((item) => {
      const tags = item.tags
        .filter((tag) => tag.text)
        .map((tag) => `        <span class="tag${tag.cls ? ` ${tag.cls}` : ''}">${esc(tag.text)}</span>`)
        .join('\n')
      const sub = [
        fmtDuration(item.meta.duration),
        fmtFormat(item.meta),
        fmtBytes(item.bytesOnDisk),
      ].join(' · ')
      const search = [group.title, group.id, item.title, item.name, item.subtitle, item.search, item.src]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return `    <article class="card" data-kind="${esc(group.kind)}" data-group="${esc(group.id)}" data-search="${esc(search)}">
      <div class="head">
        <span class="voice">${esc(item.title)}</span>
        <span class="tags">
${tags}
        </span>
      </div>
      <code title="点击复制相对路径">${esc(item.src)}</code>
      <audio controls preload="metadata"><source src="${esc(item.src)}" type="${mimeFor(item.name)}"></audio>
      ${item.subtitle ? `<p class="text">${esc(item.subtitle)}</p>` : ''}
      <p class="sub">${esc(sub)}</p>
    </article>`
    })

    return `  <section class="group" data-group="${esc(group.id)}">
    <h2>${esc(group.title)} <span class="badge">${esc(group.badge)}</span></h2>
    <p class="desc">${esc(group.desc)}</p>
    <p class="note">${group.noteHtml}</p>
    <div class="grid">
${cards.join('\n')}
    </div>
  </section>`
  })

  const kindOptions = kinds
    .map((kind) => `      <option value="${esc(kind)}">${esc(KIND_CN[kind] ?? kind)}</option>`)
    .join('\n')
  const groupOptions = groups
    .map((group) => `      <option value="${esc(group.id)}">${esc(group.title)}（${group.items.length}）</option>`)
    .join('\n')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>项目音频清单</title>
<style>
:root { color-scheme: light dark; --line: #d8d8d8; --muted: #666; --accent: #2f6feb; }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; }
h1 { margin: 0 0 6px; font-size: 22px; }
h2 { margin: 26px 0 10px; font-size: 16px; }
.meta, .warn { margin: 2px 0; color: var(--muted); font-size: 12px; }
.warn { color: #a05a00; }
.desc { margin: 0 0 4px; color: var(--muted); font-size: 12px; }
.note { margin: 0 0 10px; color: var(--muted); font-size: 11px; }
.filters { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 18px 0 6px; padding: 10px 0; background: Canvas; border-bottom: 1px solid var(--line); }
.filters input, .filters select, .filters button { font: inherit; padding: 6px 10px; border: 1px solid var(--line); border-radius: 8px; background: Canvas; color: CanvasText; }
.filters input { min-width: 260px; flex: 1 1 260px; }
.filters button { cursor: pointer; }
.filters button:disabled { opacity: .45; cursor: default; }
#count { color: var(--muted); font-size: 12px; margin-left: auto; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.card { border: 1px solid var(--line); border-radius: 12px; padding: 12px; }
.card[hidden], .group[hidden] { display: none; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.voice { font-weight: 650; font-size: 15px; word-break: break-word; }
.tags { display: flex; flex-wrap: wrap; gap: 4px; }
.tag { font-size: 11px; padding: 1px 7px; border: 1px solid var(--line); border-radius: 999px; color: var(--muted); }
.tag.f { color: #b3356b; border-color: #e7b7c9; }
.tag.m { color: #2f6feb; border-color: #b9cdf7; }
.badge { font-size: 11px; font-weight: 400; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px; vertical-align: middle; }
code { display: inline-block; margin: 6px 0 8px; padding: 1px 5px; border-radius: 5px; background: color-mix(in srgb, CanvasText 7%, transparent); font-size: 12px; cursor: copy; word-break: break-all; }
audio { width: 100%; height: 36px; }
.text { margin: 8px 0 0; font-size: 12px; color: var(--muted); }
.sub { margin: 6px 0 0; font-size: 11px; color: var(--muted); }
</style>
</head>
<body>
<header>
  <h1>项目音频清单</h1>
  <p class="meta">共 ${total} 条 · 总时长 ${fmtDuration(totalSeconds)} · 生成于 ${generatedAt}</p>
  <p class="warn">本页收录项目内除 Edge TTS 合成音色外的全部音频。Edge TTS 那 303 条受 Microsoft / Azure 条款约束，另见 <a href="../voice-refs/edge-tts/index.html">voice-refs/edge-tts/index.html</a>（该页未随本页改动）。真人录音与合成音授权不同，不要混用；真人音色按语言分组试听见 <a href="../voice-templates/index.html">voice-templates/index.html</a>。</p>
</header>
<div class="filters">
  <input id="q" type="search" placeholder="搜索文件名 / 路径 / 标签 / 语言">
  <select id="kind" aria-label="类型">
    <option value="">全部类型</option>
${kindOptions}
  </select>
  <select id="group" aria-label="来源">
    <option value="">全部来源</option>
${groupOptions}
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
  var kind = document.getElementById('kind')
  var group = document.getElementById('group')
  var count = document.getElementById('count')
  var playAll = document.getElementById('play-all')
  var stop = document.getElementById('stop')
  var cards = Array.prototype.slice.call(document.querySelectorAll('.card'))
  var sections = Array.prototype.slice.call(document.querySelectorAll('.group'))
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
        && (kind.value === '' || card.dataset.kind === kind.value)
        && (group.value === '' || card.dataset.group === group.value)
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
  kind.addEventListener('change', apply)
  group.addEventListener('change', apply)
  apply()
})()
</script>
</body>
</html>
`
}

const KIND_CN = {
  voice: '人声 / 音色',
  sfx: '音效',
  probe: '探测样本',
  demo: '演示配乐',
  fixture: '测试夹具',
  build: '构建产物',
}

function main() {
  const ffprobe = resolveFfprobe()
  const groups = collect(ffprobe)
  const generatedAt = new Date().toISOString()
  const html = render(groups, generatedAt)

  if (checkOnly) {
    if (!existsSync(outFile)) {
      console.error(`✗ 缺生成物：${relative(repoRoot, outFile)}`)
      process.exit(1)
    }
    const current = readFileSync(outFile, 'utf8')
    const strip = (text) => text.replace(/生成于 [^<]*/, '生成于 <TS>')
    if (strip(current) !== strip(html)) {
      console.error(`✗ 生成物与当前仓库状态不一致：${relative(repoRoot, outFile)}（跑 node scripts/gen-audio-library.mjs 重生成）`)
      process.exit(1)
    }
    console.log(`✓ 一致：${relative(repoRoot, outFile)}`)
    return
  }

  const total = groups.reduce((sum, group) => sum + group.items.length, 0)
  mkdirSync(outDir, { recursive: true })
  writeFileSync(outFile, html, 'utf8')
  console.log(`✓ ${relative(repoRoot, outFile)} · ${total} 条 · ${groups.length} 组`)
  for (const group of groups) {
    console.log(`  · ${group.title.padEnd(22, ' ')} ${String(group.items.length).padStart(4)} 条`)
  }
}

main()
