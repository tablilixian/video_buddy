#!/usr/bin/env node
/**
 * code video 模板出帧验证（headless Chrome + CDP，不依赖 Electron / ffmpeg）。
 *
 * 做什么：把 `skills/canvas-studio-creation/references/code-video-templates/*.html` 逐份放进临时目录，
 * 配上真实 `tokensCss()` 产物与随包 Noto 字体，用 `applyBindings` 注入样例数据；然后用系统
 * Chrome 无头模式打开页面，通过 `document.getAnimations()` 把每条 CSS 动画暂停并定位到同一时刻
 * （与渲染侧 seek runtime 同口径），在 4 个时刻截图并拼成一张 2×2 审片图。
 *
 * 为什么不是真渲一遍：真渲走 Electron 隐藏窗口（web_render_shot），只能在桌面端跑；本脚本给的是
 * 「模板确实能过闸、能出画面、动效按时间轴推进」的 headless 证据，产物是 `docs/evidence/` 下的 JPG。
 *
 * 用法：
 *   node scripts/code-video-snapshots.mjs [--out <dir>] [--chrome <path>] [--only <name>]
 * 缺省 out = docs/evidence/code-video-templates-2026-12-20
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { applyBindings } from '../lib/web-native/bindings.js'
import { tokensCss } from '../lib/web-native/tokens-css.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const TEMPLATES = join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-templates')
const FONTS = join(ROOT, 'assets', 'fonts')

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const OUT = resolve(argOf('--out', join(ROOT, 'docs', 'evidence', 'code-video-templates-2026-12-20')))
const CHROME = argOf('--chrome', process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
const ONLY = argOf('--only', '')
const FRAME_POINTS = [0.12, 0.4, 0.68, 0.95]
const SCREENSHOT_SCALE = 0.5

if (!existsSync(CHROME)) {
  console.error(`code-video-snapshots: 找不到 Chrome（${CHROME}）；用 --chrome 或 CHROME_PATH 指定`)
  process.exit(1)
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.nextId = 1
    this.pending = new Map()
    this.waiters = []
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
      if (data.method !== undefined) {
        const index = this.waiters.findIndex((w) => w.method === data.method)
        if (index >= 0) {
          const [w] = this.waiters.splice(index, 1)
          w.resolve(data.params)
        }
      }
    })
  }

  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolveSend, rejectSend) => {
      this.pending.set(id, { resolve: resolveSend, reject: rejectSend, method })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  waitFor(method) {
    return new Promise((resolveWait) => this.waiters.push({ method, resolve: resolveWait }))
  }

  close() {
    try { this.ws.close() } catch { /* 已断开 */ }
  }
}

async function launchChrome() {
  const profile = await mkdtemp(join(tmpdir(), 'cv-snap-profile-'))
  const child = spawn(CHROME, [
    '--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' })
  const portFile = join(profile, 'DevToolsActivePort')
  for (let attempt = 0; attempt < 100; attempt++) {
    if (existsSync(portFile)) {
      const raw = await readFile(portFile, 'utf8')
      const port = Number(raw.split('\n')[0])
      if (Number.isFinite(port) && port > 0) {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
        const page = list.find((entry) => entry.type === 'page')
        if (page !== undefined) return { child, profile, wsUrl: page.webSocketDebuggerUrl }
      }
    }
    await sleep(100)
  }
  child.kill('SIGKILL')
  throw new Error('Chrome 无头模式没有在 10s 内就绪（DevToolsActivePort 未出现）')
}

async function evaluate(cdp, expression, awaitPromise = false) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true })
  if (result.exceptionDetails !== undefined) {
    throw new Error(`页面脚本异常：${result.exceptionDetails.text ?? JSON.stringify(result.exceptionDetails)}`)
  }
  return result.result?.value
}

async function navigate(cdp, url) {
  const loaded = cdp.waitFor('Page.loadEventFired')
  await cdp.send('Page.navigate', { url })
  await loaded
}

