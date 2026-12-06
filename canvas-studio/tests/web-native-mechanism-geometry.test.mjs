/**
 * CV-502 · B：机制镜几何 warning（WN-14）的正反例闸。
 *
 * 这条规则必须「只提示不阻断」，所以反向断言不查 `runPreflight().ok`（它恒 true），
 * 而是查 issues 的具体 code —— 任一条检查被删掉，对应反例立刻归零变红。
 * 非日晷镜必须零提示：opt-in 一旦退化成全局扫描，普通页面会被无端告警。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import { checkSundialGeometry, WN_14_RULE, overlapRatio } from '../lib/web-native/rules/mechanism.js'
import { runPreflight } from '../lib/web-native/preflight.js'

const CANVAS = { width: 1920, height: 1080 }

async function docOf(html) {
  const dir = await mkdtemp(join(tmpdir(), 'wn-mech-'))
  const path = join(dir, 'index.html')
  await writeFile(path, html, 'utf8')
  return loadHtmlDocument(path)
}

const PAGE = (parts) => `<!DOCTYPE html><html><head><meta charset="UTF-8"></head>`
  + `<body data-canvas="1920x1080" data-shot-seconds="6"><svg data-mech="sundial" viewBox="0 0 1920 1080">${parts}</svg></body></html>`

const SUN = '<circle data-mech-role="sun" data-mech-at="360,240" r="80"></circle>'
const GNOMON = '<circle data-mech-role="gnomon" data-mech-at="960,720" r="12"></circle>'
const SHADOW = '<line data-mech-role="shadow" data-mech-from="960,720" data-mech-to="1240,820"></line>'
const SCALE = '<g data-mech-role="scale" data-mech-box="700,700,520,120"></g>'
const READING = '<text data-mech-role="reading" data-mech-box="1360,300,180,60">10:00</text>'
const LABEL_A = '<text data-mech-role="label" data-mech-box="200,120,220,56">太阳</text>'
const LABEL_B = '<text data-mech-role="label" data-mech-box="520,120,220,56">影子</text>'
const GOOD = [SUN, GNOMON, SHADOW, SCALE, READING, LABEL_A, LABEL_B].join('')

test('WN-14 正例：太阳/影子反向、影子锚杆底、刻度与读数在画幅内、标签不重叠', async () => {
  const doc = await docOf(PAGE(GOOD))
  assert.deepEqual(checkSundialGeometry(doc.elements, CANVAS), [])
  const result = runPreflight(doc, { canvas: CANVAS, only: ['WN-14'] })
  assert.equal(result.results[0]?.ok, true)
  assert.equal(result.ok, true)
})

test('WN-14 反例①：影子与太阳同侧必须报 sun-shadow-same-side', async () => {
  const doc = await docOf(PAGE(GOOD.replace(SHADOW, '<line data-mech-role="shadow" data-mech-from="960,720" data-mech-to="680,620"></line>')))
  const codes = checkSundialGeometry(doc.elements, CANVAS).map((issue) => issue.code)
  assert.ok(codes.includes('sun-shadow-same-side'), `实际 ${codes.join(',')}`)
})

test('WN-14 反例②：影子起点离杆底必须报 shadow-not-anchored', async () => {
  const doc = await docOf(PAGE(GOOD.replace(SHADOW, '<line data-mech-role="shadow" data-mech-from="1020,700" data-mech-to="1240,820"></line>')))
  const codes = checkSundialGeometry(doc.elements, CANVAS).map((issue) => issue.code)
  assert.ok(codes.includes('shadow-not-anchored'), `实际 ${codes.join(',')}`)
})

test('WN-14 反例③：刻度或读数越出画幅必须报 out-of-canvas', async () => {
  const doc = await docOf(PAGE(GOOD.replace(READING, '<text data-mech-role="reading" data-mech-box="1800,300,200,60">10:00</text>')))
  const codes = checkSundialGeometry(doc.elements, CANVAS).map((issue) => issue.code)
  assert.ok(codes.includes('out-of-canvas'), `实际 ${codes.join(',')}`)
})

test('WN-14 反例④：标签实质重叠必须报 label-overlap（贴边不误报）', async () => {
  const doc = await docOf(PAGE(GOOD.replace(LABEL_B, '<text data-mech-role="label" data-mech-box="360,130,220,56">影子</text>')))
  const codes = checkSundialGeometry(doc.elements, CANVAS).map((issue) => issue.code)
  assert.ok(codes.includes('label-overlap'), `实际 ${codes.join(',')}`)

  assert.equal(overlapRatio({ x: 0, y: 0, width: 100, height: 100 }, { x: 100, y: 0, width: 100, height: 100 }), 0)
})

test('WN-14 只 warning：命中反例仍可渲染，且规则标 severity=warning', async () => {
  assert.equal(WN_14_RULE.severity, 'warning')
  const doc = await docOf(PAGE(GOOD.replace(SHADOW, '<line data-mech-role="shadow" data-mech-from="960,720" data-mech-to="680,620"></line>')))
  const result = runPreflight(doc, { canvas: CANVAS, only: ['WN-14'] })
  assert.equal(result.ok, true, 'warning 不得挡渲染')
  assert.equal(result.results[0]?.severity, 'warning')
  assert.equal(result.errors.length, 0)
  assert.match(result.warnings.join('\n'), /WN-14/u)
})

test('WN-14 opt-in：非日晷镜零提示，脏坐标不编造结论', async () => {
  const plain = await docOf(PAGE(GOOD).replace('data-mech="sundial"', ''))
  assert.deepEqual(checkSundialGeometry(plain.elements, CANVAS), [])

  const dirty = await docOf(PAGE(GOOD.replace(SUN, '<circle data-mech-role="sun" data-mech-at="不知道"></circle>')))
  const codes = checkSundialGeometry(dirty.elements, CANVAS).map((issue) => issue.code)
  assert.equal(codes.includes('sun-shadow-same-side'), false, '解析不了就不判，别把脏数据说成几何错')
})
