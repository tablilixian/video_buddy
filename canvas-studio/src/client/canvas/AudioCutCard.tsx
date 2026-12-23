/**
 * 音频裁剪卡（`cut_audio` 产物的轻量卡，CV-550 音频卡改版）。
 *
 * 裁剪是 Host 侧本地 ffmpeg 的**派生动作**：不调后端、不花积分、不可「重放」。
 * 卡片只给三件事：看清来源（哪个音频、总长多少）、改裁剪区间（起点 / 终点）、
 * 重新裁剪（每次落一张新卡，源节点保留 —— 与 `cut_audio` 工具说明一致）。
 */
import { useRef, useState } from 'react'
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { CHROME_CARD_WIDTH_AUDIO } from '../../canvas-aspect.js'
import { cutRangeOf, formatAudioClock } from '../../audio-card-mode.js'
import { formatCardTime } from '../../image-card-mode.js'
import { useStudioUi } from '../studio-locale.js'
import { useCardPlacement } from './use-card-placement.js'
import { AudioCardHead } from './AudioCardChrome.js'

export interface AudioCutCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  viewport: { width: number; height: number }
  bottomInset: number
  /** 当前项目全部节点：按 `sourceIds[0]` 反查来源音频。 */
  allNodes: readonly StudioCanvasNode[]
  /** 重新裁剪（Host 落新节点）；返回 true = 成功（调用方已 toast + 落画布）。 */
  onCutAudio?(sourceNodeId: string, start: number, end: number): Promise<boolean>
  /** 定位到来源节点（选中 + 打开其卡片）。 */
  onOpenSource?(id: string): void
  onToast?(message: string): void
  onClose(): void
}

/** 固定装饰波形（确定性高度，不随渲染抖动）。 */
const WAVE_BARS: readonly number[] = (() => {
  const out: number[] = []
  let seed = 91
  for (let i = 0; i < 46; i += 1) {
    seed = (seed * 9301 + 49297) % 233280
    out.push(18 + Math.round((seed / 233280) * 78))
  }
  return out
})()

