/**
 * CV-521（REQ-043 阶段 A4）：重写环节的**纯函数**直连（不起 Host、不打模型）。
 *
 * 守的东西（方案 §5 关键纪律）：
 * - 指令里必须出现母语三字段 / 选项的中文语义 / 参考素材编号 / 护栏句原文 / 一次性要求；
 * - 解析必须认「模型实际会写的样子」（代码围栏、`## ` 装饰、段名与正文同行），
 *   但**不合格就 null** —— 绝不把散文当六段；
 * - 解析成功必须补系统护栏句（写路径强制，不在 compose 里偷偷补）；
 * - `markBriefSynced` 只动同步标记与 `forwards`，绝不动 `prompt`。
 *
 * 反向变异锚（改了就必红）：
 * ① 去掉 `upgradeGuardSpec` → 「reply 无护栏句也补上」必红；
 * ② `parseBriefRewriteReply` 对 `summary` / `description` 的空判定放行 → 「纯散文 → null」必红；
 * ③ `lookInstructionLines` 按 `FILM_PACES.name` 匹配 → 「节奏按 en 反查」必红；
 * ④ `markBriefSynced` 不清 `forwards` → 「一次性要求被清掉」必红。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  briefRewriteMessages,
  lookInstructionLines,
  parseBriefRewriteReply,
  referenceCountsOf,
  resolveRewriteRoute,
  rewriteVideoBrief,
} from '../lib/brief-rewrite.js'
import { markBriefSynced, briefOf, briefRevOf, isBriefStale } from '../lib/native-brief.js'
import { guardSentences, promptRevOf } from '../lib/prompt-spec.js'
// 错误码注册表在 `errors/catalog.ts` 的模块副作用里建起来（插件入口才 import 它）——
// 单测里要断言「抛的是 CS-USER-ERR 而不是裸 Error」，就必须自己触发这次注册。
import '../lib/errors/catalog.js'

const BRIEF = {
  v: 1,
  scene: '雨夜的旧公寓客厅，暖黄台灯，窗外霓虹在湿玻璃上晕开',
  cameraText: '镜头缓慢推近到女主角侧脸',
  audio: '只剩雨声与她的一次呼吸',
  acceptance: ['霓虹要在人物侧脸留下青色边缘光'],
  look: {
    styleId: 'cinematic',
    rig: { body: 'ARRI Alexa LF', lens: '阿莱大师定焦', focal: '50mm', aperture: 'f/2' },
    moves: ['slowzoomin', 'handheld'],
    pace: 'Dynamic',
  },
  sourceShotId: 'S1-Sh1',
  forwards: '把台灯换成暖白色的旧煤油灯',
}

/** 一份「模型正常返回」的六段（含护栏句，逐字）。 */
const SIX = [
  'subject_definitions:',
  '<Subject 1> is the woman in the rain-lit apartment.',
  '',
  'summary:',
  '[reference generation] A slow push-in on a woman at a window in the rain.',
  '',
  'retention_analysis:',
  '<Subject 1> (appears in [Shot 1]): fully_preserved - her look stays as described.',
  '',
  'detailed_description:',
  guardSentences('16:9'),
  'The target video is in a cinematic, low-saturation teal-and-orange style with fine film grain.',
  '[Shot 1] The scene opens in an old apartment living room at night, rain streaking the glass...',
  '',
  'overall_soundscape:',
  'Steady rain against the window and one measured breath.',
  '',
  'non_diegetic_music:',
  'A sparse, low sustained cello note.',
].join('\n')

