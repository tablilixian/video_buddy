/**
 * 逐镜旁白覆盖度（CV-502 · N2 / 复盘 §3.4）。
 *
 * 真机 ca6489da：流畅讲解版里 S5、S6 各空 39%，用户听出来的 —— 手工混音管线只验了
 * 「旁白不跨屏」这个上界，没人验下界（这一镜到底有没有人声）。
 *
 * 判据：按镜窗口统计**非静音**时长占比，< 60% 报 warning（只提示、不挡交付）。
 * 静音检测只跑一遍旁白源（`silencedetect`），把静音区间与各镜窗口求交 —— 不按镜起
 * 6 次 ffmpeg，长片也不会因此变慢。
 */

import { runFfmpeg } from '../ffmpeg-run.js'

/** 旁白占用率下限（复盘 §7 的 60%）。 */
export const NARRATION_COVERAGE_MIN = 0.6
/** 静音判定的电平阈值（dB）与最短时长（秒）。与 ffmpeg 的 `silencedetect` 同口径。 */
export const SILENCE_NOISE_DB = -35
export const SILENCE_MIN_SEC = 0.35

export interface ShotWindow {
  readonly shotId: string
  readonly startSec: number
  readonly endSec: number
}

export interface SilenceInterval {
  readonly startSec: number
  readonly endSec: number
}

/** 解析 `silencedetect` 的 stderr。没有 `silence_end` 的开放区间按文件末尾处理（`endSec: Infinity`）。 */
export function parseSilenceDetect(stderr: string): SilenceInterval[] {
  const intervals: SilenceInterval[] = []
  let open: number | undefined
  for (const line of stderr.split('\n')) {
    const start = /silence_start:\s*(-?\d+(?:\.\d+)?)/u.exec(line)
    if (start !== null) {
      open = Math.max(0, Number(start[1]))
      continue
    }
    const end = /silence_end:\s*(-?\d+(?:\.\d+)?)/u.exec(line)
    if (end !== null) {
      const endSec = Math.max(0, Number(end[1]))
      intervals.push({ startSec: open ?? 0, endSec })
      open = undefined
    }
  }
  if (open !== undefined) intervals.push({ startSec: open, endSec: Number.POSITIVE_INFINITY })
  return intervals
}

/** 窗口内静音总时长（区间求交；开放区间用窗口右端封口）。 */
export function silenceSecondsIn(window: ShotWindow, silences: readonly SilenceInterval[]): number {
  let total = 0
  for (const silence of silences) {
    const start = Math.max(window.startSec, silence.startSec)
    const end = Math.min(window.endSec, silence.endSec)
    if (end > start) total += end - start
  }
  return total
}

export interface WindowCoverage {
  readonly shotId: string
  readonly startSec: number
  readonly endSec: number
  /** 非静音占比（0–1）；窗口非法时为 0。 */
  readonly coverage: number
  readonly ok: boolean
}

/**
 * 逐镜占用率（纯函数）。
 *
 * 窗口非法（end <= start）不判 —— 返回 `undefined` 让调用方跳过，而不是报 0% 冤枉一镜。
 */
export function judgeNarrationCoverage(
  windows: readonly ShotWindow[],
  silences: readonly SilenceInterval[],
  minimum: number = NARRATION_COVERAGE_MIN,
): { windows: WindowCoverage[]; warnings: string[] } {
  const rows: WindowCoverage[] = []
  const warnings: string[] = []
  for (const window of windows) {
    const seconds = window.endSec - window.startSec
    if (!(seconds > 0)) continue
    const silent = Math.min(seconds, silenceSecondsIn(window, silences))
    const coverage = Math.max(0, (seconds - silent) / seconds)
    const ok = coverage >= minimum
    rows.push({ ...window, coverage, ok })
    if (!ok) {
      warnings.push(
        `⚠ 旁白覆盖不足：镜 \`${window.shotId}\` 占用 ${String(Math.round(coverage * 100))}%（< ${String(Math.round(minimum * 100))}%）`
        + `，这一镜有 ${silent.toFixed(1)}s 没有人声。补旁白（tts_narration）或缩短这一镜；`
        + '若是有意的留白，忽略本行。',
      )
    }
  }
  return { windows: rows, warnings }
}

/**
 * 真跑 `silencedetect`。失败返回 `undefined`（覆盖度是旁证，不该让混音失败）。
 */
export async function detectSilences(
  narrationPath: string,
  ffmpegPath: string,
  options: { readonly timeoutMs?: number; readonly signal?: AbortSignal | undefined } = {},
): Promise<SilenceInterval[] | undefined> {
  try {
    const run = await runFfmpeg(ffmpegPath, [
      '-hide_banner', '-loglevel', 'info',
      '-i', narrationPath,
      '-af', `silencedetect=noise=${String(SILENCE_NOISE_DB)}dB:d=${String(SILENCE_MIN_SEC)}`,
      '-f', 'null', '-',
    ], options.timeoutMs ?? 60_000, options.signal)
    if (run.code !== 0) return undefined
    return parseSilenceDetect(run.stderr)
  } catch {
    return undefined
  }
}
