/**
 * CV-500 · B5-4：上游 CLI 的执行拒绝。
 *
 * 适配器里已经把「51 个动作不可执行、遥测一条不发」写成了文档，但**文档是建议**：
 * 模型可以直接对着 bash 敲 `npx hyperframes render`，`npx` 会真的去装、真的去跑、
 * 真的把使用数据发出去。所以判据必须落在 `tools/pre-execute`（派发之前 deny）。
 *
 * 本文件钉三件事：
 * ① 判据**窄**：只拒「正在调这个 CLI」，读它 / grep 它必须放行（宽判据会让排查都做不了）；
 * ② 拒收回执要给替代做法（只说「不行」的拒收会被模型绕过或瞎猜）；
 * ③ 接线真的挂在 `tools/pre-execute` 上，返回 `deny` 而不是抛错假装失败。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const { judgeBashCommand, UPSTREAM_CLI_REJECT_TEXT } = await import(join(ROOT, 'lib/bash-policy.js'))

function judge(command) {
  return judgeBashCommand('bash', { command })
}

test('B5-4 拒绝：npx / npm i / 包内 bin / 直接调用 四种形态全覆盖', () => {
  const blocked = [
    'npx hyperframes render',
    'npx -y hyperframes@0.10.4 check',
    'npx @heygen/hyperframes events --skill=hyperframes',
    'npm i -g hyperframes@0.10.4',
    'npm exec hyperframes render',
    'pnpm dlx hyperframes snapshot',
    'bunx hyperframes render',
    './node_modules/.bin/hyperframes render',
    'hyperframes render --shot shot-01',
    'cd proj && hyperframes check',
    'echo hi; hyperframes events',
    'FOO=1 npx hyperframes events',
  ]
  for (const command of blocked) {
    assert.equal(judge(command).block, true, `该拒却没有拒：${command}`)
  }
})

test('B5-4 放行：看文档、grep、git、注释行都不能拦（否则没法排查）', () => {
  const allowed = [
    'grep -rn hyperframes skills/',
    'grep -rn "npx hyperframes" docs/',
    'cat skills/hyperframes-mechanics/vendor/hyperframes/hyperframes/SKILL.md',
    'git log --oneline -- skills/hyperframes-mechanics',
    'ls node_modules | grep hyperframes',
    'rg hyperframes',
    '# 不要跑 npx hyperframes render（本环境不执行上游 CLI）',
    'node scripts/gen-vendor-manifest.mjs --check',
    'npx tsc -p tsconfig.json --noEmit',
    'npx @deepseek-ai/some-other-cli render',
    '',
  ]
  for (const command of allowed) {
    assert.equal(judge(command).block, false, `误拒了：${command}`)
  }
})

test('B5-4 只管 bash：别的工具名一律放行（read / grep 的 args 里没有 command 语义）', () => {
  assert.equal(judgeBashCommand('read', { file_path: 'npx hyperframes render' }).block, false)
  assert.equal(judgeBashCommand('grep', { pattern: 'npx hyperframes' }).block, false)
  assert.equal(judgeBashCommand('bash', { command: 42 }).block, false)
  assert.equal(judgeBashCommand('bash', null).block, false)
})

test('B5-4 拒收回执：给出替代工具与理由，不是一句「不行」', () => {
  const { reason } = judge('npx hyperframes render')
  assert.match(reason, /已拒绝/u)
  assert.match(reason, /第三方端点/u, '拒收必须说明「为什么」，否则会被当成临时限制而反复尝试')
  for (const tool of ['web_render_shot', 'web_render_timeline', 'web_write_shot_html', 'web_preview_open']) {
    assert.ok(reason.includes(tool), `回执缺替代工具 ${tool}`)
  }
  assert.match(reason, /别再试|不要试|一律不执行/u)
  // 回执正文与常量同源（改文案不必改两处）。
  assert.equal(reason, UPSTREAM_CLI_REJECT_TEXT)
})

test('B5-4 接线：挂在 tools/pre-execute 上，返回 deny 而不是抛错', async () => {
  const source = readFileSync(join(ROOT, 'src', 'bash-command-policy.ts'), 'utf8')
  assert.match(source, /'tools\/pre-execute'/u, '必须挂 pre-execute（execute 是环绕，命令已经跑了）')
  assert.match(source, /kind: 'deny'/u, '拒收要用框架的 deny 决定，不是抛异常')
  assert.match(source, /ctx\.root\.on/u, '必须挂 root（插件 ctx 的 scope 与 agent 平级，ctx.on 永远收不到派发）')

  // 真跑一遍接线：给一个假 ctx，看 deny 是否被返回、next 是否未被调用。
  const { registerBashCommandPolicy } = await import(join(ROOT, 'lib/bash-command-policy.js'))
  const handlers = []
  const ctx = {
    root: { on: (name, handler) => { handlers.push({ name, handler }); return () => {} } },
    effect: (fn) => { fn() },
    logger: { warn: () => {} },
  }
  registerBashCommandPolicy(ctx)
  // P2-1 之后还挂了 tools/post-execute（上下文瘦身），这里只取 pre-execute 守卫。
  const pre = handlers.find((h) => h.name === 'tools/pre-execute')
  assert.ok(pre !== undefined, '必须挂在 tools/pre-execute 上')

  let called = false
  const deny = await pre.handler(
    { name: 'bash', arguments: { command: 'npx hyperframes render' } },
    async () => { called = true; return { kind: 'allow' } },
  )
  assert.equal(called, false, '拒收时绝不能调用 next（那等于已派发）')
  assert.equal(deny.kind, 'deny')
  assert.match(deny.reason, /已拒绝/u)

  const allow = await pre.handler(
    { name: 'bash', arguments: { command: 'ls' } },
    async () => { called = true; return { kind: 'allow' } },
  )
  assert.equal(called, true, '放行的命令必须继续派发')
  assert.equal(allow.kind, 'allow')
})
