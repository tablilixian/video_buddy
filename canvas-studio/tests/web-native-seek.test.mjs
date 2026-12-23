// CV-500 · T-10：seek 协议 + 帧就绪双门的判据。
//
// 这一批只判「协议与判据本身」：帧号换算、注入脚本的形态（双门是否真的在、次数是否锁死）、
// ack 判定的严格性、以及 WN-08 比较器能否被判据复用。真窗口里的像素全等在
// `scripts/probe/web-native-seek.probe.mjs`（同帧连截 + 120 帧无串帧）验。
//
// 运行：corepack yarn workspace canvas-studio build && corepack yarn workspace canvas-studio test:smoke
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  READBACK_TOLERANCE_MS,
  SEEK_MESSAGE,
  VIDEO_READBACK_TOLERANCE_MS,
  WARMUP_TICKS,
  frameCountOf,
  frameToMs,
  judgeSeekAck,
  seekRequestOf,
  seekRuntimeScript,
} from '../lib/web-native/render-seek.js'
import { compareFrames, sameFrameStable } from '../lib/web-native/rules/idempotent.js'
import '../lib/errors/catalog.js'

// ── 帧号 ↔ 时间 ──
test('T-10 帧号换算：全局帧号时钟，30/25/24fps 都对得上（含 delay 相位）', () => {
  assert.equal(frameToMs(0, 30), 0)
  assert.equal(frameToMs(30, 30), 1000)
  assert.equal(frameToMs(1, 30), 1000 / 30)
  assert.equal(frameToMs(25, 25), 1000)
  assert.equal(frameToMs(24, 24), 1000)
  assert.equal(frameToMs(180, 30), 6000)
  // 单调递增：同一 fps 下帧号越大时间越大（浮点也不许回退）。
  let previous = -1
  for (let frame = 0; frame < 200; frame += 1) {
    const ms = frameToMs(frame, 30)
    assert.ok(ms > previous, `第 ${String(frame)} 帧时间没有递增`)
    previous = ms
  }
})

test('T-10 帧号换算：非法入参抛错（浮点帧号 / 0 帧率别静默算成 0）', () => {
  assert.throws(() => frameToMs(-1, 30), /帧号非法/u)
  assert.throws(() => frameToMs(Number.NaN, 30), /帧号非法/u)
  assert.throws(() => frameToMs(0, 0), /帧率非法/u)
  assert.throws(() => frameCountOf(0, 30), /镜时长非法/u)
  assert.equal(frameCountOf(6, 30), 180)
  assert.equal(frameCountOf(3.2, 30), 96, '半帧不算一帧（向下取整）')
})

test('T-10 请求体：带 shotId 做归属校验；预热默认关闭，首帧才显式打开', () => {
  const request = seekRequestOf('shot-01', 45, 30)
  assert.equal(request.type, SEEK_MESSAGE.seek)
  assert.equal(request.shotId, 'shot-01')
  assert.equal(request.frame, 45)
  assert.equal(request.timeMs, 1500)
  assert.equal(request.warmup, false, '逐帧预热会让 900 帧从 3.5 分钟变 16 分钟（M-09）')
  assert.equal(seekRequestOf('shot-01', 0, 30, true).warmup, true, '首帧可以显式要求预热')
})

