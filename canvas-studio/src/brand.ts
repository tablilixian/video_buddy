/**
 * Canvas Studio 品牌令牌（可切换配色预设）。
 *
 * 纯数据 + 纯函数，无 DOM 依赖：Host/Client 双半均可编译，`node --test` 可直连
 * （tests/brand.test.mjs 直连 lib/brand.js）。DOM 注入逻辑在
 * `src/client/brand-inject.ts`，UI 组件在 `src/client/brand/`。
 *
 * 设计约束（brand-identity-proposal.md §3）：
 * - 令牌命名空间 `--cs-*`，叠加在 dsh `--dsw-alias-*` 语义令牌之上，不推翻宿主；
 * - 配色做成多预设可切换（Q3 拍板 2026-08-31）：切换只动 accent 族，gold/teal
 *   固定功能色与宿主语义色不变；
 * - 明暗双轨：浅色默认取 accentDeep，深色经 `body[data-ds-dark-theme]` 覆盖取 accent。
 */
export const BRAND_PRESET_IDS = ['cinema-violet', 'ocean-blue', 'ember-violet', 'amber-creative'] as const
export type BrandPresetId = (typeof BRAND_PRESET_IDS)[number]

/** 一套品牌配色的 accent 族 + 画布底色。 */
export interface BrandPreset {
  readonly id: BrandPresetId
  /** 设置页展示名（中文真值供测试）。 */
  readonly label: string
  /** 展示名的 studio.ui 字典 key。 */
  readonly labelKey: 'brandCinemaVioletLabel' | 'brandOceanBlueLabel' | 'brandEmberVioletLabel' | 'brandAmberCreativeLabel'
  /** 一句话方向说明（中文真值供测试）。 */
  readonly description: string
  /** 说明的 studio.ui 字典 key。 */
  readonly descriptionKey:
    | 'brandCinemaVioletDescription'
    | 'brandOceanBlueDescription'
    | 'brandEmberVioletDescription'
    | 'brandAmberCreativeDescription'
  /** 主品牌色（暗色）。 */
  readonly accent: string
  /** hover / 高亮。 */
  readonly accentStrong: string
  /** pressed / 明色主色。 */
  readonly accentDeep: string
  /** 选中背景（暗色 alpha）。 */
  readonly accentSoft: string
  /** 选中背景（明色 alpha）。 */
  readonly accentSoftLight: string
  /**
   * REQ-028：压在 accent 实底上的文字色（「开始创作」药丸按钮的固有色）。
   *
   * 深色 accent（紫 / 蓝）上白字对比够；浅色 accent（琥珀金）上必须换墨色，
   * 白字会糊（F0A94B 上白字对比不足 2:1）。明暗两轨共用一个值：暗轨 accent
   * 取主色、明轨取 deep，深浅两端与该值都保持可读（选值时按较浅的一端验过）。
   */
  readonly accentContrast: string
  /** 画布区底色（比宿主深一档）。 */
  readonly canvasBg: string
  /** 画布区一级底色。 */
  readonly canvasBgL1: string
  /** 画布网格线。 */
  readonly canvasGrid: string
  /** 画布主网格线。 */
  readonly canvasGridMajor: string
}

export const DEFAULT_BRAND_PRESET: BrandPresetId = 'cinema-violet'

