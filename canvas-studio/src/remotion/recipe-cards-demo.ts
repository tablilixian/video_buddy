/**
 * DEM 类目 · **演示原语卡**（DEM1 循环 / DEM2 波 / DEM3 脉冲）—— CV-498。
 *
 * ## 为什么拆三张而不是一张多态卡
 *
 * 拍板依据（交接 `2026-11-30` §2 任务 2）：注册位不稀缺、G3 图检粒度干净（一张卡
 * 一个语义，`notUse` 互指才写得实）、多态单卡无法逐卡反向变异（改一个 mode 就把
 * 另两个语义一起带进变异面）。三张卡共享的是**几何与参数读取**（本文件的
 * `demoLayout` / `readPanels` 等），不是生成器入口。
 *
 * ## 面板布局参数化（ANA1 复用的唯一接缝）
 *
 * 每张卡对外只暴露一个 `*Tracks(opts)` 纯函数，`opts.layout` 是**画布百分比矩形**
 * （左上角 + 宽高）。独立成段时 = 全画布；被 ANA1 当左右面板实例复用时 = 半幅矩形。
 * 卡生成器内部所有坐标都由 `layout` 换算（`u/v` 0–1 面板局部坐标 → 画布 %），
 * 所以「同一场景原语组的两个参数化实例」是**同一份代码跑两遍**，不是两套实现
 *（组合不复制：改一处几何，两个面板同时生效）。
 *
 * ## 确定性
 *
 * 位移 / 脉冲全部是 `cycle` 周期模板（帧函数取模重放），粒子逐相位由
 * `particleField` 的 `hash(seed+index)` 派生 —— 本文件零 `Math.random`、
 * 零时钟读取，同参数两次生成逐字段相等（卡级单测钉死）。
 */
import { throwError } from '../error-system.js'
import { readDataNum, registerCard, type CardRenderContext, type RecipeData } from './recipe-cards.js'
import { readDataPairs, readDataStr } from './recipe-data.js'

