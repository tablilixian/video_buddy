/**
 * 多段旁白批量合成（`tts_narration` 的能力层）。
 *
 * ## 它解决的问题
 *
 * 一条 60 秒片子的旁白通常 5–10 句。此前 agent 要手工做六件事：造音色锚 → 拆段 →
 * 串行调 N 次 `tts_voiceover` → 读 N 条真值时长 → **手算累加帧号** → 抄成
 * `audio.voiceOver[]`。其中三件是额度或正确性的高风险点：
 *
 * | 步骤 | 失败后果 |
 * |---|---|
 * | 忘传 `refaudio` | 每句一个音色（实测同一 instruct 连发 3 次，基频极差 45%） |
 * | 手算帧号 | 叠字或错位，且只有整片渲完才发现 |
 * | 抄成 `@ref` | `validateAssetRefField` 直接拒收，白渲一次 |
 *
 * 本模块把前三件事收进代码：**锚由参数形状强制存在**（不给 `voice.refaudio` 就拿首段
 * 当锚）、**帧号只由 `planVoiceTimeline` 算**、**`src` 只从产物 URL 取**。
 *
 * ## 分层与可测性
 *
 * 依赖注入 `synthesize` / `resolveHandle` / `measureCharsPerSecond`，本模块不碰网络 ——
 * 单测可以喂一个「固定返回 2.0s」的假合成器，把排期与锚传递逐条钉死。对 `ProjectRegistry`
 * 只有 type import（`readMeasuredNarrationCps` 读的是本地画布文件），运行时零依赖。
 *
 * ## 一个必须如实告知用户的限制：**不是事务**
 *
 * 第 k 段失败时前 k-1 段已落画布、额度已花。回滚节点**不退积分**，所以这里不做
 * 「整体重试」——只把已完成段的活动节点列进报错，让模型用剩余文本续跑。
 */

import type { SpeechParams, SpeechResult } from './generate.js'
import type { ProjectRegistry } from './projects.js'
import { throwError } from './error-system.js'
import { placeholderParamReason } from './text-guard.js'
import { narrationCacheKeyOf, type SpeechCacheEntry } from './tts-cache.js'
import { speechAnchorIdentity } from './speech-slot.js'
import { speechEffectiveChars } from './duration-policy.js'
import './errors/catalog.js'
import {
  DEFAULT_VOICE_GAP_SECONDS,
  MAX_NARRATION_LINES,
  isVoiceFps,
  planVoiceTimeline,
  totalVoiceFrames,
  voiceOverEntries,
  type VoiceClipTiming,
  type VoiceFps,
  type VoiceOverEntry,
} from './voice-timeline.js'

/** 一段待合成的旁白。 */
export interface NarrationLine {
  /** 要念的文本（不能为空）。 */
  text: string
  /** 本段之前的间隔（秒，覆盖全局 `gapSeconds`）。负数 = 与上一段重叠。 */
  gapSeconds?: number
  /** 本段的声音设计（覆盖 `voice.instructPrompt`；一般不必逐段写）。 */
  instructPrompt?: string
  /**
   * 这一段所属的分镜卡节点 id（**已解析**，`shotRef` 的解析在 Host 侧完成）。
   *
   * D-08（2026-11-24）：逐句绑镜。此前 `lines[]` 只有文本，整批旁白落下来
   * `sourceIds` 全空 ⇒ 判不到镜 ⇒ 历程视图「一行一镜」里永远缺配音格，配音全卡在
   * 「音频」节。这里只负责把已解析的 id 递给 `synthesize`（由 `generateSpeech`
   * 并入 `sourceIds` + `generationPrompt.shotNodeIds`），本模块不解析、不读画布。
   */
  shotNodeIds?: string[]
}

/** 整条旁白的音色设定（**锚**就在这里）。 */
export interface NarrationVoice {
  /** 声音设计指令（七维：语言/性别/年龄/语气/情感/语速/方言）。全片一份，逐段复用。 */
  instructPrompt?: string
  /**
   * 音色锚（已解析成后端可用的 Drama 句柄）。**缺省 = 拿第一段当锚**：先合成第一段，
   * 再把它的句柄喂给后面每一段（零额外合成）。
   */
  refaudio?: string
  /**
   * 音色锚的**稳定身份**（D7）：`node:<id>@<revision>` / `lib:<id>` / `local:<file>`。
   * 缓存 key 与续跑对账只认它，不认会过期的后端句柄或模型换一种写法（@ref vs 节点 id）。
   */
  refaudioIdentity?: string
}

/** `generateNarration` 入参。 */
export interface NarrationParams {
  lines: readonly NarrationLine[]
  voice?: NarrationVoice
  /** 成片 fps（必须与 manifest `meta.fps` 一致）。 */
  fps: VoiceFps
  /** 第一段的起始帧。缺省 0。 */
  startFrame?: number
  /** 全局段间隔（秒）。缺省 {@link DEFAULT_VOICE_GAP_SECONDS}。 */
  gapSeconds?: number
  /** 全片统一的语速倍率（宿主 ffmpeg 后处理，非后端参数）。 */
  speed?: number
  /** 全片统一的音高偏移（半音，宿主 ffmpeg 后处理）。 */
  pitchSemitones?: number
  /**
   * 目标时长上限（秒）——**预检用**，不改变成片时长。
   *
   * 默认（生成路线 / `strictDuration` / `AUDIO_FIRST=0`）：超了就抛错且**一段都不合成**
   * （额度一分不花）。真机 2026-12-03：26.2s 旁白配 20s 目标，合成完才在混音阶段被拒，
   * 两段额度和两张卡白花；随后缩短重配 18.7s 才过。这个参数就是为那一次加的：先在纸上算，
   * 别在账上算。
   *
   * 代码路线 audio-first（{@link audioFirst} = true）下它只用于给中性 `ℹ` 提示，不拒收。
   */
  maxSeconds?: number
  /**
   * 代码路线 audio-first（2026-12-17 口径，2026-12-22 补回执文案）：
   * 旁白实测是时长权威 —— 预算估算超出只给中性确定性 `ℹ` 提示，**不拒收、不记拆批台账**，
   * 也不教「提速 / 删到约 N 字 / 改目标时长 / 重配」重试（镜长与目标随实测回写与同步）。
   * 缺省 false = 旧口径（生成路线 / `strictDuration` / `AUDIO_FIRST=0` 保留预算预检拒收）。
   */
  audioFirst?: boolean
  /**
   * 拆批台账的键（= 项目 id）。给了才做「拆成多次调用合计不放宽预算」的判定；
   * 不给 = 无状态（单测 / 旧调用方）。
   */
  budgetKey?: string
}

