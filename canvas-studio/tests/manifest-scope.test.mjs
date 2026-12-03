/**
 * CV-500 批 C1（2026-12-03）· **段级渲染不许冒充整片**。
 *
 * 真机 session-9fdc64e6：第三镜「数据版面」被渲成 standard 档，宿主照旧跑交付副作用 ——
 * 16.02s 单镜覆盖 `deliver/final.mp4`、把整片 `build/manifest.json` 冲成单镜、还建了个
 * 「成片」节点。这组判据钉的是**声明驱动**的三条硬边界：
 *   ① `meta.scope=segment` ⇒ manifest 快照落 `build/manifest-segment-<id>.json`，
 *      `build/manifest.json` **字节不变**；
 *   ② `isDeliverableRender` 对 segment 恒 false（交付面判据的单一入口）；
 *   ③ 值域收口：`meta.scope` 只允许 film / segment，拼错即拒收（拼错一次就是覆盖成片）。
 *
 * 反向变异靶：`writeRenderedManifest` 忽略 scope（永远写 build/manifest.json）⇒ ① 红；
 * `isDeliverableRender` 去掉 scope 分支 ⇒ ② 红；删值域校验 ⇒ ③ 红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib')
const { writeRenderedManifest, renderedManifestPath, renderedSegmentManifestPath } = await import(join(LIB, 'rendered-manifest.js'))
const { isDeliverableRender } = await import(join(LIB, 'deliverable.js'))
const { validateManifest } = await import(join(LIB, 'remotion', 'manifest.js'))

const manifestOf = (id, scope) => ({
  id,
  meta: { title: 't', width: 1920, height: 1080, fps: 30, durationInFrames: 90, ...(scope === undefined ? {} : { scope }) },
  tracks: [{
    id: 'bg', type: 'shape', shape: 'gradient', color: '#000',
    box: { x: 50, y: 50, w: 100, h: 100 }, startFrame: 0, durationInFrames: 90, fadeFrames: 0,
  }],
})

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'c1-scope-'))
  mkdirSync(join(dir, 'build'), { recursive: true })
  return dir
}

test('C1 ①：segment 渲染只写 build/manifest-segment-<id>.json，整片事实源字节不变', () => {
  const dir = fixture()
  const film = JSON.stringify(manifestOf('comp-film'), null, 2)
  writeFileSync(renderedManifestPath(dir), film, 'utf8')

  const seg = writeRenderedManifest({ projectDir: dir, manifest: manifestOf('comp-seg-1', 'segment'), scope: 'segment' })
  assert.equal(seg.path, renderedSegmentManifestPath(dir, 'comp-seg-1'))
  assert.ok(existsSync(seg.path), '段快照必须落盘')
  assert.equal(readFileSync(renderedManifestPath(dir), 'utf8'), film, 'build/manifest.json 必须字节不变（它是整片事实源）')
  assert.equal(JSON.parse(readFileSync(seg.path, 'utf8')).meta.scope, 'segment')

  // 缺省 scope = film：仍写整片事实源（旧行为零变化）。
  const filmWrite = writeRenderedManifest({ projectDir: dir, manifest: manifestOf('comp-film-2') })
  assert.equal(filmWrite.path, renderedManifestPath(dir))
  assert.equal(JSON.parse(readFileSync(renderedManifestPath(dir), 'utf8')).id, 'comp-film-2')
})

test('C1 ①b：段快照文件名对非法 id 做收敛（不许拿模型给的 id 拼出目录穿越）', () => {
  const dir = fixture()
  const path = renderedSegmentManifestPath(dir, '../../etc/passwd')
  assert.equal(path.startsWith(join(dir, 'build') + '/'), true, `必须在 build/ 内，实得 ${path}`)
  assert.ok(!path.includes('..'))
})

test('C1 ②：isDeliverableRender 对 segment 恒 false（交付面唯一入口）', () => {
  assert.equal(isDeliverableRender('standard', false, false, 'segment'), false)
  assert.equal(isDeliverableRender('high', false, false, 'segment'), false)
  // 缺省与显式 film 行为一致（旧调用方零变化）。
  assert.equal(isDeliverableRender('standard', false, false), true)
  assert.equal(isDeliverableRender('standard', false, false, 'film'), true)
})

test('C1 ③：meta.scope 值域收口 —— 只允许 film / segment，且不触发未知字段告警', () => {
  for (const scope of ['film', 'segment']) {
    const verdict = validateManifest(manifestOf('c', scope))
    assert.equal(verdict.ok, true, `${scope} 必须合法：${verdict.errors.join('；')}`)
    assert.ok(!verdict.warnings.some((warning) => warning.includes('scope')), 'scope 是已知字段，不许报未知字段')
  }
  const bad = validateManifest(manifestOf('c', 'segmnet'))
  assert.equal(bad.ok, false, '拼错必须拒收（静默当整片 = 覆盖成片）')
  assert.match(bad.errors.join('；'), /meta\.scope/u)
})