/** 面板布局（画布百分比，左上角 + 宽高）。全画布 = `{x:0,y:0,w:100,h:100}`。 */
export interface DemoLayout {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** 面板生成选项（ANA1 与独立成段共用同一入口）。 */
export interface DemoPanelOptions {
  /** 轨 id 前缀（ANA1 左右面板各一个，防撞 id）。 */
  readonly idPrefix: string
  readonly startFrame: number
  readonly durationInFrames: number
  readonly fps: number
  readonly layout: DemoLayout
  readonly data?: RecipeData | undefined
  /** 面板主色（主体 / 波形 / 脉冲环）。 */
  readonly color: string
  /** 辅色（地面线 / 标注 / 粒子）。 */
  readonly softColor: string
  readonly title?: string | undefined
  readonly caption?: string | undefined
}

/** 全画布布局（独立成段的缺省值）。 */
export const FULL_LAYOUT: DemoLayout = { x: 0, y: 0, w: 100, h: 100 }

/** 面板辅色缺省（标注 / 粒子 / 地面线）。 */
export const DEFAULT_DEMO_SOFT = 'rgba(226,232,240,0.55)'
const TITLE_BOX_V = 0.05
const CAPTION_BOX_V = 0.93

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
const r3 = (value: number): number => Math.round(value * 1000) / 1000

/** 面板局部坐标（0–1）→ 画布盒（中心语义，与 manifest `box` 同口径）。 */
function panelBox(layout: DemoLayout, u0: number, v0: number, u1: number, v1: number): {
  x: number; y: number; w: number; h: number
} {
  return {
    x: r3(layout.x + ((u0 + u1) / 2) * layout.w),
    y: r3(layout.y + ((v0 + v1) / 2) * layout.h),
    w: r3(Math.abs(u1 - u0) * layout.w),
    h: r3(Math.abs(v1 - v0) * layout.h),
  }
}

/** 面板局部横向位置 → 画布 x（%）。 */
const panelX = (layout: DemoLayout, u: number): number => r3(layout.x + u * layout.w)
/** 面板局部纵向位置 → 画布 y（%）。 */
const panelY = (layout: DemoLayout, v: number): number => r3(layout.y + v * layout.h)

/** 退场（比进场快 40% 的量级）：段末 12% 淡出，避免「硬切」体感（ML-08 的正面回答）。 */
function exitFade(durationInFrames: number): { durationInFrames: number; to: { opacity: number } } {
  return { durationInFrames: Math.max(6, Math.round(durationInFrames * 0.12)), to: { opacity: 0 } }
}

/** 周期帧数（秒 → 帧，钳进轨长；`cycle` 要求整数且 ≤ 轨长）。 */
function cycleFrames(periodSec: number, fps: number, durationInFrames: number): number {
  const dur = Math.max(2, Math.round(durationInFrames))
  return Math.max(2, Math.min(dur, Math.round(periodSec * Math.max(1, fps))))
}

/** 文字层（面板标题 / caption）：板内贴边，缺省不出轨。 */
function panelText(
  opts: DemoPanelOptions,
  part: string,
  text: string,
  box: { x: number; y: number; w: number; h: number },
  color: string,
  fontSize?: number,
): Record<string, unknown> {
  return {
    id: `${opts.idPrefix}-${part}`,
    type: 'textCard',
    variant: 'subtitle',
    text,
    box,
    background: 'transparent',
    color,
    ...(fontSize === undefined ? {} : { fontSize }),
    anim: 'fadeUp',
    startFrame: opts.startFrame + 6,
    durationInFrames: Math.max(8, Math.round(opts.durationInFrames) - 12),
    fadeFrames: 6,
  }
}

/** 面板 chrome：标题（上）+ caption（下）。两行都空 ⇒ 不出文字轨。 */
function panelChrome(opts: DemoPanelOptions): Record<string, unknown>[] {
  const tracks: Record<string, unknown>[] = []
  if (opts.title !== undefined && opts.title.trim() !== '') {
    tracks.push(panelText(
      opts, 'title', opts.title.trim(),
      panelBox(opts.layout, 0.04, TITLE_BOX_V, 0.96, TITLE_BOX_V + 0.08),
      opts.color,
    ))
  }
  if (opts.caption !== undefined && opts.caption.trim() !== '') {
    tracks.push(panelText(
      opts, 'caption', opts.caption.trim(),
      panelBox(opts.layout, 0.04, CAPTION_BOX_V, 0.96, CAPTION_BOX_V + 0.05),
      opts.softColor,
    ))
  }
  return tracks
}

/** 粒子层（`particleField` 一条轨）：count ≤ 2 视为关（渲染成本闸内的「不画」语义）。 */
function particleLayer(
  opts: DemoPanelOptions,
  part: string,
  box: { x: number; y: number; w: number; h: number },
  count: number,
  distribution: string,
  motion: string,
  dotPx: number,
  periodSec: number,
): Record<string, unknown> | null {
  if (count < 2) return null
  return {
    id: `${opts.idPrefix}-${part}`,
    type: 'particleField',
    count: Math.round(clamp(count, 2, 300)),
    distribution: distribution === 'cluster' ? 'cluster' : 'scatter',
    motion: motion === 'breath' ? 'breath' : 'jitter',
    dotPx: clamp(dotPx, 2, 16),
    color: opts.softColor,
    periodSec: clamp(periodSec, 0.4, 4),
    glow: false,
    box,
    startFrame: opts.startFrame,
    durationInFrames: Math.max(2, Math.round(opts.durationInFrames)),
    fadeFrames: 0,
  }
}

// ─────────────────────────── DEM1 · 循环运动（line / orbit） ───────────────────────────

/** CV-498：DEM1 参数缺省（generator fallback 与 card-param-docs 参数表同源）。 */
export const DEM1_DEFAULTS = {
  span: 0.26,
  periodSec: 2.6,
  radius: 15,
  radiusY: 8.4,
  bodies: 1,
  arrowLen: 9,
  count: 90,
  dotPx: 6,
  flow: 0.6,
} as const

/** 位移模板：`keys`（帧比例 → 位移比例）铺满 `[0, period)`，`cycle` 重放。 */
function haulTemplate(
  period: number,
  keys: ReadonlyArray<readonly [number, number]>,
  mapX: (fraction: number) => number,
): Array<Record<string, unknown>> {
  const segments: Array<Record<string, unknown>> = []
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]
    const b = keys[i + 1]
    if (a === undefined || b === undefined) break
    const start = Math.round(clamp(a[0], 0, 1) * period)
    const end = Math.round(clamp(b[0], 0, 1) * period)
    if (end <= start) continue
    segments.push({
      from: { x: r3(mapX(a[1])) },
      to: { x: r3(mapX(b[1])) },
      startFrame: start,
      durationInFrames: end - start,
      // 走走停停：每段起收都要有加速/减速（`linear` 会被编排体检判「机械位移」，
      // ML-05）。停住段（值相等）没有位移，缓动对它无影响。
      easing: 'easeInOutCubic',
    })
  }
  return segments
}

