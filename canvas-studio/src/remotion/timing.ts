/**
 * REQ-034（Remotion 集成）· B2 时序契约：把组件里的「什么时候出现 / 淡入淡出 /
 * 字幕排布 / 素材时长核对」全部抽成**纯函数**，组件只做布局（devdoc §12.3）。
 *
 * 这样做的理由（§0 R4）：官方没有 `@remotion/test-renderer`，组件行为无法用现有
 * `node --test` 断言；把时序抽出来后，边界与结算都能在 Node 里直接测。
 * 本文件**零 Remotion 依赖**，两条渲染路线通用。
 */

import type {
  Animate,
  AnimateEasing,
  BaseTrack,
  ColorShift,
  CompositionManifest,
  ManifestLook,
  ShapeTrack,
  SpringConfig,
  TrackFx,
  VisualState,
} from './manifest.js'
import { flattenTracksAbsolute, mapTracksDeep } from './group-children.js'

/** 轨道在给定绝对帧下的局部帧（`frame - startFrame`，可为负 / 超界）。 */
export function trackLocalFrame(track: Pick<BaseTrack, 'startFrame'>, frame: number): number {
  return frame - track.startFrame
}

/**
 * 轨道在给定绝对帧下是否存活（半开区间 `[startFrame, startFrame + durationInFrames)`）。
 *
 * 与 §7.4 组件草图里 `local < 0 || local > durationInFrames` 的写法**有意不同**：
 * 草图的 `>` 会把轨道末帧之后的 1 帧也算进来（`local === durationInFrames` 时仍渲染），
 * 与该轨在转场/重叠窗口里使用的半开区间口径不一致。此处统一为半开区间，多轨叠放与
 * 转场计算才有唯一真值。见 §0.3（R19）。
 */
export function isTrackActive(track: Pick<BaseTrack, 'startFrame' | 'durationInFrames'>, frame: number): boolean {
  if (frame < track.startFrame) return false
  return frame < track.startFrame + track.durationInFrames
}

/** 缺省首尾淡入淡出帧数（CV-334 起可由 `track.fadeFrames` 覆盖；`0` = 硬切）。 */
export const DEFAULT_FADE_FRAMES = 6

/**
 * 轨道淡入淡出透明度（0–1），端点 clamp。前 `fadeFrames` 帧淡入、后 `fadeFrames` 帧淡出。
 * 时长不足两个淡入周期时自动折半，避免淡入淡出重叠成一整段半透明。
 */
export function fadeOpacity(
  localFrame: number,
  durationInFrames: number,
  fadeFrames: number = DEFAULT_FADE_FRAMES,
): number {
  if (durationInFrames <= 0) return 0
  const fade = Math.max(0, Math.min(fadeFrames, Math.floor(durationInFrames / 2)))
  if (fade === 0) return localFrame >= 0 && localFrame < durationInFrames ? 1 : 0
  const end = durationInFrames - fade
  if (localFrame <= 0) return 0
  if (localFrame >= durationInFrames) return 0
  if (localFrame < fade) return localFrame / fade
  if (localFrame >= end) return (durationInFrames - localFrame) / fade
  return 1
}

/** 无旁白时的字幕估算速率（4 字/秒；沿用 `voiceover-writing` 现行惯例，§10.3）。 */export const SUBTITLE_FALLBACK_SEC_PER_CHAR = 0.25

/** 句间默认呼吸间隔（秒）；从总时长内扣，不额外拉长（§10.3）。 */
export const SUBTITLE_BREATH_SEC = 0.15

/** 一条字幕卡的时序（帧 + 秒双口径，便于 SKILL 预览表展示）。 */
export interface SubtitleCue {
  text: string
  /** 起始绝对帧（`floor(startSec × fps)`）。 */
  startFrame: number
  /**
   * **屏上**持续帧数（正整数）：从本句开始到**下一句开始**为止（末句到总帧）。
   *
   * ⚠️ 不等于该句的语音时长 —— 句间呼吸间隔算在**前一句**的屏上时长里，这样相邻字幕卡
   * 首尾相接、不留空白（见 `deriveSubtitleTiming` 第 3 条的成因说明）。
   */
  durationInFrames: number
  /** 取整前的起始秒（`startFrame = floor(startSec × fps)`）。 */
  startSec: number
  /** 该句语音的结束帧（未做「延伸到下一句」处理），供预览表核对句长与展示时长是否匹配。 */
  speechEndFrame: number
}

export interface SubtitleTimingInput {
  /** 分句文本（空串会被忽略）。 */
  sentences: readonly string[]
  fps: number
  /** `probeMediaDuration` 实测的旁白总时长（秒）；缺省走 4 字/秒估算。 */
  voiceOverDurationSec?: number
  /** 句间呼吸间隔（秒），默认 `SUBTITLE_BREATH_SEC`。 */
  breathSec?: number
}

export interface SubtitleTimingResult {
  cues: SubtitleCue[]
  /** 字幕总帧（末句 endFrame）。 */
  totalFrames: number
  /** 是否走了 4 字/秒估算（无实测旁白）。 */
  estimated: boolean
  warnings: string[]
}

/** 按码点计数（CJK 安全）：`[...s].length`，而非 `s.length`。 */
function codePointLength(text: string): number {
  return [...text].length
}

/**
 * 句级字幕时序派生（§10.3 MVP 定稿，纯函数）：
 * 1. 有实测旁白总时长 `T` → 按**字数占比**分配；无 → `T = 总字数 × 0.25s` 估算；
 * 2. 句间呼吸间隔从 `T` 内扣（`内容时长 = T - (n-1) × breath`），不额外拉长；
 * 3. `startFrame = floor(累计秒 × fps)`；**末句 `endFrame` 强对齐 `round(T × fps)`**，吸收舍入误差；
 * 4. 实测时若「末句自然结束帧」与旁白总帧偏差 > 0.5s → 记 warning（不阻断）。
 *
 * ⚠️ 5（2026-10-16 补）：`durationInFrames` 是**屏上**时长 —— 每句延伸到**下一句开始**
 * （末句到总帧），句间不留空白。成因：呼吸间隔 + 每卡自带 6 帧淡入淡出叠加后，接缝处
 * 前后两卡的不透明度会同时落到 0（实测第 129 帧 = 0.00）⇒ 每句交界闪一次背景。屏上时长
 * 首尾相接 + 字幕卡不做首尾淡入淡出（见 `components/TextCard.tsx`）两条一起才是零闪。
 */
export function deriveSubtitleTiming(input: SubtitleTimingInput): SubtitleTimingResult {
  const warnings: string[] = []
  const fps = input.fps
  const sentences = input.sentences.map((s) => s.trim()).filter((s) => s.length > 0)
  if (sentences.length === 0 || !Number.isFinite(fps) || fps <= 0) {
    return { cues: [], totalFrames: 0, estimated: false, warnings }
  }

  const weights = sentences.map(codePointLength)
  const totalWeight = weights.reduce((sum, w) => sum + w, 0)
  const measured = typeof input.voiceOverDurationSec === 'number' &&
    Number.isFinite(input.voiceOverDurationSec) && input.voiceOverDurationSec > 0
  const estimated = !measured
  const totalSec = measured ? (input.voiceOverDurationSec as number) : totalWeight * SUBTITLE_FALLBACK_SEC_PER_CHAR

  const breathSec = Math.max(0, input.breathSec ?? SUBTITLE_BREATH_SEC)
  const gapTotal = breathSec * (sentences.length - 1)
  // 呼吸间隔不能吃掉整段时长；吃不消时退化为无间隔，保证内容时长 > 0。
  const effectiveBreath = gapTotal < totalSec ? breathSec : 0
  const contentSec = totalSec - effectiveBreath * (sentences.length - 1)

  const totalFrames = Math.round(totalSec * fps)
  const startFrames: number[] = []
  const startSecs: number[] = []
  const speechEndFrames: number[] = []
  let cursorSec = 0
  for (let i = 0; i < sentences.length; i += 1) {
    const startFrame = Math.floor(cursorSec * fps)
    const sentenceSec = contentSec * ((weights[i] as number) / totalWeight)
    const isLast = i === sentences.length - 1
    startFrames.push(startFrame)
    startSecs.push(cursorSec)
    // 末句的自然结束帧仍按比例算，**不**直接取 totalFrames —— 否则第 4 条的偏差断言
    // 恒等于 0（自己跟自己比），是一条永远不会响的守卫（2026-10-16 修）。
    speechEndFrames.push(Math.max(startFrame + 1, Math.ceil((cursorSec + sentenceSec) * fps)))
    cursorSec += sentenceSec + effectiveBreath
    if (isLast) speechEndFrames[i] = Math.min(speechEndFrames[i] as number, totalFrames)
  }

  const cues: SubtitleCue[] = sentences.map((text, i) => {
    const startFrame = startFrames[i] as number
    const onScreenEnd = i === sentences.length - 1 ? totalFrames : (startFrames[i + 1] as number)
    return {
      text,
      startFrame,
      durationInFrames: Math.max(1, onScreenEnd - startFrame),
      startSec: startSecs[i] as number,
      speechEndFrame: speechEndFrames[i] as number,
    }
  })

  const naturalEndFrame = speechEndFrames[speechEndFrames.length - 1] as number
  if (measured && Math.abs(naturalEndFrame - totalFrames) > 0.5 * fps) {
    warnings.push(`字幕末帧与旁白总帧偏差超过 0.5s（已由末句吸收舍入误差对齐）`)
  }

  return { cues, totalFrames, estimated, warnings }
}

/** 单条 video 轨「声明时长 vs 真值」核对结论（§10.4）。 */
export interface VideoDurationCheck {
  /** 核后采用的帧数（偏差超阈值时已按真值修正）。 */
  frames: number
  /** 声明帧折算秒与真值秒的绝对偏差（秒）。 */
  driftSec: number
  /** 是否已按真值修正。 */
  corrected: boolean
  warning?: string
}

/** §4.5 / §10.4 的 video 轨时长核对阈值。 */
export const VIDEO_DURATION_DRIFT_TOLERANCE_SEC = 0.5

/**
 * 核对单条 video 轨的声明时长与真值（§10.4）：**声明超过素材可用长度** → warning 并
 * 缩短到可用长度；声明在可用长度内则原样保留（**绝不拉长**）。
 *
 * 2026-10-26 语义修正（布局压测实证）：旧实现拿「声明 vs 素材总长」双向对账，偏差
 * 超 0.5s 就把轨长改写成素材总长 —— 两个场景被误伤：
 * 1. **有意取子片段**（12s 素材只用前 3s）：轨被拉回 12s，后续轨道全被顶位；
 * 2. **`trimBeforeFrames` 分段续播**（同源素材切多段做「窗口→全屏→回窗口」）：
 *    每段声明都远小于素材总长，全部被拉满，分段时序瓦解。
 * 修正后的唯一职责 = 保证**播放到 declared 帧时素材还有货**（真值保护），即只在
 * `declared > available` 时向下修；「素材比声明长」是合法的子片段用法，不是错误。
 *
 * 可用长度 = `round(realDurationSec * fps) - trimBeforeFrames`（trim 语义：从素材
 * 第 T 帧起播）。真值不可用（非有限 / ≤0）时原样返回，不臆造。真值来自
 * `list_shots`（`probeMediaInfo`）。
 */
