/**
 * 逐镜 HTML 的静态抽取（CV-500 · T-04）。
 *
 * 预检九条规则都要「看 HTML 里的东西」：样式块、链接的样式文件、脚本块、元素与属性、
 * 画幅/时长声明。**只抽一次**，规则各自读同一个 `HtmlDocument` —— 规则各写一套正则
 * 必然漂（一条认 `<img src>`、另一条只认 `src=`），漂出来的结果就是「WN-01 过了、
 * WN-04 说文件不存在」这种自相矛盾的回执。
 *
 * 为什么手写抽取而不上解析器：本包不新增依赖（§11），而镜页的形态是受限的
 * （自包含单文件 + 内联 `<style>` + 内联 runtime），HTML5 容错解析器带来的收益
 * 抵不过一个新依赖。代价写在明处：**抽取是「够用」而非「完备」**，规则命中不了
 * 极端畸形写法时，运行时（WN-03/08 起真窗口）与渲染窗口的尺寸断言仍是第二道网。
 */
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize } from 'node:path'

export interface HtmlAttribute {
  readonly name: string
  readonly value: string
}

export interface HtmlElement {
  readonly tag: string
  readonly attributes: readonly HtmlAttribute[]
  readonly raw: string
}

export interface LinkedStyle {
  /** 原样写法的 href。 */
  readonly href: string
  /** 解析后的绝对路径（本地相对引用才有）。 */
  readonly path?: string
  /** 读到内容才有；缺失或非本地引用时为空。 */
  readonly css?: string
  readonly missing: boolean
}

export interface HtmlDocument {
  readonly path: string
  readonly dir: string
  readonly html: string
  /** 内联 `<style>` 块内容（按出现顺序）。 */
  readonly inlineStyles: readonly string[]
  readonly linkedStyles: readonly LinkedStyle[]
  /** 内联样式 + 成功读到的外链样式，拼接后的全文（供规则做一次性正则扫描）。 */
  readonly cssText: string
  readonly scripts: readonly { readonly src: string | undefined; readonly text: string }[]
  readonly elements: readonly HtmlElement[]
  /** `data-shot-seconds`（分镜先定的镜时长，§6.4 决策 I）。 */
  readonly declaredShotSeconds: number | undefined
  /** `data-loop="true"`（循环视觉显式声明，§5.1）。 */
  readonly declaresLoop: boolean
  /** `data-canvas="WxH"` 或 body/html 的固定宽高对（声明画幅，§4.1 第 3 条）。 */
  readonly declaredCanvas: { readonly width: number; readonly height: number } | undefined
  /** 声明画幅的来源（用于回执文案与冲突定位）。 */
  readonly declaredCanvasSource: string | undefined
  /**
   * `data-open-black`（W3 强化 P0-2）：页面显式声明「首帧有意黑场 / 空场」，理由写进属性值。
   * 未声明 / `false` / `0` ⇒ undefined。声明后首帧覆盖率告警按声明放行（不再反复告警）。
   */
  readonly declaredOpenBlack: string | undefined
}

/**
 * 解析 `data-open-black` 声明（只认 `<body>` / `<html>` 上的属性，避免被任意元素误触）。
 *
 * - 属性不存在、或值是真值否定（`false` / `0` / `no` / `off`）⇒ undefined；
 * - 空值 / `true` / `1` ⇒ 理由归一为「有意黑场」；
 * - 其他值 ⇒ 原样当理由（回执里照抄，便于对账）。
 */
export function openBlackOf(elements: readonly HtmlElement[]): string | undefined {
  for (const element of elements) {
    if (element.tag !== 'body' && element.tag !== 'html') continue
    const attr = element.attributes.find((entry) => entry.name === 'data-open-black')
    if (attr === undefined) continue
    const value = attr.value.trim()
    const lower = value.toLowerCase()
    if (['false', '0', 'no', 'off'].includes(lower)) continue
    return value === '' || lower === 'true' || value === '1' ? '有意黑场' : value
  }
  return undefined
}

const TAG_PATTERN = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*?)(\/?)>/gu

/** 一个开标签的属性抽取（值支持双引号 / 单引号 / 裸值）。 */
export function parseAttributes(source: string): HtmlAttribute[] {
  const attributes: HtmlAttribute[] = []
  const pattern = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) {
    if (match[0].trim() === '') continue
    attributes.push({ name: (match[1] ?? '').toLowerCase(), value: match[2] ?? match[3] ?? match[4] ?? '' })
  }
  return attributes
}

export function attributeOf(element: HtmlElement, name: string): string | undefined {
  return element.attributes.find((attribute) => attribute.name === name.toLowerCase())?.value
}

/** 抽所有 `<style>` 块与 `<link rel=stylesheet>`。 */
function styleBlocks(html: string): { inline: string[]; links: string[] } {
  const inline: string[] = []
  const links: string[] = []
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/giu)) inline.push(match[1] ?? '')
  for (const match of html.matchAll(/<link\b([^>]*)>/giu)) {
    const attributes = parseAttributes(match[1] ?? '')
    const rel = (attributes.find((attribute) => attribute.name === 'rel')?.value ?? '').toLowerCase()
    const href = attributes.find((attribute) => attribute.name === 'href')?.value
    if (rel.split(/\s+/u).includes('stylesheet') && href !== undefined && href !== '') links.push(href)
  }
  return { inline, links }
}

