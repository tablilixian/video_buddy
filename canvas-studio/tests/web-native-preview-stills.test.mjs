/**
 * 静帧探测（W3 强化 P0-1）：`web_preview_open` 回三帧 PNG 供 `read_image` 看。
 *
 * 钉三件事：
 * 1. 三帧取样 = `0 / floor(frames*0.5) / frames-2`（与 §7 同一口径，短镜去重不越界）；
 * 2. 探测走「只 seek + 截 PNG」，不建编码器：假窗口下能跑完，落三张 PNG 且窗口被释放；
 * 3. 工具回执里给出绝对路径 + 首帧覆盖率告警，且仍能被 `parsePreviewResult` 解析
 *    （弹层协议前缀不许破）；探测失败时回执明确说「未截到」，不静默。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const { previewStillFrames, probePreviewStills, pngSizeOf, stillPathOf } = await import(resolve(HERE, '../lib/web-native/preview-stills.js'))
const { defineWebNativeTools } = await import(resolve(HERE, '../lib/host-tools-web-native.js'))
const { parsePreviewResult } = await import(resolve(HERE, '../lib/web-preview-capture.js'))

// ── 最小 PNG 编码器（RGBA8 / filter 0）──

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(bytes) {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  Buffer.from(data).copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

function makePng(width, height, paint) {
  const rows = []
  for (let y = 0; y < height; y += 1) {
    const row = [0]
    for (let x = 0; x < width; x += 1) row.push(...paint(x, y))
    rows.push(row)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from(rows.flat()))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const BLACK = [0, 0, 0, 255]
const WHITE = [255, 255, 255, 255]
/** 黑底中央 16×16 白块：有效像素 ≈ 25%（过 2% 阈值）。 */
const CONTENT_PNG = makePng(32, 32, (x, y) => (x >= 8 && x < 24 && y >= 8 && y < 24 ? WHITE : BLACK))
/** 全黑：有效像素 0%（触发首帧告警）。 */
const EMPTY_PNG = makePng(32, 32, () => BLACK)

// ── 纯函数 ──

test('previewStillFrames：0 / 中段 / frames-2（120 帧 ⇒ 0/60/118）', () => {
  assert.deepEqual(previewStillFrames(120), [0, 60, 118])
  assert.deepEqual(previewStillFrames(30), [0, 15, 28])
})

test('previewStillFrames：极短镜去重且不越尾帧', () => {
  assert.deepEqual(previewStillFrames(2), [0, 1])
  assert.deepEqual(previewStillFrames(1), [0])
  assert.deepEqual(previewStillFrames(3), [0, 1])
  assert.deepEqual(previewStillFrames(0), [0])
})

test('pngSizeOf：读 IHDR 宽高；非 PNG 返回 undefined', () => {
  assert.deepEqual(pngSizeOf(new Uint8Array(CONTENT_PNG)), { width: 32, height: 32 })
  assert.equal(pngSizeOf(new Uint8Array([1, 2, 3])), undefined)
  assert.equal(pngSizeOf(new Uint8Array(40)), undefined)
})

test('stillPathOf：落 build/web-native/<shotId>-still-f<frame>.png', () => {
  assert.equal(stillPathOf('/p', 'S1-Sh1', 60), join('/p', 'build', 'web-native', 'S1-Sh1-still-f60.png'))
})

// ── 假窗口探测 ──

