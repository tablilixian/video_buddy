#!/usr/bin/env node
/**
 * 改镜长 + 时间轴自检：把翻译模板 / 镜页的 `data-shot-seconds` 与 `animation` 简写里的
 * 时长（含延迟）按同一比例缩放，其余像素、颜色、槽位、关键帧百分比不动；
 * 随后自检两件真机暴露的画质问题并给出改法：
 *   ① 满屏斜纹层（1920×1080 的 repeating-linear-gradient，DOM 排在文字层之后＝盖在字上）
 *      被等比拉长成 0.7–1.1s 的「整屏花屏」——默认压到 ≤ 0.35s（`--no-clamp` 关掉）；
 *   ② 整屏无文字/图形的空拍（纯底色，或文字被满屏层盖住）> 0.30s——打印时刻、占比与
 *      「把下一层提前到 ≤X%」的改法，写镜前按拍点表改掉（`--max-gap` 调阈值）。
 *
 * 为什么放在 skills/ 下（而不是 canvas-studio/scripts/）：
 *   创作会话的「禁读插件源码」守卫（src/source-read-policy.ts）会拒掉所有
 *   `canvas-studio/scripts/...` 路径的 bash 调用——真机验收（2026-12-21）里
 *   agent 因此连撞 10 次拒收，最后靠 `skills/.../../../scripts/` 路径绕行才跑通。
 *   本文件放在 skill 包内：① `skills/**` 在 package.json `files` 里会随包分发；
 *   ② 创作会话读/执行 `skills/` 下的文件是守卫明确放行的知识入口。
 *
 * 为什么不需要动 `@keyframes` 百分比：关键帧百分比是相对 `animation-duration`
 * 的，时长拉伸后时间轴整体等比拉长；若百分比也乘比例就是双重缩放（时间被平方）。
 * 注意：等比缩放也会把模板里原有的「空档」与「斜纹转场」一起拉长——所以本工具
 * 改完会自检并打印清单，对照 `code-video-templates/README.md`「空拍 / 满屏斜纹层」。
 *
 * 为什么需要：翻译模板的时长取自 Admuse 原页面（2.3–4.5s），而真实镜长由故事板 /
 * `tts_narration` 实测回写决定（常见 5–8s）。只改 `data-shot-seconds` 不改 CSS，
 * WN-06 会判「动画过早结束」——所以提供一个确定性、可测试的改时长工具。
 *
 * 用法：
 *   node skills/canvas-studio-creation/tools/code-video-retime.mjs \
 *     --html <镜页.html> --to <秒> [--out <输出.html>] [--no-clamp] [--max-stripes 0.35] [--max-gap 0.30]
 *   # 只自检不改时长（改完 CSS 后复查用）：
 *   node skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页.html> --audit
 *   缺省 --out = 原地覆盖（建议先复制到镜目录再改）。
 *
 * 改完仍需走 `web_write_shot_html` 预检（或 `tests/code-video-translate.test.mjs`
 * 的预检口径）；时长变了，末段动作落点跟着变，三帧预览要重做。
 *
 * 纯函数：`retimeHtml(html, newSeconds)`、`clampStripes(html, maxSeconds)`、
 * `auditTimeline(html, opts)`（均不改文件系统）。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const fmt = (v, digits = 3) => {
  const n = Number(Number(v).toFixed(digits))
  return Object.is(n, -0) ? '0' : String(n)
}

export const DEFAULT_MAX_STRIPES = 0.35
export const DEFAULT_MAX_GAP = 0.3

export function retimeHtml(html, newSeconds) {
  const match = /data-shot-seconds="([\d.]+)"/u.exec(html)
  if (match === null) throw new Error('retimeHtml: 页面缺 data-shot-seconds，无法确定原时长')
  const oldSeconds = Number(match[1])
  const nextSeconds = Number(Number(newSeconds).toFixed(3))
  if (!(oldSeconds > 0) || !(nextSeconds > 0)) throw new Error(`retimeHtml: 时长必须为正数（原 ${oldSeconds}，新 ${newSeconds}）`)
  if (nextSeconds === oldSeconds) return html
  const factor = nextSeconds / oldSeconds

  let out = html.replace(/data-shot-seconds="[\d.]+"/u, `data-shot-seconds="${fmt(nextSeconds, 3)}"`)

  // animation 简写里的时间（duration / delay）同步缩放；关键帧百分比保持不动。
  out = out.replace(/(animation:\s*[^;]+;)/gu, (decl) => decl.replace(/(\d*\.?\d+)s\b/gu, (_, value) => `${fmt(Number(value) * factor, 3)}s`))

  return out
}

/* ------------------------------------------------------------------ 解析 */

