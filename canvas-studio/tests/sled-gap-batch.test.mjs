/**
 * CV-497 · 雪橇缺口批的契约守卫（K2 transform.opacity / K1 dashFlow / P1 cycle /
 * K3 particleField / P2 figure / P3 ML-01，随批逐项追加）。
 *
 * 每条都是「反向变异」靶：实现回退 ⇒ 对应断言红。
 *
 * 定向跑：node --test tests/sled-gap-batch.test.mjs（需先 build）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { animateStateAt } from '../lib/remotion/timing.js'
import { validateManifest } from '../lib/remotion/manifest.js'
import { particleFieldParticles, particleDotState } from '../lib/remotion/particle-field-math.js'
import { figureSwingDeg, figureHaulXPx } from '../lib/remotion/figure-math.js'
import { lintMotion } from '../lib/remotion/motion-lint.js'

const baseTrack = (extra = {}) => ({
  id: 't',
  type: 'shape',
  shape: 'rect',
  color: '#4f9cf9',
  startFrame: 0,
  durationInFrames: 60,
  box: { x: 50, y: 50, w: 20, h: 20 },
  ...extra,
})

// ── K2 · transform.opacity ──

test('K2：transform.opacity 进 animateStateAt 静态基线（无 animate 时生效）', () => {
  const state = animateStateAt({ transform: { opacity: 0.4 }, animate: undefined, durationInFrames: 60 }, 10)
  assert.equal(state.opacity, 0.4)
})

test('K2：animate 声明 opacity 维度时覆盖 transform 值（既有维度覆盖语义）', () => {
  const state = animateStateAt({
    transform: { opacity: 0.4 },
    animate: { from: { opacity: 1 }, to: { opacity: 0 }, durationInFrames: 60 },
    durationInFrames: 60,
  }, 30)
  assert.equal(state.opacity, 0.5)
})

test('K2：validateManifest 对 transform.opacity 合法值放行（不再报契约外字段）', () => {
  const check = validateManifest({
    id: 'k2',
    meta: { title: 'k2', width: 640, height: 360, fps: 30, durationInFrames: 30 },
    tracks: [baseTrack({ transform: { opacity: 0.5 } })],
  })
  assert.equal(check.ok, true, check.errors?.join('；'))
  assert.equal((check.warnings ?? []).filter((w) => w.includes('opacity')).length, 0)
})

test('K2：transform.opacity 越界仍被既有校验拒收（0–1）', () => {
  const check = validateManifest({
    id: 'k2b',
    meta: { title: 'k2b', width: 640, height: 360, fps: 30, durationInFrames: 30 },
    tracks: [baseTrack({ transform: { opacity: 1.5 } })],
  })
  assert.equal(check.ok, false)
  assert.ok((check.errors ?? []).some((e) => e.includes('opacity')))
})

// ── K1 · dashFlow ──

const lineTrack = (extra = {}) => ({
  id: 't',
  type: 'shape',
  shape: 'line',
  color: '#4aa89d',
  startFrame: 0,
  durationInFrames: 60,
  box: { x: 50, y: 50, w: 40, h: 0.3 },
  ...extra,
})

test('K1：dash + dashFlow 合法放行，无契约外 warning', () => {
  const check = validateManifest({
    id: 'k1',
    meta: { title: 'k1', width: 640, height: 360, fps: 30, durationInFrames: 30 },
    tracks: [lineTrack({ stroke: '#4aa89d', dash: [5, 5], dashFlow: -2 })],
  })
  assert.equal(check.ok, true, check.errors?.join('；'))
  assert.equal((check.warnings ?? []).filter((w) => w.includes('dashFlow')).length, 0)
})

test('K1：dashFlow 无 dash ⇒ warning「已忽略」不拦；非数值 ⇒ error', () => {
  const check = validateManifest({
    id: 'k1b',
    meta: { title: 'k1b', width: 640, height: 360, fps: 30, durationInFrames: 30 },
    tracks: [lineTrack({ dashFlow: 2 }), lineTrack({ id: 't2', dash: [5, 5], dashFlow: '快' })],
  })
  assert.equal(check.ok, false)
  assert.ok((check.warnings ?? []).some((w) => w.includes('dashFlow') && w.includes('已忽略')))
  assert.ok((check.errors ?? []).some((e) => e.includes('dashFlow 必须是有限数')))
})

test('K1：dashFlow 无 dash 时 shape 键集不炸（契约外字段检查放行）', () => {
  const check = validateManifest({
    id: 'k1c',
    meta: { title: 'k1c', width: 640, height: 360, fps: 30, durationInFrames: 30 },
    tracks: [baseTrack({ dash: [8, 8], dashFlow: 0.5 })],
  })
  assert.equal(check.ok, true, check.errors?.join('；'))
})

// ── P1 · cycle 周期重放 ──

test('P1：cycle 取模重放 —— 周期外帧读数与周期内同相位帧一致', () => {
  const track = {
    animate: [
      { from: { rotation: -4 }, to: { rotation: 5 }, startFrame: 0, durationInFrames: 27, easing: 'linear' },
      { from: { rotation: 5 }, to: { rotation: -4 }, startFrame: 27, durationInFrames: 27, easing: 'linear' },
    ],
    durationInFrames: 540,
    cycle: { periodFrames: 54 },
  }
  assert.equal(animateStateAt(track, 10).rotation, animateStateAt(track, 10 + 54 * 3).rotation)
  assert.equal(animateStateAt(track, 40).rotation, animateStateAt(track, 40 + 54).rotation)
  // 不声明 cycle ⇒ 同帧读数走旧路径（周期外取末段 to）
  const uncycled = { ...track, cycle: undefined }
  assert.notEqual(animateStateAt(uncycled, 10 + 54 * 3).rotation, animateStateAt(track, 10).rotation)
})

test('P1：cycle 段序列未铺满周期 ⇒ 拒收并指出铺到哪', () => {
  const check = validateManifest({
    id: 'p1a',
    meta: { title: 'p1a', width: 640, height: 360, fps: 30, durationInFrames: 120 },
    tracks: [baseTrack({
      animate: [{ from: { rotation: 0 }, to: { rotation: 10 }, durationInFrames: 30 }],
      cycle: { periodFrames: 54 },
    })],
  })
  assert.equal(check.ok, false)
  assert.ok((check.errors ?? []).some((e) => e.includes('只铺到 30')))
})

test('P1：cycle period 超轨长 / 无 animate / 非整数 ⇒ 各自拒收', () => {
  const mk = (tracks) => ({
    id: 'p1b',
    meta: { title: 'p1b', width: 640, height: 360, fps: 30, durationInFrames: 60 },
    tracks,
  })
  const anim = [{ from: { rotation: 0 }, to: { rotation: 5 }, durationInFrames: 30 },
    { from: { rotation: 5 }, to: { rotation: 0 }, durationInFrames: 30 }]
  const checks = [
    validateManifest(mk([baseTrack({ animate: anim, cycle: { periodFrames: 90 } })])),
    validateManifest(mk([baseTrack({ cycle: { periodFrames: 30 } })])),
    validateManifest(mk([baseTrack({ animate: anim, cycle: { periodFrames: 54.5 } })])),
  ]
  for (const check of checks) {
    assert.equal(check.ok, false)
    assert.ok((check.errors ?? []).some((e) => e.includes('cycle')))
  }
})

test('P1：铺满周期的合法 manifest 通过，且老 manifest（无 cycle）不受影响', () => {
  const anim = [{ from: { rotation: -4 }, to: { rotation: 5 }, startFrame: 0, durationInFrames: 27, easing: 'linear' },
    { from: { rotation: 5 }, to: { rotation: -4 }, startFrame: 27, durationInFrames: 27, easing: 'linear' }]
  const check = validateManifest({
    id: 'p1c',
    meta: { title: 'p1c', width: 640, height: 360, fps: 30, durationInFrames: 540 },
    tracks: [baseTrack({ durationInFrames: 540, animate: anim, cycle: { periodFrames: 54 } })],
  })
  assert.equal(check.ok, true, check.errors?.join('；'))
  // 老口径：同一段序列不声明 cycle，帧 100 落在所有段之后 ⇒ 取末段 to（CV-483 语义）
  assert.equal(animateStateAt({ animate: anim, durationInFrames: 540 }, 100).rotation, -4)
})

// ── K3 · particleField ──

test('K3：相位表确定性 —— 同 seed 两次派生逐粒全等，异 seed 不同', () => {
  const a = particleFieldParticles('track-1', 50, 'scatter')
  const b = particleFieldParticles('track-1', 50, 'scatter')
  const c = particleFieldParticles('track-2', 50, 'scatter')
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
  for (const p of a) {
    assert.ok(p.x >= 0.02 && p.x <= 0.98 && p.y >= 0.02 && p.y <= 0.98)
    assert.ok(p.phase >= 0 && p.phase < 1)
  }
})

test('K3：cluster 分布聚团（粒子离盒心更近），scatter 均匀散布', () => {
  const cluster = particleFieldParticles('t', 60, 'cluster')
  const scatter = particleFieldParticles('t', 60, 'scatter')
  const dist = (p) => Math.hypot(p.x - 0.5, p.y - 0.5)
  const mean = (list) => list.reduce((s, p) => s + dist(p), 0) / list.length
  assert.ok(mean(cluster) < mean(scatter), `cluster 平均离心距应小于 scatter：${mean(cluster)} vs ${mean(scatter)}`)
})

test('K3：jitter/breath 读数 —— breath 缩放起伏、jitter 有位移', () => {
  const p = { phase: 0.3, freq: 1 }
  const breath = particleDotState(p, 20, 30, 'breath', { periodSec: 1.4, jitterAmp: 1.4, breathAmp: 0.16 })
  assert.equal(breath.dx, 0)
  assert.ok(breath.scale > 0.8 && breath.scale < 1.2)
  const jit = particleDotState(p, 20, 30, 'jitter', { periodSec: 1.4, jitterAmp: 1.4, breathAmp: 0.16 })
  assert.ok(Math.abs(jit.dx) > 0.01 || Math.abs(jit.dy) > 0.01)
})

test('K3：particleField 轨校验 —— 合法放行 / count 超闸 / 枚举非法各自拒收', () => {
  const mk = (tracks) => ({
    id: 'k3',
    meta: { title: 'k3', width: 640, height: 360, fps: 30, durationInFrames: 60 },
    tracks,
  })
  const ok = validateManifest(mk([{
    id: 'pf', type: 'particleField', count: 40, distribution: 'cluster', motion: 'breath',
    startFrame: 0, durationInFrames: 60, box: { x: 50, y: 66, w: 30, h: 14 },
  }]))
  assert.equal(ok.ok, true, ok.errors?.join('；'))
  const bad = validateManifest(mk([
    { id: 'pf1', type: 'particleField', count: 500, startFrame: 0, durationInFrames: 60 },
    { id: 'pf2', type: 'particleField', count: 10, distribution: 'grid', startFrame: 0, durationInFrames: 60 },
    { id: 'pf3', type: 'particleField', count: 10, motion: 'spin', startFrame: 0, durationInFrames: 60 },
  ]))
  assert.equal(bad.ok, false)
  assert.ok((bad.errors ?? []).some((e) => e.includes('count 必须是')), 'count 超闸应有独立报错')
  assert.ok((bad.errors ?? []).some((e) => e.includes('distribution 非法')))
  assert.ok((bad.errors ?? []).some((e) => e.includes('motion 非法')))
})

// ── P2 · figure ──

test('P2：figure 摆角正弦 —— 错相位两轨同帧不同角、周期循环', () => {
  const a = figureSwingDeg(-14, 14, 10, 30, 1.8, 0)
  const b = figureSwingDeg(-14, 14, 10, 30, 1.8, 0.6)
  assert.notEqual(a, b)
  assert.ok(Math.abs(figureSwingDeg(-14, 14, 0, 30, 1.8, 0) - figureSwingDeg(-14, 14, 54, 30, 1.8, 0)) < 1e-9)
  assert.ok(a >= -14 && a <= 14)
})

test('P2：figure 折线拉行 —— 段间插值、末段停驻、超帧钳制', () => {
  const keys = [[0, 0], [0.5, 3], [1, 6]]
  const px = (pct) => pct * 1920 / 100
  assert.ok(Math.abs(figureHaulXPx(keys, 0, 300, 1920) - px(0)) < 1e-9)
  assert.ok(Math.abs(figureHaulXPx(keys, 150, 300, 1920) - px(3)) < 1e-9)
  assert.ok(Math.abs(figureHaulXPx(keys, 300, 300, 1920) - px(6)) < 1e-9)
  assert.ok(Math.abs(figureHaulXPx(keys, 400, 300, 1920) - px(6)) < 1e-9)
})

test('P2：figure 轨校验 —— 合法放行 / swingAmp 越界 / haul 折线非法各自拒收', () => {
  const mk = (tracks) => ({
    id: 'p2',
    meta: { title: 'p2', width: 640, height: 360, fps: 30, durationInFrames: 300 },
    tracks,
  })
  const ok = validateManifest(mk([{
    id: 'fig', type: 'figure', pose: 'walk', swingAmp: 14, periodSec: 1.8, phaseDelay: 0.3,
    haul: [[0, 0], [0.5, 3], [1, 6]],
    startFrame: 0, durationInFrames: 300, box: { x: 40, y: 44, w: 8, h: 18 },
  }]))
  assert.equal(ok.ok, true, ok.errors?.join('；'))
  const bad = validateManifest(mk([
    { id: 'f1', type: 'figure', swingAmp: 60, startFrame: 0, durationInFrames: 300 },
    { id: 'f2', type: 'figure', haul: [[0.5, 0]], startFrame: 0, durationInFrames: 300 },
    { id: 'f3', type: 'figure', pose: 'run', startFrame: 0, durationInFrames: 300 },
  ]))
  assert.equal(bad.ok, false)
  assert.ok((bad.errors ?? []).some((e) => e.includes('swingAmp')))
  assert.ok((bad.errors ?? []).some((e) => e.includes('haul')))
  assert.ok((bad.errors ?? []).some((e) => e.includes('pose 非法') || e.includes('pose')))
})

// ── P3 · ML-01 信息图分区豁免 ──

const motionTrack = (id, box) => ({
  id, type: 'shape', shape: 'rect', color: '#4f9cf9',
  startFrame: 0, durationInFrames: 120, box,
  animate: { from: { opacity: 0 }, to: { opacity: 1 }, durationInFrames: 30 },
})

test('P3：ML-01 信息图分区豁免 —— 同帧齐动但 box 互不重叠不再提示', () => {
  const manifest = {
    id: 'p3a',
    meta: { title: 'p3a', width: 640, height: 360, fps: 30, durationInFrames: 120 },
    tracks: [
      motionTrack('a', { x: 15, y: 50, w: 25, h: 60 }),
      motionTrack('b', { x: 45, y: 50, w: 25, h: 60 }),
      motionTrack('c', { x: 75, y: 50, w: 25, h: 60 }),
      motionTrack('d', { x: 95, y: 50, w: 10, h: 30 }),
    ],
  }
  const issues = lintMotion(manifest).filter((issue) => issue.code === 'ML-01')
  assert.deepEqual(issues, [], '分区布局的同帧齐动不该再报 ML-01')
})

test('P3：ML-01 反向变异 —— 同帧且 box 重叠仍提示；无 box 的轨不豁免', () => {
  const overlapping = {
    id: 'p3b',
    meta: { title: 'p3b', width: 640, height: 360, fps: 30, durationInFrames: 120 },
    tracks: [
      motionTrack('a', { x: 30, y: 50, w: 40, h: 60 }),
      motionTrack('b', { x: 40, y: 50, w: 40, h: 60 }),
      motionTrack('c', { x: 35, y: 50, w: 40, h: 60 }),
    ],
  }
  assert.equal(lintMotion(overlapping).some((issue) => issue.code === 'ML-01'), true)
  const unboxed = {
    id: 'p3c',
    meta: { title: 'p3c', width: 640, height: 360, fps: 30, durationInFrames: 120 },
    tracks: [
      motionTrack('a', { x: 15, y: 50, w: 25, h: 60 }),
      motionTrack('b', { x: 45, y: 50, w: 25, h: 60 }),
      motionTrack('c', { x: 75, y: 50, w: 25, h: 60 }),
      { id: 'd', type: 'chart', variant: 'bars', labels: ['x'], values: [1],
        startFrame: 0, durationInFrames: 120, animate: { from: { opacity: 0 }, to: { opacity: 1 }, durationInFrames: 30 } },
    ],
  }
  assert.equal(lintMotion(unboxed).some((issue) => issue.code === 'ML-01'), true, '无 box 的轨（chart）不豁免')
})
