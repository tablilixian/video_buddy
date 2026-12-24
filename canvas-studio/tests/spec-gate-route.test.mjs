/**
 * 路线锁（CV-500 B1-1）：意图卡持久化 `route` + 按路线判定工具放行。
 *
 * ## 病灶（真机会话 session-319fdb6e）
 *
 * 意图卡 0.9 分钟就判了 `route=web-native 逐镜 HTML`，但 `code-driven-explainer` 在 S2
 * 就被加载（触发词「科普」），于是 S56–S65 读 62KB 的 `manifest-contract.md`、手写
 * `build/manifest.json`、被 `validate_manifest` 拒、`render_composition` 被拒、再改回
 * `web_render_timeline` —— 约 14 分钟纯返工。根因不是模型不听话，而是**路线判定只活在
 * 自由文本里**，工具层没有任何地方知道「这一片是 web-native」。
 *
 * ## 本测试守的五件事（缺一条闸就是假的）
 *
 * 1. `route=web-native` ⇒ `scaffold_manifest` 与 `render_composition` 都拒（返工从
 *    「先 scaffold 一份骨架看看」开始，只拒渲染拦不住）；
 * 2. `route=web-native` 拒收回执**指向真实存在的出口工具**（模型照着修必须能修好）；
 * 3. `route=mixed` ⇒ `render_composition` 放行 —— `routing.ts` 的 `MIX_RULE` 明确同片
 *    允许逐镜混排，**一刀切会误杀混排片**；
 * 4. `route=remotion` ⇒ manifest 侧放行、`web_render_timeline` 只警告不硬拒；
 * 5. `route` 未声明 ⇒ 完全旧行为（fail-open，老会话不受影响），auto 模式仍能自动确认。
 *
 * 定向跑：node --test tests/spec-gate-route.test.mjs
 */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  intentRouteOfArgs,
  parseRenderRoute,
  resetSpecGateForTests,
  routeExitOf,
  specGateSnapshot,
} from '../lib/spec-gate.js'
import { wrapStudioToolDefinition } from '../lib/tool-error-boundary.js'
import { resetRouteLedgerForTests } from '../lib/web-native/route-ledger.js'

beforeEach(() => {
  resetSpecGateForTests()
  resetRouteLedgerForTests()
})

/** 造一条可被 bound 的工具；返回 { tool, calls } —— calls 记录真正进了 execute 的次数。 */
function tool(name) {
  const state = { calls: 0 }
  const wrapped = wrapStudioToolDefinition({
    name,
    execute: async () => {
      state.calls += 1
      return { text: `${name} ok` }
    },
  })
  return { wrapped, state }
}

/** 确认意图卡并声明路线（模拟模型显式传 route），返回门状态。 */
async function confirmRoute(route) {
  const { wrapped } = tool('confirm_intent_card')
  await wrapped.execute({ fields: '[]', route }, {})
  const gate = specGateSnapshot()
  assert.equal(gate.route, route, `意图卡声明的 route 必须落进会话状态（否则闸等于没接线）：${route}`)
  return gate
}

/** 走到「故事板已落地 + scaffold 已建」的完整前置（remotion/mixed 需要）。 */
async function reachScaffolded() {
  await tool('write_storyboard').wrapped.execute({}, {})
  await tool('scaffold_manifest').wrapped.execute({}, {})
}

test('B1-1 route 归一：自由文本也能认出路线，mixed 优先（防混排被误锁成纯 web）', () => {
  assert.equal(parseRenderRoute('web-native'), 'web-native')
  assert.equal(parseRenderRoute('web-native 逐镜 HTML'), 'web-native', '真机意图卡就是这种带后缀的值')
  assert.equal(parseRenderRoute('Web_Native'), 'web-native')
  assert.equal(parseRenderRoute('remotion'), 'remotion')
  assert.equal(parseRenderRoute('Remotion manifest 精排'), 'remotion')
  assert.equal(parseRenderRoute('mixed'), 'mixed')
  assert.equal(parseRenderRoute('web-native + Remotion 混排'), 'mixed', '混排最容易被写成「web-native + …」，必须先认 mixed')
  assert.equal(parseRenderRoute('自定义路线'), undefined, '认不出就不要猜（fail-open）')
  assert.equal(parseRenderRoute('h3 逐镜视频'), 'canvas', 'H3 图生视频是生成路线（canvas），不再按未声明 fail-open')
  assert.equal(parseRenderRoute('canvas（生成路线：H3 逐镜视频动画 → 纪录片旁白 → 合成）'), 'canvas', '正定隆兴寺会话意图卡原文：必须认成 canvas，不能 fail-open')
  assert.equal(parseRenderRoute('canvas'), 'canvas')
  // CV-527：否定语境不得被误判成正向路线（真机意图卡原文）
  assert.equal(parseRenderRoute('AI 视频生成路线（canvas / H3），不走 web-native / remotion 网页动画'), 'canvas', '「不走 web-native / remotion」不得误判成 web-native，而是生成路线 canvas')
  assert.equal(parseRenderRoute('不走 remotion，走 web-native'), 'web-native', '否定句剔除后仍认正向那半句')
  assert.equal(parseRenderRoute('web-native（非 remotion）'), 'web-native', '括号里的否定不影响正向路线')
  assert.equal(parseRenderRoute('不用 web-native，用 remotion'), 'remotion')
  assert.equal(parseRenderRoute('not remotion'), undefined, '英文否定同样剔除')
  assert.equal(parseRenderRoute(''), undefined)
  assert.equal(parseRenderRoute(42), undefined)
  // 回执里的出口映射必须与闸说同一件事（模型照回执走，护栏照同一条路拦）。
  assert.match(routeExitOf('web-native'), /web_write_shot_html.*web_render_shot.*web_render_timeline/u)
  assert.match(routeExitOf('remotion'), /legacy/u)
  assert.match(routeExitOf('mixed'), /混排/u)
  assert.match(routeExitOf('mixed'), /video_generate/u)
  assert.match(routeExitOf('canvas'), /video_generate.*compose_video/u)
})

