#!/usr/bin/env node
/**
 * 脚本镜模板无头 Chrome 验证公共件（只供 `scripts/ev-verify-port.mjs` / `scripts/ev-template-thumbs.mjs`
 * 等开发脚本复用；不进安装包、不被创作会话调用）。
 *
 * 为什么不用 playwright：本仓依赖里没有浏览器自动化包，而 Node 22+ 自带全局 WebSocket / fetch，
 * 可直接走 CDP；上游 demo 用 ES module + 绝对路径 `/core/runtime/*`，需要一个本地静态 HTTP 服务。
 * 这里只实现验证所需的最小面：启动系统 Chrome、建页/导航/设内容、截图、像素差、拼版图。
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
export const CANVAS_STUDIO_ROOT = resolve(HERE, '..')
export const THREE_IIFE_PATH = join(CANVAS_STUDIO_ROOT, 'assets', 'lib', 'three.iife.js')

export const DEFAULT_CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

/** 无头 Chrome 启动参数（与上游 `core/render/browser.mjs` 对齐，并允许软件 WebGL 回退）。 */
export const CHROME_ARGS = [
  '--headless',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--enable-webgl',
  '--ignore-gpu-blocklist',
  '--use-gl=angle',
  '--enable-unsafe-swiftshader',
  '--font-render-hinting=none',
  '--hide-scrollbars',
  '--mute-audio',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--remote-debugging-port=0',
]

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

export class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.nextId = 1
    this.pending = new Map()
    this.waiters = []
    this.exceptions = []
    this.ready = new Promise((resolveReady, rejectReady) => {
      this.ws.addEventListener('open', () => resolveReady())
      this.ws.addEventListener('error', (event) => rejectReady(new Error(`CDP 连接失败：${event.message ?? 'error'}`)))
    })
    this.ws.addEventListener('message', (event) => {
      const data = JSON.parse(String(event.data))
      if (data.id !== undefined) {
        const entry = this.pending.get(data.id)
        if (entry === undefined) return
        this.pending.delete(data.id)
        if (data.error !== undefined) entry.reject(new Error(`${entry.method}: ${data.error.message}`))
        else entry.resolve(data.result)
        return
      }
      if (data.method === 'Runtime.exceptionThrown') {
        const details = data.params?.exceptionDetails
        const text = details?.exception?.description ?? details?.text ?? 'unknown exception'
        this.exceptions.push(String(text))
      }
      if (data.method !== undefined) {
        const index = this.waiters.findIndex((waiter) => waiter.method === data.method)
        if (index >= 0) {
          const [waiter] = this.waiters.splice(index, 1)
          waiter.resolve(data.params)
        }
      }
    })
  }

  async open() {
    await this.ready
    return this
  }

  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolveSend, rejectSend) => {
      this.pending.set(id, { resolve: resolveSend, reject: rejectSend, method })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  waitFor(method, timeoutMs = 30000) {
    return new Promise((resolveWait, rejectWait) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((waiter) => waiter.resolve === resolveWait)
        if (index >= 0) this.waiters.splice(index, 1)
        rejectWait(new Error(`等待 CDP 事件超时：${method}`))
      }, timeoutMs)
      this.waiters.push({
        method,
        resolve: (params) => {
          clearTimeout(timer)
          resolveWait(params)
        },
      })
    })
  }

  close() {
    try {
      this.ws.close()
    } catch {
      /* 已断开 */
    }
  }
}