/** 合成结果 + 内部修订号（`generateSpeech` 返回；不进对外工具 schema）。 */
export interface NarrationSpeechResult extends SpeechResult {
  generationId?: string
}

/** 注入依赖（Host 侧由 `host-tools.ts` 供货，单测给桩）。 */
export interface NarrationDeps {
  /** 合成一段（内部走 `generateSpeech`，产物落画布音频节点）。 */
  synthesize: (params: SpeechParams) => Promise<NarrationSpeechResult>
  /** 把画布音频节点换成可作 `refaudio` 的后端句柄（锚复用用）。 */
  resolveHandle: (nodeId: string) => Promise<string>
  /**
   * 本项目的实测语速（字/秒），预算预检优先用它估算；样本不足 / 读不了返回 `undefined`
   * （Host 侧接 {@link readMeasuredNarrationCps}）。不给 = 一律按默认语速估。
   */
  measureCharsPerSecond?: () => Promise<number | undefined> | undefined
  /**
   * CV-502 · E：按「文本 + 音色」key 读/写已合成段的真值（节点 / URL / 时长）。
   * 不提供 = 旧行为（每段都合成）；读取异常一律当 miss。
   */
  cacheGet?: (key: string) => Promise<SpeechCacheEntry | undefined>
  cacheSet?: (key: string, entry: SpeechCacheEntry) => Promise<void>
}

/**
 * 估算用的默认语速（字/秒）。
 *
 * CV-502 · S5（拍板 D4）：原值 4 是「中文中速」的保守经验值。真机 2026-12-04 实测同一条
 * 音色 **6.85 字/秒** —— 低估 41% 的后果不是「多留了余量」，而是把放得下的 373 字稿子拒了，
 * 模型只能删稿、拆批绕过，还白合成了 170.8s 的额度。现在：
 * - 默认 **5.0**（无实测样本时的折中：同一后端不同音色实测过 4.1–6.9）；
 * - **优先用本项目的实测语速**（`measureNarrationCps` 从画布上已合成的配音节点反推）；
 * - 估算**乘 `speed`**（提速 1.2 倍 = 同样的字只占 1/1.2 的时间）。
 *
 * 它**仍然只是估算**：真实时长由后端合成结果 + ffprobe 决定。估算的用途只有一个 ——
 * 在花钱之前拦住「明显放不下」的文本，所以放行带也比以前宽（见 `NARRATION_BUDGET_TOLERANT_RATIO`）。
 */
export const NARRATION_CHARS_PER_SECOND = 5

/**
 * 预算放行带（拍板 D4）：估算超过目标的 15% 以内**放行但带警告**，超过才拒。
 * 估算本身有误差（同一后端实测 4.1–6.9 字/秒），卡在 1.0 倍上 = 拿估算当真值拒稿。
 */
export const NARRATION_BUDGET_TOLERANT_RATIO = 0.15

/**
 * 实测语速的样本门槛：至少这么多段合格配音（每段 ≥ `MIN_SAMPLE_CHARS` 字、≥ `MIN_SAMPLE_SECONDS` 秒）。
 *
 * 2026-12-26（W0 强化 P1-4）：原值 3。故事板阶段新增试音（`tts_narration({ audition: true })`）后，
 * 试音节点本身就是 1 段代表性样本；门槛卡在 3 会让「试音校准过」的项目在 W0 首批预算估算时
 * 仍回落到默认 5 字/秒（真机实测 6.85 ⇒ 低估 37% ⇒ 放得下的稿子被误判超预算、删稿重来）。
 * 现在 1 段起用：结果仍夹在 [MEASURED_CPS_MIN, MEASURED_CPS_MAX]，且只用中位数，单段离群也拉不偏。
 */
export const NARRATION_MEASURE_MIN_SAMPLES = 1
const MIN_SAMPLE_CHARS = 10
const MIN_SAMPLE_SECONDS = 1
/** 实测语速的合理区间：超出按边界取（脏数据 / 被裁过的音频不该把估算带偏到离谱）。 */
const MEASURED_CPS_MIN = 2.5
const MEASURED_CPS_MAX = 10

/**
 * 拆批台账的有效期：一次拒收之后这段时间内的后续调用，才算「同一份稿子拆着配」。
 * 台账只驻内存（插件重载即清），过期自动失效。
 */
export const NARRATION_BUDGET_LEDGER_TTL_MS = 30 * 60_000

/** `speed` 归一：正有限数才认，其余（缺省 / 0 / NaN）按 1 算。 */
function speedOf(raw: number | undefined): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 1
}

export interface NarrationEstimate {
  /** 每段人声时长（秒，不含段间隔）。 */
  readonly perLineSeconds: readonly number[]
  /** 段间隔合计（秒）。 */
  readonly gapSecondsTotal: number
  /** 总估算时长（人声 + 段间隔）。 */
  readonly totalSeconds: number
  /** 总字数（按 trim 后的字符数）。 */
  readonly totalChars: number
  /** 估算用的语速（字/秒，已乘 speed）。 */
  readonly charsPerSecond: number
}

