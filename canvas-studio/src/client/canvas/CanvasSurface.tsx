import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { centerViewOf, computeFitView, computeShotBoxes, computeShotLanes, computeShotSegmentSlots, fitsViewport, isAgentReviewNode, isShotCoverNode, MAX_VIEW_SCALE, MIN_VIEW_SCALE, revealOffsetOf, singleMemberGroupOf, type FitResult } from '../../canvas-view.js'
import { computeWaterfallLayout, SECTION_HEAD_H, thumbWidthFromViewport, type WaterfallStage } from '../../canvas-waterfall.js'
import { aspectTierOf, NODE_CHROME_HEIGHT, tierRatioOf } from '../../canvas-aspect.js'
import { buildEdgePath, sourceAnchor } from '../../canvas-geometry.js'
import { computeNudge } from '../../canvas-actions.js'
import { calculateSnap, clamp, contentBounds, screenToWorld } from './canvas-math.js'
import { createFrameCoalescer, mergeLatestPoint, type FrameCoalescer } from '../../canvas-gesture-raf.js'
import { viewportWorldRect } from '../../canvas-cull.js'
import { installCanvasPerfStyles } from '../styles-canvas-perf.js'
import { CanvasEdges } from './CanvasEdges.js'
import { CanvasNode, type ResizeCorner } from './CanvasNode.js'
import { SegmentCell } from './SegmentCell.js'
import { Minimap } from './Minimap.js'
import { NodeActionBar } from './NodeActionBar.js'
import { NodeInputCard } from './NodeInputCard.js'
import { ImageAgentCard } from './ImageAgentCard.js'
import { ImageSheetCard } from './ImageSheetCard.js'
import { AudioInputCard } from './AudioInputCard.js'
import { AudioCutCard } from './AudioCutCard.js'
import { AudioAgentCard } from './AudioAgentCard.js'
import { VideoAgentCard } from './VideoAgentCard.js'
import { VideoComposeCard } from './VideoComposeCard.js'
import { VideoCodeCard } from './VideoCodeCard.js'
import { VideoCodeClipCard } from './VideoCodeClipCard.js'
import { VideoCutCard } from './VideoCutCard.js'
import { imageCardModeOf } from '../../image-card-mode.js'
import { audioCardModeOf } from '../../audio-card-mode.js'
import { videoCardModeOf } from '../../video-card-mode.js'
import { VersionStackPopover } from './VersionStackPopover.js'
import { WaterfallStatusBar } from './WaterfallStatusBar.js'
import type { LibraryAsset } from '../../contracts/asset-library.js'
import type { ResolveRefItem } from '../../contracts/reference.js'
import { compareNodes } from '../project-store.js'
import { canvasSpotlight, type CanvasSpotlight, type CanvasSpotlightTier } from '../../canvas-lineage.js'
import { isDeprecatedNode } from '../../shot-versions.js'
import { useStudioUi } from '../studio-locale.js'
import type { ResolutionId } from '../../resolution-tiers.js'
import type { SegmentMediaByRef } from '../../contracts/segment-media.js'

/**
 * CV-286：滚轮缩放灵敏度 —— 因子按**滚动量**走指数（`exp(-deltaY / 除数)`），
 * 不再是「每个 wheel 事件固定 ×1.2」。旧法对触控板高频小增量会连乘爆炸
 * （20 个事件 ×1.2 ≈ ×38，滚一下直接飞走）；新法滚动量小则变化小，一格
 * 鼠标滚轮（≈100px）≈ ×1.13，比旧的 ×1.2 略降（用户反馈「太灵敏，稍降」）。
 * 除数 = 凑成 e 倍所需的滚动像素数（800px ≈ ×2.718）。
 */
const WHEEL_ZOOM_DIVISOR = 800
/**
 * CV-384 P0-2：滚轮缩放的折叠帧 —— 锚点取**最新事件**位置，因子在 log 域累加
 * （触控板一帧可发多段 delta，中间量丢弃会改变缩放总量，见 canvas-gesture-raf.ts）。
 */
interface WheelFrame { x: number; y: number; logFactor: number }
const mergeWheelFrame = (prev: WheelFrame, next: WheelFrame): WheelFrame =>
  ({ x: next.x, y: next.y, logFactor: prev.logFactor + next.logFactor })
/** CV-384 批 2：滚轮没有手势终点事件（无 wheelend），手势态用它去抖回落。 */
const WHEEL_IDLE_GESTURE_MS = 200
/**
 * CV-286：空白「单击」清选的位移阈值（|dx|+|dy| 路径累计，屏幕 px）。
 * 比 3px 拖拽阈值宽一档 —— 2026-09-13 验收教训是「零容忍阈值让肉眼上的
 * 干净点击清不掉选区」，5px 兜住手抖；超过它 = 拖拽，拖拽不清选。
 */
const CLICK_CLEAR_SLOP = 5
const MIN_NODE_SIZE = 50
/**
 * REQ-040 A：托盘框边色 —— 有失败 = 红、生成中 = 亮绿、其余恒绿（REQ-036 基色）。
 * 与节头/状态条同一份 stats 读数（布局产出），这里只做色值映射。
 */
const trayBorderColor = (stats: { failed: number; running: number }): string =>
  stats.failed > 0 ? 'rgba(255,93,93,.55)' : stats.running > 0 ? 'rgba(15,220,120,.85)' : 'rgba(15,220,120,.4)'

/** 2026-12-24：可在历程视图里折叠的节（创意/其他默认折叠，定妆可整节收起）。 */
const WF_COLLAPSIBLE_STAGES: ReadonlySet<WaterfallStage> = new Set(['creative', 'look', 'other'])
/** 创意/其他默认只显示节头；点击节头展开。 */
const WF_DEFAULT_COLLAPSED: ReadonlySet<WaterfallStage> = new Set(['creative', 'other'])

/**
 * CV-284 → CV-508：image/video 节点 resize 的锁比比例（**画面**区，不是整框）。
 *
 * 媒体节点自由拖会改画面比例，而媒体下次加载时的比例自愈（偏差 >5% 按
 * 档位固定框重设）会把用户刚调的尺寸整个踩回 —— 两个规则打架，必须在拖拽时
 * 就锁住。非媒体节点返回 null ⇒ 走原来的自由 resize。
 *
 * **CV-508：锁的是「档位比例」而不是素材真实像素比。**
 * 素材按三档归一（16:9 / 1:1 / 9:16），锁真实比会让框与档位脱钩 —— 16:10 的
 * 素材锁 16:10，而它的展示档是 16:9，黑边比例随拖动漂移。锁档位比后，框比例
 * 恒等于档位比例，黑边宽度只由素材真实比决定（稳定）。
 *
 * 档位优先取真实像素（mediaWidth/Height）判出来的；占位/未量过时回退**手势
 * 起点**的画面区比例（不能拿 node 当前值：拖拽中它一直在变）。
 */
const lockedResizeAspect = (node: StudioCanvasNode | undefined, originWidth: number, originHeight: number): number | null => {
  if (node === undefined || (node.kind !== 'image' && node.kind !== 'video')) return null
  const nw = node.mediaWidth
  const nh = node.mediaHeight
  if (nw !== undefined && nh !== undefined && Number.isFinite(nw) && Number.isFinite(nh) && nw > 0 && nh > 0) {
    return tierRatioOf(aspectTierOf({ width: nw, height: nh }))
  }
  const mediaHeight = originHeight - NODE_CHROME_HEIGHT
  return originWidth > 0 && mediaHeight > 0 ? originWidth / mediaHeight : null
}

/** A-2 步骤二：边视口裁剪的屏幕侧余量 —— 覆盖命中笔画 16px + 可见线 5px +
 *  箭头 marker（markerUnits=strokeWidth，最大 9×5≈45px）；chip 画在曲线中点，
 *  恒在控制点包围盒内无需另留。 */
const EDGE_CULL_MARGIN_PX = 48

/** CV-224/CV-252/CV-253 镜位框的 chrome 常量**已搬到根级** `canvas-view.ts`
 *  （`SHOT_BOX_PAD_X` 12 / `SHOT_BOX_HEAD` 28 放「镜 N」chip / `SHOT_BOX_PAD_Y` 8），
 *  CV-511 起连「框怎么算」一起搬走（`computeShotBoxes`）—— 布局的几何全在根级，
 *  唯独框的几何漏在 client 的那两个月里，CV-469 引入的 24px 恒定重叠谁都测不到。
 *  chip 从框体里搬出来、画在节点之上（见渲染处的注释）：框体几何回归固定画布
 *  坐标，不再随缩放呼吸（第二轮真机反馈：动态框头在栈式排布里顶进上一镜）。
 *  chip 早期是屏幕恒定尺寸（反缩放），其画布占位按 1/scale 膨胀，70% 缩放下压进
 *  分镜卡文字约 13px；后续改为「chip 跟随画布缩放」，画布高度恒 ~25px ≤ 框头 28，
 *  任意缩放都不压字（缩越小字越小，镜号由节点头部「分镜 N」兜底）。
 *  行距账见 `canvas-view.ts` 的 `planShotTrayRow` —— 那里记的是**两笔** chrome
 *  （框 36 + 托盘 36）挤在 48px 行距里的账。 */

/** CV-071：拖拽启动阈值（屏幕像素）。未越过即视为点击，不移动/不捕获/不入 undo。 */
const DRAG_THRESHOLD = 3

/** CV-017：方向键 → 画布坐标增量（×步长 1 或 10）。 */
const NUDGE_DELTAS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
}

/** A drag/resize/link gesture in progress (`none` = no button held). */
interface Gesture {
  mode: 'none' | 'pan' | 'node' | 'resize' | 'link'
  startX: number
  startY: number
  nodeId?: string
  originX?: number
  originY?: number
  originWidth?: number
  originHeight?: number
  corner?: ResizeCorner
  sourceId?: string
  fromWorldX?: number
  fromWorldY?: number
  /** CV-008：多选拖拽的各节点起始位置（含被拖节点；已过滤组内成员防双重位移）。 */
  origins?: ReadonlyArray<{ id: string; x: number; y: number }>
  /**
   * CV-177：单成员托盘的代理拖动。托盘里只有一张时，它四周的可抓环在缩放后
   * 只剩几像素，用户实际只能按住成员图片 —— 而 store.moveNode 的跟随规则只有
   * 一条（parentId === id），拖成员只动成员自己。记下托盘 id 与起始坐标，
   * 拖成员时改移动托盘本体，成员随之跟随：两者位移完全等价。
   * 多成员托盘不走代理（成员可单独拖走，靠「整理托盘」收回）。
   */
  moveProxyId?: string
  proxyOriginX?: number
  proxyOriginY?: number
  /** 点中多选区成员（无修饰键）时的「点击塌缩」待办：松手时若没真正拖动，
   * 选区塌缩为单选该节点（Figma 语义）。拖动了 = 保持整队选中，随动节点
   * 全程发光，多选拖拽在画面上有解释。 */
  collapseOnClick?: boolean
  /** CR-060：本次手势捕获的 pointerId（Pointer Capture，保证拖出容器仍收到 move/up）。 */
  pointerId?: number
  /** CV-071：是否已真正 setPointerCapture（延迟捕获，见 armPointer/ensureCaptured）。 */
  captured?: boolean
  /** CR-061：节点/缩放手势是否已真正产生位移（首帧 move 时置位）。单击（无位移）
   * 不推 undo 历史也不持久化，避免「点一下就是一条空快照 + 一次写盘」。 */
  editBegun?: boolean
  /**
   * CV-286：pan 手势的**累计位移路径**（|dx|+|dy| 逐帧累加，屏幕 px）。
   * 空白清选改「单击才清」后，松手时靠它区分「点击」（≤ CLICK_CLEAR_SLOP）
   * 与「拖拽平移」（超过 = 不清）—— 按帧比较会被拆成小步的拖动骗过，
   * 所以必须累计而不是只看单帧位移。
   */
  movedDist?: number
}

