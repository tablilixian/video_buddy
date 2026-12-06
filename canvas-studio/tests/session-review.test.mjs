/**
 * CV-502 · J7：会话体检脚本的对账测试。
 *
 * 脚本的价值在于「数得跟复盘一样」：日晷会话 1855 事件 / 12 轮 / bash 138 /
 * timeline 0 / 手工拼片 19 步 / 逐镜渲染 2·12·6·8·8·10 / 5 个切点压黑 4 个。
 * 下面的真机对账用例在本机夹具存在时逐项核这些数；夹具不在时跳过（不假装通过）。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCRIPT = resolve(HERE, '../scripts/session-review.mjs')
const {
  analyzePipeline, bashCommands, decodeSessionZstd, parseSessionEvents, perShotMetrics,
  stepLatencyBuckets, summarizeTurns, toolHistogram, trayVersionReport,
} = await import(SCRIPT)

const event = (type, time, data) => ({ type, time, data })

test('J7 日志解码：多帧拼接的 zstd 必须全部解出来（Node 只吃第一帧）', () => {
  const first = `${JSON.stringify(event('turn/start', 1, { turn: 1 }))}\n`
  const second = `${JSON.stringify(event('turn/end', 2, { turn: 1 }))}\n`
  const buf = Buffer.concat([zstdCompressSync(Buffer.from(first)), zstdCompressSync(Buffer.from(second))])
  const decoded = decodeSessionZstd(buf)
  assert.equal(decoded.frames, 2)
  assert.equal(decoded.failedFrames, 0)
  assert.equal(parseSessionEvents(decoded.text).length, 2, '两帧的事件都要在')

  // 纯文本（未压缩）也要能读。
  assert.equal(parseSessionEvents(first).length, 1)
  assert.equal(decodeSessionZstd(Buffer.from(first)).frames, 0)
})

test('J7 轮次表与工具直方图：步数 / 工具数 / AUTH 结束原因', () => {
  const events = [
    event('turn/start', 0, { turn: 1 }),
    event('step/start', 10, { turn: 1, step: 1 }),
    event('tool/call', 20, { turn: 1, step: 1, name: 'bash', arguments: '{"command":"ls"}' }),
    event('tool/call', 30, { turn: 1, step: 1, name: 'read', arguments: '{}' }),
    event('step/start', 40, { turn: 1, step: 2 }),
    event('turn/end', 60_000, { turn: 1, reason: { kind: 'error', error: { code: 'AUTH' } } }),
    event('turn/start', 70_000, { turn: 2 }),
    event('turn/end', 70_100, { turn: 2, reason: { kind: 'completed' } }),
  ]
  const turns = summarizeTurns(events)
  assert.deepEqual(turns.map((entry) => entry.turn), [1, 2])
  assert.equal(turns[0].steps, 2)
  assert.equal(turns[0].toolCalls, 2)
  assert.equal(turns[0].durationSec, 60)
  assert.equal(turns[0].reason, 'error/AUTH')
  assert.deepEqual(toolHistogram(events), [{ name: 'bash', count: 1 }, { name: 'read', count: 1 }])
  assert.equal(bashCommands(events)[0].command, 'ls')
})

test('J7 管线绕过：timeline 0 次 + 手工 ffmpeg 拼片 ⇒ 判定绕过', () => {
  const events = [
    event('tool/call', 1, { name: 'web_write_shot_html', arguments: '{}' }),
    event('tool/call', 2, { name: 'bash', arguments: JSON.stringify({ command: 'ffmpeg -i a.mp4 -i b.mp4 -filter_complex concat=n=2 out.mp4' }) }),
    event('tool/call', 3, { name: 'bash', arguments: JSON.stringify({ command: 'ffprobe -v error a.mp4' }) }),
  ]
  const verdict = analyzePipeline(events)
  assert.equal(verdict.timelineCalls, 0)
  assert.equal(verdict.manualSteps, 1, '纯测量不该算手工拼片')
  assert.equal(verdict.bypassed, true)

  const viaTimeline = analyzePipeline([...events, event('tool/call', 4, { name: 'web_render_timeline', arguments: '{}' })])
  assert.equal(viaTimeline.bypassed, false)
})

test('J7 整步耗时分桶：日志只有 step/start 与 assistant/message（D11 无首 token）', () => {
  const events = [
    event('step/start', 0, { turn: 1, step: 1 }),
    event('assistant/message', 20_000, { turn: 1, step: 1 }),
    event('step/start', 30_000, { turn: 1, step: 2 }),
    event('assistant/message', 95_000, { turn: 1, step: 2 }),
  ]
  const latency = stepLatencyBuckets(events)
  assert.equal(latency.samples, 2)
  assert.equal(latency.buckets.find((bucket) => bucket.label === '15–30s').count, 1)
  assert.equal(latency.buckets.find((bucket) => bucket.label === '≥60s').count, 1)
  assert.equal(latency.p50Sec, 42.5, '两步耗时 20s / 65s，中位数 42.5s')
})

test('J7 逐镜次数与托盘版本：未标记版本必须被数出来', () => {
  const shots = perShotMetrics([
    { kind: 'write', shotId: 'shot-01', ok: true },
    { kind: 'render', shotId: 'shot-01', ok: true },
    { kind: 'render', shotId: 'shot-01', ok: true },
    { kind: 'write', shotId: 'shot-02', ok: true },
  ])
  assert.deepEqual(shots, [{ shotId: 'shot-01', writes: 1, renders: 2 }, { shotId: 'shot-02', writes: 1, renders: 0 }])

  const tray = trayVersionReport({
    nodes: [
      { title: 'shot-01 成片', x: 0, width: 1920 },
      { title: 'shot-01 封面', x: 2000, width: 200 },
      { title: 'shot-01 成片', x: 4000, width: 1920, shotVersion: 2 },
      { title: '笔记', x: 0, width: 10 },
    ],
  })
  assert.equal(tray.nodes, 4)
  assert.equal(tray.assets, 3)
  assert.equal(tray.unmarked, 2, '只有带版本链的节点不算未标记')
  assert.deepEqual(tray.perShot, [{ shot: 'shot-01', members: 3, width: 5920 }])
})

// ── 真机对账（夹具不在本机时跳过，不假装通过）──
const FIXTURE_SESSION = join(
  homedir(),
  '.videobuddy/sessions/--Users-wl-Desktop-job-VideoOut-new4-projects-~5E2E~6211~5236~4F5C~4E00~6BB5~89C6~9891~FF0C~7528~52A8~753B~8BB2~89E3~4E00~4E0B~4ECE~53E4~5230~4ECA--/session-ca6489da-07a6-4064-ae22-fa9f0cc66cd5',
)
const skip = !existsSync(FIXTURE_SESSION)

test('J7 真机对账：1855+ 事件 / 12 轮 / 138 bash / timeline 0 / 手工拼片 19 步', { skip }, async () => {
  const { loadSessionEvents } = await import(SCRIPT)
  const session = await loadSessionEvents(FIXTURE_SESSION)
  // 会话是活的：打开 / 标题 / 权限元数据都会追加事件；对账锚点是不变量，不是精确条数。
  assert.ok(session.events.length >= 1855, `真机会话事件数只增不减，实际 ${String(session.events.length)}`)
  const turns = summarizeTurns(session.events)
  assert.equal(turns.length, 12)
  assert.equal(turns.reduce((sum, turn) => sum + turn.toolCalls, 0), 321)
  assert.equal(turns[0].reason, 'error/AUTH')
  assert.equal(bashCommands(session.events).length, 138)
  const pipeline = analyzePipeline(session.events)
  assert.equal(pipeline.timelineCalls, 0)
  assert.equal(pipeline.manualSteps, 19, 'S4 校准口径：138 条命令里手工拼/混/封 19 步')
})
