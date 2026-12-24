import { forwardRef } from 'react'
import type { StudioCanvasNode } from '../../contracts/canvas.js'
import { canDownloadNode, isStoryboardReviewCard, retryActionFor } from '../../canvas-actions.js'
import { CLIPBOARD_LABEL_KEYS, clipboardPlanOf } from '../../clipboard-copy.js'
import { RETRY_ACTION_KEYS, isRetryAction } from '../../failure-action.js'
import { promptFieldsOf } from '../../node-params.js'
import { useStudioUi } from '../studio-locale.js'

/** 右键菜单入口开关：只隐藏入口，处理函数与 props 接线全部保留（同 CanvasToolbar.TOOLBAR_VISIBILITY 模式）。 */
const MENU_VISIBILITY = {
  /** 锁定 / 解锁（图层面板提供同名操作）。 */
  lock: false,
  /** 显示 / 隐藏（图层面板提供同名操作）。 */
  visibility: false,
  /** 置顶 / 置底 / 上移一层 / 下移一层（层级调整走图层面板）。 */
  zOrder: false,
} as const

/** Props for the node context menu. */
export interface CanvasContextMenuProps {
  node: StudioCanvasNode
  x: number
  y: number
  onClose(): void
  onRename(id: string): void
  /**
   * 画布内的「复制」＝就地克隆节点（Ctrl+C 同一动作，走 pasteNodes）。
   *
   * ⚠️ 与 `onCopyToClipboard`（写**系统**剪贴板，粘到微信/文档）是两件事，
   * 不要合并 —— 合并后必有一天用户想「复制一份继续改」时发现微信里多了张图。
   */
  onCopy(id: string): void
  /** CV-198：把节点内容写进**系统**剪贴板（图片节点送 PNG，文字节点送正文）。 */
  onCopyToClipboard(id: string): void
  onDelete(id: string): void
  onReorder(id: string, direction: 'front' | 'back' | 'forward' | 'backward'): void
  onToggleLock(id: string): void
  onToggleVisibility(id: string): void
  onRetry(id: string): void
  /** 打开画布就地提示词浮层（与工具条「改提示词」同一个面板；CV-272 前开的是详情抽屉）。 */
  onEditPrompt(id: string): void
  onCancel(id: string): void
  onUngroup(id: string): void
  /**
   * CV-177：「整理托盘」——把托盘里的关键帧按阅读顺序重排成网格并让托盘重新
   * 贴合。也是被单独拖出托盘的成员**收回**的唯一入口。
   */
  onTidyGroup(id: string): void
  /** 把该节点作为 @ref 引用标记插入对话输入框光标处（失败回退复制）。 */
  onReferenceToChat(id: string): void
  /** REQ-004 / R-P2-01：多选集合（右键目标在其中且 >1 时出批量项）。 */
  selectedIdsForMenu?: readonly string[]
  /** 批量「引用到对话」：逐个插 chip / @ref token。 */
  onReferenceSelectedToChat?(ids: readonly string[]): void
  /** REQ-001 F1：把节点加入全局资产库（打开入库表单；媒体由 Host 按锚点拷入）。 */
  onAddToLibrary(id: string): void
  /** CV-020：把节点的图片/视频产物另存到本地（仅 image/video 且带 url）。 */
  onDownload(id: string): void
  /** CV-044 扩展：打开详情 / 编辑面板（媒体类节点双击已改为预览，详情查看走此入口）。 */
  onOpenDetail(id: string): void
  /** CV-108：作废 / 恢复视频片段——失效片段不参与默认合成（恢复时接管者自动作废）。 */
  onToggleRetire(id: string): void
  /**
   * 2026-09-22：拆分参考视频 —— 抽帧 + 风格归纳，派生出「一组帧图 + 一张归纳便签」。
   * 与原视频**并存**（不替代、不删除）：它是画布上的正式节点，拆分只是派生动作。
   */
  onSplitVideo(id: string): void
}

/**
 * The node context menu: edit/order/state actions plus generation actions.
 * Positioned at the cursor; closes on any action or when a press lands
 * outside the menu (CV-037). The forwarded ref points at the menu root so the
 * owner can tell inside from outside presses.
 */
