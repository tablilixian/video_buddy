/**
 * `web_preview_open` 的会话事件捕获（CV-500 · T-27）。
 *
 * ## 为什么是独立 definition，而不是塞进 asset-capture
 *
 * `asset-capture` 的 match 会对**所有**画布工具结果触发画布重载；预览打开是一个
 * 「只弹层、不落卡」的副作用，跟着重载会白拉一次 canvas.json。而且 `tool/result`
 * 事件**不带工具名**，只能靠 `tool/call` 建立 callId → 工具名的映射，再用
 * `message.source.callId` 配对 —— 这套配对逻辑必须自己有一份，不能蹭别家的 state。
 *
 * ## 读文本，不改 Host 回执形状
 *
 * Host 的 `web_preview_open` 回执是 `{text}`（`host-tools-web-native.ts`），四行固定格式。
 * 这里只解析文本里的稳定前缀，不新增结构化字段 —— 改 output schema 会牵动工具表
 * 门禁与技能文档，代价远大于一条正则。写法与读法同在本模块（`previewResultTextOf`
 * 供 Host 侧复用），改格式时两侧一起跟上。
 */
import { firstText } from './tool-result-text.js'
import { parsePreviewTimeline } from './web-native/preview-bridge.js'

/** 弹层需要的全部事实；与 `preview-bridge.ts` 的 PreviewUrlInput 同源。 */
export interface WebPreviewRequest {
  readonly url: string
  readonly projectId: string
  readonly shotId: string
  readonly frame: number
  readonly width: number
  readonly height: number
  /**
   * 该镜总帧数与帧率（从 URL 的 `frames` / `fps` 取，见 `withPreviewTimeline`）。
   * 缺省 = 老回执没有这两个参数，弹层回退出厂值（90 帧 / 30fps）。
   */
  readonly frames?: number
  readonly fps?: number
}

/** 回执四行的写法唯一实现（Host 侧拼接与这里的解析共用前缀）。 */
export const PREVIEW_TEXT = {
  url: '预览地址：',
  shot: '镜：',
  size: '画幅：',
  frame: '停在第 ',
} as const

/** 生成一段与 Host 同格式的回执文本（测试往返与 Host 接线共用）。 */
export function previewResultTextOf(request: WebPreviewRequest, dataReady: boolean): string {
  return [
    `${PREVIEW_TEXT.url}${request.url}`,
    `${PREVIEW_TEXT.shot}${request.projectId}/${request.shotId}　${PREVIEW_TEXT.size}${String(request.width)}×${String(request.height)}`,
    `${PREVIEW_TEXT.frame}${String(request.frame)} 帧`,
    dataReady ? 'data.json 已就位' : '⚠ 该镜没有 data.json',
  ].join('\n')
}

/** 从 `tool/result` 的内容块解析预览请求；格式不符时返回 null（宁可不弹，不弹错页）。 */
export function parsePreviewResult(blocks: unknown): WebPreviewRequest | null {
  const text = firstText(blocks)
  if (text === null) return null
  const urlMatch = /预览地址：(https?:\/\/[^\s]+)/u.exec(text)
  const shotMatch = /镜：([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9_-]{1,64})/u.exec(text)
  const frameMatch = /停在第\s*(\d+)\s*帧/u.exec(text)
  if (urlMatch === null || shotMatch === null || frameMatch === null) return null
  const size = /画幅：(\d+)\s*[×x]\s*(\d+)/u.exec(text)
  const width = size === null ? 1920 : Number(size[1])
  const height = size === null ? 1080 : Number(size[2])
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null
  // 帧数/帧率挂在 URL 上（`withPreviewTimeline`）——读回执文本里的 URL，不新增结构化字段。
  const timeline = parsePreviewTimeline(urlMatch[1]!)
  return {
    url: urlMatch[1]!,
    projectId: shotMatch[1]!,
    shotId: shotMatch[2]!,
    frame: Number(frameMatch[1]),
    width,
    height,
    ...(timeline.frames === undefined ? {} : { frames: timeline.frames }),
    ...(timeline.fps === undefined ? {} : { fps: timeline.fps }),
  }
}

/** 与框架事件结构解耦的本地形状（不把 dsh-client-runtime 类型拖进 Host tsc）。 */
export interface StudioPreviewEvent {
  readonly type: 'tool/call' | 'tool/result' | string
  readonly data: unknown
  /**
   * 宿主写入这条事件的时间（`SessionEvent.time`，毫秒）。会话恢复时历史事件会**全量重放**，
   * 靠它与本进程启动时刻比大小来区分「真发生」和「重播」。
   */
  readonly time?: number
}

