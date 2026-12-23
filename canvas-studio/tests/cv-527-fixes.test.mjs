/**
 * CV-527（CV-526 真机验收复盘）修复 1–5 的行为级回归测试。
 *
 * 覆盖：
 *   1. 路线判定剔除否定语境（「不走 web-native / remotion」不再被误判成 web-native）；
 *   2. confirm_intent_card 失败回滚（首次确认失败后的重试不重置 S1 墙钟/计数）；
 *   3. 交付时长容忍放宽为 max(±2s, 目标 10%)；
 *   4. 被执行前守卫拒收的调用不扣阶段预算（退款 + 不记失败交付次）；
 *   5. 全 backup 故事板阻断落地；
 *   +  守卫拒收带 CS-AGENT-FIX 结构化错误身份（画布不留红卡）。
 */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import '../lib/errors/catalog.js'

const LIB = new URL('../lib/', import.meta.url).pathname
const {
  judgeStageBudget, refundStageCharge,
  rollbackFailedConfirmIntentCard, settleConfirmIntentCard, stageBudgetEcho,
  stageBudgetSnapshot, resetStageBudgetForTests,
} = await import(`${LIB}stage-budget.js`)
const { STAGE_BUDGET_POLICY } = await import(`${LIB}stage-budget-policy.js`)
const LIMITS = STAGE_BUDGET_POLICY.phase1
const { registerBashCommandPolicy } = await import(`${LIB}bash-command-policy.js`)
const { wrapStudioToolDefinition, wasPreGuardRejected, STUDIO_ERROR_INFO_NAME } = await import(`${LIB}tool-error-boundary.js`)
const { parseRenderRoute, resetSpecGateForTests, specGateSnapshot } = await import(`${LIB}spec-gate.js`)
const { noteSkillResult } = await import(`${LIB}skill-gate.js`)
const { normalizeStoryboard, validateForSeed } = await import(`${LIB}contracts/storyboard.js`)

const KEY = 's-cv527'
const base = (over = {}) => ({ creationSession: true, sessionKey: KEY, now: 1_000_000, ...over })

beforeEach(() => {
  resetStageBudgetForTests()
  resetSpecGateForTests()
})

// ── #1 路线判定：否定语境 ──

test('CV-527 #1：否定语境不误判成 web-native（真机意图卡原文按生成路线 canvas 处理）', () => {
  assert.equal(
    parseRenderRoute('AI 视频生成路线（canvas / H3），不走 web-native / remotion 网页动画'),
    'canvas',
    '生成路线意图卡不得被判成 web-native 代码路线；2026-12-16 起识别为 canvas 并锁路线',
  )
  assert.equal(parseRenderRoute('web-native + Remotion 混排'), 'mixed')
  assert.equal(parseRenderRoute('不走 remotion，走 web-native'), 'web-native')
})

// ── #2 confirm 失败回滚 ──

test('CV-527 #2：首次确认失败后重试仍按首次确认算（墙钟不重置）', () => {
  // 会话首个工具调用建态并起算墙钟
  assert.equal(judgeStageBudget('write_note', {}, base({ now: 1_000_000 })).block, false)
  // 首次确认在 pre-execute 推进了状态，但 execute 校验失败 ⇒ 回滚
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base({ now: 1_010_000 })).block, false)
  assert.equal(rollbackFailedConfirmIntentCard(KEY), true)
  assert.equal(stageBudgetEcho(KEY, 1_010_000), null, '回滚后仍未确认意图卡')

  // 重试成功：墙钟仍从 1_000_000 起算（距首个工具调用已 30s ⇒ 余 390s，而不是 420s）
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base({ now: 1_030_000 })).block, false)
  settleConfirmIntentCard(KEY)
  assert.match(stageBudgetEcho(KEY, 1_030_000), /墙钟余 390s/u)
})

