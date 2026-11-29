/**
 * SSR 消化批 · effects 类目卡(来源:video-shotcraft-dsh demos/effects,Apache-2.0,
 * 手法参考、表达重写;逐卡翻译对照见 shotcraft-catalog.md)。
 */
import { readDataNum, registerCard, type CardRenderContext } from './recipe-cards.js'
import { DOT_WAVE_DEFAULTS } from './dot-wave-math.js'

// ── FX1 · scanline-annotate-focus(扫描标注)──
// 上游:扫描线扫过 → 目标框依次点亮 → 聚光余区压暗。
registerCard({
  id: 'FX1',
  title: '扫描标注',
  intent: {
    use: '扫描线扫过截图 → 两个目标框依次点亮 + 标签；「逐项检查/标注」的界面段。',
    notUse: '超过 2 个标注点的段（框位是固定两处，多框用 INT2 列表）；无截图段（只剩框选动效，语义悬空）。',
    needs: '1 张截图（可缺省）+ 2 行标注文案 copy。',
    tags: ['界面截图', '交互演示', '覆盖范围'],
  },
  energy: '中',
  duration: { min: 3, max: 5 },
  assets: [{ slot: 'shotImage', kind: 'image', source: 'user', required: false, fallback: '缺图降级为深底 + 框选动效' }],
  generate: (ctx) => {
    const src = ctx.assetSrc('shotImage')
    const targets = [
      { x: 30, y: 36, w: 18, h: 14, start: 24 },
      { x: 62, y: 52, w: 20, h: 16, start: 40 },
    ]
    const tracks: Record<string, unknown>[] = [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#0b1018', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
    ]
    if (src !== undefined) tracks.push({ id: `${ctx.segmentId}-shot`, type: 'image', src, fit: 'cover', box: { x: 50, y: 48, w: 88, h: 72 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 })
    // 扫描线(细亮横条,自上而下)
    tracks.push({ id: `${ctx.segmentId}-scan`, type: 'shape', shape: 'rect', color: 'rgba(120,220,255,0.55)',
      box: { x: 50, y: 20, w: 88, h: 0.4 },
      animate: [{ from: { y: 12 }, to: { y: 88 }, startFrame: 6, durationInFrames: 30, easing: 'easeInOutCubic' }],
      startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 })
    // 目标框依次点亮(批 2 stroke 原语)
    for (const [i, tg] of targets.entries()) {
      tracks.push({ id: `${ctx.segmentId}-box-${i + 1}`, type: 'shape', shape: 'rect', color: 'transparent',
        stroke: ctx.accentColor, strokeWidthPx: 2, radius: 4,
        box: { x: tg.x, y: tg.y, w: tg.w, h: tg.h },
        animate: [{ from: { opacity: 0, scale: 1.12 }, to: { opacity: 1, scale: 1 }, startFrame: tg.start, durationInFrames: 14, easing: 'backOut' }],
        startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 })
      tracks.push({ id: `${ctx.segmentId}-tag-${i + 1}`, type: 'textCard', variant: 'subtitle',
        text: ctx.copy.split(/\n/).filter(Boolean)[i] ?? ctx.label,
        box: { x: tg.x, y: tg.y - 7, w: 18, h: 5 }, background: 'rgba(8,12,20,0.78)', color: '#dfe7f5',
        anim: 'fadeUp', startFrame: ctx.startFrame + tg.start + 10, durationInFrames: Math.max(8, ctx.durationInFrames - tg.start - 14), fadeFrames: 0 })
    }
    return tracks
  },
})

// ── FX2 · impact-feedback(冲击反馈)──
// 上游节拍:24f 起缩放推向 2.4(30f 撞停)→ 3f 集中线冲击 → 33f 恢复 → 轻回弹。
/** CV-494 批 3a：FX2 参数缺省（单一事实源，同 CAM1_DEFAULTS 口径）。 */
export const FX2_DEFAULTS = {
  /** 急推终值倍率（撞停后回落 5% 的「轻回弹」写死在 keys 里）。 */
  zoomTarget: 2.2,
  /** 撞停白闪时长（帧；>8 读成切白屏）。 */
  flashFrames: 3,
} as const

registerCard({
  id: 'FX2',
  title: '冲击反馈',
  intent: {
    use: '画面急推 2.2× 撞停 + 白闪 3 帧 + 大字砸出；「重磅一击」强调拍。',
    notUse: '平静叙事段（爆点一屏一次，连用疲劳）；超过 5s 的长段（冲击后必须收，撑不满长段）。',
    needs: '1 张图（可缺省，缺图色块冲击）+ 冲击后的一句大字。',
    tags: ['强调', '单主体', '图形'],
  },
  energy: '高',
  duration: { min: 2, max: 3.5 },
  dataKeys: ['zoomTarget', 'flashFrames'],
  variants: [
    { id: 'soft-hit', label: '轻冲击', overrides: { flashFrames: 6, zoomTarget: 1.8 } },
    { id: 'heavy-hit', label: '重冲击', overrides: { zoomTarget: 3 } },
  ],
  assets: [{ slot: 'shotImage', kind: 'image', source: 'user', required: false, fallback: '缺图降级为色块冲击' }],
  generate: (ctx) => {
    const src = ctx.assetSrc('shotImage')
    const zoomTarget = readDataNum(ctx.data, 'zoomTarget', FX2_DEFAULTS.zoomTarget, 1.2, 3.5)
    const flashFrames = Math.max(1, Math.round(readDataNum(ctx.data, 'flashFrames', FX2_DEFAULTS.flashFrames, 1, 8)))
    return [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#05070c', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-hit`, type: src === undefined ? 'shape' : 'image',
        ...(src === undefined ? { shape: 'rect', color: ctx.accentColor } : { src, fit: 'cover' as const }),
        box: { x: 50, y: 48, w: 46, h: 46 },
        camera: { keys: [
          { frame: 0, x: 0, y: 0, zoom: 1.0, rotX: 0, rotY: 0, rotZ: 0, persp: 900 },
          { frame: 30, x: 0, y: 0, zoom: zoomTarget, rotX: 0, rotY: 0, rotZ: 0, persp: 900 },
          { frame: 33, x: 0, y: 0, zoom: zoomTarget - 0.1, rotX: 0, rotY: 0, rotZ: 0, persp: 900 },
          { frame: 50, x: 0, y: 0, zoom: zoomTarget - 0.06, rotX: 0, rotY: 0, rotZ: 0, persp: 900 },
        ], easing: 'easeOutCubic' },
        startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      // 撞停白闪（CV-494 前写死 3f；flashFrames 可调，>8 读成切白屏）
      { id: `${ctx.segmentId}-flash`, type: 'shape', shape: 'rect', color: '#ffffff',
        animate: [{ from: { opacity: 0.75 }, to: { opacity: 0 }, startFrame: 0, durationInFrames: flashFrames, easing: "linear" }],
        box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame + 30, durationInFrames: flashFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-word`, type: 'textCard', variant: 'title', text: ctx.copy,
        box: { x: 50, y: 80, w: 50, h: 12 }, plate: 'none', color: '#ffffff',
        anim: 'fadeUp', animOptions: { offsetY: 10 },
        startFrame: ctx.startFrame + 33, durationInFrames: Math.max(10, ctx.durationInFrames - 38), fadeFrames: 0 },
    ]
  },
})

// ── FX3 · glow-flyline-moves(光点飞线)──
// 上游:光点沿弧线飞行 → 终点汇聚炸开。shape path 描线 + 光点 animate 弧线折线。
registerCard({
  id: 'FX3',
  title: '光点飞线',
  intent: {
    use: '光点沿弧线飞行 → 终点汇聚炸开的光效一拍；「连接/汇聚」的抽象示意（A → B）。',
    notUse: '需要读字的段（光效是主角）；多点连线段（只预烘焙一条三弯弧线，定制连线用 OPN1）。',
    needs: '一行收尾字幕（可空）；零素材。',
    tags: ['图形', '系统上电', '铺垫'],
  },
  energy: '中',
  duration: { min: 2.5, max: 4 },
  assets: [],
  generate: (ctx) => {
    // 预烘焙弧线(画布坐标,三次弯)
    const pts: string[] = []
    for (let i = 0; i <= 14; i += 1) { const t = i / 14; pts.push(`${(12 + t * 76).toFixed(1)},${(30 + Math.sin(t * Math.PI) * -18 + t * 22).toFixed(1)}`) }
    return [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#070b14', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-line`, type: 'shape', shape: 'path', color: ctx.accentColor, d: `M${pts.join('L')}`,
        strokeWidth: 0.8, draw: { to: 1, startFrame: 4, durationInFrames: 40, easing: 'easeOutCubic' },
        startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-dot`, type: 'shape', shape: 'circle', color: '#9edcff',
        box: { x: 12, y: 30, w: 2.4, h: 4.2 },
        animate: [
          { from: { x: 12, y: 30 }, to: { x: 50, y: 12 }, startFrame: 4, durationInFrames: 22, easing: 'easeOutCubic' },
          { from: { x: 50, y: 12 }, to: { x: 88, y: 52 }, startFrame: 26, durationInFrames: 18, easing: 'easeInCubic' },
        ],
        startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-burst`, type: 'shape', shape: 'gradient', gradientType: 'radial',
        gradientRadius: { x: 22, y: 30 }, color: 'rgba(158,220,255,0.5)',
        animate: [{ from: { opacity: 0, scale: 0.4 }, to: { opacity: 1, scale: 1.15 }, startFrame: 44, durationInFrames: 14, easing: 'easeOut' }],
        box: { x: 88, y: 52, w: 40, h: 70 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0,
        exit: { durationInFrames: 10, to: { opacity: 0 } } },
      { id: `${ctx.segmentId}-cap`, type: 'textCard', variant: 'subtitle', text: ctx.copy, box: { x: 50, y: 84, w: 56, h: 7 }, background: 'transparent', color: '#9fb0cc',
        startFrame: ctx.startFrame + 48, durationInFrames: Math.max(8, ctx.durationInFrames - 52), fadeFrames: 0 },
    ]
  },
})

// ── FX4 · dashboard-glow-highlight-pill(仪表高亮胶囊)──
// 上游:整屏截图推近 + 高亮胶囊框呼吸 + 压暗聚焦。
registerCard({
  id: 'FX4',
  title: '仪表高亮',
  intent: {
    use: '整屏 dashboard 截图缓推 + 高亮胶囊框呼吸点亮 + 标签；「看这个指标」一拍。',
    notUse: '无截图段（只剩胶囊悬空）；标注点位置需要变化的段（胶囊位是常量，两点巡检用 FX1）。',
    needs: '1 张截图（可缺省）+ 胶囊标签一句 copy。',
    tags: ['界面截图', '强调', '数据网格'],
  },
  energy: '中',
  duration: { min: 2.5, max: 4.5 },
  assets: [{ slot: 'shotImage', kind: 'image', source: 'user', required: false, fallback: '缺图降级为深底胶囊' }],
  generate: (ctx) => {
    const src = ctx.assetSrc('shotImage')
    const tracks: Record<string, unknown>[] = [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#070b12', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
    ]
    if (src !== undefined) tracks.push({ id: `${ctx.segmentId}-shot`, type: 'image', src, fit: 'cover',
      camera: { keys: [
        { frame: 0, x: 0, y: 0, zoom: 1.0, rotX: 0, rotY: 0, rotZ: 0, persp: 1000 },
        { frame: 36, x: 40, y: -40, zoom: 1.45, rotX: 0, rotY: 0, rotZ: 0, persp: 1000 },
      ], easing: 'easeInOutCubic' },
      box: { x: 50, y: 48, w: 100, h: 76 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 })
    tracks.push(
      { id: `${ctx.segmentId}-pill`, type: 'shape', shape: 'rect', color: 'transparent',
        stroke: ctx.accentColor, strokeWidthPx: 2.5, radius: 999,
        box: { x: 60, y: 40, w: 22, h: 16 },
        animate: [{ from: { opacity: 0, scale: 0.9 }, to: { opacity: 1, scale: 1 }, startFrame: 30, durationInFrames: 16, easing: 'backOut' }],
        startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-pill-label`, type: 'textCard', variant: 'subtitle', text: ctx.copy,
        box: { x: 60, y: 52, w: 22, h: 6 }, background: ctx.accentColor, color: '#0b0f14',
        anim: 'fadeUp', startFrame: ctx.startFrame + 42, durationInFrames: Math.max(8, ctx.durationInFrames - 48), fadeFrames: 0 },
    )
    return tracks
  },
})

// ── FX5 · brand-frame-snap(品牌画框合拢)──
// 上游:四条边框各自滑入合拢成画框 + 内容显现,同帧硬切完成。
registerCard({
  id: 'FX5',
  title: '画框合拢',
  intent: {
    use: '四条边框滑入合拢成画框 + 内容显现；品牌/章节的定场框。',
    notUse: '快节奏转场段（合拢要 14 帧仪式感，急切换 TRN1 白闪）；label 与 copy 全空的段（框内无物）。',
    needs: '1 张框内图（可缺省）+ 一句标题 copy。',
    tags: ['图形', '品牌落版', '开场'],
  },
  energy: '中',
  duration: { min: 2, max: 3.5 },
  assets: [{ slot: 'shotImage', kind: 'image', source: 'user', required: false, fallback: '缺图降级为纯框 + 文案' }],
  generate: (ctx) => {
    const src = ctx.assetSrc('shotImage')
    const frames = [
      { id: 'f-top', box: { x: 50, y: 18, w: 60, h: 0.7 }, from: { x: 20 } },
      { id: 'f-bottom', box: { x: 50, y: 82, w: 60, h: 0.7 }, from: { x: 80 } },
      { id: 'f-left', box: { x: 20, y: 50, w: 0.7, h: 64 }, from: { y: 20 } },
      { id: 'f-right', box: { x: 80, y: 50, w: 0.7, h: 64 }, from: { y: 80 } },
    ]
    return [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#0d1220', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      ...(src !== undefined ? [{ id: `${ctx.segmentId}-shot`, type: 'image', src, fit: 'cover', box: { x: 50, y: 50, w: 58, h: 62 }, startFrame: ctx.startFrame + 16, durationInFrames: Math.max(12, ctx.durationInFrames - 20), fadeFrames: 6 }] : []),
      ...frames.map((frame) => ({ id: `${ctx.segmentId}-${frame.id}`, type: 'shape', shape: 'rect', color: ctx.accentColor,
        box: frame.box,
        animate: [{ from: { ...frame.from, opacity: 0 }, to: { opacity: 1 }, startFrame: 0, durationInFrames: 14, easing: 'easeOutCubic' }],
        startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 })),
      { id: `${ctx.segmentId}-word`, type: 'textCard', variant: 'title', text: ctx.copy,
        box: { x: 50, y: src === undefined ? 50 : 88, w: 56, h: 14 }, plate: 'none', color: '#f2f4f8',
        anim: 'maskReveal', startFrame: ctx.startFrame + 22, durationInFrames: Math.max(12, ctx.durationInFrames - 26), fadeFrames: 0 },
    ]
  },
})

// ── FX6 · radial-wave(径向波点亮阵)──
// 上游:video-shotcraft-dsh demos/ui-entrance/radial-wave/RadialWave.tsx(Apache-2.0,
// 手法参考、独立实现;2026-11-28 复刻实验 SSIM 0.9858 同款公式,见该实验报告 §1)。
// 进仓形态 = **一条 dotWave 聚合原语轨顶 cols×rows 点**(CV-495)——上一轮手搓 307 轨 /
// 2.5MB manifest 的形态违「大 manifest 禁止手写」铁律,聚合原语是设计文档 §4.6 的拍板形态。
// 结构:17×9=153 点阵,波从中心按欧氏距离错峰扩散;每点 scale 过冲 1.5 再落回常亮;
// 第二道波反向(外圈先动)纯脉冲;脉冲峰值 hot 硬切亮色+辉光(组件内条件渲染)。
// 渲染成本:153 点带辉光 ≈354ms/帧(复刻实测);一卡用一次,不要连排。
/** CV-495:FX6 参数缺省(单一事实源 —— generator 的 dotWave 轨缺省与 card-param-docs 同源)。 */
export const FX6_DEFAULTS = {
  cols: 17,
  rows: 9,
  ...DOT_WAVE_DEFAULTS,
} as const

registerCard({
  id: 'FX6',
  title: '径向波点亮阵',
  intent: {
    use: '产品/品牌开场的「系统上电」一拍:153 点阵从源头扩散点亮,把「很多元素同时存在」改写成「能量从一个源头扩散」;数据网格/节点地图/覆盖范围叙事的建立镜头。',
    notUse: '需要读字的段(它是纹理不是信息,文案交给后续段);只有单个主角的开场(153 点是群体群舞,单主角用 OPN4);白底画面(亮度脉冲在浅底上基本看不见);片长不足 3.3s(两波之间需要呼吸)。',
    needs: '深色底(生成器自带 #0a0b10 底);零素材;一段 3.3s 以上的独立镜头。',
    tags: ['开场', '群体', '图形', '系统上电', '数据网格'],
  },
  energy: '中高',
  duration: { min: 3.3, max: 4.7 },
  dataKeys: ['cols', 'rows', 'waveSpeed', 'travel', 'overshoot', 'secondWaveStart', 'hotThreshold'],
  variants: [
    { id: 'double-wave', label: '双波(上游原版)', overrides: {} },
    { id: 'single-wave', label: '单波(去第二道波+去辉光)', overrides: { secondWaveStart: 2, hotThreshold: 2 } },
    { id: 'slow-wave', label: '慢波(系统上电慢一点)', overrides: { waveSpeed: 0.5, travel: 0.26 } },
  ],
  assets: [],
  generate: (ctx: CardRenderContext) => {
    const cols = Math.round(readDataNum(ctx.data, 'cols', FX6_DEFAULTS.cols, 4, 40))
    const rows = Math.round(readDataNum(ctx.data, 'rows', FX6_DEFAULTS.rows, 3, 24))
    const waveSpeed = readDataNum(ctx.data, 'waveSpeed', DOT_WAVE_DEFAULTS.waveSpeed, 0.1, 1.5)
    const travel = readDataNum(ctx.data, 'travel', DOT_WAVE_DEFAULTS.travel, 0.03, 0.6)
    const overshoot = readDataNum(ctx.data, 'overshoot', DOT_WAVE_DEFAULTS.overshoot, 0, 0.8)
    // secondWaveStart / hotThreshold 的关断哨兵（>1）是合法值（契约注释写明）：
    // readDataNum 的 clamp 范围与 dotWave 轨校验同口径放宽到关断区间。
    const secondWaveStart = readDataNum(ctx.data, 'secondWaveStart', DOT_WAVE_DEFAULTS.secondWaveStart, 0.2, 2)
    const hotThreshold = readDataNum(ctx.data, 'hotThreshold', DOT_WAVE_DEFAULTS.hotThreshold, 0.05, 2)
    return [
      {
        id: `${ctx.segmentId}-bg`,
        type: 'shape',
        shape: 'gradient',
        color: '#0a0b10',
        box: { x: 50, y: 50, w: 100, h: 100 },
        startFrame: ctx.startFrame,
        durationInFrames: ctx.durationInFrames,
        fadeFrames: 0,
      },
      {
        id: `${ctx.segmentId}-wave`,
        type: 'dotWave',
        cols,
        rows,
        dotPx: 10,
        waveSpeed,
        travel,
        overshoot,
        secondWaveStart,
        hotThreshold,
        box: { x: 50, y: 50, w: 92, h: 84 },
        startFrame: ctx.startFrame,
        durationInFrames: ctx.durationInFrames,
        fadeFrames: 0,
      },
    ]
  },
})
