/**
 * W0（旁白先行）纪律护栏（2026-12-26）。
 *
 * 三件事，全部是纯函数 / 轻 IO，便于单测直接打：
 * 1. `resolveW0DurationRoute`：意图卡没声明 route 时，项目已有 `web-native/` 镜页目录 ⇒ 按代码路线处理
 *    （否则会退回 `canvas` → planned 口径 → 预算硬拒，逼模型绕道 `tts_voiceover`）。
 * 2. `judgeVoiceoverBypass`：代码路线 + 故事板已有旁白稿时，无 `shotRefs` 且无 `replaces` 的
 *    `tts_voiceover` 直接拒收（0 额度）——真机 da5f7832 被拒后 64 次逐段 `tts_voiceover` 的根因。
 * 3. `auditionReport`：故事板阶段试音 1 句的回执（实测等效字/秒 + 目标时长下的建议 speed）。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { speechEffectiveChars } from './duration-policy.js'

/** route 兜底：声明了就用声明的；没声明且项目已有 web-native 镜页目录 ⇒ `web-native`。 */
export function resolveW0DurationRoute(
  declaredRoute: string | undefined,
  projectDir: string,
): string | undefined {
  if (declaredRoute !== undefined && declaredRoute !== '') return declaredRoute
  try {
    if (existsSync(join(projectDir, 'web-native'))) return 'web-native'
  } catch {
    /* 读不了目录就当没有兜底 */
  }
  return undefined
}

export interface VoiceoverBypassInput {
  /** 时长路线（`code` = web-native / remotion / mixed）。 */
  readonly route: 'code' | 'generation'
  /** 故事板 §03 是否已有非空旁白稿。 */
  readonly hasStoryboardNarration: boolean
  /** 本次 `shotRefs` 解析出的分镜卡数量。 */
  readonly shotRefCount: number
  /** 是否显式传了 `replaces`（强制替换某条旧配音）。 */
  readonly hasReplaces: boolean
}

export interface VoiceoverBypassVerdict {
  readonly reject: boolean
  readonly message?: string
}

/**
 * 判一次 `tts_voiceover` 是不是在绕过 `tts_narration`（代码路线逐段旁白）。
 *
 * 放行：非代码路线 / 带了 shotRefs（单镜补丁，走原地覆盖 + 镜长回写）/ 显式 replaces /
 * 故事板还没有旁白稿（纯素材配音）。其余（代码路线 + 有旁白稿 + 无镜 + 无 replaces）拒收。
 */
export function judgeVoiceoverBypass(input: VoiceoverBypassInput): VoiceoverBypassVerdict {
  if (input.route !== 'code') return { reject: false }
  if (input.shotRefCount > 0 || input.hasReplaces) return { reject: false }
  if (!input.hasStoryboardNarration) return { reject: false }
  return {
    reject: true,
    message: '代码路线（web-native / mixed）的多段旁白必须用 `tts_narration` 一次批量合成（一镜一段 shotRef、全片统一一个 speed）；'
      + '`tts_voiceover` 不带 shotRefs 的逐段合成会绕过镜长回写、不并进分镜托盘，还会出现各段语速不一致。'
      + '出路：① 多段旁白改用 `tts_narration({ lines: [{ text, shotRef }...], fps, voice })` 一次批量；'
      + '② 单镜补丁 / 换音色请传 `shotRefs`（同镜自动原地覆盖 + 回写镜长）；'
      + '③ 确需替换某条旧配音请传 `replaces`；整片通铺旁白用 `tts_narration`（不写 shotRef 即通铺）。'
      + '本次未合成（0 额度）。',
  }
}

export interface AuditionReportInput {
  readonly text: string
  /** 试音实测时长（秒，ffprobe 真值）。 */
  readonly durationSec: number
  /** 可选：目标镜长或目标总时长（秒），用来给建议 speed。 */
  readonly targetSec?: number
}

export interface AuditionReport {
  readonly effectiveChars: number
  readonly measuredSeconds: number
  readonly measuredCharsPerSecond: number
  readonly suggestedSpeed?: number
  readonly lines: string[]
}

/** 试音回执：把「实测语速」和「目标时长下的建议 speed」说清楚（纯函数）。 */
export function auditionReport(input: AuditionReportInput): AuditionReport {
  const effectiveChars = speechEffectiveChars(input.text)
  const seconds = Number.isFinite(input.durationSec) && input.durationSec > 0 ? input.durationSec : 0
  const cps = seconds > 0 && effectiveChars > 0 ? Number((effectiveChars / seconds).toFixed(2)) : 0
  const lines: string[] = []
  if (cps > 0) {
    lines.push(
      `试音实测：${String(effectiveChars)} 等效字 / ${seconds.toFixed(2)}s = ${cps.toFixed(2)} 等效字/秒`
      + '（后续 tts_narration 的预算估算优先用本项目实测语速；默认按 5 等效字/秒估）。',
    )
  } else {
    lines.push('试音时长未探到（ffprobe 失败）：无法给实测语速，按默认 5 等效字/秒估。')
  }
  let suggestedSpeed: number | undefined
  if (cps > 0 && typeof input.targetSec === 'number' && Number.isFinite(input.targetSec) && input.targetSec > 0) {
    if (seconds <= input.targetSec) {
      suggestedSpeed = 1
    } else {
      const raw = seconds / Math.max(0.1, input.targetSec * 0.9)
      suggestedSpeed = Math.max(0.5, Math.min(2, Math.ceil(raw * 100) / 100))
    }
    lines.push(
      suggestedSpeed <= 1
        ? `目标 ${input.targetSec.toFixed(1)}s：当前语速已放得下，speed 用 1 即可。`
        : `目标 ${input.targetSec.toFixed(1)}s：按当前语速建议 speed≈${String(suggestedSpeed)}（≤2.0；全片只定一次）。`,
    )
  }
  return {
    effectiveChars,
    measuredSeconds: seconds,
    measuredCharsPerSecond: cps,
    ...(suggestedSpeed === undefined ? {} : { suggestedSpeed }),
    lines,
  }
}
