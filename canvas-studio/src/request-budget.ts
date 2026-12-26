/**
 * 网关请求体预算闸门 + 超限原地自愈（2026-12-26 413 卡死根治）。
 *
 * 背景：DramaServer `/v1/llm` 的请求体硬上限为 4 MiB，而 llm-pi-ai 的
 * `maxRequestImageBytes` 只约束图片 base64 字节；文本历史、工具 schema、工具参数、
 * 工具结果、reasoning 回放与 JSON 包装都不计入，于是本地检查通过、服务端返回 413
 * `INVALID_REQUEST`，而该错误码不在重试策略里 ⇒ 会话永久卡死。
 *
 * 本模块只做三件事：
 * 1. 估算完整请求体（镜像 pi-ai `openai-completions` 的 wire 形状）；
 * 2. 超目标预算时在 `llm/stream` 拦截，不把注定失败的请求发到服务端；
 * 3. 收到本地拦截错误或真实 413 后，用 append-only 的标准 surface 事件原地裁剪历史
 *    （图片 offload → 工具结果裁剪 → 折叠最老完整轮次；折叠会连带移除旧 assistant
 *    的 replayState，因为 surface 规则不允许单独替换 assistant/message），不调用模型。
 *
 * 所有裁剪都只写标准事件（`image/offload`、`compaction/prune`、`tool/result` /
 * `assistant/message` 单节点替换、`user/message` 范围替换），不改项目文件，也不引入
 * 旧会话专属分支：旧会话和新会话走同一条通用路径。
 */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import {
  CompactionId,
  compactCheckpointSource,
  isCompactCheckpointSource,
  toolPairingBalancedAfter,
  toolPairingBalancedBefore,
} from '@deepseek-ai/dsh-compaction'
import type {} from '@deepseek-ai/dsh-compaction-image-offload/projection'
import {
  createUserMessage,
  type ContentBlock,
  type GenerateOptions,
  type Message,
  type RequestMessage,
  type StreamChunk,
  type ToolResultMessage,
} from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-token-meter'
import { GATEWAY_ROUTE_NAME } from './gateway.js'
import {
  isRequestBodyTooLargeFailure,
  REQUEST_BODY_TOO_LARGE_CODE,
} from './last-run-reason.js'

/** 服务端 `/v1/llm` 实测硬上限：4 MiB（超过即 413 或直接断连）。 */
export const GATEWAY_REQUEST_BODY_LIMIT = 4 * 1024 * 1024
/** 运行目标上限：留约 0.5 MiB 给估算误差与协议变化。 */
export const GATEWAY_REQUEST_BODY_TARGET = 3_670_016

/** 单步内最多允许的本地修复次数（避免异常情况下无限 retry）。 */
export const MAX_REQUEST_REPAIRS = 3
/** 一次 compaction 摘要事务中最多先尝试几次「报错 → 裁剪重试」，之后降级为本地检查点。 */
export const MAX_COMPACTION_GATE_ERRORS = 2
/** `compaction/summary-error` 上最多执行几次有进展的裁剪。 */
export const MAX_SUMMARY_REPAIRS = 2

const IMAGE_HANDLE_ESTIMATE_BYTES = 512
const OFFLOADED_IMAGE_ESTIMATE_BYTES = 512
const FILE_HANDLE_ESTIMATE_BYTES = 512
const TOOL_RESULT_MIN_TEXT_BYTES = 512
const COMPACTION_INSTRUCTION_ESTIMATE_BYTES = 4096
const ESTIMATE_WRAPPER_OVERHEAD_BYTES = 4096
const PLACEHOLDER_TEXT = 'x'.repeat(IMAGE_HANDLE_ESTIMATE_BYTES)

const LOCAL_COMPACTION_SUMMARY = [
  '[本地检查点] 较早的对话已因单次请求体超过模型网关上限而被省略。',
  '项目文件、画布、分镜与成片产物均未受影响；请基于当前会话与项目文件继续任务，需要细节时重新读取相关文件。',
].join('\n')

