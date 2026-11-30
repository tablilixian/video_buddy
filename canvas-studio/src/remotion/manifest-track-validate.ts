/**
 * P3（2026-11-03）：manifest **轨级校验**的外提件（chart / callout / animate 窗口 /
 * exit / colorShift / startAfter / 视觉状态原语）。
 *
 * 为什么拆：manifest.ts 在 file-size-guard 行数棘轮上（只准减不准增），新字段照旧内联
 * 必然破线。chart 校验是自包含块，原样外提；`isRecord` / `isNonEmptyString` 一并随迁
 * （唯一事实源仍是一份），manifest.ts 反向 import —— 依赖方向 manifest → 本模块，
 * 单向无环。
 *
 * 2026-11-04（科普 0.1 验收批）：随 `reveal.out` 新契约一道外提
 * 「视觉状态校验原语 + exit / colorShift / startAfter 三族轨级校验」——
 * manifest.ts 因此**净减**约 120 行，新契约字段不占棘轮余量。
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

import { validatePieFamilyTrack } from './chart-pie.js'
import { animateStateAt } from './timing.js'
import { looksLikeNumericFact } from '../data-provenance.js'
import type { Animate, BaseTrack, Transform } from './manifest.js'

// ─────────────────────── 视觉状态校验原语 ───────────────────────

/** CV-334：缓动白名单（三期 W2-1 扩档；与 `AnimateEasing` 同域，非法值报错而非静默回退）。 */
export const ANIMATE_EASINGS = new Set<string>([
  'linear', 'easeIn', 'easeOut', 'easeInOut',
  // 三期 W2-1
  'easeInCubic', 'easeOutCubic', 'easeInOutCubic',
  'easeOutQuart', 'easeOutExpo', 'easeOutCirc', 'easeInOutExpo',
  'backOut',
  // 三期 W2-2
  'spring',
])

/**
 * `perspective` 的下限（px）。
 *
 * 能力基准 #12 实测出来的硬边界，不是审美值：60px 的小卡放进 `perspective(420px)`
 * 时，**整块在渲染器里静默消失** —— `getPrecomposeRectFor3DTransform` 算不出预合成矩形，
 * 该层被 `continue` 跳过，既不报错也不留痕。透视距离必须远大于元素尺寸（≥3–4 倍），
 * 200 是「最坏情况下也不至于判死」的保守下限。
 */
const MIN_PERSPECTIVE = 200

/** 校验一个 `VisualState`（或 `Transform`）的字段取值。 */
export function validateVisualStateFields(
  value: unknown,
  at: string,
  errors: string[],
  /**
   * `transform` = 静态姿势（允许 `perspective`，它是镜头参数而非可插值状态）；
   * `state` = `from / to / exit.to`（**禁止** `perspective` —— 逐帧变透视会让每帧的
   * 预合成矩形都不同，既昂贵又没有对应的视觉语义）。
   */
  mode: 'transform' | 'state' = 'state',
): void {
  if (!isRecord(value)) {
    errors.push(`${at} 必须是对象（如 {"x":50,"y":50,"scale":1}）`)
    return
  }
  for (const key of ['x', 'y', 'rotation', 'rotateX', 'rotateY', 'z'] as const) {
    const raw = value[key]
    if (raw === undefined) continue
    if (typeof raw !== 'number' || !Number.isFinite(raw)) errors.push(`${at}.${key} 必须是有限数`)
  }
  if (mode === 'transform') {
    const perspective = value.perspective
    if (perspective !== undefined) {
      if (typeof perspective !== 'number' || !Number.isFinite(perspective) || perspective < MIN_PERSPECTIVE) {
        errors.push(
          `${at}.perspective 必须是 >= ${MIN_PERSPECTIVE} 的有限数（px）—— `
          + '实测透视距离小于元素尺寸数倍时整块会静默消失',
        )
      }
    }
  } else if (value.perspective !== undefined) {
    errors.push(`${at} 不支持 perspective（它是静态镜头参数，只能写在 track.transform 上）`)
  }
  const scale = value.scale
  if (scale !== undefined) {
    if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) {
      errors.push(`${at}.scale 必须是 > 0 的有限数`)
    }
  }
  const opacity = value.opacity
  if (opacity !== undefined) {
    if (typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
      errors.push(`${at}.opacity 必须是 0–1 的数值`)
    }
  }
}

/** CV-497（K1）：dashFlow 与 dash 同域 —— 有限数任意符号；未声明 dash 时放行但告知不生效。 */
export function validateShapeDashFlow(
  track: { dash?: unknown; dashFlow?: unknown },
  at: string,
  errors: string[],
  warnings: string[],
): void {
  const dashFlow = track.dashFlow
  if (dashFlow === undefined) return
  if (typeof dashFlow !== 'number' || !Number.isFinite(dashFlow)) {
    errors.push(`${at}.dashFlow 必须是有限数（px/帧，带符号方向）`)
  } else if (track.dash === undefined) {
    warnings.push(`${at} 写了 dashFlow 但没写 dash —— 流动只在虚线上有意义（已忽略）`)
  }
}

