#!/usr/bin/env node
/**
 * 雪橇阻力实验 · 双面板参数化对比 —— manifest 复刻实验（ANA1 卡生成器原型）。
 *
 * 网页正本：sled-friction-experiment.html（用户自有材料，2026-11-30）。
 * 本文件 = 「卡 generate 的本质」原型：参数 → 轨组的纯函数。正式的 ANA1 卡
 * 就是把这个生成器搬进 registerCard，data 通道换掉这里的硬编码参数。
 *
 * ## CV-497 重写（用新原语替换手铺近似）
 *
 * 首版（v1，见 docs/plans/雪橇类比演示-复刻实验与能力缺口清单-20261130.md）用
 * animate 段逐帧手铺近似网页的循环/粒子/人物，实测 **56 轨 / 845 段 / 163KB**。
 * 本版把六类手铺全部换成 CV-497 落地的一等原语：
 *
 * | 网页手法 | v1 手铺 | 本版原语 |
 * | --- | --- | --- |
 * | 拉行折线（走走停停 / 匀速） | `haulSegments()` 逐趟逐段复制到每条轨 | `figure.haul:[[帧比例,位移%]]` 内建（小人）+ 轨级 `cycle`（雪橇组/绳/箭头） |
 * | 往复摆动 / 承重下沉 | `swingSegments()` / `sinkSegments()` 手铺 2 趟 × N 循环 | 轨级 `cycle:{periodFrames}`（段序列铺满 `[0,period)`）+ `figure` 内建正弦摆动 |
 * | 小人骨骼（6 轨/人：头/躯干/双臂/双腿） | 细长 rect + `pivot` + rotation 段 | `figure` 聚合轨（一人一轨，pose:'walk' + phaseDelay 错相） |
 * | 沙粒散粒 jitter / 抱团 breath | `dotWave`（格点径向波，语义不符） | `particleField`（scatter/jitter · cluster/breath，count ≤ 300） |
 * | 虚线框静态 / 水桥单次生长 | `path`+`draw` 单次生长（循环流动做不到） | `dash:[dash,gap]` + `dashFlow`（px/帧，纯帧函数流动） |
 * | 静态透明度 | `animate` from=to 1 帧段绕 | `transform:{opacity}`（K2 合法键） |
 *
 * 运行：node scripts/probe/sled-analogy/gen-manifest.mjs [--out <path>]
 * 产物：manifest JSON（同时打印轨数 / animate 段数 / 字节数统计，可与 v1 的 845 段对照）。
 */

const FPS = 30
const DUR = 540 // 18s = 2 个拉行趟（网页 9s/趟）
const TRIP = 270 // 网页 haul 动画 9s 一趟 = 一个 cycle 周期

// ── 拉行 keyframes（趟内，[帧比例, 累计位移 画布%]）──
// 网页 haulDry：走走停停（0→5→停→14→停→25→停→33px / 460px 面板 ≈ 3.6% 画布宽）
const DRY_KEYS = [[0, 0], [0.18, 0.7], [0.26, 0.7], [0.44, 1.7], [0.52, 1.7], [0.72, 2.9], [0.8, 2.9], [1, 3.6]]
// 网页 haulWet：匀速平滑 54px ≈ 5.9% 画布
const WET_KEYS = [[0, 0], [1, 5.9]]

// ── 摆动 / 下沉参数（网页 1.8s 周期 = 54 帧 @30fps）──
const SINK_PERIOD = 54 // 承重下沉周期（帧）
const FIG_PERIOD_SEC = 1.8 // figure 摆动周期（秒）—— 与旧 swingSegments 的 54 帧同口径
const FIG_PHASE_SEC = 0.6 // 两个小人错相位（旧 phase 18 帧 = 0.6s）
const FIG_H = 15 // 小人包围盒高（画布 %，底边 = 地面）
// 包围盒宽：只为容纳 haul 位移的裁剪窗口（AggShell overflow:hidden）。小人始终画在盒中轴，
// 加宽不移动人 —— 湿沙 5.9% 位移 + 半个身位 ≈ 9%，取 20 留余量。
const FIG_W = 20

