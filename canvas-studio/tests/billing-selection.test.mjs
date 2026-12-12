/**
 * 购买区选择逻辑单测（`src/billing-selection.ts`，2026-12-11 订阅页重做）。
 *
 * 覆盖的是**选择纪律**，不是渲染：
 *   - 周期只取目录里真实存在的值（前端不虚构按季 / 按年商品）；
 *   - 选中项刷新后仍可购买就保持不跳选；
 *   - 选中项下架 / 变成当前套餐 / 全部不可购买时，退回第一个可购买项或 null。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { billingPeriods, isCurrentPlan, isHighestPlan, purchasablePlans, resolveSelection } from '../lib/billing-selection.js'

function plan(code, billingPeriod, purchasable = true) {
  return {
    code,
    name: code,
    billing_period: billingPeriod,
    price_cents: 1000,
    currency: 'USD',
    period_credits: 1000,
    entitlements: {},
    purchasable,
  }
}

test('周期：去重并保留服务端顺序，未知周期原样出现', () => {
  const plans = [
    plan('starter_monthly', 'month'),
    plan('creator_monthly', 'month'),
    plan('creator_yearly', 'year'),
    plan('weekly_promo', 'week'),
  ]
  assert.deepEqual(billingPeriods(plans), ['month', 'year', 'week'], '同一周期只出现一次，顺序按目录')
  assert.deepEqual(billingPeriods([]), [], '空目录没有周期')
  assert.deepEqual(billingPeriods([plan('x', 'month', false)]), ['month'], '不可购买的商品也贡献周期（卡片要显示它）')
})

test('选中：仍可购买就保持，刷新不跳选', () => {
  const items = [plan('a', 'month'), plan('b', 'month'), plan('c', 'month')]
  assert.equal(resolveSelection(items, 'b'), 'b')
})

test('选中：下架 / 变成当前套餐后退回第一个可购买项', () => {
  const items = [plan('a', 'month', false), plan('b', 'month'), plan('c', 'month')]
  assert.equal(resolveSelection(items, 'a'), 'b', '选中项不可购买 ⇒ 跳过它，落到第一个可购买项')
  assert.equal(resolveSelection(items, 'gone'), 'b', '选中项已不在目录 ⇒ 同样退回')
})

test('选中：全部不可购买时返回 null（调用方渲染「不可购买」态）', () => {
  const items = [plan('a', 'month', false), plan('b', 'month', false)]
  assert.equal(resolveSelection(items, 'a'), null)
  assert.equal(resolveSelection([], 'a'), null)
})

test('选中：不可购买的项永远解析不出来（避免结账条出现必 409 的按钮）', () => {
  const items = [plan('a', 'month', false), plan('b', 'month', false)]
  assert.equal(resolveSelection(items, null), null, 'null 不会凭空造出一个选择')
})


test('RV-1211 ★变异锚：当前套餐不可买、不可选、不默认（删过滤必红）', () => {
  const plans = [plan('starter_monthly', 'month'), plan('creator_monthly', 'month')]
  const subscription = { plan_code: 'starter_monthly' }
  assert.equal(isCurrentPlan(plans[0], subscription), true)
  assert.equal(isCurrentPlan(plans[1], subscription), false)
  const selectable = purchasablePlans(plans, subscription)
  assert.deepEqual(selectable.map(item => item.code), ['creator_monthly'])
  assert.equal(resolveSelection(selectable, 'starter_monthly'), 'creator_monthly', '旧选中项是当前套餐必须跳走')
  assert.equal(resolveSelection(selectable, null), 'creator_monthly', '默认项也不能落在当前套餐')
})

test('最高套餐：按目录价格判断，不能拿「没有可买项」冒充封顶', () => {
  const monthly = { ...plan('pro_monthly', 'month'), price_cents: 2900 }
  const yearly = { ...plan('pro_yearly', 'year'), price_cents: 29900 } // 月均 2491.67
  const starter = { ...plan('starter_monthly', 'month'), price_cents: 1000 }
  assert.equal(isHighestPlan(monthly, [starter, monthly, yearly]), true, '月付 2900 高于年付折算价')
  assert.equal(isHighestPlan(starter, [starter, monthly, yearly]), false, 'Starter 不是最高档')
  assert.equal(isHighestPlan(yearly, [yearly, starter]), true, '没有更贵的套餐就是最高')
  assert.equal(isHighestPlan(null, [starter]), false, '当前套餐不在目录里（已下架）无从比较')
  assert.equal(isHighestPlan(starter, []), false, '空目录不声称最高')
})

test('最高套餐：已下架（purchasable=false）的更高档仍算更高', () => {
  const current = plan('starter_monthly', 'month')
  const offlineTop = { ...plan('studio_monthly', 'month', false), price_cents: 9900 }
  assert.equal(isHighestPlan(current, [current, offlineTop]), false,
    '「暂时买不到」不等于「不存在更高档」，文案不能替用户宣布封顶')
})