function shotSecondsOf(html) {
  const m = /data-shot-seconds="([\d.]+)"/u.exec(html)
  if (m === null) throw new Error('缺 data-shot-seconds，无法确定镜长')
  return Number(m[1])
}

function canvasOf(html) {
  const m = /data-canvas="(\d+)x(\d+)"/u.exec(html)
  return m === null ? { w: 1920, h: 1080 } : { w: Number(m[1]), h: Number(m[2]) }
}

function stylesOf(html) {
  return [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)].map((m) => m[1]).join('\n')
}

function rulesOf(html) {
  const map = new Map()
  for (const m of stylesOf(html).matchAll(/\.([A-Za-z0-9_-]+)\s*\{([^{}]*)\}/gu)) {
    map.set(m[1], `${map.get(m[1]) ?? ''};${m[2]}`)
  }
  return map
}

function keyframesOf(html) {
  const css = stylesOf(html)
  const map = new Map()
  const re = /@keyframes\s+([A-Za-z0-9_-]+)\s*\{/gu
  let m
  while ((m = re.exec(css)) !== null) {
    let depth = 1
    let j = m.index + m[0].length
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth += 1
      else if (css[j] === '}') depth -= 1
      j += 1
    }
    map.set(m[1], css.slice(m.index + m[0].length, j - 1))
    re.lastIndex = j
  }
  return map
}

function parseVisFrames(body) {
  const frames = []
  for (const m of body.matchAll(/([\d.]+)%\s*\{\s*visibility:\s*(visible|hidden)\s*;?\s*\}/gu)) {
    frames.push({ pct: Number(m[1]), visible: m[2] === 'visible' })
  }
  return frames
}

function visIntervals(frames, seconds) {
  const out = []
  let cur = null
  for (const f of frames) {
    const t = (seconds * f.pct) / 100
    if (f.visible && cur === null) cur = t
    else if (!f.visible && cur !== null) {
      if (t - cur > 1e-6) out.push([cur, t])
      cur = null
    }
  }
  if (cur !== null && seconds - cur > 1e-6) out.push([cur, seconds])
  return out
}

function elementsOf(html, rules, keyframes) {
  const body = /<body[^>]*>([\s\S]*)<\/body>/u.exec(html)?.[1] ?? ''
  const els = []
  for (const m of body.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/gu)) {
    const tag = m[1].toLowerCase()
    if (tag === 'style' || tag === 'script' || tag === 'link') continue
    const attrs = m[2]
    const cls = /class="([^"]*)"/u.exec(attrs)?.[1]?.split(/\s+/u).filter(Boolean) ?? []
    if (cls.length === 0) continue
    const styleText = cls.map((c) => rules.get(c) ?? '').join(';')
    const visNames = []
    for (const a of styleText.matchAll(/animation:\s*([^;]+)/gu)) {
      for (const part of a[1].split(',')) {
        const name = part.trim().split(/\s+/u)[0]
        if (name !== undefined && /-vis$/u.test(name) && keyframes.has(name)) visNames.push(name)
      }
    }
    // 跳过不参与叠放的子元素（如跑马灯的 .mq-item：只有 padding，无定位/动画）
    if (visNames.length === 0 && !/(?:position\s*:|left\s*:|top\s*:|inset\s*:)/u.test(styleText)) continue
    const visClass = cls.find((c) => visNames.some((n) => (rules.get(c) ?? '').includes(n))) ?? cls.find((c) => c !== 'layer') ?? cls[0]
    els.push({ tag, cls, label: visClass, styleText, visNames })
  }
  return els
}

