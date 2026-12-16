/**
 * Canvas Studio 工具边界：结构化错误出口（**Host 侧**）。
 *
 * 为什么需要这一层：框架的工具运行时把「`execute` 抛出的异常」转成工具结果时，
 * 只对 `HarnessError` 记录结构化 `{ name, code }`（`core/tools` 的 `errorInfo()`），
 * 其余一律只剩 `message` 字符串。而本项目里 canvas-studio 与桌面宿主各自装有一份
 * `@deepseek-ai/dsh-llm` 的**实体副本**（非软链，见 `node_modules` 布局）⇒ 跨副本
 * `instanceof HarnessError` 恒为 `false`，**继承 `HarnessError` 这条路不可靠**。
 *
 * 因此改走框架公开的中间件：本模块在工具结果上补 `error.info = { name, code }`。
 * 框架会把它原样透传进 `tool/result` 会话事件的 `data.error`
 * （`agent-loop` 的 `tool-calls.ts` 取 `result.error.info`），客户端据此按码路由
 * （D2 节点错误态 / D3 面板 / D4 toast），不再解析字符串。
 *
 * 分工（两半都必须有）：
 *  - {@link wrapStudioToolDefinition}：包住 `execute`，异常统一过 error-system 归类，
 *    把「本次调用对应的错误码」暂存起来 —— 中间件**看不到原始异常**（框架已经把它
 *    降级成结果了），只能靠暂存传递。它同时是 **CV-235 入参占位守卫**的挂载点
 *    （`execute` 之前先拦占位值 ⇒ 零副作用拒收；详见 `param-guard.ts`）。
 *  - {@link registerStudioToolErrorBoundary}：`tools/execute` 中间件，取出暂存的码，
 *    写进结果的 `error.info`。
 *
 * 参考实现：`deepseek-harness/packages/guard/timeout-policy`（同一个注入点的官方用法）。
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecutionResult, ToolExecutionSuccess } from '@deepseek-ai/dsh-tools'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { asCanvasError, isAbortCause, isDevMode, isStudioErrorCode, makeCanvasError, routeError, CanvasStudioError } from './error-system.js'
import { assertNoPlaceholderParams, withPlaceholderParamRule } from './param-guard.js'
import { assertRequiredToolParams } from './tool-required-params.js'
import { assertBillableBalance, isBillingTool } from './billing-gate.js'
import { commitProbeBudget, guardProbeBudget } from './render-probe-budget.js'
import { noteIntentCard, noteScaffold, noteStoryboard, specGateSnapshot, intentRouteOfArgs } from './spec-gate.js'
import { noteRemotionSeen, noteShotRoute, remotionSeenOf, shotRouteOf } from './web-native/route-ledger.js'
import { throwError } from './error-system.js'
import { assertKnownToolParams, type ToolShapeForParams } from './tool-unknown-params.js'
import './errors/catalog.js'

/** 结构化错误在工具结果 `error.info` 里的 `name`（客户端据此认出码来自本系统）。 */
export const STUDIO_ERROR_INFO_NAME = 'CanvasStudioError'

/** 一次工具失败暂存下来的信息（供中间件落日志 + 注入错误码）。 */
export interface PendingFailure {
  /** 已登记的错误码，形如 `CS-NET-009`。 */
  code: string
  /** 排障细节（stack / 内网地址 / provider 原始响应），**只进日志**。 */
  devDetail: string
}

/**
 * 「工具体抛错」→「中间件注入」之间的传递通道。
 * 两端拿到的是**同一个 `exec` 对象**（框架把同一个上下文同时交给二者），故用它做键；
 * `WeakMap` 保证随 exec 一起回收，不累积。
 */
const PENDING = new WeakMap<object, PendingFailure>()

/**
 * 经 {@link wrapStudioToolDefinition} 包装过的工具名（= 本插件的全部工具）。
 *
 * 为什么需要它：里程碑时钟要挂在**每一次 canvas 工具返回**上，而 `tools/execute`
 * 中间件对所有工具（含 dsh 自带）都会触发。没有这份名单，桌面端的 `bash` / `read`
 * 也会被贴上本项目的进度行 —— 那既误导又越界。
 */
const STUDIO_TOOL_NAMES = new Set<string>()

/** 时钟上下文：中间件能拿到的全部事实（工具名 + 会话工作区）。 */
export interface StudioToolClockContext {
  /** 工具名（含 dsh 自带工具：`bash` / `read` / `write` …）。 */
  name: string
  cwd: string | undefined
  /** 解析后的参数（形状未知 —— 只有工具自己拥有 schema，提供者按需探测）。 */
  args: unknown
  /** 本次调用是否失败。 */
  isError: boolean
  /** 是否本插件自己的工具（`STUDIO_TOOL_NAMES`）。 */
  studio: boolean
}

