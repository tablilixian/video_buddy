/**
 * CV-515（REQ-042 阶段 2）：PromptSpec 六段反解 / 组装 / guard 强制 —— 纯函数直连。
 *
 * 铁律锚点：
 * - **round-trip 逐字节同构**：composeVideoPrompt(parseVideoPromptSpec(x)) === x
 *   （对规范六段文本）。提示词是重放参数，字节漂移就是语义漂移。
 * - **反向变异锚**：① 剥 guard 的正则坏了（模板句进 description）→「guard 剥离」
 *   用例必红；② compose 段序写错 →「段序与组装形态」用例必红。
 *
 * 运行：corepack yarn test:smoke（先 corepack yarn build —— 从 ../lib 导入）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SIX_SEGMENT_NAMES,
  composeVideoPrompt,
  guardSentences,
  parseVideoPromptSpec,
  upgradeGuardSpec,
} from '../lib/prompt-spec.js'

/** 规范六段式样本（段名行独占、段间恰好一个空行、无尾随换行）。 */
const CANONICAL = [
  'subject_definitions:',
  '<Subject 1> is the young woman in <Picture 1>, with long dark hair and a blue cardigan.',
  '<Picture 2> is the first frame of [Shot 1].',
  '',
  'summary:',
  '[reference generation] The target video shows the woman walking through a desert.',
  '',
  'retention_analysis:',
  '<Subject 1> (appears in [Shot 1]): fully_preserved - her appearance is kept from <Picture 1>.',
  '<Picture 2> ([Shot 1] first frame): fully_preserved - the shot begins from <Picture 2>.',
  '',
  'detailed_description:',
  'The target video is in a cinematic documentary style with warm desert tones.',
  '[Shot 1] The woman pedals across a dune ridge while heat haze shimmers above the sand.',
  '',
  'overall_soundscape:',
  'Dry wind blows steadily across the dunes with faint sand grit against the bicycle chain.',
  '',
  'non_diegetic_music:',
  'Sparse ambient pads at a slow tempo underline the vastness of the desert.',
].join('\n')

test('六段段名顺序白名单：段名齐全且顺序不可变', () => {
  assert.deepEqual(SIX_SEGMENT_NAMES, [
    'subject_definitions',
    'summary',
    'retention_analysis',
    'detailed_description',
    'overall_soundscape',
    'non_diegetic_music',
  ])
})

test('parse：规范六段式逐段反解，段体不含段名行与分隔空行', () => {
  const spec = parseVideoPromptSpec(CANONICAL)
  assert.ok(spec !== null)
  assert.equal(spec.subjects?.startsWith('<Subject 1> is the young woman'), true)
  assert.equal(spec.summary, '[reference generation] The target video shows the woman walking through a desert.')
  assert.equal(spec.retention?.includes('fully_preserved'), true)
  assert.equal(spec.description?.startsWith('The target video is in a cinematic documentary style'), true)
  assert.equal(spec.description?.includes('[Shot 1] The woman pedals'), true)
  assert.equal(spec.soundscape?.startsWith('Dry wind'), true)
  assert.equal(spec.music?.startsWith('Sparse ambient pads'), true)
  // 样本开头无系统护栏句 → guard = ''（legacy 原样）。
  assert.equal(spec.guard, '')
})

test('反向变异锚 · guard 剥离：模板句进 guard 键，风格句保留在 description', () => {
  const withGuard = CANONICAL.replace(
    'detailed_description:\nThe target video is in a cinematic documentary style',
    `detailed_description:\n${guardSentences('9:16')} The target video is in a cinematic documentary style`,
  )
  const spec = parseVideoPromptSpec(withGuard)
  assert.ok(spec !== null)
  // 剥进 guard 键的必须是**逐字节**的模板句（含 9:16 画幅参数化）。
  assert.equal(spec.guard, guardSentences('9:16'))
  assert.equal(spec.description?.startsWith('The target video is in a cinematic documentary style'), true)
  // round-trip：剥完再装回去，逐字节还原。
  assert.equal(composeVideoPrompt(spec), withGuard)
  // 风格句（「The target video is in a …」开头）绝不能被误剥进 guard。
  assert.equal(spec.description?.includes('cinematic documentary style'), true)
})

