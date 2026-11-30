/**
 * ANA 类目 · **ANA1 类比分屏卡**（CV-498）。
 *
 * ## 它是什么
 *
 * 一屏两面板：左右各是**同一场景原语组的两个参数化实例**（同一份 generate 跑两遍，
 * 只是 `data` 不同），中央竖轴写关系式（`ratioText`），两侧各一个强调色
 *（`accentA` / `accentB`）。它是「A 与 B 差在哪」这一拍的标准版式 —— 雪橇阻力
 * 实验（干沙 vs 湿沙）、月球 vs 地球、有/无缓存，都是这个结构。
 *
 * ## 三处已拍板设计（交接 `2026-11-30` §2 任务 1）
 *
 * 1. **`ctx.data` 支持嵌套**：双面板参数集（`left` / `right` + `keys:[[比例,位移]]`
 *    折线）扁平标量表达不了 ⇒ 数据通道放宽到嵌套（`recipe-data.ts`）。
 * 2. **`accentA` / `accentB` 卡内私有**：从 `ctx.data` 读双色值，**不扩全局 ctx**
 *    —— 全局只有单值 `accentColor`，为了一个版式给所有卡加两个字段是全局污染；
 *    双色只在需要对比的卡里存在。
 * 3. **面板复用 DEM 三卡的 generate 逻辑（组合不复制）**：`panel` 选原语，
 *    面板几何由 `DemoLayout` 参数化 ⇒ 改一处原语，两个面板同时生效。
 *
 * ## 降级 vs 自检（两件事分开）
 *
 * - **内容缺省走降级**：`ratioText` 空 ⇒ 只出双面板 + 竖轴，不出药丸与文字（配方
 *   骨架先能渲染，用户补内容）；`accentA === accentB` ⇒ 备用色顶上（同色等于没有对比，
 *   但那是输入问题，不该把整卡打成产品缺陷）。
 * - **代码不变量走自检**：两侧面板都必须出 ≥3 轨（主体 / 地面 / 标注）—— 少一侧就是
 *   生成器坏了，`CS-DEV-ERR` 当场抛，不留到渲染。这条也是卡级反向变异的红源。
 */
import { throwError } from '../error-system.js'
import { readDataNum, registerCard, type CardRenderContext, type RecipeData } from './recipe-cards.js'
import { readDataRecord, readDataStr } from './recipe-data.js'
import {
  DEFAULT_DEMO_SOFT,
  demoLoopTracks,
  demoPulseTracks,
  demoWaveTracks,
  type DemoLayout,
  type DemoPanelOptions,
} from './recipe-cards-demo.js'

/** 面板原语（DEM 三卡之一）。 */
export type AnalogyPanelKind = 'orbit' | 'wave' | 'pulse'

/** ANA1 参数缺省（与 card-param-docs 参数表同源）。 */
export const ANA1_DEFAULTS = {
  axisFlow: 0.5,
  panelWidth: 44,
  panelTop: 26,
  panelHeight: 64,
} as const

const PANEL_KINDS: ReadonlySet<string> = new Set(['orbit', 'wave', 'pulse'])

/** 面板几何：左右各半幅，中间留出关系式竖轴（12% 空档）。 */
function panelLayout(side: 'left' | 'right'): DemoLayout {
  const w = ANA1_DEFAULTS.panelWidth
  const gap = 100 - 2 * (2 + w) // 两侧各 2% 外沿，余下全给中轴
  return {
    x: side === 'left' ? 2 : 2 + w + gap,
    y: ANA1_DEFAULTS.panelTop,
    w,
    h: ANA1_DEFAULTS.panelHeight,
  }
}

/** 一侧面板的选项：`data` 只取该侧子对象（嵌套通道的直接用法）。 */
function sideOptions(
  ctx: CardRenderContext,
  side: 'left' | 'right',
  accent: string,
  fallbackSoft: string,
): DemoPanelOptions {
  const raw = readDataRecord(ctx.data, side)
  const data: RecipeData | undefined = raw
  return {
    idPrefix: `${ctx.segmentId}-${side === 'left' ? 'L' : 'R'}`,
    startFrame: ctx.startFrame,
    durationInFrames: ctx.durationInFrames,
    fps: ctx.fps ?? 30,
    layout: panelLayout(side),
    data,
    color: readDataStr(data, 'color', accent, 32),
    softColor: readDataStr(data, 'softColor', fallbackSoft, 40),
    title: readDataStr(data, 'title', side === 'left' ? 'A' : 'B', 16),
    caption: readDataStr(data, 'caption', '', 40),
  }
}

