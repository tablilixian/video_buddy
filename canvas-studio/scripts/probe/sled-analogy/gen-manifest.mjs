#!/usr/bin/env node
/**
 * 雪橇阻力实验 · 双面板参数化对比 —— manifest 复刻实验（ANA1 卡生成器原型）。
 *
 * 目的：验证现有 manifest 轨契约能表达到网页效果的哪一步，缺口用什么手铺近似。
 * 网页正本：sled-friction-experiment.html（用户自有材料，2026-11-30）。
 *
 * 本文件 = 「卡 generate 的本质」原型：参数 → 轨组的纯函数。正式的 ANA1 卡
 * 就是把这个生成器搬进 registerCard，data 通道换掉这里的硬编码参数。
 *
 * 运行：node scripts/probe/sled-analogy/gen-manifest.mjs [--out <path>]
 * 产物：manifest JSON（同时打印轨数 / animate 段数 / 字节数统计）。
 */

const FPS = 30
const DUR = 540 // 18s = 2 个拉行趟（网页 9s/趟），验证「到尽头瞬回起点」的循环手铺
const TRIP = 270 // 网页 haul 动画 9s 一趟

// ── 拉行 keyframes（趟内，[帧比例, 累计位移 画布%]）──
// 网页 haulDry：走走停停（0→5→停→14→停→25→停→33px / 460px 面板 ≈ 7.2% 面板宽 ≈ 3.6% 画布宽）
const DRY_KEYS = [[0, 0], [0.18, 0.7], [0.26, 0.7], [0.44, 1.7], [0.52, 1.7], [0.72, 2.9], [0.8, 2.9], [1, 3.6]]
// 网页 haulWet：匀速平滑 54px ≈ 11.7% 面板 ≈ 5.9% 画布
const WET_KEYS = [[0, 0], [1, 5.9]]

/** 一趟的逐段 keyframes → animate 段序列（趟间「瞬回起点」= 回落段 + 重启）。段窗 clamp 在轨长内。 */
function haulSegments(baseX, keys, trip = TRIP, trips = 2, total = DUR) {
  const segs = []
  for (let t = 0; t < trips; t++) {
    const tripStart = t * trip
    if (tripStart >= total) break
    for (let i = 0; i < keys.length - 1; i++) {
      const f0 = tripStart + Math.round(keys[i][0] * trip)
      const f1 = tripStart + Math.round(keys[i + 1][0] * trip)
      if (f0 >= total) break
      const x0 = baseX + keys[i][1]
      const x1 = baseX + keys[i + 1][1]
      const dur = Math.min(f1, total) - f0
      if (dur <= 0) continue
      segs.push({ from: { x: x0 }, to: { x: x1 }, startFrame: f0, durationInFrames: dur, easing: 'linear' })
    }
    // 网页语义：到尽头「瞬间回到起点」下一趟 —— 1 帧回落段（Wet 匀速趟同理）
    const endX = baseX + keys[keys.length - 1][1]
    if (t < trips - 1 && tripStart + trip <= total) {
      segs.push({ from: { x: endX }, to: { x: baseX }, startFrame: tripStart + trip - 1, durationInFrames: 1, easing: 'linear' })
    }
  }
  return segs
}

/** 往复摆动手铺：period 一循环，from↔to 交替，phase 为错相起始帧（小人错相位）。段窗 clamp 在轨长内。 */
function swingSegments(fromDeg, toDeg, total = DUR, period = 54, phase = 0) {
  const segs = []
  const half = period / 2
  let f = phase
  let cur = fromDeg
  while (f < total) {
    const next = cur === fromDeg ? toDeg : fromDeg
    const dur = Math.min(half, total - f)
    if (dur <= 0) break
    segs.push({ from: { rotation: cur }, to: { rotation: next }, startFrame: f, durationInFrames: dur, easing: 'easeInOut' })
    cur = next
    f += half
  }
  return segs.filter((s) => s.startFrame < total)
}