function scriptBlocks(html: string): { src: string | undefined; text: string }[] {
  const blocks: { src: string | undefined; text: string }[] = []
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/giu)) {
    const attributes = parseAttributes(match[1] ?? '')
    const src = attributes.find((attribute) => attribute.name === 'src')?.value
    blocks.push({ src: src === undefined || src === '' ? undefined : src, text: match[2] ?? '' })
  }
  return blocks
}

/**
 * 把 `data-canvas="1920x1080"` 或 body/html 上的固定宽高解析成声明画幅。
 * 声明画幅是**创作契约**（§4.1 第 3 条），WN-05 拿它与分镜画幅对账。
 */
function declaredCanvasOf(html: string, elements: readonly HtmlElement[]): {
  canvas: { width: number; height: number } | undefined
  source: string | undefined
} {
  for (const element of elements) {
    if (element.tag !== 'body' && element.tag !== 'html') continue
    const value = attributeOf(element, 'data-canvas')
    if (value === undefined) continue
    const parsed = /(\d{2,5})\s*[x×]\s*(\d{2,5})/iu.exec(value)
    if (parsed !== null) {
      return { canvas: { width: Number(parsed[1]), height: Number(parsed[2]) }, source: `<${element.tag} data-canvas>` }
    }
  }
  // 退一步：body/html 规则里的 `width:Npx; height:Mpx`（LLM 最常见的写法，见 6 个样本）。
  const rule = /(?:^|\})\s*(?:html\s*,\s*body|body|html)\s*\{([^}]*)\}/iu.exec(html)
  if (rule !== null) {
    const body = rule[1] ?? ''
    const width = /(?:^|;)\s*width\s*:\s*(\d{2,5})px/u.exec(body)
    const height = /(?:^|;)\s*height\s*:\s*(\d{2,5})px/u.exec(body)
    if (width !== null && height !== null) {
      return {
        canvas: { width: Number(width[1]), height: Number(height[1]) },
        source: 'html/body 固定宽高',
      }
    }
  }
  return { canvas: undefined, source: undefined }
}

/** 本地相对引用 → 绝对路径；非本地（`data:` / 绝对 URL / 纯 `#fragment`）返回 undefined。 */
export function localPathOf(dir: string, reference: string): string | undefined {
  const trimmed = reference.trim()
  if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('data:')) return undefined
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(trimmed)) return undefined
  if (trimmed.startsWith('//')) return undefined
  const withoutQuery = trimmed.split(/[?#]/u, 1)[0] ?? ''
  if (withoutQuery === '') return undefined
  return normalize(isAbsolute(withoutQuery) ? withoutQuery : join(dir, withoutQuery))
}

/**
 * 读盘并抽取。`htmlPath` 必须是本地绝对路径；相对路径在调用方解析。
 *
 * 缺文件不抛错 —— 预检要把「页面不存在」报成规则失败（`WN-04`）而不是异常，
 * 否则改稿循环里一个路径笔误会让整条回执变成 500。
 */
export async function loadHtmlDocument(htmlPath: string): Promise<HtmlDocument> {
  const html = existsSync(htmlPath) ? await readFile(htmlPath, 'utf8') : ''
  const dir = dirname(htmlPath)
  const { inline, links } = styleBlocks(html)

  const linkedStyles: LinkedStyle[] = []
  for (const href of links) {
    const local = localPathOf(dir, href)
    if (local === undefined) {
      linkedStyles.push({ href, missing: true })
      continue
    }
    if (!existsSync(local)) {
      linkedStyles.push({ href, path: local, missing: true })
      continue
    }
    linkedStyles.push({ href, path: local, missing: false, css: await readFile(local, 'utf8') })
  }

  const elements: HtmlElement[] = []
  for (const match of html.matchAll(TAG_PATTERN)) {
    const tag = (match[1] ?? '').toLowerCase()
    // 跳过自闭合与声明的噪声；`<!DOCTYPE>` / 注释不匹配本正则。
    elements.push({ tag, attributes: parseAttributes(match[2] ?? ''), raw: match[0] })
  }

  const shotSecondsRaw = /data-shot-seconds\s*=\s*["']?([0-9]+(?:\.[0-9]+)?)/u.exec(html)
  const declaredShotSeconds = shotSecondsRaw === null ? undefined : Number(shotSecondsRaw[1])
  const declaresLoop = /data-loop\s*=\s*["']?true/u.test(html)
  const declared = declaredCanvasOf(html, elements)

  const cssText = [...inline, ...linkedStyles.map((entry) => entry.css ?? '')].join('\n')
  return {
    path: htmlPath,
    dir,
    html,
    inlineStyles: inline,
    linkedStyles,
    cssText,
    scripts: scriptBlocks(html),
    elements,
    declaredShotSeconds,
    declaresLoop,
    declaredCanvas: declared.canvas,
    declaredCanvasSource: declared.source,
    declaredOpenBlack: openBlackOf(elements),
  }
}
