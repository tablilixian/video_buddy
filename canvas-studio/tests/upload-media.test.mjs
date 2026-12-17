/**
 * CV-241 Step 2：`POST /canvas-studio/upload-media` 端点契约 + `saveLocalAssetBytes`。
 *
 * 钉四件事：
 * 1. **行为**（`saveLocalAssetBytes`）：白名单落盘、未知扩展拒绝、空 body 拒绝、
 *    **零 Drama 调用**（不 promote）。
 * 2. **接线**（读源码）：路由存在、octet-stream、分类型限额（MEDIA_UPLOAD_LIMITS）、
 *    超限 413、未知扩展 400、成功回 {url, assetFile}、路由内不得出现 promoteAssetFile。
 * 3. **限额同源**：路由引用的限额表 = `MEDIA_UPLOAD_LIMITS`（不另抄字面量）。
 * 4. **api 层哑管道**：`uploadStudioMedia` 走 octet-stream，不做 classifyFile。
 *
 * ⚠️ 接线断言用「读源码 + 剥注释」（与 media-upload-wiring 同一手法）——
 *    产品注释不要写出块注释起始序列。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { dirname, join as pathJoin } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadAssetHistory } from '../lib/asset-history.js'
import { saveLocalAssetBytes, saveLocalAssetFromFile } from '../lib/generate.js'
import { MEDIA_UPLOAD_LIMITS } from '../lib/media-extension.js'
import { receiveUploadToTemp } from '../lib/upload-body.js'

const here = dirname(fileURLToPath(import.meta.url))
const readSource = (relative) => readFileSync(pathJoin(here, relative), 'utf8')
const codeOnly = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

const ROUTES = codeOnly(readSource('../src/routes.ts'))
const API = codeOnly(readSource('../src/client/api.ts'))

/** 打桩 fetch：记录一切 Drama 调用（upload / promote / generate）。 */
function stubFetch() {
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET' })
    return { ok: true, status: 200, json: async () => ({ filename: 'ref.png' }), text: async () => '' }
  }
  return calls
}

function stubRegistry(assetsDir) {
  return {
    list: async () => [{ id: 'p1', name: 'P1', dir: assetsDir, createdAt: 1 }],
    assetsDir: () => assetsDir,
  }
}

// ── 行为：saveLocalAssetBytes ────────────────────────────────────────────────

