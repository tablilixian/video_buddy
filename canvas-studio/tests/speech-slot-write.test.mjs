/**
 * TTS 重复配音统一方案（2026-12-24）：写入槽位决策 + 原地覆盖接线 + 缓存锚 + 音频作废。
 *
 * 覆盖拍板 D1–D7、D9 的行为断言：
 * - 同镜改稿重跑 → 原地覆盖该镜现有配音节点（节点 id / URL / 文件名不变、不新增卡）；
 * - 同镜同参数重复调用 → 直接复用（0 合成、0 新节点）；
 * - 带镜重配 → 新镜集替换旧分镜卡、非分镜血缘保留；
 * - `replaces` 非法目标（不存在 / 非音频 / 已作废 / 被取代）→ 合成前拒收；
 * - 同批重复 `shotRef` → 合成前整批拒收（0 额度）；
 * - 同名覆写后作废该文件在参考句柄 manifest 的旧 asset_id 缓存；
 * - 音频右键作废/恢复（D9）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudioTools } from '../lib/host-tools.js'
import { ProjectRegistry } from '../lib/projects.js'
import { isDeprecatedNode, toggleRetire } from '../lib/shot-versions.js'
import {
  mergeSpeechOverwriteSourceIds,
  planSpeechWrite,
  refaudioIdentityOfResolution,
  speechAnchorIdentity,
  stableRefaudioIdentity,
} from '../lib/speech-slot.js'

process.env.CANVAS_STUDIO_ENFORCE_STORYBOARD_LANDED = '0'

// ---------------------------------------------------------------------------
// 纯函数层
// ---------------------------------------------------------------------------

const card = (no) => ({
  id: `card-${no}`, kind: 'text', title: `分镜 ${no} · 特写`, text: `镜 ${no}`,
  x: 0, y: no * 200, width: 360, height: 220, createdAt: 1000 + no,
  toolName: 'submit_storyboard_for_approval', origin: 'agent', sourceIds: [],
})

const audio = (id, overrides = {}) => ({
  id, kind: 'audio', title: '配音',
  url: `/canvas-studio/assets/p1/${id}.mp3`,
  x: 0, y: 0, width: 320, height: 120, createdAt: 100, origin: 'agent',
  toolName: 'tts_voiceover', generationId: `gen-${id}`, lyrics: '旧词',
  sourceIds: ['card-1'],
  generationPrompt: JSON.stringify({
    prompt: '旧词', system_prompt: '30岁女性', shotNodeIds: ['card-1'],
  }),
  ...overrides,
})

test('speech-slot：音色锚稳定身份归一到 node:<id>@<rev> / lib / local', () => {
  const nodes = [
    card(1),
    audio('anchor', { filename: 'handle-1', generationId: 'gen-anchor' }),
  ]
  assert.equal(stableRefaudioIdentity('anchor', nodes), speechAnchorIdentity('anchor', 'gen-anchor'))
  assert.equal(stableRefaudioIdentity('handle-1', nodes), speechAnchorIdentity('anchor', 'gen-anchor'),
    'promote 句柄经节点 filename 映射回同一节点身份')
  assert.equal(stableRefaudioIdentity('lib:voice-1', nodes), 'lib:voice-1')
  assert.equal(stableRefaudioIdentity('local:a.mp3', nodes), 'local:a.mp3')
  assert.equal(stableRefaudioIdentity('external-handle', nodes), 'external-handle')
  assert.equal(stableRefaudioIdentity('  ', nodes), undefined)
  const resolved = { value: 'handle', sourceRef: 'anchor' }
  assert.equal(refaudioIdentityOfResolution(resolved, nodes), speechAnchorIdentity('anchor', 'gen-anchor'))
  assert.equal(
    refaudioIdentityOfResolution({ value: 'handle', sourceRef: 'lib:voice-1' }, nodes),
    'lib:voice-1',
  )
})

test('speech-slot：planSpeechWrite 四态（复用 / 覆盖 / 新增 / 拒收）与槽位精确匹配', () => {
  const nodes = [card(1), card(2), audio('a1', { createdAt: 10 })]
  const base = { text: '旧词', instructPrompt: '30岁女性', shotNodeIds: ['card-1'] }
  const reuse = planSpeechWrite(nodes, base)
  assert.equal(reuse.action, 'reuse')
  assert.equal(reuse.target.id, 'a1')
  assert.ok(reuse.warnings.some((line) => /直接复用/u.test(line)))

  const changed = planSpeechWrite(nodes, { ...base, text: '新词' })
  assert.equal(changed.action, 'overwrite')
  assert.equal(changed.target.id, 'a1')
  assert.equal(changed.mode, 'slot')

  assert.equal(planSpeechWrite(nodes, { text: '无镜通铺' }).action, 'append')
  assert.equal(planSpeechWrite(nodes, { ...base, shotNodeIds: ['card-2'] }).action, 'append',
    '不同镜不互相覆盖')
  // 镜集精确相等：一条挂两镜的配音不会命中单镜的槽位。
  const shared = audio('a-shared', { sourceIds: ['card-1', 'card-2'] })
  const sharedPlan = planSpeechWrite([card(1), card(2), shared], base)
  assert.equal(sharedPlan.action, 'append')
})

test('speech-slot：同镜多候选取最新一条并 warning 其余未动（D2），显式 replaces 强制作废槽位幂等（D3）', () => {
  const older = audio('a-old', { createdAt: 10, generationPrompt: JSON.stringify({ prompt: '旧口稿', shotNodeIds: ['card-1'] }) })
  const newer = audio('a-new', { createdAt: 20, generationId: 'gen-new' })
  const nodes = [card(1), older, newer]
  const base = { text: '新词', instructPrompt: '30岁女性', shotNodeIds: ['card-1'] }
  const slotPlan = planSpeechWrite(nodes, base)
  assert.equal(slotPlan.action, 'overwrite')
  assert.equal(slotPlan.target.id, 'a-new', '取 createdAt 最新的一条')
  assert.ok(slotPlan.warnings.some((line) => /存量重复/u.test(line) && /其余 1 条未改动/u.test(line)))

  const explicit = planSpeechWrite(nodes, { ...base, text: '旧口稿', retryOf: 'a-old' })
  assert.equal(explicit.action, 'overwrite')
  assert.equal(explicit.mode, 'explicit')
  assert.equal(explicit.target.id, 'a-old', '显式 replaces 不查幂等，也不被槽位候选替代')
})

test('speech-slot：replaces 目标校验（不存在 / 非音频 / 作废 / 被取代）+ 签名缺失按重配', () => {
  const nodes = [
    card(1),
    { id: 'img-1', kind: 'image', title: '图', x: 0, y: 0, width: 10, height: 10, createdAt: 1, origin: 'agent', sourceIds: [] },
    audio('dead', { retired: true }),
    audio('sup', { supersededBy: 'a2' }),
  ]
  assert.match(planSpeechWrite(nodes, { text: 'x', retryOf: 'ghost' }).reason, /不存在/u)
  assert.match(planSpeechWrite(nodes, { text: 'x', retryOf: 'img-1' }).reason, /不是配音音频节点/u)
  assert.match(planSpeechWrite(nodes, { text: 'x', retryOf: 'dead' }).reason, /已作废或被取代/u)
  assert.match(planSpeechWrite(nodes, { text: 'x', retryOf: 'sup' }).reason, /已作废或被取代/u)

  const noPrompt = audio('a-noprompt', { generationPrompt: undefined })
  const plan = planSpeechWrite([card(1), noPrompt], {
    text: '旧词', instructPrompt: '30岁女性', shotNodeIds: ['card-1'],
  })
  assert.equal(plan.action, 'overwrite', '签名无法确定时宁重配不误复用')
})

test('speech-slot：带镜重配替换旧分镜卡、保留非分镜血缘（D6）', () => {
  const nodes = [card(1), card(2), audio('kf', { kind: 'image', toolName: undefined, sourceIds: [] })]
  const merged = mergeSpeechOverwriteSourceIds(['card-1', 'kf'], ['card-2'], nodes)
  assert.deepEqual(merged, ['kf', 'card-2'], '旧分镜卡 card-1 被替换，非分镜血缘 kf 保留')
  assert.deepEqual(mergeSpeechOverwriteSourceIds(['card-1'], ['card-2', 'card-3', 'card-2'], nodes),
    ['card-2', 'card-3'], '新镜集去重')
})

test('D9：音频节点可作废/恢复（toggleRetire 对任意节点生效）', () => {
  const active = audio('aud-1')
  assert.equal(isDeprecatedNode(active), false)
  const retired = toggleRetire([active], 'aud-1')
  assert.equal(retired[0].retired, true)
  assert.equal(isDeprecatedNode(retired[0]), true)
  const restored = toggleRetire(retired, 'aud-1')
  assert.equal(restored[0].retired, undefined)
  assert.equal(isDeprecatedNode(restored[0]), false)
})

// ---------------------------------------------------------------------------
// 集成层：真实 tools + 临时项目 + 桩后端
// ---------------------------------------------------------------------------

/** 生成任务四段式桩；每次 POST /v1/generations 换一个自然不同的 generation id。 */
function stubSpeechFetch(sink) {
  let seq = 0
  let currentId = ''
  globalThis.fetch = async (url, init = {}) => {
    const text = String(url)
    if (text.includes('/api/v1/health')) {
      return { ok: true, status: 200, json: async () => ({ status: 'ok' }), text: async () => '' }
    }
    if (init.method === 'POST' && /\/v1\/generations(\?|$)/u.test(text)) {
      seq += 1
      const id = `cccccccc-cccc-4ccc-8ccc-${String(seq).padStart(12, '0')}`
      currentId = id
      sink.push({ body: String(init.body ?? ''), id })
      return {
        ok: true, status: 202,
        json: async () => ({
          id, operation: 'txt2speech', status: 'queued', version: 1, progress: 0,
          billing_status: 'held', terminal: false, outputs: [], error: null,
        }),
      }
    }
    if (text.includes('/poll')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          id: currentId, operation: 'txt2speech', status: 'succeeded',
          version: 2, progress: 100, billing_status: 'committed', terminal: true, result_status: 'ready',
          outputs: [{ ordinal: 0, type: 'audio', mime_type: 'audio/mpeg', content_url: '/v1/generations/x/content/0', download_url: '/v1/generations/x/download/0' }],
          error: null,
        }),
      }
    }
    if (text.includes('/download/')) {
      const bytes = Buffer.from([1, 2, 3, 4])
      return {
        ok: true, status: 200,
        json: async () => ({
          url: 'https://blob.example.test/signed/0', headers: {}, expires_at: '2026-11-24T09:00:00Z',
          size_bytes: bytes.length,
          checksum_sha256: '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a',
        }),
      }
    }
    if (text.startsWith('https://blob.example.test/signed/')) {
      return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]), text: async () => '' }
    }
    // tts_narration 的自动锚（第一段产物 promote）：presign → PUT → complete
    if (init.method === 'POST' && text.includes('/v1/assets/presign')) {
      return {
        ok: true, status: 201,
        json: async () => ({
          asset: { id: 'dddddddd-dddd-4ddd-8ddd-000000000001', type: 'audio', status: 'pending', filename: 'ref-0000.mp3' },
          upload_url: 'https://blob.example.test/put/anchor-1',
          headers: { 'content-type': 'audio/mpeg' },
        }),
      }
    }
    if (init.method === 'PUT' && text.startsWith('https://blob.example.test/put/')) {
      return { ok: true, status: 200, text: async () => '' }
    }
    if (init.method === 'POST' && text.includes('/v1/assets/complete')) {
      return { ok: true, status: 200, json: async () => ({ id: 'dddddddd-dddd-4ddd-8ddd-000000000001', status: 'ready', type: 'audio' }) }
    }
    return { ok: false, status: 404, text: async () => '' }
  }
}