/** 绕心环行模板：一个周期 24 段折线（15°/段），`cycle` 重放；轴比由 `radius/radiusY` 控。 */
function orbitTemplate(
  period: number,
  center: { x: number; y: number },
  rx: number,
  ry: number,
  startDeg: number,
  samples = 24,
): Array<Record<string, unknown>> {
  const segments: Array<Record<string, unknown>> = []
  const step = 360 / samples
  for (let i = 0; i < samples; i += 1) {
    const a = ((startDeg + i * step) * Math.PI) / 180
    const b = ((startDeg + (i + 1) * step) * Math.PI) / 180
    const start = Math.round((i * period) / samples)
    const end = Math.round(((i + 1) * period) / samples)
    segments.push({
      from: { x: r3(center.x + rx * Math.cos(a)), y: r3(center.y + ry * Math.sin(a)) },
      to: { x: r3(center.x + rx * Math.cos(b)), y: r3(center.y + ry * Math.sin(b)) },
      startFrame: start,
      durationInFrames: Math.max(1, end - start),
      easing: 'linear',
    })
  }
  return segments
}

/** DEM1 生成器（纯函数：参数 → 轨组；ANA1 直接调用它做面板实例）。 */
export function demoLoopTracks(opts: DemoPanelOptions): Record<string, unknown>[] {
  const { layout, data } = opts
  const dur = Math.max(2, Math.round(opts.durationInFrames))
  const fps = opts.fps
  const path = readDataStr(data, 'path', 'line', 8) === 'orbit' ? 'orbit' : 'line'
  const span = readDataNum(data, 'span', DEM1_DEFAULTS.span, 0.02, 0.6)
  const periodSec = readDataNum(data, 'periodSec', DEM1_DEFAULTS.periodSec, 0.5, 12)
  const rx = readDataNum(data, 'radius', DEM1_DEFAULTS.radius, 2, 40) * (layout.w / 100)
  const ry = readDataNum(data, 'radiusY', DEM1_DEFAULTS.radiusY, 1, 40) * (layout.h / 100)
  const bodies = Math.round(readDataNum(data, 'bodies', DEM1_DEFAULTS.bodies, 1, 3))
  const arrowLen = readDataNum(data, 'arrowLen', DEM1_DEFAULTS.arrowLen, 0, 20) * (layout.w / 100)
  const count = Math.round(readDataNum(data, 'count', DEM1_DEFAULTS.count, 0, 300))
  const distribution = readDataStr(data, 'distribution', 'scatter', 12)
  const motion = readDataStr(data, 'motion', 'jitter', 12)
  const dotPx = readDataNum(data, 'dotPx', DEM1_DEFAULTS.dotPx, 2, 16)
  const flow = readDataNum(data, 'flow', DEM1_DEFAULTS.flow, -4, 4)
  const keys = readDataPairs(data, 'keys', 10) ?? [[0, 0] as const, [1, 1] as const]
  const period = cycleFrames(periodSec, fps, dur)

  const groundV = 0.7
  const bodyW = 0.14
  const bodyH = 0.12
  const groundY = panelY(layout, groundV)
  const tracks: Record<string, unknown>[] = [
    // 地面线（轨迹参照）：描边走 stroke，虚线 0 用于地面而非运动体
    {
      id: `${opts.idPrefix}-ground`,
      type: 'shape',
      shape: 'line',
      color: opts.softColor,
      stroke: opts.softColor,
      strokeWidthPx: 2,
      box: panelBox(layout, 0.03, groundV - 0.002, 0.97, groundV + 0.002),
      startFrame: opts.startFrame,
      durationInFrames: dur,
      fadeFrames: 4,
    },
  ]

  const bodyTracks: Record<string, unknown>[] = []
  if (path === 'orbit') {
    const center = { x: panelX(layout, 0.5), y: panelY(layout, 0.44) }
    const fades = Math.min(8, Math.floor(dur / 8))
    for (let b = 0; b < bodies; b += 1) {
      const startDeg = (b * 360) / bodies
      const anim = orbitTemplate(period, center, rx, ry, startDeg)
      const size = { w: r3(layout.w * bodyW * 0.8), h: r3(layout.h * bodyH * 0.8) }
      bodyTracks.push({
        id: `${opts.idPrefix}-body${String(b + 1)}`,
        type: 'shape',
        shape: 'circle',
        color: opts.color,
        box: { x: center.x, y: center.y, ...size },
        animate: anim,
        cycle: { periodFrames: period },
        exit: exitFade(dur),
        startFrame: opts.startFrame,
        durationInFrames: dur,
        fadeFrames: fades,
      })
    }
  } else {
    // 起点留 20%（= 主体半宽 7% + 箭头 ≤12% + 面板内边 1%）：早期 12% 时主体左缘
    // 只剩 5%，受力箭头要么压到主体上、要么尾部出画布。
    const baseU = 0.2
    const startX = panelX(layout, baseU)
    const travel = span * layout.w
    const mapX = (fraction: number): number => startX + fraction * travel
    const anim = haulTemplate(period, keys, mapX)
    if (anim.length === 0) {
      throwError('CS-DEV-ERR', { detail: `DEM1 自检失败：位移模板为空（keys 需 ≥2 组且比例递增，收到 ${String(keys.length)} 组）` })
    }
    const last = anim[anim.length - 1]
    const lastEnd = (last === undefined ? 0 : (last.startFrame as number) + (last.durationInFrames as number))
    if (lastEnd < period) {
      // 周期模板必须铺满 [0, period)：缺口帧取模后会「回到入场前」断裂（同 cycle 校验口径）。
      throwError('CS-DEV-ERR', { detail: `DEM1 自检失败：位移模板只铺到 ${String(lastEnd)} / ${String(period)} 帧（keys 末组比例必须是 1）` })
    }
    const bodyX = mapX(keys[0]?.[1] ?? 0)
    const body = {
      x: r3(bodyX),
      y: r3(groundY - (layout.h * bodyH) / 2),
      w: r3(layout.w * bodyW),
      h: r3(layout.h * bodyH),
    }
    bodyTracks.push(
      {
        id: `${opts.idPrefix}-body`,
        type: 'shape',
        shape: 'rect',
        color: opts.color,
        radius: 6,
        box: body,
        animate: anim,
        cycle: { periodFrames: period },
        exit: exitFade(dur),
        startFrame: opts.startFrame,
        durationInFrames: dur,
        fadeFrames: Math.min(8, Math.floor(dur / 8)),
      },
      {
        // 承载体（三角形）与主体同 x 段：一眼看出「载重多少」
        id: `${opts.idPrefix}-load`,
        type: 'shape',
        shape: 'triangle',
        color: opts.softColor,
        box: { x: body.x, y: r3(body.y - body.h * 0.72), w: r3(body.w * 0.72), h: r3(body.h * 0.62) },
        animate: anim,
        cycle: { periodFrames: period },
        exit: exitFade(dur),
        startFrame: opts.startFrame,
        durationInFrames: dur,
        fadeFrames: Math.min(8, Math.floor(dur / 8)),
      },
    )
    if (arrowLen > 0.2) {
      // 受力箭头：**尖端贴主体左缘、整体跟着主体走**。
      // 两个坑（65s 实证抽帧逐个暴露）：① 早期把箭头钉在起点 → 主体走出 span 后
      // 「悬空箭头」；② `box` 是**中心语义**（`panelBox` 同口径），按左缘钳位会把
      // 尾部推出画布（实测 `subject-force` 越界到 −3%）。这里按中心算：
      // 尖端 = 主体左缘 = 中心 − 半宽，箭头中心 = 尖端 − 箭头宽/2，宽度不足时收缩。
      const bodyHalf = (layout.w * bodyW) / 2
      const bodyLeft = startX - bodyHalf
      const inset = layout.x + layout.w * 0.01
      const arrowW = Math.min(arrowLen, Math.max(0, bodyLeft - inset))
      if (arrowW > 0.2) {
        const arrowX = bodyLeft - arrowW / 2
        bodyTracks.push({
          id: `${opts.idPrefix}-force`,
          type: 'shape',
          shape: 'arrow',
          color: opts.color,
          stroke: opts.color,
          strokeWidthPx: 2,
          dash: [3, 2],
          dashFlow: flow,
          box: {
            x: r3(arrowX),
            y: r3(groundY - layout.h * 0.16),
            w: r3(arrowW),
            h: r3(layout.h * 0.07),
          },
          animate: haulTemplate(period, keys, (fraction: number) => mapX(fraction) - bodyHalf - arrowW / 2),
          cycle: { periodFrames: period },
          // 错峰 3 帧（ML-01）：主体与承载体必须同帧（同一刚体），箭头是独立语义。
          startFrame: opts.startFrame + 3,
          durationInFrames: dur,
          fadeFrames: 6,
        })
      }
    }
  }

  tracks.push(...bodyTracks)

  const particles = particleLayer(
    opts, 'grains',
    // 沙粒带收在「地面线 ~ caption 之上」：早期铺到 0.96 会与 0.93 的 caption 叠在
    // 一起（65s 实证抽帧里「推开沙子也要用力」就压在粒子点上）。
    panelBox(layout, 0.06, groundV + 0.04, 0.94, groundV + 0.18),
    count, distribution, motion, dotPx, 1.4,
  )
  if (particles !== null) {
    tracks.push(
      {
        // 粒子外框（虚线椭圆，dashFlow 缓慢流动）：把「这一团是重点」圈出来
        id: `${opts.idPrefix}-lens`,
        type: 'shape',
        shape: 'circle',
        color: 'transparent',
        stroke: opts.softColor,
        strokeWidthPx: 1.2,
        dash: [4, 4],
        dashFlow: 0.45,
        box: panelBox(layout, 0.08, groundV + 0.03, 0.92, groundV + 0.19),
        startFrame: opts.startFrame,
        durationInFrames: dur,
        fadeFrames: 4,
      },
      particles,
    )
  }
  tracks.push(...panelChrome(opts))
  return tracks
}

