/**
 * 视频节点输入卡的**形态判据**（2026-12-24 视频卡改版）。
 *
 * | 形态 | 判据 | 界面 |
 * |---|---|---|
 * | `generate` | `video_generate` / `video_composite`（可重放） | 生成片段编辑卡（现有 `NodeInputCard form="video"`，含母语 brief 编辑面） |
 * | `compose` | `compose`（`compose_video` 拼装成片，无 `videoRoute` 或非 remotion） | 成片轻量卡：来源片段 + 信息 + 交给 agent（**不给「重新合成」**） |
 * | `code` | `compose` + `videoRoute.route='remotion'`（`render_composition`），或 `attach_canvas_asset` + 整片 `videoRoute` | 代码成片卡：渲染路线 + 来源 + 交给 agent |
 * | `codeClip` | `attach_canvas_asset` + `videoRoute.scope='shot'`（`web_render_shot` 单镜） | 代码分镜片段卡：路线 + 镜号 + 来源分镜 + 交给 agent |
 * | `cut` | `cut_video`（本地 ffmpeg 裁切，无积分、不可重放） | 视频裁剪卡：来源 + 区间 + 重新裁剪 |
 * | `agent` | 其余无生成参数的视频（上传 / agent 下载 / 导入素材 / `subtitle_burn`） | 交给 agent 卡（字幕烧录按 Q3 也走此卡） |
 *
 * 判据只用节点自身的稳定字段（`kind` / `toolName` / `videoRoute` / `generationPrompt`），
 * 不看积分、不看账本 —— 与 `imageCardModeOf` / `audioCardModeOf` 同一纪律。
 */
import type { StudioCanvasNode, StudioCanvasVideoRoute, StudioCanvasVideoRouteKind } from './contracts/canvas.js'
import { isShotCard } from './contracts/canvas.js'
import { isReplayable, isVideoGenerationNode, parseGenerationParams } from './node-params.js'
import { formatAudioClock } from './audio-card-mode.js'

/** 视频节点的卡片形态（六形态）。 */
export type VideoCardMode = 'generate' | 'compose' | 'code' | 'codeClip' | 'cut' | 'agent'

/** 读取节点上的代码视频产线标记（字段缺失 / 取值非法返回 `null`，不猜）。 */
export function videoRouteOf(node: StudioCanvasNode): StudioCanvasVideoRoute | null {
  const route = node.videoRoute
  if (route === undefined || route === null) return null
  if (route.route !== 'web-native' && route.route !== 'remotion') return null
  const scope = route.scope === 'shot' ? 'shot' : 'film'
  const shotId = typeof route.shotId === 'string' && route.shotId.length > 0 ? route.shotId : undefined
  return {
    route: route.route,
    scope,
    ...(shotId !== undefined ? { shotId } : {}),
  }
}

/** 这张卡片该出哪种形态（非视频节点返回 `agent`，调用方按 kind 先行分流）。 */
export function videoCardModeOf(node: StudioCanvasNode): VideoCardMode {
  if (node.kind !== 'video') return 'agent'
  if (isVideoGenerationNode(node) && isReplayable(node)) return 'generate'
  const route = videoRouteOf(node)
  if (node.toolName === 'compose') return route?.route === 'remotion' ? 'code' : 'compose'
  if (node.toolName === 'attach_canvas_asset' && route !== null) {
    return route.route === 'web-native' && route.scope === 'shot' ? 'codeClip' : 'code'
  }
  if (node.toolName === 'cut_video') return 'cut'
  return 'agent'
}

/** 该形态是否走完整编辑卡（只有 `generate` 有可改提示词 / 母语 brief）。 */
export function videoCardIsEditable(mode: VideoCardMode): boolean {
  return mode === 'generate'
}

/** 视频来源标签（卡片头部来源 chip；文案走 studio.ui 字典）。 */
export type VideoSourceTag =
  | 'generated'
  | 'compose'
  | 'code'
  | 'codeClip'
  | 'upload'
  | 'download'
  | 'subtitle'
  | 'cut'
  | 'imported'

/**
 * 节点来源归类。判据只用节点上的稳定字段（`toolName` / `videoRoute` / `origin` /
 * `generationPrompt`）：
 * - `cut_video` → 裁剪；
 * - `subtitle_burn` → 字幕烧录；
 * - `video_generate` / `video_composite` → AI 生成；
 * - `compose` + `videoRoute.route='remotion'` → 代码成片；普通 `compose` → 拼装成片；
 * - `attach_canvas_asset` + `videoRoute` → 代码成片 / 代码片段；
 * - `upload_video` → 用户上传；`download_video` → agent 下载；
 * - `origin:'manual'` 且无 `toolName` → 用户上传；
 * - 其余有 `toolName` 且有 `generationPrompt` → AI 生成；
 * - 其余（agent 挂进来的本地素材等）→ 导入素材。
 */
export function videoSourceTagOf(node: StudioCanvasNode): VideoSourceTag {
  if (node.toolName === 'cut_video') return 'cut'
  if (node.toolName === 'subtitle_burn') return 'subtitle'
  if (isVideoGenerationNode(node)) return 'generated'
  const route = videoRouteOf(node)
  if (node.toolName === 'compose') return route?.route === 'remotion' ? 'code' : 'compose'
  if (node.toolName === 'attach_canvas_asset' && route !== null) {
    return route.scope === 'shot' ? 'codeClip' : 'code'
  }
  if (node.toolName === 'upload_video') return 'upload'
  if (node.toolName === 'download_video') return 'download'
  if (node.origin === 'manual' && node.toolName === undefined) return 'upload'
  if (node.toolName !== undefined && node.generationPrompt !== undefined) return 'generated'
  return 'imported'
}