test('指令里母语 / 选项 / 素材 / 护栏句 / 一次性要求全部到位', () => {
  const { system, user } = briefRewriteMessages({
    brief: BRIEF,
    currentPrompt: 'subject_definitions:\n<Subject 1> is the woman.',
    refs: { images: 2, videos: 0, audios: 1 },
  })
  // 六段契约在 system 里，段名逐条出现
  for (const name of [
    'subject_definitions',
    'summary',
    'retention_analysis',
    'detailed_description',
    'overall_soundscape',
    'non_diegetic_music',
  ]) {
    assert.ok(system.includes(name), `system 缺段名 ${name}`)
  }
  // 母语原文逐字进 user（不做翻译、不改写）
  assert.ok(user.includes(BRIEF.scene))
  assert.ok(user.includes(BRIEF.cameraText))
  assert.ok(user.includes(BRIEF.audio))
  assert.ok(user.includes(BRIEF.acceptance[0]))
  // 一次性要求单独成节且被标成最高优先级
  assert.match(user, /用户本次的修改要求（最高优先级）/)
  assert.ok(user.includes(BRIEF.forwards))
  // 选项：风格中文语义 + 运镜英文名 + 摄像机四轴
  assert.match(user, /电影质感/)
  assert.match(user, /Slow Zoom In, Handheld/)
  // 摄像机四轴带轴名：可部分填充 ⇒ 位置不再表达语义，只有轴名能说清。
  assert.ok(user.includes('摄像机：机身 ARRI Alexa LF · 镜头 阿莱大师定焦 · 焦距 50mm · 光圈 f/2'),
    '摄像机指令行必须带轴名（相机/焦段这类旧词已退役）')
  // 参考素材编号范围（没有视频 ⇒ 明确禁止 <Video N>）
  assert.match(user, /参考图 2 张/)
  assert.match(user, /不要出现 <Video N>/)
  assert.ok(user.includes(guardSentences('16:9')), '护栏句必须逐字出现在 user 里')
  // 现有英文原样带上（重写是改写不是重写编号）
  assert.ok(user.includes('<Subject 1> is the woman.'))
})

test('空选项一律写「跟随正文」，不发明约束', () => {
  const lines = lookInstructionLines({})
  assert.equal(lines.length, 4)
  for (const line of lines) assert.match(line, /跟随正文/)
})

/**
 * 2026-12-14 验收问题 ①：母语「运镜」与「运镜」选项抢同一件事。
 * 真机现象：选了左摇/焦点转移，成片还是「缓慢推进」—— 因为两条互斥要求同时给了
 * 模型，且 system 里没有优先级。
 */
test('冲突优先级：选了运镜选项 ⇒ 母语运镜降级为「细节补充」+ system 有第 8 条', () => {
  const { system, user } = briefRewriteMessages({
    brief: BRIEF,
    currentPrompt: '',
    refs: { images: 1, videos: 0, audios: 0 },
  })
  // 母语原文仍然带上（它是细节来源），但标签要说明谁说了算
  assert.ok(user.includes(BRIEF.cameraText), '母语运镜原文不许丢')
  assert.match(user, /运镜描述（母语原文；机位动作以「结构化选项」的运镜为准/, '选了选项就必须改标签')
  // 反向变异锚：删掉第 8 条 → 这里必红
  assert.match(system, /8\. 结构化选项（风格 \/ 摄像机 \/ 运镜 \/ 节奏）与母语描述冲突时，以选项为准/)
  // 没选运镜 ⇒ 老标签原样（母语就是唯一来源，别加"以选项为准"这种空话）
  const plain = briefRewriteMessages({
    brief: { ...BRIEF, look: { ...BRIEF.look, moves: [] } },
    currentPrompt: '',
    refs: { images: 1, videos: 0, audios: 0 },
  })
  assert.match(plain.user, /^运镜描述：镜头缓慢推近到女主角侧脸$/m, '没选选项时标签不许变')
  assert.match(plain.user, /运镜：跟随正文/)
})

test('节奏按 en 反查（brief.pace 存的是官方英文名，不是中文名）', () => {
  const lines = lookInstructionLines({ pace: 'Dynamic', styleId: 'no-such-style' })
  assert.match(lines[3], /动感（Dynamic）/)
  // 未知 id 原样回显，不静默丢掉用户的选项
  assert.match(lines[0], /no-such-style/)
})

