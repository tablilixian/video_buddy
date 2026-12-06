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
  analyzeOperationCounts, analyzePipeline, analyzeWorkTime, bashCommands, decodeSessionZstd,
  isCompressionCommand, parseSessionEvents, perShotMetrics, renderMarkdown, stepLatencyBuckets,
  summarizeTurns, toolHistogram, trayVersionReport,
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

// ── CV-502 · F 成本账 ──

test('F 有效工时：超过 5 分钟的事件间隔整段剔除，工具时间只算闭环区间', () => {
  const events = [
    event('turn/start', 0, { turn: 1 }),
    event('step/start', 0, { turn: 1, step: 1 }),
    event('assistant/message', 60_000, { turn: 1, step: 1 }),
    event('tool/call', 60_000, { turn: 1, step: 1, name: 'bash', arguments: '{}' }),
    event('tool/result', 70_000, { turn: 1, step: 1, name: 'bash' }),
    event('assistant/message', 75_000, { turn: 1, step: 1 }),
    // 40 分钟离场：既不计有效工时，也不让期间「挂着」的工具占用混入
    event('step/start', 2_575_000, { turn: 1, step: 2 }),
    event('turn/end', 2_576_000, { turn: 1 }),
  ]
  const cost = analyzeWorkTime(events)
  assert.equal(cost.wallMs, 2_576_000)
  assert.equal(cost.longPauses, 1)
  assert.equal(cost.idleMs, 2_500_000)
  assert.equal(cost.effectiveMs, 76_000, '0→60s、60→70s、70→75s、2575→2576s 四段有效')
  assert.equal(cost.toolMs, 10_000, '工具时间严格取 tool/call → tool/result')
  assert.equal(cost.modelMs, 66_000)
  assert.equal(cost.modelRatio, 0.868)
  assert.equal(cost.toolRatio, 0.132)
})

test('F 工具未闭环时截到下一事件，不把离场时间算成工具占用', () => {
  const events = [
    event('tool/call', 0, { turn: 1, step: 1, name: 'web_render_shot', arguments: '{}' }),
    event('assistant/message', 30_000, { turn: 1, step: 1 }),
    event('assistant/message', 600_000, { turn: 1, step: 2 }),
  ]
  const cost = analyzeWorkTime(events)
  assert.equal(cost.toolMs, 30_000)
  assert.equal(cost.effectiveMs, 30_000)
  assert.equal(cost.longPauses, 1)
  assert.equal(cost.modelMs, 0)
})

test('F 压缩/TTS/每镜渲染计数：不把 ffmpeg 渲染误算成压缩', () => {
  assert.equal(isCompressionCommand('ffmpeg -i a.mp4 -c:v libx264 out.mp4'), false)
  assert.equal(isCompressionCommand('pngquant 64 --output shot.png'), true)
  assert.equal(isCompressionCommand('magick shot.png -strip -quality 80 out.jpg'), true)

  const events = [
    event('tool/call', 1, { turn: 1, step: 1, name: 'tts_narration', arguments: '{}' }),
    event('tool/call', 2, { turn: 1, step: 2, name: 'tts_narration', arguments: '{}' }),
    event('tool/call', 3, { turn: 1, step: 3, name: 'tts_voiceover', arguments: '{}' }),
    event('tool/call', 4, { turn: 1, step: 4, name: 'bash', arguments: JSON.stringify({ command: 'pngquant 64 shot.png' }) }),
    event('tool/call', 5, { turn: 1, step: 5, name: 'bash', arguments: JSON.stringify({ command: 'ffmpeg -i a.mp4 out.mp4' }) }),
  ]
  const counts = analyzeOperationCounts(events, [
    { kind: 'render', shotId: 'shot-01', ok: true },
    { kind: 'render', shotId: 'shot-01', ok: true },
    { kind: 'render', shotId: 'shot-02', ok: true },
  ])
  assert.equal(counts.compression.count, 1)
  assert.deepEqual(counts.compression.samples, ['T1S4'])
  assert.deepEqual(counts.tts, { narration: 2, voiceover: 1, total: 3 })
  assert.deepEqual(counts.renders, [{ shotId: 'shot-01', renders: 2 }, { shotId: 'shot-02', renders: 1 }])
  assert.equal(counts.rendersTotal, 3)
})

test('F 报告必须把成本账打成人能直接读的一段', () => {
  const events = [
    event('turn/start', 0, { turn: 1 }),
    event('assistant/message', 60_000, { turn: 1, step: 1 }),
    event('tool/call', 60_000, { turn: 1, step: 1, name: 'tts_narration', arguments: '{}' }),
    event('tool/result', 120_000, { turn: 1, step: 1 }),
    event('turn/end', 120_000, { turn: 1 }),
  ]
  const markdown = renderMarkdown({
    session: { path: 'fake', events: 5, frames: 0, failedFrames: 0 },
    turns: [],
    histogram: [],
    pipeline: { timelineCalls: 0, attachCalls: 0, manualSteps: 0, manualSamples: [], bypassed: false },
    latency: { samples: 0, p50Sec: 0, buckets: [] },
    metrics: { summary: { firstPassRate: 0, firstPass: 0, shots: 0, rendersPerShot: 0, degradeCount: 0 }, shots: [] },
    cost: { ...analyzeWorkTime(events), ...analyzeOperationCounts(events, []) },
    tray: { nodes: 0, assets: 0, unmarked: 0, perShot: [] },
    coverage: { covers: [], blankCovers: 0, cuts: [], blankCuts: 0, filmPath: undefined },
  })
  assert.match(markdown, /## 8 成本账/u)
  assert.match(markdown, /有效工时 2m/u)
  assert.match(markdown, /模型 \*\*1m（50\.0%）\*\* \/ 工具 \*\*1m（50\.0%）\*\*/u)
  assert.match(markdown, /每镜渲染：无 metrics 记录/u)
  assert.match(markdown, /压缩命令：\*\*0\*\* 次/u)
  assert.match(markdown, /TTS：\*\*1\*\* 次（`tts_narration` 1 · `tts_voiceover` 0）/u)
})
