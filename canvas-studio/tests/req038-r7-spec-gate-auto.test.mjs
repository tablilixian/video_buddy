/**
 * REQ-038 R7-R8（E1）· spec 编排闸拒收路径单测。
 *
 * 2026-12-22：执行模式（auto / confirm）已移除 —— 旧的「auto 自动登记意图卡放行」
 * （`setSpecGateAutoResolver`）已删除。本文件改为钉住**无自动代办**的三条拒收路径：
 * ① `write_storyboard` 未先调 `confirm_intent_card` ⇒ 一律拒收；
 * ② `render_composition` 故事板已落地但缺 intent ⇒ 拒收；
 * ③ `render_composition` 缺 scaffold ⇒ 拒收并指向 `scaffold_manifest` 正路。
 *
 * 直连 Host tsc 编译产物。定向跑：node --test tests/req038-r7-spec-gate-auto.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { guardSpecGate } from '../lib/tool-error-boundary.js'
import { noteIntentCard, noteScaffold, noteStoryboard, specGateSnapshot } from '../lib/spec-gate.js'

// 2026-12-24 B1：本文件验证的是 legacy Remotion 工程路径的 spec-gate 接线；
// 默认新任务已拒收 scaffold_manifest/render_composition，故显式打开 legacy 开关保留回归覆盖。
process.env.CANVAS_STUDIO_ENABLE_LEGACY_REMOTION = '1'

test('write_storyboard 未先调 confirm_intent_card ⇒ 一律拒收（无自动代办）', async () => {
  await assert.rejects(
    guardSpecGate('write_storyboard', 'e1-intent'),
    /先调 `confirm_intent_card`/,
  )
  assert.equal(specGateSnapshot('e1-intent').intentCardSeen, false)
})

test('render_composition 缺 intent 且已落地 ⇒ 拒收（无自动登记）', async () => {
  noteStoryboard('e1-render')
  noteScaffold('e1-render')
  await assert.rejects(
    guardSpecGate('render_composition', 'e1-render', {}),
    /先调 `confirm_intent_card` 核对意图/,
  )
})

test('render_composition 缺 scaffold ⇒ 拒收并指向 scaffold_manifest 正路', async () => {
  noteIntentCard('e1-no-scaffold')
  noteStoryboard('e1-no-scaffold')
  await assert.rejects(
    guardSpecGate('render_composition', 'e1-no-scaffold', {}),
    /先 `scaffold_manifest` 出骨架/,
  )
})