export function reconcileVideoDuration(
  declaredFrames: number,
  realDurationSec: number | undefined,
  fps: number,
  trimBeforeFrames = 0,
): VideoDurationCheck {
  if (
    realDurationSec === undefined || !Number.isFinite(realDurationSec) || realDurationSec <= 0 ||
    !Number.isFinite(fps) || fps <= 0 || !Number.isFinite(declaredFrames)
  ) {
    return { frames: declaredFrames, driftSec: 0, corrected: false }
  }
  const trim = Number.isFinite(trimBeforeFrames) && trimBeforeFrames > 0 ? Math.round(trimBeforeFrames) : 0
  const availableFrames = Math.round(realDurationSec * fps) - trim
  if (availableFrames <= 0) {
    // trim 点已越过素材末尾（或真值为零段）：无从修正，保持声明并显式告警。
    return {
      frames: declaredFrames, driftSec: 0, corrected: false,
      warning: `video 轨素材真值 ${realDurationSec.toFixed(2)}s${trim > 0 ? ` 减去 trimBefore ${trim} 帧后可用长度 ≤ 0` : ' 为 0'}，无法核对时长（请检查素材或 trimBeforeFrames）`,
    }
  }
  if (declaredFrames <= availableFrames) {
    // 声明在可用长度内：合法（含子片段 / trim 分段），一律不动。
    return { frames: declaredFrames, driftSec: 0, corrected: false }
  }
  const driftSec = (declaredFrames - availableFrames) / fps
  return {
    frames: availableFrames,
    driftSec,
    corrected: true,
    warning: `video 轨声明 ${declaredFrames} 帧超出素材可用长度${trim > 0 ? `（真值 ${realDurationSec.toFixed(2)}s − trimBefore ${trim} 帧）` : `（真值 ${realDurationSec.toFixed(2)}s）`}，已缩短为 ${availableFrames} 帧`,
  }
}

/**
 * 对整份 Manifest 的所有 video 轨做时长核对，返回修正后的轨道副本与聚合 warning。
 * `realDurations` 以素材 `src` 为键（宿主用 `probeMediaInfo` 探得真值后传入）。
 * 每条轨的 `trimBeforeFrames` 计入可用长度（见 `reconcileVideoDuration`）。
 */
export function reconcileManifestVideoDurations(
  manifest: CompositionManifest,
  realDurations: Readonly<Record<string, number>>,
  fps: number,
): { tracks: CompositionManifest['tracks']; warnings: string[] } {
  const warnings: string[] = []
  // S1-B：容器子轨的 video 同样按真值回核（漏子轨 = 组内素材时长声明错的盲区）。
  const tracks = mapTracksDeep(manifest.tracks, (track) => {
    if (track.type !== 'video') return track
    const check = reconcileVideoDuration(
      track.durationInFrames, realDurations[track.src], fps, track.trimBeforeFrames ?? 0,
    )
    if (check.warning !== undefined) warnings.push(check.warning)
    if (!check.corrected) return track
    return { ...track, durationInFrames: check.frames }
  })
  return { tracks, warnings }
}

/**
 * 转场效果（与 `TransitionTrack.effect` 同域）。
 *
 * 二期 A4 新增四种，全部**按帧求值**（`clipPath` / `maskImage` / `scaleXPercent`），
 * 不用 CSS transition —— 逐帧截图走真实时钟，CSS 过渡会让同一份 manifest 渲两次不同。
 */
export type TransitionEffect =
  | 'fade' | 'slide' | 'zoom' | 'dissolve'
  | 'wipeLeft' | 'wipeRight' | 'clock' | 'flipX'
  // 能力基准 #09（2026-10-30）：无 WebGL 近似转场 —— 全部 transform+filter 白名单内。
  | 'zoomBlur' | 'linearBlur' | 'crossWarp'

/** 一条转场相对某个轨道的角色：该轨是转场的 `from`（淡出）还是 `to`（淡入）。 */
export interface TrackTransitionWindow {
  role: 'from' | 'to'
  effect: TransitionEffect
  /** 转场窗口起始绝对帧。 */
  startFrame: number
  /** 转场窗口时长（帧）。 */
  durationInFrames: number
  /** 三期 W2-6：缓动（缺省 `linear` —— 与今天完全一致）。 */
  easing?: AnimateEasing
  /** 三期 W2-6：软化边缘（0–1；只对 wipe 生效）。 */
  softness?: number
  /** 三期 W2-6：方向（只对 slide / wipe 生效）。 */
  direction?: 'left' | 'right' | 'up' | 'down'
}

/** 轨道在转场窗口内的可见性覆盖（乘性合成，默认全可见 / 无位移 / 无缩放）。 */
export interface TrackTransitionOverride {
  opacity: number
  /** 水平位移（占画布宽度百分比），`slide` 用。 */
  translateXPercent: number
  /** 三期 W2-6：垂直位移（占画布高度百分比），`slide` 的上下方向用。 */
  translateYPercent: number
  scale: number
  /** `wipeLeft` / `wipeRight` 的硬边裁切（空串 = 不裁）；`clock` 的扇形扫描也走这里。 */
  clipPath: string
  /** 软边 wipe 的渐变遮罩（空串 = 不遮）。只认 linear-gradient —— web-renderer 的
   *  parseMaskImage 不读 radial/conic（能力基准 #09 T07 实测：conic 被整字段无视），
   *  其它 mask 一律别往这放。 */
  maskImage: string
  /** `flipX` 的水平压扁（1 = 不压）。**有意**用 2D 压扁做翻面，不是「渲染器不支持 3D」——
   *  #12（2026-11-11）已证 `transform: perspective(1200px) rotateY()` 能真出透视。
   *  旧注释把 #09 T09 的观感归因成「perspective 不被读」，实际成因是**父层 CSS `perspective`
   *  属性被渲染器整个丢掉**（`TransformStyle` 只 pick transform/rotate/scale/transformOrigin；
   *  A/D 两格真梯形、B/C 两格纯压扁，见 `manifest-transform.ts` 的 perspective 注释）。
   *  转场仍走 2D 压扁：翻面不需要透视，逐帧 3D 预合成纯属浪费（#12：14→77ms/帧）。 */
  scaleXPercent: number
  /** `zoomBlur` / `linearBlur` / `crossWarp` 的运动模糊（空串 = 无）。多窗口叠加时
   *  **后写覆盖**（与 clipPath / maskImage 同口径）—— blur 没有乘性合成，别在同帧叠两个
   *  blur 类转场窗口。 */
  filter: string
}

/** 收起一个轨道的全部转场窗口（来自 manifest 的 `transition` 轨）。 */
export function trackTransitionWindows(manifest: CompositionManifest, trackId: string): TrackTransitionWindow[] {
  const windows: TrackTransitionWindow[] = []
  for (const track of manifest.tracks) {
    if (track.type !== 'transition') continue
    const base = {
      effect: track.effect,
      startFrame: track.startFrame,
      durationInFrames: track.durationInFrames,
      ...(track.easing !== undefined ? { easing: track.easing } : {}),
      ...(track.softness !== undefined ? { softness: track.softness } : {}),
      ...(track.direction !== undefined ? { direction: track.direction } : {}),
    }
    if (track.fromTrackId === trackId) windows.push({ role: 'from', ...base })
    if (track.toTrackId === trackId) windows.push({ role: 'to', ...base })
  }
  return windows
}

/**
 * `clock` 的扇形裁切（clip-path polygon）：12 点方向起、顺时针扫过 `[startDeg, endDeg]`，
 * 半径 150% 盖住画布四角（对角线半长 ≈70.7%）。不用 conic-gradient mask ——
 * web-renderer 的 parseMaskImage 只认 linear-gradient/url，conic 被整字段无视会让转场
 * 退化成整层突现（能力基准 #09 T07 实测）；polygon 在白名单内，#09 T08 已证像素级可用。
 */
function clockFanPolygon(startDeg: number, endDeg: number): string {
  const steps = Math.max(2, Math.ceil((endDeg - startDeg) / 10))
  const pts = ['50% 50%']
  for (let i = 0; i <= steps; i += 1) {
    const deg = startDeg + ((endDeg - startDeg) * i) / steps
    const rad = ((deg - 90) * Math.PI) / 180
    pts.push(`${(50 + 150 * Math.cos(rad)).toFixed(2)}% ${(50 + 150 * Math.sin(rad)).toFixed(2)}%`)
  }
  return `polygon(${pts.join(', ')})`
}

/**
 * 给定绝对帧与轨道的转场窗口，算出可见性覆盖（纯函数，组件只消费）。
 * - `fade` / `dissolve`：只改 opacity（`to` 由 0→1，`from` 由 1→0）；
 * - `slide`：opacity 同上，并叠加 12% 画布宽的水平位移（`to` 从右入、`from` 向左出）；
 * - `zoom`：opacity 同上，并叠加轻微缩放（`to` 0.92→1，`from` 1→0.96）；
 * - `wipeLeft` / `wipeRight`（A4）：硬边推进，用 `clipPath: inset(...)`，opacity 保持 1
 *   （遮罩本身就是遮挡，再乘 opacity 会出现"半透明条带"）；
 * - `clock`（A4）：clip-path polygon 扇形从 12 点方向扫描（原 conic-gradient mask 在
 *   web-renderer 被整字段无视 ⇒ 整层突现），`to` 逐步揭开、`from` 逐步遮住；
 * - `flipX`（A4）：2D 压扁翻面（`to` scaleX 0→1、`from` 1→0）。原实现是 rotateY+perspective，
 *   当时的归因是「web-renderer 不读 perspective()」（能力基准 #09 T09）；**该归因已被 #12 推翻**
 *   （2026-11-11：元素自带 `perspective(1200px)` 真出梯形透视，父层 `perspective` 属性才被丢）。
 *   仍保留 2D 压扁，但这是**成本选择而非能力缺失**：压到 0 的瞬间换面，无重影、无需压 opacity，
 *   且不必让整段转场走 3D 预合成。
 * - `zoomBlur` / `linearBlur` / `crossWarp`（能力基准 #09 收口，2026-10-31）：无 WebGL
 *   近似转场，全部 transform + `filter: blur` 白名单内（#09 T10–T12 像素实证）。
 *   参数取基准实测值（blur 24/20/16px 上限）；`filter` 多窗口后写覆盖。
 * 窗口外不参与；多个窗口乘性叠加；opacity clamp 到 [0,1]。
 */
