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

// ── 项目 OutputSpec：成片尺寸优先于 quality 档位 ──

test('T-20 项目输出规格：传入 outputSize 时按规格缩放，回执报产物尺寸而非采集尺寸', async () => {
  const { root } = await makeShot()
  try {
    const encodes = []
    const { deps: d } = deps({
      deps: {
        startEncode: (options) => {
          encodes.push(options)
          const state = { frames: 0, aborted: false }
          return {
            get frames() { return state.frames },
            async pushFrame() { state.frames += 1 },
            async finish() {
              return {
                path: options.outputPath,
                frames: state.frames,
                durationSeconds: state.frames / options.fps,
                width: options.scaleTo?.width ?? options.width,
                height: options.scaleTo?.height ?? options.height,
                bytes: 1000,
              }
            },
            async abort() { state.aborted = true },
          }
        },
      },
    })
    const outcome = await renderShot(request(root, {
      fps: 1,
      shotSeconds: 1,
      outputSize: { width: 864, height: 480 },
      withCover: false,
    }), d)
    assert.equal(outcome.ok, true)
    assert.ok(encodes.length === 1)
    assert.deepEqual(encodes[0].scaleTo, { width: 864, height: 480 })
    assert.equal(outcome.receipt.width, 864)
    assert.equal(outcome.receipt.height, 480)
    assert.match(outcome.note, /864×480/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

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

// ── CV-502 · S1：渲染前预检对的是**盘上**的 data.json ──
//
// 真机 2026-12-04（会话 ca6489da）：15 次写入预检全过，随后 agent 用脚本直改镜页与
// data.json 41 步；渲染前预检不带 data ⇒ WN-07 直接放行 ⇒ 占位文本入片，回执写「预检全过」。
// 这三条把「写入时合格、渲染时盘上已变」的三种形态钉住。

test('S1 盘上 data.json 缺键 ⇒ 渲染前预检 FAIL（WN-07 点名缺的 token），不建窗', async () => {
  const { root, shotDir } = await makeShot()
  try {
    // 写入时两键齐全；之后脚本把盘上的 data.json 改少了。
    await writeFile(join(shotDir, 'data.json'), `${JSON.stringify({ title: '凌晨三点的门外人' })}\n`, 'utf8')
    const { deps: d, created, encoder } = deps()
    const outcome = await renderShot(request(root), d)
    assert.equal(outcome.started, false, '盘上缺键的镜不该启动渲染')
    assert.equal(created.length, 0)
    assert.equal(encoder.state.frames, 0)
    assert.equal(outcome.preflight.ok, false)
    const wn07 = outcome.preflight.results.find((entry) => entry.id === 'WN-07')
    assert.equal(wn07?.ok, false, 'WN-07 必须是失败项')
    assert.equal(wn07?.severity, 'error')
    assert.match(wn07?.detail ?? '', /subtitle/u, '要点名缺的是哪个 token')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('S1 盘上 data.json 改坏（不是合法 JSON / 顶层不是对象）⇒ 预检 FAIL，回执说明注入不了', async () => {
  const cases = [
    ['{ oops', /不是合法 JSON/u],
    ['[1, 2, 3]', /顶层必须是对象/u],
  ]
  for (const [bad, expected] of cases) {
    const { root, shotDir } = await makeShot()
    try {
      await writeFile(join(shotDir, 'data.json'), bad, 'utf8')
      const { deps: d, created } = deps()
      const outcome = await renderShot(request(root), d)
      assert.equal(outcome.started, false, `坏文件形态 ${JSON.stringify(bad)} 不该启动渲染`)
      assert.equal(created.length, 0)
      assert.match(outcome.note, /WN-07/u)
      assert.match(outcome.note, expected)
      assert.match(outcome.note, /原样入片/u, '要说清后果：占位文本会进成片')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
})

test('S1 反向对照：data.json 齐全照常渲染；没有 data.json 的静态镜照常渲染（不判）', async () => {
  const { root } = await makeShot()
  try {
    const { deps: d, created } = deps()
    const outcome = await renderShot(request(root), d)
    assert.equal(outcome.started, true, `键齐全不该被挡：${outcome.note}`)
    assert.equal(created.length, 1)
    assert.equal(outcome.preflight.ok, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }

  // 静态镜：页面没有任何 data-bind，也没有 data.json ⇒ WN-07 只给告警，不挡渲染。
  const root2 = await mkdtemp(join(tmpdir(), 'cs-wn-render-static-'))
  try {
    const shotDir = join(root2, 'p1', 'web-native', 'shot-01')
    await mkdir(shotDir, { recursive: true })
    await copyFile(join(FIXTURES, 'accept', 'pic.png'), join(shotDir, 'pic.png'))
    const html = (await readFile(join(FIXTURES, 'accept', 'clean.html'), 'utf8')).replace(/\s+data-bind="[^"]*"/gu, '')
    const written = await writeShot({
      projectDir: join(root2, 'p1'), projectId: 'p1', shotId: 'shot-01', currentProjectId: 'p1',
      html, shotSeconds: 6, canvas: CANVAS,
    })
    assert.equal(written.ok, true, `静态样本不该有预检 error：${written.preflight.errors.join(' | ')}`)
    const { deps: d, created } = deps()
    const outcome = await renderShot(request(root2), d)
    assert.equal(outcome.started, true, `没有 data.json 的静态镜不该被挡：${outcome.note}`)
    assert.equal(created.length, 1)
  } finally {
    await rm(root2, { recursive: true, force: true })
  }
})

// ── 回执七字段 ──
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

// 取消之后看门狗必须停：它是 ref 着的 interval，漏停会让进程永远退不出去
// （冒烟侧的真实症状：全量跑到这一批就零输出停滞；真机侧是渲染进程残留）。
// 判据钉在行为上：取消后把时钟推过停滞阈值，看门狗若还活着就会再判一次停滞、
// 二次销毁窗口 —— 而不是去源码里找 clearInterval。
test('T-20 取消后看门狗已停：不再误判停滞、不二次销毁窗口', { timeout: 10_000 }, async () => {
  const { root } = await makeShot()
  try {
    const controller = new AbortController()
    let vt = Date.now()
    const { deps: d, created } = deps({
      windowFactory: () => {
        const win = fakeWindow()
        const seek = win.evaluate.bind(win)
        win.evaluate = async (script) => {
          const result = await seek(script)
          if (win.log.seeks.length === 10) controller.abort()
          return result
        }
        return win
      },
      deps: { now: () => vt, stallPollMs: 5 },
    })

    const outcome = await renderShot(request(root, { signal: controller.signal }), d)
    assert.equal(outcome.cancelled, true)
    assert.equal(created[0].log.destroyed, 1)

    // 取消已返回；此刻没有任何人再需要看门狗。
    vt += 200_000
    await new Promise((done) => { setTimeout(done, 40) })
    assert.equal(
      created[0].log.destroyed, 1,
      '取消后看门狗仍在跑：它会再判一次停滞并二次销毁窗口，且让进程无法退出',
    )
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
// 绑卡等于宣布「这就是这一镜的成片」；而回执同时写着「需重跑」。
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

// ── 2026-12-03 收尾：T-14「页面某帧挂死」从来没人判死 ──
// judgeStall 写了几个月，但零调用方 —— 进度桥只往日志写。页面在某一帧卡住时
// `await win.evaluate(...)` 的 promise **永不 settle**，没有超时也没有释放，
// 用户看到的就是「渲染中」永远转下去，只能杀进程。
//
// 这条用例用假窗口精确复现「第 2 帧挂死」：检查窗口是否被销毁（唯一能解开
// 挂死的手段）、是否判成失败、告警能不能照着做。判据钉在**行为**上，不是源码里有没有
// setInterval。
test('T-14 停滞看门狗：某帧挂死 → 销毁窗口释放、判失败、告警可照做', { timeout: 5000 }, async () => {
  const { root } = await makeShot({ shotId: 'shot-01', seconds: 6 })
  // 兜底定时器：这条用例验的就是「挂死能不能被解开」，一旦看门狗失效，主循环会永久卡在
  // 那个永不 settle 的 promise 上 —— 连带 `node --test` **整个进程退不出去**。第一版就是
  // 这样把全量冒烟挂死的（13 分钟零输出）。所以这里自备一个 3s 的救援：它要是先于看门狗
  // 触发，用例照红，但进程能收尾。
  //
  // 注意**不能用 `unref()` 去治这个问题**：挂死时事件循环里只剩这个定时器，unref 掉它
  // 等于让进程直接退出，看门狗永远不响 —— 那是把一个 bug 换成另一个 bug。
  let rescued = false
  let rescue
  try {
    // 虚拟时钟：只在「挂死那一帧」跳 100s，模拟「进度 100 秒没动」。
    // 用真时钟这条用例得等 90s —— 冒烟里没人会留这样的用例。
    // 起点取**当前真时钟**而不是写死的历史时间戳：看门狗拿 `now()` 与进度桥的记账相减，
    // 写死 2023 年的时间戳会算出负数 idle（判据永不成立），看起来像看门狗失效。
    let vt = Date.now()
    let destroyed = 0
    const pending = []
    const win = {
      async load() {},
      setZoom() {},
      async evaluate(script) {
        if (script.includes('ready')) return true
        if (script.includes('geometry')) return JSON.stringify({ innerWidth: CANVAS.width, innerHeight: CANVAS.height, dpr: 2 })
        const frame = Number(/__wn\.seek\((\d+)/u.exec(script)?.[1] ?? '-1')
        if (frame <= 0) return JSON.stringify({ frame, ok: true, animations: 0, seeked: 0, driftMs: 0 })
        // 第 2 帧：时间已过阈值，且这个 promise 永不 settle（页面挂死的真实形态）。
        vt += 100_000
        return new Promise((_, reject) => { pending.push(reject) })
      },
      async captureBitmap() { return Buffer.alloc(FRAME_BYTES) },
      async captureSize() { return { width: OUT_W, height: OUT_H } },
      async capturePng() { return Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
      destroy() {
        destroyed += 1
        // 真 Electron 的行为：窗口销毁后 executeJavaScript 的 promise 以这条消息 reject。
        for (const reject of pending) reject(new Error('Object has been destroyed'))
      },
    }
    rescue = setTimeout(() => { rescued = true; win.destroy() }, 3000)
    const h = deps({ windowFactory: () => win, deps: { now: () => vt, stallPollMs: 10 } })

    const outcome = await renderShot(request(root), h.deps)

    assert.equal(rescued, false, '看门狗没在 3s 内判死 —— 是兜底定时器替它解开的挂死')
    assert.equal(outcome.started, true, '渲染已经开始，不能报「没开始」')
    assert.equal(outcome.ok, false, '挂死的渲染不是成功')
    assert.equal(outcome.cancelled, false, '不是用户取消，别混为一谈（两者的下一步完全不同）')
    assert.ok(destroyed >= 1, '必须销毁窗口 —— 这是唯一能让挂死的 evaluate 返回的手段')
    assert.match(outcome.note, /渲染停滞/u, '要明确说是停滞，而不是把内部异常原样抛出去')
    assert.match(outcome.note, /未产出/u, '用户要知道这一镜没有产物，可以直接重跑')
    assert.match(outcome.note, /web_preview_open|纯函数插值/u, '告警必须给出可照做的排查方向')
    assert.equal(outcome.tempCleaned, true, '半截 mp4 必须清掉，否则下一次「产物存在即成功」会误判')
    assert.equal(existsSync(request(root).outputPath), false)
  } finally {
    clearTimeout(rescue)
    await rm(root, { recursive: true, force: true })
  }
})
