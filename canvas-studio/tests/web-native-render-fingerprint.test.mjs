/**
 * CV-502 · C：`web_render_shot` 源码指纹 / 无变更复用的对账闸。
 *
 * 复用判错的代价是「拿旧画面当新成片」，比多渲一次贵得多，所以反向用例要覆盖
 * 三份源文件各自变更、渲染参数变更、产物丢失、强制重渲与坏缓存五类 fail-open。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearRenderFingerprint, computeRenderFingerprint, judgeRenderReuse, readRenderFingerprint,
  renderFingerprintPath, sourceFingerprintOf, SOURCE_FINGERPRINT_VERSION, writeRenderFingerprint,
} from '../lib/web-native/source-fingerprint.js'

const PARAMS = { shotId: 'shot-01', quality: 'high', fps: 30, shotSeconds: 6, canvas: { width: 1920, height: 1080 } }

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'wn-fingerprint-'))
  const paths = { htmlPath: join(dir, 'index.html'), dataPath: join(dir, 'data.json'), tokensPath: join(dir, 'tokens.css') }
  await writeFile(paths.htmlPath, '<html>body</html>', 'utf8')
  await writeFile(paths.dataPath, '{"x":1}', 'utf8')
  await writeFile(paths.tokensPath, '--wn-color-bg:#000', 'utf8')
  return { dir, paths, outputPath: join(dir, 'shot-01.mp4') }
}

test('C 指纹：三份源文件内容与顺序都进账，改一个就变', async () => {
  const { paths } = await fixture()
  const base = await computeRenderFingerprint(paths, PARAMS)
  assert.ok(base !== null && /^[0-9a-f]{64}$/u.test(base))
  assert.equal(await computeRenderFingerprint(paths, PARAMS), base, '同内容同参数必须稳定')

  for (const file of ['htmlPath', 'dataPath', 'tokensPath']) {
    const original = await readFile(paths[file], 'utf8')
    await writeFile(paths[file], `${original}\n/* changed */`, 'utf8')
    const changed = await computeRenderFingerprint(paths, PARAMS)
    assert.notEqual(changed, base, `改 ${file} 必须换指纹`)
    await writeFile(paths[file], original, 'utf8')
  }
  assert.notEqual(await computeRenderFingerprint(paths, { ...PARAMS, quality: 'draft' }), base)
  assert.notEqual(await computeRenderFingerprint(paths, { ...PARAMS, fps: 25 }), base)
  assert.notEqual(await computeRenderFingerprint(paths, { ...PARAMS, shotSeconds: 7 }), base)
  assert.notEqual(await computeRenderFingerprint(paths, { ...PARAMS, canvas: { width: 1080, height: 1920 } }), base)
  assert.notEqual(sourceFingerprintOf([{ name: 'a', content: '1' }, { name: 'b', content: '2' }]),
    sourceFingerprintOf([{ name: 'b', content: '2' }, { name: 'a', content: '1' }]), '顺序参与指纹')
})

test('C 指纹：data.json 缺失与空对象不是同一份（静态镜不许误命中带数据的稿）', async () => {
  const { paths } = await fixture()
  const withData = await computeRenderFingerprint(paths, PARAMS)
  await rm(paths.dataPath)
  const missing = await computeRenderFingerprint(paths, PARAMS)
  assert.notEqual(missing, withData)
  await writeFile(paths.dataPath, '{}', 'utf8')
  assert.notEqual(await computeRenderFingerprint(paths, PARAMS), missing)
})

test('C 复用判据：未变 + 产物在才复用；缺产物 / 坏指纹 / 强渲都 fail open 到重渲', async () => {
  const same = { fingerprint: 'abc', previous: 'abc', outputExists: true, force: false }
  assert.equal(judgeRenderReuse(same).reuse, true)
  assert.match(judgeRenderReuse(same).note, /源码未变/u)
  assert.match(judgeRenderReuse(same).note, /force:true/u)
  assert.equal(judgeRenderReuse({ ...same, previous: 'def' }).reuse, false, '改过源码必须重渲')
  assert.equal(judgeRenderReuse({ ...same, outputExists: false }).reuse, false, '盘上没有 mp4 不许复用')
  assert.equal(judgeRenderReuse({ ...same, previous: undefined }).reuse, false)
  assert.equal(judgeRenderReuse({ ...same, fingerprint: null }).reuse, false, '指纹算不出来照旧渲')
  assert.equal(judgeRenderReuse({ ...same, force: true }).reuse, false, 'force:true 是显式重渲')
})

test('C sidecar：写读往返、坏数据 / 版本不符当没有、失败清缓存', async () => {
  const { outputPath } = await fixture()
  assert.equal(await readRenderFingerprint(outputPath), undefined)
  await writeRenderFingerprint(outputPath, 'deadbeef', { shotId: 'shot-01', now: () => 1234 })
  assert.equal(await readRenderFingerprint(outputPath), 'deadbeef')

  const file = renderFingerprintPath(outputPath)
  const raw = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(raw.version, SOURCE_FINGERPRINT_VERSION)
  assert.equal(raw.shotId, 'shot-01')

  await writeFile(file, 'not json', 'utf8')
  assert.equal(await readRenderFingerprint(outputPath), undefined, '坏缓存不许命中')
  await writeFile(file, JSON.stringify({ version: SOURCE_FINGERPRINT_VERSION + 1, fingerprint: 'deadbeef' }), 'utf8')
  assert.equal(await readRenderFingerprint(outputPath), undefined, '版本不符不许命中')
  await clearRenderFingerprint(outputPath)
  assert.equal(await readRenderFingerprint(outputPath), undefined)
})
