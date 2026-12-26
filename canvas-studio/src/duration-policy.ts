/**
 * CV-526 · 双路线时长策略（唯一事实源）。
 *
 * ## 为什么单独一层
 *
 * 此前「镜时长 / 旁白字数 / TTS 语速 / 生成下限」散落在 `narration.ts`、`storyboard-density.ts`、
 * `fal.ts`、`plan-generation-units.ts` 与各分册散文里，没有一处能回答「这条片子的时长该按哪套规矩」。
 * 2026-12-15 定稿两条路线各一套口径：
 *
 * | | 代码路线（web-native / remotion / mixed） | 生成路线（canvas / video_generate / video_composite） |
 * |---|---|---|
 * | 时间基准 | **镜时长**（一知识点一镜），TTS 实测可回写镜长 | **生成单元时长**（H3 单段 5–15s，故事板 shot 为叙事拍，`segments` 拆段） |
 * | 镜时长区间 | 建议 2–20s（钩子/转场卡可 1.5–3s） | 单段 5–15s；短拍 <5s 并入相邻同场景镜或作为节拍写进 prompt |
 * | 长镜头 | 不受 15s 限制 | 10–15s 允许，>10s 必须在故事板写 `longShotReason` |
 * | 旁白对齐 | **audio-first（2026-12-17）**：旁白实测是时长权威，镜长 = 实测 + 尾长（0.7s）自动写回；估算语速 5.0 字/秒 | 文字向镜长看齐（重生成贵）：写稿字数 ≤ `镜长 × 4.5 字/秒 × 0.9`，超窗在合成前拒 |
 * | 估算语速 | 5 字/秒（运行时优先实测 4.1–6.9） | 4.5 字/秒（保守，优先实测） |
 *
 * ## 本模块只放纯函数
 *
 * 校验（`durationWarningsForStoryboard`）、回执（`storyboardNarrationAlignment`）、
 * TTS 逐镜预检（`judgeNarrationWindows`）、代码路线实测回写判定（`planShotDurationWriteback`）
 * 都从这里取判据 —— 工具层只负责接线与 IO。
 *
 * 2026-12-17 补全（audio-first 翻转闭环）：
 * - 总时长目标按 ±30% 静默采纳（`judgeAudioFirstTargetDrift`）；
 * - 严格时长显式标记 `meta.strictDuration`（仅存量/显式项目配置；`write_storyboard` 会忽略
 *   模型自行写入的 `strictDuration:true`，防止把代码路线默认的 audio-first 关掉）。
 *
 * 2026-12-25：估算/预检按语言折算「等效字数」（`speechEffectiveChars`）——中文 1 字 = 1 等效字，
 * 英文等拉丁文本按非空白字符 ÷3 折算，避免英文旁白按中文 5 字/秒被误估、误拒。
 */
import type { StoryboardSections, StoryboardShot } from './contracts/storyboard.js'

/** 时长路线：`code` = 代码驱动（web-native / remotion / mixed）；`generation` = 生成模型路线。 */
export type DurationRoute = 'code' | 'generation'

export interface DurationPolicy {
  readonly route: DurationRoute
  readonly label: string
  /** 单镜建议下限（秒）。 */
  readonly minShotSec: number
  /** 单镜建议软上限（秒），超出提示拆镜/拆子动画。 */
  readonly softMaxShotSec: number
  /** 生成单元硬边界（秒）：dialect 仅作展示/规划引用；代码路线不适用模型边界。 */
  readonly unitMinSec: number
  readonly unitMaxSec: number
  /** 长镜头起算（秒），≥ 该值需写 `longShotReason`（仅生成路线强制提示）。 */
  readonly longShotMinSec: number
  /** 旁白估算默认语速（字/秒）。 */
  readonly narrationCps: number
  /** 旁白占镜窗口的舒适比例上限（余量）。 */
  readonly narrationWindowRatio: number
  /** 旁白估算超窗的放行带（超过才拒，仅生成路线拒收）。 */
  readonly narrationToleranceRatio: number
  /** 单句旁白建议字数上限。 */
  readonly maxNarrationCharsPerLine: number
  /** 代码路线 TTS 实测回写：相对偏差上限（仅旧「文字向镜长看齐」兜底路径用；audio-first 不再按偏差拦截）。 */
  readonly writebackMaxDeltaRatio: number
  /** 代码路线 TTS 实测回写：回写后的镜长上限（秒；audio-first 下为软上限，超出只告警不拦截）。 */
  readonly writebackMaxSec: number
  /**
   * 时长权威（2026-12-17 audio-first）：
   * - `'audio'`：旁白实测是时长权威 —— 镜长 = 实测 + `tailSec`，合成后自动写回故事板与镜页声明；
   * - `'planned'`：镜长是权威，文字向它看齐（生成路线，重生成成本高）。
   */
  readonly durationAuthority: 'audio' | 'planned'
  /** audio-first：旁白实测之后追加的静音尾长（秒），给换气/收尾留白。`planned` 路线为 0。 */
  readonly tailSec: number
}