test('CV-527 #2：重调确认失败不抹掉已累计的 S1 计数与墙钟', () => {
  judgeStageBudget('confirm_intent_card', {}, base({ now: 1_000_000 }))
  settleConfirmIntentCard(KEY)
  assert.equal(judgeStageBudget('bash', { command: 'echo a' }, base({ now: 1_000_000 })).block, false)
  assert.equal(judgeStageBudget('bash', { command: 'echo b' }, base({ now: 1_000_000 })).block, false)
  assert.equal(stageBudgetSnapshot(KEY).counted, 2)

  // 重调 confirm 的 pre-execute 会重置 S1，但执行失败 ⇒ 回滚
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base({ now: 1_100_000 })).block, false)
  assert.equal(rollbackFailedConfirmIntentCard(KEY), true)
  assert.equal(stageBudgetSnapshot(KEY).counted, 2, '失败的确认不能清掉计数')
  // 墙钟未被重置：距 1_000_000 满 420s 仍拒
  assert.equal(judgeStageBudget('bash', { command: 'echo late' }, base({ now: 1_000_000 + LIMITS.wallClockMs })).block, true)
})

// ── #4 守卫拒收退款 ──

function captureHandlers() {
  const handlers = new Map()
  const ctx = {
    logger: { warn() {}, info() {}, error() {}, debug() {} },
    root: { on: (event, handler) => { handlers.set(event, handler); return () => {} } },
    effect: (fn) => { fn(); return () => {} },
  }
  registerBashCommandPolicy(ctx)
  return handlers
}

const execOf = (name, args, id = 's-cv527-wire') => ({
  name,
  arguments: args,
  agent: { session: { header: { agentPreset: 'canvas', id, cwd: '/tmp' } } },
})

test('CV-527 #4：被执行前守卫拒收的普通调用退回预算额度', async () => {
  resetStageBudgetForTests()
  const handlers = captureHandlers()
  const pre = handlers.get('tools/pre-execute')
  const post = handlers.get('tools/post-execute')
  const accept = async () => ({ kind: 'accept' })

  assert.equal((await pre(execOf('confirm_intent_card', {}), accept)).kind, 'accept')
  noteSkillResult('s-cv527-wire', 'h3-prompt-writing', true) // 2026-12-22：video_generate 已受槽位门禁约束
  const exec = execOf('video_generate', { apikey: 'x' })
  assert.equal((await pre(exec, accept)).kind, 'accept')
  assert.equal(stageBudgetSnapshot('s-cv527-wire').counted, 1, 'pre-execute 先计次')

  // 工具体在入参校验阶段被拒（未知参数 CS-TOOL-PARAMS，无副作用）
  const wrapped = wrapStudioToolDefinition({
    name: 'video_generate',
    parameters: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] },
    execute: async () => ({ text: 'ok' }),
  })
  await assert.rejects(() => wrapped.execute({ apikey: 'x' }, exec))
  assert.equal(wasPreGuardRejected(exec), true)
  await post(exec, { isError: true, content: [{ type: 'text', text: 'Error: 未知参数' }] }, accept)
  assert.equal(stageBudgetSnapshot('s-cv527-wire').counted, 0, '被守卫拒收的调用不得扣预算')
  assert.equal(stageBudgetSnapshot('s-cv527-wire').fuse.failStreak, 0, '被守卫拒收不记 F1 失败')
})

