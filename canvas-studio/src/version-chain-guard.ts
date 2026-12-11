/**
 * REQ-042 阶段 3（CV-516）：`replaces` 链对账（生成侧前置守卫）。
 *
 * `planSupersede` 原来只验 `replaces` 指向的节点存在且种类匹配，不验它是否
 * 已经废弃。真机上 agent 拿早期 `list_shots` 回执里的旧 id 再传 replaces，
 * 结果「用旧版本的身份发新版本的片」，版本链指向一个早已失效的中间节点。
 * 本模块把「目标必须当前有效」收成一处纯判据 + 一处 IO 包装：
 * - 纯函数给测试/调用方复用；
 * - IO 包装在**花钱之前**拒收，文案指路 `list_shots`（不叫模型换参数碰运气）。
 *
 * 存量宽容：目标不存在 / 种类不匹配 → 不动（与旧 `planSupersede` 行为一致，
 * 那种情况本来就忽略 replaces；前置守卫也不为此制造新红字）。
 */
import { isActiveShot } from './shot-versions.js'
import type { StudioCanvasNode } from './contracts/canvas.js'
import type { ProjectRegistry } from './projects.js'
import { throwError } from './error-system.js'

/** `replaces` 指向废弃节点时的可操作文案；`null` = 可以放行。 */
export function deprecatedReplacesNotice(
  nodes: readonly StudioCanvasNode[],
  replaces: string | undefined,
  kind: 'video' | 'image' = 'video',
): string | null {
  if (replaces === undefined) return null
  const target = nodes.find((node) => node.id === replaces)
  if (target === undefined || target.kind !== kind || isActiveShot(target)) return null
  const reason = target.retired === true ? '已手动作废' : '已被新版取代'
  return `replaces 指向的节点 ${replaces} ${reason}（不是当前有效版本）。请先调 list_shots 取该镜仍在生效的节点 id 再重试；同镜位重出若不特别指定版本，也可以直接省略 replaces —— Host 会按 (镜位, 段号) 自动取代旧版。`
}

/** 生成工具执行前调用：不合法即拒收，绝不带着旧身份花钱。 */
export async function assertReplacesActive(
  registry: ProjectRegistry,
  projectId: string,
  replaces: string | undefined,
  kind: 'video' | 'image' = 'video',
): Promise<void> {
  if (replaces === undefined) return
  const nodes = (await registry.readCanvas(projectId)).nodes
  const notice = deprecatedReplacesNotice(nodes, replaces, kind)
  if (notice !== null) {
    throwError('CS-USER-ERR', { message: notice, detail: `stale replaces target: ${replaces}` })
  }
}
