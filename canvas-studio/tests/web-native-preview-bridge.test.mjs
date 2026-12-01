/**
 * T-27 预览协议层判据（CV-500）。
 *
 * 两条 UI 判据（SSIM ≥0.999 / 拖动 p95 ≤100ms）只能在真机上量，这里钉的是它们**成立的
 * 前提**：预览与成片走同一个 seek 协议、帧号同一套时钟、拖动条不越界、消息按 shotId 认来源。
 * 这四条错一条，真机上量出来的数就没有意义（比如协议不同时，预览第 N 帧压根不是成片第 N 帧）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib/web-native')

const {
  previewUrlOf, clampFrame, frameFromSlider, sliderFromFrame, nextFrame,
  playbackIntervalMs, previewSeekRequest, acceptPreviewInbound, PREVIEW_TARGET_ORIGIN, PREVIEW_SANDBOX,
} = await import(join(LIB, 'preview-bridge.js'))
const { SEEK_MESSAGE } = await import(join(LIB, 'render-seek.js'))

const ORIGIN = 'http://127.0.0.1:43120'
const CANVAS = { width: 1920, height: 1080 }

test('T-27 预览地址：走 shell 路由（与渲染窗口同一个页面）+ 画幅来自调用方', () => {
  const url = previewUrlOf({ origin: ORIGIN, projectId: 'p1', shotId: 'shot-03', canvas: CANVAS })
  assert.equal(url, 'http://127.0.0.1:43120/canvas-studio/web-native-shell/p1/shot-03?w=1920&h=1080')
  // 非法段/画幅/非回环 origin 一律拒（这串会拼进 URL，不许夹带路径）。
  assert.throws(() => previewUrlOf({ origin: ORIGIN, projectId: 'p1', shotId: '../etc', canvas: CANVAS }), /非法/u)
  assert.throws(() => previewUrlOf({ origin: ORIGIN, projectId: 'p1', shotId: 's1', canvas: { width: 0, height: 1080 } }), /画幅/u)
  assert.throws(() => previewUrlOf({ origin: 'https://evil.example.com', projectId: 'p1', shotId: 's1', canvas: CANVAS }), /回环/u)
})

test('T-27 帧算术：拖动条 0–1000 ↔ 帧号，两端都不越界', () => {
  assert.equal(frameFromSlider(0, 900), 0)
  assert.equal(frameFromSlider(1000, 900), 899, '最大刻度落在末帧（不是 900 —— 帧号从 0 起）')
  assert.equal(frameFromSlider(500, 900), 450)
  assert.equal(frameFromSlider(9999, 900), 899, '越界刻度钳住')
  assert.equal(frameFromSlider(-5, 900), 0)
  assert.equal(sliderFromFrame(0, 900), 0)
  assert.equal(sliderFromFrame(899, 900), 1000)
  assert.equal(clampFrame(-3, 900), 0)
  assert.equal(clampFrame(5000, 900), 899)
  // 往返一致（拖动条 → 帧 → 拖动条）：允许 1 个刻度的量化误差。
  for (const value of [0, 1, 250, 500, 750, 999, 1000]) {
    const back = sliderFromFrame(frameFromSlider(value, 900), 900)
    assert.ok(Math.abs(back - value) <= 1, `刻度 ${String(value)} 往返漂移到 ${String(back)}`)
  }
})

test('T-27 播放：按帧推进、末帧回 0（循环看），节拍跟随帧率', () => {
  assert.equal(nextFrame(0, 900), 1)
  assert.equal(nextFrame(898, 900), 899)
  assert.equal(nextFrame(899, 900), 0, '末帧之后回 0，不是停在末帧')
  assert.equal(playbackIntervalMs(30), 33)
  assert.equal(playbackIntervalMs(60), 17)
  assert.equal(playbackIntervalMs(0), 33, '帧率非法时退回 30fps 节拍，不许返回 NaN')
  assert.ok(playbackIntervalMs(1000) >= 16, '再高的帧率也要钳住，否则一帧发一条消息把主线程打满')
})

test('T-27 协议：预览发的是渲染窗口那一条 seek（同帧号时钟），且 warmup 恒 false', () => {
  const request = previewSeekRequest('shot-03', 450, 30, 900)
  assert.equal(request.type, SEEK_MESSAGE.seek, '必须是 wn:seek —— 另发明一套协议会让预览与成片分叉')
  assert.equal(request.shotId, 'shot-03')
  assert.equal(request.frame, 450)
  assert.equal(request.timeMs, 15000, '第 450 帧 @30fps = 15.000s')
  assert.equal(request.warmup, false, 'warmup 只在渲染首帧做（逐帧做会让单帧成本 ×12，见 D-13）')
  // 越界帧号在发出去之前就钳住
  assert.equal(previewSeekRequest('shot-03', 5000, 30, 900).frame, 899)
})

test('T-27 消息归属：只认 shotId 对得上的 ack/ready；origin 校验不了（opaque 下恒 null）', () => {
  assert.equal(acceptPreviewInbound({ type: SEEK_MESSAGE.ack, shotId: 'shot-03' }, 'shot-03'), 'ack')
  assert.equal(acceptPreviewInbound({ type: SEEK_MESSAGE.ready, shotId: 'shot-03' }, 'shot-03'), 'ready')
  assert.equal(acceptPreviewInbound({ type: SEEK_MESSAGE.ack, shotId: 'shot-04' }, 'shot-03'), null, '别的镜的消息必须丢')
  assert.equal(acceptPreviewInbound({ type: SEEK_MESSAGE.seek, shotId: 'shot-03' }, 'shot-03'), null, 'seek 是我们发出去的，不该被当回执')
  assert.equal(acceptPreviewInbound(null, 'shot-03'), null)
  assert.equal(acceptPreviewInbound('wn:ack', 'shot-03'), null, '字符串消息不是本协议')
  // 常量口径：两条硬约束写在常量里，改的人会看见注释。
  assert.equal(PREVIEW_TARGET_ORIGIN, '*')
  assert.equal(PREVIEW_SANDBOX, 'allow-scripts')
  assert.doesNotMatch(PREVIEW_SANDBOX, /allow-same-origin/u, 'H2 红线：给了 allow-same-origin 镜页就能反打同源写接口')
})