/** 代码路线（web-native / remotion / mixed）：audio-first —— 旁白实测定镜长。 */
export const CODE_DURATION_POLICY: DurationPolicy = {
  route: 'code',
  label: '代码路线',
  minShotSec: 2,
  softMaxShotSec: 20,
  unitMinSec: 1.5,
  unitMaxSec: 20,
  longShotMinSec: 10,
  narrationCps: 5,
  narrationWindowRatio: 0.9,
  narrationToleranceRatio: 0.15,
  maxNarrationCharsPerLine: 18,
  writebackMaxDeltaRatio: 0.15,
  writebackMaxSec: 20,
  durationAuthority: 'audio',
  tailSec: 0.7,
}

/** 生成路线（H3 / video_generate / video_composite）：硬下限 5s（fal 通道），硬上限 15s。 */
export const GENERATION_DURATION_POLICY: DurationPolicy = {
  route: 'generation',
  label: '生成路线',
  minShotSec: 5,
  softMaxShotSec: 15,
  unitMinSec: 5,
  unitMaxSec: 15,
  longShotMinSec: 10,
  narrationCps: 4.5,
  narrationWindowRatio: 0.9,
  narrationToleranceRatio: 0.15,
  maxNarrationCharsPerLine: 18,
  writebackMaxDeltaRatio: 0, // 生成路线不自动回写镜长（重生成成本高，文字向镜长看齐）
  writebackMaxSec: 15,
  durationAuthority: 'planned',
  tailSec: 0,
}

/**
 * 旁白「等效字数」：用于估算/预算预检，不用于展示的字数统计。
 *
 * - 含中文/日文假名/韩文的文本：沿用原口径（trim 后字符数），保持中文 5 字/秒估算不变；
 * - 纯拉丁文本（英文等）：按非空白字符数 ÷ 3 折算（实测英文约 15 字符/秒，对应中文 5 等效字/秒）。
 *
 * 2026-12-25：此前英文 908 字符被按 5 字/秒误估成 181s（实际约 52s），触发 precheck 误拒，
 * 进而诱导 agent 用 tts_voiceover 逐句绕过 audio-first。
 */
const DENSE_SCRIPT_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/u
export function speechEffectiveChars(text: string): number {
  const trimmed = text.trim()
  if (trimmed === '') return 0
  if (DENSE_SCRIPT_RE.test(trimmed)) return trimmed.length
  const nonSpace = trimmed.replace(/\s+/gu, '').length
  return Number((nonSpace / 3).toFixed(2))
}

/**
 * audio-first 开关（`CANVAS_STUDIO_AUDIO_FIRST`，默认开；`0` / `false` / `off` 关闭）。
 * 关闭后代码路线退回旧行为：±15% 且 ≤20s 才回写、旁白向镜长看齐、密度按窗口利用率判。
 */
export function audioFirstEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const raw = (env.CANVAS_STUDIO_AUDIO_FIRST ?? '').trim().toLowerCase()
  return !(raw === '0' || raw === 'false' || raw === 'off')
}

/**
 * 意图卡/规格声明的 route → 时长路线。
 *
 * `web-native` / `remotion` / `mixed` 都是代码驱动（逐镜重渲近乎免费），归 `code`；
 * 未声明 / `canvas` 归 `generation`（H3 等生成模型）。
 */
export function durationRouteOf(route: string | undefined | null): DurationRoute {
  if (route === 'web-native' || route === 'remotion' || route === 'mixed') return 'code'
  return 'generation'
}

export function resolveDurationPolicy(
  route: string | undefined | null,
  audioFirst: boolean = audioFirstEnabled(),
  strictDuration = false,
): DurationPolicy {
  if (durationRouteOf(route) !== 'code') return GENERATION_DURATION_POLICY
  // 严格时长（显式需求）或开关关闭：退回旧代码路线（镜长权威、±15% 才回写、旁白向镜长看齐）
  if (strictDuration || !audioFirst) {
    return { ...CODE_DURATION_POLICY, durationAuthority: 'planned', tailSec: 0 }
  }
  return CODE_DURATION_POLICY
}

// ───────────────────────── 总时长目标漂移（audio-first） ─────────────────────────

/** audio-first：总时长目标相对原目标的无提示静默采纳带（±10%）。 */
export const AUDIO_FIRST_TARGET_DRIFT_NOTE_RATIO = 0.1
/** audio-first：总时长目标相对原目标的静默采纳带（±30%）；超出仍按实测采纳，只给非阻断提示。 */
export const AUDIO_FIRST_TARGET_DRIFT_SILENT_RATIO = 0.3

export type AudioFirstTargetDriftTier = 'silent' | 'note' | 'hint'

export interface AudioFirstTargetDriftVerdict {
  /** |实测总时长 − 原目标| / 原目标。 */
  readonly driftRatio: number
  /** silent（≤10% 不出声）/ note（10%–30% 采纳 + 提示）/ hint（>30% 采纳 + 提示，不阻断）。 */
  readonly tier: AudioFirstTargetDriftTier
  /** 是否把目标总时长更新为实测总时长（audio-first 下音频是事实；超 30% 也只提示不阻断）。 */
  readonly adopt: boolean
  /** 采纳后的目标总时长（两位小数）。 */
  readonly nextTargetSec: number
}

