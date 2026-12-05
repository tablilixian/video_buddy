/**
 * CV-502 · T1：web-native 渲染产物纳入版本链。
 *
 * 真机夹具：46 次渲染 ⇒ 138 个托盘成员、0 个带版本链。判据是「同一 shotId 连渲 3 次
 * ⇒ v1←v2←v3，只有 v3 active；封面/评审图随所属成片一起被取代」。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib')
const { applyRenderVersion, planRenderVersion, renderVersionNote } = await import(
  resolve(LIB, 'web-native/render-version.js')
)
const { isActiveShot, toggleRetire } = await import(resolve(LIB, 'shot-versions.js'))

const CARD = 'card-1'
const node = (id, over = {}) => ({
  id, kind: 'video', title: 'shot-02 成片', sourceIds: [CARD], x: 0, y: 0, width: 100, height: 100,
  createdAt: 1, ...over,
})

test('T1 三连渲：v1←v2←v3 链、只有最新 active、伴随图一起取代', () => {
  // 第一次渲染：无旧版 ⇒ v1。
  const first = planRenderVersion([], { shotId: 'shot-02', shotCardIds: [CARD], newVideoId: 'v1' })
  assert.equal(first.version, 1)
  assert.deepEqual(first.supersededVideoIds, [])
  assert.equal(renderVersionNote(first), '第 1 版')

  let nodes = applyRenderVersion([node('v1')], { shotId: 'shot-02', shotCardIds: [CARD], newVideoId: 'v1' }, first)
  assert.equal(nodes.find((n) => n.id === 'v1').shotVersion, 1)
  nodes.push({ id: 'c1', kind: 'image', title: 'shot-02 封面', sourceIds: [CARD], createdAt: 2 })

  // 第二次：v1 + 封面一起被取代，新成片 v2。
  const facts2 = { shotId: 'shot-02', shotCardIds: [CARD], newVideoId: 'v2' }
  const plan2 = planRenderVersion(nodes, facts2)
  assert.equal(plan2.version, 2)
  assert.deepEqual(plan2.supersededVideoIds, ['v1'])
  assert.deepEqual(plan2.supersededCompanionIds, ['c1'])
  nodes = applyRenderVersion([...nodes, node('v2', { createdAt: 3 })], facts2, plan2)
  assert.equal(nodes.find((n) => n.id === 'v2').shotVersion, 2)
  assert.deepEqual(nodes.find((n) => n.id === 'v2').supersedes, ['v1'])
  assert.equal(nodes.find((n) => n.id === 'v1').supersededBy, 'v2')
  assert.equal(nodes.find((n) => n.id === 'c1').supersededBy, 'v2')
  assert.equal(isActiveShot(nodes.find((n) => n.id === 'v1')), false)

  // 第三次：只有 v2 是 activity，版本号不能因为 v1 还在数组里变成 4。
  const facts3 = { shotId: 'shot-02', shotCardIds: [CARD], newVideoId: 'v3' }
  const plan3 = planRenderVersion(nodes, facts3)
  assert.equal(plan3.version, 3)
  assert.deepEqual(plan3.supersededVideoIds, ['v2'])
  nodes = applyRenderVersion([...nodes, node('v3', { createdAt: 4 })], facts3, plan3)
  assert.equal(nodes.filter((n) => n.title === 'shot-02 成片' && isActiveShot(n)).length, 1)
  assert.equal(nodes.find((n) => isActiveShot(n) && n.kind === 'video').id, 'v3')
  assert.match(renderVersionNote(plan3), /第 3 版/u)
  assert.match(renderVersionNote(plan3), /取代 1 个旧成片/u)

  // 恢复 v1 ⇒ v3 被作废（既有 toggleRetire 语义）；v1 重新 active。
  nodes = toggleRetire(nodes, 'v1')
  assert.equal(isActiveShot(nodes.find((n) => n.id === 'v1')), true)
  assert.equal(isActiveShot(nodes.find((n) => n.id === 'v3')), false)
})

test('T1 不误伤：别的镜 / 别的分镜卡 / 手工登记的同名图不参与', () => {
  const nodes = [
    node('v1'),
    node('other-shot', { title: 'shot-03 成片', sourceIds: ['card-2'] }),
    node('free', { title: '随手登记', sourceIds: [] }),
    node('cover-other', { kind: 'image', title: 'shot-02 封面', sourceIds: ['card-2'] }),
  ]
  const plan = planRenderVersion(nodes, { shotId: 'shot-02', shotCardIds: [CARD], newVideoId: 'v2' })
  assert.deepEqual(plan.supersededVideoIds, ['v1'])
  assert.deepEqual(plan.supersededCompanionIds, [])
})

test('T1 接线守卫：web_render_shot 绑卡后必须调 plan/apply（不许回退成「按 replaces 规则」）', () => {
  const source = readFileSync(resolve(HERE, '../src/host-tools-web-native.ts'), 'utf8')
  const start = source.indexOf("name: 'web_render_shot'")
  const end = source.indexOf("name: 'web_preview_open'")
  const body = source.slice(start, end)
  assert.match(body, /planRenderVersion\(/u)
  assert.match(body, /applyRenderVersion\(/u)
  assert.match(body, /renderVersionNote\(/u)
  assert.doesNotMatch(body, /版本语义按既有 replaces 规则/u, '这句对 web-native 绑卡路径不成立')
})
