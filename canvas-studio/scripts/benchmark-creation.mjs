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
 *   - 阶段一（故事板期，2026-12-23 收敛）：非分册非联网调用 ≤ 3、分册 ≤ 12、联网 ≤ 10
 *     （缺省取自 `STAGE_BUDGET_POLICY.phase1`，`--max-phase1-calls` / `--max-knowledge-reads` /
 *     `--max-web-research` 可改）
 *   - 三熔断未触发：同参连续失败 < 3、连续探测 < 40、同目标成功 ≤ 3（缺省取自 `fuse`）
 *   - 阶段二无次数配额（仅输出指标 `phase2Calls`，不设门禁）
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
 *     --max-phase1-calls N      覆盖阶段一普通调用阈值（缺省 3）
 *     --max-knowledge-reads N   覆盖阶段一分册读取阈值（缺省 12）
 *     --max-web-research N      覆盖阶段一联网调研阈值（缺省 10）
 *
 * 例（改 skill / 提示词前后各跑一次，对比同一主题）：
 *   node scripts/benchmark-creation.mjs ~/.videobuddy/sessions/.../session.v4.jsonl.zstd \
 *     --theme "<主题标签>" --gate --out /tmp/run-after.json
 *   node scripts/benchmark-creation.mjs <新会话> --baseline /tmp/run-before.json
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/**
 * 与 `src/stage-budget-policy.ts` 的 `STAGE_BUDGET_POLICY` 同值的镜像（2026-12-23 两阶段收敛）。
 * 基准脚本保持 standalone（不依赖已构建的 lib），测试比对两份一致。
 */
