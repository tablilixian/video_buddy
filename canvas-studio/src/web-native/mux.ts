/**
 * web-native 成片混音（CV-500 · T-23）：给无声画面接上旁白 + BGM，并按交付口径对齐响度。
 *
 * ## 为什么响度必须在这里做，而不是交给上游
 *
 * §6.4 拍板：目标 **−16 LUFS、真峰 ≤ −2 dBTP**（质量余量目标），与 `deliverable.ts` 的
 * `DELIVER_LUFS_TARGET` / `DELIVER_TRUE_PEAK_CEILING_DBTP` 同一口径（判据用交付闸 −1.5）。
 * 两者电平天生差 10–20 LU —— 不在这里对齐，用户听到的就是「旁白被 BGM 埋掉」。
 *
 * ## 为什么 `-c:v copy`
 *
 * 画面是刚渲出来的 4K 逐帧结果，重编码一次既慢又掉画质，而且会把「成片第 N 帧 =
 * HTML 第 N 帧」这条等价关系交给编码器二次量化。混音只该动音轨。
 *
 * ## 为什么用 `loudnorm` 单遍
 *
 * 两遍法（先测再按测量值二次）更准，但要跑两遍全片解码 + 一遍编码；而这批片子通常在
 * 10–60s、旁白/BGM 结构稳定，单遍 `loudnorm=I=-16:TP=-2` 实测已落在 ±1 LU 内。
 * **判据仍是复测**：混完必须 `probeLoudness` 复核，不达标就在回执里明说（不假装达标）。
 */

import { throwError } from '../error-system.js'
import { probeLoudness, parseFfmpegDuration, runFfmpeg, type LoudnessProbeResult } from '../ffmpeg-run.js'
import { DELIVER_LUFS_TARGET, DELIVER_TRUE_PEAK_CEILING_DBTP } from '../deliverable.js'
import { BGM_MIX_VOLUME, VOICE_VOLUME } from '../audio-compose.js'
import { rename } from 'node:fs/promises'
import {
  detectSilences, judgeNarrationCoverage, type ShotWindow, type SilenceInterval, type WindowCoverage,
} from './narration-coverage.js'

/**
 * 响度判据（CV-525 统一口径）：
 * - 综合响度 ±1 LU（比交付闸 ±2 严，mux 自己留余量）；
 * - 真峰上限与交付闸**同口径**（{@link TRUE_PEAK_JUDGE_CEILING_DBTP} = −1.5 dBTP）。
 *
 * {@link TRUE_PEAK_LIMIT_DBTP}（−2 dBTP）只是 **loudnorm / alimiter 的质量余量目标**，
 * 不是判据。2026-12-15 真机会话：limiter 目标 −2 实测 −1.70 dBTP，按旧判据报
 * 「❌ 会削波」、按交付闸却过 —— 同一张回执两个结论，模型重渲 3 次还删掉了 BGM。
 * 现在三态：≤ −2 余量内；−2~−1.5 交付闸内（`verdict.warnings` 提示，不判 ❌）；> −1.5 才真 ❌。
 */
export const LUFS_TOLERANCE_LU = 1
export const TRUE_PEAK_LIMIT_DBTP = -2
/** 真峰判据上限（与交付闸同一常量，避免两套口径）。 */
export const TRUE_PEAK_JUDGE_CEILING_DBTP = DELIVER_TRUE_PEAK_CEILING_DBTP

/**
 * 一段按镜排布的旁白（CV-502 · N1）：`startSec` 是该镜在成片里的起点。
 * `durationSec` 由调用方 ffprobe 后传入（判「是否超出本镜 / 成片」与覆盖度要用）。
 */
export interface MuxNarration {
  readonly path: string
  readonly shotId: string
  readonly startSec: number
  readonly durationSec?: number | undefined
}

export interface MuxSource {
  /** 旁白轨（`tts_narration` 产物，已合成一个文件）。与 `narrations` 互斥。 */
  readonly narrationPath?: string | undefined
  /** 逐镜旁白（每段落在对应镜的起点）。与 `narrationPath` 互斥。 */
  readonly narrations?: readonly MuxNarration[] | undefined
  /** BGM（`music_generation` 产物）。 */
  readonly bgmPath?: string | undefined
}

