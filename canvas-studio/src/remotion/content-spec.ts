/**
 * RQ-12（REQ-038）· **内容规格 schema**（brief → 确定性 spec → manifest）。
 *
 * ## 解决什么
 *
 * playsout 复刻的 `lib/spec.mjs`（221 行、15 张表）是**手搓**的：没有 schema ⇒
 * 换个 brief 就得从头手搓，而且模型「写作文」的自由度太大（写错字段名、漏必填项
 * 都没人拦）。本模块把 spec 定义成**可校验的数据**：模型填空而不是写作文，
 * 校验失败即拒收（RQ-12 验收：spec 校验零错）。
 *
 * ## 与 RQ-10/RQ-21 的接线
 *
 * - `sections[].card` 直接消费 `recipe-cards.ts` 注册表（卡编号）；
 * - `sections[].assets`（slot → URL 映射）喂给生成器的 `ctx.assetSrc`；
 * - `specAssetNeeds()` 汇总**用到的卡**的素材声明并按三路分流（RQ-21：
 *   user / library / generated），同一份 spec 两次运行产出**同一份**清单（确定性）。
 *
 * ## 口径
 *
 * - 时间轴：`sections[].durationSec`（显式）或 `weight`（权重归一）二选一，
 *   fps 把秒折成帧（30fps 基准；末段吃余数保证 Σ = 总帧）；
 * - 确定性：一切数值来源 spec 本身（禁时钟/随机），同 spec ⇒ 同 manifest。
 */
import type { CardAssetDecl, RecipeData } from './recipe-cards.js'
import { getCard, lookupCardId } from './recipe-cards-all.js'
import { checkRecipeData } from './recipe-data.js'
import type { RecipePlan } from './recipes.js'
import { planRecipe } from './recipes.js'
import type { Recipe, RecipeSegment } from './recipes.js'
import type { CellRect } from './cell-projection.js'
import { projectBoxToCell } from './cell-projection.js'
import type { StagePlan } from './stage-plan.js'
import { StagePlanError, planStages } from './stage-plan.js'
import { applyStageTransitions } from './stage-transition.js'
import type { ManifestSegment } from './manifest.js'
import { TEXT_VARIANTS } from './manifest.js'

/** 一屏内的一个单元（RQ-25）：主视觉 + 文案 + 自己的格位。 */
export interface SpecUnit {
  /** 卡编号或卡名（'A2' / 'A2 标题逐字'）；未注册即回落占位。 */
  card: string
  /**
   * **刻意叠层声明**（RQ-R8）：本单元格位与同屏其他单元相交超过容忍阈值时，
   * 写 `true` 才放行 —— 静默遮挡是错，显式声明是设计。缺省 false（无声明）。
   */
  overlap?: boolean
  /** 该单元的主文案（卡生成器的 copy 槽位）。 */
  copy: string
  label?: string
  /**
   * B5（O-10）：数据来源（数据集 + 可复核入口，如 `NASA GISTEMP v4, https://…`；
   * 自测值写 `observed`，占位演示写 `inline`）。
   *
   * 此前 spec 没有这个字段，而编译/渲染两侧都会对「数据卡含数值型事实」报
   * 「缺 dataSource」—— 模型看得到告警、却**无处填**，于是告警永久常驻、被学会忽略。
   * 现在它编译期透传到该单元数据轨的 `dataSource`。
   */
  dataSource?: string
  /** 该单元独占的格位；缺省 = 该屏的 `sections[].cell`，再缺省 = 全屏。 */
  cell?: CellRect
  assetSlots?: Record<string, string>
  accentColor?: string
  /** R11：单元级分段着色（覆盖屏级；语义同 `sections[].highlights`）。 */
  highlights?: Array<{ text: string; color: string }>
  /** D5 / CV-498：结构化参数（单元优先于屏级；透传进卡的 `ctx.data`；支持嵌套对象 / 数组）。 */
  data?: RecipeData
  /**
   * CV-494 批 3a（P4-A 拍板）：变体预设名（与 `card` 同级；单元优先于屏级）。
   * 编译期把注册表 `CardVariant.overrides` 合并进段 `data` 的**底层**
   * （显式 `data` 键优先 —— 用户写的值不被变体预设盖掉）。未知变体名 ⇒
   * `validateContentSpec` 直接拒收（写了不存在的变体是明确输入错误，不是降级场景）。
   */
  variant?: string
}

/**
 * 跨屏常驻层（RQ-26）：一条非全屏底板，从 fromSection 首帧铺到 toSection 末帧。
 *
 * S-5（2026-11-16）：**带 `text` 时出文字轨**（`textCard`，`fadeFrames` 恒 0），
 * 不带则维持"形状底板"。这条能力补的是小红书图文卡的标准骨架：左上角固定小字、
 * 右上角分组标签、全片统一框线 —— 它们跨屏不变，用 `units`（卡，自带入场与 chrome）
 * 承载会带进不需要的动效，用常驻层才是语义正解。
 *
 * 为什么不是「让用户多给几个 units」：真机那份设计稿是 5 个视觉元素，`units`
 * 上限 4，而且每屏会多出 4 次卡的入场动效 —— 用户要的是"一直在那"，不是"每屏重新进"。
 */
export interface SpecCarry {
  id: string
  box: CellRect
  color: string
  /** 圆角（px）；缺省 0。**仅在无 `text` 时生效**（文字层没有底色可圆角）。 */
  radius?: number
  /** 覆盖起点屏 id；缺省 = 第一屏。 */
  fromSection?: string
  /** 覆盖终点屏 id；缺省 = 最后一屏。 */
  toSection?: string
  /**
   * 常驻文字（S-5）：给了它就直接出 `textCard` 轨，不再画形状。
   *
   * 用途就是"全片同一句"：左上角固定文案、分组标签。逐屏不同的文字**不要**用它 ——
   * 那是 `units` 的活（常驻层按定义跨屏不变）。
   */
  text?: string
  /** 文字 variant；缺省 `subtitle`。取值同 `textCard.variant`。 */
  variant?: 'subtitle' | 'dataCard' | 'title' | 'bullets' | 'timecode'
  /** 文字色；缺省白。`color` 仍写作底板色 / 描边色，两者分工与 `textCard` 一致。 */
  textColor?: string
  /** 文字底板色（`subtitle` 才有意义）；缺省透明。 */
  background?: string
  /** 字距（em）；缺省 0。分组的全大写标签常用 0.08~0.12。 */
  letterSpacingEm?: number
}

