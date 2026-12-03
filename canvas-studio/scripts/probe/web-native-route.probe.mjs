/**
 * S1 放行路由连通性真机探针（CV-500 / T-03）。
 *
 * 验的是一件事：**沙箱 iframe 能不能从 `/canvas-studio/web-native/…` 拿到字体 /
 * tokens.css / 图片三类子资源**。这件事在需求文档里是架构级冲突（§5.5）——
 * `sandbox="allow-scripts"` 的 opaque origin 会让子资源请求变成
 * `Origin: null` + `sec-fetch-site: cross-site`，被既有 authority 判据 403，
 * 且字体路由不下发 ACAO ⇒ 全静默失败。T-02 修了路由，本探针证明它真能用。
 *
 * 形态刻意「真」：真 Electron 内核 + 真隐藏窗口 + 真 sandbox iframe + **真的
 * `registerStudioRoutes`**（宿主服务用本地 stub 顶替，与 tests 同套）。不是另写一个
 * 简陋 http server 自证 —— 那样验的是探针自己。
 *
 * 素材全部来自仓库内 fixture：
 *   tests/fixtures/web-native/route/{index.html,tokens.css,pic.png}
 * 字体不在仓库重复存（1MB×2），staging 时从 `assets/fonts/` 复制 —— 与 T-38 生成器解耦。
 *
 * 运行（canvas-studio 目录内；非登录 shell 里 node 不在 PATH，故用绝对路径 electron）：
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron scripts/probe/web-native-route.probe.mjs
 *
 * 退出码：0 = 三类子资源全 PASS；1 = 任一失败。明细日志：/tmp/cs-web-native-route/
 */
import { app, BrowserWindow } from 'electron'
import { createServer } from 'node:http'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerStudioRoutes } from '../../lib/routes.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(HERE, '..', '..')
const FIXTURE_DIR = join(PKG_ROOT, 'tests', 'fixtures', 'web-native', 'route')
const FONT_SRC = join(PKG_ROOT, 'assets', 'fonts', 'noto-sans-sc-400.woff2')
const OUT_DIR = '/tmp/cs-web-native-route'

/** 文档 §5.2 的实测判据：字体真生效时宽度差 ≥ 4.65px，静默失败时差 0。 */
const FONT_WIDTH_DELTA_MIN = 4.65

// 注意：**不要在这里 rmSync 整个输出目录** —— 受管 shell 的批量删除闸会把整个
// Electron 进程 SIGKILL（实测：文件按顺序创建，日志 mkdir 都没落地进程就没了）。
// 输出目录改为「首次 mkdir + 日志追加」，每次运行清空日志文件即可。
mkdirSync(OUT_DIR, { recursive: true })

function log(line) {
  console.log(line)
  try { appendFileSync(join(OUT_DIR, 'probe.log'), `${line}\n`) } catch { /* 日志失败不影响判定 */ }
}

function fail(message) {
  log(`FAIL ${message}`)
  app.exit(1)
}