test('parse 拒收：三段式 / 纯文本 / 段名乱序 / 首块前有正文 → null（绝不猜）', () => {
  // 三段式 base：段名同行写法。
  assert.equal(parseVideoPromptSpec('integrated_multimodal_description: [Shot 1] A woman rides a bike.\n\noverall_soundscape: Wind.\n\nnon_diegetic_music: Piano.'), null)
  // 纯文本。
  assert.equal(parseVideoPromptSpec('A woman rides a bicycle across the desert at sunset.'), null)
  // 段名乱序（summary 提到最前）。
  const shuffled = CANONICAL.replace('subject_definitions:', '@@HEAD@@').replace('summary:', 'subject_definitions:').replace('@@HEAD@@', 'summary:')
  assert.equal(parseVideoPromptSpec(shuffled), null)
  // 段名缺一段（少 non_diegetic_music）。
  const missing = CANONICAL.split('\n\n').slice(0, 5).join('\n\n')
  assert.equal(parseVideoPromptSpec(missing), null)
  // 首段名行之前有正文（前缀注入后的形态）。
  assert.equal(parseVideoPromptSpec(`Cinematic style，${CANONICAL}`), null)
})

test('反向变异锚 · 组装形态：段名行独占、段间恰一空行、guard 拼在 description 最前', () => {
  const spec = parseVideoPromptSpec(CANONICAL)
  assert.ok(spec !== null)
  assert.equal(composeVideoPrompt(spec), CANONICAL)
  // 组装形态逐字节断言（段序写错/空行漂移必红）。
  assert.match(composeVideoPrompt(spec), /^subject_definitions:\n/)
  assert.match(composeVideoPrompt(spec), /\n\nsummary:\n/)
  assert.match(composeVideoPrompt(spec), /\n\nretention_analysis:\n/)
  assert.match(composeVideoPrompt(spec), /\n\ndetailed_description:\n/)
  assert.match(composeVideoPrompt(spec), /\n\noverall_soundscape:\n/)
  assert.match(composeVideoPrompt(spec), /\n\nnon_diegetic_music:\n/)
  assert.equal(composeVideoPrompt(spec).endsWith('vastness of the desert.'), true)
})

test('compose：guard 非空拼在 description 最前；sceneZh 不进发送文本；缺段跳过', () => {
  const spec = parseVideoPromptSpec(CANONICAL)
  assert.ok(spec !== null)
  const upgraded = upgradeGuardSpec(spec, '16:9')
  const text = composeVideoPrompt(upgraded)
  assert.equal(text.includes(`detailed_description:\n${guardSentences('16:9')} The target video is in a cinematic`), true)
  // sceneZh 只给用户看，绝不发送。
  const withZh = { ...upgraded, sceneZh: '一个女人骑单车穿过沙漠，热浪在沙丘上翻滚。' }
  assert.equal(composeVideoPrompt(withZh), text)
  // 缺段跳过：只给 description 一段也组装成功（不发明段名）。
  const partial = { description: '[Shot 1] Test.' }
  assert.equal(composeVideoPrompt(partial), 'detailed_description:\n[Shot 1] Test.')
})

test('upgradeGuardSpec：guard 为空才补模板句；已有护栏句不重复注入', () => {
  const spec = parseVideoPromptSpec(CANONICAL)
  assert.ok(spec !== null)
  const once = upgradeGuardSpec(spec, '9:16')
  assert.equal(once.guard, guardSentences('9:16'))
  // 再升一次不重复（guard 已非空）。
  const twice = upgradeGuardSpec(once, '9:16')
  assert.equal(twice.guard, guardSentences('9:16'))
  assert.equal(composeVideoPrompt(twice), composeVideoPrompt(once))
  // guard 缺省键（UI 只写 sceneZh 的手搭 spec）不注入——undefined !== ''。
  const bare = { description: '[Shot 1] Test.' }
  assert.equal(upgradeGuardSpec(bare, '16:9').guard, undefined)
})

test('guardSentences：画幅参数化，非法值回落 16:9；句式固定（parse 靠它剥离）', () => {
  assert.equal(guardSentences('9:16').startsWith('The target video is in 9:16 aspect ratio.'), true)
  assert.equal(guardSentences().startsWith('The target video is in 16:9 aspect ratio.'), true)
  assert.equal(guardSentences('garbage!!').startsWith('The target video is in 16:9 aspect ratio.'), true)
  assert.equal(guardSentences().includes('No on-screen text, subtitles, captions, or watermarks appear in any frame of the video.'), true)
})
