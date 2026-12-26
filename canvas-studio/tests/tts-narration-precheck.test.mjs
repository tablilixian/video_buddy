/**
 * TTS 合成前预检（CV-500 B2-2 → CV-502 S5 校准）：超时长要在**花钱之前**拒，但不许误拒。
 *
 * ## 两代病灶
 *
 * - 2026-12-03（B2-2 的由来）：26.2s 旁白配 20s 总长 —— 合成完才在混音 / 交付阶段被拒，
 *   两段额度花了、两张音频卡落了。所以预检必须在任何 synthesize 之前。
 * - 2026-12-04（会话 ca6489da，S5 的由来）：估算按 4 字/秒，而该音色实测 **6.85 字/秒** ——
 *   373 字被估成 95.5s 拒掉（实际约 55s，放得进 60s）；带 `speed: 1.2` 提交仍按原速拒；
 *   拒收回执给的「拆成 2 次调用」成了绕过口径，两批合计 330 字超过上限 231 字照过。
 *
 * ## 判据（拍板 D4）
 *
 * - 估算语速：**优先用本项目已合成配音的实测值**，没有样本用默认 5 字/秒；估算**乘 speed**。
 * - 三档：估算 ≤ 目标放行；超出 **15% 以内放行带警告**；超过 15% 才拒。
 * - 拒收 ⇒ `CS-AGENT-FIX`（F2：agent 自愈类，不再画成用户红错），且 `synthesize` 调用次数必须是 **0**。
 * - 拆批不放宽预算：一次拒收之后，同一项目同一目标的后续批次**合计**受同一上限约束；
 *   写了 `shotRef` 的段同一镜以最新一次计（重配不重复累计）。
 *
 * 定向跑：node --test tests/tts-narration-precheck.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const {
  NARRATION_BUDGET_LEDGER_TTL_MS,
  NARRATION_BUDGET_TOLERANT_RATIO,
  NARRATION_CHARS_PER_SECOND,
  estimateNarration,
  generateNarration,
  judgeNarrationBudget,
  measureNarrationCps,
  readMeasuredNarrationCps,
  resetNarrationBudgetLedger,
} = await import(resolve(HERE, '../lib/narration.js'))

/**
 * 假合成器：记录调用次数。`cps` 给了 ⇒ 时长 = 字数 / cps（与预算判定同一口径，
 * 拆批台账用的就是这些真值）；缺省固定 1.5s。
 */
function harness(options = {}) {
  const calls = []
  return {
    calls,
    deps: {
      synthesize: async (params) => {
        calls.push(params.text)
        const duration = typeof options.cps === 'number' ? params.text.length / options.cps : 1.5
        return { nodeId: `n${String(calls.length)}`, url: `http://x/${String(calls.length)}.mp3`, filename: `${String(calls.length)}.mp3`, duration, warnings: [] }
      },
      resolveHandle: async () => 'handle-1',
      ...(typeof options.measuredCps === 'number' ? { measureCharsPerSecond: async () => options.measuredCps } : {}),
    },
  }
}

const chars = (n) => '字'.repeat(n)
/** 英文样本：908 个非空白字符（真机英文 60s 稿被按中文 5 字/秒误估成 181s）。 */
const english908 = Array.from({ length: 908 }, (_, i) => 'abcdefghij'[i % 10]).join('')

// ── 估算口径 ──