/** 内容规格（schema 正本；字段语义见各注释）。 */
export interface ContentSpec {
  meta: {
    title: string
    /** 主题（`themes.ts` 的 id；缺省 cold-tech）。 */
    theme?: string
    /** 帧率（缺省 30）。 */
    fps?: number
    /** 总时长（秒；与 sections 的时长/权重共同定帧）。 */
    durationSec?: number
    /**
     * B1（RQ-N2）：屏数与节奏交给 `planStages()` 算 —— 屏数 = clamp(round(时长/6.5), 2, 40)，
     * 单屏 4–10s，屏边界向 TTS 句起点（`stageBoundarySec`）±0.6s 吸附。
     * **显式 true 才启用**；缺省/ false = 旧行为逐字段不变（回归纪律）。
     * 启用后 sections 只管内容（每段不许带 durationSec/weight），且段数必须等于算出的屏数。
     */
    autoStages?: boolean
    /**
     * B5（O-8）：autoStages 的**目标屏长**（秒）；缺省 6.5（`TARGET_STAGE_SEC`）。
     *
     * 存在的理由：屏数 = round(时长 / 目标屏长)，与信息量无关 —— 20s 知识型片默认
     * 3 屏 × 6.7s，实测只有 40 字（2 字/秒）。想更密就写 4（20s → 5 屏），
     * 但**必须与 sections 段数同时改**：两处都是「屏数」的事实来源，改一处只会得到
     * 一条「屏数与段数不符」的拒收（错误信息会直接把该改成几段算给你）。
     */
    targetStageSec?: number
    /**
     * TTS 句起点（秒，严格升序；来自 tts_narration 回执 `audio.voiceOver[].startSec` 换算）。
     * 仅 `autoStages: true` 时参与屏边界吸附；只写本字段不开 autoStages 会被警告「不生效」。
     */
    stageBoundarySec?: number[]
  }
  /** 段序列（每段 = 一屏；一屏可含 1–4 个单元）。 */
  sections: Array<{
    id: string
    /** 卡编号或卡名（'A2' / 'A2 标题逐字'）；缺省 = 占位段（回落路径）。 */
    card?: string
    /**
     * 主文案（卡生成器的 copy 槽位；B1 用 `k:v; k:v` 行内格式）。
     *
     * **`units` 型段可缺省**：一屏多单元时没有「屏级文案槽」，文案在各单元里。
     * 旧口径强制非空 ⇒ 真机会话 6f8ba13c 里模型为了过校验，把两个单元的文案拼成
     * 一句塞进 `copy`，顺手把 `-60°C` 写成 `-64°C` —— 一个纯格式校验，污染了成片里
     * 唯一的数值。缺省时配方切分用各单元文案拼合（只作时长权重参考，不上屏）。
     */
    copy?: string
    /** 段时长（秒，显式）；与 weight 二选一，都给时长优先。 */
    durationSec?: number
    /** 时长权重（无显式时长时按权重归一）。 */
    weight?: number
    /** 段标签（eyebrow / dataCard 标题用）。 */
    label?: string
    /** 素材槽位 → 同源 URL（喂生成器）。 */
    assetSlots?: Record<string, string>
    /** 强调色覆盖（缺省统一 #4f9cf9）。 */
    accentColor?: string
    /**
     * B5（O-10）：该屏的数据来源（units 型屏的每个单元可各自覆盖）。
     * 透传到数据轨 `dataSource`；不填则保留既有告警（诚实：没来源就是没来源）。
     */
    dataSource?: string
    /**
     * R11（2026-11-16）：**分段着色** —— 把 `copy` 里出现的子串染成指定颜色。
     *
     * 参照实物（小红书财经科普）：大标题「继续，还是回来」里「继续」橙、「回来」青，
     * 中间「还是」保持白。这是这类片最强的视觉记忆点，而此前 spec 只能整句一个
     * `accentColor`。语义与 `textCard.highlights` 完全一致（`indexOf` 第一处、
     * 互不重叠、找不到就 warn），spec 只负责把它送到卡。
     */
    highlights?: Array<{ text: string; color: string }>
    /**
     * 该屏的缺省格位（RQ-25）。给了 `units` 而未逐个给 `cell` 时，所有单元共享它；
     * 两者都缺省 = 全屏（与今天行为逐字段一致）。
     */
    cell?: CellRect
    /**
     * D5（2026-11-26）：结构化数值参数通道 —— 键 → 有限数 / 短字符串，透传进该屏
     * 卡生成器的 `ctx.data`（演示卡读轨道半径/周期等物理量的唯一入口，不 parse copy）。
     * 单元级 `units[].data` 优先。
     */
    data?: RecipeData
    /**
     * CV-494 批 3a（P4-A）：本屏卡的变体预设名（`units[].variant` 优先）。
     * 编译期合并进段 data 底层；未知变体名 ⇒ validateContentSpec 拒收。
     */
    variant?: string
    /**
     * 一屏多单元（RQ-25）：1–4 个，共享该屏的时间窗、各占自己的格位。
     * **与 `card` 互斥**（同给即校验失败）。
     */
    units?: SpecUnit[]
  }>
  /** 字幕表（可选；词级字幕请走 caption 轨，本表只做占位校对）。 */
  captions?: Array<{ text: string; startSec?: number; endSec?: number }>
  /** 音效钉帧表（可选；由 VO 能量谷推导的工具另行落）。 */
  sfx?: Array<{ name: string; startSec?: number; gain?: number }>
  /** 跨屏常驻层（RQ-26）：真机 45s 版为 0 块，手写 60s 版 9 块，差的就是这个字段。 */
  carry?: SpecCarry[]
}

/** 素材需求清单条目（RQ-21 分流的数据面；比 CardAssetDecl 多 slot 上下文）。 */
export interface SpecAssetNeed extends CardAssetDecl {
  /** 需要它的段 id。 */
  readonly segmentId: string
}

/** spec 校验结论（与 ManifestValidation 同形）。 */
export interface ContentSpecValidation {
  ok: boolean
  errors: string[]
  warnings: string[]
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 格位校验（RQ-25）：中心点百分比，宽高为正；`fontScale` 缺省由短边推导。 */
/**
 * 同屏格位相交的容忍阈值（占较小格位面积的百分比）。
 * D4 标定初值 5%（贴边 / 呼吸位预留 / 浮点），标定表见 docs/plans/REQ-038-R7-…md §11.6；
 * 复核条件：出现被误拒的合法叠层样本 → 放宽；出现 5–10% 的明显遮挡漏网 → 收紧。改值只改此处。
 */
export const CELL_OVERLAP_TOLERANT_PERCENT = 5

/**
 * 多单元入场的错峰帧数（RQ-R9/P2-14，D6 拍板：不加豁免字段）。
 *
 * 为什么：spec 多单元同帧入场是「同帧齐动」告警的源头（复盘 20 条 #14：ML-01/05/07
 * 家族，真机 176+ 条）；在**产生路径上生成正确默认值**比事后修复 manifest 少一类
 * 「自动改用户片子」的哲学冲突。错峰 = 后续单元的轨整体延后 k×4 帧——卡内部动画
 * 相对轨起点，随轨平移，节拍不散。刻意齐动的观感差异仅 3–6 帧（lint 自己的 hint
 * 就是「错峰 3–6 帧」），误伤样本出现再加声明机制（与 A1 overlap 同节奏）。
 */
export const UNIT_ENTRANCE_STAGGER_FRAMES = 4

/**
 * 两格位的相交率（box 中心语义，与 ML-13 的 box 交同口径）：相交面积 / 较小格位面积 × 100。
 */
export function cellOverlapPercent(a: CellRect, b: CellRect): number {
  const ax0 = a.x - a.w / 2
  const ax1 = a.x + a.w / 2
  const ay0 = a.y - a.h / 2
  const ay1 = a.y + a.h / 2
  const bx0 = b.x - b.w / 2
  const bx1 = b.x + b.w / 2
  const by0 = b.y - b.h / 2
  const by1 = b.y + b.h / 2
  const iw = Math.min(ax1, bx1) - Math.max(ax0, bx0)
  const ih = Math.min(ay1, by1) - Math.max(ay0, by0)
  if (iw <= 0 || ih <= 0) return 0
  const minArea = Math.min(a.w * a.h, b.w * b.h)
  if (minArea <= 0) return 0
  return ((iw * ih) / minArea) * 100
}

function checkCell(value: unknown, at: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${at} 必须是对象（{ x, y, w, h } 百分比中心点，与 box 同口径）`)
    return
  }
  for (const key of ['x', 'y', 'w', 'h'] as const) {
    const n = value[key]
    if (typeof n !== 'number' || !Number.isFinite(n)) {
      errors.push(`${at}.${key} 必须是数值`)
      continue
    }
    if (key === 'w' || key === 'h') {
      if (n <= 0 || n > 100) errors.push(`${at}.${key} 必须在 (0, 100] 内（当前 ${String(n)}）`)
    } else if (n < 0 || n > 100) {
      errors.push(`${at}.${key} 必须在 [0, 100] 内（当前 ${String(n)}）`)
    }
  }
  if (value.fontScale !== undefined) {
    // 保留字段但不承诺生效：textCard 白名单没有 fontSize，字号由 planTextFit 按 box 推。
    // 仍然校验形态，避免将来接线时留一个没人验过的字段。
    errors.push(`${at}.fontScale 暂不生效 —— textCard 的字号由 planTextFit 按 box 宽度推，请改用格位宽度控制字号`)
  }
}

/**
 * R11：`highlights` 的**形态**校验（spec 侧）。
 *
 * 只验「像不像一份着色说明」，不验子串是否真的在 copy 里 —— 那一层在
 * `validateManifest`（编译后 textCard 轨上）做，因为 copy 可能还要经
 * `patch_spec_section` 改一轮，此刻判「找不到」会误伤。
 */
function checkHighlights(value: unknown, at: string, errors: string[]): void {
  if (value === undefined) return
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${at} 必须是非空数组（如 [{ "text": "继续", "color": "#F5A623" }]）`)
    return
  }
  if (value.length > 6) {
    errors.push(`${at} 最多 6 项（当前 ${String(value.length)}）—— 一屏标题挂 6 个以上高亮 = 没有重点`)
    return
  }
  value.forEach((entry, index) => {
    const entryAt = `${at}[${String(index)}]`
    if (!isRecord(entry)) {
      errors.push(`${entryAt} 必须是对象（{ text, color }）`)
      return
    }
    if (!isNonEmptyString(entry.text)) errors.push(`${entryAt}.text 必须是非空字符串（要高亮的那段原文）`)
    if (!isNonEmptyString(entry.color)) errors.push(`${entryAt}.color 必须是非空字符串（CSS 颜色，如 #F5A623）`)
  })
}

