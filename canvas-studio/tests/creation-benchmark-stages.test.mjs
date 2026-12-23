/**
 * CV-524：创作基准脚本的两阶段判据（2026-12-23 阶段预算收敛）。
 *
 * 守四件事：
 * 1. 脚本镜像的 `BENCHMARK_POLICY` 与 `src/stage-budget-policy.ts` 完全一致（防两套口径漂移）；
 * 2. 阶段一按 policy 分池计数：普通调用 / 分册读取 / 联网调研；控制类与 skill 不计；
 *    阶段二（首个成功 write_storyboard 后）无配额，只统计调用量 `phase2Calls`；
 * 3. 三熔断峰值（同参连续失败 / 连续探测 / 同目标成功）由事件流算出并上门禁；
 * 4. 知识读取与联网分类口径与运行时一致（`isKnowledgeRead` / `isWebResearchCall`）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { STAGE_BUDGET_POLICY } from '../lib/stage-budget-policy.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(ROOT, 'scripts', 'benchmark-creation.mjs')
const mod = await import(pathToFileURL(SCRIPT).href)
const { analyzeEvents, judgeGate, BENCHMARK_POLICY, isKnowledgeCall, isWebResearchCall } = mod

function eventsFor(calls) {
  const events = [
    { type: 'session', time: 1_000, data: { id: 's-bench-stage', createdAt: 1_000, agentPreset: 'canvas' } },
  ]
  let t = 1_000
  for (const item of calls) {
    const name = item[0]
    const opts = item[1] ?? {}
    const fail = opts.fail === true
    const rest = { ...opts }
    delete rest.fail
    const args = opts.args !== undefined ? opts.args : rest
    const callId = `c${t}`
    events.push({ type: 'tool/call', time: t, data: { callId, name, arguments: JSON.stringify(args) } })
    events.push({
      type: 'tool/result',
      time: t + 10,
      data: { message: { toolCallId: callId, isError: fail, content: fail ? 'err' : 'ok' } },
    })
    t += 20
  }
  return events
}

test('基准脚本：镜像策略与 stage-budget-policy 完全一致', () => {
  assert.deepEqual(BENCHMARK_POLICY.phase1, STAGE_BUDGET_POLICY.phase1)
  assert.deepEqual(BENCHMARK_POLICY.fuse, STAGE_BUDGET_POLICY.fuse)
  assert.deepEqual({ ...BENCHMARK_POLICY.tools }, { ...STAGE_BUDGET_POLICY.tools })
  for (const key of Object.keys(STAGE_BUDGET_POLICY.patterns)) {
    assert.equal(BENCHMARK_POLICY.patterns[key].source, STAGE_BUDGET_POLICY.patterns[key].source, `pattern ${key}`)
    assert.equal(BENCHMARK_POLICY.patterns[key].flags, STAGE_BUDGET_POLICY.patterns[key].flags, `pattern flags ${key}`)
  }
})

test('基准：阶段一分池计数，阶段二无配额只计调用量', () => {
  const calls = [
    ['confirm_intent_card', {}],
    ['read', { file_path: '/repo/canvas-studio/skills/canvas-studio-creation/references/a.md' }],
    ['bash', { command: 'curl -sS https://example.com/a -o /tmp/a.html' }],
    ['bash', { command: 'ls -la' }],
    ['write_storyboard', {}],
    ['web_preview_open', {}],
    ['web_write_shot_html', { shotRef: 'S1-Sh1' }],
    ['web_render_shot', { shotRef: 'S1-Sh1' }],
    ['tts_narration', { lines: [{ shotRef: 'S1-Sh1' }] }],
    ['media_probe', { path: '/tmp/x.mp4' }],
  ]
  for (let i = 0; i < 20; i += 1) calls.push(['read_image', { shotRef: `S1-Sh${i}` }])
  const { metrics } = analyzeEvents(eventsFor(calls))
  assert.equal(metrics.phase1KnowledgeReads, 1, '读分册单独计池')
  assert.equal(metrics.phase1WebResearch, 1, 'curl 计联网池')
  assert.equal(metrics.phase1Calls, 1, '普通 bash 计阶段一调用（控制类 / skill 不计）')
  assert.equal(metrics.phase2Calls, 20 + 4, '阶段二所有非控制调用都计入 phase2Calls，无配额')
})

test('基准：同目标重复生成计满熔断阈值即失败并点名 fuse-same-target；上限可覆盖', () => {
  const calls = [['confirm_intent_card', {}], ['write_storyboard', {}]]
  for (let i = 0; i < 4; i += 1) calls.push(['web_render_shot', { shotRef: 'S1-Sh1' }])
  const { metrics } = analyzeEvents(eventsFor(calls))
  assert.equal(metrics.fuseMaxTargetSuccesses, 4)
  const gate = judgeGate(metrics)
  assert.equal(gate.pass, false)
  const failed = gate.checks.filter((c) => !c.pass).map((c) => c.id)
  assert.ok(failed.includes('fuse-same-target'), `failed=${failed.join(',')}`)
  const relaxed = judgeGate(metrics, { maxTargetSuccesses: 4 })
  assert.equal(relaxed.checks.find((c) => c.id === 'fuse-same-target').pass, true)
})

test('基准：阶段一超阈值门禁失败并点名 phase1-calls；CLI 可放宽', () => {
  // 阶段一（write_storyboard 成功前）连续 4 次普通调用
  const pre = [['confirm_intent_card', {}]]
  for (let i = 0; i < 4; i += 1) pre.push(['bash', { command: `echo ${i}` }])
  pre.push(['write_storyboard', {}])
  const { metrics } = analyzeEvents(eventsFor(pre))
  assert.equal(metrics.phase1Calls, 4)
  const gate = judgeGate(metrics)
  assert.equal(gate.pass, false)
  assert.ok(gate.checks.some((c) => c.id === 'phase1-calls' && !c.pass))
  const dir = mkdtempSync(join(tmpdir(), 'cs-bench-stage-'))
  const file = join(dir, 'session.jsonl')
  writeFileSync(file, `${eventsFor(pre).map((e) => JSON.stringify(e)).join('\n')}\n`)
  const strict = spawnSync(process.execPath, [SCRIPT, file, '--gate', '--json'], { encoding: 'utf8' })
  assert.equal(strict.status, 2)
  const relaxed = spawnSync(process.execPath, [SCRIPT, file, '--gate', '--json', '--max-phase1-calls', '4'], { encoding: 'utf8' })
  assert.equal(relaxed.status, 0, relaxed.stderr)
  const report = JSON.parse(relaxed.stdout)
  assert.equal(report.metrics.phase1Calls, 4)
  assert.equal(report.gate.pass, true)
})

test('基准：知识读取 / 联网分类与运行时同口径', async () => {
  const { isKnowledgeRead } = await import('../lib/stage-budget.js')
  const cases = [
    ['read', { file_path: '/repo/canvas-studio/skills/canvas-studio-creation/references/a.md' }],
    ['read', { file_path: '/repo/project/references/a.md' }],
    ['bash', { command: 'cd /repo/skills/canvas-studio-creation && cat references/a.md' }],
    ['grep', { pattern: 'x', path: 'skills/canvas-studio-creation/references/' }],
    ['bash', { command: 'node /repo/skills/canvas-studio-creation/tools/foo.mjs' }],
    ['skill', { name: 'canvas-studio-creation' }],
    ['ls', { path: '/tmp' }],
  ]
  for (const [name, args] of cases) {
    assert.equal(isKnowledgeCall(name, JSON.stringify(args)), isKnowledgeRead(name, args), `${name} ${JSON.stringify(args)}`)
  }
  const webCases = [
    ['web_search', { queries: ['x'] }],
    ['web_fetch', { url: 'https://x' }],
    ['bash', { command: 'curl -sS https://example.com' }],
    ['bash', { command: 'ffmpeg -y -i a.mp4 -c copy out.mp4' }],
    ['read', { file_path: 'storyboard.json' }],
  ]
  for (const [name, args] of webCases) {
    assert.equal(isWebResearchCall(name, JSON.stringify(args)), STAGE_BUDGET_POLICY.tools.web.includes(name)
      || ((name === 'bash' || name === 'shell') && (STAGE_BUDGET_POLICY.patterns.webBashFetch.test(args.command) || STAGE_BUDGET_POLICY.patterns.webBashScript.test(args.command))), `${name}`)
  }
})
