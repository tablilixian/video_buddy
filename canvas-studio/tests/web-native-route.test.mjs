// CV-500 / T-02：S1 渲染专用放行路由 `/canvas-studio/web-native/…` 的六项判据。
//
// 为什么这条路由必须单独存在：镜页跑在 `sandbox="allow-scripts"`（无 allow-same-origin）
// 的 iframe 里，opaque origin 下的子资源请求头是 `Origin: null` + `sec-fetch-site: cross-site`，
// 被 `studioAuthority()` 的 cross-site 判据直接 403，字体路由又不下发 ACAO ⇒ 字体 / 图片 /
// tokens.css 全部静默失败（需求文档 §5.5 的真机矩阵）。本路由是那条断言的唯一例外，
// 因此「开了哪些、还封着哪些」必须逐条钉死，不然它就是新开的一个面。
//
// 套路照 asset-range / library-route：假 ctx 捕获 handler + 真 http server 按 prefix 分发，
// 路径穿越、authority、content-type 全部走被测代码本身。
//
// 运行：corepack yarn workspace canvas-studio build && corepack yarn workspace canvas-studio test:smoke
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerStudioRoutes } from '../lib/routes.js'

const SANDBOX_HEADERS = { origin: 'null', 'sec-fetch-site': 'cross-site' }
const HTML = '<!DOCTYPE html><html><body>shot</body></html>'
// CV-500 P0-2：带 data-bind 占位符的样本页（`___` 是真机会话里进画面的那个占位符形态）。
const BINDING_HTML = '<!DOCTYPE html><html><body><h1 data-bind="headline">___</h1><p>static</p></body></html>'
const CSS = ':root{--wn-color-bg:#0b1220}'
const FONT_BYTES = Buffer.from('wOF2fake-font-bytes')
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const MP4_BYTES = Buffer.from('fake-mp4-bytes')
const SECRET = 'outside-the-shot-dir'

let harness = null