// ─────────────────────────── DEM2 · 波（传播 / 振动） ───────────────────────────

/** CV-498：DEM2 参数缺省。 */
export const DEM2_DEFAULTS = {
  amp: 0.14,
  waves: 3,
  periodSec: 2.4,
  points: 48,
  spread: 0.3,
  grow: 1.2,
} as const

/** 正弦采样路径 `d`（面板局部坐标 → 画布 %）；`phase` 为 0–1 的整周期相位。 */
function wavePath(
  layout: DemoLayout,
  amp: number,
  waves: number,
  points: number,
  phase: number,
): string {
  const mid = 0.52
  const samples = Math.round(clamp(points, 8, 64))
  const parts: string[] = []
  for (let i = 0; i <= samples; i += 1) {
    const u = 0.04 + (i / samples) * 0.92
    const v = mid - amp * Math.sin(((u - 0.04) / 0.92) * waves * Math.PI * 2 + phase * Math.PI * 2)
    parts.push(`${i === 0 ? 'M' : 'L'} ${r3(panelX(layout, u))} ${r3(panelY(layout, v))}`)
  }
  return parts.join(' ')
}

/**
 * DEM2 生成器（纯函数）。
 *
 * 为什么是 `draw` 生长而不是 `dashFlow` 流动：`path` 分支只消费 `draw`
 *（虚线流动是 `rect/circle/line/polygon` 族的能力，K1 的范围写明在 `Shape.tsx`）。
 * 写 `dash` 在 path 上会被校验层判「不生效」—— 本卡不写不生效的字段，
 * 「波前推进」用生长语义表达（与雪橇水桥同路），相位差用**次波滞后**表达。
 */