/**
 * audio-first：按旁白实测总时长判定是否更新 `meta.targetDuration`（纯函数）。
 *
 * 规则（2026-12-22 拍板）：目标随实测走 ——
 * - 偏差 ≤10%：静默采纳（不出提示）；
 * - 偏差 10%–30%：采纳并给一条非阻断提示；
 * - 偏差 >30%：仍采纳（否则下游交付断言必红），只给提示、不报错不阻断。
 * 目标 / 实测非正数返回 undefined（无从判定）。
 */
export function judgeAudioFirstTargetDrift(
  targetSec: number,
  measuredTotalSec: number,
): AudioFirstTargetDriftVerdict | undefined {
  if (!(targetSec > 0) || !(measuredTotalSec > 0)) return undefined
  const driftRatio = Math.abs(measuredTotalSec - targetSec) / targetSec
  const tier: AudioFirstTargetDriftTier = driftRatio <= AUDIO_FIRST_TARGET_DRIFT_NOTE_RATIO
    ? 'silent'
    : driftRatio <= AUDIO_FIRST_TARGET_DRIFT_SILENT_RATIO ? 'note' : 'hint'
  return {
    driftRatio: Number(driftRatio.toFixed(4)),
    tier,
    adopt: true,
    nextTargetSec: Math.round(measuredTotalSec * 100) / 100,
  }
}

/**
 * audio-first：旁白实测时长 → 镜长（纯函数）。
 *
 * 代码路线（`durationAuthority === 'audio'`）：`镜长 = 实测 + tailSec`，按帧向上取整
 * （避免旁白比画面多出零点几帧被截尾）。生成路线（`planned`）返回 `undefined` ——
 * 由「文字向镜长看齐」的旧路径处理，行为不变。
 */
export function resolveShotDurationFromAudio(
  audioSec: number,
  policy: DurationPolicy,
  fps = 30,
): number | undefined {
  if (policy.durationAuthority !== 'audio') return undefined
  if (!(audioSec > 0)) return undefined
  const raw = audioSec + Math.max(0, policy.tailSec)
  if (!(fps > 0)) return Number(raw.toFixed(2))
  const frames = Math.ceil(raw * fps - 1e-6)
  return Number((frames / fps).toFixed(2))
}

/** 旁白单句估算时长（秒）。`speed` 为全片统一倍率（缺省 1）。 */
export function estimateLineSeconds(text: string, policy: DurationPolicy, speed = 1): number {
  const chars = speechEffectiveChars(text)
  if (chars === 0) return 0
  const rate = policy.narrationCps * (Number.isFinite(speed) && speed > 0 ? speed : 1)
  return Number((chars / rate).toFixed(2))
}

/** 镜窗口最多放多少字（按 `窗口 × 语速 × 0.9 × speed`，向下取整）。 */
export function narrationCharCap(windowSec: number, policy: DurationPolicy, speed = 1): number {
  if (!(windowSec > 0)) return 0
  const rate = policy.narrationCps * (Number.isFinite(speed) && speed > 0 ? speed : 1)
  return Math.max(0, Math.floor(windowSec * policy.narrationWindowRatio * rate))
}

/** 把这条旁白塞进窗口所需的建议 `speed`（向上取到 0.01，至少 1）。 */
export function suggestedSpeedForWindow(text: string, windowSec: number, policy: DurationPolicy): number {
  if (!(windowSec > 0)) return 1
  const estimate = estimateLineSeconds(text, policy, 1)
  const safeWindow = windowSec * policy.narrationWindowRatio
  if (estimate <= safeWindow) return 1
  return Math.max(1, Math.ceil((estimate / safeWindow) * 100) / 100)
}

export type NarrationWindowTier = 'ok' | 'tight' | 'over'

export interface NarrationWindowVerdict {
  readonly chars: number
  /** 估算时长（秒，按当前 speed 折算）。 */
  readonly estimateSec: number
  readonly windowSec: number
  /** estimate / window。 */
  readonly ratio: number
  readonly tier: NarrationWindowTier
  /** 超出窗口的秒数（未超为 0）。 */
  readonly overBySec: number
  /** 塞进窗口最多多少字（含 0.9 余量）。 */
  readonly maxChars: number
  /** 塞进窗口需要的建议 speed（已够则 1）。 */
  readonly suggestedSpeed: number
}

/**
 * 判一句旁白相对镜窗口的宽紧（纯函数）。
 *
 * - `ok`：估算 ≤ 窗口 × 0.9；
 * - `tight`：超出舒适窗口但 ≤ 窗口 × 1.15（提示余量不足）；
 * - `over`：超过 窗口 × 1.15（生成路线合成前拒收的阈值）。
 */