/** 请求体估算分项（全部为 UTF-8 字节）。 */
export interface RequestSizeBreakdown {
  readonly totalBytes: number
  readonly jsonBytes: number
  readonly systemBytes: number
  readonly toolsBytes: number
  readonly messagesBytes: number
  readonly imageBase64Bytes: number
  readonly replayBytes: number
  readonly placeholderBytes: number
  readonly extraBytes: number
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}

function base64Length(rawBytes: number): number {
  return Math.ceil(Math.max(0, rawBytes) / 3) * 4
}

function flattenText(content: readonly ContentBlock[]): string {
  let text = ''
  for (const block of content) {
    if (block.type === 'text') text += block.text
  }
  return text
}

function collectSystemText(options: GenerateOptions): string {
  const parts: string[] = []
  if (options.system !== undefined && options.system.length > 0) parts.push(options.system)
  for (const message of options.messages) {
    if (message.role !== 'system') continue
    const text = flattenText(message.content)
    if (text.length > 0) parts.push(text)
  }
  return parts.join('\n\n')
}

function wireToolsOf(options: GenerateOptions): unknown[] {
  const tools: unknown[] = []
  for (const tool of options.tools ?? []) {
    if (tool.deferLoading === true) continue
    tools.push({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    })
  }
  // 路由若声明支持 in-history/addition-only 工具更新，历史追加声明会再次出现在 wire 上；
  // 当前网关模型未声明该模式，这里保守计入，避免未来开启后低估。
  for (const update of options.toolHistory?.updates ?? []) {
    for (const tool of update.additions) {
      tools.push({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      })
    }
  }
  return tools
}

/**
 * 估算一次完整模型请求的 wire 字节数。
 *
 * 口径对齐 llm-pi-ai + pi-ai `openai-completions`：
 * - 文本 / 工具 schema / 工具调用参数 / 工具结果文本按真实 JSON 包装后取 UTF-8 字节；
 * - reasoning 块正文**不**计入（网关 compat 不发送 thinking 文本），只计
 *   `source.replayState`（wire 的 `reasoning_details` 来自它）；
 * - 未 offload 图片按 `ceil(attachment.bytes / 3) * 4` 估算 base64；已 offload 图片按
 *   占位文本计；
 * - 额外加固定包装余量，保证估算偏保守。
 */