async function startHarness() {
  const root = await mkdtemp(join(tmpdir(), 'cs-webnative-route-'))
  // CV-500 P0-1：registry 记录的项目目录是标题 sanitize 目录（与 projectId 无关）。
  // 真机孤儿目录事故的形态：旧实现拿 projectId 当目录名，两边通道「口径一致地错」。
  // fixture 故意让目录名 ≠ projectId，并造两个 decoy 目录钉死「不按 projectId 回退」。
  const projectDir = join(root, '我的产品片')
  const shotDir = join(projectDir, 'web-native', 's1')
  await mkdir(join(shotDir, 'fonts'), { recursive: true })
  await writeFile(join(shotDir, 'index.html'), HTML)
  await writeFile(join(shotDir, 'tokens.css'), CSS)
  await writeFile(join(shotDir, 'data.json'), '{"title":"x"}')
  await writeFile(join(shotDir, 'pic.png'), PNG_BYTES)
  await writeFile(join(shotDir, 'clip.mp4'), MP4_BYTES)
  await writeFile(join(shotDir, 'evil.xyz'), 'unknown-extension')
  await writeFile(join(shotDir, 'fonts', 'noto-sans-sc-400.woff2'), FONT_BYTES)
  // CV-500 P0-2（下发时注入绑定）的四个样本镜：
  //   s2 = data.json 与 token 齐全 ⇒ 注入生效；
  //   s3 = data.json 坏 JSON ⇒ 原样下发（不 500）；
  //   s4 = data.json 缺 token ⇒ applyBindings 抛错被兜住，占位符可见；
  //   s5 = 根本没有 data.json ⇒ 原样下发。
  const bindingShotDir = join(projectDir, 'web-native', 's2')
  await mkdir(bindingShotDir, { recursive: true })
  await writeFile(join(bindingShotDir, 'index.html'), BINDING_HTML)
  await writeFile(join(bindingShotDir, 'data.json'), JSON.stringify({ headline: '128,000' }))
  const badJsonDir = join(projectDir, 'web-native', 's3')
  await mkdir(badJsonDir, { recursive: true })
  await writeFile(join(badJsonDir, 'index.html'), BINDING_HTML)
  await writeFile(join(badJsonDir, 'data.json'), 'not-json{')
  const missingTokenDir = join(projectDir, 'web-native', 's4')
  await mkdir(missingTokenDir, { recursive: true })
  await writeFile(join(missingTokenDir, 'index.html'), BINDING_HTML)
  await writeFile(join(missingTokenDir, 'data.json'), JSON.stringify({ unrelated: 1 }))
  const noDataDir = join(projectDir, 'web-native', 's5')
  await mkdir(noDataDir, { recursive: true })
  await writeFile(join(noDataDir, 'index.html'), BINDING_HTML)
  // decoy 1：projects/<projectId> 形态的目录（旧实现的错误落点）。里面放可识别假内容 ——
  // 若路由回退到按 projectId 拼路径，请求 /p1/s1/index.html 会拿到它而不是真页。
  const decoyDir = join(root, 'p1', 'web-native', 's1')
  await mkdir(decoyDir, { recursive: true })
  await writeFile(join(decoyDir, 'index.html'), 'DECOY-projects-fallback')
  // decoy 2：未注册项目 ghost 的**真 dirOf 回退位**（`projects/<id>`，与真 registry 的
  // 安全网同形）也摆在盘上 —— 请求必须 404，不许被猜出来；若实现回退到 dirOf，
  // 这个 decoy 内容会直接出现在响应里。
  const ghostDir = join(root, 'projects', 'ghost', 'web-native', 's1')
  await mkdir(ghostDir, { recursive: true })
  await writeFile(join(ghostDir, 'index.html'), 'DECOY-unregistered-project')
  // 软链逃逸样本：词法上在 shot 目录内，realpath 之后在外面。
  await writeFile(join(root, 'secret.html'), SECRET)
  await symlink(join(root, 'secret.html'), join(shotDir, 'escape.html'))

  const registry = {
    list: async () => [{ id: 'p1', name: 'P1', dir: projectDir, createdAt: 1 }],
    // 只会对 list() 里存在的项目被调用（routes.ts 的 projectDirOf 先判存在）。
    dirOf: (projectId) => (projectId === 'p1' ? projectDir : join(root, 'projects', projectId)),
    getProject: async () => ({ workflow: { mode: 'auto', state: 'idle' } }),
    get projectsRoot() {
      return root
    },
    assetsDir: () => join(root, 'assets'),
    readCanvas: async () => ({ version: 4, nodes: [] }),
    writeCanvas: async () => {},
    appendCanvasNode: async () => {},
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
    // 分发按**原始**路径匹配（只剥 query）：用 `new URL().pathname` 会把 `../` 归一化掉，
    // 穿越样本就变成「没匹配到路由」而不是「路由挡住了」——那是自欺欺人的绿。
    const rawUrl = req.url ?? '/'
    const queryAt = rawUrl.indexOf('?')
    const pathname = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt)
    let route = null
    for (const entry of routes) {
      if (entry.kind === 'exact') {
        if (pathname === entry.path && (route == null || entry.path.length > route.path.length)) route = entry
        continue
      }
      if (pathname !== entry.path && !pathname.startsWith(`${entry.path}/`)) continue
      if (route == null || entry.path.length > route.path.length) route = entry
    }
    if (route == null) {
      res.statusCode = 404
      res.end()
      return
    }
    Promise.resolve(route.handler(req, res)).catch(() => {
      if (!res.writableEnded) {
        res.statusCode = 500
        res.end()
      }
    })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  ctx.webServer.port = server.address().port
  const dispose = registerStudioRoutes(ctx, registry, {})
  return {
    root,
    port: ctx.webServer.port,
    async close() {
      dispose()
      server.closeIdleConnections?.()
      server.closeAllConnections?.()
      await new Promise((resolve) => { server.close(resolve) })
      await rm(root, { recursive: true, force: true })
    },
  }
}

async function call(path, { method = 'GET', headers = SANDBOX_HEADERS } = {}) {
  const response = await fetch(`http://127.0.0.1:${harness.port}${path}`, { method, headers })
  const buffer = Buffer.from(await response.arrayBuffer())
  return { status: response.status, headers: response.headers, buffer }
}

/**
 * 逐字节发原始路径。`fetch()` 会先按 URL 语义归一化 `../`，那样测的就不是路由的守卫而是
 * 客户端的归一化 —— 穿越样本必须走这条裸通道。
 */
async function callRaw(rawPath, headers = SANDBOX_HEADERS) {
  const { request } = await import('node:http')
  return await new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: harness.port, method: 'GET', path: rawPath, headers },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buffer: Buffer.concat(chunks) }))
      },
    )
    req.on('error', reject)
    req.end()
  })
}