/**
 * 里程碑行提供者：返回要追加到结果末尾的一行（可含换行）；空串 / null 表示不追加。
 *
 * **对所有工具都会被调用**（不只本插件工具）—— 空转的燃料恰恰是 dsh 自带的
 * `bash` / `read`，只挂本插件工具等于在最需要它的时刻看不见（见 `milestone-guard.ts`）。
 * 由提供者自己决定「这个工具名要不要说话」。
 */
export type StudioToolClock = (context: StudioToolClockContext) => Promise<string | null>

/**
 * 把时钟行追加到成功结果的末尾（纯函数，便于单测）。
 *
 * **两种形态都要认** —— 这是 2026-11-27 超级月亮会话「故事板已落盘却报内部错误」的根因：
 * - **框架形态** `{isError:false, content:ContentBlock[]}`：`tools/execute` 中间件拿到的那层
 *   （`registerStudioToolErrorBoundary` 第 309 行）；
 * - **canonical 形态**：工具 `execute` 的返回值，形状由各工具自己的 `output.schema` 决定
 *   （本项目绝大多数是 `{text:string}`，由 `output.render: renderTextResult` 渲染成 content）。
 *   闸门提示走的就是这条（第 249 行）。
 *
 * 旧实现无条件展开 `result.content`。canonical 形态没有 `content` 字段 ⇒ `[...undefined]`
 * 抛 `TypeError: result.content is not iterable`，被外层 catch 收敛成 `CS-UNC-000`。
 * 触发条件恰好是「auto 模式 + 首次 `write_storyboard` 未先调意图卡」——
 * `guardSpecGate` 此时返回非空 gateNote（放手跑自动确认），于是**每一次放手跑第一次写故事板
 * 都会炸**，而那时故事板早已落盘、自动落地也已完成。
 *
 * 危害不是少一行提示，而是把一次已成功（且已落地）的操作报成失败：模型据此重试，
 * 再被「已落地不许整体重写」拒一次 = 双重惩罚。因此这里的原则是
 * **宁可少一行提示，也绝不能把成功变失败**：认不出的形态原样返回。
 */
export function appendClockLine(result: ToolExecutionSuccess, line: string): ToolExecutionSuccess {
  const block: ContentBlock = { type: 'text', text: line }
  if (Array.isArray(result.content)) return { ...result, content: [...result.content, block] }
  // canonical 形态：只有带 `text` 的工具能承接；其余（图表/结构化产物）不动它。
  const canonical = result as unknown as { text?: unknown }
  if (typeof canonical.text === 'string') {
    return {
      ...(result as unknown as Record<string, unknown>),
      text: canonical.text === '' ? line : `${canonical.text}\n${line}`,
    } as unknown as ToolExecutionSuccess
  }
  return result
}

/**
 * 框架 `defineTool` 的 schema 校验异常（`@deepseek-ai/dsh-tools` 的 `ToolArgsError`）。
 *
 * 必须按结构判（`name` / `code` + message 前缀），不能 `instanceof`：canvas-studio 与
 * 宿主各有一份 `@deepseek-ai/dsh-llm` 实体副本，跨副本 `instanceof HarnessError` 恒假。
 * 2026-12-16 隆兴寺会话（session-077ac5a7）实证：`dataJson` 传成 JSON 字符串被框架
 * 校验抛 `ToolArgsError`，旧实现落进 `CS-UNC-000`「内部错误，请重试」——模型看不到
 * 字段名与期望类型，原地重试 9 次耗尽 S2 额度、零镜产出。
 */
export function isFrameworkToolArgsError(cause: unknown): cause is Error & { violations?: unknown } {
  if (typeof cause !== 'object' || cause === null) return false
  const entry = cause as { name?: unknown; code?: unknown; message?: unknown }
  if (entry.name === 'ToolArgsError') return true
  return entry.code === 'INVALID_ARGS'
    && typeof entry.message === 'string'
    && entry.message.startsWith('invalid arguments')
}

/**
 * 归类一次工具失败：统一收敛为 `CanvasStudioError`、暂存错误码、返回**可直接抛出**的
 * 错误实例。
 *
 * 关键点：返回的实例其 `message` 就是 `userMessage`（已脱敏、无内网地址 / stack /
 * provider blob），框架的 `errorMessage()` 会把它写进模型可见的 `Error: <message>`。
 * `devMessage` 永远留在本进程日志里，绝不跨进程。
 */
