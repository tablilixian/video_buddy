/**
 * CV-508 档位归一 契约测试：三档判定 + 固定尺寸表 + 自愈判据 + 旧语义冻结。
 *
 * 需求①：画布上的图片/视频按 16:9 / 1:1 / 9:16 三档展示，其余比例向最近档靠近，
 * 比例不对的区域黑填充；节点大小给固定值（100% 视图下能看清关键信息）。
 *
 * 四组断言：
 * 1. **档位判定** —— 几何中点 0.75 / 4/3 切分，边界归属（4:3 → 横档）；
 * 2. **固定尺寸表** —— 三档等面积、都是 16 的倍数、帧 = 画面 + chrome；
 * 3. **自愈判据** —— `mediaBoxOffTier`：比例对得上不动、偏离才重设；
 * 4. **旧语义冻结** —— `legacyNaturalFrameSizeOf` 与 v6 的自然像素规则逐字节一致
 *    （两处历史判据靠它认出「旧规则写出来的框」，认错就是漏修 + 误伤）。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ASPECT_TIER_BOUNDARY_HIGH,
  ASPECT_TIER_BOUNDARY_LOW,
  ASPECT_TIER_MEDIA_BOX,
  ASPECT_TIER_RATIO,
  DEFAULT_MEDIA_BOX,
  MIN_SHORT_SIDE,
  NODE_CHROME_HEIGHT,
  aspectTierOf,
  legacyNaturalFrameSizeOf,
  mediaBoxOffTier,
  tierFrameSizeOf,
  tierMediaBoxOf,
  tierRatioOf,
} from '../lib/canvas-aspect.js'

// ---------------------------------------------------------------------------
// 1. 档位判定
// ---------------------------------------------------------------------------

test('aspectTierOf：常见比例落档表（2026-12-09 拍板：4:3 归横档、3:4 归方形）', () => {
  const cases = [
    ['9:16', 1080, 1920, 'portrait'],
    ['3:4', 1200, 1600, 'square'],
    ['2:3', 1200, 1800, 'portrait'],
    ['4:3', 1600, 1200, 'landscape'],
    ['3:2', 1500, 1000, 'landscape'],
    ['16:10', 1920, 1200, 'landscape'],
    ['16:9', 1920, 1080, 'landscape'],
    ['21:9', 2560, 1080, 'landscape'],
    ['1:1', 1024, 1024, 'square'],
  ]
  for (const [label, width, height, expected] of cases) {
    assert.equal(aspectTierOf({ width, height }), expected, `${label} 应落 ${expected} 档`)
  }
})

test('aspectTierOf：阈值是几何中点（0.75 / 4/3），边界归属已钉死', () => {
  assert.equal(ASPECT_TIER_BOUNDARY_LOW, 0.75, '1:1 与 9:16 的几何中点')
  assert.equal(ASPECT_TIER_BOUNDARY_HIGH, 4 / 3, '1:1 与 16:9 的几何中点')
  // 下边界：正好 0.75 归方形（严格小于才是竖档）
  assert.equal(aspectTierOf({ width: 750, height: 1000 }), 'square', 'r = 0.75 归方形')
  assert.equal(aspectTierOf({ width: 749, height: 1000 }), 'portrait', 'r < 0.75 归竖档')
  // 上边界：正好 4/3 归横档（拍板：letterbox 观感）
  assert.equal(aspectTierOf({ width: 1200, height: 900 }), 'landscape', 'r = 4:3 归横档')
  assert.equal(aspectTierOf({ width: 1199, height: 900 }), 'square', 'r < 4:3 归方形')
})

test('aspectTierOf：非法输入按横档（未知比例时的默认占位档）', () => {
  assert.equal(aspectTierOf({ width: 0, height: 0 }), 'landscape')
  assert.equal(aspectTierOf({ width: 100, height: 0 }), 'landscape')
  assert.equal(aspectTierOf({ width: Number.NaN, height: 480 }), 'landscape')
  assert.equal(aspectTierOf({ width: -100, height: 480 }), 'landscape')
})

test('tierRatioOf：三档比例就是 16:9 / 1:1 / 9:16', () => {
  assert.equal(tierRatioOf('landscape'), 16 / 9)
  assert.equal(tierRatioOf('square'), 1)
  assert.equal(tierRatioOf('portrait'), 9 / 16)
  assert.deepEqual(ASPECT_TIER_RATIO, { landscape: 16 / 9, square: 1, portrait: 9 / 16 })
})

// ---------------------------------------------------------------------------
// 2. 固定尺寸表
// ---------------------------------------------------------------------------

test('固定尺寸表：三档等面积（视觉等重），且都是 16 的倍数', () => {
  const areas = ['landscape', 'square', 'portrait'].map(tier => {
    const box = tierMediaBoxOf(tier)
    return box.width * box.height
  })
  assert.equal(areas[0], areas[1], '横档与方档等面积')
  assert.equal(areas[1], areas[2], '方档与竖档等面积')
  assert.equal(areas[0], 331776, '等面积 = 768×432（拍板值）')
  for (const tier of ['landscape', 'square', 'portrait']) {
    const box = tierMediaBoxOf(tier)
    assert.equal(box.width % 16, 0, `${tier} 宽必须是 16 的倍数（与视频编码栅格对齐）`)
    assert.equal(box.height % 16, 0, `${tier} 高必须是 16 的倍数`)
  }
})

test('固定尺寸表：拍板值 768×432 / 576×576 / 432×768（100% 下 1080p 缩略 0.4×）', () => {
  assert.deepEqual(ASPECT_TIER_MEDIA_BOX.landscape, { width: 768, height: 432 })
  assert.deepEqual(ASPECT_TIER_MEDIA_BOX.square, { width: 576, height: 576 })
  assert.deepEqual(ASPECT_TIER_MEDIA_BOX.portrait, { width: 432, height: 768 })
  // 主流素材的线性缩略倍率落在 0.40× ~ 0.5625×（能看清关键信息）
  assert.equal(768 / 1920, 0.4, '1080p → 横档 = 0.40×')
  assert.equal(576 / 1024, 0.5625, '1024² → 方档 = 0.5625×')
  assert.equal(432 / 1080, 0.4, '1080×1920 → 竖档 = 0.40×')
})

test('tierFrameSizeOf：节点框 = 固定媒体区 + chrome', () => {
  assert.deepEqual(tierFrameSizeOf('landscape'), { width: 768, height: 432 + NODE_CHROME_HEIGHT })
  assert.deepEqual(tierFrameSizeOf('square'), { width: 576, height: 576 + NODE_CHROME_HEIGHT })
  assert.deepEqual(tierFrameSizeOf('portrait'), { width: 432, height: 768 + NODE_CHROME_HEIGHT })
})

test('DEFAULT_MEDIA_BOX = 横档固定媒体区（比例未知时的占位档）', () => {
  assert.deepEqual(DEFAULT_MEDIA_BOX, { width: 768, height: 432 })
  assert.deepEqual(DEFAULT_MEDIA_BOX, ASPECT_TIER_MEDIA_BOX.landscape)
})

// ---------------------------------------------------------------------------
// 3. 自愈判据（决定「用户手调过的框会不会被自动规则踩掉」）
// ---------------------------------------------------------------------------

test('mediaBoxOffTier：框比例 = 档位比例 ⇒ 不偏离（用户手调的框不被踩）', () => {
  // 横档框 768×432 + chrome 48 = 768×480
  const landscapeFrame = tierFrameSizeOf('landscape')
  assert.equal(mediaBoxOffTier(landscapeFrame, 'landscape'), false)
  // 同比例但尺寸不同（用户拉大过）⇒ 仍然不偏离（只判比例，不判尺寸）
  assert.equal(mediaBoxOffTier({ width: 960, height: 540 + NODE_CHROME_HEIGHT }, 'landscape'), false)
})

test('mediaBoxOffTier：框比例 ≠ 档位比例（偏差 >5%）⇒ 偏离，要重设', () => {
  // 16:10 的框放在横档（16:9）里：偏差 11% > 5% ⇒ 偏离
  const sixteenByTen = { width: 1600, height: 1000 + NODE_CHROME_HEIGHT }
  assert.equal(mediaBoxOffTier(sixteenByTen, 'landscape'), true)
  // 4:3 的框归横档：偏差 25% ⇒ 偏离
  const fourByThree = { width: 1200, height: 900 + NODE_CHROME_HEIGHT }
  assert.equal(mediaBoxOffTier(fourByThree, 'landscape'), true)
  // 竖框放在横档里 ⇒ 偏离
  assert.equal(mediaBoxOffTier(tierFrameSizeOf('portrait'), 'landscape'), true)
})

test('mediaBoxOffTier：偏差在 5% 容差内不偏离（容差是既有纪律，不许悄悄改小）', () => {
  // 16:9 档框宽 768，高度取 434（比例 1.769，偏差 0.5%）⇒ 不偏离
  assert.equal(mediaBoxOffTier({ width: 768, height: 434 + NODE_CHROME_HEIGHT }, 'landscape'), false)
  // 高度取 455（比例 1.687，偏差 5.1%）⇒ 偏离
  assert.equal(mediaBoxOffTier({ width: 768, height: 455 + NODE_CHROME_HEIGHT }, 'landscape'), true)
})

// ---------------------------------------------------------------------------
// 4. 旧语义冻结：两处历史判据靠它认出「旧规则写出来的框」
// ---------------------------------------------------------------------------

/** v6 的独立实现（照抄当时的 previewSizeOf + frameSizeOf）—— 拿来对照冻结函数。 */
function v6FrameSizeOf(media) {
  if (!Number.isFinite(media.width) || !Number.isFinite(media.height) || media.width <= 0 || media.height <= 0) {
    return { width: 260, height: 180 + NODE_CHROME_HEIGHT }
  }
  const short = Math.min(media.width, media.height)
  if (short < MIN_SHORT_SIDE) {
    const scale = MIN_SHORT_SIDE / short
    return {
      width: Math.round(media.width * scale),
      height: Math.round(media.height * scale) + NODE_CHROME_HEIGHT,
    }
  }
  return { width: media.width, height: media.height + NODE_CHROME_HEIGHT }
}