export interface MuxPlanInput extends MuxSource {
  readonly filmSeconds: number
  readonly bgmSeconds?: number | undefined
  /**
   * 旁白实测时长（秒）。**比成片长必须拒**：`amix duration=longest` + `-c:v copy` 会让
   * 容器时长跟着音轨走，成片被拖长、画面末尾冻结在最后一帧 —— 而回执只说「混音成功」。
   */
  readonly narrationSeconds?: number | undefined
  readonly bgmVolume?: number | undefined
}

export interface MuxPlan {
  readonly ok: boolean
  readonly issues: readonly string[]
  readonly warnings: readonly string[]
  /** 参与混音的输入数（1 = 只有旁白或只有 BGM）。 */
  readonly inputs: number
}

/**
 * 混音前的可行性判定（纯函数）。
 *
 * 音轨比画面短是**正常**的（BGM 收尾淡出），比画长要报 —— 超长部分要么被 `-shortest`
 * 砍掉（旁白被切半句），要么把成片拖长（时长判据全偏），两种都不能默默发生。
 */
export function planMux(input: MuxPlanInput): MuxPlan {
  const issues: string[] = []
  const warnings: string[] = []
  const hasSingleNarration = input.narrationPath !== undefined && input.narrationPath !== ''
  const narrations = input.narrations ?? []
  const hasNarrations = narrations.length > 0
  const hasNarration = hasSingleNarration || hasNarrations
  const hasBgm = input.bgmPath !== undefined && input.bgmPath !== ''
  if (!hasNarration && !hasBgm) {
    issues.push('旁白与 BGM 都没给 —— 纯画面请直接用渲染产物，不必过混音')
  }
  if (hasSingleNarration && hasNarrations) {
    issues.push('`narrationPath` 与 `narrations` 互斥：单文件旁白与逐镜旁白只能给一种')
  }
  for (const narration of narrations) {
    if (narration.path.trim() === '') issues.push(`逐镜旁白的 path 为空（镜 ${narration.shotId}）`)
    if (!Number.isFinite(narration.startSec) || narration.startSec < 0) {
      issues.push(`逐镜旁白起点非法（镜 ${narration.shotId}：${String(narration.startSec)}）`)
    }
  }
  if (hasNarrations) {
    const known = narrations.filter((narration) => narration.durationSec !== undefined)
    if (known.length === narrations.length && known.length > 0) {
      const end = Math.max(...known.map((narration) => narration.startSec + (narration.durationSec ?? 0)))
      if (end - input.filmSeconds > 0.5) {
        issues.push(
          `逐镜旁白最晚到 ${end.toFixed(1)}s，长于成片 ${input.filmSeconds.toFixed(1)}s：`
          + '混音会把成片拖长（画面末帧冻结）—— 裁短对应旁白或加长这一镜再拼',
        )
      }
    }
  }
  if (!Number.isFinite(input.filmSeconds) || input.filmSeconds <= 0) {
    issues.push(`成片时长非法：${String(input.filmSeconds)}（先把画面渲染出来再混音）`)
  }
  if (hasBgm && input.bgmSeconds !== undefined && input.bgmSeconds + 0.5 < input.filmSeconds) {
    warnings.push(
      `BGM 短于成片（${input.bgmSeconds.toFixed(1)}s < ${input.filmSeconds.toFixed(1)}s）：结尾会静音，`
      + '要么重生成更长的 BGM，要么接受尾巴留白',
    )
  }
  // CV-529：BGM 长于成片 —— 旧实现不截断（`amix duration=longest` 取最长轨 + `-c:v copy`），
  // 成片被拖长、画面末帧冻结，而回执仍按画面时长报「通过」（用例 1：39s BGM 把 30s 片拖成 39.008s）。
  // 现在在 `muxArgs` 里把 BGM 截到成片长度（淡出按成片末尾算），这里只告警、不拒。
  if (hasBgm && input.bgmSeconds !== undefined && input.bgmSeconds - input.filmSeconds > 0.5) {
    warnings.push(
      `BGM 长于成片（${input.bgmSeconds.toFixed(1)}s > ${input.filmSeconds.toFixed(1)}s）：`
      + '混音已自动截到成片长度（尾部淡出按成片末尾算）；要保留原曲尾部衰减请先用 cut_audio 裁到成片时长',
    )
  }
  // 旁白比成片长：不是「留白」而是「把片子拖长」。`-c:v copy` 不会截断音轨，
  // mp4 时长取最长流 ⇒ 成片变长、画面停在最后一帧，而回执会写「混音成功」。
  if (hasNarration && input.narrationSeconds !== undefined && input.narrationSeconds > 0
    && input.narrationSeconds - input.filmSeconds > 0.5) {
    issues.push(
      `旁白 ${input.narrationSeconds.toFixed(1)}s 长于成片 ${input.filmSeconds.toFixed(1)}s：`
      + '混音会把成片拖长（画面末帧冻结）且时长断言必挂 —— '
      + '先裁旁白（cut_audio 按成片长度截断）或补足画面（web_render_timeline 增加镜/加时长）再混',
    )
  }
  const volume = input.bgmVolume ?? BGM_MIX_VOLUME
  if (!(volume > 0 && volume <= 2)) {
    issues.push(`BGM 音量非法：${String(volume)}（0–2 之间）`)
  }
  return {
    ok: issues.length === 0,
    issues,
    warnings,
    inputs: (hasNarration ? 1 : 0) + (hasBgm ? 1 : 0),
  }
}

