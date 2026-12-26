#!/usr/bin/env node
/**
 * code video 交付质检 + 整片 strip（web-native 路线）。
 *
 * ## 为什么要有这个工具
 *
 * 2026-12-21 真机 4 镜 30s 代码讲解片（`agentPreset=canvas`）单镜都过闸、交付卡也写了
 * `deliverable=true`，但成片仍有 4 类硬伤，全部靠人肉看片才发现：
 *   ① 整片 4 镜用了 4 种模板、巨字横穿母题重复 3 镜（每镜都像「片头」）；
 *   ② 成片有 ~2.5s 纯底色空拍 + ~2.0s 整屏斜纹无字帧（合计约 15% 无信息）；
 *   ③ 末段出现被画幅裁掉的半个巨字（三帧预览与 J5 四格都没截到）；
 *   ④ `deliver/card.json` 的 `pending.openIssues` 仍是「（未填）」而 `deliveredWithGaps=true`。
 *
 * 这四件事都不该靠「看片时感觉怪」来发现——本工具把它们变成可复跑的硬检查：
 * 模板配额与母题计数（从 CSS 结构反推）· 各镜色板一致 · 逐镜时间轴空拍 ·
 * 成片每 0.2s 抽帧找纯色/纯斜纹无字帧 · J5 大图在不在 · 交付卡字段 · 响度。
 * 外加 `--strip`：把各镜首/中/尾帧拼成一张整片拼条，给「像不像同一个人做的」一个人眼入口。
 *
 * ## 为什么放在 skills/ 下（而不是 canvas-studio/scripts/）
 *
 * 创作会话的「禁读插件源码」守卫（src/source-read-policy.ts）会拒掉所有
 * `canvas-studio/scripts/...` 路径的 bash 调用——真机验收（2026-12-21）里 agent 因此
 * 连撞 10 次拒收。本文件在 skill 包内：① `skills/**` 随包分发；② 创作会话读/执行
 * `skills/` 下的文件是守卫明确放行的知识入口。
 *
 * ## 用法
 *
 *   node skills/canvas-studio-creation/tools/code-video-check.mjs --project <项目目录> [--strip] [--out <拼条图>]
 *   node skills/canvas-studio-creation/tools/code-video-check.mjs --project <项目目录> --json
 *
 * 项目目录形态（`~/.videobuddy/canvas-studio/projects/<名字>/`）：
 *   web-native/<shotId>/index.html     每镜页面（时间轴/色板/母题从这儿读）
 *   deliver/card.json                  交付卡（时长/响度/未决项）
 *   deliver/final.mp4                  成片（抽帧查无字帧）
 *   build/web-native/<shotId>-snapshot-large.jpg   J5 评审大图
 *
 * 退出码：有 FAIL 时为 1；只有 WARN/INFO 时为 0。
 *
 * ## 2026-12-25 复盘后的判据修订（W7 重构）
 *
 * 5 个已交付会话里 W7 实跑 FAIL 62.5% 是误报、成片抽帧 60% 被跳过：
 * - **底色提取**：`backgroundOf` 曾把 `opacity:0` 的动画层（`.flash`）、带 `border-radius`
 *   的满幅面板（`.win` / `.card` / `.frame`）和嵌套满幅层（`.preview .screen`）当整片底色
 *   → PALETTE-BG 误报 19+13 条。现在：透明层与圆角面板不算底色，只认顶层简单选择器满幅层；
 *   底色比较加色距容差（近黑之间不算跳色）。
 * - **色板口径**：`:root` 里定义却没用到的变量（`--bg2`、`--cyan` 等）不再算这一镜的色板
 *   （`usedPalette` 只收被 `var()` 引用的变量），色板集合比较与抽帧归簇都干净了。
 * - **抽帧分类**：色板近色先合并（<48）防拆簇；色板外像素归独立「其他」簇（不再被吞进最近
 *   色板色）；「满屏斜纹」要求两色各 ≥40%（暗底 UI 面板 68/31 不再被当成斜纹）。
 * - **FILM-SKIP**：抽帧改流式逐帧处理（内存恒定，不再因整段 rawvideo 超 512MB 被跳过）；
 *   成片抽帧没跑成判 FAIL（成片未验，不能当通过），不再 WARN 退出码 0。
 * - **`_` / `.` 开头目录**（`_src`、`.DS_Store`）不当镜目录，不报 SHOT-HTML。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditTimeline } from './code-video-retime.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const TEMPLATE_DIR = resolve(HERE, '..', 'references', 'code-video-templates')

/** 整片配额（对齐 code-video-planning.md §0.2 的 8 条硬约束）。 */
export const QUOTA = {
  maxTemplateKinds: 3, // 硬上限；2 种为常态，3 种是容忍线
  idealTemplateKinds: 2,
  maxShotsPerTemplate: 2,
  minMainRatio: 0.5, // 主模板占比下限
  maxMotifPerFilm: 2, // 同一母题整片出现次数上限
  maxEmptyFrameSec: 0.3, // 单段无字帧超过这个秒数即判 FAIL
  maxEmptyRatio: 0.05, // 无字帧总占比超过这个比例判 WARN
  minTemplateScore: 0.6, // 判定「这镜抄了某个模板」的相似度下限
}

export const MOTIFS = ['巨字横穿', '满屏斜纹', '圆环', '三态字', '逐字描边']

const fmt = (value, digits = 2) => {
  const n = Number(Number(value).toFixed(digits))
  return Object.is(n, -0) ? '0' : String(n)
}

/* ------------------------------------------------------------------ CSS 解析 */

/**
 * 解析页面里的 CSS：抽出 `@keyframes` 与「类 → 声明」表。
 * 与 `code-video-retime.mjs` 里的同名逻辑同源，但这里要额外拿到 `:root` 变量与元素属性，
 * 所以单列一份（两份解析器都不依赖对方，工具可各自独立跑）。
 */
export function parseShotCss(html) {
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)].map((m) => m[1]).join('\n')
  const keyframes = new Map()
  let rest = css
  const re = /@keyframes\s+([A-Za-z0-9_-]+)\s*\{/gu
  let match
  while ((match = re.exec(css)) !== null) {
    let depth = 1
    let i = match.index + match[0].length
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth += 1
      else if (css[i] === '}') depth -= 1
      i += 1
    }
    keyframes.set(match[1], css.slice(match.index + match[0].length, i - 1))
    rest = rest.replace(css.slice(match.index, i), '')
  }
  const rules = new Map()
  for (const rule of rest.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    for (const selector of rule[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      if (selector.startsWith('@')) continue
      rules.set(selector, `${rules.get(selector) ?? ''};${rule[2]}`)
    }
  }
  return { css, keyframes, rules }
}

/**
 * `:root { --src-N: ... }` 里的调色板。
 * 值可能是十六进制色（翻译模板：保留源片色板），也可能是 `var(--wn-*)`（重写模板：跟主题走）。
 * 两者的色板口径不同——前者是「这一镜自己定的色」，后者是「跟整片主题一致」——
 * 所以分开统计，不能直接当成「色板不一致」。
 */
export function rootPalette(html) {
  const palette = new Map()
  for (const block of html.matchAll(/(:root|html)\s*\{([^}]*)\}/gu)) {
    for (const entry of block[2].matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/gu)) {
      palette.set(entry[1], entry[2].trim().toLowerCase())
    }
  }
  return palette
}

/** 色板口径：hex = 这一镜自定义了色板；theme = 这一镜跟整片主题走（无本地色板）。 */
export function paletteKind(palette) {
  const values = [...new Set([...palette.values()].filter((value) => value.startsWith('#')))]
  return values.length === 0 ? 'theme' : 'hex'
}

