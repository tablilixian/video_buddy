/**
 * REQ-042 阶段 4（CV-517）：ComposeTrace —— 发送全文常驻 + 来源键标注。
 *
 * 核心不变式：`composeTrace().text` 必须逐字节等于 generate.ts 发送侧
 * `composeImagePrompt({...params, prompt: spec ? composeVideoPrompt(spec) : prompt})`。
 * 反向变异锚：把 spec 判据改成无条件 / 把前缀顺序改掉，都会红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { composeTrace } from '../lib/compose-trace.js'
import { composeVideoPrompt, hasPromptSpecSegments } from '../lib/prompt-spec.js'
import { composeImagePrompt } from '../lib/prompt-injection.js'

const spec = {
  subjects: '<Subject 1> is a rider.',
  summary: '[reference generation] test.',
  retention: '<Subject 1>: fully_preserved - kept.',
  description: '[Shot 1] She rides.',
  soundscape: 'Wind.',
  music: 'Piano.',
  guard: 'The target video is in 16:9 aspect ratio. No on-screen text, subtitles, captions, or watermarks appear in any frame of the video.',
  sceneZh: '她骑车。',
}

test('CV-517：trace.text 逐字节等于 generate.ts 发送侧（spec 优先车道）', () => {
  const params = {
    prompt: 'legacy prompt that must not be sent',
    promptSpec: spec,
    pacingPrefix: '节奏 一镜到底：单镜头到底，全程不切',
    cameraPrefix: '阿莱 35mm',
    stylePrefix: '胶片质感',
  }
  const expectedBody = composeVideoPrompt(spec)
  const expected = composeImagePrompt({ ...params, prompt: expectedBody })
  const trace = composeTrace(params)
  assert.equal(trace.body, expectedBody)
  assert.equal(trace.text, expected)
  assert.equal(trace.fromSpec, true)
  assert.equal(trace.text.includes('legacy prompt that must not be sent'), false)
  assert.equal(trace.text.includes('她骑车'), false, 'sceneZh 不进发送文本')
})

test('CV-517 ★变异锚：spec 无段体时回落 prompt 原文（把判据改无条件即红）', () => {
  const onlyZh = { sceneZh: '只存了中文场景' }
  assert.equal(hasPromptSpecSegments(onlyZh), false)
  const trace = composeTrace({ prompt: 'plain prompt', promptSpec: onlyZh, stylePrefix: 'style' })
  assert.equal(trace.fromSpec, false)
  assert.equal(trace.body, 'plain prompt')
  assert.equal(trace.text, composeImagePrompt({ prompt: 'plain prompt', stylePrefix: 'style' }))
})

test('CV-517：来源键顺序 = 注入顺序 + 正文键（前缀来源可标注）', () => {
  const trace = composeTrace({
    prompt: 'plain', promptSpec: spec,
    pacingPrefix: 'pacing', cameraPrefix: 'camera', stylePrefix: 'style',
  })
  assert.deepEqual(trace.entries.map(entry => entry.key), ['pacingPrefix', 'cameraPrefix', 'stylePrefix', 'promptSpec'])
  assert.equal(trace.entries[0]?.value, 'pacing')
  assert.equal(trace.entries[3]?.label.includes('PromptSpec'), true)
})

test('CV-517：三前缀全空也出 trace（发送全文常驻，不再整条消失）', () => {
  const trace = composeTrace({ prompt: 'plain' })
  assert.equal(trace.text, 'plain')
  assert.deepEqual(trace.entries.map(entry => entry.key), ['prompt'])
})

test('CV-517：StyleHintBar 接线守卫 —— 用 compose-trace、渲染来源键、空前缀不返回 null', async () => {
  const src = await readFile(new URL('../src/client/canvas/StyleHintBar.tsx', import.meta.url), 'utf8')
  assert.match(src, /composeTrace\(\{/u)
  assert.match(src, /entry\.key/u, '必须把来源键渲染出来')
  assert.equal(/三前缀全空[\s\S]{0,80}return null/u.test(src), false, '不能因空前缀整条消失')
  const card = await readFile(new URL('../src/client/canvas/NodeInputCard.tsx', import.meta.url), 'utf8')
  assert.match(card, /promptSpec: rawSpec as VideoPromptSpec/u, '输入卡必须把 spec 快照传给预览')
})


test('RV-1211 ★变异锚：中文场景槽未编辑态跟随外部 spec 更新（删 dirty/effect 必红）', async () => {
  const card = await readFile(new URL('../src/client/canvas/NodeInputCard.tsx', import.meta.url), 'utf8')
  const start = card.indexOf('function SceneZhSlot(')
  assert.ok(start > 0)
  const seg = card.slice(start, start + 2200)
  assert.match(seg, /const \[dirty, setDirty\] = useState\(false\)/u)
  assert.match(seg, /useEffect\(\(\) => \{[\s\S]*if \(!dirty\) setDraft\(savedZh\)/u, '外部值变化时未编辑态必须同步')
  assert.match(seg, /onChange=\{event => \{ setDraft\(event\.target\.value\); setDirty\(true\) \}\}/u, '用户正在编辑才保留本地 draft')
})

test('REQ-043（CV-519）：前缀退场后 trace 也不列前缀条目（列了就是撒谎）', () => {
  const spec = {
    subjects: '<Subject 1> …',
    summary: 'A slow push-in.',
    guard: 'The target video is in 16:9 aspect ratio. No on-screen text, subtitles, captions, or watermarks appear in any frame of the video.',
  }
  const legacy = composeTrace({ prompt: 'raw', promptSpec: spec, pacingPrefix: '一镜到底', stylePrefix: '电影感' })
  assert.ok(legacy.entries.some(entry => entry.key === 'stylePrefix'), '不退场时前缀条目必须在')
  assert.ok(legacy.text.includes('电影感'), '不退场时发送文本带前缀')

  const retired = composeTrace({
    prompt: 'raw', promptSpec: spec, pacingPrefix: '一镜到底', stylePrefix: '电影感', retirePrefixes: true,
  })
  assert.equal(retired.text, legacy.body, '退场后发送文本 === 正文')
  assert.equal(retired.entries.some(entry => entry.key === 'stylePrefix'), false, '退场后不得再列风格前缀')
  assert.equal(retired.entries.some(entry => entry.key === 'pacingPrefix'), false, '退场后不得再列节奏前缀')
  assert.equal(retired.entries.length, 1, '只剩正文一条')
  assert.equal(retired.fromSpec, true, 'spec 优先判据不变')
})
