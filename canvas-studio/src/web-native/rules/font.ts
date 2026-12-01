/**
 * WN-03 字体就绪（CV-500 · T-06）。
 *
 * 这条规则踩过两次坑，判据因此分成两半：
 *
 * **坑 1：`document.fonts.status` 是空转的。** 纯系统字体页的 `FontFaceSet` 里没有条目，
 * `status` 恒为 `loaded`；`@font-face` **加载失败**的页同样恒为 `loaded`（§5.2 实测表）。
 * 只信 `status` 等于什么都没查。
 *
 * **坑 2：跨 OS 掉字形。** 决策 B 强制 Noto Sans SC 之后，「用了 PingFang SC / 微软雅黑 /
 * -apple-system」的页面在 macOS 上看着没问题，换台 Windows 就整段换字形 —— 而且不可检测、
 * 不可复现。所以分支 b（无 `@font-face` 且命中系统字体）**直接 FAIL**，不是 warning。
 *
 * 静态这一半：从源码核对「用到的每个字体族都有 `@font-face` 覆盖」。
 * 运行时那一半（真起窗口跑 `fonts.check()` + 宽度差）由 `fontRuntimeScript()` 生成探测脚本，
 * 宿主在首帧前执行 —— 宽度差不能拿中文串测（中文全角 1em/字，Noto 与回退恒等宽 ⇒ 差恒 0，
 * 首轮实测把「已加载」误判成「失败」，见执行记录 M-03）。
 */
import type { PreflightRule, RuleOutcome } from '../preflight.js'

/** 通用字体族：不指向具体字形，任何系统都能解析，不需要 `@font-face`。 */
export const GENERIC_FAMILIES: ReadonlySet<string> = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
])

/** CSS 关键字：不是字体名。 */
const KEYWORDS: ReadonlySet<string> = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer', 'none', 'auto'])

/** 常见系统字体（用于把「跨 OS 掉字形」的风险在文案里点名）。 */
const SYSTEM_FONTS: ReadonlySet<string> = new Set([
  'pingfang sc',
  'pingfangsc',
  'microsoft yahei',
  'microsoft jhenghei',
  'hiragino sans gb',
  'stheiti',
  'heiti sc',
  'simhei',
  'simsun',
  'stheiti light',
  'yuanti sc',
  'helvetica',
  'helvetica neue',
  'arial',
  'segoe ui',
  'roboto',
  'inter',
  '-apple-system',
  'blinksmacsystemfont',
  'sf pro text',
  'sf pro display',
  'menlo',
  'consolas',
])

/**
 * 去掉引号/多余空白并小写化。
 *
 * 引号要**成串剥**：`--wn-font-body` 的值在 CSS 里写成 `"'Noto Sans SC', sans-serif"`
 *（双引号包住整串、里面还有单引号），只剥一层会得到 `'noto sans sc'`，与 `@font-face`
 * 声明的 `noto sans sc` 对不上 —— 于是「用 token 的页面」被判成无字体来源。
 */
export function normalizeFamily(raw: string): string {
  return raw
    .trim()
    .replace(/\s*!\s*important\s*$/iu, '')
    .replace(/^["'\s]+|["'\s]+$/gu, '')
    .toLowerCase()
}

/** 从 CSS 文本里取 `--name: value` 自定义属性（同名只取第一处，够用）。 */
export function customProperties(cssText: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const match of cssText.matchAll(/(--[A-Za-z0-9_-]+)\s*:\s*([^;}]+)/gu)) {
    const name = match[1] ?? ''
    if (name === '' || map.has(name)) continue
    map.set(name, (match[2] ?? '').trim())
  }
  return map
}

/**
 * 展开 `var(--x)` / `var(--x, fallback)`。
 *
 * 为什么静态判据必须会展开：`tokens.css` 给的正是 `--wn-font-body` 这类变量，页面照它写
 * `font-family: var(--wn-font-body)` 是**被规范鼓励的**写法；不展开就会把 `var(--wn-font-body)`
 * 当成一个字体族名去和 `@font-face` 对账，判成「无字体来源」—— 假阳性比漏报更坏，
 * 因为它逼创作者绕开 token、回到硬编码族名（跨 OS 掉字形的源头）。
 *
 * 最多折 3 轮：自引用/环形定义不该把预检变成死循环，折不动就原样留着（仍是合法族名）。
 */
export function expandVarRefs(value: string, props: Map<string, string>, depth = 0): string {
  if (depth >= 3 || !value.includes('var(')) return value
  const next = value.replace(
    /var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([^()]*))?\)/gu,
    (_whole, name: string, fallback?: string) => props.get(name) ?? (fallback ?? ''),
  )
  return next === value ? next : expandVarRefs(next, props, depth + 1)
}

/** 解析一个 `font-family` 值列表。 */
export function splitFamilies(value: string): string[] {
  return value
    .split(',')
    .map((part) => normalizeFamily(part))
    .filter((part) => part !== '' && !KEYWORDS.has(part))
}

/** 从 CSS 文本里取所有 `@font-face { font-family: X }` 声明的族名。 */
export function declaredFontFaces(cssText: string): string[] {
  const families: string[] = []
  for (const match of cssText.matchAll(/@font-face\s*\{([^}]*)\}/giu)) {
    const body = match[1] ?? ''
    const declaration = /font-family\s*:\s*([^;]+)/iu.exec(body)
    if (declaration === null) continue
    const raw = declaration[1] ?? ''
    for (const family of splitFamilies(raw)) families.push(family)
  }
  return [...new Set(families)]
}

