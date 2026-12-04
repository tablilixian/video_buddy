/**
 * 移植署名 · HyperFrames（https://github.com/heygen-com/hyperframes，Apache-2.0）
 * 上游路径：packages/lint/src/rules/core.ts
 * 上游 commit：740b389（v0.10.4）
 * 本文件为定向移植/同构改写，非逐字节复制；对账见
 * docs/plans/HTML原生渲染路线-需求文档-20261201.md §13-E。
 */
/**
 * WN-02 动画可枚举 + 零不确定源（CV-500 · T-05）。
 *
 * 文档 §5.3 把 HyperFrames 的 `non_deterministic_code` 粒度照搬为 **8 类不确定源**
 * （`lint/src/rules/core.ts:921-990`，severity = error）。为什么必须 error 而不是 warning：
 * 这些调用**每次渲染结果都不同**，而本路线的全部确定性承诺建立在「同一帧号 → 同一画面」上；
 * 放过一条 `Math.random()`，900 帧里就会出现肉眼可见的跳变，而闸是绿的。
 *
 * 三层防误报（不做则规则在真实素材上大面积误报，最终被人注释掉 —— HF 源码注释里
 * 记着这次真实翻车）：
 * 1. `stripJsComments`：注释里的 `// Math.random()` 是说明文字，不是代码；
 * 2. `stripStringLiterals`：字符串里写着 `'Math.random()'` 多半是**页面在展示代码**；
 * 3. `maskInlineLibraries`：内联进来的第三方库（几十万字符，含 `random`）不是创作者写的。
 *
 * 唯一在**去掉字符串之前**判的是第 8 类（GSAP 的 `"random(...)"` 字符串形式）——
 * 它恰恰藏在字符串里，去完就看不见了。
 *
 * 时间驱动（② 分支）：`requestAnimationFrame` / `setTimeout` / `setInterval` 一律判红。
 * 这一条比 HyperFrames **更严**（HF 的 lint 完全不报 `setTimeout`，因为它的架构靠
 * 「动画必须注册进 timeline registry」，setTimeout 改的 DOM 不在时间轴上）。但 LLM 最常见的
 * 入场写法正是 `setTimeout(() => el.classList.add('in'), 300)`，在注册制下同样会坏 ⇒
 * 本路线保留禁令，不因为「HF 没做」就删（§1.3.2 末条）。
 */
import type { PreflightRule, RuleOutcome } from '../preflight.js'
import type { HtmlDocument } from '../document.js'
import { declaresWn3d } from './script-purity.js'

/** 内联库的判据：单块 > 4KB 且含 `random` 字样（HF 的 `blankInlinedGsapLibrary` 同口径）。 */
const LIBRARY_MIN_BYTES = 4096

export interface NondeterministicHit {
  /** 1..8 = 8 类不确定源；`timer` = 时间驱动；`gsap-string-random` = 第 8 类的字符串形态。 */
  readonly kind: string
  /** 人读说明（直接进回执）。 */
  readonly message: string
}

interface SourcePattern {
  readonly kind: string
  readonly pattern: RegExp
  readonly message: string
}