export function transitionOverride(
  frame: number,
  windows: readonly TrackTransitionWindow[],
): TrackTransitionOverride {
  let opacity = 1
  let translateXPercent = 0
  let translateYPercent = 0
  let scale = 1
  let clipPath = ''
  let maskImage = ''
  let scaleXPercent = 1
  let filter = ''
  for (const window of windows) {
    if (window.durationInFrames <= 0) continue
    if (frame < window.startFrame || frame >= window.startFrame + window.durationInFrames) continue
    const raw = (frame - window.startFrame) / window.durationInFrames
    // 三期 W2-6：缺省 `linear` ⇒ 老 manifest 的推进曲线一字不变。
    const progress = window.easing === undefined ? raw : easingFunctionFor(window.easing, undefined)(clamp01(raw))
    const incoming = window.role === 'to'
    const softness = Math.max(0, Math.min(1, window.softness ?? 0))
    if (window.effect === 'slide') {
      const direction = window.direction ?? 'right'
      const distance = 12
      const offset = (incoming ? 1 - progress : -(1 - progress)) * distance
      if (direction === 'up' || direction === 'down') {
        translateYPercent += direction === 'down' ? offset : -offset
      } else {
        translateXPercent += direction === 'left' ? -offset : offset
      }
      opacity *= incoming ? progress : 1 - progress
    } else if (window.effect === 'zoom') {
      scale *= incoming ? 0.92 + 0.08 * progress : 1 - 0.04 * (1 - progress)
      opacity *= incoming ? progress : 1 - progress
    } else if (window.effect === 'wipeLeft' || window.effect === 'wipeRight') {
      // 三期 W2-6：方向可覆盖（缺省沿用老语义：wipeLeft 从左侧推进、wipeRight 从右侧推进）；
      // `softness > 0` 时改用渐变遮罩做软边，`0` 保持原来的硬边 `clipPath`（老像素不变）。
      const dir = window.direction ?? (window.effect === 'wipeLeft' ? 'right' : 'left')
      if (softness <= 0) {
        const remain = (1 - progress) * 100
        if (dir === 'right') clipPath = incoming ? `inset(0 ${remain.toFixed(3)}% 0 0)` : `inset(0 0 0 ${remain.toFixed(3)}%)`
        else if (dir === 'left') clipPath = incoming ? `inset(0 0 0 ${remain.toFixed(3)}%)` : `inset(0 ${remain.toFixed(3)}% 0 0)`
        else if (dir === 'down') clipPath = incoming ? `inset(0 0 ${remain.toFixed(3)}% 0)` : `inset(${remain.toFixed(3)}% 0 0 0)`
        else clipPath = incoming ? `inset(${remain.toFixed(3)}% 0 0 0)` : `inset(0 0 ${remain.toFixed(3)}% 0)`
      } else {
        // 过渡带宽度（百分比）：`softness` 越大越柔，上限 28%（再宽就成了"糊"）。
        const edge = Math.max(0.5, softness * 28)
        const front = progress * 100
        const solid = Math.max(0, front - edge / 2)
        const clear = Math.min(100, front + edge / 2)
        const axis =
          dir === 'right' ? 'to right'
            : dir === 'left' ? 'to left'
              : dir === 'down' ? 'to bottom' : 'to top'
        const reveal = `linear-gradient(${axis}, #000 ${solid.toFixed(2)}%, transparent ${clear.toFixed(2)}%)`
        const hide = `linear-gradient(${axis}, transparent ${solid.toFixed(2)}%, #000 ${clear.toFixed(2)}%)`
        maskImage = incoming ? reveal : hide
      }
    } else if (window.effect === 'clock') {
      const sweep = progress * 360
      if (incoming) {
        clipPath = clockFanPolygon(0, sweep)
      } else if (sweep <= 0) {
        clipPath = '' // 还没开始吃 ⇒ 全圆可见，等于不裁（保持恒等快路径可用）
      } else {
        clipPath = clockFanPolygon(sweep, 360)
      }
    } else if (window.effect === 'flipX') {
      // 压扁翻面：前半程 outgoing 1→0，后半程 incoming 0→1，压到 0 的瞬间换面。
      scaleXPercent *= incoming ? Math.sin(progress * (Math.PI / 2)) : Math.cos(progress * (Math.PI / 2))
    } else if (window.effect === 'zoomBlur') {
      // 径向模糊推近（近似 webgl-transition 的 zoomBlur）：A 放大糊出、B 从大到小糊入。
      if (incoming) {
        scale *= 1.35 - 0.35 * progress
        filter = `blur(${((1 - progress) * 24).toFixed(2)}px)`
        opacity *= progress
      } else {
        scale *= 1 + 0.35 * progress
        filter = `blur(${(progress * 24).toFixed(2)}px)`
        opacity *= 1 - progress
      }
    } else if (window.effect === 'linearBlur') {
      // 方向模糊横移：A 向左糊出、B 从右糊入（方向固定 —— 需要其它方向用 slide 的 direction）。
      if (incoming) {
        translateXPercent += (1 - progress) * 30
        filter = `blur(${((1 - progress) * 20).toFixed(2)}px)`
        opacity *= progress
      } else {
        translateXPercent += -30 * progress
        filter = `blur(${(progress * 20).toFixed(2)}px)`
        opacity *= 1 - progress
      }
    } else if (window.effect === 'crossWarp') {
      // 水平挤压交换：A 压扁糊出、B 从压扁展开（画面中线对折的 warp 观感）。
      if (incoming) {
        scaleXPercent *= Math.max(0.08, progress)
        filter = `blur(${((1 - progress) * 16).toFixed(2)}px)`
        opacity *= progress
      } else {
        scaleXPercent *= Math.max(0.08, 1 - progress)
        filter = `blur(${(progress * 16).toFixed(2)}px)`
        opacity *= 1 - progress
      }
    } else {
      opacity *= incoming ? progress : 1 - progress
    }
  }
  return {
    opacity: Math.max(0, Math.min(1, opacity)),
    translateXPercent,
    translateYPercent,
    scale,
    clipPath,
    maskImage,
    scaleXPercent,
    filter,
  }
}

// ─────────────────── CV-334 · 帧级动画插值（纯函数，组件只消费） ───────────────────
//
// 为什么插值**必须**留在这里、不能写进组件：
// 1. 本文件零 Remotion 依赖 ⇒ Host 侧能算（`scripts/probe-*.mjs` 可复现）、`node --test`
//    能覆盖；写进组件就只剩"眼睛看"这一种验证手段（本仓已明确视觉不在自动覆盖内）。
// 2. 每个组件各写一份 => 必然出现"加了字段但某个组件忘了读" —— 这正是 `Transform`
//    此前只被 `VideoClip` 消费的病根。
// 3. **严禁**用 CSS `transition` / `@keyframes` 代替：Remotion 逐帧截图走**真实时钟**，
//    第 47 帧拍到的位置取决于机器快慢 ⇒ 同一份 manifest 渲两次结果不一样。

/** 缓动函数（端点收敛：`f(0)=0`、`f(1)=1`，`backOut` / `spring` 允许中途过冲）。 */
export type EasingFunction = (t: number) => number

/**
 * 三期 W2-2：阻尼谐振子闭式解（纯函数，零 Remotion 依赖）。
 *
 * 为什么不用 `remotion` 的 `spring()`：`timing.ts` 必须零 Remotion 依赖（Host 可算 +
 * `node --test` 可覆盖）。这里的解析解与官方数值积分在 20 组参数下误差 < 1e-3
 * （parity 断言在测试里做，产品代码不引 remotion）。
 *
 * 归一化：把「settle 时间」映射到 `t=1`（`T = ln(1000) / (ζω₀)`），于是 `f` 与其它缓动
 * 同域：输入输出都是 0–1 的比例，组件无需知道物理参数。
 */
export function springEasing(t: number, config: SpringConfig = {}): number {
  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t
  if (clamped === 0) return 0
  if (clamped === 1) return 1
  const stiffness = positiveOr(config.stiffness, 170)
  // 缺省阻尼 18 ⇒ ζ = 18 / (2·√170) ≈ 0.69，过冲约 5%。
  // 为什么不是 26：ζ ≈ 0.997 是「准临界阻尼」，几乎零过冲 —— 那就退化成一条普通的
  // easeOut 曲线，spring 唯一的价值（落位时的「重量感」）消失了。
  const damping = positiveOr(config.damping, 18)
  const mass = positiveOr(config.mass, 1)
  const omega0 = Math.sqrt(stiffness / mass)
  const zeta = damping / (2 * Math.sqrt(stiffness * mass))
  if (!Number.isFinite(omega0) || omega0 <= 0) return clamped
  // settle 时间：包络衰减到 0.1%（ln 1000 ≈ 6.9078）。
  const settleSec = Math.log(1000) / Math.max(1e-6, zeta * omega0)
  const time = clamped * settleSec
  const envelope = Math.exp(-zeta * omega0 * time)
  if (zeta < 1 - 1e-6) {
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta)
    const x = 1 - envelope * (Math.cos(omegaD * time) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * time))
    return x
  }
  if (zeta > 1 + 1e-6) {
    const omegaD = omega0 * Math.sqrt(zeta * zeta - 1)
    const x = 1 - envelope * (Math.cosh(omegaD * time) + ((zeta * omega0) / omegaD) * Math.sinh(omegaD * time))
    return x
  }
  return 1 - envelope * (1 + omega0 * time)
}

function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

/**
 * 缓动函数白名单（与 `AnimateEasing` 同域）。
 *
 * ⚠️ **老 4 档公式一字不改**（`linear` / `easeIn` / `easeOut` / `easeInOut`）——
 * 它们决定历史 manifest 的逐像素结果。三期只做**追加**。
 */
export const EASINGS: Readonly<Record<AnimateEasing, EasingFunction>> = {
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)),
  // ── 三期 W2-1：只追加，不改上面四行 ──
  easeInCubic: (t) => t * t * t,
  easeOutCubic: (t) => 1 - Math.pow(1 - t, 3),
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  easeOutQuart: (t) => 1 - Math.pow(1 - t, 4),
  easeOutExpo: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  easeOutCirc: (t) => Math.sqrt(Math.max(0, 1 - Math.pow(t - 1, 2))),
  easeInOutExpo: (t) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    return t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2
  },
  backOut: (t) => {
    const c1 = 1.70158
    const c3 = c1 + 1
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
  },
  spring: (t) => springEasing(t),
}

