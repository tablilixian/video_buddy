/**
 * 单区间 `Range: bytes=` 解析（`/canvas-studio/assets` 与 `/canvas-studio/web-native` 共用）。
 *
 * 为什么必须两条路由共用一份：`<video>` 的流式播放与逐帧 seek 都依赖 `Accept-Ranges: bytes`
 * 与 206 分段响应；抽到单独模块是为了不再出现「assets 有 Range、web-native 漏了」的分叉
 * （2026-12-23 真机：web-native 整文件 200 ⇒ `seekable=[0,0]`、`currentTime` 恒 0）。
 */

/** 闭区间字节范围（含 `start` 与 `end`）。 */
export interface ByteRange {
  readonly start: number
  readonly end: number
}

/**
 * Parse a single-range `bytes=` header against a file size. Returns the
 * inclusive byte span, `'invalid'` for an unsatisfiable range (HTTP 416), or
 * `undefined` when the header is absent/malformed (serve the whole file).
 */
export function parseByteRange(
  header: string | undefined,
  size: number,
): ByteRange | 'invalid' | undefined {
  if (header === undefined) return undefined
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim())
  if (match === null) return undefined
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return undefined
  let start: number
  let end: number
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isInteger(suffix) || suffix <= 0) return 'invalid'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1)
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= size) {
    return 'invalid'
  }
  return { start, end }
}