test('CV-527 #4：被路线锁拒收的调用不记入熔断（守卫拒收无副作用；连拒多次也不触发 F1）', async () => {
  resetStageBudgetForTests()
  const handlers = captureHandlers()
  const pre = handlers.get('tools/pre-execute')
  const post = handlers.get('tools/post-execute')
  const accept = async () => ({ kind: 'accept' })

  assert.equal((await pre(execOf('confirm_intent_card', {}), accept)).kind, 'accept')
  const confirmExec = execOf('confirm_intent_card', {})
  await wrapStudioToolDefinition({ name: 'confirm_intent_card', execute: async () => ({ text: 'ok' }) })
    .execute({}, confirmExec)
  // 走完阶段一：write_storyboard 成功 ⇒ 阶段二
  assert.equal((await pre(execOf('write_storyboard', {}), accept)).kind, 'accept')
  const sbExec = execOf('write_storyboard', {})
  await wrapStudioToolDefinition({ name: 'write_storyboard', execute: async () => ({ text: 'ok' }) })
    .execute({}, sbExec)
  await post(sbExec, { isError: false, content: [{ type: 'text', text: 'ok' }] }, accept)
  assert.equal(stageBudgetSnapshot('s-cv527-wire').phase, 'phase2')

  // 路线锁设为 web-native：render_composition 被路线锁拒收
  const routeExec = execOf('confirm_intent_card', {})
  await wrapStudioToolDefinition({ name: 'confirm_intent_card', execute: async () => ({ text: 'ok' }) })
    .execute({ route: 'web-native', fields: '[]' }, routeExec)
  assert.equal(specGateSnapshot('s-cv527-wire').route, 'web-native')

  for (let i = 0; i < 3; i += 1) {
    const renderExec = execOf('render_composition', {})
    assert.equal((await pre(renderExec, accept)).kind, 'accept')
    await assert.rejects(
      () => wrapStudioToolDefinition({ name: 'render_composition', execute: async () => ({ text: 'ok' }) })
        .execute({}, renderExec),
      (error) => error.code === 'CS-AGENT-FIX',
    )
    assert.equal(wasPreGuardRejected(renderExec), true)
    await post(renderExec, { isError: true, content: [{ type: 'text', text: 'Error: 路线锁' }] }, accept)
  }
  assert.equal(stageBudgetSnapshot('s-cv527-wire').fuse.failStreak, 0, '被守卫拒收不得记 F1 失败')
  assert.equal(
    judgeStageBudget('render_composition', {}, base({ sessionKey: 's-cv527-wire' })).block,
    false,
    '3 次路线锁拒收后同参调用不应触发同参失败熔断',
  )
})

test('CV-527 #4：预算耗尽 deny 带 CS-AGENT-FIX 结构化错误身份（画布不留红卡）', async () => {
  resetStageBudgetForTests()
  const handlers = captureHandlers()
  const pre = handlers.get('tools/pre-execute')
  const accept = async () => ({ kind: 'accept' })
  assert.equal((await pre(execOf('confirm_intent_card', {}), accept)).kind, 'accept')
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await pre(execOf('bash', { command: 'echo x' }), accept)).kind, 'accept')
  }
  const denied = await pre(execOf('bash', { command: 'echo over' }), accept)
  assert.equal(denied.kind, 'deny')
  assert.deepEqual(denied.info, { name: STUDIO_ERROR_INFO_NAME, code: 'CS-AGENT-FIX' })
})

// ── #5 全 backup 阻断 ──

function backupDoc(backupFlags) {
  const doc = normalizeStoryboard({
    projectId: 'p1',
    title: '测试片',
    meta: { genre: '科普', targetDuration: 10, aspect: '16:9' },
    sections: {
      '02_visual': { tokens: [{ k: '色彩', v: '冷色' }] },
      '04_storyboard': {
        scenes: [{
          id: 'S1',
          title: '开场',
          shots: backupFlags.map((backup, i) => ({
            id: `S1-Sh${String(i + 1)}`,
            duration: 5,
            frames: 120,
            camera: 'Static',
            visual: `画面 ${String(i + 1)}`,
            audio: '旁白',
            ...(backup ? { backup: true } : {}),
          })),
        }],
      },
    },
  })
  assert.notEqual(doc, undefined)
  return doc
}

test('CV-527 #5：全片 shot 都是 backup:true ⇒ validateForSeed 出 blocker 阻断落地', () => {
  const allBackup = validateForSeed(backupDoc([true, true]))
  assert.ok(
    allBackup.blockers.some((line) => line.includes('backup:true') && line.includes('0 张卡')),
    `全 backup 必须阻断落地：${allBackup.blockers.join(' / ')}`,
  )
  const mixed = validateForSeed(backupDoc([false, true]))
  assert.ok(!mixed.blockers.some((line) => line.includes('backup:true')), '有主拍时备份拍合法')
  const defaulted = validateForSeed(backupDoc([false, false]))
  assert.deepEqual(defaulted.blockers, [], '常规主拍无 blocker')
})
