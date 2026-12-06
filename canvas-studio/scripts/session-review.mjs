#!/usr/bin/env node
/**
 * 会话体检（CV-502 · J7 / D10）。
 *
 * 解决什么问题
 * ------------
 * 日晷会话（ca6489da）暴露的问题**一项都没有落进任何报表**：成片管线被手写 ffmpeg
 * 整体绕过、46 次渲染零预算提示、138 个托盘成员无版本标记、首帧与切点压黑、401
 * 连败 5 次。复盘靠人翻 1855 条事件与 138 条 bash 命令，下次还会这么翻。
 *
 * 本脚本把机械取证固化成一次命令：输入会话目录 + 项目目录，输出
 *   1. 轮次表（每轮步数 / 工具数 / 墙钟 / 结束原因）
 *   2. 工具直方图
 *   3. **正规管线绕过检查**：`web_render_timeline` 调用数 vs 手工 ffmpeg 拼/混/封步数
 *   4. 逐镜渲染 / 写入次数（`build/web-native/metrics.jsonl`）
 *   5. 托盘未标记版本数（`canvas.json` 里有成片/封面/评审图却没有版本链的节点）
 *   6. 整步耗时分布（日志不落首 token 时间戳，只能按整步报，见 D11）
 *   7. 封面与成片切点的有效像素占比（<2% 标出来）
 *   8. 成本账（CV-502 · F）：有效工时 / 模型·工具占比 / 每镜渲染 / 压缩 / TTS 次数
 *
 * 用法
 * ----
 *   node scripts/session-review.mjs --session <会话目录或日志文件> --project <项目目录>
 *     [--film <成片 mp4>] [--fps 30] [--json] [--out <报告路径>]
 *
 * 默认把 Markdown 打到 stdout（**不默认写 docs/**：体检是一次性证据，不该污染台账）。
 * 纯函数全部 export，对账测试见 `tests/session-review.test.mjs`。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'

import { isManualAssemblyCommand } from '../lib/web-native/bypass-notes.js'
import { judgeFrameCoverage, measureCoverageAtTime, measureCoverageOfPng } from '../lib/web-native/frame-coverage.js'
import { readMetrics, summarizeMetrics } from '../lib/web-native/metrics.js'
import { probeMediaDuration, resolveFfmpegPath } from '../lib/ffmpeg-run.js'

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd]
const COVERAGE_WARN = 0.02

// ────────────────────────────────────────────── 日志解码（纯函数）

/**
 * 解压会话日志。会话文件是**多帧拼接的 zstd**（一次写入一帧，1042 帧 / 1855 事件），
 * Node 的解压器只吃第一帧，所以要自己按 magic 切帧。坏帧跳过并计数，不整份失败。
 */
export function decodeSessionZstd(buf) {
  const starts = []
  for (let index = 0; index + 4 <= buf.length; index += 1) {
    if (ZSTD_MAGIC.every((byte, offset) => buf[index + offset] === byte)) starts.push(index)
  }
  if (starts.length === 0) return { text: buf.toString('utf8'), frames: 0, failedFrames: 0 }
  let text = ''
  let failedFrames = 0
  for (let frame = 0; frame < starts.length; frame += 1) {
    const slice = buf.subarray(starts[frame], starts[frame + 1] ?? buf.length)
    try {
      text += zstdDecompressSync(slice).toString('utf8')
    } catch {
      failedFrames += 1
    }
  }
  return { text, frames: starts.length, failedFrames }
}

/** 文本 → 事件数组（坏行跳过）。 */
export function parseSessionEvents(text) {
  const events = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const parsed = JSON.parse(line)
      if (parsed !== null && typeof parsed === 'object') events.push(parsed)
    } catch { /* 半截写入跳过 */ }
  }
  return events
}

/** 会话目录或日志文件 → 事件。 */
export async function loadSessionEvents(sessionPath) {
  const file = existsSync(sessionPath) && !sessionPath.endsWith('.jsonl') && !sessionPath.endsWith('.zstd')
    ? findSessionFile(sessionPath)
    : sessionPath
  if (file === undefined || !existsSync(file)) throw new Error(`会话日志不存在：${sessionPath}`)
  if (file.endsWith('.zstd')) {
    const decoded = decodeSessionZstd(await readFile(file))
    return { ...decoded, events: parseSessionEvents(decoded.text), path: file }
  }
  const text = await readFile(file, 'utf8')
  return { text, frames: 0, failedFrames: 0, events: parseSessionEvents(text), path: file }
}