function kindOf(el, canvas) {
  const s = el.styleText
  if (/repeating-linear-gradient/u.test(s)) {
    const w = Number(/width:\s*(\d+)px/u.exec(s)?.[1] ?? Number.NaN)
    const h = Number(/height:\s*(\d+)px/u.exec(s)?.[1] ?? Number.NaN)
    if (w === canvas.w && h === canvas.h) return 'stripes'
    return 'content'
  }
  if (/inset:\s*0/u.test(s) && /background-color/u.test(s)) return 'bg'
  return 'content'
}

function union(intervals) {
  const list = intervals.filter(([a, b]) => b - a > 1e-6).sort((x, y) => x[0] - y[0])
  const out = []
  for (const [a, b] of list) {
    if (out.length > 0 && a <= out[out.length - 1][1] + 1e-6) out[out.length - 1][1] = Math.max(out[out.length - 1][1], b)
    else out.push([a, b])
  }
  return out
}

function subtract(intervals, covers) {
  let out = intervals
  for (const [c, d] of covers) {
    const next = []
    for (const [a, b] of out) {
      if (d <= a || c >= b) {
        next.push([a, b])
        continue
      }
      if (c > a) next.push([a, c])
      if (d < b) next.push([d, b])
    }
    out = next
  }
  return out.filter(([a, b]) => b - a > 1e-6)
}

function overlapLength(intervals, covers) {
  let total = 0
  for (const [a, b] of intervals) {
    for (const [c, d] of covers) {
      const lo = Math.max(a, c)
      const hi = Math.min(b, d)
      if (hi > lo) total += hi - lo
    }
  }
  return total
}

function replaceKeyframes(html, name, body) {
  const css = stylesOf(html)
  const start = css.search(new RegExp(`@keyframes\\s+${name}\\s*\\{`, 'u'))
  if (start < 0) return html
  let i = css.indexOf('{', start)
  let depth = 1
  let j = i + 1
  while (j < css.length && depth > 0) {
    if (css[j] === '{') depth += 1
    else if (css[j] === '}') depth -= 1
    j += 1
  }
  const block = css.slice(start, j)
  const replaced = `@keyframes ${name}{${body}}`
  return html.replace(block, replaced)
}

/* ------------------------------------------------------------ 时间轴自检 */

/**
 * 静态审计时间轴（不改 HTML）：
 * - 按 DOM 顺序叠放，后面的整屏不透明层（纯色底 / 满屏斜纹）会盖住前面的文字层；
 * - `stripes`：每个满屏斜纹层的可见窗口与总时长（> maxStripes 标 tooLong）；
 * - `gaps`：整屏没有任何文字/图形可见的时段（`kind: 'stripes'` 表示被满屏斜纹占着，
 *   `kind: 'bg'` 表示纯底色），附「把下一层提前到 ≤ endPct%」的改法。
 */
