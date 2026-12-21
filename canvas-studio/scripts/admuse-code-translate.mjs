#!/usr/bin/env node
/**
 * Admuse 原生代码视频资产 → VideoBuddy web-native 逐镜页面：翻译器。
 *
 * 做什么：读 Admuse 的**声明式页面资产**（`const PAGECFG = {...}`，由它自带的 `page.js` 引擎驱动），
 * 把「图层 + keys 时间轴 + 状态机」翻译成我们 web-native 路线能直接跑的格式：
 *
 *   Admuse 资产                                  →  VideoBuddy web-native 格式
 *   ---------------------------------------------    ------------------------------------------------
 *   `window.DEMO{width,height,fps,duration}`      →  `body[data-canvas][data-shot-seconds]`
 *   `page.js` 的 layers[]（solid/text/marquee/...）→  静态 DOM + CSS 规则（`.layer.lN`）
 *   `keys([[t,v],...])` / `steps([[t,s],...])`    →  `@keyframes`（构建期采样 + 折线简化）
 *   `renderAt(t)` 里的逐帧赋值                     →  `animation: ... <duration>s linear both`
 *   `from/to` 可见窗口                             →  `@keyframes lN-vis` + `step-end`
 *   `paintText` 的 solid/outline/hatch 状态        →  同一文字的多个状态副本 + 各自可见窗口
 *   `cfg.color` 等硬编码色                          →  `:root { --src-N: #hex }`（单点改色）
 *   `Heavy` / `HeiB` 字体                           →  `var(--wn-font-display)` / `var(--wn-font-body)`
 *   文本内容                                        →  `data-bind="lN">___` + 同名 `data/<name>.json`
 *   `video` / `grade` 图层（bg.mp4 等外部素材）     →  **丢弃**并记入 manifest（无授权素材 / WN-04、WN-09）
 *
 * 不翻译什么：手写 `renderAt(t)` 的过程式页面（`film.js` / 自定义 JS）**不做机械翻译**——
 * 那不是声明式资产，硬翻只会得到「能过闸但语义丢失」的假页面。翻译器只处理能证明等价的那一类，
 * 其余在 manifest 与文档里明说。
 *
 * 用法：
 *   node scripts/admuse-code-translate.mjs \
 *     [--admuse <Admuse 仓库根>] [--sample <样例目录（相对 samples/canvas 或绝对路径）>] \
 *     [--out <输出目录>] [--name <输出前缀>]
 *
 * 缺省：--admuse = 本仓库同级的 ../Admuse；--sample = vk-261204-1502-6d70；
 *       --out = skills/canvas-studio-creation/references/code-video-templates
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ease, keys as makeKeys, steps as makeSteps } from './code-video/vk-anim.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}

const ADMUSE = resolve(argOf('--admuse', process.env.ADMUSE_DIR ?? join(ROOT, '..', '..', 'Admuse')))
const SAMPLE_ARG = argOf('--sample', 'vk-261204-1502-6d70')
const SAMPLE_DIR = SAMPLE_ARG.includes('/') || SAMPLE_ARG.startsWith('.')
  ? resolve(SAMPLE_ARG)
  : join(ADMUSE, 'admuse-video', 'samples', 'canvas', SAMPLE_ARG, 'code')
const OUT = resolve(argOf('--out', join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-templates')))
const NAME_PREFIX = argOf('--name', '')

const TRANSLATOR_VERSION = '1'

// ── 基础格式化 ────────────────────────────────────────────────────────────────

const fmt = (v, digits = 3) => {
  const n = Number(Number(v).toFixed(digits))
  return Object.is(n, -0) ? '0' : String(n)
}
const pct = (t, duration) => `${fmt(Math.max(0, Math.min(duration, t)) / duration * 100, 3)}%`
const cssTime = (t) => `${fmt(t, 3)}s`

function hexToRgb(hex) {
  const h = String(hex).replace('#', '').trim()
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16))
}

function fontOf(name) {
  if (name === 'HeiB') return { css: 'var(--wn-font-body)', weight: 700 }
  if (name === 'Heavy') return { css: 'var(--wn-font-display)', weight: 900 }
  return { css: 'var(--wn-font-display)', weight: 900 }
}

/** 折线简化（RDP）：把按帧采样的时间轴压成少量关键帧。 */
function simplifyIndices(times, values, tol) {
  const n = values.length
  if (n <= 2) return [...Array(n).keys()]
  const keep = new Array(n).fill(false)
  keep[0] = true
  keep[n - 1] = true
  const stack = [[0, n - 1]]
  while (stack.length > 0) {
    const [a, b] = stack.pop()
    if (b - a < 2) continue
    const ta = times[a]
    const tb = times[b]
    const va = values[a]
    const vb = values[b]
    let maxD = -1
    let idx = -1
    for (let i = a + 1; i < b; i += 1) {
      const u = tb === ta ? 0 : (times[i] - ta) / (tb - ta)
      const interp = va + (vb - va) * u
      const d = Math.abs(values[i] - interp)
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (maxD > tol && idx > a) {
      keep[idx] = true
      stack.push([a, idx], [idx, b])
    }
  }
  return keep.map((k, i) => (k ? i : -1)).filter((i) => i >= 0)
}

function frameTimes(duration, fps) {
  const n = Math.max(1, Math.ceil(duration * fps))
  const times = []
  for (let i = 0; i <= n; i += 1) times.push(Math.min(duration, i / fps))
  if (times[times.length - 1] < duration) times.push(duration)
  return times
}

/** 把一个 t→number 的纯函数按帧采样并简化；常量返回 `{ constant }`。 */
function compileFn(fn, { duration, fps, fallback, tolerance }) {
  if (fn === undefined) return { constant: fallback }
  const times = frameTimes(duration, fps)
  const values = times.map((t) => fn(t))
  if (!values.every(Number.isFinite)) return { constant: fallback }
  const min = Math.min(...values)
  const max = Math.max(...values)
  if (max - min <= tolerance) return { constant: values[0] }
  const idxs = simplifyIndices(times, values, tolerance)
  return { frames: idxs.map((i) => ({ t: times[i], v: values[i] })) }
}

/** 颜色关键帧：按帧采样（带 ease），逐通道简化；返回 `{ frames: [{t, rgb}] }`。 */
function compileColorKeys(list, duration, fps) {
  const k = [...list]
    .sort((a, b) => a[0] - b[0])
    .map(([t, hex, e]) => ({ t, rgb: hexToRgb(hex), e }))
  const at = (t) => {
    if (t <= k[0].t) return k[0].rgb
    if (t >= k[k.length - 1].t) return k[k.length - 1].rgb
    let i = 0
    while (t > k[i + 1].t) i += 1
    const a = k[i]
    const b = k[i + 1]
    const p = (ease[b.e ?? 'inOut'] ?? ease.inOut)((t - a.t) / ((b.t - a.t) || 1e-6))
    return a.rgb.map((v, j) => v + (b.rgb[j] - v) * p)
  }
  const times = frameTimes(duration, fps)
  const points = times.map((t) => at(t))
  const keep = new Set([0, points.length - 1])
  for (let ch = 0; ch < 3; ch += 1) {
    const idxs = simplifyIndices(times, points.map((p) => p[ch]), 2.5)
    for (const i of idxs) keep.add(i)
  }
  return {
    frames: [...keep].sort((a, b) => a - b).map((i) => ({
      t: times[i],
      rgb: points[i].map((v) => Math.round(v)),
    })),
  }
}

/** 组合多路标量成一条 transform 关键帧；全常量时返回 `{ constant }`。 */
function compileTransform(parts, build, { duration, fps }) {
  const compiled = parts.map((p) => compileFn(p.fn, {
    duration, fps, fallback: p.fallback, tolerance: p.tolerance,
  }))
  if (compiled.every((c) => c.constant !== undefined)) {
    return { constant: build(...compiled.map((c) => c.constant)) }
  }
  const timeSet = new Set([0, duration])
  for (const c of compiled) {
    if (c.frames === undefined) continue
    for (const f of c.frames) timeSet.add(Number(f.t.toFixed(4)))
  }
  const times = [...timeSet].sort((a, b) => a - b)
  const frames = times.map((t) => ({
    t,
    value: build(...parts.map((p) => (p.fn === undefined ? p.fallback : p.fn(t)))),
  }))
  return { frames }
}

// ── 页面翻译 ──────────────────────────────────────────────────────────────────

function translatePage(cfg, { sourceRel, sampleId, pageId, name }) {
  const W = cfg.width
  const H = cfg.height
  const duration = Number(Number(cfg.duration).toFixed(3))
  const fps = cfg.fps || 24
  const D = cssTime(duration)

  const palette = new Map()
  const colorVar = (hex) => {
    const key = String(hex ?? '#000000').toLowerCase()
    if (!palette.has(key)) palette.set(key, `--src-${palette.size}`)
    return `var(${palette.get(key)})`
  }

  const data = {}
  const rules = []
  const keyframes = []
  const markup = []
  const dropped = []
  const notes = []

  const layerWindow = (layer) => {
    const from = Math.max(0, layer.from ?? 0)
    const to = Math.min(duration, layer.to ?? duration)
    return { from, to }
  }

  /** 生成可见窗口关键帧（step-end 驱动整条动画，保证离散跳变）。 */
  const visAnimation = (kfName, from, to) => {
    if (to <= from + 1e-6) return { never: true }
    if (from <= 1e-6 && to >= duration - 1e-6) return { kfName: null, anim: null }
    const lines = []
    if (from > 1e-6) {
      lines.push('  0% { visibility: hidden; }')
      lines.push(`  ${pct(from, duration)} { visibility: visible; }`)
    } else {
      lines.push('  0% { visibility: visible; }')
    }
    if (to < duration - 1e-6) {
      lines.push(`  ${pct(to, duration)} { visibility: hidden; }`)
      lines.push('  100% { visibility: hidden; }')
    } else {
      lines.push('  100% { visibility: visible; }')
    }
    keyframes.push(`@keyframes ${kfName} {\n${lines.join('\n')}\n}`)
    return { kfName, anim: `${kfName} ${D} step-end both` }
  }

  const transformKeyframes = (kfName, frames) => {
    keyframes.push(`@keyframes ${kfName} {\n${frames
      .map((f) => `  ${pct(f.t, duration)} { transform: ${f.value}; }`)
      .join('\n')}\n}`)
  }
  const scalarKeyframes = (kfName, prop, frames, unit = '') => {
    keyframes.push(`@keyframes ${kfName} {\n${frames
      .map((f) => `  ${pct(f.t, duration)} { ${prop}: ${fmt(f.v, 4)}${unit}; }`)
      .join('\n')}\n}`)
  }

  const opacityAnim = (kfName, layer, fallback) => {
    const fn = layer.opacityKeys ? makeKeys(layer.opacityKeys) : undefined
    const compiled = compileFn(fn, { duration, fps, fallback, tolerance: 0.002 })
    if (compiled.constant !== undefined) {
      return { css: compiled.constant === 1 ? null : `opacity: ${fmt(compiled.constant, 4)};`, anim: null }
    }
    scalarKeyframes(kfName, 'opacity', compiled.frames)
    return { css: null, anim: `${kfName} ${D} linear both` }
  }

  const stateSegments = (states, defaultStyle) => {
    const list = (states && states.length > 0 ? states : [[0, defaultStyle]])
      .map(([at, style]) => [Math.max(0, Math.min(duration, at)), style])
      .sort((a, b) => a[0] - b[0])
    const eff = (t) => {
      let s = 'solid'
      for (const [at, style] of list) if (t + 1e-9 >= at) s = style
      return s
    }
    const bounds = [...new Set([0, duration, ...list.map(([at]) => at).filter((at) => at > 0 && at < duration)])]
      .sort((a, b) => a - b)
    const segs = []
    for (let i = 0; i < bounds.length - 1; i += 1) {
      const a = bounds[i]
      const b = bounds[i + 1]
      if (b - a < 1e-6) continue
      const style = eff((a + b) / 2)
      const last = segs[segs.length - 1]
      if (last !== undefined && last.style === style && Math.abs(last.b - a) < 1e-6) last.b = b
      else segs.push({ a, b, style })
    }
    return segs
  }

  const textStateCss = (style, layer) => {
    if (style === 'outline') {
      return [
        'color: transparent;',
        '-webkit-text-fill-color: transparent;',
        `-webkit-text-stroke: ${fmt(layer.strokeW ?? 7)}px ${colorVar(layer.stroke ?? layer.color ?? '#ffffff')};`,
        'background-image: none;',
      ].join(' ')
    }
    if (style === 'hatch') {
      return [
        'color: transparent;',
        '-webkit-text-fill-color: transparent;',
        '-webkit-text-stroke: 0px transparent;',
        `background-image: repeating-linear-gradient(45deg, ${colorVar(layer.hatch ?? '#ffffff')} 0 6px, transparent 6px 15px);`,
        'background-clip: text;',
        '-webkit-background-clip: text;',
      ].join(' ')
    }
    const color = colorVar(layer.color ?? '#ffffff')
    return [
      `color: ${color};`,
      `-webkit-text-fill-color: ${color};`,
      '-webkit-text-stroke: 0px transparent;',
      'background-image: none;',
    ].join(' ')
  }

  const translateLayer = (layer, index) => {
    const i = index + 1
    const cls = `l${i}`
    const { from, to } = layerWindow(layer)
    const type = layer.type

    if (type === 'solid') {
      const vis = visAnimation(`${cls}-vis`, from, to)
      if (vis.never) return
      const anims = []
      let bgCss
      if (Array.isArray(layer.colorKeys) && layer.colorKeys.length > 1) {
        const { frames } = compileColorKeys(layer.colorKeys, duration, fps)
        keyframes.push(`@keyframes ${cls}-bg {\n${frames
          .map((f) => `  ${pct(f.t, duration)} { background-color: rgb(${f.rgb.join(', ')}); }`)
          .join('\n')}\n}`)
        anims.push(`${cls}-bg ${D} linear both`)
        bgCss = `background-color: rgb(${frames[0].rgb.join(', ')});`
      } else {
        bgCss = `background-color: ${colorVar(layer.color ?? '#000000')};`
      }
      const op = opacityAnim(`${cls}-op`, layer, layer.opacity ?? 1)
      if (op.anim !== null) anims.push(op.anim)
      if (vis.anim !== null) anims.push(vis.anim)
      rules.push(`.${cls} {\n  inset: 0;\n  ${bgCss}${op.css === null ? '' : `\n  ${op.css}`}${anims.length > 0 ? `\n  animation: ${anims.join(', ')};` : ''}\n}`)
      markup.push(`  <div class="layer ${cls}"></div>`)
      return
    }

    if (type === 'video' || type === 'grade') {
      dropped.push({ index: i, type, video: layer.video ?? null, reason: '外部视频素材未随代码授权（ASSETS.md），且 WN-04/WN-09 要求本地素材；翻译时丢弃' })
      markup.push(`  <!-- 第 ${i} 层 ${type}${layer.video === undefined ? '' : `(${layer.video})`} 已丢弃：无本地素材 -->`)
      return
    }

    if (type === 'text') {
      const token = `l${i}`
      const font = fontOf(layer.font)
      const center = layer.center === true
      // 状态副本各自有可见窗口，所以 vis 在下面按段生成（这里只判空窗口，不预生成 lN-vis）
      if (to <= from + 1e-6) {
        notes.push(`text layer ${i} 无可见区间，已跳过`)
        return
      }
      data[token] = String(layer.text ?? '')
      const xFn = !center && layer.xKeys ? makeKeys(layer.xKeys) : undefined
      const yFn = !center && layer.yKeys ? makeKeys(layer.yKeys) : undefined
      const sFn = layer.scaleKeys ? makeKeys(layer.scaleKeys) : undefined
      const rFn = layer.rotKeys ? makeKeys(layer.rotKeys) : undefined
      const tf = compileTransform(
        [
          { fn: xFn, fallback: layer.x ?? 0, tolerance: 0.05 },
          { fn: yFn, fallback: layer.y ?? 540, tolerance: 0.05 },
          { fn: sFn, fallback: 1, tolerance: 0.0005 },
          { fn: rFn, fallback: 0, tolerance: 0.02 },
        ],
        (x, y, s, r) => (center
          ? `translate(-50%, -50%) scale(${fmt(s, 4)}) rotate(${fmt(r, 3)}deg)`
          : `translate(${fmt(x, 2)}px, ${fmt(y, 2)}px) scale(${fmt(s, 4)}) rotate(${fmt(r, 3)}deg)`),
        { duration, fps },
      )
      let tfAnim = null
      if (tf.constant !== undefined) {
        rules.push(`.${cls} { transform: ${tf.constant}; }`)
      } else {
        transformKeyframes(`${cls}-tf`, tf.frames)
        tfAnim = `${cls}-tf ${D} linear both`
      }
      const lsFn = layer.trackKeys ? makeKeys(layer.trackKeys) : undefined
      const ls = compileFn(lsFn, { duration, fps, fallback: layer.tracking ?? 0, tolerance: 0.02 })
      let lsAnim = null
      let lsCss = `letter-spacing: ${fmt(layer.tracking ?? 0)}px;`
      if (ls.constant !== undefined) {
        lsCss = `letter-spacing: ${fmt(ls.constant)}px;`
      } else {
        scalarKeyframes(`${cls}-ls`, 'letter-spacing', ls.frames, 'px')
        lsAnim = `${cls}-ls ${D} linear both`
      }
      const op = opacityAnim(`${cls}-op`, layer, 1)

      rules.push(`.${cls} {\n  left: ${center ? fmt(layer.x ?? 0) : '0'}px;\n  top: ${center ? fmt(layer.y ?? 540) : '0'}px;\n  font-family: ${font.css};\n  font-size: ${fmt(layer.size ?? 300)}px;\n  line-height: 1;\n  font-weight: ${font.weight};\n  white-space: nowrap;\n  ${lsCss}${op.css === null ? '' : `\n  ${op.css}`}\n}`)

      const segs = stateSegments(layer.states, layer.style ?? 'solid')
      let emitted = 0
      segs.forEach((seg, k) => {
        const a = Math.max(seg.a, from)
        const b = Math.min(seg.b, to)
        if (b <= a + 1e-6) return
        const segCls = `${cls}s${k}`
        const segVis = visAnimation(`${segCls}-vis`, a, b)
        const anims = [tfAnim, op.anim, lsAnim, segVis.anim].filter((x) => x !== null && x !== undefined)
        rules.push(`.${segCls} {\n  ${textStateCss(seg.style, layer)}${anims.length > 0 ? `\n  animation: ${anims.join(', ')};` : ''}\n}`)
        markup.push(`  <span class="layer ${cls} ${segCls}" data-bind="${token}">___</span>`)
        emitted += 1
      })
      if (emitted === 0) {
        // 所有状态段都被 from/to 裁空：不留无 DOM 对应的 data 键（否则 data-bind 对齐会破）
        delete data[token]
        notes.push(`text layer ${i} 无可见区间，已跳过`)
      }
      return
    }

    if (type === 'marquee') {
      const token = `l${i}`
      const vis = visAnimation(`${cls}-vis`, from, to)
      if (vis.never) {
        notes.push(`marquee layer ${i} 无可见区间，已跳过`)
        return
      }
      data[token] = String(layer.text ?? '')
      const font = fontOf(layer.font)
      const size = layer.size ?? 300
      const xFn = layer.x === undefined
        ? (t) => (layer.x0 ?? 0) + (layer.speed ?? 0) * (t - (layer.from ?? 0))
        : (Array.isArray(layer.x) ? makeKeys(layer.x) : () => layer.x)
      const tf = compileTransform(
        [{ fn: xFn, fallback: layer.x0 ?? 0, tolerance: 0.05 }],
        (x) => `translate(${fmt(x, 2)}px, ${fmt(-size * 0.5, 2)}px)`,
        { duration, fps },
      )
      const anims = []
      if (tf.constant !== undefined) rules.push(`.${cls} { transform: ${tf.constant}; }`)
      else {
        transformKeyframes(`${cls}-tf`, tf.frames)
        anims.push(`${cls}-tf ${D} linear both`)
      }
      const op = opacityAnim(`${cls}-op`, layer, layer.opacity ?? 1)
      if (op.anim !== null) anims.push(op.anim)
      if (vis.anim !== null) anims.push(vis.anim)
      const repeat = layer.repeat ?? 3
      const gap = layer.gap ?? 0
      rules.push(`.${cls} {\n  left: 0;\n  top: ${fmt(layer.y ?? 540)}px;\n  white-space: nowrap;\n  font-family: ${font.css};\n  font-size: ${fmt(size)}px;\n  font-weight: ${font.weight};\n  letter-spacing: ${fmt(layer.tracking ?? 0)}px;\n  color: ${colorVar(layer.color ?? '#ffffff')};${op.css === null ? '' : `\n  ${op.css}`}${anims.length > 0 ? `\n  animation: ${anims.join(', ')};` : ''}\n}`)
      if (gap > 0) rules.push(`.${cls} .mq-item {\n  padding-right: ${fmt(gap)}px;\n}`)
      const spans = Array.from({ length: repeat }, () => `<span class="mq-item" data-bind="${token}">___</span>`).join('')
      markup.push(`  <div class="layer ${cls}">${spans}</div>`)
      if (layer.stroke !== undefined) notes.push(`marquee layer ${i} 的 stroke 在 page.js 引擎里不生效，翻译保持一致（未加描边）`)
      if ((layer.rows ?? 1) > 1) notes.push(`marquee layer ${i} 的 rows=${layer.rows} 未翻译（page.js 只建一行，翻译按单行处理）`)
      return
    }

    if (type === 'stripes') {
      const vis = visAnimation(`${cls}-vis`, from, to)
      if (vis.never) return
      const [rx, ry, rw, rh] = Array.isArray(layer.rect) ? layer.rect : [0, 0, W, H]
      const w = layer.w ?? 60
      const angle = layer.angle ?? 45
      const speed = layer.speed ?? 1
      const [c0, c1] = layer.colors ?? ['#ffffff', '#000000']
      const anims = []
      if (speed !== 0) {
        const end = speed * duration
        keyframes.push(`@keyframes ${cls}-bg {\n  0% { background-position: 0px 0px; }\n  100% { background-position: ${fmt(end, 2)}px ${fmt(end, 2)}px; }\n}`)
        anims.push(`${cls}-bg ${D} linear both`)
      }
      if (Array.isArray(layer.xKeys) && layer.xKeys.length > 1) {
        const xFn = makeKeys(layer.xKeys)
        const tf = compileTransform([{ fn: xFn, fallback: 0, tolerance: 0.05 }], (x) => `translateX(${fmt(x, 2)}px)`, { duration, fps })
        if (tf.constant !== undefined) rules.push(`.${cls} { transform: ${tf.constant}; }`)
        else {
          transformKeyframes(`${cls}-tf`, tf.frames)
          anims.push(`${cls}-tf ${D} linear both`)
        }
      }
      const op = opacityAnim(`${cls}-op`, layer, layer.opacity ?? 1)
      if (op.anim !== null) anims.push(op.anim)
      if (vis.anim !== null) anims.push(vis.anim)
      rules.push(`.${cls} {\n  left: ${fmt(rx)}px;\n  top: ${fmt(ry)}px;\n  width: ${fmt(rw)}px;\n  height: ${fmt(rh)}px;\n  background-image: repeating-linear-gradient(${fmt(angle)}deg, ${colorVar(c0)} 0 ${fmt(w / 2)}px, ${colorVar(c1)} ${fmt(w / 2)}px ${fmt(w)}px);\n  background-size: 200% 200%;${op.css === null ? '' : `\n  ${op.css}`}${anims.length > 0 ? `\n  animation: ${anims.join(', ')};` : ''}\n}`)
      markup.push(`  <div class="layer ${cls}"></div>`)
      return
    }

    if (type === 'rect') {
      const vis = visAnimation(`${cls}-vis`, from, to)
      if (vis.never) return
      const anims = []
      if (Array.isArray(layer.xKeys) && layer.xKeys.length > 1) {
        const xFn = makeKeys(layer.xKeys)
        const tf = compileTransform([{ fn: xFn, fallback: 0, tolerance: 0.05 }], (x) => `translateX(${fmt(x, 2)}px)`, { duration, fps })
        if (tf.constant !== undefined) rules.push(`.${cls} { transform: ${tf.constant}; }`)
        else {
          transformKeyframes(`${cls}-tf`, tf.frames)
          anims.push(`${cls}-tf ${D} linear both`)
        }
      }
      const op = opacityAnim(`${cls}-op`, layer, 1)
      if (op.anim !== null) anims.push(op.anim)
      if (vis.anim !== null) anims.push(vis.anim)
      rules.push(`.${cls} {\n  left: ${fmt(layer.x ?? 0)}px;\n  top: ${fmt(layer.y ?? 0)}px;\n  width: ${fmt(layer.w ?? 200)}px;\n  height: ${fmt(layer.h ?? 1080)}px;\n  background: ${colorVar(layer.color ?? '#ffffff')};${op.css === null ? '' : `\n  ${op.css}`}${anims.length > 0 ? `\n  animation: ${anims.join(', ')};` : ''}\n}`)
      markup.push(`  <div class="layer ${cls}"></div>`)
      return
    }

    if (type === 'ring') {
      const vis = visAnimation(`${cls}-vis`, from, to)
      if (vis.never) return
      const r = layer.r ?? 100
      const sFn = layer.scaleKeys ? makeKeys(layer.scaleKeys) : undefined
      const tf = compileTransform(
        [{ fn: sFn, fallback: 1, tolerance: 0.0005 }],
        (s) => `translate(-50%, -50%) scale(${fmt(s, 4)})`,
        { duration, fps },
      )
      const anims = []
      if (tf.constant !== undefined) rules.push(`.${cls} { transform: ${tf.constant}; }`)
      else {
        transformKeyframes(`${cls}-tf`, tf.frames)
        anims.push(`${cls}-tf ${D} linear both`)
      }
      const op = opacityAnim(`${cls}-op`, layer, 1)
      if (op.anim !== null) anims.push(op.anim)
      if (vis.anim !== null) anims.push(vis.anim)
      rules.push(`.${cls} {\n  left: ${fmt(layer.x ?? 0)}px;\n  top: ${fmt(layer.y ?? 0)}px;\n  width: ${fmt(r * 2)}px;\n  height: ${fmt(r * 2)}px;\n  box-sizing: content-box;\n  border: ${fmt(layer.thickness ?? 40)}px solid ${colorVar(layer.color ?? '#ffffff')};\n  border-radius: 50%;\n  transform-origin: 50% 50%;${op.css === null ? '' : `\n  ${op.css}`}${anims.length > 0 ? `\n  animation: ${anims.join(', ')};` : ''}\n}`)
      markup.push(`  <div class="layer ${cls}"></div>`)
      return
    }

    if (type === 'badge') {
      const vis = visAnimation(`${cls}-vis`, from, to)
      if (vis.never) return
      const r = layer.r ?? 100
      const xFn = layer.xKeys ? makeKeys(layer.xKeys) : undefined
      const yFn = layer.yKeys ? makeKeys(layer.yKeys) : undefined
      const sFn = layer.scaleKeys ? makeKeys(layer.scaleKeys) : undefined
      const rFn = layer.rotKeys ? makeKeys(layer.rotKeys) : undefined
      const tf = compileTransform(
        [
          { fn: xFn, fallback: 0, tolerance: 0.05 },
          { fn: yFn, fallback: 0, tolerance: 0.05 },
          { fn: sFn, fallback: 1, tolerance: 0.0005 },
          { fn: rFn, fallback: 0, tolerance: 0.02 },
        ],
        (x, y, s, r) => `translate(${fmt(x, 2)}px, ${fmt(y, 2)}px) scale(${fmt(s, 4)}) rotate(${fmt(r, 3)}deg)`,
        { duration, fps },
      )
      const anims = []
      if (tf.constant !== undefined) rules.push(`.${cls} { transform: ${tf.constant}; }`)
      else {
        transformKeyframes(`${cls}-tf`, tf.frames)
        anims.push(`${cls}-tf ${D} linear both`)
      }
      const op = opacityAnim(`${cls}-op`, layer, 1)
      if (op.anim !== null) anims.push(op.anim)
      if (vis.anim !== null) anims.push(vis.anim)
      rules.push(`.${cls} {\n  left: ${fmt(layer.x ?? 0)}px;\n  top: ${fmt(layer.y ?? 0)}px;\n  width: 0;\n  height: 0;${op.css === null ? '' : `\n  ${op.css}`}${anims.length > 0 ? `\n  animation: ${anims.join(', ')};` : ''}\n}`)
      rules.push(`.${cls}-disc {\n  position: absolute;\n  left: ${fmt(-r)}px;\n  top: ${fmt(-r)}px;\n  width: ${fmt(r * 2)}px;\n  height: ${fmt(r * 2)}px;\n  border-radius: 50%;\n  background: ${colorVar(layer.color ?? '#ffffff')};\n  overflow: hidden;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  justify-content: center;\n}`)
      rules.push(`.${cls}-band {\n  position: absolute;\n  left: ${fmt(-r)}px;\n  top: ${fmt(layer.bandTop ?? r * 0.9)}px;\n  width: ${fmt(r * 2)}px;\n  height: ${fmt(layer.bandH ?? r * 0.34)}px;\n  background: ${colorVar(layer.band ?? '#16205e')};\n  transform: rotate(${fmt(layer.bandRot ?? -12)}deg);\n}`)
      const lines = Array.isArray(layer.lines) ? layer.lines : []
      const lineMarkup = lines.map((line, j) => {
        const token = `l${i}_${j + 1}`
        data[token] = String(line.text ?? '')
        const lineFont = fontOf(line.font ?? 'Heavy')
        rules.push(`.${cls}-line-${j + 1} {\n  position: absolute;\n  left: 0;\n  top: ${fmt(line.top ?? r * (j ? 0.5 : 0.2))}px;\n  width: ${fmt(r * 2)}px;\n  text-align: center;\n  font-family: ${lineFont.css};\n  font-size: ${fmt(line.size ?? 48)}px;\n  font-weight: ${lineFont.weight};\n  color: ${colorVar(line.color ?? '#16205e')};\n  line-height: 1;\n  white-space: nowrap;\n}`)
        return `<span class="${cls}-line-${j + 1}" data-bind="${token}">___</span>`
      }).join('')
      markup.push(`  <div class="layer ${cls}"><div class="${cls}-disc"><div class="${cls}-band"></div>${lineMarkup}</div></div>`)
      return
    }

    if (type === 'stack') {
      const lines = Array.isArray(layer.lines) ? layer.lines : []
      const size = layer.size ?? 300
      const font = fontOf('Heavy')
      lines.forEach((line, j) => {
        const token = `l${i}_${j + 1}`
        const at = Math.max(0, Math.min(duration, line.at ?? 0))
        const sFn = line.slideKeys ? makeKeys(line.slideKeys) : undefined
        const tf = compileTransform(
          [{ fn: sFn, fallback: 0, tolerance: 0.05 }],
          (s) => `translate(${fmt(s, 2)}px, 0px)`,
          { duration, fps },
        )
        const tfAnim = tf.constant !== undefined ? null : `${cls}-l${j + 1}-tf ${D} linear both`
        if (tf.constant !== undefined) {
          rules.push(`.${cls}-l${j + 1}-base { transform: ${tf.constant}; }`)
        } else {
          transformKeyframes(`${cls}-l${j + 1}-tf`, tf.frames)
        }
        const op = opacityAnim(`${cls}-l${j + 1}-op`, line, 1)
        const segs = stateSegments(line.states, 'solid')
        let emitted = 0
        segs.forEach((seg, k) => {
          const a = Math.max(seg.a, at)
          const b = Math.min(seg.b, duration)
          if (b <= a + 1e-6) return
          const elemCls = `${cls}-l${j + 1}s${k}`
          const segVis = visAnimation(`${elemCls}-vis`, a, b)
          const anims = [tfAnim, op.anim, segVis.anim].filter((x) => x !== null && x !== undefined)
          const stateCss = textStateCss(seg.style, {
            color: line.color ?? '#ffffff',
            stroke: line.stroke ?? '#ffffff',
            strokeW: line.strokeW ?? 6,
            hatch: line.hatch ?? '#ffffff',
          })
          rules.push(`.${elemCls} {\n  left: ${fmt(layer.x ?? 0)}px;\n  top: ${fmt((layer.y0 ?? 300) + j * (layer.gap ?? 200))}px;\n  font-family: ${font.css};\n  font-size: ${fmt(size)}px;\n  font-weight: ${font.weight};\n  line-height: 1;\n  white-space: nowrap;\n  ${stateCss}${op.css === null ? '' : `\n  ${op.css}`}${anims.length > 0 ? `\n  animation: ${anims.join(', ')};` : ''}\n}`)
          markup.push(`  <span class="layer ${elemCls} ${cls}-l${j + 1}-base" data-bind="${token}">___</span>`)
          emitted += 1
        })
        if (emitted === 0) {
          notes.push(`stack layer ${i} 第 ${j + 1} 行在 at=${fmt(at)}s 之后无可见区间，已跳过`)
        } else {
          data[token] = String(line.text ?? '')
        }
      })
      return
    }

    dropped.push({ index: i, type, reason: '未知图层类型，翻译器未实现' })
    markup.push(`  <!-- 第 ${i} 层 ${type} 已丢弃：未知图层类型 -->`)
  }

  cfg.layers.forEach((layer, index) => translateLayer(layer, index))

  const paletteCss = [...palette.entries()].map(([hex, v]) => `  ${v}: ${hex};`).join('\n')
  const title = `${sampleId} ${pageId} → web-native`

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>${title}</title>
<link rel="stylesheet" href="tokens.css">
<style>
/* 由 scripts/admuse-code-translate.mjs 从 Admuse 声明式页面翻译生成（源：${sourceRel}）；不要手改本文件。 */
:root {
${paletteCss}
}
html, body { margin: 0; padding: 0; overflow: hidden; }
body {
  position: relative;
  width: ${W}px;
  height: ${H}px;
  font-family: var(--wn-font-body);
  color: var(--wn-color-fg);
  background: #000;
  -webkit-font-smoothing: antialiased;
}
.layer { position: absolute; }
${rules.join('\n')}
${keyframes.join('\n')}
</style>
</head>
<body data-canvas="${W}x${H}" data-shot-seconds="${fmt(duration, 3)}">
${markup.join('\n')}
</body>
</html>
`

  return {
    name,
    html,
    data,
    manifest: {
      name,
      source: { repo: 'Tencent/Admuse', sampleId, pageId, path: sourceRel },
      canvas: { width: W, height: H },
      duration,
      fps,
      layers: cfg.layers.length,
      droppedLayers: dropped,
      slots: Object.keys(data),
      keyframes: (html.match(/@keyframes/gu) ?? []).length,
      notes,
    },
  }
}

// ── 扫描 / 写出 ───────────────────────────────────────────────────────────────

async function findDeclarativePages(sampleDir) {
  const pages = []
  const entries = await readdir(sampleDir, { withFileTypes: true })
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue
    const htmlPath = join(sampleDir, entry.name, 'index.html')
    if (!existsSync(htmlPath)) continue
    const html = await readFile(htmlPath, 'utf8')
    const match = /const PAGECFG\s*=\s*(\{[\s\S]*?\});\s*<\/script>/u.exec(html)
    if (match === null) continue
    pages.push({ pageId: entry.name, htmlPath, cfg: JSON.parse(match[1]) })
  }
  return pages
}

function sampleShortId(sampleId) {
  const parts = sampleId.split('-')
  return parts.length >= 4 ? parts.slice(2).join('-') : sampleId
}

async function main() {
  if (!existsSync(SAMPLE_DIR)) {
    console.error(`admuse-code-translate: 找不到样例目录 ${SAMPLE_DIR}（用 --sample 或 --admuse 指定）`)
    process.exit(1)
  }
  const sampleId = SAMPLE_DIR.split('/').slice(-2, -1)[0] ?? 'sample'
  const shortId = sampleShortId(sampleId)
  const pages = await findDeclarativePages(SAMPLE_DIR)
  if (pages.length === 0) {
    console.error(`admuse-code-translate: ${SAMPLE_DIR} 下没有声明式 PAGECFG 页面`)
    process.exit(1)
  }

  await mkdir(join(OUT, 'data'), { recursive: true })
  // 选型元数据（位置/强度/家族/选型表文案）来自人工维护的 catalog.json：
  // 翻译器只管机械翻译，**不覆盖**人工判断——重新生成模板时这些字段必须保住。
  const catalogPath = join(OUT, 'catalog.json')
  const catalog = existsSync(catalogPath) ? JSON.parse(await readFile(catalogPath, 'utf8')) : { templates: [] }
  const catalogByName = new Map((catalog.templates ?? []).map((entry) => [entry.name, entry]))
  // 只清理本翻译器产出的文件，避免误删同目录其它资产
  const manifestPath = join(OUT, 'manifest.json')
  if (existsSync(manifestPath)) {
    const prev = JSON.parse(await readFile(manifestPath, 'utf8'))
    for (const entry of prev.templates ?? []) {
      // 重写模板（origin: rewritten）是本仓自写资产，不是翻译器产物 —— 清库时不能删
      if (entry.origin === 'rewritten') continue
      for (const rel of [`${entry.name}.html`, join('data', `${entry.name}.json`)]) {
        await rm(join(OUT, rel), { force: true })
      }
    }
  }

  const templates = []
  const skipped = []
  for (const { pageId, htmlPath, cfg } of pages) {
    const name = NAME_PREFIX !== '' ? `${NAME_PREFIX}-${pageId.toLowerCase()}` : `admuse-${shortId}-${pageId.toLowerCase()}`
    const sourceRel = `admuse-video/samples/canvas/${sampleId}/code/${pageId}/index.html`
    const result = translatePage(cfg, { sourceRel, sampleId, pageId, name })
    if (Object.keys(result.data).length === 0) {
      // 没有任何文本槽位的页面（如 C04：纯视频底 + 条纹）过不了 WN-07 的「无 data-bind」告警，
      // 且视频层无授权素材会被丢弃 —— 不纳入模板库，记进 manifest 备查。
      skipped.push({
        pageId,
        source: sourceRel,
        reason: '无文本层（data-bind 槽位为 0）；视频层无授权素材被丢弃后不具模板价值',
      })
      console.log(`↷ ${pageId} 跳过：无文本槽位（WN-07 会告警）`)
      continue
    }
    await writeFile(join(OUT, `${name}.html`), result.html, 'utf8')
    await writeFile(join(OUT, 'data', `${name}.json`), `${JSON.stringify(result.data, null, 2)}\n`, 'utf8')
    // 合并人工选型元数据（位置/强度/家族/选型表文案/母题）——翻译器不生成、也不覆盖它们
    const picked = catalogByName.get(name)
    const entry = picked === undefined
      ? result.manifest
      : {
          ...result.manifest,
          origin: 'translated',
          position: picked.position,
          strength: picked.strength,
          family: picked.family,
          fullShot: picked.fullShot === true,
          scene: picked.scene,
          useCase: picked.useCase,
          keywords: picked.keywords ?? [],
          motifs: picked.motifs ?? [],
          sourcePage: picked.sourcePage ?? result.manifest.source.pageId,
        }
    templates.push(entry)
    console.log(`✓ ${name}  ${cfg.width}x${cfg.height} ${entry.duration}s  图层 ${entry.layers}  丢弃 ${entry.droppedLayers.length}  槽位 ${entry.slots.length}`)
  }

  // 重写模板（origin: rewritten）：本仓自写资产，不经翻译器，但同样登记进 manifest，
  // 让「模板库有哪些、各自什么元数据」只有一个事实源。产物本身不在这里生成。
  for (const picked of catalog.templates ?? []) {
    if (picked.origin !== 'rewritten') continue
    const htmlPath = join(OUT, picked.file)
    if (!existsSync(htmlPath)) {
      console.log(`↷ ${picked.name} 跳过：找不到产物 ${picked.file}`)
      continue
    }
    const html = await readFile(htmlPath, 'utf8')
    templates.push({
      name: picked.name,
      origin: 'rewritten',
      source: {
        repo: 'canvas-studio（本仓自写）',
        sampleId: null,
        pageId: null,
        path: `skills/canvas-studio-creation/references/code-video-templates/${picked.file}`,
        note: '按结构重写：只取通用科普版式的思路，HTML/CSS 与样例数据均为本仓自写，不含任何第三方代码或素材',
      },
      canvas: { width: 1920, height: 1080 },
      duration: picked.duration,
      fps: 30,
      layers: picked.layers,
      droppedLayers: [],
      slots: picked.slots,
      keyframes: (html.match(/@keyframes/gu) ?? []).length,
      notes: [],
      position: picked.position,
      strength: picked.strength,
      family: picked.family,
      fullShot: picked.fullShot === true,
      scene: picked.scene,
      useCase: picked.useCase,
      keywords: picked.keywords ?? [],
      motifs: picked.motifs ?? [],
      sourcePage: picked.sourcePage ?? null,
    })
    console.log(`✓ ${picked.name}  重写模板  ${picked.duration}s  槽位 ${picked.slots.length}`)
  }

  const manifest = {
    translator: 'canvas-studio/scripts/admuse-code-translate.mjs',
    version: TRANSLATOR_VERSION,
    generatedAt: new Date().toISOString(),
    sourceRepo: 'Tencent/Admuse (Apache-2.0)',
    sourceSample: `admuse-video/samples/canvas/${sampleId}`,
    note: '只翻译声明式 PAGECFG 页面（page.js 引擎）；过程式 renderAt 页面不做机械翻译。',
    catalog: 'catalog.json（人工选型元数据 SSOT；本 manifest 的 position/strength/family/slots/scene/useCase/keywords/motifs 字段由它合并而来）',
    templates,
    skipped,
  }
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(`\n已写出 ${templates.length} 个翻译模板 → ${OUT}`)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}

export { translatePage, findDeclarativePages, compileFn, compileColorKeys }