test('CV-241 saveLocalAssetBytes：四类白名单落盘 + 同源 URL + assetFile', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-upload-media-'))
  try {
    const calls = stubFetch()
    const cases = [
      ['shot.PNG', /\.png$/u],
      ['track.mp3', /\.mp3$/u],
      ['notes.txt', /\.txt$/u],
      ['doc.md', /\.md$/u],
    ]
    for (const [name, pattern] of cases) {
      const result = await saveLocalAssetBytes(stubRegistry(dir), 'p1', name, Buffer.from([1, 2, 3]))
      assert.match(result.assetFile, pattern, `${name} 后缀不匹配: ${result.assetFile}`)
      assert.match(result.url, /^\/canvas-studio\/assets\/p1\//u, `${name} URL 应同源`)
    }
    assert.equal(
      calls.filter((c) => c.url.includes('/upload') || c.url.includes('/promote')).length,
      0,
      `saveLocalAssetBytes 不得触发 Drama 上传/promote，实际: ${JSON.stringify(calls)}`,
    )
    const files = await readdir(dir)
    // CV-246：history.json 是结构文件（产物历史登记），不计入产物数。
    const artifacts = files.filter((name) => name !== 'history.json')
    assert.equal(artifacts.length, cases.length, `应落 ${cases.length} 个文件: ${artifacts.join(',')}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-241 saveLocalAssetBytes：未知扩展 / 空 body 拒绝且不写盘', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-upload-media-rej-'))
  try {
    stubFetch()
    await assert.rejects(
      () => saveLocalAssetBytes(stubRegistry(dir), 'p1', 'payload.exe', Buffer.from([1])),
      (err) => err.code === 'CS-USER-ERR' && /不支持的文件类型/u.test(err.message),
      '未知扩展名必须 CS-USER-ERR',
    )
    await assert.rejects(
      () => saveLocalAssetBytes(stubRegistry(dir), 'p1', 'noextension', Buffer.from([1])),
      (err) => err.code === 'CS-USER-ERR',
      '无扩展名必须拒绝',
    )
    await assert.rejects(
      () => saveLocalAssetBytes(stubRegistry(dir), 'p1', 'empty.txt', Buffer.alloc(0)),
      (err) => err.code === 'CS-USER-ERR' && /为空/u.test(err.message),
      '空 body 必须拒绝',
    )
    const files = await readdir(dir)
    assert.equal(files.length, 0, `拒绝时不得写盘: ${files.join(',')}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ── 行为：saveLocalAssetFromFile（P1-2 大文件流式落盘） ──────────────────────

test('P1-2 saveLocalAssetFromFile：文件复制落盘 + 源文件保留 + 资产历史记 size', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-upload-media-file-'))
  const srcDir = await mkdtemp(join(tmpdir(), 'cs-upload-src-'))
  try {
    const calls = stubFetch()
    const source = join(srcDir, 'film.mp4')
    const payload = Buffer.alloc(1024 * 1024 + 7, 7)
    await writeFile(source, payload)
    const result = await saveLocalAssetFromFile(stubRegistry(dir), 'p1', 'film.mp4', source)
    assert.match(result.assetFile, /\.mp4$/u, '后缀取自 name')
    assert.equal(result.url, `/canvas-studio/assets/p1/${result.assetFile}`)
    const copied = await readFile(join(dir, result.assetFile))
    assert.equal(copied.length, payload.length, '落盘字节数必须与源文件一致')
    assert.ok(copied.equals(payload), '落盘内容必须与源文件逐字节一致')
    assert.equal((await stat(source)).size, payload.length, '源文件必须保留（不移动、不改动）')
    assert.equal(calls.length, 0, '落盘不得触发任何远端请求')
    const history = await loadAssetHistory(stubRegistry(dir), 'p1')
    assert.equal(history.entries.length, 1, '必须进资产历史')
    assert.equal(history.entries[0].file, result.assetFile)
    assert.equal(history.entries[0].tool, 'upload')
    assert.equal(history.entries[0].size, payload.length, '资产历史 size 取源文件 stat 真值')
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(srcDir, { recursive: true, force: true })
  }
})

test('P1-2 saveLocalAssetFromFile：未知扩展 / 源文件缺失 / 空源文件拒绝且不写盘', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-upload-media-file-rej-'))
  const srcDir = await mkdtemp(join(tmpdir(), 'cs-upload-src-rej-'))
  try {
    stubFetch()
    const empty = join(srcDir, 'empty.mp4')
    await writeFile(empty, Buffer.alloc(0))
    await assert.rejects(
      () => saveLocalAssetFromFile(stubRegistry(dir), 'p1', 'payload.exe', empty),
      (err) => err.code === 'CS-USER-ERR' && /不支持的文件类型/u.test(err.message),
      '未知扩展必须 CS-USER-ERR',
    )
    await assert.rejects(
      () => saveLocalAssetFromFile(stubRegistry(dir), 'p1', 'film.mp4', join(srcDir, 'nope.mp4')),
      (err) => err.code === 'CS-USER-ERR' && /不存在或不可读/u.test(err.message),
      '源文件缺失必须 CS-USER-ERR',
    )
    await assert.rejects(
      () => saveLocalAssetFromFile(stubRegistry(dir), 'p1', 'empty.mp4', empty),
      (err) => err.code === 'CS-USER-ERR' && /为空/u.test(err.message),
      '空源文件必须拒绝',
    )
    const files = (await readdir(dir)).filter((name) => name !== 'history.json')
    assert.equal(files.length, 0, `拒绝时不得写盘: ${files.join(',')}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(srcDir, { recursive: true, force: true })
  }
})

test('P1-2 receiveUploadToTemp：流式落临时文件 + 超限中止并清理', async () => {
  const ok = await receiveUploadToTemp(Readable.from([Buffer.from('abc'), Buffer.from('def')]), new AbortController().signal, 1024)
  try {
    assert.equal(ok.bytes, 6, '字节数按实际收到统计')
    assert.equal((await readFile(ok.path)).toString(), 'abcdef', '临时文件内容必须完整')
  } finally {
    await ok.cleanup()
  }
  assert.equal(await stat(ok.path).catch(() => null), null, 'cleanup 后临时文件必须删除')

  await assert.rejects(
    () => receiveUploadToTemp(Readable.from([Buffer.alloc(8), Buffer.alloc(8)]), new AbortController().signal, 10),
    (err) => /body too large/u.test(err.message),
    '超限必须中止并带 body too large 文案（路由映射 413）',
  )
})

// ── 接线：路由与 api ─────────────────────────────────────────────────────────

test('CV-241 upload-media 路由：octet-stream + 分类型限额 + 413/400 + 无 promote', () => {
  assert.match(ROUTES, /ROUTE_UPLOAD_MEDIA = '\/canvas-studio\/upload-media'/,
    '必须有 upload-media 路由常量')
  const mediaRoute = ROUTES.slice(
    ROUTES.indexOf('path: ROUTE_UPLOAD_MEDIA'),
    ROUTES.indexOf('path: ROUTE_UPLOAD,'),
  )
  assert.ok(mediaRoute.length > 0, 'upload-media 路由注册必须存在')
  // Query 形态
  assert.match(mediaRoute, /searchParams\.get\('projectId'\)/, '必须读 projectId query')
  assert.match(mediaRoute, /searchParams\.get\('name'\)/, '必须读 name query')
  // 分类 + 限额同源
  assert.match(mediaRoute, /classifyFile\(name\)/, '必须按扩展名分类')
  assert.match(mediaRoute, /MEDIA_UPLOAD_LIMITS\[kind\]/, '限额必须取自 MEDIA_UPLOAD_LIMITS（不另抄字面量）')
  assert.match(mediaRoute, /receiveUploadToTemp\(req, controller\.signal, limit\)/, '必须用流式落盘 receiveUploadToTemp + 分类型 limit（512MB 不整包进内存）')
  // 失败路径
  assert.match(mediaRoute, /413/, '超限必须回 413')
  assert.match(mediaRoute, /不支持的文件类型/, '未知扩展必须给中文 400')
  assert.match(mediaRoute, /body too large/, '流式超限必须识别并转 413')
  // 成功句柄
  assert.match(mediaRoute, /saveLocalAssetFromFile\(/, '必须调 saveLocalAssetFromFile 从临时文件落盘')
  assert.match(mediaRoute, /assetFile: result\.assetFile/, '成功响应必须带 assetFile')
  // §5.4 不变量：上传路由内不得 promote
  assert.doesNotMatch(mediaRoute, /promoteAssetFile\(/,
    'upload-media 路由不得调用 promoteAssetFile（惰性提升）')
  // octet-stream 客户端接线
  assert.match(API, /uploadStudioMedia/, 'api.ts 必须导出 uploadStudioMedia')
  assert.match(API, /\/canvas-studio\/upload-media\?/, 'uploadStudioMedia 必须打到 upload-media')
  assert.match(API, /'content-type': 'application\/octet-stream'/, '必须是 octet-stream')
  assert.doesNotMatch(
    API.slice(API.indexOf('export async function uploadStudioMedia'), API.indexOf('export async function uploadStudioVideo')),
    /classifyFile/,
    'api 层是哑管道，不得在客户端分类',
  )
})

test('CV-241 限额表：路由可见的 MEDIA_UPLOAD_LIMITS 与 Q2 拍板一致', () => {
  assert.equal(MEDIA_UPLOAD_LIMITS.image, 16 * 1024 * 1024, 'image 16MB')
  assert.equal(MEDIA_UPLOAD_LIMITS.audio, 32 * 1024 * 1024, 'audio 32MB')
  assert.equal(MEDIA_UPLOAD_LIMITS.text, 5 * 1024 * 1024, 'text 5MB')
  assert.equal(MEDIA_UPLOAD_LIMITS.video, 512 * 1024 * 1024, 'video 512MB')
  // 路由必须 import 这张表（防「路由里另写一份上限」）
  assert.match(ROUTES, /MEDIA_UPLOAD_LIMITS/, 'routes.ts 必须引用 MEDIA_UPLOAD_LIMITS')
})
