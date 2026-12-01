// CV-500 · T-04（后续 T-05/T-06/T-07/T-08 在同一文件里按规则追加）：
// 预检骨架 + WN-01 / WN-04 / WN-05 / WN-09 的行为级判据。
//
// 纪律（照仓库「守卫必须能反向变红」）：
// - 每条规则至少 1 条**应拒样本**（`tests/fixtures/web-native/reject/`）；
// - 每条规则至少 1 条**不该误报正样本**（`tests/fixtures/web-native/accept/`）——
//   只测「该拒的拒了」不测「该放的放了」，规则会在真实素材上被误报到废弃（§8 第 2 条）；
// - 用例用 `only: [...]` 隔离规则，避免「一条样本同时踩三条规则」导致判据含混。
//
// 运行：corepack yarn workspace canvas-studio build && corepack yarn workspace canvas-studio test:smoke
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import { preflightFile, runPreflight } from '../lib/web-native/preflight.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = resolve(HERE, 'fixtures', 'web-native')
const accept = (name) => join(FIXTURES, 'accept', name)
const reject = (name) => join(FIXTURES, 'reject', name)
const sled = join(FIXTURES, 'sled', 'index.html')
const CANVAS = { width: 1920, height: 1080 }

async function runOnly(path, ids, extra = {}) {
  const doc = await loadHtmlDocument(path)
  return runPreflight(doc, { only: ids, canvas: CANVAS, ...extra })
}

function resultOf(result, id) {
  const found = result.results.find((entry) => entry.id === id)
  assert.ok(found !== undefined, `回执里应有 ${id}，实际只有 ${result.results.map((r) => r.id).join(',')}`)
  return found
}

// ── 注册表形态 ──
test('T-04 骨架：规则表数据化（id / label / severity / run），注册表含 M1 四条', async () => {
  const { PREFLIGHT_RULES } = await import('../lib/web-native/preflight.js')
  const ids = PREFLIGHT_RULES.map((rule) => rule.id)
  for (const expected of ['WN-01', 'WN-04', 'WN-05', 'WN-09']) {
    assert.ok(ids.includes(expected), `注册表缺 ${expected}：${ids.join(',')}`)
  }
  for (const rule of PREFLIGHT_RULES) {
    assert.equal(typeof rule.run, 'function', `${rule.id} 缺 run`)
    assert.ok(rule.label.length > 0, `${rule.id} 缺 label`)
    assert.ok(rule.severity === 'error' || rule.severity === 'warning', `${rule.id} severity 非法`)
  }
})

test('T-04 骨架：`only` 只跑指定规则；`skip` 生效；error 才影响 ok', async () => {
  const onlyOne = await runOnly(reject('wn01-external.html'), ['WN-04'])
  assert.deepEqual(onlyOne.results.map((r) => r.id), ['WN-04'], 'only 之外的规则不应出现在回执里')

  const doc = await loadHtmlDocument(reject('wn01-external.html'))
  const skipped = runPreflight(doc, { skip: ['WN-01'], canvas: CANVAS })
  assert.equal(skipped.results.some((r) => r.id === 'WN-01'), false, 'skip 掉的规则不应出现')

  const failing = await runOnly(reject('wn01-external.html'), ['WN-01'])
  assert.equal(failing.ok, false)
  assert.equal(failing.errors.length, 1)
  assert.match(failing.errors[0], /WN-01/)
})

// ── WN-01 无网络引用 ──
test('WN-01 应拒：CDN 样式 / url() / 远程图片三种写法全部命中', async () => {
  const r = await runOnly(reject('wn01-external.html'), ['WN-01'])
  const wn01 = resultOf(r, 'WN-01')
  assert.equal(wn01.ok, false, 'CDN 引用必须判红')
  assert.match(wn01.detail, /<link href>/, '应点名 <link>')
  assert.match(wn01.detail, /url\(\)/, '应点名 url()')
  assert.match(wn01.detail, /<img src>/, '应点名 <img>')
})