export function recordStudioToolFailure(cause: unknown, exec: unknown): unknown {
  // P0（2026-12-16 隆兴寺会话）：框架 schema 校验拒收必须独立归类并把真实字段错误
  // 原文交给模型（CS-PARAM-003），不能落 CS-UNC-000「内部错误」让模型原地重试。
  if (isFrameworkToolArgsError(cause)) {
    const detail = typeof cause.message === 'string' ? cause.message : 'invalid arguments'
    const err = makeCanvasError('CS-PARAM-003', { detail }) as CanvasStudioError
    if (typeof exec === 'object' && exec !== null) {
      PENDING.set(exec, {
        code: err.code,
        devDetail: cause instanceof Error ? (cause.stack ?? cause.message) : detail,
      })
    }
    return err
  }
  // S2（2026-11-28 超级月亮会话）：用户打断 ≠ 内部错误。裸 AbortError / signal.aborted
  // 在此归类为 CS-USER-ABORT（「已按用户打断取消…不要重试」），不再落 CS-UNC-000 把
  // 用户自己的打断报成故障、诱导模型重试一个刚被取消的操作（意图卡被打断 6 分钟后
  // 报「内部错误，请重试或联系开发」走的就是这条误归类路径）。
  // P2-3（2026-11-28 第二轮 review）：**已分类错误豁免**——signal.aborted 窗口内
  // 浮出的 CanvasStudioError（CS-BILL-001 / CS-PARAM-001…）是真实裁决，不能被改写成
  // 「这不是故障，不要重试」；真 bug 也不该被吞成「已取消」。豁免后走原归类路径。
  if (!isCanvasStudioErrorLike(cause) && isAbortCause(cause, abortSignalOf(exec))) {
    const err = makeCanvasError('CS-USER-ABORT', {
      detail: cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause),
    }) as CanvasStudioError
    if (typeof exec === 'object' && exec !== null) {
      PENDING.set(exec, { code: err.code, devDetail: err.devMessage ?? err.message })
    }
    return err
  }
  const err = asCanvasError(cause)
  const action = routeError(err, { devMode: isDevMode() })
  const devDetail = action.kind === 'surface'
    ? `${action.message}${action.recoveryHint === undefined ? '' : `（${action.recoveryHint}）`}`
    : action.dev
  if (typeof exec === 'object' && exec !== null) {
    PENDING.set(exec, { code: err.code, devDetail })
  }
  return err
}

/** 取执行体的中止信号（打断归类用）；exec 形态不符合预期时返回 undefined（fail-open 走原归类）。 */
function abortSignalOf(exec: unknown): { aborted?: boolean } | undefined {
  return (exec as { signal?: { aborted?: boolean } } | null | undefined)?.signal
}

/** 已分类错误判定：CanvasStudioError 实例或带本系统错误码的对象（打断归类豁免它们）。 */
function isCanvasStudioErrorLike(cause: unknown): boolean {
  return cause instanceof CanvasStudioError
    || isStudioErrorCode((cause as { code?: unknown } | null | undefined)?.code)
}

/**
 * 探针预算的隔离键：会话 id。
 *
 * 为什么不复用 `args.projectId`：`render_composition` 的契约明确要求**不要传**
 * projectId（「省略即当前项目」，见工具描述第 ④ 条），于是旧实现永远落进同一个
 * 全局桶，跨会话串额度（2026-11-06 A/B 实测：上条会话剩余的批注额度把新会话的
 * **第一次** spotFrames 卡死，全程零探针）。会话 id 与工具内部解析项目用的
 * `exec.agent.session.header.cwd` 同属一个 header，框架保证存在；取不到就返回
 * undefined，由预算模块退回 `args.projectId` / 兜底桶。
 */