export function auditTimeline(html, { maxStripes = DEFAULT_MAX_STRIPES, maxGap = DEFAULT_MAX_GAP } = {}) {
  const seconds = shotSecondsOf(html)
  const canvas = canvasOf(html)
  const rules = rulesOf(html)
  const keyframes = keyframesOf(html)
  const els = elementsOf(html, rules, keyframes)
  // 没有可识别的 CSS 层（`<canvas>` / 纯脚本驱动镜：元素不带 class 或无定位/动画）⇒ CSS 时间轴审计
  // 不适用：返回空 gaps 而不是把整段判成「纯底色空拍」（2026-12-25 W7 复盘：canvas 镜 6–7s 全段误报 EMPTY-GAP）。
  if (els.length === 0) {
    return { seconds, canvas, layerCount: 0, stripes: [], gaps: [], maxStripes, maxGap, skipped: true }
  }

  const layers = els.map((el, index) => {
    const kind = kindOf(el, canvas)
    const windows = el.visNames.length > 0
      ? union(el.visNames.flatMap((n) => visIntervals(parseVisFrames(keyframes.get(n)), seconds)))
      : [[0, seconds]]
    const total = windows.reduce((sum, [a, b]) => sum + (b - a), 0)
    return { index, label: el.label, kind, windows, total }
  }).filter((l) => l.kind !== 'bg' || l.total > 0)

  // 后缀不透明层：DOM 排在其后的满屏纯色/斜纹层会盖住它
  const suffixOpaque = []
  let acc = []
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    suffixOpaque[i] = acc
    if (layers[i].kind !== 'content') acc = union([...acc, ...layers[i].windows])
  }

  const contentIntervals = []
  const starts = []
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i]
    if (layer.kind !== 'content') continue
    const visible = subtract(layer.windows, suffixOpaque[i])
    contentIntervals.push(...visible)
    for (const [a] of layer.windows) starts.push({ layer: layer.label, start: a, startPct: (a / seconds) * 100 })
  }

  const stripes = layers
    .filter((l) => l.kind === 'stripes')
    .map((l) => ({
      layer: l.label,
      visName: els[l.index]?.visNames[0] ?? null,
      seconds: l.total,
      tooLong: Number(l.total.toFixed(3)) > maxStripes + 1e-9,
      windows: l.windows.map(([a, b]) => ({ start: a, end: b, startPct: (a / seconds) * 100, endPct: (b / seconds) * 100 })),
    }))
  const stripeUnion = union(stripes.flatMap((s) => s.windows.map((w) => [w.start, w.end])))

  const contentUnion = union(contentIntervals)
  const gaps = []
  let cursor = 0
  for (const [a, b] of [...contentUnion, [seconds, seconds]]) {
    if (a - cursor > maxGap + 1e-6) {
      const gap = [cursor, a]
      const covered = overlapLength([gap], stripeUnion)
      const kind = covered > (a - cursor) / 2 ? 'stripes' : 'bg'
      // 斜纹快闪（≤ maxStripes）是设计内的转场，不算空拍；纯底色一律按 maxGap 判
      const limit = kind === 'stripes' ? Math.max(maxGap, maxStripes) : maxGap
      if (a - cursor > limit + 1e-6) {
        const next = starts
          .filter((s) => s.start >= a - 0.05)
          .sort((x, y) => x.start - y.start)[0]
        gaps.push({
          start: cursor,
          end: a,
          seconds: a - cursor,
          startPct: (cursor / seconds) * 100,
          endPct: (a / seconds) * 100,
          kind,
          next: next === undefined ? null : { layer: next.layer, start: next.start, startPct: next.startPct },
        })
      }
    }
    cursor = Math.max(cursor, b)
  }

  return { seconds, canvas, layerCount: els.length, stripes, gaps, maxStripes, maxGap }
}

/* ------------------------------------------------------- 满屏斜纹自动压缩 */

/** 把超过 maxSeconds 的满屏斜纹可见窗口压到 maxSeconds（只改该层 -vis 的关键帧）。 */
export function clampStripes(html, maxSeconds = DEFAULT_MAX_STRIPES) {
  const seconds = shotSecondsOf(html)
  const audit = auditTimeline(html, { maxStripes: maxSeconds })
  const clamped = []
  let out = html
  for (const s of audit.stripes) {
    if (!s.tooLong || s.visName === null) continue
    const frames = parseVisFrames(keyframesOf(out).get(s.visName) ?? '')
    if (frames.length === 0) continue
    const windows = []
    let cur = null
    for (const f of frames) {
      if (f.visible) {
        if (cur === null) cur = f.pct
        continue
      }
      if (cur !== null) {
        windows.push([cur, f.pct])
        cur = null
      }
    }
    if (cur !== null) windows.push([cur, 100])
    let changed = false
    const nextWindows = windows.map(([a, b]) => {
      const winSeconds = ((b - a) * seconds) / 100
      if (winSeconds > maxSeconds + 1e-6) {
        clamped.push({ layer: s.layer, visName: s.visName, from: Number(winSeconds.toFixed(3)), to: maxSeconds })
        changed = true
        return [a, Number((a + (maxSeconds * 100) / seconds).toFixed(3))]
      }
      return [a, b]
    })
    if (!changed) continue
    const parts = []
    if (nextWindows[0][0] > 0) parts.push('0%{visibility:hidden;}')
    for (const [a, b] of nextWindows) parts.push(`${fmt(a, 3)}%{visibility:visible;}${fmt(b, 3)}%{visibility:hidden;}`)
    if (nextWindows[nextWindows.length - 1][1] < 100) parts.push('100%{visibility:hidden;}')
    out = replaceKeyframes(out, s.visName, parts.join(''))
  }
  return { html: out, clamped }
}

