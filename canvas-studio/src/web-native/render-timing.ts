/**
 * 渲染逐段计时（CV-500 · B4-1）。
 *
 * ## 为什么先埋点、再谈并行
 *
 * 真机时间账（`CV-500-真机复盘与优化清单` §5）只到「一镜 2 分半、推理占 78%」这一层，
 * 渲染内部到底花在 seek、抓帧还是编码上**没有数**。没有数就调 `shards` 并行纯属赌：
 * 分片只能切开**逐帧**那一段，若瓶颈其实在加载/几何/收尾，分片开 4 路只是把同一段
 * 串行工作复制四份，还多出四份窗口与编码器。
 *
 * 所以本模块只回答一个问题：**逐帧段占总时长几成，其中 seek / 抓帧 / 编码各占多少**。
 * 有了这条，`shards` 的 A/B 才有判据（B4-2）。
 *
 * ## 口径三条
 *
 * 1. 只记**阶段累计**，不记每帧明细 —— 900 帧的明细既没人看，也会把回执撑成日志。
 * 2. `otherMs` = 总时长 − 各阶段之和，**不藏**：窗口销毁、封面 PNG、清理临时产物都在
 *    这里。藏起来的开销最容易被当成「计时不准」。
 * 3. 计时器自己记 `startedAt`（构造时），不是从 `startedAt` 由调用方传 —— 预检那一段
 *    也必须落在总时长里，否则百分比的分母比实际小。
 */

/** 阶段清单（顺序即回执里的展示顺序）。 */
export const RENDER_STAGES = ['preflight', 'load', 'geometry', 'seek', 'capture', 'encode', 'finish', 'probe'] as const
export type RenderStage = (typeof RENDER_STAGES)[number]

/** 阶段中文名（回执文案唯一出处）。 */
export const RENDER_STAGE_LABEL: Readonly<Record<RenderStage, string>> = {
  preflight: '预检',
  load: '加载就绪',
  geometry: '几何',
  seek: '逐帧 seek',
  capture: '抓帧',
  encode: '编码推送',
  finish: '编码收尾',
  probe: '时长复核',
}

/** 逐帧阶段：算「每帧均摊」才有意义（其余阶段是一次的固定开销）。 */
const PER_FRAME_STAGES: readonly RenderStage[] = ['seek', 'capture', 'encode']

export interface RenderTimings {
  /** 各阶段累计毫秒（缺席 = 0，但键恒在 —— 少一个键就是口径漏洞）。 */
  readonly stages: Readonly<Record<RenderStage, number>>
  readonly totalMs: number
  /** 本次实际渲染帧数（分片时是**本片**帧数，不是全片）。 */
  readonly frames: number
  /** 总时长里没归到任何阶段的部分（窗口销毁 / 封面 / 清理）。 */
  readonly otherMs: number
}

export interface StageTimer {
  /** 手动记一段（拿不到包裹点时用）。负值按 0 记 —— 时钟回拨不该把账算成负数。 */
  add(stage: RenderStage, ms: number): void
  /** 包一段异步：无论成败都记账（**抛错的路径也要有时长**，否则最慢的那次永远缺数）。 */
  wrap<T>(stage: RenderStage, run: () => Promise<T>): Promise<T>
  /** 出快照（`totalMs` 从这里往前推，不另外传）。 */
  snapshot(frames: number): RenderTimings
}

const zeroStages = (): Record<RenderStage, number> => {
  const out = {} as Record<RenderStage, number>
  for (const stage of RENDER_STAGES) out[stage] = 0
  return out
}

export function createStageTimer(now: () => number = () => Date.now()): StageTimer {
  const startedAt = now()
  const stages = zeroStages()
  return {
    add(stage, ms) {
      if (!Number.isFinite(ms) || ms <= 0) return
      stages[stage] += ms
    },
    async wrap(stage, run) {
      const before = now()
      try {
        return await run()
      } finally {
        stages[stage] += Math.max(0, now() - before)
      }
    },
    snapshot(frames) {
      const totalMs = Math.max(0, now() - startedAt)
      let accounted = 0
      for (const stage of RENDER_STAGES) accounted += stages[stage]
      return {
        stages: { ...stages },
        totalMs,
        frames: Number.isFinite(frames) && frames > 0 ? Math.floor(frames) : 0,
        otherMs: Math.max(0, totalMs - accounted),
      }
    },
  }
}

/** 毫秒 → 人读（< 1s 报 ms，省掉一堆 `0.0s`）。 */
function humanMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.round(ms)}ms`
}

function percentOf(ms: number, totalMs: number): number {
  if (!(totalMs > 0)) return 0
  return Math.round((ms / totalMs) * 1000) / 10
}

/**
 * 回执文案：**一条总量行 + 一条明细行**。
 *
 * 明细只列「真的花了时间」的阶段（0 值不占眼睛），但 `otherMs` 只要 > 0 就一定列出来。
 */
export function timingLines(timings: RenderTimings): readonly string[] {
  const perFrame = timings.frames > 0 ? `（${timings.frames} 帧）` : ''
  const head = `**耗时分布**：总 ${humanMs(timings.totalMs)}${perFrame}`
  const parts: string[] = []
  for (const stage of RENDER_STAGES) {
    const ms = timings.stages[stage]
    if (!(ms > 0)) continue
    const label = RENDER_STAGE_LABEL[stage]
    const share = `${percentOf(ms, timings.totalMs).toFixed(1)}%`
    const average = timings.frames > 0 && PER_FRAME_STAGES.includes(stage)
      ? `，${humanMs(ms / timings.frames)}/帧`
      : ''
    parts.push(`${label} ${humanMs(ms)}（${share}${average}）`)
  }
  if (timings.otherMs > 0) {
    parts.push(`其他 ${humanMs(timings.otherMs)}（${percentOf(timings.otherMs, timings.totalMs).toFixed(1)}%：收窗 / 封面 / 清理）`)
  }
  if (parts.length === 0) return [head]
  return [head, `　└ ${parts.join(' · ')}`]
}

/**
 * 逐帧段占总时长的比例（0–1）。`shards` A/B 的唯一判据来源。
 *
 * 低于阈值就说明分片拿不到收益（能并行的部分太少）—— 判据在 A/B 报告里给，不在代码里设闸。
 */
export function parallelizableShare(timings: RenderTimings): number {
  if (!(timings.totalMs > 0)) return 0
  let frameMs = 0
  for (const stage of PER_FRAME_STAGES) frameMs += timings.stages[stage]
  return Math.min(1, Math.max(0, frameMs / timings.totalMs))
}
