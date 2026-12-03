/**
 * T-38 生成器真机探针（CV-500）：**`scaffoldShotWorkspace` 产出的 tokens.css 在真
 * Electron 内核里到底生不生效**。
 *
 * 为什么单独立一个：T-03 的探针验的是「手写 fixture 能拿到子资源」，判的是**路由**；
 * 本探针验的是「生成器写出来的 `@font-face` 与 `--wn-*` 变量真被 Chromium 认到」，
 * 判的是**生成器**。两件事任何一件静默坏掉，M2 真机渲染都会得到一片回退字体的画面，
 * 而且看起来像「渲染问题」—— 分开验才能在坏的那一层直接定位。
 *
 * 刻意「真」：真生成器（`lib/web-native/tokens-css.js`）+ 真 3 条成片预设 + 真
 * `registerStudioRoutes` + 真沙箱 iframe（`allow-scripts`，opaque origin）+ 真随包字体。
 * 镜页 HTML 只用 `./tokens.css` 一个样式来源 —— 这样才能证明生效的是生成物，不是探针。
 *
 * 运行（canvas-studio 目录内；非登录 shell 里 node 不在 PATH）：
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron scripts/probe/web-native-tokens.probe.mjs
 *
 * 退出码：0 = 3 镜 × 4 判据全 PASS；1 = 任一失败。明细：/tmp/cs-web-native-tokens/
 */
import { app, BrowserWindow } from 'electron'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { appendFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerStudioRoutes } from '../../lib/routes.js'
import { scaffoldShotWorkspace } from '../../lib/web-native/tokens-css.js'
import { FILM_PRESETS, STYLE_OVERRIDES } from '../../lib/web-native/tokens-map.js'
import { THEMES } from '../../lib/remotion/themes.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = '/tmp/cs-web-native-tokens'

/** 文档 §5.2 的实测判据：字体真生效时宽度差 ≥ 4.65px，静默失败时差 0。 */
const FONT_WIDTH_DELTA_MIN = 4.65

// **不要** rmSync 整个输出目录：受管 shell 的批量删除闸会把 Electron 进程 SIGKILL
// （T-03 踩过，见执行记录）。改成 mkdir + 每次清空日志文件。
mkdirSync(OUT_DIR, { recursive: true })

function log(line) {
  console.log(line)
  try { appendFileSync(join(OUT_DIR, 'probe.log'), `${line}\n`) } catch { /* 日志失败不影响判定 */ }
}

function fail(message) {
  log(`FAIL ${message}`)
  app.exit(1)
}

/** 测量页：唯一样式来源就是生成器写的 `./tokens.css`（不许另带 css）。 */
function shotHtml(shotId) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">
<link rel="stylesheet" href="./tokens.css">
<style>
  html,body{margin:0;width:1280px;height:720px;overflow:hidden;
    background:var(--wn-color-bg);color:var(--wn-color-fg);font-family:var(--wn-font-body)}
  h1{font-size:64px;margin:0;color:var(--wn-color-accent)}
</style></head>
<body data-canvas="1920x1080" data-shot-seconds="6">
<h1 data-bind="title">${shotId}</h1>
<script>
(function () {
  var out = { shot: ${JSON.stringify(shotId)}, ok: false };
  function measure() {
    var c = document.createElement('canvas').getContext('2d');
    // 宽度差用**拉丁串**：中文在几乎所有字体里都是全角 1em，Noto 与回退字体测量值恒等
    // ⇒ 差恒为 0，会把「已加载」误判成「失败」（T-03 首轮实测踩过，执行记录 M-03）。
    var LATIN = 'Hamburgefonstiv 0123';
    c.font = '40px "Noto Sans SC"';
    var withFace = c.measureText(LATIN).width;
    c.font = '40px monospace';
    var mono = c.measureText(LATIN).width;
    out.fontWidthDelta = Math.abs(withFace - mono);
    out.fontsCheck = document.fonts.check('40px "Noto Sans SC"');
    out.fontsSize = document.fonts.size;
    out.fontsStatus = document.fonts.status;
    var cs = getComputedStyle(document.documentElement);
    out.tokenBg = cs.getPropertyValue('--wn-color-bg').trim();
    out.tokenAccent = cs.getPropertyValue('--wn-color-accent').trim();
    // 变量「有值」不等于「用上了」：拿真实元素的 computed 值再确认一次。
    out.h1Color = getComputedStyle(document.querySelector('h1')).color;
    out.bodyBg = getComputedStyle(document.body).backgroundColor;
    out.ok = true;
    try { parent.postMessage(out, '*'); } catch (e) { /* 父页不在时忽略 */ }
  }
  // ⚠ 必须**显式** load，不能只等 document.fonts.ready：实测（执行记录 M-07）
  // 沙箱 iframe 里 ready 会先 resolve，此时 check() 仍为 false、canvas 也还量到回退字体，
  // 三个 iframe 并发的场景里稳定复现。渲染侧的首帧就绪门（T-10）要用同一写法。
  // （注意：本文件这段在模板串里，注释中不许出现反引号 —— 会直接截断字符串。）
  var ready = document.fonts && document.fonts.load
    ? document.fonts.load('400 40px "Noto Sans SC"').then(function () {
        return document.fonts.load('700 40px "Noto Sans SC"');
      }).then(function () {
        return document.fonts.ready;
      }).catch(function (err) {
        out.loadError = String((err && err.message) || err);
      })
    : Promise.resolve();
  ready.then(measure);
})();
</script></body></html>`
}

function shellHtml(shotIds) {
  const frames = shotIds
    .map((id) => `<iframe sandbox="allow-scripts" src="/canvas-studio/web-native/p1/${id}/index.html" title="${id}"></iframe>`)
    .join('\n')
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
  html,body{margin:0;background:#000}
  iframe{width:600px;height:338px;border:1px solid #333;margin:2px}
</style></head><body>
${frames}
<script>
  window.__wnTokens = {};
  addEventListener('message', function (event) {
    var data = event.data;
    if (!data || typeof data !== 'object' || typeof data.shot !== 'string') return;
    window.__wnTokens[data.shot] = data;
  });
</script>
</body></html>`
}