function findSessionFile(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'session.v4.jsonl.zstd' || name === 'session.v4.jsonl') return join(dir, name)
  }
  return undefined
}

// ────────────────────────────────────────────── 统计（纯函数）

/** 轮次表：每轮步数 / 工具数 / 墙钟 / 结束原因。 */
export function summarizeTurns(events) {
  const turns = new Map()
  for (const event of events) {
    const data = event.data ?? {}
    const turn = data.turn
    if (typeof turn !== 'number') continue
    if (!turns.has(turn)) turns.set(turn, { turn, start: undefined, end: undefined, steps: 0, toolCalls: 0, reason: '' })
    const entry = turns.get(turn)
    if (event.type === 'turn/start') entry.start = event.time
    if (event.type === 'step/start') entry.steps += 1
    if (event.type === 'tool/call') entry.toolCalls += 1
    if (event.type === 'turn/end') {
      entry.end = event.time
      const kind = data.reason?.kind ?? 'unknown'
      entry.reason = data.reason?.error?.code === undefined ? kind : `${kind}/${data.reason.error.code}`
    }
  }
  return [...turns.values()]
    .sort((a, b) => a.turn - b.turn)
    .map((entry) => ({
      ...entry,
      durationSec: entry.start === undefined || entry.end === undefined ? 0 : Math.round((entry.end - entry.start) / 100) / 10,
    }))
}

