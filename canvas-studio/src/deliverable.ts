/**
 * RQ-R8/P1-18（2026-11-14 复盘 #18）· **权威交付路径**。
 *
 * ## 解决什么
 *
 * 31 个项目仅 6 个有 `final*` 命名成片；DNS 2 同时存在 4 个分辨率互相矛盾的 final；
 * 香水项目唯一 "final" 是 480p 草稿；PROGRESS 记的「最佳成片 26.62s」与实际 45.1s 对不上
 * —— 没有单一权威路径，用户与后续流程只能靠猜。
 *
 * ## 机制（D1/D2/D4 拍板）
 *
 * - **触发**：`quality ∈ {standard, high}` 且非 probe/spot 的成功渲染（draft 不落）；
 * - **落盘**：`<projectDir>/deliver/final.mp4` **覆盖写**（不留 final-vN 家族——版本史在
 *   card.json 与 build/versions/），加 `deliver/card.json` 交付卡；
 * - **复制不改节点**：画布节点 url 仍指向 assets/<uuid>.mp4，deliver/ 是复制副本
 *   （落节点逻辑零改动，卡点 K1）；card.json 记 assetFile 与节点 id 建立对应；
 * - **时长断言**（#15 的落地口）：|actual − plan.targetDuration| 超出容忍（绝对下限 2s 与
 *   目标 10% 取大，CV-527 放宽）⇒ card.json 标 `durationMismatch`；
 *   2026-12-22 起按用户口径分级：默认（`meta.strictDuration !== true`）偏差 ≤30% 降级为
 *   `ℹ` 提示、**不进 blockers**（成片照常交付）；仅 `meta.strictDuration === true` 或
 *   偏差 >30% 才进 blockers（不覆盖 final.mp4——已渲好的片子不陪葬，D4）；
 * - **handoff 倒逼**（#2，D3）：未决项读 PROGRESS「已知未决」段（宿主锚点已保留模型
 *   手写段），为空 ⇒ card.json 标 `deliveredWithGaps` + 回执硬提醒——不加新审批门。
 *
 * 纪律：写盘失败**不阻断渲染**（同 render-anchor 锚点纪律，交付卡是辅助设施）；
 * 无时钟/随机进入 manifest（card.json 是宿主运维产物，generatedAt 合法）。
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SegmentPointer } from './segment-artifacts.js'
import { currentAnchorVersion } from './render-anchor.js'

/**
 * 交付时长断言容忍（秒）· CV-527 放宽。
 *
 * 原 D4 拍板 ±1s 在真机上过严：CV-526 验收用例 1 的 31.9s 成片（目标 30s，偏差 1.9s /
 * 6.3%）与用例 2 的 31.31s 成片（偏差 1.31s / 4.4%）都被判「这不是目标片长的成片」拒收，
 * 但两者都是正常完成的成片。改为「绝对下限 2s 与目标时长 10% 取大」：
 * 30s 目标容忍 ±3s，60s 目标容忍 ±6s；16s vs 60s（差 44s）、60s vs 80.02s（差 20s）
 * 这类真正的错配仍被拦截。
 */
export const DELIVER_DURATION_TOLERANCE_SEC = 2
/** 相对容忍比例（按目标时长算；与绝对下限取大）。 */
export const DELIVER_DURATION_TOLERANCE_RATIO = 0.1

/** 目标时长 → 实际生效的容忍秒数（一位小数）。 */
export function deliverDurationToleranceSec(targetSec: number): number {
  const target = Number.isFinite(targetSec) && targetSec > 0 ? targetSec : 0
  return Math.max(DELIVER_DURATION_TOLERANCE_SEC, Math.round(target * DELIVER_DURATION_TOLERANCE_RATIO * 10) / 10)
}

/**
 * 非 strict 时长提示带：偏差 ≤30% 时降级为 `ℹ` 提示、不阻断交付（2026-12-22 用户口径）。
 *
 * 与 `judgeAudioFirstTargetDrift` 的 ±30% 同口径：默认只提示，仅 `meta.strictDuration === true`
 * 或偏差 >30% 才进 blockers。
 */
