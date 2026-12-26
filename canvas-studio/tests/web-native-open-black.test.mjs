/**
 * 有意黑场声明（W3 强化 P0-2）：`<body data-open-black="理由">` 让首帧/切点压黑按声明放行。
 *
 * 旧口径只在告警里写「若是有意黑场可忽略」，却没有声明出口 —— 真机 5 会话交付时
 * 21/64 镜仍挂着同一个 ⚠（f7d4860b 13/14），噪声把真告警也稀释了。
 *
 * 钉四件事：
 * 1. 声明只认 body/html，`false`/`0` 不算声明，空值归一为「有意黑场」；
 * 2. `judgeFrameCoverage` 未声明照旧告警、声明后放行（`declared:true`）；
 * 3. `summarizeCutCoverage` 按切后那一镜的声明豁免，未声明压黑仍判不通过；
 * 4. `web_preview_open` 把声明传进静帧探测，回执里是「按有意黑场放行」而不是 ⚠。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const { loadHtmlDocument, openBlackOf } = await import(resolve(HERE, '../lib/web-native/document.js'))
const { judgeFrameCoverage, summarizeCutCoverage } = await import(resolve(HERE, '../lib/web-native/frame-coverage.js'))
const { probePreviewStills } = await import(resolve(HERE, '../lib/web-native/preview-stills.js'))
const { defineWebNativeTools } = await import(resolve(HERE, '../lib/host-tools-web-native.js'))
const { parsePreviewResult } = await import(resolve(HERE, '../lib/web-preview-capture.js'))

const FLAT = { coverage: 0, background: 20, threshold: 18 }

// ── 1. 声明解析 ──

async function docOf(html) {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-openblack-'))
  const path = join(dir, 'index.html')
  await writeFile(path, html, 'utf8')
  try {
    return await loadHtmlDocument(path)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('data-open-black：body 上带理由 ⇒ 原样读出', async () => {
  const doc = await docOf('<!DOCTYPE html><html><body data-open-black="片头 0.4s 黑场转场" data-canvas="1920x1080"></body></html>')
  assert.equal(doc.declaredOpenBlack, '片头 0.4s 黑场转场')
})

test('data-open-black：空值 / true / 1 归一为「有意黑场」', async () => {
  for (const html of [
    '<html><body data-open-black></body></html>',
    '<html><body data-open-black=""></body></html>',
    '<html><body data-open-black="true"></body></html>',
    '<html><body data-open-black="1"></body></html>',
  ]) {
    const doc = await docOf(html)
    assert.equal(doc.declaredOpenBlack, '有意黑场', html)
  }
})

test('data-open-black：false / 0 不算声明；非 body/html 元素上的属性不算声明', async () => {
  assert.equal((await docOf('<html><body data-open-black="false"></body></html>')).declaredOpenBlack, undefined)
  assert.equal((await docOf('<html><body data-open-black="0"></body></html>')).declaredOpenBlack, undefined)
  assert.equal((await docOf('<html><body><div data-open-black="黑场"></div></body></html>')).declaredOpenBlack, undefined)
  assert.equal(openBlackOf([]), undefined)
})

// ── 2. 首帧判定 ──

test('judgeFrameCoverage：未声明照旧告警（不改变判据）', () => {
  const verdict = judgeFrameCoverage(FLAT, '首帧')
  assert.equal(verdict.ok, false)
  assert.equal(verdict.declared, undefined)
  assert.match(verdict.note, /^⚠ 首帧有效像素只有 0\.0%/u)
})

test('judgeFrameCoverage：声明 data-open-black 后低于阈值也放行（declared:true）', () => {
  const verdict = judgeFrameCoverage(FLAT, '首帧', { openBlack: '片头黑场转场' })
  assert.equal(verdict.ok, true)
  assert.equal(verdict.declared, true)
  assert.match(verdict.note, /页面已声明 `data-open-black`（片头黑场转场），按有意黑场放行/u)
  assert.doesNotMatch(verdict.note, /^⚠/u)
})

test('judgeFrameCoverage：有内容时声明不影响正常通过文案', () => {
  const verdict = judgeFrameCoverage({ coverage: 0.3, background: 20, threshold: 18 }, '首帧', { openBlack: '片头黑场' })
  assert.equal(verdict.ok, true)
  assert.equal(verdict.declared, undefined)
  assert.match(verdict.note, /首帧有效像素 30\.0%/u)
})

// ── 3. 切点汇总 ──

test('summarizeCutCoverage：切后那一镜声明了 open-black ⇒ 该切点按声明放行、整体仍通过', () => {
  const summary = summarizeCutCoverage([6, 17, 28], [0.4, 0.001, 0.5], { openBlack: [false, true, false] })
  assert.equal(summary.ok, true)
  assert.deepEqual(summary.blank, [])
  assert.equal(summary.declared.length, 1)
  assert.equal(summary.declared[0].cut, 17)
  assert.match(summary.note, /全部通过/u)
  assert.match(summary.note, /另有 1 处已声明 data-open-black 有意黑场：17\.0s 0\.1%，按声明放行/u)
})

test('summarizeCutCoverage：未声明切点照旧判不通过（声明不能顺带放行别的切点）', () => {
  const summary = summarizeCutCoverage([6, 17, 28], [0.001, 0.001, 0.5], { openBlack: [false, true, false] })
  assert.equal(summary.ok, false)
  assert.equal(summary.blank.length, 1)
  assert.equal(summary.blank[0].cut, 6)
  assert.equal(summary.declared.length, 1)
  assert.match(summary.note, /1 个压黑/u)
  assert.match(summary.note, /已声明 data-open-black 有意黑场/u)
})

// ── 4. 静帧探测与工具回执 ──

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

/** 32×32 全黑 PNG（有效像素 0%）。 */
function blackPng() {
  const width = 32
  const height = 32
  const rows = []
  for (let y = 0; y < height; y += 1) {
    const row = [0]
    for (let x = 0; x < width; x += 1) row.push(0, 0, 0, 255)
    rows.push(...row)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function fakeWindow(png) {
  let destroyed = false
  return {
    get destroyed() { return destroyed },
    async load() {},
    setZoom() {},
    async evaluate(script) {
      if (script.includes('__wn.ready()')) return true
      if (script.includes('__wn.geometry()')) return JSON.stringify({ innerWidth: 1080, innerHeight: 1920, dpr: 1 })
      const seek = /window\.__wn\.seek\((\d+)/u.exec(script)
      if (seek !== null) return JSON.stringify({ ok: true, frame: Number(seek[1]), driftMs: 0, animations: 1 })
      return undefined
    },
    async captureBitmap() { return new Uint8Array(0) },
    async captureSize() { return { width: 1080, height: 1920 } },
    async capturePng() { return png },
    async capturePngScaled() { return png },
    destroy() { destroyed = true },
  }
}

test('probePreviewStills：传了 openBlack ⇒ 首帧全黑判为声明放行，不再 ⚠', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-openblack-'))
  try {
    const outcome = await probePreviewStills({
      projectDir,
      projectId: 'p1',
      shotId: 'S1-Sh1',
      canvas: { width: 1080, height: 1920 },
      fps: 30,
      shotSeconds: 4,
      openBlack: '片头黑场转场',
      shellUrl: 'http://127.0.0.1:43219/canvas-studio/web-native-shell/p1/S1-Sh1?w=1080&h=1920',
    }, { createWindow: () => fakeWindow(blackPng()), displayDpr: 1, sleep: async () => {} })
    assert.equal(outcome.ok, true)
    assert.equal(outcome.coverageVerdict.ok, true)
    assert.equal(outcome.coverageVerdict.declared, true)
    assert.doesNotMatch(outcome.coverageVerdict.note, /^⚠/u)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('web_preview_open：页面声明 data-open-black 后，回执首帧自检为「按有意黑场放行」', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-openblack-'))
  try {
    const dir = join(projectDir, 'web-native', 'shot-v')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'index.html'),
      '<!DOCTYPE html><html><head><style>html,body{width:1080px;height:1920px;margin:0}</style></head>'
      + '<body data-canvas="1080x1920" data-shot-seconds="4" data-open-black="片头黑场转场"></body></html>', 'utf8')
    let seenOpenBlack
    const tool = defineWebNativeTools({
      registry: { projectDir: () => projectDir, readCanvas: async () => ({ version: 1, nodes: [] }) },
      resolveProjectId: async () => 'p1',
      port: 43219,
      previewStills: async (request) => {
        seenOpenBlack = request.openBlack
        return probePreviewStills(request, { createWindow: () => fakeWindow(blackPng()), displayDpr: 1, sleep: async () => {} })
      },
    }).find((entry) => entry.name === 'web_preview_open')
    const out = await tool.execute({ shotId: 'shot-v' }, { agent: { session: { header: { cwd: '/tmp' } } }, signal: { aborted: false } })
    assert.equal(seenOpenBlack, '片头黑场转场', '声明必须传进静帧探测')
    assert.match(out.text, /首帧自检：首帧有效像素 0\.0%.*页面已声明 `data-open-black`（片头黑场转场），按有意黑场放行/u)
    assert.doesNotMatch(out.text, /首帧自检：⚠/u)
    assert.ok(parsePreviewResult([{ type: 'text', text: out.text }]) !== null)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})
