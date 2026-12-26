/**
 * Project + canvas store: the registry snapshot, the current selection
 * (single + multi), per-project canvas node lists, snapshot history
 * (undo/redo), and the clipboard.
 *
 * Reads happen through the framework-bound `useStore`; writes go through the
 * declared actions only (async fetching lives in the apply-world inject
 * callbacks, which commit through these actions). The canvas node list is the
 * full P4+ model: every captured generation result (image/video) or manual
 * annotation (sticky/text/prompt/group) is a node, and bloodline edges are
 * derived from each node's `sourceIds` at render time (plan §7.3).
 *
 * History semantics follow the reference canvas store (snapshot the pre-mutation
 * list, cap 20): atomic actions snapshot first, while drags call `pushHistory`
 * explicitly at drag start (moveNode itself never snapshots — it fires every
 * pointer-move frame). Transient generation state (isLoading/progress/error)
 * lives on client-minted pending nodes and is stripped on reload.
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { StudioAudioComposition, StudioCanvasNode, StudioCanvasNodeKind, StudioCanvasView, StudioVideoStylePayload } from '../contracts/canvas.js'
import { AUDIO_NODE_HEIGHT, AUDIO_NODE_WIDTH, BRIEF_NODE_TOOL, VIEW_DEFAULTS } from '../contracts/canvas.js'
import { DEFAULT_NODE_SIZE, frameSizeOf } from '../canvas-aspect.js'
import { clampViewScale, computeArrangeLayout } from '../canvas-view.js'
// CV-184：落点唯一口径。本文件此前自己有一份 LAYOUT 网格（40/300/240/4 列），
// 与 Host 侧、成片、占位各写各的；现在四处共用本模块。
import { PLACEMENT_GRID, deriveNodePlacement, placeSequence } from '../canvas-placement.js'
// CV-177：托盘几何 / 载入规范化 / 整理排版 —— 与 Host 侧 attachShotGroup 同一份纯函数。
import { groupBoxOf, isAgentReviewNode, isShotCoverNode, isShotMaterialGroup, tidyGroupLayout } from '../canvas-view.js'
import { isDeprecatedNode } from '../shot-versions.js'
import type { StudioCaptureAsset } from '../asset-capture.js'
import { studioUiT } from './studio-locale.js'
import { isTransientNode, normalizeLoadedCanvasNodes, reuseUnchangedNodes } from '../canvas-node-diff.js'
export { isTransientNode }
import type { StudioProject, StudioProjectGroup, StudioWorkflow } from '../contracts/project.js'
import type { LibraryAsset } from '../contracts/asset-library.js'
// REQ-005 v1.3：首页规格草稿类型（受控控件 ProjectSpecChips 的草稿形状；type-only
// import，不把 react 组件拖进 store 的运行时依赖）。
import { defaultLobbySpec, type LobbySpecDraft } from '../lobby-spec.js'
// CV-261：首页暂存条目的类别取自四类媒体系（唯一来源，不另立枚举）。
import type { MediaKind } from '../media-extension.js'
// CV-220：生成队列的对外投影类型（与 Host 侧 queue-view.ts 同一份定义）。
import type { GenerationQueueState } from '../queue-view.js'
// F3：轮末工具失败总结（纯函数模块，只取类型）。
import type { TurnFailureSummary } from '../turn-failure-summary.js'
// CV-528：失败占位清理判据（只清 agent 自动生成的失败占位，真实节点红卡保留）。
import { removeFailedPlaceholders } from '../node-failure-cleanup.js'

/** Snapshot-history cap (reference: MAX_HISTORY = 20). */
const MAX_HISTORY = 20

/** Default rendered box size per node kind (canvas-space pixels). */
const NODE_SIZE: Readonly<Record<StudioCanvasNodeKind, { width: number; height: number }>> = {
  // C10：媒体节点框 = 画面区 + 镜头条 chrome（DEFAULT_NODE_SIZE = frameSizeOf(260×180)
  // = 260×228）。**不要在这里写 260×180** —— 那是「画面」的尺寸，写进节点框会让
  // 占位卡的画面被头/脚挤成 260×132（2:1 的扁条），加载真实媒体后又要跳一次。
  // 同理 Host 的 generate.ts / compose.ts / video-frames.ts 也走同一个出口。
  image: { ...DEFAULT_NODE_SIZE },
  video: { ...DEFAULT_NODE_SIZE },
  // CV-128/130：音频卡片（波形 + 播放条 + 歌词摘要），不需要视频那种 16:9 大框；
  // 尺寸取契约常量，与 Host 落盘尺寸同源，避免两处手写漂移。
  audio: { width: AUDIO_NODE_WIDTH, height: AUDIO_NODE_HEIGHT },
  sticky: { width: 220, height: 140 },
  text: { width: 220, height: 120 },
  prompt: { width: 240, height: 120 },
  group: { width: 320, height: 220 },
  // 网页作品（上传的 .html）：卡片是「浏览器窗口」样式（标题 + 地址栏 + 预览提示），
  // 480×300 接近 16:10，既能读清标题又不会像媒体卡那样抢画面。
  web: { width: 480, height: 300 },
}

/** Default titles for manually added annotation nodes（按当前语言）。 */
function nodeTitleOf(kind: 'sticky' | 'text' | 'prompt'): string {
  const t = studioUiT()
  if (kind === 'sticky') return t('kindSticky')
  if (kind === 'text') return t('kindText')
  return t('kindPrompt')
}

/** 外部传入标题为空时的兜底标题（按当前语言）。 */
function fallbackTitleOf(
  title: string | undefined,
  key: 'localAssetDefaultTitle' | 'localAudioDefaultTitle' | 'localTextDefaultTitle' | 'defaultReferenceVideoTitle' | 'localWebDefaultTitle',
): string {
  return typeof title === 'string' && title.length > 0 ? title : studioUiT()(key)
}

/**
 * CV-023 创意节点的 toolName 标记：用户首条真人消息自动落的「创意」文本节点。
 * 幂等去重与画布识别都靠它（每项目至多一个）；常量本体在共享契约
 * （contracts/canvas.ts），Host 侧分镜/文案连边共用。
 */
export { BRIEF_NODE_TOOL }

