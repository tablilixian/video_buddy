/**
 * code video 指标工具（`code-video-metrics.mjs`）的门禁。
 *
 * ## 为什么要有这道门
 *
 * 基线「43.1 min / 97 次调用 / 13 次拒收」当时是**人工翻日志数出来的**——口径不固定，
 * 换一轮回归就得重数，数出来的数还可能对不上。本工具把口径写死成代码：
 * 墙钟 = `session.createdAt` → `turn/end`；调用数 = `tool/call` 事件数；
 * 拦截 = 结果里带 `⛔` 的，并按原因分三类（禁读源码 / 预算上限 / 其它）。
 *
 * 判什么：
 * 1. 墙钟与调用数按固定口径算（与真机基线同口径）；
 * 2. 拦截按原因分类——「想读插件源码」与「阶段预算用完」要分开看，前者改文档路径就能消，
 *    后者得改流程；
 * 3. 工具真的执行失败（不是守卫拦的）单独计数，别混进拦截里；
 * 4. 与上一轮指标逐项对比（回归用）；
 * 5. CLI 在 `skills/` 下（创作会话禁读源码守卫放行）。
 *
 * 运行：node --test tests/code-video-metrics.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  classifyResult,
  diffMetrics,
  formatMetrics,
  readSessionText,
  sessionMetrics,
} from '../skills/canvas-studio-creation/tools/code-video-metrics.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(HERE, '..')

/** 造一份会话日志（JSONL），用于固定口径的复算。 */
function makeSessionLog() {
  const start = 1_797_809_286_641
  const events = [
    { type: 'session', version: 4, id: 'session-test', createdAt: start, cwd: '/tmp/p', agentPreset: 'canvas' },
    { type: 'tool/call', seq: 1, time: start + 1000, data: { name: 'bash', callId: 'c1', step: 1 } },
    { type: 'tool/result', seq: 2, time: start + 1500, data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] } } },
    { type: 'tool/call', seq: 3, time: start + 2000, data: { name: 'bash', callId: 'c2', step: 2 } },
    {
      type: 'tool/result',
      seq: 4,
      time: start + 2500,
      data: {
        message: {
          toolCallId: 'c2',
          content: [{ type: 'text', text: 'Error: ⛔ 已拒绝：创作会话禁止读 canvas-studio 插件源码（`src/` / `lib/` / `scripts/`）。' }],
        },
      },
    },
    { type: 'tool/call', seq: 5, time: start + 3000, data: { name: 'read', callId: 'c3', step: 3 } },
    {
      type: 'tool/result',
      seq: 6,
      time: start + 3500,
      data: {
        message: {
          toolCallId: 'c3',
          content: [{ type: 'text', text: 'Error: ⛔ 声音与文案阶段（S3）读分册 / 加载 skill 已达上限（8 次）。' }],
        },
      },
    },
    { type: 'tool/call', seq: 7, time: start + 4000, data: { name: 'bash', callId: 'c4', step: 4 } },
    {
      type: 'tool/result',
      seq: 8,
      time: start + 4500,
      data: { message: { toolCallId: 'c4', content: [{ type: 'text', text: 'Error: Cannot find module /x/y.mjs' }] } },
    },
    { type: 'tool/call', seq: 9, time: start + 5000, data: { name: 'web_render_timeline', callId: 'c5', step: 5 } },
    { type: 'tool/result', seq: 10, time: start + 5500, data: { message: { toolCallId: 'c5', content: [{ type: 'text', text: 'done' }] } } },
    { type: 'turn/end', seq: 11, time: start + 600_000, data: {} },
  ]
  return events.map((event) => JSON.stringify(event)).join('\n')
}

test('拦截分类：禁读源码 / 预算上限 / 工具失败 三类分开', () => {
  assert.equal(classifyResult('Error: ⛔ 已拒绝：创作会话禁止读 canvas-studio 插件源码'), 'blockedSourceRead')
  assert.equal(classifyResult('Error: ⛔ 阶段（S2）预算耗尽'), 'blockedBudget')
  assert.equal(classifyResult('Error: ⛔ 读分册已达上限'), 'blockedBudget')
  assert.equal(classifyResult('Error: ⛔ 别的守卫'), 'blockedOther')
  assert.equal(classifyResult('Error: Cannot find module /x'), 'failed')
  assert.equal(classifyResult('一切正常'), 'ok')
})

