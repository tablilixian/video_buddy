/**
 * CV-532：`acquirePresetScope` 的行为断言（`src/preset-scope.ts`）。
 *
 * ## 为什么单独一个文件
 *
 * 这个模块解决的是一个**层级错配**：用户技能的扫描者（`skill-filesystem` provider）
 * 挂在会话 preset 的 scope 层里，而上游 `ctx.skills.snapshot({ cwd })` 不传 scope
 * 时**只读全局层** —— 于是磁盘上有这条技能、快照里查无此名，角标误判成
 * 「未进入模型列表」，而模型在会话里其实一直能用它。
 *
 * 修法是借一个 preset 的 scope key 一起读。但「借」这件事有三个硬要求，
 * 错了就是新故障：
 *
 * 1. **一定归还**：上游 `acquireScope` 返回的是租约（`users++`），不还就是泄漏。
 * 2. **借不到不能炸**：preset 没挂载 / 旧运行时没有这个服务时，退回旧行为。
 * 3. **读服务不能炸**：服务是**可选**依赖，读它的动作本身一旦抛错，技能列表
 *    接口就 500，用户技能整片消失（2026-12-18 真机事故）。
 *
 * 三条都在这里钉住；第 3 条那条必须用**真实 Cordis 上下文**才测得到
 * （普通对象假件不会触发 Cordis 的 inject 守卫）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { acquirePresetScope } = await import(join(ROOT, 'lib', 'preset-scope.js'))

/** 真上下文测试里「读取方插件」的 ctx（由插件 apply 时回填）。 */
let consumerCtx = null

/** 造一个可释放的上游租约（用 Symbol.asyncDispose，与上游同形）。 */
function upstreamLease(key) {
  const state = { released: 0 }
  const lease = {
    key,
    [Symbol.asyncDispose]: async () => { state.released++ },
  }
  return { lease, state }
}

/**
 * 造一个「像 Cordis 一样按名字取服务」的假上下文。
 *
 * 真机上服务是**可选**依赖，取法固定是 `ctx.get(name)`
 * （直接读 `ctx.agentPresets` 在没声明 inject 时会抛错 —— 见下面那条真上下文测试）。
 */
function ctxWithPresets(presets) {
  return { get: (name) => (name === 'agentPresets' ? presets : undefined) }
}

// ─────────────────────────── 借得到 ───────────────────────────

test('CV-532：借到 preset 的 scope key，并在 release 时归还上游租约', async () => {
  const { lease, state } = upstreamLease({ id: 'preset-canvas' })
  const ctx = ctxWithPresets({ acquireScope: async () => lease })

  const borrowed = await acquirePresetScope(ctx)
  assert.ok(borrowed, '借不到 scope —— 上游会退回只读全局层，用户技能仍被判「未进入模型列表」')
  assert.equal(borrowed.key, lease.key, '拿到的不是上游那个 scope key')
  assert.equal(state.released, 0, '还没 release 就把上游租约还了')

  await borrowed.release()
  assert.equal(state.released, 1, 'release 没把上游租约还回去 —— 上游的 users 计数会一直涨')
})

test('CV-532：release 幂等（重复调用不重复归还）', async () => {
  const { lease, state } = upstreamLease({ id: 'preset-canvas' })
  const ctx = ctxWithPresets({ acquireScope: async () => lease })
  const borrowed = await acquirePresetScope(ctx)
  await borrowed.release()
  await borrowed.release()
  assert.equal(state.released, 1, '重复 release 把上游租约还了多次')
})

test('CV-532：租约没有释放入口时 release 不抛错（拿不到就跳过）', async () => {
  const ctx = ctxWithPresets({ acquireScope: async () => ({ key: { id: 'x' } }) })
  const borrowed = await acquirePresetScope(ctx)
  assert.ok(borrowed)
  await borrowed.release()
})

// ─────────────────────────── 借不到 ───────────────────────────

test('CV-532：上下文里没有 agentPresets → 返回 null（调用方退回旧行为）', async () => {
  const borrowed = await acquirePresetScope(ctxWithPresets(undefined))
  assert.equal(borrowed, null)
})

test('CV-532：上下文压根没有 get（不是 Cordis 上下文）→ 返回 null，不抛错', async () => {
  const borrowed = await acquirePresetScope({})
  assert.equal(borrowed, null)
})

test('CV-532：acquireScope 不是函数 → 返回 null', async () => {
  const borrowed = await acquirePresetScope(ctxWithPresets({}))
  assert.equal(borrowed, null)
})

