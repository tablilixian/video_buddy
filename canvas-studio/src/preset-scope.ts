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
 */
import type { ScopeKey } from '@deepseek-ai/dsh-scope'

/** 上游 `agentPresets` 服务用到的最小面（其余成员一律不碰）。 */
interface AgentPresetsNarrow {
  acquireScope(id?: string): Promise<{ readonly key: ScopeKey }>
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
 * 借一个 preset 的 scope。
 *
 * @param ctx - 插件的 Cordis 上下文（`ctx.agentPresets` 缺失时返回 null）。
 * @param ids - 依次尝试的 preset id；都不行则再试宿主默认 preset。
 * @returns 租约；拿不到返回 `null`（调用方按旧行为继续）。
 */
export async function acquirePresetScope(ctx: unknown, ids: readonly string[] = ['canvas']): Promise<PresetScopeLease | null> {
  const presets = (ctx as { agentPresets?: AgentPresetsNarrow }).agentPresets
  if (presets === undefined || typeof presets.acquireScope !== 'function') return null
  for (const id of [...ids, undefined]) {
    try {
      const lease = await presets.acquireScope(id)
      let released = false
      return {
        key: lease.key,
        release: async (): Promise<void> => {
          if (released) return
          released = true
          await releaseUpstreamLease(lease)
        },
      }
    } catch {
      // 该 preset 未挂载 / 尚未就绪 → 试下一个（最后一个是宿主默认 preset）。
      continue
    }
  }
  return null
}
