/**
 * web-native 收敛指标埋点（CV-500 · T-34）。
 *
 * ## 为什么前移到 M2
 *
 * §2.5 的收敛条件是「**≥3 个真机轮次**累计后：预检一次通过率、平均重渲次数、降级次数」。
 * 埋点放在 M4 会把前面每一轮的线上数据永久丢掉 —— 那时再补只能靠回忆。
 *
 * ## 为什么按 JSONL 追加而不是内存计数
 *
 * ① 跨进程/跨会话累计（真机验收要跨轮次）；② 追加即可，不需要读改写（并发安全）；
 * ③ 出问题能直接 `grep`/`jq` 看原始事件，而不是只看到一个被平均过的数字。
 *
 * 文件位置：`<project>/build/web-native/metrics.jsonl`（跟产物在一起，删 build 就一起清）。
 *
 * ## 分母定义（§2.5 原文）
 *
 * `一次通过率 = 首次预检即全 PASS 的镜数 / 总镜数`；`平均重渲次数 = 总渲染次数 / 总镜数`。
 * 所以「首写」与「重渲」必须能区分 —— `write` 事件里带 `rewrite` 标记，`render` 事件里
 * 带该镜已渲染次数。
 */

import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const METRICS_FILENAME = 'metrics.jsonl'

export interface MetricsEvent {
  /** 毫秒时间戳（写事件用 `Date.now()`；测试注入固定值）。 */
  readonly ts: number
  /** `write` = 一次写盘（含预检结果）；`render` = 一次渲染尝试（含取消/失败）。 */
  readonly kind: 'write' | 'render'
  readonly shotId: string
  /** write：预检是否全过；render：是否产出成片。 */
  readonly ok: boolean
  /** write：这次是不是**该镜的首写**（false = 改稿重写，不计入一次通过率分母）。 */
  readonly firstWrite?: boolean
  /** render：耗时（毫秒）；cancelled/failed 也记真实耗时。 */
  readonly durationMs?: number
  /** render：是否降级到 1x。 */
  readonly degraded?: boolean
  /** render：是否被取消。 */
  readonly cancelled?: boolean
  /**
   * render：本次渲染的档位（CV-502 · J4）。
   *
   * 盘上没有「这一镜是哪一档」的记录，历史产物只能按分辨率推断（见 `timeline.ts` 的
   * `judgeArtifactTier`）；从本批起把档位记进事件，后续不必再猜。
   */
  readonly quality?: 'high' | 'standard' | 'draft'
  /** 预检未过的规则 id（便于按规则聚合「最常犯哪条」）。 */
  readonly failedRules?: readonly string[]
}

/** 指标文件路径（与产物同目录）。 */
export function metricsPathOf(projectDir: string): string {
  return join(projectDir, 'build', 'web-native', METRICS_FILENAME)
}

