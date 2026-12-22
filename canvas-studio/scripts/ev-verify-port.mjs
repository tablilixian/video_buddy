#!/usr/bin/env node
/**
 * 脚本镜移植模板验证器（CV-541；只供开发/CI 使用，不暴露给创作会话、不进安装包）。
 *
 * 做什么：读 `code-video-3d-templates/manifest.json` 的全部（或 `--only` 指定）模板，
 * 用宿主同款 `three.iife.js` 注入 + 无头 Chrome（1920×1080 DPR=1）验证：
 *   1. 逐帧对比：按 0% / 20% / 40% / 60% / 80% / 95% 时刻截图，与上游原 demo 同一时刻
 *      比较 PNG sha256 / 像素差（Canvas 2D 必须逐字节相等；WebGL 走容差分支）；
 *   2. 同帧幂等：t1 → t2 → t1 两次同帧输出一致；
 *   3. 时长映射：`body[data-shot-seconds]` 缩短 / 拉长后，`renderAt` 按比例命中原帧；
 *   4. 记录逐帧 seek 耗时、JS 堆内存与 WebGL 渲染器信息（GPU/软件渲染）；
 * 产物写到 `docs/evidence/ev-port-verify-<日期>/`：`report.json`、`report.md`、逐模板拼版图
 * `sheet-<slug>.jpg`（`docs/evidence` 已由 `dsh-plugin-desktop/package.json` 从安装包排除）。
 *
 * 用法：
 *   node scripts/ev-verify-port.mjs [--source <explainer-video 根>] [--templates <模板目录>]
 *                                   [--out <证据目录>] [--only <name>[,<name>...]] [--chrome <path>]
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_CHROME,
  CHROME_ARGS,
  THREE_IIFE_PATH,
  capturePng,
  drawPosterImage,
  drawPosterText,
  exportPosterJpeg,
  initPoster,
  injectHostRuntime,
  launchBrowser,
  openOriginalPage,
  openPortedPage,
  performanceMetrics,
  pixelDiff,
  pngDimensions,
  renderOriginalFrame,
  renderPortedFrame,
  sha256,
  startStaticServer,
  webglRendererInfo,
} from './ev-headless.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const SOURCE = resolve(argOf('--source', process.env.EXPLAINER_VIDEO_DIR ?? resolve(ROOT, '..', '..', 'explainer-video')))
const TEMPLATES = resolve(argOf('--templates', join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-3d-templates')))
const DATE = new Date().toISOString().slice(0, 10)
const OUT = resolve(argOf('--out', join(ROOT, 'docs', 'evidence', `ev-port-verify-${DATE}`)))
const CHROME = argOf('--chrome', DEFAULT_CHROME)
const ONLY = argOf('--only', '')
  .split(',')
  .map((item) => item.trim())
  .filter((item) => item !== '')

const FRAME_FRACTIONS = [0, 0.2, 0.4, 0.6, 0.8, 0.95]
const WEBGL_TOLERANCE = { maxDelta: 2, maxDiffRatio: 0.0005 }
const CANVAS_WIDTH = 1920
const CANVAS_HEIGHT = 1080
const round2 = (value) => Math.round(value * 100) / 100

function readGitCommit(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return undefined
  }
}

async function compareBuffers(helperCdp, bufferA, bufferB, allowTolerance) {
  const shaA = sha256(bufferA)
  const shaB = sha256(bufferB)
  if (shaA === shaB) {
    return { exact: true, shaA, shaB, diff: null, pass: true, verdict: 'exact' }
  }
  const diff = await pixelDiff(helperCdp, bufferA, bufferB)
  const pass = allowTolerance === true && diff.sizeMismatch !== true
    && diff.maxDelta <= WEBGL_TOLERANCE.maxDelta && diff.diffRatio <= WEBGL_TOLERANCE.maxDiffRatio
  return { exact: false, shaA, shaB, diff, pass, verdict: pass ? 'tolerance' : 'mismatch' }
}

/** 只保留报告需要的像素差字段（别把整个 diff 对象冗余写两遍）。 */
function slimCompare(result) {
  const { shaA, shaB, diff, pass, verdict, exact } = result
  return {
    exact,
    pass,
    verdict,
    portSha256: shaA,
    origSha256: shaB,
    ...(diff === null ? {} : {
      diffPixels: diff.diffPixels,
      maxDelta: diff.maxDelta,
      diffRatio: Math.round(diff.diffRatio * 1e8) / 1e8,
      sizeMismatch: diff.sizeMismatch === true,
    }),
  }
}

