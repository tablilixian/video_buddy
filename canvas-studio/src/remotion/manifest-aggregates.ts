/**
 * RQ-22（REQ-038）· **聚合型原语**的契约 —— 把 N 个同构元素压成 1 条轨。
 *
 * 为什么单独一个文件：`manifest.ts` 在 file-size-guard 的行数棘轮上，5 个新轨道类型
 * 的字段与注释体量 ≈ 200 行。沿 `manifest-transform.ts` 外提先例：本模块零依赖
 *（校验辅助本地实现，与 `manifest.ts` 内部同名判定同口径），`manifest.ts` 反向
 * re-export 类型并接线 `CompositionTrack` union / `TRACK_TYPES` / `KNOWN_TRACK_KEYS` /
 * `validateManifest` 的五个 case。单向无环。
 *
 * ## 五种原语与承担（需求正本 §3 RQ-22 表）
 *
 * | 原语 | 承担 | playsout 对应 |
 * | --- | --- | --- |
 * | `logoWall` | 合作方 logo 墙 | 21 partner logo（手搓 21 条 image 轨 → 1 条） |
 * | `assetGrid` | 截图墙 / 海报墙 / 目录墙 | 16 张 `textures-live-*`（16 条 → 1 条） |
 * | `chipRow` | 芯片条 / 标签行 | hero 底部芯片条（若干 shape+textCard → 1 条） |
 * | `codePanel` | 代码面板 | Sdk 镜头的代码窗（底板+文字多轨 → 1 条） |
 * | `ticker` | 无限滚动墙 / 跑马灯 | Audience 镜头的滚动人群墙 |
 *
 * ## 单位与布局口径
 *
 * - 所有 px 参数 = **1080 高设计 px**，渲染时经 `type-scale.ts` 的 `scaleDesignPx`
 *   按画布高缩放（与 title/bullets 同一套「按设计画布设计」的既有口径）。
 * - `box` 沿用 BaseTrack 中心语义（0–100）；网格在盒内**居中**排布
 *   （`aggregate-layout.ts` 纯函数，可单测）。
 * - 单元入场 = 每单元 `fadeFrames`（缺省 6）线性淡入 + easeOut 上移 14px，
 *   按 `stagger` 帧错峰；纯帧函数（`unitEnterAt`），零随机源。
 */
import type { BaseTrack } from './manifest.js'

/** 与 `manifest.ts` 内部同名判定同口径（校验辅助，本模块不 import 运行时代码）。 */
function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 单元内图片适配：logo 墙缺省 contain（不裁标），截图墙缺省 cover（填满裁切）。 */
export type AggregateFit = 'contain' | 'cover'

/** RQ-22 · `logoWall` —— 合作方 logo 墙（灰阶 + 错峰入场）。 */
export interface LogoWallTrack extends BaseTrack {
  type: 'logoWall'
  /** logo 图片 URL（同源资产，逐个 `validateAssetRefField`）。 */
  logos: string[]
  /** 列数（1–20；缺省按 √n 取方阵列数）。行数 = ceil(n / columns)。 */
  columns?: number
  /** 单元格宽 / 高（设计 px；logo 墙建议同值方格）。 */
  cellW?: number
  cellH?: number
  /** 单元间距（设计 px，缺省 24）。 */
  gapX?: number
  gapY?: number
  /** 单元圆角（设计 px，缺省 12；0 = 直角）。 */
  radius?: number
  /** 灰度显示（true = 21 张灰阶 logo 不再依赖预生成 PNG）。缺省 false。 */
  grayscale?: boolean
  /** 单元内适配，缺省 `contain`（logo 不裁切）。 */
  fit?: AggregateFit
  /** 入场错峰（帧/单元，缺省 2；0 = 同步入场）。⚠️ 刻意不叫 `stagger`/`fadeFrames` —— 那两个名字在 `BaseTrack` 已占用（整轨级），单元级加 `unit` 前缀防模型混写。 */
  unitStagger?: number
  /** 单元淡入时长（帧，缺省 6）。语义见 `unitStagger` 的改名注。 */
  unitFadeFrames?: number
  /** 单元底色（缺省透明；logo 卡片感可给 rgba 白/黑）。 */
  cellBackground?: string
}