export function judgeNarrationLineWindow(input: {
  readonly text: string
  readonly windowSec: number
  readonly policy: DurationPolicy
  readonly speed?: number | undefined
}): NarrationWindowVerdict {
  const chars = input.text.trim().length
  const effectiveChars = speechEffectiveChars(input.text)
  const estimateSec = estimateLineSeconds(input.text, input.policy, input.speed ?? 1)
  const windowSec = input.windowSec > 0 ? input.windowSec : 0
  const ratio = windowSec > 0 ? estimateSec / windowSec : 0
  const tier: NarrationWindowTier = ratio <= input.policy.narrationWindowRatio
    ? 'ok'
    : ratio <= 1 + input.policy.narrationToleranceRatio ? 'tight' : 'over'
  // maxChars 是给模型看的原文字符预算：中文 ≈ 等效字数；英文按同一文本的 字符/等效字 比例换算。
  const effectiveCap = narrationCharCap(windowSec, input.policy, input.speed ?? 1)
  const rawPerEffective = effectiveChars > 0 ? chars / effectiveChars : 1
  return {
    chars,
    estimateSec,
    windowSec,
    ratio: Number(ratio.toFixed(3)),
    tier,
    overBySec: Number(Math.max(0, estimateSec - windowSec).toFixed(2)),
    maxChars: Math.ceil(effectiveCap * rawPerEffective),
    suggestedSpeed: suggestedSpeedForWindow(input.text, windowSec, input.policy),
  }
}

// ───────────────────────────── 故事板时长校验 ─────────────────────────────

interface FlatShot {
  readonly sceneId: string
  readonly shot: StoryboardShot
}

function flattenShots(sections: StoryboardSections): FlatShot[] {
  const out: FlatShot[] = []
  for (const scene of sections['04_storyboard'].scenes) {
    for (const shot of scene.shots) out.push({ sceneId: scene.id, shot })
  }
  return out
}

/** 找到某句旁白所属的 shot（先 line.shotRef，再 shot.narrationRef 反查）。 */
function shotOfNarrationLine(
  line: { readonly id: string; readonly shotRef?: string },
  shots: readonly FlatShot[],
): StoryboardShot | undefined {
  if (line.shotRef !== undefined && line.shotRef !== '') {
    const hit = shots.find((entry) => entry.shot.id === line.shotRef)
    if (hit !== undefined) return hit.shot
  }
  return shots.find((entry) => entry.shot.narrationRef === line.id)?.shot
}

/**
 * 故事板按路线的时长/旁白对齐告警（只 warning，不阻断；`[时长]` 前缀供回执分组）。
 *
 * 调用方（`validateForSeed`）仅在传入 `route` 时调用，存量测试/旧调用不传 route 行为不变。
 */
