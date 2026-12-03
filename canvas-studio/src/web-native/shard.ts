/**
 * 多实例帧区间分片（CV-500 · T-30 / 需求 §6.2 并行段）。
 *
 * ## 为什么要分片
 *
 * 单镜 900 帧 4K 实测 124s（T-17）。瓶颈是串行的 `seek → 等两拍 rAF → toBitmap`，
 * 单实例再优化也压不下去（D-17：换硬件编码器吞吐无提升）。能压墙钟的只有**同时渲**：
 * 把 [0, N) 切成 k 片，每片一个隐藏窗口从自己的起点开始 seek。
 *
 * ## 为什么分片是安全的（不破坏确定性）
 *
 * H6 的确定性口径是「同机同驱动 + **绝对时间** seek」：`seek(t)` 只依赖 `t`，不依赖
 * 「之前渲到哪」。所以第 300 帧从 0 开始连 seek 300 次，与直接 seek 到 300 再往后，
 * 得到的是同一像素 —— 分片只是改变了「谁先渲」，没有改变任何一帧的输入。
 * ⚠️ 这条成立的前提是**镜页零不确定源**（WN-02 已拦）＋ seek runtime 幂等（WN-08）。
 *
 * ## 为什么不在这里做拼接
 *
 * 分片产物仍是**同尺寸同帧率**的 mp4 片段，拼接走 T-21 的 `concatTimeline`（`-c copy`
 * 零重编码）。本模块只负责「怎么切」与「按什么顺序拼」，编码与拼接都是既有实现 ——
 * 一份能力只有一处实现，判据才不会分叉。
 */

import { throwError } from '../error-system.js'

/** 分片数上限：等于 CPU 核数（再多只会有进程在等核）。 */
export function defaultShardCount(cpuCount: number): number {
  if (!Number.isInteger(cpuCount) || cpuCount <= 0) return 1
  return Math.min(cpuCount, 8)
}

export interface ShardSlice {
  /** 片号（0 起），产物文件名与拼接顺序都用它。 */
  readonly index: number
  /** 起始帧（含）。 */
  readonly fromFrame: number
  /** 结束帧（不含）。 */
  readonly toFrameExclusive: number
  /** 帧数（> 0）。 */
  readonly frames: number
  /** 起点在时间轴上的秒数（`fromFrame / fps`）—— 该片的第一个 seek 目标。 */
  readonly startSec: number
}

export interface ShardPlan {
  readonly ok: boolean
  readonly slices: readonly ShardSlice[]
  readonly totalFrames: number
  readonly fps: number
  /** 不成立时的原因（人可读，点名到数字）。 */
  readonly issue?: string
}

/**
 * 按帧区间切片（纯函数）。
 *
 * 切法：`ceil(total / k)` 一档，最后一片兜住余数 —— 与 HF `buildChunkSlices` 同语义，
 * 好处是**片数可能少于 k**（总帧数不够分时不会出现空片：空片会让 ffmpeg 报「无帧」）。
 * 片大小不均是有意的：均分到「每片恰好 N/k 帧」需要接受小数帧，那会让某些帧被渲两次
 * 或漏掉（视舍入方向），而「同一帧渲两次」在拼接处表现得像卡顿。
 */
export function buildChunkSlices(totalFrames: number, fps: number, shardCount: number): ShardPlan {
  if (!Number.isInteger(totalFrames) || totalFrames <= 0) {
    return { ok: false, slices: [], totalFrames, fps, issue: `总帧数非法：${String(totalFrames)}（要正整数）` }
  }
  if (!Number.isFinite(fps) || fps <= 0) {
    return { ok: false, slices: [], totalFrames, fps, issue: `帧率非法：${String(fps)}` }
  }
  const k = Math.max(1, Math.floor(shardCount))
  if (k === 1) {
    return {
      ok: true,
      totalFrames,
      fps,
      slices: [sliceOf(0, 0, totalFrames, fps)],
    }
  }
  // 每片基准帧数（向上取整）：保证片数 ≤ k，且不留空片。
  const per = Math.ceil(totalFrames / k)
  const slices: ShardSlice[] = []
  for (let from = 0, index = 0; from < totalFrames; from += per, index += 1) {
    const to = Math.min(from + per, totalFrames)
    slices.push(sliceOf(index, from, to, fps))
  }
  return { ok: true, totalFrames, fps, slices }
}

function sliceOf(index: number, fromFrame: number, toFrameExclusive: number, fps: number): ShardSlice {
  return {
    index,
    fromFrame,
    toFrameExclusive,
    frames: toFrameExclusive - fromFrame,
    startSec: Math.round((fromFrame / fps) * 1000) / 1000,
  }
}

/** 分片产物路径：`<shotId>-part01.mp4`（编号从 1 起，与拼接列表顺序一致）。 */
export function shardPathOf(outputPath: string, index: number): string {
  const stem = outputPath.replace(/\.mp4$/iu, '')
  return `${stem}-part${String(index + 1).padStart(2, '0')}.mp4`
}