/**
 * 这一镜**真正用到的**色板（`:root` 里定义且页面里出现过 `var(--x)` 的变量）。
 *
 * `:root` 里定义了却没引用的变量（fbcb02a4 的 `--bg2:#0B0B16`、playsout 各镜的
 * `--cyan/--pink/...`）不是「这一镜的色板」：留在集合里会制造 PALETTE-DRIFT 噪声，
 * 被当成成片抽帧的归簇色板时还会把底色拆成近色两簇 → 整片帧误判无字帧。
 * 内联 `style="background:var(--x)"` 也算引用，所以去掉定义块后在整份 HTML 里找。
 */
export function usedPalette(html) {
  const palette = rootPalette(html)
  const rest = html.replace(/(:root|html)\s*\{[^}]*\}/gu, '')
  const used = new Map()
  for (const [name, value] of palette) {
    const pattern = new RegExp(`var\\(\\s*${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\s*[,)]`, 'u')
    if (pattern.test(rest)) used.set(name, value)
  }
  return used
}

/**
 * 把一个 CSS 颜色值解析成 `#rrggbb`（解析不出来就 null）。
 * 支持 `#hex` / `rgb()` / `rgba()` / `var(--x)`（回查本镜色板）。
 */
export function resolveCssColor(value, palette) {
  if (typeof value !== 'string') return null
  const raw = value.trim().toLowerCase()
  if (raw === '') return null
  if (raw.startsWith('#')) return /^#[0-9a-f]{3}$/u.test(raw) ? raw : (/^#[0-9a-f]{6}$/u.test(raw) ? raw : null)
  const rgb = /^rgba?\(\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})/u.exec(raw)
  if (rgb !== null) {
    const parts = [rgb[1], rgb[2], rgb[3]].map((part) => Number(part).toString(16).padStart(2, '0'))
    return `#${parts.join('')}`
  }
  const varMatch = /^var\(\s*(--[\w-]+)\s*\)/u.exec(raw)
  if (varMatch !== null) {
    const resolved = palette.get(varMatch[1])
    return resolved === undefined ? null : resolveCssColor(resolved, new Map())
  }
  return null
}

/**
 * 这一镜的「底色」——整片观感里最能看出跳不跳的那个颜色。
 *
 * 为什么不能只比 `:root` 色板集合：真机 2026-12-21 的 4 镜片里 4 镜的 `--src-N` 集合
 * **完全相同**，但底色从藏青跳到朱红（满幅层 `.l1` 换了底色）——集合比对全绿，眼看却是两支片；
 * 而 12-21 10:14 那支 8 镜自写科普片每镜多带一个本地强调色，集合不等却是同一套设计。
 * 所以判据落在**底色**上：
 * 1. 满幅层（`inset:0` 或整画幅尺寸）的**纯色** background —— 翻译模板的底色在这里；
 * 2. 否则取 `body` / `html` 的纯色 background —— 自写镜的底色在这里；
 * 3. 渐变（linear-gradient 等）不算底色（那是这一镜的画意，不是整片底色）。
 *
 * 2026-12-25 复盘补的三条排除（全是误报来源）：
 * - 静态 `opacity:0` / `visibility:hidden` 的满幅层（`.flash{inset:0;background:var(--orange);opacity:0}`）
 *   是动画盖层，不是底色；
 * - 带 `border-radius` 的满幅层（`.win` / `.card` / `.frame` / `.body`）是面板/窗口，不是底色；
 * - 嵌套选择器的满幅层（`.preview .screen{inset:0;background:#000}`）只是某个容器里的子层，
 *   只认顶层简单选择器的满幅层（翻译模板 `.l1` 就是简单选择器）。
 */
export function backgroundOf(rules, palette) {
  const flatBackground = (decl) => {
    const color = /(?:^|;)\s*background-color\s*:\s*([^;}]+)/u.exec(decl)?.[1]
      ?? (/(?:^|;)\s*background\s*:\s*([^;}]+)/u.exec(decl)?.[1])
    if (color === undefined) return null
    const value = color.trim()
    if (value.includes('gradient')) return null
    return resolveCssColor(value, palette)
  }
  const isInvisible = (decl) => /(?:^|;)\s*opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*$)/u.test(decl)
    || /(?:^|;)\s*visibility\s*:\s*hidden\b/u.test(decl)
  const isRoundedPanel = (decl) => {
    const radius = /(?:^|;)\s*border-radius\s*:\s*([^;}]+)/u.exec(decl)?.[1]
    if (radius === undefined) return false
    const parts = radius.trim().split(/\s+/u).filter(Boolean)
    return parts.length > 0 && !parts.every((part) => /^0(?:px|%|em|rem)?$/u.test(part))
  }
  // ① 满幅层：inset:0，或整画幅尺寸（只认顶层简单选择器；透明层与圆角面板跳过）
  for (const [selector, decl] of rules) {
    if (selector === 'body' || selector === 'html') continue
    if (/[\s>+~]/u.test(selector.trim())) continue
    const fullBleed = /(?:^|;)\s*inset\s*:\s*0\b/u.test(decl)
      || (/(?:^|;)\s*width\s*:\s*1920px/u.test(decl) && /(?:^|;)\s*height\s*:\s*1080px/u.test(decl))
    if (!fullBleed) continue
    if (isInvisible(decl) || isRoundedPanel(decl)) continue
    const color = flatBackground(decl)
    if (color !== null) return { hex: color, from: selector }
  }
  // ② body / html 的底色
  for (const selector of ['body', 'html']) {
    const decl = rules.get(selector)
    if (decl === undefined) continue
    const color = flatBackground(decl)
    if (color !== null) return { hex: color, from: selector }
  }
  return null
}

/** 页面里的元素（带 class 的才要），含其拼起来的 CSS 声明与原始属性。 */
export function shotElements(html, rules) {
  const body = /<body[^>]*>([\s\S]*)<\/body>/u.exec(html)?.[1] ?? ''
  const elements = []
  for (const match of body.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/gu)) {
    const tag = match[1].toLowerCase()
    if (tag === 'style' || tag === 'script' || tag === 'link') continue
    const attrs = match[2]
    const classes = /class="([^"]*)"/u.exec(attrs)?.[1]?.split(/\s+/u).filter(Boolean) ?? []
    if (classes.length === 0) continue
    const decls = classes.map((c) => rules.get(`.${c}`) ?? '').join(';')
    const animations = []
    for (const decl of decls.matchAll(/animation:\s*([^;]+)/gu)) {
      for (const part of decl[1].split(',')) {
        const name = part.trim().split(/\s+/u)[0]
        if (name !== undefined && name.length > 0) animations.push(name)
      }
    }
    elements.push({
      tag,
      classes,
      attrs,
      decls,
      animations,
      bind: /data-bind="([^"]+)"/u.exec(attrs)?.[1] ?? null,
    })
  }
  return elements
}

/* ------------------------------------------------------------ 母题 / 模板识别 */

/**
 * 母题检测（整片配额里的「强母题」）。
 *
 * - 巨字横穿：字号 ≥ 画幅高 15% 的文字层，且它的位移关键帧横向行程 ≥ 画幅宽 20%；
 * - 满屏斜纹：整幅尺寸（1920×1080）的 repeating-linear-gradient 层（DOM 在文字层之后＝盖字）；
 * - 圆环：border-radius:50% 且有实线 border；
 * - 三态字：同一个 `data-bind` 键出现 ≥3 种视觉状态（描边/实心/斜纹）；
 * - 逐字描边：≥2 个不同的 `data-bind` 键各自带多状态（逐字逐态出现）。
 */