/** RQ-22 · `assetGrid` —— 截图墙 / 海报墙 / 目录墙。 */
export interface AssetGridTrack extends BaseTrack {
  type: 'assetGrid'
  /** 图片 URL（同源资产）。 */
  assets: string[]
  /** 列数（1–20；缺省按 √n 取方阵列数）。 */
  columns?: number
  cellW?: number
  cellH?: number
  gapX?: number
  gapY?: number
  /** 单元圆角（设计 px，缺省 8）。 */
  radius?: number
  /** 单元内适配，缺省 `cover`（截图墙填满裁切）。 */
  fit?: AggregateFit
  unitStagger?: number
  unitFadeFrames?: number
  cellBackground?: string
}

/** RQ-22 · `chipRow` —— 芯片条 / 标签行（文本药丸）。 */
export interface ChipRowTrack extends BaseTrack {
  type: 'chipRow'
  /** 芯片文本（逐条非空）。 */
  chips: string[]
  /** 排列方向，缺省 `row`。 */
  direction?: 'row' | 'column'
  /** 芯片间距（设计 px，缺省 12）。 */
  gap?: number
  /** 药丸圆角（设计 px，缺省 999 = 全圆药丸；0 = 直角标签）。 */
  radius?: number
  /** 芯片字号（设计 px，缺省 22）。 */
  fontPx?: number
  /** 文本色（缺省 `#ECECF2`）。 */
  color?: string
  /** 药丸底色（缺省 `rgba(255,255,255,0.08)`；`'transparent'` = 纯文本条）。 */
  background?: string
  /** 药丸描边色（缺省不描）。 */
  border?: string
  /** 水平内边距（设计 px，缺省 16）。 */
  padX?: number
  /** 垂直内边距（设计 px，缺省 8）。 */
  padY?: number
  unitStagger?: number
  unitFadeFrames?: number
}

/** RQ-22 · `codePanel` —— 代码面板（底板 + 窗栏 + 等宽代码 + 可选滚动）。 */
export interface CodePanelTrack extends BaseTrack {
  type: 'codePanel'
  /** 代码文本（`\n` 分行；不折行，超宽被面板裁切）。 */
  code: string
  /** 窗栏标题（如 `sdk.ts`；缺省无窗栏，只有面板）。 */
  title?: string
  /** 代码字号（设计 px，缺省 18）。 */
  fontPx?: number
  /** 行高倍数（缺省 1.5）。 */
  lineHeight?: number
  /** 面板底色（缺省 `#0D1117`）。 */
  background?: string
  /** 面板圆角（设计 px，缺省 16）。 */
  radius?: number
  /** 代码文本色（缺省 `#D4D4D8`）。 */
  color?: string
  /** 窗栏三点的强调色（缺省 `#98A3FF`）。 */
  accentColor?: string
  /** 面板内边距（设计 px，缺省 24）。 */
  padding?: number
  /** 向上滚动速度（设计 px/帧，缺省 0 = 静态；内容超面板高时用它滚出）。 */
  scrollSpeed?: number
}

/** RQ-22 · `ticker` —— 无限滚动墙 / 跑马灯（文本循环平移）。 */
export interface TickerTrack extends BaseTrack {
  type: 'ticker'
  /** 循环条目（逐条非空；用 `separator` 连接成一轮）。 */
  items: string[]
  /** 方向，缺省 `left`（向左滚）。 */
  direction?: 'left' | 'right'
  /** 平移速度（设计 px/帧，缺省 2）。 */
  speed?: number
  /** 条目间距（设计 px，缺省 48）。 */
  gap?: number
  /** 字号（设计 px，缺省 28）。 */
  fontPx?: number
  /** 文本色（缺省 `#6E6E86`）。 */
  color?: string
  /** 分隔符（缺省 ` · `；空串 = 无分隔直接拼）。 */
  separator?: string
  /** 两端淡出宽（设计 px，缺省 120；0 = 不淡出）。 */
  fadeWidth?: number
}

