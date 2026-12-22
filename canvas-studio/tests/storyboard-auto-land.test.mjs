/**
 * 故事板落地行为守卫（2026-12-22 两阶段划分）。
 *
 * 病史（会话 #5，2026-10-25）：187.6 分钟、219 步、`render_composition` 0 次 ——
 * 根因是「门禁放行与承诺不一致」。旧实现用「放手跑（auto）模式」自动落地来补这条
 * 承诺；2026-12-22 执行模式移除后，落地只有一条路：
 *   **阶段一（storyboarding）只产出 storyboard.json，用户在覆盖层点「确认落地」才落画布。**
 *
 * 这个文件钉四件事，任何一件退化都会让「未落地照常出片 / 擅自落地」重新潜伏：
 *   1. 收尾信号 + 阻断项清零 ⇒ **不自动落地**（画布空、状态仍 storyboarding、landed 仍 null），
 *      且回执明确指向「拍摄定稿 / 确认落地」并调用 concludeTurn；
 *   2. 阻断项非空 ⇒ 不落且把阻断项报出来；
 *   3. 阻断项清零但**没给收尾信号** ⇒ 不落（`blockers` 只答「能不能落」不答「写完没有」）；
 *   4. 只有显式调用 `landStoryboard`（用户点「确认落地」的路径）才落地；落地后整体重写被拒。
 *
 * 手法与 `storyboard-stage-gate.test.mjs` 同款：驱动**真实工具**（`lib/host-tools.js`）
 * + 假 registry，不写字符串级软断言。
 *
 * 运行：node --test tests/storyboard-auto-land.test.mjs（需先 build）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudioTools } from '../lib/host-tools.js'
import { SEED_ANCHOR_TOOL, SEED_SHOT_TOOL } from '../lib/contracts/canvas.js'
import { landStoryboard } from '../lib/storyboard-land.js'
import { loadStoryboard } from '../lib/storyboard-store.js'

const cfg = {
  dramaApiBase: () => 'http://localhost:9999',
  maxVideoSeconds: () => 15,
  resolveDramaApiKey: async () => 'fake',
  resolveFalApiKey: async () => '',
  defaultAspectRatio: () => '16:9',
  defaultVideoProvider: () => 'drama',
  hitlStoryboard: () => true,
  hitlKeyframe: () => false,
  autoRetry: () => true,
  maxParallel: () => 2,
  assetDir: () => '',
  autoSave: () => true,
  autoSaveInterval: () => 30,
}

/**
 * 假 registry：同时满足 `createStudioTools`（list/getProject/storyboardFile）与
 * `landStoryboard`（readCanvas/writeCanvas/updateWorkflow）两个面。
 */
function makeRegistry(dir, options = {}) {
  const project = {
    id: 'p1',
    name: 'P1',
    dir,
    createdAt: '1',
    updatedAt: '1',
    workflow: { state: 'storyboarding' },
  }
  const canvas = { version: 1, nodes: [], assets: [] }
  return {
    list: async () => [project],
    getProject: async () => project,
    storyboardFile: (id) => join(dir, `${id}.storyboard.json`),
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
    _canvas: canvas,
    _project: project,
  }
}

function makeExec(cwd, state) {
  return {
    agent: { session: { header: { cwd } } },
    signal: new AbortController().signal,
    concludeTurn: () => { state.concluded = true },
  }
}

async function runTool(tools, name, args, cwd, state = { concluded: false }) {
  const tool = tools.find((t) => t.name === name)
  if (!tool) throw new Error(`tool not found: ${name}`)
  return tool.execute(args, makeExec(cwd, state))
}

/** 能过 `validateForSeed` 的完整一笔（1 token / 1 scene / 1 shot）。 */
const PASSABLE_WRITE = {
  title: '《雨夜来信》',
  meta: JSON.stringify({ genre: '民国悬疑', targetDuration: 30, aspect: '16:9' }),
  visual: JSON.stringify({ tokens: [{ k: '色彩', v: '冷调青灰' }] }),
  storyboard: JSON.stringify({
    scenes: [{
      id: 'S1',
      title: '开场',
      shots: [{
        id: 'S1-Sh1',
        duration: 5,
        frames: 120,
        camera: '缓慢推进',
        visual: '空走廊，尽头一扇门',
        audio: '滴水声',
        promptEn: 'a dark corridor, slow push in',
        backup: false,
      }],
    }],
  }),
  awaitingLanding: true,
}

/** 只有 title + meta —— 阻断项必然非空（缺 §02 token / §04 scene）。 */
const BLOCKED_WRITE = {
  title: '《雨夜来信》',
  meta: JSON.stringify({ genre: '民国悬疑', targetDuration: 30, aspect: '16:9' }),
  awaitingLanding: true,
}