test('正常六段 → 解析成功且护栏句就位', () => {
  const reply = parseBriefRewriteReply(SIX, '16:9')
  assert.notEqual(reply, null)
  assert.ok(reply.prompt.startsWith('subject_definitions:'), reply.prompt.slice(0, 40))
  const spec = reply.spec
  // parse 把护栏句剥离进 `guard` 键（`description` 里不再重复）——
  // 但**组装文本**里它必须是 `detailed_description` 段体的第一句（发送形态）。
  assert.equal(spec.guard, guardSentences('16:9'))
  assert.ok(!(spec.description ?? '').startsWith('The target video is in 16:9'), 'description 里不该重复护栏句')
  const descBlock = reply.prompt.split('\n\n').find(block => block.startsWith('detailed_description:')) ?? ''
  // 发送形态与现状一致：护栏句熔在段体首行的最前（compose 补一个空格接正文），
  // 不额外占一行 —— 与生产里既有的六段文本逐字节同构。
  assert.ok(descBlock.split('\n')[1]?.startsWith(guardSentences('16:9')) === true,
    `护栏句必须是段体首行开头：${descBlock.slice(0, 160)}`)
  // 段序与契约一致
  const order = ['subject_definitions', 'summary', 'retention_analysis', 'detailed_description', 'overall_soundscape', 'non_diegetic_music']
  const heads = reply.prompt.split('\n').filter(line => /^[a-z_]+:$/u.test(line))
  assert.deepEqual(heads, order.map(name => `${name}:`))
})

test('代码围栏 / Markdown 装饰 / 段名与正文同行都能认回来', () => {
  const messy = [
    '好的，下面是重写后的提示词：',
    '```',
    '## subject_definitions',
    '<Subject 1> is the woman.',
    '',
    '**summary**: [reference generation] A slow push-in.',
    '',
    '### retention_analysis',
    '<Subject 1>: fully_preserved - unchanged.',
    '',
    '## detailed_description',
    '[Shot 1] Rain streaks the glass as she turns.',
    '',
    '## overall_soundscape',
    'Steady rain.',
    '',
    '## non_diegetic_music',
    'Low cello.',
    '```',
  ].join('\n')
  const reply = parseBriefRewriteReply(messy, '9:16')
  assert.notEqual(reply, null)
  // 护栏句是**补**上的（模型没写），且用的是项目画幅
  assert.equal(reply.spec.guard, guardSentences('9:16'))
  assert.match(reply.spec.summary ?? '', /reference generation/)
})

test('缺 detailed_description 或只是散文 → null（不许退化成直传）', () => {
  const noDescription = SIX.split('\n\n').filter(block => !block.startsWith('detailed_description:')).join('\n\n')
  assert.equal(parseBriefRewriteReply(noDescription), null)
  assert.equal(parseBriefRewriteReply('这是一段看起来像提示词的散文，没有任何段名。'), null)
  assert.equal(parseBriefRewriteReply(''), null)
})

test('markBriefSynced：写同步标记 + 清一次性要求 + 不动 prompt', () => {
  const raw = JSON.stringify({
    tool: 'video_generate',
    prompt: 'OLD ENGLISH PROMPT',
    promptRev: 'deadbeef',
    brief: { ...BRIEF, briefRev: 'r1', syncedRev: 'r0' },
  })
  // 改一句母语 ⇒ 英文过期（同链对比：syncedRev 停在 r0）
  const dirty = raw.replace(BRIEF.scene, `${BRIEF.scene}，多加一只猫`)
  assert.equal(isBriefStale(dirty), true)
  const stale = briefOf(dirty)
  // 重写方回传的是**它算出来的**指纹（`briefRevOf(brief)`），不是 brief 里存着的旧
  // `briefRev`（那是上一次写回时留下的）—— 这段差值正是 `syncedRev` 存在的理由。
  const rewrittenRev = briefRevOf(stale)
  const synced = markBriefSynced(dirty, rewrittenRev)
  assert.notEqual(synced, null)
  const after = briefOf(synced)
  assert.equal(after.syncedRev, rewrittenRev)
  assert.equal(after.forwards, undefined, 'forwards 是用一次就该清掉的要求')
  assert.equal(isBriefStale(synced), false, '同一条链上刚同步过就不该判过期')
  // 竞态：重写期间用户又改了母语 ⇒ 回传的旧指纹不该把新英文标成「已同步」
  const raced = markBriefSynced(dirty, rewrittenRev)
  const editedAgain = raced.replace('多加一只猫', '多加一只黑猫')
  assert.equal(isBriefStale(editedAgain), true)
  // 其余键逐字不动（markBriefSynced 不是「重写 prompt」的通道）
  assert.equal(JSON.parse(synced).prompt, 'OLD ENGLISH PROMPT')
  assert.equal(JSON.parse(synced).promptRev, 'deadbeef')
  // 无 brief 的参数放弃写入
  assert.equal(markBriefSynced(JSON.stringify({ prompt: 'x' }), 'r2'), null)
})

