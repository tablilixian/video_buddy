/**
 * PR1 · audio-first 时长权威翻转（2026-12-17）行为测试。
 *
 * 守五件事：
 * 1. 开关：`CANVAS_STUDIO_AUDIO_FIRST` 默认开；`0/false/off` 关闭后退回旧代码路线（planned）；
 * 2. 纯函数：`resolveShotDurationFromAudio` = 实测 + 0.7s 尾长，按 30fps 帧向上取整；生成路线返回 undefined；
 * 3. 判定：`planShotDurationFromAudio` 不再按 ±15% 拦截 —— 偏差再大也写回；过短 / 超 20s 只告警；
 * 4. 回写：故事板镜长 + frames / §03 duration / 镜页 data-shot-seconds / landed.amendments 同步；
 * 5. 总时长按实测重算，与目标偏差 >10% 给告警（不阻断）。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  CODE_DURATION_POLICY,
  GENERATION_DURATION_POLICY,
  audioFirstEnabled,
  planShotDurationFromAudio,
  resolveDurationPolicy,
  resolveShotDurationFromAudio,
} from '../lib/duration-policy.js'
import { createStoryboard, emptyStoryboardSections } from '../lib/contracts/storyboard.js'
import { applyNarrationDurationWriteback } from '../lib/narration-duration-writeback.js'
import { defineWebNativeTools } from '../lib/host-tools-web-native.js'
import { saveStoryboard } from '../lib/storyboard-store.js'

function shot(id, duration, over = {}) {
  return {
    id,
    duration,
    frames: Math.round(duration * 30),
    camera: '缓慢推进',
    visual: '画面',
    audio: '环境音',
    promptEn: 'prompt',
    backup: false,
    ...over,
  }
}

test('audio-first 开关：默认开；0 / false / off 关闭', () => {
  assert.equal(audioFirstEnabled({}), true)
  assert.equal(audioFirstEnabled({ CANVAS_STUDIO_AUDIO_FIRST: '1' }), true)
  assert.equal(audioFirstEnabled({ CANVAS_STUDIO_AUDIO_FIRST: 'on' }), true)
  assert.equal(audioFirstEnabled({ CANVAS_STUDIO_AUDIO_FIRST: '0' }), false)
  assert.equal(audioFirstEnabled({ CANVAS_STUDIO_AUDIO_FIRST: 'false' }), false)
  assert.equal(audioFirstEnabled({ CANVAS_STUDIO_AUDIO_FIRST: 'OFF' }), false)
})

test('策略分流：代码路线 audio 权威；开关关闭退回 planned；生成路线恒为 planned 且不受开关影响', () => {
  const code = resolveDurationPolicy('web-native', true)
  assert.equal(code.durationAuthority, 'audio')
  assert.equal(code.tailSec, 0.7)
  const legacy = resolveDurationPolicy('web-native', false)
  assert.equal(legacy.durationAuthority, 'planned')
  assert.equal(legacy.tailSec, 0)
  assert.equal(legacy.route, 'code')
  // 生成路线行为不变
  assert.equal(resolveDurationPolicy('canvas', true).durationAuthority, 'planned')
  assert.equal(resolveDurationPolicy('canvas', true).tailSec, 0)
  assert.equal(resolveDurationPolicy(undefined, true), GENERATION_DURATION_POLICY)
  assert.equal(resolveDurationPolicy('remotion', true).durationAuthority, 'audio')
  assert.equal(resolveDurationPolicy('mixed', true).durationAuthority, 'audio')
})

test('resolveShotDurationFromAudio：实测 + 0.7s 尾长，按 30fps 帧向上取整；生成路线 / 非法时长返回 undefined', () => {
  // 7.4 + 0.7 = 8.1s → 243 帧 → 8.1
  assert.equal(resolveShotDurationFromAudio(7.4, CODE_DURATION_POLICY), 8.1)
  // 8.448 + 0.7 = 9.148 → 274.44 帧 → 向上取 275 帧 → 9.17s
  assert.equal(resolveShotDurationFromAudio(8.448, CODE_DURATION_POLICY), 9.17)
  // 10.0 + 0.7 = 10.7 → 321 帧 → 10.7
  assert.equal(resolveShotDurationFromAudio(10, CODE_DURATION_POLICY), 10.7)
  // 生成路线：不接管（返回 undefined，走旧「文字向镜长看齐」）
  assert.equal(resolveShotDurationFromAudio(7.4, GENERATION_DURATION_POLICY), undefined)
  // 非法输入
  assert.equal(resolveShotDurationFromAudio(0, CODE_DURATION_POLICY), undefined)
  assert.equal(resolveShotDurationFromAudio(-3, CODE_DURATION_POLICY), undefined)
  assert.equal(resolveShotDurationFromAudio(Number.NaN, CODE_DURATION_POLICY), undefined)
  // 关闭开关后的代码路线策略（planned）同样不接管
  assert.equal(resolveShotDurationFromAudio(7.4, resolveDurationPolicy('web-native', false)), undefined)
})

test('planShotDurationFromAudio：不再按 ±15% 拦截（偏差 31% 也写回）；过短 / 超 20s 只告警', () => {
  const plan = planShotDurationFromAudio([
    // 偏差 +40%：旧逻辑会拒，现在必须写回（音频是事实）
    { shotId: 'S1-Sh1', plannedSec: 8, audioSec: 10.5 },
    // 偏差 -40%：同样写回
    { shotId: 'S1-Sh2', plannedSec: 10, audioSec: 5.3 },
    // 与计划一致（8.0 + 0.7 = 8.7 vs 8.7）：无需改镜长
    { shotId: 'S1-Sh3', plannedSec: 8.7, audioSec: 8 },
    // 超软上限 20s：照样写回 + 告警
    { shotId: 'S1-Sh4', plannedSec: 18, audioSec: 24 },
    // 过短（0.5 + 0.7 = 1.2s < 1.5s）：照样写回 + 告警
    { shotId: 'S1-Sh5', plannedSec: 3, audioSec: 0.5 },
  ], CODE_DURATION_POLICY)
  const byShot = new Map(plan.updates.map((u) => [u.shotId, u]))
  assert.equal(byShot.get('S1-Sh1')?.actualSec, 11.2)
  assert.equal(byShot.get('S1-Sh2')?.actualSec, 6.0)
  assert.equal(byShot.has('S1-Sh3'), false, '与计划一致时不写回')
  assert.equal(byShot.get('S1-Sh4')?.actualSec, 24.7)
  assert.equal(byShot.get('S1-Sh5')?.actualSec, 1.2)
  const joined = [...plan.notes, ...plan.warnings].join('\n')
  assert.ok(joined.includes('S1-Sh3') && joined.includes('无需改镜长'), joined)
  assert.ok(joined.includes('镜 S1-Sh4 旁白实测 24.00s + 0.7s 尾 = 24.70s') && joined.includes('超过软上限 20s'), joined)
  assert.ok(joined.includes('镜 S1-Sh5 旁白实测 0.50s + 0.7s 尾 = 1.20s') && joined.includes('低于建议下限 1.5s'), joined)
  // 生成路线（planned）不接管
  const gen = planShotDurationFromAudio([{ shotId: 'S1-Sh1', plannedSec: 8, audioSec: 7.4 }], GENERATION_DURATION_POLICY)
  assert.equal(gen.updates.length, 0)
})

test('audio-first 回写：故事板 / §03 / 镜页声明 / landed.amendments 同步；总时长偏差 >10% 告警', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'audio-first-writeback-'))
  try {
    const sections = {
      ...emptyStoryboardSections(),
      '02_visual': { tokens: [{ k: '色彩', v: '冷调' }] },
      '03_narration': { lines: [{ id: 'V1', text: '字'.repeat(37), duration: 8, shotRef: 'S1-Sh1' }] },
      '04_storyboard': {
        scenes: [{ id: 'S1', title: '开场', shots: [shot('S1-Sh1', 8, { narrationRef: 'V1' })] }],
      },
    }
    const created = createStoryboard({
      projectId: 'p1',
      title: 't',
      meta: { genre: '科普', targetDuration: 5, aspect: '16:9' },
      sections,
    })
    const doc = { ...created, landed: { at: 1, sourceVersion: 'v1', sections: created.sections } }
    writeFileSync(join(dir, 'storyboard.json'), JSON.stringify(doc), 'utf8')
    const shotDir = join(dir, 'web-native', 'S1-Sh1')
    mkdirSync(shotDir, { recursive: true })
    writeFileSync(join(shotDir, 'index.html'), '<body data-shot-seconds="8"></body>', 'utf8')

    const registry = {
      storyboardFile: () => join(dir, 'storyboard.json'),
      projectDir: () => dir,
      readCanvas: async () => ({
        nodes: [{ id: 'card-1', kind: 'text', sbRef: '04:S1/shots/S1-Sh1' }],
      }),
    }
    const outcome = await applyNarrationDurationWriteback({
      registry,
      projectId: 'p1',
      lineRefs: ['分镜 1'],
      lineCardIds: ['card-1'],
      clips: [{ duration: 7.4 }],
      policy: CODE_DURATION_POLICY,
    })
    // 7.4 + 0.7 = 8.1s；目标 5s → 偏差 62% 告警
    assert.ok(outcome.notes.some((line) => line.includes('镜 S1-Sh1 镜长 8.00s → 8.10s')), outcome.notes.join('\n'))
    assert.ok(outcome.notes.some((line) => line.includes('音频 7.40s + 尾 0.7s')), outcome.notes.join('\n'))
    assert.ok(outcome.warnings.some((line) => line.includes('总时长按旁白实测为 8.1s') && line.includes('偏差 62%')), outcome.warnings.join('\n'))

    const saved = JSON.parse(readFileSync(join(dir, 'storyboard.json'), 'utf8'))
    const updatedShot = saved.sections['04_storyboard'].scenes[0].shots[0]
    assert.equal(updatedShot.duration, 8.1)
    assert.equal(updatedShot.frames, 243)
    assert.equal(saved.sections['03_narration'].lines[0].duration, 7.4)
    assert.match(readFileSync(join(shotDir, 'index.html'), 'utf8'), /data-shot-seconds="8\.1"/u)
    const amendments = saved.landed.amendments
    assert.equal(amendments.length, 1)
    assert.match(amendments[0].lines[0], /镜 S1-Sh1 镜长按旁白实测确定：计划 8\.00s → 音频 7\.40s \+ 尾 0\.7s = 8\.10s（audio-first 自动）/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('audio-first 回写：同一镜多段旁白按各段实测之和定镜长', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'audio-first-multi-'))
  try {
    const sections = {
      ...emptyStoryboardSections(),
      '03_narration': {
        lines: [
          { id: 'V1', text: '第一句。', duration: 3, shotRef: 'S1-Sh1' },
          { id: 'V2', text: '第二句。', duration: 3, shotRef: 'S1-Sh1' },
        ],
      },
      '04_storyboard': {
        scenes: [{ id: 'S1', title: '开场', shots: [shot('S1-Sh1', 5, { narrationRef: 'V1' })] }],
      },
    }
    const doc = createStoryboard({
      projectId: 'p1',
      title: 't',
      meta: { genre: '科普', targetDuration: 6, aspect: '16:9' },
      sections,
    })
    writeFileSync(join(dir, 'storyboard.json'), JSON.stringify(doc), 'utf8')
    const registry = {
      storyboardFile: () => join(dir, 'storyboard.json'),
      projectDir: () => dir,
      readCanvas: async () => ({ nodes: [] }),
    }
    const outcome = await applyNarrationDurationWriteback({
      registry,
      projectId: 'p1',
      lineRefs: ['S1-Sh1', 'S1-Sh1'],
      lineCardIds: [undefined, undefined],
      clips: [{ duration: 3.1 }, { duration: 3.4 }],
      policy: CODE_DURATION_POLICY,
    })
    // 3.1 + 3.4 = 6.5；+0.7 = 7.2s
    assert.ok(outcome.notes.some((line) => line.includes('镜 S1-Sh1 镜长 5.00s → 7.20s')), outcome.notes.join('\n'))
    const saved = JSON.parse(readFileSync(join(dir, 'storyboard.json'), 'utf8'))
    assert.equal(saved.sections['04_storyboard'].scenes[0].shots[0].duration, 7.2)
    assert.equal(saved.sections['03_narration'].lines[0].duration, 6.5)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('web_write_shot_html：缺省 shotSeconds 取故事板镜长（TTS 回写后的权威值）；显式不一致给告警', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'audio-first-webwrite-'))
  try {
    const storyboardFile = join(dir, 'storyboard.json')
    const sections = emptyStoryboardSections()
    sections['04_storyboard'].scenes.push({
      id: 'S1',
      title: '开场',
      shots: [shot('S1-Sh1', 8.1)],
    })
    await saveStoryboard(
      { storyboardFile: () => storyboardFile },
      'p1',
      createStoryboard({
        projectId: 'p1',
        title: '测试片',
        meta: { genre: '科普短片', targetDuration: 8, aspect: '16:9' },
        sections,
      }),
    )
    const registry = {
      storyboardFile: () => storyboardFile,
      projectDir: () => dir,
      readCanvas: async () => ({ version: 4, nodes: [] }),
      assetsDir: () => join(dir, 'assets'),
      list: async () => [{ id: 'p1', name: '测试', dir }],
      getProject: async () => ({ id: 'p1', plan: {} }),
    }
    const tools = defineWebNativeTools({ registry, resolveProjectId: async () => 'p1', port: 1234 })
    const write = tools.find((tool) => tool.name === 'web_write_shot_html')
    const exec = { agent: { session: { header: { cwd: dir } } } }
    const html = '<!DOCTYPE html><html><head><link rel="stylesheet" href="./tokens.css"></head><body data-canvas="1920x1080" data-shot-seconds="8.1"><div>hello</div></body></html>'

    const implicit = await write.execute({ shotId: 'S1-Sh1', html }, exec)
    assert.match(implicit.text, /⏱ 镜时长缺省取故事板当前镜长 8\.10s/u, implicit.text)

    const explicitSame = await write.execute({ shotId: 'S1-Sh1', html, shotSeconds: 8.1 }, exec)
    assert.ok(!explicitSame.text.includes('不一致'), explicitSame.text)

    const explicitDiff = await write.execute({ shotId: 'S1-Sh1', html, shotSeconds: 5 }, exec)
    assert.match(explicitDiff.text, /⚠ 镜时长 5\.00s 与故事板镜长 8\.10s（TTS 实测回写后的权威值）不一致/u, explicitDiff.text)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