/** 代码路线 → 展示文案 key 用的稳定枚举（web-native / remotion）。 */
export function videoRouteKindOf(node: StudioCanvasNode): StudioCanvasVideoRouteKind | null {
  return videoRouteOf(node)?.route ?? null
}

/** 裁剪节点记录的区间（秒，左闭右开）。 */
export interface VideoCutRange {
  readonly start: number
  readonly end: number
}

/**
 * 裁剪节点 → 裁剪区间。三路兜底（与 `cutRangeOf` 同款）：
 * ① 落盘的 `generationPrompt` 里的 `{start, end}`（精确值）；
 * ② 节点标题里的「裁剪 a–b s」（存量 / agent 落节点只有这个）；
 * ③ 都读不到 → `{start: 0, end: node.duration ?? 0}`。
 */
export function videoCutRangeOf(node: StudioCanvasNode): VideoCutRange {
  const params = parseGenerationParams(node.generationPrompt)
  if (params !== null) {
    const start = typeof params.start === 'number' && Number.isFinite(params.start) ? params.start : null
    const end = typeof params.end === 'number' && Number.isFinite(params.end) ? params.end : null
    if (start !== null && end !== null) return { start, end }
  }
  const match = /裁剪\s*([\d.]+)\s*[–—~\-]\s*([\d.]+)\s*s/.exec(node.title ?? '')
  if (match !== null) {
    const start = Number(match[1])
    const end = Number(match[2])
    if (Number.isFinite(start) && Number.isFinite(end)) return { start, end }
  }
  const duration = typeof node.duration === 'number' && Number.isFinite(node.duration) && node.duration > 0 ? node.duration : 0
  return { start: 0, end: duration }
}

/** 裁剪区间的最小间隔（秒）：起止点不可重合（与音频裁剪同一口径）。 */
export const VIDEO_CUT_MIN_GAP = 0.1

/** 裁剪时间吸附精度：0.1 秒，与输入框 / 展示的一位小数一致。 */
function snapVideoCutTime(value: number): number {
  return Math.round(value * 10) / 10
}

/** 起点夹紧：吸附 0.1s 后落在 `[0, end - 0.1]`；终点缺失 / 异常时退回 0。 */
export function clampVideoCutStart(value: number, end: number): number {
  const snapped = snapVideoCutTime(Number.isFinite(value) ? value : 0)
  const max = Math.max(0, snapVideoCutTime((Number.isFinite(end) ? end : 0) - VIDEO_CUT_MIN_GAP))
  return Math.min(max, Math.max(0, snapped))
}

/** 终点夹紧：吸附 0.1s 后落在 `[start + 0.1, duration]`；源长不足最小间隔时退回源长。 */
export function clampVideoCutEnd(value: number, start: number, duration: number): number {
  const limit = Number.isFinite(duration) && duration > 0 ? duration : 0
  const snapped = snapVideoCutTime(Number.isFinite(value) ? value : 0)
  const min = Math.min(limit, snapVideoCutTime((Number.isFinite(start) ? start : 0) + VIDEO_CUT_MIN_GAP))
  return Math.min(limit, Math.max(min, snapped))
}

/**
 * 指针横坐标 → 裁剪时间：按时间条宽度比例映射到 `[0, duration]`，吸附 0.1s。
 * `rectWidth <= 0` 或源长无效时返回 0（避免除零产生 NaN）。
 */
export function videoCutTimeAtX(clientX: number, rectLeft: number, rectWidth: number, duration: number): number {
  if (!(rectWidth > 0) || !(duration > 0)) return 0
  const ratio = Math.min(1, Math.max(0, (clientX - rectLeft) / rectWidth))
  return snapVideoCutTime(ratio * duration)
}

/** 秒 → `mm:ss`（视频卡时长展示，与音频卡共用同一时钟口径）。 */
export function formatVideoClock(seconds: number): string {
  return formatAudioClock(seconds)
}

/**
 * 成片节点的来源片段反查：按 `sourceIds` 顺序返回仍在画布上的节点。
 * 缺省的来源（已删除）不伪造，调用方按数量差展示缺失提示。
 */
export function videoSourceNodesOf(
  node: StudioCanvasNode,
  allNodes: readonly StudioCanvasNode[],
): StudioCanvasNode[] {
  const result: StudioCanvasNode[] = []
  for (const id of node.sourceIds) {
    const hit = allNodes.find(candidate => candidate.id === id)
    if (hit !== undefined) result.push(hit)
  }
  return result
}

/**
 * 代码片段 / 代码成片的来源分镜卡反查：
 * ① `sourceIds` 里第一张分镜卡（`attach_canvas_asset` 带 `shotRefs` 时落的就是它）；
 * ② 退回 `generationPrompt.shotNodeIds` 里的第一张分镜卡（生成工具同款血缘字段）；
 * ③ 未命中返回 `null`（卡片显式展示「来源分镜卡已不在画布上」，不伪造）。
 */
export function videoShotCardOf(
  node: StudioCanvasNode,
  allNodes: readonly StudioCanvasNode[],
): StudioCanvasNode | null {
  for (const id of node.sourceIds) {
    const hit = allNodes.find(candidate => candidate.id === id)
    if (hit !== undefined && isShotCard(hit)) return hit
  }
  const params = parseGenerationParams(node.generationPrompt)
  const shotIds = params !== null && Array.isArray(params.shotNodeIds) ? params.shotNodeIds : []
  for (const id of shotIds) {
    if (typeof id !== 'string') continue
    const hit = allNodes.find(candidate => candidate.id === id)
    if (hit !== undefined && isShotCard(hit)) return hit
  }
  return null
}
