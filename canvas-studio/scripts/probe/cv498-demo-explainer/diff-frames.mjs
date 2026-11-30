#!/usr/bin/env node
/**
 * CV-498 实证用例 · 像素取证（baseline vs mutated）。
 *
 * 目的：回答「改 `data` 参数，画面是否**真的**变了」—— 不看代码，看成片。
 * 两份 manifest 只差三处 `data`（周期 / 振幅 / 环数），几何与轨数完全相同，
 * 所以任何像素差都只能来自参数注入 ⇒ 参数通了。
 *
 * 运行（普通 node，不需要 Electron）：
 *   node scripts/probe/cv498-demo-explainer/diff-frames.mjs
 *
 * 产物：
 *   /tmp/cs-cv498-sled/diff.json          逐帧平均差 + 变化区间
 *   /tmp/cs-cv498-sled/frames/<n>.<variant>.png  抽帧（人工复核用）
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const OUT = '/tmp/cs-cv498-sled'
const W = 480
const H = 270
/** 抽帧点位：hook 30 / subject 200 / demo 600 / demo 尾 900 / analogy 1000 / analogy 中 1100 / anchor 1500 / outro 1750。 */
const SAMPLE = [30, 200, 600, 900, 1000, 1100, 1500, 1750]
/** 每通道平均差的判「变」阈值（0..255）。抗编码噪声用。 */
const CHANGE_EPS = 1.2

const ffmpeg = process.env.FFMPEG ?? 'ffmpeg'

/** 解码成灰度 rawvideo（统一尺寸 ⇒ 逐帧可比，且不受容器时间戳影响）。 */
function decodeGray(file) {
  const buffer = execFileSync(ffmpeg, [
    '-v', 'error',
    '-i', file,
    '-vf', `scale=${W}:${H},format=gray`,
    '-f', 'rawvideo',
    '-',
  ], { maxBuffer: 1024 * 1024 * 512 })
  const frameBytes = W * H
  if (buffer.length % frameBytes !== 0) {
    throw new Error(`${file}: rawvideo 长度 ${buffer.length} 不是帧整数倍`)
  }
  return buffer
}

const a = decodeGray(`${OUT}/baseline.mp4`)
const b = decodeGray(`${OUT}/mutated.mp4`)
const frames = Math.min(a.length, b.length) / (W * H)
if (!Number.isInteger(frames)) throw new Error(`帧数不是整数：${frames}`)

const perFrame = []
let changed = 0
for (let index = 0; index < frames; index += 1) {
  const start = index * W * H
  const end = start + W * H
  let sum = 0
  let max = 0
  for (let i = start; i < end; i += 1) {
    const delta = Math.abs(a[i] - b[i])
    sum += delta
    if (delta > max) max = delta
  }
  const mean = sum / (W * H)
  const isChanged = mean >= CHANGE_EPS
  if (isChanged) changed += 1
  perFrame.push({ frame: index, mean: Number(mean.toFixed(2)), max })
}

/** 把连续变化帧压成区间（人读的结论行）。 */
const ranges = []
for (const entry of perFrame) {
  if (entry.mean < CHANGE_EPS) continue
  const last = ranges.at(-1)
  if (last !== undefined && entry.frame === last.end + 1) last.end = entry.frame
  else ranges.push({ start: entry.frame, end: entry.frame })
}
for (const range of ranges) {
  const slice = perFrame.slice(range.start, range.end + 1).map((item) => item.mean)
  range.peak = Math.max(...slice)
  range.meanOfRange = Number((slice.reduce((acc, v) => acc + v, 0) / slice.length).toFixed(2))
}

mkdirSync(`${OUT}/frames`, { recursive: true })
for (const frame of SAMPLE) {
  if (frame >= frames) continue
  for (const variant of ['baseline', 'mutated']) {
    execFileSync(ffmpeg, [
      '-v', 'error', '-y',
      '-ss', (frame / 30).toFixed(4),
      '-i', `${OUT}/${variant}.mp4`,
      '-frames:v', '1',
      `${OUT}/frames/${frame}.${variant}.png`,
    ])
  }
}

const report = {
  frames,
  changeEps: CHANGE_EPS,
  changedFrames: changed,
  changedRatio: Number((changed / frames).toFixed(3)),
  ranges,
  samples: SAMPLE.filter((frame) => frame < frames).map((frame) => ({
    frame: frame,
    mean: perFrame[frame].mean,
    max: perFrame[frame].max,
  })),
}
writeFileSync(`${OUT}/diff.json`, JSON.stringify({ ...report, perFrame }, null, 2))

console.log(JSON.stringify({ ...report, perFrame: undefined }, null, 2))
