/**
 * P2-1：创作会话工具回执上下文瘦身（`src/context-budget.ts` + `tools/post-execute` 接线）。
 *
 * 真机 session-88feed01 第 22 步触发 40s 上下文压缩，压缩后模型仍原地找 `narrations.path`。
 * 本文件钉：
 * ① 读文档 / 命令类 12,000 字符、业务回执 30,000 字符；
 * ② 超限保留头尾 + 截断说明（原文/省略字符数 + 按节读法），非文本块原样保留；
 * ③ 接线只对创作会话生效，其它后置策略已改写过内容时不覆盖。
 *
 * 定向跑：node --test tests/context-budget.test.mjs
 */
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const {
  READ_LIKE_RESULT_LIMIT,
  TOOL_RESULT_LIMIT,
  SECTION_READ_HINT,
  limitForTool,
  shrinkToolResult,
} = await import(join(ROOT, 'lib/context-budget.js'))

const text = (s) => ({ type: 'text', text: s })
const body = (n) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i % 26))).join('')

test('P2-1 阈值：读文档/命令类 12k，业务工具回执 30k', () => {
  assert.equal(READ_LIKE_RESULT_LIMIT, 12_000)
  assert.equal(TOOL_RESULT_LIMIT, 30_000)
  for (const name of ['read', 'grep', 'glob', 'ls', 'bash', 'shell']) {
    assert.equal(limitForTool(name), READ_LIKE_RESULT_LIMIT, `${name} 应走 12k 档`)
  }
  for (const name of ['write_storyboard', 'web_write_shot_html', 'tts_narration', 'web_render_timeline']) {
    assert.equal(limitForTool(name), TOOL_RESULT_LIMIT, `${name} 应走 30k 档`)
  }
})

test('P2-1 未超限：原样返回（同一引用），不改写', () => {
  const content = [text('hello'), text('world')]
  const result = shrinkToolResult('read', content)
  assert.equal(result.truncated, false)
  assert.equal(result.content, content)
  assert.equal(result.originalChars, 10)
  assert.equal(result.keptChars, 10)
})

test('P2-1 超限截断：保留头尾 + 截断说明（原文/省略数 + 按节读法）', () => {
  const original = `HEAD-${body(14_000)}-TAIL`
  const result = shrinkToolResult('read', [text(original)])
  assert.equal(result.truncated, true)
  assert.equal(result.originalChars, original.length)
  assert.equal(result.content.length, 3, '头 + 说明 + 尾 三块')
  const [head, note, tail] = result.content
  assert.ok(head.text.startsWith('HEAD-'), '保留开头')
  assert.ok(tail.text.endsWith('-TAIL'), '保留结尾')
  assert.equal(result.keptChars, head.text.length + tail.text.length)
  assert.ok(result.keptChars <= READ_LIKE_RESULT_LIMIT, '头尾总长不超过上限')
  assert.match(note.text, /工具结果过长已截断（read）/u)
  assert.match(note.text, /原文 14010 字符/u)
  assert.match(note.text, /中间省略 \d+ 字符/u)
  assert.ok(note.text.includes(SECTION_READ_HINT), '说明里必须带按节读法')
  assert.match(note.text, /offset \/ limit/u)
  assert.match(note.text, /不要.*读插件源码/u)
})

test('P2-1 业务回执阈值：20k 不截、40k 才截（避免切掉 revision / 阻断项）', () => {
  const twentyK = shrinkToolResult('write_storyboard', [text(body(20_000))])
  assert.equal(twentyK.truncated, false, '20k 的 write_storyboard 回执不应被截')
  const fortyK = shrinkToolResult('write_storyboard', [text(body(40_000))])
  assert.equal(fortyK.truncated, true)
  assert.match(fortyK.content[1].text, /工具结果过长已截断（write_storyboard）/u)
})

test('P2-1 非文本块原样保留：图片块不被吞，文本切块放在首个文本块位置', () => {
  const image = { type: 'image', source: { type: 'url', url: 'data:image/png;base64,xx' } }
  const result = shrinkToolResult('read', [image, text(body(15_000)), text('tail-end')])
  assert.equal(result.truncated, true)
  assert.equal(result.content[0], image, '非文本块必须原样保留')
  assert.equal(result.content.length, 4, 'image + 头 + 说明 + 尾')
  assert.ok(result.content[3].text.endsWith('tail-end'), '尾块应包含最后一段文本')
})

test('P2-1 接线：挂在 tools/post-execute 上，创作会话才截断，尊重其它策略的改写', async () => {
  const { registerBashCommandPolicy } = await import(join(ROOT, 'lib/bash-command-policy.js'))
  const handlers = []
  const infos = []
  const ctx = {
    root: { on: (name, handler) => { handlers.push({ name, handler }); return () => {} } },
    effect: (fn) => { fn() },
    logger: { warn: () => {}, info: (line) => { infos.push(line) } },
  }
  registerBashCommandPolicy(ctx)
  const post = handlers.find((h) => h.name === 'tools/post-execute')
  assert.ok(post !== undefined, '必须挂在 tools/post-execute 上')

  const big = { isError: false, content: [text(body(15_000))] }
  const creationExec = { name: 'read', arguments: {}, agent: { session: { header: { agentPreset: 'canvas' } } } }
  const accepted = await post.handler(creationExec, big, async () => ({ kind: 'accept' }))
  assert.equal(accepted.kind, 'accept')
  assert.equal(accepted.content.length, 3, '创作会话超长结果应被截断')
  assert.ok(infos.some((line) => line.includes('截断超长工具结果')), '截断时应打 console.info 日志')

  const devExec = { name: 'read', arguments: {}, agent: { session: { header: { agentPreset: 'default' } } } }
  let devNextCalled = false
  const devResult = await post.handler(devExec, big, async () => { devNextCalled = true; return { kind: 'accept' } })
  assert.equal(devNextCalled, true, '非创作会话必须透传')
  assert.equal(devResult.content, undefined, '非创作会话不得改写内容')

  const replaced = { kind: 'accept', content: [text('other-policy-replaced')] }
  const respected = await post.handler(creationExec, big, async () => replaced)
  assert.equal(respected, replaced, '其它后置策略已改写内容时不得覆盖')

  const small = { isError: false, content: [text('ok')] }
  let smallNextCalled = false
  const smallResult = await post.handler(creationExec, small, async () => { smallNextCalled = true; return { kind: 'accept' } })
  assert.equal(smallNextCalled, true, '未超限时走正常链路')
  assert.equal(smallResult.kind, 'accept')
  assert.equal(smallResult.content, undefined, '未超限时不改写内容')
})