/** Mint a node id in the browser (secure context over loopback). */
export function newNodeId(): string {
  const cryptoObj = globalThis.crypto
  if (cryptoObj !== undefined && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID()
  return `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 节点字段补丁：与 Partial 不同，允许显式传 undefined 来清除可选字段
 * （exactOptionalPropertyTypes 下 `Partial<T>` 不接受 undefined 值）。
 */
export type NodePatch = { [K in keyof StudioCanvasNode]?: StudioCanvasNode[K] | undefined }

/** One undo/redo history entry: a full node-list snapshot of one project. */
export interface HistoryEntry {
  projectId: string
  nodes: readonly StudioCanvasNode[]
}

/** Per-project viewport entry: the view plus whether it came from disk. */
export interface ProjectViewEntry {
  view: StudioCanvasView
  /** False when no persisted view existed (client should fit content once). */
  saved: boolean
}

/**
 * 一键效果测试的编排状态（内存态，不持久化）。apply 世界串行驱动，
 * ProjectList 经 useStudio 订阅展示进度。
 */
export interface EffectTestRunState {
  running: boolean
  /** 本轮轮次号（如 R002）。 */
  round: string
  /** 待跑用例队列（如 ['T1','T3']）。 */
  queue: readonly string[]
  /** 正在跑的队列下标（空闲/结束时为 -1）。 */
  currentIndex: number
  /** 当前项目的名字（如 效果验证-R002-T1）。 */
  currentLabel: string | null
  /** 已完成（含失败）的项目名。 */
  done: readonly string[]
  /** 失败摘要（"项目名: 原因"）。 */
  failures: readonly string[]
  /** 整轮结束标记（message 为汇总文案）。 */
  finished: boolean
  message: string | null
}

/** 自动测试步骤日志的一条（浮窗按时间序渲染）。 */
export interface AutoTestLogEntry {
  at: number
  /** 日志正文（中文步骤描述 / 检查点结论摘要）。 */
  text: string
  kind: 'info' | 'pass' | 'fail'
}

/**
 * REQ-021（应用内一键测试模式）的编排状态（内存态，不持久化）。
 *
 * **独立于 `effectTest` 切片**：那个有既有消费者（ProjectList 进度条 + 错误通道
 * 枚举），本切片服务 AutoTestPanel 浮窗，两者演进互不牵连。场景列表本身是
 * 版本化静态数据（auto-test-scenarios.ts），不进 store —— store 只保管运行事实。
 */
export interface AutoTestRunState {
  running: boolean
  /** 正在跑的场景 id。 */
  scenarioId: string | null
  /** 场景显示名（如《山谷晨光》15s 全链）。 */
  scenarioLabel: string | null
  /** 本轮轮次号（R001…，命名沿用 效果验证-R# 前缀）。 */
  round: string | null
  /** 当前步骤的人话描述（浮窗显著位置）。 */
  currentStep: string | null
  /** 当前项目 id（浮窗提示「请勿操作当前项目」+ 报告入口）。 */
  projectId: string | null
  /** 当前项目名（报告/摘要展示）。 */
  projectName: string | null
  /** 步骤日志（时间序，append-only）。 */
  log: readonly AutoTestLogEntry[]
  /** 逐条检查点结论（按执行顺序，含所属回合 turn / pass / 证据）。 */
  checkpoints: readonly { turn: number; id: string; label: string; pass: boolean; evidence: string }[]
  /** 报告所在测试项目目录（浮窗「查看报告」入口）。 */
  reportProjectId: string | null
  reportProjectName: string | null
  /** 进入测试前选中的项目 id（结束后「返回原项目」）。 */
  originProjectId: string | null
  /** 整轮结束标记（message 为汇总文案）。 */
  finished: boolean
  /** 结束结论（null = 未结束）。 */
  ok: boolean | null
  message: string | null
}

/** 上传回执卡片覆盖的文件类别（画布四类里的三类；图片走宿主附件通道，见下）。
 * 另加 `web`：网页作品上传（独立路线，不属媒体四类）。 */
export type MediaUploadKind = 'video' | 'audio' | 'text' | 'web'

/**
 * REQ-005 v1.4 / CV-261：首页（lobby）「已暂存素材」条目。
 *
 * ## 与 MediaUploadItem 的区别（刻意分成两份类型，不是重复定义）
 *
 * 那张卡描述的是**正在进行的上传**（uploading → ready / failed，带同源 url 与失败
 * 原因）；这张描述的是**还没开始的上传** —— 首页没有项目，`/canvas-studio/upload*`
 * 全都要求 projectId，所以文件只能先登记在内存里，等第一句话把项目认领出来再落盘。
 * 于是它**没有 status**（「已暂存」是唯一状态，没有中间态可展示），也没有 url
 * （只有本地 objectURL）。把两者塞进一个类型会得到一堆恒为 undefined 的字段。
 *
 * ## 为什么带 `file` 的兄弟表不在 store 里
 *
 * `File` 是不可序列化对象，而 store 快照会被框架的订阅层/日志层读取。故 store 只存
 * 展示事实（kind/name/size/objectUrl），`File` 本体留在 `lobby-stash.ts` 的模块级
 * 表里，两边用同一个 `id` 关联 —— 与 index.ts 的 `pendingBriefs` 同一手法。
 */
export interface LobbyStashItem {
  /** 本地条目 id（不是节点 id —— 尚未落卡）；同时是 `lobby-stash.ts` 里 File 的键。 */
  id: string
  /** 类别（chip 图位形态：image/video 画真图，audio/text/web 给扩展名徽标）。 */
  kind: MediaKind | 'web'
  /** 原文件名（展示用）。 */
  name: string
  /** 字节数（展示用）。 */
  size: number
  /** 本地预览 URL（image / video 各用一次）；由 `lobby-stash.ts` 在消费后统一回收。 */
  objectUrl?: string
}

/**
 * 刚拖入 / 上传中的素材（**内存态**，不持久化 —— 它的产物是画布节点，节点才是真相）。
 *
 * 为什么需要它：上传的可见反馈不能只靠画布节点 —— 首屏态与「首条消息发出前」
 * （lobby / lobby-pending）画布根本不渲染，用户拖完「看不到任何东西」（视频这条
 * 2026-09-22 验收反馈原话「好像没有地方能看到上传是否成功」；**CV-247 把同一教训
 * 推广到音频与文字** —— 它们的回执此前也只有一张画布节点，症状与 BUG-010 同源：
 * 图片有宿主附件 chip、视频有卡片，音频什么都没有）。这条数据驱动的就是宿主输入框
 * 上方那条 dock（`conversation.input.dock`，宿主源码确认 hero 态也渲染）。
 *
 * 图片刻意**不在**这里：capture 不拦 image，它落宿主 `ComposerAttachments` ——
 * 对话区恒可见的附件缩略图，已是同等回执。
 */
export interface MediaUploadItem {
  /** 本地条目 id（**不是节点 id**：落卡之前还没有节点）。 */
  id: string
  /** 类别（决定卡片的图位形态：video 画首帧，audio/text 给扩展名徽标）。 */
  kind: MediaUploadKind
  /** 原文件名（展示用）。 */
  name: string
  /** 字节数（展示用）。 */
  size: number
  /** 本地预览 URL（仅 video：上传中用它画首帧；成功后有同源 url 就换掉）。 */
  objectUrl?: string
  /** 落盘后的同源 URL（成功后才有）。 */
  url?: string
  /** 探测到的时长（秒；0/缺省表示未知 —— 只有 video 会给）。 */
  duration?: number
  status: 'uploading' | 'ready' | 'failed'
  /** 失败原因（status = 'failed' 时展示）。 */
  message?: string
}

/** 按 id 改写某项目的上传条目；项目或条目不存在时原样返回（不抛）。 */
function patchMediaUpload(
  all: Readonly<Record<string, readonly MediaUploadItem[]>>,
  projectId: string,
  id: string,
  patch: (item: MediaUploadItem) => MediaUploadItem,
): Readonly<Record<string, readonly MediaUploadItem[]>> {
  const list = all[projectId]
  if (list === undefined) return all
  return { ...all, [projectId]: list.map((item) => (item.id === id ? patch(item) : item)) }
}

/** Project-list + canvas store state. */
export interface ProjectStoreState {
  projects: readonly StudioProject[]
  /** CV-091：用户自定义分组（左侧栏可折叠分组；与 projects 同源于 Host 注册表）。 */
  groups: readonly StudioProjectGroup[]
  /**
   * REQ-001：全局资产库清单缓存（与 groups 同纪律：一份 store 状态，资产库页 /
   * `@` 候选取数都读这里）。`refreshLibrary()` 从 Host 拉取后经 `setLibraryAssets` 落进来。
   */
  libraryAssets: readonly LibraryAsset[]
  selectedProjectId: string | null
  /**
   * REQ-005 / CV-256：用户主动回首页（品牌区 / 「+ 新建项目」）的瞬时标志。
   *
   * `syncActiveProject` 每次都会把「最近 workspace → 项目」回填进选中态，不抑制
   * 就会把停在首页的用户立刻踢回 work 态。**内存态、不持久化** —— 重启后没有
   * 「首页」这个用户意图，自动恢复最近项目才是对的。解除见 `select` action。
   */
  homePinned: boolean
  /**
   * REQ-005 v1.3：首页规格草稿（画幅 / 时长 / 执行模式，D3）。规格行挂宿主
   * `conversation.input.dock` 槽，值放 store —— 发送拦截分支（lobby 认领）在
   * 组件树之外读它，随创意一起写进新项目；首页态切走再回来不丢。
   */
  lobbySpec: LobbySpecDraft
  selectedNodeId: string | null
  /** Multi-select roster (contains selectedNodeId when non-null). */
  selectedNodeIds: string[]
  phase: 'idle' | 'loading' | 'error'
  error: string | null
  /**
   * CV-233：失败的结构化错误码（`CS-*`，可空）。
   *
   * 只带一句文案时错误分级只能靠字符串猜（见 error-kind.ts 的启发式）；有了码，
   * 三态错误卡直接读注册表里该码声明的 `uiKind` —— 文案怎么改都不影响分级。
   * 与 `error` 同生共死：两处一起写、一起清。
   */
  errorCode: string | null
  /**
   * P2：错误模板的原始参数。与 `error` / `errorCode` 同生共死 —— UI 切英文时
   * 用它在字典模板里回填 `{n}` / `{label}`，避免把已渲染的中文常驻在界面上。
   */
  errorParams: Record<string, unknown> | null
  creating: boolean
  /** 每个项目的画布节点（按生成时间追加）。 */
  nodes: Readonly<Record<string, readonly StudioCanvasNode[]>>
  /** 每个项目的视口/面板状态（缩放、平移、图层与小地图开关）。 */
  views: Readonly<Record<string, ProjectViewEntry>>
  /** P7：每个项目的创作工作流（模式 + 审批门禁状态）。 */
  workflows: Readonly<Record<string, StudioWorkflow>>
  /** CV-066：每个项目已装载的 skill 清单（skills.json 持久化）。 */
  activeSkills: Readonly<Record<string, readonly string[]>>
  /** CV-064 二期：每个项目是否有过对话（会话 `blank=false`，内存态不持久化，恢复时现算）。 */
  hasConversation: Readonly<Record<string, boolean>>
  /** 刚拖入 / 上传中的素材（内存态；驱动输入框上方的上传回执卡，三类：video/audio/text）。 */
  mediaUploads: Readonly<Record<string, readonly MediaUploadItem[]>>
  /**
   * REQ-005 v1.4 / CV-261：首页（尚未认领项目时）已暂存、**未上传**的素材。
   *
   * 与 `mediaUploads` 分家的理由：那个按 projectId 建索引，而这里天然没有
   * projectId —— 首页的文件还没有归宿，等第一句话把 draft 目录认领成项目后
   * 由发送拦截分支逐个落进画布。故它是**全局一条**（不按项目分桶），且只在
   * 首页有意义：进入项目后条目已被消费清空，正常情况下不会再出现新的。
   */
  lobbyStash: readonly LobbyStashItem[]
  /**
   * CV-242：待保存的「已删除节点」账本（内存态）。removeNodes 记账，保存成功后清账，
   * 随下一次 saveStudioCanvas 以 removedIds 上送——服务端 preserved 分不清「客户端
   * 还不知道」与「客户端已删除」，没有这份账，删除的节点会在磁盘上复活。
   */
  pendingRemovedIds: Readonly<Record<string, readonly string[]>>
  /** 一键效果测试编排状态（null = 本会话从未跑过）。 */
  effectTest: EffectTestRunState | null
  /** REQ-021：应用内自动测试编排状态（null = 本会话从未跑过；独立于 effectTest）。 */
  autoTest: AutoTestRunState | null
  /**
   * CV-220：宿主生成队列的最小投影（全局，内存态不持久化）。
   * `null` = 空闲 / 未知 —— 只有**真有等待**时才是非 null（见 queue-view.ts）。
   */
  generationQueue: GenerationQueueState | null
  /**
   * CV-467：当前会话的运行活动（内存态不持久化）。左栏六态徽标的 running 信号源
   * —— 判据 = 当前会话的 `running` 标志（ISessions 投影，与 test-driver 的回合
   * 空闲判据同源字段），只对 `projectId` 命中的项目生效（用户拍板：running 只对
   * 当前打开的项目显示）。null = 无绑定项目 / 未观测。
   */
  sessionActivity: { projectId: string; running: boolean; since: number } | null
  /**
   * F3：每个项目**上一轮**的工具失败总结（内存态，轮初清空）。
   * 只有里程碑内部行读取；用户可见结论留给 F4 动作条共用。
   */
  turnFailures: Readonly<Record<string, TurnFailureSummary>>
  /** Undo/redo snapshot history (global, entries carry their project). */
  history: HistoryEntry[]
  historyIndex: number
  /** Client-side clipboard (copy/paste). */
  clipboard: StudioCanvasNode[]
}

/** Annotation twin of the actions literal below. */
export type ProjectStoreActions = {
  setPhase: (draft: ProjectStoreState, phase: ProjectStoreState['phase']) => void
  setLoaded: (draft: ProjectStoreState, projects: readonly StudioProject[]) => void
  /** CV-091：载入分组元信息（与 setLoaded 同源于 Host 注册表）。 */
  setGroups: (draft: ProjectStoreState, groups: readonly StudioProjectGroup[]) => void
  /** REQ-001：载入全局资产库清单（refreshLibrary 拉取后调用）。 */
  setLibraryAssets: (draft: ProjectStoreState, assets: readonly LibraryAsset[]) => void
  /**
   * 记一次加载失败。`code` 是可选的结构化错误码（HTTP 层响应体里的 `CS-*`），
   * 有码时三态卡的处置级别按码判定而不是猜文案（CV-233）。
   */
  setFailed: (
    draft: ProjectStoreState,
    error: string,
    code?: string | null,
    params?: Record<string, unknown> | undefined,
  ) => void
  /**
   * 关掉错误卡：清错误槽并回到 `idle`（同 `setLoaded` 口径，但**不动** `projects`——
   * 关一张卡不该顺手刷新列表）。2026-11-06 §13：终态错误重试必然复发，卡需有关闭出口；
   * 十几个操作共用同一个错误槽，关闭即清槽。
   */
  dismissError: (draft: ProjectStoreState) => void
  /**
   * 存储根（设置页「资产库位置」）变更后清空**按 projectId / 旧根索引**的全部内存态。
   *
   * 换库 = 新根是另一套 projectId：旧根的节点 / 视图 / 工作流 / 会话态留在 store 里
   * 既占内存、又可能与新根同 id 记录串味。选中态与首页意图一并归零，交给
   * `refreshProjects` + 落点重建重新建立。**不碰 lobbyStash / lobbySpec** ——
   * 用户已暂存的素材与规格草稿是劳动成果，且与库位置无关。
   */
  resetStorageScoped: (draft: ProjectStoreState) => void
  select: (draft: ProjectStoreState, projectId: string | null) => void
  /** REQ-005 / CV-256：设置「回首页」瞬时标志（goHome 置真）。 */
  setHomePinned: (draft: ProjectStoreState, pinned: boolean) => void
  /** REQ-005 v1.3：写首页规格草稿（规格行 chips 的受控 onChange 落点）。 */
  setLobbySpec: (draft: ProjectStoreState, spec: LobbySpecDraft) => void
  setCreating: (draft: ProjectStoreState, creating: boolean) => void
  /** CV-264③：「打开即 touch」的排序 action 已删除 —— 打开项目不再写 updatedAt。 */
  /** 打开项目时载入持久化节点（剥离瞬态状态）。 */
  setNodes: (draft: ProjectStoreState, projectId: string, nodes: readonly StudioCanvasNode[]) => void
  /**
   * 载入 / 更新某项目的视口与面板状态（增量合并）。`saved` 标记该视图是否
   * 来自磁盘（未保存过时客户端应先适配内容一次）。
   */
  setView: (draft: ProjectStoreState, projectId: string, patch: Partial<StudioCanvasView>, saved?: boolean) => void
  /** P7：写入某项目的工作流状态（打开项目 / 审批动作后调用）。 */
  setWorkflow: (draft: ProjectStoreState, projectId: string, workflow: StudioWorkflow) => void
  /** CV-066：载入某项目已装载的 skill 清单（打开项目时）。 */
  setActiveSkills: (draft: ProjectStoreState, projectId: string, skills: readonly string[]) => void
  /** CV-066：装载一个 skill 到项目（去重；持久化由调用方负责）。 */
  activateSkill: (draft: ProjectStoreState, projectId: string, name: string) => void
  /** CV-066：从项目卸载一个 skill（持久化由调用方负责）。 */
  deactivateSkill: (draft: ProjectStoreState, projectId: string, name: string) => void
  /** CV-064 二期：写入某项目「是否有过对话」标记（blank 翻转 / 打开项目现算）。 */
  setHasConversation: (draft: ProjectStoreState, projectId: string, has: boolean) => void
  /** 一键效果测试：增量更新编排状态（apply 世界的编排循环调用）。 */
  patchEffectTest: (draft: ProjectStoreState, patch: Partial<EffectTestRunState>) => void
  /** REQ-021：应用内自动测试：增量更新编排状态（apply 世界的场景执行器调用）。 */
  patchAutoTest: (draft: ProjectStoreState, patch: Partial<AutoTestRunState>) => void
  /**
   * CV-220：写入生成队列投影（轮询回调调用）。传 `null` = 清空排队痕迹。
   * **只做赋值** —— 投影由 queue-view.ts 的 generationQueueStateOf 单点推导，
   * 本动作不参与判定（避免判据在 store 里多长出一份）。
   */
  setGenerationQueue: (draft: ProjectStoreState, state: GenerationQueueState | null) => void
  /** CV-467：写入会话运行活动（左栏徽标的 running 信号源；projectId=null 即清空）。 */
  setSessionActivity: (draft: ProjectStoreState, projectId: string | null, running: boolean) => void
  /**
   * F3：写入某项目上一轮的工具失败总结。传 `null` = 清掉该项目记录
   * （轮初清空 / 本轮无失败时都不留旧结论）。
   */
  setTurnFailures: (draft: ProjectStoreState, projectId: string, summary: TurnFailureSummary | null) => void
  /** 捕获一条 agent 资产 → 自动布局 + 血缘链接后写入节点列表。 */
  addAsset: (draft: ProjectStoreState, projectId: string, asset: StudioCaptureAsset) => void
  /** 选中节点（ctrl/cmd 追加多选；null 清空）。 */
  selectNode: (draft: ProjectStoreState, id: string | null, multi?: boolean) => void
  /** 全选当前项目节点。 */
  selectAllNodes: (draft: ProjectStoreState) => void
  /** C1：按 id 集选中（六阶段轨道「点某段 → 聚焦该段产物」；空数组 = 清空）。 */
  selectNodes: (draft: ProjectStoreState, ids: readonly string[]) => void
  /** 移动节点（拖拽逐帧调用；不写历史）。group 节点联动子图层。 */
  moveNode: (draft: ProjectStoreState, projectId: string, id: string, x: number, y: number) => void
  /** 增量更新节点字段（拖拽 resize 逐帧；不写历史）。补丁可传 undefined 清除字段。 */
  updateNode: (draft: ProjectStoreState, projectId: string, id: string, updates: NodePatch) => void
  /** 删除节点并清理指向它的血缘（写历史）。 */
  removeNodes: (draft: ProjectStoreState, projectId: string, ids: string[]) => void
  /** CV-242：删除账本清账（保存成功后调用，只清本次已上送的 id）。 */
  clearRemovedNodes: (draft: ProjectStoreState, projectId: string, ids: readonly string[]) => void
  /** 快照当前项目节点列表进历史（拖拽/缩放开始时调用）。 */
  pushHistory: (draft: ProjectStoreState, projectId: string) => void
  undo: (draft: ProjectStoreState) => void
  redo: (draft: ProjectStoreState) => void
  /** 复制选中节点到剪贴板。 */
  copySelected: (draft: ProjectStoreState, projectId: string) => void
  /** 粘贴剪贴板节点（偏移 +20，新 id，写历史）。 */
  pasteNodes: (draft: ProjectStoreState, projectId: string) => void
  /** z 序操作（zIndex 字段语义，写历史）。 */
  reorderNode: (draft: ProjectStoreState, projectId: string, id: string, direction: 'front' | 'back' | 'forward' | 'backward') => void
  toggleLock: (draft: ProjectStoreState, projectId: string, id: string) => void
  setVisibility: (draft: ProjectStoreState, projectId: string, id: string, visible: boolean) => void
  setOpacity: (draft: ProjectStoreState, projectId: string, id: string, opacity: number) => void
  renameNode: (draft: ProjectStoreState, projectId: string, id: string, title: string) => void
  /** 手动连线：给目标节点追加 sourceIds（写历史）。 */
  linkLayers: (draft: ProjectStoreState, projectId: string, sourceIds: string[], targetId: string) => void
  /** R-P0-12：手动断开一条血缘边——把 sourceId 从 target 的 sourceIds 里移除（可撤销）。 */
  unlinkNodes: (draft: ProjectStoreState, projectId: string, sourceId: string, targetId: string) => void
  /** 编组：创建 group 节点包裹选中节点（写历史）。 */
  groupSelected: (draft: ProjectStoreState, projectId: string) => void
  /** CV-177：「整理托盘」——把组成员按阅读顺序重排成网格（可撤销）。 */
  tidyGroup: (draft: ProjectStoreState, projectId: string, groupId: string) => void
  /** 解组：移除 group 节点并释放子节点 parentId（写历史）。 */
  ungroup: (draft: ProjectStoreState, projectId: string, groupId: string) => void
  /**
   * 一键整理布局：按制作流程阶段排列 + 组随行（写历史）。适配视野由调用方负责。
   * @param visibleIds 如提供，仅重排这些节点（其余不动）——用于隐藏废弃素材时只排可见节点。
   */
  /**
   * 整理布局。`recordHistory = false` 供**系统自动**触发使用（放手跑模式下新节点落地
   * 后自动整理）：自动动作不进撤销栈，否则用户按 Ctrl+Z 撤销的是「整理」而不是他自己
   * 上一个操作。手动点击（工具栏 / 隐藏失效节点）保持默认 `true`。
   */
  autoArrange: (draft: ProjectStoreState, projectId: string, visibleIds?: readonly string[], recordHistory?: boolean,
    options?: { layoutOverVisible?: boolean }) => void
  /** 生成中的占位节点（client 侧瞬态）。 */
  setPendingNode: (draft: ProjectStoreState, projectId: string, node: StudioCanvasNode) => void
  /** 手动新增一个便签/文本/提示节点（写历史）。CV-016：`at` 指定落点（右键空白处新建），缺省仍走网格落点。 */
  addNode: (draft: ProjectStoreState, projectId: string, kind: 'sticky' | 'text' | 'prompt', at?: { x: number; y: number }, sourceIds?: readonly string[]) => void
  /** CV-023：用户首条创意落画布（幂等：已有 BRIEF_NODE_TOOL 节点或画布未载入时跳过）。 */
  addBriefNode: (draft: ProjectStoreState, projectId: string, text: string) => void
  /** P8.1：把本地上传的图片作为参考素材节点落到画布（manual origin，带 url/filename）。contentHash 用于附件旁路同字节去重。 */
  addImportNode: (draft: ProjectStoreState, projectId: string, url: string, title?: string, filename?: string, referenceRole?: StudioCanvasNode['referenceRole'], isReference?: boolean, display?: { width: number; height: number; mediaWidth?: number; mediaHeight?: number }, contentHash?: string, select?: boolean) => void
  /**
   * 2026-09-22：上传的**音频**落卡（`kind: 'audio'`）。与 addImportNode 分开而不是再给
   * 它加个 kind 参数 —— 那个签名已经有 10 个参数，而音频用不到 referenceRole /
   * display / contentHash 这一套。落卡后由布局的「上传素材按来源分栏」规则归**创意栏**
   * （`origin: 'manual'`）。
   */
  addAudioNode: (draft: ProjectStoreState, projectId: string, url: string, title?: string, filename?: string, at?: { x: number; y: number }) => void
  /**
   * CV-550：音频裁剪卡「重新裁剪」落新卡。`toolName: 'cut_audio'` 让卡片按
   * 裁剪形态渲染（源音频 + 区间可改），`sourceIds` 指向被裁的源节点，
   * `generationPrompt` 存 `{ start, end }` 供重开回填区间。
   */
  addAudioCutNode: (draft: ProjectStoreState, projectId: string, asset: { url: string; title: string; duration: number; start: number; end: number; sourceNodeId: string }) => void
  /**
   * 2026-12-24：视频裁剪卡「重新裁剪」落新卡。`toolName: 'cut_video'` 让卡片按
   * 裁剪形态渲染（源视频 + 区间可改），`sourceIds` 指向被裁的源节点，
   * `generationPrompt` 存 `{ source, start, end }` 供重开回填区间。
   */
  addVideoCutNode: (draft: ProjectStoreState, projectId: string, asset: {
    url: string
    title: string
    duration: number
    start: number
    end: number
    sourceNodeId: string
    mediaWidth?: number
    mediaHeight?: number
  }) => void
  /**
   * CV-241 D2：上传的**文字文件**落素材 chip（`kind: 'text'`，与图片 import 同级）。
   * `url` 指向同源落盘文件（详情只读预览 + 惰性 promote 兜底）；`body` 是截前
   * 4000 字符的可读正文。不设 toolName / referenceRole —— 它不是生成产物也不是
   * 参考角色素材；`origin: 'manual'` 让布局归**创意栏**。
   */
  addTextAssetNode: (draft: ProjectStoreState, projectId: string, url: string, body: string, title?: string, at?: { x: number; y: number }) => void
  /**
   * 2026-09-22：上传的**参考视频**落卡（`kind: 'video'`）。
   *
   * 与图片/音频的上传落卡分开：视频多带一个 `duration`（详情展示 + 参考视频规格
   * 校验的时长项），`toolName` 固定 `upload_video` —— 布局的「上传素材按来源分栏」
   * 由它直接归**创意栏**（`canvas-view.ts` 的 switch 已有该 case，不必依赖 origin 兜底）。
   */
  addVideoNode: (draft: ProjectStoreState, projectId: string, asset: {
    url: string
    title?: string
    filename?: string
    duration?: number
  }, at?: { x: number; y: number }) => void
  /**
   * 上传的网页作品落卡（`kind: 'web'`，与媒体四类平级的独立路线）。
   *
   * `url` 指向 Host 的静态作品路由（`/canvas-studio/websites/<pid>/<webId>/index.html`）：
   * 画布卡只展示浏览器样式占位，**不跑活页面**；点预览才在弹层 iframe 里加载。
   * `origin: 'manual'`（布局归创意栏，与其它上传素材一致），不设 toolName /
   * referenceRole —— 它不进生成输入、不进参考素材、不进成片。
   */
  addWebNode: (draft: ProjectStoreState, projectId: string, asset: { url: string; title?: string }, at?: { x: number; y: number }) => void
  /**
   * 上传的**可见反馈**（内存态，驱动输入框上方的回执卡，CV-247 起覆盖 video/audio/text）。
   *
   * 四条分开是因为触发点不同：开始时还不知道任何结果；成功时有 url（video 另有 duration）；
   * 失败时只有原因。**移除只动这张卡** —— 节点已经在画布上，不联动删除素材。
   */
  beginMediaUpload: (draft: ProjectStoreState, projectId: string, item: MediaUploadItem) => void
  settleMediaUpload: (draft: ProjectStoreState, projectId: string, id: string, result: { url: string; duration?: number }) => void
  failMediaUpload: (draft: ProjectStoreState, projectId: string, id: string, message: string) => void
  dismissMediaUpload: (draft: ProjectStoreState, projectId: string, id: string) => void
  /**
   * REQ-005 v1.4 / CV-261：首页素材暂存（登记 + 移除 + 消费清空）。
   *
   * 三条同 `beginMediaUpload` 那组的立场：**plain data + 极薄动作**，判定与副作用
   * （文件分类、File 登记、落盘上传）全在 `lobby-stash.ts` 与发送拦截分支里 ——
   * store 只保管「有哪些条目」这个事实。
   */
  stashLobbyFiles: (draft: ProjectStoreState, items: readonly LobbyStashItem[]) => void
  /** 摘掉一条暂存（只动清单：文件尚未落盘，没有画布节点可联动）。 */
  dismissLobbyStash: (draft: ProjectStoreState, id: string) => void
  /**
   * 消费清空（落画布之后）。
   *
   * 必须由**消费方**显式调用而不是在落卡过程中顺手清：落卡是逐类等待的异步过程，
   * 中途清空会让界面在「已经落了一半」时看起来像什么都没发生过；而且清空时机
   * 决定了重复发送时会不会二次落盘。
   */
  clearLobbyStash: (draft: ProjectStoreState) => void
  /**
   * P8.4：参考视频抽帧结果落画布（一次历史快照）：每个抽帧一张 image 参考节点
   * （role=style，带 Drama filename），外加一张风格归纳 sticky 节点（sourceIds
   * 指向全部帧，形成血缘边）。选中 sticky 便于用户立刻看到归纳文本。
   */
  addVideoStyleNodes: (draft: ProjectStoreState, projectId: string, payload: StudioVideoStylePayload & { name: string; sourceVideoId?: string }) => void
  /** P9.3：成片合成结果回写画布（video-composite 终节点，manual origin，血缘指向全部源 clip）。 */
  addComposedVideo: (draft: ProjectStoreState, projectId: string, asset: {
    /** 可选预生成 id（合成后自动聚焦用，缺省则内部生成）。 */
    id?: string
    url: string
    title: string
    duration?: number
    /** 成片真实分辨率（探测所得），落 mediaWidth/mediaHeight。 */
    mediaWidth?: number
    mediaHeight?: number
    /** 成片文案（广告词/对白/字幕等），来自「文案」节点。 */
    script?: string
    /** CV-143：成片音轨构成（角标展示：环境声 / 环境声 + BGM / 纯 BGM / 无声）。 */
    audioComposition?: StudioAudioComposition
    sourceIds: string[]
  }) => void
  /** 移除 runId 匹配的占位节点（重载/完成时）。 */
  removePendingByRunId: (draft: ProjectStoreState, projectId: string, runId: string) => void
  /** 占位节点标记失败（tool/result 的 data.error）。`code` 为原始错误码，缺省即无码。 */
  markPendingError: (draft: ProjectStoreState, projectId: string, runId: string, error: string, code?: string | undefined) => void
  /**
   * CV-528：清理残留的 agent 失败占位（轮初兜底）—— 只移除 `pending-*` 且不在加载中的
   * 占位节点；**用户自己操作的现有节点红卡保留**（有心理预期，报红后才知道怎么操作）。
   */
  clearFailedPlaceholders: (draft: ProjectStoreState, projectId: string) => void
  /** 清空某项目的画布（清掉内存态；持久化由调用方负责）。 */
  clearProject: (draft: ProjectStoreState, projectId: string) => void
}

/** 取某项目的全部节点（未绑定或空时返回空数组）。 */
export function nodesOf(state: ProjectStoreState, projectId: string | null): readonly StudioCanvasNode[] {
  if (projectId === null) return []
  return state.nodes[projectId] ?? []
}

/** CV-066：取某项目已装载的 skill 清单（未绑定或空时返回空数组）。 */
export function activeSkillsOf(state: ProjectStoreState, projectId: string | null): readonly string[] {
  if (projectId === null) return []
  return state.activeSkills[projectId] ?? []
}

/** CV-064 二期：取某项目「是否有过对话」（未绑定或未标记时视为无对话）。 */
export function hasConversationOf(state: ProjectStoreState, projectId: string | null): boolean {
  if (projectId === null) return false
  return state.hasConversation[projectId] === true
}

/** Shared fallback so `viewOf` never allocates (stable snapshot identity). */
const DEFAULT_VIEW_ENTRY: ProjectViewEntry = { view: VIEW_DEFAULTS, saved: false }

/** 取某项目的视口条目（缺失时回退默认值，`saved: false`）。 */
export function viewOf(state: ProjectStoreState, projectId: string | null): ProjectViewEntry {
  if (projectId === null) return DEFAULT_VIEW_ENTRY
  return state.views[projectId] ?? DEFAULT_VIEW_ENTRY
}

/** 取某项目最新的画布节点（用于回看 / 默认聚焦）；缺失时返回 null。 */
export function lastNodeOf(state: ProjectStoreState, projectId: string | null): StudioCanvasNode | null {
  const list = nodesOf(state, projectId)
  return list.length === 0 ? null : list[list.length - 1]!
}

/** 取当前选中的节点。 */
export function selectedNodeOf(state: ProjectStoreState): StudioCanvasNode | null {
  if (state.selectedNodeId === null || state.selectedProjectId === null) return null
  return nodesOf(state, state.selectedProjectId).find(node => node.id === state.selectedNodeId) ?? null
}

/** 取当前多选节点列表（按 zIndex+createdAt 排序）。 */
export function selectedNodesOf(state: ProjectStoreState): StudioCanvasNode[] {
  if (state.selectedProjectId === null || state.selectedNodeIds.length === 0) return []
  const byId = new Map(nodesOf(state, state.selectedProjectId).map(node => [node.id, node]))
  return state.selectedNodeIds
    .map(id => byId.get(id))
    .filter((node): node is StudioCanvasNode => node !== undefined)
    .sort(compareNodes)
}

/** 渲染序：zIndex 升序，同层按 createdAt 稳定。 */
export function compareNodes(left: StudioCanvasNode, right: StudioCanvasNode): number {
  const leftZ = left.zIndex ?? 0
  const rightZ = right.zIndex ?? 0
  if (leftZ !== rightZ) return leftZ - rightZ
  return left.createdAt - right.createdAt
}

/** 节点的直接子图层（parentId === id）。 */
export function childrenOf(nodes: readonly StudioCanvasNode[], id: string): StudioCanvasNode[] {
  return nodes.filter(node => node.parentId === id)
}

/** 快照当前节点列表进历史（内部实现：先截断 redo 尾部，再压入）。 */
function snapshotHistory(
  history: HistoryEntry[],
  historyIndex: number,
  projectId: string,
  nodes: readonly StudioCanvasNode[],
): { history: HistoryEntry[]; historyIndex: number } {
  const trimmed = history.slice(0, historyIndex + 1)
  trimmed.push({ projectId, nodes: [...nodes] })
  return {
    history: trimmed.slice(-MAX_HISTORY),
    historyIndex: Math.min(trimmed.length - 1, MAX_HISTORY - 1),
  }
}

/**
 * Create the project + canvas store handle.
 * @returns the store handle (spec + type + identity + factory in one).
 */
export function createProjectStore(): EngineStoreHandle<ProjectStoreState, ProjectStoreActions> {
  return defineStore({
    init: (): ProjectStoreState => ({
      projects: [],
      groups: [],
      libraryAssets: [],
      selectedProjectId: null,
      homePinned: false,
      // REQ-005 v1.3：首页规格草稿初值 = 全部「不锁定」；真实默认分辨率由
      // 规格行挂载时按设置页惰性对齐一次。
      // REQ-028：默认值收拢到 defaultLobbySpec（16:9 · 720p · 15s · H3）。
      lobbySpec: defaultLobbySpec(),
      // CV-261：首页暂存初值空 —— 暂存是**本次会话**的用户动作，重启后文件已在
      // 落点目录的上一轮里（或被清扫），不该跨重启复活一个指向已失效文件的条目。
      lobbyStash: [],
      selectedNodeId: null,
      selectedNodeIds: [],
      phase: 'idle',
      error: null,
      errorCode: null,
      errorParams: null,
      creating: false,
       nodes: {},
       views: {},
       workflows: {},
       activeSkills: {},
       hasConversation: {},
       mediaUploads: {},
       pendingRemovedIds: {},
      effectTest: null,
      autoTest: null,
      generationQueue: null,
      sessionActivity: null,
      turnFailures: {},
      history: [],
      historyIndex: -1,
      clipboard: [],
    }),
    actions: {
      setPhase: (draft, phase) => { draft.phase = phase },
      setLoaded: (draft, projects) => {
        draft.projects = projects
        draft.phase = 'idle'
        draft.error = null
        draft.errorCode = null
        draft.errorParams = null
        if (draft.selectedProjectId !== null && !projects.some(project => project.id === draft.selectedProjectId)) {
          draft.selectedProjectId = null
          draft.selectedNodeId = null
          draft.selectedNodeIds = []
        }
      },
      setGroups: (draft, groups) => {
        // 按 order 升序，保证渲染顺序稳定（与 Host listGroups 一致）。
        draft.groups = [...groups].sort((left, right) => left.order - right.order)
      },
      setLibraryAssets: (draft, assets) => {
        // Host list 默认按 updatedAt 倒序，这里原样保留（列表展示与 @ 候选同一序）。
        draft.libraryAssets = [...assets]
      },
      setFailed: (draft, error, code, params) => {
        draft.phase = 'error'
        draft.error = error
        draft.errorCode = code ?? null
        draft.errorParams = params === undefined || Object.keys(params).length === 0
          ? null
          : params
      },
      dismissError: (draft) => {
        // 只清错误槽，不动 projects / selectedProjectId：关闭提示不是一次数据刷新。
        draft.phase = 'idle'
        draft.error = null
        draft.errorCode = null
        draft.errorParams = null
      },
      resetStorageScoped: (draft) => {
        // 列表与库清单：refreshProjects / listLibraryAssets 会按新根重新填。
        draft.projects = []
        draft.groups = []
        draft.libraryAssets = []
        // 选中态：新根是另一套 projectId，旧选中必须归零（回首页）。
        draft.selectedProjectId = null
        draft.selectedNodeId = null
        draft.selectedNodeIds = []
        draft.homePinned = true
        // 按 projectId 索引的画布/工作流/会话态：全部作废。
        draft.nodes = {}
        draft.views = {}
        draft.workflows = {}
        draft.activeSkills = {}
        draft.hasConversation = {}
        draft.mediaUploads = {}
        draft.pendingRemovedIds = {}
        // CV-467：旧根 projectId 的会话活动一并作废（同projectId 索引态同纪律）。
        draft.sessionActivity = null
        // F3：轮末失败总结按 projectId 索引，换库同样作废。
        draft.turnFailures = {}
        // 全局编辑态：撤销栈条目自带 projectId，跨库保留只会串味。
        draft.effectTest = null
        draft.autoTest = null
        draft.history = []
        draft.historyIndex = -1
        draft.clipboard = []
        // 错误态归零：换库本身不是错误，不能让上一次的失败卡挂在新库上。
        draft.phase = 'idle'
        draft.error = null
        draft.errorCode = null
        draft.errorParams = null
        draft.creating = false
      },
      select: (draft, projectId) => {
        draft.selectedProjectId = projectId
        draft.selectedNodeId = null
        draft.selectedNodeIds = []
        // REQ-005 / CV-256（§5.3 解除时机）：任何**选中具体项目**都视作离开首页。
        // 收在这里而不是散落在 openProject / deleteProject 等调用点 —— 漏一处，
        // 用户回首页后就会被静默踢回项目页，而这个 bug 只在「等一会儿」后才复现。
        if (projectId !== null) draft.homePinned = false
      },
      setHomePinned: (draft, pinned) => { draft.homePinned = pinned },
      setLobbySpec: (draft, spec) => { draft.lobbySpec = spec },
      // CV-261：首页暂存。追加保持登记顺序（用户拖入的先后），既不排序也不去重 ——
      // 「同一文件拖两次」是用户的显式动作，静默吃掉第二个会让人怀疑拖放失灵。
      stashLobbyFiles: (draft, items) => {
        draft.lobbyStash = [...draft.lobbyStash, ...items]
      },
      dismissLobbyStash: (draft, id) => {
        draft.lobbyStash = draft.lobbyStash.filter((item) => item.id !== id)
      },
      clearLobbyStash: (draft) => { draft.lobbyStash = [] },
      setCreating: (draft, creating) => { draft.creating = creating },
      setNodes: (draft, projectId, nodes) => {
        // 载入清洗：丢弃瞬态占位与历史版本误存盘的残缺节点（isLoading 等
        // 瞬态字段一并剥离），避免「生成中黑块」在重启后永久残留。
        // CV-217：同时丢弃模型写下的「占位文案 / 占位剧本」节点——它们已由
        // Host 侧守卫拦在新写入之外，这里负责把此前跑出来的历史垃圾清掉。
        // 2026-11-25：先把被旧版本写坏尺寸的分镜卡恢复成文本卡尺寸（段视频自然
        // 尺寸被写进卡片的存量数据），再清托盘几何 —— 否则大卡会把整理布局撑宽。
        const next = normalizeLoadedCanvasNodes(nodes)
        // 产物落盘触发的整表重载：字段全等的节点复用旧引用，内容同构时整表复用，
        // 避免 CanvasNode 的 memo 全灭、.csNode 入场动效重播造成的「闪一下」。
        draft.nodes = { ...draft.nodes, [projectId]: reuseUnchangedNodes(draft.nodes[projectId], next) }
      },
      setView: (draft, projectId, patch, saved) => {
        const current = draft.views[projectId] ?? { view: VIEW_DEFAULTS, saved: false }
        draft.views = {
          ...draft.views,
          [projectId]: {
            view: { ...current.view, ...patch, scale: clampViewScale(patch.scale ?? current.view.scale) },
            saved: saved ?? current.saved,
          },
        }
      },
      setWorkflow: (draft, projectId, workflow) => {
        draft.workflows = { ...draft.workflows, [projectId]: workflow }
      },
      setActiveSkills: (draft, projectId, skills) => {
        draft.activeSkills = { ...draft.activeSkills, [projectId]: [...skills] }
      },
      activateSkill: (draft, projectId, name) => {
        const current = draft.activeSkills[projectId] ?? []
        if (current.includes(name)) return
        draft.activeSkills = { ...draft.activeSkills, [projectId]: [...current, name] }
      },
      deactivateSkill: (draft, projectId, name) => {
        const current = draft.activeSkills[projectId] ?? []
        if (!current.includes(name)) return
        draft.activeSkills = { ...draft.activeSkills, [projectId]: current.filter(candidate => candidate !== name) }
      },
      setHasConversation: (draft, projectId, has) => {
        draft.hasConversation = { ...draft.hasConversation, [projectId]: has }
      },
      setGenerationQueue: (draft, state) => { draft.generationQueue = state },
      /**
       * CV-467：写入会话运行活动（订阅回调调用）。**同态短路** —— 会话订阅在回合在飞
       * 期间会频繁触发，不短路就会每拍重置 `since`，徽标的 mm:ss 计时永远跳不动。
       * running 翻转 / 换项目时才落新快照，`since` = 进入该运行态的时刻。
       */
      setSessionActivity: (draft, projectId, running) => {
        const prev = draft.sessionActivity
        if (projectId === null) {
          if (prev === null) return
          draft.sessionActivity = null
          return
        }
        if (prev !== null && prev.projectId === projectId && prev.running === running) return
        draft.sessionActivity = { projectId, running, since: Date.now() }
      },
      setTurnFailures: (draft, projectId, summary) => {
        if (summary === null) {
          if (!(projectId in draft.turnFailures)) return
          const next = { ...draft.turnFailures }
          delete next[projectId]
          draft.turnFailures = next
          return
        }
        draft.turnFailures = { ...draft.turnFailures, [projectId]: summary }
      },
      patchEffectTest: (draft, patch) => {
        draft.effectTest = { ...(draft.effectTest ?? {
          running: false, round: '', queue: [], currentIndex: -1, currentLabel: null,
          done: [], failures: [], finished: false, message: null,
        }), ...patch }
      },
      patchAutoTest: (draft, patch) => {
        draft.autoTest = { ...(draft.autoTest ?? {
          running: false, scenarioId: null, scenarioLabel: null, round: null, currentStep: null,
          projectId: null, projectName: null, log: [], checkpoints: [],
          reportProjectId: null, reportProjectName: null, originProjectId: null,
          finished: false, ok: null, message: null,
        }), ...patch }
      },
      addAsset: (draft, projectId, asset) => {
        const existing = draft.nodes[projectId] ?? []
        if (existing.some(candidate => candidate.url === asset.url)) return
        const sourceIds: string[] = []
        if (asset.sourceUrl !== undefined) {
          const source = existing.find(candidate => candidate.url === asset.sourceUrl)
          if (source !== undefined) sourceIds.push(source.id)
        }
        const size = NODE_SIZE[asset.kind]
        // CV-184：落点走唯一入口。顺带修好一处旧账 —— 这里本来就算出了
        // sourceIds（按 sourceUrl 反查血缘），却没用它落位，永远走网格。
        const position = deriveNodePlacement(existing, sourceIds, size.width, size.height)
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind: asset.kind,
          url: asset.url,
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: asset.createdAt,
          toolName: asset.toolName,
          runId: asset.runId,
          origin: 'agent',
          sourceIds,
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
      },
      selectNode: (draft, id, multi = false) => {
        if (multi && id !== null) {
          const roster = new Set(draft.selectedNodeIds)
          if (roster.has(id)) roster.delete(id)
          else roster.add(id)
          draft.selectedNodeIds = [...roster]
          draft.selectedNodeId = roster.size === 1 ? id : null
        } else {
          draft.selectedNodeIds = id === null ? [] : [id]
          draft.selectedNodeId = id
        }
      },
      selectAllNodes: (draft) => {
        if (draft.selectedProjectId === null) return
        const ids = nodesOf(draft, draft.selectedProjectId).map(node => node.id)
        draft.selectedNodeIds = ids
        draft.selectedNodeId = ids.length === 1 ? ids[0]! : null
      },
      /**
       * C1：按 id 集选中（阶段轨道 → 聚焦该阶段产物）。
       *
       * 只保留**当前项目真实存在**的 id：调用方拿的是上一次渲染算出的快照，期间
       * 节点可能已被删除 / 撤销 / 换项目 —— 直接写入会留下幽灵选中项，表现为
       * 「详情面板空着，但画布显示有选中、于是别的操作全落空」。
       */
      selectNodes: (draft, ids) => {
        if (draft.selectedProjectId === null) return
        const alive = new Set(nodesOf(draft, draft.selectedProjectId).map(node => node.id))
        const kept = ids.filter(id => alive.has(id))
        draft.selectedNodeIds = kept
        draft.selectedNodeId = kept.length === 1 ? kept[0]! : null
      },
      moveNode: (draft, projectId, id, x, y) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const node = existing.find(candidate => candidate.id === id)
        if (node === undefined) return
        const deltaX = x - node.x
        const deltaY = y - node.y
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(candidate =>
            candidate.id === id
              ? { ...candidate, x, y }
              : candidate.parentId === id
                ? { ...candidate, x: candidate.x + deltaX, y: candidate.y + deltaY }
                : candidate,
          ),
        }
      },
      updateNode: (draft, projectId, id, updates) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        // 断言安全：updates 里显式的 undefined 只用于清除可选字段
        // （error / isLoading 等），必填字段不会以 undefined 覆盖。
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(node => (node.id === id ? ({ ...node, ...updates } as StudioCanvasNode) : node)),
        }
      },
      removeNodes: (draft, projectId, ids) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined || ids.length === 0) return
        const removed = new Set(ids)
        // CV-242：删除记账——随下一次保存以 removedIds 上送，防服务端 preserved 复活。
        draft.pendingRemovedIds = {
          ...draft.pendingRemovedIds,
          [projectId]: [...new Set([...(draft.pendingRemovedIds[projectId] ?? []), ...ids])],
        }
        // B-1 定案（2026-10-03）：**删除 = 彻底删除、不可撤销**（无回退口径，用户拍板）。
        // 该项目的历史条目里还存着被删节点——留着它们，Ctrl+Z 会复活无文件的破图。
        // 处理：整段清出该项目的条目（其他项目的条目与指针相对位置保持不变）；
        // 误删防线前置为删除确认（StudioFrame handleDelete 列出下游引用方）。
        const kept: HistoryEntry[] = []
        let keptBefore = 0
        for (let index = 0; index < draft.history.length; index += 1) {
          const entry = draft.history[index]!
          if (entry.projectId !== projectId) {
            kept.push(entry)
            if (index <= draft.historyIndex) keptBefore += 1
          }
        }
        draft.history = kept
        draft.historyIndex = keptBefore - 1
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing
            .filter(node => !removed.has(node.id))
            .map(node => {
              const survivors = { ...node, sourceIds: node.sourceIds.filter(sourceId => !removed.has(sourceId)) }
              if (node.parentId !== undefined && removed.has(node.parentId)) {
                const { parentId: _staleParent, ...rest } = survivors
                return rest
              }
              return survivors
            }),
        }
        draft.selectedNodeIds = draft.selectedNodeIds.filter(id => !removed.has(id))
        if (draft.selectedNodeId !== null && removed.has(draft.selectedNodeId)) {
          draft.selectedNodeId = draft.selectedNodeIds.length === 1 ? draft.selectedNodeIds[0]! : null
        }
      },
      // CV-242：只清本次已上送的 id——保存失败时账本保留，下次保存继续补送。
      clearRemovedNodes: (draft, projectId, ids) => {
        const pending = draft.pendingRemovedIds[projectId]
        if (pending === undefined || pending.length === 0) return
        const settled = new Set(ids)
        draft.pendingRemovedIds = {
          ...draft.pendingRemovedIds,
          [projectId]: pending.filter(id => !settled.has(id)),
        }
      },
      pushHistory: (draft, projectId) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
      },
      undo: (draft) => {
        if (draft.historyIndex < 0 || draft.historyIndex >= draft.history.length) return
        const entry = draft.history[draft.historyIndex]!
        draft.nodes = { ...draft.nodes, [entry.projectId]: [...entry.nodes] }
        draft.historyIndex -= 1
        draft.selectedNodeId = null
        draft.selectedNodeIds = []
      },
      redo: (draft) => {
        const nextIndex = draft.historyIndex + 1
        if (nextIndex >= draft.history.length) return
        const entry = draft.history[nextIndex]!
        draft.nodes = { ...draft.nodes, [entry.projectId]: [...entry.nodes] }
        draft.historyIndex = nextIndex
        draft.selectedNodeId = null
        draft.selectedNodeIds = []
      },
      copySelected: (draft, projectId) => {
        const byId = new Map(nodesOf(draft, projectId).map(node => [node.id, node]))
        draft.clipboard = draft.selectedNodeIds
          .map(id => byId.get(id))
          .filter((node): node is StudioCanvasNode => node !== undefined)
      },
      pasteNodes: (draft, projectId) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined || draft.clipboard.length === 0) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const idMap = new Map<string, string>()
        const pasted: StudioCanvasNode[] = draft.clipboard.map(node => {
          const newId = newNodeId()
          idMap.set(node.id, newId)
          return { ...node, id: newId, x: node.x + 20, y: node.y + 20, createdAt: Date.now() }
        })
        draft.nodes = {
          ...draft.nodes,
          [projectId]: [
            ...existing,
            ...pasted.map(node => ({
              ...node,
              sourceIds: node.sourceIds.map(sourceId => idMap.get(sourceId) ?? sourceId),
              ...(node.parentId !== undefined ? { parentId: idMap.get(node.parentId) ?? node.parentId } : {}),
            })),
          ],
        }
        draft.selectedNodeIds = pasted.map(node => node.id)
        draft.selectedNodeId = pasted.length === 1 ? pasted[0]!.id : null
      },
      reorderNode: (draft, projectId, id, direction) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const node = existing.find(candidate => candidate.id === id)
        if (node === undefined) return
        const sorted = [...existing].sort(compareNodes)
        const index = sorted.findIndex(candidate => candidate.id === id)
        if (index === -1) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const currentZ = node.zIndex ?? 0
        let targetZ = currentZ
        if (direction === 'front') {
          const maxZ = Math.max(0, ...existing.map(candidate => candidate.zIndex ?? 0))
          targetZ = maxZ + 1
        } else if (direction === 'back') {
          const minZ = Math.min(0, ...existing.map(candidate => candidate.zIndex ?? 0))
          targetZ = minZ - 1
        } else if (direction === 'forward') {
          const next = sorted[index + 1]
          if (next !== undefined) targetZ = (next.zIndex ?? 0) + 1
        } else if (direction === 'backward') {
          const previous = sorted[index - 1]
          if (previous !== undefined) targetZ = (previous.zIndex ?? 0) - 1
        }
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(candidate =>
            candidate.id === id ? { ...candidate, zIndex: targetZ } : candidate),
        }
      },
      toggleLock: (draft, projectId, id) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(node =>
            node.id === id ? { ...node, locked: !node.locked } : node),
        }
      },
      setVisibility: (draft, projectId, id, visible) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(node =>
            node.id === id ? { ...node, visible } : node),
        }
      },
      setOpacity: (draft, projectId, id, opacity) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const clamped = Math.min(1, Math.max(0, opacity))
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(node =>
            node.id === id ? { ...node, opacity: clamped } : node),
        }
      },
      renameNode: (draft, projectId, id, title) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const nextTitle = title.trim()
        if (nextTitle.length === 0) return
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(node =>
            node.id === id ? { ...node, title: nextTitle } : node),
        }
      },
      linkLayers: (draft, projectId, sourceIds, targetId) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined || sourceIds.length === 0) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(node => {
            if (node.id !== targetId) return node
            const merged = [...node.sourceIds]
            for (const sourceId of sourceIds) {
              if (sourceId !== targetId && !merged.includes(sourceId)) merged.push(sourceId)
            }
            return { ...node, sourceIds: merged }
          }),
        }
      },
      // R-P0-12：手动断开——与 linkLayers 对偶（同一份历史快照语义，可撤销）。
      unlinkNodes: (draft, projectId, sourceId, targetId) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const target = existing.find(node => node.id === targetId)
        if (target === undefined || !target.sourceIds.includes(sourceId)) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(node => (node.id === targetId
            ? { ...node, sourceIds: node.sourceIds.filter(entry => entry !== sourceId) }
            : node)),
        }
      },
      groupSelected: (draft, projectId) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined || draft.selectedNodeIds.length < 2) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const byId = new Map(existing.map(node => [node.id, node]))
        const members = draft.selectedNodeIds
          .map(id => byId.get(id))
          .filter((node): node is StudioCanvasNode => node !== undefined)
        const box = groupBoxOf(members)
        if (box === null) return
        const group: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'group',
          title: studioUiT()('kindGroup'),
          ...box,
          createdAt: Date.now(),
          origin: 'manual',
          sourceIds: [],
          zIndex: Math.min(...members.map(node => node.zIndex ?? 0)) - 1,
        }
        const memberIds = new Set(members.map(node => node.id))
        draft.nodes = {
          ...draft.nodes,
          [projectId]: [
            ...existing.map(node =>
              memberIds.has(node.id) ? { ...node, parentId: group.id } : node),
            group,
          ],
        }
        draft.selectedNodeIds = [group.id]
        draft.selectedNodeId = group.id
      },
      ungroup: (draft, projectId, groupId) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing
            .filter(node => node.id !== groupId)
            .map(node => {
              if (node.parentId !== groupId) return node
              const { parentId: _staleParent, ...rest } = node
              return rest
            }),
        }
        draft.selectedNodeIds = draft.selectedNodeIds.filter(id => id !== groupId)
        if (draft.selectedNodeId === groupId) draft.selectedNodeId = null
      },
      /**
       * CV-177：「整理托盘」——把组成员按阅读顺序重排成网格，并把托盘重新贴合。
       * 只有一条规则来自 canvas-view 的 tidyGroupLayout，这里只负责写盘：
       * 成员落新位置、托盘落新盒子，其余节点原样。走 snapshotHistory，可撤销。
       */
      tidyGroup: (draft, projectId, groupId) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const group = existing.find(node => node.id === groupId && node.kind === 'group')
        if (group === undefined) return
        const allMembers = existing.filter(node => node.parentId === groupId)
        if (allMembers.length === 0) return
        // CV-511（b-1 拍板）：作废成员**不参与排布、也不占框宽**。
        //
        // 为什么：作废成员（retired / superseded）默认**不渲染**（画布按
        // `isDeprecatedNode` 过滤），却仍然挂在托盘上占着宽度 —— 于是分镜托盘出现
        // 大片空面板（用户真机截图：分镜 1 托盘 1344px 宽，存活成员只占 432px）。
        // 「整理托盘」此前取的是**全部**成员，所以点多少次都收不回来。
        //
        // 作废成员的去处：**原地不动**（不排、不进框宽）。默认态根本看不见；用户
        // 真要翻历史时「各版本摊开」比「叠在一起」更好读。边界：全部成员都作废 ⇒
        // 直接不动这个托盘（框既不塌成空框，也不消失）。
        const members = allMembers.filter(node => !isDeprecatedNode(node) && !isAgentReviewNode(node) && !isShotCoverNode(node))
        if (members.length === 0) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        // A-10：分镜素材组按角色分列整理（视频单列 X 对齐），其余托盘维持网格。
        const layout = tidyGroupLayout(group, members,
          isShotMaterialGroup(group, existing) ? { mode: 'shot' } : undefined)
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(node => {
            const position = layout.positions.get(node.id)
            if (position !== undefined) return { ...node, x: position.x, y: position.y }
            if (node.id === groupId && layout.box !== null) return { ...node, ...layout.box }
            return node
          }),
        }
      },
      autoArrange: (draft, projectId, visibleIds, recordHistory = true, options) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined || existing.length === 0) return
        // 自动触发（放手跑模式）不记撤销栈 —— 见接口注释。
        if (recordHistory) {
          const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
          draft.history = history.history
          draft.historyIndex = history.historyIndex
        }
        const visibleSet = visibleIds !== undefined ? new Set(visibleIds) : undefined
        // CV-244：layoutOverVisible —— 排布只对可见子集计算（隐藏节点不占槽位、
        // 不撑行高、不参与钉扎加高）。此前「全量算坐标、只对可见应用」，retired
        // 节点的槽位照常被预留，隐藏后的布局满是空洞（BUG-004）。
        const layoutInput = options?.layoutOverVisible === true && visibleSet !== undefined
          ? existing.filter(node => visibleSet.has(node.id))
          : existing
        const stagePositions = computeArrangeLayout(layoutInput)
        // Apply stage-based positions first, then tidy each group's children.
        let result = existing.map(node => {
          if (visibleSet !== undefined && !visibleSet.has(node.id)) return node
          const pos = stagePositions.get(node.id)
          return pos === undefined ? node : { ...node, x: pos.x, y: pos.y }
        })
        for (const node of result) {
          if (node.kind !== 'group') continue
          // CV-244：成员表同样只取可见成员——组框不跟着隐藏成员的旧坐标跑。
          const members = result.filter(n => n.parentId === node.id
            && !isAgentReviewNode(n)
            && !isShotCoverNode(n)
            && (visibleSet === undefined || visibleSet.has(n.id)))
          if (members.length === 0) continue
          // A-10：同「整理托盘」——分镜素材组走角色分列，其余网格。
          const layout = tidyGroupLayout(node, members,
            isShotMaterialGroup(node, existing) ? { mode: 'shot' } : undefined)
          result = result.map(n => {
            if (visibleSet !== undefined && !visibleSet.has(n.id)) return n
            const memberPos = layout.positions.get(n.id)
            if (memberPos !== undefined) return { ...n, x: memberPos.x, y: memberPos.y }
            if (n.id === node.id && layout.box !== null) return { ...n, ...layout.box }
            return n
          })
        }
        draft.nodes = { ...draft.nodes, [projectId]: result }
      },
      setPendingNode: (draft, projectId, node) => {
        const existing = draft.nodes[projectId] ?? []
        if (existing.some(candidate => candidate.runId === node.runId && candidate.isLoading)) return
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
      },
      addNode: (draft, projectId, kind, at, sourceIds) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const size = NODE_SIZE[kind]
        const t = studioUiT()
        const defaults: Partial<StudioCanvasNode> = kind === 'sticky'
          ? { text: t('newStickyTitle') }
          : kind === 'text'
            ? { text: t('newTextTitle') }
            : { text: t('newPromptTitle') }
        // CV-016：右键空白处新建时落在光标处（左上角对齐光标）；工具栏新建走
        // 共享落点入口（CV-184 起不再本地算格子）。
        const position = at ?? deriveNodePlacement(existing, [], size.width, size.height)
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind,
          title: nodeTitleOf(kind),
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          origin: 'manual',
          // R-P0-12：拖线建点——新节点自动连到拖线起点（去重、不含自身）。
          sourceIds: [...new Set(sourceIds ?? [])],
          ...defaults,
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
        draft.selectedNodeIds = [node.id]
        draft.selectedNodeId = node.id
      },
      addBriefNode: (draft, projectId, text) => {
        const existing = draft.nodes[projectId]
        // 项目画布尚未载入时不落（调用方会在载入后重试，避免被磁盘真相冲掉）。
        if (existing === undefined) return
        // 方案 A 幂等：每项目至多一个创意节点 —— 会话历史重放反复触发也是空操作。
        if (existing.some((node) => node.toolName === BRIEF_NODE_TOOL)) return
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'text',
          title: studioUiT()('newIdeaTitle'),
          text,
          // 创意是叙事锚点：固定落在画布原点区域（后续生成的节点在其右侧流动）。
          x: PLACEMENT_GRID.origin,
          y: PLACEMENT_GRID.origin,
          width: 360,
          height: 200,
          createdAt: Date.now(),
          toolName: BRIEF_NODE_TOOL,
          origin: 'manual',
          sourceIds: [],
          operationType: 'import',
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
      },
      // select = false：宿主旁路导入（聊天发消息带图，divertAttachments）不抢
      // 画布选中 —— 用户拍板（2026-09-13）：发消息是后台静默动作，副作用不得
      // 改写画布交互状态（选中跳变 + 聚光蒙蓝随选区变化，被读成「灵异状态」）。
      // 用户主动上传（工具条按钮）仍默认选中。
      addImportNode: (draft, projectId, url, title, filename, referenceRole = 'image', isReference = true, display?: { width: number; height: number; mediaWidth?: number; mediaHeight?: number }, contentHash?: string, select = true) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        // CV-029 → CV-284：自然像素（100% 视图 1:1，唯一规则见 canvas-aspect.ts）；
        // 未探测到尺寸时回退默认节点框（媒体加载后会被框比例自动校正兜底）。
        // C10：默认值来自 DEFAULT_NODE_SIZE（= 画面 260×180 + 镜头条 chrome），
        // 不再在注释里写死 260×180 —— 注释写着旧数字比代码更难发现。
        // CV-013：探测到的真实分辨率入 mediaWidth/mediaHeight（详情面板展示）。
        const size = display ?? NODE_SIZE.image
        // CV-184：上传/旁路导入是**成批**发生的（一次拖 N 张），落点必须走
        // 唯一入口才能不叠 —— 而且尺寸用探测到的真实框，不是默认 260×180。
        const position = deriveNodePlacement(existing, [], size.width, size.height)
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'image',
          title: fallbackTitleOf(title, 'localAssetDefaultTitle'),
          url,
          ...(typeof filename === 'string' && filename.length > 0 ? { filename } : {}),
          ...(isReference ? { isReference: true } : {}),
          ...(isReference && referenceRole !== undefined ? { referenceRole } : {}),
          ...(display?.mediaWidth !== undefined ? { mediaWidth: display.mediaWidth } : {}),
          ...(display?.mediaHeight !== undefined ? { mediaHeight: display.mediaHeight } : {}),
          ...(contentHash !== undefined && contentHash.length > 0 ? { contentHash } : {}),
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          origin: 'manual',
          sourceIds: [],
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
        if (select) {
          draft.selectedNodeIds = [node.id]
          draft.selectedNodeId = node.id
        }
      },
      /**
       * CV-550：音频裁剪卡「重新裁剪」落新卡。位置走同一个 `deriveNodePlacement`
       * （以源音频节点为锚），尺寸用 NODE_SIZE.audio。`toolName: 'cut_audio'`
       * 是卡片判裁剪形态的判据（见 audio-card-mode 的 audioCardModeOf）。
       */
      addAudioCutNode: (draft, projectId, asset) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const size = NODE_SIZE.audio
        const position = deriveNodePlacement(existing, [asset.sourceNodeId], size.width, size.height)
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'audio',
          title: asset.title,
          url: asset.url,
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          duration: asset.duration,
          toolName: 'cut_audio',
          origin: 'manual',
          sourceIds: [asset.sourceNodeId],
          operationType: 'import',
          generationPrompt: JSON.stringify({ start: asset.start, end: asset.end }),
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
        draft.selectedNodeIds = [node.id]
        draft.selectedNodeId = node.id
      },
      /**
       * 2026-12-24：视频裁剪卡「重新裁剪」落新卡。位置走同一个 `deriveNodePlacement`
       * （以源视频节点为锚），尺寸优先按实测分辨率换算（同 Host 成片落卡口径）。
       * `toolName: 'cut_video'` 是卡片判裁剪形态的判据（见 video-card-mode）。
       */
      addVideoCutNode: (draft, projectId, asset) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const size = asset.mediaWidth !== undefined && asset.mediaHeight !== undefined
          && asset.mediaWidth > 0 && asset.mediaHeight > 0
          ? frameSizeOf({ width: asset.mediaWidth, height: asset.mediaHeight })
          : NODE_SIZE.video
        const position = deriveNodePlacement(existing, [asset.sourceNodeId], size.width, size.height)
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'video',
          title: asset.title,
          url: asset.url,
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          duration: asset.duration,
          ...(asset.mediaWidth !== undefined ? { mediaWidth: asset.mediaWidth } : {}),
          ...(asset.mediaHeight !== undefined ? { mediaHeight: asset.mediaHeight } : {}),
          toolName: 'cut_video',
          origin: 'manual',
          sourceIds: [asset.sourceNodeId],
          operationType: 'import',
          generationPrompt: JSON.stringify({ source: asset.sourceNodeId, start: asset.start, end: asset.end }),
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
        draft.selectedNodeIds = [node.id]
        draft.selectedNodeId = node.id
      },
      /**
       * 2026-09-22：上传的本地音频落卡。位置走同一个 `deriveNodePlacement`（唯一落点
       * 入口，不会与已有节点叠在一起），尺寸用 NODE_SIZE.audio（音频节点是窄条）。
       * `origin: 'manual'` 正是布局判它进**创意栏**的判据（见 canvas-view 的音频分支）。
       */
      addAudioNode: (draft, projectId, url, title, filename, at) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const size = NODE_SIZE.audio
        // A-9：拖入落点优先（卡片中心对松手点），无坐标回落网格。
        const position = at !== undefined
          ? { x: at.x - size.width / 2, y: at.y - size.height / 2 }
          : deriveNodePlacement(existing, [], size.width, size.height)
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'audio',
          title: fallbackTitleOf(title, 'localAudioDefaultTitle'),
          url,
          ...(typeof filename === 'string' && filename.length > 0 ? { filename } : {}),
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          origin: 'manual',
          sourceIds: [],
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
        draft.selectedNodeIds = [node.id]
        draft.selectedNodeId = node.id
      },
      /**
       * CV-241 D2：上传文字文件落卡。位置走同一个 `deriveNodePlacement`（唯一落点
       * 入口）；尺寸用 NODE_SIZE.text。`operationType: 'import'` 让阶段表把它归
       * 「导入」product（与 brief 同值靠**不设 toolName** 区分）。
       */
      addTextAssetNode: (draft, projectId, url, body, title, at) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const size = NODE_SIZE.text
        // A-9：拖入落点优先（卡片中心对松手点），无坐标回落网格。
        const position = at !== undefined
          ? { x: at.x - size.width / 2, y: at.y - size.height / 2 }
          : deriveNodePlacement(existing, [], size.width, size.height)
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'text',
          title: fallbackTitleOf(title, 'localTextDefaultTitle'),
          url,
          ...(body.length > 0 ? { text: body } : {}),
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          origin: 'manual',
          sourceIds: [],
          operationType: 'import',
          // filename 惰性留空：Drama 句柄由消费侧 resolveRefFilenames 兜底。
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
        draft.selectedNodeIds = [node.id]
        draft.selectedNodeId = node.id
      },
      addVideoNode: (draft, projectId, asset, at) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const size = NODE_SIZE.video
        // A-9：拖入落点优先（卡片中心对松手点），无坐标回落网格。
        const position = at !== undefined
          ? { x: at.x - size.width / 2, y: at.y - size.height / 2 }
          : deriveNodePlacement(existing, [], size.width, size.height)
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'video',
          title: fallbackTitleOf(asset.title, 'defaultReferenceVideoTitle'),
          url: asset.url,
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          // toolName 固定 upload_video ⇒ 布局的 switch 直接把它归**创意栏**；
          // origin: 'manual' 是「按来源分栏」规则的另一半（与图片/音频一致）。
          toolName: 'upload_video',
          origin: 'manual',
          sourceIds: [],
          operationType: 'import',
          // filename 为空串 = 后端上传失败：**不落这个字段**，免得留下空句柄
          // （被 @ref 引用时由 host-tools 的「有 url 无 filename ⇒ 现场提升」补）。
          ...(typeof asset.filename === 'string' && asset.filename.length > 0 ? { filename: asset.filename } : {}),
          ...(typeof asset.duration === 'number' && asset.duration > 0 ? { duration: asset.duration } : {}),
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
        draft.selectedNodeIds = [node.id]
        draft.selectedNodeId = node.id
      },
      /**
       * 上传网页作品落卡（kind='web'）。位置同其它上传走 deriveNodePlacement；
       * `operationType: 'import'` 与文本素材同口径（阶段表里都是「导入」产物）。
       */
      addWebNode: (draft, projectId, asset, at) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const size = NODE_SIZE.web
        // A-9：拖入 / 右键落点优先（卡片中心对松手点），无坐标回落网格。
        const position = at !== undefined
          ? { x: at.x - size.width / 2, y: at.y - size.height / 2 }
          : deriveNodePlacement(existing, [], size.width, size.height)
        const node: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'web',
          title: fallbackTitleOf(asset.title, 'localWebDefaultTitle'),
          url: asset.url,
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          origin: 'manual',
          sourceIds: [],
          operationType: 'import',
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
        draft.selectedNodeIds = [node.id]
        draft.selectedNodeId = node.id
      },
      // —— 上传的可见反馈（内存态；四条各管一件事，见 interface 上的说明）。
      beginMediaUpload: (draft, projectId, item) => {
        draft.mediaUploads = {
          ...draft.mediaUploads,
          [projectId]: [...(draft.mediaUploads[projectId] ?? []), item],
        }
      },
      settleMediaUpload: (draft, projectId, id, result) => {
        draft.mediaUploads = patchMediaUpload(draft.mediaUploads, projectId, id, (item) => ({
          ...item,
          status: 'ready',
          url: result.url,
          ...(result.duration !== undefined && result.duration > 0 ? { duration: result.duration } : {}),
        }))
      },
      failMediaUpload: (draft, projectId, id, message) => {
        draft.mediaUploads = patchMediaUpload(draft.mediaUploads, projectId, id, (item) => ({
          ...item,
          status: 'failed',
          message,
        }))
      },
      dismissMediaUpload: (draft, projectId, id) => {
        // 只摘掉卡片（可 revoke 的本地 URL 由组件在卸载时处理）。
        draft.mediaUploads = {
          ...draft.mediaUploads,
          [projectId]: (draft.mediaUploads[projectId] ?? []).filter((item) => item.id !== id),
        }
      },
      addVideoStyleNodes: (draft, projectId, payload) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const size = NODE_SIZE.image
        const stickySize = NODE_SIZE.sticky
        const createdAt = Date.now()
        // 每个抽帧一张参考图节点（role=style，带 Drama filename，可直接被生成工具引用）。
        // CV-184：整批一次性算好落点（placeSequence 把「本批已排好的」算进占用表），
        // 否则 20 帧抽帧会全部落在同一个格子里。
        const frameSizes = payload.frames.map(() => ({ width: size.width, height: size.height }))
        const framePositions = placeSequence(existing, frameSizes)
        const frameNodes: StudioCanvasNode[] = payload.frames.map((frame, i) => {
          const position = framePositions[i]!
          return {
            id: newNodeId(),
            kind: 'image',
            title: studioUiT()('frameTitle', { index: String(i + 1).padStart(2, '0'), time: frame.time.toFixed(1) }),
            url: frame.url,
            filename: frame.filename,
            isReference: true,
            referenceRole: 'style',
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
            createdAt,
            toolName: 'upload_video',
            origin: 'manual',
            // 血缘指向**源视频节点**（拆分时由调用方提供）：画布上「视频 → 帧图 → 便签」
            // 的推导关系才连得起来，血缘聚光与补全也才认得出这组帧的出处。
            sourceIds: payload.sourceVideoId !== undefined ? [payload.sourceVideoId] : [],
            operationType: 'import',
            generationPrompt: JSON.stringify({ video: payload.name, time: frame.time }),
          }
        })
        // 风格归纳便签：血缘指向全部帧（画布上可见推导关系），落点由同一入口算
        // （帧节点也算进占用表），不再是「帧网格的下一格」这种自己推的算法。
        const stickyBox = { width: stickySize.width + 140, height: stickySize.height + 120 }
        const stickyPosition = deriveNodePlacement(
          [...existing, ...frameNodes],
          [],
          stickyBox.width,
          stickyBox.height,
        )
        const stickyNode: StudioCanvasNode = {
          id: newNodeId(),
          kind: 'sticky',
          title: studioUiT()('styleSummaryTitle', {
          name: payload.name.length > 0 ? payload.name : studioUiT()('defaultReferenceVideoTitle'),
        }),
          text: payload.summary,
          x: stickyPosition.x,
          y: stickyPosition.y,
          width: stickyBox.width,
          height: stickyBox.height,
          createdAt,
          toolName: 'upload_video',
          origin: 'manual',
          sourceIds: frameNodes.map(node => node.id),
          operationType: 'import',
          generationPrompt: JSON.stringify({
            video: payload.name,
            duration: payload.duration,
            videoUrl: payload.videoUrl,
            frames: payload.frames.map(frame => frame.time),
          }),
        }
        draft.nodes = {
          ...draft.nodes,
          [projectId]: [...existing, ...frameNodes, stickyNode],
        }
        draft.selectedNodeIds = [stickyNode.id]
        draft.selectedNodeId = stickyNode.id
      },
      addComposedVideo: (draft, projectId, asset) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const history = snapshotHistory(draft.history, draft.historyIndex, projectId, existing)
        draft.history = history.history
        draft.historyIndex = history.historyIndex
        const size = NODE_SIZE.video
        // CV-184：客户端侧的成片兜底落点 —— 与 Host 侧 appendComposedVideoNode
        // 现在共用同一个入口（此前两处各写一份网格，成片必叠）。
        const position = deriveNodePlacement(existing, asset.sourceIds, size.width, size.height)
        const node: StudioCanvasNode = {
          id: asset.id ?? newNodeId(),
          kind: 'video',
          title: asset.title,
          url: asset.url,
          ...(typeof asset.duration === 'number' ? { duration: asset.duration } : {}),
          ...(typeof asset.mediaWidth === 'number' ? { mediaWidth: asset.mediaWidth } : {}),
          ...(typeof asset.mediaHeight === 'number' ? { mediaHeight: asset.mediaHeight } : {}),
          ...(typeof asset.script === 'string' ? { script: asset.script } : {}),
          ...(asset.audioComposition !== undefined ? { audioComposition: asset.audioComposition } : {}),
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          toolName: 'compose',
          origin: 'manual',
          sourceIds: asset.sourceIds,
          operationType: 'video-composite',
        }
        draft.nodes = { ...draft.nodes, [projectId]: [...existing, node] }
        draft.selectedNodeIds = [node.id]
        draft.selectedNodeId = node.id
      },
      removePendingByRunId: (draft, projectId, runId) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const pending = existing.find(node => node.runId === runId && node.isLoading)
        if (pending === undefined) return
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.filter(node => node.id !== pending.id),
        }
      },
      markPendingError: (draft, projectId, runId, error, code) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        draft.nodes = {
          ...draft.nodes,
          [projectId]: existing.map(node => {
            if (!(node.runId === runId && node.isLoading)) return node
            // CV-290：结算即剔掉 loadingSince（计时器瞬态字段；exactOptional
            // 下不能写 undefined，用解构删键而不是赋 undefined）。
            const { loadingSince: _dropped, ...rest } = node
            void _dropped
            // CV-505 P0-1：错误码与文案同时落到节点上（瞬态，载入时剥除）。
            // 无码时不写该键，保持「未登记 ⇒ undefined ⇒ 启发式兜底」的契约。
            return code === undefined
              ? { ...rest, isLoading: false, error }
              : { ...rest, isLoading: false, error, errorCode: code }
          }),
        }
      },
      clearFailedPlaceholders: (draft, projectId) => {
        const existing = draft.nodes[projectId]
        if (existing === undefined) return
        const result = removeFailedPlaceholders(existing)
        if (!result.changed) return
        draft.nodes = { ...draft.nodes, [projectId]: result.nodes }
        const removed = new Set(result.removedIds)
        draft.selectedNodeIds = draft.selectedNodeIds.filter(id => !removed.has(id))
        if (draft.selectedNodeId !== null && removed.has(draft.selectedNodeId)) {
          draft.selectedNodeId = draft.selectedNodeIds.length === 1 ? draft.selectedNodeIds[0]! : null
        }
      },
      clearProject: (draft, projectId) => {
        draft.nodes = { ...draft.nodes, [projectId]: [] }
        draft.activeSkills = { ...draft.activeSkills, [projectId]: [] }
        draft.hasConversation = { ...draft.hasConversation, [projectId]: false }
        draft.selectedNodeId = null
        draft.selectedNodeIds = []
      },
    },
  })
}