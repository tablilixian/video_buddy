/**
 * Web→Video 内置能力探针。
 *
 * 目标：验证「网页 CSS 动画 → 逐帧渲染 → 编码成 mp4」整条链路能否只靠
 * 项目内置能力完成——
 *   - Chromium：Electron 内核（dsh-plugin-desktop 自带，非系统 Chrome）
 *   - Node：Electron 内置 Node（main 进程 process.versions.node）
 *   - ffmpeg：系统 PATH（用户拍板允许；产品自身的 resolveFfmpegPath 也有这一档）
 *
 * 与 2026-11-30 会话实验（系统 Chrome + CDP 裸手写客户端）的差异：
 * 不用 CDP、不依赖系统 Chrome——渲染、动画 seek、截图全部走 Electron main 进程
 * 的 webContents API（executeJavaScript + capturePage），帧 PNG 经管道直喂
 * ffmpeg stdin，零中间帧落盘。
 *
 * 运行（canvas-studio 目录内，隐藏窗口，显式启动）：
 *   env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 \
 *     ../dsh-plugin-desktop/node_modules/.bin/electron scripts/probe/web-native-render.probe.mjs
 *
 * 退出码：0 = 全链路通过；1 = 任一步失败。明细日志：/tmp/cs-web-native-probe/
 */
import { app, BrowserWindow, screen } from 'electron'
import { spawn } from 'node:child_process'
import { accessSync, appendFileSync, constants as fsConstants, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const OUT_DIR = '/tmp/cs-web-native-probe'
const FRAMES = 90 // 3s @ 30fps
const FPS = 30
const W = 1280
const H = 720

rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })

function log(line) {
  console.log(line)
  try {
    appendFileSync(join(OUT_DIR, 'probe.log'), `${line}\n`)
  } catch { /* 日志失败不影响判定 */ }
}

const fail = (msg) => {
  log(`FAIL ${msg}`)
  process.exitCode = 1
  // Electron 下 app.quit() 会吞掉 process.exitCode，必须 app.exit 显式带码
  app.exit(1)
}

// ── 测试页：纯 CSS 动画（位移 / 旋转 / 呼吸 / 计数条），无 JS 驱动动画 ──
const TEST_HTML = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><style>
  html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#0d1b2a;font-family:-apple-system,sans-serif}
  .box{position:absolute;width:120px;height:120px;border-radius:16px;top:300px;background:#e9c46a;
       animation:slide ${FRAMES / FPS}s linear infinite}
  .ring{position:absolute;width:90px;height:90px;border:8px solid #2a9d8f;border-radius:50%;top:140px;left:560px;
       animation:spin 3s linear infinite}
  .glow{position:absolute;width:200px;height:200px;border-radius:50%;top:260px;left:900px;background:#e76f51;
       animation:breath 1.5s ease-in-out infinite}
  .bar{position:absolute;bottom:40px;left:40px;width:600px;height:24px;background:#1b263b;border-radius:12px;overflow:hidden}
  .bar>i{display:block;height:100%;width:0;background:#4cc9f0;animation:grow ${FRAMES / FPS}s linear forwards}
  @keyframes slide{from{left:-120px}to{left:${W}px}}
  @keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
  @keyframes breath{0%,100%{opacity:.15;transform:scale(.8)}50%{opacity:1;transform:scale(1.1)}}
  @keyframes grow{from{width:0}to{width:100%}}
</style></head><body>
  <div class="box"></div><div class="ring"></div><div class="glow"></div>
  <div class="bar"><i></i></div>
</body></html>`

function systemFfmpeg() {
  const explicit = process.env.FFMPEG_PATH
  if (explicit) return explicit
  // 系统 PATH 探测（同 ffmpeg-run.ts pathCandidates 语义）
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (!dir) continue
    const candidate = join(dir, 'ffmpeg')
    try {
      accessSync(candidate, fsConstants.X_OK)
      return candidate
    } catch { /* 下一个目录 */ }
  }
  return null
}

function runFfmpeg(ffmpegPath, args, stdinFrames) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['pipe', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => { stderr += String(chunk) })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve(stderr) : reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(-400)}`))))
    for (const frame of stdinFrames) child.stdin.write(frame)
    child.stdin.end()
  })
}

