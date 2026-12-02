/**
 * 移植署名 · HyperFrames（https://github.com/heygen-com/hyperframes，Apache-2.0）
 * 上游路径：packages/engine/src/utils/gpuEncoder.ts
 * 上游 commit：740b389（v0.10.4）
 * 本文件为定向移植/同构改写，非逐字节复制；对账见
 * docs/plans/HTML原生渲染路线-需求文档-20261201.md §13-E。
 */
/**
 * 编码器探测（CV-500 · T-15）。
 *
 * ## 默认仍用 libx264，这跟「有没有硬件编码器」无关
 *
 * H5 的实测结论很明确：`h264_videotoolbox` 相对 `libx264` **吞吐无提升**（28.3 vs 27.7 帧/秒），
 * 瓶颈在 `toBitmap` 的像素序列化，不在编码器。而 videotoolbox 的 `-crf` 语义与 x264 不同
 * （它按 `-b:v` 走，质量不可控），跨平台还不一致。
 *
 * ⇒ 探测结果**落日志与回执**，默认编码器保持 `libx264`（crf 可控、同机可复现）。
 * 硬件编码的价值在 T-29/T-30 的并发场景（省 CPU 争抢），那时由调用方显式指定。
 *
 * ## 探测失败必须回落而不是报错
 *
 * 随包 ffmpeg 的 build flag 与开发机 homebrew 的可能不同（本机 homebrew 有
 * `h264_videotoolbox` / `hevc_videotoolbox` / `libx264`，随包那份未验）。若某个 build 连
 * `-encoders` 都跑不出来，**不能阻断渲染** —— 回落 `libx264` 并在回执里留一行。
 */

import { execFile } from 'node:child_process'

export type H264Encoder = 'h264_videotoolbox' | 'h264_nvenc' | 'h264_qsv' | 'libx264'

/**
 * 优先级：macOS 硬件 → Windows/NVIDIA → Intel QSV → 软件。
 * 注意这只是**探测排序**，默认选择见 `DEFAULT_ENCODER`。
 */
export const ENCODER_PRIORITY: readonly H264Encoder[] = [
  'h264_videotoolbox',
  'h264_nvenc',
  'h264_qsv',
  'libx264',
]

/**
 * 默认编码器。见文件头：硬件编码吞吐没优势，而 crf 语义可控更重要。
 * 改这里之前先看 T-29 的实测，别为了「看起来更快」换掉确定性。
 */
export const DEFAULT_ENCODER: H264Encoder = 'libx264'

/**
 * 解析 `ffmpeg -encoders` 的输出，取「视频编码器」名字集合。
 *
 * 真实行格式（ffmpeg 6/7 一致）：
 *   ` V....D h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)`
 * 头两列是 flags；只有以 `V` 开头的才是视频编码器（`A` 是音频）。
 */
export function parseEncoderList(output: string): Set<string> {
  const names = new Set<string>()
  for (const line of output.split('\n')) {
    const match = /^\s*V\S{5}\s+(\S+)/u.exec(line)
    const name = match?.[1]
    if (name === undefined) continue
    names.add(name)
  }
  return names
}

export interface EncoderProbe {
  /** 实际要用的编码器。 */
  readonly encoder: H264Encoder
  /** 扫描到的全部 h264 编码器（按优先级排序）。 */
  readonly available: readonly H264Encoder[]
  /** 期望首选但不可用时，`encoder` 是从哪个回落来的。 */
  readonly fallbackFrom?: H264Encoder
  /** 探测本身是否成功（`-encoders` 跑通了）。false 时 `encoder` 必为 libx264。 */
  readonly probed: boolean
  /** 一行给日志/回执的说明。 */
  readonly detail: string
}

/**
 * 从可用集合里挑编码器。
 *
 * `preferred` 给了就优先它；不可用则按 `ENCODER_PRIORITY` 回落，并记录 `fallbackFrom`。
 * `libx264` 是终极兜底 —— 它不可用说明 ffmpeg 本身有问题，那是另一类错误。
 */
