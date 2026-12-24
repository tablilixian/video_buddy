/**
 * OutputSpec 单一事实源测试：创建页选择的画幅/清晰度必须映射为唯一成片尺寸。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

const {
  resolveOutputSpec,
  describeOutputSpec,
  DEFAULT_OUTPUT_FPS,
  DEFAULT_OUTPUT_ASPECT_RATIO,
} = await import('../lib/output-spec.js')
const { DEFAULT_VIDEO_RESOLUTION_ID } = await import('../lib/resolution-tiers.js')

test('OutputSpec 默认：16:9 · 1080P ⇒ 1920×1088 @30fps', () => {
  const spec = resolveOutputSpec()
  assert.equal(spec.aspectRatio, DEFAULT_OUTPUT_ASPECT_RATIO)
  assert.equal(spec.resolution, DEFAULT_VIDEO_RESOLUTION_ID)
  assert.equal(spec.width, 1920)
  assert.equal(spec.height, 1088)
  assert.equal(spec.fps, DEFAULT_OUTPUT_FPS)
  assert.equal(describeOutputSpec(spec), '16:9 · 1080P ⇒ 1920×1088 @30fps')
})

test('OutputSpec 按项目预置解析：480P/720P/1080P × 16:9/9:16 与 H3 档位真值一致', () => {
  assert.deepEqual(
    ['480p', '720p', '1080p'].map((resolution) => {
      const spec = resolveOutputSpec({ aspectRatio: '16:9', resolution })
      return [spec.width, spec.height]
    }),
    [[864, 480], [1376, 768], [1920, 1088]],
  )
  assert.deepEqual(
    ['480p', '720p', '1080p'].map((resolution) => {
      const spec = resolveOutputSpec({ aspectRatio: '9:16', resolution })
      return [spec.width, spec.height]
    }),
    [[480, 864], [768, 1376], [1088, 1920]],
  )
})

test('OutputSpec 优先级：项目预置 > 设置页默认 > 视频出厂 1080P', () => {
  const planWins = resolveOutputSpec({
    aspectRatio: '16:9',
    resolution: '480p',
    settingResolution: '720p',
  })
  assert.equal(planWins.resolution, '480p')
  assert.equal(planWins.width, 864)

  const settingWins = resolveOutputSpec({ aspectRatio: '16:9', settingResolution: '720p' })
  assert.equal(settingWins.resolution, '720p')

  const fallback = resolveOutputSpec({ aspectRatio: '16:9', settingResolution: '4k' })
  assert.equal(fallback.resolution, '1080p')
})

test('OutputSpec 画幅兼容：plan 缺画幅时用画布反推，非法值回落 16:9', () => {
  const portrait = resolveOutputSpec({ canvasAspect: '9:16', resolution: '480p' })
  assert.equal(portrait.aspectRatio, '9:16')
  assert.equal(portrait.width, 480)
  assert.equal(portrait.height, 864)

  const invalid = resolveOutputSpec({ aspectRatio: '4:3', resolution: '480p' })
  assert.equal(invalid.aspectRatio, '16:9')
})