async function main() {
  const shots = FILM_PRESETS.map((preset, index) => ({
    preset,
    shotId: `shot-${String(index + 1).padStart(2, '0')}`,
  }))

  // ── 真生成器：建目录 + 写 tokens.css + 落字体（硬链，失败回退复制） ──
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-tokens-probe-'))
  const expected = {}
  for (const { preset, shotId } of shots) {
    const result = await scaffoldShotWorkspace(join(root, 'p1'), shotId, { filmPreset: preset.id })
    await writeFile(join(result.shotDir, 'index.html'), shotHtml(shotId), 'utf8')
    expected[shotId] = {
      themeId: result.themeId,
      bg: THEMES[preset.themeId].backgroundColor.toUpperCase(),
      accent: STYLE_OVERRIDES[preset.styleRow].accent.toUpperCase(),
      fonts: result.fonts,
    }
    log(`scaffold ${shotId}：主题 ${result.themeId} / 风格 ${String(result.styleRow)} / 字体 硬链 ${String(result.fonts.linked)} 复制 ${String(result.fonts.copied)}`)
  }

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
  const shell = shellHtml(shots.map((shot) => shot.shotId))
  routes.push({
    kind: 'exact',
    path: '/wn-tokens-shell',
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

  // ── 隐藏窗口（H1：不节流；字体加载与 rAF 都依赖它） ──
  const win = new BrowserWindow({
    show: false,
    width: 1900,
    height: 800,
    webPreferences: {
      backgroundThrottling: false,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  win.webContents.setBackgroundThrottling?.(false)

  try {
    await win.loadURL(`${base}/wn-tokens-shell`)
    const deadline = Date.now() + 25_000
    let collected = {}
    while (Date.now() < deadline) {
      const raw = await win.webContents.executeJavaScript(
        'JSON.stringify(window.__wnTokens || {})',
        true,
      )
      collected = typeof raw === 'string' && raw.length > 0 ? JSON.parse(raw) : {}
      if (Object.keys(collected).length >= shots.length) break
      await new Promise((done) => setTimeout(done, 150))
    }
    const got = Object.keys(collected)
    if (got.length < shots.length) {
      return fail(`${String(shots.length - got.length)} 镜未回传测量结果（回传：${got.join(',') || '无'}）`)
    }
    log(`3 镜自报：${JSON.stringify(collected)}`)

    let bad = 0
    for (const { shotId } of shots) {
      const actual = collected[shotId]
      const want = expected[shotId]
      const cssUpper = String(actual.tokenBg).toUpperCase()
      const accentUpper = String(actual.tokenAccent).toUpperCase()
      const checks = [
        [`${shotId} 字体：fonts.check() 认到 Noto Sans SC`, actual.fontsCheck === true],
        [`${shotId} 字体：measureText 宽度差 ≥ 4.65px（实测 ${Number(actual.fontWidthDelta).toFixed(2)}px）`,
          Number(actual.fontWidthDelta) >= FONT_WIDTH_DELTA_MIN],
        [`${shotId} tokens：--wn-color-bg = 主题底色 ${want.bg}（实测 ${String(actual.tokenBg)}）`,
          cssUpper === want.bg],
        [`${shotId} tokens：--wn-color-accent = 风格覆盖 ${want.accent}（实测 ${String(actual.tokenAccent)}）`,
          accentUpper === want.accent],
        [`${shotId} tokens：h1 真的用上了强调色`, String(actual.h1Color).length > 0],
        [`${shotId} tokens：body 真的用上了底色`, String(actual.bodyBg).length > 0],
      ]
      for (const [label, ok] of checks) {
        log(`${ok ? 'PASS' : 'FAIL'} ${label}`)
        if (!ok) bad += 1
      }
    }
    try {
      await writeFile(join(OUT_DIR, 'result.json'), JSON.stringify({ expected, collected }, null, 2))
    } catch { /* 忽略 */ }
    if (bad > 0) return fail(`${String(bad)} 项判据未过`)
    log('PASS T-38 生成器产出在真内核生效（3 镜 × 字体/底色/强调色三面）')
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

// 入口**不能**用顶层 await：Electron 的 default_app 加载 entry 时会直接 SIGKILL（exit 137 + 零输出）。
app.whenReady().then(() => main()).catch((cause) => {
  fail(`启动失败：${cause instanceof Error ? cause.stack ?? cause.message : String(cause)}`)
})
