/**
 * T-22 分镜卡指针前置校验。
 *
 * 判据来自真机事故（session-a9ab6265）：指针为空的卡进不了托盘，模型于是伪造 group 节点
 * 冒充托盘 —— 所以「指针不全 ⇒ 不绑」必须是硬判据，不能靠回执里一句提示。
 */
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')
const { STORYBOARD_NODE_TOOL, SEED_SHOT_TOOL } = await import(resolve(HERE, '../lib/contracts/canvas.js'))
const {
  cardShotNumberOf, judgeShotCardPointer, shotNumberOf,
} = await import(join(LIB, 'card-pointer.js'))

const card = (id, title, extra = {}) => ({ id, title, toolName: STORYBOARD_NODE_TOOL, ...extra })

test('T-22 shotId 镜号解析：只认尾部数字，取不到就明说', () => {
  assert.equal(shotNumberOf('shot-03'), 3)
  assert.equal(shotNumberOf('shot3'), 3)
  assert.equal(shotNumberOf('S12'), 12)
  assert.equal(shotNumberOf('shot'), undefined)
  assert.equal(shotNumberOf('shot-0'), undefined, '0 不是合法镜号')
  assert.equal(cardShotNumberOf('分镜 3 · 开场'), 3)
  assert.equal(cardShotNumberOf('S3 开场'), 3)
  assert.equal(cardShotNumberOf('随便的标题'), undefined)
})

test('T-22 指针齐全 ⇒ 可绑（返回卡 id 与镜号）', () => {
  const nodes = [
    { id: 'n1', title: '总纲', toolName: 'write_note' },
    card('c3', '分镜 3 · 转折', { segmentRef: 'spec:s3', sbRef: '04:S1/shots/S1-Sh3' }),
  ]
  const verdict = judgeShotCardPointer(nodes, 'shot-03')
  assert.equal(verdict.ok, true, verdict.issues.join('；'))
  assert.equal(verdict.cardId, 'c3')
  assert.equal(verdict.shotNo, 3)
  assert.equal(verdict.fixHint, undefined)
})

test('T-22 `segmentRef` 为空 ⇒ 拒绑并给修法（这是那条真机事故的直接判据）', () => {
  const nodes = [card('c3', '分镜 3 · 转折', { sbRef: '04:S1/shots/S1-Sh3' })]
  const verdict = judgeShotCardPointer(nodes, 'shot-03')
  assert.equal(verdict.ok, false)
  assert.match(verdict.issues.join('；'), /segmentRef.*为空/u)
  // CV-500 P1-1：修法必须只写**工具表里真实存在**的名字，且立刻能解决的动作打头。
  // 旧文案的 `scaffold_from_spec` / `bindSegmentRefs` 是不存在的工具 —— 模型照着修
  // 只会撞墙后躺平（session-9fdc64e6 实测），别再把错文案钉成断言。
  assert.match(String(verdict.fixHint), /attach_canvas_asset/u)
  assert.match(String(verdict.fixHint), /scaffold_manifest|patch_spec_section/u)
  assert.doesNotMatch(String(verdict.fixHint), /scaffold_from_spec|bindSegmentRefs/u)
})

test('T-22 只有 `sbRef` 缺失不阻断（只提示，老项目里这种卡真实存在）', () => {
  const nodes = [card('c3', '分镜 3', { segmentRef: 'spec:s3' })]
  const verdict = judgeShotCardPointer(nodes, 'shot-03')
  assert.equal(verdict.ok, true)
  assert.match(verdict.issues.join('；'), /sbRef/u)
})

test('T-22 画布上没有对应分镜卡 ⇒ 拒（并阻止「手工 append 假卡」这条路）', () => {
  const nodes = [card('c2', '分镜 2', { segmentRef: 'spec:s2' })]
  const verdict = judgeShotCardPointer(nodes, 'shot-03')
  assert.equal(verdict.ok, false)
  assert.match(verdict.issues.join('；'), /没有第 3 镜的分镜卡/u)
  assert.match(String(verdict.fixHint), /不要手工 append/u)
})

test('T-22 shotId 没有镜号 ⇒ 拒（对不上任何卡，别猜）', () => {
  const verdict = judgeShotCardPointer([], 'intro')
  assert.equal(verdict.ok, false)
  assert.match(verdict.issues.join('；'), /没有镜号/u)
})

test('T-22 宽放开关：显式声明只做视觉落卡时可以不要求 segmentRef', () => {
  const nodes = [card('c3', '分镜 3', { sbRef: '04:S1/shots/S1-Sh3' })]
  assert.equal(judgeShotCardPointer(nodes, 'shot-03', { requireSegmentRef: false }).ok, true)
})

test('T-22 seed 锚点与分镜卡同一判定（不因 toolName 不同而放过空指针）', () => {
  const nodes = [{ id: 'seed', title: '分镜 3', toolName: SEED_SHOT_TOOL, segmentRef: 'spec:s3' }]
  // seed 卡同样带 toolName = SEED_SHOT_TOOL，`isShotCard` 认它 —— 但锚点是唯一一次落地的东西，
  // 这里断言的是：只要它带指针就能被对位（不给指针则拒），行为与分镜卡一致。
  assert.equal(judgeShotCardPointer(nodes, 'shot-03').ok, true)
  assert.equal(judgeShotCardPointer([{ ...nodes[0], segmentRef: undefined }], 'shot-03').ok, false)
})