test('referenceCountsOf：数组优先、单文件名算一张、非字符串不计', () => {
  assert.deepEqual(referenceCountsOf({}), { images: 0, videos: 0, audios: 0 })
  assert.deepEqual(
    referenceCountsOf({ filenames: ['a.png', 'b.png', ''], videoRefs: ['v.mp4'], audioRefs: [] }),
    { images: 2, videos: 1, audios: 0 },
  )
  // 首尾帧形态：filename + filenameTail 各算一张
  assert.deepEqual(referenceCountsOf({ filename: 'first.png', filenameTail: 'last.png' }), { images: 2, videos: 0, audios: 0 })
  assert.deepEqual(referenceCountsOf(null), { images: 0, videos: 0, audios: 0 })
})

/* ===================== 路由选择与整条重写流程（假 ctx） ===================== */

/** 假 Host ctx：只提供 `llm` 与 `agentDefaultModel` 两个面（够跑完整重写）。 */
function fakeCtx({ selection, models, reply, fail }) {
  const calls = []
  // 与真机一致：canvas-studio 用 `ctx.get('llm')` 显式反射取（属性访问受 inject 守卫）。
  const llm = {
    listProviders: () => Object.keys(models).map(id => ({ id, name: id })),
    listModels: async (provider) => (models[provider] ?? []).map(id => ({ id, name: id })),
    stream: (options) => {
      calls.push(options)
      return (async function* () {
        if (fail !== undefined) {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: fail.code, message: fail.message } } }
          return
        }
        // 故意劈成两段：真实流是逐 token 的，拼接逻辑必须扛得住
        yield { type: 'text-delta', index: 0, text: reply.slice(0, Math.floor(reply.length / 2)) }
        yield { type: 'text-delta', index: 0, text: reply.slice(Math.floor(reply.length / 2)) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const ctx = {
    llm,
    get: (name) => {
      if (name === 'agentDefaultModel') return { currentSelection: () => selection }
      if (name === 'llm') return llm
      return undefined
    },
    calls,
  }
  return ctx
}

test('路由：优先用用户在用的模型（不是目录第一行）', async () => {
  const ctx = fakeCtx({
    selection: { provider: 'canvas-studio-gateway', model: 'deepseek-flash' },
    models: { 'canvas-studio-gateway': ['agnes-flash', 'deepseek-flash'] },
    reply: SIX,
  })
  const route = await resolveRewriteRoute(ctx)
  assert.equal(route.source, 'default-selection')
  assert.equal(route.model, 'deepseek-flash')
})

test('路由：listModels advisory 假阴性（已注册 provider 报空表）⇒ 仍用 agent 当前模型（CV-521 真机回归）', async () => {
  // 真机成因：pi-ai adapter 在凭证未随本次调用解析时 listModels 返回 []
  // （llm-pi-ai/adapter.ts:295-308），但 provider 真实注册、agent 正在用 deepseek-flash
  // 出片。旧实现把 advisory 空表当「没有可用模型」，重写恒报 CS-USER-ERR。
  const ctx = fakeCtx({
    selection: { provider: 'canvas-studio-gateway', model: 'deepseek-flash' },
    models: { 'canvas-studio-gateway': [] }, // provider 注册了，但 advisory 报空
    reply: SIX,
  })
  const route = await resolveRewriteRoute(ctx)
  assert.equal(route.source, 'default-selection', 'provider 已注册 ⇒ 直接用 agent 模型，不被 advisory 空表误杀')
  assert.deepEqual([route.provider, route.model], ['canvas-studio-gateway', 'deepseek-flash'])
})

test('路由：默认模型不可用 → 退注册路由首个模型（不静默失败）', async () => {
  const ctx = fakeCtx({
    selection: { provider: 'canvas-studio-gateway', model: 'removed-model' },
    models: { workbuddy: ['glm-5.3'] },
    reply: SIX,
  })
  const route = await resolveRewriteRoute(ctx)
  assert.equal(route.source, 'first-routable')
  assert.deepEqual([route.provider, route.model], ['workbuddy', 'glm-5.3'])
})

test('路由：selection provider 未注册 ⇒ 不硬用，退其他档（不静默失败）', async () => {
  // providers.includes 这道闸必须留着：agent 选了一个没注册的 provider 时不能硬发。
  const ctx = fakeCtx({
    selection: { provider: 'ghost-provider', model: 'm' },
    models: { workbuddy: ['glm-5.3'] },
    reply: SIX,
  })
  const route = await resolveRewriteRoute(ctx)
  assert.equal(route.source, 'first-routable')
  assert.deepEqual([route.provider, route.model], ['workbuddy', 'glm-5.3'])
})

test('整条重写：调模型 → 解析六段 → 回传 promptRev / briefRev', async () => {
  const ctx = fakeCtx({
    selection: { provider: 'canvas-studio-gateway', model: 'deepseek-flash' },
    models: { 'canvas-studio-gateway': ['deepseek-flash'] },
    reply: SIX,
  })
  const result = await rewriteVideoBrief(ctx, {
    brief: { ...BRIEF, briefRev: 'r1', syncedRev: 'r0' },
    currentPrompt: 'subject_definitions:\n<Subject 1> is the woman.',
    refs: { images: 1, videos: 0, audios: 0 },
  })
  assert.equal(result.promptRev, promptRevOf(result.prompt))
  assert.equal(result.briefRev, briefRevOf(BRIEF))
  assert.equal(result.spec.guard, guardSentences('16:9'))
  assert.deepEqual([result.provider, result.model], ['canvas-studio-gateway', 'deepseek-flash'])
  // 请求确实带上了 system（六段契约）与 user（母语意图）
  const sent = ctx.calls[0]
  assert.match(sent.system, /subject_definitions/)
  assert.match(sent.messages[0].content[0].text, /雨夜的旧公寓客厅/)
  assert.equal(sent.temperature, 0.4)
})

test('整条重写：模型报错 / 回复不合格 ⇒ 抛 CS-USER-ERR（不发请求、不扣积分）', async () => {
  const failing = fakeCtx({
    selection: { provider: 'p', model: 'm' },
    models: { p: ['m'] },
    reply: SIX,
    fail: { code: 'RATE_LIMIT', message: 'slow down' },
  })
  await assert.rejects(
    () => rewriteVideoBrief(failing, { brief: BRIEF, currentPrompt: '', refs: { images: 0, videos: 0, audios: 0 } }),
    (error) => error.code === 'CS-USER-ERR' && /不扣生成积分/.test(error.message),
  )
  const junk = fakeCtx({
    selection: { provider: 'p', model: 'm' },
    models: { p: ['m'] },
    reply: '当然可以！下面是你要的提示词：一个雨夜的房间……',
  })
  await assert.rejects(
    () => rewriteVideoBrief(junk, { brief: BRIEF, currentPrompt: '', refs: { images: 0, videos: 0, audios: 0 } }),
    (error) => error.code === 'CS-USER-ERR' && /六段格式/.test(error.message),
  )
  // 「没有可用模型」= 三档全空：selection 的 provider 未注册 + 无任何已注册路由。
  // 注意 models:{p:[]}（provider 注册但 advisory 空表）不能再用来测这个 —— 新规则
  // 下它命中第 1 档直接用 agent 模型（advisory 假阴性，正是 2026-12-14 真机 bug）。
  const none = fakeCtx({ selection: { provider: 'ghost', model: 'm' }, models: {}, reply: SIX })
  await assert.rejects(
    () => rewriteVideoBrief(none, { brief: BRIEF, currentPrompt: '', refs: { images: 0, videos: 0, audios: 0 } }),
    (error) => {
      assert.ok(/没有可用的文本模型/.test(error.message))
      // 反向变异锚：逐档诊断是**排查期**的临时后缀，只能留在 detail / host 日志里。
      // 有人把它拼回 userMessage ⇒ 用户会在错误卡上看到 `[诊断: ① listProviders() …]`，必红。
      assert.ok(!/诊断/.test(error.message), '诊断不得出现在用户可见文案里（响应体只取 userMessage）')
      assert.ok(/诊断/.test(error.devMessage ?? ''), '诊断仍要留在 detail（⇒ devMessage），便于真机排查')
      return true
    },
  )
})

test('路由诊断：diag 收集器逐档记录判定过程（真机排查用，detail 透出依赖它）', async () => {
  const diag = []
  // 无 provider 注册 ⇒ 第一句话就要说明 listProviders 结果，方便定位闸口。
  const empty = fakeCtx({ selection: { provider: 'canvas-studio-gateway', model: 'deepseek-flash' }, models: {}, reply: SIX })
  assert.equal(await resolveRewriteRoute(empty, diag), null)
  assert.ok(diag.some(line => /① listProviders\(\)/.test(line)), '必须记录 listProviders 结果')
  // provider 已注册但 advisory 空表 + agent 选择命中 ⇒ 诊断要记下「该 provider 已注册? true」。
  const diag2 = []
  const hit = fakeCtx({
    selection: { provider: 'canvas-studio-gateway', model: 'deepseek-flash' },
    models: { 'canvas-studio-gateway': [] },
    reply: SIX,
  })
  const route = await resolveRewriteRoute(hit, diag2)
  assert.equal(route.source, 'default-selection')
  assert.ok(diag2.some(line => /已注册\? true/.test(line)), '必须记录第一档的 provider 注册判定')
  assert.ok(diag2.some(line => /命中第一档/.test(line)), '必须记录命中档位')
})

test('路由诊断：llm 服务取不到时直说「undefined」，不吞成模糊 TypeError（真机 inject 缺失回归）', async () => {
  // 真机 2026-12-14 根因：canvas-studio 的 inject 不含 llm，`ctx.llm` 属性访问被
  // cordis 拦成「cannot get property "llm" without inject」。改用 ctx.get('llm') 后，
  // 万一服务仍未就绪，诊断要明确记录，而不是让 listProviders 抛一个看不懂的 TypeError。
  const noLlm = {
    get: (name) => (name === 'agentDefaultModel' ? { currentSelection: () => ({}) } : undefined),
  }
  const diag = []
  assert.equal(await resolveRewriteRoute(noLlm, diag), null)
  assert.ok(diag.some(line => /ctx\.get\('llm'\) => undefined/.test(line)), '必须记录 llm 服务未就绪')
})

test('源码守卫：llm 一律走 ctx.get(\'llm\')，不得回退到 ctx.llm 属性访问（inject 守卫会拦）', () => {
  const src = readFileSync(new URL('../src/brief-rewrite.ts', import.meta.url), 'utf8')
  // 去掉注释行，避免注释里解释用的 ctx.llm 误报。
  const codeOnly = src
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n')
  assert.ok(!/ctx\.llm\b/.test(codeOnly), '代码里不得出现 ctx.llm 属性访问（canvas-studio 未 inject llm）')
  assert.ok(/ctx\.get\('llm'\)/.test(codeOnly), "必须用 ctx.get('llm') 显式取 llm 服务")
})