/**
 * CV-497（P1）：cycle 周期重放校验 —— period ≥1 整数且 ≤ 轨长；animate 段序列必须
 * **无缝铺满** `[0, period)`（缺口帧取模后会「回到入场前」断裂，宁拒不静默）；
 * cycle 必须配合 animate（没有段就没有可重放的模板）。实现在本文件（manifest.ts
 * 棘轮外提先例），manifest.ts 的通用字段区单行调用。
 */
export function validateCycleReplay(
  track: { animate?: unknown; cycle?: { periodFrames?: unknown }; durationInFrames?: unknown },
  at: string,
  duration: unknown,
  errors: string[],
): void {
  const cycle = track.cycle
  if (cycle === undefined) return
  const p = cycle.periodFrames
  if (typeof p !== 'number' || !Number.isInteger(p) || p < 1) {
    errors.push(`${at}.cycle.periodFrames 必须是 ≥1 的整数（帧）`)
    return
  }
  if (typeof duration === 'number' && Number.isFinite(duration) && p > duration) {
    errors.push(`${at}.cycle.periodFrames ${String(p)} 超过轨道时长 ${String(duration)} —— 周期必须 ≤ 轨长`)
    return
  }
  if (track.animate === undefined) {
    errors.push(`${at}.cycle 必须配合 animate 段序列使用（没有段就没有可重放的模板）`)
    return
  }
  const list = Array.isArray(track.animate) ? track.animate : [track.animate]
  const windows = list.map((seg) => {
    const s = seg as { startFrame?: number; durationInFrames?: number }
    const start = Math.max(0, Math.min(s.startFrame ?? 0, p))
    const segDur = typeof duration === 'number' && Number.isFinite(duration) ? duration : p
    const end = Math.min(p, Math.max(start, (s.startFrame ?? 0) + (s.durationInFrames ?? segDur)))
    return [start, end] as const
  }).sort((a, b) => a[0] - b[0])
  let cursor = 0
  for (const [start, end] of windows) {
    if (start > cursor) break
    cursor = Math.max(cursor, end)
  }
  if (cursor < p) {
    errors.push(`${at}.cycle.periodFrames = ${String(p)} 但 animate 段序列只铺到 ${String(cursor)}`
      + ' —— 周期模板必须无缝铺满 [0, period)（缺口帧取模后会断裂）')
  }
}

/** 三期 W2-2：`spring` 物理参数校验（缺省合法；非法值会让归一化时间算出 NaN）。 */
export function validateSpringConfig(value: unknown, at: string, errors: string[]): void {  if (!isRecord(value)) {
    errors.push(`${at} 必须是对象（如 {"stiffness":170,"damping":18,"mass":1}）`)
    return
  }
  for (const key of ['stiffness', 'damping', 'mass'] as const) {
    const raw = value[key]
    if (raw === undefined) continue
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
      errors.push(`${at}.${key} 必须是 > 0 的有限数`)
    }
  }
}

/** 正整数帧校验（缺省合法）。 */
export function validatePositiveInteger(value: unknown, at: string, errors: string[], label = '帧'): void {
  if (value === undefined) return
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || !Number.isInteger(value)) {
    errors.push(`${at} 必须是正整数（${label}）`)
  }
}

/** 非负整数校验（缺省合法）。 */
export function validateNonNegativeInteger(value: unknown, at: string, errors: string[]): void {
  if (value === undefined) return
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
    errors.push(`${at} 必须是 >= 0 的整数`)
  }
}

/**
 * 整数帧校验（**允许负值**，缺省合法）。
 *
 * O-08 专用：`startAfter.gapFrames` 的负值有明确语义（= 与引用轨重叠），不能套
 * `validateNonNegativeInteger`。下限不在这里判 —— 「解析出的起始帧不能为负」取决于
 * 引用轨的绝对起点，只有 `normalizeManifestTiming` 知道。
 */
export function validateInteger(value: unknown, at: string, errors: string[]): void {
  if (value === undefined) return
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    errors.push(`${at} 必须是整数（负数 = 与引用轨重叠的帧数）`)
  }
}

// ─────────────────────── 轨级字段校验 ───────────────────────

/** 三期 W1-1：`exit` 校验。 */
export function validateExitMotion(value: unknown, at: string, trackDuration: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${at}.exit 必须是对象（如 {"to":{"opacity":0,"y":44},"durationInFrames":8}）`)
    return
  }
  if (value.to === undefined) errors.push(`${at}.exit.to 缺失（退场终点必填，写 {} 表示"不覆盖"）`)
  else validateVisualStateFields(value.to, `${at}.exit.to`, errors)
  validatePositiveInteger(value.durationInFrames, `${at}.exit.durationInFrames`, errors)
  validateNonNegativeInteger(value.gapFrames, `${at}.exit.gapFrames`, errors)
  const easing = value.easing
  if (easing !== undefined && (typeof easing !== 'string' || !ANIMATE_EASINGS.has(easing))) {
    errors.push(`${at}.exit.easing 非法（${String(easing)}）—— 白名单：${[...ANIMATE_EASINGS].join(' / ')}`)
  }
  const duration = value.durationInFrames
  if (
    typeof duration === 'number' && Number.isFinite(duration) && typeof trackDuration === 'number' &&
    Number.isFinite(trackDuration) && duration > trackDuration
  ) {
    errors.push(`${at}.exit.durationInFrames ${duration} 超过轨道时长 ${trackDuration}`)
  }
}

/** 三期 W1-2：`startAfter` 校验（引用存在性与顺序在归一化阶段判，这里只查形状）。 */
export function validateStartAfter(value: unknown, at: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${at}.startAfter 必须是对象（如 {"trackId":"t1","gapFrames":-10}）`)
    return
  }
  if (!isNonEmptyString(value.trackId)) errors.push(`${at}.startAfter.trackId 必须是非空字符串`)
  // O-08：负数合法（= 与引用轨重叠）；写 `-10` 表示与 10 帧转场对齐。
  validateInteger(value.gapFrames, `${at}.startAfter.gapFrames`, errors)
}

