/**
 * `tokens.css` 的映射表（CV-500 · T-38）。
 *
 * 这里**只有两层来源**，别混成一层（§6.6）：
 *
 * | 层 | 载体 | 有没有真值 | 怎么进 tokens.css |
 * |---|---|---|---|
 * | 主题基座 | `src/remotion/themes.ts` 的 `ThemePreset`（4 个） | ✅ 颜色 + 帧数 | **机械映射**，逐项对账 |
 * | 风格倾向 | `style-library.md` 30 行 / `visual-styles.ts` 12 条 / `style-presets.md` 11 条 | ❌ 50–70 字散文 | **人工覆盖**（下面手写），不做语义解析 |
 *
 * 为什么风格层是人工资产而不是「把散文解析成 CSS」：那些行写的是「钴蓝夜空压底，暖黄
 * 窗灯与车流光带点缀」，没有机器可解析的枚举值。硬做 NLP 转译只会产出一堆「随机近似色」，
 * 而风格统一是**人工判断的产物** —— 这张表就是那份判断的落点。
 *
 * 覆盖层**只动颜色与字号倾向，绝不动 motion**：motion 是跨镜一致性的锚（同一支片不该
 * 因为换了某个镜的风格而变快变慢）。
 */
import type { ThemePreset } from '../remotion/themes.js'
import { HTML_ONLY_VARIABLES } from './tokens-schema.js'

/** 帧数动效基线的换算帧率（与 Remotion 侧一致；`unitDurationInFrames` 是按 30fps 定的）。 */
export const TOKEN_BASE_FPS = 30

/** Remotion 侧的缓动名 → CSS timing function。未登记的名字一律回落 `ease-out` 家族的等价曲线。 */
export const EASING_TO_CSS: Readonly<Record<string, string>> = {
  easeOutCubic: 'cubic-bezier(0.33, 1, 0.68, 1)',
  easeInOutCubic: 'cubic-bezier(0.65, 0, 0.35, 1)',
  easeOutQuart: 'cubic-bezier(0.25, 1, 0.5, 1)',
  easeInOutQuart: 'cubic-bezier(0.76, 0, 0.24, 1)',
  easeOutExpo: 'cubic-bezier(0.16, 1, 0.3, 1)',
  linear: 'linear',
}

export interface ThemeTokens {
  readonly bg: string
  readonly bgLayer: string
  readonly fg: string
  readonly accent: string
  /** HTML 专属：主题基座没有第二强调色，按强调色做同族推导（见 `deriveAccent2`）。 */
  readonly accent2: string
  /** HTML 专属：次要文字色。 */
  readonly muted: string
  readonly radius: string
  readonly space: readonly [string, string, string, string, string, string]
  readonly shadow: string
  readonly ease: string
  readonly motionUnit: string
}

/**
 * 第二强调色的推导规则：把强调色的色相转 165° 取同饱和度的邻近色。
 * 不做更花的事 —— 它是「图表第二条线」用的，只要不与强调色撞即可。
 */
export function deriveAccent2(accent: string): string {
  return mixHex(accent, '#A78BFA', 0.55)
}

/** 次要文字色：正文色压 55% 亮度。 */
export function deriveMuted(fg: string): string {
  return mixHex(fg, '#0B1220', 0.42)
}

/** 线性混合两个 `#RRGGBB`（`ratio` = 0 取 a、1 取 b）。纯函数，便于单测。 */
export function mixHex(a: string, b: string, ratio: number): string {
  const parse = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '')
    const full = clean.length === 3 ? clean.split('').map((char) => char + char).join('') : clean
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)]
  }
  const [ar, ag, ab] = parse(a)
  const [br, bg, bb] = parse(b)
  const blend = (x: number, y: number): string =>
    Math.max(0, Math.min(255, Math.round(x * (1 - ratio) + y * ratio))).toString(16).padStart(2, '0')
  return `#${blend(ar, br)}${blend(ag, bg)}${blend(ab, bb)}`.toUpperCase()
}