/** 工具调用直方图（降序）。 */
export function toolHistogram(events) {
  const counts = new Map()
  for (const event of events) {
    if (event.type !== 'tool/call') continue
    const name = event.data?.name ?? 'unknown'
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
}

/** 所有 bash 命令（含轮次 / 步号，便于回查）。 */
export function bashCommands(events) {
  const commands = []
  for (const event of events) {
    if (event.type !== 'tool/call' || event.data?.name !== 'bash') continue
    let args = {}
    try { args = JSON.parse(event.data.arguments ?? '{}') } catch { args = {} }
    if (typeof args.command !== 'string') continue
    commands.push({ turn: event.data.turn, step: event.data.step, command: args.command })
  }
  return commands
}

/**
 * 正规管线绕过检查：`web_render_timeline` 调用数 vs 手工 ffmpeg 拼/混/封步数。
 * 判据复用 S4 的 `isManualAssemblyCommand`（同一口径，避免体检与回执提示各算一套）。
 */
export function analyzePipeline(events) {
  const timelineCalls = events.filter((event) => event.type === 'tool/call' && event.data?.name === 'web_render_timeline').length
  const attachCalls = events.filter((event) => event.type === 'tool/call' && event.data?.name === 'attach_canvas_asset').length
  const manual = bashCommands(events).filter((entry) => isManualAssemblyCommand(entry.command))
  return {
    timelineCalls,
    attachCalls,
    manualSteps: manual.length,
    manualSamples: manual.slice(0, 5).map((entry) => `T${String(entry.turn)}S${String(entry.step)}`),
    bypassed: timelineCalls === 0 && manual.length > 0,
  }
}

/**
 * 整步耗时分布。
 *
 * 为什么不是「首 token 延迟」：会话日志里没有首 token 的时间戳（D11 已确认定不了），
 * 只有 `step/start` 与 `assistant/message` 两个时刻 —— 只能报整步，不能假装是首 token。
 */
export function stepLatencyBuckets(events) {
  const starts = new Map()
  for (const event of events) {
    if (event.type !== 'step/start') continue
    starts.set(`${String(event.data?.turn)}/${String(event.data?.step)}`, event.time)
  }
  const buckets = [
    { label: '<5s', min: 0, max: 5_000, count: 0 },
    { label: '5–15s', min: 5_000, max: 15_000, count: 0 },
    { label: '15–30s', min: 15_000, max: 30_000, count: 0 },
    { label: '30–60s', min: 30_000, max: 60_000, count: 0 },
    { label: '≥60s', min: 60_000, max: Number.POSITIVE_INFINITY, count: 0 },
  ]
  const durations = []
  for (const event of events) {
    if (event.type !== 'assistant/message') continue
    const started = starts.get(`${String(event.data?.turn)}/${String(event.data?.step)}`)
    if (started === undefined || typeof event.time !== 'number') continue
    const elapsed = event.time - started
    if (elapsed < 0) continue
    durations.push(elapsed)
    const bucket = buckets.find((entry) => elapsed >= entry.min && elapsed < entry.max)
    if (bucket !== undefined) bucket.count += 1
  }
  const sorted = [...durations].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const median = sorted.length === 0
    ? 0
    : sorted.length % 2 === 0
      ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
      : (sorted[middle] ?? 0)
  const p50 = Math.round(median / 100) / 10
  return { buckets, samples: durations.length, p50Sec: p50 }
}

// ────────────────────────────────────────────── CV-502 · F 成本账

/** 超过这个事件间隔就算「人离场」（过夜 / 离开），整段不计有效工时。 */
export const DEFAULT_IDLE_THRESHOLD_MS = 5 * 60_000

const roundMs = (value) => Math.round(value)
const ratioOf = (part, total) => total > 0 ? Math.round((part / total) * 1_000) / 1_000 : 0

/**
 * 有效区间：相邻事件间隔 ≤ 阈值才计入。返回不重叠的 [start, end] 段。
 *
 * 为什么不按 turn/start → turn/end 求：日晷会话一轮跨过 8h29m 过夜暂停，按轮次求和
 * 会把睡觉时间算成「有效工作」。事件间隔超过 5 分钟即视作人离场，整段跳过。
 */
export function activeIntervals(events, idleThresholdMs = DEFAULT_IDLE_THRESHOLD_MS) {
  const points = events
    .filter((event) => typeof event.time === 'number' && Number.isFinite(event.time))
    .map((event) => event.time)
    .sort((a, b) => a - b)
  const intervals = []
  for (let index = 1; index < points.length; index += 1) {
    const gap = points[index] - points[index - 1]
    if (gap < 0 || gap > idleThresholdMs) continue
    const previous = intervals[intervals.length - 1]
    if (previous !== undefined && previous.end === points[index - 1]) previous.end = points[index]
    else intervals.push({ start: points[index - 1], end: points[index] })
  }
  return intervals
}

/**
 * 工具占用区间：`tool/call` 起到 tool 结果事件（或下一步 / assistant 回话 / 轮末）止。
 * 未闭环的调用收到最后一条事件时间，避免把「挂死直到会话结束」算成 0。
 */
export function toolSpans(events) {
  const ordered = events
    .filter((event) => typeof event.time === 'number' && Number.isFinite(event.time))
    .slice()
    .sort((a, b) => a.time - b.time)
  const endOfLast = ordered.length === 0 ? undefined : ordered[ordered.length - 1].time
  const spans = []
  let pending
  const closePending = (time) => {
    if (pending === undefined) return
    pending.end = typeof time === 'number' && time >= pending.start ? time : pending.start
    pending = undefined
  }
  for (const event of ordered) {
    if (event.type === 'tool/call') {
      closePending(event.time)
      pending = { start: event.time, end: undefined, name: event.data?.name ?? 'unknown' }
      spans.push(pending)
      continue
    }
    if (pending !== undefined && event.type.startsWith('tool/') && event.type !== 'tool/call') {
      closePending(event.time)
      continue
    }
    if (pending !== undefined && ['assistant/message', 'step/start', 'turn/end'].includes(event.type)) {
      closePending(event.time)
    }
  }
  closePending(endOfLast)
  return spans
    .filter((span) => span.end !== undefined && span.end >= span.start)
    .map((span) => ({ start: span.start, end: span.end, name: span.name }))
}

/** 工具区间 ∩ 有效区间：离场时挂着的工具调用不计入模型/工具账。 */
function intersectLength(spans, intervals) {
  let total = 0
  for (const span of spans) {
    for (const interval of intervals) {
      const start = Math.max(span.start, interval.start)
      const end = Math.min(span.end, interval.end)
      if (end > start) total += end - start
    }
  }
  return total
}

/** 有效工时 + 模型/工具占比（纯函数）。 */
export function analyzeWorkTime(events, idleThresholdMs = DEFAULT_IDLE_THRESHOLD_MS) {
  const times = events
    .filter((event) => typeof event.time === 'number' && Number.isFinite(event.time))
    .map((event) => event.time)
    .sort((a, b) => a - b)
  const intervals = activeIntervals(events, idleThresholdMs)
  const activeMs = intervals.reduce((sum, interval) => sum + (interval.end - interval.start), 0)
  const wallMs = times.length < 2 ? 0 : times[times.length - 1] - times[0]
  const longPauses = times.slice(1).filter((time, index) => time - times[index] > idleThresholdMs).length
  const toolMs = Math.min(activeMs, intersectLength(toolSpans(events), intervals))
  const modelMs = Math.max(0, activeMs - toolMs)
  return {
    wallMs: roundMs(Math.max(0, wallMs)),
    idleMs: roundMs(Math.max(0, wallMs - activeMs)),
    effectiveMs: roundMs(activeMs),
    longPauses,
    modelMs: roundMs(modelMs),
    toolMs: roundMs(toolMs),
    modelRatio: ratioOf(modelMs, activeMs),
    toolRatio: ratioOf(toolMs, activeMs),
  }
}

/** 只认明确的压缩器 / 显式质量压缩参数，别把 ffmpeg 渲染算成「压缩」。 */
export function isCompressionCommand(command) {
  if (typeof command !== 'string') return false
  if (/\b(pngquant|optipng|oxipng|zopflipng|advpng|jpegoptim|jpegtran|cwebp|gifski|guetzli|mozjpeg)\b/iu.test(command)) return true
  return /\b(magick|convert)\b/iu.test(command)
    && /(-quality|-strip|-define\s+[^ ]*:[^ ]*=)/iu.test(command)
}

/** 每镜渲染 / 压缩 / TTS 次数（纯函数）。 */
export function analyzeOperationCounts(events, metricsEvents) {
  const shots = perShotMetrics(metricsEvents)
  const compression = bashCommands(events).filter((entry) => isCompressionCommand(entry.command))
  const counts = new Map()
  for (const event of events) {
    if (event.type !== 'tool/call') continue
    const name = event.data?.name
    if (name === 'tts_narration' || name === 'tts_voiceover') counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return {
    renders: shots.map((shot) => ({ shotId: shot.shotId, renders: shot.renders })),
    rendersTotal: shots.reduce((sum, shot) => sum + shot.renders, 0),
    compression: {
      count: compression.length,
      samples: compression.slice(0, 5).map((entry) => `T${String(entry.turn)}S${String(entry.step)}`),
    },
    tts: {
      narration: counts.get('tts_narration') ?? 0,
      voiceover: counts.get('tts_voiceover') ?? 0,
      total: (counts.get('tts_narration') ?? 0) + (counts.get('tts_voiceover') ?? 0),
    },
  }
}

/** 逐镜渲染 / 写入次数（metrics.jsonl 事件 → 表）。 */
export function perShotMetrics(metricsEvents) {
  const shots = new Map()
  for (const event of metricsEvents) {
    if (!shots.has(event.shotId)) shots.set(event.shotId, { shotId: event.shotId, writes: 0, renders: 0 })
    const entry = shots.get(event.shotId)
    if (event.kind === 'write') entry.writes += 1
    if (event.kind === 'render') entry.renders += 1
  }
  return [...shots.values()].sort((a, b) => a.shotId.localeCompare(b.shotId))
}

const ASSET_TITLE = /(成片|封面|抽帧评审|评审大图)/u

/**
 * 托盘版本报告：有「成片/封面/评审」标题、却没有 `shotVersion / supersededBy / retired`
 * 的节点就是「未标记版本」——用户看到 46 个版本全都在托盘里（T1 方案要治的正是它）。
 */
export function trayVersionReport(canvas) {
  const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes : []
  const assets = nodes.filter((node) => ASSET_TITLE.test(String(node.title ?? '')))
  const unmarked = assets.filter((node) => node.shotVersion === undefined
    && node.supersededBy === undefined
    && node.retired !== true)
  const perShot = new Map()
  for (const node of assets) {
    const shot = /^(shot-\d+)/u.exec(String(node.title ?? ''))?.[1] ?? 'other'
    if (!perShot.has(shot)) perShot.set(shot, { shot, members: 0, width: 0 })
    const entry = perShot.get(shot)
    entry.members += 1
    const x = Number(node.x ?? 0)
    const width = Number(node.width ?? 0)
    entry.width = Math.max(entry.width, Math.round(x + width))
  }
  return {
    nodes: nodes.length,
    assets: assets.length,
    unmarked: unmarked.length,
    perShot: [...perShot.values()].sort((a, b) => a.shot.localeCompare(b.shot)),
  }
}

/** 成片切点时刻（各镜时长前缀和，不含 0 与片尾）。 */
export function cutTimes(durations) {
  const cuts = []
  let elapsed = 0
  for (const duration of durations) {
    elapsed += duration
    cuts.push(Math.round(elapsed * 1000) / 1000)
  }
  cuts.pop()
  return cuts
}

// ────────────────────────────────────────────── 项目侧取证

async function probeShotDurations(projectDir, ffmpegPath) {
  const dir = join(projectDir, 'build', 'web-native')
  if (!existsSync(dir)) return []
  const shots = readdirSync(dir).filter((name) => /^shot-[^/]+\.mp4$/u.test(name)).sort()
  const durations = []
  for (const name of shots) durations.push(await probeMediaDuration(join(dir, name), ffmpegPath))
  return durations
}

function inferFilmPath(projectDir, canvas) {
  const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes : []
  const candidates = nodes
    .filter((node) => node.kind === 'video' && !/^shot-/u.test(String(node.title ?? '')))
    .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))
  for (const node of candidates) {
    // 画布节点里视频可能落在 `path`（镜成片）或 `url`（手工 attach 的整片），两种都认。
    const virtual = String(node.url ?? node.path ?? '')
    const file = basename(virtual)
    if (file === '') continue
    const local = join(projectDir, 'assets', file)
    if (existsSync(local)) return local
  }
  return undefined
}

