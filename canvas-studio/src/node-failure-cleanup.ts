/**
 * CV-528：画布失败痕迹的清理判据（纯函数，唯一事实源）。
 *
 * 用户拍板（2026-12-16，含同日修订）：
 * - **完全不要红框**：agent 自动生成的占位节点（`pending-<runId>`）失败后**直接清理**，
 *   不在画布留「生成失败」的坑；
 * - **用户自己操作的现有节点**（如点「重试」失败的节点）保留红卡提示 —— 用户有心理预期，
 *   报红以后才知道后续怎么操作；**轮初也不清**，直到用户自己重试 / 处理；
 * - 「下一轮对话开始时清」只是兜底：移除可能残留的 agent 失败占位（`pending-*` 且已不在
 *   加载中），**绝不触碰真实节点的 error / errorCode**。
 */
import type { StudioCanvasNode } from './contracts/canvas.js'

/** 失败占位节点判据：agent 工具调用生成的瞬态占位（`pending-<runId>`）且已不在加载中。 */
export function isFailedPlaceholder(node: StudioCanvasNode): boolean {
  return node.id.startsWith('pending-') && node.isLoading !== true
}

export interface NodeFailureCleanup {
  readonly nodes: StudioCanvasNode[]
  /** 被移除的失败占位节点 id（供调用方清选中态）。 */
  readonly removedIds: string[]
  readonly changed: boolean
}

/**
 * 清理一次：只移除 agent 自动生成的失败占位节点；真实节点原样保留（含 error / errorCode）。
 */
export function removeFailedPlaceholders(nodes: readonly StudioCanvasNode[]): NodeFailureCleanup {
  const kept: StudioCanvasNode[] = []
  const removedIds: string[] = []
  for (const node of nodes) {
    if (isFailedPlaceholder(node)) {
      removedIds.push(node.id)
      continue
    }
    kept.push(node)
  }
  return { nodes: kept, removedIds, changed: removedIds.length > 0 }
}
