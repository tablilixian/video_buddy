/**
 * CV-499 守卫：**同卡多次当段落主角** 的 spec 级告警。
 *
 * 验收口径（交接 §3 层 2）：同一卡 id 在 ≥2 段当**段落主角**（段 `card`，或段内唯一
 * 单元的 card）⇒ `validateContentSpec` 出 warning，**不硬拦**（首尾呼应是合法意图）；
 * 一屏多单元是同屏并置的合法组合，不参与判定；未注册卡不重复报（它已各自报过占位回落）。
 *
 * 反向变异（见 cv-details）：把 `segIds.length < 2` 改成 `< 1` ⇒ 本文件 1/4 条变红；
 * 把「多单元不判」的 `units.length === 1` 去掉 ⇒ 第 3 条变红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateContentSpec } from '../lib/remotion/content-spec.js'
import { registeredCardIds } from '../lib/remotion/recipe-cards-all.js'

assert.ok(registeredCardIds().includes('A2'), 'A2 必须在册（本文件的判据基线）')
assert.ok(registeredCardIds().includes('B1'), 'B1 必须在册（本文件的判据基线）')

const specOf = (sections) => ({ meta: { title: '互斥收口', durationSec: 12 }, sections })
const leadWarnings = (validation) => validation.warnings.filter((w) => w.includes('当段落主角'))

test('两段同卡当主角 ⇒ 一条 warning，点名卡号与两个段 id（不阻断）', () => {
  const v = validateContentSpec(specOf([
    { id: 's1', card: 'A2', copy: '开场' },
    { id: 's2', card: 'B1', copy: '数据' },
    { id: 's3', card: 'A2', copy: '收尾' },
  ]))
  assert.equal(v.ok, true, '同卡重复是合法输入，不得拒收')
  const hits = leadWarnings(v)
  assert.equal(hits.length, 1, `应只有 1 条（实际 ${hits.length}）：${hits.join(' | ')}`)
  assert.match(hits[0], /A2/)
  assert.match(hits[0], /s1/)
  assert.match(hits[0], /s3/)
  // 文案要给可执行的下一步，不是只说「重复了」。
  assert.match(hits[0], /usedCards/)
  assert.match(hits[0], /显式声明/)
})

test('每段不同卡 ⇒ 零条「当段落主角」warning', () => {
  const v = validateContentSpec(specOf([
    { id: 's1', card: 'A2', copy: '一' },
    { id: 's2', card: 'B1', copy: '二' },
  ]))
  assert.equal(v.ok, true)
  assert.deepEqual(leadWarnings(v), [])
})

test('一屏两单元同卡 ⇒ 不判（同屏并置是合法组合，不是段级重复）', () => {
  // s2 刻意也用 A2：若实现退化成「多单元取第一个当主角」，s1 就会被算成一个 A2 主角
  // ⇒ 与 s2 撞出 warning，本条立刻变红（反向变异咬点）。
  const v = validateContentSpec(specOf([
    {
      id: 's1',
      copy: '并置',
      units: [
        { card: 'A2', copy: '左', cell: { x: 27, y: 50, w: 40, h: 60 } },
        { card: 'A2', copy: '右', cell: { x: 73, y: 50, w: 40, h: 60 } },
      ],
    },
    { id: 's2', card: 'A2', copy: '单卡' },
  ]))
  assert.equal(v.ok, true, `不应拒收：${v.errors.join(' | ')}`)
  assert.deepEqual(leadWarnings(v), [], '多单元段不参与主角判定')
})

test('段内唯一单元也算主角：与另一段的段级同卡 ⇒ warning', () => {
  const v = validateContentSpec(specOf([
    { id: 's1', units: [{ card: 'B1', copy: '单元形态' }] },
    { id: 's2', card: 'B1', copy: '段级形态' },
  ]))
  assert.equal(v.ok, true, `不应拒收：${v.errors.join(' | ')}`)
  const hits = leadWarnings(v)
  assert.equal(hits.length, 1, `应只有 1 条：${hits.join(' | ')}`)
  assert.match(hits[0], /B1/)
  assert.match(hits[0], /s1/)
  assert.match(hits[0], /s2/)
})

test('未注册卡不产「当段落主角」—— 它已各自报占位回落，不重复计', () => {
  const v = validateContentSpec(specOf([
    { id: 's1', card: 'Z9 不存在的卡', copy: '一' },
    { id: 's2', card: 'Z9 不存在的卡', copy: '二' },
  ]))
  assert.equal(v.ok, true)
  assert.deepEqual(leadWarnings(v), [])
  assert.ok(v.warnings.some((w) => w.includes('占位回落')), '未注册卡仍应各自报占位回落')
})

test('三段首尾同卡（首尾呼应）⇒ 仍出 warning，但 ok 仍为 true', () => {
  const v = validateContentSpec(specOf([
    { id: 'hook', card: 'A2', copy: '开场' },
    { id: 'body', card: 'B1', copy: '正文' },
    { id: 'outro', card: 'A2', copy: '呼应' },
  ]))
  assert.equal(v.ok, true)
  const hits = leadWarnings(v)
  assert.equal(hits.length, 1)
  assert.match(hits[0], /hook/)
  assert.match(hits[0], /outro/)
})
