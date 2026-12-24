/**
 * 制作默认规格取值表 —— 「用户没指定时按什么兜底」的唯一事实来源。
 *
 * 2026-12-22：执行模式（auto / confirm）已移除；本模块保留「默认规格取值」与
 * 「推荐项解析」两项纯函数，供 `ask_user_choice` 超时兜底、意图卡默认值与测试使用。
 * 自动应答（`autoAnswerFor` / `autoIntentCardAnswerFor`）已删除。
 *
 * ## 为什么必须有这张表，而不是让模型自由发挥
 *
 * 用户没指定规格时（意图卡缺省值、`ask_user_choice` 超时兜底），必须有一份
 * 确定性的三层取值表（项目预置 > 设置页 > 硬编码兜底），否则同一份规格会在
 * 不同调用点上给出互相矛盾的答案。
 *
 * ## 三层优先级（唯一一张表，别处不许再解析一遍）
 *
 * | 层 | 来源 | 覆盖字段 |
 * | --- | --- | --- |
 * | 项目预置 | 新建时锁定的 `project.plan`（CV-099 / 2026-10-27 补 `resolution`） | 画幅 / 目标时长 / 清晰度 |
 * | 设置页 | `defaultAspectRatio` / `defaultImageResolution` / `defaultVideoResolution` | 画幅 / 分辨率 |
 * | 硬编码兜底 | 本文件 `FALLBACK_*` | 画幅 16:9 / 时长 30s / 图片 720P / 视频 1080P |
 *
 * 项目预置排在设置页之前是刻意的：用户在**创建这个项目时**点的画幅是具体决定，
 * 设置页那项是「没别的指示时的默认」。
 *
 * ## 不在这里的东西
 *
 * **风格（画风）不归本表管**：它不是契约里的字段，也没有机器可读的默认项 —— 它是
 * Look 采集的产物（`references/look.md`：有参考就归纳、没有就从用户原话反推 5 项
 * tokens）。Host 凭空发明一个风格值会把「给古装套纸艺定格」那类灾难固化成默认。
 * 这步由模型照常反推，本模块只管规格默认值。
 *
 * 纯函数、无 IO、无 React —— 判定表在 `tests/studio-defaults.test.mjs` 里逐格验。
 */
import {
  PLAN_ASPECT_RATIOS,
  MAX_TARGET_DURATION,
  suggestShotCount,
  type StudioPlanAspectRatio,
  type StudioProjectPlan,
} from './contracts/project.js'
import { DEFAULT_RESOLUTION } from './config.js'
import { DEFAULT_VIDEO_RESOLUTION_ID } from './resolution-tiers.js'
import { resolveResolution, type ResolutionSource } from './resolution-resolve.js'
import type { VideoResolution } from './providers/types.js'
import { DEFAULT_ASPECT_RATIO } from './settings-shared.js'

/**
 * 兜底画幅（项目未预置、设置页也没读到时的最后一层）。
 *
 * 与设置项 schema 的 default **同一个常量**（`settings-shared.ts` 的
 * `DEFAULT_ASPECT_RATIO`）—— 两者若是两个字面量，改一处忘一处就会出现
 * 「设置页默认 9:16、兜底 16:9」这种自相矛盾（CV-196）。
 */
export const FALLBACK_ASPECT_RATIO: StudioPlanAspectRatio = DEFAULT_ASPECT_RATIO

/**
 * 兜底目标总时长（秒）。
 *
 * 30s 的取法：`SUGGESTED_SHOT_SECONDS`（10s）的整数倍 ⇒ 5 镜不到，是一个「短剧
 * 单条」的合理起点，且远低于 `MAX_TARGET_DURATION`（300s）不会一上来就烧掉预算。
 */
export const FALLBACK_TARGET_DURATION = 30

/** 兜底图片分辨率档位（与设置项 schema 的 default 同源，不另写字面量）。 */
export const FALLBACK_RESOLUTION: VideoResolution = DEFAULT_RESOLUTION

/** 兜底视频分辨率档位：统一为 1080P（与 `DEFAULT_VIDEO_RESOLUTION_ID` 同源）。 */
export const FALLBACK_VIDEO_RESOLUTION: VideoResolution = DEFAULT_VIDEO_RESOLUTION_ID