export function demoWaveTracks(opts: DemoPanelOptions): Record<string, unknown>[] {
  const { layout, data } = opts
  const dur = Math.max(2, Math.round(opts.durationInFrames))
  const amp = readDataNum(data, 'amp', DEM2_DEFAULTS.amp, 0.02, 0.32)
  const waves = Math.round(readDataNum(data, 'waves', DEM2_DEFAULTS.waves, 1, 8))
  const periodSec = readDataNum(data, 'periodSec', DEM2_DEFAULTS.periodSec, 0.6, 8)
  const points = Math.round(readDataNum(data, 'points', DEM2_DEFAULTS.points, 8, 64))
  const spread = readDataNum(data, 'spread', DEM2_DEFAULTS.spread, 0, 0.9)
  const growSec = readDataNum(data, 'grow', DEM2_DEFAULTS.grow, 0.2, 4)
  const fps = Math.max(1, opts.fps)
  const period = cycleFrames(periodSec, fps, dur)
  const growFrames = Math.max(2, Math.min(dur, Math.round(growSec * fps)))
  const lagFrames = Math.max(0, Math.min(dur - 2, Math.round(spread * growFrames)))
  const crestPulse = [
    { from: { scale: 0.82, opacity: 0.9 }, to: { scale: 1.18, opacity: 0.55 }, startFrame: 0, durationInFrames: Math.max(1, Math.round(period / 2)), easing: 'easeInOut' },
    { from: { scale: 1.18, opacity: 0.55 }, to: { scale: 0.82, opacity: 0.9 }, startFrame: Math.max(1, Math.round(period / 2)), durationInFrames: Math.max(1, period - Math.round(period / 2)), easing: 'easeInOut' },
  ]

  const tracks: Record<string, unknown>[] = [
    // 中线（静止基准）
    {
      id: `${opts.idPrefix}-axis`,
      type: 'shape',
      shape: 'line',
      color: opts.softColor,
      stroke: opts.softColor,
      strokeWidthPx: 1.4,
      dash: [1.6, 2.4],
      box: panelBox(layout, 0.04, 0.518, 0.96, 0.522),
      startFrame: opts.startFrame,
      durationInFrames: dur,
      fadeFrames: 4,
    },
    // 主波形：自左向右生长（波前推进）
    {
      id: `${opts.idPrefix}-wave-a`,
      type: 'shape',
      shape: 'path',
      color: opts.color,
      d: wavePath(layout, amp, waves, points, 0),
      strokeWidth: 0.7,
      draw: { to: 1, durationInFrames: growFrames, easing: 'easeOutCubic' },
      exit: exitFade(dur),
      startFrame: opts.startFrame,
      durationInFrames: dur,
      fadeFrames: 6,
    },
    // 次波形：半周期相位 + 滞后生长（两列波前看得出来「相位差」）
    {
      id: `${opts.idPrefix}-wave-b`,
      type: 'shape',
      shape: 'path',
      color: opts.color,
      d: wavePath(layout, amp * 0.62, waves, points, 0.5),
      strokeWidth: 0.45,
      draw: {
        to: 1,
        startFrame: lagFrames,
        durationInFrames: Math.max(2, Math.min(growFrames, dur - lagFrames)),
        easing: 'easeOutCubic',
      },
      transform: { opacity: 0.42 },
      exit: exitFade(dur),
      startFrame: opts.startFrame,
      durationInFrames: dur,
      fadeFrames: 8,
    },
  ]

  // 波峰标记：每个峰一个圆点（位置随 waves 变 —— 改 waves 画面必变）
  for (let i = 0; i < waves; i += 1) {
    const u = 0.04 + ((i + 0.25) / waves) * 0.92
    const v = 0.52 - amp * 0.94
    tracks.push({
      id: `${opts.idPrefix}-crest${String(i + 1)}`,
      type: 'shape',
      shape: 'circle',
      color: opts.color,
      box: panelBox(layout, u - 0.012, v - 0.012, u + 0.012, v + 0.012),
      animate: crestPulse,
      cycle: { periodFrames: period },
      transform: { opacity: 0.85 },
      startFrame: opts.startFrame,
      durationInFrames: dur,
      fadeFrames: 6,
    })
  }

  tracks.push(...panelChrome(opts))
  return tracks
}

