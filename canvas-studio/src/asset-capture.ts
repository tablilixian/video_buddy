/**
 * P4+ 画布产物捕获：conversationEvents 节点 definition 工厂（纯副作用）。
 *
 * 放在 src/ 顶层（非 src/client/）：Host 侧 tsc 会编译出 lib/asset-capture.js，
 * 供 Node 冒烟测试直连；客户端 bundle（tsdown）也引用同一份源码。本模块**只**
 * 含 dsh-llm 的 type-only 导入（Host 侧编译安全），不引入 dsh-client-runtime
 * 类型 —— 那会把客户端运行时类型图拖进 Host tsc，触发上游 .d.ts 的模块合并
 * 冲突。definition 用本地结构类型描述，注册时由结构兼容匹配框架契约。
 *
 * 接线模型：agent 调用画布三工具后，会话 surface 依次产生 tool/call 与
 * tool/result。客户端注册一个「副作用型」conversationEvents 节点 definition：
 * - match：画布工具的 tool/call（start）；任意画布工具相关的 tool/result
 *   （update）。不再要求 surfaceOp==='append'（重载幂等，重复无害）。
 * - start：记录工具名，并从 tool/call 参数抽取参考图 URL（video_generate /
 *   video_composite 的 imageUrl）；该参考图用于血缘，但血缘真正的写入由 Host
 *   在落盘时完成（见 generate.ts 的 appendCanvasNode）。
 * - update：在选中项目时调用 hooks.reloadCanvas —— 生成产物的节点由 Host 写入
 *   canvas.json（单一真相源），客户端从这里重载，彻底摆脱对「解析会话事件渲染
 *   文本里的 URL」这一脆弱路径的依赖（后端异常 / 渲染差异时不可靠）。
 * - buildViewNode：恒返回 null —— 对话里的工具卡片渲染仍由内置 tool-call
 *   节点负责，本节点不重复渲染。
 */
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { codeIsUserFacing, codeRecoverableBy, isStudioErrorCode } from './error-system.js'
import { firstText, stripToolErrorPrefix, touchedStoryboard } from './tool-result-text.js'
import type { CancelReason } from './failure-event.js'
import { isRenderSettledTool } from './render-settled-tools.js'
import './errors/catalog.js'

/** 读不出失败原因时的兜底文案（保留旧文案，避免无谓的视觉变更）。 */
export const DEFAULT_FAILURE_TEXT = '生成失败'

/**
 * CV-239：**取消类**错误码 —— 命中即移除占位节点，不标红「生成失败」。
 * - `ABORTED_BEFORE_DISPATCH`：框架在派发前中止（回合被打断时，同批排队的调用）；
 * - `TOOL_ABORTED`：框架对执行中调用的用户取消；
 * - `CS-GEN-207`：本仓统一的生成取消码（executor signal 分支 / 排队等待被取消 /
 *   dramaPost 的 abort 归一，见 errors/catalog.ts）；
 * - `CS-USER-ABORT`：`tool-error-boundary.ts` 对「用户在回合内打断」的归类
 *   （文案是「已按用户打断取消…不要重试」）。CV-505 P0-6：漏了它 ⇒ 用户按一次
 *   停止就在画布上留一堆红卡，而动作条还会说「有 N 处需要你处理」。
 */
export const CANCELLED_ERROR_CODES: ReadonlySet<string> = new Set([
  'ABORTED_BEFORE_DISPATCH',
  'TOOL_ABORTED',
  'CS-GEN-207',
  'CS-USER-ABORT',
])

/**
 * C-15/A-12（2026-10-02）：**预检类**错误码 —— 参数校验、IR 预检、引用/句柄解析
 * 等在**发起后端调用之前**就失败的码（文案都写明「本次调用未执行 / 没建节点」）。
 * 这类失败占位节点直接移除、不标红：失败原因已在对会话里（可行动报错），画布上
 * 留「生成失败」红卡只会越积越多（「大量生图失败节点残留」的来源），且占位是
 * 瞬态节点、reload 即清，红标没有任何可重试的落点。
 *
 * 维护规则：新增「未执行生成」语义的错误码必须同步进本集合；`CS-USER-ERR` 是
 * 通用指名道姓报错、既有预检也有执行后失败（如 cut_audio 空产物），**故意不进**。
 */