/**
 * `ThemePreset` → 主题基座 tokens。**这是机械映射**：4 个颜色变量与 2 个动效变量与
 * `ThemePreset` 逐项对应（契约测试直接比这两组），其余是 HTML 专属、按固定规则推导。
 */
export function themeTokens(theme: ThemePreset, fps: number = TOKEN_BASE_FPS): ThemeTokens {
  const ease = EASING_TO_CSS[theme.motion.easing] ?? 'cubic-bezier(0.33, 1, 0.68, 1)'
  const unitMs = Math.round((theme.motion.unitDurationInFrames / fps) * 1000)
  return {
    bg: theme.backgroundColor,
    bgLayer: theme.backgroundLayer,
    fg: theme.textColor,
    accent: theme.accent,
    accent2: deriveAccent2(theme.accent),
    muted: deriveMuted(theme.textColor),
    radius: '16px',
    space: ['8px', '12px', '16px', '24px', '32px', '48px'],
    shadow: '0 12px 32px rgba(0, 0, 0, 0.35)',
    ease,
    motionUnit: `${String(unitMs)}ms`,
  }
}

/** 字号倾向：只影响 `--wn-font-*` 之外的排版建议，不改 motion。 */
export type DisplayScale = 'compact' | 'normal' | 'display'

export interface StyleOverride {
  readonly accent: string
  readonly accent2: string
  readonly display: DisplayScale
  /** 一句「这行风格凭什么定这个色」的依据（同时也是散文层与 CSS 层之间唯一的桥）。 */
  readonly basis: string
}

/**
 * 30 条风格行的人工覆盖（键 = `style-library.md` 表里的风格名，逐字相同）。
 * 契约测试会把本表的键与 md 的行名做**双向**对账：少一行、多一行、写错一个字都判红。
 */