/**
 * 一趟拉行的 **x 段模板**（铺满 `[0, trip)`，配轨级 `cycle:{periodFrames:trip}` 重放）。
 *
 * 折线各段 + 末帧「瞬回起点」—— 网页到尽头瞬回下一趟。回落段故意与末段窗口重叠
 * （`[trip-1, trip)`）：`animateStateAt` 的维度选段取「窗口含本帧的最后一条」，
 * 数组里后写的回落段胜出 ⇒ 旧 v1 的 1 帧硬切语义逐帧保留。
 */
function haulTemplate(baseX, keys, trip = TRIP) {
  const segs = []
  for (let i = 0; i < keys.length - 1; i++) {
    const f0 = Math.round(keys[i][0] * trip)
    const f1 = Math.round(keys[i + 1][0] * trip)
    if (f1 <= f0) continue
    segs.push({
      from: { x: baseX + keys[i][1] },
      to: { x: baseX + keys[i + 1][1] },
      startFrame: f0,
      durationInFrames: f1 - f0,
      easing: 'linear',
    })
  }
  segs.push({
    from: { x: baseX + keys[keys.length - 1][1] },
    to: { x: baseX },
    startFrame: trip - 1,
    durationInFrames: 1,
    easing: 'linear',
  })
  return segs
}

/**
 * 往复**周期模板**（铺满 `[0, period)`，每段显式 `startFrame`）—— 旧 `swingSegments()`
 * 手铺整条轨的 N 个循环，现在是「一个周期 + 轨级 cycle 取模重放」。
 * `dim` = 'rotation'（摆动）/ 'y'（承重下沉，⚠ 必须以 box 基线为轴：声明 y 即覆盖 box 落点）。
 */
function cycleTemplate(dim, from, to, period = SINK_PERIOD, easing = 'easeInOut') {
  const half = Math.round(period / 2)
  const segs = []
  let f = 0
  let cur = from
  while (f < period) {
    const next = cur === from ? to : from
    const dur = Math.min(half, period - f)
    if (dur <= 0) break
    segs.push({ from: { [dim]: cur }, to: { [dim]: next }, startFrame: f, durationInFrames: dur, easing })
    cur = next
    f += dur
  }
  return segs
}

/**
 * 承重下沉（围绕 box 基线 y 的小幅颠簸）在**拉行周期 `span` 内**的段序列。
 *
 * 为什么不是单周期 54：同一轨要同时吃 x（拉行 270 帧周期）与 y（下沉 54 帧周期），
 * 而 `cycle` 是**轨级**单周期 ⇒ 取最小公倍数 270 = 5 × 54，把下沉模板平铺 5 遍进
 * `[0,270)`。`animateStateAt` 按维度选段，x 段与 y 段同数组共存互不干扰。
 */
function sinkTemplate(baseY, amp, span = TRIP, period = SINK_PERIOD) {
  const segs = []
  for (let f = 0; f < span; f += period) {
    const win = Math.min(period, span - f)
    for (const seg of cycleTemplate('y', baseY - amp, baseY + amp, win)) {
      segs.push({ ...seg, startFrame: seg.startFrame + f })
    }
  }
  return segs
}

/**
 * `figure.haul` 需要的**整轨折线**（`[帧比例, 累计位移%][]`）：多趟拼成一条。
 *
 * figure 的 haul 是「轨内比例 → 位移」的折线插值（`figureHaulXPx`），不是段序列 ——
 * 趟间「瞬回起点」在这里 = `trip-1` 帧写末位移、`trip` 帧写起点位移（回落只占 1 帧）；
 * `trip` 帧上「末趟终点 `[1,末值]`」与「次趟起点 `[0,0]`」重合，Map 后写覆盖取起点。
 */
function figureHaulLine(keys, trips = 2, trip = TRIP, total = DUR) {
  const dots = []
  for (let t = 0; t < trips; t++) {
    const base = t * trip
    if (base >= total) break
    for (const [ratio, delta] of keys) {
      dots.push([base + ratio * trip, delta])
    }
    if (t < trips - 1 && base + trip - 1 < total) {
      dots.push([base + trip - 1, keys[keys.length - 1][1]])
    }
  }
  dots.sort((a, b) => a[0] - b[0])
  // 同一帧的两个点（末位移 → 起点位移）保留后者（Map 后写覆盖），回落只占 1 帧。
  const byFrame = new Map()
  for (const [frame, delta] of dots) byFrame.set(frame, delta)
  return [...byFrame.entries()].map(([frame, delta]) => [frame / total, delta])
}

