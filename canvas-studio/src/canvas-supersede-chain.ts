/**
 * supersededBy 追代链的唯一解析器（CV-475，2026-11-28 代码审查批）。
 *
 * 为什么必须是根级纯模块：同一字段此前**三处三种防护强度**——
 *  - `canvas-waterfall.ts` resolveSuccessorEnd：无 visited、无深度上限 ⇒ 成环**无限循环**；
 *  - `canvas-view.ts` resolveSuccessor：同样裸奔 ⇒ 成环无限循环；
 *  - `shot-versions.ts` latestActiveOf：有 MAX_CHAIN_DEPTH=64 ⇒ 环安全但常量私有。
 * 而 `foldSuperseded` 默认开（CanvasSurface）+ 历程视图是默认主视图 ⇒ 一份脏数据
 * （手改 canvas.json / 未来写坏链）就能让**打开项目即冻结主线程**。本模块把
 * 防护收敛成一份：visited 集合 + 深度上限双保险，三处共用。
 *
 * 契约：**成环 / 断链（取代者不在表内）/ 超深 ⇒ undefined（按断链处理）**。
 * 调用方对 undefined 的既有兜底是「按普通节点处理」（canvas-view 注释原话），
 * 语义安全。环检出时 `console.warn` 一次（有界去重，对齐 projects.ts
 * `warnOnDroppedCanvasContent` 的做法——静默修复等于没人知道数据脏了）。
 *
 * ⚠️ 披露（P2-7，第二轮 review）：两处调用点的**链中间断链**行为由此变更——
 * 旧实现中途断链返回「最后可达节点」，本契约改返回 undefined（按普通节点处理）。
 * 首跳断链旧行为本就是 undefined，不受影响。方向可辩护（脏数据下按普通节点
 * 处理比钉到可疑节点安全），但这是行为变更而非纯重构。
 *
 * 注意：`latestActiveOf`（shot-versions）语义不同——它有「链上首个 active 即返回」
 * 的早退且断链本来就返回 undefined，只与本模块共享深度常量，不走本函数
 * （强行统一会改变它的早退语义，得不偿失）。
 *
 * 反向变异靶（tests/canvas-supersede-chain.test.mjs）：删掉 visited 集合 / 深度上限
 * ⇒ 成环用例挂死变红（测试有 1s watchdog）。
 */

import type { StudioCanvasNode } from './contracts/canvas.js'

/** 追代链深度上限：正常链（故事版重新 seed）≤ 3~4 层，64 已经是极端宽限。 */
export const MAX_SUPERSEDE_CHAIN_DEPTH = 64

/** 环告警的去重账本（有界：最多记 8 个不同环，超出后不再告警——防刷屏）。 */
const warnedCycles = new Set<string>()
const MAX_WARNED_CYCLES = 8

/** 成环告警（每个不同的环只告一次，进程级）。 */
function warnCycleOnce(members: string[]): void {
  const key = [...members].sort().join('→')
  if (warnedCycles.has(key) || warnedCycles.size >= MAX_WARNED_CYCLES) return
  warnedCycles.add(key)
  console.warn(`[canvas-supersede-chain] supersededBy 成环（按断链处理，链上节点不参与取代定位）：${members.join(' → ')}`)
}

/**
 * 沿 `supersededBy` 追到链尾（A←B←C 取 C）。
 * 断链 / 成环 / 超深 ⇒ undefined；`node.supersededBy === undefined` ⇒ undefined（无取代者）。
 */
export function resolveSupersedeChainEnd(
  node: StudioCanvasNode,
  byId: ReadonlyMap<string, StudioCanvasNode>,
): StudioCanvasNode | undefined {
  if (node.supersededBy === undefined) return undefined
  const visited = new Set<string>([node.id])
  let current: StudioCanvasNode | undefined = byId.get(node.supersededBy)
  for (let depth = 0; depth < MAX_SUPERSEDE_CHAIN_DEPTH; depth += 1) {
    if (current === undefined) return undefined // 断链：取代者不在表内
    if (visited.has(current.id)) {
      warnCycleOnce([...visited, current.id])
      return undefined // 成环：按断链处理
    }
    visited.add(current.id)
    if (current.supersededBy === undefined) return current // 链尾
    current = byId.get(current.supersededBy)
  }
  warnCycleOnce([...visited])
  return undefined // 超深：按断链处理
}

/**
 * 是否存在取代环（供载入期自检与告警）。返回环成员 id 列表（按发现序）；
 * 无环返回 null。当前仅以纯函数 + 测试落位，画布载入自检的接线随后续批。
 */
export function findSupersedeCycle(nodes: readonly StudioCanvasNode[]): string[] | null {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const globalVisited = new Set<string>()
  for (const node of nodes) {
    if (globalVisited.has(node.id)) continue
    const path: string[] = []
    const localIndex = new Map<string, number>()
    let current: StudioCanvasNode | undefined = node
    for (let depth = 0; depth < MAX_SUPERSEDE_CHAIN_DEPTH; depth += 1) {
      if (current === undefined) break
      if (localIndex.has(current.id)) {
        return path.slice(localIndex.get(current.id) as number)
      }
      if (globalVisited.has(current.id)) break // 已确认无环的前缀
      localIndex.set(current.id, path.length)
      path.push(current.id)
      globalVisited.add(current.id)
      current = current.supersededBy === undefined ? undefined : byId.get(current.supersededBy)
    }
  }
  return null
}
