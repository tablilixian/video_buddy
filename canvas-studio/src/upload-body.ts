/**
 * 大文件上传体的流式落盘（P1-2）。
 *
 * 为什么需要它：`routes.ts` 的 `readRawBody` 把整个请求体累成 Buffer —— 视频上限
 * 放宽到 512MB 后，一次上传会瞬时占 ~1GB（chunk 列表 + concat）。这里边读边写
 * 到临时文件，超限立刻中止并清理半截文件，内存占用与文件大小无关。
 *
 * 产物是临时文件路径（由调用方交给 `saveLocalAssetFromFile` /
 * `importVideoAssetFromFile` / `addMediaFromFile` 登记），调用方必须在 finally
 * 里 `cleanup()`。
 */
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface UploadTempFile {
  /** 临时文件绝对路径。 */
  readonly path: string
  /** 实际收到的字节数。 */
  readonly bytes: number
  /** 删除临时目录（幂等；调用方在 finally 里调用）。 */
  cleanup(): Promise<void>
}

/** 把请求体流式写入临时文件；超过 `maxBytes` 立即中止（错误文案含 `body too large`）。 */
export async function receiveUploadToTemp(
  req: IncomingMessage,
  signal: AbortSignal,
  maxBytes: number,
): Promise<UploadTempFile> {
  const dir = await mkdtemp(join(tmpdir(), 'cs-upload-'))
  const filePath = join(dir, 'payload')
  let bytes = 0
  const counter = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null, data?: Buffer) => void) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > maxBytes) {
        // 与 routes.ts 的 readRawBody 同一文案口径：路由按 `body too large` 映射 413。
        callback(new Error(`body too large（上限 ${Math.round(maxBytes / 1024 / 1024)}MB）`))
        return
      }
      callback(null, buffer)
    },
  })
  try {
    await pipeline(req, counter, createWriteStream(filePath, { flags: 'wx', mode: 0o600 }), { signal })
  } catch (cause) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw cause
  }
  return {
    path: filePath,
    bytes,
    cleanup: () => rm(dir, { recursive: true, force: true }).catch(() => undefined),
  }
}
