import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = resolve(HERE, 'fixtures/web-native')
const LIB = resolve(HERE, '../lib/web-native')

const {
  validateDataContract,
  parseDataJson,
  flattenTokens,
  checkMissingTokens,
  readDataContractFile,
  writeDataContractFile,
  dataContractNote,
} = await import(join(LIB, 'data-contract.js'))
const { bindingSites } = await import(join(LIB, 'rules/bindings.js'))

test('T-19 三镜真实数据全部通过契约校验（这是判据里的「三镜」）', async () => {
  for (const name of ['shot-01', 'shot-02', 'shot-03']) {
    const text = await readFile(join(FIXTURES, 'data', `${name}.json`), 'utf8')
    const verdict = parseDataJson(text)
    assert.equal(verdict.ok, true, `${name} 被拒：${verdict.issues.map((i) => i.message).join('；')}`)
    assert.ok(verdict.contract !== undefined)
    // 嵌套对象要压成点号 token，否则 data-bind="hero.title" 永远查不到。
    assert.ok(verdict.contract.tokens.includes('hero.title'), `${name} 缺 hero.title`)
    assert.match(dataContractNote(verdict.contract), /个 token/u)
  }
})

test('T-19 应拒：顶层不是对象（数组 / null / 标量）', () => {
  for (const bad of [[1, 2], null, 'x', 42]) {
    const verdict = validateDataContract(bad)
    assert.equal(verdict.ok, false, `${JSON.stringify(bad)} 本该被拒`)
    assert.match(verdict.issues[0].message, /顶层必须是对象/u)
  }
})

test('T-19 应拒：token 名不合规（空格 / 中文 / 前导点）', () => {
  const verdict = validateDataContract({ 'kpi value': 1, '指标': 2, '.bad': 3 })
  assert.equal(verdict.ok, false)
  assert.equal(verdict.issues.length, 3, '要一次报全，不能报一个改一个')
  for (const issue of verdict.issues) assert.match(issue.message, /token 名不合规/u)
})

test('T-19 应拒：null / 数组 / 非有限数字 —— 都不许混进 data.json', () => {
  const nullIssue = validateDataContract({ a: null })
  assert.equal(nullIssue.ok, false)
  assert.match(nullIssue.issues[0].message, /是 null/u)

  const arrIssue = validateDataContract({ a: [1, 2] })
  assert.equal(arrIssue.ok, false)
  assert.match(arrIssue.issues[0].message, /数组请拆成 a\.0/u, '要给出怎么改')

  const nanIssue = validateDataContract({ a: Number.NaN, b: Number.POSITIVE_INFINITY })
  assert.equal(nanIssue.ok, false)
  assert.equal(nanIssue.issues.length, 2)
  assert.match(nanIssue.issues[0].message, /不是有限数字/u)
})

test('T-19 应拒：控制字符（JSON 里不可见，渲染出方块）', () => {
  const verdict = validateDataContract({ a: '正常\u0007文本' })
  assert.equal(verdict.ok, false)
  assert.match(verdict.issues[0].message, /控制字符/u)
})

test('T-19 空对象要报（页面若有 data-bind 必然缺键）', () => {
  const verdict = validateDataContract({})
  assert.equal(verdict.ok, false)
  assert.match(verdict.issues[0].message, /空对象/u)
})

test('T-19 嵌套压平：a.b.c 成为可直接绑定的 token', () => {
  const flat = flattenTokens({ hero: { title: 't', meta: { year: 2026 } }, lone: 1 })
  assert.deepEqual([...flat.keys()].sort(), ['hero.meta.year', 'hero.title', 'lone'])
  assert.equal(flat.get('hero.meta.year'), 2026)
})

test('T-19 JSON 语法错不抛：归到 issues 里（调用方不必 try）', () => {
  const verdict = parseDataJson('{ "a": 1, }')
  assert.equal(verdict.ok, false)
  assert.match(verdict.issues[0].message, /不是合法 JSON/u)
})

test('T-19 与页面联动：HTML 要 3 个 token，data 只给 2 个 ⇒ 缺 1 个被点名', async () => {
  const html = await readFile(join(FIXTURES, 'accept', 'wn07-bind.html'), 'utf8')
  const needed = [...new Set(bindingSites(html).map((site) => site.token))].filter((t) => t !== '')
  assert.deepEqual(needed.sort(), ['conclusion', 'kpi_label', 'kpi_value'])

  const verdict = validateDataContract({ kpi_value: 42, kpi_label: '增长率' })
  assert.equal(verdict.ok, true)
  const missing = checkMissingTokens(verdict.contract, needed)
  assert.deepEqual(missing, ['conclusion'], '缺的必须是 conclusion')

  // 三个都给上：无缺项。
  const full = validateDataContract({ kpi_value: 42, kpi_label: '增长率', conclusion: '结论文案' })
  assert.deepEqual(checkMissingTokens(full.contract, needed), [])
})

test('T-19 写盘先校验：非法契约拒绝落盘，不产生半成品文件', async () => {
  const target = join(FIXTURES, 'data', '.tmp-invalid.json')
  await assert.rejects(
    () => writeDataContractFile(target, { bad: [1] }),
    (error) => {
      assert.match(String(error.message), /校验未过/u)
      return true
    },
  )
  await assert.rejects(() => readFile(target, 'utf8'), /ENOENT/u, '校验失败不许留下文件')
})

test('T-19 读不存在的 data.json：报「没有它就无法注入」，不是 ENOENT 堆栈', async () => {
  const verdict = await readDataContractFile(join(FIXTURES, 'data', 'nope.json'))
  assert.equal(verdict.ok, false)
  assert.match(verdict.issues[0].message, /不存在/u)
  assert.match(verdict.issues[0].message, /___ 出片/u)
})

test('T-19 往返：写出去的 data.json 能被自己读回来（缩进 2 空格、末尾换行）', async () => {
  const target = join(FIXTURES, 'data', '.tmp-roundtrip.json')
  const contract = await writeDataContractFile(target, {
    hero: { title: '标题' },
    kpi_value: 7,
  })
  assert.deepEqual(contract.tokens.sort(), ['hero.title', 'kpi_value'])
  const text = await readFile(target, 'utf8')
  assert.match(text, /^\{\n {2}"hero": \{\n {4}"title": "标题"/u)
  assert.ok(text.endsWith('\n'))
  const again = parseDataJson(text)
  assert.equal(again.ok, true)
  // 清理（单个文件，不涉及批量删除闸）。
  const { rm } = await import('node:fs/promises')
  await rm(target, { force: true })
})
