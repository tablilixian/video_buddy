/**
 * 侧栏项目卡副行（DD-08 / R3）——「这个项目做到哪了」的**唯一组装实现**。
 *
 * 三样信息全部来自**已在 wire 上**的字段，零契约改动、零数据迁移：
 * - `workflow.state` → 阶段词（经 workflow-stage 的 STATE_FLOOR，与底部六段轨道同源）；
 * - `plan.aspectRatio` / `plan.targetDuration` → 产出规格（CV-099 创建时锁定）；
 * - `updatedAt` → 相对时间（relative-time.ts）。
 *
 * 纯函数、无 DOM、无 React：`node --test` 可直连。组件只做 JSX 拼接，不做判断 ——
 * 一旦「什么时候显示哪一段」散到组件里，卡片与列表的取值口径就会分叉。
 */
import type { StudioProject, StudioProjectPlan } from './contracts/project.js'
import { resolutionLabelOf } from './resolution-tiers.js'
import { relativeTimeModel, relativeTimeZh, type RelativeTimeModel } from './relative-time.js'
import { workflowStateStageKey, workflowStateStageLabel, type WorkflowStageKey, type WorkflowStageLabel } from './workflow-stage.js'

/**
 * 产出规格摘要（`16:9 · 30s`）——**唯一组装实现**，两处共用：
 * 左栏项目卡副行（DD-08 / R3）与输入区项目上下文条（DD-09 / d）。
 *
 * 抽出来的理由不是复用癖：两个落点都必须同一种写法，否则「改了一处忘了另一处」
 * 会让同一份数据在两条 UI 上说不同的话（CV-160 的教训）。
 *
 * 用 `16:9 · 30s` 而不是 `16:9 横屏 · 目标 30 秒`：左栏只有 200~280px 宽，
 * 长了会被省略号吃掉后半截 —— 而吃掉的那半恰好是数字。
 *
 * 时长的合法性判据与 `suggestShotCount` **同一套**（存在 / 有限 / > 0）：两处
 * 由同一份数据派生，一处显示 `0s`、另一处不显示建议镜头数就是自相矛盾。
 * 契约侧的 `normalizePlan` 会拦非法值，但读路径不该相信上游 —— `NaNs` 这种
 * 字面量比缺一段更糟（它看起来像个值）。
 *
 * @param plan - 项目记录的预置规格（CV-099）；老记录无此字段即未锁定。
 * @returns 摘要串；两项都未锁定时返回 null（而不是拼出空串）。
 */
export type PlanSummaryPart =
  | { readonly kind: 'literal'; readonly text: string }
  | { readonly kind: 'videoResolution'; readonly label: string }

/** 规格摘要的结构化读数（组件按当前语言渲染「视频」前缀）。 */
export type PlanSummaryModel = readonly PlanSummaryPart[]

export type PlanSummaryTranslate = (key: 'planVideoResolution', params: { label: string }) => string

/**
 * 规格摘要的组成部分（唯一组装实现）。
 *
 * 2026-10-27：视频清晰度进摘要 —— 项目卡与输入区上下文条共用，所以「这个
 * 项目锁的是 1080P」在两处同时出现，不需要各自去读 plan。前缀写「视频」是刻意的：
 * 这一项 **不影响图片**（图片档位在图片节点里定），不标容易被读成整片画质。
 */
export function planSummaryPartsOf(plan: StudioProjectPlan | undefined): PlanSummaryPart[] {
  const parts: PlanSummaryPart[] = []
  if (plan?.aspectRatio !== undefined) parts.push({ kind: 'literal', text: plan.aspectRatio })
  const duration = plan?.targetDuration
  if (duration !== undefined && Number.isFinite(duration) && duration > 0) {
    parts.push({ kind: 'literal', text: `${duration}s` })
  }
  if (plan?.videoResolution !== undefined) {
    parts.push({ kind: 'videoResolution', label: resolutionLabelOf(plan.videoResolution) })
  }
  return parts
}

export function planSummaryModelOf(plan: StudioProjectPlan | undefined): PlanSummaryModel | null {
  const parts = planSummaryPartsOf(plan)
  return parts.length === 0 ? null : parts
}

/** 按当前语言渲染规格摘要（组件侧消费；t 来自 useStudioUi）。 */
export function formatPlanSummaryParts(parts: PlanSummaryModel, t: PlanSummaryTranslate): string {
  return parts
    .map(part => (part.kind === 'literal' ? part.text : t('planVideoResolution', { label: part.label })))
    .join(' · ')
}

export function planSummaryOf(plan: StudioProjectPlan | undefined): string | null {
  const parts = planSummaryPartsOf(plan)
  if (parts.length === 0) return null
  return formatPlanSummaryParts(parts, (_key, params) => `视频 ${params.label}`)
}

/** 副行三段的取值（各自可为空 —— 空的那段不渲染，不留占位）。 */
export interface ProjectRowMeta {
  /** 当前阶段（剧本 / 分镜 / 定妆 / 关键帧 / 镜头 / 成片；中文真值供测试）。 */
  stage: WorkflowStageLabel
  /** 当前阶段的字典 key（UI 按当前语言渲染）。 */
  stageKey: WorkflowStageKey
  /** 产出规格摘要（如 `16:9 · 30s`）；未锁定时为 null。中文真值供测试。 */
  plan: string | null
  /** 产出规格摘要的结构化读数（UI 按当前语言渲染）；未锁定时为 null。 */
  planModel: PlanSummaryModel | null
  /** 最后修改时间（如 `3 小时前`）；时间戳非法时为 null。（CV-264③：与列表排序同口径，「修改」见 projects.ts writeCanvas 等真修改写入点） */
  time: string | null
  /** 最后修改时间的结构化读数（UI 按当前语言渲染）；非法时间戳为 null。 */
  timeModel: RelativeTimeModel | null
}

/**
 * 组装副行。`now` 由调用方传入（理由见 relative-time.ts 的模块注释）。
 *
 * 规格摘要委托 `planSummaryOf`（本批抽出的唯一实现）；两项都未锁定时该段为 null。
 */
export function projectRowMeta(project: StudioProject, now: Date): ProjectRowMeta {
  // CV-264③：读 updatedAt（「最后修改」），与列表排序同口径 —— 「修改」的
  // 写入点是 writeCanvas（画布保存 / 生成结算）、updateWorkflow、移组、创建；
  // 「打开项目」不再写（touch 链路已删）。两份时间戳在契约里都是必填，真缺了
  // 说明记录本身坏了，不做静默兜底。
  const timeModel = relativeTimeModel(project.updatedAt, now)
  return {
    stage: workflowStateStageLabel(project.workflow?.state),
    stageKey: workflowStateStageKey(project.workflow?.state),
    plan: planSummaryOf(project.plan),
    planModel: planSummaryModelOf(project.plan),
    time: timeModel === null ? null : relativeTimeZh(timeModel),
    timeModel,
  }
}
