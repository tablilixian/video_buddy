/**
 * W0 强化（2026-12-26）单测：
 * - P0-1 route 兜底（项目已有 web-native 镜页目录 ⇒ 按代码路线）；
 * - P0-2 tts_voiceover 防绕道（代码路线 + 故事板有旁白稿 + 无 shotRefs + 无 replaces ⇒ 拒收）；
 * - P0-3 拒收回执给可执行 speed 出口（generateNarration 拒收文案）；
 * - P0-4 audio-first 单句长度提示按等效字数（英文不再误报「偏长」）；
 * - 试音（auditionReport）回执：实测等效字/秒 + 目标时长下的建议 speed。
 *
 * 定向跑：node --test tests/w0-hardening.test.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const {
  auditionReport,
  judgeVoiceoverBypass,
  resolveW0DurationRoute,
} = await import(resolve(HERE, '../lib/w0-guard.js'))
const {
  CODE_DURATION_POLICY,
  GENERATION_DURATION_POLICY,
  judgeNarrationWindows,
} = await import(resolve(HERE, '../lib/duration-policy.js'))
const { generateNarration, resetNarrationBudgetLedger } = await import(resolve(HERE, '../lib/narration.js'))

const chars = (n) => '字'.repeat(n)

test('P0-1 route 兜底：声明优先；未声明且已有 web-native 目录 ⇒ web-native；都没有 ⇒ undefined', () => {
  const dir = mkdtempSync(join(tmpdir(), 'w0-route-'))
  try {
    assert.equal(resolveW0DurationRoute('canvas', dir), 'canvas', '已声明的 route 不被覆盖')
    assert.equal(resolveW0DurationRoute(undefined, dir), undefined, '空项目没有兜底')
    mkdirSync(join(dir, 'web-native', 'S1-Sh1'), { recursive: true })
    assert.equal(resolveW0DurationRoute(undefined, dir), 'web-native', '已有镜页目录 ⇒ 按代码路线')
    assert.equal(resolveW0DurationRoute('', dir), 'web-native', '空串按未声明处理')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P0-2 tts_voiceover 防绕道：仅「代码路线 + 有旁白稿 + 无 shotRefs + 无 replaces」拒收', () => {
  const base = { route: 'code', hasStoryboardNarration: true, shotRefCount: 0, hasReplaces: false }
  const rejected = judgeVoiceoverBypass(base)
  assert.equal(rejected.reject, true)
  assert.match(rejected.message ?? '', /tts_narration/u)
  assert.match(rejected.message ?? '', /0 额度/u)
  assert.equal(judgeVoiceoverBypass({ ...base, route: 'generation' }).reject, false, '生成路线放行')
  assert.equal(judgeVoiceoverBypass({ ...base, shotRefCount: 1 }).reject, false, '带 shotRefs 的单镜补丁放行')
  assert.equal(judgeVoiceoverBypass({ ...base, hasReplaces: true }).reject, false, '显式 replaces 放行')
  assert.equal(judgeVoiceoverBypass({ ...base, hasStoryboardNarration: false }).reject, false, '故事板没有旁白稿时放行')
})

test('P0-4 audio-first 单句长度提示按等效字数：英文 118 字符不再误报「偏长」', () => {
  const english = 'This is a fairly long English narration line for a product film, kept under forty effective characters.'
  assert.ok(english.length > 60, `测试样本应 >60 原始字符（实得 ${String(english.length)}）`)
  const verdict = judgeNarrationWindows({
    lines: [{ text: english, windowSec: 6, shotId: 'S1-Sh1' }],
    policy: CODE_DURATION_POLICY,
  })
  assert.equal(verdict.rejectMessage, null)
  assert.equal(verdict.warnings.some((line) => line.includes('偏长')), false, '英文等效字数 <60，不该报偏长')
  // 中文口径不变
  const chinese = judgeNarrationWindows({
    lines: [{ text: chars(70), windowSec: 10, shotId: 'S1-Sh1' }],
    policy: CODE_DURATION_POLICY,
  })
  assert.ok(chinese.warnings.some((line) => line.includes('偏长') && line.includes('不拦截')))
  const thin = judgeNarrationWindows({
    lines: [{ text: chars(5), windowSec: 10, shotId: 'S1-Sh1' }],
    policy: CODE_DURATION_POLICY,
  })
  assert.ok(thin.warnings.some((line) => line.includes('知识点太薄')))
})

test('P0-3 拒收回执：给出可执行 speed 出口（生成路线仍硬拒）', async () => {
  resetNarrationBudgetLedger()
  const calls = []
  await assert.rejects(
    () => generateNarration({
      synthesize: async (params) => {
        calls.push(params.text)
        return { nodeId: 'n1', url: 'http://x/1.mp3', filename: '1.mp3', duration: 1, warnings: [] }
      },
      resolveHandle: async () => 'h1',
    }, { lines: [{ text: chars(140) }], fps: 30, maxSeconds: 20 }),
    (error) => {
      assert.equal(error.code, 'CS-AGENT-FIX')
      assert.match(error.message, /speed: 1\.56/u, '应算出能放进 20s 的具体 speed（140/5=28s → 28/(20×0.9)=1.56）')
      assert.match(error.message, /不要把同一份稿子拆成多次调用/u)
      assert.match(error.message, /不要改用 tts_voiceover/u)
      return true
    },
  )
  assert.equal(calls.length, 0, '拒收必须 0 合成')
  // 生成路线超窗拒收仍保留「不要改用 tts_voiceover」守卫
  const gen = judgeNarrationWindows({
    lines: [{ text: chars(60), windowSec: 10, shotId: 'S1-Sh1' }],
    policy: GENERATION_DURATION_POLICY,
  })
  assert.match(gen.rejectMessage ?? '', /不要改用 tts_voiceover/u)
})

test('试音回执（auditionReport）：实测等效字/秒 + 目标时长下建议 speed；英文按等效字数', () => {
  // 中文 30 字念 6s ⇒ 5 字/秒
  const zh = auditionReport({ text: chars(30), durationSec: 6, targetSec: 6 })
  assert.equal(zh.effectiveChars, 30)
  assert.equal(zh.measuredCharsPerSecond, 5)
  assert.equal(zh.suggestedSpeed, 1)
  assert.ok(zh.lines.some((line) => line.includes('5.00 等效字/秒')))
  assert.ok(zh.lines.some((line) => line.includes('speed 用 1')))

  // 中文 30 字念 8s（3.75 字/秒），目标 6s ⇒ 建议 speed≈1.49
  const slow = auditionReport({ text: chars(30), durationSec: 8, targetSec: 6 })
  assert.equal(slow.measuredCharsPerSecond, 3.75)
  assert.equal(slow.suggestedSpeed, 1.49)
  assert.ok(slow.lines.some((line) => line.includes('speed≈1.49')))

  // 英文 90 非空白字符 = 30 等效字，念 6s ⇒ 5 等效字/秒
  const en = auditionReport({ text: 'abcdefghij'.repeat(9), durationSec: 6 })
  assert.equal(en.effectiveChars, 30)
  assert.equal(en.measuredCharsPerSecond, 5)

  // 时长探测失败：不抛、不给假语速
  const bad = auditionReport({ text: chars(30), durationSec: 0 })
  assert.equal(bad.measuredCharsPerSecond, 0)
  assert.ok(bad.lines.some((line) => line.includes('未探到')))
})