export function estimateRequestBody(options: GenerateOptions, extraBytes = 0): RequestSizeBreakdown {
  const systemText = collectSystemText(options)
  const wireTools = wireToolsOf(options)
  const wireMessages: Record<string, unknown>[] = []
  let imageBase64Bytes = 0
  let replayBytes = 0
  let placeholderBytes = 0

  if (systemText.length > 0) {
    wireMessages.push({ role: 'system', content: systemText })
  }

  for (const message of options.messages) {
    if (message.role === 'system' || message.role === 'developer') continue

    if (message.role === 'user') {
      const parts: Record<string, unknown>[] = []
      let plainText = ''
      let hasImage = false
      for (const block of message.content) {
        if (block.type === 'text') {
          if (block.text.length === 0) continue
          plainText += block.text
          parts.push({ type: 'text', text: block.text })
        } else if (block.type === 'image') {
          if (block.offloaded === true) {
            placeholderBytes += OFFLOADED_IMAGE_ESTIMATE_BYTES
            plainText += PLACEHOLDER_TEXT
            parts.push({ type: 'text', text: PLACEHOLDER_TEXT })
          } else {
            hasImage = true
            placeholderBytes += IMAGE_HANDLE_ESTIMATE_BYTES
            parts.push({ type: 'text', text: PLACEHOLDER_TEXT })
            parts.push({
              type: 'image_url',
              image_url: { url: `data:${block.attachment.mediaType};base64,` },
            })
            imageBase64Bytes += base64Length(block.attachment.bytes)
          }
        } else if (block.type === 'file') {
          placeholderBytes += FILE_HANDLE_ESTIMATE_BYTES
          plainText += PLACEHOLDER_TEXT
          parts.push({ type: 'text', text: PLACEHOLDER_TEXT })
        }
      }
      wireMessages.push(hasImage
        ? { role: 'user', content: parts }
        : { role: 'user', content: plainText })
      continue
    }

    if (message.role === 'assistant') {
      let text = ''
      for (const block of message.content) {
        if (block.type === 'text' && block.text.trim().length > 0) text += block.text
      }
      const toolCalls = message.content
        .filter((block): block is Extract<ContentBlock, { type: 'tool-call' }> => block.type === 'tool-call')
        .map(block => ({
          id: block.id,
          type: 'function',
          function: { name: block.name, arguments: block.arguments },
        }))
      if (text.length === 0 && toolCalls.length === 0) continue
      const wire: Record<string, unknown> = {
        role: 'assistant',
        content: text.length > 0 ? text : null,
      }
      if (toolCalls.length > 0) wire['tool_calls'] = toolCalls
      if (message.source.replayState !== undefined) {
        replayBytes += byteLength(JSON.stringify(message.source.replayState))
        wire['reasoning_details'] = []
      }
      wireMessages.push(wire)
      continue
    }

    if (message.role === 'tool') {
      let text = ''
      let hasImage = false
      const imageParts: Record<string, unknown>[] = []
      for (const block of message.content) {
        if (block.type === 'text') {
          if (block.text.length === 0) continue
          text += (text.length > 0 ? '\n' : '') + block.text
        } else if (block.type === 'image') {
          if (block.offloaded === true) {
            placeholderBytes += OFFLOADED_IMAGE_ESTIMATE_BYTES
            text += (text.length > 0 ? '\n' : '') + PLACEHOLDER_TEXT
          } else {
            hasImage = true
            placeholderBytes += IMAGE_HANDLE_ESTIMATE_BYTES
            text += (text.length > 0 ? '\n' : '') + PLACEHOLDER_TEXT
            imageParts.push({
              type: 'image_url',
              image_url: { url: `data:${block.attachment.mediaType};base64,` },
            })
            imageBase64Bytes += base64Length(block.attachment.bytes)
          }
        } else if (block.type === 'file') {
          placeholderBytes += FILE_HANDLE_ESTIMATE_BYTES
          text += (text.length > 0 ? '\n' : '') + PLACEHOLDER_TEXT
        }
      }
      if (text.length === 0) text = hasImage ? '(see attached image)' : '(no tool output)'
      wireMessages.push({
        role: 'tool',
        content: text,
        tool_call_id: message.toolCallId,
      })
      if (hasImage) {
        wireMessages.push({
          role: 'user',
          content: [{ type: 'text', text: 'Attached image(s) from tool result:' }, ...imageParts],
        })
      }
    }
  }

  const envelope: Record<string, unknown> = {
    model: options.model,
    messages: wireMessages,
    stream: true,
    stream_options: { include_usage: true },
    store: false,
  }
  if (options.maxTokens !== undefined) envelope['max_completion_tokens'] = options.maxTokens
  if (options.temperature !== undefined) envelope['temperature'] = options.temperature
  if (options.reasoningEffort !== undefined) envelope['reasoning_effort'] = options.reasoningEffort
  if (wireTools.length > 0) envelope['tools'] = wireTools

  const jsonBytes = byteLength(JSON.stringify(envelope))
  const systemBytes = byteLength(systemText)
  const toolsBytes = wireTools.length > 0 ? byteLength(JSON.stringify(wireTools)) : 0
  const messagesBytes = byteLength(JSON.stringify(wireMessages))
  return {
    totalBytes: jsonBytes + imageBase64Bytes + replayBytes + extraBytes + ESTIMATE_WRAPPER_OVERHEAD_BYTES,
    jsonBytes,
    systemBytes,
    toolsBytes,
    messagesBytes,
    imageBase64Bytes,
    replayBytes,
    placeholderBytes,
    extraBytes,
  }
}