const CUT_STEP = 0.5

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function formatSeconds(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

export function AudioCutCard(props: AudioCutCardProps) {
  const { node, view, viewport, bottomInset, allNodes, onCutAudio, onOpenSource, onToast, onClose } = props
  const { t } = useStudioUi()
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: CHROME_CARD_WIDTH_AUDIO, viewportRatio: 0.93 })
  const initial = cutRangeOf(node)
  const [start, setStart] = useState(initial.start)
  const [end, setEnd] = useState(initial.end)
  const [busy, setBusy] = useState(false)
  const [playing, setPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const sourceId = node.sourceIds[0]
  const source = sourceId === undefined ? undefined : allNodes.find(candidate => candidate.id === sourceId)
  const sourceDuration = typeof source?.duration === 'number' && source.duration > 0
    ? source.duration
    : Math.max(initial.end, typeof node.duration === 'number' ? node.duration : 0)
  if (!placement.visible) return null

  const output = Math.max(0, end - start)
  const canRecut = source !== undefined && onCutAudio !== undefined && end > start && !busy
  const leftPct = sourceDuration > 0 ? clamp((start / sourceDuration) * 100, 0, 100) : 0
  const rightPct = sourceDuration > 0 ? clamp((end / sourceDuration) * 100, 0, 100) : 0

  const togglePlay = (): void => {
    const url = source?.url
    if (url === undefined) return
    if (playing) {
      audioRef.current?.pause()
      setPlaying(false)
      return
    }
    audioRef.current?.pause()
    const el = new Audio(url)
    el.addEventListener('ended', () => { setPlaying(false) })
    void el.play().then(() => { setPlaying(true) }).catch(() => { onToast?.(t('vinPlayFailed')) })
    audioRef.current = el
  }

  const recut = async (): Promise<void> => {
    if (source === undefined || onCutAudio === undefined) return
    if (!(end > start)) {
      onToast?.(t('vinAudCutInvalid'))
      return
    }
    setBusy(true)
    try {
      const ok = await onCutAudio(source.id, start, end)
      if (ok) onClose()
    } finally {
      setBusy(false)
    }
  }

  const timeText = formatCardTime(node.createdAt)
  const meta = [t('vinAudCutLocalChip'), timeText].filter(part => part !== '').join(' · ')

  return (
    <div
      ref={placement.rootRef}
      className={'csNodeInputCard csAudCard csAudCutCard' + (placement.entered ? ' csNodeInputCardIn' : '')}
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
      <AudioCardHead node={node} opLabel={t('vinAudOpCut')} meta={meta} />

      <section className="csAudSec">
        <div className="csAudSecLabel">{t('vinAudCutSecSource')}</div>
        <div className={source === undefined ? 'csAudRefRow csAudRefRowEmpty' : 'csAudRefRow'}>
          <span className="csAudRefTile">♪</span>
          <span className="csAudRefInfo">
            <span className="csAudRefName">{source?.title ?? source?.filename ?? t('vinAudCutSourceMissing')}</span>
            <span className="csAudRefMeta">
              {source === undefined
                ? t('vinAudCutSourceMissing')
                : t('vinAudCutSourceMeta', { duration: formatAudioClock(sourceDuration) })}
            </span>
          </span>
          <button
            type="button"
            className="csAudRefBtn"
            disabled={source?.url === undefined}
            onClick={togglePlay}
          >{playing ? t('vinAudRefStop') : t('vinAudRefPlay')}</button>
          {source !== undefined && onOpenSource !== undefined && (
            <button
              type="button"
              className="csAudRefBtn"
              onClick={() => { onOpenSource(source.id) }}
            >{t('vinAudCutOpenSource')}</button>
          )}
        </div>
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinAudCutSecRange')}
          <span className="csAudMuted">{t('vinAudCutRangeMuted')}</span>
        </div>
        <div className="csAudCutBar">
          <div className="csAudCutSel" style={{ left: `${leftPct}%`, width: `${Math.max(0, rightPct - leftPct)}%` }} />
          <div className="csAudWave">
            {WAVE_BARS.map((height, index) => <i key={index} style={{ height: `${height}%` }} />)}
          </div>
        </div>
        <div className="csAudCutInputs">
          <span className="csAudCutLabel">{t('vinAudCutStart')}</span>
          <div className="csAudStepper">
            <button
              type="button"
              aria-label={`${t('vinAudCutStart')} −`}
              onClick={() => { setStart(previous => clamp(previous - CUT_STEP, 0, Math.max(0, end - CUT_STEP))) }}
            >−</button>
            <input
              type="number"
              min={0}
              max={sourceDuration}
              step={CUT_STEP}
              aria-label={t('vinAudCutRangeAria')}
              value={formatSeconds(start)}
              onChange={event => {
                const value = Number(event.target.value)
                if (Number.isFinite(value)) setStart(clamp(value, 0, sourceDuration))
              }}
              onBlur={() => { setStart(previous => clamp(previous, 0, Math.max(0, sourceDuration))) }}
            />
            <span className="csAudUnit">{t('vinAudDurationUnit')}</span>
            <button
              type="button"
              aria-label={`${t('vinAudCutStart')} +`}
              onClick={() => { setStart(previous => clamp(previous + CUT_STEP, 0, Math.max(0, end - CUT_STEP))) }}
            >+</button>
          </div>
          <span className="csAudCutLabel">{t('vinAudCutEnd')}</span>
          <div className="csAudStepper">
            <button
              type="button"
              aria-label={`${t('vinAudCutEnd')} −`}
              onClick={() => { setEnd(previous => clamp(previous - CUT_STEP, start + CUT_STEP, sourceDuration)) }}
            >−</button>
            <input
              type="number"
              min={0}
              max={sourceDuration}
              step={CUT_STEP}
              aria-label={t('vinAudCutRangeAriaEnd')}
              value={formatSeconds(end)}
              onChange={event => {
                const value = Number(event.target.value)
                if (Number.isFinite(value)) setEnd(clamp(value, 0, sourceDuration))
              }}
              onBlur={() => { setEnd(previous => clamp(previous, 0, sourceDuration)) }}
            />
            <span className="csAudUnit">{t('vinAudDurationUnit')}</span>
            <button
              type="button"
              aria-label={`${t('vinAudCutEnd')} +`}
              onClick={() => { setEnd(previous => clamp(previous + CUT_STEP, start + CUT_STEP, sourceDuration)) }}
            >+</button>
          </div>
          <span className="csAudCutTotal">{t('vinAudCutOutput', { seconds: formatSeconds(output) })}</span>
        </div>
        <div className="csAudHintLine">{t('vinAudCutHint')}</div>
      </section>

      <div className="csInputCardFoot csAudFoot">
        <div className="csInputCardFootLeft csAudFootLeft">
          <span className="csAudLocalChip">{t('vinAudCutLocalChip')}</span>
        </div>
        <div className="csInputCardFootRight">
          <button
            type="button"
            className="csInputSend csInputSendWide"
            disabled={!canRecut}
            title={end <= start ? t('vinAudCutInvalid') : undefined}
            aria-label={t('vinAudCutRecut')}
            onClick={() => { void recut() }}
          >
            <span>{t('vinAudCutRecut')}</span>
            <span className="csInputSendArrow">↑</span>
          </button>
        </div>
      </div>
    </div>
  )
}