async function prepareShot(templateFile) {
  const html = await readFile(join(TEMPLATES, templateFile), 'utf8')
  const canvasMatch = /data-canvas="(\d+)x(\d+)"/u.exec(html)
  const secondsMatch = /data-shot-seconds="([\d.]+)"/u.exec(html)
  if (canvasMatch === null || secondsMatch === null) throw new Error(`${templateFile} 缺 data-canvas / data-shot-seconds`)
  const width = Number(canvasMatch[1])
  const height = Number(canvasMatch[2])
  const duration = Number(secondsMatch[1])
  const dataPath = join(TEMPLATES, 'data', templateFile.replace(/\.html$/u, '.json'))
  const data = JSON.parse(await readFile(dataPath, 'utf8'))
  const dir = await mkdtemp(join(tmpdir(), 'cv-snap-'))
  await mkdir(join(dir, 'fonts'), { recursive: true })
  await cp(join(FONTS, 'noto-sans-sc-400.woff2'), join(dir, 'fonts', 'noto-sans-sc-400.woff2'))
  await cp(join(FONTS, 'noto-sans-sc-700.woff2'), join(dir, 'fonts', 'noto-sans-sc-700.woff2'))
  await writeFile(join(dir, 'tokens.css'), tokensCss().css, 'utf8')
  const bound = applyBindings(html, data)
  // applyBindings 对缺键不抛错（占位文本会原样留下）——这里显式拦住，别把 `___` 截进证据图。
  const leftover = /data-bind="([^"]+)"[^>]*>\s*___/u.exec(bound.html)
  if (leftover !== null) throw new Error(`${templateFile} 缺绑定值：${leftover[1]}`)
  await writeFile(join(dir, 'index.html'), bound.html, 'utf8')
  return { dir, width, height, duration, name: templateFile.replace(/\.html$/u, ''), injected: bound.injected.length }
}

async function captureFrames(cdp, shot, framesDir) {
  const pageUrl = pathToFileURL(join(shot.dir, 'index.html')).href
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: shot.width, height: shot.height, deviceScaleFactor: 1, mobile: false,
  })
  await navigate(cdp, pageUrl)
  await evaluate(cdp, 'document.fonts.ready.then(() => true)', true)
  const animationCount = await evaluate(cdp, `(() => {
    const list = document.getAnimations();
    list.forEach((animation) => { animation.pause(); animation.currentTime = 0; });
    return list.length;
  })()`)
  // 静态镜（无动画声明）是合法产物（WN-06 口径），这里不报错，照常出 4 帧。
  if (animationCount === 0) console.log(`  · ${shot.name} 无动画声明（静态镜），直接出帧`)

  const files = []
  for (let i = 0; i < FRAME_POINTS.length; i++) {
    const at = Math.round(shot.duration * FRAME_POINTS[i] * 1000) / 1000
    await evaluate(cdp, `(() => {
      const ms = ${Math.round(at * 1000)};
      document.getAnimations().forEach((animation) => { animation.pause(); animation.currentTime = ms; });
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))));
    })()`, true)
    const screenshot = await cdp.send('Page.captureScreenshot', {
      format: 'jpeg', quality: 84,
      clip: { x: 0, y: 0, width: shot.width, height: shot.height, scale: SCREENSHOT_SCALE },
    })
    const file = join(framesDir, `${shot.name}-${String(i + 1)}.jpg`)
    await writeFile(file, Buffer.from(screenshot.data, 'base64'))
    files.push({ file, at })
  }
  return { animationCount, files }
}

/**
 * 版面体检：文字元素有没有被画幅裁掉。
 *
 * 为什么要有这道体检：2026-12-21 的重写模板第一版里，柱状图第 4 根柱子被 `left` 偏移顶出画幅
 * （「73%」的右半截被切）、步骤流第 3 步因为「flex 排布 + 相对定位 left」双倍位移直接飞到画幅外——
 * **静态预检全绿（error 0 / warning 0），人眼看图才发现**。预检是源码级判断，看不见布局。
 *
 * 这里在最后一帧（入场缩放已落定）量每个「自带文字」元素的 client rect，超出画幅即算失败。
 * 只查文字元素：装饰块（基线、箭头）出画幅不一定是错，文字被裁一定是错。
 */
async function auditLayout(cdp) {
  return await evaluate(cdp, `(() => {
    const canvasW = window.innerWidth;
    const canvasH = window.innerHeight;
    const issues = [];
    const describe = (el) => {
      let tag = el.tagName.toLowerCase();
      if (typeof el.className === 'string' && el.className.trim() !== '') {
        tag += '.' + el.className.trim().split(/\\s+/u).join('.');
      }
      const text = (el.textContent || '').trim().replace(/\\s+/gu, ' ');
      return tag + (text === '' ? '' : '「' + text.slice(0, 24) + '」');
    };
    document.querySelectorAll('*').forEach((el) => {
      const hasText = Array.prototype.some.call(el.childNodes, (node) => node.nodeType === 3 && node.textContent.trim() !== '');
      if (!hasText) return;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const over = [];
      if (rect.left < -1) over.push('左溢出 ' + Math.round(-rect.left) + 'px');
      if (rect.top < -1) over.push('上溢出 ' + Math.round(-rect.top) + 'px');
      if (rect.right > canvasW + 1) over.push('右溢出 ' + Math.round(rect.right - canvasW) + 'px');
      if (rect.bottom > canvasH + 1) over.push('下溢出 ' + Math.round(rect.bottom - canvasH) + 'px');
      if (over.length > 0) {
        issues.push({
          element: describe(el),
          detail: over.join(' · '),
          rect: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.right), Math.round(rect.bottom)],
        });
      }
    });
    return issues;
  })()`)
}

