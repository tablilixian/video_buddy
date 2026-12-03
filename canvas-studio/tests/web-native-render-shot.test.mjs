/**
 * T-20 单镜渲染编排的判据（假窗口 + 假编码器，不碰 Electron / ffmpeg）。
 *
 * 三条最贵的错都在这层：
 * ① 预检 FAIL 却启动了渲染（浪费 2 分钟去验一条已知会错的页）；
 * ② 几何不符却硬跑完 900 帧（拿到的片子被裁/被缩，人眼才发现）；
 * ③ 取消后窗口没释放（下一次渲染撞「窗口已存在」或内存爆）。
 * 三者都能用假窗口精确断言 —— 真渲一遍只能告诉你「跑通了」，不能告诉你「该拦的拦住了」。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = resolve(HERE, 'fixtures/web-native')
const LIB = resolve(HERE, '../lib/web-native')

const { writeShot } = await import(join(LIB, 'workspace.js'))
const { renderShot } = await import(join(LIB, 'render-shot.js'))
const { injectSeekRuntime, hasSeekRuntime, SEEK_RUNTIME_ATTR } = await import(join(LIB, 'inject-runtime.js'))
const {
  bitrateMbps, judgeCancelRelease, judgeBindableRender, parseRenderQuality, receiptLines, renderPlanOf, shouldStartRender,
  CANCEL_RELEASE_BUDGET_MS,
} = await import(join(LIB, 'render-receipt.js'))
const { runPreflight } = await import(join(LIB, 'preflight.js'))
const { loadHtmlDocument } = await import(join(LIB, 'document.js'))

const CANVAS = { width: 1920, height: 1080 }
const FPS = 30
const OUT_W = 3840
const OUT_H = 2160
const FRAME_BYTES = OUT_W * OUT_H * 4

/** 造一个能过全部 WN 规则的镜页（clean.html + 真 pic.png + 自动 scaffold）。 */
async function makeShot({ shotId = 'shot-01', seconds = 6, data } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-render-'))
  const shotDir = join(root, 'p1', 'web-native', shotId)
  await mkdir(shotDir, { recursive: true })
  await copyFile(join(FIXTURES, 'accept', 'pic.png'), join(shotDir, 'pic.png'))
  const html = await readFile(join(FIXTURES, 'accept', 'clean.html'), 'utf8')
  const result = await writeShot({
    projectDir: join(root, 'p1'),
    projectId: 'p1',
    shotId,
    currentProjectId: 'p1',
    html,
    data: data ?? { title: '凌晨三点的门外人', subtitle: '第一镜' },
    shotSeconds: seconds,
    canvas: CANVAS,
  })
  assert.equal(result.ok, true, `样本本身不该有预检错：${result.preflight.errors.join(' | ')}`)
  return { root, shotDir, html }
}

/**
 * 假渲染窗口。`geometry` 可以按「第几次建窗」给不同值 —— 降 C 档重建窗口那条路径靠它验。
 */
