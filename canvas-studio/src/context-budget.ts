/**
 * 创作会话「工具回执上下文瘦身」（P2-1）。
 *
 * ## 为什么需要它
 *
 * 2026-12-15 真机 session-88feed01（「为什么水结冰后冰块里有气泡」）除了读源码的 34 分钟之外，
 * 还有一笔隐性成本：上下文被大段文档 / bash 输出撑满，第 22 步触发一次 40 秒上下文压缩
 * （compaction），压缩后模型仍在原地找 `narrations.path`。写提示词让模型「别整篇读」只是软约束；
 * 只要工具结果原样进上下文，一篇 15KB 分册读三次就顶到压缩线。
 *
 * ## 做法
 *
 * 在 `tools/post-execute` 上对**创作会话**（`agentPreset === 'canvas'`）的单次工具结果做上限：
 * - 读文档 / 跑命令类（`read` / `grep` / `bash` / `shell` / `glob` / `ls`）：**12,000 字符**；
 * - 业务工具回执（`write_storyboard` / `web_write_shot_html` / `tts_narration` 等）：**30,000 字符**
 *   —— 留出余量，避免把 `revision=N`、阻断项清单这类回执关键行切掉；
 * - 超限时保留开头 72% + 结尾 18%，中间插入一段截断说明（原文字符数 / 省略了多少 + 按节读法）。
 *
 * 判定与字符串处理都是纯函数（`shrinkToolResult`），接线只在 `bash-command-policy.ts`
 * 的 `tools/post-execute` 一处（与源码禁读守卫、阶段预算同层）。非创作会话零行为变化。
 */
import type { ContentBlock } from '@deepseek-ai/dsh-llm'

/** 读文档 / 命令类工具结果的单次上限（字符）。 */
export const READ_LIKE_RESULT_LIMIT = 12_000
/** 业务工具回执的单次上限（字符）：留余量，避免切掉 revision / 阻断项。 */
export const TOOL_RESULT_LIMIT = 30_000

const HEAD_RATIO = 0.72
const TAIL_RATIO = 0.18

/** 读文档 / 命令类工具名（与上游原生工具 + shell 别名对齐）。 */
const READ_LIKE_TOOLS = new Set(['read', 'grep', 'glob', 'ls', 'bash', 'shell'])

/** 截断说明里固定写明的读法（模型下次就能自己按节读，而不是再通读一遍）。 */
export const SECTION_READ_HINT =
  '按节读：先 grep 标题行拿到行号，再用 read 的 offset / limit 只读那一节（单次 ≤200 行且 ≤12,000 字符）；'
  + '不要整篇通读，也不要因为中间被截断去读插件源码。'

export interface ShrinkResult {
  /** 处理后的内容块（未截断时与入参同一引用）。 */
  readonly content: ContentBlock[]
  readonly truncated: boolean
  readonly originalChars: number
  readonly keptChars: number
}

/** 该工具单次结果的上限（字符）：读文档类 12k，业务回执 30k。 */
export function limitForTool(name: string): number {
  return READ_LIKE_TOOLS.has(name) ? READ_LIKE_RESULT_LIMIT : TOOL_RESULT_LIMIT
}

function textOf(block: ContentBlock): string | undefined {
  if (block.type !== 'text') return undefined
  const text = (block as { text?: unknown }).text
  return typeof text === 'string' ? text : undefined
}

function omittedNote(toolName: string, originalChars: number, headChars: number, tailChars: number): string {
  const omitted = originalChars - headChars - tailChars
  return [
    `\n\n⚠️ [canvas-studio] 工具结果过长已截断（${toolName}）：原文 ${originalChars} 字符，`,
    `保留开头 ${headChars} + 结尾 ${tailChars} 字符，中间省略 ${omitted} 字符。`,
    SECTION_READ_HINT,
    '\n\n',
  ].join('')
}

/**
 * 按上限收缩一次工具结果（纯函数，可单测）。
 *
 * - 文本总量 ≤ 上限 ⇒ 原样返回（`truncated:false`，`content` 保持同一引用）；
 * - 超限 ⇒ 文本块合并后取头尾、中间插截断说明；非文本块（图片等）原样保留，
 *   文本块放在原第一处文本块的位置，其余文本块被并入头/尾切片。
 */
export function shrinkToolResult(
  toolName: string,
  content: readonly ContentBlock[],
  limit: number = limitForTool(toolName),
): ShrinkResult {
  const texts = content.map(textOf)
  const totalChars = texts.reduce<number>((sum, text) => sum + (text === undefined ? 0 : text.length), 0)
  if (totalChars <= limit) {
    return { content: content as ContentBlock[], truncated: false, originalChars: totalChars, keptChars: totalChars }
  }

  const headChars = Math.max(1, Math.floor(limit * HEAD_RATIO))
  const tailChars = Math.max(1, Math.floor(limit * TAIL_RATIO))
  const joined = texts.filter((text): text is string => text !== undefined).join('')
  const head = joined.slice(0, headChars)
  const tail = joined.slice(Math.max(0, joined.length - tailChars))
  const keptChars = head.length + tail.length

  const headBlock: ContentBlock = { type: 'text', text: head }
  const noteBlock: ContentBlock = { type: 'text', text: omittedNote(toolName, totalChars, head.length, tail.length) }
  const tailBlock: ContentBlock = { type: 'text', text: tail }

  const output: ContentBlock[] = []
  let textPlaced = false
  for (const block of content) {
    if (textOf(block) === undefined) {
      output.push(block)
      continue
    }
    if (!textPlaced) {
      output.push(headBlock, noteBlock, tailBlock)
      textPlaced = true
    }
  }
  return { content: output, truncated: true, originalChars: totalChars, keptChars }
}