test('legacyNaturalFrameSizeOf：与 v6 自然像素规则逐字节一致（含短边地板与非法回退）', () => {
  const samples = [
    { width: 1920, height: 1080 },
    { width: 1280, height: 720 },
    { width: 480, height: 864 },
    { width: 1024, height: 1024 },
    { width: 2000, height: 50 },
    { width: 100, height: 2000 },
    { width: 50, height: 2000 },
    { width: 3, height: 400 },
    { width: 0, height: 0 },
    { width: 480, height: 0 },
    { width: Number.NaN, height: 480 },
    { width: -100, height: 480 },
  ]
  for (const media of samples) {
    assert.deepEqual(
      legacyNaturalFrameSizeOf(media),
      v6FrameSizeOf(media),
      `${media.width}×${media.height} 的旧语义必须与 v6 逐字节一致`,
    )
  }
})

test('legacyNaturalFrameSizeOf：新规则不再用它写盘（它只供历史判据）', () => {
  // 新写入走 frameSizeOf（档位固定），旧语义只用来「认出旧框」——
  // 两者对同一素材给出不同的框，正是冻结的意义。
  const media = { width: 1920, height: 1080 }
  assert.notDeepEqual(legacyNaturalFrameSizeOf(media), tierFrameSizeOf('landscape'))
})