export const PRE_EXECUTION_ERROR_CODES: ReadonlySet<string> = new Set([
  'CS-USER-001',
  'CS-USER-002',
  'CS-PARAM-001',
  'CS-PARAM-002',
  'CS-H3IR-001',
  'CS-H3IR-002',
  'CS-H3IR-003',
  'CS-NODE-002',
  'CS-LIB-001',
  'CS-PROV-010',
])

/**
 * CV-505 P0-4（D2）：**无产物类**前置失败 —— 请求在派发前就被挡住（余额闸、
 * 计价硬闸、供应商未装配），本次调用**不可能**产出任何东西。
 *
 * 与 `PRE_EXECUTION_ERROR_CODES` **语义不同、判据也不同，故意分两个集合**：
 * - 预检类是「参数 / 引用不对」，失败原因已在会话里说清，画布无需留痕；
 * - 无产物流是「条件不满足」，用户在会话外要做的动作是**去充值 / 去设置**，
 *   所以撤卡之后必须由轮末动作条接手（`turn-notice` 的 `billing` / `settings`），
 *   否则撤了卡就等于把这条失败彻底吞掉。D8 的埋点要用 `reason=no-artifact` 与
 *   `reason=pre-execution` 分开统计（「哪类拦截最常发生」直接决定优先级）。
 *
 * 白名单口径：**只收「派发前拦住、必然无产物」的币/配置码**。`CS-PROV-001`
 * 不在此列（`recoverability: fatal` ⇒ 已被 F1 的「恢复者不是用户」闸撤掉）。
 */
export const NO_ARTIFACT_ERROR_CODES: ReadonlySet<string> = new Set([
  'CS-BILL-001',
  'CS-BILL-002',
  'CS-PROV-011',
  'CS-PROV-012',
])

/**
 * 画布媒体工具名 → 产物类型。
 *
 * ⚠️ **这是「工具能否上画布」的唯一白名单**：不在表里的工具，`tool/call` 不会
 * 产生 start，于是它的 `tool/result` 在 conversationEvents 里找不到挂载点，
 * `reloadCanvas` 永不触发 —— **产物已经落盘，画布却要切窗口才刷新**。
 * 新增任何「会 appendCanvasNode 的工具」必须同时在此登记（CV-130 就踩过
 * music_generation 漏登记的坑），`tests/asset-capture.test.mjs` 有对应用例。
 */
export const STUDIO_TOOL_KINDS: Readonly<Record<string, 'image' | 'video' | 'audio'>> = {
  image_generate: 'image',
  image_generate_withtxt: 'image',
  character_generate: 'image',
  character_sheet: 'image',
  video_generate: 'video',
  video_composite: 'video',
  compose_video: 'video',
  // REQ-034 · B3：代码驱动合成（CSR）。产物由**本端渲染进程**出片后回写宿主落盘，
  // 但结算通知仍走 tool/result → reloadCanvas，故与 compose_video 同须登记。
  render_composition: 'video',
  // REQ-041 N1（2026-11-25）：单段重渲。**必须登记**——不在表里 `tool/call` 不产生
  // start ⇒ 没有 state ⇒ `tool/result` 找不到挂载点 ⇒ ①渲染轮询不会起（宿主建的单段
  // 工单没人认领，等到超时）②结算不触发段清单刷新。它本身不落新节点，占位是
  // transient（`pending-*`），reload 即消失。
  rerender_segment: 'video',
  extract_last_frame: 'image',
  // CV-130：音频产物（txt2audio mp3）此前漏登记 → 生成后画布不刷新。
  music_generation: 'audio',
  // CV-271：配音产物（txt2speech mp3）—— 同为 appendCanvasNode 的音频路径。
  tts_voiceover: 'audio',
  // P1-1（2026-10-26）：批量旁白 —— 每段都经 generateSpeech 落一张音频节点。
  // 漏登记就是 CV-130 的重演：音频已经在盘上，画布要切窗口才出现。
  tts_narration: 'audio',
  // BUG-002：裁剪产物同样 appendCanvasNode，漏登记 = 裁完画布不刷新（同 CV-130）。
  cut_audio: 'audio',
  // P5（2026-12-24）：cut_video 落新视频节点，同样必须登记（同 cut_audio）。
  cut_video: 'video',
}

