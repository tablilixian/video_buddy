#!/usr/bin/env node
/**
 * 从本地 Docker 里的 Edge TTS 服务抓一批「音色参考」。
 *
 * 为什么存在：画布的音色设计（语音/性别/年龄/语气/语速/方言）需要一个**可试听、
 * 可对照**的参考库。真人数据集（`scripts/fetch-voice-templates.mjs`）质量和授权都
 * 好，但语言覆盖与干净程度有限；Edge TTS 的 315 个音色 / 142 个 locale 正好补上
 * 「多语言 + 稳定文案」这一块。
 *
 * 输出（默认 `<repo>/canvas-studio/docs/voice-refs/edge-tts/`）：
 * - `<locale>/<locale>-<f|m>-<age>-<Voice>.wav`：24 kHz 单声道，默认 loudnorm 到 -18 LUFS
 * - `manifest.csv` / `manifest.json`：voice id、性别、年龄依据、文案、时长
 * - `index.html`：离线试听页（搜索 / 筛选 / 连续播放 / 点 voice id 复制）
 *
 * 用法：
 *   node scripts/fetch-edge-tts-voices.mjs                 # 默认 20 种语言 × 每性别 2 条
 *   node scripts/fetch-edge-tts-voices.mjs --dry-run       # 只看会抓哪些，不合成
 *   node scripts/fetch-edge-tts-voices.mjs --list          # 列出目录里的音色
 *   node scripts/fetch-edge-tts-voices.mjs --langs=zh-CN,en-US
 *   node scripts/fetch-edge-tts-voices.mjs --all-voices --langs=zh
 *   node scripts/fetch-edge-tts-voices.mjs --format=mp3     # 不依赖 ffmpeg
 *
 * 依赖：Node >= 22（内置 fetch）、ffmpeg / ffprobe（`--format=wav` 时需要）。
 *
 * 常见问题：
 * - 401：API Key 不对。镜像默认 `your_api_key_here`，可用 `--api-key=` 或
 *   `EDGE_TTS_API_KEY` 覆盖。
 * - 403 / 500 且 body 里带 403：容器里的 `edge-tts` 版本过旧，微软握手被拒。
 *   在容器内升级后重启即可：
 *     docker exec edge-tts pip install -U edge-tts
 *     docker restart edge-tts
 * - 镜像没装 ffmpeg：`response_format=wav` 会被静默降级成 mp3。本脚本始终先要
 *   mp3、再在宿主机转 wav，不依赖容器内的 ffmpeg。
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import {
  AGES,
  DEFAULT_LOCALES,
  GENDERS,
  ageFor,
  fileNameFor,
  localeLabel,
  localeMatches,
  manifestCsv,
  normalizeGender,
  parseVoiceFileName,
  pickVoices,
  renderCatalogMarkdown,
  renderIndexHtml,
  sampleTextFor,
  shortName,
} from './lib/edge-tts-voices.mjs'

const run = promisify(execFile)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const DEFAULTS = {
  baseUrl: 'http://localhost:5050',
  apiKey: process.env.EDGE_TTS_API_KEY ?? 'your_api_key_here',
  out: join(ROOT, 'canvas-studio/docs/voice-refs/edge-tts'),
  cache: join(ROOT, 'canvas-studio/.cache/edge-tts-voices'),
  langs: null,
  allLocales: false,
  genders: ['female', 'male'],
  perGender: 2,
  speed: 1,
  format: 'wav',
  concurrency: 2,
  timeoutMs: 60_000,
  retries: 4,
  normalize: true,
  force: false,
  dryRun: false,
  list: false,
  includeMultilingual: false,
  allVoices: false,
  index: true,
  text: null,
  help: false,
}

main().catch((error) => {
  console.error(`\n[fatal] ${error?.message ?? error}`)
  process.exitCode = 1
})

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  console.log('Edge TTS 音色参考')
  console.log(`  服务：${options.baseUrl}`)
  console.log(`  输出：${options.out}`)

  const catalog = await fetchCatalog(options.baseUrl, options.apiKey)
  const locales = options.allLocales
    ? [...new Set(catalog.map((voice) => voice.language ?? voice.Locale))]
    : (options.langs ?? DEFAULT_LOCALES)

  if (options.langs !== null) warnMissingLocales(catalog, locales)

  if (options.list) {
    printCatalog(catalog, options, locales)
    return
  }

  const voices = pickVoices(catalog, {
    locales,
    genders: options.genders,
    perGender: options.perGender,
    includeMultilingual: options.includeMultilingual,
    allVoices: options.allVoices,
  })

  if (voices.length === 0) {
    throw new Error('没有匹配的音色。检查 --langs / --genders，或先用 --list 看目录。')
  }

  const matchedLocales = new Set(voices.map((voice) => voice.locale))
  const female = voices.filter((voice) => voice.gender === 'female').length
  const male = voices.length - female
  console.log(`  语言：${matchedLocales.size} 个${formatLocaleList([...matchedLocales])}`)
  console.log(`  音色：${voices.length} 条（女 ${female} / 男 ${male}）`)

  const tasks = buildTasks(voices, options)
  if (options.dryRun) {
    printDryRun(tasks, options)
    return
  }

  if (options.format === 'wav') await assertFfmpeg()
  await assertServiceSpeaks(options)
  await mkdir(options.out, { recursive: true })
  await mkdir(join(options.cache, 'tmp'), { recursive: true })

  const cache = await loadCache(options.cache)
  const entries = []
  const failures = []
  let cursor = 0
  let done = 0
  let skipped = 0
  let failed = 0
  const width = String(tasks.length).length

  const report = (status, task, detail) => {
    done += 1
    const counter = `[${String(done).padStart(width)}/${tasks.length}]`
    console.log(`${counter} ${status} ${task.relative}${detail === '' ? '' : `  ${detail}`}`)
  }

  const worker = async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= tasks.length) return
      const task = tasks[index]
      try {
        if (!options.force && existsSync(task.absolute)) {
          const entry = cache.get(task.absolute) ?? await rebuildEntry(task, options)
          entries.push(entry)
          cache.set(task.absolute, entry)
          await persistCache(options.cache, cache)
          skipped += 1
          report('skip', task, '已有，--force 可重抓')
          continue
        }

        await mkdir(dirname(task.absolute), { recursive: true })
        const audio = await synthesize(options, task)
        if (options.format === 'mp3') {
          await writeFile(task.absolute, audio)
        } else {
          const temp = join(options.cache, 'tmp', `edge-${process.pid}-${index}.mp3`)
          await writeFile(temp, audio)
          try {
            await transcodeToWav(temp, task.absolute, options.normalize)
          } finally {
            await rm(temp, { force: true })
          }
        }

        const info = await stat(task.absolute)
        const duration = await probeDuration(task.absolute)
        const entry = {
          ...baseEntry(task, options),
          durationSec: round2(duration),
          bytes: info.size,
        }
        entries.push(entry)
        cache.set(task.absolute, entry)
        await persistCache(options.cache, cache)
        report('ok', task, duration > 0 ? `${duration.toFixed(1)}s` : '')
      } catch (error) {
        failed += 1
        failures.push({
          voice: task.voice.name,
          locale: task.voice.locale,
          reason: String(error?.message ?? error),
        })
        report('FAIL', task, String(error?.message ?? error).split('\n')[0].slice(0, 180))
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(options.concurrency, tasks.length) },
    () => worker(),
  )
  await Promise.all(workers)

  entries.sort((left, right) => left.file.localeCompare(right.file))
  const generatedAt = new Date().toISOString()
  const manifestEntries = await collectEntries(options, cache, entries, catalog)
  await writeManifest(options, manifestEntries, failures, generatedAt)

  console.log(`\n完成：${entries.length - skipped} 新抓，${skipped} 跳过，${failed} 失败。`)
  console.log(`清单：${join(options.out, 'manifest.csv')}（共 ${manifestEntries.length} 条）`)
  console.log(`目录：${join(options.out, 'CATALOG.md')}`)
  if (options.index) {
    console.log(`试听：${pathToFileURL(join(options.out, 'index.html')).href}`)
  }
  if (failed > 0) {
    console.log('失败条目见 manifest.json 的 failures 字段；可加 --force 重试单批。')
    process.exitCode = 1
  }
}

/* ------------------------------------------------------------------ 入参 */