export async function launchBrowser({ chromePath = DEFAULT_CHROME } = {}) {
  if (!existsSync(chromePath)) throw new Error(`找不到 Chrome：${chromePath}（用 --chrome 或 CHROME_PATH 指定）`)
  const profile = mkdtempSync(join(tmpdir(), 'ev-headless-'))
  const child = spawn(chromePath, [...CHROME_ARGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  const portFile = join(profile, 'DevToolsActivePort')
  let port
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (existsSync(portFile)) {
      const raw = await readFile(portFile, 'utf8')
      const parsed = Number(raw.split('\n')[0])
      if (Number.isFinite(parsed) && parsed > 0) {
        port = parsed
        break
      }
    }
    await sleep(100)
  }
  if (port === undefined) {
    child.kill('SIGKILL')
    throw new Error('Chrome 无头模式没有在 15s 内就绪（DevToolsActivePort 未出现）')
  }
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const firstPage = pages.find((entry) => entry.type === 'page')
  if (firstPage === undefined) {
    child.kill('SIGKILL')
    throw new Error('Chrome 无头模式没有可用 page target')
  }
  const newPage = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })
    if (!response.ok) throw new Error(`Chrome 新建 page 失败：HTTP ${response.status}`)
    const info = await response.json()
    const cdp = await new Cdp(info.webSocketDebuggerUrl).open()
    await preparePage(cdp)
    return cdp
  }
  return {
    port,
    profile,
    newPage,
    async close() {
      try {
        await fetch(`http://127.0.0.1:${port}/json/close/${firstPage.id}`).catch(() => undefined)
      } catch {
        /* ignore */
      }
      try {
        child.kill('SIGTERM')
      } catch {
        /* ignore */
      }
      await sleep(200)
      try {
        await rm(profile, { recursive: true, force: true })
      } catch {
        /* 释放 profile 失败不影响结果 */
      }
    },
  }
}

async function preparePage(cdp) {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Performance.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  })
}

export async function evaluate(cdp, expression, awaitPromise = false) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true })
  if (result.exceptionDetails !== undefined) {
    const detail = result.exceptionDetails
    throw new Error(`页面脚本异常：${detail.exception?.description ?? detail.text ?? JSON.stringify(detail)}`)
  }
  return result.result?.value
}

export async function navigate(cdp, url) {
  const loaded = cdp.waitFor('Page.loadEventFired', 45000)
  await cdp.send('Page.navigate', { url })
  await loaded
}

export async function setViewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
}

export async function setPageContent(cdp, html) {
  const loaded = cdp.waitFor('Page.loadEventFired', 15000).catch(() => undefined)
  await cdp.send('Page.navigate', { url: 'about:blank' })
  await loaded
  const { frameTree } = await cdp.send('Page.getFrameTree')
  await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
}

/**
 * 按宿主同款位置注入 `three.iife.js`（`<body ...>` 之后），并在模板脚本前挂 WebGL 上下文探测。
 * 返回注入后的 HTML。
 */
export function injectHostRuntime(html, threeIifePath = THREE_IIFE_PATH) {
  const threeIife = readFileSync(threeIifePath, 'utf8')
  const probe = '<script data-ev-webgl-probe="1">(function(){window.__evWebgl=false;var g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type){try{if(/webgl/i.test(String(type)))window.__evWebgl=true}catch(e){}return g.apply(this,arguments)}})();</script>'
  const injected = html.replace(/<body([^>]*)>/u, (whole, attrs) => `<body${attrs}>\n${probe}\n<script data-wn-three-lib="1">${threeIife}</script>`)
  if (injected === html) throw new Error('模板缺 <body> 标签，无法注入宿主 three.iife.js')
  return injected
}

export async function waitForCondition(cdp, expression, { timeoutMs = 20000, intervalMs = 80, label = expression } = {}) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    let value
    try {
      value = await evaluate(cdp, expression)
    } catch {
      value = false
    }
    if (value) return true
    if (Date.now() > deadline) throw new Error(`等待页面条件超时：${label}`)
    await sleep(intervalMs)
  }
}

/** 打开移植模板页（宿主 three 注入 + 等 __wn3d.buildReady）。 */
export async function openPortedPage(cdp, { html, width = 1920, height = 1080, threeIifePath = THREE_IIFE_PATH } = {}) {
  await setViewport(cdp, width, height)
  cdp.exceptions.length = 0
  await setPageContent(cdp, injectHostRuntime(html, threeIifePath))
  await waitForCondition(cdp, 'Boolean(window.__wn3d) && Boolean(window.THREE)', { timeoutMs: 15000, label: 'window.__wn3d / THREE' })
  const ready = await evaluate(cdp, 'window.__wn3d.buildReady ? window.__wn3d.buildReady.then(() => true) : true', true)
  if (ready !== true) throw new Error('window.__wn3d.buildReady 未 resolve')
  return true
}