/**
 * CV-497（K3 · 拍板 B）· `particleField` —— 散粒粒子聚合原语（**一条轨顶 count 个粒子**）。
 *
 * 来源：雪橇实验网页的沙粒层（干沙散粒独立 jitter / 湿沙抱团 breath）。与 `dotWave`
 * 的分工（G3 互指）：dotWave = **格点 + 径向波**（「波扫过阵列」）；particleField =
 * **散粒独立运动**（无波源、逐粒错相位）。数学在 `particle-field-math.ts`（纯函数），
 * 逐粒参数由 `hash(seed + index)` 派生 —— 同 manifest 两次渲染逐帧一致（确定性铁律，
 * 禁 Math.random）。渲染成本闸：count ≤ 300（对齐 dotWave 960 点口径的量级）。
 */
export interface ParticleFieldTrack extends BaseTrack {
  type: 'particleField'
  /** 粒数（[2, 300] 整数 —— 渲染成本闸）。 */
  count: number
  /** 分布形态：`scatter` 盒内均匀散布（干沙）/ `cluster` 4 团簇（湿沙）。缺省 `scatter`。 */
  distribution?: 'scatter' | 'cluster'
  /** 运动形态：`jitter` 位置游走（干沙）/ `breath` 原地呼吸（湿沙）。缺省 `jitter`。 */
  motion?: 'jitter' | 'breath'
  /** 粒径（设计 px，缺省 8）。 */
  dotPx?: number
  /** 粒子色（缺省 `#8fa3b8`）。 */
  color?: string
  /** 运动周期（秒，[0.4, 4]，缺省 1.4 —— 网页 1.3–1.8s 量级）。 */
  periodSec?: number
  /** jitter 位移幅度（设计 px，[0, 8]，缺省 1.4；breath 时忽略）。 */
  jitterAmp?: number
  /** 呼吸缩放幅度（[0, 0.6]，缺省 0.16）。 */
  breathAmp?: number
  /** 相位表种子（缺省用 track.id —— 同轨同表，跨帧恒定；换 seed = 换一套散布）。 */
  seed?: string
  /** 辉光开关（缺省 false —— 散粒量大时辉光成本翻倍，按需开）。 */
  glow?: boolean
}

/**
 * CV-497（P2）· `figure` 人物聚合轨（**一人一轨**：头/躯干/双臂/双腿 + 摆动 + 整组拉行
 * 全部内建）。雪橇实验网页的「拉车小人」此前一人 6 条 shape 轨 × pivot 手铺摆动段
 *（12 轨 / ~200 段 animate）—— 聚合后摆动是参数化正弦（`figure-math.ts` 纯函数）、
 * 拉行是折线插值，组变换语义由聚合轨内化。零随机源（错相位用 `phaseDelay` 显式声明）。
 *
 * 几何口径：`box` = 人的包围盒（底边 = 地面），站姿居盒中轴；`pose:'walk'` 四肢摆动、
 * `'stand'` 静止站立。
 */
export interface FigureTrack extends BaseTrack {
  type: 'figure'
  /** 线稿色（缺省 `#eef5f3`）。 */
  color?: string
  /** 姿态：`walk` 四肢摆动（缺省）/ `stand` 静止站立。 */
  pose?: 'walk' | 'stand'
  /** 摆幅（度，[0, 45]，缺省 14 —— 网页 arm ±17° / leg ±11° 的量级）。 */
  swingAmp?: number
  /** 摆动周期（秒，[0.4, 4]，缺省 1.8 —— 网页 1.8s）。 */
  periodSec?: number
  /** 错相位（秒，[0, 4]，缺省 0 —— 多小人各给不同值错开用力节奏）。 */
  phaseDelay?: number
  /**
   * 整组拉行折线（雪橇「走走停停」）：`[帧比例 0–1, 累计位移 画布%][]`，段间线性插值、
   * 末段后停在最后位移；位移为正向右、负向左。空/缺省 = 不拉行。
   */
  haul?: readonly (readonly [number, number])[]
}