/** CV-494 批 3a（P4-A）：变体预设 → data 覆盖（未知名已由 checkVariant 拒收，此处静默忽略兜底）。 */
function variantOverridesFor(card: NonNullable<ReturnType<typeof getCard>>, variant: string | undefined): RecipeData | undefined {
  if (variant === undefined) return undefined
  const found = card.variants?.find((candidate) => candidate.id === variant)
  return found === undefined ? undefined : { ...found.overrides }
}

/**
 * CV-494 批 3a：变体预设名校验 —— 卡在册时必须命中注册表 `variants` 表
 * （P4-A：未知变体名是明确输入错误 ⇒ error 拒收；卡本身未注册走占位回落，
 * variant 一并丢弃 ⇒ 与 card 同判给 warning）。
 */
function checkVariant(
  card: unknown,
  variant: unknown,
  at: string,
  errors: string[],
  warnings: string[],
): void {
  if (variant === undefined) return
  if (!isNonEmptyString(variant)) {
    errors.push(`${at}.variant 必须是非空字符串（注册表 variants 表里的 id，如 'slow-wave'）`)
    return
  }
  const cardId = typeof card === 'string' ? lookupCardId(card) : null
  if (cardId === null) {
    warnings.push(`${at}.variant "${variant}" 所在的卡未注册 —— 占位回落时变体一并丢弃`)
    return
  }
  const cardDef = getCard(cardId)
  if (cardDef !== undefined && !cardDef.variants?.some((candidate) => candidate.id === variant)) {
    const known = cardDef.variants?.map((candidate) => `\`${candidate.id}\``).join(' / ') ?? '（本卡未声明任何变体）'
    errors.push(`${at}.variant "${variant}" 不是卡 ${cardId} 的变体 —— 可选：${known}（注册期已保证 overrides 键 ⊆ dataKeys）`)
  }
}

/**
 * D5 / CV-498：结构化参数通道形状校验 —— 键非空、值为有限数 / 短字符串 / 嵌套对象 /
 * 数组（深度与规模上限见 `recipe-data.ts`；键名由卡消费，不做白名单）。
 */
function checkData(value: unknown, at: string, errors: string[]): void {
  checkRecipeData(value, at, errors)
}

/**
 * 试算「换个目标屏长会得到几屏」。
 *
 * 只用于错误信息里的建议（`targetStageSec: 4 ⇒ 5 屏`）—— 模型自己算不准这一步：
 * 要复刻 clamp 与可行带（`planStages` 的屏数还要按单屏 4–10s 夹一次），算错就是又一轮
 * 「改 → 再拒收」。算不出来就返回 null（建议不是承诺）。
 */
function tryStageCount(totalSeconds: number, fps: number, targetStageSec: number): number | null {
  try {
    return planStages({ totalSeconds, fps, targetStageSec }).stages.length
  } catch {
    return null
  }
}

/** spec → 校验结论（只报 schema 事实：必填 / 取值域 / 卡可解析性；不猜意图）。 */
/**
 * CV-499：spec 的「**段落主角卡**」清单（段级 `card`，或段内**唯一单元**的 card）。
 *
 * **唯一实现** —— 两处共用：
 * ① `validateContentSpec` 的「同卡多次主角」告警；
 * ② `list_cards` 拿到 `specPath` 时**自动补齐 `usedCards`**（模型忘了传也不会漏判互斥）。
 *
 * 为什么必须共用：一处认多单元、另一处不认，就会出现「回执说没重复、校验器说重复」
 * 的自相矛盾。判据边界写死在这里：一屏多单元 = 同屏并置的合法组合，不参与判定。
 */
export function specLeadCards(spec: unknown): Array<{ segId: string; card: string }> {
  if (!isRecord(spec)) return []
  const sections = spec.sections
  if (!Array.isArray(sections)) return []
  const out: Array<{ segId: string; card: string }> = []
  for (const section of sections) {
    if (!isRecord(section)) continue
    const units = section.units
    const single = Array.isArray(units) && units.length === 1 ? units[0] : undefined
    const raw = isNonEmptyString(section.card)
      ? section.card
      : isRecord(single) && isNonEmptyString(single.card) ? single.card : undefined
    if (raw === undefined) continue
    // 未注册卡各自报过「占位回落」warning，这里不重复；只认真卡号。
    const card = lookupCardId(raw)
    if (card === null) continue
    out.push({ segId: isNonEmptyString(section.id) ? section.id : `#${String(out.length + 1)}`, card })
  }
  return out
}

