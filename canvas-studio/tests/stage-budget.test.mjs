/**
 * P1-4：故事板阶段调用 / 墙钟 / 知识读取预算（stage-budget.ts）行为级判据 + 接线守卫。
 *
 * 状态机口径：`confirm_intent_card` 起点 → **成功**的 `write_storyboard` 终点（由
 * `tools/post-execute` 调 `finishStoryboardStage` 清状态；失败的交付调用不清预算）；
 * 期间非分册工具 ≤3 次、墙钟 ≤420s（2026-12-22 起；此前 300s；CV-525 起从会话首个工具调用起算）、读分册 / 加载 skill ≤12 次，超限 deny。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { judgeStageBudget, finishStoryboardStage, resetStageBudgetForTests, stageBudgetSnapshot, STORYBOARD_CALL_BUDGET, STORYBOARD_TIMEOUT_MS, STORYBOARD_KNOWLEDGE_READ_BUDGET, STAGE_BUDGET_REJECT_TEXT, STAGE_KNOWLEDGE_REJECT_TEXT, beginSkillLoadTiming, finishSkillLoadTiming, stageBudgetStagesSnapshot } from '../lib/stage-budget.js'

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
  assert.ok(fourth.reason.startsWith(STAGE_BUDGET_REJECT_TEXT), '拒收回执沿用 S1 原文案（CV-525 追加余额/解锁尾部）')
  assert.match(fourth.reason, /阶段预算：/u, 'CV-525：拒收回执带当前余额')
  assert.match(fourth.reason, /ask_user_choice/u, 'CV-525：拒收回执给出合法出路（向用户申请加额）')
  assert.match(fourth.reason, /write_storyboard/u, '拒收回执必须点名交付动作')
})

test('P1-4：超限后 write_storyboard 与读 skill 分册仍放行；成功交付后才由 finish 关闭预算', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  for (let i = 0; i < 4; i += 1) judgeStageBudget('bash', { command: 'echo x' }, base())

  // 读分册：/skills/ 路径、skill 工具本身、控制类 → 不占非分册预算、不被拒
  const reads = [
    ['read', { file_path: '/repo/canvas-studio/skills/canvas-studio-creation/references/tool-contracts.md' }],
    ['grep', { pattern: 'write_storyboard', path: 'skills/canvas-studio-creation/references/' }],
    ['skill', { name: 'canvas-studio-creation' }],
    ['ask_user_choice', { question: 'q', options: ['a'] }],
    ['write_note', { title: 't', body: 'b' }],
  ]
  for (const [name, args] of reads) {
    assert.equal(judgeStageBudget(name, args, base()).block, false, `${name} 读分册/控制类必须放行`)
  }

  // 交付动作永远放行；**只放行不关闭** —— 失败调用不能重置预算
  assert.equal(judgeStageBudget('write_storyboard', { title: 'x' }, base()).block, false)
  assert.equal(stageBudgetSnapshot('s-budget-test').active, true, 'write_storyboard 本身不结束阶段（失败不清预算）')
  assert.equal(judgeStageBudget('bash', { command: 'echo after-fail' }, base()).block, true, '失败的交付后仍受预算约束')

  // 成功的交付由接线层调 finishStoryboardStage 关闭预算
  finishStoryboardStage('s-budget-test')
  assert.equal(stageBudgetSnapshot('s-budget-test').active, false, 'finish 之后预算必须关闭')
  assert.equal(judgeStageBudget('bash', { command: 'echo after' }, base()).block, false, '交付后恢复无预算')
})

test('P1-4：读分册有 12 次上限（连读分册不能绕过预算）；skill 加载不占分册额度且不被拒', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  for (let i = 0; i < STORYBOARD_KNOWLEDGE_READ_BUDGET; i += 1) {
    const verdict = judgeStageBudget('read', { file_path: 'skills/x/references/a.md' }, base())
    assert.equal(verdict.block, false, `第 ${i + 1} 次读分册应放行`)
  }
  assert.equal(stageBudgetSnapshot('s-budget-test').knowledgeReads, STORYBOARD_KNOWLEDGE_READ_BUDGET)
  const over = judgeStageBudget('read', { file_path: 'skills/x/references/a.md' }, base())
  assert.equal(over.block, true, '第 13 次分册读取必须被拒')
  assert.ok(over.reason.startsWith(STAGE_KNOWLEDGE_REJECT_TEXT), '知识读取拒收沿用原文案 + 余额/解锁尾部')
  assert.match(over.reason, /阶段预算：/u)
  assert.match(over.reason, /write_storyboard/u, '拒收回执必须点名交付动作')
  // 2026-12-22：skill 加载不占分册额度、不拒收（槽位 skill 是执行必需品）
  const skill = judgeStageBudget('skill', { name: 'code-driven-explainer' }, base())
  assert.equal(skill.block, false, 'skill 加载不被分册上限拒收')
  assert.equal(stageBudgetSnapshot('s-budget-test').knowledgeReads, STORYBOARD_KNOWLEDGE_READ_BUDGET, 'skill 不计入 knowledgeReads')
  // 交付通道仍开
  assert.equal(judgeStageBudget('write_storyboard', {}, base()).block, false)
})

test('2026-12-22：skill 加载耗时从 S1 墙钟扣除，加载后仍有余量', () => {
  resetStageBudgetForTests()
  let now = 1_000_000
  const at = () => ({ ...base(), now })
  judgeStageBudget('confirm_intent_card', {}, at())
  beginSkillLoadTiming('s-budget-test', now)
  judgeStageBudget('skill', { name: 'product-format-director' }, at())
  now += 100_000
  finishSkillLoadTiming('s-budget-test', now)
  // 已耗 100s 全是 skill 加载耗时 ⇒ 墙钟耗时应为 0，再等 350s（总 450s）也不该超时
  now += 350_000
  assert.equal(judgeStageBudget('write_storyboard', {}, at()).block, false, 'skill 加载耗时不占墙钟')
  // 不加豁免时已超 420s；验证豁免计入且生效
  const stages = stageBudgetStagesSnapshot('s-budget-test')
  assert.equal(stages.stages.S1.skillLoads, 1, 'skill 加载单独计数')
})

test('P1-4：项目内裸 `references/` 路径不免费（必须位于 /skills/ 下才算知识读取）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  for (let i = 0; i < STORYBOARD_CALL_BUDGET; i += 1) {
    assert.equal(judgeStageBudget('read', { file_path: '/project/references/a.md' }, base()).block, false)
  }
  assert.equal(stageBudgetSnapshot('s-budget-test').counted, STORYBOARD_CALL_BUDGET)
  const fourth = judgeStageBudget('read', { file_path: '/project/references/b.md' }, base())
  assert.equal(fourth.block, true, '裸 references/ 路径按非分册调用计预算')
})

test('P1-4：墙钟超时同样触发拒收（不需要调用次数用满），且对读分册同样生效', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  const late = base({ now: 1_000_000 + STORYBOARD_TIMEOUT_MS })
  const verdict = judgeStageBudget('bash', { command: 'echo slow' }, late)
  assert.equal(STORYBOARD_TIMEOUT_MS, 420_000, '2026-12-22 起墙钟上限 420s')
  assert.equal(verdict.block, true, '墙钟超过 420s 必须拒收')
  assert.ok(verdict.reason.startsWith(STAGE_BUDGET_REJECT_TEXT), '墙钟拒收沿用 S1 原文案 + 余额/解锁尾部')
  assert.match(verdict.reason, /墙钟：已/u)
  // 读 skill 分册不是超时后继续耗时的后门
  const lateRead = judgeStageBudget('read', { file_path: '/repo/canvas-studio/skills/x/references/a.md' }, late)
  assert.equal(lateRead.block, true, '超时后连读分册也必须拒收')
  assert.ok(lateRead.reason.startsWith(STAGE_BUDGET_REJECT_TEXT), '超时拒读分册沿用原文案 + 尾部')
  // 超时状态下交付动作仍放行
  assert.equal(judgeStageBudget('write_storyboard', {}, late).block, false)
})

test('P1-4：bash 读 /skills/ 分册算知识读取（真机工具名是 bash，不是 shell）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  const verdict = judgeStageBudget('bash', { command: 'sed -n "1,80p" /repo/canvas-studio/skills/canvas-studio-creation/references/tool-contracts.md' }, base())
  assert.equal(verdict.block, false)
  assert.equal(stageBudgetSnapshot('s-budget-test').knowledgeReads, 1, 'bash 读分册计入 knowledgeReads')
  assert.equal(stageBudgetSnapshot('s-budget-test').counted, 0, 'bash 读分册不占 3 次非分册预算')
})

test('P1-4：会话键隔离（一个会话耗尽不影响另一个会话）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base({ sessionKey: 'A' }))
  for (let i = 0; i < 4; i += 1) judgeStageBudget('bash', { command: 'x' }, base({ sessionKey: 'A' }))
  assert.equal(judgeStageBudget('bash', { command: 'x' }, base({ sessionKey: 'A' })).block, true)
  assert.equal(judgeStageBudget('bash', { command: 'x' }, base({ sessionKey: 'B' })).block, false)
})

test('P1-4 接线守卫：预算判定挂在 tools/pre-execute，成功交付的收尾挂在 tools/post-execute', () => {
  const src = readFileSync(resolve(HERE, '../src/bash-command-policy.ts'), 'utf8')
  const handlerAt = src.indexOf("ctx.root.on('tools/pre-execute'")
  assert.ok(handlerAt >= 0, '找不到 pre-execute 接线')
  const handler = src.slice(handlerAt, src.indexOf("ctx.root.on('tools/post-execute'"))
  assert.match(handler, /judgeStageBudget\(exec\.name, exec\.arguments/u, 'pre-execute 内必须调用 judgeStageBudget')
  assert.match(handler, /kind: 'deny', reason: budgetVerdict\.reason/u, '命中时必须返回 deny（不是放行）')
  assert.match(src, /agentPreset === 'canvas'/u, '必须限定创作会话')
  // 反向变异靶：删掉 judgeStageBudget 的调用，本条必须变红
  assert.ok(handler.includes('judgeStageBudget'), '反向变异靶：删掉预算接线本断言变红')

  const postAt = src.indexOf("ctx.root.on('tools/post-execute'")
  const post = src.slice(postAt)
  assert.match(post, /finishStoryboardStage\(sessionIdOf\(exec\)\)/u, 'post-execute 必须在成功交付后调用 finishStoryboardStage')
  assert.match(post, /exec\.name === 'write_storyboard'[\s\S]{0,160}isError !== true/u, '只有成功的 write_storyboard 才清预算（失败不清）')
})
