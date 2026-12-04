/**
 * CV-500 · B4-2：`shards` A/B 判据与计算器。
 *
 * 分片是**唯一能压墙钟**的手段（逐帧段串行，单实例优化压不动），也是最容易开反的手段：
 * 每片都要新建隐藏窗口，固定开销被复制 k 份。所以判据必须先写成可复算的纯函数，
 * 否则每轮都靠肉眼看两个数字。
 *
 * 本文件钉四件事：
 * ① Amdahl 上限口径（`1 / ((1-p) + p/k)`）；
 * ② 产出不一致一律判 `broken`（再快也不能用）；
 * ③ 固定开销超上限 ⇒ 不给「值得开」（复制成本 > 并行收益）；
 * ④ 脚本能吃真回执 JSON、缺 `timings` 时拒绝计算（B4-1 之前的老回执证明不了瓶颈）。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')

const { amdahlSpeedup, judgeShardAb, projectShardCurve, shareOf, SHARD_AB } = await import(join(LIB, 'shard-ab.js'))

/** 造一份耗时分布（默认值 = 一个「逐帧段占七成」的真实形状）。 */
function timings(overrides = {}) {
  const stages = {
    preflight: 100,
    load: 3000,
    geometry: 400,
    seek: 40_000,
    capture: 20_000,
    encode: 10_000,
    finish: 500,
    probe: 100,
    ...overrides.stages,
  }
  const totalMs = overrides.totalMs ?? Object.values(stages).reduce((sum, ms) => sum + ms, 0)
  return { stages, totalMs, frames: overrides.frames ?? 600, otherMs: overrides.otherMs ?? 0 }
}

function sample({ shards = 1, t = timings(), durationSeconds = 20 } = {}) {
  return { shards, totalMs: t.totalMs, frames: t.frames, durationSeconds, timings: t }
}

test('B4-2 Amdahl 上限：p=1 时线性、p=0 时恒为 1、k≤1 恒为 1', () => {
  assert.equal(amdahlSpeedup(1, 4), 4)
  assert.equal(amdahlSpeedup(0, 8), 1)
  assert.equal(amdahlSpeedup(0.7, 1), 1)
  assert.ok(Math.abs(amdahlSpeedup(0.7, 2) - 1 / (0.3 + 0.35)) < 1e-9)
})

test('B4-2 可并行占比只认逐帧三段：加载/几何/预检/复核都不进分子', () => {
  const t = timings()
  const expected = (40_000 + 20_000 + 10_000) / t.totalMs
  assert.ok(Math.abs(shareOf(t) - expected) < 1e-9)
  const noFrames = timings({ stages: { seek: 0, capture: 0, encode: 0 } })
  assert.equal(shareOf(noFrames), 0, '一条纯固定开销的数据不该被判成「可并行」')
})

test('B4-2 worth-it：加速过阈 + 固定开销在限内', () => {
  const base = sample()
  // 分片 4：逐帧段按 4 摊，固定开销翻 4 份（现实里每片都要建窗）。
  const sharded = sample({
    shards: 4,
    t: timings({ stages: { seek: 10_000, capture: 5_000, encode: 2_500, load: 12_000, geometry: 1_600 } }),
  })
  const report = judgeShardAb(base, sharded)
  assert.equal(report.consistent, true)
  assert.ok(report.speedup > 1.3, `加速比算错：${String(report.speedup)}`)
  assert.equal(report.verdict, 'worth-it', report.lines.join('\n'))
  assert.match(report.lines.join('\n'), /A\/B（shards 1 → 4）/u)
  assert.match(report.lines.join('\n'), /Amdahl 上限/u)
})

test('B4-2 not-worth：固定开销占基线 40% 以上时，不许说「值得开」', () => {
  const base = sample()
  // 固定开销翻 4 份 ≈ 32s（> 基线 74s 的 40%），逐帧段只省了一点 ⇒ 总体比基线还慢。
  const sharded = sample({
    shards: 4,
    t: timings({ stages: { seek: 36_000, capture: 18_000, encode: 9_000, load: 28_000, geometry: 4_000 } }),
  })
  const report = judgeShardAb(base, sharded)
  assert.ok(report.fixedOverheadShare > SHARD_AB.fixedOverheadShareCap, '构造的数据没超过固定开销上限')
  assert.equal(report.verdict, 'not-worth', report.lines.join('\n'))
  assert.ok(report.speedup < 1, `这组数据就该比基线慢：${String(report.speedup)}`)
  assert.match(report.lines.join('\n'), /上限 40\.0%/u)
  assert.match(report.lines.join('\n'), /收益不足/u)
})

test('B4-2 broken：帧数或时长不一致 ⇒ 判失败，不参与加速比讨论', () => {
  const base = sample()
  const shorter = { ...sample({ shards: 4, t: timings({ stages: { seek: 10_000, capture: 5_000, encode: 2_500 }, frames: 599 }), durationSeconds: 19.96 }) }
  const report = judgeShardAb(base, shorter)
  assert.equal(report.consistent, false)
  assert.equal(report.verdict, 'broken')
  assert.match(report.lines.join('\n'), /不一致：拼接吞帧/u)
})

test('B4-2 曲线：只拿基线数据也能算出各片数的理论上限与现实估计', () => {
  const lines = projectShardCurve(timings(), [1, 2, 4, 8])
  const text = lines.join('\n')
  assert.match(text, /基线：/u)
  assert.doesNotMatch(text, /\| 1 \|/u, '片数 1 不是候选（分片 1 等于不分片）')
  assert.match(text, /\| 4 \|/u)
  assert.equal(lines.filter(line => line.startsWith('| 4 |')).length, 1)
})

// ── 脚本（吃真回执 JSON）──

function runScript(args) {
  return spawnSync(process.execPath, [resolve(HERE, '../scripts/ab-shards.mjs'), ...args], { encoding: 'utf8' })
}

function receiptJson(shards) {
  return JSON.stringify({
    shot: 'p1/shot-01',
    frames: 600,
    durationSeconds: 20,
    shards,
    timings: timings(),
  })
}

test('B4-2 脚本：两档回执 → 一行判定；缺 timings → 退出码 2 并点名', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-ab-shards-'))
  try {
    const base = join(dir, 'base.json')
    const sharded = join(dir, 'sharded.json')
    const legacy = join(dir, 'legacy.json')
    await writeFile(base, receiptJson(1))
    await writeFile(sharded, receiptJson(4))
    await writeFile(legacy, JSON.stringify({ shot: 'p1/shot-01', frames: 600, durationSeconds: 20, elapsedMs: 73_500 }))

    const ok = runScript(['--base', base, '--sharded', sharded])
    assert.equal(ok.status, 0, ok.stderr)
    assert.match(ok.stdout, /判定/u)

    const curve = runScript(['--project-curve', base, '--candidates', '2,4'])
    assert.equal(curve.status, 0, curve.stderr)
    assert.match(curve.stdout, /\| 2 \|/u)

    const bad = runScript(['--base', legacy, '--sharded', sharded])
    assert.equal(bad.status, 2, '缺 timings 的回执必须拒算，不能拿 elapsedMs 凑一个加速比')
    assert.match(bad.stderr, /缺 timings/u)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
