/**
 * REQ-042 阶段 4（CV-517）：ComposeTrace —— 发送全文与来源键的**唯一只读投影**。
 *
 * `generate.ts` 视频车道发送侧是「spec 优先组装 → composeImagePrompt 前缀注入」：
 * ```
 * sendPrompt = hasPromptSpecSegments(spec) ? composeVideoPrompt(spec) : params.prompt
 * request.prompt = composeImagePrompt({ ...params, prompt: sendPrompt })
 * ```
 * 客户端要显示「最终提示词」，必须复用同一份纯函数链，而不是自己照着拼一遍
 * ——U1（CV-513）已经证明「预览漏一个前缀」就会误导用户。本模块把这条链收口
 * 成一处，host 与 client 都从这里取，顺带给出每个前缀的**来源键**标注。
 *
 * 纯模块：无 fs / 无 React / 无运行时依赖，浏览器与 Node 都能 import。
 */
import { composeVideoPrompt, hasPromptSpecSegments, type VideoPromptSpec } from './prompt-spec.js'
import { composeImagePrompt, type PromptInjection } from './prompt-injection.js'

/** 一条「来源键 → 值」的展示项（UI 只渲染，不做二次拼装）。 */
export interface ComposeTraceEntry {
  readonly key: string
  readonly label: string
  readonly value: string
}

/** 发送全文的只读投影。 */
export interface ComposeTrace {
  /** 注入前缀后的**发送全文**，逐字节等于后端收到的 prompt。 */
  readonly text: string
  /** 注入前的正文（spec 组装结果或 prompt 原文）。 */
  readonly body: string
  /** 各来源键；顺序 = 注入顺序（节奏 → 摄像机 → 风格 → 正文）。 */
  readonly entries: readonly ComposeTraceEntry[]
  /** 正文是否来自 PromptSpec 快照（旧节点 / 手搭 spec 为 false）。 */
  readonly fromSpec: boolean
}

/**
 * 计算 ComposeTrace。
 *
 * 与 `generate.ts` 的 sendPrompt 用**同一个判据**（`hasPromptSpecSegments`）和
 * 同一个组装函数（`composeVideoPrompt`）；注入复用 `composeImagePrompt`。
 * 任何一边的判据改了，另一边跟着变 —— 不存在「预览一套、实发另一套」。
 *
 * REQ-043（CV-519）：`retirePrefixes` 由调用方用 `isBriefDrivenParams` 算出并透传
 * 到 `composeImagePrompt`；退场时前缀条目**不再列进 `entries`**（列了就是撒谎：
 * 那些前缀根本没进发送文本）。两个来源键仍保留在返回值里，UI 需要时可自行标注
 * 「已并入正文」。
 */
export function composeTrace(params: PromptInjection & { promptSpec?: VideoPromptSpec }): ComposeTrace {
  const fromSpec = params.promptSpec !== undefined && hasPromptSpecSegments(params.promptSpec)
  const body = fromSpec ? composeVideoPrompt(params.promptSpec as VideoPromptSpec) : params.prompt
  const retired = params.retirePrefixes === true
  const text = composeImagePrompt({ ...params, prompt: body })
  const entries: ComposeTraceEntry[] = []
  if (!retired) {
    if (typeof params.pacingPrefix === 'string' && params.pacingPrefix.trim() !== '') {
      entries.push({ key: 'pacingPrefix', label: '节奏前缀', value: params.pacingPrefix })
    }
    if (typeof params.cameraPrefix === 'string' && params.cameraPrefix.trim() !== '') {
      entries.push({ key: 'cameraPrefix', label: '摄像机前缀', value: params.cameraPrefix })
    }
    if (typeof params.stylePrefix === 'string' && params.stylePrefix.trim() !== '') {
      entries.push({ key: 'stylePrefix', label: '风格前缀', value: params.stylePrefix })
    }
  }
  entries.push({
    key: fromSpec ? 'promptSpec' : 'prompt',
    label: fromSpec ? '六段式正文（来自 PromptSpec）' : '你的提示词',
    value: body,
  })
  return { text, body, entries, fromSpec }
}

// ── i18n（P6c）：中文 label 保留为真值；展示层按当前语言取英文 ──

const COMPOSE_TRACE_LABEL_EN: Readonly<Record<string, string>> = {
  pacingPrefix: 'Pacing prefix',
  cameraPrefix: 'Camera prefix',
  stylePrefix: 'Style prefix',
  promptSpec: 'Six-part body (from PromptSpec)',
  prompt: 'Your prompt',
}

/** 来源条目标题（按语言）；表外 key 回退中文 label。 */
export function composeTraceLabelOf(entry: Pick<ComposeTraceEntry, 'key' | 'label'>, lang: string): string {
  if (lang !== 'en') return entry.label
  return COMPOSE_TRACE_LABEL_EN[entry.key] ?? entry.label
}
