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
  fitScaleOfBox,
  frameFromSlider,
  isTargetFrameAck,
  nextFrame,
  playbackIntervalMs,
  PREVIEW_FALLBACK_FPS,
  PREVIEW_FALLBACK_FRAMES,
  previewSeekRequest,
  PREVIEW_TARGET_ORIGIN,
} from '../../web-native/preview-bridge.js'
import { closeWebPreview, getWebPreviewSnapshot, subscribeWebPreview } from '../../web-preview-store.js'
import type { WebPreviewRequest } from '../../web-preview-capture.js'
import { useStudioUi } from '../studio-locale.js'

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
  const { t } = useStudioUi()
  const { url, shotId, width, height } = request
  // 帧数/帧率来自回执 URL（`withPreviewTimeline`）。此前写死 90/30 的后果：超过 3s 的镜
  // 滑块只能拖到第 90 帧，`atFrame: 200` 还会被钳成 89 —— 回执说的位置和画面不一致。
  const declaredFrames = request.frames ?? PREVIEW_FALLBACK_FRAMES
  const [frame, setFrame] = useState(() => clampFrame(request.frame, declaredFrames))
  const [totalFrames, setTotalFrames] = useState(declaredFrames)
  const [fps, setFps] = useState(request.fps ?? PREVIEW_FALLBACK_FPS)
  const [playing, setPlaying] = useState(false)
  const [oneToOne, setOneToOne] = useState(false)
  const [samples, setSamples] = useState<readonly number[]>([])
  const [ackCount, setAckCount] = useState(0)
  const [scale, setScale] = useState(1)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const pendingSince = useRef<number | null>(null)
  // 拖动样本必须绑定**目标帧号**：播放中每秒 30 次 seek，它们回来的 ack 会把
  // pendingSince 抢先清掉 —— 样本记成 10ms 而用户真实等了 200ms，p95 看起来很好。
  const pendingFrame = useRef<number | null>(null)
  const gotAck = useRef(false)
  // iframe 重载（改完 HTML 刷新）后 ack 链会断，重发定时器必须重启 —— 否则「改了稿
  // 刷新一下」看到的是空画面，只能关掉弹层重开。
  const [loadSeq, setLoadSeq] = useState(0)
  const frameRef = useRef(frame)
  frameRef.current = frame

  // 「适配窗口」只缩显示、不改语义：iframe 元素始终是画幅尺寸（shell 的 innerWidth 才等于
  // 画幅，seek 与成片同帧）。容器一变就重量一次 —— 绝不给 iframe 写 `width:100%`：
  // 那会让 shell 视口小于画幅，`overflow:hidden` 把画面裁成左上角一块（真机黑屏就是这么来的）。
  // 2026-12-03 真机补一刀：**宽高都要算**。竖屏 9:16 只按宽度得 k=1（显示高 1920px），
  // 竖直溢出后 flex 居中把顶部顶到滚不到的地方，大字标题「消失」。
  useEffect(() => {
    const stage = stageRef.current
    if (stage === null) return
    const measure = (): void => {
      setScale(oneToOne
        ? 1
        : fitScaleOfBox(
          { width: stage.clientWidth, height: stage.clientHeight },
          { width, height },
        ))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => { observer.disconnect() }
  }, [oneToOne, width, height])

  const sendSeek = useCallback((target: number, measure: boolean): void => {
    const win = iframeRef.current?.contentWindow
    if (win === null || win === undefined) return
    if (measure) {
      pendingSince.current = performance.now()
      pendingFrame.current = target
    }
    win.postMessage(previewSeekRequest(shotId, target, fps, totalFrames), PREVIEW_TARGET_ORIGIN)
  }, [shotId, fps, totalFrames])

  // 首帧：runtime 注入可能晚于 iframe load，150ms 重发直到第一条 ack（不计 p95）。
  useEffect(() => {
    const retry = window.setInterval(() => {
      if (gotAck.current) { window.clearInterval(retry); return }
      sendSeek(frameRef.current, false)
    }, 150)
    return () => { window.clearInterval(retry) }
  }, [sendSeek, loadSeq])

  // 消息归属只认 shotId；ack 到达才把拖动延迟计入样本。
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const kind = acceptPreviewInbound(event.data, shotId)
      if (kind === 'ready') return
      if (kind !== 'ack') return
      gotAck.current = true
      setAckCount((count) => count + 1)
      const since = pendingSince.current
      // 只认拖动目标帧的 ack：别的帧（播放节拍 / 首帧重发）回来时不许清 pending。
      const ackFrame = typeof (event.data as { frame?: unknown }).frame === 'number'
        ? (event.data as { frame: number }).frame
        : null
      if (since !== null && !isTargetFrameAck(since, pendingFrame.current, ackFrame)) return
      pendingSince.current = null
      pendingFrame.current = null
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

  return (
    <div className="csModalBackdrop csMediaPreviewBackdrop" role="presentation" onClick={closeWebPreview}>
      <div
        className="csModal csVideoModalCard"
        role="dialog"
        aria-modal="true"
        aria-label={t('webPreviewAria', { shot: shotId })}
        // `.csVideoModalCard` 是 `width:auto`（视频卡靠内容撑开），而这里的内容是
        // 「一个画幅像素级的 iframe + 一条控制条」—— auto 会被控制条的 max-content 撑成
        // 595px 的窄条。预览要的是「按画幅给足宽度」，所以就地覆盖，不动共享类。
        style={{ width: 'min(1080px, calc(100vw - 48px))', maxWidth: 'min(1080px, calc(100vw - 48px))' }}
        onClick={(event) => { event.stopPropagation() }}
      >
        <header className="csModalHeader">
          <div className="csModalHeaderText">
            <h2>{t('webPreviewTitle', { shot: shotId })}</h2>
            <p className="csModalHeaderMeta">
              <span>{String(width)} × {String(height)}</span>
              <span>{t('webPreviewFrame', { frame: frame + 1, total: totalFrames })}</span>
              <span> · ack {String(ackCount)}</span>
            </p>
          </div>
          <button type="button" className="csModalClose" aria-label={t('webPreviewClose')} onClick={closeWebPreview}>×</button>
        </header>
        <div
          className="csImagePreviewStage"
          ref={stageRef}
          style={{
            overflow: 'auto',
            // stage 必须吃「卡片扣掉标题栏与控制条后的剩余高度」，并且自己是唯一可收缩项。
            // 此前定高 + flex:none 把收缩压力全推给控制条（默认 flex:0 1 auto ⇒ 压成 0 高
            // 被 `.csModal` 的 overflow:hidden 裁掉）——2026-12-04 真机表现就是弹层里
            // 一个按钮都没有。flex:1 1 auto + minHeight:0 让伸缩只发生在 stage，
            // `fitScaleOfBox` 量到的 clientHeight 也就是真实可视高度，不会「自己算自己」。
            flex: '1 1 auto',
            minHeight: 0,
            // 1:1 时内容比容器大，居中会让左上角滚不到（flex 居中的经典裁剪坑）。
            alignItems: oneToOne ? 'flex-start' : 'center',
            justifyContent: oneToOne ? 'flex-start' : 'center',
          }}
        >
          {/* 占位盒尺寸 = 缩放后的显示尺寸；iframe 自己仍是画幅 px，由 transform 缩小。 */}
          <div style={{ width: width * scale, height: height * scale, flex: 'none' }}>
            <iframe
              ref={iframeRef}
              title={t('webPreviewIframeTitle', { shot: shotId })}
              src={url}
              sandbox="allow-scripts"
              onLoad={() => {
                // 重载 = 新的文档上下文，旧 ack 链作废：把 gotAck 复位并重启首帧重发。
                gotAck.current = false
                pendingSince.current = null
                pendingFrame.current = null
                setLoadSeq((seq) => seq + 1)
              }}
              style={{
                width: `${String(width)}px`,
                height: `${String(height)}px`,
                transform: `scale(${String(scale)})`,
                transformOrigin: 'top left',
                border: 0,
                display: 'block',
              }}
            />
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', flexWrap: 'wrap', flex: '0 0 auto' }}>
          <button type="button" onClick={() => { setPlaying((value) => !value) }}>
            {playing ? t('webPreviewPause') : t('webPreviewPlay')}
          </button>
          <input
            type="range"
            min={0}
            max={1000}
            step={1}
            value={Math.round((frame / Math.max(1, totalFrames - 1)) * 1000)}
            aria-label={t('webPreviewFrameProgressAria')}
            onChange={(event) => { seekTo(frameFromSlider(Number(event.currentTarget.value), totalFrames)) }}
          />
          <label>
            {t('webPreviewTotalFrames')}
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
            {oneToOne ? t('webPreviewFitWindow') : t('webPreviewOneToOne')}
          </button>
          <span aria-live="polite">
            {p95 === null ? t('webPreviewP95Empty') : t('webPreviewP95', { ms: Math.round(p95), samples: samples.length, limit: SAMPLE_LIMIT })}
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
