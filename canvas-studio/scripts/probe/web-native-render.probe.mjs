/**
 * T-16 端到端回归探针（CV-500）：网页 CSS 动画 → 逐帧渲染 → 编码成 mp4。
 *
 * 这是把 T-10/T-12/T-13/T-14 四块拼起来的**最小闭环**，与立项版（`toPNG` + 全量缓冲 +
 * 顶层 `loadFile` 用户 HTML）的区别正是这几条硬约束：
 *
 * | 维度 | 立项版 | 本版 |
 * |---|---|---|
 * | 用户 HTML 位置 | 顶层 `loadFile`（同源，能反打写接口） | `shellPageHtml` + `sandbox="allow-scripts"` iframe（H2） |
 * | 截图 | `toPNG()`（4K 单帧 297ms） | `toBitmap()` 直喂 BGRA（H5，4K 单帧 82ms） |
 * | 帧缓冲 | 全量数组（900 帧 4K ⇒ 4.5–7GB） | `startEncode` 管道 + drain 背压（H4，内存与帧数无关） |
 * | seek | 直接 `currentTime=…`（无回执校验） | postMessage 协议 + ack 回读 + 两拍 rAF（T-10） |
 * | 进度 | 无 | `createProgressBridge` 按帧号上报 + 停滞判死（T-14） |
 * | 收尾 | `rmSync`（删除闸会打断） | 不自动清理（M-05/M-12） |
 *
 * headless-safe：隐藏窗口、显式 `app.exit`，不弹窗、不依赖显示状态。
 *
 * 运行（canvas-studio 目录内）：
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron scripts/probe/web-native-render.probe.mjs
 *
 * 退出码：0 = 全部判据通过；1 = 任一失败。明细：/tmp/cs-web-native-e2e/
 */
import { app, BrowserWindow, screen } from 'electron'
import { execFile } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { resolveFfmpegPath, runFfmpegPipe } from '../../lib/ffmpeg-run.js'
import { frameBytesOf, startEncode, writeCoverFrame } from '../../lib/web-native/encode.js'
import { judgeSeekAck, frameToMs, seekRequestOf } from '../../lib/web-native/render-seek.js'
import { planWindow, settleGeometry } from '../../lib/web-native/render-host.js'
import { shellPageHtml } from '../../lib/web-native/shell-page.js'
import { createProgressBridge } from '../../lib/web-native/progress.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(HERE, '..', '..')
const OUT_DIR = '/tmp/cs-web-native-e2e'
const execFileAsync = promisify(execFile)

const FPS = 30
const FRAMES = 90                 // 3s：够验背压与帧序，又不会让回归变慢
const CANVAS = { width: 1280, height: 720 }
const SHOT_ID = 'e2e-01'

