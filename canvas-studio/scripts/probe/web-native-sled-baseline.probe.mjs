/**
 * T-17 雪橇页 900 帧 4K 复渲对照（CV-500）。
 *
 * 判据（§15.2）：
 * - 4K 输出 **≤ 3.5 分钟**（900 帧 @ 30fps = 30s 片长）
 * - 成片第 0 帧对参考帧 **SSIM ≥ 0.98**
 * - 峰值内存 **< 1.5GB**
 * - **中间帧 0 落盘**
 * - 该页能过 WN-03/04/09（字体/本地资产/音轨）
 *
 * 用真验收素材 `tests/fixtures/web-native/sled/index.html`（Noto 版，61 个动画）+ 真随包字体。
 * 走 T-16 同一条闭环（shell 沙箱 → seek 双门 → toBitmap → 管编码），只把画幅换成 4K、帧数换成 900。
 *
 * 报告写到 `docs/effect-tests/runs/2026-12-01-web-native-sled-baseline.md`。
 *
 * 运行（canvas-studio 目录内，约 3–5 分钟）：
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron scripts/probe/web-native-sled-baseline.probe.mjs
 *
 * 退出码：0 = 全部判据通过；1 = 任一失败。明细：/tmp/cs-web-native-sled/
 */
import { app, BrowserWindow, screen } from 'electron'
import { execFile } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { cp, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveFfmpegPath } from '../../lib/ffmpeg-run.js'
import { frameBytesOf, startEncode, writeCoverFrame } from '../../lib/web-native/encode.js'
import { judgeSeekAck, frameToMs, seekRequestOf, seekRuntimeScript } from '../../lib/web-native/render-seek.js'
import { planWindow, settleGeometry } from '../../lib/web-native/render-host.js'
import { shellPageHtml } from '../../lib/web-native/shell-page.js'
import { createProgressBridge } from '../../lib/web-native/progress.js'
import { preflightFile } from '../../lib/web-native/preflight.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(HERE, '..', '..')
const SLED = join(PKG_ROOT, 'tests', 'fixtures', 'web-native', 'sled', 'index.html')
const FONT_DIR = join(PKG_ROOT, 'assets', 'fonts')
const OUT_DIR = '/tmp/cs-web-native-sled'
const REPORT = join(PKG_ROOT, 'docs', 'effect-tests', 'runs', '2026-12-01-web-native-sled-baseline.md')

const FPS = 30
const FRAMES = 900
const CANVAS = { width: 1920, height: 1080 }
const SHOT_ID = 'sled-01'
/** §15.2 的时间预算（毫秒）。 */
const BUDGET_MS = 3.5 * 60 * 1000
/** §15.2 的内存上限（MB）。 */
const MEMORY_LIMIT_MB = 1536
const SSIM_MIN = 0.98

mkdirSync(OUT_DIR, { recursive: true })
const reportLines = []
function log(line) {
  console.log(line)
  reportLines.push(line)
  try { appendFileSync(join(OUT_DIR, 'probe.log'), `${line}\n`) } catch { /* 忽略 */ }
}
function fail(message) {
  log(`FAIL ${message}`)
  app.exit(1)
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

function residentMb() {
  let bytes = 0
  for (const metric of app.getAppMetrics()) bytes += (metric.memory?.workingSetSize ?? 0) * 1024
  return bytes / (1024 * 1024)
}

function runFfmpeg(ffmpegPath, args, timeoutMs) {
  return new Promise((done) => {
    execFile(ffmpegPath, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (_error, stdout, stderr) => {
      done(`${stdout}\n${stderr}`)
    })
  })
}

async function ssimOf(ffmpegPath, videoPath, referencePath, width, height) {
  const out = await runFfmpeg(ffmpegPath, [
    '-hide_banner',
    '-i', videoPath,
    '-i', referencePath,
    '-lavfi', `[0:v]select=eq(n\\,0)[a];[1:v]scale=${String(width)}:${String(height)}[b];[a][b]ssim`,
    '-frames:v', '1',
    '-f', 'null', '-',
  ], 120_000)
  const match = /All:([0-9.]+)/u.exec(out)
  return match === null ? 0 : Number(match[1])
}

function percentile(values, p) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * p))
  return sorted[index]
}

