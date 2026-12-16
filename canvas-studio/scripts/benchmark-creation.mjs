#!/usr/bin/env node
/**
 * 创作会话回归基准（P2-2 · 通用版）。
 *
 * 读一份 DSH 会话日志（session.jsonl / session.jsonl.zstd），按固定口径给出「一次创作会话
 * 从主题到故事板 / 成片花了多少」的指标并做门禁判定；不绑定任何主题 —— 主题由调用方用
 * `--theme` 标注，脚本只解析日志本身。
 *
 * 指标：
 *   故事板：是否产出、意图卡→首个 write_storyboard 的耗时与调用数（总调用 / 非分册调用）
 *   源码：读 canvas-studio 插件源码（src/lib/scripts/tests/docs）的调用次数
 *   预检：web_write_shot_html 轮数 + 预检失败轮数（含 `该镜当前不会被渲染`）
 *   上下文：compaction 次数与耗时、LLM 等待总时长、步骤数 / 工具调用总数
 *   成片：是否产出、会话开始→web_render_timeline 的耗时
 *
 * 门禁（`--gate`，退出码 2 = 不通过）：
 *   - 产出故事板（write_storyboard ≥1 次）
 *   - 意图卡→首个故事板 ≤ 90s（`--max-storyboard-ms` 可改）
 *   - 故事板之前工具调用 ≤ 6 次（`--max-calls-before-storyboard` 可改）
 *   - 读源码 0 次
 *   - 已出成片时：会话开始→web_render_timeline ≤ 8 分钟（`--max-timeline-ms` 可改）
 *   - 下游阶段非分册、非交付调用数（CV-524，阈值 CV-525 校准）：S2 ≤12 / S3 ≤8 / S4 ≤10 / S5 ≤3
 *     （`--max-s2-calls` / `--max-s3-calls` / `--max-s4-calls` / `--max-s5-calls` 可改）
 *
 * 用法：
 *   node scripts/benchmark-creation.mjs <session.jsonl[.zstd]> [选项]
 *   选项：
 *     --theme <主题标签>        写进报告（仅为对照，不参与计算）
 *     --gate                    跑门禁，任一判据不通过退出码 2
 *     --json                    只输出 JSON（供存档 / 对比）
 *     --out <file>              把 JSON 报告写到文件
 *     --baseline <file>         与已存档的 JSON 报告对比，输出指标差值
 *     --max-storyboard-ms N     覆盖故事板耗时阈值（缺省 90000）
 *     --max-calls-before-storyboard N  覆盖调用数阈值（缺省 6）
 *     --max-timeline-ms N       覆盖成片耗时阈值（缺省 480000）
 *     --max-s2-calls N          覆盖 S2 素材与逐镜阶段非分册调用阈值（缺省 12）
 *     --max-s3-calls N          覆盖 S3 声音与文案阶段阈值（缺省 8）
 *     --max-s4-calls N          覆盖 S4 合成交付阶段阈值（缺省 10）
 *     --max-s5-calls N          覆盖 S5 质检阶段阈值（缺省 3）
 *
 * 例（改 skill / 提示词前后各跑一次，对比同一主题）：
 *   node scripts/benchmark-creation.mjs ~/.videobuddy/sessions/.../session.v4.jsonl.zstd \
 *     --theme "<主题标签>" --gate --out /tmp/run-after.json
 *   node scripts/benchmark-creation.mjs <新会话> --baseline /tmp/run-before.json
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const DEFAULT_LIMITS = {
  maxStoryboardMs: 90_000,
  maxCallsBeforeStoryboard: 6,
  maxTimelineMs: 480_000,
  maxStageCalls: { S2: 12, S3: 8, S4: 10, S5: 3 },
}

/**
 * 与 `src/stage-budget.ts` 同一张工具→阶段映射表（CV-524；测试比对两份一致）。
 * 基准脚本保持 standalone（不依赖已构建的 lib），所以这里维护一份镜像常量。
 */
