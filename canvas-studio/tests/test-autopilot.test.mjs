/**
 * 测试编排「模拟用户」自动机（批次 E，2026-12-22）：取代已移除的 auto 执行模式。
 *
 * 三层断言：
 * 1. 纯决策 `nextAutoPilotAction`（lib/test-autopilot.js）：意图卡默认值 JSON、
 *    推荐项 / 首项选择、空 options 防御、after-turn 三态分派、无挂起不动作；
 * 2. 驱动器 `awaitTurnWithAutopilot` / `finishTurnGates`（lib/test-autopilot-driver.js）：
 *    轮内代答、同问题最多答 2 次、门禁收口顺序（落地 → 关键帧确认 → 退出）、
 *    门禁失败只记日志不抛；
 * 3. 接线守卫：三个无人值守入口（runEffectTests / runAutoTestScenario /
 *    runExperiment6）都走测试驱动，不再直接 waitAgentTurn / 不再建 auto 模式项目。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nextAutoPilotAction } from '../lib/test-autopilot.js'
import { awaitTurnWithAutopilot, finishTurnGates } from '../lib/test-autopilot-driver.js'

const here = dirname(fileURLToPath(import.meta.url))
const read = (rel) => readFileSync(join(here, '..', rel), 'utf8')
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

test('nextAutoPilotAction：意图卡（fields）→ answer-intent，value 是字段 key→value 的 JSON', () => {
  const workflow = {
    state: 'storyboarding',
    pendingQuestion: {
      id: 'q-intent',
      question: '核对意图',
      options: [],
      fields: [
        { key: 'genre', label: '体裁', value: '科普短片', source: 'inferred' },
        { key: 'duration', label: '时长', value: '15s', source: 'explicit' },
      ],
    },
  }
  const action = nextAutoPilotAction(workflow, 'during-turn')
  assert.equal(action.kind, 'answer-intent')
  assert.deepEqual(JSON.parse(action.value), { genre: '科普短片', duration: '15s' })
  // 回合结束后仍有挂起意图卡：同样优先代答，不先去做门禁动作
  assert.equal(nextAutoPilotAction(workflow, 'after-turn').kind, 'answer-intent')
})

test('nextAutoPilotAction：ask_user_choice → answer-choice，优先「推荐」项、否则首项', () => {
  const withRecommended = {
    state: 'storyboarding',
    pendingQuestion: { id: 'q1', question: '是否需要配音？', options: ['不需要', '需要（推荐）'] },
  }
  assert.deepEqual(nextAutoPilotAction(withRecommended, 'during-turn'), {
    kind: 'answer-choice',
    value: '需要（推荐）',
  })
  const withoutRecommended = {
    state: 'storyboarding',
    pendingQuestion: { id: 'q2', question: '时长？', options: ['15s', '30s'] },
  }
  assert.deepEqual(nextAutoPilotAction(withoutRecommended, 'during-turn'), {
    kind: 'answer-choice',
    value: '15s',
  })
})

test('nextAutoPilotAction：空 options 防御（不动作，避免提交空答案）', () => {
  const workflow = {
    state: 'storyboarding',
    pendingQuestion: { id: 'q-empty', question: '脏数据', options: [] },
  }
  assert.deepEqual(nextAutoPilotAction(workflow, 'during-turn'), { kind: 'none' })
  assert.deepEqual(nextAutoPilotAction(workflow, 'after-turn'), { kind: 'none' })
})

test('nextAutoPilotAction：after-turn 三态分派（storyboarding → 落地；keyframe_review → 确认关键帧；executing → 无动作）', () => {
  assert.deepEqual(nextAutoPilotAction({ state: 'storyboarding' }, 'after-turn'), { kind: 'land-storyboard' })
  assert.deepEqual(nextAutoPilotAction({ state: 'keyframe_review' }, 'after-turn'), { kind: 'confirm-keyframes' })
  assert.deepEqual(nextAutoPilotAction({ state: 'executing' }, 'after-turn'), { kind: 'none' })
})

test('nextAutoPilotAction：无挂起问题的 during-turn 不动作；pendingQuestion 为 null / undefined 同口径', () => {
  assert.deepEqual(nextAutoPilotAction({ state: 'storyboarding' }, 'during-turn'), { kind: 'none' })
  assert.deepEqual(nextAutoPilotAction({ state: 'storyboarding', pendingQuestion: null }, 'after-turn'), {
    kind: 'land-storyboard',
  })
  assert.deepEqual(nextAutoPilotAction({ state: 'executing', pendingQuestion: null }, 'during-turn'), { kind: 'none' })
})

test('awaitTurnWithAutopilot：回合卡在挂起问题时以用户身份代答一次', async () => {
  const answered = []
  const runtime = {
    driver: { waitAgentTurn: async () => { await sleep(30) } },
    workflowOf: async () => (answered.length === 0
      ? { state: 'storyboarding', pendingQuestion: { id: 'q1', question: '配音？', options: ['不需要', '需要（推荐）'] } }
      : { state: 'storyboarding' }),
    answerQuestion: async (_projectId, value) => { answered.push(value) },
    confirmKeyframes: async () => {},
    landStoryboard: async () => {},
    pollMs: 5,
  }
  await awaitTurnWithAutopilot(runtime, 's1', 'p1', 1000)
  assert.deepEqual(answered, ['需要（推荐）'])
})

test('awaitTurnWithAutopilot：同一个 pendingQuestion id 最多代答 2 次（防死循环）', async () => {
  let answerCalls = 0
  const logs = []
  const runtime = {
    driver: { waitAgentTurn: async () => { await sleep(50) } },
    // 永远返回同一个挂起问题（模拟「答了不被消费」的坏场景）
    workflowOf: async () => ({
      state: 'storyboarding',
      pendingQuestion: { id: 'q-stuck', question: '卡住的问题', options: ['A'] },
    }),
    answerQuestion: async () => { answerCalls += 1 },
    confirmKeyframes: async () => {},
    landStoryboard: async () => {},
    log: (message) => { logs.push(message) },
    pollMs: 5,
  }
  await awaitTurnWithAutopilot(runtime, 's1', 'p1', 1000)
  assert.equal(answerCalls, 2, '同一问题最多代答 2 次')
  assert.ok(logs.some((line) => line.includes('放弃等待')), '超过次数后应记录放弃日志')
})

test('finishTurnGates：落地 → 等续跑回合 → 确认关键帧 → 等续跑回合 → 无动作退出', async () => {
  let state = 'storyboarding'
  const calls = []
  const runtime = {
    driver: { waitAgentTurn: async () => { await sleep(10) } },
    workflowOf: async () => ({ state }),
    answerQuestion: async () => { throw new Error('不应代答') },
    confirmKeyframes: async () => { calls.push('confirm-keyframes'); state = 'executing' },
    landStoryboard: async () => { calls.push('land-storyboard'); state = 'keyframe_review' },
    pollMs: 5,
  }
  await finishTurnGates(runtime, 's1', 'p1', 1000)
  assert.deepEqual(calls, ['land-storyboard', 'confirm-keyframes'])
})

test('finishTurnGates：落地失败只记日志不抛出（检查点会如实红）', async () => {
  const calls = []
  const logs = []
  const runtime = {
    driver: { waitAgentTurn: async () => { throw new Error('不应等待续跑回合') } },
    workflowOf: async () => ({ state: 'storyboarding' }),
    answerQuestion: async () => {},
    confirmKeyframes: async () => {},
    landStoryboard: async () => { calls.push('land-storyboard'); throw new Error('故事板还有 2 项未补齐，不能落地') },
    log: (message) => { logs.push(message) },
    pollMs: 5,
  }
  await finishTurnGates(runtime, 's1', 'p1', 1000)
  assert.deepEqual(calls, ['land-storyboard'])
  assert.ok(logs.some((line) => line.includes('未成功')), '失败必须留日志')
})

test('finishTurnGates：executing 态直接返回（无动作、不等待）', async () => {
  let waited = false
  const runtime = {
    driver: { waitAgentTurn: async () => { waited = true } },
    workflowOf: async () => ({ state: 'executing' }),
    answerQuestion: async () => {},
    confirmKeyframes: async () => {},
    landStoryboard: async () => {},
    pollMs: 5,
  }
  await finishTurnGates(runtime, 's1', 'p1', 1000)
  assert.equal(waited, false)
})

test('接线守卫：三个无人值守入口都走测试驱动，不再直接 waitAgentTurn / 不再建 auto 模式项目', () => {
  const index = read('src/client/index.ts')
  assert.match(index, /awaitTurnWithAutopilot\(autopilotRuntime, sessionId, project\.id/u, 'runEffectTests / runAutoTestScenario 必须走测试驱动')
  assert.match(index, /finishTurnGates\(autopilotRuntime, sessionId, project\.id/u, '两个场景入口必须收口门禁')
  assert.ok(!index.includes('setWorkflowMode'), 'setWorkflowMode 已随执行模式删除，不得回潮')
  assert.ok(!index.includes('testDriver.waitAgentTurn'), '不得再直接 waitAgentTurn（会卡在意图卡 / 门禁）')
  assert.ok(!/createStudioProject\([^)]*['"]auto['"]/u.test(index), '不得再以 auto 模式建项目')

  const runner = read('src/client/experiment-runner.ts')
  assert.match(runner, /awaitTurnWithAutopilot\(deps\.autopilot, sessionId, project\.id/u)
  assert.match(runner, /finishTurnGates\(deps\.autopilot, sessionId, project\.id/u)
  assert.ok(!runner.includes('waitAgentTurn'), '6 跑执行器不得再直接 waitAgentTurn')
})
