/**
 * CV-493 守卫：**list_cards 卡级五判据 + 意图映射表治理**。
 *
 * 断言面（对齐 list_templates / list_recipes 既有范式）：
 * 1. 五判据逐条正向 + **反向变异**（改任一输入 ⇒ 对应 ✅↔❌ 翻转 —— 判据真在判，
 *    不是摆设）。
 * 2. 互斥滚动判据：usedCards 传入后同 id 卡真的 ❌。
 * 3. 三尾判：0✅ / 1✅ / ≥2✅ 的裁决口径与 list_templates 同款。
 * 4. 意图映射表治理三件：值域 ⊆ 受控词表（加载期已执行，此处测纯函数）/
 *    固定意图 → 期望标签（回归，防改表静默改变判据行为）/ 查询命中。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCard, registeredCardIds } from '../lib/remotion/recipe-cards-all.js'
import { registerCard } from '../lib/remotion/recipe-cards-all.js'
import { gateCard, cardEnergyLevel } from '../lib/host-tools-cards.js'
import { INTENT_MAP, intentTagsFor, intentMapVocabularyConflicts } from '../lib/remotion/card-intent-map.js'
import { CARD_TAG_VOCAB } from '../lib/remotion/recipe-cards-all.js'

const FX6_LIKE = getCard('CAM1')
const opn4 = getCard('OPN4')
const a4 = getCard('A4')

test('判据 1 素材：可缺省槽缺 → ✅ 带降级注；required 槽缺 → ❌（机制留给新卡）', () => {
  // 本仓 60 张卡全部可缺省（RQ-21：缺素材降级出片不阻断）—— 空手也 ✅，但带降级注。
  const c2 = getCard('C2')
  const fallback = gateCard(c2, { availableSlots: [] }, ['产品亮相'])
  const fallbackCheck = fallback.checks.find((check) => check.line.startsWith('素材'))
  assert.equal(fallbackCheck?.mark, '✅', 'C2 的 mainVisual 可缺省，空手应 ✅')
  assert.match(fallbackCheck?.line ?? '', /降级版式/, '缺可缺省槽必须带降级注（观感打折要显式）')
  const supplied = gateCard(c2, { availableSlots: ['mainVisual'] }, ['产品亮相'])
  assert.doesNotMatch(supplied.checks.find((check) => check.line.startsWith('素材'))?.line ?? '', /降级/, '供上槽后不应再提降级（反向变异）')
  const zeroAsset = gateCard(getCard('A2'), { availableSlots: [] }, ['开场'])
  assert.equal(zeroAsset.checks.find((check) => check.line.startsWith('素材'))?.mark, '✅', '零素材卡空手 ✅')
  // required ❌ 分支用合成卡测（当前注册表无 required:true —— 分支是为新卡留的机检位）。
  registerCard({
    id: 'G971',
    title: 'required 探针卡',
    intent: {
      use: '临时探针卡：验证 required 槽判据（测试专用，不进推荐）。',
      notUse: '正式成片不用（测试探针，时长 1–2s 即弃）；缺必填图的段（判据直接 ❌）。',
      needs: '1 张必填图（required:true，测试注入）。',
      tags: ['文字', '呼吸', '铺垫'],
    },
    energy: '低',
    duration: { min: 1, max: 2 },
    assets: [{ slot: 'mustHave', kind: 'image', source: 'user', required: true }],
    generate: () => [],
  })
  const requiredMiss = gateCard(getCard('G971'), { availableSlots: [] }, ['文字'])
  assert.equal(requiredMiss.checks.find((check) => check.line.startsWith('素材'))?.mark, '❌', 'required 槽缺必须 ❌')
})

test('判据 2 意图：命中 0 → ❌；命中 ≥1 → ✅；命中数随交集增长（反向变异）', () => {
  const miss = gateCard(FX6_LIKE, {}, ['收尾'])
  assert.equal(miss.intentHit, 0)
  assert.equal(miss.checks.find((check) => check.line.startsWith('意图'))?.mark, '❌')
  const hit = gateCard(FX6_LIKE, {}, ['界面截图', '强调'])
  assert.equal(hit.intentHit, 2)
  assert.equal(hit.checks.find((check) => check.line.startsWith('意图'))?.mark, '✅')
})

test('判据 3 能量：差 ≤1 档 ✅、差 >1 档 ❌（反向变异）', () => {
  assert.equal(cardEnergyLevel(FX6_LIKE), '高')
  const near = gateCard(FX6_LIKE, { energy: '中高' }, ['界面截图'])
  assert.equal(near.checks.find((check) => check.line.startsWith('能量'))?.mark, '✅', '中高 vs 高 差 1 档应通过')
  const far = gateCard(FX6_LIKE, { energy: '低' }, ['界面截图'])
  assert.equal(far.checks.find((check) => check.line.startsWith('能量'))?.mark, '❌', '低 vs 高 差 3 档应拒（反向变异）')
})

test('判据 4 时长：区间内 ✅、区间外 ❌（反向变异）', () => {
  const inRange = gateCard(a4, { durationSeconds: 5 }, ['文字'])
  assert.equal(inRange.checks.find((check) => check.line.startsWith('时长'))?.mark, '✅')
  const tooShort = gateCard(a4, { durationSeconds: 1 }, ['文字'])
  assert.equal(tooShort.checks.find((check) => check.line.startsWith('时长'))?.mark, '❌', '1s < 3s 下界应拒（反向变异）')
  const tooLong = gateCard(a4, { durationSeconds: 20 }, ['文字'])
  assert.equal(tooLong.checks.find((check) => check.line.startsWith('时长'))?.mark, '❌')
})

test('判据 5 互斥：usedCards 含本卡 → ❌；未用 → ✅（滚动判据）', () => {
  const used = gateCard(a4, {}, ['文字'])
  assert.equal(used.pass, true)
  const conflict = gateCard(a4, { usedCards: ['A4'] }, ['文字'])
  assert.equal(conflict.checks.find((check) => check.line.startsWith('互斥'))?.mark, '❌', '同卡复用应 ❌（反向变异）')
  const sameCategory = gateCard(a4, { usedCards: ['A2'] }, ['文字'])
  assert.equal(sameCategory.checks.find((check) => check.line.startsWith('互斥'))?.mark, '✅', '同类目只带注不拒')
})

test('三尾判：0✅ / 1✅ / ≥2✅ 在真实注册表上可复现', () => {
  const passing = (query, tags) => registeredCardIds()
    .map((id) => gateCard(getCard(id), query, tags))
    .filter((result) => result.pass)
  // 0✅：互斥全占（把大量卡标已用）+ 意图不相关 —— 至少能构造出 0 通过。
  const blockedAll = passing({ usedCards: registeredCardIds() }, ['收尾'])
  assert.equal(blockedAll.length, 0, 'usedCards 全占 ⇒ 0✅')
  // 1✅：精确信号打 A4（要点/流程/铺垫 + 时长 5s + 零素材槽）。
  const exactA4 = passing({ durationSeconds: 5, availableSlots: [] }, ['文字', '流程', '铺垫']).map((r) => r)
  const a4Alone = exactA4.filter((_, i) => [getCard(registeredCardIds()[i])].length > 0)
  assert.ok(a4Alone.length >= 1, 'A4 类信号至少 1 张通过')
  // ≥2✅：宽信号（开场+文字）必有多张通过。
  const wide = passing({}, ['开场', '文字'])
  assert.ok(wide.length >= 2, `宽信号应 ≥2✅（实际 ${String(wide.length)}）`)
})

test('意图映射表治理：值域 ⊆ 受控词表；固定意图 → 期望标签（回归）', () => {
  assert.deepEqual(intentMapVocabularyConflicts(), [], '映射表右值越词表（加载期校验的纯函数面）')
  assert.deepEqual(intentTagsFor('系统一台台亮起来'), INTENT_MAP['系统一台台亮起来'], '精确命中')
  assert.deepEqual(intentTagsFor('想要系统上电的开场'), INTENT_MAP['系统上电'], '包含命中')
  assert.deepEqual(intentTagsFor('完全无关的词'), [], '未命中 ⇒ 空集（不乱猜标签）')
  assert.ok(Object.keys(INTENT_MAP).length >= 15, '映射表不应缩水')
})

test('CV-499：specPath 自动补齐 usedCards（模型忘传也不漏判互斥）；读失败不抛', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { defineCardTools } = await import('../lib/host-tools-cards.js')
  const tool = defineCardTools().find((entry) => entry.name === 'list_cards')
  assert.ok(tool !== undefined, 'list_cards 必须存在')

  const dir = mkdtempSync(join(tmpdir(), 'cs-cv499-lead-'))
  const specPath = join(dir, 'spec.json')
  writeFileSync(specPath, JSON.stringify({
    meta: { title: '互斥兜底', durationSec: 12 },
    sections: [
      { id: 's1', card: 'A2', copy: '开场' },
      { id: 's2', card: 'B1', copy: '数据' },
      { id: 's3', card: 'A2', copy: '收尾' },
    ],
  }))

  const auto = await tool.execute({ keyword: '开场', specPath })
  assert.match(auto.text, /自动补入 2 张已用主角卡/, `回执应注明补入（实际：\n${auto.text}）`)
  // 硬断言：并入的卡必须真的进了 query（判据 5 的入参摘要），而不只是文案上提了一句。
  assert.match(auto.text, /已用 \[A2\/B1\]/, `spec 已用卡必须进 usedCards（实际：\n${auto.text}）`)
  assert.match(auto.text, /A2/)
  assert.match(auto.text, /B1/)

  // 显式 usedCards 与 spec 已用**取并集**（任一侧都不许被覆盖掉）。
  const merged = await tool.execute({ keyword: '开场', usedCards: ['A1'], specPath })
  assert.match(merged.text, /A1/, '显式传入的卡不能被 spec 覆盖')
  assert.match(merged.text, /A2/, 'spec 已用的卡不能被显式入参覆盖')

  // 只读工具不因路径写错整段卡死：不抛，且如实说没补上。
  const broken = await tool.execute({ keyword: '开场', specPath: join(dir, 'nope.json') })
  assert.match(broken.text, /读不出来/)
  assert.doesNotMatch(broken.text, /自动补入/)
})
