/**
 * caption 音频重复自播审计（S6，2026-11-28 超级月亮会话）——纯函数、零 IO。
 *
 * 现场：40 条 caption 每条 `src` 都填了**整段** mp3 ⇒ 14.76s 旁白完整播放 8 遍。
 * 契约本身没错——`CaptionTrack.src` 就是「本轨自播」（缺省 selfPlay）；错在调用方
 * 把整段 mp3 复制给了每一句。此前没有任何检查抓它：成片后用户耳朵发现 → agent
 * 先切 40 段音频（错方向）→ 数据验证 260–290ms/屏累积误差 → 才改对。
 *
 * 规则：同一 `src` 被 ≥2 条 **selfPlay** caption 引用 ⇒ warning（写 manifest 那一刻
 * 就报，不渲完 84s 才发现）。`displayOnly` 轨不参与（它不挂音频，正是多句旁白 +
 * 逐句字幕的正解：字幕 displayOnly + `audio.voiceOver` 连续段，**不要切音频**
 * ——mp3 帧边界量化每屏累积 260–290ms，本会话实测）。
 *
 * 接线：`validateManifest` 的跨轨段（warnings 会透传到渲染预检回执）+
 * `manifest-audit` 的契约提示段。反向变异靶（tests/caption-audio-audit.test.mjs）：
 * validateManifest 删掉本审计调用 ⇒ 重复-src 用例红。
 */

import type { CompositionManifest } from './manifest.js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 逐条检查（纯函数，返回 warning 文案数组）。
 * 只判「能确定」的情形：src 非空字符串且不是 displayOnly（displayOnly 不挂音频）。
 */
export function captionAudioWarnings(manifest: CompositionManifest | unknown): string[] {
  const tracks = isRecord(manifest) && Array.isArray((manifest as { tracks?: unknown }).tracks)
    ? (manifest as { tracks: unknown[] }).tracks
    : []
  const bySrc = new Map<string, string[]>()
  for (const raw of tracks) {
    if (!isRecord(raw)) continue
    const track = raw as { type?: unknown; id?: unknown; src?: unknown; srcMode?: unknown }
    if (track.type !== 'caption') continue
    if (typeof track.src !== 'string' || track.src === '') continue
    if (track.srcMode === 'displayOnly') continue
    const bucket = bySrc.get(track.src) ?? []
    bucket.push(typeof track.id === 'string' ? track.id : '(无 id)')
    bySrc.set(track.src, bucket)
  }
  const warnings: string[] = []
  for (const [src, ids] of bySrc) {
    if (ids.length < 2) continue
    warnings.push(
      `同一 src 被 ${String(ids.length)} 条 caption 自播（${ids.join('、')}）——会把整段旁白重复播放 ${String(ids.length)} 遍`
        + `（2026-11-27 会话：14.76s 旁白播了 8 遍）。多句旁白 + 逐句字幕的正解：caption 传 srcMode:'displayOnly'`
        + `（纯显示、src 可省）+ 音频走 audio.voiceOver 连续段；**不要切音频**（mp3 帧边界量化每屏累积 260–290ms）。src=${src}`,
    )
  }
  return warnings
}