function statsOf(values) {
  if (values.length === 0) return { min: 0, avg: 0, max: 0 }
  const sum = values.reduce((total, value) => total + value, 0)
  return {
    min: Number(Math.min(...values).toFixed(2)),
    avg: Number((sum / values.length).toFixed(2)),
    max: Number(Math.max(...values).toFixed(2)),
  }
}

async function renderSheet(posterPage, { entry, webgl, portFrames, origFrames, times, outPath }) {
  const cellWidth = 320
  const cellHeight = 180
  const titleHeight = 34
  const columns = times.length
  const width = columns * cellWidth
  const height = titleHeight + 2 * cellHeight
  await initPoster(posterPage, { width, height })
  await drawPosterText(posterPage, {
    text: `${entry.name} · 上排 = 移植模板（宿主注入 three） / 下排 = 上游原 demo · ${entry.duration}s @${entry.fps}fps · ${webgl ? 'WebGL 分支（像素容差）' : 'Canvas 2D（逐字节）'}`,
    x: 10,
    y: 23,
    font: '600 15px -apple-system, "PingFang SC", sans-serif',
  })
  for (let index = 0; index < columns; index += 1) {
    const x = index * cellWidth
    const portUrl = `data:image/png;base64,${portFrames[index].toString('base64')}`
    const origUrl = `data:image/png;base64,${origFrames[index].toString('base64')}`
    await drawPosterImage(posterPage, { dataUrl: portUrl, x, y: titleHeight, width: cellWidth, height: cellHeight, label: `移植 t=${times[index]}s` })
    await drawPosterImage(posterPage, { dataUrl: origUrl, x, y: titleHeight + cellHeight, width: cellWidth, height: cellHeight, label: `上游 t=${times[index]}s` })
  }
  const jpeg = await exportPosterJpeg(posterPage, 82)
  await writeFile(outPath, jpeg)
  return jpeg.length
}

function renderMarkdown(report) {
  const lines = []
  lines.push(`# 脚本镜移植验证报告（${report.generatedAt.slice(0, 10)}）`)
  lines.push('')
  lines.push(`- 模板目录：\`${report.templatesDir}\``)
  lines.push(`- 上游 checkout：\`${report.source}\`（HEAD \`${report.sourceCommit ?? '?'}\`）`)
  lines.push(`- 无头 Chrome：\`${report.chromePath}\`（${CANVAS_WIDTH}×${CANVAS_HEIGHT} DPR=1）`)
  lines.push(`- 采样时刻：${FRAME_FRACTIONS.map((f) => `${Math.round(f * 100)}%`).join(' / ')}（按各模板时长换算）`)
  lines.push(`- 判定：Canvas 2D 必须 PNG sha256 逐字节相等；WebGL 若不等允许 maxDelta ≤ ${WEBGL_TOLERANCE.maxDelta} 且差异像素占比 ≤ ${WEBGL_TOLERANCE.maxDiffRatio * 100}%`)
  lines.push(`- 汇总：**${report.summary.passed}/${report.summary.total} 通过**（Canvas 2D ${report.summary.canvas2d} · WebGL ${report.summary.webgl}）`)
  lines.push('')
  for (const item of report.templates) {
    lines.push(`## ${item.name} · ${item.group === 'webgl' ? 'WebGL' : 'Canvas 2D'}${item.pass ? ' ✅' : ' ❌'}`)
    lines.push('')
    lines.push(`- 文件：\`${item.file}\`（${item.bytes}B · sha256 \`${item.sha256.slice(0, 16)}…\`）· 时长 ${item.duration}s @${item.fps}fps`)
    lines.push(`- 渲染器：${item.init.rendererInfo === null || item.init.rendererInfo === undefined ? '无 WebGL 上下文' : `${item.init.rendererInfo.vendor ?? '?'} / ${item.init.rendererInfo.renderer ?? '?'}`}`)
    lines.push(`- 逐帧 seek 耗时（移植 / 上游）：${item.timing.seekMs.port.avg}ms / ${item.timing.seekMs.orig.avg}ms 均值（max ${item.timing.seekMs.port.max}ms / ${item.timing.seekMs.orig.max}ms）· JS 堆峰值 ${item.timing.memoryMB.max}MB`)
    lines.push('')
    lines.push('| # | 时刻 t | 移植 vs 上游 | 像素差 | 耗时（移植 / 上游） |')
    lines.push('|---|---|---|---|---|')
    item.frames.forEach((frame, index) => {
      const diffText = frame.exact ? '0（sha256 相等）' : `${frame.diffPixels ?? '?'} px · maxDelta ${frame.maxDelta ?? '?'} · 占比 ${frame.diffRatio ?? '?'}`
      lines.push(`| ${index + 1} | ${frame.t}s | ${frame.pass ? (frame.verdict === 'exact' ? '✅ 一致' : '✅ 容差内') : '❌ 不一致'} | ${diffText} | ${frame.seekMsPort}ms / ${frame.seekMsOrig}ms |`)
    })
    lines.push('')
    const idem = item.idempotency
    lines.push(`- 同帧幂等（t1=${idem.t1}s → t2=${idem.t2}s → t1）：${idem.pass ? '✅' : '❌'} ${idem.exact ? 'sha256 相等' : `差异 ${idem.diffPixels ?? '?'} px / maxDelta ${idem.maxDelta ?? '?'}`}`)
    const shortMap = item.durationMapping.shorten
    const longMap = item.durationMapping.lengthen
    lines.push(`- 时长映射 · 缩短：\`data-shot-seconds=${shortMap.declared}\` 时 \`renderAt(${shortMap.tNew})\` 命中 ${shortMap.targetTime}s 帧 → ${shortMap.pass ? '✅' : '❌'}`)
    lines.push(`- 时长映射 · 拉长：\`data-shot-seconds=${longMap.declared}\` 时 \`renderAt(${longMap.tNew})\` 命中 ${longMap.targetTime}s 帧 → ${longMap.pass ? '✅' : '❌'}`)
    if (item.errors.length > 0) lines.push(`- 错误：${item.errors.join('；')}`)
    lines.push(`- 拼版图：[${item.sheet}](${item.sheet})`)
    lines.push('')
  }
  lines.push('> 说明：`docs/evidence/**` 已由 `dsh-plugin-desktop/package.json` 的 `files` 排除，不进安装包。')
  lines.push('')
  return lines.join('\n')
}