/** Props for the pannable / zoomable canvas surface. */
export interface CanvasSurfaceProps {
  nodes: readonly StudioCanvasNode[]
  /**
   * REQ-041 L3：`segmentRef` → 段视频 URL（带 `?v=`）。由 StudioFrame 的 Hook 提供；
   * 缺省 = 不渲染段视频（未渲项目与既有调用方行为完全不变）。
   */
  segmentMediaByRef?: SegmentMediaByRef
  /** REQ-041 F6：段 → 手工轨条数（角标；缺省不打，与段视频同一份清单派生）。 */
  segmentOverrideByRef?: ReadonlyMap<string, number>
  /**
   * 档位继承来源（2026-10-27）：节点输入卡的清晰度 chip 要显示**真实生效值**，
   * 就必须知道项目预置与设置页两层。由 StudioFrame 读好传下来；本组件只按节点
   * kind 选「图片档」还是「视频档」，不做任何判定（判定唯一实现是 resolution-resolve）。
   */
  resolutionInherit?: {
    /** 项目预置 `project.plan.videoResolution`（**只对视频节点生效**）。 */
    readonly plan?: ResolutionId
    /** 设置页 `defaultImageResolution`。 */
    readonly image?: ResolutionId
    /** 设置页 `defaultVideoResolution`。 */
    readonly video?: ResolutionId
  }
  /**
   * C2：镜号表（节点 id → 成片第几段，1 起），由 StudioFrame 按 `isShotClip` +
   * `deriveTimelineOrder` 派生后注入 —— 与底部时间轴同源。缺省 = 不显示镜号
   * chip（宿主测试与既有调用方无需提供）。
   */
  shotIndexOf?: ReadonlyMap<string, number>
  /** Controlled viewport + panel state (persisted per project in the store). */
  view: StudioCanvasView
  /** Merge a viewport patch into the store (the caller owns persistence). */
  onViewChange(patch: Partial<StudioCanvasView>): void
  selectedNodeId: string | null
  selectedNodeIds: readonly string[]
  /** Select a node (or null to clear); `multi` toggles in the multi-select roster. */
  onSelectNode(id: string | null, multi?: boolean): void
  /** Select all nodes of the project. */
  onSelectAllNodes(): void
  /** Live node move during drag (canvas-space coordinates). */
  onMoveNode(id: string, x: number, y: number): void
  /** Live node field update (resize). */
  onUpdateNode(id: string, updates: Partial<StudioCanvasNode>): void
  /** Snapshot history before a mutation gesture (drag/resize start). */
  onBeginEdit(): void
  /** Persist after a drag / resize / link / rename ends. */
  onPersist(): void
  /** Remove nodes (keyboard / context menu). */
  onRemoveNodes(ids: string[]): void
  onCopy(): void
  onPaste(): void
  onUndo(): void
  onRedo(): void
  /** Manual bloodline: target node gains the source ids. */
  onLinkLayers(sourceIds: string[], targetId: string): void
  /** R-P0-12：手动断开一条血缘边（target 的 sourceIds 移除 sourceId，可撤销）。 */
  onUnlinkNodes(sourceId: string, targetId: string): void
  /** R-P0-12：拖线落到空白处——弹出「新建节点并连线」菜单（屏幕坐标定位，世界坐标落点）。 */
  onLinkDropEmpty(screenX: number, screenY: number, worldX: number, worldY: number, sourceId: string): void
  /** REQ-004 / R-P2-01：多选批量「引用到对话」（逐个插 chip / @ref token）。 */
  onReferenceSelectedToChat?(ids: readonly string[]): void
  /** Inline rename commit. */
  onRename(id: string, title: string): void
  /** CV-001：文本类节点内联正文编辑提交。 */
  onNodeTextSubmit(id: string, text: string): void
  /** 双击节点：打开详情 / 编辑面板。 */
  onNodeOpenDetail(node: StudioCanvasNode): void
  /** CV-044：打开固定尺寸播放浮层 —— audio 双击 + video 工具条「预览」（透传给 CanvasNode / NodeActionBar）。 */
  onNodeOpenPlayback?(node: StudioCanvasNode): void
  /** 网页作品（kind=web）：点击预览 / 卡片「打开网页」→ 全屏 WebPageModal（真实 iframe，沙箱执行）。 */
  onNodeOpenWebPage?(node: StudioCanvasNode): void
  /**
   * REQ-041：段产物格双击 → 播放浮层。
   *
   * 与 `onNodeOpenPlayback` 分开是因为段产物**不是节点**（清单按 ref 派生，不落画布）：
   * 播放器要的是一段 URL，不是一个节点 id。语义与视频卡双击完全一致。
   */
  onOpenSegmentPlayback?(ref: string, shot: number): void
  /** CV-044 扩展：打开大图预览浮层 —— image 工具条「预览」+ 输入框卡参考放大镜（CV-283 起不再挂双击）。 */
  onNodeOpenPreview?(node: StudioCanvasNode): void
  /** Context menu request (rendered by the frame). */
  onContextMenu(node: StudioCanvasNode, clientX: number, clientY: number): void
  /** CV-016：右键画布空白处（节点自身会拦截冒泡，这里只收空白）。 */
  onBlankContextMenu(clientX: number, clientY: number, worldX: number, worldY: number): void
  /** CV-018：失败节点就地重试（错误徽章兼作按钮，透传给 CanvasNode + 就近工具条）。 */
  onRetry(id: string): void
  /**
   * REQ-003 Step 2：就地编辑浮层的参考候选池 —— **全量**节点（含 retired / 隐藏，
   * 与详情抽屉同一份）；缺省复用 `nodes`（隐藏 retired 时候选会少一截）。
   */
  allNodes?: readonly StudioCanvasNode[]
  /** REQ-003 Step 2：浮层参考区「添加参考」的第二来源（全局资产库）；缺省不给。 */
  libraryAssets?: readonly LibraryAsset[]
  /** REQ-003 Step 2：新增参考的句柄解析（Host 端点）；缺省 = 参考区只读。 */
  onResolveRefs?(refs: readonly string[]): Promise<readonly ResolveRefItem[]>
  /**
   * 就近工具条：把节点作为引用标记插入聊天输入框。
   */
  onNodeReferenceToChat?(node: StudioCanvasNode): void
  /**
   * REQ-031 F4：就近工具条 video 三项之「下载」——与右键菜单同一 Host 通路
   * （按 id；缺省则工具条不出下载钮，既有调用方无需提供）。
   */
  onNodeDownload?(id: string): void
  /**
   * CV-283：就近工具条 image「添加到资产库」——与右键菜单同一 LibImportDialog
   * 通路（按 id；缺省则不出钮）。
   */
  onNodeAddToLibrary?(id: string): void
  /**
   * CV-220：生成队列全景文案（`null` = 不显示）。缺省则不显示 —— 宿主测试与
   * 既有调用方无需提供（同 `onNodeOpenPlayback` 的约定）。
   *
   * 为什么传**文案**而不是队列本体：客户端能看到的只有自己发起的请求，把全局
   * 位次贴到某个节点上就是假精度（详见 `queue-view.ts` 文件头）。这里只把
   * 「谁在执行、还有几个在等」如实带下去。
   */
  queueNote?: string | null
  /**
   * 底部详情抽屉当前占掉的高度（屏幕 px，抽屉关着时为 0）。
   * 就近工具条不得落进抽屉里 —— 抽屉是后画的浮层，压在工具条上就等于点了没反应。
   */
  detailInset?: number
  /**
   * CV-272：就地提示词编辑浮层的受控节点 id（null = 关闭）。状态由宿主持有 ——
   * 右键菜单「修改提示词」与就近工具条「改提示词」必须打开**同一个**浮层
   * （此前右键开详情抽屉、工具条开浮层，两个入口各开各的面板）。
   * 缺省（宿主未接）回落内部状态 —— 既有测试 / 预览台直接挂画布的用法不变。
   */
  promptEditNodeId?: string | null
  /** CV-272：浮层 id 变更出口（开 = 节点 id，关 = null）。缺省回落内部状态。 */
  onPromptEditNodeIdChange?(id: string | null): void
  /** CV-013/029：媒体加载后上报真实宽高（透传给 CanvasNode）。 */
  onMediaNatural?(id: string, naturalWidth: number, naturalHeight: number): void
  /**
   * REQ-040 A：辅助卡开关现值（宿主 showAuxiliary 状态）。历程状态条「辅助卡」
   * 开关的显示与布局过滤共用它；与自由画布同一份状态（工具栏图标 A 期已隐藏，
   * 历程状态条是该开关的唯一 UI 入口）。
   */
  showAuxiliary?: boolean
  /** REQ-040 A：辅助卡开关出口（切换时写回宿主状态，宿主负责持久化语义）。 */
  onToggleShowAuxiliary?(): void
  /**
   * CV-511：废弃节点可见性现值（宿主状态）。
   *
   * **渲染过滤与布局过滤共用同一份** —— 此前渲染层用画布内部 state
   * (`showDeprecated`)、布局层用宿主 state（`hideRetired`），两个独立开关
   * 且默认值还相反 ⇒「看不见却占着位」，分镜托盘的空位由此而来。
   * 缺省 = 隐藏（与既有默认态一致）。
   */
  showDeprecated?: boolean
  /**
   * CV-511：废弃节点可见性变更出口（宿主持有状态；`next=true` = 显示）。
   *
   * 用「置值」而不是「翻转」：画布的「带进视野」入口聚焦到废弃节点时要**打开**开关
   * （不是翻转），翻转语义只留给工具栏按钮（那边是 toggle 出口）。
   * 缺省则画布内部自持一份（预览台直接挂画布的用法不变），语义同
   * `promptEditNodeId` 的受控/非受控两用。
   */
  onShowDeprecatedChange?(next: boolean): void
  /**
   * REQ-040 B：版本堆栈「回滚为此版」出口 —— 语义 = `shot-versions.toggleRetire`
   * （恢复旧版 + 接管者自动作废），与右键「作废/恢复」同一 Host 写口。缺省则
   * 浮层不出回滚按钮（既有测试 / 预览台直接挂画布的用法不变）。
   */
  onRestoreVersion?(id: string): void
  /** When set, center this node in the viewport (timeline / review jump). */
  focusNodeId?: string | null
  /** Whether the minimap overlay is shown (toggle lives in the toolbar). */
  minimapVisible?: boolean
  /**
   * CV-185：适配视野被可读下限挡住时回调（内容多于视口能容纳的量）。
   * 由 frame 决定怎么提示 —— 画布这一层不认识 toast。
   */
  onFitClamped?(result: FitResult): void
  /**
   * REQ-032：输入框卡（audio 形态）的非阻塞提示出口 —— 画布层不认识 toast，
   * 由 frame 决定怎么提示（同 onFitClamped 的纪律）。缺省静默。
   */
  onToast?(message: string): void
  /**
   * REQ-032 Step 3：输入框卡（audio 形态）参考音色「本地上传」通道 —— host 落盘
   * 秒回 `{url, assetFile}`（**不建节点**）；调用方存 `local:<assetFile>`。缺省静默。
   */
  onUploadMedia?(file: File): Promise<{ url: string; assetFile: string } | null>
  /**
   * 2026-12-23：图片 / 音频「交给 agent 处理」卡 —— 节点引用 chip + 用户说明填进对话
   * 输入框并聚焦（不自动提交）。缺省则卡片发送按钮不可用。
   */
  onSendToAgent?(nodeId: string, text: string): boolean
  /**
   * CV-550：音频裁剪卡「重新裁剪」—— Host 本地 ffmpeg 裁出新资产并落一张新音频节点
   * （源节点保留）；返回 true = 成功。缺省则按钮禁用。
   */
  onCutAudio?(sourceNodeId: string, start: number, end: number): Promise<boolean>
  /**
   * 2026-12-24：视频裁剪卡「重新裁剪」—— Host 本地 ffmpeg 裁出新资产并落一张新视频节点
   * （源节点保留）；返回 true = 成功。缺省则按钮禁用。
   */
  onCutVideo?(sourceNodeId: string, start: number, end: number): Promise<boolean>
}

/**
 * CV-186：把聚光结果翻成单个节点的档位（亮档 = undefined，不挂类）。
 *
 * 只是**投影**，不含判定 —— 距离、档位边界、两道安全阀全在
 * `src/canvas-lineage.ts`（唯一实现），这里绝不能出现第二份 distance 计算。
 */
function spotlightTierOf(spotlight: CanvasSpotlight, nodeId: string): CanvasSpotlightTier | undefined {
  if (!spotlight.active) return undefined
  if (spotlight.dim.has(nodeId)) return 'dim'
  if (spotlight.near.has(nodeId)) return 'near'
  return undefined
}

/**
 * R-P0-12 二增量：拖线落点命中判定 —— 高亮（拖动中）与连线（松手）共用
 * 同一份，「高亮即所得」。规则与第一增量一致：落点在节点框内、非来源自身、
 * 可见节点（渲染列表本就只含 visible !== false，这里是防御性复核）。
 */
function linkDropTargetAt(
  nodes: readonly StudioCanvasNode[],
  world: { x: number; y: number },
  sourceId: string | undefined,
): StudioCanvasNode | undefined {
  if (sourceId === undefined) return undefined
  return nodes.find(candidate =>
    candidate.id !== sourceId
    && candidate.visible !== false
    // BUG-020：废弃节点不接受新连线——即使开关打开让它们可见，向死版本连线
    // 也只会产出引用失效产物的血统。
    && !isDeprecatedNode(candidate)
    && world.x >= candidate.x && world.x <= candidate.x + candidate.width
    && world.y >= candidate.y && world.y <= candidate.y + candidate.height,
  )
}

/** Imperative zoom controls exposed to the frame toolbar. */
export interface CanvasSurfaceHandle {
  zoomBy(factor: number): void
  /**
   * CV-185：适配视野。返回 `null` = 画布上没有内容；返回 `clamped: true` =
   * 内容太多、比例已被可读下限（FIT_MIN_SCALE）挡住，视野外还有东西。
   */
  fitToContent(): FitResult | null
  /** CV-019：缩放到选中节点（无选中时等价 fitToContent）。 */
  zoomToSelection(): void
  /** CV-286：回到 100%（保持视口中心的世界点不动；工具栏「1:1」按钮）。 */
  resetZoom(): void
  /** CV-184：把指定节点带进视野（只平移不改缩放；手势进行中不抢镜头）。 */
  revealNodes(ids: readonly string[]): void
  /** CV-284：带进视野，装不下时改走适配视野（computeFitView，会动缩放）。 */
  revealNodesOrFit(ids: readonly string[]): void
  /** CV-185：画布可视区尺寸 —— 整理布局用它决定「排成什么形状」。 */
  viewportSize(): { width: number; height: number } | null
}

/**
 * The infinite canvas: a grid background that pans/zooms with content, node
 * boxes placed at their canvas-space coordinates, the bloodline edge overlay,
 * snap alignment guides, a minimap, and corner zoom controls.
 *
 * The viewport (`offset`/`scale`) is controlled: it lives in the project store
 * so it survives restarts (canvas.json v3) and project switches. Interactions:
 * a blank **click** (pointerup within a 5px slop — CV-286, press no longer
 * clears so drags keep the selection and its bound surfaces alive) clears the
 * selection (Ctrl/Cmd excepted) — and with it every selection-bound surface
 * collapses (in-place prompt panel, action bar; edge selection is cleared in
 * the same stroke — REQ-029 拍板② 叠加语义), left-drag (or middle button)
 * pans, wheel zooms around the cursor with a magnitude-proportional factor
 * (REQ-004/R-P2-01 + CV-286 灵敏度), blank double-click does nothing (CV-286,
 * 推翻拍板①), image/video node double-click centers that node at 100%
 * (CV-286), node pointer-down begins a node drag (snap
 * alignment + guides), Ctrl/Cmd+pointer-down on a node toggles its membership in
 * the multi-select roster (no drag), the node's resize handles begin a resize,
 * and the link handle begins a manual connection drag. Keyboard: Delete removes
 * the selection, Ctrl/Cmd+C/V copy/paste, Ctrl/Cmd+Z / Ctrl+Shift+Z / Ctrl+Y
 * undo/redo, Ctrl/Cmd+A selects all, Escape clears the selection. Marquee
 * box-selection has been removed — type-based selection lives in the layer
 * panel header.
 */
/**
 * 单个节点的档位继承入参（按 kind 选图片档 / 视频档）。
 *
 * 抽成函数而不是在 JSX 里内联两遍：输入卡与画布角标**必须拿到同一份**继承参数，
 * 否则两处读数又会分叉（改造前正是分叉的：输入卡显示 720P、角标显示 480P）。
 */
function resolutionInheritFor(
  inherit: CanvasSurfaceProps['resolutionInherit'],
  kind: StudioCanvasNode['kind'],
): { plan?: ResolutionId; settings?: ResolutionId } | undefined {
  if (inherit === undefined) return undefined
  const isVideo = kind === 'video'
  const settings = isVideo ? inherit.video : inherit.image
  return {
    // 项目预置只作用于视频（2026-10-27 二次拍板）：图片档位归图片节点与会话设置，
    // 下限 720P。把 plan 递给图片节点＝让首页的选择重新支配图片，已被拍板否掉。
    ...(isVideo && inherit.plan !== undefined ? { plan: inherit.plan } : {}),
    ...(settings !== undefined ? { settings } : {}),
  }
}

