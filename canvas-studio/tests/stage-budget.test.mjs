/**
 * 2026-12-23 阶段预算收敛：**阶段一（故事板期）硬预算**行为级判据 + 接线守卫。
 *
 * 口径：
 * - `confirm_intent_card` 后到首个成功 `write_storyboard` 之间：非分册非控制调用 ≤
 *   `STAGE_BUDGET_POLICY.phase1.calls`、读分册 ≤ `phase1.knowledgeReads`、联网 ≤
 *   `phase1.webResearch`、墙钟 ≤ `phase1.wallClockMs`（从会话首个工具调用起算）；
 * - `skill` 加载单独计 `skillLoads`（不占分册、不拒收、耗时不入墙钟）；
 * - 成功 `write_storyboard`（`markStoryboardDelivered`）后进入阶段二：无次数配额；
 * - 数值一律从策略表读，不在本测试硬编码（防两套口径漂移）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  beginSkillLoadTiming, finishSkillLoadTiming, judgeStageBudget, markStoryboardDelivered,
  resetStageBudgetForTests, stageBudgetEcho, stageBudgetSnapshot,
} from '../lib/stage-budget.js'
import { STAGE_BUDGET_POLICY } from '../lib/stage-budget-policy.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const KEY = 's-budget-test'
const LIMITS = STAGE_BUDGET_POLICY.phase1
const base = (over = {}) => ({ creationSession: true, sessionKey: KEY, now: 1_000_000, ...over })

test('2026-12-23：非创作会话不设预算（开发/排查会话零影响）', () => {
  resetStageBudgetForTests()
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base({ creationSession: false })).block, false)
  for (let i = 0; i < LIMITS.calls * 3; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: 'echo hi' }, base({ creationSession: false })).block, false)
  }
  assert.equal(stageBudgetSnapshot(KEY).present, false)
})

test('阶段一：意图卡之后非分册调用按策略表上限拒收，回执点名 write_storyboard / 余额 / 放开通路', () => {
  resetStageBudgetForTests()
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base()).block, false)
  assert.equal(stageBudgetSnapshot(KEY).active, true)
  assert.equal(stageBudgetSnapshot(KEY).phase, 'phase1')

  const sequence = [
    ['bash', { command: 'echo 1' }],
    ['write', { file_path: 'x.md', content: 'x' }],
    ['image_generate', { prompt: 'x' }],
    ['grep', { pattern: 'abc' }],
  ]
  for (let i = 0; i < LIMITS.calls; i += 1) {
    const [name, args] = sequence[i % sequence.length]
    assert.equal(judgeStageBudget(name, args, base()).block, false, `第 ${i + 1} 次非分册调用应在预算内`)
  }
  assert.equal(stageBudgetSnapshot(KEY).counted, LIMITS.calls)

  const over = judgeStageBudget('grep', { pattern: 'abc' }, base())
  assert.equal(over.block, true, '超过非分册调用上限必须被拒')
  assert.match(over.reason, /故事板阶段预算耗尽/u)
  assert.match(over.reason, /write_storyboard/u, '拒收回执必须点名交付动作')
  assert.match(over.reason, /阶段预算：/u, '拒收回执带当前余额')
  assert.match(over.reason, /extend_stage_budget/u, '拒收回执给出放开预算的合法通路')
  assert.match(over.reason, /ask_user_choice/u, '未授权时给出向用户询问的通路')
  assert.ok(over.reason.includes(`${String(LIMITS.calls)}/${String(LIMITS.calls)}`), '余额用策略表数值')
  assert.equal(stageBudgetSnapshot(KEY).counted, LIMITS.calls, '被拒的调用不扣额度')
})

test('阶段一：超限后 write_storyboard 与读分册 / 控制类仍放行；成功交付后切阶段二不再拦', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  for (let i = 0; i < LIMITS.calls; i += 1) judgeStageBudget('bash', { command: `echo ${String(i)}` }, base())
  assert.equal(judgeStageBudget('bash', { command: 'echo over' }, base()).block, true)

  const allowed = [
    ['write_storyboard', { title: 'x' }],
    ['read', { file_path: '/repo/canvas-studio/skills/canvas-studio-creation/references/tool-contracts.md' }],
    ['skill', { name: 'canvas-studio-creation' }],
    ['ask_user_choice', { question: 'q', options: ['a'] }],
    ['write_note', { title: 't', body: 'b' }],
  ]
  for (const [name, args] of allowed) {
    assert.equal(judgeStageBudget(name, args, base()).block, false, `${name} 读分册/控制类必须放行`)
  }
  // 交付动作放行不等于交付成功：失败调用不能重置预算。
  assert.equal(stageBudgetSnapshot(KEY).active, true, 'write_storyboard 本身不结束阶段（失败不清预算）')
  assert.equal(judgeStageBudget('bash', { command: 'echo after-fail' }, base()).block, true, '失败的交付后仍受预算约束')

  // 成功交付由接线层调 markStoryboardDelivered：切阶段二，次数墙彻底消失。
  markStoryboardDelivered(KEY)
  const snap = stageBudgetSnapshot(KEY)
  assert.equal(snap.phase, 'phase2')
  assert.equal(snap.active, false)
  for (let i = 0; i < LIMITS.calls * 5; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: `echo after ${String(i)}` }, base()).block, false, '阶段二无次数配额')
  }
  assert.equal(stageBudgetEcho(KEY, 1_000_000), null, '阶段二不回显预算行')
})

test('阶段一：读分册按策略表上限拒收；skill 加载不占分册额度且不被拒', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  for (let i = 0; i < LIMITS.knowledgeReads; i += 1) {
    const verdict = judgeStageBudget('read', { file_path: 'skills/x/references/a.md' }, base())
    assert.equal(verdict.block, false, `第 ${i + 1} 次读分册应放行`)
  }
  assert.equal(stageBudgetSnapshot(KEY).knowledgeReads, LIMITS.knowledgeReads)
  const over = judgeStageBudget('read', { file_path: 'skills/x/references/a.md' }, base())
  assert.equal(over.block, true, '超过分册读取上限必须被拒')
  assert.match(over.reason, /读分册已达上限/u)
  assert.match(over.reason, /write_storyboard/u)
  const skill = judgeStageBudget('skill', { name: 'code-driven-explainer' }, base())
  assert.equal(skill.block, false, 'skill 加载不被分册上限拒收')
  assert.equal(stageBudgetSnapshot(KEY).knowledgeReads, LIMITS.knowledgeReads, 'skill 不计入 knowledgeReads')
  assert.equal(stageBudgetSnapshot(KEY).skillLoads, 1, 'skill 单独计数')
  assert.equal(judgeStageBudget('write_storyboard', {}, base()).block, false)
})

test('2026-12-22：skill 加载耗时从阶段一墙钟扣除，加载后仍有余量', () => {
  resetStageBudgetForTests()
  let now = 1_000_000
  const at = () => base({ now })
  judgeStageBudget('confirm_intent_card', {}, at())
  beginSkillLoadTiming(KEY, now)
  judgeStageBudget('skill', { name: 'product-format-director' }, at())
  now += 100_000
  finishSkillLoadTiming(KEY, now)
  // 已耗 100s 全是 skill 加载耗时 ⇒ 墙钟耗时应为 0，再等 350s（总 450s）也不该超时
  now += 350_000
  assert.equal(judgeStageBudget('write_storyboard', {}, at()).block, false, 'skill 加载耗时不占墙钟')
  assert.equal(stageBudgetSnapshot(KEY).skillLoads, 1, 'skill 加载单独计数')
})

test('阶段一：项目内裸 `references/` 路径不免费（必须位于 /skills/ 下才算分册读取）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  for (let i = 0; i < LIMITS.calls; i += 1) {
    assert.equal(judgeStageBudget('read', { file_path: '/project/references/a.md' }, base()).block, false)
  }
  assert.equal(stageBudgetSnapshot(KEY).counted, LIMITS.calls)
  const over = judgeStageBudget('read', { file_path: '/project/references/b.md' }, base())
  assert.equal(over.block, true, '裸 references/ 路径按普通调用计预算')
})

test('阶段一：跑 skills/<name>/tools/ 脚本不算读分册（按普通调用计）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  const verdict = judgeStageBudget('bash', { command: 'node /repo/canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d' }, base())
  assert.equal(verdict.block, false)
  assert.equal(stageBudgetSnapshot(KEY).knowledgeReads, 0, '工具脚本不计分册')
  assert.equal(stageBudgetSnapshot(KEY).counted, 1, '工具脚本占普通调用额度')
})

test('阶段一：墙钟超时触发拒收（无需次数用满），且对读分册同样生效', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  const late = base({ now: 1_000_000 + LIMITS.wallClockMs })
  const verdict = judgeStageBudget('bash', { command: 'echo slow' }, late)
  assert.equal(verdict.block, true, '超过墙钟上限必须拒收')
  assert.match(verdict.reason, /墙钟已超过/u)
  assert.match(verdict.reason, /墙钟余 0s/u)
  const lateRead = judgeStageBudget('read', { file_path: '/repo/canvas-studio/skills/x/references/a.md' }, late)
  assert.equal(lateRead.block, true, '超时后连读分册也必须拒收')
  assert.equal(judgeStageBudget('write_storyboard', {}, late).block, false, '超时状态下交付动作仍放行')
  assert.equal(judgeStageBudget('skill', { name: 'x' }, late).block, false, 'skill 加载不被墙钟拦')
})

test('阶段一：bash 读 /skills/ 分册算知识读取（真机工具名是 bash，不是 shell）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  const verdict = judgeStageBudget('bash', { command: 'sed -n "1,80p" /repo/canvas-studio/skills/canvas-studio-creation/references/tool-contracts.md' }, base())
  assert.equal(verdict.block, false)
  assert.equal(stageBudgetSnapshot(KEY).knowledgeReads, 1, 'bash 读分册计入 knowledgeReads')
  assert.equal(stageBudgetSnapshot(KEY).counted, 0, 'bash 读分册不占非分册调用预算')
})

test('阶段一：会话键隔离（一个会话耗尽不影响另一个会话）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base({ sessionKey: 'A' }))
  for (let i = 0; i <= LIMITS.calls; i += 1) judgeStageBudget('bash', { command: 'x' }, base({ sessionKey: 'A' }))
  assert.equal(judgeStageBudget('bash', { command: 'x' }, base({ sessionKey: 'A' })).block, true)
  assert.equal(judgeStageBudget('bash', { command: 'x' }, base({ sessionKey: 'B' })).block, false)
})

test('阶段一：选项 landed:true ⇒ 直接阶段二（无次数配额）', () => {
  resetStageBudgetForTests()
  const verdict = judgeStageBudget('bash', { command: 'echo x' }, base({ landed: true }))
  assert.equal(verdict.block, false)
  assert.equal(stageBudgetSnapshot(KEY).phase, 'phase2')
  for (let i = 0; i < LIMITS.calls * 2; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: `echo ${String(i)}` }, base({ landed: true })).block, false)
  }
})

test('2026-12-23 接线守卫：预算挂在 tools/pre-execute；成功交付才切阶段二', () => {
  const src = readFileSync(resolve(HERE, '../src/bash-command-policy.ts'), 'utf8')
  const handlerAt = src.indexOf("ctx.root.on('tools/pre-execute'")
  assert.ok(handlerAt >= 0, '找不到 pre-execute 接线')
  const handler = src.slice(handlerAt, src.indexOf("ctx.root.on('tools/post-execute'"))
  assert.match(handler, /judgeStageBudget\(exec\.name, exec\.arguments/u, 'pre-execute 内必须调用 judgeStageBudget')
  assert.match(handler, /kind: 'deny', reason: budgetVerdict\.reason/u, '命中时必须返回 deny（不是放行）')
  assert.match(src, /agentPreset === 'canvas'/u, '必须限定创作会话')

  const postAt = src.indexOf("ctx.root.on('tools/post-execute'")
  const post = src.slice(postAt)
  assert.match(post, /recordToolOutcome\(exec\.name, exec\.arguments, ok, sessionKey, failureCode\)/u, 'post-execute 必须记熔断结果（带错误码供 F4 入参错误豁免）')
  assert.match(post, /\.error\?\.info\?\.code/u, '错误码须取自 result.error.info.code')
  assert.match(post, /exec\.name === 'write_storyboard' && ok[\s\S]{0,40}markStoryboardDelivered\(sessionKey\)/u, '只有成功的 write_storyboard 才切阶段二')
  assert.match(post, /wasPreGuardRejected\(exec\)[\s\S]{0,300}refundStageCharge\(exec\.name, sessionKey\)/u, '被前置守卫拒收的调用要退回阶段一额度')
  assert.match(post, /authorizeStageBudgetIfStuck\(sessionKey\)/u, 'ask_user_choice 成功答复要尝试打满授权')
})
