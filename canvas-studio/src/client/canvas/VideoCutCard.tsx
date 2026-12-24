/**
 * 视频裁剪卡（`cut_video` 产物的轻量卡，2026-12-24 视频卡改版 · P5）。
 *
 * 裁剪是 Host 侧本地 ffmpeg 的**派生动作**：不调后端、不花积分、不可「重放」。
 * 卡片只给三件事：看清来源（哪个视频、总长多少）、改裁剪区间（起点 / 终点）、
 * 重新裁剪（每次落一张新卡，源节点保留 —— 与 `cut_video` 工具说明一致）。
 *
 * 结构照搬 `AudioCutCard`：区间拖动 / 数字步进 / 输入框共用同一套夹紧纯函数
 * （`video-card-mode.ts` 的 `clampVideoCutStart/End`、`videoCutTimeAtX`）；
 * 试看走隐藏 `<video>` 元素只播 `[start, end]` 片段（播到终点自动停、再点即停），
 * 进度竖线在时间条上实时跟随。
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { CHROME_CARD_WIDTH_AUDIO } from '../../canvas-aspect.js'
import {
  clampVideoCutEnd,
  clampVideoCutStart,
  formatVideoClock,
  videoCutRangeOf,
  videoCutTimeAtX,
} from '../../video-card-mode.js'
import { formatCardTime } from '../../image-card-mode.js'
import { useStudioUi } from '../studio-locale.js'
import { useCardPlacement } from './use-card-placement.js'
import { VideoCardHead, VideoThumb } from './VideoCardChrome.js'

export interface VideoCutCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  viewport: { width: number; height: number }
  bottomInset: number
  /** 当前项目全部节点：按 `sourceIds[0]` 反查来源视频。 */
  allNodes: readonly StudioCanvasNode[]
  /** 重新裁剪（Host 落新节点）；返回 true = 成功（调用方已 toast + 落画布）。 */
  onCutVideo?(sourceNodeId: string, start: number, end: number): Promise<boolean>
  /** 定位到来源节点（选中 + 打开其卡片）。 */
  onOpenSource?(id: string): void
  onToast?(message: string): void
  onClose(): void
}

