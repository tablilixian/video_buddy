import { useLayoutEffect, useRef, useState } from 'react'
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import type { CanvasBox } from '../../canvas-view.js'
import { nodeActionAnchor } from '../../canvas-view.js'
import { isSegmentReviewMedia, nodeActionSlots } from '../../node-action-slots.js'
import { retryActionFor } from '../../canvas-actions.js'
import { RETRY_ACTION_KEYS, isRetryAction } from '../../failure-action.js'
import { useStudioUi } from '../studio-locale.js'

/** Props for the node action bar (the small toolbar floating next to the node). */
export interface NodeActionBarProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  /** 画布可视区尺寸（屏幕 px）—— 横向夹取要用它，不是 window 尺寸。 */
  viewport: { width: number; height: number }
  /** 同参数重新生成（判据在 canvas-actions.retryActionFor，这里不另写一套）。 */
  onRetry?(id: string): void
  /**
   * 打开就地提示词编辑浮层（REQ-003 Step 2 起：浮层由 CanvasSurface 内部接线，
   * 不再开详情抽屉 —— 抽屉仍是双击「查看详情」的入口）。
   */
  onEditPrompt?(node: StudioCanvasNode): void
  /** 把该节点作为引用标记插入右侧聊天输入框。 */
  onReferenceToChat?(node: StudioCanvasNode): void
  /** image 预览（CV-283）：CV-044 大图预览通道（同输入框卡 onOpenPreview）。 */
  onOpenPreview?(node: StudioCanvasNode): void
  /** REQ-031 F4：video 节点「预览」—— CV-044 播放浮层通道。 */
  onOpenPlayback?(node: StudioCanvasNode): void
  /**
   * CV-500：重开**网页预览**（活 HTML 弹层，可拖帧/播放）。
   *
   * 只在真有可重开的记录时由父层传入 —— 没有记录就没有按钮，
   * 而不是摆一个点了没反应的入口。
   */
  onOpenWebPreview?(): void
  /**
   * B3-2：这次重开指向的镜号（标题里的「分镜 N」）。
   *
   * 有值 = 按镜重开（第 3 镜的卡只开第 3 镜的网页）；无值 = 回退「最近一次」，
   * 供角色图 / 场景图这类没有镜号的节点用。只影响按钮文案，判据在父层。
   */
  webPreviewShotNo?: number
  /** image「添加到资产库」（CV-283）：LibImportDialog 通路（同右键菜单 onAddToLibrary）。 */
  onAddToLibrary?(id: string): void
  /** REQ-031 F4：「下载资产」—— 与右键菜单同一 Host 通路（按 id）。 */
  onDownload?(id: string): void
  /**
   * REQ-041：该卡命中清单的**段产物** URL（仅 text 分镜卡）。
   *
   * 段不是节点产物（`node.kind` 恒 text、`node.url` 恒空，URL 由清单按
   * `segmentRef` 派生），所以「预览 / 下载」两条判据必须单独认它 —— 只按
   * kind/url 判会让分镜卡落回 text 分支，而它的 `isReplayable` 为 false、
   * `promptFieldsOf` 为空，真机上于是只剩「引用到对话」一个按钮。
   */
  segmentVideoUrl?: string
  /**
   * 锚点盒（画布空间坐标）—— 缺省用节点自身的盒。
   *
   * 2026-11-25 拍板：一行一镜里「预览 / 下载 / 引用到对话」属于中间那张**片段卡**，
   * 而片段是虚拟格（不是节点），没有自己的工具条实例。所以工具条仍由「选中的
   * 分镜卡」驱动，但锚点换成这一格的投影盒 —— 按钮就落在视频卡上，而不是左边
   * 的文本卡下方。
   */
  anchorBox?: CanvasBox
}

