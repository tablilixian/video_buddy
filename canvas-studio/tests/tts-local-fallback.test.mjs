/**
 * PR0 · 本地 TTS 兜底（2026-12-17，audio-first 前置）行为测试。
 *
 * 守四件事：
 * 1. 环境变量解析：mode / url / voice / timeout 默认值与覆盖；
 * 2. 兜底触发判据：后端/网络类错误才兜，余额不足与用户打断不兜；
 * 3. 引擎顺序：auto 先 edge 后 say，单个失败自动换下一个；off 不兜；
 * 4. edge 引擎真实 HTTP 行为（本地 127.0.0.1 假服务）：成功拿字节、非 2xx / 非音频 / 过短都判失败。
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'

import {
  localTtsEnginesOf,
  parseLocalTtsMode,
  resolveLocalTtsConfig,
  runEdgeLocalSpeech,
  shouldFallbackToLocalTts,
  synthesizeLocalSpeech,
} from '../lib/tts-local.js'

test('本地 TTS 配置：默认 auto + 默认地址/音色/超时；环境变量可覆盖', () => {
  const defaults = resolveLocalTtsConfig({})
  assert.equal(defaults.mode, 'auto')
  assert.equal(defaults.edgeUrl, 'http://127.0.0.1:5050')
  assert.equal(defaults.edgeKey, 'your_api_key_here')
  assert.equal(defaults.edgeVoice, 'zh-CN-YunjianNeural')
  assert.equal(defaults.sayVoice, 'Tingting')
  assert.equal(defaults.timeoutMs, 60_000)

  const custom = resolveLocalTtsConfig({
    CANVAS_STUDIO_LOCAL_TTS: 'say',
    CANVAS_STUDIO_LOCAL_TTS_URL: 'http://127.0.0.1:9000/',
    CANVAS_STUDIO_LOCAL_TTS_KEY: 'k',
    CANVAS_STUDIO_LOCAL_TTS_VOICE: 'zh-CN-XiaoxiaoNeural',
    CANVAS_STUDIO_LOCAL_TTS_SAY_VOICE: 'Meijia',
    CANVAS_STUDIO_LOCAL_TTS_TIMEOUT_MS: '15000',
  })
  assert.equal(custom.mode, 'say')
  assert.equal(custom.edgeUrl, 'http://127.0.0.1:9000')
  assert.equal(custom.edgeKey, 'k')
  assert.equal(custom.edgeVoice, 'zh-CN-XiaoxiaoNeural')
  assert.equal(custom.sayVoice, 'Meijia')
  assert.equal(custom.timeoutMs, 15_000)
})

test('本地 TTS 模式解析与引擎顺序', () => {
  assert.equal(parseLocalTtsMode(undefined), 'auto')
  assert.equal(parseLocalTtsMode('0'), 'off')
  assert.equal(parseLocalTtsMode('off'), 'off')
  assert.equal(parseLocalTtsMode('EDGE'), 'edge')
  assert.equal(parseLocalTtsMode('say'), 'say')
  assert.deepEqual(localTtsEnginesOf('auto'), ['edge', 'say'])
  assert.deepEqual(localTtsEnginesOf('edge'), ['edge'])
  assert.deepEqual(localTtsEnginesOf('say'), ['say'])
  assert.deepEqual(localTtsEnginesOf('off'), [])
})

test('兜底判据：GEN/NET/PROV 与无码网络异常兜底；BILL / 用户打断不兜', () => {
  assert.equal(shouldFallbackToLocalTts({ code: 'CS-GEN-210' }), true)
  assert.equal(shouldFallbackToLocalTts({ code: 'CS-NET-012' }), true)
  assert.equal(shouldFallbackToLocalTts({ code: 'CS-PROV-014' }), true)
  assert.equal(shouldFallbackToLocalTts(new TypeError('fetch failed')), true)
  assert.equal(shouldFallbackToLocalTts({ code: 'CS-BILL-002' }), false)
  assert.equal(shouldFallbackToLocalTts({ code: 'CS-BILL-001' }), false)
  assert.equal(shouldFallbackToLocalTts({ code: 'CS-GEN-207' }), false)
  assert.equal(shouldFallbackToLocalTts(Object.assign(new Error('aborted'), { name: 'AbortError' })), false)
  assert.equal(shouldFallbackToLocalTts(undefined), false)
})

test('引擎编排：auto 先 edge 后 say；edge 失败自动换 say；off 不调用', async () => {
  const config = resolveLocalTtsConfig({ CANVAS_STUDIO_LOCAL_TTS: 'auto' })
  const calls = []
  const ok = await synthesizeLocalSpeech('测试文本', config, {
    deps: {
      runEdge: async () => {
        calls.push('edge')
        throw new Error('connection refused')
      },
      runSay: async () => {
        calls.push('say')
        return Buffer.alloc(1024, 1)
      },
    },
  })
  assert.deepEqual(calls, ['edge', 'say'])
  assert.equal(ok.output?.engine, 'say')
  assert.equal(ok.output?.ext, 'mp3')
  assert.equal(ok.errors.length, 1)
  assert.match(ok.errors[0] ?? '', /edge: connection refused/u)

  const edgeFirst = await synthesizeLocalSpeech('测试文本', config, {
    deps: {
      runEdge: async () => Buffer.alloc(2048, 2),
      runSay: async () => {
        throw new Error('should not be called')
      },
    },
  })
  assert.equal(edgeFirst.output?.engine, 'edge')

  const offConfig = resolveLocalTtsConfig({ CANVAS_STUDIO_LOCAL_TTS: 'off' })
  let called = false
  const off = await synthesizeLocalSpeech('测试文本', offConfig, {
    deps: {
      runEdge: async () => {
        called = true
        return Buffer.alloc(2048)
      },
      runSay: async () => {
        called = true
        return Buffer.alloc(2048)
      },
    },
  })
  assert.equal(called, false)
  assert.equal(off.output, undefined)
  assert.deepEqual(off.errors, [])
})

test('edge 引擎：真实 HTTP 请求形状正确，返回音频字节；非 2xx / 非音频 / 过短都判失败', async () => {
  const requests = []
  let mode = 'ok'
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += String(chunk) })
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization, body: JSON.parse(body) })
      if (mode === 'ok') {
        res.writeHead(200, { 'content-type': 'audio/mpeg' })
        res.end(Buffer.alloc(4096, 7))
        return
      }
      if (mode === 'html') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end('<html>not audio</html>')
        return
      }
      if (mode === 'short') {
        res.writeHead(200, { 'content-type': 'audio/mpeg' })
        res.end(Buffer.alloc(10, 7))
        return
      }
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end('{"error":"boom"}')
    })
  })
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const config = resolveLocalTtsConfig({
    CANVAS_STUDIO_LOCAL_TTS: 'edge',
    CANVAS_STUDIO_LOCAL_TTS_URL: `http://127.0.0.1:${String(port)}`,
    CANVAS_STUDIO_LOCAL_TTS_KEY: 'test-key',
    CANVAS_STUDIO_LOCAL_TTS_VOICE: 'zh-CN-YunjianNeural',
    CANVAS_STUDIO_LOCAL_TTS_TIMEOUT_MS: '5000',
  })
  try {
    const bytes = await runEdgeLocalSpeech('第一句旁白。', config)
    assert.equal(bytes.length, 4096)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].method, 'POST')
    assert.equal(requests[0].url, '/v1/audio/speech')
    assert.equal(requests[0].authorization, 'Bearer test-key')
    assert.equal(requests[0].body.input, '第一句旁白。')
    assert.equal(requests[0].body.voice, 'zh-CN-YunjianNeural')
    assert.equal(requests[0].body.response_format, 'mp3')

    mode = 'html'
    await assert.rejects(() => runEdgeLocalSpeech('x', config), /非音频/u)
    mode = 'short'
    await assert.rejects(() => runEdgeLocalSpeech('x', config), /过短/u)
    mode = 'error'
    await assert.rejects(() => runEdgeLocalSpeech('x', config), /HTTP 500/u)
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise))
  }
})
