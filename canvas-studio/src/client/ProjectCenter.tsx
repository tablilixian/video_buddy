/**
 * 2026-12-21 首页改版 · 「全部项目」全屏页。
 *
 * 左栏「最近项目」只显示最近几条 + 「查看全部项目 →」；点它打开本页，把既有
 * `ProjectList`（分组 / 折叠 / 重命名 / 删除 / 移动到分组 / kebab 菜单 / 详情浮框）
 * 原样搬进一个全屏覆盖层 —— 复用同一套真实动作，不另造第二套项目管理界面。
 *
 * 关闭：Esc（capture 阶段）、点遮罩、右上角关闭键。项目打开后由调用方先关本页
 * （onOpen 回调里会 close），不挡在画布前面。
 */
import { useEffect } from 'react'
import type { ReactElement } from 'react'
import { ProjectList, type ProjectListProps } from './ProjectList.js'
import { useModalFocusTrap } from './modal-focus.js'
import { useStudioUi } from './studio-locale.js'

export interface ProjectCenterProps extends ProjectListProps {
  onClose(): void
}

export function ProjectCenter(props: ProjectCenterProps): ReactElement {
  const { onClose, ...listProps } = props
  const { t } = useStudioUi()
  useModalFocusTrap()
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
  return (
    <div
      className="csProjectCenterOverlay"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="csProjectCenter" role="dialog" aria-modal="true" aria-label={t('projectCenterTitle')}>
        <header className="csProjectCenterHead">
          <div className="csProjectCenterTitles">
            <h2 className="csProjectCenterTitle">{t('projectCenterTitle')}</h2>
            <p className="csProjectCenterSub">{t('projectCenterSub')}</p>
          </div>
          <button
            type="button"
            className="csProjectCenterClose"
            aria-label={t('commonClose')}
            title={t('commonClose')}
            onClick={onClose}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
              <path d="m4 4 8 8M12 4l-8 8" />
            </svg>
          </button>
        </header>
        <div className="csProjectCenterBody">
          <ProjectList {...listProps} />
        </div>
      </div>
    </div>
  )
}
