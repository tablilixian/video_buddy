/**
 * P0-1：创作会话禁读插件源码（真机 session-88feed01 复盘）。
 *
 * 2026-12-15 真机会话为查 `tts_narration` 返回结构 / `narrations.path`，花了
 * 34 分钟、43 步、46 次 bash 几乎全部在读 `canvas-studio/src`，故事板一次没写。
 * 文档里已经写了「不要 grep 源码」，但只要源码可读且模型认为「查清楚再写」更稳，
 * 它就会去读。所以把「不读源码」落到 `tools/pre-execute`：创作会话（agentPreset=canvas）
 * 读插件实现目录直接 deny，并指向 `tool-contracts.md`。
 *
 * 本文件钉四件事：
 * ① 创作会话读 src/lib/scripts/tests/docs 或 cd 进包根 → 拒；
 * ② 读 `skills/` 下分册 → 放行（那是模型被要求读的知识）；
 * ③ 非创作会话（开发插件本身）→ 放行；
 * ④ 接线真的挂在 tools/pre-execute 上，返回 deny 且不调用 next。
 *
 * 定向跑：node --test tests/source-read-guard.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { judgeSourceProbe, SOURCE_READ_REJECT_TEXT } = await import(join(ROOT, 'lib/source-read-policy.js'))

const ROOT_PATH = '/Users/x/videobuddytest/canvas-studio'
const CREATION = { creationSession: true, pluginRoot: ROOT_PATH }

test('P0-1 拒绝：创作会话读插件源码（bash / read / grep 三种形态 + 两个 checkout）', () => {
  const blocked = [
    ['bash', { command: `cd ${ROOT_PATH} && sed -n 1,80p src/web-native/mux.ts` }],
    ['bash', { command: 'cd /Users/x/Desktop/job/learn/video_buddy/canvas-studio && grep -rn "tts_narration" src | head' }],
    ['bash', { command: `cd ${ROOT_PATH} && grep -rn narrations src/host-tools-web-native.ts` }],
    ['bash', { command: `ls ${ROOT_PATH}/lib` }],
    ['bash', { command: `cd ${ROOT_PATH} && ls` }],
    ['read', { file_path: `${ROOT_PATH}/src/narration.ts` }],
    ['read', { file_path: '/Users/x/Desktop/job/learn/video_buddy/canvas-studio/lib/bash-policy.js' }],
    ['grep', { pattern: 'narrations', path: `${ROOT_PATH}/src` }],
    ['glob', { pattern: `${ROOT_PATH}/src/**/*.ts` }],
  ]
  for (const [name, args] of blocked) {
    const verdict = judgeSourceProbe(name, args, CREATION)
    assert.equal(verdict.block, true, `该拒却没有拒：${name} ${JSON.stringify(args)}`)
    assert.equal(verdict.reason, SOURCE_READ_REJECT_TEXT)
  }
})

test('P0-1 放行：读技能分册（skills/ 下）、项目目录操作、非文件工具', () => {
  const allowed = [
    ['read', { file_path: `${ROOT_PATH}/skills/canvas-studio-creation/references/tool-contracts.md` }],
    ['read', { file_path: '/Users/x/Desktop/job/learn/video_buddy/canvas-studio/skills/canvas-studio-creation/references/quick-reference.md' }],
    ['bash', { command: `cat ${ROOT_PATH}/skills/canvas-studio-creation/references/tool-contracts.md` }],
    ['bash', { command: 'cd /Users/x/projects/demo && ls -la assets && cat storyboard.json' }],
    ['bash', { command: 'ls /Users/x/projects/demo/web-native/S1-Sh1' }],
    ['write_note', { title: 'x', text: `读到 ${ROOT_PATH}/src/narration.ts` }],
    ['skill', { name: 'canvas-studio-creation' }],
    ['confirm_intent_card', { fields: '[]' }],
  ]
  for (const [name, args] of allowed) {
    const verdict = judgeSourceProbe(name, args, CREATION)
    assert.equal(verdict.block, false, `误拒了：${name} ${JSON.stringify(args)} → ${verdict.reason}`)
  }
})

test('P0-1 放行：非创作会话（开发 / 排查插件本身）不受影响', () => {
  const dev = { creationSession: false, pluginRoot: ROOT_PATH }
  for (const [name, args] of [
    ['bash', { command: `cd ${ROOT_PATH} && sed -n 1,80p src/web-native/mux.ts` }],
    ['read', { file_path: `${ROOT_PATH}/src/narration.ts` }],
  ]) {
    assert.equal(judgeSourceProbe(name, args, dev).block, false, `开发会话被误拒：${name}`)
  }
})

test('P0-1 放行：用户数据目录 ~/.videobuddy/canvas-studio（projects.json）不是插件根（session-603d7fe5）', () => {
  const allowed = [
    ['bash', { command: 'cd /Users/x/.videobuddy/canvas-studio; python3 -c "import json;print(json.load(open(\'projects.json\')))"' }],
    ['bash', { command: 'cd ~/.videobuddy/canvas-studio && cat projects.json' }],
    ['bash', { command: 'python3 -c "import json;print(json.load(open(\'/Users/x/.videobuddy/canvas-studio/projects.json\')))"' }],
    ['read', { file_path: '/Users/x/.videobuddy/canvas-studio/projects.json' }],
  ]
  for (const [name, args] of allowed) {
    const verdict = judgeSourceProbe(name, args, CREATION)
    assert.equal(verdict.block, false, `用户数据目录被误拒：${name} ${JSON.stringify(args)} → ${verdict.reason}`)
  }
  // 数据目录里的插件实现路径（绝对路径）仍必须拒（数据目录前缀不能成为绕过口子）
  const stillBlocked = judgeSourceProbe('read', { file_path: '/Users/x/.videobuddy/canvas-studio/src/narration.ts' }, CREATION)
  assert.equal(stillBlocked.block, true, '数据目录前缀 + src 绝对路径仍必须拒')
})

test('P0-1 放行：cd 到 skills 后接 shell 分隔符（; & |）不误判为插件根（session-603d7fe5）', () => {
  const allowed = [
    ['bash', { command: `cd ${ROOT_PATH}/skills; grep -rn "同一镜" .` }],
    ['bash', { command: `cd ${ROOT_PATH}/skills&& grep -rn "tts_narration" .` }],
    ['bash', { command: `cd ${ROOT_PATH}/skills | head` }],
    ['bash', { command: `(cd ${ROOT_PATH}/skills; ls)` }],
  ]
  for (const [name, args] of allowed) {
    const verdict = judgeSourceProbe(name, args, CREATION)
    assert.equal(verdict.block, false, `skills 目录被误拒：${name} ${JSON.stringify(args)} → ${verdict.reason}`)
  }
  // 同一命令里真的读实现（src/）仍必须拒
  const stillBlocked = judgeSourceProbe('bash', { command: `cd ${ROOT_PATH}/skills; sed -n 1,40p ${ROOT_PATH}/src/narration.ts` }, CREATION)
  assert.equal(stillBlocked.block, true, 'skills 前缀 + src 读取仍必须拒')
})

test('P0-1 拒收回执：给出替代知识入口与落地位置，不是一句「不行」', () => {
  const { reason } = judgeSourceProbe('bash', { command: `cd ${ROOT_PATH} && grep -rn x src` }, CREATION)
  assert.match(reason, /已拒绝/u)
  assert.match(reason, /禁止读 canvas-studio 插件源码/u)
  for (const target of ['tool-contracts.md', 'quick-reference.md', 'web_write_shot_html', 'WN']) {
    assert.ok(reason.includes(target), `回执缺替代入口 ${target}`)
  }
  assert.match(reason, /按已知字段调用一次/u, '要告诉模型「先调用、用回执纠错」而不是继续找实现')
})

test('P0-1 接线：挂在 tools/pre-execute 上，创作会话读源码返回 deny 且不调用 next', async () => {
  const source = readFileSync(join(ROOT, 'src', 'bash-command-policy.ts'), 'utf8')
  assert.match(source, /judgeSourceProbe\(/u, '守卫必须接进 pre-execute 监听器')
  assert.match(source, /agentPreset === 'canvas'/u, '只对创作会话生效')
  assert.match(source, /kind: 'deny'/u, '拒收要用框架的 deny 决定')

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

  const creationExec = {
    name: 'bash',
    arguments: { command: `cd ${ROOT} && sed -n 1,40p src/narration.ts` },
    agent: { session: { header: { agentPreset: 'canvas', cwd: '/Users/x/projects/demo' } } },
  }
  let called = false
  const deny = await pre.handler(creationExec, async () => { called = true; return { kind: 'allow' } })
  assert.equal(called, false, '拒收时绝不能调用 next（那等于已派发）')
  assert.equal(deny.kind, 'deny')
  assert.match(deny.reason, /tool-contracts\.md/u)

  const devExec = {
    name: 'bash',
    arguments: { command: `cd ${ROOT} && sed -n 1,40p src/narration.ts` },
    agent: { session: { header: { agentPreset: 'default', cwd: ROOT } } },
  }
  const allow = await pre.handler(devExec, async () => { called = true; return { kind: 'allow' } })
  assert.equal(called, true, '非创作会话应继续派发')
  assert.equal(allow.kind, 'allow')
})