async function coverageReport(projectDir, filmPath, fps, ffmpegPath) {
  const dir = join(projectDir, 'build', 'web-native')
  const covers = []
  if (existsSync(dir)) {
    for (const name of readdirSync(dir).filter((entry) => /^shot-\d+\.png$/u.test(entry)).sort()) {
      const coverage = measureCoverageOfPng(readFileSync(join(dir, name)))
      if (coverage !== undefined) covers.push({ name, coverage: coverage.coverage })
    }
  }
  const cutRows = []
  if (filmPath !== undefined && existsSync(filmPath)) {
    const durations = await probeShotDurations(projectDir, ffmpegPath)
    for (const cut of cutTimes(durations)) {
      const values = []
      for (const offset of [0, 1 / fps]) {
        const coverage = await measureCoverageAtTime(filmPath, cut + offset, ffmpegPath)
        if (coverage !== undefined) values.push(coverage.coverage)
      }
      if (values.length > 0) cutRows.push({ atSec: cut, coverage: Math.min(...values) })
    }
  }
  return {
    covers,
    blankCovers: covers.filter((entry) => entry.coverage < COVERAGE_WARN).length,
    cuts: cutRows,
    blankCuts: cutRows.filter((entry) => entry.coverage < COVERAGE_WARN).length,
  }
}