export const BENCHMARK_POLICY = {
  phase1: { calls: 3, knowledgeReads: 12, webResearch: 10, wallClockMs: 420_000 },
  fuse: {
    sameArgsFailures: 3,
    probeStreak: 25,
    sameTargetSuccesses: 3,
    progressTools: [
      'write_storyboard', 'write_script',
      'image_generate', 'image_generate_withtxt', 'character_sheet', 'character_generate',
      'video_composite', 'video_generate', 'cut_video',
      'tts_narration', 'tts_voiceover', 'music_generation',
      'download_image', 'download_site_video', 'download_video',
      'web_write_shot_html', 'web_render_shot', 'web_render_timeline',
      'web_attach_shot_asset', 'attach_canvas_asset',
      'compose_video', 'render_composition',
    ],
    toolFailStreak: 3,
    retryTools: [
      'subtitle_burn', 'web_render_shot', 'web_render_timeline', 'compose_video', 'tts_narration', 'music_generation',
      'download_site_video', 'download_image',
    ],
    inputErrorCodes: ['CS-USER-ERR', 'CS-PARAM-001', 'CS-PARAM-002', 'CS-PARAM-003', 'CS-WEB-003', 'CS-WEB-004', 'CS-USER-ABORT'],
  },
  tools: {
    control: [
      'confirm_intent_card', 'write_storyboard', 'ask_user_choice', 'write_note',
      'submit_keyframes_for_approval', 'web_preview_open', 'extend_stage_budget',
    ],
    probe: [
      'bash', 'shell', 'persistent_bash', 'read', 'read_image', 'grep', 'glob', 'ls',
      'media_probe', 'web_search', 'web_fetch', 'web_image_search',
      'image2vl', 'video2vl', 'inspect_image', 'site_probe', 'video_contact_sheet',
      'download_site_video', 'download_image',
    ],
    cost: [
      'tts_narration', 'tts_voiceover', 'music_generation', 'image_generate', 'image_generate_withtxt',
      'video_generate', 'video_composite', 'web_render_shot', 'render_composition',
      'web_render_timeline', 'compose_video',
    ],
    web: ['web_search', 'web_fetch', 'web_image_search', 'site_probe', 'download_site_video', 'download_image'],
    knowledgeRead: ['read', 'grep', 'glob', 'ls', 'bash', 'shell'],
  },
  patterns: {
    knowledgePath: /\/skills\/|(?:^|["'\s])skills\//u,
    toolsDirPath: /\/skills\/[^/"'\s]+\/tools\/|(?:^|["'\s])skills\/[^/"'\s]+\/tools\//u,
    webBashFetch: /\b(?:curl|wget|yt-dlp)\b/u,
    webBashScript: /\b(?:python3?|node|ruby|perl)\b[\s\S]*?(?:\b(?:urllib|requests\.|httpx|axios|node-fetch)\b|https?:\/\/)/u,
  },
}

const DEFAULT_LIMITS = {
  maxStoryboardMs: 90_000,
  maxCallsBeforeStoryboard: 6,
  maxTimelineMs: 480_000,
  maxPhase1Calls: BENCHMARK_POLICY.phase1.calls,
  maxKnowledgeReads: BENCHMARK_POLICY.phase1.knowledgeReads,
  maxWebResearch: BENCHMARK_POLICY.phase1.webResearch,
  maxSameArgsFailStreak: BENCHMARK_POLICY.fuse.sameArgsFailures,
  maxProbeStreak: BENCHMARK_POLICY.fuse.probeStreak,
  maxTargetSuccesses: BENCHMARK_POLICY.fuse.sameTargetSuccesses,
}

const CONTROL_TOOLS = new Set(BENCHMARK_POLICY.tools.control)
const PROBE_TOOLS = new Set(BENCHMARK_POLICY.tools.probe)
const COST_TOOLS = new Set(BENCHMARK_POLICY.tools.cost)
const WEB_TOOLS = new Set(BENCHMARK_POLICY.tools.web)
const KNOWLEDGE_READ_TOOLS = new Set(BENCHMARK_POLICY.tools.knowledgeRead)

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
    limits: { ...DEFAULT_LIMITS },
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
    else if (arg === '--max-storyboard-ms') { opts.merged.maxStoryboardMs = Number(need(i, arg)); i += 1 }
    else if (arg === '--max-calls-before-storyboard') { opts.merged.maxCallsBeforeStoryboard = Number(need(i, arg)); i += 1 }
    else if (arg === '--max-timeline-ms') { opts.merged.maxTimelineMs = Number(need(i, arg)); i += 1 }
    else if (arg === '--max-phase1-calls') { opts.limits.maxPhase1Calls = Number(need(i, arg)); i += 1 }
    else if (arg === '--max-knowledge-reads') { opts.limits.maxKnowledgeReads = Number(need(i, arg)); i += 1 }
    else if (arg === '--max-web-research') { opts.limits.maxWebResearch = Number(need(i, arg)); i += 1 }
    else if (arg.startsWith('--')) fail(`未知选项：${arg}`)
    else if (opts.input === null) opts.input = arg
    else fail(`多余的位置参数：${arg}`)
  }
  if (opts.input === null) {
    fail('用法: node scripts/benchmark-creation.mjs <session.jsonl[.zstd]> [--theme <主题>] [--gate] [--json] [--out <file>] [--baseline <file>]')
  }
  for (const [key, value] of Object.entries(opts.limits)) {
    if (!Number.isFinite(value) || value < 0) fail(`阈值 ${key} 不是合法数字`)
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
  if (argsText === '') return false
  if (BENCHMARK_POLICY.patterns.toolsDirPath.test(argsText)) return false
  return BENCHMARK_POLICY.patterns.knowledgePath.test(argsText)
}

/** 与运行时 `isWebResearchCall`（`stage-budget-policy.ts`）同口径。 */
export function isWebResearchCall(name, argsText) {
  if (WEB_TOOLS.has(name)) return true
  if (name !== 'bash' && name !== 'shell' && name !== 'persistent_bash') return false
  if (argsText.trim() === '') return false
  return BENCHMARK_POLICY.patterns.webBashFetch.test(argsText)
    || BENCHMARK_POLICY.patterns.webBashScript.test(argsText)
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value !== null && typeof value === 'object') {
    const sorted = {}
    for (const key of Object.keys(value).sort()) sorted[key] = stableValue(value[key])
    return sorted
  }
  return value
}

function canonicalArgs(args) {
  try {
    const text = JSON.stringify(stableValue(args ?? {}))
    return typeof text === 'string' ? text : '{}'
  } catch {
    return '{}'
  }
}

/** 与运行时 `argsHash` 同口径：sha1(tool + '\n' + canonicalArgs)。 */
function argsHash(tool, args) {
  return createHash('sha1').update(`${tool}\n${canonicalArgs(args)}`).digest('hex')
}