export const CanvasSurface = forwardRef<CanvasSurfaceHandle, CanvasSurfaceProps>(function CanvasSurface(props, ref) {
  const {
    nodes,
    segmentMediaByRef,
    view,
    onViewChange,
    selectedNodeIds,
    onSelectNode,
    onSelectAllNodes,
    selectedNodeId,
    onMoveNode,
    onUpdateNode,
    onBeginEdit,
    onPersist,
    onRemoveNodes,
    onCopy,
    onPaste,
    onUndo,
    onRedo,
    onLinkLayers,
    onUnlinkNodes,
    onLinkDropEmpty,
    onRename,
    onNodeTextSubmit,
    onNodeOpenDetail,
    onNodeOpenPlayback,
    onNodeOpenWebPage,
    onOpenSegmentPlayback,
    onNodeOpenPreview,
    onContextMenu,
    onBlankContextMenu,
    onRetry,
    allNodes,
    libraryAssets,
    onResolveRefs,
    onNodeReferenceToChat,
    onNodeDownload,
    onNodeAddToLibrary,
    detailInset = 0,
    promptEditNodeId: promptEditNodeIdProp,
    onPromptEditNodeIdChange,
    onMediaNatural,
    showAuxiliary: showAuxiliaryProp = false,
    onToggleShowAuxiliary,
    showDeprecated: showDeprecatedProp,
    onShowDeprecatedChange,
    onRestoreVersion,
    focusNodeId,
    minimapVisible = true,
    shotIndexOf,
    onFitClamped,
    onToast,
    onUploadMedia,
    onSendToAgent,
    onCutAudio,
    onCutVideo,
  } = props
  const { t: uiT } = useStudioUi()
  const [guides, setGuides] = useState<{ vertical: number[]; horizontal: number[] }>({ vertical: [], horizontal: [] })
  const [linkLine, setLinkLine] = useState<{ fromX: number; fromY: number; toX: number; toY: number } | null>(null)
  // R-P0-12 二增量：拖线中悬停的可落目标（null = 空白处）—— 只在命中变化的
  // 帧才置 state（同值 React 自动跳过渲染），随 linkLine 一起在四条出口清空。
  const [linkTargetId, setLinkTargetId] = useState<string | null>(null)
  // R-P0-12：选中的血缘边——Delete/Backspace 断开，Escape 取消，拖画布/拖节点时清除。
  const [selectedEdge, setSelectedEdge] = useState<{ sourceId: string; targetId: string } | null>(null)
  const selectedEdgeRef = useRef<{ sourceId: string; targetId: string } | null>(null)
  selectedEdgeRef.current = selectedEdge
  // A-2 步骤一：稳定引用（原来每渲染换新函数）——它是 CanvasEdges 顶层 memo 的
  // props 之一，引用抖动会让「无关重渲染」的挡板每帧失效。
  const handleEdgeSelect = useCallback((sourceId: string, targetId: string): void => {
    setSelectedEdge(previous => (previous?.sourceId === sourceId && previous?.targetId === targetId ? null : { sourceId, targetId }))
  }, [])
  // CV-089：用户「按下并拖动」的那个节点 id（多选拖拽时的「主」节点）。
  // 走 state 而不是读 gesture.current —— ref 变更不触发 re-render，渲染期
  // 读它拿到的永远是上一次渲染的值，csNodePrimary 就不会按时亮起。
  const [primaryDragId, setPrimaryDragId] = useState<string | null>(null)
  // CV-186：血缘聚光的「正在拖」集合 —— 按下不动时是 null（**单击不压暗**）。
  // 只有位移越过拖拽阈值（editBegun 置位那一刻）才填，松手/取消立刻清空。
  //
  // 为什么走 state 而不是复用 gesture.current.editBegun：它是 ref，变更不触发
  // re-render，档位永远不会按时点亮。为什么绑手势而不是绑选区：手势只有
  // pointerup / pointercancel 两条出口，选区有十几处写入点 —— 绑选区的版本
  // 出现过「松手后压暗不恢复」（CV-171 退场的直接起因）。
  const [spotDragIds, setSpotDragIds] = useState<readonly string[] | null>(null)
  // CV-384：渲染性能批样式（content-visibility 裁剪 / 拖拽态合成层）随表面挂载注入。
  useEffect(() => { installCanvasPerfStyles() }, [])
  // CV-384 P0-2：手势帧合并器（详见 ../../canvas-gesture-raf.ts）。合并器终生一个；
  // 应用逻辑走 ref 转发 —— 帧回调拿到的是最新渲染的闭包（onMoveNode 等 props
  // 引用可能随渲染抖动，不能在合并器创建时捕获）。
  const applyPointerMoveRef = useRef<(x: number, y: number) => void>(() => {})
  const moveCoalescerRef = useRef<FrameCoalescer<{ x: number; y: number }> | null>(null)
  if (moveCoalescerRef.current === null) {
    moveCoalescerRef.current = createFrameCoalescer({
      merge: mergeLatestPoint,
      apply: frame => { applyPointerMoveRef.current(frame.x, frame.y) },
    })
  }
  // CV-384 批 2：手势进行中标记（渲染态）—— 驱动 `.csCanvasGesturing`（手势期
  // 压掉节点级 cv-auto，见 styles-canvas-perf.ts：缩小时节点翻越「相关」边界的
  // 每帧布局+瓦片失效是 tile 告警的叠加源）。滚轮没有终点事件，用去抖计时回落。
  const [gesturing, setGesturing] = useState(false)
  const wheelIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  // CV-003：画布表面容器实测尺寸（三栏布局的中间列，≠ window 尺寸），
  // 供 minimap 视口框与跳转居中计算使用；ResizeObserver 跟随窗口/面板变化。
  const [surfaceSize, setSurfaceSize] = useState({ width: 0, height: 0 })
  // BUG-020：废弃节点（被取代 / 手动作废）默认从画布隐藏（数据不动，纯展示过滤）；
  // 开关只在本画布会话内生效，不持久化——重开项目回到「只看生效版本」的默认态。
  // CV-511：这份可见性**上收到宿主**（`showDeprecated` prop），渲染过滤与布局过滤
  // 共用同一份 —— 此前渲染层用画布内部 state、布局层用宿主 state，两个开关默认值还
  // 相反，于是「看不见却占着位」，托盘空位由此而来。宿主没传时本地兜底
  // （预览台直接挂画布的用法不变），语义同 `promptEditNodeId` 的受控/非受控两用。
  const [uncontrolledShowDeprecated, setUncontrolledShowDeprecated] = useState(false)
  const showDeprecated = showDeprecatedProp ?? uncontrolledShowDeprecated
  const setShowDeprecated = useCallback((next: boolean): void => {
    if (onShowDeprecatedChange !== undefined) onShowDeprecatedChange(next)
    else setUncontrolledShowDeprecated(next)
  }, [onShowDeprecatedChange])
  useEffect(() => {
    const el = containerRef.current
    if (el === null) return
    const update = (): void => { setSurfaceSize({ width: el.clientWidth, height: el.clientHeight }) }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [])
  // Latest view/callback mirrors so handlers and one-shot effects read current
  // values without re-subscribing (the store owns the authoritative state).
  const viewRef = useRef(view)
  viewRef.current = view
  const onViewChangeRef = useRef(onViewChange)
  onViewChangeRef.current = onViewChange
  // CV-185：同一份 ref 约定 —— 适配是 useCallback([]) 里的稳定函数，不能因为
  // 上层每次渲染换一个回调就重建（重建会连带 useImperativeHandle 一起抖动）。
  const onFitClampedRef = useRef(onFitClamped)
  onFitClampedRef.current = onFitClamped
  const gesture = useRef<Gesture>({ mode: 'none', startX: 0, startY: 0 })
  /**
   * 历程模式「单击节点开输入卡」的候选点击。
   *
   * 历程视图是只读投影：节点按下走 `onNodePointerDownWaterfall`，不写
   * `gesture.current`（拖拽 / 缩放 / 连线都不该发生）。但自由画布的开卡分支
   * 长在 `onPointerUp` 的 `mode === 'node'` 上 —— 只读化后那条分支永远进不去，
   * 于是「单击节点 → 选中并唤起输入卡」（REQ-029）在历程模式静默失效。
   *
   * 这里单独记下按下在哪个节点、哪个指针、起点在哪，松手时按同一套「干净
   * 点击」判据（左键 / 同一指针 / 无 Ctrl·Cmd / 位移 ≤ CLICK_CLEAR_SLOP）
   * 开输入卡。指针取消、离开画布、按空白、Ctrl 多选都会清掉候选。
   */
  const waterfallClickRef = useRef<{ nodeId: string; startX: number; startY: number; pointerId: number } | null>(null)
  /**
   * 档位继承参数按 kind 预计算一次（2026-10-27）。
   *
   * 为什么必须 memo：`CanvasNode` 是 `React.memo` 的，props 引用一变就整屏重渲染
   * （画布动辄几十上百个节点）。在渲染循环里现造对象会让 memo 彻底失效。
   */
  const resolutionInheritByKind = useMemo(
    () => ({
      image: resolutionInheritFor(props.resolutionInherit, 'image'),
      video: resolutionInheritFor(props.resolutionInherit, 'video'),
    }),
    [props.resolutionInherit],
  )
  // REQ-036：历程瀑布流的**投影节点表**（waterfallNodes 的 ref 镜像）。
  // ref 容器在此提前声明（fitToContent / zoomToSelection / revealNodes 这些
  // useCallback([]) 稳定回调都经它读投影坐标）；memo 在下方渲染期回填 ——
  // 回调体是延迟执行，ref 先建后填没有时序问题。
  const waterfallNodesRef = useRef<readonly StudioCanvasNode[]>([])
  /** 历程模式下以投影盒为界，自由画布以存储坐标为界（deps 稳定的统一取数口）。 */
  const layoutTargets = useCallback((): readonly StudioCanvasNode[] =>
    (viewRef.current.waterfall === true ? waterfallNodesRef.current : nodesRef.current), [])

  // CR-060 / CV-071：手势期间把 pointer 捕获到容器，指针拖出画布边界仍能收到
  // pointermove/pointerup，落定/框选才不提前中断。释放用 try/catch 兜底
  // （setPointerCapture/releasePointerCapture 对已释放/无效 id 会抛 DOMException）。
  //
  // CV-071：捕获**必须延迟到首次真正移动**，不能在 pointerdown 就 capture。
  // 按 Pointer Events 规范，捕获生效期间派发的 mousedown/mouseup 会被
  // retarget 到捕获元素，而 click/dblclick 的 target 由这两者决定 —— 于是
  // 双击节点时 dblclick 的 target 变成画布容器而不是节点 div，节点上挂的
  // React onDoubleClick 收到不到事件（冒泡路径不经过节点）。这正是
  // 「双击视频/图片不弹浮层」的根因：当时容器自己挂着的双击 handler
  // （双击空白适配视野，CV-286 起该 handler 已移除）一直正常，只有节点级的双击全挂。
  // A-2 步骤一：三个手势辅助也收进 useCallback —— 三个手势入口（下）稳定化后
  // 捕获的必须是终生不变的实例。这三个都只碰 gesture.current / containerRef。
  const armPointer = useCallback((event: React.PointerEvent): void => {
    gesture.current = { ...gesture.current, pointerId: event.pointerId, captured: false }
    // CV-384 批 2：四类指针手势（平移/拖节点/缩放/连线）都在这里汇聚 ——
    // 手势态点亮 .csCanvasGesturing。
    setGesturing(true)
  }, [])
  /** CV-071：首次实际移动时才真正捕获（纯点击/双击全程不捕获，dblclick 正常）。 */
  const ensureCaptured = useCallback((): void => {
    const current = gesture.current
    if (current.pointerId === undefined || current.captured === true) return
    try { containerRef.current?.setPointerCapture(current.pointerId) } catch { /* 指针已释放或容器未挂载 */ }
    current.captured = true
  }, [])
  const releasePointer = useCallback((): void => {
    const id = gesture.current.pointerId
    if (id === undefined) return
    try { containerRef.current?.releasePointerCapture(id) } catch { /* 未捕获到该指针，忽略 */ }
    delete gesture.current.pointerId
    delete gesture.current.captured
  }, [])
  /** CV-071：屏幕位移是否已越过拖拽阈值（CV-384 起收坐标而非事件 —— 应用体在帧回调里跑）。 */
  const exceededThreshold = (x: number, y: number, current: Gesture): boolean =>
    Math.abs(x - current.startX) > DRAG_THRESHOLD
    || Math.abs(y - current.startY) > DRAG_THRESHOLD
  // CR-061：节点/缩放手势在「首帧真正 move」时才 push undo 快照（onBeginEdit）。
  // 单击（无位移）不会触发——历史里不再出现空快照。
  const beginEditOnce = (current: Gesture): void => {
    if (current.editBegun === true) return
    current.editBegun = true
    onBeginEdit()
  }
  const nodesRef = useRef(nodes)
  // CV-017：方向键微调的连发窗口 —— 800ms 内的连续按键算同一次编辑（只入一条 undo 快照）。
  const lastNudgeAtRef = useRef(0)
  // CR-062：方向键连发持久化去抖 —— 一次连发只写一次盘（此前每按一键全量写一次）。
  const nudgePersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  nodesRef.current = nodes
  // A-2 步骤一：手势回调的选区/出口镜像 —— 下面的 useCallback([]) 回调体内禁止
  // 读渲染期值。CV-169 的教训在这里是硬要求：selectedNodeIds 若走渲染期闭包，
  // 拖拽起手读到的是上一次渲染的选区（「动 3 张、亮 1 张」的老 bug 重演）。
  const selectedNodeIdsRef = useRef(selectedNodeIds)
  selectedNodeIdsRef.current = selectedNodeIds
  const onSelectNodeRef = useRef(onSelectNode)
  onSelectNodeRef.current = onSelectNode

  // Center on a focused node (timeline/review jump) exactly once per focus
  // change. Depending on `nodes` here re-centered on every mutation (drag
  // frames, generation reloads) and yanked the viewport elsewhere — the
  // "canvas suddenly jumps" bug; nodes are read through the ref instead.
  const lastFocusedRef = useRef<string | null>(null)
  useEffect(() => {
    if (focusNodeId === undefined || focusNodeId === null) {
      lastFocusedRef.current = null
      return
    }
    if (lastFocusedRef.current === focusNodeId) return
    lastFocusedRef.current = focusNodeId
    const node = nodesRef.current.find(candidate => candidate.id === focusNodeId)
    const el = containerRef.current
    if (node === undefined || el === null) return
    const cx = node.x + node.width / 2
    const cy = node.y + node.height / 2
    onViewChangeRef.current({
      x: el.clientWidth / 2 - cx * viewRef.current.scale,
      y: el.clientHeight / 2 - cy * viewRef.current.scale,
    })
  }, [focusNodeId])

  const panBy = useCallback((deltaX: number, deltaY: number) => {
    onViewChangeRef.current({ x: viewRef.current.x + deltaX, y: viewRef.current.y + deltaY })
  }, [])

  const zoomAround = useCallback((pointX: number, pointY: number, factor: number) => {
    const el = containerRef.current
    if (el === null) return
    const rect = el.getBoundingClientRect()
    const px = pointX - rect.left
    const py = pointY - rect.top
    const newScale = clamp(viewRef.current.scale * factor, MIN_VIEW_SCALE, MAX_VIEW_SCALE)
    const wx = (px - viewRef.current.x) / viewRef.current.scale
    const wy = (py - viewRef.current.y) / viewRef.current.scale
    onViewChangeRef.current({ x: px - wx * newScale, y: py - wy * newScale, scale: newScale })
  }, [])

  // CV-384 P0-2：滚轮事件同样合帧 —— 因子 log 域累加（中间量丢失会改变缩放
  // 总量），锚点取最新事件位置。zoomAround 只碰 ref（useCallback([]) 稳定），
  // 可直接进 apply。
  const wheelCoalescerRef = useRef<FrameCoalescer<WheelFrame> | null>(null)
  if (wheelCoalescerRef.current === null) {
    wheelCoalescerRef.current = createFrameCoalescer({
      merge: mergeWheelFrame,
      apply: frame => {
        zoomAround(frame.x, frame.y, Math.exp(frame.logFactor))
        // CV-384 批 2：滚轮手势态点亮 + 去抖回落（停 200ms 才算手势结束）。
        setGesturing(true)
        if (wheelIdleTimerRef.current !== null) clearTimeout(wheelIdleTimerRef.current)
        wheelIdleTimerRef.current = setTimeout(() => {
          wheelIdleTimerRef.current = null
          // 指针手势可能在滚轮去抖窗口内接棒 —— 只有真空闲才回落。
          if (gesture.current.mode === 'none') setGesturing(false)
        }, WHEEL_IDLE_GESTURE_MS)
      },
    })
  }

  // Native non-passive wheel listener so preventDefault works (React roots
  // attach wheel as passive). REQ-004/R-P2-01：滚轮=绕光标缩放（单手习惯）；
  // Ctrl/Cmd+滚轮同义保留；平移=空白处按住拖动（pan 手势）。
  useEffect(() => {
    const el = containerRef.current
    if (el === null) return
    const onWheel = (event: WheelEvent): void => {
      // CV-081 + REQ-041：滚轮落在「可滚的正文 / 编辑 textarea」内时不劫持
      // （不 preventDefault、不平移缩放），交给浏览器原生滚动；内容未溢出
      // （不可滚）时维持画布行为不变。
      //
      // REQ-041（2026-11-25）：选择器去掉 `.csNodeSelected` 限定 —— 历程视图的
      // 文字卡现在**未选中**也完整显示正文并可滚，只认选中态的话，用户在托盘里
      // 滚分镜稿会被当成画布缩放。
      //
      // overflowY 检查不能省：自由画布未选中的正文是 A-5 折叠态（overflow:hidden），
      // 行的 scrollHeight 仍可能大于 clientHeight；只比高度会放行一个**滚不动**的
      // 元素 ⇒ 既不滚也不缩放，滚轮像坏了。
      const target = event.target instanceof HTMLElement ? event.target : null
      const scrollable = target?.closest<HTMLElement>('.csNodeBody, textarea')
      if (scrollable != null && scrollable.scrollHeight > scrollable.clientHeight
        && getComputedStyle(scrollable).overflowY !== 'hidden') return
      event.preventDefault()
      // REQ-004 / R-P2-01（2026-10-03）：滚轮=缩放（单手习惯，绕光标缩放）；
      // Ctrl/Cmd+滚轮保留同义（老习惯不破）。平移走空白处按住拖动（既有 pan 手势）。
      // CV-286：因子按滚动量指数化（见 WHEEL_ZOOM_DIVISOR）——触控板小增量
      // 不再连乘爆炸，鼠标每格也从 ×1.2 降到 ≈×1.13（用户反馈「太灵敏」）。
      const deltaPixels = event.deltaMode === 1
        ? event.deltaY * 16
        : event.deltaMode === 2
          ? event.deltaY * 100
          : event.deltaY
      // CV-384 P0-2：事件落合并器，帧回调里应用（一帧一次，因子 log 域累加）。
      wheelCoalescerRef.current?.push({
        x: event.clientX,
        y: event.clientY,
        logFactor: -deltaPixels / WHEEL_ZOOM_DIVISOR,
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => { el.removeEventListener('wheel', onWheel) }
  }, [zoomAround, panBy])

  // Keyboard shortcuts (window-level; skip while typing in a field).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target !== null && target.closest('input, textarea, select, [contenteditable="true"]') !== null) return
      const modifier = event.ctrlKey || event.metaKey
      if (modifier && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) onRedo()
        else onUndo()
        return
      }
      if (modifier && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        onRedo()
        return
      }
      if (modifier && event.key.toLowerCase() === 'c') {
        event.preventDefault()
        onCopy()
        return
      }
      if (modifier && event.key.toLowerCase() === 'v') {
        event.preventDefault()
        onPaste()
        return
      }
      if (modifier && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        onSelectAllNodes()
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        // R-P0-12：边选中时优先断开这条线（不删节点）。
        if (selectedEdgeRef.current !== null) {
          onUnlinkNodes(selectedEdgeRef.current.sourceId, selectedEdgeRef.current.targetId)
          setSelectedEdge(null)
          return
        }
        if (selectedNodeIds.length > 0) onRemoveNodes([...selectedNodeIds])
        return
      }
      if (event.key === 'Escape') {
        setSelectedEdge(null)
        onSelectNode(null)
        return
      }
      // CV-017：方向键微调选中节点（1px，Shift 10px）。连发算一次编辑。
      // REQ-036：历程模式是只读投影 —— 微调会写存储坐标、破坏自由画布布局，禁用。
      const nudgeDelta = NUDGE_DELTAS[event.key]
      if (nudgeDelta !== undefined && selectedNodeIds.length > 0 && viewRef.current.waterfall !== true) {
        event.preventDefault()
        const step = event.shiftKey ? 10 : 1
        const now = Date.now()
        if (now - lastNudgeAtRef.current > 800) onBeginEdit()
        lastNudgeAtRef.current = now
        for (const move of computeNudge(nodesRef.current, selectedNodeIds, nudgeDelta[0] * step, nudgeDelta[1] * step)) {
          onMoveNode(move.id, move.x, move.y)
        }
        // CR-062：连发期间只做一次持久化（300ms 去抖窗口），最后一次按键落定后写盘。
        if (nudgePersistTimerRef.current !== null) clearTimeout(nudgePersistTimerRef.current)
        nudgePersistTimerRef.current = setTimeout(() => {
          nudgePersistTimerRef.current = null
          onPersist()
        }, 300)
        return
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      // CR-062：卸载时清掉未落定的 nudge 去抖定时器，避免对已卸载 store 写盘。
      if (nudgePersistTimerRef.current !== null) {
        clearTimeout(nudgePersistTimerRef.current)
        nudgePersistTimerRef.current = null
      }
    }
  }, [selectedNodeIds, onSelectNode, onSelectAllNodes, onRemoveNodes, onCopy, onPaste, onUndo, onRedo, onMoveNode, onBeginEdit, onPersist])

  // CV-185：适配数学收口到 canvas-view.ts 的 computeFitView（纯函数、Host 侧可单测）。
  // 这里只把结果落到视图上，并把 FitResult 交给调用方 —— 它知道「这次适配被可读下限
  // 挡住了」，才提示得了用户「还有内容在视野外」。
  const fitToBounds = useCallback((bounds: { x: number; y: number; width: number; height: number }): FitResult | null => {
    const el = containerRef.current
    if (el === null) return null
    const result = computeFitView(bounds, { width: el.clientWidth, height: el.clientHeight })
    onViewChangeRef.current({ x: result.x, y: result.y, scale: result.scale })
    if (result.clamped) onFitClampedRef.current?.(result)
    return result
  }, [])

  const fitToContent = useCallback((): FitResult | null => {
    // BUG-020：fit 以「当前实际渲染的内容」为界——废弃节点隐藏时不进视野账，
    // 否则会把视野拉到一片空白上。
    // REQ-036：历程模式下以**投影盒**为界（布局坐标 ≠ 存储坐标）。
    const source = layoutTargets()
    const bounds = contentBounds(showDeprecated ? source : source.filter(node => !isDeprecatedNode(node)))
    if (bounds === null) {
      onViewChangeRef.current({ x: 0, y: 0, scale: 1 })
      return null
    }
    return fitToBounds(bounds)
  }, [fitToBounds, showDeprecated, layoutTargets])

  /** CV-185：整理布局要按「视口形状」排，才谈得上「整张图铺满一屏」。 */
  const viewportSize = useCallback((): { width: number; height: number } | null => {
    const el = containerRef.current
    if (el === null) return null
    return { width: el.clientWidth, height: el.clientHeight }
  }, [])

  // CV-019：缩放到选中节点；无选中时退化为适配全部内容。
  const zoomToSelection = useCallback(() => {
    if (selectedNodeIds.length === 0) {
      fitToContent()
      return
    }
    // REQ-036：历程模式下选中节点也在投影表里（点击选中走投影节点）。
    const selected = layoutTargets().filter(node => selectedNodeIds.includes(node.id))
    const bounds = contentBounds(selected)
    if (bounds === null) {
      fitToContent()
      return
    }
    fitToBounds(bounds)
  }, [selectedNodeIds, fitToContent, fitToBounds])

  const zoomBy = useCallback((factor: number) => {
    const el = containerRef.current
    if (el === null) return
    zoomAround(el.clientWidth / 2, el.clientHeight / 2, factor)
  }, [zoomAround])

  /**
   * CV-286：100% 复位 —— **保持视口中心的世界点不动**（Figma 同款），不再
   * 钉死 `{x:0,y:0}` 原点。旧法把世界原点摆到视口左上角，与点击位置完全
   * 无关 ⇒ 点工具栏「1:1」画布总跳到同一个位置（用户验收反馈的根因）。
   * 双击空白已不再调这里（CV-286：双击空白 = 无操作），现存调用方 = 工具栏「1:1」。
   */
  const resetZoom = useCallback(() => {
    const el = containerRef.current
    if (el === null) return
    const cx = el.clientWidth / 2
    const cy = el.clientHeight / 2
    const world = screenToWorld(cx, cy, viewRef.current.x, viewRef.current.y, viewRef.current.scale)
    onViewChangeRef.current({ x: cx - world.x, y: cy - world.y, scale: 1 })
  }, [])

  /**
   * CV-286：双击 image/video 节点 = **该节点移到视口正中 + 100%**（取代
   * CV-283「放行冒泡到 resetZoom」——旧出口不看节点，双击哪儿都落同一处）。
   * 数学是纯函数 `centerViewOf`（canvas-view.ts，可单测）。
   */
  const centerNode = useCallback((node: StudioCanvasNode) => {
    const el = containerRef.current
    if (el === null) return
    onViewChangeRef.current(centerViewOf(node, { width: el.clientWidth, height: el.clientHeight }, 1))
  }, [])

  const onSurfacePointerDown = (event: React.PointerEvent): void => {
    // 空白按下：作废任何悬着的历程单击候选（上一次按下节点后拖出/未收口）。
    waterfallClickRef.current = null
    // 空白左键拖拽 = 平移（框选已退场，平移不再是「中键 / Shift+左键」的专属
    // 手势）。**按下不清选，单击（松开时累计位移 ≤ CLICK_CLEAR_SLOP）才清**——
    // CV-286（2026-10-08 用户验收反馈）：改前是「按下即清选」，拖拽第一帧就把
    // 选区清掉 ⇒ 平移时就近工具条/输入框卡凭空消失，可它们该跟着节点走。
    // 「怎么点都退不出多选」的老验收教训（2026-09-13）靠两件事兜住：清选挪到
    // pointerup 仍覆盖「点击即清」，且阈值用 5px 宽容判定（见 movedDist）。
    //
    // REQ-029 拍板②（CV-281 Step 1）：这次清选同时是「收起打开中的 UI」的联动轴
    // （叠加语义）——就地浮层绑选区（selectedNodeId !== promptEditNodeId 即关）、
    // 就近工具条只在单选时出现、边选中同帧清掉、右键菜单自带「按下即关」
    // （CanvasContextMenu）；后续 NodeInputCard 的关闭出口也挂这条链（方案 §七 Step 2）。
    if (event.button === 1 || event.button === 0) {
      // CV-174：主动清掉浏览器原生选区 —— 本分支会 preventDefault，浏览器
      // 自带的「按下即清除选区」被拦，画布外残留的文字选区高亮清不掉。
      window.getSelection()?.removeAllRanges()
      gesture.current = { mode: 'pan', startX: event.clientX, startY: event.clientY, movedDist: 0 }
      armPointer(event)
      event.preventDefault()
      return
    }
  }

  // A-2 步骤一（bug-analysis/A-2.md 三步走·第 1 步，低风险先行）：三个手势入口
  // 此前是组件体裸函数 —— CanvasSurface 每帧重渲染（拖拽时 nodes 引用必变）它们
  // 就换一次新引用，经 props 传进 memo 化的 CanvasNode（其尾部 export memo）把
  // memo 击穿，102 节点项目拖一张卡 = 全树重渲染。收进 useCallback([]) 后引用
  // 终生稳定，未被拖的节点 props 全等、memo 生效（store 侧前提已满足：moveNode
  // 只对被拖节点及其直接子节点产生新引用，见 project-store.ts）。回调体一律只读
  // ref 镜像：nodesRef / selectedNodeIdsRef / onSelectNodeRef / viewRef / gesture。
  const onNodePointerDown = useCallback((event: React.PointerEvent, node: StudioCanvasNode): void => {
    // Ctrl/Cmd 点击 = **纯选区修饰**：只切换该节点在多选 roster 里的成员资格，
    // 不起拖拽手势。为什么不起手势：加选场景下「拖谁、谁亮」必须只有一个答案，
    // 而带修饰键的拖拽语义（Figma 是移动整队）与本画布已有的「无修饰键拖成员
    // 就整队随动」重复，留着只会制造两套解释。
    //
    // ⚠️ 2026-09-13 验收回归（CV-169）：CV-166 重写本函数时把 multi 参数丢掉了
    // （改前是 `onSelectNode(node.id, event.ctrlKey || event.metaKey)`），于是
    // Ctrl+点已选节点从「减选」变成「单选它」（越点越只剩一个），Ctrl+点未选
    // 节点也加不进选区；而下面算拖拽成员的 roster 仍按「加选」算 —— 结果就是
    // **动的是 3 张、亮的只有 1 张**，用户看到「选中状态全乱了」。
    if (event.ctrlKey || event.metaKey) {
      onSelectNodeRef.current(node.id, true)
      return
    }
    // CV-008：本次拖拽要带的成员（多选整体移动；组内成员若其组也在选区里
    // 则跳过——store 的 moveNode 已按组带动 children，避免双重位移）。
    const selectNode = onSelectNodeRef.current
    const rosterIds = selectedNodeIdsRef.current
    const inRoster = rosterIds.includes(node.id)
    const roster: readonly string[] = inRoster ? rosterIds : [node.id]
    // Figma 语义（2026-09-13 真机验收教训）：点中多选区成员（无修饰键）时
    // **不立即塌缩选区** —— 立即塌缩会让连带拖拽变成「随动节点在动却不亮，
    // 松手后画面上没有任何解释」，用户看到的就是「我拖了一张卡，别的卡
    // 自己动了」。现在：拖动 = 整队保持选中（全程发光）；原地点击 = 松手
    // 才塌缩为单选（pointerup 的 collapseOnClick 分支）。
    const memberClick = inRoster && rosterIds.length > 1
    if (!memberClick) selectNode(node.id)
    if (node.locked) {
      // 锁定节点不进手势，「点击塌缩」没有 pointerup 可依赖，就地执行。
      if (memberClick) selectNode(node.id)
      return
    }
    // CR-061：不再在此 push undo 快照——单击不产生位移；首帧实际 move 时
    // onBeginEdit 才触发（见 onPointerMove），避免空快照污染 undo 历史。
    const origins = roster
      .filter(id => {
        const member = nodesRef.current.find(candidate => candidate.id === id)
        return member !== undefined && !member.locked
          && !(member.parentId !== undefined && roster.includes(member.parentId))
      })
      .map(id => {
        const member = nodesRef.current.find(candidate => candidate.id === id)!
        return { id, x: member.x, y: member.y }
      })
    // CV-177：单成员托盘的代理（判定在 canvas-view，与组几何同一份实现）。
    const proxy = singleMemberGroupOf(nodesRef.current, node)
    gesture.current = {
      mode: 'node',
      startX: event.clientX,
      startY: event.clientY,
      nodeId: node.id,
      originX: node.x,
      originY: node.y,
      origins,
      collapseOnClick: memberClick,
      // CV-177：单成员托盘 —— 拖成员 = 拖托盘。只在 roster 就是它自己时归一化
      // （多选整队拖动有自己的 origins 通道，不在这里改语义）。
      ...(roster.length === 1 && proxy !== undefined
        ? { moveProxyId: proxy.id, proxyOriginX: proxy.x, proxyOriginY: proxy.y }
        : {}),
    }
    armPointer(event)
    // CV-089：标记主拖节点（抬 z-index + 加粗描边，不动其他节点的不透明度）。
    // CV-183：托盘只拿描边 —— 它的 z-index 被 styles.ts 的 .csNodeTray 规则
    // 豁免。托盘是容器，被置顶会盖住自己的成员（真机现象：拖托盘时图片消失）。
    setPrimaryDragId(node.id)
  }, [])

  const onResizePointerDown = useCallback((event: React.PointerEvent, node: StudioCanvasNode, corner: ResizeCorner): void => {
    onSelectNodeRef.current(node.id)
    // CR-061：同 node 手势，首帧实际 resize 时 onBeginEdit（见 onPointerMove）。
    gesture.current = {
      mode: 'resize',
      startX: event.clientX,
      startY: event.clientY,
      nodeId: node.id,
      originX: node.x,
      originY: node.y,
      originWidth: node.width,
      originHeight: node.height,
      corner,
    }
    armPointer(event)
  }, [])

  const onLinkPointerDown = useCallback((event: React.PointerEvent, node: StudioCanvasNode): void => {
    // CV-038：起点锚在来源节点**右缘中点**（与落定后的正式边同锚点），
    // 而不是指针按下的位置 —— 否则起草线落定瞬间起点会跳一下。
    const anchor = sourceAnchor(node)
    const world = screenToWorld(event.clientX, event.clientY, viewRef.current.x, viewRef.current.y, viewRef.current.scale)
    gesture.current = {
      mode: 'link',
      startX: event.clientX,
      startY: event.clientY,
      sourceId: node.id,
      fromWorldX: anchor.x,
      fromWorldY: anchor.y,
    }
    armPointer(event)
    setLinkLine({ fromX: anchor.x, fromY: anchor.y, toX: world.x, toY: world.y })
  }, [])

  // REQ-036 P1：历程视图 = 只读投影。拖拽 / 缩放 / 连线手势都会写存储坐标
  // （onMoveNode / onUpdateNode / onLinkLayers）或以存储坐标画起草线，破坏
  // 自由画布 —— 历程模式下全部替换为「只保留点击选中语义」的变体。
  // P2 将把拖拽改写为 waterfallOrder 排序覆盖（方案 §4.5）。
  const onNodePointerDownWaterfall = useCallback((event: React.PointerEvent, node: StudioCanvasNode): void => {
    if (event.ctrlKey || event.metaKey) {
      waterfallClickRef.current = null
      onSelectNodeRef.current(node.id, true)
      return
    }
    onSelectNodeRef.current(node.id)
    // 只读投影不写 gesture（不拖拽 / 缩放 / 连线），但保留「单击开输入卡」：
    // 记录候选点击，由 onPointerUp 按位移阈值收口（与自由画布同语义）。
    waterfallClickRef.current = { nodeId: node.id, startX: event.clientX, startY: event.clientY, pointerId: event.pointerId }
  }, [])
  const onResizePointerDownNoop = useCallback((_event: React.PointerEvent, node: StudioCanvasNode): void => {
    onSelectNodeRef.current(node.id)
  }, [])
  const onLinkPointerDownNoop = useCallback((_event: React.PointerEvent, _node: StudioCanvasNode): void => {}, [])

  // CV-384 P0-2：pointermove 的**应用体** —— 由 moveCoalescer 每帧至多调一次
  // （详见 ../../canvas-gesture-raf.ts）。旧实现每个事件同步执行（触控板
  // 120Hz+ = 一帧多渲多 store 写）；现在事件先合并、帧回调里应用。收口语义：
  // onPointerUp / onPointerCancel 前先 flush（最后一帧坐标必须入账）；失联
  // 恢复（buttons === 0 的鼠标）留在包装器上逐事件判定。
  const applyPointerMove = (clientX: number, clientY: number): void => {
    const current = gesture.current
    if (current.mode === 'none') return
    const el = containerRef.current
    if (el === null) return
    if (current.mode === 'pan') {
      // CV-286：累计位移路径（在 startX/startY 被改写**之前**算，逐帧累加）——
      // 松手时据此区分单击（清选）与拖拽平移（不清）。见 CLICK_CLEAR_SLOP。
      current.movedDist = (current.movedDist ?? 0)
        + Math.abs(clientX - current.startX)
        + Math.abs(clientY - current.startY)
      ensureCaptured()
      panBy(clientX - current.startX, clientY - current.startY)
      current.startX = clientX
      current.startY = clientY
      return
    }
    if (current.mode === 'node' && current.nodeId !== undefined && current.originX !== undefined && current.originY !== undefined) {
      // CV-071：3px 拖拽阈值 —— 手抖未过阈值时不移动、不捕获、不入 undo。
      // 既避免双击的微小抖动产生一条空快照 + 一次写盘，也保证纯点击全程
      // 无 pointer capture（dblclick 才能落到节点上）。
      if (!current.editBegun && !exceededThreshold(clientX, clientY, current)) return
      ensureCaptured()
      // CR-061：首帧 move 前 push undo 快照（后续帧不再重复）。
      const firstMove = current.editBegun !== true
      beginEditOnce(current)
      // CV-186：**首帧真正移动**才开血缘聚光（原地点击、双击全程不压暗）。
      // 只在首帧置一次 state —— 后续帧沿用同一批 id，不必每帧造新数组。
      // 多选时整队都是「被拖节点」；单成员托盘走代理，把托盘本体一并算进来。
      if (firstMove) {
        setSpotDragIds([
          ...(current.origins !== undefined ? current.origins.map(origin => origin.id) : [current.nodeId]),
          ...(current.moveProxyId !== undefined ? [current.moveProxyId] : []),
        ])
      }
      const dx = (clientX - current.startX) / viewRef.current.scale
      const dy = (clientY - current.startY) / viewRef.current.scale
      // CV-008：多选整体移动 —— 以被按下的节点为主，snap 校正量均摊到全体。
      if (current.origins !== undefined && current.origins.length > 1) {
        const dragged = nodesRef.current.find(candidate => candidate.id === current.nodeId)
        const primary = current.origins.find(origin => origin.id === current.nodeId)
        if (dragged === undefined || primary === undefined) return
        const snapped = calculateSnap(nodesRef.current, dragged, primary.x + dx, primary.y + dy)
        const correctX = snapped.x - (primary.x + dx)
        const correctY = snapped.y - (primary.y + dy)
        for (const origin of current.origins) {
          onMoveNode(origin.id, origin.x + dx + correctX, origin.y + dy + correctY)
        }
        setGuides({
          vertical: snapped.guides.filter(guide => guide.type === 'vertical').map(guide => guide.position),
          horizontal: snapped.guides.filter(guide => guide.type === 'horizontal').map(guide => guide.position),
        })
        return
      }
      // CV-177：有代理时移动的是托盘本体（成员随 parentId 跟随），位移与
      // 直接拖成员完全等价 —— 这就是「单张时两者效果一样」的实现。
      const moveId = current.moveProxyId ?? current.nodeId
      const baseX = current.moveProxyId !== undefined ? (current.proxyOriginX ?? current.originX) : current.originX
      const baseY = current.moveProxyId !== undefined ? (current.proxyOriginY ?? current.originY) : current.originY
      const targetX = baseX + dx
      const targetY = baseY + dy
      const dragged = nodesRef.current.find(candidate => candidate.id === moveId)
      if (dragged === undefined) return
      const snapped = calculateSnap(nodesRef.current, dragged, targetX, targetY)
      onMoveNode(moveId, snapped.x, snapped.y)
      setGuides({
        vertical: snapped.guides.filter(guide => guide.type === 'vertical').map(guide => guide.position),
        horizontal: snapped.guides.filter(guide => guide.type === 'horizontal').map(guide => guide.position),
      })
      return
    }
    if (current.mode === 'resize' && current.nodeId !== undefined && current.originX !== undefined
      && current.originY !== undefined && current.originWidth !== undefined && current.originHeight !== undefined
      && current.corner !== undefined) {
      // CV-071：同 node 手势，未过阈值不动、不捕获、不入 undo。
      if (!current.editBegun && !exceededThreshold(clientX, clientY, current)) return
      ensureCaptured()
      // CR-061：首帧 resize 前 push undo 快照。
      beginEditOnce(current)
      const dx = (clientX - current.startX) / viewRef.current.scale
      const dy = (clientY - current.startY) / viewRef.current.scale
      const corner = current.corner
      const mediaAspect = lockedResizeAspect(
        nodesRef.current.find(candidate => candidate.id === current.nodeId),
        current.originWidth,
        current.originHeight,
      )
      if (mediaAspect === null) {
        // 非媒体节点：自由 resize（每条边独立）。
        let x = current.originX
        let y = current.originY
        let width = current.originWidth
        let height = current.originHeight
        if (corner.includes('e')) width = Math.max(MIN_NODE_SIZE, current.originWidth + dx)
        if (corner.includes('s')) height = Math.max(MIN_NODE_SIZE, current.originHeight + dy)
        if (corner.includes('w')) {
          width = Math.max(MIN_NODE_SIZE, current.originWidth - dx)
          x = current.originX + current.originWidth - width
        }
        if (corner.includes('n')) {
          height = Math.max(MIN_NODE_SIZE, current.originHeight - dy)
          y = current.originY + current.originHeight - height
        }
        onUpdateNode(current.nodeId, { x, y, width, height })
        return
      }
      // CV-284：媒体节点锁画面宽高比 —— 一个轴驱动、另一轴按比例派生。
      // 角点两轴都有位移时取**相对变化更大**的轴当驱动（跟手）；锚点始终是
      // 手柄的对侧（拖 e 左边不动、拖 n 下边不动，角点即对角固定）。
      const originMediaHeight = Math.max(1, current.originHeight - NODE_CHROME_HEIGHT)
      const widthFromDx = corner.includes('e') ? current.originWidth + dx : current.originWidth - dx
      const mediaFromDy = corner.includes('n') ? originMediaHeight - dy : originMediaHeight + dy
      const wantsWidth = corner.includes('e') || corner.includes('w')
      const wantsHeight = corner.includes('n') || corner.includes('s')
      let driverWidth: number
      if (wantsWidth && wantsHeight) {
        const relWidth = Math.abs(widthFromDx - current.originWidth) / current.originWidth
        const relHeight = Math.abs(mediaFromDy - originMediaHeight) / originMediaHeight
        driverWidth = relWidth >= relHeight ? widthFromDx : mediaFromDy * mediaAspect
      } else if (wantsWidth) {
        driverWidth = widthFromDx
      } else {
        driverWidth = mediaFromDy * mediaAspect
      }
      // 最小框约束：宽 ≥ MIN_NODE_SIZE；框高 ≥ MIN_NODE_SIZE ⇔ 宽 ≥ (MIN−chrome)×比例
      // （超宽比例下高度才是卡脖子的那条 —— 只夹宽会留下 48px 出头的矮条）。
      const minWidth = Math.max(MIN_NODE_SIZE, (MIN_NODE_SIZE - NODE_CHROME_HEIGHT) * mediaAspect)
      const width = Math.max(minWidth, driverWidth)
      const height = width / mediaAspect + NODE_CHROME_HEIGHT
      const x = corner.includes('w') ? current.originX + current.originWidth - width : current.originX
      const y = corner.includes('n') ? current.originY + current.originHeight - height : current.originY
      onUpdateNode(current.nodeId, { x, y, width, height })
      return
    }
    if (current.mode === 'link' && current.fromWorldX !== undefined && current.fromWorldY !== undefined) {
      ensureCaptured()
      const world = screenToWorld(clientX, clientY, viewRef.current.x, viewRef.current.y, viewRef.current.scale)
      setLinkLine({ fromX: current.fromWorldX, fromY: current.fromWorldY, toX: world.x, toY: world.y })
      // R-P0-12 二增量：拖线中高亮悬停的可落目标（与松手连线同一份命中判定）。
      setLinkTargetId(linkDropTargetAt(nodesRef.current, world, current.sourceId)?.id ?? null)
    }
  }
  // CV-384 P0-2：渲染期把最新应用体交给合并器（渲染期 ref 回填先例：
  // selectedEdgeRef.current / waterfallNodesRef.current）。
  applyPointerMoveRef.current = applyPointerMove

  const onPointerMove = (event: React.PointerEvent): void => {
    const current = gesture.current
    if (current.mode === 'none') return
    // The mouse button was released outside the surface (its pointerup never
    // reached us): end the gesture so plain hover moves never pan/drag.
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      onPointerUp(event)
      return
    }
    // CV-384 P0-2：事件先落合并器，帧回调里应用（一帧一次，取最新坐标）。
    moveCoalescerRef.current?.push({ x: event.clientX, y: event.clientY })
  }

  const onPointerUp = (event: React.PointerEvent): void => {
    // CV-384 P0-2：松手前先把待应用帧落账 —— 最后一帧坐标必须入账（拖拽终点
    // 精度），否则最后一帧的位置会丢。canvas-gesture-raf 测试钉死 flush 语义。
    moveCoalescerRef.current?.flush()
    const current = gesture.current
    // 历程模式：节点按下走只读变体（不写 gesture），单击开输入卡的收口在这里。
    // 判据与自由画布同语义：左键、同一指针、无 Ctrl/Cmd、位移 ≤ CLICK_CLEAR_SLOP。
    const waterfallClick = waterfallClickRef.current
    if (waterfallClick !== null) {
      waterfallClickRef.current = null
      if (event.button === 0 && event.pointerId === waterfallClick.pointerId
        && !(event.ctrlKey || event.metaKey)
        && Math.abs(event.clientX - waterfallClick.startX) + Math.abs(event.clientY - waterfallClick.startY) <= CLICK_CLEAR_SLOP) {
        setInputCardNodeId(waterfallClick.nodeId)
        setPromptEditNodeId(null)
      }
    }
    // CV-286（拍板②「单击空白」的字面兑现）：pan 松手且累计位移 ≤ 5px = 点击，
    // 此刻才清选 + 清边选（Ctrl/Cmd 例外与按下时代一致）。拖拽平移全程保留
    // 选区 ⇒ 工具条/输入框卡跟着节点走，不再在拖拽第一帧凭空消失。
    if (current.mode === 'pan' && (current.movedDist ?? 0) <= CLICK_CLEAR_SLOP
      && (event.button === 0 || event.button === 1)) {
      if (event.button === 0 && !(event.ctrlKey || event.metaKey)) onSelectNode(null)
      setSelectedEdge(null)
    }
    // 点中多选区成员松手 = 塌缩为单选（不再依赖 editBegun）。
    // 改前这里判 `!editBegun` —— 用户只要在节点上按住并移动 > 3px（CR-061
    // 拖拽阈值），塌缩就被跳过，选区保留为多选，于是**多选里的所有节点都
    // 持续显示选中态**。用户描述"压暗"的视觉就是由此而来：原本只想切换单
    // 选一张卡，整队卡片却都挂着红边，按 ESC / 点空白都清不干净。
    // 现在：拖动过程中整队依然一起移动（CV-008 多选整体移动未变），**松手
    // 立刻塌缩为单选**——视觉上「主卡高亮、随动卡回归」是瞬时帧，松手时已
    // 收敛回单选。
    if (current.mode === 'node' && current.collapseOnClick === true
      && current.nodeId !== undefined) {
      onSelectNode(current.nodeId)
    }
    // REQ-029 拍板④推论（CV-281 Step 2）：单击节点（无位移的干净点击）= 选中并
    // 唤起输入框卡；拖拽（editBegun）/连线/缩放不触发（分支已被上面消费）。与就地
    // 浮层互斥 —— 卡是唯一编辑面（拍板⑧），浮层让位。
    if (current.mode === 'node' && current.editBegun !== true && current.nodeId !== undefined) {
      setInputCardNodeId(current.nodeId)
      setPromptEditNodeId(null)
    }
    if (current.mode === 'link' && current.sourceId !== undefined) {
      const world = screenToWorld(event.clientX, event.clientY, viewRef.current.x, viewRef.current.y, viewRef.current.scale)
      // R-P0-12 二增量：松手命中与拖线高亮同一份判定（高亮即所得）。
      const target = linkDropTargetAt(nodesRef.current, world, current.sourceId)
      if (target !== undefined) {
        onLinkLayers([current.sourceId], target.id)
      } else if (onLinkDropEmpty !== undefined) {
        // R-P0-12：落到空白 → 弹「新建节点并连线」菜单（拖线造点）。
        onLinkDropEmpty(event.clientX, event.clientY, world.x, world.y, current.sourceId)
      }
      setSelectedEdge(null)
      setLinkLine(null)
      setLinkTargetId(null)
      onPersist()
    }
    // CR-061：只有真正位移过的 node/resize 手势才持久化；纯单击（editBegun 未置位）
    // 跳过，避免点一下写一次盘。
    if ((current.mode === 'node' || current.mode === 'resize') && current.editBegun === true) onPersist()
    setGuides({ vertical: [], horizontal: [] })
    // CV-089：拖动结束 —— 清掉主拖标记。CV-186：血缘聚光同步收档。
    setPrimaryDragId(null)
    setSpotDragIds(null)
    releasePointer()
    gesture.current = { mode: 'none', startX: 0, startY: 0 }
    // CV-384 批 2：手势态收档（滚轮去抖计时器若还挂着，回调里的 mode 守卫会放行这次回落）。
    setGesturing(false)
  }

  // CR-063：派生数组用 useMemo——nodes 引用稳定时（非拖拽的无关重渲染）不再
  // 每渲染重建，配合 CanvasEdges/CanvasNode 的 React.memo 减少不必要的重渲染。
  // BUG-020：渲染列表统一收口——visible !== false（节点级隐藏）+ 废弃节点默认
  // 隐藏（被取代 / 手动作废）。渲染、连线、minimap、镜道、聚光全部只消费本列表；
  // 数据层不删不改，开关打开即整体回显。
  const deprecatedCount = useMemo(() => nodes.filter(isDeprecatedNode).length, [nodes])
  // REQ-040 B：waterfallOn 提前声明（visibleNodes 的历程分支要用）。
  const waterfallOn = view.waterfall === true
  const visibleNodes = useMemo(
    () => nodes.filter(node => node.visible !== false
      // 2026-12-21：agent 自检评审图（抽帧评审 / 评审大图）永不展示给用户（存量也过滤）。
      && !isAgentReviewNode(node)
      && !isShotCoverNode(node)
      // REQ-040 B：历程模式**不在此过滤**废弃节点——它们要进布局函数参与版本
      // 堆栈折叠（foldSuperseded），折叠与否由 showDeprecated 开关决定
      // （关 = 折叠成角标，开 = 平铺回显旧行为）；自由画布维持 BUG-020 原口径。
      && (waterfallOn || showDeprecated || !isDeprecatedNode(node))),
    [nodes, showDeprecated, waterfallOn],
  )
  const ordered = useMemo(() => [...visibleNodes].sort(compareNodes), [visibleNodes])
  // REQ-036：历程瀑布流 —— view.waterfall 开启时，节点按 `computeWaterfallLayout`
  // 的**运行时投影**渲染（boxes 替换 x/y/width/height），绝不写回 store、绝不落盘；
  // 关闭时走原路径（waterfallNodes === ordered，引用不变，CanvasNode memo 不破）。
  // 文本类 / 辅助卡的显隐在布局函数内按开关过滤（waterfallShowText 拍板默认隐藏）。
  // REQ-040 A：缩略盒档位 —— 进入历程视图时按视口像素宽定档一次（进入时定档，
  // resize 不重排，避免拖窗口时布局反复跳动）；缺省 360 = 旧行为。
  const [wfThumb, setWfThumb] = useState(360)
  // 2026-12-24：八节历程视图的折叠态 —— 创意/其他默认只留节头，点节头展开；
  // 定妆节也可整节收起（四视图/竖图已固定格高，不拉长整页）。
  const [wfCollapsedStages, setWfCollapsedStages] = useState<ReadonlySet<WaterfallStage>>(() => new Set(WF_DEFAULT_COLLAPSED))
  const toggleWaterfallSection = useCallback((stage: WaterfallStage): void => {
    if (!WF_COLLAPSIBLE_STAGES.has(stage)) return
    setWfCollapsedStages((prev) => {
      const next = new Set(prev)
      if (next.has(stage)) next.delete(stage)
      else next.add(stage)
      return next
    })
  }, [])
  // REQ-040 B：版本堆栈浮层 —— 展开某张卡名下的被折叠历史（键 = 链尾节点 id）。
  const [stackNodeId, setStackNodeId] = useState<string | null>(null)
  useEffect(() => {
    if (!waterfallOn) return
    const el = containerRef.current
    if (el === null) return
    setWfThumb(thumbWidthFromViewport(el.clientWidth))
  }, [waterfallOn])
  // REQ-041：有可播段产物的 ref 集合 —— 布局函数据此在「视频」位放一格段产物。
  // 清单未到 / 没渲过段 ⇒ 空集 ⇒ 行形态与改前完全一致（不凭空造空格）。
  const segmentRefsWithMedia = useMemo(
    () => new Set(segmentMediaByRef?.keys() ?? []),
    [segmentMediaByRef],
  )
  const waterfallLayout = useMemo(
    () => (waterfallOn
      ? computeWaterfallLayout(visibleNodes, {
        showText: view.waterfallShowText === true,
        showAuxiliary: showAuxiliaryProp,
        thumbWidth: wfThumb,
        // REQ-040 B：默认折叠被取代链（干净画布只显当前生效版本）；「显示废弃
        // 素材」开关打开时关闭折叠（平铺回显旧行为）。
        foldSuperseded: !showDeprecated,
        // REQ-041：段产物自成一格（一行一镜的「视频」位）。
        segmentRefsWithMedia,
        // 2026-12-24：八节折叠（分镜节不受影响）。
        collapsedStages: wfCollapsedStages,
      })
      : null),
    [waterfallOn, visibleNodes, view.waterfallShowText, showAuxiliaryProp, wfThumb, showDeprecated, segmentRefsWithMedia, wfCollapsedStages],
  )
  const waterfallNodes = useMemo(() => {
    if (waterfallLayout === null) return ordered
    const projected: StudioCanvasNode[] = []
    for (const node of ordered) {
      const box = waterfallLayout.boxes.get(node.id)
      if (box !== undefined) projected.push({ ...node, x: box.x, y: box.y, width: box.width, height: box.height })
    }
    return projected
  }, [waterfallLayout, ordered])
  // REQ-036 一行一镜（2026-11-24）：「分镜 8/8」的 8 是**节点数**，与故事板里的
  // 「分镜」= 场数不同口径，会被读成「8 个分镜」。计数文案改双口径：镜数 = 托盘数
  // （渲染层从 trays 派生，布局输出契约不加字段），卡数 = 节内节点数。
  const waterfallShotCount = waterfallLayout?.trays.length ?? 0
  /**
   * REQ-041 后续（2026-11-25）：镜号 → 托盘（拿该镜的分镜卡 id）。
   *
   * 片段格不是节点，点它时要落到「这一镜的分镜卡」上 —— 选中、工具条、引用
   * 三条都走那张卡，格本身只是它的画面。映射只建一次，别在渲染循环里 find。
   */
  const waterfallTrayByShot = useMemo(
    () => new Map((waterfallLayout?.trays ?? []).map(tray => [tray.shot, tray] as const)),
    [waterfallLayout],
  )
  /**
   * 自由画布的段产物虚拟格（2026-11-25 用户要求与历程视图一致）。
   *
   * 历程视图由布局函数直接产出 segmentCells；自由画布没有布局投影，所以在渲染侧
   * 按**当前坐标**现算落点（同一份纯函数，见 canvas-view.computeShotSegmentSlots）。
   * 只在非历程模式算 —— 两个视图同时画会出现两张同 ref 的格。
   */
  const freeSegmentSlots = useMemo(
    () => (waterfallOn ? [] : computeShotSegmentSlots(visibleNodes, segmentRefsWithMedia)),
    [waterfallOn, visibleNodes, segmentRefsWithMedia],
  )
  // ref 容器与 layoutTargets 在上方（viewRef 旁）声明 —— 这里只做渲染期回填。
  waterfallNodesRef.current = waterfallNodes
  // REQ-036 P1：进入历程视图时适配一次内容（投影盒为界）；退出不劫持视口，
  // 用户回自由画布看到的是离开时的位置。
  // 2026-12-23：首次挂载不自动适配（有存档视口就用存档，无存档由 StudioFrame
  // 的首次适配收口），只在用户主动切换视图时适配一次 —— 避免打开项目时画布
  // 自己跳/缩。
  const waterfallFitRef = useRef(waterfallLayout)
  waterfallFitRef.current = waterfallLayout
  const waterfallFitMountedRef = useRef(false)
  useEffect(() => {
    if (!waterfallFitMountedRef.current) {
      waterfallFitMountedRef.current = true
      return
    }
    if (!waterfallOn) return
    const layout = waterfallFitRef.current
    if (layout === null || layout.boxes.size === 0) return
    const el = containerRef.current
    if (el === null) return
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const box of layout.boxes.values()) {
      minX = Math.min(minX, box.x)
      minY = Math.min(minY, box.y)
      maxX = Math.max(maxX, box.x + box.width)
      maxY = Math.max(maxY, box.y + box.height)
    }
    const result = computeFitView({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, { width: el.clientWidth, height: el.clientHeight })
    onViewChangeRef.current({ x: result.x, y: result.y, scale: result.scale })
  }, [waterfallOn])
  // CV-224 镜位框：`computeShotLanes` 只告诉我们「哪些节点属于同一个镜」（与整理布局
  // **同一份**镜号传播），框的几何由根级 `computeShotBoxes` 按节点**当前的坐标**现算 ——
  // 若用布局算出的整理后坐标，用户还没点整理布局时，框就会画在空地上（节点还在原处）。
  // CV-511：框的几何从本文件搬到 `canvas-view.ts`，好让「相邻框不重叠」成为一条
  // **可单测的不变式** —— 此前框的几何只在 client 里，CV-469 引入的 24px 恒定重叠
  // 两个月没人能测出来，只能等用户截图撞上。
  const shotLanes = useMemo(
    () => computeShotBoxes(computeShotLanes(visibleNodes), visibleNodes, freeSegmentSlots),
    [visibleNodes, freeSegmentSlots],
  )
  // CV-177：托盘的成员数（头部抓取带上报「几张」）。没有组时这张表是空的，
  // 普通项目零开销。
  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>()
    if (!visibleNodes.some(node => node.kind === 'group')) return counts
    for (const node of visibleNodes) {
      if (node.parentId === undefined) continue
      counts.set(node.parentId, (counts.get(node.parentId) ?? 0) + 1)
    }
    return counts
  }, [visibleNodes])

  // CV-186：血缘聚光回归 —— 但**只在拖动中**、且按血缘距离分三档（直接血缘亮 /
  // 隔一层中间档 / 更远与无关压暗）。DD-03 原版是「单击选中就压暗其余全部」，
  // 实测在真画布上平均压暗 68%、53 个拖动目标里 39 个超过 70%，用户读到的是
  // 「一选就暗一片、松手也不恢复」。距离分档与两道安全阀见 canvas-lineage.ts。
  //
  // 依赖只有 visibleNodes 与手势状态：没有拖动时 spotDragIds 为 null，
  // spotlight.active 为 false，全部节点停在亮档（无关重渲染零成本）。
  const spotlight = useMemo(
    () => canvasSpotlight(visibleNodes, spotDragIds ?? []),
    [visibleNodes, spotDragIds],
  )

  // A-2 步骤二：边视口裁剪的世界坐标框 —— 屏幕可视区反算（world = (screen − view) / scale）
  // 再按屏幕余量放宽。拖拽期间 view/surfaceSize 都不变 → 引用稳定，CanvasEdges
  // 侧不因它多渲染；平移/缩放每帧变，但那本来就是全量重画的帧。
  // CV-384：口径抽进 canvas-cull.ts —— 连线裁剪与节点 B 案兜底（React 条件挂载）
  // 共用一份实现，纯函数有单测盯着。
  const edgeViewport = useMemo(() => {
    if (surfaceSize.width <= 0 || surfaceSize.height <= 0) return undefined
    return viewportWorldRect(
      { x: view.x, y: view.y, scale: view.scale },
      { width: surfaceSize.width, height: surfaceSize.height },
      EDGE_CULL_MARGIN_PX,
    )
  }, [view.x, view.y, view.scale, surfaceSize.width, surfaceSize.height])

  /**
   * 就近工具条的目标节点 —— 只有「单选一个可见节点、且没有指针按在节点上」时才出现。
   *
   * 多选时不出：整队拖动与「这一张要不要重试」在同一帧里是两种解释，工具条浮在
   * 哪一张上都会读错（React Flow 的 NodeToolbar 默认也只在单选时可见）。
   * `primaryDragId` 而不是 `spotDragIds`：前者在 pointerdown 就置位，后者要等真正
   * 位移 —— 用后者会出现「按住节点停一下，工具条从手指底下长出来」。
   */
  const actionBarNode = useMemo(() => {
    if (selectedNodeIds.length !== 1 || primaryDragId !== null) return null
    const target = selectedNodeIds[0]
    if (target === undefined) return null
    // REQ-036：历程模式下就近工具条锚到**投影节点**（waterfallNodes 关闭时 ===
    // ordered，成员与 visibleNodes 相同，行为不变）。
    return waterfallNodes.find(node => node.id === target) ?? null
  }, [selectedNodeIds, primaryDragId, waterfallNodes])

  /**
   * REQ-041：工具条要「这张分镜卡当前这一段」的 URL。段不是节点产物（不写
   * `node.url`，见 §9.7 不写画布），URL 只在清单里 —— 取法与 CanvasNode 同一份
   * Map（同一 ref、同一 `?v=`），不另拼一份规则，避免卡上与浮层播的不是同一版。
   */
  const actionBarSegmentUrl = actionBarNode === null || actionBarNode.segmentRef === undefined
    ? undefined
    : segmentMediaByRef?.get(actionBarNode.segmentRef)
  /**
   * REQ-041 后续：工具条锚点从分镜卡让到**片段格**。
   *
   * 只有「选中的是一张有段产物的分镜卡、且这一格真的在布局里」时才换锚 ——
   * 其余情况（普通文本卡 / 视频卡 / 自由画布）锚点保持节点自身，行为不变。
   * 片段设成虚拟格后，按钮就落在用户正在看的画面上，而不是左边文本卡的下方。
   */
  const actionBarAnchorBox = useMemo(() => {
    if (actionBarNode === null) return undefined
    const ref = actionBarNode.segmentRef
    if (ref === undefined) return undefined
    // 历程视图：布局函数给的段产物格；自由画布：渲染侧现算的虚拟格。
    if (waterfallOn) return waterfallLayout?.segmentCells.find(cell => cell.ref === ref)?.box
    return freeSegmentSlots.find(slot => slot.ref === ref)?.box
  }, [waterfallOn, waterfallLayout, actionBarNode, freeSegmentSlots])

  // REQ-003 Step 2：就地提示词编辑（原浮层）。存 **id** 而不是节点快照 —— 提交后节点
  // 对象会换，编辑面必须跟着最新值走（否则刚保存的内容会被旧快照顶回去）。
  // CV-272：受控 / 非受控两用 —— 宿主（StudioFrame）持有状态时，右键菜单
  // 「修改提示词」与工具条「改提示词」走**同一条** id 通路；宿主未接（既有测试 /
  // 预览台直接挂画布）回落内部状态，行为不变。
  const [uncontrolledPromptEditId, setUncontrolledPromptEditId] = useState<string | null>(null)
  const promptEditNodeId = promptEditNodeIdProp !== undefined ? promptEditNodeIdProp : uncontrolledPromptEditId
  const setPromptEditNodeId = onPromptEditNodeIdChange ?? setUncontrolledPromptEditId
  // REQ-003 F5 同款：宿主 id 的关闭时机 —— 节点被删或选中移走（点空白 / 点了别的节点）。
  useEffect(() => {
    if (promptEditNodeId === null) return
    const alive = nodes.some(node => node.id === promptEditNodeId)
    if (!alive || selectedNodeId !== promptEditNodeId) setPromptEditNodeId(null)
  }, [promptEditNodeId, nodes, selectedNodeId])

  // REQ-029（CV-281 Step 2）：节点输入框卡 —— 单击节点唤起（拍板④推论）。
  const [inputCardNodeId, setInputCardNodeId] = useState<string | null>(null)
  useEffect(() => {
    if (inputCardNodeId === null) return
    const alive = nodes.some(node => node.id === inputCardNodeId)
    if (!alive || selectedNodeId !== inputCardNodeId) setInputCardNodeId(null)
  }, [inputCardNodeId, nodes, selectedNodeId])
  // REQ-029 拍板⑧（CV-281 Step 5）：输入框卡成为**唯一编辑面** —— 就地浮层退役，
  // 宿主经 promptEditNodeId（CV-272 两入口）打开的也走本卡（两路 id 并一个口径）。
  const cardNodeId = inputCardNodeId ?? promptEditNodeId ?? null
  // 2026-12-23：图片卡片三形态（完整编辑 / 四视图轻量 / 交给 agent）——
  // 形态判据在根级纯函数 imageCardModeOf，这里只落「编辑卡手动切 agent」这一态。
  const [agentModeNodeId, setAgentModeNodeId] = useState<string | null>(null)
  useEffect(() => { setAgentModeNodeId(null) }, [cardNodeId])
  const cardNode = useMemo(
    () => {
      const found = cardNodeId === null ? null : nodes.find(node => node.id === cardNodeId) ?? null
      // 2026-12-23：手动素材不再过滤出卡 —— 由卡片形态分流（无提示词的图片走
      // 「交给 agent 处理」卡，仍不弹提示词编辑卡）。三条开卡入口都汇到 cardNodeId。
      if (found === null) return null
      // 2026-12-24：弹卡只服务媒体节点（图片 / 视频 / 音频各有专属卡）。文本类
      // （text / sticky / prompt）与托盘（group）没有编辑卡，单击只选中 —— 否则会
      // 落进 NodeInputCard 的图片形态兜底，显示成「导入素材 · 图片」且控件全无效。
      if (found.kind !== 'image' && found.kind !== 'video' && found.kind !== 'audio') return null
      // REQ-036：历程模式下输入框卡锚到**投影节点**（存储节点查不到布局坐标）。
      if (waterfallLayout === null) return found
      const box = waterfallLayout.boxes.get(found.id)
      return box !== undefined ? { ...found, x: box.x, y: box.y, width: box.width, height: box.height } : found
    },
    [nodes, cardNodeId, waterfallLayout],
  )

  /**
   * CV-184：把指定节点带进视野（只平移，不改缩放）。
   *
   * 生成产物落在视野外时，「画布一动不动」会被读成「点了没反应 / 是不是失败了」。
   * 这里只做最小位移（revealOffsetOf 保证），并且**不抢正在进行的拖拽/框选** ——
   * 手势是一次连续操作，中途被平移会直接打乱它。
   */
  const revealNodes = useCallback((ids: readonly string[]): void => {
    const el = containerRef.current
    if (el === null || ids.length === 0) return
    if (gesture.current.mode !== 'none') return
    // REQ-036：历程模式下按投影盒带进视野（存储坐标 ≠ 屏幕上的布局位置）。
    const targets = layoutTargets().filter(node => ids.includes(node.id))
    if (targets.length === 0) return
    // BUG-020：从图层面板等入口「带进视野」的若是被隐藏的废弃节点，先自动打开
    // 显示开关——否则视野平移过去只能看到空白，入口和画布互相矛盾。（deps 保持
    // 空：setter 幂等，已开启时同值 bailout，不依赖闭包里的开关现值。）
    if (targets.some(isDeprecatedNode)) setShowDeprecated(true)
    const bounds = contentBounds(targets)
    if (bounds === null) return
    const current = viewRef.current
    const delta = revealOffsetOf(bounds, current, { width: el.clientWidth, height: el.clientHeight })
    if (delta.dx === 0 && delta.dy === 0) return
    onViewChangeRef.current({
      x: current.x + delta.dx,
      y: current.y + delta.dy,
      scale: current.scale,
    })
  }, [])

  /** 2026-12-23：四视图卡「来源图片」行 —— 选中 + 带进视野 + 打开来源节点的卡。 */
  const handleOpenCardSource = useCallback((id: string): void => {
    onSelectNode(id)
    setInputCardNodeId(id)
    setPromptEditNodeId(null)
    revealNodes([id])
  }, [onSelectNode, revealNodes, setPromptEditNodeId])

  /**
   * CV-284：带进视野 —— 装得下就照旧平移（revealNodes），装不下改走
   * `computeFitView` 缩放。自然像素规则下新到的 1080p 节点比视口还大，
   * 纯平移只能露一角，用户会把「没看到全图」读成「点了没反应」。
   */
  const revealNodesOrFit = useCallback((ids: readonly string[]): void => {
    const el = containerRef.current
    if (el === null || ids.length === 0) return
    if (gesture.current.mode !== 'none') return
    // REQ-036：历程模式下按投影盒带进视野（存储坐标 ≠ 屏幕上的布局位置）。
    const targets = layoutTargets().filter(node => ids.includes(node.id))
    if (targets.length === 0) return
    if (targets.some(isDeprecatedNode)) setShowDeprecated(true)
    const bounds = contentBounds(targets)
    if (bounds === null) return
    const viewport = { width: el.clientWidth, height: el.clientHeight }
    if (fitsViewport(bounds, viewRef.current, viewport)) {
      revealNodes(ids)
      return
    }
    fitToBounds(bounds)
  }, [revealNodes, fitToBounds])

  // REQ-040 A：阶段 chips 跳转 —— 把对应节带进视野。锚点取节的第一个节点
  // （分镜节 = 第一个托盘的卡）：整节往往比视口高，fit 整节会缩得过小，
  // 对锚点 reveal/fit 的落点就是节头附近，符合「跳到这一节」的读法。
  const handleRevealSection = useCallback((stage: WaterfallStage): void => {
    const layout = waterfallFitRef.current
    const section = layout?.sections.find(item => item.stage === stage)
    if (layout === null || layout === undefined || section === undefined) return
    // 折叠节没有节点盒：直接对节头区域适配；展开节仍取第一个可见节点作锚点。
    const anchor = section.nodeIds.find(id => layout.boxes.has(id))
    if (anchor !== undefined) revealNodesOrFit([anchor])
    else fitToBounds(section.box)
  }, [fitToBounds, revealNodesOrFit])

  // REQ-040 B：版本堆栈角标点击 —— 打开历史浮层（数据 = stacks.get(链尾 id)）。
  const handleOpenStack = useCallback((node: StudioCanvasNode): void => {
    setStackNodeId(node.id)
  }, [])

  // REQ-040 C：卡面「改提示词」—— 与就近工具条 / 右键菜单打开**同一个**输入卡
  // （CV-272 两入口统一 id 通路的延续）；「重新生成」直接透传 onRetry（判据在
  // CanvasNode 侧复用 isReplayable，不另写一套）。
  const handleQuickEditPrompt = useCallback((node: StudioCanvasNode): void => {
    setInputCardNodeId(node.id)
    setPromptEditNodeId(null)
  }, [])

  // REQ-040 A：「跟随新产出」自动滚动已下线（2026-12-23 用户拍板：生成开始/落地都
  // 不得自动平移/缩放画布，视口只响应用户主动操作）。

  // Expose zoom actions (incl. keyboard-driven zoomBy/fit/reset) to the frame.
  useImperativeHandle(ref, () => ({ zoomBy, fitToContent, zoomToSelection, resetZoom, revealNodes, revealNodesOrFit, viewportSize }), [zoomBy, fitToContent, zoomToSelection, resetZoom, revealNodes, revealNodesOrFit, viewportSize])

  return (
    <div
      className={gesturing ? 'csCanvasSurface csCanvasGesturing' : 'csCanvasSurface'}
      ref={containerRef}
      onPointerDown={onSurfacePointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      // CV-016：右键空白处弹菜单（节点自身的 contextmenu 会 stopPropagation，
      // 不会走到这里）；edge/minimap 等浮层右键也归入空白处理。
      onContextMenu={event => {
        event.preventDefault()
        const world = screenToWorld(event.clientX, event.clientY, viewRef.current.x, viewRef.current.y, viewRef.current.scale)
        onBlankContextMenu(event.clientX, event.clientY, world.x, world.y)
      }}
      // CV-286（推翻 REQ-029 拍板①「双击空白 = 复位 100%」）：**双击空白 =
      // 无操作**。旧出口 resetZoom 钉死世界原点，跟点击位置无关 ⇒ 双击哪儿
      // 画布都跳到同一处（用户验收反馈）；image/video 双击改走节点级
      // onCenterNode（节点居中 + 100%），适配视野仍走角落控件/工具栏。
      // CV-169：**pointercancel 必须有收口**。指针被系统夺走时（触控手势接管、
      // 拖拽中又按下右键、起手元素被移除等）浏览器只发 pointercancel，**不会再补
      // pointerup** —— 从前这里没有分支，手势就永远停在 'node'/'resize'：
      // primaryDragId 不清（被拖那张卡一直挂着「主选中」加粗环）、光标停在
      // grabbing、后续 pointermove 继续按上个手势改坐标。用户视角正是
      // 「鼠标松开了，画面没有恢复」。drop 与 pointerup 同款，位移过的手势照样落盘。
      onPointerCancel={() => {
        // CV-384 P0-2：cancel 有自己的收口（不走 onPointerUp）—— 待应用帧同样先落账。
        waterfallClickRef.current = null
        moveCoalescerRef.current?.flush()
        const current = gesture.current
        if (current.mode === 'link') { setLinkLine(null); setLinkTargetId(null) }
        if ((current.mode === 'node' || current.mode === 'resize') && current.editBegun === true) onPersist()
        setGuides({ vertical: [], horizontal: [] })
        setPrimaryDragId(null)
        setSpotDragIds(null)
        releasePointer()
        gesture.current = { mode: 'none', startX: 0, startY: 0 }
        setGesturing(false)
      }}
      onPointerLeave={() => {
        // 离开画布：单击候选作废（松手在画布外不该补开输入卡）。
        waterfallClickRef.current = null
        if (gesture.current.mode === 'link') {
          // CR-064：link 模式拖出画布直接取消起草线——伪造 pointerup 的
          // (0,0) 坐标会算出画布原点附近的错误落点，可能误连到无关节点。
          setLinkLine(null)
          setLinkTargetId(null)
          releasePointer()
          gesture.current = { mode: 'none', startX: 0, startY: 0 }
          return
        }
        if (gesture.current.mode !== 'none') {
          onPointerUp(new MouseEvent('pointerup') as unknown as React.PointerEvent)
        }
      }}
      style={{
        backgroundPosition: `${view.x}px ${view.y}px`,
        backgroundSize: `${40 * view.scale}px ${40 * view.scale}px`,
      }}
    >
      <div
        className={waterfallOn ? 'csCanvasLayer csWaterfall' : 'csCanvasLayer'}
        // CV-384 批 3：世界层用 translate3d 提升（3D 变换强制成层，平移仍是纯
        // 合成更新）—— 不写 will-change：那会被 cc 当「可能动画」信号把光栅刻度
        // 钉在高处，低倍率（可见世界面积最大）时瓦片需求爆炸。
        style={{ transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`, transformOrigin: '0 0' }}
      >
        {/* CV-224 镜位框：画在最底层（DOM 首位），所以它只当背景带、不遮节点。
            用分镜的语义色（琥珀，与 storyboard 血缘边同源）而不是 demo 里的蓝。
            `pointerEvents: none` 是必须的 —— 否则整片框会吃掉画布的拖拽与框选。
            CV-252：「镜 N」chip 不在这里渲染 —— 框是背景层，框里的 chip 会被
            不透明卡片盖掉下半截；chip 统一在节点之后的最顶层单独画（见下）。 */}
        {/* REQ-036：历程模式下镜位框退场（托盘框取而代之，见下）。 */}
        {!waterfallOn && shotLanes.map((lane) => (
          <div
            key={`shot-lane-${lane.shot}`}
            aria-hidden
            style={{
              position: 'absolute',
              left: lane.x,
              top: lane.y,
              width: lane.width,
              height: lane.height,
              // 描边与圆角按屏幕尺寸恒定（同 CanvasEdges 的规矩）：画布缩到 27% 时
              // 若按画布空间画 1.8px，屏幕上只剩 0.5px —— 框就白做了。
              border: `${1.8 / view.scale}px solid rgba(245,158,11,.5)`,
              borderRadius: 10 / view.scale,
              background: 'rgba(245,158,11,.06)',
              pointerEvents: 'none',
            }}
          />
        ))}
        {/* REQ-036：历程托盘框 —— 每镜一个容器（分镜卡 = 头部锚点），品牌绿区分
            自由画布的琥珀镜位框。纯视觉：不创建 group 节点、不写 parentId。
            REQ-040 A：边色按托盘状态分流 —— 有失败 = 红、生成中 = 亮绿，其余恒绿。 */}
        {waterfallOn && waterfallLayout?.trays.map(tray => (
          <div
            key={`wf-tray-${tray.shot}`}
            aria-hidden
            style={{
              position: 'absolute',
              left: tray.box.x,
              top: tray.box.y,
              width: tray.box.width,
              height: tray.box.height,
              border: `${1.6 / view.scale}px solid ${trayBorderColor(tray.stats)}`,
              borderRadius: 12 / view.scale,
              background: 'rgba(15,220,120,.045)',
              pointerEvents: 'none',
            }}
          />
        ))}
        {/* REQ-036：历程节头 —— 每节的名称 + 计数，画布空间定位、字号按屏幕
            恒定（除以 scale）。REQ-040 A：计数改 done/total 口径并追加生成中 /
            失败徽标（推进过程在画布上直接可读）。2026-12-24：可折叠节头可点击展开/收起。 */}
        {waterfallOn && waterfallLayout?.sections.map(section => {
          const collapsible = WF_COLLAPSIBLE_STAGES.has(section.stage)
          return (
            <div
              key={section.stage}
              style={{
                position: 'absolute',
                left: section.box.x,
                top: section.box.y + 6,
                /* 节头字号屏幕恒定（÷scale），但布局预留的节头区是**画布空间**的
                   SECTION_HEAD_H=56 —— 缩小画布后 ÷scale 会让画布空间字号膨胀
                   （scale 0.25 → 68px）压进节点区被盖住。钳到「预留高 − 上下边距」，
                   既不越界，缩放时仍保持「尽量大」的屏幕可读性。 */
                fontSize: Math.min(17 / view.scale, SECTION_HEAD_H - 12),
                fontWeight: 600,
                /* 2026-12-14：此前写死白字+黑阴影，只按深色画布设计 —— 浅色轨
                   画布是 #EFEFF4，白字糊在浅底上完全读不出「分镜 N 镜·M 卡」。
                   改走宿主 label-primary：浅色=深灰、深色=近白，随主题自动反转。
                   阴影同理改为随主题的描边色，浅色轨不再有黑边。 */
                color: 'var(--dsw-alias-label-primary)',
                textShadow: '0 1px 2px var(--dsw-alias-bg-layer-1)',
                whiteSpace: 'nowrap',
                pointerEvents: collapsible ? 'auto' : 'none',
                cursor: collapsible ? 'pointer' : undefined,
                userSelect: collapsible ? 'none' : undefined,
              }}
              role={collapsible ? 'button' : undefined}
              tabIndex={collapsible ? 0 : undefined}
              aria-expanded={collapsible ? !section.collapsed : undefined}
              aria-hidden={collapsible ? undefined : true}
              onPointerDown={collapsible ? (event) => { event.stopPropagation() } : undefined}
              onPointerUp={collapsible ? (event) => { event.stopPropagation() } : undefined}
              onClick={collapsible ? (event) => { event.stopPropagation(); toggleWaterfallSection(section.stage) } : undefined}
              onKeyDown={collapsible ? (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                toggleWaterfallSection(section.stage)
              } : undefined}
            >
              {section.stage === 'shots'
                ? uiT('surfaceSectionTitle', { title: section.title, shots: waterfallShotCount, cards: section.stats.total })
                : uiT('surfaceSectionDone', { title: section.title, done: section.stats.done, total: section.stats.total })}
              {section.stats.running > 0 ? uiT('surfaceRunningChip') : ''}
              {section.stats.failed > 0 ? uiT('surfaceFailedChip', { count: section.stats.failed }) : ''}
              {collapsible ? (section.collapsed ? ' ▸' : ' ▾') : ''}
            </div>
          )
        })}
        {!waterfallOn && (
          <CanvasEdges
            nodes={visibleNodes}
            selectedNodeIds={selectedNodeIds}
            scale={view.scale}
            selectedEdge={selectedEdge}
            onEdgeSelect={handleEdgeSelect}
            {...(edgeViewport !== undefined ? { viewport: edgeViewport } : {})}
          />
        )}
        {guides.vertical.map(position => (
          <div key={`gv-${position}`} className="csGuide csGuideVertical" style={{ left: position }} />
        ))}
        {guides.horizontal.map(position => (
          <div key={`gh-${position}`} className="csGuide csGuideHorizontal" style={{ top: position }} />
        ))}
        {/* REQ-036：历程模式下渲染**投影节点**（waterfallNodes），交互语义不变，
            拖拽/缩放/连线手势替换为只读变体（见 onNodePointerDownWaterfall）。
            REQ-040 B/C：历程模式附加版本堆栈角标（B）与卡面高频操作（C）——
            多选不出卡面钮（「这一张要不要重试」与整队动作是两种解释，与就近
            工具条同一守卫口径）。 */}
        {(waterfallOn ? waterfallNodes : ordered).map(node => {
          const shotIndex = shotIndexOf?.get(node.id)
          const tier = spotlightTierOf(spotlight, node.id)
          // REQ-040 B：链尾名下的被折叠历史数（fold 关闭时 stacks 恒空 → 不出角标）。
          const stack = waterfallOn ? waterfallLayout?.stacks.get(node.id) : undefined
          return (
            <CanvasNode
              key={node.id}
              node={node}
              selected={selectedNodeIds.includes(node.id)}
              // 档位继承（2026-10-27）：与输入卡同一份参数 —— 角标与 chip 不许各算一遍。
              {...(resolutionInheritByKind[node.kind === 'video' ? 'video' : 'image'] !== undefined
                ? { resolutionInherit: resolutionInheritByKind[node.kind === 'video' ? 'video' : 'image'] }
                : {})}
              // CV-089：主被拖节点标记 —— 多选拖拽时区分「按下那个」与「随从」，
              // 主节点拿到 csNodePrimary（更粗描边 + z-index 上抬）。
              primary={node.id === primaryDragId}
              // CV-384 P0-1：拖拽中的节点（主拖 + 随从 + 托盘代理）才提升合成层 ——
              // R-P0-12 纪律：不参与的节点不传，props 全等，memo 不破。
              {...(spotDragIds?.includes(node.id) === true ? { dragging: true } : {})}
              // CV-186：拖动中的血缘明度档位（亮档整条不传，props 保持干净）。
              {...(tier !== undefined ? { tier } : {})}
              // R-P0-12 二增量：拖线悬停的可落目标（同亮档约定：false 不传，
              // 未参与拖线的节点 props 全等，memo 生效）。
              {...(node.id === linkTargetId ? { linkTarget: true } : {})}
              {...(shotIndex !== undefined ? { shotIndex } : {})}
              // CV-177：只有托盘需要成员数（一张还是多张决定拖动语义的读法）。
              {...(node.kind === 'group' ? { groupCount: groupCounts.get(node.id) ?? 0 } : {})}
              onNodePointerDown={waterfallOn ? onNodePointerDownWaterfall : onNodePointerDown}
              onResizePointerDown={waterfallOn ? onResizePointerDownNoop : onResizePointerDown}
              onLinkPointerDown={waterfallOn ? onLinkPointerDownNoop : onLinkPointerDown}
              onCenterNode={centerNode}
              onRenameSubmit={onRename}
              onTextSubmit={onNodeTextSubmit}
              onOpenDetail={onNodeOpenDetail}
              {...(onNodeOpenPlayback !== undefined ? { onOpenPlayback: onNodeOpenPlayback } : {})}
              {...(onNodeOpenWebPage !== undefined ? { onOpenWebPage: onNodeOpenWebPage } : {})}
              onContextMenu={onContextMenu}
              onRetry={onRetry}
              {...(stack !== undefined && stack.count > 0 ? { stackCount: stack.count, onOpenStack: handleOpenStack } : {})}
              {...(waterfallOn && selectedNodeIds.length <= 1 ? { showQuickActions: true, onQuickEditPrompt: handleQuickEditPrompt } : {})}
              {...(waterfallOn && selectedNodeIds.length <= 1 && onRetry !== undefined ? { onQuickRetry: onRetry } : {})}
              {...(onMediaNatural !== undefined ? { onMediaNatural } : {})}
              {...(props.queueNote != null ? { queueNote: props.queueNote } : {})}
            />
          )
        })}
        {/* REQ-041：段产物格 —— 一行一镜里「视频」位上的那一屏。
            它不是节点（清单按 ref 派生、不落画布），所以单独一层渲染：
            只读、悬停静音播、双击开播放浮层。布局已把格位算进 boxes /
            trays[].nodeIds，这里只是把格子画出来 —— 行框、镜位 chip、
            折行都不需要知道它是不是节点。 */}
        {waterfallOn && waterfallLayout?.segmentCells.map(cell => {
          const url = segmentMediaByRef?.get(cell.ref)
          if (url === undefined) return null
          // 选中态跟着**这一镜的分镜卡**走（片段格自己没有节点身份）；
          // 点格 = 选中该卡 → 工具条随即让到本格上沿。
          const cardId = waterfallTrayByShot.get(cell.shot)?.cardId
          return (
            <SegmentCell
              key={cell.id}
              box={cell.box}
              shot={cell.shot}
              url={url} overrideCount={props.segmentOverrideByRef?.get(cell.ref) ?? 0}
              selected={cardId !== undefined && selectedNodeIds.includes(cardId)}
              {...(cardId !== undefined ? { onSelect: () => { onSelectNode(cardId) } } : {})}
              onOpen={() => { onOpenSegmentPlayback?.(cell.ref, cell.shot) }}
            />
          )
        })}
        {/* 2026-11-25：自由画布也画「片段」格 —— 用户要求与历程视图一致。
            它同样不是节点（不落盘、不进 positions），位置由
            computeShotSegmentSlots 按当前坐标现算；点它 = 选中该镜的分镜卡，
            工具条随之锚到这一格上沿。 */}
        {!waterfallOn && freeSegmentSlots.map(slot => {
          const url = segmentMediaByRef?.get(slot.ref)
          if (url === undefined) return null
          return (
            <SegmentCell
              key={`free-seg-${slot.shot}`}
              box={slot.box}
              shot={slot.shot}
              url={url} overrideCount={props.segmentOverrideByRef?.get(slot.ref) ?? 0}
              selected={selectedNodeIds.includes(slot.cardId)}
              onSelect={() => { onSelectNode(slot.cardId) }}
              onOpen={() => { onOpenSegmentPlayback?.(slot.ref, slot.shot) }}
            />
          )
        })}
        {/* CV-252：「镜 N」chip 独立成层、画在节点**之后**（层内最顶）。
            历史教训：chip 原先放在背景框里，反缩放（屏幕恒定可读）与画布坐标的
            固定框头互相矛盾——缩小后框头屏幕高度不足，chip 下半截被不透明卡片
            盖住（第一轮）；把框头按 1/scale 放大又会在栈式排布里顶进上一镜、
            chip 盖住别人的卡（第二轮）。现在框体回归固定几何，chip 挂在自己框的
            左上角、恒定屏幕尺寸、永远最顶层：不再被切半；空间不足时以「徽章压
            角」落在**本镜**卡片头部左上（分镜卡头部本来就带「分镜 N」同源信息，
            压角损失最小），绝不会越过本框去盖别的镜的卡。`pointerEvents: none`
            必须有 —— chip 在节点上方，不吃卡片头部的点击。
            CV-254：视觉升级为 .csShotChip 琥珀胶囊（见 styles.ts），跟随缩放、居中框头带
            （top+3），不遮挡不变；低缩放下字小是 transform:scale 物理限制，镜号由节点头部
            「#N」与底部时间轴同源兜底。 */}
        {!waterfallOn && shotLanes.map(lane => (
          <span
            key={`shot-chip-${lane.shot}`}
            aria-hidden
            className="csShotChip"
            style={{
              position: 'absolute',
              left: lane.x + 10,
              top: lane.y + 3,
              pointerEvents: 'none',
            }}
          >
            {uiT('surfaceShotLane', { shot: lane.shot })}
          </span>
        ))}
        {/* REQ-036：历程模式下托盘「镜 N」角标 —— 复用 csShotChip 胶囊样式。
            位置 = 行框内**最后一个格的右边界**（REQ-036 一行一镜 2026-11-24：行框
            宽度统一到节宽后，贴 `box.x + box.width` 会甩到内容右侧的大片留白里）。
            纵向仍在行框顶（第一格上方 16px 内边距带）；行内取不到格位时兜底贴框内缘。 */}
        {waterfallOn && waterfallLayout?.trays.map(tray => {
          let lastCellRight = 0
          for (const id of tray.nodeIds) {
            const cell = waterfallLayout.boxes.get(id)
            if (cell !== undefined) lastCellRight = Math.max(lastCellRight, cell.x + cell.width)
          }
          const anchorRight = lastCellRight > 0 ? lastCellRight : tray.box.x + tray.box.width - 8
          return (
            <span
              key={`wf-tray-chip-${tray.shot}`}
              aria-hidden
              className="csShotChip"
              style={{
                position: 'absolute',
                left: anchorRight - 8,
                top: tray.box.y + 3,
                transform: 'translateX(-100%)',
                pointerEvents: 'none',
              }}
            >
              {uiT('surfaceTrayLabel', { shot: tray.shot, done: tray.stats.done, total: tray.stats.total })}
              {tray.stats.running > 0 ? uiT('surfaceRunningChip') : ''}
              {tray.stats.failed > 0 ? uiT('surfaceFailedChip', { count: tray.stats.failed }) : ''}
            </span>
          )
        })}
        {linkLine !== null && (
          <svg className="csEdges" width={1} height={1}>
            {/* CV-038：起草线与正式边共用同一条贝塞尔，落定前后不再跳变。 */}
            <path
              className="csEdge csEdgeDraft"
              d={buildEdgePath({ x: linkLine.fromX, y: linkLine.fromY }, { x: linkLine.toX, y: linkLine.toY })}
            />
          </svg>
        )}
      </div>
      {/* REQ-040 A：历程状态条 —— 全局进度 + 活动行 + 阶段 chips + 开关组。
          屏幕空间浮层（挂在 .csCanvasLayer 外，不随画布缩放），仅历程模式且
          画布非空时出现；位置在层容器之后、NodeActionBar 之前，z 走
          --cs-z-canvas-float 档。 */}
      {waterfallOn && waterfallLayout !== null && waterfallLayout.sections.length > 0 && (
        <WaterfallStatusBar
          stats={waterfallLayout.stats}
          sections={waterfallLayout.sections}
          shotCount={waterfallShotCount}
          activityModel={waterfallLayout.activityModel}
          showText={view.waterfallShowText === true}
          showAuxiliary={showAuxiliaryProp}
          onToggleShowText={() => { onViewChangeRef.current({ waterfallShowText: view.waterfallShowText !== true }) }}
          {...(onToggleShowAuxiliary !== undefined ? { onToggleShowAuxiliary } : { onToggleShowAuxiliary: () => {} })}
          onRevealSection={handleRevealSection}
        />
      )}
      {/* REQ-040 B：版本堆栈浮层 —— 「vN · k 历史」角标的展开面（受控 stackNodeId）。
          历史成员从全量节点表回查（被折叠节点不渲染但数据俱在）；回滚走宿主
          onRestoreVersion（= toggleRetire 同一写口）。 */}
      {stackNodeId !== null && waterfallLayout !== null && (() => {
        const stack = waterfallLayout.stacks.get(stackNodeId)
        if (stack === undefined || stack.count === 0) return null
        const anchor = nodes.find(candidate => candidate.id === stackNodeId)
          ?? waterfallNodes.find(candidate => candidate.id === stackNodeId)
        if (anchor === undefined) return null
        const versions = stack.supersededIds
          .map(id => nodes.find(candidate => candidate.id === id))
          .filter((candidate): candidate is StudioCanvasNode => candidate !== undefined)
        return (
          <VersionStackPopover
            anchor={anchor}
            versions={versions}
            onClose={() => { setStackNodeId(null) }}
            {...(onRestoreVersion !== undefined ? { onRestore: onRestoreVersion } : {})}
          />
        )
      })()}
      {/* 就近工具条：渲染在 `.csCanvasLayer` **之外**（与 minimap 同层）——
          画在层内会跟着 transform 一起缩放，比例 0.3 时按钮文字糊成一团。
          层叠：z-index 低于图层面板（10）与参考托盘（20），高于节点。
          CV-283（拍板③）：输入框卡打开时工具条**同框共存**，不再退场 ——
          卡锚在节点下沿、条锚在上沿，不重叠且共用同一 CHROME_GAP 口径。 */}
      {actionBarNode !== null && (
        <NodeActionBar
          node={actionBarNode}
          view={view}
          viewport={surfaceSize}
          {...(actionBarAnchorBox !== undefined ? { anchorBox: actionBarAnchorBox } : {})}
          {...(actionBarSegmentUrl !== undefined ? { segmentVideoUrl: actionBarSegmentUrl } : {})}
          {...(onRetry !== undefined ? { onRetry } : {})}
          onEditPrompt={node => { setInputCardNodeId(node.id); setPromptEditNodeId(null) }}
          {...(onNodeReferenceToChat !== undefined ? { onReferenceToChat: onNodeReferenceToChat } : {})}
          {...(onNodeOpenPreview !== undefined ? { onOpenPreview: onNodeOpenPreview } : {})}
          {...(onNodeOpenPlayback !== undefined ? { onOpenPlayback: onNodeOpenPlayback } : {})}
          {...(onNodeOpenWebPage !== undefined ? { onOpenWebPage: onNodeOpenWebPage } : {})}
          {...(onNodeAddToLibrary !== undefined ? { onAddToLibrary: onNodeAddToLibrary } : {})}
          {...(onNodeDownload !== undefined ? { onDownload: onNodeDownload } : {})}
        />
      )}
      {/* REQ-029 拍板⑧（CV-281 Step 5）：节点输入框卡 = 唯一编辑面 —— 单击节点与
          CV-272 两入口（右键「修改提示词」/ 工具条「改提示词」经 promptEditNodeId
          受控 id）都打开本卡；就地浮层（NodePromptEditor）已退役删除。
          渲染在画布层之外（同原浮层理由：缩放会变形）。 */}
      {cardNode !== null && (() => {
        // CV-550：音频五形态分流 —— 配音 / 音色设计 / 配乐走编辑卡；cut_audio 走轻量
        // 裁剪卡；其余无生成参数的音频（上传 / 导入）走「交给 agent」卡。编辑卡点
        // 「更多处理交给 agent…」临时切到 agent 形态（只影响当前节点）。
        const audioMode = cardNode.kind === 'audio'
          ? (agentModeNodeId === cardNode.id ? 'agent' : audioCardModeOf(cardNode))
          : null
        if (audioMode === 'cut') {
          return (
            <AudioCutCard
              key={cardNode.id}
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              allNodes={allNodes ?? nodes}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              onOpenSource={handleOpenCardSource}
              {...(onCutAudio !== undefined ? { onCutAudio } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
            />
          )
        }
        if (audioMode === 'agent') {
          return (
            <AudioAgentCard
              key={cardNode.id}
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
            />
          )
        }
        if (audioMode !== null) {
          return (
            <AudioInputCard
              key={cardNode.id}
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              allNodes={allNodes ?? nodes}
              onUpdateNode={onUpdateNode}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              onOpenSource={handleOpenCardSource}
              onMoreToAgent={(id: string) => { setAgentModeNodeId(id) }}
              {...(onRetry !== undefined ? { onRetry } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
              {...(onUploadMedia !== undefined ? { onUploadMedia } : {})}
              {...(libraryAssets !== undefined ? { libraryAssets } : {})}
            />
          )
        }
        // 2026-12-23：图片三形态分流 —— 完整编辑（有提示词）/ 四视图轻量 / 交给 agent。
        // 编辑卡点「更多处理交给 agent…」临时切到 agent 形态（只影响当前节点）。
        const imageMode = cardNode.kind !== 'image'
          ? null
          : agentModeNodeId === cardNode.id ? 'agent' : imageCardModeOf(cardNode)
        if (imageMode === 'sheet') {
          return (
            <ImageSheetCard
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              allNodes={allNodes ?? nodes}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              onOpenSource={handleOpenCardSource}
              {...(onRetry !== undefined ? { onRetry } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
            />
          )
        }
        if (imageMode === 'agent') {
          return (
            <ImageAgentCard
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
            />
          )
        }
        // 2026-12-24：视频六形态分流 —— 生成片段（generate）沿用下方 NodeInputCard
        // （母语 brief 编辑面不变）；成片 / 代码成片 / 代码片段 / 裁剪 / 交给 agent
        // 各有专属轻量卡。生成卡点「更多处理交给 agent…」经 agentModeNodeId 临时切 agent。
        const videoMode = cardNode.kind !== 'video'
          ? null
          : agentModeNodeId === cardNode.id ? 'agent' : videoCardModeOf(cardNode)
        if (videoMode === 'compose') {
          return (
            <VideoComposeCard
              key={cardNode.id}
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              allNodes={allNodes ?? nodes}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              onOpenSource={handleOpenCardSource}
              {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
            />
          )
        }
        if (videoMode === 'code') {
          return (
            <VideoCodeCard
              key={cardNode.id}
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              allNodes={allNodes ?? nodes}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              onOpenSource={handleOpenCardSource}
              {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
            />
          )
        }
        if (videoMode === 'codeClip') {
          return (
            <VideoCodeClipCard
              key={cardNode.id}
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              allNodes={allNodes ?? nodes}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              onOpenSource={handleOpenCardSource}
              {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
            />
          )
        }
        if (videoMode === 'cut') {
          return (
            <VideoCutCard
              key={cardNode.id}
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              allNodes={allNodes ?? nodes}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              onOpenSource={handleOpenCardSource}
              {...(onCutVideo !== undefined ? { onCutVideo } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
            />
          )
        }
        if (videoMode === 'agent') {
          return (
            <VideoAgentCard
              key={cardNode.id}
              node={cardNode}
              view={view}
              viewport={surfaceSize}
              bottomInset={detailInset}
              onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
              {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
              {...(onToast !== undefined ? { onToast } : {})}
            />
          )
        }
        return (
          <NodeInputCard
            node={cardNode}
            view={view}
            viewport={surfaceSize}
            bottomInset={detailInset}
            form={cardNode.kind === 'video' ? 'video' : 'image'}
            allNodes={allNodes ?? nodes}
            onUpdateNode={onUpdateNode}
            onClose={() => { setInputCardNodeId(null); setPromptEditNodeId(null) }}
            onMoreToAgent={(id: string) => { setAgentModeNodeId(id) }}
            {...(onRetry !== undefined ? { onRetry } : {})}
            {...(onNodeOpenPreview !== undefined ? { onOpenPreview: node => { onNodeOpenPreview(node) } } : {})}
            {...(libraryAssets !== undefined ? { libraryAssets } : {})}
            {...(onResolveRefs !== undefined ? { onResolveRefs } : {})}
            {...(resolutionInheritByKind[cardNode.kind === 'video' ? 'video' : 'image'] !== undefined
              ? { resolutionInherit: resolutionInheritByKind[cardNode.kind === 'video' ? 'video' : 'image'] }
              : {})}
          />
        )
      })()}
      {/* BUG-020：废弃节点显示开关（画布右下浮层）。仅当画布上确有废弃节点时
          出现——正常流程的画布不该多出一个永远用不上的控件。屏幕固定层画，
          不进 transform 层（理由同工具条：缩放会糊）。 */}
      {deprecatedCount > 0 && (
        <button
          type="button"
          className="csDeprecatedToggle"
          onClick={() => { setShowDeprecated(!showDeprecated) }}
        >
          {showDeprecated ? uiT('surfaceHideDeprecated') : uiT('surfaceShowDeprecated', { count: deprecatedCount })}
        </button>
      )}
      {minimapVisible && (
        <Minimap
          nodes={waterfallOn ? waterfallNodes : visibleNodes}
          offset={{ x: view.x, y: view.y }}
          scale={view.scale}
          onSetOffset={next => { onViewChangeRef.current({ x: next.x, y: next.y }) }}
          viewportWidth={surfaceSize.width}
          viewportHeight={surfaceSize.height}
          // 让 minimap 区域也参与「单击空白清选」语义（CV-286 与画布同款：
          // 松开且没拖才清，按住拖小地图不再顺手清掉选区）—— minimap 自己的
          // onPointerDown 会 stopPropagation 防止画布平移手势误触发，所以
          // 画布容器的清选走不到这里；走这个回调代为清选。
          onSurfaceClick={() => { onSelectNode(null); setSelectedEdge(null) }}
        />
      )}
    </div>
  )
})
