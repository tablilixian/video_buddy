/**
 * P1-4：故事板阶段调用 / 墙钟预算（stage-budget.ts）行为级判据 + 接线守卫。
 *
 * 状态机口径：`confirm_intent_card` 起点 → 首个 `write_storyboard` 终点；
 * 期间非分册工具 ≤3 次、墙钟 ≤180s，超限 deny 非白名单工具（只放行交付与读分册）。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  judgeStageBudget, resetStageBudgetForTests, stageBudgetSnapshot,
  STORYBOARD_CALL_BUDGET, STORYBOARD_TIMEOUT_MS, STAGE_BUDGET_REJECT_TEXT,
} from '../lib/stage-budget.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const base = (over = {}) => ({ creationSession: true, sessionKey: 's-budget-test', now: 1_000_000, ...over })

test('P1-4：非创作会话不设预算（开发/排查会话零影响）', () => {
  resetStageBudgetForTests()
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base({ creationSession: false })).block, false)
  for (let i = 0; i < 10; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: 'echo hi' }, base({ creationSession: false })).block, false)
  }
})

test('P1-4：意图卡之后最多 3 次非分册工具调用，第 4 次被 deny 且点名 write_storyboard', () => {
  resetStageBudgetForTests()
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base()).block, false)
  assert.equal(stageBudgetSnapshot('s-budget-test').active, true)

  const sequence = [
    ['bash', { command: 'echo 1' }],
    ['write', { file_path: 'x.md', content: 'x' }],
    ['image_generate', { prompt: 'x' }],
  ]
  for (const [name, args] of sequence) {
    assert.equal(judgeStageBudget(name, args, base()).block, false, `${name} 在预算内应放行`)
  }
  assert.equal(stageBudgetSnapshot('s-budget-test').counted, STORYBOARD_CALL_BUDGET)

  const fourth = judgeStageBudget('grep', { pattern: 'abc' }, base())
  assert.equal(fourth.block, true, '第 4 次非分册工具必须被拒')
  assert.equal(fourth.reason, STAGE_BUDGET_REJECT_TEXT)
  assert.match(fourth.reason, /write_storyboard/u, '拒收回执必须点名交付动作')
})

test('P1-4：超限后 write_storyboard 与读 skill 分册仍放行；write_storyboard 交付后关闭预算', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  for (let i = 0; i < 4; i += 1) judgeStageBudget('bash', { command: 'echo x' }, base())

  // 读分册：/skills/ 或 references/ 路径、skill 工具本身 → 不计预算、不被拒
  const reads = [
    ['read', { file_path: '/repo/canvas-studio/skills/canvas-studio-creation/references/tool-contracts.md' }],
    ['grep', { pattern: 'write_storyboard', path: 'skills/canvas-studio-creation/references/' }],
    ['skill', { name: 'canvas-studio-creation' }],
    ['ask_user_choice', { question: 'q', options: ['a'] }],
  ]
  for (const [name, args] of reads) {
    assert.equal(judgeStageBudget(name, args, base()).block, false, `${name} 读分册/控制类必须放行`)
  }

  // 交付动作永远放行，并结束阶段
  assert.equal(judgeStageBudget('write_storyboard', { title: 'x' }, base()).block, false)
  assert.equal(stageBudgetSnapshot('s-budget-test').active, false, 'write_storyboard 之后预算必须关闭')
  assert.equal(judgeStageBudget('bash', { command: 'echo after' }, base()).block, false, '交付后恢复无预算')
})

test('P1-4：墙钟超时同样触发拒收（不需要调用次数用满）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  const late = base({ now: 1_000_000 + STORYBOARD_TIMEOUT_MS })
  const verdict = judgeStageBudget('bash', { command: 'echo slow' }, late)
  assert.equal(verdict.block, true, '墙钟超过 180s 必须拒收')
  assert.equal(verdict.reason, STAGE_BUDGET_REJECT_TEXT)
  // 超时状态下交付动作仍放行
  assert.equal(judgeStageBudget('write_storyboard', {}, late).block, false)
})

test('P1-4：会话键隔离（一个会话耗尽不影响另一个会话）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base({ sessionKey: 'A' }))
  for (let i = 0; i < 4; i += 1) judgeStageBudget('bash', { command: 'x' }, base({ sessionKey: 'A' }))
  assert.equal(judgeStageBudget('bash', { command: 'x' }, base({ sessionKey: 'A' })).block, true)
  assert.equal(judgeStageBudget('bash', { command: 'x' }, base({ sessionKey: 'B' })).block, false)
})

test('P1-4 接线守卫：预算判定挂在 tools/pre-execute（唯一派发前拦截点）', () => {
  const src = readFileSync(resolve(HERE, '../src/bash-command-policy.ts'), 'utf8')
  const handlerAt = src.indexOf("ctx.root.on('tools/pre-execute'")
  assert.ok(handlerAt >= 0, '找不到 pre-execute 接线')
  const handler = src.slice(handlerAt)
  assert.match(handler, /judgeStageBudget\(exec\.name, exec\.arguments/u, 'pre-execute 内必须调用 judgeStageBudget')
  assert.match(handler, /kind: 'deny', reason: budgetVerdict\.reason/u, '命中时必须返回 deny（不是放行）')
  assert.match(src, /agentPreset === 'canvas'/u, '必须限定创作会话')
  // 反向变异靶：删掉 judgeStageBudget 的调用，本条必须变红
  assert.ok(handler.includes('judgeStageBudget'), '反向变异靶：删掉预算接线本断言变红')
})
