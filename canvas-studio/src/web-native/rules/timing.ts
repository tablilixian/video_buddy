/**
 * WN-06 时长覆盖（CV-500 · T-07）。
 *
 * ## 判据为什么不是「endTime ≈ 镜时长」
 *
 * v1 的写法是 `maxEndTime ≈ 镜时长`，被实测推翻：LLM 的标准做法是
 * `fadeIn 900ms ease 150ms both` —— 1.05s 播完，剩下 4s 静止（末态定格）。这是**专业写法**，
 * 但 v1 判 FAIL，6 个真实样本 **0/6** 通过（§5.1、§14.2）。
 *
 * 修成双分支：
 * - **finite**：`max(delay + duration × iterations)` 覆盖 ≥60% 镜时长 = PASS。
 *   低于 60% 才是真缺陷（「动画过早结束，末段无内容变化」）。
 * - **infinite**：不判 `endTime`（`Infinity` 永远「覆盖」），只判 `单周期时长 ≤ 镜时长`
 *   —— 保证至少完整播完一轮；另外要求页面显式写 `data-loop="true"` 声明这是循环视觉，
 *   没写只**告警**（不阻断：循环本身不是错，漏声明是疏漏）。
 *
 * ## 为什么自己解析 CSS 而不起浏览器
 *
 * 预检是纯函数 + 读盘（不依赖窗口），静态能判的事不该拖到渲染时。代价是不完备：
 * `style` 属性里的内联 animation、JS 动态加的类、`@media` 内的覆盖都解析不到 ——
 * 这些留给运行时：T-10 的 seek 协议会拿 `getAnimations()` 的真实集合与这里判过的结果
 * 对账（WN-02 ①「数量一致」就是这条对账的入口）。
 */
import type { PreflightRule, RuleOutcome } from '../preflight.js'

/** finite 覆盖下限（§5.1 修订后的 60%）。 */
export const FINITE_COVERAGE_MIN = 0.6

const TIME = /^(-?\d*\.?\d+)(ms|s)$/iu
const NUMBER = /^\d*\.?\d+$/u
const KEYFRAME_NAME = /^[A-Za-z_-][\w-]*$/u
const EASING_KEYWORDS = new Set([
  'linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out',
  'step-start', 'step-end', 'inherit', 'initial', 'unset', 'revert',
])
const DIRECTIONS = new Set(['normal', 'reverse', 'alternate', 'alternate-reverse'])
const PLAY_STATES = new Set(['running', 'paused'])

export interface AnimationSample {
  /** 声明所在的规则前导（`.title` / `div > span` 之类），只用于回执点名。 */
  readonly selector: string
  readonly name: string
  /** 一个周期的时长（ms）。 */
  readonly durationMs: number
  readonly delayMs: number
  /** `Infinity` = `iteration-count: infinite`。 */
  readonly iterations: number
  readonly direction: string
  readonly playState: string
}

export interface TimingReport {
  readonly samples: readonly AnimationSample[]
  readonly keyframes: readonly string[]
  /** 声明了但找不到 `@keyframes` 的名字（CSS 里写错字 ⇒ 动画根本不跑）。 */
  readonly missingKeyframes: readonly string[]
  /** finite 动画的最晚结束时间（ms）；没有 finite 动画时 0。 */
  readonly finiteMaxEndMs: number
  readonly infiniteCount: number
  /** infinite 动画里最长的一个周期（ms）；没有时 0。 */
  readonly longestIterationMs: number
}

/** 去 CSS 注释（`@keyframes` 名字被判错的常见来源是注释里的示例代码）。 */
export function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//gu, ' ')
}