/** 拼接顺序 = 片号升序（不依赖文件系统枚举顺序）。 */
export function assembleOrder(slices: readonly ShardSlice[]): readonly ShardSlice[] {
  return [...slices].sort((a, b) => a.index - b.index)
}

/** 分片是否首尾相接、无重叠无空洞（拼接正确的前提）。 */
export function judgeCoverage(plan: ShardPlan): { ok: boolean; detail: string } {
  if (!plan.ok) return { ok: false, detail: plan.issue ?? '分片计划不成立' }
  const slices = assembleOrder(plan.slices)
  if (slices.length === 0) return { ok: false, detail: '没有分片' }
  if (slices[0]?.fromFrame !== 0) return { ok: false, detail: `首片不是从 0 开始（${String(slices[0]?.fromFrame)}）` }
  for (let i = 1; i < slices.length; i += 1) {
    const prev = slices[i - 1]
    const cur = slices[i]
    if (prev === undefined || cur === undefined) continue
    if (cur.fromFrame !== prev.toFrameExclusive) {
      return {
        ok: false,
        detail: `片 ${String(prev.index)} 与片 ${String(cur.index)} 不相接：`
          + `前片止于 ${String(prev.toFrameExclusive)}，后片起于 ${String(cur.fromFrame)}`
          + (cur.fromFrame > prev.toFrameExclusive ? '（丢帧）' : '（重叠）'),
      }
    }
  }
  const last = slices[slices.length - 1]
  if (last !== undefined && last.toFrameExclusive !== plan.totalFrames) {
    return { ok: false, detail: `末片止于 ${String(last.toFrameExclusive)}，应为 ${String(plan.totalFrames)}` }
  }
  const sum = slices.reduce((acc, slice) => acc + slice.frames, 0)
  return { ok: true, detail: `${String(slices.length)} 片共 ${String(sum)} 帧，首尾相接` }
}

/**
 * 分片并行的**收益预期**（不做真渲，纯算术的门槛判断）。
 *
 * 判据（§15.4 T-30）：总墙钟 < 单实例 60%。若单实例墙钟为 `singleMs`、分片 k、且假设
 * 各片完全并行，则理论墙钟 ≈ `singleMs / k + overlapMs`（启窗与收尾开销）。
 * 这里给出「至少要几片才可能达标」，避免拿 2 片去验一条 60% 的判据（2 片理论下限 50%，
 * 一点开销就超标 —— 那不是判据太严，是分片数选错了）。
 */
export function minShardsForTarget(singleMs: number, targetRatio = 0.6, overlapMs = 1500): number {
  if (!Number.isFinite(singleMs) || singleMs <= 0) return 1
  for (let k = 1; k <= 8; k += 1) {
    if (singleMs / k + overlapMs <= singleMs * targetRatio) return k
  }
  return 8
}

/** 单片不能太短：少于这个帧数时启窗开销（~1.5s）比省下的时间还多。 */
export const MIN_FRAMES_PER_SHARD = 30

/** 计划是否值得真并行（不值得就老实单实例，别为了「用了并行」而变慢）。 */
export function judgeWorthSharding(plan: ShardPlan, overlapMs = 1500): { worth: boolean; detail: string } {
  if (!plan.ok) return { worth: false, detail: plan.issue ?? '分片计划不成立' }
  if (plan.slices.length === 1) return { worth: false, detail: '只有 1 片（等于单实例）' }
  const tooShort = plan.slices.filter((slice) => slice.frames < MIN_FRAMES_PER_SHARD)
  if (tooShort.length > 0) {
    return {
      worth: false,
      detail: `有 ${String(tooShort.length)} 片不足 ${String(MIN_FRAMES_PER_SHARD)} 帧 —— `
        + `启窗开销（≈${String(overlapMs)}ms）比省下的还多，改回单实例`,
    }
  }
  const single = (plan.totalFrames / plan.fps) * 1000
  const need = minShardsForTarget(single)
  return {
    worth: true,
    detail: `${String(plan.slices.length)} 片，理论墙钟上限 ${String(Math.round((single / plan.slices.length + overlapMs)))}ms`
      + `（单实例 ${String(Math.round(single))}ms；要过 60% 判据至少 ${String(need)} 片）`,
  }
}

/** 分片参数归一：非法值直接拒（静默回落会让「并行」名不副实）。 */
export function parseShardCount(raw: unknown): number {
  // **默认关**（2026-12-03 用户拍板「分片默认关、显式开」）。
  //
  // 这里原来接的是 `defaultShardCount(核数)` —— 不传 `shards` 就等于「按核数开满」，
  // 于是分片在默认路径上是**开着**的，与拍板相反，而拼接链路尚未真机验收。
  // 默认值必须由「用户说了算」决定，不能由机器核数决定：核数是性能参数，不是授权。
  if (raw === undefined || raw === null || raw === '') return 1
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0 || value > 16) {
    throwError('CS-WEB-004', { detail: `分片数非法：${String(raw)}（要 1–16 的整数）` })
  }
  return value
}
