/**
 * 音频节点「交给 agent 处理」卡（CV-550 音频卡改版）。
 *
 * 服务对象：**没有可编辑生成参数的音频** —— 用户上传、聊天附件、导入素材等。
 * 交互纪律与图片的 `ImageAgentCard` 一致：
 * - 固定参考行只读展示「将以它作为引用交给 agent」；
 * - 快捷意图 chips 只把整句填入输入框（不自动发送，用户可改）；
 * - 「发送给 agent」= 把节点引用 + 用户说明填入对话输入框并聚焦（不自动提交）；
 * - 空文本禁用、⌘/Ctrl+Enter 发送、Esc 关卡。
 */
import { useState } from 'react'
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { audioSourceTagOf, formatAudioClock } from '../../audio-card-mode.js'
import { formatCardTime } from '../../image-card-mode.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'
import { useCardPlacement } from './use-card-placement.js'
import { AUDIO_SOURCE_LABEL_KEYS, AudioCardHead } from './AudioCardChrome.js'

/** 快捷意图（与原型 AGENT_INTENTS 逐条一致；只填文本，不发送）。 */
const AUDIO_AGENT_INTENTS: readonly { readonly labelKey: StudioUiKey; readonly textKey: StudioUiKey }[] = [
  { labelKey: 'vinAudAgentIntentTrim', textKey: 'vinAudAgentIntentTrimText' },
  { labelKey: 'vinAudAgentIntentTranscribe', textKey: 'vinAudAgentIntentTranscribeText' },
  { labelKey: 'vinAudAgentIntentBeats', textKey: 'vinAudAgentIntentBeatsText' },
  { labelKey: 'vinAudAgentIntentTimbre', textKey: 'vinAudAgentIntentTimbreText' },
]

export interface AudioAgentCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  viewport: { width: number; height: number }
  bottomInset: number
  /** 把节点引用 + 说明填入对话输入框；false = 输入管线不可用。 */
  onSendToAgent?(nodeId: string, text: string): boolean
  onToast?(message: string): void
  onClose(): void
}

export function AudioAgentCard(props: AudioAgentCardProps) {
  const { node, view, viewport, bottomInset, onSendToAgent, onToast, onClose } = props
  const { t } = useStudioUi()
  const [text, setText] = useState('')
  const [playing, setPlaying] = useState(false)
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: 560, viewportRatio: 0.92 })
  if (!placement.visible) return null

  const sourceLabel = t(AUDIO_SOURCE_LABEL_KEYS[audioSourceTagOf(node)])
  const title = node.title ?? node.filename ?? t('kindAudio')
  const trimmed = text.trim()
  const canSend = trimmed !== '' && onSendToAgent !== undefined
  const durationText = typeof node.duration === 'number' && node.duration > 0 ? formatAudioClock(node.duration) : ''
  const meta = [durationText, sourceLabel, formatCardTime(node.createdAt)].filter(part => part !== '').join(' · ')

  const togglePlay = (): void => {
    if (node.url === undefined) return
    if (playing) {
      setPlaying(false)
      return
    }
    const el = new Audio(node.url)
    el.addEventListener('ended', () => { setPlaying(false) })
    void el.play().then(() => { setPlaying(true) }).catch(() => { onToast?.(t('vinPlayFailed')) })
  }

  const send = (): void => {
    if (!canSend) return
    const ok = onSendToAgent?.(node.id, trimmed) === true
    if (!ok) {
      onToast?.(t('vinAgentFailedToast'))
      return
    }
    const short = title.length > 18 ? `${[...title].slice(0, 17).join('')}…` : title
    onToast?.(t('vinAudAgentSentToast', { name: short }))
    onClose()
  }

  return (
    <div
      ref={placement.rootRef}
      className={'csNodeInputCard csAudCard csCardAgent' + (placement.entered ? ' csNodeInputCardIn' : '')}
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
      <AudioCardHead node={node} opLabel={t('vinAudOpAgent')} meta={meta} />

      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinAudAgentSecAudio')}
          <span className="csAudMuted">{t('vinAudAgentSecAudioMuted')}</span>
        </div>
        <div className="csAudRefRow csAudRefRowStatic">
          <span className="csAudRefTile">♪</span>
          <span className="csAudRefInfo">
            <span className="csAudRefName">{title}</span>
            <span className="csAudRefMeta">{[durationText, sourceLabel].filter(part => part !== '').join(' · ')}</span>
          </span>
          <button
            type="button"
            className="csAudRefBtn"
            disabled={node.url === undefined}
            onClick={togglePlay}
          >{playing ? t('vinAudRefStop') : t('vinAudRefPlay')}</button>
        </div>
      </section>

      <textarea
        className="csAudTextarea csAudSpeech csAgentInput"
        aria-label={t('vinAudAgentAriaInput')}
        placeholder={t('vinAudAgentPlaceholder')}
        value={text}
        onChange={event => { setText(event.target.value) }}
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            send()
          }
        }}
      />
      <div className="csAgentChips">
        {AUDIO_AGENT_INTENTS.map(intent => (
          <button
            key={intent.labelKey}
            type="button"
            className="csAgentChip"
            onClick={() => { setText(t(intent.textKey)) }}
          >{t(intent.labelKey)}</button>
        ))}
      </div>
      <div className="csCardPromptFoot">
        <span className="csCardPromptTip">{t('vinAudAgentHint')}</span>
      </div>
      <div className="csInputCardFoot">
        <div className="csInputCardFootLeft">
          <span className="csCardFootNote">{t('vinAudAgentFoot')}</span>
        </div>
        <div className="csInputCardFootRight">
          <button
            type="button"
            className="csInputSend csInputSendWide"
            disabled={!canSend}
            aria-label={t('vinAgentSend')}
            onClick={send}
          >
            <span>{t('vinAgentSend')}</span>
            <span className="csInputSendArrow">↑</span>
          </button>
        </div>
      </div>
    </div>
  )
}