function fakeWindow(png = CONTENT_PNG) {
  const calls = []
  let destroyed = false
  return {
    calls,
    get destroyed() { return destroyed },
    async load(url) { calls.push(['load', url]) },
    setZoom(factor) { calls.push(['zoom', factor]) },
    async evaluate(script) {
      calls.push(['eval', script])
      if (script.includes('__wn.ready()')) return true
      if (script.includes('__wn.geometry()')) return JSON.stringify({ innerWidth: 1080, innerHeight: 1920, dpr: 1 })
      const seek = /window\.__wn\.seek\((\d+),\s*([\d.]+),\s*(true|false)\)/u.exec(script)
      if (seek !== null) {
        return JSON.stringify({ ok: true, frame: Number(seek[1]), driftMs: 0, animations: 2 })
      }
      return undefined
    },
    async captureBitmap() { return new Uint8Array(0) },
    async captureSize() { return { width: 1080, height: 1920 } },
    async capturePng() { calls.push(['capturePng']); return png },
    async capturePngScaled(maxEdge) { calls.push(['capturePngScaled', maxEdge]); return png },
    destroy() { destroyed = true; calls.push(['destroy']) },
  }
}

const baseRequest = (projectDir) => ({
  projectDir,
  projectId: 'p1',
  shotId: 'S1-Sh1',
  canvas: { width: 1080, height: 1920 },
  fps: 30,
  shotSeconds: 4,
  shellUrl: 'http://127.0.0.1:43219/canvas-studio/web-native-shell/p1/S1-Sh1?w=1080&h=1920',
})