/** 三期 W2-3：`colorShift` 校验。 */
export function validateColorShift(value: unknown, at: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${at}.colorShift 必须是对象（如 {"from":"#4f9cf9","to":"#ff7a59"}）`)
    return
  }
  for (const key of ['from', 'to'] as const) {
    const raw = value[key]
    if (!isNonEmptyString(raw) || !/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/u.test(raw)) {
      errors.push(`${at}.colorShift.${key} 必须是 #rgb 或 #rrggbb 形式的颜色`)
    }
  }
  validateNonNegativeInteger(value.startFrame, `${at}.colorShift.startFrame`, errors)
  validatePositiveInteger(value.durationInFrames, `${at}.colorShift.durationInFrames`, errors)
  const easing = value.easing
  if (easing !== undefined && (typeof easing !== 'string' || !ANIMATE_EASINGS.has(easing))) {
    errors.push(`${at}.colorShift.easing 非法（${String(easing)}）—— 白名单：${[...ANIMATE_EASINGS].join(' / ')}`)
  }
}

/**
 * chart 轨校验（自 manifest.ts `case 'chart'` **原样外提**，2026-10-31 能力基准 #04 /
 * A2 source:'timeline' / P2' variant:'line' 的语义逐字不变）。
 *
 * @param hasVideoTrack manifest 里是否存在 video 轨（source:'timeline' 的前置条件；
 *   由调用方在 switch 外算好，本模块不接触整份 manifest）
 */