before(async () => {
  harness = await startHarness()
})

after(async () => {
  if (harness != null) await harness.close()
})

// ── 判据 1：沙箱形态的请求放行，且响应头带 ACAO: null ──
test('判据 1：Origin: null + cross-site 的 GET 放行（200 / ACAO null / text/html）', async () => {
  const r = await call('/canvas-studio/web-native/p1/s1/index.html')
  assert.equal(r.status, 200, `沙箱 iframe 取镜页必须 200，实得 ${r.status}`)
  assert.equal(r.headers.get('access-control-allow-origin'), 'null', 'ACAO 必须是更严的 null（不是 *）')
  assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8')
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  // T-20 起：`.html` **下发时注入 seek runtime**（磁盘文件保持原样）。判据因此从
  // 「逐字节一致」改成「原文完整 + 末尾多一段 runtime」—— 其余类型仍然逐字节一致（判据 6）。
  const body = r.buffer.toString('utf8')
  assert.ok(body.startsWith('<!DOCTYPE html><html><body>shot'), `镜页原文必须完整下发，实得：${body.slice(0, 80)}`)
  assert.match(body, /<script data-wn-seek="1">/u, '下发时必须带 seek runtime（否则渲染窗口等不到 ready）')
  assert.match(body, /"s1"/u, 'runtime 要带 shotId（拒收别的镜的消息）')
  assert.ok(body.trimEnd().endsWith('</html>'), '注入不能把 </body></html> 吃掉')
})

test('判据 1b：HEAD 只要头不要体（渲染侧断言尺寸时会用）', async () => {
  const r = await call('/canvas-studio/web-native/p1/s1/index.html', { method: 'HEAD' })
  assert.equal(r.status, 200)
  // HEAD 的 content-length 必须是**注入后**的字节数（否则浏览器会按短了截断）。
  const get = await call('/canvas-studio/web-native/p1/s1/index.html')
  assert.equal(r.headers.get('content-length'), String(get.buffer.length))
  assert.ok(Number(r.headers.get('content-length')) > Buffer.byteLength(HTML), '注入后的长度必然大于原文件')
  assert.equal(r.buffer.length, 0)
})