/** 缺省缓动：`easeInOut` —— 入场 / 强调动画开箱即有平滑观感；`linear` 需显式写。 */
export const DEFAULT_ANIMATE_EASING: AnimateEasing = 'easeInOut'

/**
 * `VisualState` 的八个维度（唯一枚举源；`interpolateState` 按它遍历）。
 *
 * 前五个是 2D（CV-334 起），后三个是**真 3D**（#12 能力基准验证）：
 * `rotateX` / `rotateY` 是绕轴角度，`z` 是沿视线的像素平移。
 * 三者任一非 0 ⇒ `animated-style.ts` 会往 transform 串里塞 `perspective()`
 * 并触发渲染器的 WebGL 预合成路径 —— 所以「不声明就不进 3D」这条边界必须靠
 * 这里的枚举守住：多列一个维度，缺省串就会变。
 */
const VISUAL_DIMENSIONS = ['x', 'y', 'scale', 'rotation', 'opacity', 'rotateX', 'rotateY', 'z'] as const

/** 维度的"中性值"：某个维度只有单边声明、且无 `transform` 基线时的另一端点。 */
const NEUTRAL_DIMENSION: Readonly<Record<(typeof VISUAL_DIMENSIONS)[number], number>> = {
  x: 50,
  y: 50,
  scale: 1,
  rotation: 0,
  opacity: 1,
  rotateX: 0,
  rotateY: 0,
  z: 0,
}

/** `0–1` clamp（非有限输入按 0 处理，避免 NaN 渗进样式串变成 `translate(NaN%)`）。 */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value <= 0) return 0
  if (value >= 1) return 1
  return value
}

/**
 * 两个 `VisualState` 之间按 `progress`（`0–1`）插值（纯函数）。
 *
 * 三条规则（`track.animate` 的语义核心）：
 * 1. **只产出"至少一边声明过"的维度** —— 两边都没写的维度不出现在返回值里，
 *    这样"只动 x"绝不会把 `scale` 顺手写成 `undefined` 而抹掉 `transform` 的缩放。
 * 2. **单边声明时另一端取**：`transform` 的基线值 → 都没有则该维度的中性值
 *    （`x/y` = 50、`scale` = 1、`rotation` = 0、`opacity` = 1）。于是
 *    `{"from": {}, "to": {"scale": 1.2}}` 自然读作"从 1 缩到 1.2"。
 * 3. **端点收敛 + 允许过冲**：`progress` **不做 0–1 clamp** —— 三期加了 `backOut` / `spring`，
 *    它们的缓动输出会超过 1（「弹一下」就是那点过冲）；这里若再 clamp 一次，过冲会被
 *    抹平、两个缓动等于没接（实测探针抓到的）。端点仍然精确：缓动本身满足
 *    `f(0)=0` / `f(1)=1`，`animateStateAt` 在窗口外直接取首/末段端点，
 *    `exitStateAt` 把末帧的 progress 精确推到 1。老 4 档输出恒在 0–1 ⇒ 历史行为不变。
 *    `opacity` 单独 clamp 回 0–1（>1 / <0 都是非法样式）。
 */
export function interpolateState(
  from: VisualState,
  to: VisualState,
  progress: number,
  base: VisualState = {},
): VisualState {
  // 只挡非有限值：过冲要保留，NaN 会把样式串写成 `translate(NaN%)`（整层消失）。
  const t = Number.isFinite(progress) ? progress : 0
  const out: VisualState = {}
  for (const key of VISUAL_DIMENSIONS) {
    const start = from[key]
    const end = to[key]
    if (start === undefined && end === undefined) continue
    const lower = start ?? base[key] ?? NEUTRAL_DIMENSION[key]
    const upper = end ?? base[key] ?? NEUTRAL_DIMENSION[key]
    const value = lower + (upper - lower) * t
    // 三期：`backOut` / `spring` 会过冲 —— `opacity` 必须 clamp（>1 或 <0 都是非法样式）；
    // `x/y/scale/rotation` 的过冲是刻意的（「弹一下」），保留。老 4 档不过冲 ⇒ 无行为变化。
    out[key] = key === 'opacity' ? clamp01(value) : value
  }
  return out
}

/**
 * 轨道在**轨内相对帧** `localFrame` 处的最终视觉状态（纯函数，组件唯一取值入口）。
 *
 * 输入 = `track.transform`（不动的姿势）+ `track.animate`（从 A 到 B 的若干段）。
 * 多条 `animate` 按数组顺序叠加：后者**覆盖它声明过的维度**，未声明的维度保留前者的结果。
 *
 * ⚠️ 组件必须传**轨内相对帧**（被 `<Sequence>` 包裹时 `useCurrentFrame()` 即是），
 * 与 `startFrame` 的口径一致；传绝对帧会让动画整体前移。
 */
export function animateStateAt(
  track: Pick<BaseTrack, 'animate' | 'transform' | 'durationInFrames' | 'cycle'>,
  localFrame: number,
): VisualState {
  const base: VisualState = { ...(track.transform ?? {}) }
  const list = Array.isArray(track.animate)
    ? track.animate
    : (track.animate === undefined ? [] : [track.animate])
  const trackDuration = Math.max(1, Math.floor(track.durationInFrames))
  // CV-497（P1）：cycle = 轨内 animate 段序列是**周期模板**，本地帧取模重放。
  // 只作用于 animate 插值 —— fade（resolveAnimatedStyle）与 exit（exitStateAt）吃的是
  // 真实轨内帧，不取模，「入场淡入 + 周期循环 + 末段退场」三层语义互不污染。
  // 不声明 cycle ⇒ effFrame === localFrame，求值路径与旧实现逐字节一致。
  const cyclePeriod = track.cycle?.periodFrames
  const effFrame = cyclePeriod !== undefined && cyclePeriod > 0
    ? ((localFrame % cyclePeriod) + cyclePeriod) % cyclePeriod
    : localFrame
  if (list.length === 0) return base

  // CV-336（Remotion 集成 · 帧级动画）：多段关键帧的**按维度选择**，而非无条件叠加。
  //
  // 旧语义把每条 `animate` 段都无条件 `merge` 进状态 —— 一旦多条段动**同一维度**，
  // 靠后的段在它自己的窗口之前会把 `from` 值钉死（progress=0 ⇒ 取 `from`）。结果：
  // 「公转 / 环绕」（§100 套路）整段被钉在起点不动、例③「呼吸」变成半截锯齿。这正是
  // 成片「像 PPT、行星不绕圈」的隐藏元凶之一。
  //
  // 新语义：每个视觉维度**独立**选段 —— 取「窗口含本帧」的最后一条（重叠窗口后者覆盖
  // 前者，保留 `interpolateState` 的契约语义）；窗口外则保持首段起点 / 末段终点（连续衔接）。
  // 单段行为与「不同维度跨段叠加」完全不变。
  const state: VisualState = { ...base }
  for (const dim of VISUAL_DIMENSIONS) {
    const segs = list.filter(
      (s) => s.from?.[dim] !== undefined || s.to?.[dim] !== undefined,
    )
    if (segs.length === 0) continue
    let active: (typeof list)[number] | null = null
    for (const s of segs) {
      const start = s.startFrame ?? 0
      const dur = s.durationInFrames ?? trackDuration
      if (effFrame >= start && effFrame < start + dur) active = s
    }
    if (active) {
      const partial = interpolateState(active.from, active.to, animateProgressAt(active, effFrame, trackDuration), base)
      const v = partial[dim]
      if (v !== undefined) state[dim] = v
      continue
    }
    // 无活动段：本帧落在所有段之前 ⇒ 取首段 from（入场未开始）。
    // CV-483（2026-11-28 审查）：本帧落在**段间空档**（≥ 某段结束、< 下一段开始）⇒
    // 取「最后一个已结束段」的 `to` —— 不是「最后一段的 to」。链式写法（段 i 的 to ==
    // 段 i+1 的 from）两种取法等价；**非链式**（最常见的「入场淡入 + 出场淡出」两段式）
    // 旧取法直接断裂：段间 38 帧全取出场段的 to=opacity:0 ⇒ 元素「闪一下 → 整段消失
    // → 再闪一下」，校验还抓不到（validateAnimateWindows 只在各段窗口边界取样）。
    const first = segs[0] as Animate
    const firstStart = first.startFrame ?? 0
    if (effFrame < firstStart) {
      state[dim] = (first.from as VisualState)?.[dim] ?? base[dim] ?? NEUTRAL_DIMENSION[dim]
    } else {
      // 最后一个 start+dur ≤ localFrame 的段 = 「刚结束的那段」；一个都没结束 ⇒ 首段 from。
      let ended: Animate | undefined
      for (const seg of segs) {
        const start = seg.startFrame ?? 0
        const dur = seg.durationInFrames ?? trackDuration
        if (effFrame >= start + dur) ended = seg
      }
      if (ended !== undefined) {
        state[dim] = (ended.to as VisualState)?.[dim] ?? base[dim] ?? NEUTRAL_DIMENSION[dim]
      } else {
        state[dim] = (first.from as VisualState)?.[dim] ?? base[dim] ?? NEUTRAL_DIMENSION[dim]
      }
    }
  }
  return state
}

/** 单条 `Animate` 在轨内相对帧 `localFrame` 处的缓动后进度（`0–1`）。 */
function animateProgressAt(animate: Animate, localFrame: number, trackDurationInFrames: number): number {
  const start = animate.startFrame ?? 0
  const duration = animate.durationInFrames ?? trackDurationInFrames
  if (!Number.isFinite(duration) || duration <= 0) return 1
  const ease = easingFunctionFor(animate.easing, animate.spring)
  return ease(clamp01((localFrame - start) / duration))
}

/**
 * 取缓动函数（三期 W2-2：`spring` 带参数）。
 *
 * 白名单外的值一律回落缺省（校验层已拦非法值，这里只防脏数据把 `undefined` 当函数调）。
 */
export function easingFunctionFor(
  easing: AnimateEasing | undefined,
  spring: SpringConfig | undefined,
): EasingFunction {
  const key = easing ?? DEFAULT_ANIMATE_EASING
  if (key === 'spring') return (t) => springEasing(t, spring ?? {})
  return EASINGS[key] ?? EASINGS[DEFAULT_ANIMATE_EASING]
}

// ─────────────────── 三期 W1-1 · 退场（exit）───────────────────
//
// 问题：此前元素只有「进」和「硬消失」。`fadeFrames` 是首尾对称淡化、固定在轨道两端，
// 想做「先上浮淡出再离开」做不到 ⇒ 画面越叠越满，最后硬切。
//
// 语义（D-02 选 A）：只给 `to`，`from` **自动**取「入场动画在退场起点处的读数」⇒ 不跳变。

