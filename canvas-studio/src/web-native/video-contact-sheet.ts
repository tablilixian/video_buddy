/**
 * 视频选段拼贴图（2026-12-24 · Phase 2）。
 *
 * 真机「反复截图分析图片」里有 24 次帧图 + 21 次 `ffmpeg tile` 拼贴，用途是
 * **从官网演示视频里挑哪一秒适合入镜**，与站点资源提取不同源。本模块把「多次
 * bash ffmpeg + 多次 read_image」收敛成「每视频一次拼贴 + 一次读图」，回执附
 * 格号→秒数映射，模型据此直接写 `data-wn-start` / `data-wn-end`。
 *
 * 纯规划函数 `contactSheetPlan` 与 ffmpeg 执行分离，便于单测与反向变异。
 */
import { existsSync } from 'node:fs'
import { runFfmpeg, resolveFfmpegPath, probeMediaInfo } from '../ffmpeg-run.js'
import { throwError } from '../error-system.js'

export interface ContactSheetPlan {
  /** 采样间隔（秒），由片长与目标帧数均分反推，保证铺满全片。 */
  intervalSec: number
  frameCount: number
  cols: number
  rows: number
  width: number
  timeline: Array<{ index: number; atSec: number }>
}

export interface ContactSheetOptions {
  /** 每秒采样帧数，缺省 1/3（每 3 秒一格）。 */
  fps?: number
  cols?: number
  rows?: number
  width?: number
}

const DEFAULT_FPS = 1 / 3
const DEFAULT_COLS = 4
const DEFAULT_ROWS = 4
const DEFAULT_WIDTH = 320
const MIN_INTERVAL_SEC = 0.1

/**
 * 按实测片长规划拼贴格数与每格时间点。格数始终 ≤ cols×rows，且timeline 给出
 * 每格对应秒数，避免依赖 ffmpeg drawtext 字体（本机字体不确定，易碎）。
 */
export function contactSheetPlan(durationSec: number, options: ContactSheetOptions = {}): ContactSheetPlan {
  const cols = Math.max(1, Math.min(8, Math.floor(options.cols ?? DEFAULT_COLS)))
  const rows = Math.max(1, Math.min(8, Math.floor(options.rows ?? DEFAULT_ROWS)))
  const width = Math.max(120, Math.min(960, Math.floor(options.width ?? DEFAULT_WIDTH)))
  const fps = typeof options.fps === 'number' && Number.isFinite(options.fps) && options.fps > 0
    ? options.fps
    : DEFAULT_FPS
  const capacity = cols * rows
  const duration = Math.max(0, durationSec)
  const frameCount = Math.max(1, Math.min(capacity, Math.ceil(duration * fps)))
  const intervalSec = duration > 0 ? Math.max(MIN_INTERVAL_SEC, duration / frameCount) : 0
  const timeline = Array.from({ length: frameCount }, (_, i) => ({
    index: i + 1,
    atSec: Number(Math.min(duration, i * intervalSec).toFixed(2)),
  }))
  return { intervalSec: Number(intervalSec.toFixed(4)), frameCount, cols, rows, width, timeline }
}

export interface BuildContactSheetInput {
  sourcePath: string
  outputPath: string
  plan: ContactSheetPlan
  signal?: AbortSignal | undefined
}

/** 执行一次 ffmpeg 拼贴并返回输出路径；失败抛中文可读错误（含 ffmpeg 尾部日志）。 */
export async function buildContactSheet(input: BuildContactSheetInput): Promise<string> {
  const { sourcePath, outputPath, plan, signal } = input
  const vf = `fps=${String(plan.intervalSec)},scale=${String(plan.width)}:-2,tile=${String(plan.cols)}x${String(plan.rows)}`
  const result = await runFfmpeg(
    resolveFfmpegPath(),
    ['-hide_banner', '-loglevel', 'error', '-i', sourcePath, '-vf', vf, '-frames:v', '1', '-y', outputPath],
    120_000,
    signal,
  )
  if (result.code !== 0 || !existsSync(outputPath)) {
    throwError('CS-WEB-004', {
      detail: `视频拼贴图生成失败（ffmpeg code=${String(result.code)}）：${result.stderr.trim().slice(-400) || '无输出文件'}`,
    })
  }
  return outputPath
}

/** 探测时长并生成拼贴图，返回规划（含格号→秒数映射）。 */
export async function makeVideoContactSheet(
  sourcePath: string,
  outputPath: string,
  options: ContactSheetOptions,
  signal?: AbortSignal,
): Promise<ContactSheetPlan> {
  const info = await probeMediaInfo(sourcePath, undefined, signal)
  if (!(info.duration > 0)) throwError('CS-WEB-004', { detail: '无法探测视频时长，不能生成选段拼贴图' })
  const plan = contactSheetPlan(info.duration, options)
  await buildContactSheet({ sourcePath, outputPath, plan, signal })
  return plan
}
