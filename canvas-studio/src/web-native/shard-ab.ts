/**
 * `shards` A/B 判据（CV-500 · B4-2）。
 *
 * ## 为什么判据要先写成纯函数
 *
 * 「开分片到底快多少」只能真渲一次才知道，而真渲一次要 2 分钟 × 每次档位。判据如果写成
 * 「人看两个数字」就会每轮都靠肉眼估，且没法在改动回归时复算。真正的分歧点只有三个：
 *
 * 1. **固定开销被复制**：每片都要新建隐藏窗口（加载 + 就绪 + 几何）。k 片就是 k 份，
 *    这部分**永远不并行**。段占比重时，片开越多越亏 —— 这是分片最容易踩的反效果。
 * 2. **逐帧段的理论加速比**：Amdahl 上限 `1 / ((1-p) + p/k)`，p = 可并行占比
 *    （`parallelizableShare`）。再快也快不过它。
 * 3. **拼接与产出是否还成立**：片数变了帧数/时长必须不变（`-c copy` 拼接会静默吞掉
 *    缺帧），所以 A/B 必须同时比对产出事实，不能只看墙钟。
 *
 * 本模块只做这三件事的算术与判定，不碰 ffmpeg / Electron —— 于是它可以被单测覆盖，
 * 也可以在真机数据没到时先算「值得跑吗」。
 */

import type { RenderTimings } from './render-timing.js'

/** 一次渲染的可比事实（回执里够用的那几个字段）。 */
export interface ShardAbSample {
  /** 实际片数（1 = 单实例基线）。 */
  readonly shards: number
  /** 墙钟总时长（ms）。取回执的 `timings.totalMs`，缺省用 `elapsedMs`。 */
  readonly totalMs: number
  readonly frames: number
  readonly durationSeconds: number
  readonly timings: RenderTimings
}

/** A/B 判定。 */
export type ShardAbVerdict = 'worth-it' | 'marginal' | 'not-worth' | 'broken'

/** 判定阈值（写在这里就有唯一出处，脚本与文档都引它）。 */
export const SHARD_AB = {
  /** 加速比 ≥ 此值 ⇒ 值得开（1.3 ≈ 把 30% 的墙钟省下来）。 */
  worthSpeedup: 1.3,
  /** 加速比 ≥ 此值但 < worthSpeedup ⇒ 边际收益（默认仍不开）。 */
  marginalSpeedup: 1.1,
  /** 分片后固定开销（加载+几何+预检+复核）占基线的比例上限：超了就是「复制成本 > 并行收益」。 */
  fixedOverheadShareCap: 0.4,
} as const

export interface ShardAbReport {
  readonly verdict: ShardAbVerdict
  /** 实测加速比（基线 / 分片）。`broken` 时仍有值，供对照。 */
  readonly speedup: number
  /** Amdahl 理论上限（同一 p 与 k）。 */
  readonly idealSpeedup: number
  /** 可并行占比（基线口径）。 */
  readonly parallelizableShare: number
  /** 分片后固定开销 / 基线总时长。 */
  readonly fixedOverheadShare: number
  /** 产出事实是否一致（帧数 + 时长）。 */
  readonly consistent: boolean
  /** 人读回执行（直接贴进 A/B 报告）。 */
  readonly lines: readonly string[]
}

/** 固定开销 = 不随片数并行的那几段。 */
function fixedMs(timings: RenderTimings): number {
  return timings.stages.preflight + timings.stages.load + timings.stages.geometry + timings.stages.probe
}

/** 逐帧段之和（分片能切开的部分）。 */
function frameMs(timings: RenderTimings): number {
  return timings.stages.seek + timings.stages.capture + timings.stages.encode
}

/** 可并行占比（0–1）。与 `parallelizableShare` 同口径，这里重算是为了同时拿到分子/分母。 */
export function shareOf(timings: RenderTimings): number {
  if (!(timings.totalMs > 0)) return 0
  return Math.min(1, Math.max(0, frameMs(timings) / timings.totalMs))
}

/** Amdahl 上限：`1 / ((1-p) + p/k)`。k ≤ 1 时恒为 1。 */
export function amdahlSpeedup(parallelShare: number, shards: number): number {
  if (!(shards > 1)) return 1
  const p = Math.min(1, Math.max(0, parallelShare))
  return 1 / ((1 - p) + p / shards)
}