/** 静态透明度 = `transform.opacity`（CV-497 K2）—— 不再用 from=to 的 1 帧 animate 段。 */
function withOpacity(extra, opacity) {
  return opacity === undefined ? extra : { ...extra, transform: { ...(extra.transform ?? {}), opacity } }
}

let trackSeq = 0
function track(fields) {
  trackSeq++
  return {
    id: fields.id ?? `t${trackSeq}`,
    startFrame: 0,
    durationInFrames: DUR,
    fadeFrames: 0,
    ...fields,
  }
}

function shape(shape, color, box, extra = {}, animates = []) {
  const { animate, ...rest } = extra
  const merged = [...(animates ?? []), ...(animate ?? [])]
  return track({
    type: 'shape', shape, color, box,
    ...(merged.length ? { animate: merged } : {}),
    ...rest,
  })
}

function text(id, variant, textValue, box, extra = {}) {
  return track({ id, type: 'textCard', variant, text: textValue, box, fadeFrames: 6, ...extra })
}

/**
 * 一个拉车小人 = **一条 `figure` 轨**（v1 是 6 条 shape 轨：头/躯干/双臂/双腿 + pivot 手铺）。
 * 摆动 = 参数化正弦（pose:'walk' + periodSec + phaseDelay 错相），拉行 = `haul` 折线内建。
 */
function figureTrack(id, x, groundY, color, phaseDelay, haul, swingAmp) {
  return track({
    id, type: 'figure', color,
    pose: 'walk',
    swingAmp,
    periodSec: FIG_PERIOD_SEC,
    phaseDelay,
    haul,
    box: { x, y: groundY - FIG_H / 2, w: FIG_W, h: FIG_H },
  })
}

/**
 * 沙粒层 = **一条 `particleField` 轨**（v1 用 dotWave 近似 —— 格点径向波，语义不符）。
 * 干沙 = scatter + jitter（散粒独立游走）；湿沙 = cluster + breath（抱团呼吸）。
 * 逐粒相位由 `hash(seed + index)` 派生，零随机源 ⇒ 同 manifest 两次渲染逐帧一致。
 */
function particleTrack(id, box, color, cfg) {
  return track({
    id, type: 'particleField', box, color,
    count: cfg.count,
    distribution: cfg.distribution,
    motion: cfg.motion,
    dotPx: cfg.dotPx ?? 6,
    periodSec: cfg.periodSec ?? 1.4,
    ...(cfg.motion === 'jitter' ? { jitterAmp: cfg.jitterAmp ?? 1.4 } : { breathAmp: cfg.breathAmp ?? 0.16 }),
    glow: false,
  })
}