test('probePreviewStills：只 seek + 截 PNG（不建编码器），落三张图并释放窗口', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-stills-'))
  try {
    const win = fakeWindow(CONTENT_PNG)
    const outcome = await probePreviewStills(baseRequest(projectDir), {
      createWindow: () => win,
      displayDpr: 1,
      sleep: async () => {},
    })
    assert.equal(outcome.ok, true, outcome.note)
    assert.equal(outcome.frames, 120)
    assert.deepEqual(outcome.stills.map((s) => s.frame), [0, 60, 118])
    for (const still of outcome.stills) {
      assert.equal(still.path, stillPathOf(projectDir, 'S1-Sh1', still.frame))
      assert.equal(still.bytes, CONTENT_PNG.length)
      assert.equal(still.width, 32)
      assert.equal(still.seekOk, true)
      const onDisk = await readFile(still.path)
      assert.deepEqual(new Uint8Array(onDisk), new Uint8Array(CONTENT_PNG))
    }
    assert.ok(outcome.stills[0].coverage.coverage > 0.02, '黑底白块应算出 >2% 有效像素')
    assert.equal(outcome.coverageVerdict.ok, true)
    assert.equal(win.destroyed, true, '探测完必须销毁窗口')
    assert.ok(win.calls.some(([kind]) => kind === 'capturePngScaled'), '应走缩略截帧（最长边 ≤ 1280）')
    assert.ok(!win.calls.some(([kind]) => kind === 'capturePng'), '不应退回落原尺寸 PNG')
    const firstSeek = win.calls.find(([kind, script]) => kind === 'eval' && String(script).includes('__wn.seek('))
    assert.match(String(firstSeek[1]), /seek\(0,\s*0,\s*true\)/u, '首帧 seek 必须带预热标记 true')
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('probePreviewStills：首帧全黑给告警文案（<2%），其余帧照常截', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-stills-'))
  try {
    const outcome = await probePreviewStills(baseRequest(projectDir), {
      createWindow: () => fakeWindow(EMPTY_PNG),
      displayDpr: 1,
      sleep: async () => {},
    })
    assert.equal(outcome.ok, true)
    assert.equal(outcome.coverageVerdict.ok, false)
    assert.match(outcome.coverageVerdict.note, /⚠ 首帧有效像素只有 0\.0%/u)
    assert.equal(outcome.stills.length, 3)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('probePreviewStills：页面没声明镜长 ⇒ 只截第 0 帧并说明', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-stills-'))
  try {
    const request = baseRequest(projectDir)
    delete request.shotSeconds
    const outcome = await probePreviewStills(request, {
      createWindow: () => fakeWindow(),
      displayDpr: 1,
      sleep: async () => {},
    })
    assert.equal(outcome.ok, true)
    assert.equal(outcome.frames, undefined)
    assert.deepEqual(outcome.stills.map((s) => s.frame), [0])
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('probePreviewStills：建窗失败不抛错（预览是旁路，回执仍要出 URL）', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-stills-'))
  try {
    const outcome = await probePreviewStills(baseRequest(projectDir), {
      createWindow: () => { throw new Error('取不到 electron 运行时') },
      displayDpr: 1,
      sleep: async () => {},
    })
    assert.equal(outcome.ok, false)
    assert.deepEqual(outcome.stills, [])
    assert.match(outcome.note, /静帧探测不可用：取不到 electron 运行时/u)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

// ── 工具层回执 ──

const PORT = 43219

function toolsFor(projectDir, previewStills) {
  return defineWebNativeTools({
    registry: {
      projectDir: () => projectDir,
      readCanvas: async () => ({ version: 1, nodes: [] }),
    },
    resolveProjectId: async () => 'p1',
    port: PORT,
    ...(previewStills === undefined ? {} : { previewStills }),
  })
}

const exec = () => ({ agent: { session: { header: { cwd: '/tmp' } } }, signal: { aborted: false } })

const verticalPage = (seconds) =>
  '<!DOCTYPE html><html><head><style>html,body{width:1080px;height:1920px;margin:0}</style></head>'
  + `<body data-canvas="1080x1920"${seconds === undefined ? '' : ` data-shot-seconds="${String(seconds)}"`}></body></html>`

async function writePage(projectDir, shotId, html) {
  const dir = join(projectDir, 'web-native', shotId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'index.html'), html, 'utf8')
  await writeFile(join(dir, 'data.json'), '{"title":"竖屏"}\n', 'utf8')
}

test('web_preview_open：回执给出三帧静帧路径 + 首帧自检，且仍可被 parsePreviewResult 解析', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-preview-stills-'))
  try {
    await writePage(projectDir, 'shot-v', verticalPage(4))
    let seen = null
    const tool = toolsFor(projectDir, async (request) => {
      seen = request
      return probePreviewStills(request, { createWindow: () => fakeWindow(CONTENT_PNG), displayDpr: 1, sleep: async () => {} })
    }).find((entry) => entry.name === 'web_preview_open')
    const out = await tool.execute({ shotId: 'shot-v' }, exec())
    assert.equal(seen.shotId, 'shot-v')
    assert.equal(seen.shotSeconds, 4)
    assert.equal(seen.fps, 30)
    assert.match(out.text, /三帧静帧/u)
    assert.match(out.text, /- 第 0 帧（0\.00s）：`.*shot-v-still-f0\.png`/u)
    assert.match(out.text, /- 第 60 帧（2\.00s）：`.*shot-v-still-f60\.png`/u)
    assert.match(out.text, /- 第 118 帧（3\.93s）：`.*shot-v-still-f118\.png`/u)
    assert.match(out.text, /首帧自检：首帧有效像素/u)
    assert.match(out.text, /read_image/u)
    const parsed = parsePreviewResult([{ type: 'text', text: out.text }])
    assert.ok(parsed !== null, '加了三帧段后弹层协议前缀仍必须可解析')
    assert.equal(parsed.frames, 120)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('web_preview_open：静帧探测失败时回执明说「未截到」，预览地址仍照常给出', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-preview-stills-'))
  try {
    await writePage(projectDir, 'shot-v', verticalPage(4))
    const tool = toolsFor(projectDir, async () => ({
      ok: false, stills: [], elapsedMs: 0, note: '静帧探测不可用：取不到 electron 运行时',
    })).find((entry) => entry.name === 'web_preview_open')
    const out = await tool.execute({ shotId: 'shot-v' }, exec())
    assert.match(out.text, /预览地址：http:\/\/127\.0\.0\.1:43219\/canvas-studio\/web-native-shell\/p1\/shot-v/u)
    assert.match(out.text, /⚠ 三帧静帧未截到：静帧探测不可用/u)
    assert.ok(parsePreviewResult([{ type: 'text', text: out.text }]) !== null)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})
