// 脚本镜移植器（`scripts/ev-port-shot.mjs`）静态解析/改写纯函数门禁（CV-540）。
//
// 为什么单测这些纯函数：移植器的产物（HTML/模板）有独立门禁，但「多行 import / 常量 fps·duration /
// currentTime 改名 / 无操作 setPixelRatio」这几类上游写法的解析质量只能靠单元用例锁住——
// 它们同时是 132 重扫解锁面的依据（61 → 126）。
//
// 运行：node --test tests/ev-port-shot.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseStage,
  hasTopLevelAwait,
  parseModuleImports,
  rewriteDemoImports,
  renameCurrentTimeProperties,
  stripNoopSetPixelRatio,
} from '../scripts/ev-port-shot.mjs'

test('移植器静态解析：duration/fps 字面量、常量、简写、默认 fps=30；动态/缺失明确报错', () => {
  const literal = parseStage('const st = new ExplainerStage({ id: "x", title: "T", duration: 24, fps: 30, bg: "#112233" });')
  assert.equal(literal.duration, 24)
  assert.equal(literal.fps, 30)
  assert.equal(literal.fpsDefaulted, false)
  assert.equal(literal.variable, 'st')
  assert.equal(literal.stageId, 'x')
  assert.equal(literal.title, 'T')
  assert.equal(literal.bg, '#112233')
  assert.equal(literal.hasCapture, false)

  const multiConst = parseStage('const duration = 24, fps = 30;\nconst stage = new ExplainerStage({ id: "m", fps, duration, capture: true });')
  assert.equal(multiConst.duration, 24)
  assert.equal(multiConst.fps, 30)
  assert.equal(multiConst.variable, 'stage')
  assert.equal(multiConst.hasCapture, true)

  const constRef = parseStage('const DURATION = 20;\nconst st = new ExplainerStage({ duration: DURATION });')
  assert.equal(constRef.duration, 20)
  assert.equal(constRef.fps, 30, '缺省 fps 按上游 ExplainerStage 默认 30')
  assert.equal(constRef.fpsDefaulted, true)

  const strNum = parseStage('const FPS = "25";\nconst st = new ExplainerStage({ duration: "12.5", fps: FPS });')
  assert.equal(strNum.duration, 12.5)
  assert.equal(strNum.fps, 25)

  const expr = parseStage('const st = new ExplainerStage({ duration: 4 * 5, fps: 60 / 2 });')
  assert.equal(expr.duration, 20)
  assert.equal(expr.fps, 30)

  assert.throws(() => parseStage('const st = new ExplainerStage({ fps: 30 });'), /缺 duration/u)
  assert.throws(() => parseStage('const st = new ExplainerStage({ duration: scenes.at(-1).end + 1, fps: 30 });'), /duration 无法静态解析/u)
  assert.throws(() => parseStage('const st = new ExplainerStage({ duration: 24, fps: window.FPS });'), /fps 无法静态解析/u)
  assert.throws(() => parseStage('const x = 1;'), /找不到 `const <id> = new ExplainerStage/u)
})

test('移植器顶层 await 检测：只拦模块顶层的 await（函数体内的不算）', () => {
  assert.equal(hasTopLevelAwait('const note = new Image(); await note.decode();\nconst stage = new ExplainerStage({ duration: 24 });'), true)
  assert.equal(hasTopLevelAwait('const [a, b] = await Promise.all([x.decode(), y.decode()]);'), true)
  assert.equal(hasTopLevelAwait('async function load() { await img.decode(); }\nload();'), false)
  assert.equal(hasTopLevelAwait('const f = async () => { await x.decode(); };'), false)
  assert.equal(hasTopLevelAwait('const stage = new ExplainerStage({ duration: 24 });'), false)
})

test('移植器 import 语句解析：多行/别名/namespace/default/副作用，识别动态 import 与 export', () => {
  const code = [
    'import { ExplainerStage } from "/core/runtime/stage.js";',
    'import {',
    '  computeBeatCamera,',
    '  drawSpotlightBackdrop as spot,',
    '} from "/core/runtime/cinema-fx.js";',
    'import * as THREE from "three";',
    'import def from "three";',
    'import "/core/runtime/extra.js";',
  ].join('\n')
  const parsed = parseModuleImports(code)
  assert.deepEqual(parsed.imports.map((item) => item.specifier), [
    '/core/runtime/stage.js',
    '/core/runtime/cinema-fx.js',
    'three',
    'three',
    '/core/runtime/extra.js',
  ])
  assert.equal(parsed.dynamicImport, false)
  assert.equal(parsed.hasExport, false)
  assert.equal(parsed.importMeta, false)
  // 多行 import 的 statementText 完整覆盖整条语句
  assert.match(parsed.imports[1].statementText, /drawSpotlightBackdrop as spot,/u)
  assert.ok(parsed.imports[1].start > parsed.imports[0].start)

  assert.equal(parseModuleImports('const m = import("./x.js");').dynamicImport, true)
  assert.equal(parseModuleImports('console.log(import.meta.url)').importMeta, true)
  assert.equal(parseModuleImports('export function f() {}').hasExport, true)
  assert.equal(parseModuleImports('export default 1').hasExport, true)
})

test('移植器 import 改写：多行语句只换 specifier、保留换行与绑定；白名单外模块拒绝', () => {
  const code = [
    'import {',
    '  Easing,',
    '  clamp,',
    '} from "/core/runtime/motion.js";',
    'import * as THREE from "three";',
    'import { RoundedBoxGeometry } from "/node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js";',
    'import * as T from "/node_modules/three/build/three.module.js";',
    'const x = 1;',
  ].join('\n')
  const result = rewriteDemoImports(code)
  assert.deepEqual(result.runtimeFiles, ['motion.js'])
  assert.deepEqual(result.addons, ['geometries/RoundedBoxGeometry.js'])
  assert.ok(result.code.includes('import {\n  Easing,\n  clamp,\n} from "./runtime/motion.js";'), '多行 import 应只替换 specifier')
  assert.ok(result.code.includes('from "three"'))
  assert.ok(result.code.includes('"/node_modules/three/build/three.module.js"'))
  assert.ok(result.code.includes('"/node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js"'))
  assert.ok(result.code.includes('const x = 1;'))

  assert.throws(
    () => rewriteDemoImports('import { OrbitControls } from "/node_modules/three/examples/jsm/controls/OrbitControls.js";'),
    /白名单外的 three addon/u,
  )
  assert.throws(() => rewriteDemoImports('import x from "lodash";'), /未支持的模块引用：lodash/u)
  assert.throws(() => rewriteDemoImports('const m = import("./x.js");'), /动态 import/u)
  assert.throws(() => rewriteDemoImports('export const a = 1;'), /含 export/u)
  assert.throws(() => rewriteDemoImports('const x = 1;'), /找不到静态 import 声明/u)
})

test('移植器 currentTime 改名：只改属性名/解构键，不动字符串与注释', () => {
  const code = [
    '// st.currentTime should stay in comment',
    'const label = "st.currentTime";',
    'const raw = `v=${st.currentTime}`;',
    'const t = st.currentTime;',
    'st.currentTime = 1;',
    'const {currentTime: localT} = stage;',
    'const { currentTime } = stage;',
    'const obj = { currentTime: 0 };',
    'if (stage.currentTime < 2) {}',
  ].join('\n')
  const out = renameCurrentTimeProperties(code)
  assert.ok(out.includes('// st.currentTime should stay in comment'), '注释不改')
  assert.ok(out.includes('"st.currentTime"'), '字符串不改')
  assert.ok(out.includes('`v=${st.__evT}`'), '模板表达式里的属性访问应改名')
  assert.ok(out.includes('const t = st.__evT;'))
  assert.ok(out.includes('st.__evT = 1;'))
  assert.ok(out.includes('const {__evT: localT} = stage;'))
  assert.ok(out.includes('const { __evT: currentTime } = stage;'))
  assert.ok(out.includes('const obj = { currentTime: 0 };'), '普通对象字面量字段不改')
  assert.ok(out.includes('if (stage.__evT < 2) {}'))
  // 去掉注释与字符串后，不应再有任何 `.currentTime` 属性访问残留
  const codeOnly = out.replace(/\/\/[^\n]*/gu, '').replace(/"[^"]*"/gu, '""')
  assert.ok(!/\.currentTime\b/u.test(codeOnly))

  const noChange = 'const label = "currentTime"; // currentTime\n'
  assert.equal(renameCurrentTimeProperties(noChange), noChange)
})

test('移植器 setPixelRatio：删去无操作 setPixelRatio(1)，非 1 调用拒绝', () => {
  const code = 'const renderer = new THREE.WebGLRenderer({ alpha: true });\nrenderer.setPixelRatio(1);\nrenderer.setSize(1920, 1080);'
  const result = stripNoopSetPixelRatio(code)
  assert.equal(result.removed, 1)
  assert.ok(!result.code.includes('setPixelRatio'))
  assert.ok(result.code.includes('renderer.setSize(1920, 1080);'))
  assert.equal(stripNoopSetPixelRatio('const a = 1;').removed, 0)
  assert.throws(() => stripNoopSetPixelRatio('renderer.setPixelRatio(window.devicePixelRatio);'), /只允许删去无操作的 setPixelRatio\(1\)/u)
  assert.throws(() => stripNoopSetPixelRatio('renderer.setPixelRatio(2);'), /只允许删去无操作的 setPixelRatio\(1\)/u)
})
