/**
 * CV-500 批 C3（2026-12-03）· **段指针：事实源 + 按序对位**。
 *
 * 真机 P1-1：`segmentRef` 只在 scaffold_manifest 的 specPath 分支被写回，于是
 *   · `web_render_shot` 的判据恒判「segmentRef 为空」⇒ 每镜渲完跳过自动绑画布；
 *   · 画布段产物虚拟格永远空 ⇒ HTML 镜进不了托盘；
 *   · 「对着这张卡改一句」没有落点。
 * 本组钉两件事：
 *   ① 段 id 只来自事实源（`build/spec.json` 的 sections，其次渲后 manifest 的
 *      `meta.segments`）；两者都没有 ⇒ null，宿主**不发明段**；
 *   ② 数量相等才按序写回（错一位就会改错屏），写完卡上有 `spec:sN` 与 `【段】` 行。
 *
 * 反向变异靶：`readProjectSections` 在没有 spec 时凭空造 `s1..sn` ⇒ ① 红；
 * `bindSegmentsToCanvas` 去掉数量相等前置 ⇒ ② 红（数量不等仍写回）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib')
const { readProjectSections } = await import(join(LIB, 'spec-sections.js'))
const { bindSegmentsToCanvas } = await import(join(LIB, 'segment-bind-canvas.js'))

function projectDirWith(files) {
  const dir = mkdtempSync(join(tmpdir(), 'c3-sections-'))
  mkdirSync(join(dir, 'build'), { recursive: true })
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, 'build', name), body, 'utf8')
  return dir
}

const shotCard = (id, createdAt) => ({ id, toolName: 'seedStoryboardShot', title: `分镜 ${id}`, createdAt, text: `【视觉】${id}` })

function fakeRegistry(nodes) {
  const state = { nodes }
  return {
    state,
    readCanvas: async () => ({ version: 1, nodes: state.nodes }),
    writeCanvas: async (_id, next) => { state.nodes = next },
  }
}

test('C3 ①：spec.json 的 sections 就是段表（带 label/copy，卡面段行可读）', () => {
  const dir = projectDirWith({
    'spec.json': JSON.stringify({ sections: [{ id: 's1', label: '开场', copy: '一句话' }, { id: 's2' }] }),
  })
  const sections = readProjectSections(dir)
  assert.deepEqual(sections?.map((section) => section.id), ['s1', 's2'])
  assert.equal(sections?.[0]?.label, '开场')
})

test('C3 ①b：没有 spec.json 时回落 manifest.meta.segments；两者都没有 ⇒ null（不发明段）', () => {
  const fromManifest = readProjectSections(projectDirWith({
    'manifest.json': JSON.stringify({ meta: { segments: [{ id: 'a', startFrame: 0, frames: 90 }, { id: 'b', startFrame: 90, frames: 60 }] } }),
  }))
  assert.deepEqual(fromManifest?.map((section) => section.id), ['a', 'b'])

  assert.equal(readProjectSections(projectDirWith({})), null, '没有事实源必须 null —— 编一个 spec:s1 会让「改这一段」改到不存在的屏')
})

test('C3 ②：数量相等 ⇒ 按 createdAt 顺序写回 segmentRef + 【段】行', async () => {
  const dir = projectDirWith({ 'spec.json': JSON.stringify({ sections: [{ id: 's1' }, { id: 's2' }, { id: 's3' }] }) })
  // 故意打乱画布顺序：对位必须按 createdAt，不按数组顺序。
  const registry = fakeRegistry([shotCard('c3', 300), shotCard('c1', 100), shotCard('c2', 200)])
  const lines = await bindSegmentsToCanvas(registry, 'p1', readProjectSections(dir))
  assert.match(lines.join('\n'), /段指针已写入 3 张分镜卡/u)
  const byId = new Map(registry.state.nodes.map((node) => [node.id, node]))
  assert.equal(byId.get('c1').segmentRef, 'spec:s1')
  assert.equal(byId.get('c2').segmentRef, 'spec:s2')
  assert.equal(byId.get('c3').segmentRef, 'spec:s3')
  assert.match(byId.get('c1').text, /【段】spec:s1/u, '卡面要留段行（人看得见对位结果）')
  assert.match(byId.get('c1').text, /【视觉】c1/u, '段行不许冲掉创作内容')
})

test('C3 ②b：数量不等 ⇒ 一个都不绑（错一位就改错屏）', async () => {
  const dir = projectDirWith({ 'spec.json': JSON.stringify({ sections: [{ id: 's1' }, { id: 's2' }] }) })
  const registry = fakeRegistry([shotCard('c1', 100), shotCard('c2', 200), shotCard('c3', 300)])
  const lines = await bindSegmentsToCanvas(registry, 'p1', readProjectSections(dir))
  assert.match(lines.join('\n'), /段指针未写入/u)
  assert.ok(registry.state.nodes.every((node) => node.segmentRef === undefined), '数量不等时不许写任何指针')
})