/** 四套品牌配色预设（默认 + 3 备选，用户可在设置页「外观」区切换）。 */
export const BRAND_PRESETS: Record<BrandPresetId, BrandPreset> = {
  'cinema-violet': {
    id: 'cinema-violet',
    label: '电影紫',
    labelKey: 'brandCinemaVioletLabel',
    description: 'AI 创作行业色 · 默认',
    descriptionKey: 'brandCinemaVioletDescription',
    accent: '#7C6CFF',
    accentStrong: '#9D8DFF',
    accentDeep: '#5B4BD6',
    accentSoft: 'rgba(124, 108, 255, 0.14)',
    accentSoftLight: 'rgba(91, 75, 214, 0.12)',
    accentContrast: '#FFFFFF',
    canvasBg: '#0F1117',
    canvasBgL1: '#1A1D29',
    canvasGrid: 'rgba(255, 255, 255, 0.06)',
    canvasGridMajor: 'rgba(255, 255, 255, 0.11)',
  },
  'ocean-blue': {
    id: 'ocean-blue',
    label: '海洋蓝',
    labelKey: 'brandOceanBlueLabel',
    description: '偏蓝 · 贴近宿主',
    descriptionKey: 'brandOceanBlueDescription',
    accent: '#5B7CFF',
    accentStrong: '#7E9BFF',
    accentDeep: '#3E5CD6',
    accentSoft: 'rgba(91, 124, 255, 0.14)',
    accentSoftLight: 'rgba(62, 92, 214, 0.12)',
    accentContrast: '#FFFFFF',
    canvasBg: '#0E1118',
    canvasBgL1: '#182031',
    canvasGrid: 'rgba(255, 255, 255, 0.06)',
    canvasGridMajor: 'rgba(255, 255, 255, 0.11)',
  },
  'ember-violet': {
    id: 'ember-violet',
    label: '炽焰紫',
    labelKey: 'brandEmberVioletLabel',
    description: '更紫 · 高饱和戏剧感',
    descriptionKey: 'brandEmberVioletDescription',
    accent: '#8B5CF6',
    accentStrong: '#A78BFA',
    accentDeep: '#6D28D9',
    accentSoft: 'rgba(139, 92, 246, 0.14)',
    accentSoftLight: 'rgba(109, 40, 217, 0.12)',
    accentContrast: '#FFFFFF',
    canvasBg: '#120F18',
    canvasBgL1: '#1F1930',
    canvasGrid: 'rgba(255, 255, 255, 0.06)',
    canvasGridMajor: 'rgba(255, 255, 255, 0.11)',
  },
  'amber-creative': {
    id: 'amber-creative',
    label: '琥珀金',
    labelKey: 'brandAmberCreativeLabel',
    description: '暖金 · 创作激情 / 胶片方向',
    descriptionKey: 'brandAmberCreativeDescription',
    accent: '#F0A94B',
    accentStrong: '#F5C273',
    accentDeep: '#C97F2E',
    accentSoft: 'rgba(240, 169, 75, 0.16)',
    accentSoftLight: 'rgba(201, 127, 46, 0.14)',
    accentContrast: '#2A1704',
    canvasBg: '#14110E',
    canvasBgL1: '#241E15',
    canvasGrid: 'rgba(255, 255, 255, 0.06)',
    canvasGridMajor: 'rgba(255, 255, 255, 0.11)',
  },
}

/**
 * 固定功能色（不随预设切换）：gold = HITL 审批，teal = 播放 / 预览。
 * REQ-028 增：ok / warn = 首页执行模式的绿点 / 琥珀点（演示口径）——
 * 「色点读模式」是状态语义而不是品牌装饰，与 gold/teal 同族固定。
 */
export const BRAND_FIXED = {
  gold: '#E8B45A',
  teal: '#35C2A6',
  ok: '#4ADE80',
  warn: '#FBBF24',
} as const

/** 未知 / 空 id 一律回退默认预设（设置文档损坏或旧版本无该字段时兜底）。 */
export function resolveBrandPreset(id: string | null | undefined): BrandPreset {
  if (id !== null && id !== undefined && id in BRAND_PRESETS) return BRAND_PRESETS[id as BrandPresetId]
  return BRAND_PRESETS[DEFAULT_BRAND_PRESET]
}