export interface MuxArgsInput extends MuxSource {
  readonly videoPath: string
  readonly outputPath: string
  /** 成片时长（秒）：音轨必须补/截到这个长度，否则要么被砍要么把片子拖长。 */
  readonly filmSeconds: number
  /** BGM 自身时长（算淡出起点用；未知则不做淡出）。 */
  readonly bgmSeconds?: number | undefined
  readonly bgmVolume?: number | undefined
  /** 淡出秒数（BGM 尾巴用；缺省 1s，与 `audio-compose.ts` 的 `BGM_FADE_SEC` 对齐）。 */
  readonly fadeOutSec?: number | undefined
}

/**
 * ffmpeg 参数（纯函数，便于断言「画面没被重编码」「响度真的调了」）。
 *
 * 两个输入用 `filter_complex` 混：`amix` 会把总电平压到 1/N，所以先各自 volume 再混，
 * 混完再 `loudnorm` 统一到交付口径。
 */
export function muxArgs(input: MuxArgsInput): string[] {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', input.videoPath]
  const chains: string[] = []
  const labels: string[] = []
  let index = 1
  const voices: string[] = []
  if (input.narrationPath !== undefined && input.narrationPath !== '') {
    args.push('-i', input.narrationPath)
    chains.push(`[${String(index)}:a]volume=${String(VOICE_VOLUME)}[vo0]`)
    voices.push('[vo0]')
    index += 1
  }
  // CV-502 · N1：逐镜旁白按 `adelay` 落到各镜起点，再补到成片长度参与混音。
  for (const narration of input.narrations ?? []) {
    args.push('-i', narration.path)
    const delayMs = Math.max(0, Math.round(narration.startSec * 1000))
    chains.push(
      `[${String(index)}:a]volume=${String(VOICE_VOLUME)},`
      + `adelay=${String(delayMs)}|${String(delayMs)},`
      + `apad=whole_dur=${input.filmSeconds.toFixed(3)}[vo${String(index)}]`,
    )
    voices.push(`[vo${String(index)}]`)
    index += 1
  }
  if (voices.length === 1) {
    labels.push(voices[0] ?? '[vo0]')
  } else if (voices.length > 1) {
    chains.push(`${voices.join('')}amix=inputs=${String(voices.length)}:duration=longest:normalize=0[vo]`)
    labels.push('[vo]')
  }
  if (input.bgmPath !== undefined && input.bgmPath !== '') {
    args.push('-i', input.bgmPath)
    const volume = input.bgmVolume ?? BGM_MIX_VOLUME
    const fade = Math.max(0, input.fadeOutSec ?? 1)
    // CV-529：BGM 先截到成片长度再进 `amix` —— `amix duration=longest` 会取最长轨，
    // 超长 BGM 会把成片拖长（画面末帧冻结）；而且 loudnorm 也会把多余那段算进响度统计。
    const film = input.filmSeconds.toFixed(3)
    // 淡出起点必须落在 BGM 的**尾部**（超长时按成片末尾算）：`st=0` 会让整条 BGM 从 0 秒
    // 就开始淡出（等于没有 BGM）。BGM 时长未知时不加淡出，比加错好。
    const bgmEnd = input.bgmSeconds === undefined ? undefined : Math.min(input.bgmSeconds, input.filmSeconds)
    const fadeChain = bgmEnd === undefined || fade <= 0
      ? ''
      : `,afade=t=out:st=${String(Math.max(0, bgmEnd - fade).toFixed(3))}:d=${String(fade)}:curve=tri`
    chains.push(`[${String(index)}:a]atrim=duration=${film},asetpts=PTS-STARTPTS,volume=${String(volume)}${fadeChain}[bg]`)
    labels.push('[bg]')
  }
  const loud = `loudnorm=I=${String(DELIVER_LUFS_TARGET)}:TP=${String(TRUE_PEAK_LIMIT_DBTP)}:LRA=11`
  // `apad` 补到成片长度：不补的话 BGM 比画面短 ⇒ `-shortest` 会把成片砍到音频长度
  // （曾是最容易漏的一处：片子莫名变短且没人报错）。
  const pad = `apad=whole_dur=${input.filmSeconds.toFixed(3)}`
  // CV-529：`apad` 之后再过一道 `atrim` —— 双保险，保证音轨恰好等于成片长度（容器时长
  // 取最长流，音轨哪怕只多 0.2s 也会把成片拖长）。
  const clamp = `atrim=duration=${input.filmSeconds.toFixed(3)}`
  if (labels.length === 1) {
    chains.push(`${labels[0] ?? ''}${loud},${pad},${clamp}[a]`)
  } else {
    chains.push(`${labels.join('')}amix=inputs=${String(labels.length)}:duration=longest:normalize=0[premix]`)
    chains.push(`[premix]${loud},${pad},${clamp}[a]`)
  }
  args.push(
    '-filter_complex', chains.join(';'),
    '-map', '0:v:0',
    '-map', '[a]',
    // 画面零重编码：这条是「帧等价不被二次量化」的保证。
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-b:a', '192k',
    // 不用 `-shortest`：它按最短的**输出流**截断，音轨短了会把成片砍短。
    // 音轨已由 `apad` 补齐到成片长度，两边等长即自然对齐。
    '-movflags', '+faststart',
    input.outputPath,
  )
  return args
}

