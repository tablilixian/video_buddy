/**
 * 角色四视图轻量重新生成卡（2026-12-23 改版原型定稿）。
 *
 * 四视图节点（`character_sheet`，参数 `{image, step:'four-view'}`）**没有可编辑的
 * 提示词**（形象描述在资产卡上），但它是可重放的、且重出固定 30 积分 —— 所以它既
 * 不是完整编辑卡（没有可改的提示词），也不是「交给 agent 处理」卡（本就能直接重出）。
 *
 * 这张卡只回答两件事：
 * 1. 这张四视图是**哪张图**的四视图（来源图行可点击，定位并打开来源节点）；
 * 2. 直接按最新资产卡重新生成（报价走 `imageTool:'character_sheet'` → 固定价）。
 */
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { isReplayable } from '../../node-params.js'
import { formatCardTime, imageSourceTagOf, nodeSizeTextOf, sheetSourceNodeOf } from '../../image-card-mode.js'
import { useStudioUi } from '../studio-locale.js'
import { CreditChip } from './CreditChip.js'
import { IMAGE_SOURCE_LABEL_KEYS } from './ImageAgentCard.js'
import { useCardPlacement } from './use-card-placement.js'

export interface ImageSheetCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  viewport: { width: number; height: number }
  bottomInset: number
  /** 全量节点：来源图反查用（与输入卡候选池同一份）。 */
  allNodes: readonly StudioCanvasNode[]
  onRetry?(id: string): void
  /** 定位到来源节点（选中 + 带进视野 + 打开它的卡片）。 */
  onOpenSource?(id: string): void
  onToast?(message: string): void
  onClose(): void
}

/** 四视图报价参数：固定价（`image2character` 空 input），不吃尺寸也不吃提示词。 */
const SHEET_QUOTE_PARAMS = { kind: 'image', imageTool: 'character_sheet', prompt: '' } as const

export function ImageSheetCard(props: ImageSheetCardProps) {
  const { node, view, viewport, bottomInset, allNodes, onRetry, onOpenSource, onToast, onClose } = props
  const { t } = useStudioUi()
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: 460, viewportRatio: 0.92 })
  if (!placement.visible) return null

  const source = sheetSourceNodeOf(node, allNodes)
  const sourceLabel = t(IMAGE_SOURCE_LABEL_KEYS[imageSourceTagOf(node)])
  const canSend = onRetry !== undefined && node.isLoading !== true && isReplayable(node)

  const regenerate = (): void => {
    if (!canSend) return
    onRetry?.(node.id)
    onToast?.(t('vinSheetToast'))
    onClose()
  }

  return (
    <div
      ref={placement.rootRef}
      className={'csNodeInputCard csCardLite' + (placement.entered ? ' csNodeInputCardIn' : '')}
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
        <span className="csSrcChip">{sourceLabel}</span>
        <span className="csCardHeadOp">{t('vinSheetOp')}</span>
        <span className="csCardHeadDot">·</span>
        <span className="csCardHeadMeta">{formatCardTime(node.createdAt)}</span>
      </div>
      {source !== null ? (
        <button
          type="button"
          className="csCardRefRow"
          title={t('vinSheetLocateTitle')}
          onClick={() => { onOpenSource?.(source.id) }}
        >
          <span className="csCardRefThumb">
            {source.url !== undefined ? <img src={source.url} alt="" /> : null}
          </span>
          <span className="csCardRefInfo">
            <span className="csCardRefLabel">{t('vinSheetSourceLabel')}</span>
            <span className="csCardRefName">{source.title ?? source.filename ?? t('kindImage')}</span>
            <span className="csCardRefMeta">{nodeSizeTextOf(source)} · {formatCardTime(source.createdAt)}</span>
          </span>
          <span className="csCardRefLink">{t('vinSheetView')}</span>
        </button>
      ) : (
        <div className="csCardRefRow csCardRefRowStatic">
          <span className="csCardRefInfo">
            <span className="csCardRefLabel">{t('vinSheetSourceLabel')}</span>
            <span className="csCardRefName">{t('vinSheetSourceMissing')}</span>
          </span>
        </div>
      )}
      <div className="csCardDesc">{t('vinSheetDesc')}</div>
      <div className="csInputCardFoot">
        <div className="csInputCardFootLeft">
          <span className="csCardFootNote">{t('vinSheetFoot')}</span>
        </div>
        <div className="csInputCardFootRight">
          <CreditChip params={SHEET_QUOTE_PARAMS} hint={t('vinSheetQuoteHint')} />
          <button
            type="button"
            className="csInputSend csInputSendWide"
            disabled={!canSend}
            onClick={regenerate}
          >
            <span>{node.isLoading === true ? t('vinSheetBusy') : t('vinSheetRegenerate')}</span>
            <span className="csInputSendArrow">↑</span>
          </button>
        </div>
      </div>
    </div>
  )
}