// ─────────────────────────── DEM3 · 脉冲（节拍 / 呼吸） ───────────────────────────

/** CV-498：DEM3 参数缺省。 */
export const DEM3_DEFAULTS = {
  rings: 2,
  periodSec: 1.8,
  count: 80,
  dotPx: 6,
} as const

/** DEM3 生成器（纯函数）。 */
export function demoPulseTracks(opts: DemoPanelOptions): Record<string, unknown>[] {
  const { layout, data } = opts
  const dur = Math.max(2, Math.round(opts.durationInFrames))
  const rings = Math.round(readDataNum(data, 'rings', DEM3_DEFAULTS.rings, 1, 3))
  const periodSec = readDataNum(data, 'periodSec', DEM3_DEFAULTS.periodSec, 0.8, 6)
  const count = Math.round(readDataNum(data, 'count', DEM3_DEFAULTS.count, 0, 300))
  const distribution = readDataStr(data, 'distribution', 'cluster', 12)
  const motion = readDataStr(data, 'motion', 'breath', 12)
  const dotPx = readDataNum(data, 'dotPx', DEM3_DEFAULTS.dotPx, 2, 16)
  const period = cycleFrames(periodSec, opts.fps, dur)
  const half = Math.max(1, Math.round(period / 2))
  // 扩张脉冲：一半放大到峰值，一半收回 —— 两段首尾相接铺满周期（cycle 校验口径）。
  const pulse = [
    { from: { scale: 0.72, opacity: 0.9 }, to: { scale: 1.16, opacity: 0.5 }, startFrame: 0, durationInFrames: half, easing: 'easeOutCubic' },
    { from: { scale: 1.16, opacity: 0.5 }, to: { scale: 0.72, opacity: 0.9 }, startFrame: half, durationInFrames: Math.max(1, period - half), easing: 'easeInOut' },
  ]
  const tracks: Record<string, unknown>[] = []
  const center = { x: panelX(layout, 0.5), y: panelY(layout, 0.46) }
  for (let i = 0; i < rings; i += 1) {
    const scale = 0.34 + i * 0.2
    tracks.push({
      id: `${opts.idPrefix}-ring${String(i + 1)}`,
      type: 'shape',
      shape: 'circle',
      color: 'transparent',
      stroke: opts.color,
      strokeWidthPx: 2,
      // svgEnhanced 的 circle 用 boxW 定直径（r = boxW/2），高只决定盒框 ⇒ 两轴同源
      box: {
        x: center.x,
        y: center.y,
        w: r3(layout.w * scale * 0.5),
        h: r3(layout.w * scale * 0.5),
      },
      animate: pulse,
      cycle: { periodFrames: period },
      exit: exitFade(dur),
      startFrame: opts.startFrame,
      durationInFrames: dur,
      fadeFrames: 6,
    })
  }
  tracks.push({
    id: `${opts.idPrefix}-core`,
    type: 'shape',
    shape: 'circle',
    color: opts.color,
    box: panelBox(layout, 0.47, 0.43, 0.53, 0.49),
    startFrame: opts.startFrame,
    durationInFrames: dur,
    fadeFrames: 4,
  })
  const particles = particleLayer(
    opts, 'field',
    panelBox(layout, 0.08, 0.2, 0.92, 0.86),
    count, distribution, motion, dotPx, periodSec,
  )
  if (particles !== null) tracks.push(particles)
  tracks.push(...panelChrome(opts))
  return tracks
}

