/**
 * CV-476（2026-11-28 审查批）：ORB1 椭圆卡「无素材降级路径」的角度步长闸。
 *
 * 现象（实跑复现）：ORB1 + 椭圆（radiusX≠radiusY）+ 无 `satellite` 素材 + 短周期
 * （periodSec≈1）⇒ 降级路径按 `360/n` 走、有图路径按 `k*360/total` 走，total 被预算
 * 裁段后两条路总扫角不同 ⇒ 末段 to 与尾部 hold 段 from 不接 ⇒ assertOrbitStructure
 * 抛 CS-DEV-ERR ⇒ **整片渲不出来**（audience=developer，用户只看到「内部错误」）。
 *
 * 修法：降级路径与有图路径用**同一份 degStep**——「同参数同结果」是真正契约，
 * 故关键断言是两条路径的角度序列逐段相等，而不是「不抛」。
 *
 * 反向变异靶：把降级路径 `i*degStep` 改回 `i*360/n` ⇒ 用例 1/2/3 红。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { getCard } from '../lib/remotion/recipe-cards-all.js'
import { mockCtx } from '../scripts/gen-card-catalog.mjs'
import '../lib/errors/catalog.js'

/** 无 satellite 素材的 ctx（core 素材保留——复现条件只缺卫星图）。 */
function orb1Ctx({ durationInFrames, data }) {
  const card = getCard('ORB1')
  const base = mockCtx(card, '轨道演示：近地点', '轨道')
  return {
    ...base,
    durationInFrames,
    fps: 30,
    data,
    assetSrc: (slot) => (slot === 'satellite' ? undefined : '/canvas-studio/assets/demo/shot.png'),
  }
}

function bodyTrack(tracks) {
  return tracks.find((t) => t.id?.endsWith('-body1') ?? false)
}

/** 位置段（from/to 含 x 的段；scale 段的 from 是 {scale} 会被滤掉）。 */
function positionSegments(track) {
  return (track?.animate ?? []).filter((s) => typeof s.from?.x === 'number' && typeof s.to?.x === 'number')
}

const REPRO = { durationInFrames: 90, data: { periodSec: 1, radiusX: 26, radiusY: 14 } }

test('CV-476 关键断言：无素材与有素材两条路径的角度序列**逐段相等**', () => {
  const card = getCard('ORB1')
  const bare = card.generate(orb1Ctx(REPRO))
  const withAsset = card.generate({
    ...mockCtx(card, '轨道演示：近地点', '轨道'),
    durationInFrames: REPRO.durationInFrames,
    fps: 30,
    data: REPRO.data,
  })
  const bareSegs = positionSegments(bodyTrack(bare))
  const assetSegs = positionSegments(bodyTrack(withAsset))
  assert.ok(bareSegs.length > 10, '降级路径确实走了多段折线（不是 orbit 特例）')
  assert.equal(bareSegs.length, assetSegs.length, '段数必须一致')
  assert.deepEqual(bareSegs, assetSegs, '同参数两条路必须同结果——角度序列逐段相等')
})

test('CV-476 复现组：无素材 + 椭圆 + 短周期（periodSec=1 / 1.4 / 2）⇒ 全部不抛', () => {
  for (const periodSec of [1, 1.4, 2]) {
    assert.doesNotThrow(() => {
      getCard('ORB1').generate(orb1Ctx({ durationInFrames: 90, data: { periodSec, radiusX: 26, radiusY: 14 } }))
    }, `periodSec=${periodSec} 的合法参数不许把整卡生成打成 CS-DEV-ERR`)
  }
})

test('CV-476 回归：无素材 + 正圆（radiusX===radiusY）仍走 orbit 特例，不产生位置段', () => {
  const tracks = getCard('ORB1').generate(orb1Ctx({ durationInFrames: 90, data: { periodSec: 1, radiusX: 20, radiusY: 20 } }))
  const body = bodyTrack(tracks)
  assert.equal(body.shape, 'circle', '降级路径本体是 shape circle')
  assert.ok(body.orbit !== undefined, '正圆走 orbit 字段（位置来源唯一契约）')
  assert.equal(positionSegments(body).length, 0, '正圆没有位置 animate 段')
})

test('CV-476 回归：降级路径产出的是 shape 轨（不因修步长改成 image）', () => {
  const tracks = getCard('ORB1').generate(orb1Ctx(REPRO))
  const body = bodyTrack(tracks)
  assert.equal(body.type, 'shape')
  assert.equal(body.shape, 'circle')
})
