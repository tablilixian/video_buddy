/**
 * 阶段预算唯一策略表（2026-12-23 收敛）。
 *
 * ## 为什么单独成文件
 *
 * 预算数值、熔断阈值、工具分类与路径/命令正则过去散在 `stage-budget.ts` 的
 * 多个常量与函数里，改一个数字要在 3 处同步（状态机、提示回显、基准脚本）。
 * 本文件是**唯一数据源**：`stage-budget.ts` 只做状态机，从 `STAGE_BUDGET_POLICY`
 * 读值，本身不出现任何额度字面量（`tests/stage-budget-policy-single-source.test.mjs`
 * 扫源码守卫）。
 *
 * ## 为什么禁止环境变量覆盖（2026-12-23 拍板 D6）
 *
 * 预算闸是给模型的护栏，不能被运行环境的 `CANVAS_STUDIO_BUDGET_*` 静默绕开；
 * 调阈值 = 改本文件 + 过测试与守卫（回放基准用测试注入 `now` 即可）。
 *
 * ## 两阶段模型
 *
 * - **阶段一（故事板期）**：`phase1` 四项硬预算（调用 / 分册 / 联网 / 墙钟）。
 * - **阶段二（首个成功 `write_storyboard` 或已落地之后）**：无次数配额。
 * - **全阶段三条熔断**（`fuse`）：防死循环与重复烧钱，不是配额。
 */
import { createHash } from 'node:crypto'

export interface StageBudgetPolicy {
  /** 阶段一（故事板期）硬预算；阶段二无次数配额。 */
  readonly phase1: {
    /** 非分册、非交付、非控制调用次数上限。 */
    readonly calls: number
    /** 读分册调用次数上限。 */
    readonly knowledgeReads: number
    /** 联网调研调用次数上限。 */
    readonly webResearch: number
    /** 墙钟上限（毫秒），从会话首个工具调用起算。 */
    readonly wallClockMs: number
  }
  /** 全阶段三条熔断阈值 + 同工具连败熔断。 */
  readonly fuse: {
    /** F1：同一工具 + 同一规范化参数连续失败达此次数后，下一次同参调用拒收。 */
    readonly sameArgsFailures: number
    /**
     * F2：连续只读/探测调用（期间无成功写入/出片）达此次数后拒收；授权不豁免。
     * 2026-12-24：15 在用例 5 改稿轮误伤（用户新消息已清零，但模型在首次写镜 HTML 前
     * 合法读了 15 次故事板/镜文件/旁白，第 16 次探测即被拒）—— 上调到 25，仍能拦住
     * 无进展空转，但给局部返工留出读现状的余量。
     */
    readonly probeStreak: number
    /** F3：同一昂贵工具 + 同一目标键成功达此次数后，下一次调用拒收。 */
    readonly sameTargetSuccesses: number
    /**
     * F2 的「进展」白名单：只有这些工具**成功**才清零 probeStreak。
     * 2026-12-24 第二波真机修正：只认故事板 / 镜 HTML / 成片太窄，mixed / canvas 路线成功生成图片、
     * 视频、旁白、BGM、挂素材后仍被误判“无产出”而熔断。现口径：成功产出实际节点/文件/素材的工具算进展；
     * 读文档、预览、写便签、质检报告不算。循环风险由 F1（同参连败）/ F3（同目标重复成功）/ F4（同工具连败）兜底。
     */
    readonly progressTools: readonly string[]
    /**
     * 同工具连败熔断（2026-12-24）：只统计 retryTools 里的重/贵工具连续失败（排除 inputErrorCodes）。
     * 动机：subtitle_burn 4K 整片超时 8 次、每次换参数逃过 F1；同工具第 4 次调用前拒收并给替代路径。
     */
    readonly toolFailStreak: number
    /** 计入同工具连败的重/贵工具（避免写 HTML 语法错重试被误伤；探针类另由 F2 管）。 */
    readonly retryTools: readonly string[]
    /** 判定为「入参类错误」的错误码：不计入同工具连败（模型改参数即可，属正常试错）。 */
    readonly inputErrorCodes: readonly string[]
  }
  readonly tools: {
    /** 控制 / 永远放行（不计次、不拦）。 */
    readonly control: readonly string[]
    /** 只读/探测类（F2 计数对象）；也是「非进展」判断的运行窗口。 */
    readonly probe: readonly string[]
    /** 昂贵生成/渲染/交付类（F3 计数对象）。 */
    readonly cost: readonly string[]
    /** 联网调研工具（webResearch 池）。 */
    readonly web: readonly string[]
    /** 可能命中分册路径的工具（是否算分册读取再看 args 路径）。 */
    readonly knowledgeRead: readonly string[]
  }
  readonly patterns: {
    /** 分册路径：`/skills/` 或行首/引号后的 `skills/`。 */
    readonly knowledgePath: RegExp
    /** 命中 `skills/<name>/tools/` 的路径不算读分册（跑工具脚本不是调研）。 */
    readonly toolsDirPath: RegExp
    /** bash 直接联网抓取命令。 */
    readonly webBashFetch: RegExp
    /** bash 里 python/node/ruby/perl 的 HTTP 客户端或 URL。 */
    readonly webBashScript: RegExp
  }
}