async function makeWorkspace(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  const registry = new ProjectRegistry(dir)
  const project = await registry.create('配音写槽')
  await mkdir(registry.assetsDir(project.id), { recursive: true })
  await registry.writeCanvas(project.id, [card(1), card(2)])
  const tools = createStudioTools(registry, 3005)
  const voice = tools.find((tool) => tool.name === 'tts_voiceover')
  const narration = tools.find((tool) => tool.name === 'tts_narration')
  assert.ok(voice && narration)
  return { dir, registry, project, voice, narration }
}

const EXEC = (cwd) => ({ agent: { session: { header: { cwd } } }, signal: AbortSignal.timeout(15000) })

test('集成 D1/D3/D4：同镜改稿自动原地覆盖、同参数复用 0 额度、字不增卡且路径不变；覆写后旧句柄缓存失效', async () => {
  const ws = await makeWorkspace('cs-speech-slot-overwrite-')
  try {
    const sink = []
    stubSpeechFetch(sink)
    const first = await ws.voice.execute({ text: '旧词。', shotRefs: ['分镜 1'] }, EXEC(ws.project.dir))
    assert.equal(sink.length, 1)
    const afterFirst = await ws.registry.readCanvas(ws.project.id)
    const nodeBefore = afterFirst.nodes.find((node) => node.id === first.nodeId)
    assert.ok(nodeBefore)
    const originalUrl = nodeBefore.url
    const originalGeneration = nodeBefore.generationId

    // 同镜同参数重复调用 → 直接复用，不发第二次合成请求。
    const again = await ws.voice.execute({ text: '旧词。', shotRefs: ['分镜 1'] }, EXEC(ws.project.dir))
    assert.equal(sink.length, 1, '同镜同参数重复调用必须 0 额度复用')
    assert.equal(again.nodeId, first.nodeId)
    assert.ok((again.warnings ?? []).some((line) => /直接复用/u.test(line)))

    // 预先埋一份参考句柄缓存：同名覆写后必须被作废（否则后续 @ref 仍拿到旧音频句柄）。
    const manifestPath = join(ws.registry.assetsDir(ws.project.id), 'reference-manifest.json')
    await writeFile(manifestPath, JSON.stringify({
      version: 2,
      handles: { 'old-upload-handle': first.filename },
      assetIds: { [first.filename]: 'old-upload-handle' },
    }), 'utf8')

    const changed = await ws.voice.execute({ text: '新词。', shotRefs: ['分镜 1'] }, EXEC(ws.project.dir))
    assert.equal(sink.length, 2)
    assert.equal(changed.nodeId, first.nodeId, '同镜重配必须复用同一节点 id')
    const afterChange = await ws.registry.readCanvas(ws.project.id)
    const audioNodes = afterChange.nodes.filter((node) => node.kind === 'audio')
    assert.equal(audioNodes.length, 1, '不新增音频节点')
    assert.equal(audioNodes[0].url, originalUrl, '沿用原 URL / 文件名（D4）')
    assert.equal(audioNodes[0].lyrics, '新词。')
    assert.notEqual(audioNodes[0].generationId, originalGeneration, '覆写必须换修订号')
    assert.deepEqual(audioNodes[0].sourceIds, ['card-1'])
    assert.equal(JSON.parse(audioNodes[0].generationPrompt).prompt, '新词。')

    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    assert.equal(manifest.assetIds[first.filename], undefined, '同名覆写后旧 asset_id 缓存必须失效')
    assert.equal(manifest.handles['old-upload-handle'], undefined)
  } finally {
    await rm(ws.dir, { recursive: true, force: true })
  }
})