export const DELIVER_DURATION_GRACE_RATIO = 0.3

/**
 * 时长失配是否降级为 `ℹ` 提示（纯函数，反向变异靶）。
 *
 * - `strictDuration === true` ⇒ 不降级（严格时长口径仍阻断）；
 * - 目标 / 偏差无法判定（null 或非正目标）⇒ 不降级（保守走阻断）；
 * - 默认口径且 |偏差| / 目标 ≤30% ⇒ 降级。
 */
export function shouldDowngradeDurationMismatch(input: {
  readonly deltaSec: number | null
  readonly targetDurationSec: number | null
  readonly strictDuration?: boolean | undefined
}): boolean {
  if (input.strictDuration === true) return false
  const target = input.targetDurationSec
  if (input.deltaSec === null || target === null || !Number.isFinite(target) || !(target > 0)) return false
  return Math.abs(input.deltaSec) / target <= DELIVER_DURATION_GRACE_RATIO
}

/**
 * A1 响度交付闸（2026-11-24）· 阈值。
 *
 * 为什么要有：`media-probe.ts` 早就在量 `lufs`，但**没有任何一处拿它做阈值判断** ——
 * 2026-11-04 科普 0.1 验收那次事故（TTS 仅 −27 LUFS → 成片 −22.0 → loudnorm 重混 →
 * −14.0，而自检全绿）就是「工具只报数不做判断」的直接代价。这里补的就是那个 `if`。
 */
/** 交付综合响度目标（EBU R128 广播 / 平台通用的 −16 LUFS 档）。 */
export const DELIVER_LUFS_TARGET = -16
/** 响度容忍（LU）：|实测 − 目标| 超过即标 outOfRange。 */
export const DELIVER_LUFS_TOLERANCE_LU = 2
/** 真峰上限（dBTP）：超过即削波风险，且削波**不可逆**（响度能被 loudnorm 救，削波不能）。 */
export const DELIVER_TRUE_PEAK_CEILING_DBTP = -1.5

/** 响度闸的实测输入（全部实测值，没有推断）。 */
export interface LoudnessGateInput {
  /** 实测综合响度 LUFS；null = 未测得（ffmpeg 不可用 / 音频无法解码）。 */
  lufs: number | null
  /** 实测真峰 dBTP；null = 未测得（含静音时的 `-inf`）。 */
  truePeakDbtp: number | null
  /** 产物实测有音轨（`ffmpeg -i` 的 `Audio:` 行）。 */
  hasAudio: boolean
  /** 本次渲染**声明**有音轨（`audioComposition !== 'none'`）。 */
  expectsAudio: boolean
}

/** 响度闸结论：硬 blocker 决定「算不算交付」，软标注只提醒。 */
export interface LoudnessGateResult {
  /** 可交付 = 没有硬 blocker。响度超界**不算** blocker（loudnorm 可救）。 */
  deliverable: boolean
  /** 声明有音轨但产物实测没有 —— 硬 blocker（旁白/BGM 全丢，这是废片）。 */
  audioMissing: boolean
  /** 真峰超过 −1.5 dBTP —— 硬 blocker（削波不可逆）。 */
  truePeakOver: boolean
  /** 综合响度超出 −16±2 —— 软标注（能靠 loudnorm 修）。 */
  lufsOutOfRange: boolean
  /** 响度未测得（不是错，只是这一项没有结论）。 */
  unmeasured: boolean
  /** 硬 blocker 的人话原因（回执用 ❌ 行）。 */
  blockers: string[]
  /** 软标注的人话原因（回执用 ⚠️ 行）。 */
  warnings: string[]
}

/**
 * 响度交付闸的唯一判据实现（纯函数，无 IO —— 反向变异靠它）。
 *
 * 分级依据是「可不可逆」：**削波不可逆**（真峰超标）和**音轨丢失**都不可挽回，所以
 * 拒；响度偏低/偏高能靠 `loudnorm=I=-16:TP=-1.5:LRA=11` 重跑一遍修（`-c:v copy` 不重
 * 编码视频，几秒），所以只标注。
 *
 * 未测得 ≠ 合格：`unmeasured` 单列，卡里能看出「这一项没判」，不会被当成通过。
 */
