/**
 * CV-479（2026-11-28 审查批）：`POST /canvas-studio/generate` 路由层的 G1 **行为**断言。
 *
 * 为什么要有这个文件：billing-gate.test.mjs 里对该接线的断言是**源码文本**守卫——
 * 仓库自己的审查报告（code-review-2026-11-24-to-27.md）把「接线层零行为断言」点名为
 * P0-2（spot 边渲边传）的根因模式：文档说 A、单测说 A、链路实际是 B。本文件用真 HTTP +
 * 真 ProjectRegistry + 真路由注册把这条接线的**行为**钉死：
 *  ① 余额 0 ⇒ 400 + code CS-BILL-001，且**零业务请求**（gate 先于 generateAsset）；
 *  ② 余额 > 0 ⇒ 请求穿过 gate（后续失败是业务原因，不是 CS-BILL-001）。
 *
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerStudioRoutes } from '../lib/routes.js'
import { ProjectRegistry } from '../lib/projects.js'
import { installAccountState, notifyAuthCleared, refreshCredits } from '../lib/account-state.js'
import { setAuthSession, clearAuthSession, setDramaAuthRequired } from '../lib/auth-session.js'

let harness = null
let fetchCalls = []

function stubFetch(handler) {
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url: String(url) })
    return handler(url, init)
  }
  return () => { globalThis.fetch = original }
}

function resetAll() {
  clearAuthSession()
  notifyAuthCleared()
  setDramaAuthRequired(false)
  fetchCalls = []
}

async function startHarness() {
  const root = await mkdtemp(join(tmpdir(), 'cs-route-g1-'))
  const routes = []
  let port = 0
  const ctx = {
    webServer: { port, register: (route) => { routes.push(route); return () => {} } },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  }
  const registry = new ProjectRegistry(root)
  const project = await registry.create('route-g1-test')
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    // generate 是 **exact** 路由（billing 是 prefix）——两种命中形态都支持。
    const exact = routes.find((candidate) => candidate.kind === 'exact' && candidate.path === path)
    const prefix = routes
      .filter((candidate) => candidate.kind === 'prefix' && path.startsWith(candidate.path))
      .sort((a, b) => b.path.length - a.path.length)[0]
    const route = exact ?? prefix
    if (route === undefined) {
      res.statusCode = 404
      res.end('{"error":"no route"}')
      return
    }
    void route.handler(req, res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = server.address().port
  ctx.webServer.port = port
  const dispose = registerStudioRoutes(ctx, registry, {})
  return { server, port, dispose, root, registry, projectId: project.id }
}

function call({ body }) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = httpRequest({
      host: '127.0.0.1',
      port: harness.port,
      method: 'POST',
      path: '/canvas-studio/generate',
      agent: false,
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        origin: `http://127.0.0.1:${String(harness.port)}`,
        host: `127.0.0.1:${String(harness.port)}`,
      },
    }, (res) => {
      let data = ''
      res.on('data', (chunk) => { data += chunk })
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }) } catch (error) { reject(error) }
      })
    })
    req.on('error', reject)
    req.end(payload)
  })
}

function balanceOf(available) {
  return { available_balance: available, frozen_balance: 0, currency: 'CNY', lots: null }
}

function installCreditsDeps() {
  installAccountState({
    enabled: () => true,
    businessApiBase: () => 'http://business.test',
    device: { deviceId: () => 'dev-1', platform: () => 'darwin', appVersion: () => '1.0.0' },
    log: { info() {}, warn() {}, error() {}, debug() {} },
    onSessionToken: () => {},
    onCatalogChanged: () => {},
  })
}

async function seedBalance(available) {
  installCreditsDeps()
  setAuthSession({ accessToken: 'tok-route-g1', expiresAt: null, userId: 'u-1', email: null })
  const restore = stubFetch(async () => new Response(JSON.stringify(balanceOf(available)), {
    status: 200, headers: { 'content-type': 'application/json' },
  }))
  try {
    await refreshCredits()
  } finally {
    restore()
  }
}

before(async () => {
  harness = await startHarness()
})

after(async () => {
  harness?.dispose?.()
  harness?.server?.close()
  await rm(harness?.root ?? '', { recursive: true, force: true }).catch(() => {})
  resetAll()
})

test('CV-479 ①：余额 0 ⇒ 路由返回 400 + CS-BILL-001，且 generateAsset 未发出任何业务请求', async () => {
  resetAll()
  setDramaAuthRequired(true)
  await seedBalance(0)
  const restore = stubFetch(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }))
  try {
    const result = await call({ body: { tool: 'image_generate', projectId: harness.projectId, params: { prompt: '测试' } } })
    assert.equal(result.status, 400)
    assert.equal(result.body.code, 'CS-BILL-001', `必须被 G1 拦：${JSON.stringify(result.body)}`)
    const paid = fetchCalls.filter((c) => !c.url.includes('/billing/') && !c.url.includes('business.test/v1/credits'))
    assert.equal(paid.length, 0, `gate 必须先于 generateAsset（业务请求零调用）：${JSON.stringify(paid)}`)
  } finally {
    restore()
  }
})

test('CV-479 ②：余额 > 0 ⇒ 请求穿过 gate（后续失败是业务原因）', async () => {
  resetAll()
  setDramaAuthRequired(true)
  await seedBalance(50)
  const restore = stubFetch(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }))
  try {
    const result = await call({ body: { tool: 'image_generate', projectId: harness.projectId, params: { prompt: '测试' } } })
    assert.notEqual(result.body.code, 'CS-BILL-001', `余额充足不许被 G1 拦：${JSON.stringify(result.body)}`)
  } finally {
    restore()
  }
})