function nonEmptyString(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** 与运行时 `targetKeyOf` 同口径（F3 同目标键）。 */
export function targetKeyOf(tool, args) {
  if (args !== null && typeof args === 'object') {
    const shot = nonEmptyString(args.shotId) ?? nonEmptyString(args.shotRef)
    if (shot !== undefined) return `${tool}|shot:${shot}`
    if (Array.isArray(args.lines)) {
      for (const line of args.lines) {
        if (line === null || typeof line !== 'object') continue
        const ref = nonEmptyString(line.shotRef)
        if (ref !== undefined) return `${tool}|shot:${ref}`
      }
    }
    const nodeId = nonEmptyString(args.nodeId)
    if (nodeId !== undefined) return `${tool}|node:${nodeId}`
    const path = nonEmptyString(args.path) ?? nonEmptyString(args.videoPath)
    if (path !== undefined) return `${tool}|path:${path}`
  }
  const digest = createHash('sha1').update(canonicalArgs(args)).digest('hex')
  return `${tool}|args:${digest}`
}

function parseArgsObject(argsText) {
  try {
    const parsed = JSON.parse(argsText)
    return parsed === null || typeof parsed !== 'object' ? {} : parsed
  } catch {
    return {}
  }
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

  // 2026-12-23 两阶段：阶段一（故事板期）按 policy 计三池 + 三条熔断计数；
  // 阶段二（首个成功 write_storyboard 后）无配额，只统计调用量。
  const phase1 = { calls: 0, knowledgeReads: 0, webResearch: 0 }
  const fuse = { maxSameArgsFailStreak: 0, maxProbeStreak: 0, maxTargetSuccesses: 0 }
  const failStreaks = new Map()
  let lastFailHash
  let failStreak = 0
  let probeStreak = 0
  const targetSuccess = new Map()
  let confirmed = false
  let storyboardDelivered = false
  let phase2Calls = 0
  for (const call of calls) {
    const result = call.callId === null ? undefined : results.get(call.callId)
    const failed = result !== undefined && result.isError === true
    const ok = result !== undefined && result.isError !== true
    const argsObj = parseArgsObject(call.argsText)
    const isControl = CONTROL_TOOLS.has(call.name)

    if (call.name === 'confirm_intent_card') {
      confirmed = true
      continue
    }
    if (!confirmed) continue

    // 熔断记账（阶段一 / 阶段二均生效；控制类不进入熔断）
    if (!isControl) {
      const hash = argsHash(call.name, argsObj)
      if (failed) {
        failStreak = lastFailHash === hash ? failStreak + 1 : 1
        lastFailHash = hash
        failStreaks.set(hash, failStreak)
        if (failStreak > fuse.maxSameArgsFailStreak) fuse.maxSameArgsFailStreak = failStreak
      } else if (ok) {
        if (lastFailHash === hash) {
          failStreak = 0
          lastFailHash = undefined
        }
      }
      if (PROBE_TOOLS.has(call.name)) {
        probeStreak += 1
        if (probeStreak > fuse.maxProbeStreak) fuse.maxProbeStreak = probeStreak
      } else if (ok) {
        probeStreak = 0
      }
      if (ok && COST_TOOLS.has(call.name)) {
        const target = targetKeyOf(call.name, argsObj)
        const count = (targetSuccess.get(target) ?? 0) + 1
        targetSuccess.set(target, count)
        if (count > fuse.maxTargetSuccesses) fuse.maxTargetSuccesses = count
      }
    }

    if (call.name === 'write_storyboard' && !failed && !storyboardDelivered) {
      storyboardDelivered = true
      continue
    }
    if (isControl) continue
    if (!storyboardDelivered) {
      if (call.name === 'skill') continue
      if (isKnowledgeCall(call.name, call.argsText)) phase1.knowledgeReads += 1
      else if (isWebResearchCall(call.name, call.argsText)) phase1.webResearch += 1
      else phase1.calls += 1
      continue
    }
    phase2Calls += 1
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
      phase1Calls: phase1.calls,
      phase1KnowledgeReads: phase1.knowledgeReads,
      phase1WebResearch: phase1.webResearch,
      phase2Calls,
      fuseMaxSameArgsFailStreak: fuse.maxSameArgsFailStreak,
      fuseMaxProbeStreak: fuse.maxProbeStreak,
      fuseMaxTargetSuccesses: fuse.maxTargetSuccesses,
    },
  }
}

