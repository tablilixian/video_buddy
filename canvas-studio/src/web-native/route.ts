/**
 * web-native 镜页的放行路由（CV-500 · T-02，T-18 从 `routes.ts` 抽出）。
 *
 * 为什么单独一个模块：`routes.ts` 已 4.1k 行、`registerStudioRoutes` 单函数 3.3k 行，
 * 都靠 `file-size-guard` 的白名单棘轮活着。往里再加一百多行等于把棘轮当橡皮筋。
 * 抽出来之后 `routes.ts` 只留一行注册，逻辑与判据都在这里。
 *
 * ## 这条路由和 `/canvas-studio/assets` 的区别
 *
 * | | assets 路由 | 本路由 |
 * |---|---|---|
 * | 服务对象 | 用户目录里的资产 | `<projectDir>/web-native/<sid>/` 下的镜页（registry 解析目录） |
 * | 跨站 | 一律 403 | 沙箱 iframe（`Origin: null` 或不带 Origin）放行 |
 * | 扩展名 | `ASSET_CONTENT_TYPES` | 独立白名单（**刻意不把 `.html` 并进去**） |
 *
 * 判据六项见 `tests/web-native-route.test.mjs`。
 */
import { isIP } from 'node:net'
import { BlockList } from 'node:net'
import { open, readFile, realpath, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { isInsideDir, looksTraversing, parseWebNativeSegments, resolveWebNativeFile, webNativeShotDir, WEB_NATIVE_ID_PATTERN } from './paths.js'
import { applyBindings } from './bindings.js'
import { injectSeekRuntime } from './inject-runtime.js'
import { readThreeIife } from './three-asset.js'
import { shellCsp, shotCsp } from './csp.js'
import { shellPageHtml } from './shell-page.js'
import { parseByteRange, type ByteRange } from '../http-range.js'

/** 放行路由的前缀（`publish` 侧写文件、`route` 侧读文件共用同一个常量）。 */
export const ROUTE_WEB_NATIVE = '/canvas-studio/web-native'

/**
 * shell 页路由（T-20）：`/canvas-studio/web-native-shell/<projectId>/<shotId>`。
 *
 * 为什么单独一条而不是复用镜页前缀：shell 页是**宿主自己拼的**同源页面（H2 的隔离层），
 * 它不是项目目录里的文件，没有「路径锁死到 `<pid>/web-native/<sid>`」这回事。
 * 把它塞进镜页前缀会让「前缀 = 项目文件」这条心智模型失效。
 */
export const ROUTE_WEB_NATIVE_SHELL = '/canvas-studio/web-native-shell'

/**
 * 本路由专属的扩展名 → Content-Type 表。
 *
 * **刻意不并入 `ASSET_CONTENT_TYPES`**：那张表服务 `/canvas-studio/assets`（用户目录里的
 * 资产），把 `.html` 加进去等于给既有资产路由开一个「用户目录里的 HTML 变同源页面」的口子。
 * 表外的扩展名一律 403 —— 不下发 `octet-stream`，否则浏览器会按嗅探猜类型，等于绕过白名单。
 */
export const WEB_NATIVE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

/** 回环地址集（与 `routes.ts` 里那份语义相同；本模块自带一份，避免反向依赖）。 */
const LOOPBACK = new BlockList()
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4')
LOOPBACK.addSubnet('::1', 128, 'ipv6')

/**
 * 本路由需要的请求上下文。结构上与 `routes.ts` 的 `StudioRequestContext` 兼容
 * （duck typing），这样调用方直接传 `requestContext(req, expectedPort())` 即可。
 */
export interface WebNativeRequestContext {
  readonly remoteAddress: string | undefined
  readonly origin: string | undefined
  readonly host: string | undefined
  readonly secFetchSite?: string | undefined
  readonly expectedPort: number | undefined
}

/**
 * 判这条请求能不能碰镜页。**照抄 `studioAuthority` 的四项校验**，唯一差别是 cross-site 分支。
 *
 * 宿主把跨站请求一律挡死，而镜页在 opaque origin 下**必然**是 cross-site，所以这里改判
 * 「没有正常 origin」才放行 —— 除 `null`/缺失之外的任何 origin（含 `http://evil`）都不放行。
 *
 * 注意这不是「放开沙箱」：判据只认「沙箱文档」这一种形态，沙箱里 `fetch` 仍被
 * CSP `connect-src 'none'` 封死（T-28）。
 */
export function webNativeAuthority(context: WebNativeRequestContext): URL | undefined {
  if (context.remoteAddress === undefined || context.host === undefined) return undefined
  const address = context.remoteAddress.replace(/^\[|\]$/gu, '').split('%', 1)[0]!
  const family = isIP(address)
  if (family === 0 || !LOOPBACK.check(address, family === 4 ? 'ipv4' : 'ipv6')) return undefined
  let authority: URL
  try {
    authority = new URL(`http://${context.host}`)
  } catch {
    return undefined
  }
  if (
    authority.protocol !== 'http:'
    || Number(authority.port || '80') !== context.expectedPort
    || authority.hostname !== '127.0.0.1'
  ) return undefined
  if (context.secFetchSite === 'cross-site') {
    // 沙箱 iframe 有两种跨站请求形态，实测都得放行（T-03 真机探针）：
    // ① CORS 模式（`@font-face`、fetch）：带 `Origin: null`；
    // ② no-cors 模式（`<img>` / `<link rel=stylesheet>` / `<video>`）：**根本不带 Origin**。
    // 只认 ① 会让图片与 tokens.css 全 403（探针首轮实测就是 tokenBg/imgWidth 全空）。
    return context.origin === 'null' || context.origin === undefined ? authority : undefined
  }
  // 同源请求（预览弹层自己加载镜页）按普通站内请求处理。
  return context.origin === undefined || context.origin === `http://127.0.0.1:${String(context.expectedPort)}`
    ? authority
    : undefined
}

/**
 * 按 Range 读文件区间（无 Range 时整读）。区间文件走 `open/read` 只读这一段，避免每个
 * Range 请求都把整段 mp4 重新读进内存。
 */
async function readRangeOrWhole(path: string, range: ByteRange | undefined): Promise<Buffer> {
  if (range === undefined) return readFile(path)
  const length = range.end - range.start + 1
  const buffer = Buffer.allocUnsafe(length)
  const handle = await open(path, 'r')
  try {
    let offset = 0
    while (offset < length) {
      const { bytesRead } = await handle.read(buffer, offset, length - offset, range.start + offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    return offset === length ? buffer : buffer.subarray(0, offset)
  } finally {
    await handle.close().catch(() => undefined)
  }
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  if (res.destroyed) return
  const body = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(body)
}

/** 路由注册项（与 `ctx.webServer.register` 的入参形状一致）。 */
export interface WebNativeRouteEntry {
  readonly kind: 'prefix'
  readonly path: string
  readonly handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>
}

/** `resolveProjectDirOf` 需要的最小 registry 面（结构化类型，ProjectRegistry 天然满足）。 */
export interface ProjectDirLookupSource {
  readonly list: () => Promise<readonly { readonly id: string }[]>
  readonly dirOf: (projectId: string) => string
}

/**
 * CV-500 P0-1 的项目目录解析器（routes.ts 一行接线，判据在这里可单测）。
 *
 * 先 `list()` 把 registry 缓存灌进来（`dirOf` 的安全网回退只对「缓存未加载」成立，
 * 灌过缓存的 registry 不存在这个借口），再按记录判存在：项目不存在返回 `undefined`
 * —— 路由据此 404。**不许**落进 `dirOf` 的 `projects/<id>` 回退：不存在的项目没有
 * 可服务的合法目录，任何回退都是在猜（真机孤儿目录事故的另一半）。
 */
export function resolveProjectDirOf(registry: ProjectDirLookupSource): (projectId: string) => Promise<string | undefined> {
  return async (projectId) => {
    const projects = await registry.list()
    if (!projects.some((entry) => entry.id === projectId)) return undefined
    return registry.dirOf(projectId)
  }
}

export interface RegisterWebNativeRouteDeps {
  /** 与 `ctx.webServer.register` 同形状：可能返回 dispose，也可能返回 void。 */
  readonly register: (entry: WebNativeRouteEntry) => void | (() => void)
  /** 项目 id → 磁盘目录（registry 解析）。**项目不存在必须返回 undefined**（路由据此 404，不回退）。 */
  readonly projectDirOf: (projectId: string) => Promise<string | undefined>
  /** 与 `routes.ts` 里同一份请求上下文构造器（照传，不在本模块重复实现）。 */
  readonly requestContext: (req: IncomingMessage) => WebNativeRequestContext
  /** 当前监听端口（`routes.ts` 的 `expectedPort()`）。 */
  readonly expectedPort: () => number | undefined
}

/**
 * 注册放行路由。**只读**（GET/HEAD）、路径锁死、响应带 `ACAO: null`。
 *
 * 返回 dispose（`routes.ts` 把这些返回值收进数组、插件停用时统一调用）；
 * 宿主不给 dispose 时返回空函数，保证调用方永远有东西可调。
 */
export function registerWebNativeRoute(deps: RegisterWebNativeRouteDeps): () => void {
  const dispose = deps.register({
    kind: 'prefix',
    path: ROUTE_WEB_NATIVE,
    handler: async (req, res) => {
      const context = deps.requestContext(req)
      const authority = webNativeAuthority({ ...context, expectedPort: context.expectedPort ?? deps.expectedPort() })
      if (authority === undefined) {
        sendJson(res, 403, { error: 'canvas-studio web-native request authority rejected' })
        return
      }
      // T-28：镜页 CSP 的 font/img/media 必须写宿主 origin（opaque origin 下 'self' 匹配不到任何 URL）。
      const origin = authority.origin
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: 'web-native pages only support GET/HEAD' })
        return
      }
      // 注意：**不用 `new URL()` 取 pathname** —— 它会把 `..` 段归一化掉，穿越样本就
      // 变成「路由没看见」而不是「路由挡住了」。这里按原始 URL 切前缀，让 looksTraversing 真生效。
      const rawUrl = req.url ?? '/'
      const queryAt = rawUrl.indexOf('?')
      const rawPathname = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt)
      const rawTail = rawPathname.startsWith(ROUTE_WEB_NATIVE)
        ? rawPathname.slice(ROUTE_WEB_NATIVE.length)
        : ''
      // decode 之前先粗筛：`..` / `%2e%2e%2f` / 反斜杠 / NUL 一律 403（别等 decode 抛错）。
      if (looksTraversing(rawTail)) {
        sendJson(res, 403, { error: 'forbidden web-native path' })
        return
      }
      // CR-002：decodeURIComponent 对 malformed 编码会抛 URIError —— 必须进 try。
      let segments: string[]
      try {
        segments = decodeURIComponent(rawTail).split('/').filter((part) => part !== '')
      } catch {
        sendJson(res, 400, { error: 'malformed web-native path' })
        return
      }
      const parsed = parseWebNativeSegments(segments)
      if (!parsed.ok) {
        // 段数不足与非法段同码：不给探测者区分「路径形态对不对」的反馈。
        sendJson(res, 403, { error: 'forbidden web-native path' })
        return
      }
      // CV-500 P0-1：项目目录走 registry 解析（标题 sanitize 的 `dir`），**不回退**
      // `projects/<projectId>`。旧实现拿 projectId 当目录名，和写通道「口径一致地错」；
      // 项目不存在时 404 —— 不存在的项目没有可服务的合法目录，任何回退都是在猜。
      const projectDir = await deps.projectDirOf(parsed.target.projectId)
      if (projectDir === undefined) {
        sendJson(res, 404, { error: 'web-native project not found' })
        return
      }
      const absolute = resolveWebNativeFile(projectDir, parsed.target)
      if (absolute === undefined) {
        sendJson(res, 403, { error: 'forbidden web-native path' })
        return
      }
      // 软链逃逸的最后一道：两侧都 realpath 后再比前缀（macOS `/var`→`/private/var` 也吃得住）。
      const base = webNativeShotDir(projectDir, parsed.target.shotId)
      let baseReal: string
      let fileReal: string
      try {
        baseReal = await realpath(base)
        fileReal = await realpath(absolute)
      } catch {
        sendJson(res, 404, { error: 'web-native file not found' })
        return
      }
      if (!isInsideDir(baseReal, fileReal)) {
        sendJson(res, 403, { error: 'forbidden web-native path' })
        return
      }
      const type = WEB_NATIVE_CONTENT_TYPES[extname(fileReal).toLowerCase()]
      if (type === undefined) {
        sendJson(res, 403, { error: 'web-native file type not allowed' })
        return
      }
      let data: Buffer
      let size = 0
      let range: ByteRange | undefined
      try {
        const info = await stat(fileReal)
        if (info.isDirectory()) {
          sendJson(res, 403, { error: 'web-native path is a directory' })
          return
        }
        size = info.size
        if (type.startsWith('text/html')) {
          data = await readFile(fileReal)
        } else {
          // 2026-12-23：媒体文件必须支持 Range/206 —— 否则 `<video>` 的 `seekable` 为 [0,0]、
          // `currentTime` 被钳死在 0，逐帧 seek 看着「触发过 seeked」实际永远第一帧（真机复现）。
          // 与 `/canvas-studio/assets` 同一口径（`http-range.ts`）：200 也带 `accept-ranges: bytes`。
          const parsedRange = parseByteRange(req.headers.range, size)
          if (parsedRange === 'invalid') {
            res.statusCode = 416
            res.setHeader('content-range', `bytes */${size}`)
            res.end()
            return
          }
          range = parsedRange
          data = await readRangeOrWhole(fileReal, range)
        }
      } catch {
        sendJson(res, 404, { error: 'web-native file not found' })
        return
      }
      // seek runtime 在**下发时**注入（文件保持原样，见 `inject-runtime.ts`）：
      // 渲染窗口与预览弹层吃同一份下发结果 ⇒「预览第 N 帧 = 成片第 N 帧」天然成立。
      if (type.startsWith('text/html')) {
        // CV-500 P0-2：`data-bind` 绑定也在下发时注入。写盘走原始 HTML（改数据不重写
        // HTML），但 workspace 的 `applyBindings` 只用来生成回执摘要 —— 此前渲染链路上
        // 没有任何一处真注入，data.json 是死数据、`___` 占位符直接进画面。顺序固定：
        // **先换文本、后插 seek runtime**，渲染窗口与预览弹层吃同一次下发。
        // data.json 缺失 / 解析失败 / 注入抛错（token 缺失等，CS-WEB-003）一律按原样
        // 下发 —— 闸在渲染前的预检（CV-502 · S1 起预检读的就是这份盘上文件，缺键 /
        // 坏文件都会挡渲染），下发层不陪葬；占位符可见反而便于排查「数据为什么没进去」。
        // 但**不再静默**：预览弹层也走这条路，预览时没有预检拦着，注入失败必须留痕。
        let html = data.toString('utf8')
        const dataText = await readFile(join(base, 'data.json'), 'utf8').catch(() => undefined)
        if (dataText !== undefined) {
          try {
            const dataJson = JSON.parse(dataText) as Record<string, unknown>
            html = applyBindings(html, dataJson).html
          } catch (cause) {
            console.warn(`[canvas-studio] web-native 镜页注入失败，已原样下发（${parsed.target.projectId}/${parsed.target.shotId}）：`
              + `${cause instanceof Error ? cause.message : String(cause)}`)
          }
        }
        // 3D 镜（脚本路）：镜页写 data-wn-three 声明页内脚本暴露 window.__wn3d。
        // three IIFE 惰性读（非 3D 镜不付 684KB 读盘），注入点自己判标记并决定注不注。
        const threeIife = html.includes('data-wn-three') ? await readThreeIife() : undefined
        data = Buffer.from(injectSeekRuntime(html, parsed.target.shotId, threeIife), 'utf8')
      }
      if (res.destroyed) return
      res.setHeader('content-type', type)
      // 改稿循环会覆盖同名文件（§4.0），所以不能强缓存。
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      // 沙箱 iframe 的 origin 是 `null`；`ACAO: null` 比 `*` 严且实测等价生效（§5.5）。
      res.setHeader('access-control-allow-origin', 'null')
      res.setHeader('vary', 'origin')
      if (type.startsWith('text/html')) {
        // 只给 HTML 下 CSP：CSS/PNG 不需要，也不该多一层解释成本。
        res.setHeader('content-security-policy', shotCsp(origin))
      }
      res.setHeader('accept-ranges', 'bytes')
      res.setHeader('content-length', String(data.byteLength))
      if (range === undefined) {
        res.statusCode = 200
      } else {
        res.statusCode = 206
        res.setHeader('content-range', `bytes ${range.start}-${range.end}/${size}`)
      }
      res.end(req.method === 'HEAD' ? undefined : data)
    },
  })
  const disposeShell = deps.register({
    kind: 'prefix',
    path: ROUTE_WEB_NATIVE_SHELL,
    handler: async (req, res) => {
      const context = deps.requestContext(req)
      const authority = webNativeAuthority({ ...context, expectedPort: context.expectedPort ?? deps.expectedPort() })
      if (authority === undefined) {
        sendJson(res, 403, { error: 'canvas-studio web-native shell request rejected' })
        return
      }
      const shellOrigin = authority.origin
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: 'web-native shell only supports GET/HEAD' })
        return
      }
      const rawUrl = req.url ?? '/'
      const queryAt = rawUrl.indexOf('?')
      const rawPathname = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt)
      const rawTail = rawPathname.startsWith(ROUTE_WEB_NATIVE_SHELL)
        ? rawPathname.slice(ROUTE_WEB_NATIVE_SHELL.length)
        : ''
      if (looksTraversing(rawTail)) {
        sendJson(res, 403, { error: 'forbidden web-native shell path' })
        return
      }
      let segments: string[]
      try {
        segments = decodeURIComponent(rawTail).split('/').filter((part) => part !== '')
      } catch {
        sendJson(res, 400, { error: 'malformed web-native shell path' })
        return
      }
      if (segments.length !== 2 || segments.some((part) => !WEB_NATIVE_ID_PATTERN.test(part))) {
        sendJson(res, 403, { error: 'forbidden web-native shell path' })
        return
      }
      const [projectId, shotId] = segments as [string, string]
      // 画幅由调用方给（渲染器自己知道；shell 页不猜 —— 猜错会整片被裁）。
      const query = new URLSearchParams(queryAt === -1 ? '' : rawUrl.slice(queryAt + 1))
      const width = Number(query.get('w') ?? '')
      const height = Number(query.get('h') ?? '')
      if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > 8192 || height > 8192) {
        sendJson(res, 400, { error: 'web-native shell 需要合法画幅参数 ?w=<int>&h=<int>（1–8192）' })
        return
      }
      const html = shellPageHtml({
        shotUrl: `${ROUTE_WEB_NATIVE}/${projectId}/${shotId}/index.html`,
        shotId,
        canvas: { width, height },
      })
      if (res.destroyed) return
      res.statusCode = 200
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      // shell 页是宿主自己拼的同源页（不是用户 HTML），可以用 'self'；frame-src 指宿主自己。
      res.setHeader('content-security-policy', shellCsp(shellOrigin))
      res.end(req.method === 'HEAD' ? undefined : html)
    },
  })
  // 两条路由一起回收（返回 dispose 是 `routes.ts` 的约定：插件停用时统一调用）。
  const disposes: unknown[] = [dispose, disposeShell]
  return () => {
    for (const maybe of disposes) {
      if (typeof maybe === 'function') (maybe as () => void)()
    }
  }
}
