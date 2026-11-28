/**
 * S6（2026-11-28 超级月亮会话）：caption srcMode 契约 + 重复自播审计。
 *
 * 现场：40 条 caption 每条 src 都填整段 mp3 ⇒ 14.76s 旁白播 8 遍；此前校验零告警，
 * 用户耳朵发现后 agent 先切 40 段音频（错方向）、数据验证累积误差才改对。
 * 本文件钉住：
 *  ① 同一 src 被 ≥2 条 selfPlay caption 引用 ⇒ validateManifest 出 warning（点名轨 id
 *     + 给出 displayOnly + voiceOver 正解）——写 manifest 那一刻就抓，不渲完 84s 才发现；
 *  ② 不同 src / 单条 ⇒ 不报（单句一条 mp3 的卡拉OK用法是契约内正当用法）；
 *  ③ srcMode:'displayOnly'：src 可省、无 src 不报错、不触发重复审计、不算出声源；
 *  ④ srcMode 非法值 ⇒ 拒收；selfPlay 缺 src ⇒ 拒收。
 *
 * 反向变异靶：manifest.ts 删 `warnings.push(...captionAudioWarnings(input))` ⇒ 用例 ① 红；
 * Caption.tsx 恢复无条件 `<Audio src={track.src} />` ⇒ TS 编译红（src 可选）。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { captionAudioWarnings } from '../lib/remotion/caption-audio-audit.js'
import { validateManifest } from '../lib/remotion/manifest.js'
import '../lib/errors/catalog.js'

function base(tracks) {
  return {
    id: 'comp-s6',
    meta: { title: 's6', width: 1920, height: 1080, fps: 30, durationInFrames: 600, lint: 'off' },
    tracks,
  }
}

function caption(overrides = {}) {
  return {
    id: 'cap1',
    type: 'caption',
    text: '这是第一句',
    src: '/canvas-studio/assets/p1/narration.mp3',
    startFrame: 0,
    durationInFrames: 100,
    ...overrides,
  }
}

test('S6 ①：同一 src 被 2 条 selfPlay caption 引用 ⇒ warning 点名两条轨 + 给出正解', () => {
  const result = validateManifest(base([
    caption({ id: 'cap1' }),
    caption({ id: 'cap2', startFrame: 100 }),
  ]))
  assert.deepEqual(result.errors, [], result.errors.join('；'))
  const hit = result.warnings.find((w) => /同一 src 被 2 条 caption 自播/.test(w) && /cap1、cap2/.test(w))
  assert.ok(hit !== undefined, `必须点名两条轨并给正解：\n${result.warnings.join('\n')}`)
  assert.match(hit, /displayOnly/, 'warning 必须写出 displayOnly + voiceOver 正解')
  assert.match(hit, /不要切音频/, 'warning 必须劝阻切音频（260–290ms/屏 是会话实测教训）')
})

test('S6 ①b：审计纯函数与 validateManifest 同结论（3 条同 src ⇒ 报 3）', () => {
  const manifest = base([
    caption({ id: 'a' }),
    caption({ id: 'b', startFrame: 100 }),
    caption({ id: 'c', startFrame: 200 }),
  ])
  const warnings = captionAudioWarnings(manifest)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /被 3 条 caption 自播.*a、b、c/)
})

test('S6 ②：不同 src / 单条 caption ⇒ 不报', () => {
  assert.deepEqual(captionAudioWarnings(base([caption({ id: 'cap1' })])), [])
  const two = captionAudioWarnings(base([
    caption({ id: 'cap1' }),
    caption({ id: 'cap2', src: '/canvas-studio/assets/p1/other.mp3', startFrame: 100 }),
  ]))
  assert.deepEqual(two, [])
})

test('S6 ③：displayOnly —— src 可省、不进重复审计、不算出声源', () => {
  const manifest = base([
    caption({ id: 'cap1', srcMode: 'displayOnly', src: undefined }),
    caption({ id: 'cap2', srcMode: 'displayOnly', src: undefined, startFrame: 100 }),
  ])
  assert.deepEqual(captionAudioWarnings(manifest), [], 'displayOnly 不自播 ⇒ 无重复自播问题')
  const result = validateManifest(manifest)
  assert.deepEqual(result.errors, [], `displayOnly 缺 src 必须合法：${result.errors.join('；')}`)
  assert.deepEqual(result.warnings.filter((w) => /同一 src/.test(w)), [])
})

test('S6 ③b：displayOnly + audio.voiceOver 同 src ⇒ 不再误报双重播放（正解组合必须绿灯）', () => {
  const result = validateManifest({
    ...base([caption({ id: 'cap1', srcMode: 'displayOnly', src: undefined })]),
    audio: { voiceOverUrl: '/canvas-studio/assets/p1/narration.mp3' },
  })
  assert.deepEqual(result.errors, [], result.errors.join('；'))
  assert.deepEqual(result.warnings.filter((w) => /双重人声/.test(w)), [], 'displayOnly 不自播 ⇒ 无双重播放')
})

test('S6 ④：非法 srcMode 拒收；selfPlay 缺 src 拒收（向后兼容不放松）', () => {
  const badMode = validateManifest(base([caption({ srcMode: 'silent' })]))
  assert.ok(badMode.errors.some((e) => /srcMode 非法/.test(e)), badMode.errors.join('；'))
  const noSrc = validateManifest(base([caption({ src: undefined })]))
  assert.ok(noSrc.errors.some((e) => /src 必须/.test(e)), noSrc.errors.join('；'))
})

test('S6 ⑤：summarizeManifestAudio —— displayOnly 不算出声源（selfPlay 照算）', async () => {
  const { summarizeManifestAudio } = await import('../lib/remotion/manifest.js')
  const displayOnly = summarizeManifestAudio(base([
    caption({ id: 'cap1', srcMode: 'displayOnly', src: undefined }),
  ]))
  assert.equal(displayOnly.audibleSources, 0, '纯显示轨没有声音，算了会误判「有音频」')
  const selfPlay = summarizeManifestAudio(base([caption({ id: 'cap1' })]))
  assert.equal(selfPlay.audibleSources, 1, 'selfPlay（缺省）保持旧行为')
})
