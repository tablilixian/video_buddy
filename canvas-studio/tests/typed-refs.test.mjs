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
  allReferenceHandlesOf,
  parseGenerationParams,
  resolveReferenceSummaries,
  typedRefSourcesOf,
  withCategorySources,
  withPromptField,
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

// --------------------- CV-5xx：video 托盘分类写回同步维护 refSources ---------------------
//
// 断链根因：video 全能参考托盘此前只写 filenames/videoRefs/audioRefs 句柄、不记来源；
// 源节点经 resolveRefEntries 自愈换名（filename=asset_id）后，客户端 store 不知情，
// UI 反查只能退回 filename 相等兜底 → 句柄有效却显示「已断链」。image 槽走 commitRefs
// 有记来源不受影响。这里把「写分类键 + 同步来源」的唯一实现点做成行为断言。

test('allReferenceHandlesOf：跨 video 两模式 + image 槽 + 历史键全读，去重保序', () => {
  const raw = JSON.stringify({
    prompt: 'p',
    filename: 'head',
    filenameTail: 'tail',
    filenames: ['img1', 'img2', 'img1'],
    videoRefs: ['vid1'],
    audioRefs: ['aud1'],
    styleFilename: 'legacy',
  })
  assert.deepEqual(allReferenceHandlesOf(raw), [
    'head', 'tail', 'legacy', 'img1', 'img2', 'vid1', 'aud1',
  ])
  assert.deepEqual(allReferenceHandlesOf('not json'), [])
})

test('withCategorySources：新增分类句柄带来源写入 refSources（断链根治的主路径）', () => {
  const raw = JSON.stringify({ prompt: 'p', channel: 'ref2va', filenames: ['old'] })
  const next = withCategorySources(raw, 'filenames', ['old', 'h1'], [
    { handle: 'h1', sourceRef: 'node-a' },
  ])
  assert.ok(next !== null)
  const params = parseGenerationParams(next)
  assert.deepEqual(params.filenames, ['old', 'h1'])
  assert.deepEqual(params.refSources, [{ handle: 'h1', sourceRef: 'node-a' }])
})

test('withCategorySources：删某类句柄只清该类来源，其他分类来源保留', () => {
  // 真实多分类场景：图片类删一项，视频/音频类来源必须留着（共用一份 refSources）。
  const raw = JSON.stringify({
    prompt: 'p',
    filenames: ['img1', 'img2'],
    videoRefs: ['vid1'],
    audioRefs: ['aud1'],
    refSources: [
      { handle: 'img1', sourceRef: 'node-img1' },
      { handle: 'img2', sourceRef: 'node-img2' },
      { handle: 'vid1', sourceRef: 'node-vid1' },
      { handle: 'aud1', sourceRef: 'lib:voice-9' },
    ],
  })
  const next = withCategorySources(raw, 'filenames', ['img1'])
  assert.ok(next !== null)
  const params = parseGenerationParams(next)
  assert.deepEqual(params.filenames, ['img1'])
  assert.deepEqual(params.refSources, [
    { handle: 'img1', sourceRef: 'node-img1' },
    { handle: 'vid1', sourceRef: 'node-vid1' },
    { handle: 'aud1', sourceRef: 'lib:voice-9' },
  ], '删 img2 只清它自己的来源，视频/音频来源不受牵连')
})

test('withCategorySources：同句柄 learned 后写覆盖先写；来源清空即删键', () => {
  const raw = JSON.stringify({
    prompt: 'p',
    filenames: ['h1'],
    refSources: [{ handle: 'h1', sourceRef: 'node-old' }],
  })
  // 同一句柄换来源：learned 覆盖旧值。
  const overwrite = parseGenerationParams(withCategorySources(raw, 'filenames', ['h1'], [
    { handle: 'h1', sourceRef: 'node-new' },
  ]))
  assert.deepEqual(overwrite.refSources, [{ handle: 'h1', sourceRef: 'node-new' }])
  // 删光所有句柄：来源跟随删键，不留空数组 / 孤儿来源。
  const emptied = parseGenerationParams(withCategorySources(raw, 'filenames', undefined))
  assert.equal(emptied.filenames, undefined)
  assert.equal(emptied.refSources, undefined)
})

test('withCategorySources：不可解析返回 null（放弃写入，不留半截状态）', () => {
  assert.equal(withCategorySources('not json', 'filenames', ['h1'], [{ handle: 'h1', sourceRef: 'n' }]), null)
})

test('反向变异锚：源节点换名后，withCategorySources 记的来源让缩略图反查仍命中', () => {
  // 复刻真机断链：分镜 2 视频节点的参考句柄 = asset_id，源节点 filename 已被 promote
  // 改成另一个 asset_id；没有 refSources 时 filename 兜底必失败，有来源则按 id 命中。
  const renamedSource = { id: 'node-src', kind: 'image', filename: 'promoted-new-id', url: '/assets/x.png' }
  const handle = 'old-handle-asset-id'
  const raw = JSON.stringify({ prompt: 'p', filenames: [handle] })
  const withSources = withCategorySources(raw, 'filenames', [handle], [
    { handle, sourceRef: renamedSource.id },
  ])
  // 无来源：兜底失配（这就是用户看到的断链）。
  assert.equal(resolveReferenceSummaries([handle], [renamedSource])[0].node, null, '无来源：filename 不相等 ⇒ 断链')
  // 有来源：按 sourceRef 节点 id 命中 —— 守卫证明新写入路径根治假断链。
  const summaries = resolveReferenceSummaries(
    [handle], [renamedSource], typedRefSourcesOf(withSources),
  )
  assert.equal(summaries[0].node, renamedSource, '有 refSources：换名后仍按节点 id 命中')
})

