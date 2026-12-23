/**
 * 画布保存信号（客户端 → 路由，2026-12-23）：区分「用户手动改画布」与「背景/视口保存」。
 *
 * ## 为什么必须显式标记而不是服务端 diff
 *
 * `POST /canvas-studio/canvas` 同时服务：用户拖节点/改文字/加删素材（算用户动作）、
 * 视口 pan/zoom 防抖（不算）、后台 `filename` 回填与 brief 回写（系统写，不算）。
 * 后两类同样会改节点表，所以服务端「节点有变化就当用户编辑」会误判。
 * 唯一可靠信号：只由客户端用户直接动作的 `persistAfter` 传 `editCause:'user'`，
 * 并带上当前 `sessionId` 供 Host 查会话预算态。
 */

export interface StudioCanvasSaveOptions {
  /** 仅用户直接改画布时传 `'user'`；视口保存与系统回写不传。 */
  readonly editCause?: 'user'
  /** 当前创作会话 id（客户端从会话列表取；供 Host `noteUserCanvasAction` 定位状态）。 */
  readonly sessionId?: string
}

/** 组装保存请求体（纯函数，客户端 fetch 与测试共用）。 */
export function buildStudioCanvasSaveBody(
  projectId: string,
  nodes: readonly unknown[],
  view: unknown,
  removedIds?: readonly string[],
  options?: StudioCanvasSaveOptions,
): Record<string, unknown> {
  return {
    projectId,
    nodes,
    view,
    ...(removedIds !== undefined && removedIds.length > 0 ? { removedIds } : {}),
    ...(options?.editCause === 'user' ? { editCause: 'user' } : {}),
    ...(typeof options?.sessionId === 'string' && options.sessionId !== '' ? { sessionId: options.sessionId } : {}),
  }
}

const MAX_SESSION_ID_CHARS = 200

/**
 * 从保存请求体里取「用户手动改画布」对应的会话 id；不是用户动作 / 缺 sessionId /
 * 字段非法一律返回 undefined（路由据此 no-op，不触发任何授权或清零）。
 */
export function userCanvasEditSessionOf(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object') return undefined
  const record = body as { editCause?: unknown; sessionId?: unknown }
  if (record.editCause !== 'user') return undefined
  if (typeof record.sessionId !== 'string') return undefined
  const id = record.sessionId.trim()
  if (id === '' || id.length > MAX_SESSION_ID_CHARS) return undefined
  return id
}
