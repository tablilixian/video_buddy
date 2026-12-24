/**
 * 项目级输出规格（画幅 + 分辨率档 + 像素尺寸 + 帧率）的唯一解析入口。
 *
 * 背景：此前创建页只把画幅/清晰度写进 plan，生成链读 plan，但 web-native 渲染
 * 固定按 `data-canvas` × quality 倍率出片，`compose_video` 又固定按
 * `OUTPUT_ASPECT_SIZES` 的 1080 画布出片 —— 三套尺寸体系互不相认。用户在创建页
 * 选了 480P，生成节点是 480P，成片却可能变成 1080P 或 4K。
 *
 * 本模块把「用户选定的输出规格」收成一份纯函数解析结果：所有渲染/合成/生成环节
 * 都应读取它，而不是各自维护默认尺寸。
 */
import {
  DEFAULT_VIDEO_RESOLUTION_ID,
  frameOf,
  normalizeResolutionId,
  type ResolutionId,
} from './resolution-tiers.js'

export const OUTPUT_ASPECT_RATIOS = ['16:9', '9:16', '1:1'] as const
export type OutputAspectRatio = (typeof OUTPUT_ASPECT_RATIOS)[number]

/** 项目未显式选择画幅时的兜底。 */
export const DEFAULT_OUTPUT_ASPECT_RATIO: OutputAspectRatio = '16:9'

/** 项目未显式选择帧率时的默认输出帧率（web-native / compose 兜底同源）。 */
export const DEFAULT_OUTPUT_FPS = 30

/** 输出规格：项目创建时选定的格式与尺寸，下游全链路共同遵守。 */
export interface OutputSpec {
  readonly aspectRatio: OutputAspectRatio
  readonly resolution: ResolutionId
  readonly width: number
  readonly height: number
  readonly fps: number
}

export interface OutputSize {
  readonly width: number
  readonly height: number
}

/** 画幅值归一；未知值返回 undefined（调用方按优先级回落，不静默冒充）。 */
export function normalizeOutputAspectRatio(value: unknown): OutputAspectRatio | undefined {
  return typeof value === 'string' && (OUTPUT_ASPECT_RATIOS as readonly string[]).includes(value)
    ? value as OutputAspectRatio
    : undefined
}

/** 从画布像素反推画幅（仅用于老项目 plan 缺画幅时的兼容兜底）。 */
export function outputAspectRatioOfCanvas(canvas: OutputSize): OutputAspectRatio {
  if (canvas.width === canvas.height) return '1:1'
  return canvas.width > canvas.height ? '16:9' : '9:16'
}

export interface ResolveOutputSpecInput {
  /** 项目创建页选择的画幅（`project.plan.aspectRatio`）。 */
  readonly aspectRatio?: unknown
  /** 老项目兼容：plan 没写画幅时从页面 `data-canvas` 反推。 */
  readonly canvasAspect?: unknown
  /** 项目创建页选择的视频分辨率档（`project.plan.videoResolution`）。 */
  readonly resolution?: unknown
  /** 设置页「视频默认分辨率」—— 仅当项目没有显式选择时生效。 */
  readonly settingResolution?: unknown
  /** 调用方兜底（缺省用视频出厂默认 1080P）。 */
  readonly fallbackResolution?: unknown
  /** 输出帧率；非法/缺省用 DEFAULT_OUTPUT_FPS。 */
  readonly fps?: unknown
}

/**
 * 解析项目输出规格。优先级：
 * 项目预置（plan）> 设置页默认视频分辨率 > 视频出厂默认 1080P。
 *
 * 像素尺寸直接取 H3 真值档位表（`resolution-tiers.ts` 的 `frames`），这样生成
 * 节点、HTML 渲染、成片合成三端拿到的宽高完全一致，不再出现 480P→1080P 的
 * 隐式放大或 `high` 默认 2x 出 4K。
 */
export function resolveOutputSpec(input: ResolveOutputSpecInput = {}): OutputSpec {
  const aspectRatio = normalizeOutputAspectRatio(input.aspectRatio)
    ?? normalizeOutputAspectRatio(input.canvasAspect)
    ?? DEFAULT_OUTPUT_ASPECT_RATIO
  const resolution = normalizeResolutionId(input.resolution)
    ?? normalizeResolutionId(input.settingResolution)
    ?? normalizeResolutionId(input.fallbackResolution)
    ?? DEFAULT_VIDEO_RESOLUTION_ID
  const frame = frameOf(resolution, aspectRatio)
  const fpsRaw = Number(input.fps)
  const fps = Number.isFinite(fpsRaw) && fpsRaw > 0 ? fpsRaw : DEFAULT_OUTPUT_FPS
  return {
    aspectRatio,
    resolution,
    width: frame.width,
    height: frame.height,
    fps,
  }
}

/** 输出规格 → 一行可读描述（提示词 / 回执 / 交付卡共用）。 */
export function describeOutputSpec(spec: OutputSpec): string {
  const label = spec.resolution === '480p' ? '480P' : spec.resolution === '720p' ? '720P' : '1080P'
  return `${spec.aspectRatio} · ${label} ⇒ ${String(spec.width)}×${String(spec.height)} @${String(spec.fps)}fps`
}
