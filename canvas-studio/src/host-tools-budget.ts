/**
 * 阶段预算控制工具（`extend_stage_budget`）：用户明确要求继续时，由 agent 代为追加额度。
 *
 * 为什么单独成工具而不是复用 `ask_user_choice`：后者在 confirm 模式下会弹卡阻塞、
 * 等用户再点一次；用户已经用自然语言说过「继续搜索 / 继续读取」时再弹一次卡是多余的
 * 二次确认。本工具把「判断用户意图」交给 agent，把「授权证据」交给 Host 核对：
 * `userQuote` 必须逐字出现在上次加额之后的真人用户消息里（`noteRealUserMessage` 记录），
 * 对不上就拒收（CS-AGENT-FIX，对话流灰行），并提示改用 `ask_user_choice` 询问。
 *
 * 工具本身是控制类（`stage-budget.ts` 的 CONTROL_TOOLS）：永远放行、不计次；每阶段仍只
 * 追加一次 {@link STAGE_UNLOCK_BONUS} 次，与 `ask_user_choice` 通道共用同一次机会。
 * 成功后的工具行（B 档「追加额度」）与回执里的用户原话就是给用户的知情权记录。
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
        '按用户明确要求继续（如用户刚说“继续搜索”“继续读取”“再查一下”“接着做”）为本阶段追加 4 次额度（每阶段一次，与 ask_user_choice 通道共用机会）。'
        + '只在「阶段额度已打满」且「用户已明确表态要继续」时调用：`userQuote` 必须逐字引用用户消息里的原话（不要改写、翻译或编造），Host 会核对原话。'
        + '用户尚未表态时不要调用本工具，改用 `ask_user_choice` 向用户说明原因并询问是否继续。'
        + '调用成功后直接重试刚才被拦截的操作，不要再调用本工具。',
      parameters: {
        userQuote: {
          type: 'string' as const,
          required: true,
          description: '用户消息中明确要求继续的原话（逐字引用，例如“继续搜索”）',
        },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '追加结果说明' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { userQuote?: unknown }
        const quote = typeof a.userQuote === 'string' ? a.userQuote : ''
        const result = extendStageBudgetOnUserRequest(sessionKeyOf(exec), quote)
        if (!result.ok) throwError('CS-AGENT-FIX', { message: result.reason })
        return {
          text: `已按用户要求为本阶段（${result.stageName} · ${result.stage}）追加 ${String(result.bonus)} 次额度（当前上限 ${String(result.limit)} 次；依据用户原话：「${result.quote}」）。请立刻重试刚才被拦截的操作；本阶段不可再次追加，不要再调用本工具。`,
        }
      },
    }),
  ]
}