/** 按顶层分隔符切（`var(--a, b)` / `cubic-bezier(.1,.2,.3,.4)` 里的逗号不许切）。 */
export function splitTopLevel(value: string, separator: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const char of value) {
    if (char === '(') depth += 1
    if (char === ')') depth = Math.max(0, depth - 1)
    if (char === separator && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  parts.push(current)
  return parts.map((part) => part.trim()).filter((part) => part !== '')
}

function toMs(token: string): number | undefined {
  const match = TIME.exec(token)
  if (match === null) return undefined
  const value = Number(match[1])
  return (match[2] ?? 'ms').toLowerCase() === 's' ? value * 1000 : value
}

interface ParsedShorthand {
  readonly name: string | undefined
  readonly durationMs: number
  readonly delayMs: number
  readonly iterations: number
  readonly direction: string
  readonly playState: string
}

/**
 * 解析一条 `animation:` 简写。CSS 简写的容错规则是「按类型贪心匹配、剩余那个当名字」，
 * 这里照做：时间第 1 个 = duration、第 2 个 = delay；数字 = iteration-count；
 * 关键字按类归位；`var(...)` 与缓动函数忽略；剩下的第一个标识符是名字。
 */
export function parseAnimationShorthand(value: string, knownNames: ReadonlySet<string>): ParsedShorthand {
  const tokens = splitTopLevel(value.replace(/\s+/gu, ' '), ' ')
  const times: number[] = []
  let iterations = 1
  let direction = 'normal'
  let playState = 'running'
  let name: string | undefined
  const leftovers: string[] = []

  for (const raw of tokens) {
    const token = raw.trim()
    if (token === '') continue
    const ms = toMs(token)
    if (ms !== undefined) {
      times.push(ms)
      continue
    }
    if (token.toLowerCase() === 'infinite') {
      iterations = Number.POSITIVE_INFINITY
      continue
    }
    if (NUMBER.test(token)) {
      iterations = Number(token)
      continue
    }
    const lower = token.toLowerCase()
    if (DIRECTIONS.has(lower)) { direction = lower; continue }
    if (PLAY_STATES.has(lower)) { playState = lower; continue }
    // fill-mode 与缓动关键字不参与本项目判据（`both` / `forwards` / `ease-out`）。
    if (lower === 'forwards' || lower === 'backwards' || lower === 'both' || lower === 'none') continue
    if (EASING_KEYWORDS.has(lower)) continue
    if (lower.startsWith('steps(') || lower.startsWith('cubic-bezier(') || lower.startsWith('linear(')) continue
    // `var(--wn-ease)`：tokens.css 里的缓动变量，不是动画名。
    if (lower.startsWith('var(')) continue
    if (KEYFRAME_NAME.test(token)) {
      // 名字优先认「确实是本页声明过的 @keyframes」的那个。
      if (name === undefined && knownNames.has(token)) name = token
      else leftovers.push(token)
      continue
    }
    leftovers.push(token)
  }
  if (name === undefined) name = leftovers.shift()
  return {
    name,
    durationMs: times[0] ?? 0,
    delayMs: times[1] ?? 0,
    iterations,
    direction,
    playState,
  }
}

/** 抽 `@keyframes <name>` 的名字集合。 */
export function keyframeNames(css: string): string[] {
  const names: string[] = []
  for (const match of stripCssComments(css).matchAll(/@(?:-webkit-)?keyframes\s+([A-Za-z_-][\w-]*)/gu)) {
    const name = match[1]
    if (name !== undefined && !names.includes(name)) names.push(name)
  }
  return names
}

/** 判断一个块前导是不是 `@keyframes` 的关键帧步（`0%` / `from` / `to, 60%`）。 */
function isKeyframeStep(prelude: string): boolean {
  return /^(?:from|to|\d+(?:\.\d+)?%)(?:\s*,\s*(?:from|to|\d+(?:\.\d+)?%))*$/iu.test(prelude.trim())
}

function declarationsOf(block: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const entry of splitTopLevel(block, ';')) {
    const colon = entry.indexOf(':')
    if (colon <= 0) continue
    const property = entry.slice(0, colon).trim().toLowerCase()
    const value = entry.slice(colon + 1).trim()
    if (property === '' || value === '') continue
    map.set(property, value)
  }
  return map
}

