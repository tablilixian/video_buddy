/**
 * 音频节点 `generationPrompt` 的**键形兼容读取**（CV-550 · 音频卡改版阶段 A）。
 *
 * 同一个音频节点在链路上有两种键形并存：
 *
 * | 写入方 | 键 |
 * |---|---|
 * | 卡片写回（`buildAudioPrompt`） | `fn` / `voice_sel` / `txt_prompt` / `instruct_prompt` / `voice_free` / `caption_prompt` / `lyrics` / `lyrics_prompt` / `refaudio` / `duration` / `lyrics_on` |
 * | host 生产函数落盘（`generateMusic` / `generateSpeech`） | `prompt` / `lyrics` / `duration`；`prompt` / `system_prompt` / `refaudio` / `speed` / `pitchSemitones` / `shotNodeIds` |
 *
 * 改造前 `parseAudioState` / 画布字幕条 / 重放适配各自只认其中一套，于是 host 落的
 * 新配音节点打开卡是空的、字幕条空括号、直接重试报缺参数。读路径一律走本模块，
 * 不再各自猜键名；`[Instrumental]` 哨兵在 `lyrics` 与 `lyrics_prompt` 上都读作无歌词。
 *
 * 纯函数、无运行时依赖（client / host / `node --test` 共用同一份口径）。
 */
import { INSTRUMENTAL_LYRICS } from './contracts/canvas.js'
import { parseGenerationParams, type GenerationParams } from './node-params.js'
import type { AudioFn, VoiceSel } from './voice-dims.js'

/** 从参数对象里按序取第一个字符串（缺省返回空串；空串也算命中，保持「键存在优先」）。 */
export function audioParamText(params: GenerationParams | null, keys: readonly string[]): string {
  if (params === null) return ''
  for (const key of keys) {
    const value = params[key]
    if (typeof value === 'string') return value
  }
  return ''
}

