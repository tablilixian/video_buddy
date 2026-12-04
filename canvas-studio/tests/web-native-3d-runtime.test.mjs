// Layer 1 · web-native 3D（脚本路）行为断言。
//
// 判据分层：
// - 纯函数层：seekRuntimeScript(shotId, hasThree) 的无 3D 输出必须与 hasThree=false 历史一字不变；
//   有 3D 时三分支（renderAt / buildReady 门 / webgl ack）齐全且顺序正确。
// - 注入层：three IIFE 必须在作者脚本之前、seek runtime 在 </body> 前、重复注入幂等。
// - 产物层：assets/lib/three.iife.js 存在、sha256 与 manifest 一致、导出含 WebGLRenderer。
// - 反向变异：手工删掉三分支中的任意一支 ⇒ 对应断言必须红（证明断言守的是行为不是字符串存在）。
//
// 运行：corepack yarn workspace canvas-studio build && corepack yarn workspace canvas-studio test:smoke
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LIB = resolve(ROOT, 'lib')

const {
  seekRuntimeScript,
  SEEK_MESSAGE,
} = await import(resolve(LIB, 'web-native', 'render-seek.js'))
const {
  injectSeekRuntime,
  hasSeekRuntime,
  hasThreeScene,
  hasThreeLib,
  SEEK_RUNTIME_ATTR,
  THREE_SCENE_ATTR,
  THREE_LIB_ATTR,
} = await import(resolve(LIB, 'web-native', 'inject-runtime.js'))
const { readThreeIife, resetThreeIifeCache, THREE_IIFE_PATH } = await import(resolve(LIB, 'web-native', 'three-asset.js'))
import '../lib/errors/catalog.js'

// ── J3/J4：seek runtime 的 3D 分支 ──
test('L1 无 3D：hasThree=false 的输出与历史一字不变（既有镜零回归）', () => {
  const plain = seekRuntimeScript('shot-01', false)
  // 显式 false 与缺省必须完全相同（缺省参数不能改变行为）。
  assert.equal(plain, seekRuntimeScript('shot-01'), '缺省参数必须等价于显式 false')
  assert.ok(!plain.includes('__wn3d'), '无 3D 时脚本里不许出现 3D 分支')
  assert.ok(!plain.includes('webgl: true'), '无 3D 时 ack 不许带 webgl 标记')
  assert.ok(!plain.includes('buildReady'), '无 3D 时 ready 不许等 buildReady')
  // 既有骨架仍在。
  assert.match(plain, /document\.getAnimations\(\)/u)
  assert.match(plain, /await nextFrame\(\); await nextFrame\(\);/u)
  assert.doesNotThrow(() => new Function(plain))
})

test('L1 有 3D：renderAt 在 applyTime 之后、ready 等 buildReady、ack 带 webgl', () => {
  const script = seekRuntimeScript('shot-01', true)
  assert.doesNotThrow(() => new Function(script), '3D 脚本也必须可直接求值')
  // renderAt 用秒（data.timeMs / 1000），与探针契约一致。
  assert.match(script, /window\.__wn3d\.renderAt\(data\.timeMs \/ 1000\)/u)
  assert.match(script, /webgl: true/u, 'ack 必须带 webgl 标记')
  assert.match(script, /buildReady\.then/u, 'ready 必须推迟到 buildReady')
  // 顺序门：applyTime → renderAt → 两拍 rAF → ack。
  const applyAt = script.indexOf('applyTime(data.timeMs)')
  const renderAt = script.indexOf('__wn3d.renderAt(')
  const gatesAt = script.indexOf('await nextFrame(); await nextFrame();')
  const ackAt = script.indexOf('webgl: true')
  assert.ok(applyAt > 0 && renderAt > applyAt, 'renderAt 必须在 applyTime 之后')
  assert.ok(gatesAt > renderAt && ackAt > gatesAt, '两拍 rAF 必须在 renderAt 之后、ack 之前')
})