export function validateContentSpec(spec: unknown): ContentSpecValidation {
  const errors: string[] = []
  const warnings: string[] = []
  if (!isRecord(spec)) return { ok: false, errors: ['spec 必须是 JSON 对象'], warnings }
  const meta = spec.meta
  if (!isRecord(meta)) {
    errors.push('spec.meta 必须是对象')
  } else {
    if (!isNonEmptyString(meta.title)) errors.push('spec.meta.title 必须是非空字符串')
    if (meta.fps !== undefined && (typeof meta.fps !== 'number' || meta.fps < 1 || meta.fps > 120)) {
      errors.push('spec.meta.fps 必须是 1–120 的数值')
    }
    if (meta.durationSec !== undefined && (typeof meta.durationSec !== 'number' || meta.durationSec <= 0 || meta.durationSec > 3600)) {
      errors.push('spec.meta.durationSec 必须是 (0, 3600] 的数值（秒）')
    }
    if (meta.autoStages !== undefined && typeof meta.autoStages !== 'boolean') {
      errors.push('spec.meta.autoStages 必须是布尔值')
    }
    if (meta.targetStageSec !== undefined) {
      const value = meta.targetStageSec
      // 下限 4 与 MIN_STAGE_SEC 同源：比单屏下限更短的目标值只会被 planStages 反向夹回，
      // 写它等于让「我写的 3s」和「算出来的 6.5s」各说一套 —— 直接拒收更诚实。
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 4 || value > 20) {
        errors.push('spec.meta.targetStageSec 必须是 4–20 的秒数（屏长的目标值；缺省 6.5。想更密写 4，想更慢写 8–10）')
      }
    }
  }
  const sections = spec.sections
  if (!Array.isArray(sections) || sections.length === 0) {
    errors.push('spec.sections 必须是非空数组（一段都没有的片不存在）')
  } else {
    if (sections.length > 64) errors.push(`spec.sections 最多 64 段（当前 ${sections.length}）`)
    sections.forEach((section, index) => {
      const at = `spec.sections[${index}]`
      if (!isRecord(section)) {
        errors.push(`${at} 必须是对象`)
        return
      }
      if (!isNonEmptyString(section.id)) errors.push(`${at}.id 必须是非空字符串`)
      // R11-B4：units 型段允许缺省 copy（那一屏没有屏级文案槽）。缺省≠乱填：
      // 给了非字符串仍然拒收，避免「反正能过」把对象/数字塞进文案槽。
      const multiUnit = Array.isArray(section.units) && section.units.length > 0
      if (section.copy === undefined || section.copy === '') {
        if (!multiUnit) errors.push(`${at}.copy 必须是非空字符串（卡生成器的 copy 槽位）`)
      } else if (!isNonEmptyString(section.copy)) {
        errors.push(`${at}.copy 必须是字符串（卡生成器的 copy 槽位）`)
      }
      if (section.durationSec !== undefined && (typeof section.durationSec !== 'number' || section.durationSec <= 0)) {
        errors.push(`${at}.durationSec 必须是正数（秒）`)
      }
      if (section.weight !== undefined && (typeof section.weight !== 'number' || section.weight <= 0)) {
        errors.push(`${at}.weight 必须是正数`)
      }
      if (section.card !== undefined && isNonEmptyString(section.card) && lookupCardId(section.card) === null) {
        warnings.push(`${at}.card "${section.card}" 未注册 —— 该段将走占位回落（RQ-10 回落路径）`)
      }
      // CV-494 批 3a：变体预设名校验 —— 卡在册时必须命中注册表 variants 表。
      // 卡本身未注册走占位回落（variant 一并丢弃），给 warning 不给 error（与 card 同判）。
      checkVariant(section.card, section.variant, at, errors, warnings)
      // R11：分段着色 —— 形态校验收在 spec 侧（manifest 侧还会再校一次子串命中）。
      // 只验形态不验命中：命中要求 copy 已定稿，而 copy 在 patch_spec_section 里还会改。
      checkHighlights(section.highlights, `${at}.highlights`, errors)
      checkData(section.data, at, errors)
      if (section.highlights !== undefined && !isNonEmptyString(section.copy) && section.units === undefined) {
        warnings.push(`${at} 写了 highlights 但没有屏级 copy —— 高亮要落在具体文本上（units 型屏请写在各单元里）`)
      }
      // RQ-25：格位与多单元。两者都是可选字段，缺省即旧行为（这是回归纪律）。
      if (section.card !== undefined && section.units !== undefined) {
        errors.push(`${at} 的 card 与 units 互斥 —— 单单元写 card，多单元写 units（两个都给会让「谁是主视觉」无解）`)
      }
      if (section.cell !== undefined) checkCell(section.cell, `${at}.cell`, errors)
      if (section.units !== undefined) {
        if (!Array.isArray(section.units) || section.units.length === 0) {
          errors.push(`${at}.units 必须是非空数组（不分区就别写这个字段）`)
        } else if (section.units.length > 4) {
          errors.push(`${at}.units 最多 4 个单元（当前 ${String(section.units.length)}）—— 一屏塞 5 个东西谁也不读`)
        } else {
          section.units.forEach((unit, unitIndex) => {
            const unitAt = `${at}.units[${String(unitIndex)}]`
            if (!isRecord(unit)) {
              errors.push(`${unitAt} 必须是对象`)
              return
            }
            if (!isNonEmptyString(unit.card)) errors.push(`${unitAt}.card 必须是非空字符串`)
            else if (lookupCardId(unit.card) === null) {
              warnings.push(`${unitAt}.card "${unit.card}" 未注册 —— 该单元将走占位回落`)
            }
            checkVariant(unit.card, unit.variant, unitAt, errors, warnings)
            if (!isNonEmptyString(unit.copy)) errors.push(`${unitAt}.copy 必须是非空字符串`)
            if (unit.cell !== undefined) checkCell(unit.cell, `${unitAt}.cell`, errors)
            checkHighlights(unit.highlights, `${unitAt}.highlights`, errors)
            checkData(unit.data, unitAt, errors)
            if (unit.overlap !== undefined && typeof unit.overlap !== 'boolean') {
              errors.push(`${unitAt}.overlap 必须是布尔值（刻意叠层声明：true = 本格位允许与同屏其他单元相交）`)
            }
          })
          // RQ-R8（A1）：同屏格位相交分级校验 —— 动效在格位内部（卡内动画），跨格位的长期
          // 并存只有两种解释：写错了，或刻意叠层（overlap: true 显式声明）。≤5% 贴边放行。
          const pairCells = section.units.map((unit) => {
            const raw = (isRecord(unit) && isRecord((unit as Record<string, unknown>).cell))
              ? (unit as Record<string, unknown>).cell as Record<string, unknown>
              : (isRecord(section.cell) ? section.cell as Record<string, unknown> : {})
            return {
              x: typeof raw.x === 'number' ? raw.x : 50,
              y: typeof raw.y === 'number' ? raw.y : 50,
              w: typeof raw.w === 'number' ? raw.w : 100,
              h: typeof raw.h === 'number' ? raw.h : 100,
            }
          })
          for (let i = 0; i < section.units.length; i++) {
            for (let j = i + 1; j < section.units.length; j++) {
              const ui = section.units[i] as { overlap?: unknown } | null
              const uj = section.units[j] as { overlap?: unknown } | null
              if (ui?.overlap === true || uj?.overlap === true) continue
              const pct = cellOverlapPercent(pairCells[i] as CellRect, pairCells[j] as CellRect)
              if (pct > CELL_OVERLAP_TOLERANT_PERCENT) {
                errors.push(
                  `${at} 的格位 units[${String(i)}] 与 units[${String(j)}] 相交 ${String(Math.round(pct))}%（占较小格位）—— `
                    + '同屏内容格位长期并存是遮挡不是动效（动效在格位内部）：把两个格位错开，'
                    + `或在刻意叠层的单元上写 "overlap": true 声明设计意图（≤${String(CELL_OVERLAP_TOLERANT_PERCENT)}% 贴边自动放行）`,
                )
              }
            }
          }
        }
      }
      const slots = section.assetSlots
      if (slots !== undefined) {
        if (!isRecord(slots)) errors.push(`${at}.assetSlots 必须是对象（slot → URL）`)
        else {
          for (const [slot, url] of Object.entries(slots)) {
            if (!isNonEmptyString(url)) errors.push(`${at}.assetSlots.${slot} 必须是非空字符串 URL`)
          }
        }
      }
    })

    // CV-499（互斥收口）：**同卡多次当段落主角**。卡片互斥判据只在 `list_cards` 被调用时
    // 生效，而模型容易「整支片只查一次」—— 第三段重复用同一张卡就无人提醒（真机
    // session-c59eaebb：FX6 在 s1/s3 两段当主角，回复里 0 次声明）。
    // 判据只到「段落主角」：段级 `card`，或段内**唯一单元**的 card；一屏多单元是同屏
    // 并置的合法组合，不参与判定。**只出 warning 不硬拦** —— 首尾呼应是常见编排意图
    // （同一张卡开场＋收尾），硬拒会造出「合法片落不了地」的假缺陷。
    const leadByCard = new Map<string, string[]>()
    for (const item of specLeadCards(spec)) {
      const seen = leadByCard.get(item.card)
      if (seen === undefined) leadByCard.set(item.card, [item.segId])
      else seen.push(item.segId)
    }
    for (const [card, segIds] of leadByCard) {
      if (segIds.length < 2) continue
      warnings.push(
        `${card} 在 ${String(segIds.length)} 段当段落主角（${segIds.join(' / ')}）—— 卡片互斥是段级滚动判据：`
          + '下一段选卡时 `list_cards({ usedCards })` 会把它判 ❌。首尾呼应是合法意图，'
          + '但要在回复里显式声明「刻意重复」；否则换一张同类卡（同类替代读 card-catalog 的「同义卡」）',
      )
    }
  }
  // B1（RQ-N2）：autoStages —— 屏数与节奏由 planStages 算，sections 只管内容。
  // 对账失败即拒收（两种意图打架：模型数了一遍屏，工具算了一遍屏，必须只留一个）。
  if (isRecord(meta) && meta.autoStages === true) {
    const durationSec = meta.durationSec
    if (typeof durationSec !== 'number' || durationSec <= 0) {
      errors.push('spec.meta.autoStages 开启时必须给 meta.durationSec —— 屏数 = round(时长 / 6.5)，没有总时长就无解')
    } else {
      if (Array.isArray(sections)) {
        sections.forEach((section, index) => {
          if (isRecord(section) && (section.durationSec !== undefined || section.weight !== undefined)) {
            errors.push(`spec.sections[${index}] 在 autoStages 下不能带 durationSec/weight —— 节奏归 planStages（单屏 4–10s）；要自己控节奏就关掉 autoStages`)
          }
        })
      }
      const boundaries = meta.stageBoundarySec
      if (boundaries !== undefined && Array.isArray(boundaries)) {
        boundaries.forEach((value, index) => {
          if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > durationSec) {
            errors.push(`spec.meta.stageBoundarySec[${index}] 必须是 [0, ${String(durationSec)}] 内的秒数，收到 ${String(value)}`)
          } else if (index > 0 && (value as number) <= (boundaries[index - 1] as number)) {
            errors.push(`spec.meta.stageBoundarySec 必须严格升序（TTS 句起点），[${String(index - 1)}] ≥ [${String(index)}]`)
          }
        })
      }
      if (Array.isArray(sections) && sections.length > 0) {
        try {
          const fps = typeof meta.fps === 'number' && meta.fps >= 1 ? meta.fps : 30
          const target = typeof meta.targetStageSec === 'number' ? meta.targetStageSec : undefined
          const stagePlan = planStages({
            totalSeconds: durationSec,
            fps,
            ...(target === undefined ? {} : { targetStageSec: target }),
            ...(Array.isArray(boundaries) ? { boundaries: boundaries.map((value) => Math.round((value as number) * fps)) } : {}),
          })
          if (stagePlan.stages.length !== sections.length) {
            // B5（O-8）：把「换屏长会算出几段」直接算给模型 —— 这一步它自己算不准
            // （要复刻 clamp / 可行带），而算错一次就是一轮「改 → 再拒收」的循环。
            // 没写 targetStageSec 时建议更密的 4s；已经写了就说明「回到缺省会得几段」。
            const other = target === undefined ? 4 : 6.5
            const otherCount = tryStageCount(durationSec, fps, other)
            const hint = otherCount === null || otherCount === stagePlan.stages.length
              ? ''
              : (target === undefined
                ? `。想更密可写 meta.targetStageSec: 4 ⇒ ${String(otherCount)} 屏（sections 也要同步改成 ${String(otherCount)} 段）`
                : `。反过来，去掉 meta.targetStageSec（回到 6.5s/屏）⇒ ${String(otherCount)} 屏`)
            errors.push(
              `autoStages 算出 ${String(stagePlan.stages.length)} 屏（round(${String(durationSec)}/${String(target ?? 6.5)})${stagePlan.meta.clamped ? '，触到屏数上限' : ''}），但 sections 写了 ${String(sections.length)} 段 —— `
                + `把 sections 调成 ${String(stagePlan.stages.length)} 段，或关掉 autoStages 自己控节奏${hint}`,
            )
          }
        } catch (cause) {
          // planStages 抛错（如时长不足单屏下限）→ 转成校验错误回给模型，不是吞掉。
          errors.push(`autoStages 算不出屏表：${cause instanceof Error ? cause.message : String(cause)}`)
        }
      }
    }
  } else if (isRecord(meta) && meta.stageBoundarySec !== undefined) {
    warnings.push('spec.meta.stageBoundarySec 写了但没开 autoStages —— 本字段只在 autoStages: true 时参与屏边界吸附，当前不生效')
  }
  const captions = spec.captions
  if (captions !== undefined) {
    if (!Array.isArray(captions)) errors.push('spec.captions 必须是数组')
    else {
      captions.forEach((caption, index) => {
        if (!isRecord(caption) || !isNonEmptyString(caption.text)) {
          errors.push(`spec.captions[${index}].text 必须是非空字符串`)
        }
      })
    }
  }
  const sfx = spec.sfx
  if (sfx !== undefined) {
    if (!Array.isArray(sfx)) errors.push('spec.sfx 必须是数组')
    else {
      sfx.forEach((event, index) => {
        if (!isRecord(event) || !isNonEmptyString(event.name)) {
          errors.push(`spec.sfx[${index}].name 必须是非空字符串`)
        }
        if (isRecord(event) && event.startSec !== undefined && (typeof event.startSec !== 'number' || event.startSec < 0)) {
          errors.push(`spec.sfx[${index}].startSec 必须是 ≥0 的数值（秒）`)
        }
      })
    }
  }
  // RQ-26：跨屏常驻层。fromSection / toSection 指向不存在的屏必须报错 ——
  // 静默丢一条常驻层就是「又变回 0 块底板」，而这个错误在成片里看不出来。
  const carry = spec.carry
  if (carry !== undefined) {
    if (!Array.isArray(carry)) errors.push('spec.carry 必须是数组')
    else {
      const order = new Map<string, number>()
      if (Array.isArray(sections)) {
        sections.forEach((section, index) => {
          if (isRecord(section) && isNonEmptyString(section.id) && !order.has(section.id)) order.set(section.id, index)
        })
      }
      carry.forEach((item, index) => {
        const at = `spec.carry[${index}]`
        if (!isRecord(item)) {
          errors.push(`${at} 必须是对象`)
          return
        }
        if (!isNonEmptyString(item.id)) errors.push(`${at}.id 必须是非空字符串`)
        if (!isNonEmptyString(item.color)) errors.push(`${at}.color 必须是非空字符串`)
        if (item.box === undefined) errors.push(`${at}.box 必填（常驻层的形状与位置）`)
        else checkCell(item.box, `${at}.box`, errors)
        for (const key of ['fromSection', 'toSection'] as const) {
          const id = item[key]
          if (id === undefined) continue
          if (!isNonEmptyString(id)) errors.push(`${at}.${key} 必须是非空字符串`)
          else if (!order.has(id)) errors.push(`${at}.${key} 指向不存在的屏 "${id}"`)
        }
        const from = isNonEmptyString(item.fromSection) ? order.get(item.fromSection) : 0
        const to = isNonEmptyString(item.toSection) ? order.get(item.toSection) : (order.size === 0 ? 0 : order.size - 1)
        if (from !== undefined && to !== undefined && from > to) {
          errors.push(`${at} 的 fromSection 在 toSection 之后 —— 常驻层的时间窗是空的`)
        }
        // S-5：带 text 的常驻层出文字轨 —— 字段白名单必须在这里拦死，
        // 否则一个拼错的 variant 会一路走到渲染层才「什么都没显示」。
        if (item.text !== undefined) {
          if (!isNonEmptyString(item.text)) {
            errors.push(`${at}.text 必须是非空字符串（要空着就别写这个字段，写了空串会得到一条看不见的轨）`)
          }
          if (item.variant !== undefined && (typeof item.variant !== 'string' || !TEXT_VARIANTS.has(item.variant))) {
            errors.push(`${at}.variant 非法（${String(item.variant)}）—— 白名单：${[...TEXT_VARIANTS].join(' / ')}`)
          }
          if (item.textColor !== undefined && !isNonEmptyString(item.textColor)) {
            errors.push(`${at}.textColor 必须是非空字符串（文字色；底板色请用 color）`)
          }
          if (item.letterSpacingEm !== undefined && (typeof item.letterSpacingEm !== 'number' || !Number.isFinite(item.letterSpacingEm))) {
            errors.push(`${at}.letterSpacingEm 必须是有限数值（em）`)
          }
          if (item.radius !== undefined) {
            warnings.push(`${at} 同时有 text 与 radius —— radius 只作用于形状底板，文字层没有底色可圆角（已忽略）`)
          }
        } else if (item.variant !== undefined || item.textColor !== undefined || item.letterSpacingEm !== undefined) {
          warnings.push(`${at} 写了 variant / textColor 却没有 text —— 这些字段只在文字常驻层生效（已忽略）`)
        }
      })
    }
  }
  return { ok: errors.length === 0, errors, warnings }
}