/** 判断工具名是否属于画布媒体工具。 */
export function isStudioTool(name: string): name is keyof typeof STUDIO_TOOL_KINDS {
  return Object.prototype.hasOwnProperty.call(STUDIO_TOOL_KINDS, name)
}

/**
 * P7 工作流工具：结果会改变审批门禁状态 / 落分镜表节点 / 弹出点选问题。
 * 它们不产生媒体产物（不放占位节点），但 tool/call 与 tool/result 后客户端
 * 必须刷新工作流状态与画布，否则审批条与点选卡片永远不出现。
 */
export const WORKFLOW_TOOLS: ReadonlySet<string> = new Set([
  'submit_keyframes_for_approval',
  'ask_user_choice',
  'confirm_intent_card',
  // 剧本 / 文案工具：虽非审批门禁，但会落文本节点到画布（appendCanvasNode），
  // 结算时同样需要 reloadCanvas 让节点即时出现；refreshWorkflow 幂等无害。
  'write_script',
  // REQ-022（CV-293）：拍摄定稿落盘后会改变「有没有故事版」这一读数，
  // 客户端需刷新才能让覆盖层入口的角标/内容跟上（与上两类同因：工具本身不落节点）。
  'write_storyboard',
  // C4 质检：不产生媒体产物，但会把 qc 结论写回被检节点，需要 reloadCanvas。
  'qc_shot',
  // 2026-11-10 香水样本 P0-2：`attach_canvas_asset` 把本地现成产物登记成画布节点。
  // 它不是生成（没有「生成中」占位可言），但**必须**触发 reloadCanvas ——
  // 漏登记的后果与 CV-130 同款：节点已写进 canvas.json，画布要切窗口才出现。
  'attach_canvas_asset',
  // CV-525：`web_render_timeline` 交付成功后 Host 自动 attach 成片节点（deliverWebNativeFilm），
  // 工具本身不在媒体白名单，必须登记在这里才会触发 reloadCanvas 让成片节点即时出现。
  'web_render_timeline',
  // 2026-12-16（R3）：`download_image` 下载外链图片后会 appendCanvasNode 建参考节点。
  // 与 attach_canvas_asset 同因：不登记则 tool/call 不建 start、tool/result 无挂载点，
  // 节点已写进 canvas.json 但画布要切窗口才出现（CV-130 同款症状）。
  'download_image',
  // 2026-12-24：`download_site_video` 同样 appendCanvasNode 建视频参考节点，须即时 reloadCanvas。
  'download_site_video',
])

/**
 * 从 tool/result 的内容块中抽取托管 URL。
 * Host 的 renderResult 产出形如 `已生成产物: <url> (WxH...)` 的文本块，产物
 * 是完整 http(s) URL，正则可稳定提取。
 */
export function extractAssetUrl(blocks: readonly ContentBlock[] | undefined): string | null {
  if (blocks === undefined) return null
  for (const block of blocks) {
    if (block.type === 'text') {
      const match = /https?:\/\/[^\s)）]+/.exec(block.text)
      if (match !== null) return match[0]
    }
  }
  return null
}

/** 一条被捕获的画布资产（写入 store 前的形态）。 */
export interface StudioCaptureAsset {
  /** 托管产物 URL。 */
  url: string
  /** 产物类型（image / video / audio）。 */
  kind: 'image' | 'video' | 'audio'
  /** 产生该资产的工具名。 */
  toolName: string
  /** 对应 tool/call 事件 id（血缘 / 重试锚点）。 */
  runId: string
  /** 参考图 URL（image_generate 产物的 URL）；用于反向查找源节点做血缘链接。 */
  sourceUrl?: string
  /** 创建时间（epoch millis）。 */
  createdAt: number
}

