/**
 * CV-496 · 判据 4「表达力」升级的守卫（手册 §3.2-4 拍板落地）。
 *
 * ## 背景
 *
 * 判据 4 此前 = 「段卡在册 + required 素材」，真机实证恒 ✅（T11 里 4 套配方全过）——
 * 五判据的实际区分度只来自判据 1/2，尾判几乎总落 ≥2✅。本次升级两件事：
 * - **时长可放（软注不硬拦）**：段帧窗与卡 `duration` 区间无交集 ⇒ ✅ 带降档注。
 *   硬判会误杀现役配方（promo 的 t1/t2/t3 段 1.9s < A5 min 2.5s，60s 档全灭）——
 *   这条防误杀矩阵就是为它设的：任何现役配方 × 主流时长，判据 4 都不得因时长 ❌。
 * - **能量匹配（硬判力来源）**：`requirements.energy` 给了才判，与配方最高能量档
 *   差 ≥2 档 ⇒ ❌。需求「高」时 explainer（max 中）❌、promo（max 中高）✅ ⇒
 *   1✅ 真正可达（判据只在需求被表达时才有区分度，与判据 2 的 assetCount 同构）。
 *
 * ## 反向变异
 * - 把时长检查改回硬判（无交集 ⇒ ❌）⇒ promo@60s 的防误杀矩阵红；
 * - 把能量判据删掉 ⇒ 需求「高」的 1✅ 断言红。
 *
 * 定向跑：node --test tests/recipe-judge-expressiveness.test.mjs（需先 build）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gateRecipe, buildSeedBlocks } from '../lib/host-tools-template.js'
import { RECIPES, recipeAssetsJson } from '../lib/remotion/recipes.js'

const ids = Object.keys(RECIPES)
const expressivenessLine = (id, requirement) =>
  gateRecipe(RECIPES[id], requirement, {}).checks[3]

test('防误杀矩阵：4 套配方 × 主流时长，判据 4 不得因时长 ❌', () => {
  for (const id of ids) {
    for (const totalSeconds of [26, 30, 45, 60, 90]) {
      const check = expressivenessLine(id, { totalSeconds })
      assert.equal(
        check.mark, '✅',
        `${id}@${String(totalSeconds)}s 的判据 4 被时长判 ❌ —— 时长口径改回硬判了（会误杀现役配方）`,
      )
    }
  }
})

test('时长无交集 → ✅ 带降档注（promo@60s 的长短段错配）', () => {
  const check = expressivenessLine('product-promo-60s', { totalSeconds: 60 })
  assert.match(check.line, /软注，不拦/)
  // 长段超上限（8.0s > C2/A5 max 8/6）+ 短段低于下限（1.8s < A5 min 2.5）——两端都注
  assert.match(check.line, /「产品亮相」8\.0s ∉ C2 \[3–8\]s/)
  assert.match(check.line, /「转场字卡」1\.8s ∉ A5 \[2\.5–6\]s/)
  assert.match(check.line, /「落版」8\.0s ∉ A5 \[2\.5–6\]s/)
  // t1 1.8s 落在 A2 [1.5–5] 内 ⇒ 不注
  assert.doesNotMatch(check.line, /「呼吸字卡」/)
})

test('未给 totalSeconds ⇒ 时长不判；未给 energy ⇒ 能量不判', () => {
  const check = expressivenessLine('explainer-cards', {})
  assert.match(check.line, /时长可放：未给 totalSeconds，不判/)
  assert.match(check.line, /能量：未给 energy，不判/)
})

test('能量匹配：需求「高」时 explainer ❌（差 2 档）、promo ✅（差 1 档）', () => {
  const explainer = expressivenessLine('explainer-cards', { energy: '高' })
  assert.equal(explainer.mark, '❌')
  assert.match(explainer.line, /能量：配方最高 中 vs 需求 高 —— 差 2 档/)
  const promo = expressivenessLine('product-promo-60s', { energy: '高' })
  assert.equal(promo.mark, '✅')
  assert.match(promo.line, /能量：配方最高 中高 vs 需求 高 —— 匹配/)
})

test('判据 4 区分度落地：需求「高」+ 60s + stageSeconds:5 ⇒ 只有高能量向的两套过（promo / demo）', () => {
  // CV-498 前是「恰好 1✅（promo）」；`demo-explainer` 进库后 ANA1（中高）把它的配方最高
  // 能量顶到中高 ⇒ 同样匹配「高」，回执变 2✅（≥2✅ 走「列给用户挑」尾判，附全部 seed）。
  // 区分度仍在：5 套里 3 套被 ❌（energy 差 ≥2 档或段数/素材不匹配）。
  const requirement = { totalSeconds: 60, stageSeconds: 5, energy: '高' }
  const passing = ids.filter((id) => gateRecipe(RECIPES[id], requirement, {}).pass)
  assert.deepEqual(passing, ['demo-explainer', 'product-promo-60s'])
})

test('需求「低」⇒ 全部 ❌（配方都太高亢），0✅ 落自由编排是合法结局', () => {
  const passing = ids.filter((id) => gateRecipe(RECIPES[id], { energy: '低' }, {}).pass)
  assert.deepEqual(passing, [])
})

test('buildSeedBlocks：≥2✅ 时逐配方附 seed（3.2-1② 修法②）', () => {
  // assetCount:9 ⇒ explainer/walkthrough/story-arc 三套通过（promo 判据1 12>9 ❌）
  const requirement = { totalSeconds: 60, assetCount: 9 }
  const passing = ['explainer-cards', 'product-walkthrough', 'story-arc']
    .map((id) => [id, RECIPES[id]])
  const blocks = buildSeedBlocks(passing, requirement)
  const text = blocks.join('\n')
  assert.equal((text.match(/seed（配方 `/g) ?? []).length, 3, '三套通过配方各附一份 seed')
  assert.match(text, /seed（配方 `explainer-cards`/)
  assert.match(text, /specSeed（写进/)
})

test('recipeAssetsJson 与 seed §07 同源（3.2-3）：neededBy 指本批 shot + note 截断', () => {
  // walkthrough：素材声明在 showcase（段序 2）⇒ neededBy = ['S2-Sh1']
  const json = JSON.parse(recipeAssetsJson(RECIPES['product-walkthrough']))
  assert.equal(json.assets.length, 1)
  assert.deepEqual(json.assets[0].neededBy, ['S2-Sh1'])
  assert.equal(json.assets[0].status, 'pending')
  assert.match(json.assets[0].name, /（产品图（竖构））$/)
  // promo：4 条声明（CV-496 补 audience/catalogue），neededBy 各指对应段
  const promo = JSON.parse(recipeAssetsJson(RECIPES['product-promo-60s']))
  assert.deepEqual(promo.assets.map((a) => a.neededBy[0]),
    ['S1-Sh1', 'S3-Sh1', 'S10-Sh1', 'S9-Sh1'])
  // 零素材配方
  assert.equal(recipeAssetsJson(RECIPES['explainer-cards']), '（这套配方不需要外部素材）')
})