export function sessionKeyOf(exec: unknown): string | undefined {
  const agent = (exec as { agent?: { session?: { header?: { id?: unknown } } } } | null)?.agent
  const id = agent?.session?.header?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

/**
 * spec 编排闸（批 2-1.2 / 2.1，状态机在 spec-gate.ts）：
 * - `write_storyboard`：意图卡未见 ⇒ 拒收（auto 模式下 confirm_intent_card 不弹卡不等待，
 *   调用零成本 —— 会话 19 的 0 次调用是模型跳过，不是模式限制）；
 * - `render_composition`：故事板已落地时，intent / scaffold 缺一即拒（会话 19 手搓 spec
 *   68 步零产出的直接解）。storyboard 未落地（无故事板流 / 进程重启丢状态）一律放行，
 *   手写 manifest 由 `meta.generatedBy` 标记的观察期 warning 兜底观测。
 * 其余工具不设闸。
 */
/**
 * RQ-R8/E1：放手跑（auto）判定器，由宿主在装配期注入（闭包 registry —— 边界层不依赖它）。
 * null = 未注入（fail-safe 回拒收路径，闸行为与改动前一致）。
 */
let specGateAutoResolver: ((exec: unknown) => Promise<boolean>) | null = null

export function setSpecGateAutoResolver(fn: (exec: unknown) => Promise<boolean>): void {
  specGateAutoResolver = fn
}

async function isAutoMode(exec: unknown): Promise<boolean> {
  if (specGateAutoResolver === null) return false
  try {
    return await specGateAutoResolver(exec)
  } catch {
    return false
  }
}

export async function guardSpecGate(toolName: string, sessionKey?: string, exec?: unknown, args?: unknown): Promise<string | null> {
  // `let` 而不是 `const`：自动确认 intent 之后**必须重取快照**，否则下面的拒收文案
  // 会用确认前的 `missing`（本该报 scaffold 缺项，却报成 intent —— 实测红过一次）。
  let gate = specGateSnapshot(sessionKey)
  // CV-500 B1-1：路线锁。**只锁「整片已声明」的两条路**，不做任何逐镜一刀切
  // —— `routing.ts` 的 `MIX_RULE` 明确同片允许逐镜混排，混排片必须放行。
  const routeNote = guardRouteLock(toolName, sessionKey, gate.route)
  if (routeNote.reject !== undefined) {
    throwError('CS-AGENT-FIX', { message: routeNote.reject })
  }
  if (routeNote.note !== undefined) return routeNote.note
  // CV-500 B1-3：按镜台账只做定向提醒（fail-open），绝不因为台账缺失去拒渲染。
  const ledgerNote = guardShotRouteLedger(toolName, sessionKey, args)
  if (ledgerNote !== null) return ledgerNote
  if (toolName !== 'write_storyboard' && toolName !== 'render_composition') return null
  if (toolName === 'write_storyboard' && !gate.intentCardSeen) {
    if (await isAutoMode(exec)) {
      noteIntentCard(sessionKey)
      return '放手跑：意图卡按默认值自动确认（流程门自动放行，未打断用户）。'
    }
    throwError('CS-AGENT-FIX', {
      message: '先调 `confirm_intent_card` 核对本次制作的意图与假设（放手跑下不弹卡、不等待，直接返回按默认值组装的卡），再 `write_storyboard`。',
    })
  }
  if (toolName === 'render_composition' && !gate.renderAllowed) {
    if (gate.missing === 'intent' && await isAutoMode(exec)) {
      noteIntentCard(sessionKey)
      gate = specGateSnapshot(sessionKey)
      if (gate.renderAllowed) return '放手跑：意图卡按默认值自动确认（流程门自动放行）。'
    }
    throwError('CS-AGENT-FIX', {
      message: gate.missing === 'intent'
        ? '先调 `confirm_intent_card` 核对意图（放手跑下不弹卡不等待），再 `write_storyboard` → `scaffold_manifest` → 渲染。'
        : '先 `scaffold_manifest` 出骨架（M1：落地后 20 分钟内首片），把内容表填进 `build/manifest-spec.json` 跑 builder 生成 `build/manifest.json`，再渲染。**不要手写 manifest**——会绕过 builder 字段契约（四季片复盘 P-06）。若你只是想把**已经存在的现成产物**（上一轮合成好的 mp4 / 手写脚本产出的文件）挂到画布上给用户看，**不要**再走 manifest 这条路：用 `attach_canvas_asset`（本地路径 → 画布节点），它经画布唯一写口落盘；更不要手改 `canvas.json` 绕过合并保护。',
    })
  }
  return null
}

/**
 * CS-GEN-210 重试护栏（2026-12-16 正定隆兴寺会话复盘）。
 *
 * 真机：DramaServer 归档失败（`result_status=failed`）后，模型无视错误文案里的
 * 「请勿重复生成以免二次扣费」，20:24–20:37 连续重试 6 次（tts_narration / tts_voiceover ×2 /
 * music_generation ×2），每次都「生成成功但结果文件准备失败」—— 生成成功即结算，重试
 * 就是可能再扣一次积分。文案劝不住，所以改成**机械拒收**：同会话同类生成工具失败后
 * 冷却 {@link GEN210_COOLDOWN_MS}，期间同类调用直接在 execute 之前拒掉（零副作用、
 * 不扣阶段预算），回执明确写「后端归档故障 + 不要重复生成 + 给用户选择」。
 *
 * 冷却按「族」算而不是按工具名：`tts_narration` 失败后模型紧接着改调 `tts_voiceover`
 * 仍是同一个后端归档链路（真机 20:24:27 → 20:24:56 就是这么干的）。
 */
export const GEN210_COOLDOWN_MS = 10 * 60_000

const GEN210_COOLDOWN = new Map<string, { until: number; tool: string }>()

/** 生成工具族：同类共享冷却（同一个后端链路）。 */
export function generationFamilyOf(toolName: string): string | undefined {
  if (toolName === 'tts_narration' || toolName === 'tts_voiceover') return 'tts'
  if (toolName === 'music_generation') return 'music'
  if (toolName === 'image_generate' || toolName === 'image_generate_withtxt') return 'image'
  if (toolName === 'character_sheet' || toolName === 'character_generate') return 'character'
  if (toolName === 'video_generate' || toolName === 'video_composite' || toolName === 'video_rerender') return 'video'
  return undefined
}

function gen210Key(sessionKey: string | undefined, family: string): string {
  return `${sessionKey === undefined || sessionKey === '' ? '_current' : sessionKey}::${family}`
}

/** 记一次 CS-GEN-210（由 wrapStudioToolDefinition 的 catch 调用）。 */
export function noteGen210Failure(toolName: string, sessionKey: string | undefined, error: unknown): void {
  const code = (error as { code?: unknown } | null | undefined)?.code
  if (code !== 'CS-GEN-210') return
  const family = generationFamilyOf(toolName)
  if (family === undefined) return
  if (GEN210_COOLDOWN.size > 500) {
    const now = Date.now()
    for (const [key, entry] of GEN210_COOLDOWN) if (entry.until <= now) GEN210_COOLDOWN.delete(key)
  }
  GEN210_COOLDOWN.set(gen210Key(sessionKey, family), { until: Date.now() + GEN210_COOLDOWN_MS, tool: toolName })
}

/** 测试辅助：清空冷却表。 */
export function resetGen210CooldownForTests(): void {
  GEN210_COOLDOWN.clear()
}

/** 冷却期内同类生成工具在 execute 之前拒收（返回回执文案；不在冷却期返回 null）。 */
export function guardGenerationRetry(toolName: string, sessionKey: string | undefined): string | null {
  const family = generationFamilyOf(toolName)
  if (family === undefined) return null
  const key = gen210Key(sessionKey, family)
  const entry = GEN210_COOLDOWN.get(key)
  if (entry === undefined) return null
  const remainMs = entry.until - Date.now()
  if (remainMs <= 0) {
    GEN210_COOLDOWN.delete(key)
    return null
  }
  const remainSec = Math.ceil(remainMs / 1000)
  return `⛔ 同类生成工具（${entry.tool}）刚刚遇到后端归档失败（CS-GEN-210：生成成功但结果文件准备失败）。`
    + `**本次调用已拒收（零副作用、未发起生成），不要重复生成以免二次扣费**；冷却还剩 ${String(remainSec)}s。`
    + '已成功的生成不会因重试变可用；如确需继续，先调 `ask_user_choice` 向用户说明后端故障并让用户选'
    + '（稍后再试 / 用本地替代方案 / 按现有素材交付），不要自行换参数或换同类工具反复试。'
}

/**
 * 路线锁的判据（纯函数形态，便于单测与复用）。
 *
 * 返回 `reject`（要抛的文案）或 `note`（要追加到回执的一行，不阻断），两者互斥；
 * 都不成立时返回空对象 = 走原流程。`route === undefined` ⇒ 全空（fail-open，老行为）。
 *
 * 关键设计：`route === 'web-native'` 时 `scaffold_manifest` 也拒 —— 手写 manifest 的
 * 返工正是从「先 scaffold 出一份骨架看看」开始的（真机 S63）。拒收回执里必须给
 * 三条真实存在的出口与一条「确实要混排怎么办」，否则模型只会改道去猜。
 */
function guardRouteLock(
  toolName: string,
  sessionKey: string | undefined,
  route: 'web-native' | 'remotion' | 'mixed' | 'canvas' | undefined,
): { reject?: string; note?: string } {
  if (route === undefined) return {}
  if (route === 'web-native') {
    if (toolName === 'scaffold_manifest') {
      return {
        reject: '这一片意图卡已判定 **web-native 路线**（逐镜 HTML），不走 Remotion manifest，因此不建 `build/manifest.json` 骨架。'
          + '正路：`web_write_shot_html({ shotId, html, dataJson, shotSeconds })` 写镜 → '
          + '`web_render_shot({ shotId })` 出片 → `web_render_timeline({ shotIds })` 拼片并交付。'
          + '若你确实需要**混排**（部分镜走 Remotion manifest），只重调 `confirm_intent_card` 提交**一个** `route` 字段并传 `route: "mixed"`，'
          + '不要把原卡全字段再发一遍；已经写好的 HTML 镜不会丢。',
      }
    }
    if (toolName === 'render_composition') {
      return {
        reject: '这一片意图卡已判定 **web-native 路线**，`render_composition`（渲 manifest）不是它的出口。'
          + '正路：`web_write_shot_html` 写镜 → `web_render_shot` 逐镜出片 → `web_render_timeline` 拼片（顺序即成片顺序）。'
          + '混排片（一镜 HTML、一镜 manifest）只重调 `confirm_intent_card` 提交**一个** `route` 字段并传 `route: "mixed"`；'
          + '纯 manifest 片只改这个字段传 `route: "remotion"`。不要重发整张意图卡，也不要为了绕过本闸去手写 `build/manifest.json`。',
      }
    }
    return {}
  }
  // remotion：manifest 侧放行；web 侧的拼片工具只提醒（它只做 concat -c copy，不认 Remotion 产物）。
  if (route === 'remotion' && toolName === 'web_render_timeline') {
    return {
      note: '⚠ 意图卡路线是 **Remotion**，但本步用了 `web_render_timeline`（只接纯 web-native 镜）。'
        + '整片收口请用 `render_composition`；`web_render_timeline` 只在「这几镜确实都是 HTML 镜」时才合适。',
    }
  }
  // canvas（生成路线 / H3 逐镜视频）：web-native 工具拒收并给出改道路径。
  // 正定隆兴寺会话（2026-12-16）就是意图卡填了「canvas（生成路线：H3…）」，
  // 旧解析器认不出 ⇒ fail-open ⇒ 整片按生成路线跑、用户要的逐镜 HTML 一镜没做。
  if (route === 'canvas') {
    if (toolName === 'web_write_shot_html' || toolName === 'web_render_shot' || toolName === 'web_render_timeline') {
      return {
        reject: '这一片意图卡已锁定 **生成路线（canvas / H3）**，不走逐镜 HTML（web-native）。'
          + '正路：逐镜 `image_generate` / `video_generate` / `video_composite` 生成 → `compose_video` 拼片交付；'
          + '若你确实要逐镜 HTML（或 HTML + 生成混排），只重调 `confirm_intent_card` 提交**一个** `route` 字段'
          + '并传 `route: "web-native"`（或 `"mixed"`），不要把原卡全字段再发一遍。',
      }
    }
    return {}
  }
  // mixed：两侧都放行（保留原 intent/scaffold 闸）。
  void sessionKey
  return {}
}

/** 成功返回后置位（顺序闸：见一次成功即置位、永不清零）。 */
function commitSpecGate(toolName: string, sessionKey?: string, args?: unknown): void {
  if (toolName === 'confirm_intent_card') noteIntentCard(sessionKey, intentRouteOfArgs(args))
  else if (toolName === 'write_storyboard') noteStoryboard(sessionKey)
  else if (toolName === 'scaffold_manifest') noteScaffold(sessionKey)
}

/**
 * 按镜路线台账的**唯一写入点**（成功后置位）。
 *
 * 为什么写在边界而不写在各工具里：这是所有工具的唯一入口，写点只有一处，
 * 工具文件不必知道台账存在；漏接也只有一个地方会漏（测试直接打这一层）。
 */
function commitRouteLedger(toolName: string, sessionKey?: string, args?: unknown): void {
  const shotId = (args as { shotId?: unknown } | undefined)?.shotId
  if (typeof shotId === 'string' && shotId.trim() !== '') {
    if (toolName === 'web_write_shot_html') noteShotRoute(sessionKey, shotId, 'web-native')
  }
  // `scaffold_manifest` 是项目级事实：本会话出现过 Remotion 骨架。
  if (toolName === 'scaffold_manifest') noteRemotionSeen(sessionKey)
}

/**
 * 按镜台账的**读**判据：只回一句提示，不阻断。
 *
 * 场景：本会话已走过 Remotion 骨架，而这一镜从没被 `web_write_shot_html` 写过 ——
 * 大概率是 Remotion 镜被误用 web 渲染，给它一句「该镜若属 manifest 路线请用
 * `render_composition`」。反之（该镜写过 HTML、或本会话没有 Remotion）闭嘴。
 */
function guardShotRouteLedger(toolName: string, sessionKey: string | undefined, args: unknown): string | null {
  if (toolName !== 'web_render_shot') return null
  if (!remotionSeenOf(sessionKey)) return null
  const shotId = (args as { shotId?: unknown } | undefined)?.shotId
  if (typeof shotId !== 'string' || shotId.trim() === '') return null
  if (shotRouteOf(sessionKey, shotId) !== undefined) return null
  return `⚠ 这一镜（\`${shotId.trim()}\`）没有 web-native 写入记录，而本会话已建过 Remotion 骨架`
    + '（`scaffold_manifest`）—— 若它属于 manifest 路线，请用 `render_composition` 出片；'
    + '若确实是 HTML 镜，忽略本行（本次照常渲染）。'
}

/**
 * 包住一条工具定义的 `execute`：异常不再裸穿，而是统一过错误系统后抛出。
 *
 * 做三件事，都在「所有工具的唯一入口」这一点上完成：
 * 1. **入参占位守卫（CV-235）**：`execute` **之前**先查一遍入参（见 `param-guard.ts`），
 *    命中占位值时抛 `CS-PARAM-002`。放在这里而不是各工具的 `execute` 内部，是因为
 *    这里是唯一实现点，且拒收发生在任何副作用之前（不解析项目、不落节点、不发请求）。
 * 2. **计费闸（P3 / 2026-11-27 审查 P0-1 归位）**：消耗型工具（`billing-gate.ts`
 *    白名单）在 `execute` 之前拦 G1 余额闸（CS-BILL-001），同样拒收先于副作用。
 * 3. **异常归口**：`execute` 抛出的任何异常统一收敛为 `CanvasStudioError`。
 *
 * 另外按参数分类给**有句柄入参**的工具描述追加一层占位纪律（事前提示）：错误文案只在
 * 犯错那一刻出现，模型在没犯错时也得读到「本工具不接受占位值」。判定从工具自己声明的
 * `parameters` 现算（`toolNeedsPlaceholderRule`），没有句柄入参的工具描述一个字都不动。
 *
 * `description` / `parameters` / `output` / `timeoutMs` … 其余字段原样保留，
 * 只可能给 `description` 追加那段纪律（浅拷贝安全，`defineTool` 返回的是普通对象字面量）。
 */
/**
 * CV-527：本次调用是否在执行前守卫阶段被拒收（未进入工具体 ⇒ 无副作用、不该扣阶段预算、
 * 也不该在画布上留「生成失败 · 点击重试」占位）。
 */
const PRE_GUARD_REJECTED = new WeakSet<object>()

export function wasPreGuardRejected(exec: unknown): boolean {
  return typeof exec === 'object' && exec !== null && PRE_GUARD_REJECTED.has(exec)
}

export function wrapStudioToolDefinition<T>(definition: T): T {
  const source = definition as unknown as {
    name?: unknown
    execute(args: unknown, exec: unknown): Promise<unknown>
  } & Record<string, unknown>
  const original = source.execute
  if (typeof source.name === 'string') STUDIO_TOOL_NAMES.add(source.name)
  const wrapped: Record<string, unknown> = withPlaceholderParamRule({ ...source }) as Record<string, unknown>
  wrapped.execute = async (args: unknown, exec: unknown): Promise<unknown> => {
    let enteredExecute = false
    try {
      // 复刻提效批二：**未知参数先报**（字段名错了，后面的占位/必填检查只会给出
      // 更误导的结论 ——「缺 manifestPath」其实是因为它写成了 manifestPATH）。
      // 文案里直接给合法字段清单 + 最小可用调用 + 纠错猜测 = 省掉「读源码定契约」。
      assertKnownToolParams(source as ToolShapeForParams, args)
      // CV-447（T1-A4）：阶段二轮次硬闸 —— probe:true 与 spotFrames 共用 3 次预算，
      // 成片后只放行 1 次批注（见 render-probe-budget.ts）。第三个参数是**会话键**：
      // 不传就会退回全局桶，跨会话串额度（真机事故见 render-probe-budget.ts 的 keyOf）。
      // 删掉本行即失去守卫。
      guardProbeBudget(typeof source.name === 'string' ? source.name : '', args, sessionKeyOf(exec))
      // 批 2-1.2 / 2.1：spec 编排闸 —— write_storyboard 前须见过意图卡（auto 下零成本）；
      // render_composition 前须走过 scaffold（storyboard 已落地时）。会话 19 实证：
      // 无闸时模型手搓 spec 68 步零产出。删掉本行即失去守卫（反向变异靶）。
      const gateNote = await guardSpecGate(typeof source.name === 'string' ? source.name : '', sessionKeyOf(exec), exec, args)
      assertNoPlaceholderParams(typeof source.name === 'string' ? source.name : '未知工具', args)
      // OPT-12：按工具的必填参数校验（同样零副作用，先于一切 execute 逻辑）。
      assertRequiredToolParams(typeof source.name === 'string' ? source.name : '未知工具', args)
      // P3 计费拦截（2026-11-27 审查 P0-1 归位）：G1 余额闸 —— 消耗型工具在
      // `execute` **之前**拦住「余额见底还在白跑生成」（CS-BILL-001）。放在这里
      // 而不是各生成车道内部，是因为这里是唯一实现点 —— 此前闸散在 execute 层，
      // video 车道抄漏了 G1（审查 P1-6），且两份 quote 闸可独立漂移。
      // 删掉本行即失去守卫（反向变异靶见 tests/billing-gate.test.mjs）。
      if (typeof source.name === 'string' && isBillingTool(source.name)) assertBillableBalance()
      // CS-GEN-210 重试护栏（2026-12-16）：后端归档失败的同类生成工具在冷却期内先拒收，
      // 不发起生成（零扣费风险）。删掉本行即失去守卫（反向变异靶见 tests/cs-gen-210-retry-guard.test.mjs）。
      if (typeof source.name === 'string') {
        const retryBlocked = guardGenerationRetry(source.name, sessionKeyOf(exec))
        if (retryBlocked !== null) {
          throwError('CS-AGENT-FIX', { message: retryBlocked })
        }
      }
      // 记账在**成功返回之后**：校验失败 / 宿主失联 / 用户打断都是抛错路径，
      // 一律不消耗探针额度（真机实测：3 次额度里 2 次被这两种失败吃掉，零张图）。
      // 放在这里而不是各工具内部，同样因为这是唯一实现点。
      enteredExecute = true
      const result = await original.call(source, args, exec)
      commitProbeBudget(typeof source.name === 'string' ? source.name : '', args, sessionKeyOf(exec))
      commitSpecGate(typeof source.name === 'string' ? source.name : '', sessionKeyOf(exec), args)
      commitRouteLedger(typeof source.name === 'string' ? source.name : '', sessionKeyOf(exec), args)
      // E1：auto 模式下闸自动代办时，结果尾部带一行透明说明（看不见的决定等于没做）。
      // B1-3 起回执还可能带 `⚠` 开头的定向提醒 —— 那种行自带图标，不再叠 `ℹ️`。
      if (gateNote === null) return result
      const noteLine = gateNote.startsWith('⚠') ? gateNote : `ℹ️ ${gateNote}`
      return appendClockLine(result as ToolExecutionSuccess, noteLine)
    } catch (cause) {
      if (!enteredExecute && typeof exec === 'object' && exec !== null) PRE_GUARD_REJECTED.add(exec)
      const recorded = recordStudioToolFailure(cause, exec)
      if (typeof source.name === 'string') noteGen210Failure(source.name, sessionKeyOf(exec), recorded)
      throw recorded
    }
  }
  return wrapped as T
}

/**
 * 注册工具边界中间件：给 canvas-studio 工具失败的结果补上结构化错误码。
 *
 * 只对**经 {@link wrapStudioToolDefinition} 包装过**的调用生效（没暂存记录就直接放行），
 * 因此不会碰别人注册的工具。
 */
export function registerStudioToolErrorBoundary(ctx: Context, clock?: StudioToolClock): void {
  // ⚠️ 必须挂在 **root** 上，**不能**写 `ctx.on`。
  //
  // 框架派发这个事件时用的 carrier 是 `scopeTarget(this, exec.agent)`
  // （`dsh-tools` 的 `dispatchScheduledExecution`），而 `dsh-scope` 的
  // `scopeTarget` 只放行两类监听器：
  //   1. `scopeOf(ctx) === undefined` —— 注册所在 ctx **没有** scope 标签；
  //   2. 注册所在的 scope 是派发 key（= agent scope）**本身或它的祖先**。
  // 注释原话：「events flow up the chain, never down」—— 标签在派发 key
  // **之下**的监听器一律被排除。
  //
  // canvas-studio 插件的 ctx 带自己的 scope 标签，且与 agent scope 是
  // **平级**（不是它的祖先），所以 `ctx.on` 注册的中间件**永远不会被调用**：
  // 实测命中 0 次、`data.error.info` 恒为空 ⇒ 客户端拿不到码、D2 无从按受众
  // 判断（本该只进日志的错误照样画红标）。根 ctx 没有 scope 标签，命中规则 1，
  // 因此恒被放行。回归守卫见 `tests/tool-error-boundary.test.mjs`「中间件必须
  // 能被 agent scope 的派发命中」。
  //
  // 用 `ctx.effect(...)` 包一层：`ctx.root.on` 的 disposer 属于 **root 的
  // fiber**，直接返回会随插件卸载而泄漏；交给插件自己的 effect 收集才随插件
  // 一起清理。多实例并存时会注册多个监听器，但 `takePending` 是「取一次即删」，
  // 后续监听器拿到 `undefined` 直接放行，故行为幂等、无需额外去重（用 WeakSet
  // 去重反而会在「先注册的实例先卸载」时留下无监听器的空标记）。
  ctx.effect(
    () => ctx.root.on('tools/execute', async (exec, next) => {
      const result = await next()
      const pending = takePending(exec)
      if (pending !== undefined) {
        ctx.logger.warn(`[canvas-studio][${pending.code}] ${pending.devDetail}`)
        return decorateStudioToolResult(result, pending.code)
      }
      // 里程碑时钟 + 空转告警（骨架优先出片，2026-11-05）：**每个工具**都过一遍提供者。
      //
      // 只挂本插件工具是错的：真机事故里 205 步全在读源码、一次渲染都没发起，
      // 「只挂在渲染返回上」的提示恰好在最需要它的时刻看不见。于是判定权下放给
      // 提供者（`index.ts`）—— 它知道哪个工具名该说什么、什么时候闭嘴。
      // 失败不追加 —— 报错本身已足够吸引注意，再叠一行只是噪声。
      if (clock !== undefined && !result.isError) {
        try {
          const line = await clock({
            name: exec.name,
            cwd: exec.agent?.session.header.cwd,
            args: exec.arguments,
            isError: false,
            studio: STUDIO_TOOL_NAMES.has(exec.name),
          })
          if (line !== null && line !== '') return appendClockLine(result, line)
        } catch (cause) {
          // 时钟是辅助设施：读失败绝不影响工具本身的成功结果。
          ctx.logger.warn(`[canvas-studio] 里程碑时钟读取失败（已忽略）: ${cause instanceof Error ? cause.message : String(cause)}`)
        }
      }
      return result
    }),
    'canvas-studio: tool error boundary',
  )
}

/** 取出并清除本次调用暂存的失败信息；没暂存（或 exec 不是对象）时返回 undefined。 */
export function takePending(exec: unknown): PendingFailure | undefined {
  if (typeof exec !== 'object' || exec === null) return undefined
  const pending = PENDING.get(exec)
  if (pending === undefined) return undefined
  PENDING.delete(exec)
  return pending
}

/**
 * 纯函数：把错误码写进工具结果的 `error.info`（框架据此填 session 事件的
 * `data.error = { name, code }`）。
 *
 * 两条不写规则：
 * - 不是失败结果 → 原样返回（成功结果没有 `error` 字段）。
 * - 已经有 `info` → 原样返回。框架自己写入的结构化身份优先（`TOOL_ABORTED`
 *   用户打断 / `TOOL_TIMEOUT` 超时）：覆盖它会让客户端把「用户主动取消」误判
 *   成业务失败。
 */
export function decorateStudioToolResult(result: ToolExecutionResult, code: string): ToolExecutionResult {
  if (!result.isError) return result
  if (result.error.info !== undefined) return result
  return {
    ...result,
    error: { ...result.error, info: { name: STUDIO_ERROR_INFO_NAME, code } },
  }
}