/** 一次工具调用的身份与参数（用于画布占位节点）。 */
export interface StudioToolCallInfo {
  /** 工具名（image_generate / video_generate / video_composite）。 */
  toolName: string
  /** 对应 tool/call 事件 id。 */
  runId: string
  /** 产物类型。 */
  kind: 'image' | 'video' | 'audio'
  /** 工具参数（原始 JSON 字符串，节点 generationPrompt 的来源）。 */
  arguments?: string
}

/** definition 与目标项目画布之间的接线点（React 之外调用）。 */
export interface AssetCaptureHooks {
  /**
   * 重新载入某项目的画布节点。生成产物的节点由 Host 在落盘时写入
   * `canvas.json`（单一真相源），此处只触发客户端重载，避免依赖对会话事件
   * 渲染文本的脆弱 URL 解析。
   */
  reloadCanvas(projectId: string): void
  /** 当前画布绑定的项目 id；未绑定任何项目时返回 null。 */
  getSelectedProjectId(): string | null
  /**
   * 工具调用开始：在画布上放置一个「生成中」占位节点（client 侧瞬态，
   * 不持久化；产物落盘后由重载替换，失败时标记错误）。
   */
  onToolCall?(projectId: string, info: StudioToolCallInfo): void
  /**
   * 工具调用失败：占位节点标记错误（tool/result 的 data.error）。
   *
   * @param code - 失败错误码（原始值：`CS-*` 或框架码，未登记码也照传）。CV-505 P0-1
   *   起随文案一起落到节点上（`StudioCanvasNode.errorCode`），画布动作按它分级；
   *   没有码时传 undefined，分级退回文案启发式（fail-open）。
   */
  onToolError?(projectId: string, runId: string, message: string, code?: string): void
  /**
   * 工具调用被**取消**（用户打断）：占位节点直接移除而不是标红失败（CV-239）。
   * 取消不是故障 —— 没派发的调用、打断时在跑的生成，都不该在画布上留下
   * 「生成失败·点击重试」的坑（2026-09-24「测试多任务2」会话一次打断留下约
   * 10 个红色占位）。会话转录里仍有「生成已取消」一行，叙事不丢。
   *
   * @param reason - CV-505 P0-8（D8）：为什么拿掉这个占位。`cancelled` = 用户
   *   自己打断；其余五种是**撤卡**（`auth` 登录态自愈接管 / `hidden` developer
   *   受众不进用户面 / `recoverable-ai` 恢复者不是用户 / `pre-execution` 参数
   *   预检失败 / `no-artifact` 余额·计价·供应商闸）。事件面据此区分
   *   `state=cancelled` 与 `state=suppressed` —— 撤卡要能按理由统计，否则
   *   「该先修哪条链路」只能靠猜。省略时消费方按撤卡处理。
   */
  onToolCancelled?(projectId: string, runId: string, reason?: CancelReason): void
  /**
   * P7 工作流工具结算回调（成功或失败都触发）：客户端借此刷新工作流状态
   * （审批条显隐）并重载画布（分镜表文本节点落盘）。
   */
  onToolFinished?(projectId: string, toolName: string): void
  /**
   * 2026-10-23：`render_composition` **成功**结算回调（studio 工具不走
   * `onToolFinished`——那是 workflow 工具专用；失败/取消走 onToolError/onToolCancelled，
   * 都带 runId）。客户端用它放掉渲染轮询的「在飞」计数（见 render-poll-gate.ts），
   * 否则轮询会在工单结算后继续空转。
   */
  onRenderToolSettled?(projectId: string, runId: string): void
  /**
   * P7 工作流工具开始回调：ask_user_choice 在 execute 一开始就写入待回答
   * 问题，客户端延迟刷新一两次才能把点选卡片拉出来（事件先于写盘到达时
   * 单次刷新会扑空）。
   */
  onWorkflowToolStarted?(projectId: string, toolName: string): void
  /**
   * REQ-022 / CV-308（创意先行）：生成工具**确实回写了故事板**时触发 —— Host 已把
   * 效果图引用写进故事板，覆盖层要立刻重渲染。
   *
   * 判据是 **Host 附注里的 `STORYBOARD_TOUCH_MARKER`**（读法见 `touchedStoryboard`），
   * 不是「入参里有没有 `storyboardRef`」：CV-306 起 Host 会在漏传时自动兜底回写，
   * 那条路径没有入参可依，靠入参猜就永远不触发（2026-10-12 挖红薯项目实测：
   * 数据写对了、覆盖层却一直停在空骨架，用户看不到样张、无法拍板）。
   */
  onStoryboardTouched?(projectId: string): void
  /**
   * P2 401 自愈链：工具失败码为 `CS-AUTH-001`（未登录 / 登录态失效）时触发。
   * 实现方（client/index.ts）做「静默 refreshSession 重推一次，失败弹登录窗」；
   * 占位节点在本 definition 内直接移除（不标红）—— 静默续期后 agent 会原样重试，
   * 登录路径同样不该在画布上留「生成失败」的坑。
   */
  onAuthError?(projectId: string, runId: string): void
  /**
   * F3：任意画布媒体工具的失败信号（取消也上报，带 `cancelled` 标记由消费方
   * 决定是否忽略）。**只做累积**，不改变占位节点的任何行为 —— 轮末
   * `summarizeTurnFailures` 据此给出「这一轮要不要用户动手」。
   */
  onToolFailure?(projectId: string, failure: { toolName: string; code?: string | undefined; cancelled?: boolean | undefined }): void
  /**
   * F3：画布媒体工具**成功**结算信号（同一轮内同名工具的后续成功用于把
   * `recoverableBy === 'ai'` 的失败标成「已处理」）。
   */
  onToolSuccess?(projectId: string, toolName: string): void
}