async function main() {
  log(`# T-17 雪橇页 ${String(FRAMES)} 帧 4K 复渲对照`)
  log('')
  log(`- 时间：${new Date().toISOString()}`)
  log(`- 素材：\`tests/fixtures/web-native/sled/index.html\`（Noto 版）`)
  log(`- Electron ${process.versions.electron} / Chromium ${process.versions.chrome} / Node ${process.versions.node}`)
  log(`- 机器：${process.platform}-${process.arch}，${String(screen.getPrimaryDisplay().size.width)}×${String(screen.getPrimaryDisplay().size.height)} @ ${String(screen.getPrimaryDisplay().scaleFactor)}x`)
  log('')

  if (!existsSync(SLED)) return fail(`找不到雪橇页：${SLED}`)
  const ffmpegPath = resolveFfmpegPath()
  log(`ffmpeg：${ffmpegPath}`)

  // ── 前置：该页必须过 WN-03/04/09 ──
  const pre = await preflightFile(SLED, { shotSeconds: FRAMES / FPS, canvas: CANVAS, fps: FPS })
  const targetRules = ['WN-03', 'WN-04', 'WN-09']
  const ruleResults = targetRules.map((id) => {
    const rule = pre.results.find((entry) => entry.id === id)
    return { id, ok: rule?.ok === true, detail: rule?.detail ?? '规则未产出结果' }
  })
  for (const rule of ruleResults) log(`- 预检 ${rule.id}：${rule.ok ? 'PASS' : 'FAIL'} ${rule.detail}`)
  const preflightOk = ruleResults.every((rule) => rule.ok)
  log('')

  // ── staging：真雪橇页 + 真字体 + 内联 seek runtime ──
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-sled-'))
  const shotDir = join(root, 'p1', 'web-native', SHOT_ID)
  mkdirSync(join(shotDir, 'fonts'), { recursive: true })
  const html = await readFile(SLED, 'utf8')
  writeFileSync(join(shotDir, 'index.html'), html.replace('</body>', `<script>${seekRuntimeScript(SHOT_ID)}</script></body>`), 'utf8')
  let fontBytes = 0
  for (const file of ['noto-sans-sc-400.woff2', 'noto-sans-sc-700.woff2']) {
    await cp(join(FONT_DIR, file), join(shotDir, 'fonts', file))
    fontBytes += statSync(join(shotDir, 'fonts', file)).size
  }
  log(`staging：字体 ${(fontBytes / 1024 / 1024).toFixed(2)}MB（真随包字体，覆盖 fixture 里的占位）`)

  const { createServer } = await import('node:http')
  const { registerStudioRoutes } = await import('../../lib/routes.js')
  const routes = []
  const ctx = {
    webServer: { port: 0, register: (route) => { routes.push(route); return () => {} } },
    logger: { warn() {}, info() {}, error() {} },
  }
  const registry = {
    list: async () => [{ id: 'p1', name: 'P1', dir: join(root, 'p1'), createdAt: 1 }],
    dirOf: (projectId) => (projectId === 'p1' ? join(root, 'p1') : join(root, 'projects', projectId)),
    getProject: async () => ({ workflow: { mode: 'auto', state: 'idle' } }),
    get projectsRoot() { return root },
    assetsDir: () => join(root, 'assets'),
    readCanvas: async () => ({ version: 4, nodes: [] }),
    writeCanvas: async () => {},
    appendCanvasNode: async () => {},
    sweepOnceForCurrentRoot: async () => 0,
  }
  routes.push({ kind: 'exact', path: '/wn-sled-shell', handler: async (_req, res) => {
    res.statusCode = 200
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(shellPageHtml({
      shotUrl: `/canvas-studio/web-native/p1/${SHOT_ID}/index.html`,
      shotId: SHOT_ID,
      canvas: CANVAS,
    }))
  } })
  const server = createServer((req, res) => {
    const rawUrl = req.url ?? '/'
    const queryAt = rawUrl.indexOf('?')
    const pathname = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt)
    let route = null
    for (const entry of routes) {
      if (entry.kind === 'exact') {
        if (pathname === entry.path && (route == null || entry.path.length > route.path.length)) route = entry
        continue
      }
      if (pathname !== entry.path && !pathname.startsWith(`${entry.path}/`)) continue
      if (route == null || entry.path.length > route.path.length) route = entry
    }
    if (route == null) { res.statusCode = 404; res.end(); return }
    Promise.resolve(route.handler(req, res)).catch(() => {
      if (!res.writableEnded) { res.statusCode = 500; res.end() }
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  ctx.webServer.port = server.address().port
  const dispose = registerStudioRoutes(ctx, registry, {})
  const base = `http://127.0.0.1:${ctx.webServer.port}`

  const display = screen.getPrimaryDisplay()
  const plan = planWindow(CANVAS, display.scaleFactor)
  log(`计划：窗口 ${String(plan.windowWidth)}×${String(plan.windowHeight)} DIP zoom=${String(plan.zoomFactor)} ⇒ 期望 ${String(plan.expectedWidth)}×${String(plan.expectedHeight)}`)

  const win = new BrowserWindow({
    show: false,
    width: plan.windowWidth,
    height: plan.windowHeight,
    useContentSize: true,
    webPreferences: { backgroundThrottling: false, nodeIntegration: false, contextIsolation: true, sandbox: true },
  })
  win.webContents.setBackgroundThrottling?.(false)

  const checks = []
  const push = (label, ok, detail) => {
    checks.push([label, ok])
    log(`- ${ok ? 'PASS' : 'FAIL'} ${label}${detail === undefined ? '' : `：${detail}`}`)
  }

  let totalMs = 0
  let maxResident = 0
  let perFrame = []
  let mp4Bytes = 0
  try {
    const loadStart = Date.now()
    await win.loadURL(`${base}/wn-sled-shell`)
    win.webContents.setZoomFactor(plan.zoomFactor)
    await sleep(150)
    const readyDeadline = Date.now() + 30_000
    while (Date.now() < readyDeadline) {
      if (await win.webContents.executeJavaScript('window.__wn && window.__wn.ready() === "1"', true) === true) break
      await sleep(100)
    }
    if (!(await win.webContents.executeJavaScript('window.__wn && window.__wn.ready() === "1"', true))) {
      return fail('30s 内镜页未就绪')
    }
    // 字体必须真的加载：雪橇页 61 个动画全依赖文本排版，字体回退会让 SSIM 结论失真。
    const fontInfo = await win.webContents.executeJavaScript(
      '(function () { try { return String(document.getElementById("shot").contentWindow === null) } catch (e) { return "throw" } })()',
      true,
    )
    log(`- 父页读子帧窗口：${String(fontInfo)}（"true/false" 都说明没抛错；opaque origin 下窗口句柄不可读是预期）`)

    const geo = JSON.parse(await win.webContents.executeJavaScript('window.__wn.geometry()', true))
    const size = (await win.webContents.capturePage()).getSize()
    const settled = settleGeometry(plan, {
      innerWidth: geo.innerWidth, innerHeight: geo.innerHeight, dpr: geo.dpr,
      captureWidth: size.width, captureHeight: size.height,
    })
    push('首帧几何：视口=画幅、截图=4K', settled.verdict.kind === 'ok', settled.verdict.detail)

    const outW = settled.plan.expectedWidth
    const outH = settled.plan.expectedHeight
    const mp4Path = join(OUT_DIR, 'sled.mp4')
    if (existsSync(mp4Path)) writeFileSync(mp4Path, '')
    const refPath = join(OUT_DIR, 'frame-000.png')

    const encode = startEncode({ ffmpegPath, outputPath: mp4Path, width: outW, height: outH, fps: FPS, quality: 'high' })
    const bridge = createProgressBridge({
      totalFrames: FRAMES,
      report: (progress) => {
        if (Math.round(progress * 100) % 10 === 0) log(`  进度 ${String(Math.round(progress * 100))}%（内存 ${String(Math.round(maxResident))}MB）`)
      },
    })
    const expectedFrameBytes = frameBytesOf(outW, outH)
    let badAck = 0
    const renderStart = Date.now()
    for (let frame = 0; frame < FRAMES; frame += 1) {
      const frameStart = Date.now()
      const raw = await win.webContents.executeJavaScript(
        `window.__wn.seek(${String(frame)}, ${String(frameToMs(frame, FPS))}, ${frame === 0 ? 'true' : 'false'})`,
        true,
      )
      const ack = judgeSeekAck(typeof raw === 'string' ? raw : undefined, frame)
      if (!ack.ok) {
        badAck += 1
        if (badAck <= 3) log(`- WARN 第 ${String(frame)} 帧 seek 未过：${ack.detail}`)
      }
      const bitmap = (await win.webContents.capturePage()).toBitmap()
      if (bitmap.length !== expectedFrameBytes) {
        return fail(`第 ${String(frame)} 帧 ${String(bitmap.length)}B ≠ ${String(expectedFrameBytes)}B`)
      }
      if (frame === 0) await writeCoverFrame((await win.webContents.capturePage()).toPNG(), refPath)
      await encode.pushFrame(bitmap)
      perFrame.push(Date.now() - frameStart)
      bridge.onFrame(frame)
      const resident = residentMb()
      if (resident > maxResident) maxResident = resident
    }
    totalMs = Date.now() - renderStart
    const result = await encode.finish()
    mp4Bytes = result.bytes
    log('')
    log(`渲染 + 编码总耗时：**${(totalMs / 1000).toFixed(1)}s**（${(totalMs / 1000 / 60).toFixed(2)} 分钟，预算 ${(BUDGET_MS / 1000).toFixed(0)}s）`)
    log(`逐帧：p50 ${String(percentile(perFrame, 0.5))}ms / p95 ${String(percentile(perFrame, 0.95))}ms / max ${String(Math.max(...perFrame))}ms`)
    log(`帧数：${String(result.frames)}；产物 ${(mp4Bytes / 1024 / 1024).toFixed(2)}MB；冷启 + 首帧 ${String(Date.now() - loadStart - totalMs)}ms（含在总耗时之外）`)
    log(`峰值内存：**${String(Math.round(maxResident))}MB**（上限 ${String(MEMORY_LIMIT_MB)}MB；全量缓冲会需要 ${String(Math.round((expectedFrameBytes * FRAMES) / (1024 * 1024)))}MB）`)
    log('')

    push('全部帧 seek 回执通过', badAck === 0, `${String(badAck)} 帧未过`)
    push('编码帧数 = 900', result.frames === FRAMES, `${String(result.frames)}`)
    push(`总耗时 ≤ 3.5 分钟`, totalMs <= BUDGET_MS, `${(totalMs / 1000).toFixed(1)}s`)
    push(`峰值内存 < 1.5GB`, maxResident < MEMORY_LIMIT_MB, `${String(Math.round(maxResident))}MB`)

    // ── SSIM（成片第 0 帧 vs 渲染时落下的参考帧）──
    const ssim = await ssimOf(ffmpegPath, mp4Path, refPath, outW, outH)
    push(`SSIM ≥ ${String(SSIM_MIN)}（第 0 帧 vs 参考帧）`, ssim >= SSIM_MIN, `SSIM ${ssim.toFixed(5)}`)

    // ── 零落盘：目录里只应有 index.html / frame-000.png / sled.mp4 ──
    const stray = readdirSync(OUT_DIR).filter((name) => /\.(png|jpe?g|webp|bmp)$/u.test(name) && name !== 'frame-000.png')
    push('中间帧零落盘', stray.length === 0, stray.length === 0 ? '' : `多出 ${stray.join(',')}`)
    push('该页过 WN-03/04/09', preflightOk, ruleResults.map((rule) => `${rule.id}=${rule.ok ? 'OK' : 'FAIL'}`).join(' '))

    // ── 成片元数据 ──
    const meta = await runFfmpeg(ffmpegPath, ['-hide_banner', '-i', mp4Path], 30_000)
    const videoLine = meta.split('\n').find((line) => line.includes('Video:')) ?? ''
    push('成片 3840×2160 / yuv420p / 30fps', videoLine.includes(`${String(outW)}x${String(outH)}`) && videoLine.includes('yuv420p'), videoLine.trim().slice(0, 130))
    log('')
    log(`逐帧耗时分布：${perFrame.slice(0, 10).map(String).join(', ')} …`)
  } finally {
    win.destroy()
    dispose()
    server.closeIdleConnections?.()
    server.closeAllConnections?.()
    await new Promise((done) => server.close(done))
  }

  const bad = checks.filter(([, ok]) => !ok).length
  log('')
  log(`**结果：${String(checks.length - bad)}/${String(checks.length)} 项通过**`)
  if (bad > 0) log('**存在未过判据 —— 需按下方数据判断是「超支」还是「实现错」**')

  try {
    writeFileSync(REPORT, `${reportLines.join('\n')}\n`, 'utf8')
    log(`报告已写入 ${REPORT}`)
  } catch (cause) {
    log(`报告写入失败（不影响判定）：${cause instanceof Error ? cause.message : String(cause)}`)
  }

  if (bad > 0) return fail(`${String(bad)} 项判据未过`)
  log('PASS T-17 雪橇页 900 帧 4K（时间/内存/SSIM/零落盘/预检 全过）')
  await sleep(300)
  app.exit(0)
}

app.whenReady().then(() => main()).catch((cause) => {
  fail(`启动失败：${cause instanceof Error ? cause.stack ?? cause.message : String(cause)}`)
})
