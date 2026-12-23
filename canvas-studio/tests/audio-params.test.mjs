/**
 * CV-550 · 音频卡改版阶段 A：键形兼容 / 落卡保真 / 无提示词音频分流。
 *
 * 锁住三件事：
 * 1. `audioPromptViewOf` 同时认「卡态旧键」与「host 落盘新键」，`[Instrumental]` 归一为空歌词；
 * 2. `audioCardModeOf` 五形态判据（music / voice / design / cut / agent）；
 * 3. `tts_voiceover` 新键节点可直接重放，且 refaudio / speed / pitchSemitones / shotNodeIds
 *    随节点落盘（重试不丢音色克隆与变速变调）。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { audioPromptViewOf } from '../lib/audio-params.js'
import { audioCardModeOf, audioCardIsEditable } from '../lib/audio-card-mode.js'
import { generateAsset } from '../lib/generate.js'

test('CV-550 A1 audioPromptViewOf：新旧键形都认 + [Instrumental] 归一 + 后处理参数透出', () => {
  // host 新键（generateMusic 落盘）
  const music = audioPromptViewOf(JSON.stringify({ prompt: 'warm piano', lyrics: '[Instrumental]', duration: 45 }), 'music_generation')
  assert.ok(music !== null)
  assert.equal(music.fn, 'music')
  assert.equal(music.desc, 'warm piano')
  assert.equal(music.body, '')
  assert.equal(music.lyrics, '', '[Instrumental] 哨兵必须读作无歌词')
  assert.equal(music.duration, 45)

  // host 新键（generateSpeech 落盘）
  const tts = audioPromptViewOf(JSON.stringify({
    prompt: '你好世界',
    system_prompt: '低沉男声，慢速',
    refaudio: 'local:a.mp3',
    speed: 0.9,
    pitchSemitones: -3,
    shotNodeIds: ['card-1'],
  }), 'tts_voiceover')
  assert.ok(tts !== null)
  assert.equal(tts.fn, 'voice')
  assert.equal(tts.body, '你好世界')
  assert.equal(tts.desc, '低沉男声，慢速')
  assert.equal(tts.ref, 'local:a.mp3')
  assert.equal(tts.speed, 0.9)
  assert.equal(tts.pitchSemitones, -3)
  assert.deepEqual(tts.shotNodeIds, ['card-1'])

  // 卡态旧键
  const cardMusic = audioPromptViewOf(JSON.stringify({ fn: 'music', caption_prompt: 'lofi', lyrics_prompt: 'la la', duration: 20 }), 'music_generation')
  assert.equal(cardMusic.desc, 'lofi')
  assert.equal(cardMusic.lyrics, 'la la')
  const cardVoice = audioPromptViewOf(JSON.stringify({ fn: 'design', voice_free: '温柔女声', txt_prompt: 'hello' }), 'tts_voiceover')
  assert.equal(cardVoice.fn, 'design')
  assert.equal(cardVoice.desc, '温柔女声')
  assert.equal(cardVoice.body, 'hello')

  // 不可解析 → null（不拿空视图假装有参数）
  assert.equal(audioPromptViewOf(undefined, 'music_generation'), null)
  assert.equal(audioPromptViewOf('not json', 'tts_voiceover'), null)
})

test('CV-550 B audioCardModeOf：音乐 / 配音 / 音色设计 / 裁切 / 交给 agent', () => {
  const node = (over) => ({
    id: 'a', kind: 'audio', url: '/a.mp3', x: 0, y: 0, width: 260, height: 84, createdAt: 1, sourceIds: [], ...over,
  })
  assert.equal(audioCardModeOf(node({ toolName: 'music_generation', generationPrompt: JSON.stringify({ prompt: 'x' }) })), 'music')
  assert.equal(audioCardModeOf(node({ toolName: 'tts_voiceover', generationPrompt: JSON.stringify({ prompt: 'x', system_prompt: 'y' }) })), 'voice')
  assert.equal(audioCardModeOf(node({ toolName: 'tts_voiceover', generationPrompt: JSON.stringify({ fn: 'design', txt_prompt: 'x' }) })), 'design')
  assert.equal(audioCardModeOf(node({ toolName: 'cut_audio' })), 'cut')
  assert.equal(audioCardModeOf(node({ origin: 'manual' })), 'agent', '上传音频没有生成参数 → 交给 agent')
  assert.equal(audioCardIsEditable('music'), true)
  assert.equal(audioCardIsEditable('voice'), true)
  assert.equal(audioCardIsEditable('design'), true)
  assert.equal(audioCardIsEditable('cut'), false)
  assert.equal(audioCardIsEditable('agent'), false)
})

// ---------------------------------------------------------------------------
// 重放：新键节点（host 落盘形态）直接可重试，后处理参数不丢
// ---------------------------------------------------------------------------

function healthOk() {
  return { ok: true, status: 200, json: async () => ({ status: 'ok' }), text: async () => '' }
}

/** 语音合成四段式桩：create 202 → poll → download 票据 → 签名地址字节；记下请求体。 */
function stubSpeechFetch(sink) {
  globalThis.fetch = async (url, init = {}) => {
    const text = String(url)
    if (text.includes('/api/v1/health')) return healthOk()
    if (init.method === 'POST' && /\/v1\/generations(\?|$)/u.test(text)) {
      sink.push(JSON.parse(String(init.body ?? '{}')))
      return {
        ok: true, status: 202,
        json: async () => ({
          id: 'cccccccc-cccc-4ccc-8ccc-000000000011', operation: 'txt2speech', status: 'queued',
          version: 1, progress: 0, billing_status: 'held', terminal: false, outputs: [], error: null,
        }),
      }
    }
    if (text.includes('/poll')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          id: 'cccccccc-cccc-4ccc-8ccc-000000000011', operation: 'txt2speech', status: 'succeeded',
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
          url: 'https://blob.example.test/signed/0', headers: {}, expires_at: '2026-12-23T09:00:00Z',
          size_bytes: bytes.length,
          checksum_sha256: '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a',
        }),
      }
    }
    if (text.startsWith('https://blob.example.test/signed/')) {
      return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]), text: async () => '' }
    }
    return { ok: false, status: 404, text: async () => '' }
  }
}