// --------------------- CV-515：PromptSpec 段体随 prompt 编辑同步 ---------------------
//
// 发送侧 spec 优先（generate.ts video 车道），段体编辑只写 prompt 字符串会让 spec
// 陈旧、重放发旧内容——同步是唯一写口（withPromptField）的行为断言。

test('withPromptField("prompt")：六段编辑全量刷新 spec 段体，sceneZh 保留', () => {
  const raw = JSON.stringify({
    prompt: 'subject_definitions:\nold body\n\nsummary:\nold\n\nretention_analysis:\nold\n\ndetailed_description:\nold\n\noverall_soundscape:\nold\n\nnon_diegetic_music:\nold',
    promptSpec: { subjects: 'old body', summary: 'old', retention: 'old', description: 'old', soundscape: 'old', music: 'old', guard: '', sceneZh: '骑单车穿过沙漠' },
    channel: 'ref2va',
  })
  const next = 'subject_definitions:\nnew subjects\n\nsummary:\nnew\n\nretention_analysis:\nnew\n\ndetailed_description:\nnew\n\noverall_soundscape:\nnew\n\nnon_diegetic_music:\nnew'
  const updated = withPromptField(raw, 'prompt', next)
  assert.ok(updated !== null)
  const params = parseGenerationParams(updated)
  assert.equal(params.prompt, next)
  const spec = params.promptSpec
  assert.ok(spec !== null && typeof spec === 'object')
  assert.equal(spec.subjects, 'new subjects')
  assert.equal(spec.description, 'new')
  assert.equal(spec.sceneZh, '骑单车穿过沙漠')
  // 其余重放键原样保留。
  assert.equal(params.channel, 'ref2va')
})

test('withPromptField("prompt")：编辑后不是六段 → spec 降级只留 sceneZh（发送回落 prompt）', () => {
  const raw = JSON.stringify({
    prompt: 'subject_definitions:\na\n\nsummary:\nb\n\nretention_analysis:\nc\n\ndetailed_description:\nd\n\noverall_soundscape:\ne\n\nnon_diegetic_music:\nf',
    promptSpec: { subjects: 'a', summary: 'b', retention: 'c', description: 'd', soundscape: 'e', music: 'f', guard: '', sceneZh: '中文' },
  })
  const updated = withPromptField(raw, 'prompt', 'A woman rides a bike across the desert.')
  assert.ok(updated !== null)
  const params = parseGenerationParams(updated)
  assert.deepEqual(params.promptSpec, { sceneZh: '中文' })
})

test('withPromptField：非 prompt 键不触碰 spec（写入面最小化）', () => {
  const raw = JSON.stringify({ prompt: 'p', negativePrompt: 'n' })
  const updated = withPromptField(raw, 'negativePrompt', 'x')
  assert.ok(updated !== null)
  const params = parseGenerationParams(updated)
  assert.equal(params.prompt, 'p')
  assert.equal(params.promptSpec, undefined)
})

// --------------------- 接线守卫（源码断言）：spec 优先发送 + 双工具落盘 ---------------------
//
// generate.ts 发送侧必须 spec 优先且带段体判定；video_generate / video_composite
// 两条车道的 prompt 定稿点都必须落快照（漏一条，那条车道的 UI 编辑就进不了重放）。

test('CV-515 接线守卫：generate.ts 发送侧 spec 优先 + host-tools 双车道落快照', async () => {
  const { readFileSync } = await import('node:fs')
  const generateSrc = readFileSync(new URL('../src/generate.ts', import.meta.url), 'utf8')
  // 发送侧：spec 有段体才组装（手搭 spec 只有 sceneZh 时回落 prompt 原文）。
  assert.match(generateSrc, /hasPromptSpecSegments\(params\.promptSpec\)/, '发送侧必须带段体判定——否则只有 sceneZh 的 spec 会组装出空串')
  assert.match(generateSrc, /composeVideoPrompt\(params\.promptSpec\)/, '发送侧必须经 composeVideoPrompt 组装')
  // 反向变异锚：删掉 spec 优先分支 → 这条断言红（UI 编辑将进不了重放）。
  assert.match(generateSrc, /params\.promptSpec !== undefined && hasPromptSpecSegments/, '发送侧 spec 优先分支被移除')

  const hostSrc = readFileSync(new URL('../src/host-tools.ts', import.meta.url), 'utf8')
  // RV-1211：第三参是原始 shotRefs（镜号集合对账），仍要求两条车道都落快照。
  const snapshotCalls = hostSrc.match(/snapshotPromptSpec\(params, a\.aspectRatio, a\.shotRefs\)/g) ?? []
  assert.equal(snapshotCalls.length, 2, 'video_generate 与 video_composite 两条车道都必须落 PromptSpec 快照（漏一条 = 那条车道的编辑进不了重放）')
})