/** definition 自身维护的节点状态：记录发起调用的工具名与参考图 URL。 */
export interface AssetCaptureState {
  toolName: string
  /** 参考图 URL；空串表示无参考图（image_generate）。 */
  sourceUrl: string
  /** 产物类型；workflow 表示 P7 工作流工具（无媒体产物）。 */
  kind: 'image' | 'video' | 'audio' | 'workflow'
}

/**
 * conversationEvents 契约的本地结构投影（注册时由结构类型兼容自动匹配
 * ConversationNodeDefinition，无需在 Host 侧引入框架类型）。
 */

/** 本 definition 关心的会话事件最小形态（data 在运行时按 type 收窄）。 */
export interface StudioCaptureEvent {
  readonly type: string
  readonly data: unknown
  surfaceOp?: unknown
}

/** match 的返回：本 definition 的事件身份与生命周期角色。 */
export interface StudioCaptureMatchResult {
  readonly id: string
  readonly role: 'start' | 'update'
}

/** 被本 definition 接受的 start/update 事件（含事件原文，便于读取 data）。 */
export interface StudioCaptureMatch {
  readonly event: StudioCaptureEvent
  readonly role: 'start' | 'update'
}

/** 本 definition 产出的节点定义（与 ConversationNodeDefinition 结构兼容）。 */
export interface StudioCaptureDefinition {
  readonly kind: string
  readonly target: string
  match(event: StudioCaptureEvent): StudioCaptureMatchResult | null
  start(context: unknown, match: StudioCaptureMatch): AssetCaptureState
  /**
   * context 参数放宽为 { state: unknown }：注册端（ConversationNodeDefinition<unknown>）
   * 的 update 上下文 state 是 unknown，收窄后在内部使用，保证逆变兼容。
   */
  update(context: { state: unknown }, match: StudioCaptureMatch): AssetCaptureState
  buildViewNode(): null
}

/** 从 tool/call 的 arguments 字段解析出参考图 URL（video 工具的 imageUrl）。 */
function sourceUrlFromArguments(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value) as unknown
    } catch {
      return undefined
    }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const imageUrl = (parsed as Record<string, unknown>).imageUrl
  return typeof imageUrl === 'string' && imageUrl.length > 0 ? imageUrl : undefined
}

/**
 * 创建 P4 的 conversationEvents 节点 definition。
 * @param hooks - 与画布 store 的接线（React 之外）。
 * @returns 节点 definition，供 `ctx.conversationEvents.register` 注册。
 */
