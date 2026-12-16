import { useEffect, useRef, useState } from 'react'
import { createMediaClock, formatMediaTime, quantizeTime } from '../../canvas-time.js'
import { useStudioUi } from '../studio-locale.js'

/**
 * CV-044：视频固定尺寸播放浮层（双击视频节点打开）。
 *
 * 背景：画布上的 <video> 用 Chromium 原生控件时，「双击=元素全屏」是 shadow
 * DOM 内部 C++ 路径触发，既不经过 JS 的 requestFullscreen，也非可取消默认动作，
 * 无法用 preventDefault / 覆盖 requestFullscreen 拦截（实测均无效）。唯一可靠
 * 手段是去掉原生 controls。这里浮层播放器同样不挂 controls。
 *
 * CV-057：补自绘迷你控制条 —— 可拖进度 + 时间 + 播放/暂停 + 音量（含静音）。
 * 仍不触碰任何原生全屏路径；点击画面区域保留「切换播放/暂停」。
 */
export interface VideoPlayerModalProps {
  title: string
  url: string
  onClose(): void
}

export function VideoPlayerModal(props: VideoPlayerModalProps) {
  const { t } = useStudioUi()
  const { title, url, onClose } = props
  const [paused, setPaused] = useState(false)
  const [duration, setDuration] = useState(0)
  const [current, setCurrent] = useState(0)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  // CV-089：分辨率（videoWidth/Height），onLoadedMetadata 时回填。
  const [videoDims, setVideoDims] = useState<{ width: number; height: number } | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const progressRef = useRef<HTMLDivElement | null>(null)
  // 拖动进度期间不让 timeupdate 覆盖手势位置（seek 语义）。
  const seekingRef = useRef(false)
  // CV-508：播放位置时钟（rAF 轮询）。timeupdate 只有 ~4Hz，读数会一跳一大步；
  // 时间格式化与量化统一走 src/canvas-time.ts（唯一实现）。
  const clockRef = useRef<ReturnType<typeof createMediaClock> | null>(null)

  // CV-508：时钟随组件生死（读数来源是媒体元素，元素没了就没必要轮询）。
  useEffect(() => {
    const clock = createMediaClock({
      readTime: () => {
        const el = videoRef.current
        return el === null ? 0 : el.currentTime
      },
      onTick: (time) => {
        // 拖动中让位给手势位置（与 timeupdate 同一套语义）。
        if (!seekingRef.current) setCurrent(time)
      },
    })
    clockRef.current = clock
    return () => {
      clock.stop()
      clockRef.current = null
    }
  }, [])

  // Escape 关闭（capture + stopPropagation：先于画布的 Escape 清选中执行）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => { window.removeEventListener('keydown', onKeyDown, true) }
  }, [onClose])

  // 点击画面切换播放/暂停。
  const handleTogglePlay = (): void => {
    const el = videoRef.current
    if (el === null) return
    if (el.paused) {
      void el.play()
      setPaused(false)
      clockRef.current?.start()
    } else {
      el.pause()
      setPaused(true)
      clockRef.current?.stop()
      setCurrent(quantizeTime(el.currentTime))
    }
  }

  // CV-057：按指针横坐标 seek（进度条 pointer capture，拖出条外仍跟踪）。
  const seekToClientX = (clientX: number): void => {
    const el = videoRef.current
    const bar = progressRef.current
    if (el === null || bar === null || duration <= 0) return
    const rect = bar.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    // CV-508：落点量化到 0.01 秒（读数粒度 = 落点粒度，用户拖到哪就是哪）。
    const target = quantizeTime(ratio * duration)
    el.currentTime = target
    setCurrent(target)
  }

  const handleVolumeChange = (next: number): void => {
    const el = videoRef.current
    if (el === null) return
    el.volume = next
    setVolume(next)
    if (next > 0 && el.muted) {
      el.muted = false
      setMuted(false)
    }
  }

  const handleToggleMute = (): void => {
    const el = videoRef.current
    if (el === null) return
    el.muted = !el.muted
    setMuted(el.muted)
  }

  const progressRatio = duration > 0 ? Math.min(1, Math.max(0, current / duration)) : 0

  return (
    <div className="csModalBackdrop csMediaPreviewBackdrop" role="presentation" onClick={onClose}>
      <div
        className="csModal csVideoModalCard"
        role="dialog"
        aria-modal="true"
        aria-label={t('playerAriaLabel', { title })}
        onClick={event => { event.stopPropagation() }}
      >
        <header className="csModalHeader">
          <div className="csModalHeaderText">
            <h2>{title}</h2>
            {/* CV-089：元信息条 —— 分辨率 + 时长。dims/duration 未就绪时显示
  「— × —」/「加载中…」占位，保证该行始终可见（用户不需疑惑「是否有这
  一行」）。视频源 metadata 不可用时也不会出现「原本就没显示」的观感。 */}
            <p className="csModalHeaderMeta">
              <span>{videoDims !== null ? `${videoDims.width} × ${videoDims.height}` : t('videoDimsUnknown')}</span>
              <span className="csModalHeaderMetaSep">·</span>
              <span>{duration > 0 ? t('playerDuration', { time: formatMediaTime(duration) }) : t('playerLoading')}</span>
            </p>
          </div>
          <button type="button" className="csModalClose" aria-label={t('playerClose')} onClick={onClose}>×</button>
        </header>
        <div className="csVideoStage" onClick={handleTogglePlay}>
          {/* 尺寸规则：视频按真实分辨率渲染，相对 stage 用 max-width/max-height
              钳制，宽高比由浏览器按内在尺寸保持（竖屏由 flex 收缩 stage 适配）。 */}
          <video
            ref={videoRef}
            className="csVideoModalVideo"
            src={url}
            autoPlay
            onPlay={() => { setPaused(false); clockRef.current?.start() }}
            onPause={() => { setPaused(true); clockRef.current?.stop(); setCurrent(quantizeTime(videoRef.current?.currentTime ?? 0)) }}
            onSeeked={() => {
              // seek 后浏览器可能吸附到关键帧，实际落点 ≠ 请求值 ⇒ 回读真实值。
              const el = videoRef.current
              if (el !== null) setCurrent(quantizeTime(el.currentTime))
            }}
            onLoadedMetadata={() => {
              const el = videoRef.current
              if (el !== null) {
                setDuration(el.duration)
                // CV-089：回填真实分辨率；videoWidth/Height 为 0 表示无效。
                if (el.videoWidth > 0 && el.videoHeight > 0) {
                  setVideoDims({ width: el.videoWidth, height: el.videoHeight })
                }
              }
            }}
            onTimeUpdate={() => {
              // 兜底：rAF 被节流（后台标签页）或不可用时，timeupdate 仍保证读数在走。
              const el = videoRef.current
              if (el !== null && !seekingRef.current) setCurrent(quantizeTime(el.currentTime))
            }}
          />
          {paused && <span className="csVideoPlayIcon" aria-hidden="true">▶</span>}
        </div>
        {/* CV-057：自绘控制条（无原生控件，规避 CV-044 双击全屏路径）。 */}
        <div className="csVideoControls">
          <button
            type="button"
            className="csVideoControlButton"
            aria-label={paused ? t('playerPlay') : t('playerPause')}
            title={paused ? t('playerPlay') : t('playerPause')}
            onClick={handleTogglePlay}
          >
            {paused
              ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">
                    <polygon points="6 3 21 12 6 21 6 3" />
                  </svg>
                )
              : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">
                    <rect x="5" y="3" width="5" height="18" rx="1" />
                    <rect x="14" y="3" width="5" height="18" rx="1" />
                  </svg>
                )}
          </button>
          <span className="csVideoTime">{formatMediaTime(current)}</span>
          <div
            ref={progressRef}
            className="csVideoProgress"
            role="slider"
            aria-label={t('playerProgress')}
            aria-valuemin={0}
            aria-valuemax={Number(duration.toFixed(2))}
            aria-valuenow={Number(current.toFixed(2))}
            onPointerDown={event => {
              seekingRef.current = true
              event.currentTarget.setPointerCapture(event.pointerId)
              seekToClientX(event.clientX)
            }}
            onPointerMove={event => {
              if (seekingRef.current) seekToClientX(event.clientX)
            }}
            onPointerUp={event => {
              seekingRef.current = false
              event.currentTarget.releasePointerCapture(event.pointerId)
            }}
          >
            <div className="csVideoProgressFill" style={{ width: `${progressRatio * 100}%` }} />
          </div>
          <span className="csVideoTime">{formatMediaTime(duration)}</span>
          <button
            type="button"
            className="csVideoControlButton"
            aria-label={muted ? t('playerUnmute') : t('playerMute')}
            title={muted ? t('playerUnmute') : t('playerMute')}
            onClick={handleToggleMute}
          >
            {muted || volume === 0
              ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
                    <line x1="23" y1="9" x2="17" y2="15" />
                    <line x1="17" y1="9" x2="23" y2="15" />
                  </svg>
                )
              : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  </svg>
                )}
          </button>
          <input
            className="csVideoVolume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            aria-label={t('playerVolume')}
            onChange={event => { handleVolumeChange(Number(event.target.value)) }}
          />
        </div>
      </div>
    </div>
  )
}