/** 按 `panel` 选面板原语（组合不复制：三张 DEM 卡各自导出的 generate 纯函数）。 */
function panelTracks(kind: AnalogyPanelKind, opts: DemoPanelOptions): Record<string, unknown>[] {
  if (kind === 'wave') return demoWaveTracks(opts)
  if (kind === 'pulse') return demoPulseTracks(opts)
  return demoLoopTracks(opts)
}

registerCard({
  id: 'ANA1',
  title: '类比分屏（双面板 + 中轴关系式）',
  dataKeys: ['panel', 'ratioText', 'accentA', 'accentB', 'axisFlow', 'left', 'right'],
  intent: {
    use: '把两个参数实例并排放一屏（左右各一套），中央竖轴写关系式 —— 讲「A 与 B 到底差在哪」。',
    notUse: '只有一侧要讲的段（单面板用 DEM1 / DEM2 / DEM3）；要 3 组以上横比的段（两面板是硬上限，多了拆屏或换 DAT 类图表）；面板必须铺真实素材图的段（面板是代码绘制原语，素材走 C2 / E1）；关系式超过 24 字的段（中轴只放一行式子，长解释进 caption）。',
    needs: '零素材；data 走嵌套通道：panel（orbit/wave/pulse）+ ratioText + accentA/accentB + left/right 两套面板参数（title/color/softColor/caption + 该原语的参数键）；copy 作屏标题、label 作眉标。',
    tags: ['对比', '图形', '流程'],
  },
  energy: '中高',
  duration: { min: 6, max: 20 },
  assets: [],
  generate: (ctx: CardRenderContext) => {
    const data = ctx.data
    const kindRaw = readDataStr(data, 'panel', 'orbit', 8)
    if (!PANEL_KINDS.has(kindRaw)) {
      throwError('CS-USER-ERR', {
        message: `ANA1 的 data.panel 只能是 orbit / wave / pulse（收到「${kindRaw}」）—— 它决定两个面板用哪张演示原语。`,
      })
    }
    const kind = kindRaw as AnalogyPanelKind
    const accentA = readDataStr(data, 'accentA', ctx.accentColor, 32)
    // 两色相同 ⇒ 备用色顶上（B 位置固定走 #e8b04b，撞色再退 #5fb6dc）—— 降级不抛。
    const accentBRaw = readDataStr(data, 'accentB', '#e8b04b', 32)
    const accentB = accentBRaw.toLowerCase() === accentA.toLowerCase()
      ? (accentA.toLowerCase() === '#e8b04b' ? '#5fb6dc' : '#e8b04b')
      : accentBRaw
    const ratioText = readDataStr(data, 'ratioText', '', 24)
    const axisFlow = readDataNum(data, 'axisFlow', ANA1_DEFAULTS.axisFlow, -2, 2)
    const dur = Math.max(2, Math.round(ctx.durationInFrames))

    const left = sideOptions(ctx, 'left', accentA, DEFAULT_DEMO_SOFT)
    const right = sideOptions(ctx, 'right', accentB, DEFAULT_DEMO_SOFT)
    const leftTracks = panelTracks(kind, left)
    const rightTracks = panelTracks(kind, right)

    // 卡内自检：双面板是这张卡的存在理由，缺一侧就退化成有 bug 的单面板卡。
    const MIN_PANEL_TRACKS = 3
    if (leftTracks.length < MIN_PANEL_TRACKS || rightTracks.length < MIN_PANEL_TRACKS) {
      throwError('CS-DEV-ERR', {
        detail: `ANA1 自检失败：面板轨不足（左 ${String(leftTracks.length)} / 右 ${String(rightTracks.length)}，至少 ${String(MIN_PANEL_TRACKS)}）—— 面板原语「${kind}」没出主体 / 背景层`,
      })
    }

    const axisTop = ANA1_DEFAULTS.panelTop + 4
    const axisBottom = ANA1_DEFAULTS.panelTop + ANA1_DEFAULTS.panelHeight + 2
    const axisHeight = axisBottom - axisTop

    const tracks: Record<string, unknown>[] = [
      {
        id: `${ctx.segmentId}-base`,
        type: 'shape',
        shape: 'gradient',
        color: '#0d1322',
        box: { x: 50, y: 50, w: 100, h: 100 },
        startFrame: ctx.startFrame,
        durationInFrames: dur,
        fadeFrames: 0,
      },
      {
        id: `${ctx.segmentId}-dots`,
        type: 'shape',
        shape: 'dotGrid',
        color: 'rgba(152,163,255,0.14)',
        dotSpacing: 30,
        dotRadius: 1.4,
        box: { x: 50, y: 50, w: 100, h: 100 },
        startFrame: ctx.startFrame,
        durationInFrames: dur,
        fadeFrames: 0,
      },
      {
        id: `${ctx.segmentId}-title`,
        type: 'textCard',
        variant: 'title',
        text: ctx.copy,
        box: { x: 50, y: 9, w: 84, h: 11 },
        plate: 'none',
        letterSpacingEm: -0.022,
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(12, dur - 12),
        fadeFrames: 0,
      },
      {
        id: `${ctx.segmentId}-eyebrow`,
        type: 'textCard',
        variant: 'subtitle',
        text: `${ctx.label} · 同一场景两种参数`,
        box: { x: 50, y: 17, w: 60, h: 4.5 },
        background: 'transparent',
        color: 'rgba(226,232,240,0.72)',
        startFrame: ctx.startFrame + 8,
        durationInFrames: Math.max(10, dur - 16),
        fadeFrames: 0,
      },
      // 中轴：竖虚线 + 流动（dashFlow）—— 「两侧由这条关系式联系」
      {
        id: `${ctx.segmentId}-axis`,
        type: 'shape',
        shape: 'rect',
        // 虚线必须走描边：rect 的 dash 只作用于 stroke（只写 color 会得到一块实心条）。
        color: 'transparent',
        stroke: 'rgba(226,232,240,0.5)',
        strokeWidthPx: 2,
        dash: [1.4, 2.2],
        dashFlow: axisFlow,
        box: { x: 50, y: axisTop + axisHeight / 2, w: 0.18, h: axisHeight },
        startFrame: ctx.startFrame + 4,
        durationInFrames: Math.max(10, dur - 8),
        fadeFrames: 6,
      },
      // 两侧色标（谁是哪一侧，一眼对上）：左顶 accentA、右顶 accentB
      {
        id: `${ctx.segmentId}-swatch-a`,
        type: 'shape',
        shape: 'rect',
        color: accentA,
        radius: 4,
        box: { x: 14, y: axisTop + 1, w: 12, h: 0.6 },
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(10, dur - 12),
        fadeFrames: 4,
      },
      {
        id: `${ctx.segmentId}-swatch-b`,
        type: 'shape',
        shape: 'rect',
        color: accentB,
        radius: 4,
        box: { x: 86, y: axisTop + 1, w: 12, h: 0.6 },
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(10, dur - 12),
        fadeFrames: 4,
      },
      // 关系式（中轴标签）：深色药丸底 + 一行式子。**空 ratioText ⇒ 不出**（配方骨架
      // 先能渲染，关系式由具体题材填）—— 这是降级，不是缺陷。
      ...(ratioText === ''
        ? []
        : [
          {
            id: `${ctx.segmentId}-ratio-plate`,
            type: 'shape',
            shape: 'rect',
            color: 'rgba(6,8,12,0.86)',
            radius: 40,
            box: { x: 50, y: 50, w: 21, h: 7 },
            startFrame: ctx.startFrame + 10,
            durationInFrames: Math.max(10, dur - 18),
            fadeFrames: 6,
          },
          {
            id: `${ctx.segmentId}-ratio`,
            type: 'textCard',
            variant: 'subtitle',
            text: ratioText,
            box: { x: 50, y: 50, w: 19, h: 5.4 },
            background: 'transparent',
            color: '#f3f5f8',
            anim: 'fadeUp',
            startFrame: ctx.startFrame + 14,
            durationInFrames: Math.max(8, dur - 22),
            fadeFrames: 6,
          },
        ]),
      ...leftTracks,
      ...rightTracks,
      {
        id: `${ctx.segmentId}-vignette`,
        type: 'shape',
        shape: 'vignette',
        color: '#000000',
        strength: 0.5,
        box: { x: 50, y: 50, w: 100, h: 100 },
        startFrame: ctx.startFrame,
        durationInFrames: dur,
        fadeFrames: 0,
      },
    ]
    return tracks
  },
})