function mutableRegistry(nodes, assets, assetsDir) {
  const state = { nodes: [...nodes], assets: [...assets] }
  const log = []
  return {
    list: async () => [{ id: 'p1', name: 'P1', dir: assetsDir, createdAt: 1 }],
    assetsDir: () => assetsDir,
    readCanvas: async () => ({
      version: 4,
      nodes: state.nodes.map((node) => ({ ...node })),
      assets: state.assets.map((asset) => ({ ...asset })),
    }),
    writeCanvas: async (_projectId, next) => { log.push('writeCanvas'); state.nodes = [...next] },
    appendCanvasNode: async (_projectId, node) => { log.push('appendCanvasNode'); state.nodes = [...state.nodes, node] },
    releaseAssetNodes: async () => { log.push('releaseAssetNodes') },
    upsertAsset: async (_projectId, asset) => {
      log.push('upsertAsset')
      const index = state.assets.findIndex((entry) => entry.id === asset.id)
      if (index >= 0) state.assets[index] = asset
      else state.assets.push(asset)
    },
    nodes: () => state.nodes,
    assets: () => state.assets,
    log: () => log,
  }
}

test('CV-550 A1/A2 tts_voiceover 新键重放：prompt/system_prompt 可读，refaudio/speed/pitch/绑镜落卡', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-audio-replay-'))
  try {
    const source = {
      id: 'v1', kind: 'audio', url: '/canvas-studio/assets/p1/old.mp3', title: '配音',
      x: 0, y: 0, width: 260, height: 84, createdAt: 1000, duration: 3,
      toolName: 'tts_voiceover', runId: 'v1', origin: 'agent', sourceIds: [],
      operationType: 'text-to-audio',
      generationPrompt: JSON.stringify({
        prompt: '旧词', system_prompt: '低沉男声，慢速',
        refaudio: 'handle-ref', speed: 0.9, pitchSemitones: -2, shotNodeIds: ['card-1'],
      }),
      error: '生成失败: HTTP 500',
    }
    const card = {
      id: 'card-1', kind: 'text', title: '分镜 1', text: '镜 1', x: 0, y: 0, width: 360, height: 220,
      createdAt: 900, toolName: 'submit_storyboard_for_approval', origin: 'agent', sourceIds: [], operationType: 'storyboard',
    }
    const registry = mutableRegistry([source, card], [], dir)
    const sink = []
    stubSpeechFetch(sink)

    const result = await generateAsset(registry, 'tts_voiceover', 'p1', {
      ...JSON.parse(source.generationPrompt),
      retryOf: 'v1',
    })

    const body = sink[0]
    assert.equal(body.input.prompt, '旧词', '新键 prompt 必须当合成文本重放')
    assert.equal(body.input.system_prompt, '低沉男声，慢速', '新键 system_prompt 必须当声音设计重放')
    assert.ok(!('retryOf' in body), 'retryOf 是本地锚点，不许进后端请求体')

    const saved = registry.nodes().find((node) => node.id === 'v1')
    assert.ok(saved !== undefined)
    assert.equal(result.nodeId, 'v1', '重放复用原节点 id')
    assert.equal(registry.log().includes('appendCanvasNode'), false, '重放不追加新节点')
    const prompt = JSON.parse(saved.generationPrompt)
    assert.equal(prompt.prompt, '旧词')
    assert.equal(prompt.system_prompt, '低沉男声，慢速')
    assert.equal(prompt.refaudio, 'handle-ref', '参考音色必须随节点落盘（重试不丢音色克隆）')
    assert.equal(prompt.speed, 0.9, '语速后处理参数必须落卡')
    assert.equal(prompt.pitchSemitones, -2, '音高后处理参数必须落卡')
    assert.deepEqual(prompt.shotNodeIds, ['card-1'], '显式绑镜随节点落盘')
    assert.equal(saved.lyrics, '旧词', '节点 lyrics 同步新文本')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