/**
 * 就近操作条 —— 贴在**选中节点旁边**的小工具条，高频动作零视线跳转。
 *
 * ## 为什么渲染在 `.csCanvasLayer` 之外
 *
 * 画布层带 `transform: translate() scale()`，画在里面的东西会跟着缩放变形：比例
 * 0.3 时按钮文字糊成一团，2.0 时又比节点还大。工具条因此与 minimap 一样渲染在
 * 画布层的**兄弟层**，用 `nodeActionAnchor` 算出的屏幕坐标定位 —— 自身量取的是
 * 布局尺寸，视觉上再用独立 `scale` 属性缩放 = `visualScale`（z × chrome 比例
 * 补偿 k，见 canvas-view.chromeScaleOf：演示 --chrome-scale 在其节点恒 620 下
 * 等价于 z，自然像素节点下必须乘 k 才与节点保持演示比值）。
 *
 * ## 只有两个前提，其余交给判据
 *
 * 「出现条件」（单选 + 非手势中）由调用方 `CanvasSurface` 决定；「显示哪些按钮」
 * 由 `node-params` 的 `isReplayable` / `promptFieldsOf` 决定。本组件不自造判据 ——
 * 从前的重试按钮就是因为在详情面板里另写了一套「有 toolName + 有 generationPrompt」
 * 的判据，才会在音频 / 四视图 / 抽帧节点上出现却打不通。
 *
 * **一个动作都不给时整条退场**（托盘、无提示词的纯媒体节点、没传回调的调用方）：
 * 空药丸比没有工具条更糟 —— 它会占着节点上方那块地方，还让人以为点得动。
 */
