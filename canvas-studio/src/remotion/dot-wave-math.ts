/**
 * CV-495 · `dotWave` 聚合原语的**波数学**（纯函数，组件与测试共用）。
 *
 * 来源：video-shotcraft-dsh `demos/ui-entrance/radial-wave/RadialWave.tsx`（Apache-2.0，
 * 手法参考、独立实现 —— 2026-11-28 复刻实验 SSIM 0.9858 的同款公式，见
 * `~/Desktop/job/VideoOut/shotcraft-replica-20261128/100%复刻与SSR-CSR路线对照.md` §1.2）。
 * 进仓形态 = **一条 dotWave 轨顶 153 点**（设计文档 §4.6：禁手搓 307 轨 ——
 * 违「大 manifest 禁止手写」与 playsout「265 轨 3 个 bug」两条铁律）。
 *
 * 公式（与上游逐项对应，参数名换成可调物理量）：
 * - 归一化距离 `dist = hypot(c−cx, r−cy) / maxD`（origin 缺省几何中心）；
 * - 第一道扩散波 `w1 = outCubic(clamp((t − dist·waveSpeed) / travel))` —— 按距离错峰；
 * - 第二道反向脉冲 `pulse2 = sin(π · clamp((t − (secondWaveStart + (1−dist)·0.25)) / 0.15))`
 *   —— 外圈先动，纯脉冲；
 * - 每点 scale `= w1·(1 + overshoot·sin(π·w1)) + pulse2·0.8` —— 中途鼓包再收回；
 * - 透明度 `= 0.25 + 0.5·w1 + 0.25·pulse2`；
 * - 硬切 `hot = pulse2 > hotThreshold`（上游 `pulse2 > 0.3 ? 亮色+辉光 : 常色`；
 *   manifest DSL 没有条件样式，但 dotWave 是**组件内逐点计算**，直接 if ——
 *   这正是聚合原语买断的东西：manifest 一条轨，不需要复刻实验的 307 轨互补双轨）。
 *
 * 全部纯帧函数、零随机源（硬纪律 1）；确定性单测在 `tests/dot-wave.test.mjs`。
 */

/** 波参数（FX6 卡的 dataKeys 子集；缺省值 = 上游 radial-wave 标定值）。 */
export interface DotWaveParams {
  /** 波前起点的距离系数（上游 0.35）：调大 = 波走得慢、拖尾长。 */
  readonly waveSpeed: number
  /** 波窗厚度（上游 0.18）：越小越锐利如扫描线，越大全场几乎同时亮。 */
  readonly travel: number
  /** 过冲幅度（上游 0.5）：scale 峰值 ≈ 1+overshoot；>0.8 相邻点咬边。 */
  readonly overshoot: number
  /** 第二道反向波起点（上游 0.62）：调小两波叠成一团乱闪；压到 0.85 内末帧干净。 */
  readonly secondWaveStart: number
  /** 脉冲硬切阈值（上游 0.3）：越低发光段越长；贴近 0 有可见开关跳变。 */
  readonly hotThreshold: number
}

/** 上游 radial-wave 标定值（FX6 缺省；`FX6_DEFAULTS` 引同一组数）。 */
export const DOT_WAVE_DEFAULTS: DotWaveParams = {
  waveSpeed: 0.35,
  travel: 0.18,
  overshoot: 0.5,
  secondWaveStart: 0.62,
  hotThreshold: 0.3,
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))
const outCubic = (u: number): number => 1 - Math.pow(1 - u, 3)

/** 网格 → 归一化距离表（构建期一次算好，渲染帧内不重算几何）。 */
export function dotWaveDistances(
  cols: number,
  rows: number,
  originX = 0.5,
  originY = 0.5,
): readonly number[] {
  const cx = (cols - 1) * originX
  const cy = (rows - 1) * originY
  const maxD = Math.max(
    Math.hypot(0 - cx, 0 - cy),
    Math.hypot((cols - 1) - cx, 0 - cy),
    Math.hypot(0 - cx, (rows - 1) - cy),
    Math.hypot((cols - 1) - cx, (rows - 1) - cy),
  )
  const distances: number[] = []
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      distances.push(maxD === 0 ? 0 : Math.hypot(c - cx, r - cy) / maxD)
    }
  }
  return distances
}

/** 单点状态（t ∈ [0,1] 为轨内归一化时间）。 */
export interface DotState {
  readonly scale: number
  readonly alpha: number
  /** true = 脉冲峰值硬切亮色 + 辉光。 */
  readonly hot: boolean
}

export function dotWaveDotState(
  t: number,
  dist: number,
  params: DotWaveParams,
): DotState {
  const w1 = outCubic(clamp01((t - dist * params.waveSpeed) / params.travel))
  const w2Start = params.secondWaveStart + (1 - dist) * 0.25
  const w2 = clamp01((t - w2Start) / 0.15)
  const pulse2 = Math.sin(w2 * Math.PI)
  const scale = w1 * (1 + params.overshoot * Math.sin(w1 * Math.PI)) + pulse2 * 0.8
  const alpha = 0.25 + w1 * 0.5 + pulse2 * 0.25
  return { scale, alpha, hot: pulse2 > params.hotThreshold }
}