/* -------------------------------------------------------------------- CLI */

function report(audit, { maxGap, maxStripes }) {
  if (audit.layerCount === 0) {
    console.log('· 未识别到带 class 的图层，跳过时间轴自检')
    return
  }
  if (audit.gaps.length === 0) {
    console.log(`✅ 时间轴自检：无空拍（无 > ${fmt(maxGap, 2)}s 的整屏无文字/图形段；满屏斜纹上限 ${fmt(maxStripes, 2)}s）`)
    return
  }
  console.log(`⚠ 时间轴自检：发现 ${audit.gaps.length} 处空拍（> ${fmt(maxGap, 2)}s 整屏无文字/图形），写镜前按拍点表改可见窗口：`)
  for (const g of audit.gaps) {
    const kind = g.kind === 'stripes' ? '纯斜纹/被斜纹盖住' : '纯底色无字'
    const atStart = g.startPct <= 0.01
    const hint = g.next === null
      ? '空档内没有可提前的文字层：把盖住的斜纹/底色层压短，或补一层文字撑住'
      : `把 ${g.next.layer} 的入场百分比从 ${fmt(g.next.startPct, 3)}% 提前到 ${atStart ? '0%（镜首就有字）' : `≤ ${fmt(g.startPct, 3)}%`}，或补一层文字`
    console.log(`   - ${fmt(g.start, 2)}–${fmt(g.end, 2)}s（${fmt(g.seconds, 2)}s，${kind}）：${hint}`)
  }
  console.log('   改完可用 `--audit` 复查；规则见 code-video-templates/README.md「空拍 / 满屏斜纹层」')
}

async function main() {
  const args = process.argv.slice(2)
  const argOf = (name, fallback) => {
    const i = args.indexOf(name)
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
  }
  const usage = '用法：node skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页.html> --to <秒> [--out <输出.html>] [--no-clamp] [--max-stripes 0.35] [--max-gap 0.30]\n' +
    '      node skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页.html> --audit'
  const input = argOf('--html', '')
  const to = argOf('--to', '')
  const auditOnly = args.includes('--audit')
  if (input === '' || (to === '' && !auditOnly)) {
    console.error(usage)
    process.exit(1)
  }
  const maxStripes = Number(argOf('--max-stripes', DEFAULT_MAX_STRIPES))
  const maxGap = Number(argOf('--max-gap', DEFAULT_MAX_GAP))
  const inputPath = resolve(input)
  const outputPath = argOf('--out', input) === input ? inputPath : resolve(argOf('--out', input))
  let html = await readFile(inputPath, 'utf8')
  const oldSeconds = /data-shot-seconds="([\d.]+)"/u.exec(html)?.[1]

  if (!auditOnly) {
    html = retimeHtml(html, Number(to))
    console.log(`✓ ${inputPath} ${oldSeconds}s → ${fmt(to)}s → ${outputPath}`)
    if (!args.includes('--no-clamp')) {
      const result = clampStripes(html, maxStripes)
      html = result.html
      for (const c of result.clamped) {
        console.log(`· 满屏斜纹 ${c.layer}（${c.visName}）：${fmt(c.from, 2)}s → ${fmt(c.to, 2)}s（上限 ${fmt(maxStripes, 2)}s）`)
      }
    }
    await writeFile(outputPath, html, 'utf8')
  }

  report(auditTimeline(html, { maxStripes, maxGap }), { maxGap, maxStripes })
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