function parseArgs(argv) {
  const options = { ...DEFAULTS }
  const valueFlags = new Map([
    ['base-url', 'baseUrl'],
    ['api-key', 'apiKey'],
    ['out', 'out'],
    ['cache', 'cache'],
    ['langs', 'langs'],
    ['genders', 'genders'],
    ['per-gender', 'perGender'],
    ['speed', 'speed'],
    ['format', 'format'],
    ['concurrency', 'concurrency'],
    ['timeout', 'timeoutMs'],
    ['retries', 'retries'],
    ['text', 'text'],
  ])

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '-h' || arg === '--help') {
      options.help = true
      continue
    }
    if (!arg.startsWith('--')) throw new Error(`无法识别的参数：${arg}`)

    const body = arg.slice(2)
    const equals = body.indexOf('=')
    const key = equals === -1 ? body : body.slice(0, equals)
    const inline = equals === -1 ? undefined : body.slice(equals + 1)
    const takeValue = () => {
      if (inline !== undefined) return inline
      const next = argv[index + 1]
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`--${key} 需要一个值`)
      }
      index += 1
      return next
    }

    if (valueFlags.has(key)) {
      const field = valueFlags.get(key)
      const value = takeValue()
      if (field === 'langs') {
        const tokens = value.split(',').map((token) => token.trim()).filter(Boolean)
        if (tokens.length === 0) throw new Error('--langs 不能为空')
        if (tokens.length === 1 && tokens[0].toLowerCase() === 'all') {
          options.allLocales = true
          options.langs = null
        } else {
          options.langs = tokens
          options.allLocales = false
        }
      } else if (field === 'genders') {
        const genders = value.split(',').map(normalizeGender).filter((gender) => gender !== undefined)
        if (genders.length === 0) throw new Error('--genders 只接受 female / male')
        options.genders = [...new Set(genders)]
      } else if (field === 'timeoutMs') {
        options.timeoutMs = numberValue(value, '--timeout', 5, 600) * 1000
      } else if (['perGender', 'concurrency', 'retries'].includes(field)) {
        options[field] = Math.round(numberValue(value, `--${key}`, 0, 32))
      } else if (field === 'speed') {
        options.speed = numberValue(value, '--speed', 0.5, 2)
      } else if (field === 'format') {
        const format = value.toLowerCase()
        if (format !== 'wav' && format !== 'mp3') throw new Error('--format 只接受 wav / mp3')
        options.format = format
      } else {
        options[field] = value
      }
      continue
    }

    if (key === 'force') options.force = true
    else if (key === 'dry-run') options.dryRun = true
    else if (key === 'list') options.list = true
    else if (key === 'include-multilingual') options.includeMultilingual = true
    else if (key === 'all-voices') options.allVoices = true
    else if (key === 'no-index') options.index = false
    else if (key === 'no-normalize') options.normalize = false
    else throw new Error(`无法识别的参数：--${key}`)
  }

  if (options.perGender < 1) throw new Error('--per-gender 至少为 1')
  if (options.concurrency < 1) throw new Error('--concurrency 至少为 1')
  if (options.concurrency > 8) options.concurrency = 8
  return options
}

