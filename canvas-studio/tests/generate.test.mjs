/**
 * P3 媒体生成的冒烟测试：重点覆盖节点级重试（retryOf）语义 —— 结果写回
 * 原节点（保留 id/位置/血缘），而不是追加新节点（plan §7.8 标准 2）。
 *
 * 直连 Host 侧编译产物 lib/generate.js；fetch 打桩避开真实 Drama Backend，
 * 产物下载/写盘走临时目录。运行：corepack yarn workspace canvas-studio test:smoke
 */
import { PLACEMENT_GRID } from '../lib/canvas-placement.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// 本文件只测 generate 自身行为（镜号解析 / 血缘合并 / 落位），不测故事板门禁：
// 关掉闸，避免「未落地」环境把绑镜出图的用例挡在门口（2026-10-25 起绑镜出图
// 也要求故事板已落地，见 storyboard-gate.ts）。门禁见 tests/storyboard-gate.test.mjs。
process.env.CANVAS_STUDIO_ENFORCE_STORYBOARD_LANDED = '0'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateAsset, clampDuration, operationTypeOf, overwriteNodeAsset } from '../lib/generate.js'
import { createStudioTools } from '../lib/host-tools.js'
import { NODE_CHROME_HEIGHT } from '../lib/canvas-aspect.js'
import { generationDownloadBranch, generationStub, minimalMp4, minimalPng } from './helpers/generation-stub.mjs'

