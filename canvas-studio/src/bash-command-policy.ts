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
 * 「没有 scope 标签」或「agent scope 的祖先」的监听器，而插件 ctx 的 scope 与 agent
 * scope **平级** ⇒ `ctx.on` 注册的监听器永远不会被调用（那条注释里有实测记录）。
 */
import type { Context } from '@deepseek-ai/cordis'

import { judgeBashCommand } from './bash-policy.js'

/** 注册 CLI 拒收策略（幂等：多个插件实例各注一份，判定本身无状态）。 */
export function registerBashCommandPolicy(ctx: Context): void {
  ctx.effect(
    () => ctx.root.on('tools/pre-execute', async (exec, next) => {
      const verdict = judgeBashCommand(exec.name, exec.arguments)
      if (!verdict.block) return await next()
      ctx.logger.warn(`[canvas-studio] 拒绝执行上游 CLI：${exec.name}`)
      return { kind: 'deny', reason: verdict.reason }
    }),
    'canvas-studio: bash command policy',
  )
}