export function evaluateLoudnessGate(input: LoudnessGateInput): LoudnessGateResult {
  const audioMissing = input.expectsAudio && !input.hasAudio
  const truePeakOver = input.truePeakDbtp !== null
    && input.truePeakDbtp > DELIVER_TRUE_PEAK_CEILING_DBTP
  const unmeasured = !audioMissing && input.lufs === null
  const lufsOutOfRange = input.lufs !== null
    && Math.abs(input.lufs - DELIVER_LUFS_TARGET) > DELIVER_LUFS_TOLERANCE_LU
  const blockers: string[] = []
  if (audioMissing) {
    blockers.push('渲染声明有音轨，但产物实测无音轨 —— 旁白/BGM 全丢（成片在 assets/ 与画布上，可重渲）')
  }
  if (truePeakOver) {
    blockers.push(`真峰 ${String(input.truePeakDbtp)} dBTP 超过 ${String(DELIVER_TRUE_PEAK_CEILING_DBTP)} dBTP —— 削波不可逆`)
  }
  const warnings: string[] = []
  if (lufsOutOfRange) {
    warnings.push(`综合响度 ${String(input.lufs)} LUFS 超出 ${String(DELIVER_LUFS_TARGET)}±${String(DELIVER_LUFS_TOLERANCE_LU)} LU —— 可 loudnorm 修（-c:v copy 不重编码）`)
  }
  if (unmeasured) {
    warnings.push('响度未测得（ffmpeg 不可用或音频无法解码）—— 本项未判，不等于合格')
  }
  return {
    deliverable: blockers.length === 0,
    audioMissing,
    truePeakOver,
    lufsOutOfRange,
    unmeasured,
    blockers,
    warnings,
  }
}

/**
 * 定稿判定（D1）：standard/high 且非 probe/spot 的渲染才落 deliver/。
 *
 * CV-500 批 C：`scope === 'segment'` 一律不落 —— 段产物不是成片。这条判据必须和
 * 工具侧「跳过 deliver / 画布节点 / PROGRESS」的四个分支同批改，否则「段渲染覆盖成片」
 * 会从另一条路回来。
 */
export function isDeliverableRender(
  quality: string | undefined,
  probe: boolean,
  spot: boolean,
  scope?: 'film' | 'segment',
): boolean {
  if (scope === 'segment') return false
  return !probe && !spot && (quality === 'standard' || quality === 'high')
}

export interface DeliverableInput {
  projectDir: string
  /** 成片在磁盘上的绝对路径（assets/<projectId>/<assetFile>）。 */
  sourceFile: string
  url: string
  assetFile: string
  /** 画布节点 id（成片节点；探针/spot 单没有，但那些也不会走到这里）。 */
  nodeId: string | null
  /**
   * 渲染路线标签（CV-500：`web-native` / 缺省 `remotion`）。
   *
   * 为什么缺省也要写：真机 session-f5535cf0 走 `render_composition`（Remotion 混编）
   * 出的成片，card.json **没有 route 字段** —— 用户拍板「两条产线共用 deliver/final.mp4，
   * 靠 card.route.label 分辨」，缺字段就等于分辨不了。缺省 `remotion` 是唯一正解：
   * 三条调用点（render_composition / compose_video / web_render_timeline）里前两条
   * 从不传 routeLabel，靠它们自觉补传迟早再漏。
   */
  routeLabel?: string
  durationSec: number
  width?: number
  height?: number
  fps: number
  quality: 'standard' | 'high'
  /** manifest 内容 hash（sha256 前 16 位，调用方算好传入）。 */
  manifestHash: string
  /** 调用方读到的锚点版本。**仅作兜底**：真值由 `build/versions/` 的最新快照决定。 */
  anchorVersion: number | null
  targetDurationSec: number | null
  /**
   * 故事板 `meta.strictDuration === true`（严格按时长口径）：时长失配即使偏差 ≤30% 也进
   * blockers。缺省 false = 默认口径（偏差 ≤30% 降级为 `ℹ` 提示、不阻断交付）。
   */
  strictDuration?: boolean
  /**
   * S4（2026-11-28 拍 3）：时长基准（意图卡确认值 / 首笔写回锁定）。**缺省不写**——
   * 老项目没有基准时不假装有。进卡后「片子超长」判据有了历史锚点（不再只跟被
   * 写回的 targetDurationSec 比——那是被内容牵着走的值）。
   */
  baselineTargetDurationSec?: number
  /** PROGRESS「已知未决」段原文（null/空 = 模型没填）。 */
  openIssues: string | null
  /**
   * A1（2026-11-24）：成片响度与音轨的实测值。**缺省 = 没测**（不判、不标、照旧交付），
   * 这样既有调用点与历史行为零变化；只有调用方真的 probe 过才传。
   */
  loudness?: LoudnessGateInput
  /**
   * R11-B2：分镜路由的段产物指针（`deliver/segments/<id>.mp4`）。
   *
   * 为什么要进卡：用户「改一段」的前提是知道「哪一段是哪个文件」。只在回执里说一次
   * 等于一次性信息 —— 压缩丢上下文后，磁盘上的 card.json 才是唯一可回读的答案。
   * 整片路径（未走分镜）缺省，卡的形状与今天逐字段一致。
   */
  segments?: SegmentPointer[]
  now: number
}