async function main() {
  log('=== 内置能力盘点 ===')
  log(`Electron: ${process.versions.electron}（Chromium ${process.versions.chrome}）`)
  log(`Node（Electron 内置）: ${process.versions.node}`)

  const ffmpegPath = systemFfmpeg()
  if (!ffmpegPath) return fail('未在 PATH 找到 ffmpeg（允许用系统的，但本机没装）')
  log(`ffmpeg（系统）: ${ffmpegPath}`)

  // ── 1. 写测试页 ──
  const htmlPath = join(OUT_DIR, 'test-page.html')
  writeFileSync(htmlPath, TEST_HTML)

  // ── 2. 隐藏窗口加载（项目自带 Chromium 渲染） ──
  const t0 = Date.now()
  const win = new BrowserWindow({
    show: false,
    width: W,
    height: H,
    useContentSize: true,
    webPreferences: { backgroundThrottling: false, offscreen: false },
  })
  await win.loadFile(htmlPath)
  const wc = win.webContents
  await wc.executeJavaScript('document.fonts.ready.then(() => true)')
  const animCount = await wc.executeJavaScript('document.getAnimations().length')
  if (animCount <= 0) return fail('测试页没有发现 CSS 动画')
  log(`页面就绪，发现 ${animCount} 个 CSS 动画（${Date.now() - t0}ms）`)

  // ── 3. 逐帧 seek + capturePage（等价 WAAPI seek，帧精确） ──
  await wc.executeJavaScript('document.getAnimations().forEach(a => a.pause())')
  const pngs = []
  const captureStart = Date.now()
  for (let i = 0; i < FRAMES; i++) {
    const tMs = (i * 1000) / FPS
    await wc.executeJavaScript(`document.getAnimations().forEach(a => { a.currentTime = ${tMs} })`)
    const image = await wc.capturePage()
    const png = image.toPNG()
    if (png.length === 0) return fail(`第 ${i} 帧截图为空`)
    pngs.push(png)
  }
  const captureMs = Date.now() - captureStart
  log(`逐帧截图完成：${FRAMES} 帧 / ${captureMs}ms（${(FRAMES / (captureMs / 1000)).toFixed(1)} 帧/秒）`)

  // ── 4. 帧管道直喂 ffmpeg stdin 编码（零中间帧落盘） ──
  const mp4Path = join(OUT_DIR, 'web-native.mp4')
  const encodeStart = Date.now()
  await runFfmpeg(ffmpegPath, [
    '-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
    '-movflags', '+faststart',
    mp4Path,
  ], pngs)
  const encodeMs = Date.now() - encodeStart
  log(`编码完成：${encodeMs}ms → ${mp4Path}`)

  // Retina 下 capturePage 按 deviceScaleFactor 出 2x 图；校验按实际 DPR 换算
  const dsf = screen.getPrimaryDisplay().scaleFactor
  const expW = Math.round(W * dsf)
  const expH = Math.round(H * dsf)

  // ── 5. 成片验证（ffmpeg -i 解析时长/分辨率；-f null 兜底避免无输出文件 exit 1） ──
  const info = await runFfmpeg(ffmpegPath, ['-i', mp4Path, '-f', 'null', '-'], [])
  const durationMatch = /Duration:\s*(\d+):(\d{2}):(\d{2})\.(\d+)/u.exec(info)
  const sizeMatch = /(\d{2,5})x(\d{2,5})/u.exec((durationMatch ? info.split('\n').find((l) => /Video:/.test(l)) : '') ?? '')
  const duration = durationMatch
    ? Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3]) + Number(`0.${durationMatch[4]}`)
    : 0
  const width = sizeMatch ? Number(sizeMatch[1]) : 0
  const height = sizeMatch ? Number(sizeMatch[2]) : 0
  win.destroy()

  log(`成片实测：${duration.toFixed(2)}s · ${width}x${height}（DPR ${dsf}）· ${FRAMES} 帧 @ ${FPS}fps`)

  // ── 判定 ──
  const okDuration = Math.abs(duration - FRAMES / FPS) < 0.2
  const okSize = width === expW && height === expH
  log('=== 判定 ===')
  log(`Chromium 渲染（Electron 内置）: ${animCount > 0 ? 'PASS' : 'FAIL'}`)
  log(`逐帧 seek + 截图: ${pngs.length === FRAMES ? 'PASS' : 'FAIL'}（${(FRAMES / (captureMs / 1000)).toFixed(1)} 帧/秒）`)
  log(`编码（系统 ffmpeg）: PASS`)
  log(`成片校验: ${okDuration && okSize ? 'PASS' : `FAIL（${duration.toFixed(2)}s / ${width}x${height}，期望 ${expW}x${expH}）`}`)
  log(`峰值磁盘：仅成片 mp4（帧走管道，零中间落盘）`)
  log(`总耗时（不含启动）: ${((Date.now() - t0) / 1000).toFixed(1)}s`)
  const pass = okDuration && okSize && pngs.length === FRAMES
  process.exitCode = pass ? 0 : 1
  app.exit(pass ? 0 : 1)
}

app.whenReady().then(() => {
  main().catch((cause) => fail(cause instanceof Error ? cause.stack : String(cause)))
})