export function validateChartTrack(
  track: Record<string, unknown>,
  at: string,
  errors: string[],
  warnings: string[],
  hasVideoTrack: boolean,
): void {
  const variant = track.variant
  if (variant !== 'bars' && variant !== 'dual' && variant !== 'line' && variant !== 'pie' && variant !== 'donut' && variant !== 'gauge') {
    errors.push(`${at}.variant 只允许 bars / dual / line / pie / donut / gauge（当前：${String(variant)}）`)
  }
  // A2（2026-10-31）：数据来源 —— 'timeline' 从 video 轨真值推导，与内联互斥。
  const timelineMode = track.source === 'timeline'
  if (track.source !== undefined && !timelineMode) {
    errors.push(`${at}.source 只允许 'timeline'（缺省 = 内联 labels / values）`)
  }
  if (timelineMode) {
    const inline = track.labels !== undefined || track.values !== undefined || track.lineValues !== undefined
    if (inline) {
      errors.push(`${at} 的 source:'timeline' 与内联 labels/values/lineValues 互斥（数据来源必须唯一）`)
    } else if (!hasVideoTrack) {
      errors.push(`${at} 的 source:'timeline' 需要 manifest 里至少一条 video 轨（每镜时长真值）`)
    }
  } else {
    const labels = track.labels
    if (
      !Array.isArray(labels) || labels.length === 0 || labels.length > 32 ||
      !labels.every((l) => isNonEmptyString(l))
    ) {
      errors.push(`${at}.labels 必须是非空字符串数组（1–32 项，与 values 一一对应）`)
    }
    const values = track.values
    const valuesOk =
      Array.isArray(values) && values.length > 0 &&
      values.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    if (!valuesOk) {
      errors.push(`${at}.values 必须是非负有限数值数组（柱高数据，不允许负值）`)
    } else if (Array.isArray(labels) && labels.length > 0 && Array.isArray(values) && values.length !== labels.length) {
      errors.push(`${at}.values 长度（${String(Array.isArray(values) ? values.length : 0)}）必须与 labels（${String(Array.isArray(labels) ? labels.length : 0)}）一致`)
    } else if (Array.isArray(values) && values.every((v) => v === 0)) {
      errors.push(`${at}.values 不能全为 0（至少一个 > 0，否则没有可缩放的量纲）`)
    }
    if (track.lineValues !== undefined) {
      if (variant !== 'dual') {
        warnings.push(`${at} 是 variant:'${String(variant)}'，lineValues 只在 variant:'dual' 下生效（已忽略）`)
      } else {
        const lv = track.lineValues
        const lineOk =
          Array.isArray(lv) && lv.length > 0 &&
          lv.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
        if (!lineOk) {
          errors.push(`${at}.lineValues 必须是非负有限数值数组（折线数据）`)
        } else if (Array.isArray(labels) && labels.length > 0 && lv.length !== labels.length) {
          errors.push(`${at}.lineValues 长度（${String(Array.isArray(lv) ? lv.length : 0)}）必须与 labels（${String(Array.isArray(labels) ? labels.length : 0)}）一致`)
        } else if (Array.isArray(lv) && lv.every((v) => v === 0)) {
          errors.push(`${at}.lineValues 不能全为 0`)
        }
      }
    } else if (variant === 'dual') {
      errors.push(`${at} 是 variant:'dual'，必须提供 lineValues（折线数据，长度同 labels）`)
    }
    // B-4（CV-440，P-01/P-17）：数据出处 / 基准 —— 观察期 warning（P5 拍板本轮不升
    // error）。缺失给补法不阻断；'timeline'（片内真值派生）豁免 —— 它的出处是本片
    // video 轨，无需外溯源。混基准序列（RUN-2）靠 baseline 强制声明口径来暴露。
    if (track.dataSource === undefined) {
      warnings.push(`${at} 内联数值缺 dataSource（数据集 + 可复核入口，如 'NASA GISTEMP v4, https://…'）——L3 数据保真判据前置，成片前请补（B-4 观察期提醒，暂不阻断）`)
    }
    if (track.baseline === undefined) {
      warnings.push(`${at} 内联数值缺 baseline（口径 / 基线说明，如 '1951–1980 基线距平'）——混基准会画出错误结论（RUN-2），成片前请补（B-4 观察期提醒，暂不阻断）`)
    }
    // 四季片 D-09（Q-A3）：标签抽稀 —— 只抽标签不改数据点。整数 ≥1；显式 labelEvery
    // 优先于 maxLabels（两处都写不报错，但 maxLabels 被忽略，warning 提一句防误配）。
    for (const key of ['labelEvery', 'maxLabels', 'maxValueLabels'] as const) {
      const raw = track[key]
      if (raw === undefined) continue
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
        errors.push(`${at}.${key} 必须是 ≥1 的整数（标签抽稀步进 / 上限；只抽标签不改数据点数）`)
      }
    }
    if (track.labelEvery !== undefined && track.maxLabels !== undefined && typeof track.labelEvery === 'number' && typeof track.maxLabels === 'number') {
      warnings.push(`${at} 同时给了 labelEvery 与 maxLabels —— 显式步进优先，maxLabels 被忽略（删掉一个防误配）`)
    }
  }
  // 四季片 D-06（Q-A4）：图上标题。1–40 字 —— 超长会挤占绘图区（顶带只有 8%）。
  if (track.title !== undefined && (!isNonEmptyString(track.title) || track.title.length > 40)) {
    errors.push(`${at}.title 必须是 1–40 字的字符串（图上标题；超长挤占绘图区）`)
  }
  for (const key of ['lineLabel', 'unit', 'lineUnit', 'color', 'lineColor', 'dataSource', 'baseline'] as const) {
    if (track[key] !== undefined && !isNonEmptyString(track[key])) {
      errors.push(`${at}.${key} 必须是非空字符串`)
    }
  }
  // 4.1（2026-11-04）：pie / donut / gauge 专属语义（gauge 单值 / gaugeMax / palette）。
  if (variant === 'pie' || variant === 'donut' || variant === 'gauge') {
    validatePieFamilyTrack(track, at, errors)
  }
}

/**
 * B-4（CV-440，P-01/P-17）：dataCard 数值型事实的溯源观察期检查。
 *
 * 触发口径收窄（P-01 复核实测修正）：只有 `v` 像**可溯源数字**（温标 / 百分比 /
 * 量级等，判据见 `looksLikeNumericFact`）才要求 `dataSource`；BPM / 时长 / 计数
 * 等元数据豁免。`dataSource:'observed' | 'inline'` = 声明「非外部事实」，诚实出口。
 * 观察期只 warning —— 让漂移的数据自己现形，不诱导编造出处。
 */
export function validateDataCardProvenance(track: Record<string, unknown>, at: string, warnings: string[]): void {
  if (track.dataSource !== undefined) return
  const data = track.data
  if (!Array.isArray(data)) return
  for (const entry of data) {
    if (!isRecord(entry) || typeof entry.v !== 'string') continue
    if (!looksLikeNumericFact(entry.v)) continue
    warnings.push(`${at} 数据卡含数值型事实（"${entry.v}"）缺 dataSource（数据集 / 来源 URL；自测值写 'observed'，占位演示写 'inline'）——L3 数据保真判据前置（B-4 观察期提醒，暂不阻断）`)
    break // 一张卡点名一次即可，不逐条刷
  }
}

/** P3（2026-11-03）：callout 轨校验（标签盒 box 在通用区已查几何与位置来源冲突）。 */
/**
 * 人声音量 0–2（仅 `voiceOver[].volume` / `mix.voiceVolume` 两条人声；BGM/duck/音轨仍 0–1）：
 * >1 为增益补偿过轻 TTS —— 限 0–1 曾逼出改写源素材的破坏性绕过（四季片复盘 §6.4）。
 * 成片响度目标（targetLufs / loudnorm）另立项。装配层 `resolveAudioTimeline` 的
 * gain 收拢上限与本口径同步（voiceOver 0–2）。
 */