function numberValue(text, flag, min, max) {
  const value = Number(text)
  if (!Number.isFinite(value)) throw new Error(`${flag} 需要数字，收到 ${text}`)
  if (value < min || value > max) throw new Error(`${flag} 允许范围 ${min}–${max}，收到 ${value}`)
  return value
}

function printHelp() {
  console.log(`Edge TTS 音色参考抓取器

用法：
  node scripts/fetch-edge-tts-voices.mjs [选项]

选项：
  --base-url=URL           服务地址（默认 http://localhost:5050）
  --api-key=KEY            API Key（默认 EDGE_TTS_API_KEY 或 your_api_key_here）
  --out=DIR                输出目录（默认 canvas-studio/docs/voice-refs/edge-tts）
  --cache=DIR              清单缓存目录（默认 canvas-studio/.cache/edge-tts-voices）
  --langs=zh-CN,en-US      指定语言；支持基础语言（--langs=zh）；all = 全部 locale
  --genders=female,male    指定性别（默认两者）
  --per-gender=2           每个 locale 每种性别取前 N 条（默认 2）
  --all-voices             所选 locale 下全部音色（仍可用 --genders 过滤）
  --include-multilingual   包含 *MultilingualNeural 音色（默认排除）
  --speed=1.0              语速（0.5–2.0，默认 1.0）
  --format=wav|mp3         输出格式（默认 wav，24 kHz 单声道 + loudnorm）
  --no-normalize           只转 24 kHz 单声道，不做响度归一
  --concurrency=2          并发请求数（默认 2，最大 8）
  --timeout=60             单次请求超时秒数（5–600）
  --retries=4              失败重试次数（默认 4；该服务偶发 1006 断流）
  --force                  已存在的文件也重抓
  --dry-run                只打印会抓哪些音色，不合成
  --list                   列出服务目录里的音色（可配 --langs/--genders）
  --no-index               不生成 index.html
  -h, --help               显示本帮助

示例：
  node scripts/fetch-edge-tts-voices.mjs
  node scripts/fetch-edge-tts-voices.mjs --langs=zh-CN,en-US,ja-JP
  node scripts/fetch-edge-tts-voices.mjs --langs=zh --all-voices
  node scripts/fetch-edge-tts-voices.mjs --list --langs=en
  node scripts/fetch-edge-tts-voices.mjs --format=mp3 --concurrency=1

年龄说明：Edge TTS 目录没有年龄字段。脚本只给公开可确认的音色标 child/teen/young
（如 Ana、Maisie、云夏、晓伊、云希），其余按 adult 归类，并写进清单 ageSource。
`)
}