export interface DeliverableResult {
  written: boolean
  finalPath: string
  cardPath: string
  deliveredWithGaps: boolean
  durationMismatch: boolean
  /** 实际 − 目标（秒，一位小数）；target 缺省时 null。 */
  deltaSec: number | null
  /** 时长失配已按默认口径降级为 `ℹ` 提示（未进 blockers，成片照常交付）。 */
  durationDowngraded: boolean
  /** 降级时的 `ℹ` 提示行（回执逐条输出；无降级为空数组）。 */
  durationNotes: string[]
  /**
   * A1：响度闸拒绝了这次交付 ⇒ **没有**覆盖写 `deliver/final.mp4`（卡照写）。
   * 成片本身在 `assets/` 与画布节点上，不受影响；`finalIsStale` 说明磁盘上的
   * final.mp4 是上一版（读卡的人别把它当本次产物）。
   */
  rejected: boolean
  /**
   * CV-500 批 D1：**本次交付的全部拒绝理由**（响度/音轨/时长；空数组 = 没有拒绝）。
   * 回执直接逐条 `❌` 输出 —— 理由必须带修法，不能只写进 card.json 让人去翻。
   */
  blockers: string[]
  /** rejected 时 deliver/final.mp4 是否残留上一版（未被本次覆盖）。 */
  finalIsStale: boolean
  /** 响度闸结论；没传 loudness 时为 null（不判）。 */
  loudness: LoudnessGateResult | null
  /** written=false 时的失败原因（写盘失败不阻断渲染，回执给一行警告）。 */
  note?: string
}

