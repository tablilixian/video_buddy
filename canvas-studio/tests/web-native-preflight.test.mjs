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
import { existsSync, readdirSync } from 'node:fs'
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

test('WN-03 不许误报 token 写法：`font-family: var(--wn-font-body)` 是 tokens.css 推荐的用法', async () => {
  const { judgeFontsStatically, expandVarRefs, customProperties } = await import('../lib/web-native/rules/font.js')
  // tokens.css 的真实形态（`tokens-css.ts` 输出的就是这一份：值不带外层双引号）。
  const tokensCss = `
    @font-face { font-family: "Noto Sans SC"; src: url("./fonts/noto-sans-sc-400.woff2") format("woff2"); font-weight: 400 }
    :root { --wn-font-display: 'Noto Sans SC', sans-serif; --wn-font-body: 'Noto Sans SC', sans-serif; }
  `
  const page = `body { font-family: var(--wn-font-body); } .kpi { font: 700 40px/1.2 var(--wn-font-display); }`
  const verdict = judgeFontsStatically(`${tokensCss}\n${page}`)
  assert.equal(verdict.ok, true, `用 token 的合规页被判红：${verdict.detail}`)
  assert.deepEqual(verdict.used.sort(), ['noto sans sc'], '展开后只该剩下真实字体族（sans-serif 是通用族）')

  // 外层双引号版（手写 CSS 常见）：引号要成串剥，否则会得到 `'noto sans sc'` 与声明对不上。
  const quoted = judgeFontsStatically(
    `@font-face{font-family:'Noto Sans SC'}\n:root{--f:"'Noto Sans SC', sans-serif"}\nbody{font-family:var(--f)}`,
  )
  assert.equal(quoted.ok, true, `带外层双引号的 token 值被判红：${quoted.detail}`)

  // 展开函数本身：带 fallback、未定义、环形定义都不能把预检拖死。
  const props = customProperties(tokensCss)
  assert.equal(expandVarRefs('var(--wn-font-body)', props), "'Noto Sans SC', sans-serif")
  assert.equal(expandVarRefs('var(--nope, monospace)', props), 'monospace')
  assert.equal(expandVarRefs('var(--nope)', props), '')
  const loop = customProperties(':root{--a: var(--b); --b: var(--a);}')
  assert.doesNotThrow(() => expandVarRefs('var(--a)', loop), '环形定义会死循环 ⇒ 必须有深度上限')

  // 假阳性修了，真阳性不能被顺手放过：token 指向一个没有 @font-face 的系统字体仍然判红。
  const bad = judgeFontsStatically(`:root{--wn-font-body:"PingFang SC",sans-serif}\nbody{font-family:var(--wn-font-body)}`)
  assert.equal(bad.ok, false, 'token 展开后指向系统字体仍须判红（别把闸改成永远绿）')
  assert.match(bad.detail, /pingfang sc/u, '失败文案要点名展开后的真实字体族')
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

// ═══════════════════════════════════════════════════════════════════════════
// T-07 · WN-06 时长覆盖 / WN-07 变量绑定 / WN-08 seek 幂等
// ═══════════════════════════════════════════════════════════════════════════
const SAMPLES = join(FIXTURES, 'llm-samples')
const sample = (name) => join(SAMPLES, name)

test('WN-06 应拒：finite 动画只覆盖 45% 镜时长（shot-01 的同款形态）', async () => {
  const r = await runOnly(reject('wn06-short.html'), ['WN-06'], { shotSeconds: 5 })
  const wn06 = resultOf(r, 'WN-06')
  assert.equal(wn06.ok, false)
  assert.equal(wn06.severity, 'error')
  assert.match(wn06.detail, /2\.25s/, '要报出动画实际结束时间')
  assert.match(wn06.detail, /45%/, '要报出覆盖率')
  assert.match(wn06.detail, /末段无内容变化/, '文案要说明后果')
})

test('WN-06 应拒：animation 引用了不存在的 @keyframes（名字笔误 ⇒ 画面一动不动）', async () => {
  const r = await runOnly(reject('wn06-unknown-name.html'), ['WN-06'], { shotSeconds: 4 })
  const wn06 = resultOf(r, 'WN-06')
  assert.equal(wn06.ok, false)
  assert.match(wn06.detail, /未定义的 @keyframes/u)
  assert.match(wn06.detail, /fadein/, '要点名写错的那个名字')
  assert.match(wn06.detail, /fadeIn/, '要给出已声明的名字供对照')
})

test('WN-06 应拒：没有镜时长就判不了 —— 不许写一条永远绿的「通过」', async () => {
  const r = await runOnly(reject('wn06-short.html'), ['WN-06'], { shotSeconds: 0 })
  const wn06 = resultOf(r, 'WN-06')
  assert.equal(wn06.ok, false)
  assert.match(wn06.detail, /未提供镜时长/u)
})

test('WN-06 不该误报：finite 覆盖 80% + infinite 已声明 data-loop 全过', async () => {
  const r = await runOnly(accept('wn06-cover.html'), ['WN-06'])
  const wn06 = resultOf(r, 'WN-06')
  assert.equal(wn06.ok, true, `合规页被判红：${wn06.detail}`)
  assert.match(wn06.detail, /80%/, '覆盖率要算对：max(1.05s, 4.8s) / 6s')
  assert.match(wn06.detail, /data-loop/u)
})

test('WN-06 钉死判据：有 infinite 也不豁免 finite 覆盖率（否则挂一条隐藏循环就能绕过时长覆盖）', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(join(tmpdir(), 'wn06-entrance-'))
  // 真实形态：标题 0.9s 入场（0.2s 延迟 + 0.9s = 1.10s ⇒ 覆盖 6s 的 18%）+ 整镜呼吸光 6s infinite。
  const html = `<!DOCTYPE html><html><head><link rel="stylesheet" href="tokens.css"><style>
    body{width:1920px;height:1080px;margin:0;overflow:hidden;font-family:var(--wn-font-body)}
    .title{animation:rise .9s ease-out .2s forwards}
    @keyframes rise{from{opacity:0;transform:translateY(48px)}to{opacity:1;transform:none}}
    .glow{animation:breathe 6s ease-in-out infinite}
    @keyframes breathe{0%,100%{opacity:.35}50%{opacity:.7}}
  </style></head><body data-canvas="1920x1080" data-shot-seconds="6" data-loop="true">
    <div class="glow"></div><h1 class="title" data-bind="hero.title">___</h1></body></html>`
  await writeFile(join(dir, 'index.html'), html, 'utf8')
  await writeFile(join(dir, 'tokens.css'), `
    @font-face { font-family: 'Noto Sans SC'; src: url('./f.woff2') format('woff2') }
    :root { --wn-font-body: 'Noto Sans SC', sans-serif; }`, 'utf8')
  const r = await runOnly(join(dir, 'index.html'), ['WN-06'])
  const wn06 = resultOf(r, 'WN-06')
  assert.equal(wn06.ok, false, '短入场 + 环境循环仍须判红（判据可绕就不是闸）')
  assert.match(wn06.detail, /18%/, '要报出 finite 的实际覆盖率，让人知道差多少')
  assert.match(wn06.detail, /60%/, '要给出下限，创作者才知道该把动作拉到多长')
})

test('WN-06 不该误报：无动画的静态镜不判覆盖（整镜一张画面是合法产物）', async () => {
  const r = await runOnly(accept('pre-and-fixed-date.html'), ['WN-06'])
  const wn06 = resultOf(r, 'WN-06')
  assert.equal(wn06.ok, true, `静态镜被判红：${wn06.detail}`)
  assert.match(wn06.detail, /静态镜/u)
})

test('WN-06 告警：infinite 未声明 data-loop 只告警，不阻断渲染', async () => {
  const r = await runOnly(sample('shot-03.html'), ['WN-06'], { shotSeconds: 5 })
  const wn06 = resultOf(r, 'WN-06')
  assert.equal(wn06.ok, false, '漏声明要出现在回执里')
  assert.equal(wn06.severity, 'warning', '但不能阻断渲染（§5.1：疏漏 ≠ 错误）')
  assert.match(wn06.detail, /data-loop/u)
  assert.equal(r.ok, true, 'warning 不影响整体 ok')
  assert.equal(r.errors.length, 0)
  assert.equal(r.warnings.length, 1)
})

test('WN-06 不该误报：慢速环境循环（54s infinite）不按「单周期 ≤ 镜时长」判死', async () => {
  // 文档 §5.1 字面要求「单周期 ≤ 镜时长」，但真实样本 `rotate 54s linear infinite` 是
  // 慢速环境循环：5s 镜内每帧都在变，正是视频该有的样子。判死会与 §14.4 的 5/6 矛盾
  // （执行记录 D-10）。这里钉死「不判上限」这个结论，防止有人照字面把它加回来。
  const r = await runOnly(sample('shot-03.html'), ['WN-06'], { shotSeconds: 5 })
  assert.doesNotMatch(resultOf(r, 'WN-06').detail, /超过镜时长/u)
})

test('T-07 判据：6 个 LLM 样本跑出 5/6，唯一失分是 shot-01（覆盖 45%）', async () => {
  const outcomes = []
  for (const name of ['shot-01.html', 'shot-02.html', 'shot-03.html', 'shot-04.html', 'shot-05.html', 'shot-06.html']) {
    const doc = await loadHtmlDocument(sample(name))
    const result = runPreflight(doc, { only: ['WN-06', 'WN-07', 'WN-08'], shotSeconds: 5, canvas: CANVAS })
    outcomes.push({ name, ok: result.ok, errors: result.errors })
  }
  const passed = outcomes.filter((entry) => entry.ok)
  assert.equal(passed.length, 5, `通过率应为 5/6，实际 ${String(passed.length)}/6：${JSON.stringify(outcomes.map((o) => [o.name, o.ok]))}`)
  const failed = outcomes.filter((entry) => !entry.ok)
  assert.deepEqual(failed.map((entry) => entry.name), ['shot-01.html'], '唯一失分必须是 shot-01')
  assert.match(failed[0].errors.join(' '), /45%/, '失分原因必须是「只覆盖 45%」，不是别的')
})

test('WN-07 应拒：{{token}} 模板残留（本路线只认 data-bind）', async () => {
  const r = await runOnly(reject('wn07-residue.html'), ['WN-07'])
  const wn07 = resultOf(r, 'WN-07')
  assert.equal(wn07.ok, false)
  assert.match(wn07.detail, /\{\{ title \}\}/u, '要点名残留的模板串')
  assert.match(wn07.detail, /data-bind/u, '要指向正确语法')
})

test('WN-07 应拒：已标 data-bind 但连占位文本都没有', async () => {
  const r = await runOnly(reject('wn07-empty-bind.html'), ['WN-07'])
  const wn07 = resultOf(r, 'WN-07')
  assert.equal(wn07.ok, false)
  assert.match(wn07.detail, /没写占位文本/u)
  assert.match(wn07.detail, /title/, '要点名哪个 token')
})

test('WN-07 不该误报：___ 下划线占位与真实文案都放行；<pre> 里的 {{}} 是样例', async () => {
  const r = await runOnly(accept('wn07-bind.html'), ['WN-07'])
  const wn07 = resultOf(r, 'WN-07')
  assert.equal(wn07.ok, true, `合规页被判红：${wn07.detail}`)
  assert.match(wn07.detail, /3 处 data-bind/u)
  assert.match(wn07.detail, /2 处待注入/u, '___ 要被识别成「待注入」而不是残留')

  // `<pre>` 里展示 {{ token }} 是讲解用的样例，遮罩之后不该判红。
  const preResult = await runOnly(accept('pre-and-fixed-date.html'), ['WN-07'])
  assert.equal(resultOf(preResult, 'WN-07').ok, false, '这个页面没有 data-bind，应给出告警')
  assert.equal(resultOf(preResult, 'WN-07').severity, 'warning', '没有 data-bind 是告警不是错误')
  assert.doesNotMatch(resultOf(preResult, 'WN-07').detail, /\{\{/, '<pre> 里的模板串不该被算成残留')
})

test('S1 盘上 data.json 读不出来（bindingsError）⇒ WN-07 判 error：渲染时注入必然失败', async () => {
  const doc = await loadHtmlDocument(accept('wn07-bind.html'))
  const broken = runPreflight(doc, {
    only: ['WN-07'],
    bindingsError: 'data.json 不是合法 JSON（Unexpected end of JSON input）',
  })
  const wn07 = resultOf(broken, 'WN-07')
  assert.equal(wn07.ok, false)
  assert.equal(wn07.severity, 'error', '必须是 error（要挡渲染），不能是告警')
  assert.match(wn07.detail ?? '', /不是合法 JSON/u, '要带上读不出来的原因')
  assert.match(wn07.detail ?? '', /原样入片/u, '要说清后果')
  assert.equal(broken.ok, false)

  // 反向对照：不给 bindingsError 时同一样本照旧按「未提供 data」放行。
  const untouched = runPreflight(doc, { only: ['WN-07'] })
  assert.equal(resultOf(untouched, 'WN-07').ok, true)
})

test('WN-07 给了 data 才做键名对账：缺键判红、多键告警、齐了对上', async () => {
  const doc = await loadHtmlDocument(accept('wn07-bind.html'))

  const ok = runPreflight(doc, {
    only: ['WN-07'],
    bindings: { kpi_value: 42, kpi_label: '增长率', conclusion: '结论文案' },
  })
  assert.equal(resultOf(ok, 'WN-07').ok, true, `键齐了不该判红：${resultOf(ok, 'WN-07').detail}`)
  assert.match(resultOf(ok, 'WN-07').detail, /一一对上/u)

  const missing = runPreflight(doc, { only: ['WN-07'], bindings: { kpi_value: 42 } })
  const missingResult = resultOf(missing, 'WN-07')
  assert.equal(missingResult.ok, false)
  assert.equal(missingResult.severity, 'error')
  assert.match(missingResult.detail, /缺 2 个 token/u)
  assert.match(missingResult.detail, /kpi_label/)

  const unused = runPreflight(doc, {
    only: ['WN-07'],
    bindings: { kpi_value: 42, kpi_label: '增长率', conclusion: '结论文案', extra_key: 1 },
  })
  const unusedResult = resultOf(unused, 'WN-07')
  assert.equal(unusedResult.ok, false)
  assert.equal(unusedResult.severity, 'warning')
  assert.match(unusedResult.detail, /extra_key/)
})

test('WN-08 静态标 skipped：不许把「判不了」显示成「通过」', async () => {
  const r = await runOnly(accept('wn07-bind.html'), ['WN-08'])
  const wn08 = resultOf(r, 'WN-08')
  assert.equal(wn08.skipped, true)
  assert.match(String(wn08.detail), /静态不可判/u, 'skipped 要留一句「去哪判」')
  assert.match(String(wn08.detail), /0\.01%/u)
})

test('WN-08 比较器：同帧连截必须逐字节全等；往返允许 ≤0.01% 像素差', async () => {
  const { compareFrames, roundTripAcceptable, sameFrameStable, ROUNDTRIP_MAX_DIFF_RATIO } =
    await import('../lib/web-native/rules/idempotent.js')
  assert.equal(ROUNDTRIP_MAX_DIFF_RATIO, 0.0001)

  const pixels = 100 * 100
  const frame = new Uint8Array(pixels * 4).fill(7)
  const same = new Uint8Array(pixels * 4).fill(7)
  assert.equal(compareFrames(frame, same).identical, true)
  assert.equal(sameFrameStable(compareFrames(frame, same)), true)

  // 一个像素的一个通道差 1 —— 同帧连截判不等（严格），但往返属于可接受（远小于 0.01% * 10k）。
  const onePixel = new Uint8Array(same)
  onePixel[4 * 55] = 8
  const diff = compareFrames(frame, onePixel)
  assert.equal(diff.identical, false)
  assert.equal(diff.diffPixels, 1)
  assert.equal(diff.maxChannelDelta, 1)
  assert.equal(sameFrameStable(diff), false)
  assert.equal(roundTripAcceptable(diff), true)

  // 长度不等 = 换了画幅/换了画面，直接判不等且 100%，不能靠「逐字节比到尾部」蒙过去。
  const wrongSize = new Uint8Array(pixels * 4 + 4).fill(7)
  const resized = compareFrames(frame, wrongSize)
  assert.equal(resized.identical, false)
  assert.equal(resized.ratio, 1)

  // 抗锯齿量级的差（0.0053%）在往返口径里通过，超过 0.01% 才不接受。
  const aa = new Uint8Array(same)
  for (let i = 0; i < 5; i += 1) aa[4 * i] = 9
  assert.equal(roundTripAcceptable(compareFrames(frame, aa)), false, '5/10000 = 0.05% 已超 0.01% 阈值')
})

// ═══════════════════════════════════════════════════════════════════════════
// T-08 · 反向变异测试集的「闸」：每条规则都要有应拒样本，accept 样本 0 误报
// ═══════════════════════════════════════════════════════════════════════════
// 这一组不是「再测一遍规则」，而是把**测试集自身的完备性**钉住：少了哪条规则的
// 应拒样本、哪个 accept 文件被误报，都会在这里红 —— 否则规则改坏了却没人发现，
// 而「通过率」看起来依然是绿的。
const REJECT_CASES = [
  ['WN-01', 'wn01-external.html'],
  ['WN-02', 'wn02-random.html'],
  ['WN-03', 'wn03-system-font.html'],
  ['WN-03', 'wn03-uncovered.html'],
  ['WN-04', 'wn04-missing.html'],
  ['WN-05', 'wn05-canvas.html'],
  ['WN-06', 'wn06-short.html'],
  ['WN-06', 'wn06-unknown-name.html'],
  ['WN-07', 'wn07-residue.html'],
  ['WN-07', 'wn07-empty-bind.html'],
  ['WN-09', 'wn09-audio.html'],
  ['WN-10', 'wn10-timeline.html'],
  ['WN-11', 'wn11-svg-var.html'],
  ['WN-12', 'wn12-div-in-svg.html'],
  ['WN-13', 'wn13-dasharray.html'],
  ['WN-14', 'wn14-mechanism.html'],
]

test('T-08 覆盖闸：所有静态规则都有仓库内应拒样本，且真的判红', async () => {
  const { PREFLIGHT_RULES } = await import('../lib/web-native/preflight.js')
  const covered = new Set(REJECT_CASES.map(([id]) => id))

  for (const rule of PREFLIGHT_RULES) {
    if (rule.runtime === true) continue
    assert.ok(covered.has(rule.id), `${rule.id} 没有任何应拒样本 —— 改坏了也没人会红`)
  }

  for (const [id, file] of REJECT_CASES) {
    assert.ok(existsSync(reject(file)), `应拒样本不在仓库内：reject/${file}`)
    const doc = await loadHtmlDocument(reject(file))
    const result = runPreflight(doc, { only: [id], shotSeconds: 5, canvas: CANVAS })
    const entry = resultOf(result, id)
    assert.equal(entry.ok, false, `${file} 本该被 ${id} 判红，实际通过：${entry.detail ?? ''}`)
    assert.ok(
      result.errors.length + result.warnings.length > 0,
      `${id} 判红却没进 errors/warnings（回执会看不到）`,
    )
  }
})

test('T-08 覆盖闸：WN-08 是 runtime 规则，必须带 runtimeNote（skipped 不许等于「通过」）', async () => {
  const { PREFLIGHT_RULES } = await import('../lib/web-native/preflight.js')
  const runtime = PREFLIGHT_RULES.filter((rule) => rule.runtime === true).map((rule) => rule.id)
  assert.deepEqual(runtime, ['WN-08'], '目前只有 seek 幂等是运行时规则；多出来的必须有人给 runtimeNote')
  const wn08 = PREFLIGHT_RULES.find((rule) => rule.id === 'WN-08')
  assert.ok((wn08?.runtimeNote ?? '').length > 10, 'WN-08 缺 runtimeNote：回执里 skipped 会被读成通过')
})

// ── CV-502 · J6：三条质量 warning（真机 ca6489da 的缺陷全在旧预检射程外）──
test('WN-11 告警：SVG 表现属性里的 var() 必须命中（style 里的 var() 是合法写法）', async () => {
  const r = await runOnly(reject('wn11-svg-var.html'), ['WN-11'])
  const entry = resultOf(r, 'WN-11')
  assert.equal(entry.ok, false, '表现属性里的 var() 必须报出来')
  assert.equal(entry.severity, 'warning', 'J6 第一条：只告警，不挡渲染')
  assert.equal(r.ok, true, 'warning 不该改变 preflight.ok')
  assert.match(entry.detail, /fill/u)
  assert.match(entry.detail, /style=/u, '要给出可照做的改法')

  const { findDivInSvg, findDashLengthIssues } = await import('../lib/web-native/rules/authoring.js')
  assert.deepEqual(findDivInSvg('<svg><foreignObject><div>x</div></foreignObject></svg>'), [], 'foreignObject 里的 div 合法')
  assert.deepEqual(findDashLengthIssues([]), [])
})

test('WN-12 告警：svg 内游离的 div 命中；foreignObject 内的 div 不误报', async () => {
  const r = await runOnly(reject('wn12-div-in-svg.html'), ['WN-12'])
  const entry = resultOf(r, 'WN-12')
  assert.equal(entry.ok, false)
  assert.equal(entry.severity, 'warning')
  assert.match(entry.detail, /<div>/u)
  assert.equal(r.ok, true)
})

test('WN-13 告警：虚线周期贴近线长却不相等时命中；装饰性虚线不误报', async () => {
  const r = await runOnly(reject('wn13-dasharray.html'), ['WN-13'])
  const entry = resultOf(r, 'WN-13')
  assert.equal(entry.ok, false, '1084 vs 1424 这类「想画满却没对上」必须报')
  assert.equal(entry.severity, 'warning')
  assert.match(entry.detail, /stroke-dasharray/u)
  assert.equal(r.ok, true)

  const { findDashLengthIssues, shapeLength } = await import('../lib/web-native/rules/authoring.js')
  const elements = (attrs) => [{ tag: 'line', attributes: attrs, raw: '' }]
  // 装饰性虚线：周期 10、线长 1424 —— 本来就该重复，不提示。
  assert.deepEqual(findDashLengthIssues(elements([
    { name: 'x1', value: '0' }, { name: 'y1', value: '0' }, { name: 'x2', value: '1424' }, { name: 'y2', value: '0' },
    { name: 'stroke-dasharray', value: '10' },
  ])), [])
  // 画满整条：周期 = 线长 ⇒ 通过。
  assert.deepEqual(findDashLengthIssues(elements([
    { name: 'x1', value: '0' }, { name: 'y1', value: '0' }, { name: 'x2', value: '1424' }, { name: 'y2', value: '0' },
    { name: 'stroke-dasharray', value: '1424' },
  ])), [])
  assert.equal(shapeLength({ tag: 'circle', attributes: [{ name: 'r', value: '100' }], raw: '' }), 2 * Math.PI * 100)
})

test('T-08 accept 0 误报：accept/ 下每个文件全规则跑都不得有 error', async () => {
  const dir = join(FIXTURES, 'accept')
  const files = readdirSync(dir).filter((name) => name.endsWith('.html')).sort()
  assert.ok(files.length >= 4, `accept 样本太少（${String(files.length)} 个），误报覆盖率不够`)
  const offenders = []
  for (const name of files) {
    const result = await preflightFile(join(dir, name), { canvas: CANVAS })
    for (const entry of result.results) {
      if (entry.skipped || entry.ok || entry.severity !== 'error') continue
      offenders.push(`${name} → ${entry.id}: ${entry.detail ?? ''}`)
    }
  }
  assert.deepEqual(offenders, [], 'accept 样本被误报（规则的假阳性会让创作者绕过规则）')
})