export function durationWarningsForStoryboard(
  sections: StoryboardSections,
  options: { readonly route: string | undefined | null; readonly strictDuration?: boolean },
): string[] {
  const policy = resolveDurationPolicy(options.route, undefined, options.strictDuration === true)
  const warnings: string[] = []
  const shots = flattenShots(sections)

  for (const { shot } of shots) {
    const label = shot.id || '(未编号)'
    const duration = shot.duration
    if (!(duration > 0)) continue
    const segments = shot.segments

    if (policy.route === 'code') {
      if (policy.durationAuthority === 'audio') {
        if (duration < policy.minShotSec) {
          warnings.push(`[时长] shot ${label} 时长 ${duration}s 低于代码路线建议下限 ${String(policy.minShotSec)}s（audio-first：已按旁白实测写回；仅提示，不阻断）`)
        }
        if (duration > policy.softMaxShotSec) {
          warnings.push(`[时长] shot ${label} 时长 ${duration}s 超过代码路线软上限 ${String(policy.softMaxShotSec)}s（audio-first：已按旁白实测写回；仅提示，不阻断）`)
        }
      } else if (duration < policy.minShotSec) {
        warnings.push(`[时长] shot ${label} 时长 ${duration}s 低于代码路线建议下限 ${String(policy.minShotSec)}s（钩子/转场卡可 1.5–3s，其余一知识点一镜建议 2–20s）`)
      } else if (duration > policy.softMaxShotSec) {
        warnings.push(`[时长] shot ${label} 时长 ${duration}s 超过代码路线软上限 ${String(policy.softMaxShotSec)}s：建议拆镜或拆成同屏子动画（仍按一知识点一镜）`)
      }
    } else {
      if (segments !== undefined && segments.length > 0) {
        segments.forEach((segment, index) => {
          if (segment.duration < policy.unitMinSec) {
            warnings.push(`[时长] shot ${label} 分段 #${String(index)} 时长 ${segment.duration}s 低于生成下限 ${String(policy.unitMinSec)}s（fal 通道会钳到 ${String(policy.unitMinSec)}s）—— 并入相邻段或改代码卡`)
          }
          if (segment.duration > policy.unitMaxSec) {
            warnings.push(`[时长] shot ${label} 分段 #${String(index)} 时长 ${segment.duration}s 超过单段生成上限 ${String(policy.unitMaxSec)}s：继续拆段或用更长模型；单段要贴合模型窗口`)
          }
        })
        const segSum = Math.round(segments.reduce((sum, seg) => sum + seg.duration, 0) * 100) / 100
        if (Math.abs(segSum - duration) > 0.1) {
          warnings.push(`[时长] shot ${label} 的 segments 之和 ${segSum.toFixed(1)}s 与 shot.duration ${duration.toFixed(1)}s 不一致（改 segments 时 duration 应取各段之和）`)
        }
      } else if (duration > policy.softMaxShotSec) {
        warnings.push(`[时长] shot ${label} 单段 ${duration.toFixed(1)}s 超过生成上限 ${String(policy.softMaxShotSec)}s：请用 segments 拆段（如 9+9，后段用前段尾帧衔接）`)
      } else if (duration < policy.minShotSec) {
        warnings.push(`[时长] shot ${label} 时长 ${duration}s 低于生成单元下限 ${String(policy.minShotSec)}s：可并入相邻同场景镜作为节拍（prompt 写 [Shot N]），或改代码卡；单独生成会被补到 ${String(policy.minShotSec)}s 再剪`)
      }
      if (duration > policy.longShotMinSec && segments === undefined) {
        if (shot.longShotReason === undefined || shot.longShotReason.trim() === '') {
          warnings.push(`[时长] shot ${label} 时长 ${duration.toFixed(1)}s 属于长镜头（>${String(policy.longShotMinSec)}s）：请写 longShotReason（单一连续运镜、不切镜），prompt 里明确一镜到底`)
        }
      }
    }
  }

  for (const line of sections['03_narration'].lines) {
    if (line.text.trim() === '') continue
    const shot = shotOfNarrationLine(line, shots)
    if (shot === undefined) continue
    if (!(shot.duration > 0)) continue
    // audio-first：镜长由 TTS 实测 + 尾长决定，写故事板阶段不再拿「估算字数 vs 镜窗口」互相卡。
    if (policy.durationAuthority === 'audio') continue
    const verdict = judgeNarrationLineWindow({ text: line.text, windowSec: shot.duration, policy })
    if (verdict.tier !== 'ok') {
      const pct = Math.round(verdict.ratio * 100)
      const over = Math.max(0, Number((verdict.estimateSec - shot.duration).toFixed(1)))
      const codeHint = policy.route === 'code'
        ? `删到约 ${String(verdict.maxChars)} 字 / 提速 speed≈${String(verdict.suggestedSpeed)} / 改镜长（合成后实测在 ±${String(Math.round(policy.writebackMaxDeltaRatio * 100))}% 且 ≤${String(policy.writebackMaxSec)}s 内会自动回写）`
        : `删到约 ${String(verdict.maxChars)} 字 / 传 speed≈${String(verdict.suggestedSpeed)} / 用 write_storyboard patch 加长该镜（≤${String(policy.unitMaxSec)}s）`
      warnings.push(
        `[时长] 旁白 ${line.id}（${String(verdict.chars)} 字）估算 ${verdict.estimateSec.toFixed(1)}s，`
        + (over > 0 ? `超过` : `接近/超出舒适窗口`) + `镜 ${shot.id} 窗口 ${shot.duration.toFixed(1)}s 的 ${String(pct)}%：${codeHint}`
        + (verdict.tier === 'over' && policy.route === 'generation' ? '（生成路线超窗会在 TTS 合成前拒收）' : ''),
      )
    }
    if (line.duration > 0 && Math.abs(line.duration - shot.duration) / shot.duration > policy.narrationToleranceRatio) {
      const diffPct = Math.round((Math.abs(line.duration - shot.duration) / shot.duration) * 100)
      warnings.push(`[时长] 旁白 ${line.id} 声明 duration ${line.duration.toFixed(1)}s 与所属镜 ${shot.id} 的 ${shot.duration.toFixed(1)}s 不一致（差 ${String(diffPct)}%）：写故事板时两处要同步`)
    }
  }

  return warnings
}

/**
 * 故事板逐镜「旁白估算 vs 镜窗口」对齐表（`write_storyboard` 回执用）。
 * 只列挂了旁白的 shot；无旁白/已对齐全绿的也照样给出数字，便于模型一次改对。
 */