/** 非配色令牌（间距 / 圆角 / 阴影 / 动效 / 景深 / 字阶），不随预设切换。 */
const NON_COLOR_TOKENS: readonly (readonly [string, string])[] = [
  // 间距（4px 基数）
  ['--cs-space-1', '4px'],
  ['--cs-space-2', '8px'],
  ['--cs-space-3', '12px'],
  ['--cs-space-4', '16px'],
  ['--cs-space-5', '24px'],
  ['--cs-space-6', '32px'],
  ['--cs-space-7', '48px'],
  // 圆角
  ['--cs-radius-sm', '6px'],
  ['--cs-radius-md', '8px'],
  ['--cs-radius-lg', '12px'],
  ['--cs-radius-pill', '999px'],
  // 阴影（暗色多层）
  ['--cs-shadow-1', '0 1px 2px rgba(0, 0, 0, 0.4)'],
  ['--cs-shadow-2', '0 4px 12px rgba(0, 0, 0, 0.45)'],
  ['--cs-shadow-3', '0 12px 32px rgba(0, 0, 0, 0.55)'],
  // 动效
  ['--cs-duration-fast', '120ms'],
  ['--cs-duration-base', '200ms'],
  ['--cs-duration-slow', '320ms'],
  ['--cs-ease', 'cubic-bezier(0.2, 0, 0, 1)'],
  // 景深（DD-02：拖动时按血缘距离分档，远亲与无关节点降到该不透明度）
  ['--cs-dim', '0.42'],
  // CV-186：中间档 —— 隔着**一层**血缘的节点（血缘距离 2）。DD-03 原版只有
  // 「亮 / 压暗」两档，实测在真画布上会把 68% 的卡片一次压到 0.42，读起来是
 // 整屏变灰；给 2 跳单独一档之后平均压暗降到 28%，且没有一个拖动目标超过 70%。
  ['--cs-dim-near', '0.75'],
  // 节点不透明度乘法链（DD-03）：三层各写**一个乘数**，由 `.csNode` 的
  // calc(var(--cs-node-opacity) * var(--cs-node-state) * var(--cs-node-dim))
  // 统一算。放在这里而不是散在组件里，理由有二：
  // (a) 三者与 --cs-dim 同属「节点视觉契约」的旋钮，该有名字有默认值；
  // (b) tests/visual-tokens.test.mjs 的幽灵令牌守卫要求：styles.ts 引用到的
  //     每个 --cs-* 都必须在本文件有定义 —— 内部变量不能借 --cs- 命名空间蒙混。
  ['--cs-node-opacity', '1'],
  ['--cs-node-state', '1'],
  ['--cs-node-dim', '1'],
  // CV-445 补登（CV-444 UI-06 遗留）：toast 层叠档。styles.ts :root 六档 z-index
  // 中被 var() 引用的三档都必须在本文件有定义（幽灵令牌守卫）——
  // --cs-z-toast（styles.ts toast 规则体）、--cs-z-canvas-float（REQ-040 A：
  // 历程状态条 / 画布浮层档）与 --cs-z-modal（REQ-040 B：版本堆栈浮层档）；
  // 其余三档无 var() 引用，不触发守卫。
  ['--cs-z-toast', '210'],
  ['--cs-z-canvas-float', '50'],
  ['--cs-z-modal', '70'],
  // C10：--cs-chip-bg / --cs-chip-line / --cs-chip-fg 已删除。
  // C2 造这三个是**被迫**的：角标压在画面上，底和字必须自带，否则亮画面上的
  // 深字会消失。C10 把角标收进卡片的头/脚两行之后，底下就是节点面 ——
  // 材料交回宿主的交互面令牌（--dsw-alias-interactive-bg-hover / accent-soft），
  // 明暗两轨的对比度由宿主保证，插件不必再自造一层墨底。
  // 按棘轮纪律：空转的令牌**删掉**，不是把基线重新冻结一遍。
  // 字阶六级（DD-01：收口 styles.ts 原有 11 种离散 font-size）
  ['--cs-fs-xs', '11px'],
  ['--cs-fs-sm', '12px'],
  ['--cs-fs-md', '13px'],
  ['--cs-fs-lg', '14px'],
  ['--cs-fs-xl', '18px'],
  ['--cs-fs-2xl', '24px'],
]