/** 各项取自哪一层（进模型可读的文案，让「预置 > 设置页 > 兜底」对 agent 可见）。 */
export type StudioDefaultSource = 'plan' | 'settings' | 'fallback'

/** 设置页侧的入参（缺省 = 读不到，按兜底处理）。 */
export interface StudioDefaultsSettings {
  readonly defaultAspectRatio?: string
  readonly defaultImageResolution?: VideoResolution
  readonly defaultVideoResolution?: VideoResolution
}

/** `resolveStudioDefaults` 的入参（都可缺省：老项目无 plan、测试可只喂一半）。 */
export interface StudioDefaultsInput {
  readonly plan?: StudioProjectPlan
  readonly settings?: StudioDefaultsSettings
}

/** 缺省时采用的一套规格。 */
export interface StudioDefaults {
  readonly aspectRatio: StudioPlanAspectRatio
  readonly aspectRatioSource: StudioDefaultSource
  readonly targetDuration: number
  readonly targetDurationSource: StudioDefaultSource
  /** 由目标时长推导的建议镜头数（`suggestShotCount`，至少 1 镜）。 */
  readonly shotCount: number
  readonly imageResolution: VideoResolution
  readonly imageResolutionSource: StudioDefaultSource
  readonly videoResolution: VideoResolution
  readonly videoResolutionSource: StudioDefaultSource
}

/** 合法画幅判定 —— 复用契约里的 `PLAN_ASPECT_RATIOS`，不另抄一份字面量。 */
function isPlanAspectRatio(value: string | undefined): value is StudioPlanAspectRatio {
  return value !== undefined && (PLAN_ASPECT_RATIOS as readonly string[]).includes(value)
}

/**
 * 解析缺省规格。三层优先级逐项独立生效（画幅走预置不代表时长也走预置）。
 */
export function resolveStudioDefaults(input: StudioDefaultsInput = {}): StudioDefaults {
  const plan = input.plan
  const settings = input.settings ?? {}

  const plannedAspect = plan?.aspectRatio
  const settingsAspect = settings.defaultAspectRatio
  const aspectRatio: StudioPlanAspectRatio = isPlanAspectRatio(plannedAspect)
    ? plannedAspect
    : isPlanAspectRatio(settingsAspect) ? settingsAspect : FALLBACK_ASPECT_RATIO
  const aspectRatioSource: StudioDefaultSource = isPlanAspectRatio(plannedAspect)
    ? 'plan'
    : isPlanAspectRatio(settingsAspect) ? 'settings' : 'fallback'

  // 预置时长可能来自直连调用（脏值），此处再收口一次：非法即视为未预置。
  const plannedDuration = plan?.targetDuration
  const hasPlannedDuration = typeof plannedDuration === 'number'
    && Number.isFinite(plannedDuration) && plannedDuration > 0
  const targetDuration = hasPlannedDuration
    ? Math.min(MAX_TARGET_DURATION, Math.round(plannedDuration))
    : FALLBACK_TARGET_DURATION

  const settingsImageResolution = settings.defaultImageResolution
  const settingsVideoResolution = settings.defaultVideoResolution
  // 2026-10-27：档位决策走唯一 resolver（项目预置 > 设置页 > 出厂），与生成链、
  // 客户端读数同一份实现。此前这里只读设置页，于是「项目锁了 1080P」在缺省规格
  // 文案里会写成设置页的档位 —— 模型拿到的规格与真实产物不一致。
  //
  // 2026-10-27 二次拍板：**只有视频读项目预置**。`plan.videoResolution` 的语义就是
  // 「这个项目成片要多少」，图片档位归图片节点与会话设置管（下限 720P）。给图片
  // 也传 plan 会让「首页选了 1080P、出图也变 1080P」重新冒出来 —— 用户明确否掉了
  // 首页对图片的支配权。
  const image = resolveResolution({ settingValue: settingsImageResolution })
  const video = resolveResolution({
    planValue: plan?.videoResolution,
    settingValue: settingsVideoResolution,
    fallbackValue: FALLBACK_VIDEO_RESOLUTION,
  })
  const imageResolution: VideoResolution = image.id
  const videoResolution: VideoResolution = video.id
  // `node` 只可能出现在生成链（节点参数），本函数不传它；防御式折算成 settings
  // 免得类型上留一个永远不会发生的分支进入 UI 文案。
  const asDefaultSource = (source: ResolutionSource): StudioDefaultSource =>
    source === 'node' ? 'settings' : source

  return {
    aspectRatio,
    aspectRatioSource,
    targetDuration,
    targetDurationSource: hasPlannedDuration ? 'plan' : 'fallback',
    // `suggestShotCount` 对已判合法的时长必返回数字；`?? 1` 只为 noUncheckedIndexedAccess 式的收口习惯。
    shotCount: suggestShotCount(targetDuration) ?? 1,
    imageResolution,
    imageResolutionSource: asDefaultSource(image.source),
    videoResolution,
    videoResolutionSource: asDefaultSource(video.source),
  }
}