/** 估算当前会话下一次普通请求的字节数。 */
export function estimateSessionRequest(session: Session): number {
  const header = session.requestHeader()
  return estimateRequestBody({
    provider: header?.config.provider ?? GATEWAY_ROUTE_NAME,
    model: header?.config.model ?? '',
    messages: session.deriveMessages(),
    ...header?.tools === undefined ? {} : { tools: header.tools },
    toolHistory: session.toolHistory(),
  }).totalBytes
}

function estimateCompactionRegion(session: Session, regionSeqs: readonly SessionSeq[]): number {
  const header = session.requestHeader()
  const messages: RequestMessage[] = []
  const nodes = session.surface.nodes
  const headSeq = nodes[0]
  if (headSeq !== undefined) {
    const head = session.eventAt(headSeq)
    if (head?.type === 'system/message') {
      const message = session.deriveEventMessage(head)
      if (message !== null) messages.push(message)
    }
  }
  for (const seq of regionSeqs) {
    const event = session.eventAt(seq)
    if (event === undefined) continue
    const message = session.deriveEventMessage(event)
    if (message !== null) messages.push(message)
  }
  return estimateRequestBody({
    provider: header?.config.provider ?? GATEWAY_ROUTE_NAME,
    model: header?.config.model ?? '',
    messages,
    ...header?.tools === undefined ? {} : { tools: header.tools },
    toolHistory: session.toolHistory(),
    purpose: 'compaction',
  }, COMPACTION_INSTRUCTION_ESTIMATE_BYTES).totalBytes
}

/** 供 `shadowedTokenCount` 计价的最小接口（`ctx.get('tokenMeter')` 满足它）。 */
export interface TokenMessageEstimator {
  estimateMessage(message: Message): number
}

export interface ShrinkOptions {
  readonly targetBytes?: number
  /** 仅允许改写的当前 surface seq 集合（compaction 摘要恢复时限定为内部节点）。 */
  readonly allowedSeqs?: ReadonlySet<SessionSeq>
  /** 真实 413 即使本地估算未超目标也强制再降一档。 */
  readonly force?: boolean
  readonly tokenMeter?: TokenMessageEstimator | undefined
  readonly estimate?: (session: Session) => number
  readonly log?: (line: string) => void
}

export interface ShrinkResult {
  readonly changed: boolean
  readonly beforeBytes: number
  readonly estimatedBytes: number
  readonly targetBytes: number
  readonly underTarget: boolean
  readonly actions: readonly string[]
}

function safeStep(log: ((line: string) => void) | undefined, label: string, step: () => number): number {
  try {
    return step()
  } catch (error: unknown) {
    log?.(`${label} failed: ${error instanceof Error ? error.message : String(error)}`)
    return 0
  }
}

interface RetainedImageOccurrence {
  readonly seq: SessionSeq
  readonly imageIndex: number
  readonly savings: number
}

function offloadOldestRetainedImages(
  session: Session,
  allowedSeqs: ReadonlySet<SessionSeq> | undefined,
  targetBytes: number,
  currentBytes: number,
): number {
  const occurrences: RetainedImageOccurrence[] = []
  for (const seq of session.surface.nodes) {
    if (allowedSeqs !== undefined && !allowedSeqs.has(seq)) continue
    const event = session.eventAt(seq)
    if (event?.type !== 'user/message' && event?.type !== 'tool/result') continue
    const message = session.deriveEventMessage(event)
    if (message === null) continue
    let imageIndex = 0
    for (const block of message.content) {
      if (block.type !== 'image') continue
      if (block.offloaded !== true) {
        const savings = base64Length(block.attachment.bytes) - OFFLOADED_IMAGE_ESTIMATE_BYTES
        if (savings > 0) occurrences.push({ seq, imageIndex, savings })
      }
      imageIndex += 1
    }
  }
  if (occurrences.length === 0) return 0

  const selected: RetainedImageOccurrence[] = []
  let saved = 0
  for (const occurrence of occurrences) {
    selected.push(occurrence)
    saved += occurrence.savings
    if (currentBytes - saved <= targetBytes) break
  }
  const bySeq = new Map<SessionSeq, number[]>()
  for (const occurrence of selected) {
    const list = bySeq.get(occurrence.seq)
    if (list === undefined) bySeq.set(occurrence.seq, [occurrence.imageIndex])
    else list.push(occurrence.imageIndex)
  }
  const targets = [...bySeq.entries()].map(([seq, imageIndexes]) => ({ seq, imageIndexes }))
  session.append('image/offload', { targets })
  return selected.length
}