export const STAGE_DELIVERABLES = {
  S1: ['write_storyboard'],
  S2: [
    'character_sheet', 'character_generate', 'image_generate', 'video_generate', 'video_composite', 'upload_image',
    'download_video', 'download_image', 'web_attach_shot_asset',
    'web_write_shot_html', 'web_render_shot',
  ],
  S3: ['tts_narration', 'tts_voiceover', 'music_generation', 'subtitle_burn', 'write_script'],
  S4: ['render_composition', 'web_render_timeline', 'compose_video'],
  S5: ['qc_shot'],
}
export const STAGE_OWNED_TOOLS = {
  S1: [],
  S2: ['image_matting', 'image_crop'],
  S3: ['cut_audio', 'analyze_beats', 'snap_cuts_to_beats', 'list_voice_templates', 'asr2txt'],
  S4: [
    'scaffold_manifest', 'validate_manifest', 'patch_spec_section', 'patch_segment_tracks',
    'rerender_segment', 'list_templates', 'list_recipes', 'list_cards', 'video_rerender',
  ],
  S5: [],
}
const CONTROL_TOOLS = new Set([
  'confirm_intent_card', 'write_storyboard', 'ask_user_choice', 'write_note',
  'submit_keyframes_for_approval', 'web_preview_open',
])
const DELIVERABLE_STAGE = new Map()
const OWNED_STAGE = new Map()
for (const [stage, tools] of Object.entries(STAGE_DELIVERABLES)) {
  for (const tool of tools) DELIVERABLE_STAGE.set(tool, stage)
}
for (const [stage, tools] of Object.entries(STAGE_OWNED_TOOLS)) {
  for (const tool of tools) OWNED_STAGE.set(tool, stage)
}

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const opts = {
    input: null,
    theme: null,
    gate: false,
    json: false,
    out: null,
    baseline: null,
    limits: { ...DEFAULT_LIMITS, maxStageCalls: { ...DEFAULT_LIMITS.maxStageCalls } },
  }
  const need = (i, flag) => {
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) fail(`${flag} 需要一个值`)
    return value
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--gate') opts.gate = true
    else if (arg === '--json') opts.json = true
    else if (arg === '--theme') { opts.theme = need(i, arg); i += 1 }
    else if (arg === '--out') { opts.out = need(i, arg); i += 1 }
    else if (arg === '--baseline') { opts.baseline = need(i, arg); i += 1 }
    else if (arg === '--max-storyboard-ms') { opts.limits.maxStoryboardMs = Number(need(i, arg)); i += 1 }
    else if (arg === '--max-calls-before-storyboard') { opts.limits.maxCallsBeforeStoryboard = Number(need(i, arg)); i += 1 }
    else if (arg === '--max-timeline-ms') { opts.limits.maxTimelineMs = Number(need(i, arg)); i += 1 }
    else if (/^--max-s[2-5]-calls$/u.test(arg)) {
      const stage = arg.slice('--max-'.length, '--max-s2'.length).toUpperCase()
      opts.limits.maxStageCalls[stage] = Number(need(i, arg)); i += 1
    }
    else if (arg.startsWith('--')) fail(`未知选项：${arg}`)
    else if (opts.input === null) opts.input = arg
    else fail(`多余的位置参数：${arg}`)
  }
  if (opts.input === null) {
    fail('用法: node scripts/benchmark-creation.mjs <session.jsonl[.zstd]> [--theme <主题>] [--gate] [--json] [--out <file>] [--baseline <file>]')
  }
  for (const [key, value] of Object.entries(opts.limits)) {
    if (key === 'maxStageCalls') continue
    if (!Number.isFinite(value) || value < 0) fail(`阈值 ${key} 不是合法数字`)
  }
  for (const [stage, value] of Object.entries(opts.limits.maxStageCalls)) {
    if (!Number.isFinite(value) || value < 0) fail(`阈值 maxStageCalls.${stage} 不是合法数字`)
  }
  return opts
}

function loadText(path) {
  if (!path.endsWith('.zstd')) return readFileSync(path, 'utf8')
  const candidates = [process.env.ZSTD_BIN, 'zstd', '/opt/miniconda3/bin/zstd'].filter(Boolean)
  let lastError = ''
  for (const bin of candidates) {
    const res = spawnSync(bin, ['-dc', path], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 })
    if (res.status === 0) return res.stdout
    lastError = res.error !== undefined ? String(res.error.message) : String(res.stderr ?? '').trim()
  }
  fail(`无法解压 ${path}（${lastError}）；可先手动 \`zstd -dc <file> > /tmp/session.jsonl\` 再传 .jsonl`)
}

