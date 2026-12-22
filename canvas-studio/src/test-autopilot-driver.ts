/**
 * 测试编排专用「模拟用户」驱动器（2026-12-22 · 批次 E，取代已移除的 auto 执行模式）。
 *
 * 只被三个无人值守入口使用（`runEffectTests` / `runAutoTestScenario` /
 * `runExperiment6`），不进入生产 UI、不改任何门禁 —— 它模拟的就是「用户答卡片 /
 * 点确认落地 / 点确认关键帧」，所以测试验证的正是用户真实路径。
 *
 * 决策在纯模块 `src/test-autopilot.ts`（`nextAutoPilotAction`）；本模块只负责：
 * - `awaitTurnWithAutopilot`：等一轮 agent 回合结束时，并发每 3s 读一次 workflow，
 *   有挂起问题就代答（每个 pendingQuestion id 最多答 2 次，防死循环）；
 * - `finishTurnGates`：回合结束后收口门禁（最多 3 轮）：代点「确认落地」/「确认关键帧」，
 *   每次动作后等被唤醒的续跑回合结束。动作失败只记日志不抛 —— 检查点会如实红。
 *
 * 放在 `src/` 根（与 test-driver.ts 同一先例）：node:test 可直连 lib 产物做行为单测；
 * index.ts 只留依赖接线（它本身是 file-size-guard 棘轮白名单里的巨型单函数）。
 */
import type { StudioWorkflow } from './contracts/project.js'
import { nextAutoPilotAction } from './test-autopilot.js'
import type { TestDriver } from './test-driver.js'

/** 驱动器依赖（index.ts 注入真实实现；测试可注入桩）。 */
export interface AutoPilotRuntime {
  driver: Pick<TestDriver, 'waitAgentTurn'>
  workflowOf(projectId: string): Promise<StudioWorkflow>
  /** 提交点选答复（等价用户点选项 / 点「按卡片继续」）。 */
  answerQuestion(projectId: string, value: string): Promise<unknown>
  /** 确认关键帧（含唤醒续跑）。 */
  confirmKeyframes(projectId: string): Promise<unknown>
  /** 确认落地（含刷新画布与工作流 + 唤醒续跑）。 */
  landStoryboard(projectId: string): Promise<unknown>
  log?(message: string): void
  /** 轮询间隔（缺省 3000ms；测试可缩短）。 */
  pollMs?: number
}

/** 轮内轮询挂起问题的间隔（与 test-driver 的回合轮询同档）。 */
const DEFAULT_POLL_MS = 3000
/** 同一个挂起问题最多代答几次（防「答了不被消费」的死循环）。 */
const MAX_ANSWERS_PER_QUESTION = 2
/** 回合结束后收口门禁最多动作几轮（落地 → 关键帧确认 → 余量）。 */
const MAX_GATE_ROUNDS = 3

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

/**
 * 等一轮 agent 回合结束，同时在回合**卡在挂起问题**时以用户身份代答。
 *
 * 时序：`waitAgentTurn` 与轮询并发；回合结束（或超时抛错）后立即停止轮询，错误原样
 * 抛给调用方（超时 / 启动失败语义与直接 `waitAgentTurn` 完全一致）。
 */
export async function awaitTurnWithAutopilot(
  runtime: AutoPilotRuntime,
  sessionId: string,
  projectId: string,
  timeoutMs: number,
): Promise<void> {
  const pollMs = runtime.pollMs ?? DEFAULT_POLL_MS
  let stopped = false
  const answered = new Map<string, number>()
  const turn = runtime.driver.waitAgentTurn(sessionId, timeoutMs)
  const watcher = (async (): Promise<void> => {
    while (!stopped) {
      await sleep(pollMs)
      if (stopped) break
      try {
        const workflow = await runtime.workflowOf(projectId)
        const action = nextAutoPilotAction(workflow, 'during-turn')
        if (action.kind !== 'answer-intent' && action.kind !== 'answer-choice') continue
        const pending = workflow.pendingQuestion
        const key = pending?.id !== undefined && pending.id !== '' ? pending.id : `q:${pending?.question ?? ''}`
        const count = answered.get(key) ?? 0
        if (count >= MAX_ANSWERS_PER_QUESTION) {
          if (count === MAX_ANSWERS_PER_QUESTION) {
            answered.set(key, count + 1)
            runtime.log?.(`[autopilot] 挂起问题 ${key} 已代答 ${String(MAX_ANSWERS_PER_QUESTION)} 次仍未被消费，放弃等待`)
          }
          continue
        }
        answered.set(key, count + 1)
        await runtime.answerQuestion(projectId, action.value)
        runtime.log?.(`[autopilot] 已代答挂起问题 ${key}（${action.kind}）`)
      } catch (cause) {
        runtime.log?.(`[autopilot] 代答轮询失败：${messageOf(cause)}`)
      }
    }
  })()
  // 轮询循环在 stopped 置位后的下一个睡眠周期自行退出；不阻塞调用方（避免每回合白等 3s）。
  void watcher.catch(() => {})
  try {
    await turn
  } finally {
    stopped = true
  }
}

/**
 * 回合结束后的门禁收口（最多 3 轮）：
 * - `land-storyboard` → 代点「确认落地」（内部含刷新 + 唤醒续跑）；
 * - `confirm-keyframes` → 代点「确认关键帧」（含唤醒续跑）；
 * - 挂起问题（防御分支）→ 代答；
 * 每次动作后等被唤醒的续跑回合结束，再读一次 workflow 决定下一步；`none` 退出。
 *
 * 落地 / 确认失败（如阻断项未清零）只记日志并返回，不抛出 —— 让调用方继续跑检查点，
 * 失败会如实反映在检查点结果里，而不是把整条场景变成异常中断。
 */
export async function finishTurnGates(
  runtime: AutoPilotRuntime,
  sessionId: string,
  projectId: string,
  timeoutMs: number,
): Promise<void> {
  for (let round = 0; round < MAX_GATE_ROUNDS; round += 1) {
    let workflow: StudioWorkflow
    try {
      workflow = await runtime.workflowOf(projectId)
    } catch (cause) {
      runtime.log?.(`[autopilot] 读取工作流失败，跳过门禁收口：${messageOf(cause)}`)
      return
    }
    const action = nextAutoPilotAction(workflow, 'after-turn')
    if (action.kind === 'none') return
    try {
      if (action.kind === 'land-storyboard') {
        await runtime.landStoryboard(projectId)
        runtime.log?.('[autopilot] 已代点「确认落地」')
      } else if (action.kind === 'confirm-keyframes') {
        await runtime.confirmKeyframes(projectId)
        runtime.log?.('[autopilot] 已代点「确认关键帧」')
      } else {
        await runtime.answerQuestion(projectId, action.value)
        runtime.log?.(`[autopilot] 已代答挂起问题（${action.kind}）`)
      }
    } catch (cause) {
      runtime.log?.(`[autopilot] 门禁动作 ${action.kind} 未成功：${messageOf(cause)}`)
      return
    }
    try {
      await awaitTurnWithAutopilot(runtime, sessionId, projectId, timeoutMs)
    } catch (cause) {
      runtime.log?.(`[autopilot] 等待续跑回合结束失败：${messageOf(cause)}`)
      return
    }
  }
  runtime.log?.(`[autopilot] 门禁收口达到最大轮数（${String(MAX_GATE_ROUNDS)}），停止继续动作`)
}