/** 打开上游原 demo（经本地静态服务器；依赖其 `window.seekTo` / `window.READY`）。 */
export async function openOriginalPage(cdp, { url, width = 1920, height = 1080 } = {}) {
  await setViewport(cdp, width, height)
  cdp.exceptions.length = 0
  await navigate(cdp, url)
  await waitForCondition(cdp, 'window.READY === true && typeof window.seekTo === "function"', {
    timeoutMs: 30000,
    label: '上游 demo READY / seekTo',
  })
  return true
}

/** 移植页渲染一帧（renderAt(t) + 两帧 rAF 等合成），返回 seek 耗时毫秒。 */
export async function renderPortedFrame(cdp, time) {
  const ms = await evaluate(cdp, `(async () => {
    const t0 = performance.now();
    window.__wn3d.renderAt(${Number(time)});
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))));
    return performance.now() - t0;
  })()`, true)
  return Number(ms)
}

/** 上游原 demo 渲染一帧（seekTo(t) + 两帧 rAF），返回 seek 耗时毫秒。 */
export async function renderOriginalFrame(cdp, time) {
  const ms = await evaluate(cdp, `(async () => {
    const t0 = performance.now();
    window.seekTo(${Number(time)});
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))));
    return performance.now() - t0;
  })()`, true)
  return Number(ms)
}

export async function capturePng(cdp) {
  // 多 target 并存时后台页可能停帧：截图前把目标页切到前台。
  await cdp.send('Page.bringToFront').catch(() => undefined)
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  return Buffer.from(shot.data, 'base64')
}

export async function captureJpeg(cdp, quality = 82) {
  await cdp.send('Page.bringToFront').catch(() => undefined)
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, fromSurface: true })
  return Buffer.from(shot.data, 'base64')
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export function pngDimensions(buffer) {
  if (buffer.length < 24 || buffer.toString('ascii', 1, 4) !== 'PNG') return undefined
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

export async function performanceMetrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics')
  const map = {}
  for (const item of metrics) map[item.name] = item.value
  return {
    jsHeapUsedMB: Number(((map.JSHeapUsedSize ?? 0) / 1048576).toFixed(2)),
    jsHeapTotalMB: Number(((map.JSHeapTotalSize ?? 0) / 1048576).toFixed(2)),
    nodes: map.Nodes ?? 0,
  }
}

/** 读取页面 WebGL 渲染器信息（用于 WebGL 分支记录 GPU/软件渲染信息）。 */
export async function webglRendererInfo(cdp) {
  return evaluate(cdp, `(() => {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return null;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        vendor: gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR),
        renderer: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
        version: gl.getParameter(gl.VERSION),
        shadingLanguage: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
      };
    } catch (error) {
      return { error: String(error) };
    }
  })()`)
}

/** 用浏览器自身解码两张 PNG 做像素差（不依赖任何图像库）。 */
export async function pixelDiff(helperCdp, bufferA, bufferB) {
  const urlA = `data:image/png;base64,${bufferA.toString('base64')}`
  const urlB = `data:image/png;base64,${bufferB.toString('base64')}`
  return evaluate(helperCdp, `(async () => {
    const load = (src) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('PNG decode failed'));
      img.src = src;
    });
    const [a, b] = await Promise.all([load(${JSON.stringify(urlA)}), load(${JSON.stringify(urlB)})]);
    if (a.width !== b.width || a.height !== b.height) {
      return { widthA: a.width, heightA: a.height, widthB: b.width, heightB: b.height, total: 0, diffPixels: -1, maxDelta: 255, diffRatio: 1, sizeMismatch: true };
    }
    const c = document.createElement('canvas');
    c.width = a.width; c.height = a.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(a, 0, 0);
    const da = ctx.getImageData(0, 0, c.width, c.height).data;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(b, 0, 0);
    const db = ctx.getImageData(0, 0, c.width, c.height).data;
    let diffPixels = 0, maxDelta = 0, diffSum = 0;
    for (let i = 0; i < da.length; i += 4) {
      const dr = Math.abs(da[i] - db[i]);
      const dg = Math.abs(da[i + 1] - db[i + 1]);
      const dbl = Math.abs(da[i + 2] - db[i + 2]);
      const dal = Math.abs(da[i + 3] - db[i + 3]);
      const m = Math.max(dr, dg, dbl, dal);
      if (m > 0) { diffPixels += 1; diffSum += dr + dg + dbl + dal; if (m > maxDelta) maxDelta = m; }
    }
    const total = da.length / 4;
    return { widthA: a.width, heightA: a.height, widthB: b.width, heightB: b.height, total, diffPixels, maxDelta, diffSum, diffRatio: total > 0 ? diffPixels / total : 0, sizeMismatch: false };
  })()`, true)
}

