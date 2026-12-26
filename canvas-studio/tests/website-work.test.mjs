/**
 * 网页作品（kind='web'）独立路线：上传端点 + 静态下发 + 沙箱/动作槽契约。
 *
 * 钉住「这条路线是新增、独立」的几件事：
 * 1. `POST /canvas-studio/upload-website` 只收 `.html/.htm`（octet-stream），落
 *    `<project>/websites/<webId>/index.html`，回 `{ url, webId }`；GET / 跨源 / 超限
 *    分别 405 / 403 / 413。
 * 2. `GET /canvas-studio/websites/<projectId>/<webId>/*` 按扩展名给 Content-Type，
 *    带独立作品 CSP（本地源写死 `http://127.0.0.1:<port>`，**不是 'self'**；
 *    connect-src 不给本地 http）；路径穿越被拒；表外扩展 octet-stream + nosniff。
 * 3. 节点动作槽：web 节点不出现 reference；preview 只在 `webPage` 能力打开且
 *    url 存在、非 loading 时出现。
 * 4. 弹层接线：WebPageModal 的 iframe 沙箱**不得**含 allow-same-origin。
 *
 * 运行：corepack yarn workspace canvas-studio build && corepack yarn workspace canvas-studio test:smoke
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { registerStudioRoutes } from '../lib/routes.js'
import { nodeActionSlots } from '../lib/node-action-slots.js'
import { isWebFile, WEB_UPLOAD_LIMIT, WEB_ACCEPT_ATTRIBUTE } from '../lib/media-extension.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const readSrc = (rel) => readFileSync(resolve(HERE, '../src', rel), 'utf8')

let harness = null

async function startHarness() {
  const root = await mkdtemp(join(tmpdir(), 'cs-website-'))
  const registry = {
    list: async () => [{ id: 'p1', name: 'P1', dir: root, createdAt: 1 }],
    getProject: async (id) => (id === 'p1' ? { id: 'p1', name: 'P1', dir: root, createdAt: 1 } : null),
    websitesDir: () => join(root, 'websites'),
    assetsDir: () => join(root, 'assets'),
    readCanvas: async () => ({ version: 4, nodes: [] }),
    writeCanvas: async () => {},
    sweepOnceForCurrentRoot: async () => 0,
  }
  const routes = []
  const ctx = {
    webServer: {
      port: 0,
      register: (route) => {
        routes.push(route)
        return () => {}
      },
    },
    logger: { warn() {}, info() {}, error() {} },
  }
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    let route = null
    for (const entry of routes) {
      if (entry.kind === 'exact') {
        if (pathname === entry.path) route = entry
      } else if (entry.kind === 'prefix') {
        if (pathname === entry.path || pathname.startsWith(`${entry.path}/`)) {
          if (route == null || entry.path.length > route.path.length) route = entry
        }
      }
    }
    if (route == null) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    Promise.resolve(route.handler(req, res)).catch(() => {
      if (!res.writableEnded) {
        res.statusCode = 500
        res.end()
      }
    })
  })
  await new Promise((done) => { server.listen(0, '127.0.0.1', done) })
  ctx.webServer.port = server.address().port
  const dispose = registerStudioRoutes(ctx, registry, {})
  return {
    root,
    port: ctx.webServer.port,
    async close() {
      dispose()
      server.closeIdleConnections?.()
      server.closeAllConnections?.()
      await new Promise((done) => { server.close(done) })
      await rm(root, { recursive: true, force: true })
    },
  }
}

const MIME = 'application/octet-stream'

async function upload(name, body, headers = {}) {
  const query = new URLSearchParams({ projectId: 'p1', name })
  return fetch(`http://127.0.0.1:${harness.port}/canvas-studio/upload-website?${query.toString()}`, {
    method: 'POST',
    headers: {
      'content-type': MIME,
      origin: `http://127.0.0.1:${harness.port}`,
      ...headers,
    },
    body,
  })
}

before(async () => { harness = await startHarness() })
after(async () => { if (harness != null) await harness.close() })

test('upload-website：.html 落 websites/<webId>/index.html，回 { url, webId }', async () => {
  const html = '<!doctype html><html><body><canvas id="c"></canvas><script>/* hi */</script></body></html>'
  const response = await upload('pelican.html', html)
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.match(payload.url, /^\/canvas-studio\/websites\/p1\/[0-9a-f-]{36}\/index\.html$/u)
  assert.equal(typeof payload.webId, 'string')
  const disk = await readFile(join(harness.root, 'websites', payload.webId, 'index.html'), 'utf8')
  assert.equal(disk, html)
})

test('upload-website：只收网页、拒绝跨源与错误方法', async () => {
  const badExt = await upload('notes.txt', 'hello')
  assert.equal(badExt.status, 400)
  const empty = await upload('empty.html', '')
  assert.equal(empty.status, 400)
  // 与既有 upload 路由同一条校验顺序：requestAllowed 先过（loopback），mutationAllowed
  // 再核 Origin host == authority → 失败回 405（「requires a local same-origin POST」）。
  const crossSite = await upload('x.html', '<p>x</p>', { origin: 'http://evil.example' })
  assert.equal(crossSite.status, 405)
  const noOrigin = await upload('y.html', '<p>y</p>', { origin: 'null' })
  assert.equal(noOrigin.status, 405)
  const wrongMethod = await fetch(
    `http://127.0.0.1:${harness.port}/canvas-studio/upload-website?projectId=p1&name=a.html`,
    { headers: { origin: `http://127.0.0.1:${harness.port}` } },
  )
  assert.equal(wrongMethod.status, 405)
})