export function NodeActionBar(props: NodeActionBarProps) {
  const { node, view, viewport, onRetry, onEditPrompt, onReferenceToChat, onOpenPreview, onOpenPlayback, onAddToLibrary, onDownload, onOpenWebPreview, webPreviewShotNo, segmentVideoUrl, anchorBox } = props
  const { t } = useStudioUi()
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  // F4（REQ-031 Step 5）+ CV-283 + REQ-032 F5：image/video/audio 工具条 = 演示同款
  // **引用到对话 / （仅 image）添加到资产库 / 预览 / 下载** —— 重试 / 改提示词不在这
  // 三类占位（改提示词 = 单击节点开输入框卡，重试走右键菜单与卡内「发送」）；
  // 其余 kind（text/分组等）无演示覆盖，保持既有「重试 / 改提示词 / 引用」。
  // REQ-041：带段产物的 text 分镜卡按**媒体卡三项**处理（判据见 node-action-slots）。
  const isImage = node.kind === 'image'
  const isAudio = node.kind === 'audio'
  const hasSegment = isSegmentReviewMedia(node, segmentVideoUrl)
  // 判据全部收口在 node-action-slots（纯函数，可行为断言）：这里只报「宿主接没接」。
  const slots = nodeActionSlots(node, segmentVideoUrl, {
    retry: onRetry !== undefined,
    edit: onEditPrompt !== undefined,
    reference: onReferenceToChat !== undefined,
    library: onAddToLibrary !== undefined,
    previewImage: onOpenPreview !== undefined,
    playback: onOpenPlayback !== undefined,
    download: onDownload !== undefined,
  })
  const hasActions = slots.length > 0
  // CV-505：按钮的判据与文案同源 —— 槽位由 node-action-slots 判（内部走
  // retryActionFor），文案由 failure-action 给（`CS-GEN-212` 带「会计费」）。
  const retryAction = retryActionFor(node)
  const retryKeys = isRetryAction(retryAction) ? RETRY_ACTION_KEYS[retryAction] : null

  // 自身尺寸无从预知（按钮数目随节点类型变），先量再放。用 layout effect 而不是
  // effect：量完立刻同步重渲染，用户看不到「摆错位置的一帧」。
  useLayoutEffect(() => {
    const el = ref.current
    if (el === null) return
    const next = { width: el.offsetWidth, height: el.offsetHeight }
    setSize(prev => (prev.width === next.width && prev.height === next.height ? prev : next))
  })

  const anchor = nodeActionAnchor(anchorBox ?? node, view, viewport, size)
  // ① 没有动作 ② 节点整个移出视野 —— 工具条随之退场。它的动作全是针对那个节点的，
  // 钉在屏幕边缘只会变成「不知道在操作谁」的悬空按钮。
  if (!hasActions || !anchor.visible) return null

  return (
    <div
      ref={ref}
      className="csNodeActionBar"
      // anchor.x 是**定位点**（被横向夹过的节点中心）：translate -50% 水平居中、
      // scale = anchor.visualScale（z×k×视口适配，与 y/半宽夹取同源）——
      // 两者都是独立属性，互不覆盖。
      style={{ left: anchor.x, top: anchor.y, scale: `${anchor.visualScale}` }}
      // 画布表面在「**单击**空白」时清选（CV-286：pointerup + ≤5px 位移判定，
      // 见 CanvasSurface）：不拦冒泡的话，按工具条就成了容器的 pan 手势 ——
      // 松手没位移 = 一次空白单击 → 清选、工具条随之卸载，click 落在空气上，
      // 按钮看起来完全失灵。拦截按下就能把工具条排除在画布手势之外。
      onPointerDown={event => { event.stopPropagation() }}
      // 双击不外传：外层双击语义（CV-286 起 = 无操作）不该由工具条触发任何镜头动作。
      onDoubleClick={event => { event.stopPropagation() }}
      // 右键不外传：外层的空白菜单（新建节点 / 粘贴 / 适配）与这里的语境无关。
      onContextMenu={event => { event.stopPropagation() }}
    >
      {slots.includes('retry') && retryKeys !== null && (
        <button
          type="button"
          className="csNodeActionBarBtn"
          title={t(retryKeys.title)}
          onClick={() => { onRetry?.(node.id) }}
        >
          {t(retryKeys.bar)}
        </button>
      )}
      {slots.includes('edit') && (
        <button
          type="button"
          className="csNodeActionBarBtn"
          title={t('nodeActionEditPromptTitle')}
          onClick={() => { onEditPrompt?.(node) }}
        >
          {t('nodeActionEditPrompt')}
        </button>
      )}
      {slots.includes('reference') && (
        <button
          type="button"
          className="csNodeActionBarBtn"
          title={t('nodeActionQuoteTitle')}
          onClick={() => { onReferenceToChat?.(node) }}
        >
          {t('nodeActionQuote')}
        </button>
      )}
      {slots.includes('library') && (
        <button
          type="button"
          className="csNodeActionBarBtn"
          title={isAudio ? t('nodeActionLibraryAudioTitle') : t('nodeActionLibraryVisualTitle')}
          onClick={() => { onAddToLibrary?.(node.id) }}
        >
          {t('nodeActionLibrary')}
        </button>
      )}
      {slots.includes('preview') && (
        <button
          type="button"
          className="csNodeActionBarBtn"
          title={isImage ? t('nodeActionPreviewImageTitle') : hasSegment ? t('nodeActionPreviewSegmentTitle') : t('nodeActionPreviewOverlayTitle')}
          onClick={() => { if (isImage) onOpenPreview?.(node); else onOpenPlayback?.(node) }}
        >
          {t('nodeActionPreview')}
        </button>
      )}
      {onOpenWebPreview !== undefined && (
        <button
          type="button"
          className="csNodeActionBarBtn"
          title={webPreviewShotNo === undefined
            ? t('nodeActionWebPreviewTitle')
            : t('nodeActionWebPreviewShotTitle', { shot: webPreviewShotNo })}
          onClick={() => { onOpenWebPreview() }}
        >
          {t('nodeActionWebPreview')}
        </button>
      )}
      {slots.includes('download') && (
        <button
          type="button"
          className="csNodeActionBarBtn"
          title={t('nodeActionDownloadTitle')}
          onClick={() => { onDownload?.(node.id) }}
        >
          {t('nodeActionDownload')}
        </button>
      )}
    </div>
  )
}
