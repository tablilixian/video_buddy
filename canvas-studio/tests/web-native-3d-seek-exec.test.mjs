// Layer 1 · J3/J4 行为级执行验证（不依赖 Electron / 浏览器）。
//
// 字符串断言只能证明「脚本里有这行字」；这里用 vm + 最小 DOM shim **真执行**产品生成的
// seekRuntimeScript(shotId, true)，喂一个假的 window.__wn3d，断言：
//   - 收到 wn:seek → renderAt(t 秒) 被调用、参数正确
//   - ack 真的带 webgl:true / driftMs:0
//   - ready 真的等 buildReady resolve 之后才 post（J4 门）
//   - 非 3D 脚本走同一 shim 时不碰 __wn3d（零回归）
//
// 这是 S0 探针在 Electron 消失后仍能在本机跑的等价行为证明（协议层，非像素层；
// 像素级同帧幂等由 S0 探针历史报告 9/9 覆盖，接线语义未变）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { seekRuntimeScript, SEEK_MESSAGE } = await import(resolve(ROOT, 'lib', 'web-native', 'render-seek.js'))
import '../lib/errors/catalog.js'

/**
 * 造一个最小浏览器环境，跑自求值 seek runtime。
 * 返回 env，调用方通过 env.postToPage(data) 发 wn:seek，读 env.sent 收 ack/ready。
 */
function runScript(script, wn3dOverride) {
  const sent = []
  let messageHandler = null
  let renderCalls = []
  const rafQueue = []
  const flushRaf = () => {
    while (rafQueue.length > 0) {
      const cb = rafQueue.shift()
      cb(null)
    }
  }
  let resolveBuild
  const buildReady = new Promise((r) => { resolveBuild = r })
  const wn3d = wn3dOverride ?? {
    buildReady,
    renderAt: (t) => { renderCalls.push(t) },
  }
  const parent = {
    postMessage: (data) => { sent.push(data) },
  }
  const sandbox = {
    console,
    Promise,
    JSON,
    Math,
    Number,
    isNaN,
    parent,
    window: { __wn3d: wn3d },
    document: { getAnimations: () => [] },
    addEventListener: (type, fn) => { if (type === 'message') messageHandler = fn },
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length },
    setTimeout: (fn) => { fn(); return 0 },
    clearInterval: () => {},
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(script, sandbox)
  return {
    sent,
    wn3d,
    get renderCalls() { return renderCalls },
    postToPage: async (data) => {
      await messageHandler({ data })
      // 两拍 rAF 门：推进队列直到 ack 发出（脚本内 handle 是 async）。
      for (let i = 0; i < 10 && !sent.some((s) => s.type === SEEK_MESSAGE.ack); i += 1) {
        flushRaf()
        await new Promise((r) => setImmediate(r))
      }
    },
    resolveBuild: () => { resolveBuild() },
    flushRaf,
  }
}

test('L1 执行：3D 脚本收到 wn:seek → renderAt(t 秒) 真的被调用', async () => {
  const env = runScript(seekRuntimeScript('s1', true))
  await env.resolveBuild()
  await env.postToPage({ type: SEEK_MESSAGE.seek, shotId: 's1', frame: 30, timeMs: 1000, warmup: false })
  assert.equal(env.renderCalls.length, 1, 'renderAt 必须被调用一次')
  assert.equal(env.renderCalls[0], 1, '时间是秒（1000ms → 1s）')
})

test('L1 执行：3D ack 带 webgl:true 且 driftMs:0（C10 animations:0 合法）', async () => {
  const env = runScript(seekRuntimeScript('s1', true))
  await env.resolveBuild()
  await env.postToPage({ type: SEEK_MESSAGE.seek, shotId: 's1', frame: 45, timeMs: 1500, warmup: false })
  const ack = env.sent.find((s) => s.type === SEEK_MESSAGE.ack)
  assert.ok(ack, '必须有 ack')
  assert.equal(ack.ok, true)
  assert.equal(ack.webgl, true, 'ack 带 webgl 标记')
  assert.equal(ack.driftMs, 0, '无 CSS 动画时 driftMs 必须是 0 不是 NaN')
  assert.equal(ack.frame, 45)
})

test('L1 执行：J4 门 —— ready 推迟到 buildReady resolve 之后', async () => {
  const env = runScript(seekRuntimeScript('s1', true))
  // buildReady 未 resolve：此时不该有 ready。
  await new Promise((r) => setImmediate(r))
  assert.equal(env.sent.some((s) => s.type === SEEK_MESSAGE.ready), false, 'buildReady 未好时不许发 ready')
  // 模拟首帧 seek 也不影响 ready 门。
  await env.postToPage({ type: SEEK_MESSAGE.seek, shotId: 's1', frame: 0, timeMs: 0, warmup: false })
  assert.equal(env.sent.some((s) => s.type === SEEK_MESSAGE.ready), false)
  // resolve buildReady → ready 才发出。
  env.resolveBuild()
  await new Promise((r) => setImmediate(r))
  assert.equal(env.sent.some((s) => s.type === SEEK_MESSAGE.ready), true, 'buildReady 好后必须发 ready')
})

test('L1 执行：非 3D 脚本不碰 __wn3d、ready 立即发', async () => {
  const env = runScript(seekRuntimeScript('s1', false))
  await new Promise((r) => setImmediate(r))
  assert.equal(env.sent.some((s) => s.type === SEEK_MESSAGE.ready), true, '非 3D ready 立即发')
  await env.postToPage({ type: SEEK_MESSAGE.seek, shotId: 's1', frame: 10, timeMs: 333.33, warmup: false })
  assert.equal(env.renderCalls.length, 0, '非 3D 不许调 renderAt')
  const ack = env.sent.find((s) => s.type === SEEK_MESSAGE.ack)
  assert.equal(ack.webgl, undefined, '非 3D ack 不带 webgl')
})

test('L2 执行：缺 renderAt 时 ready 照常发（不破坏时序），首帧 seek 的 ack 显式失败', async () => {
  const env = runScript(seekRuntimeScript('s1', true), { buildReady: Promise.resolve() })
  await new Promise((r) => setImmediate(r))
  assert.equal(env.sent.some((s) => s.type === SEEK_MESSAGE.ready), true, '缺 renderAt 也必须发 ready，否则渲染侧等满 15s 超时')
  await env.postToPage({ type: SEEK_MESSAGE.seek, shotId: 's1', frame: 0, timeMs: 0, warmup: false })
  const acks = env.sent.filter((s) => s.type === SEEK_MESSAGE.ack)
  assert.ok(acks.length > 0, '必须回 ack')
  assert.equal(acks[0].ok, false, '缺 renderAt 的 ack 必须 ok=false')
  assert.match(acks[0].reason, /renderAt/u, '回执必须点名缺 renderAt，而不是静默黑屏')
})
