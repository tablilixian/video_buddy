#!/usr/bin/env node
/**
 * 脚本镜模板缩略图生成器（CV-541；只供开发/CI 使用，不暴露给创作会话、不进安装包）。
 *
 * 做什么：读 `code-video-3d-templates/manifest.json` 的模板，用宿主同款 `three.iife.js` 注入 +
 * 无头 Chrome（1920×1080 DPR=1）在 4 个时刻（10% / 35% / 65% / 90%）截图，拼成 2×2 缩略图
 * （480×270，JPEG，目标 10–30KB）写到 `<模板目录>/thumbs/<name>.jpg`。
 *
 * 批量引入模板时每个都要生成（`tests/code-video-3d-templates.test.mjs` 会校验 thumb 存在与体积）。
 *
 * 用法：
 *   node scripts/ev-template-thumbs.mjs [--templates <模板目录>] [--only <name>[,<name>...]]
 *                                      [--quality <1-100>] [--chrome <path>] [--json]
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_CHROME,
  THREE_IIFE_PATH,
  capturePng,
  drawPosterImage,
  exportPosterJpeg,
  initPoster,
  launchBrowser,
  openPortedPage,
  renderPortedFrame,
} from './ev-headless.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const hasFlag = (name) => args.includes(name)
const TEMPLATES = resolve(argOf('--templates', join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-3d-templates')))
const ONLY = argOf('--only', '')
  .split(',')
  .map((item) => item.trim())
  .filter((item) => item !== '')
const CHROME = argOf('--chrome', DEFAULT_CHROME)
const BASE_QUALITY = Number(argOf('--quality', '78'))
const JSON_OUT = hasFlag('--json')

const FRAME_FRACTIONS = [0.1, 0.35, 0.65, 0.9]
const CANVAS_WIDTH = 1920
const CANVAS_HEIGHT = 1080
const THUMB_WIDTH = 480
const THUMB_HEIGHT = 270
const THUMB_MIN_BYTES = 10 * 1024
const THUMB_MAX_BYTES = 30 * 1024
const round2 = (value) => Math.round(value * 100) / 100

async function main() {
  if (!existsSync(CHROME)) throw new Error(`找不到 Chrome：${CHROME}（--chrome 或 CHROME_PATH）`)
  if (!existsSync(THREE_IIFE_PATH)) throw new Error(`找不到宿主 three.iife.js：${THREE_IIFE_PATH}`)
  if (!Number.isFinite(BASE_QUALITY) || BASE_QUALITY < 1 || BASE_QUALITY > 100) throw new Error(`--quality 非法：${BASE_QUALITY}`)
  const manifest = JSON.parse(await readFile(join(TEMPLATES, 'manifest.json'), 'utf8'))
  const allEntries = manifest.templates ?? []
  const entries = ONLY.length === 0 ? allEntries : allEntries.filter((entry) => ONLY.includes(entry.name) || ONLY.includes(entry.upstream?.slug))
  if (entries.length === 0) throw new Error(`没有可选模板（manifest ${allEntries.length} 个；--only ${ONLY.join(',') || '未指定'}）`)
  const thumbsDir = join(TEMPLATES, 'thumbs')
  await mkdir(thumbsDir, { recursive: true })

  const browser = await launchBrowser({ chromePath: CHROME })
  const results = []
  try {
    // 全程复用同一个 page（多 page target 并存时后台页在无头 Chrome 下停帧）。
    const page = await browser.newPage()
    for (const entry of entries) {
      const html = await readFile(join(TEMPLATES, entry.file), 'utf8')
      await openPortedPage(page, { html, width: CANVAS_WIDTH, height: CANVAS_HEIGHT })
      const times = FRAME_FRACTIONS.map((fraction) => round2(fraction * entry.duration))
      const frames = []
      for (const time of times) {
        await renderPortedFrame(page, time)
        frames.push(await capturePng(page))
      }
      await initPoster(page, { width: THUMB_WIDTH, height: THUMB_HEIGHT, background: '#0b0f17' })
      const cellWidth = THUMB_WIDTH / 2
      const cellHeight = THUMB_HEIGHT / 2
      for (let index = 0; index < frames.length; index += 1) {
        const x = (index % 2) * cellWidth
        const y = Math.floor(index / 2) * cellHeight
        await drawPosterImage(page, {
          dataUrl: `data:image/png;base64,${frames[index].toString('base64')}`,
          x,
          y,
          width: cellWidth,
          height: cellHeight,
        })
      }
      let quality = BASE_QUALITY
      let jpeg = await exportPosterJpeg(page, quality)
      while (jpeg.length > THUMB_MAX_BYTES && quality > 40) {
        quality -= 6
        jpeg = await exportPosterJpeg(page, quality)
      }
      const rel = `thumbs/${entry.name}.jpg`
      await writeFile(join(TEMPLATES, rel), jpeg)
      const inRange = jpeg.length >= THUMB_MIN_BYTES && jpeg.length <= THUMB_MAX_BYTES
      results.push({ name: entry.name, file: rel, bytes: jpeg.length, quality, times, inRange })
      if (!JSON_OUT) {
        console.log(`[ev-template-thumbs] ${inRange ? '✓' : '!'} ${entry.name} · 4 帧 ${times.join('/')}s · ${THUMB_WIDTH}×${THUMB_HEIGHT} q${quality} · ${jpeg.length}B${inRange ? '' : `（目标 ${THUMB_MIN_BYTES}–${THUMB_MAX_BYTES}B，请调 --quality）`} → ${rel}`)
      }
    }
    if (page.exceptions.length > 0) console.error(`[ev-template-thumbs] 页面异常：${page.exceptions.join('；')}`)
  } finally {
    await browser.close()
  }
  if (JSON_OUT) console.log(JSON.stringify({ thumbsDir, results }, null, 2))
  if (results.some((item) => !item.inRange)) process.exitCode = 1
}

main().catch((cause) => {
  console.error(`[ev-template-thumbs] ${cause instanceof Error ? cause.message : String(cause)}`)
  process.exitCode = 1
})
