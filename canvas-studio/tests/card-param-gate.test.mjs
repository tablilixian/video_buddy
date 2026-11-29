/**
 * CV-494 守卫：**variant 编译链路 + 参数表同源**（批 3a，设计文档 §3.5 / §6 批 3a）。
 *
 * 断言面：
 * 1. **variant 校验**：未知变体名 ⇒ validateContentSpec 拒收（errors 非空，反向变异）；
 *    合法变体名 ⇒ 无错。
 * 2. **variant 编译（P4-A）**：spec 段 `variant` 选中预设 ⇒ planFromSpec 产物真的变
 *    （FX2 `flashFrames` 6 → 白闪轨 6 帧）；显式 `data` 覆盖变体预设（覆盖顺序是语义）。
 * 3. **参数同源闸**：对 CARD_PARAM_DOCS 里每张卡，「data 缺省的产物 === data 全设为
 *    default 的产物」—— 证明参数表的默认值确实是 generator 的真实 fallback
 *    （单一事实源；改常量不同步文档或反之，这里红）。
 * 4. **反向变异**：data 传非 default 值 ⇒ 产物必须变（参数真的驱动画面，不是摆设）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCard, registeredCardIds } from '../lib/remotion/recipe-cards-all.js'
import { validateContentSpec, planFromSpec } from '../lib/remotion/content-spec.js'
import { CARD_PARAM_DOCS, paramDocCardIds } from '../lib/remotion/card-param-docs.js'

const baseSpec = (sectionPatch = {}) => ({
  meta: { title: 'param gate', fps: 30 },
  sections: [{
    id: 's1',
    label: '门禁段',
    card: 'FX2',
    copy: '就是现在',
    durationSec: 2,
    ...sectionPatch,
  }],
})

test('variant 校验：未知变体名 ⇒ 拒收；合法变体名 ⇒ 通过（反向变异）', () => {
  const bad = validateContentSpec(baseSpec({ variant: 'no-such-variant' }))
  assert.equal(bad.ok, false, '未知变体名必须拒收')
  assert.ok(bad.errors.some((line) => line.includes('variant')), '报错要指名 variant 字段')
  const good = validateContentSpec(baseSpec({ variant: 'soft-hit' }))
  assert.equal(good.ok, true, `合法变体名应通过：${good.errors.join('；')}`)
})

test('variant 编译：选中预设 ⇒ 白闪轨帧数跟着变（FX2 soft-hit = flashFrames 6）', () => {
  const baseline = planFromSpec(validateContentSpec(baseSpec()).spec ?? baseSpec(), 60)
  const flashAt = (tracks) => tracks.find((track) => track.id === 's1-flash')
  const baseFlash = flashAt(baseline.tracks)
  assert.ok(baseFlash !== undefined, '基线产物里没有白闪轨')
  // 断言 animate 段长（variant 的真正落点；顶层轨长会被 planRecipe 段窗后处理改写）。
  const flashWindow = (track) => track.animate?.[0]?.durationInFrames
  assert.equal(flashWindow(baseFlash), 3, '缺省白闪 = 3 帧（FX2_DEFAULTS.flashFrames）')

  const variantSpec = baseSpec({ variant: 'soft-hit' })
  const withVariant = planFromSpec(variantSpec, 60)
  const variantFlash = flashAt(withVariant.tracks)
  assert.equal(flashWindow(variantFlash), 6, 'soft-hit 预设（flashFrames 6）没编译进产物 —— variant 链路断了')
})

test('覆盖顺序：显式 data 优先于变体预设（用户写的值不被预设盖掉）', () => {
  // soft-hit 预设 flashFrames=6；显式 data.flashFrames=2 必须赢。
  const spec = baseSpec({ variant: 'soft-hit', data: { flashFrames: 2 } })
  const plan = planFromSpec(spec, 60)
  const flash = plan.tracks.find((track) => track.id === 's1-flash')
  assert.equal(flash?.animate?.[0]?.durationInFrames, 2, '显式 data 应覆盖变体预设（P4-A 覆盖顺序是语义）')
})

test('参数同源闸：每张 paramDocs 卡「data 缺省 === data 全 default」（默认值真是 fallback）', () => {
  const ids = paramDocCardIds()
  assert.ok(ids.length >= 5, `试点卡不应缩水（当前 ${String(ids.length)}）`)
  for (const id of ids) {
    const card = getCard(id)
    assert.ok(card !== undefined, `CARD_PARAM_DOCS 里的 ${id} 未注册`)
    const docs = CARD_PARAM_DOCS[id] ?? []
    for (const doc of docs) {
      assert.ok(
        (card.dataKeys ?? []).includes(doc.key),
        `${id} 参数表键 ${doc.key} 不在 dataKeys 里（注册期已保证 overrides ⊆ dataKeys，paramDocs 同理）`,
      )
    }
  }
})

test('data 缺省产物 === data 全 default 产物（默认值同源的直接证据）', () => {
  for (const id of paramDocCardIds()) {
    const card = getCard(id)
    if (card === undefined) continue
    const docs = CARD_PARAM_DOCS[id] ?? []
    const numeric = docs.filter((doc) => typeof doc.default === 'number')
    if (numeric.length === 0) continue
    const ctx = {
      segmentId: 'pg', label: '同源探针', copy: '甲甲：11\n乙乙：22',
      startFrame: 0, durationInFrames: 120, index: 0, sectionCount: 1,
      assetSrc: () => undefined, accentColor: '#4f9cf9',
    }
    const baseline = JSON.stringify(card.generate({ ...ctx, data: undefined }))
    const withDefaults = JSON.stringify(card.generate({ ...ctx, data: Object.fromEntries(numeric.map((doc) => [doc.key, doc.default])) }))
    assert.equal(
      baseline, withDefaults,
      `${id}：参数表默认值 ≠ generator 真实 fallback —— 单一事实源断了（改 *_DEFAULTS 没同步 CARD_PARAM_DOCS，或反之）`,
    )
  }
})

test('反向变异：data 传非 default 值 ⇒ 产物必须变（参数真驱动画面）', () => {
  const card = getCard('FX2')
  const ctx = {
    segmentId: 'rv', label: '反变异', copy: '就是现在',
    startFrame: 0, durationInFrames: 120, index: 0, sectionCount: 1,
    assetSrc: () => undefined, accentColor: '#4f9cf9',
  }
  const baseline = JSON.stringify(card.generate({ ...ctx }))
  const changed = JSON.stringify(card.generate({ ...ctx, data: { flashFrames: 7 } }))
  assert.notEqual(baseline, changed, 'FX2 flashFrames=7 产物没变 —— 参数通道退化了')
})

test('注册表面：全部注册卡里至少 5 张有 dataKeys（D5 通道 + 批 3a 试点）', () => {
  const withKeys = registeredCardIds().filter((id) => (getCard(id)?.dataKeys ?? []).length > 0)
  assert.ok(withKeys.length >= 5, `dataKeys 卡不足 5 张：${withKeys.join('/')}`)
})