/** 退场默认时长（帧）：入场时长 × 0.6，clamp 4–12（「退场比进场快」）。 */
export const EXIT_DURATION_RATIO = 0.6
export const EXIT_DURATION_MIN = 4
export const EXIT_DURATION_MAX = 12

/** 一条轨的退场区间（纯函数）：`start` 为轨内相对帧。 */
export function exitWindow(
  track: Pick<BaseTrack, 'exit' | 'animate' | 'durationInFrames'>,
): { start: number; duration: number } | null {
  const exit = track.exit
  if (exit === undefined) return null
  const trackDuration = Math.max(1, Math.floor(track.durationInFrames))
  const list = Array.isArray(track.animate) ? track.animate : (track.animate === undefined ? [] : [track.animate])
  const entrance = list.length > 0
    ? (list[list.length - 1] as Animate).durationInFrames ?? trackDuration
    : trackDuration
  const raw = exit.durationInFrames ??
    Math.round(entrance * EXIT_DURATION_RATIO)
  const duration = Math.max(EXIT_DURATION_MIN, Math.min(EXIT_DURATION_MAX, raw, trackDuration))
  const gap = Math.max(0, Math.min(trackDuration - 1, Math.floor(exit.gapFrames ?? 0)))
  const start = Math.max(0, trackDuration - gap - duration)
  if (duration <= 0) return null
  return { start, duration }
}

/**
 * 轨道在轨内相对帧 `localFrame` 处的**退场覆盖状态**（`null` = 未进入退场）。
 *
 * 只产出 `exit.to` 里声明过的维度；`from` 取「入场读数」⇒ 退场首帧与入场末帧数值相同
 * （V2 断言：差 < 1e-6）。
 */
export function exitStateAt(
  track: Pick<BaseTrack, 'exit' | 'animate' | 'transform' | 'durationInFrames'>,
  localFrame: number,
): VisualState | null {
  const exit = track.exit
  const window = exitWindow(track)
  if (exit === undefined || window === null) return null
  if (localFrame < window.start) return null
  const atStart = animateStateAt(track, window.start)
  const from: VisualState = {}
  for (const key of VISUAL_DIMENSIONS) {
    if (exit.to[key] === undefined) continue
    from[key] = atStart[key] ?? NEUTRAL_DIMENSION[key]
  }
  const ease = easingFunctionFor(exit.easing ?? 'easeIn', undefined)
  // 退场必须**在末帧走完**：分母取 `duration - 1`。
  // 用 `duration` 的话末帧只到 (d-1)/d —— 8 帧退场的最后一帧 opacity 还留 0.23，
  // 紧接着轨道结束 ⇒ 观众看到的是一下子跳黑（正是退场要消除的那种"硬切"）。
  const span = Math.max(1, window.duration - 1)
  const progress = window.duration <= 1
    ? 1
    : ease(clamp01((localFrame - window.start) / span))
  return interpolateState(from, exit.to, progress, atStart)
}

/**
 * 只有**首部**淡入的透明度（退场存在时用）。
 *
 * 为什么需要：`fadeFrames` 会在尾部再淡一次，与 `exit` 的淡出叠成「灰一下」。
 * `exit` 存在时尾部让位，只保留首部。
 */
export function fadeInOnlyOpacity(
  localFrame: number,
  durationInFrames: number,
  fadeFrames: number = DEFAULT_FADE_FRAMES,
): number {
  if (durationInFrames <= 0) return 0
  const fade = Math.max(0, Math.min(fadeFrames, Math.floor(durationInFrames / 2)))
  if (fade === 0) return localFrame >= 0 && localFrame < durationInFrames ? 1 : 0
  if (localFrame <= 0) return 0
  if (localFrame >= durationInFrames) return 0
  if (localFrame < fade) return localFrame / fade
  return 1
}

// ─────────────────── 三期 W2-3 · 颜色过渡（sRGB 线性插值）───────────────────

/** 解析 `#rgb` / `#rrggbb`；非法返回 `null`（调用方据此保留原色）。 */
export function parseHexColor(value: string): [number, number, number] | null {
  const match = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/u.exec(value.trim())
  if (match === null) return null
  const raw = match[1] as string
  const full = raw.length === 3 ? [...raw].map((c) => `${c}${c}`).join('') : raw
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ]
}

/** 两个颜色按 `progress` 线性混合，输出 `rgb()` 串；任一非法返回 `null`。 */
export function mixColor(from: string, to: string, progress: number): string | null {
  const a = parseHexColor(from)
  const b = parseHexColor(to)
  if (a === null || b === null) return null
  const t = clamp01(progress)
  const channel = (index: 0 | 1 | 2): number =>
    Math.round((a[index] as number) + ((b[index] as number) - (a[index] as number)) * t)
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`
}

/**
 * RQ-06（REQ-038）：径向渐变**边缘色缺省** —— 同 RGB 全透明（hex 可解析时）/
 * `'transparent'`（否则）。比 CSS `transparent`（= `rgba(0,0,0,0)`）精确：紫色光晕
 * 渐隐到 `rgba(0,0,0,0)` 中途会泛灰，同色 alpha 0 不会。
 */
export function colorWithAlphaZero(value: string): string {
  const rgb = parseHexColor(value)
  return rgb === null ? 'transparent' : `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`
}

/**
 * RQ-09（REQ-038）：任意 alpha 的颜色折算（`#rgb` / `#rrggbb` / `rgb()` / `rgba()` →
 * `rgba(r, g, b, alpha)`）。解析失败兜底 `rgba(0,0,0,alpha)` —— vignette 的
 * `color` 常态就是黑，错色退黑比渲染出纯白暗角安全。`alpha` 夹在 0–1。
 */
export function colorWithAlpha(value: string, alpha: number): string {
  const a = clampUnit(alpha)
  const hex = parseHexColor(value)
  if (hex !== null) return `rgba(${hex[0]}, ${hex[1]}, ${hex[2]}, ${a})`
  const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/u.exec(value.trim())
  if (match !== null) {
    return `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${a})`
  }
  return `rgba(0, 0, 0, ${a})`
}

/**
 * 轨道在轨内相对帧 `localFrame` 处的渐变色（`null` = 本轨没有 `colorShift` / 值非法）。
 *
 * 区间外取端点（端点收敛）；缓动沿用 `AnimateEasing` 白名单。
 */
export function colorShiftAt(
  track: Pick<BaseTrack, 'colorShift' | 'durationInFrames'>,
  localFrame: number,
): string | null {
  const shift: ColorShift | undefined = track.colorShift
  if (shift === undefined) return null
  const duration = shift.durationInFrames ?? Math.max(1, Math.floor(track.durationInFrames))
  const start = shift.startFrame ?? 0
  if (!Number.isFinite(duration) || duration <= 0) return mixColor(shift.from, shift.to, 1)
  const ease = easingFunctionFor(shift.easing ?? DEFAULT_ANIMATE_EASING, undefined)
  return mixColor(shift.from, shift.to, ease(clamp01((localFrame - start) / duration)))
}

// ─────────────────── 三期 W2-4 · 全片调色（meta.look）───────────────────

export interface LookStyles {
  /** 最外层 `filter` 串；`null` = 不需要滤镜层（老 manifest 走这条）。 */
  filter: string | null
  /** 暗角叠层的 `background`（`null` = 不挂）。 */
  vignetteBackground: string | null
  /** 颗粒不透明度（0 = 不挂颗粒层）。 */
  grainOpacity: number
  /** 颗粒 tile 的整数偏移（像素，按帧确定性推进）。 */
  grainOffsetX: number
  grainOffsetY: number
}

/**
 * 把 `meta.look` 折算成三层样式（纯函数，逐帧确定性）。
 *
 * 三层顺序：色彩 `filter`（最外层）→ 暗角 `radial-gradient` → 颗粒 tile 整数偏移。
 * 缺省 / 中性值 ⇒ 全部返回「不挂」，保证老 manifest 逐像素不变（V5）。
 */
export function lookStyles(look: ManifestLook | undefined, frame: number): LookStyles {
  const none: LookStyles = { filter: null, vignetteBackground: null, grainOpacity: 0, grainOffsetX: 0, grainOffsetY: 0 }
  if (look === undefined) return none
  const filters: string[] = []
  const contrast = look.contrast
  if (typeof contrast === 'number' && Number.isFinite(contrast) && Math.abs(contrast - 1) > 1e-6) {
    filters.push(`contrast(${round3(contrast)})`)
  }
  const saturation = look.saturation
  if (typeof saturation === 'number' && Number.isFinite(saturation) && Math.abs(saturation - 1) > 1e-6) {
    filters.push(`saturate(${round3(saturation)})`)
  }
  const brightness = look.brightness
  if (typeof brightness === 'number' && Number.isFinite(brightness) && Math.abs(brightness - 1) > 1e-6) {
    filters.push(`brightness(${round3(brightness)})`)
  }
  // 色温近似（OPT-9，2026-10-26 修）：旧实现 hue-rotate 恒定 -12°/168°，大角度把
  // 整幅画面的**所有**色相拧到错误象限 —— 冷蓝 #161f38（色相 220°）被 168° 转到
  // 28° 橙棕，与风格规范直接冲突（真机实证，agent 手算颜色矩阵才定位）。
  // 修复：角度按 |temperature| 缩放，且冷调不再垫 sepia（sepia 本身偏黄，冷调垫它
  // 等于先弄脏再拧回）：
  //   暖（t>0）：sepia(t·0.28) 微黄 + hue-rotate(−12·t)° → 琥珀感（t=1 与旧实现一致）；
  //   冷（t<0）：saturate(1−0.22·t) 低饱和 + hue-rotate(+14·t)° → 青蓝冷峻，
  //              最大 14° 的微旋不破坏原有色相（220° 蓝 → 234° 仍蓝）。
  const temperature = look.temperature
  if (typeof temperature === 'number' && Number.isFinite(temperature) && Math.abs(temperature) > 1e-6) {
    const t = Math.min(1, Math.abs(temperature))
    if (temperature > 0) {
      filters.push(`sepia(${round3(t * 0.28)})`)
      filters.push(`hue-rotate(${round3(-12 * t)}deg)`)
    } else {
      filters.push(`saturate(${round3(1 - 0.22 * t)})`)
      filters.push(`hue-rotate(${round3(14 * t)}deg)`)
    }
  }
  const vignette = look.vignette
  const vignetteBackground =
    typeof vignette === 'number' && Number.isFinite(vignette) && vignette > 0
      ? `radial-gradient(ellipse at center, rgba(0,0,0,0) 42%, rgba(0,0,0,${round3(Math.min(1, vignette))}) 100%)`
      : null
  const grain = look.grain
  const grainOpacity = typeof grain === 'number' && Number.isFinite(grain) && grain > 0 ? Math.min(1, grain) : 0
  // 偏移用大质数步进 ⇒ 相邻帧几乎不相关（像真实胶片颗粒），且只依赖帧号 ⇒ 确定性。
  const tick = Number.isFinite(frame) ? Math.floor(frame) : 0
  return {
    filter: filters.length === 0 ? null : filters.join(' '),
    vignetteBackground,
    grainOpacity,
    grainOffsetX: ((tick * 37) % 256 + 256) % 256,
    grainOffsetY: ((tick * 61) % 256 + 256) % 256,
  }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

// ─────────────── 二期 A1 · 语义原语：公转 / 路径生长（纯函数，零 Remotion 依赖） ───────────────
//
// 为什么要原语：JSON 表达得了"什么"，表达不了"绕谁转"。此前只能靠 skill 内联上百个关键帧
// （`motion-helpers.mjs` 手算像素），又贵又几乎必然写错几帧。公转是**帧的函数**，一行声明即可。

/** `0–1` 之外按端点收敛（非有限输入按 0 处理），用于生长比例。 */
function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value <= 0) return 0
  if (value >= 1) return 1
  return value
}