export const STAGE_BUDGET_POLICY: StageBudgetPolicy = {
  phase1: {
    calls: 3,
    knowledgeReads: 12,
    webResearch: 10,
    wallClockMs: 420_000,
  },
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
      // W5：外链下载超时/断流是同一工具的重复失败（真机同 URL 重试 3 次 32 分钟）——进 F4。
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

/** args 的可读文本（字符串原样，对象 JSON；正则匹配与回执摘要用）。 */
export function argsTextOf(args: unknown): string {
  if (typeof args === 'string') return args
  try {
    const text = JSON.stringify(args ?? {})
    return typeof text === 'string' ? text : ''
  } catch {
    return ''
  }
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(source).sort()) sorted[key] = stableValue(source[key])
    return sorted
  }
  return value
}

/** 稳定排序的 JSON（键序不同的同一参数得到同一串）。 */
export function canonicalArgs(args: unknown): string {
  try {
    const text = JSON.stringify(stableValue(args ?? {}))
    return typeof text === 'string' ? text : '{}'
  } catch {
    return '{}'
  }
}

/** 工具 + 规范化参数的 sha1（F1「同参」判据）。 */
export function argsHash(tool: string, args: unknown): string {
  return createHash('sha1').update(`${tool}\n${canonicalArgs(args)}`).digest('hex')
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function rawTargetOf(args: unknown): string | undefined {
  if (args === null || typeof args !== 'object') return undefined
  const record = args as Record<string, unknown>
  const shot = nonEmptyString(record.shotId) ?? nonEmptyString(record.shotRef)
  if (shot !== undefined) return `shot:${shot}`
  // W5：timeline 的「同一目标」= 同一组镜（与 outputName 无关，改文件名绕不过 F3）；
  // 镜页内容变化由 `targetToken`（内容令牌）区分，见 stage-budget.ts。
  if (Array.isArray(record.shotIds)) {
    const ids = record.shotIds.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
    if (ids.length > 0) return `timeline:${ids.join(',')}`
  }
  if (Array.isArray(record.lines)) {
    for (const line of record.lines) {
      if (line === null || typeof line !== 'object') continue
      const ref = nonEmptyString((line as Record<string, unknown>).shotRef)
      if (ref !== undefined) return `shot:${ref}`
    }
  }
  const nodeId = nonEmptyString(record.nodeId)
  if (nodeId !== undefined) return `node:${nodeId}`
  const path = nonEmptyString(record.path) ?? nonEmptyString(record.videoPath)
  if (path !== undefined) return `path:${path}`
  return undefined
}

/**
 * F3 目标键：同一昂贵工具 + 同一目标才算「同目标重复生成」。
 *
 * 提取顺序：`shotId`/`shotRef` → `lines[].shotRef`（`tts_narration` 取首条）→
 * `nodeId` → `path`/`videoPath` → 兜底为规范化参数哈希（输入完全相同才算同目标）。
 * 键里带工具名：同一镜上的 `web_render_shot` 与 `web_render_timeline` 各自计数。
 */
export function targetKeyOf(tool: string, args: unknown): string {
  const raw = rawTargetOf(args)
  if (raw !== undefined) return `${tool}|${raw}`
  const digest = createHash('sha1').update(canonicalArgs(args)).digest('hex')
  return `${tool}|args:${digest}`
}

/** 是否属于「读分册」（`skill` 工具加载单独计量，这里返回 true 以保持旧口径）。 */
export function isKnowledgeReadCall(name: string, argsText: string): boolean {
  if (name === 'skill') return true
  if (!STAGE_BUDGET_POLICY.tools.knowledgeRead.includes(name)) return false
  if (argsText === '') return false
  if (STAGE_BUDGET_POLICY.patterns.toolsDirPath.test(argsText)) return false
  return STAGE_BUDGET_POLICY.patterns.knowledgePath.test(argsText)
}

/** bash 命令（`args.command`；缺省退回整段 args 文本）。 */
export function bashCommandOf(args: unknown): string {
  if (typeof args === 'object' && args !== null) {
    const command = (args as { command?: unknown }).command
    if (typeof command === 'string') return command
  }
  return argsTextOf(args)
}

/** 是否属于「联网调研」（web 工具，或 bash 里 curl/wget/yt-dlp、python/node 的 HTTP）。 */
export function isWebResearchCall(name: string, args: unknown): boolean {
  if (STAGE_BUDGET_POLICY.tools.web.includes(name)) return true
  if (name !== 'bash' && name !== 'shell' && name !== 'persistent_bash') return false
  const command = bashCommandOf(args)
  if (command.trim() === '') return false
  return STAGE_BUDGET_POLICY.patterns.webBashFetch.test(command)
    || STAGE_BUDGET_POLICY.patterns.webBashScript.test(command)
}