/** 从 CSS 文本里取所有被**实际使用**的字体族（`font-family` 与 `font:` 简写都算）。 */
export function usedFamilies(cssText: string): string[] {
  const families: string[] = []
  const props = customProperties(cssText)
  for (const match of cssText.matchAll(/(?:^|[;{\s])font-family\s*:\s*([^;}]+)/giu)) {
    for (const family of splitFamilies(expandVarRefs(match[1] ?? '', props))) families.push(family)
  }
  // `font: 700 40px/1.2 'Noto Sans SC', sans-serif` —— 简写里字体族在尺寸之后。
  for (const match of cssText.matchAll(/(?:^|[;{\s])font\s*:\s*([^;}]+)/giu)) {
    const value = expandVarRefs(match[1] ?? '', props)
    const size = /[\d.]+(?:px|em|rem|%|pt|vh|vw)/u.exec(value)
    if (size === null) continue
    const tail = value.slice(size.index + size[0].length)
    const slash = tail.indexOf('/')
    const afterLineHeight = slash === -1 ? tail : tail.slice(tail.indexOf(' ', slash) === -1 ? tail.length : tail.indexOf(' ', slash))
    for (const family of splitFamilies(afterLineHeight)) families.push(family)
  }
  return [...new Set(families)]
}

export interface FontStaticVerdict {
  readonly ok: boolean
  readonly faces: readonly string[]
  readonly used: readonly string[]
  readonly uncovered: readonly string[]
  readonly detail: string
}

/** 静态判据（纯函数，便于单测与回执复用）。 */
export function judgeFontsStatically(cssText: string): FontStaticVerdict {
  const faces = declaredFontFaces(cssText)
  const used = usedFamilies(cssText).filter((family) => !GENERIC_FAMILIES.has(family))
  const uncovered = used.filter((family) => !faces.includes(family))
  if (uncovered.length === 0) {
    return {
      ok: true,
      faces,
      used,
      uncovered,
      detail: faces.length === 0
        ? (used.length === 0 ? '页面未声明字体（用浏览器默认）—— 建议显式用 tokens.css 的 --wn-font-*' : `用到的 ${used.join('/')} 均为通用族`)
        : `用到的 ${used.join('/')} 全部有 @font-face 覆盖（${faces.join('/')}）`,
    }
  }
  const systemHits = uncovered.filter((family) => SYSTEM_FONTS.has(family))
  const hint = faces.length === 0
    ? '页面没有 @font-face，直接吃系统字体：换台机器（尤其 Windows）会静默掉字形、同一份 HTML 渲出不同字体'
    : '这些字体族没有对应的 @font-face：沙箱下外链字体必挂，必须走 tokens.css 的本地 @font-face'
  const named = systemHits.length > 0 ? `（其中 ${systemHits.join('/')} 是系统字体）` : ''
  return {
    ok: false,
    faces,
    used,
    uncovered,
    detail: `${uncovered.join('/')} 无字体来源${named}：${hint}`,
  }
}

export const WN_03_RULE: PreflightRule = {
  id: 'WN-03',
  label: '字体就绪',
  severity: 'error',
  run(context): RuleOutcome {
    const verdict = judgeFontsStatically(context.doc.cssText)
    return { ok: verdict.ok, detail: verdict.detail }
  },
}

/**
 * 生成运行时探测脚本（在镜页 iframe 内执行）。
 *
 * 返回一个**表达式**的源码，求值结果是 JSON 字符串：
 * `{ ok, fontsStatus, size, results: [{ family, check, delta }] }`。
 * 宽度差用拉丁串比 monospace —— 中文串在几乎任何字体里都是全角，差恒 0（M-03）。
 */
export function fontRuntimeScript(families: readonly string[]): string {
  const list = JSON.stringify(families.map((family) => family))
  return `(function () {
    var families = ${list};
    var SAMPLE = 'Hamburgefonstiv 0123';
    var canvas = document.createElement('canvas').getContext('2d');
    var results = families.map(function (family) {
      canvas.font = '40px "' + family + '"';
      var withFace = canvas.measureText(SAMPLE).width;
      canvas.font = '40px monospace';
      var mono = canvas.measureText(SAMPLE).width;
      return { family: family, check: document.fonts.check('40px "' + family + '"'), delta: Math.abs(withFace - mono) };
    });
    return JSON.stringify({
      fontsStatus: document.fonts.status,
      size: document.fonts.size,
      results: results,
      ok: results.every(function (entry) { return entry.check === true && entry.delta > 0.5; })
    });
  })()`
}

export interface FontRuntimeReport {
  readonly ok: boolean
  readonly fontsStatus: string
  readonly size: number
  readonly results: readonly { readonly family: string; readonly check: boolean | undefined; readonly delta: number }[]
}

/** 判运行时回执。缺失/格式错一律判失败（不许把「没测到」当「通过」）。 */
export function judgeFontsRuntime(raw: unknown): { ok: boolean; detail: string } {
  if (typeof raw !== 'string') return { ok: false, detail: '字体运行时探测没有回执（脚本未执行或被 CSP 拦）' }
  let parsed: FontRuntimeReport
  try {
    parsed = JSON.parse(raw) as FontRuntimeReport
  } catch {
    return { ok: false, detail: `字体运行时探测回执不是 JSON：${raw.slice(0, 120)}` }
  }
  if (parsed.ok === true) return { ok: true, detail: `fonts.check + 宽度差全过（${String(parsed.results.length)} 个族）` }
  const bad = parsed.results
    .filter((entry) => entry.check !== true || entry.delta <= 0.5)
    .map((entry) => `${entry.family}(check=${String(entry.check)}, delta=${entry.delta.toFixed(2)}px)`)
  return {
    ok: false,
    detail: `字体未生效：${bad.join('；') || '未知'}（fontsStatus=${parsed.fontsStatus}, size=${String(parsed.size)}）`
      + ' —— 沙箱下字体必须走 S1 放行路由 + ACAO: null（§5.5）',
  }
}
