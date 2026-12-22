/**
 * 项目行的 kebab 菜单（DD-08 / R2 起；2026-12-22 按需求改为项目管理菜单）。
 *
 * ## 动作
 *
 * 分组管理暂时下线（入口隐藏，分组数据与底层接口保留），菜单只留项目自身的管理：
 *   1. 打开所在文件夹 —— 走上游 open-in-app 宿主路由；没有本地目录 / 当前环境不支持
 *      时置灰，悬停提示原因；
 *   2. 重命名 —— 关闭菜单后由 ProjectList 把行切成内联输入框（只改显示名，不动目录）；
 *   3. 删除 —— 二次确认后删除项目（沿用既有 confirm 闸门）。
 *
 * ## 关闭语义
 *
 * 复用 CV-167 的结论：window 上挂 **pointerdown** 而不是 mousedown。画布表面在
 * pointerdown 上 `preventDefault()`，按规范会抑制随后的兼容性 mousedown ——
 * 挂 mousedown 的关闭监听永远等不到事件（右键菜单点空白关不掉的根因）。
 *
 * ## 为什么 portal 到 document.body（2026-10-11）
 *
 * 菜单是 position: fixed + 视口坐标，但**渲染在左栏子树里**（ProjectList 末尾）。
 * 真机实测：菜单超出左栏的部分被中栏（故事板画布）盖住 —— fixed 元素逃得出行内
 * overflow 裁剪，逃不出「某个祖先建立了层叠上下文/包含块」的子树：一旦宿主壳层
 * （或未来任何一侧布局改动）给左栏链路加了 transform / contain / will-change 之
 * 类的属性，fixed 的包含块就变成那个祖先，菜单随之被困在该子树的绘制顺序里，
 * z-index 再大也压不过中栏。浮层的标准解是 portal 到 body —— 直接在根层叠上下文
 * 参与排序，不依赖任何祖先链的假设。样式经 installStudioStyles 全局注入，portal
 * 不影响 .csContextMenu 命中。
 */
import { askConfirm } from './confirm.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReactElement } from 'react'
import type { StudioProject } from '../contracts/project.js'
import { useStudioUi } from './studio-locale.js'
import type { FolderOpenFailure } from './open-project-folder.js'

/** 菜单与触发按钮之间的间距（px）。 */
const MENU_GAP = 4
/** 视口边缘留白（px）—— 贴边会被读成「菜单被裁了一半」。 */
const VIEWPORT_PAD = 8
/** 首次渲染的高度估算：真实高度在 paint 前实测修正（这一步只为避免首帧闪跳）。 */
const MENU_HEIGHT_GUESS = 160

export interface ProjectRowMenuProps {
  project: StudioProject
  /** 触发按钮的实测视口坐标（由调用方在打开时量好）。 */
  anchor: { left: number; top: number; bottom: number }
  /** 有创建/改名等写操作在飞时，菜单项禁用（避免并发写同一份 registry）。 */
  creating: boolean
  /** 「打开所在文件夹」不可用原因；null = 可用。 */
  folderUnavailable: FolderOpenFailure | null
  onClose(): void
  onOpenFolder(project: StudioProject): void
  onRename(project: StudioProject): void
  onDelete(projectId: string): void
}

export function ProjectRowMenu(props: ProjectRowMenuProps): ReactElement {
  const { project, anchor, creating, folderUnavailable, onClose, onOpenFolder, onRename, onDelete } = props
  const { t } = useStudioUi()
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>(() => ({
    left: anchor.left,
    top: anchor.bottom + MENU_GAP,
  }))

  // paint 前把菜单夹进视口：下方放不下就翻到按钮上方，右侧放不下就左移。
  // 用实测高度而不是估算值 —— 菜单项数量变化后估错了翻页位置就是错的。
  useLayoutEffect(() => {
    const element = menuRef.current
    if (element === null) return
    const rect = element.getBoundingClientRect()
    const height = rect.height === 0 ? MENU_HEIGHT_GUESS : rect.height
    const below = anchor.bottom + MENU_GAP
    const top = below + height <= window.innerHeight - VIEWPORT_PAD
      ? below
      : Math.max(VIEWPORT_PAD, anchor.top - height - MENU_GAP)
    const left = Math.min(anchor.left, Math.max(VIEWPORT_PAD, window.innerWidth - rect.width - VIEWPORT_PAD))
    setPos({ left, top })
  }, [anchor.left, anchor.top, anchor.bottom])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (menuRef.current !== null && event.target instanceof Node && menuRef.current.contains(event.target)) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  // 置灰项的悬停提示：disabled 的 <button> 在部分平台不派发悬停事件，title 挂在
  // 外层包装上才能稳定出提示。
  const folderHint = folderUnavailable === 'no-local-dir'
    ? t('projectFolderMissing')
    : folderUnavailable === 'no-file-manager'
      ? t('projectFolderUnsupported')
      : undefined

  const folderItem = (
    <button
      type="button"
      className="csMenuAction"
      disabled={folderUnavailable !== null}
      onClick={() => { onClose(); onOpenFolder(project) }}
    >
      <span>{t('projectOpenFolder')}</span>
    </button>
  )

  return createPortal(
    <div
      ref={menuRef}
      className="csContextMenu"
      role="group"
      aria-label={t('projectMenuAria', { name: project.name })}
      style={{ left: pos.left, top: pos.top }}
    >
      {folderHint === undefined
        ? folderItem
        : <span className="csMenuActionWrap" title={folderHint}>{folderItem}</span>}
      <button
        type="button"
        className="csMenuAction"
        disabled={creating}
        onClick={() => { onClose(); onRename(project) }}
      >
        <span>{t('projectRename')}</span>
      </button>
      <button
        type="button"
        className="csMenuAction csMenuActionDanger"
        disabled={creating}
        onClick={() => {
          onClose()
          void askConfirm({
            title: t('projectDeleteConfirmTitle'),
            body: t('projectDeleteConfirmBody', { name: project.name }),
            confirmLabel: t('projectDeleteConfirmButton'),
          }).then((confirmed) => { if (confirmed) onDelete(project.id) })
        }}
      >
        <span>{t('projectDeleteConfirmButton')}</span>
      </button>
    </div>,
    document.body,
  )
}
