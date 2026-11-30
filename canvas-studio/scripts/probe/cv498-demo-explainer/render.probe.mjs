#!/usr/bin/env node
/**
 * CV-498 实证用例 · 渲染探针（真实隐藏窗口 + 真实 render-host bundle + 真实 runRenderJob）。
 *
 * 与 `scripts/probe/sled-analogy/render.probe.mjs` 同一路（精简自 render-host-e2e 阶段 1+2），
 * 差别两个：① **manifest 从磁盘读**（同一份探针可先后渲 baseline / mutated 两份，像素对比的前提）；
 * ② 带**字体同源路由** + 信封 warnings 正确解码（二次 `JSON.stringify` 的字符串要解回数组，
 *    否则 `warnings.length` 是字符数；缺字体路由则文字回退系统字体、证据不忠实）。
 *
 * 运行（canvas-studio 目录下，单次一进程 —— 不要并发跑两个 Electron）：
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron \
 *     scripts/probe/cv498-demo-explainer/render.probe.mjs --input=/tmp/cs-cv498-sled/baseline.json
 *
 * 产物：/tmp/cs-cv498-sled/<basename>.mp4 + <basename>.report.json
 */
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { app } from 'electron'

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = join(here, '..', '..', '..')
const outDir = '/tmp/cs-cv498-sled'
mkdirSync(outDir, { recursive: true })

/** 字体同源路由（`template-e2e.probe.mjs:147` 同款）—— 缺它则 `applyManifestFonts` 必告警、文字回退系统字体。 */
const FONT_DIR = join(packageRoot, 'assets', 'fonts')
const FONT_TYPES = { '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf' }

const inputArg = process.argv.find((arg) => arg.startsWith('--input='))
if (inputArg === undefined) {
  console.error('用法：--input=/tmp/cs-cv498-sled/baseline.json')
  app.exit(2)
}
const inputPath = inputArg.slice('--input='.length)
const stem = inputPath.split('/').pop()?.replace(/\.json$/u, '') ?? 'out'
const step = (tag, extra) => console.log(`${new Date().toISOString()} ${tag}${extra === undefined ? '' : ` ${JSON.stringify(extra)}`}`)

const loadLib = (rel) => import(pathToFileURL(join(packageRoot, 'lib', rel)).href)
const { ensureRenderHost } = await loadLib('render-host/window.js')
const { renderHostHtml } = await loadLib('render-host/page.js')
const { recordRenderHostReport } = await loadLib('render-host/status.js')
const renderHostBundle = readFileSync(join(packageRoot, 'lib', 'render-host.js'))

const manifest = JSON.parse(readFileSync(inputPath, 'utf8'))
const { validateManifest } = await loadLib('remotion/manifest.js')
const validation = validateManifest(manifest)
step('manifest', {
  file: inputPath,
  tracks: manifest.tracks.length,
  frames: manifest.meta?.durationInFrames,
  ok: validation.ok,
  problems: (validation.errors ?? []).slice(0, 5),
})

let jobDispatchable = false
let committedBytes = null
let cancelledReason = null
const commitWaiters = []

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const chunks = []
  req.on('data', (chunk) => { chunks.push(chunk) })
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const json = (code, value) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(value))
    }
    if (req.method === 'GET' && url.pathname === '/canvas-studio/render-host') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(renderHostHtml())
      return
    }
    if (req.method === 'GET' && url.pathname === '/canvas-studio/render-host.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      res.end(renderHostBundle)
      return
    }
    if (req.method === 'GET' && url.pathname.startsWith('/canvas-studio/remotion/fonts/')) {
      const file = url.pathname.slice('/canvas-studio/remotion/fonts/'.length)
      const type = FONT_TYPES[extname(file)]
      try {
        if (type === undefined || file.includes('/') || file.includes('..')) throw new Error('bad name')
        res.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' })
        res.end(readFileSync(join(FONT_DIR, file)))
      } catch {
        json(404, { error: `probe: font not found: ${file}` })
      }
      return
    }
    if (req.method === 'POST' && url.pathname === '/canvas-studio/render-host/status') {
      try {
        const report = JSON.parse(body.toString('utf8') || '{}')
        recordRenderHostReport(report)
        if (report.state === 'idle') jobDispatchable = true
      } catch { /* 脏心跳不致命 */ }
      json(200, { ok: true })
      return
    }
    if (req.method === 'GET' && url.pathname === '/canvas-studio/remotion/pending') {
      json(200, { job: jobDispatchable && committedBytes === null && cancelledReason === null ? job : null })
      return
    }
    if (req.method === 'POST' && url.pathname === '/canvas-studio/remotion/progress') { json(200, { ok: true }); return }
    if (req.method === 'POST' && url.pathname === '/canvas-studio/remotion/sample') { json(200, { ok: true, url: null }); return }
    if (req.method === 'POST' && url.pathname === '/canvas-studio/remotion/commit') {
      committedBytes = body
      json(200, { ok: true, url: '/canvas-studio/assets/x/out.mp4' })
      for (const waiter of commitWaiters.splice(0)) waiter()
      return
    }
    if (req.method === 'POST' && url.pathname === '/canvas-studio/remotion/cancel') {
      try { cancelledReason = JSON.parse(body.toString('utf8') || '{}').reason ?? 'unknown' } catch { cancelledReason = 'parse-error' }
      json(200, { ok: true })
      for (const waiter of commitWaiters.splice(0)) waiter()
      return
    }
    json(404, { error: 'probe: unknown route' })
  })
})

