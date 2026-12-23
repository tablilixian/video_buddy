/**
 * 阶段预算控制工具（`extend_stage_budget`）：用户明确要求继续 / 放开时，由 agent 代为授权。
 *
 * 为什么单独成工具而不是复用 `ask_user_choice`：用户已用自然语言说过「继续搜索」
 * 「额度管够」「放开预算」时再弹卡是多余的二次确认。本工具把「判断用户意图」交给
 * agent，把「授权证据」交给 Host 核对：`userQuote` 必须逐字出现在真人用户消息里
 * （`noteRealUserMessage` 记录），对不上就拒收（CS-AGENT-FIX，对话流灰行），并提示
 * 改用 `ask_user_choice` 询问。
 *
 * 工具本身是控制类（`stage-budget-policy.ts` 的 `tools.control`）：永远放行、不计次。
 * 核对通过后 `authorized = true`（本会话余下）：跳过阶段一全部配额与墙钟、停用 F2；
 * 同参失败与同目标重复生成两条熔断仍生效。不要求「已打满」才允许预付授权；
 * 已授权后重复调用返回成功提示（不改判拒收）。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { throwError } from './error-system.js'
import { extendStageBudgetOnUserRequest } from './stage-budget.js'
import { sessionKeyOf } from './tool-error-boundary.js'
import { renderTextResult } from './tool-result-text.js'

/** 预算控制工具组。 */
export function defineBudgetTools(): ReturnType<typeof defineTool>[] {
  return [
    defineTool({
      name: 'extend_stage_budget',
      description:
        '用户明确要求继续或放开预算时调用（如用户刚说“继续搜索”“继续读取”“额度管够”“按你的设计做完”）：'
        + '把用户最近消息里的原话逐字填进 `userQuote`（不要改写、翻译或编造），Host 核对通过后放开本会话余下的阶段一硬预算'
        + '（不再按调用次数、分册、联网与墙钟拦截；同参失败与同目标重复生成的熔断仍生效）。'
        + '阶段二本无次数配额，无需为本工具调用；尚未进入创作流程或用户尚未表态时会拒收，此时请用 `ask_user_choice` 询问用户。'
        + '调用成功后直接继续刚才的操作，不要再次调用本工具。',
      parameters: {
        userQuote: {
          type: 'string' as const,
          required: true,
          description: '用户消息中明确要求继续或放开预算的原话（逐字引用，例如“继续搜索”“额度管够”）',
        },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '放开结果说明' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { userQuote?: unknown }
        const quote = typeof a.userQuote === 'string' ? a.userQuote : ''
        const result = extendStageBudgetOnUserRequest(sessionKeyOf(exec), quote)
        if (!result.ok) throwError('CS-AGENT-FIX', { message: result.reason })
        if (result.alreadyAuthorized) {
          return { text: '本会话阶段预算已经放开，无需再次调用；直接继续执行即可（同参失败与同目标重复生成的熔断仍生效）。' }
        }
        return {
          text: `已按用户要求放开本会话余下的阶段一预算（依据用户原话：「${result.quote}」）。`
            + '请直接继续刚才的操作；无需再调用本工具。阶段二本无次数配额，仅保留同参失败、无进展空转、同目标重复生成三条熔断。',
        }
      },
    }),
  ]
}