test('集成 D6：换镜 replaces 替换旧分镜卡并保留非分镜血缘；不同镜自动槽位互不覆盖', async () => {
  const ws = await makeWorkspace('cs-speech-slot-rebind-')
  try {
    stubSpeechFetch([])
    const kf = {
      id: 'kf-1', kind: 'image', title: '关键帧',
      url: `/canvas-studio/assets/${ws.project.id}/kf.png`,
      x: 400, y: 0, width: 260, height: 146, createdAt: 900, origin: 'agent', sourceIds: ['card-1'],
    }
    const doc = await ws.registry.readCanvas(ws.project.id)
    await ws.registry.writeCanvas(ws.project.id, [...doc.nodes, kf])

    const first = await ws.voice.execute(
      { text: '镜一。', shotRefs: ['分镜 1'], sourceNodeIds: ['kf-1'] },
      EXEC(ws.project.dir),
    )
    const second = await ws.voice.execute({ text: '镜二。', shotRefs: ['分镜 2'] }, EXEC(ws.project.dir))
    assert.notEqual(second.nodeId, first.nodeId, '不同镜不互相覆盖')
    const before = await ws.registry.readCanvas(ws.project.id)
    assert.deepEqual(before.nodes.find((node) => node.id === first.nodeId).sourceIds.sort(), ['card-1', 'kf-1'])

    await ws.voice.execute(
      { text: '改绑镜二。', replaces: first.nodeId, shotRefs: ['分镜 2'] },
      EXEC(ws.project.dir),
    )
    const after = await ws.registry.readCanvas(ws.project.id)
    const rebound = after.nodes.find((node) => node.id === first.nodeId)
    assert.deepEqual([...rebound.sourceIds].sort(), ['card-2', 'kf-1'],
      '旧分镜卡 card-1 被新镜集 card-2 替换，非分镜血缘 kf-1 保留')
    assert.equal(after.nodes.filter((node) => node.kind === 'audio').length, 2, 'replaces 不新增节点')
  } finally {
    await rm(ws.dir, { recursive: true, force: true })
  }
})

