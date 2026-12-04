/**
 * TTS 合成前预检（CV-500 B2-2）：超时长要在**花钱之前**拒。
 *
 * ## 病灶
 *
 * 真机 2026-12-03：旁白首配 26.2s（786 帧）配 20s 总长 —— 合成完才在混音/交付阶段被拒，
 * 两段额度花了、两张音频卡落了，然后缩短文本重配 18.7s 才过。`tts_narration` 当时的
 * 契约原文就是「时长仍由文本决定（无时长参数，按每秒约 4 字估）」—— 估算口径一直存在，
 * 只是没人在花钱前用它。
 *
 * ## 判据
 *
 * - 目标时长 = `min(交付目标时长, 显式 maxSeconds)`；都没有 ⇒ 不预检（没有目标就无从判「超」）。
 * - 估算 = 各段字数 / 4 字/秒 + 段间隔；留 5%（≥0.5s）余量，避免卡在边界。
 * - 超了 ⇒ `CS-USER-ERR`，且 `synthesize` 调用次数必须是 **0**。
 *
 * 定向跑：node --test tests/tts-narration-precheck.test.mjs
 */
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const {
  NARRATION_CHARS_PER_SECOND,
  estimateNarration,
  generateNarration,
  judgeNarrationBudget,
} = await import(resolve(HERE, '../lib/narration.js'))

/** 造一个假合成器：固定 1.5s、记录调用次数。 */
function harness() {
  const calls = []
  return {
    calls,
    deps: {
      synthesize: async (params) => {
        calls.push(params.text)
        return { nodeId: `n${String(calls.length)}`, url: `http://x/${String(calls.length)}.mp3`, filename: `${String(calls.length)}.mp3`, duration: 1.5, warnings: [] }
      },
      resolveHandle: async () => 'handle-1',
    },
  }
}

test('B2-2 估算口径：4 字/秒 + 段间隔，与既有口径一致', () => {
  assert.equal(NARRATION_CHARS_PER_SECOND, 4)
  const single = estimateNarration({ texts: ['一二三四五六七八'] })
  assert.equal(single.totalSeconds, 2)
  // 两段各 4 字 + 一段间隔（缺省 0.25s 级的呼吸停顿）⇒ 略大于 2s
  const two = estimateNarration({ texts: ['一二三四', '五六七八'], gapSeconds: 0.5 })
  assert.equal(two.perLineSeconds.length, 2)
  assert.equal(two.totalSeconds, 2.5)
  assert.equal(two.totalChars, 8)
  assert.equal(two.gapSecondsTotal, 0.5)
})

test('B2-2 判据：26.2s 文本 + 20s 目标 ⇒ 超（真机那一次的形状）', () => {
  // 105 字 ÷ 4 = 26.25s
  const verdict = judgeNarrationBudget({ texts: ['字'.repeat(105)], targetSeconds: 20 })
  assert.equal(verdict.ok, false)
  assert.ok(verdict.overBySeconds > 6, `应超约 6s，实得 ${String(verdict.overBySeconds)}`)
  assert.equal(verdict.maxChars, 80, '20s × 4 字/秒 = 80 字')
  assert.equal(verdict.suggestedSegments, 2)
})

test('B2-2 判据：恰好放得下 / 略超在余量内 ⇒ 放行（不卡边界）', () => {
  assert.equal(judgeNarrationBudget({ texts: ['字'.repeat(80)], targetSeconds: 20 }).ok, true)
  // 20.5s 估算 vs 20s 目标：超 0.5s，落在 5%（=1s）余量内 ⇒ 放行。
  assert.equal(judgeNarrationBudget({ texts: ['字'.repeat(82)], targetSeconds: 20 }).ok, true)
  // 22s 估算 ⇒ 超 2s，超过余量 ⇒ 拒。
  assert.equal(judgeNarrationBudget({ texts: ['字'.repeat(88)], targetSeconds: 20 }).ok, false)
})

test('B2-2 合成前拒收：超时长时 generateNarration 抛错，且 synthesize 一次都没被调用', async () => {
  const { calls, deps } = harness()
  await assert.rejects(
    () => generateNarration(deps, {
      lines: [{ text: '字'.repeat(105) }],
      fps: 30,
      maxSeconds: 20,
    }),
    (error) => {
      assert.equal(error.code, 'CS-USER-ERR')
      assert.match(error.message, /一段都没有合成/u, '必须明确告诉模型「额度没花」')
      assert.match(error.message, /80 字/u, '必须给「删到多少字」')
      assert.match(error.message, /拆成 2 次调用/u, '必须给「拆几段」，且明确仍用本工具')
      assert.match(error.message, /26\.\d+s/u, '必须给估算值')
      assert.match(error.message, /不要改用 tts_voiceover/u, '真机 2026-12-04 绕过预检白合 9 段，拒收回执必须堵住换工具这条路')
      return true
    },
  )
  assert.equal(calls.length, 0, '预检必须是零合成的（这是整条任务的全部意义）')
})

test('B2-2 没给目标时长 ⇒ 不预检（没有目标就无从判「超」），照常合成', async () => {
  const { calls, deps } = harness()
  const result = await generateNarration(deps, {
    lines: [{ text: '字'.repeat(105) }],
    fps: 30,
  })
  assert.equal(calls.length, 1)
  assert.ok(result.estimatedSeconds > 26)
})

test('B2-2 放得下 ⇒ 照常合成，回执带 estimatedSeconds', async () => {
  const { calls, deps } = harness()
  const lines = ['一二三四五六七八', '九十十一十二十三十四十五十六']
  const result = await generateNarration(deps, {
    lines: lines.map((text) => ({ text })),
    fps: 30,
    maxSeconds: 20,
  })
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