/**
 * RQ-21 · **素材需求清单**（确定性）：汇总 spec 用到的卡的 `assets` 声明，
 * 按 source 三路分组返回。同一份 spec 两次调用产出同一份清单（深比较相等）。
 */
export function specAssetNeeds(spec: ContentSpec): {
  user: SpecAssetNeed[]
  library: SpecAssetNeed[]
  generated: SpecAssetNeed[]
  /** 全部条目（未分流；按段序稳定排序）。 */
  all: SpecAssetNeed[]
} {
  const all: SpecAssetNeed[] = []
  for (const section of spec.sections) {
    const cardId = section.card === undefined ? null : lookupCardId(section.card)
    if (cardId === null) continue
    const card = getCard(cardId)
    if (card === undefined) continue
    for (const decl of card.assets) {
      all.push({ ...decl, segmentId: section.id })
    }
  }
  const by = (source: SpecAssetNeed['source']): SpecAssetNeed[] => all.filter((need) => need.source === source)
  return { user: by('user'), library: by('library'), generated: by('generated'), all }
}

/** spec 段 → recipes.ts 的 RecipeSegment 形状（复用 planRecipe 的时长切分）。 */
function toRecipe(spec: ContentSpec): Recipe {
  const segments: RecipeSegment[] = spec.sections.map((section) => ({
    id: section.id,
    label: section.label ?? section.id,
    card: section.card ?? '—',
    // durationSec 显式时换算成权重近似（fps 无关：权重只用于相对切分）；都缺省给 1。
    weight: section.durationSec ?? section.weight ?? 1,
    // units 型段缺省 copy：拼合各单元文案只用于「这屏有多长/多满」的相对切分，
    // 不参与上屏（上屏文案来自 `resolveUnits`）。
    copy: section.copy ?? (section.units ?? []).map((unit) => unit.copy).join('；'),
  }))
  return {
    id: 'content-spec',
    title: spec.meta.title,
    note: '由 content-spec 确定性生成',
    theme: spec.meta.theme ?? 'cold-tech',
    segments,
    assets: [],
  }
}

