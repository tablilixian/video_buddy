/**
 * 音频节点输入卡的**形态判据**（CV-550 · 音频卡改版阶段 B）。
 *
 * | 形态 | 判据 | 界面 |
 * |---|---|---|
 * | `music` | `music_generation`（或参数 `fn:'music'`）且参数可解析 | 配乐编辑卡：描述 + 歌词 + 时长 |
 * | `voice` | `tts_voiceover` 且 `fn` 非 `design`、参数可解析 | 配音编辑卡：正文 + 声音描述 + 参考音色 |
 * | `design` | `tts_voiceover` 且 `fn:'design'`、参数可解析 | 音色设计编辑卡：声音描述（无正文/无参考音色） |
 * | `cut` | `cut_audio`（本地 ffmpeg 裁切，无积分、不可重放） | 轻量裁剪卡：来源 + 区间 |
 * | `agent` | 其余无生成参数的音频（上传 / 聊天附件 / 导入素材） | 交给 agent 处理卡 |
 *
 * 判据只用节点自身的稳定字段（`kind` / `toolName` / `generationPrompt`），不看积分、
 * 不看账本 —— 与 `imageCardModeOf` 同一纪律。
 */
import type { StudioCanvasNode } from './contracts/canvas.js'
import { parseGenerationParams } from './node-params.js'

/** 音频节点的卡片形态。 */
export type AudioCardMode = 'voice' | 'design' | 'music' | 'cut' | 'agent'

/** 这张卡片该出哪种形态（非音频节点返回 `agent`，调用方按 kind 先行分流）。 */
export function audioCardModeOf(node: StudioCanvasNode): AudioCardMode {
  if (node.kind !== 'audio') return 'agent'
  if (node.toolName === 'cut_audio') return 'cut'
  const params = parseGenerationParams(node.generationPrompt)
  if (params === null) return 'agent'
  if (node.toolName === 'music_generation' || params.fn === 'music') return 'music'
  if (params.fn === 'design') return 'design'
  if (node.toolName === 'tts_voiceover') return 'voice'
  return 'agent'
}

/** 该形态是否走完整编辑卡（`voice` / `design` / `music` 三形态）。 */
export function audioCardIsEditable(mode: AudioCardMode): boolean {
  return mode === 'voice' || mode === 'design' || mode === 'music'
}

/** 音频来源标签（卡片头部来源 chip；文案走 studio.ui 字典）。 */
export type AudioSourceTag = 'generated' | 'upload' | 'cut' | 'imported'

/**
 * 节点来源归类。判据只用节点上的稳定字段（`toolName` / `origin` / `generationPrompt`）：
 * - `cut_audio` → 裁剪；
 * - `origin:'manual'` 且无 `toolName` → 用户上传；
 * - 有 `toolName` 且有 `generationPrompt` → AI 生成（配乐 / 配音 / 音色设计）；
 * - 其余（agent 挂进来的本地素材等）→ 导入素材。
 */
export function audioSourceTagOf(node: StudioCanvasNode): AudioSourceTag {
  if (node.toolName === 'cut_audio') return 'cut'
  if (node.origin === 'manual' && node.toolName === undefined) return 'upload'
  if (node.toolName !== undefined && node.generationPrompt !== undefined) return 'generated'
  return 'imported'
}

/** 裁剪节点记录的区间（秒，左闭右开）。 */
export interface AudioCutRange {
  readonly start: number
  readonly end: number
}

/**
 * 裁剪节点 → 裁剪区间。三路兜底：
 * ① 卡态 / 路由落盘的 `generationPrompt` 里的 `{start, end}`（精确值）；
 * ② host `cut_audio` 节点标题里的「裁剪 a–b s」（存量节点只有这个）；
 * ③ 都读不到 → `{start: 0, end: node.duration ?? 0}`。
 */
export function cutRangeOf(node: StudioCanvasNode): AudioCutRange {
  const params = parseGenerationParams(node.generationPrompt)
  if (params !== null) {
    const start = typeof params.start === 'number' && Number.isFinite(params.start) ? params.start : null
    const end = typeof params.end === 'number' && Number.isFinite(params.end) ? params.end : null
    if (start !== null && end !== null) return { start, end }
  }
  const match = /裁剪\s*([\d.]+)\s*[–—~\-]\s*([\d.]+)\s*s/.exec(node.title ?? '')
  if (match !== null) {
    const start = Number(match[1])
    const end = Number(match[2])
    if (Number.isFinite(start) && Number.isFinite(end)) return { start, end }
  }
  const duration = typeof node.duration === 'number' && Number.isFinite(node.duration) && node.duration > 0 ? node.duration : 0
  return { start: 0, end: duration }
}

/** 秒 → `mm:ss`（卡片头 / 参考音色 / 裁剪来源行的时长展示）。 */
export function formatAudioClock(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}
