/**
 * WN-11 / WN-12 / WN-13 · 写镜质量预检（CV-502 · J6）。
 *
 * 这三条补的是「预检全过、画面却是错的」那一类缺陷（真机 session ca6489da：15 次写入
 * 预检全过，日晷杆只是一个点、齿轮不啮合、虚线圆画不满，全靠人眼发现）。
 *
 * 三条都只报 **warning**（D3 / J6）：它们命中时页面仍然能渲，是否重写由创作者判断；
 * 等真机样本证明零误报后再升 error 只改一个词。
 */
import type { HtmlElement } from '../document.js'
import { attributeOf } from '../document.js'
import type { PreflightRule, RuleOutcome } from '../preflight.js'

/** SVG 标签集合（标签在 `HtmlDocument` 里统一小写）。 */
const SVG_TAGS = new Set([
  'svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'text', 'tspan',
  'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'use', 'symbol',
  'filter', 'fegaussianblur', 'femerge', 'femergenode', 'image', 'marker', 'animate', 'animatetransform',
])

/** `var()` 在 SVG **表现属性**里不生效（只认 `style=""` 或 CSS 类）。 */
const PRESENTATION_ATTRIBUTES = new Set([
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray',
  'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stop-color', 'stop-opacity',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor',
  'dominant-baseline', 'opacity', 'color', 'paint-order', 'shape-rendering', 'filter',
])

export const WN_11_RULE: PreflightRule = {
  id: 'WN-11',
  label: 'SVG 表现属性不使用 var()',
  severity: 'warning',
  run(context): RuleOutcome {
    const hits: string[] = []
    for (const element of context.doc.elements) {
      if (!SVG_TAGS.has(element.tag)) continue
      for (const attribute of element.attributes) {
        if (!PRESENTATION_ATTRIBUTES.has(attribute.name)) continue
        if (!attribute.value.includes('var(')) continue
        hits.push(`<${element.tag} ${attribute.name}="${attribute.value.trim()}">`)
      }
    }
    if (hits.length === 0) {
      return { ok: true, detail: 'SVG 表现属性里没有 var()（CSS 变量请写进 style 或 class）' }
    }
    return {
      ok: false,
      detail: `${String(hits.length)} 处表现属性写了 var()，SVG 不解析 CSS 变量 ⇒ 该属性会落回默认值`
        + `（例：${hits.slice(0, 3).join('；')}${hits.length > 3 ? ' …' : ''}）。改法：写成 style="${'fill'}=var(...)" 或换成 CSS 类`,
    }
  },
}

/** 一个 `<div>` 落在 `<svg>` 内、又不在 `<foreignObject>` 里的位置。 */
export function findDivInSvg(html: string): string[] {
  const hits: string[] = []
  let svgDepth = 0
  let foreignDepth = 0
  const pattern = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*?)(\/?)>/gu
  for (const match of html.matchAll(pattern)) {
    const closing = match[1] === '/'
    const tag = (match[2] ?? '').toLowerCase()
    const selfClosing = match[4] === '/'
    if (tag === 'svg') {
      if (closing) {
        svgDepth = Math.max(0, svgDepth - 1)
        if (svgDepth === 0) foreignDepth = 0
      } else if (!selfClosing) {
        svgDepth += 1
      }
      continue
    }
    if (tag === 'foreignobject') {
      if (closing) foreignDepth = Math.max(0, foreignDepth - 1)
      else if (!selfClosing) foreignDepth += 1
      continue
    }
    if (tag === 'div' && !closing && svgDepth > 0 && foreignDepth === 0) {
      hits.push((match[0] ?? '').slice(0, 100))
    }
  }
  return hits
}

/**
 * WN-12 · `<svg>` 里误留 HTML 元素。
 *
 * `HtmlDocument.elements` 是扁表、没有嵌套关系，所以这条必须扫原始 HTML 的深度。
 * `<foreignObject>` 里的 HTML 是**合法**的（SVG 规范允许），要跳过。
 */
export const WN_12_RULE: PreflightRule = {
  id: 'WN-12',
  label: 'svg 内不留 html 元素',
  severity: 'warning',
  run(context): RuleOutcome {
    const hits = findDivInSvg(context.doc.html)
    if (hits.length === 0) return { ok: true, detail: 'svg 内没有游离的 <div>（foreignObject 内的 HTML 合法）' }
    return {
      ok: false,
      detail: `${String(hits.length)} 个 <div> 直接写在 <svg> 里 —— 浏览器会把它当 XML 非法子节点丢弃或错位。`
        + `改法：换成 <g>/<rect> 等 SVG 元素，或包进 <foreignObject>。例：${hits.slice(0, 2).join('；')}`,
    }
  },
}

/** 可精确算长度的 SVG 几何元素（`<path>` 暂不判：贝塞尔长度只能近似，误报比漏报更贵）。 */
const GEOMETRY_TAGS = new Set(['line', 'polyline', 'polygon', 'circle', 'rect', 'ellipse'])