/** 一屏的单元列表（RQ-25）：`units` 优先，否则把 `card` 当唯一单元（旧行为）。 */
function resolveUnits(section: ContentSpec['sections'][number]): SpecUnit[] {
  if (Array.isArray(section.units) && section.units.length > 0) return section.units
  return [{
    card: section.card ?? '',
    copy: section.copy ?? '',
    ...(section.label === undefined ? {} : { label: section.label }),
    ...(section.assetSlots === undefined ? {} : { assetSlots: section.assetSlots }),
    ...(section.accentColor === undefined ? {} : { accentColor: section.accentColor }),
    ...(section.dataSource === undefined ? {} : { dataSource: section.dataSource }),
    ...(section.highlights === undefined ? {} : { highlights: section.highlights }),
  }]
}

/**
 * 屏级 chrome 的轨 id 后缀：底板 / 眉标 / 点阵 / 光晕 / 暗角。
 *
 * 这些是「一屏一份」的装饰，不是「一个单元一份」。多单元屏若每个单元各出一层，
 * 画面就变成两层 `#0d1322` 底板 + 两个叠在同一位置的眉标 + 两层点阵（更亮）+ 两层
 * 暗角（更黑）—— 真机会话的 s2 正是如此：明明只有一句话，画面重复两遍（P2-9）。
 *
 * 用 id 后缀判定而不是让卡生成器返回 null：`tid()`（`${segmentId}-${part}`）本来就是
 * 卡与宿主的共享约定，规则收在这一处比改 7 张卡 + 每个调用点 filter 更不容易漏。
 */
const SCREEN_CHROME_SUFFIXES = ['-base', '-eyebrow', '-dots', '-glow', '-vignette'] as const

/** 这条轨是不是屏级 chrome（底板 / 眉标 / 装饰）。 */
export function isScreenChrome(track: Record<string, unknown>): boolean {
  const id = typeof track.id === 'string' ? track.id : ''
  return SCREEN_CHROME_SUFFIXES.some((suffix) => id.endsWith(suffix))
}

/**
 * B5（O-9 / P2-9）：一屏多单元时，只让**首个单元**出屏级 chrome。
 *
 * `unitIndex === 0` 时原样返回（浅拷贝，调用方随后会原地平移 startFrame，不能改到
 * 卡生成器返回的原对象）。裁掉的只有 chrome，单元自己的内容轨（文案/图表/素材）全留。
 */
export function dropRepeatedUnitChrome(
  tracks: readonly Record<string, unknown>[],
  unitIndex: number,
): Record<string, unknown>[] {
  if (unitIndex === 0) return tracks.map((track) => ({ ...track }))
  return tracks
    .filter((track) => !isScreenChrome(track))
    .map((track) => ({ ...track }))
}


