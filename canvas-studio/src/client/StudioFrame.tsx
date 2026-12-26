import { useModalFocusTrap } from './modal-focus.js'
import { Fragment, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import type { InjectFace, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { StudioProjectListInjected } from './contracts.js'
import type { StudioProject } from '../contracts/project.js'
// CV-196：只借类型（`import type`）—— host-config 是 Host 侧模块，其值（schemastery /
// dsh-settings）不进客户端 bundle，这条界线与 SettingsModal 的用法一致。
import type { CanvasStudioConfig } from '../host-config.js'
import type { ResolutionId } from '../resolution-tiers.js'
import { nodesOf, selectedNodeOf, viewOf, newNodeId, activeSkillsOf, hasConversationOf } from './project-store.js'
import { ProjectList } from './ProjectList.js'
import { RailStrip } from './RailStrip.js'
import { ChatStrip } from './ChatStrip.js'
import { SettingsModal } from './SettingsModal.js'
import { settingsFocusForCode, type SettingsFocus } from './settings-focus.js'
import { AutoTestPanel } from './AutoTestPanel.js'
import { ConfirmDialog, ConfirmHost } from './ConfirmDialog.js'
// UI-01：破坏性操作的统一确认闸门（任意深度子组件 await askConfirm 即可）。
import { askConfirm } from './confirm.js'
// CV-334 · B3.3：渲染前只读预览的闸门状态（轻量模块 —— 播放器本体在
// `RenderPreviewOverlay.tsx` 里惰性加载，不进主 bundle）。
import { getRenderPreviewSnapshot, subscribeRenderPreview } from './render-preview.js'
// 二期 1b：渲染进度角标（模块级 store，不进项目 store —— 高频短命状态不该牵动整棵树）。
import { RenderProgressBadge } from './RenderProgressBadge.js'
// P1-1（骨架优先出片）：里程碑状态行 —— **内部验收件**，默认不渲染（开关见组件头注释）。
import { MilestoneBar } from './MilestoneBar.js'
// F4：轮末用户动作条（有需要用户处理的事才显示；动作来自 turn-notice 纯函数）。
import { TurnNoticeBar } from './TurnNoticeBar.js'
// 2026-08-31：画布顶部工具栏按组做入口可见性控制（功能全部保留）——哪些组显示由
// CanvasToolbar 内部的 TOOLBAR_VISIBILITY 常量决定，见 canvas/CanvasToolbar.tsx。
import { CanvasToolbar } from './canvas/CanvasToolbar.js'
import { CanvasSurface, type CanvasSurfaceHandle } from './canvas/CanvasSurface.js'
// REQ-041：段产物只读清单（画布就绪 + 渲染结算各拉一次，不写回项目文档）。
import { useSegmentMedia } from './use-segment-media.js'
import { studioErrorCodeOf } from '../error-kind.js'
import { clearEditorDrafts } from '../editor-drafts.js'
import { CanvasTimeline } from './canvas/CanvasTimeline.js'
import { LayerPanel } from './canvas/LayerPanel.js'
import { HistoryDrawer } from './canvas/HistoryDrawer.js'
import { NodeDetailDrawer } from './canvas/NodeDetailDrawer.js'
import { VideoPlayerModal } from './canvas/VideoPlayerModal.js'
import { AudioPlayerModal } from './canvas/AudioPlayerModal.js'
import { ImagePreviewModal } from './canvas/ImagePreviewModal.js'
import { WebPageModal } from './canvas/WebPageModal.js'
// CV-500/T-27：web_preview_open 触发的逐镜网页预览浮层（模块级 store 订阅）。
// CV-311：故事板「点开看原图」的应用内缩放浮层（点图放大不再跳系统浏览器）。
import { ImageZoomModal } from './canvas/ImageZoomModal.js'
import { CanvasContextMenu } from './canvas/CanvasContextMenu.js'
import { CanvasBlankMenu, CanvasEdgeCreateMenu } from './canvas/CanvasBlankMenu.js'
// REQ-037/CV-407：项目内「待落画布」条的落卡事件（index.ts 侧消费暂存）。
import { LOBBY_LAND_STASH_EVENT } from './lobby-stash.js'
import { uploadStudioMedia, uploadStudioVideo, splitStudioVideo, composeStudioVideo, resolveStudioRefs, cutStudioAudio, cutStudioVideo, uploadWebsite } from './api.js'
import { openProjectFolder } from './open-project-folder.js'
import type { ResolveRefItem } from '../contracts/reference.js'
import { classifyFile, isWebFile, WEB_ACCEPT_ATTRIBUTE, type MediaKind } from '../media-extension.js'
import type { StudioCanvasNode, StudioCanvasView } from '../contracts/canvas.js'
// CV-220：生成队列投影 → 遮罩文案（与 Host 侧同一份纯函数）。
import { generationQueueNote } from '../queue-view.js'
import type { StudioAudioComposition } from '../contracts/canvas.js'
import { deriveTimelineOrder, isAgentReviewNode, isAuxiliaryNode, isShotCoverNode, type FitResult } from '../canvas-view.js'
import { deriveWorkflowStage, WORKFLOW_STAGE_KEYS } from '../workflow-stage.js'
import { resolveComposeSelection, composedSourceIds } from '../compose-selection.js'
import type { AudioTimeline } from '../audio-timeline.js'
import { assetDownloadName, canDownloadNode, shouldKeepMenuOpen, isGenerationEdge } from '../canvas-actions.js'
import { screenToWorld } from './canvas/canvas-math.js'
import { errorToastText } from './error-toast.js'
import { getStudioLocaleSnapshot, studioUiT, useStudioBilling, useStudioLocale, useStudioUi } from './studio-locale.js'
import { storyboardZoomHref } from '../storyboard-zoom.js'
// CV-234：错误可见性开关（设置页「诊断」）→ 本进程内的模块级标志。
// `error-system.ts` 是 Host / Client 两侧共用的模块，客户端这份实例只由下面那条
// effect 同步；判定侧（asset-capture 的 D2 红标 / 本文件 D4 toast / client/index 的
// routeError）读的都是同一个标志。
import { setErrorVisibility } from '../error-system.js'
// CV-198：剪贴板链路。判定/文案在 src 根（可单测），浏览器环境在 client 侧唯一实现。
import { clipboardResultModel, copyNodeToClipboard, copyTextToClipboard, formatClipboardResult } from '../clipboard-copy.js'
import { clipboardEnv } from './canvas/clipboard-env.js'
import { toggleRetire, isDeprecatedNode, isShotClip } from '../shot-versions.js'
import { aspectTierOf, frameSizeOf, mediaBoxOffTier, tierFrameSizeOf } from '../canvas-aspect.js'
import { formatRefToken, uniqueTitle } from '../reference-token.js'
import { buildAssetHandles, buildLibraryAssetHandles } from '../reference-handle.js'
import { AssetChipPreview } from './AssetChipPreview.js'
import { BRAND } from '../brand-copy.js'
import { LogoMark } from './brand/LogoMark.js'
import { LobbyHero } from './LobbyHero.js'
// CV-261：首页暂存条目的登记（分类 + 四类限额把关 + File 句柄表，见该文件头）。
// REQ-028：入口事件常量（参考内容方框 → StudioFrame 的两棵树接线，见该文件尾部）
// 与库媒体取回（资产库来源项把选中资产取回成 File 再进暂存）。
import { LOBBY_OPEN_LIBRARY_EVENT, LOBBY_STASH_FILES_EVENT, stashLobbyFiles } from './lobby-stash.js'
import { libraryMediaUrl } from '../contracts/asset-library.js'
import type { LibraryAsset } from '../contracts/asset-library.js'
import { SlateBar } from './SlateBar.js'
import { storyboardRevOf, subscribeStoryboardRev } from './storyboard-signal.js'
import type { StoryboardVersionsPayload } from './api.js'

/**
 * REQ-022（CV-293）：拍摄定稿入口与覆盖层的内联样式。
 *
 * 刻意**不写进 `styles.ts`**：那份是模板字符串（改注释都牵动构建，且有反引号配额
 * 守卫），而这里只有两个一次性、组件私有的样式。等覆盖层长大（版本切换 / 行内微调 /
 * 落地按钮）再决定是否收进样式表。
 */
const STORYBOARD_ENTRY_STYLE: CSSProperties = {
  marginLeft: 'auto',
  padding: '3px 10px',
  fontSize: 12,
  borderRadius: 999,
  border: '1px solid rgba(255,255,255,.18)',
  background: 'transparent',
  color: 'inherit',
  cursor: 'pointer',
}

const SC = {
  /**
   * 列内（默认形态）：只压中栏。父层 `main.csCanvas` 是 `position: relative` +
   * `overflow: hidden`，absolute 会被裁在中栏内 —— 不用给容器加任何新属性。
   * z-index 50：要盖过画布节点（节点 zIndex 从 1 起递增），但要低于 App 自己的
   * 抽屉/浮层（`styles.ts` 里 70–90），否则设置面板会被它压住。
   */
  column: {
    position: 'absolute',
    inset: 0,
    zIndex: 50,
    display: 'flex',
    flexDirection: 'column',
  },
  /** 展开形态：临时回到全窗口（中栏窄时通读长文档用），层级要高于既有浮层。 */
  full: {
    position: 'fixed',
    inset: 0,
    zIndex: 200,
    display: 'flex',
    flexDirection: 'column',
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '8px 14px',
  },
  actions: { display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto' },
  land: {
    padding: '4px 12px',
    fontSize: 12,
    borderRadius: 999,
    border: '1px solid rgba(224,180,100,.5)',
    background: 'rgba(224,180,100,.14)',
    color: '#e0b464',
    cursor: 'pointer',
  },
  close: {
    padding: '4px 12px',
    fontSize: 12,
    borderRadius: 999,
    border: '1px solid rgba(255,255,255,.22)',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
  },
  frame: { flex: 1, width: '100%', border: 0 },
  /** 版本入口按钮（头部第二个元素）—— 显示当前正在看哪一版。 */
  versionBtn: {
    padding: '3px 10px',
    fontSize: 12,
    borderRadius: 999,
    border: '1px solid rgba(224,180,100,.45)',
    background: 'rgba(224,180,100,.12)',
    color: '#e0b464',
    cursor: 'pointer',
  },
  /** 版本面板：头部下方的一整块，宽度贴合中栏（窄栏也不挤）。 */
  panel: {
    maxHeight: '58%',
    overflowY: 'auto',
    padding: '8px 10px 10px',
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  panelHead: { fontSize: 11.5, opacity: 0.66, padding: '0 2px 2px' },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 8px',
    borderRadius: 8,
    border: '1px solid transparent',
    background: 'transparent',
    textAlign: 'left',
    cursor: 'pointer',
  },
  rowOn: { borderColor: 'rgba(224,180,100,.45)', background: 'rgba(224,180,100,.08)' },
  /** 行内「选中这一版」的可点区域（占满左侧，把操作按钮挤到右边）。 */
  rowPick: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    background: 'transparent',
    border: 0,
    color: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
  },
  rowMain: { fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  rowMeta: { fontSize: 11, opacity: 0.6 },
  rowActs: { display: 'flex', gap: 5, flexShrink: 0 },
  code: {
    fontFamily: 'ui-monospace, monospace',
    fontSize: 11,
    padding: '1px 5px',
    borderRadius: 4,
    background: 'rgba(255,255,255,.07)',
  },
  kind: {
    fontSize: 10,
    borderRadius: 99,
    padding: '0 6px',
    border: '1px solid rgba(255,255,255,.18)',
    opacity: 0.7,
  },
  baseline: {
    fontSize: 10,
    borderRadius: 99,
    padding: '0 6px',
    border: '1px solid rgba(224,180,100,.45)',
    color: '#e0b464',
  },
  mini: {
    padding: '2px 8px',
    fontSize: 11,
    borderRadius: 6,
    border: '1px solid rgba(255,255,255,.18)',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
  },
  input: {
    flex: 1,
    minWidth: 0,
    padding: '4px 8px',
    fontSize: 11.5,
    borderRadius: 6,
    border: '1px solid rgba(255,255,255,.16)',
    background: 'rgba(255,255,255,.04)',
    color: 'inherit',
  },
  archiveRow: { display: 'flex', gap: 6, alignItems: 'center', paddingTop: 4, flexWrap: 'wrap' },
  compareNote: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 11.5,
    color: '#e0b464',
    paddingTop: 4,
  },
} satisfies Record<string, CSSProperties>
import { ContentTopbar } from './ContentTopbar.js'
import { LobbySections } from './LobbySections.js'
import { ProjectCenter } from './ProjectCenter.js'
import { SkillMarket } from './SkillMarket.js'
import { AssetLibraryPage, LibImportDialog } from './AssetLibrary.js'
import { ActiveSkillChips } from './ActiveSkillChips.js'
import { UserCard } from './UserCard.js'
// 套餐 / 积分卡已收进用户弹层（UserCard → CreditsCard），左侧栏不再单独挂卡。
import { getCreditsState, refreshCredits, resetCredits, subscribeCredits, type CreditsState } from './credits-store.js'
import { resetSpend } from './spend-store.js'
import { resetLedger } from './ledger-store.js'
// 订阅与积分（方案 20261102）：状态机在 billing-store，页面只读。
import { BillingPage } from './BillingPage.js'
import {
  clearBillingActionError, getBillingState, installBillingCreditsBridge, openPortal,
  refreshBilling, resetBillingStore, startCheckout, stopBillingPolling, subscribeBilling,
  type BillingState,
} from './billing-store.js'
// 「回到应用」统一信号（focus + visibility，1s 去重）：Electron 里 visibility 不触发，
// 付款回来只靠 focus —— 这是「付了钱看不到到账」的根因修复。
import { onAppFocus } from './refresh-signal.js'
// P1 登录闭环：登录弹窗 + 登录态 store（见 client/auth/）。
import { LoginModal } from './auth/LoginModal.js'
import { getAuthState, initAuthStore, installAuthVisibilityPush, requireSignIn, setLoginPromptHandler, subscribeAuth, type AuthState } from './auth/auth-store.js'
import { CanvasEmptyHint } from './brand/States.js'
// CV-065：技能广场元数据（featured / 分类 / 图标 / 色相）。放 src/ 根目录是
// 为了单测能直连编译产物（Host tsconfig 排除 src/client/**）。
import { skillDisplayTitle, VISIBLE_CATALOG } from '../skill-catalog.js'
import type { SkillCatalogEntry } from '../skill-catalog.js'
import { formatSkillToken } from '../skill-chip.js'
// DD-10：首屏「开拍前条」的模型 —— 与输入区读数带同一个判定入口（零新判定）。
import { deriveProjectContextView } from '../project-context.js'
// 2026-08-31：画布顶部工具栏入口暂隐藏（CanvasToolbar 组件保留，恢复时
// 在下方 JSX 注释块处取消注释）。功能（撤销/重做/添加节点/上传/自动布局/
// 缩放/图层面板/小地图等）经节点右键菜单、快捷键、未来入口触发。
// 见 canvas-studio/docs/canvas-studio-handoff.md §10 ⑪。

// Zoom step for the toolbar +/− buttons (matches the surface wheel step).
const ZOOM_STEP = 1.2

/**
 * DD-08 / R8：左栏收起态的持久化 key。
 *
 * 存 localStorage 而不是写进项目记录 / 宿主设置：这是**设备级布局偏好**
 * （「这台机器上我习惯把左栏收起来」与具体项目无关），写进 registry 会污染项目
 * 契约（每个项目多一个与项目无关的字段），宿主设置里也没有「插件布局」的位置。
 * 与 CV-091 的分组折叠记忆同一手法。
 */
const RAIL_COLLAPSE_KEY = 'canvas-studio.rail-collapsed'

/* DD-09 / b：右栏（对话区）收起态。与左栏同款**设备级布局偏好** —— 收起右栏是
   为了把宽度让给画布，与具体项目无关，写进 registry 会污染项目契约（同 R8 的理由）。 */
const CHAT_COLLAPSE_KEY = 'canvas-studio.chat-collapsed'

/* 节点详情抽屉的高度。同为**设备级布局偏好** —— 「我习惯留多高的编辑区」与具体
   项目无关（同左右栏收起的理由）。默认 320px：够放下提示词的三行正文与左栏身份，
   同时给画布留足参照；抽屉自己会按容器高度夹取，不依赖这个数是窗口的多少比例。 */
const DETAIL_HEIGHT_KEY = 'canvas-studio.detail-height'
const DETAIL_HEIGHT_DEFAULT = 320

/** 读取抽屉高度。读不到 / 不是正数一律回默认 —— 兜底方向必须是「画布还在」。 */
function loadDetailHeight(): number {
  try {
    const raw = localStorage.getItem(DETAIL_HEIGHT_KEY)
    if (raw === null) return DETAIL_HEIGHT_DEFAULT
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? value : DETAIL_HEIGHT_DEFAULT
  } catch {
    return DETAIL_HEIGHT_DEFAULT
  }
}

/**
 * 读取收起态。读取失败 / 缺失一律按**展开**处理 —— 兜底方向必须是「内容看得见」：
 * 一个读不出来的布局偏好把整栏藏起来，是最坏的方向。
 */
function loadCollapsed(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}
/** Debounce for viewport saves (pan/zoom fire per frame; disk saves must not). */
const VIEW_SAVE_DEBOUNCE_MS = 400

/** CV-015：toast 自动消失时长（错误比普通提示停留更久）。 */
const TOAST_MS = { info: 3500, success: 3500, error: 6000 } as const

/** 媒体类型 → 字典 key（上传失败 toast 的类别词）。web 是独立网页作品路线，不入 MediaKind。 */
const MEDIA_KIND_KEYS = {
  image: 'kindImage',
  video: 'kindVideo',
  audio: 'kindAudio',
  text: 'kindText',
  web: 'kindWeb',
} as const satisfies Record<MediaKind | 'web', string>

/** 音轨构成 → 字典 key（成片 toast 的构成词）。 */
const AUDIO_COMPOSITION_KEYS = {
  native: 'audioCompNative',
  'native+bgm': 'audioCompNativeBgm',
  'native+voiceOver': 'audioCompNativeVoiceOver',
  'native+bgm+voiceOver': 'audioCompNativeBgmVoiceOver',
  bgm: 'audioCompBgm',
  voiceOver: 'audioCompVoiceOver',
  'bgm+voiceOver': 'audioCompBgmVoiceOver',
  sfx: 'audioCompSfx',
  none: 'audioCompNone',
} as const satisfies Record<StudioAudioComposition, string>

/**
 * C5：场记板图标（设计稿 .clapIcon）—— 审批条的打板动作载体。
 * 条挂载时 CSS 播一记 csDevelopClapHit 合板（见 styles.ts）。React 元素不可变，
 * 三处审批条复用同一个元素是安全的（同一时刻只会渲染一条审批条）。
 */
const clapIcon = (
  <span className="csWorkflowClap" aria-hidden="true">
    <svg width="16" height="16" viewBox="0 0 32 32" fill="none">
      {/* 机体 + 张开的上颚（上颚常开 -12°，合板动画从 -13° 弹回，像真的拍了一下） */}
      <rect x="3" y="15" width="26" height="13" rx="3" fill="currentColor" opacity="0.92" />
      <rect x="3" y="6" width="26" height="7" rx="2" fill="currentColor" transform="rotate(-12 16 9)" />
    </svg>
  </span>
)

/**
 * C1 / DD-05：六段制作轨道（剧本 → 分镜 → 定妆 → 关键帧 → 镜头 → 成片）。
 *
 * 判定已**收口到纯函数** `src/workflow-stage.ts` 的 `deriveWorkflowStage` ——
 * 本文件不得自己遍历 nodes 推阶段。同一规则只准一份实现（CV-160 的教训：
 * 三处内联、漏一条就出错），且那条规则需要单测固化（tests/workflow-stage.test.mjs）。
 *
 * 六段中有三段（定妆 / 镜头 / 成片）在 `workflow.state` 里没有独立取值，靠
 * 「state 地板 + 画布产物证据，取较大值」派生 —— 理由见该模块头部注释。
 */

/** CV-015：非阻塞提示条目。 */
/**
 * 保留主面板键。dsh 0.2.1 把对话从 `conversation` 子槽搬进 keyed `main` 槽，
 * 上游约定保留键 `'conversation'` 由 ui-conversation 注册（见 ui-layout 的 SlotMap 注释）。
 */
const CONVERSATION_PANEL_KEY = 'conversation'

interface ToastItem {
  id: number
  kind: keyof typeof TOAST_MS
  text: string
}

/**
 * 上传回执卡的本地条目 id（**不是节点 id** —— 落卡之前还没有节点）。
 * 三类上传（video/audio/text）共用这一份实现，避免各拼各的（同 handleDroppedFiles）。
 */
const newUploadId = (): string =>
  `upload-${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`

/** Studio root frame props: the standard root shares plus the studio inject face. */
export type StudioFrameProps = PropsRuntime<'root'>
  & PropsRenderSlots<'main' | 'shell.overlay'>
  & InjectFace<StudioProjectListInjected>

/**
 * Three-region studio frame: project list + layer list on the left, the canvas
 * surface (toolbar on top, review timeline at the bottom) in the center, and
 * the official conversation seat on the right. The sidebar and details seats
 * stay declared (upstream registrants keep their paths) but are not rendered.
 * A single selected node opens the detail panel; a context menu offers node
 * ordering / lock / generation actions. The canvas shows every captured node
 * of the selected project (image/video/sticky/text/prompt/group) with
 * bloodline edges; the timeline lets the user review and jump to any node.
 */

/**
 * CV-334 · B3.3：渲染前预览面板（**惰性 chunk**）。
 *
 * 它顶层 import 了 `@remotion/player`；静态 import 会让播放器在插件 boot 时就初始化
 * —— 与 `remotion-render.js` 对待 `@remotion/web-renderer` 是同一条纪律。
 */
const LazyRenderPreviewOverlay = lazy(async () => {
  const mod = await import('./RenderPreviewOverlay.js')
  return { default: mod.RenderPreviewOverlay }
})

/**
 * 2026-12-18：故事板版本管理入口（顶栏「活副本 ▾」与版本面板）先隐藏，
 * 用户只看到当前活动故事板。底层版本机制保留；恢复时把开关改为 true 即可。
 */
const SHOW_STORYBOARD_VERSION_UI = false

export function StudioFrame(props: StudioFrameProps) {
  const {
    renderSlot, useStudio, refreshProjects, openProject, deleteProject, renameProject, persistCanvas,
    retryNode, cancelCurrentTurn, confirmKeyframes, rejectKeyframes, landStoryboard,
    fetchStoryboardVersions, archiveStoryboardVersion, restoreStoryboardVersion, renameStoryboardVersion, fetchStoryboardDiff,
    activateSkill, deactivateSkill, actions, runEffectTests, runAutoTestScenario, runExperiment6, stopAutoTest, cleanupTestProjects,
    createGroup, renameGroup, deleteGroup, moveProjectToGroup,
    settingsScope, getCredentials, getModelApi, getDirectoryPicker, theme, subscribeTheme, insertAssetChip, insertAgentTask, insertSkillChip,
    fillComposerText, focusComposer,
    refreshLibrary, createLibraryAsset, updateLibraryAsset, deleteLibraryAsset, uploadLibraryMedia, insertLibChip,
    // REQ-005 / CV-256：回首页（创意提交改走宿主发送拦截，v1.3 变体 A）。
    goHome,
  } = props
  // CV-334 · B3.3：只在**真的有待预览的渲染工单**时才挂载预览面板（见文件末尾）。
  const renderPreviewRequest = useSyncExternalStore(
    onChange => subscribeRenderPreview(() => { onChange() }),
    getRenderPreviewSnapshot,
  )
  // P2：订阅语言 revision —— 订阅状态胶囊在用户卡/余额卡里由 billing-copy 取词，
  // 不订阅的话语言切换后这张卡要等到下一次无关的 store 更新才会换文案。
  useStudioBilling()
  const { t, snapshot } = useStudioUi()
  // 品牌副名走 studio.common 字典：中文显示「创意工厂」，英文界面为空串（隐藏）。
  const { t: commonT } = useStudioLocale()
  // 首页「开始创作」药丸与快捷键脚注画在宿主输入框的 CSS 伪元素上，读不到 React 的 t。
  // 把 active locale 写到 <html>，让 styles.ts 的 [data-cs-locale='en'] 分支按语言出文案。
  useEffect(() => {
    document.documentElement.setAttribute('data-cs-locale', snapshot.active === 'en' ? 'en' : 'zh')
  }, [snapshot.active])
  const projects = useStudio(store => store.projects)
  // REQ-037/CV-407：暂存清单（项目内复用首页 lobbyStash 机制——附件发送时只暂存
  // 不落卡，「落进画布」按钮消费它；首页态的展示与消费在 LobbyStashBar）。
  const pendingStash = useStudio(store => store.lobbyStash)
  // CV-091：用户自定义分组（左侧栏可折叠分组数据源）。
  const groups = useStudio(store => store.groups)
  const selectedProjectId = useStudio(store => store.selectedProjectId)
  const selectedNodeId = useStudio(store => store.selectedNodeId)
  const selectedNodeIds = useStudio(store => store.selectedNodeIds)
  const nodes = useStudio(store => nodesOf(store, store.selectedProjectId))
  // CV-511：废弃节点可见性（true = 显示）。此前是「隐藏」语义，且与画布内部的
  // 渲染开关是**两个独立 state、默认值还相反** ⇒ 渲染层「不画」而布局层「占位」，
  // 分镜托盘空位由此而来。收口成一份之后，「看不见 = 不占位」成为恒等式
  // （与 CV-244 的 `layoutOverVisible` 口径一致）。
  const [showDeprecated, setShowDeprecated] = useState(false)
  // D-1：辅助卡（末帧等）画布默认收起，工具栏开关恢复 —— 判读走共享谓词
  // isAuxiliaryNode（toolName 兜底，老项目的末帧卡同样收起）。参考托盘 /
  // 图层面板 / list_references 不经此过滤：@ref 引用与节点级重试不受影响。
  const [showAuxiliary, setShowAuxiliary] = useState(false)
  // CV-246：生成历史抽屉显隐（临时浮层，不进 view 持久化——每次打开默认关）。
  const [historyOpen, setHistoryOpen] = useState(false)
  // REQ-001：资产库全屏页显隐（打开时拉最新清单；lobby / work 共用同一 overlay）。
  const [libOpen, setLibOpen] = useState(false)
  // REQ-022（CV-293）：拍摄定稿只读覆盖层开关。CV-293 只做「看」——写操作
  // （版本切换 / 行内微调 / 落地按钮）留给原子批，避免本批开一个半可用入口。
  const [storyboardOpen, setStoryboardOpen] = useState(false)
  // 落地请求进行中：按钮置忙防连点（落地是写操作，重复提交没有意义）。
  const [landing, setLanding] = useState(false)
  /**
   * 覆盖层的刷新版本号。REQ-022「一步一步填满」：agent 每次写完故事板，
   * `write_storyboard` 结算时会 bump 信号，这里跟着换 `?v=` 重载 iframe ——
   * iframe 不会自己重载，必须由外层换 URL。
   */
  const [storyboardRev, setStoryboardRev] = useState(0)
  /**
   * 覆盖层**正在看哪一版**：`undefined` = 活副本；`v3` = 该历史版本（只读回看）。
   * 这是纯**视图状态**，刻意不进 storyboard.json（数据里的 `baseline` 回答的是另一个
   * 问题：「活副本派生自哪一版」）。
   */
  const [sbVersion, setSbVersion] = useState<string | undefined>(undefined)
  /** 对比模式的左端（`undefined` = 不开对比）。开了则渲染 `sbVersion` 并与它做字段级 diff。 */
  const [sbCompareFrom, setSbCompareFrom] = useState<string | undefined>(undefined)
  const [sbPanelOpen, setSbPanelOpen] = useState(false)
  const [sbVersions, setSbVersions] = useState<StoryboardVersionsPayload | null>(null)
  const [sbBusy, setSbBusy] = useState(false)
  /** 存档表单（命名 + 备注）。放面板里而不是 window.prompt —— Electron 下弹窗不可控。 */
  const [sbArchiveLabel, setSbArchiveLabel] = useState('')
  const [sbArchiveNote, setSbArchiveNote] = useState('')
  /** 正在改名的版本号（`undefined` = 没有行处于改名态）。 */
  const [sbRenaming, setSbRenaming] = useState<string | undefined>(undefined)
  const [sbRenameText, setSbRenameText] = useState('')
  /**
   * 覆盖层是否「展开」到整个窗口。默认 false = 只压在中栏（左栏项目列表与
   * 右栏对话保持可见）。中栏窄时用户可点「展开」临时通读长文档。
   */
  const [storyboardFull, setStoryboardFull] = useState(false)
  /**
   * 被用户手动关掉过覆盖层的项目。阶段一（storyboarding）默认自动打开覆盖层
   * ——故事板是那个阶段的**主工作面**，让用户先看到空画布是本末倒置。
   * 但用户明确关掉后不再替他打开（同一个项目只忍一次）。
   *
   * CV-302：由 `useRef` 改成 `useState` —— 它现在参与 `storyboardVisible` 的
   * **派生**，而 ref 的写入不触发重渲染，派生式就永远不会生效。
   */
  const [storyboardDismissed, setStoryboardDismissed] = useState<ReadonlySet<string>>(new Set())
  /**
   * CV-311：故事板「点开看原图」的 app 内缩放浮层（`null` = 关）。
   *
   * 故事板文档刻意零 JS（`storyboard-render.ts` 文件头注 + 测试钉死零 `<script`），
   * 所以放大交互由**父层**接管：同源 iframe 的 document 上挂捕获阶段 click，
   * 命中 `a.zoom` 就拦下默认导航（`target="_blank"` 会经 Electron
   * `openExternal` 跳出系统浏览器，且资产路由的 loopback authority 会 403 ——
   * 同 CV-246a 真机结论），改开 `ImageZoomModal`。锚点上的 `target="_blank"`
   * 保留为**降级兜底**：监听没挂上时退回旧行为，不会比现状更差。
   */
  const [sbZoomUrl, setSbZoomUrl] = useState<string | null>(null)
  const sbZoomFrameRef = useRef<HTMLIFrameElement | null>(null)
  /** 已挂监听的 iframe document（src 变化换 document 后要重挂）。 */
  const sbZoomDocRef = useRef<Document | null>(null)
  // REQ-001 F1：画布节点「加入资产库」的入库对话框目标节点 id（null = 关）。
  const [libImportNodeId, setLibImportNodeId] = useState<string | null>(null)
  const visibleNodes = useMemo(
    () => nodes.filter(node => {
      // 2026-12-21：agent 自检评审图（抽帧评审 / 评审大图）不给用户看，也不占布局槽位。
      if (isAgentReviewNode(node) || isShotCoverNode(node)) return false
      // D-1：辅助卡默认收起（开关恢复）。
      if (isAuxiliaryNode(node) && !showAuxiliary) return false
      // CV-244 + CV-511：废弃素材默认收起（灰显语义见 retired 字段注释）；
      // 与渲染层共用同一份开关 ⇒ 看不见的就不占布局槽位。
      if (!showDeprecated && isDeprecatedNode(node)) return false
      return true
    }),
    [nodes, showDeprecated, showAuxiliary])
  // CR-041：nodes 的稳定镜像 ref——onMediaNatural 等回调经 ref 读最新节点，
  // 不因 nodes 变化重建闭包（配合 CanvasNode memo）。
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes
  // 参考素材浮层已按 2026-11-24 用户拍板**隐藏**（原 REQ-037/CV-406 的浮动托盘会盖住
  // 画布左上角）。`ReferenceTray` 组件与 `.csReferenceTray` 样式保留未删——日后若要
  // 回看参考素材，改成工具栏 / 抽屉入口直接复用，不要再做成悬浮层。
  // CV-114：可引用素材的短句柄表（img-01 / vid-01）——chip 文案、@ 候选、
  // hover 缩略图三处共用同一份派生结果。REQ-001 起并入库条目（nodeId=`lib:<id>`）：
  // hover 浮层对 `@ref[lib:…]` chip 的反查零改动即可命中（同一字段同一张表）。
  const libraryAssets = useStudio(store => store.libraryAssets)
  const assetHandles = useMemo(
    () => [...buildAssetHandles(nodes), ...buildLibraryAssetHandles(libraryAssets)],
    [nodes, libraryAssets])
  const assetHandlesRef = useRef(assetHandles)
  assetHandlesRef.current = assetHandles
  // hover 卡片点击：复用已有的大图 / 播放器浮层（不新造播放器）。
  const handleOpenAsset = useCallback((nodeId: string): void => {
    // REQ-001：库媒体不在画布节点里 —— 用浏览器原生查看器开新标签（点击事件内
    // 用户手势仍在，不被弹窗拦截），而不是走进下面的节点查找后静默无反应。
    if (nodeId.startsWith('lib:')) {
      const handle = assetHandlesRef.current.find(entry => entry.nodeId === nodeId)
      if (handle !== undefined && handle.url !== null) window.open(handle.url, '_blank', 'noopener')
      return
    }
    const node = nodesRef.current.find(entry => entry.id === nodeId)
    if (node === undefined) return
    // 网页作品（kind=web）：卡片静态呈现，点开走 WebPageModal 真实 iframe 预览。
    if (node.kind === 'web') {
      actions.selectNode(node.id)
      setWebPreviewNodeId(node.id)
      return
    }
    // 分镜卡 / 文本卡没有可看的产物：落到详情抽屉，而不是开一个空的大图浮层。
    if (node.kind === 'text' || node.kind === 'sticky' || node.kind === 'prompt') {
      actions.selectNode(node.id)
      setDetailNodeId(node.id)
      return
    }
    // CV-130：音频也走播放浮层（hover 卡片点击 → 播放器窗口，而不是图片预览）。
    if (node.kind === 'video' || node.kind === 'audio') setPlaybackNodeId(node.id)
    else setPreviewNodeId(node.id)
  }, [])
  const selectedNode = useStudio(store => selectedNodeOf(store))
  const phase = useStudio(store => store.phase)
  const error = useStudio(store => store.error)
  const errorCode = useStudio(store => store.errorCode)
  const errorParams = useStudio(store => store.errorParams)
  const creating = useStudio(store => store.creating)
  const historyIndex = useStudio(store => store.historyIndex)
  const historyLength = useStudio(store => store.history.length)
  const viewEntry = useStudio(store => viewOf(store, store.selectedProjectId))
  const view = viewEntry.view
  // P7：当前项目的工作流（模式 + 审批门禁状态），驱动工作流条与审批按钮。
  const workflow = useStudio(store => store.selectedProjectId === null ? undefined : store.workflows[store.selectedProjectId])
  // F3：上一轮工具失败总结（只喂里程碑内部行；默认开关下不渲染任何东西）。
  const failureSummary = useStudio(store => store.selectedProjectId === null ? undefined : store.turnFailures[store.selectedProjectId])
  /**
   * 工作流状态是否已离开 `storyboarding` = 已落地。
   *
   * 三态契约（contracts/project.ts）：`storyboarding` 是落画布之前的一切；
   * `executing`（产线开着）与 `keyframe_review`（关键帧待确认）都在落地之后，
   * 且落地是单向终点不回退。`workflow` 随项目加载/工作流刷新常驻 store，
   * 不依赖版本摘要是否拉过 —— 覆盖层重新打开时就能立刻知道已落地。
   */
  const sbStateLanded = workflow?.state === 'executing' || workflow?.state === 'keyframe_review'
  /**
   * 是否已落地：工作流状态（权威、常驻）或版本摘要（补充，面板打开后才拉）。
   * 任一说已落地即算 —— 已落地后「确认落地」不可重复，按钮必须消失。
   */
  const sbLanded = sbStateLanded || sbVersions?.landed != null
  /**
   * CV-305：「已落地但没落完」—— `landed` 已写（落地一开始就不该换料，版本操作照冻结），
   * 但 workflow 还在 `storyboarding` ⇒ 画布上要么没有 seed 节点、要么只是状态缺一步。
   *
   * 这个态**必须让「确认落地」保持可点**：服务端的入口三分支会把它当**续做**（沿用
   * `landed.sections` 的料，只补缺失的那一步，不重复 append）。否则用户面对的是死局 ——
   * 按钮被 `sbLanded` 禁用、覆盖层又因为 state 仍是 storyboarding 不肯让位，画布永远空着。
   * 判据全部取自客户端已有的两处状态（版本摘要的 `landed` + workflow），不额外发请求。
   */
  const sbLandedHalfway = sbVersions?.landed != null && !sbStateLanded
  // C1：六段轨道 = 派生一次，供轨道渲染与「点某段聚焦其产物」共用同一份结果
  // （分两次算会有一个极窄的窗口让两者不一致 —— 即「按钮说可点、点了没选中」）。
  const workflowStages = useMemo(
    () => deriveWorkflowStage(workflow?.state, nodes),
    [workflow?.state, nodes],
  )
  // CV-066：当前项目已装载的 skill（work 态顶部 chip 数据源）。
  const activeSkills = useStudio(store => activeSkillsOf(store, store.selectedProjectId))
  // CV-064 二期：当前项目是否已有对话（会话 blank 翻转自动更新 → 发首条消息
  // 即切 work，无需等 agent 响应）。
  const hasConversation = useStudio(store => hasConversationOf(store, store.selectedProjectId))
  // DD-10：首屏（lobby-pending）中栏「开拍前条」的模型。三个 selector 都只取 store
  // 里**已有的引用**（projects 命中项 / workflow 对象 / nodes 数组本身），不在
  // selector 里现造对象 —— 现造对象等于常驻重渲染（与 ProjectContextBar 同款，
  // 它也读同样三个）。判定全部在 project-context.ts（纯函数，单测直连）。
  const slateProject = useStudio(store => (store.selectedProjectId === null
    ? undefined
    : store.projects.find(candidate => candidate.id === store.selectedProjectId)))
  const slateView = deriveProjectContextView(slateProject, workflow, nodes)
  // 一键效果测试：编排进度（ProjectList 展示）。
  const effectTest = useStudio(store => store.effectTest)
  // CV-467：六态徽标的数据面 —— 各项目工作流（waiting 判据）+ 会话活动（running 判据）。
  const workflows = useStudio(store => store.workflows)
  const sessionActivity = useStudio(store => store.sessionActivity)
  // CV-220：生成队列全景。store 里存的是**投影**（{ active, waiting } | null），
  // 只在真有等待时非 null；文案由 queue-view.ts 单点生成（本文件不做判定）。
  const generationQueue = useStudio(store => store.generationQueue)
  const queueNote = generationQueueNote(generationQueue, snapshot.active)
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null)
  // CV-030：详情面板记录目标节点 id（而非布尔开关）——否则打开后单击任何
  // 其它节点，面板会直接切到新选中节点（单击即开详情，与双击语义冲突）。
  const [detailNodeId, setDetailNodeId] = useState<string | null>(null)
  // CV-272：就地提示词浮层的受控 id —— 右键「修改提示词」与工具条「改提示词」
  // 打开**同一个**画布浮层（此前右键开详情抽屉，两个入口各开各的面板）。
  const [promptEditNodeId, setPromptEditNodeId] = useState<string | null>(null)
  // CV-044：视频固定尺寸播放浮层（双击视频节点打开）。
  const [playbackNodeId, setPlaybackNodeId] = useState<string | null>(null)
  /**
   * REQ-041：段产物格的播放目标。段产物不是节点（清单按 ref 派生、不落画布），
   * 所以它没有 id 可以塞进 `playbackNodeId` —— 这里单独记一个 ref + 镜号。
   * 两个浮层互斥：任一打开时把另一个关掉，避免两段声音叠在一起。
   */
  const [segmentPlayback, setSegmentPlayback] = useState<{ ref: string; shot: number } | null>(null)
  const [previewNodeId, setPreviewNodeId] = useState<string | null>(null)
  /** 网页作品预览浮层目标节点（WebPageModal 的真实 iframe 沙箱）。 */
  const [webPreviewNodeId, setWebPreviewNodeId] = useState<string | null>(null)
  // 设置弹窗开合状态：主页画布上的「设置」按钮 → 弹出设置界面。
  const [settingsOpen, setSettingsOpen] = useState(false)
  // 深链定位目标：画布错误卡的「去设置」按钮带着错误码跳进来时，决定设置弹窗
  // 落到哪个分区、高亮哪一行（2026-12-14 唯一入口重排）。
  const [settingsFocus, setSettingsFocus] = useState<SettingsFocus | undefined>(undefined)
  // ── P1 登录闭环（2026-10-15）：登录态订阅 + 登录弹窗开合 ──
  // store 是模块级单例（initAuthStore 幂等）；Supabase 配置从 settingsScope 快照
  // 取（schema 默认值即生效，用户可在设置页覆盖）。未配置 = unconfigured，
  // 此时用户卡走「本地模式」中性文案（不显示任何身份），登录入口隐藏。
  const [auth, setAuth] = useState<AuthState>(getAuthState)
  useEffect(() => subscribeAuth(() => { setAuth(getAuthState()) }), [])
  /**
   * 展示用真名：**只有已登录才非空**（2026-10-15 用户身份切换的唯一判据）。
   *
   * 两个消费点（LobbyHero 首屏问候 / RailStrip 收起态头像）共用这一份 —— 各自
   * 内联一个同样的三元，迟早一处漏切、那处就顶着别人的名字（这正是本次要修的病）。
   */
  const signedInName = auth.status === 'signed-in' ? auth.user?.name : undefined
  const [loginOpen, setLoginOpen] = useState(false)
  // 2026-12-21 首页改版：全部项目全屏页（左栏「查看全部项目 →」/ 导航「项目」入口）
  // 与顶栏头像点击打开左栏用户面板的请求信号。
  const [projectCenterOpen, setProjectCenterOpen] = useState(false)
  const [openUserRequest, setOpenUserRequest] = useState(0)
  // ── CV-358：余额卡（模块级单例，与 auth-store 同构）──
  // 三个触发源：卡片挂载 / 登录态变化 / client/index.ts 的「一次生成彻底结束」。
  const [creditsState, setCreditsState] = useState<CreditsState>(getCreditsState)
  useEffect(() => subscribeCredits(() => { setCreditsState(getCreditsState()) }), [])
  // 订阅与积分：同构（模块级单例 + subscribe）。`billingOpen` 只控渲染，状态常驻 ——
  // 用户菜单要显示订阅摘要，页面没打开也得有数据。
  const [billingOpen, setBillingOpen] = useState(false)
  const [billingState, setBillingState] = useState<BillingState>(getBillingState)
  useEffect(() => subscribeBilling(() => { setBillingState(getBillingState()) }), [])
  // 回到应用刷一次余额 + 订阅（focus + visibility，1s 去重）。取代旧的
  // `installCreditsVisibilityRefresh` —— 那条只监听 visibilitychange，付款回来不触发。
  useEffect(() => onAppFocus(() => {
    void refreshCredits(false)
    void refreshBilling(false)
  }), [])
  // 支付/管理订阅完成后让余额层强刷（到账与扣费都可能在同一次变化里）。
  useEffect(() => { installBillingCreditsBridge(() => refreshCredits(true)) }, [])
  // 订阅页开关：打开即强刷（用户点进来通常刚支付完或刚被扣费）。
  const openBilling = (): void => {
    setBillingOpen(true)
    void refreshBilling(true)
  }
  // 弹层里的套餐 / 积分卡只需要套餐名（不带状态后缀），读 billing 快照。

  const billingPlanName: string | null | undefined = billingState.view === null
    ? undefined
    : (billingState.view.subscription?.plan_name ?? null)
  // 清晰度继承（2026-10-27）：设置页的图片/视频默认档 —— 节点输入卡的 chip 要显示
  // **真实生效值**（「跟随项目 1080P」/「跟随默认 720P」），就必须拿到这一层。
  // 首帧是 `loading`，读到 `ready` 才写：否则把 undefined 当成「用户没配」，
  // chip 会在设置就绪前后闪一次不同的读数（与 auth 那段同一个坑）。
  const [resolutionDefaults, setResolutionDefaults] = useState<{ image?: ResolutionId; video?: ResolutionId }>({})
  useEffect(() => {
    const scope = settingsScope.get<CanvasStudioConfig>('canvas-studio')
    const apply = (): void => {
      const snapshot = scope.getSnapshot()
      if (snapshot.status !== 'ready') return
      const image = snapshot.value?.defaultImageResolution
      const video = snapshot.value?.defaultVideoResolution
      setResolutionDefaults({
        ...(image !== undefined ? { image } : {}),
        ...(video !== undefined ? { video } : {}),
      })
    }
    apply()
    return scope.subscribe(apply)
  }, [settingsScope])
  /**
   * 传给画布的档位继承参数：项目预置 + 设置页两层。
   *
   * 必须 `useMemo` —— 内联字面量会让 `CanvasNode`（React.memo）每次渲染全部重画。
   */
  const resolutionInherit = useMemo(() => ({
    ...(slateProject?.plan?.videoResolution !== undefined ? { plan: slateProject.plan.videoResolution } : {}),
    ...(resolutionDefaults.image !== undefined ? { image: resolutionDefaults.image } : {}),
    ...(resolutionDefaults.video !== undefined ? { video: resolutionDefaults.video } : {}),
  }), [slateProject?.plan?.videoResolution, resolutionDefaults])
  // 登录态变化：登录成功读一次（Host 的 bootstrap 里也有预取，两层互不冲突：
  // 都在 TTL 里，谁先到谁生效），登出清内存视图 —— 不清就是下一个登录者看到
  // 上一个人的余额。
  useEffect(() => {
    if (auth.status === 'signed-in') {
      void refreshCredits(false)
      // 订阅摘要要在用户菜单里常显（不需要打开订阅页就有值）。
      void refreshBilling(false)
      return
    }
    if (auth.status === 'signed-out') {
      resetCredits()
      // 实扣缓存同理：它是按 generation id 索引的金额，换账号后继续展示就是拿
      // 上一个账号的账冒充这一位用户的消费。
      resetSpend()
      resetLedger()
      // 订阅/积分快照必须一起清：不清就是下一个登录者看到上一个账号的套餐。
      resetBillingStore()
    }
  }, [auth.status])
  useEffect(() => {
    const scope = settingsScope.get<CanvasStudioConfig>('canvas-studio')
    // 0.2.1 起 `ctx.configForms` 的首帧是 `{ status: 'loading', value: undefined }`，
    // 远端 mirror 要等 `get()` 后异步就绪。挂载时直接读快照会把空串当成「未配置
    // Supabase」→ 登录入口永久降级成「本地模式」；必须等 ready 再初始化。
    const applyConfig = (): void => {
      const snapshot = scope.getSnapshot()
      if (snapshot.status !== 'ready') return
      initAuthStore({
        supabaseUrl: snapshot.value?.supabaseUrl ?? '',
        supabasePublishableKey: snapshot.value?.supabasePublishableKey ?? '',
      })
    }
    applyConfig()
    const unsubscribe = scope.subscribe(applyConfig)
    installAuthVisibilityPush()
    // P2 401 自愈链：CS-AUTH-001 续期失败 / 未登录时从这里弹登录窗（桥见 auth-store）。
    setLoginPromptHandler(() => { setLoginOpen(true) })
    return () => {
      unsubscribe()
      setLoginPromptHandler(null)
    }
    // client 是模块级单例：已就绪后改 Supabase 配置仍需重载页面生效。
  }, [settingsScope])
  // 首启不弹设置页：首启直接进入创作台，引导后续按需以可关闭的提示补上。
  // FirstRunSettings 组件与其 localStorage 标记保留，供以后的手动入口复用。
  // REQ-005 / CV-256：首页创作台预选的分组 —— v1.3 变体 A 下规格行**没有分组**
  //（§3.4 拍板：默认未分组，事后左栏拖拽调组），该 state 随 LobbyComposer 退役；
  // 左栏入口的 goHome() 保留（回首页仍是唯一新建入口）。
  const surfaceRef = useRef<CanvasSurfaceHandle>(null)
  const [menu, setMenu] = useState<{ node: StudioCanvasNode; x: number; y: number } | null>(null)
  // CV-037：菜单根元素引用 —— 用于区分「按在菜单内 / 菜单外」（见下）。
  const menuRef = useRef<HTMLDivElement>(null)
  // CV-016：右键空白处菜单（在此新建 / 粘贴 / 适配视野），关闭语义与节点菜单一致。
  const [blankMenu, setBlankMenu] = useState<{ x: number; y: number; worldX: number; worldY: number } | null>(null)
  const blankMenuRef = useRef<HTMLDivElement>(null)
  // R-P0-12：拖线落空 → 「新建节点并连线」菜单。
  const [edgeCreateMenu, setEdgeCreateMenu] = useState<{ x: number; y: number; worldX: number; worldY: number; sourceId: string } | null>(null)
  const edgeCreateMenuRef = useRef<HTMLDivElement>(null)
  // CV-015：非阻塞 toast（替代 window.alert —— 原生弹窗阻塞渲染且打断拖拽流程）。
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastSeq = useRef(0)
  const toastTimers = useRef(new Map<number, number>())
  // UI-10：全局模态焦点陷阱，应用根挂一次，覆盖全部 aria-modal 弹窗（含新增的）。
  useModalFocusTrap()
  // 2026-12-22：左栏「新建创作」按钮上的 ⌘ N 提示必须真的能按（效果图 .new-btn .kbd）。
  // 只认 Cmd/Ctrl + N（不带 Shift/Alt），阻止默认的「新建窗口」行为；动作与按钮
  // 同源（goHome，新建入口唯一）。带修饰键，不会干扰输入框里的普通按键。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
      if (event.key.toLowerCase() !== 'n') return
      event.preventDefault()
      goHome()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [goHome])
  // UI-08：卸载时清掉所有 toast 计时器。
  useEffect(() => () => {
    for (const timer of toastTimers.current.values()) window.clearTimeout(timer)
    toastTimers.current.clear()
  }, [])
  const viewSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fitPendingRef = useRef(false)
  const fittedProjectRef = useRef<string | null>(null)
  // CV-185：适配被可读下限挡住时的提示 —— 同一个签名（项目 + 比例）只报一次，
  // 免得用户连点几次「适配视野」被同一条提示刷屏。
  const fitHintRef = useRef('')
  // CV-185：打开项目时的自动适配不打扰用户（那条提示只给「用户主动适配」）。
  const suppressFitHintRef = useRef(false)
  // 整理布局后等新坐标渲染完成再适配视野（imperative fit 读的是渲染后的节点表）。
  const [fitRequestedAt, setFitRequestedAt] = useState(0)
  // P9.3：成片合成进行中标记（禁用按钮 + 文案「合成中…」）。
  const [composeBusy, setComposeBusy] = useState(false)
  // R1（G1）：驳回分镜时附带的不满意意见（可选）——随驳回消息定向转述给 agent。
  const [rejectFeedback, setRejectFeedback] = useState('')
  // CV-065：全屏技能广场开合（lobby 横滚「浏览全部」/ work 态工具栏「技能」进入）。
  const [skillMarketOpen, setSkillMarketOpen] = useState(false)
  // DD-08 / R8：左栏收起态（56px 缩略条 ↔ 200~280px 完整列表），localStorage 持久化。
  const [railCollapsed, setRailCollapsed] = useState(() => loadCollapsed(RAIL_COLLAPSE_KEY))
  // DD-09 / b：右栏收起态（56px 缩略条 ↔ 320~480px 对话区），同样持久化。
  const [chatCollapsed, setChatCollapsed] = useState(() => loadCollapsed(CHAT_COLLAPSE_KEY))
  const setRailCollapsedPersisted = useCallback((collapsed: boolean): void => {
    setRailCollapsed(collapsed)
    try { localStorage.setItem(RAIL_COLLAPSE_KEY, collapsed ? '1' : '0') } catch { /* 忽略写入失败 */ }
  }, [])
  const setChatCollapsedPersisted = useCallback((collapsed: boolean): void => {
    setChatCollapsed(collapsed)
    try { localStorage.setItem(CHAT_COLLAPSE_KEY, collapsed ? '1' : '0') } catch { /* 忽略写入失败 */ }
  }, [])
  // 节点详情抽屉高度（拖上缘调整，设备级记忆）。
  const [detailHeight, setDetailHeight] = useState(loadDetailHeight)
  const setDetailHeightPersisted = useCallback((height: number): void => {
    setDetailHeight(height)
    try { localStorage.setItem(DETAIL_HEIGHT_KEY, String(Math.round(height))) } catch { /* 忽略写入失败 */ }
  }, [])
  /**
   * 详情抽屉是否打开：**跟着选中走**（点空白清选、切到别的节点即关），但打开动作
   * 只来自两条显式入口 —— 节点双击 / 右键「查看详情」。右键「修改提示词」自
   * CV-272 起改开画布就地浮层（与工具条「改提示词」同一面板），不再开抽屉。
   * 抽屉的渲染与工具条的避让高度共用这一个判据，两边不会各说各话。
   */
  const detailOpen = selectedNode !== null && selectedNode.id === detailNodeId

  // REQ-003 F5：就地编辑草稿是内存表，不跨项目存活 —— 切换项目（含回首页）整体清空。
  useEffect(() => { clearEditorDrafts() }, [selectedProjectId])

  // 首次挂载即拉取项目列表，无需手动点「刷新」。
  useEffect(() => { void refreshProjects() }, [refreshProjects])
  // CV-234：错误可见性（设置页「诊断」）→ 本进程的模块级标志。
  // 必须在根组件同步，而不是只靠设置弹窗内的 onChange：那个只在弹窗打开时活着，
  // 重启后标志会退回默认值 ⇒ 出现「开关是开的、行为还是默认的」这种最难查的偏差。
  useEffect(() => {
    const scope = settingsScope.get<CanvasStudioConfig>('canvas-studio')
    const sync = (): void => {
      setErrorVisibility(scope.getSnapshot().value?.errorVisibility === 'all' ? 'all' : 'audience')
    }
    sync()
    return scope.subscribe(sync)
  }, [settingsScope])
  // 视口/面板变化 → store 已即时更新；磁盘持久化防抖合并（拖拽平移每帧触发）。
  useEffect(() => () => {
    if (viewSaveTimer.current !== null) clearTimeout(viewSaveTimer.current)
  }, [])
  // 右键菜单：按在菜单外则关闭；按在菜单内放行（CV-037）。
  //
  // 原先「任意 mousedown 即关闭」会让菜单在 mousedown 阶段被卸载，而菜单项
  // 只绑 onClick —— mouseup 时按钮已不在 DOM，click 永不触发，14 个菜单项
  // 全部失效。现在命中菜单内部时保持挂载，由菜单项自身的 onClick 负责
  // 「先关闭再执行」。Escape 关闭为菜单的标准可用性补上。
  //
  // CV-167：监听 pointerdown 而不是 mousedown —— 画布表面在空白 pointerdown
  // 上 preventDefault（平移手势），按 Pointer Events 规范会抑制兼容性
  // mousedown，挂 mousedown 的关闭监听永远等不到事件，菜单点空白关不掉。
  // pointerdown 是主事件不受影响；菜单项的 onClick（click 不被抑制）照常。
  useEffect(() => {
    if (menu === null) return
    const close = (): void => { setMenu(null) }
    const onPointerDown = (event: PointerEvent): void => {
      if (shouldKeepMenuOpen(event.target, menuRef.current)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menu])

  // CV-016：空白处菜单的关闭语义与节点菜单完全一致（pointerdown 命中内部放行 + Escape）。
  useEffect(() => {
    if (blankMenu === null) return
    const close = (): void => { setBlankMenu(null) }
    const onPointerDown = (event: PointerEvent): void => {
      if (shouldKeepMenuOpen(event.target, blankMenuRef.current)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [blankMenu])

  // R-P0-12：连线建点菜单的关闭语义与空白菜单一致。
  useEffect(() => {
    if (edgeCreateMenu === null) return
    const close = (): void => { setEdgeCreateMenu(null) }
    const onPointerDown = (event: PointerEvent): void => {
      if (shouldKeepMenuOpen(event.target, edgeCreateMenuRef.current)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [edgeCreateMenu])

  const projectId = selectedProjectId
  // REQ-041 L2：段产物按 segmentRef 索引；空 Map = 没有段 / 清单不可用（卡维持文案）。
  // F6：同一份清单还派生出「这一屏有几条手工轨」—— 托盘角标与视频必须同源，
  // 否则角标说 2 条、视频还是旧的那一版。
  const { byRef: segmentMediaByRef, overrideByRef: segmentOverrideByRef } = useSegmentMedia(projectId)

  /**
   * 阶段一覆盖层的**自动**可见性 —— 派生，不在 effect 里 setState。
   *
   * CV-302：派生而非 effect 的理由是时序。effect 在 commit 之后跑，会漏出一帧
   * 裸画布；而用户从首页点「开始创作」的那一帧正是最刺眼的（「为什么先给我看
   * 一张空画布」）。派生让故事板与画布**同帧**出现，「故事板 = 阶段一的主工作面」
   * 在视觉上成立。
   *
   * 顺带白拿「等故事板彻底完成后才进画布」：落地把 state 推成 `executing`，
   * 本式自动转假 ⇒ 覆盖层让位给画布，不需要额外的关闭逻辑（手动落地那条路
   * 仍走 handleLand → closeStoryboard，两者不冲突）。
   */
  const storyboardAuto = projectId !== null
    && workflow?.state === 'storyboarding'
    && !storyboardDismissed.has(projectId)
  /** 覆盖层最终可见性 = 手动开的 ∪ 阶段一自动的。 */
  const storyboardVisible = storyboardOpen || storyboardAuto

  /**
   * 阶段五：覆盖层与 iframe 同色 —— 跟随宿主当前色板（`ctx.theme`）。
   * 容器底色 / 分隔线 / iframe URL 三处都从这里取，避免只切一半。
   *
   * 主题快照经 `subscribeTheme`（注入面透出的宿主 `theme/change`）订阅：
   * `ThemeRuntime` 不暴露 subscribe，组件拿不到重渲染信号，切主题后覆盖层会停在
   * 旧色板 —— iframe 色板写在 URL 上，只有重渲染才会重新加载换过来。快照引用在
   * 变化前稳定，可直接作 useSyncExternalStore 的 snapshot。
   */
  const themeSnapshot = useSyncExternalStore(
    onChange => subscribeTheme(onChange),
    () => theme.getTheme(),
  )
  const sbLight = themeSnapshot.active.colorScheme === 'light'
  const sbUi = sbLight
    ? { bg: '#f7f5ef', line: 'rgba(0,0,0,.12)' }
    : { bg: '#141412', line: 'rgba(255,255,255,.1)' }
  /** 阶段四：落地预检缺项（来自版本摘要，与 Host 落地闸同源）。 */
  const sbBlockers = sbVersions?.live.blockers ?? []

  // CV-015：非阻塞提示 —— 4s（错误 6s）后自动消失；不再用 window.alert（阻塞
  // 渲染进程、打断拖拽/合成流程）。
  const pushToast = (text: string, kind: ToastItem['kind'] = 'info'): void => {
    const id = ++toastSeq.current
    setToasts((prev) => {
      // 同文案去重：合成 warnings 循环里同一条会被连发多次。
      if (prev.some(entry => entry.text === text && entry.kind === kind)) return prev
      const next = [...prev, { id, kind, text }]
      return next.length > 4 ? next.slice(next.length - 4) : next
    })
    const timer = window.setTimeout(() => {
      toastTimers.current.delete(id)
      setToasts(prev => prev.filter(entry => entry.id !== id))
    }, TOAST_MS[kind])
    toastTimers.current.set(id, timer)
  }
  /**
   * 2026-12-22：项目行菜单「打开所在文件夹」。走 open-project-folder（上游
   * open-in-app 宿主路由）；失败时按原因给 toast（正常路径下无本地目录已在菜单
   * 里置灰，这里兜底目录被外部删除 / 启动器失效）。
   */
  const handleOpenProjectFolder = (project: StudioProject): void => {
    void openProjectFolder(project.dir).then((outcome) => {
      if (outcome.ok) return
      const key = outcome.reason === 'no-local-dir'
        ? 'toastProjectFolderMissing'
        : 'toastProjectFolderOpenFailed'
      pushToast(t(key), 'error')
    })
  }
  /**
   * CV-185：适配视野不再为了「全塞进屏幕」一路缩到看不清 —— 缩到可读下限就停，
   * 此时视野外还有内容。不说一句的话，用户会把「只看到一半」读成「整理布局把
   * 我的节点弄丢了」，所以这里必须出声。
   */
  const handleFitClamped = (result: FitResult): void => {
    if (suppressFitHintRef.current) return
    const signature = `${String(projectId)}:${result.scale.toFixed(3)}`
    if (fitHintRef.current === signature) return
    fitHintRef.current = signature
    pushToast(t('toastContentReadable'), 'info')
  }
  // 无持久化视图的旧项目：节点首次就绪后自动适配一次视野。
  useEffect(() => {
    if (projectId === null || viewEntry.saved || nodes.length === 0) return
    if (fittedProjectRef.current === projectId) return
    fittedProjectRef.current = projectId
    suppressFitHintRef.current = true
    surfaceRef.current?.fitToContent()
    suppressFitHintRef.current = false
  }, [projectId, viewEntry.saved, nodes])
  // 整理布局后的适配：等 nodes 新坐标渲染进 surface 再执行。
  useEffect(() => {
    if (fitRequestedAt === 0) return
    if (!fitPendingRef.current) return
    fitPendingRef.current = false
    surfaceRef.current?.fitToContent()
  }, [fitRequestedAt, nodes])
  // CR-041：核心处理器稳定化（依赖只含 projectId/actions 等稳定引用），配合
  // CanvasNode/CanvasEdges memo —— 拖拽（仅 store 变化）时这些回调引用不变，
  // 未移动节点不会重渲染。
  const beginEdit = useCallback((): void => {
    if (projectId !== null) actions.pushHistory(projectId)
  }, [projectId, actions])
  const persist = useCallback((): void => {
    if (projectId !== null) void persistCanvas(projectId).catch((cause) => {
      actions.setFailed(cause instanceof Error ? cause.message : t('failCanvasSave'), studioErrorCodeOf(cause))
    })
  }, [projectId, actions, persistCanvas])
  // 2026-12-23：用户直接改画布（拖节点 / 改文字 / 增删 / 撤销重做…）标 `editCause:'user'`，
  // Host 据此清熔断计数；视口防抖的 `persist` 与系统回写不标。
  const persistAfter = useCallback((mutate: () => void): void => {
    mutate()
    if (projectId !== null) void persistCanvas(projectId, { editCause: 'user' }).catch((cause) => {
      actions.setFailed(cause instanceof Error ? cause.message : t('failCanvasSave'), studioErrorCodeOf(cause))
    })
  }, [projectId, actions, persistCanvas])

  // 新节点落地只写坐标，不自动平移/缩放画布 —— 视口只响应用户的缩放、拖动、
  // 适配视野与整理布局等主动操作（2026-12-23 用户拍板：新产出不抢镜头）。
  // CV-029 → CV-284：节点框 = 自然像素（100% 视图 1:1）+ 镜头条 chrome，与生成
  // 节点、媒体加载校正规则统一 —— 统一实现见 src/canvas-aspect.ts 的
  // frameSizeOf（画面 + 镜头条 chrome）与 previewSizeOf（只算画面）。
  // 上传落卡前探测图片真实宽高（解码失败返回 null，回退默认尺寸并由媒体
  // 加载校正兜底），真实分辨率同时入 mediaWidth/mediaHeight（详情面板展示）。
  const probeImageDisplay = async (source: Blob): Promise<{ display: { width: number; height: number }; mediaWidth: number; mediaHeight: number } | null> => {
    try {
      const bitmap = await createImageBitmap(source)
      const result = {
        display: frameSizeOf({ width: bitmap.width, height: bitmap.height }),
        mediaWidth: bitmap.width,
        mediaHeight: bitmap.height,
      }
      bitmap.close()
      return result
    } catch {
      return null
    }
  }
  // P8.1 → CV-241：本地图片上传入口。原始字节走 uploadStudioMedia（octet-stream，
  // Host 只落盘、秒回、不同步 promote）→ 画布新增 import 素材节点；Drama filename
  // 由消费侧惰性兜底补齐（resolveRefFilenames）。
  const handleUploadImage = async (file: File): Promise<void> => {
    if (projectId === null) return
    try {
      const { url } = await uploadStudioMedia(projectId, file)
      const probe = await probeImageDisplay(file)
      // 标题唯一化：剪贴板/同名文件重复上传时追加序号（image 2.png），
      // @ref[token] 按标题解析，重名会让引用歧义（reference-token.ts）。
      const usedTitles = new Set<string>()
      for (const node of nodes) {
        if (node.title !== undefined && node.title !== '') usedTitles.add(node.title)
      }
      persistAfter(() => actions.addImportNode(
        projectId,
        url,
        uniqueTitle(file.name, usedTitles),
        undefined,
        undefined,
        undefined,
        probe === null
          ? undefined
          : { ...probe.display, mediaWidth: probe.mediaWidth, mediaHeight: probe.mediaHeight },
      ))
    } catch (cause) {
      // 上传失败不破坏画布；错误提示由调用方（按钮）展示给用户。
      throw cause instanceof Error ? cause : new Error(t('failImageUpload'))
    }
  }
  /**
   * 2026-09-22 → CV-241：上传本地音频。与图片共用 uploadStudioMedia（只落盘、
   * 不同步 promote），差别只在落卡走 `addAudioNode`（kind: 'audio' —— 音频节点
   * 的框是窄条，与图片框不同）。
   */
  const handleUploadAudio = async (file: File, at?: { x: number; y: number }): Promise<void> => {
    if (projectId === null) return
    // CV-247：上传回执卡（首屏 / 首条消息前画布不渲染 ⇒ 节点落了也看不见）。
    const uploadId = newUploadId()
    actions.beginMediaUpload(projectId, {
      id: uploadId, kind: 'audio', name: file.name, size: file.size, status: 'uploading',
    })
    try {
      const { url } = await uploadStudioMedia(projectId, file)
      const usedTitles = new Set<string>()
      for (const node of nodes) {
        if (node.title !== undefined && node.title !== '') usedTitles.add(node.title)
      }
      persistAfter(() => actions.addAudioNode(
        projectId,
        url,
        uniqueTitle(file.name, usedTitles),
        undefined,
        at,
      ))
      actions.settleMediaUpload(projectId, uploadId, { url })
    } catch (cause) {
      actions.failMediaUpload(projectId, uploadId, cause instanceof Error ? cause.message : String(cause))
      throw cause instanceof Error ? cause : new Error(t('failAudioUpload'))
    }
  }
  /**
   * REQ-032 Step 3（B1）：参考音色「本地上传」通道 —— 与 handleUploadAudio 的差别
   * 只在**不落画布节点**：uploadStudioMedia 只落盘、秒回、返 `{url, assetFile}`，
   * 调用方（输入框卡 audio ref-slot）把 assetFile 存成 `local:<assetFile>`，发送时
   * host 侧再 promote 换新鲜 Drama 句柄（§六）。无项目时静默返回（与图片/音频一致）。
   */
  const handleUploadMediaForRef = async (file: File): Promise<{ url: string; assetFile: string } | null> => {
    if (projectId === null) return null
    return uploadStudioMedia(projectId, file)
  }
  /**
   * REQ-003 参考句柄解析 —— **唯一实现**（两个调用点共用：画布输入卡浮层 /
   * 详情抽屉的参考槽）。
   *
   * P2 续（2026-10-15）登录前置闸：解析链会**惰性提升**（Host 侧把节点产物上传
   * Drama 换合法句柄，`resolveRefFilenames`）⇒ 它是消耗型入口，与节点重试同款。
   * 此前只有工具通道接登录窗，这条 UI 直连路上 `CS-AUTH-001` 会被逐项 try/catch
   * 收成「逐项解析失败」，用户看到一段红字而不是登录窗。
   *
   * 未登录时返回空数组：组件侧 `handles` 与 `failures` 都为空 ⇒ 自然什么都不写，
   * 唯一反馈是登录窗（不留半截错误文案）。
   */
  const resolveRefsForProject = useCallback(async (refs: readonly string[]): Promise<readonly ResolveRefItem[]> => {
    if (projectId === null) return []
    if (!requireSignIn()) return []
    const items = await resolveStudioRefs(projectId, refs)
    // P1（断链根治配套）：resolve-refs 的 Host 侧惰性提升会把源节点 filename 改成
    // 新句柄，但回执只带 {ref, handle}；这里就地同步 store 的源节点快照，避免旧
    // filename 兜底链 / 后续重试读到过期值。只改内存态、不落盘、不标脏——磁盘上
    // Host 已是新值，ProjectRegistry.writeCanvas 的 filename 保护也会兜住保存。
    for (const item of items) {
      if (item.handle === undefined) continue
      const node = nodesRef.current.find((entry) => entry.id === item.ref)
      if (node !== undefined && node.filename !== item.handle) {
        actions.updateNode(projectId, item.ref, { filename: item.handle })
      }
    }
    return items
  }, [projectId, actions])
  /**
   * CV-241 D2：上传文字文件 → 素材 chip（kind: 'text'，与图片 import 同级）。
   * 正文截前 4000 字符入 `node.text`（详情/画布可读）；文件本体经 uploadStudioMedia
   * 落盘，url 给只读预览与惰性 promote 兜底。不落对话附件。
   */
  const handleUploadText = async (file: File, at?: { x: number; y: number }): Promise<void> => {
    if (projectId === null) return
    // CV-247：同音频 —— 文字素材的回执此前也只有画布节点（同 BUG-010 病根）。
    const uploadId = newUploadId()
    actions.beginMediaUpload(projectId, {
      id: uploadId, kind: 'text', name: file.name, size: file.size, status: 'uploading',
    })
    try {
      const { url } = await uploadStudioMedia(projectId, file)
      const body = (await file.text()).slice(0, 4000)
      const usedTitles = new Set<string>()
      for (const node of nodes) {
        if (node.title !== undefined && node.title !== '') usedTitles.add(node.title)
      }
      persistAfter(() => actions.addTextAssetNode(
        projectId,
        url,
        body,
        uniqueTitle(file.name, usedTitles),
        at,
      ))
      actions.settleMediaUpload(projectId, uploadId, { url })
    } catch (cause) {
      actions.failMediaUpload(projectId, uploadId, cause instanceof Error ? cause.message : String(cause))
      throw cause instanceof Error ? cause : new Error(t('failTextUpload'))
    }
  }
  /**
   * 网页作品上传（独立路线，不经 uploadStudioMedia / Drama / 先生成链）：
   * 文件落 `<project>/websites/<webId>/index.html`，画布落一个静态 web 卡，
   * 点击预览走 WebPageModal 真实 iframe（沙箱 opaque origin）。
   */
  const handleUploadWeb = async (file: File, at?: { x: number; y: number }): Promise<void> => {
    if (projectId === null) return
    const uploadId = newUploadId()
    actions.beginMediaUpload(projectId, {
      id: uploadId, kind: 'web', name: file.name, size: file.size, status: 'uploading',
    })
    try {
      const { url } = await uploadWebsite(projectId, file)
      const usedTitles = new Set<string>()
      for (const node of nodes) {
        if (node.title !== undefined && node.title !== '') usedTitles.add(node.title)
      }
      persistAfter(() => actions.addWebNode(
        projectId,
        { url, title: uniqueTitle(file.name, usedTitles) },
        at,
      ))
      actions.settleMediaUpload(projectId, uploadId, { url })
    } catch (cause) {
      actions.failMediaUpload(projectId, uploadId, cause instanceof Error ? cause.message : String(cause))
      throw cause instanceof Error ? cause : new Error(t('failWebUpload'))
    }
  }
  // P8.4：参考视频上传入口。原始字节流交给 Host 抽帧提风格；成功后帧图 +
  // 风格归纳 sticky 由客户端一次快照落画布并持久化。
  const handleUploadVideo = async (file: File, at?: { x: number; y: number }): Promise<void> => {
    if (projectId === null) return
    // 输入框上方那张首帧卡片的三段状态（内存态）。objectURL 给「上传中」画首帧
    // （本地文件，秒出；内容与随后落盘的同源 url 相同），组件卸载时回收。
    const uploadId = newUploadId()
    actions.beginMediaUpload(projectId, {
      id: uploadId,
      kind: 'video',
      name: file.name,
      size: file.size,
      objectUrl: URL.createObjectURL(file),
      status: 'uploading',
    })
    try {
      const payload = await uploadStudioVideo(projectId, file)
      // 2026-09-22：上传只落**一个视频节点**（可播放、可被 videoRefs 当参考），
      // 抽帧与风格归纳改为右键「拆分视频」按需触发 —— 上传即抽帧会一次灌满画布。
      // 同日再改：**不再预上传 Drama 句柄**（整段视频发远端，耗时随大小线性增长，
      // 会把节点与首帧挡在门外）；句柄由 @ref 首次引用时惰性提升补上。
      persistAfter(() => actions.addVideoNode(projectId, {
        url: payload.videoUrl,
        title: file.name,
        ...(payload.duration > 0 ? { duration: payload.duration } : {}),
      }, at))
      actions.settleMediaUpload(projectId, uploadId, {
        url: payload.videoUrl,
        ...(payload.duration > 0 ? { duration: payload.duration } : {}),
      })
    } catch (cause) {
      actions.failMediaUpload(projectId, uploadId, cause instanceof Error ? cause.message : String(cause))
      throw cause instanceof Error ? cause : new Error(t('failReferenceVideoUpload'))
    }
  }
  /**
   * 拖入文件的**唯一分发**（CV-241）：按 `classifyFile` 四类分发 ——
   * 优先级 video > image > audio > text，逐个 await；未知扩展给 reject toast，
   * **绝不静默**。画布区 drop 与全局 capture 接管共用这一份。
   */
  // A-9：拖放落点的屏幕坐标 → 画布世界坐标（卡片中心对松手点）。落点在画布
  // 容器之外（工具栏/时间轴）时返回 null，回落网格落点。
  const dropWorldAt = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = document.querySelector<HTMLElement>('.csCanvasSurface')
    if (el === null) return null
    const rect = el.getBoundingClientRect()
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null
    return screenToWorld(clientX - rect.left, clientY - rect.top, view.x, view.y, view.scale)
  }
  const handleDroppedFiles = (files: readonly File[], at?: { x: number; y: number }): void => {
    void (async () => {
      const rejected: string[] = []
      const accepted: { kind: MediaKind | 'web'; file: File }[] = []
      for (const file of files) {
        // 网页作品：独立分类（isWebFile），不进 classifyFile 四类白名单。
        if (isWebFile(file.name)) {
          accepted.push({ kind: 'web', file })
          continue
        }
        const kind = classifyFile(file.name)
        if (kind === null) {
          rejected.push(file.name)
          continue
        }
        accepted.push({ kind, file })
      }
      if (rejected.length > 0) {
        pushToast(t('uploadUnsupportedTypes', { names: rejected.join(t('listSeparator')) }), 'error')
      }
      const priority: Record<MediaKind | 'web', number> = { video: 0, image: 1, audio: 2, text: 3, web: 4 }
      accepted.sort((a, b) => priority[a.kind] - priority[b.kind])
      for (const { kind, file } of accepted) {
        try {
          if (kind === 'video') await handleUploadVideo(file, at)
          else if (kind === 'image') await handleUploadImage(file)
          else if (kind === 'audio') await handleUploadAudio(file, at)
          else if (kind === 'web') await handleUploadWeb(file, at)
          else await handleUploadText(file, at)
        } catch (cause) {
          pushToast(errorToastText(cause, t('uploadFailedByKind', { kind: t(MEDIA_KIND_KEYS[kind]) })), 'error')
        }
      }
    })()
  }
  const droppedFilesRef = useRef(handleDroppedFiles)
  droppedFilesRef.current = handleDroppedFiles

  /**
   * CV-261：首页（尚无项目）拖入 / 选择的素材 → **暂存**，不上传。
   *
   * 与上面的 `handleDroppedFiles` 分开而不是加分支：那一条的每一步都以 projectId
   * 为前提（`/canvas-studio/upload*` 全要项目目录、落卡要节点表），首页根本没有项目
   * ——硬塞进去只会得到一串 `if (projectId === null) return`，把「首页走的是另一条
   * 链路」这个事实藏起来。
   *
   * 校验在这里**当场**做（分类 + 四类限额，见 lobby-stash.ts）：落盘失败发生在项目
   * 已经建好、消息已经发出之后，那时首页的暂存条已经卸载，失败没有出口。
   */
  const handleStashedFiles = (files: readonly File[]): void => {
    if (files.length === 0) return
    const result = stashLobbyFiles(files, actions)
    // 拒收必须说出来（与 handleDroppedFiles 同一纪律：绝不静默）——而且要说清
    // 「哪一类不行」，因为用户此前收到的是一句把所有类别都排除掉的错误提示。
    if (result.unknown.length > 0) {
      pushToast(t('uploadUnsupportedTypes', { names: result.unknown.join(t('listSeparator')) }), 'error')
    }
    if (result.oversized.length > 0) {
      pushToast(t('uploadOversized', { names: result.oversized.join(t('listSeparator')) }), 'error')
    }
    // 收下的部分不另弹提示：可见回执就是输入框上方那条暂存条本身。
  }
  const stashedFilesRef = useRef(handleStashedFiles)
  stashedFilesRef.current = handleStashedFiles

  /**
   * REQ-028：资产库条目 → 暂存为首页「参考内容」。
   *
   * 「参考内容」方框的「资产库」来源项打开资产库浮层；详情抽屉里这条动作把
   * 选中资产**取回成 File** 再走既有暂存链路（fetch 库媒体 URL → blob → File，
   * 文件名用「资产名 + 扩展名」，比 m_<n> 之类的内部名可读）。CV-261 的语义
   * 不变：只暂存不上传，发送第一句话时随认领落画布。取不回文件（浮层打开期间
   * 资产被删 / 媒体缺失）必须说出来，绝不静默。
   */
  const handleStashLibraryAsset = (asset: LibraryAsset): void => {
    void (async () => {
      const media = (asset.coverFile !== undefined
        ? asset.media.find(item => item.file === asset.coverFile)
        : undefined) ?? asset.media[0]
      if (media === undefined) {
        pushToast(t('assetStashNoMedia', { name: asset.name }), 'error')
        return
      }
      try {
        const response = await fetch(libraryMediaUrl(asset.id, media.file))
        if (!response.ok) {
          // 裸抛守卫（error-system-guards）：这条路径没有登记错误码（展示层偶发
          // 网络/404），当场 toast 比 throwError 再路由更短平快。
          pushToast(t('assetStashFailedHttp', { name: asset.name, status: response.status }), 'error')
          return
        }
        const blob = await response.blob()
        const dot = media.file.lastIndexOf('.')
        const ext = dot > 0 ? media.file.slice(dot) : ''
        handleStashedFiles([new File([blob], `${asset.name}${ext}`, { type: blob.type })])
        // 暂存成功的可见回执就是参考内容方框里的新缩略图；关浮层 = 「选中项
        // 已带回」，回到输入框接着写创意。
        setLibOpen(false)
      } catch (cause) {
        pushToast(errorToastText(cause, t('assetStashFailed', { name: asset.name })), 'error')
      }
    })()
  }

  /**
   * 四类文件的**全局拖放接管**（2026-09-22 → CV-241；CV-261 扩到首页态）。
   *
   * 宿主把附件拖放挂在 `document` 上、**非 capture 且不区分落点**（`ui-attachment` 的
   * ComposerAttachments）。由此产生两个症状，都是本 effect 要治的：
   * ① 非图片在**任意位置**松手都会撞上宿主那条图片校验 → 弹「仅支持 PNG…」。
   * ② 拖到画布上时，画布 onDrop 与宿主的 document 监听**都会跑** —— 素材已经落进画布，
   *    错误提示却照弹（同一批文件被两条链路各自处理了一次）。
   *
   * 处置：在 **capture 阶段**接管，`stopPropagation` 让宿主的 document 监听与 React
   * 合成事件都收不到，再走画布自己的上传链路。
   * - work 态：**图片不拦** —— 仍按原样分派（拖进画布 = 落素材节点；拖到别处 = 宿主
   *   把它加进对话附件，那是宿主既有能力，本插件不该覆盖）。只有「含非 image」的批次
   *   才接管。
   * - 首页（CV-261）：**一律接管**。首页的四类都归暂存条（含夹在批次里的图片），
   *   否则接管了整批、图片却没人认领就当场丢了；而纯图片批次若不接管，会落到宿主的
   *   附件通道 —— 同一个文件在首页与项目里得到两种归宿，用户没法预期。
   *
   * dragenter / dragover 读不到文件名，只能看 items 声明的 MIME：首页只看「是不是
   * 拖的文件」，work 态看「有没有非 image」（拦下宿主那张「松手添加图片」遮罩，
   * 那张遮罩对视频是错的）；真正分类在 drop 用 `classifyFile(file.name)`。
   */
  useEffect(() => {
    const lobby = projectId === null
    /** 这一批是否由本插件接管（判定见上：首页全接管，work 态只接管含非 image 的）。 */
    const ownsDrop = (dataTransfer: DataTransfer | null): boolean => {
      if (dataTransfer === null || !dataTransfer.types.includes('Files')) return false
      if (lobby) return true
      return Array.from(dataTransfer.items).some(item =>
        item.kind === 'file' && !item.type.startsWith('image/'))
    }
    const swallow = (event: DragEvent): void => {
      if (!ownsDrop(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy'
    }
    const onDrop = (event: DragEvent): void => {
      const files = event.dataTransfer === null ? [] : Array.from(event.dataTransfer.files)
      if (files.length === 0 || !ownsDrop(event.dataTransfer)) return
      // 首页：四类都进暂存清单（不上传；发送时由认领分支落画布）。
      if (lobby) {
        event.preventDefault()
        event.stopPropagation()
        stashedFilesRef.current(files)
        return
      }
      // work 态：非 image（含未知扩展 classifyFile → null）才接管；纯图片留给宿主与画布原路径。
      if (!files.some(file => classifyFile(file.name) !== 'image')) return
      event.preventDefault()
      event.stopPropagation()
      // A-9：drop 当帧捕获坐标（await 后 view 可能变）——卡片中心对松手点。
      droppedFilesRef.current(files, dropWorldAt(event.clientX, event.clientY) ?? undefined)
    }
    document.addEventListener('dragenter', swallow, true)
    document.addEventListener('dragover', swallow, true)
    document.addEventListener('drop', onDrop, true)
    return () => {
      document.removeEventListener('dragenter', swallow, true)
      document.removeEventListener('dragover', swallow, true)
      document.removeEventListener('drop', onDrop, true)
    }
  }, [projectId])

  /**
   * REQ-028：首页「参考内容」方框（LobbyStashBar，挂在 input.dock 槽）的两个
   * 来源项 + 演示的 Ctrl+V 快捷路径，都由本 effect 接回各自唯一的实现。
   *
   * dock 组件经 index.ts 注册，与 StudioFrame 分属两棵树，没有可传 props 的
   * 路径 —— 用 window 自定义事件连起来（常量与约定在 lobby-stash.ts 尾部；
   * 仓库先例是本文件自己的 window 'dragend'）：
   * - LOBBY_STASH_FILES_EVENT（detail: File[]）→ 既有暂存链路 handleStashedFiles
   *   （分类 / 四类限额 / 拒收 toast 只此一份，不因入口形态改版而拆两份）；
   * - LOBBY_OPEN_LIBRARY_EVENT → 打开资产库浮层并刷新清单。
   * - lobby 态的 document paste（capture）：文件进暂存（演示「拖拽与 Ctrl+V
   *   快捷路径并存」）—— 截在宿主附件通道之前，与上面拖放接管同一纪律；
   *   纯文本粘贴不含 files，直接放行。
   */
  useEffect(() => {
    if (projectId !== null) return
    const onStashFiles = (event: Event): void => {
      const files = (event as CustomEvent<File[]>).detail
      if (Array.isArray(files) && files.length > 0) stashedFilesRef.current(files)
    }
    const onOpenLibrary = (): void => { setLibOpen(true); void refreshLibrary() }
    const onPaste = (event: ClipboardEvent): void => {
      const files = Array.from(event.clipboardData?.files ?? [])
      if (files.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      stashedFilesRef.current(files)
    }
    window.addEventListener(LOBBY_STASH_FILES_EVENT, onStashFiles)
    window.addEventListener(LOBBY_OPEN_LIBRARY_EVENT, onOpenLibrary)
    document.addEventListener('paste', onPaste, true)
    return () => {
      window.removeEventListener(LOBBY_STASH_FILES_EVENT, onStashFiles)
      window.removeEventListener(LOBBY_OPEN_LIBRARY_EVENT, onOpenLibrary)
      document.removeEventListener('paste', onPaste, true)
    }
  }, [projectId, refreshLibrary])

  /**
   * 拆分视频（右键菜单）：对**已有视频节点**抽帧 + 风格归纳，派生「帧图 + 归纳便签」。
   *
   * 原视频**不动** —— 它是画布上的正式节点；派生失败只是不落新节点（Host 侧也只清理
   * 本次新抽的帧）。抽帧要跑 ffmpeg、归纳要调 VLM，故先给一条进行中的 toast。
   */
  const handleSplitVideo = async (nodeId: string): Promise<void> => {
    if (projectId === null) return
    const node = nodes.find(candidate => candidate.id === nodeId)
    if (node === undefined || typeof node.url !== 'string' || node.url.length === 0) return
    pushToast(t('toastSplitVideoStart'))
    try {
      const payload = await splitStudioVideo(projectId, node.url, node.title ?? '')
      persistAfter(() => actions.addVideoStyleNodes(projectId, {
        ...payload,
        name: node.title ?? studioUiT()('defaultReferenceVideoTitle'),
        sourceVideoId: nodeId,
      }))
      pushToast(t('toastSplitVideoDone', { count: payload.frames.length }))
    } catch (cause) {
      pushToast(errorToastText(cause, t('failSplitVideo')), 'error')
    }
  }
  /**
   * CV-550：音频裁剪卡「重新裁剪」。走本地 ffmpeg（不花积分），成功落一张新卡
   * （`toolName: 'cut_audio'`，`sourceIds` 指向源音频节点），源节点保留。
   * 返回是否成功，供裁剪卡决定是否关闭。
   */
  const handleCutAudio = async (sourceNodeId: string, start: number, end: number): Promise<boolean> => {
    if (projectId === null) return false
    const source = nodes.find(candidate => candidate.id === sourceNodeId)
    if (source === undefined) {
      pushToast(t('vinAudCutSourceMissing'), 'error')
      return false
    }
    try {
      const payload = await cutStudioAudio(projectId, sourceNodeId, start, end)
      const startLabel = start.toFixed(1).replace(/\.0$/, '')
      const endLabel = end.toFixed(1).replace(/\.0$/, '')
      const sourceTitle = source.title ?? studioUiT()('kindAudio')
      persistAfter(() => actions.addAudioCutNode(projectId, {
        url: payload.url,
        title: `${sourceTitle} · ${studioUiT()('vinAudCutTitleSuffix')} ${startLabel}–${endLabel}s`,
        duration: payload.duration,
        start: payload.start,
        end: payload.end,
        sourceNodeId,
      }))
      pushToast(t('vinAudCutDone', { start: startLabel, end: endLabel }))
      return true
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      pushToast(t('vinAudCutFailed', { message }), 'error')
      return false
    }
  }
  /**
   * 2026-12-24：视频裁剪卡「重新裁剪」。走本地 ffmpeg（不花积分），成功落一张新卡
   * （`toolName: 'cut_video'`，`sourceIds` 指向源视频节点），源节点保留。
   * 返回是否成功，供裁剪卡决定是否关闭。
   */
  const handleCutVideo = async (sourceNodeId: string, start: number, end: number): Promise<boolean> => {
    if (projectId === null) return false
    const source = nodes.find(candidate => candidate.id === sourceNodeId)
    if (source === undefined) {
      pushToast(t('vinVidCutSourceMissing'), 'error')
      return false
    }
    try {
      const payload = await cutStudioVideo(projectId, sourceNodeId, start, end)
      const startLabel = start.toFixed(1).replace(/\.0$/, '')
      const endLabel = end.toFixed(1).replace(/\.0$/, '')
      const sourceTitle = source.title ?? studioUiT()('kindVideo')
      persistAfter(() => actions.addVideoCutNode(projectId, {
        url: payload.url,
        title: `${sourceTitle} · ${studioUiT()('vinVidCutTitleSuffix')} ${startLabel}–${endLabel}s`,
        duration: payload.duration,
        start: payload.start,
        end: payload.end,
        sourceNodeId,
        ...(payload.width !== undefined ? { mediaWidth: payload.width } : {}),
        ...(payload.height !== undefined ? { mediaHeight: payload.height } : {}),
      }))
      pushToast(t('vinVidCutDone', { start: startLabel, end: endLabel }))
      return true
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      pushToast(t('vinVidCutFailed', { message }), 'error')
      return false
    }
  }
  // 视口/面板状态：store 即时合并（画布受控渲染），磁盘保存防抖合并。
  const handleViewChange = useCallback((patch: Partial<StudioCanvasView>): void => {
    if (projectId === null) return
    actions.setView(projectId, patch)
    if (viewSaveTimer.current !== null) clearTimeout(viewSaveTimer.current)
    viewSaveTimer.current = setTimeout(() => {
      viewSaveTimer.current = null
      persist()
    }, VIEW_SAVE_DEBOUNCE_MS)
  }, [projectId, actions, persist])
  const handleDelete = useCallback((ids: string[]): void => {
    if (projectId === null || ids.length === 0) return
    // B-1 定案（2026-10-03）：删除 = 彻底删除、不可撤销（无回退口径）——确认是
    // 唯一防线，必须把下游引用方指名道姓列出来（A-13 残余缺口收口）。
    const removed = new Set(ids)
    const targets = nodes.filter(node => removed.has(node.id))
    const keys = new Set(targets.flatMap(node => [node.filename, node.url].filter((value): value is string => typeof value === 'string')))
    const referencing = keys.size > 0
      ? nodes.filter(node => !removed.has(node.id) && node.generationPrompt !== undefined
          && [...keys].some(key => node.generationPrompt!.includes(key)))
      : []
    const names = referencing.map(node => node.title ?? node.id).join(t('listSeparator'))
    const message = referencing.length > 0
      ? t('confirmForceDeleteReferenced', { count: referencing.length, names })
      : t('confirmForceDelete')
    void askConfirm({
      title: t('confirmForceDeleteTitle'),
      body: message,
      confirmLabel: t('confirmForceDeleteLabel'),
    }).then((confirmed) => {
      if (!confirmed) return
      persistAfter(() => actions.removeNodes(projectId, ids))
      setDetailNodeId(null)
    })
  }, [projectId, actions, persistAfter, nodes])
  const handleToggleVisibility = (id: string): void => {
    if (projectId === null) return
    const node = nodes.find(candidate => candidate.id === id)
    if (node === undefined) return
    actions.setVisibility(projectId, id, node.visible === false)
  }
  const handleReorder = (id: string, direction: 'front' | 'back' | 'forward' | 'backward'): void => {
    if (projectId === null) return
    persistAfter(() => actions.reorderNode(projectId, id, direction))
  }
  const handleUndo = useCallback((): void => {
    persistAfter(() => actions.undo())
  }, [persistAfter, actions])
  const handleRedo = useCallback((): void => {
    persistAfter(() => actions.redo())
  }, [persistAfter, actions])
  const handleRename = useCallback((id: string, title: string): void => {
    if (projectId === null) return
    persistAfter(() => actions.renameNode(projectId, id, title))
  }, [projectId, actions, persistAfter])
  // P9 参考托盘：节点字段更新（角色/强度/标记）走 updateNode 并持久化。
  // CR-041：CanvasSurface 的 onUpdateNode 也复用此处理器（已 useCallback 稳定）。
  const handleUpdateNode = useCallback((id: string, updates: Partial<StudioCanvasNode>): void => {
    if (projectId !== null) persistAfter(() => actions.updateNode(projectId, id, updates))
  }, [projectId, actions, persistAfter])
  // 引用到对话：把 @ref[显示名] 直接插入右侧聊天输入框光标处；上游 InputBar 是
  // 外部结构，找不到输入框时回退「复制 + 提示」（plan §4.1 ③ 的稳健退化）。
  const setNativeValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set
    if (setter !== undefined) setter.call(el, value)
    else el.value = value
  }
  const insertReferenceToken = (input: HTMLElement, token: string): boolean => {
    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      const start = input.selectionStart ?? input.value.length
      const end = input.selectionEnd ?? start
      const next = input.value.slice(0, start) + token + input.value.slice(end)
      setNativeValue(input, next)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.focus()
      const caret = start + token.length
      try { input.setSelectionRange(caret, caret) } catch { /* 非文本选择控件忽略 */ }
      return true
    }
    if (input.isContentEditable) {
      input.focus()
      const sel = window.getSelection()
      if (sel !== null && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0)
        range.deleteContents()
        const textNode = document.createTextNode(token)
        range.insertNode(textNode)
        range.setStartAfter(textNode)
        range.collapse(true)
        sel.removeAllRanges()
        sel.addRange(range)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      }
    }
    return false
  }
  // REQ-004 / R-P2-01：多选批量「引用到对话」——逐个插 chip（不可用时合并成一条
  // 纯文本 @ref 串降级），空格分隔，一次把整组选中素材交给 agent。
  const handleReferenceSelectedToChat = (ids: readonly string[]): void => {
    const picked = nodes.filter(node => ids.includes(node.id))
    if (picked.length === 0) return
    let chipOk = true
    for (const node of picked) {
      if (!insertAssetChip(node.id)) { chipOk = false; break }
    }
    if (chipOk) return
    let token: string
    try {
      token = picked.map(node => formatRefToken(node.id)).join(' ')
    } catch (cause) {
      pushToast(errorToastText(cause, t('failBuildReferenceToken')))
      return
    }
    const input = document.querySelector(
      '.csConversation textarea, .csConversation [contenteditable="true"], .csConversation input[type="text"]',
    )
    if (input instanceof HTMLElement && insertReferenceToken(input, token)) return
    void copyTextToClipboard(token, clipboardEnv()).then((result) => {
      pushToast(result.ok
        ? t('toastCopiedReferenceTokens', { count: picked.length, token })
        : formatClipboardResult(clipboardResultModel(result), studioUiT()))
    })
  }
  /**
   * 2026-12-23：图片「交给 agent 处理」卡 —— 节点引用 chip + 用户说明填进
   * 对话输入框并聚焦（不自动提交）。false 时卡片自己出失败提示。
   */
  const handleSendToAgent = (nodeId: string, text: string): boolean => insertAgentTask(nodeId, text)
  const handleReferenceToChat = (node: StudioCanvasNode): void => {
    // CV-114：优先插成输入框里的真 chip（与打 @ 选中候选同一产物，带文件图标、
    // 独立可删、hover 可出缩略图）。不可用时降级为纯文本 @ref 注入。
    // 2026-11-25：成功也出 toast —— 真机反馈「点了没效果」有一半是 chip 插进去了
    // 但输入框不在视线里（对话区收起 / 另一栏）。有回执才算完成了一次动作。
    if (insertAssetChip(node.id)) {
      const label = (node.title ?? '').trim()
      pushToast(label === '' ? t('toastReferencedToChat') : t('toastReferencedLabelToChat', {
      label: label.length > 18 ? `${[...label].slice(0, 17).join('')}…` : label,
    }))
      return
    }
    let token: string
    try {
      // 降级句柄用 node id（CV-114：id 唯一稳定，Host 侧另有标题兜底匹配）。
      token = formatRefToken(node.id)
    } catch (cause) {
      pushToast(errorToastText(cause, t('failBuildReferenceToken')))
      return
    }
    const input = document.querySelector(
      '.csConversation textarea, .csConversation [contenteditable="true"], .csConversation input[type="text"]',
    )
    if (input instanceof HTMLElement && insertReferenceToken(input, token)) return
    // CV-198：降级路径的结果也要出 toast —— 此前 `.catch(() => {})` 把失败吞了，
    // 用户会看到「已复制引用标记」却粘出个空。
    void copyTextToClipboard(token, clipboardEnv()).then((result) => {
      pushToast(result.ok
        ? t('toastCopiedReferenceToken', { token })
        : formatClipboardResult(clipboardResultModel(result), studioUiT()))
    })
  }
  /**
   * CV-065/066：技能广场「使用」。
   *
   * 语义是**把提示词插进对话输入框**，不自动发送、不注入 system prompt：
   * 用户不改不回车就什么都没发生（reserved 字段原则：不伪造已生效），也让
   * agent 自己决定要不要 `skill(name=X)` 加载正文（不污染模型决策）。
   * 找不到输入框时与 @ref 引用一样回退「复制 + 提示」。
   *
   * CV-066：work 态（已开项目）下**同时装载**到该项目的 activeSkills ——
   * 用户明确选了它，装载是自然结果；chip 常驻展示「已装载」，之后说
   * 「换个风格做一版」agent 仍会沿用该 skill。卸载走 chip 的 ×。
   * lobby 态没有项目可挂，只插提示词（用户回车后按消息里的技能名走软激活）。
   */
  const handleActivateSkill = (entry: SkillCatalogEntry): void => {
    setSkillMarketOpen(false)
    // CV-124：优先插**真 chip**（`⚡短标题`，整体可删；与 `/` 菜单选中同一产物）。
    // 管线不可用 / 无会话时降级为纯文本注入（CV-065 原行为）。
    const displayTitle = skillDisplayTitle(entry, snapshot.active)
    // CV-532：传条目本身，不再传注册名 —— 用户导入的技能不在内置目录里，
    // 按名反查会 miss，真 chip 就插不进去。
    if (insertSkillChip(entry)) {
      focusComposer()
      pushToast(t('toastSkillFilled', { title: displayTitle }))
    } else {
      const token = formatSkillToken(entry.name, entry.title)
      // REQ-005 v1.3（变体 A）：lobby 态宿主对话卡恢复可见（v1.2 的 CSS 隐藏已撤），
      // 技能提示词直接填宿主输入框；此时无会话则宿主输入框 inert（找不到元素），
      // 走 CV-198 降级复制。
      const input = document.querySelector(
        '.csConversation textarea, .csConversation [contenteditable="true"], .csConversation input[type="text"]',
      )
      if (input instanceof HTMLElement && insertReferenceToken(input, token)) {
        pushToast(t('toastSkillPromptFilled', { title: displayTitle }))
      } else {
        // CV-198：同上，降级复制的结果必须报出来（成功与失败各有各的文案）。
        void copyTextToClipboard(token, clipboardEnv()).then((result) => {
          pushToast(result.ok
            ? t('toastCopiedSkillPrompt', { token })
            : formatClipboardResult(clipboardResultModel(result), studioUiT()))
        })
      }
    }
    if (projectId !== null) {
      void activateSkill(projectId, entry.name).catch((cause) => {
        actions.setFailed(cause instanceof Error ? cause.message : t('failSkillLoad'), studioErrorCodeOf(cause))
      })
    }
  }
  /**
   * 案例弹窗「用同款技能」：先整段清掉旧草稿再插技能 chip。与「以此为参考创作」
   * 同一个「制作同款」语义 —— 旧提示词 + 新技能 chip 拼在一起等于两个创意混在一起。
   * 技能网格 / 技能广场仍走 handleActivateSkill（保留用户已输入的文本，只加 chip）。
   */
  const handleUseCaseSkill = (entry: SkillCatalogEntry): void => {
    fillComposerText('')
    handleActivateSkill(entry)
  }
  /**
   * 2026-12-21 首页改版：把提示词填进首页创作输入框（今日灵感 chips / 案例
   * 「制作同款 / 以此为参考创作」）。第一优先走宿主 input shell（actions.setDraft
   * 整段替换草稿 + focus，与用户打字同一份 Lexical 状态；不追加，旧草稿直接换掉）；
   * 管线不可用才退回 DOM 替换；都不行明确报错提示（不假装已填入）。
   */
  const handleFillPrompt = (text: string): void => {
    const content = text.trim()
    if (content === '') return
    if (fillComposerText(content)) {
      pushToast(t('toastPromptFilled'))
      return
    }
    const input = document.querySelector(
      '.csConversation textarea, .csConversation [contenteditable="true"], .csConversation input[type="text"]',
    )
    if (input instanceof HTMLElement) {
      if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
        if (!input.disabled && input.readOnly !== true) {
          setNativeValue(input, content)
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.focus()
          try { input.setSelectionRange(content.length, content.length) } catch { /* 非文本选择控件忽略 */ }
          pushToast(t('toastPromptFilled'))
          return
        }
      } else if (input.isContentEditable) {
        input.focus()
        const selection = window.getSelection()
        const range = document.createRange()
        range.selectNodeContents(input)
        selection?.removeAllRanges()
        selection?.addRange(range)
        if (insertReferenceToken(input, content)) {
          pushToast(t('toastPromptFilled'))
          return
        }
      }
    }
    pushToast(t('toastPromptFillFailed'), 'error')
  }
  const handleDeactivateSkill = (name: string): void => {
    if (projectId === null) return
    void deactivateSkill(projectId, name).catch((cause) => {
      actions.setFailed(cause instanceof Error ? cause.message : t('failSkillUnload'), studioErrorCodeOf(cause))
    })
  }
  const handleRetry = useCallback((id: string): void => {
    if (projectId === null) return
    void retryNode(projectId, id).catch((cause) => {
      actions.setFailed(cause instanceof Error ? cause.message : t('failRetry'), studioErrorCodeOf(cause))
    })
  }, [projectId, actions, retryNode])
  /**
   * CV-198：把节点内容写进**系统**剪贴板（粘到微信 / 文档）。
   *
   * 与同菜单里就地克隆节点的「复制」是两件事（见 CanvasContextMenu 的 props 注释）。
   * 结果一律出 toast：剪贴板的失败在浏览器里是**静默**的，不报出来用户只会觉得
   * 「点了没反应」。文案由 `clipboardResultMessage` 统一生成（含下一步怎么办）。
   */
  const handleCopyToClipboard = (node: StudioCanvasNode): void => {
    void copyNodeToClipboard(node, clipboardEnv()).then((result) => {
      pushToast(formatClipboardResult(clipboardResultModel(result), studioUiT()))
    })
  }
  /**
   * CV-020：把节点资产另存到本地。
   *
   * 资产由插件自己的 webServer 提供，与页面同源，`a[download]` 会被浏览器
   * 尊重（存到「下载」目录而非跳转打开）。万一将来资产挪到跨域地址，
   * `download` 会被忽略并退化为「在新标签打开」，仍可取回文件，不会静默失败。
   */
  const handleDownload = (node: StudioCanvasNode): void => {
    /**
     * REQ-041：分镜卡的「下载」下的是**这一段的产物**，不是节点产物 —— 段 URL
     * 由清单按 `segmentRef` 派生（节点上 `url` 恒空，也不许写，见 §9.7）。
     * 文件名直接取 URL 末段（`seg-<id>-voice.mp4`）：清单发的是哪一版就下哪一版，
     * 不在客户端再拼一遍命名规则，避免与宿主产物名漂移。
     */
    const segmentUrl = node.url !== undefined || node.segmentRef === undefined
      ? undefined
      : segmentMediaByRef.get(node.segmentRef)
    const url = node.url ?? segmentUrl
    if (url === undefined || url.length === 0) return
    if (node.url !== undefined && !canDownloadNode(node)) return
    const fromUrl = url.split('?')[0]?.split('/').pop()
    const name = node.url !== undefined
      ? assetDownloadName(node)
      : (fromUrl !== undefined && fromUrl.length > 0 ? fromUrl : `seg-${node.id.slice(0, 8)}.mp4`)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  }
  /**
   * CV-108：作废 / 恢复片段。失效片段不参与默认合成（compose 只收有效版），
   * 但仍留在画布上可回溯。恢复旧版时接管它的新版本自动作废，保证同一镜位
   * 只有一份有效——否则成片里会同时出现同一镜的两版。
   */
  const handleToggleRetire = useCallback((id: string): void => {
    if (projectId === null) return
    const current = nodesRef.current
    const next = toggleRetire(current, id)
    const byId = new Map(next.map((node) => [node.id, node] as const))
    persistAfter(() => {
      for (const node of current) {
        const updated = byId.get(node.id)
        if (updated === undefined || updated === node) continue
        actions.updateNode(projectId, node.id, { retired: updated.retired, supersededBy: updated.supersededBy })
      }
    })
  }, [projectId, actions, persistAfter])
  const handleTimelineSelect = useCallback((id: string): void => {
    actions.selectNode(id)
    setFocusNodeId(id)
    setDetailNodeId(null)
  }, [actions])
  // REQ-022：剧本门 / 分镜门的批准与驳回处理器随门删除 —— 阶段一的终点是
  // 「拍摄定稿」覆盖层里的「确认落地」按钮（见 handleLand）。
  // 订阅故事板写入信号：只关心当前项目，避免切项目时被别的项目的事件打乱。
  useEffect(() => {
    if (projectId === null) return
    setStoryboardRev(storyboardRevOf(projectId))
    return subscribeStoryboardRev((changed) => {
      if (changed === projectId) setStoryboardRev(storyboardRevOf(changed))
    })
  }, [projectId])

  // 阶段一自动打开覆盖层 —— 已改为**派生** `storyboardVisible`（见 projectId 下方）。
  // 原先这里是个 effect（workflow.state 变 storyboarding 就 openStoryboard），
  // 与画布错开一帧；CV-302 撤掉：可见性不再是「状态驱动的副作用」，而是一个
  // 可以从 (选中项目, workflow.state, 是否被关过) 直接算出来的值。

  /** 打开覆盖层：每次打开都复位到「列内」形态，避免残留上次的展开态。 */
  const openStoryboard = (): void => {
    setStoryboardFull(false)
    setStoryboardOpen(true)
  }

  /** 关闭覆盖层：记下「这个项目用户不想自动弹了」，并复位展开态与版本视图态。 */
  const closeStoryboard = (): void => {
    if (projectId !== null) setStoryboardDismissed(prev => new Set(prev).add(projectId))
    setStoryboardFull(false)
    setStoryboardOpen(false)
    setSbPanelOpen(false)
    setSbZoomUrl(null)
    // 版本视图态归零：下次打开回到活副本，不会莫名其妙停在某个历史版本上。
    setSbVersion(undefined)
    setSbCompareFrom(undefined)
  }

  // CV-311：iframe 内「点开看原图」的捕获拦截（文档保持零 JS，交互在父层）。
  // 命中判定在 src/storyboard-zoom.ts —— 事件 target 属于 iframe 自己的 realm，
  // 这里写 `instanceof Element` 恒为 false（真机踩过：判定提前 return ⇒ 从不
  // preventDefault ⇒ 照旧跳出系统浏览器），跨 realm 必须鸭子类型。
  const handleSbZoomCapture = useCallback((event: Event): void => {
    const href = storyboardZoomHref(event)
    if (href === null) return
    setSbZoomUrl(href)
  }, [])

  const detachSbZoomCapture = useCallback((): void => {
    const doc = sbZoomDocRef.current
    if (doc === null) return
    doc.removeEventListener('click', handleSbZoomCapture, true)
    sbZoomDocRef.current = null
  }, [handleSbZoomCapture])

  /** 在 iframe 当前 document 上挂捕获监听（幂等：同一 document 只挂一次）。 */
  const attachSbZoomCapture = useCallback((): void => {
    const doc = sbZoomFrameRef.current?.contentDocument ?? null
    if (doc === null) return
    if (sbZoomDocRef.current === doc) return
    detachSbZoomCapture()
    doc.addEventListener('click', handleSbZoomCapture, true)
    sbZoomDocRef.current = doc
  }, [detachSbZoomCapture, handleSbZoomCapture])

  // 覆盖层可见 / 换版 / 换项目都可能换 document ⇒ 重挂；隐藏即摘监听并关浮层。
  useEffect(() => {
    if (!storyboardVisible) {
      detachSbZoomCapture()
      setSbZoomUrl(null)
      return
    }
    attachSbZoomCapture()
    return () => { detachSbZoomCapture() }
  }, [attachSbZoomCapture, detachSbZoomCapture, projectId, sbCompareFrom, sbVersion, storyboardRev, storyboardVisible])

  /** 重拉版本摘要（面板用；失败把文案交给统一错误通道，不静默）。 */
  const refreshStoryboardVersions = useCallback((): void => {
    if (projectId === null) return
    void fetchStoryboardVersions(projectId).then(setSbVersions).catch((cause: unknown) => {
      actions.setFailed(cause instanceof Error ? cause.message : t('failReadVersions'), studioErrorCodeOf(cause))
    })
  }, [projectId, fetchStoryboardVersions, actions])

  /**
   * 版本写操作的统一包装：置忙 → 执行 → 重拉列表 → 复位视图态。
   *
   * `backToLive` 只在**回退**时为真：回退会替换活副本，此时继续停在旧的历史版本上
   * 会让用户以为「回退没生效」，所以回到活副本。
   */
  const runStoryboardWrite = (task: () => Promise<unknown>, backToLive: boolean): void => {
    if (projectId === null) return
    setSbBusy(true)
    void task().then(() => {
      refreshStoryboardVersions()
      setSbCompareFrom(undefined)
      if (backToLive) setSbVersion(undefined)
    }).catch((cause: unknown) => {
      actions.setFailed(cause instanceof Error ? cause.message : t('failOperation'), studioErrorCodeOf(cause))
    }).finally(() => { setSbBusy(false) })
  }

  const handleArchiveVersion = (): void => {
    if (projectId === null) return
    runStoryboardWrite(
      () => archiveStoryboardVersion(projectId, sbArchiveLabel, sbArchiveNote).then(() => {
        setSbArchiveLabel('')
        setSbArchiveNote('')
      }),
      false,
    )
  }

  const handleRestoreVersion = (version: string): void => {
    if (projectId === null) return
    runStoryboardWrite(() => restoreStoryboardVersion(projectId, version), true)
  }

  const handleRenameVersion = (version: string): void => {
    if (projectId === null) return
    runStoryboardWrite(() => renameStoryboardVersion(projectId, version, sbRenameText).then(() => {
      setSbRenaming(undefined)
      setSbRenameText('')
    }), false)
  }

  /**
   * 进入对比模式：渲染 `sbVersion`（缺省活副本），并与 `from` 做字段级差异高亮。
   *
   * 先探一次 diff 只为**在按钮上给出预期**（「对比（12 处）」）；真正的渲染由 iframe
   * 的 `from` 参数完成 —— 文档零 JS，没有注入通道，所以差异必须在 Host 侧算进 HTML。
   */
  const handleCompare = (from: string): void => {
    if (projectId === null) return
    setSbBusy(true)
    void fetchStoryboardDiff(projectId, from, sbVersion ?? 'live').then((result) => {
      setSbCompareFrom(from)
      if (result.total === 0) actions.setFailed(t('compareNoDiff'))
    }).catch((cause: unknown) => {
      actions.setFailed(cause instanceof Error ? cause.message : t('failCompare'), studioErrorCodeOf(cause))
    }).finally(() => { setSbBusy(false) })
  }

  /**
   * REQ-022：确认落地（覆盖层里的按钮）。
   *
   * 与审批条那条通道的关键差别：**落地是瞬时动作、不是停留态**（契约 §3.1）。
   * 成功后 Host 已把状态推到 `executing` 并写好画布，这里只需关掉覆盖层、
   * 重新拉画布与工作流。失败（blockers 非空）把 Host 的可读文案原样呈现 ——
   * 那条文案逐项列了「缺什么」，比客户端自己拼一句有用。
   */
  const handleLand = (): void => {
    if (projectId === null) return
    setLanding(true)
    // 刷新（画布 + 工作流）在 index.ts 的 landStoryboard 里收口 —— 与审批动作
    // 同一套通道，这里只管开关覆盖层与把失败文案交出去。
    //
    // CV-303（评审 SB-02）：**必须把当前选中的版本传下去**。按钮文案与 title 承诺
    // 「把历史版本 vN 落成画布节点」，而这里漏传 `sbVersion` 时落地的是**活副本**
    // —— 用户在最谨慎的那条路径（回看 → 对比 → 选版 → 落地）上静默拿到错内容，
    // 且落地后 `assertNotLanded` 单向后冻结、不可撤销。`undefined` 的语义 = 落活
    // 副本，由 `landStoryboard` 的缺省值承担，所以这里照传不另判。
    void landStoryboard(projectId, sbVersion).then(() => {
      closeStoryboard()
    }).catch((cause: unknown) => {
      actions.setFailed(cause instanceof Error ? cause.message : t('failLandStoryboard'), studioErrorCodeOf(cause))
    }).finally(() => { setLanding(false) })
  }
  const handleConfirmKeyframes = (): void => {
    if (projectId !== null) void confirmKeyframes(projectId).catch((cause) => {
      actions.setFailed(cause instanceof Error ? cause.message : t('failConfirmKeyframes'), studioErrorCodeOf(cause))
    })
  }
  // CV-051：打回关键帧 —— 与分镜驳回同一条交互（意见框复用 rejectFeedback）。
  const handleRejectKeyframes = (): void => {
    if (projectId !== null) {
      void rejectKeyframes(projectId, rejectFeedback).then(() => {
        setRejectFeedback('')
      }).catch((cause) => {
        actions.setFailed(cause instanceof Error ? cause.message : t('failRejectKeyframes'), studioErrorCodeOf(cause))
      })
    }
  }
  // P9.1：时间轴有效顺序（持久化 timeline → 过滤已删节点 → 新节点按 createdAt 补齐）。
  // CR-041：useMemo 缓存派生数组——非节点变化的重渲染（toast/设置等）不再重算。
  const timelineOrder = useMemo(() => deriveTimelineOrder(nodes, view.timeline), [nodes, view.timeline])
  /**
   * C2：镜号表（节点 id → 成片第几段，1 起）。
   *
   * 口径与底部时间轴**同源**：同一次 `isShotClip` 筛选 + 同一个 `timelineOrder`
   * 顺序 = `CanvasTimeline` 里 `clips` 的同一份序列（该处已改为直接 filter
   * isShotClip，所以这不是「两处碰巧一致」，而是同一个判断）。因此画布卡上的
   * `#N` 与轨道上的第 N 段永远是同一个数 —— 包括用户拖拽重排之后（重排写回
   * view.timeline → timelineOrder 变 → 两边一起变）。
   *
   * 不在 CanvasNode 里各自数：节点数组的顺序是画布渲染顺序，与成片顺序无关。
   */
  const shotIndexOf = useMemo(() => {
    const map = new Map<string, number>()
    let index = 0
    for (const node of timelineOrder) {
      if (!isShotClip(node)) continue
      index += 1
      map.set(node.id, index)
    }
    return map
  }, [timelineOrder])
  const handleTimelineReorder = (ids: string[]): void => {
    handleViewChange({ timeline: ids })
  }
  // CV-006：合成选择派生（排除勾选 + BGM 下拉 + 预计时长 + 软提示），纯函数收在
  // src/compose-selection.ts —— 时间轴工具栏与导出动作共用同一份结果，不再各算各的。
  const composeSelection = useMemo(
    () => resolveComposeSelection({
      ordered: timelineOrder,
      excluded: view.composeExcluded ?? [],
      ...(view.composeBgmNodeId !== undefined ? { bgmNodeId: view.composeBgmNodeId } : {}),
    }),
    [timelineOrder, view.composeExcluded, view.composeBgmNodeId],
  )
  // CV-006：切换某片段的纳入/排除态（时间轴勾选区）。作废片段不进排除表——
  // 它们在勾选区直接禁用，有效性（retired/supersededBy）与排除是正交维度。
  const handleComposeExcludeToggle = (id: string): void => {
    const current = view.composeExcluded ?? []
    const next = current.includes(id)
      ? current.filter(existing => existing !== id)
      : [...current, id]
    handleViewChange({ composeExcluded: next })
  }
  // CV-006：选定/取消 BGM。undefined = 回「不使用」；持久化随 view 走同一条防抖通路。
  const handleComposeBgmChange = (nodeId: string | undefined): void => {
    handleViewChange(nodeId === undefined ? { composeBgmNodeId: undefined } : { composeBgmNodeId: nodeId })
  }
  // S3：混音面板写回节点 audioTimeline（音量/淡变/duck）。走 updateNode + persistAfter
  // —— 与其它节点编辑同一条持久化与撤销通路。
  const handleNodeAudioTimelineUpdate = (id: string, patch: { audioTimeline?: AudioTimeline | undefined }): void => {
    if (projectId === null) return
    persistAfter(() => { actions.updateNode(projectId, id, patch) })
  }
  // P9.3：一键导出成片。取时间轴上 kind=video 的片段（按当前顺序）作为 clipIds，
  // 调 Host 合成路由，成功回写画布 video-composite 节点。
  // CV-141：**单片段也放行**（一镜整出，保留原生环境声）——旧版硬卡 ≥2 把这条路封死。
  // CV-006：clipIds 换为 composeSelection 派生结果（排除勾选已过滤），BGM 下拉
  // 选中的节点经同一 SDK 可选参传入 —— UI 与 agent 走完全相同的 /compose 通路。
  const handleComposeExport = async (): Promise<void> => {
    if (projectId === null || composeBusy) return
    const clipIds = composeSelection.clipIds
    if (clipIds.length < 1) {
      pushToast(t('toastNoVideoClipsForExport'), 'error')
      return
    }
    setComposeBusy(true)
    try {
      const { url, duration, width, height, audioComposition, warnings } = await composeStudioVideo(
        projectId,
        clipIds,
        // CV-006：失效 BGM 引用已在 composeSelection 里回退 undefined（不使用）。
        ...(composeSelection.bgmNode !== undefined ? [composeSelection.bgmNode.id] : []),
      )
      const composedId = newNodeId()
      // 若画布上存在「文案」节点（write_script 产物），把其正文随成片一起落盘展示。
      const scriptNode = nodes.find(node =>
        (node.kind === 'text' || node.kind === 'prompt') && /\u6587\u6848/.test(node.title ?? ''))
      const script = scriptNode?.text
      persistAfter(() => actions.addComposedVideo(projectId, {
        id: composedId,
        url,
        title: t('exportFilmTitle', { time: new Date().toLocaleString(getStudioLocaleSnapshot().active) }),
        duration,
        ...(typeof width === 'number' ? { mediaWidth: width } : {}),
        ...(typeof height === 'number' ? { mediaHeight: height } : {}),
        ...(typeof script === 'string' && script.length > 0 ? { script } : {}),
        ...(audioComposition !== undefined ? { audioComposition } : {}),
        sourceIds: composedSourceIds(clipIds, composeSelection.bgmNode?.id, scriptNode?.id),
      }))
      // 成片回写只落节点，不自动居中/适配视野 —— 视口只由用户主动操作改变。
      // CV-143：连音轨构成一起说清（「无声」这种结论不能只挂在角标上）。
      const audioLabel = audioComposition === undefined
        ? ''
        : t('audioCompSuffix', { label: t(AUDIO_COMPOSITION_KEYS[audioComposition]) })
      pushToast(t('toastFilmReady', { seconds: duration.toFixed(1), audio: audioLabel }), 'success')
      // CV-138 / CV-141：降级说明（多镜无 BGM 导致无声、探测失败回退等）逐条提示。
      for (const warning of warnings ?? []) pushToast(warning, 'error')
    } catch (cause) {
      pushToast(errorToastText(cause, t('failFilmCompose')), 'error')
    } finally {
      setComposeBusy(false)
    }
  }

  // CR-041：稳定画布子组件回调（配合 CanvasNode/CanvasEdges memo）。依赖只含
  // projectId/actions/persistAfter 等稳定引用——拖拽时 StudioFrame 虽因 store
  // 订阅重渲染，但这些回调引用不变，未移动节点不重渲染。onMediaNatural 经
  // nodesRef 读最新节点，避免闭包随 nodes 变化。
  const handleSelectNode = useCallback((id: string | null, multi?: boolean) => {
    actions.selectNode(id, multi)
  }, [actions])
  const handleSelectAllNodes = useCallback(() => { actions.selectAllNodes() }, [actions])
  /**
   * C1：点阶段轨道 → 选中该段全部产物 + 把视口对上去。
   *
   * 「可点击」必须有动作 —— 只做高亮的按钮是假按钮（比不可点更糟：用户会反复点）。
   * 这里给的动作是**定位该阶段产物**：点「定妆」就把定妆那几张卡选中并铺满视口。
   * 无产物的段在渲染层走 `:disabled`，不会进到这里。
   */
  const handleFocusStage = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return
    actions.selectNodes(ids)
    // 下一帧再对焦：zoomToSelection 读的是入参，同一 tick 内调用拿到的还是旧选中集，
    // 视口会对到上一次选中的地方（表现为「点了定妆，镜头却飞去了分镜」）。
    requestAnimationFrame(() => { surfaceRef.current?.zoomToSelection() })
  }, [actions])
  const handleMoveNode = useCallback((id: string, x: number, y: number) => {
    if (projectId === null) return
    actions.moveNode(projectId, id, x, y)
  }, [projectId, actions])
  const handleCopy = useCallback(() => {
    if (projectId !== null) actions.copySelected(projectId)
  }, [projectId, actions])
  const handlePaste = useCallback(() => {
    if (projectId !== null) persistAfter(() => actions.pasteNodes(projectId))
  }, [projectId, actions, persistAfter])
  const handleLinkLayers = useCallback((sourceIds: string[], targetId: string) => {
    if (projectId !== null) persistAfter(() => actions.linkLayers(projectId, sourceIds, targetId))
  }, [projectId, actions, persistAfter])
  // R-P0-12：断开选中边（Delete）；拖线落空 → 弹「新建节点并连线」菜单。
  // 二增量：target 带生成操作类型（isGenerationEdge）时断开要走确认 ——
  // sourceIds 是节点级重试 / agent 再生成的取材来源，删边等于改写后续产物；
  // 导入 / 参考边（import）直接断，不打扰。pendingUnlink 持边（不是快照），
  // 确认时按 id 重查节点，标题取的是最新值。
  const [pendingUnlink, setPendingUnlink] = useState<{ sourceId: string; targetId: string } | null>(null)
  const handleUnlinkNodes = useCallback((sourceId: string, targetId: string) => {
    if (projectId === null) return
    if (isGenerationEdge(nodesRef.current.find(node => node.id === targetId))) {
      setPendingUnlink({ sourceId, targetId })
      return
    }
    persistAfter(() => actions.unlinkNodes(projectId, sourceId, targetId))
  }, [projectId, actions, persistAfter])
  const handleLinkDropEmpty = useCallback((screenX: number, screenY: number, worldX: number, worldY: number, sourceId: string) => {
    setEdgeCreateMenu({ x: screenX, y: screenY, worldX, worldY, sourceId })
  }, [])
  const handleNodeTextSubmit = useCallback((id: string, text: string) => {
    if (projectId !== null) persistAfter(() => actions.updateNode(projectId, id, { text }))
  }, [projectId, actions, persistAfter])
  const handleNodeOpenDetail = useCallback((node: StudioCanvasNode) => {
    actions.selectNode(node.id)
    setDetailNodeId(node.id)
  }, [actions])
  const handleNodeOpenPlayback = useCallback((node: StudioCanvasNode) => {
    actions.selectNode(node.id)
    // 两个播放浮层互斥：段产物格开着时点视频卡，先关那一个（否则两段声音叠在一起）。
    setSegmentPlayback(null)
    setPlaybackNodeId(node.id)
  }, [actions])
  const handleNodeOpenPreview = useCallback((node: StudioCanvasNode) => {
    actions.selectNode(node.id)
    setPreviewNodeId(node.id)
  }, [actions])
  const handleNodeOpenWebPage = useCallback((node: StudioCanvasNode) => {
    actions.selectNode(node.id)
    setWebPreviewNodeId(node.id)
  }, [actions])
  const handleCanvasContextMenu = useCallback((node: StudioCanvasNode, x: number, y: number) => {
    setBlankMenu(null)
    setMenu({ node, x, y })
  }, [])
  const handleBlankContextMenu = useCallback((x: number, y: number, worldX: number, worldY: number) => {
    setMenu(null)
    setBlankMenu({ x, y, worldX, worldY })
  }, [])
  const handleMediaNatural = useCallback((id: string, naturalWidth: number, naturalHeight: number) => {
    // CV-013：分辨率缺失时回填真实宽高（详情面板「分辨率」显示）；
    // CV-188：**不一致也纠正**（此前只在 `mediaWidth === undefined` 时回填）—— 客户端是
    // 唯一知道真实像素的一方（媒体已加载），而落盘值可能是假值：典型是视频节点，其真实
    // 产物像素由供应商决定（Drama 恒 864×480），而落盘曾是档位声明值（1280×720 / 1280×736）。
    // 只补「缺失」的话这些错值会**永远**留在画布上（详情面板给每个视频显示假数字）。
    // 写入值就是自然尺寸本身 ⇒ 第二次加载必然相等，**不会反复写盘**（与下面那条同一性质）。
    // CV-029 → CV-284：自愈目标 = **自然像素**（100% 视图 1:1，唯一规则见
    // canvas-aspect.ts 的 frameSizeOf）。锁定节点只回填分辨率、不动框。
    // 修正后各条件不再满足，不会循环触发。
    if (projectId === null || naturalWidth <= 0) return
    const target = nodesRef.current.find((node) => node.id === id)
    if (target === undefined) return
    /**
     * REQ-041 守卫：**非媒体节点不参与自然尺寸自愈**。
     *
     * 分镜卡是 text 卡，卡上那段视频只是「这一屏产物」的预览条（REQ-041）；
     * 它的自然像素（960×540）与卡片几何无关。放它进来会走下面的 `frameSizeOf`
     * 把 300×200 的分镜稿改成 960×588 并 `updateNode` 落盘 —— 清单回来几秒内
     * 画布被改（版本 +1、undo 脏、分镜托盘按旧几何算 ⇒ 重叠），直接违反
     * REQ-041 §9.7「不写画布、不加持久字段、不产生脏版本」。
     */
    if (target.kind !== 'image' && target.kind !== 'video' && target.kind !== 'audio') return
    const updates: Partial<StudioCanvasNode> = {}
    if (target.mediaWidth !== naturalWidth || target.mediaHeight !== naturalHeight) {
      updates.mediaWidth = naturalWidth
      updates.mediaHeight = naturalHeight
    }
    if (!target.locked) {
      // CV-508：自愈目标 = **档位固定框**（素材按最近档归一到 16:9 / 1:1 / 9:16）。
      const tier = aspectTierOf({ width: naturalWidth, height: naturalHeight })
      // C10：比的必须是**画面区域**的比例，不是整张卡的比例。卡片比画面高
      // NODE_CHROME_HEIGHT（头 + 脚），拿卡片比例去比画面比例，任何卡片都会
      // 被判成「偏了」，于是每加载一次媒体就重设一次尺寸；而且重设的值也是错的
      // （frameSizeOf 会把 chrome 再算一遍）。逆运算 mediaBoxOf 就在同一模块里，
      // 和 frameSizeOf 共用同一个常量，不会各写各的。
      // **从未量过分辨率**的节点（mediaWidth/Height 缺失 —— 旧规则落盘的框、
      // 或探测失败落下的占位）在首次加载时按档位重设并回填。
      //
      // 已测量的节点只走「比例偏差 >5%」那条，而比的是**档位比例**而不是素材
      // 真实比例：归一之后框应当等于那一档的比例（画面用 contain 居中、黑边
      // 填充）。若框还是素材真实比（例如 16:10 的框），它与档位脱节 ⇒ 重设。
      // 用户手调过的框若比例本就与档位一致（绝大多数情况），不触发 ⇒ 不会被
      // 自愈踩掉。
      //
      // 判据本身在 canvas-aspect 的 `mediaBoxOffTier`（纯函数、可单测）——
      // 这条判据决定「用户手调过的框会不会被自动规则踩掉」，不能只活在组件里。
      const neverMeasured = target.mediaWidth === undefined || target.mediaHeight === undefined
      const ratioOff = mediaBoxOffTier(target, tier)
      if (neverMeasured || ratioOff) {
        // 重算**节点框**（画面 + chrome）。与写盘路径同一函数，避免与
        // canvas-aspect 的档位固定规则漂移。
        const display = tierFrameSizeOf(tier)
        if (display.width !== target.width || display.height !== target.height) {
          updates.width = display.width
          updates.height = display.height
        }
      }
    }
    if (Object.keys(updates).length === 0) return
    persistAfter(() => actions.updateNode(projectId, id, updates))
  }, [projectId, actions, persistAfter])

  // REQ-005 v1.3（变体 A）：首页创意提交改走宿主发送链路（DivertConversation 的
  // lobby 认领拦截，见 index.ts）—— handleCreateFromIdea 及其三态降级注入随
  // LobbyComposer 退役：认领失败时返回 error，宿主自己保草稿，无需第二份降级。

  const canvasBody = ((): React.ReactNode => {
    if (projectId === null) {
      // Lobby 态（CV-064 + REQ-005 v1.3 变体 A）：无任何项目 → 品牌条 + 宿主对话卡。
      // 创意输入走宿主卡（发送拦截分支认领 draft 目录建项目，见 index.ts
      // DivertConversation）；规格行挂宿主 conversation.input.dock 槽（LobbySpecRow）。
      // 宿主对话槽照旧挂载（**不再 CSS 隐藏**，v1.2 的隐藏已撤销），进项目后布局切回。
      return (
        <LobbyHero
          onOpenLibrary={() => { setLibOpen(true); void refreshLibrary() }}
          // P1 登录闭环：只有已登录才把真名传下去 —— 未登录 / 未配置账号体系由
          // LobbyHero 自己退到中性称呼（不给假身份兜底）。判据与 RailStrip 同源。
          userName={signedInName}
        />
      )
    }
    // CV-064 二期：有项目但尚无对话（lobby-pending 态）→ 中栏不渲染画布，
    // 聊天居中 + 推荐技能横滚。首条消息发出（blank 翻转）后自动进入 work。
    // DD-10：这里不再一律返回 null —— 中栏第一行放「开拍前条」，与 work 态的
    // 「工具栏 + 工作流条」同位置，中栏顶部于是在两态之间连续（首屏第一次能
    // 看到这个项目锁了什么规格、走到哪一段）。
    // slateView 为 null 只可能是「未选项目」，而那种情况已经在上面走 LobbyHero
    // 分支了；这里仍保留兜底分支，是为了不让「模型缺失」变成一次空渲染。
    if (!hasConversation) {
      return slateView === null ? null : <SlateBar view={slateView} />
    }
    return (
      <>
        <div className="csCanvasBody">
          {/* REQ-003 Step 2：「改提示词」改为画布就地浮层；CV-272 起浮层 id 受控于
              宿主（promptEditNodeId）—— 工具条「改提示词」与右键「修改提示词」
              打开同一个面板；双击节点的「查看详情」仍走 handleNodeOpenDetail。
              浮层参考区依赖与详情抽屉同一份来源。REQ-040 A：showAuxiliary /
              onToggleShowAuxiliary 供历程状态条「辅助卡」开关使用 —— 与自由画布
              共用宿主的同一份状态。 */}
          <CanvasSurface
            nodes={visibleNodes}
            segmentMediaByRef={segmentMediaByRef}
            segmentOverrideByRef={segmentOverrideByRef}
            onOpenSegmentPlayback={(ref, shot) => { setPlaybackNodeId(null); setSegmentPlayback({ ref, shot }) }}
            resolutionInherit={resolutionInherit}
            shotIndexOf={shotIndexOf}
            view={view}
            onViewChange={handleViewChange}
            showAuxiliary={showAuxiliary}
            onToggleShowAuxiliary={() => { setShowAuxiliary(value => !value) }}
            showDeprecated={showDeprecated}
            onShowDeprecatedChange={setShowDeprecated}
            onRestoreVersion={handleToggleRetire}
            selectedNodeId={selectedNodeId}
            selectedNodeIds={selectedNodeIds}
            onSelectNode={handleSelectNode}
            onSelectAllNodes={handleSelectAllNodes}
            onMoveNode={handleMoveNode}
            onUpdateNode={handleUpdateNode}
            onBeginEdit={beginEdit}
            onPersist={persist}
            onRemoveNodes={handleDelete}
            onCopy={handleCopy}
            onPaste={handlePaste}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onLinkLayers={handleLinkLayers}
            onUnlinkNodes={handleUnlinkNodes}
            onLinkDropEmpty={handleLinkDropEmpty}
            onRename={handleRename}
            onNodeTextSubmit={handleNodeTextSubmit}
            onNodeOpenDetail={handleNodeOpenDetail}
            onNodeOpenPlayback={handleNodeOpenPlayback}
            onNodeOpenPreview={handleNodeOpenPreview}
            onNodeOpenWebPage={handleNodeOpenWebPage}
            onContextMenu={handleCanvasContextMenu}
            onBlankContextMenu={handleBlankContextMenu}
            onRetry={handleRetry}
            onMediaNatural={handleMediaNatural}
            {...(queueNote !== null ? { queueNote } : {})}
            focusNodeId={focusNodeId}
            ref={surfaceRef}
            minimapVisible={view.minimapVisible}
            onFitClamped={handleFitClamped}
            onToast={pushToast}
            onUploadMedia={handleUploadMediaForRef}
            onNodeReferenceToChat={handleReferenceToChat}
            onSendToAgent={handleSendToAgent}
            onCutAudio={handleCutAudio}
            onCutVideo={handleCutVideo}
            onNodeDownload={id => {
              // REQ-031 F4：工具条 video 三项之「下载」——复用右键菜单同一 Host 通路。
              const target = nodes.find(candidate => candidate.id === id)
              if (target !== undefined) handleDownload(target)
            }}
            onNodeAddToLibrary={id => {
              // CV-283：工具条 image「添加到资产库」——与右键菜单同一 LibImportDialog。
              setLibImportNodeId(id)
            }}
            allNodes={nodes}
            libraryAssets={libraryAssets}
            // CV-272：右键「修改提示词」与工具条「改提示词」共用同一个就地浮层。
            promptEditNodeId={promptEditNodeId}
            onPromptEditNodeIdChange={setPromptEditNodeId}
            {...(projectId === null ? {} : { onResolveRefs: resolveRefsForProject })}
            // 抽屉压在画布下缘：工具条与浮层都必须知道它占了多少，才不会被它盖住。
            detailInset={detailOpen ? detailHeight : 0}
          />
          {nodes.length === 0 && <CanvasEmptyHint />}
          {/* 参考素材浮动托盘：2026-11-24 用户拍板**隐藏**，不再渲染。它固定在画布
              左上角（.csReferenceFloat，z-index 20），会盖住画布内容与节点。节点上的
              `isReference` 标记、`referenceRole/Strength` 数据都保留不动——隐藏的只是
              这一块 UI，不是能力。要回看参考素材时另辟工具栏 / 抽屉入口。 */}
          {view.layersOpen && (
            <aside className="csCanvasLayers">
              <LayerPanel
                nodes={nodes.filter(node => !isAgentReviewNode(node) && !isShotCoverNode(node))}
                selectedNodeIds={selectedNodeIds}
                onSelect={(id, multi) => {
                  actions.selectNode(id, multi)
                  // CV-009：图层面板点击同步居中定位（复用时间轴的 focusNodeId 机制）。
                  setFocusNodeId(id)
                }}
                onSelectIds={ids => { actions.selectNodes(ids) }}
                onDelete={handleDelete}
                onToggleLock={id => { if (projectId !== null) persistAfter(() => actions.toggleLock(projectId, id)) }}
                onToggleVisibility={handleToggleVisibility}
                onReorder={handleReorder}
              />
            </aside>
          )}
          {/* CV-246：生成历史抽屉——右侧滑出浮层，与图层浮层同级（.csCanvasBody 内
              ⇒ 只占画布宽、不压宿主右栏）。状态徽章用全量 nodes（含 retired）。 */}
          {historyOpen && projectId !== null && (
            <HistoryDrawer
              projectId={projectId}
              nodes={nodes}
              onClose={() => { setHistoryOpen(false) }}
              onCanvasReloaded={async () => { await props.reloadCanvas(projectId) }}
              onLocate={(id) => {
                // CV-246a：历史卡片「定位」= 与双击素材同一条详情入口 + 画布居中
                // （CV-009 的 focusNodeId 机制，与图层面板点击同一份实现）。
                actions.selectNode(id)
                setDetailNodeId(id)
                setFocusNodeId(id)
              }}
            />
          )}
          {/* 节点详情抽屉：挂在 .csCanvasBody 内 ⇒ 天然「只占画布宽、不压宿主右栏」，
              底边即容器底边 = 时间轴顶边（时间轴是 .csCanvasBody 的下一个兄弟），
              不需要任何「测时间轴高度再减」的浮点账。 */}
          {detailOpen && selectedNode !== null && (
            <NodeDetailDrawer
              node={selectedNode}
              allNodes={nodes}
              height={detailHeight}
              onHeightChange={setDetailHeightPersisted}
              onClose={() => { setDetailNodeId(null) }}
              onRename={handleRename}
              onSetOpacity={(id, opacity) => { if (projectId !== null) persistAfter(() => actions.setOpacity(projectId, id, opacity)) }}
              onToggleFlip={(id, axis) => {
                const target = nodes.find(candidate => candidate.id === id)
                if (target === undefined || projectId === null) return
                persistAfter(() => actions.updateNode(projectId, id, { [axis]: !target[axis] }))
              }}
              onToggleLock={id => { if (projectId !== null) persistAfter(() => actions.toggleLock(projectId, id)) }}
              onToggleVisibility={handleToggleVisibility}
              onReorder={handleReorder}
              onDelete={id => { handleDelete([id]) }}
              onRetry={handleRetry}
              onCancel={() => { void cancelCurrentTurn() }}
              onUpdateNode={handleUpdateNode}
              onReferenceToChat={handleReferenceToChat}
              onDownload={handleDownload}
              libraryAssets={libraryAssets}
              // REQ-003：新增参考必须换句柄（产物名直接当参考会 500）——
              // 解析在 Host 侧，客户端只负责把结果写回 generationPrompt。
              {...(projectId === null ? {} : { onResolveRefs: resolveRefsForProject })}
            />
          )}
        </div>
        <CanvasTimeline
          ordered={timelineOrder}
          selectedNodeId={selectedNodeId}
          onSelect={handleTimelineSelect}
          onReorder={handleTimelineReorder}
          onCompose={handleComposeExport}
          composeBusy={composeBusy}
          composeClipCount={composeSelection.clipIds.length}
          composeEstSeconds={composeSelection.estSeconds}
          composeWarnings={composeSelection.warnings}
          composeExcluded={view.composeExcluded ?? []}
          composeBgmNodeId={composeSelection.bgmNode?.id}
          onToggleComposeExcluded={handleComposeExcludeToggle}
          onComposeBgmChange={handleComposeBgmChange}
          onUpdateNode={handleNodeAudioTimelineUpdate}
        />
      </>
    )
  })()

  // CV-064：lobby / lobby-pending / work 三种布局形态。lobby = 无项目（聊天
  // 居中 + 右上角新建）；lobby-pending = 有项目但还没聊过（聊天居中、无新建）；
  // work = 有对话（聊天回右栏）。切换完全由 CSS grid 完成（见 styles.ts），
  // 对话槽不做条件渲染 —— 卸载重建会丢草稿、滚动位置与会话绑定。
  const mode = projectId === null ? 'lobby' : hasConversation ? 'work' : 'lobby-pending'
  // 2026-12-22：左栏导航当前项（效果图 .nav-item.active）。浮层打开时归对应入口；
  // 否则首页/项目按是否选中项目二选一。写进 aria-current="page"，样式据此高亮。
  const railActive: 'home' | 'skills' | 'assets' | 'projects' = skillMarketOpen
    ? 'skills'
    : libOpen
      ? 'assets'
      : projectCenterOpen || projectId !== null
        ? 'projects'
        : 'home'

  return (
    <div
      className="csFrame"
      data-mode={mode}
      data-rail={railCollapsed ? 'strip' : 'full'}
      data-chat={chatCollapsed ? 'strip' : 'full'}
    >
      <aside className="csProjects">
        {railCollapsed ? (
          /* DD-08 / R8：收起态整块换成无状态的缩略条（理由见 RailStrip.tsx 模块注释：
             这里刻意不用 CSS 隐藏 —— ProjectList 里有内联表单、重命名草稿等临时态，
             收起左栏本来就该把它们收干净，展开回来应是干净的一份列表）。 */
          <RailStrip
            projects={projects}
            selectedProjectId={selectedProjectId}
            onExpand={() => { setRailCollapsedPersisted(false) }}
            onOpen={openProject}
            userName={signedInName}
          />
        ) : (
          <>
            <div className="csBrandHeader">
              {/* REQ-005 / CV-256：品牌区即「回首页」入口（方案 §5.3 —— 此前全仓
                  没有任何用户可达的回首页动作，LogoMark 只是个图形）。只包品牌
                  那一半：收起按钮同在栏头，嵌进本按钮会变成 button 套 button。 */}
              <button
                type="button"
                className="csBrandHome"
                title={t('railHomeTitle')}
                aria-label={t('railHomeTitle')}
                onClick={goHome}
              >
                <LogoMark size={22} />
                <div className="csBrandMeta">
                  <span className="csBrandNameRow">
                    <span className="csBrandName">{BRAND.name}</span>
                    {typeof billingPlanName === 'string' && billingPlanName.trim() !== '' && (
                      <span className="csBrandPlan">{billingPlanName.trim()}</span>
                    )}
                  </span>
                  {commonT('brandNameZh') !== '' && (
                    <span className="csBrandSub">{commonT('brandNameZh')}</span>
                  )}
                </div>
              </button>
              {/* DD-08 / R8：整栏显隐的控制常驻栏头（不放列表段头 —— 段头随列表滚动）。 */}
              <button
                type="button"
                className="csBrandCollapse"
                title={t('railCollapseProjects')}
                aria-label={t('railCollapseProjects')}
                onClick={() => { setRailCollapsedPersisted(true) }}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M9.5 4.5 6 8l3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M2.5 3.5v9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            {/* REQ-030：「＋ 新建创作」主按钮 —— 新建项目入口唯一（D4），点它跳首页
                创作台。原列表顶部「+ 新建项目」按钮随左栏重排退役。
                2026-12-22：对齐首页改版效果图 .new-btn —— accent 淡底渐变 + accent
                描边 + 右侧 ⌘ N 键位角标（快捷键已在下方 useEffect 接线）。 */}
            <button
              type="button"
              className="csRailCreate"
              title={t('railNewProjectTitle')}
              disabled={creating}
              onClick={goHome}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span>{t('railCreate')}</span>
              <span className="csRailCreateKbd" aria-hidden="true">⌘ N</span>
            </button>
            {/* REQ-030 ②A：菜单项（首页 / 技能 / 资产 / 项目）。灵感 = 置灰占位
                「即将上线」（div + aria-disabled，不可点）；技能 / 资产 / 项目 =
                既有浮层的纯增量入口（CV-065 SkillMarket / REQ-001 AssetLibraryPage /
                ProjectCenter，lobby / work 共用）。
                2026-12-22：对齐效果图 .nav-item —— 当前项走 aria-current="page"
                （淡底渐变 + 左缘竖条 + accent 图标），右侧挂真实计数徽标。 */}
            <nav className="csRailMenu" aria-label={t('railMenuAria')}>
              <button
                type="button"
                className="csRailMenuItem"
                aria-current={railActive === 'home' ? 'page' : undefined}
                onClick={goHome}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m3 10.5 9-7.5 9 7.5" />
                  <path d="M5 9.5V21h14V9.5M9.5 21v-6h5v6" />
                </svg>
                {t('navHome')}
              </button>
              {/* 2026-12-18：灵感页签先隐藏（保留代码与占位语义，仅加 hidden 不可见），
                  后续需要时去掉 hidden 即可恢复。 */}
              <div className="csRailMenuItem" aria-disabled="true" title={t('railComingSoon')} hidden>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
                  <path d="M19 15v4M17 17h4M5 16v3M3.5 17.5h3" />
                </svg>
                {t('railInspiration')}
              </div>
              <button
                type="button"
                className="csRailMenuItem"
                aria-current={railActive === 'skills' ? 'page' : undefined}
                onClick={() => { setSkillMarketOpen(true) }}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
                  <path d="M19 15v4M17 17h4M5 16v3M3.5 17.5h3" />
                </svg>
                {t('railSkills')}
                <span className="csRailMenuBadge">{VISIBLE_CATALOG.length}</span>
              </button>
              <button
                type="button"
                className="csRailMenuItem"
                aria-current={railActive === 'assets' ? 'page' : undefined}
                onClick={() => { setLibOpen(true); void refreshLibrary() }}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m12 3-9 4.5 9 4.5 9-4.5L12 3Z" />
                  <path d="m3 12 9 4.5 9-4.5M3 16.5 12 21l9-4.5" />
                </svg>
                {t('railAssets')}
                <span className="csRailMenuBadge">{libraryAssets.length}</span>
              </button>
              {/* 2026-12-22：需求——「项目」页签暂时隐藏（保留代码与 ProjectCenter
                  入口，后续需要时去掉 hidden 即可恢复）；项目管理动作改由每条项目
                  行 hover 出的「⋯」菜单承载。 */}
              <button
                type="button"
                className="csRailMenuItem"
                aria-current={railActive === 'projects' ? 'page' : undefined}
                hidden
                onClick={() => { setProjectCenterOpen(true) }}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="14" rx="3" />
                  <path d="M7 5v14M17 5v14M3 10h4M3 14h4M17 10h4M17 14h4" />
                </svg>
                {t('navProjects')}
                <span className="csRailMenuBadge">{projects.length}</span>
              </button>
            </nav>
            {/* CV-070：列表区独立滚动 —— 段头 + 项目行共享同一个滚动容器；
                滚到这里时左下角用户卡仍固定可见。REQ-030：段头（「项目」+「＋」
                新建分组）随 ProjectList 渲染 ——「＋」开的是列表内部的分组名表单；
                段头「刷新」按钮按拍板口径摘除（错误卡仍有重试）。 */}
            <div className="csProjectsScroll">
              <ProjectList
                recentOnly
                onOpenAll={() => { setProjectCenterOpen(true) }}
                projects={projects}
                groups={groups}
                selectedProjectId={selectedProjectId}
                phase={phase}
                error={error}
                errorCode={errorCode}
                errorParams={errorParams}
                creating={creating}
                onRefresh={() => void refreshProjects()}
                // REQ-005 / D4：两个新建入口都改跳首页（新建入口唯一）。v1.3 变体 A
                // 下分组预选随规格行的「分组砍掉」退役，这里只回首页。
                onNewInGroup={(_groupId) => { goHome() }}
                onOpen={openProject}
                onDelete={deleteProject}
                onRenameProject={renameProject}
                onOpenProjectFolder={handleOpenProjectFolder}
                onMoveToGroup={moveProjectToGroup}
                onCreateGroup={createGroup}
                onRenameGroup={renameGroup}
                onDeleteGroup={deleteGroup}
                onOpenSettings={(code) => { setSettingsFocus(settingsFocusForCode(code)); setSettingsOpen(true) }}
                // 2026-11-06（会话 18 §13）：错误卡要有用户可用的关闭出口。
                onDismissError={() => { actions.dismissError() }}
                effectTest={effectTest}
                onRunEffectTests={(round, cases) => { void runEffectTests(round, cases) }}
                workflows={workflows}
                sessionActivity={sessionActivity}
              />
            </div>
            {/* CV-069 / CV-070：左栏底部用户卡（三态常驻）。套餐 / 积分卡、设置入口、
                外观切换都已收进这张卡的弹层；账户条本身完整露出。 */}
            <UserCard
              openRequest={openUserRequest}
              onOpenSettings={(tab) => { setSettingsFocus(tab === undefined ? undefined : { tab }); setSettingsOpen(true) }}
              auth={auth.status === 'unconfigured' ? undefined : auth}
              onOpenLogin={() => { setLoginOpen(true) }}
              creditsView={creditsState.view}
              creditsLoading={creditsState.loading}
              creditsFailure={creditsState.failure}
              onRefreshCredits={() => { void refreshCredits(true) }}
              planName={billingPlanName}
              onOpenBilling={openBilling}
              onBuyCredits={openBilling}
            />
          </>
        )}
      </aside>
      {/* 2026-12-21 首页改版：顶栏必须挂在 .csFrame 直下（不能包进 .csCanvas），
          否则 sticky 的包含块只有 hero 那 278px，滚动后顶栏会跟着滚走；
          网格里让它跨 1/4 行 + .csCanvas 顶部留 58px，详见 styles.ts。 */}
      {mode !== 'work' && (
        <ContentTopbar
          signedIn={auth.status === 'signed-in'}
          localMode={auth.status === 'unconfigured'}
          userName={signedInName}
          creditsView={creditsState.view}
          creditsLoading={creditsState.loading}
          creditsFailure={creditsState.failure}
          planName={billingPlanName}
          themeLight={sbLight}
          onToggleTheme={() => { theme.setTheme(sbLight ? 'dark' : 'light') }}
          onOpenBilling={openBilling}
          onOpenUser={() => {
            if (auth.status === 'signed-out') setLoginOpen(true)
            else setOpenUserRequest(value => value + 1)
          }}
        />
      )}
      <main
        className="csCanvas"
        onDragOver={(event) => {
          // P8.1：允许把本地文件拖到画布区域，松手即上传落节点。
          // （视频在更外层就被 capture 接管了，走不到这里。）
          if (event.dataTransfer.types.includes('Files')) event.preventDefault()
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          // REQ-005 v1.3（变体 A）：首页（无项目）没有画布可落 —— 放行冒泡，让宿主
          // 的附件拖放链路自己收口（入库 + 遮罩 reset 一并归宿主管）。
          if (projectId === null) return
          // 截断冒泡：宿主的附件拖放挂在 document 上（非 capture、不分落点），不截断的话
          // 同一批文件还会被它按「对话图片附件」再处理一次 —— 拖视频出「仅支持图片」的
          // 错，拖图片则既落画布又塞进对话草稿。落在这里的文件就该由画布独占。
          event.stopPropagation()
          handleDroppedFiles(Array.from(event.dataTransfer.files))
          // 遮罩卡死根因修复：吞掉 drop 后宿主 document 收不到 drop，其 dragover
          // 建立的上传遮罩永远等不到收口 ⇒ 遮罩常驻。补一发合成 dragend 让宿主
          // reset（宿主的 dragend → reset 不读事件字段；isTrusted 不校验需真机确认）。
          window.dispatchEvent(new Event('dragend'))
        }}
      >
        {/* 2026-08-31：顶部工具栏按组控制显示（TOOLBAR_VISIBILITY，见 CanvasToolbar.tsx）；
            隐藏的组功能全部保留，经节点右键菜单 / 快捷键 / 详情面板触发。 */}
        <CanvasToolbar
          canUndo={historyIndex >= 0}
          canRedo={historyIndex + 1 < historyLength}
          selectedCount={selectedNodeIds.length}
          hasSelection={selectedNodeIds.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onDelete={() => { handleDelete(selectedNodeIds) }}
          onGroup={() => { if (projectId !== null) persistAfter(() => actions.groupSelected(projectId)) }}
          onUngroup={() => {
            if (selectedNode !== null && selectedNode.kind === 'group' && projectId !== null) {
              persistAfter(() => actions.ungroup(projectId, selectedNode.id))
            }
          }}
          onAutoArrange={() => {
            if (projectId === null) return
            // 按制作流程阶段排列画布节点，排完适配视野。
            // CV-244：隐藏态下排布只对可见子集计算——隐藏节点不占槽位（BUG-004）。
            // D-1：辅助卡默认收起，同样不占槽位（layoutOverVisible 口径一致）。
            const restricted = !showDeprecated || !showAuxiliary
            const ids = restricted ? visibleNodes.map(n => n.id) : undefined
            persistAfter(() => actions.autoArrange(projectId, ids, true,
              restricted ? { layoutOverVisible: true } : undefined))
            fitPendingRef.current = true
            setFitRequestedAt(Date.now())
          }}
          // REQ-036：历程瀑布流视图开关 —— 随视口持久化（view.waterfall），
          // 默认关闭（老项目零迁移）。布局投影与一次性适配都在 CanvasSurface 内。
          waterfall={view.waterfall === true}
          onToggleWaterfall={() => { handleViewChange({ waterfall: view.waterfall !== true }) }}
          onAddNode={kind => { if (projectId !== null) persistAfter(() => actions.addNode(projectId, kind)) }}
          onUploadFile={async (file) => {
            // CV-241 D3：一个入口，四类自动分发（与拖放共用 handleDroppedFiles 规则）。
            handleDroppedFiles([file])
          }}
          layersOpen={view.layersOpen}
          onToggleLayers={() => { handleViewChange({ layersOpen: !view.layersOpen }) }}
          scale={view.scale}
          onZoomOut={() => { surfaceRef.current?.zoomBy(1 / ZOOM_STEP) }}
          onZoomIn={() => { surfaceRef.current?.zoomBy(ZOOM_STEP) }}
          onFitContent={() => { surfaceRef.current?.fitToContent() }}
          onResetZoom={() => { surfaceRef.current?.resetZoom() }}
          minimapVisible={view.minimapVisible}
          onToggleMinimap={() => { handleViewChange({ minimapVisible: !view.minimapVisible }) }}
          onOpenSkills={() => { setSkillMarketOpen(true) }}
          onOpenLibrary={() => { setLibOpen(true); void refreshLibrary() }}
          onOpenSettings={() => { setSettingsFocus(undefined); setSettingsOpen(true) }}
          showDeprecated={showDeprecated}
          onToggleShowDeprecated={() => {
            // A-2 步骤三（bug-analysis/A-2.md 热点 3）：开关退化为**纯过滤**。
            // 此前切换即 actions.autoArrange + fit —— 102 节点全部换坐标
            // （autoArrange 全量两遍遍历 + tidyGroupLayout 二次遍历），一次开关
            // = 一次全量布局风暴。现在只翻 showDeprecated（visibleNodes 的 useMemo
            // 过滤已有），「重排」收回到工具栏「整理布局」的**显式**路径，那里
            // 的 CV-244 语义原样保留（隐藏态只对可见子集排布、显示态全量归位）。
            // 语义变化（定案见 bug-analysis/A-2.md）：隐藏后留下的空洞不再自动
            // 回收；显示废弃素材后如与重排过的可见节点叠压，点一次「整理布局」
            // 即归位。桌面验收需确认一次观感。
            // CV-511：画布右下浮层的「显示废弃节点」按钮与本按钮是**同一个开关**
            // （CanvasSurface 吃同一份 showDeprecated）—— 此前是两个独立 state。
            setShowDeprecated(!showDeprecated)
          }}
          showAuxiliary={showAuxiliary}
          onToggleShowAuxiliary={() => { setShowAuxiliary(!showAuxiliary) }}
          historyOpen={historyOpen}
          onToggleHistory={() => { setHistoryOpen(!historyOpen) }}
        />
        <div className="csWorkflowBar">
          {/* REQ-022（CV-293）：画布顶部工作条「拍摄定稿」入口 —— 全片总览的唯一入口
              （契约 §11）。CV-293 期只读：iframe 同源加载 Host 用 render() 纯函数出的
              故事版 HTML。样张/分镜卡都是既有的，这里不新增判定。 */}
          <button
            type="button"
            onClick={() => {
              // CV-302：手动入口要把「关过」的记账撤掉，否则阶段一里关一次
              // 就再也自动弹不回来了（用户点这个按钮就是想看）。
              if (projectId !== null) {
                setStoryboardDismissed(prev => {
                  const next = new Set(prev)
                  next.delete(projectId)
                  return next
                })
              }
              openStoryboard()
            }}
            title={t('storyboardOverviewTitle')}
            style={STORYBOARD_ENTRY_STYLE}
          >
            {t('storyboardTitle')}
          </button>
          {/* C1：六段制作轨道。已完成段 = 青点，当前段 = accent 点 + 脉冲；
              有产物的段可点（→ 选中并聚焦该段产物），未来段 disabled ——
              不做「能点但没动作」的假按钮。
              DD-09 修复：**「完成」= 位次在前 且 真有产物**。过去只看位次
              （`i < stage`），于是空段（实测「定妆」永远是 0 产物）也染青点、
              连线也连着，轨道等于在报告一段从没发生过的进度。同理连线只在前
              一段真有产物时才点亮，中间缺段会如实留一个断口。 */}
          <div
            className="csWorkflowStages"
            role="group"
            aria-label={t('workflowStageAria')}
            title={t('workflowStageTitle', {
              stage: t(WORKFLOW_STAGE_KEYS[workflowStages.stage] ?? 'stageScript'),
              state: t(workflow?.state === 'keyframe_review' ? 'workflowStateKeyframeReview'
                : workflow?.state === 'executing' ? 'workflowStateExecuting'
                : 'workflowStateStoryboarding'),
            })}
          >
            {WORKFLOW_STAGE_KEYS.map((stageKey, i) => {
              const ids = workflowStages.idsByStage[i] ?? []
              const label = t(stageKey)
              return (
                <Fragment key={stageKey}>
                  {i > 0 && (
                    <span className={'csStageLink' + (i <= workflowStages.stage && (workflowStages.idsByStage[i - 1]?.length ?? 0) > 0 ? ' csStageLinkDone' : '')} />
                  )}
                  <button
                    type="button"
                    className={'csWorkflowStage'
                      + (i === workflowStages.stage ? ' csStageNow' : i < workflowStages.stage && ids.length > 0 ? ' csStageDone' : '')}
                    disabled={ids.length === 0}
                    title={ids.length === 0
                      ? t('workflowStageNoAssets', { stage: label })
                      : t('workflowStageLocateTitle', { stage: label, count: ids.length })}
                    onClick={() => { handleFocusStage(ids) }}
                  >
                    <i />
                    {label}
                  </button>
                </Fragment>
              )
            })}
          </div>
          {/* N4（对齐清单 §8.3）：产出计数 —— 设计稿 wfTime 的对应物。
              只数进了六阶段分桶的**产物**节点（便签 / 提示等手工件不算产出）。
              审批条激活时不渲染：那几档状态条右侧已有一条状态文案，再叠计数是噪音。 */}
          {workflow?.state !== 'keyframe_review' && (
            <span className="csWorkflowTime" title={t('workflowTimeTitle')}>
              {t('workflowTimeText', {
                count: WORKFLOW_STAGE_KEYS.map((_, i) => workflowStages.idsByStage[i]?.length ?? 0)
                  .reduce((sum, n) => sum + n, 0),
                stage: t(WORKFLOW_STAGE_KEYS[workflowStages.stage] ?? 'stageScript'),
              })}
            </span>
          )}
          {/* P1-1：里程碑状态行。挂在工作条里而不是独立浮层 —— 让「已产出 N 个节点」
              和「距 M1 剩多少」并排，同一件事的产出维度与时间维度。组件内部自判 debug
              开关，关闭时返回 null，这里不写条件。 */}
          <MilestoneBar workflow={workflow} failureSummary={failureSummary} />
          {workflow?.state === 'keyframe_review' && (
            <div className="csWorkflowApproval">
              {clapIcon}
              <span className="csWorkflowMessage">{t('keyframeReviewHint')}</span>
              <input
                type="text"
                className="csRejectInput"
                value={rejectFeedback}
                onChange={(event) => { setRejectFeedback(event.target.value) }}
                onKeyDown={(event) => { if (event.key === 'Enter') handleRejectKeyframes() }}
                placeholder={t('keyframeRejectPlaceholder')}
                title={t('keyframeRejectTitle')}
                maxLength={500}
              />
              <button type="button" className="csPrimary" onClick={handleConfirmKeyframes}>{t('keyframeConfirm')}</button>
              <button type="button" onClick={handleRejectKeyframes}>{t('keyframeReject')}</button>
              <span className="csWorkflowState">{t('keyframeReviewStateHint')}</span>
            </div>
          )}
        </div>
        {/* F4：轮末用户动作条 —— 用户需要知道「这一轮要不要我动手」。
            有失败才出现（无失败时 store 里是 null），下一轮开始或点 × 清掉。 */}
        {mode === 'work' && projectId !== null && failureSummary !== undefined && (
          <TurnNoticeBar
            summary={failureSummary}
            onAction={(kind) => {
              // N5（CV-505）：`settings` 必须显式分支 —— 下面那个 `else` 是「打开
              // 素材库」，新 kind 不补就在这里会静默跳错页（点了「打开设置」弹素材库）。
              if (kind === 'login') setLoginOpen(true)
              else if (kind === 'billing') openBilling()
              else if (kind === 'settings') setSettingsOpen(true)
              else {
                setLibOpen(true)
                void refreshLibrary()
              }
            }}
            onDismiss={() => { actions.setTurnFailures(projectId, null) }}
          />
        )}
        {/* CV-066：已装载技能 chip 行（仅 work 态且有装载时显示；空态不占位）。 */}
        {mode === 'work' && projectId !== null && activeSkills.length > 0 && (
          <ActiveSkillChips
            skills={activeSkills}
            onRemove={(name) => {
              void deactivateSkill(projectId, name).catch((cause) => {
                actions.setFailed(cause instanceof Error ? cause.message : t('failSkillUnload'), studioErrorCodeOf(cause))
              })
            }}
          />
        )}
        {/* REQ-037/CV-407（2026-11-03 拍板）：项目内「待落画布」条 —— 附件发送时
            不再自动落卡（反转 09-05 拍板），暂存在 lobbyStash 里等用户点击落卡。
            首页态由 LobbyStashBar 覆盖，这里只管项目内；暂存为空不渲染。
            「落进画布」走 LOBBY_LAND_STASH_EVENT → index.ts 的 landLobbyStash
            （失败件自动留在条上，落成即消失）。 */}
        {mode === 'work' && projectId !== null && pendingStash.length > 0 && (
          <div className="csPendingLanding" role="status">
            <span className="csPendingLandingLabel">
              {t('stashPendingLabel', { count: pendingStash.length })}
            </span>
            {pendingStash.map(item => (
              <span key={item.id} className="csPendingLandingChip" title={item.name}>
                {item.name}
              </span>
            ))}
            <button
              type="button"
              className="csPendingLandingButton"
              onClick={() => { window.dispatchEvent(new Event(LOBBY_LAND_STASH_EVENT)) }}
            >
              {t('stashCommitButton')}
            </button>
          </div>
        )}
        {canvasBody}
        {/* REQ-022：拍摄定稿覆盖层 —— **压在中栏画布上方**，不是压住整个 App。
            左栏项目列表与右栏对话原样可见，用户能一边看故事板一边让 agent 改
            （契约 §11「画布布局不动」的字面口径）。中栏 `<main className="csCanvas">`
            本来就是 `position: relative` + `overflow: hidden` ⇒ absolute 定位零新增
            机制，且天然被裁在中栏内。中栏偏窄时点「展开」临时全窗口通读。
            iframe 指向同源路由 —— 主窗口本身就是 http://127.0.0.1:{port}/，同源
            所以不需要跨域处理（路由侧走 loopback authority）。只读：无 postMessage。 */}
        {projectId !== null && storyboardVisible && (
          <div
            role="dialog"
            aria-label={t('storyboardTitle')}
            style={{ ...(storyboardFull ? SC.full : SC.column), background: sbUi.bg }}
          >
            <div style={{ ...SC.head, borderBottom: '1px solid ' + sbUi.line }}>
              {SHOW_STORYBOARD_VERSION_UI && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !sbPanelOpen
                    setSbPanelOpen(next)
                    if (next) refreshStoryboardVersions()
                  }}
                  title={t('sbVersionTitle')}
                  style={SC.versionBtn}
                >
                  {sbVersion === undefined ? t('sbLiveCopy') : sbVersion}
                  {sbCompareFrom === undefined ? '' : ' ⇄'}
                  {' ▾'}
                </button>
              )}
              <span style={SC.actions}>
                {!sbLanded && sbBlockers.length > 0 && (
                  <span
                    title={t('sbBlockersTitle', { list: sbBlockers.join('\n- ') })}
                    style={{ fontSize: 11.5, color: '#d0a24a', whiteSpace: 'nowrap' }}
                  >
                    {t('sbBlockersCount', { count: sbBlockers.length })}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => { setStoryboardFull(!storyboardFull) }}
                  title={storyboardFull ? t('sbCollapseWidth') : t('sbExpandWidthTitle')}
                  style={SC.close}
                >
                  {storyboardFull ? t('sbCollapse') : t('sbExpand')}
                </button>
                {/* 2026-12-19：已定稿（落地完成）后隐藏「确认落地」，避免误点；
                    「落了一半」仍保留按钮以便续做。CV-536：已落地判据补上工作流状态
                    （executing / keyframe_review），覆盖层重开时即使没拉过版本摘要也立即隐藏。 */}
                {!(sbLanded && !sbLandedHalfway) && (
                <button
                  type="button"
                  onClick={handleLand}
                  // CV-305：`sbLanded` 单独不能决定禁用 —— 落地可能只走了一半（见
                  // `sbLandedHalfway`），那种态下这一按是**续做**，必须可点。
                  disabled={landing || (sbLanded && !sbLandedHalfway)}
                  title={sbLandedHalfway
                    ? t('sbLandResumeTitle')
                    : sbVersion === undefined
                      ? t('sbLandLiveTitle')
                      : t('sbLandVersionTitle', { version: sbVersion })}
                  style={SC.land}
                >
                  {landing
                    ? t('sbLanding')
                    : sbLandedHalfway
                      ? t('sbResumeLand')
                      : sbVersion === undefined
                        ? t('sbConfirmLand')
                        : t('sbLandVersion', { version: sbVersion })}
                </button>
                )}
                {/* CV-296：故事板阶段（未落地）隐藏「关闭」—— 阶段一的一切都在覆盖层里，
                    关掉只会露出一张空画布，还会停掉自动弹（dismissed ref），让人误以为流程断了。
                    落地进 executing 后恢复：此时画布才是主工作面。
                    CV-305：条件收敛为**只看 state**（原先 `|| sbLanded` 会让「落了一半」
                    也给出关闭 —— 那时画布还空着，关掉正是「流程断了」的观感）。 */}
                {workflow?.state !== 'storyboarding' && (
                  <button type="button" onClick={closeStoryboard} style={SC.close}>{t('sbClose')}</button>
                )}
              </span>
            </div>
            {SHOW_STORYBOARD_VERSION_UI && sbPanelOpen && (
              <div style={{ ...SC.panel, background: sbUi.bg, borderBottom: '1px solid ' + sbUi.line }}>
                <div style={SC.panelHead}>
                  {t('sbVersionHead', {
                    status: sbVersions === null ? t('sbVersionsLoading') : t('sbVersionCount', { count: sbVersions.versions.length }),
                    landed: sbLanded
                      ? (sbLandedHalfway ? t('sbLandedIncompleteSuffix') : t('sbLandedFrozenSuffix'))
                      : '',
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => { setSbVersion(undefined); setSbCompareFrom(undefined) }}
                  style={{ ...SC.row, ...(sbVersion === undefined ? SC.rowOn : {}) }}
                >
                  <span style={SC.rowMain}>{sbVersion === undefined ? t('sbLiveCopyViewing') : t('sbLiveCopy')}</span>
                  <span style={SC.rowMeta}>
                    {t('sbLiveCopyHint', { filled: sbVersions?.live.filled ?? 0 })}
                  </span>
                </button>
                {(sbVersions?.versions ?? []).slice().reverse().map((entry) => (
                  <div
                    key={entry.version}
                    style={{ ...SC.row, ...(sbVersion === entry.version ? SC.rowOn : {}) }}
                  >
                    {sbRenaming === entry.version ? (
                      <>
                        <input
                          value={sbRenameText}
                          onChange={(event) => { setSbRenameText(event.target.value) }}
                          onKeyDown={(event) => { if (event.key === 'Enter') handleRenameVersion(entry.version) }}
                          placeholder={t('sbNewVersionPlaceholder')}
                          style={SC.input}
                        />
                        <button type="button" onClick={() => { handleRenameVersion(entry.version) }} style={SC.mini}>{t('sbConfirm')}</button>
                        <button type="button" onClick={() => { setSbRenaming(undefined) }} style={SC.mini}>{t('sbCancel')}</button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => { setSbVersion(entry.version); setSbCompareFrom(undefined) }}
                          style={SC.rowPick}
                        >
                          <span style={SC.rowMain}>
                            <code style={SC.code}>{entry.version}</code>
                            {entry.label}
                            {entry.kind === 'manual' ? null : <span style={SC.kind}>{t('sbKindAuto')}</span>}
                            {entry.isBaseline ? <span style={SC.baseline}>{t('sbBaselineLive')}</span> : null}
                          </span>
                          <span style={SC.rowMeta}>
                            {new Date(entry.createdAt).toLocaleString(getStudioLocaleSnapshot().active, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                            {t('sbFilledSuffix', { filled: entry.filled })}
                            {entry.note === undefined ? '' : ` · ${entry.note}`}
                          </span>
                        </button>
                        <span style={SC.rowActs}>
                          <button
                            type="button"
                            disabled={sbBusy}
                            onClick={() => { handleCompare(entry.version) }}
                            title={t('sbCompareTitle', { version: sbVersion === undefined ? t('sbLiveCopy') : sbVersion })}
                            style={SC.mini}
                          >
                            {t('sbCompare')}
                          </button>
                          <button
                            type="button"
                            disabled={sbBusy || sbLanded}
                            onClick={() => { handleRestoreVersion(entry.version) }}
                            title={t('sbRollbackTitle')}
                            style={SC.mini}
                          >
                            {t('sbRollback')}
                          </button>
                          <button
                            type="button"
                            disabled={sbBusy}
                            onClick={() => { setSbRenaming(entry.version); setSbRenameText(entry.label) }}
                            style={SC.mini}
                          >
                            {t('sbRename')}
                          </button>
                        </span>
                      </>
                    )}
                  </div>
                ))}
                {!sbLanded && (
                  <div style={SC.archiveRow}>
                    <input
                      value={sbArchiveLabel}
                      onChange={(event) => { setSbArchiveLabel(event.target.value) }}
                      placeholder={t('sbRenamePlaceholder', { version: (sbVersions?.seq ?? 0) + 1 })}
                      style={SC.input}
                    />
                    <input
                      value={sbArchiveNote}
                      onChange={(event) => { setSbArchiveNote(event.target.value) }}
                      placeholder={t('sbNotePlaceholder')}
                      style={SC.input}
                    />
                    <button type="button" disabled={sbBusy} onClick={handleArchiveVersion} style={SC.land}>
                      {t('sbArchive')}
                    </button>
                  </div>
                )}
                {sbCompareFrom !== undefined && (
                  <div style={SC.compareNote}>
                    {t('sbComparing', { from: sbCompareFrom, to: sbVersion ?? t('sbLiveCopy') })}
                    <button type="button" onClick={() => { setSbCompareFrom(undefined) }} style={SC.mini}>{t('sbExitCompare')}</button>
                  </div>
                )}
              </div>
            )}
            {/* CV-311：onLoad 重挂捕获监听 —— src（rev/version）变化会让 iframe
                换 document，仅靠 effect 在 commit 时挂会扑空（那时新 document
                还没就绪）。 */}
            <iframe
              ref={sbZoomFrameRef}
              title={t('storyboardTitle')}
              src={'/canvas-studio/storyboard/' + encodeURIComponent(projectId) + '.html'
                + `?rev=${String(storyboardRev)}`
                + (sbVersion === undefined ? '' : `&version=${encodeURIComponent(sbVersion)}`)
                + (sbCompareFrom === undefined ? '' : `&from=${encodeURIComponent(sbCompareFrom)}`)
                + `&theme=${sbLight ? 'light' : 'dark'}`
                + `&lang=${snapshot.active === 'en' ? 'en' : 'zh'}`}
              style={SC.frame}
              onLoad={() => { attachSbZoomCapture() }}
            />
            {/* CV-311：点图放大改开 app 内缩放浮层（渲染在覆盖层内 ⇒ 层级天然
                盖住文档；覆盖层「展开」态 z-index 200 高于通用浮层 70，放外面会被压住）。 */}
            {sbZoomUrl !== null && (
              <ImageZoomModal
                title={t('lookBoardTitle')}
                url={sbZoomUrl}
                onClose={() => { setSbZoomUrl(null) }}
              />
            )}
          </div>
        )}
      </main>
      <aside className="csChat">
        {/* DD-09 / b：收起按钮常驻对话区左上角（贴合画布那一侧），与左栏栏头的
            收起按钮左右对称。宿主 conversation 的头部是它自己的（CSS Modules，
            选不中也改不了），所以按钮走**绝对定位的插件自有元素**，而不是去塞宿主
            头部 —— 那是改 dsh，会破坏无缝升级。
            lobby 态右栏被压到 0px、聊天已挪到中栏，此时收起没有意义，不渲染。 */}
        {!chatCollapsed && mode === 'work' && (
          <button
            type="button"
            className="csChatCollapse"
            title={t('chatCollapseTitle')}
            aria-label={t('chatCollapseTitle')}
            onClick={() => { setChatCollapsedPersisted(true) }}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M6.5 4.5 10 8l-3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M13.5 3.5v9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        )}
        <section className="csConversation">
          {renderSlot('main', {}, { entryKey: CONVERSATION_PANEL_KEY })}
        </section>
        {/* DD-09 / b：收起态换成 56px 竖条。与左栏 RailStrip 同理 —— 这里不用 CSS
            把对话区藏起来就完事，因为 56px 里需要「点回展开」的落点，而且竖条要能
            反映制作进度（六段轨道），否则收起就是一片死白。 */}
        {chatCollapsed && (
          <ChatStrip
            stageIndex={workflowStages.stage}
            onExpand={() => { setChatCollapsedPersisted(false) }}
          />
        )}
        {/* CV-114：素材 chip 的 hover 缩略图（常驻挂载，命中时才出卡）。 */}
        <AssetChipPreview assets={assetHandles} skills={VISIBLE_CATALOG} onOpen={handleOpenAsset} />
      </aside>
      {/* CV-065：lobby / lobby-pending 态中栏第三行 —— 推荐技能横滚（占位在聊天
          卡片下方，聊天仍是视觉中心）。work 态不渲染，第三行 auto 高度塌为 0。 */}
      {mode !== 'work' && (
        <section className="csLobbyTail">
          <LobbySections
            onFillPrompt={handleFillPrompt}
            onActivateSkill={handleActivateSkill}
            onUseCaseSkill={handleUseCaseSkill}
            onOpenAllSkills={() => { setSkillMarketOpen(true) }}
          />
        </section>
      )}
      {/* 2026-12-21 首页改版：全部项目全屏页（分组 / 重命名 / 删除 / 移动等既有能力
          原样复用 ProjectList；打开项目即关闭本页，不挡在画布前）。 */}
      {projectCenterOpen && (
        <ProjectCenter
          projects={projects}
          groups={groups}
          selectedProjectId={selectedProjectId}
          phase={phase}
          error={error}
          errorCode={errorCode}
          errorParams={errorParams}
          creating={creating}
          onRefresh={() => void refreshProjects()}
          onNewInGroup={(_groupId) => { setProjectCenterOpen(false); goHome() }}
          onOpen={(project) => { setProjectCenterOpen(false); void openProject(project) }}
          onDelete={deleteProject}
          onRenameProject={renameProject}
          onOpenProjectFolder={handleOpenProjectFolder}
          onMoveToGroup={moveProjectToGroup}
          onCreateGroup={createGroup}
          onRenameGroup={renameGroup}
          onDeleteGroup={deleteGroup}
          onOpenSettings={(code) => {
            setProjectCenterOpen(false)
            setSettingsFocus(settingsFocusForCode(code))
            setSettingsOpen(true)
          }}
          onDismissError={() => { actions.dismissError() }}
          effectTest={effectTest}
          onRunEffectTests={(round, cases) => { void runEffectTests(round, cases) }}
          workflows={workflows}
          sessionActivity={sessionActivity}
          onClose={() => { setProjectCenterOpen(false) }}
        />
      )}
      {/* CV-065：全屏技能广场（lobby / work 共用同一覆盖层，盖住三栏）。
          CV-073：work 态传入 activeSkills / onDeactivate，广场内可管理已装载技能。 */}
      {skillMarketOpen && (
        <SkillMarket
          onClose={() => { setSkillMarketOpen(false) }}
          onActivate={handleActivateSkill}
          activeSkills={activeSkills}
          onDeactivate={handleDeactivateSkill}
          projectId={projectId}
        />
      )}
      {/* REQ-001：全局资产库全屏页（lobby / work 共用；数据 = store.libraryAssets 缓存）。
          F1 入库对话框也挂在这一层（右键菜单只回调节点 id，表单在此渲染）。 */}
      {/* REQ-028：onStashAsset 只在 lobby（无项目）传入—— work 态的复用出口
          是「引用到对话」真 chip，两态各归各的正路。 */}
      {libOpen && (
        <AssetLibraryPage
          assets={libraryAssets}
          onClose={() => { setLibOpen(false) }}
          createLibraryAsset={createLibraryAsset}
          updateLibraryAsset={updateLibraryAsset}
          deleteLibraryAsset={deleteLibraryAsset}
          uploadLibraryMedia={uploadLibraryMedia}
          insertLibChip={insertLibChip}
          {...(projectId === null ? { onStashAsset: handleStashLibraryAsset } : {})}
        />
      )}
      {/* 订阅与积分全屏页（方案 20261102）：与资产库/技能广场同一层，盖住三栏。
          两个入口都指向这里（左栏「升级套餐」+ 用户菜单的积分/订阅行）。
          关闭时停 pending 轮询 —— 页面不在屏幕上还打接口没有意义。 */}
      {billingOpen && (
        <BillingPage
          state={billingState}
          signedIn={auth.status === 'signed-in'}
          localMode={auth.status === 'unconfigured'}
          onClose={() => {
            setBillingOpen(false)
            stopBillingPolling()
          }}
          onSignIn={() => { setLoginOpen(true) }}
          onRefresh={() => { void refreshBilling(true) }}
          onBuy={(kind, code) => { void startCheckout(kind, code) }}
          onPortal={() => { void openPortal() }}
          onDismissError={clearBillingActionError}
        />
      )}
      {libImportNodeId !== null && projectId !== null && (
        <LibImportDialog
          title={t('contextAddLibrary')}
          requireFile={false}
          onCancel={() => { setLibImportNodeId(null) }}
          onSubmit={async (request) => {
            // 错误 throw 回对话框本地显示（CS-LIB-002 重名等预期错误不炸全局面）。
            await createLibraryAsset({ ...request, anchors: [{ projectId, nodeId: libImportNodeId }] })
          }}
        />
      )}
      {/* REQ-041：段产物格的播放浮层 —— 与节点播放器同一个 VideoPlayerModal，
          差别只在「按 ref 从清单取 URL」而不是「按节点 id 取 url」。 */}
      {(() => {
        if (segmentPlayback === null) return null
        const url = segmentMediaByRef.get(segmentPlayback.ref)
        if (url === undefined) return null
        return (
          <VideoPlayerModal
            title={t('segmentPlaybackTitle', { shot: segmentPlayback.shot })}
            url={url}
            onClose={() => { setSegmentPlayback(null) }}
          />
        )
      })()}
      {(() => {
        if (playbackNodeId === null) return null
        const target = nodes.find(node => node.id === playbackNodeId)
        if (target === undefined) return null
        /**
         * REQ-041：分镜卡（text + segmentRef）的「预览」= 播这一段的带声副本。
         * 段 URL 只在清单里（节点 url 恒空），所以这里按 ref 现取 —— 与卡上视频、
         * 工具条同一个来源，不会出现「卡上第 2 段、浮层第 3 段」。
         */
        const segmentUrl = target.url === undefined && target.segmentRef !== undefined
          ? segmentMediaByRef.get(target.segmentRef)
          : undefined
        const url = target.url ?? segmentUrl
        if (url === undefined) return null
        if (target.kind === 'video' || segmentUrl !== undefined) {
          return (
            <VideoPlayerModal
              title={target.kind === 'video' ? (target.title ?? t('kindVideo')) : t('segmentPlaybackLabel')}
              url={url}
              onClose={() => { setPlaybackNodeId(null) }}
            />
          )
        }
        // CV-130：音频节点双击 → 简单播放器窗口（可拖进度 + 完整歌词）。
        if (target.kind === 'audio' && target.url !== undefined) {
          return (
            <AudioPlayerModal
              title={target.title ?? t('kindAudio')}
              url={target.url}
              {...(target.lyrics !== undefined ? { lyrics: target.lyrics } : {})}
              {...(target.duration !== undefined ? { duration: target.duration } : {})}
              onClose={() => { setPlaybackNodeId(null) }}
            />
          )
        }
        return null
      })()}
      {(() => {
        if (previewNodeId === null) return null
        const target = nodes.find(node => node.id === previewNodeId)
        if (target === undefined || target.kind !== 'image' || target.url === undefined) return null
        return (
          <ImagePreviewModal
            title={target.title ?? t('kindImage')}
            url={target.url}
            onClose={() => { setPreviewNodeId(null) }}
          />
        )
      })()}
      {(() => {
        if (webPreviewNodeId === null) return null
        const target = nodes.find(node => node.id === webPreviewNodeId)
        if (target === undefined || target.kind !== 'web' || target.url === undefined) return null
        return (
          <WebPageModal
            title={target.title ?? t('kindWeb')}
            url={target.url}
            onClose={() => { setWebPreviewNodeId(null) }}
          />
        )
      })()}
      {menu !== null && projectId !== null && (
        <CanvasContextMenu
          ref={menuRef}
          node={menu.node}
          x={menu.x}
          y={menu.y}
          onClose={() => { setMenu(null) }}
          onRename={id => { actions.selectNode(id); setDetailNodeId(id) }}
          onCopy={id => { actions.selectNode(id); actions.copySelected(projectId) }}
          onCopyToClipboard={id => {
            const target = nodes.find(candidate => candidate.id === id)
            if (target !== undefined) handleCopyToClipboard(target)
          }}
          onOpenDetail={id => { actions.selectNode(id); setDetailNodeId(id) }}
          onToggleRetire={handleToggleRetire}
          onSplitVideo={id => { void handleSplitVideo(id) }}
          onDelete={id => { handleDelete([id]) }}
          onReorder={handleReorder}
          onToggleLock={id => { if (projectId !== null) persistAfter(() => actions.toggleLock(projectId, id)) }}
          onToggleVisibility={handleToggleVisibility}
          onRetry={handleRetry}
          onEditPrompt={id => { actions.selectNode(id); setPromptEditNodeId(id) }}
          onCancel={() => { void cancelCurrentTurn() }}
          onUngroup={id => { if (projectId !== null) persistAfter(() => actions.ungroup(projectId, id)) }}
          onTidyGroup={id => { if (projectId !== null) persistAfter(() => actions.tidyGroup(projectId, id)) }}
          onReferenceToChat={id => {
            const target = nodes.find(candidate => candidate.id === id)
            if (target !== undefined) handleReferenceToChat(target)
          }}
          selectedIdsForMenu={selectedNodeIds}
          onReferenceSelectedToChat={handleReferenceSelectedToChat}
          onAddToLibrary={id => { setLibImportNodeId(id) }}
          onDownload={id => {
            const target = nodes.find(candidate => candidate.id === id)
            if (target !== undefined) handleDownload(target)
          }}
        />
      )}
      {blankMenu !== null && projectId !== null && (
        <CanvasBlankMenu
          ref={blankMenuRef}
          x={blankMenu.x}
          y={blankMenu.y}
          worldX={blankMenu.worldX}
          worldY={blankMenu.worldY}
          onClose={() => { setBlankMenu(null) }}
          onCreateNode={kind => { persistAfter(() => actions.addNode(projectId, kind, { x: blankMenu.worldX, y: blankMenu.worldY })) }}
          onPaste={() => { persistAfter(() => actions.pasteNodes(projectId)) }}
          onUploadWeb={() => {
            // 网页作品：先弹隐藏文件选择器，选中后才上传落卡（不创建空节点）。
            const at = { x: blankMenu.worldX, y: blankMenu.worldY }
            const input = document.createElement('input')
            input.type = 'file'
            input.accept = WEB_ACCEPT_ATTRIBUTE
            input.style.display = 'none'
            input.addEventListener('change', () => {
              const file = input.files?.[0]
              input.remove()
              if (file !== undefined) droppedFilesRef.current([file], at)
            })
            input.addEventListener('cancel', () => { input.remove() })
            document.body.appendChild(input)
            input.click()
          }}
          onFit={() => { surfaceRef.current?.fitToContent() }}
        />
      )}
      {edgeCreateMenu !== null && projectId !== null && (
        <CanvasEdgeCreateMenu
          ref={edgeCreateMenuRef}
          x={edgeCreateMenu.x}
          y={edgeCreateMenu.y}
          onClose={() => { setEdgeCreateMenu(null) }}
          onCreateNode={kind => {
            persistAfter(() => actions.addNode(projectId, kind, { x: edgeCreateMenu.worldX, y: edgeCreateMenu.worldY }, [edgeCreateMenu.sourceId]))
          }}
        />
      )}
      {/* CV-015：非阻塞 toast 容器（底部居中，自动消失）。 */}
      {toasts.length > 0 && (
        <div className="csToasts" role="status" aria-live="polite">
          {toasts.map(entry => (
            <div key={entry.id} className={`csToast csToast-${entry.kind}`}>{entry.text}</div>
          ))}
        </div>
      )}
      <div className="csOverlay" data-cs-overlay>
        {renderSlot('shell.overlay', {})}
      </div>
      {settingsOpen && (
        <SettingsModal
          settingsScope={settingsScope}
          getCredentials={getCredentials}
          getModelApi={getModelApi}
          getDirectoryPicker={getDirectoryPicker}
          theme={theme}
          subscribeTheme={subscribeTheme}
          focus={settingsFocus}
          onClose={() => { setSettingsOpen(false); setSettingsFocus(undefined) }}
        />
      )}
      {/* P1 登录闭环：登录弹窗（左渠道右视频）；开合只由左下角入口驱动。 */}
      {loginOpen && <LoginModal onClose={() => { setLoginOpen(false) }} />}
      {/* R-P0-12 二增量：断开生成边的确认 —— 文案说清后果（再生成取材变化），
          也说清不变的部分（节点与文件都在），让确认有信息量而不是走过场。 */}
      {pendingUnlink !== null && (
        <ConfirmDialog
          title={t('confirmDisconnectEdgeTitle')}
          confirmLabel={t('confirmDisconnectEdgeLabel')}
          body={(() => {
            const source = nodesRef.current.find(node => node.id === pendingUnlink.sourceId)
            const target = nodesRef.current.find(node => node.id === pendingUnlink.targetId)
            const sourceTitle = source?.title ?? t('edgeSourceFallbackTitle')
            const targetTitle = target?.title ?? t('edgeTargetFallbackTitle')
            return (
              <>
                <p>{t('confirmDisconnectEdgeBody1', { source: sourceTitle, target: targetTitle })}</p>
                <p>{t('confirmDisconnectEdgeBody2', { source: sourceTitle, target: targetTitle })}</p>
              </>
            )
          })()}
          onConfirm={() => {
            const edge = pendingUnlink
            setPendingUnlink(null)
            if (projectId !== null) persistAfter(() => actions.unlinkNodes(projectId, edge.sourceId, edge.targetId))
          }}
          onCancel={() => { setPendingUnlink(null) }}
        />
      )}
      {/* REQ-021：应用内自动测试浮窗（testMode 设置控制可见性；首页/项目态共用本外壳）。 */}
      <AutoTestPanel
        useStudio={useStudio}
        settingsScope={settingsScope}
        projects={projects}
        onRunScenario={(scenario) => { void runAutoTestScenario(scenario) }}
        onStop={stopAutoTest} onRunExperiment={() => { void runExperiment6() }}
        onCleanup={() => cleanupTestProjects()}
        onOpenProject={(projectId) => {
          // 返回原项目 / 打开测试项目：走与点击项目行相同的 openProject 链路
          // （workspace 绑定 → 恢复/新建会话 → 载入画布），不绕开任何既有路径。
          const project = projects.find(entry => entry.id === projectId)
          if (project !== undefined) void openProject(project)
        }}
      />
      {/* CV-334 · B3.3：渲染前只读预览。仅在真的有待预览工单时才挂载 ——
          `lazy` + 条件渲染一起，保证 `@remotion/player` 这块重依赖在没预览需求时
          一个字节都不加载（与 `remotion-render.js` 的惰性加载同一条纪律）。 */}
      {renderPreviewRequest !== null && (
        <Suspense fallback={null}>
          <LazyRenderPreviewOverlay />
        </Suspense>
      )}
      {/* 二期 1b：成片渲染进度角标（模块级状态，只有真在渲时才渲染 DOM）。 */}
      <RenderProgressBadge />
      {/* UI-01：破坏性操作的统一确认出口。放最后，保证与 z 70 浮层同层时压在最上。 */}
      <ConfirmHost />
    </div>
  )
}