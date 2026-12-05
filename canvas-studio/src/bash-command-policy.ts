/**
 * `tools/pre-execute` 的接线（CV-500 · B5-4）。
 *
 * 判定逻辑在 `bash-policy.ts`（纯函数、可单测）；这里只负责挂到框架的派发水上。
 *
 * ## 为什么必须是 `pre-execute` 而不是 `execute`
 *
 * `execute` 是**环绕**（`await next()` 已经在跑命令了）。在那里拦，命令已经执行完、
 * 下载与外发都已经发生 —— 那是「事后谴责」，不是守卫。`pre-execute` 返回
 * `{ kind: 'deny', reason }` 时框架**根本不派发**，这才是「不执行」的代码事实。
 *
 * ## 为什么挂在 root
 *
 * 与 `registerStudioToolErrorBoundary` 同一个理由：`dsh-scope` 的派发只把事件送给
 * 「没有 scope 标签」或 agent scope 的**祖先**的监听器，而插件 ctx 的 scope 与 agent
 * scope **平级** ⇒ `ctx.on` 注册的监听器永远不会被调用（那条注释里有实测记录）。
 *
 * ## 第二道：绕过成片管线的回执提示（CV-502 · S4，只提示不拦截）
 *
 * 「拒绝执行」管的是不许跑的命令；「手工拼片 / 混音」是**允许跑但走错了路**，所以它挂在
 * `tools/execute`（环绕）—— 命令照跑，成功返回后在回执尾部补一行正路。判定在
 * `web-native/bypass-notes.ts`。只有调用方给了 `projectDirOf` 才启用（不给 = 零行为变化）。
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecutionSuccess } from '@deepseek-ai/dsh-tools'

import { judgeBashCommand } from './bash-policy.js'
import { appendClockLine } from './tool-error-boundary.js'
import { bashAssemblyNote, isManualAssemblyCommand, readPipelineFacts } from './web-native/bypass-notes.js'

export interface BashPolicyDeps {
  /**
   * 会话 cwd → 项目磁盘目录。解析不出 / 会话不在项目里 ⇒ 返回 undefined（表示不判）。
   * 不给这个依赖 = 不启用绕过提示（旧调用方零行为变化）。
   */
  readonly projectDirOf?: (cwd: string | undefined) => Promise<string | undefined>
}

/** 注册 CLI 拒收策略 + 绕过提示（幂等：多个插件实例各注一份，判定本身无状态）。 */
export function registerBashCommandPolicy(ctx: Context, deps: BashPolicyDeps = {}): void {
  ctx.effect(
    () => ctx.root.on('tools/pre-execute', async (exec, next) => {
      const verdict = judgeBashCommand(exec.name, exec.arguments)
      if (!verdict.block) return await next()
      ctx.logger.warn(`[canvas-studio] 拒绝执行上游 CLI：${exec.name}`)
      return { kind: 'deny', reason: verdict.reason }
    }),
    'canvas-studio: bash command policy',
  )
  const projectDirOf = deps.projectDirOf
  if (projectDirOf === undefined) return
  ctx.effect(
    () => ctx.root.on('tools/execute', async (exec, next) => {
      const result = await next()
      // 失败的调用不追加：报错本身已经足够吸引注意；这条提示的前提是「命令跑成了、产物落了」。
      if (result.isError || !isBashCall(exec.name, exec.arguments)) return result
      let projectDir: string | undefined
      try {
        projectDir = await projectDirOf(exec.agent?.session.header.cwd)
      } catch {
        projectDir = undefined
      }
      if (projectDir === undefined) return result
      // 提示是辅助设施：判不出来就不提，绝不让工具本身的成功结果陪葬。
      let note: string | null
      try {
        note = bashAssemblyNote(readPipelineFacts(projectDir))
      } catch {
        note = null
      }
      return note === null ? result : appendClockLine(result as ToolExecutionSuccess, note)
    }),
    'canvas-studio: bash assembly note',
  )
}

function isBashCall(name: string, args: unknown): boolean {
  if (name !== 'bash' && name !== 'shell') return false
  const command = args !== null && typeof args === 'object' ? (args as Record<string, unknown>)['command'] : undefined
  return typeof command === 'string' && command.trim() !== '' && isManualAssemblyCommand(command)
}
