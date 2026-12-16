/**
 * Canvas Studio 计费文案字典（P2，`studio.billing` namespace）。
 *
 * 这里的 zh 是计费口径的**新单一真值**：`billing-copy.ts` 不再自己写中文，
 * 而是通过 `studioBillingT()` 取词。这样订阅胶囊、用户菜单、计费页三处
 * 仍共用一份实现（billing-copy 的唯一实现点纪律不变），同时英文只需在这份
 * 字典里按同 key 对齐。
 *
 * 未知值（服务端新增状态 / 周期）原样透传的口径保留在 `billing-copy.ts`：
 * 字典只覆盖稳定枚举，不替服务端编造新名词。
 */

/** 订阅状态胶囊。 */
const STATUS_ZH = {
  statusCanceled: '已取消',
  statusExpired: '已结束',
  statusPastDue: '自动续费待处理',
  statusTrialing: '试用中',
  statusActive: '生效中',
  statusUnpaid: '待支付',
  statusIncomplete: '待完成',
  statusPaused: '续费已暂停',
} as const

/** 计费周期（句子位置 / 价格尾巴 / 按钮选项 / 周期说明四种语法位置）。 */
const CYCLE_ZH = {
  periodMonth: '每月',
  periodYear: '每年',
  unitMonth: '月',
  unitYear: '年',
  cycleMonth: '按月付费',
  cycleYear: '按年付费',
  cycleNoteMonth: '按月扣费，随时可以取消',
  cycleNoteYear: '按年扣费，积分一次性发放',
} as const

/** `purchasable=false` 的按钮文案。 */
const REASON_ZH = {
  reasonCurrent: '当前套餐',
  reasonSubscriptionActive: '已有订阅',
  reasonCheckoutPending: '待支付',
  reasonUnavailable: '暂不可购买',
} as const

export const zh = { ...STATUS_ZH, ...CYCLE_ZH, ...REASON_ZH } as const
export type StudioBillingKey = keyof typeof zh

/** 英文：必须与 zh 同 key 集合（Record + 守卫测试双保险）。 */
export const en: Record<StudioBillingKey, string> = {
  statusCanceled: 'Canceled',
  statusExpired: 'Expired',
  statusPastDue: 'Payment due',
  statusTrialing: 'Trialing',
  statusActive: 'Active',
  statusUnpaid: 'Unpaid',
  statusIncomplete: 'Incomplete',
  statusPaused: 'Paused',
  periodMonth: 'Monthly',
  periodYear: 'Yearly',
  unitMonth: 'month',
  unitYear: 'year',
  cycleMonth: 'Pay monthly',
  cycleYear: 'Pay yearly',
  cycleNoteMonth: 'Billed monthly. Cancel anytime.',
  cycleNoteYear: 'Billed yearly; credits are granted up front.',
  reasonCurrent: 'Current plan',
  reasonSubscriptionActive: 'Subscription active',
  reasonCheckoutPending: 'Payment pending',
  reasonUnavailable: 'Unavailable',
}
