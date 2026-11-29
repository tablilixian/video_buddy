/**
 * SSR 消化批 · data 类目卡(来源:video-shotcraft-dsh demos/data,Apache-2.0,
 * 手法参考、表达重写;逐卡翻译对照见 shotcraft-catalog.md)。
 */
import { readDataNum, registerCard } from './recipe-cards.js'
import { chartPlotFor, chartPointOnCanvas, chartValueY } from './chart-layout.js'

// ── DAT1 · gauge-readout(三联表盘扫针)──
// 上游节拍:点火 12/16/20f 错峰;去程 12f 甩满 270°(outCubic);回落 13f 过头 8°;
// 回摆 7f 落定;数值同帧弹出。卡参数从 copy 解析 "角度,数值;角度,数值;角度,数值"。
registerCard({
  id: 'DAT1',
  title: '仪表盘扫针',
  intent: {
    use: '2–3 个指标的三联表盘：扫针甩满 270° 回落锁定读数，暖纸底风格；「档位/进度读数」叙事。',
    notUse: '超过 3 个指标的段（只出三表盘）；深色主题片（它是米白浅底卡，深底片用 DAT3；离散分布的柱状生长也走 DAT3）。',
    needs: '2–3 组「角度,数值」copy（角度 0–270；数值为读数文案）。',
    tags: ['数据网格', '对比', '图表'],
  },
  energy: '中',
  duration: { min: 2.5, max: 5 },
  assets: [],
  generate: (ctx) => {
    const specs = ctx.copy.split(/[;;\n]/).map((pair) => pair.trim()).filter(Boolean).slice(0, 3)
      .map((pair) => {
        const [angle, value] = pair.split(/[,,]/).map((part) => part.trim())
        return { target: Math.max(0, Math.min(270, Number(angle) || 0)), value: value ?? '—' }
      })
    while (specs.length < 3) specs.push({ target: 180, value: '—' })
    const tracks: Record<string, unknown>[] = [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#faf7f2', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-title`, type: 'textCard', variant: 'subtitle', text: ctx.label, box: { x: 50, y: 12, w: 40, h: 6 }, background: 'transparent', color: '#7c2d12', startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
    ]
    specs.forEach((spec, i) => {
      const cx = 26 + i * 24
      const start = 12 + i * 4
      tracks.push(
        { id: `${ctx.segmentId}-g${i + 1}-arc`, type: 'shape', shape: 'path', color: '#e7ddd0',
          d: `M ${(cx - 7.5).toFixed(2)} ${(52 + 13 * Math.sin(135 * Math.PI / 180) / 1).toFixed(2)} A 7.5 13 0 1 1 ${(cx + 7.5).toFixed(2)} ${(52 + 13 * Math.sin(405 * Math.PI / 180)).toFixed(2)}`,
          strokeWidth: 0.9, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
        { id: `${ctx.segmentId}-g${i + 1}-needle`, type: 'shape', shape: 'rect', color: '#b45309',
          box: { x: cx, y: 52 - 5.5, w: 0.55, h: 11 }, pivot: { x: 50, y: 100 },
          animate: [
            { from: { rotation: 0 }, to: { rotation: 270 }, startFrame: start, durationInFrames: 12, easing: 'easeOutCubic' },
            { from: { rotation: 270 }, to: { rotation: spec.target - 8 }, startFrame: start + 12, durationInFrames: 13, easing: 'easeInOutCubic' },
            { from: { rotation: spec.target - 8 }, to: { rotation: spec.target }, startFrame: start + 25, durationInFrames: 7, easing: 'easeOutCubic' },
          ],
          startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
        { id: `${ctx.segmentId}-g${i + 1}-value`, type: 'textCard', variant: 'subtitle', text: spec.value,
          box: { x: cx, y: 72, w: 14, h: 8 }, background: 'transparent', color: '#7c2d12',
          anim: 'fadeUp', startFrame: ctx.startFrame + start + 30, durationInFrames: Math.max(6, ctx.durationInFrames - start - 30), fadeFrames: 0 },
      )
    })
    return tracks
  },
})

// ── DAT2 · odometer-digit-roll(里程表数字)──
// 上游:全屏巨号 99.98%,四位 0-9 纵向 strip 逐位减速锁定。逐位 strip 无原语 →
// dataCard.countUp 降级(数值前 45 帧滚动),脉冲加深用 colorShift 近似。
registerCard({
  id: 'DAT2',
  title: '里程表大数字',
  intent: {
    use: '单一巨号指标的里程表滚动锁定（如 99.98%），全屏只讲一个数；「压轴数字」强调拍。',
    notUse: '全屏只讲 1 个数的强调拍（多于 1 个数用 B1）；需要趋势或分布的段（趋势用 DAT6、分布用 DAT3）。',
    needs: '1 个数值 copy + label 作指标名；零素材。',
    tags: ['数据网格', '强调', '单主体'],
  },
  energy: '中',
  duration: { min: 2, max: 4 },
  assets: [],
  generate: (ctx) => {
    const [value] = ctx.copy.split(/[;;\n]/).map((line) => line.trim())
    return [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#0a0b10', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-num`, type: 'textCard', variant: 'dataCard', text: ctx.label ?? '指标',
        data: [{ k: ctx.label ?? '指标', v: value ?? '99.98%' }],
        accentColor: ctx.accentColor, countUp: true,
        box: { x: 50, y: 46, w: 46, h: 42 }, startFrame: ctx.startFrame + 4, durationInFrames: Math.max(12, ctx.durationInFrames - 8), fadeFrames: 0 },
      { id: `${ctx.segmentId}-pulse`, type: 'shape', shape: 'rect', color: ctx.accentColor,
        box: { x: 50, y: 46, w: 46, h: 42 },
        animate: [{ from: { opacity: 0.35 }, to: { opacity: 0 }, startFrame: 63, durationInFrames: 12, easing: 'easeOut' }],
        startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
    ]
  },
})

// ── DAT3 · chart-live-moves(图表生长)──
// 上游 A 式:柱状图生长 + 数值滚动。chart 轨原生;数值 countUp。
registerCard({
  id: 'DAT3',
  title: '图表生长',
  intent: {
    use: '2–5 条目的柱状图生长 + 顶部小结数据卡；讲「分布/类目对比」的主力图表卡。',
    notUse: '只有 1 个数的段（单指标用 DAT2/B1）；表盘读数语义的段（扫针锁定感用 DAT1）；需要折线趋势的段（趋势用 DAT6）。',
    needs: '2–5 组「标签:数值」copy + label 标题（可带「|小结」段）；零素材。',
    tags: ['数据网格', '图表', '对比'],
  },
  energy: '中',
  duration: { min: 3, max: 6 },
  assets: [],
  generate: (ctx) => {
    const rows = ctx.copy.split(/[;;\n]/).map((line) => line.trim()).filter(Boolean).slice(0, 5)
      .map((pair) => { const sep = pair.lastIndexOf(':') >= 0 ? pair.lastIndexOf(':') : pair.lastIndexOf(':'); return { k: pair.slice(0, sep).trim(), v: pair.slice(sep + 1).trim() } })
    // P0-3（REQ-038 R11 二轮，2026-11-16）：浮卡不再压柱图。
    // 旧 box {x:22,y:30,w:34,h:26} 与 chart（y 30–82%）相交 39.7%（抽帧可见「数据卡压在柱顶」）。
    // 新 box 落在 title（y≤15）与 chart（y≥30）之间的空档 y 16.5–29.5，两头各留 0.5%。
    // `text` 只吃 label 第一段：旧实现与 -title 轨同写整段 `ctx.label` ⇒ 同屏打两遍。
    const summaryLabel = ((ctx.label ?? '').split('|')[0] ?? '').trim()
    return [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#101828', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-title`, type: 'textCard', variant: 'subtitle', text: ctx.label, box: { x: 50, y: 12, w: 40, h: 6 }, background: 'transparent', color: '#8fa3c4', startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-chart`, type: 'chart', variant: 'bars', labels: rows.map((row) => row.k), values: rows.map((row, i) => Number(row.v.replace(/[^\d.-]/g, '')) || i + 1),
        color: ctx.accentColor, box: { x: 50, y: 56, w: 76, h: 52 }, startFrame: ctx.startFrame + 6, durationInFrames: Math.max(12, ctx.durationInFrames - 12), fadeFrames: 0 },
      { id: `${ctx.segmentId}-summary`, type: 'textCard', variant: 'dataCard', text: summaryLabel.length > 0 ? summaryLabel : ctx.label,
        data: rows.slice(0, 2).map((row) => ({ k: row.k, v: row.v })), accentColor: ctx.accentColor, countUp: true,
        box: { x: 50, y: 23, w: 40, h: 13 }, startFrame: ctx.startFrame + 10, durationInFrames: Math.max(12, ctx.durationInFrames - 20), fadeFrames: 0 },
    ]
  },
})

// ── DAT4 · before-after-slider-scrub(前后对比拉杆)──
// 上游节拍:杆 14f 静置 → 12f 快甩 8→76%(outCubic)→ 回弹 70% → 停 18f → 48f 慢扫回 40%。
// 揭示 = after 图 reveal 帘式擦除近似(逐帧跟随裁切无原语);杆 shape 轨 animate x。
registerCard({
  id: 'DAT4',
  title: '前后对比拉杆',
  intent: {
    use: '两张图的前后对比：拉杆快甩揭示 after 图，讲「改造前 vs 改造后」。',
    notUse: '无图的对比段（纯数据对比用 DAT3/B1）；单图段（拉杆需要两张图才有对比语义）。',
    needs: 'before/after 两张图（各自可缺省，缺图降级单图 + 杆）+ label 底部标注。',
    tags: ['对比', '单主体', '界面截图'],
  },
  energy: '中',
  duration: { min: 3, max: 6 },
  assets: [
    { slot: 'shotBefore', kind: 'image', source: 'user', required: false, fallback: '缺 before 图降级为单图 + 杆(仅 after)' },
    { slot: 'shotAfter', kind: 'image', source: 'user', required: false, fallback: '缺 after 图降级为单图 + 杆' },
  ],
  generate: (ctx) => {
    const before = ctx.assetSrc('shotBefore')
    const after = ctx.assetSrc('shotAfter')
    const tracks: Record<string, unknown>[] = [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#10131a', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
    ]
    if (before !== undefined) tracks.push({ id: `${ctx.segmentId}-before`, type: 'image', src: before, fit: 'cover', box: { x: 50, y: 48, w: 84, h: 70 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 })
    if (after !== undefined) tracks.push({ id: `${ctx.segmentId}-after`, type: 'image', src: after, fit: 'cover', box: { x: 50, y: 48, w: 84, h: 70 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0,
      reveal: { kind: 'wipe', direction: 'right', durationInFrames: 40, startFrame: 14 } })
    tracks.push(
      { id: `${ctx.segmentId}-bar`, type: 'shape', shape: 'rect', color: '#ffffff', stroke: '#e8843c', strokeWidthPx: 2, radius: 3,
        box: { x: 40, y: 48, w: 0.6, h: 70 },
        animate: [
          { from: { x: 16 }, to: { x: 68 }, startFrame: 14, durationInFrames: 12, easing: 'easeOutCubic' },
          { from: { x: 68 }, to: { x: 62 }, startFrame: 26, durationInFrames: 12, easing: 'easeInOutCubic' },
          { from: { x: 62 }, to: { x: 34 }, startFrame: 56, durationInFrames: 48, easing: 'easeInOutCubic' },
        ],
        startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-label`, type: 'textCard', variant: 'subtitle', text: ctx.label, box: { x: 50, y: 90, w: 40, h: 6 }, background: 'rgba(0,0,0,0.6)', color: '#f2f2f2', startFrame: ctx.startFrame + 8, durationInFrames: Math.max(6, ctx.durationInFrames - 12), fadeFrames: 0 },
    )
    return tracks
  },
})

// ── DAT5 · timeline-travel(时间轴飞行)──
// 上游:宽幅长图上 image 相机多段平移。camera.keys x/y 设计 px。
registerCard({
  id: 'DAT5',
  title: '时间轴飞行',
  intent: {
    use: '宽幅长图（时间线/流程图/路线图）上的相机飞行，从左讲到右；「历程」叙事。',
    notUse: '单屏截图段（无处可飞）；飞行中需要读大段文字的段（字幕弱化为一行 cap）。',
    needs: '1 张宽幅长图（可缺省，缺图降级标题卡）+ 一行字幕。',
    tags: ['时间线', '覆盖范围', '界面截图'],
  },
  energy: '中',
  duration: { min: 3.5, max: 5 },
  assets: [{ slot: 'wideShot', kind: 'image', source: 'user', required: false, fallback: '缺宽图降级为标题卡' }],
  generate: (ctx) => {
    const src = ctx.assetSrc('wideShot')
    if (src === undefined) {
      return [
        { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#0d1322', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
        { id: `${ctx.segmentId}-title`, type: 'textCard', variant: 'title', text: ctx.copy, box: { x: 50, y: 46, w: 76, h: 22 }, plate: 'none', startFrame: ctx.startFrame + 6, durationInFrames: Math.max(12, ctx.durationInFrames - 12), fadeFrames: 0, anim: 'maskReveal' },
      ]
    }
    return [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#0d1322', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-wide`, type: 'image', src, fit: 'cover',
        camera: { keys: [
          { frame: 0, x: 300, y: 0, zoom: 1.3, rotX: 0, rotY: 0, rotZ: 0, persp: 1000 },
          { frame: 40, x: 0, y: 0, zoom: 1.3, rotX: 0, rotY: 0, rotZ: 0, persp: 1000 },
          { frame: 80, x: -300, y: 10, zoom: 1.3, rotX: 0, rotY: 0, rotZ: 0, persp: 1000 },
          { frame: 110, x: -300, y: 10, zoom: 1.55, rotX: 0, rotY: 0, rotZ: 0, persp: 1000 },
        ], easing: 'easeInOutCubic' },
        box: { x: 50, y: 48, w: 100, h: 74 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-cap`, type: 'textCard', variant: 'subtitle', text: ctx.copy, startFrame: ctx.startFrame + 10, durationInFrames: Math.max(10, ctx.durationInFrames - 16), fadeFrames: 0 },
    ]
  },
})

// ── DAT6 · trend-line-with-callouts(折线 + 峰谷标注 + 均值虚线)──
// R11（2026-11-16）：参考片（小红书财经科普）每屏主体都是「一条曲线 + 峰谷标注 +
// 长期均值虚线」。`chart variant:'line'` 与 `callout` 两个原语早就在，缺的是把它们
// 接起来的那一张卡 —— 于是 spec 通道只能出柱状（DAT3），这类画面整条通道做不出来。
//
// copy = `标签:数值; 标签:数值; …`（与 DAT3 同格式，复用已有的写法习惯，不引入第二套）
// label = `标题 | 高点文案 | 低点文案`（后两段可缺省，缺省「高点」「低点」）——
//   用 `|` 分隔而不是新开字段：`label` 本来就是「这一屏怎么称呼」的槽位，
//   峰谷文案属于同一件事（怎么称呼图上那两个点）。
registerCard({
  id: 'DAT6',
  title: '折线 + 峰谷标注',
  intent: {
    use: '一条趋势折线 + 峰谷 callout 标注 + 均值虚线；财经/增长叙事的主力图。',
    notUse: '少于 3 个数据点的段（画不出趋势，退化成标题卡）；离散类目对比段（柱状用 DAT3）；表盘读数段（用 DAT1）。',
    needs: '3–12 组「标签:数值」copy + label「标题|高点文案|低点文案」（后两段可缺省）。',
    tags: ['时间线', '图表', '数据网格'],
  },
  energy: '中',
  duration: { min: 3, max: 6 },
  assets: [],
  generate: (ctx) => {
    const rows = ctx.copy.split(/[；;\n]/).map((line) => line.trim()).filter(Boolean).slice(0, 12)
      .map((pair) => {
        const sep = pair.lastIndexOf(':') >= 0 ? pair.lastIndexOf(':') : pair.lastIndexOf('：')
        return sep > 0
          ? { k: pair.slice(0, sep).trim(), v: Number(pair.slice(sep + 1).replace(/[^\d.-]/g, '')) }
          : { k: pair, v: Number.NaN }
      })
      .filter((row) => Number.isFinite(row.v))
    // 少于 3 点画不出趋势（两点只有一条直线，标不出峰谷）—— 退化成占位文案而不是硬画。
    const [rawTitle, rawHigh, rawLow] = ctx.label.split('|').map((part) => part.trim())
    const chartBox = { x: 50, y: 57, w: 82, h: 50 }
    const start = ctx.startFrame + 6
    const dur = Math.max(12, ctx.durationInFrames - 12)
    const base: Record<string, unknown>[] = [
      { id: `${ctx.segmentId}-bg`, type: 'shape', shape: 'rect', color: '#0B0D10',
        box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
      { id: `${ctx.segmentId}-title`, type: 'textCard', variant: 'subtitle', text: rawTitle ?? ctx.label,
        color: '#8fa3c4', box: { x: 50, y: 13, w: 60, h: 6 }, startFrame: ctx.startFrame, durationInFrames: ctx.durationInFrames, fadeFrames: 0 },
    ]
    if (rows.length < 3) {
      return [...base, {
        id: `${ctx.segmentId}-fallback`, type: 'textCard', variant: 'title', text: rawTitle ?? ctx.label,
        box: { x: 50, y: 52, w: 76, h: 26 }, startFrame: start, durationInFrames: dur, fadeFrames: 0,
      }]
    }
    const values = rows.map((row) => row.v)
    // 与 Chart.tsx 的 axisMax 同一口算（Math.max(...values,0) * 1.08）—— 差一点引线就指偏。
    const axisMax = Math.max(...values, 0) * 1.08
    const peak = Math.max(...values)
    const trough = Math.min(...values)
    const peakIndex = values.indexOf(peak)
    const troughIndex = values.indexOf(trough)
    const mean = values.reduce((acc, v) => acc + v, 0) / values.length

    const tracks: Record<string, unknown>[] = [
      ...base,
      {
        id: `${ctx.segmentId}-chart`, type: 'chart', variant: 'line',
        labels: rows.map((row) => row.k), values,
        color: ctx.accentColor, box: chartBox,
        startFrame: start, durationInFrames: dur, fadeFrames: 0,
        ...(ctx.dataSource === undefined ? {} : { dataSource: ctx.dataSource }),
      },
    ]

    // 长期均值虚线：从绘图区左沿拉到右沿，右侧留一个「均值」小字。
    // 只在峰谷确实分开时画（全平的序列，「均值线」和曲线重合，画了等于没画）。
    if (peak > trough) {
      const plot = chartPlotFor(false)
      const meanY = chartValueY(mean / axisMax, chartBox, false)
      const insetX = (chartBox.w * plot.left) / 100
      const insetRight = (chartBox.w * plot.right) / 100
      tracks.push(
        { id: `${ctx.segmentId}-mean-line`, type: 'shape', shape: 'line',
          color: 'rgba(214,245,227,0.42)', stroke: 'rgba(214,245,227,0.42)', strokeWidthPx: 2,
          dash: [8, 7],
          box: { x: chartBox.x - insetX / 2 + insetRight / 2, y: meanY, w: chartBox.w - insetX - insetRight, h: 0.3 },
          startFrame: start + 10, durationInFrames: Math.max(10, dur - 10), fadeFrames: 0 },
        { id: `${ctx.segmentId}-mean-label`, type: 'textCard', variant: 'subtitle', text: '均值',
          color: 'rgba(214,245,227,0.72)', box: { x: chartBox.x + chartBox.w / 2 - insetRight / 2, y: meanY - 2.6, w: 12, h: 4 },
          startFrame: start + 10, durationInFrames: Math.max(10, dur - 10), fadeFrames: 0 },
      )
    }

    // 峰谷标注：callout 的 anchor 是**画布百分比**，必须走 chartPointOnCanvas
    //（绘图区内百分比 → 盒子 → 画布，差一段就是引线指着空白处）。
    const peakPoint = chartPointOnCanvas(peakIndex, values.length, peak / axisMax, chartBox, false)
    const troughPoint = chartPointOnCanvas(troughIndex, values.length, trough / axisMax, chartBox, false)
    if (peak > trough) {
      // 标签盒必须给（callout 契约要求），且**夹在画布内**：峰谷点可能在最左/最右、
      // 或贴近上下沿，标签按点直放会半个飘出画。—— 高点上浮、低点下沉，避免压住曲线。
      const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
      tracks.push(
        { id: `${ctx.segmentId}-peak`, type: 'callout', anchor: peakPoint,
          text: `${rawHigh ?? '高点'} ${String(Math.round(peak * 100) / 100)}`,
          line: 'elbow', color: ctx.accentColor,
          box: { x: clamp(peakPoint.x, 16, 84), y: clamp(peakPoint.y - 7, 12, 84), w: 26, h: 7 },
          startFrame: start + 14, durationInFrames: Math.max(10, dur - 14), fadeFrames: 0 },
        { id: `${ctx.segmentId}-trough`, type: 'callout', anchor: troughPoint,
          text: `${rawLow ?? '低点'} ${String(Math.round(trough * 100) / 100)}`,
          line: 'elbow', color: ctx.accentColor,
          box: { x: clamp(troughPoint.x, 16, 84), y: clamp(troughPoint.y + 7, 16, 88), w: 26, h: 7 },
          startFrame: start + 18, durationInFrames: Math.max(10, dur - 18), fadeFrames: 0 },
      )
    }
    return tracks
  },
})

// ── DAT7 · beat-race（节拍赛跑）──────────────────────────────────────────────
// 两条节拍带：A 常速刻度均匀铺，B 以 periodB 错拍起跑；两者同帧即「重合」
// （t = lcm(periodA, periodB) 的整数倍）。前 alignAt 个重合点出竖线高亮 +
// 逐次读出（`重合 n/alignAt`）——读出文本含 alignAt，改参数产物必变
// （反变异 4）。复用边界：只做「两相位错拍 → 偶发重合」，不模拟物理加减速。
// 卡参数走 D5 data 通道（periodA / periodB / alignAt），不 parse copy。
/** CV-494 批 3a：DAT7 参数缺省（单一事实源，同 ORB1_DEFAULTS 口径）。 */
export const DAT7_DEFAULTS = {
  periodA: 1.2,
  periodB: 0.9,
  alignAt: 2,
} as const

registerCard({
  id: 'DAT7',
  title: '节拍赛跑',
  intent: {
    use: '两条周期节拍带的错拍重合演示（物理/数学节奏概念），重合点竖线高亮 + 逐次读出。',
    notUse: '常规数据展示段（它是概念演示不是信息卡，读不出业务数值）；需要精确读数的段；无周期语义的普通图文段。',
    needs: 'copy 可空（底部注释行）；参数走 data 通道（periodA/periodB/alignAt）；零素材。',
    tags: ['图形', '铺垫', '流程'],
  },
  energy: '低',
  duration: { min: 3, max: 6 },
  assets: [],
  dataKeys: ['periodA', 'periodB', 'alignAt'],
  generate: (ctx) => {
    const tid = (part: string): string => `${ctx.segmentId}-${part}`
    const data = ctx.data
    const periodA = readDataNum(data, 'periodA', DAT7_DEFAULTS.periodA, 0.2, 10)
    const periodB = readDataNum(data, 'periodB', DAT7_DEFAULTS.periodB, 0.2, 10)
    const alignAt = Math.round(readDataNum(data, 'alignAt', DAT7_DEFAULTS.alignAt, 0, 12))
    const fps = ctx.fps ?? 30
    const dur = Math.max(1, Math.round(ctx.durationInFrames))
    const fA = Math.max(2, Math.round(periodA * fps))
    const fB = Math.max(2, Math.round(periodB * fps))
    // 时间轴映射：t ∈ [0, dur] → 带上 x ∈ [8, 92]（%）。
    const xAt = (t: number): number => +(8 + (Math.min(dur, Math.max(0, t)) / dur) * 84).toFixed(2)
    const gcd = (x: number, y: number): number => (y === 0 ? x : gcd(y, x % y))
    const alignStep = Math.round((fA * fB) / gcd(fA, fB))
    const alignTimes: number[] = []
    for (let t = 0; t < dur && alignTimes.length < Math.max(0, alignAt); t += alignStep) alignTimes.push(t)

    const tracks: Record<string, unknown>[] = [
      { id: tid('bg'), type: 'shape', shape: 'rect', color: '#faf7f2', box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: ctx.startFrame, durationInFrames: dur, fadeFrames: 0 },
      { id: tid('label'), type: 'textCard', variant: 'subtitle', text: ctx.label, box: { x: 50, y: 9, w: 64, h: 6 }, background: 'transparent', color: '#7c2d12', anim: 'fadeUp', startFrame: ctx.startFrame, durationInFrames: dur, fadeFrames: 4 },
      { id: tid('band-a'), type: 'shape', shape: 'rect', color: '#e7ddd0', box: { x: 50, y: 38, w: 84, h: 1.6 }, startFrame: ctx.startFrame, durationInFrames: dur, fadeFrames: 8 },
      { id: tid('band-b'), type: 'shape', shape: 'rect', color: '#e7ddd0', box: { x: 50, y: 62, w: 84, h: 1.6 }, startFrame: ctx.startFrame, durationInFrames: dur, fadeFrames: 8 },
    ]

    // 节拍刻度：每个刻度一轨（各自 x 位置），opacity 两段脉冲（升 → 降）；
    // 段外保持首段值 0.3 ⇒ 刻度常显微弱、打拍时亮起（fadeFrames 置 0，避免与
    // 入场淡入叠乘产生歧义）。
    const ticks = (idPrefix: string, y: number, times: number[], color: string): Record<string, unknown>[] =>
      times.map((t, i) => {
        const up = Math.max(0, t - 4)
        const down = Math.min(dur, t + 8)
        return {
          id: `${idPrefix}-${i}`,
          type: 'shape',
          shape: 'circle',
          color,
          box: { x: xAt(t), y, w: 2.4, h: 4.2 },
          animate: [
            { from: { opacity: 0.3 }, to: { opacity: 1 }, startFrame: up, durationInFrames: Math.max(1, t - up), easing: 'linear' },
            ...(down > t
              ? [{ from: { opacity: 1 }, to: { opacity: 0.3 }, startFrame: t, durationInFrames: down - t, easing: 'linear' }]
              : []),
          ],
          startFrame: ctx.startFrame,
          durationInFrames: dur,
          fadeFrames: 0,
        }
      })
    const aTimes: number[] = []
    for (let t = 0; t < dur; t += fA) aTimes.push(t)
    const bTimes: number[] = []
    for (let t = Math.round(fB / 2); t < dur; t += fB) bTimes.push(t)
    tracks.push(...ticks(tid('tick-a'), 38, aTimes, '#a0522d'))
    tracks.push(...ticks(tid('tick-b'), 62, bTimes, '#8a8178'))

    // 重合高亮：竖线 + 逐次读出（读出含 alignAt —— 反变异 4「产物必须变」的锚点）。
    // 锚点夹回画布内：读出轨 w=22 ⇒ x ∈ [12, 89]；竖线 w=0.7 ⇒ x ∈ [1, 99]。
    alignTimes.forEach((t, i) => {
      const rawX = xAt(t)
      const readX = Math.min(89, Math.max(12, rawX))
      const railX = Math.min(99, Math.max(1, rawX))
      const riseStart = Math.max(0, t - 6)
      tracks.push({
        id: tid(`align${i + 1}`),
        type: 'shape',
        shape: 'rect',
        color: '#c2410c',
        box: { x: railX, y: 50, w: 0.7, h: 27 },
        animate: [{ from: { opacity: 0 }, to: { opacity: 1 }, startFrame: riseStart, durationInFrames: Math.max(4, Math.min(dur, t + 14) - riseStart), easing: 'easeOutCubic' }],
        startFrame: ctx.startFrame,
        durationInFrames: dur,
        fadeFrames: 4,
      })
      tracks.push({
        id: tid(`read${i + 1}`),
        type: 'textCard',
        // 读数走 subtitle 不走 dataCard：dataCard 不吃 background（自带深蓝底），
        // 深橙字压深底真机近不可读（CV-473 验收截图实证）；本卡底是浅色 #faf7f2，
        // 透明底 + 深橙字直接可读。
        variant: 'subtitle',
        text: `重合 ${i + 1}/${alignAt}`,
        box: { x: readX, y: 76, w: 22, h: 6 },
        background: 'transparent',
        color: '#c2410c',
        anim: 'fadeUp',
        startFrame: ctx.startFrame + t,
        durationInFrames: Math.max(8, dur - t),
        fadeFrames: 4,
      })
    })

    if (ctx.copy.trim() !== '') {
      tracks.push({ id: tid('cap'), type: 'textCard', variant: 'subtitle', text: ctx.copy, box: { x: 50, y: 92, w: 84, h: 6 }, background: 'transparent', color: '#6b4423', startFrame: ctx.startFrame, durationInFrames: dur, fadeFrames: 8 })
    }
    return tracks
  },
})