/** 初始化一张离屏海报画布（拼版图/缩略图共用）。 */
export async function initPoster(cdp, { width, height, background = '#0b0f17' }) {
  await evaluate(cdp, `(() => {
    const c = document.createElement('canvas');
    c.width = ${width}; c.height = ${height};
    const ctx = c.getContext('2d', { willReadFrequently: false });
    ctx.fillStyle = ${JSON.stringify(background)};
    ctx.fillRect(0, 0, c.width, c.height);
    window.__evPoster = { canvas: c, ctx };
    return true;
  })()`)
}

export async function drawPosterImage(cdp, { dataUrl, x, y, width, height, label = '' }) {
  await evaluate(cdp, `(async () => {
    const { ctx } = window.__evPoster;
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('poster image load failed'));
      i.src = ${JSON.stringify(dataUrl)};
    });
    ctx.drawImage(img, ${x}, ${y}, ${width}, ${height});
    ${label === '' ? '' : `
    ctx.font = '600 13px -apple-system, "PingFang SC", sans-serif';
    const text = ${JSON.stringify(label)};
    const w = ctx.measureText(text).width + 12;
    ctx.fillStyle = 'rgba(0,0,0,0.66)';
    ctx.fillRect(${x}, ${y}, w, 21);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, ${x} + 6, ${y} + 15);
    `}
    return true;
  })()`, true)
}

export async function drawPosterText(cdp, { text, x, y, font = '600 18px -apple-system, "PingFang SC", sans-serif', color = '#e8eef7' }) {
  await evaluate(cdp, `(() => {
    const { ctx } = window.__evPoster;
    ctx.font = ${JSON.stringify(font)};
    ctx.fillStyle = ${JSON.stringify(color)};
    ctx.fillText(${JSON.stringify(text)}, ${x}, ${y});
    return true;
  })()`)
}

export async function exportPosterJpeg(cdp, quality = 82) {
  // toDataURL 的 quality 参数是 0–1 小数；这里调用方一律传百分比整数（82 = 0.82），避免 >1 被静默钳成最高质量。
  const fraction = Math.max(1, Math.min(100, Number(quality))) / 100
  const base64 = await evaluate(cdp, `window.__evPoster.canvas.toDataURL('image/jpeg', ${fraction}).split(',')[1]`)
  return Buffer.from(base64, 'base64')
}

/** 读取 HTML 里的 `<script type="module">`（上游原 demo 抽取 / 模板检查备用）。 */
export function readThreeIife() {
  return readFileSync(THREE_IIFE_PATH, 'utf8')
}

/** 最小静态文件服务器（只服务给定根目录，防目录穿越；只读）。 */
export async function startStaticServer(rootDir) {
  const root = resolve(rootDir)
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
  }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      let rel = decodeURIComponent(url.pathname)
      if (rel.endsWith('/')) rel += 'index.html'
      const abs = resolve(root, normalize(rel).replace(/^([/\\])+/u, ''))
      if (abs !== root && !abs.startsWith(root + sep)) {
        res.writeHead(403)
        res.end('forbidden')
        return
      }
      const body = await readFile(abs)
      res.writeHead(200, {
        'content-type': MIME[extname(abs).toLowerCase()] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      })
      res.end(body)
    } catch {
      res.writeHead(404)
      res.end('not found')
    }
  })
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    async close() {
      await new Promise((resolveClose) => server.close(() => resolveClose()))
    },
  }
}