export const CanvasContextMenu = forwardRef<HTMLDivElement, CanvasContextMenuProps>(function CanvasContextMenu(props, ref) {
  const { node, x, y, onClose, onRename, onCopy, onCopyToClipboard, onDelete, onReorder, onToggleLock, onToggleVisibility, onRetry, onEditPrompt, onCancel, onUngroup, onTidyGroup, onReferenceToChat, onAddToLibrary, onDownload, onOpenDetail, onToggleRetire, onSplitVideo, selectedIdsForMenu, onReferenceSelectedToChat } = props
  const { t } = useStudioUi()
  // CV-108：失效 = 被新版取代 或 手动作废。
  const retired = node.supersededBy !== undefined || node.retired === true
  const isShot = node.kind === 'video' && node.toolName !== 'compose'
  // REQ-041 §9.5：分镜卡上没有「改提示词 / 重试」——它改的是 spec 段，不是生成参数。
  const storyboardCard = isStoryboardReviewCard(node)
  // CV-505：重试入口的判据与文案同源（canvas-actions 判、failure-action 给词）——
  // 余额不足 / 缺配置 / 终态不给「重试」，`CS-GEN-212` 的文案自带「会计费」。
  const retryAction = retryActionFor(node)
  // CV-159：参考图片也可作废 / 恢复（样张重出后旧图退出参考池）。
  const isRefImage = node.kind === 'image' && node.isReference === true
  // 2026-12-24（D9）：音频也可作废 / 恢复 —— 给存量同镜重复配音一个用户可控的清理口。
  const isAudio = node.kind === 'audio'
  // CV-198：能不能复制到**系统**剪贴板由计划决定 —— 视频 / 音频 / 托盘没有可送
  // 剪贴板的载荷，菜单项**不出现**（而不是「点了报错」）。文案也取自计划，
  // 免得菜单与 toast 两边各写一份措辞。
  const clipboardPlan = clipboardPlanOf(node)

  const item = (label: string, action: (() => void) | null, danger = false): React.ReactNode => (
    <button
      key={label}
      type="button"
      className={`csMenuAction${danger ? ' csMenuActionDanger' : ''}`}
      disabled={action === null}
      onClick={() => {
        onClose()
        if (action !== null) action()
      }}
    >
      {label}
    </button>
  )

  return (
    <div ref={ref} className="csContextMenu" style={{ left: x, top: y }} onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}>
      {item(t('contextRename'), () => { onRename(node.id) })}
      {item(t('contextCopy'), () => { onCopy(node.id) })}
      {/* CV-198：紧挨着就地克隆的「复制」——标签自带「到剪贴板」说清区别。
          视频 / 音频走「下载资产」（剪贴板塞 mp4 不可预测），所以这里没有它们。 */}
      {clipboardPlan !== null && item(t(CLIPBOARD_LABEL_KEYS[clipboardPlan.payload]), () => { onCopyToClipboard(node.id) })}
      {item(t('contextDetails'), () => { onOpenDetail(node.id) })}
      {(() => {
        // REQ-004 / R-P2-01：右键目标在多选集合里且选中 >1 → 批量引用全部选中。
        const multi = selectedIdsForMenu !== undefined
          && onReferenceSelectedToChat !== undefined
          && selectedIdsForMenu.length > 1
          && selectedIdsForMenu.includes(node.id)
        return multi
          ? item(t('contextReferenceSelected', { count: selectedIdsForMenu.length }), () => { onReferenceSelectedToChat(selectedIdsForMenu) })
          : item(t('contextReference'), () => { onReferenceToChat(node.id) })
      })()}
      {/* REQ-001 F1：加入全局资产库（文本/便签等无 url 节点也可入——Host 允许纯元数据条目）。 */}
      {/* B-3：视频不入库——入口直接不出现（服务端 collectNodeMediaSources 同口径兜底）。 */}
      {node.kind !== 'video' && item(t('contextAddLibrary'), () => { onAddToLibrary(node.id) })}
      {canDownloadNode(node) && item(t('contextDownload'), () => { onDownload(node.id) })}
      {MENU_VISIBILITY.lock && item(node.locked ? t('contextUnlock') : t('contextLock'), () => { onToggleLock(node.id) })}
      {MENU_VISIBILITY.visibility && item(node.visible === false ? t('contextShow') : t('contextHide'), () => { onToggleVisibility(node.id) })}
      {MENU_VISIBILITY.zOrder && item(t('contextBringFront'), () => { onReorder(node.id, 'front') })}
      {MENU_VISIBILITY.zOrder && item(t('contextSendBack'), () => { onReorder(node.id, 'back') })}
      {MENU_VISIBILITY.zOrder && item(t('contextForward'), () => { onReorder(node.id, 'forward') })}
      {MENU_VISIBILITY.zOrder && item(t('contextBackward'), () => { onReorder(node.id, 'backward') })}
      {/* CV-177：托盘的专属命令。「整理」放在「解组」前面 —— 前者是常用动作
          （抹平手工摆放），后者是拆容器，破坏性更强的一律靠后。 */}
      {node.kind === 'group' && item(t('contextTidyGroup'), () => { onTidyGroup(node.id) })}
      {node.kind === 'group' && item(t('ungroup'), () => { onUngroup(node.id) })}
      {node.isLoading && item(t('contextCancel'), () => { onCancel(node.id) })}
      {/* 2026-09-22：拆分参考视频（抽帧 + 风格归纳）。**只对上传的视频开放** ——
          抽帧的产物是 `role=style` 参考图 + 风格归纳便签，服务的是 Look 采集；
          生成产物的用途不是「参考」，列出来只会误导。判据用 toolName（而不是
          origin）与布局的「上传素材按来源分栏」同源，两处不会漂移。 */}
      {node.kind === 'video' && node.toolName === 'upload_video' && !node.isLoading
        && item(t('contextSplitVideo'), () => { onSplitVideo(node.id) })}
      {(isShot || isRefImage || isAudio) && item(
        retired
          ? (isRefImage ? t('contextRestoreReference') : t('contextRestoreUsage'))
          : (isRefImage ? t('contextRetireReference') : t('contextRetireUsage')),
        () => { onToggleRetire(node.id) },
      )}
      {/* 判据与就近工具条同源（CV-505 起是 `retryActionFor`）：既问**能不能重放**
          （音频 / 四视图 / 抽帧那 8 个节点从前都显示这个入口，点下去落进图片分支），
          也问**该不该让用户点**（余额不足 / 缺配置 / 终态不给重试）。 */}
      {!storyboardCard && isRetryAction(retryAction) && item(t(RETRY_ACTION_KEYS[retryAction].menu), () => { onRetry(node.id) })}
      {!storyboardCard && promptFieldsOf(node).length > 0 && !node.isLoading && item(t('contextEditPrompt'), () => { onEditPrompt(node.id) })}
      {item(t('delete'), () => { onDelete(node.id) }, true)}
    </div>
  )
})