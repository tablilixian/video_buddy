import { useEffect, useState } from 'react'
import { useStudioUi } from '../studio-locale.js'

/**
 * 网页作品（画布节点 kind='web'）全屏预览浮层。
 *
 * 与图片 / 视频浮层同一套 csModalBackdrop / csVideoModalCard 外壳，但内容是一个
 * **真实运行的 iframe**：
 * - 沙箱只开 `allow-scripts allow-forms allow-modals allow-popups allow-downloads`，
 *   **绝不给 `allow-same-origin`** —— 作品页与宿主不同源（opaque origin），拿不到
 *   Electron 渲染进程 / 画布 store / 本地文件；
 * - 资源放行由 Host 路由的 CSP 决定（`websiteContentSecurityPolicy`）；
 * - 卡片近全屏：宽度 `min(1360px, 100vw - 48px)`、高度按视口留白；iframe 铺满 stage。
 * - 三种关闭：× 按钮、点遮罩、Escape（捕获阶段，先于画布 Escape 清选中）。
 *
 * 标题栏右侧带「刷新」按钮：改 iframe 的 key 重挂（作品页在 opaque origin 下
 * 无法由父页面调用 contentWindow.location.reload()）。
 */
export interface WebPageModalProps {
  title: string
  url: string
  onClose(): void
}

export function WebPageModal(props: WebPageModalProps) {
  const { title, url, onClose } = props
  const { t } = useStudioUi()
  const [reloadKey, setReloadKey] = useState(0)
  // Escape 关闭（capture + stopPropagation：先于画布的 Escape 清选中执行）。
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
    <div className="csModalBackdrop csMediaPreviewBackdrop" role="presentation" onClick={onClose}>
      <div
        className="csModal csVideoModalCard csWebModalCard"
        role="dialog"
        aria-modal="true"
        aria-label={t('webPageAria', { title })}
        onClick={event => { event.stopPropagation() }}
      >
        <header className="csModalHeader">
          <div className="csModalHeaderText">
            <h2>{title}</h2>
            <p className="csModalHeaderMeta">
              <span>{url}</span>
            </p>
          </div>
          <button
            type="button"
            className="csWebModalReload"
            aria-label={t('webPageReload')}
            title={t('webPageReloadTitle')}
            onClick={() => { setReloadKey(key => key + 1) }}
          >
            ↻
          </button>
          <button type="button" className="csModalClose" aria-label={t('webPageClose')} onClick={onClose}>×</button>
        </header>
        <div className="csWebModalStage">
          <iframe
            key={reloadKey}
            className="csWebModalFrame"
            title={title}
            src={url}
            sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"
            allow="fullscreen; autoplay"
            referrerPolicy="no-referrer"
          />
        </div>
      </div>
    </div>
  )
}