/* ------------------------------------------------------------------ 目录 */

async function fetchCatalog(baseUrl, apiKey) {
  const base = baseUrl.replace(/\/+$/, '')
  const headers = { Authorization: `Bearer ${apiKey}` }
  let lastStatus = 0
  for (const path of ['/v1/voices/all?language=all', '/v1/voices?language=all']) {
    const response = await fetch(`${base}${path}`, {
      headers,
      signal: AbortSignal.timeout(30_000),
    }).catch((error) => {
      throw new Error(`连不上 Edge TTS 服务（${base}）：${error?.message ?? error}`)
    })
    lastStatus = response.status
    if (response.status === 404) continue
    if (response.status === 401) {
      throw new Error('服务返回 401：API Key 不对。镜像默认 your_api_key_here，可用 --api-key= 或 EDGE_TTS_API_KEY 覆盖。')
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`拉取音色目录失败：HTTP ${response.status}${body === '' ? '' : ` ${body.slice(0, 200)}`}`)
    }
    const data = await response.json()
    if (!Array.isArray(data?.voices)) throw new Error('音色目录格式不对：缺少 voices 数组')
    return data.voices
  }
  throw new Error(`服务没有 /v1/voices/all（HTTP ${lastStatus}），镜像可能太旧。`)
}

async function assertServiceSpeaks(options) {
  try {
    await synthesize(options, {
      voice: { name: 'en-US-AvaNeural', locale: 'en-US' },
      text: 'Test.',
    }, Math.min(options.retries, 2))
  } catch (error) {
    const message = String(error?.message ?? error)
    if (message.includes('401') || message.includes('403')) {
      throw new Error(`服务预检失败：${message}`)
    }
    // 偶发 1006 断流不值得直接放弃整批；逐条任务自己还会重试。
    console.warn(`  [warn] 服务预检未通过（${message.split('\n')[0].slice(0, 160)}），继续逐条尝试。`)
  }
}