/** 估算 N 段旁白要占多久（纯函数）。 */
export function estimateNarration(input: {
  readonly texts: readonly string[]
  /** 全局段间隔（秒）。 */
  readonly gapSeconds?: number | undefined
  /** 逐段覆盖的段间隔（与 `texts` 对齐）。 */
  readonly lineGaps?: readonly (number | undefined)[] | undefined
  readonly charsPerSecond?: number | undefined
  /** 语速倍率（`speed`）：估算按它折算。 */
  readonly speed?: number | undefined
}): NarrationEstimate {
  const cps = input.charsPerSecond ?? NARRATION_CHARS_PER_SECOND
  const rate = (cps > 0 ? cps : NARRATION_CHARS_PER_SECOND) * speedOf(input.speed)
  // 估算按语言区分：中文沿用字符数；英文等拉丁文本按非空白字符 ÷ 3（见 speechEffectiveChars）。
  const perLineSeconds = input.texts.map((text) => Number((speechEffectiveChars(text) / rate).toFixed(2)))
  let gapTotal = 0
  for (let index = 1; index < input.texts.length; index += 1) {
    gapTotal += input.lineGaps?.[index] ?? input.gapSeconds ?? DEFAULT_VOICE_GAP_SECONDS
  }
  const totalSeconds = Number((perLineSeconds.reduce((sum, value) => sum + value, 0) + gapTotal).toFixed(2))
  return {
    perLineSeconds,
    gapSecondsTotal: Number(gapTotal.toFixed(2)),
    totalSeconds,
    totalChars: input.texts.reduce((sum, text) => sum + text.trim().length, 0),
    charsPerSecond: Number(rate.toFixed(3)),
  }
}

/** 预算三档（拍板 D4）：`within` 放行 / `tolerant` 放行带警告 / `over` 拒收。 */
export type NarrationBudgetTier = 'within' | 'tolerant' | 'over'

export interface NarrationBudgetVerdict {
  /** 未被拒（`within` / `tolerant` 都是 true）。 */
  readonly ok: boolean
  readonly tier: NarrationBudgetTier
  readonly estimate: NarrationEstimate
  readonly targetSeconds: number
  /** 超出目标的秒数（未超为 0）。 */
  readonly overBySeconds: number
  /** 放行带上限（秒）= 目标 × (1 + {@link NARRATION_BUDGET_TOLERANT_RATIO})。 */
  readonly limitSeconds: number
  /** 塞进目标时长最多能念多少字（给「删到多少字」用；已按语速与 speed 折算）。 */
  readonly maxChars: number
  /** 按当前文本量要几段才放得下（只作参考：拆批不放宽预算，见 `generateNarration`）。 */
  readonly suggestedSegments: number
  /** 本次估算用的语速（字/秒，已乘 speed）。 */
  readonly charsPerSecond: number
  /** 估算时采用的 speed 倍率（没传 = 1）。 */
  readonly speed: number
  /** 语速来源：`measured` = 本项目已合成配音的实测值；`default` = 默认值。 */
  readonly rateSource: 'default' | 'measured'
}

/**
 * 判「这条旁白塞不塞得进目标时长」（纯函数）。
 *
 * 目标时长是**硬约束**：旁白比成片长，混音阶段要么被砍掉半句、要么把成片拖长
 * （`mux.ts` 的 `planMux` 会直接拒）。所以两条路都得拦：合成后拒是浪费额度，
 * 这里在**合成之前**拒。
 *
 * 三档（拍板 D4）：估算 ≤ 目标放行；超出 15% 以内放行带警告；超过 15% 拒收。
 */
export function judgeNarrationBudget(input: {
  readonly texts: readonly string[]
  readonly targetSeconds: number
  readonly gapSeconds?: number | undefined
  readonly lineGaps?: readonly (number | undefined)[] | undefined
  readonly charsPerSecond?: number | undefined
  readonly speed?: number | undefined
}): NarrationBudgetVerdict {
  const estimate = estimateNarration(input)
  const overBy = estimate.totalSeconds - input.targetSeconds
  // 上限取整到毫秒：20 × 1.15 在浮点里可能落在 23 的下沿，恰好 23.0s 的估算会被误判成「超」。
  const limitSeconds = Number((input.targetSeconds * (1 + NARRATION_BUDGET_TOLERANT_RATIO)).toFixed(3))
  const tier: NarrationBudgetTier = overBy <= 0 ? 'within' : estimate.totalSeconds <= limitSeconds ? 'tolerant' : 'over'
  const usable = Math.max(0, input.targetSeconds - estimate.gapSecondsTotal)
  const effectiveTotal = input.texts.reduce((sum, text) => sum + speechEffectiveChars(text), 0)
  const rawPerEffective = effectiveTotal > 0 ? estimate.totalChars / effectiveTotal : 1
  return {
    ok: tier !== 'over',
    tier,
    estimate,
    targetSeconds: input.targetSeconds,
    overBySeconds: Number(Math.max(0, overBy).toFixed(2)),
    limitSeconds,
    maxChars: Math.floor(usable * estimate.charsPerSecond * rawPerEffective),
    suggestedSegments: Math.max(1, Math.ceil(estimate.totalSeconds / Math.max(0.1, input.targetSeconds))),
    charsPerSecond: estimate.charsPerSecond,
    speed: speedOf(input.speed),
    rateSource: input.charsPerSecond === undefined ? 'default' : 'measured',
  }
}