test('WN-01 不该误报：内联 SVG 的 xmlns / data: 内联 / 同目录相对路径都放行', async () => {
  const r = await runOnly(accept('clean.html'), ['WN-01'])
  assert.equal(resultOf(r, 'WN-01').ok, true, `合规页被判红：${resultOf(r, 'WN-01').detail}`)

  const sledResult = await runOnly(sled, ['WN-01'])
  assert.equal(resultOf(sledResult, 'WN-01').ok, true, '雪橇页含内联 SVG 的 xmlns，不该当外链')
})

// ── WN-04 本地资产齐全 ──
test('WN-04 应拒：缺图片 / 缺样式表 / 缺背景图全部点名', async () => {
  const r = await runOnly(reject('wn04-missing.html'), ['WN-04'])
  const wn04 = resultOf(r, 'WN-04')
  assert.equal(wn04.ok, false)
  assert.match(wn04.detail, /hero-missing\.png/)
  assert.match(wn04.detail, /does-not-exist\.css/)
  assert.match(wn04.detail, /bg-missing\.png/)
})

test('WN-04 不该误报：同目录资产齐全时通过（含 CSS 里的 url() 字体）', async () => {
  const r = await runOnly(accept('clean.html'), ['WN-04'])
  assert.equal(resultOf(r, 'WN-04').ok, true, `合规页缺资产？${resultOf(r, 'WN-04').detail}`)
  const sledResult = await runOnly(sled, ['WN-04'])
  assert.equal(resultOf(sledResult, 'WN-04').ok, true, `雪橇页缺资产？${resultOf(sledResult, 'WN-04').detail}`)
})

// ── WN-05 画幅合法 ──
test('WN-05 应拒：页面声明画幅与分镜画幅不一致', async () => {
  const r = await runOnly(reject('wn05-canvas.html'), ['WN-05'])
  const wn05 = resultOf(r, 'WN-05')
  assert.equal(wn05.ok, false)
  assert.match(wn05.detail, /1080×1920/, '应点名页面声明的画幅')
  assert.match(wn05.detail, /1920×1080/, '应点名分镜画幅')
})

test('WN-05 不该误报：未声明画幅按渲染窗口算（雪橇页就是这种形态）', async () => {
  const sledResult = await runOnly(sled, ['WN-05'])
  const wn05 = resultOf(sledResult, 'WN-05')
  assert.equal(wn05.ok, true)
  assert.match(wn05.detail, /未声明画幅/, '未声明要留一句，别让「没声明」被当成「对上了」')
})

// ── WN-09 无音轨 ──
test('WN-09 应拒：<audio> 与 new AudioContext() 都判红', async () => {
  const r = await runOnly(reject('wn09-audio.html'), ['WN-09'])
  const wn09 = resultOf(r, 'WN-09')
  assert.equal(wn09.ok, false)
  assert.match(wn09.detail, /<audio>/)
  assert.match(wn09.detail, /AudioContext/)
})

test('WN-09 不该误报：合规页零音轨', async () => {
  const r = await runOnly(accept('clean.html'), ['WN-09'])
  assert.equal(resultOf(r, 'WN-09').ok, true)
})

