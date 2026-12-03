/**
 * T-10 真机探针（CV-500）：seek 协议 + 帧就绪双门 + 预热成本实测。
 *
 * 三件事，一次跑完：
 * 1. **同帧连截全等**：到帧后连拍两张，`Buffer.compare === 0`（WN-08 的严格判据）。
 * 2. **连续 120 帧无串帧**：逐帧 seek → ack（回读 drift）→ 连拍两张全等 → 且**与上一帧不同**
 *    （雪橇页没有帧号指示器，用「邻帧必须变」反证没截到上一帧；两方向一起才叫无串帧）。
 * 3. **预热 tick 的成本**：60 次 rAF ≈ 1s/帧，900 帧就是 15 分钟 —— 与 §6.5 实测 108s/900 帧
 *    的预算差 8 倍。所以这里实测「每帧 60 tick」与「只两拍 rAF」两种口径，用数据定
 *    「预热只做首帧」这个结论（执行记录 M-09 / D-13）。
 *
 * 真材实料：真 Electron 内核 + 真隐藏窗口（H1）+ 真 sandbox iframe（H2）+ 真 `registerStudioRoutes`
 * + **真验收素材** `tests/fixtures/web-native/sled/index.html`（Noto 版）+ 真随包字体。
 *
 * 运行（canvas-studio 目录内）：
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron scripts/probe/web-native-seek.probe.mjs
 *
 * 退出码：0 = 全部判据通过；1 = 任一失败。明细：/tmp/cs-web-native-seek/
 */
import { app, BrowserWindow } from 'electron'
import { createServer } from 'node:http'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerStudioRoutes } from '../../lib/routes.js'
import { seekRuntimeScript } from '../../lib/web-native/render-seek.js'
import { compareFrames } from '../../lib/web-native/rules/idempotent.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(HERE, '..', '..')
const SLED = join(PKG_ROOT, 'tests', 'fixtures', 'web-native', 'sled', 'index.html')
const FONT_DIR = join(PKG_ROOT, 'assets', 'fonts')
const OUT_DIR = '/tmp/cs-web-native-seek'
const SHOT_ID = 'shot-01'
const FPS = 30
const SWEEP_FRAMES = 120

mkdirSync(OUT_DIR, { recursive: true })
function log(line) {
  console.log(line)
  try { appendFileSync(join(OUT_DIR, 'probe.log'), `${line}\n`) } catch { /* 日志失败不影响判定 */ }
}
function fail(message) {
  log(`FAIL ${message}`)
  app.exit(1)
}

const SHELL = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
  html,body{margin:0;padding:0;background:#000;overflow:hidden}
  iframe{display:block;width:1280px;height:720px;border:0}
</style></head><body>
<iframe id="shot" sandbox="allow-scripts" src="/canvas-studio/web-native/p1/${SHOT_ID}/index.html"></iframe>
<script>
  window.__wnReady = false;
  window.__wnAcks = [];
  addEventListener('message', function (event) {
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'wn:ready') window.__wnReady = true;
    if (data.type === 'wn:ack') window.__wnAcks.push(data);
  });
  window.__wnSeek = function (frame, timeMs, warmup) {
    document.getElementById('shot').contentWindow.postMessage(
      { type: 'wn:seek', shotId: '${SHOT_ID}', frame: frame, timeMs: timeMs, warmup: warmup === true }, '*');
  };