// ────────────────────────────────────────────── 报告

const percent = (value) => `${(value * 100).toFixed(1)}%`

function durationText(ms) {
  if (ms >= 3_600_000) {
    const hours = Math.floor(ms / 3_600_000)
    const minutes = Math.round((ms % 3_600_000) / 60_000)
    return `${String(hours)}h${String(minutes)}m`
  }
  if (ms >= 60_000) return `${String(Math.round(ms / 60_000))}m`
  return `${String(Math.round(ms / 1_000))}s`
}

export async function review({ sessionPath, projectDir, filmPath, fps = 30 }) {
  const session = await loadSessionEvents(sessionPath)
  const events = session.events
  const turns = summarizeTurns(events)
  const histogram = toolHistogram(events)
  const pipeline = analyzePipeline(events)
  const latency = stepLatencyBuckets(events)
  const metricsEvents = await readMetrics(projectDir)
  const shots = perShotMetrics(metricsEvents)
  const summary = summarizeMetrics(metricsEvents)
  const canvasPath = join(projectDir, 'canvas.json')
  const canvas = existsSync(canvasPath) ? JSON.parse(await readFile(canvasPath, 'utf8')) : { nodes: [] }
  const tray = trayVersionReport(canvas)
  const resolvedFilm = filmPath ?? inferFilmPath(projectDir, canvas)
  const coverage = await coverageReport(projectDir, resolvedFilm, fps, resolveFfmpegPath())
  return {
    session: { path: session.path, frames: session.frames, failedFrames: session.failedFrames, events: events.length },
    turns,
    histogram,
    pipeline,
    latency,
    metrics: { summary, shots },
    cost: {
      ...analyzeWorkTime(events),
      ...analyzeOperationCounts(events, metricsEvents),
    },
    tray,
    coverage: { ...coverage, filmPath: resolvedFilm },
  }
}