/** 1–7 类：在「已去注释、已去字符串」的代码上判。 */
const SOURCE_PATTERNS: readonly SourcePattern[] = [
  { kind: 'math-random', pattern: /\bMath\s*\.\s*random\s*\(/u, message: '`Math.random()`：每帧重算，两次渲染不同 → 换种子化 PRNG（mulberry32）或固定值' },
  { kind: 'date-now', pattern: /\bDate\s*\.\s*now\s*\(/u, message: '`Date.now()`：挂钟时间，seek 不改变它 → 用帧号' },
  { kind: 'new-date', pattern: /\bnew\s+Date\s*\(\s*\)/u, message: '`new Date()`（零参）：同 Date.now；`new Date(固定值)` 是确定性标签，可以留' },
  { kind: 'performance-now', pattern: /\bperformance\s*\.\s*now\s*\(/u, message: '`performance.now()`：挂钟时间 → 用帧号' },
  { kind: 'crypto-random-values', pattern: /\bcrypto\s*\.\s*getRandomValues\s*\(/u, message: '`crypto.getRandomValues()`：随机源 → 种子化 PRNG' },
  { kind: 'crypto-random-uuid', pattern: /\bcrypto\s*\.\s*randomUUID\s*\(/u, message: '`crypto.randomUUID()`：每次不同 → 固定 id 表' },
  { kind: 'gsap-random', pattern: /\bgsap\s*\.\s*utils\s*\.\s*random\s*\(/u, message: '`gsap.utils.random()`：每个渲染 worker 独立初始化，分片时值会分叉 → 固定值或预计算' },
]

/** 时间驱动（② 分支）：比 HF 更严，见模块头注释。 */
const TIMER_PATTERNS: readonly SourcePattern[] = [
  { kind: 'raf', pattern: /\brequestAnimationFrame\s*\(/u, message: '`requestAnimationFrame`：页面不得自己驱动时间 → 动画交给 CSS animation / WAAPI' },
  { kind: 'set-timeout', pattern: /\bsetTimeout\s*\(/u, message: '`setTimeout`：seek 不会推进它，入场会在同一帧随机出现/消失 → 改用 CSS animation 的 delay' },
  { kind: 'set-interval', pattern: /\bsetInterval\s*\(/u, message: '`setInterval`：同 setTimeout，且会跨帧累积漂移 → 改用 CSS animation 的 infinite' },
]

/** 去 `/* *\/` 与 `//` 注释。字符串里的 `//` 会被误伤，所以先标出字符串区间再删注释。 */
export function stripJsComments(code: string): string {
  let out = ''
  let index = 0
  while (index < code.length) {
    const char = code[index] ?? ''
    const next = code[index + 1] ?? ''
    if (char === '/' && next === '*') {
      const end = code.indexOf('*/', index + 2)
      index = end === -1 ? code.length : end + 2
      out += ' '
      continue
    }
    if (char === '/' && next === '/') {
      const end = code.indexOf('\n', index)
      index = end === -1 ? code.length : end
      continue
    }
    if (char === '"' || char === "'" || char === '`') {
      const end = scanStringEnd(code, index)
      out += code.slice(index, end)
      index = end
      continue
    }
    out += char
    index += 1
  }
  return out
}

/** 从引号位置扫到闭合引号之后（支持反斜杠转义；模板串不做 `${}` 展开，够用且更保守）。 */
function scanStringEnd(code: string, start: number): number {
  const quote = code[start]
  let index = start + 1
  while (index < code.length) {
    const char = code[index]
    if (char === '\\') {
      index += 2
      continue
    }
    if (char === quote) return index + 1
    if (quote !== '`' && char === '\n') return index
    index += 1
  }
  return code.length
}

/** 把字符串**内容**替换成空串（保留引号位置，便于回溯行号/上下文）。 */
export function stripStringLiterals(code: string): string {
  let out = ''
  let index = 0
  while (index < code.length) {
    const char = code[index] ?? ''
    if (char === '"' || char === "'" || char === '`') {
      const end = scanStringEnd(code, index)
      const closed = code[end - 1] === char
      out += char + (closed ? char : '')
      index = end
      continue
    }
    out += char
    index += 1
  }
  return out
}

/**
 * 内联库屏蔽：>4KB 且含 `random` 的脚本块整块置空。
 *
 * Layer 2 修正：作者 3D 场景脚本（脚本路）同样可能 >4KB 且含 `random`（种子化 PRNG），
 * 若照旧整块置空，WN-02 对它等于没跑 —— 原方案 §3.5 判「不可预检」的直接成因之一。
 * 判据补一条：**声明 `__wn3d` 的块是作者代码，不屏蔽**（WN-10 另做 AST 纯度预检）。
 * 第三方库（GSAP/three）不会声明 `__wn3d`，既有豁免保持不变。
 */
export function maskInlineLibraries(blocks: readonly { readonly text: string; readonly src: string | undefined }[]): string[] {
  return blocks.map((block) => {
    if (block.src !== undefined) return ''
    if (block.text.length < LIBRARY_MIN_BYTES) return block.text
    if (!/random/iu.test(block.text)) return block.text
    return declaresWn3d(block.text) ? block.text : ''
  })
}

/**
 * 第 8 类：GSAP 的 `"random(...)"` **字符串**形式（tween init 时重掷）。
 * 必须在 stripStringLiterals **之前**判 —— 它就在字符串里。
 */
// 收紧到「字符串**整体**以 random(数字…) 开头」且同块脚本确实在用 gsap：
// 只匹配「字符串里含 random(」会把「禁用清单：Math.random()」这种文案判红（本批踩过）。
const GSAP_STRING_RANDOM = /(["'`])\s*random\s*\(\s*-?[0-9][^"'`]*\1/u
const USES_GSAP = /\bgsap\b/iu

export function findNondeterministicSources(blocks: readonly { readonly text: string; readonly src: string | undefined }[]): NondeterministicHit[] {
  const hits: NondeterministicHit[] = []
  const masked = maskInlineLibraries(blocks)
  for (const code of masked) {
    if (code.trim() === '') continue
    if (USES_GSAP.test(code) && GSAP_STRING_RANDOM.test(code)) {
      hits.push({
        kind: 'gsap-string-random',
        message: 'GSAP 的 `"random(...)"` 字符串形式：tween 初始化时重掷 → 固定值或预计算',
      })
    }
    const cleaned = stripStringLiterals(stripJsComments(code))
    for (const entry of [...SOURCE_PATTERNS, ...TIMER_PATTERNS]) {
      if (entry.pattern.test(cleaned)) hits.push({ kind: entry.kind, message: entry.message })
    }
  }
  return hits
}

export const WN_02_RULE: PreflightRule = {
  id: 'WN-02',
  label: '动画可枚举 + 零不确定源',
  severity: 'error',
  run(context): RuleOutcome {
    const doc: HtmlDocument = context.doc
    const hits = findNondeterministicSources(doc.scripts)
    if (hits.length > 0) {
      const unique = [...new Map(hits.map((hit) => [hit.kind, hit])).values()]
      return {
        ok: false,
        detail: `命中 ${String(unique.length)} 类不确定源：${unique.map((hit) => hit.message).join('；')}`,
      }
    }
    if (doc.scripts.length === 0) {
      return { ok: true, detail: '零脚本（纯 CSS 动画）；动画枚举与首轮周期由 WN-06 与运行时 seek 复核' }
    }
    return { ok: true, detail: '零不确定源、零时间驱动脚本；动画枚举数与首帧一致性由运行时 seek 复核' }
  },
}
