// CV-500 · T-09：`applyBindings(html, data)` 注入的判据。
//
// 三条边界各有用例钉死（子节点保留 / 未命中抛错 / 值当文本转义），三个注入类别
// （文案 / 数字 / 嵌套 key）按文档判据各来一条；最后一条把注入结果交回 WN-07，
// 确认「注入后无残留」与「预检判无残留」是同一个结论（两处不同结论就等于没判）。
//
// 运行：corepack yarn workspace canvas-studio build && corepack yarn workspace canvas-studio test:smoke
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  applyBindings,
  bindingsNote,
  escapeBindingText,
  formatBindingValue,
  resolveToken,
} from '../lib/web-native/bindings.js'
import { preflightFile, runPreflight } from '../lib/web-native/preflight.js'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = resolve(HERE, 'fixtures', 'web-native')
const CANVAS = { width: 1920, height: 1080 }

// ── 三类注入 ──
test('T-09 注入·文案：data-bind 元素的文本被替换，属性与结构不动', () => {
  const html = '<div class="t" data-bind="title">___</div>'
  const result = applyBindings(html, { title: '凌晨三点的门外人' })
  assert.equal(result.html, '<div class="t" data-bind="title">凌晨三点的门外人</div>')
  assert.deepEqual(result.injected, [{ token: 'title', value: '凌晨三点的门外人', tag: 'div' }])
  assert.match(bindingsNote(result), /已注入 1 处：title/u)
})

test('T-09 注入·数字：42 / 42.5 / 0 都按字面出文本，不做千分位或精度加工', () => {
  const html = '<b data-bind="a">_</b><b data-bind="b">_</b><b data-bind="c">_</b><b data-bind="d">_</b>'
  const result = applyBindings(html, { a: 42, b: 42.5, c: 0, d: -3.25 })
  assert.equal(result.html, '<b data-bind="a">42</b><b data-bind="b">42.5</b><b data-bind="c">0</b><b data-bind="d">-3.25</b>')
})

test('T-09 注入·嵌套 key：`a.b.c` 逐层下钻；整键优先（键名里真带点时不硬拆）', () => {
  assert.deepEqual(resolveToken({ kpi: { value: 7 } }, 'kpi.value'), { found: true, value: 7 })
  assert.deepEqual(resolveToken({ kpi: { value: { deep: 9 } } }, 'kpi.value.deep'), { found: true, value: 9 })
  assert.deepEqual(resolveToken({ 'kpi.value': 'flat' }, 'kpi.value'), { found: true, value: 'flat' })
  assert.deepEqual(resolveToken({ kpi: {} }, 'kpi.value'), { found: false, value: undefined })
  assert.deepEqual(resolveToken({ kpi: 3 }, 'kpi.value'), { found: false, value: undefined })

  const result = applyBindings('<span data-bind="kpi.value">_</span>', { kpi: { value: 7 } })
  assert.equal(result.html, '<span data-bind="kpi.value">7</span>')
})

// ── 三条硬边界 ──
test('T-09 边界·子节点保留：只替换直接文本，<b>/<i> 等子元素原样留下', () => {
  const html = '<div data-bind="n">旧<b>粗</b>文字</div>'
  const result = applyBindings(html, { n: '新' })
  assert.equal(result.html, '<div data-bind="n">新<b>粗</b>文字</div>', '子元素与其后文本都该保留')
})

test('T-09 边界·未命中抛错：缺键必须炸，且一次点名全部缺键', () => {
  const html = '<p data-bind="a">_</p><p data-bind="b">_</p>'
  assert.throws(() => applyBindings(html, { a: 1 }), /缺 1 个 token：b/u)
  assert.throws(() => applyBindings(html, {}), /缺 2 个 token：a、b/u)
  assert.doesNotThrow(() => applyBindings(html, { a: 1, b: 2 }), '键齐了不该抛')
})

test('T-09 边界·值当文本：<b> 被转义而不是变成标签；& 也不许破坏文档', () => {
  assert.equal(escapeBindingText('<b>x</b>'), '&lt;b&gt;x&lt;/b&gt;')
  assert.equal(escapeBindingText('A & B'), 'A &amp; B')
  const result = applyBindings('<i data-bind="v">_</i>', { v: '<b>x</b>' })
  assert.equal(result.html, '<i data-bind="v">&lt;b&gt;x&lt;/b&gt;</i>')
})

test('T-09 值类型：对象 / 数组 / null / NaN 一律拒绝，不产生 [object Object]', () => {
  const html = '<i data-bind="v">_</i>'
  assert.throws(() => applyBindings(html, { v: { x: 1 } }), /值类型不支持（object）/u)
  assert.throws(() => applyBindings(html, { v: [1, 2] }), /值类型不支持（array）/u)
  assert.throws(() => applyBindings(html, { v: null }), /值类型不支持（null）/u)
  assert.throws(() => applyBindings(html, { v: Number.NaN }), /不是有限数字/u)
  assert.equal(formatBindingValue(true, 'v'), 'true', '布尔按字面出，不做「是/否」翻译（免得创作者猜）')
})

test('T-09 边界·空元素：data-bind 放在 <img> 上报错并说明该走资产引用', () => {
  assert.throws(() => applyBindings('<img data-bind="cover" src="./a.png">', { cover: 1 }), /只能用在文本容器上/u)
})

// ── 幂等 ──
test('T-09 幂等：同一份 (html, data) 注入两次结果相同（重渲与改稿循环都会重复调）', () => {
  const html = '<div data-bind="a">___</div><span data-bind="b">___</span>'
  const once = applyBindings(html, { a: '甲', b: 2 })
  const twice = applyBindings(once.html, { a: '甲', b: 2 })
  assert.equal(twice.html, once.html)
})

// ── 与 WN-07 同结论 ──
test('T-09 与 WN-07 同结论：注入后预检判「无残留」，注入前判「待注入」', async () => {
  const source = await loadHtmlDocument(join(FIXTURES, 'accept', 'wn07-bind.html'))
  const before = runPreflight(source, { only: ['WN-07'], canvas: CANVAS })
  const beforeEntry = before.results[0]
  assert.equal(beforeEntry?.ok, true)
  assert.match(String(beforeEntry?.detail), /2 处待注入/u)

  const data = { kpi_value: '86.4%', kpi_label: '同比增长', conclusion: '结论文案' }
  const injected = applyBindings(source.html, data)
  assert.equal(injected.injected.length, 3)

  // 注入后的 HTML 落到临时文件再跑一次预检：WN-07 必须仍然 PASS，且不再有「待注入」。
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-bindings-'))
  try {
    const target = join(dir, 'index.html')
    await writeFile(target, injected.html, 'utf8')
    const after = await preflightFile(target, { only: ['WN-07', 'WN-01'], canvas: CANVAS })
    for (const entry of after.results) {
      assert.equal(entry.ok, true, `注入后 ${entry.id} 判红：${entry.detail ?? ''}`)
    }
    const afterDetail = String(after.results.find((entry) => entry.id === 'WN-07')?.detail)
    assert.match(afterDetail, /3 处 data-bind（其中 0 处待注入）/u, '注入后不该再有待注入')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('T-09 只认 data-bind：{{token}} 注入不动它（该由 WN-07 判红，不是注入器顺手改）', () => {
  const html = '<h1>{{ title }}</h1><p data-bind="title">_</p>'
  const result = applyBindings(html, { title: '标题' })
  assert.equal(result.html, '<h1>{{ title }}</h1><p data-bind="title">标题</p>')
  assert.equal(result.injected.length, 1)
})
