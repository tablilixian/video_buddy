/**
 * 资源引用抽取（CV-500 · T-04，WN-01 / WN-04 共用）。
 *
 * 两条规则看的是**同一张引用表**：WN-01 判「是不是外部网络引用」，WN-04 判「本地文件在不在」。
 * 各写一套扫描的典型后果是「WN-01 说零外链、WN-04 说文件缺失」——同一条 `<img src="http://…">`
 * 在两边被当成不同东西。所以这里只有一张表。
 *
 * 抽取范围（刻意收窄，且每条都有理由）：
 * - 元素属性：`src` / `srcset` / `poster` / `data-src` / `xlink:href`，以及 `<link href>`；
 *   **不取 `<a href>`** —— 锚点不发起请求，把外链当资源会让「页脚放个链接」误报成外链。
 * - **不取 `xmlns` / `xmlns:xlink`** —— 内联 SVG 必然带 `http://www.w3.org/2000/svg`，
 *   取了它等于禁掉全部内联 SVG（LLM 写信息图高频用它）。
 * - CSS：`url(...)` 与 `@import`（含外链样式文件里的）。
 * - 纯 `#fragment`（`use xlink:href="#icon"`）与 `data:` 不算「待取的外部资源」，
 *   但仍作为引用返回，由规则各自决定怎么判（WN-04 要跳过它们）。
 */
import type { HtmlDocument } from './document.js'
import { attributeOf } from './document.js'

export type ResourceSource = 'element' | 'css'

export interface ResourceRef {
  /** 原样引用串（可能带引号/查询串）。 */
  readonly reference: string
  /** 出处描述（给回执定位用）：`<img src>` / `url()` / `@import`。 */
  readonly where: string
  readonly source: ResourceSource
}

/** 取资源引用的属性名（按标签细分，避免把 `<a href>` 当资源）。 */
const RESOURCE_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  img: ['src', 'srcset', 'data-src'],
  source: ['src', 'srcset'],
  video: ['src', 'poster', 'data-src'],
  audio: ['src'],
  iframe: ['src'],
  embed: ['src'],
  object: ['data'],
  link: ['href'],
  script: ['src'],
  use: ['href', 'xlink:href'],
  image: ['href', 'xlink:href'],
}

const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gu
const CSS_IMPORT = /@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^)'"\s;]+))/gu
const SRCSET_CANDIDATE = /([^\s,]+)(?:\s+[0-9.]+[wx])?/gu

function pushSrcset(out: ResourceRef[], value: string, where: string): void {
  for (const match of value.matchAll(SRCSET_CANDIDATE)) {
    const reference = match[1]
    if (reference !== undefined && reference !== '') out.push({ reference, where, source: 'element' })
  }
}

/** 收一张全量引用表（元素在前、样式在后，保持出现顺序便于回执阅读）。 */
export function collectResourceRefs(doc: HtmlDocument): ResourceRef[] {
  const refs: ResourceRef[] = []
  for (const element of doc.elements) {
    const names = RESOURCE_ATTRIBUTES[element.tag]
    if (names === undefined) continue
    for (const name of names) {
      const value = attributeOf(element, name)
      if (value === undefined || value.trim() === '') continue
      const where = `<${element.tag} ${name}>`
      if (name === 'srcset') pushSrcset(refs, value, where)
      else refs.push({ reference: value, where, source: 'element' })
    }
  }
  for (const match of doc.cssText.matchAll(CSS_URL)) {
    const reference = match[1] ?? match[2] ?? match[3]
    if (reference !== undefined && reference.trim() !== '') refs.push({ reference, where: 'url()', source: 'css' })
  }
  for (const match of doc.cssText.matchAll(CSS_IMPORT)) {
    const reference = match[1] ?? match[2] ?? match[3]
    if (reference !== undefined && reference.trim() !== '') refs.push({ reference, where: '@import', source: 'css' })
  }
  return refs
}

/** 是不是「要发到网络上取」的引用（`http(s)://` 或协议相对 `//host`）。 */
export function isExternalReference(reference: string): boolean {
  const trimmed = reference.trim()
  return /^https?:\/\//iu.test(trimmed) || trimmed.startsWith('//')
}