function printCatalog(catalog, options, locales) {
  const rows = []
  for (const raw of catalog) {
    const name = raw.name ?? raw.ShortName
    const locale = raw.language ?? raw.Locale
    const gender = normalizeGender(raw.gender ?? raw.Gender)
    if (typeof name !== 'string' || typeof locale !== 'string' || gender === undefined) continue
    if (!locales.some((wanted) => localeMatches(locale, wanted))) continue
    if (!options.genders.includes(gender)) continue
    if (!options.includeMultilingual && /multilingual/i.test(name)) continue
    const age = ageFor(name)
    rows.push({ locale, gender, age, name })
  }
  rows.sort((left, right) => left.locale.localeCompare(right.locale)
    || left.gender.localeCompare(right.gender)
    || left.name.localeCompare(right.name))
  const matched = new Set(rows.map((row) => row.locale))
  console.log(`\n目录：${rows.length} 条 / ${matched.size} 个 locale\n`)
  for (const row of rows) {
    console.log(`${row.locale}  ${GENDERS[row.gender].cn}  ${AGES[row.age.age]}  ${row.name}`)
  }
}

function warnMissingLocales(catalog, locales) {
  const missing = locales.filter((wanted) =>
    !catalog.some((raw) => {
      const locale = raw.language ?? raw.Locale
      return typeof locale === 'string' && localeMatches(locale, wanted)
    }))
  if (missing.length > 0) {
    console.warn(`  [warn] 这些语言在目录里没有音色：${missing.join(', ')}`)
  }
}

/* ------------------------------------------------------------------ 任务 */

function buildTasks(voices, options) {
  const used = new Set()
  return voices.map((voice) => {
    let relative = fileNameFor(voice, options.format)
    if (used.has(relative)) {
      const stem = relative.replace(/\.(wav|mp3)$/u, '')
      let index = 2
      while (used.has(`${stem}-${index}.${options.format}`)) index += 1
      relative = `${stem}-${index}.${options.format}`
    }
    used.add(relative)
    const { text, textSource } = sampleTextFor(voice.locale, options.text)
    return {
      voice,
      relative,
      absolute: join(options.out, relative),
      text,
      textSource,
    }
  })
}

function printDryRun(tasks, options) {
  console.log(`\n[dry-run] 共 ${tasks.length} 条，格式 ${options.format}，语速 ${options.speed}×\n`)
  for (const task of tasks) {
    const tags = `${GENDERS[task.voice.gender].cn} / ${AGES[task.voice.age]}`
    console.log(`${task.relative}\n  ${task.voice.name}  (${tags})\n  ${task.text}`)
  }
}

function baseEntry(task, options) {
  const voice = task.voice
  return {
    file: task.relative,
    locale: voice.locale,
    localeName: localeLabel(voice.locale),
    voice: voice.name,
    voiceShort: shortName(voice.name, voice.locale),
    gender: voice.gender,
    genderCn: GENDERS[voice.gender].cn,
    age: voice.age,
    ageCn: voice.ageCn,
    ageSource: voice.ageSource,
    text: task.text,
    textSource: task.textSource,
    durationSec: 0,
    bytes: 0,
    format: options.format,
    speed: options.speed,
    normalized: options.normalize && options.format === 'wav',
    source: 'Edge TTS (Microsoft Azure Neural)',
    createdAt: new Date().toISOString(),
  }
}

async function rebuildEntry(task, options) {
  const info = await stat(task.absolute)
  const duration = await probeDuration(task.absolute)
  return {
    ...baseEntry(task, options),
    durationSec: round2(duration),
    bytes: info.size,
    createdAt: info.mtime.toISOString(),
    textSource: task.textSource,
  }
}

/* ------------------------------------------------------------------ 合成 */

