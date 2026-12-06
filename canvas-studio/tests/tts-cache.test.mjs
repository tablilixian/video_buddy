/**
 * CV-502 · E：`tts-cache.ts` 的落盘往返与坏缓存判据。
 *
 * 缓存只存真值句柄，不存音频二进制；写坏一个字段就只能当 miss，
 * 绝不能拿半截缓存冒充「这段已经配过了」。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  TTS_CACHE_VERSION,
  isUsableCacheEntry,
  readNarrationCache,
  writeNarrationCache,
} from '../lib/tts-cache.js'

function memoryFs(initial = new Map()) {
  const files = new Map(initial)
  return {
    files,
    async mkdir() {},
    async read(path, encoding) {
      assert.equal(encoding, 'utf8')
      const content = files.get(path)
      if (content === undefined) throw new Error(`ENOENT ${path}`)
      return content
    },
    async write(path, content, encoding) {
      assert.equal(encoding, 'utf8')
      files.set(path, content)
    },
  }
}

const entry = {
  nodeId: 'aud_7',
  url: '/canvas-studio/assets/p1/aud_7.mp3',
  filename: 'voxcpm_7.mp3',
  duration: 3.25,
  text: '日晷的影子为什么跟着太阳走',
  warnings: ['语速被夹到 0.5'],
}

test('CV-502 E 缓存落盘往返：版本/key/时间戳随真值一起写，读回一字不差', async () => {
  const fs = memoryFs()
  const key = 'a'.repeat(64)
  await writeNarrationCache('/proj', key, entry, {
    now: () => 1700000000000,
    mkdir: fs.mkdir,
    write: fs.write,
  })

  const path = '/proj/build/tts-cache/' + key + '.json'
  const saved = JSON.parse(fs.files.get(path))
  assert.equal(saved.version, TTS_CACHE_VERSION)
  assert.equal(saved.key, key)
  assert.equal(saved.createdAt, 1700000000000)
  assert.deepEqual(saved.warnings, entry.warnings)

  const loaded = await readNarrationCache('/proj', key, fs.read)
  assert.ok(loaded)
  const { version: _version, key: _key, createdAt: _createdAt, ...truth } = loaded
  assert.deepEqual(truth, entry)
})

test('CV-502 E 坏缓存一律 miss：版本不符 / key 对不上 / 缺真值字段', async () => {
  const key = 'b'.repeat(64)
  assert.equal(isUsableCacheEntry({ ...entry, version: TTS_CACHE_VERSION + 1, key }, key), false)
  assert.equal(isUsableCacheEntry({ ...entry, version: TTS_CACHE_VERSION, key: 'c'.repeat(64) }, key), false)
  assert.equal(isUsableCacheEntry({ ...entry, version: TTS_CACHE_VERSION, key, duration: Number.NaN }, key), false)
  assert.equal(isUsableCacheEntry({ ...entry, version: TTS_CACHE_VERSION, key, nodeId: '' }, key), false)

  const fs = memoryFs(new Map([
    ['/proj/build/tts-cache/' + key + '.json', '{ not json'],
  ]))
  assert.equal(await readNarrationCache('/proj', key, fs.read), undefined)
  assert.equal(await readNarrationCache('/proj', 'd'.repeat(64), fs.read), undefined, '文件不存在 = miss')
})