export function storyboardNarrationAlignment(
  sections: StoryboardSections,
  route: string | undefined | null,
  strictDuration = false,
): string[] {
  const policy = resolveDurationPolicy(route, undefined, strictDuration)
  const shots = flattenShots(sections)
  const linesByShot = new Map<string, typeof sections['03_narration']['lines']>()
  for (const line of sections['03_narration'].lines) {
    if (line.text.trim() === '') continue
    const shot = shotOfNarrationLine(line, shots)
    if (shot === undefined) continue
    const list = linesByShot.get(shot.id) ?? []
    linesByShot.set(shot.id, [...list, line])
  }
  const out: string[] = []
  for (const { shot } of shots) {
    const linked = linesByShot.get(shot.id)
    if (linked === undefined || linked.length === 0 || !(shot.duration > 0)) continue
    for (const line of linked) {
      if (policy.durationAuthority === 'audio') {
        // audio-first：镜长估算仅作预览；TTS 合成后按实测 + 尾长自动确定。
        const chars = line.text.trim().length
        const estimateSec = estimateLineSeconds(line.text, policy)
        const expectedShot = resolveShotDurationFromAudio(estimateSec, policy) ?? estimateSec + policy.tailSec
        out.push(
          `· ${shot.id} 镜 ${shot.duration.toFixed(1)}s（估算）· 旁白 ${line.id} ${String(chars)} 字 ≈ ${estimateSec.toFixed(1)}s（${String(policy.narrationCps)} 字/秒）`
          + ` → 预计镜长 ${expectedShot.toFixed(1)}s（实测 + ${policy.tailSec.toFixed(1)}s 尾；TTS 后按实测确定）`,
        )
        continue
      }
      const verdict = judgeNarrationLineWindow({ text: line.text, windowSec: shot.duration, policy })
      const margin = Number((shot.duration - verdict.estimateSec).toFixed(1))
      const head = `· ${shot.id} 镜 ${shot.duration.toFixed(1)}s · 旁白 ${line.id} ${String(verdict.chars)} 字 ≈ ${verdict.estimateSec.toFixed(1)}s（${String(policy.narrationCps)} 字/秒）`
      if (verdict.tier === 'ok') {
        out.push(`${head} · 余量 +${margin.toFixed(1)}s`)
      } else {
        const overBy = Number((verdict.estimateSec - shot.duration).toFixed(1))
        out.push(
          `${head} · ⚠ ${verdict.tier === 'over' ? '超窗' : '偏紧'} ${verdict.ratio >= 1 ? `+${Math.max(0, overBy).toFixed(1)}s` : `${String(Math.round(verdict.ratio * 100))}%`}`
          + ` → 删到约 ${String(verdict.maxChars)} 字 / speed≈${String(verdict.suggestedSpeed)}`
          + (policy.route === 'code' ? '（代码路线实测 ±15% 且 ≤20s 内自动回写）' : '（生成路线超 15% 会在合成前拒收）'),
        )
      }
    }
  }
  return out
}

// ───────────────────────────── TTS 逐镜预检 ─────────────────────────────

export interface NarrationWindowInput {
  readonly text: string
  /** 所属镜窗口（秒）；没有绑定镜/没有镜时长时 undefined（跳过窗口判定）。 */
  readonly windowSec?: number | undefined
  readonly shotId?: string | undefined
}

export interface NarrationWindowsVerdict {
  /** 生成路线超窗拒收文案（null = 放行）；不含任何已花额度措辞以外的副作用。 */
  readonly rejectMessage: string | null
  /** 放行时附带回执的提示（偏紧 / 代码路线待回写等）。 */
  readonly warnings: string[]
}

/**
 * TTS 合成前的逐镜窗口预检（在花钱之前）。
 *
 * - 生成路线：任一句 `over`（估算 > 窗口 × 1.15）→ 整批拒收（`rejectMessage`），一段都不合成；
 *   `tight` 放行并带警告。
 * - 代码路线：不拒收（合成后按实测回写镜长），只对 `tight`/`over` 给提示。
 */
