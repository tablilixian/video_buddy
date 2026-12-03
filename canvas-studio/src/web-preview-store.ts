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

let current: WebPreviewRequest | null = null
const listeners = new Set<Listener>()
const handledCallIds = new Set<string>()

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
  }
  const previous = current
  current = request
  if (previous === null
    || previous.url !== request.url
    || previous.frame !== request.frame
    || previous.shotId !== request.shotId) {
    emit()
  }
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
}