mkdirSync(OUT_DIR, { recursive: true })
function log(line) {
  console.log(line)
  try { appendFileSync(join(OUT_DIR, 'probe.log'), `${line}\n`) } catch { /* 日志失败不影响判定 */ }
}
function fail(message) {
  log(`FAIL ${message}`)
  app.exit(1)
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** 测试页：纯 CSS 动画，无 JS 驱动、无外链、无音轨（对应 WN-01/02/09 的合规形态）。 */
function testPageHtml() {
  return '<!DOCTYPE html>\n'
    + '<html lang="zh-CN"><head><meta charset="UTF-8"><style>\n'
    + '  html, body { margin: 0; width: ' + String(CANVAS.width) + 'px; height: ' + String(CANVAS.height)
    + 'px; overflow: hidden; background: #0d1b2a; }\n'
    + '  .box { position: absolute; width: 120px; height: 120px; border-radius: 16px; top: 300px;'
    + ' background: #e9c46a; animation: slide 3s linear infinite; }\n'
    + '  .ring { position: absolute; width: 90px; height: 90px; border: 8px solid #2a9d8f;'
    + ' border-radius: 50%; top: 140px; left: 560px; animation: spin 3s linear infinite; }\n'
    + '  .bar { position: absolute; bottom: 40px; left: 40px; width: 600px; height: 24px;'
    + ' background: #1b263b; border-radius: 12px; overflow: hidden; }\n'
    + '  .bar > i { display: block; height: 100%; width: 0; background: #4cc9f0;'
    + ' animation: grow 3s linear forwards; }\n'
    + '  @keyframes slide { from { left: -120px } to { left: ' + String(CANVAS.width) + 'px } }\n'
    + '  @keyframes spin { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }\n'
    + '  @keyframes grow { from { width: 0 } to { width: 100% } }\n'
    + '</style></head><body>\n'
    + '  <div class="box"></div><div class="ring"></div><div class="bar"><i></i></div>\n'
    + '</body></html>\n'
}

/** 所有 Electron 进程的常驻内存之和（MB）——「内存与帧数无关」这个判据的唯一来源。 */
function residentMb() {
  let bytes = 0
  for (const metric of app.getAppMetrics()) {
    bytes += (metric.memory?.workingSetSize ?? 0) * 1024
  }
  return bytes / (1024 * 1024)
}

async function main() {
  log(`=== T-16 端到端 ===`)
  log(`Electron ${process.versions.electron}（Chromium ${process.versions.chrome}）· 画幅 ${String(CANVAS.width)}×${String(CANVAS.height)} · ${String(FRAMES)} 帧 @ ${String(FPS)}fps`)

  const ffmpegPath = resolveFfmpegPath()
  if (!existsSync(ffmpegPath)) return fail(`ffmpeg 不存在：${ffmpegPath}`)
  log(`ffmpeg：${ffmpegPath}`)

  const root = await mkdtemp(join(tmpdir(), 'cs-wn-e2e-'))
  const shotDir = join(root, 'p1', 'web-native', SHOT_ID)
  mkdirSync(shotDir, { recursive: true })
  const pageHtml = testPageHtml()
  // seek runtime 由 T-10 生成并内联（§6.6 第 6 条：沙箱下不能外链）。
  const withRuntime = pageHtml.replace('</body>', `<script>${(await import('../../lib/web-native/render-seek.js')).seekRuntimeScript(SHOT_ID)}</script></body>`)
  writeFileSync(join(shotDir, 'index.html'), withRuntime, 'utf8')

  const display = screen.getPrimaryDisplay()
  const plan = planWindow(CANVAS, display.scaleFactor)
  log(`计划：窗口 ${String(plan.windowWidth)}×${String(plan.windowHeight)} DIP zoom=${String(plan.zoomFactor)}`
    + ` ⇒ 期望 ${String(plan.expectedWidth)}×${String(plan.expectedHeight)}`)

  const shell = shellPageHtml({
    shotUrl: `/canvas-studio/web-native/p1/${SHOT_ID}/index.html`,
    shotId: SHOT_ID,
    canvas: CANVAS,
  })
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
  routes.push({ kind: 'exact', path: '/wn-e2e-shell', handler: async (_req, res) => {
    res.statusCode = 200
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(shell)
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

  const win = new BrowserWindow({
    show: false,                       // H1：不弹窗（headless-safe）
    width: plan.windowWidth,
    height: plan.windowHeight,
    useContentSize: true,
    webPreferences: { backgroundThrottling: false, nodeIntegration: false, contextIsolation: true, sandbox: true },
  })
  win.webContents.setBackgroundThrottling?.(false)

  const checks = []
  const push = (label, ok, detail) => {
    checks.push([label, ok])
    log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail === undefined ? '' : `：${detail}`}`)
  }

  try {
    await win.loadURL(`${base}/wn-e2e-shell`)
    // H3：zoom 必须在 load 之后设（load 前被导航重置，M-10）。
    win.webContents.setZoomFactor(plan.zoomFactor)
    await sleep(150)

    const readyDeadline = Date.now() + 25_000
    while (Date.now() < readyDeadline) {
      const ready = await win.webContents.executeJavaScript('window.__wn && window.__wn.ready() === "1"', true)
      if (ready === true) break
      await sleep(100)
    }
    if (!(await win.webContents.executeJavaScript('window.__wn && window.__wn.ready() === "1"', true))) {
      return fail('25s 内镜页未就绪（runtime 未内联 / iframe 未加载 / 桥未上线）')
    }

    // ── 首帧几何断言（H3） ──
    const geo = JSON.parse(await win.webContents.executeJavaScript('window.__wn.geometry()', true))
    const size = (await win.webContents.capturePage()).getSize()
    const settled = settleGeometry(plan, {
      innerWidth: geo.innerWidth, innerHeight: geo.innerHeight, dpr: geo.dpr,
      captureWidth: size.width, captureHeight: size.height,
    })
    push('首帧几何：视口=画幅、截图=期望', settled.verdict.kind === 'ok', settled.verdict.detail)
    if (settled.plan.degraded === '1x') log(`NOTE 已降级 1x：${String(settled.plan.degradeReason)}`)

    const outW = settled.plan.expectedWidth
    const outH = settled.plan.expectedHeight
    const mp4Path = join(OUT_DIR, 'e2e.mp4')
    if (existsSync(mp4Path)) writeFileSync(mp4Path, '')  // 清空旧产物，避免 verifier 读到上一轮

    // ── 编码会话（H4 背压 + H5 BGRA 直喂） ──
    const encode = startEncode({ ffmpegPath, outputPath: mp4Path, width: outW, height: outH, fps: FPS, quality: 'high' })
    const bridge = createProgressBridge({ totalFrames: FRAMES, report: () => {} })
    const expectedFrameBytes = frameBytesOf(outW, outH)

    let maxResident = 0
    let badAck = 0
    const sampleFrames = new Set([0, 30, 60, 89])
    const samples = []
    const seekStart = Date.now()
    for (let frame = 0; frame < FRAMES; frame += 1) {
      const request = seekRequestOf(SHOT_ID, frame, FPS, frame === 0)
      const raw = await win.webContents.executeJavaScript(
        `window.__wn.seek(${String(request.frame)}, ${String(frameToMs(frame, FPS))}, ${frame === 0 ? 'true' : 'false'})`,
        true,
      )
      const ack = judgeSeekAck(typeof raw === 'string' ? raw : undefined, frame)
      if (!ack.ok) {
        badAck += 1
        if (badAck <= 3) log(`WARN 第 ${String(frame)} 帧 seek 未过：${ack.detail}`)
      }
      const bitmap = (await win.webContents.capturePage()).toBitmap()
      if (bitmap.length !== expectedFrameBytes) {
        return fail(`第 ${String(frame)} 帧尺寸 ${String(bitmap.length)}B 不等于 ${String(expectedFrameBytes)}B（${String(outW)}×${String(outH)}×4）`)
      }
      if (frame === 0) {
        // H5 的唯一例外：封面用 toPNG（一次），逐帧一律 BGRA 直喂。
        await writeCoverFrame((await win.webContents.capturePage()).toPNG(), join(OUT_DIR, 'cover.png'))
      }
      await encode.pushFrame(bitmap)   // 背压在这里：管道满则等到 drain
      bridge.onFrame(frame)
      const resident = residentMb()
      if (resident > maxResident) maxResident = resident
      if (sampleFrames.has(frame)) samples.push({ frame, resident: Math.round(resident) })
    }
    const seekMs = Date.now() - seekStart
    const result = await encode.finish()

    push('全部帧 seek 回执通过（帧号 + drift）', badAck === 0, `${String(badAck)} 帧未过`)
    push('编码帧数 = 请求帧数', result.frames === FRAMES, `${String(result.frames)} vs ${String(FRAMES)}`)
    log(`逐帧（seek+capture+feed）${String(seekMs)}ms，${(seekMs / FRAMES).toFixed(1)}ms/帧`)
    log(`内存采样（MB）：${samples.map((s) => `${String(s.frame)}帧=${String(s.resident)}`).join('  ')}；峰值 ${String(Math.round(maxResident))}MB`)

    // ── 成片校验 ──
    // `ffmpeg -i` 没有输出文件必然非零退出，但流信息在 **stderr** 里 ——
    // 用 promisify 会在 reject 时把 stderr 一起丢掉（实测拿到空串，时长判成 0.00s）。
    const probeOut = await new Promise((done) => {
      execFile(ffmpegPath, ['-hide_banner', '-i', mp4Path], { timeout: 20_000 }, (_error, stdout, stderr) => {
        done(`${stdout}\n${stderr}`)
      })
    })
    const duration = /Duration:\s*(\d+):(\d{2}):(\d{2})\.(\d+)/u.exec(probeOut)
    const seconds = duration === null
      ? 0
      : Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) + Number(`0.${duration[4]}`)
    push('成片时长 = 帧数 / 帧率（±0.1s）', Math.abs(seconds - FRAMES / FPS) < 0.1, `${seconds.toFixed(2)}s vs ${(FRAMES / FPS).toFixed(2)}s`)
    const videoLine = probeOut.split('\n').find((line) => line.includes('Video:')) ?? ''
    push('成片分辨率 = 期望（2x 直出）', videoLine.includes(`${String(outW)}x${String(outH)}`), videoLine.trim().slice(0, 120))
    push('成片像素格式 yuv420p（兼容性底线）', videoLine.includes('yuv420p'), videoLine.includes('yuv420p') ? '' : videoLine.trim().slice(0, 120))

    // ── 零中间帧落盘：目录里只能有 index.html、cover.png、e2e.mp4 ──
    const strayFrames = readdirSync(OUT_DIR).filter((name) => /\.(png|jpe?g|webp|bmp)$/u.test(name) && name !== 'cover.png')
    push('中间帧零落盘（只留封面 + 成片）', strayFrames.length === 0, strayFrames.length === 0 ? '' : `多出 ${strayFrames.join(',')}`)
    const mp4Bytes = statSync(mp4Path).size
    log(`产物：${mp4Path}（${(mp4Bytes / 1024 / 1024).toFixed(2)}MB）+ cover.png`)

    // ── 内存与帧数无关（H4 背压的直接证据）──
    // 全量缓冲的话 90 帧 2560×1440 就是 90 × 14.7MB ≈ 1.3GB；管道化后应远低于此。
    const bufferedMb = (expectedFrameBytes * FRAMES) / (1024 * 1024)
    push(`峰值内存远低于全量缓冲（${String(Math.round(bufferedMb))}MB）`, maxResident < bufferedMb / 2,
      `峰值 ${String(Math.round(maxResident))}MB`)
  } finally {
    win.destroy()
    dispose()
    server.closeIdleConnections?.()
    server.closeAllConnections?.()
    await new Promise((done) => server.close(done))
    log(`staging 留在 ${root}（不自动清理，避免删除闸打断收尾）`)
  }

  const bad = checks.filter(([, ok]) => !ok).length
  log(`--- T-16 结果：${String(checks.length - bad)}/${String(checks.length)} 项通过 ---`)
  if (bad > 0) return fail(`${String(bad)} 项判据未过`)
  log('PASS T-16 端到端（shell 沙箱 + seek 双门 + BGRA 直喂 + 背压 + 零中间落盘）')
  await sleep(200)
  app.exit(0)
}

app.whenReady().then(() => main()).catch((cause) => {
  fail(`启动失败：${cause instanceof Error ? cause.stack ?? cause.message : String(cause)}`)
})
