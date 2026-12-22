/**
 * 会话效率优化（2026-10-26，见 docs/plans/session-efficiency-and-layout-optimization-20261026.md）
 * · OPT-1 + OPT-5：把「当前阶段（阶段一 · 故事板阶段 / 阶段二 · 落地后阶段）」与
 *   「项目记录（projects.json）绝对路径」注入 system prompt，让 agent 无需翻源码 /
 *   猜目录就能确定现在在哪个阶段、该做什么。
 *
 * 2026-12-22：执行模式（confirm / auto）已移除，本小节从「注入执行模式」改为
 * 「注入当前阶段」——阶段由 `workflow.state` 派生（storyboarding = 阶段一；
 * executing / keyframe_review = 阶段二），会话中期会变化（落地、关键帧提交 / 确认 /
 * 打回），且这些写路径不发事件 —— 所以 `routes.ts` 在状态变更后调用
 * `invalidateWorkflowStageCache()` 主动失效，provider 下一轮自愈刷新。
 *
 * 实现照抄 `plan-prompt.ts`：小节 text 是**同步** provider，而 registry.list() 是
 * 异步的 → 模块级 per-cwd 缓存桥接；`agent/created` 预热 + provider 内兜底自愈。
 *
 * 注意：文本中不得出现 `{{variable}}`——renderPrompt 对未知引用会直接抛错。
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ProjectRegistry } from './projects.js'
import { normalizeWorkflow } from './contracts/project.js'
import type { StudioWorkflowState } from './contracts/project.js'

/** system prompt 小节名（命名空间化防冲突；重名注册会抛错）。 */
export const WORKFLOW_STAGE_SECTION_NAME = 'canvas-studio:workflow-stage'

/**
 * 小节顺序。100–199 为工具使用指引带：150 skill 路由、151 项目预置、152 资产库、
 * 153 拍摄定稿纪律、154 激活集；本段取 **155**（阶段与路径是「怎么干活」的元信息，
 * 排在内容类小节之后即可）。
 */
export const WORKFLOW_STAGE_SECTION_ORDER = 155

/** cwd → 小节文本（cwd 不对应任何项目时不入表，与 plan-prompt 同口径）。 */
const cache = new Map<string, string>()

/** 从 assemble 上下文里取会话 cwd（agent 由 dispatch 注入，非 AssembleContext 声明字段）。 */
function agentCwdOf(context: unknown): string | undefined {
  const agent = (context as { agent?: { session?: { header?: { cwd?: string } } } }).agent
  return agent?.session?.header?.cwd
}

/**
 * 由工作流状态 + 项目记录路径生成小节正文。纯函数，可单测。
 * @returns 空串表示无项目绑定（调用方跳过注入）。
 */
export function workflowStageSectionText(state: StudioWorkflowState, projectsFilePath: string): string {
  const stageLine = state === 'storyboarding'
    ? '- 当前阶段：**阶段一 · 故事板阶段**（故事板尚未落地）——第一个动作是 `confirm_intent_card` 核对意图；随后按回执加载体裁壳与所需槽位 skill，再 `write_storyboard`（短稿可一笔九节，长稿分笔；收尾笔带 `awaitingLanding:true`）。写完 Host 会结束回合，**由用户在画布顶条「拍摄定稿」覆盖层点「确认落地」**才进入阶段二；落地前不要调用产线工具（会被门禁拒收），也不要假设能自动落地。阶段成果用 `write_note` 落便签；`ask_user_choice` 限量（≤3 问，只问只有用户能答的）。'
    : state === 'keyframe_review'
      ? '- 当前阶段：**阶段二 · 落地后阶段**（关键帧等待用户确认）——本回合应已结束；关键帧待确认期间不要调用任何产出工具（会被门禁拒收），等用户点「确认关键帧」或「打回重出」。'
      : '- 当前阶段：**阶段二 · 落地后阶段**（故事板已落地）——画布已可开工，直接按已落地故事板推进后续制作；不要要求用户再点「确认落地」。出过关键帧时用 `submit_keyframes_for_approval` 提交并等用户确认；其余阶段自主推进、不逐段确认；`qc_shot` 仅用户明确要求时调用。'
  return `## VideoBuddy 当前阶段（本会话绑定的项目）

${stageLine}
- 项目记录文件：${projectsFilePath}——项目清单、分组与工作流状态以该文件为事实源；需要查项目元信息时直接读它，不要在 ~/.videobuddy 下猜测路径。`
}

/** 项目目录 → 项目（与 plan-prompt.projectOf 同规则：精确匹配优先，取最长前缀）。 */
async function projectOf(registry: ProjectRegistry, cwd: string) {
  const projects = await registry.list()
  let match = null
  let bestLength = -1
  for (const project of projects) {
    if (cwd === project.dir || cwd.startsWith(project.dir + '/')) {
      if (project.dir.length > bestLength) {
        bestLength = project.dir.length
        match = project
      }
    }
  }
  return match
}

/**
 * 刷新某 cwd 的阶段缓存文本。读盘 / 解析失败按「无可注入」处理，不抛。
 * @returns 是否写入了有效文本。
 */
export async function refreshWorkflowStageCache(registry: ProjectRegistry, cwd: string | undefined): Promise<boolean> {
  if (cwd === undefined || cwd === '') return false
  try {
    const project = await projectOf(registry, cwd)
    if (project === null || project === undefined) {
      cache.delete(cwd)
      return false
    }
    // list() 已对存量记录做 normalizeWorkflow 降级（缺 workflow 字段 → storyboarding），
    // 这里再 normalize 一次属于防御性读取：语义与 host-tools 读 state 的口径一致。
    const state = normalizeWorkflow(project.workflow).state
    const text = workflowStageSectionText(state, registry.registryFile)
    cache.set(cwd, text)
    return true
  } catch {
    return false
  }
}

/** 读取缓存文本（未预热返回空串）。 */
export function cachedWorkflowStageSectionText(cwd: string | undefined): string {
  if (!cwd) return ''
  return cache.get(cwd) ?? ''
}

/**
 * 整表失效。workflow 状态在会话中期会变化（落地 / 关键帧提交·确认·打回 / 答复），
 * 这些写路径不发事件，routes.ts 在状态变更后调用本函数；下一次 assemble 时 provider
 * 兜底自愈刷新新值。
 */
export function invalidateWorkflowStageCache(): void {
  cache.clear()
}

/**
 * 注册阶段小节 + `agent/created` 缓存预热。
 * @returns 联合 disposer（同时移除小节与事件监听）。
 */
export function registerWorkflowStagePrompt(ctx: Pick<Context, 'systemPrompt' | 'on'>, registry: ProjectRegistry): () => void {
  const disposeSection = ctx.systemPrompt.section({
    name: WORKFLOW_STAGE_SECTION_NAME,
    order: WORKFLOW_STAGE_SECTION_ORDER,
    text: (context) => {
      const cwd = agentCwdOf(context)
      if (cwd === undefined) return ''
      if (!cache.has(cwd)) {
        // 兜底自愈：预热未覆盖（测试直连 / 事件错过 / 状态变更失效后首轮）时异步刷新。
        void refreshWorkflowStageCache(registry, cwd)
        return ''
      }
      return cache.get(cwd) ?? ''
    },
  })
  const disposeListener = ctx.on('agent/created', ({ agent }) => {
    void refreshWorkflowStageCache(registry, agent?.session?.header?.cwd)
    return undefined
  })
  return () => { disposeSection(); disposeListener() }
}