export function validateVoiceGain(value: unknown, label: string, errors: string[]): void {
  if (value === undefined) return
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 2) {
    errors.push(`${label} 必须是 0–2 的数值（>1 为增益，补偿过轻的 TTS 输出）`)
  }
}

/**
 * caption 的 `audioFrames`（词级等分的音频真值，D-03）：非正数 error；与字幕窗口
 * 脱钩 >20% warning（长窗口把逐字高亮拖过语音结束 —— V10 +131% 的教训）。
 */
export function validateCaptionAudioFrames(
  track: Record<string, unknown>,
  at: string,
  errors: string[],
  warnings: string[],
): void {
  const audioFrames = track.audioFrames
  if (audioFrames === undefined) return
  if (typeof audioFrames !== 'number' || !Number.isFinite(audioFrames) || audioFrames <= 0) {
    errors.push(`${at}.audioFrames 必须是正数（音频实际时长帧数，tts ffprobe 真值）`)
    return
  }
  const duration = track.durationInFrames
  if (typeof duration === 'number' && Number.isFinite(duration) && Math.abs(duration - audioFrames) / audioFrames > 0.2) {
    warnings.push(`${at} 的字幕窗口（${duration} 帧）与音频真值（${audioFrames} 帧）脱钩 >20% —— 词级高亮将按音频真值收束，窗口剩余部分静默；确认这不是为凑时长拉长的窗口（四季片 D-03 的 V10 +131%）`)
  }
}

export function validateCalloutTrack(track: Record<string, unknown>, at: string, errors: string[]): void {
  const anchor: unknown = track.anchor
  const anchorOk = isRecord(anchor)
    && typeof anchor.x === 'number' && Number.isFinite(anchor.x) && anchor.x >= 0 && anchor.x <= 100
    && typeof anchor.y === 'number' && Number.isFinite(anchor.y) && anchor.y >= 0 && anchor.y <= 100
  if (!anchorOk) {
    errors.push(`${at}.anchor 必须是 { x, y }（画布百分比 0–100，引线指着的那个点）`)
  }
  if (!isNonEmptyString(track.text) || track.text.length > 80) {
    errors.push(`${at}.text 必须是非空字符串（建议 ≤24 字，上限 80 字符）`)
  }
  if (track.box === undefined) {
    errors.push(`${at} 必须给 box（标签盒，画布百分比中心语义，如 {"x":30,"y":30,"w":22,"h":9}）`)
  }
  if (track.line !== undefined && track.line !== 'elbow' && track.line !== 'straight') {
    errors.push(`${at}.line 只允许 elbow / straight`)
  }
  for (const key of ['color', 'labelBackground'] as const) {
    if (track[key] !== undefined && !isNonEmptyString(track[key])) {
      errors.push(`${at}.${key} 必须是非空颜色字符串`)
    }
  }
}

/**
 * animate 段与**轨长**的关系校验（2026-11-04 · 科普 0.1 验收事故沉淀）。
 *
 * 事故：科普 0.1 验收里 `s2_callout` 轨写了
 *   `animate:{from:{opacity:0},to:{opacity:1},startFrame:31,durationInFrames:1}` 配 32 帧轨。
 * `animateStateAt` 的命中窗口是 `localFrame >= start && localFrame < start + duration`，
 * 于是该段**唯一命中帧**的 progress 恒为 0 ⇒ 合成 opacity 恒 0 ⇒ 整条轨全程透明。
 * 原校验层只查 `startFrame` / `durationInFrames` 的**取值合法性**，完全不查它们与轨长的
 * 关系 ⇒ 这类错一路放行到成片（中文版与英文重制版两批都中招）。
 *
 * 三条判据（①③ 阻断渲染，② 只提示）：
 * ① 段整段落在轨外（`startFrame >= 轨长`）⇒ error：一段永不命中的动画 = 绝对帧误写。
 * ② 段尾越出轨尾（`startFrame + durationInFrames > 轨长`）⇒ warning：动画尾巴被截断
 *    （良性场景真实存在，如 1% 幅度的呼吸层被切掉最后一两帧 —— 只提示，不断言）。
 * ③ 轨内 opacity 维度**全程读到 0** ⇒ error：整层永久不可见（①的语义化补充）。
 *
 * ③ 的读数**复用渲染层同一个纯函数** `animateStateAt`（timing.ts）—— 校验层绝不自己
 * 重写一遍插值/选段规则，否则必然与渲染漂移（这是本判据能"零误报"的前提）。
 */