/**
 * 二期 A1：轨道在轨内相对帧 `localFrame` 处的**公转位置**（画布百分比坐标）。
 * 无 `orbit` 返回 `null`（调用方据此保留 `transform` / 缺省 50/50 的位置语义）。
 *
 * 角度约定：0° = 正右（+x），角度增大 = 顺时针（屏幕 y 向下）。
 * `periodInFrames` 缺省取轨道时长；两者都不可用时返回 `null`（校验层已拦，这里只防 NaN）。
 */
export function orbitStateAt(
  track: Pick<BaseTrack, 'orbit' | 'durationInFrames'>,
  localFrame: number,
): { x: number; y: number } | null {
  const orbit = track.orbit
  if (orbit === undefined) return null
  const period = orbit.periodInFrames ?? Math.max(0, Math.floor(track.durationInFrames))
  if (!Number.isFinite(period) || period <= 0) return null
  const direction = orbit.direction === 'ccw' ? -1 : 1
  const startAngle = Number.isFinite(orbit.startAngle ?? 0) ? (orbit.startAngle ?? 0) : 0
  const degrees = startAngle + direction * ((360 * localFrame) / period)
  const radians = (degrees * Math.PI) / 180
  return {
    x: orbit.center.x + orbit.radius * Math.cos(radians),
    y: orbit.center.y + orbit.radius * Math.sin(radians),
  }
}

/**
 * 二期 A1：`shape:'path'` 轨的生长比例（0–1，已含 `to` 与缓动）。
 * 无 `draw` 返回 1（全画出）；区间前 0、区间后恒为 `to`（端点收敛）。
 */
export function drawProgressAt(
  track: Pick<ShapeTrack, 'draw' | 'durationInFrames'>,
  localFrame: number,
): number {
  const draw = track.draw
  if (draw === undefined) return 1
  const to = clampUnit(draw.to ?? 1)
  const start = draw.startFrame ?? 0
  const duration = draw.durationInFrames ?? Math.max(1, Math.floor(track.durationInFrames))
  if (!Number.isFinite(duration) || duration <= 0) return localFrame >= start ? to : 0
  if (localFrame < start) return 0
  const ease = EASINGS[draw.easing ?? DEFAULT_ANIMATE_EASING] ?? EASINGS[DEFAULT_ANIMATE_EASING]
  return ease(clamp01((localFrame - start) / duration)) * to
}

// ─────────────────────── 二期 A2 · 视觉效果（折算成样式串） ───────────────────────

/** `fx` 折算结果：字段名与 CSS 一一对应，组件只做展开（不各自解读枚举）。 */
export interface FxStyle {
  filter?: string
  textShadow?: string
  /** `-webkit-text-stroke` 的值（描边字）。 */
  textStroke?: string
  /** 文字填充色覆写（`outline` 镂空字 ⇒ transparent，消费方只在 TextCard 展开）。 */
  textFill?: string
  /** `metal` 银色金属渐变：配 background-clip:text 使用（#16 探针实证可行）。 */
  textBackground?: string
  boxShadow?: string
  maskImage?: string
}

/**
 * 二期 A2：把单值枚举 `fx` 折算成 CSS 片段（纯函数）。
 *
 * 为什么在纯函数里折算而不是组件内 `switch`：写进组件就会出现「某个组件忘了读」——
 * `Transform` 此前只被 `VideoClip` 消费就是这么坏的。5 类组件共用同一份口径。
 * 未知/缺省值返回空对象（**不报错也不猜**：校验层已拦非法值，这里只负责"没有就不贴"）。
 */
export function fxStyles(fx: TrackFx | undefined): FxStyle {
  switch (fx) {
    case 'glow':
      return {
        filter: 'drop-shadow(0 0 10px rgba(120,190,255,0.85))',
        textShadow: '0 0 18px rgba(120,190,255,0.9)',
      }
    case 'stroke':
      return {
        textStroke: '1.5px rgba(8,12,20,0.9)',
        textShadow: '0 2px 6px rgba(0,0,0,0.65)',
      }
    case 'outline':
      // CV-393：镂空描边字（品牌站大字常态：填充透明 + 粗描边）。
      // 描边色固定奶油白 —— `currentColor` 会随填充一起变透明，故给具体色值；
      // 需要别的描边色时用 textCard 的 accentColor 场景外自绘（已知边界，契约里写明）。
      return {
        textStroke: '6px rgba(240,243,247,0.96)',
        textFill: 'transparent',
        textShadow: '0 4px 14px rgba(0,0,0,0.35)',
      }
    case 'shadow':
      return {
        filter: 'drop-shadow(0 14px 28px rgba(0,0,0,0.55))',
        textShadow: '0 6px 18px rgba(0,0,0,0.7)',
        boxShadow: '0 18px 48px rgba(0,0,0,0.55)',
      }
    case 'blur':
      return { filter: 'blur(3px)' }
    case 'grayscale':
      // RQ-05（REQ-038）：整轨灰度 —— 21 张灰阶 logo 不再依赖预生成 PNG。
      // `filter` 通路与 blur / drop-shadow 同栈（web-renderer 4.0.535 已实证放行）。
      return { filter: 'grayscale(1)' }
    case 'maskFade':
      return { maskImage: 'linear-gradient(180deg, #000 0%, #000 62%, transparent 100%)' }
    case 'metal':
      // #16 首轮实证：`background-clip:text` 真出银色渐变（web-renderer 4.0.535 放行）；
      // 同一探针里 CSS radial-gradient 平铺被忽略 ⇒ dotGrid 必须另走 SVG pattern。
      return {
        textBackground: 'linear-gradient(180deg, #ffffff 0%, #e8eefc 20%, #8fa1bf 46%, #f7faff 52%, #aebbd4 74%, #ffffff 100%)',
        textFill: 'transparent',
        textShadow: '0 4px 18px rgba(180,205,255,0.35)',
      }
    default:
      return {}
  }
}

// ─────────────────────── 二期 A5 · 文本排版策略（纯函数） ───────────────────────

export interface TextFitOptions {
  /** 可用宽度（像素，来自 `useVideoConfig().width` 与容器百分比）。 */
  maxWidthPx: number
  /** 起始字号（像素）。 */
  baseFontPx: number
  /** 最多行数（超出则继续缩字号，直到 `minFontPx`）。 */
  maxLines: number
  /** 最小字号（像素，缺省 0.55 × base）。 */
  minFontPx?: number
  /** 行高倍数（缺省 1.35）。 */
  lineHeight?: number
  /**
   * 三期 W4-1：真实字形测量器（浏览器侧注入 `canvas.measureText`）。
   *
   * 不传 = 沿用字符宽度估算（Host / node 测试 / 老调用方行为完全不变）。
   */
  measure?: TextMeasurer | undefined
  /** 测量用的字体族（只在传了 `measure` 时有意义）。 */
  family?: string | undefined
  /** 测量用的字重（缺省 400）。 */
  weight?: number | undefined
  /**
   * RQ-02（REQ-038）：字距（px，可为负）。折行预算的每字符宽要加上它 ——
   * 与 CSS `letter-spacing` 消费同一个值 ⇒ 度量与渲染同源（`TextCard.tsx` 与
   * `text-fit-audit.ts` 传同一份）。
   */
  letterSpacingPx?: number | undefined
  /**
   * RQ-02（REQ-038）：字距（em，相对**当前迭代字号**）。缩号循环里每轮按当轮
   * `fontPx × em` 折算 —— 与渲染层 CSS `em`（相对最终字号）同口径。
   * 与 `letterSpacingPx` 同时给时相加（em 是主口径，px 追加；调用层已做互斥告警）。
   */
  letterSpacingEm?: number | undefined
  /**
   * R11（2026-11-16）：**可用高度**（px）。给了它就多一条降号理由 ——
   * 行数没超 `maxLines`、但「行数 × 行高 + 行间距」超出盒高时继续缩字号。
   *
   * 为什么放在这里而不是调用方自己再写一层：高度和宽度是**同一个字号**的两个约束，
   * 分两处循环会得到「宽度说 46px、高度说 30px」这种两套结论（成片必然错一个）。
   * 不传 = 老调用逐像素不变。
   */
  maxHeightPx?: number | undefined
  /**
   * R11：每条之间的**固定**间距（px，不随字号/画布缩放）。
   *
   * `bullets` 的组件把 `margin: 18px 0` 写死成字面 px，行与行之间实际是 18px
   * （相邻垂直外边距折叠），所以按 18 算，不是 36。
   */
  rowGapPx?: number | undefined
}

/**
 * 三期 W4-1：文本宽度测量器。
 *
 * 签名固定成「文本 + 字号 + 字体族 + 字重」：浏览器实现里 `ctx.font` 只吃这些，
 * 缓存 key 也正好是这四个值（`TextCard.tsx` 负责建缓存）。
 */
export type TextMeasurer = (text: string, fontPx: number, family: string, weight: number) => number

export interface TextFitResult {
  /** 最终字号（像素，已向下取整）。 */
  fontPx: number
  /** 换行后的行（按宽度贪心切）。 */
  lines: string[]
  /** 缩到最小字号仍超出 `maxLines` ⇒ 溢出（调用方可以截断或告警）。 */
  overflow: boolean
  /** 估算所需总高度（像素），供调用方判断是否压到别的内容。 */
  estimatedHeightPx: number
  /** 降号是否由**盒高**触发（R11：诊断「字为什么变小」）。 */
  shrankForHeight?: boolean
}

