/**
 * CV-535（2026-12-19）· 确认落地后自动唤醒 agent 继续推进 + 落地时同步预热纪律缓存。
 *
 * ## 为什么需要这两件事
 *
 * confirm 模式下 `write_storyboard(awaitingLanding:true)` 会 `concludeTurn()` 硬停回合；
 * 用户点「确认落地」后客户端 `landStoryboard` 此前只刷新画布与工作流、**没有唤醒
 * agent** ⇒ 用户必须手打一句「继续」才能往下走。补 `wakeAgent` 时要守住时序与归属：
 * 点击时记下会话、刷新完两份真相再发、切走不追发、失败不唤醒。
 *
 * 同时 `storyboard-discipline-prompt` 的缓存只在 `agent/created` 预热（provider 兜底
 * 下一轮才生效）；落地后立刻唤醒的第一回合 system prompt 里会缺「已落地、阶段二已
 * 解锁」纪律段（真机 #137/#147/#152 吃过这个亏）。落地执行体推完 workflow 后用本次
 * `landed` 快照同步预热缓存。
 *
 * 运行：node --test tests/cv-535-landing-wake.test.mjs（需先 build）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { landStoryboard } from '../lib/storyboard-land.js'
import { saveStoryboard } from '../lib/storyboard-store.js'
import { cachedStoryboardDisciplineText, primeStoryboardDisciplineCache } from '../lib/storyboard-discipline-prompt.js'
import { createStoryboard, emptyStoryboardSections } from '../lib/contracts/storyboard.js'

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')

/** 剥掉注释再读源码 —— 注释里的示例会把「接线守卫」喂饱。 */
function sourceOf(relative) {
  return readFileSync(join(SRC_DIR, relative), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
}

/** 一份能过 `validateForSeed` 的最小故事板（1 scene / 1 shot / 1 token + 创意前提）。 */
function passableSections() {
  return {
    ...emptyStoryboardSections(),
    '00_creative': { brief: '雨夜便利店的告别' },
    '02_visual': { tokens: [{ k: '色调', v: '冷调' }] },
    '04_storyboard': {
      scenes: [
        {
          id: 'S1',
          title: '开场',
          shots: [
            { id: 'S1-1', duration: 5, frames: 120, camera: '缓慢推进', visual: '空走廊', audio: '滴水', backup: false },
          ],
        },
      ],
    },
  }
}

function storyboardDoc(projectId = 'p1') {
  return createStoryboard({
    projectId,
    title: '测试片',
    meta: { genre: '悬疑', targetDuration: 30, aspect: '16:9' },
    sections: passableSections(),
  })
}

/** 假 registry（落地执行体需要的全部六个面 + `dir` 用于纪律缓存键）。 */
function makeRegistry(dir, options = {}) {
  const project = {
    id: 'p1',
    name: 'P1',
    dir,
    createdAt: '1',
    updatedAt: '1',
    workflow: { mode: 'confirm', state: 'storyboarding' },
  }
  const canvas = { version: 3, nodes: [], assets: [] }
  return {
    storyboardFile: (id) => join(dir, `${id}.json`),
    readCanvas: async () => structuredClone(canvas),
    writeCanvas: async (_id, nodes, _view, assets) => {
      if (options.failCanvasWrite === true) throw new Error('模拟画布写失败')
      canvas.nodes = [...nodes]
      if (assets !== undefined) canvas.assets = [...assets]
    },
    updateWorkflow: async (_id, patch) => {
      project.workflow = { ...project.workflow, ...patch }
      return project
    },
    getProject: async () => project,
    _project: project,
    _canvas: canvas,
    _options: options,
  }
}

async function setup(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'cs-land-wake-'))
  const reg = makeRegistry(dir, options)
  return { dir, reg }
}

