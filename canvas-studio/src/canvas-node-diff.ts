/**
 * 画布重载的载入清洗 + 引用级 diff（2026-12-22 降闪）。
 *
 * 产物落盘后客户端从 `canvas.json` 整表重载，`normalizeCanvasNodes` / 载入清洗 /
 * `healShotCardGeometry` / `normalizeGroupBoxes` 每一步都会造新对象与新数组。
 * 结果：`nodes` prop 每次都是新引用，`CanvasNode` 的 `memo` 全部失效，整画布
 * 重渲染并重播 `.csNode` 入场动效 —— 表现就是「闪一下」。
 *
 * 本模块把「落库清洗」与「重载判变」收在同一份纯函数里：按 `id` 对旧节点做
 * JSON 值级深比较，字段全等就复用旧节点引用；若全部节点与顺序均未变，连数组
 * 引用都复用旧表。`setNodes` 与 `sameCanvasNodes` 共用同一规范化，零口径漂移。
 */
import type { StudioCanvasNode } from './contracts/canvas.js'
import { healShotCardGeometry, normalizeGroupBoxes } from './canvas-view.js'
import { isStubTextNode } from './text-guard.js'

/**
 * 客户端瞬态节点判定：生成中的占位（isLoading / `pending-*` id）以及没有产物
 * URL 的 agent 媒体节点。它们只应存在于内存 —— 持久化前必须剔除，载入时也要
 * 丢弃（否则一次生成中途的保存就会让画布永久残留「黑块」节点）。
 */
export function isTransientNode(node: StudioCanvasNode): boolean {
  return node.isLoading === true
    || node.id.startsWith('pending-')
    || ((node.kind === 'image' || node.kind === 'video' || node.kind === 'audio') && node.url === undefined)
}

/**
 * 载入清洗 + 几何规范化：丢弃瞬态占位与历史版本误存盘的残缺节点（isLoading 等
 * 瞬态字段一并剥离），清掉模型写下的占位文案 / 占位剧本，恢复旧版写坏的分镜卡
 * 尺寸并清托盘几何。
 */
export function normalizeLoadedCanvasNodes(nodes: readonly StudioCanvasNode[]): StudioCanvasNode[] {
  const clean = nodes
    .filter(node => !isTransientNode(node) && !isStubTextNode(node))
    .map(node => {
      const { isLoading: _isLoading, progress: _progress, error: _error, errorCode: _errorCode, ...rest } = node
      return rest as StudioCanvasNode
    })
  return normalizeGroupBoxes(healShotCardGeometry(clean))
}

/** 两个 JSON 纯值是否等价（磁盘反序列化后数组 / 嵌套对象是新引用，故不能用 Object.is）。 */
function sameJsonValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) {
      if (!sameJsonValue(a[i], b[i])) return false
    }
    return true
  }
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
  const aObj = a as Record<string, unknown>
  const bObj = b as Record<string, unknown>
  const keys = Object.keys(aObj)
  if (keys.length !== Object.keys(bObj).length) return false
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(bObj, key)) return false
    if (!sameJsonValue(aObj[key], bObj[key])) return false
  }
  return true
}

/**
 * 按 id 复用未变节点引用；无增删改、顺序也一致时直接返回旧数组。
 *
 * 入参须已过同一套 `normalizeLoadedCanvasNodes`，否则字段差会被当成变化
 * （只是少一次复用，不会丢数据）。
 */
export function reuseUnchangedNodes(
  prev: readonly StudioCanvasNode[] | undefined,
  next: readonly StudioCanvasNode[],
): StudioCanvasNode[] {
  if (prev === undefined) return [...next]
  if (prev === next) return prev as StudioCanvasNode[]
  const byId = new Map(prev.map(node => [node.id, node]))
  // 长度不同时也必须逐节点复用 —— 新落一张卡就整表换新正是「闪一下」的元凶。
  let allReused = prev.length === next.length
  const merged = next.map((node, index) => {
    const old = byId.get(node.id)
    if (prev[index]?.id !== node.id) allReused = false
    if (old !== undefined && sameJsonValue(old, node)) return old
    allReused = false
    return node
  })
  return allReused ? (prev as StudioCanvasNode[]) : merged
}

/** 磁盘重载与当前 store 节点是否完全同构（含顺序）；同构时整次 setNodes 都可跳过。 */
export function sameCanvasNodes(
  prev: readonly StudioCanvasNode[] | undefined,
  loaded: readonly StudioCanvasNode[],
): boolean {
  return reuseUnchangedNodes(prev, normalizeLoadedCanvasNodes(loaded)) === prev
}