test('会话指标：墙钟按 createdAt → turn/end，调用数与拦截分类可复算', () => {
  const metrics = sessionMetrics(makeSessionLog())
  assert.equal(metrics.wallClockMin, 10, '600000ms 应为 10 min')
  assert.equal(metrics.toolCalls, 5)
  assert.equal(metrics.blocked.blockedSourceRead, 1)
  assert.equal(metrics.blocked.blockedBudget, 1)
  assert.equal(metrics.blocked.blockedOther, 0)
  assert.equal(metrics.blockedTotal, 2)
  assert.equal(metrics.failed, 1, '工具执行失败要单独计数，不混进拦截')
  assert.equal(metrics.keyTools.web_render_timeline, 1)
  assert.equal(metrics.agentPreset, 'canvas')
})

test('指标对比：逐项给出本轮 / 基线 / 差值', () => {
  const current = { session: { wallClockMin: 25, toolCalls: 55, blockedTotal: 0, failed: 0, blocked: { blockedSourceRead: 0 }, keyTools: { bash: 20 } }, project: { templateKinds: 2, findings: { fail: 0 } } }
  const baseline = { session: { wallClockMin: 43.06, toolCalls: 97, blockedTotal: 17, failed: 1, blocked: { blockedSourceRead: 11 }, keyTools: { bash: 30 } }, project: { templateKinds: 4, findings: { fail: 16 } } }
  const rows = diffMetrics(current, baseline)
  const row = (name) => rows.find((item) => item.指标 === name)
  assert.ok(row('墙钟(min)') !== undefined)
  assert.equal(row('墙钟(min)').差值, '-18.06')
  assert.equal(row('工具调用').差值, '-42')
  assert.equal(row('拦截总数').差值, '-17')
  assert.equal(row('模板种类').差值, '-2')
  assert.ok(rows.every((item) => item.本轮 !== undefined && item.基线 !== undefined))
})

test('报告输出：会话与成片两段，关键数字都在', () => {
  const metrics = {
    session: sessionMetrics(makeSessionLog()),
    project: {
      root: '/tmp/p', shots: 4, seconds: 30.16, templateKinds: 4, templates: ['a', 'b', 'c', 'd'],
      motifShots: { 巨字横穿: 3 }, findings: { fail: 16, warn: 2, info: 0 },
      deliverable: true, durationSec: 30.1, loudnessLufs: -16.1, truePeakDbtp: -1.8,
    },
  }
  const report = formatMetrics(metrics)
  assert.match(report, /墙钟：10 min/u)
  assert.match(report, /工具调用：5 次/u)
  assert.match(report, /禁读源码 1/u)
  assert.match(report, /模板种类 4/u)
  assert.match(report, /巨字横穿 3 镜/u)
  assert.match(report, /-16\.1 LUFS/u)
})

test('指标 CLI：读 .jsonl 会话日志真跑；位于 skills/ 下（守卫放行）', async () => {
  const cli = join(PACKAGE_ROOT, 'skills', 'canvas-studio-creation', 'tools', 'code-video-metrics.mjs')
  const { judgeSourceProbe } = await import('../lib/source-read-policy.js')
  const allowed = judgeSourceProbe(
    'bash',
    { command: `node "${cli}" --session /tmp/session.jsonl` },
    { creationSession: true, pluginRoot: PACKAGE_ROOT },
  )
  assert.equal(allowed.block, false, `创作会话应放行 skill 内指标工具：${allowed.reason}`)

  const dir = await mkdtemp(join(tmpdir(), 'cv-metrics-'))
  const sessionPath = join(dir, 'session.v4.jsonl')
  await writeFile(sessionPath, makeSessionLog(), 'utf8')
  assert.match(readSessionText(sessionPath), /"type":"session"/u)

  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)
  const { stdout } = await run(process.execPath, [cli, '--session', sessionPath])
  assert.match(stdout, /墙钟：10 min/u)
  assert.match(stdout, /工具调用：5 次/u)

  // --json 供存档 / 对比
  const json = await run(process.execPath, [cli, '--session', sessionPath, '--json'])
  const parsed = JSON.parse(json.stdout)
  assert.equal(parsed.session.toolCalls, 5)
  assert.equal(parsed.session.blockedTotal, 2)
})