// ── B2 三段式上传桩（迁移方案 2026-11-22）：presign → PUT → complete ─────────
// 旧通道 multipart /api/v1/generate/upload 已退役；所有涉及参考句柄的流程测试
// 经此分支拿到**确定性 asset id**（序号递增的 UUID 形态），断言直接引用常量。
const ASSET_HANDLE = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`
let assetUploadSeq = 0
let lastAssetHandle = ''
/** 每个用自愈句柄断言的用例开头调用：序号归一，ASSET_HANDLE(1) 恒为本用例第一次上传。 */
function resetAssetUploadSeq() {
  assetUploadSeq = 0
  lastAssetHandle = ''
}
function assetUploadBranch(text, init) {
  if (init?.method === 'POST' && text.includes('/v1/assets/presign')) {
    assetUploadSeq += 1
    lastAssetHandle = ASSET_HANDLE(assetUploadSeq)
    return {
      ok: true,
      status: 201,
      json: async () => ({
        asset: { id: lastAssetHandle, type: 'image', status: 'uploading' },
        upload_url: 'https://blob.test/put/ref',
        headers: { 'content-type': 'image/png' },
      }),
    }
  }
  if (text === 'https://blob.test/put/ref') return { ok: true, status: 200, json: async () => ({}) }
  if (init?.method === 'POST' && text.includes('/v1/assets/complete')) {
    return { ok: true, status: 200, json: async () => ({ id: lastAssetHandle, type: 'image', status: 'ready' }) }
  }
  return null
}

/** 打桩 fetch：参考图下载 / 上传 / 生成 / 产物下载。mediaBytes 可指定产物字节（CV-202 尺寸实测用例）。
 * 后端 0.5.0：视频两端点提交即 202 + job_id，状态/结果走 /api/v1/jobs/*——桩按 URL 分流。
 * 迁移 B2：素材上传走 /v1/assets/* 三段式（见 assetUploadBranch）。 */
function stubFetch(mediaUrl = 'https://media.example/out.png', mediaBytes = new Uint8Array([1, 2, 3]), genOpts = {}) {
  const calls = []
  const gen = generationStub({
    contentBytes: PNG_BYTES,
    ...genOpts,
    output: genOpts.output ?? { ordinal: 0, type: 'image', mime_type: 'image/png', content_url: '/v1/generations/x/content/0' },
  })
  const jobId = 'job-test-1'
  globalThis.fetch = async (url, init = {}) => {
    // P10 health 探针前置（legacy 8082 探针）：桩里直接放行。
    if (String(url).includes('/api/v1/health')) {
      return { ok: true, status: 200, json: async () => ({ status: 'ok' }), text: async () => '' }
    }
    const assetHandled = assetUploadBranch(String(url), init)
    if (assetHandled !== null) return assetHandled
    let body = null
    if (typeof init.body === 'string') {
      try { body = JSON.parse(init.body) } catch { body = init.body }
    }
    calls.push({ url: String(url), method: init.method ?? 'GET', body })
    const text = String(url)
    // —— 迁移 B3-2：图像/视频主链路 = 业务 API（create 202 → poll → content）。
    const genHandled = gen.branch(text, init)
    if (genHandled !== null) return genHandled
    // —— 视频异步任务：提交 202 信封 → 状态已 completed → result 给产物（下一拍即完成）。
    if (init.method === 'POST' && (text.includes('image2videofl2va') || text.includes('image2videoref2va'))) {
      return {
        ok: true,
        status: 202,
        json: async () => ({ job_id: jobId, status: 'pending', status_url: `/api/v1/jobs/${jobId}`, cancel_url: `/api/v1/jobs/${jobId}/cancel`, result_url: `/api/v1/jobs/${jobId}/result` }),
      }
    }
    if (text.includes(`/api/v1/jobs/${jobId}/result`)) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ prompt_id: jobId, filename: 'out.mp4', full_url: mediaUrl, duration: 8.5 }),
      }
    }
    if (text.includes(`/api/v1/jobs/${jobId}`)) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ job_id: jobId, status: 'completed', create_time: 1, execution_end_time: 2, execution_error: null }),
      }
    }
    if (init.method === 'POST') {
      if (text.includes('/upload')) {
        return { ok: true, json: async () => ({ filename: 'ref.png' }) }
      }
      return { ok: true, json: async () => ({ full_url: mediaUrl }) }
    }
    if (text === mediaUrl) {
      return { ok: true, arrayBuffer: async () => mediaBytes }
    }
    if (text === 'https://ref.example/a.png') {
      return { ok: true, arrayBuffer: async () => new Uint8Array([9, 9]) }
    }
    return { ok: false, status: 404 }
  }
  // 生成桩状态挂在数组属性上（保持既有「stubFetch() 返回 calls 数组」的调用面）。
  calls.gen = gen.state
  return calls
}
const isUuidHandle = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(v)

/** 业务 API 任务快照（测试桩共用）：pending 202 帧 + succeeded 终帧。 */
const GEN_PENDING = {
  id: 'cccccccc-cccc-4ccc-8ccc-000000000001', operation: 'txt2image', status: 'queued', version: 1,
  progress: 0, billing_status: 'held', terminal: false, outputs: [], error: null,
}
const GEN_DONE = {
  ...GEN_PENDING, status: 'succeeded', version: 2, progress: 100, billing_status: 'committed', terminal: true,
  result_status: 'ready',
  outputs: [{ ordinal: 0, type: 'image', mime_type: 'image/png', content_url: '/v1/generations/x/content/0', download_url: '/v1/generations/x/download/0' }],
}
// 结构合法的最小 PNG（B3-3 真机修复后 runBusinessImage 校验 PNG 完整性，桩必须回真 PNG）
const PNG_BYTES = minimalPng(1376, 768)
const GEN_DONE_VIDEO = {
  ...GEN_DONE, operation: 'image2videofl2va',
  outputs: [{ ordinal: 0, type: 'video', mime_type: 'video/mp4', content_url: '/v1/generations/x/content/0', download_url: '/v1/generations/x/download/0' }],
}
const MP4_BYTES = minimalMp4()

/** 项目注册表打桩：读到的既有文档（v3 形态）+ 记录写盘。 */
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

const REF_URL = 'https://ref.example/a.png'

test('retryOf：结果写回原节点，不追加新节点', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const prior = [{
      id: 'n1',
      kind: 'image',
      url: '/canvas-studio/assets/p1/old.png',
      title: '旧图',
      x: 40,
      y: 40,
      width: 260,
      height: 180,
      createdAt: 1000,
      origin: 'agent',
      sourceIds: ['seed-image'],
      operationType: 'image-to-image',
      // 真实逐镜关键帧的形态：绑定了分镜卡（shotNodeIds），重试时客户端把这段
      // JSON 原样回放，所以重试后仍应算「关键帧」。DD-09 起图片的「定妆 / 关键帧」
      // 分野就看这个字段（见 _assert DD-09 用例）。
      generationPrompt: '{"prompt":"旧提示","filename":"ref.png","shotNodeIds":["sb1"]}',
      error: '生成失败: HTTP 500',
    }]
    const registry = stubRegistry(prior, dir)
    const calls = stubFetch()

    const result = await generateAsset(registry, 'image_generate', 'p1', {
      prompt: '新提示',
      filename: 'ref.png',
      shotNodeIds: ['sb1'],
      retryOf: 'n1',
    })

    // 换代后多一次取票：quote 预检 + 创建 + 轮询 + download 票据 + 签名地址下载。
    assert.equal(calls.length, 5)
    const writes = registry.getWrites()
    assert.equal(writes.length, 1)
    const saved = writes[0].nodes
    assert.equal(saved.length, 1, 'retryOf 不追加新节点')
    const updated = saved[0]
    assert.equal(updated.id, 'n1', '保留原节点 id')
    assert.equal(updated.x, 40)
    assert.equal(updated.y, 40)
    assert.equal(updated.sourceIds[0], 'seed-image', '保留血缘')
    assert.equal(updated.title, '旧图', '保留标题')
    assert.equal(updated.error, undefined, '重试成功清除错误标记')
    assert.equal(updated.operationType, 'image-to-image', '绑分镜卡的图重试后仍属关键帧')
    assert.equal(updated.generationPrompt, '{"prompt":"新提示","filename":"ref.png","shotNodeIds":["sb1"]}')
    assert.ok(updated.url.startsWith('/canvas-studio/assets/p1/'), '新产物同源相对 URL')
    assert.ok(result.url.startsWith('/canvas-studio/assets/p1/'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('DD-09：图片产物的「定妆 / 关键帧」分野靠 shotRefs（Look 图不再冒充关键帧）', () => {
  // 判据与审批门禁（approval-gate.ts 的 shotBound）**同源**：同一条规则若两处各写
  // 一份，迟早一个放行一个拦。绑没绑分镜卡是唯一分野。
  assert.equal(
    operationTypeOf('image_generate', { prompt: 'x' }), 'look',
    '不绑分镜卡 = Look 阶段（基调样张 / 定妆照 / 场景概念图）',
  )
  assert.equal(
    operationTypeOf('image_generate', { prompt: 'x', shotNodeIds: ['sb1'] }), 'text-to-image',
    '绑了分镜卡且无参考图 = 文生图关键帧',
  )
  assert.equal(
    operationTypeOf('image_generate', { prompt: 'x', filename: 'ref.png', shotNodeIds: ['sb1'] }), 'image-to-image',
  )
  assert.equal(
    operationTypeOf('character_generate', { prompt: 'x' }), 'character-sheet',
    '不绑分镜卡的角色设计图 = 定妆',
  )
  assert.equal(operationTypeOf('character_generate', { prompt: 'x', shotNodeIds: ['sb1'] }), 'text-to-image')
})

test('retryOf：目标节点不存在时报错且不写盘', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const registry = stubRegistry([], dir)
    stubFetch()
    await assert.rejects(
      generateAsset(registry, 'image_generate', 'p1', { prompt: 'x', retryOf: 'ghost' }),
      /重试目标节点不存在/,
    )
    assert.equal(registry.getWrites().length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('filename 失效自愈：生成 500 时按画布节点反查本地资产重传换新名并重试一次，回写节点 filename', async () => {
  resetAssetUploadSeq()
  const dir = await mkdtemp(join(tmpdir(), 'cs-refresh-'))
  try {
    // 本地资产落盘（节点 url 指向的文件必须真实存在）。
    await writeFile(join(dir, 'local.png'), Buffer.from([7, 7, 7]))
    const node = {
      id: 'src1',
      kind: 'image',
      url: '/canvas-studio/assets/p1/local.png',
      filename: 'stale.png',
      isReference: true,
      referenceRole: 'image',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      createdAt: 1,
      origin: 'agent',
      sourceIds: [],
    }
    const registry = stubRegistry([node], dir)
    const genBodies = []
    let genCount = 0
    globalThis.fetch = async (url, init = {}) => {
      const text = String(url)
      if (text.includes('/api/v1/health')) {
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }) }
      }
      const assetHandled = assetUploadBranch(text, init)
      if (assetHandled !== null) return assetHandled
      if (init.method === 'POST' && /\/v1\/generations(\?|$)/.test(text)) {
        // 迁移 B3-2：业务 API 创建（首拍 500 = legacy 句柄失效；重传换新句柄后二拍 202）。
        genBodies.push(JSON.parse(init.body))
        genCount += 1
        if (genCount === 1) {
          return { ok: false, status: 500, text: async () => 'Internal Server Error', json: async () => ({}) }
        }
        return { ok: true, status: 202, json: async () => GEN_PENDING }
      }
      if (text.includes('/poll')) {
        return { ok: true, status: 200, json: async () => GEN_DONE }
      }
      const handled = generationDownloadBranch(text, { contentBytes: PNG_BYTES })
      if (handled !== null) return handled
      if (text.includes('/content/')) {
        return { ok: true, arrayBuffer: async () => PNG_BYTES }
      }
      if (text === 'https://media.example/out.png') {
        return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]) }
      }
      return { ok: false, status: 404 }
    }

    const result = await generateAsset(registry, 'image_generate', 'p1', {
      prompt: 'x',
      filename: 'stale.png',
    })

    assert.equal(genCount, 2, '应恰好自动重试一次')
    assert.equal(genBodies[0].inputs[0].asset_id, 'stale.png')
    assert.equal(genBodies[1].inputs[0].asset_id, ASSET_HANDLE(1), '重试应携带重传后的新句柄（asset_id）')
    assert.ok(result.url.startsWith('/canvas-studio/assets/p1/'))
    // 节点 filename 回写为新名（后续调用直达，不再触发自愈）。
    const refreshWrite = registry.getWrites().find((w) => w.nodes.some((n) => n.id === 'src1' && n.filename === ASSET_HANDLE(1)))
    assert.ok(refreshWrite, '节点 filename 应回写为新名')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('filename 失效自愈：反查不中（无对应节点 / 本地资产缺失）时保留原始错误且不重试', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-nofallback-'))
  try {
    const registry = stubRegistry([], dir) // 无节点可反查，也无 sourceUrls
    let genCount = 0
    globalThis.fetch = async (url, init = {}) => {
      const text = String(url)
      if (text.includes('/api/v1/health')) {
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }) }
      }
      if (init.method === 'POST' && /\/v1\/generations(\?|$)/.test(text)) {
        genCount += 1
        return { ok: false, status: 500, text: async () => 'Internal Server Error', json: async () => ({}) }
      }
      return { ok: false, status: 404 }
    }

    await assert.rejects(
      generateAsset(registry, 'image_generate', 'p1', { prompt: 'x', filename: 'ghost.png' }),
      (error) => {
        // C-4：自愈无对象时不再裸抛后端 502——包一层可行动解释，原始报错保留尾部。
        assert.match(error.message, /参考文件句柄已失效/)
        assert.match(error.message, /重新上传该素材取得新句柄/)
        assert.match(error.message, /HTTP 500/, '原始报错（结构化状态码）保留在消息尾部供排查')
        return true
      },
    )
    assert.equal(genCount, 1, '无可重传资产时不应重试')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-238：0.5.0 后端 502+detail 形态（消息无 HTTP 字样）同样触发参考图自愈——视频提交路径', async () => {
  resetAssetUploadSeq()
  const dir = await mkdtemp(join(tmpdir(), 'cs-refresh502-'))
  try {
    await writeFile(join(dir, 'local.png'), Buffer.from([7, 7, 7]))
    const node = {
      id: 'src1',
      kind: 'image',
      url: '/canvas-studio/assets/p1/local.png',
      filename: 'stale.png',
      isReference: true,
      referenceRole: 'image',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      createdAt: 1,
      origin: 'agent',
      sourceIds: [],
    }
    const registry = stubRegistry([node], dir)
    const genBodies = []
    let genCount = 0
    let submitOk = 0
    globalThis.fetch = async (url, init = {}) => {
      const text = String(url)
      if (text.includes('/api/v1/health')) {
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }) }
      }
      const assetHandled = assetUploadBranch(text, init)
      if (assetHandled !== null) return assetHandled
      if (init.method === 'POST' && /\/v1\/generations(\?|$)/.test(text)) {
        // 迁移 B3-2：业务 API 创建——参考句柄失效 → 404 not_found（结构化 code；
        // isBadReferenceError 按 httpStatus 判定，与旧「502+detail 无 HTTP 字样」同防）。
        genBodies.push(JSON.parse(init.body))
        genCount += 1
        if (genCount === 1) {
          // 首拍 = legacy 句柄失效（404 not_found）；自愈换句柄后二拍成功
          //（新引擎不自动重试 POST，重试即自愈换键）。
          return { ok: false, status: 404, json: async () => ({ error: { code: 'not_found', message: 'asset missing' } }), text: async () => '' }
        }
        submitOk += 1
        return { ok: true, status: 202, json: async () => GEN_PENDING }
      }
      if (text.includes('/poll')) {
        return { ok: true, status: 200, json: async () => GEN_DONE_VIDEO }
      }
      const handled = generationDownloadBranch(text, { contentBytes: MP4_BYTES })
      if (handled !== null) return handled
      if (text.includes('/content/')) {
        // 视频终态快照：旧兼容端点若被误命中，也必须回结构合法的 mp4。
        return { ok: true, arrayBuffer: async () => MP4_BYTES }
      }
      return { ok: false, status: 404 }
    }

    const result = await generateAsset(registry, 'video_generate', 'p1', {
      prompt: 'x',
      filename: 'stale.png',
      duration: 5,
    })

    assert.equal(genCount, 2, '首拍失效 + 自愈换句柄重拍，共两次（新引擎不自动重试 POST）')
    assert.equal(genBodies[0].inputs[0].asset_id, 'stale.png')
    assert.equal(genBodies[1].inputs[0].asset_id, ASSET_HANDLE(1), '自愈后的提交应携带重传的新句柄（asset_id）')
    assert.ok(submitOk >= 1, '重试应提交成功（202 任务信封）')
    assert.ok(result.url.startsWith('/canvas-studio/assets/p1/'), '视频应成功落盘')
    const refreshWrite = registry.getWrites().find((w) => w.nodes.some((n) => n.id === 'src1' && n.filename === ASSET_HANDLE(1)))
    assert.ok(refreshWrite, '节点 filename 应回写为新名')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('血缘自动反查：filename 命中素材节点时自动补 sourceIds（不依赖 sourceUrls），与 URL 反查去重合并', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const prior = [{
      id: 'src1',
      kind: 'image',
      url: '/canvas-studio/assets/p1/src.png',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      createdAt: 1,
      origin: 'manual',
      sourceIds: [],
      filename: 'ref.png',
    }]
    const registry = stubRegistry(prior, dir)
    stubFetch()

    // agent 没填 sourceUrls，仅凭 filename 也应还原血缘；同时填了相同的
    // sourceUrls 时两者应去重为一条边。
    await generateAsset(registry, 'image_generate', 'p1', {
      prompt: '一只猫',
      filename: 'ref.png',
      sourceUrls: ['/canvas-studio/assets/p1/src.png'],
    })

    const saved = registry.getWrites()[0].nodes[0]
    assert.deepEqual(saved.sourceIds, ['src1'], 'filename 反查 + URL 反查去重合并')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-031 视频继承分镜卡：video_generate 漏传 shotRefs 时自动并入关键帧所属分镜卡', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    // 分镜卡（submit_storyboard_for_approval 拆卡产物）+ 已连卡的关键帧。
    const prior = [
      {
        id: 'card1',
        kind: 'text',
        title: '分镜 2 · 特写',
        x: 0,
        y: 0,
        width: 360,
        height: 220,
        createdAt: 1,
        origin: 'agent',
        sourceIds: [],
        toolName: 'submit_storyboard_for_approval',
        operationType: 'storyboard',
      },
      {
        id: 'kf1',
        kind: 'image',
        url: '/canvas-studio/assets/p1/kf.png',
        x: 400,
        y: 0,
        width: 480,
        height: 270,
        createdAt: 2,
        origin: 'agent',
        sourceIds: ['card1'],
        filename: 'kf-drama.png',
        toolName: 'image_generate',
        operationType: 'image-to-image',
      },
    ]
    const registry = stubRegistry(prior, dir)
    stubFetch()

    // 模型只传了 filename（关键帧），漏传 shotRefs —— 视频仍应同时连关键帧
    // 与分镜卡；关键帧挂在非分镜卡上游（如创意节点）时不扩散。
    await generateAsset(registry, 'video_generate', 'p1', {
      prompt: '镜头推进',
      filename: 'kf-drama.png',
      duration: 5,
    })

    // CV-079：有分镜卡血缘 → 整表写盘（含组），视频节点按 id 查找。
    const write = registry.getWrites().at(-1)
    const saved = write.nodes.find((node) => node.kind === 'video')
    assert.ok(saved !== undefined, '视频节点已落盘')
    assert.deepEqual(saved.sourceIds, ['kf1', 'card1'], '关键帧 + 自动继承的分镜卡')
    // CV-079：自动建「分镜 2 · 素材」组并入（历史节点不被追溯拉组）。
    const group = write.nodes.find((node) => node.kind === 'group')
    assert.ok(group !== undefined, '自动建组')
    assert.equal(saved.parentId, group.id)
    assert.equal(group.title, '分镜 2 · 素材')
    assert.ok(write.nodes.find((node) => node.id === 'kf1').parentId === undefined, '存量关键帧不追溯拉组')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('普通生成：追加新节点并带 generationPrompt', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const registry = stubRegistry([], dir)
    stubFetch()
    await generateAsset(registry, 'image_generate', 'p1', { prompt: '一只猫' })
    const writes = registry.getWrites()
    assert.equal(writes.length, 1)
    const node = writes[0].nodes[0]
    assert.equal(node.kind, 'image')
    assert.equal(node.generationPrompt, '{"prompt":"一只猫"}')
    assert.equal(node.origin, 'agent')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
test('clampDuration：钳制到 [5,15]（CV-526 生成路线统一 5s 下限），默认值生效', () => {
  assert.equal(clampDuration(undefined, 5), 5)
  assert.equal(clampDuration(undefined, 10), 10)
  assert.equal(clampDuration(8, 10), 8)
  assert.equal(clampDuration(30, 10), 15)
  assert.equal(clampDuration(0.4, 10), 5)
})

test('video_composite 双图走首尾帧插值（fl2va）端点，时长被钳制', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const calls = stubFetch('https://media.example/out.mp4')
    const registry = stubRegistry([], dir)
    await generateAsset(registry, 'video_composite', 'p1', {
      prompt: 'x',
      aspectRatio: '16:9',
      duration: 30,
      filenames: ['a.png', 'b.png'],
    })
    const gen = calls.gen.createBodies[0]
    assert.ok(gen, '缺少业务 API 创建请求')
    assert.equal(gen.operation, 'image2videofl2va', `期望 fl2va，实际 ${gen.operation}`)
    const node = registry.getWrites()[0].nodes[0]
    assert.equal(node.duration, 15)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('api.md 契约：video_generate → image2videofl2va 首帧模式（image1=filename、aspect/megapixels、整数时长）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const calls = stubFetch('https://media.example/out.mp4')
    await generateAsset(stubRegistry([], dir), 'video_generate', 'p1', {
      prompt: 'p', aspectRatio: '16:9', duration: 8.6, filename: 'bg.png',
    })
    const gen = calls.gen.createBodies[0]
    assert.ok(gen, '缺少业务 API 创建请求')
    assert.equal(gen.model, 'video.minimax_h3')
    assert.equal(gen.operation, 'image2videofl2va')
    assert.equal(gen.input.prompt, 'p')
    assert.equal(gen.input.aspect, '16:9')
    assert.equal(gen.input.megapixels, 2) // defaultVideoResolution = 1080p → 2.0MP（2026-12-21 首页改版默认档）
    assert.deepEqual(gen.inputs.map((i) => `${i.role}:${i.ordinal}`), ['image:1'], '首帧 = ordinal 1')
    assert.equal(gen.inputs[0].asset_id, 'bg.png')
    assert.equal(gen.input.duration, 9) // clampDuration(8.6,5)→9
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('api.md 契约：video_generate 无 filename → image2videofl2va 文生视频（无 image1/image2）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const calls = stubFetch('https://media.example/out.mp4')
    await generateAsset(stubRegistry([], dir), 'video_generate', 'p1', {
      prompt: 'p', aspectRatio: '9:16', duration: 5,
    })
    const gen = calls.gen.createBodies[0]
    assert.ok(gen, '缺少业务 API 创建请求')
    assert.equal(gen.operation, 'image2videofl2va')
    assert.equal(gen.input.aspect, '9:16')
    assert.deepEqual(gen.inputs, [], '纯文生视频不带任何引用')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('api.md 契约：video_composite 双图 → image2videofl2va 请求体（aspect/megapixels/首尾帧）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const calls = stubFetch('https://media.example/out.mp4')
    await generateAsset(stubRegistry([], dir), 'video_composite', 'p1', {
      prompt: 'p', aspectRatio: '9:16', duration: 6, filenames: ['a.png', 'b.png'],
    })
    const gen = calls.gen.createBodies[0]
    assert.ok(gen, '缺少业务 API 创建请求')
    assert.equal(gen.operation, 'image2videofl2va')
    assert.equal(gen.input.aspect, '9:16')
    assert.equal(gen.input.megapixels, 2) // defaultVideoResolution = 1080p → 2.0MP（2026-12-21 首页改版默认档）
    assert.equal(gen.input.duration, 6)
    assert.deepEqual(gen.inputs.map((i) => `${i.role}:${i.asset_id}:${i.ordinal}`), [
      'image:a.png:1', 'image:b.png:2',
    ], '双图 = 首帧/尾帧（ordinal 1/2）')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('api.md 契约：video_composite 多图 → image2videoref2va（image1..imageN、aspect/megapixels）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const calls = stubFetch('https://media.example/out.mp4')
    await generateAsset(stubRegistry([], dir), 'video_composite', 'p1', {
      prompt: 'p', aspectRatio: '16:9', duration: 10, filenames: ['a.png', 'b.png', 'c.png'],
    })
    const gen = calls.gen.createBodies[0]
    assert.ok(gen, '缺少业务 API 创建请求')
    assert.equal(gen.operation, 'image2videoref2va')
    assert.equal(gen.input.aspect, '16:9')
    assert.equal(gen.input.megapixels, 2) // defaultVideoResolution = 1080p → 2.0MP（2026-12-21 首页改版默认档）
    assert.equal(gen.input.duration, 10)
    assert.deepEqual(gen.inputs.map((i) => `${i.role}:${i.asset_id}:${i.ordinal}`), [
      'image:a.png:1', 'image:b.png:2', 'image:c.png:3',
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('api.md 契约：上传表单文件名唯一且不含空格括号（避免后端去重后缀破坏下游）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-generate-'))
  try {
    const calls = stubFetch('https://media.example/out.png')
    await generateAsset(stubRegistry([], dir), 'image_generate', 'p1', { prompt: 'x' })
    // image_generate 无参考图不上传；直接走 uploadImage 需要参考图下载路径。
    const { uploadImage } = await import('../lib/generate.js')
    const filename = await uploadImage('https://ref.example/a.png')
    assert.match(filename, /^[\w.\-]+$/u, `文件名含不安全字符: ${filename}`)
    assert.ok(!calls.some((call) => String(call.url).includes('image2videomsr')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CR-011：参考图下载 SSRF 防护——受限网段 / 非 http(s) 直接拒绝', async () => {
  const { uploadImage } = await import('../lib/generate.js')
  stubFetch()
  const blocked = [
    'http://127.0.0.1:9999/x.png', // 环回（含补全端口的相对路径注入面）
    'http://169.254.169.254/latest/meta-data/', // 云元数据
    'http://10.0.0.5/x.png', // A 私网
    'http://192.168.1.1/x.png', // C 私网
    'http://172.16.1.1/x.png', // B 私网
    'http://localhost:8080/x.png', // localhost 主机名
    'ftp://example.com/x.png', // 非 http(s)
  ]
  for (const bad of blocked) {
    await assert.rejects(() => uploadImage(bad), /下载地址不安全/u, `应拒绝: ${bad}`)
  }
})

test('CR-011：参考图本地读取白名单——资产库外路径 / file:// 拒绝', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-ssrf-'))
  try {
    const { ProjectRegistry } = await import('../lib/projects.js')
    const registry = new ProjectRegistry(dir)
    await registry.list() // 建立缓存，避免 dirOf 回退路径节外生枝
    const { uploadImage } = await import('../lib/generate.js')
    stubFetch()
    await assert.rejects(() => uploadImage('/etc/passwd', undefined, undefined, registry), /超出资产库范围/u)
    await assert.rejects(() => uploadImage('file:///etc/passwd', undefined, undefined, registry), /超出资产库范围/u)
    // 资产库内文件放行：写入一个文件后用绝对路径引用应能读到（下载路径的
    // 白名单语义），此处不触发网络 fetch。
    const inAsset = join(dir, 'projects', 'x', 'assets', 'ok.png')
    await mkdir(join(dir, 'projects', 'x', 'assets'), { recursive: true })
    await writeFile(inAsset, 'OK')
    const filename = await uploadImage(inAsset, undefined, undefined, registry)
    assert.match(filename, /^[\w.\-]+$/u, `资产库内文件应可上传: ${filename}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CR-010：产物下载字节超限报中文错误（流式上限，非整读）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-cap-'))
  try {
    // 打桩一个「带 body 流」的响应，返回超过图片档上限（32MB）的字节。
    globalThis.fetch = async (url) => {
      if (String(url).includes('/api/v1/health')) {
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }), text: async () => '' }
      }
      const body = new ReadableStream({
        start(controller) {
          // 分块推 33MB，让流式读取在累加过程中触发超限。
          const chunk = new Uint8Array(1024 * 1024)
          for (let i = 0; i < 33; i++) controller.enqueue(chunk)
          controller.close()
        },
      })
      return { ok: true, body }
    }
    const { uploadImage } = await import('../lib/generate.js')
    await assert.rejects(() => uploadImage('https://example.com/big.png'), /体积超过上限/u)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P8.1 → CV-241 契约：saveLocalAsset 落盘返回同源 URL + assetFile（不触发 promote）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-upload-'))
  try {
    const calls = stubFetch('https://media.example/out.png')
    const { saveLocalAsset } = await import('../lib/generate.js')
    const dataBase64 = Buffer.from([1, 2, 3, 4, 5]).toString('base64')
    const result = await saveLocalAsset(stubRegistry([], dir), 'p1', 'photo.png', dataBase64)
    // 返回结构：同源相对 URL + 磁盘文件名（**不再**同步拿 Drama filename —— 上传
    // 路径永不 promote，提升由消费侧惰性兜底；CV-241 §5.4）。
    assert.match(result.url, /^\/canvas-studio\/assets\/p1\/[\w.\-]+\.png$/u, `URL 非同源相对路径: ${result.url}`)
    assert.match(result.assetFile, /^[\w.\-]+\.png$/u, `assetFile 应为磁盘文件名: ${result.assetFile}`)
    // 快速段不得发起任何 Drama 上传（upload/promote 均不出现）。
    assert.equal(
      calls.filter((call) => String(call.url).includes('/upload') || String(call.url).includes('/promote')).length,
      0,
      'saveLocalAsset 不得触发 Drama 上传（上传路径永不同步 promote）',
    )
    // 本地写盘：assets 目录存在该文件。
    const { readdir } = await import('node:fs/promises')
    const files = await readdir(dir)
    assert.ok(files.some((file) => file.endsWith('.png')), `assets 未写盘: ${files.join(',')}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-241：saveLocalAsset 未知扩展名直接拒绝（不再静默回退 .png）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-upload-reject-'))
  try {
    stubFetch('https://media.example/out.png')
    const { saveLocalAsset } = await import('../lib/generate.js')
    const dataBase64 = Buffer.from([1, 2, 3]).toString('base64')
    await assert.rejects(
      () => saveLocalAsset(stubRegistry([], dir), 'p1', 'payload.exe', dataBase64),
      (err) => err.code === 'CS-USER-ERR' && /不支持的文件类型/u.test(err.message),
      '未知扩展名必须拒绝并给出可读中文',
    )
    // 无扩展名同样拒绝。
    await assert.rejects(
      () => saveLocalAsset(stubRegistry([], dir), 'p1', 'noextension', dataBase64),
      (err) => err.code === 'CS-USER-ERR',
      '无扩展名必须拒绝',
    )
    const { readdir } = await import('node:fs/promises')
    const files = await readdir(dir)
    assert.equal(files.length, 0, `拒绝的文件不得写盘，实际: ${files.join(',')}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-241：saveLocalAsset 四类白名单扩展名均可落盘且后缀正确', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-upload-kinds-'))
  try {
    stubFetch('https://media.example/out.png')
    const { saveLocalAsset } = await import('../lib/generate.js')
    const dataBase64 = Buffer.from([1, 2, 3]).toString('base64')
    const cases = [
      ['shot.PNG', /\.png$/u],
      ['track.mp3', /\.mp3$/u],
      ['notes.txt', /\.txt$/u],
      ['clip.webm', /\.webm$/u],
    ]
    for (const [name, pattern] of cases) {
      const result = await saveLocalAsset(stubRegistry([], dir), 'p1', name, dataBase64)
      assert.match(result.assetFile, pattern, `${name} 落盘后缀不匹配: ${result.assetFile}`)
      assert.match(result.url, /^\/canvas-studio\/assets\/p1\//u, `${name} URL 非同源`)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})


test('P8.1 端到端：真实 PNG 字节经 bytesToBase64 编码后落盘字节完全一致', async () => {
  // 验收 bug 回归：PNG magic（0x89 0x50 0x4E 0x47 0x0D 0x0A 0x1A 0x0A）+ 高位字节
  // 经过「client bytesToBase64 → Host saveLocalAsset base64 解码 → 写盘」后，
  // 落盘字节必须与原始字节 1:1 一致。否则 <img> 会因 PNG 头错位触发 onerror。
  const PNG_LIKE = Buffer.from([
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
    0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0xEA, 0x80, 0x81, 0x82, 0x83, 0xFE, 0xFF, 0xC0,
    0xA0, 0xB0, 0x90, 0xFF,
  ])
  const { bytesToBase64 } = await import('../lib/encoding.js')
  const { saveLocalAsset } = await import('../lib/generate.js')
  const { readFile } = await import('node:fs/promises')
  const dir = await mkdtemp(join(tmpdir(), 'cs-png-roundtrip-'))
  try {
    stubFetch('https://media.example/out.png')
    const dataBase64 = bytesToBase64(new Uint8Array(PNG_LIKE))
    const { url } = await saveLocalAsset(stubRegistry([], dir), 'p1', 'photo.png', dataBase64)
    const file = url.split('/').pop()
    const onDisk = await readFile(join(dir, file))
    assert.equal(onDisk.length, PNG_LIKE.length, '落盘字节数不一致')
    for (let i = 0; i < PNG_LIKE.length; i += 1) {
      assert.equal(onDisk[i], PNG_LIKE[i], `第 ${i} 字节不一致`)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-189 契约：image_generate 多参考（4 张）→ image2image 端点映射 image1~image4', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-imgref-'))
  try {
    const calls = stubFetch('https://media.example/out.png')
    await generateAsset(stubRegistry([], dir), 'image_generate', 'p1', {
      prompt: '融合四张参考图',
      aspectRatio: '1:1',
      filenames: ['r1.png', 'r2.png', 'r3.png', 'r4.png'],
    })
    // 迁移 B3-2：业务 API 契约 —— model/operation 路由 + inputs[]（role/ordinal）。
    const gen = calls.gen.createBodies[0]
    assert.ok(gen, '缺少业务 API 创建请求')
    assert.equal(gen.model, 'image.qwen-image-2.1', '带参考 → Qwen 图生图（目录唯一 image2image 声明者）')
    assert.equal(gen.operation, 'image2image')
    assert.equal(gen.input.prompt, '融合四张参考图')
    assert.deepEqual(gen.inputs.map((i) => `${i.role}:${i.asset_id}:${i.ordinal}`), [
      'image:r1.png:1', 'image:r2.png:2', 'image:r3.png:3', 'image:r4.png:4',
    ])
    assert.ok(gen.input.width > 0 && gen.input.height > 0, '缺少尺寸参数')
    // 多参考走图生图，绝不落纯文生图模型。
    assert.ok(gen.model !== 'image.krea2', '多参考误走 Krea2 文生图')
    // 单 filename 仍兼容：应与 filenames 互斥回退。
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-189 契约：image_generate filenames 超过 4 张只取前 4 张并告警', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-imgref2-'))
  try {
    const calls = stubFetch('https://media.example/out.png')
    const result = await generateAsset(stubRegistry([], dir), 'image_generate', 'p1', {
      prompt: 'p',
      filenames: ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'],
    })
    const gen = calls.gen.createBodies[0]
    assert.ok(gen, '缺少业务 API 创建请求')
    assert.deepEqual(gen.inputs.map((i) => i.asset_id), ['a.png', 'b.png', 'c.png', 'd.png'],
      '只取前 4 张（image2image 规格上限 4）')
    assert.equal(gen.inputs.length, 4, '超出 4 张应被截断')
    assert.ok(
      (result.warnings ?? []).some((w) => w.includes('最多 4 张生效') && w.includes('e.png')),
      '超限应显式告警并点名被忽略的文件',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P8.2 契约：image_generate 单 filename 仍走 image2image（inputs 1 项），不触发纯文生图', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-imgref3-'))
  try {
    const calls = stubFetch('https://media.example/out.png')
    await generateAsset(stubRegistry([], dir), 'image_generate', 'p1', {
      prompt: 'p',
      filename: 'solo.png',
    })
    const gen = calls.gen.createBodies[0]
    assert.ok(gen, '单 filename 应走 image2image')
    assert.deepEqual(gen.inputs.map((i) => `${i.role}:${i.asset_id}`), ['image:solo.png'])
    assert.equal(gen.model, 'image.qwen-image-2.1')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-202 pngSizeOf：PNG IHDR 实测像素；非 PNG / 短字节 / 零尺寸返回 null', async () => {
  const { pngSizeOf } = await import('../lib/generate.js')
  const head = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x03, 0x00,
    0x08, 0x06, 0x00, 0x00, 0x00,
  ])
  assert.deepEqual(pngSizeOf(head), { width: 1024, height: 768 })
  assert.equal(pngSizeOf(new Uint8Array([1, 2, 3])), null, '非 PNG magic 返回 null')
  assert.equal(pngSizeOf(new Uint8Array(10)), null, '字节过短返回 null')
  const zero = new Uint8Array(40)
  zero[0] = 0x89; zero[1] = 0x50; zero[2] = 0x4e; zero[3] = 0x47
  assert.equal(pngSizeOf(zero), null, '宽高为 0 视为非法返回 null')
})

test('2026-09-11 收敛：inpaint / style_transfer / storyboard_generate / storyboard_split 已彻底删除', async () => {
  const { DRAMA_ENDPOINTS } = await import('../lib/config.js')
  for (const key of ['inpaint', 'styleTransfer', 'storyboard', 'spliteGrid']) {
    assert.equal(key in DRAMA_ENDPOINTS, false, `DRAMA_ENDPOINTS 不应再保留 ${key}`)
  }

  const gen = await import('../lib/generate.js')
  assert.equal(gen.splitStoryboard, undefined, 'splitStoryboard 应随 storyboard_split 一并删除')
  assert.equal(gen.gridDims, undefined, 'gridDims 应随 storyboard_split 一并删除')

  const { createStudioTools } = await import('../lib/host-tools.js')
  const dir = await mkdtemp(join(tmpdir(), 'cs-removed-'))
  try {
    const names = createStudioTools(stubRegistry([], dir), 0).map((tool) => tool.name)
    // 迁移 B3-2（拍板 ①）：image_fix（Boogu 改字）随后端 8082 一并下线——新目录无承载模型。
    for (const gone of ['inpaint', 'style_transfer', 'storyboard_generate', 'storyboard_split', 'image_fix']) {
      assert.ok(!names.includes(gone), `${gone} 不应再注册（共 ${names.length} 个工具）`)
    }
    // 反证：删除只针对这批，其余工具必须还在。
    for (const kept of ['image_generate', 'character_sheet', 'video_generate', 'video_composite', 'music_generation', 'compose_video', 'qc_shot']) {
      assert.ok(names.includes(kept), `${kept} 不应被误删`)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/**
 * 工具执行上下文（会话 cwd 绑定项目目录）。
 *
 * `concludeTurn` 是 dsh `ToolRunContext` 的**必需**成员 —— 提交审批的工具靠它在
 * 提交那一刻终止 agent 回合（DD-09 审批门）。打桩必须带上，否则 submit_* 系列
 * 会以 `exec.concludeTurn is not a function` 失败，而那条报错与审批语义毫无关系。
 * 真正的行为断言在 tests/approval-notice.test.mjs（会用这个回调记录是否被调用）。
 */
const EXEC = (cwd) => ({ agent: { session: { header: { cwd } } }, signal: AbortSignal.timeout(5000), concludeTurn: () => {} })

test('落点策略：新节点排在其血缘来源节点的右侧（y 对齐来源，无来源回退网格）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-place-'))
  try {
    const prior = [{
      id: 'src1',
      kind: 'image',
      url: '/canvas-studio/assets/p1/src.png',
      x: 40,
      y: 40,
      width: 260,
      height: 180,
      createdAt: 1,
      origin: 'manual',
      sourceIds: [],
      filename: 'ref.png',
    }]
    const registry = stubRegistry(prior, dir)
    stubFetch()

    // 有来源（filename 反查命中）：新节点应排在来源右缘 + 间距，y 对齐来源。
    await generateAsset(registry, 'image_generate', 'p1', { prompt: 'x', filename: 'ref.png' })
    const placed = registry.getWrites()[0].nodes[0]
    assert.ok(placed.x >= 40 + 260 + 60, `来源右侧落位（实际 x=${placed.x}）`)
    assert.equal(placed.y, 40, 'y 对齐来源节点')
    // CV-028 → CV-508：写进节点框的是**画面 + 镜头条 chrome**（frameSizeOf）。
    // 档位固定规则下画面 = 该素材所在档的固定尺寸（本用例的替身产物随档位表走：
    // 图片默认 720P ⇒ 1376×768，比例 ≈16:9 ⇒ 横档 768×432），多出来的 48px
    // 是头/脚。断言带上 chrome 而不是把 480 抄进来，是为了让「chrome 改了」
    // 这件事在测试里显形，而不是变成一个要手动对数字的谜。
    assert.equal(placed.width, 768, '显示框 = 横档固定媒体区宽')
    assert.equal(placed.height, 432 + NODE_CHROME_HEIGHT, '显示框 = 画面 432 + 镜头条 chrome')
    assert.equal(placed.mediaWidth, 1376, 'mediaWidth 保留真实分辨率（替身产物像素）')
    assert.equal(placed.mediaHeight, 768, 'mediaHeight 保留真实分辨率（替身产物像素）')

    // 无来源：回退网格空位（既有 1 个无 filename 节点 → index=1 → 第二格）。
    const registryEmpty = stubRegistry([{ ...prior[0], filename: undefined }], dir)
    stubFetch()
    await generateAsset(registryEmpty, 'image_generate', 'p1', { prompt: 'y' })
    const grid = registryEmpty.getWrites()[0].nodes[0]
    assert.equal(grid.x, PLACEMENT_GRID.origin + PLACEMENT_GRID.stepX, '无来源回退网格（第二列）')
    assert.equal(grid.y, 40)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('shotRefs：关键帧自动关联分镜卡（镜号解析、血缘合并、右侧落位；未知引用报错）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-shotref-'))
  try {
    const prior = [
      {
        id: 'shot1',
        kind: 'text',
        title: '分镜 1 · 特写',
        text: '【镜 1】特写 · 固定 · 5s',
        x: 460,
        y: 40,
        width: 360,
        height: 220,
        createdAt: 1,
        origin: 'agent',
        sourceIds: ['brief1'],
        toolName: 'submit_storyboard_for_approval',
        operationType: 'storyboard',
      },
      {
        id: 'shot2',
        kind: 'text',
        title: '分镜 2 · 中景',
        text: '【镜 2】中景',
        x: 860,
        y: 40,
        width: 360,
        height: 220,
        createdAt: 2,
        origin: 'agent',
        sourceIds: ['brief1'],
        toolName: 'submit_storyboard_for_approval',
        operationType: 'storyboard',
      },
    ]
    const registry = stubRegistry(prior, dir)
    // P7 门禁读工作流：放手跑状态直接放行。
    registry.getProject = async () => ({ id: 'p1', workflow: { mode: 'auto', state: 'executing' } })
    stubFetch()
    const tools = createStudioTools(registry, 3000)
    const imgGen = tools.find((tool) => tool.name === 'image_generate')

    // 镜号简写「分镜 1」应解析为 shot1（不误命中 分镜 10）。
    await imgGen.execute({ prompt: '镜1关键帧', shotRefs: ['分镜 1'] }, EXEC(dir))
    const write = registry.getWrites().at(-1)
    const saved = write.nodes.find((node) => node.kind === 'image')
    assert.ok(saved.sourceIds.includes('shot1'), '血缘并入分镜卡')
    assert.ok(saved.x >= 460 + 360 + 60, `排在分镜卡右侧（实际 x=${saved.x}）`)
    assert.equal(saved.y, 40, 'y 对齐分镜卡')
    // CV-080：按镜号命名。
    assert.equal(saved.title, '分镜 1 · 关键帧')
    // CV-079：自动建「分镜 N · 素材」组，节点 parentId 指向组。
    const group = write.nodes.find((node) => node.kind === 'group')
    assert.ok(group, '自动建组')
    assert.equal(saved.parentId, group.id, '节点入组')
    assert.equal(group.title, '分镜 1 · 素材')
    assert.deepEqual(group.sourceIds, ['shot1'], '组记住所属分镜卡')
    assert.ok(group.x <= saved.x && group.y <= saved.y, '组框包住成员（左上）')
    assert.ok(group.x + group.width >= saved.x + saved.width, '组框包住成员（右）')

    // 未知引用给出可操作报错。
    await assert.rejects(
      imgGen.execute({ prompt: 'x', shotRefs: ['分镜 9'] }, EXEC(dir)),
      /未找到/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-079 attachShotGroup：组已存在时并入并扩框（不重复建组）', async () => {
  const { attachShotGroup } = await import('../lib/generate.js')
  const shotCard = {
    id: 'shot1', kind: 'text', title: '分镜 1 · 特写', text: '',
    x: 0, y: 0, width: 360, height: 220, createdAt: 1, origin: 'agent',
    sourceIds: [], toolName: 'submit_storyboard_for_approval', operationType: 'storyboard',
  }
  const keyframe = {
    id: 'kf1', kind: 'image', url: '/u/1.png', title: '分镜 1 · 关键帧',
    x: 500, y: 40, width: 270, height: 480, createdAt: 2, origin: 'agent',
    sourceIds: ['shot1'], parentId: 'grp-kf1', toolName: 'image_generate',
    operationType: 'text-to-image',
  }
  const group = {
    id: 'grp-kf1', kind: 'group', title: '分镜 1 · 素材',
    x: 488, y: 28, width: 294, height: 504, createdAt: 3, origin: 'agent',
    sourceIds: ['shot1'], zIndex: -1,
  }
  const video = {
    id: 'v1', kind: 'video', url: '/u/2.mp4', title: '分镜 1 · 视频',
    x: 800, y: 40, width: 270, height: 480, createdAt: 4, origin: 'agent',
    sourceIds: ['shot1', 'kf1'], toolName: 'video_generate',
    operationType: 'image-to-video',
  }
  const out = attachShotGroup([shotCard, keyframe, group], shotCard, video)
  // 节点数不变（3 原有 + 新视频 = 4，无重复组）。
  assert.equal(out.length, 4)
  assert.equal(out.filter((node) => node.kind === 'group').length, 1, '不重复建组')
  const merged = out.find((node) => node.kind === 'group')
  assert.equal(merged.id, 'grp-kf1', '复用既有组')
  const saved = out.find((node) => node.id === 'v1')
  assert.equal(saved.parentId, 'grp-kf1', '新节点并入组')
  // 组框扩到包含新视频：宽 ≥ 488→1070 的一段。
  assert.ok(merged.x + merged.width >= video.x + video.width, '组框扩到新成员')
  assert.ok(merged.width > group.width, '组框变大')
  // CV-177：几何唯一口径是 canvas-view 的 groupBoxOf —— 顶部必须让出抓取带
  // （存进来的老组是「成员包围盒 + 12px」，并入新成员时一并按新几何重算）。
  const { GROUP_HEAD_HEIGHT, GROUP_PADDING } = await import('../lib/canvas-view.js')
  assert.equal(merged.y, 40 - GROUP_PADDING - GROUP_HEAD_HEIGHT, '顶部让出内边距 + 抓取带')
  assert.equal(merged.height, 480 + GROUP_PADDING * 2 + GROUP_HEAD_HEIGHT, '高度含抓取带')
})

test('CV-080 mediaNodeTitle：分镜卡镜号优先（关键帧/视频），无镜号回退提示词摘要', async () => {
  const { mediaNodeTitle, promptSummary } = await import('../lib/generate.js')
  // 镜号命名：分镜卡标题解析出镜号。
  assert.equal(
    mediaNodeTitle({ isVideo: false, shotTitles: ['分镜 2 · 中景', '分镜 1 · 特写'], prompt: '牧场奶牛特写' }),
    '分镜 2 · 关键帧',
  )
  assert.equal(
    mediaNodeTitle({ isVideo: true, shotTitles: ['分镜 3 · 特写'], prompt: '' }),
    '分镜 3 · 视频',
  )
  // 无分镜卡 → 提示词摘要（压平空白，超 12 字截断加省略号）。
  assert.equal(mediaNodeTitle({ isVideo: false, shotTitles: [], prompt: '极简科技风  陀螺仪\n产品图' }), '极简科技风 陀螺仪 产品…')
  assert.equal(mediaNodeTitle({ isVideo: false, shotTitles: [], prompt: '短标题' }), '短标题')
  // 分镜卡标题无镜号 + 空 prompt → undefined（保持无 title，渲染层回退泛化标签）。
  assert.equal(mediaNodeTitle({ isVideo: false, shotTitles: ['概念卡'], prompt: '   ' }), undefined)
  assert.equal(promptSummary(''), '')
})

test('CV-239：用户打断（生成中 abort）→ 取消码 CS-GEN-207 原样透传，不套「音频参数」指导', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-abort-'))
  try {
    const registry = stubRegistry([], dir)
    const controller = new AbortController()
    let abortArmed = false
    globalThis.fetch = async (url, init = {}) => {
      const text = String(url)
      if (text.includes('/api/v1/health')) {
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }) }
      }
      if (init.method === 'POST' && /\/v1\/generations(\?|$)/.test(text)) {
        // 迁移 B3-3：业务 API 创建 202 → 轮询循环；打断由 followGeneration 内建
        //（自动 POST /cancel 后抛取消码）。
        return { ok: true, status: 202, json: async () => ({ id: 'cccccccc-cccc-4ccc-8ccc-000000000009', operation: 'image2videofl2va', status: 'queued', version: 1, progress: 0, billing_status: 'held', terminal: false, outputs: [], error: null }) }
      }
      if (text.includes('/cancel')) {
        return { ok: true, status: 202, json: async () => ({ id: 'cccccccc-cccc-4ccc-8ccc-000000000009', operation: 'image2videofl2va', status: 'canceled', version: 3, progress: 0, billing_status: 'released', terminal: true, outputs: [], error: null }) }
      }
      if (text.includes('/poll')) {
        // 第一次轮询时打断 —— 模拟用户在轮询期间按了停止（引擎在步进等待中被
        // 唤醒 → cancel 远端 → CS-GEN-207）。
        if (!abortArmed) {
          abortArmed = true
          controller.abort()
        }
        return { ok: true, status: 200, json: async () => ({ id: 'cccccccc-cccc-4ccc-8ccc-000000000009', operation: 'image2videofl2va', status: 'running', version: 1, progress: 10, billing_status: 'held', terminal: false, outputs: [], error: null }) }
      }
      return { ok: false, status: 404 }
    }

    // generateAudio=true 是为了踩中「音频参数指导」的包装分支 —— 修复后 abort 必须
    // 原样透传（取消不是后端错误，套上音频指导纯属误导，2026-09-24 会话实证）。
    await assert.rejects(
      generateAsset(registry, 'video_generate', 'p1', { prompt: 'x', generateAudio: true }, controller.signal),
      (err) => err.code === 'CS-GEN-207' && err.message === '生成已取消。',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// 2026-11-23 真机 L239：video_composite 的 result_status=failed 被外层 catch 套成
// CS-GEN-206 + 过时「笼统 500 多半由音频/参考字段导致」——错误码失真、方向误导。
// 修法：CanvasStudioError 原样透传；generateAudio=true 也必须保持 210。
test('换代 L239：视频 result_status=failed → CS-GEN-210 原样透传，不套音频 500 指导', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-failed210-'))
  try {
    const registry = stubRegistry([], dir)
    const failed = {
      id: 'cccccccc-cccc-4ccc-8ccc-00000000000a', operation: 'image2videofl2va',
      status: 'succeeded', result_status: 'failed', version: 2, progress: 100,
      billing_status: 'committed', terminal: true, outputs: [], error: null,
    }
    globalThis.fetch = async (url, init = {}) => {
      const text = String(url)
      if (text.includes('/api/v1/health')) {
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }) }
      }
      if (init.method === 'POST' && /\/v1\/generations(\?|$)/.test(text)) {
        return { ok: true, status: 202, json: async () => ({ ...failed, status: 'queued', result_status: '', version: 1, terminal: false }) }
      }
      if (text.includes('/poll')) return { ok: true, status: 200, json: async () => failed }
      return { ok: false, status: 404 }
    }
    await assert.rejects(
      generateAsset(registry, 'video_composite', 'p1', {
        prompt: 'x', filenames: ['ref-1.png'], generateAudio: true,
      }),
      (err) => {
        assert.equal(err.code, 'CS-GEN-210', `错误码必须原样透传，实际 ${err.code}: ${err.message}`)
        assert.doesNotMatch(err.message, /H3 参考素材|笼统 500|参考音频/)
        return true
      },
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// 2026-11-23 真机（会话「小道士夜捉红发女鬼」17:08 / 17:28）：DramaServer 对
// image2videoref2va 跑满 ~15.5 分钟就以 status=timeout + error.deadline_exceeded
// 收尾。视频链路当时没有「终态必须是 succeeded」的判定，快照直接进下载段，被
// 「无 download_url」判成 CS-NET-010「响应结构异常」⇒ 模型当成瞬时故障，原样重试
// 同一条 15 分钟任务，连烧两次。
// 守卫：后端自己判死 → CS-GEN-212（文案明确劝退原地重试），绝不是 CS-NET-010。
test('换代 2026-11-23：后端 timeout/deadline_exceeded → CS-GEN-212，不落到 CS-NET-010', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-deadline212-'))
  const originalFetch = globalThis.fetch
  try {
    const registry = stubRegistry([], dir)
    const dead = {
      id: 'cccccccc-cccc-4ccc-8ccc-00000000000b', operation: 'image2videoref2va',
      status: 'timeout', result_status: '', version: 2, progress: 100,
      billing_status: 'released', terminal: true, outputs: [],
      error: { code: 'deadline_exceeded', message: 'generation timed out' },
    }
    globalThis.fetch = async (url, init = {}) => {
      const text = String(url)
      if (text.includes('/api/v1/health')) {
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }) }
      }
      if (init.method === 'POST' && /\/v1\/generations(\?|$)/.test(text)) {
        return { ok: true, status: 202, json: async () => ({ ...dead, status: 'queued', version: 1, terminal: false, error: null }) }
      }
      if (text.includes('/poll')) return { ok: true, status: 200, json: async () => dead }
      return { ok: false, status: 404 }
    }
    await assert.rejects(
      generateAsset(registry, 'video_composite', 'p1', { prompt: 'x', filenames: ['ref-1.png'] }),
      (err) => {
        assert.equal(err.code, 'CS-GEN-212', `后端判死必须走 212，实际 ${err.code}: ${err.message}`)
        // 文案必须劝退重试并带上后端错误原文，否则模型只会原地再烧一条 15 分钟任务。
        assert.match(err.message, /原样重试大概率同样超时/)
        assert.match(err.message, /deadline_exceeded/)
        assert.doesNotMatch(err.message, /响应结构异常|重新生成/)
        return true
      },
    )
  } finally {
    globalThis.fetch = originalFetch
    await rm(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// A-1 路径 A（2026-10-02）：自愈换名后三份记录必须同步——generationPrompt（详情
// 读数）与血缘反查（连线）用新句柄，与实际提交一致；否则详情显示「已断链」而
// 实际生成是成功的，三方对不上。
// ---------------------------------------------------------------------------
test('A-1 路径 A：自愈换名成功后，落卡 generationPrompt 与血缘 sourceIds 用新句柄', async () => {
  resetAssetUploadSeq()
  const dir = await mkdtemp(join(tmpdir(), 'cs-healprompt-'))
  try {
    await writeFile(join(dir, 'local.png'), Buffer.from([7, 7, 7]))
    const sourceNode = {
      id: 'src1',
      kind: 'image',
      url: '/canvas-studio/assets/p1/local.png',
      filename: 'stale.png',
      isReference: true,
      referenceRole: 'image',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      createdAt: 1,
      origin: 'agent',
      sourceIds: [],
    }
    // 有状态桩：自愈会回写源节点 filename（stale.png → fresh0.png），血缘反查
    // 读到的必须是回写后的画布——静态桩会掩盖「旧句柄查不中」的断链。
    let nodes = [sourceNode]
    const registry = {
      list: async () => [{ id: 'p1', name: 'P1', dir, createdAt: 1 }],
      assetsDir: () => dir,
      readCanvas: async () => ({ version: 3, nodes }),
      writeCanvas: async (_projectId, next) => { nodes = [...next] },
      appendCanvasNode: async (_projectId, node) => { nodes = [...nodes, node] },
    }
    let genCount = 0
    globalThis.fetch = async (url, init = {}) => {
      const text = String(url)
      if (text.includes('/api/v1/health')) {
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }) }
      }
      const assetHandled = assetUploadBranch(text, init)
      if (assetHandled !== null) return assetHandled
      if (init.method === 'POST' && /\/v1\/generations(\?|$)/.test(text)) {
        // 迁移 B3-2：业务 API 创建——首拍 404（legacy 句柄失效）→ 自愈换句柄后二拍成功
        //（新引擎不自动重试 POST，重试即自愈换键）。
        genCount += 1
        if (genCount === 1) {
          return { ok: false, status: 404, json: async () => ({ error: { code: 'not_found', message: 'asset missing' } }), text: async () => '' }
        }
        return { ok: true, status: 202, json: async () => GEN_PENDING }
      }
      if (text.includes('/poll')) {
        return { ok: true, status: 200, json: async () => GEN_DONE }
      }
      const handled = generationDownloadBranch(text, { contentBytes: PNG_BYTES })
      if (handled !== null) return handled
      if (text.includes('/content/')) {
        return { ok: true, arrayBuffer: async () => PNG_BYTES }
      }
      return { ok: false, status: 404 }
    }

    const result = await generateAsset(registry, 'image_generate', 'p1', {
      prompt: '参考图重画',
      filename: 'stale.png',
    })

    assert.equal(genCount, 2, '首次提交失败 + 自愈换句柄重试成功，共两次（无 POST 内部重试）')
    assert.ok(result.url.startsWith('/canvas-studio/assets/p1/'), '产物正常落盘')
    const saved = nodes.find((node) => node.id !== 'src1')
    assert.ok(saved, '新图节点已落卡')
    const prompt = JSON.parse(saved.generationPrompt)
    assert.equal(prompt.filename, ASSET_HANDLE(1), 'generationPrompt 必须记录自愈后的新句柄（详情读数与实际提交一致）')
    assert.ok(!JSON.stringify(prompt).includes('stale.png'), '不得残留旧句柄')
    assert.deepEqual(saved.sourceIds, ['src1'], '血缘反查用新句柄命中源节点（连线不缺）')
    assert.equal(nodes.find((node) => node.id === 'src1').filename, ASSET_HANDLE(1), '源节点 filename 已被自愈回写')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('A-1：replaceValuesInPromptJson 只做精确值替换，子串不误伤、坏 JSON 原样返回', async () => {
  const { replaceValuesInPromptJson } = await import('../lib/generate.js')
  const mapping = new Map([['ref-1.png', 'ref-2.png']])
  // 整值命中（含数组元素与嵌套键）：
  const raw = JSON.stringify({ prompt: 'p', filename: 'ref-1.png', filenames: ['ref-1.png', 'other.png'], nested: { styleFilename: 'ref-1.png' } })
  const out = JSON.parse(replaceValuesInPromptJson(raw, mapping))
  assert.equal(out.filename, 'ref-2.png')
  assert.deepEqual(out.filenames, ['ref-2.png', 'other.png'])
  assert.equal(out.nested.styleFilename, 'ref-2.png')
  // 子串不误伤：
  const tricky = JSON.stringify({ prompt: '参考 ref-1.png 的构图', filename: 'ref-11.png' })
  const untouched = JSON.parse(replaceValuesInPromptJson(tricky, mapping))
  assert.equal(untouched.filename, 'ref-11.png', 'ref-11.png 不是 ref-1.png，不替换')
  assert.equal(untouched.prompt, '参考 ref-1.png 的构图', '提示词正文里的子串不替换')
  // 无命中原串返回（不重排序化）、坏 JSON 原样返回：
  const miss = JSON.stringify({ a: 1, filename: 'x.png' })
  assert.equal(replaceValuesInPromptJson(miss, mapping), miss)
  assert.equal(replaceValuesInPromptJson('不是 JSON', mapping), '不是 JSON')
  assert.equal(replaceValuesInPromptJson(undefined, mapping), undefined)
})

// ---------------------------------------------------------------------------
// C-10（2026-10-02）：原地重写换句柄/URL 后，引用方的 generationPrompt 同步改写，
// 否则断链（详情「参考已断链」、连线消失、重放按旧名失败）。
// ---------------------------------------------------------------------------
test('C-10：overwriteNodeAsset 换 filename/url 时，引用方 generationPrompt 同步改写', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-overwrite-'))
  try {
    const nodes = [
      {
        id: 'img1', kind: 'image', url: '/canvas-studio/assets/p1/a-old.png', filename: 'ref-1.png',
        isReference: true, referenceRole: 'image', x: 0, y: 0, width: 10, height: 10, createdAt: 1, origin: 'agent', sourceIds: [],
      },
      {
        id: 'vid1', kind: 'video', url: '/canvas-studio/assets/p1/v.mp4', filename: 'out.mp4',
        x: 0, y: 0, width: 10, height: 10, createdAt: 2, origin: 'agent', sourceIds: ['img1'],
        generationPrompt: JSON.stringify({ prompt: 'p', filenames: ['ref-1.png'], audioRefs: ['m.mp3'], sourceUrls: ['/canvas-studio/assets/p1/a-old.png'] }),
      },
      { id: 'other', kind: 'text', title: '无关节点', x: 0, y: 0, width: 10, height: 10, createdAt: 3, origin: 'manual', sourceIds: [] },
    ]
    const registry = {
      list: async () => [{ id: 'p1', name: 'P1', dir, createdAt: 1 }],
      assetsDir: () => dir,
      readCanvas: async () => ({ version: 3, nodes: nodes.map((n) => ({ ...n })) }),
      writeCanvas: async (_projectId, next) => { nodes.splice(0, nodes.length, ...next) },
      appendCanvasNode: async () => {},
    }
    await overwriteNodeAsset(registry, 'p1', 'img1', {
      url: '/canvas-studio/assets/p1/a-new.png',
      filename: 'ref-2.png',
    })
    const vid = nodes.find((n) => n.id === 'vid1')
    const prompt = JSON.parse(vid.generationPrompt)
    assert.deepEqual(prompt.filenames, ['ref-2.png'], '旧句柄同步为新句柄')
    assert.deepEqual(prompt.sourceUrls, ['/canvas-studio/assets/p1/a-new.png'], '旧 URL 同步为新 URL')
    assert.deepEqual(prompt.audioRefs, ['m.mp3'], '不相关的值不动')
    const img = nodes.find((n) => n.id === 'img1')
    assert.equal(img.filename, 'ref-2.png', '目标节点本身照常原地重写')
    assert.equal(nodes.find((n) => n.id === 'other').generationPrompt, undefined, '无关节点不受影响')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// D-2（2026-10-02）：首尾帧书挡（video_generate filename + filenameTail）的血缘
// 必须两条都连上——此前 filenameTail 不进反查列表，尾帧节点无边（断链）。
// ---------------------------------------------------------------------------
test('D-2：video_generate 首尾帧书挡的尾帧节点进血缘（sourceIds 含两者）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-tail-'))
  try {
    const frameNode = (id, name) => ({
      id,
      kind: 'image',
      url: `/canvas-studio/assets/p1/${id}.png`,
      filename: name,
      isReference: true,
      referenceRole: 'image',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      createdAt: 1,
      origin: 'agent',
      sourceIds: [],
    })
    const nodes = [frameNode('head1', 'first.png'), frameNode('tail1', 'last.png')]
    const registry = {
      list: async () => [{ id: 'p1', name: 'P1', dir, createdAt: 1 }],
      assetsDir: () => dir,
      readCanvas: async () => ({ version: 3, nodes: nodes.map((n) => ({ ...n })) }),
      writeCanvas: async (_projectId, next) => { nodes.splice(0, nodes.length, ...next) },
      appendCanvasNode: async (_projectId, node) => { nodes.push(node) },
    }
    const calls = stubFetch('https://media.example/out.mp4', new Uint8Array([1, 2, 3]))

    await generateAsset(registry, 'video_generate', 'p1', {
      prompt: '从首帧运动到尾帧',
      filename: 'first.png',
      filenameTail: 'last.png',
      duration: 5,
    })

    const video = nodes.find((n) => n.id !== 'head1' && n.id !== 'tail1')
    assert.ok(video, '视频节点已落卡')
    assert.deepEqual(video.sourceIds, ['head1', 'tail1'], '首帧与尾帧两条血缘都连上（尾帧此前缺失）')
    assert.equal(calls.gen.createBodies[0]?.operation, 'image2videofl2va', '首帧+尾帧书挡 = first-last-frame 能力（ordinal 1/2）')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