/** 一个面板（同构场景，参数不同 —— ANA1 双面板的左右实例）。 */
function panel(side, cfg) {
  const { x0, stoneX, figXs, heapX, heapW, heapH, arrowX, arrowW, particleX, colors, keys, sinkAmp, bridge, caption } = cfg
  const { main, soft, stoneTop, stoneFront, stoneSide, rope } = colors
  const groundY = 47
  // 拉行/下沉共用一个 270 帧周期模板（轨级 cycle 重放 2 趟）
  const haul = (bx) => haulTemplate(bx, keys)
  const sink = (baseY) => sinkTemplate(baseY, sinkAmp)
  const tracks = [
    shape('rect', '#19302d', { x: x0 + 23, y: 52, w: 46, h: 66 }, { radius: 14 }),
    text(`${side}-h2`, 'title', cfg.title, { x: x0 + 22, y: 28, w: 24, h: 9 }, { color: main, plate: 'none' }),
    text(`${side}-lead`, 'subtitle', cfg.lead, { x: x0 + 22, y: 35, w: 24, h: 4.5 }, { color: '#93ada5' }),
    // 地面线
    shape('line', soft, { x: x0 + 23, y: groundY, w: 42, h: 0.2 }, { stroke: soft, strokeWidthPx: 2.5 }),
    // 前方堆沙（干沙大 / 湿沙小）—— 静态半透明走 transform.opacity
    withOpacity(shape('triangle', soft, { x: heapX, y: groundY - heapH / 2 - 0.4, w: heapW, h: heapH }, {}), 0.92),
    // 石块雪橇组：x = 拉行周期模板，y = 承重下沉模板（同数组、按维度各自选段）
    {
      ...shape('rect', stoneFront, { x: stoneX, y: groundY - 4.6, w: 7.5, h: 5.5 }, {}, [...haul(stoneX), ...sink(groundY - 4.6)]),
      cycle: { periodFrames: TRIP },
    },
    {
      ...shape('triangle', stoneTop, { x: stoneX, y: groundY - 8.6, w: 7.5, h: 4.4 }, {}, [...haul(stoneX), ...sink(groundY - 8.6)]),
      cycle: { periodFrames: TRIP },
    },
    {
      ...shape('line', '#f4efe2', { x: stoneX, y: groundY + 0.5, w: 9, h: 0.15 }, { stroke: '#f4efe2', strokeWidthPx: 3 }, haul(stoneX)),
      cycle: { periodFrames: TRIP },
    },
    // 绳子（随雪橇组拉行，长度按原位姿固定）
    {
      ...shape('line', rope, { x: stoneX + 11, y: groundY - 3.5, w: figXs[0] - stoneX - 10, h: 0.15 }, { stroke: rope, strokeWidthPx: 2 }, haul(stoneX + 11)),
      cycle: { periodFrames: TRIP },
    },
    // 力箭头（长短表达费力程度）：往复 nudge 走 72 帧周期模板
    {
      ...shape('arrow', main, { x: arrowX, y: 30, w: arrowW, h: 3.2 }, {},
        haulTemplate(arrowX, [[0, 0], [0.3, 0.5], [0.5, 0.5], [0.8, 0], [1, 0]], 72)),
      cycle: { periodFrames: 72 },
    },
    // ⚠️ dashFlow 只在 dash 已声明的 rect/circle/line 上生效；`arrow` 是**多边形**分支，
    // 不吃 dash/dashFlow（Shape.tsx 的 polygon 路径只画实心 polygon）。故力箭头保持实心
    // （与网页一致），流动感交给虚线元素（粒子圈 / 水桥）。
    text(`${side}-cap`, 'subtitle', caption, { x: x0 + 10, y: 56, w: 26, h: 4 }, { color: soft }),
    // 沙粒放大圈（椭圆虚线框，dashFlow 让虚线圈缓缓流动）+ 粒子群（particleField 两态）
    shape('circle', 'transparent', { x: particleX + 7, y: 66, w: 18, h: 9 },
      { stroke: soft, strokeWidthPx: 1.5, dash: [5, 5], dashFlow: 0.55 }),
    particleTrack(`${side}-grains`, { x: particleX + 7, y: 66, w: 17, h: 8 }, soft, cfg.particles),
  ]
  // 两个拉车小人（一人一轨，phaseDelay 错开用力节奏；haul 折线内建整组拉行）
  const haulLine = figureHaulLine(keys)
  tracks.push(figureTrack(`${side}-fig1`, figXs[0], groundY, '#eef5f3', 0, haulLine, cfg.swingAmp))
  tracks.push(figureTrack(`${side}-fig2`, figXs[1], groundY, '#eef5f3', FIG_PHASE_SEC, haulLine, cfg.swingAmp))
  // 湿沙面板：水桥 = 虚线 + dashFlow 的**持续流动**（v1 是 path 单次生长，流动不可循环）
  if (bridge) {
    tracks.push(shape('line', '#4aa89d', { x: 84.5, y: 65.5, w: 20, h: 0.15 },
      { stroke: '#4aa89d', strokeWidthPx: 3, dash: [6, 4], dashFlow: -1.5 }))
  }
  return tracks
}

