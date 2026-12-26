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
import { authorizeStageBudgetIfStuck, beginSkillLoadTiming, discardStageAttempt, finishSkillLoadTiming, judgeStageBudget, markStoryboardDelivered, recordToolOutcome, refundStageCharge, rollbackFailedConfirmIntentCard, settleConfirmIntentCard, stageBudgetEcho } from './stage-budget.js'
import { intentGenreOfArgs, type SkillGenre } from './intent-genre.js'
import { intentRouteOfArgs } from './spec-gate.js'
import { judgeSkillGate, noteIntentGenre, noteSkillResult, skillNameOfArgs } from './skill-gate.js'
import { shrinkToolResult } from './context-budget.js'
import { STUDIO_ERROR_INFO_NAME, appendClockLine, wasPreGuardRejected } from './tool-error-boundary.js'
import { bashAssemblyNote, isManualAssemblyCommand, readPipelineFacts } from './web-native/bypass-notes.js'
import { detectShotIdsInPath, detectTouchedShots, recheckTouchedShots } from './web-native/script-recheck.js'

export interface BashPolicyDeps {
  /**
   * 会话 cwd → 项目磁盘目录。解析不出 / 会话不在项目里 ⇒ 返回 undefined（表示不判）。
   * 不给这个依赖 = 不启用绕过提示（旧调用方零行为变化）。
   */
  readonly projectDirOf?: (cwd: string | undefined) => Promise<string | undefined>
  /**
   * 会话 cwd → 项目故事板是否已落地（`storyboard.json.landed !== null`）。
   *
   * 落地是阶段一→阶段二的唯一事实边界：已落地 ⇒ 阶段预算把 S1 视为已交付
   * （兜底落地后才开的会话 / 无成功 `write_storyboard` 的路径）。不给 = 按未落地处理。
   */
  readonly storyboardLandedOf?: (cwd: string | undefined) => Promise<boolean>
  /**
   * 会话 cwd → 故事板 `meta.genre` 归一后的体裁（D4 持久事实源回退）。
   *
   * `write_storyboard` 的体裁壳门禁优先读会话内存表（`noteIntentGenre`），未命中时
   * 回退读它（重载 / 重启后内存表丢失不让门禁 fail-open）。不给 = 不做回退。
   */
  readonly storyboardGenreOf?: (cwd: string | undefined) => Promise<SkillGenre | undefined>
  /**
   * 会话 cwd + 工具名 + 入参 → F3 同目标计数的**内容令牌**（W3 强化 P1-1）。
   *
   * 目前只有 `web_render_shot` 用它：令牌 = 该镜源内容（HTML / data.json / tokens.css /
   * assets）摘要 ⇒ 改稿后重新计次、同内容照旧熔断。解析不出 / 读盘失败返回 undefined
   * （fail open：回落到无令牌的旧目标键）。
   */
  readonly targetTokenOf?: (cwd: string | undefined, name: string, args: unknown) => Promise<string | undefined>
}

/** 插件包根目录（lib/bash-command-policy.js → 包根）；用于拦住创作会话对实现源码的读取。 */
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * CV-527：守卫拒收的结构化错误身份。带 `CS-AGENT-FIX`（agent-only）⇒ 画布失败占位
 * 直接撤掉，不再留「生成失败 · 点击重试」红卡（守卫拒绝没有可重试的产物，重试也不会变）。
 */
const AGENT_DENY_INFO = { name: STUDIO_ERROR_INFO_NAME, code: 'CS-AGENT-FIX' } as const

