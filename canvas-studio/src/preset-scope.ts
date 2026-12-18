/**
 * CV-532：借一个**会话 preset 的 scope key**，让宿主侧读到与模型同一层的技能目录。
 *
 * ## 为什么需要它
 *
 * 用户技能（`<DSH_HOME>/skills` 下的导入包）是由 `skill-filesystem` provider
 * 扫出来的，而这个 provider **只挂在会话 preset 的 scope 层**里（桌面层的
 * `preset-canvas`；0.2.1 起宿主层的同名行已被禁用）。
 *
 * 上游 `ctx.skills.snapshot({ cwd })` **不传 scope 时只读全局层**
 * （`packages/skill/skill/src/index.ts`：`scope` 省略 = global layer alone），
 * 于是：磁盘上有这条技能（广场卡片出现），但快照里查无此名 → 角标判
 * 「未进入模型列表」。而模型在会话里读的是**含 preset 层的 scope 链**，
 * 所以技能其实一直是可用的 —— 这是一个**状态判定读错层**的误报，不是技能没生效。
 *
 * ## 本模块的职责边界
 *
 * 只做一件事：借一个 preset 的 scope key，并保证**一定归还**（上游的
 * `acquireScope` 返回的是租约，`users++` 必须配对 `users--`）。
 * 拿不到就返回 `null` —— 调用方退回到「无 scope」的旧行为，绝不因此报错。
 *
 * 窄接口（不引上游类型的服务面）：`@deepseek-ai/dsh-agent-preset-registry`
 * 不在本包依赖里，写死它的类型会制造一条编译期依赖；这里只声明用到的两个方法，
 * 与 `user-skills.ts` 里 `SkillCatalogReader` 的窄接口写法同一口径。
 *
 * ## ⚠️ 为什么读服务必须用 `ctx.get('agentPresets')`，不能写 `ctx.agentPresets`
 *
 * Cordis 的服务属性读取**不是**「取不到就返回 undefined」，而是**抛错**：
 * 插件没在 `inject` 里声明过的服务，直接读 `ctx.agentPresets` 会抛
 * `cannot get property "agentPresets" without inject`
 * （上游 `vendor/cordis/src/reflect.ts` 的 proxy get 陷阱）。画布插件的 `inject`
 * 是 `['webServer','tools','skills','settings','systemPrompt']` —— 不含它，
 * 于是这条读取在真机上恒抛错，技能列表接口 500，用户技能整片消失
 * （2026-12-18 真机事故：本模块的第一版就是这么写的）。
 *
 * 上游给**可选服务**的钦定读法是 `ctx.get(name)`（走全局 isolate-keyed store，
 * 不要求 inject）：见上游事故复盘 0001「根因 #2」的修复；上游自己的
 * `agent-preset-registry/src/index.ts` 也写 `parent.get('agentPresets')`。
 *
 * 为什么不干脆把 `agentPresets` 加进插件的 `inject`？因为 `inject` 的语义是
 * **等这个服务到位才激活插件**：宿主一旦不提供它（老运行时、非桌面宿主、
 * registry 被禁用），canvas-studio 会整个不激活 —— 代价远大于「角标少一层
 * 精度」，而且等于把一个可选依赖变成硬依赖。
 */
import type { ScopeKey } from '@deepseek-ai/dsh-scope'

/** 上游 `agentPresets` 服务用到的最小面（其余成员一律不碰）。 */
interface AgentPresetsNarrow {
  acquireScope(id?: string): Promise<{ readonly key: ScopeKey }>
}

/** Cordis 上下文的最小读面：`ctx.get(name)` 是上游钦定的**可选服务**读法。 */
interface ServiceLookup {
  get(name: string): unknown
}

/** 借到的 scope 租约。 */
export interface PresetScopeLease {
  /** preset 的 scope key：传给 `ctx.skills.snapshot({ scope })` 即选中该层链。 */
  readonly key: ScopeKey
  /** 归还租约（幂等）。 */
  release(): Promise<void>
}

/**
 * `Symbol.asyncDispose` 的**运行时**取法。
 *
 * 上游的租约用 `Symbol.asyncDispose` 释放，但本包的 `lib` 是 ES2024 —— 该符号
 * 的**类型**不在 `lib.es2024` 里（直接写 `Symbol.asyncDispose` 过不了 typecheck），
 * 所以这里从运行时取（Node 20+ 都有），类型按 `symbol` 收窄。
 */
const ASYNC_DISPOSE = Reflect.get(Symbol, 'asyncDispose') as symbol | undefined

/** 归还上游租约：取 `[Symbol.asyncDispose]()` 调用它；取不到就静默跳过。 */
async function releaseUpstreamLease(lease: unknown): Promise<void> {
  if (ASYNC_DISPOSE === undefined) return
  const dispose = (lease as Record<symbol, unknown>)[ASYNC_DISPOSE]
  if (typeof dispose !== 'function') return
  await (dispose as () => Promise<void>).call(lease)
}

/**
 * 从插件上下文里取 `agentPresets` 服务。
 *
 * **全程不抛错**：读不到 / 不是服务 / 读的过程中抛错，一律当「没有这个服务」。
 * 这个函数是「借 scope」这条链路上唯一的外部依赖入口，它抛错就等于把
 * 技能列表接口打成 500 —— 那正是 2026-12-18 真机事故的形态。
 *
 * @param ctx - 插件的 Cordis 上下文。
 * @returns 服务实例；拿不到返回 `undefined`。
 */
function readAgentPresets(ctx: unknown): AgentPresetsNarrow | undefined {
  if (ctx === null || typeof ctx !== 'object') return undefined
  const lookup = ctx as Partial<ServiceLookup>
  if (typeof lookup.get !== 'function') return undefined
  let service: unknown
  try {
    service = lookup.get('agentPresets')
  } catch {
    return undefined
  }
  if (service === null || typeof service !== 'object') return undefined
  const presets = service as Partial<AgentPresetsNarrow>
  return typeof presets.acquireScope === 'function' ? (presets as AgentPresetsNarrow) : undefined
}

/**
 * 借一个 preset 的 scope。
 *
 * **本函数不抛错**：任何一步失败都退化成「借不到」，由调用方按旧行为继续。
 *
 * @param ctx - 插件的 Cordis 上下文。
 * @param ids - 依次尝试的 preset id；都不行则再试宿主默认 preset。
 * @returns 租约；拿不到返回 `null`（调用方按旧行为继续）。
 */
export async function acquirePresetScope(ctx: unknown, ids: readonly string[] = ['canvas']): Promise<PresetScopeLease | null> {
  const presets = readAgentPresets(ctx)
  if (presets === undefined) return null
  for (const id of [...ids, undefined]) {
    try {
      const lease = await presets.acquireScope(id)
      let released = false
      return {
        key: lease.key,
        release: async (): Promise<void> => {
          if (released) return
          released = true
          try {
            await releaseUpstreamLease(lease)
          } catch {
            // 归还失败（上游计数没减）不该连带把调用方的正常流程炸掉：
            // 路由的 finally 里抛出去 = 列表接口 500 = 用户技能整片消失。
          }
        },
      }
    } catch {
      // 该 preset 未挂载 / 尚未就绪 → 试下一个（最后一个是宿主默认 preset）。
      continue
    }
  }
  return null
}