/** 追加一条事件。**永不抛**：埋点失败不能连累写盘/渲染主链路。 */
export async function recordMetricsEvent(projectDir: string, event: MetricsEvent): Promise<boolean> {
  try {
    const path = metricsPathOf(projectDir)
    await mkdir(dirname(path), { recursive: true })
    await appendFile(path, `${JSON.stringify(event)}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

/** 读全部事件（坏行跳过 —— 半截写入不该让整份指标不可用）。文件不存在返回空数组。 */
export async function readMetrics(projectDir: string): Promise<MetricsEvent[]> {
  let text: string
  try {
    text = await readFile(metricsPathOf(projectDir), 'utf8')
  } catch {
    return []
  }
  const events: MetricsEvent[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    try {
      const parsed = JSON.parse(trimmed) as MetricsEvent
      if (parsed.kind === 'write' || parsed.kind === 'render') events.push(parsed)
    } catch { /* 坏行跳过 */ }
  }
  return events
}

export interface MetricsSummary {
  /** 参与统计的镜数（首写事件去重后的镜数）。 */
  readonly shots: number
  /** 首写即全过的镜数。 */
  readonly firstPass: number
  /** 一次通过率（0–1）；无样本时为 0。 */
  readonly firstPassRate: number
  readonly renders: number
  /** 平均每镜渲染次数（≥1 才算「重渲」；值与 §2.5 的「平均重渲次数」同口径：总渲染/总镜数）。 */
  readonly rendersPerShot: number
  /** 真正发生过的重渲次数（渲染次数 − 镜数，负数记 0）。 */
  readonly rerenders: number
  /** 平均单镜渲染耗时（毫秒，只算产出成片的）。 */
  readonly avgRenderMs: number
  /** 降级到 1x 的次数。 */
  readonly degradeCount: number
  /** 最常挡路的规则（id → 次数，降序）。 */
  readonly topFailedRules: readonly { readonly id: string; readonly count: number }[]
}

/**
 * 汇总（纯函数，可单测）。
 *
 * 「镜数」按**首写**算：改稿重写不增加分母 —— 否则「写十遍才过」会被算成十镜，
 * 一次通过率被稀释到看不出问题。
 */
export function summarizeMetrics(events: readonly MetricsEvent[]): MetricsSummary {
  const firstWrites = events.filter((event) => event.kind === 'write' && event.firstWrite === true)
  const shots = firstWrites.length
  const firstPass = firstWrites.filter((event) => event.ok).length
  const renders = events.filter((event) => event.kind === 'render')
  const finished = renders.filter((event) => event.ok && event.cancelled !== true)
  const totalRenderMs = finished.reduce((sum, event) => sum + (event.durationMs ?? 0), 0)

  const ruleCounts = new Map<string, number>()
  for (const event of events) {
    for (const rule of event.failedRules ?? []) {
      ruleCounts.set(rule, (ruleCounts.get(rule) ?? 0) + 1)
    }
  }
  const topFailedRules = [...ruleCounts.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((x, y) => y.count - x.count || x.id.localeCompare(y.id))
    .slice(0, 5)

  return {
    shots,
    firstPass,
    firstPassRate: shots === 0 ? 0 : Math.round((firstPass / shots) * 1000) / 1000,
    renders: renders.length,
    rendersPerShot: shots === 0 ? 0 : Math.round((renders.length / shots) * 100) / 100,
    rerenders: Math.max(0, renders.length - shots),
    avgRenderMs: finished.length === 0 ? 0 : Math.round(totalRenderMs / finished.length),
    degradeCount: renders.filter((event) => event.degraded === true).length,
    topFailedRules,
  }
}

/**
 * 单镜改稿软上限（Layer 3）：预检失败累计到这个次数就提醒 agent 停下来换思路。
 *
 * 为什么是软上限而不是硬拒写：工作区铁律是「预检 FAIL 也照样写」（改稿循环要留着），
 * 硬拒会把 agent 卡在「改不了也看不了」的死状态。软上限在回执置顶醒目提示，
 * 给出「第几次改稿 / 失败几次 / 最常犯哪条」，让 agent 自己判断要不要换方向。
 */
export const REWRITE_BUDGET_LIMIT = 10

export interface RewriteBudgetVerdict {
  readonly shotId: string
  /** 该镜累计写次数（首写 + 改稿）。 */
  readonly writes: number
  /** 其中预检未过的次数。 */
  readonly failures: number
  readonly limit: number
  readonly exceeded: boolean
  /** 置顶回执文案（未超限也报「第 N 次改稿」，让 agent 看得见自己在打转）。 */
  readonly note: string
}

/**
 * 单镜改稿预算判定（纯函数）。统计口径：`kind==='write' && shotId 匹配` 的事件，
 * `ok:false` 记一次预检失败。渲染事件不计（渲失败是另一个问题，不占改稿预算）。
 *
 * 触顶条件是「累计写入 ≥ 上限 **或** 预检失败 ≥ 上限」（CV-502 · J3 / D7 原文：
 * 写入 10 次就提示）。调用方在**本次写入前**判，所以 `writes.length + 1` 才是含本次的次数。
 */
export function judgeRewriteBudget(
  events: readonly MetricsEvent[],
  shotId: string,
  limit: number = REWRITE_BUDGET_LIMIT,
): RewriteBudgetVerdict {
  const writes = events.filter((event) => event.kind === 'write' && event.shotId === shotId)
  const failures = writes.filter((event) => !event.ok).length
  const totalWrites = writes.length + 1
  const exceeded = totalWrites >= limit || failures >= limit
  const note = exceeded
    ? `⚠ 改稿上限：该镜已写入 ${String(totalWrites)} 次、预检失败 ${String(failures)} 次（上限 ${String(limit)}）。`
      + '继续照原思路改大概率不会收敛 —— 停下来检查：脚本是否反复违反同一条 WN-10 契约、'
      + '画幅/时长声明是否自相矛盾、素材依赖是否真在盘上。确认要继续可照常重写（这是软提示，不拦截）。'
    : writes.length === 0
      ? ''
      : `该镜第 ${String(totalWrites)} 次写入（此前预检失败 ${String(failures)} 次）。`
  return { shotId, writes: writes.length, failures, limit, exceeded, note }
}

/** 单镜渲染次数软上限（CV-502 · J3 / D7：渲染 6 次就提示，不拦截）。 */
export const RENDER_BUDGET_LIMIT = 6

export interface RenderBudgetVerdict {
  readonly shotId: string
  /** 该镜此前累计渲染次数（不含本次）。 */
  readonly renders: number
  readonly limit: number
  readonly exceeded: boolean
  /** 回执行（未触顶也报「累计渲染 N 次」，让 agent 看见自己在打转）。 */
  readonly note: string
}

/**
 * 单镜渲染预算（纯函数）。调用方在**本次渲染前**判，所以含本次的次数是 `renders + 1`。
 *
 * 为什么和改稿预算分开：写入与渲染是两种成本信号 —— 写 12 次但只渲 1 次的镜不贵，
 * 只渲不写（脚本直改镜页）的镜更贵（N5 之前脚本改稿根本不进写入通道）。
 */
export function judgeRenderBudget(
  events: readonly MetricsEvent[],
  shotId: string,
  limit: number = RENDER_BUDGET_LIMIT,
): RenderBudgetVerdict {
  const renders = events.filter((event) => event.kind === 'render' && event.shotId === shotId).length
  const total = renders + 1
  const exceeded = total >= limit
  const note = exceeded
    ? `⚠ 渲染上限：该镜已渲染 ${String(total)} 次（上限 ${String(limit)}）。`
      + '同一页渲到第 6 次还没过，先别再调参数瞎试 —— 停下来：'
      + '裁原分辨率关键区确认缺陷位置、换机位重写这一镜、或改走 `script` 脚本通道（3D 镜）。'
      + '确认要继续可照常渲染（这是软提示，不拦截）。'
    : renders === 0
      ? ''
      : `该镜累计渲染 ${String(total)} 次。`
  return { shotId, renders, limit, exceeded, note }
}

/** 回执/报告用的一句话（§2.5 的四个指标 + 最常犯的规则）。 */
export function metricsNote(summary: MetricsSummary): string {
  if (summary.shots === 0) return '收敛指标：还没有样本（首写一个镜页后开始累计）'
  return `收敛指标（累计 ${String(summary.shots)} 镜）：一次通过率 ${(summary.firstPassRate * 100).toFixed(0)}%`
    + `（${String(summary.firstPass)}/${String(summary.shots)}）· 平均 ${summary.rendersPerShot.toFixed(2)} 次渲染/镜`
    + `（重渲 ${String(summary.rerenders)} 次）· 单镜均耗时 ${(summary.avgRenderMs / 1000).toFixed(1)}s`
    + `· 降级 ${String(summary.degradeCount)} 次`
    + (summary.topFailedRules.length === 0
      ? ''
      : `；最常挡路：${summary.topFailedRules.map((entry) => `${entry.id}×${String(entry.count)}`).join('、')}`)
}

/**
 * §2.5 的收敛判定（供 M2/M3 验收读）。
 *
 * 阈值来自文档：一次通过率 ≥0.7（7/10 镜首写即过）、平均渲染 ≤1.3 次/镜、降级占比 ≤10%。
 * 样本不足（<3 镜）时明确回「样本不足」，**不假装达标**。
 */
export interface ConvergenceVerdict {
  readonly enough: boolean
  readonly ok: boolean
  readonly issues: readonly string[]
  readonly detail: string
}

export function judgeConvergence(summary: MetricsSummary, minimumShots = 3): ConvergenceVerdict {
  if (summary.shots < minimumShots) {
    return {
      enough: false,
      ok: false,
      issues: ['样本不足'],
      detail: `样本不足（${String(summary.shots)}/${String(minimumShots)} 镜）：先跑几轮再判`,
    }
  }
  const issues: string[] = []
  if (summary.firstPassRate < 0.7) issues.push(`一次通过率 ${(summary.firstPassRate * 100).toFixed(0)}% < 70%`)
  if (summary.rendersPerShot > 1.3) issues.push(`平均 ${summary.rendersPerShot.toFixed(2)} 次渲染/镜 > 1.3`)
  const degradeRate = summary.renders === 0 ? 0 : summary.degradeCount / summary.renders
  if (degradeRate > 0.1) issues.push(`降级占比 ${(degradeRate * 100).toFixed(0)}% > 10%`)
  return {
    enough: true,
    ok: issues.length === 0,
    issues,
    detail: issues.length === 0 ? '收敛达标（≥3 轮口径）' : issues.join('；'),
  }
}
