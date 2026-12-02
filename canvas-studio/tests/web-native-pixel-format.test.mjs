/**
 * T-29 像素格式判据（CV-500）：BGRA → I420 纯函数。
 *
 * D-24 实测推翻 worker 方案后，预转 yuv 成了 encode 主链的一部分。这里钉住的是
 * 「预转出来的字节真的是 ffmpeg 能吃的 I420」——通道搞反（RGBA/BGRA）或平面排错，
 * 真机上表现为片子偏色但帧数时长全对，是最容易漏过去的一类缺陷。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'
const { resolveFfmpegPath } = await import(join(dirname(fileURLToPath(import.meta.url)), '../lib/ffmpeg-run.js'))
const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib/web-native')
const { bgraToI420, i420BytesOf } = await import(join(LIB, 'pixel-format.js'))

/** 造纯色 BGRA（B,G,R,A 顺序）。 */
function solid(width, height, b, g, r) {
  const out = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4] = b
    out[i * 4 + 1] = g
    out[i * 4 + 2] = r
    out[i * 4 + 3] = 255
  }
  return out
}

test('T-29 尺寸：I420 = Y + U/4 + V/4，奇数画幅直接拒', () => {
  assert.equal(i420BytesOf(1920, 1080), 1920 * 1080 * 3 / 2)
  assert.equal(i420BytesOf(64, 36), 64 * 36 * 3 / 2)
  assert.throws(() => bgraToI420(solid(64, 36, 0, 0, 0), 64, 35), /偶数/u)
  assert.throws(() => bgraToI420(solid(64, 36, 0, 0, 0), 64, 36, new Uint8Array(i420BytesOf(64, 36) - 1)), /尺寸不符/u)
})

test('T-29 通道顺序：纯红的 Y/U/V 落在正确平面（RGBA 搞反立刻变蓝）', () => {
  const yuv = bgraToI420(solid(4, 4, 0, 0, 255), 4, 4)
  const ySize = 16
  // BT.601 全范围近似：Y = (66R + 128) >> 8 + 16 ≈ 81；U < 128、V > 128 表示偏红。
  assert.ok(yuv[0] > 70 && yuv[0] < 90, `纯红 Y 应约 81，实际 ${String(yuv[0])}`)
  assert.ok(yuv[ySize] < 128, `纯红 U 应低于中性 128，实际 ${String(yuv[ySize])}`)
  assert.ok(yuv[ySize + 4] > 128, `纯红 V 应高于中性 128，实际 ${String(yuv[ySize + 4])}`)
  // 纯蓝的 U/V 方向必须相反 —— 只测红色挡不住 B/R 同时对调。
  const blue = bgraToI420(solid(4, 4, 255, 0, 0), 4, 4)
  assert.ok(blue[ySize] > 128, '纯蓝 U 应高于中性')
  assert.ok(blue[ySize + 4] < 128, '纯蓝 V 应低于中性')
})

test('T-29 scratch 复用：返回同一个缓冲，逐帧编码不产生 33MB 垃圾', () => {
  const scratch = new Uint8Array(i420BytesOf(64, 36))
  const first = bgraToI420(solid(64, 36, 10, 20, 30), 64, 36, scratch)
  const second = bgraToI420(solid(64, 36, 40, 50, 60), 64, 36, scratch)
  assert.equal(first, scratch)
  assert.equal(second, scratch)
  assert.notEqual(first[0], undefined)
  assert.throws(() => bgraToI420(solid(64, 36, 1, 2, 3), 64, 36, scratch.subarray(1)), /尺寸不符/u)
})

test('T-29 真 ffmpeg 对账：Y 平面逐字节一致，色度平均差 ≤8/256', () => {
  const width = 128
  const height = 72
  const input = Buffer.alloc(width * height * 4)
  // 带横纹 + 左右异色：纯色块会让色度抽样错误完全看不出来。
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4
      const left = x < width / 2
      input[at] = left ? 40 : 200
      input[at + 1] = y % 6 === 0 ? 255 : 30
      input[at + 2] = left ? 220 : 40
      input[at + 3] = 255
    }
  }
  const mine = bgraToI420(input, width, height)
  const theirs = execFileSync(resolveFfmpegPath(), [
    '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${String(width)}x${String(height)}`,
    '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', 'pipe:1',
  ], { input, maxBuffer: 8_000_000 })
  assert.equal(theirs.length, mine.length)
  const ySize = width * height
  const cSize = ySize / 4
  let yDiff = 0
  for (let i = 0; i < ySize; i += 1) if (mine[i] !== theirs[i]) yDiff += 1
  assert.equal(yDiff, 0, '亮度必须逐字节一致 —— 亮度错就是色彩矩阵或通道搞反了')
  for (const [label, start] of [['U', ySize], ['V', ySize + cSize]]) {
    let sum = 0
    let max = 0
    for (let i = start; i < start + cSize; i += 1) {
      const delta = Math.abs(mine[i] - theirs[i])
      sum += delta
      max = Math.max(max, delta)
    }
    assert.ok(sum / cSize <= 8, `${label} 平均差 ${String(sum / cSize)}/256 超阈值（整数 BT.601 近似的合法上界）`)
    assert.ok(max <= 12, `${label} 单点最大差 ${String(max)} 超阈值`)
  }
})
