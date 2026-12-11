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
import { deprecatedReplacesNotice } from '../lib/version-chain-guard.js'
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

test('CV-516：write_storyboard 接线守卫 —— baseRevision 冲突拒绝 + 回执带 revision', async () => {
  const src = await readFile(new URL('../src/host-tools.ts', import.meta.url), 'utf8')
  const start = src.indexOf("name: 'write_storyboard'")
  const end = src.indexOf('defineTool({', start)
  assert.ok(start > 0 && end > start)
  const seg = src.slice(start, end)
  assert.match(seg, /a\.baseRevision/u, '必须接 baseRevision')
  assert.match(seg, /本次写入已拒绝/u, '冲突文案必须明说未覆盖新版')
  assert.match(seg, /revision=\$\{String\(savedRevision\)\}/u, '回执必须带当前 revision 供下一笔带')
  assert.match(seg, /下一笔请带 baseRevision/u, '回执必须告诉模型下一笔怎么带')
})