function readEvents(path) {
  const text = loadText(path)
  const events = []
  for (const [index, line] of text.split('\n').entries()) {
    if (!line.trim()) continue
    try {
      events.push(JSON.parse(line))
    } catch {
      fail(`第 ${index + 1} 行不是合法 JSON`)
    }
  }
  if (events.length === 0) fail('会话日志为空')
  return events
}

function messageText(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => (block !== null && typeof block === 'object' && typeof block.text === 'string' ? block.text : ''))
    .filter((part) => part !== '')
    .join('\n')
}

const PROBE_TOOLS = new Set(['bash', 'shell', 'read', 'glob', 'grep', 'write', 'edit', 'multi_edit', 'ls'])
const KNOWLEDGE_READ_TOOLS = new Set(['read', 'grep', 'glob', 'ls', 'bash', 'shell'])
const SOURCE_PATH_RE = /canvas-studio\/(?:src|lib|scripts|tests|docs)(?=[/\s"'`]|$)/u
const PLUGIN_CD_RE = /(?:^|[\s;&|"'])cd\s+[^\s;&|"']*canvas-studio(?=[\s;&|"']|$)/u

/**
 * 与运行时 `isKnowledgeRead`（`src/stage-budget.ts`）**同口径**（CV-525）：
 * - 工具集含 `bash`（真机 `bash cat/grep /skills/…` 是分册读取，漏了会把 5 次分册误算成
 *   非分册调用——2026-12-15 基准报 S2 14 次、运行时实际 8 次就是这笔漂移）；
 * - 只认 `/skills/` 或路首 `skills/`：裸 `references/` 不免费（与运行时一致）。
 */
export function isKnowledgeCall(name, argsText) {
  if (name === 'skill') return true
  if (!KNOWLEDGE_READ_TOOLS.has(name)) return false
  return /\/skills\//u.test(argsText) || /(?:^|["'\s])skills\//u.test(argsText)
}

function isSourceReadCall(name, argsText) {
  if (!PROBE_TOOLS.has(name)) return false
  if (argsText === '') return false
  const refsSkills = /\/skills\//u.test(argsText)
  const hitsSourceDir = SOURCE_PATH_RE.test(argsText)
  const hitsPluginCd = PLUGIN_CD_RE.test(argsText) && !refsSkills
  return hitsSourceDir || hitsPluginCd
}

/** 从事件流算出固定指标（纯函数，可被测试直接复用逻辑；不读写文件）。 */
export function analyzeEvents(events) {
  const sessionEvents = events.filter((event) => event.type === 'session')
  const session = sessionEvents.at(-1) ?? {}
  const firstTime = events.find((event) => typeof event.time === 'number')?.time
  const startedAt = typeof session.createdAt === 'number' ? session.createdAt : (firstTime ?? 0)
  const endedAt = events.reduce((max, event) => (
    typeof event.time === 'number' && event.time > max ? event.time : max
  ), startedAt)

  const calls = []
  const results = new Map()
  for (const event of events) {
    if (event.type === 'tool/call') {
      const data = event.data ?? {}
      const argsText = typeof data.arguments === 'string'
        ? data.arguments
        : JSON.stringify(data.arguments ?? {})
      calls.push({
        index: calls.length,
        callId: typeof data.callId === 'string' ? data.callId : null,
        name: typeof data.name === 'string' ? data.name : '',
        argsText,
        step: data.step ?? null,
        time: typeof event.time === 'number' ? event.time : null,
      })
    } else if (event.type === 'tool/result') {
      const data = event.data ?? {}
      const message = data.message ?? data
      const callId = typeof message.toolCallId === 'string'
        ? message.toolCallId
        : typeof data.callId === 'string' ? data.callId : null
      if (callId !== null) {
        results.set(callId, {
          text: messageText(message),
          isError: message.isError === true,
          time: typeof event.time === 'number' ? event.time : null,
        })
      }
    }
  }

  const intentCardCall = calls.find((call) => call.name === 'confirm_intent_card')
  const storyboardCall = calls.find((call) => call.name === 'write_storyboard')
  const timelineCall = calls.find((call) => call.name === 'web_render_timeline')
  const basisTime = intentCardCall?.time ?? startedAt
  const timeToStoryboardMs = storyboardCall !== undefined && storyboardCall.time !== null
    ? storyboardCall.time - basisTime
    : null
  const storyboardBasis = storyboardCall === undefined
    ? null
    : intentCardCall?.time != null ? 'intent-card' : 'session-start'

  const preStoryboardCalls = storyboardCall === undefined
    ? calls
    : calls.filter((call) => call.index < storyboardCall.index)
  const callsBeforeStoryboard = storyboardCall === undefined ? null : preStoryboardCalls.length
  const nonKnowledgeCallsBeforeStoryboard = preStoryboardCalls
    .filter((call) => !isKnowledgeCall(call.name, call.argsText))
    .length
  const sourceReadCalls = calls.filter((call) => isSourceReadCall(call.name, call.argsText)).length

  const writeHtmlCalls = calls.filter((call) => call.name === 'web_write_shot_html')
  let preflightFailedRounds = 0
  for (const call of writeHtmlCalls) {
    const result = call.callId === null ? undefined : results.get(call.callId)
    if (result === undefined) continue
    if (result.isError || /该镜当前不会被渲染/u.test(result.text)) preflightFailedRounds += 1
  }

  let compactionCount = 0
  let compactionMs = 0
  let compactionStartedAt = null
  for (const event of events) {
    if (event.type === 'compaction/start' && typeof event.time === 'number') {
      compactionCount += 1
      compactionStartedAt = event.time
    } else if (event.type === 'compaction/end' && typeof event.time === 'number' && compactionStartedAt !== null) {
      compactionMs += Math.max(0, event.time - compactionStartedAt)
      compactionStartedAt = null
    }
  }

  let llmWaitMs = 0
  let stepOpenAt = null
  let stepCount = 0
  let assistantMessages = 0
  for (const event of events) {
    if (event.type === 'step/start') {
      stepCount += 1
      stepOpenAt = typeof event.time === 'number' ? event.time : null
    } else if (event.type === 'assistant/message') {
      assistantMessages += 1
      if (stepOpenAt !== null && typeof event.time === 'number') {
        llmWaitMs += Math.max(0, event.time - stepOpenAt)
      }
      stepOpenAt = null
    }
  }

  // CV-524：下游阶段非分册、非交付调用数（静态映射 + 活跃阶段；交付只认成功）
  const stageCounts = { S1: 0, S2: 0, S3: 0, S4: 0, S5: 0 }
  const stageDelivered = { S1: false, S2: false, S3: false, S4: false, S5: false }
  let activeStage = 'S1'
  let stageStarted = false
  for (const call of calls) {
    if (call.name === 'confirm_intent_card') {
      stageStarted = true
      stageDelivered.S1 = false
      activeStage = 'S1'
      continue
    }
    if (!stageStarted) continue
    const result = call.callId === null ? undefined : results.get(call.callId)
    const failed = result !== undefined && result.isError === true
    if (call.name === 'write_storyboard') {
      if (!stageDelivered.S1) {
        if (failed) stageCounts.S1 += 1
        else {
          stageDelivered.S1 = true
          activeStage = 'S2'
        }
      }
      continue
    }
    if (CONTROL_TOOLS.has(call.name)) continue
    if (isKnowledgeCall(call.name, call.argsText)) continue
    if (!stageDelivered.S1) {
      // S1 交付前：非知识非控制调用一律计 S1（与 stage-budget 旧口径一致）
      stageCounts.S1 += 1
      continue
    }
    const deliverableStage = DELIVERABLE_STAGE.get(call.name)
    if (deliverableStage !== undefined) {
      if (failed) stageCounts[deliverableStage] += 1
      else {
        stageDelivered[deliverableStage] = true
        if (deliverableStage !== 'S1') activeStage = deliverableStage
      }
      continue
    }
    const ownedStage = OWNED_STAGE.get(call.name)
    if (ownedStage !== undefined) activeStage = ownedStage
    stageCounts[activeStage] += 1
  }

  return {
    source: {
      sessionId: typeof session.id === 'string' ? session.id : null,
      agentPreset: typeof session.agentPreset === 'string' ? session.agentPreset : null,
      cwd: typeof session.cwd === 'string' ? session.cwd : null,
      startedAt,
      endedAt,
    },
    metrics: {
      durationMs: Math.max(0, endedAt - startedAt),
      llmWaitMs,
      stepCount,
      assistantMessages,
      toolCallCount: calls.length,
      hasStoryboard: storyboardCall !== undefined,
      storyboardBasis,
      timeToStoryboardMs,
      callsBeforeStoryboard,
      nonKnowledgeCallsBeforeStoryboard,
      sourceReadCalls,
      preflightRounds: writeHtmlCalls.length,
      preflightFailedRounds,
      compactionCount,
      compactionMs,
      hasTimeline: timelineCall !== undefined,
      timeToTimelineMs: timelineCall !== undefined && timelineCall.time !== null
        ? timelineCall.time - startedAt
        : null,
      stageS2Calls: stageCounts.S2,
      stageS3Calls: stageCounts.S3,
      stageS4Calls: stageCounts.S4,
      stageS5Calls: stageCounts.S5,
    },
  }
}

/** 门禁判定（纯函数）：返回 { pass, checks }。 */
export function judgeGate(metrics, limits = DEFAULT_LIMITS) {
  const checks = []
  const add = (id, label, pass, actual, limit) => checks.push({ id, label, pass, actual, limit })
  add('storyboard-produced', '产出故事板（write_storyboard ≥1 次）', metrics.hasStoryboard, metrics.hasStoryboard ? 'yes' : 'no', 'write_storyboard ≥1')
  if (metrics.hasStoryboard) {
    add('time-to-storyboard', '意图卡→首个故事板耗时', metrics.timeToStoryboardMs <= limits.maxStoryboardMs, metrics.timeToStoryboardMs, `≤${limits.maxStoryboardMs}ms`)
    add('calls-before-storyboard', '故事板前工具调用数', metrics.callsBeforeStoryboard <= limits.maxCallsBeforeStoryboard, metrics.callsBeforeStoryboard, `≤${limits.maxCallsBeforeStoryboard}`)
  }
  add('source-read-calls', '读插件源码次数', metrics.sourceReadCalls === 0, metrics.sourceReadCalls, '=0')
  if (metrics.hasTimeline && metrics.timeToTimelineMs !== null) {
    add('time-to-timeline', '会话开始→出成片耗时', metrics.timeToTimelineMs <= limits.maxTimelineMs, metrics.timeToTimelineMs, `≤${limits.maxTimelineMs}ms`)
  }
  // CV-524：下游阶段非分册、非交付调用数（与 stage-budget 阶段总闸同值）
  const stageLimits = limits.maxStageCalls ?? DEFAULT_LIMITS.maxStageCalls
  for (const [stage, key, label] of [
    ['S2', 'stageS2Calls', 'S2 素材与逐镜阶段非分册调用数'],
    ['S3', 'stageS3Calls', 'S3 声音与文案阶段非分册调用数'],
    ['S4', 'stageS4Calls', 'S4 合成交付阶段非分册调用数'],
    ['S5', 'stageS5Calls', 'S5 质检阶段非分册调用数'],
  ]) {
    const actual = metrics[key] ?? 0
    add(`stage-calls-${stage}`, label, actual <= stageLimits[stage], actual, `≤${stageLimits[stage]}`)
  }
  return { pass: checks.every((check) => check.pass), checks }
}

function formatMs(ms) {
  if (ms === null || ms === undefined) return '-'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m ${((ms % 60_000) / 1000).toFixed(0)}s`
}

function printHuman(report, baseline) {
  const m = report.metrics
  const s = report.source
  console.log(`创作会话基准：${s.sessionId ?? '(无 session id)'}`)
  if (report.theme !== null) console.log(`主题标签：${report.theme}`)
  if (s.cwd !== null) console.log(`项目：${s.cwd}`)
  console.log(`会话类型：${s.agentPreset ?? '-'} ｜ 总跨度 ${formatMs(m.durationMs)} ｜ 步数 ${m.stepCount} ｜ 工具调用 ${m.toolCallCount}`)
  console.log('')
  console.log('指标：')
  console.log(`  故事板产出：${m.hasStoryboard ? 'yes' : 'NO（write_storyboard 0 次）'}${m.hasStoryboard ? `（依据：${m.storyboardBasis}）` : ''}`)
  console.log(`  意图卡→故事板：${formatMs(m.timeToStoryboardMs)} ｜ 故事板前调用 ${m.callsBeforeStoryboard ?? '-'}（非分册 ${m.nonKnowledgeCallsBeforeStoryboard}）`)
  console.log(`  读插件源码：${m.sourceReadCalls} 次`)
  console.log(`  预检：web_write_shot_html ${m.preflightRounds} 轮（失败 ${m.preflightFailedRounds} 轮）`)
  console.log(`  上下文：compaction ${m.compactionCount} 次 / ${formatMs(m.compactionMs)} ｜ LLM 等待 ${formatMs(m.llmWaitMs)}`)
  console.log(`  成片：${m.hasTimeline ? `yes（${formatMs(m.timeToTimelineMs)}）` : '未产出（无 web_render_timeline）'}`)
  console.log(`  下游阶段非分册调用：S2 ${m.stageS2Calls} ｜ S3 ${m.stageS3Calls} ｜ S4 ${m.stageS4Calls} ｜ S5 ${m.stageS5Calls}`)
  console.log('')
  if (baseline !== null) {
    const base = baseline.metrics ?? baseline
    console.log('与基线对比（当前 - 基线）：')
    const countKeys = new Set([
      'callsBeforeStoryboard', 'nonKnowledgeCallsBeforeStoryboard', 'sourceReadCalls', 'preflightFailedRounds',
      'stageS2Calls', 'stageS3Calls', 'stageS4Calls', 'stageS5Calls',
    ])
    for (const key of [
      'timeToStoryboardMs', 'callsBeforeStoryboard', 'nonKnowledgeCallsBeforeStoryboard', 'sourceReadCalls',
      'preflightFailedRounds', 'stageS2Calls', 'stageS3Calls', 'stageS4Calls', 'stageS5Calls',
      'compactionMs', 'llmWaitMs', 'timeToTimelineMs', 'durationMs',
    ]) {
      const now = m[key]
      const before = base[key]
      if (typeof now !== 'number' || typeof before !== 'number') continue
      const delta = now - before
      const sign = delta > 0 ? '+' : delta < 0 ? '-' : ''
      const show = countKeys.has(key) ? (value) => String(value) : formatMs
      const showAbs = countKeys.has(key) ? (value) => String(value) : (value) => formatMs(Math.abs(value))
      console.log(`  ${key}: ${show(now)} vs ${show(before)}（${sign}${showAbs(delta)}）`)
    }
    console.log('')
  }
  console.log(`门禁：${report.gate.pass ? 'PASS ✅' : 'FAIL ❌'}`)
  const timeChecks = new Set(['time-to-storyboard', 'time-to-timeline'])
  for (const check of report.gate.checks) {
    const actual = typeof check.actual !== 'number' ? check.actual : timeChecks.has(check.id) ? formatMs(check.actual) : String(check.actual)
    console.log(`  ${check.pass ? '✓' : '✗'} ${check.label}：实际 ${actual} ｜ 阈值 ${check.limit}`)
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const opts = parseArgs(process.argv.slice(2))
  const events = readEvents(opts.input)
  const analyzed = analyzeEvents(events)
  const gate = judgeGate(analyzed.metrics, opts.limits)
  const report = {
    schemaVersion: 1,
    theme: opts.theme,
    generatedAt: new Date().toISOString(),
    input: opts.input,
    source: analyzed.source,
    metrics: analyzed.metrics,
    gate,
  }
  let baseline = null
  if (opts.baseline !== null) {
    try {
      baseline = JSON.parse(readFileSync(opts.baseline, 'utf8'))
    } catch (error) {
      fail(`读不了基线文件 ${opts.baseline}：${error instanceof Error ? error.message : String(error)}`)
    }
    report.baseline = {
      file: opts.baseline,
      metrics: baseline.metrics ?? baseline,
    }
  }
  if (opts.out !== null) writeFileSync(opts.out, `${JSON.stringify(report, null, 2)}\n`)
  if (opts.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  else printHuman(report, baseline)
  if (opts.gate && !gate.pass) process.exitCode = 2
}