/** 交付卡形状（card.json 的唯一事实源；下游读它不要猜）。 */
export interface DeliveryCard {
  generatedAt: number
  /**
   * CV-500 收尾：这支片是哪条渲染路线出的（`web-native` / `remotion`）。**恒在**。
   * 为什么要有：HTML 路线与 Remotion 路线共用同一个 `deliver/final.mp4`（用户 2026-12-03
   * 拍板「无条件写」），读卡的人必须能分清手里这支片是谁产的，否则排查问题要先翻日志。
   * 缺省 `remotion` 由 writeDeliverable 填，不是可选项 —— P1-2 真机教训（混编片无 route）。
   */
  route: { label: string }
  spec: { fps: number; width?: number; height?: number; durationSec: number; quality: string }
  version: { anchorVersion: number | null; manifestHash: string }
  pending: { openIssues: string; deliveredWithGaps: boolean }
  durationCheck: {
    targetDurationSec: number | null
    /** S4：时长基准（用户确认值；缺省不出现）。 */
    baselineTargetDurationSec?: number
    actualDurationSec: number
    deltaSec: number | null
    toleranceSec: number
    durationMismatch: boolean
    /** 严格时长口径（`meta.strictDuration === true`）。 */
    strictDuration: boolean
    /** 时长失配是否已降级为 `ℹ` 提示（非 strict 且偏差 ≤30%）。 */
    downgraded: boolean
  }
  /**
   * A1：交付裁决。`deliverable=false` ⇒ `deliver/final.mp4` **没有被本次覆盖**
   * （仍指向上一版或不存在），成片在 `pointers` 指向的 assets 里。没测响度时恒为
   * `{deliverable:true, blockers:[]}`——不判即放行，保持 A1 之前的语义。
   */
  verdict: { deliverable: boolean; blockers: string[]; finalIsStale: boolean }
  /** A1：响度实测与判据明细（没测则整段缺省）。阈值一并落盘，读卡不必翻源码。 */
  loudnessCheck?: {
    targetLufs: number
    toleranceLu: number
    truePeakCeilingDbtp: number
    measuredLufs: number | null
    measuredTruePeakDbtp: number | null
    expectsAudio: boolean
    hasAudio: boolean
    lufsOutOfRange: boolean
    truePeakOver: boolean
    audioMissing: boolean
    unmeasured: boolean
    warnings: string[]
  }
  pointers: { url: string; assetFile: string; nodeId: string | null }
  /**
   * R11-B2：段产物清单（分镜路由才有）。`file` 是**相对项目根**的路径 ——
   * 卡要能跟着项目搬，绝对路径一搬就废。
   */
  segments?: SegmentPointer[]
}

