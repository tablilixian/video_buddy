/**
 * S7（2026-11-28 超级月亮会话）：编排体检的「消费」闸。
 *
 * 现场：同一批 ML 条目连续命中 20+ 轮，回执折叠成裸编号（「前 5 条原文…文案已折叠」）
 * ——agent 一次都没消费，画面 bug 全靠联系表自查。两处修复各钉一组用例：
 *
 *  ① collapseLintWarnings（host-tools）：折叠保留**首条全文**——裸编号没有可行动性；
 *  ② lintEscalationNote（lint-consumption）：同一签名连续命中 ≥5 轮 ⇒ 升级文案
 *     「要么处置，要么写进未决项」；签名变化（修了一条）⇒ 重新计数；全绿 ⇒ 清零。
 *
 * 反向变异靶：collapseLintWarnings 删 `lint[0]` 行 ⇒ 用例①红；lintEscalationNote
 * 删重置分支 ⇒ 重置用例红；ESCALATE_AFTER 提到 99 ⇒ 升级用例红。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collapseLintWarnings } from '../lib/host-tools.js'
import {
  LINT_ESCALATE_AFTER,
  lintEscalationNote,
  lintEscalationNotePure,
  lintEscalationStateOf,
  resetLintEscalationForTests,
} from '../lib/lint-consumption.js'

const ML = (code, message) => ({ code, message, at: 't1', hint: '' })

test('S7 ①：折叠保留首条全文（裸编号没有可行动性——删 lint[0] 行此用例红）', () => {
  const warnings = [
    '[编排体检 ML-17] manifest：全片没有常驻层：没有任何一条非全屏 shape/image 轨覆盖 ≥30% 片长且无入场动画',
    '[编排体检 ML-01] 同帧齐动：t1 / t2 / t3 的入场帧相同',
    '[编排体检 ML-02] t4 的退场落在片尾最后一帧',
    '[编排体检 ML-04] t5 缓动链断裂',
    '[分辨率] imgWatch 上采样约 1.4×',
  ]
  const collapsed = collapseLintWarnings(warnings)
  // 折叠 = 4 条 lint 换成「计数行 + 首条全文」 ⇒ 总量 5 → 3（预算略降，可行动性从零到一）
  assert.equal(collapsed.length, 3)
  assert.match(collapsed[0], /命中 4 条：ML-\d{2}/)
  assert.equal(collapsed[1], warnings[0], '首条全文必须保留——agent 第一次看到体检就该知道这条在说什么')
  assert.deepEqual(collapsed[2], warnings[4], '非体检告警原样保留')
})

test('S7 ①b：少于 3 条不折叠（原文全保留）', () => {
  const warnings = ['[编排体检 ML-17] 全片没有常驻层', '其它告警']
  assert.deepEqual(collapseLintWarnings(warnings), warnings)
})

test('S7 ②：同一签名连续命中 ≥5 轮 ⇒ 升级；修了一条（签名变）⇒ 重新计数', () => {
  resetLintEscalationForTests()
  const key = 'sess-s7'
  const batchA = [ML('ML-17'), ML('ML-01')]
  for (let round = 1; round < LINT_ESCALATE_AFTER; round += 1) {
    assert.equal(lintEscalationNote(key, batchA), undefined, `第 ${String(round)} 轮不升级`)
  }
  const escalated = lintEscalationNote(key, batchA)
  assert.ok(escalated !== undefined, `第 ${String(LINT_ESCALATE_AFTER)} 轮必须升级`)
  assert.match(escalated, /第 5 次命中同一批 ML 条目（ML-01\/ML-17）/)
  assert.match(escalated, /已知未决/, '升级必须给出「不修」的合法出路')
  // 修掉 ML-01 ⇒ 签名变 ⇒ 重新计数
  assert.equal(lintEscalationNote(key, [ML('ML-17')]), undefined)
  assert.equal(lintEscalationStateOf(key)?.count, 1, '签名变化必须重置计数（修一条就该得到正反馈）')
})

test('S7 ②b：真全绿清零；无会话键不记态；pure 版行为一致（文案单一实现）', () => {
  resetLintEscalationForTests()
  const key = 'sess-s7b'
  const batch = [ML('ML-17')]
  for (let round = 0; round < LINT_ESCALATE_AFTER; round += 1) lintEscalationNote(key, batch)
  assert.equal(lintEscalationNote(key, []), undefined)
  assert.equal(lintEscalationStateOf(key), undefined, '全绿 ⇒ 清空计数')
  assert.equal(lintEscalationNote(undefined, batch), undefined, '无会话键（异常形态）不记态、不升级')
  assert.equal(lintEscalationNotePure(LINT_ESCALATE_AFTER - 2, 'ML-17', [ML('ML-17')]), undefined, '第 4 轮不升级')
  assert.match(lintEscalationNotePure(LINT_ESCALATE_AFTER - 1, 'ML-17', [ML('ML-17')]) ?? '', /第 5 次/, '第 5 轮升级')
  assert.equal(lintEscalationNotePure(9, 'ML-17', []), undefined)
})

test('P2-5：probe/spot 由调用方跳过（不调用 = 不清零）——调用方接线口径', () => {
  resetLintEscalationForTests()
  const key = 'sess-probe'
  const batch = [ML('ML-17')]
  for (let round = 1; round < LINT_ESCALATE_AFTER; round += 1) lintEscalationNote(key, batch)
  // 模拟 probe/spot：host-tools 不调用本函数（不是传 []）——计数保持
  assert.equal(lintEscalationStateOf(key)?.count, LINT_ESCALATE_AFTER - 1)
  const escalated = lintEscalationNote(key, batch)
  assert.match(escalated ?? '', /第 5 次/, '探针打断后计数必须延续（首版被 probe 清零 ⇒ 永远升不了级）')
})