/**
 * 本进程（Web 客户端）启动时刻，用作「历史回放 vs 实时事件」的分界。
 *
 * 真机 2026-12-03：每次打开客户端都会自己弹出上一次的网页预览。原因是会话恢复把历史
 * `tool/result` 重新喂进 capture，而 `handled` 标记活在内存 state 里、`handledCallIds`
 * 死账也在内存里 —— 重启一次全清空，于是「上次那条预览」被当成新事件重演一遍。
 * 预览是**工具调用的即时副作用**（用户此刻要看这一镜），不是会话内容，重启不该重播。
 *
 * 只挡「有明确时间且早于启动」的事件：事件不带 time 时放行（宁可按旧行为弹，也不让
 * 预览能力整体失效）。
 */
const CLIENT_BOOT_MS = Date.now()

interface PreviewState {
  readonly callId: string
  /**
   * 该 callId 的 tool/result 已触发过弹层（CV-500 P0-4 的去重标记）。
   * 必须原地 mutate（与 asset-capture 同款）：框架在多次 update 之间持有的是
   * **同一个 state 对象**，返回新对象不会回灌进下一轮 context.state。
   */
  handled: boolean
}

interface PreviewMatchResult {
  readonly id: string
  readonly role: 'start' | 'update'
}

interface PreviewMatch {
  readonly event: StudioPreviewEvent
  readonly role: 'start' | 'update'
}

/**
 * 与 `StudioCaptureDefinition` 同构：context 放宽为 `{ state: unknown }`，在内部
 * 收窄使用 —— 注册端 `ConversationNodeDefinition<unknown>` 的 state 是 unknown，
 * 收窄后函数参数才逆变兼容。
 */
interface WebPreviewDefinition {
  readonly kind: string
  readonly target: string
  match(event: StudioPreviewEvent): PreviewMatchResult | null
  start(context: unknown, match: PreviewMatch): PreviewState
  update(context: { state: unknown }, match: PreviewMatch): PreviewState
  buildViewNode(): null
}

/** 从 tool/call 记 callId；tool/result 用同一个 callId 配对，避免别的工具结果误开弹层。 */
export function createWebPreviewCaptureDefinition(onOpen: (request: WebPreviewRequest, callId: string) => void): WebPreviewDefinition {
  return {
    kind: 'canvas-studio-web-preview',
    target: 'chat',
    match(event: StudioPreviewEvent): PreviewMatchResult | null {
      if (event.type === 'tool/call') {
        const data = event.data as { callId?: unknown; name?: unknown }
        if (data.name !== 'web_preview_open' || data.callId === undefined || data.callId === null) return null
        return { id: String(data.callId), role: 'start' }
      }
      if (event.type === 'tool/result') {
        const source = (event.data as { message?: { source?: { callId?: unknown } } }).message?.source
        if (source === undefined || source === null || source.callId === undefined || source.callId === null) return null
        return { id: String(source.callId), role: 'update' }
      }
      return null
    },
    start: (_context: unknown, match: PreviewMatch): PreviewState => {
      const data = match.event.data as { callId: unknown }
      return { callId: String(data.callId), handled: false }
    },
    update: (context: { state: unknown }, match: PreviewMatch): PreviewState => {
      const state = context.state as PreviewState
      if (match.event.type !== 'tool/result') return state
      // CV-500 P0-4：同一 callId 只允许触发一次弹层。事件重放 / 组件重挂载会把同一条
      // tool/result 再喂进来，没有这道标记「关掉就重弹」修不干净（store 层还有第二道）。
      if (state.handled) return state
      // 2026-12-03 真机：重启客户端会自弹上次的预览（会话恢复全量重放历史事件）。
      // 早于本进程启动的事件一律不弹 —— 它是历史，不是「此刻要你看这一镜」。
      if (typeof match.event.time === 'number' && match.event.time < CLIENT_BOOT_MS) return state
      const data = match.event.data as {
        error?: unknown
        message?: { source?: { callId?: unknown }; content?: unknown }
      }
      if (data.error !== undefined) return state
      if (String(data.message?.source?.callId ?? '') !== state.callId) return state
      const request = parsePreviewResult(data.message?.content)
      if (request !== null) {
        onOpen(request, state.callId)
        state.handled = true
      }
      return state
    },
    buildViewNode: () => null,
  }
}