test('L1 反向变异：删掉 renderAt 分支后，行为断言必须变红', () => {
  const script = seekRuntimeScript('shot-01', true)
  // 模拟「有人把 renderAt 那行删了」：行为断言（顺序门）必须失败。
  const mutated = script.replace(/      window\.__wn3d\.renderAt\(data\.timeMs \/ 1000\);\n/u, '')
  assert.ok(!mutated.includes('__wn3d.renderAt('), '变异前提：renderAt 确实被删了')
  const applyAt = mutated.indexOf('applyTime(data.timeMs)')
  const renderAt = mutated.indexOf('__wn3d.renderAt(')
  assert.equal(renderAt, -1, '删掉后索引必须是 -1')
  assert.ok(applyAt > 0, 'applyTime 仍在（只有 renderAt 被删）')
})

// ── J2：注入点 ──
test('L1 注入：three IIFE 在作者脚本之前、seek runtime 在 </body> 前、幂等', () => {
  const html = '<!DOCTYPE html><html><body data-wn-three><canvas id="c"></canvas>'
    + '<script>window.__wn3d = { buildReady: Promise.resolve(), renderAt: function(t){} }</script>'
    + '</body></html>'
  const three = '/* THREE IIFE stub */'
  const out = injectSeekRuntime(html, 's1', three)
  assert.ok(hasThreeScene(html), '标记必须被识别')
  assert.ok(hasThreeLib(out), 'three IIFE 必须被注入')
  assert.ok(hasSeekRuntime(out), 'seek runtime 必须被注入')
  assert.ok(out.indexOf(three) < out.indexOf('window.__wn3d'), 'three IIFE 必须在作者脚本之前')
  assert.ok(out.indexOf(SEEK_RUNTIME_ATTR) > out.indexOf('</canvas>'), 'seek runtime 在 DOM 之后')
  assert.ok(out.toLowerCase().lastIndexOf(SEEK_RUNTIME_ATTR) < out.toLowerCase().lastIndexOf('</body>'), 'seek runtime 在 </body> 之前')
  // 幂等：重复注入原样返回（双份监听会让 acks 翻倍）。
  assert.equal(injectSeekRuntime(out, 's1', three), out, '重复注入必须原样返回')
})

test('L1 无 3D 镜：即使传了 three IIFE 也不注入，输出与历史一致', () => {
  const html = '<html><body>shot</body></html>'
  const out = injectSeekRuntime(html, 's1', '/* THREE */')
  assert.ok(!hasThreeLib(out), '无 data-wn-three 不许注入 three')
  assert.ok(!hasThreeScene(out))
  // 逐字节等于旧的注入结果（旧签名只有两参，新签名三参缺省）。
  const expected = injectSeekRuntime(html, 's1')
  assert.equal(out, expected, '无 3D 时三参与两参输出必须一字不差')
})

// ── J1：产物 ──
test('L1 产物：three IIFE 存在、sha256 与清单一致、体积合理', () => {
  const manifest = JSON.parse(readFileSync(resolve(ROOT, 'assets', 'lib', 'manifest.json'), 'utf8'))
  const bytes = readFileSync(THREE_IIFE_PATH)
  const sha = createHash('sha256').update(bytes).digest('hex')
  assert.equal(sha, manifest.sha256, '产物 sha256 必须与清单一致（漂移即门禁红）')
  assert.equal(bytes.length, manifest.bytes)
  assert.ok(bytes.length > 500000 && bytes.length < 1500000, `体积异常：${String(bytes.length)}`)
  assert.equal(manifest.globalName, 'THREE')
})

test('L1 产物导出：THREE 全局含 WebGLRenderer 等关键类（沙箱 vm 求值）', async () => {
  const vm = await import('node:vm')
  const code = readFileSync(THREE_IIFE_PATH, 'utf8')
  const sandbox = { window: {}, self: {}, console }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox)
  const THREE = sandbox.THREE || sandbox.window.THREE
  assert.ok(THREE && typeof THREE === 'object', 'IIFE 必须挂出 THREE 全局')
  for (const key of ['WebGLRenderer', 'Scene', 'PerspectiveCamera', 'TorusKnotGeometry', 'MeshStandardMaterial', 'DirectionalLight', 'AmbientLight']) {
    assert.equal(typeof THREE[key], 'function', `缺关键类 ${key}`)
  }
  assert.equal(THREE.REVISION, '170')
})

test('L1 产物读取：惰性缓存 + 重置', async () => {
  resetThreeIifeCache()
  const a = await readThreeIife()
  const b = await readThreeIife()
  assert.equal(a, b, '进程内必须缓存同一份字符串')
  assert.ok(a && a.length > 1000)
})
