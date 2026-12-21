/**
 * 2026-12-21 首页改版 · 推荐案例预览弹窗。
 *
 * 挂载即加载媒体、卸载即释放：父组件只在「有选中案例」时渲染本组件，关闭即
 * unmount（动图 `<img>` / 可选 `<video>` 一并销毁，不留在后台解码）。当前官方
 * 示例素材是演示 GIF（无成片 MP4），故媒体位渲染 `<img>`；若条目提供 `video` 字段
 * 则挂 `<video controls autoPlay muted loop playsInline>`（预留真实成片位）。
 *
 * 关闭路径：Esc（capture 阶段，先于画布 Esc）、点遮罩、右上角关闭键。
 * 两个动作都是真实入口：
 * - 「用同款技能」→ onUseSkill(skillName)：按注册名激活真实技能（插技能 chip / 装载）；
 * - 「以此为参考创作」→ onUseReference(prompt)：把参考提示词填进输入框并聚焦。
 */
import { useEffect, useRef } from 'react'
import type { ReactElement } from 'react'
import type { LobbyCase } from '../lobby-showcase.js'
import { useModalFocusTrap } from './modal-focus.js'
import { useStudioUi } from './studio-locale.js'

export interface CasePreviewModalProps {
  item: LobbyCase
  /** 可选真实成片地址（当前官方示例只有 GIF 演示，缺省走动图）。 */
  video?: string
  isEn: boolean
  onClose(): void
  onUseSkill(skillName: string): void
  onUseReference(prompt: string): void
}

export function CasePreviewModal(props: CasePreviewModalProps): ReactElement {
  const { item, video, isEn, onClose, onUseSkill, onUseReference } = props
  const { t } = useStudioUi()
  useModalFocusTrap()
  const closeRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    closeRef.current?.focus()
  }, [])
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
  const title = isEn ? item.titleEn : item.titleZh
  const style = isEn ? item.styleEn : item.styleZh
  const prompt = isEn ? item.promptEn : item.promptZh
  return (
    <div
      className="csCaseOverlay"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="csCaseModal" role="dialog" aria-modal="true" aria-label={t('casePreviewAria')}>
        <div className="csCaseStage">
          {video !== undefined
            ? <video className="csCaseMedia" src={video} autoPlay muted loop playsInline controls />
            : (
              <img
                className="csCaseMedia"
                src={`/canvas-studio/style-demos/${item.demo}`}
                alt={title}
                draggable={false}
              />
            )}
          <button
            ref={closeRef}
            type="button"
            className="csCaseClose"
            aria-label={t('caseClose')}
            title={t('caseClose')}
            onClick={onClose}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
              <path d="m4 4 8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
        <div className="csCaseInfo">
          <div className="csCaseInfoText">
            <h3 className="csCaseInfoTitle">{title}</h3>
            <p className="csCaseInfoMeta">{item.modelLabel} · {style} · {t('caseBadgeOfficial')}</p>
          </div>
          <div className="csCaseInfoActions">
            <button type="button" className="csCaseBtnGhost" onClick={() => { onUseSkill(item.skillName) }}>
              {t('caseUseSkill')}
            </button>
            <button type="button" className="csCaseBtnPrimary" onClick={() => { onUseReference(prompt) }}>
              {t('caseUseReference')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
