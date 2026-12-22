/**
 * 2026-12-22 用户验收：产物落画布不再触发整画布闪烁。
 *
 * 三层：
 * 1. 视口保护 —— 磁盘 view 有 400ms 落盘防抖，reload 不再用旧磁盘 view 覆盖内存视口；
 * 2. 引用级 diff —— 字段全等复用旧节点引用，整表同构复用旧数组，CanvasNode memo 生效；
 * 3. 内容判变 —— 同构重载连 setNodes 都不调，store 不通知订阅者。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib')
const SRC = resolve(HERE, '../src')
const read = (rel) => readFileSync(resolve(SRC, rel), 'utf8')
/** 剥注释：注释里的旧写法不得把接线守卫喂饱（本仓既定手法）。 */
const codeOnly = (rel) => read(rel)
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
const { reuseUnchangedNodes, sameCanvasNodes, normalizeLoadedCanvasNodes } = await import(resolve(LIB, 'canvas-node-diff.js'))

const node = (id, over = {}) => ({
  id, kind: 'video', toolName: 'web_render_shot', title: `${id} 成片`, url: `/assets/${id}.mp4`,
  x: 10, y: 20, width: 1280, height: 720, createdAt: 1,
  sourceIds: ['card-1'], ...over,
})

test('diff：磁盘反序列化后的同构表复用旧数组与全部旧节点引用', () => {
  const prev = normalizeLoadedCanvasNodes([node('v1'), node('v2', { shotRefs: ['card-1'], audioTimeline: { gain: 0.8 } })])
  // 模拟 JSON 重载：字段值相等但数组 / 对象是新引用。
  const loaded = [
    { ...node('v1'), sourceIds: ['card-1'] },
    { ...node('v2', { shotRefs: ['card-1'], audioTimeline: { gain: 0.8 } }), sourceIds: ['card-1'] },
  ]
  const merged = reuseUnchangedNodes(prev, loaded)
  assert.equal(merged, prev, '整表同构必须复用旧数组引用（useMemo 短路）')
  assert.equal(merged[0], prev[0])
  assert.equal(merged[1], prev[1])
  assert.equal(sameCanvasNodes(prev, loaded), true)
})

test('diff：只新增一个节点时，旧节点全部复用旧引用（未变节点零重渲染）', () => {
  const prev = normalizeLoadedCanvasNodes([node('v1'), node('v2')])
  const loaded = [node('v1'), node('v2'), node('v3')]
  const merged = reuseUnchangedNodes(prev, loaded)
  assert.notEqual(merged, prev)
  assert.equal(merged.length, 3)
  assert.equal(merged[0], prev[0])
  assert.equal(merged[1], prev[1])
  assert.equal(merged[2].id, 'v3')
  assert.equal(sameCanvasNodes(prev, loaded), false)
})

test('diff：字段值变化 / 删除 / 换序都不会误复用变更节点', () => {
  const prev = normalizeLoadedCanvasNodes([node('v1'), node('v2')])
  const changed = reuseUnchangedNodes(prev, [node('v1', { title: '新标题' }), node('v2')])
  assert.notEqual(changed[0], prev[0], '字段变化的节点必须产生新引用')
  assert.equal(changed[1], prev[1], '同批里未变的节点仍复用旧引用')
  const removed = reuseUnchangedNodes(prev, [node('v1')])
  assert.equal(removed.length, 1)
  assert.equal(removed[0], prev[0])
  const reordered = reuseUnchangedNodes(prev, [node('v2'), node('v1')])
  assert.notEqual(reordered, prev, '换序不得复用旧数组')
})

test('判变与落库同源：清洗后同构（瞬态字段 / 占位节点）不触发 setNodes', () => {
  const clean = normalizeLoadedCanvasNodes([node('v1'), node('v2')])
  const dirty = [
    { ...node('v1'), isLoading: false, progress: undefined },
    { ...node('v2') },
    { ...node('pending-1'), isLoading: true },
  ]
  assert.equal(sameCanvasNodes(clean, dirty), true, '清洗口径一致 ⇒ 同构，跳过整表替换')
})

test('接线：首次载入应用磁盘 view，后续 reload 保护内存视口且先判变', () => {
  const client = codeOnly('client/index.ts')
  assert.match(client, /const viewLoadedProjects = new Set<string>\(\)/, '必须有「已载入过磁盘视口」的集合')
  assert.match(client, /if \(viewLoadedProjects\.has\(projectId\)\) return/, '后续 reload 不得覆盖内存视口')
  assert.match(client, /if \(!sameCanvasNodes\(storeInstance\.getSnapshot\(\)\.nodes\[projectId\], loaded\.nodes\)\)/,
    '内容同构时必须跳过 setNodes')
  assert.doesNotMatch(client, /setNodes\(projectId, loaded\.nodes\)\s*\n\s*storeInstance\.actions\.setView\(projectId, loaded\.view/,
    '不得回到「无条件整表替换 + 无条件覆盖视口」的旧写法')
  const store = codeOnly('client/project-store.ts')
  assert.match(store, /normalizeLoadedCanvasNodes\(nodes\)/, 'setNodes 与判变必须共用同一份载入清洗')
  assert.match(store, /reuseUnchangedNodes\(draft\.nodes\[projectId\], next\)/, 'setNodes 必须走引用级 diff')
})