test('B1-1 canvas 路线锁：生成路线片拒收 web-native 工具，给改道 confirm 出口', async () => {
  await confirmRoute('canvas')
  for (const name of ['web_write_shot_html', 'web_render_shot', 'web_render_timeline']) {
    const t = tool(name)
    await assert.rejects(
      () => t.wrapped.execute({ shotId: 'S1-Sh1' }, {}),
      (error) => error.code === 'CS-AGENT-FIX'
        && /canvas/u.test(error.message)
        && /confirm_intent_card/u.test(error.message)
        && /web-native/u.test(error.message),
      `canvas 路线下 ${name} 必须被拒，并告诉模型改道路径`,
    )
    assert.equal(t.state.calls, 0, '被拒的调用绝不能进 execute（零副作用）')
  }
  // 生成路线自己的工具照常放行
  const gen = tool('video_generate')
  await gen.wrapped.execute({}, {})
  assert.equal(gen.state.calls, 1)
})

test('B1-1 意图卡原话判据：有代码信号的字段不得落到 canvas（skill 文案硬规则）', async () => {
  const { readFileSync } = await import('node:fs')
  const skill = readFileSync(new URL('../skills/explainer-format-director/SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /用代码 \/ 代码制作 \/ HTML \/ 网页动画/u)
  assert.match(skill, /禁止\*\*填 `canvas`/u)
  const intent = readFileSync(new URL('../skills/canvas-studio-creation/references/intent-card.md', import.meta.url), 'utf8')
  assert.match(intent, /原话硬判据/u)
  assert.match(intent, /禁止填 `canvas`/u)
})

test('B1-1 route 来源兼容：显式参数优先，其次 fields 里 key=route 的项', () => {
  assert.equal(intentRouteOfArgs({ route: 'remotion' }), 'remotion')
  assert.equal(
    intentRouteOfArgs({ fields: JSON.stringify([{ key: 'route', value: 'web-native 逐镜' }]) }),
    'web-native',
    '模型不一定知道有显式参数，但它一定会把路线填进意图卡字段',
  )
  assert.equal(
    intentRouteOfArgs({ route: 'mixed', fields: JSON.stringify([{ key: 'route', value: 'remotion' }]) }),
    'mixed',
    '显式参数优先于字段',
  )
  assert.equal(intentRouteOfArgs({ fields: 'not-json' }), undefined, '脏 fields 不能抛错（意图卡本身已校验过）')
  assert.equal(intentRouteOfArgs({}), undefined)
})

test('B1（2026-12-24）：web-native 片调 Remotion 工具被拒，回执给 web 出口与 mixed 逃生口', async () => {
  await confirmRoute('web-native')
  const scaffold = tool('scaffold_manifest')
  await assert.rejects(
    () => scaffold.wrapped.execute({}, {}),
    (error) => error.code === 'CS-AGENT-FIX'
      && /web-native/u.test(error.message)
      && /web_write_shot_html/u.test(error.message)
      && /mixed/u.test(error.message),
    'web-native 片调 scaffold_manifest 必须拒，并给出 web 出口与 mixed 逃生口',
  )
  assert.equal(scaffold.state.calls, 0, '被拒的调用绝不能进 execute（零副作用）')
  assert.equal(specGateSnapshot().route, 'web-native')
})

test('B1：任何新路线（含 mixed / 未声明）下 Remotion 渲染工具一律拒收，且给完整 web 出口', async () => {
  for (const route of ['mixed', undefined]) {
    resetSpecGateForTests()
    if (route === undefined) await tool('confirm_intent_card').wrapped.execute({ fields: '[]' }, {})
    else await confirmRoute(route)
    const render = tool('render_composition')
    await assert.rejects(
      () => render.wrapped.execute({}, {}),
      (error) => error.code === 'CS-AGENT-FIX'
        && ['web_write_shot_html', 'web_render_shot', 'web_render_timeline'].every((name) => error.message.includes(name))
        && /mixed/u.test(error.message),
      'Remotion 退出主路径后，新任务任何路线都不得调用 render_composition',
    )
    assert.equal(render.state.calls, 0)
  }
})

test('B1：显式开关 CANVAS_STUDIO_ENABLE_LEGACY_REMOTION=1 才恢复旧 Remotion 能力（旧项目/排障）', async () => {
  const previous = process.env.CANVAS_STUDIO_ENABLE_LEGACY_REMOTION
  process.env.CANVAS_STUDIO_ENABLE_LEGACY_REMOTION = '1'
  try {
    await confirmRoute('remotion')
    await reachScaffolded()
    const render = tool('render_composition')
    const result = await render.wrapped.execute({}, {})
    assert.match(result.text, /render_composition ok/u, '显式开关下旧项目仍可渲染')
    assert.equal(render.state.calls, 1)

    const timeline = tool('web_render_timeline')
    const timelineResult = await timeline.wrapped.execute({ shotIds: ['shot-01'] }, {})
    assert.equal(timeline.state.calls, 1, 'legacy remotion 片用 web 拼片只提醒不硬拒')
    assert.match(timelineResult.text, /⚠/u)
    assert.match(timelineResult.text, /render_composition/u)
  } finally {
    if (previous === undefined) delete process.env.CANVAS_STUDIO_ENABLE_LEGACY_REMOTION
    else process.env.CANVAS_STUDIO_ENABLE_LEGACY_REMOTION = previous
  }
})

test('B1：route 未声明时仍要意图卡；生成/网页工具 fail-open，但 Remotion 默认拒收', async () => {
  const storyboard = tool('write_storyboard')
  await assert.rejects(
    () => storyboard.wrapped.execute({}, {}),
    (error) => error.code === 'CS-AGENT-FIX' && /confirm_intent_card/u.test(error.message),
  )
  await tool('confirm_intent_card').wrapped.execute({ fields: '[]' }, {})
  assert.equal(specGateSnapshot().route, undefined, '不声明就不许替模型猜路线')
  await storyboard.wrapped.execute({}, {})
  assert.equal(storyboard.state.calls, 1)
  const gen = tool('video_generate')
  await gen.wrapped.execute({}, {})
  assert.equal(gen.state.calls, 1, '未声明路线时生成工具沿用旧 fail-open')
  const render = tool('render_composition')
  await assert.rejects(
    () => render.wrapped.execute({}, {}),
    (error) => error.code === 'CS-AGENT-FIX' && /Remotion/u.test(error.message),
    'Remotion 退出后即使未声明路线也不得默认放行',
  )
})

test('B1：mixed 放行 web-native 与生成两侧，但 Remotion 仍拒收', async () => {
  await confirmRoute('canvas')
  await assert.rejects(() => tool('web_write_shot_html').wrapped.execute({}, {}))
  await tool('write_storyboard').wrapped.execute({}, {})
  await confirmRoute('mixed')
  const write = tool('web_write_shot_html')
  await write.wrapped.execute({ shotId: 'S1-Sh1' }, {})
  assert.equal(write.state.calls, 1, 'mixed 必须放行 web-native 工具')
  const gen = tool('video_generate')
  await gen.wrapped.execute({}, {})
  assert.equal(gen.state.calls, 1, 'mixed 必须放行生成工具')
  await assert.rejects(() => tool('render_composition').wrapped.execute({}, {}), /Remotion/u)
})

test('CV-502 H 路线修正只重问 route：单字段卡 + 显式 route 一致即可改锁', async () => {
  await confirmRoute('web-native')
  const correction = {
    route: 'mixed',
    question: '只需确认路线改动',
    fields: JSON.stringify([{
      key: 'route', label: '产出路线', value: 'mixed', source: 'conflict', reason: 's1 要 HTML 镜，s3 要生成镜头',
    }]),
  }
  assert.equal(intentRouteOfArgs(correction), 'mixed', '显式参数与唯一字段一致时路线判据唯一')
  await tool('confirm_intent_card').wrapped.execute(correction, {})
  assert.equal(specGateSnapshot().route, 'mixed')
  await tool('write_storyboard').wrapped.execute({}, {})
  const write = tool('web_write_shot_html')
  await write.wrapped.execute({ shotId: 'S1-Sh1' }, {})
  assert.equal(write.state.calls, 1, '切到 mixed 后 web-native 镜恢复放行')
  assert.equal(specGateSnapshot().route, 'mixed', '改锁后不被旧路线拽回去')
})
