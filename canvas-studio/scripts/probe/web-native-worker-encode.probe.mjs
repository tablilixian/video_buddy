#!/usr/bin/env node
/**
 * T-29 前置 spike：把 BGRA→YUV420 搬到 worker 到底有没有收益（CV-500）。
 *
 * ## 为什么先测再写
 *
 * T-29 的判据是「4 实例并发总吞吐 > 2× 单实例（当前 4 实例≈单实例）；主线程 CPU 占比显著下降」，
 * 它默认「主线程在忙编码」。而 D-17 已经实测过另一件事：`h264_videotoolbox` 相对 `libx264`
 * **吞吐无提升**（28.3 vs 27.7 帧/秒），瓶颈是 `toBitmap` 序列化，不是编码器本身。
 * 如果瓶颈真是 `toBitmap`，那把一个内存转换搬进 worker 只会多一次线程间拷贝 ——
 * 先量出来，再决定写不写那条路径（写一条更慢的路 = 用一个新模块把问题藏起来）。
 *
 * ## 量什么
 *
 * 同分辨率（1920×1080 BGRA = 8.3MB/帧）三种喂法，喂给真 ffmpeg 编码 120 帧：
 *   A. 主线程直喂 bgra（当前实现：`-pix_fmt bgra`）
 *   B. 主线程先转 YUV420 再喂 yuv420p（纯 JS 转换，模拟 worker 的计算量，但仍在主线程）
 *   C. worker 线程转 YUV420 → 回传 → 主线程喂 yuv420p（T-29 设想形态）
 *
 * 判据：C 的每帧墙钟必须显著低于 A，且主线程阻塞时间下降 —— 否则 T-29 的收益不成立。
 *
 * 运行：/usr/local/bin/node scripts/probe/web-native-worker-encode.probe.mjs
 */

import { Worker } from 'node:worker_threads'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const { resolveFfmpegPath } = await import(join(ROOT, 'lib/ffmpeg-run.js'))

const WIDTH = Number(process.env.WIDTH ?? '1920')
const HEIGHT = Number(process.env.HEIGHT ?? '1080')
const FRAMES = Number(process.env.FRAMES ?? '120')
const FPS = 30
const BGRA_BYTES = WIDTH * HEIGHT * 4
const YUV_BYTES = WIDTH * HEIGHT * 3 / 2

/** 造一帧有内容的 BGRA（纯色块 + 一条随帧移动的亮条，保证编码器真的在干活）。 */
function makeFrame(index) {
  const buf = Buffer.allocUnsafe(BGRA_BYTES)
  const bandTop = Math.floor((index * 12) % (HEIGHT - 120))
  for (let y = 0; y < HEIGHT; y += 1) {
    const inBand = y >= bandTop && y < bandTop + 120
    const rowStart = y * WIDTH * 4
    for (let x = 0; x < WIDTH; x += 1) {
      const at = rowStart + x * 4
      buf[at] = inBand ? 240 : (x & 0xff)
      buf[at + 1] = inBand ? 240 : (y & 0xff)
      buf[at + 2] = inBand ? 240 : 24
      buf[at + 3] = 255
    }
  }
  return buf
}

/** BGRA → I420（与 ffmpeg 的 bgra→yuv420p 同色彩空间假设：BT.601 全范围近似）。 */
function bgraToI420(src, dst) {
  const ySize = WIDTH * HEIGHT
  const cSize = ySize / 4
  for (let y = 0; y < HEIGHT; y += 1) {
    const row = y * WIDTH * 4
    const yRow = y * WIDTH
    for (let x = 0; x < WIDTH; x += 1) {
      const at = row + x * 4
      dst[yRow + x] = ((66 * src[at + 2] + 129 * src[at + 1] + 25 * src[at] + 128) >> 8) + 16
    }
  }
  let uAt = ySize
  let vAt = ySize + cSize
  for (let y = 0; y < HEIGHT; y += 2) {
    for (let x = 0; x < WIDTH; x += 2) {
      const at = (y * WIDTH + x) * 4
      const b = src[at]
      const g = src[at + 1]
      const r = src[at + 2]
      dst[uAt] = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128
      dst[vAt] = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128
      uAt += 1
      vAt += 1
    }
  }
  return dst
}

function ffmpegArgs(outPath, pixFmt) {
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'rawvideo', '-pix_fmt', pixFmt, '-s', `${String(WIDTH)}x${String(HEIGHT)}`, '-r', String(FPS),
    '-i', 'pipe:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
    outPath,
  ]
}

function startFfmpeg(outPath, pixFmt) {
  const child = spawn(resolveFfmpegPath(), ffmpegArgs(outPath, pixFmt), { stdio: ['pipe', 'ignore', 'pipe'] })
  const done = new Promise((resolveDone, rejectDone) => {
    let stderr = ''
    child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
    child.on('error', rejectDone)
    child.on('close', (code) => { code === 0 ? resolveDone({ code, stderr }) : rejectDone(new Error(String(stderr).slice(-400))) })
  })
  const write = (chunk) => new Promise((resolveWrite, rejectWrite) => {
    if (child.stdin.write(chunk)) { resolveWrite(); return }
    child.stdin.once('drain', resolveWrite)
    child.stdin.once('error', rejectWrite)
  })
  return { write, end: () => child.stdin.end(), done }
}