/**
 * 把一组单元轨投影进格位（RQ-25）。
 *
 * - 几何：`projectBoxToCell` 仿射映射（卡内部仍是 100%×100% 坐标系，卡不用改）；
 * - 字号：**不在这里动** —— `textCard` 白名单没有 `fontSize`，字由 `planTextFit`
 *   按 box 宽度实时推（详见 `cell-projection.ts` 头注释）。硬塞会被校验拒收；
 * - id：多单元时加 `u{i}-` 前缀，否则两个单元各自生成的 `t1` 会撞号（manifest 查重）。
 *
 * `cell === undefined` 时**原样返回**（同一个数组引用）—— 这是「旧 spec 逐字段不变」的
 * 执行点：不投影、不改 id。
 */
function projectUnitTracks(
  generated: Record<string, unknown>[],
  cell: CellRect | undefined,
  idPrefix: string | undefined,
): Record<string, unknown>[] {
  if (cell === undefined) return generated
  const prefix = idPrefix ?? ''
  return generated.map((track) => {
    const next: Record<string, unknown> = { ...track }
    if (prefix !== '' && typeof next.id === 'string') next.id = `${prefix}${next.id}`
    const box = next.box
    if (isRecord(box)
      && typeof box.x === 'number' && typeof box.y === 'number'
      && typeof box.w === 'number' && typeof box.h === 'number') {
      next.box = projectBoxToCell({ x: box.x, y: box.y, w: box.w, h: box.h }, cell)
    }
    return next
  })
}

/** 跨屏常驻层 → 轨（RQ-26）：帧窗 = fromSection 首帧到 toSection 末帧。 */
function buildCarryTracks(spec: ContentSpec, timeline: RecipePlan['timeline']): Record<string, unknown>[] {
  const carries = spec.carry
  if (!Array.isArray(carries) || carries.length === 0) return []
  const first = timeline[0]
  const last = timeline[timeline.length - 1]
  if (first === undefined || last === undefined) return []
  const byId = new Map(timeline.map((slot) => [slot.id, slot]))
  const out: Record<string, unknown>[] = []
  for (const item of carries) {
    const from = item.fromSection === undefined ? first : (byId.get(item.fromSection) ?? first)
    const to = item.toSection === undefined ? last : (byId.get(item.toSection) ?? last)
    const window = {
      startFrame: from.startFrame,
      // 常驻层不做入场：每进一屏闪一次就不叫常驻了。
      fadeFrames: 0,
      durationInFrames: Math.max(1, to.startFrame + to.durationInFrames - from.startFrame),
    }
    // S-5：有 text ⇒ 文字层。字段全部走 `textCard` 既有的白名单，
    // 没有新增轨型 —— 这是「接到现有管线」，不是造新管线。
    if (item.text !== undefined && item.text !== '') {
      out.push({
        id: item.id,
        type: 'textCard',
        variant: item.variant ?? 'subtitle',
        text: item.text,
        box: { x: item.box.x, y: item.box.y, w: item.box.w, h: item.box.h },
        color: item.textColor ?? item.color,
        ...(item.background === undefined ? {} : { background: item.background }),
        ...(item.letterSpacingEm === undefined ? {} : { letterSpacingEm: item.letterSpacingEm }),
        ...window,
      })
      continue
    }
    out.push({
      id: item.id,
      type: 'shape',
      shape: 'rect',
      color: item.color,
      box: { x: item.box.x, y: item.box.y, w: item.box.w, h: item.box.h },
      ...(item.radius === undefined ? {} : { radius: item.radius }),
      ...window,
    })
  }
  return out
}

/**
 * spec → 配方计划（确定性）。卡已注册的段走生成器（RQ-10 接线）；
 * 未注册的段回落 planRecipe 的占位轨。返回里带素材需求清单（RQ-21）。
 */
/**
 * R11 · O-2：由**已左移的**屏桶聚合出段表（`meta.segments`）。
 *
 * 为什么从屏桶聚合而不是从 `timeline` / `planStages` 算：`applyStageTransitions`
 * 会把下一屏的轨整体左移 10 帧造叠化窗（200 → 190），`timeline` 里的屏起点是
 * **左移前**的等分边界。拿等分边界当段窗，每段末尾就会含下一段入场画面 ——
 * 改 s2 必脏 s1（实测 1 复用 / 2 重渲）。屏桶里的 `startFrame` 是渲染器真正
 * 看到的帧号，直接聚合才是「段的内容窗」。
 *
 * 严格性：首段强制从 0 起；任何非严格升序（异常轨 / 空屏重叠）⇒ 返回 `[]`，
 * 让渲染侧回退旧边界推导。**宁可不用段表，也不产出零宽或倒序段**。
 */
export function planSegmentsFromScreens(
  screens: readonly (readonly Record<string, unknown>[])[],
  timeline: readonly { id: string; startFrame: number }[],
  totalFrames: number,
): ManifestSegment[] {
  if (screens.length === 0 || totalFrames <= 0) return []
  const starts: number[] = []
  for (let i = 0; i < screens.length; i += 1) {
    const fallbackRaw = timeline[i]?.startFrame
    const fallback = typeof fallbackRaw === 'number' ? Math.round(fallbackRaw) : 0
    let earliest = Number.POSITIVE_INFINITY
    for (const track of screens[i] ?? []) {
      const value = track.startFrame
      if (typeof value === 'number' && Number.isFinite(value) && value < earliest) earliest = value
    }
    starts.push(Number.isFinite(earliest) ? Math.max(0, Math.round(earliest)) : Math.max(0, fallback))
  }
  starts[0] = 0
  for (let i = 1; i < starts.length; i += 1) {
    if ((starts[i] as number) <= (starts[i - 1] as number)) return []
  }
  const segments: ManifestSegment[] = []
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i] as number
    const end = i + 1 < starts.length ? (starts[i + 1] as number) : totalFrames
    if (end <= start) return []
    segments.push({ id: timeline[i]?.id ?? `s${String(i + 1)}`, startFrame: start, frames: end - start })
  }
  return segments
}

