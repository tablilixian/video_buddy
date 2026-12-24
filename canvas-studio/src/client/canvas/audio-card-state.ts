/**
 * 音频编辑卡（配乐 / 配音 / 音色设计）的**卡态**：解析 / 整体重建写回（CV-550）。
 *
 * 从 `NodeInputCard.tsx` 拆出（该文件逼近 2,400 行闸线，且音频改版后是三张独立卡）。
 * 口径与 REQ-032 一脉相承：
 * - 卡态是七元组 + 宿主透传字段；每次变更**整体重建**参数串（不 spread 旧键 ——
 *   CS-PARAM-001「fn 切换残留上一形态的键」的结构性防线）。
 * - 读路径兼容新旧两套键形（见 `src/audio-params.ts` 文件头）；`[Instrumental]`
 *   哨兵读作「无歌词」。
 * - 写回统一成卡态键形；配乐另写 `caption_prompt` = **英文 tags 成品**
 *   （`musicPromptTextOf(musicTagsOf(...))`）与 `voice_free` = 用户自由描述原文
 *   （重开回填用），`duration` 写显式时长。
 */
import { INSTRUMENTAL_LYRICS } from '../../contracts/canvas.js'
import { musicPromptTextOf, musicTagsOf } from '../../audio-params.js'
import { generationParamOf } from '../../node-params.js'
import { composeSpeechInstruct, type AudioFn, type VoiceSel } from '../../voice-dims.js'

/** 音频卡内存态（七元组 + duration / ref + 宿主透传字段）。 */
export interface AudioCardState {
  fn: AudioFn
  sel: VoiceSel
  free: string
  body: string
  lyrics: string
  lyricsOn: boolean
  ref: string | null
  duration: number | null
  /** 宿主 ffmpeg 后处理参数（CV-550 A2）：落卡保真，编辑卡改词不丢。 */
  speed: number | null
  pitch: number | null
  /** 显式绑镜（host 落盘的 `shotNodeIds`）：落卡保真，编辑不丢。 */
  shotNodeIds: readonly string[]
}

/** 生成参数里取字符串（键名按序找第一个字符串值；缺省 = 空串）。 */
export function audioParamString(raw: string | undefined, keys: readonly string[]): string {
  for (const key of keys) {
    const value = generationParamOf(raw, key)
    if (typeof value === 'string') return value
  }
  return ''
}

/** 同 `audioParamString`，但「键存在且为空串」也命中；全缺返回 null。 */
function audioParamStringPresent(raw: string | undefined, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = generationParamOf(raw, key)
    if (typeof value === 'string') return value
  }
  return null
}

/** 生成参数里取选中集（voice_sel 对象：dimKey → string[]；非法形状一律视同未设置）。 */
export function audioParamSel(raw: string | undefined): VoiceSel {
  for (const key of ['voice_sel', 'voiceSel']) {
    const value = generationParamOf(raw, key)
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const out: Record<string, readonly string[]> = {}
      for (const [dim, words] of Object.entries(value as Record<string, unknown>)) {
        if (Array.isArray(words) && words.every(word => typeof word === 'string')) out[dim] = words as string[]
      }
      return out
    }
  }
  return {}
}

/**
 * 音频参数 → 内存态。读取优先级：蛇形（后端契约 / host 落卡）→ 驼峰（agent
 * pending 工具入参 text/instructPrompt/prompt/lyrics）；fn 缺失按 toolName 推断；
 * 歌词带 host 的 `[Instrumental]` 纯器乐哨兵时读作「无歌词」（CV-130）。
 *
 * 配乐自由描述优先读卡态 `voice_free`（存在即认，空串也算），缺省回退旧节点 /
 * host 落卡的 `caption_prompt` / `prompt`（那一份已经是英文 tags 成品）。
 */
