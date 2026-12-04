#!/usr/bin/env node
/**
 * CV-500 · B4-2：`shards` A/B 计算器。
 *
 * 这个脚本**不渲染**。真渲一次要 2 分钟 × 每次档位，而且必须在真机上跑（隐藏窗口来自
 * Electron 主进程）；把「渲染」塞进脚本只会得到一堆在 CI 里跑不动的死代码。
 * 它负责的是渲染之后那一步 —— 把两次回执的耗时分布变成一张能拍板的表。
 *
 * ## 用法
 *
 * ```bash
 * # ① 先看值不值得跑（只用单实例回执，省一次 2 分钟）
 * node scripts/ab-shards.mjs --project-curve receipts/shot-01-shards1.json
 *
 * # ② 真跑完两档后做判定
 * node scripts/ab-shards.mjs --base receipts/shot-01-shards1.json --sharded receipts/shot-01-shards4.json
 * ```
 *
 * 输入文件是**回执 JSON**：`web_render_shot` 的 `receipt` 对象整体（含 `timings`）即可；
 * 也接受 `{ "receipt": {...} }` 这种外面包了一层的形态。`timings` 缺了就直接报错退出 ——
 * 没有逐段计时的回执证明不了瓶颈，算出来的加速比是空气（B4-1 就是为了这个先做的）。
 *
 * 退出码：0 = 判定完成（不论结论）；2 = 输入不可用。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { judgeShardAb, projectShardCurve, SHARD_AB } from '../lib/web-native/shard-ab.js'

function usage() {
  process.stderr.write([
    '用法：',
    '  node scripts/ab-shards.mjs --project-curve <回执.json> [--candidates 2,4,8]',
    '  node scripts/ab-shards.mjs --base <shards=1 回执.json> --sharded <shards=k 回执.json>',
    '',
    `阈值：值得开 ≥ ${String(SHARD_AB.worthSpeedup)}×；边际 ≥ ${String(SHARD_AB.marginalSpeedup)}×；`,
    `固定开销上限 ${(SHARD_AB.fixedOverheadShareCap * 100).toFixed(0)}%（超过就是「复制成本 > 并行收益」）。`,
    '',
  ].join('\n'))
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next
      i += 1
    } else {
      out[key] = true
    }
  }
  return out
}

/** 读回执 → `ShardAbSample`。缺字段一律抛，不猜默认值（猜出来的加速比会误导拍板）。 */
function readSample(path, shardsFallback) {
  const file = resolve(path)
  let raw
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (cause) {
    throw new Error(`读不了回执 JSON：${file}（${String(cause && cause.message || cause)}）`)
  }
  const receipt = raw && typeof raw === 'object' && raw.receipt !== undefined ? raw.receipt : raw
  if (receipt === null || typeof receipt !== 'object') throw new Error(`回执不是对象：${file}`)
  const timings = receipt.timings
  if (timings === null || typeof timings !== 'object' || timings.stages === undefined) {
    throw new Error(`回执缺 timings —— 这条回执是 B4-1 之前渲的，重渲一次再算：${file}`)
  }
  const totalMs = Number(timings.totalMs ?? receipt.elapsedMs)
  if (!Number.isFinite(totalMs) || totalMs <= 0) throw new Error(`回执缺有效总时长：${file}`)
  const frames = Number(timings.frames ?? receipt.frames)
  if (!Number.isInteger(frames) || frames <= 0) throw new Error(`回执缺有效帧数：${file}`)
  const durationSeconds = Number(receipt.durationSeconds)
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error(`回执缺有效时长：${file}`)
  const shards = Number(receipt.shards ?? receipt.shardCount ?? shardsFallback)
  return {
    shards: Number.isInteger(shards) && shards > 0 ? shards : shardsFallback,
    totalMs,
    frames,
    durationSeconds,
    timings: {
      stages: {
        preflight: Number(timings.stages.preflight ?? 0),
        load: Number(timings.stages.load ?? 0),
        geometry: Number(timings.stages.geometry ?? 0),
        seek: Number(timings.stages.seek ?? 0),
        capture: Number(timings.stages.capture ?? 0),
        encode: Number(timings.stages.encode ?? 0),
        finish: Number(timings.stages.finish ?? 0),
        probe: Number(timings.stages.probe ?? 0),
      },
      totalMs,
      frames,
      otherMs: Number(timings.otherMs ?? 0),
    },
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args['project-curve'] === undefined && args.base === undefined) {
    usage()
    process.exit(2)
  }
  if (args['project-curve'] !== undefined) {
    const sample = readSample(args['project-curve'], 1)
    const candidates = String(args.candidates ?? '2,4,8').split(',').map(Number).filter(n => Number.isInteger(n) && n > 1)
    process.stdout.write(`${projectShardCurve(sample.timings, candidates).join('\n')}\n`)
    process.stdout.write('\n提示：现实估计按「固定开销 × k」粗算，是上限偏乐观的模型；真跑一次再判定。\n')
    return
  }
  if (args.base === undefined || args.sharded === undefined) {
    usage()
    process.exit(2)
  }
  const base = readSample(args.base, 1)
  const sharded = readSample(args.sharded, 4)
  const report = judgeShardAb(base, sharded)
  process.stdout.write(`${report.lines.join('\n')}\n`)
  if (report.verdict === 'broken') process.exitCode = 0
}

try {
  main()
} catch (cause) {
  process.stderr.write(`${String(cause && cause.message || cause)}\n`)
  process.exit(2)
}