function buildManifest() {
  const tracks = [
    // 背景（渐变 + 网格点阵底纹）
    shape('gradient', '#162b28', { x: 50, y: 50, w: 100, h: 100 }, { gradientType: 'linear' }),
    withOpacity(shape('dotGrid', '#ffffff', { x: 50, y: 50, w: 100, h: 100 }, { dotSpacing: 38, dotRadius: 1 }), 0.35),
    // 标题层（文字只做标注 —— 主视觉交给双面板动画）
    text('h1', 'title', '不是把石头变轻，而是减少阻力', { x: 50, y: 9, w: 70, h: 11 }, { color: '#f2ede0', plate: 'none' }),
    text('sub', 'subtitle', '雪橇实验：适量水让沙粒连接，减少前方堆沙（以埃及金字塔为例）', { x: 50, y: 17.5, w: 62, h: 4.5 }, { color: '#93ada5' }),
    text('quote', 'subtitle', '水把沙粒连接起来，减少雪橇前方堆起的沙。（依据：阿姆斯特丹大学，2014）', { x: 50, y: 92, w: 76, h: 5 }, { color: '#6d8a83' }),
    ...panel('dry', {
      x0: 4, stoneX: 18, figXs: [39.5, 44], heapX: 27.5, heapW: 9, heapH: 6,
      arrowX: 11, arrowW: 10, particleX: 26,
      title: '干沙', lead: '推开沙子也要用力', caption: '雪橇前方堆沙',
      colors: { main: '#dcb168', soft: '#c9a468', stoneTop: '#f4e2b8', stoneFront: '#e6cd9e', stoneSide: '#c6a572', rope: '#cdb183' },
      keys: DRY_KEYS, sinkAmp: 0.45, swingAmp: 17, bridge: false,
      // 干沙：散粒独立抖动（scatter × jitter）
      particles: { count: 110, distribution: 'scatter', motion: 'jitter', dotPx: 6, periodSec: 1.4, jitterAmp: 1.6 },
    }),
    ...panel('wet', {
      x0: 50, stoneX: 62, figXs: [83.5, 88], heapX: 71.5, heapW: 5, heapH: 3.5,
      arrowX: 56, arrowW: 6.5, particleX: 72,
      title: '适量湿沙', lead: '所需拉力降低', caption: '前方更少堆沙',
      colors: { main: '#5fb6dc', soft: '#4aa89d', stoneTop: '#f4e2b8', stoneFront: '#e6cd9e', stoneSide: '#c6a572', rope: '#dfecea' },
      keys: WET_KEYS, sinkAmp: 0.2, swingAmp: 12, bridge: true,
      // 湿沙：抱团呼吸（cluster × breath）
      particles: { count: 80, distribution: 'cluster', motion: 'breath', dotPx: 6, periodSec: 1.6, breathAmp: 0.2 },
    }),
  ]
  return {
    id: 'sled-friction-analogy',
    meta: {
      title: 'sled-friction-analogy',
      width: 1920, height: 1080, fps: FPS,
      durationInFrames: DUR,
      backgroundColor: '#0d1e1c',
    },
    tracks,
  }
}

function stats(manifest) {
  let segs = 0
  let cycles = 0
  const kinds = {}
  for (const t of manifest.tracks) {
    if (Array.isArray(t.animate)) segs += t.animate.length
    else if (t.animate) segs += 1
    if (t.cycle) cycles += 1
    kinds[t.type] = (kinds[t.type] ?? 0) + 1
  }
  return { tracks: manifest.tracks.length, animateSegments: segs, cycleTracks: cycles, kinds }
}

const outIdx = process.argv.indexOf('--out')
const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : '/tmp/cs-sled-analogy/manifest.json'
const manifest = buildManifest()
const json = JSON.stringify(manifest, null, 1)
if (process.argv[1] && process.argv[1].endsWith('gen-manifest.mjs')) {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  mkdirSync(outPath.slice(0, outPath.lastIndexOf('/')), { recursive: true })
  writeFileSync(outPath, json)
  console.log(`✅ manifest → ${outPath}`)
  console.log(stats(manifest), `${(json.length / 1024).toFixed(0)}KB`)
}
export { buildManifest, stats, haulTemplate, cycleTemplate, figureHaulLine }
