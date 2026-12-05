/**
 * web-native 渲染产物的版本链（CV-502 · T1 / D13）。
 *
 * ## 为什么必须单独写
 *
 * 真机会话 ca6489da：46 次渲染 ⇒ **138 个托盘成员**（46 成片 + 46 封面 + 46 抽帧评审）
 * 全部可见，`canvas.json` 181 个节点里 **0 个**带 `shotVersion / supersededBy / retired`。
 * 原因是 `web_render_shot` 走 `attachCanvasAsset`，而那条路径不碰版本链；生成工具
 * （`generate.ts` / `compose.ts`）才有 `planSupersede + applySupersede`。
 *
 * 本模块只服务「同一 `shotId` 的新成片取代旧成片」这一件事，**不塞进通用
 * `attachCanvasAsset`**：手工登记（`attach_canvas_asset`）不该自动取代，用户可能有意
 * 保留多个版本。
 *
 * ## 取代范围
 *
 * - 旧**成片**：同分镜卡 + `kind='video'` + 标题 `${shotId} 成片` + 仍有效 ⇒ `supersededBy`；
 * - 旧**伴随图**：同分镜卡 + `kind='image'` + 标题 `${shotId} 封面` / `抽帧评审` / `评审大图`
 *   ⇒ 一并 `supersededBy`（它们随所属成片一起被取代，否则托盘里还是 138 个成员）；
 * - 新成片：`shotVersion = 旧链最大 + 1`，`supersedes = 旧成片 id`。
 *
 * 画布默认过滤废弃节点（`isDeprecatedNode`），「显示废弃节点（N）」开关可回显；
 * `prune-retired` 能清理被取代的产物。
 */
import type { StudioCanvasNode } from '../contracts/canvas.js'
import { isActiveShot } from '../shot-versions.js'

export interface RenderVersionFacts {
  readonly shotId: string
  /** 这一镜的分镜卡 id（`judgeShotCardPointer` 的 `cardId`）。 */
  readonly shotCardIds: readonly string[]
  /** 本次新落卡的成片节点 id。 */
  readonly newVideoId: string
}

export interface RenderVersionPlan {
  /** 新成片的版本号（无旧版 ⇒ 1）。 */
  readonly version: number
  /** 被取代的旧成片 id。 */
  readonly supersededVideoIds: readonly string[]
  /** 随成片一起被取代的封面 / 评审图 id。 */
  readonly supersededCompanionIds: readonly string[]
}

function hasShotCard(node: StudioCanvasNode, shotCardIds: readonly string[]): boolean {
  if (shotCardIds.length === 0) return false
  return (node.sourceIds ?? []).some((id) => shotCardIds.includes(id))
}

function isRenderVideo(node: StudioCanvasNode, shotId: string): boolean {
  return node.kind === 'video' && node.title === `${shotId} 成片`
}

function isRenderCompanion(node: StudioCanvasNode, shotId: string): boolean {
  if (node.kind !== 'image') return false
  const title = node.title ?? ''
  return title.startsWith(`${shotId} 封面`)
    || title.startsWith(`${shotId} 抽帧评审`)
    || title.startsWith(`${shotId} 评审大图`)
}

/**
 * 规划版本链（纯函数）。只统计**仍有效**的旧节点；已被取代的 v1 不会让 v3 的版本号
 * 变成 4（链上最大版本按活动节点取，与「最新即当前」一致）。
 */
export function planRenderVersion(
  nodes: readonly StudioCanvasNode[],
  facts: RenderVersionFacts,
): RenderVersionPlan {
  const oldVideos = nodes.filter((node) => node.id !== facts.newVideoId
    && isActiveShot(node)
    && hasShotCard(node, facts.shotCardIds)
    && isRenderVideo(node, facts.shotId))
  const oldCompanions = nodes.filter((node) => node.id !== facts.newVideoId
    && isActiveShot(node)
    && hasShotCard(node, facts.shotCardIds)
    && isRenderCompanion(node, facts.shotId))
  const maxVersion = oldVideos.reduce((max, node) => Math.max(max, node.shotVersion ?? 1), 0)
  return {
    version: (maxVersion === 0 ? 0 : maxVersion) + 1,
    supersededVideoIds: oldVideos.map((node) => node.id),
    supersededCompanionIds: oldCompanions.map((node) => node.id),
  }
}

/** 应用版本链（纯函数，返回新数组；新节点已落盘、二次写盘补 supersededBy）。 */
export function applyRenderVersion(
  nodes: readonly StudioCanvasNode[],
  facts: RenderVersionFacts,
  plan: RenderVersionPlan,
): StudioCanvasNode[] {
  const superseded = new Set([...plan.supersededVideoIds, ...plan.supersededCompanionIds])
  return nodes.map((node) => {
    if (node.id === facts.newVideoId) {
      return {
        ...node,
        shotVersion: plan.version,
        ...(plan.supersededVideoIds.length === 0 ? {} : { supersedes: [...plan.supersededVideoIds] }),
      }
    }
    if (!superseded.has(node.id)) return node
    return { ...node, supersededBy: facts.newVideoId }
  })
}

/** 回执一句话：真实版本信息，而不是「按既有 replaces 规则」这种不成立的承诺。 */
export function renderVersionNote(plan: RenderVersionPlan): string {
  if (plan.supersededVideoIds.length === 0) return '第 1 版'
  return `第 ${String(plan.version)} 版，取代 ${String(plan.supersededVideoIds.length)} 个旧成片`
    + `${plan.supersededCompanionIds.length === 0 ? '' : ` + ${String(plan.supersededCompanionIds.length)} 个旧封面/评审图`}`
}
