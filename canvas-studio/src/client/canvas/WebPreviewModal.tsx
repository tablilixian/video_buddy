/**
 * 逐镜网页预览弹层（CV-500 · T-27）。
 *
 * 三条不可破的线：
 * 1. iframe 是 `sandbox="allow-scripts"`（H2），**绝不**给 allow-same-origin；父侧不读 DOM，
 *    所有状态只有 `postMessage` 的 ack/ready，且靠 `shotId` 认来源（opaque origin 下
 *    `event.origin` 恒为 "null"，校验它等于没校验）。
 * 2. 帧号与 seek 消息全部走 `preview-bridge.ts` 的同一份纯函数 —— 预览与成片共用同一
 *    协议与帧算术，另写一套就会出现「预览对、成片错」这类最难查的偏差。
 * 3. **没有 play 消息**（页内 rAF/timer 被 WN-02 禁掉）：播放是父侧按帧号节拍发 seek。
 *
 * p95 只统计**用户拖动**触发的 seek → ack 延迟；播放/首帧重试不计入（判据量的是
 * 「拖到第 N 帧 → 画面更新」的响应）。采样保留最近 100 次，与 §15 T-27 判据同口径。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  acceptPreviewInbound,
  clampFrame,
  frameFromSlider,
  nextFrame,
  playbackIntervalMs,
  previewSeekRequest,
  PREVIEW_TARGET_ORIGIN,
} from '../../web-native/preview-bridge.js'
import { closeWebPreview, getWebPreviewSnapshot, subscribeWebPreview } from '../../web-preview-store.js'
import type { WebPreviewRequest } from '../../web-preview-capture.js'

const SAMPLE_LIMIT = 100

function percentile95(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!
}

interface DialogProps {
  readonly request: WebPreviewRequest
}

function WebPreviewDialog(props: DialogProps) {
  const { request } = props
  const { url, shotId, width, height } = request
  const [frame, setFrame] = useState(() => clampFrame(request.frame, 90))
  const [totalFrames, setTotalFrames] = useState(90)
  const [fps, setFps] = useState(30)
  const [playing, setPlaying] = useState(false)
  const [oneToOne, setOneToOne] = useState(false)
  const [samples, setSamples] = useState<readonly number[]>([])
  const [ackCount, setAckCount] = useState(0)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const pendingSince = useRef<number | null>(null)
  const gotAck = useRef(false)
  const frameRef = useRef(frame)
  frameRef.current = frame

  const sendSeek = useCallback((target: number, measure: boolean): void => {
    const win = iframeRef.current?.contentWindow
    if (win === null || win === undefined) return
    if (measure) pendingSince.current = performance.now()
    win.postMessage(previewSeekRequest(shotId, target, fps, totalFrames), PREVIEW_TARGET_ORIGIN)
  }, [shotId, fps, totalFrames])

  // 首帧：runtime 注入可能晚于 iframe load，150ms 重发直到第一条 ack（不计 p95）。
  useEffect(() => {
    const retry = window.setInterval(() => {
      if (gotAck.current) { window.clearInterval(retry); return }
      sendSeek(frameRef.current, false)
    }, 150)
    return () => { window.clearInterval(retry) }
  }, [sendSeek])

  // 消息归属只认 shotId；ack 到达才把拖动延迟计入样本。
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const kind = acceptPreviewInbound(event.data, shotId)
      if (kind === 'ready') return
      if (kind !== 'ack') return
      gotAck.current = true
      setAckCount((count) => count + 1)
      const since = pendingSince.current
      pendingSince.current = null
      if (since === null) return
      const latency = performance.now() - since
      setSamples((previous) => [...previous.slice(-(SAMPLE_LIMIT - 1)), latency])
    }
    window.addEventListener('message', onMessage)
    return () => { window.removeEventListener('message', onMessage) }
  }, [shotId])

  // 播放 = 父侧节拍 seek（不是发 play 消息，见文件头第 3 条）。
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      setFrame((current) => {
        const next = nextFrame(current, totalFrames)
        sendSeek(next, false)
        return next
      })
    }, playbackIntervalMs(fps))
    return () => { window.clearInterval(timer) }
  }, [playing, fps, totalFrames, sendSeek])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      closeWebPreview()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => { window.removeEventListener('keydown', onKeyDown, true) }
  }, [])

  const seekTo = useCallback((target: number): void => {
    const clamped = clampFrame(target, totalFrames)
    setFrame(clamped)
    sendSeek(clamped, true)
  }, [totalFrames, sendSeek])

  const p95 = percentile95(samples)
  const aspect = width > 0 && height > 0 ? width / height : 16 / 9

  return (
    <div className="csModalBackdrop csMediaPreviewBackdrop" role="presentation" onClick={closeWebPreview}>
      <div
        className="csModal csVideoModalCard"
        role="dialog"
        aria-modal="true"
        aria-label={`网页预览 ${shotId}`}
        onClick={(event) => { event.stopPropagation() }}
      >
        <header className="csModalHeader">
          <div className="csModalHeaderText">
            <h2>网页预览 · {shotId}</h2>
            <p className="csModalHeaderMeta">
              <span>{String(width)} × {String(height)}</span>
              <span> · 第 {String(frame + 1)} / {String(totalFrames)} 帧</span>
              <span> · ack {String(ackCount)}</span>
            </p>
          </div>
          <button type="button" className="csModalClose" aria-label="关闭" onClick={closeWebPreview}>×</button>
        </header>
        <div
          className="csImagePreviewStage"
          style={{ overflow: oneToOne ? 'auto' : 'hidden' }}
        >
          <iframe
            ref={iframeRef}
            title={`网页预览 ${shotId}`}
            src={url}
            sandbox="allow-scripts"
            style={{
              width: oneToOne ? `${String(width)}px` : '100%',
              height: oneToOne ? `${String(height)}px` : 'auto',
              aspectRatio: String(aspect),
              border: 0,
              display: 'block',
            }}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', flexWrap: 'wrap' }}>
          <button type="button" onClick={() => { setPlaying((value) => !value) }}>
            {playing ? '暂停' : '播放'}
          </button>
          <input
            type="range"
            min={0}
            max={1000}
            step={1}
            value={Math.round((frame / Math.max(1, totalFrames - 1)) * 1000)}
            aria-label="帧进度"
            onChange={(event) => { seekTo(frameFromSlider(Number(event.currentTarget.value), totalFrames)) }}
          />
          <label>
            总帧
            <input
              type="number"
              min={1}
              max={10000}
              value={totalFrames}
              onChange={(event) => {
                const next = Math.max(1, Math.min(10000, Math.trunc(Number(event.currentTarget.value))))
                setTotalFrames(next)
                setFrame((current) => clampFrame(current, next))
              }}
            />
          </label>
          <label>
            fps
            <input
              type="number"
              min={1}
              max={120}
              value={fps}
              onChange={(event) => { setFps(Math.max(1, Math.min(120, Math.trunc(Number(event.currentTarget.value))))) }}
            />
          </label>
          <button type="button" onClick={() => { setOneToOne((value) => !value) }}>
            {oneToOne ? '适配窗口' : '1:1 像素'}
          </button>
          <span aria-live="polite">
            {p95 === null ? '拖动响应 p95：—' : `拖动响应 p95：${String(Math.round(p95))}ms（${String(samples.length)}/${String(SAMPLE_LIMIT)}）`}
          </span>
        </div>
      </div>
    </div>
  )
}

/** 订阅模块级请求；无请求时不渲染（不占 DOM，也不建 iframe）。 */
export function WebPreviewModal() {
  const request = useSyncExternalStore(subscribeWebPreview, getWebPreviewSnapshot)
  if (request === null) return null
  return <WebPreviewDialog key={`${request.url}:${request.shotId}:${request.frame}`} request={request} />
}
