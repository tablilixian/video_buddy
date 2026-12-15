/**
 * CV-524：创作基准脚本的分段判据（S2–S5 非分册、非交付调用数）。
 *
 * 守三件事：
 * 1. 脚本内工具→阶段映射表与 `src/stage-budget.ts` 一致（防两套口径漂移）；
 * 2. 分段指标只数非分册、非交付调用；交付物 / 控制 / 免计次不计；交付只认成功；
 * 3. 门禁阈值缺省与阶段总闸一致（S2 8 / S3 6 / S4 8 / S5 3），可被 CLI 覆盖。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  STAGE_DELIVERABLES, STAGE_OWNED_TOOLS,
} from '../lib/stage-budget.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(ROOT, 'scripts', 'benchmark-creation.mjs')
const mod = await import(pathToFileURL(SCRIPT).href)
const { analyzeEvents, judgeGate, STAGE_DELIVERABLES: SCRIPT_DELIVERABLES, STAGE_OWNED_TOOLS: SCRIPT_OWNED } = mod

function eventsFor(calls) {
  const events = [
    { type: 'session', time: 1_000, data: { id: 's-bench-stage', createdAt: 1_000, agentPreset: 'canvas' } },
  ]
  let t = 1_000
  for (const [name, { fail = false, args = {} } = {}] of calls) {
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

test('CV-524 基准：脚本内工具→阶段映射表与 stage-budget.ts 完全一致', () => {
  assert.deepEqual(SCRIPT_DELIVERABLES, STAGE_DELIVERABLES)
  assert.deepEqual(SCRIPT_OWNED, STAGE_OWNED_TOOLS)
})

test('CV-524 基准：分段指标只数非分册、非交付调用；交付物 / 免计次不计', () => {
  const events = eventsFor([
    ['confirm_intent_card', {}],
    ['write_storyboard', {}],
    ['web_write_shot_html', {}],
    ['web_preview_open', {}],
    ['web_preview_open', {}],
    ['web_render_shot', {}],
    ['tts_narration', {}],
    ['web_render_timeline', {}],
    ['media_probe', {}],
    ['media_probe', {}],
  ])
  const { metrics } = analyzeEvents(events)
  assert.equal(metrics.stageS2Calls, 0, '交付物与 web_preview_open 不计 S2')
  assert.equal(metrics.stageS3Calls, 0)
  assert.equal(metrics.stageS4Calls, 2, '两次 media_probe 计当前阶段 S4')
  assert.equal(metrics.stageS5Calls, 0)
})

test('CV-524 基准：S2 超阈值时门禁失败并点名 stage-calls-S2；阈值可覆盖', () => {
  const calls = [['confirm_intent_card', {}], ['write_storyboard', {}]]
  for (let i = 0; i < 9; i += 1) calls.push(['read_image', {}])
  const { metrics } = analyzeEvents(eventsFor(calls))
  assert.equal(metrics.stageS2Calls, 9)
  const gate = judgeGate(metrics)
  assert.equal(gate.pass, false)
  const failed = gate.checks.filter((check) => !check.pass).map((check) => check.id)
  assert.ok(failed.includes('stage-calls-S2'))
  const relaxed = judgeGate(metrics, { maxStoryboardMs: 90_000, maxCallsBeforeStoryboard: 6, maxTimelineMs: 480_000, maxStageCalls: { S2: 9, S3: 6, S4: 8, S5: 3 } })
  assert.equal(relaxed.checks.find((c) => c.id === 'stage-calls-S2').pass, true)
})

test('CV-524 基准：CLI --max-s2-calls 可放宽阈值；报告含分段指标', () => {
  const calls = [['confirm_intent_card', {}], ['write_storyboard', {}]]
  for (let i = 0; i < 9; i += 1) calls.push(['read_image', {}])
  const dir = mkdtempSync(join(tmpdir(), 'cs-bench-stage-'))
  const file = join(dir, 'session.jsonl')
  writeFileSync(file, `${eventsFor(calls).map((e) => JSON.stringify(e)).join('\n')}\n`)
  const strict = spawnSync(process.execPath, [SCRIPT, file, '--gate', '--json'], { encoding: 'utf8' })
  assert.equal(strict.status, 2, '默认阈值 8：9 次应门禁失败')
  const relaxed = spawnSync(process.execPath, [SCRIPT, file, '--gate', '--json', '--max-s2-calls', '12'], { encoding: 'utf8' })
  assert.equal(relaxed.status, 0, relaxed.stderr)
  const report = JSON.parse(relaxed.stdout)
  assert.equal(report.metrics.stageS2Calls, 9)
  assert.equal(report.gate.pass, true)
})