/** 单个码点的宽度系数（相对字号）：CJK / 全角按 1，ASCII 按 0.55，空白按 0.3。 */
function charWidthRatio(char: string): number {
  const code = char.codePointAt(0) ?? 0
  if (char === ' ' || char === '\t') return 0.3
  // CJK 统一表意文字 / 日文假名 / 全角标点
  if (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0x3000 && code <= 0x303f)
  ) {
    return 1
  }
  return 0.55
}

/** 按像素宽度贪心换行（纯函数；不做字形度量 —— 没有 canvas 的地方也要能算）。 */
function wrapByWidth(text: string, maxWidthPx: number, fontPx: number, options: TextFitOptions = { maxWidthPx, baseFontPx: fontPx, maxLines: 1 }): string[] {
  const measure = options.measure
  const family = options.family ?? ''
  const weight = options.weight ?? 400
  // RQ-02（REQ-038）：字距进折行预算 —— em 按当前迭代字号折算（与渲染层 CSS em
  // 相对最终字号同口径），px 直接加。缺省 0 ⇒ 老调用逐字符行为不变。
  const spacing = (options.letterSpacingPx ?? 0) + (options.letterSpacingEm ?? 0) * fontPx
  const widthOf = (value: string): number =>
    measure === undefined ? [...value].reduce((sum, char) => sum + charWidthRatio(char) * fontPx, 0) : measure(value, fontPx, family, weight)
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let current = ''
    let width = 0
    for (const char of [...paragraph]) {
      // 有测量器时用「逐字宽度」累加：忽略字距（kerning），但比字符比例表准一档，
      // 且不需要 O(n²) 反复测量整行 —— 逐字结果由测量器的缓存兜住。
      // 字距加在每个字符之后（CSS letter-spacing 语义）；行尾多算半个字距在预算内。
      const w = (measure === undefined ? charWidthRatio(char) * fontPx : widthOf(char)) + spacing
      if (current !== '' && width + w > maxWidthPx) {
        lines.push(current)
        current = char
        width = w
      } else {
        current += char
        width += w
      }
    }
    lines.push(current)
  }
  return lines
}

/**
 * 二期 A5：**「文本长度 → 字号 / 行数」策略**（纯函数，可单测）。
 *
 * 分层要点（写进 skill，别混）：真正的字形度量需要 canvas（浏览器里才有），因此
 * `measureText` 只能在组件内跑，**不能单测**；能在 Node 里断言的是这层**策略** ——
 * 「给这段文本、这个宽度，字号该多大、会断成几行」。组件拿到 `fontPx` 后直接贴样式。
 *
 * 规则：从 `baseFontPx` 起按 0.94 递减，直到行数 ≤ `maxLines` 或触及 `minFontPx`；
 * 仍超行数则标注 `overflow`（不静默截断 —— 截断要看得到）。
 */
export function fitTextPolicy(text: string, options: TextFitOptions): TextFitResult {
  const maxWidthPx = Math.max(1, options.maxWidthPx)
  const base = Math.max(1, options.baseFontPx)
  const minFont = Math.max(1, Math.min(base, options.minFontPx ?? base * 0.55))
  const lineHeight = options.lineHeight ?? 1.35
  const maxHeightPx = options.maxHeightPx
  const rowGapPx = Math.max(0, options.rowGapPx ?? 0)
  /** n 行在字号 f 下的总高（行间距只在行与行之间，首尾不计）。 */
  const heightOf = (n: number, f: number): number =>
    n * f * lineHeight + Math.max(0, n - 1) * rowGapPx
  const fitsHeight = (n: number, f: number): boolean =>
    maxHeightPx === undefined || heightOf(n, f) <= maxHeightPx
  let fontPx = Math.floor(base)
  let lines = wrapByWidth(text, maxWidthPx, fontPx, options)
  let shrankForHeight = false
  while ((lines.length > options.maxLines || !fitsHeight(lines.length, fontPx)) && fontPx > minFont) {
    if (!fitsHeight(lines.length, fontPx)) shrankForHeight = true
    fontPx = Math.max(minFont, Math.floor(fontPx * 0.94))
    lines = wrapByWidth(text, maxWidthPx, fontPx, options)
  }
  return {
    fontPx,
    lines,
    // 高度也参与判溢出：缩到下限仍比盒子高 ⇒ 同样会被 `overflow:hidden` 裁掉。
    overflow: lines.length > options.maxLines || !fitsHeight(lines.length, fontPx),
    estimatedHeightPx: Math.round(heightOf(lines.length, fontPx)),
    ...(shrankForHeight ? { shrankForHeight: true } : {}),
  }
}

// ─────────────────── 二期 B1 · 音频可视化采样（纯函数；解码在组件侧） ───────────────────

export interface WaveformOptions {
  /** 柱数（1–128）。 */
  bars: number
  /** 振幅增益（0–4）。 */
  gain?: number
  /** 每帧前进多少采样格（缺省 1；越大跳动越快）。 */
  speed?: number
  /** 采样窗口在振幅数组里的起始偏移（缺省 0，通常按音频绝对帧推导）。 */
  offset?: number
  /** 三期 W3-3：帧间指数平滑（0–0.9；0 = 不平滑）。 */
  smoothing?: number
}

/**
 * 二期 B1：从**振幅包络数组**取某一帧的柱高（0–1，已乘增益并 clamp）。
 *
 * 分层说明：解码（`decodeAudioData`）只能在浏览器里做 ⇒ 不可单测；能单测的是这层
 * 「包络数组 + 帧 → 柱高」。这层越简单越好：只做**窗口取样 + 增益**，不做插值/平滑，
 * 避免"单测绿、成片没波形"（那是解码段的问题，不是这层的问题）。
 *
 * 数组长度不足 `bars` 时循环取样；空数组返回全 0（组件据此画基线，不抛错）。
 */
export function waveformBars(amplitudes: readonly number[], frame: number, options: WaveformOptions): number[] {
  const count = Math.max(1, Math.min(128, Math.floor(options.bars)))
  const gain = Number.isFinite(options.gain ?? 1) ? Math.max(0, Math.min(4, options.gain ?? 1)) : 1
  const speed = Number.isFinite(options.speed ?? 1) ? Math.max(0, options.speed ?? 1) : 1
  const base = (options.offset ?? 0) + Math.floor(frame * speed)
  const total = amplitudes.length
  const out: number[] = []
  for (let i = 0; i < count; i += 1) {
    if (total === 0) {
      out.push(0)
      continue
    }
    const value = amplitudes[(((base + i) % total) + total) % total] ?? 0
    out.push(clampUnit(Math.abs(value) * gain))
  }
  return out
}

/**
 * 三期 W3-3：带**帧间指数平滑**的柱高（仍是纯函数）。
 *
 * 为什么从 `frame - 30` 起算而不是从 0：逐帧重算全历史是 O(frame)，900 帧的片子会变成
 * 平方级；30 帧（1s）足以让 EMA 收敛，且结果**只依赖帧号** ⇒ 同一 manifest 渲两次一致。
 */
export function waveformBarsSmoothed(
  amplitudes: readonly number[],
  frame: number,
  options: WaveformOptions,
): number[] {
  return smoothedBars((a, f) => waveformBars(a, f, options), amplitudes, frame, options.smoothing ?? 0)
}

/**
 * 能力基准 #06 收口（2026-10-31）：**分频段**柱高 —— 第 i 根柱属于第
 * `floor(i / bars × 段数)` 段，从该段的低通包络取样（取样契约与 `waveformBars`
 * 完全同构：`(base + i) % total`）。包络由组件侧六级 box 低通级联产出
 * （窗口随采样率缩放），每段按自身峰值归一。
 * 输入是「段数个包络数组」；段内相邻柱采样相邻桶 ⇒ 区内起伏来自包络时序本身，
 * 不需要额外的纹理扰动。空段包络返回 0（组件画基线，同 waveformBars 口径）。
 */
export function bandWaveformBars(
  bandEnvelopes: readonly (readonly number[])[],
  frame: number,
  options: WaveformOptions,
): number[] {
  const count = Math.max(1, Math.min(128, Math.floor(options.bars)))
  const gain = Number.isFinite(options.gain ?? 1) ? Math.max(0, Math.min(4, options.gain ?? 1)) : 1
  const speed = Number.isFinite(options.speed ?? 1) ? Math.max(0, options.speed ?? 1) : 1
  const base = (options.offset ?? 0) + Math.floor(frame * speed)
  const bandCount = Math.max(1, bandEnvelopes.length)
  const out: number[] = []
  for (let i = 0; i < count; i += 1) {
    const band = Math.min(bandCount - 1, Math.floor((i / count) * bandCount))
    const env = bandEnvelopes[band] ?? []
    const total = env.length
    if (total === 0) {
      out.push(0)
      continue
    }
    const value = env[(((base + i) % total) + total) % total] ?? 0
    out.push(clampUnit(Math.abs(value) * gain))
  }
  return out
}

/** `bandWaveformBars` 的平滑版（EMA 口径与 `waveformBarsSmoothed` 一致）。 */
export function bandWaveformBarsSmoothed(
  bandEnvelopes: readonly (readonly number[])[],
  frame: number,
  options: WaveformOptions,
): number[] {
  return smoothedBars((a, f) => bandWaveformBars(a, f, options), bandEnvelopes, frame, options.smoothing ?? 0)
}

/** 平滑公用的 EMA 循环：从 `frame − 30` 收敛（理由见 waveformBarsSmoothed 注释）。 */
function smoothedBars<A>(
  sample: (amplitudes: A, frame: number) => number[],
  amplitudes: A,
  frame: number,
  smoothing: number,
): number[] {
  const s = Math.max(0, Math.min(0.9, smoothing))
  if (s <= 0) return sample(amplitudes, frame)
  const target = Math.max(0, Math.floor(frame))
  const from = Math.max(0, target - 30)
  let state: number[] | null = null
  for (let f = from; f <= target; f += 1) {
    const raw = sample(amplitudes, f)
    if (state === null) {
      state = raw
      continue
    }
    state = state.map((value, index) => value * smoothing + (raw[index] ?? 0) * (1 - smoothing))
  }
  return state ?? sample(amplitudes, frame)
}

// ─────────────────── 三期 W4-2 · 文本动效预设（纯函数） ───────────────────
//
// 组件只负责把「每个词/字的进度」贴成样式；帧 → 进度的换算全在这里（可单测）。
// 严禁 CSS animation：逐帧截图走真实时钟 ⇒ 同一 manifest 渲两次会漂移。

/** 文本动效预设（与 `TextAnimPreset` 同域；这里不 import 类型以保持零依赖方向）。 */
export type TextRevealPreset = 'fadeUp' | 'maskReveal' | 'typewriter' | 'wordStagger'