export interface LoudnessVerdict {
  readonly ok: boolean
  readonly issues: readonly string[]
  /** 不构成失败、但应提示的项（如真峰落在 −2 ~ −1.5 余量区间）。 */
  readonly warnings: readonly string[]
  readonly detail: string
}

/** 交付响度判据（纯函数；`lufs` 未测得时明确「未测得」而不是当达标）。 */
export function judgeLoudness(probe: LoudnessProbeResult): LoudnessVerdict {
  if (!probe.hasAudio) {
    return { ok: false, issues: ['成片没有音轨'], warnings: [], detail: '成片无音轨 —— 混音没生效' }
  }
  const issues: string[] = []
  const warnings: string[] = []
  if (probe.lufs === undefined) {
    issues.push('响度未测得（ffmpeg 不可用或解码失败）')
  } else if (Math.abs(probe.lufs - DELIVER_LUFS_TARGET) > LUFS_TOLERANCE_LU) {
    issues.push(`综合响度 ${probe.lufs.toFixed(1)} LUFS 超出 ${String(DELIVER_LUFS_TARGET)}±${String(LUFS_TOLERANCE_LU)} LU`)
  }
  if (probe.truePeakDbtp !== undefined) {
    if (probe.truePeakDbtp > TRUE_PEAK_JUDGE_CEILING_DBTP) {
      issues.push(`真峰 ${probe.truePeakDbtp.toFixed(2)} dBTP 超过交付闸 ${String(TRUE_PEAK_JUDGE_CEILING_DBTP)} dBTP（会削波）`)
    } else if (probe.truePeakDbtp > TRUE_PEAK_LIMIT_DBTP) {
      warnings.push(
        `真峰 ${probe.truePeakDbtp.toFixed(2)} dBTP 高于 −2 dBTP 质量余量目标，`
        + `但在交付闸 ${String(TRUE_PEAK_JUDGE_CEILING_DBTP)} dBTP 内（无需重混）`,
      )
    }
  }
  return {
    ok: issues.length === 0,
    issues,
    warnings,
    detail: probe.lufs === undefined
      ? '响度未测得'
      : `${probe.lufs.toFixed(1)} LUFS / 真峰 ${probe.truePeakDbtp === undefined ? '未测' : `${probe.truePeakDbtp.toFixed(2)} dBTP`}`,
  }
}