/** 一次交付的落盘（覆盖写）。失败返回 written:false + note，**不抛**（渲染不陪葬）。 */
export function writeDeliverable(input: DeliverableInput): DeliverableResult {
  const deliverDir = join(input.projectDir, 'deliver')
  const finalPath = join(deliverDir, 'final.mp4')
  const cardPath = join(deliverDir, 'card.json')
  const deltaSec = input.targetDurationSec === null
    ? null
    : Math.round((input.durationSec - input.targetDurationSec) * 10) / 10
  const toleranceSec = input.targetDurationSec === null
    ? DELIVER_DURATION_TOLERANCE_SEC
    : deliverDurationToleranceSec(input.targetDurationSec)
  const durationMismatch = deltaSec !== null && Math.abs(deltaSec) > toleranceSec
  const strictDuration = input.strictDuration === true
  const durationDowngraded = durationMismatch && shouldDowngradeDurationMismatch({
    deltaSec,
    targetDurationSec: input.targetDurationSec,
    strictDuration,
  })
  const durationNotes: string[] = []
  // REQ-041 F5：版本号以**磁盘上的最新快照**为准，不信调用方手里那份（它可能是写锚点
  // 之前读的，真机就写出「卡 v7 / 快照 v8」）。目录为空时才回落到入参。
  const anchorVersion = currentAnchorVersion(input.projectDir) ?? input.anchorVersion
  // S4 微硬化：`== null` 同时兜 undefined —— JS 调用方漏传该键时按「未填」判缺口，而不是 TypeError
  const deliveredWithGaps = input.openIssues == null || input.openIssues.trim() === ''
  // A1：只在调用方真的测过时才判（缺省 = 不判，行为与 A1 之前一致）。
  const gate = input.loudness === undefined ? null : evaluateLoudnessGate(input.loudness)
  // CV-500 批 D1（2026-12-03）：**时长断言从警告升级成 blocker**。
  //
  // 真机 session-9fdc64e6：16.02s 的单镜被当成 60s 整片的交付 —— card.json 明写
  // `durationMismatch: true, deltaSec: -44`，但判据只进 warnings，`deliverable` 照样
  // true，`deliver/final.mp4` 被 16s 覆盖。用户打开成片看到的就是「一分钟的片子只剩一屏」。
  //
  // 为什么它不是「混规格显性化」而必须拒收：交付面的语义是「这就是这支片子」。
  // 差 44s 的东西不是这支片子，覆盖掉上一版等于把用户手里的东西换没了。片子本身
  // 仍在 assets/ 与画布节点上，不陪葬（沿用 D4）。
  const blockers: string[] = [...(gate?.blockers ?? [])]
  if (durationMismatch) {
    const target = input.targetDurationSec ?? 0
    const overPercent = target > 0 ? Math.round((Math.abs(deltaSec ?? 0) / target) * 100) : 100
    if (durationDowngraded) {
      // 2026-12-22：非 strict 且偏差 ≤30% ⇒ 只给 ℹ 提示，不进 blockers、不挡交付。
      durationNotes.push(
        `时长提示：成片 ${input.durationSec.toFixed(1)}s 与目标 ${String(input.targetDurationSec)}s 相差 ${String(deltaSec)}s`
        + `（容忍 ±${String(toleranceSec)}s；偏差 ${String(overPercent)}% ≤ 30%，默认口径只提示、不阻断交付）`
        + ' —— 成片照常交付（audio-first 下旁白实测即时长权威，无需按旧目标改动旁白或语速）',
      )
    } else {
      const reason = strictDuration
        ? '故事板 meta.strictDuration:true 严格时长口径'
        : `偏差 ${String(overPercent)}% 超过 30% 提示带`
      blockers.push(
        `时长断言：成片 ${input.durationSec.toFixed(1)}s 与目标 ${String(input.targetDurationSec)}s 相差 ${String(deltaSec)}s`
        + `（容忍 ±${String(toleranceSec)}s；${reason}）—— 这不是目标片长的成片，deliver/final.mp4 **未覆盖**。`
        + '两条修法：① 缺的段补进**同一份** manifest 再渲（多镜混编请走 compose_video 统一拼装）；'
        + '② 目标时长本来就变了 ⇒ 更新项目目标时长后再交付',
      )
    }
  }
  const rejected = blockers.length > 0
  const finalIsStale = rejected && existsSync(finalPath)
  try {
    mkdirSync(deliverDir, { recursive: true })
    // A1：硬闸拒收 ⇒ **不覆盖** final.mp4（削波不可逆、音轨丢失的片不配当权威交付）。
    // 但卡照写 —— 拒绝的理由必须落盘，否则「deliver/ 为什么没更新」只能靠猜。
    // 成片本身在 assets/ 与画布节点上，不陪葬（沿用 D4）。
    if (!rejected) copyFileSync(input.sourceFile, finalPath)
    const card: DeliveryCard = {
      generatedAt: input.now,
      // CV-500 P1-2：route 无条件落卡；缺省 = Remotion/混编（web-native 显式覆盖为 'web-native'）。
      route: { label: input.routeLabel ?? 'remotion' },
      spec: {
        fps: input.fps,
        durationSec: input.durationSec,
        quality: input.quality,
        ...(input.width === undefined ? {} : { width: input.width }),
        ...(input.height === undefined ? {} : { height: input.height }),
      },
      version: { anchorVersion, manifestHash: input.manifestHash },
      pending: {
        openIssues: deliveredWithGaps ? '（未填）' : (input.openIssues as string),
        deliveredWithGaps,
      },
      durationCheck: {
        targetDurationSec: input.targetDurationSec,
        ...(input.baselineTargetDurationSec !== undefined ? { baselineTargetDurationSec: input.baselineTargetDurationSec } : {}),
        actualDurationSec: input.durationSec,
        deltaSec,
        toleranceSec,
        durationMismatch,
        strictDuration,
        downgraded: durationDowngraded,
      },
      verdict: {
        // CV-500 批 D1：不再只看响度闸 —— 时长断言也在 blockers 里。
        deliverable: blockers.length === 0,
        blockers,
        finalIsStale,
      },
      ...(input.loudness === undefined || gate === null ? {} : {
        loudnessCheck: {
          targetLufs: DELIVER_LUFS_TARGET,
          toleranceLu: DELIVER_LUFS_TOLERANCE_LU,
          truePeakCeilingDbtp: DELIVER_TRUE_PEAK_CEILING_DBTP,
          measuredLufs: input.loudness.lufs,
          measuredTruePeakDbtp: input.loudness.truePeakDbtp,
          expectsAudio: input.loudness.expectsAudio,
          hasAudio: input.loudness.hasAudio,
          lufsOutOfRange: gate.lufsOutOfRange,
          truePeakOver: gate.truePeakOver,
          audioMissing: gate.audioMissing,
          unmeasured: gate.unmeasured,
          warnings: gate.warnings,
        },
      }),
      pointers: { url: input.url, assetFile: input.assetFile, nodeId: input.nodeId },
      ...(input.segments === undefined || input.segments.length === 0 ? {} : { segments: input.segments }),
    }
    writeFileSync(cardPath, JSON.stringify(card, null, 2), 'utf8')
    return {
      written: true,
      finalPath,
      cardPath,
      deliveredWithGaps,
      durationMismatch,
      deltaSec,
      durationDowngraded,
      durationNotes,
      rejected,
      blockers,
      finalIsStale,
      loudness: gate,
    }
  } catch (cause) {
    const note = cause instanceof Error ? cause.message : String(cause)
    return {
      written: false,
      finalPath,
      cardPath,
      deliveredWithGaps,
      durationMismatch,
      deltaSec,
      durationDowngraded,
      durationNotes,
      rejected,
      blockers,
      finalIsStale,
      loudness: gate,
      note: `权威交付写入失败（成片不受影响）：${note}`,
    }
  }
}

