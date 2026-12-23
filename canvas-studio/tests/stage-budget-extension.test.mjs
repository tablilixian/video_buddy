/**
 * 2026-12-23 阶段预算收敛：用户明确要求继续 / 放开预算时的授权（`extend_stage_budget`）。
 *
 * 口径（拍板 D2）：
 * - `userQuote` 必须逐字出现在最近记录的真人群用户消息里（`noteRealUserMessage`）；
 * - 核对通过 ⇒ `authorized = true`（**本会话余下**）：阶段一配额与墙钟不再拦；三条熔断
 *   （含 F2 无进展空转）仍生效；不要求已打满（允许预付授权——真机 61cd4c72 5527s 的「尚未用完无需追加」已废止）；
 * - 已授权后重复调用返回成功（`alreadyAuthorized`），不再当作拒收；
 * - `ask_user_choice` 仅在阶段一确实打满（或墙钟超时）时答复才授权；普通提问无副作用；
 * - 工具是控制类：撞墙状态下仍放行、不计次。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  authorizeStageBudgetIfStuck, extendStageBudgetOnUserRequest, judgeStageBudget,
  noteRealUserMessage, resetStageBudgetForTests, stageBudgetEcho, stageBudgetSnapshot,
} from '../lib/stage-budget.js'
import { STAGE_BUDGET_POLICY } from '../lib/stage-budget-policy.js'
import { createStudioTools } from '../lib/host-tools.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const KEY = 's-extend-test'
const LIMITS = STAGE_BUDGET_POLICY.phase1
const base = (over = {}) => ({ creationSession: true, sessionKey: KEY, now: 1_000_000, ...over })

/** 把阶段一非分册调用额度打满并触发一次拒收。 */
function exhaustPhase1(now = 1_000_000) {
  judgeStageBudget('confirm_intent_card', {}, base({ now }))
  for (let i = 0; i < LIMITS.calls; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: `echo ${String(i)}` }, base({ now })).block, false)
  }
  const blocked = judgeStageBudget('bash', { command: 'echo over' }, base({ now }))
  assert.equal(blocked.block, true, '打满后必须拒收')
  return blocked
}

test('extend：未进入创作流程拒收；未打满也允许预付授权（修复「尚未用完无需追加」）', () => {
  resetStageBudgetForTests()
  noteRealUserMessage(KEY, '继续搜索', 1_000_000)
  const noState = extendStageBudgetOnUserRequest(KEY, '继续搜索', 1_000_000)
  assert.equal(noState.ok, false)
  assert.match(noState.reason, /意图卡未确认/u)

  judgeStageBudget('confirm_intent_card', {}, base())
  // 未打满、甚至没做任何调用：用户已明确表态 ⇒ 允许授权（预付）
  const prepay = extendStageBudgetOnUserRequest(KEY, '继续搜索', 1_000_000)
  assert.equal(prepay.ok, true, '未打满也要允许授权（不能要求先撞墙）')
  assert.equal(prepay.alreadyAuthorized, false)
  assert.equal(prepay.phase, 'phase1')
  assert.equal(stageBudgetSnapshot(KEY).authorized, true)

  // 授权后：次数与墙钟都不再拦
  for (let i = 0; i < LIMITS.calls * 3; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: `echo ${String(i)}` }, base()).block, false)
  }
  const late = base({ now: 1_000_000 + LIMITS.wallClockMs * 3 })
  assert.equal(judgeStageBudget('bash', { command: 'echo late' }, late).block, false, '已授权跳过墙钟')
  assert.match(stageBudgetEcho(KEY, late) ?? '', /已授权放开/u)
})

test('extend：userQuote 必须逐字出现在真人用户消息里（改写 / 编造 / 无消息都拒收且不授权）', () => {
  resetStageBudgetForTests()
  exhaustPhase1()
  assert.equal(stageBudgetSnapshot(KEY).authorized, false)

  const noMessage = extendStageBudgetOnUserRequest(KEY, '继续搜索', 1_000_000)
  assert.equal(noMessage.ok, false)
  assert.match(noMessage.reason, /ask_user_choice/u, '无消息可核对时提示改走 ask_user_choice')

  noteRealUserMessage(KEY, '好的，继续搜索更多资料确保准确', 1_001_000)
  const fabricated = extendStageBudgetOnUserRequest(KEY, '我同意加额度', 1_002_000)
  assert.equal(fabricated.ok, false)
  assert.match(fabricated.reason, /不是用户最近消息里的原话/u)
  const empty = extendStageBudgetOnUserRequest(KEY, '   ', 1_002_000)
  assert.equal(empty.ok, false)
  assert.match(empty.reason, /不能为空/u)
  assert.equal(stageBudgetSnapshot(KEY).authorized, false, '核对失败不得授权')
  assert.equal(judgeStageBudget('bash', { command: 'echo over2' }, base()).block, true, '未授权仍按阶段一配额拦')

  const ok = extendStageBudgetOnUserRequest(KEY, '继续搜索', 1_003_000)
  assert.equal(ok.ok, true)
  assert.equal(ok.alreadyAuthorized, false)
  assert.equal(ok.quote, '继续搜索')
  assert.equal(stageBudgetSnapshot(KEY).authorized, true)
  assert.equal(judgeStageBudget('bash', { command: 'echo after-auth' }, base({ now: 1_003_000 })).block, false)
})