// ── 注入脚本的形态（双门必须在，且次数锁死） ──
test('T-10 注入脚本：可求值、只依赖浏览器 API、内联自足', () => {
  const script = seekRuntimeScript('shot-01')
  assert.doesNotThrow(() => new Function(script), '生成物必须能被直接求值')
  assert.ok(!/\bimport\b/u.test(script), '沙箱下不能外链/模块化')
  assert.ok(!/\bfetch\s*\(/u.test(script), '不许联网')
  assert.match(script, /document\.getAnimations\(\)/u)
  assert.match(script, /\.pause\(\)/u)
  assert.match(script, /\.currentTime\s*=/u)
  assert.match(script, /addEventListener\("message"/u)
  assert.match(script, /parent\.postMessage/u)
  assert.match(script, /"shot-01"/u, 'shotId 要烧进脚本做归属校验')
})

test('T-10 注入脚本：帧就绪双门 —— 两拍 rAF 常驻，60 次预热只走首帧', () => {
  const script = seekRuntimeScript('shot-01')
  assert.equal(WARMUP_TICKS, 60, '预热 tick 数照 HF 锁死，不许按负载浮动')
  assert.match(script, new RegExp(`WARMUP = ${String(WARMUP_TICKS)}`, 'u'), '预热次数必须是常量')
  // 预热必须被 data.warmup 守卫：逐帧做是 1.1s/帧，900 帧会从 3.5 分钟变 16 分钟（M-09）。
  assert.match(script, /if \(data\.warmup === true\) \{ for \(var t = 0; t < WARMUP; t \+= 1\) await nextFrame\(\); \}/u,
    '预热必须由 data.warmup 显式声明，且只在 applyTime 之后')
  const warmAt = script.indexOf('for (var t = 0; t < WARMUP')
  const applyAt = script.indexOf('applyTime(data.timeMs)')
  assert.ok(warmAt > applyAt && applyAt > 0, '预热 tick 必须在 applyTime 之后')
  // 两拍：一行里连写两次 nextFrame 也是两拍，但分开写更好读 —— 这里只断言出现两次。
  const gates = script.match(/await nextFrame\(\);/gu) ?? []
  assert.ok(gates.length >= 3, `预热循环 + 两拍 rAF 至少 3 处 nextFrame，实际 ${String(gates.length)}`)
  assert.match(script, /await nextFrame\(\); await nextFrame\(\);/u, '两拍 rAF 必须连着写完（少一拍会截到上一帧）')
  // 顺序门：先 pause、再 applyTime、再预热 —— 反过来会把动画跑起来再 seek，白预热。
  const pauseAt = script.indexOf('pauseAll()')
  assert.ok(pauseAt > 0 && pauseAt < applyAt, 'pause → applyTime 的顺序被打乱了')
})

test('T-10 注入脚本：伪元素动画被跳过（::before 无法单独 seek，硬设会抛）', () => {
  const script = seekRuntimeScript('shot-01')
  assert.match(script, /pseudoElement/u)
})

// ── ack 判定 ──
test('T-10 ack 判定：到位通过；帧号不符 / 偏差超限 / 没有回执 / 非 JSON 全部判失败', () => {
  const good = JSON.stringify({ type: SEEK_MESSAGE.ack, shotId: 'shot-01', frame: 45, ok: true, animations: 12, seeked: 12, driftMs: 0, warmupTicks: 60 })
  const okAck = judgeSeekAck(good, 45)
  assert.equal(okAck.ok, true, okAck.detail)
  assert.equal(okAck.animations, 12)
  assert.match(okAck.detail, /12 个动画 seek 到位/u)

  // 帧号不符：这是串帧的直接证据，必须判红。
  assert.equal(judgeSeekAck(good, 46).ok, false)
  assert.match(judgeSeekAck(good, 46).detail, /帧号不符/u)

  // 回读偏差超容差：动画没到位（这是 seek 静默失败的典型形态）。
  const drifted = JSON.stringify({ type: SEEK_MESSAGE.ack, shotId: 'shot-01', frame: 45, ok: true, animations: 3, driftMs: READBACK_TOLERANCE_MS + 0.5 })
  assert.equal(judgeSeekAck(drifted, 45).ok, false)
  assert.match(judgeSeekAck(drifted, 45).detail, /没到位/u)

  // 缺回执 / 空串 / 非 JSON / 非对象：一律失败，不许「没消息 = 通过」。
  assert.equal(judgeSeekAck(undefined, 45).ok, false)
  assert.equal(judgeSeekAck('   ', 45).ok, false)
  assert.equal(judgeSeekAck('not-json', 45).ok, false)
  assert.equal(judgeSeekAck('null', 45).ok, false)
  assert.match(judgeSeekAck('not-json', 45).detail, /不是 JSON/u)

  // busy 拒收也算失败（并发 seek 是串帧的另一种来源）。
  const busy = JSON.stringify({ type: SEEK_MESSAGE.ack, shotId: 'shot-01', frame: 45, ok: false, reason: 'busy' })
  assert.equal(judgeSeekAck(busy, 45).ok, false)
  assert.match(judgeSeekAck(busy, 45).detail, /busy/u)
})

test('T-10 ack 判定：静态镜（无动画）也要求回执，不是「没动画就跳过」', () => {
  const still = JSON.stringify({ type: SEEK_MESSAGE.ack, shotId: 's', frame: 0, ok: true, animations: 0, seeked: 0, driftMs: 0 })
  const verdict = judgeSeekAck(still, 0)
  assert.equal(verdict.ok, true)
  assert.match(verdict.detail, /静态镜/u)
  assert.equal(judgeSeekAck(undefined, 0).ok, false, '静态镜同样不许缺回执')
})

// ── 与 WN-08 同一条判据 ──
test('T-10 与 WN-08 同判据：同一帧连截两次必须逐字节全等（复用的是同一个比较器）', () => {
  const frameA = new Uint8Array(64 * 4).fill(17)
  const frameB = new Uint8Array(64 * 4).fill(17)
  assert.equal(sameFrameStable(compareFrames(frameA, frameB)), true)

  // 反例：第二次截图赶在合成前，抓到上一帧 ⇒ 大面积不同，必须判不等。
  const stale = new Uint8Array(64 * 4).fill(200)
  const diff = compareFrames(frameA, stale)
  assert.equal(diff.identical, false)
  assert.equal(diff.ratio, 1)
  assert.equal(sameFrameStable(diff), false)
})

// ── 2026-12-23：视频回读校验 + 片段/循环 seek 行为 ──
// 真机故障：web-native 路由整文件 200 ⇒ video.seekable=[0,0]、currentTime 恒 0，
// 但 `seeked` 事件照常触发 ⇒ 旧逻辑「!ok 且漂移 >0.1 才抛」把冻结放行成通过。
test('2026-12-23 ack 判定：videoSeeked 必须带容差内的 videoDriftMs，否则判失败', () => {
  const good = JSON.stringify({
    type: SEEK_MESSAGE.ack, shotId: 's', frame: 0, ok: true,
    animations: 0, driftMs: 0, videoSeeked: 2, videoDriftMs: 12.5,
  })
  const verdict = judgeSeekAck(good, 0)
  assert.equal(verdict.ok, true, verdict.detail)
  assert.match(verdict.detail, /视频 2 个回读偏差 12\.50ms/u)

  const missing = JSON.stringify({
    type: SEEK_MESSAGE.ack, shotId: 's', frame: 0, ok: true,
    animations: 0, driftMs: 0, videoSeeked: 1,
  })
  const missingVerdict = judgeSeekAck(missing, 0)
  assert.equal(missingVerdict.ok, false)
  assert.match(missingVerdict.detail, /缺 videoDriftMs/u)

  const drifted = JSON.stringify({
    type: SEEK_MESSAGE.ack, shotId: 's', frame: 0, ok: true,
    animations: 0, driftMs: 0, videoSeeked: 1, videoDriftMs: VIDEO_READBACK_TOLERANCE_MS + 1,
  })
  const driftedVerdict = judgeSeekAck(drifted, 0)
  assert.equal(driftedVerdict.ok, false)
  assert.match(driftedVerdict.detail, /视频回读偏差/u)

  // 无视频的 ack（不带 videoSeeked）保持原判据，不受影响。
  const noVideo = JSON.stringify({ type: SEEK_MESSAGE.ack, shotId: 's', frame: 0, ok: true, animations: 1, driftMs: 0 })
  assert.equal(judgeSeekAck(noVideo, 0).ok, true)
})

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function fakeVideo({ duration = 10, attrs = {}, seekableMax = duration } = {}) {
  let current = Math.min(0, seekableMax)
  const listeners = new Map()
  const video = {
    readyState: 4,
    duration,
    loop: Object.prototype.hasOwnProperty.call(attrs, 'loop'),
    getAttribute: (name) => (Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null),
    hasAttribute: (name) => Object.prototype.hasOwnProperty.call(attrs, name),
    pause() {},
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name)?.add(fn)
    },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn) },
    requestVideoFrameCallback(cb) { setTimeout(() => cb(0, {}), 0) },
  }
  Object.defineProperty(video, 'currentTime', {
    get: () => current,
    set: (value) => {
      // seekableMax=0 模拟「路由不支持 Range」：赋值被钳回 0（seeked 仍触发）。
      current = Math.min(Math.max(value, 0), seekableMax)
      const pending = [...(listeners.get('seeked') ?? [])]
      setTimeout(() => { for (const fn of pending) fn({}) }, 0)
    },
  })
  return video
}