/** 从参数对象里按序取第一个有限数（缺省返回 null）。 */
export function audioParamNumber(params: GenerationParams | null, keys: readonly string[]): number | null {
  if (params === null) return null
  for (const key of keys) {
    const value = params[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

/** fn 缺失按 toolName 推断（music_generation = 音乐；其余 = 语音）。 */
export function audioFnOfParams(params: GenerationParams | null, toolName?: string): AudioFn {
  const fn = params?.fn
  if (fn === 'voice' || fn === 'design' || fn === 'music') return fn
  return toolName === 'music_generation' ? 'music' : 'voice'
}

/** 音频节点参数的统一读视图（展示 / 重放共用）。 */
export interface AudioPromptView {
  readonly fn: AudioFn
  /** 展示用描述：music = 音乐描述；voice/design = 声音设计（已合成的 instruct 优先）。 */
  readonly desc: string
  /** 正文：voice/design 要念的文本；music 恒空。 */
  readonly body: string
  /** 歌词（`[Instrumental]` 已归一为空串）。 */
  readonly lyrics: string
  /** 参考音色句柄（`local:` / `lib:` / 上传句柄）。 */
  readonly ref: string
  readonly duration: number | null
  readonly speed: number | null
  readonly pitchSemitones: number | null
  /** 显式绑镜（host 落盘的 `shotNodeIds`）。 */
  readonly shotNodeIds: readonly string[]
}

/**
 * 解析 `generationPrompt` 为音频读视图。不可解析（缺省 / 非 JSON / 非对象）返回
 * `null` —— 调用方据此跳过（不要拿一份空视图假装节点有参数）。
 */
export function audioPromptViewOf(raw: string | undefined, toolName?: string): AudioPromptView | null {
  const params = parseGenerationParams(raw)
  if (params === null) return null
  const fn = audioFnOfParams(params, toolName)
  const lyricsRaw = audioParamText(params, ['lyrics', 'lyrics_prompt'])
  const shotRaw = params.shotNodeIds
  const shotNodeIds = Array.isArray(shotRaw)
    ? shotRaw.filter((id): id is string => typeof id === 'string')
    : []
  return {
    fn,
    desc: fn === 'music'
      ? audioParamText(params, ['caption_prompt', 'prompt'])
      : audioParamText(params, ['instruct_prompt', 'instructPrompt', 'system_prompt', 'systemPrompt', 'voice_free', 'voiceFree']),
    body: fn === 'music'
      ? audioParamText(params, ['txt_prompt', 'text'])
      : audioParamText(params, ['txt_prompt', 'text', 'prompt']),
    lyrics: lyricsRaw === INSTRUMENTAL_LYRICS ? '' : lyricsRaw,
    ref: audioParamText(params, ['refaudio']),
    duration: audioParamNumber(params, ['duration']),
    speed: audioParamNumber(params, ['speed']),
    pitchSemitones: audioParamNumber(params, ['pitchSemitones', 'pitch_semitones']),
    shotNodeIds,
  }
}

// ==================== 配乐（BGM）中文词条 → 英文 tags（CV-550 · 音频卡改版） ====================
//
// 用户挑的是中文词条（「温暖钢琴」「治愈」），发给模型的是英文 tags（`warm piano`,
// `healing`）—— 映射表是唯一真值，卡片「最终提示词预览」与真正提交的
// `caption_prompt` 走同一个 `musicPromptTextOf(musicTagsOf(...))`，所见即所发。

/** 配乐词条维度（key 存进 `voice_sel`；name 是界面维度名；words = [中文词条, 英文 tag]）。 */
export interface MusicTagDim {
  readonly key: string
  readonly name: string
  readonly words: readonly (readonly [zh: string, en: string])[]
}

/** 配乐五维词库（原型 MUSIC_DIMS 逐条；顺序即 tags 拼接顺序）。 */
export const MUSIC_TAG_DIMS: readonly MusicTagDim[] = [
  {
    key: 'style',
    name: '风格',
    words: [['温暖钢琴', 'warm piano'], ['电影配乐', 'cinematic score'], ['轻快民谣', 'upbeat folk'], ['爵士', 'jazz'], ['Lo-fi', 'lofi'], ['电子', 'electronic']],
  },
  {
    key: 'emotion',
    name: '情绪',
    words: [['治愈', 'healing'], ['温暖', 'warm'], ['怀旧', 'nostalgic'], ['欢快', 'cheerful'], ['空灵', 'ethereal']],
  },
  {
    key: 'scene',
    name: '场景',
    words: [['清晨', 'morning'], ['咖啡馆', 'cafe'], ['雨夜', 'rainy night'], ['城市夜景', 'city night']],
  },
  {
    key: 'instrument',
    name: '乐器',
    words: [['钢琴', 'piano'], ['弦乐', 'strings'], ['吉他', 'acoustic guitar'], ['鼓', 'drums'], ['合成器', 'synth']],
  },
  {
    key: 'rhythm',
    name: '节奏',
    words: [['慢板', 'slow tempo'], ['中速', 'mid tempo'], ['明快', 'upbeat tempo']],
  },
]

/**
 * 纯器乐排除词（拍板①；2026-12-24 后端已提供 `instrumental` 开关保证无 Vocal）：
 * 这些 tag 降级为**提示词质量加分项**（帮助模型避开人声向编曲），不再承担「防人声」
 * 职责——纯器乐由 `instrumental: true` 在乐谱层保证。词表与 `music_generation` 工具说明同源。
 */
export const INSTRUMENTAL_EXCLUDE_TAGS: readonly string[] = [
  'instrumental', 'no vocals', 'no choir', 'no hum', 'no wordless vocal', 'no vocal pad', 'no ad-libs',
]

/** 配乐词条 key → 维度定义（未知返回 null）。 */
export function musicDimOf(key: string): MusicTagDim | null {
  return MUSIC_TAG_DIMS.find((dim) => dim.key === key) ?? null
}

/**
 * 选中词条 + 自由描述 → 实际发送的英文 tags 列表。
 *
 * - 词条按 `MUSIC_TAG_DIMS` 顺序转英文；自由段非空时原样作为一段 tag（用户直接写
 *   英文即原样发送，写中文则模型按中文理解，均不翻译）；
 * - 纯器乐时补排除词，但**已出现在文本里的不重复追加**（旧节点 `caption_prompt`
 *   可能已带 `instrumental, no vocals`，重开再发不应叠两遍）。
 */
export function musicTagsOf(sel: VoiceSel, free: string, instrumental: boolean): readonly string[] {
  const tags: string[] = []
  for (const dim of MUSIC_TAG_DIMS) {
    for (const word of sel[dim.key] ?? []) {
      const pair = dim.words.find((entry) => entry[0] === word)
      if (pair !== undefined) tags.push(pair[1])
    }
  }
  const text = free.trim()
  if (text !== '') tags.push(text)
  if (instrumental) {
    const joined = tags.join(', ').toLowerCase()
    for (const tag of INSTRUMENTAL_EXCLUDE_TAGS) {
      if (!joined.includes(tag.toLowerCase())) tags.push(tag)
    }
  }
  return tags
}

/** tags → 真正发送的 `caption_prompt` 文本（逗号 + 空格分隔）。 */
export function musicPromptTextOf(tags: readonly string[]): string {
  return tags.join(', ')
}
