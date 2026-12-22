/**
 * 测试编排专用「模拟用户」自动机（2026-12-22 · 批次 E，取代已移除的 auto 执行模式）。
 *
 * 背景：`runAutoTestScenario`（REQ-021）、`runEffectTests`、`runExperiment6` 三个无人值守
 * 入口原本以 auto 建项目，依赖 auto 的三个行为：意图卡不阻塞、提问自动应答、故事板自动
 * 落地 + 关键帧自动放行。执行模式移除后，生产路径不再有自动应答；测试需要的是「模拟
 * 用户点了按钮」，而不是产品里再开一条捷径 —— 门禁对测试同样真实（未落地仍拦产线工具）。
 *
 * 本模块只做**决策**（纯函数，无 IO）：看当前 workflow 快照，决定测试驱动下一步该替用户
 * 点什么。真正发请求、等回合的逻辑在 `src/client/test-autopilot-driver.ts`，只被三个测试
 * 入口调用，不进入生产 UI。
 *
 * 规则：
 * - 有挂起问题 `pendingQuestion` 时（轮内轮后都算）：
 *   - 带 `fields`（意图卡）→ `answer-intent`，value = 字段 key→value 的 JSON 对象
 *     （等价于用户在卡片上点「按卡片继续」）；
 *   - 否则（`ask_user_choice`）→ `answer-choice`，value = `recommendedOptionOf(options)`
 *     （与超时兜底同源：带「推荐」优先、否则首项）；options 为空 → `none`（不动作）。
 * - `after-turn` 且无挂起问题：`keyframe_review` → `confirm-keyframes`；
 *   `storyboarding` → `land-storyboard`（阶段一收尾笔停手后由测试驱动代点「确认落地」）；
 *   其余（`executing`）→ `none`。
 * - `during-turn` 且无挂起问题 → `none`（回合还在跑，不抢动作）。
 */
import type { StudioWorkflow } from './contracts/project.js'
import { recommendedOptionOf } from './recommended-option.js'

export type AutoPilotAction =
  | { kind: 'answer-intent'; value: string }
  | { kind: 'answer-choice'; value: string }
  | { kind: 'land-storyboard' }
  | { kind: 'confirm-keyframes' }
  | { kind: 'none' }

/**
 * @param workflow 当前工作流快照（`getStudioWorkflow` / 轮询读到的持久化态）
 * @param phase `during-turn` = 轮询回合是否卡在提问；`after-turn` = 回合结束后收口门禁
 */
export function nextAutoPilotAction(
  workflow: StudioWorkflow,
  phase: 'during-turn' | 'after-turn',
): AutoPilotAction {
  const pending = workflow.pendingQuestion
  if (pending !== null && pending !== undefined) {
    const fields = pending.fields
    if (Array.isArray(fields) && fields.length > 0) {
      const answers: Record<string, string> = {}
      for (const field of fields) answers[field.key] = field.value
      return { kind: 'answer-intent', value: JSON.stringify(answers) }
    }
    const options = pending.options ?? []
    if (options.length === 0) return { kind: 'none' }
    return { kind: 'answer-choice', value: recommendedOptionOf(options) ?? options[0]! }
  }
  if (phase !== 'after-turn') return { kind: 'none' }
  if (workflow.state === 'keyframe_review') return { kind: 'confirm-keyframes' }
  if (workflow.state === 'storyboarding') return { kind: 'land-storyboard' }
  return { kind: 'none' }
}
