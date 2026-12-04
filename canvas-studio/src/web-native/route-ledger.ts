/**
 * 按镜路线台账（CV-500 B1-3）—— 路线锁的机械层。
 *
 * ## 为什么需要它（B1-1 只锁住了「整片」）
 *
 * 意图卡的 `route` 只回答「这一片走哪条路」。但 `routing.ts` 的 `MIX_RULE` 明确
 * 同片允许**逐镜混排**：一镜 web-native HTML、一镜 Remotion manifest，最后在拼装层统一拼。
 * 如果只有整片级判据，混排片就没法表达 —— 要么被误杀，要么只能撒谎写 `route=mixed`
 * 却仍不知道哪一镜是哪条路。
 *
 * 所以再记一层**按 `shotId`** 的事实：哪一镜真的写过 web-native HTML。
 * 判据只用于「提示」与「定向告警」，**不做硬闸**：
 * - 台账只驻内存，插件重载即重置；
 * - 读不到就是读不到（fail-open），绝不因为台账缺失去拒一个老会话的渲染。
 *
 * ## 为什么不写进盘
 *
 * 它是**过程态**不是产物：镜页 HTML 在盘上就是 web-native 镜的事实证据
 * （`web-native/<shotId>/index.html` 存在即可判），台账只是省掉一次 IO 的加速层。
 * 落盘会引入「台账与盘上不一致时信谁」的第二个事实源 —— 这正是本批要消灭的东西。
 */

import type { RenderRoute } from '../spec-gate.js'

/** 每条会话的台账（键 = 会话键，与 spec-gate / probe-budget 同口径）。 */
interface RouteLedger {
  /** 已确认走过 web-native 的镜。 */
  readonly shots: Map<string, 'web-native'>
  /** 本会话是否出现过 Remotion 骨架（`scaffold_manifest` 成功）。 */
  remotionSeen: boolean
}

const ledgers = new Map<string, RouteLedger>()

/** 会话键为空时归入同一个桶（与 spec-gate 的 keyOf 同口径）。 */
function keyOf(key?: string): string {
  return key === undefined || key === '' ? '_current' : key
}

function ledgerOf(key?: string): RouteLedger {
  const id = keyOf(key)
  const found = ledgers.get(id)
  if (found !== undefined) return found
  const fresh: RouteLedger = { shots: new Map(), remotionSeen: false }
  ledgers.set(id, fresh)
  return fresh
}

/**
 * 记下「这一镜是 web-native 镜」（`web_write_shot_html` 成功后调用）。
 *
 * 只记 `web-native` 一种：Remotion 镜不需要按镜记 —— 走过 `scaffold_manifest` 就是
 * 项目级事实（{@link noteRemotionSeen}），而 Remotion 镜的产物本来就由 manifest 段表管。
 */
export function noteShotRoute(key: string | undefined, shotId: string, route: RenderRoute): void {
  const id = shotId.trim()
  if (id === '' || route !== 'web-native') return
  ledgerOf(key).shots.set(id, 'web-native')
}

/** 这一镜被记为哪条路（没记过 = undefined）。 */
export function shotRouteOf(key: string | undefined, shotId: string): RenderRoute | undefined {
  return ledgerOf(key).shots.get(shotId.trim())
}

/** 记下「本会话走过 Remotion 骨架」（`scaffold_manifest` 成功后调用）。 */
export function noteRemotionSeen(key?: string): void {
  ledgerOf(key).remotionSeen = true
}

/** 本会话是否走过 Remotion 骨架。 */
export function remotionSeenOf(key?: string): boolean {
  return ledgerOf(key).remotionSeen
}

/** 只读快照（测试与诊断用）。 */
export function routeLedgerSnapshot(key?: string): {
  readonly shots: readonly string[]
  readonly remotionSeen: boolean
} {
  const ledger = ledgerOf(key)
  return { shots: [...ledger.shots.keys()].sort(), remotionSeen: ledger.remotionSeen }
}

/** 测试辅助：清空全部台账（生产不调用）。 */
export function resetRouteLedgerForTests(): void {
  ledgers.clear()
}
