/**
 * 网页预览弹层的模块级请求状态（CV-500 · T-27，零 React 依赖）。
 *
 * 与 `render-preview.ts` 同一形态：会话事件在 client/index.ts 收到 `web_preview_open`
 * 结果后调用 `openWebPreview`，StudioFrame 用 `useSyncExternalStore` 订阅并渲染浮层。
 * 不进项目 store —— 弹层是短命 UI 状态，进 store 会让每次拖动都触发整棵树重渲染。
 */
import type { WebPreviewRequest } from '../web-preview-capture.js'

type Listener = () => void

let current: WebPreviewRequest | null = null
const listeners = new Set<Listener>()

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

/** 打开（或替换）预览；同镜同帧重复触发只刷新一次，避免会话重放造成重复弹层。 */
export function openWebPreview(request: WebPreviewRequest): void {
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