/** 层名（进文案；与 `StudioDefaultSource` 一一对应，不另开第二套映射）。 */
const SOURCE_LABELS: Readonly<Record<StudioDefaultSource, string>> = {
  plan: '项目预置',
  settings: '设置页',
  fallback: '兜底',
}

/**
 * 规格 → 一行可读文本（进工具结果，模型据此知道哪些是硬约束）。
 *
 * 每项后面挂来源标记：模型看到「画幅 9:16（项目预置）」就不会拿一道「要横屏还是
 * 竖屏？」的自问自答去覆盖它 —— 这是把优先级表**真正送达模型**的那一步。
 */
export function describeStudioDefaults(defaults: StudioDefaults): string {
  return `画幅 ${defaults.aspectRatio}（${SOURCE_LABELS[defaults.aspectRatioSource]}）`
    + ` · 目标时长 ${defaults.targetDuration}s（${SOURCE_LABELS[defaults.targetDurationSource]}）`
    + ` · 建议 ${defaults.shotCount} 镜`
    + ` · 图片分辨率 ${defaults.imageResolution}（${SOURCE_LABELS[defaults.imageResolutionSource]}）`
    + ` · 视频分辨率 ${defaults.videoResolution}（${SOURCE_LABELS[defaults.videoResolutionSource]}）`
}

/**
 * 推荐项挑选（唯一实现已抽到 `recommended-option.ts`，这里 re-export 保持既有导入面）。
 *
 * 超时 / 清除 / 失败兜底 / 测试编排代答共用同一份实现 —— 各写一遍的话，同一份
 * 推荐项会在不同兜底路径上给出不同答案。
 */
export { recommendedOptionOf } from './recommended-option.js'
/**
 * S4（2026-11-28 拍 3）：从意图卡**用户确认**的答案里解析目标时长（秒）。
 *
 * duration 字段是自由文本（「68s = 钩子3s(1屏) + 4知识点各15s(4屏) + 结尾5s(1屏)」、
 * 「80 秒（钩子 8s + …）」）——取**首个**「数字 + 秒/s」形态：总时长总是最先说。
 * 数字裸值（90）直接收；解析不出（「长度自己决定」）返回 undefined，调用方静默跳过。
 * 纯函数；tests/intent-card.test.mjs 钉口径。
 */
export function intentCardDurationSeconds(answers: unknown): number | undefined {
  if (answers === null || typeof answers !== 'object' || Array.isArray(answers)) return undefined
  const record = answers as Record<string, unknown>
  const raw = Object.entries(record).find(([key]) => key === 'duration' || /时长/u.test(key))?.[1]
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : undefined
  if (typeof raw !== 'string') return undefined
  const match = /(\d+(?:\.\d+)?)\s*(?:秒|s\b|sec\b)/iu.exec(raw)
  if (match === null) return undefined
  const seconds = Number(match[1])
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
}

/**
 * 旧会话回放的只读兼容常量（CV-216）：历史 `ask_user_choice` / `confirm_intent_card`
 * 在已删除的「放手跑（auto）」模式下，工具结果以该前缀开头，客户端据此把卡片降级为
 * 不可交互窄条。**新会话不再生成该前缀**，常量只为重放旧会话保留（见 `question-result.ts`）。
 */
export const AUTO_ANSWER_MARKER = '（放手跑模式）'

/**
 * 从旧自动应答文本里抽取「取了哪个默认值」的正则（与 `AUTO_ANSWER_MARKER` 同源成对）。
 * 只读兼容：仅 `question-result.ts` 解析历史会话时使用。
 */
export const AUTO_ANSWER_OPTION_PATTERN = /已直接按默认值取\s*「(.+?)」/u