/**
 * CV-495 · `dotWave` —— 点阵波聚合原语（**一条轨顶 cols×rows 个点**）。
 *
 * 来源：video-shotcraft-dsh `demos/ui-entrance/radial-wave`（Apache-2.0，手法参考、
 * 独立实现；上游 58 行 TSX ⇒ 本仓复刻实验的 307 轨 / 2.5MB manifest ⇒ 聚合后 1 条轨）。
 * 波数学在 `dot-wave-math.ts`（纯函数，组件与测试共用）；缺省参数 = 上游标定值
 * （SSIM 0.9858 的同款公式）。无素材、无文字 —— text-fit-audit / asset-check 零涉及。
 */
export interface DotWaveTrack extends BaseTrack {
  type: 'dotWave'
  /** 阵列规模：cols×rows 个点（cols 4–40 / rows 3–24；点数 ≤960 保渲染成本）。 */
  cols: number
  rows: number
  /** 点径（设计 px，缺省 10 —— 上游 480×270 设计坐标标定）。 */
  dotPx?: number
  /** 常态点色（缺省 #6c8cff）。 */
  color?: string
  /** 脉冲峰值硬切色（缺省 #b9f2ff）。 */
  hotColor?: string
  /** 辉光色（缺省 #7fd8ff；glow=false 时忽略）。 */
  glowColor?: string
  /** 波源（盒内归一化 0–1，缺省 0.5/0.5 几何中心；改角落必须重看 maxD 归一）。 */
  originX?: number
  originY?: number
  /** 波参数（缺省 = 上游标定；手感见 card-usage 的 FX6 参数表）。 */
  waveSpeed?: number
  travel?: number
  overshoot?: number
  secondWaveStart?: number
  hotThreshold?: number
  /** 辉光开关（缺省 true；关掉 ≈ 每帧省一半渲染成本，复刻实测 354→151ms/帧）。 */
  glow?: boolean
}

/** 聚合轨 union（`CompositionTrack` 接线用）。 */
export type AggregateTrack = LogoWallTrack | AssetGridTrack | ChipRowTrack | CodePanelTrack | TickerTrack | DotWaveTrack | ParticleFieldTrack | FigureTrack

/** 聚合轨型的 KNOWN_TRACK_KEYS 键集（`manifest.ts` 接线用；实现真实读取）。 */
export const AGGREGATE_KNOWN_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  logoWall: new Set(['logos', 'columns', 'cellW', 'cellH', 'gapX', 'gapY', 'radius', 'grayscale', 'fit', 'unitStagger', 'unitFadeFrames', 'cellBackground']),
  assetGrid: new Set(['assets', 'columns', 'cellW', 'cellH', 'gapX', 'gapY', 'radius', 'fit', 'unitStagger', 'unitFadeFrames', 'cellBackground']),
  chipRow: new Set(['chips', 'direction', 'gap', 'radius', 'fontPx', 'color', 'background', 'border', 'padX', 'padY', 'unitStagger', 'unitFadeFrames']),
  codePanel: new Set(['code', 'title', 'fontPx', 'lineHeight', 'background', 'radius', 'color', 'accentColor', 'padding', 'scrollSpeed']),
  ticker: new Set(['items', 'direction', 'speed', 'gap', 'fontPx', 'color', 'separator', 'fadeWidth']),
  dotWave: new Set(['cols', 'rows', 'dotPx', 'color', 'hotColor', 'glowColor', 'originX', 'originY',
    'waveSpeed', 'travel', 'overshoot', 'secondWaveStart', 'hotThreshold', 'glow']),
  particleField: new Set(['count', 'distribution', 'motion', 'dotPx', 'color', 'periodSec', 'jitterAmp', 'breathAmp', 'seed', 'glow']),
  figure: new Set(['color', 'pose', 'swingAmp', 'periodSec', 'phaseDelay', 'haul']),
}

/** 聚合轨型名集合（`TRACK_TYPES` 扩容用）。 */
export const AGGREGATE_TYPES: ReadonlySet<string> = new Set(['logoWall', 'assetGrid', 'chipRow', 'codePanel', 'ticker', 'dotWave', 'particleField', 'figure'])

