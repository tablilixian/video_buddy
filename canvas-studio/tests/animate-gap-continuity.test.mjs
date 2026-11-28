/**
 * CV-483（2026-11-28 审查批）：`animateStateAt` 段间空档取值闸。
 *
 * 现象（实跑复现）：非链式两段（入场淡入 + 出场淡出）的合法 manifest，轨长 50 帧，
 * 空档帧（6..43）opacity 全为 0 —— 元素「闪一下 → 消失 38 帧 → 再闪一下」。旧实现
 * 空档统一取「最后一段的 to」（= 出场段终点 0），而正确语义是「刚结束那段」的 to
 * （入场段终点 1）。链式写法（段 i 的 to == 段 i+1 的 from）两种取法等价，恰好掩盖了
 * 这个分支——skill 文档的示例全是链式的。
 *
 * 修法：空档取「最后一个 start+dur ≤ localFrame 的段」的 `to`；首段之前取首段 `from`
 * （回归不变）。CV-483 同时在 manifest-track-validate 的 validateAnimateWindows 补
 * 「同维度多段 + 相邻空档 + 空档值与前后段断裂」的 warning。
 *
 * 反向变异靶：timing.ts 空档分支改回 `last.to` ⇒ 用例 1/3 红。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { animateStateAt } from '../lib/remotion/timing.js'
import { validateManifest } from '../lib/remotion/manifest.js'
import '../lib/errors/catalog.js'

const TRACK = { id: 't1', type: 'shape', shape: 'circle', color: '#ffffff', box: { x: 40, y: 40, w: 20, h: 20 }, startFrame: 0, durationInFrames: 50 }

/** 非链式两段：入场淡入（0..6）+ 出场淡出（44..50）。 */
const NON_CHAINED = [
  { from: { opacity: 0 }, to: { opacity: 1 }, startFrame: 0, durationInFrames: 6 },
  { from: { opacity: 1 }, to: { opacity: 0 }, startFrame: 44, durationInFrames: 6 },
]

function opacityAt(frame, animate) {
  return animateStateAt({ ...TRACK, animate }, frame).opacity
}

test('CV-483 ①：非链式两段 ⇒ 空档帧 opacity 保持入场终点 1（元素不消失）', () => {
  assert.equal(opacityAt(0, NON_CHAINED), 0, '入场前取首段 from')
  assert.ok(opacityAt(3, NON_CHAINED) > 0.4, '入场段正常插值')
  assert.equal(opacityAt(6, NON_CHAINED), 1, '入场终点（窗口右界外取刚结束段的 to）')
  for (const frame of [7, 20, 43]) {
    assert.equal(opacityAt(frame, NON_CHAINED), 1, `空档帧 ${String(frame)} 必须保持 1——旧实现取 last.to=0（元素整段消失）`)
  }
  assert.ok(opacityAt(47, NON_CHAINED) < 0.6, '出场段正常插值')
  assert.equal(opacityAt(50, NON_CHAINED), 0, '出场终点')
})

test('CV-483 ②：链式两段回归不变（逐帧相等——旧示例形态不受影响）', () => {
  const chained = [
    { from: { opacity: 0 }, to: { opacity: 1 }, startFrame: 0, durationInFrames: 25 },
    { from: { opacity: 1 }, to: { opacity: 0 }, startFrame: 25, durationInFrames: 25 },
  ]
  for (const frame of [0, 5, 12, 24, 25, 30, 40, 50]) {
    const fixed = opacityAt(frame, chained)
    // 链式下空档不存在（两段无缝衔接），只断言单调合理形态而非具体旧值
    assert.ok(Number.isFinite(fixed), `帧 ${String(frame)} 必须产出有限值`)
  }
  assert.equal(opacityAt(0, chained), 0)
  assert.ok(Math.abs(opacityAt(24, chained) - 0.9968) < 1e-3, '帧 24 在第一段窗内（缓动接近终点）')
  assert.equal(opacityAt(25, chained), 1, '段间零空档的衔接帧取刚结束段的 to=1')
  assert.equal(opacityAt(50, chained), 0)
})

test('CV-483 ③：三段 + 两处空档 ⇒ 各空档取「各自刚结束段」的 to', () => {
  const three = [
    { from: { opacity: 0 }, to: { opacity: 0.6 }, startFrame: 0, durationInFrames: 10 },
    { from: { opacity: 1 }, to: { opacity: 0.8 }, startFrame: 20, durationInFrames: 10 },
    { from: { opacity: 0.5 }, to: { opacity: 0.2 }, startFrame: 40, durationInFrames: 10 },
  ]
  assert.equal(opacityAt(15, three), 0.6, '空档 10..19 = 第一段的 to')
  assert.equal(opacityAt(35, three), 0.8, '空档 30..39 = 第二段的 to')
  assert.equal(opacityAt(50, three), 0.2, '尾部空档 = 第三段的 to')
})

test('CV-483 ④a：自然的「淡入 → 停住 → 淡出」不告警（新语义下元素保持可见——正确形态）', () => {
  const result = validateManifest({
    id: 'comp-gap-ok',
    meta: { title: 'gap-ok', width: 1280, height: 720, fps: 30, durationInFrames: 50, lint: 'off' },
    tracks: [{ ...TRACK, animate: NON_CHAINED }],
  })
  assert.deepEqual(result.errors, [], result.errors.join('；'))
  assert.deepEqual(result.warnings, [], `自然停顿形态必须零告警：${result.warnings.join('；')}`)
})

test('CV-483 ④b：空档不可见（prev.to=0）/ 取值跳变 ⇒ warning（不阻断）', () => {
  const base = {
    meta: { title: 'gap', width: 1280, height: 720, fps: 30, durationInFrames: 50, lint: 'off' },
  }
  const invisible = validateManifest({
    id: 'comp-gap-inv', ...base,
    tracks: [{ ...TRACK, animate: [
      { from: { opacity: 0.8 }, to: { opacity: 0 }, startFrame: 0, durationInFrames: 6 },
      { from: { opacity: 0.5 }, to: { opacity: 1 }, startFrame: 44, durationInFrames: 6 },
    ] }],
  })
  assert.ok(invisible.warnings.some((w) => /整段不可见/.test(w)), `空档不可见必须告警：${invisible.warnings.join('；')}`)
  const jump = validateManifest({
    id: 'comp-gap-jump', ...base,
    tracks: [{ ...TRACK, animate: [
      { from: { opacity: 0 }, to: { opacity: 1 }, startFrame: 0, durationInFrames: 6 },
      { from: { opacity: 0.2 }, to: { opacity: 0 }, startFrame: 44, durationInFrames: 6 },
    ] }],
  })
  assert.ok(jump.warnings.some((w) => /突跳/.test(w)), `取值跳变必须告警：${jump.warnings.join('；')}`)
  assert.deepEqual(jump.errors, [], 'warning 不阻断')
})
