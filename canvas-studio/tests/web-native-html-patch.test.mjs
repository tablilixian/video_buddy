/**
 * W3 强化 P0-3：局部补丁写入（`web_write_shot_html({ patch })`）+ 写入台账（外部改动检测）。
 *
 * 真机 5 会话里 35 条 bash + 6 次 edit 直改 `web-native/<shotId>/index.html`，绕过 WN 预检 /
 * 绑定摘要 / 渲染指纹。补丁是正规通道的「改几处」出口：每条 find 必须恰好命中 1 处，
 * 未命中 / 多处命中整批不落盘并点名第几条；落盘仍走 writeShot（预检 + 台账）。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const { applyHtmlPatch, parseHtmlPatchParam } = await import(resolve(HERE, '../lib/web-native/html-patch.js'))
const {
  judgeExternalEdit, readWriteLedger, recordWriteLedger, sha256OfText, writeLedgerPathOf,
} = await import(resolve(HERE, '../lib/web-native/write-ledger.js'))
const { defineWebNativeTools } = await import(resolve(HERE, '../lib/host-tools-web-native.js'))

// ── 纯函数 ──

test('parseHtmlPatchParam：缺省空数组；形状不对逐条拒收', () => {
  assert.deepEqual(parseHtmlPatchParam(undefined), [])
  assert.deepEqual(parseHtmlPatchParam([{ find: 'a', replace: 'b' }]), [{ find: 'a', replace: 'b' }])
  assert.deepEqual(parseHtmlPatchParam([{ find: 'a', replace: 'b', all: true }]), [{ find: 'a', replace: 'b', all: true }])
  assert.throws(() => parseHtmlPatchParam('x'), /`patch` 必须是数组/u)
  assert.throws(() => parseHtmlPatchParam([null]), /patch\[0\] 必须是对象/u)
  assert.throws(() => parseHtmlPatchParam([{ replace: 'b' }]), /patch\[0\]\.find 必须是非空字符串/u)
  assert.throws(() => parseHtmlPatchParam([{ find: '', replace: 'b' }]), /find 必须是非空字符串/u)
  assert.throws(() => parseHtmlPatchParam([{ find: 'a' }]), /patch\[0\]\.replace 必须是字符串/u)
  assert.throws(() => parseHtmlPatchParam([{ find: 'a', replace: 'b', all: 'yes' }]), /patch\[0\]\.all 只能是布尔/u)
})

test('applyHtmlPatch：逐条按顺序替换；all:true 才多处置换；$& 按字面量保留', () => {
  const once = applyHtmlPatch('<p>a</p><p>b</p>', [{ find: 'b', replace: 'B' }])
  assert.equal(once.ok, true)
  assert.equal(once.html, '<p>a</p><p>B</p>')
  assert.equal(once.note, '1 条补丁命中 1 处')

  const all = applyHtmlPatch('<i>x</i><i>x</i>', [{ find: 'x', replace: 'y', all: true }])
  assert.equal(all.ok, true)
  assert.equal(all.html, '<i>y</i><i>y</i>')
  assert.equal(all.applied[0].count, 2)

  const seq = applyHtmlPatch('A->B', [
    { find: 'A', replace: 'B' },
    { find: 'B', replace: 'C', all: true },
  ])
  assert.equal(seq.ok, true)
  assert.equal(seq.html, 'C->C', '第二条在上一条结果上继续替换')

  const dollar = applyHtmlPatch('x', [{ find: 'x', replace: '$&$1$$' }])
  assert.equal(dollar.ok, true)
  assert.equal(dollar.html, '$&$1$$', '替换串里的 $ 模式不得被展开')
})

test('applyHtmlPatch：未命中 / 多处命中整批拒收，返回原 HTML 并点名第几条', () => {
  const miss = applyHtmlPatch('abc', [{ find: 'a', replace: 'A' }, { find: 'zzz', replace: 'Z' }])
  assert.equal(miss.ok, false)
  assert.equal(miss.html, 'abc', '整批不落盘（返回原文）')
  assert.match(miss.note, /patch\[1\] 未命中：当前 HTML 里找不到 find 片段（「zzz」）/u)

  const multi = applyHtmlPatch('<p>x</p><p>x</p>', [{ find: 'x', replace: 'y' }])
  assert.equal(multi.ok, false)
  assert.equal(multi.html, '<p>x</p><p>x</p>')
  assert.match(multi.note, /patch\[0\] 命中 2 处（缺省只允许 1 处，避免改错位置）/u)
  assert.match(multi.note, /all:true/u)

  const empty = applyHtmlPatch('abc', [])
  assert.equal(empty.ok, false)
  assert.match(empty.note, /patch 为空/u)
})

// ── 写入台账 ──

test('judgeExternalEdit：台账缺失 / sha 一致 ⇒ 不报；sha 不一致 ⇒ 点名外部改动并给 patch 出路', () => {
  assert.deepEqual(judgeExternalEdit({ ledger: undefined, currentSha: 'x', shotId: 'S1-Sh1' }), { external: false, note: '' })
  assert.deepEqual(judgeExternalEdit({ ledger: { ts: 1, htmlSha256: 'x', via: 'write' }, currentSha: undefined, shotId: 'S1-Sh1' }), { external: false, note: '' })
  assert.equal(judgeExternalEdit({ ledger: { ts: 1, htmlSha256: 'x', via: 'write' }, currentSha: 'x', shotId: 'S1-Sh1' }).external, false)

  const verdict = judgeExternalEdit({ ledger: { ts: 1, htmlSha256: 'x', via: 'write' }, currentSha: 'y', shotId: 'S1-Sh1' })
  assert.equal(verdict.external, true)
  assert.match(verdict.note, /S1-Sh1\/index\.html.*外部改过/u)
  assert.match(verdict.note, /patch: \[\{ find, replace \}\]/u)
})

test('recordWriteLedger / readWriteLedger：往返一致，坏文件当缺失（不抛）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-ledger-'))
  try {
    await recordWriteLedger({ projectDir: dir, shotId: 'S1-Sh1', html: '<html></html>', via: 'patch', now: () => 1234 })
    const entry = await readWriteLedger(dir, 'S1-Sh1')
    assert.deepEqual(entry, { ts: 1234, htmlSha256: sha256OfText('<html></html>'), via: 'patch' })
    await writeFile(writeLedgerPathOf(dir, 'S1-Sh1'), '{broken', 'utf8')
    assert.equal(await readWriteLedger(dir, 'S1-Sh1'), undefined)
    assert.equal(await readWriteLedger(dir, 'S9-Sh9'), undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ── 工具层 ──

const PAGE = '<!DOCTYPE html><html><head><style>html,body{width:1080px;height:1920px;margin:0;overflow:hidden}</style></head>'
  + '<body data-canvas="1080x1920" data-shot-seconds="4"><div class="t" data-bind="title">___</div><p>a</p><p>a</p></body></html>'

function writeToolFor(projectDir) {
  return defineWebNativeTools({
    registry: {
      projectDir: () => projectDir,
      readCanvas: async () => ({ version: 1, nodes: [] }),
    },
    resolveProjectId: async () => 'p1',
    port: 43219,
  }).find((entry) => entry.name === 'web_write_shot_html')
}

const exec = () => ({ agent: { session: { header: { cwd: '/tmp' } } }, signal: { aborted: false } })

test('web_write_shot_html({patch})：改已有页面几处，走预检并记补丁台账', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-patch-'))
  try {
    const tool = writeToolFor(projectDir)
    await tool.execute({ shotId: 'S1-Sh1', html: PAGE }, exec())
    const path = join(projectDir, 'web-native', 'S1-Sh1', 'index.html')
    assert.equal(await readFile(path, 'utf8'), PAGE)

    const out = await tool.execute({
      shotId: 'S1-Sh1',
      patch: [{ find: 'margin:0', replace: 'margin:4px' }, { find: '<p>a</p><p>a</p>', replace: '<p>b</p>' }],
    }, exec())
    const after = await readFile(path, 'utf8')
    assert.match(after, /margin:4px/u)
    assert.match(after, /<p>b<\/p>/u)
    assert.doesNotMatch(after, /margin:0/u)
    assert.match(out.text, /🔧 补丁写入：2 条补丁命中 2 处/u)
    assert.match(out.text, /预检/u, '补丁后照常回执预检')
    const ledger = await readWriteLedger(projectDir, 'S1-Sh1')
    assert.equal(ledger?.via, 'patch')
    assert.equal(ledger?.htmlSha256, sha256OfText(after))
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('web_write_shot_html({patch})：未命中 / 多处命中拒收且文件一字不动', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-patch-'))
  try {
    const tool = writeToolFor(projectDir)
    await tool.execute({ shotId: 'S1-Sh1', html: PAGE }, exec())
    const path = join(projectDir, 'web-native', 'S1-Sh1', 'index.html')

    await assert.rejects(
      () => tool.execute({ shotId: 'S1-Sh1', patch: [{ find: 'no-such-text', replace: 'x' }] }, exec()),
      /patch\[0\] 未命中/u,
    )
    assert.equal(await readFile(path, 'utf8'), PAGE)

    await assert.rejects(
      () => tool.execute({ shotId: 'S1-Sh1', patch: [{ find: '<p>a</p>', replace: '<p>b</p>' }] }, exec()),
      /命中 2 处/u,
    )
    assert.equal(await readFile(path, 'utf8'), PAGE)

    // 第一条命中、第二条未命中 ⇒ 整批不落盘（不能写一半）
    await assert.rejects(
      () => tool.execute({ shotId: 'S1-Sh1', patch: [{ find: 'margin:0', replace: 'margin:9px' }, { find: 'nope', replace: 'x' }] }, exec()),
      /patch\[1\] 未命中/u,
    )
    assert.equal(await readFile(path, 'utf8'), PAGE)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('web_write_shot_html({patch})：与 html 互斥；首写（还没有页面）拒收并指向整份 html', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-patch-'))
  try {
    const tool = writeToolFor(projectDir)
    await assert.rejects(
      () => tool.execute({ shotId: 'S1-Sh1', html: PAGE, patch: [{ find: 'a', replace: 'b' }] }, exec()),
      /参数互斥：`patch` 不能与 `html`/u,
    )
    await assert.rejects(
      () => tool.execute({ shotId: 'S1-Sh1', patch: [{ find: 'a', replace: 'b' }] }, exec()),
      /还没有 HTML/u,
    )
    assert.equal(existsSync(join(projectDir, 'web-native', 'S1-Sh1', 'index.html')), false)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('写入台账：整份写记 write；外部直改后 sha 与台账不一致（可被判出）', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-patch-'))
  try {
    const tool = writeToolFor(projectDir)
    await tool.execute({ shotId: 'S1-Sh1', html: PAGE }, exec())
    const path = join(projectDir, 'web-native', 'S1-Sh1', 'index.html')
    const ledger = await readWriteLedger(projectDir, 'S1-Sh1')
    assert.equal(ledger?.via, 'write')
    assert.equal(ledger?.htmlSha256, sha256OfText(await readFile(path, 'utf8')))

    // 模拟 bash/sed 直改
    await writeFile(path, PAGE.replace('margin:0', 'margin:2px'), 'utf8')
    const current = sha256OfText(await readFile(path, 'utf8'))
    assert.equal(judgeExternalEdit({ ledger, currentSha: current, shotId: 'S1-Sh1' }).external, true)
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})
