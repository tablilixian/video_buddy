/**
 * 图片编辑卡（有提示词的生成图）的头部与提示词区附件（2026-12-23 改版原型定稿）。
 *
 * 拆成独立文件的原因：`NodeInputCard.tsx` 已接近 2,400 行闸线，新增的头部 /
 * 「已修改」提示 / 最终提示词预览只属于图片编辑卡，不该继续往大文件里塞。
 * 文案全部走 `useStudioUi()` 字典（zh/en 双语一致）。
 */
import { useState } from 'react'
import type { StudioCanvasNode } from '../../contracts/canvas.js'
import { formatCardTime, imageSourceTagOf, nodeSizeTextOf } from '../../image-card-mode.js'
import { composeImagePrompt } from '../../prompt-injection.js'
import { useStudioUi } from '../studio-locale.js'
import { operationLabelTextOf } from './labels.js'
import { IMAGE_SOURCE_LABEL_KEYS } from './ImageAgentCard.js'

export interface ImageEditHeaderProps {
  node: StudioCanvasNode
  refCount: number
  modified: boolean
}

/** 编辑卡头部：来源 chip + 操作名 + 元信息（参考张数 / 尺寸 / 时间）+ 已修改胶囊。 */
export function ImageEditHeader({ node, refCount, modified }: ImageEditHeaderProps) {
  const { t } = useStudioUi()
  const sourceLabel = t(IMAGE_SOURCE_LABEL_KEYS[imageSourceTagOf(node)])
  const opLabel = node.operationType !== undefined
    ? operationLabelTextOf(node.operationType, t)
    : t('kindImage')
  const time = formatCardTime(node.createdAt)
  const meta = [
    refCount > 0 ? t('vinHeadRefs', { count: refCount }) : null,
    nodeSizeTextOf(node),
    time === '' ? null : time,
  ].filter((part): part is string => part !== null).join(' · ')
  return (
    <div className="csCardHead">
      <span className="csSrcChip">{sourceLabel}</span>
      <span className="csCardHeadOp">{opLabel}</span>
      <span className="csCardHeadDot">·</span>
      <span className="csCardHeadMeta">{meta}</span>
      {modified && <span className="csCardModPill">{t('vinModifiedPill')}</span>}
    </div>
  )
}

export interface ImageEditPromptFootProps {
  modified: boolean
  onRestore(): void
}

/** 提示词区下方一行：未修改显示按键提示；已修改显示提示 + 「恢复原设置」。 */
export function ImageEditPromptFoot({ modified, onRestore }: ImageEditPromptFootProps) {
  const { t } = useStudioUi()
  return (
    <div className="csCardPromptFoot">
      {modified
        ? (
          <div className="csCardPromptState">
            <span className="csCardDotWarn" />
            <span>{t('vinModifiedHint')}</span>
            <button type="button" className="csCardLink" onClick={onRestore}>{t('vinRestoreOriginal')}</button>
          </div>
        )
        : <span className="csCardPromptTip">{t('vinPromptTipImage')}</span>}
    </div>
  )
}

export interface ImageEditFinalRowProps {
  prompt: string
  cameraPrefix: string
  stylePrefix: string
  onMoreToAgent?(): void
}

/**
 * 最终提示词预览（与生成链同源 `composeImagePrompt`）+「更多处理交给 agent…」。
 * 只读展示，不改生成语义；折叠状态是卡内局部态。
 */
export function ImageEditFinalRow({ prompt, cameraPrefix, stylePrefix, onMoreToAgent }: ImageEditFinalRowProps) {
  const { t } = useStudioUi()
  const [showFinal, setShowFinal] = useState(false)
  const finalText = composeImagePrompt({ prompt, cameraPrefix, stylePrefix })
  return (
    <>
      <div className="csCardFinalRow">
        <button type="button" className="csCardLinkMuted" onClick={() => { setShowFinal(previous => !previous) }}>
          {showFinal ? t('vinHideFinal') : t('vinShowFinal')}
          {' '}<span className="csCardMuted">· {t('vinCharCount', { count: finalText.length })}</span>
        </button>
        {onMoreToAgent !== undefined && (
          <button type="button" className="csCardLinkMuted" onClick={onMoreToAgent}>{t('vinMoreToAgent')}</button>
        )}
      </div>
      {showFinal && (
        <div className="csCardFinalPreview">
          <div className="csCardFinalLine">
            <span className="csCardFinalKey">{t('vinFinalPromptLabel')}</span>
            <span className="csCardFinalVal">{finalText === '' ? t('vinFinalPromptEmpty') : finalText}</span>
          </div>
          <div className="csCardFinalFoot">
            <span>{t('vinFinalPromptChars', { count: finalText.length })}</span>
            <span>{t('vinFinalPromptExact')}</span>
          </div>
        </div>
      )}
    </>
  )
}