// ─────────────────────────── 注册三张卡 ───────────────────────────

/** 独立成段的上下文 → 面板选项（全画布）。 */
function ctxPanel(ctx: CardRenderContext, color: string, softColor: string): DemoPanelOptions {
  return {
    idPrefix: ctx.segmentId,
    startFrame: ctx.startFrame,
    durationInFrames: ctx.durationInFrames,
    fps: ctx.fps ?? 30,
    layout: FULL_LAYOUT,
    data: ctx.data,
    color,
    softColor,
    title: ctx.label,
    caption: ctx.copy,
  }
}

const DEMO_TAGS = ['图形', '流程', '单主体'] as const

registerCard({
  id: 'DEM1',
  title: 'DEMO-orbit · 循环运动演示',
  dataKeys: ['path', 'span', 'periodSec', 'radius', 'radiusY', 'bodies', 'arrowLen', 'count', 'distribution', 'motion', 'dotPx', 'flow', 'keys'],
  intent: {
    use: '一个主体沿路径循环运动（往复拉行 / 绕心环行）+ 环境粒子 + 受力箭头，讲推力、阻力、周期。',
    notUse: '需要中心-绕行体的天体轨道（素材图 / 近远点脉动 / 3D 倾角）用 ORB1；要同屏左右两种参数对比用 ANA1；要「粒子聚散 / 呼吸节拍」而非刚体位移用 DEM3；要「场里波前推进」用 DEM2；运动主体超过 3 个的段（bodies 上限 3，再多就成一团）；要承载 3 行以上文字的段（本卡只留标题 + 一行 caption）。',
    needs: '零素材；参数走 data（path/span/periodSec/radius/radiusY/bodies/arrowLen/count/distribution/motion/dotPx/flow/keys）+ 一句 caption。',
    tags: [...DEMO_TAGS],
  },
  energy: '中',
  duration: { min: 3, max: 12 },
  assets: [],
  variants: [
    {
      id: 'haul-step',
      label: '走走停停（阻力大）',
      overrides: {
        path: 'line',
        periodSec: 3.2,
        keys: [[0, 0], [0.18, 0.16], [0.26, 0.16], [0.44, 0.42], [0.52, 0.42], [0.72, 0.72], [0.8, 0.72], [1, 1]],
      },
    },
    {
      id: 'orbit-slow',
      label: '慢速环行（周期感）',
      overrides: { path: 'orbit', periodSec: 4.2, bodies: 2 },
    },
  ],
  generate: (ctx) => demoLoopTracks(ctxPanel(ctx, ctx.accentColor, DEFAULT_DEMO_SOFT)),
})