/** 实测语速的样本：画布上的配音节点里与「念了多久」有关的字段。 */
export interface SpeechSampleNode {
  readonly kind?: string | undefined
  readonly toolName?: string | undefined
  /** 念的原文（配音节点复用歌词位）。 */
  readonly lyrics?: string | undefined
  /** ffprobe 实测时长（秒）。 */
  readonly duration?: number | undefined
  readonly retired?: boolean | undefined
  readonly supersededBy?: string | undefined
}

/**
 * 从项目里**已合成的配音节点**反推实测语速（字/秒，纯函数）。
 *
 * 取中位数而不是合计：被 `speed` 提速过的片段语速偏高（节点上没记 speed），逐段取中位
 * 能把这种离群值挡掉；短句的起音 / 收尾静音会把单段语速拉低，中位同样扛得住。
 * 样本不足（< {@link NARRATION_MEASURE_MIN_SAMPLES} 段合格配音）⇒ `undefined`，调用方回落默认值。
 */
export function measureNarrationCps(nodes: readonly SpeechSampleNode[]): number | undefined {
  const rates: number[] = []
  for (const node of nodes) {
    if (node.kind !== 'audio' || node.toolName !== 'tts_voiceover') continue
    if (node.retired === true || node.supersededBy !== undefined) continue
    const chars = typeof node.lyrics === 'string' ? node.lyrics.trim().length : 0
    const effectiveChars = typeof node.lyrics === 'string' ? speechEffectiveChars(node.lyrics) : 0
    const seconds = typeof node.duration === 'number' && Number.isFinite(node.duration) ? node.duration : 0
    if (chars < MIN_SAMPLE_CHARS || effectiveChars <= 0 || seconds < MIN_SAMPLE_SECONDS) continue
    rates.push(effectiveChars / seconds)
  }
  if (rates.length < NARRATION_MEASURE_MIN_SAMPLES) return undefined
  rates.sort((left, right) => left - right)
  const middle = Math.floor(rates.length / 2)
  const median = rates.length % 2 === 1 ? (rates[middle] as number) : ((rates[middle - 1] as number) + (rates[middle] as number)) / 2
  return Math.min(MEASURED_CPS_MAX, Math.max(MEASURED_CPS_MIN, Number(median.toFixed(2))))
}

/**
 * 读项目画布上的配音节点、反推实测语速；读不了 / 样本不足 ⇒ `undefined`（回落默认值）。
 * 校准是辅助设施：任何失败都只是「按默认值估」，绝不让预检本身出错。
 */
export async function readMeasuredNarrationCps(
  registry: Pick<ProjectRegistry, 'readCanvas'>,
  projectId: string,
): Promise<number | undefined> {
  try {
    return measureNarrationCps((await registry.readCanvas(projectId)).nodes ?? [])
  } catch {
    return undefined
  }
}

// ── 拆批台账（拍板 D4：拆成多次调用不放宽预算） ──

interface BudgetLedgerEntry {
  readonly targetSeconds: number
  /** 按镜记的已配时长（秒）；键 = 排序后的分镜卡 id。同一镜重配 ⇒ 覆盖，不重复累计。 */
  readonly takes: Map<string, number>
  /** 没写 `shotRef` 的通铺段落累计（秒）：判不出是重配还是新增，只能累加。 */
  unassignedSeconds: number
  updatedAt: number
}

/** `budgetKey`（= projectId）→ 一次拒收之后、有效期内的已配时长。只驻内存。 */
const budgetLedger = new Map<string, BudgetLedgerEntry>()

/** 测试辅助：清空拆批台账（生产不调用）。 */
export function resetNarrationBudgetLedger(): void {
  budgetLedger.clear()
}

/** 取仍然有效的台账：目标变了 / 过期 ⇒ 清掉并视为没有。 */
function liveLedgerEntry(key: string, targetSeconds: number, now: number): BudgetLedgerEntry | undefined {
  const entry = budgetLedger.get(key)
  if (entry === undefined) return undefined
  if (entry.targetSeconds !== targetSeconds || now - entry.updatedAt > NARRATION_BUDGET_LEDGER_TTL_MS) {
    budgetLedger.delete(key)
    return undefined
  }
  return entry
}

/** 一段的台账键：写了 `shotRef` 的按镜记（多镜取排序后的 id 串），没写 = 通铺。 */
function takeKeyOf(line: NarrationLine): string | undefined {
  const ids = line.shotNodeIds
  return ids === undefined || ids.length === 0 ? undefined : [...ids].sort().join(',')
}

/**
 * 把新一批旁白并进台账后，整片旁白会占多久（秒）。
 *
 * 本批写到某一镜 ⇒ 那一镜以本批为准（覆盖台账里的旧值）；本批没碰的镜沿用台账值；
 * 通铺段落一律相加。
 */
function projectedSeconds(entry: BudgetLedgerEntry, lines: readonly NarrationLine[], estimate: NarrationEstimate, gapSeconds: number): number {
  const touched = new Set<string>()
  let here = 0
  lines.forEach((line, index) => {
    const key = takeKeyOf(line)
    if (key !== undefined) touched.add(key)
    here += (estimate.perLineSeconds[index] ?? 0) + (index > 0 ? (line.gapSeconds ?? gapSeconds) : 0)
  })
  let carried = entry.unassignedSeconds
  for (const [key, seconds] of entry.takes) {
    if (!touched.has(key)) carried += seconds
  }
  return carried + here
}