test('CV-532：所有 preset 都借不到 → 返回 null（不抛错、不拖垮列表接口）', async () => {
  const ctx = ctxWithPresets({
    acquireScope: async () => { throw new Error('agent-preset/not-found') },
  })
  const borrowed = await acquirePresetScope(ctx)
  assert.equal(borrowed, null)
})

test('CV-532：首选 preset 借不到时继续试下一个（最后试宿主默认 preset）', async () => {
  const { lease, state } = upstreamLease({ id: 'default-preset' })
  const asked = []
  const ctx = ctxWithPresets({
    acquireScope: async (id) => {
      asked.push(id)
      if (id === 'canvas') throw new Error('agent-preset/not-found')
      return lease
    },
  })
  const borrowed = await acquirePresetScope(ctx)
  assert.ok(borrowed, '首选 preset 挂掉后就该退到默认 preset，而不是直接放弃')
  assert.deepEqual(asked, ['canvas', undefined], '没有依次尝试首选与默认 preset')
  await borrowed.release()
  assert.equal(state.released, 1)
})

test('CV-532：取服务的动作本身抛错 → 返回 null（列表接口不能因此 500）', async () => {
  const ctx = {
    get: () => { throw new Error('cannot get property "agentPresets" without inject') },
  }
  const borrowed = await acquirePresetScope(ctx)
  assert.equal(borrowed, null, '取服务抛错必须退化成「借不到」，而不是把异常抛给路由')
})

test('CV-532：归还上游租约时抛错 → release 不抛错（finally 里抛出去 = 接口 500）', async () => {
  const lease = {
    key: { id: 'preset-canvas' },
    [Symbol.asyncDispose]: async () => { throw new Error('upstream dispose failed') },
  }
  const borrowed = await acquirePresetScope(ctxWithPresets({ acquireScope: async () => lease }))
  assert.ok(borrowed)
  await borrowed.release()
})

// ─────────────────────── 真实 Cordis 上下文 ───────────────────────
//
// 这一节是本文件存在的理由：2026-12-18 的真机事故（本模块第一版直接读
// `ctx.agentPresets`）用**普通对象假件**测不出来 —— 假件上属性读永远返回
// 值，而真 Cordis 上属性读会抛 `cannot get property ... without inject`。
// 所以这里必须起一个真的 Context。

test('CV-532（真上下文）：服务由兄弟 fiber 提供、读取方没声明 inject → ctx.get 能取到，ctx.agentPresets 会抛', async () => {
  const { lease, state } = upstreamLease({ id: 'preset-canvas' })
  const registry = { acquireScope: async () => lease }

  const root = new Context()
  // 提供方：模拟上游 agent-preset-registry（root 级插件，provide 出 agentPresets）。
  const provider = root.plugin({
    name: 'agent-preset-registry',
    apply(ctx) { ctx.provide('agentPresets', registry) },
  })
  await provider.await()

  // 读取方：模拟 canvas-studio 插件 —— 与提供方**平级**，且 inject 里没有 agentPresets。
  const consumer = root.plugin({
    name: 'canvas-studio',
    inject: [],
    apply(ctx) { consumerCtx = ctx },
  })
  await consumer.await()
  assert.ok(consumerCtx, '消费方插件没拿到 ctx')

  // 反向对照：Cordis 的属性读在未 inject 时是**抛错**，不是返回 undefined。
  assert.throws(
    () => { void consumerCtx.agentPresets },
    /without inject/,
    'Cordis 的行为变了？若属性读不再抛错，本模块的读法仍应是 ctx.get',
  )

  // 正向：`ctx.get(name)` 是上游钦定的可选服务读法 —— 不要求 inject。
  assert.ok(consumerCtx.get('agentPresets'), 'ctx.get 取不到 agentPresets —— scope 借不到，角标会继续误判')

  // 端到端：借得到 scope key。
  const borrowed = await acquirePresetScope(consumerCtx)
  assert.ok(borrowed, '真 Cordis 上下文上借不到 preset scope')
  assert.equal(borrowed.key, lease.key)
  await borrowed.release()
  assert.equal(state.released, 1, '真上下文上没归还上游租约')
})

test('CV-532（真上下文）：宿主没提供 agentPresets → 借不到但不抛错（列表接口照常返回）', async () => {
  const root = new Context()
  const consumer = root.plugin({
    name: 'canvas-studio-alone',
    inject: [],
    apply(ctx) { consumerCtx = ctx },
  })
  await consumer.await()
  const borrowed = await acquirePresetScope(consumerCtx)
  assert.equal(borrowed, null)
})
