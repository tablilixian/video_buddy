/**
 * CV-550 · 音频卡改版阶段 C：纯函数 + 三张卡接线 + 裁剪通道守卫。
 *
 * 锁住五件事：
 * 1. `musicTagsOf` / `musicPromptTextOf`：中文词条 → 英文 tags 顺序固定、自由段原样、
 *    纯器乐自动补排除词且不重复；
 * 2. `audio-card-state`（源码级）：配乐 `caption_prompt` = 英文 tags 成品（预览 = 发送）、
 *    `voice_free` 回填原文、显式时长优先、歌词双写与 `lyrics_prompt` 仅开关开时写；
 * 3. `audio-card-mode`：五形态判据 / 来源归类 / 裁剪区间三路兜底 / mm:ss 时钟；
 * 4. 裁剪通道：host 路由 → client API → store action → StudioFrame handler → 裁剪卡，
 *    本地 ffmpeg 不花积分；
 * 5. 白话术语：不出现 instruct / system_prompt / 音色锚。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { MUSIC_TAG_DIMS, INSTRUMENTAL_EXCLUDE_TAGS, musicTagsOf, musicPromptTextOf } from '../lib/audio-params.js'
import { audioCardModeOf, audioSourceTagOf, cutRangeOf, formatAudioClock } from '../lib/audio-card-mode.js'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('CV-550 C1 配乐 tags：中文词条按固定维序转英文 + 自由段原样 + 纯器乐排除词', () => {
  // 词条维度固定五维：风格 / 情绪 / 场景 / 乐器 / 节奏。
  assert.deepEqual(MUSIC_TAG_DIMS.map(d => d.key), ['style', 'emotion', 'scene', 'instrument', 'rhythm'])
  // 顺序按 MUSIC_TAG_DIMS 走（与选中顺序无关）。
  const tags = musicTagsOf({ rhythm: ['慢板'], style: ['温暖钢琴'] }, '', false)
  assert.deepEqual(tags, ['warm piano', 'slow tempo'])
  // 自由段原样作为一段 tag（英文原样，中文原样）。
  const withFree = musicTagsOf({ style: ['温暖钢琴'] }, '  warm piano, soft pad  ', false)
  assert.equal(withFree[withFree.length - 1], 'warm piano, soft pad')
  // 纯器乐：自动补排除词，且不重复已写进 text 的词。
  const inst = musicTagsOf({}, 'ambient', true)
  assert.ok(inst.includes('instrumental'))
  for (const tag of INSTRUMENTAL_EXCLUDE_TAGS) assert.ok(inst.includes(tag), `缺排除词 ${tag}`)
  const manual = musicTagsOf({}, 'instrumental, ambient', true)
  assert.equal(manual.filter(tag => tag === 'instrumental').length, 0, '文本已含的排除词不再单独追加')
  assert.equal(manual.join(', ').split('instrumental').length - 1, 1, '成品里 instrumental 只出现一次')
  // 成品 = join(', ')。
  assert.equal(musicPromptTextOf(['a', 'b']), 'a, b')
  assert.equal(musicPromptTextOf([]), '')
})

test('CV-550 C1 卡态：预览 = 发送（caption_prompt 成品）+ voice_free 回填 + 显式时长优先', async () => {
  const state = await read('src/client/canvas/audio-card-state.ts')
  // 预览与发送同源：musicCaptionOf 只此一处实现。
  assert.match(state, /export function musicCaptionOf\(state: Pick<AudioCardState, 'sel' \| 'free' \| 'lyricsOn'>\): string \{\n\s*return musicPromptTextOf\(musicTagsOf\(state\.sel, state\.free, !state\.lyricsOn\)\)/, 'musicCaptionOf 必须走 musicTagsOf')
  assert.match(state, /params\.caption_prompt = musicCaptionOf\(state\)/, 'caption_prompt 必须写英文 tags 成品')
  assert.match(state, /params\.voice_free = state\.free/, 'voice_free 必须写自由描述原文（重开回填）')
  // 读路径：voice_free 存在即认（含空串），缺省回退 caption_prompt / prompt。
  assert.match(state, /const musicFree = audioParamStringPresent\(raw, \['voice_free', 'voiceFree'\]\)/, '配乐自由段必须优先读 voice_free')
  assert.match(state, /musicFree !== null \? musicFree : audioParamString\(raw, \['caption_prompt', 'prompt'\]\)/, '缺省回退 caption_prompt/prompt')
  assert.match(state, /function audioParamStringPresent\(/, '必须区分「键存在且为空串」与「键缺失」')
  // 歌词双写：lyrics（卡态）始终写；lyrics_prompt（host 契约）仅开关开且非空才写。
  assert.match(state, /if \(state\.lyrics\.trim\(\) !== ''\) params\.lyrics = state\.lyrics/, '歌词必须写卡态键')
  assert.match(state, /if \(state\.lyricsOn && state\.lyrics\.trim\(\) !== ''\) params\.lyrics_prompt = state\.lyrics/, '关掉开关不得写 lyrics_prompt')
  // 时长仅配乐写；speed / pitchSemitones / shotNodeIds 透传不丢。
  assert.match(state, /if \(state\.fn === 'music'\) \{\n\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*params\.instrumental = !state\.lyricsOn \|\| state\.lyrics\.trim\(\) === ''\n\s*params\.caption_prompt = musicCaptionOf\(state\)\n\s*params\.voice_free = state\.free\n\s*if \(state\.duration !== null\) params\.duration = state\.duration/, 'duration 仅配乐分支写')
  assert.match(state, /if \(state\.speed !== null\) params\.speed = state\.speed/, 'speed 必须透传')
  assert.match(state, /if \(state\.pitch !== null\) params\.pitchSemitones = state\.pitch/, 'pitchSemitones 必须透传')
  assert.match(state, /if \(state\.shotNodeIds\.length > 0\) params\.shotNodeIds = \[\.\.\.state\.shotNodeIds\]/, 'shotNodeIds 必须透传')
  // 卡内时长：显式 duration 优先，缺省才退回估算（再缺省 30s）；步进 ±5、夹取 1–300。
  const card = await read('src/client/canvas/AudioInputCard.tsx')
  assert.match(card, /const audioMusicDuration = audio\.duration \?\? \(audioEst > 0 \? audioEst : DURATION_FALLBACK\)/, '时长显式优先')
  assert.match(card, /const setMusicDuration = \(next: number\): void => \{\n\s*commitAudio\(\{ \.\.\.audio, duration: clampDuration\(next\) \}\)/, '显式时长改动写 duration')
  assert.match(card, /const DURATION_MIN = 1\nconst DURATION_MAX = 300\nconst DURATION_FALLBACK = 30\nconst DURATION_STEP = 5/, '时长常量必须 1–300 / 30 / ±5')
  assert.match(card, /const audioQuoteParams: CreditQuoteParams \| null = audio\.fn === 'music'/, '报价参数必须与发送同源')
  assert.match(card, /prompt: musicCaptionOf\(audio\), lyrics: audio\.lyrics, instrumental: !audio\.lyricsOn \|\| audio\.lyrics\.trim\(\) === '', duration: audioMusicDuration/, '报价必须用成品 tags + 同一时长 + 同一 instrumental 口径')
})

test('CV-550 C1 形态判据：五形态 / 来源归类 / 裁剪区间兜底 / mm:ss', () => {
  const node = (extra) => ({ id: 'n1', kind: 'audio', title: '音频', x: 0, y: 0, width: 320, height: 56, createdAt: 0, ...extra })
  assert.equal(audioCardModeOf(node({ toolName: 'music_generation', generationPrompt: '{"prompt":"warm"}' })), 'music')
  assert.equal(audioCardModeOf(node({ toolName: 'tts_voiceover', generationPrompt: '{"fn":"voice","txt_prompt":"你好"}' })), 'voice')
  assert.equal(audioCardModeOf(node({ toolName: 'tts_voiceover', generationPrompt: '{"fn":"design","txt_prompt":"你好"}' })), 'design')
  assert.equal(audioCardModeOf(node({ toolName: 'cut_audio', generationPrompt: '{"start":0,"end":5}' })), 'cut')
  assert.equal(audioCardModeOf(node({ url: '/a.mp3' })), 'agent')
  // 来源归类。
  assert.equal(audioSourceTagOf(node({ toolName: 'cut_audio' })), 'cut')
  assert.equal(audioSourceTagOf(node({ origin: 'manual', url: '/a.mp3' })), 'upload')
  assert.equal(audioSourceTagOf(node({ toolName: 'tts_voiceover', generationPrompt: '{}' })), 'generated')
  assert.equal(audioSourceTagOf(node({ url: '/a.mp3' })), 'imported')
  // 裁剪区间：① generationPrompt 数值 → ② 标题「裁剪 a–b s」→ ③ 0..duration。
  assert.deepEqual(cutRangeOf(node({ toolName: 'cut_audio', generationPrompt: '{"start":2.5,"end":7.5}' })), { start: 2.5, end: 7.5 })
  assert.deepEqual(cutRangeOf(node({ toolName: 'cut_audio', title: '素材 · 裁剪 3–9s' })), { start: 3, end: 9 })
  assert.deepEqual(cutRangeOf(node({ toolName: 'cut_audio', duration: 12 })), { start: 0, end: 12 })
  // 时钟。
  assert.equal(formatAudioClock(0), '00:00')
  assert.equal(formatAudioClock(75), '01:15')
  assert.equal(formatAudioClock(Number.NaN), '00:00')
})

test('CV-550 C3 裁剪通道：路由 → API → store → frame → 裁剪卡全链接通', async () => {
  const routes = await read('src/routes.ts')
  const api = await read('src/client/api.ts')
  const store = await read('src/client/project-store.ts')
  const frame = await read('src/client/StudioFrame.tsx')
  const surface = await read('src/client/canvas/CanvasSurface.tsx')
  const cutCard = await read('src/client/canvas/AudioCutCard.tsx')
  // host 路由：POST 校验 + 来源节点读取 + 本地裁剪，不花积分。
  assert.match(routes, /const ROUTE_CUT_AUDIO = '\/canvas-studio\/cut-audio'/, '必须注册 cut-audio 路由')
  assert.match(routes, /cutAudioSegment\(registry, projectId, \{ file, start, end \}, controller\.signal\)/, '路由必须走本地 cutAudioSegment')
  // client API。
  assert.match(api, /export interface StudioAudioCutPayload \{\n\s*readonly url: string\n\s*readonly assetFile: string\n\s*readonly duration: number\n\s*readonly start: number\n\s*readonly end: number/, 'API 返回契约必须齐全')
  assert.match(api, /export async function cutStudioAudio\(\n\s*projectId: string,\n\s*sourceNodeId: string,\n\s*start: number,\n\s*end: number,\n\s*signal\?: AbortSignal,\n\): Promise<StudioAudioCutPayload>/, '必须暴露 cutStudioAudio')
  assert.match(api, /\/canvas-studio\/cut-audio/, 'API 必须 POST 到 cut-audio 路由')
  // store：裁剪落新卡（cut_audio + sourceIds + 区间参数），源节点保留。
  assert.match(store, /addAudioCutNode: \(draft: ProjectStoreState, projectId: string, asset: \{ url: string; title: string; duration: number; start: number; end: number; sourceNodeId: string \}\) => void/, 'store 接口必须有 addAudioCutNode')
  assert.match(store, /toolName: 'cut_audio',\n\s*origin: 'manual',\n\s*sourceIds: \[asset\.sourceNodeId\],/, '裁剪卡必须带 cut_audio + sourceIds')
  assert.match(store, /generationPrompt: JSON\.stringify\(\{ start: asset\.start, end: asset\.end \}\),/, '裁剪卡必须落区间参数')
  // frame：handler + 透传 + 标题带「裁剪 a–b s」。
  assert.match(frame, /const handleCutAudio = async \(sourceNodeId: string, start: number, end: number\): Promise<boolean> => \{/, 'frame 必须有 handleCutAudio')
  assert.match(frame, /const payload = await cutStudioAudio\(projectId, sourceNodeId, start, end\)/, 'handler 必须调 cutStudioAudio')
  assert.match(frame, /actions\.addAudioCutNode\(projectId, \{/, 'handler 必须落裁剪卡')
  assert.match(frame, /onCutAudio=\{handleCutAudio\}/, 'CanvasSurface 必须拿到 onCutAudio')
  // 裁剪卡：区间可改 + 重新裁剪（不花积分）+ 来源跳转。
  assert.match(surface, /onCutAudio\?\(sourceNodeId: string, start: number, end: number\): Promise<boolean>/, '画布层必须声明 onCutAudio')
  assert.match(cutCard, /onCutAudio\?\(sourceNodeId: string, start: number, end: number\): Promise<boolean>/, '裁剪卡必须接 onCutAudio')
  assert.match(cutCard, /const \[start, setStart\] = useState\(initial\.start\)/, '裁剪卡必须可改起点')
  assert.match(cutCard, /t\('vinAudCutLocalChip'\)/, '裁剪卡必须标明本地 ffmpeg 不花积分')
  assert.match(cutCard, /t\('vinAudCutRecut'\)/, '裁剪卡必须有重新裁剪按钮')
})

test('CV-550 C2 交给 agent 卡：四个快捷意图 + 只填不发 + 不自动提交', async () => {
  const agent = await read('src/client/canvas/AudioAgentCard.tsx')
  assert.match(agent, /const AUDIO_AGENT_INTENTS: readonly \{ readonly labelKey: StudioUiKey; readonly textKey: StudioUiKey \}\[\] = \[/, '必须定义快捷意图清单')
  for (const key of ['vinAudAgentIntentTrim', 'vinAudAgentIntentTranscribe', 'vinAudAgentIntentBeats', 'vinAudAgentIntentTimbre']) {
    assert.match(agent, new RegExp(`labelKey: '${key}'`), `缺快捷意图 ${key}`)
  }
  assert.match(agent, /onClick=\{\(\) => \{ setText\(t\(intent\.textKey\)\) \}\}/, '快捷意图只填输入框')
  assert.match(agent, /t\('vinAudAgentHint'\)/, '必须说明快捷意图不会自动发送')
  assert.match(agent, /t\('vinAudAgentFoot'\)/, '底栏必须注明只填入对话输入框')
})

test('CV-550 白话术语：字典不出现 instruct / system_prompt / 音色锚', async () => {
  const dicts = await read('src/client/studio-ui-dicts.ts')
  const zhBlock = dicts.slice(dicts.indexOf('vinAudSrcGenerated'), dicts.indexOf('vinEnhanceTitle'))
  assert.ok(zhBlock.length > 0, '必须定位到 vinAud 字典段')
  for (const banned of ['instruct', 'system_prompt', '音色锚']) {
    assert.equal(zhBlock.includes(banned), false, `白话术语段不得出现 ${banned}`)
  }
  assert.match(zhBlock, /vinAudOpVoice: '配音'/, '配音术语必须白话')
  assert.match(zhBlock, /vinAudOpDesign: '音色设计'/, '音色设计术语必须白话')
  assert.match(zhBlock, /vinAudOpMusic: '配乐（BGM）'/, '配乐术语必须白话')
  assert.match(zhBlock, /vinAudSecRef: '参考音色'/, '参考音色术语必须白话')
})
