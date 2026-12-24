/**
 * 站点资源提取链路测试（2026-12-24 · 官网推广片素材链路）。
 *
 * 覆盖：
 * 1. `web-native/site-probe.ts` 纯解析（HTML/CSS/JS 资源、置信度、品牌色、截断、SVG、告警）；
 * 2. `net-guard.ts` 逐跳 SSRF 护栏（含 302 到云元数据 / 环回、字节上限、重定向上限）；
 * 3. `probeSite` 有界同源 CSS/JS 抓取（注入假 fetch，不走真实外网）；
 * 4. `web-native/video-contact-sheet.ts` 规划与魔数判视频；
 * 5. skill 文档一致性守卫（工具在主路径、bash curl 降为兜底）。
 *
 * 从 ../lib/*.js 导入 —— 先 build 再跑。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../lib/errors/catalog.js'
import { extractSiteResources, probeSite } from '../lib/web-native/site-probe.js'
import { downloadExternalBytes, assertSafeDownloadUrl } from '../lib/net-guard.js'
import { contactSheetPlan } from '../lib/web-native/video-contact-sheet.js'
import { detectSiteVideoExt, defineSiteResourceTools } from '../lib/host-tools-site-resources.js'
import { ProjectRegistry } from '../lib/projects.js'
import { resolveFfmpegPath, runFfmpeg } from '../lib/ffmpeg-run.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = 'https://reels.playsout.com/?lang=zh'

function fixtureHtml() {
  return `<!doctype html><html><head>
<title>ReelsBuddy - From first idea to final cut</title>
<meta name="description" content="Turn an idea into an editable short video." />
<meta name="theme-color" content="#0c0d0e" />
<meta property="og:image" content="https://reels.playsout.com/assets/og-reelsbuddy.jpg" />
<link rel="icon" type="image/png" href="./assets/favicon-32.png" />
<link rel="apple-touch-icon" href="./assets/icon.svg" />
<link rel="stylesheet" href="./styles.css" />
<script src="./app.js" defer></script>
<style>:root { --brand: #6c47ff }</style>
<script>const demo = './assets/01.mp4';</script>
</head><body>
<img data-src="./assets/hero.png" />
<video poster="./assets/poster.jpg"><source src="./assets/banner.mp4" type="video/mp4" /></video>
<a href="./features.html">Features</a>
</body></html>`
}

test('site_probe 纯解析：标题/描述/品牌色/图片/视频/相对路径/置信度/告警', () => {
  const result = extractSiteResources([{
    html: fixtureHtml(),
    baseUrl: BASE,
    stylesheets: [{ url: 'https://reels.playsout.com/styles.css', text: 'body{--rb-blue:#6da2ff;background:url(./assets/bg.webp)}' }],
    scripts: [{ url: 'https://reels.playsout.com/app.js', text: "const a = { video: './assets/01.mp4' }; const b = { video: './assets/02.mp4' };" }],
  }])

  assert.equal(result.title, 'ReelsBuddy - From first idea to final cut')
  assert.match(result.description, /editable short video/)
  assert.equal(result.finalUrl, BASE)
  assert.equal(result.pageCount, 1)
  const hexes = result.brandColors.map((c) => c.hex)
  for (const hex of ['#0c0d0e', '#6c47ff', '#6da2ff']) assert.ok(hexes.includes(hex), `缺少品牌色 ${hex}`)
  assert.ok(result.brandColors.some((c) => c.source === 'meta:theme-color'))
  assert.ok(result.brandColors.some((c) => c.source === 'css-var:--brand'))

  const imgUrls = result.images.map((i) => i.url)
  for (const url of [
    'https://reels.playsout.com/assets/og-reelsbuddy.jpg',
    'https://reels.playsout.com/assets/favicon-32.png',
    'https://reels.playsout.com/assets/hero.png',
    'https://reels.playsout.com/assets/poster.jpg',
    'https://reels.playsout.com/assets/bg.webp',
  ]) assert.ok(imgUrls.includes(url), `缺少图片 ${url}`)
  assert.ok(!imgUrls.some((u) => u.endsWith('.svg')), 'SVG 必须跳过（download_image 不收）')

  const vidMap = new Map(result.videos.map((v) => [v.url, v]))
  assert.equal(vidMap.get('https://reels.playsout.com/assets/banner.mp4')?.confidence, 'high')
  assert.equal(vidMap.get('https://reels.playsout.com/assets/01.mp4')?.confidence, 'medium', '同一 URL 已有 medium 时保持 medium')
  assert.equal(vidMap.get('https://reels.playsout.com/assets/02.mp4')?.confidence, 'medium')
  assert.ok(result.links.includes('https://reels.playsout.com/features.html'))
  assert.ok(result.warnings.some((w) => w.includes('无浏览器渲染')), '必须显式声明无截图/无 JS 执行')
  assert.ok(result.warnings.some((w) => w.includes('SVG')))
  assert.ok(result.warnings.some((w) => w.includes('confidence=medium') || w.includes('JS 字符串字面量')))
})

test('site_probe 纯解析：高置信覆盖中置信、跨域告警、上限截断、空壳告警', () => {
  const merged = extractSiteResources([{
    html: `<img src="https://cdn.other.com/logo.png"><script>const x='https://cdn.other.com/logo.png';</script>`,
    baseUrl: BASE,
  }])
  assert.equal(merged.images[0]?.confidence, 'high', '高置信来源应覆盖同 URL 的 medium')
  assert.equal(merged.images[0]?.sameOrigin, false)
  assert.ok(merged.warnings.some((w) => w.includes('跨域')))

  const many = Array.from({ length: 12 }, (_, i) => `<img src="./assets/${String(i)}.png">`).join('')
  const clipped = extractSiteResources([{ html: many, baseUrl: BASE }], { maxAssets: 3 })
  assert.equal(clipped.images.length, 3)
  assert.ok(clipped.warnings.some((w) => w.includes('超过上限')))

  const empty = extractSiteResources([{ html: '<html><body></body></html>', baseUrl: BASE }])
  assert.equal(empty.images.length, 0)
  assert.ok(empty.warnings.some((w) => w.includes('未发现图片/视频直链')))
})

async function assertCode(promise, code) {
  await assert.rejects(promise, (err) => err?.code === code, `期望错误码 ${code}`)
}

test('net-guard：直接 SSRF URL 与 302 到云元数据/环回均拒收，不跟随重定向', async () => {
  await assertCode(assertSafeDownloadUrl('http://127.0.0.1:8080/secret'), 'CS-NET-009')
  await assertCode(assertSafeDownloadUrl('http://169.254.169.254/latest/meta-data/'), 'CS-NET-009')
  await assertCode(assertSafeDownloadUrl('file:///etc/passwd'), 'CS-NET-009')

  let calls = 0
  const fetchImpl = async (url) => {
    calls += 1
    assert.equal(url, 'https://example.com/redirect')
    return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } })
  }
  await assertCode(
    downloadExternalBytes('https://example.com/redirect', undefined, { maxBytes: 1000, timeoutMs: 5000, label: '测试', fetchImpl }),
    'CS-NET-009',
  )
  assert.equal(calls, 1, '不得跟随落受限网段的重定向')
})

test('net-guard：正常下载、404、字节上限、重定向跳数上限', async () => {
  const ok = await downloadExternalBytes('https://example.com/a.mp4', undefined, {
    maxBytes: 100,
    timeoutMs: 5000,
    label: '测试',
    fetchImpl: async () => new Response(Buffer.from('ftyp0000'), { status: 200, headers: { 'content-type': 'video/mp4' } }),
  })
  assert.equal(ok.bytes.toString('latin1'), 'ftyp0000')
  assert.equal(ok.finalUrl, 'https://example.com/a.mp4')
  assert.equal(ok.contentType, 'video/mp4')

  await assertCode(
    downloadExternalBytes('https://example.com/404', undefined, {
      maxBytes: 100, timeoutMs: 5000, label: '测试', fetchImpl: async () => new Response('nope', { status: 404 }),
    }),
    'CS-NET-007',
  )
  await assertCode(
    downloadExternalBytes('https://example.com/big', undefined, {
      maxBytes: 3, timeoutMs: 5000, label: '测试', fetchImpl: async () => new Response('abcdef', { status: 200 }),
    }),
    'CS-NET-008',
  )
  let hops = 0
  await assertCode(
    downloadExternalBytes('https://example.com/loop', undefined, {
      maxBytes: 100, timeoutMs: 5000, label: '测试',
      fetchImpl: async (url) => {
        hops += 1
        return new Response(null, { status: 302, headers: { location: `${url}?h=${String(hops)}` } })
      },
    }),
    'CS-NET-009',
  )
  assert.ok(hops <= 6)
})

test('probeSite：有界抓取同源 CSS/JS，单份子资源失败只记 warning', async () => {
  const urls = new Set([
    'https://example.com/',
    'https://example.com/styles.css',
    'https://example.com/app.js',
    'https://example.com/broken.js',
  ])
  const fetchImpl = async (url) => {
    assert.ok(urls.has(url), `未预期 URL：${url}`)
    if (url.endsWith('broken.js')) return new Response('err', { status: 500 })
    if (url.endsWith('.css')) return new Response(':root{--brand:#123456;background:url(./hero.png)}', { status: 200, headers: { 'content-type': 'text/css' } })
    if (url.endsWith('.js')) return new Response("const v='./assets/01.mp4'", { status: 200, headers: { 'content-type': 'application/javascript' } })
    return new Response('<html><head><title>Demo</title><link rel="stylesheet" href="./styles.css"><script src="./app.js"></script><script src="./broken.js"></script></head><body></body></html>', {
      status: 200, headers: { 'content-type': 'text/html' },
    })
  }
  const result = await probeSite('https://example.com/', undefined, { fetchImpl })
  assert.equal(result.title, 'Demo')
  assert.ok(result.brandColors.some((c) => c.hex === '#123456'))
  assert.ok(result.images.some((i) => i.url === 'https://example.com/hero.png'))
  assert.ok(result.videos.some((v) => v.url === 'https://example.com/assets/01.mp4'))
  assert.ok(result.warnings.some((w) => w.includes('脚本读取失败')))
  assert.equal(result.status, 'partial', '子资源 500 归类为未走通 ⇒ partial')
  assert.equal(result.failedSkips, 1)
  assert.equal(result.slowSkips, 0)
  assert.ok(result.durationMs >= 0)
})

test('probeSite 回归（2026-12-24 真机挂死）：maxPages>1 时同 URL 子页只抓一次，不无限循环', async () => {
  const hits = new Map()
  const fetchImpl = async (url) => {
    const u = String(url)
    hits.set(u, (hits.get(u) ?? 0) + 1)
    const headers = { 'content-type': 'text/html' }
    if (u.endsWith('/privacy.html')) return new Response('<html><title>Privacy</title></html>', { status: 200, headers })
    if (u.endsWith('/terms.html')) return new Response('<html><title>Terms</title></html>', { status: 200, headers })
    return new Response('<html><head><title>Demo</title></head><body><a href="./privacy.html">P</a><a href="./terms.html">T</a></body></html>', { status: 200, headers })
  }
  const started = Date.now()
  const result = await probeSite(BASE, undefined, { maxPages: 3, fetchImpl })
  assert.ok(Date.now() - started < 2000, '不得像真机那样卡死')
  assert.equal(result.pageCount, 3)
  assert.equal(result.status, 'complete')
  assert.equal(result.budgetExceeded, false)
  assert.ok((hits.get('https://reels.playsout.com/privacy.html') ?? 0) <= 1, 'privacy.html 不得重复抓取')
  assert.ok((hits.get('https://reels.playsout.com/terms.html') ?? 0) <= 1, 'terms.html 不得重复抓取')
})

function hangUntilAbort(init) {
  // Node 的 AbortSignal.timeout 定时器是 unref 的；单独挂一个 ref 定时器保持事件循环，
  // 既模拟真实 socket 挂起，又能在测试结束时随 abort 清理。
  return new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new DOMException('timeout', 'TimeoutError')), 5000)
    init?.signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(init.signal.reason ?? new DOMException('timeout', 'TimeoutError'))
    }, { once: true })
  })
}

test('probeSite 区分慢：子页挂住时按总预算提前返回 partial，不无限等待', async () => {
  const fetchImpl = (url, init) => {
    const u = String(url)
    if (u.endsWith('/slow.html')) return hangUntilAbort(init)
    return Promise.resolve(new Response('<html><head><title>Demo</title></head><body><a href="./slow.html">S</a></body></html>', {
      status: 200, headers: { 'content-type': 'text/html' },
    }))
  }
  const started = Date.now()
  const result = await probeSite('https://example.com/', undefined, { maxPages: 2, totalTimeoutMs: 150, fetchImpl })
  assert.ok(Date.now() - started < 1500, '必须按预算返回，不能无限挂起')
  assert.equal(result.status, 'partial')
  assert.equal(result.budgetExceeded, true)
  assert.ok(result.slowSkips >= 1)
  assert.equal(result.title, 'Demo', '首页已抓到的结果必须返回')
  assert.ok(result.warnings.some((w) => w.includes('[超时/慢]') && w.includes('预算')), '必须显式标明慢/预算耗尽')
})

test('probeSite 区分没走通：子页 403 只记 failedSkips，不拖死首页结果', async () => {
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/blocked.html')) return new Response('forbidden', { status: 403 })
    return new Response('<html><head><title>Demo</title></head><body><a href="./blocked.html">B</a></body></html>', {
      status: 200, headers: { 'content-type': 'text/html' },
    })
  }
  const result = await probeSite('https://example.com/', undefined, { maxPages: 2, totalTimeoutMs: 2000, fetchImpl })
  assert.equal(result.status, 'partial')
  assert.equal(result.budgetExceeded, false)
  assert.equal(result.failedSkips, 1)
  assert.equal(result.slowSkips, 0)
  assert.ok(result.warnings.some((w) => w.includes('[未走通]')), '未走通与慢必须分标签')
})

test('probeSite：首页超时直接报「未走通」错误，不伪造成空清单', async () => {
  const fetchImpl = (_url, init) => hangUntilAbort(init)
  await assert.rejects(
    probeSite('https://example.com/', undefined, { totalTimeoutMs: 100, fetchImpl }),
    (err) => err?.code === 'CS-USER-ERR' && /超时.*未走通/.test(err.message),
  )
})

test('video_contact_sheet 规划与视频魔数', () => {
  const plan = contactSheetPlan(26.7, { fps: 1 / 3, cols: 4, rows: 4 })
  assert.equal(plan.frameCount, 9)
  assert.equal(plan.timeline.length, 9)
  assert.equal(plan.timeline[0]?.atSec, 0)
  assert.ok(plan.timeline[8].atSec < 26.7 && plan.timeline[8].atSec > 20)
  const capped = contactSheetPlan(600, { fps: 1 })
  assert.equal(capped.frameCount, 16, '帧数不得超过 cols×rows')
  assert.equal(capped.timeline.length, 16)
  assert.ok(contactSheetPlan(0).frameCount >= 1)

  const mp4 = Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])
  const webm = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.equal(detectSiteVideoExt(mp4), 'mp4')
  assert.equal(detectSiteVideoExt(webm), 'webm')
  assert.equal(detectSiteVideoExt(new TextEncoder().encode('<html><body>login</body></html>')), null)
})

test('skill 一致性：site-promo-video 主路径接入三工具，bash curl 降为最后兜底', async () => {
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const root = join(import.meta.dirname, '..', 'skills', 'site-promo-video')
  const skill = readFileSync(join(root, 'SKILL.md'), 'utf8')
  const assets = readFileSync(join(root, 'references', 'site-assets.md'), 'utf8')
  const trouble = readFileSync(join(root, 'references', 'troubleshooting.md'), 'utf8')
  for (const tool of ['site_probe', 'download_site_video', 'video_contact_sheet', 'inspect_image']) {
    assert.ok(skill.includes(tool), `SKILL.md 主文档缺 ${tool}`)
  }
  const step1 = skill.split('\n').find((l) => l.startsWith('1. **抓站点事实与资源清单')) ?? ''
  assert.ok(step1.includes('site_probe({ url })'), 'SKILL.md 第一步未把 site_probe 与 web_fetch 并列为并行第一步')
  assert.ok(step1.includes('禁止用 `bash curl`'), 'SKILL.md 第一步未禁止 bash curl 刨源码')
  assert.ok(skill.includes('硬性规则') && skill.includes('禁止用 `bash curl`'), 'SKILL.md 硬性规则未禁止 bash curl 刨源码')
  const step43 = assets.split('### 4.3')[1]?.split('## 5')[0] ?? ''
  assert.ok(step43.includes('download_site_video'), 'site-assets.md §4.3 主路径未用 download_site_video')
  assert.ok(step43.includes('最后兜底'), 'site-assets.md §4.3 未把 bash curl 降为最后兜底')
  assert.ok(trouble.includes('download_site_video') && trouble.includes('video_contact_sheet'), '排障表未接入新工具')
})

test('三工具 execute 全链路：site_probe → download_site_video → video_contact_sheet（含魔数拒收）', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'site-tools-'))
  try {
    const registry = new ProjectRegistry(root)
    const project = await registry.create('site-tool-test')
    const tools = defineSiteResourceTools({ registry, resolveProjectId: async () => project.id })
    const byName = (name) => {
      const tool = tools.find((entry) => entry.name === name)
      assert.ok(tool !== undefined, `缺少工具 ${name}`)
      return tool
    }
    const exec = { agent: { session: { header: { cwd: project.dir } } }, signal: AbortSignal.timeout(30_000) }
    const mp4 = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
      Buffer.alloc(64, 0x11),
    ])
    t.mock.method(globalThis, 'fetch', async (url) => {
      const u = String(url)
      if (u.endsWith('.mp4')) return new Response(mp4, { status: 200, headers: { 'content-type': 'video/mp4' } })
      if (u.endsWith('.css')) return new Response(':root{--brand:#6c47ff}', { status: 200, headers: { 'content-type': 'text/css' } })
      if (u.endsWith('.js')) return new Response("const v='./assets/01.mp4'", { status: 200, headers: { 'content-type': 'application/javascript' } })
      if (u.endsWith('page.html')) return new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } })
      return new Response('<html><head><title>Demo</title><link rel="stylesheet" href="./styles.css"><script src="./app.js"></script></head><body><video><source src="./assets/banner.mp4"></video></body></html>', {
        status: 200, headers: { 'content-type': 'text/html' },
      })
    })

    const probed = await byName('site_probe').execute({ url: 'https://example.com/' }, exec)
    assert.equal(probed.title, 'Demo')
    assert.ok(probed.videos.some((v) => v.url === 'https://example.com/assets/banner.mp4'))
    assert.ok(probed.videos.some((v) => v.url === 'https://example.com/assets/01.mp4'))
    assert.ok(probed.brandColors.some((c) => c.hex === '#6c47ff'))
    assert.equal(probed.status, 'complete')
    assert.equal(probed.budgetExceeded, false)
    assert.ok(probed.durationMs >= 0)
    assert.match(probed.text, /诊断：status=complete/u)

    const downloaded = await byName('download_site_video').execute({ url: 'https://example.com/assets/01.mp4', title: 'Demo 01' }, exec)
    assert.ok(existsSync(downloaded.localPath))
    const nodes = (await registry.readCanvas(project.id)).nodes
    const node = nodes.find((n) => n.id === downloaded.nodeId)
    assert.equal(node?.kind, 'video')
    assert.equal(node?.referenceRole, 'source')
    assert.equal(node?.toolName, 'download_site_video')
    await assertCode(
      byName('download_site_video').execute({ url: 'https://example.com/page.html' }, exec),
      'CS-USER-ERR',
    )

    const clip = join(project.dir, 'assets', 'contact-sheet-src.mp4')
    const made = await runFfmpeg(resolveFfmpegPath(), [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10:duration=1.2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-y', clip,
    ], 60_000)
    assert.equal(made.code, 0, `测试视频生成失败：${made.stderr.slice(-200)}`)
    const sheet = await byName('video_contact_sheet').execute({ path: clip, fps: 1, cols: 2, rows: 2 }, exec)
    assert.ok(existsSync(sheet.sheetPath), '拼贴图必须落盘')
    assert.ok(sheet.frameCount >= 1 && sheet.timeline.length === sheet.frameCount)
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
})