</script>
</body></html>`

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

async function main() {
  if (!existsSync(SLED)) return fail(`找不到雪橇页 fixture：${SLED}`)

  // ── staging：真验收素材 + 真字体 + 内联 seek runtime（§6.6 第 6 条：runtime 必须内联） ──
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-seek-'))
  const shotDir = join(root, 'p1', 'web-native', SHOT_ID)
  await mkdir(join(shotDir, 'fonts'), { recursive: true })
  const html = await readFile(SLED, 'utf8')
  const runtime = `<script>${seekRuntimeScript(SHOT_ID)}</script>`
  const patched = html.includes('</body>')
    ? html.replace('</body>', `${runtime}</body>`)
    : `${html}${runtime}`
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
  routes.push({
    kind: 'exact',
    path: '/wn-seek-shell',
    handler: async (_req, res) => {
      res.statusCode = 200
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(SHELL)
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
  log(`staging root = ${root}`)
  log(`server = ${base}`)

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 720,
    webPreferences: { backgroundThrottling: false, nodeIntegration: false, contextIsolation: true, sandbox: true },
  })
  win.webContents.setBackgroundThrottling?.(false)

  try {
    await win.loadURL(`${base}/wn-seek-shell`)
    // 等 ready（脚本已内联并被求值）
    const readyDeadline = Date.now() + 20_000
    while (Date.now() < readyDeadline) {
      if (await win.webContents.executeJavaScript('window.__wnReady === true', true)) break
      await sleep(100)
    }
    if (!(await win.webContents.executeJavaScript('window.__wnReady === true', true))) {
      return fail('20s 内镜页没有发出 wn:ready（runtime 没内联成功，或 iframe 没加载）')
    }
    log('PASS 镜页 wn:ready')

    const animCount = await win.webContents.executeJavaScript('document.getAnimations ? document.getAnimations().length : -1', true)
    log(`父页可见动画数（应为 0，用户 HTML 在 opaque origin 里）：${String(animCount)}`)

    const ackCount = () => win.webContents.executeJavaScript('window.__wnAcks.length', true)
    const lastAck = async () => {
      const length = await ackCount()
      if (length === 0) return null
      const raw = await win.webContents.executeJavaScript(`JSON.stringify(window.__wnAcks[${String(length - 1)}])`, true)
      return typeof raw === 'string' && raw.length > 0 ? JSON.parse(raw) : null
    }

    // 等 ack 必须在**页内**等（1ms 轮询），不要在宿主侧 sleep 轮询：
    // 实测宿侧 20ms 粒度的轮询会把每帧成本从 ~40ms 抬到 ~100ms，量出来的不是渲染开销。
    // T-13 的宿主是事件驱动的，这里按它的形态量。
    async function seekTo(frame, warmup = false) {
      const script = 'new Promise(function (resolve) {'
        + '  var before = window.__wnAcks.length;'
        + '  window.__wnSeek(' + String(frame) + ', ' + String((frame / FPS) * 1000) + ', ' + (warmup ? 'true' : 'false') + ');'
        + '  var timer = setInterval(function () {'
        + '    if (window.__wnAcks.length > before) { clearInterval(timer);'
        + '      resolve(JSON.stringify(window.__wnAcks[window.__wnAcks.length - 1])); }'
        + '  }, 1);'
        + '  setTimeout(function () { clearInterval(timer); resolve("") }, 15000);'
        + '})'
      const raw = await win.webContents.executeJavaScript(script, true)
      if (typeof raw !== 'string' || raw.length === 0) return null
      return JSON.parse(raw)
    }

    const capture = async () => Buffer.from((await win.webContents.capturePage()).toBitmap())
    const compare = (a, b) => compareFrames(new Uint8Array(a), new Uint8Array(b))

    // ── 阶段 A：首帧（含 60 tick 预热）的耗时与同帧全等 ──
    const firstStart = Date.now()
    const firstAck = await seekTo(0, true)
    const firstCost = Date.now() - firstStart
    if (firstAck === null) return fail('首帧 seek 没有回执')
    log(`首次 seek（60 tick 预热）耗时 ${String(firstCost)}ms；回执 ${JSON.stringify(firstAck)}`)
    const a = await capture()
    const b = await capture()
    const firstDiff = compare(a, b)
    log(`${firstDiff.identical ? 'PASS' : 'FAIL'} 首帧同帧连截全等（diffPixels=${String(firstDiff.diffPixels)}）`)

    // ── 阶段 B：连续 120 帧，逐帧 ack + 抽样连截 + 邻帧必须不同 ──
    const sweepStart = Date.now()
    let previousFrame = null
    let identicalPairs = 0
    let staleFrames = 0
    let maxDrift = 0
    let missingAck = 0
    const sampled = new Set([0, 7, 23, 41, 59, 77, 95, 113, 119])
    for (let frame = 0; frame < SWEEP_FRAMES; frame += 1) {
      const ack = await seekTo(frame)
      if (ack === null) { missingAck += 1; continue }
      if (typeof ack.driftMs === 'number' && ack.driftMs > maxDrift) maxDrift = ack.driftMs
      if (ack.frame !== frame) { staleFrames += 1; continue }
      const shot = await capture()
      if (sampled.has(frame)) {
        const twin = await capture()
        if (compare(shot, twin).identical) identicalPairs += 1
      }
      if (previousFrame !== null && compare(previousFrame, shot).identical) staleFrames += 1
      previousFrame = shot
    }
    const sweepCost = Date.now() - sweepStart
    const perFrame = sweepCost / SWEEP_FRAMES
    log(`120 帧 sweep 耗时 ${String(sweepCost)}ms（${perFrame.toFixed(1)}ms/帧）`)
    log(`抽样连截全等：${String(identicalPairs)}/${String(sampled.size)}；邻帧相同（串帧）：${String(staleFrames)}；缺回执：${String(missingAck)}；最大 drift：${maxDrift.toFixed(2)}ms`)

    const checks = [
      ['首帧同帧连截逐字节全等', firstDiff.identical],
      ['首帧回读 drift ≤ 1ms', typeof firstAck.driftMs === 'number' && firstAck.driftMs <= 1],
      ['120 帧全部收到回执', missingAck === 0],
      ['120 帧无串帧（帧号 + 邻帧像素双重判据）', staleFrames === 0],
      ['抽样帧连截全等 9/9', identicalPairs === sampled.size],
      ['回读 drift 全程 ≤ 1ms', maxDrift <= 1],
      // 900 帧 × 120ms = 108s，正是 §6.5 实测的 4K BGRA 预算；超过它就进不了 3.5 分钟。
      ['逐帧均价 ≤ 120ms（900 帧 = 108s，在 3.5 分钟预算内）', perFrame <= 120],
    ]
    let bad = 0
    for (const [label, ok] of checks) {
      log(`${ok ? 'PASS' : 'FAIL'} ${label}`)
      if (!ok) bad += 1
    }
    log(`预热成本：60 tick 首帧 ${String(firstCost)}ms vs sweep 均值 ${perFrame.toFixed(1)}ms/帧`
      + `（若首帧远大于均价，说明预热只能做一次 —— 逐帧做会把 900 帧变成十几分钟）`)
    if (bad > 0) return fail(`${String(bad)} 项判据未过`)
    log('PASS T-10 seek 协议 + 帧就绪双门（同帧全等 / 120 帧无串帧 / 回读校验）')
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

app.whenReady().then(() => main()).catch((cause) => {
  fail(`启动失败：${cause instanceof Error ? cause.stack ?? cause.message : String(cause)}`)
})