/** 数组字段校验：每项非空字符串、条数 1–200。 */
function validateStringList(
  value: unknown,
  at: string,
  field: string,
  max: number,
  errors: string[],
): boolean {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${at}.${field} 必须是非空数组（聚合原语的核心就是元素列表）`)
    return false
  }
  if (value.length > max) {
    errors.push(`${at}.${field} 最多 ${max} 项（当前 ${value.length}；更多请拆多条轨）`)
    return false
  }
  value.forEach((item, index) => {
    if (!isNonEmptyString(item)) errors.push(`${at}.${field}[${index}] 必须是非空字符串`)
  })
  return true
}

function validateNumber(
  value: unknown,
  at: string,
  field: string,
  min: number,
  max: number,
  errors: string[],
  integer = false,
): void {
  if (value === undefined) return
  const ok = isFiniteNumber(value) && value >= min && value <= max && (!integer || Number.isInteger(value))
  if (!ok) {
    const range = integer ? `[${min}, ${max}] 的整数` : `[${min}, ${max}] 的有限数`
    errors.push(`${at}.${field} 必须是 ${range}`)
  }
}

/**
 * 聚合轨统一校验（`validateManifest` 的五个 case 共用；只报本族字段，
 * 通用字段 box/animate/fx 由 manifest.ts 的通用段照常处理）。
 */
export function validateAggregateTrack(
  track: Record<string, unknown>,
  at: string,
  errors: string[],
  warnings: string[],
): void {
  const type = track.type
  if (type === 'logoWall') {
    const logosOk = validateStringList(track.logos, at, 'logos', 200, errors)
    if (logosOk && Array.isArray(track.logos)) {
      (track.logos as unknown[]).forEach((logo: unknown, index: number) => {
        if (isNonEmptyString(logo) && !logo.startsWith('/')) {
          warnings.push(`${at}.logos[${index}] 应为同源资产 URL（/canvas-studio/assets/… 开头或 / 开头）`)
        }
      })
    }
    validateNumber(track.columns, at, 'columns', 1, 20, errors, true)
    validateNumber(track.cellW, at, 'cellW', 8, 2000, errors)
    validateNumber(track.cellH, at, 'cellH', 8, 2000, errors)
    validateNumber(track.gapX, at, 'gapX', 0, 500, errors)
    validateNumber(track.gapY, at, 'gapY', 0, 500, errors)
    validateNumber(track.radius, at, 'radius', 0, 500, errors)
    validateNumber(track.unitStagger, at, 'unitStagger', 0, 60, errors, true)
    validateNumber(track.unitFadeFrames, at, 'unitFadeFrames', 0, 90, errors, true)
    if (track.grayscale !== undefined && typeof track.grayscale !== 'boolean') {
      errors.push(`${at}.grayscale 必须是布尔值`)
    }
    if (track.fit !== undefined && track.fit !== 'contain' && track.fit !== 'cover') {
      errors.push(`${at}.fit 非法（${String(track.fit)}）—— 白名单：contain / cover`)
    }
  } else if (type === 'assetGrid') {
    validateStringList(track.assets, at, 'assets', 200, errors)
    validateNumber(track.columns, at, 'columns', 1, 20, errors, true)
    validateNumber(track.cellW, at, 'cellW', 8, 2000, errors)
    validateNumber(track.cellH, at, 'cellH', 8, 2000, errors)
    validateNumber(track.gapX, at, 'gapX', 0, 500, errors)
    validateNumber(track.gapY, at, 'gapY', 0, 500, errors)
    validateNumber(track.radius, at, 'radius', 0, 500, errors)
    validateNumber(track.unitStagger, at, 'unitStagger', 0, 60, errors, true)
    validateNumber(track.unitFadeFrames, at, 'unitFadeFrames', 0, 90, errors, true)
    if (track.fit !== undefined && track.fit !== 'contain' && track.fit !== 'cover') {
      errors.push(`${at}.fit 非法（${String(track.fit)}）—— 白名单：contain / cover`)
    }
  } else if (type === 'chipRow') {
    validateStringList(track.chips, at, 'chips', 64, errors)
    validateNumber(track.gap, at, 'gap', 0, 200, errors)
    validateNumber(track.radius, at, 'radius', 0, 999, errors)
    validateNumber(track.fontPx, at, 'fontPx', 8, 200, errors)
    validateNumber(track.padX, at, 'padX', 0, 200, errors)
    validateNumber(track.padY, at, 'padY', 0, 200, errors)
    validateNumber(track.unitStagger, at, 'unitStagger', 0, 60, errors, true)
    validateNumber(track.unitFadeFrames, at, 'unitFadeFrames', 0, 90, errors, true)
    for (const field of ['color', 'background', 'border'] as const) {
      if (track[field] !== undefined && !isNonEmptyString(track[field])) {
        errors.push(`${at}.${field} 必须是非空字符串`)
      }
    }
    if (track.direction !== undefined && track.direction !== 'row' && track.direction !== 'column') {
      errors.push(`${at}.direction 非法（${String(track.direction)}）—— 白名单：row / column`)
    }
  } else if (type === 'codePanel') {
    if (!isNonEmptyString(track.code)) {
      errors.push(`${at}.code 必须是非空字符串（\\n 分行）`)
    }
    validateNumber(track.fontPx, at, 'fontPx', 8, 100, errors)
    validateNumber(track.lineHeight, at, 'lineHeight', 0.8, 4, errors)
    validateNumber(track.radius, at, 'radius', 0, 200, errors)
    validateNumber(track.padding, at, 'padding', 0, 200, errors)
    validateNumber(track.scrollSpeed, at, 'scrollSpeed', 0, 30, errors)
    for (const field of ['title', 'background', 'color', 'accentColor'] as const) {
      if (track[field] !== undefined && !isNonEmptyString(track[field])) {
        errors.push(`${at}.${field} 必须是非空字符串`)
      }
    }
  } else if (type === 'ticker') {
    validateStringList(track.items, at, 'items', 64, errors)
    validateNumber(track.speed, at, 'speed', 0, 30, errors)
    validateNumber(track.gap, at, 'gap', 0, 500, errors)
    validateNumber(track.fontPx, at, 'fontPx', 8, 200, errors)
    validateNumber(track.fadeWidth, at, 'fadeWidth', 0, 1000, errors)
    for (const field of ['color', 'separator'] as const) {
      if (track[field] !== undefined && !isNonEmptyString(track[field])) {
        errors.push(`${at}.${field} 必须是非空字符串`)
      }
    }
    if (track.direction !== undefined && track.direction !== 'left' && track.direction !== 'right') {
      errors.push(`${at}.direction 非法（${String(track.direction)}）—— 白名单：left / right`)
    }
  } else if (type === 'dotWave') {
    // CV-495：点阵波 —— 阵列规模、点径与波参数的取值域。
    // 点数上限 960：复刻实测 153 点带辉光 354ms/帧，960 点 ≈ 2.2s/帧的量级边界（渲染成本闸）。
    const cols = track.cols
    const rows = track.rows
    if (!isFiniteNumber(cols) || !Number.isInteger(cols) || cols < 4 || cols > 40) {
      errors.push(`${at}.cols 必须是 [4, 40] 的整数（距离分档 <4 列读作同心环跳变）`)
    }
    if (!isFiniteNumber(rows) || !Number.isInteger(rows) || rows < 3 || rows > 24) {
      errors.push(`${at}.rows 必须是 [3, 24] 的整数`)
    }
    if (isFiniteNumber(cols) && isFiniteNumber(rows) && cols * rows > 960) {
      errors.push(`${at} 阵列 ${cols}×${rows} = ${cols * rows} 点超上限 960 —— 渲染成本闸（153 点 ≈ 354ms/帧，见 card-usage FX6 已知坑）`)
    }
    validateNumber(track.dotPx, at, 'dotPx', 2, 80, errors)
    for (const field of ['color', 'hotColor', 'glowColor'] as const) {
      if (track[field] !== undefined && !isNonEmptyString(track[field])) {
        errors.push(`${at}.${field} 必须是非空字符串`)
      }
    }
    for (const field of ['originX', 'originY'] as const) {
      validateNumber(track[field], at, field, 0, 1, errors)
    }
    validateNumber(track.waveSpeed, at, 'waveSpeed', 0.1, 1.5, errors)
    validateNumber(track.travel, at, 'travel', 0.03, 0.6, errors)
    validateNumber(track.overshoot, at, 'overshoot', 0, 0.8, errors)
    // >1 = 数学关断（窗口起点越过 t=1，波永不开始）—— single-wave 变体用，不是越界。
    validateNumber(track.secondWaveStart, at, 'secondWaveStart', 0.2, 2, errors)
    // >1 = 永不硬切（pulse2 ≤ 1 恒 false）—— single-wave 的哨兵值 2。
    validateNumber(track.hotThreshold, at, 'hotThreshold', 0.05, 2, errors)
    if (track.glow !== undefined && typeof track.glow !== 'boolean') {
      errors.push(`${at}.glow 必须是布尔值`)
    }
  } else if (type === 'particleField') {
    // CV-497（K3）：散粒粒子 —— 粒数成本闸 + 分布/运动枚举 + 运动参数取值域。
    const count = track.count
    if (!isFiniteNumber(count) || !Number.isInteger(count) || count < 2 || count > 300) {
      errors.push(`${at}.count 必须是 [2, 300] 的整数（渲染成本闸，对齐 dotWave 960 点口径）`)
    }
    if (track.distribution !== undefined && track.distribution !== 'scatter' && track.distribution !== 'cluster') {
      errors.push(`${at}.distribution 非法（${String(track.distribution)}）—— 白名单：scatter / cluster`)
    }
    if (track.motion !== undefined && track.motion !== 'jitter' && track.motion !== 'breath') {
      errors.push(`${at}.motion 非法（${String(track.motion)}）—— 白名单：jitter / breath`)
    }
    validateNumber(track.dotPx, at, 'dotPx', 2, 40, errors)
    if (track.color !== undefined && !isNonEmptyString(track.color)) {
      errors.push(`${at}.color 必须是非空字符串`)
    }
    validateNumber(track.periodSec, at, 'periodSec', 0.4, 4, errors)
    validateNumber(track.jitterAmp, at, 'jitterAmp', 0, 8, errors)
    validateNumber(track.breathAmp, at, 'breathAmp', 0, 0.6, errors)
    if (track.seed !== undefined && !isNonEmptyString(track.seed)) {
      errors.push(`${at}.seed 必须是非空字符串（相位表种子）`)
    }
    if (track.glow !== undefined && typeof track.glow !== 'boolean') {
      errors.push(`${at}.glow 必须是布尔值`)
    }
  } else if (type === 'figure') {
    if (track.pose !== undefined && track.pose !== 'walk' && track.pose !== 'stand') {
      errors.push(`${at}.pose 非法（${String(track.pose)}）—— 白名单：walk / stand`)
    }
    const swingAmp = track.swingAmp
    if (swingAmp !== undefined && (!isFiniteNumber(swingAmp) || swingAmp < 0 || swingAmp > 45)) {
      errors.push(`${at}.swingAmp 必须是 [0, 45] 的数值（度）`)
    }
    validateNumber(track.periodSec, at, 'periodSec', 0.4, 4, errors)
    validateNumber(track.phaseDelay, at, 'phaseDelay', 0, 4, errors)
    if (track.color !== undefined && !isNonEmptyString(track.color)) {
      errors.push(`${at}.color 必须是非空字符串`)
    }
    const haul = track.haul
    if (haul !== undefined) {
      if (!Array.isArray(haul) || haul.length < 2 || haul.length > 64) {
        errors.push(`${at}.haul 必须是 [帧比例, 位移%] 折线数组（2–64 个点）`)
      } else {
        haul.forEach((key, index) => {
          if (!Array.isArray(key) || key.length !== 2
            || !isFiniteNumber(key[0]) || key[0] < 0 || key[0] > 1
            || !isFiniteNumber(key[1]) || Math.abs(key[1]) > 30) {
            errors.push(`${at}.haul[${String(index)}] 必须是 [帧比例 0–1, 位移 ±30%] 两个数`)
          }
        })
      }
    }
  }
}