/**
 * 界面骨架表面令牌（DD-02 空间三档）：壳 → 画布 → 节点 → 浮层。
 *
 * 不随预设切换（预设只动 accent 族，见 §3 设计约束），但**分明明暗两轨** ——
 * 深色下画布最暗、壳居中、节点最亮；浅色下反向压出对比。宿主已有的
 * `--dsw-alias-bg-layer-*` 表达的是宿主意图（弹层 / 卡片），与「制作现场」
 * 的空间语义不同名，故单列一族，不抢宿主令牌。
 */
/**
 * DD-08 / R3：项目封面底色的六个色档（首字色块用）。
 *
 * 为什么是「从品牌色现场混出」而不是六个十六进制字面量：
 * - 明暗双轨自动成立 —— 值里引用 `--cs-shell-2` / `--cs-accent` / `--cs-gold` /
 *   `--cs-teal`，四个令牌都是分轨的，于是色块跟着主题自己变，不必再写第二套；
 * - 预设切换自动成立 —— 换 accent 族时六档一起换，不破坏「预设只动 accent」的约定；
 * - 与 `.csCanvasSurface` 的网格线同手法（styles.ts 里用 color-mix 表达相对宿主底色），
 *   不是新发明的写法。
 *
 * 放在基块（`NON_COLOR_TOKENS` 同级）而不是分轨块：自定义属性是**惰性**的，
 * 真实色值在使用它的元素上才解析，因此暗色下引用到的就是暗色那套底色。
 * 消费点：styles.ts 的 `.csCoverTone1..6`（棘轮守卫要求每个令牌都有引用）。
 */
const COVER_TOKENS: readonly (readonly [string, string])[] = [
  ['--cs-cover-1', 'color-mix(in srgb, var(--cs-accent) 18%, var(--cs-shell-2))'],
  ['--cs-cover-2', 'color-mix(in srgb, var(--cs-accent) 34%, var(--cs-shell-2))'],
  ['--cs-cover-3', 'color-mix(in srgb, var(--cs-gold) 24%, var(--cs-shell-2))'],
  ['--cs-cover-4', 'color-mix(in srgb, var(--cs-teal) 24%, var(--cs-shell-2))'],
  ['--cs-cover-5', 'color-mix(in srgb, var(--cs-accent) 22%, color-mix(in srgb, var(--cs-gold) 26%, var(--cs-shell-2)))'],
  ['--cs-cover-6', 'color-mix(in srgb, var(--cs-accent) 22%, color-mix(in srgb, var(--cs-teal) 26%, var(--cs-shell-2)))'],
]

const SURFACE_LIGHT: readonly (readonly [string, string])[] = [
  ['--cs-shell', '#FFFFFF'],
  ['--cs-shell-2', '#FAFAFC'],
  ['--cs-node', '#FFFFFF'],
  ['--cs-node-hi', '#F4F5FA'],
  ['--cs-float', '#FFFFFF'],
  ['--cs-line', 'rgba(15, 17, 23, 0.08)'],
  ['--cs-line-hi', 'rgba(15, 17, 23, 0.16)'],
  // DD-03：片门暗带 —— 媒体窗口上下那两道极窄的「胶片闸门」。浅色下用
  // 高不透明度的墨色（读成 #3A3C44 附近），而不是纯黑：纯黑在满屏白卡里
  // 读成「描边」而不是「闸门」，且与 #000 的角标底撞色。
  ['--cs-gate', 'rgba(15, 17, 23, 0.82)'],
  // DD-03：生成中遮罩。浅色下必须是**亮**遮罩 —— 沿用暗色那层墨底会让
  // 正在生成的卡片变成一块黑板，与整屏浅色直接打架。
  ['--cs-scrim', 'rgba(252, 252, 254, 0.9)'],
]

const SURFACE_DARK: readonly (readonly [string, string])[] = [
  ['--cs-shell', '#15171E'],
  ['--cs-shell-2', '#1A1D26'],
  ['--cs-node', '#1E2230'],
  ['--cs-node-hi', '#252A3B'],
  ['--cs-float', '#22273A'],
  ['--cs-line', 'rgba(255, 255, 255, 0.075)'],
  ['--cs-line-hi', 'rgba(255, 255, 255, 0.14)'],
  // 暗色片门比画布（#0F1117 / 预设 canvasBg）再深一档 —— 「闸门」的语义就是
  // 比工作台更暗的那道缝。
  ['--cs-gate', '#0B0D12'],
  ['--cs-scrim', 'rgba(11, 13, 18, 0.86)'],
]