function ratio(a: number, b: number): number {
  if (!(b > 0)) return 0
  return a / b
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

function secs(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`
}

/**
 * 判一次 A/B。**产出不一致直接判 `broken`**，不参与加速比讨论 ——
 * 分片拼出来的片子少一帧，再快也不能用。
 */
export function judgeShardAb(base: ShardAbSample, sharded: ShardAbSample): ShardAbReport {
  const p = shareOf(base.timings)
  const idealSpeedup = amdahlSpeedup(p, sharded.shards)
  const speedup = ratio(base.totalMs, sharded.totalMs)
  const fixedOverheadShare = ratio(fixedMs(sharded.timings), base.totalMs)
  const framesMatch = base.frames === sharded.frames
  const durationMatch = Math.abs(base.durationSeconds - sharded.durationSeconds) <= 0.05
  const consistent = framesMatch && durationMatch

  let verdict: ShardAbVerdict
  if (!consistent) {
    verdict = 'broken'
  } else if (fixedOverheadShare > SHARD_AB.fixedOverheadShareCap) {
    // 固定开销占基线四成以上：片数一多，复制成本会吃掉并行收益（实测常见反效果）。
    verdict = speedup >= SHARD_AB.worthSpeedup ? 'marginal' : 'not-worth'
  } else if (speedup >= SHARD_AB.worthSpeedup) {
    verdict = 'worth-it'
  } else if (speedup >= SHARD_AB.marginalSpeedup) {
    verdict = 'marginal'
  } else {
    verdict = 'not-worth'
  }

  const lines = [
    `**A/B（shards ${String(base.shards)} → ${String(sharded.shards)}）**：墙钟 ${secs(base.totalMs)} → ${secs(sharded.totalMs)}，`
      + `加速 ${speedup.toFixed(2)}×（Amdahl 上限 ${idealSpeedup.toFixed(2)}×，可并行占比 ${pct(p)}）`,
    `**固定开销**：分片后 ${secs(fixedMs(sharded.timings))}（基线总时长的 ${pct(fixedOverheadShare)}，`
      + `上限 ${pct(SHARD_AB.fixedOverheadShareCap)}）—— 每片都要新建窗口，这段永远不并行`,
    `**产出**：帧数 ${String(base.frames)} → ${String(sharded.frames)}，`
      + `时长 ${base.durationSeconds.toFixed(3)}s → ${sharded.durationSeconds.toFixed(3)}s`
      + `${consistent ? '（一致）' : '（❌ 不一致：拼接吞帧/时长漂移，本轮数据作废）'}`,
    `**判定**：${VERDICT_TEXT[verdict]}`,
  ]
  return { verdict, speedup, idealSpeedup, parallelizableShare: p, fixedOverheadShare, consistent, lines }
}

const VERDICT_TEXT: Readonly<Record<ShardAbVerdict, string>> = {
  'worth-it': `值得开（加速 ≥ ${String(SHARD_AB.worthSpeedup)}×）—— 但**默认值仍保持 1**，由用户在长片上显式传 shards`,
  marginal: `边际收益（${String(SHARD_AB.marginalSpeedup)}× ≤ 加速 < ${String(SHARD_AB.worthSpeedup)}× 或固定开销偏高）—— 默认保持 1，不开`,
  'not-worth': '收益不足 —— 默认保持 1，不开',
  broken: '产出不一致 —— **判失败**：先修拼接/帧数自检，不要拿这份数据谈性能',
}

/**
 * 只拿基线数据先算「值不值得真跑一次 A/B」（省一次 2 分钟渲染）。
 *
 * 输出是各片数下的 Amdahl 上限 + 固定开销复制后的现实估计（按「固定开销 × k」粗算）。
 */
export function projectShardCurve(base: RenderTimings, candidates: readonly number[]): readonly string[] {
  const p = shareOf(base)
  const fixed = fixedMs(base)
  const total = base.totalMs
  const lines = [
    `基线：总 ${secs(total)} = 固定 ${secs(fixed)}（${pct(ratio(fixed, total))}）+ 逐帧 ${secs(frameMs(base))}（${pct(p)}）`,
    '| 片数 | Amdahl 上限 | 现实估计（固定开销 × k） | 相对基线 |',
    '|---|---|---|---|',
  ]
  for (const k of candidates) {
    if (!(k > 1)) continue
    const ideal = amdahlSpeedup(p, k)
    const realMs = fixed * k + frameMs(base) / k
    lines.push(`| ${String(k)} | ${ideal.toFixed(2)}× | ${secs(realMs)} | ${ratio(total, realMs).toFixed(2)}× |`)
  }
  return lines
}