test('extend：已授权后重复调用返回成功（已放开），不再当拒收', () => {
  resetStageBudgetForTests()
  exhaustPhase1()
  noteRealUserMessage(KEY, '额度管够，按你的设计做完', 1_001_000)
  assert.equal(extendStageBudgetOnUserRequest(KEY, '额度管够', 1_002_000).ok, true)
  const again = extendStageBudgetOnUserRequest(KEY, '额度管够', 1_003_000)
  assert.equal(again.ok, true, '重复调用必须成功语义')
  assert.equal(again.alreadyAuthorized, true)
  assert.equal(again.phase, 'phase1')
})

test('extend：阶段一墙钟超时被授权后直接放行（无需等重置墙钟）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base({ now: 1_000_000 }))
  const lateNow = 1_000_000 + LIMITS.wallClockMs
  assert.equal(judgeStageBudget('bash', { command: 'echo late' }, base({ now: lateNow })).block, true)
  noteRealUserMessage(KEY, '继续，做完它', lateNow - 1_000)
  const ext = extendStageBudgetOnUserRequest(KEY, '继续', lateNow)
  assert.equal(ext.ok, true)
  assert.equal(judgeStageBudget('bash', { command: 'echo after' }, base({ now: lateNow + 1_000 })).block, false)
})

test('ask_user_choice 授权：未打满不生效；阶段一打满时答复即放开', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  assert.equal(authorizeStageBudgetIfStuck(KEY, 1_000_000), false, '未打满不生效')
  assert.equal(stageBudgetSnapshot(KEY).authorized, false)

  for (let i = 0; i < LIMITS.calls; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: `echo ${String(i)}` }, base()).block, false)
  }
  assert.equal(judgeStageBudget('bash', { command: 'echo over' }, base()).block, true)
  assert.equal(authorizeStageBudgetIfStuck(KEY, 1_000_000), true, '打满后答复应授权')
  assert.equal(authorizeStageBudgetIfStuck(KEY, 1_000_000), false, '不重复返回 true')
  for (let i = 0; i < LIMITS.calls * 2; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: `echo bonus ${String(i)}` }, base()).block, false, '授权后应放行')
  }
  // 阶段二（已落地）不再触发授权（本来就无配额）
  resetStageBudgetForTests()
  assert.equal(authorizeStageBudgetIfStuck(KEY, 1_000_000), false, '无状态不授权')
})

test('extend：工具注册在控制类（撞墙后仍放行、不计次）且执行成功 / 拒收口径正确', async () => {
  resetStageBudgetForTests()
  exhaustPhase1()
  assert.equal(judgeStageBudget('extend_stage_budget', { userQuote: '继续搜索' }, base({ now: 1_000_000 })).block, false,
    '撞墙状态下控制工具仍放行')
  assert.equal(stageBudgetSnapshot(KEY).counted, LIMITS.calls, 'extend_stage_budget 不计入非分册预算')

  const tool = createStudioTools({ list: async () => [] }, 0).find((definition) => definition.name === 'extend_stage_budget')
  assert.ok(tool, 'extend_stage_budget 必须已注册')
  const exec = { agent: { session: { header: { id: KEY } } }, signal: { aborted: false } }

  await assert.rejects(
    () => tool.execute({ userQuote: '继续搜索' }, exec),
    (error) => error?.code === 'CS-AGENT-FIX' && /原话|用户消息/u.test(String(error.message)),
    '无用户消息时必须抛 CS-AGENT-FIX（对话流灰行，不画红）',
  )

  noteRealUserMessage(KEY, '继续搜索', 1_001_000)
  const result = await tool.execute({ userQuote: '继续搜索' }, exec)
  assert.match(result.text, /放开本会话余下的阶段一预算/u)
  assert.match(result.text, /依据用户原话：「继续搜索」/u, '回执必须留授权原话（知情权）')
  const again = await tool.execute({ userQuote: '继续搜索' }, exec)
  assert.match(again.text, /已经放开/u, '重复调用返回成功提示，不是拒收')
})

test('extend 接线守卫：index.ts 记录真人 user/message；host-tools 展开 defineBudgetTools；策略表含控制工具', () => {
  const indexSrc = readFileSync(join(HERE, '../src/index.ts'), 'utf8')
  assert.match(indexSrc, /noteRealUserMessage\(session\.header\.id/u, 'index.ts 必须在 session/event 里记录真人消息')
  assert.match(indexSrc, /source\?\.kind !== 'user'/u, '只认 source.kind === user 的真人消息')
  const hostSrc = readFileSync(join(HERE, '../src/host-tools.ts'), 'utf8')
  assert.match(hostSrc, /\.\.\.defineBudgetTools\(\)/u, 'host-tools.ts 必须注册预算控制工具组')
  assert.ok(STAGE_BUDGET_POLICY.tools.control.includes('extend_stage_budget'), '策略表控制类必须包含 extend_stage_budget')
})