test('集成 D6/D2：replaces 非法目标合成前拒收；同镜存量重复只改最新一条并 warning', async () => {
  const ws = await makeWorkspace('cs-speech-slot-invalid-')
  try {
    const sink = []
    stubSpeechFetch(sink)
    const img = {
      id: 'img-1', kind: 'image', title: '图', url: `/canvas-studio/assets/${ws.project.id}/x.png`,
      x: 0, y: 0, width: 10, height: 10, createdAt: 1, origin: 'agent', sourceIds: [],
    }
    const oldA = {
      id: 'aud-old-a', kind: 'audio', title: '配音', url: `/canvas-studio/assets/${ws.project.id}/aud-old-a.mp3`,
      x: 0, y: 100, width: 320, height: 120, createdAt: 10, origin: 'agent', toolName: 'tts_voiceover',
      lyrics: '旧稿 A', retained: undefined, sourceIds: ['card-1'],
      generationPrompt: JSON.stringify({ prompt: '旧稿 A', shotNodeIds: ['card-1'] }),
    }
    const oldB = {
      ...oldA, id: 'aud-old-b', url: `/canvas-studio/assets/${ws.project.id}/aud-old-b.mp3`, createdAt: 20, lyrics: '旧稿 B',
      generationPrompt: JSON.stringify({ prompt: '旧稿 B', shotNodeIds: ['card-1'] }),
    }
    const retired = { ...oldA, id: 'aud-retired', retired: true }
    const doc = await ws.registry.readCanvas(ws.project.id)
    await ws.registry.writeCanvas(ws.project.id, [...doc.nodes, img, oldA, oldB, retired])

    for (const target of ['ghost', 'img-1', 'aud-retired']) {
      await assert.rejects(
        () => ws.voice.execute({ text: '随便', replaces: target }, EXEC(ws.project.dir)),
        /replaces 目标/u,
        `${target} 必须被拒收`,
      )
    }
    assert.equal(sink.length, 0, '非法 replaces 不得触发合成')

    const res = await ws.voice.execute({ text: '新稿。', shotRefs: ['分镜 1'] }, EXEC(ws.project.dir))
    assert.equal(sink.length, 1)
    assert.equal(res.nodeId, 'aud-old-b', '同镜多候选只覆盖 createdAt 最新的那条')
    assert.ok((res.warnings ?? []).some((line) => /存量重复/u.test(line)), '必须提示存量重复未自动清理')
    const after = await ws.registry.readCanvas(ws.project.id)
    assert.equal(after.nodes.find((node) => node.id === 'aud-old-a').lyrics, '旧稿 A', '其余重复条不动（D2-A）')
    assert.equal(after.nodes.find((node) => node.id === 'aud-old-b').lyrics, '新稿。')
  } finally {
    await rm(ws.dir, { recursive: true, force: true })
  }
})

