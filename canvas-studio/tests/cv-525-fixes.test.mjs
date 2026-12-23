/**
 * CV-525（2026-12-15 真机会话复盘）：第 1–8 条修复的行为级回归测试。
 *
 * 覆盖：
 *   1. 真峰口径三态（−2 余量目标 / −1.5 交付闸判据）；
 *   2. 成片自动落画布（成功写 nodeId、失败回退 + 告警、WORKFLOW_TOOLS 刷新）；
 *   3. 预算计数顺序（被 cd 守卫拒掉的调用不扣额度）与 post-execute 解锁/回显接线；
 *   4. 墙钟从首个工具调用起算（首次 confirm 不重置、重调 confirm 重置）；
 *   6. 预算授权通道（ask_user_choice 打满时 / extend_stage_budget 引原话 → 本会话放开）与余额回显；
 *   8. outputName 规范化。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = join(HERE, '../lib')

const { judgeLoudness, TRUE_PEAK_LIMIT_DBTP, TRUE_PEAK_JUDGE_CEILING_DBTP } = await import(join(LIB, 'web-native/mux.js'))
const { normalizeTimelineOutputName } = await import(join(LIB, 'web-native/timeline.js'))
const { deliverWebNativeFilm } = await import(join(LIB, 'web-native-delivery.js'))
const { WORKFLOW_TOOLS } = await import(join(LIB, 'asset-capture.js'))
const {
  authorizeStageBudgetIfStuck, extendStageBudgetOnUserRequest, judgeStageBudget, markStoryboardDelivered,
  noteRealUserMessage, stageBudgetEcho, stageBudgetSnapshot, resetStageBudgetForTests,
} = await import(join(LIB, 'stage-budget.js'))
const { STAGE_BUDGET_POLICY } = await import(join(LIB, 'stage-budget-policy.js'))
const { registerBashCommandPolicy } = await import(join(LIB, 'bash-command-policy.js'))

const base = (over = {}) => ({ creationSession: true, sessionKey: 's-cv525', now: 1_000_000, ...over })

// ── #1 真峰口径统一 ──

test('CV-525 #1：真峰判据与交付闸同口径 −1.5 dBTP，−2 只作质量余量目标（三态）', () => {
  assert.equal(TRUE_PEAK_LIMIT_DBTP, -2, '混音余量目标维持 −2 dBTP')
  assert.equal(TRUE_PEAK_JUDGE_CEILING_DBTP, -1.5, '判据必须与交付闸同口径 −1.5 dBTP')

  const within = judgeLoudness({ hasAudio: true, lufs: -16, truePeakDbtp: -2.5 })
  assert.equal(within.ok, true)
  assert.deepEqual(within.warnings, [], '≤ −2 在质量余量内，无警告')

  const margin = judgeLoudness({ hasAudio: true, lufs: -16, truePeakDbtp: -1.7 })
  assert.equal(margin.ok, true, '−2～−1.5 在交付闸内，不判 ❌')
  assert.deepEqual(margin.issues, [])
  assert.equal(margin.warnings.length, 1)
  assert.match(margin.warnings[0], /质量余量目标/u)
  assert.match(margin.warnings[0], /交付闸 -1\.5 dBTP 内/u)

  const over = judgeLoudness({ hasAudio: true, lufs: -16, truePeakDbtp: -1.4 })
  assert.equal(over.ok, false, '超过交付闸 −1.5 才判 ❌')
  assert.match(over.issues.join('；'), /超过交付闸 -1\.5 dBTP/u)
  assert.deepEqual(over.warnings, [])

  assert.deepEqual(judgeLoudness({ hasAudio: false }).warnings, [])
})

// ── #2 成片自动落画布 ──

function plainRegistry(dir) {
  return {
    list: async () => [{ id: 'p1', name: 'proj', dir }],
    projectDir: () => dir,
    assetsDir: () => join(dir, 'assets'),
    getProject: async () => ({ id: 'p1', name: 'proj', plan: {} }),
  }
}

function attachableRegistry(dir) {
  const nodes = []
  return {
    ...plainRegistry(dir),
    readCanvas: async () => ({ nodes: [...nodes] }),
    appendCanvasNode: async (_pid, node) => { nodes.push(node) },
    _nodes: nodes,
  }
}

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'cv525-delivery-'))
  const filmPath = join(dir, 'timeline-2shots.mp4')
  writeFileSync(filmPath, 'fake-mp4-bytes', 'utf8')
  return { dir, filmPath }
}

const deliveryInput = (registry, filmPath, overrides = {}) => ({
  registry,
  projectId: 'p1',
  filmPath,
  durationSec: 5,
  width: 1080,
  height: 1920,
  fps: 30,
  hasAudio: false,
  targetDurationSec: 5,
  openIssues: null,
  canvasTitle: '水结冰 · 成片',
  ...overrides,
})

test('CV-525 #2：成片自动落画布（nodeId 写进交付卡，回执提示无需再 attach）', async () => {
  const { dir, filmPath } = fixture()
  try {
    const registry = attachableRegistry(dir)
    const out = await deliverWebNativeFilm(deliveryInput(registry, filmPath))
    assert.notEqual(out.result, null)
    assert.equal(out.result.written, true)
    assert.equal(registry._nodes.length, 1, '必须追加一个画布节点')
    const node = registry._nodes[0]
    assert.equal(node.kind, 'video')
    assert.equal(node.title, '水结冰 · 成片')
    assert.equal(node.url, out.url)

    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.equal(card.pointers.nodeId, node.id, '交付卡 pointers.nodeId 必须指向真实节点')
    assert.match(out.lines.join('\n'), /已落画布节点/u)
    assert.match(out.lines.join('\n'), /无需再调 attach_canvas_asset/u)
    assert.ok(WORKFLOW_TOOLS.has('web_render_timeline'), '工具名要登记进刷新白名单')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('CV-525 #2：落画布失败回退旧路径（只发布资产、交付成功、回执告警）', async () => {
  const { dir, filmPath } = fixture()
  try {
    const out = await deliverWebNativeFilm(deliveryInput(plainRegistry(dir), filmPath))
    assert.notEqual(out.result, null, '落画布失败不能毁掉交付')
    assert.equal(out.result.written, true)
    assert.ok(existsSync(join(dir, 'deliver', 'final.mp4')))
    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.equal(card.pointers.nodeId, null, '回退路径没有节点，nodeId 必须是 null')
    assert.match(out.lines.join('\n'), /自动落画布失败/u)
    assert.match(out.lines.join('\n'), /交付不受影响/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ── #8 outputName 规范化 ──

test('CV-525 #8：outputName 缺扩展名自动补 .mp4，非 mp4 视频扩展名改 .mp4，空值走缺省', () => {
  assert.equal(normalizeTimelineOutputName('my-film', 3), 'my-film.mp4')
  assert.equal(normalizeTimelineOutputName('my-film.mp4', 3), 'my-film.mp4')
  assert.equal(normalizeTimelineOutputName('my-film.mov', 3), 'my-film.mp4')
  assert.equal(normalizeTimelineOutputName('my-film.webm', 3), 'my-film.mp4')
  assert.equal(normalizeTimelineOutputName('  ', 3), 'timeline-3shots.mp4')
  assert.equal(normalizeTimelineOutputName('', 5), 'timeline-5shots.mp4')

  const hostSrc = readFileSync(join(HERE, '../src/host-tools-web-native.ts'), 'utf8')
  assert.match(hostSrc, /normalizeTimelineOutputName\(/u, 'host-tools-web-native 必须走规范化函数')
})

// ── #7 墙钟起点 ──

test('CV-525 #7：墙钟从会话首个工具调用起算，首次 confirm 不重置起点', () => {
  resetStageBudgetForTests()
  // 首个工具调用（意图卡之前）建态并起算墙钟
  assert.equal(judgeStageBudget('write_note', { title: 't' }, base({ now: 1_000_000 })).block, false)
  // 200 秒后才确认意图卡：首次 confirm 不重置墙钟
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base({ now: 1_200_000 })).block, false)
  // 距首个工具调用满 420 秒 ⇒ 墙钟超时（距 confirm 只有 220 秒）
  const late = judgeStageBudget('bash', { command: 'echo x' }, base({ now: 1_420_000 }))
  assert.equal(late.block, true, '墙钟必须按首个工具调用起算')
  assert.match(late.reason, /墙钟已超过 420 秒/u)
  assert.match(late.reason, /阶段预算：故事板（S1）/u)
})

test('CV-525 #7：意图卡确认前不计次、不拦截；重调 confirm 才重置 S1 计数与墙钟', () => {
  resetStageBudgetForTests()
  for (let i = 0; i < 10; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: 'echo pre' }, base({ now: 1_000_000 + i })).block, false,
      '确认前调用不拦截')
  }
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base({ now: 1_000_010 })).block, false)
  assert.equal(stageBudgetSnapshot('s-cv525').counted, 0, '确认前的调用不计入 S1 非分册预算')

  for (let i = 0; i < LIMITS.calls; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: 'echo x' }, base({ now: 1_000_010 + i })).block, false)
  }
  assert.equal(stageBudgetSnapshot('s-cv525').counted, LIMITS.calls)

  // 重调 confirm：重置 S1 计数与墙钟（起点改为 1_100_000）
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base({ now: 1_100_000 })).block, false)
  assert.equal(stageBudgetSnapshot('s-cv525').counted, 0)
  // 距重调 confirm 419s 仍放行（按旧起点已超时 519s，若没重置会被拒）
  assert.equal(judgeStageBudget('bash', { command: 'echo ok' }, base({ now: 1_519_000 })).block, false)
  // 满 420s 拒收
  assert.equal(judgeStageBudget('bash', { command: 'echo late' }, base({ now: 1_520_000 })).block, true)
})

// ── #6 授权（2026-12-23：由「每阶段一次 +4」改为「本会话余下放开」）+ 余额回显 ──

const LIMITS = STAGE_BUDGET_POLICY.phase1

test('CV-525 #6（2026-12-23 修订）：阶段一打满后 ask_user_choice 答复 ⇒ 本会话放开（不再 +4）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  assert.equal(authorizeStageBudgetIfStuck('s-cv525', 1_000_000), false, '未打满不生效')
  for (let i = 0; i < LIMITS.calls; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: 'echo x' }, base()).block, false)
  }
  assert.equal(judgeStageBudget('bash', { command: 'echo over' }, base()).block, true)

  assert.equal(authorizeStageBudgetIfStuck('s-cv525', 1_000_000), true)
  assert.equal(stageBudgetSnapshot('s-cv525').authorized, true)
  for (let i = 0; i < LIMITS.calls * 3; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: 'echo after' }, base()).block, false, '授权后本会话余下不再按次数拒')
  }
  assert.equal(authorizeStageBudgetIfStuck('s-cv525', 1_000_000), false, '不重复授权')
})

test('CV-525 #6（2026-12-23 修订）：阶段一墙钟超时授权后直接放行；阶段二无次数配额', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base({ now: 1_000_000 }))
  const lateNow = 1_000_000 + LIMITS.wallClockMs
  assert.equal(judgeStageBudget('bash', { command: 'echo late' }, base({ now: lateNow })).block, true)
  noteRealUserMessage('s-cv525', '继续做完', lateNow - 1_000)
  assert.equal(extendStageBudgetOnUserRequest('s-cv525', '继续做完', lateNow).ok, true)
  assert.equal(judgeStageBudget('bash', { command: 'echo after' }, base({ now: lateNow + 1_000 })).block, false)

  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  judgeStageBudget('write_storyboard', {}, base())
  markStoryboardDelivered('s-cv525')
  for (let i = 0; i < LIMITS.calls * 5; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: `echo s2 ${String(i)}` }, base()).block, false, '阶段二无次数配额')
  }
})

test('CV-525 #6（2026-12-23 修订）：回执末尾回显阶段一余额（含墙钟余秒 / 授权放开）；阶段二不回显', () => {
  resetStageBudgetForTests()
  assert.equal(stageBudgetEcho('s-cv525', 1_000_000), null, '无状态不回显')
  judgeStageBudget('write_note', {}, base({ now: 1_000_000 }))
  assert.equal(stageBudgetEcho('s-cv525', 1_000_000), null, '未确认意图卡不回显')

  judgeStageBudget('confirm_intent_card', {}, base({ now: 1_000_000 }))
  const echo = stageBudgetEcho('s-cv525', 1_010_000)
  assert.equal(
    echo,
    `· 阶段预算：故事板（S1）非分册 0/${String(LIMITS.calls)} · 分册 0/${String(LIMITS.knowledgeReads)} · 联网 0/${String(LIMITS.webResearch)} · 技能 0（不计额度） · 墙钟余 410s`,
  )

  for (let i = 0; i < LIMITS.calls; i += 1) {
    judgeStageBudget('bash', { command: 'echo x' }, base())
  }
  noteRealUserMessage('s-cv525', '额度管够', 1_010_000)
  extendStageBudgetOnUserRequest('s-cv525', '额度管够', 1_010_000)
  assert.match(stageBudgetEcho('s-cv525', 1_010_000), /已授权放开/u)

  judgeStageBudget('write_storyboard', {}, base())
  markStoryboardDelivered('s-cv525')
  assert.equal(stageBudgetEcho('s-cv525', 1_010_000), null, '阶段二不回显预算行')
})

// ── #3 / #6 接线：pre-execute 顺序 + post-execute 授权与回显 ──

function captureHandlers() {
  const handlers = new Map()
  const ctx = {
    logger: { warn() {}, info() {}, error() {}, debug() {} },
    root: { on: (event, handler) => { handlers.set(event, handler); return () => {} } },
    effect: (fn) => { fn(); return () => {} },
  }
  registerBashCommandPolicy(ctx)
  return handlers
}

const execOf = (name, args, id = 's-cv525-wire') => ({
  name,
  arguments: args,
  agent: { session: { header: { agentPreset: 'canvas', id, cwd: '/tmp' } } },
})

test('CV-525 #3/#6 接线：被 cd 守卫拒掉的调用不扣预算；post-execute 回显余额并处理授权', async () => {
  resetStageBudgetForTests()
  const handlers = captureHandlers()
  const pre = handlers.get('tools/pre-execute')
  const post = handlers.get('tools/post-execute')
  assert.ok(pre !== undefined && post !== undefined, '两个钩子都必须注册')
  const accept = async () => ({ kind: 'accept' })

  assert.equal((await pre(execOf('confirm_intent_card', {}), accept)).kind, 'accept')
  // 被 cd 守卫拒掉的调用不能扣预算（此前它会吃掉阶段一最后一次额度）
  const deniedCd = await pre(execOf('bash', { command: 'cd web-native && ls' }), accept)
  assert.equal(deniedCd.kind, 'deny')
  assert.equal(stageBudgetSnapshot('s-cv525-wire').counted, 0, '被拒调用不扣额度')

  // 正常调用计 1 次
  assert.equal((await pre(execOf('bash', { command: 'echo hi' }), accept)).kind, 'accept')
  assert.equal(stageBudgetSnapshot('s-cv525-wire').counted, 1)

  // post-execute 回执末尾追加阶段一余额回显
  const echoDecision = await post(
    execOf('write_note', { title: 't' }),
    { content: [{ type: 'text', text: 'ok' }], isError: false },
    accept,
  )
  assert.equal(echoDecision.kind, 'accept')
  const echoText = echoDecision.content.map(block => block.text).join('\n')
  assert.match(echoText, /· 阶段预算：故事板（S1）/u)

  // 打满阶段一后 ask_user_choice 成功 → 授权放开本会话阶段一预算
  for (let i = 0; i < LIMITS.calls - 1; i += 1) {
    assert.equal((await pre(execOf('bash', { command: 'echo more' }), accept)).kind, 'accept')
  }
  assert.equal((await pre(execOf('bash', { command: 'echo over' }), accept)).kind, 'deny')
  const unlockDecision = await post(
    execOf('ask_user_choice', { question: '继续？' }),
    { content: [{ type: 'text', text: '用户已同意继续' }], isError: false },
    accept,
  )
  const unlockText = unlockDecision.content.map(block => block.text).join('\n')
  assert.match(unlockText, /已按用户答复放开本会话阶段一预算/u)
  assert.match(unlockText, /已授权放开/u)
  assert.equal((await pre(execOf('bash', { command: 'echo after-unlock' }), accept)).kind, 'accept',
    '授权后应放行下一调用')
})