async function main() {
  if (!existsSync(SOURCE)) throw new Error(`上游 checkout 不存在：${SOURCE}（--source 或 EXPLAINER_VIDEO_DIR）`)
  if (!existsSync(CHROME)) throw new Error(`找不到 Chrome：${CHROME}（--chrome 或 CHROME_PATH）`)
  if (!existsSync(THREE_IIFE_PATH)) throw new Error(`找不到宿主 three.iife.js：${THREE_IIFE_PATH}`)
  const manifest = JSON.parse(await readFile(join(TEMPLATES, 'manifest.json'), 'utf8'))
  const allEntries = manifest.templates ?? []
  const entries = ONLY.length === 0 ? allEntries : allEntries.filter((entry) => ONLY.includes(entry.name) || ONLY.includes(entry.upstream?.slug))
  if (entries.length === 0) throw new Error(`没有可选模板（manifest ${allEntries.length} 个；--only ${ONLY.join(',') || '未指定'}）`)
  const sourceCommit = readGitCommit(SOURCE)
  for (const entry of entries) {
    if (entry.upstream?.commit !== sourceCommit) {
      throw new Error(`上游 HEAD ${sourceCommit ?? '?'} 与 manifest 登记的 ${entry.name} 来源 commit ${entry.upstream?.commit} 不一致；先切回登记 commit 或重打模板`)
    }
  }
  if (!existsSync(join(SOURCE, 'core/runtime/stage.js'))) throw new Error(`上游目录结构不符（缺 core/runtime/stage.js）：${SOURCE}`)

  await mkdir(OUT, { recursive: true })
  const browser = await launchBrowser({ chromePath: CHROME })
  const server = await startStaticServer(SOURCE)
  // 全程复用同一个 CDP page，按阶段串行（移植渲染 → 上游原 demo → 像素差解码 → 拼版图）。
  // 多开 page target 时后台页在无头 Chrome 下会停帧（requestAnimationFrame 不触发），渲染/截图会卡死。
  const workPage = await browser.newPage()
  const helperPage = workPage
  const posterPage = workPage
  const report = {
    generatedAt: new Date().toISOString(),
    chromePath: CHROME,
    chromeArgs: CHROME_ARGS,
    canvas: { width: CANVAS_WIDTH, height: CANVAS_HEIGHT, deviceScaleFactor: 1 },
    source: SOURCE,
    sourceCommit,
    templatesDir: TEMPLATES,
    out: OUT,
    frameFractions: FRAME_FRACTIONS,
    webglTolerance: WEBGL_TOLERANCE,
    summary: { total: entries.length, passed: 0, failed: 0, canvas2d: 0, webgl: 0 },
    templates: [],
  }

  try {
    for (const entry of entries) {
      const startedAt = Date.now()
      const htmlPath = join(TEMPLATES, entry.file)
      const html = await readFile(htmlPath, 'utf8')
      const fileBytes = Buffer.byteLength(html, 'utf8')
      const errors = []
      const item = {
        name: entry.name,
        slug: entry.upstream?.slug,
        file: entry.file,
        bytes: fileBytes,
        sha256: sha256(Buffer.from(html, 'utf8')),
        duration: entry.duration,
        fps: entry.fps,
        group: 'canvas2d',
        init: { ok: false, rendererInfo: null, errors: [] },
        frames: [],
        idempotency: null,
        durationMapping: null,
        timing: { seekMs: { port: statsOf([]), orig: statsOf([]) }, memoryMB: { base: 0, max: 0 } },
        sheet: `sheet-${entry.name}.jpg`,
        pass: false,
        errors,
      }

      // 1) 移植页：逐帧采样 + 度量
      await openPortedPage(workPage, { html, width: CANVAS_WIDTH, height: CANVAS_HEIGHT })
      const isWebgl = (await workPage.send('Runtime.evaluate', { expression: 'window.__evWebgl === true', returnByValue: true })).result?.value === true
      item.group = isWebgl ? 'webgl' : 'canvas2d'
      item.init.ok = true
      item.init.rendererInfo = await webglRendererInfo(workPage)
      const baseMetrics = await performanceMetrics(workPage)
      item.timing.memoryMB.base = baseMetrics.jsHeapUsedMB
      let maxMemory = baseMetrics.jsHeapUsedMB
      const times = FRAME_FRACTIONS.map((fraction) => round2(fraction * entry.duration))
      const portFrames = []
      const portSeekMs = []
      for (const time of times) {
        const seekMs = await renderPortedFrame(workPage, time)
        const png = await capturePng(workPage)
        const dims = pngDimensions(png)
        if (dims === undefined || dims.width !== CANVAS_WIDTH || dims.height !== CANVAS_HEIGHT) {
          errors.push(`移植页 t=${time}s 截图尺寸异常：${dims === undefined ? '非 PNG' : `${dims.width}×${dims.height}`}`)
        }
        portFrames.push(png)
        portSeekMs.push(seekMs)
        const metrics = await performanceMetrics(workPage)
        if (metrics.jsHeapUsedMB > maxMemory) maxMemory = metrics.jsHeapUsedMB
      }
      item.init.errors = [...workPage.exceptions]

      // 2) 同帧幂等：t1 → t2 → t1
      const t1 = round2(0.35 * entry.duration)
      const t2 = round2(0.75 * entry.duration)
      await renderPortedFrame(workPage, t1)
      const idemA = await capturePng(workPage)
      await renderPortedFrame(workPage, t2)
      await renderPortedFrame(workPage, t1)
      const idemB = await capturePng(workPage)
      const idemCompare = await compareBuffers(helperPage, idemA, idemB, isWebgl)
      item.idempotency = {
        t1,
        t2,
        exact: idemCompare.exact,
        pass: idemCompare.pass,
        verdict: idemCompare.verdict,
        ...(idemCompare.diff === null ? {} : { diffPixels: idemCompare.diff.diffPixels, maxDelta: idemCompare.diff.maxDelta }),
      }

      // 3) 时长映射：缩短到 D/2 / 拉长到 1.5D，按比例反算 renderAt 应命中原帧
      const baselineShort = portFrames[2] // 0.4D 帧
      const baselineLong = portFrames[3] // 0.6D 帧
      const declaredShort = round2(entry.duration / 2)
      const declaredLong = round2(entry.duration * 1.5)
      const shortTNew = round2(times[2] / 2) // 缩短一半 → 时间轴等比压缩，t/2 命中原 t
      const longTNew = round2(times[3] * 1.5) // 拉长 1.5 倍 → t*1.5 命中原 t
      await workPage.send('Runtime.evaluate', { expression: `document.body.setAttribute('data-shot-seconds', ${JSON.stringify(String(declaredShort))})` })
      await renderPortedFrame(workPage, shortTNew)
      const shortFrame = await capturePng(workPage)
      await workPage.send('Runtime.evaluate', { expression: `document.body.setAttribute('data-shot-seconds', ${JSON.stringify(String(declaredLong))})` })
      await renderPortedFrame(workPage, longTNew)
      const longFrame = await capturePng(workPage)
      await workPage.send('Runtime.evaluate', { expression: `document.body.setAttribute('data-shot-seconds', ${JSON.stringify(String(entry.duration))})` })
      const shortCompare = await compareBuffers(helperPage, shortFrame, baselineShort, isWebgl)
      const longCompare = await compareBuffers(helperPage, longFrame, baselineLong, isWebgl)
      item.durationMapping = {
        shorten: {
          declared: declaredShort,
          tNew: shortTNew,
          targetTime: times[2],
          exact: shortCompare.exact,
          pass: shortCompare.pass,
          verdict: shortCompare.verdict,
          ...(shortCompare.diff === null ? {} : { diffPixels: shortCompare.diff.diffPixels, maxDelta: shortCompare.diff.maxDelta }),
        },
        lengthen: {
          declared: declaredLong,
          tNew: longTNew,
          targetTime: times[3],
          exact: longCompare.exact,
          pass: longCompare.pass,
          verdict: longCompare.verdict,
          ...(longCompare.diff === null ? {} : { diffPixels: longCompare.diff.diffPixels, maxDelta: longCompare.diff.maxDelta }),
        },
      }

      // 4) 上游原 demo 同刻采样
      const origUrl = `${server.baseUrl}/${entry.upstream.sourcePath}?aspect=16:9&capture=1`
      await openOriginalPage(workPage, { url: origUrl, width: CANVAS_WIDTH, height: CANVAS_HEIGHT })
      const origFrames = []
      const origSeekMs = []
      for (const time of times) {
        const seekMs = await renderOriginalFrame(workPage, time)
        origFrames.push(await capturePng(workPage))
        origSeekMs.push(seekMs)
      }
      if (workPage.exceptions.length > 0) item.init.errors.push(...workPage.exceptions.map((text) => `上游页：${text}`))

      // 5) 逐帧比较
      for (let index = 0; index < times.length; index += 1) {
        const compare = await compareBuffers(helperPage, portFrames[index], origFrames[index], isWebgl)
        item.frames.push({
          t: times[index],
          pass: compare.pass,
          ...slimCompare(compare),
          seekMsPort: Number(portSeekMs[index].toFixed(2)),
          seekMsOrig: Number(origSeekMs[index].toFixed(2)),
        })
      }
      item.timing.seekMs.port = statsOf(portSeekMs)
      item.timing.seekMs.orig = statsOf(origSeekMs)
      item.timing.memoryMB.max = maxMemory

      // 6) 拼版图
      const sheetBytes = await renderSheet(posterPage, { entry, webgl: isWebgl, portFrames, origFrames, times, outPath: join(OUT, item.sheet) })

      const framesPassed = item.frames.every((frame) => frame.pass)
      item.pass = item.init.ok && item.init.errors.length === 0 && framesPassed && item.idempotency.pass
        && item.durationMapping.shorten.pass && item.durationMapping.lengthen.pass
      if (!framesPassed) errors.push(`逐帧对比未全过（${item.frames.filter((frame) => !frame.pass).length}/${item.frames.length} 帧不一致）`)
      if (!item.idempotency.pass) errors.push('同帧幂等未过')
      if (!item.durationMapping.shorten.pass || !item.durationMapping.lengthen.pass) errors.push('时长映射未过')
      if (item.init.errors.length > 0) errors.push(...item.init.errors)
      report.templates.push(item)
      report.summary[isWebgl ? 'webgl' : 'canvas2d'] += 1
      if (item.pass) report.summary.passed += 1
      else report.summary.failed += 1
      const exactCount = item.frames.filter((frame) => frame.verdict === 'exact').length
      console.log(`[ev-verify-port] ${item.pass ? '✓' : '✗'} ${entry.name} · ${item.group} · 帧 ${exactCount}/${times.length} 逐字节一致` +
        `${isWebgl ? `（容差内 ${item.frames.filter((f) => f.verdict === 'tolerance').length}）` : ''} · 幂等 ${item.idempotency.pass ? 'OK' : 'FAIL'} · 映射 ${item.durationMapping.shorten.pass && item.durationMapping.lengthen.pass ? 'OK' : 'FAIL'}` +
        ` · seek 均值 ${item.timing.seekMs.port.avg}ms · 堆峰值 ${maxMemory}MB · sheet ${sheetBytes}B · ${((Date.now() - startedAt) / 1000).toFixed(1)}s`)
    }
  } finally {
    await browser.close()
    await server.close()
  }

  await writeFile(join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  await writeFile(join(OUT, 'report.md'), renderMarkdown(report), 'utf8')
  console.log(`[ev-verify-port] 汇总：${report.summary.passed}/${report.summary.total} 通过（Canvas 2D ${report.summary.canvas2d} · WebGL ${report.summary.webgl}）→ ${OUT}`)
  if (report.summary.failed > 0) process.exitCode = 1
}

main().catch((cause) => {
  console.error(`[ev-verify-port] ${cause instanceof Error ? cause.message : String(cause)}`)
  process.exitCode = 1
})