export function parseAudioState(raw: string | undefined, toolName: string | undefined): AudioCardState {
  const fnRaw = generationParamOf(raw, 'fn')
  const fn: AudioFn = fnRaw === 'voice' || fnRaw === 'design' || fnRaw === 'music'
    ? fnRaw
    : toolName === 'music_generation' ? 'music' : 'voice'
  // CV-550 A1：`lyrics`（卡态 / host 新键）与 `lyrics_prompt`（host 旧键）都认，
  // 且 `[Instrumental]` 哨兵在两个键上都读作「无歌词」。
  const stateLyrics = audioParamString(raw, ['lyrics'])
  const hostLyrics = audioParamString(raw, ['lyrics_prompt'])
  const lyrics = stateLyrics !== '' ? (stateLyrics === INSTRUMENTAL_LYRICS ? '' : stateLyrics) : hostLyrics === INSTRUMENTAL_LYRICS ? '' : hostLyrics
  const lyricsOnRaw = generationParamOf(raw, 'lyrics_on') ?? generationParamOf(raw, 'lyricsOn')
  // 2026-12-24：后端 instrumental 开关（true = 纯器乐）。旧节点无此键，按有无歌词推导。
  const instrumentalRaw = generationParamOf(raw, 'instrumental')
  const durationRaw = generationParamOf(raw, 'duration')
  const ref = audioParamString(raw, ['refaudio'])
  const speedRaw = generationParamOf(raw, 'speed')
  const pitchRaw = generationParamOf(raw, 'pitchSemitones')
  const shotRaw = generationParamOf(raw, 'shotNodeIds')
  const musicFree = audioParamStringPresent(raw, ['voice_free', 'voiceFree'])
  return {
    fn,
    sel: audioParamSel(raw),
    free: fn === 'music'
      ? (musicFree !== null ? musicFree : audioParamString(raw, ['caption_prompt', 'prompt']))
      : audioParamString(raw, ['voice_free', 'voiceFree', 'system_prompt', 'systemPrompt', 'instruct_prompt', 'instructPrompt']),
    // CV-550 A1：host 新键 `prompt`（要念的文本）；music 的 `prompt` 是描述，不作正文。
    body: fn === 'music'
      ? audioParamString(raw, ['txt_prompt', 'text'])
      : audioParamString(raw, ['txt_prompt', 'text', 'prompt']),
    lyrics,
    lyricsOn: typeof lyricsOnRaw === 'boolean'
      ? lyricsOnRaw
      : (typeof instrumentalRaw === 'boolean' ? !instrumentalRaw && lyrics.trim() !== '' : lyrics.trim() !== ''),
    ref: ref === '' ? null : ref,
    duration: typeof durationRaw === 'number' && Number.isFinite(durationRaw) ? durationRaw : null,
    speed: typeof speedRaw === 'number' && Number.isFinite(speedRaw) ? speedRaw : null,
    pitch: typeof pitchRaw === 'number' && Number.isFinite(pitchRaw) ? pitchRaw : null,
    shotNodeIds: Array.isArray(shotRaw) ? shotRaw.filter((id): id is string => typeof id === 'string') : [],
  }
}

/** 配乐最终提示词（预览与发送共用同一份）：中文词条转英文 tags + 自由段 + 纯器乐排除词。 */
export function musicCaptionOf(state: Pick<AudioCardState, 'sel' | 'free' | 'lyricsOn'>): string {
  return musicPromptTextOf(musicTagsOf(state.sel, state.free, !state.lyricsOn))
}

/**
 * 内存态 → `generationPrompt`（整体重建）。键形：
 * tts = `{fn, voice_sel, txt_prompt, instruct_prompt, voice_free, refaudio?, speed?, pitchSemitones?, shotNodeIds?}`；
 * music = `{fn, voice_sel, caption_prompt, voice_free, lyrics?, lyrics_prompt?, lyrics_on, duration?}`。
 *
 * 配乐的 `caption_prompt` 是**实际发送给模型的英文 tags 成品**（不是中文原文）；
 * 原文留在 `voice_free` 供重开回填。歌词内容双写：`lyrics`（卡态，关开关也保留）+
 * `lyrics_prompt`（host 契约，仅开关开且非空才写 —— 否则 host 重放会把关掉的歌词
 * 唱出来）。宿主后处理参数与显式绑镜原样透传（改词重发不丢）。
 */
export function buildAudioPrompt(state: AudioCardState): string {
  const params: Record<string, unknown> = {
    fn: state.fn,
    voice_sel: state.sel,
    txt_prompt: state.body,
    lyrics_on: state.lyricsOn,
  }
  if (state.lyrics.trim() !== '') params.lyrics = state.lyrics
  if (state.lyricsOn && state.lyrics.trim() !== '') params.lyrics_prompt = state.lyrics
  if (state.ref !== null && state.ref !== '') params.refaudio = state.ref
  if (state.speed !== null) params.speed = state.speed
  if (state.pitch !== null) params.pitchSemitones = state.pitch
  if (state.shotNodeIds.length > 0) params.shotNodeIds = [...state.shotNodeIds]
  if (state.fn === 'music') {
    // 2026-12-24：纯器乐开关随卡态落盘（host 重放按它回传 instrumental；true 时请求体
    // 统一 lyrics:""，不再依赖 [Instrumental] 占位）。
    params.instrumental = !state.lyricsOn || state.lyrics.trim() === ''
    params.caption_prompt = musicCaptionOf(state)
    params.voice_free = state.free
    if (state.duration !== null) params.duration = state.duration
  } else {
    params.voice_free = state.free
    const instruct = composeSpeechInstruct(state.sel, state.free)
    if (instruct !== '') params.instruct_prompt = instruct
  }
  return JSON.stringify(params)
}