registerCard({
  id: 'DEM2',
  title: 'DEMO-wave · 波传播演示',
  dataKeys: ['amp', 'waves', 'periodSec', 'points', 'spread', 'grow'],
  intent: {
    use: '可调振幅与波数的波形（自左向右生长）+ 波峰标记，讲传播、振动、压缩与相位。',
    notUse: '要阵列点被波扫过（格点径向波）的段用 FX6；要粒子散粒抖动 / 抱团呼吸用 DEM3；要刚体沿路径位移（拉行 / 环行）用 DEM1；波峰要写数值标注的段（标记只出点，读数用 B1 或 DAT 类）。',
    needs: '零素材；参数走 data（amp/waves/periodSec/points/spread/grow）+ 一句 caption。',
    tags: [...DEMO_TAGS],
  },
  energy: '中低',
  duration: { min: 3, max: 12 },
  assets: [],
  variants: [
    { id: 'micro-wave', label: '高频微幅（细密传播）', overrides: { amp: 0.06, waves: 6, spread: 0.45 } },
    { id: 'heavy-wave', label: '低频大幅（重波）', overrides: { amp: 0.26, waves: 2, grow: 2 } },
  ],
  generate: (ctx) => demoWaveTracks(ctxPanel(ctx, ctx.accentColor, DEFAULT_DEMO_SOFT)),
})

registerCard({
  id: 'DEM3',
  title: 'DEMO-pulse · 脉冲/呼吸演示',
  dataKeys: ['rings', 'periodSec', 'count', 'distribution', 'motion', 'dotPx'],
  intent: {
    use: '同心脉冲环 + 粒子场（散粒抖动 / 抱团呼吸），讲节拍、密度、聚散与呼吸。',
    notUse: '要颗粒被推到前方堆起来的「阻力」叙事用 DEM1（脉冲没有方向性）；要波形传播（场里相位推进）用 DEM2；粒数需要超过 300 的段（渲染成本闸 300，超了截断）；要真实粒子贴图素材的段（本卡只画代码粒子）。',
    needs: '零素材；参数走 data（rings/periodSec/count/distribution/motion/dotPx）+ 一句 caption。',
    tags: [...DEMO_TAGS],
  },
  energy: '中',
  duration: { min: 3, max: 12 },
  assets: [],
  variants: [
    { id: 'scatter-jitter', label: '散粒独立抖动', overrides: { distribution: 'scatter', motion: 'jitter', count: 110 } },
    { id: 'cluster-breath', label: '抱团呼吸', overrides: { distribution: 'cluster', motion: 'breath', count: 80 } },
  ],
  generate: (ctx) => demoPulseTracks(ctxPanel(ctx, ctx.accentColor, DEFAULT_DEMO_SOFT)),
})
