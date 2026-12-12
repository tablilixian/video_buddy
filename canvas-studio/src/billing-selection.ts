/**
 * 订阅与积分页的**商品选择逻辑**（2026-12-11 购买区重做）。
 *
 * 为什么单独成模块：这段逻辑要回答「当前选中项还买不买得到」，而目录会随刷新
 * 变化（下架、变成当前套餐、已有生效订阅、待支付）。塞在组件里只能靠肉眼测；
 * 放在这里 Host 单测可以直接断言边界。
 *
 * 纪律：本模块**不计算任何价格 / 积分**。商品目录来自服务端已发布版本，客户端
 * 只决定「选哪一个」，绝不改数字 —— 与契约 `billing.ts` 的金额口径一致。
 */
import { BILLING_UNAVAILABLE_REASON, type BillingPlan, type BillingSubscription } from './contracts/billing.js'

/**
 * 目录里真实存在的计费周期（去重，保留服务端返回顺序）。
 *
 * 只做「服务端给了什么就显示什么」：实测目录目前只有 `month`，所以周期切换条
 * 在有第二个周期之前不会出现 —— 前端不虚构按季 / 按年的商品与折扣。
 */
export function billingPeriods(plans: readonly BillingPlan[]): string[] {
  const seen = new Set<string>()
  const periods: string[] = []
  for (const plan of plans) {
    if (seen.has(plan.billing_period)) continue
    seen.add(plan.billing_period)
    periods.push(plan.billing_period)
  }
  return periods
}

/** 可选商品的最小形状（套餐与积分包共用）。 */
export interface BillingSelectable {
  code: string
  purchasable: boolean
}

/**
 * 解析有效选中项：
 * - 用户选过的商品仍在目录里且可购买 → 保持（刷新后不跳选）；
 * - 否则退回目录里第一个可购买的商品；
 * - 全都不可购买（已有订阅 / 全部下架 / 待支付）→ `null`，调用方渲染「不可购买」态。
 *
 * 不可购买的商品永远解析不出来：选中一个买不到的卡片只会让结账条出现一个
 * 点了必然 409 的主按钮，不如把「为什么不能买」交给卡片文案。
 */
export function resolveSelection<T extends BillingSelectable>(
  items: readonly T[],
  selected: string | null,
): string | null {
  if (selected !== null && items.some((item) => item.code === selected && item.purchasable)) {
    return selected
  }
  return items.find((item) => item.purchasable)?.code ?? null
}

/**
 * 当前套餐判据（`unavailable_reason` 稳定值 + `plan_code` 兜底）。
 *
 * RV-1211：原先只活在 BillingPage 组件内，卡片能画出「当前套餐」标签，结账条却仍
 * 把它当可买商品 —— 判据必须下沉到纯函数，卡片、候选过滤、结账条共用一份。
 */
export function isCurrentPlan(plan: BillingPlan, subscription: BillingSubscription | null): boolean {
  if (plan.unavailable_reason === BILLING_UNAVAILABLE_REASON.currentSubscription) return true
  return subscription !== null && subscription.plan_code === plan.code
}

/** 可进入选择/结账的套餐：可购买且不是当前套餐（后者续费走服务端，不走购买链路）。 */
export function purchasablePlans(
  plans: readonly BillingPlan[],
  subscription: BillingSubscription | null,
): BillingPlan[] {
  return plans.filter(plan => plan.purchasable && !isCurrentPlan(plan, subscription))
}

/** 按月折算价（只用于档位比较，不展示）。年付 / 周付先折成月，跨周期才可比。 */
function monthlyEquivalentCents(plan: BillingPlan): number {
  if (plan.billing_period === 'year') return Math.round(plan.price_cents / 12)
  if (plan.billing_period === 'week') return Math.round((plan.price_cents * 52) / 12)
  return plan.price_cents
}

/**
 * 当前套餐是否已是目录里的**最高档**。
 *
 * 为什么需要它：`purchasable=false` 的三种常见原因是「已有订阅」「价格未配置」
 * 「商品下架」，都不能反推「最高」。CV-516 补二之前，页面只要没有任何可购买项就
 * 显示「已是最高套餐」—— Starter 用户也会被告知自己已封顶。
 *
 * 纪律：这里只做大小判断（按月折算），不展示、不格式化任何金额；金额口径仍归
 * `billing-copy` / 页面。当前套餐不在目录里（已下架）时无从比较，返回 false。
 */
export function isHighestPlan(plan: BillingPlan | null, plans: readonly BillingPlan[]): boolean {
  if (plan === null || plans.length === 0) return false
  const own = monthlyEquivalentCents(plan)
  return plans.every(item => monthlyEquivalentCents(item) <= own)
}