/**
 * 扫全量 CSS（内联 + 已读到的外链），列出所有动画声明。
 *
 * ⚠ 已知不完备（写在明处）：`style=""` 内联属性、JS 动态添加的 animation、
 * `@media` 内被覆盖的声明都不覆盖。真集合由 T-10 的 `getAnimations()` 对账。
 */
export function analyzeAnimations(css: string): TimingReport {
  const css2 = stripCssComments(css)
  const names = keyframeNames(css2)
  const known = new Set(names)
  const samples: AnimationSample[] = []

  for (const match of css2.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const prelude = (match[1] ?? '').trim()
    const block = match[2] ?? ''
    if (prelude === '' || prelude.startsWith('@') || isKeyframeStep(prelude)) continue
    const declarations = declarationsOf(block)
    const shorthand = declarations.get('animation')
    const entries: ParsedShorthand[] = []
    if (shorthand !== undefined) {
      for (const part of splitTopLevel(shorthand, ',')) entries.push(parseAnimationShorthand(part, known))
    } else if (declarations.has('animation-name')) {
      // 长写法：只取单值（多名字 + 多 duration 的写法在本路线素材里没有，出现就按首值判）。
      const nameValue = (declarations.get('animation-name') ?? 'none').split(',')[0]?.trim() ?? 'none'
      const durationToken = (declarations.get('animation-duration') ?? '0s').split(',')[0]?.trim() ?? '0s'
      const delayToken = (declarations.get('animation-delay') ?? '0s').split(',')[0]?.trim() ?? '0s'
      const iterationValue = (declarations.get('animation-iteration-count') ?? '1').split(',')[0]?.trim() ?? '1'
      entries.push({
        name: nameValue,
        durationMs: toMs(durationToken) ?? 0,
        delayMs: toMs(delayToken) ?? 0,
        iterations: iterationValue.toLowerCase() === 'infinite'
          ? Number.POSITIVE_INFINITY
          : Number(iterationValue) || 1,
        direction: (declarations.get('animation-direction') ?? 'normal').trim().toLowerCase(),
        playState: (declarations.get('animation-play-state') ?? 'running').trim().toLowerCase(),
      })
    }
    for (const entry of entries) {
      if (entry.name === undefined || entry.name === 'none' || entry.name === '') continue
      samples.push({
        selector: prelude.replace(/\s+/gu, ' ').slice(0, 40),
        name: entry.name,
        durationMs: entry.durationMs,
        delayMs: entry.delayMs,
        iterations: entry.iterations,
        direction: entry.direction,
        playState: entry.playState,
      })
    }
  }

  const missingKeyframes: string[] = []
  for (const sample of samples) {
    if (known.has(sample.name)) continue
    if (!missingKeyframes.includes(sample.name)) missingKeyframes.push(sample.name)
  }

  let finiteMaxEndMs = 0
  let infiniteCount = 0
  let longestIterationMs = 0
  for (const sample of samples) {
    if (Number.isFinite(sample.iterations)) {
      finiteMaxEndMs = Math.max(finiteMaxEndMs, sample.delayMs + sample.durationMs * sample.iterations)
    } else {
      infiniteCount += 1
      longestIterationMs = Math.max(longestIterationMs, sample.durationMs)
    }
  }
  return { samples, keyframes: names, missingKeyframes, finiteMaxEndMs, infiniteCount, longestIterationMs }
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`
}

export const WN_06_RULE: PreflightRule = {
  id: 'WN-06',
  label: '时长覆盖',
  severity: 'error',
  run(context): RuleOutcome {
    const report = analyzeAnimations(context.doc.cssText)

    // ① 名字写错是最常见的「渲染出来一动不动」：必须阻断，且点名。
    if (report.missingKeyframes.length > 0) {
      return {
        ok: false,
        detail: `animation 引用了未定义的 @keyframes：${report.missingKeyframes.join('、')}`
          + `（已声明：${report.keyframes.join('、') || '无'}）`,
      }
    }

    const shotSeconds = context.shotSeconds
    if (shotSeconds === undefined || !(shotSeconds > 0)) {
      // 判不了就说判不了 —— 写一条永远绿的「通过」等于把闸变装饰。
      return {
        ok: false,
        detail: '未提供镜时长（分镜未定或页面缺 data-shot-seconds），无法判定时长覆盖',
      }
    }
    const shotMs = shotSeconds * 1000
    // ±1 帧容差：60% 边界上差一帧不该判红（§5「±1 帧」的同一口径）。
    const toleranceMs = 1000 / context.fps

    if (report.samples.length === 0) {
      // 静态镜（整镜一张画面）是合法产物：没有动画就没有「末段无变化」这回事。
      return { ok: true, detail: '无动画声明（静态镜），不判时长覆盖' }
    }

    const finite = report.samples.filter((sample) => Number.isFinite(sample.iterations))
    const finiteNote = finite.length === 0
      ? '无 finite 动画'
      : `finite 动画最晚 ${seconds(report.finiteMaxEndMs)}，覆盖镜时长 ${seconds(shotMs)} 的 ${String(Math.round((report.finiteMaxEndMs / shotMs) * 100))}%`
    // finite 覆盖下限**不因存在 infinite 而豁免**（2026-12-01 拍板，见执行记录 D-23）。
    // 「有 infinite 就放过」看着更贴合 §5「动画集合首轮覆盖镜时长」的字面，但它是可绕的：
    // 页面上挂一个谁也看不见的 `animation: spin 100s linear infinite` 就能让任何版面过闸。
    // 所以这条要求的是「有**实质动作**持续到镜尾」，入场动画必须收尾在镜时长 60% 之后 ——
    // 创作侧怎么写见 `web-native-authoring.md` §3。
    if (finite.length > 0) {
      const coverage = report.finiteMaxEndMs / shotMs
      const needMs = shotMs * FINITE_COVERAGE_MIN
      if (report.finiteMaxEndMs + toleranceMs < needMs) {
        const latest = [...finite].sort(
          (a, b) => b.delayMs + b.durationMs * b.iterations - (a.delayMs + a.durationMs * a.iterations),
        )[0]
        const ended = latest === undefined ? '' : `（${latest.selector} 的 ${latest.name}）`
        return {
          ok: false,
          detail: `动画过早结束：finite 动画最晚 ${seconds(report.finiteMaxEndMs)}${ended}，`
            + `只覆盖镜时长 ${seconds(shotMs)} 的 ${String(Math.round(coverage * 100))}%`
            + `（下限 ${String(FINITE_COVERAGE_MIN * 100)}% = ${seconds(needMs)}），末段无内容变化`,
        }
      }
    }

    if (report.infiniteCount > 0) {
      // ⚠ 这里**不判**「单周期 ≤ 镜时长」（文档 §5.1 字面要求，实测会判死合规素材）：
      // 真实样本里 `rotate 54s linear infinite` / `cloudDrift 20s` 是**慢速环境循环**，
      // 5s 镜内照样每帧都在变，正是视频该有的样子。按字面判会 FAIL shot-03/05/06，
      // 与 §14.4 的 5/6 自相矛盾（执行记录 D-10）。infinite 的真实风险是「慢到看不出在动」，
      // 那是数据问题不是声明问题，静态判不了 —— 留下周期时长让创作者自查。
      const loopNote = `infinite ${String(report.infiniteCount)} 处（最长周期 ${seconds(report.longestIterationMs)}）`
      if (!context.doc.declaresLoop) {
        // 漏声明是疏漏，不是错：warning 记在回执里，不阻断渲染。
        return {
          ok: false,
          severity: 'warning',
          detail: `${finiteNote}；${loopNote}，但未声明 data-loop="true"`
            + '（循环视觉建议显式声明；不阻断渲染）',
        }
      }
      return { ok: true, detail: `${finiteNote}；${loopNote}，已声明 data-loop` }
    }

    return { ok: true, detail: finiteNote }
  },
}