async function harness(options, body) {
  const dir = await mkdtemp(join(tmpdir(), 'cs-autoland-'))
  try {
    const registry = makeRegistry(dir, options)
    await body({ dir, registry, tools: createStudioTools(registry, 0, cfg) })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const countNodes = (registry, toolName) =>
  registry._canvas.nodes.filter((node) => node.toolName === toolName).length

test('阶段一：收尾信号 + 阻断项清零 ⇒ 不自动落地，结束回合等用户点「确认落地」', async () => {
  await harness({}, async ({ dir, registry, tools }) => {
    const state = { concluded: false }
    const result = await runTool(tools, 'write_storyboard', PASSABLE_WRITE, dir, state)

    assert.match(result.text, /确认落地/u, '必须把「谁去点按钮」说清楚')
    assert.match(result.text, /拍摄定稿/u, '要指向覆盖层入口')
    assert.doesNotMatch(result.text, /已自动落地/u, '不得再自动落地')
    assert.equal(state.concluded, true, '已达可落地标准必须硬停（concludeTurn）')
    assert.equal(countNodes(registry, SEED_ANCHOR_TOOL), 0, '画布不许出现锚点')
    assert.equal(countNodes(registry, SEED_SHOT_TOOL), 0, '画布不许出现分镜卡')
    assert.equal(registry._project.workflow.state, 'storyboarding', '状态必须停在阶段一')

    const doc = (await loadStoryboard(registry, 'p1')).document
    assert.equal(doc.landed, null, 'landed 必须仍为 null（未落地）')
  })
})

test('阶段一：阻断项非空 ⇒ 不落且把阻断项报出来', async () => {
  await harness({}, async ({ dir, registry, tools }) => {
    const state = { concluded: false }
    const result = await runTool(tools, 'write_storyboard', BLOCKED_WRITE, dir, state)

    assert.match(result.text, /阻断项/u, '必须把阻断项报出来，让 agent 知道要补什么')
    assert.doesNotMatch(result.text, /已自动落地/u)
    assert.equal(state.concluded, false, '有阻断项不得结束回合')
    assert.equal(countNodes(registry, SEED_ANCHOR_TOOL), 0, '画布不许出现锚点')
    assert.equal(registry._project.workflow.state, 'storyboarding', '状态不许被推走')

    const doc = (await loadStoryboard(registry, 'p1')).document
    assert.equal(doc.landed, null, 'landed 必须仍为 null')
  })
})

test('阶段一：阻断项清零但没给收尾信号 ⇒ 不落也不结束回合（防在 §04 那一笔就浇死画布）', async () => {
  await harness({}, async ({ dir, registry, tools }) => {
    const { awaitingLanding: _omit, ...midWrite } = PASSABLE_WRITE
    const state = { concluded: false }
    const result = await runTool(tools, 'write_storyboard', midWrite, dir, state)

    assert.doesNotMatch(result.text, /已自动落地/u)
    assert.doesNotMatch(result.text, /本回合到此结束/u, '没有收尾信号不得硬停')
    assert.equal(state.concluded, false)
    assert.equal(countNodes(registry, SEED_SHOT_TOOL), 0, '画布必须还是空的')
    assert.equal(registry._project.workflow.state, 'storyboarding')
  })
})

test('唯一落地入口：显式 landStoryboard 才落画布；落地后整体重写被拒', async () => {
  await harness({}, async ({ dir, registry, tools }) => {
    await runTool(tools, 'write_storyboard', PASSABLE_WRITE, dir)
    assert.equal(countNodes(registry, SEED_SHOT_TOOL), 0, '写故事板本身不落画布')

    await landStoryboard(registry, 'p1')
    assert.equal(countNodes(registry, SEED_ANCHOR_TOOL), 1, '落地后应恰好一个种子锚点')
    assert.equal(countNodes(registry, SEED_SHOT_TOOL), 1, '落地后应出现 1 张分镜卡')
    assert.equal(registry._project.workflow.state, 'executing', '落地后状态必须推 executing')
    const landedDoc = (await loadStoryboard(registry, 'p1')).document
    assert.ok(landedDoc.landed !== null, 'landed 必须落盘')

    await assert.rejects(
      () => runTool(tools, 'write_storyboard', PASSABLE_WRITE, dir),
      /拍摄定稿|整体重写/u,
      '落地即单向终点：第二次整体重写必须被阶段守卫拒',
    )
    assert.equal(countNodes(registry, SEED_SHOT_TOOL), 1, '分镜卡不能被重复铸一份')
  })
})