/** 交付结果 → 渲染回执的 warnings 行（空数组 = 无话可说）。 */
export function deliveryReceiptLines(result: DeliverableResult | null): string[] {
  if (result === null) return []
  if (!result.written) return [`⚠️ ${result.note as string}`]
  const lines: string[] = result.rejected
    ? [
      '❌ 权威交付被拒：card.json 已写，deliver/final.mp4 **未更新**'
      + (result.finalIsStale ? '（磁盘上那份仍是上一版，别当本次产物）' : '（本次没有生成）')
      + ' —— 成片本身在 assets/ 与画布节点上，不受影响；'
      // S10（2026-11-28）：被拒回执必须给出**再交付路径**——修复 blocker 后重渲一次
      // 交付档（quality standard/high）即自动重写 final.mp4 与卡（isDeliverableRender
      // 的语义：每次交付档渲染都是一次权威交付尝试）。会话现场 agent 靠猜成功，
      // 回执没告诉它路径（2026-11-27 L626）。
      + '再交付路径：修复上面 ❌ 列出的 blocker（响度/音轨/时长），再渲一次交付档（quality standard/high）即自动重写 deliver/final.mp4 与卡',
    ]
    : ['📦 权威交付：deliver/final.mp4 + card.json（版本 / 时长断言 / 未决项见卡）']
  // A1/D1：硬 blocker 逐条 ❌（响度/音轨/时长；每条自带修法）—— 理由不能只躺在 card.json 里
  for (const blocker of result.blockers) lines.push(`❌ ${blocker}`)
  for (const warning of result.loudness?.warnings ?? []) lines.push(`⚠️ ${warning}`)
  // 2026-12-22：非 strict 且偏差 ≤30% 的时长失配走 ℹ 提示（不进 blockers，成片照常交付）。
  for (const note of result.durationNotes) lines.push(`ℹ ${note}`)
  // 2026-12-03：删掉这里的「时长断言」二次播报 —— D1 之后未降级的时长失配**必然**进 `blockers`，
  // 上面那个 for 已经用 ❌ 打过一遍（带 deltaSec、容忍值与两条修法）。同一事实播报两次，
  // 读的人会以为有两个问题。判据本身没动，只是不再重复说（`durationMismatch` 字段照旧写卡）。
  if (result.deliveredWithGaps) {
    lines.push('⚠️ 交付卡未决项为空——把未决项写进 `build/PROGRESS.md`「已知未决」再交付（确实没有未决项就写「无」），下一会话的续接靠它（card.json 已标 deliveredWithGaps）')
  }
  return lines
}