/** 注册 CLI 拒收策略 + 源码禁读守卫 + 绕过提示（幂等：多个插件实例各注一份，判定本身无状态）。 */
export function registerBashCommandPolicy(ctx: Context, deps: BashPolicyDeps = {}): void {
  ctx.effect(
    () => ctx.root.on('tools/pre-execute', async (exec, next) => {
      const creationSession = exec.agent?.session?.header?.agentPreset === 'canvas'
      // P0-1：创作会话禁止读插件源码 / 把 cwd 切进插件包根（真机 34 分钟全花在读 src）。
      const sourceVerdict = judgeSourceProbe(exec.name, exec.arguments, {
        creationSession,
        pluginRoot: PLUGIN_ROOT,
      })
      if (sourceVerdict.block) {
        ctx.logger.warn(`[canvas-studio] 拒绝创作会话读取插件源码：${exec.name}`)
        return { kind: 'deny', reason: sourceVerdict.reason, info: AGENT_DENY_INFO }
      }
      const workdirVerdict = judgeWebNativeCd(exec.name, exec.arguments, { creationSession })
      if (workdirVerdict.block) {
        ctx.logger.warn(`[canvas-studio] 拒绝 cd 进 web-native 子目录：${exec.name}`)
        return { kind: 'deny', reason: workdirVerdict.reason, info: AGENT_DENY_INFO }
      }
      const verdict = judgeBashCommand(exec.name, exec.arguments)
      if (verdict.block) {
        ctx.logger.warn(`[canvas-studio] 拒绝执行上游 CLI：${exec.name}`)
        return { kind: 'deny', reason: verdict.reason, info: AGENT_DENY_INFO }
      }
      // 2026-12-22：skill 加载门禁（体裁壳 + 能力槽位）。放在预算之前：被门禁拒掉的调用
      // 不应扣阶段预算，也不该走到任何计费。只拦「没尝试加载」，加载失败一次即放行。
      const skillSessionKey = sessionIdOf(exec)
      // D4：`write_storyboard` 体裁壳门禁在会话内存表未命中时回退读 `storyboard.meta.genre`。
      let fallbackGenre: SkillGenre | undefined
      if (creationSession && exec.name === 'write_storyboard' && deps.storyboardGenreOf !== undefined) {
        try {
          fallbackGenre = await deps.storyboardGenreOf(exec.agent?.session?.header?.cwd)
        } catch {
          fallbackGenre = undefined
        }
      }
      const skillVerdict = judgeSkillGate(exec.name, exec.arguments, {
        creationSession,
        sessionKey: skillSessionKey,
        ...(fallbackGenre === undefined ? {} : { fallbackGenre }),
      })
      if (skillVerdict.block) {
        ctx.logger.warn(`[canvas-studio] skill 未加载，拒收：${exec.name}`)
        return { kind: 'deny', reason: skillVerdict.reason, info: AGENT_DENY_INFO }
      }
      if (creationSession && exec.name === 'skill') beginSkillLoadTiming(skillSessionKey)
      // P1-4 / CV-524：阶段预算（五阶段）判定放在**最后** —— 被前面守卫拒掉的调用（源码禁读 /
      // cd 守卫 / 上游 CLI 策略）不能扣预算额度：CV-525 真机会话里一次被 cd 守卫拒掉的 bash
      // 扣掉了 S2 最后一次额度，紧接着真正需要的 ffmpeg 抽帧验证被拒。
      // 落地状态（阶段一边界）一并传进去：已落地 ⇒ S1 视为已交付（不落回 S1 闸）。
      const landed = creationSession && deps.storyboardLandedOf !== undefined
        ? await deps.storyboardLandedOf(exec.agent?.session?.header?.cwd)
        : undefined
      // W3 强化 P1-1 + W5 P0-4：昂贵渲染/拼片按「目标 + 内容摘要」计次 —— 改稿即新目标
      // （重新计次），同内容反复渲/拼仍熔断。解析不出 / 读盘失败 fail open（不传令牌）。
      let targetToken: string | undefined
      if (creationSession && (exec.name === 'web_render_shot' || exec.name === 'web_render_timeline')
        && deps.targetTokenOf !== undefined) {
        try {
          targetToken = await deps.targetTokenOf(exec.agent?.session?.header?.cwd, exec.name, exec.arguments)
        } catch {
          targetToken = undefined
        }
      }
      const budgetVerdict = judgeStageBudget(exec.name, exec.arguments, {
        creationSession,
        sessionKey: sessionIdOf(exec),
        now: Date.now(),
        ...(landed === undefined ? {} : { landed }),
        ...(targetToken === undefined ? {} : { targetToken }),
      })
      if (budgetVerdict.block) {
        ctx.logger.warn(`[canvas-studio] 阶段预算耗尽，拒收：${exec.name}`)
        return { kind: 'deny', reason: budgetVerdict.reason, info: AGENT_DENY_INFO }
      }
      return await next()
    }),
    'canvas-studio: bash command policy',
  )
  // P2-1：超长工具结果瘦身（仅创作会话；读文档/命令类 12k 字符、业务回执 30k 字符）。
  // 上下文被分册 / bash 输出撑满会触发 40s compaction（session-88feed01 第 22 步），压缩后还会原地打转。
  ctx.effect(
    () => ctx.root.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
      const creationSession = exec.agent?.session?.header?.agentPreset === 'canvas'
      if (!creationSession) return await next()
      // P1-4 修正 + CV-524：交付只认成功。write_storyboard 成功 → 切到阶段二；
      // 被守卫拒收的调用退回阶段一额度且不进入熔断记账；其余结果记熔断计数。
      const sessionKey = sessionIdOf(exec)
      const isError = (result as { isError?: boolean }).isError === true
      let unlockNote: string | null = null
      // 2026-12-22：skill 加载结果记账（成功 / 失败都记，门禁据此判定；失败一次即降级放行）
      // + 加载耗时从 S1 墙钟扣除。
      if (exec.name === 'skill') {
        finishSkillLoadTiming(sessionKey)
        const skillName = skillNameOfArgs(exec.arguments)
        if (skillName !== undefined) noteSkillResult(sessionKey, skillName, !isError)
      }
      // CV-527：confirm_intent_card 失败 ⇒ 回滚 pre-execute 对 S1 的改动（首次确认失败后
      // 重试不得被当成「重调确认」重置墙钟与计数）；成功则丢弃回滚快照。
      if (exec.name === 'confirm_intent_card') {
        if (isError) rollbackFailedConfirmIntentCard(sessionKey)
        else {
          settleConfirmIntentCard(sessionKey)
          noteIntentGenre(sessionKey, intentGenreOfArgs(exec.arguments), intentRouteOfArgs(exec.arguments))
        }
      }
      if (isError && wasPreGuardRejected(exec)) {
        // CV-527：被参数 / 路线锁 / 计费等执行前守卫拒收的调用没有副作用，不扣阶段一额度，
        // 也不进入熔断记账（清掉 pre-execute 留下的尝试标记）。
        refundStageCharge(exec.name, sessionKey)
        discardStageAttempt(exec.name, sessionKey)
      } else {
        const ok = !isError
        // F4（2026-12-24）：失败带错误码，入参类错误不计入「同工具连续失败」熔断。
        const failureCode = isError
          ? (result as { error?: { info?: { code?: string } } }).error?.info?.code
          : undefined
        recordToolOutcome(exec.name, exec.arguments, ok, sessionKey, failureCode)
        // 阶段一 → 阶段二的唯一切点：write_storyboard **成功**（失败不切）。
        if (exec.name === 'write_storyboard' && ok) markStoryboardDelivered(sessionKey)
        // 2026-12-23：ask_user_choice 答复只在阶段一「确实打满」时才放开本会话阶段一预算，
        // 普通提问不产生授权副作用。
        if (exec.name === 'ask_user_choice' && ok && authorizeStageBudgetIfStuck(sessionKey)) {
          unlockNote = '· 已按用户答复放开本会话阶段一预算（次数与墙钟不再拦截；同参失败与同目标重复仍熔断）。'
        }
      }
      // 阶段一未授权时回执尾部回显余额与墙钟；阶段二无配额（返回 null，不追加行）。
      const echo = stageBudgetEcho(sessionKey)
      const extraLines = [unlockNote, echo].filter((line): line is string => line !== null && line !== '')
      const baseContent = extraLines.length === 0
        ? result.content
        : [...result.content, ...extraLines.map((text) => ({ type: 'text' as const, text }))]
      const shrunk = shrinkToolResult(exec.name, baseContent)
      const decision = await next()
      // 别的后置策略已经改写过内容 / 值时就尊重它，避免把更权威的改写覆盖掉。
      if (decision.kind !== 'accept' || decision.content !== undefined || decision.value !== undefined) return decision
      if (!shrunk.truncated && extraLines.length === 0) return decision
      if (shrunk.truncated) {
        ctx.logger.info(`[canvas-studio] 截断超长工具结果：${exec.name} ${shrunk.originalChars}→${shrunk.keptChars} 字符`)
      }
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
