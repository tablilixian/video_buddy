/**
 * 图片节点「交给 agent 处理」卡（2026-12-23 改版原型定稿）。
 *
 * 服务对象：**没有可编辑提示词的图片** —— 用户上传、agent 下载（`download_image`）、
 * 抽末帧（`extract_last_frame`）、`attach_canvas_asset` 导入素材等。它们没有可重放
 * 的提示词，但用户最常见的动作是「按我说的处理这张图」（提取角色 / 抠图 / 扩图…）。
 *
 * 交互纪律（与原型一致）：
 * - 固定参考图行只读展示「将以这张图作为参考图 1 交给 agent」；
 * - 快捷意图 chips 只把整句填入输入框（不自动发送，用户可改）；
 * - 「发送给 agent」= 把节点引用 chip + 用户说明填入对话输入框并聚焦（不自动提交，
 *   与仓库既有「引用到对话 / 填充提示词」同一纪律：不替用户按回车）；
 * - 空文本禁用、⌘/Ctrl+Enter 发送、Esc 关卡。
 */
import { useState } from 'react'
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { formatCardTime, imageSourceTagOf, nodeSizeTextOf, type ImageSourceTag } from '../../image-card-mode.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'
import { useCardPlacement } from './use-card-placement.js'

/** 来源标签 → 字典 key（三张图片卡共用）。 */
export const IMAGE_SOURCE_LABEL_KEYS: Readonly<Record<ImageSourceTag, StudioUiKey>> = {
  upload: 'vinSrcUpload',
  download: 'vinSrcDownload',
  frame: 'vinSrcFrame',
  generated: 'vinSrcGenerated',
  imported: 'vinSrcImported',
}

/** 快捷意图（与原型 AGENT_INTENTS 逐条一致；只填文本，不发送）。 */
const AGENT_INTENTS: readonly { readonly labelKey: StudioUiKey; readonly textKey: StudioUiKey }[] = [
  { labelKey: 'vinAgentIntentExtract', textKey: 'vinAgentIntentExtractText' },
  { labelKey: 'vinAgentIntentCutout', textKey: 'vinAgentIntentCutoutText' },
  { labelKey: 'vinAgentIntentCrop', textKey: 'vinAgentIntentCropText' },
  { labelKey: 'vinAgentIntentRestyle', textKey: 'vinAgentIntentRestyleText' },
  { labelKey: 'vinAgentIntentUpscale', textKey: 'vinAgentIntentUpscaleText' },
  { labelKey: 'vinAgentIntentExpand', textKey: 'vinAgentIntentExpandText' },
]

export interface ImageAgentCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  viewport: { width: number; height: number }
  bottomInset: number
  /** 把节点引用 chip + 说明填入对话输入框；false = 输入管线不可用。 */
  onSendToAgent?(nodeId: string, text: string): boolean
  onToast?(message: string): void
  onClose(): void
}

export function ImageAgentCard(props: ImageAgentCardProps) {
  const { node, view, viewport, bottomInset, onSendToAgent, onToast, onClose } = props
  const { t } = useStudioUi()
  const [text, setText] = useState('')
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: 560, viewportRatio: 0.92 })
  if (!placement.visible) return null

  const sourceTag = imageSourceTagOf(node)
  const sourceLabel = t(IMAGE_SOURCE_LABEL_KEYS[sourceTag])
  const title = node.title ?? node.filename ?? t('kindImage')
  const trimmed = text.trim()
  const canSend = trimmed !== '' && onSendToAgent !== undefined

  const send = (): void => {
    if (!canSend) return
    const ok = onSendToAgent?.(node.id, trimmed) === true
    if (!ok) {
      onToast?.(t('vinAgentFailedToast'))
      return
    }
    const short = title.length > 18 ? `${[...title].slice(0, 17).join('')}…` : title
    onToast?.(t('vinAgentSentToast', { name: short }))
    onClose()
  }

  return (
    <div
      ref={placement.rootRef}
      className={'csNodeInputCard csCardAgent' + (placement.entered ? ' csNodeInputCardIn' : '')}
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
      <div className="csCardHead">
        <span className="csSrcChip csSrcChipNeutral">{sourceLabel}</span>
        <span className="csCardHeadOp">{t('vinAgentOp')}</span>
        <span className="csCardHeadDot">·</span>
        <span className="csCardHeadMeta">{formatCardTime(node.createdAt)}</span>
      </div>
      <div className="csCardRefRow csCardRefRowStatic">
        <span className="csCardRefThumb">
          {node.url !== undefined ? <img src={node.url} alt="" /> : null}
        </span>
        <span className="csCardRefInfo">
          <span className="csCardRefLabel">{t('vinAgentRefLabel')}</span>
          <span className="csCardRefName">{title}</span>
          <span className="csCardRefMeta">{nodeSizeTextOf(node)} · {sourceLabel}</span>
        </span>
      </div>
      <textarea
        className="csAgentInput"
        aria-label={t('vinAgentAriaInput')}
        placeholder={t('vinAgentPlaceholder')}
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
        {AGENT_INTENTS.map(intent => (
          <button
            key={intent.labelKey}
            type="button"
            className="csAgentChip"
            onClick={() => { setText(t(intent.textKey)) }}
          >{t(intent.labelKey)}</button>
        ))}
      </div>
      <div className="csCardPromptFoot">
        <span className="csCardPromptTip">{t('vinAgentTip')}</span>
      </div>
      <div className="csInputCardFoot">
        <div className="csInputCardFootLeft">
          <span className="csCardFootNote">{t('vinAgentFoot')}</span>
        </div>
        <div className="csInputCardFootRight">
          <button
            type="button"
            className="csInputSend csInputSendWide"
            disabled={!canSend}
            onClick={send}
          >
            <span>{t('vinAgentSend')}</span><span className="csInputSendArrow">↑</span>
          </button>
        </div>
      </div>
    </div>
  )
}
