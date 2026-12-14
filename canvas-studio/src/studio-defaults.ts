/**
 * 放手跑（auto）的**自动取值表** —— 「不问用户时该按什么跑」的唯一事实来源。
 *
 * ## 为什么必须有这张表，而不是让模型自由发挥
 *
 * 放手跑的语义是「用户已授权一路跑完」（见 `approval-gate.ts` 的「谁不受限」）。
 * 审批门禁那一半早已落地，但 `ask_user_choice` 过去**完全不看 `workflow.mode`**：
 * auto 下照样落一张点选卡片、然后阻塞到 `QUESTION_WAIT_MS`（初版 10 分钟；S2 起收敛 question-wait，180 秒）才返回
 * 「请采用推荐项继续」。一轮流程里澄清问题 3~5 个 ⇒ 半小时到一小时空转。
 *
 * skill 层（`references/clarification.md`）写了「放手跑跳过提问」，但那是**提示词层的
 * 自觉** —— 而「靠提示词让模型自己停」这条已被证伪（同一天同一模型，剧本审批的停止
 * 指令落在第 49% 处它停了、分镜审批落到第 95% 处它没停，见 `approval-gate.ts` 实测
 * 记录）。所以判定必须下沉到这里，由 Host 硬拦。
 *
 * ## 三层优先级（唯一一张表，别处不许再解析一遍）
 *
 * | 层 | 来源 | 覆盖字段 |
 * | --- | --- | --- |
 * | 项目预置 | 新建时锁定的 `project.plan`（CV-099 / 2026-10-27 补 `resolution`） | 画幅 / 目标时长 / 清晰度 |
 * | 设置页 | `defaultAspectRatio` / `defaultImageResolution` / `defaultVideoResolution` | 画幅 / 分辨率 |
 * | 硬编码兜底 | 本文件 `FALLBACK_*` | 画幅 16:9 / 时长 30s / 分辨率 720P |
 *
 * 项目预置排在设置页之前是刻意的：用户在**创建这个项目时**点的画幅是具体决定，
 * 设置页那项是「没别的指示时的默认」。
 *
 * ## 不在这里的东西
 *
 * **风格（画风）不归本表管**：它不是契约里的字段，也没有机器可读的默认项 —— 它是
 * Look 采集的产物（`references/look.md`：有参考就归纳、没有就从用户原话反推 5 项
 * tokens）。Host 凭空发明一个风格值会把「给古装套纸艺定格」那类灾难固化成默认。
 * 放手跑下这步由模型照常反推、不提问，本模块只在文案里说明这一点。
 *
 * 纯函数、无 IO、无 React —— 判定表在 `tests/studio-defaults.test.mjs` 里逐格验。
 */
import {
  PLAN_ASPECT_RATIOS,
  MAX_TARGET_DURATION,
  suggestShotCount,
  type StudioPlanAspectRatio,
  type StudioProjectPlan,
  type StudioWorkflowMode,
} from './contracts/project.js'
import { DEFAULT_RESOLUTION } from './config.js'
import { resolveResolution, type ResolutionSource } from './resolution-resolve.js'
import type { VideoResolution } from './providers/types.js'
import { DEFAULT_ASPECT_RATIO } from './settings-shared.js'

/**
 * 兜底画幅（项目未预置、设置页也没读到时的最后一层）。
 *
 * 与设置项 schema 的 default **同一个常量**（`settings-shared.ts` 的
 * `DEFAULT_ASPECT_RATIO`）—— 两者若是两个字面量，改一处忘一处就会出现
 * 「设置页默认 9:16、放手跑兜底 16:9」这种自相矛盾（CV-196）。
 */
export const FALLBACK_ASPECT_RATIO: StudioPlanAspectRatio = DEFAULT_ASPECT_RATIO

/**
 * 兜底目标总时长（秒）。
 *
 * 30s 的取法：`SUGGESTED_SHOT_SECONDS`（10s）的整数倍 ⇒ 5 镜不到，是一个「短剧
 * 单条」的合理起点，且远低于 `MAX_TARGET_DURATION`（300s）不会一上来就烧掉预算。
 */
export const FALLBACK_TARGET_DURATION = 30

/** 兜底分辨率档位（与设置项 schema 的 default 同源，不另写字面量）。 */
export const FALLBACK_RESOLUTION: VideoResolution = DEFAULT_RESOLUTION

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

/** 放手跑会自动采用的一套规格。 */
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
 * 解析放手跑要用的规格。三层优先级逐项独立生效（画幅走预置不代表时长也走预置）。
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
  // 客户端读数同一份实现。此前这里只读设置页，于是「项目锁了 1080P」在放手跑的
  // 自动应答文案里会写成设置页的档位 —— 模型拿到的规格与真实产物不一致。
  //
  // 2026-10-27 二次拍板：**只有视频读项目预置**。`plan.videoResolution` 的语义就是
  // 「这个项目成片要多少」，图片档位归图片节点与会话设置管（下限 720P）。给图片
  // 也传 plan 会让「首页选了 1080P、出图也变 1080P」重新冒出来 —— 用户明确否掉了
  // 首页对图片的支配权。
  const image = resolveResolution({ settingValue: settingsImageResolution })
  const video = resolveResolution({ planValue: plan?.videoResolution, settingValue: settingsVideoResolution })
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
 * 推荐项挑选的**唯一实现**：带「推荐」标记的优先，否则首项。
 *
 * 工具描述要求 agent 把推荐项写成「xxx（推荐）」，所以这是**问题维度内**的默认值；
 * 而项目规格是**跨问题**的硬约束。两者都给模型，让它自己判断该听谁的（README 的
 * 「选哪一个」类问题以选项为准，「多长」类问题以规格为准）。
 *
 * 超时兜底与放手跑自动应答共用本函数 —— 两处各写一遍的话，同一份推荐项会在
 * 「超时」与「放手跑」两条路上给出不同答案。
 */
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