/** 单批超预算的拒收文案（旧口径：生成路线 / strictDuration / AUDIO_FIRST=0；代码路线 audio-first 不走这里）。 */
function budgetRejectMessage(budget: NarrationBudgetVerdict): string {
  const rateNote = budget.rateSource === 'measured'
    ? `本项目已合成配音的实测语速 ${budget.charsPerSecond.toFixed(2)} 字/秒`
    : `默认语速 ${String(NARRATION_CHARS_PER_SECOND)} 字/秒 —— 本项目还没有可用的实测样本（可先 tts_narration({ audition: true }) 试音 1 句校准）`
  // 2026-12-26（W0 强化 P0-3）：拒收必须给「改一个参数就能过」的可执行出口，不让模型去绕道。
  const suggestedSpeed = Math.max(0.5, Math.min(2, Math.ceil((budget.estimate.totalSeconds / Math.max(0.1, budget.targetSeconds * 0.9)) * 100) / 100))
  const speedExit = suggestedSpeed <= 2
    ? `① 提速：传 \`speed: ${String(suggestedSpeed)}\`（≤2.0，估算按倍率折算）；`
    : '① 提速：所需 speed 已超过 2.0 上限，单靠提速放不下，走 ②/③；'
  return `旁白估算 ${budget.estimate.totalSeconds.toFixed(1)}s，超出目标 ${budget.targetSeconds.toFixed(1)}s 共 ${budget.overBySeconds.toFixed(1)}s`
    + ' —— **本次一段都没有合成，额度未花**（预检在花钱之前）。'
    + `当前 ${String(budget.estimate.totalChars)} 字，按 ${rateNote} 估算${budget.speed === 1 ? '' : `（已含 speed ${String(budget.speed)}）`}，`
    + `目标时长最多放得下约 ${String(budget.maxChars)} 字。`
    + `三选一（任选其一，改完直接重跑本工具）：${speedExit}`
    + `② 删到约 ${String(budget.maxChars)} 字（先删结论性重复句，别删信息点）；`
    + '③ 若用户其实要更长的片子，把故事板 `meta.targetDuration` 改大（`write_storyboard` patch）或显式传更大的 `maxSeconds` 再来配。'
    + '⛔ 不要改用 tts_voiceover 逐段合成来绕过本预检（代码路线下无 shotRefs 的 tts_voiceover 会被拒收），也不要拆成多次调用 —— 不要把同一份稿子拆成多次调用（合计仍受同一上限约束）。'
    + '确需用户裁决（删稿还是加长片子）时用 ask_user_choice 问。'
    + `（估算落在目标的 ${String(Math.round(NARRATION_BUDGET_TOLERANT_RATIO * 100))}% 以内会放行并带警告；真实时长以合成后的 ffprobe 为准）`
}

/** 拆批累计超预算的拒收文案（旧口径：生成路线 / strictDuration / AUDIO_FIRST=0；audio-first 不记台账）。 */
function splitRejectMessage(budget: NarrationBudgetVerdict, carriedSeconds: number, entry: BudgetLedgerEntry): string {
  const usedSeconds = Math.max(0, carriedSeconds - budget.estimate.totalSeconds)
  return `拆批累计超预算：目标 ${budget.targetSeconds.toFixed(1)}s，本会话此前已配约 ${usedSeconds.toFixed(1)}s，`
    + `加本批估算 ${budget.estimate.totalSeconds.toFixed(1)}s 共 ${carriedSeconds.toFixed(1)}s，超过上限 ${budget.limitSeconds.toFixed(1)}s`
    + `（目标的 ${String(Math.round((1 + NARRATION_BUDGET_TOLERANT_RATIO) * 100))}%）—— **本次一段都没有合成，额度未花**。`
    + '拆成多次调用不会放宽预算。出路：① 本批若是重配已有的镜：给每段写 `shotRef`（同一镜以最新一次计，不重复累计）；'
    + '② 删稿或传 `speed` 提速；③ 确认要更长的片子就先改目标时长再来。'
    + `（台账：已配 ${String(entry.takes.size)} 镜${entry.unassignedSeconds > 0 ? `，另有通铺 ${entry.unassignedSeconds.toFixed(1)}s` : ''}）`
}

/** 单段结果（含排期）。 */
export interface NarrationClip {
  /** 段序号（0 起，与 `lines` 对齐）。 */
  index: number
  nodeId: string
  url: string
  /** ffprobe 实测真值（秒）；0 = 探测失败。 */
  duration: number
  startFrame: number
  endFrame: number
  /** 原文（便于模型核对段落顺序，不必回查画布）。 */
  text: string
}

/** 锚的来源：`given` = 调用方提供；`first-line` = 拿第一段当锚。 */
export type NarrationAnchorSource = 'given' | 'first-line'

/** `generateNarration` 结果。 */
export interface NarrationResult {
  /** 锚节点 id（`given` 时 = 第一段节点，锚本身是外部音频时不落画布）。 */
  anchorNodeId: string
  anchorSource: NarrationAnchorSource
  fps: VoiceFps
  clips: NarrationClip[]
  /** 可直接抄进 manifest 的 `audio.voiceOver[]`。 */
  voiceOver: VoiceOverEntry[]
  /** 旁白总占帧（最后一段的 endFrame）—— 与 `meta.durationInFrames` 对照。 */
  totalFrames: number
  /** 合成前的时长估算（秒，按 {@link estimatedCharsPerSecond} 算）。 */
  estimatedSeconds: number
  /** 估算用的语速（字/秒，已乘 speed）。 */
  estimatedCharsPerSecond: number
  /** 语速来源：`measured` = 本项目已合成配音的实测值；`default` = 默认值。 */
  charsPerSecondSource: 'default' | 'measured'
  /** 命中文本+音色缓存、未花钱重新合成的段数（CV-502 · E）。 */
  cacheHits: number
  warnings: string[]
}

