/**
 * CV-500 批 C2（2026-12-03）· **混编帧率硬边界**（需求文档 §2.3：同 fps / 同画幅 / 硬切）。
 *
 * 旧 `compose_video` 把 TARGET_FPS 写死 25 且不暴露参数 ⇒ 30fps 的 HTML 镜 / Remotion 镜
 * 被静默重采样（帧数变、运动节奏慢 1/6），回执里一个字都没有。判据：
 *   ① 各段 fps 一致 ⇒ 用真值（零重采样）；
 *   ② 不一致且**没有显式 fps** ⇒ 拒收并点名哪段几 fps（宿主不替人猜）；
 *   ③ 不一致但**显式给了 fps** ⇒ 放行，回执必须写清「源 → 目标（重采样）」；
 *   ④ 目标画幅取项目意图卡，不取首段（首段 4K 时否则整片被拉到 4K）。
 *
 * 反向变异靶：把 ② 的分支改成「取首段 fps 放行」⇒ ② 红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib')
const { judgeComposeMedia } = await import(join(LIB, 'compose-media-guard.js'))

const clip = (id, fps, width = 1920, height = 1080) => ({ id, fps, width, height })

test('C2 ①：各段同为 30fps ⇒ 目标 30（零重采样），回执写明源→目标', () => {
  const verdict = judgeComposeMedia([clip('a', 30), clip('b', 30), clip('c', 30)])
  assert.equal(verdict.ok, true)
  assert.equal(verdict.fps, 30)
  assert.equal(verdict.resampled, false)
  assert.match(verdict.note, /30fps.*30fps/u)
  assert.match(verdict.note, /无重采样/u)
})

test('C2 ②：30fps 与 25fps 混在一起且没给 fps ⇒ 拒收并点名（这是 §2.3 的直接违反）', () => {
  const verdict = judgeComposeMedia([clip('shot-01', 30), clip('comp-9', 25)])
  assert.equal(verdict.ok, false, '帧率不一致必须拒收，不许静默重采样')
  assert.match(String(verdict.reason), /第 1 段 shot-01=30fps/u)
  assert.match(String(verdict.reason), /第 2 段 comp-9=25fps/u)
  // 修法必须可执行：要么重渲对齐，要么显式传 fps。
  assert.match(String(verdict.reason), /compose_video\(\{ fps/u)
})

test('C2 ③：显式给 fps ⇒ 放行，但回执必须暴露重采样', () => {
  const verdict = judgeComposeMedia([clip('a', 30), clip('b', 25)], { fps: 30 })
  assert.equal(verdict.ok, true)
  assert.equal(verdict.fps, 30)
  assert.equal(verdict.resampled, true)
  assert.match(verdict.note, /源 30fps \/ 25fps → 目标 30fps/u)
  assert.match(verdict.note, /重采样/u)
})

test('C2 ③b：29.97 与 30000/1001 是同一件事，不许判成不一致', () => {
  const verdict = judgeComposeMedia([clip('a', 29.97), clip('b', 29.97)])
  assert.equal(verdict.ok, true)
  assert.equal(verdict.resampled, false)
})

test('C2 ④：目标画幅取项目意图卡（1920×1080），不取首段 4K', () => {
  const verdict = judgeComposeMedia([clip('a', 30, 3840, 2160), clip('b', 30, 3840, 2160)], {
    target: { width: 1920, height: 1080 },
  })
  assert.equal(verdict.ok, true)
  assert.equal(verdict.width, 1920)
  assert.equal(verdict.height, 1080)
  // 没有项目画幅时才回退首段（旧行为）。
  const fallback = judgeComposeMedia([clip('a', 30, 3840, 2160)])
  assert.equal(fallback.width, 3840)
})

test('C2 ⑤：探不到 fps 不据此拒收，但要如实说「未探到」（按兜底帧率出片）', () => {
  const verdict = judgeComposeMedia([{ id: 'a' }, { id: 'b' }], { fallbackFps: 25 })
  assert.equal(verdict.ok, true)
  assert.equal(verdict.fps, 25)
  assert.match(verdict.note, /未探到/u)
})