test('集成 D5：同批重复 shotRef 在合成前整批拒收（0 额度）', async () => {
  const ws = await makeWorkspace('cs-speech-slot-dup-shotref-')
  try {
    const sink = []
    stubSpeechFetch(sink)
    const before = await ws.registry.readCanvas(ws.project.id)
    await assert.rejects(
      () => ws.narration.execute({
        lines: [
          { text: '第一句。', shotRef: '分镜 1' },
          { text: '第二句。', shotRef: 'card-1' },
        ],
        fps: 30,
      }, EXEC(ws.project.dir)),
      /同一批旁白里同一镜出现多次/u,
    )
    assert.equal(sink.length, 0, '重复 shotRef 必须 0 次合成')
    const after = await ws.registry.readCanvas(ws.project.id)
    assert.equal(after.nodes.length, before.nodes.length, '不得落任何音频节点')
  } finally {
    await rm(ws.dir, { recursive: true, force: true })
  }
})

test('集成：tts_narration 同镜改稿重跑走原地覆盖（仍 1 条音频），不会堆卡', async () => {
  const ws = await makeWorkspace('cs-speech-slot-narration-')
  try {
    const sink = []
    stubSpeechFetch(sink)
    const first = await ws.narration.execute({
      lines: [{ text: '旧旁白稿。', shotRef: '分镜 1' }],
      fps: 30,
    }, EXEC(ws.project.dir))
    const second = await ws.narration.execute({
      lines: [{ text: '新旁白稿。', shotRef: '分镜 1' }],
      fps: 30,
    }, EXEC(ws.project.dir))
    assert.equal(sink.length, 2)
    assert.equal(second.clips[0].nodeId, first.clips[0].nodeId, '同镜旁白重跑复用同一节点')
    const doc = await ws.registry.readCanvas(ws.project.id)
    const audioNodes = doc.nodes.filter((node) => node.kind === 'audio')
    assert.equal(audioNodes.length, 1, '一镜仍只有 1 条音频节点')
    assert.equal(audioNodes[0].lyrics, '新旁白稿。')
  } finally {
    await rm(ws.dir, { recursive: true, force: true })
  }
})