export function renderMarkdown(report) {
  const lines = [
    '# 会话体检报告（session-review）',
    '',
    `- 会话：\`${report.session.path}\`（${String(report.session.events)} 事件 / ${String(report.session.frames)} zstd 帧`
      + `${report.session.failedFrames === 0 ? '' : ` / ⚠ ${String(report.session.failedFrames)} 帧解压失败`}）`,
    '',
    '## 1 轮次',
    '',
    '| 轮 | 步数 | 工具调用 | 墙钟 | 结束原因 |',
    '|---|---:|---:|---:|---|',
    ...report.turns.map((turn) => `| ${String(turn.turn)} | ${String(turn.steps)} | ${String(turn.toolCalls)} | ${String(turn.durationSec)}s | ${turn.reason} |`),
    '',
    '## 2 工具直方图',
    '',
    report.histogram.map((entry) => `- \`${entry.name}\` × ${String(entry.count)}`).join('\n'),
    '',
    '## 3 正规管线',
    '',
    `- \`web_render_timeline\` 调用：**${String(report.pipeline.timelineCalls)}** 次`,
    `- 手工 ffmpeg 拼 / 混 / 封装：**${String(report.pipeline.manualSteps)}** 步`
      + `${report.pipeline.manualSamples.length === 0 ? '' : `（例：${report.pipeline.manualSamples.join('、')}）`}`,
    `- \`attach_canvas_asset\` 调用：${String(report.pipeline.attachCalls)} 次`,
    `- 结论：${report.pipeline.bypassed ? '⚠ **成片管线被整体绕过**（timeline 0 次，手工拼片非 0）' : '✅ 没有出现「timeline 0 次 + 手工拼片」的组合'}`,
    '',
    '## 4 逐镜渲染 / 写入（metrics.jsonl）',
    '',
    `一次通过率 ${percent(report.metrics.summary.firstPassRate)}（${String(report.metrics.summary.firstPass)}/${String(report.metrics.summary.shots)}）`
      + ` · 平均 ${report.metrics.summary.rendersPerShot.toFixed(2)} 次渲染/镜 · 降级 ${String(report.metrics.summary.degradeCount)} 次`,
    '',
    '| 镜 | 写入 | 渲染 |',
    '|---|---:|---:|',
    ...report.metrics.shots.map((shot) => `| ${shot.shotId} | ${String(shot.writes)} | ${String(shot.renders)} |`),
    '',
    '## 5 分镜托盘版本',
    '',
    `- 画布节点 ${String(report.tray.nodes)} 个；成片/封面/评审类成员 **${String(report.tray.assets)}** 个`,
      `- 其中**未标记版本**（无 shotVersion / supersededBy / retired）：**${String(report.tray.unmarked)}** 个`,
    '- 逐镜托盘宽度：' + report.tray.perShot.map((entry) => `${entry.shot} ${String(entry.members)} 个 / ${String(entry.width)}px`).join('；'),
    '',
    '## 6 整步耗时分布（日志无首 token 时间戳，D11）',
    '',
    `样本 ${String(report.latency.samples)} 步，p50 ${String(report.latency.p50Sec)}s：`
      + report.latency.buckets.map((bucket) => `${bucket.label} ${String(bucket.count)}`).join(' · '),
    '',
    '## 7 封面与切点有效像素（<2% = 压黑）',
    '',
    `- 封面：${String(report.coverage.covers.length)} 张，压黑 **${String(report.coverage.blankCovers)}** 张`
      + (report.coverage.blankCovers === 0 ? '' : `（${report.coverage.covers.filter((entry) => entry.coverage < COVERAGE_WARN).map((entry) => `${entry.name} ${percent(entry.coverage)}`).join('、')}）`),
    `- 切点：成片 \`${report.coverage.filmPath ?? '未找到'}\`，共 ${String(report.coverage.cuts.length)} 个切点，压黑 **${String(report.coverage.blankCuts)}** 个`
      + (report.coverage.blankCuts === 0 ? '' : `（${report.coverage.cuts.filter((entry) => entry.coverage < COVERAGE_WARN).map((entry) => `${entry.atSec.toFixed(1)}s ${percent(entry.coverage)}`).join('、')}）`),
    '',
    '## 8 成本账（有效工时 / 重活次数）',
    '',
    `- 墙钟 ${durationText(report.cost.wallMs)}；>${String(DEFAULT_IDLE_THRESHOLD_MS / 60_000)} 分钟的事件间隔 ${String(report.cost.longPauses)} 段、共 ${durationText(report.cost.idleMs)} 不计 ⇒ **有效工时 ${durationText(report.cost.effectiveMs)}**`,
    `- 模型 **${durationText(report.cost.modelMs)}（${percent(report.cost.modelRatio)}）** / 工具 **${durationText(report.cost.toolMs)}（${percent(report.cost.toolRatio)}）**`
      + '（工具时间 = `tool/call` 到结果/下一步，且与有效区间取交集；日志无首 token 时间戳，模型时间按余量算）',
    `- 每镜渲染：${report.cost.renders.length === 0 ? '无 metrics 记录' : report.cost.renders.map((entry) => `${entry.shotId} ${String(entry.renders)}`).join(' · ')}`
      + `，合计 **${String(report.cost.rendersTotal)}** 次`,
    `- 压缩命令：**${String(report.cost.compression.count)}** 次`
      + (report.cost.compression.samples.length === 0 ? '' : `（例：${report.cost.compression.samples.join('、')}）`),
    `- TTS：**${String(report.cost.tts.total)}** 次（\`tts_narration\` ${String(report.cost.tts.narration)} · \`tts_voiceover\` ${String(report.cost.tts.voiceover)}）`,
    '',
    '> 判据：封面/切点 < 2% 只说明「画面近乎全空」，有意黑场可忽略；机器不判好看。',
  ]
  return `${lines.join('\n')}\n`
}

