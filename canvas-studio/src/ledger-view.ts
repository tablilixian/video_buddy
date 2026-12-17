/**
 * 积分流水的**视图派生**（筛选 / 计数 / 按天分组），2026-12-11 账务页复刻交互稿。
 *
 * 为什么拆成根级模块而不是写在 `BillingPage` 里：这三件事都是纯函数，Host 单测
 * 能直接断言边界（空列表、未知条目类型、跨日分组、解析失败的时间）；塞在组件里
 * 只能靠肉眼在页面上点。
 *
 * 纪律：
 * - **只统计已加载的条目**。分页没拉完时页签计数不等于服务端总数，所以文案必须
 *   写「已加载」而不是「共」，不能把一页的条数说成全量。
 * - **不格式化金额**。账本 4 位小数的口径住在页面（`formatQuoteAmount`），
 *   这里再算一遍必然漂移。
 * - 未知 `entry_type` 原样保留在「全部」里：契约刻意不枚举类型，多一个类型时
 *   正确的结果是多一行，不是凭空消失。
 */
import type { CreditLedgerEntry } from './drama-management.js'

/** 流水页签。 */
export type LedgerFilter = 'all' | 'spend' | 'topup' | 'freeze'

/** 页签顺序即渲染顺序（交互稿：全部 / 消耗 / 充值 / 冻结·退回）。 */
export const LEDGER_FILTERS: readonly LedgerFilter[] = ['all', 'spend', 'topup', 'freeze']

/** 页签的字典 key（展示走 studio.ui；中文真值仍由 ledgerFilterLabel 给测试）。 */
export type LedgerFilterKey = 'billFilterAll' | 'billFilterSpend' | 'billFilterTopup' | 'billFilterFreeze'

export const LEDGER_FILTER_KEYS: Readonly<Record<LedgerFilter, LedgerFilterKey>> = {
  all: 'billFilterAll',
  spend: 'billFilterSpend',
  topup: 'billFilterTopup',
  freeze: 'billFilterFreeze',
}

export function ledgerFilterKey(filter: LedgerFilter): LedgerFilterKey {
  return LEDGER_FILTER_KEYS[filter]
}

/** 页签文案。 */
export function ledgerFilterLabel(filter: LedgerFilter): string {
  switch (filter) {
    case 'all': return '全部'
    case 'spend': return '消耗'
    case 'topup': return '充值'
    case 'freeze': return '冻结/退回'
  }
}

/** 条目归属的筛选桶；未知类型返回 `null`（只在「全部」里出现）。 */
function bucketOf(entryType: string): Exclude<LedgerFilter, 'all'> | null {
  if (entryType === 'commit') return 'spend'
  if (entryType === 'grant') return 'topup'
  if (entryType === 'hold' || entryType === 'release') return 'freeze'
  return null
}

/** 按页签过滤，保持输入顺序（服务端已按时间倒序）。 */
export function filterLedgerEntries(
  entries: readonly CreditLedgerEntry[],
  filter: LedgerFilter,
): CreditLedgerEntry[] {
  if (filter === 'all') return entries.slice()
  return entries.filter((entry) => bucketOf(entry.entry_type) === filter)
}

/** 每个页签的条数（只对**已加载**的条目成立，见模块头注释）。 */
export function ledgerCounts(entries: readonly CreditLedgerEntry[]): Record<LedgerFilter, number> {
  const counts: Record<LedgerFilter, number> = { all: entries.length, spend: 0, topup: 0, freeze: 0 }
  for (const entry of entries) {
    const bucket = bucketOf(entry.entry_type)
    if (bucket !== null) counts[bucket] += 1
  }
  return counts
}

/** 日期分组标题的字典 key。 */
export type LedgerDayLabelKey =
  | 'billLedgerDayToday'
  | 'billLedgerDayYesterday'
  | 'billLedgerDayDate'
  | 'billLedgerDayOtherYear'
  | 'billLedgerDayUnknown'

/** 日期分组标题的结构化读数（组件按当前语言渲染）。 */
export type LedgerDayLabelModel =
  | { readonly kind: 'today' | 'yesterday' | 'sameYear'; readonly month: number; readonly day: number }
  | { readonly kind: 'otherYear'; readonly year: number; readonly month: number; readonly day: number }
  | { readonly kind: 'unknown' }

export type LedgerDayTranslate = (key: LedgerDayLabelKey, params?: Record<string, unknown>) => string

/** 按当前语言渲染日期分组标题（组件侧消费；t 来自 useStudioUi）。 */
export function formatLedgerDayLabel(model: LedgerDayLabelModel, t: LedgerDayTranslate): string {
  if (model.kind === 'unknown') return t('billLedgerDayUnknown')
  const date = t('billLedgerDayDate', { month: model.month, day: model.day })
  if (model.kind === 'today') return t('billLedgerDayToday', { date })
  if (model.kind === 'yesterday') return t('billLedgerDayYesterday', { date })
  if (model.kind === 'otherYear') return t('billLedgerDayOtherYear', { year: model.year, date })
  return date
}

/** 一天的分组。 */
export interface LedgerDayGroup {
  /** 本地日期键（`YYYY-MM-DD`）或 `unknown`。 */
  key: string
  /** 「今天 · 12月11日」/「昨天 · 12月10日」/「2025年12月9日」。中文真值供测试。 */
  label: string
  /** 标题的结构化读数（UI 按当前语言渲染）。 */
  labelModel: LedgerDayLabelModel
  entries: CreditLedgerEntry[]
}

/** 本地日期键：**按用户所在时区**算，账本的「今天」是用户的今天。 */
function localDateKey(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function dayLabelModelOf(date: Date, today: Date): LedgerDayLabelModel {
  const month = date.getMonth() + 1
  const day = date.getDate()
  const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000)
  if (localDateKey(date) === localDateKey(today)) return { kind: 'today', month, day }
  if (localDateKey(date) === localDateKey(yesterday)) return { kind: 'yesterday', month, day }
  if (date.getFullYear() !== today.getFullYear()) {
    return { kind: 'otherYear', year: date.getFullYear(), month, day }
  }
  return { kind: 'sameYear', month, day }
}

function dayLabelOf(model: LedgerDayLabelModel): string {
  if (model.kind === 'unknown') return '未知时间'
  const body = `${model.month}月${model.day}日`
  if (model.kind === 'today') return `今天 · ${body}`
  if (model.kind === 'yesterday') return `昨天 · ${body}`
  if (model.kind === 'otherYear') return `${model.year}年${body}`
  return body
}

/**
 * 按天分组，保持输入顺序。
 *
 * 时间解析失败归到「未知时间」一组而不是丢掉：账本少一条比多一条更难解释
 * （用户会以为积分凭空少了）。
 */
export function groupLedgerByDay(
  entries: readonly CreditLedgerEntry[],
  today: Date = new Date(),
): LedgerDayGroup[] {
  const groups: LedgerDayGroup[] = []
  for (const entry of entries) {
    const time = Date.parse(entry.created_at)
    const date = Number.isFinite(time) ? new Date(time) : null
    const key = date === null ? 'unknown' : localDateKey(date)
    let group = groups.find((item) => item.key === key)
    if (group === undefined) {
      const labelModel: LedgerDayLabelModel = date === null ? { kind: 'unknown' } : dayLabelModelOf(date, today)
      group = { key, label: dayLabelOf(labelModel), labelModel, entries: [] }
      groups.push(group)
    }
    group.entries.push(entry)
  }
  return groups
}