function numberAttribute(element: HtmlElement, name: string): number | undefined {
  const raw = attributeOf(element, name)
  if (raw === undefined) return undefined
  const value = Number(raw.trim())
  return Number.isFinite(value) ? value : undefined
}

/** 元素几何长度；算不出返回 undefined。 */
export function shapeLength(element: HtmlElement): number | undefined {
  const tag = element.tag
  if (tag === 'line') {
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => numberAttribute(element, name) ?? 0) as [number, number, number, number]
    return Math.hypot(x2 - x1, y2 - y1)
  }
  if (tag === 'rect') {
    const width = numberAttribute(element, 'width')
    const height = numberAttribute(element, 'height')
    if (width === undefined || height === undefined) return undefined
    return 2 * (width + height)
  }
  if (tag === 'circle') {
    const r = numberAttribute(element, 'r')
    return r === undefined ? undefined : 2 * Math.PI * r
  }
  if (tag === 'ellipse') {
    const rx = numberAttribute(element, 'rx')
    const ry = numberAttribute(element, 'ry')
    if (rx === undefined || ry === undefined) return undefined
    // 拉马努金近似（a=b 时退化为圆周长）。
    return Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)))
  }
  if (tag === 'polyline' || tag === 'polygon') {
    const points = attributeOf(element, 'points')
    if (points === undefined) return undefined
    const numbers = points.split(/[\s,]+/u).map(Number).filter((value) => Number.isFinite(value))
    if (numbers.length < 4) return undefined
    let total = 0
    for (let index = 0; index + 3 < numbers.length; index += 2) {
      total += Math.hypot((numbers[index + 2] ?? 0) - (numbers[index] ?? 0), (numbers[index + 3] ?? 0) - (numbers[index + 1] ?? 0))
    }
    if (tag === 'polygon') {
      total += Math.hypot((numbers[0] ?? 0) - (numbers[numbers.length - 2] ?? 0), (numbers[1] ?? 0) - (numbers[numbers.length - 1] ?? 0))
    }
    return total
  }
  return undefined
}

/** 解析 `stroke-dasharray`（属性或 style 里的声明）；非纯数值返回 undefined（变量值判不了）。 */
export function dashPatternLength(element: HtmlElement): number | undefined {
  let raw = attributeOf(element, 'stroke-dasharray')
  if (raw === undefined) {
    const style = attributeOf(element, 'style')
    if (style !== undefined) {
      const match = /stroke-dasharray\s*:\s*([^;]+)/iu.exec(style)
      raw = match?.[1]
    }
  }
  if (raw === undefined || raw.trim() === '' || raw.trim().toLowerCase() === 'none') return undefined
  const values = raw.split(/[\s,]+/u).map(Number)
  if (values.length === 0 || values.some((value) => !Number.isFinite(value) || value < 0)) return undefined
  const total = values.reduce((sum, value) => sum + value, 0)
  return total > 0 ? total : undefined
}

export interface DashLengthIssue {
  readonly tag: string
  readonly pattern: number
  readonly length: number
}

/**
 * 找「虚线周期与线长明显不匹配」的几何元素。
 *
 * 判据只看**同一量级**的不匹配（周期是线长的 0.5–1.5 倍）：这是「想用一条 dash 画满
 * 进度环 / 描边路径，但数字没对上」的典型形态（真机 shot-06：1084 vs 1424）。
 * 装饰性虚线（周期 10、线长 1424）不提示 —— 那本来就是重复图案。
 */
export function findDashLengthIssues(elements: readonly HtmlElement[]): DashLengthIssue[] {
  const issues: DashLengthIssue[] = []
  for (const element of elements) {
    if (!GEOMETRY_TAGS.has(element.tag)) continue
    // `pathLength` 存在时虚线单位是 pathLength，不是几何长度 —— 免判。
    if (attributeOf(element, 'pathLength') !== undefined) continue
    const length = shapeLength(element)
    const pattern = dashPatternLength(element)
    if (length === undefined || pattern === undefined || length <= 0) continue
    const ratio = pattern / length
    if (ratio < 0.5 || ratio > 1.5) continue
    if (Math.abs(pattern - length) <= Math.max(2, length * 0.02)) continue
    issues.push({ tag: element.tag, pattern, length })
  }
  return issues
}

export const WN_13_RULE: PreflightRule = {
  id: 'WN-13',
  label: '虚线周期与线长一致',
  severity: 'warning',
  run(context): RuleOutcome {
    const issues = findDashLengthIssues(context.doc.elements)
    if (issues.length === 0) {
      return { ok: true, detail: '虚线与几何长度一致（或不是「画满整条」的用法）' }
    }
    return {
      ok: false,
      detail: `${String(issues.length)} 处 stroke-dasharray 与线长对不上（想画满整条时两者必须相等）：`
        + issues.map((issue) => `<${issue.tag}> 虚线合计 ${String(Math.round(issue.pattern))} / 线长 ${String(Math.round(issue.length))}`).join('；')
        + '。改法：把 dasharray 改成线长（圆：2πr；矩形：2(w+h)），或加 pathLength 属性统一单位',
    }
  },
}