function fakeWindow(options = {}) {
  const log = { loaded: 0, zooms: [], seeks: [], destroyed: 0, evaluates: [] }
  const geometry = options.geometry ?? { innerWidth: CANVAS.width, innerHeight: CANVAS.height, dpr: 2 }
  const capture = options.capture ?? { width: OUT_W, height: OUT_H }
  // 位图只分配一次并复用：4K BGRA 一帧就 33MB，逐帧新分配会吃掉几个 GB。
  let bitmap
  const frameBytes = options.frameBytes ?? capture.width * capture.height * 4
  return {
    log,
    async load() { log.loaded += 1 },
    setZoom(factor) { log.zooms.push(factor) },
    async evaluate(script) {
      log.evaluates.push(script)
      // 真页返回布尔（`=== "1"` 的比较结果），不是字符串 —— 假窗口照抄语义。
      if (script.includes('ready')) return true
      if (script.includes('geometry')) return JSON.stringify(geometry)
      const frame = Number(/__wn\.seek\((\d+)/u.exec(script)?.[1] ?? '-1')
      log.seeks.push(frame)
      return JSON.stringify({ frame, ok: true, animations: 3, seeked: 3, driftMs: 0, warmupTicks: frame === 0 ? 60 : 0 })
    },
    async captureBitmap() {
      if (bitmap === undefined) bitmap = Buffer.alloc(frameBytes)
      return bitmap
    },
    async captureSize() { return capture },
    async capturePng() { return Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
    destroy() { log.destroyed += 1 },
  }
}

/** 假编码器：只记账，不落盘。 */
function fakeEncoder() {
  const state = { frames: 0, aborted: false, finished: false }
  const session = {
    get frames() { return state.frames },
    async pushFrame(bgra) { state.frames += 1; state.lastBytes = bgra.length },
    async finish() {
      state.finished = true
      return { path: '/tmp/x.mp4', frames: state.frames, durationSeconds: state.frames / FPS, width: OUT_W, height: OUT_H, bytes: 9_000_000 }
    },
    async abort() { state.aborted = true },
  }
  return { session, state }
}

function deps(overrides = {}) {
  const windows = []
  const encoder = fakeEncoder()
  const created = []
  const base = {
    createWindow: (plan) => {
      const win = (overrides.windowFactory ?? (() => fakeWindow()))(plan, created.length)
      created.push(win)
      windows.push({ plan, win })
      return win
    },
    displayDpr: 2,
    ffmpegPath: '/usr/bin/false',
    startEncode: () => encoder.session,
    probeDuration: async () => 6.0,
    now: () => Date.now(),
    sleep: async () => {},
    log: () => {},
  }
  return { deps: { ...base, ...overrides.deps }, windows, created, encoder }
}

function request(root, overrides = {}) {
  return {
    projectDir: join(root, 'p1'),
    projectId: 'p1',
    shotId: 'shot-01',
    canvas: CANVAS,
    fps: FPS,
    quality: 'high',
    shellUrl: 'http://127.0.0.1:1/canvas-studio/web-native-shell/p1/shot-01?w=1920&h=1080',
    outputPath: join(root, 'p1', 'build', 'web-native', 'shot-01.mp4'),
    ...overrides,
  }
}

// ── 预检门 ──

test('T-20 预检 FAIL **不启动渲染**：不建窗、不编码', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-render-bad-'))
  try {
    const shotDir = join(root, 'p1', 'web-native', 'shot-01')
    await mkdir(shotDir, { recursive: true })
    const bad = await readFile(join(FIXTURES, 'reject', 'wn01-external.html'), 'utf8')
    await writeShot({ projectDir: join(root, 'p1'), projectId: 'p1', shotId: 'shot-01', html: bad, shotSeconds: 6, canvas: CANVAS })

    const { deps: d, created, encoder } = deps()
    const outcome = await renderShot(request(root), d)
    assert.equal(outcome.started, false, '预检没过的镜不该启动渲染')
    assert.equal(created.length, 0, '预检没过时不该建窗（建窗就有冷启代价）')
    assert.equal(encoder.state.frames, 0)
    assert.equal(outcome.ok, false)
    assert.match(outcome.note, /未启动渲染/u)
    assert.match(outcome.note, /WN-01/u, '回执要点名是哪条规则挡住了')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ── 回执七字段 ──

test('T-20 回执七字段齐全：预检/帧数/时长真值/产物/实际分辨率/码率/路线', async () => {
  const { root } = await makeShot()
  try {
    const { deps: d, created } = deps()
    const outcome = await renderShot(request(root), d)
    assert.equal(outcome.started, true)
    assert.equal(outcome.ok, true, outcome.note)
    assert.equal(created.length, 1)
    const receipt = outcome.receipt
    assert.equal(receipt.frames, 6 * FPS)
    assert.equal(receipt.durationSeconds, 6)
    assert.equal(receipt.durationProbed, true)
    assert.equal(receipt.width, OUT_W)
    assert.equal(receipt.height, OUT_H)
    assert.equal(receipt.outputPath, request(root).outputPath)
    assert.ok(receipt.bitrateMbps > 0, '码率必须算出来（体积随内容波动三个数量级，只能提示不能当闸）')
    assert.match(receipt.route, /web-native/u, '路线标注必须有')
    assert.equal(receipt.degraded, false)

    const text = receiptLines(receipt).join('\n')
    for (const label of ['路线', '预检', '帧数', '时长（真值）', '产物', '实际编码分辨率', '码率']) {
      assert.match(text, new RegExp(label, 'u'), `回执缺「${label}」这一字段`)
    }
    // 每帧都 seek 过（帧号递增、与总帧数一致）。
    assert.equal(created[0].log.seeks.length, 6 * FPS)
    assert.equal(created[0].log.seeks[0], 0)
    assert.equal(created[0].log.zooms[0], 1, '2x 屏上 zoom 必须是 1')
    assert.equal(created[0].log.destroyed, 1, '渲染完成后必须销毁窗口')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-20 帧数来自页面 data-shot-seconds（决策 I 的闭环）', async () => {
  const { root } = await makeShot({ seconds: 6 })
  try {
    const { deps: d, created } = deps()
    // 不传 shotSeconds：必须走页面声明（6s ⇒ 180 帧）。
    const outcome = await renderShot(request(root, { shotSeconds: undefined }), d)
    assert.equal(outcome.receipt.frames, 180, `帧数不对：${String(outcome.receipt?.frames)}`)
    assert.equal(created[0].log.seeks.length, 180)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ── 取消 ──

test('T-20 取消：释放窗口 + 终止编码 + 清临时产物，且不再继续 seek', async () => {
  const { root } = await makeShot()
  try {
    const controller = new AbortController()
    let windowsCreated = 0
    const { deps: d, created, encoder } = deps({
      windowFactory: () => {
        const win = fakeWindow()
        // 第 10 帧时取消（模拟用户点了「停止」）。
        const seek = win.evaluate.bind(win)
        win.evaluate = async (script) => {
          const result = await seek(script)
          if (win.log.seeks.length === 10) controller.abort()
          return result
        }
        windowsCreated += 1
        return win
      },
    })
    // 半截产物：取消后必须被清掉。
    await mkdir(dirname(request(root).outputPath), { recursive: true })
    await writeFile(request(root).outputPath, 'partial')

    const outcome = await renderShot(request(root, { signal: controller.signal }), d)
    assert.equal(outcome.cancelled, true)
    assert.equal(outcome.ok, false)
    assert.equal(outcome.windowReleased, true)
    assert.equal(outcome.tempCleaned, true)
    assert.equal(encoder.state.aborted, true, '取消必须终止 ffmpeg（零残留）')
    assert.equal(created[0].log.destroyed, 1)
    assert.equal(existsSync(request(root).outputPath), false, '半截 mp4 必须被删')
    assert.ok(created[0].log.seeks.length < 180, '取消后不该继续逐帧跑')
    assert.match(outcome.note, /已取消/u)
    assert.equal(windowsCreated, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ── 失败路径都要在「写第一帧之前」或「当场」停下 ──

test('T-20 位图尺寸不符：当场停下并清产物（不带错帧继续编码）', async () => {
  const { root } = await makeShot()
  try {
    const { deps: d, created, encoder } = deps({
      windowFactory: () => fakeWindow({ frameBytes: 1234 }),
    })
    await mkdir(dirname(request(root).outputPath), { recursive: true })
    await writeFile(request(root).outputPath, 'partial')
    const outcome = await renderShot(request(root), d)
    assert.equal(outcome.ok, false)
    assert.match(outcome.note, /≠ 期望/u)
    assert.equal(encoder.state.frames, 0, '错尺寸的帧一帧都不该进编码器')
    assert.equal(created[0].log.seeks.length, 1, '第 0 帧就该停')
    assert.equal(existsSync(request(root).outputPath), false)
    assert.equal(outcome.windowReleased, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-20 几何不符（1x 屏 supersize 失效）：降 C 档**重建窗口**再量一次', async () => {
  const { root } = await makeShot()
  try {
    // 造 1x 屏环境（displayDpr=1 ⇒ A 档走 supersize：窗口 3840×2160 + zoom2）。
    // 第 1 个窗口：supersize 没成立（视口 3840 而非 1920）；第 2 个窗口：正常 1x。
    const { deps: d, created } = deps({
      deps: { displayDpr: 1 },
      windowFactory: (_plan, index) => index === 0
        ? fakeWindow({ geometry: { innerWidth: OUT_W, innerHeight: OUT_H, dpr: 1 }, capture: { width: OUT_W, height: OUT_H } })
        : fakeWindow({ geometry: { innerWidth: CANVAS.width, innerHeight: CANVAS.height, dpr: 1 }, capture: { width: CANVAS.width, height: CANVAS.height } }),
    })
    const outcome = await renderShot(request(root), d)
    assert.equal(created.length, 2, '降级必须重建窗口（用同一份 probe 判两次等于假装重建没发生）')
    assert.equal(created[0].log.destroyed, 1, '旧窗口要先销毁')
    assert.equal(outcome.receipt.degraded, true, '降级必须留痕（不许静默 1x）')
    assert.match(String(outcome.receipt.degradeReason), /不等于画幅|截图/u)
    assert.equal(outcome.receipt.width, CANVAS.width)
    assert.equal(outcome.receipt.height, CANVAS.height)
    // 档位标签必须跟尺寸一起改：A 档标签配 1080p 是自相矛盾的回执。
    assert.equal(outcome.receipt.plan.tier, 'C-1080p')
    assert.match(outcome.receipt.plan.label, /降级/u)
    assert.match(receiptLines(outcome.receipt).join('\n'), /降级/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-20 降级后仍不符：判 fail 且**没有写过一帧**', async () => {
  const { root } = await makeShot()
  try {
    const { deps: d, encoder } = deps({
      windowFactory: () => fakeWindow({
        geometry: { innerWidth: 640, innerHeight: 480, dpr: 1 },
        capture: { width: 640, height: 480 },
      }),
    })
    const outcome = await renderShot(request(root), d)
    assert.equal(outcome.ok, false)
    assert.equal(outcome.receipt, undefined, '几何没过不该产出回执（回执 = 有片子）')
    assert.match(outcome.note, /几何断言未过/u)
    assert.equal(encoder.state.frames, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-20 页面不就绪：30s 内不 ready 就报明确原因（不是空转）', async () => {
  const { root } = await makeShot()
  try {
    const { deps: d } = deps({
      windowFactory: () => {
        const win = fakeWindow()
        win.evaluate = async (script) => (script.includes('ready') ? '' : '{}')
        return win
      },
    })
    let ticks = 0
    const outcome = await renderShot(request(root), {
      ...d,
      // 时间必须真的推进（否则 while 循环永不退出）。
      now: () => (ticks += 30_000),
      sleep: async () => {},
    })
    assert.equal(outcome.ok, false)
    assert.match(outcome.note, /未就绪/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ── 纯判定层 ──

test('T-20 画质档位：draft 落 C 档（1x），high/standard 落 A 档（2x）', () => {
  assert.equal(renderPlanOf('high').tier, 'A-4k')
  assert.equal(renderPlanOf('high').encodeQuality, 'high')
  assert.equal(renderPlanOf('standard').tier, 'A-4k')
  assert.equal(renderPlanOf('standard').encodeQuality, 'standard')
  assert.equal(renderPlanOf('draft').tier, 'C-1080p')
  assert.equal(renderPlanOf('draft').captureScale, 1)
  assert.equal(parseRenderQuality('草稿').quality, 'draft')
  assert.equal(parseRenderQuality('HIGH').quality, 'high')
  assert.deepEqual(parseRenderQuality('随便'), { quality: 'high', fellBack: true })
  assert.deepEqual(parseRenderQuality(undefined), { quality: 'high', fellBack: false })
})

test('T-20 码率口径：size*8/duration，1Mb=1e6（不是 MiB）', () => {
  assert.equal(bitrateMbps(9_000_000, 6), 12)
  assert.equal(bitrateMbps(1_000_000, 1), 8)
  assert.equal(bitrateMbps(0, 6), 0)
  assert.equal(bitrateMbps(1000, 0), 0, '时长为 0 不许算出 Infinity')
})

test('T-20 取消判据：四个事实逐个判，任一条不成立就不算干净', () => {
  const clean = { elapsedMs: 5_000, windowReleased: true, childAlive: false, tempCleaned: true, jobRequeued: true }
  assert.equal(judgeCancelRelease(clean).ok, true)
  const slow = judgeCancelRelease({ ...clean, elapsedMs: CANCEL_RELEASE_BUDGET_MS + 1 })
  assert.equal(slow.ok, false)
  assert.match(slow.issues[0], /超过/u)
  assert.match(judgeCancelRelease({ ...clean, windowReleased: false }).issues[0], /窗口未销毁/u)
  assert.match(judgeCancelRelease({ ...clean, childAlive: true }).issues[0], /子进程/u)
  assert.match(judgeCancelRelease({ ...clean, tempCleaned: false }).issues[0], /临时产物/u)
  assert.match(judgeCancelRelease({ ...clean, jobRequeued: false }).issues[0], /工单/u)
})

test('T-20 预检门：warning / skipped 不挡，只有 error 挡', async () => {
  const doc = await loadHtmlDocument(join(FIXTURES, 'accept', 'clean.html'))
  const pass = runPreflight(doc, { shotSeconds: 6, canvas: CANVAS })
  assert.equal(shouldStartRender(pass).start, true)
  const withWarn = runPreflight(doc, { shotSeconds: 6, canvas: CANVAS, only: ['WN-07'] })
  assert.equal(shouldStartRender(withWarn).start, true, 'WN-08 恒 skipped，拿它挡等于全片渲不了')
})

test('T-20 seek runtime 注入：插在 </body> 前、幂等、无 body 时追加', () => {
  const html = '<!DOCTYPE html><html><body><div data-bind="x">___</div></body></html>'
  const once = injectSeekRuntime(html, 'shot-01')
  assert.ok(hasSeekRuntime(once))
  assert.ok(once.indexOf(SEEK_RUNTIME_ATTR) < once.toLowerCase().lastIndexOf('</body>'), 'runtime 必须插在 </body> 之前')
  assert.equal(injectSeekRuntime(once, 'shot-01'), once, '重复注入必须原样返回（双份监听会让 acks 翻倍）')
  const fragment = '<div>x</div>'
  assert.ok(hasSeekRuntime(injectSeekRuntime(fragment, 's1')), '没有 body 也要注上，否则渲染窗口等不到 ready')
  // shotId 要进 runtime（拒收别的镜的消息）。
  assert.match(once, /"shot-01"/u)
})

// ── 2026-12-03 复查：`ok:false`（丢帧 / seek 回执未过）仍会自动绑分镜托盘 ──
// 绑卡等于宣布「这就是这一镜的成片」，封面与拼版图也跟着落卡；而回执同时写着「需重跑」。
test('T-22 绑卡前置：不完整的成片不许成为「这一镜的成片」', () => {
  assert.equal(judgeBindableRender({ ok: true, cancelled: false, receipt: { frames: 900 } }).bind, true)

  // 没出片（预检未过 / 就绪失败 / 几何失败）：不绑，但不抢话（调用方已有自有文案）。
  const none = judgeBindableRender({ ok: false, cancelled: false })
  assert.equal(none.bind, false)
  assert.equal(none.note, '')
  assert.equal(judgeBindableRender({ ok: false, cancelled: true }).bind, false)

  // 出片了但不完整 ⇒ 拒绑 + 一句可执行说明。
  const bad = judgeBindableRender({ ok: false, cancelled: false, receipt: { frames: 5 } })
  assert.equal(bad.bind, false, '丢帧的片子绑进托盘，用户点开看到的就是这份不确定的片子')
  assert.match(bad.note, /未绑分镜托盘/u)
  assert.match(bad.note, /重渲/u)
})