async function synthesize(options, task, retries = options.retries) {
  const url = `${options.baseUrl.replace(/\/+$/, '')}/v1/audio/speech`
  const body = JSON.stringify({
    model: 'tts-1',
    input: task.text,
    voice: task.voice.name,
    response_format: 'mp3',
    speed: options.speed,
  })
  const headers = {
    Authorization: `Bearer ${options.apiKey}`,
    'Content-Type': 'application/json',
  }

  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(options.timeoutMs),
      })
      if (!response.ok) {
        const raw = await response.text().catch(() => '')
        throw speechError(response.status, raw)
      }
      const contentType = response.headers.get('content-type') ?? ''
      if (contentType.includes('json')) {
        const raw = await response.text().catch(() => '')
        throw speechError(response.status, raw)
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length === 0) throw Object.assign(new Error('服务返回了空音频'), { retryable: true })
      return bytes
    } catch (error) {
      lastError = error
      if (error?.retryable === false || attempt === retries) break
      await sleep(900 * (attempt + 1))
    }
  }
  throw lastError
}

function speechError(status, raw) {
  const body = String(raw ?? '')
  if (status === 403 || body.includes('403')) {
    const error = new Error(
      '服务返回 403：Microsoft Edge TTS 握手被拒，容器里的 edge-tts 版本可能过旧。\n'
      + '  修复：docker exec edge-tts pip install -U edge-tts && docker restart edge-tts',
    )
    error.retryable = false
    return error
  }
  if (status === 401) {
    const error = new Error('服务返回 401：API Key 不对（默认 your_api_key_here）。')
    error.retryable = false
    return error
  }
  const error = new Error(`HTTP ${status}${body === '' ? '' : `：${body.slice(0, 300)}`}`)
  error.retryable = status === 429 || status >= 500
  return error
}

async function transcodeToWav(input, output, normalize) {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', input]
  if (normalize) args.push('-af', 'loudnorm=I=-18:TP=-2:LRA=11')
  args.push('-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', output)
  try {
    await run('ffmpeg', args, { maxBuffer: 8 * 1024 * 1024 })
  } catch (error) {
    const detail = String(error?.stderr ?? error?.message ?? error).trim().split('\n').slice(-2).join(' ')
    throw new Error(`ffmpeg 转 wav 失败：${detail.slice(0, 300)}`)
  }
}

async function probeDuration(file) {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', file])
    const value = Number.parseFloat(stdout.trim())
    return Number.isFinite(value) ? value : 0
  } catch {
    return 0
  }
}

async function assertFfmpeg() {
  try {
    await run('ffmpeg', ['-version'])
    await run('ffprobe', ['-version'])
  } catch {
    throw new Error('找不到 ffmpeg / ffprobe。请先 brew install ffmpeg，或加 --format=mp3 直接保存 mp3。')
  }
}

/* ------------------------------------------------------------------ 清单 */

async function collectEntries(options, cache, current, catalog) {
  const byFile = new Map()
  for (const [absolute, entry] of cache) {
    if (entry === undefined || typeof entry.file !== 'string') continue
    if (!existsSync(absolute)) continue
    byFile.set(entry.file, entry)
  }
  for (const entry of current) {
    if (!existsSync(join(options.out, entry.file))) continue
    byFile.set(entry.file, entry)
  }
  for (const absolute of await listAudioFiles(options.out)) {
    const file = relative(options.out, absolute).split(sep).join('/')
    if (byFile.has(file)) continue
    const entry = await reconstructEntry(file, absolute, catalog)
    if (entry !== null) byFile.set(file, entry)
  }
  return [...byFile.values()].sort((left, right) => left.file.localeCompare(right.file))
}

async function listAudioFiles(dir) {
  const result = []
  const items = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const item of items) {
    if (item.name.startsWith('.')) continue
    const full = join(dir, item.name)
    if (item.isDirectory()) {
      result.push(...await listAudioFiles(full))
    } else if (/\.(wav|mp3)$/iu.test(item.name)) {
      result.push(full)
    }
  }
  return result
}

