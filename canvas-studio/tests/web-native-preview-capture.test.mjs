/**
 * T-27 接线判据：web_preview_open 的结果文本 → 弹层请求（CV-500）。
 *
 * 协议层本身由 web-native-preview-bridge.test.mjs 钉住；这里钉的是「Host 回执能不能
 * 被客户端可靠读到」这条接缝。判据错一条，真机上会出现「工具说预览已打开、界面什么
 * 都没有」或者「别的工具结果误开弹层」。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib')
const {
  PREVIEW_TEXT, previewResultTextOf, parsePreviewResult, createWebPreviewCaptureDefinition,
} = await import(join(LIB, 'web-preview-capture.js'))
const { previewSeekRequest } = await import(join(LIB, 'web-native', 'preview-bridge.js'))
const { SEEK_MESSAGE } = await import(join(LIB, 'web-native', 'render-seek.js'))
const {
  openWebPreview, closeWebPreview, getWebPreviewSnapshot, subscribeWebPreview, resetWebPreviewForTests,
} = await import(join(LIB, 'web-preview-store.js'))

const REQUEST = {
  url: 'http://127.0.0.1:43120/canvas-studio/web-native-shell/p1/s1?w=1920&h=1080',
  projectId: 'p1', shotId: 's1', frame: 30, width: 1920, height: 1080,
}

function resultBlocks(text) {
  return [{ type: 'tool-result', content: [{ type: 'text', text }] }]
}

test('T-27 回执解析：Host 的写法与客户端的读法往返一致', () => {
  const text = previewResultTextOf(REQUEST, true)
  assert.ok(text.includes(PREVIEW_TEXT.url))
  assert.deepEqual(parsePreviewResult(resultBlocks(text)), REQUEST)
  // 真 Host 实际回执（data.json 缺失分支 + 中文全角空格）也要能读。
  const hostText = [
    `预览地址：${REQUEST.url}`,
    '镜：p1/s1　画幅：页面 data-canvas 声明',
    '停在第 30 帧',
    '⚠ 该镜没有 data.json：`data-bind` 会以占位文本显示（有意的静态镜可忽略）',
  ].join('\n')
  const parsed = parsePreviewResult(resultBlocks(hostText))
  assert.equal(parsed?.url, REQUEST.url)
  assert.equal(parsed?.frame, 30)
  assert.equal(parsed?.width, 1920, '画幅未声明时按页面缺省 1920×1080')
  assert.equal(parsed?.height, 1080)
})

test('T-27 回执解析：格式不对一律不弹，不拿半截数据开 404 iframe', () => {
  assert.equal(parsePreviewResult(resultBlocks('渲染完成')), null)
  assert.equal(parsePreviewResult(resultBlocks('预览地址：http://127.0.0.1:1/x')), null)
  assert.equal(parsePreviewResult(null), null)
  assert.equal(parsePreviewResult([{ type: 'text', text: '' }]), null)
})

test('T-27 事件配对：只认 web_preview_open 的 callId，别的结果不误开', () => {
  const opened = []
  const definition = createWebPreviewCaptureDefinition((request) => { opened.push(request) })
  const call = { type: 'tool/call', data: { callId: 'c1', name: 'web_preview_open' } }
  const otherCall = { type: 'tool/call', data: { callId: 'c2', name: 'web_render_shot' } }
  assert.equal(definition.kind, 'canvas-studio-web-preview')
  assert.deepEqual(definition.match(otherCall), null)
  assert.deepEqual(definition.match(call), { id: 'c1', role: 'start' })
  const state = definition.start({}, { event: call })
  const result = { type: 'tool/result', data: { message: { source: { callId: 'c1' }, content: resultBlocks(previewResultTextOf(REQUEST, true)) } } }
  definition.update({ state }, { event: result })
  assert.equal(opened.length, 1)
  assert.equal(opened[0].shotId, 's1')
  // 别的 callId 的结果 + 失败结果都不弹。
  definition.update({ state }, { event: { ...result, data: { ...result.data, message: { ...result.data.message, source: { callId: 'c9' } } } } })
  definition.update({ state }, { event: { ...result, data: { error: { code: 'X' }, ...result.data } } })
  assert.equal(opened.length, 1, '误弹层比不弹更难排查，必须按 callId 与 error 双重挡住')
})

test('T-27 接缝：解析出的帧号喂进同一 seek 协议，帧时钟不漂移', () => {
  const parsed = parsePreviewResult(resultBlocks(previewResultTextOf(REQUEST, true)))
  const seek = previewSeekRequest(parsed.shotId, parsed.frame, 30, 900)
  assert.equal(seek.type, SEEK_MESSAGE.seek)
  assert.equal(seek.frame, 30)
  assert.equal(seek.timeMs, 1000, '第 30 帧 @30fps = 1.000s')
  assert.equal(seek.warmup, false)
})

// ── CV-500 P0-4 · 关掉就重弹 ────────────────────────────────────────────────

function previewFlow(callId) {
  const definition = createWebPreviewCaptureDefinition(() => {})
  const call = { type: 'tool/call', data: { callId, name: 'web_preview_open' } }
  const state = definition.start({}, { event: call })
  const result = { type: 'tool/result', data: { message: { source: { callId }, content: resultBlocks(previewResultTextOf(REQUEST, true)) } } }
  return { definition, state, result }
}

test('P0-4 capture 层：同一 tool/result 重放两次 ⇒ onOpen 只触发一次', () => {
  const opened = []
  const definition = createWebPreviewCaptureDefinition((request) => { opened.push(request) })
  const { state, result } = previewFlow('c1')
  definition.update({ state }, { event: result })
  definition.update({ state }, { event: result })
  assert.equal(opened.length, 1, '事件重放不能重开弹层')
})

test('P0-4 store 层：弹层关掉后同 callId 重放 ⇒ 不再弹（死账挡住重挂载路径）', () => {
  resetWebPreviewForTests()
  // 订阅计数是真正的行为判据：store 死账挡的是 **emit**（UI 重渲染），
  // capture 层重挂载后再触发 onOpen 是合法的 —— 挡不挡弹层由 store 决定。
  let emits = 0
  const unsubscribe = subscribeWebPreview(() => { emits += 1 })
  const spy = createWebPreviewCaptureDefinition((request, callId) => { openWebPreview(request, callId) })
  const callEvent = (callId) => ({ type: 'tool/call', data: { callId, name: 'web_preview_open' } })
  const resultFor = (callId) => ({ type: 'tool/result', data: { message: { source: { callId }, content: resultBlocks(previewResultTextOf(REQUEST, true)) } } })

  // 第一轮：capture → store，弹层出现（open emit 一次）。
  const state1 = spy.start({}, { event: callEvent('c1') })
  spy.update({ state: state1 }, { event: resultFor('c1') })
  assert.notEqual(getWebPreviewSnapshot(), null)
  const afterOpen = emits
  assert.equal(afterOpen, 1, '首次打开必须 emit')

  closeWebPreview()
  assert.equal(getWebPreviewSnapshot(), null)
  const afterClose = emits

  // 第二轮：节点重挂载（state 全新、handled 丢失），同 callId 的结果再放一遍。
  const state2 = spy.start({}, { event: callEvent('c1') })
  spy.update({ state: state2 }, { event: resultFor('c1') })
  assert.equal(getWebPreviewSnapshot(), null, '关掉后事件重放不得自弹')
  assert.equal(emits, afterClose, '重放不得触发 emit（store 死账按 callId 挡住）')

  // 但模型真的再调一次 web_preview_open（新 callId）⇒ 照常弹，去重不许杀合法重开。
  const state3 = spy.start({}, { event: callEvent('c2') })
  spy.update({ state: state3 }, { event: resultFor('c2') })
  assert.notEqual(getWebPreviewSnapshot(), null)
  assert.equal(emits, afterClose + 1, '新 callId 必须照常 emit')

  unsubscribe()
})

// ── 2026-12-03 真机：每次打开客户端都自己弹出上一次的网页预览 ──────────────────
// 会话恢复会把历史 tool/result 全量重放，而 capture 的 handled 标记与 store 死账都活在
// 内存里 —— 重启一次全清空，「上次那条预览」就被当成新事件重演。预览是工具调用的即时
// 副作用（此刻要你看这一镜），不是会话内容，重启不该重播。
test('重启不重播：早于本进程启动的事件不弹，实时事件照弹', () => {
  const opened = []
  const definition = createWebPreviewCaptureDefinition((request) => { opened.push(request) })
  const content = resultBlocks(previewResultTextOf(REQUEST, true))
  const old = Date.now() - 3_600_000

  const staleCall = { type: 'tool/call', data: { callId: 'c-old', name: 'web_preview_open' }, time: old }
  const staleState = definition.start({}, { event: staleCall })
  definition.update({ state: staleState }, {
    event: { type: 'tool/result', time: old, data: { message: { source: { callId: 'c-old' }, content } } },
  })
  assert.equal(opened.length, 0, '历史回放不得自弹上一次的预览（真机就是这里弹的）')

  const liveCall = { type: 'tool/call', data: { callId: 'c-new', name: 'web_preview_open' }, time: Date.now() }
  const liveState = definition.start({}, { event: liveCall })
  definition.update({ state: liveState }, {
    event: { type: 'tool/result', time: Date.now(), data: { message: { source: { callId: 'c-new' }, content } } },
  })
  assert.equal(opened.length, 1, '本次运行产生的预览必须照常弹')

  // 事件不带时间（老的宿主 / 测试桩）：放行，不许因为判不出就把能力关掉。
  const bareState = definition.start({}, { event: { type: 'tool/call', data: { callId: 'c-bare', name: 'web_preview_open' } } })
  definition.update({ state: bareState }, {
    event: { type: 'tool/result', data: { message: { source: { callId: 'c-bare' }, content } } },
  })
  assert.equal(opened.length, 2, '没有时间戳时按旧行为弹（宁可重弹，不能整体失效）')
})

test('重启不重播（store 层）：死账落盘，另一个「进程」实例里同 callId 不再弹', async () => {
  // 用 query 造出第二个模块实例，模拟「客户端重启」；localStorage 由本测试注入。
  const map = new Map()
  globalThis.localStorage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
  }
  try {
    const boot1 = await import(`${join(LIB, 'web-preview-store.js')}?boot=1`)
    let emits1 = 0
    boot1.subscribeWebPreview(() => { emits1 += 1 })
    boot1.openWebPreview(REQUEST, 'c-restart')
    assert.equal(emits1, 1, '首次打开必须弹')
    assert.ok(map.size > 0, '死账必须落盘，否则重启后没人记得这条弹过')
    boot1.closeWebPreview()

    const boot2 = await import(`${join(LIB, 'web-preview-store.js')}?boot=2`)
    let emits2 = 0
    boot2.subscribeWebPreview(() => { emits2 += 1 })
    boot2.openWebPreview(REQUEST, 'c-restart')
    assert.equal(boot2.getWebPreviewSnapshot(), null, '重启后同 callId 的历史重放不得自弹')
    assert.equal(emits2, 0)

    // 模型真的又调一次（新 callId）照常弹 —— 去重不许杀合法重开。
    boot2.openWebPreview(REQUEST, 'c-fresh')
    assert.equal(emits2, 1, '新 callId 必须照常弹')
  } finally {
    delete globalThis.localStorage
  }
})
