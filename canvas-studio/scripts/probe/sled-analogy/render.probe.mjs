#!/usr/bin/env node
/**
 * 雪橇双面板复刻 · 渲染探针（精简自 render-host-e2e.probe.mjs 阶段 1+2）。
 *
 * 真实隐藏窗口 + 真实 render-host bundle + 真实 runRenderJob：
 * gen-manifest.mjs 产出的 manifest → draft 工单 → commit 字节落盘 mp4。
 *
 * 运行（canvas-studio 目录下）：
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron scripts/probe/sled-analogy/render.probe.mjs
 * 产物：/tmp/cs-sled-analogy/out.mp4 + report.json
 */
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { app } from 'electron'

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = join(here, '..', '..', '..')
const outDir = '/tmp/cs-sled-analogy'
mkdirSync(outDir, { recursive: true })
const step = (tag, extra) => console.log(`${new Date().toISOString()} ${tag}${extra === undefined ? '' : ' ' + JSON.stringify(extra)}`)

const loadLib = (rel) => import(pathToFileURL(join(packageRoot, 'lib', rel)).href)
const { ensureRenderHost } = await loadLib('render-host/window.js')
const { renderHostHtml } = await loadLib('render-host/page.js')
const { recordRenderHostReport, resetRenderHostReport } = await loadLib('render-host/status.js')
const { cancelRenderJob } = await loadLib('remotion/render-job.js')
const renderHostBundle = readFileSync(join(packageRoot, 'lib', 'render-host.js'))

// 生成器产出的 manifest + 产品出厂自检
const { buildManifest, stats } = await import(pathToFileURL(join(here, 'gen-manifest.mjs')).href)
const manifest = buildManifest()
let validation = { ok: null, problems: [] }
try {
  const { validateManifest } = await loadLib('remotion/manifest.js')
  validation = validateManifest(manifest)
} catch (error) {
  validation = { ok: null, problems: [`validateManifest import failed: ${error.message}`] }
}
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 1))
writeFileSync(join(outDir, 'validation.json'), JSON.stringify(validation, null, 1))
step('manifest', { ...stats(manifest), validated: validation.ok, problems: validation.problems?.slice(0, 10) })

let jobDispatchable = false
let committedBytes = null
let cancelledReason = null
const commitWaiters = []

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const chunks = []
  req.on('data', (c) => { chunks.push(c) })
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
      for (const w of commitWaiters.splice(0)) w()
      return
    }
    if (req.method === 'POST' && url.pathname === '/canvas-studio/remotion/cancel') {
      try { cancelledReason = JSON.parse(body.toString('utf8') || '{}').reason ?? 'unknown' } catch { cancelledReason = 'parse-error' }
      json(200, { ok: true })
      for (const w of commitWaiters.splice(0)) w()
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

const job = {
  jobId: 'rj-sled-analogy-0001',
  projectId: 'proj-sled-analogy',
  manifest,
  fps: 30,
  quality: 'draft',
  realDurations: {},
  sampleFrames: [0, 68, 135, 203, 270, 338, 405, 473, 539],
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
  await waitFor('commit bytes', 300000, () => committedBytes)
  const elapsed = Date.now() - started
  writeFileSync(join(outDir, 'out.mp4'), committedBytes)
  step('render:done', { bytes: committedBytes.length, ms: elapsed })
  writeFileSync(join(outDir, 'report.json'), JSON.stringify({
    ok: true, bytes: committedBytes.length, renderMs: elapsed,
    manifest: stats(manifest), validation: { ok: validation.ok, problemCount: validation.problems?.length ?? 0 },
  }, null, 2))
  if (validation.ok === false) step('WARN:validate-failed', { count: validation.problems?.length })
  try { run.cancelRenderJob(job.jobId, { reason: 'probe done: bytes received' }) } catch { /* 已结算则忽略 */ }
  app.exit(0)
}

app.whenReady().then(() => main()).catch((error) => {
  step('probe:error', { message: error.message })
  writeFileSync(join(outDir, 'report.json'), JSON.stringify({ ok: false, error: error.message }, null, 2))
  app.exit(1)
})