// ── 判据 2：cross-site 且带**真实** origin ⇒ 403 ──
// 判据 2 相对需求文档 §15.1 的偏离：原文写「origin 为空或非 null 都 403」，但真机实测
// (`scripts/probe/web-native-route.probe.mjs` T-03) 证明 no-cors 子资源（`<img>` /
// `<link rel=stylesheet>`）**根本不带 Origin**，按原判据它们会全 403 ⇒ 图片与 tokens.css
// 静默失败。故收在「真实 origin 一律拒」这一侧。见 `CV-500-执行记录.md` M-02。
test('判据 2：cross-site 但带真实 origin ⇒ 403；no-cors 无 Origin 的子资源放行', async () => {
  const other = await call('/canvas-studio/web-native/p1/s1/index.html', {
    headers: { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(other.status, 403, '非 null 的真实 origin 必须挡')

  const localish = await call('/canvas-studio/web-native/p1/s1/index.html', {
    headers: { origin: `http://127.0.0.1:${harness.port}`, 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(localish.status, 403, 'cross-site 场景下「同端口但声明为 cross-site」也不放行')

  const noCors = await call('/canvas-studio/web-native/p1/s1/pic.png', {
    headers: { 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(noCors.status, 200, 'no-cors 子资源不带 Origin —— 不放行等于图片/样式全挂')
})

test('判据 2b：同源（非 cross-site）照常放行 —— 别的页面形态不被这次改动波及', async () => {
  const r = await call('/canvas-studio/web-native/p1/s1/index.html', { headers: {} })
  assert.equal(r.status, 200)
})

// ── 判据 3：路径穿越 / 绝对路径 / 软链逃逸 ⇒ 403，且不回吐内容 ──
test('判据 3：`../` / `%2e%2e%2f` / 绝对路径 / 软链逃逸 一律 403 且不泄漏内容', async () => {
  const dotdot = await callRaw('/canvas-studio/web-native/p1/s1/../../../secret.html')
  assert.equal(dotdot.status, 403)
  assert.ok(!dotdot.buffer.toString('utf8').includes(SECRET), '穿越被挡时不得回吐文件内容')

  const encoded = await call('/canvas-studio/web-native/p1/s1/%2e%2e%2f%2e%2e%2fsecret.html')
  assert.equal(encoded.status, 403, '编码后的 ..%2f 必须在 decode 前被 looksTraversing 粗筛掉')

  const absolute = await call('/canvas-studio/web-native//etc/passwd')
  assert.equal(absolute.status, 403, '绝对路径形态（段数不足）也必须 403')

  const link = await call('/canvas-studio/web-native/p1/s1/escape.html')
  assert.equal(link.status, 403, '软链词法在目录内、realpath 在目录外 ⇒ 必须 403')

  const badSegment = await call('/canvas-studio/web-native/..%2F/etc/index.html')
  assert.equal(badSegment.status, 403, '标识段不合白名单也必须挡')
})

// ── 判据 4：写方法 405 ──
test('判据 4：POST / PUT ⇒ 405（这条面只读）', async () => {
  const post = await call('/canvas-studio/web-native/p1/s1/index.html', { method: 'POST' })
  assert.equal(post.status, 405)
  const put = await call('/canvas-studio/web-native/p1/s1/index.html', { method: 'PUT' })
  assert.equal(put.status, 405)
})

// ── 判据 5：只开了这一条缝 —— 同前缀之外的 cross-site 仍然 403 ──
test('判据 5：同前缀之外的 cross-site 请求仍 403（防回归：证明只开了这一条）', async () => {
  const projects = await call('/canvas-studio/projects')
  assert.equal(projects.status, 403, 'cross-site 打既有路由必须仍被 studioAuthority 挡死')
  const assets = await call('/canvas-studio/assets/p1/nope.png')
  assert.equal(assets.status, 403)
})

// ── 判据 6：Content-Type 逐扩展名正确；表外扩展名 403（不下发 octet-stream） ──
test('判据 6：woff2 / css / json / png / mp4 的类型正确，未知扩展名 403', async () => {
  const cases = [
    ['fonts/noto-sans-sc-400.woff2', 'font/woff2', FONT_BYTES],
    ['tokens.css', 'text/css; charset=utf-8', Buffer.from(CSS)],
    ['data.json', 'application/json; charset=utf-8', Buffer.from('{"title":"x"}')],
    ['pic.png', 'image/png', PNG_BYTES],
    ['clip.mp4', 'video/mp4', MP4_BYTES],
  ]
  for (const [file, expected, bytes] of cases) {
    const r = await call(`/canvas-studio/web-native/p1/s1/${file}`)
    assert.equal(r.status, 200, `${file} 应 200，实得 ${r.status}`)
    assert.equal(r.headers.get('content-type'), expected, `${file} 的 content-type 不对`)
    assert.ok(r.buffer.equals(bytes), `${file} 的字节应与磁盘一致`)
  }
  const unknown = await call('/canvas-studio/web-native/p1/s1/evil.xyz')
  assert.equal(unknown.status, 403, '表外扩展名必须 403 —— 不下发 octet-stream 让浏览器嗅探')
})

test('判据 6b：不存在的文件 404（不是 403，便于排查「文件没写」与「路径越界」）', async () => {
  const r = await call('/canvas-studio/web-native/p1/s1/missing.html')
  assert.equal(r.status, 404)
  const missingShot = await call('/canvas-studio/web-native/p1/s9/index.html')
  assert.equal(missingShot.status, 404)
})

// ── 路径规则纯函数（T-02 / T-39 共用）的直测：HTTP 面上 `..` 会被段白名单再挡一次，
//    所以「粗筛」这一层的行为只有在纯函数层才看得见。缺了它，测试就是重复覆盖。
test('path 规则：looksTraversing 认得编码穿越 / 反斜杠 / NUL，放行正常文件名', async () => {
  const { looksTraversing, parseWebNativeSegments, isInsideDir } = await import('../lib/web-native/paths.js')
  for (const raw of ['/p1/s1/../../x.html', '/p1/s1/%2e%2e%2fx', '/p1\\s1\\x.html', '/p1/s1/a\0b']) {
    assert.equal(looksTraversing(raw), true, `应判为穿越意图：${JSON.stringify(raw)}`)
  }
  for (const raw of ['/p1/s1/index.html', '/p1/s1/fonts/noto-sans-sc-400.woff2', '/p1/s1/a..b.css']) {
    assert.equal(looksTraversing(raw) === true, raw.includes('..'), `误判：${raw}`)
  }
  assert.equal(parseWebNativeSegments(['p1', 's1', 'index.html']).ok, true)
  assert.equal(parseWebNativeSegments(['p1', 's1']).ok, false, '段数不足即拒')
  assert.equal(parseWebNativeSegments(['p 1', 's1', 'index.html']).ok, false, '标识段含空格即拒')
  assert.equal(parseWebNativeSegments(['p1', 's1', '..', 'index.html']).ok, false, '`..` 段即拒')
  assert.equal(isInsideDir('/a/b', '/a/b/c.png'), true)
  assert.equal(isInsideDir('/a/b', '/a/bc/c.png'), false, '前缀必须按目录边界比，不是裸 startsWith')
})

// ── T-20：shell 页路由（渲染窗口与预览弹层共用的隔离层）──
// 为什么单独一条路由：shell 页是宿主自己拼的同源页面，不是项目目录里的文件 —— 它没有
// 「路径锁死到 `<pid>/web-native/<sid>`」这回事，混进镜页前缀会让那条心智模型失效。
test('T-20 shell 路由：给出沙箱 iframe 的宿主页（画幅来自 query）', async () => {
  const r = await call('/canvas-studio/web-native-shell/p1/s1?w=1920&h=1080')
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8')
  assert.equal(r.headers.get('cache-control'), 'no-store')
  const html = r.buffer.toString('utf8')
  assert.match(html, /<iframe id="shot" sandbox="allow-scripts"/u, 'H2：沙箱 iframe 且**不给** allow-same-origin')
  assert.doesNotMatch(html, /allow-same-origin/u, 'H2 的红线：一旦给 allow-same-origin，镜页就能反打同源写接口')
  assert.match(html, /src="\/canvas-studio\/web-native\/p1\/s1\/index\.html"/u, 'iframe 必须指向该镜的 S1 放行 URL')
  assert.match(html, /width: 1920px; height: 1080px/u, 'iframe 尺寸要按 query 的画幅钉死（不依赖 100vw）')
})

// ── T-28：CSP 下发（镜页显式分项 / shell 页可 'self'）──
// 这条规则是「看起来无害但其实会白屏」的典型：`default-src 'self'` 在 opaque origin 下
// 匹配不到任何 URL，字体与图片全 0（§7.3 实测表）。所以判据不止「有 CSP」，
// 而是「镜页每一项都显式写、且不许出现 default-src 'self'」。
test('T-28 纯函数：镜页 CSP 显式分项，且绝不出现 default-src \'self\'', async () => {
  const { shotCsp, shellCsp, usesSelfAsDefault, assertLoopbackOrigin } = await import('../lib/web-native/csp.js')
  const csp = shotCsp('http://127.0.0.1:43120')
  assert.equal(usesSelfAsDefault(csp), false, "镜页不许用 default-src 'self'（opaque origin 下匹配不到任何 URL）")
  for (const directive of [
    "default-src 'none'", "script-src 'unsafe-inline'", "style-src http://127.0.0.1:43120 'unsafe-inline'",
    'font-src http://127.0.0.1:43120', 'img-src http://127.0.0.1:43120 data: blob:',
    'media-src http://127.0.0.1:43120', "connect-src 'none'", "frame-src 'none'",
  ]) {
    assert.ok(csp.includes(directive), `镜页 CSS 缺 ${directive}`)
  }
  // 只写 `'unsafe-inline'` 只放行 `<style>`/`style=`，**不放行外部样式表** ——
  // 镜页的 tokens.css（--wn-* 变量 + @font-face）正是 `<link rel=stylesheet>`，
  // 漏掉宿主 origin 会让变量全失效、字体掉回系统栈（2026-12-03 真机实测）。
  assert.doesNotMatch(csp, /(?:^|;\s*)style-src 'unsafe-inline'(?:;|$)/u, "style-src 漏了宿主 origin ⇒ tokens.css 被拦")
  // shell 页是宿主自己拼的同源页，允许 'self'，但必须能嵌镜页 iframe。
  const shell = shellCsp('http://127.0.0.1:43120')
  assert.ok(shell.includes("default-src 'self'"), 'shell 页同源，可用 self')
  assert.ok(shell.includes('frame-src http://127.0.0.1:43120'), 'shell 页要嵌镜页 iframe')
  assert.ok(shell.includes("connect-src 'none'"), 'shell 页也不许发请求')
  // origin 会原样进响应头：非回环形态一律拒，别留头注入的口子。
  assert.throws(() => assertLoopbackOrigin('http://evil.example.com'), /回环/u)
  assert.throws(() => shotCsp("http://127.0.0.1:43120; script-src 'unsafe-eval'"), /回环/u)
})

test('T-28 真路由：镜页 HTML 带 CSP 头、静态资产不带；shell 页 CSP 允许嵌镜页', async () => {
  const page = await call('/canvas-studio/web-native/p1/s1/index.html')
  assert.equal(page.status, 200)
  const csp = page.headers.get('content-security-policy')
  assert.ok(csp !== null, '镜页 HTML 必须带 CSP（否则 connect-src 那道闸不存在）')
  assert.doesNotMatch(csp, /default-src\s+'self'/u, "镜页出现 default-src 'self' ⇒ 字体与图片会全 0")
  assert.match(csp, new RegExp(`font-src http://127\\.0\\.0\\.1:${String(harness.port)}`, 'u'), 'font-src 必须写显式 origin')
  assert.match(csp, new RegExp(`style-src http://127\\.0\\.0\\.1:${String(harness.port)}`, 'u'), '外部 tokens.css 要能加载：style-src 必须带宿主 origin')
  assert.match(csp, /connect-src 'none'/u, 'connect-src 必须是 none（封相对路径 fetch）')

  const css = await call('/canvas-studio/web-native/p1/s1/tokens.css')
  assert.equal(css.status, 200)
  assert.equal(css.headers.get('content-security-policy'), null, 'CSS/PNG 不需要 CSP，别多一层解释成本')

  const shell = await call('/canvas-studio/web-native-shell/p1/s1?w=1920&h=1080')
  const shellCspHeader = shell.headers.get('content-security-policy')
  assert.ok(shellCspHeader !== null, 'shell 页也要下 CSP')
  assert.match(shellCspHeader, /frame-src http:\/\/127\.0\.0\.1:/u, 'shell 页要能嵌镜页 iframe')
})

test('T-20 shell 路由：画幅缺失/非法 ⇒ 400；穿越与非法段 ⇒ 403', async () => {
  const missing = await call('/canvas-studio/web-native-shell/p1/s1')
  assert.equal(missing.status, 400, '没有画幅就必须拒 —— 猜错画幅会让整片被裁')
  assert.match(missing.buffer.toString('utf8'), /w=|画幅/u)
  const bad = await call('/canvas-studio/web-native-shell/p1/s1?w=abc&h=1080')
  assert.equal(bad.status, 400)
  const huge = await call('/canvas-studio/web-native-shell/p1/s1?w=99999&h=1080')
  assert.equal(huge.status, 400, '超上限画幅要挡（否则一个请求就能让宿主 OOM）')
  // 用**编码**穿越：裸 `..` 会被 fetch/URL 归一化掉，等于没测（镜页那条判据同款踩过）。
  const traversal = await call('/canvas-studio/web-native-shell/p1/%2e%2e%2fetc?w=1920&h=1080')
  assert.equal(traversal.status, 403)
  const badSeg = await call('/canvas-studio/web-native-shell/p1/s%201?w=1920&h=1080')
  assert.equal(badSeg.status, 403, '段名只认 [A-Za-z0-9_-]')
  const threeSegs = await call('/canvas-studio/web-native-shell/p1/s1/extra?w=1920&h=1080')
  assert.equal(threeSegs.status, 403, '段数必须是 2（多一段就是别的东西）')
})

// ── CV-500 P0-2：下发时注入 data-bind 绑定 ──
// 为什么闸在下发而不是写盘：写盘走原始 HTML（改 data.json 不重写 HTML），workspace 的
// applyBindings 只生成回执摘要 —— 真机 session-9fdc64e6 里渲出来的大字标题是 `___`，
// 根因就是渲染链路上没有任何一处真注入。这里钉的是行为：HTML 经本路由下发后，
// 占位符必须已被 data.json 的值替换，且 seek runtime 仍然在。
test('P0-2 下发注入：data-bind 占位符被 data.json 值替换，seek runtime 仍注入且在其后', async () => {
  const r = await call('/canvas-studio/web-native/p1/s2/index.html')
  assert.equal(r.status, 200)
  const body = r.buffer.toString('utf8')
  assert.ok(body.includes('>128,000</h1>'), `占位符必须被 data.json 的值替换，实得：${body}`)
  assert.ok(!body.includes('___'), '占位符不许残留在下发结果里')
  assert.match(body, /<script data-wn-seek="1">/u, '绑定注入不许挤掉 seek runtime')
  // 顺序判据：先换文本、后插 runtime（渲染窗口与预览弹层吃同一份下发，顺序颠倒会把
  // runtime 的 DOM 改动抹掉）。runtime 注入在 </body> 前，绑定替换在正文 ⇒ 值必先出现。
  const valueAt = body.indexOf('128,000')
  const seekAt = body.indexOf('<script data-wn-seek="1">')
  assert.ok(valueAt > -1 && seekAt > valueAt, 'seek runtime 必须在绑定替换之后注入')
})

test('P0-2 兜底：坏 data.json / token 缺失 / 无 data.json ⇒ 原样下发，不 500、不丢 runtime', async () => {
  const badJson = await call('/canvas-studio/web-native/p1/s3/index.html')
  assert.equal(badJson.status, 200, '坏 JSON 不许让下发层陪葬')
  const badBody = badJson.buffer.toString('utf8')
  assert.ok(badBody.includes('___'), '兜底 = 原样下发（占位符可见便于排查），但 runtime 要在')
  assert.match(badBody, /<script data-wn-seek="1">/u)

  const missingToken = await call('/canvas-studio/web-native/p1/s4/index.html')
  assert.equal(missingToken.status, 200, 'applyBindings 抛错（CS-WEB-003）也要兜住')
  assert.match(missingToken.buffer.toString('utf8'), /<script data-wn-seek="1">/u)

  const noData = await call('/canvas-studio/web-native/p1/s5/index.html')
  assert.equal(noData.status, 200)
  const noBody = noData.buffer.toString('utf8')
  assert.ok(noBody.includes('___'))
  assert.match(noBody, /<script data-wn-seek="1">/u)
})

// ── CV-500 P0-1：项目目录由 registry 解析，不按 projectId 拼路径 ──
// 真机 session-9fdc64e6：项目的磁盘目录是 registry 记录的标题 sanitize 目录，旧实现
// 拿 projectId 当目录名，写/读两条通道「口径一致地错」—— 镜页落进 projects/<id>
// 孤儿目录、URL 全 404。harness 的 fixture 故意让目录名（我的产品片）≠ projectId（p1），
// 并在两个「旧实现的错误落点」摆了可识别 decoy：任何回退都会拿到 decoy 内容。
test('P0-1 目录解析：registry dir（标题目录）下的镜页正常下发，不回退 projects/<projectId>', async () => {
  const r = await call('/canvas-studio/web-native/p1/s1/index.html')
  assert.equal(r.status, 200)
  const body = r.buffer.toString('utf8')
  assert.ok(body.startsWith('<!DOCTYPE html><html><body>shot'),
    `必须从「我的产品片」目录下发真页，实得：${body.slice(0, 80)}`)
  assert.ok(!body.includes('DECOY-projects-fallback'),
    '不许回退到 projects/<projectId>（decoy 内容出现在响应里 = 回退发生了）')
})

test('P0-1 未注册项目 ⇒ 404，不回退（盘上有同名目录也猜不出来）', async () => {
  const r = await call('/canvas-studio/web-native/ghost/s1/index.html')
  assert.equal(r.status, 404, `ghost 不在 registry 里必须 404，实得 ${r.status}`)
  assert.ok(!r.buffer.toString('utf8').includes('DECOY-unregistered-project'),
    '未注册项目的 decoy 目录不许被服务')
})

// ── resolveProjectDirOf 直测（P0-1 的解析器单元行为；端到端形态由上面 decoy 判据钉）──
test('P0-1 解析器：命中走 dirOf，未命中返回 undefined 且**不碰** dirOf（不回退）', async () => {
  const { resolveProjectDirOf } = await import('../lib/web-native/route.js')
  let dirOfCalls = 0
  const registry = {
    list: async () => [{ id: 'p1' }],
    dirOf: (projectId) => {
      dirOfCalls += 1
      return `/data/projects/${projectId}-标题目录`
    },
  }
  const projectDirOf = resolveProjectDirOf(registry)
  assert.equal(await projectDirOf('p1'), '/data/projects/p1-标题目录')
  assert.equal(dirOfCalls, 1)
  assert.equal(await projectDirOf('ghost'), undefined, '未注册项目必须 undefined（路由据此 404）')
  assert.equal(dirOfCalls, 1, '未命中不许落进 dirOf 的 projects/<id> 安全网回退')
})

// ── 判据 7（2026-12-23）：媒体 Range / 206 —— `<video>` 可 seek 的前提 ──
// 真机：整文件 200 不分段 ⇒ `seekable=[0,0]`、`currentTime` 被钳在 0，逐帧渲染永远第一帧。
test('判据 7：mp4 支持 Range（206 + content-range），无 Range 的 200 也带 accept-ranges', async () => {
  const full = await call('/canvas-studio/web-native/p1/s1/clip.mp4')
  assert.equal(full.status, 200)
  assert.equal(full.headers.get('accept-ranges'), 'bytes', '200 必须带 accept-ranges 才允许 seek')
  assert.equal(full.headers.get('content-length'), String(MP4_BYTES.length))
  assert.ok(full.buffer.equals(MP4_BYTES))

  const partial = await call('/canvas-studio/web-native/p1/s1/clip.mp4', {
    headers: { ...SANDBOX_HEADERS, range: 'bytes=2-5' },
  })
  assert.equal(partial.status, 206)
  assert.equal(partial.headers.get('accept-ranges'), 'bytes')
  assert.equal(partial.headers.get('content-type'), 'video/mp4')
  assert.equal(partial.headers.get('content-range'), `bytes 2-5/${MP4_BYTES.length}`)
  assert.equal(partial.headers.get('content-length'), '4')
  assert.ok(partial.buffer.equals(MP4_BYTES.subarray(2, 6)), '206 必须只回请求区间字节')

  const openEnded = await call('/canvas-studio/web-native/p1/s1/clip.mp4', {
    headers: { ...SANDBOX_HEADERS, range: 'bytes=10-' },
  })
  assert.equal(openEnded.status, 206)
  assert.ok(openEnded.buffer.equals(MP4_BYTES.subarray(10)))

  const suffix = await call('/canvas-studio/web-native/p1/s1/clip.mp4', {
    headers: { ...SANDBOX_HEADERS, range: 'bytes=-3' },
  })
  assert.equal(suffix.status, 206)
  assert.ok(suffix.buffer.equals(MP4_BYTES.subarray(MP4_BYTES.length - 3)))

  const unsatisfiable = await call('/canvas-studio/web-native/p1/s1/clip.mp4', {
    headers: { ...SANDBOX_HEADERS, range: 'bytes=999-' },
  })
  assert.equal(unsatisfiable.status, 416)
  assert.equal(unsatisfiable.headers.get('content-range'), `bytes */${MP4_BYTES.length}`)

  const head = await call('/canvas-studio/web-native/p1/s1/clip.mp4', {
    method: 'HEAD',
    headers: { ...SANDBOX_HEADERS, range: 'bytes=0-3' },
  })
  assert.equal(head.status, 206)
  assert.equal(head.headers.get('content-length'), '4')
  assert.equal(head.buffer.length, 0, 'HEAD 只回头不回体')

  // HTML 仍整份下发（注入 seek runtime 后长度 ≠ 原文件），不按 Range 切。
  const html = await call('/canvas-studio/web-native/p1/s1/index.html', {
    headers: { ...SANDBOX_HEADERS, range: 'bytes=0-3' },
  })
  assert.equal(html.status, 200)
  assert.ok(html.buffer.toString('utf8').includes('data-wn-seek'), 'HTML 必须整份下发并带注入 runtime')
})

test('判据 7b：Range 请求同样受沙箱 authority 约束（真实 Origin 的 cross-site 仍 403）', async () => {
  const r = await call('/canvas-studio/web-native/p1/s1/clip.mp4', {
    headers: { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site', range: 'bytes=0-3' },
  })
  assert.equal(r.status, 403)
  assert.ok(!r.buffer.equals(MP4_BYTES.subarray(0, 4)), '被拒时不得泄漏字节')
})