const CUT_STEP = 0.5

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function formatSeconds(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

export function VideoCutCard(props: VideoCutCardProps) {
  const { node, view, viewport, bottomInset, allNodes, onCutVideo, onOpenSource, onToast, onClose } = props
  const { t } = useStudioUi()
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: CHROME_CARD_WIDTH_AUDIO, viewportRatio: 0.93 })
  const initial = videoCutRangeOf(node)
  const [start, setStart] = useState(initial.start)
  const [end, setEnd] = useState(initial.end)
  const [busy, setBusy] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [dragging, setDragging] = useState<'start' | 'end' | null>(null)
  // 试看进度（秒）：播放中逐帧更新，在时间条上画播放头；停声 / 结束 / 改区间时清空。
  const [previewAt, setPreviewAt] = useState<number | null>(null)
  // 输入框草稿：保留用户正在输入的小数中间态（如 "12."），失焦 / 拖动 / 加减号时清掉。
  const [startDraft, setStartDraft] = useState<string | null>(null)
  const [endDraft, setEndDraft] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<'start' | 'end' | null>(null)
  const previewRafRef = useRef<number | null>(null)

  const sourceId = node.sourceIds[0]
  const source = sourceId === undefined ? undefined : allNodes.find(candidate => candidate.id === sourceId)
  const sourceDuration = typeof source?.duration === 'number' && source.duration > 0
    ? source.duration
    : Math.max(initial.end, typeof node.duration === 'number' ? node.duration : 0)

  /** 停掉试看进度的逐帧刷新（停声 / 卸载时调用）。 */
  const cancelPreviewFrame = (): void => {
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current)
      previewRafRef.current = null
    }
  }

  /** 停掉正在播的片段试看（暂停 + 清引用 + 复位按钮态 + 收起进度）。 */
  const stopPreview = (): void => {
    const el = videoRef.current
    if (el !== null) {
      el.pause()
      videoRef.current = null
    }
    setPlaying(false)
    cancelPreviewFrame()
    setPreviewAt(null)
  }

  // 区间改了、来源换了或卡片不可见：立刻停掉旧片段，避免继续播旧选区 / 声音跟着卡片走。
  useEffect(() => {
    return () => {
      videoRef.current?.pause()
      videoRef.current = null
      if (previewRafRef.current !== null) {
        cancelAnimationFrame(previewRafRef.current)
        previewRafRef.current = null
      }
    }
  }, [])
  useEffect(() => {
    if (videoRef.current === null) return
    stopPreview()
  }, [start, end, source?.url, placement.visible])

  if (!placement.visible) return null

  const output = Math.max(0, end - start)
  const canRecut = source !== undefined && onCutVideo !== undefined && end > start && !busy
  const canPreview = source?.url !== undefined && end > start

  /** 指针横坐标 → 吸附后的裁剪时间（按时间条实际宽度映射）。 */
  const timeAtPointer = (clientX: number): number => {
    const rect = barRef.current?.getBoundingClientRect()
    if (rect === undefined) return 0
    return videoCutTimeAtX(clientX, rect.left, rect.width, sourceDuration)
  }

  /** 拖动中：按边更新起点 / 终点，并清掉输入框草稿，让下方数字实时跟着变。 */
  const applyDrag = (edge: 'start' | 'end', clientX: number): void => {
    const time = timeAtPointer(clientX)
    setStartDraft(null)
    setEndDraft(null)
    if (edge === 'start') setStart(clampVideoCutStart(time, end))
    else setEnd(clampVideoCutEnd(time, start, sourceDuration))
  }

  /** 按住手柄开始拖动：捕获指针，松手前 move 事件都回到手柄上。 */
  const beginDrag = (edge: 'start' | 'end', event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    dragRef.current = edge
    setDragging(edge)
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 个别环境不支持 pointer capture：仍可拖动，只是指针移出手柄后可能丢事件。
    }
    applyDrag(edge, event.clientX)
  }

  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const edge = dragRef.current
    if (edge === null) return
    event.preventDefault()
    applyDrag(edge, event.clientX)
  }

  const finishDrag = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (dragRef.current === null) return
    dragRef.current = null
    setDragging(null)
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // 指针已被浏览器自动释放时忽略。
    }
  }

  const leftPct = sourceDuration > 0 ? clamp((start / sourceDuration) * 100, 0, 100) : 0
  const rightPct = sourceDuration > 0 ? clamp((end / sourceDuration) * 100, 0, 100) : 0
  const previewPct = previewAt !== null && sourceDuration > 0
    ? clamp((previewAt / sourceDuration) * 100, 0, 100)
    : null

  /** 试看裁剪区间：从起点播到终点自动停（不是原片从头播）。 */
  const togglePreview = (): void => {
    const url = source?.url
    if (url === undefined) return
    if (playing) {
      stopPreview()
      return
    }
    if (!(end > start)) {
      onToast?.(t('vinVidCutInvalid'))
      return
    }
    stopPreview()
    const el = document.createElement('video')
    el.src = url
    el.preload = 'auto'
    el.playsInline = true
    videoRef.current = el
    setPlaying(true)
    setPreviewAt(start)
    const begin = start
    const finish = end
    const finishIfCurrent = (): void => {
      if (videoRef.current !== el) return
      el.pause()
      videoRef.current = null
      setPlaying(false)
      cancelPreviewFrame()
      setPreviewAt(null)
    }
    el.addEventListener('ended', finishIfCurrent)
    el.addEventListener('timeupdate', () => {
      if (el.currentTime >= finish - 0.02) finishIfCurrent()
    })
    el.addEventListener('error', () => {
      finishIfCurrent()
      onToast?.(t('vinVidCutPlayFailed'))
    })
    const beginPlay = (): void => {
      if (videoRef.current !== el) return
      try {
        el.currentTime = begin
      } catch {
        // 元数据未就绪时个别浏览器会拒设 currentTime，退回从头播。
      }
      // 逐帧刷新播放头（timeupdate 约 4Hz，短片段会跳格）；到终点由 finishIfCurrent 收尾。
      const syncPreviewFrame = (): void => {
        if (videoRef.current !== el) return
        const now = el.currentTime
        if (now >= finish - 0.02) {
          finishIfCurrent()
          return
        }
        setPreviewAt(clamp(now, begin, finish))
        previewRafRef.current = requestAnimationFrame(syncPreviewFrame)
      }
      previewRafRef.current = requestAnimationFrame(syncPreviewFrame)
      void el.play().catch(() => {
        finishIfCurrent()
        onToast?.(t('vinVidCutPlayFailed'))
      })
    }
    if (el.readyState >= 1) beginPlay()
    else el.addEventListener('loadedmetadata', beginPlay, { once: true })
  }

  const recut = async (): Promise<void> => {
    if (source === undefined || onCutVideo === undefined) return
    if (!(end > start)) {
      onToast?.(t('vinVidCutInvalid'))
      return
    }
    setBusy(true)
    try {
      const ok = await onCutVideo(source.id, start, end)
      if (ok) onClose()
    } finally {
      setBusy(false)
    }
  }

  const timeText = formatCardTime(node.createdAt)
  const meta = [t('vinVidCutLocalChip'), timeText].filter(part => part !== '').join(' · ')

  return (
    <div
      ref={placement.rootRef}
      className={'csNodeInputCard csVidCard csVidCutCard' + (placement.entered ? ' csNodeInputCardIn' : '')}
      style={placement.style}
      aria-label={t('vinAriaCard', { name: node.title ?? node.kind })}
      onPointerDown={event => { event.stopPropagation() }}
      onDoubleClick={event => { event.stopPropagation() }}
      onContextMenu={event => { event.stopPropagation() }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="csInputCardAct">
        <button type="button" className="csInputCardIb" aria-label={t('setClose')} onClick={onClose}>×</button>
      </div>
      <VideoCardHead node={node} opLabel={t('vinVidOpCut')} meta={meta} />

      <section className="csAudSec">
        <div className="csAudSecLabel">{t('vinVidCutSecSource')}</div>
        {source === undefined ? (
          <div className="csCardRefRow csCardRefRowStatic csAudRefRowEmpty">
            <span className="csCardRefInfo">
              <span className="csCardRefName">{t('vinVidCutSourceMissing')}</span>
            </span>
          </div>
        ) : (
          <div className="csCardRefRow csCardRefRowStatic">
            <VideoThumb node={source} />
            <span className="csCardRefInfo">
              <span className="csCardRefName">{source.title ?? source.filename ?? t('kindVideo')}</span>
              <span className="csCardRefMeta">
                {t('vinVidCutSourceMeta', { duration: formatVideoClock(sourceDuration) })}
              </span>
            </span>
            {onOpenSource !== undefined && (
              <button
                type="button"
                className="csAudRefBtn"
                onClick={() => { onOpenSource(source.id) }}
              >{t('vinVidCutOpenSource')}</button>
            )}
          </div>
        )}
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinVidCutSecRange')}
          <span className="csAudMuted">{t('vinVidCutRangeMuted')}</span>
        </div>
        <div ref={barRef} className="csAudCutBar csVidCutBar">
          <div className="csVidCutTrack" aria-hidden="true" />
          <div className="csAudCutSel" style={{ left: `${leftPct}%`, width: `${Math.max(0, rightPct - leftPct)}%` }} />
          {previewPct !== null && (
            <div className="csAudCutProgress" style={{ left: `${previewPct}%` }} aria-hidden="true" />
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('vinVidCutHandleStart')}
            className={'csAudCutHandle csAudCutHandleStart' + (dragging === 'start' ? ' dragging' : '')}
            style={{ left: `${leftPct}%` }}
            onPointerDown={event => { beginDrag('start', event) }}
            onPointerMove={moveDrag}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onLostPointerCapture={finishDrag}
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('vinVidCutHandleEnd')}
            className={'csAudCutHandle csAudCutHandleEnd' + (dragging === 'end' ? ' dragging' : '')}
            style={{ left: `${rightPct}%` }}
            onPointerDown={event => { beginDrag('end', event) }}
            onPointerMove={moveDrag}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onLostPointerCapture={finishDrag}
          />
        </div>
        <div className="csAudCutInputs">
          <span className="csAudCutLabel">{t('vinVidCutStart')}</span>
          <div className="csAudStepper">
            <button
              type="button"
              aria-label={`${t('vinVidCutStart')} −`}
              onClick={() => {
                setStartDraft(null)
                setStart(previous => clampVideoCutStart(previous - CUT_STEP, end))
              }}
            >−</button>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              aria-label={t('vinVidCutRangeAria')}
              value={startDraft ?? formatSeconds(start)}
              onChange={event => {
                const raw = event.target.value
                setStartDraft(raw)
                const value = Number(raw)
                if (raw.trim() !== '' && Number.isFinite(value)) setStart(clampVideoCutStart(value, end))
              }}
              onBlur={() => { setStartDraft(null) }}
            />
            <span className="csAudUnit">{t('vinVidCutDurationUnit')}</span>
            <button
              type="button"
              aria-label={`${t('vinVidCutStart')} +`}
              onClick={() => {
                setStartDraft(null)
                setStart(previous => clampVideoCutStart(previous + CUT_STEP, end))
              }}
            >+</button>
          </div>
          <span className="csAudCutLabel">{t('vinVidCutEnd')}</span>
          <div className="csAudStepper">
            <button
              type="button"
              aria-label={`${t('vinVidCutEnd')} −`}
              onClick={() => {
                setEndDraft(null)
                setEnd(previous => clampVideoCutEnd(previous - CUT_STEP, start, sourceDuration))
              }}
            >−</button>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              aria-label={t('vinVidCutRangeAriaEnd')}
              value={endDraft ?? formatSeconds(end)}
              onChange={event => {
                const raw = event.target.value
                setEndDraft(raw)
                const value = Number(raw)
                if (raw.trim() !== '' && Number.isFinite(value)) setEnd(clampVideoCutEnd(value, start, sourceDuration))
              }}
              onBlur={() => { setEndDraft(null) }}
            />
            <span className="csAudUnit">{t('vinVidCutDurationUnit')}</span>
            <button
              type="button"
              aria-label={`${t('vinVidCutEnd')} +`}
              onClick={() => {
                setEndDraft(null)
                setEnd(previous => clampVideoCutEnd(previous + CUT_STEP, start, sourceDuration))
              }}
            >+</button>
          </div>
          <span className="csAudCutTotal">{t('vinVidCutOutput', { seconds: formatSeconds(output) })}</span>
          <button
            type="button"
            className="csAudRefBtn csAudCutPlay"
            disabled={!canPreview && !playing}
            title={end <= start ? t('vinVidCutInvalid') : undefined}
            onClick={togglePreview}
          >{playing ? t('vinVidCutPreviewStop') : t('vinVidCutPreviewPlay')}</button>
        </div>
        <div className="csAudHintLine">{t('vinVidCutHint')}</div>
      </section>

      <div className="csInputCardFoot csAudFoot">
        <div className="csInputCardFootLeft csAudFootLeft">
          <span className="csAudLocalChip">{t('vinVidCutLocalChip')}</span>
        </div>
        <div className="csInputCardFootRight">
          <button
            type="button"
            className="csInputSend csInputSendWide"
            disabled={!canRecut}
            title={end <= start ? t('vinVidCutInvalid') : undefined}
            aria-label={t('vinVidCutRecut')}
            onClick={() => { void recut() }}
          >
            <span>{t('vinVidCutRecut')}</span>
            <span className="csInputSendArrow">↑</span>
          </button>
        </div>
      </div>
    </div>
  )
}
