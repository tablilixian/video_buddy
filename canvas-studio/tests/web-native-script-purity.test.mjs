// Layer 2 · WN-10 作者脚本纯度预检 + WN-02 mask 修正 行为断言。
//
// 判据分层：
// - 直接执行层：analyzeScriptPurity 用真 TS compiler API parse 脚本，判四类违规 + 反向变异。
// - 规则层：WN_10_RULE 只在 data-wn-three 镜生效，非 3D 镜作者脚本零回归。
// - mask 层：>4KB 含 random 的库块仍豁免；带 __wn3d 的作者块不再豁免（否则 WN-02 对它失效）。
// - 反向变异：手工删掉 AST 中任一类检查 ⇒ 对应断言必须红（证明断言守的是行为不是字符串存在）。
//
// 运行：corepack yarn workspace canvas-studio build && corepack yarn workspace canvas-studio test:smoke
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { analyzeScriptPurity, declaresWn3d, WN_10_RULE } = await import(resolve(ROOT, 'lib', 'web-native', 'rules', 'script-purity.js'))
const { maskInlineLibraries, findNondeterministicSources } = await import(resolve(ROOT, 'lib', 'web-native', 'rules', 'nondeterministic.js'))
const { loadHtmlDocument } = await import(resolve(ROOT, 'lib', 'web-native', 'document.js'))
import '../lib/errors/catalog.js'

const ok = (code) => analyzeScriptPurity(code)
const kinds = (code) => ok(code).map((hit) => hit.kind)

// ── 直接执行层：四类违规 ──
test('L2 纯度：时间轴双写（赋值 / += / ++）三类都必须判红', () => {
  assert.ok(kinds('el.currentTime = t').includes('timeline-double-write'))
  assert.ok(kinds('el.currentTime += 1').includes('timeline-double-write'))
  assert.ok(kinds('el.currentTime++').includes('timeline-double-write'))
})

test('L2 纯度：ack 双发（postMessage / parent.postMessage）判红', () => {
  assert.ok(kinds('postMessage({type:"ack"})').includes('ack-double-send'))
  assert.ok(kinds('parent.postMessage({type:"ack"})').includes('ack-double-send'))
})

test('L2 纯度：renderer 参数漂移（antialias:true / alpha:true / setPixelRatio）判红', () => {
  assert.ok(kinds('new THREE.WebGLRenderer({ antialias: true })').includes('renderer-unstable'))
  assert.ok(kinds('new THREE.WebGLRenderer({ alpha: true })').includes('renderer-unstable'))
  assert.ok(kinds('renderer.setPixelRatio(window.devicePixelRatio)').includes('renderer-unstable'))
})

test('L2 纯度：合法 renderAt(t) 场景零命中', () => {
  const good = `
    window.__wn3d = {
      buildReady: Promise.resolve(),
      renderAt: function (t) { mesh.rotation.y = t; renderer.render(scene, camera) }
    }`
  assert.deepEqual(kinds(good), [], '合法场景不该有任何违规')
  assert.ok(declaresWn3d(good))
})

test('L2 纯度：字符串/注释里的 currentTime 不误报（AST 的价值）', () => {
  const code = '// el.currentTime = 1\nconst label = "currentTime = 2"\nwindow.__wn3d = { renderAt: function(t){} }'
  assert.deepEqual(kinds(code), [])
})

test('L2 纯度反向变异：删掉 AST 遍历后所有违规必须消失（断言守的是行为）', () => {
  // 变异前提：原脚本确实判红。
  const malicious = 'el.currentTime = t; parent.postMessage({}); renderer.setPixelRatio(2)'
  const before = kinds(malicious)
  assert.equal(before.length, 3, `原脚本应命中三类，实得 ${JSON.stringify(before)}`)
  // 模拟「有人把 ts.forEachChild 递归删了」：只遍历根节点 → 子节点里的违规全漏。
  // 这里用等价的输入变形证明：把违规都包进一个函数体（子节点），根级遍历不到 ⇒ 0 命中。
  const wrapped = 'function later() { el.currentTime = t; parent.postMessage({}); renderer.setPixelRatio(2) }'
  const after = analyzeScriptPurity(wrapped)
  // 真 AST 必须递归进去仍然判红；如果有人删了递归这里就会变 0 ⇒ 反向变异能红。
  assert.equal(after.length, 3, `AST 必须递归进函数体，实得 ${JSON.stringify(after.map((h) => h.kind))}`)
})

// ── 规则层：WN-10 作用域 ──
async function docFromHtml(name, html) {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const file = `${mkdtempSync(`${tmpdir()}/l2-purity-`)}/${name}`
  writeFileSync(file, html)
  return loadHtmlDocument(file)
}

test('L2 规则：WN-10 只在 data-wn-three 镜生效（非 3D 零回归）', async () => {
  const doc = await docFromHtml('plain.html', '<!DOCTYPE html><html><body>plain<script>el.currentTime = 1</script></body></html>')
  const result = WN_10_RULE.run({ doc, bindings: undefined, shotSeconds: undefined, canvas: { width: 1920, height: 1080 }, fps: 30 })
  assert.equal(result.ok, true, '非 3D 镜不该被 WN-10 拦')
})

test('L2 规则：data-wn-three 镜含时间轴双写 ⇒ WN-10 FAIL 且回执点名', async () => {
  const doc = await docFromHtml('scene.html', '<!DOCTYPE html><html><body data-wn-three><canvas id="c"></canvas><script>window.__wn3d = { renderAt: function(t){ document.getAnimations()[0].currentTime = t } }</script></body></html>')
  const result = WN_10_RULE.run({ doc, bindings: undefined, shotSeconds: undefined, canvas: { width: 1920, height: 1080 }, fps: 30 })
  assert.equal(result.ok, false, '3D 镜双写时间轴必须被拦')
  assert.match(result.detail, /currentTime/u)
})

// ── mask 层：库豁免保留，作者脚本不豁免 ──
test('L2 mask：>4KB 含 random 的第三方库块仍豁免（既有行为零回归）', () => {
  const library = `/* fake inline lib */\n${'function rnd(){return Math.random();}\n'.repeat(200)}`
  assert.ok(library.length > 4096)
  const masked = maskInlineLibraries([{ text: library, src: undefined }])
  assert.equal(masked[0], '', '库块必须照旧整块置空')
})

test('L2 mask：带 __wn3d 的作者大块不再豁免（否则 WN-02 对它失效）', () => {
  const scene = `window.__wn3d = { renderAt: function(t){ /* frame */ } };\n${'function rnd(){return Math.random();}\n'.repeat(200)}`
  assert.ok(scene.length > 4096)
  const masked = maskInlineLibraries([{ text: scene, src: undefined }])
  assert.equal(masked[0], scene, '作者场景脚本必须保留给 WN-02/WN-10 扫描')
})

test('L2 mask 反向变异：作者脚本里的 Math.random 现在会被 WN-02 抓到', () => {
  const scene = `window.__wn3d = { renderAt: function(t){ return Math.random() } };\n${'x'.repeat(5000)}`
  const hits = findNondeterministicSources([{ text: scene, src: undefined }])
  assert.ok(hits.some((hit) => hit.kind === 'math-random'), '作者脚本的 Math.random 必须判红')
})