export function judgeNarrationWindows(input: {
  readonly lines: readonly NarrationWindowInput[]
  readonly policy: DurationPolicy
  readonly speed?: number | undefined
}): NarrationWindowsVerdict {
  const warnings: string[] = []
  if (input.policy.durationAuthority === 'audio') {
    // audio-first（2026-12-17）：镜长随实测走，不再拿「估算字数 vs 镜窗口」拦截/提示；
    // 只留单句长度合理性提示（过短知识点薄 / 过长字幕放不下），绝不拒收。
    input.lines.forEach((line, index) => {
      // 2026-12-26（W0 强化 P0-4）：长度提示按**等效字数**判（英文等拉丁文本 ÷3），
      // 否则 118 字符的英文句会被按 raw chars 误报「>60 字偏长」（真机 fbcb02a4 9 段里 7 段、
      // f7d4860b 14 段里 8 段），把 W0 回执淹成噪音。
      const chars = speechEffectiveChars(line.text)
      if (chars <= 0) return
      const shotLabel = line.shotId === undefined || line.shotId === '' ? `第 ${String(index + 1)} 段` : `第 ${String(index + 1)} 段（镜 ${line.shotId}）`
      if (chars > 60) {
        warnings.push(
          `⚠ 时长：${shotLabel} 旁白 ${String(chars)} 等效字偏长（>60 等效字）—— 仅提示、不拦截；`
          + 'audio-first 下镜长按实测自动确定，本次照常合成，无需重试。',
        )
      } else if (chars < 8) {
        warnings.push(
          `⚠ 时长：${shotLabel} 旁白仅 ${String(chars)} 等效字，知识点太薄（仅提示、不拦截）。`,
        )
      }
    })
    return { rejectMessage: null, warnings }
  }
  const blocking: string[] = []
  input.lines.forEach((line, index) => {
    const windowSec = line.windowSec
    if (windowSec === undefined || !(windowSec > 0)) return
    if (line.text.trim() === '') return
    const verdict = judgeNarrationLineWindow({ text: line.text, windowSec, policy: input.policy, speed: input.speed })
    if (verdict.tier === 'ok') return
    const shotLabel = line.shotId === undefined || line.shotId === '' ? `第 ${String(index + 1)} 段` : `第 ${String(index + 1)} 段（镜 ${line.shotId}）`
    const ratioPct = Math.round(verdict.ratio * 100)
    if (verdict.tier === 'over') {
      blocking.push(
        `${shotLabel}：${String(verdict.chars)} 字估算 ${verdict.estimateSec.toFixed(1)}s > 镜窗口 ${windowSec.toFixed(1)}s（${String(ratioPct)}%）`,
      )
      if (input.policy.route === 'code') {
        warnings.push(
          `⚠ 时长：${shotLabel} 旁白估算 ${verdict.estimateSec.toFixed(1)}s 超出镜窗口 ${windowSec.toFixed(1)}s（${String(ratioPct)}%）——`
          + `代码路线不拦截；合成后实测在 ±${String(Math.round(input.policy.writebackMaxDeltaRatio * 100))}% 且 ≤${String(input.policy.writebackMaxSec)}s 内会自动回写镜长，`
          + `超出范围请删到约 ${String(verdict.maxChars)} 字 / speed≈${String(verdict.suggestedSpeed)} / 改镜长。`,
        )
      }
      return
    }
    warnings.push(
      `⚠ 时长：${shotLabel} 旁白估算 ${verdict.estimateSec.toFixed(1)}s 偏紧（镜窗口 ${windowSec.toFixed(1)}s 的 ${String(ratioPct)}%）——`
      + `建议删到约 ${String(verdict.maxChars)} 字 / speed≈${String(verdict.suggestedSpeed)}`
      + (input.policy.route === 'code' ? '（代码路线合成后按实测自动回写镜长）' : '（超过 15% 会在合成前被拒）') + '。',
    )
  })

  if (blocking.length > 0 && input.policy.route === 'generation') {
    const details = input.lines
      .map((line, index) => {
        if (line.windowSec === undefined || !(line.windowSec > 0) || line.text.trim() === '') return null
        const verdict = judgeNarrationLineWindow({ text: line.text, windowSec: line.windowSec, policy: input.policy, speed: input.speed })
        if (verdict.tier !== 'over') return null
        const shotLabel = line.shotId === undefined || line.shotId === '' ? `第 ${String(index + 1)} 段` : `第 ${String(index + 1)} 段（镜 ${line.shotId}）`
        const suggested = verdict.suggestedSpeed
        return `· ${shotLabel}：${String(verdict.chars)} 字 ≈ ${verdict.estimateSec.toFixed(1)}s，镜窗口 ${line.windowSec.toFixed(1)}s`
          + `（超 ${String(Math.round((verdict.ratio - 1) * 100))}%）→ 删到约 ${String(verdict.maxChars)} 字 / speed≥${String(suggested)} / 用 write_storyboard patch 加长该镜（≤${String(input.policy.unitMaxSec)}s）`
      })
      .filter((line): line is string => line !== null)
    return {
      rejectMessage:
        `⛔ 逐镜旁白超窗，**本次一段都没有合成，额度未花**（生成路线要求文字向镜长看齐）：\n${details.join('\n')}\n`
        + '三选一：① 删稿到每镜上限字数；② 传全片统一 `speed`（注意是一次 `tts_narration` 全片一个倍率，不是逐句）；'
        + '③ 若确需更长的镜，用 write_storyboard patch 加长该镜（单段 ≤15s）再配旁白。'
        + '⛔ 不要改用 tts_voiceover 逐段合成绕过逐镜预检。',
      warnings,
    }
  }
  return { rejectMessage: null, warnings }
}

// ───────────────────────────── 代码路线 TTS 实测回写 ─────────────────────────────

export interface ShotDurationWritebackEntry {
  readonly shotId: string
  readonly plannedSec: number
  readonly actualSec: number
}

export interface ShotDurationWritebackPlan {
  readonly updates: readonly { readonly shotId: string; readonly plannedSec: number; readonly actualSec: number }[]
  readonly notes: readonly string[]
  readonly warnings: readonly string[]
}

/**
 * 代码路线：按 TTS ffprobe 实测时长判定能否回写镜长（纯函数）。
 *
 * 规则（2026-12-15 拍板）：实测落在 [minShotSec, writebackMaxSec]（2–20s）且相对偏差
 * ≤ `writebackMaxDeltaRatio`（±15%）才自动写回；超出只告警、不动故事板。
 */