interface ToolResultCandidate {
  readonly seq: SessionSeq
  readonly event: SessionEvent<'tool/result'>
  readonly message: ToolResultMessage
  readonly notice: string
  readonly savings: number
}

function pruneOldestToolResults(
  session: Session,
  allowedSeqs: ReadonlySet<SessionSeq> | undefined,
  targetBytes: number,
  currentBytes: number,
  tokenMeter: TokenMessageEstimator | undefined,
): number {
  const candidates: ToolResultCandidate[] = []
  for (const seq of session.surface.nodes) {
    if (allowedSeqs !== undefined && !allowedSeqs.has(seq)) continue
    const event = session.eventAt(seq)
    if (event?.type !== 'tool/result') continue
    const message = session.deriveEventMessage(event)
    if (message === null || message.role !== 'tool') continue
    let textBytes = 0
    for (const block of message.content) {
      if (block.type === 'text') textBytes += byteLength(block.text)
    }
    if (textBytes <= TOOL_RESULT_MIN_TEXT_BYTES) continue
    const notice = `[工具输出已省略以控制请求体大小：原文本约 ${textBytes} 字节，完整内容可按需重新运行工具或读取对应文件。]`
    const savings = textBytes - byteLength(notice)
    if (savings <= 0) continue
    candidates.push({ seq, event, message, notice, savings })
  }
  if (candidates.length === 0) return 0

  const selected: ToolResultCandidate[] = []
  let saved = 0
  for (const candidate of candidates) {
    selected.push(candidate)
    saved += candidate.savings
    if (currentBytes - saved <= targetBytes) break
  }

  let applied = 0
  for (const candidate of selected) {
    const content: ContentBlock[] = []
    let inserted = false
    for (const block of candidate.message.content) {
      if (block.type === 'text') {
        if (!inserted) {
          content.push({ type: 'text', text: candidate.notice })
          inserted = true
        }
      } else {
        content.push(block)
      }
    }
    if (!inserted) content.push({ type: 'text', text: candidate.notice })
    const replacement: ToolResultMessage = { ...candidate.message, content }
    const shadowedTokenCount = tokenMeter?.estimateMessage(candidate.message)
      ?? Math.max(1, Math.ceil(byteLength(JSON.stringify(candidate.message)) / 4))
    // 影子计价事件与替换事件必须同步相邻（token-meter 的 shadow-price 协议）。
    session.append('compaction/prune', {
      shadowedRange: { start: candidate.seq, end: candidate.seq },
      shadowedSeqs: [candidate.seq],
      shadowedTokenCount,
    })
    session.append('tool/result', {
      ...candidate.event.data,
      message: replacement,
    }, {
      surfaceOp: { op: 'replace', startSeq: candidate.seq, endSeq: candidate.seq },
      sourceEventSeqs: [candidate.seq],
    })
    applied += 1
  }
  return applied
}