test('upload-website：body 超限回 413（WEB_UPLOAD_LIMIT）', async () => {
  // fetch 会自动带 content-length = body 长度；路由在流式读入前先按声明长度拒。
  const response = await upload('huge.html', Buffer.alloc(WEB_UPLOAD_LIMIT + 1))
  assert.equal(response.status, 413)
})

test('websites GET：200 + 作品 CSP（写死本地源、不给 self、connect-src 无本地 http）', async () => {
  const html = '<!doctype html><html><body>ok</body></html>'
  const uploaded = await (await upload('page.htm', html)).json()
  const response = await fetch(`http://127.0.0.1:${harness.port}${uploaded.url}`)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  const csp = response.headers.get('content-security-policy') ?? ''
  assert.ok(csp.includes(`http://127.0.0.1:${harness.port}`), 'CSP 本地源必须是显式 origin（opaque origin 下 self 不匹配）')
  assert.ok(!csp.includes("'self'"), 'CSP 不得使用 self')
  assert.ok(csp.includes("default-src 'none'"))
  assert.ok(csp.includes('connect-src https: data: blob:'), 'connect-src 不给本地 http')
  assert.equal(await response.text(), html)
})

test('websites GET：opaque 沙箱 iframe 的跨站形态放行，带正常 Origin 的跨站仍 403', async () => {
  const uploaded = await (await upload('opaque.html', '<p>opaque</p>')).json()
  const url = `http://127.0.0.1:${harness.port}${uploaded.url}`
  // ① 文档导航：sandboxed iframe（无 allow-same-origin）→ cross-site、通常不带 Origin（真机「forbidden」那个形态）
  const doc = await fetch(url, { headers: { 'sec-fetch-site': 'cross-site' } })
  assert.equal(doc.status, 200)
  // ② CORS 模式子资源：cross-site + Origin: null
  const nullOrigin = await fetch(url, { headers: { 'sec-fetch-site': 'cross-site', origin: 'null' } })
  assert.equal(nullOrigin.status, 200)
  // ③ 带正常 Origin 的跨站仍拒（不是把 cross-site 整个放开）
  const evil = await fetch(url, { headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' } })
  assert.equal(evil.status, 403)
})

test('websites GET：路径穿越 / 非法 webId / 非 GET 被拒', async () => {
  const uploaded = await (await upload('t.html', '<p>t</p>')).json()
  const webId = uploaded.url.split('/')[4]
  const traversal = await fetch(
    `http://127.0.0.1:${harness.port}/canvas-studio/websites/p1/${webId}/..%2f..%2fcanvas.json`,
  )
  assert.ok([400, 403].includes(traversal.status), `路径穿越应被拒，实际 ${traversal.status}`)
  const badId = await fetch(`http://127.0.0.1:${harness.port}/canvas-studio/websites/p1/bad_id/index.html`)
  assert.equal(badId.status, 400)
  const post = await fetch(`http://127.0.0.1:${harness.port}${uploaded.url}`, { method: 'POST' })
  assert.equal(post.status, 405)
  const missing = await fetch(
    `http://127.0.0.1:${harness.port}/canvas-studio/websites/p1/${webId}/nope.js`,
  )
  assert.equal(missing.status, 404)
})

test('web 扩展名白名单：isWebFile / accept / 限额', () => {
  assert.equal(isWebFile('a.html'), true)
  assert.equal(isWebFile('A.HTM'), true)
  assert.equal(isWebFile('a.js'), false)
  assert.equal(isWebFile('html'), false)
  assert.ok(WEB_ACCEPT_ATTRIBUTE.includes('.html') && WEB_ACCEPT_ATTRIBUTE.includes('.htm'))
})

test('节点动作槽：web 不进 reference；preview 只在 webPage 能力下出现', () => {
  const node = { id: 'w1', kind: 'web', url: '/canvas-studio/websites/p1/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/index.html' }
  const baseCaps = { retry: true, edit: true, reference: true, library: true, previewImage: true, playback: true, download: true }
  assert.deepEqual(nodeActionSlots(node, undefined, baseCaps), [], 'web 无 reference / download 等槽位')
  assert.deepEqual(nodeActionSlots(node, undefined, { ...baseCaps, webPage: true }), ['preview'])
  assert.deepEqual(nodeActionSlots(node, undefined, { ...baseCaps, webPage: false }), [])
})

test('WebPageModal：iframe 沙箱不含 allow-same-origin', () => {
  // 剥注释再断（注释里写了「绝不给 allow-same-origin」这句禁令本身）。
  const modal = readSrc('client/canvas/WebPageModal.tsx')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  assert.match(modal, /sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"/)
  assert.doesNotMatch(modal, /allow-same-origin/, '沙箱绝不给 allow-same-origin（保持 opaque origin）')
  assert.match(modal, /<iframe/)
  // 卡片是静态观感、iframe 只在弹层里：卡片本体不得渲染 iframe。
  const card = readSrc('client/canvas/CanvasNode.tsx')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  assert.doesNotMatch(card, /<iframe/, '画布卡片不得内嵌 iframe（只做静态呈现）')
})
