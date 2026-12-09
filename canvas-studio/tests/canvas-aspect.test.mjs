/**
 * canvas-aspect 画布显示尺寸换算 契约测试（CV-068 → CV-284 自然像素 → **CV-508 档位固定**）。
 *
 * 真实分辨率 → 画布框的唯一事实来源（generate / compose / 上传探测 / 媒体加载
 * 校正统一复用）。CV-508 起规则是**三档比例 + 固定尺寸**：素材按真实宽高比判入
 * 16:9 / 1:1 / 9:16 之一，同档的素材显示框**逐像素相同** —— 这是「防止不同分辨率
 * 的素材摆到同一画布上很乱」的实现点。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewSizeOf, formatMediaDuration, MIN_SHORT_SIDE, DEFAULT_MEDIA_BOX } from '../lib/canvas-aspect.js'

test('previewSizeOf：16:9 横屏 → 横档固定框（768×432）', () => {
  assert.deepEqual(previewSizeOf({ width: 1280, height: 720 }), { width: 768, height: 432 })
})

test('previewSizeOf：9:16 竖屏 → 竖档固定框（432×768）', () => {
  assert.deepEqual(previewSizeOf({ width: 720, height: 1280 }), { width: 432, height: 768 })
})

test('previewSizeOf：1:1 正方形 → 方形固定框（576×576）', () => {
  assert.deepEqual(previewSizeOf({ width: 1024, height: 1024 }), { width: 576, height: 576 })
})

test('previewSizeOf：成片竖屏 480×864 → 竖档固定框（CV-067 主场景）', () => {
  const size = previewSizeOf({ width: 480, height: 864 })
  assert.deepEqual(size, { width: 432, height: 768 })
  // 框比例 = 档位比例（9:16），画面用 contain 居中 + 黑边填充
  assert.equal(size.width / size.height, 432 / 768)
})

test('previewSizeOf：1080p 产物不再按真实像素摆（1920×1080 → 横档 768×432）', () => {
  assert.deepEqual(previewSizeOf({ width: 1920, height: 1080 }), { width: 768, height: 432 })
})

test('previewSizeOf：同档不同分辨率 → **同一个框**（归一的实质）', () => {
  const a = previewSizeOf({ width: 1920, height: 1080 })
  const b = previewSizeOf({ width: 1280, height: 720 })
  const c = previewSizeOf({ width: 3840, height: 2160 })
  assert.deepEqual(a, b)
  assert.deepEqual(b, c, '4K 与 720p 同为 16:9 ⇒ 画布上占位完全相同')
})

test('previewSizeOf：32:9 超宽归横档（不再按真实比例铺一张巨卡）', () => {
  assert.deepEqual(previewSizeOf({ width: 3840, height: 1080 }), { width: 768, height: 432 })
})

test('previewSizeOf：短边地板退役（2000×50 不再等比放大到短边 60）', () => {
  // 档位固定后比例由档位决定，短边地板（旧「压图规则」的妥协）没有存在意义。
  assert.deepEqual(previewSizeOf({ width: 2000, height: 50 }), { width: 768, height: 432 })
  assert.deepEqual(previewSizeOf({ width: 100, height: 2000 }), { width: 432, height: 768 })
})

test('previewSizeOf：非法输入回退 DEFAULT_MEDIA_BOX（横档占位）', () => {
  assert.deepEqual(previewSizeOf({ width: 0, height: 0 }), { ...DEFAULT_MEDIA_BOX })
  assert.deepEqual(previewSizeOf({ width: 480, height: 0 }), { ...DEFAULT_MEDIA_BOX })
  assert.deepEqual(previewSizeOf({ width: 0, height: 480 }), { ...DEFAULT_MEDIA_BOX })
  assert.deepEqual(previewSizeOf({ width: Number.NaN, height: 480 }), { ...DEFAULT_MEDIA_BOX })
  assert.deepEqual(previewSizeOf({ width: -100, height: 480 }), { ...DEFAULT_MEDIA_BOX })
})

test('MIN_SHORT_SIDE 仍导出（resize 下限在用；旧语义冻结函数也依赖它）', () => {
  assert.equal(MIN_SHORT_SIDE, 60)
})

test('formatMediaDuration：角标时长仍是 m:ss（与进度读数 m:ss.cc 是两种用途）', () => {
  assert.equal(formatMediaDuration(0), '0:00')
  assert.equal(formatMediaDuration(65), '1:05')
  assert.equal(formatMediaDuration(undefined), null)
  assert.equal(formatMediaDuration(Number.NaN), null)
  assert.equal(formatMediaDuration(-1), null)
})
