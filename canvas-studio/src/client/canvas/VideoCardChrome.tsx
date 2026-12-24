/**
 * 视频卡（生成片段 / 成片 / 代码成片 / 代码片段 / 裁剪 / 交给 agent）共用件。
 *
 * 与音频卡头部（`AudioCardChrome.tsx`）同观感：来源 chip + 操作名 + 元信息，
 * 右侧由调用方追加（版本 chip 等）。文案全部走 `useStudioUi()` 字典（zh/en 双语一致）。
 */
import { useState, type ReactNode } from 'react'
import type { StudioCanvasNode } from '../../contracts/canvas.js'
import { videoSourceTagOf, type VideoSourceTag } from '../../video-card-mode.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'

/** 视频来源标签 → 字典 key（六张视频卡共用）。 */
export const VIDEO_SOURCE_LABEL_KEYS: Readonly<Record<VideoSourceTag, StudioUiKey>> = {
  generated: 'vinVidSrcGenerated',
  compose: 'vinVidSrcCompose',
  code: 'vinVidSrcCode',
  codeClip: 'vinVidSrcCodeClip',
  upload: 'vinVidSrcUpload',
  download: 'vinVidSrcDownload',
  subtitle: 'vinVidSrcSubtitle',
  cut: 'vinVidSrcCut',
  imported: 'vinVidSrcImported',
}

export interface VideoCardHeadProps {
  node: StudioCanvasNode
  /** 操作名（拼装成片 / 代码成片 / 分镜渲染 / 视频裁剪 / 交给 agent）。 */
  opLabel: string
  /** 元信息（时长 / 尺寸 / 时间）。 */
  meta: string
  /** 右侧追加（版本 chip 等）。 */
  children?: ReactNode
}

export function VideoCardHead(props: VideoCardHeadProps) {
  const { node, opLabel, meta, children } = props
  const { t } = useStudioUi()
  const sourceLabel = t(VIDEO_SOURCE_LABEL_KEYS[videoSourceTagOf(node)])
  return (
    <div className="csCardHead">
      <span className="csSrcChip">{sourceLabel}</span>
      <span className="csCardHeadOp">{opLabel}</span>
      <span className="csCardHeadDot">·</span>
      <span className="csCardHeadMeta">{meta}</span>
      {children}
    </div>
  )
}

/** 视频首帧缩略图（优先用节点已存的 `thumbnail` 海报，缺省用 `#t=0.1` 取首帧，不自动播放）。 */
export function VideoThumb(props: { node: StudioCanvasNode }) {
  const { node } = props
  return (
    <span className="csCardRefThumb csVidThumb">
      {node.url !== undefined
        ? (
          <video
            src={node.thumbnail === undefined ? `${node.url}#t=0.1` : node.url}
            {...(node.thumbnail !== undefined ? { poster: node.thumbnail } : {})}
            preload="metadata"
            muted
            playsInline
          />
        )
        : null}
    </span>
  )
}

/** 视频版本 chip（头部右侧；无 `shotVersion` 时不显示）。 */
export function VideoVersionChip(props: { node: StudioCanvasNode }) {
  const { node } = props
  if (node.shotVersion === undefined) return null
  return <span className="csSrcChip csSrcChipNeutral">v{node.shotVersion}</span>
}

/** 信息行（键值对横排；成片 / 代码成片 / 代码片段 / 裁剪卡共用）。 */
export function VideoInfoKv(props: { items: readonly { readonly label: string; readonly value: string }[] }) {
  return (
    <div className="csVidKv">
      {props.items.map(item => (
        <span key={item.label} className="csVidKvItem">
          <b>{item.label}</b>{item.value}
        </span>
      ))}
    </div>
  )
}

/** 快捷意图（只填文本，不发送；与原型一致）。 */
export interface VideoAgentIntent {
  readonly labelKey: StudioUiKey
  readonly textKey: StudioUiKey
}

export interface VideoAgentBoxProps {
  node: StudioCanvasNode
  intents: readonly VideoAgentIntent[]
  placeholderKey: StudioUiKey
  ariaKey: StudioUiKey
  hintKey: StudioUiKey
  footKey: StudioUiKey
  toastKey: StudioUiKey
  /** 把节点引用 + 说明填入对话输入框；false = 输入管线不可用。 */
  onSendToAgent?(nodeId: string, text: string): boolean
  onToast?(message: string): void
  onClose(): void
}

/**
 * 「交给 agent」输入区（成片 / 代码成片 / 代码片段 / 交给 agent 四张卡共用）。
 *
 * 纪律与 `ImageAgentCard` / `AudioAgentCard` 一致：
 * - 快捷意图 chips 只把整句填入输入框（不自动发送，用户可改）；
 * - 「发送给 agent」= 把节点引用 + 用户说明填入对话输入框并聚焦（不自动提交）；
 * - 空文本禁用、⌘/Ctrl+Enter 发送。
 */
export function VideoAgentBox(props: VideoAgentBoxProps) {
  const { node, intents, placeholderKey, ariaKey, hintKey, footKey, toastKey, onSendToAgent, onToast, onClose } = props
  const { t } = useStudioUi()
  const [text, setText] = useState('')
  const trimmed = text.trim()
  const canSend = trimmed !== '' && onSendToAgent !== undefined

  const send = (): void => {
    if (!canSend) return
    const ok = onSendToAgent?.(node.id, trimmed) === true
    if (!ok) {
      onToast?.(t('vinAgentFailedToast'))
      return
    }
    const title = node.title ?? node.filename ?? t('kindVideo')
    const short = title.length > 18 ? `${[...title].slice(0, 17).join('')}…` : title
    onToast?.(t(toastKey, { name: short }))
    onClose()
  }

  return (
    <>
      <textarea
        className="csAgentInput csVidAgentInput"
        aria-label={t(ariaKey)}
        placeholder={t(placeholderKey)}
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
        {intents.map(intent => (
          <button
            key={intent.labelKey}
            type="button"
            className="csAgentChip"
            onClick={() => { setText(t(intent.textKey)) }}
          >{t(intent.labelKey)}</button>
        ))}
      </div>
      <div className="csCardPromptFoot">
        <span className="csCardPromptTip">{t(hintKey)}</span>
      </div>
      <div className="csInputCardFoot">
        <div className="csInputCardFootLeft">
          <span className="csCardFootNote">{t(footKey)}</span>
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
    </>
  )
}
