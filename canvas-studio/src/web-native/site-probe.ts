/**
 * 站点静态资源探测（2026-12-24 · 补 `web_fetch` → `download_image` 之间的缺口）。
 *
 * ## 为什么需要它
 *
 * `web_fetch` 只返回 markdown 正文，脚本、样式、`<img>` / `<video>` / `<source>` 属性、
 * CSS 变量与资源直链全部被剥离；真机「官网推广片」因此退化为 48 次 `bash curl + grep`
 * 裸奔。本模块一次请求即把「事实补充 + 品牌色候选 + 图片/视频直链清单」结构化返回。
 *
 * ## 真实性边界（硬约束）
 *
 * - **只解析静态 HTML/CSS/JS，不做浏览器渲染、不截图、不执行脚本**。回执显式声明这一点，
 *   不打开「假装看到了页面」的口子。
 * - 正文事实仍以 `web_fetch` 为准；`brandColors` 只是**候选提示**，落地 tokens 前仍须
 *   用 `inspect_image` 对真实下载图核验或采用用户给的值。
 * - 同源 `<script>` 字面量抽出的资源标 `confidence: "medium"`，必须下载后核实内容与版权。
 *
 * ## 结构
 *
 * `extractSiteResources` 是零 IO 纯函数（便于单测与 fixture 驱动）；`probeSite` 只负责
 * 受护栏约束的抓取与有界导航，二者严格分离。
 */
import { assertSafeDownloadUrl, downloadExternalBytes } from '../net-guard.js'
import { throwError } from '../error-system.js'

export type AssetConfidence = 'high' | 'medium'

export interface SiteAssetRef {
  url: string
  role: string
  sameOrigin: boolean
  confidence: AssetConfidence
}

export interface SiteColor {
  hex: string
  source: string
  confidence: AssetConfidence
}

export interface SiteProbePage {
  html: string
  baseUrl: string
  stylesheets?: ReadonlyArray<{ url: string; text: string }>
  scripts?: ReadonlyArray<{ url: string; text: string }>
}

export interface SiteProbeResult {
  finalUrl: string
  title: string
  description: string
  brandColors: SiteColor[]
  images: SiteAssetRef[]
  videos: SiteAssetRef[]
  links: string[]
  warnings: string[]
  pageCount: number
  /** 探测状态：complete = 首页与尝试过的子页/子资源均走完；partial = 首页成功但部分子页/子资源被跳过（慢/超时/未走通）。 */
  status: 'complete' | 'partial'
  /** 是否因总时长预算耗尽而提前返回（站点慢，不是完全不可用；不要无限重试）。 */
  budgetExceeded: boolean
  /** 探测实际耗时（毫秒；纯解析为 0）。 */
  durationMs: number
  /** 因超时/总预算被跳过的子页 + 子资源数量。 */
  slowSkips: number
  /** 因 HTTP 失败/地址校验/非 HTML 等未走通被跳过的子页 + 子资源数量。 */
  failedSkips: number
  /** 供 `probeSite` 继续抓有界同源子页用；纯解析时即来自首页 `<a href>`。 */
  navigationUrls: string[]
  /** 供 `probeSite` 抓取同源样式/脚本用。 */
  stylesheetUrls: string[]
  scriptUrls: string[]
}

export interface ExtractOptions {
  maxAssets?: number | undefined
  maxUrlLength?: number | undefined
  maxColors?: number | undefined
}