export function detectMotifs(html, canvas = { width: 1920, height: 1080 }) {
  const { keyframes, rules } = parseShotCss(html)
  const elements = shotElements(html, rules)
  const bigFont = canvas.height * 0.15
  const bigTravel = canvas.width * 0.2
  const result = {
    巨字横穿: 0,
    满屏斜纹: 0,
    圆环: 0,
    三态字: 0,
    逐字描边: 0,
  }
  const states = new Map()
  const detail = []

  for (const element of elements) {
    const decls = element.decls
    // 满屏斜纹
    if (/repeating-linear-gradient/u.test(decls)) {
      const width = Number(/width:\s*(\d+)px/u.exec(decls)?.[1] ?? Number.NaN)
      const height = Number(/height:\s*(\d+)px/u.exec(decls)?.[1] ?? Number.NaN)
      if (width === canvas.width && height === canvas.height) {
        result.满屏斜纹 += 1
        detail.push(`满屏斜纹层 ${element.classes.join('.')}`)
      }
    }
    // 圆环
    if (/border-radius:\s*50%/u.test(decls) && /border:\s*\d+px\s+solid/u.test(decls)) {
      result.圆环 += 1
      detail.push(`圆环层 ${element.classes.join('.')}`)
    }
    // 文字视觉状态（描边 / 斜纹填充 / 实心）
    if (element.bind !== null) {
      const strokeWidth = Number(/-webkit-text-stroke:\s*(\d+)px/u.exec(decls)?.[1] ?? 0)
      const transparentFill = /text-fill-color:\s*transparent|color:\s*transparent/u.test(decls)
      const hatch = /background-clip:\s*text|-webkit-background-clip:\s*text/u.test(decls)
      const state = hatch ? 'hatch' : (strokeWidth > 0 && transparentFill ? 'outline' : 'solid')
      const set = states.get(element.bind) ?? new Set()
      set.add(state)
      states.set(element.bind, set)
    }
    // 巨字横穿
    const fontSize = Number(/font-size:\s*(\d+)px/u.exec(decls)?.[1] ?? 0)
    if (fontSize >= bigFont) {
      for (const animation of element.animations) {
        if (!animation.endsWith('-tf')) continue
        const body = keyframes.get(animation) ?? ''
        const xs = []
        for (const move of body.matchAll(/translate(?:3d|X)?\(\s*(-?[\d.]+)px/gu)) xs.push(Number(move[1]))
        if (xs.length >= 2 && Math.abs(Math.max(...xs) - Math.min(...xs)) >= bigTravel) {
          result.巨字横穿 += 1
          detail.push(`巨字横穿 ${element.classes.join('.')}（${fontSize}px）`)
          break
        }
      }
    }
  }

  const multiStateKeys = [...states.entries()].filter(([, set]) => set.size >= 2)
  const triStateKeys = [...states.entries()].filter(([, set]) => set.size >= 3)
  if (triStateKeys.length > 0 && multiStateKeys.length <= 1) {
    result.三态字 = triStateKeys.length
    detail.push(`三态字 ${triStateKeys.map(([key]) => key).join('/')}`)
  }
  if (multiStateKeys.length >= 2) {
    result.逐字描边 = multiStateKeys.length
    detail.push(`逐字描边 ${multiStateKeys.map(([key]) => key).join('/')}`)
  }
  return { motifs: result, detail }
}

/** 模板指纹：关键帧名集合 + 槽位键集合。 */
export function fingerprintOf(html) {
  const keyframes = [...new Set([...html.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/gu)].map((m) => m[1]))].sort()
  const slots = [...new Set([...html.matchAll(/data-bind="([^"]+)"/gu)].map((m) => m[1]))].sort()
  return { keyframes, slots }
}

function jaccard(a, b) {
  if (a.length === 0 || b.length === 0) return 0
  const setB = new Set(b)
  let inter = 0
  for (const item of a) if (setB.has(item)) inter += 1
  return inter / new Set([...a, ...b]).size
}

/**
 * 判断某一镜抄的是哪个模板：动态镜比关键帧名，静态镜比槽位键。
 * 相似度低于 `minTemplateScore` 判「自写」。
 */
export function matchTemplate(fingerprint, candidates) {
  const dynamic = fingerprint.keyframes.length > 0
  let best = { name: '自写', score: 0 }
  for (const candidate of candidates) {
    const candidateDynamic = candidate.fingerprint.keyframes.length > 0
    if (dynamic !== candidateDynamic) continue
    const score = dynamic
      ? jaccard(fingerprint.keyframes, candidate.fingerprint.keyframes)
      : jaccard(fingerprint.slots, candidate.fingerprint.slots)
    if (score > best.score) best = { name: candidate.name, score }
  }
  if (best.score < QUOTA.minTemplateScore) return { name: '自写', score: best.score }
  return best
}

/* ---------------------------------------------------------------- 镜 / 成片模型 */

/** 一镜的静态模型（时间轴 + 色板 + 槽位 + 母题 + 模板归属）。 */
export function shotModel(html, templateCandidates = []) {
  const canvasMatch = /data-canvas="(\d+)x(\d+)"/u.exec(html)
  const secondsMatch = /data-shot-seconds="([\d.]+)"/u.exec(html)
  const canvas = canvasMatch === null
    ? { width: 1920, height: 1080 }
    : { width: Number(canvasMatch[1]), height: Number(canvasMatch[2]) }
  const seconds = secondsMatch === null ? 0 : Number(secondsMatch[1])
  const palette = rootPalette(html)
  // 色板口径只认「页面真的用到的色」：未引用变量不进 paletteSet（见 usedPalette 注释）。
  const used = usedPalette(html)
  const fingerprint = fingerprintOf(html)
  const { motifs, detail } = detectMotifs(html, canvas)
  let timeline = { gaps: [], stripes: [] }
  try {
    timeline = auditTimeline(html)
  } catch {
    /* 页面缺 data-shot-seconds：时间轴自检跳过，其余检查照跑 */
  }
  const template = matchTemplate(fingerprint, templateCandidates)
  const kind = paletteKind(used)
  const background = backgroundOf(parseShotCss(html).rules, palette)
  return {
    canvas,
    seconds,
    palette,
    paletteKind: kind,
    paletteSet: kind === 'hex'
      ? [...new Set([...used.values()].filter((value) => value.startsWith('#')))].sort()
      : [],
    background: background?.hex ?? null,
    backgroundFrom: background?.from ?? null,
    slots: fingerprint.slots,
    keyframes: fingerprint.keyframes,
    motifs,
    motifDetail: detail,
    template: template.name,
    templateScore: Number(template.score.toFixed(3)),
    timeline,
  }
}

/* ------------------------------------------------------------------ 抽帧判定 */

/**
 * 判定一帧属于哪一类：
 * - `solid`：整屏一个颜色（纯底色空拍）；
 * - `stripes`：两个颜色且每行有多次交替（满屏斜纹无字帧）；
 * - `content`：其它（有图形或文字，视为有信息）。
 *
 * 判据是「主色聚类 + 行内交替次数」：
 * 1. 先把像素归到最近的代表色——有整片色板就用色板，没有就自己从量化直方图里聚类。
 *    H.264 压缩会把斜纹边界混成一圈过渡像素，直接数「颜色个数」会把红/藏青这类
 *    近似色算成好几种，聚类才能把它们合并回一个色簇；
 * 2. 一个色簇占满 ≥97% ⇒ 纯色；两个色簇各占 ≥15% 且第三个几乎为 0 ⇒ 可能是条纹，
 *    再用「每行交替次数」区分条纹（每行切很多次）与两块色块（每行只切一两次）。
 *
 * 宁可漏判也不误报：误报会把有内容的帧当成空拍、逼着 agent 做无谓返工。
 */
/** 把色板里彼此距离小于阈值的近色合并成一个代表色（保留先出现的）。 */
export function mergeNearColors(colors, minDistance = 48) {
  const kept = []
  for (const color of colors) {
    if (kept.every((other) => colorDistance(other, color) >= minDistance)) kept.push(color)
  }
  return kept
}

export function classifyFrame(rgb, width, height, palette = null) {
  const total = width * height
  if (total === 0) return { kind: 'content', coverage: 0, colors: [] }

  // ① 代表色：有整片色板就用色板，没有就取量化直方图的头几个桶并按相近度合并
  //    色板里的近色必须先合并：底色被拆成两簇（各 ~50%）会被当成「两色高频交替」→ 误判满屏斜纹。
  const reps = []
  if (palette !== null && palette.length > 0) {
    for (const color of mergeNearColors(palette, 48)) reps.push([color[0], color[1], color[2]])
  } else {
    const buckets = new Map()
    for (let i = 0; i < total; i += 1) {
      const o = i * 3
      const key = ((rgb[o] >> 4) << 8) | ((rgb[o + 1] >> 4) << 4) | (rgb[o + 2] >> 4)
      buckets.set(key, (buckets.get(key) ?? 0) + 1)
    }
    const ranked = [...buckets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
    for (const [key] of ranked) {
      const rep = [((key >> 8) & 0xf) * 16 + 8, ((key >> 4) & 0xf) * 16 + 8, (key & 0xf) * 16 + 8]
      if (reps.every((other) => colorDistance(other, rep) >= 48)) reps.push(rep)
    }
  }
  if (reps.length === 0) return { kind: 'content', coverage: 0, colors: [] }

  // ② 归簇：色板外像素（离最近代表色 > 48）归独立「其他」簇，不能吞进最近色板色——
  //    否则文字/图形用了色板外的色（如主题前景色、低对比度暗灰 UI）会被吞成底色 → 整帧误判纯色。
  //    阈值 48 与近色合并同口径：底色上的压缩噪声（±10 级）仍归底色，肉眼可见的暗灰内容（#444 距 #111210 ≈ 88）进「其他」簇。
  const offIndex = reps.length
  const assignment = new Uint8Array(total)
  const counts = new Array(reps.length + 1).fill(0)
  let off = 0
  for (let i = 0; i < total; i += 1) {
    const o = i * 3
    const pixel = [rgb[o], rgb[o + 1], rgb[o + 2]]
    let best = 0
    let bestDistance = Number.POSITIVE_INFINITY
    for (let k = 0; k < reps.length; k += 1) {
      const d = colorDistance(pixel, reps[k])
      if (d < bestDistance) {
        bestDistance = d
        best = k
      }
    }
    if (palette !== null && bestDistance > 48) {
      off += 1
      assignment[i] = offIndex
      counts[offIndex] += 1
      continue
    }
    assignment[i] = best
    counts[best] += 1
  }
  const offRatio = off / total

  const ranked = counts
    .map((count, index) => ({ index, count, ratio: count / total }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.ratio - a.ratio)
  const top = ranked.slice(0, 3).map((entry) => ({
    index: entry.index,
    ratio: Number(entry.ratio.toFixed(4)),
    rgb: reps[entry.index] ?? null,
  }))

  // ③ 行结构：数每一行里颜色切换了几次
  //    - 整屏纯色：没有任何一行出现切换（0 次）
  //    - 满屏斜纹：每一行都切很多次（≥4 次）
  //    - 大字压在底色上：只有字所在的那几行有切换，其余行是纯底色
  const rows = Math.min(height, 240)
  let transitions = 0
  let rowsWithMany = 0
  let rowsWithAny = 0
  for (let y = 0; y < rows; y += 1) {
    let rowTransitions = 0
    const base = y * width
    for (let x = 1; x < width; x += 1) {
      if (assignment[base + x] !== assignment[base + x - 1]) rowTransitions += 1
    }
    transitions += rowTransitions
    if (rowTransitions > 0) rowsWithAny += 1
    if (rowTransitions >= 4) rowsWithMany += 1
  }
  const perRow = Number((transitions / rows).toFixed(2))
  const stats = {
    coverage: top[0].ratio,
    colors: top,
    perRow,
    rowsWithMany,
    rowsWithAny,
    rows,
    offRatio: Number(offRatio.toFixed(4)),
  }

  // 纯色：主色几乎铺满，且没有任何一行出现第二种颜色（字/图形都会打破这一点）
  if (top[0].ratio >= 0.97 && rowsWithAny <= 1) {
    return { kind: 'solid', ...stats }
  }
  const second = top[1]
  const third = top[2]
  // 「其他」簇是色板外的内容色，不算纯色两色之一
  const secondIsOff = second !== undefined && second.index === offIndex
  const twoColor = second !== undefined && !secondIsOff && second.ratio >= 0.15 && (third === undefined || third.ratio <= 0.02)
  if (!twoColor) {
    return { kind: 'content', ...stats }
  }
  const twoColorStats = { ...stats, coverage: top[0].ratio + second.ratio }
  // 满屏斜纹是「两色各占近半 + 行内高频交替」；暗底 UI 面板（底色 31% / 面板 68%）虽然也是两色、
  // 每行也切换很多次，但两色明显不均衡 → 不能判斜纹（2026-12-25 brand3 43.4s 误报）。
  const balanced = top[0].ratio >= 0.4 && second.ratio >= 0.4
  if (balanced && rowsWithMany / rows >= 0.8) {
    return { kind: 'stripes', ...twoColorStats }
  }
  if (rowsWithAny === 0) {
    // 整行整块的两色分割（不是条纹），同样没有信息
    return { kind: 'split', ...twoColorStats }
  }
  return { kind: 'content', ...twoColorStats }
}

function colorDistance(a, b) {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)
}

/** 把逐帧结果并成「无字帧时段」。 */
export function emptySpans(frames, frameSeconds, maxSeconds = QUOTA.maxEmptyFrameSec) {
  const spans = []
  let cursor = null
  frames.forEach((frame, index) => {
    const empty = frame.kind === 'solid' || frame.kind === 'stripes' || frame.kind === 'split'
    if (empty) {
      if (cursor === null) cursor = { start: index * frameSeconds, end: (index + 1) * frameSeconds, kind: frame.kind }
      else {
        cursor.end = (index + 1) * frameSeconds
        if (frame.kind !== 'solid') cursor.kind = frame.kind
      }
    } else if (cursor !== null) {
      spans.push(cursor)
      cursor = null
    }
  })
  if (cursor !== null) spans.push(cursor)
  return spans
    .map((span) => ({ ...span, seconds: Number((span.end - span.start).toFixed(3)) }))
    .filter((span) => span.seconds > maxSeconds)
}

const EMPTY_KIND_TEXT = {
  solid: '纯底色无字',
  stripes: '整屏斜纹无字',
  split: '两色分割无字',
}

/* -------------------------------------------------------------- 成片抽帧（ffmpeg） */

function resolveFfmpeg() {
  const candidates = []
  const envPath = process.env.FFMPEG_PATH
  if (envPath !== undefined && envPath.length > 0) candidates.push(envPath)
  candidates.push('ffmpeg')
  try {
    const required = createRequire(import.meta.url)('ffmpeg-static')
    if (typeof required === 'string' && required.length > 0) candidates.push(required)
  } catch {
    /* ffmpeg-static 不在依赖里就跳过 */
  }
  for (const candidate of candidates) {
    if (candidate === 'ffmpeg' || existsSync(candidate)) return candidate
  }
  return null
}

function runFfmpeg(ffmpeg, args, { maxBuffer = 1024 * 1024 * 1024, allowFail = false } = {}) {
  return new Promise((ok, fail) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks = []
    let size = 0
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBuffer) {
        child.kill('SIGKILL')
        fail(new Error('ffmpeg 输出超过上限'))
        return
      }
      chunks.push(chunk)
    })
    child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
    child.on('error', fail)
    child.on('close', (code) => {
      if (code === 0 || allowFail === true) ok({ stdout: Buffer.concat(chunks), stderr, code })
      else fail(new Error(`ffmpeg 退出码 ${code}：${stderr.slice(-400)}`))
    })
  })
}

