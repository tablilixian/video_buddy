/**
 * T-13 真机探针（CV-500）：沙箱宿主 H1/H2/H3 + 1x 屏降级口径。
 *
 * 验的是**决策 G 那条未验的路**：1x 屏上建一个 `2×画幅` 的隐藏窗口 + `zoomFactor:2`，
 * 能否让 `innerWidth` 仍等于画幅、`capturePage()` 仍拿到 2×画幅。两种结果都算过：
 * 成立 ⇒ 归一 A 档；不成立 ⇒ 落 C 档并显式标 `degraded:'1x'`。**静默 1x 才是失败。**
 *
 * 真材实料：真 Electron 内核 + 真隐藏窗口（H1）+ 真 `shellPageHtml()` 产物 + 真
 * `sandbox="allow-scripts"` iframe（H2）+ 真 S1 放行路由 + 真雪橇页素材 + 真 seek 桥。
 *
 * 两次运行（2x 屏与 1x 屏各一次，`--force-device-scale-factor` 只能启动前生效）：
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron scripts/probe/web-native-host.probe.mjs
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron scripts/probe/web-native-host.probe.mjs --mode=1x
 *
 * 退出码：0 = 全部判据通过；1 = 任一失败。明细：/tmp/cs-web-native-host/
 */
import { app, BrowserWindow, screen } from 'electron'
import { createServer } from 'node:http'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { appendFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerStudioRoutes } from '../../lib/routes.js'
import { seekRuntimeScript } from '../../lib/web-native/render-seek.js'
import { planWindow, settleGeometry, isEvenSize, degradeTo1x } from '../../lib/web-native/render-host.js'
import { shellPageHtml } from '../../lib/web-native/shell-page.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(HERE, '..', '..')
const SLED = join(PKG_ROOT, 'tests', 'fixtures', 'web-native', 'sled', 'index.html')
const FONT_DIR = join(PKG_ROOT, 'assets', 'fonts')
const OUT_DIR = '/tmp/cs-web-native-host'
const SHOT_ID = 'shot-01'
const CANVAS = { width: 1920, height: 1080 }

mkdirSync(OUT_DIR, { recursive: true })
function log(line) {
  console.log(line)
  try { appendFileSync(join(OUT_DIR, 'probe.log'), `${line}\n`) } catch { /* 日志失败不影响判定 */ }
}
function fail(message) {
  log(`FAIL ${message}`)
  app.exit(1)
}

