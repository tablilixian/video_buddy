/**
 * T-34 收敛指标埋点：四个指标 + §2.5 收敛判定。
 *
 * 埋点的价值全在「分母对不对」：改稿重写如果算进镜数，一次通过率会被稀释成「看起来还行」。
 * 所以下面的用例重点是分母口径，而不是几个加法的结果。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')

const {
  METRICS_FILENAME, judgeConvergence, metricsNote, metricsPathOf, readMetrics,
  recordMetricsEvent, summarizeMetrics,
} = await import(join(LIB, 'metrics.js'))

const write = (shotId, ok, firstWrite, failedRules) => ({
  ts: 1, kind: 'write', shotId, ok, ...(firstWrite === undefined ? {} : { firstWrite }),
  ...(failedRules === undefined ? {} : { failedRules }),
})
const render = (shotId, ok, durationMs, extra = {}) => ({ ts: 2, kind: 'render', shotId, ok, durationMs, ...extra })

test('T-34 一次通过率的分母是**首写**：改稿重写不算新镜', () => {
  const events = [
    write('s1', true, true),
    write('s2', false, true, ['WN-07']),
    write('s2', true, false), // 改稿后过了，但不该把 s2 算成「两镜」
    write('s3', true, true),
  ]
  const summary = summarizeMetrics(events)
  assert.equal(summary.shots, 3, '镜数必须按首写去重')
  assert.equal(summary.firstPass, 2)
  assert.equal(summary.firstPassRate, 0.667)
})

test('T-34 平均渲染与重渲次数：总渲染/总镜数，取消的渲染计入次数但不计耗时', () => {
  const events = [
    write('s1', true, true), write('s2', true, true),
    render('s1', true, 60_000),
    render('s2', true, 30_000),
    render('s2', true, 30_000, { degraded: true }), // 重渲一次且降级
    render('s2', false, 5_000, { cancelled: true }),
  ]
  const summary = summarizeMetrics(events)
  assert.equal(summary.renders, 4)
  assert.equal(summary.rendersPerShot, 2)
  assert.equal(summary.rerenders, 2, '4 次渲染 / 2 镜 ⇒ 多出来 2 次就是重渲')
  assert.equal(summary.avgRenderMs, 40_000, '平均只算产出成片的（60s+30s+30s / 3）')
  assert.equal(summary.degradeCount, 1)
})

test('T-34 最常挡路的规则按次数降序（排查「模型老犯哪条」靠它）', () => {
  const events = [
    write('s1', false, true, ['WN-07', 'WN-02']),
    write('s2', false, true, ['WN-07']),
    write('s3', false, true, ['WN-07', 'WN-04']),
    write('s4', true, true),
  ]
  const top = summarizeMetrics(events).topFailedRules
  assert.equal(top[0].id, 'WN-07')
  assert.equal(top[0].count, 3)
  assert.deepEqual(top.map((entry) => entry.id), ['WN-07', 'WN-02', 'WN-04'])
})

test('T-34 收敛判定：样本不足要明说，不假装达标', () => {
  const two = summarizeMetrics([write('s1', true, true), write('s2', true, true)])
  const notEnough = judgeConvergence(two)
  assert.equal(notEnough.enough, false)
  assert.equal(notEnough.ok, false)
  assert.match(notEnough.detail, /样本不足/u)

  const good = summarizeMetrics([
    write('s1', true, true), write('s2', true, true), write('s3', true, true),
    render('s1', true, 1000), render('s2', true, 1000), render('s3', true, 1000),
  ])
  assert.equal(judgeConvergence(good).ok, true, judgeConvergence(good).issues.join('；'))

  const bad = summarizeMetrics([
    write('s1', false, true, ['WN-07']), write('s2', false, true, ['WN-07']), write('s3', true, true),
    render('s1', true, 1000), render('s1', true, 1000, { degraded: true }), render('s2', true, 1000),
    render('s2', true, 1000), render('s3', true, 1000), render('s3', true, 1000),
  ])
  const verdict = judgeConvergence(bad)
  assert.equal(verdict.ok, false)
  assert.match(verdict.issues.join('；'), /一次通过率/u)
})

test('T-34 metricsNote 把人看的四个指标写全（含最常挡路规则）', () => {
  const summary = summarizeMetrics([
    write('s1', false, true, ['WN-01']), write('s2', true, true),
    render('s1', true, 12_000),
  ])
  const note = metricsNote(summary)
  assert.match(note, /一次通过率 50%/u)
  assert.match(note, /渲染\/镜/u)
  assert.match(note, /降级/u)
  assert.match(note, /WN-01×1/u)
  assert.equal(metricsNote(summarizeMetrics([])), '收敛指标：还没有样本（首写一个镜页后开始累计）')
})

test('T-34 JSONL 落盘：追加可读、坏行跳过、缺文件返回空', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-metrics-'))
  try {
    assert.deepEqual(await readMetrics(dir), [], '没有文件时返回空数组（不抛）')
    assert.equal(await recordMetricsEvent(dir, write('s1', true, true)), true)
    assert.equal(await recordMetricsEvent(dir, render('s1', true, 1000)), true)
    const events = await readMetrics(dir)
    assert.equal(events.length, 2)
    assert.equal(events[0].kind, 'write')

    // 模拟半截写入（进程被杀）：整份指标不该因此不可用。
    await writeFile(metricsPathOf(dir), `${(await readFile(metricsPathOf(dir), 'utf8')).trimEnd()}\n{"broken":\n`, 'utf8')
    const after = await readMetrics(dir)
    assert.equal(after.length, 2, '坏行要被跳过而不是让整份读失败')
    assert.match(metricsPathOf(dir), new RegExp(`${METRICS_FILENAME}$`, 'u'))
    assert.match(metricsPathOf(dir), /build\/web-native/u, '指标与产物同目录（删 build 一起清）')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
