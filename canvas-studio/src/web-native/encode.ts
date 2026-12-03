/**
 * 逐帧编码（CV-500 · T-12，T-29 改预转 yuv420p）。
 *
 * ## 为什么是 rawvideo 预转 yuv420p，而不是 PNG 或 BGRA 直喂
 *
 * 前置标定实测：900 帧 4K —— BGRA **108.1s** vs PNG **286s**（§14.1 第 2 条）。差别不在
 * 编码器，在编码这一步之前：PNG 要在**主线程**里压一遍（Electron 的 `toPNG()` 是同步的），
 * 900 帧 × (压缩 + 解码) 直接把主线程占满，还会让每帧多一次全量拷贝。
 *
 * T-29 的 D-24 真测再推翻「BGRA 一跳到底」：预转 `yuv420p` 后喂管道，1080p 吞吐
 * **1.19×**、4K **1.52×**，写管道阻塞降 78–88%；搬 worker 反而 0.82×@1080p
 * （多一次 33MB 线程拷贝）。所以转换留在主线程，用可复用的 scratch 缓冲，
 * 具体纯函数在 `pixel-format.ts`。
 *
 * ## 边界：本模块**不碰 Electron**
 *
 * `image.toBitmap()` 只有 Electron 主进程有。这里只接受 `Uint8Array`（BGRA），
 * 于是：① 宿主负责取位图，编码器只负责按尺寸校验 + 喂管道；② 测试能在纯 node 里跑
 * **真 ffmpeg**，而不是靠 mock 自证。
 *
 * `toPNG()` 只留一处用途：**封面**（分镜卡首帧）。那是给人看的静态图，压一次的代价可忽略。
 */
import { throwError } from '../error-system.js'
import { writeFile } from 'node:fs/promises'
import { runFfmpegPipe, type FfmpegPipeSession } from '../ffmpeg-run.js'
import { bgraToI420, i420BytesOf } from './pixel-format.js'

/** 编码器档位（A 档 2x 直出 4K / C 档 1x 1080p；B 档降采样已取消，§6.2）。 */
export type EncodeTier = 'A-4k' | 'C-1080p'

export interface EncodeOptions {
  readonly ffmpegPath: string
  readonly outputPath: string
  readonly width: number
  readonly height: number
  readonly fps: number
  /**
   * CV-500 批 D2：**编码时缩放到的目标尺寸**（缺省 = 输入尺寸，零缩放）。
   *
   * 为什么需要：`capturePage()` 返物理像素，C 档（draft）在 Retina 上截到的是
   * 画幅 × DPR。产物必须是画幅（1080p），所以这一跳在编码器里做 —— 用 2× 截帧再缩，
   * 等效超采样，画质只会更好，码率/时长不受影响。
   */
  readonly scaleTo?: { readonly width: number; readonly height: number }
  /** 画质：`high` = crf 18（默认），`standard` = crf 23。分辨率靠画幅，不靠码率。 */
  readonly quality?: 'high' | 'standard'
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

export interface EncodeResult {
  readonly path: string
  readonly frames: number
  readonly durationSeconds: number
  readonly width: number
  readonly height: number
  readonly bytes: number
}

export interface EncodeSession {
  /** 推一帧 BGRA。字节数不符立刻抛（错尺寸会让整片错位，且只在播放时才发现）。 */
  pushFrame(bgra: Uint8Array): Promise<void>
  finish(): Promise<EncodeResult>
  abort(reason?: unknown): Promise<void>
  readonly frames: number
}

/** 一帧 BGRA 应有的字节数。 */
export function frameBytesOf(width: number, height: number): number {
  return width * height * 4
}

/** ffmpeg 参数（纯函数，便于断言「没有偷偷换成 PNG / 没有重采样」）。 */
export function encodeArgs(options: Pick<EncodeOptions, 'outputPath' | 'width' | 'height' | 'fps' | 'quality' | 'scaleTo'>): string[] {
  const crf = options.quality === 'standard' ? '23' : '18'
  const scale = options.scaleTo === undefined
    ? []
    : ['-vf', `scale=${String(options.scaleTo.width)}:${String(options.scaleTo.height)}:flags=lanczos`]
  return [
    '-y',
    '-hide_banner',
    '-loglevel', 'error',
    // 输入：宿主线程预转的裸 I420，尺寸/帧率由参数给定（不是从容器读）。
    '-f', 'rawvideo',
    '-pix_fmt', 'yuv420p',
    '-s', `${String(options.width)}x${String(options.height)}`,
    '-r', String(options.fps),
    '-i', 'pipe:0',
    // 页面禁自带音轨（WN-09），成片音轨由 mux 阶段给。
    '-an',
    ...scale,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', crf,
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    options.outputPath,
  ]
}

export function startEncode(options: EncodeOptions): EncodeSession {
  const expected = frameBytesOf(options.width, options.height)
  let frames = 0
  const session: FfmpegPipeSession = runFfmpegPipe(options.ffmpegPath, encodeArgs(options), {
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  // 复用同一块 I420 缓冲：每帧新建 33MB（4K）会让 GC 吃掉 D-24 实测的吞吐收益。
  const yuv = new Uint8Array(i420BytesOf(options.width, options.height))

  return {
    get frames() { return frames },
    async pushFrame(bgra: Uint8Array): Promise<void> {
      if (bgra.length !== expected) {
        throwError('CS-WEB-001', {
          expected, actual: bgra.length, width: options.width, height: options.height,
        })
      }
      await session.feed(bgraToI420(bgra, options.width, options.height, yuv))
      frames += 1
    },
    async finish(): Promise<EncodeResult> {
      const result = await session.end()
      if (result.code !== 0) {
        throwError('CS-WEB-006', { detail: `exit ${String(result.code)}：${result.stderr.slice(-400)}` })
      }
      const { stat } = await import('node:fs/promises')
      const size = (await stat(options.outputPath)).size
      return {
        path: options.outputPath,
        frames,
        durationSeconds: frames / options.fps,
        // CV-500 批 D2：上报**产物**尺寸（缩放过的是 scaleTo），调用方据此判「1080p 出片」。
        width: options.scaleTo?.width ?? options.width,
        height: options.scaleTo?.height ?? options.height,
        bytes: size,
      }
    },
    async abort(reason?: unknown): Promise<void> {
      await session.kill(reason)
    },
  }
}

/**
 * 写封面帧（PNG 字节，来自宿主侧的 `image.toPNG()`）。
 *
 * 单独一个入口是刻意的：**`toPNG()` 只允许出现在封面上**。把它顺手用到逐帧路径上，
 * 单看功能是对的、看耗时才发现慢了 2.6 倍（§14.1 第 2 条）。
 */
export async function writeCoverFrame(png: Uint8Array, path: string): Promise<number> {
  await writeFile(path, png)
  return png.length
}

/** 画幅 → 输出尺寸（A 档 2x 直出 / C 档 1x）。**唯一换算点**，别在调用方各乘一次。 */
export function outputSizeOf(tier: EncodeTier, canvas: { width: number; height: number }): { width: number; height: number } {
  const factor = tier === 'A-4k' ? 2 : 1
  const width = canvas.width * factor
  const height = canvas.height * factor
  // H.264 要求偶数：奇数尺寸会被 libx264 直接拒绝（或静默裁掉一行）。
  if (width % 2 !== 0 || height % 2 !== 0) {
    throwError('CS-WEB-002', { width, height })
  }
  return { width, height }
}
