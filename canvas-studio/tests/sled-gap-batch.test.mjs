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