export function pickEncoder(available: ReadonlySet<string>, preferred?: H264Encoder): EncoderProbe {
  const usable = ENCODER_PRIORITY.filter((name) => available.has(name))
  const target = preferred ?? DEFAULT_ENCODER
  if (available.has(target)) {
    return {
      encoder: target,
      available: usable,
      probed: true,
      detail: `编码器 ${target} 可用` + (preferred === undefined ? '（默认）' : '（指定）'),
    }
  }
  // 首选不可用：按优先级回落，但不许回落到同一个。
  const next = usable.find((name) => name !== target) ?? DEFAULT_ENCODER
  return {
    encoder: next,
    available: usable,
    ...(next === target ? {} : { fallbackFrom: target }),
    probed: true,
    detail: `编码器 ${target} 不可用，回落到 ${next}（不阻断渲染）`,
  }
}

/** 探测失败（ffmpeg 跑不起来 / 输出无法解析）时的兜底回执。 */
export function encoderProbeFallback(reason: string): EncoderProbe {
  return {
    encoder: DEFAULT_ENCODER,
    available: [],
    probed: false,
    detail: `编码器探测失败（${reason}），回落 ${DEFAULT_ENCODER}，不阻断渲染`,
  }
}

export interface ProbeEncodersOptions {
  readonly timeoutMs?: number
  /** 注入执行器（测试用）。默认 `execFile`。 */
  readonly run?: (args: readonly string[]) => Promise<{ stdout: string; stderr: string }>
}

/**
 * 真跑 `ffmpeg -encoders`。**永不 reject** —— 探测是辅助信息，失败只能降级不能挡路。
 * 结果由调用方缓存（同进程只探一次）。
 */
export async function probeEncoders(
  ffmpegPath: string,
  options: ProbeEncodersOptions = {},
): Promise<EncoderProbe> {
  const run = options.run ?? ((args: readonly string[]) => new Promise((done, rejectRun) => {
    execFile(ffmpegPath, [...args], { timeout: options.timeoutMs ?? 5000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error !== null) {
          rejectRun(new Error(`${error.message}${stderr.trim() === '' ? '' : `: ${stderr.trim().slice(0, 200)}`}`))
          return
        }
        done({ stdout, stderr })
      })
  }))

  try {
    const { stdout, stderr } = await run(['-hide_banner', '-encoders'])
    // ffmpeg 把编码器表打 stdout，但个别 build 混着 stderr；两边都扫。
    const names = parseEncoderList(`${stdout}\n${stderr}`)
    if (names.size === 0) return encoderProbeFallback('输出里没有任何视频编码器行')
    return pickEncoder(names)
  } catch (cause) {
    return encoderProbeFallback(cause instanceof Error ? cause.message : String(cause))
  }
}

/**
 * 按编码器产出 ffmpeg 参数。与 `encode.ts` 的 `encodeArgs` 分开：那边是默认路径（libx264），
 * 这里处理硬件编码器的参数差异（`-crf` 在 videotoolbox 上无效，必须走 `-b:v`）。
 */
export function encoderArgs(
  encoder: H264Encoder,
  options: { readonly crf: string; readonly bitrateMbps?: number },
): string[] {
  if (encoder === 'h264_videotoolbox') {
    // videotoolbox 不认 -crf；-allow_sw 1 让没有硬编的机器退回软解而不是直接失败。
    const mbps = options.bitrateMbps ?? 24
    return ['-c:v', 'h264_videotoolbox', '-b:v', `${String(mbps)}M`, '-maxrate', `${String(mbps + 8)}M`,
      '-allow_sw', '1', '-pix_fmt', 'yuv420p']
  }
  if (encoder === 'h264_nvenc') {
    return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', options.crf, '-pix_fmt', 'yuv420p']
  }
  if (encoder === 'h264_qsv') {
    return ['-c:v', 'h264_qsv', '-global_quality', options.crf, '-pix_fmt', 'yuv420p']
  }
  return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', options.crf, '-pix_fmt', 'yuv420p']
}
