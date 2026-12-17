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
    // 取每格中心像素：用 floor 而不是 round —— 输入已经是 96×54 时 round(0.5)=1
    // 会跳过第 0 行/列并重复末行/列（rawvideo 缩略帧正是 96×54）。
    const y = Math.min(height - 1, Math.floor(((row + 0.5) * height) / rows))
    for (let col = 0; col < cols; col += 1) {
      const x = Math.min(width - 1, Math.floor(((col + 0.5) * width) / cols))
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
 *
 * **不经过任何图像编解码器**：随包 ffmpeg 没编入 PNG 编码器（无 zlib），旧实现
 * 抽 `.png` 会在真机全部静默失败（切点自检于是拿不到任何数据，曾被误报成
 * 「全部通过」）。这里让 ffmpeg 缩到判据口径 96×54 后直接吐 rawvideo RGBA
 * （rawvideo 是内置 muxer，无需编码器），再走同一个 `measureCoverage`。
 */
export async function measureCoverageAtTime(
  sourcePath: string,
  timeSec: number,
  ffmpegPath: string,
  options: { readonly delta?: number } = {},
): Promise<FrameCoverage | undefined> {
  const dir = await mkdtemp(join(tmpdir(), 'wn-coverage-'))
  try {
    const outPath = join(dir, 'frame.rgba')
    const run = await runFfmpeg(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      // `-ss` 放 `-i` 前：4K 片逐切点判不需要逐帧精确到毫秒，快一个数量级。
      '-ss', Math.max(0, timeSec).toFixed(3),
      '-i', sourcePath,
      '-frames:v', '1',
      '-vf', `scale=${String(COVERAGE_COLS)}:${String(COVERAGE_ROWS)}:flags=area`,
      '-pix_fmt', 'rgba',
      '-f', 'rawvideo',
      outPath,
    ], 30_000)
    if (run.code !== 0) return undefined
    const raw = await readFile(outPath)
    const expected = COVERAGE_COLS * COVERAGE_ROWS * 4
    if (raw.length !== expected) return undefined
    return measureCoverage({
      width: COVERAGE_COLS,
      height: COVERAGE_ROWS,
      rgba: new Uint8Array(raw),
      bitDepth: 8,
      colorType: 6,
    }, options)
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

/** 一个切点的汇总：`undefined` = 两帧都没测到（抽帧失败），**不能算通过**。 */
export interface CutCoverageSummary {
  readonly total: number
  readonly measured: number
  readonly unmeasured: number
  readonly blank: readonly { readonly cut: number; readonly coverage: number }[]
  /** 全部切点都测到且无压黑。 */
  readonly ok: boolean
  /** 回执那一行（未全过时带 ⚠ 前缀）。 */
  readonly note: string
}

/**
 * 汇总切点自检（纯函数）。
 *
 * 真机教训：旧实现把所有 `undefined`（抽帧失败）过滤掉后仍打印「全部通过」——
 * 假绿比告警更坏。这里把「未测到」单独计数并明确判 `ok:false`，文案里直说
 * 「不能算通过」，不让人把环境/解码失败当成画面没问题。
 */
export function summarizeCutCoverage(
  cuts: readonly number[],
  measured: readonly (number | undefined)[],
  options: { readonly minCoverage?: number } = {},
): CutCoverageSummary {
  const minCoverage = options.minCoverage ?? MIN_SUBJECT_COVERAGE
  const total = cuts.length
  const entries = cuts.map((cut, index) => ({ cut, coverage: measured[index] }))
  const known = entries.filter((entry): entry is { cut: number; coverage: number } => entry.coverage !== undefined)
  const unmeasured = total - known.length
  const blank = known.filter((entry) => entry.coverage < minCoverage)
  const percent = String(minCoverage * 100)
  const blankText = blank.map((entry) => `${entry.cut.toFixed(1)}s ${(entry.coverage * 100).toFixed(1)}%`).join(' / ')

  if (unmeasured > 0) {
    const parts: string[] = []
    if (blank.length > 0) parts.push(`另有 ${String(blank.length)} 个压黑（< ${percent}%）：${blankText}`)
    else if (known.length > 0) parts.push(`其余 ${String(known.length)} 个有效像素均 ≥ ${percent}%`)
    return {
      total,
      measured: known.length,
      unmeasured,
      blank,
      ok: false,
      note: `⚠ **切点自检**：${String(total)} 个切点中 ${String(unmeasured)} 个未测到（抽帧失败，不能算通过）`
        + `${parts.length === 0 ? '' : `；${parts.join('；')}`}`
        + ' —— 未测到的切点请先确认 ffmpeg 可用且成片可解码，不要把未测到当成通过。',
    }
  }
  if (blank.length > 0) {
    return {
      total,
      measured: known.length,
      unmeasured: 0,
      blank,
      ok: false,
      note: `⚠ **切点自检**：${String(total)} 个切点中 ${String(blank.length)} 个压黑（< ${percent}%）：${blankText}`
        + ' —— 若这些是**有意黑场**可忽略；否则检查切点两侧镜页的首帧/末帧是否用了 `opacity:0` 或长 delay 入场。',
    }
  }
  return {
    total,
    measured: known.length,
    unmeasured: 0,
    blank,
    ok: true,
    note: `**切点自检**：${String(total)} 个切点有效像素均 ≥ ${percent}%（全部通过）`,
  }
}
