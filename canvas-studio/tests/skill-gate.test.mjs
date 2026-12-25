/**
 * Skill 加载门禁（2026-12-22）：体裁壳 + 能力槽位 skill 的代码级约束。
 *
 * 守五件事：
 * 1. 槽位映射与 `toolchain.md` 绑定表逐项一致（漂移直接红）；
 * 2. 生成工具未加载对应槽位 skill 时被拒收，加载成功 / 加载失败一次即放行；
 * 3. `image_generate` 按有无参考图区分 `image-t2i` / `image-edit` 槽位；
 * 4. 意图卡 genre 命中六大体裁时，`write_storyboard` 必须先加载对应体裁壳（style / none / 缺省不拦）；
 * 5. 接线在 `bash-command-policy.ts`（pre-execute 门禁在预算之前、post-execute 记账）。
 *
 * 运行：node --test tests/skill-gate.test.mjs（先确保 lib/ 已 build）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  GENRE_DIRECTOR,
  SLOT_SKILLS,
  SLOT_TOOL_HINTS,
  intentGenreOfArgs,
  judgeSkillGate,
  mustLoadLines,
  normalizeGenre,
  noteIntentGenre,
  noteSkillResult,
  requiredSlotSkill,
  resetSkillGateForTests,
  skillGateSnapshot,
  skillNameOfArgs,
} from '../lib/skill-gate.js'
import { registerBashCommandPolicy } from '../lib/bash-command-policy.js'
import { resetStageBudgetForTests, stageBudgetSnapshot } from '../lib/stage-budget.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const base = (sessionKey = 's-gate') => ({ creationSession: true, sessionKey })

function parseSlotTable() {
  const text = readFileSync(join(ROOT, 'skills/canvas-studio-creation/references/toolchain.md'), 'utf8')
  const table = new Map()
  for (const line of text.split('\n')) {
    const m = line.match(/^\|\s*`([a-z0-9-]+)`\s*\|\s*`([a-z0-9-]+(?:-[a-z0-9]+)*)`\s*\|/u)
    if (m) table.set(m[1], m[2])
  }
  return table
}

test('槽位映射与 toolchain.md 绑定表逐项一致（单源防漂移）', () => {
  const table = parseSlotTable()
  assert.ok(table.size >= 6, '绑定表解析失败')
  for (const [slot, skill] of Object.entries(SLOT_SKILLS)) {
    assert.equal(table.get(slot), skill, `槽位 ${slot} 映射漂移：代码 ${skill} vs 绑定表 ${table.get(slot)}`)
  }
  for (const slot of Object.keys(SLOT_TOOL_HINTS)) {
    assert.ok(slot in SLOT_SKILLS, `SLOT_TOOL_HINTS 出现未知槽位 ${slot}`)
  }
})

test('槽位门禁：未加载对应 skill 时拒收并点名 skill；skill 工具本身与非创作会话放行', () => {
  resetSkillGateForTests()
  const verdict = judgeSkillGate('tts_narration', { text: 'hello' }, base())
  assert.equal(verdict.block, true)
  assert.match(verdict.reason, /skill\(name="voiceover-writing"\)/u)
  assert.match(verdict.reason, /audio-voice/u)

  assert.equal(judgeSkillGate('skill', { name: 'voiceover-writing' }, base()).block, false, 'skill 工具本身永远放行')
  assert.equal(judgeSkillGate('tts_narration', { text: 'hello' }, { creationSession: false, sessionKey: 's-gate' }).block, false, '非创作会话零影响')
})

test('槽位门禁：加载成功放行；加载失败一次即降级放行（不拦加载失败）', () => {
  resetSkillGateForTests()
  noteSkillResult('s-gate', 'voiceover-writing', true)
  assert.equal(judgeSkillGate('tts_voiceover', { text: 'x' }, base()).block, false)
  assert.equal(judgeSkillGate('tts_narration', { text: 'x' }, base()).block, false)

  resetSkillGateForTests()
  noteSkillResult('s-gate', 'music-prompt-writing', false)
  assert.equal(judgeSkillGate('music_generation', { prompt: 'x' }, base()).block, false, '加载失败一次后降级放行')
  assert.deepEqual(skillGateSnapshot('s-gate').failed, ['music-prompt-writing'])
})

test('槽位门禁：各生成工具映射到正确槽位', () => {
  resetSkillGateForTests()
  const cases = [
    ['music_generation', { prompt: 'x' }, 'music-prompt-writing'],
    ['video_generate', { prompt: 'x' }, 'h3-prompt-writing'],
    ['video_composite', { prompt: 'x' }, 'h3-prompt-writing'],
    ['image_generate_withtxt', { prompt: 'x' }, 'krea2-turbo-writing'],
    ['character_sheet', { filename: 'a', name: 'n', lockedPrompt: 'p' }, 'krea2-turbo-writing'],
    ['image_generate', { prompt: 'x' }, 'krea2-turbo-writing'],
    ['image_generate', { prompt: 'x', filename: '@ref[a.png]' }, 'krea2-edit-writing'],
    ['image_generate', { prompt: 'x', filenames: ['@ref[a.png]', '@ref[b.png]'] }, 'krea2-edit-writing'],
  ]
  for (const [tool, args, skill] of cases) {
    const req = requiredSlotSkill(tool, args)
    assert.equal(req?.skill, skill, `${tool} 应映射到 ${skill}`)
    const verdict = judgeSkillGate(tool, args, base())
    assert.equal(verdict.block, true, `${tool} 未加载时应被拒`)
    assert.ok(verdict.reason.includes(`skill(name="${skill}")`), `${tool} 拒收回执应点名 ${skill}`)
  }
  // 非生成工具不受槽位门禁约束
  for (const tool of ['compose_video', 'render_composition', 'write_storyboard', 'ask_user_choice', 'write_note', 'bash']) {
    assert.equal(judgeSkillGate(tool, {}, base()).block, false, `${tool} 不在槽位门禁内`)
  }
})

test('体裁壳门禁：genre 命中六大体裁时 write_storyboard 必须先加载对应壳', () => {
  resetSkillGateForTests()
  noteIntentGenre('s-gate', 'product')
  const blocked = judgeSkillGate('write_storyboard', {}, base())
  assert.equal(blocked.block, true)
  assert.match(blocked.reason, /skill\(name="product-format-director"\)/u)
  assert.match(blocked.reason, /genre/u)

  noteSkillResult('s-gate', 'product-format-director', true)
  assert.equal(judgeSkillGate('write_storyboard', {}, base()).block, false, '加载体裁壳后放行')

  // 加载失败一次也降级放行
  resetSkillGateForTests()
  noteIntentGenre('s-gate', 'social')
  noteSkillResult('s-gate', 'social-ad-format-director', false)
  assert.equal(judgeSkillGate('write_storyboard', {}, base()).block, false)

  // 六大体裁逐一映射
  for (const [genre, director] of Object.entries(GENRE_DIRECTOR)) {
    resetSkillGateForTests()
    noteIntentGenre('s-gate', genre)
    const v = judgeSkillGate('write_storyboard', {}, base())
    assert.equal(v.block, true, `${genre} 未加载壳应被拒`)
    assert.ok(v.reason.includes(director), `${genre} 应点名 ${director}`)
  }

  // style / none / 缺省不拦
  for (const genre of ['style', 'none', undefined]) {
    resetSkillGateForTests()
    noteIntentGenre('s-gate', genre)
    assert.equal(judgeSkillGate('write_storyboard', {}, base()).block, false)
  }
})

test('知识型 dataviz 前置：data-viz 之外还必须加载 explainer-format-director', () => {
  resetSkillGateForTests()
  noteIntentGenre('s-gate', 'dataviz', 'web-native')
  noteSkillResult('s-gate', 'data-viz-format-director', true)
  const blocked = judgeSkillGate('write_storyboard', {}, base())
  assert.equal(blocked.block, true, '只加载 data-viz 壳仍应被拒')
  assert.match(blocked.reason, /explainer-format-director/u)

  noteSkillResult('s-gate', 'explainer-format-director', true)
  assert.equal(judgeSkillGate('write_storyboard', {}, base()).block, false)
})

test('brand 生成路线下游 executor 门禁：canvas / mixed 需先加载 brand-promo-video-generator', () => {
  resetSkillGateForTests()
  noteIntentGenre('s-gate', 'brand', 'canvas')
  noteSkillResult('s-gate', 'brand-format-director', true)
  const blocked = judgeSkillGate('write_storyboard', {}, base())
  assert.equal(blocked.block, true, 'brand+canvas 缺下游 executor 应被拒')
  assert.match(blocked.reason, /brand-promo-video-generator/u)

  noteSkillResult('s-gate', 'brand-promo-video-generator', true)
  assert.equal(judgeSkillGate('write_storyboard', {}, base()).block, false)

  // web-native 不需要品牌生成 executor
  resetSkillGateForTests()
  noteIntentGenre('s-gate', 'brand', 'web-native')
  noteSkillResult('s-gate', 'brand-format-director', true)
  assert.equal(judgeSkillGate('write_storyboard', {}, base()).block, false)
})

test('social 生成路线下游 executor 门禁：canvas / mixed 需先加载 ugc-selling-video-generator', () => {
  for (const route of ['canvas', 'mixed']) {
    resetSkillGateForTests()
    noteIntentGenre('s-gate', 'social', route)
    noteSkillResult('s-gate', 'social-ad-format-director', true)
    const blocked = judgeSkillGate('write_storyboard', {}, base())
    assert.equal(blocked.block, true, `social+${route} 缺下游 executor 应被拒`)
    assert.match(blocked.reason, /ugc-selling-video-generator/u)

    noteSkillResult('s-gate', 'ugc-selling-video-generator', true)
    assert.equal(judgeSkillGate('write_storyboard', {}, base()).block, false)
  }

  // web-native 不需要 UGC executor
  resetSkillGateForTests()
  noteIntentGenre('s-gate', 'social', 'web-native')
  noteSkillResult('s-gate', 'social-ad-format-director', true)
  assert.equal(judgeSkillGate('write_storyboard', {}, base()).block, false)
})

test('genre 解析：显式参数优先、字段回退、中文值归一化', () => {
  assert.equal(normalizeGenre('product'), 'product')
  assert.equal(normalizeGenre('产品讲解'), 'product')
  assert.equal(normalizeGenre('品牌宣传'), 'brand')
  assert.equal(normalizeGenre('社媒广告'), 'social')
  assert.equal(normalizeGenre('科普讲解'), 'explainer')
  assert.equal(normalizeGenre('数据可视化'), 'dataviz')
  assert.equal(normalizeGenre('短剧'), 'drama')
  assert.equal(normalizeGenre('风格链：3D 动画'), 'style')
  assert.equal(normalizeGenre('none'), 'none')
  assert.equal(normalizeGenre('abc'), undefined)

  assert.equal(intentGenreOfArgs({ genre: 'brand', fields: '[]' }), 'brand')
  assert.equal(intentGenreOfArgs({ fields: JSON.stringify([{ key: 'genre', label: '体裁', value: '产品' }]) }), 'product')
  assert.equal(intentGenreOfArgs({ fields: JSON.stringify([{ key: 'form', label: '体裁', value: '科普' }]) }), 'explainer')
  assert.equal(intentGenreOfArgs({ fields: '[]' }), undefined)
  assert.equal(skillNameOfArgs({ name: ' voiceover-writing ' }), 'voiceover-writing')
  assert.equal(skillNameOfArgs({}), undefined)
})

test('意图卡回执 mustLoadLines：点名称体裁壳与全部槽位 skill，路线有提示', () => {
  const product = mustLoadLines('product', 'canvas').join('\n')
  assert.match(product, /product-format-director/u)
  assert.match(product, /必须加载/u)
  for (const skill of ['krea2-turbo-writing', 'krea2-edit-writing', 'h3-prompt-writing', 'voiceover-writing', 'music-prompt-writing']) {
    assert.ok(product.includes(skill), `mustLoadLines 缺 ${skill}`)
  }
  const dataviz = mustLoadLines('dataviz', 'web-native').join('\n')
  assert.match(dataviz, /data-viz-format-director/u)
  assert.match(dataviz, /explainer-format-director/u, 'dataviz 回执必须点名 explainer 前置')
  const brandCanvas = mustLoadLines('brand', 'canvas').join('\n')
  assert.match(brandCanvas, /brand-promo-video-generator/u, 'brand+canvas 回执必须点名下游 executor')
  assert.match(brandCanvas, /step-cards\.md/u, '回执必须提醒落地后读 step-cards')
  const socialMixed = mustLoadLines('social', 'mixed').join('\n')
  assert.match(socialMixed, /ugc-selling-video-generator/u, 'social+mixed 回执必须点名 UGC executor')
  const socialWeb = mustLoadLines('social', 'web-native').join('\n')
  assert.doesNotMatch(socialWeb, /ugc-selling-video-generator/u, 'social+web-native 不强制 UGC 生成 executor')
  const style = mustLoadLines('style', 'web-native').join('\n')
  assert.match(style, /未声明六大体裁/u)
  assert.doesNotMatch(style, /code-driven-explainer|manifest\.json|remotion/iu, '已退出的 Remotion 技能/路线不得再出现在加载回执里')
})

test('接线守卫：门禁挂在 pre-execute 且在阶段预算之前；post-execute 记 skill 结果与 genre', () => {
  const policy = readFileSync(join(ROOT, 'src/bash-command-policy.ts'), 'utf8')
  const gateIdx = policy.indexOf('judgeSkillGate(exec.name')
  const budgetIdx = policy.indexOf('judgeStageBudget(exec.name')
  assert.ok(gateIdx > 0, 'bash-command-policy.ts 未接 judgeSkillGate')
  assert.ok(budgetIdx > gateIdx, 'skill 门禁必须在阶段预算之前（被门禁拒收的调用不扣预算）')
  assert.match(policy, /noteSkillResult\(sessionKey, skillName, !isError\)/u, 'post-execute 必须记录 skill 加载结果')
  assert.match(policy, /noteIntentGenre\(sessionKey, intentGenreOfArgs\(exec\.arguments\), intentRouteOfArgs\(exec\.arguments\)\)/u, 'confirm_intent_card 成功必须记录 genre + route')
  assert.match(policy, /finishSkillLoadTiming\(sessionKey\)/u, '必须记录 skill 加载耗时（墙钟豁免）')

  const tools = readFileSync(join(ROOT, 'src/host-tools.ts'), 'utf8')
  assert.match(tools, /genre: \{\s*\n\s*type: 'string' as const,/u, 'confirm_intent_card 缺 genre 参数')
  assert.match(tools, /mustLoadLines\(intentGenreOfArgs\(a\), declaredRoute\)/u, '意图卡回执未接 mustLoadLines')
  for (const [tool, skill] of [
    ['tts_narration', 'voiceover-writing'],
    ['tts_voiceover', 'voiceover-writing'],
    ['music_generation', 'music-prompt-writing'],
    ['video_generate', 'h3-prompt-writing'],
    ['video_composite', 'h3-prompt-writing'],
    ['image_generate', 'krea2-turbo-writing'],
    ['image_generate_withtxt', 'krea2-turbo-writing'],
    ['character_sheet', 'krea2-turbo-writing'],
  ]) {
    const idx = tools.indexOf(`name: '${tool}'`)
    assert.ok(idx > 0, `缺少工具 ${tool}`)
    const window = tools.slice(idx, idx + 4000)
    assert.ok(window.includes(skill), `${tool} 描述缺少「必须先加载 ${skill}」硬措辞`)
    assert.match(window, /宿主拒收|会被宿主拒收/u, `${tool} 描述必须说明未加载会被宿主拒收`)
  }
})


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

const execOf = (name, args, id = 's-gate-wire') => ({
  name,
  arguments: args,
  agent: { session: { header: { agentPreset: 'canvas', id, cwd: '/tmp' } } },
})

const okResult = { isError: false, content: [{ type: 'text', text: 'ok' }] }

test('接线行为：pre-execute 拒未加载 skill 的生成调用，加载成功后放行；genre 驱动 write_storyboard 门禁', async () => {
  resetSkillGateForTests()
  resetStageBudgetForTests()
  const handlers = captureHandlers()
  const pre = handlers.get('tools/pre-execute')
  const post = handlers.get('tools/post-execute')
  const accept = async () => ({ kind: 'accept' })

  // 意图卡确认并记录 genre=product
  const confirmExec = execOf('confirm_intent_card', { genre: 'product', fields: '[]' })
  assert.equal((await pre(confirmExec, accept)).kind, 'accept')
  await post(confirmExec, okResult, accept)
  assert.equal(skillGateSnapshot('s-gate-wire').genre, 'product')

  // 生成工具未加载槽位 skill ⇒ pre-execute 直接拒收（不派发）
  const ttsExec = execOf('tts_narration', { text: 'x' })
  const denied = await pre(ttsExec, accept)
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /skill\(name="voiceover-writing"\)/u)

  // 加载 skill ⇒ 成功记账；生成调用放行
  const loadExec = execOf('skill', { name: 'voiceover-writing' })
  assert.equal((await pre(loadExec, accept)).kind, 'accept')
  await post(loadExec, okResult, accept)
  assert.deepEqual(skillGateSnapshot('s-gate-wire').loaded, ['voiceover-writing'])
  assert.equal((await pre(ttsExec, accept)).kind, 'accept')
  assert.equal(stageBudgetSnapshot('s-gate-wire').knowledgeReads, 0, 'skill 加载不占分册额度')

  // 体裁壳未加载 ⇒ write_storyboard 被拒；加载后放行
  const sbExec = execOf('write_storyboard', {})
  const sbDenied = await pre(sbExec, accept)
  assert.equal(sbDenied.kind, 'deny')
  assert.match(sbDenied.reason, /product-format-director/u)
  const shellExec = execOf('skill', { name: 'product-format-director' })
  assert.equal((await pre(shellExec, accept)).kind, 'accept')
  await post(shellExec, okResult, accept)
  assert.equal((await pre(sbExec, accept)).kind, 'accept')

  // skill 加载失败 ⇒ 记账 failed，对应生成调用放行（不卡死）
  const badSkill = execOf('skill', { name: 'h3-prompt-writing' })
  await post(badSkill, { isError: true, content: [{ type: 'text', text: 'unknown skill' }] }, accept)
  assert.equal((await pre(execOf('video_generate', { prompt: 'x' }), accept)).kind, 'accept')
})
