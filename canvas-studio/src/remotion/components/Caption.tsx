/**
 * 能力基准 #05 收口（2026-10-31）：**词级字幕（karaoke）**轨。
 *
 * 单句一条轨：`src` 是该句的 TTS mp3，`text` 是同步文本。词级时间戳**三级来源**：
 * 1. `words: [{text, from, to}]` 显式声明（帧）—— ASR 词级戳或外部对齐数据的入口；
 * 2. 缺省按**真实时长 + 口播字数等分**（`trackWordWindows`，等分原点恒 0 = 轨内相对帧）：
 *    `durationInFrames` 是 tts_narration 的 ffprobe 真值，误差只来自语速不匀且不累积，零解码；
 * 3. 前两级都不成立时走**能量谷推导**：浏览器解码 → 10ms RMS 包络 → 字间谷切分。
 *    实测精度 ±1–3 帧（30fps 中文慢速 TTS，bench #05 像素验收过）。
 *
 * 渲染：measureText 贪心折行（产品测量器，同 TextCard）+ 逐字三态
 * （已读白 / 当前高亮+辉光 / 未读暗）。音频由本轨自播（`<Audio>`）—— 同一 src 不要
 * 再放进 `audio.voiceOver`（校验层会告警双重播放）。
 * 确定性：解码与折行都是确定性输入；无随机、无时钟。
 */
import React, { useMemo } from 'react'
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion'
import { Audio } from '@remotion/media'
import type { CaptionTrack } from '../manifest.js'
import { isSpokenChar, trackWordWindows, wordTimingFromEnvelope, type WordTimingWindow } from '../word-timing.js'
import { useEnvelope } from './audio-envelope.js'
import { useFontFamilyStack } from './font-context.js'

const DEFAULT_COLOR = '#ffffff'
const DEFAULT_ACTIVE_COLOR = '#5ad2ff'
const DEFAULT_DIM_COLOR = 'rgba(232,238,252,0.28)'

/** 浏览器侧 RMS 包络与 useEnvelope 已抽到 `audio-envelope.ts`（C4 锚定解析共用同一份实现）。 */

/** 逐字渲染样式：折行后每字的状态色与动效（纯帧函数）。 */
function charStyle(state: 'done' | 'active' | 'todo', prog: number, activeColor: string, dimColor: string, doneColor: string): React.CSSProperties {
  if (state === 'active') {
    return {
      color: activeColor,
      transform: `scale(${1 + 0.06 * Math.sin(prog * Math.PI)})`,
      textShadow: `0 ${(6 + prog * 10).toFixed(1)}px ${(24 + prog * 26).toFixed(1)}px rgba(90,210,255,${(0.45 + prog * 0.3).toFixed(2)})`,
    }
  }
  return { color: state === 'done' ? doneColor : dimColor, transform: 'scale(1)' }
}