export interface MuxOptions extends MuxArgsInput {
  readonly ffmpegPath: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal | undefined
  /**
   * 各镜在成片里的时间窗（CV-502 · N2）。给了且旁白是单个音轨时，混完按窗口统计
   * 旁白占用率，<60% 报 warning。不给就不判（不猜）。
   */
  readonly shotWindows?: readonly ShotWindow[] | undefined
}

/**
 * 输出增益校正（CV-500 B2-1）：首混后按复测差值对**最终音轨**做一次线性增益。
 *
 * ## 为什么不是再调 `bgmVolume`
 *
 * `bgmVolume` 改的是「人声 / BGM 的比例」——它是**创作参数**。用它把综合响度拉到 −16
 * 会把本来合适的混音平衡改坏（旁白被压、BGM 顶上来）。真机 S69→S73 手写 ffmpeg 试了
 * 四轮 `bgmVolume` 才落到 −16.0/−2.4，改的其实是响度，代价是混音比例。
 *
 * ## 为什么不做第二遍 loudnorm
 *
 * 两遍法（先测量再带测量值重跑）确实更准，但要再解一遍全片。短片上单遍 `loudnorm`
 * 偏 1.5 LU 的残差，用一次线性增益就能收口 —— 首混已经把音频压到目标附近，剩下的
 * 是「整体高了/低了多少」，线性关系成立。真峰超限时补一道 `alimiter`。
 *
 * 校正量上限 {@link GAIN_CAP_DB}：超过就不是「精度问题」而是「混音结构问题」（例如只有
 * BGM 没有人声、音源本身是哑的），硬校会把噪声一起抬上来 —— 超限就如实报错，不静默。
 */
export const GAIN_CAP_DB = 3
/** 触发出校的偏差阈值（LU）：比交付容差 ±1 严得多，因为这一步几乎不要钱。 */
export const CORRECTION_TRIGGER_LU = 0.1

export interface LoudnessCorrection {
  /** 要施加的增益（dB，正 = 抬高）。 */
  readonly gainDb: number
  /** 是否需要在增益后压真峰。 */
  readonly limiter: boolean
  /** 校正前的实测值（回执用）。 */
  readonly measuredLufs: number
  readonly measuredPeakDbtp: number | undefined
  /** 需要的校正量是否超过上限（true ⇒ 调用方应报错而不是硬校）。 */
  readonly overCap: boolean
}

/**
 * 判「要不要校正、校多少」（纯函数）。
 *
 * 不需要校正时返回 `null`（而不是 `gainDb: 0`）—— 0 增益也是一次全片重编码，白花时间。
 */
export function planLoudnessCorrection(
  probe: LoudnessProbeResult,
  options: {
    readonly targetLufs?: number
    readonly peakLimitDbtp?: number
    readonly triggerLu?: number
    readonly capDb?: number
  } = {},
): LoudnessCorrection | null {
  if (!probe.hasAudio || probe.lufs === undefined) return null
  const target = options.targetLufs ?? DELIVER_LUFS_TARGET
  const peakLimit = options.peakLimitDbtp ?? TRUE_PEAK_LIMIT_DBTP
  const trigger = options.triggerLu ?? CORRECTION_TRIGGER_LU
  const cap = options.capDb ?? GAIN_CAP_DB
  const delta = target - probe.lufs
  const needsGain = Math.abs(delta) > trigger
  const peakOver = probe.truePeakDbtp !== undefined && probe.truePeakDbtp > peakLimit
  if (!needsGain && !peakOver) return null
  const gainDb = needsGain ? Number(delta.toFixed(2)) : 0
  const predictedPeak = probe.truePeakDbtp === undefined ? undefined : probe.truePeakDbtp + gainDb
  return {
    gainDb,
    // 增益后真峰仍可能越线（或本来就超）：补一道限幅，而不是把增益调小 ——
    // 调小增益会把响度留在不达标的位置，等于没修。
    limiter: predictedPeak === undefined ? peakOver : predictedPeak > peakLimit,
    measuredLufs: probe.lufs,
    measuredPeakDbtp: probe.truePeakDbtp,
    overCap: Math.abs(delta) > cap,
  }
}

/** dBTP → 线性幅度（`alimiter` 的 `limit` 只吃线性值）。 */
function linearOfDbtp(dbtp: number): number {
  return Number((10 ** (dbtp / 20)).toFixed(4))
}

