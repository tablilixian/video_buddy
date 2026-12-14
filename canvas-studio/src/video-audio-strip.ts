/**
 * 「音频」开关的真实落地点：**产物落盘后去音轨**。
 *
 * ## 为什么不在请求里关
 *
 * 后端根本没有这个开关，两个供应商都一样：
 * - 业务 API（默认 provider）：视频 operation 的 input 白名单只有
 *   `prompt/aspect/megapixels/duration`（`contracts/generation.ts` 的
 *   `OPERATION_INPUT_FIELDS`），`generate_audio` 是**未知字段 ⇒ 400 拒收**
 *   （2026-11-22 探测报告 §3，后台待反馈）。`providers/business.ts` 因此不发它。
 * - fal：H3 原生音轨与画面**同一次推理**产出，没有独立开关。
 *
 * ## 为什么「关」必须是我们自己做的事
 *
 * 实测（`docs/av-timeline-plan.md` §4.5）：不传字段、prompt 也不写任何声音描述，
 * **fl2va 产物依然带 AAC 原生音轨**（volumedetect 确认是真声音）。也就是说后端
 * 默认恒开。于是「关」唯一能确定生效的办法，就是拿到产物后把音轨摘掉。
 *
 * 用流拷贝（`-c copy -an`）而不是重新编码：时间在百毫秒量级、画质零损失。
 *
 * ## 纪律
 *
 * - **绝不阻断生成**：ffmpeg 不可用 / 产物无音轨 / 转封装失败，一律返回原字节 +
 *   一条 `note`，由调用方塞进 warnings。静默保留音轨是最难查的坑。
 * - **就地替换**：结算后续的 `probeMediaInfo`、资产历史、节点落盘读的都是同一个
 *   路径，所以覆盖原文件而不是另存一份（避免两个「同一产物」的副本漂移）。
 */
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { parseFfmpegStreams, resolveFfmpegPath, runFfmpeg } from './ffmpeg-run.js'

/** 单次去音轨的时间上限：流拷贝用不到这么久，超时说明卡住了。 */
const STRIP_TIMEOUT_MS = 60_000

/**
 * 该不该去音轨。**纯判定**，不碰 IO —— 结算段与测试共用这一条口径。
 *
 * 判据只有 `generateAudio === false`：`undefined`（缺省）与 `true` 都是「保留」，
 * 因为后端默认就产出原生音轨，缺省不等于静音。
 */
export function shouldStripAudio(input: { isVideo: boolean; generateAudio?: boolean }): boolean {
  return input.isVideo && input.generateAudio === false
}

export interface StripAudioOutcome {
  /** 是否真的摘掉了音轨（false ⇒ 入参 `bytes` 原样返回）。 */
  stripped: boolean
  /** 结果字节：成功时是去音轨后的新字节，否则与入参相同。 */
  bytes: Uint8Array
  /** 非空时必须回给用户（失败原因 / 本来就没音轨）。 */
  note?: string
}

const tail = (text: string, limit = 240): string => {
  const trimmed = text.trim()
  return trimmed.length <= limit ? trimmed : `…${trimmed.slice(-limit)}`
}

/**
 * 就地摘掉视频音轨。
 *
 * 前置探测复用 `ffmpeg -i` 的那次 stderr（`parseFfmpegStreams`）：本来就没音轨时
 * 直接返回，不做一次多余的转封装——既省时间，也让回执能说清「没有可关的声音」。
 */
export async function stripAudioTrack(input: {
  /** 已落盘的产物绝对路径（会被就地覆盖）。 */
  path: string
  /** 与 `path` 对应的字节（失败时原样返回给调用方）。 */
  bytes: Uint8Array
  ffmpegPath?: string
  signal?: AbortSignal
}): Promise<StripAudioOutcome> {
  const { path, bytes } = input
  if (bytes.length === 0) return { stripped: false, bytes, note: '去音轨跳过：产物字节为空。' }

  let ffmpeg: string
  try {
    ffmpeg = resolveFfmpegPath(input.ffmpegPath)
  } catch {
    return {
      stripped: false,
      bytes,
      note: '去音轨失败：本机没有可用的 ffmpeg，本次保留原生音轨（成片会有声音）。',
    }
  }

  try {
    const probe = await runFfmpeg(ffmpeg, ['-i', path], STRIP_TIMEOUT_MS, input.signal)
    if (!parseFfmpegStreams(probe.stderr).hasAudio) {
      return { stripped: false, bytes, note: '产物本就没有音轨，本次无需处理。' }
    }

    const temp = `${path}.noaudio.mp4`
    // `-map 0:v:0` 只取第一条视频流 —— **这才是「没有音轨」的真正保证**：默认
    // 映射会把音频流一起拷进新容器。`-an` 是第二道保险（有 -map 时它本来就选不到
    // 音频），删掉不会改变结果，别把它当唯一防线。
    // `-c copy` 流拷贝；`-movflags +faststart` 让 moov 前置（客户端预览边下边播）。
    const run = await runFfmpeg(
      ffmpeg,
      ['-y', '-i', path, '-map', '0:v:0', '-c', 'copy', '-an', '-movflags', '+faststart', temp],
      STRIP_TIMEOUT_MS,
      input.signal,
    )
    if (run.code !== 0) {
      await unlink(temp).catch(() => {})
      return {
        stripped: false,
        bytes,
        note: `去音轨失败（ffmpeg 退出码 ${String(run.code)}），本次保留原生音轨：${tail(run.stderr)}`,
      }
    }

    const next = await readFile(temp)
    await writeFile(path, next)
    await unlink(temp).catch(() => {})
    return {
      stripped: true,
      bytes: next,
      note: '已按「音频」开关去掉原生音轨：后端没有该开关（generate_audio 字段被业务 API 拒收），'
        + '改在产物落盘后去音轨，本次成片无声。',
    }
  } catch (cause) {
    return {
      stripped: false,
      bytes,
      note: `去音轨失败（${cause instanceof Error ? cause.message : String(cause)}），本次保留原生音轨。`,
    }
  }
}