function foldOldestTurn(
  session: Session,
  allowedSeqs: ReadonlySet<SessionSeq> | undefined,
): number {
  const nodes = session.surface.nodes
  if (nodes.length < 2) return 0
  const userIndexes: number[] = []
  for (let index = 0; index < nodes.length; index += 1) {
    const seq = nodes[index]
    if (seq === undefined) continue
    if (allowedSeqs !== undefined && !allowedSeqs.has(seq)) continue
    const event = session.eventAt(seq)
    if (event?.type === 'user/message') userIndexes.push(index)
  }
  if (userIndexes.length < 2) return 0

  const startIdx = userIndexes[0]
  if (startIdx === undefined) return 0
  const startSeq = nodes[startIdx]
  if (startSeq === undefined) return 0
  const startEvent = session.eventAt(startSeq)
  const startMessage = startEvent === undefined ? null : session.deriveEventMessage(startEvent)
  const startIsCheckpoint = startMessage !== null
    && startMessage.role === 'user'
    && isCompactCheckpointSource(startMessage.source)
  // 开头是上一次折叠生成的 checkpoint 时，不能只把 checkpoint 换成新 checkpoint（零进展），
  // 必须连带至少下一轮真实对话一起折叠。
  const turnOffset = startIsCheckpoint ? 1 : 0
  if (turnOffset > userIndexes.length - 2) return 0
  const nextUserIdx = userIndexes[turnOffset + 1]
  if (nextUserIdx === undefined) return 0
  const endIdx = nextUserIdx - 1
  if (endIdx < startIdx) return 0
  const endSeq = nodes[endIdx]
  if (endSeq === undefined) return 0
  const shadowedSeqs = nodes.slice(startIdx, endIdx + 1)
  if (allowedSeqs !== undefined && shadowedSeqs.some(seq => !allowedSeqs.has(seq))) return 0
  if (!toolPairingBalancedBefore(session, startSeq)) return 0
  if (!toolPairingBalancedAfter(session, endSeq)) return 0

  const foldedTurns = turnOffset + 1
  const notice = `[较早对话已省略以控制请求体大小：已折叠较早的 ${foldedTurns} 轮对话。项目文件与产物仍在原路径，可继续当前任务；如需细节可重新读取相关文件。]`
  const checkpoint = createUserMessage({
    content: [{ type: 'text', text: notice }],
    source: compactCheckpointSource(CompactionId(randomUUID())),
  })
  session.append('user/message', checkpoint, {
    surfaceOp: { op: 'replace', startSeq, endSeq },
    sourceEventSeqs: [...shadowedSeqs],
  })
  return foldedTurns
}

/**
 * 原地把会话请求裁剪到目标预算以内。按固定优先级逐级执行，每步后重算估算，
 * 达标立即停止；全部动作都无法再进展时返回 `changed: false`。
 */
export function shrinkSessionToBudget(session: Session, options: ShrinkOptions = {}): ShrinkResult {
  const estimate = options.estimate ?? estimateSessionRequest
  const log = options.log
  const baseTarget = options.targetBytes ?? GATEWAY_REQUEST_BODY_TARGET
  const beforeBytes = estimate(session)
  let current = beforeBytes
  let effectiveTarget = baseTarget
  if (options.force === true && current <= baseTarget) {
    // 本地估算已经达标但服务端仍返回真实 413（估算低估）时，强制再降一档。
    effectiveTarget = Math.max(1, Math.floor(current * 0.85))
  }
  const actions: string[] = []

  for (let round = 0; round < 32; round += 1) {
    if (current <= effectiveTarget) break
    let progress = false

    const offloaded = safeStep(log, 'image-offload', () =>
      offloadOldestRetainedImages(session, options.allowedSeqs, effectiveTarget, current))
    if (offloaded > 0) {
      actions.push(`image-offload:${offloaded}`)
      current = estimate(session)
      progress = true
      if (current <= effectiveTarget) break
    }

    const pruned = safeStep(log, 'tool-result-prune', () =>
      pruneOldestToolResults(session, options.allowedSeqs, effectiveTarget, current, options.tokenMeter))
    if (pruned > 0) {
      actions.push(`tool-result-prune:${pruned}`)
      current = estimate(session)
      progress = true
      if (current <= effectiveTarget) break
    }

    const folded = safeStep(log, 'turn-fold', () =>
      foldOldestTurn(session, options.allowedSeqs))
    if (folded > 0) {
      actions.push(`turn-fold:${folded}`)
      current = estimate(session)
      progress = true
      if (current <= effectiveTarget) continue
    }

    if (!progress) break
  }

  return {
    changed: actions.length > 0,
    beforeBytes,
    estimatedBytes: current,
    targetBytes: effectiveTarget,
    underTarget: current <= effectiveTarget,
    actions,
  }
}

