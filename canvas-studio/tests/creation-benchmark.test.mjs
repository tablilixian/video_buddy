/**
 * P2-2：创作会话回归基准脚本（`scripts/benchmark-creation.mjs`）。
 *
 * 本文件钉：
 * ① 脚本是通用的：不含任何主题硬编码（主题只通过 `--theme` 传入）；
 * ② 合成「好会话」（意图卡→故事板 25s / 4 次调用 / 预检 3 轮失败 1 轮 / 出成片）指标与门禁通过；
 * ③ 合成「坏会话」（仿 88feed01：意图卡后一直 bash 读 src、无故事板、期间 compaction 40s）门禁失败（退出码 2）；
 * ④ CLI 的 `--json` / `--gate` / `--theme` / `--baseline` 行为。
 *
 * 定向跑：node --test tests/creation-benchmark.test.mjs
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(ROOT, 'scripts', 'benchmark-creation.mjs')
const FIXTURES = join(ROOT, 'tests', 'fixtures', 'creation-benchmark')
const GOOD = join(FIXTURES, 'good-session.jsonl')
const BAD = join(FIXTURES, 'bad-session.jsonl')

const { analyzeEvents, judgeGate } = await import(pathToFileURL(SCRIPT).href)

function readEvents(file) {
  return readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line))
}

test('P2-2 通用性：脚本源码不写死「水结冰」主题，只由 --theme 标注', () => {
  const source = readFileSync(SCRIPT, 'utf8')
  assert.ok(!/水结冰|结冰/u.test(source), '脚本里不应硬编码基准主题')
  assert.match(source, /--theme/u, '主题只能由 --theme 标注')
})

test('P2-2 好会话：指标固定口径正确，门禁通过', () => {
  const { metrics, source } = analyzeEvents(readEvents(GOOD))
  assert.equal(source.agentPreset, 'canvas')
  assert.equal(metrics.hasStoryboard, true)
  assert.equal(metrics.storyboardBasis, 'intent-card')
  assert.equal(metrics.timeToStoryboardMs, 25_000)
  assert.equal(metrics.callsBeforeStoryboard, 4)
  assert.equal(metrics.nonKnowledgeCallsBeforeStoryboard, 1)
  assert.equal(metrics.sourceReadCalls, 0)
  assert.equal(metrics.preflightRounds, 3)
  assert.equal(metrics.preflightFailedRounds, 1)
  assert.equal(metrics.compactionCount, 0)
  assert.equal(metrics.compactionMs, 0)
  assert.equal(metrics.hasTimeline, true)
  assert.equal(metrics.timeToTimelineMs, 240_000)
  assert.equal(metrics.durationMs, 245_000)
  assert.equal(metrics.llmWaitMs, 3_500)
  const gate = judgeGate(metrics)
  assert.equal(gate.pass, true, `好会话不应门禁失败：${JSON.stringify(gate.checks)}`)
  assert.ok(gate.checks.some((check) => check.id === 'time-to-timeline' && check.pass))
})

test('P2-2 坏会话：无故事板 + 读源码 6 次 + compaction 被如实统计，门禁失败', () => {
  const { metrics } = analyzeEvents(readEvents(BAD))
  assert.equal(metrics.hasStoryboard, false)
  assert.equal(metrics.timeToStoryboardMs, null)
  assert.equal(metrics.callsBeforeStoryboard, null)
  assert.equal(metrics.sourceReadCalls, 6)
  assert.equal(metrics.preflightRounds, 0)
  assert.equal(metrics.compactionCount, 1)
  assert.equal(metrics.compactionMs, 40_000)
  assert.equal(metrics.toolCallCount, 8)
  const gate = judgeGate(metrics)
  assert.equal(gate.pass, false)
  const failed = gate.checks.filter((check) => !check.pass).map((check) => check.id)
  // 2026-12-23：6 次读源码同时计入阶段一普通调用池（>3），门禁多红一条 phase1-calls
  assert.deepEqual(failed.sort(), ['phase1-calls', 'source-read-calls', 'storyboard-produced'])
})

test('P2-2 CLI：好会话 --gate --json --theme 通过并输出可解析报告', () => {
  const res = spawnSync(process.execPath, [SCRIPT, GOOD, '--gate', '--json', '--theme', '为什么水结冰以后冰块里会有气泡'], { encoding: 'utf8' })
  assert.equal(res.status, 0, res.stderr)
  const report = JSON.parse(res.stdout)
  assert.equal(report.schemaVersion, 1)
  assert.equal(report.theme, '为什么水结冰以后冰块里会有气泡')
  assert.equal(report.gate.pass, true)
  assert.equal(report.metrics.timeToStoryboardMs, 25_000)
})

test('P2-2 CLI：坏会话 --gate 退出码 2（门禁不通过），非门禁模式只报告不失败', () => {
  const gated = spawnSync(process.execPath, [SCRIPT, BAD, '--json', '--gate'], { encoding: 'utf8' })
  assert.equal(gated.status, 2)
  assert.equal(JSON.parse(gated.stdout).gate.pass, false)
  const plain = spawnSync(process.execPath, [SCRIPT, BAD, '--json'], { encoding: 'utf8' })
  assert.equal(plain.status, 0, '不带 --gate 时应仅输出分析结果')
})

test('P2-2 CLI：--baseline 对比基线与 --out 落盘', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cs-bench-'))
  const archive = join(dir, 'baseline.json')
  const first = spawnSync(process.execPath, [SCRIPT, GOOD, '--json', '--out', archive], { encoding: 'utf8' })
  assert.equal(first.status, 0, first.stderr)
  const saved = JSON.parse(readFileSync(archive, 'utf8'))
  assert.equal(saved.metrics.timeToStoryboardMs, 25_000)

  const compare = spawnSync(process.execPath, [SCRIPT, GOOD, '--baseline', archive], { encoding: 'utf8' })
  assert.equal(compare.status, 0, compare.stderr)
  assert.match(compare.stdout, /与基线对比/u)
  assert.match(compare.stdout, /timeToStoryboardMs: 25\.0s vs 25\.0s/u)
  assert.match(compare.stdout, /门禁：PASS/u)

  const compareJson = spawnSync(process.execPath, [SCRIPT, GOOD, '--json', '--baseline', archive], { encoding: 'utf8' })
  const report = JSON.parse(compareJson.stdout)
  assert.equal(report.baseline.file, archive)
  assert.equal(report.baseline.metrics.timeToStoryboardMs, 25_000)
})
