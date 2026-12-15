/**
 * P0（断链根治）行为测试：生成入口统一补齐 refSources + upload_image manifest 记账。
 *
 * 反向变异锚：
 * - 去掉 generateAsset 入口的 attachMissingReferenceSources → 裸句柄用例失败；
 * - 去掉 uploadImage 的 recordReferenceHandle → 换名后 upload 句柄反查用例失败；
 * - 删掉 resolveReferenceSourceId 的 manifest 分支 → ② 用例失败；
 * - 删掉 pickSourceNode 的废弃/时间/id 规则 → 确定性选源用例失败。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
process.env.CANVAS_STUDIO_ENFORCE_STORYBOARD_LANDED = '0'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  attachMissingReferenceSources,
  generateAsset,
  resolveReferenceSourceId,
  uploadImage,
} from '../lib/generate.js'
import {
  resolveReferenceSummaries,
  typedRefSourcesOf,
} from '../lib/node-params.js'
import { generationStub, minimalPng } from './helpers/generation-stub.mjs'
import { ASSET_HANDLE, assetUploadBranch, lastAssetHandle, resetAssetUploadStub } from './helpers/asset-upload-stub.mjs'

async function writeManifest(dir, handles) {
  await writeFile(join(dir, 'reference-manifest.json'), JSON.stringify({ version: 2, handles, assetIds: {} }))
}

// --------------------------- resolveReferenceSourceId ---------------------------

test('P0-1 反查①：磁盘 node.filename === handle 精确命中源节点', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-ref-resolve-'))
  try {
    const registry = { assetsDir: () => dir }
    const node = { id: 'node-a', kind: 'image', url: '/canvas-studio/assets/p1/a.png', filename: 'handle-a', createdAt: 10 }
    assert.equal(await resolveReferenceSourceId(registry, 'p1', 'handle-a', [node]), 'node-a')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P0-1 反查②：源节点换名后经 manifest handles[handle] → assetKey 命中源节点', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-ref-resolve-'))
  try {
    await writeManifest(dir, { 'handle-old': 'src.png' })
    const registry = { assetsDir: () => dir }
    const renamed = {
      id: 'node-src', kind: 'image',
      url: '/canvas-studio/assets/p1/src.png',
      filename: 'healed-new-handle', // 已被自愈/重新 promote 改写
      createdAt: 100,
    }
    assert.equal(
      await resolveReferenceSourceId(registry, 'p1', 'handle-old', [renamed]),
      'node-src',
      'filename 失配时必须走 manifest → assetKey 反查命中（反向变异锚：删 manifest 分支即红）',
    )
    // 跨项目 url 不得误命中
    const otherProject = { ...renamed, id: 'node-other', url: '/canvas-studio/assets/p2/src.png' }
    assert.equal(await resolveReferenceSourceId(registry, 'p1', 'handle-old', [otherProject]), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P0-1 反查：同资产多候选按「未废弃 → createdAt 新 → id 字典序」确定性选源', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-ref-resolve-'))
  try {
    await writeManifest(dir, { 'm-handle': 'dup.png' })
    const registry = { assetsDir: () => dir }
    const base = { kind: 'image', url: '/canvas-studio/assets/p1/dup.png', filename: 'x' }
    const nodes = [
      { ...base, id: 'node-retired', retired: true, createdAt: 900 },
      { ...base, id: 'node-superseded', supersededBy: 'node-b', createdAt: 800 },
      { ...base, id: 'node-b', createdAt: 300 },
      { ...base, id: 'node-a', createdAt: 300 },
      { ...base, id: 'node-old', createdAt: 100 },
    ]
    assert.equal(await resolveReferenceSourceId(registry, 'p1', 'x', nodes), 'node-a', '未废弃 > 新者优先 > id 字典序')
    assert.equal(await resolveReferenceSourceId(registry, 'p1', 'x', [...nodes].reverse()), 'node-a', '与输入顺序无关')
    // manifest 分支同样走确定性选源（无 filename 命中）
    const manifestNodes = nodes.map((node) => ({ ...node, filename: 'renamed' }))
    assert.equal(await resolveReferenceSourceId(registry, 'p1', 'm-handle', manifestNodes), 'node-a')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P0-1 反查：无锚点句柄返回 null，不伪造来源', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-ref-resolve-'))
  try {
    const registry = { assetsDir: () => dir }
    const node = { id: 'node-a', kind: 'image', url: '/canvas-studio/assets/p1/a.png', filename: 'other', createdAt: 1 }
    assert.equal(await resolveReferenceSourceId(registry, 'p1', 'ghost-handle', [node]), null, '无 manifest / 无 filename 命中')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// --------------------------- attachMissingReferenceSources ---------------------------

test('P0-1 补齐：已有来源保留、lib: 自记自身、manifest/磁盘补缺、无锚点不写', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-ref-attach-'))
  try {
    await writeManifest(dir, { 'disk-handle': 'disk.png', 'manifest-handle': 'src.png' })
    const nodes = [
      { id: 'node-src', kind: 'image', url: '/canvas-studio/assets/p1/src.png', filename: 'healed-new-handle', createdAt: 100 },
      { id: 'node-disk', kind: 'image', url: '/canvas-studio/assets/p1/disk.png', filename: 'disk-handle', createdAt: 50 },
      { id: 'node-alt', kind: 'image', url: '/canvas-studio/assets/p1/alt.png', filename: 'alt.png', createdAt: 60 },
    ]
    const registry = {
      assetsDir: () => dir,
      readCanvas: async () => ({ version: 3, nodes }),
    }
    const params = {
      prompt: 'p',
      filename: 'disk-handle',
      filenames: ['manifest-handle', 'lib:lib-9', 'ghost-handle'],
      // 已有条目必须原样保留（即使磁盘 filename 能解析到另一个节点）
      refSources: [{ handle: 'disk-handle', sourceRef: 'node-alt' }],
    }
    await attachMissingReferenceSources(registry, 'p1', params)
    assert.deepEqual(params.refSources, [
      { handle: 'disk-handle', sourceRef: 'node-alt' },
      { handle: 'manifest-handle', sourceRef: 'node-src' },
      { handle: 'lib:lib-9', sourceRef: 'lib:lib-9' },
    ], 'ghost-handle 无锚点保持缺失；顺序稳定可重复')

    // 重复调用幂等（不重排、不新增）
    await attachMissingReferenceSources(registry, 'p1', params)
    assert.deepEqual(params.refSources, [
      { handle: 'disk-handle', sourceRef: 'node-alt' },
      { handle: 'manifest-handle', sourceRef: 'node-src' },
      { handle: 'lib:lib-9', sourceRef: 'lib:lib-9' },
    ])

    // 源节点再次换名后，落盘 generationPrompt 经显示层反查仍命中（0 假断链）
    const renamedNodes = nodes.map((node) => (node.id === 'node-src' ? { ...node, filename: 'healed-again' } : node))
    const promptJson = JSON.stringify(params)
    const summaries = resolveReferenceSummaries(['disk-handle', 'manifest-handle', 'lib:lib-9'], renamedNodes, typedRefSourcesOf(promptJson))
    assert.equal(summaries[0].node, nodes[2], '已有来源 node-alt 命中')
    assert.equal(summaries[1].node, renamedNodes[0], 'manifest 补齐来源 node-src 换名后仍命中')
    assert.equal(summaries[2].source, 'lib')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P0-1 补齐：无参考句柄时不读画布、不改参数', async () => {
  const registry = {
    assetsDir: () => {
      throw new Error('不应读盘')
    },
    readCanvas: async () => {
      throw new Error('无句柄时不得读画布')
    },
  }
  const params = { prompt: '纯文生图' }
  await attachMissingReferenceSources(registry, 'p1', params)
  assert.equal(params.refSources, undefined, '不留空数组噪音')
})

// --------------------------- generateAsset 入口 → generationPrompt ---------------------------

function stubGenerateFetch() {
  const gen = generationStub({
    contentBytes: minimalPng(1376, 768),
    output: { ordinal: 0, type: 'image', mime_type: 'image/png', content_url: '/v1/generations/x/content/0' },
  })
  globalThis.fetch = async (url, init = {}) => {
    const text = String(url)
    if (text.includes('/api/v1/health')) {
      return { ok: true, status: 200, json: async () => ({ status: 'ok' }), text: async () => '' }
    }
    const handled = gen.branch(text, init)
    if (handled !== null) return handled
    return { ok: false, status: 404 }
  }
  return gen
}

function stubRegistry(initialNodes, assetsDir) {
  const writes = []
  return {
    list: async () => [{ id: 'p1', name: 'P1', dir: assetsDir, createdAt: 1 }],
    assetsDir: () => assetsDir,
    readCanvas: async () => ({ version: 3, nodes: initialNodes }),
    writeCanvas: async (projectId, nodes) => { writes.push({ projectId, nodes: [...nodes] }) },
    appendCanvasNode: async (projectId, node) => { writes.push({ projectId, nodes: [node] }) },
    getWrites: () => writes,
  }
}

test('P0-1 行为：generateAsset 入口为裸句柄补齐 refSources，落 generationPrompt 且不进请求体', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-ref-generate-'))
  try {
    const sourceNode = {
      id: 'node-src', kind: 'image', title: '源图',
      url: '/canvas-studio/assets/p1/src.png',
      filename: 'bare-handle-1',
      x: 0, y: 0, width: 260, height: 180, createdAt: 100,
      sourceIds: [],
    }
    const registry = stubRegistry([sourceNode], dir)
    const gen = stubGenerateFetch()
    await generateAsset(registry, 'image_generate', 'p1', {
      prompt: '一只猫', filename: 'bare-handle-1',
    })
    const saved = registry.getWrites().flatMap((entry) => entry.nodes)
      .find((node) => node.generationPrompt !== undefined)
    assert.ok(saved !== undefined, '必须落一个带 generationPrompt 的新节点')
    const savedParams = JSON.parse(saved.generationPrompt)
    assert.deepEqual(savedParams.refSources, [{ handle: 'bare-handle-1', sourceRef: 'node-src' }],
      '入口补齐必须写进 generationPrompt（反向变异锚：去掉 generateAsset 入口调用即红）')
    // 请求体不得夹带显示层来源索引
    assert.ok(gen.state.createBodies.length > 0, '应发起过生成创建请求')
    for (const body of gen.state.createBodies) {
      assert.equal(JSON.stringify(body).includes('refSources'), false, 'refSources 不得进后端请求体')
    }
    // 源节点换名（自愈/promote 改写 filename）后显示层按来源节点 id 仍命中
    const renamed = { ...sourceNode, filename: 'healed-handle-v2' }
    assert.equal(
      resolveReferenceSummaries(['bare-handle-1'], [renamed], typedRefSourcesOf(saved.generationPrompt))[0].node,
      renamed,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// --------------------------- uploadImage manifest 记账 ---------------------------

test('P0-2 行为：uploadImage 对项目资产补记 manifest，源节点换名后仍能反查命中', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-ref-upload-'))
  try {
    const registry = { assetsDir: () => dir }
    await writeFile(join(dir, 'src.png'), minimalPng(8, 8))
    resetAssetUploadStub()
    globalThis.fetch = async (url, init = {}) => {
      const handled = assetUploadBranch(String(url), init)
      if (handled !== null) return handled
      return { ok: false, status: 404 }
    }
    const handle = await uploadImage('/canvas-studio/assets/p1/src.png', undefined, undefined, registry, 'p1')
    assert.equal(handle, ASSET_HANDLE(1))
    assert.equal(handle, lastAssetHandle())
    const manifest = JSON.parse(await readFile(join(dir, 'reference-manifest.json'), 'utf8'))
    assert.equal(manifest.handles[handle], 'src.png',
      'uploadImage 必须记账 handle→assetFile（反向变异锚：去掉 recordReferenceHandle 即红）')
    const renamedSource = {
      id: 'node-src', kind: 'image',
      url: '/canvas-studio/assets/p1/src.png',
      filename: 'promoted-new-handle', createdAt: 1,
    }
    assert.equal(await resolveReferenceSourceId(registry, 'p1', handle, [renamedSource]), 'node-src')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