export function validateAnimateWindows(
  track: Record<string, unknown>,
  at: string,
  trackDuration: unknown,
  errors: string[],
  warnings: string[],
): void {
  const raw = track.animate
  if (raw === undefined) return
  const list = Array.isArray(raw) ? raw : [raw]
  if (!list.some(isRecord)) return
  // 轨长非法：字段校验（manifest.ts）已经报过，这里不重复也不猜。
  if (typeof trackDuration !== 'number' || !Number.isFinite(trackDuration) || trackDuration <= 0) return
  const duration = Math.floor(trackDuration)
  const id = typeof track.id === 'string' && track.id.length > 0 ? `(${track.id})` : ''

  // ① / ②：段与轨长的关系。
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    if (!isRecord(item)) continue
    const label = Array.isArray(raw) ? `${at}.animate[${i}]` : `${at}.animate`
    const start = animateSegmentStart(item)
    const segDuration = animateSegmentDuration(item, duration)
    if (start >= duration) {
      errors.push(
        `${label}${id} 的 startFrame ${start} 已越出轨道（轨长 ${duration} 帧）—— 该动画段永不命中。`
        + 'startFrame 是**轨内相对帧**，请勿写绝对帧',
      )
      continue
    }
    const end = start + segDuration
    if (end > duration) {
      warnings.push(
        `${label}${id} 的动画段越出轨尾 ${end - duration} 帧`
        + `（startFrame ${start} + durationInFrames ${segDuration} > 轨长 ${duration}）—— 末尾这 ${end - duration} 帧不生效`,
      )
    }
  }

  // ②b（CV-483，2026-11-28）：同维度多段 + 相邻空档 + 空档取值与「刚结束段」的 to 断裂
  // ⇒ warning（不阻断——修复语义在 timing.ts 空档分支，这里提示的是旧版会静默消失的形态，
  // 提醒模型确认空档是有意的）。链式写法（段 i 的 to == 段 i+1 的 from）不触发。
  const byDim = new Map<string, Array<{ item: Record<string, unknown>; start: number; end: number; label: string }>>()
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    if (!isRecord(item) || !isRecord(item.from) || !isRecord(item.to)) continue
    const start = animateSegmentStart(item)
    const segDuration = animateSegmentDuration(item, duration)
    const label = Array.isArray(raw) ? `${at}.animate[${i}]` : `${at}.animate`
    for (const dim of Object.keys(item.to as Record<string, unknown>)) {
      if (typeof (item.to as Record<string, unknown>)[dim] !== 'number') continue
      if (typeof (item.from as Record<string, unknown>)[dim] !== 'number') continue
      const bucket = byDim.get(dim) ?? []
      bucket.push({ item, start, end: start + segDuration, label })
      byDim.set(dim, bucket)
    }
  }
  for (const [dim, segments] of byDim) {
    if (segments.length < 2) continue
    const ordered = [...segments].sort((a, b) => a.start - b.start)
    for (let i = 0; i < ordered.length - 1; i += 1) {
      const prev = ordered[i] as { end: number; item: Record<string, unknown>; label: string }
      const next = ordered[i + 1] as { start: number; item: Record<string, unknown>; label: string }
      if (next.start <= prev.end) continue // 相接/重叠 = 无空档
      const prevTo = (prev.item.to as Record<string, unknown>)[dim]
      const nextFrom = (next.item.from as Record<string, unknown>)[dim]
      if (typeof prevTo !== 'number' || typeof nextFrom !== 'number') continue
      // CV-483：空档帧保持「刚结束段」的 to。只报**不可见症状**（空档帧该维度为 0 而
      // 相邻段非 0 —— 元素中途整段消失，正是修复前的 bug 形态）。取值跳变（to ≠
      // 下一段 from）**不报**：硬切是合法的剪辑手法（真实模板大量使用，全量实测后
      // 从本条里移除——否则合法内容全是告警）。自然「淡入 → 停住 → 淡出」同样不触发。
      if (!(prevTo === 0 && nextFrom > 0)) continue
      const gapFrames = next.start - prev.end
      warnings.push(
        `${prev.label}${id} 与 ${next.label}${id} 在 ${dim} 维度有 ${String(gapFrames)} 帧空档，空档帧将整段不可见`
          + `（${prev.label} 的 ${dim} to=0，CV-483 语义：空档保持「刚结束段」的 to）。`
          + '若中途消失是有意的，忽略本条；否则把 to 改成非 0 或把下一段的 startFrame 提前到上一段的结束帧',
      )
      break // 每维度一条即可，不刷屏
    }
  }

  // ③：整层永久不可见（opacity 维度在轨内全程读到 0）。
  if (exitCanRescueOpacity(track)) return
  const animatable = list.filter(
    (item): item is Animate => isRecord(item) && isRecord(item.from) && isRecord(item.to),
  )
  if (animatable.length === 0) return
  // 只有声明了 opacity 的段才可能把整层钉死；没有这种段时 animate 与可见性无关。
  const touchesOpacity = animatable.some(
    (item) => item.from.opacity !== undefined || item.to.opacity !== undefined,
  )
  if (!touchesOpacity) return

  const probe: Pick<BaseTrack, 'animate' | 'transform' | 'durationInFrames'> = {
    animate: animatable,
    durationInFrames: duration,
    ...(isRecord(track.transform) ? { transform: track.transform as Transform } : {}),
  }
  // 候选帧 = 各段窗口的四个边界点（前后各一帧）+ 轨首尾。
  // 理由：段内读数是进度的线性函数（端点收敛 ⇒ 极值在端点），段外读数是常量
  //（首段起点 / 末段终点），所以「有没有一帧可见」只需在这有限个点上取样即可判准。
  const candidates = new Set<number>([0, duration - 1])
  for (const item of animatable) {
    const start = animateSegmentStart(item)
    const segDuration = animateSegmentDuration(item, duration)
    candidates.add(start - 1)
    candidates.add(start)
    candidates.add(start + segDuration - 1)
    candidates.add(start + segDuration)
  }
  for (const frame of candidates) {
    if (frame < 0 || frame >= duration) continue
    const opacity = animateStateAt(probe, frame).opacity ?? 1
    if (opacity > 0) return
  }
  errors.push(
    `${at}${id} 的 animate 使整层永久不可见：opacity 维度在轨内 ${duration} 帧全程读到 0 —— 该轨渲染出来是空白。`
    + '常见成因：淡入段被写到轨尾（startFrame + durationInFrames 越过轨长），唯一命中帧的 progress 恒为 0',
  )
}