/** 读成片尺寸与时长（ffmpeg 的 stderr 里就有，不额外依赖 ffprobe）。 */
export async function probeVideo(ffmpeg, videoPath) {
  const probe = await runFfmpeg(ffmpeg, ['-hide_banner', '-i', videoPath], { allowFail: true })
  const text = probe.stderr
  const size = /Video:.*?(\d{2,5})x(\d{2,5})/u.exec(text)
  const duration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/u.exec(text)
  if (size === null) return null
  return {
    width: Number(size[1]),
    height: Number(size[2]),
    duration: duration === null ? 0 : Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]),
  }
}

/**
 * 流式读取 rawvideo 逐帧回调（不把整段输出攒进内存）。
 * `maxFrames` 到顶即停；帧数 > 0 时 ffmpeg 被信号杀不算失败（已抽够）。
 */
function streamRawFrames(ffmpeg, args, { frameBytes, maxFrames, onFrame }) {
  return new Promise((ok, fail) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let pending = Buffer.alloc(0)
    let stderr = ''
    let count = 0
    let callbackError = null
    let settled = false
    const reject = (error) => {
      if (settled) return
      settled = true
      fail(error)
    }
    child.stdout.on('data', (chunk) => {
      if (callbackError !== null || settled) return
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk])
      while (pending.length >= frameBytes && count < maxFrames) {
        const frame = pending.subarray(0, frameBytes)
        pending = pending.subarray(frameBytes)
        count += 1
        try {
          onFrame(frame, count - 1)
        } catch (error) {
          callbackError = error
          child.kill('SIGKILL')
          return
        }
      }
      if (count >= maxFrames) child.kill('SIGKILL')
    })
    child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code) => {
      if (settled) return
      if (callbackError !== null) return reject(callbackError)
      if (code !== 0 && count === 0) {
        return reject(new Error(`ffmpeg 退出码 ${String(code)}：${stderr.slice(-400)}`))
      }
      settled = true
      ok({ count, stderr })
    })
  })
}