async function measure(label, produce) {
  const dir = await mkdtemp(join(tmpdir(), 'wn-t29-'))
  const outPath = join(dir, `${label}.mp4`)
  const pipe = startFfmpeg(outPath, label === 'A-main-bgra' ? 'bgra' : 'yuv420p')
  const started = process.hrtime.bigint()
  let blockedNs = 0n
  for (let i = 0; i < FRAMES; i += 1) {
    const chunk = await produce(i)
    const t0 = process.hrtime.bigint()
    await pipe.write(chunk)
    blockedNs += process.hrtime.bigint() - t0
  }
  pipe.end()
  await pipe.done
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6
  await rm(dir, { recursive: true, force: true })
  return { label, elapsedMs, perFrameMs: elapsedMs / FRAMES, mainBlockedMs: Number(blockedNs) / 1e6 }
}

// ── C 档要用的 worker ─────────────────────────────────────────────────────
const workerCode = `
const { parentPort, workerData } = require('node:worker_threads')
const WIDTH = workerData.width
const HEIGHT = workerData.height
function bgraToI420(src, dst) {
  const ySize = WIDTH * HEIGHT
  const cSize = ySize / 4
  for (let y = 0; y < HEIGHT; y += 1) {
    const row = y * WIDTH * 4
    const yRow = y * WIDTH
    for (let x = 0; x < WIDTH; x += 1) {
      const at = row + x * 4
      dst[yRow + x] = ((66 * src[at + 2] + 129 * src[at + 1] + 25 * src[at] + 128) >> 8) + 16
    }
  }
  let uAt = ySize
  let vAt = ySize + cSize
  for (let y = 0; y < HEIGHT; y += 2) {
    for (let x = 0; x < WIDTH; x += 2) {
      const at = (y * WIDTH + x) * 4
      const b = src[at], g = src[at + 1], r = src[at + 2]
      dst[uAt] = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128
      dst[vAt] = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128
      uAt += 1; vAt += 1
    }
  }
  return dst
}
parentPort.on('message', (msg) => {
  const out = new Uint8Array(WIDTH * HEIGHT * 3 / 2)
  bgraToI420(new Uint8Array(msg.buf), out)
  parentPort.postMessage({ id: msg.id, buf: out.buffer }, [out.buffer])
})
`

const dir = await mkdtemp(join(tmpdir(), 'wn-t29-worker-'))
const workerFile = join(dir, 'worker.cjs')
const { writeFile } = await import('node:fs/promises')
await writeFile(workerFile, workerCode, 'utf8')

const frames = Array.from({ length: Math.min(FRAMES, 8) }, (_, i) => makeFrame(i))
const worker = new Worker(workerFile, { workerData: { width: WIDTH, height: HEIGHT } })
let nextId = 0
const pending = new Map()
worker.on('message', (msg) => {
  const entry = pending.get(msg.id)
  if (entry !== undefined) { pending.delete(msg.id); entry(new Uint8Array(msg.buf)) }
})
const workerConvert = (bgra) => new Promise((resolveConvert) => {
  const id = nextId
  nextId += 1
  pending.set(id, resolveConvert)
  const copy = new Uint8Array(bgra.byteLength)
  copy.set(bgra)
  worker.postMessage({ id, buf: copy.buffer }, [copy.buffer])
})

const yuvScratch = new Uint8Array(YUV_BYTES)

const results = []
results.push(await measure('A-main-bgra', async (i) => frames[i % frames.length]))
results.push(await measure('B-main-yuv', async (i) => bgraToI420(frames[i % frames.length], yuvScratch)))
results.push(await measure('C-worker-yuv', async (i) => workerConvert(frames[i % frames.length])))
await worker.terminate()
await rm(dir, { recursive: true, force: true })

const base = results[0]
console.log(`分辨率 ${String(WIDTH)}×${String(HEIGHT)} BGRA，${String(FRAMES)} 帧，libx264 ultrafast\n`)
for (const row of results) {
  const ratio = base.perFrameMs / row.perFrameMs
  console.log(
    `${row.label.padEnd(14)} 总 ${row.elapsedMs.toFixed(0).padStart(6)}ms  每帧 ${row.perFrameMs.toFixed(1).padStart(6)}ms`
    + `  写管道阻塞 ${row.mainBlockedMs.toFixed(0).padStart(6)}ms  相对 A ${ratio.toFixed(2)}×`,
  )
}
const workerRatio = base.perFrameMs / results[2].perFrameMs
const verdict = workerRatio > 1.15
  ? `C（worker）比 A 快 ${((workerRatio - 1) * 100).toFixed(0)}% ⇒ T-29 的 worker 路径有收益，值得写`
  : `C（worker）相对 A 为 ${workerRatio.toFixed(2)}×，**没有 15% 以上收益** ⇒ T-29 的收益前提不成立（瓶颈不在主线程转换，而在 toBitmap 串行，见 D-17）`
console.log(`\n结论：${verdict}`)
process.exit(0)