export function planFromSpec(spec: ContentSpec, totalFrames: number): RecipePlan & { assetNeeds: ReturnType<typeof specAssetNeeds>; stagePlan?: StagePlan; segments: ManifestSegment[] } {
  const recipe = toRecipe(spec)
  const plan = planRecipe({ title: spec.meta.title, totalFrames, recipe })
  // B1（RQ-N2）：autoStages —— planStages 的屏窗替换 planRecipe 的等权切分。
  // 只在显式 true 时走这条分支；false/缺省连这行计算都不碰（旧 spec 逐字段不变是回归纪律）。
  let timeline = plan.timeline
  let stagePlan: StagePlan | undefined
  if (spec.meta.autoStages === true) {
    const fps = spec.meta.fps === undefined || spec.meta.fps < 1 ? 30 : spec.meta.fps
    stagePlan = planStages({
      totalSeconds: totalFrames / fps,
      fps,
      // B5（O-8）：目标屏长可显式指定（知识型 4s/屏）。与 validateContentSpec 的试算
      // 必须同参数，否则「校验说 5 屏、这里算出 3 屏」—— 同一个 spec 两个答案。
      ...(spec.meta.targetStageSec === undefined ? {} : { targetStageSec: spec.meta.targetStageSec }),
      ...(Array.isArray(spec.meta.stageBoundarySec)
        ? { boundaries: spec.meta.stageBoundarySec.map((value) => Math.round(value * fps)) }
        : {}),
    })
    if (stagePlan.stages.length !== spec.sections.length) {
      throw new StagePlanError(`planFromSpec: autoStages 算出 ${String(stagePlan.stages.length)} 屏但 sections 有 ${String(spec.sections.length)} 段 —— 先过 validateContentSpec（会拦住这种 spec）`)
    }
    timeline = stagePlan.stages.map((stage, index) => {
      const section = spec.sections[index] as ContentSpec['sections'][number]
      return {
        id: section.id,
        label: section.label ?? section.id,
        card: section.card ?? '—',
        startFrame: stage.startFrame,
        durationInFrames: stage.durationInFrames,
      }
    })
  }
  const tracks: Record<string, unknown>[] = []
  // B4：按屏分桶（顺序与 timeline 一一对应），供段间转场配对；bg/carry 是全片轨，不进桶。
  const screenTracks: Record<string, unknown>[][] = []
  for (const slot of timeline) {
    const section = spec.sections.find((candidate) => candidate.id === slot.id)
    if (section === undefined) {
      screenTracks.push([])
      continue
    }
    const bucket: Record<string, unknown>[] = []
    screenTracks.push(bucket)
    const units = resolveUnits(section)
    const multi = units.length > 1
    units.forEach((unit, unitIndex) => {
      const cardId = lookupCardId(unit.card)
      const card = cardId === null ? undefined : getCard(cardId)
      if (card === undefined) {
        // 回落：保留 planRecipe 的占位轨（老行为）。多单元时只在一屏全未注册时回落一次，
        // 避免「3 个单元里 1 个没注册」产出 3 张占位卡叠在同一个位置。
        if (!multi) {
          const placeholder = plan.tracks.find((track) => track.id === `seg-${slot.id}`)
          if (placeholder !== undefined) {
            // autoStages 下 planRecipe 的占位轨仍是等权节拍，必须按屏窗重排；
            // 非 autoStages 推同一个对象引用（逐字段不变是回归纪律）。
            const placed = stagePlan === undefined
              ? placeholder
              : { ...placeholder, startFrame: slot.startFrame, durationInFrames: slot.durationInFrames }
            tracks.push(placed)
            bucket.push(placed)
          }
        }
        return
      }
      const slots = unit.assetSlots ?? section.assetSlots ?? {}
      // D5：帧率随卡（秒 → 帧换算）；与 stagePlan 的 fps 同口径（缺省 30）。
      const fps = typeof spec.meta.fps === 'number' && spec.meta.fps >= 1 ? spec.meta.fps : 30
      const generated = card.generate({
        segmentId: multi ? `${slot.id}-u${String(unitIndex)}` : slot.id,
        label: unit.label ?? section.label ?? slot.label,
        copy: unit.copy,
        startFrame: slot.startFrame,
        durationInFrames: slot.durationInFrames,
        index: spec.sections.indexOf(section),
        sectionCount: spec.sections.length,
        assetSrc: (name: string) => slots[name],
        accentColor: unit.accentColor ?? section.accentColor ?? '#4f9cf9',
        // B5（O-9 / P2-9）：多单元屏共用一块底板与一个眉标（后续单元的屏级 chrome 被裁）。
        unitIndex,
        unitCount: units.length,
        // B5（O-10）：单元级 dataSource 优先，其次屏级（单元能各自标来源）。
        ...((unit.dataSource ?? section.dataSource) === undefined
          ? {}
          : { dataSource: (unit.dataSource ?? section.dataSource) as string }),
        // R11：分段着色同样单元优先（一屏两单元时，各自的标题各配各的高亮）。
        ...((unit.highlights ?? section.highlights) === undefined
          ? {}
          : { highlights: (unit.highlights ?? section.highlights) as Array<{ text: string; color: string }> }),
        // D5：结构化数值通道 —— 单元优先（与 dataSource/highlights 同风格）。
        // CV-494 批 3a（P4-A）：变体预设先铺底、显式 data 覆盖其上 ——
        // 用户显式写的值不被变体预设盖掉（覆盖顺序是语义的一部分，反向变异测试钉住）。
        ...(((unit.data ?? section.data) ?? variantOverridesFor(card, unit.variant ?? section.variant)) === undefined
          ? {}
          : {
            data: {
              ...variantOverridesFor(card, unit.variant ?? section.variant),
              ...(unit.data ?? section.data),
            },
          }),
        // D5：帧率随卡（秒 → 帧换算，如 ORB1 的 periodSec）。
        fps,
      })
      const pruned = dropRepeatedUnitChrome(generated, unitIndex)
      const cellOfUnit = unit.cell ?? section.cell
      // B5（O-9 / P2-9）：多单元屏的屏级 chrome 是**整屏**的东西，不能投影进单元格位 ——
      // 否则首个单元的底板只盖住它自己那半屏，另一半漏出全片底色（双底板难看，漏底更糟）。
      // 单单元屏没有格位投影，这段与旧行为逐字段一致（chrome 照常走投影那条路）。
      const liftChrome = multi && unitIndex === 0 && cellOfUnit !== undefined
      const chromeTracks = liftChrome ? pruned.filter((track) => isScreenChrome(track)) : []
      const contentTracks = liftChrome ? pruned.filter((track) => !isScreenChrome(track)) : pruned
      const projected = projectUnitTracks(contentTracks, cellOfUnit, multi ? `u${String(unitIndex)}-` : undefined)
      if (chromeTracks.length > 0) projected.unshift(...chromeTracks)
      // P2-14：多单元入场错峰（后续单元入场延后 k×4 帧；卡内部节拍随轨平移不散）。
      // 末端必须不动（时长同步 −k×4）：末端越过屏边界会脱离段间转场的渐隐覆盖
      // （B4 的 from 侧扩展只救「死于边界前」的轨），ML-02 会回归。
      if (multi && unitIndex > 0) {
        for (const track of projected) {
          if (typeof track.startFrame === 'number' && typeof track.durationInFrames === 'number'
            && track.durationInFrames > UNIT_ENTRANCE_STAGGER_FRAMES * unitIndex) {
            track.startFrame += UNIT_ENTRANCE_STAGGER_FRAMES * unitIndex
            track.durationInFrames -= UNIT_ENTRANCE_STAGGER_FRAMES * unitIndex
          }
        }
      }
      tracks.push(...projected)
      bucket.push(...projected)
    })
  }
  // 背景底轨（与 planRecipe 一致；若卡已出过 base 也保留这层全片底色）。
  const hasBg = tracks.some((track) => track.id === 'bg')
  if (!hasBg) {
    tracks.unshift({
      id: 'bg',
      type: 'shape',
      shape: 'gradient',
      color: '#111827',
      box: { x: 50, y: 50, w: 100, h: 100 },
      startFrame: 0,
      durationInFrames: totalFrames,
      fadeFrames: 0,
    })
  }
  // 常驻层压在内容之下、底色之上（轨序即层叠：后画的在上）。
  const carryTracks = buildCarryTracks(spec, timeline)
  if (carryTracks.length > 0) tracks.splice(1, 0, ...carryTracks)
  // B4（D1 方案②）：段间转场 —— 下一屏内容轨左移 T 帧造叠化窗，边界插既有 transition 轨。
  // bg / carry 是全片轨不参与；屏数 <2 或空屏（全未注册多单元）该边界自然跳过。
  const transitions = applyStageTransitions({
    screens: screenTracks,
    boundaryFrames: timeline.map((slot) => slot.startFrame),
    filmEndFrame: totalFrames,
  })
  tracks.push(...transitions)
  // R11 · O-2：段表 —— 在左移之后聚合，段窗 = 每段首轨的实际起点。
  const segments = planSegmentsFromScreens(screenTracks, timeline, totalFrames)
  return { tracks, timeline, assetNeeds: specAssetNeeds(spec), segments, ...(stagePlan === undefined ? {} : { stagePlan }) }
}