/**
 * 2026-12-21 首页改版语义令牌（亮 / 暗两轨）。
 *
 * 对应设计稿 `docs/ui-lobby-redesign-2026-12-21.html` 的 `--bg / --surface / --text`
 * 一族，全部落进 `--cs-*` 命名空间（组件不硬编码十六进制，亮暗同构）。
 * 只承载页面骨架与首页专属材料的语义色；强调色仍走预设驱动的 `--cs-accent`
 * （四套预设自动生效），状态色走 `--cs-gold / --cs-ok / --cs-warn / --cs-teal`。
 * 每个令牌都有 styles.ts 消费点（DD-01 棘轮：新增令牌不得空转）。
 */
const LOBBY_LIGHT: readonly (readonly [string, string])[] = [
  ['--cs-bg', '#f5f4fb'],
  ['--cs-bg-2', '#fbfaff'],
  ['--cs-sidebar', '#ffffff'],
  ['--cs-surface', 'rgba(255, 255, 255, 0.86)'],
  ['--cs-surface-solid', '#ffffff'],
  ['--cs-surface-2', '#ffffff'],
  ['--cs-surface-3', '#f1f0fa'],
  ['--cs-border', 'rgba(22, 22, 40, 0.08)'],
  ['--cs-border-strong', 'rgba(22, 22, 40, 0.15)'],
  ['--cs-text', '#14141f'],
  ['--cs-text-2', '#45475c'],
  ['--cs-muted', '#7d8098'],
  ['--cs-cyan', '#0ea5c9'],
  ['--cs-pink', '#e94b93'],
  ['--cs-amber', '#d98a1f'],
  ['--cs-accent-border', 'color-mix(in srgb, var(--cs-accent) 28%, transparent)'],
  ['--cs-glow', 'rgba(108, 92, 231, 0.22)'],
  ['--cs-shadow-strong', '0 24px 60px rgba(60, 45, 140, 0.14)'],
  ['--cs-card-shadow', '0 10px 28px rgba(60, 45, 140, 0.10)'],
  ['--cs-grid-line', 'rgba(40, 35, 90, 0.06)'],
  ['--cs-titlebar', 'rgba(255, 255, 255, 0.88)'],
  ['--cs-composer-bg', 'rgba(255, 255, 255, 0.88)'],
  ['--cs-pill-bg', 'rgba(20, 20, 40, 0.04)'],
  ['--cs-pill-bg-hover', 'rgba(20, 20, 40, 0.075)'],
  ['--cs-overlay', 'rgba(20, 18, 40, 0.42)'],
  ['--cs-grad-text', 'linear-gradient(100deg, #5b4bd6 0%, #8b5cf6 45%, #0891b2 100%)'],
  ['--cs-hero-glow-1', 'rgba(124, 92, 255, 0.18)'],
  ['--cs-hero-glow-2', 'rgba(34, 211, 238, 0.13)'],
  ['--cs-hero-glow-3', 'rgba(255, 150, 190, 0.17)'],
  ['--cs-case-thumb-bg', '#e9e7f5'],
  ['--cs-toast-shadow', '0 16px 42px rgba(60, 45, 140, 0.18)'],
]