/** 门禁判定（纯函数）：返回 { pass, checks }。 */
export function judgeGate(metrics, limits = {}) {
  const merged = { ...DEFAULT_LIMITS, ...(limits ?? {}) }
  const checks = []
  const add = (id, label, pass, actual, limit) => checks.push({ id, label, pass, actual, limit })
  add('storyboard-produced', '产出故事板（write_storyboard ≥1 次）', metrics.hasStoryboard, metrics.hasStoryboard ? 'yes' : 'no', 'write_storyboard ≥1')
  if (metrics.hasStoryboard) {
    add('time-to-storyboard', '意图卡→首个故事板耗时', metrics.timeToStoryboardMs <= merged.maxStoryboardMs, metrics.timeToStoryboardMs, `≤${merged.maxStoryboardMs}ms`)
    add('calls-before-storyboard', '故事板前工具调用数', metrics.callsBeforeStoryboard <= merged.maxCallsBeforeStoryboard, metrics.callsBeforeStoryboard, `≤${merged.maxCallsBeforeStoryboard}`)
  }
  add('source-read-calls', '读插件源码次数', metrics.sourceReadCalls === 0, metrics.sourceReadCalls, '=0')
  if (metrics.hasTimeline && metrics.timeToTimelineMs !== null) {
    add('time-to-timeline', '会话开始→出成片耗时', metrics.timeToTimelineMs <= merged.maxTimelineMs, metrics.timeToTimelineMs, `≤${merged.maxTimelineMs}ms`)
  }
  // 2026-12-23 两阶段：阶段一三池配额上限（缺省取 policy）+ 三熔断未触发；阶段二不设门禁
  add('phase1-calls', '阶段一非分册非联网调用数', (metrics.phase1Calls ?? 0) <= merged.maxPhase1Calls, metrics.phase1Calls ?? 0, `≤${merged.maxPhase1Calls}`)
  add('phase1-knowledge-reads', '阶段一分册读取次数', (metrics.phase1KnowledgeReads ?? 0) <= merged.maxKnowledgeReads, metrics.phase1KnowledgeReads ?? 0, `≤${merged.maxKnowledgeReads}`)
  add('phase1-web-research', '阶段一联网调研次数', (metrics.phase1WebResearch ?? 0) <= merged.maxWebResearch, metrics.phase1WebResearch ?? 0, `≤${merged.maxWebResearch}`)
  add('fuse-same-args-failures', '同参连续失败未触发熔断', (metrics.fuseMaxSameArgsFailStreak ?? 0) <= merged.maxSameArgsFailStreak, metrics.fuseMaxSameArgsFailStreak ?? 0, `≤${merged.maxSameArgsFailStreak}`)
  add('fuse-probe-streak', '连续探测未触发熔断', (metrics.fuseMaxProbeStreak ?? 0) <= merged.maxProbeStreak, metrics.fuseMaxProbeStreak ?? 0, `≤${merged.maxProbeStreak}`)
  add('fuse-same-target', '同目标重复生成未触发熔断', (metrics.fuseMaxTargetSuccesses ?? 0) <= merged.maxTargetSuccesses, metrics.fuseMaxTargetSuccesses ?? 0, `≤${merged.maxTargetSuccesses}`)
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
  console.log(`  阶段一（故事板期）：调用 ${m.phase1Calls} ｜ 分册 ${m.phase1KnowledgeReads} ｜ 联网 ${m.phase1WebResearch}`)
  console.log(`  阶段二（无配额）：调用 ${m.phase2Calls}`)
  console.log(`  熔断峰值：同参连续失败 ${m.fuseMaxSameArgsFailStreak} ｜ 连续探测 ${m.fuseMaxProbeStreak} ｜ 同目标成功 ${m.fuseMaxTargetSuccesses}`)
  console.log('')
  if (baseline !== null) {
    const base = baseline.metrics ?? baseline
    console.log('与基线对比（当前 - 基线）：')
    const countKeys = new Set([
      'callsBeforeStoryboard', 'nonKnowledgeCallsBeforeStoryboard', 'sourceReadCalls', 'preflightFailedRounds',
      'phase1Calls', 'phase1KnowledgeReads', 'phase1WebResearch', 'phase2Calls',
      'fuseMaxSameArgsFailStreak', 'fuseMaxProbeStreak', 'fuseMaxTargetSuccesses',
    ])
    for (const key of [
      'timeToStoryboardMs', 'callsBeforeStoryboard', 'nonKnowledgeCallsBeforeStoryboard', 'sourceReadCalls',
      'preflightFailedRounds', 'phase1Calls', 'phase1KnowledgeReads', 'phase1WebResearch', 'phase2Calls',
      'fuseMaxSameArgsFailStreak', 'fuseMaxProbeStreak', 'fuseMaxTargetSuccesses',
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