export interface TextRevealOptions {
  preset: TextRevealPreset
  /** 相邻单元错开帧数（缺省 3；typewriter 缺省 1）。 */
  wordDelayFrames?: number
  /** 单元素入场时长（帧，缺省 12）。 */
  unitDurationInFrames?: number
}

/** 单个单元的入场进度（0–1，已缓动）。`index` 从 0 起。 */
export function textUnitProgress(index: number, localFrame: number, options: TextRevealOptions): number {
  const baseDelay = options.wordDelayFrames ?? (options.preset === 'typewriter' ? 1 : 3)
  const delay = Math.max(0, baseDelay) * Math.max(0, index)
  const duration = Math.max(1, options.unitDurationInFrames ?? 12)
  const raw = (localFrame - delay) / duration
  if (raw <= 0) return 0
  if (raw >= 1) return 1
  return EASINGS.easeOutCubic(raw)
}

/** 按词切分（CJK 逐字、拉丁按空格）：返回 `{ text, isSpace }` 单元。 */
export function splitTextUnits(text: string, preset: TextRevealPreset): string[] {
  if (preset === 'typewriter') return [...text]
  // 拉丁词整体、CJK 逐字；空白作为独立单元保留（否则拼接会丢空格）。
  return text.split(/(\s+)/u).flatMap((chunk) => {
    if (chunk.length === 0) return []
    if (/^\s+$/u.test(chunk)) return [chunk]
    if (/^[\x00-\x7f]+$/u.test(chunk)) return [chunk]
    return [...chunk]
  })
}

/** 一条闪避窗口（= 一条字幕卡的屏上区间，绝对帧）。 */
export interface AudioDuckWindow {
  startFrame: number
  durationInFrames: number
}

/**
 * 以字幕轨窗口作为闪避依据（D-09 选 A：确定性、零音频分析）。
 *
 * 近似说明（写进契约）：旁白间隙不恢复 —— 字幕连续时 BGM 全程压低。
 */
export function duckWindowsFromSubtitles(manifest: CompositionManifest): AudioDuckWindow[] {
  const windows: AudioDuckWindow[] = []
  // CV-484：容器里的字幕轨也要进闪避窗——否则组内字幕的片子 BGM 全程不闪避。
  // 自查修正（CV-484 第二轮）：子轨 startFrame 是组内相对帧，闪避窗按绝对帧消费
  // ⇒ 必须用 flattenTracksAbsolute 换算帧基（首版直接深遍历会放到错位帧段上）。
  for (const track of flattenTracksAbsolute(manifest.tracks)) {
    if (track.type !== 'textCard' || track.variant !== 'subtitle') continue
    if (track.durationInFrames <= 0) continue
    windows.push({ startFrame: track.startFrame, durationInFrames: track.durationInFrames })
  }
  return windows.sort((a, b) => a.startFrame - b.startFrame)
}

export interface AudioEnvelopeOptions {
  durationInFrames: number
  fps: number
  /** 基础音量（0–1）。 */
  baseVolume: number
  /** 淡入秒数（0 = 不淡入）。 */
  fadeInSeconds?: number
  /** 淡出秒数（0 = 不淡出）。 */
  fadeOutSeconds?: number
  /** 闪避目标音量（0–1；1 = 不闪避）。 */
  duckAmount?: number
  /** 闪避窗口。 */
  duckWindows?: readonly AudioDuckWindow[]
  /** 闪避前后过渡帧数（缺省 6）。 */
  duckRampFrames?: number
}

/**
 * 某一帧的最终音量（0–1）：基础音量 × 淡入淡出 × 闪避因子。
 *
 * 全部按帧求值（`<Audio volume={(f) => …}>` 的入参就是帧）⇒ 确定性；不用任何音频分析。
 */
export function audioVolumeAt(frame: number, options: AudioEnvelopeOptions): number {
  const duration = Math.max(1, Math.floor(options.durationInFrames))
  const fps = Number.isFinite(options.fps) && options.fps > 0 ? options.fps : 30
  const base = clamp01(options.baseVolume)
  const fadeIn = Math.max(0, Math.min(duration, Math.round((options.fadeInSeconds ?? 0) * fps)))
  const fadeOut = Math.max(0, Math.min(duration, Math.round((options.fadeOutSeconds ?? 0) * fps)))
  let factor = 1
  if (fadeIn > 0 && frame < fadeIn) factor *= clamp01(frame / fadeIn)
  const fadeOutStart = duration - fadeOut
  if (fadeOut > 0 && frame > fadeOutStart) factor *= clamp01((duration - frame) / fadeOut)
  const windows = options.duckWindows ?? []
  const amount = clamp01(options.duckAmount ?? 1)
  if (windows.length > 0 && amount < 1) {
    const ramp = Math.max(1, Math.floor(options.duckRampFrames ?? 6))
    let duckFactor = 1
    for (const window of windows) {
      const start = window.startFrame
      const end = window.startFrame + Math.max(1, window.durationInFrames)
      let local = 1
      if (frame >= start && frame < end) local = amount
      else if (frame >= start - ramp && frame < start) {
        // 进窗口**之前**：从满音量平滑压到 `amount`。
        // ⚠️ 方向不能写反 —— 写成 `amount + (1-amount)*t` 会在字幕首帧前一刻升到满音量、
        // 再在首帧一步跌到 `amount`，听感上每句旁白前音乐「弹一下」（实测探针抓到的）。
        const t = (frame - (start - ramp)) / ramp
        local = 1 - (1 - amount) * t
      } else if (frame >= end && frame < end + ramp) local = amount + (1 - amount) * ((frame - end) / ramp)
      duckFactor = Math.min(duckFactor, clamp01(local))
    }
    factor *= duckFactor
  }
  return clamp01(base * factor)
}

// ─────────────────── 0A · CV-460 · sfx 音量包络 ───────────────────

/**
 * sfx 音量包络（`AudioTrack` 渲染 `audio.sfx[]` 用，与 `audioVolumeAt` 同风格：
 * 纯函数、逐帧确定、零音频分析）。
 *
 * - 淡入：`[startFrame, startFrame + fadeInFrames)` 线性 `0 → gain`，完成帧起即满音量
 *   （对齐 ffmpeg `afade` 与 `audioVolumeAt` 的既有约定）。
 * - 淡出：**只有调用方显式给了 `durationInFrames`（素材时长）才生效** —— 在
 *   `[end - fadeOutFrames, end)` 线性 `gain → 0`。渲染器 MVP 拿不到素材时长
 *   （只在 `assets/sfx/manifest.json`，NodeNext 下渲染代码无法干净静态引入），
 *   故渲染侧只接淡入；淡出留给知道时长的调用方（单测 / 将来的清单接线）。
 * - **不接闪避**：音效是点缀，被 BGM 的闪避包络压住就听不见了（0A-7 精确落点明确）。
 * - `gain` 按契约收在 0–2（>1 = 增益），**不做** `clamp01` —— 增益超过 1 是合法口径。
 */
export interface SfxVolumeOptions {
  /** 事件起点（绝对帧，`resolveSfxStartFrame` 的产物）。 */
  startFrame: number
  fps: number
  /** 线性增益 0–2（缺省 1）。 */
  gain?: number
  /** 淡入（秒，缺省 0）。 */
  fadeInSec?: number
  /** 淡出（秒，缺省 0）；仅当同时给了 `durationInFrames` 才生效。 */
  fadeOutSec?: number
  /** 素材时长（帧）。给了才解析淡出区间；不给则整段播完都保持 `gain`。 */
  durationInFrames?: number
}

export function sfxVolumeAt(frame: number, options: SfxVolumeOptions): number {
  const fps = Number.isFinite(options.fps) && options.fps > 0 ? options.fps : 30
  const rawGain = typeof options.gain === 'number' && Number.isFinite(options.gain) ? options.gain : 1
  const gain = Math.min(2, Math.max(0, rawGain))
  const startFrame = Number.isFinite(options.startFrame) ? options.startFrame : 0
  if (!Number.isFinite(frame) || frame < startFrame) return 0
  const fadeIn = Math.max(0, Math.round((options.fadeInSec ?? 0) * fps))
  if (fadeIn > 0 && frame < startFrame + fadeIn) {
    return gain * clamp01((frame - startFrame) / fadeIn)
  }
  const duration = typeof options.durationInFrames === 'number' && Number.isFinite(options.durationInFrames)
    ? Math.max(1, Math.floor(options.durationInFrames))
    : null
  if (duration !== null) {
    const end = startFrame + duration
    if (frame >= end) return 0
    const fadeOut = Math.max(0, Math.min(duration, Math.round((options.fadeOutSec ?? 0) * fps)))
    if (fadeOut > 0 && frame > end - fadeOut) {
      return gain * clamp01((end - frame) / fadeOut)
    }
  }
  return gain
}

// ─────────────────── 三期 W6-1 · 抽帧位置（宿主与客户端共用） ───────────────────

/**
 * 选抽帧位置 —— 4 张均匀分布 + 每个转场中点各 1 张，上限 8。
 *
 * 为什么是「均匀 + 转场中点」：均匀分布能发现「整段没画面 / 字压边」，转场中点能发现
 * 「过渡时两张片子叠在一起」。只选首尾帧会漏掉中间所有问题。
 */
export function pickSampleFrames(manifest: CompositionManifest): number[] {
  const total = Math.max(1, Math.round(manifest.meta.durationInFrames))
  const picks = new Set<number>()
  for (const ratio of [0, 0.25, 0.5, 0.75]) {
    picks.add(Math.min(total - 1, Math.max(0, Math.round(total * ratio))))
  }
  for (const track of manifest.tracks) {
    if (track.type !== 'transition') continue
    picks.add(Math.min(total - 1, Math.max(0, Math.round(track.startFrame + track.durationInFrames / 2))))
    if (picks.size >= 8) break
  }
  return [...picks].sort((a, b) => a - b).slice(0, 8)
}

// ─────────────────────── 二期 1b · 渲染超时（按片长自适应） ───────────────────────
// CV-447：预算常量与公式已拆到 `render-budget.ts`（本文件撞 1200 行棘轮），此处只做转发。
export {
  RENDER_TIMEOUT_BASE_MS,
  RENDER_TIMEOUT_EXTEND_HEADROOM,
  RENDER_TIMEOUT_EXTEND_MIN_MS,
  RENDER_TIMEOUT_MAX_MS,
  RENDER_TIMEOUT_MIN_MS,
  RENDER_TIMEOUT_PER_FRAME_MS,
  RENDER_TIMEOUT_QUALITY_FACTOR,
  plannedFrameCount,
  renderTimeoutMs,
  timeoutExtensionMs,
} from './render-budget.js'
