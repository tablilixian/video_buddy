/**
 * 图片节点输入卡的**形态判据**（改版后：一张图对应三种面，不再有第四种空壳）。
 *
 * | 形态 | 判据 | 界面 |
 * |---|---|---|
 * | `edit` | 有可编辑的提示词字段（`promptFieldsOf` 非空） | 完整编辑卡：参考图 + 提示词 + 画幅/清晰度 + 重新生成 |
 * | `sheet` | `character_sheet` 且可重放（参数 `{image, step:'four-view'}`） | 轻量卡：来源图 + 固定价 + 重新生成 |
 * | `agent` | 其余无提示词的图片（上传 / agent 下载 / 抽末帧 / 导入素材…） | 交给 agent 处理卡：固定参考图 + 说明 + 发送给 agent |
 *
 * 为什么不再用「是否花了积分」作判据：积分是**结算结果**（节点上不存 credits，
 * 只能按 generationId 去账本查），拿它决定界面会让卡片在账本未加载 / 历史节点上
 * 闪烁；而「有没有可编辑提示词 / 是不是四视图」是节点自身的稳定事实。
 *
 * 为什么不再用 `isManualImportAsset` 一刀切隐藏卡片：上传图虽然不能重放，但用户
 * 对它最常见的动作是「让 agent 按我说的处理这张图」—— 隐藏卡片等于把这个入口
 * 也藏了。现在它有自己的「交给 agent 处理」卡。
 */

import type { StudioCanvasNode } from './contracts/canvas.js'
import { isReplayable, parseGenerationParams, promptFieldsOf, promptValueOf, referenceNamesOf, typedRefSourcesOf, withGenerationParam, withPromptField, withRefSources, withReferenceNames, type ReferenceSlot } from './node-params.js'
import { resolveResolution } from './resolution-resolve.js'
import type { ResolutionId } from './resolution-tiers.js'

/** 图片节点的卡片形态（video / audio 节点恒为 `edit`，走各自既有形态）。 */
export type ImageCardMode = 'edit' | 'sheet' | 'agent'

/**
 * 这张卡片该出哪种形态。
 *
 * 纯函数、无运行时依赖（client 与 node --test 共用同一份判据）。
 */
export function imageCardModeOf(node: StudioCanvasNode): ImageCardMode {
  if (node.kind !== 'image') return 'edit'
  if (promptFieldsOf(node).length > 0) return 'edit'
  if (node.toolName === 'character_sheet' && isReplayable(node)) return 'sheet'
  return 'agent'
}

/** 图片来源标签（卡片头部的来源 chip；具体文案走 studio.ui 字典）。 */
export type ImageSourceTag = 'upload' | 'download' | 'frame' | 'generated' | 'imported'

/**
 * 节点来源归类。判据只用节点上的稳定字段（`toolName` / `origin` / `generationPrompt`）：
 * - `extract_last_frame` → 抽末帧；
 * - `download_image` → agent 下载；
 * - `origin:'manual'` 且无 `toolName` → 用户上传；
 * - 有 `toolName` 且有 `generationPrompt` → AI 生成；
 * - 其余（如 agent 用 `attach_canvas_asset` 挂进来的本地素材）→ 导入素材。
 */
export function imageSourceTagOf(node: StudioCanvasNode): ImageSourceTag {
  if (node.toolName === 'extract_last_frame') return 'frame'
  if (node.toolName === 'download_image' || node.toolName === 'download_site_video') return 'download'
  if (node.origin === 'manual' && node.toolName === undefined) return 'upload'
  if (node.toolName !== undefined && node.generationPrompt !== undefined) return 'generated'
  return 'imported'
}

/**
 * 四视图节点的来源图反查。
 *
 * `character_sheet` 的参数只有 `{image, step}`（外加可选的 `refSources`）：
 * ① `refSources` 里 `handle === image` 的 `sourceRef` 指向画布节点 → 按 id 命中；
 * ② 退回 `filename === image` 的节点（旧数据无来源记录）；
 * ③ 再退回血缘 `sourceIds` 的第一个存活节点。
 * 未命中返回 `null`（卡片显式展示「来源已不在画布上」，不伪造来源）。
 */