const DEFAULT_MAX_ASSETS = 40
const DEFAULT_MAX_URL_LENGTH = 300
const DEFAULT_MAX_COLORS = 12
const IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|bmp|svg|avif)(?:[?#].*)?$/iu
const VIDEO_EXT = /\.(?:mp4|webm|mov|m4v)(?:[?#].*)?$/iu
const ASSET_LITERAL_EXT = /\.(?:mp4|webm|png|jpe?g|webp|gif|svg|avif)(?:[?#].*)?$/iu

const HTML_LIMITS = { maxBytes: 2 * 1024 * 1024, timeoutMs: 30_000, label: '站点 HTML 探测' }
const SUBRESOURCE_LIMITS = { maxBytes: 1024 * 1024, timeoutMs: 20_000, label: '站点样式/脚本探测' }
/** 整次站点探测的墙钟预算（首页成功但站点慢时返回已抓到的部分，绝不在子页/子资源上无限等待）。 */
const DEFAULT_TOTAL_TIMEOUT_MS = 45_000

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
}

function attributesOf(tag: string): Map<string, string> {
  const attrs = new Map<string, string>()
  for (const m of tag.matchAll(/\b([a-z][a-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
    attrs.set(m[1]!.toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? ''))
  }
  return attrs
}

function normalizeUrl(raw: string, baseUrl: string, maxUrlLength: number): string | null {
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed.length > maxUrlLength) return null
  try {
    const url = new URL(trimmed, baseUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    url.hash = ''
    const out = url.toString()
    return out.length <= maxUrlLength ? out : null
  } catch {
    return null
  }
}

function originOf(url: string): string {
  try { return new URL(url).origin } catch { return '' }
}

function normalizeHex(hex: string): string | null {
  const clean = hex.trim().toLowerCase()
  if (/^#[0-9a-f]{3}$/u.test(clean)) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`
  }
  if (/^#[0-9a-f]{6}$/u.test(clean) || /^#[0-9a-f]{8}$/u.test(clean)) return clean.slice(0, 7)
  return null
}

function addAsset(
  bucket: Map<string, SiteAssetRef>,
  raw: string,
  baseUrl: string,
  role: string,
  confidence: AssetConfidence,
  maxUrlLength: number,
  warnings: Set<string>,
): void {
  const url = normalizeUrl(raw, baseUrl, maxUrlLength)
  if (url === null) return
  if (url.toLowerCase().includes('.svg') || /\/svg(?:\?|$)/iu.test(url)) {
    warnings.add('发现 SVG 资源；download_image 不收 SVG，已跳过，优先找 PNG 形态（og:image / apple-touch-icon）')
    return
  }
  const sameOrigin = originOf(url) === originOf(baseUrl)
  const existing = bucket.get(url)
  if (existing !== undefined) {
    if (existing.confidence === 'medium' && confidence === 'high') {
      existing.confidence = 'high'
      existing.role = role
    }
    return
  }
  bucket.set(url, { url, role, sameOrigin, confidence })
}

function addColor(
  bucket: Map<string, SiteColor>,
  hex: string,
  source: string,
  confidence: AssetConfidence,
): void {
  const normalized = normalizeHex(hex)
  if (normalized === null) return
  if (!bucket.has(normalized)) bucket.set(normalized, { hex: normalized, source, confidence })
}

function collectCss(css: string, baseUrl: string, images: Map<string, SiteAssetRef>, videos: Map<string, SiteAssetRef>, colors: Map<string, SiteColor>, warnings: Set<string>, maxUrlLength: number): void {
  for (const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)) {
    const raw = (m[1] ?? m[2] ?? m[3] ?? '').trim()
    if (raw === '' || raw.startsWith('data:')) continue
    const bucket = VIDEO_EXT.test(raw) ? videos : (IMAGE_EXT.test(raw) ? images : null)
    if (bucket !== null) addAsset(bucket, raw, baseUrl, 'css:url', 'high', maxUrlLength, warnings)
  }
  for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-f]{3,8})\b/gi)) {
    addColor(colors, m[2]!, `css-var:${m[1]!.toLowerCase()}`, 'high')
  }
}

function collectScriptLiterals(js: string, baseUrl: string, images: Map<string, SiteAssetRef>, videos: Map<string, SiteAssetRef>, warnings: Set<string>, maxUrlLength: number): void {
  for (const m of js.matchAll(/(["'`])([^"'`\s]{4,300}?)\1/g)) {
    const raw = m[2]!
    if (!ASSET_LITERAL_EXT.test(raw)) continue
    const bucket = VIDEO_EXT.test(raw) ? videos : images
    addAsset(bucket, raw, baseUrl, 'script:literal', 'medium', maxUrlLength, warnings)
  }
}

/**
 * 纯解析：从一页或多页静态 HTML（及配套 CSS / JS 文本）提取结构化资源清单。
 * 零 IO、零浏览器、零脚本执行，重复 URL 按高置信度归并并按「高置信优先」排序。
 */
export function extractSiteResources(pages: readonly SiteProbePage[], options: ExtractOptions = {}): SiteProbeResult {
  const maxAssets = options.maxAssets ?? DEFAULT_MAX_ASSETS
  const maxUrlLength = options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH
  const maxColors = options.maxColors ?? DEFAULT_MAX_COLORS
  const images = new Map<string, SiteAssetRef>()
  const videos = new Map<string, SiteAssetRef>()
  const colors = new Map<string, SiteColor>()
  const links: string[] = []
  const navigationUrls: string[] = []
  const stylesheetUrls: string[] = []
  const scriptUrls: string[] = []
  const warnings = new Set<string>()
  let title = ''
  let description = ''
  let finalUrl = pages[0]?.baseUrl ?? ''
  let pageCount = 0

  for (const page of pages) {
    if (pageCount === 0) finalUrl = page.baseUrl
    pageCount += 1
    const { html, baseUrl } = page
    const origin = originOf(baseUrl)

    for (const m of html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi)) {
      if (title === '') title = decodeEntities(m[1]!).replace(/\s+/g, ' ').trim()
    }

    for (const m of html.matchAll(/<(meta|link|img|video|source|a)\b([^>]*)>/gi)) {
      const tag = m[1]!.toLowerCase()
      const attrs = attributesOf(m[2]!)
      const key = (attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase()
      const content = attrs.get('content') ?? ''
      if (tag === 'meta') {
        if (key === 'og:title' && title === '') title = content.trim()
        if ((key === 'description' || key === 'og:description') && description === '') description = content.trim()
        if (key === 'theme-color') addColor(colors, content, 'meta:theme-color', 'high')
        if (key === 'og:image') addAsset(images, content, baseUrl, 'og:image', 'high', maxUrlLength, warnings)
        continue
      }
      if (tag === 'link') {
        const rel = (attrs.get('rel') ?? '').toLowerCase()
        const href = attrs.get('href') ?? ''
        if (rel.includes('stylesheet')) {
          const url = normalizeUrl(href, baseUrl, maxUrlLength)
          if (url !== null && originOf(url) === origin && !stylesheetUrls.includes(url)) stylesheetUrls.push(url)
        } else if (rel.includes('icon') || rel === 'og:image') {
          addAsset(images, href, baseUrl, rel.includes('apple-touch-icon') ? 'apple-touch-icon' : 'link:icon', 'high', maxUrlLength, warnings)
        } else if (rel === 'canonical' || rel === 'alternate') {
          const url = normalizeUrl(href, baseUrl, maxUrlLength)
          if (url !== null && !links.includes(url)) links.push(url)
        }
        continue
      }
      if (tag === 'img') {
        const src = attrs.get('data-src') ?? attrs.get('src') ?? ''
        addAsset(images, src, baseUrl, 'html:img', 'high', maxUrlLength, warnings)
        continue
      }
      if (tag === 'video') {
        addAsset(images, attrs.get('poster') ?? '', baseUrl, 'html:video-poster', 'high', maxUrlLength, warnings)
        addAsset(videos, attrs.get('src') ?? '', baseUrl, 'html:video-src', 'high', maxUrlLength, warnings)
        continue
      }
      if (tag === 'source') {
        const src = attrs.get('src') ?? ''
        if (VIDEO_EXT.test(src)) addAsset(videos, src, baseUrl, 'html:source', 'high', maxUrlLength, warnings)
        else if (IMAGE_EXT.test(src)) addAsset(images, src, baseUrl, 'html:source', 'high', maxUrlLength, warnings)
        continue
      }
      if (tag === 'a') {
        const href = attrs.get('href') ?? ''
        const url = normalizeUrl(href, baseUrl, maxUrlLength)
        if (url !== null && originOf(url) === origin) {
          if (!links.includes(url)) links.push(url)
          if (!navigationUrls.includes(url) && !/#?[^#]*\.(?:png|jpe?g|webp|mp4|webm|pdf|zip)/iu.test(url)) {
            navigationUrls.push(url)
          }
        }
      }
    }

    for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
      collectCss(m[1]!, baseUrl, images, videos, colors, warnings, maxUrlLength)
    }
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      const attrs = attributesOf(m[1]!)
      const src = attrs.get('src') ?? ''
      if (src !== '') {
        const url = normalizeUrl(src, baseUrl, maxUrlLength)
        if (url !== null && originOf(url) === origin && !scriptUrls.includes(url)) scriptUrls.push(url)
      }
      if (m[2]!.trim() !== '') collectScriptLiterals(m[2]!, baseUrl, images, videos, warnings, maxUrlLength)
    }
    for (const css of page.stylesheets ?? []) {
      collectCss(css.text, css.url, images, videos, colors, warnings, maxUrlLength)
    }
    for (const script of page.scripts ?? []) {
      collectScriptLiterals(script.text, script.url, images, videos, warnings, maxUrlLength)
    }
  }

  warnings.add('只解析静态 HTML/CSS/JS：无浏览器渲染、无网页截图、无 JS 执行；正文事实以 web_fetch 为准')
  if (images.size === 0 && videos.size === 0) {
    warnings.add('静态源码中未发现图片/视频直链（可能是前端动态渲染）；改走用户上传或纯排版镜，不编造素材')
  }
  if ([...images.values(), ...videos.values()].some((a) => !a.sameOrigin)) {
    warnings.add('包含跨域 CDN 素材直链：仅推广用户给定站点时使用，须核实版权与登录墙，不搬第三方/付费内容')
  }
  if ([...images.values(), ...videos.values()].some((a) => a.confidence === 'medium')) {
    warnings.add('部分资源来自 JS 字符串字面量（confidence=medium）：下载后必须核实内容与真实可访问性')
  }

  const sortAssets = (list: SiteAssetRef[]): SiteAssetRef[] => list
    .sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === 'high' ? -1 : 1)
      || a.role.localeCompare(b.role) || a.url.localeCompare(b.url))
  const allImages = sortAssets([...images.values()])
  const allVideos = sortAssets([...videos.values()])
  const total = allImages.length + allVideos.length
  if (total > maxAssets) warnings.add(`资源总数 ${String(total)} 超过上限 ${String(maxAssets)}，已按高置信度截断`)

  return {
    finalUrl,
    title,
    description,
    brandColors: [...colors.values()].slice(0, maxColors),
    images: allImages.slice(0, maxAssets),
    videos: allVideos.slice(0, Math.max(0, maxAssets - Math.min(allImages.length, maxAssets))),
    links: links.slice(0, 20),
    warnings: [...warnings],
    pageCount,
    status: 'complete',
    budgetExceeded: false,
    durationMs: 0,
    slowSkips: 0,
    failedSkips: 0,
    navigationUrls: navigationUrls.slice(0, 10),
    stylesheetUrls: stylesheetUrls.slice(0, 4),
    scriptUrls: scriptUrls.slice(0, 4),
  }
}

export interface ProbeSiteOptions {
  maxPages?: number | undefined
  maxAssets?: number | undefined
  /** 整次探测的总墙钟预算（毫秒；缺省 45s，仅供测试缩短）。 */
  totalTimeoutMs?: number | undefined
  /** 仅供单测注入假 fetch；生产缺省用全局 fetch。 */
  fetchImpl?: typeof fetch | undefined
}

function isTimeoutError(err: unknown): boolean {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return true
    if (/timeout|timed out|aborted|超时/iu.test(err.message)) return true
  }
  return false
}

function skipReasonOf(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as unknown as { code?: unknown }).code
    if (typeof code === 'string') return `${code}：${err.message}`
    return err.message
  }
  return String(err)
}