test('S5 估算口径：默认 5 字/秒 + 段间隔；speed 按倍率折算；实测语速优先', () => {
  assert.equal(NARRATION_CHARS_PER_SECOND, 5)
  const single = estimateNarration({ texts: [chars(8)] })
  assert.equal(single.totalSeconds, 1.6, '8 字 ÷ 5 字/秒')
  assert.equal(single.charsPerSecond, 5)
  // 两段各 4 字 + 一段间隔 ⇒ 1.6s + 0.5s
  const two = estimateNarration({ texts: [chars(4), chars(4)], gapSeconds: 0.5 })
  assert.equal(two.perLineSeconds.length, 2)
  assert.equal(two.totalSeconds, 2.1)
  assert.equal(two.totalChars, 8)
  assert.equal(two.gapSecondsTotal, 0.5)

  // speed：1.2 倍速 ⇒ 同样的字只占 1/1.2 的时间（真机：带 speed 1.2 提交仍被按原速拒）
  const sped = estimateNarration({ texts: [chars(373)], speed: 1.2 })
  assert.equal(sped.charsPerSecond, 6)
  assert.equal(sped.totalSeconds, 62.17)

  // 实测语速：真机那条音色 6.85 字/秒 ⇒ 373 字约 54.5s，放得进 60s
  const measured = estimateNarration({ texts: [chars(373)], charsPerSecond: 6.85 })
  assert.equal(measured.totalSeconds, 54.45)
  // 非法 speed（0 / NaN / 负数）按 1 算，不许把估算变成 0 秒或 Infinity
  for (const speed of [0, Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    assert.equal(estimateNarration({ texts: [chars(10)], speed }).totalSeconds, 2, `speed=${String(speed)} 应按 1 算`)
  }
})

test('2026-12-25 英文按等效字数估算：908 字符不再被按中文 5 字/秒误估成 181s', async () => {
  const { speechEffectiveChars } = await import(resolve(HERE, '../lib/duration-policy.js'))
  assert.equal(speechEffectiveChars('中文四字'), 4, '中文沿用原字符数口径')
  assert.equal(speechEffectiveChars('abcdefghij'), 3.33, '纯拉丁按非空白字符 ÷3（保留两位小数）')
  assert.equal(speechEffectiveChars('你好 world'), 8, '混排含中文时沿用原口径，行为不变')

  const est = estimateNarration({ texts: [english908] })
  assert.equal(est.totalSeconds, Number((908 / 3 / 5).toFixed(2)), '908 字符 ≈ 302.67 等效字 ÷ 5 字/秒 ≈ 60.5s')
  const verdict = judgeNarrationBudget({ texts: [english908], targetSeconds: 60 })
  assert.equal(verdict.ok, true, '英文 60s 稿不应被误拒（旧口径 181.6s 会拒）')
  assert.equal(verdict.tier, 'tolerant', '60.5s 略超 60s 仅宽容放行（与中文同口径），不是拒收')
  assert.ok(verdict.maxChars > 800, `英文原文字符预算应换算成约 900 字符，实得 ${String(verdict.maxChars)}`)

  // 实测语速样本：英文节点按等效字数 / 秒计算，不被中文 5 字/秒口径拉偏
  const clip = (text, duration) => ({ kind: 'audio', toolName: 'tts_voiceover', lyrics: text, duration })
  const cps = measureNarrationCps([clip(english908, 60), clip(english908, 62), clip(english908, 58)])
  assert.ok(cps !== undefined && cps > 4.5 && cps < 5.5, `英文实测等效字/秒应落在中文区间附近，实得 ${String(cps)}`)
})

// ── 三档 ──

test('S5 三档：≤ 目标放行 / 超出 15% 以内放行带警告 / 超过 15% 才拒', () => {
  assert.equal(NARRATION_BUDGET_TOLERANT_RATIO, 0.15)
  const at = (n) => judgeNarrationBudget({ texts: [chars(n)], targetSeconds: 20 })

  const within = at(100)
  assert.equal(within.ok, true)
  assert.equal(within.tier, 'within')

  const tolerant = at(114)
  assert.equal(tolerant.ok, true, '22.8s 对 20s：超 14%，在放行带内')
  assert.equal(tolerant.tier, 'tolerant')
  assert.equal(tolerant.overBySeconds, 2.8)
  assert.equal(tolerant.limitSeconds, 23)

  // 边界：恰好 23.0s 仍放行，23.2s 拒
  assert.equal(at(115).tier, 'tolerant')
  const over = at(116)
  assert.equal(over.ok, false, '23.2s 对 20s：超 16%，拒')
  assert.equal(over.tier, 'over')
})

test('S5 真机那一次（373 字 / 60s）：默认语速会拒，实测语速或提速放行', () => {
  const target = 20
  // 28s 文本 + 20s 目标（B2-2 原病灶的形状）
  const verdict = judgeNarrationBudget({ texts: [chars(140)], targetSeconds: target })
  assert.equal(verdict.ok, false)
  assert.equal(verdict.overBySeconds, 8)
  assert.equal(verdict.maxChars, 100, '20s × 5 字/秒 = 100 字')
  assert.equal(verdict.suggestedSegments, 2)
  assert.equal(verdict.rateSource, 'default')
  assert.equal(verdict.speed, 1)

  // 373 字 / 60s：默认语速 74.6s（超 24%）⇒ 拒；实测 6.85 ⇒ 54.45s 放行；
  // 默认语速 + speed 1.2 ⇒ 62.17s（超 3.6%）放行带警告。
  const theCase = (extra) => judgeNarrationBudget({ texts: [chars(373)], targetSeconds: 60, ...extra })
  assert.equal(theCase({}).tier, 'over')
  assert.equal(theCase({ charsPerSecond: 6.85 }).tier, 'within')
  assert.equal(theCase({ charsPerSecond: 6.85 }).rateSource, 'measured')
  assert.equal(theCase({ speed: 1.2 }).tier, 'tolerant')
  assert.equal(theCase({ speed: 1.2 }).maxChars, 360, '提速后能放的字数也要按倍率折算：60s × 6 字/秒')
  assert.equal(theCase({ speed: 1.3 }).tier, 'within')
  // 600 字（默认语速 120s）怎么都放不进 60s
  assert.equal(judgeNarrationBudget({ texts: [chars(600)], targetSeconds: 60 }).tier, 'over')
})

// ── 合成前拒收 ──

test('S5 合成前拒收：超时长时 generateNarration 抛错，且 synthesize 一次都没被调用', async () => {
  resetNarrationBudgetLedger()
  const { calls, deps } = harness()
  await assert.rejects(
    () => generateNarration(deps, { lines: [{ text: chars(140) }], fps: 30, maxSeconds: 20 }),
    (error) => {
      assert.equal(error.code, 'CS-AGENT-FIX')
      assert.match(error.message, /一段都没有合成/u, '必须明确告诉模型「额度没花」')
      assert.match(error.message, /100 字/u, '必须给「能放多少字」')
      assert.match(error.message, /28\.0s/u, '必须给估算值')
      assert.match(error.message, /默认语速 5 字\/秒/u, '要说清按什么语速估的、为什么不是实测')
      assert.match(error.message, /提速/u, '出路 ① 必须是提速（用户主动提过，工具此前不认）')
      assert.match(error.message, /不要改用 tts_voiceover/u, '真机 2026-12-04 绕过预检白合 9 段，拒收回执必须堵住换工具这条路')
      assert.match(error.message, /不要把同一份稿子拆成多次调用/u, '「拆成 N 次调用」曾是等价出路，必须明确堵住')
      assert.doesNotMatch(error.message, /拆成 2 次调用/u, '不许再把拆批当成并列选项')
      assert.match(error.message, /确需用户裁决[^\n]*ask_user_choice/u, '确需用户裁决时允许用 ask_user_choice 问（模式已移除，不再禁止提问）')
      return true
    },
  )
  assert.equal(calls.length, 0, '预检必须是零合成的（这是整条任务的全部意义）')
})

test('S5 提速后放得下 ⇒ 照常合成；回执带估算语速与来源', async () => {
  resetNarrationBudgetLedger()
  const { calls, deps } = harness()
  const result = await generateNarration(deps, { lines: [{ text: chars(373) }], fps: 30, maxSeconds: 60, speed: 1.3 })
  assert.equal(calls.length, 1, '默认语速 + speed 1.3 ⇒ 57.4s，放得进 60s，不该被拒')
  assert.equal(result.estimatedCharsPerSecond, 6.5)
  assert.equal(result.charsPerSecondSource, 'default')
  assert.equal(result.estimatedSeconds, estimateNarration({ texts: [chars(373)], speed: 1.3 }).totalSeconds, '回执里的估算必须与预检口径同源')
})

test('S5 预算贴线（放行带内）⇒ 照常合成，但 warnings 必须点出来', async () => {
  resetNarrationBudgetLedger()
  const { deps } = harness()
  const result = await generateNarration(deps, { lines: [{ text: chars(114) }], fps: 30, maxSeconds: 20 })
  assert.equal(result.clips.length, 1, '放行带内不该拒')
  const note = result.warnings.find((line) => /预算贴线/u.test(line))
  assert.ok(note !== undefined, '放行带内必须带一条「预算贴线」警告')
  assert.match(note, /22\.8s/u)
  assert.match(note, /20\.0s/u)
  // 反向对照：目标之内没有这条警告
  const quiet = await generateNarration(deps, { lines: [{ text: chars(100) }], fps: 30, maxSeconds: 20 })
  assert.equal(quiet.warnings.some((line) => /预算贴线/u.test(line)), false)
})

// ── 实测语速校准 ──

test('S5 实测校准：有实测语速时 373 字放得进 60s；没有实测样本同一份稿子被拒（反向对照）', async () => {
  resetNarrationBudgetLedger()
  const measured = harness({ measuredCps: 6.85 })
  const result = await generateNarration(measured.deps, { lines: [{ text: chars(373) }], fps: 30, maxSeconds: 60 })
  assert.equal(measured.calls.length, 1, '实测 6.85 字/秒 ⇒ 54.45s，放得进，不该拒')
  assert.equal(result.charsPerSecondSource, 'measured')
  assert.equal(result.estimatedCharsPerSecond, 6.85)
  assert.equal(result.warnings.some((line) => /预算贴线/u.test(line)), false, '目标之内不该有贴线警告')

  resetNarrationBudgetLedger()
  const fallback = harness({ measuredCps: undefined })
  await assert.rejects(
    () => generateNarration(fallback.deps, { lines: [{ text: chars(373) }], fps: 30, maxSeconds: 60 }),
    (error) => /默认语速 5 字\/秒 —— 本项目还没有可用的实测样本/u.test(error.message),
  )
  assert.equal(fallback.calls.length, 0)
})

test('S5 实测校准：测量回调抛错 / 返回脏值 ⇒ 回落默认语速，预检本身不出错', async () => {
  resetNarrationBudgetLedger()
  for (const measureCharsPerSecond of [async () => { throw new Error('canvas 读不了') }, async () => Number.NaN, async () => -3]) {
    const { calls, deps } = harness()
    deps.measureCharsPerSecond = measureCharsPerSecond
    const result = await generateNarration(deps, { lines: [{ text: chars(20) }], fps: 30, maxSeconds: 10 })
    assert.equal(calls.length, 1)
    assert.equal(result.charsPerSecondSource, 'default', '脏值不能被当成实测语速')
    assert.equal(result.estimatedCharsPerSecond, 5)
  }
})

test('S5 measureNarrationCps：从画布配音节点反推语速 —— 取中位、剔除废样本、样本不足回 undefined', () => {
  const clip = (text, duration, extra = {}) => ({ kind: 'audio', toolName: 'tts_voiceover', lyrics: text, duration, ...extra })
  const nodes = [
    clip(chars(40), 6.0),                          // 6.67
    clip(chars(30), 4.4),                          // 6.82
    clip(chars(55), 8.0),                          // 6.88
    clip(chars(20), 2.0),                          // 10.0 —— 被提速过的离群值，中位扛得住
    clip(chars(12), 0.4),                          // 太短：不合格
    clip(chars(8), 2),                             // 字数太少：不合格
    clip(chars(40), 5, { retired: true }),         // 已作废
    clip(chars(40), 5, { supersededBy: 'x' }),     // 已被取代
    clip(chars(40), 5, { toolName: 'music_generation' }), // 不是配音
    clip(chars(40), 5, { kind: 'video' }),         // 不是音频
  ]
  // 合格样本：6.67 / 6.82 / 6.88 / 10.0 ⇒ 中位 = (6.82 + 6.88) / 2 = 6.85（真机那条音色的实测值）
  const cps = measureNarrationCps(nodes)
  assert.equal(cps, 6.85)

  // 2026-12-26（W0 强化 P1-4）：样本门槛 3 → 1。试音（audition）1 段就能校准预算估算。
  assert.equal(measureNarrationCps(nodes.slice(0, 1)), 6.67, '只有 1 段合格样本（试音）⇒ 直接用')
  assert.equal(measureNarrationCps(nodes.slice(0, 2)), 6.74, '2 段合格样本 ⇒ 取中位（均值）')
  assert.equal(measureNarrationCps([]), undefined)
  // 离群值不拉偏：一段「被提速」混在五段正常样本里，结果仍落在正常区间
  const robust = measureNarrationCps([clip(chars(40), 6.0), clip(chars(30), 4.4), clip(chars(55), 8.0), clip(chars(35), 5), clip(chars(36), 5), clip(chars(20), 1)])
  assert.equal(robust, 6.94, `中位 6.9375 ⇒ 6.94；实得 ${String(robust)}`)
  // 脏数据夹到合理区间
  const clamped = measureNarrationCps([clip(chars(100), 1), clip(chars(100), 1), clip(chars(100), 1)])
  assert.equal(clamped, 10)
})

test('S5 readMeasuredNarrationCps：读项目画布反推语速；读不了 ⇒ undefined', async () => {
  const nodes = [{ kind: 'audio', toolName: 'tts_voiceover', lyrics: chars(40), duration: 6 }, { kind: 'audio', toolName: 'tts_voiceover', lyrics: chars(30), duration: 4.5 }, { kind: 'audio', toolName: 'tts_voiceover', lyrics: chars(50), duration: 7.5 }]
  assert.equal(await readMeasuredNarrationCps({ readCanvas: async () => ({ nodes }) }, 'p1'), 6.67)
  assert.equal(await readMeasuredNarrationCps({ readCanvas: async () => ({}) }, 'p1'), undefined, '画布没有 nodes 字段 ⇒ 不抛')
  assert.equal(await readMeasuredNarrationCps({ readCanvas: async () => { throw new Error('boom') } }, 'p1'), undefined, '读不了 ⇒ 不抛')
})

// ── 拆批不放宽预算 ──

test('S5 拆批台账：一次拒收之后，两批合计超上限 ⇒ 第二批拒收（零合成）', async () => {
  resetNarrationBudgetLedger()
  const { calls, deps } = harness({ cps: 5 })
  await assert.rejects(() => generateNarration(deps, { lines: [{ text: chars(140) }], fps: 30, maxSeconds: 20, budgetKey: 'p1' }), /一段都没有合成/u)
  // 第一批 60 字（12s）：放行，记账
  await generateNarration(deps, { lines: [{ text: chars(60) }], fps: 30, maxSeconds: 20, budgetKey: 'p1' })
  assert.equal(calls.length, 1)
  // 第二批 60 字（12s）：单批放得下，但 12 + 12 = 24 > 23（目标的 115%）⇒ 拒
  const before = calls.length
  await assert.rejects(
    () => generateNarration(deps, { lines: [{ text: chars(60) }], fps: 30, maxSeconds: 20, budgetKey: 'p1' }),
    (error) => {
      assert.equal(error.code, 'CS-AGENT-FIX')
      assert.match(error.message, /拆批累计超预算/u)
      assert.match(error.message, /一段都没有合成/u)
      assert.match(error.message, /拆成多次调用不会放宽预算/u)
      assert.match(error.message, /shotRef/u, '要给出路：重配已有镜就写 shotRef')
      return true
    },
  )
  assert.equal(calls.length, before, '第二批必须零合成')

  // 累计拒收**不清台账**：同一批再交一次仍然拒（清掉 = 再被拒一次就又能配一批）。
  await assert.rejects(() => generateNarration(deps, { lines: [{ text: chars(60) }], fps: 30, maxSeconds: 20, budgetKey: 'p1' }), /拆批累计超预算/u)
  assert.equal(calls.length, before)
})

test('S5 拆批台账：同一镜重配以最新一次计，不重复累计', async () => {
  resetNarrationBudgetLedger()
  const { calls, deps } = harness({ cps: 5 })
  await assert.rejects(() => generateNarration(deps, { lines: [{ text: chars(140), shotNodeIds: ['card-1'] }], fps: 30, maxSeconds: 20, budgetKey: 'p1' }))
  await generateNarration(deps, { lines: [{ text: chars(60), shotNodeIds: ['card-1'] }], fps: 30, maxSeconds: 20, budgetKey: 'p1' })
  // 重配镜 1（另一版 60 字）：覆盖旧值 ⇒ 累计仍是 12s，放行
  const retake = await generateNarration(deps, { lines: [{ text: chars(60), shotNodeIds: ['card-1'] }], fps: 30, maxSeconds: 20, budgetKey: 'p1' })
  assert.equal(retake.clips.length, 1, '同一镜的重配不该被当成拆批累计')
  // 再给镜 2 配 60 字：镜 1 的 12s + 镜 2 的 12s = 24 > 23 ⇒ 拒（不同镜是新增，要累计）
  await assert.rejects(
    () => generateNarration(deps, { lines: [{ text: chars(60), shotNodeIds: ['card-2'] }], fps: 30, maxSeconds: 20, budgetKey: 'p1' }),
    /拆批累计超预算/u,
  )
})

test('S5 拆批台账：没经历拒收的连续两批不累计；过期 / 目标变了 / 换项目 ⇒ 台账不算', async () => {
  const { calls, deps } = harness({ cps: 5 })
  const batch = (maxSeconds, budgetKey) => generateNarration(deps, { lines: [{ text: chars(60) }], fps: 30, maxSeconds, budgetKey })
  const reject = (maxSeconds, budgetKey) => assert.rejects(
    () => generateNarration(deps, { lines: [{ text: chars(140) }], fps: 30, maxSeconds, budgetKey }),
    /一段都没有合成/u,
  )

  // 没有拒收在前：两批各 60 字照常放行（正常的多镜配音不该被累计卡住）
  resetNarrationBudgetLedger()
  await batch(20, 'p1')
  await batch(20, 'p1')
  assert.equal(calls.length, 2)

  // 过期：台账有效期 30 分钟，过了就不再累计
  resetNarrationBudgetLedger()
  await reject(20, 'p1')
  await batch(20, 'p1')
  assert.equal(calls.length, 3)
  const realNow = Date.now
  Date.now = () => realNow() + NARRATION_BUDGET_LEDGER_TTL_MS + 1
  try {
    await batch(20, 'p1')
  } finally {
    Date.now = realNow
  }
  assert.equal(calls.length, 4, '过期后同一项目同一目标不再累计（否则第二批该被拒）')

  // 目标变大了（用户确认要更长的片子）⇒ 旧台账不算
  resetNarrationBudgetLedger()
  await reject(20, 'p1')
  await batch(20, 'p1')
  await batch(40, 'p1')
  assert.equal(calls.length, 6)

  // 另一个项目不受这个项目的台账影响
  resetNarrationBudgetLedger()
  await reject(20, 'p3')
  await batch(20, 'p3')
  await batch(20, 'p4')
  assert.equal(calls.length, 8)
})

// ── 既有行为不回退 ──

test('B2-2 没给目标时长 ⇒ 不预检（没有目标就无从判「超」），照常合成', async () => {
  const { calls, deps } = harness()
  const result = await generateNarration(deps, { lines: [{ text: chars(105) }], fps: 30 })
  assert.equal(calls.length, 1)
  assert.ok(result.estimatedSeconds > 20)
})

test('B2-2 放得下 ⇒ 照常合成，回执带 estimatedSeconds', async () => {
  const { calls, deps } = harness()
  const lines = ['一二三四五六七八', '九十十一十二十三十四十五十六']
  const result = await generateNarration(deps, { lines: lines.map((text) => ({ text })), fps: 30, maxSeconds: 20 })
  assert.equal(calls.length, 2)
  assert.equal(result.estimatedSeconds, estimateNarration({ texts: lines }).totalSeconds, '回执里的估算必须与预检口径同源')
  assert.ok(result.clips.every((clip) => clip.duration === 1.5), '真实时长仍以 ffprobe 为准')
})

test('B2-2 空白段先被 requireText 拦（预检不能替掉「空台词」守卫）', async () => {
  const { calls, deps } = harness()
  await assert.rejects(
    () => generateNarration(deps, { lines: [{ text: '   ' }], fps: 30, maxSeconds: 20 }),
    (error) => /text 为空/u.test(error.message),
  )
  assert.equal(calls.length, 0)
})

// ── 接线守卫 ──

test('S5 接线：tts_narration 把实测语速回调与 budgetKey 交给 generateNarration（源码守卫）', () => {
  const source = readFileSync(resolve(HERE, '../src/host-tools.ts'), 'utf8')
  assert.match(source, /measureCharsPerSecond:\s*\(\)\s*=>\s*readMeasuredNarrationCps\(registry,\s*projectId\)/u, '不接实测语速 = 回到按默认值误拒')
  assert.match(source, /budgetKey:\s*projectId/u, '不传 budgetKey = 拆批累计判定不生效')
  assert.match(source, /拆成多次调用不放宽预算/u, '工具描述必须说清拆批不放宽预算')
})

// ── 2026-12-22：代码路线 audio-first 中性确定性回执（P1 #16） ──

test('2026-12-22 代码路线 audio-first：预算估算超出只给中性 ℹ 回执（不拒收、不记拆批台账、不诱导重试）', async () => {
  resetNarrationBudgetLedger()
  const { calls, deps } = harness()
  const result = await generateNarration(deps, { lines: [{ text: chars(140) }], fps: 30, maxSeconds: 20, audioFirst: true, budgetKey: 'p-af' })
  assert.equal(calls.length, 1, 'audio-first 下超预算照常合成，不拒收')
  const note = result.warnings.find((line) => line.includes('audio-first'))
  assert.ok(note !== undefined, `必须带一条 audio-first 中性提示：${result.warnings.join(' / ')}`)
  assert.match(note, /28\.0s/u)
  assert.match(note, /本次照常合成/u)
  assert.match(note, /无需改稿或再次调用/u)
  assert.ok(!/提速|删到约|改目标时长|重配|额度未花|三选一|不要改用/u.test(note), `不许诱导重试：${note}`)

  // 拆批也不拒收（audio-first 不记台账）
  const second = await generateNarration(deps, { lines: [{ text: chars(60) }], fps: 30, maxSeconds: 20, audioFirst: true, budgetKey: 'p-af' })
  assert.equal(second.clips.length, 1)
  assert.equal(calls.length, 2)
})

test('2026-12-22 代码路线 audio-first：预算贴线提示不再教「提速或删句后重配」', async () => {
  resetNarrationBudgetLedger()
  const { deps } = harness()
  const result = await generateNarration(deps, { lines: [{ text: chars(114) }], fps: 30, maxSeconds: 20, audioFirst: true })
  const note = result.warnings.find((line) => /预算贴线/u.test(line))
  assert.ok(note !== undefined, result.warnings.join(' / '))
  assert.match(note, /照常合成/u)
  assert.ok(!/提速|删句|重配/u.test(note), `旧诱导文案不得回潮：${note}`)
})

test('2026-12-22 对照：未传 audioFirst（生成路线 / strictDuration / AUDIO_FIRST=0）保留旧预检拒收与出路', async () => {
  resetNarrationBudgetLedger()
  const { calls, deps } = harness()
  await assert.rejects(
    () => generateNarration(deps, { lines: [{ text: chars(140) }], fps: 30, maxSeconds: 20 }),
    (error) => /提速/u.test(error.message) && /额度未花/u.test(error.message),
  )
  assert.equal(calls.length, 0)
})

test('2026-12-22 接线守卫：tts_narration 按 durationAuthority 是否 audio 传 audioFirst（源码守卫）', () => {
  const source = readFileSync(resolve(HERE, '../src/host-tools.ts'), 'utf8')
  assert.match(source, /audioFirst:\s*durationPolicy\.durationAuthority === 'audio'/u, '不按路线传 audioFirst = 代码路线仍按旧文案拒收')
})