export function sheetSourceNodeOf(
  node: StudioCanvasNode,
  nodes: readonly StudioCanvasNode[],
): StudioCanvasNode | null {
  const params = parseGenerationParams(node.generationPrompt)
  if (params !== null) {
    const image = typeof params.image === 'string' ? params.image : ''
    if (image !== '') {
      const typed = typedRefSourcesOf(node.generationPrompt).find(entry => entry.handle === image)
      if (typed !== undefined && !typed.sourceRef.startsWith('lib:')) {
        const byId = nodes.find(candidate => candidate.id === typed.sourceRef)
        if (byId !== undefined) return byId
      }
      const byFilename = nodes.find(candidate => candidate.filename === image)
      if (byFilename !== undefined) return byFilename
    }
  }
  for (const id of node.sourceIds) {
    const hit = nodes.find(candidate => candidate.id === id)
    if (hit !== undefined) return hit
  }
  return null
}

/** 节点创建时间 → `MM-DD HH:mm`（本地时区；卡片头部 meta 用）。 */
export function formatCardTime(createdAt: number): string {
  if (!Number.isFinite(createdAt) || createdAt <= 0) return ''
  const date = new Date(createdAt)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 节点展示尺寸（优先实测分辨率 `mediaWidth × mediaHeight`，缺省退回节点框）。 */
export function nodeSizeTextOf(node: StudioCanvasNode): string {
  const width = node.mediaWidth ?? Math.round(node.width)
  const height = node.mediaHeight ?? Math.round(node.height)
  return `${Math.round(width)} × ${Math.round(height)}`
}

/* ===================== 图片编辑卡：原始设置快照 / 已修改 / 恢复原设置 ===================== */

/** 编辑卡「原始设置」快照：提示词、参考图、画幅、清晰度（四项任一变化 = 已修改）。 */
export interface ImageEditSnapshot {
  readonly nodeId: string
  readonly prompt: string
  readonly aspectRaw: string
  readonly resolutionRaw: string
  readonly resolutionId: ResolutionId
  readonly refs: readonly string[]
}

/** 档位继承来源（与 NodeInputCardProps.resolutionInherit 同形）。 */
export interface ImageEditInherit {
  readonly plan?: ResolutionId | undefined
  readonly settings?: ResolutionId | undefined
}

/** 取当前节点状态的快照（卡片打开时记一次，作为「原设置」基准）。 */
export function imageEditSnapshotOf(node: StudioCanvasNode, inherit?: ImageEditInherit): ImageEditSnapshot {
  const aspectRaw = promptValueOf(node, 'aspectRatio')
  const resolutionRaw = promptValueOf(node, 'resolution')
  return {
    nodeId: node.id,
    prompt: promptValueOf(node, 'prompt'),
    aspectRaw,
    resolutionRaw,
    resolutionId: resolveResolution({
      nodeValue: resolutionRaw || undefined,
      planValue: inherit?.plan,
      settingValue: inherit?.settings,
    }).id,
    refs: [...referenceNamesOf(node.generationPrompt)],
  }
}

/** 当前设置相对原始快照是否已修改（提示词草稿 / 参考图 / 画幅 / 生效清晰度）。 */
export function imageEditModifiedOf(origin: ImageEditSnapshot, current: ImageEditSnapshot): boolean {
  if (origin.nodeId !== current.nodeId) return false
  if (origin.prompt !== current.prompt) return true
  if ((origin.aspectRaw || '16:9') !== (current.aspectRaw || '16:9')) return true
  if (origin.resolutionId !== current.resolutionId) return true
  if (origin.refs.length !== current.refs.length) return true
  return origin.refs.some((ref, index) => ref !== current.refs[index])
}

/**
 * 恢复原设置：把提示词 / 参考图 / 画幅 / 清晰度写回原始快照（一次写回，不产生半截状态）。
 * 返回新的 generationPrompt 串；无法解析或恢复失败返回 null（调用方不写）。
 */
export function restoreImageEditRaw(
  raw: string | undefined,
  origin: ImageEditSnapshot,
  slot: ReferenceSlot | null,
): string | null {
  if (raw === undefined) return null
  let next: string | null = withPromptField(raw, 'prompt', origin.prompt)
  if (next === null) return null
  next = origin.aspectRaw === ''
    ? withGenerationParam(next, 'aspectRatio', undefined)
    : withPromptField(next, 'aspectRatio', origin.aspectRaw)
  if (next === null) return null
  next = withGenerationParam(next, 'resolution', origin.resolutionRaw === '' ? undefined : origin.resolutionRaw)
  if (next === null) return null
  if (slot !== null) {
    const restored = withReferenceNames(next, slot, origin.refs)
    if (restored === null) return null
    next = restored
    const kept = typedRefSourcesOf(next).filter(entry => origin.refs.includes(entry.handle))
    const withSources = withRefSources(next, kept)
    if (withSources !== null) next = withSources
  }
  return next
}