/**
 * 成片每 0.2s 抽一帧做「纯色 / 纯斜纹无字」判定。
 * 抽帧时缩到 640 宽：够分辨整屏纯色与斜纹，又不至于把内存吃光。
 * 逐帧流式分类（2026-12-25）：整段 rawvideo 攒进内存时 1088×1920 / 60s 片约 650MB，
 * 超过 512MB 上限被跳过（da5f7832 4/4 次 FILM-SKIP）；流式后内存只与单帧大小有关。
 */
export async function inspectFilm(videoPath, { ffmpegPath, frameSeconds = 0.2, maxFrames = 900, palette = null } = {}) {
  const ffmpeg = ffmpegPath ?? resolveFfmpeg()
  if (ffmpeg === null) return { available: false, reason: '找不到 ffmpeg（设 FFMPEG_PATH 或装 ffmpeg-static）', frames: [] }
  const probe = await probeVideo(ffmpeg, videoPath)
  if (probe === null) return { available: false, reason: '读不出成片尺寸', frames: [] }
  const width = Math.min(640, probe.width)
  const height = Math.max(2, Math.round((probe.height * width) / probe.width / 2) * 2)
  const frameBytes = width * height * 3
  if (frameBytes <= 0) return { available: false, reason: '成片尺寸非法', frames: [] }
  const fps = 1 / frameSeconds
  const frames = []
  await streamRawFrames(
    ffmpeg,
    [
      '-v', 'error', '-i', videoPath,
      '-vf', `fps=${fps},scale=${width}:${height}`,
      '-frames:v', String(maxFrames),
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
    ],
    { frameBytes, maxFrames, onFrame: (slice) => { frames.push(classifyFrame(slice, width, height, palette)) } },
  )
  return { available: true, frames, frameSeconds, width, height, sourceWidth: probe.width, sourceHeight: probe.height, duration: probe.duration }
}

/* ------------------------------------------------------------------ 整片拼条 */

/**
 * 拼条图落点：`--out` 没传（空串 / undefined）时回落到 `build/code-video-strip.jpg`。
 *
 * 2026-12-22（真机 session-bebec564）：CLI 传 `stripOut: argOf('--out', '')`，空串
 * 走 `??` 不回退 → ffmpeg 输出路径为空 →「整片拼条：生成失败」。空串必须按缺省处理。
 */
export function stripOutputPath(root, stripOut) {
  return typeof stripOut === 'string' && stripOut !== '' ? stripOut : join(root, 'build', 'code-video-strip.jpg')
}

/**
 * 整片 strip 计划：每镜取首 / 中 / 尾三帧，拼成一张拼条。
 * 首尾各留 0.12s 余量，避免取到切点上的过渡帧。
 */
export function planStrip(shots) {
  const plan = []
  let offset = 0
  for (const shot of shots) {
    const seconds = shot.seconds > 0 ? shot.seconds : 1
    const start = offset
    const mid = start + seconds / 2
    const end = Math.max(start + 0.24, start + seconds - 0.12)
    plan.push({ shotId: shot.shotId, label: '首', t: Number((start + 0.12).toFixed(3)) })
    plan.push({ shotId: shot.shotId, label: '中', t: Number(mid.toFixed(3)) })
    plan.push({ shotId: shot.shotId, label: '尾', t: Number(end.toFixed(3)) })
    offset = start + seconds
  }
  return { frames: plan, duration: Number(offset.toFixed(3)) }
}

/** 用 ffmpeg 把上面计划的帧抽出来并拼成一张图。 */
export async function renderStrip(videoPath, plan, outPath, { ffmpegPath, columns = 3 } = {}) {
  const ffmpeg = ffmpegPath ?? resolveFfmpeg()
  if (ffmpeg === null) return { ok: false, reason: '找不到 ffmpeg' }
  const rows = Math.max(1, Math.ceil(plan.frames.length / columns))
  const select = plan.frames
    .map((frame) => `gte(t,${frame.t})*lt(t,${frame.t + 0.06})`)
    .join('+')
  const filter = `select='${select}',scale=480:-2,tile=${columns}x${rows}:padding=6:margin=8:color=#101010`
  await mkdir(dirname(outPath), { recursive: true })
  await runFfmpeg(ffmpeg, ['-v', 'error', '-y', '-i', videoPath, '-vf', filter, '-fps_mode', 'passthrough', '-frames:v', '1', '-q:v', '3', outPath])
  return { ok: true, path: outPath, rows, columns, count: plan.frames.length }
}

/* ------------------------------------------------------------------- 各项检查 */

const finding = (level, id, title, detail, fix) => ({ level, id, title, detail, fix })

/**
 * 各镜色板是否一致。
 *
 * 两种口径分开看：
 * - `hex`（这一镜自定义了 `--src-N` 色板）：参与比对；
 * - `theme`（这一镜跟整片主题走，没有本地色板）：不参与集合比对。
 * 两种口径混用判 WARN——那意味着「一半镜自己定色、一半镜跟主题」，观众能看出分界。
 *
 * 判红只认**底色跳了**（PALETTE-BG）：整片底色一换，观众的「这是同一条片子」的感觉就断了。
 * 色板集合有增删只判 WARN（PALETTE-DRIFT）——每镜多带一个本地强调色是常见做法
 * （真机 2026-12-21 10:14 的 8 镜自写科普片就是：底色统一、每镜一个自己的强调色），
 * 拿它判红只会逼着 agent 做无谓返工。**宁可漏判也不误报**：误报会把好片判成坏片。
 */
/** 底色比较的色距容差：近黑/近白之间（#000 vs #111210 距离 29）不算跳色；真跳色远大于此。 */
export const BG_TOLERANCE = 32

