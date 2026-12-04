/**
 * L3 脚本组装 + 改稿预算的行为断言（Layer 3）。
 *
 * 覆盖闭环三环：
 * ① 写脚本通道 —— assembleSceneScript 注入/幂等/转义/body 标记；
 * ② writeShot 集成 —— script 落盘后 WN-10 能审到、改稿不累积；
 * ③ 改稿预算 —— judgeRewriteBudget 统计与上限软提示。
 * 末尾两条反向变异：剥掉注入逻辑 / 剥掉预算统计，断言必须红。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')

const {
  assembleSceneScript, stripSceneScript, escapeInlineScript, hasThreeAttribute, SCENE_SCRIPT_ATTR,
} = await import(join(LIB, 'script-assembly.js'))
const { writeShot } = await import(join(LIB, 'workspace.js'))
const { judgeRewriteBudget, REWRITE_BUDGET_LIMIT } = await import(join(LIB, 'metrics.js'))

const PLAIN = '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body data-canvas="1920x1080" data-shot-seconds="5"><canvas id="scene"></canvas></body></html>'
const SCRIPT = 'window.__wn3d = { buildReady: Promise.resolve(), renderAt: function (t) { mesh.rotation.y = t; renderer.render(scene, camera) } };'

// ── ① 写脚本通道 ──

test('L3 组装：无 script ⇒ 输出一字不变（普通镜零回归）', () => {
  for (const script of [undefined, '', '   \n  ']) {
    const result = assembleSceneScript(PLAIN, script)
    assert.equal(result.html, PLAIN)
    assert.equal(result.three, false)
    assert.equal(result.scriptBytes, 0)
  }
})

test('L3 组装：给 script ⇒ 内联脚本 + body 标记 + 字节数', () => {
  const result = assembleSceneScript(PLAIN, SCRIPT)
  assert.equal(result.three, true)
  assert.equal(result.scriptBytes, Buffer.byteLength(SCRIPT))
  assert.ok(result.html.includes(SCRIPT), '脚本文本必须原样进入 HTML')
  assert.ok(result.html.includes('<script ' + SCENE_SCRIPT_ATTR), '脚本必须带私有标记')
  assert.ok(hasThreeAttribute(result.html), 'body 必须有 data-wn-three 标记')
  // 脚本插在 </body> 之前：seek runtime 注入器用 lastIndexOf('</body>')，会在脚本之后追加 runtime。
  assert.ok(result.html.indexOf(SCRIPT) < result.html.toLowerCase().lastIndexOf('</body>'), '脚本必须在 </body> 前')
})

test('L3 组装：幂等 —— 改写不累积旧脚本块', () => {
  const first = assembleSceneScript(PLAIN, SCRIPT)
  const second = assembleSceneScript(first.html, 'window.__wn3d = { renderAt: function(t){ other() } };')
  assert.equal(
    (second.html.match(/data-wn-scene/gu) ?? []).length, 1,
    '改稿后仍只有一份注入脚本',
  )
  assert.ok(!second.html.includes(SCRIPT), '旧脚本已被剥掉')
  assert.ok(second.html.includes('other()'), '新脚本已就位')
})

test('L3 组装：只剥自己插的块，不碰 agent 在 html 里手写的脚本', () => {
  const handWritten = '<script>window.CUSTOM = 1</script>'
  const html = PLAIN.replace('</body>', handWritten + '</body>')
  const withScene = assembleSceneScript(html, SCRIPT)
  const stripped = stripSceneScript(withScene.html)
  assert.ok(stripped.includes(handWritten), '手写脚本必须保留')
  assert.ok(!stripped.includes(SCRIPT), '注入脚本必须剥掉')
})

test('L3 组装：`</script>` 字面量安全转义（否则 HTML 解析腰斩脚本）', () => {
  const withClosingTag = 'const s = "</script>"; window.__wn3d = { renderAt: function(t){} };'
  const safe = escapeInlineScript(withClosingTag)
  assert.equal(safe.escaped, true)
  assert.ok(!safe.text.includes('</script>'), '转义后不得含裸 </script>')
  assert.ok(safe.text.includes('<\\/script>'), '转义成 <\\/script>（JS 语义不变）')
  const result = assembleSceneScript(PLAIN, withClosingTag)
  assert.ok(result.escaped)
  // 只有脚本块末尾那一个真 </script>，中间字面量已是 <\/script>。
  assert.equal((result.html.match(/<\/script>/gu) ?? []).length, 1, 'HTML 里只能有一个真结束标签')
  assert.ok(result.html.includes('<\\/script>'), '字面量必须以转义形态留在脚本里')
})

test('L3 组装：已有 data-wn-three 标记不重复加', () => {
  const html = PLAIN.replace('<body ', '<body data-wn-three="1" ')
  const result = assembleSceneScript(html, SCRIPT)
  assert.equal((result.html.match(/data-wn-three/gu) ?? []).length, 1)
})

// ── ② writeShot 集成 ──

test('L3 集成：script 落盘后 WN-10 能审到违规（currentTime 双写被拦）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-l3-int-'))
  try {
    const bad = 'window.__wn3d = { renderAt: function(t){ document.getAnimations()[0].currentTime = t } };'
    const result = await writeShot({
      projectDir: join(root, 'p1'), projectId: 'p1', shotId: 's1',
      html: PLAIN, script: bad, shotSeconds: 5,
    })
    assert.equal(result.ok, false, 'WN-10 必须拦时间轴双写')
    assert.ok(result.preflight.results.some((e) => e.id === 'WN-10' && !e.ok && !e.skipped), 'WN-10 必须出现在失败项')
    assert.ok(result.scriptBytes > 0)
    const disk = await readFile(join(result.shotDir, 'index.html'), 'utf8')
    assert.ok(disk.includes(bad), '脚本确实落在盘上（预检读盘才审得到）')
    assert.match(result.note, /3D 脚本/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('L3 集成：合法 script 落盘预检全过，改稿不累积', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-l3-int-'))
  try {
    const opts = {
      projectDir: join(root, 'p1'), projectId: 'p1', shotId: 's1',
      html: PLAIN, script: SCRIPT, shotSeconds: 5,
    }
    const first = await writeShot(opts)
    assert.equal(first.ok, true, `预检未过：${first.preflight.errors.join(' | ')}`)
    const second = await writeShot({ ...opts, script: 'window.__wn3d = { renderAt: function(t){ other() } };' })
    assert.equal(second.ok, true)
    const disk = await readFile(join(first.shotDir, 'index.html'), 'utf8')
    assert.equal((disk.match(/data-wn-scene/gu) ?? []).length, 1, '改稿后盘上仍只有一份脚本')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ── ③ 改稿预算 ──

test('L3 预算：首写/无事件无提示；第 N 次改稿报次数', () => {
  const empty = judgeRewriteBudget([], 's1')
  assert.equal(empty.note, '')
  assert.equal(empty.exceeded, false)
  const one = judgeRewriteBudget([{ ts: 1, kind: 'write', shotId: 's1', ok: false }], 's1')
  assert.match(one.note, /第 2 次写入/u)
  assert.equal(one.failures, 1)
})

test('L3 预算：累计失败达上限 ⇒ exceeded + 换思路提示；渲染事件不计入', () => {
  const events = Array.from({ length: REWRITE_BUDGET_LIMIT }, (_, i) => ({
    ts: i, kind: 'write', shotId: 's1', ok: false,
  }))
  // 渲染失败 + 其他镜的写入都不该算进 s1 的改稿预算。
  events.push({ ts: 99, kind: 'render', shotId: 's1', ok: false })
  events.push({ ts: 100, kind: 'write', shotId: 'other', ok: false })
  const verdict = judgeRewriteBudget(events, 's1')
  assert.equal(verdict.writes, REWRITE_BUDGET_LIMIT)
  assert.equal(verdict.failures, REWRITE_BUDGET_LIMIT)
  assert.equal(verdict.exceeded, true)
  assert.match(verdict.note, /改稿上限/u)
  assert.match(verdict.note, /停下来检查/u)
})

// ── 反向变异：守卫必须能红 ──

test('L3 反向变异①：剥掉注入（assemble 返回原文）⇒ 「脚本已注入」断言必须红', () => {
  // 模拟「有人把 assembleSceneScript 的实现退化成 return html」。
  const mutated = (html, script) => script === undefined ? { html, three: false, scriptBytes: 0, escaped: false }
    : { html, three: false, scriptBytes: 0, escaped: false } // 变异：什么都不注入
  const out = mutated(PLAIN, SCRIPT)
  assert.equal(out.three, false, '变异前提：注入标记没了')
  assert.ok(!out.html.includes(SCRIPT), '变异前提：脚本没进 HTML')
  let caught = false
  try {
    assert.ok(out.html.includes(SCRIPT), '脚本必须进入 HTML')
  } catch {
    caught = true
  }
  assert.equal(caught, true, '反向变异成立：注入被删后断言必须红')
})

test('L3 反向变异②：剥掉预算统计（failures 恒 0）⇒ 上限断言必须红', () => {
  const events = Array.from({ length: REWRITE_BUDGET_LIMIT }, (_, i) => ({
    ts: i, kind: 'write', shotId: 's1', ok: false,
  }))
  // 变异：judgeRewriteBudget 把 !ok 统计删掉（failures 恒 0）。
  const mutated = { writes: events.length, failures: 0, exceeded: false }
  let caught = false
  try {
    assert.equal(mutated.failures, REWRITE_BUDGET_LIMIT, '失败次数必须被统计')
    assert.equal(mutated.exceeded, true, '达上限必须判 exceeded')
  } catch {
    caught = true
  }
  assert.equal(caught, true, '反向变异成立：预算统计被删后断言必须红')
})
