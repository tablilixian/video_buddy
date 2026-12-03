/**
 * 网页预览弹层的模块级请求状态（CV-500 · T-27，零 React 依赖）。
 *
 * 与 `render-preview.ts` 同一形态：会话事件在 client/index.ts 收到 `web_preview_open`
 * 结果后调用 `openWebPreview`，StudioFrame 用 `useSyncExternalStore` 订阅并渲染浮层。
 * 不进项目 store —— 弹层是短命 UI 状态，进 store 会让每次拖动都触发整棵树重渲染。
 *
 * ## 为什么在 `src/` 而不是 `src/client/`
 *
 * `src/client/**` 被 tsc exclude（只进 tsdown bundle），行为测试没法从 lib import；
 * 而本模块零 React 依赖、纯状态机 —— P0-4 的「关掉就重弹」必须被**行为断言**钉住
 * （纪律禁止「源码里有这行字」式守卫），所以放 `src/` 吃 tsc emit，测试直连 lib。
 *
 * ## CV-500 P0-4 · 第二道去重（handledCallIds）
 *
 * capture 层的 `handled` 标记活在会话节点 state 里，节点重挂载后就没了；而用户
 * 关掉弹层后 `current = null`，任何事件重放 / 重挂载都会再弹一次。所以这里按
 * **callId** 记一本死账（模块级、上限 200、超限淘汰最早）：同 callId 的重放
 * 永远不再弹；模型真的又调了一次 `web_preview_open`（新 callId）照常弹。
 */
import type { WebPreviewRequest } from './web-preview-capture.js'

type Listener = () => void

/** 死账上限：一次会话的预览调用远到不了 200 次，防的是无界增长。 */
const HANDLED_CALL_IDS_LIMIT = 200

/**
 * 死账的持久化键（2026-12-03 真机：重启客户端会自弹上次的预览）。
 *
 * 内存死账只挡得住「同一进程内的重放」；客户端重启 / 切会话时 session 恢复会把历史
 * `tool/result` 全量重新喂进 capture，callId 与上次一模一样 —— 只有把 callId 落到
 * 本地存储，重启后才认得出「这条我已经弹过了」。
 *
 * capture 层还有一道按事件时间的判据（`CLIENT_BOOT_MS`）；两道路径独立：时间戳缺失时
 * 靠这里，存储不可用（opaque origin / 隐私模式 getter 抛错）时靠时间戳。
 */
const HANDLED_STORAGE_KEY = 'canvas-studio.web-preview.handled-call-ids'

/** `localStorage` 在某些上下文里连属性访问都会抛（opaque origin / 沙箱 iframe）—— 取不到就当没有。 */
function storageOf(): Storage | null {
  try {
    const candidate = (globalThis as { localStorage?: Storage }).localStorage
    return candidate ?? null
  } catch {
    return null
  }
}

function persistHandledCallIds(): void {
  const storage = storageOf()
  if (storage === null) return
  try {
    storage.setItem(HANDLED_STORAGE_KEY, JSON.stringify([...handledCallIds]))
  } catch {
    // 配额满 / 只读：死账退化为内存态，capture 的时间戳判据仍在。
  }
}

function loadHandledCallIds(): void {
  const storage = storageOf()
  if (storage === null) return
  try {
    const raw = storage.getItem(HANDLED_STORAGE_KEY)
    if (typeof raw !== 'string') return
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return
    for (const id of parsed) {
      if (typeof id === 'string' && id !== '') handledCallIds.add(id)
    }
  } catch {
    // 坏数据不该让预览整体失效：丢弃重来。
  }
}

let current: WebPreviewRequest | null = null
const listeners = new Set<Listener>()
const handledCallIds = new Set<string>()
/**
 * 每镜最近一次的预览请求，供「从分镜卡重新打开」用（2026-12-03）。
 *
 * 为什么必须有：此前预览只有 `web_preview_open` 一个入口 —— 模型不调，用户关掉弹层
 * 之后就再也打不开那次预览（连一个「重开」按钮都没有）。纯内存即可：URL 带宿主端口，
 * 跨重启本来就不能复用，落盘反而会给出一个 404 地址。
 */