test('WN-09 <video> 只告警不阻断（静态判不出音轨，不能一律判死）', async () => {
  const { writeFile, mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(join(tmpdir(), 'wn09-video-'))
  const page = join(dir, 'page.html')
  await writeFile(page, `<!DOCTYPE html><html><body data-canvas="1920x1080">
    <video src="./clip.mp4" muted></video></body></html>`)
  await writeFile(join(dir, 'clip.mp4'), 'placeholder')
  const r = await runOnly(page, ['WN-09'])
  const wn09 = resultOf(r, 'WN-09')
  assert.equal(wn09.ok, false, '应当命中')
  assert.equal(wn09.severity, 'warning', '<video> 只能告警 —— 它是合法画面素材')
  assert.equal(r.ok, true, 'warning 不得影响整体 ok（否则合法素材渲不出来）')
})

// ── M1 判据：雪橇页四条全 PASS ──
test('T-04 判据：雪橇页（真验收素材）四条规则全 PASS', async () => {
  const r = await runOnly(sled, ['WN-01', 'WN-04', 'WN-05', 'WN-09'])
  const bad = r.results.filter((entry) => !entry.ok)
  assert.deepEqual(bad.map((entry) => `${entry.id}: ${entry.detail}`), [], '雪橇页不该有任何一条判红')
  assert.equal(r.ok, true)
})

test('T-04 判据：合规 fixture 全规则全 PASS（accept 样本 0 误报）', async () => {
  const r = await preflightFile(accept('clean.html'), { canvas: CANVAS })
  const bad = r.results.filter((entry) => !entry.ok && entry.severity === 'error')
  assert.deepEqual(bad.map((entry) => `${entry.id}: ${entry.detail}`), [], 'accept 样本被误报')
})

// ═══════════════════════════════════════════════════════════════════════════
// T-05 · WN-02 八类不确定源 + 两层防误报
// ═══════════════════════════════════════════════════════════════════════════

test('WN-02 应拒：八类不确定源 + 三种时间驱动全部命中（一条样本覆盖全部检出项）', async () => {
  const r = await runOnly(reject('wn02-random.html'), ['WN-02'])
  const wn02 = resultOf(r, 'WN-02')
  assert.equal(wn02.ok, false)
  for (const hint of ['Math.random', 'Date.now', 'new Date()', 'performance.now', 'getRandomValues', 'randomUUID', 'gsap.utils.random', 'random(...)']) {
    assert.ok(wn02.detail.includes(hint), `回执应点名 ${hint}，实得：${wn02.detail}`)
  }
  for (const hint of ['setTimeout', 'setInterval', 'requestAnimationFrame']) {
    assert.ok(wn02.detail.includes(hint), `回执应点名 ${hint}，实得：${wn02.detail}`)
  }
})

test('WN-02 不该误报：<pre> 里的代码 / 字符串里的代码名 / new Date(固定值) 都放行', async () => {
  const r = await runOnly(accept('pre-and-fixed-date.html'), ['WN-02'])
  assert.equal(resultOf(r, 'WN-02').ok, true, `误报：${resultOf(r, 'WN-02').detail}`)
})

test('WN-02 不该误报：内联库（>4KB 且含 random）整块屏蔽', async () => {
  const { writeFile, mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(join(tmpdir(), 'wn02-lib-'))
  const page = join(dir, 'page.html')
  // 造一个「像内联 GSAP」的块：>4KB、含大量 random，但那是库自身实现，不是创作者写的。
  const library = `/* fake inline lib */\n${'function rnd(){return Math.random();}\n'.repeat(200)}`
  assert.ok(library.length > 4096, '造出来的库必须超过 4KB 阈值')
  await writeFile(page, `<!DOCTYPE html><html><body data-canvas="1920x1080"><script>${library}</script></body></html>`)
  const r = await runOnly(page, ['WN-02'])
  assert.equal(resultOf(r, 'WN-02').ok, true, '内联库不该被判红')
})

test('WN-02 纯函数：stripJsComments 不误伤字符串里的 // 与 /*', async () => {
  const { stripJsComments, stripStringLiterals } = await import('../lib/web-native/rules/nondeterministic.js')
  const code = `const url = 'http://a/b'; /* Math.random() */ const t = 1; // Date.now()`
  const stripped = stripJsComments(code)
  assert.ok(stripped.includes("'http://a/b'"), '字符串里的 // 不能被当注释吃掉')
  assert.ok(!stripped.includes('Math.random'), '块注释必须去掉')
  assert.ok(!stripped.includes('Date.now'), '行注释必须去掉')
  const literal = stripStringLiterals(`go('Math.random()', \`Date.now()\`)`)
  assert.ok(!literal.includes('Math.random'), '字符串内容必须去掉')
  assert.equal(literal.includes("'"), true, '引号位置要保留（便于回溯）')
})

// ═══════════════════════════════════════════════════════════════════════════
// T-06 · WN-03 字体双分支（静态一半 + 运行时探测脚本）
// ═══════════════════════════════════════════════════════════════════════════

test('WN-03 应拒（分支 b）：无 @font-face 且命中系统字体 ⇒ FAIL 并点名跨 OS 风险', async () => {
  const r = await runOnly(reject('wn03-system-font.html'), ['WN-03'])
  const wn03 = resultOf(r, 'WN-03')
  assert.equal(wn03.ok, false, '决策 B 之后纯系统字体页必须判红（原「仅 warning」作废）')
  assert.match(wn03.detail, /pingfang sc/i, '应点名具体系统字体')
  assert.match(wn03.detail, /系统字体|Windows/, '文案必须点出跨 OS 掉字形，而不是含糊的「换机会掉字形」')
})

test('WN-03 应拒：有 @font-face 但用到的族没被覆盖，照样判红', async () => {
  const r = await runOnly(reject('wn03-uncovered.html'), ['WN-03'])
  const wn03 = resultOf(r, 'WN-03')
  assert.equal(wn03.ok, false)
  assert.match(wn03.detail, /pingfang sc/i)
  assert.match(wn03.detail, /@font-face/, '应指出这些族没有 @font-face 来源')
})

test('WN-03 不该误报：tokens.css 里有 @font-face 的合规页 / 雪橇页都通过', async () => {
  const clean = await runOnly(accept('clean.html'), ['WN-03'])
  assert.equal(resultOf(clean, 'WN-03').ok, true, `合规页被误报：${resultOf(clean, 'WN-03').detail}`)
  const sledResult = await runOnly(sled, ['WN-03'])
  assert.equal(resultOf(sledResult, 'WN-03').ok, true, `雪橇页被误报：${resultOf(sledResult, 'WN-03').detail}`)
})

test('WN-03 纯函数：通用族免检、关键字不吃、font 简写里的族也认', async () => {
  const { judgeFontsStatically, splitFamilies, declaredFontFaces } = await import('../lib/web-native/rules/font.js')
  assert.deepEqual(splitFamilies("'Noto Sans SC', sans-serif"), ['noto sans sc', 'sans-serif'])
  assert.deepEqual(splitFamilies('inherit'), [], 'inherit 是关键字不是字体')
  assert.deepEqual(declaredFontFaces(`@font-face { font-family: "Noto Sans SC"; src: url('./a.woff2') }`), ['noto sans sc'])
  const shorthand = judgeFontsStatically(`@font-face{font-family:'Noto Sans SC'} body{font:700 40px/1.2 'Noto Sans SC', sans-serif}`)
  assert.equal(shorthand.ok, true, `font 简写里的族应被认出并覆盖：${shorthand.detail}`)
  const genericOnly = judgeFontsStatically(`body{font-family:sans-serif}`)
  assert.equal(genericOnly.ok, true, '只用通用族不该判红')
})

test('WN-03 运行时探测：脚本可求值、覆盖每个族、判据含 check 与宽度差', async () => {
  const { fontRuntimeScript, judgeFontsRuntime } = await import('../lib/web-native/rules/font.js')
  const script = fontRuntimeScript(['Noto Sans SC', 'PingFang SC'])
  assert.doesNotThrow(() => new Function(`return ${script}`), '生成物必须是可求值的表达式')
  assert.match(script, /document\.fonts\.check/)
  assert.match(script, /measureText/)
  assert.match(script, /Noto Sans SC/)
  assert.match(script, /PingFang SC/)
  assert.ok(!/中文字形宽度/u.test(script), '不许用中文串测宽度差（全角恒等宽 ⇒ 误判失败，M-03）')

  assert.equal(judgeFontsRuntime(JSON.stringify({ ok: true, fontsStatus: 'loaded', size: 1, results: [{ family: 'Noto Sans SC', check: true, delta: 61.7 }] })).ok, true)
  assert.equal(judgeFontsRuntime(undefined).ok, false, '没有回执不许当通过')
  assert.equal(judgeFontsRuntime('not-json').ok, false, '回执不是 JSON 不许当通过')
  const failed = judgeFontsRuntime(JSON.stringify({ ok: false, fontsStatus: 'loaded', size: 0, results: [{ family: 'Noto Sans SC', check: false, delta: 0 }] }))
  assert.equal(failed.ok, false)
  assert.match(failed.detail, /ACAO/, '失败文案要指向 S1 路由 / ACAO 这个真实原因')
})
