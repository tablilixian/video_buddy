/**
 * `web_preview_open` 的**工具层**回执（不需要 Electron / 不需要真渲染）。
 *
 * ## 为什么这条测试必须在工具层
 *
 * 弹层能看到的全部事实都来自这一段回执文本 + URL（`web-preview-capture.ts` 只解析文本）。
 * 所以「画幅是多少 / 这一镜共几帧」这个决定如果发生在别处（或者干脆写死 1920×1080、90 帧），
 * 弹层就只能照着错的事实渲染：
 *
 * - 竖屏镜（1080×1920）被塞进横屏 shell ⇒ 画面裁掉下半截，而渲染侧的几何断言照样过；
 * - 超过 3s 的镜滑块只能拖到第 90 帧，`atFrame: 200` 被钳成 89 —— 回执说的位置与画面不一致。
 *
 * 这两条都只能靠「页面声明两侧同源」根除，所以判据钉在**工具真的吐了什么**上。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const { defineWebNativeTools } = await import(resolve(HERE, '../lib/host-tools-web-native.js'))
const { parsePreviewResult } = await import(resolve(HERE, '../lib/web-preview-capture.js'))

const PORT = 43219

function toolsFor(projectDir) {
  return defineWebNativeTools({
    registry: {
      projectDir: () => projectDir,
      readCanvas: async () => ({ version: 1, nodes: [] }),
    },
    resolveProjectId: async () => 'p1',
    port: PORT,
  })
}

const exec = () => ({ agent: { session: { header: { cwd: '/tmp' } } }, signal: { aborted: false } })

async function writePage(projectDir, shotId, html) {
  const dir = join(projectDir, 'web-native', shotId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'index.html'), html, 'utf8')
  await writeFile(join(dir, 'data.json'), '{"title":"竖屏"}\n', 'utf8')
}

const verticalPage = (seconds) =>
  '<!DOCTYPE html><html><head><style>html,body{width:1080px;height:1920px;margin:0}</style></head>'
  + `<body data-canvas="1080x1920"${seconds === undefined ? '' : ` data-shot-seconds="${String(seconds)}"`}></body></html>`

async function previewOf(projectDir, args) {
  const tool = toolsFor(projectDir).find((entry) => entry.name === 'web_preview_open')
  assert.ok(tool !== undefined, 'web_preview_open 必须存在')
  const out = await tool.execute(args, exec())
  assert.equal(typeof out.text, 'string')
  const request = parsePreviewResult([{ type: 'text', text: out.text }])
  assert.ok(request !== null, `回执解析不出预览请求：${out.text}`)
  return { text: out.text, request }
}

test('web_preview_open：竖屏镜按页面声明拼 URL（不是写死的 1920×1080）', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-preview-tool-'))
  try {
    await writePage(projectDir, 'shot-v', verticalPage(4))
    const { text, request } = await previewOf(projectDir, { shotId: 'shot-v' })
    assert.equal(request.width, 1080, '画幅必须来自 data-canvas')
    assert.equal(request.height, 1920)
    assert.match(request.url, /w=1080&h=1920/u, 'shell URL 的画幅必须与页面一致（否则画面被裁）')
    assert.match(text, /画幅：1080×1920/u)
    assert.match(text, /页面声明/u, '回执要说清画幅来自哪里')
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('web_preview_open：帧数/帧率进 URL（4s@30fps ⇒ 120 帧），atFrame 按真实帧数钳制', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-preview-tool-'))
  try {
    await writePage(projectDir, 'shot-v', verticalPage(4))
    const { text, request } = await previewOf(projectDir, { shotId: 'shot-v', atFrame: 500 })
    assert.equal(request.frames, 120, '帧数 = floor(4s × 30fps)')
    assert.equal(request.fps, 30)
    assert.equal(request.frame, 119, 'atFrame 超尾帧必须钳到最后帧，而不是钳到 89')
    assert.match(text, /共 120 帧 @ 30fps/u)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('web_preview_open：页面没写 data-shot-seconds 时不编帧数（回执说清滑块限制）', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-preview-tool-'))
  try {
    await writePage(projectDir, 'shot-v', verticalPage(undefined))
    const { text, request } = await previewOf(projectDir, { shotId: 'shot-v' })
    assert.equal(request.frames, undefined, '没有声明就不许发明帧数')
    assert.doesNotMatch(request.url, /frames=/u)
    assert.match(text, /data-shot-seconds/u, '回执要告诉模型补哪一项才能精确预览')
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})