const lastByShot = new Map<string, WebPreviewRequest>()
/**
 * 最近一次打开过的预览（任意镜）。给画布上的「重开上次预览」入口用 ——
 * 按镜精确匹配需要一个 `shotId ↔ 分镜卡` 的映射，而分镜卡上只有 `segmentRef`
 * （分镜号），与 `shotId` 不是同一个号，硬凑会做出一个永远不显示的按钮。
 */
let lastOpened: WebPreviewRequest | null = null
loadHandledCallIds()

function emit(): void {
  for (const listener of listeners) listener()
}

/** 订阅弹层请求（React 侧经 `useSyncExternalStore` 消费）。 */
export function subscribeWebPreview(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 当前请求（`null` = 弹层关闭）。快照必须是稳定引用，`useSyncExternalStore` 才有意义。 */
export function getWebPreviewSnapshot(): WebPreviewRequest | null {
  return current
}

/**
 * 打开（或替换）预览。同 callId 只生效一次（P0-4 死账）；同镜同帧重复触发
 * 只刷新一次，避免会话重放造成重复弹层。
 */
export function openWebPreview(request: WebPreviewRequest, callId?: string): void {
  if (callId !== undefined) {
    if (handledCallIds.has(callId)) return
    handledCallIds.add(callId)
    if (handledCallIds.size > HANDLED_CALL_IDS_LIMIT) {
      // Set 按插入序迭代：删掉最早记的那笔（LRU 一行实现，无需双链表）。
      const oldest = handledCallIds.values().next().value
      if (oldest !== undefined) handledCallIds.delete(oldest)
    }
    // 落盘：重启后同 callId 的历史重放不再弹（真机 2026-12-03 的自弹就是这么来的）。
    persistHandledCallIds()
  }
  const previous = current
  current = request
  lastByShot.set(request.shotId, request)
  lastOpened = request
  if (previous === null
    || previous.url !== request.url
    || previous.frame !== request.frame
    || previous.shotId !== request.shotId) {
    emit()
  }
}

/** 有没有可重开的预览（画布据此决定要不要显示入口；布尔快照稳定，适合 useSyncExternalStore）。 */
export function hasAnyWebPreview(): boolean {
  return lastOpened !== null
}

/** 重开最近一次的预览。返回 `false` = 一次都没有过。 */
export function reopenLastWebPreview(): boolean {
  if (lastOpened === null) return false
  current = { ...lastOpened }
  emit()
  return true
}

/** 这镜有没有可重开的预览（按 shotId 精确匹配；当前 UI 尚未使用）。 */
export function hasWebPreviewFor(shotId: string): boolean {
  return lastByShot.has(shotId)
}

/**
 * 重开某镜最近一次的预览。返回 `false` = 这镜没有记录（入口该隐藏）。
 *
 * 有意绕过死账：死账挡的是「会话事件重放」，用户手点按钮是一次**新的显式意图**。
 * 用新对象引用，保证 `useSyncExternalStore` 一定看到变化（同引用会被 React 判为没变）。
 */
export function reopenWebPreviewFor(shotId: string): boolean {
  const request = lastByShot.get(shotId)
  if (request === undefined) return false
  current = { ...request }
  emit()
  return true
}

/** 关闭弹层。 */
export function closeWebPreview(): void {
  if (current === null) return
  current = null
  emit()
}

/** 仅供测试：模块级死账与 current 都是跨用例状态，不重置会互相污染。 */
export function resetWebPreviewForTests(): void {
  current = null
  handledCallIds.clear()
  lastByShot.clear()
  lastOpened = null
  const storage = storageOf()
  if (storage !== null) {
    try { storage.removeItem(HANDLED_STORAGE_KEY) } catch { /* 只读存储：无副作用 */ }
  }
}