// ────────────────────────────────────────────── CLI

function parseArgs(argv) {
  const args = { fps: 30, json: false }
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    const value = argv[index + 1]
    if (flag === '--session') { args.sessionPath = value; index += 1 }
    else if (flag === '--project') { args.projectDir = value; index += 1 }
    else if (flag === '--film') { args.filmPath = value; index += 1 }
    else if (flag === '--fps') { args.fps = Number(value); index += 1 }
    else if (flag === '--out') { args.out = value; index += 1 }
    else if (flag === '--json') args.json = true
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.sessionPath === undefined || args.projectDir === undefined) {
    console.error('用法：node scripts/session-review.mjs --session <会话目录或日志> --project <项目目录> [--film <mp4>] [--fps 30] [--json] [--out <报告路径>]')
    process.exitCode = 1
    return
  }
  const report = await review({
    sessionPath: args.sessionPath,
    projectDir: resolve(args.projectDir),
    filmPath: args.filmPath === undefined ? undefined : resolve(args.filmPath),
    fps: Number.isFinite(args.fps) && args.fps > 0 ? args.fps : 30,
  })
  const text = args.json ? `${JSON.stringify(report, null, 2)}\n` : renderMarkdown(report)
  if (args.out !== undefined) {
    await writeFile(resolve(args.out), text, 'utf8')
    console.error(`已写入 ${resolve(args.out)}`)
  } else {
    process.stdout.write(text)
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((cause) => {
    console.error(cause instanceof Error ? cause.message : String(cause))
    process.exitCode = 1
  })
}

// 供脚本内调试：会话日志默认根目录（`~/.videobuddy/sessions`）。
export const SESSION_ROOT = join(homedir(), '.videobuddy', 'sessions')
