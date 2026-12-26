/**
 * 外部 URL 安全下载护栏（2026-12-24 · 站点资源提取共用）。
 *
 * ## 为什么单独成文件
 *
 * `generate.ts` 里的 `assertSafeDownloadUrl` / `downloadBytes` 只校验**原始 URL**，
 * 遇到 `302 Location: http://169.254.169.254/...` 时 fetch 默认自动跟随，SSRF 护栏
 * 形同虚设。站点探测（`site_probe`）、官网视频下载（`download_site_video`）与既有
 * `download_image` 都需要同一套「逐跳复核 + 流式字节上限 + 超时」能力，故抽到本模块
 * 作为唯一实现点；`generate.ts` 保留内部产物下载用的 `downloadBytes`，外链入口统一走
 * `downloadExternalBytes`。
 *
 * ## 护栏语义
 *
 * - 只放行 http/https；拒 localhost 族、IP 字面量命中环回/私网/链路本地/云元数据/ULA；
 *   （DNS 级「域名解析到私网」属理论攻击面，桌面本机 app 有 loopback 同源门禁兜底，
 *   不做 DNS 解析以免引入网络依赖与延迟。）
 * - 重定向用 `redirect: 'manual'` 逐跳解析并复核，最多 5 跳；任何一跳落受限网段即拒收。
 * - 流式计数，超 `maxBytes` 立刻中止；以 `AbortSignal.any` 合并调用方 signal 与超时。
 */
import { isIP } from 'node:net'
import { throwError } from './error-system.js'

const MAX_REDIRECTS = 5

/** IPv4/IPv6 受限网段判定（环回/私网/链路本地/ULA/保留/组播/广播）。 */
export function isBlockedIp(ip: string): boolean {
  if (ip === '::1' || ip === '::') return true
  const v4 = ip.startsWith('::ffff:') ? ip.slice('::ffff:'.length) : ip
  const parts = v4.split('.').map(Number)
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const a = parts[0]!
    if (a === 0 || a === 127 || a === 10 || a === 255) return true // 保留 / 环回 / A 私网 / 广播
    if (a === 172 && parts[1]! >= 16 && parts[1]! <= 31) return true // 172.16/12
    if (a === 192 && parts[1]! === 168) return true // 192.168/16
    if (a === 169 && parts[1]! === 254) return true // 链路本地（含 169.254.169.254 云元数据）
    if (a >= 224) return true // 组播/保留
    return false
  }
  const lower = ip.toLowerCase()
  // IPv6 ULA fc00::/7、链路本地 fe80::/10。
  return lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe8')
    || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')
}

/**
 * CR-011：SSRF 防护——只允许 http/https，且目标地址不得指向受限网段。
 * 覆盖本产品实际可被利用的攻击面：agent 参数诱导 Host 抓取云元数据
 * （169.254.169.254）、本机服务（127.0.0.1 / localhost）、内网（10/8、172.16/12、
 * 192.168/16、链路本地）。
 */
export async function assertSafeDownloadUrl(url: string): Promise<void> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throwError('CS-NET-009', { detail: `非法下载地址: ${url}` })
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throwError('CS-NET-009', { detail: `仅支持 http/https 下载地址，收到: ${parsed.protocol}` })
  }
  const hostname = parsed.hostname
  const lower = hostname.toLowerCase()
  if (lower === 'localhost' || lower.endsWith('.localhost')) {
    throwError('CS-NET-009', { detail: `下载地址指向受限网络: ${hostname}` })
  }
  if (isIP(hostname) !== 0 && isBlockedIp(hostname)) {
    throwError('CS-NET-009', { detail: `下载地址指向受限网络: ${hostname}` })
  }
}

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308])

export interface GuardedDownloadResult {
  bytes: Buffer
  finalUrl: string
  contentType: string
}

/**
 * 外链字节下载：初始 URL 与每一次重定向目标都过 `assertSafeDownloadUrl`，
 * 流式计数受 `maxBytes` / `timeoutMs` 约束。返回最终 URL 供相对路径解析。
 */
export async function downloadExternalBytes(
  url: string,
  signal: AbortSignal | undefined,
  opts: { maxBytes: number; timeoutMs: number; label: string; fetchImpl?: typeof fetch | undefined },
): Promise<GuardedDownloadResult> {
  const timeout = AbortSignal.timeout(opts.timeoutMs)
  const composed = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout
  const fetchImpl = opts.fetchImpl ?? fetch
  let current = url
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      await assertSafeDownloadUrl(current)
      const response = await fetchImpl(current, { signal: composed, redirect: 'manual' })
      if (REDIRECT_CODES.has(response.status)) {
        const location = response.headers.get('location')
        if (location === null || location.trim() === '') {
          throwError('CS-NET-007', { label: opts.label, status: response.status })
        }
        if (hop === MAX_REDIRECTS) {
          throwError('CS-NET-009', { detail: `${opts.label}重定向超过 ${String(MAX_REDIRECTS)} 跳，已中止` })
        }
        try {
          current = new URL(location, current).toString()
        } catch {
          throwError('CS-NET-009', { detail: `${opts.label}返回非法重定向地址: ${location.slice(0, 120)}` })
        }
        continue
      }
      if (!response.ok) throwError('CS-NET-007', { label: opts.label, status: response.status })
      const declared = Number(response.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > opts.maxBytes) {
        throwError('CS-NET-008', { label: opts.label, maxBytes: opts.maxBytes })
      }
      const body = (response as { body?: ReadableStream<Uint8Array> | null }).body
      if (body === undefined || body === null) {
        const bytes = Buffer.from(await response.arrayBuffer())
        if (bytes.byteLength > opts.maxBytes) {
          throwError('CS-NET-008', { label: opts.label, maxBytes: opts.maxBytes })
        }
        return { bytes, finalUrl: current, contentType: response.headers.get('content-type') ?? '' }
      }
      const reader = body.getReader()
      const chunks: Uint8Array[] = []
      let total = 0
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          total += value.byteLength
          if (total > opts.maxBytes) {
            throwError('CS-NET-008', { label: opts.label, maxBytes: opts.maxBytes })
          }
          chunks.push(value)
        }
      } finally {
        reader.releaseLock()
      }
      return { bytes: Buffer.concat(chunks), finalUrl: current, contentType: response.headers.get('content-type') ?? '' }
    }
    throwError('CS-NET-009', { detail: `${opts.label}重定向超过 ${String(MAX_REDIRECTS)} 跳，已中止` })
  } catch (cause) {
    // 已是业务错误码（CS-NET-007/008/009…）原样上抛，不二次包装。
    if (cause !== null && typeof cause === 'object' && typeof (cause as { code?: unknown }).code === 'string') {
      throw cause
    }
    // W5：超时从「裸 AbortError/TimeoutError」映射成可读错误码（CS-NET-013）——
    // 旧实现把 4 分钟超时包成 CS-UNC-000「内部错误」，不在 F4 retryTools，模型同 URL 重试 3 次。
    if (timeout.aborted && signal?.aborted !== true) {
      throwError('CS-NET-013', {
        label: opts.label,
        seconds: String(Math.max(1, Math.round(opts.timeoutMs / 1000))),
        detail: cause instanceof Error ? cause.message : String(cause),
      })
    }
    throw cause
  }
}