const LOBBY_DARK: readonly (readonly [string, string])[] = [
  ['--cs-bg', '#08080f'],
  ['--cs-bg-2', '#0c0c16'],
  ['--cs-sidebar', '#0a0a13'],
  ['--cs-surface', 'rgba(18, 18, 29, 0.82)'],
  ['--cs-surface-solid', '#12121d'],
  ['--cs-surface-2', '#141420'],
  ['--cs-surface-3', '#1c1c2c'],
  ['--cs-border', 'rgba(255, 255, 255, 0.08)'],
  ['--cs-border-strong', 'rgba(255, 255, 255, 0.16)'],
  ['--cs-text', '#f5f6fc'],
  ['--cs-text-2', '#c4c6d8'],
  ['--cs-muted', '#7f839c'],
  ['--cs-cyan', '#22d3ee'],
  ['--cs-pink', '#ff5fa2'],
  ['--cs-amber', '#ffbe6b'],
  ['--cs-accent-border', 'color-mix(in srgb, var(--cs-accent) 35%, transparent)'],
  ['--cs-glow', 'rgba(124, 92, 255, 0.36)'],
  ['--cs-shadow-strong', '0 24px 60px rgba(0, 0, 0, 0.5)'],
  ['--cs-card-shadow', '0 12px 32px rgba(0, 0, 0, 0.32)'],
  ['--cs-grid-line', 'rgba(255, 255, 255, 0.045)'],
  ['--cs-titlebar', 'rgba(9, 9, 16, 0.92)'],
  ['--cs-composer-bg', 'rgba(15, 15, 26, 0.84)'],
  ['--cs-pill-bg', 'rgba(255, 255, 255, 0.045)'],
  ['--cs-pill-bg-hover', 'rgba(255, 255, 255, 0.085)'],
  ['--cs-overlay', 'rgba(3, 3, 8, 0.74)'],
  ['--cs-grad-text', 'linear-gradient(100deg, #a78bfa 0%, #8b6cff 42%, #22d3ee 100%)'],
  ['--cs-hero-glow-1', 'rgba(124, 92, 255, 0.30)'],
  ['--cs-hero-glow-2', 'rgba(34, 211, 238, 0.13)'],
  ['--cs-hero-glow-3', 'rgba(255, 95, 162, 0.10)'],
  ['--cs-case-thumb-bg', '#15151f'],
  ['--cs-toast-shadow', '0 16px 42px rgba(0, 0, 0, 0.45)'],
]

const renderPairs = (pairs: readonly (readonly [string, string])[]): string =>
  pairs.map(([name, value]) => `  ${name}: ${value};`).join('\n')

/**
 * 生成某预设的完整 `--cs-*` 令牌 CSS 文本。
 *
 * 结构：`body[data-cs-brand="<id>"]`（浅色默认：accent 取 deep、画布底浅色）
 * + `body[data-ds-dark-theme][data-cs-brand="<id>"]`（深色：accent 取主色）。
 * 属性锚在 `document.body` 上（CSS 自定义属性沿 DOM 树向下继承，body 下的
 * 全部 UI 才能拿到令牌；此前锚在 <style> 元素自身导致令牌永不生效）。
 * 固定功能色与非配色令牌在两块都注入。切换 = 更新元素 textContent 与
 * body 上的 `data-cs-brand` 属性（见 src/client/brand-inject.ts）。
 */
