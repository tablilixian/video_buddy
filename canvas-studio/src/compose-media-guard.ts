/**
 * CV-500 批 C2（2026-12-03）· **混编的帧率硬边界**（纯函数，零 ffmpeg 依赖）。
 *
 * ## 为什么必须拒收
 *
 * 需求文档 §2.3 的混编硬边界只有三条：**同 fps、同画幅、硬切**。旧 `compose_video`
 * 把 `TARGET_FPS` 写死 25 且不暴露参数 ⇒ 30fps 的 HTML 镜 / Remotion 镜进拼装时被
 * `fps=25` 静默重采样：帧数变了、运动节奏慢了 1/6，没有任何一方告诉用户。
 * 真机 session-9fdc64e6 的成片正是「三镜混排」形态，这条一旦漂就是整片级的错。
 *
 * ## 判据分层（为什么不一律报错）
 *
 * - **没显式给 fps、各段真值又不一致** ⇒ 报错点名哪段是几 fps。宿主不替用户选一个
 *   「差不多的帧率」——猜错一次就是整片重采样，且回执里没有任何痕迹。
 * - **显式给了 fps** ⇒ 放行。这是调用方的**意图**（要 30 帧统一输出），重采样是它要的
 *   结果，但必须回显「源 → 目标」让它看得见。
 * - **画幅不一致** ⇒ 不报错：拼装器本来就按目标画幅 `scale+pad`（等比缩放 + 黑边），
 *   硬切边界的「同画幅」由这一步保证，产物只有一种画幅。
 * - **某段探不到 fps** ⇒ 不据此拒收（探不到 ≠ 不一致），但记一句「未知」。
 */

/** 一段的媒体真值（由 `parseFfmpegStreams` 填充；缺失 = 没探到，不是 0）。 */
export interface ClipMedia {
  readonly id: string
  readonly width?: number
  readonly height?: number
  readonly fps?: number
}

export interface ComposeMediaVerdict {
  /** false ⇒ 调用方必须报错（不渲染）。 */
  readonly ok: boolean
  /** ok=false 时的中文原因（点名段号 + 实测值 + 怎么修）。 */
  readonly reason?: string
  /** 目标帧率（显式传入优先，否则取各段一致的真值）。 */
  readonly fps: number
  /** 目标画幅（调用方给的项目画幅优先，否则取首段探到的值）。 */
  readonly width?: number
  readonly height?: number
  /** 需要重采样（目标 fps ≠ 至少一段的真值）。 */
  readonly resampled: boolean
  /** 回执行：源 → 目标的帧率事实（永远给出，哪怕是「无重采样」）。 */
  readonly note: string
}

/** 帧率比较的容差：`29.97` 与 `30000/1001` 是同一件事，不该被判成不一致。 */
const FPS_EPSILON = 0.05

export function judgeComposeMedia(
  clips: readonly ClipMedia[],
  options: {
    /** 显式目标帧率（`compose_video` 的 fps 参数）；缺省 = 按源真值自动。 */
    readonly fps?: number
    /** 项目目标画幅（意图卡的 aspectRatio 换算值）；缺省 = 取首段。 */
    readonly target?: { readonly width: number; readonly height: number }
    /** 兜底帧率（各段都探不到时用）。 */
    readonly fallbackFps?: number
  } = {},
): ComposeMediaVerdict {
  const known = clips.filter((clip): clip is ClipMedia & { fps: number } => typeof clip.fps === 'number' && clip.fps > 0)
  const distinct: number[] = []
  for (const clip of known) {
    if (!distinct.some((value) => Math.abs(value - clip.fps) < FPS_EPSILON)) distinct.push(clip.fps)
  }
  const first = clips[0]
  const width = options.target?.width ?? first?.width
  const height = options.target?.height ?? first?.height
  const fallback = options.fallbackFps ?? 30

  // ① 显式 fps：调用方的意图，放行但回显重采样。
  if (options.fps !== undefined) {
    const resampled = known.some((clip) => Math.abs(clip.fps - options.fps!) >= FPS_EPSILON)
    const sourceText = distinct.length === 0
      ? '源 fps 未探到'
      : `源 ${distinct.map((value) => `${String(value)}fps`).join(' / ')}`
    return {
      ok: true,
      fps: options.fps,
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
      resampled,
      note: resampled
        ? `${sourceText} → 目标 ${String(options.fps)}fps（按显式参数重采样：帧数会变，运动节奏按新帧率重排）`
        : `${sourceText} → 目标 ${String(options.fps)}fps（无重采样）`,
    }
  }

  // ② 未显式给、且真值不一致：拒收并点名。这是 §2.3 的硬边界，不许宿主猜。
  if (distinct.length > 1) {
    const detail = known
      .map((clip) => `第 ${String(clips.indexOf(clip) + 1)} 段 ${clip.id}=${String(clip.fps)}fps`)
      .join('，')
    return {
      ok: false,
      reason: `片段帧率不一致（${detail}）—— 混编硬边界要求同 fps，宿主不替你选一个「差不多」的帧率`
        + '（猜错就是整片静默重采样）。两种修法：① 重渲不一致的镜，让它们同帧率（web_render_shot / '
        + 'render_composition 的 meta.fps 对齐）；② 确实要统一输出，就显式传 compose_video({ fps: N })，'
        + '回执会告诉你源帧率与重采样结果',
      fps: distinct[0]!,
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
      resampled: false,
      note: '',
    }
  }

  const fps = distinct[0] ?? fallback
  const unknownCount = clips.length - known.length
  return {
    ok: true,
    fps,
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    resampled: false,
    note: `源 ${distinct.length === 0 ? `fps 未探到（按 ${String(fallback)}fps 出片）` : `${String(fps)}fps`}`
      + ` → 目标 ${String(fps)}fps（无重采样${unknownCount > 0 ? `；${String(unknownCount)} 段 fps 未探到` : ''}）`,
  }
}
