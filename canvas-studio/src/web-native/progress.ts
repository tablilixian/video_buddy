/**
 * 帧进度 → 工单进度 的桥（CV-500 · T-14）。
 *
 * ## 为什么不能直接「按墙钟超时」
 *
 * 一段 900 帧的 4K 片子，正常要 84–108s；慢机器或高峰负载下可能 10 分钟。用「总耗时 > N 秒」
 * 判死会把**正在正常工作**的渲染杀掉 —— 而它的进度一直在涨。反过来，页面真的挂死时，
 * 墙钟判据又要等到超时才动手，中间白占一个渲染窗口。
 *
 * 所以判据是**进度停滞**：`lastProgressAt` 超过阈值没有前进才判失败。这样
 * 「慢但在动」放行，「一点不动」快速判死。
 *
 * ## 为什么要节流
 *
 * 900 帧逐帧上报 = 900 次 IPC + 900 次 `activeJobs` 写。上报本身会挤占主线程
 * （H5 的主线程瓶颈就是 `toBitmap` + 序列化），所以按**时间**节流：
 * 至少间隔 `PROGRESS_REPORT_INTERVAL_MS`，但**最后一帧必报**（否则工单看到 99.9% 永远不结）。
 */

import { throwError } from '../error-system.js'

/** 进度上报的最小间隔：1s 一次足够让看门狗看见「还在动」，又不至于挤占主线程。 */
export const PROGRESS_REPORT_INTERVAL_MS = 1000

/**
 * 停滞判死阈值，与 `CLIENT_PROGRESS_STALL_MS`（90s）对齐 —— 两处不等会导致
 * 「工单已经判死，渲染侧还在写帧」这种双写。
 */
export const PROGRESS_STALL_MS = 90_000

/** 首帧之前的宽限：冷启 + 字体加载 + 60 tick 预热，实测可达 3–5s，留 20s。 */
export const FIRST_FRAME_GRACE_MS = 20_000

export interface ProgressBridgeOptions {
  /** 本镜总帧数。 */
  readonly totalFrames: number
  /** 上报函数（宿主侧接到 `reportRenderJobProgress`）。 */
  readonly report: (progress: number, frame: number) => void
  /** 读时钟（测试注入假时钟）。 */
  readonly now?: () => number
  readonly intervalMs?: number
}

export interface ProgressBridge {
  /**
   * 一帧渲完（或截完）时调用。返回**本次是否真的上报了**，便于测试与诊断。
   */
  onFrame(frame: number): { reported: boolean; progress: number }
  /** 最近一次真正上报的时间戳（停滞判定用）。 */
  lastReportAt(): number
  /** 已上报的最大进度（单调不减，不会因为乱序回调倒退）。 */
  maxProgress(): number
}

/**
 * 建进度桥。进度按**帧号**算，不按时间 —— 时间在并行化（T-30 分片）后会失真，
 * 而「渲完全片的百分之几」在任何并行形态下都成立。
 */
export function createProgressBridge(options: ProgressBridgeOptions): ProgressBridge {
  if (!Number.isFinite(options.totalFrames) || options.totalFrames <= 0) {
    throwError('CS-WEB-004', { detail: `总帧数非法：${String(options.totalFrames)}` })
  }
  const clock = options.now ?? Date.now
  const interval = options.intervalMs ?? PROGRESS_REPORT_INTERVAL_MS
  let lastAt = clock()
  let reportedAt = 0
  let maxProgress = 0

  return {
    onFrame(frame: number): { reported: boolean; progress: number } {
      // 帧号可能因并行回调乱序到达（T-30 后必然乱序），进度只能单调涨。
      const raw = (frame + 1) / options.totalFrames
      const progress = Math.min(1, Math.max(maxProgress, raw))
      const at = clock()
      const isLast = frame + 1 >= options.totalFrames
      if (!isLast && at - reportedAt < interval) {
        // 未到节流窗口：只更新内部水位，不上报（但下一帧的进度不会倒退）。
        lastAt = at
        maxProgress = progress
        return { reported: false, progress }
      }
      reportedAt = at
      lastAt = at
      maxProgress = progress
      options.report(progress, frame)
      return { reported: true, progress }
    },
    lastReportAt: () => lastAt,
    maxProgress: () => maxProgress,
  }
}

export interface StallInput {
  /** 已渲帧数（`maxProgress × totalFrames` 的整数形态）。 */
  readonly renderedFrames: number
  readonly totalFrames: number
  readonly lastProgressAt: number
  readonly now: number
  /** 首帧前的宽限（缺省 `FIRST_FRAME_GRACE_MS`）。 */
  readonly firstFrameGraceMs?: number
  /** 停滞阈值（缺省 `PROGRESS_STALL_MS`）。 */
  readonly stallMs?: number
}

export interface StallVerdict {
  readonly stalled: boolean
  readonly detail: string
}

/**
 * 判是否停滞。**只看「上一次进度变化距今多久」**，不看到底跑了多久。
 *
 * 首帧前用更长的宽限：冷启 + 字体 + 预热叠起来是秒级的，「还没出第一帧」不等于挂死。
 */
export function judgeStall(input: StallInput): StallVerdict {
  const stallMs = input.stallMs ?? PROGRESS_STALL_MS
  const graceMs = input.firstFrameGraceMs ?? FIRST_FRAME_GRACE_MS
  const idle = input.now - input.lastProgressAt
  const started = input.renderedFrames > 0
  const limit = started ? stallMs : graceMs
  const seconds = (idle / 1000).toFixed(1)
  if (idle < limit) {
    return {
      stalled: false,
      detail: started
        ? `进度 ${String(input.renderedFrames)}/${String(input.totalFrames)} 帧，距上次进度 ${seconds}s（阈值 ${String(Math.round(stallMs / 1000))}s）`
        : `尚未出首帧，距开始 ${seconds}s（宽限 ${String(Math.round(graceMs / 1000))}s）`,
    }
  }
  return {
    stalled: true,
    detail: started
      ? `渲染停滞：已渲 ${String(input.renderedFrames)}/${String(input.totalFrames)} 帧，`
        + `${seconds}s 无进度（阈值 ${String(Math.round(stallMs / 1000))}s），判失败并释放渲染窗口`
      : `冷启失败：${seconds}s 仍未出首帧（宽限 ${String(Math.round(graceMs / 1000))}s），判失败并释放渲染窗口`,
  }
}
