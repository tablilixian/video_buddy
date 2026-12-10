/**
 * CV-514（REQ-042 阶段 1）：TypedReference 来源记录 —— 显示与生成解耦。
 *
 * 背景：此前缩略图反查唯一路径是「拿 Drama 句柄猜 node.filename 完全相等」，
 * 句柄有效但显示「参考已断链」的假阳性是 P4 痛点根因。本批引入 generationPrompt
 * params.refSources[]（handle → sourceRef），显示按 sourceRef（节点 id / lib:<id>）
 * 反查；旧数据无记录退回 filename 相等匹配（读宽容写升级，存量不回填）。
 *
 * 反向变异锚：第一个测试（改名的节点仍命中）在删除 resolveReferenceSummaries 的
 * refSources 分支时必然变红——sourceRef 反查不是装饰，是断链假阳性的唯一解法。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseGenerationParams,
  resolveReferenceSummaries,
  typedRefSourcesOf,
  withRefSources,
} from '../lib/node-params.js'

// --------------------------- typedRefSourcesOf ---------------------------

test('typedRefSourcesOf：无记录 / 不可解析 / 非数组 → 空数组（旧数据宽容）', () => {
  assert.deepEqual(typedRefSourcesOf(undefined), [])
  assert.deepEqual(typedRefSourcesOf(''), [])
  assert.deepEqual(typedRefSourcesOf('not json'), [])
  assert.deepEqual(typedRefSourcesOf(JSON.stringify({ prompt: 'x' })), [])
  assert.deepEqual(typedRefSourcesOf(JSON.stringify({ refSources: 'bad' })), [])
})

test('typedRefSourcesOf：非法形状逐项丢弃、按 handle 去重保序', () => {
  const raw = JSON.stringify({
    refSources: [
      { handle: 'h1', sourceRef: 'node-a' },
      { handle: '', sourceRef: 'node-b' },          // 空 handle 丢
      { handle: 'h2' },                              // 缺 sourceRef 丢
      { sourceRef: 'node-c' },                       // 缺 handle 丢
      null, 'x', 42, [],                             // 非对象丢
      { handle: 'h3', sourceRef: '' },               // 空 sourceRef 丢
      { handle: 'h1', sourceRef: 'node-z' },         // 重复 handle：保留首个
      { handle: 'h4', sourceRef: 'lib:lib-9' },
    ],
  })
  assert.deepEqual(typedRefSourcesOf(raw), [
    { handle: 'h1', sourceRef: 'node-a' },
    { handle: 'h4', sourceRef: 'lib:lib-9' },
  ])
})

// --------------------------- withRefSources ---------------------------

test('withRefSources：写入 + 同句柄后写覆盖先写 + 其余键原样保留', () => {
  const raw = JSON.stringify({ prompt: 'p', filenames: ['h1', 'h2'], channel: 'ref2va' })
  const next = parseGenerationParams(withRefSources(raw, [
    { handle: 'h1', sourceRef: 'node-a' },
    { handle: 'h2', sourceRef: 'node-b' },
    { handle: 'h1', sourceRef: 'node-c' },  // 后写覆盖：h1 以 node-c 为准
  ]))
  assert.deepEqual(next.refSources, [
    { handle: 'h1', sourceRef: 'node-c' },
    { handle: 'h2', sourceRef: 'node-b' },
  ])
  assert.equal(next.prompt, 'p')
  assert.deepEqual(next.filenames, ['h1', 'h2'], '其余键不得被动')
  assert.equal(next.channel, 'ref2va')
})

test('withRefSources：空来源 = 删键（不留空数组噪音）；非法项被过滤', () => {
  const withKey = JSON.stringify({ prompt: 'p', refSources: [{ handle: 'h', sourceRef: 'n' }] })
  assert.equal(parseGenerationParams(withRefSources(withKey, [])).refSources, undefined)
  // 全部条目非法（空串）→ 同删键语义
  assert.equal(parseGenerationParams(withRefSources(withKey, [
    { handle: '', sourceRef: 'n' },
    { handle: 'h', sourceRef: '' },
  ])).refSources, undefined)
  // 不可解析 → null（与 withPromptField 同一放弃纪律）
  assert.equal(withRefSources('not json', [{ handle: 'h', sourceRef: 'n' }]), null)
})

// --------------------------- resolveReferenceSummaries ---------------------------

const NODE_A = { id: 'node-a', kind: 'image', title: '女主', url: '/canvas-studio/assets/p/a.png' }
const NODE_B = { id: 'node-b', kind: 'image', title: '男配', url: '/canvas-studio/assets/p/b.png' }

test('反向变异锚：节点改名/换 filename 后，按 sourceRef（节点 id）仍命中——假阳性根治', () => {
  // 源节点的 filename 已经变成新句柄（自愈回写后）——旧路径拿句柄猜 filename 必判断链。
  const renamed = { ...NODE_A, filename: 'new-asset-id-after-heal.png' }
  const summaries = resolveReferenceSummaries(
    ['old-handle.png'],
    [renamed, NODE_B],
    [{ handle: 'old-handle.png', sourceRef: 'node-a' }],
  )
  assert.equal(summaries[0].node, renamed, '显示按 sourceRef 反查：源节点改名不断链')
  assert.equal(summaries[0].source, 'canvas')
  assert.equal(summaries[0].sourceRef, 'node-a')
})

test('旧数据兼容：无 refSources 时退回 filename 相等匹配，且不带新键（旧形状不变）', () => {
  const hit = { ...NODE_A, filename: 'A.png' }
  const summaries = resolveReferenceSummaries(['A.png'], [hit, NODE_B])
  assert.equal(summaries[0].node, hit, '旧路径：filename 相等命中')
  assert.equal(summaries[0].source, 'canvas')
  assert.ok(!('sourceRef' in summaries[0]), '旧路径命中不带 sourceRef 键（形状向后兼容）')
  const miss = resolveReferenceSummaries(['ghost.png'], [hit], [])
  assert.equal(miss[0].node, null)
  assert.ok(!('source' in miss[0]), '旧路径未命中不带 source 键')
})

test('lib 来源：node 恒 null，传 libAssets 时回填库资产；不传时仅标 source', () => {
  const libAsset = { id: 'lib-9', name: '资产卡', media: [{ kind: 'image', file: 'cover.png' }] }
  const summaries = resolveReferenceSummaries(
    ['h9'],
    [NODE_A],
    [{ handle: 'h9', sourceRef: 'lib:lib-9' }],
    [libAsset],
  )
  assert.equal(summaries[0].node, null, '库来源不是画布节点')
  assert.equal(summaries[0].source, 'lib')
  assert.equal(summaries[0].lib, libAsset)
  const noAssets = resolveReferenceSummaries(['h9'], [NODE_A], [{ handle: 'h9', sourceRef: 'lib:lib-9' }])
  assert.equal(noAssets[0].source, 'lib')
  assert.equal(noAssets[0].lib, null, '未传 libAssets：回填位为 null（调用方可显示占位）')
})

test('真断链：来源记录存在但源节点已删除——与「无记录匹配不上」语义分开', () => {
  const summaries = resolveReferenceSummaries(['h1'], [NODE_B], [{ handle: 'h1', sourceRef: 'node-gone' }])
  assert.equal(summaries[0].node, null)
  assert.equal(summaries[0].source, null, '节点已删：source 为 null（占位可说「源节点已删除」）')
  assert.equal(summaries[0].sourceRef, 'node-gone', '来源原文保留，供排查')
})
