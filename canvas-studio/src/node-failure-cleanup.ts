/**
 * CV-528：画布失败痕迹的清理判据（纯函数，唯一事实源）。
 *
 * 用户拍板（2026-12-16）：
 * - **完全不要红框**：agent 自动生成的占位节点（`pending-<runId>`）失败后**直接清理**，
 *   不在画布留「生成失败」的坑；
 * - 用户自己操作的现有节点（如点「重试」失败的节点）保留红卡提示 —— 那条路径走
 *   `retryNode` 的 `updateNode` 写回真实节点，不经过这里；
 * - **下一轮对话开始时清**：移除残留的失败占位，并剥掉真实节点上的 `error` /
 *   `errorCode`（节点本体保留，只去掉红框）。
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

/** 清理一次：移除失败占位节点；真实节点只剥掉 error / errorCode（保留节点本体）。 */
export function cleanupNodeFailures(nodes: readonly StudioCanvasNode[]): NodeFailureCleanup {
  const kept: StudioCanvasNode[] = []
  const removedIds: string[] = []
  let changed = false
  for (const node of nodes) {
    if (isFailedPlaceholder(node)) {
      removedIds.push(node.id)
      changed = true
      continue
    }
    if (node.error !== undefined || node.errorCode !== undefined) {
      // exactOptionalPropertyTypes 下用解构删键而不是赋 undefined。
      const { error: _error, errorCode: _errorCode, ...rest } = node
      void _error
      void _errorCode
      kept.push(rest)
      changed = true
      continue
    }
    kept.push(node)
  }
  return { nodes: kept, removedIds, changed }
}