const SHELL_HTML = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
  html,body{margin:0;background:#000}
  iframe{width:1280px;height:720px;border:0}
</style></head><body>
<iframe id="shot" sandbox="allow-scripts" src="/canvas-studio/web-native/p1/s1/index.html"></iframe>
<script>
  // 父页只做一件事：把沙箱 iframe 回传的测量结果挂到自己的 window 上，供 main 取值。
  // 显式不读 iframe 任何 DOM（opaque origin 也读不到）。
  window.__wnRoute = null;
  addEventListener('message', function (event) {
    if (!event.data || typeof event.data !== 'object' || !('fontWidthDelta' in event.data)) return;
    window.__wnRoute = event.data;
  });
</script>
</body></html>`

async function main() {
  if (!existsSync(join(FIXTURE_DIR, 'index.html'))) return fail(`找不到 fixture：${FIXTURE_DIR}`)
  if (!existsSync(FONT_SRC)) return fail(`找不到随包字体：${FONT_SRC}（先跑 scripts/build-font-subset.mjs？）`)

  // ── staging：fixture → 临时项目目录，字体从包内复制（仓库不存第二份） ──
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-route-'))
  const shotDir = join(root, 'p1', 'web-native', 's1')
  await mkdir(join(shotDir, 'fonts'), { recursive: true })
  await cp(FIXTURE_DIR, shotDir, { recursive: true })
  await cp(FONT_SRC, join(shotDir, 'fonts', 'noto-sans-sc-400.woff2'))

  const routes = []
  const ctx = {
    webServer: {
      port: 0,
      register: (route) => {
        routes.push(route)
        return () => {}
      },
    },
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
  // 壳页自己注册（可信同源面）；被测的是 S1 路由，壳页只是承载 sandbox iframe 的容器。
  routes.push({
    kind: 'exact',
    path: '/wn-shell',
    handler: async (_req, res) => {
      res.statusCode = 200
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(SHELL_HTML)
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
    if (route == null) {
      res.statusCode = 404
      res.end()
      return
    }
    Promise.resolve(route.handler(req, res)).catch(() => {
      if (!res.writableEnded) { res.statusCode = 500; res.end() }
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  ctx.webServer.port = server.address().port
  const dispose = registerStudioRoutes(ctx, registry, {})
  const base = `http://127.0.0.1:${ctx.webServer.port}`
  log(`staging root = ${root}`)
  log(`server = ${base}`)

  // ── 隐藏窗口（H1：不节流，否则 rAF 会冻结） ──
  const win = new BrowserWindow({
    show: false,
    width: 1400,
    height: 900,
    webPreferences: {
      backgroundThrottling: false,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  win.webContents.setBackgroundThrottling?.(false)

  try {
    await win.loadURL(`${base}/wn-shell`)
    const deadline = Date.now() + 20_000
    let result = null
    while (Date.now() < deadline) {
      const raw = await win.webContents.executeJavaScript(
        'window.__wnRoute ? JSON.stringify(window.__wnRoute) : ""',
        true,
      )
      if (typeof raw === 'string' && raw.length > 0) {
        result = JSON.parse(raw)
        break
      }
      await new Promise((done) => setTimeout(done, 120))
    }
    if (result == null) return fail('20s 内沙箱 iframe 没有回传测量结果（路由或 CSP 把子资源挡了）')
    log(`iframe 自报：${JSON.stringify(result)}`)

    const checks = [
      ['字体：fonts.check() 认到 Noto Sans SC', result.fontsCheck === true],
      ['字体：measureText 宽度差 ≥ 4.65px', Number(result.fontWidthDelta) >= FONT_WIDTH_DELTA_MIN],
      ['tokens.css：--wn-color-bg 生效（非空）', typeof result.tokenBg === 'string' && result.tokenBg.length > 0],
      ['tokens.css：--wn-color-accent 生效（非空）', typeof result.tokenAccent === 'string' && result.tokenAccent.length > 0],
      ['图片：img.naturalWidth > 0', Number(result.imgWidth) > 0],
    ]
    let bad = 0
    for (const [label, ok] of checks) {
      log(`${ok ? 'PASS' : 'FAIL'} ${label}`)
      if (!ok) bad += 1
    }
    try { await writeFile(join(OUT_DIR, 'result.json'), JSON.stringify(result, null, 2)) } catch { /* 忽略 */ }
    if (bad > 0) return fail(`${bad} 项判据未过`)
    log('PASS S1 放行路由连通性三项全绿（字体 / tokens.css / 图片）')
    app.exit(0)
  } catch (cause) {
    fail(`探针异常：${cause instanceof Error ? cause.stack ?? cause.message : String(cause)}`)
  } finally {
    dispose()
    server.closeIdleConnections?.()
    server.closeAllConnections?.()
    await new Promise((done) => server.close(done))
    await rm(root, { recursive: true, force: true })
  }
}

// 入口**不能**用顶层 await：Electron 的 default_app 加载 entry 时会直接 SIGKILL 整个进程
// （实测 exit 137 + 零输出，连 body 第一行都跑不到 —— 这个坑排查了一轮，记在这里）。
app.whenReady().then(() => main()).catch((cause) => {
  fail(`启动失败：${cause instanceof Error ? cause.stack ?? cause.message : String(cause)}`)
})