export function recommendedOptionOf(options: readonly string[]): string | undefined {
  return options.find((option) => option.includes('推荐')) ?? options[0]
}

/**
 * 放手跑自动应答的**可识别前缀**（CV-216，单一来源）。
 *
 * ## 为什么需要它
 *
 * `ask_user_choice` 在放手跑下不落 `pendingQuestion`、不阻塞，直接返回一段文本 ——
 * 但**客户端点选卡片是照 `tool/call` 事件建的**，与「Host 到底有没有真的在问」两条路
 * 互不知情。于是画布上照样弹出一张用户根本没被问过的卡片（实测截图与转录见
 * `docs/STATUS.md` CV-216）。判定必须有一个**模型与客户端都能读到的信号**，就是它。
 *
 * 选「文本前缀」而不是新增契约字段的理由：判定按**调用粒度**生效 —— 重放一台旧会话
 * 时逐条读到的仍是当时的真相，而读 `workflow.mode`（当前模式）会让历史卡片形态漂移。
 *
 * 改这个字符串前先看 `tests/question-result.test.mjs`：它同时锁住生成侧（`autoAnswerFor`
 * 输出以本常量开头）与消费侧（客户端引用常量、不写字面量）。
 */
export const AUTO_ANSWER_MARKER = '（放手跑模式）'

/**
 * 从自动应答文本里抽取「取了哪个默认值」的正则（与 `AUTO_ANSWER_MARKER` 同源成对）。
 *
 * `autoAnswerFor` 的措辞是「已直接按默认值取 「多镜头叙事短片（推荐）」」，此处抽出
 * 括号内那一段用于窄条文案。**与生成侧的措辞耦合，所以必须成对维护** —— 改动
 * `autoAnswerFor` 那句措辞时，`tests/question-result.test.mjs` 会一起变红。
 */
export const AUTO_ANSWER_OPTION_PATTERN = /已直接按默认值取\s*「(.+?)」/u

/** `autoAnswerFor` 的入参。 */
export interface AutoAnswerInput {
  readonly mode: StudioWorkflowMode
  /** 原问题文本（回显给模型，帮它把答案对上是哪一问）。 */
  readonly question: string
  readonly options: readonly string[]
  readonly defaults: StudioDefaults
}

/**
 * 放手跑下的自动应答。返回 `null` = **需要真的问用户**（逐步确认模式）。
 *
 * 返回非 null 时调用方必须做到三件事，缺一件就等于没做：
 * ① 不落 `pendingQuestion`（否则本轮工作流被一个无人作答的挂起问题占住，
 *    `normalizeWorkflow` 会把它当成「正在等用户」，状态里也留下脏数据）；
 * ② 不进入轮询等待（否则白等 `QUESTION_WAIT_MS`）；
 * ③ 把答案与规格明确回给模型（否则它只能瞎猜，或在下一轮再问一次）。
 *
 * ⚠️ CV-216 勘误：本条第①项过去写作「否则**画布上会弹出一张用户根本没打算答的
 * 卡片**」—— **机制说反了**。画布上那张卡片由客户端照 `tool/call` 事件独立建出
 * （`client/question-capture.tsx`），与 `pendingQuestion` 毫无关系；不落它挡不住
 * 卡片（实测仍在弹，见 STATUS.md CV-216）。真正的拦截是客户端读到
 * `AUTO_ANSWER_MARKER` 后把卡片降级为不可交互窄条。①仍要做，但理由是工作流状态。
 */
export interface IntentCardFieldLike {
  readonly key: string
  readonly value: string
}

/**
 * 放手跑下的意图卡自动应答（confirm_intent_card 专用）。
 * 与 `autoAnswerFor` 并列，保证「是否问用户」的判定只在 studio-defaults 有一份；
 * confirm 返回 null = 需要真的弹卡。生成侧必须带 `AUTO_ANSWER_MARKER`，
 * 且措辞要命中 `AUTO_ANSWER_OPTION_PATTERN`（客户端窄条要摘出默认值）。
 */
export function autoIntentCardAnswerFor(input: {
  readonly mode: StudioWorkflowMode
  readonly fields: readonly IntentCardFieldLike[]
}): string | null {
  if (input.mode !== 'auto') return null
  const answers = Object.fromEntries(input.fields.map(field => [field.key, field.value]))
  return `${AUTO_ANSWER_MARKER}本回合不等待用户作答，「意图卡」已直接按默认值取 「全部采用默认假设」。\n`
    + `用户核对后的意图卡（JSON）：${JSON.stringify(answers)}\n`
    + '不要再向用户提出任何问题；把上面的假设清单用 write_note 落成画布便签后直接继续。'
}

export function autoAnswerFor(input: AutoAnswerInput): string | null {
  if (input.mode !== 'auto') return null
  const recommended = recommendedOptionOf(input.options)
  const answer = recommended === undefined ? '（无可选项，请自行决定）' : `「${recommended}」`
  return `${AUTO_ANSWER_MARKER}本回合不等待用户作答，「${input.question}」已直接按默认值取 ${answer}。\n`
    + `本次制作的锁定规格：${describeStudioDefaults(input.defaults)}。\n`
    + '规格与上面这个选项冲突时**以锁定规格为准**。不要再向用户提出任何问题'
    + '（画幅 / 时长 / 镜头数 / 分辨率都已定，其余要素按剧本原话自行决定），'
    + '一路跑到产出最终结果；需要用户知道的事写进最终回复。'
}
