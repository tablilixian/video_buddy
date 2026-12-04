/**
 * HyperFrames 对标③：参数错时当场给可抄写法（`Fix:` 行）。
 * 覆盖纯函数 + 两处真实产生错误的路径（段名校验 / manifest 素材 URL 校验）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'
import { paramFixHint, withParamFixHint } from '../lib/param-fix-hints.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = join(HERE, '../lib')
const { assertSafeSegment } = await import(join(LIB, 'web-native/workspace.js'))

test('质量档非法 → 给出可抄的档位写法', () => {
  const msg = 'quality 非法（ultra）—— 只允许 draft / standard / high'
  assert.match(paramFixHint(msg) ?? '', /quality: "high"/u)
  assert.match(withParamFixHint(msg), /可抄写法/u)
})

test('段名非法 → 给出可抄的 shotId 写法', () => {
  const msg = 'shotId 非法："a/b"（只允许 [A-Za-z0-9_-]，1–64 字符）'
  assert.match(paramFixHint(msg) ?? '', /shotId: "shot-1"/u)
})

test('素材 URL 非法 → 给出同源 URL 的正确写法', () => {
  const msg = 'audio.bgmUrl 必须是 /canvas-studio/assets/ 同源 URL 或本地绝对路径'
  assert.match(paramFixHint(msg) ?? '', /tts_narration 返回值/u)
})

test('未命中的错误文案逐字不变（不改码、不改其它错误行为）', () => {
  for (const msg of ['分镜卡「3」未找到', 'manifest 缺 generatedBy 标记', '']) {
    assert.equal(paramFixHint(msg), null)
    assert.equal(withParamFixHint(msg), msg)
  }
})

test('接线行为：段名校验抛出的错误里带可抄写法', () => {
  let caught
  try {
    assertSafeSegment('shotId', 'a/b')
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof Error, '非法段名必须被拒')
  assert.match(String(caught.message), /可抄写法.*shotId: "shot-1"/us)
})

test('接线行为：manifest 素材 URL 校验的 errors 里带可抄写法', async () => {
  const { validateManifest } = await import(join(LIB, 'remotion/manifest.js'))
  const result = validateManifest({
    id: 'fix-hint-asset',
    meta: { title: 'fix', width: 1280, height: 720, fps: 30, durationInFrames: 50, lint: 'off' },
    tracks: [],
    audio: { bgmUrl: '@ref[bgm]' },
  })
  assert.equal(result.ok, false)
  assert.ok(
    result.errors.some((line) => /同源 URL/u.test(line) && /可抄写法/u.test(line)),
    `素材 URL 错误必须带可抄写法：${result.errors.join('；')}`,
  )
})