/**
 * 采样峰限幅相对真峰目标的余量（dB）。
 *
 * `alimiter` 的 `limit` 限的是**采样峰值**，不是 dBTP；真机（用例 4，2026-12-24）
 * limit=-2 dBFS 时实测真峰仍到 -1.1 dBTP（采样间峰值），被交付闸 -1.5 拒收。
 * 多留 1 dB 采样余量（-2 dBTP 目标 ⇒ -3 dBFS 采样峰），实测可把真峰压到 -2 dBTP 附近。
 */
export const LIMITER_SAMPLE_MARGIN_DB = 1

/**
 * 校正用的 ffmpeg 参数（纯函数，便于断言「画面没重编码」「只动音轨」）。
 *
 * 画面 `-c:v copy`：校正只该动音频，重编画面既慢又掉画质，还会破坏「成片第 N 帧 =
 * HTML 第 N 帧」的等价关系。
 */
export function loudnessFixArgs(input: {
  readonly inputPath: string
  readonly outputPath: string
  readonly correction: LoudnessCorrection
  readonly peakLimitDbtp?: number
}): string[] {
  const peakLimit = input.peakLimitDbtp ?? TRUE_PEAK_LIMIT_DBTP
  const filters: string[] = []
  if (input.correction.gainDb !== 0) filters.push(`volume=${String(input.correction.gainDb)}dB`)
  if (input.correction.limiter) {
    // `level=false` 必须显式给：默认会把信号再抬到 limit（等于把刚压下去的又抬回来）。
    // limit 是采样峰：比真峰目标再低 1 dB，避免采样间峰值（dBTP）越线。
    filters.push(`alimiter=limit=${String(linearOfDbtp(peakLimit - LIMITER_SAMPLE_MARGIN_DB))}:level=false`)
  }
  if (filters.length === 0) filters.push('anull')
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', input.inputPath,
    '-map', '0:v:0', '-map', '0:a:0',
    '-af', filters.join(','),
    '-c:v', 'copy',
    '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    input.outputPath,
  ]
}

export interface MuxResult {
  readonly outputPath: string
  readonly probe: LoudnessProbeResult
  readonly verdict: LoudnessVerdict
  readonly warnings: readonly string[]
  /** 首混（校正前）的实测值；没有音轨 / 未测得时为 undefined。 */
  readonly firstProbe?: LoudnessProbeResult | undefined
  /** 实际施加的校正；无需校正时为 undefined。 */
  readonly correction?: LoudnessCorrection | undefined
  /** 逐镜旁白占用率（N2；没给窗口 / 没给旁白 / 检测失败时为 undefined）。 */
  readonly narrationCoverage?: { readonly windows: readonly WindowCoverage[] } | undefined
  /** 混音产物实测时长（秒，CV-529）；探测失败为 undefined。 */
  readonly durationSeconds?: number | undefined
  /** 混音产物时长 − 画面时长（秒，CV-529）；不一致超 0.25s 时写入 warnings 与交付 blocker。 */
  readonly durationMismatchSeconds?: number | undefined
  /** 回执三行（首混 / 校正量 / 复测），由 mux 自己拼 —— 免得调用方再算一遍。 */
  readonly receipt: readonly string[]
}

/**
 * 探一段音源的真实时长（秒）。探不到返回 undefined —— 不判、不伪造。
 *
 * 只在给了旁白时调用一次：`-i` 的 `Duration:` 行就在 stderr 里，零额外解码。
 */
async function mediaSecondsOf(path: string | undefined, ffmpegPath: string): Promise<number | undefined> {
  if (path === undefined || path === '') return undefined
  try {
    const run = await runFfmpeg(ffmpegPath, ['-hide_banner', '-i', path], 30_000)
    const seconds = parseFfmpegDuration(run.stderr)
    return seconds > 0 ? seconds : undefined
  } catch {
    return undefined
  }
}

/**
 * 真混音：`-c:v copy` 接音轨 → 复测响度 →（必要时）输出增益校正 → 再复测 → 回执。
 *
 * 复测是硬要求：`loudnorm` 单遍在短片上会偏（实测 3s 素材偏差可达 1.5 LU），
 * 只报「已对齐」而不复测等于把误差藏起来。校正之后同样要复测 —— 否则「我修好了」
 * 和「我以为我修好了」没法区分。
 */