function runSeekRuntime(videos) {
  const acks = []
  let onMessage
  const document = {
    getAnimations: () => [],
    querySelectorAll: (selector) => (selector === 'video' ? videos : []),
  }
  const parent = { postMessage: (message) => { acks.push(message) } }
  const addEventListener = (type, fn) => { if (type === 'message') onMessage = fn }
  const requestAnimationFrame = (cb) => { setTimeout(() => cb(0), 0) }
  const script = seekRuntimeScript('S1-Sh1', false, true)
  const run = new Function('document', 'parent', 'addEventListener', 'requestAnimationFrame', script)
  run(document, parent, addEventListener, requestAnimationFrame)
  return {
    async seek(timeMs, frame = 0) {
      const from = acks.length
      onMessage({ data: { type: SEEK_MESSAGE.seek, shotId: 'S1-Sh1', frame, timeMs, warmup: false } })
      for (let i = 0; i < 400; i += 1) {
        if (acks.length > from) return acks[acks.length - 1]
        await sleep(5)
      }
      throw new Error('等待 seek ack 超时')
    },
  }
}

test('2026-12-23 seek runtime：视频片段参数（data-wn-start/end/delay）与 loop 循环、出点定格', async () => {
  const video = fakeVideo({ duration: 10, attrs: { 'data-wn-start': '3', 'data-wn-end': '5' } })
  const runtime = runSeekRuntime([video])

  const first = await runtime.seek(0)
  assert.equal(first.ok, true, first.reason)
  assert.equal(video.currentTime, 3, '镜内 0s → 入点 3s')

  const mid = await runtime.seek(1500)
  assert.equal(mid.ok, true, mid.reason)
  assert.ok(Math.abs(video.currentTime - 4.5) < 1e-6, `2.5s 处应为 4.5，实得 ${video.currentTime}`)

  const beyond = await runtime.seek(9000)
  assert.equal(beyond.ok, true, beyond.reason)
  assert.ok(Math.abs(video.currentTime - 4.999) < 0.002, `无 loop 播到出点定格，实得 ${video.currentTime}`)
  assert.equal(beyond.videoSeeked, 1)
  assert.ok(beyond.videoDriftMs <= VIDEO_READBACK_TOLERANCE_MS)
})