export function createAssetCaptureDefinition(hooks: AssetCaptureHooks): StudioCaptureDefinition {
  const onToolCall = hooks.onToolCall ?? (() => {})
  const onToolError = hooks.onToolError ?? (() => {})
  // 未提供 onToolCancelled 的消费方退化为 onToolError —— 静默吞掉会让占位永远
  // 卡「生成中」（比红标更糟）；生产路径（client/index.ts）恒提供移除实现。
  const onToolCancelled: (projectId: string, runId: string, reason?: CancelReason) => void =
    hooks.onToolCancelled
    ?? ((projectId, runId) => { hooks.onToolError?.(projectId, runId, '生成已取消。') })
  const onToolFinished = hooks.onToolFinished ?? (() => {})
  const onWorkflowToolStarted = hooks.onWorkflowToolStarted ?? (() => {})
  const onStoryboardTouched = hooks.onStoryboardTouched ?? (() => {})
  /**
   * F3：同一 `runId` 的失败/成功只上报一次。
   *
   * 会话节点 `update` 是**可重放**的（assembler 在重建 / compaction 后会从头
   * replay 每个 context），而 F3 的 hook 是有副作用的累计器。真机 2026-12-06
   * 日晷会话因此把 2 条用户可修失败放大成「56 处需要你处理」。去重键必须落在
   * definition 闭包上（跨 context 共享），而不是节点 state 上。
   */
  const reportedResults = new Set<string>()
  const match = (event: StudioCaptureEvent): StudioCaptureMatchResult | null => {
    if (event.type === 'tool/call') {
      const data = event.data as { callId: unknown; name: string }
      if (isStudioTool(data.name) || WORKFLOW_TOOLS.has(data.name)) {
        return { id: String(data.callId), role: 'start' }
      }
      return null
    }
    if (event.type === 'tool/result') {
      // 画布工具的任意结果都视为 update（触发画布重载）。不再要求
      // surfaceOp==='append'：重载是幂等操作，compaction 重放 / 崩溃合成
      // 的副本只会重复触发一次无害的本地 reload，不会产生重复节点。
      // CR-018：message.source 是盲访问点——事件缺该结构时直接不匹配，
      // 避免 TypeError 阻断整个事件处理（tool/result 事件不带工具名字段，
      // 无法按名过滤；reload 幂等，非画布工具多触发一次无害）。
      const source = (event.data as { message?: { source?: { callId?: unknown } } }).message?.source
      if (source === undefined || source === null || source.callId === undefined || source.callId === null) return null
      return { id: String(source.callId), role: 'update' }
    }
    return null
  }
  return {
    kind: 'canvas-studio-asset',
    target: 'chat',
    match,
    start: (_context, startMatch) => {
      const data = startMatch.event.data as { callId: unknown; name: string; arguments?: unknown }
      const toolName = data.name
      const rawArguments = typeof data.arguments === 'string' ? data.arguments : ''
      // P7 工作流工具：无媒体产物，不放占位节点；ask_user_choice 需要延迟
      // 刷新一两次把点选卡片拉出来，其余在结算时刷新。
      const kind = WORKFLOW_TOOLS.has(toolName) ? 'workflow' as const : STUDIO_TOOL_KINDS[toolName]!
      if (kind === 'workflow') {
        const projectId = hooks.getSelectedProjectId()
        if (projectId !== null) onWorkflowToolStarted(projectId, toolName)
      } else {
        const projectId = hooks.getSelectedProjectId()
        if (projectId !== null) {
          onToolCall(projectId, {
            toolName,
            runId: String(data.callId),
            kind,
            arguments: rawArguments,
          })
        }
      }
      return {
        toolName,
        sourceUrl: sourceUrlFromArguments(data.arguments) ?? '',
        kind,
      }
    },
    update: (context, updateMatch) => {
      const state = context.state as AssetCaptureState
      const projectId = hooks.getSelectedProjectId()
      if (updateMatch.event.type === 'tool/result' && projectId !== null) {
        if (state.kind === 'workflow') {
          // P7：工作流工具结算（成功或失败）——刷新工作流状态与画布，
          // 让审批条与分镜表节点即时出现。
          onToolFinished(projectId, state.toolName)
          return state
        }
        const data = updateMatch.event.data as {
          error?: unknown
          message?: { source?: { callId?: unknown }; content?: unknown }
          meta?: unknown
        }
        const runId = String(data.message?.source?.callId ?? '')
        if (data.error !== undefined) {
          // 工具失败（含用户打断）：按**受众**决定这一笔要不要让用户看见。
          //
          // 统一错误系统落地后，Host 侧工具边界会给结果补 `error.info = { name, code }`
          // （`tool-error-boundary.ts`），框架把它透传到这里，所以
          // `data.error` 的形状是 `{ name, code }` —— 注意它**没有** `message` 字段
          // （曾经的实现读 `error.message` ⇒ 恒 undefined ⇒ 所有失败都显示「生成失败」）。
          // 人读文案在 `data.message.content` 里（框架渲染为 `Error: <userMessage>`）。
          const info = data.error as { name?: unknown; code?: unknown; message?: unknown }
          const fallback = typeof data.error === 'string'
            ? data.error
            : typeof info.message === 'string'
              ? info.message
              : ''
          const rawText = firstText(data.message?.content) ?? fallback
          const message = rawText.length > 0 ? stripToolErrorPrefix(rawText) : DEFAULT_FAILURE_TEXT
          // CV-239：**取消类**错误（用户打断）——占位节点直接移除，不标红失败。
          // 三种形态：框架的派发前中止（ABORTED_BEFORE_DISPATCH）、框架的用户取消
          //（TOOL_ABORTED）、本仓统一的生成取消码（CS-GEN-207，executor / 排队等待 /
          // dramaPost 的 abort 归一）。
          const rawCode = typeof info.code === 'string' ? info.code : undefined
          // F3：先把失败信号交给轮末总结（取消也上报 —— 纯函数会按 cancelled 忽略）。
          // 同一 runId 只报一次：update 会在重建 / compaction 时被重放。
          if (!reportedResults.has(`failure:${runId}`)) {
            reportedResults.add(`failure:${runId}`)
            hooks.onToolFailure?.(projectId, {
              toolName: state.toolName,
              code: rawCode,
              cancelled: rawCode !== undefined && CANCELLED_ERROR_CODES.has(rawCode),
            })
          }
          // P2 401 自愈链：登录态问题先于一切展示判定 —— 占位直接移除（静默续期
          // 后 agent 会原样重试，不该留红卡），自愈（续期或弹登录窗）交给 hook。
          // 与 CANCELLED 分支同款：无 onToolCancelled 的消费方退回普通错误展示。
          if (rawCode === 'CS-AUTH-001') {
            if (hooks.onToolCancelled !== undefined) {
              onToolCancelled(projectId, runId, 'auth')
              hooks.onAuthError?.(projectId, runId)
              return state
            }
            // 无移除能力的消费方：走普通 onToolError，仍然触发自愈。
            onToolError(projectId, runId, message, rawCode)
            hooks.onAuthError?.(projectId, runId)
            return state
          }
          if (rawCode !== undefined && CANCELLED_ERROR_CODES.has(rawCode)) {
            onToolCancelled(projectId, runId, 'cancelled')
            return state
          }
          const code = isStudioErrorCode(info.code) ? info.code : undefined
          // developer 受众 / auto 恢复的码：只进日志（Host 边界已记），画布不画红标。
          // 占位不再卡死在「生成中」——有 onToolCancelled 的消费方直接移除（C-15：
          // 此前 return state 会留一块洗不掉的加载卡直到下次 reload）。
          if (code !== undefined && !codeIsUserFacing(code)) {
            if (hooks.onToolCancelled !== undefined) onToolCancelled(projectId, runId, 'hidden')
            return state
          }
          // CV-502 · F1：**恢复者不是用户**（AI 自愈 / 无人可恢复）⇒ 红标「点击重试」
          // 对用户没有意义，占位直接移除。典型：CS-AGENT-FIX（预算预检 / 字段超限 /
          // 句柄误用）、CS-STORY-002（终态，重试必然复发）、CS-TOOL-PARAMS（auto）。
          // 用户仍需知道错误本身 —— 它在会话转录里原样保留，只是画布不留坑。
          if (code !== undefined && codeRecoverableBy(code) !== 'user' && hooks.onToolCancelled !== undefined) {
            onToolCancelled(projectId, runId, 'recoverable-ai')
            return state
          }
          // C-15/A-12：预检类失败（从未发起后端调用、不会有节点落卡）——占位直接
          // 移除、不标红。红标的价值是「在失败节点上一键重试」，预检失败没有节点
          // 可重试；每张红卡都会被下一次 reload 清掉再由下一次无效调用重画，表现
          // 即「错误节点删不掉、失败节点堆满画布」。无 onToolCancelled 的消费方
          // 退回旧行为（标红），保证既有用法不变。
          if (code !== undefined && PRE_EXECUTION_ERROR_CODES.has(code) && hooks.onToolCancelled !== undefined) {
            onToolCancelled(projectId, runId, 'pre-execution')
            return state
          }
          // CV-505 P0-4（D2）：**无产物类**（余额闸 / 计价硬闸 / 供应商未装配）——
          // 同样撤掉占位，但**另立一道闸**：红卡上唯一能做的动作（去充值 / 去设置）
          // 在画布上没有落点，留一张红卡只会让用户对着「重试」再点一次、再失败一次
          //（余额不变，重试是纯亏损）。挡路的东西在会话外，所以处置交给轮末动作条
          //（`turn-notice` 已按码给 `billing` / `settings`），画布这边只负责别留坑。
          if (code !== undefined && NO_ARTIFACT_ERROR_CODES.has(code) && hooks.onToolCancelled !== undefined) {
            onToolCancelled(projectId, runId, 'no-artifact')
            return state
          }
          // CV-505 P0-1：码随文案一起交给客户端 —— 画布动作（去充值 / 去设置 /
          // 不给重试 / 让 AI 处理）按码分级，不再让下游拿文案猜。未登记码照传，
          // 由 classifyStudioFailure 退回启发式（fail-open）。
          onToolError(projectId, runId, message, rawCode)
        } else {
          // 生成产物的节点由 Host 在落盘时写入 canvas.json；这里只触发画布重载，
          // 让客户端从单一真相源拿到最新节点（含血缘 sourceIds），不再依赖
          // 解析事件渲染文本里的 URL —— 那在后端异常 / 渲染差异时并不可靠。
          hooks.reloadCanvas(projectId)
          // F3：成功结算信号（用于把同轮同名工具的可自愈失败标成「已处理」）。
          // 与失败同一去重键：update 重放不得重复累计。
          if (!reportedResults.has(`success:${runId}`)) {
            reportedResults.add(`success:${runId}`)
            hooks.onToolSuccess?.(projectId, state.toolName)
          }
          // 2026-10-23：渲染类工具**成功**结算 ⇒ 放掉渲染轮询的在飞计数
          // （失败/取消已由 onToolError/onToolCancelled 覆盖，成功此前没有任何
          // 带 runId 的信号 —— 轮询会一直空转）。
          // REQ-041 N1（2026-11-25）：判据从硬编码 `render_composition` 改成集合
          // `RENDER_SETTLED_TOOLS` —— 单段重渲同样换了盘上的段文件，必须同口径刷清单。
          if (isRenderSettledTool(state.toolName) && runId.length > 0) {
            hooks.onRenderToolSettled?.(projectId, runId)
          }
          // 创意先行 / CV-308：Host 附注里带 `STORYBOARD_TOUCH_MARKER` == 它确实回写了
          // 故事板（显式 `storyboardRef` 与 CV-306 自动兜底两条路径共用这一个判据）。
          // 覆盖层是 iframe、不会自己重载 —— 不 bump 就永远停在旧内容上。
          if (touchedStoryboard(data.message?.content)) onStoryboardTouched(projectId)
        }
      }
      return state
    },
    buildViewNode: () => null,
  }
}
