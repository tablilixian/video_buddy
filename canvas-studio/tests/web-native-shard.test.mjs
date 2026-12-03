/**
 * T-30 分片调度判据（CV-500）。
 *
 * 这里不测「真渲有多快」—— 那要有隐藏 Chromium 与 8 核争抢，属真机（T-31）。
 * 这里测的是**分片不丢帧、不重叠、顺序对**：拼接正确性的前提。分片把一条镜头
 * 拆成 k 段并行渲，只要切口算错一帧，成片就会在拼缝处卡顿一下 —— 而那种卡顿
 * 在 4K 帧速率下肉眼看不出，只能靠算。
 *
 * 纪律：`buildChunkSlices` 是纯函数，判据全部落在数字上（片数 ≤ k、无空片、
 * 首尾相接、Σ帧数 = 总帧数）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import '../lib/errors/catalog.js'

const {
  buildChunkSlices, judgeCoverage, assembleOrder, shardPathOf, defaultShardCount,
  minShardsForTarget, judgeWorthSharding, parseShardCount, MIN_FRAMES_PER_SHARD,
} = await import('../lib/web-native/shard.js')

const FPS = 30

test('T-30 切片：900 帧 4 片 ⇒ 225/225/225/225，首尾相接无空洞', () => {
  const plan = buildChunkSlices(900, FPS, 4)
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.slices.map((s) => s.frames), [225, 225, 225, 225])
  assert.deepEqual(plan.slices.map((s) => s.startSec), [0, 7.5, 15, 22.5])
  const coverage = judgeCoverage(plan)
  assert.equal(coverage.ok, true, coverage.detail)
  assert.match(coverage.detail, /4 片共 900 帧/u)
})

test('T-30 切片：除不尽时最后一片兜余数，且片数可能少于 k（不留空片）', () => {
  const plan = buildChunkSlices(1000, FPS, 3)
  assert.deepEqual(plan.slices.map((s) => s.frames), [334, 334, 332])
  assert.equal(judgeCoverage(plan).ok, true)
  // 总帧数比片数还少：不能切成 8 个空片（空片会让 ffmpeg 报「无帧」直接失败）。
  const tiny = buildChunkSlices(3, FPS, 8)
  assert.equal(tiny.slices.length, 3, `3 帧切成 8 片会出空片，实际 ${String(tiny.slices.length)} 片`)
  assert.ok(tiny.slices.every((s) => s.frames === 1))
  assert.equal(judgeCoverage(tiny).ok, true)
  // 片数上限不被超出
  assert.ok(buildChunkSlices(900, FPS, 7).slices.length <= 7)
})

test('T-30 切片：单实例（k=1）就是整段一片；非法入参不许静默成 1 片', () => {
  const single = buildChunkSlices(900, FPS, 1)
  assert.deepEqual(single.slices.map((s) => [s.fromFrame, s.toFrameExclusive]), [[0, 900]])
  assert.equal(buildChunkSlices(0, FPS, 4).ok, false)
  assert.match(buildChunkSlices(0, FPS, 4).issue, /总帧数非法/u)
  assert.equal(buildChunkSlices(900, 0, 4).ok, false)
  assert.match(buildChunkSlices(900, 0, 4).issue, /帧率非法/u)
})

test('T-30 覆盖判据能反向变红：切口错一帧就点名到片', () => {
  const plan = buildChunkSlices(900, FPS, 3)
  const broken = { ...plan, slices: plan.slices.map((s) => (s.index === 1 ? { ...s, fromFrame: s.fromFrame + 1 } : s)) }
  const verdict = judgeCoverage(broken)
  assert.equal(verdict.ok, false, '切口重叠必须判红')
  assert.match(verdict.detail, /片 0 与片 1 不相接/u)
  assert.match(verdict.detail, /重叠|丢帧/u)

  // 首片不从 0 开始 = 开头整段丢了，成片直接少一截。
  const late = { ...plan, slices: plan.slices.map((s) => (s.index === 0 ? { ...s, fromFrame: 1 } : s)) }
  const lateVerdict = judgeCoverage(late)
  assert.equal(lateVerdict.ok, false, '首片不从 0 开始必须判红')
  assert.match(lateVerdict.detail, /首片不是从 0 开始/u)

  const dropped = { ...plan, slices: plan.slices.slice(0, 2) }
  const droppedVerdict = judgeCoverage(dropped)
  assert.equal(droppedVerdict.ok, false, '少一片必须判红')
  assert.match(droppedVerdict.detail, /末片止于/u)
})

test('T-30 产物命名与拼接顺序：片号从 1 起、升序拼，不依赖枚举顺序', () => {
  assert.equal(shardPathOf('/tmp/build/shot-03.mp4', 0), '/tmp/build/shot-03-part01.mp4')
  assert.equal(shardPathOf('/tmp/build/shot-03.mp4', 9), '/tmp/build/shot-03-part10.mp4')
  const plan = buildChunkSlices(900, FPS, 3)
  const shuffled = [plan.slices[2], plan.slices[0], plan.slices[1]]
  assert.deepEqual(assembleOrder(shuffled).map((s) => s.index), [0, 1, 2])
})

test('T-30 分片数选择：不值得并行时要说「不值得」，而不是硬并行变慢', () => {
  // `defaultShardCount` 是「按核数能开多少片」的**上界计算**，不是默认行为。
  assert.equal(defaultShardCount(10), 8, '核数多也要封顶（再多只在等核）')
  assert.equal(defaultShardCount(4), 4)
  assert.equal(defaultShardCount(0), 1)
  // 默认必须**关**（用户 2026-12-03 拍板「默认关，显式开」）：不传 shards = 单实例。
  // 这里曾断言 `parseShardCount(undefined, 6) === 6`，即「不传就按核数开满」——
  // 与拍板相反，且拼接链路尚未真机验收。核数是性能参数，不是授权。
  assert.equal(parseShardCount(undefined), 1, '不显式传 shards 就不得分片')
  assert.throws(() => parseShardCount(0), /分片数非法/u)
  assert.throws(() => parseShardCount(99), /分片数非法/u)

  // 60% 判据：单实例 124s（T-17 实测）⇒ 2 片即可（124/2 + 1.5s = 63.5s ≤ 74.4s）。
  // 1 片是 124s+1.5s，不达标 —— 判据本身推动「至少切开」，但不会要求过度切片。
  assert.equal(minShardsForTarget(124_000), 2)

  const shortShot = buildChunkSlices(90, FPS, 4) // 3s 镜切 4 片 = 每片 23 帧 < 30
  const verdict = judgeWorthSharding(shortShot)
  assert.equal(verdict.worth, false, '短镜硬切只会更慢')
  assert.match(verdict.detail, new RegExp(`不足 ${String(MIN_FRAMES_PER_SHARD)} 帧`, 'u'))

  const longShot = buildChunkSlices(900, FPS, 4)
  const worth = judgeWorthSharding(longShot)
  assert.equal(worth.worth, true, worth.detail)
  assert.match(worth.detail, /单实例 30000ms/u)
  assert.match(worth.detail, /至少 2 片/u)
})
