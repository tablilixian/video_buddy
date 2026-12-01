/**
 * WN-08 seek 幂等（CV-500 · T-07）。
 *
 * ## 判据是运行时的
 *
 * 「同帧连截两次像素全等」只能在真窗口里判（渲染宿主持有帧缓冲），所以这条规则在
 * **静态预检里标 `runtime: true` → skipped**，由 T-13 的渲染宿主补判后并回同一张回执。
 * 静态侧唯一能做的是把**判据本身**（比较函数与阈值）落在这里，让宿主与测试用同一份实现
 * —— 判据两处各写一套，最后一定是「测试过了、真机没过」。
 *
 * ## 为什么不是「diff = 0」
 *
 * 实测（§14.2、前置标定 §7.3）：真实素材往返 seek 同一帧，60 帧差 0 字节、300 帧差 60 像素、
 * 700 帧差 442 像素（0.0053%，最大通道差 34）—— 差异全在**抗锯齿边缘**，视觉不可见。
 * 按 diff=0 判会让**所有真实素材 FAIL**。改判：
 * - 同帧连截两次（同一次停留、连拍两张）必须 **逐字节全等**（这才是「幂等」的本义）；
 * - 往返 seek（seek → 0 → seek 回来）允许 ≤0.01% 像素差，超了也只 **告警**。
 */

import type { PreflightRule, RuleOutcome } from '../preflight.js'

/** 往返 seek 允许的像素差上限（0.01%）。 */
export const ROUNDTRIP_MAX_DIFF_RATIO = 0.0001

export interface FrameDiff {
  /** 逐字节全等（同帧连截的严格判据）。 */
  readonly identical: boolean
  readonly diffPixels: number
  /** 差异像素 / 总像素。 */
  readonly ratio: number
  /** 所有差异通道里最大的绝对差（0–255），用于区分「抗锯齿 1–2」与「整块画错」。 */
  readonly maxChannelDelta: number
}

/**
 * 比较两帧 BGRA/RGBA 缓冲。长度不等直接判不等（并给出 100% 差异 —— 尺寸变了就是换了画面）。
 * `channels` 只影响 pixel 计数口径，默认 4（BGRA，H5 的直喂格式）。
 */
export function compareFrames(
  previous: Uint8Array,
  next: Uint8Array,
  channels = 4,
): FrameDiff {
  if (previous.length !== next.length) {
    return { identical: false, diffPixels: Math.max(previous.length, next.length) / channels, ratio: 1, maxChannelDelta: 255 }
  }
  const totalPixels = previous.length / channels
  let diffPixels = 0
  let maxChannelDelta = 0
  for (let index = 0; index < previous.length; index += channels) {
    let differs = false
    for (let channel = 0; channel < channels; channel += 1) {
      const delta = Math.abs((previous[index + channel] ?? 0) - (next[index + channel] ?? 0))
      if (delta === 0) continue
      differs = true
      if (delta > maxChannelDelta) maxChannelDelta = delta
    }
    if (differs) diffPixels += 1
  }
  return {
    identical: diffPixels === 0,
    diffPixels,
    ratio: totalPixels === 0 ? 0 : diffPixels / totalPixels,
    maxChannelDelta,
  }
}

/** 同帧连截判定（严格）：必须逐字节全等。 */
export function sameFrameStable(diff: FrameDiff): boolean {
  return diff.identical
}

/** 往返 seek 判定：≤0.01% 像素差视为通过（只告警口径）。 */
export function roundTripAcceptable(diff: FrameDiff): boolean {
  return diff.identical || diff.ratio <= ROUNDTRIP_MAX_DIFF_RATIO
}

export const WN_08_RULE: PreflightRule = {
  id: 'WN-08',
  label: 'seek 幂等',
  severity: 'error',
  runtime: true,
  runtimeNote: '静态不可判：同帧连截像素全等由渲染宿主补判（T-13），往返 seek 差异 ≤0.01% 仅告警',
  run(): RuleOutcome {
    // 静态不可判：这里永远返回「通过」，runPreflight 会把它标成 skipped（不参与 ok）。
    return { ok: true, detail: '静态不可判' }
  },
}