async function captureSheet(cdp, shot, frames, sheetFile) {
  const cells = frames.map(({ file, at }, index) => `
    <figure>
      <img src="${pathToFileURL(file).href}" alt="">
      <figcaption>${shot.name} · 第 ${String(index + 1)} 帧 · ${at.toFixed(2)}s / ${shot.duration}s</figcaption>
    </figure>`).join('')
  const sheetHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #0b0f14; color: #cbd5e1;
      font-family: -apple-system, "PingFang SC", sans-serif; width: 1600px; }
    header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 16px; }
    header h1 { margin: 0; font-size: 24px; color: #f1f5f9; }
    header span { font-size: 14px; color: #64748b; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
    figure { margin: 0; background: #111827; border: 1px solid #1f2937; border-radius: 10px; padding: 12px; }
    img { display: block; max-width: 100%; max-height: 500px; width: auto; height: auto; margin: 0 auto; border-radius: 6px; }
    figcaption { margin-top: 10px; font-size: 13px; color: #94a3b8; text-align: center; }
  </style></head><body>
    <header><h1>${shot.name}</h1><span>${shot.width}×${shot.height} · ${shot.duration}s · 4 帧（CSS 动画按 currentTime seek）</span></header>
    <div class="grid">${cells}</div>
  </body></html>`
  const sheetHtmlPath = join(shot.dir, 'sheet.html')
  await writeFile(sheetHtmlPath, sheetHtml, 'utf8')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false })
  await navigate(cdp, pathToFileURL(sheetHtmlPath).href)
  await evaluate(cdp, 'document.fonts.ready.then(() => true)', true)
  const height = await evaluate(cdp, 'document.documentElement.scrollHeight')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height, deviceScaleFactor: 1, mobile: false })
  await evaluate(cdp, 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))', true)
  const screenshot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 })
  await writeFile(sheetFile, Buffer.from(screenshot.data, 'base64'))
}

async function main() {
  const files = (await readdir(TEMPLATES)).filter((name) => name.endsWith('.html')).sort()
  const selected = ONLY === '' ? files : files.filter((name) => name.includes(ONLY))
  if (selected.length === 0) throw new Error(`没有匹配的模板：${ONLY}`)
  await mkdir(OUT, { recursive: true })
  const framesDir = join(OUT, 'frames')
  await mkdir(framesDir, { recursive: true })

  const { child, profile, wsUrl } = await launchChrome()
  const cdp = new Cdp(wsUrl)
  await cdp.ready
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  const layoutFailures = []
  try {
    for (const file of selected) {
      const shot = await prepareShot(file)
      const { animationCount, files: frames } = await captureFrames(cdp, shot, framesDir)
      // 版面体检在最后一帧做（入场缩放已落定，量的是终态版面）
      const issues = await auditLayout(cdp)
      for (const issue of issues) {
        layoutFailures.push(`${shot.name} → ${issue.element} ${issue.detail}（rect ${issue.rect.join(',')}）`)
      }
      const sheetFile = join(OUT, `${shot.name}.jpg`)
      await captureSheet(cdp, shot, frames, sheetFile)
      const mark = issues.length === 0 ? '✓' : '✗'
      console.log(`${mark} ${shot.name} · ${shot.width}×${shot.height} · ${shot.duration}s · 动画 ${animationCount} 条 · 绑定 ${shot.injected} 处 · 版面问题 ${issues.length} 条 → ${sheetFile}`)
      await rm(shot.dir, { recursive: true, force: true })
    }
  } finally {
    cdp.close()
    child.kill('SIGTERM')
    await sleep(300)
    await rm(profile, { recursive: true, force: true })
  }
  if (layoutFailures.length > 0) {
    console.error('')
    console.error('版面体检失败（文字被画幅裁掉 / 元素飞出画幅）：')
    for (const line of layoutFailures) console.error(`  · ${line}`)
    console.error('')
    console.error('修法：别用手写 left 偏移排版（偏移算错就飞出画幅），改用 flex 均分或网格；改完重跑本脚本。')
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(`code-video-snapshots 失败：${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
