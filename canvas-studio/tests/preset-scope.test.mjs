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
 * 修法是借一个 preset 的 scope key 一起读。但「借」这件事有两个硬要求，
 * 错了就是新故障：
 *
 * 1. **一定归还**：上游 `acquireScope` 返回的是租约（`users++`），不还就是泄漏。
 * 2. **借不到不能炸**：preset 没挂载 / 旧运行时没有这个服务时，退回旧行为。
 *
 * 两条都在这里钉住。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { acquirePresetScope } = await import(join(ROOT, 'lib', 'preset-scope.js'))

/** 造一个可释放的上游租约（用 Symbol.asyncDispose，与上游同形）。 */
function upstreamLease(key) {
  const state = { released: 0 }
  const lease = {
    key,
    [Symbol.asyncDispose]: async () => { state.released++ },
  }
  return { lease, state }
}

// ─────────────────────────── 借得到 ───────────────────────────

test('CV-532：借到 preset 的 scope key，并在 release 时归还上游租约', async () => {
  const { lease, state } = upstreamLease({ id: 'preset-canvas' })
  const ctx = { agentPresets: { acquireScope: async () => lease } }

  const borrowed = await acquirePresetScope(ctx)
  assert.ok(borrowed, '借不到 scope —— 上游会退回只读全局层，用户技能仍被判「未进入模型列表」')
  assert.equal(borrowed.key, lease.key, '拿到的不是上游那个 scope key')
  assert.equal(state.released, 0, '还没 release 就把上游租约还了')

  await borrowed.release()
  assert.equal(state.released, 1, 'release 没把上游租约还回去 —— 上游的 users 计数会一直涨')
})

test('CV-532：release 幂等（重复调用不重复归还）', async () => {
  const { lease, state } = upstreamLease({ id: 'preset-canvas' })
  const ctx = { agentPresets: { acquireScope: async () => lease } }
  const borrowed = await acquirePresetScope(ctx)
  await borrowed.release()
  await borrowed.release()
  assert.equal(state.released, 1, '重复 release 把上游租约还了多次')
})

test('CV-532：租约没有释放入口时 release 不抛错（拿不到就跳过）', async () => {
  const ctx = { agentPresets: { acquireScope: async () => ({ key: { id: 'x' } }) } }
  const borrowed = await acquirePresetScope(ctx)
  assert.ok(borrowed)
  await borrowed.release()
})

// ─────────────────────────── 借不到 ───────────────────────────

test('CV-532：ctx 上没有 agentPresets → 返回 null（调用方退回旧行为）', async () => {
  const borrowed = await acquirePresetScope({})
  assert.equal(borrowed, null)
})

test('CV-532：acquireScope 不是函数 → 返回 null', async () => {
  const borrowed = await acquirePresetScope({ agentPresets: {} })
  assert.equal(borrowed, null)
})

test('CV-532：所有 preset 都借不到 → 返回 null（不抛错、不拖垮列表接口）', async () => {
  const ctx = {
    agentPresets: {
      acquireScope: async () => { throw new Error('agent-preset/not-found') },
    },
  }
  const borrowed = await acquirePresetScope(ctx)
  assert.equal(borrowed, null)
})

test('CV-532：首选 preset 借不到时继续试下一个（最后试宿主默认 preset）', async () => {
  const { lease, state } = upstreamLease({ id: 'default-preset' })
  const asked = []
  const ctx = {
    agentPresets: {
      acquireScope: async (id) => {
        asked.push(id)
        if (id === 'canvas') throw new Error('agent-preset/not-found')
        return lease
      },
    },
  }
  const borrowed = await acquirePresetScope(ctx)
  assert.ok(borrowed, '首选 preset 挂掉后就该退到默认 preset，而不是直接放弃')
  assert.deepEqual(asked, ['canvas', undefined], '没有依次尝试首选与默认 preset')
  await borrowed.release()
  assert.equal(state.released, 1)
})