// ── 1x 屏模拟 ──
// `app.commandLine.appendSwitch('force-device-scale-factor','1')` **无效**（实测仍报 2，M-10）：
// 这个开关必须在进程启动命令行上，Chromium 读它早于主进程脚本求值。所以 1x 模式要这么跑：
//   electron --force-device-scale-factor=1 scripts/probe/web-native-host.probe.mjs
// `--mode` 只作日志标签，真正的计划由 `display.scaleFactor` 决定（探针不假设自己跑在哪）。
const argv = process.argv.slice(2)
const MODE = argv.find((item) => item.startsWith('--mode='))?.slice('--mode='.length) ?? 'auto'

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** 给「可能永不 resolve」的页内求值套一层超时：挂住比失败更难查。 */
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label} 超时 ${String(ms)}ms`)), ms)
      timer.unref?.()
    }),
  ])
}

async function main() {
  log(`=== mode=${MODE} ===`)

  // ── staging：雪橇页 + 内联 seek runtime + 真随包字体 ──
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-host-'))
  const shotDir = join(root, 'p1', 'web-native', SHOT_ID)
  await mkdir(join(shotDir, 'fonts'), { recursive: true })
  const html = await readFile(SLED, 'utf8')
  const runtime = `<script>${seekRuntimeScript(SHOT_ID)}</script>`
  const patched = html.includes('</body>') ? html.replace('</body>', `${runtime}</body>`) : `${html}${runtime}`
  await writeFile(join(shotDir, 'index.html'), patched, 'utf8')
  for (const file of ['noto-sans-sc-400.woff2', 'noto-sans-sc-700.woff2']) {
    await cp(join(FONT_DIR, file), join(shotDir, 'fonts', file))
  }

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
  // shell 页由**生成器**产出（不手写），验的就是宿主真正会加载的那份 HTML。
  const shell = shellPageHtml({
    shotUrl: `/canvas-studio/web-native/p1/${SHOT_ID}/index.html`,
    shotId: SHOT_ID,
    canvas: CANVAS,
  })
  routes.push({
    kind: 'exact',
    path: '/wn-host-shell',
    handler: async (_req, res) => {
      res.statusCode = 200
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(shell)
    },
  })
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
  // 用**实际物理 DPR** 制定计划：1x 模式下 force-device-scale-factor 会把它压成 1。
  const workers = display.scaleFactor
  log(`显示器：${display.size.width}×${display.size.height} @ scaleFactor=${String(workers)}；workArea=${String(display.workArea.width)}×${String(display.workArea.height)}`)
  const plan = planWindow(CANVAS, workers)
  log(`计划：tier=${plan.tier} 窗口=${String(plan.windowWidth)}×${String(plan.windowHeight)} DIP zoom=${String(plan.zoomFactor)}`
    + ` 期望截图=${String(plan.expectedWidth)}×${String(plan.expectedHeight)} supersized=${String(plan.supersized)}`)

  const checks = []
  const push = (label, ok, detail) => {
    checks.push([label, ok])
    log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail === undefined ? '' : `：${detail}`}`)
  }

  const openWindow = async (windowPlan) => {
    const win = new BrowserWindow({
      // H1：隐藏窗口不是省电窗口，必须满帧跑 rAF。
      show: false,
      width: windowPlan.windowWidth,
      height: windowPlan.windowHeight,
      useContentSize: true,
      webPreferences: {
        backgroundThrottling: false,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    })
    win.webContents.setBackgroundThrottling?.(false)
    await win.loadURL(`${base}/wn-host-shell`)
    // H3：zoomFactor 是 origin 级持久化的，新窗口会继承上一次设置 ⇒ 每次显式设。
    // ⚠ **必须在 loadURL 之后设**：导航会把 origin 的 zoom 重置回继承值，
    // load 前设等于没设（实测 1x 模式下 innerWidth 拿到 3840 而非 1920，执行记录 M-10）。
    win.webContents.setZoomFactor(windowPlan.zoomFactor)
    await sleep(150)
    // 等镜页发 ready（通过 shell 桥转发）。
    const deadline = Date.now() + 25_000
    while (Date.now() < deadline) {
      const ready = await win.webContents.executeJavaScript('window.__wn && window.__wn.ready() === "1"', true)
      if (ready === true) break
      await sleep(100)
    }
    return win
  }

  const probeOf = async (win) => {
    const raw = await win.webContents.executeJavaScript('window.__wn.geometry()', true)
    const geo = JSON.parse(raw)
    const size = (await win.webContents.capturePage()).getSize()
    return {
      geo,
      probe: {
        innerWidth: geo.innerWidth,
        innerHeight: geo.innerHeight,
        dpr: geo.dpr,
        captureWidth: size.width,
        captureHeight: size.height,
      },
    }
  }

  let currentPlan = plan
  let win = await openWindow(currentPlan)
  try {
    const first = await probeOf(win)
    log(`首帧实测：innerWidth=${String(first.probe.innerWidth)} innerHeight=${String(first.probe.innerHeight)}`
      + ` dpr=${String(first.probe.dpr)} iframe=${String(first.geo.iframeWidth)}×${String(first.geo.iframeHeight)}`
      + ` capture=${String(first.probe.captureWidth)}×${String(first.probe.captureHeight)}`)
    log(`window.getContentSize()=${JSON.stringify(win.getContentSize())}（对比 DIP 计划 ${String(currentPlan.windowWidth)}×${String(currentPlan.windowHeight)}）`)

    // ① 几何：先判首轮，不成立再走降级（真重建窗口 + 真再量）。
    const firstVerdict = settleGeometry(currentPlan, first.probe)
    if (firstVerdict.verdict.kind === 'retry-1x') {
      log(`首轮需要降级：${firstVerdict.verdict.detail}`)
      const degraded = degradeTo1x(currentPlan, firstVerdict.verdict.detail)
      win.close()
      win = await openWindow(degraded)
      const second = await probeOf(win)
      currentPlan = degraded
      const settled = settleGeometry(plan, first.probe, second.probe)
      push('1x 屏降级路径：回执显式带 degraded', settled.plan.degraded === '1x', String(settled.plan.degradeReason))
      push('降级后几何对齐（视口=画幅、截图=画幅）', settled.verdict.kind === 'ok', settled.verdict.detail)
    } else {
      push('首帧几何：视口=画幅、截图=2×画幅且双偶数', firstVerdict.verdict.kind === 'ok', firstVerdict.verdict.detail)
    }

    // 页面自报的 dpr **包含 page zoom**（zoom=2 时 1x 屏也报 2），不能当物理 DPR 反推。
    // 自洽式：capture = innerWidth × dpr（CSS 视口 × 页面有效 DPR）。
    const selfConsistent = first.probe.captureWidth === first.probe.innerWidth * first.probe.dpr
    push('capture = innerWidth × dpr（缩放链路自洽）', selfConsistent,
      `${String(first.probe.captureWidth)} vs ${String(first.probe.innerWidth)}×${String(first.probe.dpr)}`)

    push('画幅双偶数（h264 yuv420p 要求）', isEvenSize(CANVAS))
    push('窗口 DIP 未被系统钳制', win.getContentSize()[0] === currentPlan.windowWidth && win.getContentSize()[1] === currentPlan.windowHeight,
      `实际 ${String(win.getContentSize()[0])}×${String(win.getContentSize()[1])} vs 计划 ${String(currentPlan.windowWidth)}×${String(currentPlan.windowHeight)}`)

    // ② seek 桥：通过 shell 页转发跑通一帧，证明宿主经 executeJavaScript → postMessage 的链路成立。
    const seekScript = 'window.__wn.seek(0, 0, true)'
    const rawAck = await win.webContents.executeJavaScript(seekScript, true)
    const ack = typeof rawAck === 'string' && rawAck.length > 0 ? JSON.parse(rawAck) : null
    push('shell 桥 seek 拿到 ack 且帧号正确', ack !== null && ack.ok === true && ack.frame === 0, JSON.stringify(ack))
    push('镜页确有动画被 pause+seek', ack !== null && typeof ack.animations === 'number' && ack.animations > 0,
      ack === null ? '无回执' : `${String(ack.animations)} 个动画`)

    // ③ H2 自证：父页读不到子帧 DOM（读得到就说明 sandbox 漏了 allow-same-origin）。
    // executeJavaScript 是 eval 语义：裸 `return` 是语法错（会让进程静默消失，实测踩过），
    // 必须包成 IIFE；再套一层超时，免得某个 Promise 永不 resolve 时整个探针挂住。
    const domLeak = await withTimeout(
      win.webContents.executeJavaScript(
        '(function () { try { var f = document.getElementById("shot"); var d = f.contentDocument;'
          + ' return d ? "len:" + d.body.childNodes.length : "null" }'
          + ' catch (e) { return "throw:" + (e && e.name) } })()',
        true,
      ),
      5000,
      'dom-leak',
    )
    push('父页读不到子帧 DOM（H2 opaque origin 生效）', domLeak === 'null' || String(domLeak).startsWith('throw'),
      `contentDocument=${String(domLeak)}`)

    log('STEP dom-check 完成')
    // ④ 同帧连截：几何对但截图不稳等于白对。
    const shotA = Buffer.from((await win.webContents.capturePage()).toBitmap())
    const shotB = Buffer.from((await win.webContents.capturePage()).toBitmap())
    push('同帧连截逐字节全等（几何稳定）', shotA.length === shotB.length && Buffer.compare(shotA, shotB) === 0,
      `${String(shotA.length)} vs ${String(shotB.length)}`)
  } finally {
    win.close()
    dispose()
    server.closeIdleConnections?.()
    server.closeAllConnections?.()
    await new Promise((done) => server.close(done))
    // 不再 rm 整棵临时目录：受管 shell 的批量删除闸会在收尾处把进程打断（M-05 同款），
    // 症状是「判据全 PASS 但尾行与退出码丢了」。临时目录留给系统清。
    log(`staging 留在 ${root}（不自动清理，避免删除闸打断收尾）`)
  }

  const bad = checks.filter(([, ok]) => !ok).length
  log(`--- mode=${MODE} 结果：${String(checks.length - bad)}/${String(checks.length)} 项通过 ---`)
  if (bad > 0) return fail(`${String(bad)} 项判据未过（mode=${MODE}）`)
  log(`PASS T-13 沙箱宿主（H1/H2/H3，mode=${MODE}）`)
  // 等一下再退：console.log 到管道是异步的，立刻 app.exit 会丢掉最后几行
  // （症状：判据全 PASS 却没有「结果」行，看起来像没跑完）。
  await sleep(200)
  app.exit(0)
}

app.whenReady().then(() => main()).catch((cause) => {
  fail(`启动失败：${cause instanceof Error ? cause.stack ?? cause.message : String(cause)}`)
})
