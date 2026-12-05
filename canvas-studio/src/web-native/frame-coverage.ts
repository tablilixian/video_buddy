/**
 * 首帧 / 切点的「有效像素占比」判据（CV-502 · J1 / D3）。
 *
 * ## 它补的是哪一块
 *
 * 真机 session ca6489da：46 张封面亮像素占比 0–6.2%，其中 16 张为 0；终版 5 个硬切点里
 * 4 个切后首帧近乎全空。预检与渲染全绿 —— 因为「画面是不是空的」从来没有人判过。
 *
 * ## 判据口径（§10.1 / 复盘附录 B）
 *
 * - 缩略到 96×54 后逐点取灰度（Rec.601，与 `inspect-image` 同一公式）；
 * - **底色取缩略图四边像素的中位数**（不写死深色底 22–23：浅色底片会整帧判空）；
 * - 与底色灰度差超过阈值的点算「有效像素」；
 * - 占比 **< 2% 报 warning，不挡渲染**（D3：有意黑场的镜存在）。
 *
 * 封面走纯 JS PNG 解码（`inspect-image`），成片切点走 ffmpeg 抽帧；两条路统一回到
 * `measureCoverage()`，否则「封面 6% / 切点 0%」这种口径漂移会让人没法对账。
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodePng, type DecodedPng } from '../inspect-image.js'
import { runFfmpeg } from '../ffmpeg-run.js'

/** 缩略采样宽 / 高（与复盘附录 B 的 96×54 一致）。 */
export const COVERAGE_COLS = 96
export const COVERAGE_ROWS = 54
/** 与底色灰度差超过它才算「有内容」（0–255）。 */
export const COVERAGE_DELTA = 18
/** 低于这个占比就告警（D3：2%）。 */
export const MIN_SUBJECT_COVERAGE = 0.02

export interface FrameCoverage {
  /** 有效像素占比（0–1）。 */
  readonly coverage: number
  /** 推断出的底色灰度（0–255）。 */
  readonly background: number
  readonly threshold: number
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : sorted[middle] ?? 0
}

/** 缩略后逐点算有效像素占比（纯函数，可单测）。 */
export function measureCoverage(
  decoded: DecodedPng,
  options: { readonly delta?: number } = {},
): FrameCoverage {
  const delta = options.delta ?? COVERAGE_DELTA
  const { width, height, rgba } = decoded
  const cols = Math.min(COVERAGE_COLS, Math.max(2, width))
  const rows = Math.min(COVERAGE_ROWS, Math.max(2, height))
  const values: number[][] = []
  for (let row = 0; row < rows; row += 1) {
    const line: number[] = []
    const y = Math.min(height - 1, Math.round(((row + 0.5) * height) / rows))
    for (let col = 0; col < cols; col += 1) {
      const x = Math.min(width - 1, Math.round(((col + 0.5) * width) / cols))
      const at = (y * width + x) * 4
      line.push(0.299 * (rgba[at] ?? 0) + 0.587 * (rgba[at + 1] ?? 0) + 0.114 * (rgba[at + 2] ?? 0))
    }
    values.push(line)
  }
  const border: number[] = []
  for (const line of values) {
    border.push(line[0] ?? 0, line[line.length - 1] ?? 0)
  }
  border.push(...(values[0] ?? []), ...(values[values.length - 1] ?? []))
  const background = median(border)
  let hits = 0
  let total = 0
  for (const line of values) {
    for (const lum of line) {
      total += 1
      if (Math.abs(lum - background) > delta) hits += 1
    }
  }
  return { coverage: total === 0 ? 0 : hits / total, background: Math.round(background), threshold: delta }
}

/** PNG 字节 → 占比（封面用；解码失败返回 undefined，不连累渲染主链）。 */
export function measureCoverageOfPng(buf: Uint8Array, options: { readonly delta?: number } = {}): FrameCoverage | undefined {
  try {
    return measureCoverage(decodePng(buf), options)
  } catch {
    return undefined
  }
}

export interface CoverageVerdict {
  readonly ok: boolean
  /** 人读的一句话（回执直接用）。 */
  readonly note: string
}

/** 占比判定（D3：< 2% 只 warning，不挡渲染）。 */
export function judgeFrameCoverage(coverage: FrameCoverage, label = '首帧'): CoverageVerdict {
  const percent = (coverage.coverage * 100).toFixed(1)
  if (coverage.coverage >= MIN_SUBJECT_COVERAGE) {
    return { ok: true, note: `${label}有效像素 ${percent}%（底色灰度 ${String(coverage.background)}）` }
  }
  return {
    ok: false,
    note: `⚠ ${label}有效像素只有 ${percent}%（< ${String(MIN_SUBJECT_COVERAGE * 100)}%，底色灰度 ${String(coverage.background)}）`
      + ' —— 画面近乎全空。若是**有意黑场**可忽略；否则检查：主体是否在首帧就已入场、入场动画是否用了 `opacity:0` + 长 delay。',
  }
}

/**
 * 从视频抽一帧算占比。失败返回 undefined（判据是旁证，不该让拼片/渲染失败）。
 */
export async function measureCoverageAtTime(
  sourcePath: string,
  timeSec: number,
  ffmpegPath: string,
  options: { readonly delta?: number } = {},
): Promise<FrameCoverage | undefined> {
  const dir = await mkdtemp(join(tmpdir(), 'wn-coverage-'))
  try {
    const outPath = join(dir, 'frame.png')
    const run = await runFfmpeg(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      // `-ss` 放 `-i` 前：4K 片逐切点判不需要逐帧精确到毫秒，快一个数量级。
      '-ss', Math.max(0, timeSec).toFixed(3),
      '-i', sourcePath,
      '-frames:v', '1',
      outPath,
    ], 30_000)
    if (run.code !== 0) return undefined
    return measureCoverageOfPng(await readFile(outPath), options)
  } catch {
    return undefined
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 各镜时长 → 硬切点时刻（不含 0 与片尾）。 */
export function cutTimesOf(durations: readonly number[]): number[] {
  const cuts: number[] = []
  let elapsed = 0
  for (const duration of durations) {
    elapsed += duration
    cuts.push(Math.round(elapsed * 1000) / 1000)
  }
  cuts.pop()
  return cuts
}