/** 一个 animate 段的轨内起始帧（缺省 0）。 */
function animateSegmentStart(item: { startFrame?: unknown }): number {
  const raw = item.startFrame
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return 0
  return Math.floor(raw)
}

/** 一个 animate 段的时长（缺省 = 整轨长，与 `animateProgressAt` 同口径）。 */
function animateSegmentDuration(item: { durationInFrames?: unknown }, trackDuration: number): number {
  const raw = item.durationInFrames
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return trackDuration
  return Math.floor(raw)
}

/**
 * `exit.to.opacity > 0` 时退场会把内容救回来 ⇒ ③ 不适用（不多报）。
 *
 * `exit` 只产出 `exit.to` 里声明过的维度；声明 `opacity: 0` 反而是"退场时更透明"，
 * 救不回可见性，所以只有 **> 0** 才算"能救"。
 */
function exitCanRescueOpacity(track: Record<string, unknown>): boolean {
  const exit = track.exit
  if (!isRecord(exit)) return false
  const to = exit.to
  if (!isRecord(to)) return false
  const opacity = to.opacity
  return typeof opacity === 'number' && Number.isFinite(opacity) && opacity > 0
}

// ─────────────── ≥95% 对齐 S1-B（2026-11-11）· `group` 3D 容器 ───────────────

/** 子轨类型白名单（transition / caption / audioViz / 嵌套 group 不收 —— 理由见 GroupTrack 注释）。 */
// REQ-038 RQ-22：聚合原语同样可进容器（深遍历/物化/asset-check 已同权处理）。
export const GROUP_CHILD_TYPES = new Set<string>(['video', 'image', 'textCard', 'shape', 'chart', 'callout',
  'logoWall', 'assetGrid', 'chipRow', 'codePanel', 'ticker', 'dotWave'])
/** 子轨条数上限（62 卡墙 + 余量；防一份 manifest 塞几百条把容器渲染压垮）。 */
export const GROUP_MAX_CHILDREN = 96
/**
 * 容器 3D 角度上限（度）。**#14 D 格实测硬边界**：rotateY≈−38° 配 perspective(1200px)
 * 时整块**静默消失**（预合成矩形算不出，不报错、不留痕）⇒ 30° 是「最坏情况也不至于
 * 判死」的保守值，与 `MIN_PERSPECTIVE` 同一出处（能力基准，不是审美值）。
 */
export const GROUP_MAX_ANGLE_DEG = 30

/** 从 transform 与 animate 各段（from/to）里收集容器声明的 3D 角度（rotateX/rotateY）。 */
function collect3dAngles(record: Record<string, unknown>): number[] {
  const angles: number[] = []
  const read = (state: unknown): void => {
    if (!isRecord(state)) return
    for (const key of ['rotateX', 'rotateY'] as const) {
      const value = state[key]
      if (typeof value === 'number' && Number.isFinite(value)) angles.push(Math.abs(value))
    }
  }
  if (isRecord(record.transform)) read(record.transform)
  const raw = record.animate
  for (const seg of Array.isArray(raw) ? raw : [raw]) {
    if (!isRecord(seg)) continue
    read(seg.from)
    read(seg.to)
  }
  return angles
}

/** 子轨是否声明了任何 3D 维度（transform 或 animate 段）。 */
function childDeclares3d(record: Record<string, unknown>): boolean {
  const has = (state: unknown): boolean =>
    isRecord(state) && ['rotateX', 'rotateY', 'z', 'perspective'].some((key) => state[key] !== undefined)
  if (has(record.transform)) return true
  const raw = record.animate
  return (Array.isArray(raw) ? raw : [raw]).some(
    (seg) => isRecord(seg) && (has(seg.from) || has(seg.to)),
  )
}

/** 子轨是否声明了 anchor（锚定在 animate 段 / draw / colorShift **内部**，不在轨顶层）。 */
function childDeclaresAnchor(record: Record<string, unknown>): boolean {
  const has = (state: unknown): boolean => isRecord(state) && state.anchor !== undefined
  const raw = record.animate
  if ((Array.isArray(raw) ? raw : [raw]).some((seg) => isRecord(seg) && has(seg))) return true
  return has(record.draw) || has(record.colorShift)
}