/** 垂直颠簸（承重下沉）手铺：围绕 box 基线 y 小幅往复。
 *  ⚠ 契约语义：shape 轨 animate 一旦声明 y 就整体覆盖 box 落点 —— 不写 y:0（= 画布顶），必须以 box 基线为轴。 */
function sinkSegments(baseY, amp = 0.15, total = DUR, period = 54, phase = 0) {
  const segs = swingSegments(baseY - amp, baseY + amp, total, period, phase).map((s) => ({
    from: { y: s.from.rotation }, to: { y: s.to.rotation },
    startFrame: s.startFrame, durationInFrames: s.durationInFrames, easing: s.easing,
  }))
  return segs
}

/** 拉行 + 摆动合并：x 段与 rotation 段不同维度，animate 数组叠加共存。 */
function mergeSegments(...groups) {
  return groups.flat()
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

/** 静态透明度无合法声明位（顶层/transform 均 契约外）—— 用 animate from=to 段表达。 */
function withOpacity(extra, opacity) {
  if (opacity === undefined) return extra
  const seg = { from: { opacity }, to: { opacity }, startFrame: 0, durationInFrames: 1, easing: 'linear' }
  return { ...extra, animate: [...(extra.animate ?? []), seg] }
}

function text(id, variant, textValue, box, extra = {}) {
  return track({ id, type: 'textCard', variant, text: textValue, box, fadeFrames: 6, ...extra })
}

/** 一个拉车小人（6 轨：头/躯干/双臂/双腿），肢体 pivot 端点旋转 + 整体拉行。 */
function figure(prefix, x, groundY, color, phase, haulKeys, haulTrip) {
  const haul = haulSegments(x, haulKeys, haulTrip)
  const limb = (name, lx, ly, w, h, pivot, fromDeg, toDeg) => shape(
    'rect', color,
    { x: lx, y: ly, w, h },
    { radius: 2, pivot },
    mergeSegments(haul, swingSegments(fromDeg, toDeg, DUR, 54, phase)),
  )
  return [
    shape('circle', color, { x, y: groundY - 8.5, w: 2.2, h: 3.8 }, {}, haul),
    limb(`${prefix}-body`, x, groundY - 3.5, 1, 7, { x: 50, y: 100 }, -4, 5),
    limb(`${prefix}-armF`, x + 1.6, groundY - 4.5, 0.7, 5.5, { x: 50, y: 0 }, -16, 18),
    limb(`${prefix}-armB`, x - 1.6, groundY - 4.5, 0.7, 5.5, { x: 50, y: 0 }, 16, -18),
    limb(`${prefix}-legF`, x + 0.9, groundY + 1.5, 0.7, 5, { x: 50, y: 0 }, -10, 12),
    limb(`${prefix}-legB`, x - 0.9, groundY + 1.5, 0.7, 5, { x: 50, y: 0 }, 10, -12),
  ]
}

/** 一个面板（同构场景，参数不同 —— ANA1 双面板的左右实例）。 */
function panel(side, cfg) {
  const { x0, stoneX, figXs, heapX, heapW, heapH, arrowX, particleX, colors, keys, sinkAmp, bridge, caption } = cfg
  const { main, soft, stoneTop, stoneFront, stoneSide, rope } = colors
  const groundY = 47
  const haul = (bx) => haulSegments(bx, keys)
  const tracks = [
    shape('rect', '#19302d', { x: x0 + 23, y: 52, w: 46, h: 66 }, { radius: 14 }),
    text(`${side}-h2`, 'title', cfg.title, { x: x0 + 22, y: 28, w: 24, h: 9 }, { color: main, plate: 'none' }),
    text(`${side}-lead`, 'subtitle', cfg.lead, { x: x0 + 22, y: 35, w: 24, h: 4.5 }, { color: '#93ada5' }),
    // 地面线
    shape('line', soft, { x: x0 + 23, y: groundY, w: 42, h: 0.2 }, { stroke: soft, strokeWidthPx: 2.5 }),
    // 前方堆沙（干沙大 / 湿沙小）
    withOpacity(shape('triangle', soft, { x: heapX, y: groundY - heapH / 2 - 0.4, w: heapW, h: heapH }, {}), 0.92),
    // 石块雪橇组（拉行 + 承重下沉：y 以 box 基线为轴往复）
    shape('rect', stoneFront, { x: stoneX, y: groundY - 4.6, w: 7.5, h: 5.5 }, {}, mergeSegments(haul(stoneX), sinkSegments(groundY - 4.6, sinkAmp))),
    shape('triangle', stoneTop, { x: stoneX, y: groundY - 8.6, w: 7.5, h: 4.4 }, {}, mergeSegments(haul(stoneX), sinkSegments(groundY - 8.6, sinkAmp))),
    shape('line', '#f4efe2', { x: stoneX, y: groundY + 0.5, w: 9, h: 0.15 }, { stroke: '#f4efe2', strokeWidthPx: 3 }, mergeSegments(haul(stoneX))),
    // 绳子
    shape('line', rope, { x: stoneX + 11, y: groundY - 3.5, w: figXs[0] - stoneX - 10, h: 0.15 }, { stroke: rope, strokeWidthPx: 2 }, haul(stoneX + 11)),
    // 力箭头（长短表达费力程度；nudge 往复手铺；虚线流动缺 gap-flow，见实验记录）
    shape('arrow', main, { x: arrowX, y: 30, w: cfg.arrowW, h: 3.2 }, {},
      mergeSegments(haulSegments(arrowX, [[0, 0], [0.3, 0.5], [0.5, 0.5], [0.8, 0], [1, 0]], 72, 8, DUR))),
    text(`${side}-cap`, 'subtitle', caption, { x: x0 + 10, y: 56, w: 26, h: 4 }, { color: soft }),
    // 沙粒放大圈（椭圆虚线框）+ 粒子群（dotWave 聚合轨近似网页粒子 jitter/breath）
    shape('circle', 'transparent', { x: particleX + 7, y: 66, w: 18, h: 9 }, { stroke: soft, strokeWidthPx: 1.5, dash: [5, 5] }),
    track({
      id: `${side}-grains`, type: 'dotWave',
      box: { x: particleX + 7, y: 66, w: 17, h: 8 },
      cols: 10, rows: 3, dotPx: 8, color: soft, hotColor: main, glow: false,
    }),
  ]
  // 两个拉车小人
  tracks.push(...figure(`${side}-fig1`, figXs[0], groundY, '#eef5f3', 0, keys, TRIP))
  tracks.push(...figure(`${side}-fig2`, figXs[1], groundY, '#eef5f3', 18, keys, TRIP))
  // 湿沙面板：水桥（path 单次生长 draw 近似「流动连接」—— 虚线流动缺 gap-flow）
  if (bridge) {
    tracks.push(track({
      id: `${side}-bridge`, type: 'shape', shape: 'path', color: '#4aa89d',
      d: 'M 74 66 L 78 64.6 L 82 66.4 L 86 64.8 L 90 66.2 L 94 65',
      strokeWidth: 0.35,
      draw: { to: 1, startFrame: 30, durationInFrames: 90, easing: 'easeInOut' },
    }))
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
      keys: DRY_KEYS, sinkAmp: 0.45, bridge: false,
    }),
    ...panel('wet', {
      x0: 50, stoneX: 62, figXs: [83.5, 88], heapX: 71.5, heapW: 5, heapH: 3.5,
      arrowX: 56, arrowW: 6.5, particleX: 72,
      title: '适量湿沙', lead: '所需拉力降低', caption: '前方更少堆沙',
      colors: { main: '#5fb6dc', soft: '#4aa89d', stoneTop: '#f4e2b8', stoneFront: '#e6cd9e', stoneSide: '#c6a572', rope: '#dfecea' },
      keys: WET_KEYS, sinkAmp: 0.2, bridge: true,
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
  for (const t of manifest.tracks) {
    if (Array.isArray(t.animate)) segs += t.animate.length
    else if (t.animate) segs += 1
  }
  return { tracks: manifest.tracks.length, animateSegments: segs }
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
export { buildManifest, stats }
