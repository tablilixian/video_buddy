/**
 * REQ-042 阶段 3（CV-516）：VersionChain 对账。
 *
 * ① replaces 指向废弃节点必须拒收（花钱前），纯函数侧也不把它当取代目标；
 * ② 提示词带稳定短指纹 promptRev，UI 编辑后必须同步刷新（防旧 prompt 覆盖新版）；
 * ③ 故事板活副本带单调 revision，baseRevision 过期即拒绝合并。
 *
 * 反向变异锚：删掉 isActiveShot 判据 / promptRev 同步 / revision 打点分别红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertReplacesActive, deprecatedReplacesNotice } from '../lib/version-chain-guard.js'
import { planSupersede } from '../lib/shot-versions.js'
import { promptRevOf } from '../lib/prompt-spec.js'
import { withPromptField } from '../lib/node-params.js'
import { saveStoryboard, loadStoryboard, updateStoryboard } from '../lib/storyboard-store.js'
import { createStoryboard, emptyStoryboardSections } from '../lib/contracts/storyboard.js'

function videoNode(id, extra = {}) {
  return {
    id, kind: 'video', toolName: 'video_generate', title: `分镜 1 · 版本 ${id}`,
    x: 0, y: 0, width: 640, height: 360, createdAt: 1,
    origin: 'agent', sourceIds: [],
    ...extra,
  }
}

test('CV-516：replaces 指向 active 节点放行；指向 superseded/retired 节点拒收', () => {
  const nodes = [
    videoNode('v1', { supersededBy: 'v2', shotVersion: 1 }),
    videoNode('v2', { shotVersion: 2 }),
    videoNode('v3', { retired: true }),
  ]
  assert.equal(deprecatedReplacesNotice(nodes, 'v2'), null)
  assert.equal(deprecatedReplacesNotice(nodes, 'missing'), null, '目标不存在沿用旧行为')
  assert.match(deprecatedReplacesNotice(nodes, 'v1') ?? '', /list_shots/u)
  assert.match(deprecatedReplacesNotice(nodes, 'v1') ?? '', /已被新版取代/u)
  assert.match(deprecatedReplacesNotice(nodes, 'v3') ?? '', /已手动作废/u)
})

test('CV-516 ★变异锚：planSupersede 不再把废弃节点当取代目标（删 isActiveShot 必红）', () => {
  const nodes = [
    videoNode('v1', { supersededBy: 'v2', shotVersion: 1 }),
    videoNode('v2', { shotVersion: 2 }),
  ]
  const plan = planSupersede(nodes, { toolName: 'video_generate' }, 'v1')
  assert.equal(plan.supersedeIds.includes('v1'), false, '废弃节点不能再次当取代目标')
  // active 目标照旧取代（反向变异不能靠一刀切放行）
  assert.deepEqual(planSupersede(nodes, { toolName: 'video_generate' }, 'v2').supersedeIds, ['v2'])
})

test('CV-516：promptRevOf 确定性、逐字节敏感', () => {
  assert.match(promptRevOf('hello'), /^[0-9a-f]{8}$/u)
  assert.equal(promptRevOf('hello'), promptRevOf('hello'))
  assert.notEqual(promptRevOf('hello'), promptRevOf('hello.'))
})

test('CV-516 ★变异锚：withPromptField 编辑 prompt 后 promptRev 同步刷新（删同步行必红）', () => {
  const raw = JSON.stringify({ prompt: 'old', promptRev: promptRevOf('old'), shotNodeIds: ['card-1'] })
  const updated = withPromptField(raw, 'prompt', 'new prompt')
  const parsed = JSON.parse(updated)
  assert.equal(parsed.promptRev, promptRevOf('new prompt'))
  assert.notEqual(parsed.promptRev, promptRevOf('old'))
  assert.deepEqual(parsed.shotNodeIds, ['card-1'], '其他重放键原样保留')
})

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'cv516-storyboard-'))
  await mkdir(dir, { recursive: true })
  return { registry: { storyboardFile: (id) => join(dir, `${id}.storyboard.json`) }, file: join(dir, 'p1.storyboard.json') }
}

function doc(brief) {
  return createStoryboard({
    projectId: 'p1', title: '《雨夜来信》',
    meta: { genre: '悬疑', targetDuration: 30, aspect: '16:9' },
    sections: { ...emptyStoryboardSections(), '00_creative': { brief } },
  })
}

test('CV-516 ★变异锚：所有写盘路径统一打 monotonic revision（删打点必红）', async () => {
  const { registry } = await fixture()
  const first = await saveStoryboard(registry, 'p1', doc('初稿'))
  assert.equal(first.revision, 1)
  const second = await updateStoryboard(registry, 'p1', (current) => ({
    ...current, sections: { ...current.sections, '00_creative': { brief: '第二笔' } },
  }))
  assert.equal(second?.revision, 2)
  const load = await loadStoryboard(registry, 'p1')
  assert.equal(load.status, 'ok')
  assert.equal(load.document.revision, 2)
})

test('CV-516：存量无 revision 读宽容，下一次写升级为 1', async () => {
  const { registry, file } = await fixture()
  await saveStoryboard(registry, 'p1', doc('存量'))
  // 模拟老盘：手工抹掉 revision 键（不是通过写 API，避免打点）
  const raw = JSON.parse(await readFile(file, 'utf8'))
  delete raw.revision
  await writeFile(file, JSON.stringify(raw))
  const load = await loadStoryboard(registry, 'p1')
  assert.equal(load.document.revision, undefined, '读路径不回填（存量不回填纪律）')
  const next = await updateStoryboard(registry, 'p1', (current) => ({ ...current }))
  assert.equal(next?.revision, 1)
})

test('RV-1211 ★变异锚：revision CAS 在队列内比对 —— 排队期间被别人改写必拒（删断言必红）', async () => {
  const { registry } = await fixture()
  const first = await saveStoryboard(registry, 'p1', doc('初稿'))
  const staleBase = first.revision ?? 0
  const mutate = (brief) => (current) => ({
    ...current, sections: { ...current.sections, '00_creative': { brief } },
  })
  // 两笔同时排队：第一笔先把盘推到 revision+1，第二笔仍带着旧 base ⇒ 必须拒。
  const winner = updateStoryboard(registry, 'p1', mutate('并发者'))
  const loser = updateStoryboard(registry, 'p1', mutate('过期者'), staleBase)
  await winner
  await assert.rejects(loser, /baseRevision/u, 'CAS 必须在 enqueue 内比，不能用调用前的旧读数')
  const load = await loadStoryboard(registry, 'p1')
  assert.equal(load.status, 'ok')
  assert.equal(load.document.sections['00_creative'].brief, '并发者', '被拒的一笔不许落盘')
})

test('RV-1211：draft / patch 两路都带 CAS 基准、回执带 revision（接线守卫）', async () => {
  const src = await readFile(new URL('../src/host-tools.ts', import.meta.url), 'utf8')
  const start = src.indexOf("name: 'write_storyboard'")
  const end = src.indexOf('defineTool({', start)
  assert.ok(start > 0 && end > start)
  const seg = src.slice(start, end)
  assert.match(seg, /a\.baseRevision/u, '必须接 baseRevision')
  assert.match(seg, /expectedRevision/u, '必须把基准传进 store 队列')
  assert.match(seg, /runStoryboardPatch\(registry, projectId, patchInput, expectedRevision\)/u, 'patch 分支不能绕过闸门')
  assert.match(seg, /revision=\$\{String\(savedRevision\)\}/u, '回执必须带当前 revision 供下一笔带')
  assert.match(seg, /下一笔请带 baseRevision/u, '回执必须告诉模型下一笔怎么带')
  const store = await readFile(new URL('../src/storyboard-store.ts', import.meta.url), 'utf8')
  assert.match(store, /assertExpectedRevision\(expectedRevision, load\.document\.revision \?\? 0\)/u, 'CAS 必须在队列任务内读盘后立即比')
  const patchHost = await readFile(new URL('../src/host-tools-storyboard-patch.ts', import.meta.url), 'utf8')
  assert.match(patchHost, /updateStoryboardOrFail\(registry, projectId,[\s\S]*expectedRevision/u, 'patch 写口必须透传基准')
  assert.match(patchHost, /revision=\$\{String\(saved\.revision \?\? 0\)\}/u, 'patch 回执也要带 revision')
})


test('RV-1211 ★变异锚：图片工具也拒收废弃 replaces 节点（删 kind=image 必红）', async () => {
  const imageNode = (id, extraNode = {}) => ({
    ...videoNode(id, { kind: 'image', toolName: 'image_generate', title: `图 ${id}` }), ...extraNode,
  })
  const nodes = [imageNode('img1', { supersededBy: 'img2' }), imageNode('img2')]
  const registry = { readCanvas: async () => ({ nodes }) }
  await assert.rejects(assertReplacesActive(registry, 'p1', 'img1', 'image'), /list_shots/u)
  await assertReplacesActive(registry, 'p1', 'img2', 'image')
  // kind 不匹配沿用存量宽容（旧实现本来就不把它当取代目标）。
  await assertReplacesActive(registry, 'p1', 'img1', 'video')
})

test('RV-1211：四路生成工具的 replaces 前置守卫接线', async () => {
  const host = await readFile(new URL('../src/host-tools.ts', import.meta.url), 'utf8')
  assert.equal((host.match(/await assertReplacesActive\(registry, projectId, a\.replaces/gu) ?? []).length, 4)
  assert.equal((host.match(/await assertReplacesActive\(registry, projectId, a\.replaces, 'image'\)/gu) ?? []).length, 2, '两路图片工具必须显式传 image kind')
})