/** 单段文本清洗：全空白视为「忘写台词」，占位串视为「还没写台词」——都拦在合成之前（别拿脏文本烧额度）。 */
function requireText(value: unknown, index: number): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length === 0) {
    throwError('CS-AGENT-FIX', { message: `第 ${index + 1} 段旁白的 text 为空——每一段都必须是要念的话，空串会被合成成静音并占一帧。` })
  }
  // `lines` 是对象数组，中央占位守卫（`param-guard.ts`）看不进嵌套结构，所以在那张表里
  // 归为「豁免」。代价必须在这里补上：占位串会被**真的念出来**并花掉一次合成额度
  // （比普通句柄类占位更贵 —— 那些只是当场拒收，不烧钱）。
  const placeholder = placeholderParamReason(text)
  if (placeholder !== null) {
    throwError('CS-PARAM-002', {
      tool: 'tts_narration',
      param: `lines[${index}].text`,
      value: text,
      detail: `narration line ${index + 1} is placeholder-only: ${placeholder}`,
    })
  }
  return text
}

/**
 * 单段合成失败时**把进度交出去**再抛。
 *
 * 为什么要改写错误而不是原样上抛：批量调用里「第 3 段挂了，前 2 段已经落卡并花了
 * 额度」是模型看不到的隐状态。不告诉它，下一步必然整批重跑 —— 那 2 段白花钱，
 * 而且首段换了新节点，后续 `@ref` 指向的锚也变了。所以报错里必须带：已完成的节点 id、
 * 「不要整批重跑」、以及续跑该传什么锚。
 */
async function synthesizeOrThrow(
  index: number,
  total: number,
  done: readonly SpeechResult[],
  run: () => Promise<SpeechResult>,
): Promise<SpeechResult> {
  try {
    return await run()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    const ids = done.map((entry) => entry.nodeId)
    throwError('CS-USER-ERR', {
      message: `批量配音在第 ${index + 1}/${total} 段失败：${reason}`
        + (ids.length > 0
          ? `。⚠️ 前 ${ids.length} 段**已落画布且额度已花**（节点 ${ids.join('、')}），回滚不退——不要整批重跑；`
            + `把剩下的文本再调一次本工具（一镜一段），并用 refaudio="@ref[第一段节点标题]" 或 lib:<音色id> 承接音色 —— 已配段会命中缓存不重复花钱。`
          : '。还没有任何段落落卡，修好参数后可整批重试。'),
    })
  }
}

/**
 * 串行合成 N 段 + 用真值排帧。
 *
 * **顺序必须串行**：`txt2speech` 是同步端点、后端单任务串行，并发打过去只会排队
 * 并放大超时概率（实测同类端点单发 4s、被占时 33s）。
 */