export function brandCssText(presetId: string | null | undefined): string {
  const preset = resolveBrandPreset(presetId)
  const light: readonly (readonly [string, string])[] = [
    ['--cs-accent', preset.accentDeep],
    ['--cs-accent-strong', preset.accentDeep],
    ['--cs-accent-deep', preset.accentDeep],
    ['--cs-accent-soft', preset.accentSoftLight],
    ['--cs-canvas-bg', '#EFEFF4'],
    ['--cs-canvas-bg-l1', '#F7F7FA'],
    ['--cs-canvas-grid', 'rgba(15, 17, 23, 0.06)'],
    ['--cs-canvas-grid-major', 'rgba(15, 17, 23, 0.11)'],
    // DD-03：选中光晕。**浅色轨此前完全没有这个令牌** —— 它只在暗色块里定义，
    // 于是浅色主题下 var(--cs-glow-accent) 一路退回空值，选中态只剩 border-color
    // 一根 1px 线（DD-02 把同色描边拆掉后，选中几乎看不出来）。浅色的光晕要
    // 更收敛、更贴地（2px 偏移 / 14px 扩散），暗色可以更亮更散。
    ['--cs-glow-accent', '0 0 0 1px var(--cs-accent-soft), 0 2px 14px color-mix(in srgb, var(--cs-accent) 26%, transparent)'],
  ]
  const dark: readonly (readonly [string, string])[] = [
    ['--cs-accent', preset.accent],
    ['--cs-accent-strong', preset.accentStrong],
    ['--cs-accent-deep', preset.accentDeep],
    ['--cs-accent-soft', preset.accentSoft],
    ['--cs-canvas-bg', preset.canvasBg],
    ['--cs-canvas-bg-l1', preset.canvasBgL1],
    ['--cs-canvas-grid', preset.canvasGrid],
    ['--cs-canvas-grid-major', preset.canvasGridMajor],
    // 光晕色由 `--cs-accent` 现场混出（不再把 preset.accent 直接拼进字符串）：
    // 一条公式同吃四个预设、两条明暗轨，改预设时不必再动这里。
    ['--cs-glow-accent', '0 0 0 1px var(--cs-accent-soft), 0 0 18px color-mix(in srgb, var(--cs-accent) 32%, transparent)'],
  ]
  const fixed: readonly (readonly [string, string])[] = [
    ['--cs-gold', BRAND_FIXED.gold],
    ['--cs-teal', BRAND_FIXED.teal],
    // REQ-028：执行模式的绿点 / 琥珀点（状态语义，固定不随预设）。
    ['--cs-ok', BRAND_FIXED.ok],
    ['--cs-warn', BRAND_FIXED.warn],
    // REQ-028：accent 实底上的文字色（开始创作药丸；随预设走，见 BrandPreset 注）。
    ['--cs-accent-contrast', preset.accentContrast],
    // CV-197：节点类型色彩身份的**默认值**（不带 .csKind* 类时生效）。
    // 值写成 var() 引用而不是抄一遍色值：自定义属性是**惰性替换**的，这里引用
    // --cs-accent 之后，明暗两轨与四个预设各自换色时它自动跟着走 —— 抄一遍就成了
    // 「改预设忘了改这里」的第五处。放在 fixed（而非 light / dark 两份）也是这个
    // 理由：它是引用，不是色值，没有明暗之分。
    ['--cs-kind', 'var(--cs-accent)'],
    ['--cs-kind-soft', 'var(--cs-accent-soft)'],
  ]
  const fixedText = renderPairs(fixed)
  const nonColorText = renderPairs(NON_COLOR_TOKENS)
  const coverText = renderPairs(COVER_TOKENS)
  return [
    `body[data-cs-brand="${preset.id}"] {`,
    fixedText,
    nonColorText,
    coverText,
    renderPairs(SURFACE_LIGHT),
    renderPairs(LOBBY_LIGHT),
    renderPairs(light),
    '}',
    `body[data-ds-dark-theme][data-cs-brand="${preset.id}"] {`,
    renderPairs(SURFACE_DARK),
    renderPairs(LOBBY_DARK),
    renderPairs(dark),
    '}',
  ].join('\n')
}

/**
 * 品牌 favicon（V2 Aperture Squircle 简化形，data: URL，零外部请求）。
 * 几何与 scripts/build-brand-assets.mjs 的 favicon.svg 同源（32 网格）：方形
 * squircle + 左侧铰链缝（负空间）+ 两道正片 deep 斜条纹。favicon 无法吃主题令牌，
 * 故硬编码默认预设 cinema-violet 的两色（#7C6CFF 主体 / #5B4BD6 条纹）。
 */
export const FAVICON_DATA_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none">'
  + '<path fill-rule="evenodd" d="M10 2 H22 A8 8 0 0 1 30 10 V22 A8 8 0 0 1 22 30 H10 A8 8 0 0 1 2 22 V10 A8 8 0 0 1 10 2 Z M8 13 H30 V17 H8 Z" fill="#7C6CFF"/>'
  + '<g fill="#5B4BD6"><path d="M9 11 L13 11 L16 4 L12 4 Z"/><path d="M18 11 L22 11 L25 4 L21 4 Z"/></g>'
  + '</svg>',
)}`