test('CV-535 首落：推完 executing 后用 landed 快照预热纪律缓存（第一回合就有「已落地」纪律）', async () => {
  const { dir, reg } = await setup()
  try {
    await saveStoryboard(reg, 'p1', storyboardDoc())
    assert.equal(cachedStoryboardDisciplineText(dir), '', '落地前缓存应为空（未落地不注入）')

    await landStoryboard(reg, 'p1')

    const cached = cachedStoryboardDisciplineText(dir)
    assert.ok(cached.includes('已由用户确认落地（landed）'), '落地后缓存必须带「已落地、阶段二已解锁」状态句')
    assert.ok(cached.includes('雨夜便利店的告别'), '缓存应含 §00 创意前提')
    assert.ok(cached.includes('色调'), '缓存应含 §02 视觉规范 token')
  } finally {
    primeStoryboardDisciplineCache(dir, undefined)
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-535 续做：半落地补完状态后同样预热纪律缓存', async () => {
  const { dir, reg } = await setup()
  try {
    await saveStoryboard(reg, 'p1', storyboardDoc())
    // 首落死在写画布那一步：landed 已写、状态仍 storyboarding、缓存未预热。
    reg._options.failCanvasWrite = true
    await assert.rejects(() => landStoryboard(reg, 'p1'), /模拟画布写失败/u)
    assert.equal(cachedStoryboardDisciplineText(dir), '', '半落地失败时不该预热（状态还没推 executing）')
    assert.equal(reg._project.workflow.state, 'storyboarding')

    // 续做：补画布 + 推状态 → 缓存必须建立。
    reg._options.failCanvasWrite = false
    await landStoryboard(reg, 'p1')
    assert.equal(reg._project.workflow.state, 'executing')
    assert.ok(cachedStoryboardDisciplineText(dir).includes('已由用户确认落地（landed）'), '续做补完后也要预热缓存')
  } finally {
    primeStoryboardDisciplineCache(dir, undefined)
    await rm(dir, { recursive: true, force: true })
  }
})

test('CV-535 prime 入口：document 为空时清掉该 cwd 的旧缓存（防未落地/损坏内容残留）', () => {
  const dir = '/tmp/cs-prime-guard'
  try {
    primeStoryboardDisciplineCache(dir, undefined)
    assert.equal(cachedStoryboardDisciplineText(dir), '')
    primeStoryboardDisciplineCache(dir, {
      ...createStoryboard({ projectId: 'p1', title: 't', meta: { genre: '悬疑', targetDuration: 30, aspect: '16:9' }, sections: passableSections() }),
      landed: { at: 1, sourceVersion: 'live', sections: passableSections() },
    })
    assert.ok(cachedStoryboardDisciplineText(dir).includes('已由用户确认落地（landed）'))
    primeStoryboardDisciplineCache(dir, undefined)
    assert.equal(cachedStoryboardDisciplineText(dir), '', '传空必须清缓存')
  } finally {
    primeStoryboardDisciplineCache(dir, undefined)
  }
})

test('CV-535 落地执行体接线：首落与续做都在推完 workflow 后预热缓存', () => {
  const src = sourceOf('storyboard-land.ts')
  const first = src.indexOf('await registry.updateWorkflow(projectId, { state: \'executing\', landedAt: Date.now() })')
  const firstPrime = src.indexOf('await primeDisciplineAfterLanding(registry, projectId, document, landedRecord)')
  assert.ok(first > 0, '首落必须推 executing')
  assert.ok(firstPrime > first, '首落必须先推状态、再预热纪律缓存')
  const resume = src.indexOf('await primeDisciplineAfterLanding(registry, projectId, document, landed)')
  assert.ok(resume > 0, '续做补完状态后也必须预热纪律缓存')
})

test('CV-535 客户端接线：落地成功后经 wakeAgent 唤醒，且守住时序与归属', () => {
  const index = sourceOf('client/index.ts')
  const start = index.indexOf('const landStoryboard = async')
  assert.ok(start > 0, '找不到 landStoryboard')
  const body = index.slice(start, index.indexOf('const afterStoryboardWrite', start))

  // 唤醒走既有通道，文案带明确状态（不是光秃秃的「继续」）。
  assert.match(body, /wakeAgent\(\s*\n?\s*'故事板已确认落地/u, '落地成功后必须唤醒 agent（否则用户得手打「继续」）')
  assert.match(body, /sendChatText|wakeAgent/u, '必须复用 wakeAgent 通道')

  // 时序：点击时记会话 → 请求 → 刷新画布 → 刷新工作流 → 唤醒。
  const atClick = body.indexOf('const sessionAtClick = currentSessionIdOf')
  const request = body.indexOf('await requestStoryboardLand')
  const canvas = body.indexOf('await reloadCanvasQueued')
  const workflow = body.indexOf('await refreshWorkflow')
  const wake = body.indexOf('wakeAgent(')
  assert.ok(atClick > 0 && atClick < request, '必须在 await 之前记下点击时的目标会话')
  assert.ok(request < canvas && canvas < workflow && workflow < wake, '必须先刷新完画布与工作流、再唤醒 agent')

  // 归属：仍在同一项目 + 仍是点击时那个会话才发；切走不追发。
  assert.match(body, /const stillOnProject = resolveActiveProjectId\(\) === projectId/u, '必须复核仍在同一项目')
  assert.match(body, /currentSession === sessionAtClick/u, '必须复核仍是点击时的会话')
  assert.match(body, /stillOnProject && sessionAtClick !== undefined && currentSession === sessionAtClick\)\s*\{\s*wakeAgent\(/u,
    '唤醒必须包在归属复核条件内')

  // 失败分支不唤醒：函数体内没有吞错/兜底发送。
  assert.doesNotMatch(body, /catch\s*\(/u, 'landStoryboard 不得用 catch 兜底发送（失败应直接抛错、不唤醒）')

  // wakeAgent 支持指定目标会话（向后兼容原调用）。
  const wakeStart = index.indexOf('const wakeAgent =')
  const wakeBody = index.slice(wakeStart, index.indexOf('const confirmKeyframes', wakeStart))
  assert.match(wakeBody, /targetSessionId \?\? currentSessionIdOf/u, 'wakeAgent 必须支持显式指定目标会话')
  assert.match(wakeBody, /sendChatText\(sessionId, text\)/u, 'wakeAgent 必须仍经唯一发送实现')
  assert.doesNotMatch(wakeBody, /conversation\.send\(/u, 'wakeAgent 不得直调 conversation.send')
})