async function* errorFinishStream(failure: {
  readonly code: string
  readonly message: string
}): AsyncGenerator<StreamChunk> {
  yield {
    type: 'finish',
    reason: { kind: 'error', failure },
  }
}

async function* localSummaryStream(): AsyncGenerator<StreamChunk> {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text: LOCAL_COMPACTION_SUMMARY }
  yield { type: 'block-end', index: 0, block: { type: 'text', text: LOCAL_COMPACTION_SUMMARY } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export interface RequestBudgetGuardOptions {
  readonly limitBytes?: number
  readonly targetBytes?: number
  readonly log?: (line: string) => void
}

function formatBreakdown(breakdown: RequestSizeBreakdown): string {
  return [
    `total=${breakdown.totalBytes}`,
    `json=${breakdown.jsonBytes}`,
    `images=${breakdown.imageBase64Bytes}`,
    `replay=${breakdown.replayBytes}`,
    `tools=${breakdown.toolsBytes}`,
    `system=${breakdown.systemBytes}`,
  ].join(' ')
}

/**
 * 在 host 插件装配期安装三道防线：
 * 1. `llm/stream` 预算闸门（含 compaction 摘要请求的降级保护）；
 * 2. `agent/request-error` 上的 413/超限原地裁剪 + retry；
 * 3. `compaction/summary-error` 上只裁剪待摘要区间内部节点的恢复。
 */
export function installRequestBudgetGuard(ctx: Context, options: RequestBudgetGuardOptions = {}): void {
  const limitBytes = options.limitBytes ?? GATEWAY_REQUEST_BODY_LIMIT
  const targetBytes = Math.min(options.targetBytes ?? GATEWAY_REQUEST_BODY_TARGET, limitBytes)
  const logLine = options.log ?? ((line: string) => { ctx.logger.info(line) })
  const warnLine = (line: string) => { ctx.logger.warn(line) }

  const requestRepairs = new WeakMap<Session, number>()
  const summaryRepairs = new WeakMap<Session, number>()
  const compactionGateBlocks = new Map<string, number>()

  const tokenMeterOf = (): TokenMessageEstimator | undefined => ctx.get('tokenMeter')

  ctx.on('session/event', (session, event) => {
    if (event.type === 'assistant/message' || event.type === 'turn/end') {
      requestRepairs.delete(session)
    }
    if (event.type === 'compaction/end') {
      summaryRepairs.delete(session)
      compactionGateBlocks.delete(session.id)
    }
  })

  ctx.on('llm/stream', (request, next) => {
    if (request.provider !== GATEWAY_ROUTE_NAME) return next()
    const breakdown = estimateRequestBody(request)
    if (breakdown.totalBytes <= targetBytes) {
      if (request.purpose === 'compaction' && request.sessionId !== undefined) {
        compactionGateBlocks.delete(request.sessionId)
      }
      return next()
    }
    const sessionKey = request.sessionId ?? ''
    const message = `request body estimated ${breakdown.totalBytes} bytes exceeds target ${targetBytes} (limit ${limitBytes})`
    warnLine(`[canvas-studio] request-budget blocked session=${sessionKey || '-'} purpose=${request.purpose ?? 'chat'} ${formatBreakdown(breakdown)} target=${targetBytes} limit=${limitBytes}`)

    if (request.purpose === 'compaction') {
      const blocks = (compactionGateBlocks.get(sessionKey) ?? 0) + 1
      compactionGateBlocks.set(sessionKey, blocks)
      if (blocks > MAX_COMPACTION_GATE_ERRORS) {
        warnLine(`[canvas-studio] request-budget compaction gate degraded to local checkpoint session=${sessionKey || '-'} blocks=${blocks}`)
        return localSummaryStream()
      }
    }
    return errorFinishStream({
      code: REQUEST_BODY_TOO_LARGE_CODE,
      message,
    })
  })

  ctx.on('agent/request-error', async ({ agent, provider, failure, signal }, next) => {
    if (provider !== GATEWAY_ROUTE_NAME) return next()
    if (signal.aborted) return next()
    if (!isRequestBodyTooLargeFailure(failure)) return next()
    const session = agent.session
    const attempts = requestRepairs.get(session) ?? 0
    if (attempts >= MAX_REQUEST_REPAIRS) {
      warnLine(`[canvas-studio] request-budget repair budget exhausted session=${session.id} attempts=${attempts}`)
      return next()
    }
    // 本地闸门错误码说明本地估算已超目标；其余（真实 413 / INVALID_REQUEST）强制再降一档。
    const force = failure.code !== REQUEST_BODY_TOO_LARGE_CODE
    const result = shrinkSessionToBudget(session, {
      targetBytes,
      force,
      tokenMeter: tokenMeterOf(),
      log: warnLine,
    })
    if (!result.changed) {
      warnLine(`[canvas-studio] request-budget no shrinkable content session=${session.id} estimated=${result.estimatedBytes} target=${targetBytes}`)
      return next()
    }
    requestRepairs.set(session, attempts + 1)
    logLine(`[canvas-studio] request-budget repaired session=${session.id} before=${result.beforeBytes} after=${result.estimatedBytes} target=${targetBytes} actions=${result.actions.join(',')} attempt=${attempts + 1}`)
    if (!result.underTarget) return next()
    return { kind: 'retry' }
  })

  ctx.on('compaction/summary-error', ({ session, sourceEventSeqs, error, signal }, next) => {
    if (signal?.aborted === true) return next()
    const routedProvider = session.requestHeader()?.config.provider
    if (routedProvider !== undefined && routedProvider !== GATEWAY_ROUTE_NAME) return next()
    if (!isRequestBodyTooLargeFailure(error)) return next()
    const attempts = summaryRepairs.get(session) ?? 0
    if (attempts >= MAX_SUMMARY_REPAIRS) return next()

    const first = sourceEventSeqs[0]
    const last = sourceEventSeqs[sourceEventSeqs.length - 1]
    if (first === undefined || last === undefined || sourceEventSeqs.length <= 2) return next()
    // region.ts 在恢复后会用原 start/end 重新校验区域，边界节点绝不能被替换。
    const allowedSeqs = new Set<SessionSeq>(sourceEventSeqs.slice(1, -1))
    const currentRegion = (target: Session): readonly SessionSeq[] => {
      const nodes = target.surface.nodes
      const startIdx = nodes.indexOf(first)
      const endIdx = nodes.indexOf(last)
      if (startIdx === -1 || endIdx === -1 || startIdx > endIdx) return []
      return nodes.slice(startIdx, endIdx + 1)
    }
    const result = shrinkSessionToBudget(session, {
      targetBytes,
      allowedSeqs,
      tokenMeter: tokenMeterOf(),
      estimate: (target) => {
        const region = currentRegion(target)
        if (region.length === 0) return Number.POSITIVE_INFINITY
        return estimateCompactionRegion(target, region)
      },
      log: warnLine,
    })
    if (!result.changed) return next()
    summaryRepairs.set(session, attempts + 1)
    logLine(`[canvas-studio] request-budget summary repaired session=${session.id} before=${result.beforeBytes} after=${result.estimatedBytes} target=${targetBytes} actions=${result.actions.join(',')} attempt=${attempts + 1}`)
    return true
  })
}