/**
 * 受 SSRF 护栏约束的站点探测：首页 + 最多 `maxPages-1` 个同源导航页（≤3），
 * 每页最多抓 4 份同源 CSS 与 4 份同源 JS；单份抓失败只记 warning，不中断整次探测。
 */
export async function probeSite(
  url: string,
  signal: AbortSignal | undefined,
  options: ProbeSiteOptions = {},
): Promise<SiteProbeResult> {
  await assertSafeDownloadUrl(url)
  const maxPages = Math.max(1, Math.min(3, Math.floor(options.maxPages ?? 1)))
  const totalTimeoutMs = Math.max(100, Math.floor(options.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS))
  const startedAt = Date.now()
  const deadline = startedAt + totalTimeoutMs
  const budgetLabel = `${(totalTimeoutMs / 1000).toFixed(totalTimeoutMs % 1000 === 0 ? 0 : 1)}s`
  const remainingMs = (): number => Math.max(0, deadline - Date.now())
  const warnings: string[] = []
  const visited = new Set<string>()
  let budgetExceeded = false
  let slowSkips = 0
  let failedSkips = 0

  const fetchPage = async (pageUrl: string, timeoutMs: number): Promise<{ html: string; finalUrl: string } | null> => {
    await assertSafeDownloadUrl(pageUrl)
    const res = await downloadExternalBytes(pageUrl, signal, { ...HTML_LIMITS, timeoutMs, fetchImpl: options.fetchImpl })
    const ct = res.contentType.toLowerCase()
    if (ct !== '' && !/text\/html|application\/xhtml\+xml|text\/plain/u.test(ct)) {
      throwError('CS-NET-009', { detail: `站点探测只接受 HTML 页面，收到 ${ct}（图片/视频直链请用 download_image / download_site_video）` })
    }
    return { html: res.bytes.toString('utf8'), finalUrl: res.finalUrl }
  }

  let first: { html: string; finalUrl: string } | null
  try {
    first = await fetchPage(url, Math.min(HTML_LIMITS.timeoutMs, totalTimeoutMs))
  } catch (err) {
    if (signal?.aborted) throw err
    if (isTimeoutError(err) || Date.now() >= deadline) {
      throwError('CS-USER-ERR', {
        message: `站点首页在 ${budgetLabel} 内没有响应（超时，未走通）：${url}\n`
          + '这属于网站慢或不可达，不是「抓到空清单」；不要重复探测同一地址。'
          + '改用 web_fetch 抓正文，或请用户上传素材 / 换一个可达网址。',
      })
    }
    throw err
  }
  if (first === null) throwError('CS-NET-007', { label: '站点 HTML 探测', status: 0 })
  visited.add(first.finalUrl)
  const firstParsed = extractSiteResources([{ html: first.html, baseUrl: first.finalUrl }], { maxAssets: options.maxAssets })
  const queue = [first]
  const queuedFinalUrls = new Set([first.finalUrl])
  let nextPageUrl: string | undefined = firstParsed.navigationUrls.find((u) => !visited.has(u))
  while (queue.length < maxPages && nextPageUrl !== undefined) {
    if (signal?.aborted) {
      warnings.push('⏹ 站点探测被调用方中止：已返回已抓到的结果')
      break
    }
    const remaining = remainingMs()
    if (remaining <= 0) {
      budgetExceeded = true
      const rest = firstParsed.navigationUrls.filter((u) => !visited.has(u))
      slowSkips += rest.length
      warnings.push(`[超时/慢] 探测总时长达到 ${budgetLabel} 预算：已跳过 ${String(rest.length)} 个未抓同源子页，已返回已抓到的结果（站点偏慢，不是首页不可用）`)
      break
    }
    visited.add(nextPageUrl)
    try {
      const next = await fetchPage(nextPageUrl, Math.min(HTML_LIMITS.timeoutMs, Math.max(1, remaining)))
      if (next !== null) {
        visited.add(next.finalUrl)
        // 同 URL（无重定向）也要入队；只跳过已在队列里的 finalUrl，否则 pages 不增长会无限重抓。
        if (!queuedFinalUrls.has(next.finalUrl)) {
          queuedFinalUrls.add(next.finalUrl)
          queue.push(next)
        }
      }
    } catch (err) {
      if (signal?.aborted) {
        warnings.push('⏹ 站点探测被调用方中止：已返回已抓到的结果')
        break
      }
      if (isTimeoutError(err) || Date.now() >= deadline) {
        slowSkips += 1
        warnings.push(`[超时/慢] 子页响应超时已跳过（${nextPageUrl.slice(0, 80)}）：${skipReasonOf(err)}`)
        if (Date.now() >= deadline) {
          budgetExceeded = true
          const rest = firstParsed.navigationUrls.filter((u) => !visited.has(u))
          slowSkips += rest.length
          warnings.push(`[超时/慢] 探测总时长达到 ${budgetLabel} 预算：已停止等待，剩余 ${String(rest.length)} 个子页跳过，返回已抓到的结果`)
          break
        }
      } else {
        failedSkips += 1
        warnings.push(`[未走通] 子页抓取失败已跳过（${nextPageUrl.slice(0, 80)}）：${skipReasonOf(err)}`)
      }
    }
    nextPageUrl = firstParsed.navigationUrls.find((u) => !visited.has(u))
  }

  const pagePlans = queue.map((item) => ({
    item,
    parsed: extractSiteResources([{ html: item.html, baseUrl: item.finalUrl }], { maxAssets: options.maxAssets }),
    stylesheets: [] as Array<{ url: string; text: string }>,
    scripts: [] as Array<{ url: string; text: string }>,
  }))
  const resources: Array<{ pageIndex: number; kind: '样式表' | '脚本'; url: string }> = []
  pagePlans.forEach((plan, pageIndex) => {
    for (const cssUrl of plan.parsed.stylesheetUrls) resources.push({ pageIndex, kind: '样式表', url: cssUrl })
    for (const jsUrl of plan.parsed.scriptUrls) resources.push({ pageIndex, kind: '脚本', url: jsUrl })
  })
  for (let i = 0; i < resources.length; i += 1) {
    const res = resources[i]!
    if (signal?.aborted) {
      warnings.push('⏹ 站点探测被调用方中止：已返回已抓到的结果')
      break
    }
    const remaining = remainingMs()
    if (remaining <= 0) {
      budgetExceeded = true
      const skipped = resources.length - i
      slowSkips += skipped
      warnings.push(`[超时/慢] 探测总时长达到 ${budgetLabel} 预算：剩余 ${String(skipped)} 份同源 CSS/JS 未抓取，已返回已抓到的部分`)
      break
    }
    try {
      const fetched = await downloadExternalBytes(res.url, signal, {
        ...SUBRESOURCE_LIMITS,
        timeoutMs: Math.min(SUBRESOURCE_LIMITS.timeoutMs, Math.max(1, remaining)),
        ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      })
      const plan = pagePlans[res.pageIndex]!
      const bucket = res.kind === '样式表' ? plan.stylesheets : plan.scripts
      bucket.push({ url: fetched.finalUrl, text: fetched.bytes.toString('utf8') })
    } catch (err) {
      if (signal?.aborted) {
        warnings.push('⏹ 站点探测被调用方中止：已返回已抓到的结果')
        break
      }
      if (isTimeoutError(err) || Date.now() >= deadline) {
        slowSkips += 1
        warnings.push(`[超时/慢] ${res.kind}响应超时已跳过（${res.url.slice(0, 80)}）：${skipReasonOf(err)}`)
        if (Date.now() >= deadline) {
          budgetExceeded = true
          const rest = resources.length - i - 1
          slowSkips += rest
          warnings.push(`[超时/慢] 探测总时长达到 ${budgetLabel} 预算：已停止等待，剩余 ${String(rest)} 份同源 CSS/JS 跳过，返回已抓到的部分`)
          break
        }
      } else {
        failedSkips += 1
        warnings.push(`[未走通] ${res.kind}读取失败已跳过（${res.url.slice(0, 80)}）：${skipReasonOf(err)}`)
      }
    }
  }

  const pages: SiteProbePage[] = pagePlans.map((plan) => ({
    html: plan.item.html,
    baseUrl: plan.item.finalUrl,
    stylesheets: plan.stylesheets,
    scripts: plan.scripts,
  }))
  const result = extractSiteResources(pages, { maxAssets: options.maxAssets })
  const partial = budgetExceeded || slowSkips > 0 || failedSkips > 0
  return {
    ...result,
    status: partial ? 'partial' : 'complete',
    budgetExceeded,
    durationMs: Date.now() - startedAt,
    slowSkips,
    failedSkips,
    warnings: [...new Set([...warnings, ...result.warnings])],
  }
}