test('D9 接线：音频右键菜单开放作废/恢复入口（与视频/参考图同一判据分支）', () => {
  const menu = readFileSync(new URL('../src/client/canvas/CanvasContextMenu.tsx', import.meta.url), 'utf8')
  assert.match(menu, /const isAudio = node\.kind === 'audio'/u, '音频专属判据必须在右键菜单里声明')
  assert.match(menu, /\{\(isShot \|\| isRefImage \|\| isAudio\) && item\(/u,
    '作废/恢复菜单项必须对音频开放（否则存量重复音频没有用户可控的清理口）')
})

test('D7 本地兜底覆写：local- 修订号每次变化（不依赖节点 id 的 local-${nodeId} 会骗过缓存）', async () => {
  const ws = await makeWorkspace('cs-speech-slot-local-')
  const savedMode = process.env.CANVAS_STUDIO_LOCAL_TTS
  const savedUrl = process.env.CANVAS_STUDIO_LOCAL_TTS_URL
  const savedKey = process.env.CANVAS_STUDIO_LOCAL_TTS_KEY
  process.env.CANVAS_STUDIO_LOCAL_TTS = 'edge'
  process.env.CANVAS_STUDIO_LOCAL_TTS_URL = 'http://local-tts.test'
  process.env.CANVAS_STUDIO_LOCAL_TTS_KEY = 'test-key'
  try {
    globalThis.fetch = async (url) => {
      const text = String(url)
      if (text.startsWith('http://local-tts.test/v1/audio/speech')) {
        return {
          ok: true, status: 200,
          headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'audio/mpeg' : null) },
          arrayBuffer: async () => Buffer.alloc(1024, 5),
          text: async () => '',
        }
      }
      throw new TypeError('fetch failed')
    }
    const first = await ws.voice.execute({ text: '旧本地稿。', shotRefs: ['分镜 1'] }, EXEC(ws.project.dir))
    assert.ok((first.warnings ?? []).some((line) => /本地 TTS 兜底/u.test(line)), '远端失败必须切本地兜底并给 warning')
    const afterFirst = await ws.registry.readCanvas(ws.project.id)
    const nodeBefore = afterFirst.nodes.find((node) => node.id === first.nodeId)
    assert.match(nodeBefore.generationId, /^local-/u)

    const second = await ws.voice.execute({ text: '新本地稿。', shotRefs: ['分镜 1'] }, EXEC(ws.project.dir))
    assert.equal(second.nodeId, first.nodeId)
    const afterSecond = await ws.registry.readCanvas(ws.project.id)
    const audioNodes = afterSecond.nodes.filter((node) => node.kind === 'audio')
    assert.equal(audioNodes.length, 1)
    assert.match(audioNodes[0].generationId, /^local-/u)
    assert.notEqual(audioNodes[0].generationId, nodeBefore.generationId, '本地兜底覆写后修订号必须变化')
  } finally {
    if (savedMode === undefined) delete process.env.CANVAS_STUDIO_LOCAL_TTS
    else process.env.CANVAS_STUDIO_LOCAL_TTS = savedMode
    if (savedUrl === undefined) delete process.env.CANVAS_STUDIO_LOCAL_TTS_URL
    else process.env.CANVAS_STUDIO_LOCAL_TTS_URL = savedUrl
    if (savedKey === undefined) delete process.env.CANVAS_STUDIO_LOCAL_TTS_KEY
    else process.env.CANVAS_STUDIO_LOCAL_TTS_KEY = savedKey
    await rm(ws.dir, { recursive: true, force: true })
  }
})