/**
 * 没有缓存条目（例如换了机器、删了 cache）时，从文件名 + 目录反推一条清单。
 * 文案用当前 locale 的默认样本，`textSource: 'reconstructed'` 明示不是抓取时原文。
 */
async function reconstructEntry(file, absolute, catalog) {
  const parsed = parseVoiceFileName(file)
  if (parsed === null) return null
  const candidates = catalog.filter((raw) => {
    const locale = raw.language ?? raw.Locale
    const name = raw.name ?? raw.ShortName
    return locale === parsed.locale
      && typeof name === 'string'
      && shortName(name, locale) === parsed.voiceShort
  })
  if (candidates.length === 0) return null

  const raw = candidates[0]
  const name = raw.name ?? raw.ShortName
  const age = ageFor(name)
  const info = await stat(absolute)
  const duration = await probeDuration(absolute)
  const { text } = sampleTextFor(parsed.locale)
  return {
    file,
    locale: parsed.locale,
    localeName: localeLabel(parsed.locale),
    voice: name,
    voiceShort: parsed.voiceShort,
    gender: parsed.gender,
    genderCn: GENDERS[parsed.gender].cn,
    age: age.age,
    ageCn: age.ageCn,
    ageSource: age.ageSource,
    text,
    textSource: 'reconstructed',
    durationSec: round2(duration),
    bytes: info.size,
    format: file.split('.').pop().toLowerCase(),
    speed: null,
    normalized: null,
    source: 'Edge TTS (Microsoft Azure Neural)',
    createdAt: info.mtime.toISOString(),
  }
}

async function loadCache(cacheDir) {
  const file = join(cacheDir, 'entries.json')
  if (!existsSync(file)) return new Map()
  try {
    const data = JSON.parse(await readFile(file, 'utf8'))
    return new Map(Object.entries(data))
  } catch {
    return new Map()
  }
}

/**
 * 缓存写入串行化。并发 worker 各自 `saveCache` 会抢同一个 `.tmp` 文件：
 * 先 rename 的把临时文件拿走后，后一个就 ENOENT（实测会误报抓取失败）。
 * 排队后每次落盘都序列化**当时**的完整 cache，最后一次自然是最新状态。
 */
let cacheSaveQueue = Promise.resolve()

function persistCache(cacheDir, cache) {
  cacheSaveQueue = cacheSaveQueue.then(() => saveCache(cacheDir, cache))
  return cacheSaveQueue
}

async function saveCache(cacheDir, cache) {
  await mkdir(cacheDir, { recursive: true })
  const file = join(cacheDir, 'entries.json')
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, JSON.stringify(Object.fromEntries(cache), null, 2))
  await rename(temp, file)
}

async function writeManifest(options, entries, failures, generatedAt) {
  await mkdir(options.out, { recursive: true })
  const manifest = {
    generatedAt,
    baseUrl: options.baseUrl,
    source: 'Edge TTS (Microsoft Azure Neural)',
    note: '合成语音仅本地试听参考；音色与音频受 Microsoft / Azure 条款约束。年龄只标注公开可确认的音色，其余按 adult 归类。',
    total: entries.length,
    failures,
    entries,
  }
  await writeFile(join(options.out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  await writeFile(join(options.out, 'manifest.csv'), manifestCsv(entries))
  await writeFile(
    join(options.out, 'CATALOG.md'),
    renderCatalogMarkdown(entries, { generatedAt, baseUrl: options.baseUrl }),
  )
  if (options.index) {
    await writeFile(
      join(options.out, 'index.html'),
      renderIndexHtml(entries, { generatedAt, baseUrl: options.baseUrl }),
    )
  }
}

/* ------------------------------------------------------------------ 工具 */

function round2(value) {
  return Number.isFinite(value) ? Number(value.toFixed(2)) : 0
}

function formatLocaleList(locales) {
  if (locales.length === 0) return ''
  if (locales.length <= 12) return `（${locales.join(', ')}）`
  return `（${locales.slice(0, 10).join(', ')} … 另 ${locales.length - 10} 个）`
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}