export function planShotDurationWriteback(
  entries: readonly ShotDurationWritebackEntry[],
  policy: DurationPolicy,
): ShotDurationWritebackPlan {
  const updates: { shotId: string; plannedSec: number; actualSec: number }[] = []
  const notes: string[] = []
  const warnings: string[] = []
  if (policy.writebackMaxDeltaRatio <= 0) {
    return { updates, notes, warnings }
  }
  for (const entry of entries) {
    if (!(entry.plannedSec > 0) || !(entry.actualSec > 0)) continue
    const delta = Number((entry.actualSec - entry.plannedSec).toFixed(2))
    const ratio = Math.abs(delta) / entry.plannedSec
    if (entry.actualSec < policy.minShotSec) {
      warnings.push(
        `时长回写未执行：镜 ${entry.shotId} 旁白实测 ${entry.actualSec.toFixed(1)}s 低于代码路线镜长下限 ${String(policy.minShotSec)}s —— 确认是否接受短镜，必要时 write_storyboard patch 手动调整。`,
      )
      continue
    }
    if (entry.actualSec > policy.writebackMaxSec) {
      warnings.push(
        `时长回写未执行：镜 ${entry.shotId} 旁白实测 ${entry.actualSec.toFixed(1)}s 超过代码路线回写上限 ${String(policy.writebackMaxSec)}s —— 请删稿 / 提速 / 拆镜后重配。`,
      )
      continue
    }
    if (ratio > policy.writebackMaxDeltaRatio) {
      warnings.push(
        `时长回写未执行：镜 ${entry.shotId} 旁白实测 ${entry.actualSec.toFixed(1)}s vs 计划 ${entry.plannedSec.toFixed(1)}s 偏差 ${String(Math.round(ratio * 100))}%，`
        + `超过 ±${String(Math.round(policy.writebackMaxDeltaRatio * 100))}% —— 未自动改镜长；可手动 patch 镜长或调 speed 后重配。`,
      )
      continue
    }
    if (Math.abs(delta) < 0.05) {
      notes.push(`时长对齐：镜 ${entry.shotId} 旁白实测 ${entry.actualSec.toFixed(1)}s ≈ 计划 ${entry.plannedSec.toFixed(1)}s，无需回写。`)
      continue
    }
    updates.push({ shotId: entry.shotId, plannedSec: entry.plannedSec, actualSec: entry.actualSec })
  }
  return { updates, notes, warnings }
}

// ───────────────────────────── audio-first：旁白实测 → 镜长 ─────────────────────────────

export interface ShotAudioDurationEntry {
  readonly shotId: string
  readonly plannedSec: number
  /** TTS ffprobe 实测时长（秒）；同一镜多段时为各段之和。 */
  readonly audioSec: number
}

/**
 * audio-first（代码路线）：按旁白实测决定镜长（纯函数）。
 *
 * 与旧 `planShotDurationWriteback` 的本质差别：**不再按偏差 ±15% 拦截**。
 * 音频是事实 —— 实测 7.9s 的旁白配了 8.0s 的镜，新镜长就是 7.9 + 0.7 = 8.6s；
 * 实测 24s 也照样写回（只告警建议拆镜），绝不留下「故事板说 8s、音频 24s」的分叉。
 * 只有过短（<1.5s）与超软上限（>20s）给保护性告警。
 */
export function planShotDurationFromAudio(
  entries: readonly ShotAudioDurationEntry[],
  policy: DurationPolicy,
  fps = 30,
): ShotDurationWritebackPlan {
  const updates: { shotId: string; plannedSec: number; actualSec: number }[] = []
  const notes: string[] = []
  const warnings: string[] = []
  if (policy.durationAuthority !== 'audio') return { updates, notes, warnings }
  const softMinSec = 1.5
  for (const entry of entries) {
    if (!(entry.audioSec > 0)) continue
    const nextSec = resolveShotDurationFromAudio(entry.audioSec, policy, fps)
    if (nextSec === undefined) continue
    if (nextSec < softMinSec) {
      warnings.push(
        `镜 ${entry.shotId} 旁白实测 ${entry.audioSec.toFixed(2)}s + ${policy.tailSec.toFixed(1)}s 尾 = ${nextSec.toFixed(2)}s，`
        + `低于建议下限 ${softMinSec.toFixed(1)}s：已按实测写回（仅提示，不阻断）。`,
      )
    }
    if (nextSec > policy.writebackMaxSec) {
      warnings.push(
        `镜 ${entry.shotId} 旁白实测 ${entry.audioSec.toFixed(2)}s + ${policy.tailSec.toFixed(1)}s 尾 = ${nextSec.toFixed(2)}s，`
        + `超过软上限 ${String(policy.writebackMaxSec)}s：已按实测写回（音频是事实；仅提示，不阻断）。`,
      )
    }
    if (Math.abs(nextSec - entry.plannedSec) < 0.05) {
      notes.push(
        `时长对齐：镜 ${entry.shotId} 旁白实测 ${entry.audioSec.toFixed(2)}s + ${policy.tailSec.toFixed(1)}s = ${nextSec.toFixed(2)}s ≈ 计划 ${entry.plannedSec.toFixed(2)}s，无需改镜长。`,
      )
      continue
    }
    updates.push({ shotId: entry.shotId, plannedSec: entry.plannedSec, actualSec: nextSec })
  }
  return { updates, notes, warnings }
}
