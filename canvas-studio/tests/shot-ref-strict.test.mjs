/**
 * REQ-042 阶段 3（CV-516）：镜号强校验 + `[Shot N]` 节拍对账。
 *
 * ① `shotRefs` 严格模式只认结构化镜号（节点 id / S1-Sh1 / sbRef 末段 /
 *   「分镜 N」/ 裸数字），拒掉 CV-376 六档里的「运镜段名」与「标题前缀」两档
 *   ——模型把提示词里的运镜词条抄进 shotRefs 时不再误绑卡。
 * ② `[Shot N]` 是片内切镜节拍，不是分镜卡 shot.id；对账只告警、不硬拦。
 *
 * 反向变异锚：删掉 strict 的段名/前缀拒收分支，或删掉节拍数量判据，分别红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveShotRefs } from '../lib/reference-resolve.js'
import { shotBeatNotice, shotBeatsOf } from '../lib/prompt-spec.js'

function shotCard(overrides = {}) {
  return {
    id: 'sb-1',
    kind: 'text',
    title: '分镜 1 · S1-Sh1 · 缓慢推进',
    sbRef: '04:SC1/shots/S1-Sh1',
    text: '【视觉】晨雾茶园\n【运镜】缓慢推进',
    x: 0, y: 0, width: 360, height: 220, createdAt: 1,
    toolName: 'submit_storyboard_for_approval', origin: 'agent', sourceIds: [],
    ...overrides,
  }
}

function registryWith(nodes) {
  return { readCanvas: async () => ({ version: 4, nodes }) }
}

test('CV-516：严格模式认节点 id / S1-Sh1 / 分镜 N / 裸数字 / 完整标题', async () => {
  const registry = registryWith([shotCard()])
  for (const ref of ['sb-1', 'S1-Sh1', '04:SC1/shots/S1-Sh1', '分镜 1', '分镜1', 1, '1', '分镜 1 · S1-Sh1 · 缓慢推进']) {
    assert.deepEqual(await resolveShotRefs(registry, 'p1', [ref], { strict: true }), ['sb-1'], `严格模式应认 ${String(ref)}`)
  }
})

test('CV-516 ★变异锚：严格模式拒运镜段名（删拒收分支此条必红）', async () => {
  const registry = registryWith([shotCard()])
  await assert.rejects(
    () => resolveShotRefs(registry, 'p1', ['缓慢推进'], { strict: true }),
    (error) => {
      assert.match(error.message, /分镜卡「缓慢推进」未找到/u)
      assert.match(error.message, /只认镜号/u, '拒收文案必须说清只认镜号，不能让模型换写法绕道')
      return true
    },
  )
  // 非严格（存量读）仍认 —— 收紧只发生在写路径，历史参数照旧解析。
  assert.deepEqual(await resolveShotRefs(registry, 'p1', ['缓慢推进']), ['sb-1'])
})

test('CV-516 ★变异锚：严格模式拒标题前缀（删 strict 判断此条必红）', async () => {
  const registry = registryWith([shotCard()])
  await assert.rejects(
    () => resolveShotRefs(registry, 'p1', ['分镜 1 · S1-Sh1 · 缓'], { strict: true }),
    /只认镜号/u,
  )
  assert.deepEqual(await resolveShotRefs(registry, 'p1', ['分镜 1 · S1-Sh1 · 缓']), ['sb-1'], '宽容读不变')
})

test('CV-516：严格模式不认镜号段的「S1-Sh2 写错」时给候选而非静默吞', async () => {
  const registry = registryWith([shotCard(), shotCard({ id: 'sb-2', title: '分镜 2 · S1-Sh2 · 固定机位', sbRef: '04:SC1/shots/S1-Sh2' })])
  assert.deepEqual(await resolveShotRefs(registry, 'p1', ['S1-Sh2', 2], { strict: true }), ['sb-2'])
})

test('CV-516：shotBeatsOf 提取 [Shot N] 序号（去重、保序、六段/三段/纯文本通用）', () => {
  assert.deepEqual(shotBeatsOf('[Shot 2] A. [Shot 1] B. [Shot 2] C.'), [2, 1])
  assert.deepEqual(shotBeatsOf('detailed_description:\n[Shot 1] A.\n[Shot 3] B.'), [1, 3])
  assert.deepEqual(shotBeatsOf('A plain sentence without beats.'), [])
})

test('CV-516 ★变异锚：节拍数 ≠ 绑镜数只告警不硬拦（删数量判据此条必红）', () => {
  assert.match(shotBeatNotice([1, 2, 3], ['card-1']) ?? '', /片内切镜节拍/u)
  assert.match(shotBeatNotice([1, 2, 3], ['card-1']) ?? '', /可忽略/u)
  assert.equal(shotBeatNotice([1, 2], ['card-1', 'card-2']), null)
  assert.equal(shotBeatNotice([], ['card-1']), null)
  assert.equal(shotBeatNotice([1], undefined), null)
})

test('CV-516：snapshotPromptSpec 写 shotBeats 且生成工具全走严格镜号（接线守卫）', () => {
  const src = readFileSync(new URL('../src/host-tools.ts', import.meta.url), 'utf8')
  assert.match(src, /params\.shotBeats = beats/u, 'video 落盘路径必须写拍子快照')
  assert.match(src, /shotBeatNotice\(beats, params\.shotNodeIds, shotRefs\)/u, 'video 落盘路径必须用原始镜号对账')
  assert.equal((src.match(/resolveShotRefs\(registry, projectId, a\.shotRefs, \{ strict: true \}\)/gu) ?? []).length >= 5, true, '生成工具必须走严格镜号解析')
})


test('RV-1211 ★变异锚：[1,3] 对两张卡 {1,2} 必须告警（只比数量会漏报）', () => {
  assert.match(shotBeatNotice([1, 3], ['node-1', 'node-2'], ['S1-Sh1', 'S1-Sh2']) ?? '', /对不上/u)
  assert.match(shotBeatNotice([1, 3], ['node-1', 'node-2'], ['分镜 1', '分镜 2']) ?? '', /节拍 3/u)
  assert.equal(shotBeatNotice([1, 2], ['node-1', 'node-2'], ['1', '2']), null, '对得上不报')
  assert.equal(shotBeatNotice([1], ['node-1', 'node-2'], ['S1-Sh1', 'S1-Sh2']), null, '子集是合法少切镜，不制造噪声')
  assert.equal(shotBeatNotice([1, 3], ['node-1', 'node-2'], ['node-1', 'node-2']), null, '纯节点 id 解析不出镜号，退回数量对账')
})
