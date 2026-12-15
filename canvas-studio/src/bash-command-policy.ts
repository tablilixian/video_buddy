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
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { PostToolDecision, ToolExecutionSuccess } from '@deepseek-ai/dsh-tools'

import { judgeBashCommand } from './bash-policy.js'
import { judgeSourceProbe } from './source-read-policy.js'
import { judgeWebNativeCd } from './workdir-cd-policy.js'
import { finishStoryboardStage, judgeStageBudget, recordStageToolResult } from './stage-budget.js'
import { shrinkToolResult } from './context-budget.js'
import { appendClockLine } from './tool-error-boundary.js'
import { bashAssemblyNote, isManualAssemblyCommand, readPipelineFacts } from './web-native/bypass-notes.js'
import { detectShotIdsInPath, detectTouchedShots, recheckTouchedShots } from './web-native/script-recheck.js'

export interface BashPolicyDeps {
  /**
   * 会话 cwd → 项目磁盘目录。解析不出 / 会话不在项目里 ⇒ 返回 undefined（表示不判）。
   * 不给这个依赖 = 不启用绕过提示（旧调用方零行为变化）。
   */
  readonly projectDirOf?: (cwd: string | undefined) => Promise<string | undefined>
}

/** 插件包根目录（lib/bash-command-policy.js → 包根）；用于拦住创作会话对实现源码的读取。 */
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 注册 CLI 拒收策略 + 源码禁读守卫 + 绕过提示（幂等：多个插件实例各注一份，判定本身无状态）。 */
export function registerBashCommandPolicy(ctx: Context, deps: BashPolicyDeps = {}): void {
  ctx.effect(
    () => ctx.root.on('tools/pre-execute', async (exec, next) => {
      // P0-1：创作会话禁止读插件源码 / 把 cwd 切进插件包根（真机 34 分钟全花在读 src）。
      const sourceVerdict = judgeSourceProbe(exec.name, exec.arguments, {
        creationSession: exec.agent?.session?.header?.agentPreset === 'canvas',
        pluginRoot: PLUGIN_ROOT,
      })
      if (sourceVerdict.block) {
        ctx.logger.warn(`[canvas-studio] 拒绝创作会话读取插件源码：${exec.name}`)
        return { kind: 'deny', reason: sourceVerdict.reason }
      }
      // P1-4：故事板阶段硬预算（意图卡后到首个 write_storyboard 之间：非分册工具 ≤3 次 / ≤180s）。
      const creationSession = exec.agent?.session?.header?.agentPreset === 'canvas'
      const budgetVerdict = judgeStageBudget(exec.name, exec.arguments, {
        creationSession,
        sessionKey: sessionIdOf(exec),
        now: Date.now(),
      })
      if (budgetVerdict.block) {
        ctx.logger.warn(`[canvas-studio] 阶段预算耗尽，拒收：${exec.name}`)
        return { kind: 'deny', reason: budgetVerdict.reason }
      }
      const workdirVerdict = judgeWebNativeCd(exec.name, exec.arguments, { creationSession })
      if (workdirVerdict.block) {
        ctx.logger.warn(`[canvas-studio] 拒绝 cd 进 web-native 子目录：${exec.name}`)
        return { kind: 'deny', reason: workdirVerdict.reason }
      }
      const verdict = judgeBashCommand(exec.name, exec.arguments)
      if (!verdict.block) return await next()
      ctx.logger.warn(`[canvas-studio] 拒绝执行上游 CLI：${exec.name}`)
      return { kind: 'deny', reason: verdict.reason }
    }),
    'canvas-studio: bash command policy',
  )
  // P2-1：超长工具结果瘦身（仅创作会话；读文档/命令类 12k 字符、业务回执 30k 字符）。
  // 上下文被分册 / bash 输出撑满会触发 40s compaction（session-88feed01 第 22 步），压缩后还会原地打转。
  ctx.effect(
    () => ctx.root.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
      const creationSession = exec.agent?.session?.header?.agentPreset === 'canvas'
      if (!creationSession) return await next()
      // P1-4 修正 + CV-524：交付只认成功。write_storyboard 成功 → 结束 S1（清预算并切
      // 活跃阶段）；其余交付物成功 / 失败（失败按 1 次非交付调用计）由 recordStageToolResult 处理。
      if (exec.name === 'write_storyboard' && (result as { isError?: boolean }).isError !== true) {
        finishStoryboardStage(sessionIdOf(exec))
      } else {
        recordStageToolResult(exec.name, (result as { isError?: boolean }).isError !== true, sessionIdOf(exec))
      }
      const shrunk = shrinkToolResult(exec.name, result.content)
      if (!shrunk.truncated) return await next()
      const decision = await next()
      // 别的后置策略已经改写过内容 / 值时就尊重它，避免把更权威的改写覆盖掉。
      if (decision.kind !== 'accept' || decision.content !== undefined || decision.value !== undefined) return decision
      ctx.logger.info(`[canvas-studio] 截断超长工具结果：${exec.name} ${shrunk.originalChars}→${shrunk.keptChars} 字符`)
      return { kind: 'accept', content: shrunk.content }
    }),
    'canvas-studio: context budget (tool result shrink)',
  )
  const projectDirOf = deps.projectDirOf
  if (projectDirOf === undefined) return
  ctx.effect(
    () => ctx.root.on('tools/execute', async (exec, next) => {
      const result = await next()
      // 失败的调用不追加：报错本身已经足够吸引注意；两条提示的前提都是「调用成功了」。
      if (result.isError) return result
      const command = commandOf(exec.arguments)
      const touched = isBashTool(exec.name)
        ? (command === undefined ? [] : detectTouchedShots(command))
        : isWriteTool(exec.name)
          ? detectShotIdsInPath(filePathOf(exec.arguments) ?? '', exec.agent?.session.header.cwd)
          : []
      const assembly = isBashTool(exec.name) && command !== undefined && isManualAssemblyCommand(command)
      if (touched.length === 0 && !assembly) return result

      let projectDir: string | undefined
      try {
        projectDir = await projectDirOf(exec.agent?.session.header.cwd)
      } catch {
        projectDir = undefined
      }
      if (projectDir === undefined) return result

      const notes: string[] = []
      // S4：手工拼片 / 混音的正路提示。
      if (assembly) {
        try {
          const note = bashAssemblyNote(readPipelineFacts(projectDir))
          if (note !== null) notes.push(note)
        } catch {
          // 提示是辅助设施：判不出来就不提。
        }
      }
      // N5：脚本改稿后自动复检（只提示、不拦截；指纹没变不重复贴）。
      if (touched.length > 0) {
        notes.push(...await recheckTouchedShots({ projectDir, shotIds: touched }))
      }
      if (notes.length === 0) return result
      let output = result as ToolExecutionSuccess
      for (const note of notes) output = appendClockLine(output, note)
      return output
    }),
    'canvas-studio: bash assembly & script recheck notes',
  )
}

/** 会话 id（`exec.agent.session.header.id`；取不到返回 undefined，交由预算兜底桶处理）。 */
function sessionIdOf(exec: unknown): string | undefined {
  const header = (exec as { agent?: { session?: { header?: { id?: unknown } } } } | null)?.agent?.session?.header
  const id = header?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

function commandOf(args: unknown): string | undefined {
  if (args === null || typeof args !== 'object') return undefined
  const command = (args as Record<string, unknown>)['command']
  return typeof command === 'string' && command.trim() !== '' ? command : undefined
}

/** `write` / `edit` 的文件路径参数（上游工具用 `file_path`，兼容两种写法）。 */
function filePathOf(args: unknown): string | undefined {
  if (args === null || typeof args !== 'object') return undefined
  const record = args as Record<string, unknown>
  for (const key of ['file_path', 'filePath', 'path']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return undefined
}

function isBashTool(name: string): boolean {
  return name === 'bash' || name === 'shell'
}

function isWriteTool(name: string): boolean {
  return name === 'write' || name === 'edit' || name === 'multi_edit'
}
