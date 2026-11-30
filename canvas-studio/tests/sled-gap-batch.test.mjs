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
