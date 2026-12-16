/**
 * 计费文案映射（**唯一实现点**）。
 *
 * 抽出来是因为同一套映射有三处消费者：订阅页的胶囊、用户菜单的订阅行、以及
 * `CreditsCard` 之外任何想显示套餐名的地方。三处各写一份 `switch` 的下场是
 * 「同一订阅在页面上叫『生效中』、在菜单里叫『active』」—— 本项目已经踩过同类坑。
 *
 * 口径来源：上游文档 §9.1（`provider_status` 优先，本地终态 `canceled/expired`
 * 例外），以及 `unavailable_reason` 的稳定取值表（§4.4）。
 *
 * P2 起文案真值迁到 `studio-billing-dicts.ts`：本模块仍是**映射逻辑**的唯一
 * 实现点，但每个分支通过 `studioBillingT()` 取词，语言切换即时生效。
 */
import type { BillingSubscription } from '../contracts/billing.js'
import { BILLING_UNAVAILABLE_REASON } from '../contracts/billing.js'
import { studioBillingT } from './studio-locale.js'

/** 订阅状态胶囊文案。 */
export function statusLabel(sub: BillingSubscription): string {
  const t = studioBillingT()
  // 本地终态优先：canceled / expired 时 Stripe 那边可能还是 active，但对用户来说
  // 「已取消 / 已结束」才是他关心的结论。
  if (sub.status === 'canceled') return t('statusCanceled')
  if (sub.status === 'expired') return t('statusExpired')
  if (sub.status === 'past_due') return t('statusPastDue')
  switch (sub.provider_status) {
    case 'trialing': return t('statusTrialing')
    case 'active': return t('statusActive')
    case 'past_due': return t('statusPastDue')
    case 'unpaid': return t('statusUnpaid')
    case 'incomplete': return t('statusIncomplete')
    case 'paused': return t('statusPaused')
    default: return sub.status === 'active' ? t('statusActive') : sub.status
  }
}

/** 周期文案；未知值原样返回（服务端新增 `week` 之类时不会显示空白）。 */
export function periodLabel(period: string): string {
  const t = studioBillingT()
  if (period === 'month') return t('periodMonth')
  if (period === 'year') return t('periodYear')
  return period
}

/**
 * 价格单位（`/月`、`/年`）；未知周期原样返回。
 *
 * 与 `periodLabel` 分开：句子里的「每月发放」和价格尾巴上的「/月」语法位置不同，
 * 强行共用一个返回值会得到「US$10.00/每月」这种别扭写法。
 */
export function periodUnit(period: string): string {
  const t = studioBillingT()
  if (period === 'month') return t('unitMonth')
  if (period === 'year') return t('unitYear')
  return period
}

/**
 * 周期按钮文案（交互稿的「按月付费 / 按季付费 / 按年付费」）。
 *
 * 与 `periodLabel` 又是另一种语法位置：它是**选项名**，要能独立成句（按钮上不
 * 带主语），所以不能直接拼「每月 + 付费」得到「每月付费」。
 */
export function cycleLabel(period: string): string {
  const t = studioBillingT()
  if (period === 'month') return t('cycleMonth')
  if (period === 'year') return t('cycleYear')
  return period
}

/**
 * 周期条右侧的一句说明。
 *
 * **不写折扣**：价格全部来自服务端已发布商品，客户端手里没有「原价」这个概念，
 * 写「省 X%」只能靠编。这里只描述扣费节奏，是服务端给得出来的事实。
 */
export function cycleNote(period: string): string {
  const t = studioBillingT()
  if (period === 'month') return t('cycleNoteMonth')
  if (period === 'year') return t('cycleNoteYear')
  return ''
}

/**
 * `purchasable=false` 时的按钮文案。
 *
 * 设计原因 / 旧文案（`stripe_price_missing` / `product_inactive`）一律落到
 * 「暂不可购买」：用户既看不懂也不该看到后台配置细节。
 */
export function reasonLabel(reason: string | undefined): string {
  const t = studioBillingT()
  switch (reason) {
    case BILLING_UNAVAILABLE_REASON.currentSubscription: return t('reasonCurrent')
    case BILLING_UNAVAILABLE_REASON.subscriptionActive: return t('reasonSubscriptionActive')
    case BILLING_UNAVAILABLE_REASON.subscriptionCheckoutPending: return t('reasonCheckoutPending')
    default: return t('reasonUnavailable')
  }
}

/**
 * 是否已安排「到期后停止续费」。
 *
 * 只看 `cancel_at_period_end`；`canceled` / `expired` 是订阅已经结束，周期末没有
 * 「停止续费」这回事，页面该说「本周期至」而不是承诺或否定下一次发放。
 *
 * CV-516 补二：旧页在 `cancel_at_period_end === true` 时写「到期后停止续费」，
 * 全页复刻把它丢了 —— 用户在 Portal 关掉续费后，页面仍承诺「下次发放」。
 */
export function cancelsAtPeriodEnd(sub: BillingSubscription | null): boolean {
  if (sub === null || sub.cancel_at_period_end !== true) return false
  return sub.status !== 'canceled' && sub.status !== 'expired'
}

/** 只有 stripe 且未终结的订阅能开 Customer Portal（manual 订阅没有 Stripe Customer）。 */
export function canManageSubscription(sub: BillingSubscription | null): boolean {
  if (sub === null) return false
  if (sub.provider !== 'stripe') return false
  return sub.status !== 'canceled' && sub.status !== 'expired'
}