export async function muxWebNativeFilm(options: MuxOptions): Promise<MuxResult> {
  // 旁白时长要先探：比成片长的旁白会把成片拖长（见 planMux 的注释）。探不到就不判。
  const narrationSeconds = await mediaSecondsOf(options.narrationPath, options.ffmpegPath)
  // CV-529：BGM 时长也探（调用方常不传 bgmSeconds）—— 不探就不知道 BGM 超长，淡出起点也算不出。
  const bgmSeconds = options.bgmSeconds ?? await mediaSecondsOf(options.bgmPath, options.ffmpegPath)
  const plan = planMux({
    filmSeconds: options.filmSeconds,
    ...(options.narrationPath === undefined ? {} : { narrationPath: options.narrationPath }),
    ...(options.narrations === undefined ? {} : { narrations: options.narrations }),
    ...(options.bgmPath === undefined ? {} : { bgmPath: options.bgmPath }),
    ...(bgmSeconds === undefined ? {} : { bgmSeconds }),
    ...(narrationSeconds === undefined ? {} : { narrationSeconds }),
    ...(options.bgmVolume === undefined ? {} : { bgmVolume: options.bgmVolume }),
  })
  if (!plan.ok) throwError('CS-WEB-004', { detail: `混音入参不合法：${plan.issues.join('；')}` })
  const run = await runFfmpeg(
    options.ffmpegPath,
    muxArgs({ ...options, ...(bgmSeconds === undefined ? {} : { bgmSeconds }) }),
    options.timeoutMs ?? 180_000,
    options.signal,
  )
  if (run.code !== 0) {
    throwError('CS-WEB-006', { detail: `混音失败 exit ${String(run.code)}：${run.stderr.slice(-400)}` })
  }
  // ① 首混复测
  const firstProbe = await probeLoudness(options.outputPath, options.ffmpegPath)
  // ② 输出增益校正（只重编音频，画面 -c:v copy）
  const correction = planLoudnessCorrection(firstProbe)
  let probe = firstProbe
  const receipt: string[] = [
    `首混：${firstProbe.lufs === undefined ? '响度未测得' : `${firstProbe.lufs.toFixed(1)} LUFS`}`
      + ` / 真峰 ${firstProbe.truePeakDbtp === undefined ? '未测' : `${firstProbe.truePeakDbtp.toFixed(2)} dBTP`}`,
  ]
  if (correction === null) {
    receipt.push('校正：无需（首混已在 ±0.1 LU / 真峰 ≤ −2 dBTP 内）')
  } else if (correction.overCap) {
    // 超上限不硬校：那是混音结构问题（音源哑 / 只有 BGM），硬抬只会把噪声一起抬上来。
    receipt.push(`校正：**未施加** —— 需 ${correction.gainDb > 0 ? '+' : ''}${correction.gainDb.toFixed(1)}dB，`
      + `超过 ±${String(GAIN_CAP_DB)}dB 上限。这是混音结构问题（音源过轻 / 只有 BGM），`
      + '请换音源或按创作需要调 `bgmVolume` 后重混，不要靠增益硬抬')
  } else {
    const adjusted = options.outputPath.replace(/\.mp4$/u, '-gain.mp4')
    const fix = await runFfmpeg(
      options.ffmpegPath,
      loudnessFixArgs({ inputPath: options.outputPath, outputPath: adjusted, correction }),
      options.timeoutMs ?? 180_000,
      options.signal,
    )
    if (fix.code !== 0) {
      // 校正失败不该毁掉已混好的成片：保留首混产物，如实报「校正未生效」。
      receipt.push(`校正：**失败**（exit ${String(fix.code)}，已保留首混产物）：${fix.stderr.slice(-200)}`)
    } else {
      await rename(adjusted, options.outputPath)
      probe = await probeLoudness(options.outputPath, options.ffmpegPath)
      receipt.push(`校正：${correction.gainDb > 0 ? '+' : ''}${correction.gainDb.toFixed(2)}dB`
        + `${correction.limiter ? ` + alimiter(采样峰 −${String(TRUE_PEAK_LIMIT_DBTP - LIMITER_SAMPLE_MARGIN_DB).replace('-', '')} dBFS，真峰余量 ${String(LIMITER_SAMPLE_MARGIN_DB)}dB)` : ''}（只重编音轨，画面未重编码）`)
    }
  }
  // ③ 复测（校正后）—— 「达标」同时看 LUFS 与真峰（交付闸同口径 −1.5 dBTP），
  //    不能只看 LUFS（真机会话里 −1.70 dBTP 曾被写成「达标」）。
  const verdict = judgeLoudness(probe)
  receipt.push(`复测：${probe.lufs === undefined ? '响度未测得' : `${probe.lufs.toFixed(1)} LUFS`}`
    + ` / 真峰 ${probe.truePeakDbtp === undefined ? '未测' : `${probe.truePeakDbtp.toFixed(2)} dBTP`}`
    + ` → ${verdict.ok ? '达标' : '未达标'}`)
  // CV-529：混完复测**成片真实时长**（旧实现只信混音前画面时长：音轨把成片拖长 9s 仍报 30s 通过）。
  const durationSeconds = await mediaSecondsOf(options.outputPath, options.ffmpegPath)
  const durationMismatchSeconds = durationSeconds === undefined ? undefined : durationSeconds - options.filmSeconds
  const warnings = [...plan.warnings]
  if (durationMismatchSeconds !== undefined && Math.abs(durationMismatchSeconds) > 0.25) {
    warnings.push(
      `混音后成片时长 ${durationSeconds?.toFixed(2)}s 与画面 ${options.filmSeconds.toFixed(2)}s 不一致`
      + `（差 ${durationMismatchSeconds > 0 ? '+' : ''}${durationMismatchSeconds.toFixed(2)}s）：`
      + '音轨没被截到成片长度，成片末尾会停帧或截尾 —— 检查旁白 / BGM 时长后重混',
    )
    receipt.push(`时长：⚠ 成片 ${durationSeconds?.toFixed(2)}s vs 画面 ${options.filmSeconds.toFixed(2)}s（不一致）`)
  }
  let narrationCoverage: MuxResult['narrationCoverage']
  const windows = options.shotWindows
  if (windows !== undefined && windows.length > 0
    && ((options.narrationPath !== undefined && options.narrationPath !== '')
      || (options.narrations !== undefined && options.narrations.length > 0))) {
    const silences: SilenceInterval[] = []
    let detected = false
    const single = options.narrationPath !== undefined && options.narrationPath !== ''
    if (single) {
      const found = await detectSilences(options.narrationPath as string, options.ffmpegPath, {
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
      if (found !== undefined) {
        silences.push(...found)
        detected = true
      }
    } else {
      // 逐镜旁白：每段只覆盖自己那一镜，片段之后的窗口尾巴一律算静音。
      for (const window of windows) {
        const narration = (options.narrations ?? []).find((entry) => entry.shotId === window.shotId)
        if (narration === undefined) {
          silences.push({ startSec: window.startSec, endSec: window.endSec })
          continue
        }
        const found = await detectSilences(narration.path, options.ffmpegPath, {
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        })
        if (found === undefined) {
          // 检测不出来时按「这一镜没有可用旁白」保守处理，不假装达标。
          silences.push({ startSec: window.startSec, endSec: window.endSec })
          continue
        }
        detected = true
        for (const interval of found) {
          silences.push({
            startSec: interval.startSec + narration.startSec,
            endSec: interval.endSec + narration.startSec,
          })
        }
        if (narration.durationSec !== undefined) {
          const clipEnd = narration.startSec + narration.durationSec
          if (clipEnd < window.endSec) silences.push({ startSec: clipEnd, endSec: window.endSec })
        }
      }
    }
    if (detected) {
      const judged = judgeNarrationCoverage(windows, silences)
      narrationCoverage = { windows: judged.windows }
      warnings.push(...judged.warnings)
      receipt.push(
        `旁白覆盖：${judged.windows.map((row) => `${row.shotId} ${String(Math.round(row.coverage * 100))}%`).join(' · ')}`
        + `（下限 ${String(Math.round(60))}%）`,
      )
    }
  }
  return {
    outputPath: options.outputPath,
    probe,
    verdict,
    warnings,
    firstProbe,
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
    ...(durationMismatchSeconds === undefined ? {} : { durationMismatchSeconds }),
    ...(correction === null ? {} : { correction }),
    ...(narrationCoverage === undefined ? {} : { narrationCoverage }),
    receipt,
  }
}
