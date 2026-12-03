/**
 * CV-500 批 D2（2026-12-03）· **draft 档在 Retina 上的几何判据**。
 *
 * 真机 draft 档首次必失败：`planWindowForTier(C)` 的期望截图尺寸写的是**画幅**，
 * 而 `capturePage()` 返的是**物理像素** —— DPR 2 的屏上窗口 1920 DIP 截出来就是 3840，
 * 几何判据判 fail，draft 一次都跑不成。修法两半，缺一不可：
 *   ① 期望值 = 画幅 × DPR（真实几何）；
 *   ② 编码阶段 `scale` 回画幅（产物必须还是 1080p，否则「draft 出片」变成 4K 巨文件）。
 *
 * 反向变异靶：期望值改回画幅 ⇒ ① 红（Retina probe 判 fail）；`scaleTo` 不传给 ffmpeg ⇒ ② 红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib')
const { planWindowForTier, judgeGeometry } = await import(join(LIB, 'web-native', 'render-host.js'))
const { encodeArgs, outputSizeOf } = await import(join(LIB, 'web-native', 'encode.js'))

const CANVAS = { width: 1920, height: 1080 }

test('D2 ①：C 档（draft）在 DPR2 上期望截帧 = 画幅 × DPR，几何判据必须通过', () => {
  const plan = planWindowForTier(CANVAS, 2, 'C-1080p')
  assert.equal(plan.windowWidth, 1920, '窗口仍是画幅 DIP')
  assert.equal(plan.zoomFactor, 1)
  assert.equal(plan.expectedWidth, 3840, 'Retina 截帧是物理像素 = 画幅 × DPR')
  assert.equal(plan.expectedHeight, 2160)

  const verdict = judgeGeometry(
    { innerWidth: 1920, innerHeight: 1080, dpr: 2, captureWidth: 3840, captureHeight: 2160 },
    plan,
  )
  assert.equal(verdict.kind, 'ok', `Retina 上 draft 必须判通过，实得 ${verdict.kind}：${verdict.detail}`)
  assert.match(verdict.detail, /缩放回 1920×1080/u, '回执要说清「2× 截帧后缩回 1080」')
})

test('D2 ①b：1x 屏 C 档期望仍是画幅（零缩放），几何判据同样通过', () => {
  const plan = planWindowForTier(CANVAS, 1, 'C-1080p')
  assert.equal(plan.expectedWidth, 1920)
  const verdict = judgeGeometry(
    { innerWidth: 1920, innerHeight: 1080, dpr: 1, captureWidth: 1920, captureHeight: 1080 },
    plan,
  )
  assert.equal(verdict.kind, 'ok')
})

test('D2 ②：编码阶段按画幅缩放（产物是 1080p，不是 2× 巨文件）', () => {
  const finalSize = outputSizeOf('C-1080p', CANVAS)
  assert.deepEqual(finalSize, { width: 1920, height: 1080 }, 'C 档产物尺寸 = 画幅（唯一换算点）')

  const scaled = encodeArgs({ outputPath: '/tmp/o.mp4', width: 3840, height: 2160, fps: 30, scaleTo: finalSize })
  const vfIndex = scaled.indexOf('-vf')
  assert.ok(vfIndex > -1, '缩放过就必须带 -vf')
  assert.equal(scaled[vfIndex + 1], 'scale=1920:1080:flags=lanczos')
  // 输入尺寸仍是截帧尺寸（pipe 里的原始帧不会被偷偷当成 1080p）。
  assert.equal(scaled[scaled.indexOf('-s') + 1], '3840x2160')

  const plain = encodeArgs({ outputPath: '/tmp/o.mp4', width: 3840, height: 2160, fps: 30 })
  assert.equal(plain.includes('-vf'), false, 'A 档 2× 直出不许出现缩放（多一次滤镜就是一次重采样）')
})