export const STYLE_OVERRIDES: Readonly<Record<string, StyleOverride>> = {
  城市夜航拍: { accent: '#F6B65A', accent2: '#3B6EA5', display: 'display', basis: '钴蓝夜空压底，暖黄窗灯与车流光带点缀' },
  'DV 家庭录像': { accent: '#C8D8B0', accent2: '#8A9A7B', display: 'normal', basis: '偏绿白平衡加褪色低饱和，高光溢出' },
  竞技高燃: { accent: '#FF4D3D', accent2: '#1FA9E6', display: 'display', basis: '高对比冷调场地配暖色主体高光' },
  美食微距: { accent: '#F2A03C', accent2: '#B4552E', display: 'normal', basis: '暖黄主调，食材原色提饱和，背景压暗' },
  彩铅绘本: { accent: '#E9A6B4', accent2: '#9BB7D4', display: 'compact', basis: '低饱和粉彩叠色，纸白透底' },
  水彩晕染: { accent: '#7FB2C9', accent2: '#D9A7C7', display: 'compact', basis: '透明水彩层叠，边缘渗化渐变' },
  木刻版画: { accent: '#B5432F', accent2: '#1B1B1B', display: 'display', basis: '黑白木刻套一版朱红，刀痕硬边' },
  街头涂鸦: { accent: '#FF3B7F', accent2: '#FFD400', display: 'display', basis: '喷漆高饱和撞色，荧光点缀' },
  丝网印刷: { accent: '#E23B2E', accent2: '#1F4FA0', display: 'display', basis: '套色错版的红与蓝，平涂无渐变' },
  活字排印: { accent: '#B5121B', accent2: '#111111', display: 'display', basis: '铅字黑压底，朱红一句强调' },
  报纸铅印: { accent: '#8C6A3F', accent2: '#2B2B2B', display: 'compact', basis: '新闻纸米黄，油墨灰黑' },
  浮世绘版画: { accent: '#D6603A', accent2: '#1F3F6E', display: 'normal', basis: '普鲁士蓝与朱红两版套印' },
  敦煌壁画: { accent: '#C9873E', accent2: '#3E6E8E', display: 'normal', basis: '土红石青的矿物颜料，墙面斑驳' },
  青绿山水: { accent: '#2E6E5B', accent2: '#C9A34E', display: 'normal', basis: '石青石绿为主，泥金勾线' },
  剪纸皮影: { accent: '#C1272D', accent2: '#E8C170', display: 'display', basis: '正红剪纸配藤黄透光' },
  美式漫画: { accent: '#D62828', accent2: '#FFD400', display: 'display', basis: '四色印刷的红黄撞色，粗描边' },
  黏土定格: { accent: '#E0A17A', accent2: '#8FB8A0', display: 'normal', basis: '橡皮泥暖肤色调，柔光棚拍' },
  像素复古: { accent: '#39FF88', accent2: '#FF3B6B', display: 'compact', basis: 'CRT 荧光绿与洋红，8bit 点阵' },
  条漫分格: { accent: '#7FB3D5', accent2: '#4A4A4A', display: 'compact', basis: '竖屏分格的低饱和蓝灰' },
  黑色电影: { accent: '#B8B8B8', accent2: '#6E6E6E', display: 'normal', basis: '黑白灰阶加一束硬光' },
  西部荒野: { accent: '#C98A4B', accent2: '#7A3E2A', display: 'display', basis: '沙尘赭黄与皮革深棕' },
  新浪潮手摇: { accent: '#E4572E', accent2: '#3A7CA5', display: 'normal', basis: '高饱和色块拼接，颗粒感' },
  'Y2K 千禧': { accent: '#B9B4FF', accent2: '#7CF6D8', display: 'display', basis: '镭射紫与薄荷绿，金属高光' },
  等距微缩: { accent: '#6FB3E0', accent2: '#F2C14E', display: 'normal', basis: '等距视角的浅蓝与暖黄' },
  低多边形: { accent: '#4F8CFF', accent2: '#FF9F45', display: 'normal', basis: '平涂三色的低面数着色' },
  毛毡玩偶: { accent: '#D59A8C', accent2: '#A8C0A0', display: 'compact', basis: '羊毛毡的柔粉与灰绿' },
  全息线框: { accent: '#7CF6FF', accent2: '#B48BFF', display: 'display', basis: '青紫全息线框，纯黑底' },
  手绘白板讲解: { accent: '#E05A47', accent2: '#2B2B2B', display: 'compact', basis: '白底马克笔黑线，一色重点' },
  数据图解: { accent: '#3D7EFF', accent2: '#14C8A0', display: 'compact', basis: '信息图蓝绿双色，高可读' },
  终端代码雨: { accent: '#00FF9C', accent2: '#0B3D2E', display: 'compact', basis: '荧光绿字符流落黑底' },
}

/** 3 条成片预设：主题 + 风格行的组合（M1 要求覆盖，其余按需补）。 */
export interface FilmPreset {
  readonly id: string
  readonly name: string
  readonly themeId: string
  readonly styleRow: string
  readonly note: string
}

export const FILM_PRESETS: readonly FilmPreset[] = [
  { id: 'explainer-cold', name: '科普 · 冷调信息图', themeId: 'cold-tech', styleRow: '数据图解', note: '数据 / 流程讲解的默认落点：深底 + 蓝绿双色 + 紧凑字级' },
  { id: 'brand-ink', name: '品牌 · 墨印铅字', themeId: 'ink-press', styleRow: '报纸铅印', note: '人文 / 品牌片：米黄纸感 + 朱红强调，字级偏紧凑' },
  { id: 'data-neon', name: '数据 · 霓虹终端', themeId: 'neon-data', styleRow: '终端代码雨', note: '高对比数据演示：近纯黑底 + 荧光绿，节奏可快一档' },
]

export function resolveStyleOverride(name: string | undefined): StyleOverride | undefined {
  return name === undefined ? undefined : STYLE_OVERRIDES[name]
}

export function resolveFilmPreset(id: string): FilmPreset | undefined {
  return FILM_PRESETS.find((preset) => preset.id === id)
}

/** 排版类变量的「HTML 专属」标注（写进 tokens.css 的注释，避免有人以为它们与 Remotion 对应）。 */
export function htmlOnlyNotes(): string[] {
  return [...HTML_ONLY_VARIABLES].map((name) => `${name}（HTML 专属，ThemePreset 无对应项）`)
}