export async function generateNarration(deps: NarrationDeps, params: NarrationParams): Promise<NarrationResult> {
  if (!isVoiceFps(params.fps)) {
    throwError('CS-AGENT-FIX', { message: `fps 必须是 ${String([24, 25, 30, 60].join(' / '))} 之一（收到 ${String(params.fps)}）——它必须与成片 manifest 的 meta.fps 完全一致。` })
  }
  const lines = params.lines ?? []
  if (lines.length === 0) {
    throwError('CS-AGENT-FIX', { message: 'lines 为空：至少要有一段旁白。只有一句话时直接用 tts_voiceover。' })
  }
  if (lines.length > MAX_NARRATION_LINES) {
    throwError('CS-AGENT-FIX', { message: `lines 最多 ${MAX_NARRATION_LINES} 段（收到 ${lines.length}）——更长的旁白请拆成两次调用，或用 tts_voiceover 逐段合成。` })
  }

  const texts = lines.map((line, index) => requireText(line.text, index))
  // CV-502 · S5：估算语速**优先用本项目的实测值**（画布上已合成的配音节点反推），没有样本
  // 才回落默认值；再乘 `speed`（真机 2026-12-04：373 字被按 4 字/秒估成 95.5s 拒掉，而该音色
  // 实测 6.85 字/秒、实际约 55s 放得进；带 speed 1.2 提交也被按原速拒）。
  let measuredCps: number | undefined
  if (deps.measureCharsPerSecond !== undefined) {
    try {
      const raw = await deps.measureCharsPerSecond()
      // 脏值（NaN / 负数 / 0）一律当「没有实测」，绝不把估算变成 0 秒或 Infinity。
      measuredCps = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : undefined
    } catch {
      measuredCps = undefined
    }
  }
  const rateInput = {
    ...(measuredCps === undefined ? {} : { charsPerSecond: measuredCps }),
    ...(params.speed === undefined ? {} : { speed: params.speed }),
  }
  const lineGaps = lines.map((line) => line.gapSeconds)
  const gapInput = {
    ...(params.gapSeconds !== undefined ? { gapSeconds: params.gapSeconds } : {}),
    lineGaps,
  }
  // CV-500 B2-2：**合成前**预检。这一步必须早于任何一个 `deps.synthesize` ——
  // 合成之后再拒，额度已经花掉、卡已经落盘，和「没修」没有区别。
  const estimate = estimateNarration({ texts, ...gapInput, ...rateInput })
  let ledger: BudgetLedgerEntry | undefined
  let tolerantNote: string | undefined
  if (params.maxSeconds !== undefined) {
    const budget = judgeNarrationBudget({ texts, targetSeconds: params.maxSeconds, ...gapInput, ...rateInput })
    const budgetKey = params.budgetKey
    if (params.audioFirst === true) {
      // 2026-12-22（代码路线 audio-first）：旁白实测是时长权威 —— 预算估算超了也只给中性
      // 确定性回执（不拒收、不记拆批台账、不教「提速 / 删字 / 改目标 / 重配」重试）。
      if (budget.tier === 'over') {
        const overPercent = Math.round((budget.overBySeconds / budget.targetSeconds) * 100)
        tolerantNote = `时长提示（audio-first）：估算 ${budget.estimate.totalSeconds.toFixed(1)}s，`
          + `超出当前目标 ${budget.targetSeconds.toFixed(1)}s 共 ${budget.overBySeconds.toFixed(1)}s（超 ${String(overPercent)}%）`
          + ' —— 代码路线 audio-first 下旁白实测是时长权威：本次照常合成，镜长按实测 + 尾长自动写回、'
          + '总时长目标随实测同步（±10% 静默 / 10–30% 提示 / >30% 仅提示不阻断），无需改稿或再次调用。'
      } else if (budget.tier === 'tolerant') {
        const overPercent = Math.round((budget.overBySeconds / budget.targetSeconds) * 100)
        tolerantNote = `预算贴线：估算 ${budget.estimate.totalSeconds.toFixed(1)}s，目标 ${budget.targetSeconds.toFixed(1)}s`
          + `（超 ${String(overPercent)}%，在 ${String(Math.round(NARRATION_BUDGET_TOLERANT_RATIO * 100))}% 放行带内）`
          + ' —— 真实时长以合成后的 ffprobe 为准；代码路线 audio-first 下镜长与目标随实测同步，照常合成。'
      }
    } else {
      ledger = budgetKey === undefined ? undefined : liveLedgerEntry(budgetKey, params.maxSeconds, Date.now())
      if (budget.tier === 'over') {
        // 单批就超 ⇒ 这是一份**新稿**：台账从这次拒收起重新记（此前批次不算在这份稿子上）。
        if (budgetKey !== undefined) {
          budgetLedger.set(budgetKey, { targetSeconds: params.maxSeconds, takes: new Map(), unassignedSeconds: 0, updatedAt: Date.now() })
        }
        throwError('CS-AGENT-FIX', { message: budgetRejectMessage(budget) })
      }
      if (ledger !== undefined) {
        const carried = projectedSeconds(ledger, lines, budget.estimate, params.gapSeconds ?? DEFAULT_VOICE_GAP_SECONDS)
        if (carried > budget.limitSeconds) {
          // 累计超 ⇒ 台账**不动**：清掉它等于「再被拒一次就又能配一批」。
          throwError('CS-AGENT-FIX', { message: splitRejectMessage(budget, carried, ledger) })
        }
      }
      if (budget.tier === 'tolerant') {
        const overPercent = Math.round((budget.overBySeconds / budget.targetSeconds) * 100)
        tolerantNote = `预算贴线：估算 ${budget.estimate.totalSeconds.toFixed(1)}s，目标 ${budget.targetSeconds.toFixed(1)}s`
          + `（超 ${String(overPercent)}%，在 ${String(Math.round(NARRATION_BUDGET_TOLERANT_RATIO * 100))}% 放行带内）`
          + ' —— 真实时长以合成后的 ffprobe 为准；若混音阶段超长，提速或删句后重配。'
      }
    }
  }
  const anchorSource: NarrationAnchorSource = params.voice?.refaudio !== undefined ? 'given' : 'first-line'
  let anchorRef = params.voice?.refaudio
  let anchorNodeId = ''
  let anchorRevision = ''

  const results: NarrationSpeechResult[] = []
  let cacheHits = 0
  const givenAnchor = params.voice?.refaudio
  // 缓存种子分两截（D7）：首段自己不用锚，拿本段文本当种子（改稿 ⇒ 首段 key 变）；
  // 后续段必须拿**首段实际节点 id + revision**当种子 —— 原地覆盖后节点 id 不变，
  // 只有 revision（generationId）能感知首段被重配；否则首段换音色后后续段仍命中旧缓存。
  // 显式 refaudio 时锚是外部句柄：优先用稳定身份（node:<id>@<rev> / lib:<id> / local:<file>），
  // 续跑显式传 @ref[第一段] 算出的身份与上次自动锚一致 ⇒ 已配段可命中。
  let initialAnchorSeed = params.voice?.refaudioIdentity ?? givenAnchor ?? texts[0]!
  const asCacheEntry = (value: NarrationSpeechResult): SpeechCacheEntry => ({
    nodeId: value.nodeId,
    url: value.url,
    filename: value.filename,
    duration: value.duration,
    text: value.text,
    generationId: value.generationId ?? value.url ?? value.nodeId,
    ...(value.warnings === undefined ? {} : { warnings: [...value.warnings] }),
  })
  for (let index = 0; index < texts.length; index += 1) {
    const line = lines[index]!
    const instruct = line.instructPrompt ?? params.voice?.instructPrompt
    const anchorIdentity = anchorSource === 'given'
      ? initialAnchorSeed
      : (anchorNodeId === '' ? undefined : speechAnchorIdentity(anchorNodeId, anchorRevision === '' ? texts[0]! : anchorRevision))
    const anchorSeed = index === 0
      ? initialAnchorSeed
      : (anchorIdentity ?? texts[0]!)
    const cacheKey = narrationCacheKeyOf({
      text: texts[index]!,
      instructPrompt: instruct,
      // 显式锚：首段起就用稳定身份；自动锚：首段无锚（null），后续段用首段节点身份（续跑一致）。
      refaudio: anchorSource === 'given' ? initialAnchorSeed : anchorIdentity,
      speed: params.speed,
      pitchSemitones: params.pitchSemitones,
      shotNodeIds: line.shotNodeIds,
      anchorSeed,
    })
    const synthesizeLine = (): Promise<SpeechResult> => deps.synthesize({
      text: texts[index]!,
      ...(instruct !== undefined && instruct.trim() !== '' ? { instructPrompt: instruct } : {}),
      // 锚已就位就每段都带（第一段在 `first-line` 策略下还没有锚，故不带）。
      ...(anchorRef !== undefined && anchorRef !== '' ? { refaudio: anchorRef } : {}),
      ...(params.speed !== undefined ? { speed: params.speed } : {}),
      ...(params.pitchSemitones !== undefined ? { pitchSemitones: params.pitchSemitones } : {}),
      // D-08：逐段绑镜（每段各绑自己那一镜，不能整批共用一个 id）。
      ...(line.shotNodeIds !== undefined && line.shotNodeIds.length > 0 ? { shotNodeIds: line.shotNodeIds } : {}),
    })
    let result: NarrationSpeechResult | undefined
    let fromCache = false
    if (deps.cacheGet !== undefined) {
      try {
        const cached = await deps.cacheGet(cacheKey)
        if (cached !== undefined && cached.text === texts[index]!) {
          result = {
            url: cached.url,
            filename: cached.filename ?? '',
            nodeId: cached.nodeId,
            duration: cached.duration,
            text: cached.text,
            generationId: cached.generationId,
            ...(cached.warnings === undefined ? {} : { warnings: [...cached.warnings] }),
          }
          fromCache = true
        }
      } catch { /* 缓存读失败 = miss，绝不让缓存故障挡住合成 */ }
    }
    const cacheSet = deps.cacheSet
    if (result === undefined) {
      result = await synthesizeOrThrow(index, texts.length, results, synthesizeLine)
      if (cacheSet !== undefined) await cacheSet(cacheKey, asCacheEntry(result)).catch(() => {})
    } else {
      cacheHits += 1
    }
    results.push(result)
    if (index !== 0) continue
    anchorNodeId = result.nodeId
    anchorRevision = result.generationId ?? result.url ?? ''
    if (anchorSource !== 'first-line') continue
    // 首段即锚：把它的产物换成句柄，供后续每段克隆。命中缓存但节点已不在 ⇒ 重合成首段，
    // 否则后面每一段都会引用一个不存在的锚。
    try {
      anchorRef = await deps.resolveHandle(result.nodeId)
    } catch (error) {
      if (!fromCache) {
        const reason = error instanceof Error ? error.message : String(error)
        throwError('CS-AGENT-FIX', {
          message: `第一段已合成（节点 ${result.nodeId}），但把它当音色锚时失败：${reason}。`
            + '后续段不要重跑第一段——直接传 refaudio="@ref[该节点标题]"（或先 add_to_library 入库再传 lib:<id>）接着合成剩余段落。',
        })
      }
      cacheHits -= 1
      result = await synthesizeOrThrow(index, texts.length, results, synthesizeLine)
      results[index] = result
      anchorNodeId = result.nodeId
      anchorRevision = result.generationId ?? result.url ?? ''
      if (cacheSet !== undefined) await cacheSet(cacheKey, asCacheEntry(result)).catch(() => {})
      anchorRef = await deps.resolveHandle(result.nodeId)
    }
  }

  const durations = results.map((entry) => entry.duration)
  const timings: VoiceClipTiming[] = planVoiceTimeline(durations, {
    fps: params.fps,
    ...(params.startFrame !== undefined ? { startFrame: params.startFrame } : {}),
    gapSeconds: params.gapSeconds ?? DEFAULT_VOICE_GAP_SECONDS,
    gapsSeconds: lines.map((line) => line.gapSeconds),
  })
  const clips: NarrationClip[] = results.map((result, index) => {
    const timing = timings[index]!
    return {
      index,
      nodeId: result.nodeId,
      url: result.url,
      duration: result.duration,
      startFrame: timing.startFrame,
      endFrame: timing.endFrame,
      text: texts[index]!,
    }
  })

  const warnings: string[] = []
  if (cacheHits > 0) {
    warnings.push(`${String(cacheHits)} 段旁白命中文本+音色缓存，未重新合成；只重合成了 ${String(texts.length - cacheHits)} 段。`
      + '复用的仍是画布上原有音频节点，无需重绑或重排帧号。')
  }
  if (tolerantNote !== undefined) warnings.push(tolerantNote)
  // 拆批台账记账（按 ffprobe 真值；探测失败的段回落估算值）：同镜重配覆盖旧值，通铺累加。
  const activeLedger = ledger
  if (activeLedger !== undefined) {
    activeLedger.updatedAt = Date.now()
    lines.forEach((line, index) => {
      const probed = durations[index] ?? 0
      const seconds = probed > 0 ? probed : (estimate.perLineSeconds[index] ?? 0)
      const key = takeKeyOf(line)
      if (key === undefined) activeLedger.unassignedSeconds += seconds
      else activeLedger.takes.set(key, seconds)
    })
  }
  results.forEach((result, index) => {
    if (result.warnings !== undefined && result.warnings.length > 0) {
      warnings.push(`第 ${index + 1} 段：${result.warnings.join('；')}`)
    }
    if (result.duration <= 0) {
      warnings.push(`第 ${index + 1} 段时长探测失败，已按 1 帧排期——请人工核对这一段的落位（不要当它占满了整句时长）。`)
    }
  })
  const negativeGaps = lines.filter((line, index) => index > 0 && (line.gapSeconds ?? params.gapSeconds ?? DEFAULT_VOICE_GAP_SECONDS) < 0)
  if (negativeGaps.length > 0) {
    warnings.push(`${negativeGaps.length} 处段间隔为负（有意重叠）——确认这是你要的交叉，否则会出现两句话叠在一起。`)
  }

  return {
    anchorNodeId,
    anchorSource,
    fps: params.fps,
    clips,
    voiceOver: voiceOverEntries(results.map((entry) => entry.url), timings),
    totalFrames: totalVoiceFrames(timings),
    estimatedSeconds: estimate.totalSeconds,
    estimatedCharsPerSecond: estimate.charsPerSecond,
    charsPerSecondSource: measuredCps === undefined ? 'default' : 'measured',
    cacheHits,
    warnings,
  }
}
