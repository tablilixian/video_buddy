/**
 * 2026-12-16（R6）CS-GEN-210 重试护栏：后端归档失败后同类生成工具冷却期内直接拒收。
 *
 * 真机会话（session-ff63999d）20:24–20:37 连续 6 次 CS-GEN-210（生成成功但归档失败），
 * 每次生成成功即结算、重试可能二次扣费。护栏必须：同族（tts_narration ↔ tts_voiceover）
 * 共享冷却、跨会话隔离、非 CS-GEN-210 不触发、非生成族工具不受影响。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../lib/errors/catalog.js'
import {
  GEN210_COOLDOWN_MS,
  generationFamilyOf,
  guardGenerationRetry,
  noteGen210Failure,
  resetGen210CooldownForTests,
} from '../lib/tool-error-boundary.js'

test('R6 生成工具族：配音 / 音乐 / 图片 / 角色 / 视频各自成族，非生成工具返回 undefined', () => {
  assert.equal(generationFamilyOf('tts_narration'), 'tts')
  assert.equal(generationFamilyOf('tts_voiceover'), 'tts')
  assert.equal(generationFamilyOf('music_generation'), 'music')
  assert.equal(generationFamilyOf('image_generate'), 'image')
  assert.equal(generationFamilyOf('image_generate_withtxt'), 'image')
  assert.equal(generationFamilyOf('character_sheet'), 'character')
  assert.equal(generationFamilyOf('character_generate'), 'character')
  assert.equal(generationFamilyOf('video_generate'), 'video')
  assert.equal(generationFamilyOf('video_composite'), 'video')
  assert.equal(generationFamilyOf('video_rerender'), 'video')
  assert.equal(generationFamilyOf('bash'), undefined)
  assert.equal(generationFamilyOf('web_search'), undefined)
})

test('R6 CS-GEN-210 后同族冷却拒收（含跨工具），跨会话 / 其它族放行', () => {
  resetGen210CooldownForTests()
  assert.equal(guardGenerationRetry('tts_narration', 's1'), null, '无失败记录时不拦')
  // 非 CS-GEN-210 不触发冷却
  noteGen210Failure('tts_narration', 's1', { code: 'CS-PROJ-001' })
  assert.equal(guardGenerationRetry('tts_narration', 's1'), null)
  // 非生成类工具不记冷却
  noteGen210Failure('bash', 's1', { code: 'CS-GEN-210' })
  assert.equal(guardGenerationRetry('bash', 's1'), null)

  noteGen210Failure('tts_narration', 's1', { code: 'CS-GEN-210' })
  const blocked = guardGenerationRetry('tts_narration', 's1')
  assert.ok(blocked !== null, '同工具冷却期内必须拒收')
  assert.match(blocked, /CS-GEN-210/u)
  assert.match(blocked, /不要重复生成/u)
  assert.match(blocked, new RegExp(`${String(Math.ceil(GEN210_COOLDOWN_MS / 1000))}s`, 'u'))
  const sibling = guardGenerationRetry('tts_voiceover', 's1')
  assert.ok(sibling !== null, 'tts_voiceover 与 tts_narration 同族（同一后端归档链路）必须一起冷却')
  assert.equal(guardGenerationRetry('tts_narration', 's2'), null, '不同会话互不牵连')
  assert.equal(guardGenerationRetry('music_generation', 's1'), null, '不同生成族各自独立')
  assert.equal(guardGenerationRetry('bash', 's1'), null, '非生成工具不受影响')

  // 音乐族独立记录后也拦
  noteGen210Failure('music_generation', 's1', { code: 'CS-GEN-210' })
  assert.ok(guardGenerationRetry('music_generation', 's1') !== null)
  assert.equal(guardGenerationRetry('tts_narration', 's1'), blocked, '已有冷却不被其它族覆盖')
  resetGen210CooldownForTests()
  assert.equal(guardGenerationRetry('tts_narration', 's1'), null, '复位后清空')
})