export const Caption: React.FC<{ track: CaptionTrack }> = ({ track }) => {
  const frame = useCurrentFrame()
  const { width: canvasWidth, height: canvasHeight, fps } = useVideoConfig()
  const fontFamily = useFontFamilyStack()

  const chars = useMemo(() => Array.from(track.text), [track.text])
  const spokenIndices = useMemo(() => chars.map((c, i) => (isSpokenChar(c) ? i : -1)).filter((i) => i >= 0), [chars])
  const fontSize = Math.round(track.fontSize ?? canvasHeight * 0.11)
  const maxWidth = canvasWidth * ((track.widthPercent ?? 66) / 100)

  // 词级窗口（轨内相对帧口径）：显式 words 优先，其次真实时长等分（原点恒 0），
  // 见 `trackWordWindows`。R-01 修复：本组件在 `<Sequence from={track.startFrame}>` 内，
  // `useCurrentFrame()` 是轨内相对帧；等分若以 `track.startFrame` 为原点会整体错位一个
  // 轨起点 —— startFrame=0 的首句恰好碰对、其余轨全句灰。
  const aligned = useMemo(
    () => trackWordWindows(
      track.audioFrames === undefined
        ? track
        : { ...track, audioDurationFrames: track.audioFrames },
    ),
    [track.words, track.text, track.startFrame, track.durationInFrames, track.audioFrames],
  )

  // S6（2026-11-28）：displayOnly / 缺 src = 纯显示轨 —— 不挂 <Audio>、不解码包络
  // （enabled=false 时 useEnvelope 完全跳过 fetch 与 delayRender）。
  const selfPlay = track.srcMode !== 'displayOnly' && track.src !== undefined
  // 前两级有一级成立时，这一段包络根本用不上 ⇒ 跳过解码与 delayRender 阻塞。
  const envelope = useEnvelope(track.src ?? '', aligned === null && selfPlay)
  const derived = useMemo(() => {
    if (aligned !== null || envelope === null) return null
    return wordTimingFromEnvelope({ envelope, fps, spokenChars: spokenIndices.length })
  }, [aligned, envelope, fps, spokenIndices.length])
  const spokenWindows: WordTimingWindow[] | null = aligned ?? derived

  // 口播字窗口 → 全字符窗口（标点骑在前后字的间隙上；首尾标点贴邻字）
  const charWindows = useMemo(() => {
    const out: Array<WordTimingWindow | null> = chars.map(() => null)
    if (spokenWindows === null) return out
    spokenIndices.forEach((charAt, i) => {
      out[charAt] = spokenWindows[i] ?? null
    })
    let lastEnd: number | null = null
    for (let i = 0; i < chars.length; i += 1) {
      if (out[i] !== null) {
        lastEnd = out[i]?.end ?? null
        continue
      }
      const nextSpoken = spokenIndices.find((idx) => idx > i)
      if (lastEnd !== null) {
        const nextStart = nextSpoken !== undefined ? out[nextSpoken]?.start ?? lastEnd : lastEnd
        out[i] = { start: lastEnd, end: nextStart }
      } else if (nextSpoken !== undefined) {
        const w = out[nextSpoken]
        out[i] = w ? { start: w.start, end: w.start } : null
      }
    }
    return out
  }, [chars, spokenWindows, spokenIndices])

  // measureText 贪心折行（无测出器时按字数硬折：每行 ~ maxWidth/字宽）
  const lines = useMemo(() => {
    const rows: Array<Array<{ ch: string; idx: number }>> = [[]]
    let measured = 0
    let measurer: ((text: string) => number) | null = null
    try {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.font = `700 ${fontSize}px ${fontFamily}`
        measurer = (text) => ctx.measureText(text).width
      }
    } catch {
      measurer = null
    }
    const estimate = fontSize // 无测量器时的单字宽估计
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i] ?? ''
      const w = measurer ? measurer(ch) : estimate
      let row = rows[rows.length - 1]
      if (row === undefined) {
        row = []
        rows.push(row)
      }
      if (measured + w > maxWidth && row.length > 0) {
        row = []
        rows.push(row)
        measured = 0
      }
      row.push({ ch, idx: i })
      measured += w
    }
    return rows
  }, [chars, fontSize, maxWidth, fontFamily])

  const dimColor = track.dimColor ?? DEFAULT_DIM_COLOR
  const activeColor = track.activeColor ?? DEFAULT_ACTIVE_COLOR
  const doneColor = track.color ?? DEFAULT_COLOR

  return (
    <AbsoluteFill
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-end',
        paddingBottom: '8%',
        fontFamily,
        ...(track.box === undefined
          ? {}
          : {
              left: `${track.box.x}%`,
              top: `${track.box.y}%`,
              width: `${track.box.w}%`,
              height: `${track.box.h}%`,
              transform: 'translate(-50%, -50%)',
              justifyContent: 'center',
              paddingBottom: 0,
            }),
      }}
    >
      {lines.map((row, rowIdx) => (
        <div key={rowIdx} style={{ display: 'flex', marginBottom: fontSize * 0.18 }}>
          {row.map(({ ch, idx }) => {
            const w = charWindows[idx]
            const state = !w
              ? 'todo'
              : frame >= w.end
                ? 'done'
                : frame >= w.start
                  ? 'active'
                  : 'todo'
            const prog = state === 'active' && w ? (frame - w.start) / Math.max(0.5, w.end - w.start) : 0
            return (
              <div
                key={idx}
                style={{
                  fontSize,
                  fontWeight: 700,
                  lineHeight: 1.15,
                  whiteSpace: 'pre',
                  ...charStyle(state, prog, activeColor, dimColor, doneColor),
                }}
              >
                {ch}
              </div>
            )
          })}
        </div>
      ))}
      {/* 本轨自带旁白声音 —— 同一 src 重复挂 audio.voiceOver 会被校验层告警。
          S6：srcMode:'displayOnly'（或缺 src）的纯显示轨不挂音频 —— 多句旁白 +
          逐句字幕的正解是字幕 displayOnly + audio.voiceOver 连续段。 */}
      {selfPlay ? <Audio src={track.src} /> : null}
    </AbsoluteFill>
  )
}
