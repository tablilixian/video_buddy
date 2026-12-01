#!/usr/bin/env node
/**
 * T-15 探针（CV-500）：编码器能力探测。
 *
 * 纯 node，不需要 Electron —— 它要回答的是「ffmpeg 二进制里编进了哪些 h264 编码器」，
 * 与渲染窗口无关。
 *
 * 为什么值得单独跑一次：`resolveFfmpegPath()` 会依次尝试
 * 显式参数 → `FFMPEG_PATH` → **随包二进制**（`<Resources>/ffmpeg/<platform>-<arch>/ffmpeg`）
 * → ffmpeg-static → PATH。**开发机上探到的是 homebrew 那份，不等于随包那份的能力**。
 * 打包后若连 `libx264` 都没有，成片会直接失败，而这不是渲染链路的错。
 *
 * 用法（canvas-studio 目录内）：
 *   /usr/local/bin/node scripts/probe/ffmpeg-encoders.probe.mjs
 *   FFMPEG_PATH=/path/to/bundled/ffmpeg /usr/local/bin/node scripts/probe/ffmpeg-encoders.probe.mjs
 *
 * 退出码：0 = 至少有一份 ffmpeg 能用且含 libx264；1 = 都不能用（成片必失败）。
 */
import { existsSync } from 'node:fs'
import { bundledFfmpegKey, resolveFfmpegPath } from '../../lib/ffmpeg-run.js'
import { probeEncoders } from '../../lib/web-native/encoder-probe.js'

const bundledKey = bundledFfmpegKey(process.platform, process.arch)
console.log(`平台 key: ${bundledKey}`)
console.log(`解析到的 ffmpeg: ${(() => { try { return resolveFfmpegPath() } catch (cause) { return `解析失败：${cause instanceof Error ? cause.message : String(cause)}` } })()}`)

const targets = []
try {
  targets.push({ label: 'resolveFfmpegPath()', path: resolveFfmpegPath() })
} catch (cause) {
  console.log(`resolveFfmpegPath() 失败：${cause instanceof Error ? cause.message : String(cause)}`)
}
if (process.env.FFMPEG_PATH !== undefined && process.env.FFMPEG_PATH !== '') {
  targets.push({ label: 'FFMPEG_PATH', path: process.env.FFMPEG_PATH })
}
if (process.argv[2] !== undefined) {
  targets.push({ label: 'argv[2]', path: process.argv[2] })
}

let usable = 0
for (const target of targets) {
  if (!existsSync(target.path)) {
    console.log(`\n[${target.label}] 不存在：${target.path}`)
    continue
  }
  const probe = await probeEncoders(target.path, { timeoutMs: 8000 })
  const ok = probe.probed && probe.available.includes('libx264')
  if (ok) usable += 1
  console.log(`\n[${target.label}] ${target.path}`)
  console.log(`  probed=${String(probe.probed)} encoder=${probe.encoder}`)
  console.log(`  available=${probe.available.length === 0 ? '(none)' : probe.available.join(', ')}`)
  console.log(`  ${ok ? 'OK' : 'FAIL'} ${probe.detail}`)
  if (!probe.available.includes('h264_videotoolbox')) {
    console.log('  NOTE 无 h264_videotoolbox：本机 homebrew 版有，随包版可能没有（T-29 并发前需复核）')
  }
}

if (usable === 0) {
  console.log('\nFAIL 没有一份 ffmpeg 可用且含 libx264 —— 成片必然失败')
  process.exit(1)
}
console.log(`\nPASS ${String(usable)} 份 ffmpeg 可用且含 libx264（默认仍走 libx264，见编码器探测模块注释）`)
process.exit(0)