test('2026-12-23 seek runtime：loop 在 [start,end) 内循环；data-wn-delay 之前停在入点', async () => {
  const video = fakeVideo({
    duration: 10,
    attrs: { loop: '', 'data-wn-start': '3', 'data-wn-end': '5', 'data-wn-delay': '1' },
  })
  const runtime = runSeekRuntime([video])

  await runtime.seek(500)
  assert.equal(video.currentTime, 3, 'delay 之前停在入点')
  await runtime.seek(1500)
  assert.ok(Math.abs(video.currentTime - 3.5) < 1e-6, `delay 后 0.5s → 3.5，实得 ${video.currentTime}`)
  await runtime.seek(3100)
  assert.ok(Math.abs(video.currentTime - 3.1) < 1e-6, `绕回窗口开头 3.1，实得 ${video.currentTime}`)
})

test('2026-12-23 seek runtime：视频回读被钳住 / 参数非法 ⇒ ack.ok=false 明确报错，不再静默', async () => {
  const frozen = fakeVideo({ duration: 10, seekableMax: 0 })
  const frozenAck = await runSeekRuntime([frozen]).seek(2500)
  assert.equal(frozenAck.ok, false, 'currentTime 被钳在 0 时必须拒收')
  assert.match(frozenAck.reason, /seek 未到位/u)
  assert.match(frozenAck.reason, /回读 0\.000s/u)

  const badAttr = fakeVideo({ duration: 10, attrs: { 'data-wn-start': 'abc' } })
  const badAck = await runSeekRuntime([badAttr]).seek(500)
  assert.equal(badAck.ok, false)
  assert.match(badAck.reason, /data-wn-start/u)

  const overflow = fakeVideo({ duration: 4, attrs: { 'data-wn-start': '5' } })
  const overflowAck = await runSeekRuntime([overflow]).seek(500)
  assert.equal(overflowAck.ok, false)
  assert.match(overflowAck.reason, /超出片长/u)
})