const waitFor = async (label, ms, fn) => {
  const deadline = Date.now() + ms
  for (;;) {
    const value = fn()
    if (value) return value
    if (Date.now() >= deadline) throw new Error(`timeout waiting for ${label} (${Math.round(ms / 1000)}s)`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

const frames = manifest.meta?.durationInFrames ?? 1950
const job = {
  jobId: `rj-cv498-${stem}`,
  projectId: 'proj-cv498-sled',
  manifest,
  fps: manifest.meta?.fps ?? 30,
  quality: 'draft',
  realDurations: {},
  sampleFrames: [30, 300, 600, 900, 1100, 1300, 1500, 1800, frames - 1].filter((frame) => frame >= 0 && frame < frames),
}

/** commit 信封：CSREND01 + u32 长度 + warnings JSON + mp4 载荷。 */
function unwrapCommit(buffer) {
  const magic = buffer.subarray(0, 8).toString('latin1')
  if (magic !== 'CSREND01') return { bytes: buffer, warnings: [] }
  const headerLength = buffer.readUInt32LE(8)
  const headerStart = 12
  const headerEnd = headerStart + headerLength
  let warnings = []
  try {
    const meta = JSON.parse(buffer.subarray(headerStart, headerEnd).toString('utf8'))
    // `client/api.ts:1338` 把数组**二次** `JSON.stringify` 成字符串（旧 query 通道的兼容形态），
    // 直接拿来 `warnings.length` 得到的是字符数 —— 这里按字符串解回真数组。
    const raw = meta.warnings ?? []
    warnings = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch { /* 信封头坏则忽略 */ }
  return { bytes: buffer.subarray(headerEnd), warnings }
}

async function main() {
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
  step('server:up', { port })

  ensureRenderHost({ url: `http://127.0.0.1:${port}/canvas-studio/render-host` })
  await waitFor('render host idle', 60000, () => jobDispatchable)
  step('host:idle')

  const run = await loadLib('remotion/render-job.js')
  const started = Date.now()
  run.runRenderJob({ ...job })
  await waitFor('commit bytes', 600000, () => committedBytes)
  const elapsed = Date.now() - started
  const { bytes, warnings } = unwrapCommit(committedBytes)
  writeFileSync(join(outDir, `${stem}.mp4`), bytes)
  step('render:done', { bytes: bytes.length, ms: elapsed, warnings: warnings.length })
  writeFileSync(join(outDir, `${stem}.warnings.json`), JSON.stringify(warnings, null, 2))
  writeFileSync(join(outDir, `${stem}.report.json`), JSON.stringify({
    ok: true,
    variant: stem,
    bytes: bytes.length,
    renderMs: elapsed,
    msPerFrame: Math.round(elapsed / frames),
    tracks: manifest.tracks.length,
    validateOk: validation.ok,
    warningCount: warnings.length,
    warnings,
  }, null, 2))
  try { run.cancelRenderJob(job.jobId, { reason: 'probe done: bytes received' }) } catch { /* 已结算则忽略 */ }
  app.exit(0)
}

app.whenReady().then(() => main()).catch((error) => {
  step('probe:error', { message: error.message })
  writeFileSync(join(outDir, `${stem}.report.json`), JSON.stringify({ ok: false, error: error.message }, null, 2))
  app.exit(1)
})