function hexToRgb(hex) {
  if (typeof hex !== 'string') return null
  const raw = hex.trim().toLowerCase()
  const full = /^#[0-9a-f]{3}$/u.test(raw)
    ? `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`
    : raw
  if (!/^#[0-9a-f]{6}$/u.test(full)) return null
  return [Number.parseInt(full.slice(1, 3), 16), Number.parseInt(full.slice(3, 5), 16), Number.parseInt(full.slice(5, 7), 16)]
}

export function backgroundDistance(a, b) {
  const left = hexToRgb(a)
  const right = hexToRgb(b)
  if (left === null || right === null) return Number.POSITIVE_INFINITY
  return colorDistance(left, right)
}

export function paletteFindings(shots) {
  const findings = []
  if (shots.length === 0) return findings
  const custom = shots.filter((shot) => shot.paletteKind === 'hex')
  const themed = shots.filter((shot) => shot.paletteKind !== 'hex')
  if (custom.length > 0 && themed.length > 0) {
    findings.push(finding(
      'WARN',
      'PALETTE-MIXED',
      '色板口径混用：部分镜自定义色板，部分镜跟整片主题走',
      `自定义色板：${custom.map((shot) => shot.shotId).join('、')}；跟主题：${themed.map((shot) => shot.shotId).join('、')}`,
      '整片要么统一用主题色，要么统一用同一套 `--src-N`；混着走观众能看出分界（§0.2 第 4 条）',
    ))
  }
  if (custom.length === 0) return findings
  const base = custom[0]
  const drifted = []
  for (const shot of custom.slice(1)) {
    // ① 底色跳了 —— 判红（近色容差 BG_TOLERANCE 内算同底色）
    if (base.background !== null && base.background !== undefined
      && shot.background !== null && shot.background !== undefined
      && backgroundDistance(base.background, shot.background) > BG_TOLERANCE) {
      findings.push(finding(
        'FAIL',
        'PALETTE-BG',
        `${shot.shotId} 的底色与 ${base.shotId} 不一致`,
        `${base.shotId} 底色 ${base.background}；${shot.shotId} 底色 ${shot.background}`,
        '整片底色只定一次（母题表里写死），各镜 `:root` 逐镜对齐；底色一换，观众就看不出这是同一条片子（§0.2 第 4 条）',
      ))
      continue
    }
    // ② 本地色板有增删 —— 只告警
    const missing = base.paletteSet.filter((color) => !shot.paletteSet.includes(color))
    const extra = shot.paletteSet.filter((color) => !base.paletteSet.includes(color))
    if (missing.length > 0 || extra.length > 0) {
      drifted.push(`${shot.shotId}（多 ${extra.join(' ') || '无'} / 少 ${missing.join(' ') || '无'}）`)
    }
  }
  if (drifted.length > 0) {
    findings.push(finding(
      'WARN',
      'PALETTE-DRIFT',
      '各镜本地色板有增删（底色仍一致）',
      drifted.join('；'),
      '底色一致就不算跳片；本地多一个强调色是常见做法。若要整片严格同色板，把多出来的色并回母题表那一套。',
    ))
  }
  return findings
}

/** 模板配额 + 母题次数 + 位置匹配（`code-video-planning.md` §0.2）。 */
export function quotaFindings(shots, catalogByName = new Map()) {
  const findings = []
  const kinds = [...new Set(shots.map((shot) => shot.template))]
  const real = kinds.filter((kind) => kind !== '自写')
  if (real.length > QUOTA.maxTemplateKinds) {
    findings.push(finding(
      'FAIL',
      'QUOTA-KINDS',
      `整片用了 ${real.length} 种模板（上限 ${QUOTA.maxTemplateKinds} 种）`,
      real.join(' / '),
      '整片 ≤2 种模板（上限 3 种，主模板 ≥50% 镜）；多出来的镜回 §0.1 重排，别逐镜返工',
    ))
  } else if (real.length > QUOTA.idealTemplateKinds) {
    findings.push(finding(
      'WARN',
      'QUOTA-KINDS',
      `整片用了 ${real.length} 种模板（常态是 ≤2 种）`,
      real.join(' / '),
      '确认每种模板都有不可替代的理由；否则并回主模板',
    ))
  }

  // 相邻镜同模板 / 同模板超过 2 镜
  for (let i = 1; i < shots.length; i += 1) {
    if (shots[i].template === shots[i - 1].template && shots[i].template !== '自写') {
      findings.push(finding(
        'FAIL',
        'QUOTA-ADJACENT',
        `相邻两镜用了同一个模板（${shots[i - 1].shotId} / ${shots[i].shotId}）`,
        `模板：${shots[i].template}`,
        '相邻镜不得同模板；换模板或把其中一镜改成自写版式',
      ))
    }
  }
  const perTemplate = new Map()
  for (const shot of shots) {
    if (shot.template === '自写') continue
    perTemplate.set(shot.template, (perTemplate.get(shot.template) ?? 0) + 1)
  }
  for (const [name, count] of perTemplate) {
    if (count > QUOTA.maxShotsPerTemplate) {
      findings.push(finding(
        'FAIL',
        'QUOTA-COUNT',
        `模板 ${name} 用了 ${count} 镜（同模板全片最多 ${QUOTA.maxShotsPerTemplate} 镜）`,
        shots.filter((s) => s.template === name).map((s) => s.shotId).join(' / '),
        '换成别的版式，或让其中一镜自写（§0.2 第 1 条）',
      ))
    }
  }
  // 主模板占比
  if (shots.length >= 2 && perTemplate.size > 0) {
    const main = [...perTemplate.entries()].sort((a, b) => b[1] - a[1])[0]
    const ratio = main[1] / shots.length
    if (ratio < QUOTA.minMainRatio) {
      findings.push(finding(
        'WARN',
        'QUOTA-MAIN',
        `主模板只占 ${Math.round(ratio * 100)}%（下限 ${Math.round(QUOTA.minMainRatio * 100)}%）`,
        `主模板 ${main[0]}：${main[1]}/${shots.length} 镜`,
        '整片要有贯穿感：主模板 ≥50% 镜，其余镜在同一套版式语言里换结构',
      ))
    }
  }

  // 母题计数与连用
  for (const motif of MOTIFS) {
    const hits = shots.filter((shot) => (shot.motifs[motif] ?? 0) > 0)
    if (hits.length > QUOTA.maxMotifPerFilm) {
      findings.push(finding(
        'FAIL',
        'MOTIF-COUNT',
        `母题「${motif}」整片出现 ${hits.length} 次（上限 ${QUOTA.maxMotifPerFilm} 次）`,
        hits.map((s) => `${s.shotId}(${s.motifs[motif]} 处)`).join(' / '),
        `强母题每片各 ≤${QUOTA.maxMotifPerFilm} 次；把多出来的镜换成弱动效版式（§0.2 第 2 条）`,
      ))
    }
    for (let i = 1; i < hits.length; i += 1) {
      if (hits[i].shotId === hits[i - 1].shotId) continue
      const gap = shots.indexOf(hits[i]) - shots.indexOf(hits[i - 1])
      if (gap === 1) {
        findings.push(finding(
          'FAIL',
          'MOTIF-ADJACENT',
          `母题「${motif}」在相邻两镜连用（${hits[i - 1].shotId} / ${hits[i].shotId}）`,
          '强母题不得连用',
          '中间插一镜弱动效镜，或把其中一镜的母题去掉（§0.2 第 2 条）',
        ))
      }
    }
  }

  // 位置匹配 + 静态底版不做完整镜
  shots.forEach((shot, index) => {
    const position = index === 0 ? 'hook' : (index === shots.length - 1 ? 'outro' : 'mid')
    const entry = catalogByName.get(shot.template)
    if (entry === undefined) return
    if (entry.position.includes(position)) return
    findings.push(finding(
      'WARN',
      'POSITION',
      `${shot.shotId} 用 ${shot.template}（适合 ${entry.position.join('/')}）做${position === 'hook' ? '钩子' : position === 'outro' ? '收尾' : '中段'}镜`,
      `模板 ${shot.template} 的「适合位置」是 ${entry.position.join('/')}`,
      '按模板的适合位置选镜；口号类模板不做中段数据镜（§0.2 第 6 条）',
    ))
    if (entry.fullShot !== true && shot.seconds > 1) {
      findings.push(finding(
        'FAIL',
        'STATIC-AS-SHOT',
        `${shot.shotId} 把静态底版 ${shot.template} 当成完整镜用了`,
        `该模板只有 ${entry.duration}s（原片 1–4 帧定格）`,
        '静态底版只做片段/底版，不做完整镜（§0.2 第 6 条）',
      ))
    }
  })
  return findings
}

/** 逐镜时间轴自检（空拍 + 满屏斜纹超时）。 */
export function timelineFindings(shots) {
  const findings = []
  for (const shot of shots) {
    for (const gap of shot.timeline.gaps) {
      findings.push(finding(
        'FAIL',
        'EMPTY-GAP',
        `${shot.shotId} 有 ${fmt(gap.seconds)}s 空拍（${gap.kind === 'stripes' ? '纯斜纹/被斜纹盖住' : '纯底色无字'}）`,
        `${fmt(gap.start)}–${fmt(gap.end)}s（${fmt(gap.startPct, 1)}%–${fmt(gap.endPct, 1)}%）${gap.next === null ? '' : `；下一层 ${gap.next.layer} 从 ${fmt(gap.next.startPct, 3)}% 入场`}`,
        gap.next === null
          ? '把盖住的斜纹/底色层压短，或补一层文字撑住'
          : `把 ${gap.next.layer} 的入场百分比从 ${fmt(gap.next.startPct, 3)}% 提前到 ≤ ${fmt(gap.startPct, 3)}%，或补一层文字`,
      ))
    }
    for (const stripe of shot.timeline.stripes) {
      if (!stripe.tooLong) continue
      findings.push(finding(
        'FAIL',
        'STRIPE-LONG',
        `${shot.shotId} 的满屏斜纹 ${stripe.layer} 可见 ${fmt(stripe.seconds)}s（上限 0.35s）`,
        `窗口 ${stripe.windows.map((w) => `${fmt(w.startPct, 2)}%–${fmt(w.endPct, 2)}%`).join(', ')}`,
        '用 `code-video-retime.mjs` 重改镜长（默认自动压到 0.35s），或把斜纹层挪到文字层之前当底纹',
      ))
    }
  }
  return findings
}

/** 交付卡字段。 */
export function cardFindings(card) {
  const findings = []
  if (card === null || card === undefined) {
    findings.push(finding('FAIL', 'CARD-MISSING', '没有 deliver/card.json', '交付卡缺失', '跑 `web_render_timeline` 生成交付卡'))
    return findings
  }
  const verdict = card.verdict ?? {}
  if (verdict.deliverable !== true) {
    findings.push(finding('FAIL', 'CARD-VERDICT', '交付卡 verdict.deliverable 不是 true', JSON.stringify(verdict), '先把阻塞项清掉再交付'))
  }
  if (Array.isArray(verdict.blockers) && verdict.blockers.length > 0) {
    findings.push(finding('FAIL', 'CARD-BLOCKERS', `交付卡还有 ${verdict.blockers.length} 个阻塞项`, verdict.blockers.join(' / '), '逐条消掉阻塞项'))
  }
  const pending = card.pending ?? {}
  const issues = typeof pending.openIssues === 'string' ? pending.openIssues.trim() : ''
  if (issues === '' || issues === '（未填）') {
    findings.push(finding(
      pending.deliveredWithGaps === true ? 'FAIL' : 'WARN',
      'CARD-ISSUES',
      '交付卡未决项没填（openIssues 是「（未填）」或空）',
      `deliveredWithGaps=${String(pending.deliveredWithGaps)}`,
      '有 gap 就把 gap 写进 openIssues；没有 gap 就写「无」——别让交付卡自相矛盾',
    ))
  }
  const duration = card.durationCheck ?? {}
  if (typeof duration.deltaSec === 'number' && typeof duration.toleranceSec === 'number' && Math.abs(duration.deltaSec) > duration.toleranceSec) {
    findings.push(finding(
      'FAIL',
      'CARD-DURATION',
      `成片时长 ${duration.actualDurationSec}s 与目标 ${duration.targetDurationSec}s 差 ${fmt(duration.deltaSec)}s（容差 ${duration.toleranceSec}s）`,
      `deltaSec=${duration.deltaSec}`,
      '改镜长或改故事板目标时长后重渲',
    ))
  }
  const loudness = card.loudnessCheck ?? {}
  if (loudness.audioMissing === true) {
    findings.push(finding('FAIL', 'LOUDNESS-MISSING', '成片没有音轨', 'loudnessCheck.audioMissing=true', '补旁白 / BGM 后重渲'))
  }
  if (typeof loudness.measuredLufs === 'number' && typeof loudness.targetLufs === 'number' && typeof loudness.toleranceLu === 'number') {
    if (Math.abs(loudness.measuredLufs - loudness.targetLufs) > loudness.toleranceLu) {
      findings.push(finding(
        'FAIL',
        'LOUDNESS-LUFS',
        `响度 ${loudness.measuredLufs} LUFS 偏离目标 ${loudness.targetLufs}±${loudness.toleranceLu}`,
        `measuredLufs=${loudness.measuredLufs}`,
        '重新混音（响度校正在 `web_render_timeline` 里做，别手写 ffmpeg）',
      ))
    }
  }
  if (typeof loudness.measuredTruePeakDbtp === 'number' && typeof loudness.truePeakCeilingDbtp === 'number' && loudness.measuredTruePeakDbtp > loudness.truePeakCeilingDbtp) {
    findings.push(finding(
      'FAIL',
      'LOUDNESS-PEAK',
      `真峰 ${loudness.measuredTruePeakDbtp} dBTP 超上限 ${loudness.truePeakCeilingDbtp} dBTP`,
      `measuredTruePeakDbtp=${loudness.measuredTruePeakDbtp}`,
      '加重限幅后重渲',
    ))
  }
  return findings
}

/* --------------------------------------------------------------- 项目级体检 */

function naturalCompare(a, b) {
  return a.localeCompare(b, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' })
}

/**
 * 对一个项目目录做完整质检。
 *
 * @param {string} projectDir 项目根目录（含 web-native/ deliver/ build/）
 * @param {{strip?: boolean, stripOut?: string, frames?: boolean}} options
 */
export async function checkProject(projectDir, options = {}) {
  const findings = []
  const root = resolve(projectDir)
  const shotsDir = join(root, 'web-native')
  const entries = existsSync(shotsDir)
    ? (await readdir(shotsDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      // `_src` 等辅助目录（固定场景镜的源目录、`.DS_Store`）不是镜目录，不能报 SHOT-HTML
      .filter((entry) => !entry.name.startsWith('_') && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort(naturalCompare)
    : []

  if (entries.length === 0) {
    findings.push(finding('FAIL', 'NO-SHOTS', '项目里没有 web-native/<shotId>/index.html', `目录：${shotsDir}`, '确认项目路径与路线（web-native 才有镜目录）'))
    return { root, shots: [], findings, summary: summarize(findings), strip: null }
  }

  // 模板候选（用于识别「这镜抄了哪个模板」）
  let candidates = []
  let catalogByName = new Map()
  const catalogPath = join(TEMPLATE_DIR, 'catalog.json')
  if (existsSync(catalogPath)) {
    const catalog = JSON.parse(await readFile(catalogPath, 'utf8'))
    catalogByName = new Map((catalog.templates ?? []).map((entry) => [entry.name, entry]))
    candidates = []
    for (const entry of catalog.templates ?? []) {
      const htmlPath = join(TEMPLATE_DIR, entry.file)
      if (!existsSync(htmlPath)) continue
      candidates.push({ name: entry.name, fingerprint: fingerprintOf(await readFile(htmlPath, 'utf8')) })
    }
  }

  const shots = []
  for (const shotId of entries) {
    const htmlPath = join(shotsDir, shotId, 'index.html')
    if (!existsSync(htmlPath)) {
      findings.push(finding('FAIL', 'SHOT-HTML', `${shotId} 没有 index.html`, htmlPath, '镜目录要齐 index.html / data.json / tokens.css'))
      continue
    }
    const html = await readFile(htmlPath, 'utf8')
    const model = shotModel(html, candidates)
    shots.push({ shotId, ...model, htmlPath })
  }

  // 逐镜时间轴 + 色板 + 配额 + 母题
  findings.push(...timelineFindings(shots))
  findings.push(...paletteFindings(shots))
  findings.push(...quotaFindings(shots, catalogByName))

  // J5 评审大图
  for (const shot of shots) {
    const j5 = join(root, 'build', 'web-native', `${shot.shotId}-snapshot-large.jpg`)
    if (!existsSync(j5)) {
      findings.push(finding(
        'WARN',
        'J5-MISSING',
        `${shot.shotId} 没有 J5 评审大图`,
        j5,
        '跑 `web_render_shot({ quality: "high" })` 出评审拼版图（§7.7 逐镜自评的取证入口）',
      ))
    }
  }

  // 交付卡
  const cardPath = join(root, 'deliver', 'card.json')
  let card = null
  if (existsSync(cardPath)) {
    try {
      card = JSON.parse(await readFile(cardPath, 'utf8'))
    } catch (error) {
      findings.push(finding('FAIL', 'CARD-BROKEN', 'deliver/card.json 解析失败', String(error), '重渲一次生成新的交付卡'))
    }
  }
  findings.push(...cardFindings(card))

  // 成片抽帧（用整片色板归簇，压缩噪点不会把同一种颜色拆成好几种）
  const filmPath = join(root, 'deliver', 'final.mp4')
  const customShots = shots.filter((shot) => shot.paletteKind === 'hex')
  const mixedKinds = customShots.length > 0 && customShots.length !== shots.length
  const filmPalette = [...new Set(customShots.flatMap((shot) => shot.paletteSet))].map((hex) => [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ])
  // 色板口径混用时不给色板：让抽帧判定自己聚类，避免把主题色当成「不在色板内」
  const filmPaletteArg = mixedKinds || filmPalette.length === 0 ? null : filmPalette
  let film = { available: false, reason: '没有 deliver/final.mp4', frames: [] }
  if (existsSync(filmPath) && options.frames !== false) {
    try {
      film = await inspectFilm(filmPath, { palette: filmPaletteArg })
    } catch (error) {
      film = { available: false, reason: `抽帧失败：${String(error)}`, frames: [] }
    }
    if (film.available) {
      const spans = emptySpans(film.frames, film.frameSeconds)
      for (const span of spans) {
        findings.push(finding(
          'FAIL',
          'EMPTY-FRAME',
          `成片有 ${fmt(span.seconds)}s ${EMPTY_KIND_TEXT[span.kind] ?? '无字'}帧（${fmt(span.start)}–${fmt(span.end)}s）`,
          `抽样间隔 ${film.frameSeconds}s`,
          '按提示把下一层提前、或补一层文字；改完重渲（`code-video-retime.mjs --audit` 先查单镜）',
        ))
      }
      const emptyRatio = film.frames.length === 0
        ? 0
        : film.frames.filter((frame) => frame.kind !== 'content').length / film.frames.length
      if (emptyRatio > QUOTA.maxEmptyRatio && spans.length === 0) {
        findings.push(finding(
          'WARN',
          'EMPTY-RATIO',
          `成片约 ${Math.round(emptyRatio * 100)}% 的抽样帧无字（阈值 ${Math.round(QUOTA.maxEmptyRatio * 100)}%）`,
          `抽样 ${film.frames.length} 帧`,
          '空拍零散但成片偏空，检查镜尾与转场',
        ))
      }
    } else {
      // 抽帧没跑成 ⇒ 成片无字帧检查是盲的：不能按 WARN 放行（2026-12-25 复盘 60% 会话被静默跳过）
      findings.push(finding(
        'FAIL',
        'FILM-SKIP',
        '成片抽帧检查未完成（成片未验，不能当通过）',
        film.reason,
        '装 ffmpeg 或设 FFMPEG_PATH 后重跑；成片抽帧没跑完时「无字帧」检查等于没做',
      ))
    }
  } else if (!existsSync(filmPath)) {
    findings.push(finding('WARN', 'FILM-MISSING', '没有 deliver/final.mp4', filmPath, '跑 `web_render_timeline` 出成片'))
  }

  // 整片 strip
  let strip = null
  if (options.strip === true && existsSync(filmPath)) {
    const plan = planStrip(shots)
    const outPath = stripOutputPath(root, options.stripOut)
    try {
      strip = await renderStrip(filmPath, plan, outPath)
    } catch (error) {
      strip = { ok: false, reason: String(error) }
    }
  }

  return { root, shots, findings, summary: summarize(findings), film, strip, card }
}

function summarize(findings) {
  return {
    fail: findings.filter((f) => f.level === 'FAIL').length,
    warn: findings.filter((f) => f.level === 'WARN').length,
    info: findings.filter((f) => f.level === 'INFO').length,
  }
}

/* -------------------------------------------------------------------- 报告输出 */

export function formatReport(report) {
  const lines = []
  lines.push(`code video 质检：${report.root}`)
  lines.push('')
  lines.push('镜：')
  for (const shot of report.shots) {
    const motifs = MOTIFS.filter((motif) => (shot.motifs[motif] ?? 0) > 0).map((m) => `${m}×${shot.motifs[m]}`).join(' ') || '无强母题'
    lines.push(`  ${shot.shotId}  ${shot.seconds}s  模板 ${shot.template}(${shot.templateScore})  ${shot.paletteSet.join(' ')}  ${motifs}`)
  }
  lines.push('')
  if (report.findings.length === 0) {
    lines.push('✅ 没有发现问题')
  } else {
    for (const item of report.findings) {
      const icon = item.level === 'FAIL' ? '❌' : item.level === 'WARN' ? '⚠️' : 'ℹ️'
      lines.push(`${icon} [${item.id}] ${item.title}`)
      lines.push(`   ${item.detail}`)
      if (item.fix !== undefined && item.fix !== '') lines.push(`   → ${item.fix}`)
    }
  }
  lines.push('')
  lines.push(`合计：FAIL ${report.summary.fail} · WARN ${report.summary.warn} · INFO ${report.summary.info}`)
  if (report.strip?.ok === true) {
    lines.push(`整片拼条：${report.strip.path}（${report.strip.count} 格 / ${report.strip.columns} 列）—— 交付前必看：像不像同一个人做的、有无跳戏、母题是否重复`)
  } else if (report.strip === null) {
    lines.push('整片拼条：未生成（没有成片或没带 --strip）')
  } else {
    lines.push(`整片拼条：生成失败（${report.strip.reason ?? '未知原因'}）`)
  }
  return lines.join('\n')
}

/* ---------------------------------------------------------------------- CLI */

async function main() {
  const args = process.argv.slice(2)
  const argOf = (name, fallback) => {
    const i = args.indexOf(name)
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
  }
  const usage = '用法：node skills/canvas-studio-creation/tools/code-video-check.mjs --project <项目目录> [--strip] [--out <拼条图>] [--json] [--no-frames]'
  const project = argOf('--project', '')
  if (project === '') {
    console.error(usage)
    process.exit(1)
  }
  const report = await checkProject(project, {
    strip: args.includes('--strip'),
    stripOut: argOf('--out', '') || undefined,
    frames: !args.includes('--no-frames'),
  })
  if (args.includes('--json')) {
    console.log(JSON.stringify({
      root: report.root,
      shots: report.shots.map((shot) => ({
        shotId: shot.shotId,
        seconds: shot.seconds,
        template: shot.template,
        templateScore: shot.templateScore,
        palette: shot.paletteSet,
        motifs: shot.motifs,
        gaps: shot.timeline.gaps.length,
      })),
      findings: report.findings,
      summary: report.summary,
      strip: report.strip,
    }, null, 2))
  } else {
    console.log(formatReport(report))
  }
  process.exit(report.summary.fail > 0 ? 1 : 0)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
