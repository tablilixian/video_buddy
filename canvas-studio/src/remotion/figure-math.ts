/**
 * CV-497（P2）· `figure` 人物聚合轨数学（纯函数，零 Remotion 依赖）。
 *
 * 雪橇实验网页的「拉车小人」聚合：一人 6 肢（头/躯干/双臂/双腿）此前 = 6 条 shape 轨
 * × pivot 手铺摆动段（实验实测 12 轨 / ~200 段 animate）—— 聚合成一条轨后摆动/拉行
 * 全部内建（组变换语义由聚合轨内化，与 logoWall 一轨多 logo 同构）。
 *
 * 确定性铁律：**零随机源** —— 摆动是参数化正弦（phaseDelay 错相位），拉行是折线插值。
 */

export const FIGURE_DEFAULTS = {
  color: '#eef5f3',
  pose: 'walk',
  swingAmp: 14,
  periodSec: 1.8,
  phaseDelay: 0,
} as const

/** 人体比例（相对盒高 H 的比例，头圆半径 / 关节位置 / 肢长 —— 网页小人量级）。 */
export interface FigureProportions {
  headR: number
  headCy: number
  neckY: number
  shoulderY: number
  hipY: number
  armLen: number
  legLen: number
}

/** 由盒高 H 推人体比例（盒 = 人的包围盒，底边 = 地面）。 */
export function figureProportions(boxHeightPx: number): FigureProportions {
  const H = Math.max(1, boxHeightPx)
  return {
    headR: H * 0.10,
    headCy: H * 0.10,
    neckY: H * 0.22,
    shoulderY: H * 0.26,
    hipY: H * 0.52,
    armLen: H * 0.30,
    legLen: H * 0.46,
  }
}

/** 肢体摆角（度）：参数化正弦，phaseDelay 秒错相位（多小人错开用力节奏）。 */
export function figureSwingDeg(
  fromDeg: number,
  toDeg: number,
  frame: number,
  fps: number,
  periodSec: number,
  phaseDelaySec: number,
): number {
  const period = Math.max(0.1, periodSec)
  const t = ((frame / Math.max(1, fps)) - phaseDelaySec) / period * Math.PI * 2
  return fromDeg + (toDeg - fromDeg) * (0.5 + 0.5 * Math.sin(t))
}

/**
 * 四肢端点（关节 px 坐标）。`deg` 以「12 点方向为 0°、顺时针为正」计：
 * `y = py + cos(deg)·len` ⇒ cos(±10°)>0（肢体向下）、cos(170°)<0（肢体朝上）。
 *
 * CV-497 修复：前肢用 +10°/+5° 基准、后肢用 -10°/-5° 基准（同侧镜像，四肢都向下）。
 * 旧实现后肢用 170°/175°，端点 y 跑到肩/髋上方（实测 y=-6.1 < 肩 42.1），
 * 小人像举手提鼓而非拉绳。此函数是唯一端点计算入口，组件与测试共用。
 */
export function figureLimbEnd(
  px: number,
  py: number,
  len: number,
  deg: number,
): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180
  return { x: px + Math.sin(rad) * len, y: py + Math.cos(rad) * len }
}

/** 四肢角度（前/后 × 臂/腿）：同侧基准角，摆角由 figureSwingDeg 派生。 */
export function figureLimbDegrees(
  armDegF: number,
  armDegB: number,
  legDegF: number,
  legDegB: number,
): { armF: number; armB: number; legF: number; legB: number } {
  return {
    armF: 10 + armDegF,
    armB: -10 - armDegB,
    legF: 5 + legDegF,
    legB: -5 - legDegB,
  }
}

/**
 * 折线拉行位移（画布百分比 → px）：`keys = [帧比例 0–1, 累计位移 画布%][]`，
 * 比例 × 轨长 = 关键帧；段间线性插值、末段之后停在最后位移（雪橇「走走停停」
 * 的卡顿曲线就是 keys 形状本身）。空数组 / 单点 = 0。
 */
export function figureHaulXPx(
  keys: readonly (readonly [number, number])[] | undefined,
  localFrame: number,
  trackDurationInFrames: number,
  canvasWidthPx: number,
): number {
  if (keys === undefined || keys.length === 0) return 0
  const dur = Math.max(1, trackDurationInFrames)
  const frame = Math.min(dur, Math.max(0, localFrame))
  const points = keys.map(([ratio, delta]) => ({ f: ratio * dur, d: delta }))
    .sort((a, b) => a.f - b.f)
  const first = points[0] ?? { f: 0, d: 0 }
  if (frame <= first.f) return first.d * canvasWidthPx / 100
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] ?? first
    const b = points[i + 1] ?? a
    if (frame >= a.f && frame <= b.f) {
      const t = b.f === a.f ? 0 : (frame - a.f) / (b.f - a.f)
      return (a.d + (b.d - a.d) * t) * canvasWidthPx / 100
    }
  }
  const last = points[points.length - 1] ?? first
  return last.d * canvasWidthPx / 100
}