/**
 * `group` 容器预检（manifest.ts 主循环**之后**的第二趟扫调用）：
 * children 形状 / 子轨准入（类型白名单、禁 anchor、禁 startAfter、禁嵌套）/ 子轨 id
 * 全 manifest 唯一（与顶层 kindById 互查）/ 容器角度 ≤30° / 子轨越组窗口告警。
 *
 * 逐条子轨的**完整**校验（src 同源 / variant / chart / callout / 契约外字段）由
 * manifest.ts 把 children 合成一份临时 manifest 复用 `validateManifest` 完成 ——
 * 不在这里复写一遍（两份口径必然漂移）。
 *
 * @param kindById 顶层轨 id → type（主循环收齐后传入；子轨 id 不进它 ⇒ transition
 *   引用子轨 id 自然报「不存在」，不用特判）
 * @param childIds 跨 group 累计的子轨 id 集合（调用方持有，多条 group 互查）
 */
export function validateGroupPrecheck(
  track: Record<string, unknown>,
  at: string,
  kindById: ReadonlyMap<string, string>,
  childIds: Set<string>,
  errors: string[],
  warnings: string[],
): void {
  // 容器角度：#14 D 格「静默消失」必须在契约层拦住（error，不是 warning —— 消失无痕）。
  for (const angle of collect3dAngles(track)) {
    if (angle > GROUP_MAX_ANGLE_DEG) {
      errors.push(
        `${at} 容器 3D 角度 |${angle}°| 超过上限 ${GROUP_MAX_ANGLE_DEG}° —— `
        + '实测 ≈−38° 配 perspective(1200px) 时整块会在渲染器里静默消失（不报错不留痕）；'
        + '需要更陡的墙面请缩角度或加 perspective（≥200px）',
      )
    }
  }
  if (track.box !== undefined) {
    warnings.push(`${at} 的 box 不生效（group 只做容器 3D 变换；子轨坐标就是画布绝对百分比，不需要容器区域）`)
  }

  const children = track.children
  if (!Array.isArray(children) || children.length === 0) {
    errors.push(`${at}.children 必须是非空数组（容器里至少一条子轨，否则这条轨渲染出来是空的）`)
    return
  }
  if (children.length > GROUP_MAX_CHILDREN) {
    errors.push(`${at}.children 最多 ${GROUP_MAX_CHILDREN} 条（当前 ${children.length} 条）`)
  }
  const groupDuration = typeof track.durationInFrames === 'number' && Number.isFinite(track.durationInFrames)
    ? track.durationInFrames
    : undefined

  children.forEach((child, index) => {
    const childAt = `${at}.children[${index}]`
    if (!isRecord(child)) {
      errors.push(`${childAt} 必须是对象`)
      return
    }
    const id = child.id
    if (!isNonEmptyString(id)) {
      errors.push(`${childAt}.id 必须是非空字符串`)
    } else if (childIds.has(id) || kindById.has(id)) {
      errors.push(`${childAt}.id 重复（${id}）：子轨 id 与顶层轨 / 其它 group 子轨共用一套命名空间，必须全 manifest 唯一`)
    } else {
      childIds.add(id)
    }
    const type = child.type
    if (!isNonEmptyString(type) || !GROUP_CHILD_TYPES.has(type)) {
      errors.push(
        `${childAt}.type 非法（${String(type)}）—— 子轨白名单：${[...GROUP_CHILD_TYPES].join(' / ')}`
        + `（transition / caption / audioViz / group 不收：容器内转场窗口无法对齐、词级字幕与闪避是全片语义）`,
      )
    }
    if (childDeclaresAnchor(child)) {
      errors.push(`${childAt} 不支持 anchor（锚定是全片语义；子轨时间相对组起点，锚不到顶层 caption）`)
    }
    if (child.startAfter !== undefined) {
      errors.push(`${childAt} 不支持 startAfter（子轨时间相对组起点，请写数字 startFrame）`)
    }
    // 子轨 3D：preserve-3d 不被 web-renderer 支持（#12 B/C 实证），容器内再转是未知像素行为。
    if (childDeclares3d(child)) {
      warnings.push(`${childAt} 声明了 3D 维度 —— 容器内子轨的 3D 不生效（transform-style: preserve-3d 不被渲染器支持）；3D 只声明在 group 容器上`)
    }
    // 子轨越组窗口：被容器自然裁掉（warning —— 「卡片比墙晚出现」可能是刻意设计）。
    const start = child.startFrame
    const duration = child.durationInFrames
    if (
      groupDuration !== undefined &&
      typeof start === 'number' && Number.isFinite(start) &&
      typeof duration === 'number' && Number.isFinite(duration)
    ) {
      const end = start + duration
      if (end > groupDuration) {
        warnings.push(`${childAt} 结束帧 ${end} 超出所属 group 窗口 ${groupDuration} 帧，超出部分被容器裁掉`)
      }
    }
  })
}
