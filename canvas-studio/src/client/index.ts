import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ISessions, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
// 类型增强：Context 上获得 `workspaces`（IWorkspaces）。
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
// 类型增强：Context 上获得 `uiWorkspace`（会话/工作区导航，0.2.1 唯一入口）。
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
// 引入 conversation 插件的类型增强：Context 上获得 `conversation: IConversation`
// （含 send(text)），用于批准/驳回/确认关键帧后自动唤醒 agent（O1）。
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import './slots-contracts.js'
import type { StudioCanvasNode, StudioCanvasView } from '../contracts/canvas.js'
import { AUDIO_NODE_HEIGHT, AUDIO_NODE_WIDTH } from '../contracts/canvas.js'
import { WORKFLOW_DEFAULT } from '../contracts/project.js'
import type { StudioProject, StudioProjectPlan } from '../contracts/project.js'
// REQ-005 / CV-256：首页对话式创建的自动命名（纯函数，放 src/ 根 —— Host tsconfig
// 排除 client/，纯函数必须写在根目录才能被 tests/project-naming.test.mjs 直连）。
import { dedupeProjectName, summarizeName } from '../project-naming.js'
import type { StudioCanvasSaveOptions } from '../canvas-save-signal.js'
// REQ-005 v1.3（变体 A）：lobby 认领时把规格草稿组装成预置规格（与规格行同一份实现）。
// REQ-028：首页规格草稿的组装与映射真值（纯模块，tests/lobby-spec.test.mjs 直连）。
import { buildLobbyPlan } from '../lobby-spec.js'
import { DEFAULT_RESOLUTION_ID, DEFAULT_VIDEO_RESOLUTION_ID, normalizeResolutionId, type ResolutionId } from '../resolution-tiers.js'
import type { LibAnchorRef, LibraryAsset, LibraryCreateRequest, LibraryUpdateRequest } from '../contracts/asset-library.js'
import { createAssetCaptureDefinition } from '../asset-capture.js'
// CV-500/T-27：web_preview_open 的结果只开弹层，不落卡、不触发画布重载。
import { isRenderSettledTool } from '../render-settled-tools.js'
import { bumpStoryboardRev } from './storyboard-signal.js'
// CV-358：生成彻底结束后刷一次余额（扣费在服务端，Host 拿不到结算时刻）。
import { refreshCreditsAfterGeneration } from './credits-store.js'
import { invalidateSpendCache } from './spend-store.js'
import { AUTH_REQUIRED_CODE, StudioApiError, isAuthRequiredError, answerStudioQuestion, createLibraryAsset, createStudioGroup, createStudioProject, createStudioProjectClaimDir, deleteLibraryAsset, deleteStudioGroup, deleteStudioProject, ensureStudioDraftDir, fetchStudioGenerateQueue, getStudioAssetHistory, gcStudioAssets, getStudioWorkflow, listLibraryAssets, listStudioGroups, listStudioProjects, loadActiveSkills, loadStudioCanvas, moveStudioProjectToGroup, postStudioWorkflowAction, promoteStudioImage, renameStudioGroup, renameStudioProject, retryStudioNode, rewriteStudioVideoPrompt, saveActiveSkills, saveStudioCanvas, saveTestReport, updateLibraryAsset, uploadLibraryMedia, uploadLocalStudioImageDeferred, uploadStudioMedia, uploadStudioVideo, uploadWebsite, addLibraryAnchor, landStoryboard as requestStoryboardLand, fetchStoryboardVersions as requestStoryboardVersions, archiveStoryboardVersion as requestArchiveStoryboardVersion, restoreStoryboardVersion as requestRestoreStoryboardVersion, renameStoryboardVersion as requestRenameStoryboardVersion, fetchStoryboardDiff as requestStoryboardDiff } from './api.js'
import { createBriefCaptureDefinition } from './brief-capture.js'
import { cancelStudioRenderJob, fetchPendingStudioRenderJob, fetchStudioRenderJobViews, registerStoryboardUserRefs, reportStudioRenderProgress, type PendingStudioRenderJob } from './api.js'
// 2026-10-23：渲染轮询的拍内决策表（纯函数，tests/render-poll-gate.test.mjs 钉住）。
import { decideRenderPollStep } from '../render-poll-gate.js'
// F3：轮末工具失败归因（纯函数；客户端只负责收集事件与展示）。
import { summarizeTurnFailures, type TurnToolEvent } from '../turn-failure-summary.js'
// 2026-12-24：会话运行态按 sessionId 记账（并发会话的后台结束也要触发项目列表刷新）。
import { createSessionRunTracker } from '../session-run-tracker.js'
import { recordStatusRefresh, settleStatusRefresh, type PendingStatusRefresh } from '../project-status-refresh.js'
import { clearRenderProgress, setRenderProgress } from './render-progress.js'
// REQ-041：渲染结算后刷新分镜卡的段清单（段产物属于渲染态，不进项目文档）。
import { notifySegmentMediaRefresh } from '../segment-media-signal.js'
import { installBrandStyles } from './brand-inject.js'
// P0 国际化：把 canvas-studio 业务文案注册进 upstream LocaleRuntime（zh/en）。
import { installStudioLocale } from './studio-locale.js'
// REQ-021：回合空闲判据等编排等待原语（与自动测试场景执行器共用的唯一实现；
// BUG-014 起落 src/ 根供单测直连，见 test-driver.ts 头注）。
import { createTestDriver, EFFECT_TEST_CASE_TIMEOUT_MS, EFFECT_TEST_START_TIMEOUT_MS } from '../test-driver.js'
// 批次 E（2026-12-22）：测试编排专用「模拟用户」驱动（替代已移除的 auto 模式）。
// 只被 runEffectTests / runAutoTestScenario / runExperiment6 调用，不进生产路径。
import { awaitTurnWithAutopilot, finishTurnGates, type AutoPilotRuntime } from '../test-autopilot-driver.js'
// REQ-021：场景定义 / 检查点断言库 / 报告构造（纯函数模块，src/ 根，单测直连）。
import { AUTO_TEST_CHECKPOINTS, runAutoTestCheckpoints } from '../auto-test-checkpoints.js'
import { scenarioCheckpointErrors, type AutoTestScenario } from '../auto-test-scenarios.js'
import { buildAutoTestReport, type AutoTestCheckpointLine } from '../auto-test-report.js'
import { HeroBrandMark } from './brand/HeroBrandMark.js'
import { StudioLayoutController } from './layout-controller.js'
// 0.2.1：当前会话 / 最近会话的唯一取数口径（选择状态在 0.2.1 已无公开 API）。
import { currentSession as currentSessionOf, currentSessionId as currentSessionIdOf, recentSession as recentSessionOf } from './current-session.js'
import { isClaimableCwd, routeStudioSend } from '../lobby-route.js'
import { detachCallerSignal } from '../send-signal.js'
import { frameSizeOf } from '../canvas-aspect.js'
import { isReplayable, withPromptField } from '../node-params.js'
// REQ-043（CV-521）：英文过期判据与「已同步」回写（与 Host 共用同一份指纹）。
import { isBriefDriven, isBriefStale, markBriefSynced } from '../native-brief.js'
// CV-220：生成队列快照 → 客户端投影（与 Host 侧同一份纯函数）。
import { generationQueueStateOf } from '../queue-view.js'
// CV-184：落点唯一口径（占位节点与 Host 产物同源）。
import { deriveNodePlacement, resolvePendingSourceIds } from '../canvas-placement.js'
import { formatRefToken, uniqueTitle } from '../reference-token.js'
import { buildAssetHandles } from '../reference-handle.js'
import type { AssetHandle } from '../reference-handle.js'
import { insertAssetChip, insertAssetChipWithText, insertSkillChip, registerCanvasAssetSourceWhenReady, registerCanvasSkillSourceWhenReady, registerLibAssetSourceWhenReady, insertLibChip } from './reference-source.js'
// CV-532：入参是技能条目本身（用户导入的技能不在内置目录里，不能按名反查）。
import type { SkillRefEntry } from '../skill-chip.js'
import { VISIBLE_CATALOG } from '../skill-catalog.js'
import { runExperiment6 as runExperiment6Impl, type ExperimentDeps } from './experiment-runner.js'
import { bytesToBase64 } from '../encoding.js'
import { BRIEF_NODE_TOOL, activeSkillsOf, createProjectStore, isTransientNode, viewOf } from './project-store.js'
import { sameCanvasNodes } from '../canvas-node-diff.js'
import { installStudioStyles } from './styles.js'
import { StudioFrame } from './StudioFrame.js'
import { ProjectContextBar } from './ProjectContextBar.js'
import { MediaUploadBar } from './MediaUploadBar.js'
import { LobbySpecChips } from './LobbySpecRow.js'
import { LobbyStashBar } from './LobbyStashBar.js'
// REQ-008：对话流工具行三档接管（keyed 槽 tool.call.toolview，priority -1）。
import { ToolCallRow } from './ToolCallRow.js'
import { TOOLVIEW_KEYS } from '../tool-presentation.js'
// CV-261：首页暂存的文件侧（File 登记表 + 取出/回收）。展示事实在 store 的
// `lobbyStash`，文件本体在模块级表里 —— 见该文件头。
import { dismissLobbyStashItem, LOBBY_LAND_STASH_EVENT, releaseLobbyStash, classifyLobbyFiles, stashLobbyFiles, takeLobbyStashFiles } from './lobby-stash.js'
import { classifyFile, isWebFile, type MediaKind } from '../media-extension.js'
import type { LobbySpecDraft } from '../lobby-spec.js'
import type { CanvasStudioConfig } from '../host-config.js'
import type { CanvasStudioCredentials, CanvasStudioModelApi } from './contracts.js'
import { registerQuestionChatNode } from './question-capture.js'
// P2 401 自愈链：登录态读取 / 静默续期 / 弹登录窗桥（实现见 auth-store.ts）。
import { handleAuthRequiredError, requireSignIn } from './auth/auth-store.js'
import { CanvasStudioError, asCanvasError, getErrorSpec, isDevMode, resolveDevModeFromProcess, routeError, setDevMode, throwError } from '../error-system.js'
import { nodeFailureEvent, type RetryOutcome } from '../failure-event.js'
// CV-505 P0-1：重试旁路也要带错误码（此前只写 cause.message，码被丢掉 ⇒ 画布无法分级）。
import { studioErrorCodeOf } from '../error-kind.js'
import '../errors/catalog.js'

/**
 * 座位一（顶层）：**只够提供 `layout` 服务**的最小依赖。
 *
 * 0.2.1 把 `layout` 变成了 ui-workspace 的硬依赖：`dsh-client-ui-workspace@0.2.1`
 * 的 inject 是 `[slots, sessions, workspaces, locale, remote, remote.directoryPicker,
 * layout, shortcuts, remoteAccess]`（0.1.1 是 `[slots, sessions, workspaces, locale,
 * connection]`，**没有** `layout`）；`dsh-client-ui-conversation@0.2.1` 又要求
 * `uiWorkspace`。而桌面的 `ui-layout` 行被 cordis.patch.yml 关掉，`layout` 只能由
 * 本包用 `ctx.reflect.provide('layout', …)` 提供。
 *
 * 所以：只要把 `uiWorkspace` / `uiConversation` 写进**顶层** inject，依赖图就成环
 *
 *     canvas-studio → uiWorkspace → layout → canvas-studio（apply 里才 provide）
 *
 * Cordis 的 fiber 仅在 inject 全部就绪时才执行 apply（cordis/lib/index.js 的
 * `_refresh`：任一依赖缺位即 epoch=INACTIVE，见 `_checkImpl`）。环上的两个 fiber
 * 互等，谁都进不了 ACTIVE(2) ⇒ `root` 槽永不注册 ⇒ 桌面只剩 framed shell 底座 +
 * 恢复模式按钮（2026-10-21 实测）。因此顶层只声明 `slots`，主插件改由
 * `ctx.inject()` 起子 fiber（座位二，见 `STUDIO_CLIENT_INJECT`）—— 子 fiber 的
 * inject 只在父 apply 执行后才开始等待，此时 `layout` 已经提供。
 *
 * 同一坑的老版本（0.1.x，2026-08-31 实测）：`conversation` 服务经 ui-conversation
 * → layout 也成环，故它一直不在 inject 里（官方 ui-commands / ui-model-selection
 * 同样在调用处惰性取）。
 */
export const inject = ['slots']

/**
 * 座位二：StudioFrame 主插件要求的全部服务（原顶层清单，语义不变）。
 *
 * 注意：`tools` 是 Host 专属服务，客户端没有该服务。媒体生成工具已在 Host
 * 侧（`src/host-tools.ts`）注册，客户端只负责 UI、项目/工作区绑定，以及
 * 通过 `conversationEvents` 捕获工具产物到画布 store（P4），并把画布节点
 * 持久化到 Host（P4+ 重启恢复）。`sessions` 用于打断当前会话的生成回合。
 *
 * 设置弹窗经 StudioFrame 复用本 ctx，所以这里必须列出设置面实际用到的服务 ——
 * DSH Cordis 为隔离 inject：未声明的服务在 ctx 上不可访问，否则取 settingsScope /
 * connection 会抛 "service not found"。`conversation` 仍**不能**加进来（见上）。
 */
export const STUDIO_CLIENT_INJECT = [
  'slots', 'workspaces', 'uiWorkspace', 'uiConversation', 'sessions', 'connection', 'configForms', 'theme', 'locale',
  // 0.2.1 wire 面：模型设置 / 凭据走 `remote.<namespace>` 命名空间服务（与官方
  // ui-settings-models 的 inject 同款）。等三个命名空间座位就绪后再装配，保证
  // getModelApi 取到的对象方法齐全（只等 `remote` 根服务会在 mount 完成前拿到空面）。
  'remote.llm', 'remote.settings', 'remote.credentials',
]

/** Dev-only seed sample media so the canvas is verifiable without a backend. */
const SEED_IMAGE = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="180">'
  + '<rect width="100%" height="100%" fill="#4285f4"/>'
  + '<text x="50%" y="50%" fill="white" font-size="18" text-anchor="middle" dominant-baseline="middle">种子示例图</text>'
  + '</svg>',
)}`
const SEED_VIDEO = 'https://example.invalid/canvas-studio-seed/sample.mp4'

/** Pending-node placeholder box size per kind. */
const NODE_SIZE_PENDING: Readonly<Record<'image' | 'video' | 'audio', { width: number; height: number }>> = {
  image: { width: 260, height: 180 },
  video: { width: 260, height: 180 },
  // CV-130：音频占位与落盘尺寸同源（契约常量），否则生成中/生成后卡片会跳高。
  audio: { width: AUDIO_NODE_WIDTH, height: AUDIO_NODE_HEIGHT },
}

/**
 * Build dev-seed nodes for a project: an image, a video derived from it
 * (bloodline edge), and a sticky note — enough to exercise every node kind,
 * the edge renderer, and the timeline without a live Drama Backend.
 */
function seedNodes(): StudioCanvasNode[] {
  const now = Date.now()
  return [
    {
      id: 'seed-image',
      kind: 'image',
      url: SEED_IMAGE,
      title: '示例图',
      x: 40,
      y: 40,
      width: 260,
      height: 180,
      createdAt: now,
      origin: 'manual',
      sourceIds: [],
    },
    {
      id: 'seed-video',
      kind: 'video',
      url: SEED_VIDEO,
      title: '示例视频',
      x: 340,
      y: 40,
      width: 260,
      height: 180,
      createdAt: now + 1,
      origin: 'manual',
      sourceIds: ['seed-image'],
    },
    {
      id: 'seed-sticky',
      kind: 'sticky',
      text: '种子便签：演示文本 / 提示节点与画布交互',
      x: 40,
      y: 300,
      width: 220,
      height: 140,
      createdAt: now + 2,
      origin: 'manual',
      sourceIds: [],
    },
  ]
}

/**
 * 客户端插件入口 —— 只做两件「顺序敏感」的事，然后退场。
 *
 * 1. 座位一：先把 `layout` 服务提供出去。上游 0.2.1 的 ui-workspace 与
 *    ui-conversation 都等这个服务，而本文件顶层 inject 只有 `slots`，所以这段
 *    代码在 `slots` 就绪后就跑（不必等任何 ui 服务）。
 * 2. 座位二：把真正的 StudioFrame 主插件挂成子 fiber，由它自己等 ui 服务。
 *
 * 顺序不能换：先 provide 再起子 fiber，否则子 fiber 的 `uiWorkspace` 永远不会
 * 就绪（环，见文件顶部 `inject` 注释）。
 * @param ctx - active browser Cordis context.
 */
export function apply(ctx: ClientContext): void {
  // advanced 模式下桌面自己提供 layout + root（installDesktopLayout 要求独占
  // layout 所有权，见 dsh-plugin-desktop/src/client/layout-service.ts:16），
  // 本包必须整体退场 —— 判据要在 provide 之前，否则会与桌面抢同一个服务名。
  const params = new URLSearchParams(window.location.search)
  if (params.get('dsh-desktop-mode') === 'advanced') {
    ctx.logger.warn(
      'canvas-studio: advanced desktop mode keeps the desktop frame; switch the desktop profile to compatibility mode to use the studio layout',
    )
    return
  }
  // 主面板注册表查询：`main` 是 keyed 槽，entryKey 即 panelId。
  const layout = new StudioLayoutController(
    id => ctx.slots.entries('main').some(entry => entry.options.key === id),
  )
  ctx.effect(
    () => ctx.reflect.provide('layout', layout),
    'canvas-studio: layout service seat (before uiWorkspace)',
  )
  // 同一个实例也作为 StudioFrame 的注入面（contracts.ts 的 `layout: ILayout`）。
  let framed = false
  ctx.inject(STUDIO_CLIENT_INJECT, studioCtx => {
    framed = true
    studioClient(studioCtx, layout)
  })
  // 自检（2026-10-21）：座位二迟迟不激活时把「缺哪个服务」写进 console。
  // 0.2.x 的 inject 变更只会让 fiber 静默 pending（页面空白、无异常栈），
  // 没有这条日志就只能靠 CDP 反查 —— 一次终端回执即可定位。
  // `strict=false` 读的是「有没有提供方」，区分「压根没人提供」与「提供方自己还 pending」。
  ctx.effect(() => {
    const timer = setTimeout(() => {
      if (framed) return
      const absent = STUDIO_CLIENT_INJECT.filter(name => ctx.reflect.get(name, false) === undefined)
      ctx.logger.warn(
        'canvas-studio: studio frame still pending after 10s; not provided at all: '
        + `${absent.join(', ') || '(none — a provider is itself pending, check its own inject)'}`,
      )
    }, 10_000)
    return () => { clearTimeout(timer) }
  }, 'canvas-studio: pending seat self-check')
}

/**
 * Client plugin body: register the studio frame into the runtime's built-in root
 * slot, declaring the standard child seats so the upstream
 * sidebar/conversation/details plugins keep their registration paths.
 *
 * Project switching binds the conversation to the project's workspace: each
 * project owns one workspace registered at its disk directory, and opening a
 * project connects (reusing a blank session) and navigates to it. The canvas
 * nodes for that project are loaded (and, with `?cs-dev-seed=1`, seeded) here.
 * @param ctx - active browser Cordis context (子 fiber，inject = STUDIO_CLIENT_INJECT).
 * @param layout - 座位一已提供的 layout 实例（同一个对象，别在此再 new 一个）。
 */
function studioClient(ctx: ClientContext, layout: StudioLayoutController): void {
  ctx.logger.info('canvas-studio client v2 loaded')
  // P0 国际化：注册 studio.common 双语字典；ctx.effect 保证 fiber 释放时卸载，
  // 字典注册幂等（重复注册被 LocaleRuntime 拒绝，此处只装一次）。
  ctx.effect(() => installStudioLocale(ctx), 'canvas-studio: studio locale dictionaries')
  // 开发模式显式声明一次（设计文档 §8）：客户端与 Host 各设一次。默认关闭 ——
  // 渲染进程若没有 process（打包后），resolveDevModeFromProcess() 返回 false，
  // 于是错误文案不会带上 `[dev]` 内部细节。
  setDevMode(resolveDevModeFromProcess())
  const params = new URLSearchParams(window.location.search)
  const devSeed = params.get('cs-dev-seed') === '1'
  // 唯一的 store 实例：apply 世界（workspace 订阅、capture 回调、openProject）
  // 与 React 组件（经 inject hooks 舱的 useStudio）读写同一个实例。不能再把
  // store 座位交给框架 —— 框架会按 handle×scopeKey 再 create() 一个独立实例，
  // 两个实例互不可见，导致「选中了项目但画布永远空态」。
  const storeInstance = createProjectStore().create()
  /**
   * 把一次界面级失败写进 store —— **文案与结构化错误码一起**（CV-233）。
   *
   * 三类 cause，处理方式不同：
   * - `StudioApiError`（HTTP 层）：`message` 已过服务端 `routeError`，是脱敏后的可读
   *   文案（非展示类错误给的是中性中文兜底），`code` 带原始错误码 → 一起写进 store，
   *   三态卡按码判定处置级别而不是猜文案。
   * - `CanvasStudioError`（本地抛出、已登记）：用 `userMessage` + `code`。
   * - 其余未知异常：**不**把它的 message 当文案。这类 message 常是框架内部标识
   *   （`workspace-name-conflict`）或英文系统串（`Failed to fetch`），用户看不懂也
   *   无从下手；细节进日志，界面给本次动作的中文兜底文案，并**不带码** —— 没码时
   *   三态卡走启发式兜底，正好把 `Failed to fetch` 归到「服务不可达」。
   */
  const failWith = (cause: unknown, fallback: string): void => {
    if (cause instanceof StudioApiError) {
      storeInstance.actions.setFailed(cause.message, cause.code, cause.params)
      return
    }
    if (cause instanceof CanvasStudioError) {
      storeInstance.actions.setFailed(cause.userMessage, cause.code, cause.params)
      return
    }
    ctx.logger.warn(`[canvas-studio] ${fallback}: ${cause instanceof Error ? cause.message : String(cause)}`)
    storeInstance.actions.setFailed(fallback)
  }
  // 类型收窄：`Context.sessions` 在类型图里既被 `@deepseek-ai/dsh-session`
  // （Host 端 SessionStore）也被 `@deepseek-ai/dsh-client-runtime`（ISessions）
  // 增强，编译时前者胜出导致 `ctx.sessions` 被解析成原始 API（无 open/binding/
  // 响应式 list）。客户端运行时实际挂载的是 ISessions，故在此以一致签名收窄。
  const sessionSvc = ctx.sessions as unknown as ISessions
  // REQ-021：编排等待原语（waitSessionBound / waitAgentTurn）绑定到本运行时的
  // 会话服务。runEffectTests 与自动测试场景执行器共用同一实例——「回合空闲判据」
  // 只准一份实现（见 test-driver.ts 头注）。
  const testDriver = createTestDriver(sessionSvc)

  // 载入结果（节点 + 视图）统一进 store：视图缺失（v3 之前的文档）时保持
  // 默认视口并标记 saved=false，帧层会对内容适配一次视野。
  //
  // 2026-12-22 降闪：磁盘 view 的落盘有 400ms 防抖（StudioFrame VIEW_SAVE_DEBOUNCE_MS），
  // 产物落盘触发的 reload 原先无条件 setView(loaded.view)，会把内存视口硬拉回
  // 400ms 前的状态 —— 用户刚拖动 / 缩放完，画布就跳一下。改为每个项目只在
  // **首次从磁盘载入**时采用磁盘 view；此后内存 view 是唯一真相，最终由 persist 落盘。
  // 节点表仍每次重载（setNodes 内做引用级 diff，内容同构时零重渲染）。
  const viewLoadedProjects = new Set<string>()
  const applyLoadedCanvas = (
    projectId: string,
    loaded: { nodes: readonly StudioCanvasNode[]; view: StudioCanvasView | null },
  ): void => {
    // 内容判变：磁盘与当前 store 同构时连 setNodes 都不调，store 不产生通知，
    // 同轮多次 reload（生成中占位 → 结算、工具结果 → onToolFinished）不会反复重渲染。
    if (!sameCanvasNodes(storeInstance.getSnapshot().nodes[projectId], loaded.nodes)) {
      storeInstance.actions.setNodes(projectId, loaded.nodes)
    }
    if (viewLoadedProjects.has(projectId)) return
    storeInstance.actions.setView(projectId, loaded.view ?? {}, loaded.view !== undefined)
    viewLoadedProjects.add(projectId)
  }

  // 画布读写串行化（验收反馈 2026-08-25「删除后重开又出现」）：删除的保存
  // （POST）与 tool/result 触发的画布重载（GET → 整表替换 store）并发时，
  // GET 可能先带回旧磁盘状态覆盖 store，随后的保存再把旧状态写回盘 —— 删除
  // 就丢了。所有画布读改写都排进同一条 Promise 链，严格按触发顺序执行；
  // 保存永远取执行时刻的最新快照，因此队列里最后一次保存就是最终真相。
  let canvasIoChain: Promise<unknown> = Promise.resolve()
  const enqueueCanvasIo = <T>(job: () => Promise<T>): Promise<T> => {
    const next = canvasIoChain.then(job, job)
    canvasIoChain = next.catch(() => {})
    return next
  }
  /** 从磁盘重载某项目画布进 store（排队执行，避免与保存交错）。 */
  const reloadCanvasQueued = (projectId: string): Promise<void> => enqueueCanvasIo(async () => {
    try {
      applyLoadedCanvas(projectId, await loadStudioCanvas(projectId))
    } catch {
      /* 重载失败静默：下一次打开项目仍会载入 */
    }
  })

  /**
   * 画布持久化（排队执行；剔除瞬态占位节点）。与 props.persistCanvas 同一语义。
   * 2026-12-23：`options.editCause === 'user'` 只随用户直接改画布的保存上送（Host 清熔断计数）；
   * `sessionId` 自动取当前会话供 Host 定位预算状态（取不到则不传）。
   */
  const persistCanvasQueued = (projectId: string, options?: StudioCanvasSaveOptions): Promise<void> => enqueueCanvasIo(async () => {
    const snapshot = storeInstance.getSnapshot()
    const nodes = (snapshot.nodes[projectId] ?? []).filter(node => !isTransientNode(node))
    // CV-242：随保存上送「显式删除」账本，成功后清账（失败保留，下次保存补送）。
    const removedIds = snapshot.pendingRemovedIds[projectId] ?? []
    const sessionId = currentSessionIdOf(sessionSvc.list.getSnapshot())
    const saveOptions: StudioCanvasSaveOptions = {
      ...(options?.editCause === 'user' ? { editCause: 'user' as const } : {}),
      ...(sessionId === undefined ? {} : { sessionId }),
    }
    await saveStudioCanvas(projectId, nodes, viewOf(snapshot, projectId).view, removedIds, saveOptions)
    if (removedIds.length > 0) storeInstance.actions.clearRemovedNodes(projectId, removedIds)
  })

  // CV-066：装载 / 卸载 skill —— store 即时更新 + skills.json 持久化。整表替换
  // 幂等，失败回滚 store（避免 UI 显示与磁盘不一致）。
  const activateSkill = async (projectId: string, name: string): Promise<void> => {
    storeInstance.actions.activateSkill(projectId, name)
    const next = activeSkillsOf(storeInstance.getSnapshot(), projectId)
    try {
      await saveActiveSkills(projectId, next)
    } catch (cause) {
      storeInstance.actions.setActiveSkills(projectId, next.filter(candidate => candidate !== name))
      throw cause
    }
  }
  const deactivateSkill = async (projectId: string, name: string): Promise<void> => {
    const before = activeSkillsOf(storeInstance.getSnapshot(), projectId)
    storeInstance.actions.deactivateSkill(projectId, name)
    const next = activeSkillsOf(storeInstance.getSnapshot(), projectId)
    try {
      await saveActiveSkills(projectId, next)
    } catch (cause) {
      storeInstance.actions.setActiveSkills(projectId, before)
      throw cause
    }
  }

  // 会话级项目归属：画布应跟随「当前会话绑定的 workspace」，而非仅用户手动点击
  // 的项目行。Host 写入产物时用的是会话 cwd（workspace 目录）解析出的 projectId；
  // 应用重启后会话会自动恢复到某 workspace，但 selectedProjectId 是内存态会丢失，
  // 导致画布显示空态 —— 而产物其实已落在该项目的 canvas.json（这正是「小猪已生成
  // 但画布空白」的根因）。这里把当前 workspace 映射回项目，保持选中态与画布内容一致。
  const resolveActiveProjectId = (): string | null => {
    const manual = storeInstance.getSnapshot().selectedProjectId
    if (manual !== null) return manual
    const snapshot = ctx.workspaces.list.getSnapshot()
    if (snapshot.phase !== 'ready') return null
    const projects = storeInstance.getSnapshot().projects
    // CV-034：优先用「当前会话的 cwd」映射 —— 画布跟随对话区当前打开的会话。
    // recentWorkspaceId 是「会话最新的 workspace」推导值：孤儿 workspace（项目
    // 已删但残留，或旧版本删除不摘 workspace）的空会话会把它带偏，导致启动后
    // 「对话有内容、画布空、列表无选中」的三不一致（2026-08-28 用户实测）。
    const sessions = sessionSvc.list.getSnapshot()
    const current = currentSessionOf(sessions)
    if (current !== undefined && current.cwd !== undefined) {
      const bound = projects.find((entry) => entry.dir === current.cwd)
      if (bound !== undefined) return bound.id
    }
    // 0.2.1 删除了 `WorkspaceSnapshot.recentWorkspaceId`：改按「最近更新的非空
    // 会话」反推它所属 workspace（与原语义同源：会话的最新活动 → 它的 workspace）。
    const recent = recentSessionOf(sessions)
    if (recent === undefined) return null
    const view = snapshot.items.find((item) => item.sessionIds.includes(recent.id))
    if (view === undefined || view.path === undefined) return null
    const project = projects.find((entry) => entry.dir === view.path)
    return project?.id ?? null
  }

  // 方案 B（2026-09-05）：对话附件旁路。用户在输入框贴参考图后点发送，图片
  // 不再作为 base64 content block 塞给模型（当时模型行未声明 image input，会报
  // 「当前模型不支持图片」；2026-11-04 已补声明，但**旁路保留**：落画布 + @ref 血缘
  // 让附件能被生成工具无损复用，与模型能否看图无关），而是落盘 + 画布落**普通素材节点**
  // （不自动标记参考，由用户在详情
  // 面板手动标记）→ 正文追加 @ref[标题] 引用标记，Host 生成工具可无损解析成
  // Drama filename。旁路处理器注册到 conversation 服务的 sendSession（唯一附件
  // 提交入口，见 ui-conversation service.ts）。
  // 2026-09-05 体验优化（两段式）：发送只等「项目 assets 落盘」（毫秒级），
  // Drama 公网上传由后台预热接力（skill 编排的前置确认就是时间窗）；没传完
  // 也不坏——生成时 @ref 解析有惰性兜底（host-tools.resolveRefFilenames 现场
  // 读盘上传并回写）。
  interface DeferredAsset { url: string; assetFile: string }
  const promoteDeferredAssets = (projectId: string, deferred: readonly DeferredAsset[]): void => {
    for (const item of deferred) {
      void (async () => {
        try {
          const filename = await promoteStudioImage(projectId, item.assetFile)
          const node = storeInstance.getSnapshot().nodes[projectId]?.find((entry) => entry.url === item.url)
          if (node === undefined || node.filename === filename) return
          storeInstance.actions.updateNode(projectId, node.id, { filename })
          void persistCanvasQueued(projectId)
        } catch (cause) {
          // 后台预热失败静默（仅日志）：生成时 @ref 惰性兜底会现场重试。
          ctx.logger.warn(`canvas-studio: deferred Drama promote failed for ${item.assetFile}: ${cause instanceof Error ? cause.message : String(cause)}`)
        }
      })()
    }
  }
  /** 内容指纹（SHA-256 hex）：同字节图片复用已有节点（草稿还原重发 / 双击免疫）。 */
  const sha256Hex = async (buffer: ArrayBuffer): Promise<string> => {
    const digest = await crypto.subtle.digest('SHA-256', buffer)
    return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
  }
  /** 按内容哈希找已有素材节点（contentHash 持久在 canvas.json，重启后依然生效）。 */
  const findNodeByHash = (projectId: string, hash: string): StudioCanvasNode | undefined =>
    (storeInstance.getSnapshot().nodes[projectId] ?? []).find((node) => node.kind === 'image' && node.contentHash === hash)
  /**
   * 一批文件落进画布的结论。
   *
   * `landed` **按入参下标对齐**：调用方（首页暂存条）靠它判定哪些条目可以摘掉、
   * 哪些要留着让用户重试 —— 落盘失败必须可归因到具体文件，否则只能整批丢或整批留。
   */
  interface LandOutcome {
    /** 该下标的文件是否真的成了画布素材（节点回查命中才算）。 */
    landed: readonly boolean[]
    /** 落成素材的 `@ref` 令牌（顺序与 files 里的成功项一致）。 */
    tokens: readonly string[]
    /** 图片的待后台提升清单（Drama 句柄预热）。 */
    deferred: readonly DeferredAsset[]
    /** 落盘成功的附件（CV-459）：调用方据此把文件确定性登记进故事板 §07。 */
    refs: readonly { name: string; kind: MediaKind; assetFile: string }[]
  }
  /**
   * 把一批本地文件落进某项目的画布（**四类**：图片 / 视频 / 音频 / 文本）。
   *
   * CV-261 起抽出复用：此前只有「对话附件旁路」用（宿主的附件通道固定只收图片，
   * `imageMediaTypes` = png/jpeg/webp/gif），现在首页暂存条的落盘走**同一份**实现 ——
   * 同一个文件「在项目里直接拖入」与「首页拖入后发送」必须得到同一个节点、同一个
   * 令牌、同一个文件名，两套实现迟早分叉成「首页拖的视频不落卡」。
   *
   * 两阶段：先并行**准备**（图片解码 + 落盘 / 其余三类落盘），再串行**落卡** ——
   * 落卡顺序必须等于文件顺序，否则 `deriveNodePlacement` 的连排落点会乱序。
   *
   * 单件失败不牵连整批：`prepare` 逐件 catch，失败件记 `landed[i] = false`，其余照落。
   */
  const landStudioFiles = async (
    projectId: string,
    files: readonly File[],
    signal?: AbortSignal,
  ): Promise<LandOutcome> => {
    // 标题唯一化（2026-09-07）：剪贴板粘贴的 File.name 恒为 image.png，多张
    // 重名 → @ref[token] 无法区分（parseRefTokens 按名去重，同消息第二条同名
    // 引用被静默丢弃）。以项目已有节点标题为基线，重名追加序号（image 2.png）。
    // uniqueTitle 会把新标题写回集合，故整批一次算完即完成批次内去重。
    const usedTitles = new Set<string>()
    for (const node of storeInstance.getSnapshot().nodes[projectId] ?? []) {
      if (node.title !== undefined && node.title !== '') usedTitles.add(node.title)
    }
    const titles = files.map((file) => uniqueTitle(file.name, usedTitles))
    interface Prepared {
      index: number
      kind: MediaKind | 'web'
      title: string
      url: string
      /** 仅 image：磁盘文件名（后台提升 Drama 句柄用）。 */
      assetFile?: string
      /** 仅 image：内容指纹（同字节去重）。 */
      contentHash?: string
      /** 仅 image：探测到的真实尺寸。 */
      display?: Parameters<typeof storeInstance.actions.addImportNode>[6]
      /** 仅 video：服务端探测的时长（秒，0 = 未知）。 */
      duration?: number
      /** 仅 text：正文截断（详情面板可读）。 */
      body?: string
    }
    // 快速段并行化：5 张图从串行 ~230ms 压到 ~1 次往返。
    const prepared = await Promise.all(files.map(async (file, index): Promise<Prepared | null> => {
      const kind: MediaKind | 'web' | null = isWebFile(file.name) ? 'web' : classifyFile(file.name)
      if (kind === null) return null
      // 标题已在外层批量唯一化（uniqueTitle），此处直接取用。
      const title = titles[index] as string
      try {
        if (kind === 'web') {
          // 网页作品：独立上传路由（落 websites/<webId>/index.html），不探测宽高 / 不走 Drama。
          const { url } = await uploadWebsite(projectId, file, signal)
          return { index, kind, title, url }
        }
        if (kind === 'image') {
          // 直接走 ArrayBuffer：file.text() 会按 UTF-8 解码二进制破坏图片头字节
          // （与工具条上传 handleUploadImage 同一坑，见该处注释）。
          const buffer = await file.arrayBuffer()
          const [dataBase64, contentHash] = await Promise.all([
            Promise.resolve(bytesToBase64(new Uint8Array(buffer))),
            sha256Hex(buffer),
          ])
          // 快速段：只落盘拿同源 url（毫秒级），Drama filename 稍后后台回填。
          const { url, assetFile } = await uploadLocalStudioImageDeferred(projectId, file.name, dataBase64, signal)
          // 探测真实宽高（与工具条上传一致；解码失败回退默认尺寸并由媒体加载校正兜底）。
          let display: Prepared['display']
          try {
            const bitmap = await createImageBitmap(new Blob([buffer]))
            display = {
              // 落卡 display 是**节点框**（node.width/height）—— 与 StudioFrame
              // probeImageDisplay 同口径走 frameSizeOf（画面 + 镜头条 chrome）；
              // 此前误用 previewSizeOf 少算 48px chrome，靠媒体加载校正兜底。
              ...frameSizeOf({ width: bitmap.width, height: bitmap.height }),
              mediaWidth: bitmap.width,
              mediaHeight: bitmap.height,
            }
            bitmap.close()
          } catch {
            display = undefined
          }
          return { index, kind, title, url, assetFile, contentHash, display }
        }
        if (kind === 'video') {
          // 视频走独立端点（Host 落盘 + 探时长）；**不预提升 Drama 句柄** ——
          // 整段视频发远端耗时随大小线性增长，句柄由 @ref 首次引用时惰性补上
          // （与工具条 handleUploadVideo 同一口径，落卡事实也必须一致）。
          const payload = await uploadStudioVideo(projectId, file, signal)
          return { index, kind, title, url: payload.videoUrl, duration: payload.duration }
        }
        const { url } = await uploadStudioMedia(projectId, file, signal)
        if (kind === 'text') {
          return { index, kind, title, url, body: (await file.text()).slice(0, 4000) }
        }
        return { index, kind, title, url }
      } catch (cause) {
        // 日志只记事实，不弹提示：调用方（发送链路 / 暂存落盘）负责用户可见的说明。
        ctx.logger.warn(`canvas-studio: land ${kind} "${file.name}" failed: ${cause instanceof Error ? cause.message : String(cause)}`)
        return null
      }
    }))
    // 用户拍板（2026-09-05）：旁路落**普通素材节点**，不自动标记参考，
    // 由用户在详情面板手动标记；@ref 解析侧已支持普通节点兜底命中。
    const landed = files.map(() => false)
    const tokens: string[] = []
    const deferred: DeferredAsset[] = []
    // CV-459：落盘成功 = assets/ 里有实物 → 汇给调用方登记进故事板 §07（source:"user"）。
    // assetFile 载荷缺（video 只回 url）时从资产 URL 尾段取 —— URL 由 Host 资产路由生成，
    // 尾段即磁盘文件名（isAssetFileName 白名单保证 ASCII 安全段）。
    const refs: { name: string; kind: MediaKind; assetFile: string }[] = []
    for (const item of prepared) {
      if (item === null) continue
      const original = files[item.index]
      if (original === undefined) continue
      // 网页作品不进故事板参考素材（不是生成输入，也没有 assets/ 落盘文件）。
      if (item.kind === 'web') continue
      refs.push({
        name: original.name,
        kind: item.kind,
        assetFile: item.assetFile ?? decodeURIComponent(item.url.split('/').pop() ?? ''),
      })
    }
    for (const item of prepared) {
      if (item === null) continue
      if (item.kind === 'web') {
        // 网页作品：落一个静态 web 卡；**不生成 @ref 令牌**（不参与生成 / 参考 / 成片）。
        storeInstance.actions.addWebNode(projectId, { url: item.url, title: item.title })
        const created = (storeInstance.getSnapshot().nodes[projectId] ?? []).find((node) => node.url === item.url)
        landed[item.index] = created !== undefined
        if (created === undefined) ctx.logger.warn(`canvas-studio: landed node not found by url (${item.kind}) — canvas not loaded?`)
        continue
      }
      if (item.kind === 'image') {
        // 内容去重：同字节图片（草稿还原后重发 / 双击 / 同消息内重复）复用已有
        // 节点——不重复落盘、不重复上传 Drama、不重复落卡，token 指向同一节点。
        // 实测（2026-09-05）：同一草稿 41s 内发了两次 → 两批节点 + 两次 Drama 上传。
        // 指纹与磁盘句柄在 image 分支必然存在（上面那一段刚赋的值），空串兜底只是
        // 让类型收窄得干净，不会真的走到。
        const contentHash = item.contentHash ?? ''
        const assetFile = item.assetFile ?? ''
        const existing = findNodeByHash(projectId, contentHash)
        if (existing !== undefined) {
          // CV-114：句柄用 node id（标题会重名/被改名，id 唯一稳定）。
          tokens.push(formatRefToken(existing.id))
          landed[item.index] = true
          continue
        }
        // 用户拍板（2026-09-05 22:22 修订）：附件节点**自动标记为参考**（role=image）
        // 进参考托盘——agent 调 list_references 能直接看到用户上传的素材；
        // 具体定位（角色/风格/首末帧）仍由用户在详情面板手动调整。
        // select=false（用户拍板 2026-09-13）：聊天发图是后台静默旁路，副作用
        // 不得抢画布选中 —— 否则每发一张图，聚光随选区跳变，画布「自己蒙蓝」。
        storeInstance.actions.addImportNode(projectId, item.url, item.title, undefined, undefined, true, item.display, contentHash, false)
        // addImportNode 不返回 id：按 url 回查刚落的节点拿 id 作引用句柄
        // （CV-114）。查不到时降级用标题——Host 侧仍有标题兜底匹配。
        const created = (storeInstance.getSnapshot().nodes[projectId] ?? []).find((node) => node.url === item.url)
        if (created === undefined) {
          // 节点表尚未建立（画布未载入完就落卡）——令牌退回标题兜底，但**不算落成**：
          // 落成与否决定暂存条目留不留，谎报成功会让用户的文件静默消失。
          ctx.logger.warn(`canvas-studio: landed node not found by url (${item.kind}) — canvas not loaded?`)
        }
        landed[item.index] = created !== undefined
        tokens.push(formatRefToken(created?.id ?? item.title))
        if (assetFile !== '') deferred.push({ url: item.url, assetFile })
        continue
      }
      // 视频 / 音频 / 文本：三类各走自己的落卡动作（节点形态不同：视频有框、
      // 音频是窄条、文本是便签）。这三条动作不带 select 开关，落卡会自动选中
      // 最后一个 —— 与图片那条「静默旁路」的差别来自动作面本身的能力，不在这里补。
      if (item.kind === 'video') {
        storeInstance.actions.addVideoNode(projectId, {
          url: item.url,
          title: item.title,
          ...(typeof item.duration === 'number' && item.duration > 0 ? { duration: item.duration } : {}),
        })
      } else if (item.kind === 'audio') {
        storeInstance.actions.addAudioNode(projectId, item.url, item.title)
      } else {
        storeInstance.actions.addTextAssetNode(projectId, item.url, item.body ?? '', item.title)
      }
      const created = (storeInstance.getSnapshot().nodes[projectId] ?? []).find((node) => node.url === item.url)
      landed[item.index] = created !== undefined
      if (created === undefined) ctx.logger.warn(`canvas-studio: landed node not found by url (${item.kind}) — canvas not loaded?`)
      tokens.push(formatRefToken(created?.id ?? item.title))
    }
    // 旁路落卡走同一串行持久化队列，避免与工具产物触发的画布重载交错。
    if (tokens.length > 0 || deferred.length > 0) {
      void persistCanvasQueued(projectId)
      // 后台预热：不阻塞发送；完成后把 filename 回填节点并落盘。
      if (deferred.length > 0) promoteDeferredAssets(projectId, deferred)
    }
    return { landed, tokens, deferred, refs: refs.filter((ref) => ref.assetFile !== '') }
  }
  /**
   * 落盘成功 → CV-459：同拍确定性登记进故事板 §07（`source:"user"`），登记不再依赖
   * agent 记得写。**与 `landLobbyStash` 共用**：对话附件旁路现在也直接落卡，不共用
   * 就会漏登记 —— 用户贴的图在故事板「参考素材」节里消失。失败只留日志：画布节点
   * 已落成，登记失败不回滚。
   */
  const registerLandedUserRefs = (
    projectId: string,
    refs: readonly { name: string; kind: MediaKind; assetFile: string }[],
    signal?: AbortSignal,
  ): void => {
    if (refs.length === 0) return
    void registerStoryboardUserRefs(projectId, refs, signal)
      .then((registered) => {
        // 登记成功必须 bump 覆盖层刷新信号：覆盖层是渲染快照，不会自己重载 ——
        // 否则条目已在 storyboard.json、画面却是空的（2026-11-10 真机实证）。
        if (registered.registered > 0) bumpStoryboardRev(projectId)
      })
      .catch((cause: unknown) => {
        ctx.logger.warn(`canvas-studio: register user refs failed (canvas landing unaffected): ${cause instanceof Error ? cause.message : String(cause)}`)
      })
  }
  /**
   * 对话附件：**先落画布，再把附件原样放行给宿主**。
   *
   * 2026-11-26 反转 REQ-037/CV-407 的「2026-11-03 发送时不自动落卡」拍板（用户拍板），
   * 两个前提都已成立：① 主模型有视觉 —— 网关模型行自 CV-431 起声明 `input:[text,image]`；
   * ② 落卡失败已有兜底 —— 失败件进「待落画布」条可手动重试，文件不静默消失。
   *
   * 两件事并存，缺一不可：
   * - **落卡**：`landStudioFiles` 落成画布节点，`@ref` 令牌并进正文 —— agent 由此拿到
   *   节点 id，与 `list_references` 对得上；
   * - **发图**：这里只改写正文，**绝不动 `attachmentIds`** —— 宿主原生 `sendSession` 把
   *   图片附件编码成 image block 随 prompt 发出（ui-conversation `service.ts` 的
   *   `serializeAttachments`），模型直接看到像素。万一换回纯文本模型，llm 层把图片
   *   投影成文本降级（`llm/src/index.ts` 的 `projectImagesForTextModel`），发送不失败。
   *
   * 返回 `undefined` = 没有可改写的正文，调用方走原生路径（附件同样原样放行）。
   */
  const divertAttachments = async (
    files: readonly File[],
    text: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> => {
    if (files.length === 0) return undefined
    const projectId = resolveActiveProjectId()
    if (projectId === null) return undefined
    // 分类与限额走唯一判定源（与暂存条同口径），但**不登记**暂存 —— 落成了就没有
    // 「待落画布」的事实，先登记只会让条子闪一下再消失。
    const verdict = classifyLobbyFiles(files)
    const notes: string[] = []
    if (verdict.unknown.length > 0) {
      notes.push(`（${String(verdict.unknown.length)} 个附件未落画布——类型不支持：${verdict.unknown.join('、')}）`)
    }
    if (verdict.oversized.length > 0) {
      notes.push(`（${String(verdict.oversized.length)} 个附件未落画布——超过限额：${verdict.oversized.join('、')}）`)
    }
    let tokens: readonly string[] = []
    if (verdict.accepted.length > 0) {
      let outcome: LandOutcome | undefined
      try {
        outcome = await landStudioFiles(projectId, verdict.accepted.map((entry) => entry.file), signal)
      } catch (cause) {
        // 落卡失败不拦发送：图仍随附件原样发出去，只是画布上暂时没有节点。
        ctx.logger.warn(`canvas-studio: attachment landing failed, message still sent: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
      if (outcome !== undefined) {
        const { landed, refs } = outcome
        tokens = outcome.tokens
        // 落败件进「待落画布」条：用户点「落进画布」可重试，文件不静默消失
        //（与 landLobbyStash 同一条纪律：只摘落成的，失败件留着）。
        const failed = verdict.accepted.filter((_, index) => landed[index] !== true).map((entry) => entry.file)
        if (failed.length > 0) {
          stashLobbyFiles(failed, storeInstance.actions)
          ctx.logger.warn(`canvas-studio: ${String(failed.length)} attachment(s) not landed; kept in the pending bar`)
        }
        registerLandedUserRefs(projectId, refs, signal)
      }
    }
    const chunks: string[] = []
    if (text.trim() !== '') chunks.push(text)
    if (tokens.length > 0) chunks.push(tokens.join(' '))
    chunks.push(...notes)
    if (chunks.length === 0) return undefined
    return chunks.join('\n')
  }
  // REQ-037/CV-407：「落进画布」按钮（StudioFrame 待落画布条）→ 消费暂存。
  // 与 lobby-stash 其它跨树事件同一套 window 约定（组件树与本文件没有可传递
  // props 的路径）；landLobbyStash 自带「失败件留在清单」语义，落成即从条上消失。
  window.addEventListener(LOBBY_LAND_STASH_EVENT, () => {
    const projectId = storeInstance.getSnapshot().selectedProjectId
    if (projectId !== null) void landLobbyStash(projectId)
  })
  /**
   * CV-261：首页暂存素材 → 落画布。返回要追加进正文的 `@ref` 串（无暂存 / 全失败 = 空串）。
   *
   * 与 `divertAttachments` 共用 `landStudioFiles`：同一个文件「首页拖入后发送」与
   * 「项目里直接拖入」必须落出同一个节点。差别只在**入口**（清单来自 store 而不是
   * 宿主的附件 id）与**失败处置**：
   *
   * 失败件**留在清单里**（只摘落成的那几条）—— 回首页还能看见，还能重发。这是本题的
   * 起点：用户上一次的反馈正是「文件静默消失，只留一句『仅支持 PNG…』」，落盘失败
   * 又把文件吞掉一次，等于同一个坑踩两遍。
   */
  const landLobbyStash = async (projectId: string, signal?: AbortSignal): Promise<string> => {
    const items = storeInstance.getSnapshot().lobbyStash
    if (items.length === 0) return ''
    const pairs = takeLobbyStashFiles(items)
    // 清单里有、文件表里没有的幽灵条目（理论上不该出现）：一并清掉，否则会留下
    // 一条永远落不下去、点发送也永远失败的 chip。
    const ghosts = items.filter((item) => !pairs.some((pair) => pair.item.id === item.id))
    if (pairs.length === 0) {
      releaseLobbyStash(ghosts)
      for (const item of ghosts) storeInstance.actions.dismissLobbyStash(item.id)
      return ''
    }
    const outcome = await landStudioFiles(projectId, pairs.map((pair) => pair.file), signal)
    // CV-459：落盘成功 = 文件已进 assets/ → 同拍确定性登记进故事板 §07（source:"user"），
    // 登记不再依赖 agent 记得写（CV-458 解决「看得见」，这里解决「一定在」）。失败只留
    // 日志：画布节点与待落画布条语义不变，agent 登记纪律（CV-405）仍是兜底。
    registerLandedUserRefs(projectId, outcome.refs, signal)
    const done = pairs.filter((_, index) => outcome.landed[index] === true).map((pair) => pair.item)
    const kept = pairs.filter((_, index) => outcome.landed[index] !== true).map((pair) => pair.item)
    const consumed = [...done, ...ghosts]
    releaseLobbyStash(consumed)
    for (const item of consumed) storeInstance.actions.dismissLobbyStash(item.id)
    if (kept.length > 0) {
      // 提示出口在 StudioFrame（toast），这里只留事实；用户回首页看得到未落成的条目。
      ctx.logger.warn(`canvas-studio: lobby stash kept ${String(kept.length)} item(s) — landing failed, still stashed`)
    }
    return outcome.tokens.join(' ')
  }

  // CV-114：把画布素材接进聊天输入框的引用管线——
  // ① 注册 '@' 候选源：在输入框打 @ 能搜到画布素材并选中插入 chip；
  // ② 提供「把素材插成同一个 chip」的通道给右键菜单 / 参考托盘 / 详情面板。
  // 上游服务缺失（或签名漂移）时整体跳过，三处入口自动降级为纯文本 @ref 注入。
  const currentSessionId = (): string | undefined => currentSessionIdOf(sessionSvc.list.getSnapshot())
  const activeAssetHandles = (): readonly AssetHandle[] => {
    const projectId = storeInstance.getSnapshot().selectedProjectId
    if (projectId === null) return []
    return buildAssetHandles(storeInstance.getSnapshot().nodes[projectId] ?? [])
  }
  // 注册走「等服务就绪」：canvas-studio 的 apply 通常早于 ui-input-trigger 的
  // fiber ACTIVE，直接 get 会拿到 undefined 而静默不注册（@ 菜单无画布分组）。
  registerCanvasAssetSourceWhenReady(ctx, {
    assets: activeAssetHandles,
    sessionId: currentSessionId,
  })
  /** 「引用到对话」插入真 chip；false = 调用方降级为纯文本注入。 */
  const insertAssetChipForNode = (nodeId: string): boolean => {
    const asset = activeAssetHandles().find((item) => item.nodeId === nodeId)
    if (asset === undefined) return false
    return insertAssetChip(ctx, currentSessionId(), asset)
  }

  // REQ-001：`@` 资产库源（order -2 → 菜单分区：资产库 / 画布素材 / 工作区文件）。
  // 候选取 store.libraryAssets 缓存；静默预热一次（失败不打扰——菜单退化为空区，
  // 用户开资产库页或下次变更会补上）。
  registerLibAssetSourceWhenReady(ctx, {
    library: () => storeInstance.getSnapshot().libraryAssets,
    sessionId: currentSessionId,
  })
  void listLibraryAssets()
    .then((assets) => storeInstance.actions.setLibraryAssets(assets))
    .catch(() => {})
  /** 资产库条目插真 chip（详情抽屉「引用到对话」；false = 降级纯文本注入）。 */
  const insertLibChipForId = (assetId: string): boolean => {
    const asset = storeInstance.getSnapshot().libraryAssets.find((item) => item.id === assetId)
    if (asset === undefined) return false
    return insertLibChip(ctx, currentSessionId(), asset)
  }

  // CV-124：技能接进同一条引用管线——
  // ① 注册 '/' 候选源：输入框行首打 / 能搜技能并选中插入 chip；
  // ② 「使用」按钮走 insertSkillChip 插同一个 chip，失败降级纯文本注入。
  registerCanvasSkillSourceWhenReady(ctx, {
    skills: () => VISIBLE_CATALOG,
    sessionId: currentSessionId,
  })
  /**
   * CV-532：按**条目**插 chip，不再按注册名反查内置目录。
   *
   * 此前按名去 `VISIBLE_CATALOG`（= 内置目录）里找，用户导入的技能不在其中
   * → 必然 miss → 「使用」按钮插不进真 chip。广场里用户条目的 `name/title/summary`
   * 本来就齐（`SkillMarket.toCatalogEntry`），直接透传即可。
   */
  const insertSkillChipEntry = (skill: SkillRefEntry): boolean =>
    insertSkillChip(ctx, currentSessionId(), skill)

  // 2026-12-21 首页改版：灵感 chips / 案例「制作同款 / 以此为参考创作」把提示词填进
  // 宿主输入框。填词语义 = **整段替换草稿**，不是追加：2026-12-21 验收反馈，点「制作
  // 同款」时旧提示词还在，两段拼成一条。宿主 actions.setDraft(text) 是唯一整段替换
  // 入口（同时清掉旧引用 chip —— 「换一个创意」本来就该从干净草稿开始）；直接改
  // contenteditable 不会同步进 Lexical 状态，所以不走 DOM。旧 facade 没有 actions 时
  // 退到顶层 shell.setDraft（同一实现）。两者都没有则返回 false，由调用方走 DOM 降级。
  interface ComposerShellLike {
    actions?: { setDraft?(text: string): void }
    setDraft?(text: string): void
    focus(): void
  }
  const composerShell = (): ComposerShellLike | undefined => {
    const sid = currentSessionId()
    if (sid === undefined) return undefined
    try {
      const conversation = ctx.get('conversation') as unknown as {
        input?: { shell?: (id: string) => ComposerShellLike | undefined }
      } | undefined
      return conversation?.input?.shell?.(sid)
    } catch {
      return undefined
    }
  }
  const fillComposerText = (text: string): boolean => {
    const shell = composerShell()
    if (shell === undefined) return false
    try {
      const actions = shell.actions
      if (actions !== undefined && typeof actions.setDraft === 'function') {
        actions.setDraft(text)
        shell.focus()
        return true
      }
      if (typeof shell.setDraft === 'function') {
        shell.setDraft(text)
        shell.focus()
        return true
      }
      return false
    } catch {
      return false
    }
  }
  const focusComposer = (): void => {
    try {
      composerShell()?.focus()
    } catch { /* 输入管线不可用：无焦点可还 */ }
  }
  /**
   * CV-552（用户拍板方案 A：保持「只填不发」）：填入后把上游输入框的「发送」
   * 按钮脉冲两下，让「内容已就位、只差按回车」看得见。从当前焦点（输入框编辑器）
   * 往上找 8 层内带「发送 / Send」aria-label 的可用按钮；找不到 / DOM 结构变化
   * 时静默跳过（toast 仍会说明「已填入对话输入框（尚未发送）」）。
   */
  const pulseComposerSend = (): void => {
    try {
      const active = document.activeElement
      if (!(active instanceof HTMLElement)) return
      let scope: HTMLElement | null = active
      for (let depth = 0; scope !== null && depth < 8; depth += 1) {
        const button = scope.querySelector<HTMLButtonElement>(
          'button[aria-label*="发送"], button[aria-label*="Send"], button[aria-label*="send"]',
        )
        if (button !== null && !button.disabled) {
          button.classList.remove('csComposerSendPulse')
          // 强制重排，连续两次发送也能重启动画。
          void button.offsetWidth
          button.classList.add('csComposerSendPulse')
          window.setTimeout(() => { button.classList.remove('csComposerSendPulse') }, 1800)
          return
        }
        scope = scope.parentElement
      }
    } catch { /* 上游 DOM 不可用：仅靠 toast 提示 */ }
  }
  /**
   * 2026-12-23：图片 / 音频「交给 agent 处理」卡 —— 把节点引用 chip + 用户说明
   * 填进当前会话输入框并聚焦（不自动提交）。CV-552：填入后脉冲输入框的发送按钮，
   * 强化「已填入、尚未发送、按 Enter 发出」的反馈。管线不可用 / 节点不在画布上
   * 返回 false，由卡片提示用户改走工具条「引用到对话」。
   */
  const insertAgentTask = (nodeId: string, text: string): boolean => {
    const asset = activeAssetHandles().find((item) => item.nodeId === nodeId)
    if (asset === undefined) return false
    const ok = insertAssetChipWithText(ctx, currentSessionId(), asset, text)
    if (ok) {
      focusComposer()
      pulseComposerSend()
    }
    return ok
  }

  // CV-023 创意捕获（方案 A）：项目会话第一条真人消息自动落为「创意」文本
  // 节点（画布叙事锚点）。幂等去重在 addBriefNode（每项目至多一个
  // toolName=BRIEF_NODE_TOOL 节点）；合成注入（skill/文件通知等非 user 来源）
  // 不触发。画布未载入时先暂存，任意一次画布重载完成后补落 —— 避免历史重放
  // 早于 reload 完成时，刚落的节点被磁盘真相冲掉。
  const pendingBriefs = new Map<string, string>()
  const flushPendingBrief = (projectId: string): Promise<void> => {
    const text = pendingBriefs.get(projectId)
    if (text === undefined) return Promise.resolve()
    pendingBriefs.delete(projectId)
    try {
      storeInstance.actions.addBriefNode(projectId, text)
    } catch {
      return Promise.resolve()
    }
    return persistCanvasQueued(projectId).catch(() => {})
  }
  ctx.effect(() => ctx.uiConversation.events.register(createBriefCaptureDefinition({
    getSelectedProjectId: () => resolveActiveProjectId(),
    hasBriefNode: (projectId) => (storeInstance.getSnapshot().nodes[projectId] ?? [])
      .some((node) => node.toolName === BRIEF_NODE_TOOL),
    onBrief: (projectId, text) => {
      if (storeInstance.getSnapshot().nodes[projectId] !== undefined) {
        storeInstance.actions.addBriefNode(projectId, text)
        void persistCanvasQueued(projectId)
      } else {
        pendingBriefs.set(projectId, text)
      }
    },
  })), 'canvas-studio: brief capture')

  /**
   * REQ-022（CV-302）：把**已知的**工作流状态在「选中项目」的同一拍写进 store。
   *
   * 覆盖层的自动可见性读 `store.workflows[projectId].state`，而 claim（首页发首句）
   * 与 openProject（点项目行）时 Host 早就把状态连带项目记录一起给了客户端
   * （`StudioProject.workflow`），之前却只落进 projects 列表、没进 store —— 覆盖层
   * 只能干等 agent 首笔工具结算触发的 `refreshWorkflow` 才亮，用户表现为
   * 「点开始创作先落到画布、十几秒后故事板才弹出来」。这里同步写一次：零请求、
   * 零猜想（新建项目记录里恒是 `storyboarding`），故事板与画布同帧出现。
   *
   * 定义在 apply 顶层（而非两个 `ctx.effect` 各自的作用域里）：claim 与 open 是
   * 两个互不相邻的 effect，只有提到共同外层才共用一份实现。
   */
  const adoptWorkflow = (project: StudioProject): void => {
    storeInstance.actions.setWorkflow(project.id, project.workflow ?? WORKFLOW_DEFAULT)
  }
  // 旁路注册（无 fork 方案，见 docs/plans/attachment-divert-no-fork.md）：不再
  // 依赖 harness fork 的 registerAttachmentDivert 扩展点——dist 补丁已被证明
  // 会被依赖重装冲掉（2026-09-07 应验）。改为对 conversation 服务的 sendSession
  // 实例方法做运行时包装：它是附件提交唯一入口（ui-conversation service.ts 的
  // sendSession），唯一调用方 InputHub.sink 在调用时经 ctx.get('conversation')
  // 取单例再查方法，实例级包装即可拦截。升级韧性设计：
  //   ① 特征检测——只有 `sendSession` 是硬前置（附件草稿 API 两代都认，缺失时只
  //      降级附件改道）。**别再把可选能力写进安装闸**：0.2.1 换掉附件 API 名后，
  //      旧写法让整个拦截（含首页认领）静默不装，首句永远成不了项目（2026-10-22）；
  //   ② rest args 透传——纯文本消息零开销直通，上游加参数不影响直通路径；
  //   ③ disposer 还原原方法——热重载/插件停用不留痕；
  //   ④ divert 失败回落原生 base64 路径（与原补丁语义一致）。
  // conversation 服务由 ui-conversation 包提供，cordis loader 的 fiber 顺序不
  // 保证先于本插件 apply，故短轮询直到服务可用再安装（约 500ms 一拍，30s 仍
  // 不可得则放弃）。绝不能把 `conversation` 放进 inject（见文件顶部环依赖注
  // 释），沿用官方插件的「调用处惰性取服务」写法。
  ctx.effect(() => {
    type SubmitOutcomeLike = { kind: 'success' } | { kind: 'error' }
    type DraftAttachmentLike = { id: string; file: File }
    /**
     * 结构化 facade：不 import 上游内部类型，仅约束 wrapper 触碰的公开面。
     *
     * **dsh 0.2.1 换掉了附件草稿的公开面**：`draftImages` / `releaseDraftImages` 被
     * `resolveDraftAttachments` / `releaseDraftAttachments`（+ 单个 `releaseDraftAttachment`）
     * 取代。旧代码把这两个方法写进「安装前置条件」，于是升级后 `tryInstall` **直接放弃
     * 安装** —— 首页认领与附件改道一起静默失效，行为退回原生发送：首句落进 `.draft-*`
     * 目录、永远成不了项目（2026-10-22 真机「打完招呼还停在首页」，日志里零 claim 记录）。
     * 现在只有 `sendSession` 是硬前置；附件 API 两代都认，缺失时**只降级附件改道**。
     */
    type DivertConversation = {
      sendSession(
        session: unknown,
        text: string,
        attachmentIds: readonly string[],
        mode: unknown,
        signal?: AbortSignal,
      ): Promise<SubmitOutcomeLike>
      /** 0.2.1：按 id 取草稿附件（image / file 两类）。 */
      resolveDraftAttachments?(ids: readonly string[]): readonly DraftAttachmentLike[]
      /** 0.1.x：只取图片草稿。 */
      draftImages?(ids: readonly string[]): readonly DraftAttachmentLike[]
      /** 0.2.1：批量释放草稿附件。 */
      releaseDraftAttachments?(attachments: readonly { id: string }[]): void
      /** 0.2.1：单个释放（批量方法缺失时的兜底）。 */
      releaseDraftAttachment?(id: string): void
      /** 0.1.x：批量释放图片草稿。 */
      releaseDraftImages?(attachments: readonly { id: string }[]): void
    }
    let timer: ReturnType<typeof setInterval> | null = null
    let attempts = 0
    let installed: { conversation: DivertConversation; original: DivertConversation['sendSession'] } | undefined
    const tryInstall = (): void => {
      if (installed !== undefined) return
      const conversation = ctx.get('conversation') as unknown as DivertConversation | undefined
      if (conversation === undefined) {
        attempts += 1
        if (attempts <= 60 && timer !== null) return
        if (timer !== null) { clearInterval(timer); timer = null }
        // 放弃安装必须留痕（约 30s 未取到服务）。此前静默 return，于是「首句不建项目」
        // 与「服务没起来」在日志里长得一模一样，只能靠猜。
        if (attempts > 60) {
          ctx.logger.warn('canvas-studio: conversation service unavailable after 30s; lobby claim and attachment divert stay disabled for this window')
        }
        return
      }
      if (timer !== null) { clearInterval(timer); timer = null }
      if (typeof conversation.sendSession !== 'function') {
        ctx.logger.warn('canvas-studio: conversation.sendSession not detected (upstream changed?), lobby claim and attachment divert disabled — native behavior preserved')
        return
      }
      // 附件草稿 API 两代都认（见 DivertConversation 注释）：缺失时只关掉附件改道，
      // **首页认领照装** —— 一个可选能力不该把首句建项目的主链路一起拖死。
      const resolveDrafts = (ids: readonly string[]): readonly DraftAttachmentLike[] => {
        if (typeof conversation.resolveDraftAttachments === 'function') return conversation.resolveDraftAttachments(ids)
        if (typeof conversation.draftImages === 'function') return conversation.draftImages(ids)
        return []
      }
      const releaseDrafts = (attachments: readonly { id: string }[]): void => {
        if (typeof conversation.releaseDraftAttachments === 'function') {
          conversation.releaseDraftAttachments(attachments)
          return
        }
        if (typeof conversation.releaseDraftImages === 'function') {
          conversation.releaseDraftImages(attachments)
          return
        }
        for (const attachment of attachments) conversation.releaseDraftAttachment?.(attachment.id)
      }
      const attachmentDivert = typeof conversation.resolveDraftAttachments === 'function'
        || typeof conversation.draftImages === 'function'
      const original = conversation.sendSession
      /** 附件改道链路：纯文本直通；带附件 = 落卡改写正文 + **附件原样放行**（见 divertAttachments）。 */
      const divertSend = (args: Parameters<DivertConversation['sendSession']>): Promise<SubmitOutcomeLike> => {
        const [session, text, attachmentIds, mode, signal] = args
        if (!attachmentDivert || attachmentIds.length === 0) return original.apply(conversation, args)
        const attachments = resolveDrafts(attachmentIds)
        if (attachments.length === 0 || attachments.length !== attachmentIds.length) {
          return original.apply(conversation, args)
        }
        const files = attachments.map((attachment) => attachment.file)
        return divertAttachments(files, text, signal)
          .then((divertedText) => {
            // 没有可改写的正文（无项目 / 全部没落成也没提示）→ 原生路径，附件照发。
            if (divertedText === undefined) return original.apply(conversation, args)
            // **附件原样放行**：宿主原生 sendSession 负责把图片编码成 image block 发出。
            // 草稿回收：0.2.1 原生侧按 observed 结算自己会摘（含 blob URL 回收），成功后
            // 这次释放是幂等空操作；0.1.x 只有 `releaseDraftImages` 的代际没有原生结算，
            // 全靠这里释放 —— 适配层两代都认，故保留（lobby-claim 门禁钉住）。
            return original.call(conversation, session, divertedText, attachmentIds, mode, signal)
              .then((result) => {
                if (result.kind === 'success') releaseDrafts(attachments)
                return result
              })
          })
          .catch((cause: unknown) => {
            ctx.logger.warn(`canvas-studio: attachment divert failed, fallback to native: ${cause instanceof Error ? cause.message : String(cause)}`)
            return original.apply(conversation, args)
          })
      }
      // ── REQ-005 v1.3（变体 A）：首页（lobby）发送 → 先认领 draft 目录为项目 ──
      // CV-294（方案 A）：认领时 Host 把 draft 目录就地 rename 成项目名 —— 会话绑定
      // 随之重建（按新 cwd），首句改发到新会话；附件仍走改道，无孤儿。
      // 任何认领失败返回 { kind:'error' } → 宿主保草稿不丢创意（SubmitOutcome 契约）。
      let claiming = false
      /**
       * 认领失败必须**可见**（2026-10-04）。此前只写一条客户端日志（不落文件）并返回
       * `{ kind:'error' }`，界面零反馈 —— 用户看到的就是「点了发送没反应」。改写进统一
       * 错误面：ProjectList 的 StudioErrorState（非阻塞卡片 + 重试按钮）。
       */
      const reportClaimFailure = (cause: unknown): void => {
        storeInstance.actions.setFailed(
          '没能创建项目：项目保存位置可能已变更。请重新发送；若仍失败，请到设置里确认「资产库位置」后重启应用。',
        )
        ctx.logger.warn(`canvas-studio: lobby claim failed (surfaced to user): ${cause instanceof Error ? cause.message : String(cause)}`)
      }
      const claimAndSend = (args: Parameters<DivertConversation['sendSession']>): Promise<SubmitOutcomeLike> => {
        // 双击防抖：认领进行中的第二次发送直接 error 保草稿（不并发建两个项目）。
        if (claiming) return Promise.resolve({ kind: 'error' })
        claiming = true
        const attempt = async (dir: string): Promise<StudioProject> => {
          const spec = storeInstance.getSnapshot().lobbySpec
          // D2：摘要命名 + 本地去重；E11 撞名由外层 refreshProjects 后重算重试。
          const name = dedupeProjectName(
            summarizeName(args[1]),
            storeInstance.getSnapshot().projects.map((entry) => entry.name),
          )
          const project = await createStudioProjectClaimDir(name, dir, buildLobbyPlan(spec))
          await refreshProjects()
          console.info(`canvas-studio: lobby claim created '${project.name}' (draft=${dir} -> ${project.dir})`)
          return project
        }
        /**
         * 一次「取会话 cwd → 认领 → 落盘」。
         *
         * `allowStorageRebuild` = 存储根自愈开关（2026-10-04）。用户在会话建立之后改了
         * 「资产库位置」时，会话 cwd 还指在**旧根** draft 目录上，认领必被守卫拒
         * （目录不在当前 projects 根内）。这类失败可自愈：强制重建落点（按新根）→
         * 用新 cwd 原地重试一次。只许重试一次，免得与真失败互相刷请求。
         */
        const once = async (allowStorageRebuild: boolean): Promise<SubmitOutcomeLike> => {
          // 认领严格用当前会话 cwd：会话未就位（落点还在建 / inert 占位）不认领。
          const sessions = sessionSvc.list.getSnapshot()
          const current = currentSessionOf(sessions)
          const dir = current?.cwd
          if (dir === undefined) return { kind: 'error' }
          let project: StudioProject
          try {
            project = await attempt(dir)
          } catch (cause) {
            const duplicate = isDuplicateProjectName(cause)
            if (duplicate) {
              // E11：本地 projects 快照过期（另一窗口先建了同名）→ 重拉重算重试一次。
              await refreshProjects()
              try {
                project = await attempt(dir)
              } catch (retryCause) {
                ctx.logger.warn(`canvas-studio: lobby claim retry failed: ${retryCause instanceof Error ? retryCause.message : String(retryCause)}`)
                void ensureDraftLanding(!isDuplicateProjectName(retryCause))
                reportClaimFailure(retryCause)
                return { kind: 'error' }
              }
            } else if (allowStorageRebuild) {
              // 最可能的原因：会话 cwd 落在旧根（用户改过「资产库位置」）。强制重建落点
              // 把会话切到新根目录，再用新 cwd 重试一次 —— 用户不必重启应用。
              ctx.logger.warn(`canvas-studio: lobby claim failed, rebuilding landing on current root and retrying once: ${cause instanceof Error ? cause.message : String(cause)}`)
              await ensureDraftLanding(true)
              return once(false)
            } else {
              ctx.logger.warn(`canvas-studio: lobby claim failed: ${cause instanceof Error ? cause.message : String(cause)}`)
              // 目录已被别的窗口认领（双窗口互斥）→ 强制重建落点（Host 顺延新目录），
              // 草稿保留，用户再点发送即落在新目录上。
              void ensureDraftLanding(true)
              reportClaimFailure(cause)
              return { kind: 'error' }
            }
          }
          // 认领成功：选中新项目（select 清 homePinned + 载画布）。
          storeInstance.actions.select(project.id)
          // CV-302：与 select 同一拍落 workflow 状态 —— 覆盖层（故事板）与画布
          // 同帧出现，不再有「先看到空画布、十几秒后才弹故事板」的空窗。
          adoptWorkflow(project)
          // CV-294（方案 A）：Host 已把 draft 目录就地 rename 成项目名 —— 原会话的
          // cwd 不再 resolve，workspace-registry 会把它踢出 membership（CV-260 同款
          // 表象：chipTitle 变 undefined）。按新目录重建会话绑定，首句改发到新会话。
          // **先 select 再重建**：重建触发的 workspaces/sessions 订阅里，
          // selectedProjectId 已落位才拦得住 maybeDraftLanding 把首页落点又建回去
          // （homePinned 也已随 select 清除，两道闸都得关上）。
          // **信号解耦（2026-10-22 真机事故）**：下面这几步会把承载本消息的旧
          // composer shell 拆掉 —— `openSession` 切走会话 + 归档旧会话 + 删旧
          // workspace，旧 shell 的清理函数随即 `dispose()`→`onRelease()`→ abort
          // 所有 detached 发送的控制器。手里这条 signal 因此**必然变 aborted**，
          // 原样传给新会话的 session/prompt 会让网关立刻判 `gateway/cancelled`
          //（表象：项目建出来了，首句却永远进不去，对话区空白）。故先快照一次
          // 取消状态，切换之后用我们自己的信号（见 src/send-signal.ts）。
          let detachedSignal: AbortSignal | undefined
          if (project.dir !== dir) {
            detachedSignal = detachCallerSignal(args[4])
            try {
              // workspace.create 按 path 幂等复用（openProject 同款）。
              const workspace = await ctx.workspaces.create({ path: project.dir })
              // 旧落点会话 cwd 失效，复用扫描必然落空 → 新建 blank 并同步就位
              //（connectWorkspace 契约：返回时 binding 已可取；调用方负责 open）。
              const newId = await ctx.uiWorkspace.connectWorkspace(workspace.workspaceId)
              ctx.uiWorkspace.openSession(newId)
              // 标题对齐项目名（openProject 同款；纯展示，失败不阻塞首句）。
              await ctx.workspaces.rename(workspace.workspaceId, project.name)
                .catch((cause: unknown) => {
                  ctx.logger.warn(`canvas-studio: claimed workspace rename skipped: ${cause instanceof Error ? cause.message : String(cause)}`)
                })
              // 丢弃落点痕迹：旧 draft workspace（path 已随目录 rename 失效）连同其
              // blank 会话一并摘掉，别在侧栏留死条目。尽力而为，失败不阻塞首句。
              const oldWorkspace = ctx.workspaces.list.getSnapshot().items.find((item) => item.path === dir)
              if (oldWorkspace !== undefined && oldWorkspace.workspaceId !== workspace.workspaceId) {
                for (const sessionId of oldWorkspace.sessionIds) {
                  if (sessionId !== newId) void ctx.workspaces.archiveSession(sessionId).catch(() => {})
                }
                void ctx.workspaces.delete(oldWorkspace.workspaceId).catch(() => {})
              }
              const binding = sessionSvc.binding(newId)
              if (binding === undefined) throwError('CS-EFFECT-004', { detail: 'claimed session binding unavailable' })
              args = [binding.session, args[1], args[2], args[3], detachedSignal]
            } catch (cause) {
              // 项目已登记（改名也已完成），但会话没绑上 —— 首页会话 cwd 断链，
              // 直接 error 保草稿；重发会撞「项目名已存在」走可见错误面，不产生重复项目。
              ctx.logger.warn(`canvas-studio: claimed workspace rebind failed: ${cause instanceof Error ? cause.message : String(cause)}`)
              failWith(cause, '项目已创建，但会话绑定失败')
              return { kind: 'error' }
            }
          }
          // CV-261：**先等画布落到本地真相再落素材**。`addImportNode` 一族在
          // nodes[projectId] 尚未建立时直接 return（节点表是载入才建的），而
          // 认领前的这个项目必然是全新的空项目 —— 抢在重载前面落 = 素材静默不落卡。
          // 串行队列保证这次重载先于随后的 persistCanvasQueued 执行。
          await reloadCanvasQueued(project.id).then(() => flushPendingBrief(project.id))
          syncHasConversation()
          // 首页暂存的素材并进正文（`@ref` 令牌），再走统一的附件改道放行 ——
          // 宿主草稿附件（图片）与暂存素材（四类）最后合成同一条消息。
          const stashTokens = await landLobbyStash(project.id, detachedSignal ?? args[4])
          if (stashTokens !== '') {
            const [session, text, attachmentIds, mode] = args
            const merged = text.trim() === '' ? stashTokens : `${text}\n${stashTokens}`
            args = [session, merged, attachmentIds, mode, args[4]]
          }
          // 切换过会话 → 整条剩余链路（含附件改道）都用解耦后的信号，别再摸旧 shell 的。
          if (detachedSignal !== undefined) args = [args[0], args[1], args[2], args[3], detachedSignal]
          let outcome: SubmitOutcomeLike
          try {
            outcome = await divertSend(args)
          } catch (cause) {
            // 发送链路上抛（网关取消 / 会话不可用）此前没有任何可见痕迹，用户只看到
            // 一句 toast、日志里零行 —— 记下**我们发出的信号是否已中止**，这决定了
            // 「是旧 composer 的取消漏进来了」还是「宿主侧拒绝」。
            console.warn(`canvas-studio: lobby send threw (signalAborted=${String(args[4]?.aborted === true)}) ${cause instanceof Error ? cause.message : String(cause)}`)
            throw cause
          }
          // 首句结算留痕：真机上「拦截没装上 / 路由判错 / 被网关取消」三种失败此前
          // 长得一模一样（都只是「没反应」），只有这条能区分。
          console.info(`canvas-studio: lobby send settled '${outcome.kind}' (project=${project.name}, switched=${String(detachedSignal !== undefined)})`)
          return outcome
        }
        return once(true).finally(() => { claiming = false })
      }

      /**
       * CV-297：按项目目录**重建会话绑定**后发送（CV-294 rebind 的复用版）。
       *
       * 触发场景：「选中的项目」与「当前会话」错位 —— 典型是项目被删后残留的孤儿
       * 会话（cwd 指向已不存在的目录）仍占着 `sessions.current`。此时消息会发进孤儿
       * 会话 ⇒ agent 所有画布工具报「未绑定任何 Canvas Studio 项目」，布局也回落首页
       * （2026-10-11 用户实测）。处置：按选中项目目录重建绑定，**旧会话归档**（其 cwd
       * 已不属于任何项目目录，留着只会重演同一症状）。
       */
      const rebindAndSend = async (
        project: StudioProject,
        args: Parameters<DivertConversation['sendSession']>,
      ): Promise<SubmitOutcomeLike> => {
        const before = sessionSvc.list.getSnapshot()
        const previousId = currentSessionIdOf(before)
        const previous = previousId === undefined ? undefined : before.byId[previousId]
        const staleCwd = previous?.cwd
        // 与 lobby 认领同一条坑：下面会 openSession + archiveSession，旧 composer shell
        // 被拆时必然 abort 调用方信号 —— 原样透传 ⇒ 新会话的 prompt 立刻
        // `gateway/cancelled`。见 src/send-signal.ts。
        const detachedSignal = detachCallerSignal(args[4])

        const workspace = await ctx.workspaces.create({ path: project.dir })
        const newId = await ctx.uiWorkspace.connectWorkspace(workspace.workspaceId)
        ctx.uiWorkspace.openSession(newId)
        await ctx.workspaces.rename(workspace.workspaceId, project.name)
          .catch((cause: unknown) => {
            ctx.logger.warn(`canvas-studio: rebind rename skipped: ${cause instanceof Error ? cause.message : String(cause)}`)
          })

        // 只归档「cwd 不属于任何项目」的真孤儿；若旧会话其实属于另一个项目，
        // 归档它等于把那个项目的会话摘掉 —— 不能这么做。
        const staleBelongsToSomeProject = staleCwd !== undefined
          && storeInstance.getSnapshot().projects.some((entry) => entry.dir === staleCwd)
        if (previousId !== undefined && staleCwd !== undefined && !staleBelongsToSomeProject) {
          void ctx.workspaces.archiveSession(previousId).catch(() => {})
        }

        const binding = sessionSvc.binding(newId)
        if (binding === undefined) throwError('CS-EFFECT-004', { detail: 'rebind session binding unavailable' })
        args = [binding.session, args[1], args[2], args[3], detachedSignal]
        return divertSend(args)
      }

      /**
       * 等「承载这条消息的会话 cwd」就位（有界轮询）。
       *
       * 判据是**数据**（会话 cwd），不是基线 phase。phase 只是就绪代理量：一旦它在
       * 真机上不是 `ready`（0.2.1 升级后实测 —— 门禁退化成「放行原生发送」），首句
       * 就落进 `.draft-*` 目录后**永远不成项目**：侧栏一直「还没有项目」、agent 画布
       * 工具全报「未绑定任何 Canvas Studio 项目」、布局停在首页（2026-10-22 用户原话
       * 「打完招呼还停在上一页」，会话 cwd 停在 `.draft-202610-22113327`）。
       * 路由规则见 `src/lobby-route.ts`；这里只负责拿到判定所需的 cwd。
       */
      const ROUTE_WAIT_MS = 8000
      const ROUTE_POLL_MS = 100
      /**
       * @param claimableOnly - 首页路径专用。新用户首句时 draft 落点会话还没切成
       *   current，harness 的 default-workspace 占着 current 且 cwd 非空 —— 若照单
       *   非空就返回，routeStudioSend 会拿外部目录去认领，Host 归属校验 400。传 true
       *   后只认「可认领目录」（项目目录 / draft 落点），落到外部工作区时继续轮询等
       *   ensureDraftLanding 把落点会话切成 current；超时返回 undefined → 显式
       *   undetermined（报错保草稿），绝不再撞一次必败的认领。
       */
      const waitForSessionCwd = async (
        claimableOnly: (cwd: string) => boolean = () => true,
      ): Promise<string | undefined> => {
        const deadline = Date.now() + ROUTE_WAIT_MS
        for (;;) {
          const cwd = currentSessionOf(sessionSvc.list.getSnapshot())?.cwd
          if (cwd !== undefined && cwd !== '' && claimableOnly(cwd)) return cwd
          if (Date.now() >= deadline) return undefined
          await new Promise((resolve) => { setTimeout(resolve, ROUTE_POLL_MS) })
        }
      }

      conversation.sendSession = async (...args: Parameters<DivertConversation['sendSession']>): Promise<SubmitOutcomeLike> => {
        // 聊天登录闸（用户输入那条路）：未登录 → 弹登录窗 + 立即返回 error（零发送、零副作用）。
        // 契约：宿主收到 `{ kind:'error' }` **保留草稿**（与 claimAndSend 同款），用户登录
        // 后原样再点一次发送即可（刻意不自动补发 —— 与 P2「不阻塞等待登录」的取舍一致）。
        // **必须在 claimAndSend 之前**：否则未登录会先把首页 draft 目录认领成项目，
        // 有副作用了才被拒 —— 草稿与一个空项目双输。
        if (!requireSignIn()) return { kind: 'error' }
        // 路由判定按**数据**（会话 cwd 的归属）而不是基线 phase —— phase 在真机上并
        // 不可靠，判错一次就是「首句永远成不了项目」。规则见 src/lobby-route.ts。
        const projectDirs = storeInstance.getSnapshot().projects.map((entry) => entry.dir)
        const homePinned = storeInstance.getSnapshot().homePinned
        // 首页路径只等「可认领」的 cwd：启动瞬间 current 还是 harness 的 default-workspace
        //（cwd 非空但不在 projects 根内），照旧放行会拿它认领撞 400。这里等到
        // ensureDraftLanding 把 draft 落点会话切成 current（通常几百毫秒），超时则
        // 返回 undefined → undetermined 显式保草稿，不再让用户撞必败的认领。
        const cwd = await waitForSessionCwd(
          homePinned ? (candidate) => isClaimableCwd(candidate, projectDirs) : undefined,
        )
        const route = routeStudioSend({ homePinned, cwd, projectDirs })
        // 每次发送留一行路由决策：真机上客户端日志此前完全不可见，判定错在哪一环
        //（cwd 归属 / 首页意图 / 基线未就位）只能靠猜。
        // 用 `console.info` 而不是 `ctx.logger`：后者不进 Electron 控制台（用户贴的
        // 启动日志里一条都没有），排查时等于没有 —— 2026-10-22 为此白跑两轮。
        console.info(`canvas-studio: send routed '${route}' (cwd=${cwd ?? '-'}, projects=${projectDirs.length}, homePinned=${homePinned})`)
        if (route === 'undetermined') {
          // 判不出来时**静默放行是最坏选择**：消息落进草稿会话后，agent 的画布工具
          // 全报「未绑定项目」，用户只看到一句「还没绑定项目」却不知道能怎么办。
          // 退回 error 保草稿，并把原因放到统一错误面（可见、可重试）。
          storeInstance.actions.setFailed('会话工作区还没准备好，请稍等一秒再发一次。')
          ctx.logger.warn('canvas-studio: session cwd unavailable before send; project claim skipped, the message stays in the composer')
          return { kind: 'error' }
        }
        // 首页首句（含 CV-299 的首页意图优先：homePinned 时无视残留会话映射）→ 认领
        // draft 目录为项目；`select` + `adoptWorkflow` 把布局同拍带到故事板
        //（`WORKFLOW_DEFAULT.state = 'storyboarding'`）。
        if (route === 'claim') return claimAndSend(args)

        // 项目内发送：CV-297 **会话与项目错位防护**。`resolveActiveProjectId` 优先返回
        // 手动选中的项目，而真正承载这条消息的是 `sessions.current` —— 两者可能对不上
        //（典型：项目被删后残留的孤儿会话，cwd 指向已不存在的目录）。错位时消息发进
        // 孤儿会话 ⇒ agent 所有画布工具报「未绑定任何 Canvas Studio 项目」，布局也回落
        // 首页。处置：按选中项目的目录重建会话绑定（rebindAndSend）再发，消息不丢。
        const active = resolveActiveProjectId()
        const selected = active === null
          ? undefined
          : storeInstance.getSnapshot().projects.find((entry) => entry.id === active)
        const current = currentSessionOf(sessionSvc.list.getSnapshot())
        if (selected !== undefined && current?.cwd !== undefined && current.cwd !== selected.dir) {
          return rebindAndSend(selected, args)
        }
        return divertSend(args)
      }
      // 安装成功的留痕：真机上客户端日志此前完全不可见，于是「拦截没装上」与
      // 「拦截装上了但判错分支」在日志里长得一模一样（2026-10-22 排查踩过）。
      console.info(`canvas-studio: conversation sendSession wrapped (lobby claim active, attachment divert ${attachmentDivert ? 'active' : 'unavailable'})`)
      installed = { conversation, original }
    }
    timer = setInterval(tryInstall, 500)
    tryInstall()
    return () => {
      if (timer !== null) { clearInterval(timer); timer = null }
      if (installed !== undefined) {
        installed.conversation.sendSession = installed.original
        installed = undefined
      }
    }
  }, 'canvas-studio: conversation attachment divert')

  /** 挑工作区里 updatedAt 最新的非空会话（排除 archived）；没有则 undefined。 */
  const latestResumableSession = (workspaceId: string) => {
    const workspaces = ctx.workspaces.list.getSnapshot()
    const entry = workspaces.items.find(item => item.workspaceId === workspaceId)
    if (entry === undefined) return undefined
    const sessions = sessionSvc.list.getSnapshot()
    const byId = sessions.byId
    return entry.sessionIds
      .map(id => byId[id])
      .filter((summary): summary is SessionSummary =>
        summary !== undefined
        && summary.blank !== true
        && !workspaces.archivedSessionIds.includes(summary.id))
      .sort((left, right) => right.updatedAt - left.updatedAt)[0]
  }
  /** 恢复工作区最近的非空会话（已在目标会话时是空操作）；无历史返回 false。 */
  const resumeLatestSession = (workspaceId: string): boolean => {
    const resumable = latestResumableSession(workspaceId)
    if (resumable === undefined) return false
    if (currentSessionIdOf(sessionSvc.list.getSnapshot()) !== resumable.id) ctx.uiWorkspace.openSession(resumable.id)
    return true
  }

  const syncActiveProject = (): void => {
    // REQ-005 / CV-256（§5.3）：回首页后抑制「最近 workspace → 项目」回填。
    // workspaces / sessions 任何变化都会跑这里，不短路就会把停在首页的用户
    // 立刻踢回 work 态（品牌区回首页形同虚设）。解除时机见 project-store 的
    // `select` —— 任何 projectId !== null 的选中都视作离开首页。
    if (storeInstance.getSnapshot().homePinned) return
    const id = resolveActiveProjectId()
    if (id === null) return
    if (storeInstance.getSnapshot().selectedProjectId === id) return
    storeInstance.actions.select(id)
    // CV-297：同 openProject —— workflow 提前并行拉，不等画布载完。
    void refreshWorkflow(id)
    void reloadCanvasQueued(id).then(() => flushPendingBrief(id))
  }

  // CV-064 二期：把「当前项目是否有过对话」同步进 store（三态布局判据）。
  // 判据 = 会话列表里**当前会话**的 blank 字段：blank=true 无对话；首条 prompt
  // ACCEPTED 后上游 manager 自动镜像 blank→false 进 list row（subscribe 触发），
  // 无需等 agent 响应即可立即切 work。内存态不持久化 —— 打开项目 / 会话变化
  // 时现算覆盖。会话基线未就绪（首拉 pending）时不动，避免误写 false。
  const syncHasConversation = (): void => {
    const projectId = resolveActiveProjectId()
    if (projectId === null) return
    const sessions = sessionSvc.list.getSnapshot()
    if (sessions.phase === 'pending') return
    const current = currentSessionOf(sessions)
    const has = current !== undefined && current.blank !== true
    if ((storeInstance.getSnapshot().hasConversation[projectId] ?? false) !== has) {
      storeInstance.actions.setHasConversation(projectId, has)
    }
  }

  // CV-467：会话运行活动 → 左栏六态徽标的 running 信号。判据 = 当前会话的
  // `running` 标志（ISessions 投影；test-driver 的回合判据同源字段），项目归属
  // 用 resolveActiveProjectId（画布跟随对话，同一口径）。running → idle 翻转时
  // **静默**刷一次项目列表：turn/end 刚落盘的 lastRun（done/failed/stopped）随
  // GET /projects 回来，just-done / failed 徽标立刻亮起 —— 事件驱动，不轮询。
  //
  // 2026-12-24：运行态改为**按会话 id 记账**（不再是一个全局布尔只盯当前会话）。
  // 真机事故一：4 个会话并发跑，只有最早结束的那个（当时正被打开）触发过刷新，其余
  // 3 个后台会话结束不刷新；左栏停在旧 `lastRun=running`，被读侧兜底 / 30 分钟判旧
  // 退成「空闲」暂停图标。现在任意会话 running→false（含归档消失）都会触发刷新。
  // 真机事故二（同日）：只在结束时刷新又漏了反方向 —— 上一轮落 done 后客户端刷新到
  // done，下一轮开跑（turn/start 落 running）没有刷新入口，正在执行的项目全显示绿勾。
  // 现在 running 的**两个方向**（started / finished）都触发刷新。
  const sessionRunTracker = createSessionRunTracker()
  /**
   * F3：本轮画布媒体工具的失败/成功事件（轮初清空、轮末结算）。
   * 记录归属项目 —— 轮末按它写 `turnFailures`，避免结算时选中态已漂移。
   */
  let turnToolEvents: TurnToolEvent[] = []
  let turnEventsProjectId: string | null = null
  const recordTurnToolEvent = (projectId: string, event: TurnToolEvent): void => {
    if (turnEventsProjectId !== projectId) {
      turnEventsProjectId = projectId
      turnToolEvents = []
    }
    turnToolEvents.push(event)
  }
  // 落盘是异步的（Host turn/start 与 turn/end 里 `await registry.setLastRun`）：观察到
  // running 翻转后立刻 GET /projects 可能先于落盘到达、拿到上一拍的值。故延迟一拍再拉；
  // 刷新后按期望复核（开跑 → lastRun 应为 running；结束 → lastRun 应不再是 running），
  // 没满足的项目继续挂起、短退避重试几次（只针对这些项目，不会无限重试）。
  //
  // 2026-12-24 第二次真机事故：只在「结束」刷新不够 —— turn 1 落 done 后客户端刷新到
  // done，紧接着 turn 2 开跑落 running，客户端没有开跑的刷新入口，左栏就停在旧的 done
  // （正在执行的 4 个项目全显示绿勾）。开跑与结束两个方向都要刷，见 project-status-refresh.ts。
  const PROJECT_STATUS_REFRESH_DELAY_MS = 300
  const PROJECT_STATUS_REFRESH_RETRY_DELAY_MS = 400
  const PROJECT_STATUS_REFRESH_MAX_RETRIES = 3
  let statusRefreshTimer: ReturnType<typeof setTimeout> | null = null
  let statusRefreshRetries = 0
  const pendingStatusRefresh: PendingStatusRefresh = new Map()
  const lastRunStatusOf = (projectId: string): string | undefined =>
    storeInstance.getSnapshot().projects.find(entry => entry.id === projectId)?.lastRun?.status
  const refreshPendingProjects = async (): Promise<void> => {
    const targetIds = [...pendingStatusRefresh.keys()]
    await refreshProjects({ quiet: true })
    // 2026-12-25：workflow 也是状态输入（keyframe_review / awaitingLandingAt / 落地）。
    // store.workflows 只对当前项目随工具结果刷新；后台项目的翻转要靠这里补齐 ——
    // 否则 ProjectList 的 `workflows[id] ?? project.workflow` 会拿旧 store 快照盖掉
    // 列表里的新 workflow，后台项目就看不到「待你决策」（关键帧/待落地）。
    await Promise.all(targetIds.map(id => refreshWorkflow(id)))
    const remaining = settleStatusRefresh(pendingStatusRefresh, lastRunStatusOf)
    if (remaining.length === 0 || statusRefreshRetries >= PROJECT_STATUS_REFRESH_MAX_RETRIES) {
      pendingStatusRefresh.clear()
      statusRefreshRetries = 0
      return
    }
    statusRefreshRetries += 1
    statusRefreshTimer = setTimeout(() => {
      statusRefreshTimer = null
      void refreshPendingProjects()
    }, PROJECT_STATUS_REFRESH_RETRY_DELAY_MS)
  }
  /**
   * 任意会话的 running 翻转（不限于当前打开）→ 去抖后静默拉一次项目列表，让 lastRun
   * 的最新事实落进 store：开跑 = running（点亮执行中），结束 = done/failed/stopped。
   */
  const scheduleProjectStatusRefresh = (sessionIds: readonly string[], direction: 'started' | 'finished'): void => {
    const sessions = sessionSvc.list.getSnapshot()
    const projects = storeInstance.getSnapshot().projects
    const target = new Set(sessionIds)
    const projectIds: string[] = []
    for (const session of Object.values(sessions.byId)) {
      if (!target.has(session.id)) continue
      const project = projects.find(entry => entry.dir === session.cwd)
      if (project !== undefined) projectIds.push(project.id)
    }
    if (projectIds.length === 0) return
    recordStatusRefresh(pendingStatusRefresh, direction, projectIds)
    statusRefreshRetries = 0
    if (statusRefreshTimer !== null) clearTimeout(statusRefreshTimer)
    statusRefreshTimer = setTimeout(() => {
      statusRefreshTimer = null
      void refreshPendingProjects()
    }, PROJECT_STATUS_REFRESH_DELAY_MS)
  }
  const syncSessionActivity = (): void => {
    const projectId = resolveActiveProjectId()
    const sessions = sessionSvc.list.getSnapshot()
    if (sessions.phase === 'pending') return
    const current = projectId === null ? undefined : currentSessionOf(sessions)
    const running = current?.running === true
    storeInstance.actions.setSessionActivity(projectId, running)
    const change = sessionRunTracker.update(Object.values(sessions.byId))
    const currentId = current?.id
    const currentStarted = currentId !== undefined && change.started.includes(currentId)
    const currentFinished = currentId !== undefined && change.finished.includes(currentId)
    // F3：轮初清空累计（客户端拿不到 turn/end，当前会话 `running true→false` 就是轮末）。
    if (currentStarted) {
      turnToolEvents = []
      turnEventsProjectId = projectId
      // CV-528：下一轮对话开始时清 —— 只兜底移除可能残留的 agent 失败占位（`pending-*`）；
      // 用户自己操作的现有节点红卡**保留**（有心理预期，报红后才知道后续怎么操作），
      // 只清掉上一轮的失败汇总条（不留旧结论挂在新一轮上）。
      if (projectId !== null) {
        storeInstance.actions.clearFailedPlaceholders(projectId)
        storeInstance.actions.setTurnFailures(projectId, null)
      }
    }
    if (currentFinished) {
      const summaryProjectId = turnEventsProjectId ?? projectId
      if (summaryProjectId !== null) {
        const summary = summarizeTurnFailures(turnToolEvents)
        const failed = summary.healed + summary.agentPending + summary.needsUser + summary.terminal + summary.unknown
        // 无失败 = 清掉上一轮结论，避免旧提示挂在新一轮上。
        storeInstance.actions.setTurnFailures(summaryProjectId, failed > 0 ? summary : null)
      }
      turnToolEvents = []
      turnEventsProjectId = null
    }
    if (change.finished.length > 0) scheduleProjectStatusRefresh(change.finished, 'finished')
    if (change.started.length > 0) scheduleProjectStatusRefresh(change.started, 'started')
  }

  // ── REQ-005 v1.3（变体 A）：首页 draft 落点 ────────────────────────────────  // 首页 = projectId === null，宿主卡的发送/附件都要落到一个真实 workspace/会话
  // （无会话时 composer 是 inert 的「选择工作区」占位，sendSession 根本不会触发）。
  // 落点 = Host 端 draft 目录（projects/.draft-<yyyyMM>，不在 registry）绑定的
  // workspace + blank 会话：宿主卡呈活跃 hero，插件侧仍是 lobby 态。用户发送的
  // 瞬间由 sendSession 拦截分支把该目录认领为项目（见 DivertConversation）。
  /** in-flight 去重：goHome 与启动订阅可能同拍触发，落点动作只跑一份。 */
  let draftLanding: Promise<void> | null = null
  /**
   * 本次运行是否已成功绑过一次落点（CV-260）。
   *
   * 首个落点**不看短路**，一定重跑 workspace.create + connectWorkspace/openSession：
   * 宿主把会话踢出 workspace membership 之后，会话的 cwd 只剩空串，chipTitle 变
   * undefined，首页就卡在 inert 的「选择一个工作区开始」；此时即便目录被 mkdir
   * 重建，会话也不会自己回到 membership 里 —— 只有重新绑一次才救得回来。
   * workspace 按 path 复用，会话由 draftSessionId / blank 复用兜底，代价约等于零；
   * 此后的订阅重复触发走短路，保持「零成本」。
   */
  let landedThisRun = false
  /**
   * 本次运行绑过的 draft 会话 id（2026-12-18 真机会话风暴修复）。
   *
   * `uiWorkspace.startSession()` 在当前 harness 里**每次都 `sessions.create`**（不复用
   * blank），且每次 `beginNavigation()` 都会 abort 上一次导航。订阅 → 落点 →
   * startSession → 新会话 → 订阅 构成正反馈：真机 25 秒建了 1062 个空白会话，
   * 输入框被反复拆掉（用户文字消失），current 始终没切到 draft 目录，首句
   * 等 8s 后只能判 `undetermined` 报「会话工作区还没准备好」。记住 id 后只 open
   * 不新建，从源头掐断风暴。
   */
  let draftSessionId: SessionSummary['id'] | undefined
  /**
   * @param force - 认领失败（draft 目录被别的窗口认领成项目）后的强制重建：
   *   跳过「当前会话已绑目录」短路，重新向 Host 要目录（已认领的会被顺延成
   *   `.draft-YYYYMM-2`）并切会话，用户草稿保留、再点发送即落在新目录上。
   */
  const ensureDraftLanding = (force = false): Promise<void> => {
    if (draftLanding !== null) return draftLanding
    draftLanding = (async () => {
      try {
        const dir = await ensureStudioDraftDir()
        // 当前会话已绑 draft 目录 → 落点就绪（幂等短路，订阅重复触发零成本）。
        if (!force && landedThisRun) {
          const sessions = sessionSvc.list.getSnapshot()
          const current = currentSessionOf(sessions)
          if (current !== undefined && current.cwd === dir) return
        }
        // workspace.create 按 path 幂等复用既有注册（openProject 同款）。
        const workspace = await ctx.workspaces.create({ path: dir })
        // 强制重建（换根 / 认领失败）时旧会话的 cwd 已失效，不能复用。
        if (force) draftSessionId = undefined
        const knownId = draftSessionId
        const known = knownId === undefined
          ? undefined
          : sessionSvc.list.getSnapshot().byId[knownId]
        const reusable = !force && knownId !== undefined && known !== undefined && known.cwd === dir
        // connectWorkspace 走 createInWorkspace（复用 blank / 必要时新建），且**不**
        // 调 beginNavigation；openSession 直接 replaceMain 提交 current。两步都可
        // await —— 返回时 current.cwd 已指向 draft 目录，首句认领不再扑空。
        const sessionId = reusable && knownId !== undefined
          ? knownId
          : await ctx.uiWorkspace.connectWorkspace(workspace.workspaceId)
        draftSessionId = sessionId
        ctx.uiWorkspace.openSession(sessionId)
        landedThisRun = true
      } catch (cause) {
        // 落点失败 = 首页宿主卡只剩 inert 占位（不崩、不阻塞回首页动作本身），
        // 错误进统一错误面；用户重进首页时订阅会再次触发本函数。
        failWith(cause, '首页准备失败')
      } finally {
        draftLanding = null
      }
    })()
    return draftLanding
  }
  /**
   * 启动/会话变化路径的落点守卫：基线就绪、无手动选中，且（首页意图 homePinned
   * 或当前会话确实不映射任何项目）才建落点。避免「基线未就绪的瞬间」误建 draft。
   */
  const maybeDraftLanding = (): void => {
    if (ctx.workspaces.list.getSnapshot().phase !== 'ready') return
    if (sessionSvc.list.getSnapshot().phase === 'pending') return
    if (storeInstance.getSnapshot().selectedProjectId !== null) return
    if (storeInstance.getSnapshot().homePinned || resolveActiveProjectId() === null) {
      void ensureDraftLanding()
    }
  }

  /**
   * 重拉项目注册表进 store（含效果测试半成品清扫）。原在 inject 闭包内，v1.3
   * 起 lobby 认领拦截分支（apply 顶层的 DivertConversation wrapper）也用它，
   * 词法上必须可见，提升到顶层；inject 回调与认领分支共用同一份。
   *
   * CV-467：`options.quiet` —— 后台刷新（会话 running→idle 翻转时拉新 lastRun）
   * 不落 `loading` 相：列表闪一次骨架会读成「项目丢了」，徽标更新必须是无感的。
   */
  const refreshProjects = async (options: { quiet?: boolean } = {}): Promise<void> => {
    if (options.quiet !== true) storeInstance.actions.setPhase('loading')
    try {
      let projects = await listStudioProjects()
      // 效果测试半成品清扫（2026-09-02）：自动化测试中途退出会留下「有注册
      // 记录、无 canvas.json」的空项目（画布文件首次保存才创建）。这类项目
      // 必然没有任何产物，自动删除防残留污染轮次号自增。只清匹配命名规范
      // 的效果验证项目，绝不碰用户手建的项目。
      // 保护窗口：创建时间 10 分钟内的项目一律跳过——本轮编排刚建的项目
      // 在首个节点落盘前必然是空的，不能被自己的清扫误删（竞态实录：
      // createStudioProject → refreshProjects 清扫 → openProject ENOENT）。
      const STALE_GRACE_MS = 10 * 60_000
      const createdMs = (p: { createdAt: string }): number => {
        const t = Date.parse(p.createdAt)
        return Number.isFinite(t) ? t : 0
      }
      const stale = projects.filter((p) => /^效果验证-R\d+-/.test(p.name)
        && Date.now() - createdMs(p) > STALE_GRACE_MS)
      const staleChecks = await Promise.all(stale.map(async (p) => ({
        project: p,
        // readCanvas 对缺失/损坏的 canvas.json 返回空节点表（不抛错）——
        // 空 nodes 即「从未有任何产物落盘」。
        empty: await loadStudioCanvas(p.id).then((doc) => doc.nodes.length === 0).catch(() => false),
      })))
      for (const { project, empty } of staleChecks) {
        if (!empty) continue
        try {
          await deleteStudioProject(project.id)
          const bound = ctx.workspaces.list.getSnapshot().items.find(item => item.path === project.dir)
          if (bound !== undefined) await ctx.workspaces.delete(bound.workspaceId)
        } catch { /* 清扫失败不阻塞启动，下轮再清 */ }
      }
      if (staleChecks.some(({ empty }) => empty)) {
        projects = await listStudioProjects()
      }
      storeInstance.actions.setLoaded(projects)
      // CV-091：分组元信息与项目同源于 Host 注册表，一并载入（失败不阻塞项目列表）。
      try {
        storeInstance.actions.setGroups(await listStudioGroups())
      } catch {
        /* 分组加载失败不阻塞项目列表 */
      }
      // 项目列表就绪后，对齐一次「当前 workspace → 项目」选中态。
      syncActiveProject()
    } catch (cause) {
      failWith(cause, '项目列表加载失败')
    }
  }
  /**
   * E11 判据：Host 撞名拒绝（`projects.ts` create/createClaimingDir → `CS-USER-ERR` +
   * `项目名已存在: xxx` 的中文 message）。`catalog.ts` 的 userMessage 是
   * `{message}` 原样透传，所以这里按码 + 前缀双条件判定，不裸猜中文文案。
   */
  const isDuplicateProjectName = (cause: unknown): boolean =>
    cause instanceof StudioApiError
    && cause.code === 'CS-USER-ERR'
    && cause.message.startsWith('项目名已存在')

  // 验收反馈 2026-08-25「启动后历史对话不显示，点一下项目才出现」：上游的初始
  // 选择策略只恢复最近工作区的**空白**会话（connectWorkspace 复用 blank），项目
  // 已有历史时表现为打开客户端只见空对话 Hero。这里做一次性启动对齐 —— 会话/
  // 工作区基线就绪后，若当前会话缺失或为空白，就恢复该项目工作区最近的非空会话。
  // 仅此一次：用户之后主动新建的空白会话不会被强行跳走。
  let startupSessionAligned = false
  const alignStartupSession = (): void => {
    if (startupSessionAligned) return
    const workspaces = ctx.workspaces.list.getSnapshot()
    if (workspaces.phase !== 'ready') return
    const sessions = sessionSvc.list.getSnapshot()
    // 会话基线未就绪（首拉未完成）时再等一拍，避免误判「无历史」。
    if (sessions.phase === 'pending') return
    startupSessionAligned = true
    // 0.2.1：`recentWorkspaceId` 已删除 —— 由最近非空会话反推它所属 workspace。
    const latest = recentSessionOf(sessions)
    const recentId = latest === undefined
      ? undefined
      : workspaces.items.find((item) => item.sessionIds.includes(latest.id))?.workspaceId
    if (recentId === undefined) return
    const current = currentSessionOf(sessions)
    // 上游已恢复真实历史（非空会话）则不干预。
    if (current !== undefined && current.blank !== true) return
    const resumable = latestResumableSession(recentId)
    if (resumable !== undefined && currentSessionIdOf(sessions) !== resumable.id) {
      // CV-297：**孤儿会话不恢复** —— cwd 不属于任何已登记项目目录（项目被删后残留）。
      // 只跳过、不归档不删除：首页落点会话的 cwd 同样不在项目目录集合里，误归档会把
      // 首页的会话摘掉。跳过后 UI 停在空 Hero，用户重发即走认领链路建新项目。
      const cwd = sessions.byId[resumable.id]?.cwd
      const orphan = cwd === undefined
        || !storeInstance.getSnapshot().projects.some((entry) => entry.dir === cwd)
      if (!orphan) ctx.uiWorkspace.openSession(resumable.id)
    }
  }

  // 验收反馈（2026-08-24）：占位节点可能因 tool/result 事件丢失而永远
  // 「生成中」。每个占位放置时起一个宽限超时器（比 Host 侧最长视频超时
  // 600s 更宽）；正常结算后画布重载会整体替换节点，迟到的触发是空操作。
  //
  // CV-220 修正：这个截止**只用来兜「事件丢失」**（没有任何生成在跑却停在
  // 「生成中」）。原先它从占位落地起无条件计时，而 `DRAMA_TIMEOUT_MS.video = 600s`
  // 只留 60s 余量 —— 一旦有请求排队（后端同步单任务，还被他人占用），排在后面的
  // 占位就会在「还没轮到」时被判「生成超时」。所以计时器改为可重起，队列非空
  // 期间由 `pollGenerationQueue` 不断顺延（见下方）。
  // 后端 0.5.0 视频改异步 + 放开连续提交多镜头：Host 侧整体超时 40min，占位
  // 截止必须**严格大于**它（最后一个任务要等完整条队列），42min 成对调整。
  const PENDING_TIMEOUT_MS = 2_520_000
  const pendingTimers = new Map<string, { projectId: string; timer: ReturnType<typeof setTimeout> }>()
  // 2026-10-23：在飞的 render_composition 工具调用（runId 集合）。
  // 为什么需要它：宿主建单发生在工具调用的校验/素材探测**之后**（可达几十秒），
  // 轮询最早几拍必然扑空 —— 老代码一扑空就永久停表，之后建好的工单没人认领，
  // 白等到 CS-RENDER-TIMEOUT（真机 11 连败的客户端半边根因）。现在「在飞 > 0」
  // 期间扑空只等待；计数清零（工具成功/失败/取消/占位兜底超时）才允许收表。
  const inflightRenderRuns = new Set<string>()
  /** 清理一个在飞渲染调用；归零且本端没在真渲 ⇒ 停轮询（收工唯一入口的另一半）。 */
  const releaseRenderRun = (runId: string): void => {
    if (!inflightRenderRuns.delete(runId)) return
    if (inflightRenderRuns.size === 0 && activeRender === null) stopRenderPoll()
  }
  const clearPendingTimer = (runId: string): void => {
    const entry = pendingTimers.get(runId)
    if (entry !== undefined) {
      clearTimeout(entry.timer)
      pendingTimers.delete(runId)
    }
  }
  /** 起 / 重起某个占位的结算上限（唯一实现——顺延也走它，避免两处计时口径分叉）。 */
  const armPendingTimer = (projectId: string, runId: string): void => {
    const existing = pendingTimers.get(runId)
    if (existing !== undefined) clearTimeout(existing.timer)
    pendingTimers.set(runId, {
      projectId,
      timer: setTimeout(() => {
        pendingTimers.delete(runId)
        // 占位兜底超时也要放掉在飞渲染计数（事件丢失时它是最后的收表机会）。
        releaseRenderRun(runId)
        // CV-528：占位超时不再标红 —— 直接清理占位（agent 自动生成的节点失败不留红框）。
        storeInstance.actions.removePendingByRunId(projectId, runId)
        ctx.logger.info(nodeFailureEvent({ state: 'suppressed', reason: 'agent-auto', runId, projectId }))
      }, PENDING_TIMEOUT_MS),
    })
  }

  // CV-220：生成队列轮询。**只在有生成在飞时才跑**（空闲即停 ⇒ 零后台流量）。
  // 两个用途：① 把「排队全景」写进 store 供遮罩显示；② 队列非空期间顺延占位的
  // 结算上限 —— 排队等待是我们自己造成的确定性等待，把它算进「超时」就是误报。
  const QUEUE_POLL_MS = 2000
  let queuePoll: ReturnType<typeof setInterval> | null = null
  /**
   * 客户端发起的生成在飞数量（节点重试 / 一键重出）。
   *
   * 为什么不能只看 `pendingTimers`：重试走的是**真实节点**（`isLoading` 置真），
   * 不起占位计时器；而重试正是客户端侧最容易造成并发的入口 —— 漏掉它就等于
   * 在「自己造成的排队」这一半场景里完全没对齐。
   */
  let clientGenerations = 0
  /**
   * Host 正在恢复轮询的 Drama 异步任务数（上一次快照值）。
   * 后端 0.5.0：客户端重启前提交的视频任务由 Host 从 jobs.json 续查——客户端
   * 重启后没有对应的 pendingTimers / 在飞请求，需要靠这个计数维持轮询，
   * 并在计数下降（一个任务结算完成）时重载画布让产物现身。
   */
  let lastResumedJobs = 0
  const queuePollNeeded = (): boolean => pendingTimers.size > 0 || clientGenerations > 0 || lastResumedJobs > 0
  const stopQueuePoll = (): void => {
    if (queuePoll === null) return
    clearInterval(queuePoll)
    queuePoll = null
    storeInstance.actions.setGenerationQueue(null)
  }
  const pollGenerationQueue = async (): Promise<void> => {
    const snapshot = await fetchStudioGenerateQueue()
    const resumed = snapshot?.resumedJobs ?? 0
    // 计数下降 = 有恢复任务结算完成：产物已落盘，重载画布让它现身（恢复路径
    // 没有 tool/result 事件，画布重载是它唯一的结算通知渠道）。必须在
    // queuePollNeeded 早退**之前**做——最后一个任务结算时轮询恰好要停。
    const resumedSettled = lastResumedJobs > resumed
    lastResumedJobs = resumed
    if (resumedSettled) {
      const projectId = resolveActiveProjectId()
      // reloadCanvasQueued：与 tool/result 的结算同一重载通道（排队执行，避免与保存交错）。
      if (projectId !== null) void reloadCanvasQueued(projectId).then(() => flushPendingBrief(projectId))
    }
    // 没有生成在飞 ⇒ 收工（同时清掉痕量，避免残留一行「排队中」）。
    if (!queuePollNeeded()) {
      stopQueuePoll()
      // CV-358：这一次生成彻底结束（无在飞请求、无恢复任务）⇒ 扣费可能刚落账。
      // 为什么挂这里而不是 `callDrama` 的 finally：那一步只是释放出队槽位，服务端
      // 还没结算；「队列彻底空闲」才是我们这边唯一可靠的结束信号。
      // （内部还会 6s 后复检一次，兜住异步结算。）
      refreshCreditsAfterGeneration()
      // 同一时刻把「还没对上号」的节点实扣重新问一遍：服务端的 commit 通常在这
      // 个窗口里落库，晚一次就问不到当笔的数（要等用户再打开详情）。
      invalidateSpendCache()
      return
    }
    const state = generationQueueStateOf(snapshot)
    storeInstance.actions.setGenerationQueue(state)
    if (state === null) return
    // 队列还有活 ⇒ 重起全部占位的计时器（等价于「排队时间不计入截止」）。
    for (const [runId, entry] of pendingTimers) armPendingTimer(entry.projectId, runId)
  }
  const ensureQueuePoll = (): void => {
    if (queuePoll !== null) return
    queuePoll = setInterval(() => { void pollGenerationQueue() }, QUEUE_POLL_MS)
  }
  /** 包住一次客户端发起的生成：进出各记一次，并保证轮询在这段时间里是活的。 */
  const trackClientGeneration = async <T>(run: () => Promise<T>): Promise<T> => {
    clientGenerations += 1
    ensureQueuePoll()
    try {
      return await run()
    } finally {
      clientGenerations -= 1
      if (!queuePollNeeded()) stopQueuePoll()
    }
  }

  // REQ-034 · B3：route B（CSR）渲染工单轮询。**只在有 `render_composition` 调用在飞时跑**
  //（与生成队列轮询同一「空闲即停」纪律，零后台流量）。宿主建单后本端取单 →
  // 用 `@remotion/web-renderer` 在渲染进程里出片 → 回写字节；出片失败 / 被撤单则撤单。
  const RENDER_POLL_MS = 1000
  /** CV-373：取单后的报活心跳间隔 —— 宿主 claim-stall（20s）按「最后一次活性证据」计死线。 */
  const CLIENT_LIVENESS_PING_MS = 5_000
  let renderPoll: ReturnType<typeof setInterval> | null = null
  let activeRender: { jobId: string; controller: AbortController } | null = null
  /**
   * CV-334 · B3.3：正在等用户做决定的渲染工单 id。
   *
   * 为什么需要它：预览是**异步等待人**的过程（可能几十秒），而轮询每 1s 一拍 ——
   * 没有这个标记就会每拍都重新弹一次预览。有它则同一单在用户决定前只弹一次。
   */
  let previewingJobId: string | null = null
  /** CV-373：当前挂起的预览闸门（jobId → 同一个决定 Promise）。轮询下一拍重入时原地等它，而不是跳过闸门开渲。 */
  let pendingPreviewGate: { jobId: string; promise: Promise<boolean> } | null = null
  /** 收工：停轮询 + 中断在飞渲染（宿主侧的工单由它自己结算 / 撤回）。 */
  const stopRenderPoll = (): void => {
    if (renderPoll !== null) {
      clearInterval(renderPoll)
      renderPoll = null
    }
    activeRender?.controller.abort()
    activeRender = null
  }
  /** 「在飞但项目没同步出来」只告警一次（连续告警每秒刷屏，没有增量信息）。 */
  let warnedRenderPollNoProject = false
  /** 取一次待渲染工单并渲染。同单只渲染一次；单消失即收工。 */
  const pollRenderJob = async (): Promise<void> => {
    const projectId = resolveActiveProjectId()
    let job: PendingStudioRenderJob | null = null
    let mirrorRunning: { jobId: string; progress: number } | null = null
    if (projectId !== null) {
      try {
        job = await fetchPendingStudioRenderJob(projectId)
      } catch {
        return // 网络抖动：下一拍再试（轮询本身就是重试）
      }
      if (job === null) {
        // 本页没有单的两种情况：① 工单已结算（宿主已渲完 / 超时 / 被撤单）；
        // ② **这条单归隐藏窗口渲**（REQ-034 O-06，`pending` 按 owner 过滤）。
        // ② 时角标不能凭空消失 —— 用队列观测面把隐藏窗口的进度镜像过来，
        // 否则用户看到的是「点完渲染什么都没发生」，比切换执行者之前更差。
        const mirror = await fetchStudioRenderJobViews(projectId).catch(() => [])
        const running = mirror.find((view) => view.state === 'rendering' || view.state === 'queued')
        if (running !== undefined) mirrorRunning = { jobId: running.jobId, progress: running.progress }
        // CV-373：僵尸弹窗拆除 —— 单没了（被看门狗/超时/撤单结算）而预览闸门还挂着。
        // 旧实现什么都不做：agent 已收到结算继续干活，用户还对着一个点了也没用的面板。
        // 镜像正在渲这张单（滞留改派接管）则**不动** —— 用户还能看到进度，弹窗等接管单
        // 结算（接管本就不该发生：闸门挂起期间页面每 5s 报活，claim-stall 不会触发）。
        if (pendingPreviewGate !== null && pendingPreviewGate.jobId !== mirrorRunning?.jobId) {
          const { abortRenderPreview } = await import('./render-preview.js')
          if (abortRenderPreview()) pendingPreviewGate = null
        }
      }
    } else if (!warnedRenderPollNoProject && inflightRenderRuns.size > 0) {
      warnedRenderPollNoProject = true
      ctx.logger.warn('canvas-studio: render_composition 在飞但画布页还没有选中项目 —— 轮询保持等待（项目同步出来后自动开始取单）')
    }
    // 拍内决策收口在纯函数 `decideRenderPollStep`（tests/render-poll-gate.test.mjs）：
    // 修复前这里的口径是「没单 ⇒ 立刻停表」，而宿主建单晚于本函数最早几拍 ——
    // 一扑空就永久停表，之后建好的工单没人认领（真机 11 连败的客户端半边根因）。
    const step = decideRenderPollStep({
      hasProjectId: projectId !== null,
      jobFound: job !== null,
      mirrorRunning: mirrorRunning !== null,
      renderRunsInFlight: inflightRenderRuns.size,
    })
    if (step === 'claim' && job !== null) {
      await renderClaimedJob(job)
      return
    }
    if (step === 'mirror' && mirrorRunning !== null) {
      setRenderProgress(mirrorRunning.jobId, mirrorRunning.progress)
      return // 继续轮询：镜像要跟着隐藏窗口的进度走
    }
    clearRenderProgress()
    if (step === 'stop') stopRenderPoll()
  }
  /** 对一张已 claim 的工单执行渲染（预览闸门 + 执行器 + 收尾）。 */
  const renderClaimedJob = async (job: PendingStudioRenderJob): Promise<void> => {
    if (activeRender?.jobId === job.jobId) return // 同一单仍在渲染：等它回写
    // CV-373：取单即报活（progress=0 心跳，5s 一拍，finally 清表）。warmup（首帧前
    // ~80s）与预览闸门等人的期间宿主 claim-stall 看门狗只看「最后一次活性证据」——
    // 不报活就会在 20s 被判死/改派（2026-10-25 会话 9 渲 7 死的根因）。
    const liveness = setInterval(() => {
      void reportStudioRenderProgress(job.jobId, 0).catch(() => {})
    }, CLIENT_LIVENESS_PING_MS)
    // CV-334 · B3.3：**渲染前只读预览**闸门 —— 取到单先让人看一眼画面，确认后才真渲染。
    //
    // 为什么要拦：这是一道 10 分钟量级的工单（宿主 `RENDER_JOB_TIMEOUT_MS`），盲等一次
    // 的成本太高；预览面板消费的是**同一份 manifest 与同一套组件**，所见即所得。
    // 用户取消时**主动撤单**（不等超时）—— 让等待中的工具调用立刻结算，agent 马上知道
    // 是"用户不要这条片"，而不是干等十分钟后报超时。
    //
    // 三期 W5-3：`draft` 档**跳过**闸门 —— 它本身就是「快速看个大概」的那一档
    //（半分辨率 / 低码率 / 10s 关键帧间隔），再让人等一轮预览，等于把省下的时间还回去。
    // CV-373：探针渲染（`probe`）同样跳过 —— 诊断渲弹「帧 3/9」只会让用户误以为成片好了。
    let approved = true
    const skipPreview = job.quality === 'draft' || job.probe === true
    if (!skipPreview) {
      try {
        if (pendingPreviewGate !== null && pendingPreviewGate.jobId === job.jobId) {
          // CV-373：轮询下一拍又进了同一单 —— 闸门已挂起，**原地等同一个决定**。
          // 旧实现在这里直接跳过整个闸门块落到开渲 ⇒「弹窗底下照渲」，闸门形同虚设。
          approved = await pendingPreviewGate.promise
          if (pendingPreviewGate.jobId === job.jobId) pendingPreviewGate = null
        } else if (previewingJobId !== job.jobId) {
          previewingJobId = job.jobId
          const { requestRenderPreview } = await import('./render-preview.js')
          const promise = requestRenderPreview(job.jobId, job.manifest)
          pendingPreviewGate = { jobId: job.jobId, promise }
          approved = await promise
          if (pendingPreviewGate.jobId === job.jobId) pendingPreviewGate = null
        }
      } catch {
        // 预览模块异常 / 面板未挂载（`requestRenderPreview` 在无订阅者时本来就放行）：
        // 一律放行。绝不能因为"预览坏了"把渲染路径卡死。
        approved = true
        if (pendingPreviewGate !== null) pendingPreviewGate = null
      }
    }
    // CV-373：同拍双进保险 —— 两拍都在等同一个闸门 Promise 时会先后醒来，
    // 先到者已开渲（activeRender 已置），后来者在这里退场，绝不二连渲。
    if (activeRender?.jobId === job.jobId) {
      clearInterval(liveness)
      return
    }
    if (!approved) {
      previewingJobId = null
      if (pendingPreviewGate?.jobId === job.jobId) pendingPreviewGate = null
      stopRenderPoll()
      clearInterval(liveness)
      void cancelStudioRenderJob(job.jobId, false, '用户在渲染前预览里取消了本次成片').catch(() => {})
      return
    }
    activeRender?.controller.abort()
    const controller = new AbortController()
    activeRender = { jobId: job.jobId, controller }
    try {
      // REQ-034 · O-06：协议（渲染 → 抽帧 → 成片 → 失败撤单）收敛在
      // `render-job-executor.ts`，与隐藏窗口共用一份实现；这里只管画布页自己的策略：
      // 本地进度写 store、预览闸门、收工清角标。
      //
      // 进度：CSR 的 `onProgress` 是逐帧回调（一秒几十次）⇒ 本地按原样写 store（便宜），
      // 宿主上报由执行器按 3% 台阶节流（避免把本机回环打爆）。
      // 重试：只对 `encode` 类失败重试（见 `classifyRenderFailure` 的判据），几何/契约类
      // 失败重试必然还失败，白烧一倍时间 —— 这条也在执行器里。
      const { executeRenderJob } = await import('./render-job-executor.js')
      await executeRenderJob({
        job,
        signal: controller.signal,
        onProgress: (progress) => { setRenderProgress(job.jobId, progress) },
      })
    } catch (cause) {
      if (controller.signal.aborted) return
      const reason = cause instanceof Error ? cause.message : String(cause)
      // 走到这里的都是「执行器自己都没起来」的异常（动态 import 失败等）：
      // 仍要撤单，让等待中的工具调用立刻结算而非干等超时。执行器内部失败已撤过单。
      void cancelStudioRenderJob(job.jobId, true, reason).catch(() => {})
    } finally {
      clearInterval(liveness) // CV-373：报活心跳随渲染收工停表
      if (activeRender?.jobId === job.jobId) activeRender = null
      // 1b：收工（成功 / 失败 / 中断）一律清进度条 —— 留着会挂一条永不消失的假进度。
      clearRenderProgress(job.jobId)
      // CV-334 · B3.3：渲染收工（成功 / 失败 / 中断）后清掉预览标记 —— 否则同一 jobId
      // 重新出现在待渲染队列里时会跳过预览。
      if (previewingJobId === job.jobId) previewingJobId = null
      // CV-373：闸门注册也要清 —— 防止已结算的 gate 残留进僵尸弹窗判定。
      if (pendingPreviewGate?.jobId === job.jobId) pendingPreviewGate = null
    }
  }
  const ensureRenderPoll = (): void => {
    if (renderPoll !== null) return
    warnedRenderPollNoProject = false
    renderPoll = setInterval(() => { void pollRenderJob() }, RENDER_POLL_MS)
    void pollRenderJob() // 立即探一拍：工具调用刚发出时宿主可能已建好单
  }

  // P7：创作工作流（审批门禁 + 执行模式）。打开项目时随画布一起载入；批准 /
  // 驳回 / 切模式走 Host workflow 路由，成功后同步进 store 驱动审批条显隐。
  const refreshWorkflow = async (projectId: string): Promise<void> => {    try {
      storeInstance.actions.setWorkflow(projectId, await getStudioWorkflow(projectId))
    } catch {
      /* 工作流读取失败静默：审批条按默认（隐藏）处理 */
    }
  }
  const applyWorkflowAction = async (
    projectId: string,
    action: 'reject_keyframes',
  ): Promise<void> => {
    const workflow = await postStudioWorkflowAction(projectId, action)
    storeInstance.actions.setWorkflow(projectId, workflow)
  }
  /**
   * 聊天发送的**唯一实现**（2026-10-15 需求：未登录不得给 LLM 发消息）。
   *
   * 为什么收敛成一个函数而不是「在每个调用点各挂一次闸」：散点式挂闸必然漏
   *（`wakeAgent` 与效果测试走的是 `conversation.send`，与用户输入的
   * `conversation.sendSession` 是**两个**方法 —— 只在 facade 上挂闸，这两条照样发得出去）。
   * 收敛后「新增发送路径」不再需要记得挂闸：拿不到这个函数就发不出消息；守卫
   * `tests/auth-entry-gate.test.mjs` 钉住「全仓不得直调 `conversation.send(`」。
   *
   * 未登录 → `requireSignIn()` 弹登录窗 + 抛 `CS-AUTH-001`（**零发送**）。
   * 返回 `false` = 当前会话取不到 conversation face（**不是**登录问题：调用方按
   * 自身语义收口 —— `wakeAgent` 静默、效果测试抛 `CS-EFFECT-004`）。
   *
   * `conversation` 服务的 `send` 是「按调用方 scope 寻址」的 —— 在根上下文调用会
   * 直接抛错（service.d.ts：`Resolve the caller scope's session face or throw on root
   * contexts`），所以必须先取会话 scope 再取服务（ui-commands 的官方写法）。
   */
  const sendChatText = async (sessionId: string, text: string): Promise<boolean> => {
    if (!requireSignIn()) throwError(AUTH_REQUIRED_CODE, { detail: 'chat send blocked: not signed in' })
    // 效果测试驱动器回的是裸 string（它从会话列表里取到 id 后不持有品牌类型）；
    // 这里收敛成品牌类型，避免把 cast 散到各调用点。
    const scoped = sessionSvc.scope(sessionId as SessionSummary['id'])
    const conversation = scoped?.get('conversation')
    if (conversation === undefined) return false
    await conversation.send(text)
    return true
  }
  // O1 自动唤醒：审批动作落库后，自动向当前会话发送一条提示词唤醒 agent 继续。
  // 先落 workflow 状态、再 send —— 否则 agent 醒来时门禁仍是旧状态会误判。
  // conversation 服务按当前 scope 寻址，send 发到当前项目绑定的会话。
  // 发消息一律经 `sendChatText`（内含聊天登录闸）；取不到会话就静默 —— 用户仍可
  // 手动在对话框里发送。
  const wakeAgent = (text: string, targetSessionId?: string): void => {
    const sessionId = targetSessionId ?? currentSessionIdOf(sessionSvc.list.getSnapshot())
    if (sessionId === undefined) return
    void sendChatText(sessionId, text).catch(() => {})
  }
  // REQ-022：approveStoryboard / rejectStoryboard / approveScreenplay /
  // rejectScreenplay 随剧本门与分镜门删除 —— 阶段一终点改为覆盖层「确认落地」。
  const confirmKeyframes = async (projectId: string): Promise<void> => {
    const workflow = await postStudioWorkflowAction(projectId, 'confirm_keyframes')
    storeInstance.actions.setWorkflow(projectId, workflow)
    wakeAgent('继续')
  }
  /**
   * CV-051：打回关键帧。
   *
   * 此前关键帧阶段只有「确认」没有「打回」—— 整体不满意时用户只能逐张右键重做
   * （AI 全程不知情，重出完还得手工再确认一次），或者去对话里说一句（没有任何
   * 状态机响应）。复用分镜审批条的意见框：填了就定向转述，留空只发通用重做指令。
   *
   * 状态与「确认」同样回 `executing`：`image_generate` 在 `keyframe_review` 下被
   * 门禁拦死（PRODUCING_TOOLS），不解除等待 agent 一步都动不了。
   */
  const rejectKeyframes = async (projectId: string, feedback?: string): Promise<void> => {
    await applyWorkflowAction(projectId, 'reject_keyframes')
    const trimmed = feedback?.trim()
    wakeAgent(trimmed !== undefined && trimmed.length > 0
      ? `关键帧已打回，请按以下意见重出后重新提交确认：${trimmed}`
      : '关键帧已打回，请按我的意见重出关键帧并重新提交确认')
  }
  /**
   * REQ-022：确认落地 —— 覆盖层里的按钮走这条。
   *
   * Host 侧一次做完「三层校验 → 固化 final → seed 写画布 → 状态推 executing」，
   * 所以客户端只需要**重新拉两份真相**：画布（多了一批 seed 节点）与工作流
   * （state 已变）。两份都走既有通道（`reloadCanvasQueued` 排队避让保存、
   * `refreshWorkflow` 与审批动作同源），不新开刷新路径。
   *
   * CV-535（2026-12-19）：落地成功后**自动唤醒 agent 继续推进**（复用
   * `confirmKeyframes` 那条 `wakeAgent` 通道）。此前 confirm 模式下
   * `write_storyboard` 的 `concludeTurn()` 已硬停回合，落地后不唤醒 ⇒ 用户必须
   * 手打一句「继续」才能往下走。
   *
   * 时序与归属：
   * 1. **点击时先记下目标会话**：落地请求飞行中用户切走（换项目 / 换会话）就
   *    不追发 —— 绝不把「继续」发到别的项目或别的会话。
   * 2. **先等画布与工作流两份真相都刷新完再发**（与「先落状态、再 send」同原则），
   *    保证 agent 醒来时第一次读到的就是 executing 态与已落的分镜卡。
   * 3. **只在成功分支发**：失败（阻断项 / 校验不过）直接抛错，不唤醒。
   * 4. `sendChatText` 走 `conversation.send`（`session.prompt(..., 'queue')`）：
   *    会话此刻若还在跑，这条消息排队到当前回合结束后再起一轮，不打断。
   * 5. 唤醒文案带明确状态（不是光秃秃的「继续」）—— 会话里会作为一条用户消息
   *    出现（与关键帧确认的「继续」同形态），也告诉模型落地已完成、别再要确认。
   */
  const landStoryboard = async (
    projectId: string,
    version?: string,
  ): Promise<{ shots: number; nodes: number; assets: number; version: string; warnings: readonly string[]; resumed: boolean }> => {
    const sessionAtClick = currentSessionIdOf(sessionSvc.list.getSnapshot())
    const result = await requestStoryboardLand(projectId, version)
    await reloadCanvasQueued(projectId)
    await refreshWorkflow(projectId)
    // 归属复核：仍在同一项目、同一会话才唤醒（切走不追发）。
    const stillOnProject = resolveActiveProjectId() === projectId
    const currentSession = currentSessionIdOf(sessionSvc.list.getSnapshot())
    if (stillOnProject && sessionAtClick !== undefined && currentSession === sessionAtClick) {
      wakeAgent(
        '故事板已确认落地，画布已生成分镜卡，请按已落地故事板直接继续后续制作（不要再要求用户确认落地）。',
        sessionAtClick,
      )
    }
    return result
  }

  /**
   * 测试编排专用「模拟用户」驱动（2026-12-22 · 批次 E）：替代已移除的 auto 执行模式。
   * 只在三个无人值守入口（runEffectTests / runAutoTestScenario / runExperiment6）启用，
   * 生产路径不调用 —— 它模拟用户答卡片 / 点确认落地 / 点确认关键帧，门禁对测试同样真实
   * （未落地仍拦产线工具）。决策规则见 `src/test-autopilot.ts`。
   */
  const autopilotRuntime: AutoPilotRuntime = {
    driver: testDriver,
    workflowOf: (projectId) => getStudioWorkflow(projectId),
    answerQuestion: async (projectId, value) => {
      const workflow = await answerStudioQuestion(projectId, value)
      storeInstance.actions.setWorkflow(projectId, workflow)
      return workflow
    },
    confirmKeyframes: async (projectId) => { await confirmKeyframes(projectId) },
    landStoryboard: async (projectId) => { await landStoryboard(projectId) },
    log: (message) => { ctx.logger.info(message) },
  }

  /**
   * REQ-022 版本操作的统一收尾：`bump` 一次 rev 让开着的覆盖层按新内容重渲染。
   *
   * 刻意**不**在这里顺手重拉版本列表 —— 列表由版本面板自己持有时更简单（面板关着时
   * 不必为一次存档多跑一趟请求），bump 只负责「让 iframe 换 URL 重载」这一件事。
   */
  const afterStoryboardWrite = (projectId: string): void => { bumpStoryboardRev(projectId) }

  const fetchStoryboardVersions = async (projectId: string) => requestStoryboardVersions(projectId)

  const archiveStoryboardVersion = async (projectId: string, label?: string, note?: string) => {
    const result = await requestArchiveStoryboardVersion(projectId, label, note)
    afterStoryboardWrite(projectId)
    return result
  }

  const restoreStoryboardVersion = async (projectId: string, version: string) => {
    const result = await requestRestoreStoryboardVersion(projectId, version)
    afterStoryboardWrite(projectId)
    return result
  }

  const renameStoryboardVersion = async (projectId: string, version: string, label: string, note?: string) => {
    const result = await requestRenameStoryboardVersion(projectId, version, label, note)
    afterStoryboardWrite(projectId)
    return result
  }

  const fetchStoryboardDiff = async (projectId: string, from: string, to: string) =>
    requestStoryboardDiff(projectId, from, to)
  // P7 点选式澄清：提交用户选择后，Host 侧 ask_user_choice 工具轮询到答案并
  // 清空问题；这里把带答案的工作流写回 store（卡片随即消失）。工具结果回流
  // 会触发一次 tool/result → refreshWorkflow 兜底同步。
  const answerQuestion = async (projectId: string, value: string): Promise<void> => {
    const workflow = await answerStudioQuestion(projectId, value)
    storeInstance.actions.setWorkflow(projectId, workflow)
  }

  ctx.effect(() => installStudioStyles(), 'canvas-studio: studio styles')
  // 品牌令牌：以持久化的配色预设启动（设置弹窗「外观」区可切换并持久化），并注入
  // 品牌 favicon。installBrandStyles 幂等，返回的卸载函数仅断开引用（元素常驻）。
  const brandScope = ctx.configForms.get<CanvasStudioConfig>('canvas-studio')
  const initialBrandPreset = brandScope.getSnapshot().value?.brandPreset
  ctx.effect(() => installBrandStyles(initialBrandPreset), 'canvas-studio: brand tokens + favicon')
  /**
   * 「资产库位置」变更后的整套重置（2026-10-04）。
   *
   * 三件事缺一不可：① 清掉按旧根 projectId 索引的内存态（否则旧节点 / 资产库跨库残留）；
   * ② 重拉新根的项目列表与全局资产库（两者都住在 root 下）；③ **强制**重建首页落点 ——
   * 会话 cwd 还指在旧根 draft 目录上，不 force 会被「当前会话已绑目录」短路，于是下一次
   * 发送仍拿旧路径去认领（400 → 静默失败）。
   */
  const resetForStorageRootChange = async (): Promise<void> => {
    storeInstance.actions.resetStorageScoped()
    try {
      await refreshProjects()
      storeInstance.actions.setLibraryAssets(await listLibraryAssets())
    } catch (cause) {
      failWith(cause, '切换项目保存位置后重新载入失败')
    }
    // 落点重建与列表成败无关：会话还挂在旧根目录上，不重建就永远认领失败。
    await ensureDraftLanding(true)
  }
  // 客户端设置作用域只提供 subscribe（Host 侧才是 watch），也没有服务端推送，
  // 所以这里比对快照里的 assetDir。**首个就绪快照只记录、不触发** —— 启动时
  // loading → ready 会带来一次「'' → 真实路径」的跳变，那不是用户改设置。
  let lastAssetDir: string | null = null
  const onStorageSettingChanged = (): void => {
    const snapshot = brandScope.getSnapshot()
    if (snapshot.status !== 'ready') return
    const next = snapshot.value?.assetDir ?? ''
    if (lastAssetDir === null) { lastAssetDir = next; return }
    if (next === lastAssetDir) return
    lastAssetDir = next
    void resetForStorageRootChange()
  }
  ctx.effect(() => {
    onStorageSettingChanged()
    return brandScope.subscribe(onStorageSettingChanged)
  }, 'canvas-studio: 资产库位置变更 → 重置存储作用域状态')
  // 主题 presenter 补位（Bug 1 根因）：刷新 body[data-ds-dark-theme] / html color-scheme
  // 的 ThemePresenter 由 ui-layout 提供，而本 profile 的 patch 禁用了 ui-layout；桌面壳的
  // presenter 只挂在 advanced/extended shell（extended-shell.ts:37 / advanced-shell.ts:38），
  // 兼容模式没有。缺它 → 设置里切换主题只有重启才生效（boot script 启动时写一次）。
  // 这里按 ThemeRuntime 的 snapshot 同步 DOM：colorScheme + dark 属性，启动时对齐一次，
  // theme/change 后同步（ui-theme 的 ThemeRuntime 本身不接触 DOM，职责在这里）。
  const applyThemeToDom = (): void => {
    const snapshot = ctx.theme.getTheme()
    const dark = snapshot.active.colorScheme === 'dark'
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
    document.body.toggleAttribute('data-ds-dark-theme', dark)
  }
  ctx.effect(() => {
    applyThemeToDom()
    return ctx.on('theme/change', applyThemeToDom)
  }, 'canvas-studio: theme presenter (ui-layout disabled)')
  // 对话区空态 hero 的品牌标识：替换官方 FishLogo 为场记板。
// 用 ctx.slots.inject 等上游 ui-conversation 声明该槽后再 register（cordis fiber
// 加载顺序不保证 ui-conversation 必先于 canvas-studio apply；若 conversation 槽的
// children 尚未声明，register 会抛「registering into an undeclared slot throws」→
// 渲染进程 abort → 「Renderer boot failed for 2 plugin(s)」。SlotRegistry.inject 的
// callback 在声明就绪后同步执行；声明已存在则立即同步触发，无竞态）。
// cast: SlotRegistry 字段类型 narrow 到 'root'（augment 已合并 SlotMap，但
// SlotRegistry 的 inject/register 字段未刷新），内联 facade 走宽类型。
{
  const slots = ctx.slots as unknown as {
    inject(key: string, callback: () => () => void): () => void
    register(options: {
      name: string
      /** `list` 槽**必填**：宿主 SlotRegistry 缺它直接抛「requires options.id」→ 渲染进程 abort。 */
      id?: string
      /** `keyed` 槽**必填**：分发键（REQ-008 的 tool.call.toolview 按 wire 工具名分发）。 */
      key?: string
      /**
       * keyed 槽优先级：升序排序、最小者胜出（ui-slots/src/index.ts:862-868）。
       * REQ-008 统一 -1，接管上游默认 0 的 keyed 行且不触发同键同优先级抛错。
       */
      priority?: number
      /** `list` 槽的排序位。负值 = 静态会话上下文，排在交互动作之前（宿主约定）。 */
      order?: number
      /** 注册者自己的注入面（组件侧变成 `use<Name>` selector hook）。 */
      inject?: () => object
    }, component: unknown): () => void
  }
  slots.inject(
    'conversation.hero.brand.mark',
    () => slots.register({ name: 'conversation.hero.brand.mark' }, HeroBrandMark),
  )
  // CV-179：会话头**不再挂任何插件元素** —— 这是刻意的，别把它加回来。
  // 阶段胶囊原本注册在这里（DD-09 / c 的 `conversation.session.header.utilities`），
  // 但它占的 133px 把宿主的会话标题挤到只剩约 93px：宿主 `.headerUtilities` 是
  // `flex: none`、标题簇是 `flex: 1; min-width: 0`，标题只能被压；而 `.crumb` 的
  // 硬上限是 220px。实测（2026-09-14 用户截图）标题只显示三个字「创作演…」，真标题
  // 其实是宿主自动生成的 14 字「创作演唱会MV及简单女声歌曲」。压窄胶囊救不回来
  // （压到最简也只剩 ~93px），**唯一解是撤出**；撤走后标题可用宽度回到 ~234px
  // ≥ 它所需的 ~202px，完整可读（渲染台有回归断言）。
  // 胶囊现随 ProjectContextBar 渲染在输入区读数带右端（下一个注册）。
  // DD-09 / d：输入卡片下方的「项目上下文条」—— 项目身份 + 规格 + 阶段胶囊。
  // 槽的选型按宿主语义定：`conversation.input.dock` 是「卡片上方的整行，给需要
  // 独占一行 / 会换行带正文的内容」（goal、queue 都在那），而
  // `conversation.composer.dock` 才是「卡片下方的**环境读数**位」—— 自带的 stats
  // 行就注册在这里（`id: 'stats', order: 0`）。我们是一行不换行的短读数，归后者。
  // kind 是 `list`，**必须给 `id`**（缺了直接抛「requires options.id」→ 渲染进程
  // abort）。`order: -10` 让它排在 stats 之前 —— 身份与阶段读数紧贴卡片，统计读数在其下。
  // 宿主对 composer.dock 的渲染条件是 `!hero`，故 hero 态（尚无会话内容）不显示，
  // 这是可接受的（此时中栏与左栏都已在表明项目身份）。
  slots.inject(
    'conversation.composer.dock',
    () => slots.register({
      name: 'conversation.composer.dock',
      id: 'canvas-studio-project',
      order: -10,
      inject: () => ({ hooks: { studio: storeInstance } }),
    }, ProjectContextBar),
  )
  // 上传回执卡（2026-09-22 视频；CV-247 泛化到音频与文字）：挂**输入卡片上方**那条 dock。
  // 宿主对 `input.dock` 的渲染**不带 `!hero`** 条件（`ConversationRoot.tsx` 里相邻的
  // composer.dock 才带），而首屏态正是用户拖文件的场景 —— 挂 composer.dock 会看不见。
  // 数据与 StudioFrame 同一个 store（`mediaUploads`），不引第二份状态。
  slots.inject(
    'conversation.input.dock',
    () => slots.register({
      name: 'conversation.input.dock',
      id: 'canvas-studio-media-upload',
      order: -10,
      inject: () => ({
        hooks: { studio: storeInstance },
        dismissUpload: (projectId: string, id: string) => {
          storeInstance.actions.dismissMediaUpload(projectId, id)
        },
      }),
    }, MediaUploadBar),
  )
  // REQ-028：首页规格选择器 v2 —— 「chip 触发器 + 悬浮气泡弹出框」长在**卡片内**
  // 的工具行里（演示形态；v1.3 的 dock 行放不到 textarea 之下，随之退役）。
  // 左组两枚（画幅·分辨率 / 时长）进 `conversation.input.left`；槽是
  // session 作用域，组件内 lobby 态才渲染；草稿存 store.lobbySpec —— 发送拦截
  // 分支（lobby 认领）在组件树之外读同一份。
  const lobbySpecFace = () => ({
    hooks: { studio: storeInstance },
    setSpec: (next: LobbySpecDraft) => {
      storeInstance.actions.setLobbySpec(next)
    },
    /**
     * 2026-10-27：首页清晰度 chip 的初值 = 设置页「视频默认分辨率」。
     * 读不到按出厂档（DEFAULT_VIDEO_RESOLUTION_ID = 1080P，与 host-config
     * 的 schema default 同源，不另写字面量）。
     */
    defaultResolution: (): ResolutionId => {
      try {
        const value = ctx.configForms
          .get<CanvasStudioConfig>('canvas-studio')
          .getSnapshot().value?.defaultVideoResolution
        return normalizeResolutionId(value) ?? DEFAULT_VIDEO_RESOLUTION_ID
      } catch {
        return DEFAULT_VIDEO_RESOLUTION_ID
      }
    },
  })
  slots.inject(
    'conversation.input.left',
    () => slots.register({
      name: 'conversation.input.left',
      id: 'canvas-studio-lobby-spec',
      order: 100,
      inject: lobbySpecFace,
    }, LobbySpecChips),
  )
  // REQ-028 验收反馈（2026-10-06 拍板）：参考内容条**动态接管** conversation.input.attachments
  // —— 演示的 attach 条长在输入卡内部（textarea 之上），dock 行（v2 的原落点）在卡外，
  // 是验收对照里最大的结构差距。宿主 ui-attachment 在同一单占槽注册（priority 0，画
  // 宿主草稿图片条）；SlotCore 注册语义：不同优先级 = 合法遮蔽、低者渲染（同优先级
  // 才抛错）—— 框架为「插件接管既有槽」预留的正是这条路。桥的行为：
  //   首页（lobby）→ 以 priority -1 注册本插件条目，遮蔽宿主条：卡内画「暂存缩略图 +
  //     宿主遗留草稿图 + 参考内容方框」（组件见 LobbyStashBar，遗留草稿图转显的缘由见其文件头）；
  //   进项目（work）→ dispose 我方条目退位，宿主条目自动回为 winner —— work 态零变化、
  //     零上游 import（不打包宿主组件，版本不耦合）。
  // 注册/退位由 store 订阅驱动，且只在 lobby↔work 翻转时动注册表（其余通知空转）；
  // 整个桥活在 slots.inject 的声明 effect 里（插件卸载 / 宿主声明消失时一并回收）。
  slots.inject('conversation.input.attachments', () => {
    let entry: (() => void) | null = null
    const sync = (): void => {
      const lobby = storeInstance.getSnapshot().selectedProjectId === null
      if (lobby && entry === null) {
        entry = slots.register({
          name: 'conversation.input.attachments',
          priority: -1,
          inject: () => ({
            hooks: { studio: storeInstance },
            // 文件侧收尾（回收预览 URL + 丢掉 File 句柄）也在这条路径上 ——
            // 只让 store 的清单少一条、模块级表里却留着文件，是一处纯漏。
            dismissStash: (id: string) => { dismissLobbyStashItem(id, storeInstance.actions) },
          }),
        }, LobbyStashBar)
      } else if (!lobby && entry !== null) {
        entry()
        entry = null
      }
    }
    sync()
    const unsubscribe = storeInstance.subscribe(sync)
    return () => {
      unsubscribe()
      entry?.()
      entry = null
    }
  })
  // REQ-008：对话流工具行三档接管 —— 对 `tool.call.toolview`（keyed 槽，按 wire
  // 工具名分发）逐 key 注册 ToolCallRow。要点（全部源码实证，见方案 v1.1 §1.1）：
  // - keyed 无 catch-all：表外工具自动回落上游 GenericToolCard，所以键集合必须
  //   等于 tool-presentation.ts 的表（tests/tool-presentation.test.mjs 钉住全覆盖）；
  // - priority -1：上游 12 个 keyed 注册（read/bash/grep/.../cordis_stop 等）全部
  //   缺省 0，升序排序最小者胜出 ⇒ -1 安全接管且不触发「同 key 同 priority」抛错；
  // - cordis_define / todo_write 刻意不在表内（排除清单，保留上游行）；
  // - 每个 key 一条独立 inject：声明就绪后各注册各的、dispose 各自回收，与上方
  //   各槽的 inject 范式一致（宿主删槽时静默不挂，整体照常启动）。
  for (const key of TOOLVIEW_KEYS) {
    slots.inject(
      'tool.call.toolview',
      () => slots.register({ name: 'tool.call.toolview', key, priority: -1 }, ToolCallRow),
    )
  }
}
  ctx.effect(() => {
    // P2 401 自愈链：工具报 CS-AUTH-001 时统一走 auth-store 的唯一自愈入口
    //（静默续期 + 等 Host 落地 + 吸收迟到 401；与画布节点重试通道同源）。
    // P4+：捕获画布工具产物。生成的节点由 Host 在落盘时写入 canvas.json（单一
    // 真相源）；这里只在该项目被选中时触发画布重载，不再依赖解析事件渲染文本
    // 里的 URL（后端异常 / 渲染差异时不可靠）。工具调用开始先放一个「生成中」
    // 占位节点，失败时经 tool/result 的 data.error 标记错误。
    const reloadCanvas = (projectId: string): Promise<void> => reloadCanvasQueued(projectId).then(() => flushPendingBrief(projectId))
    const disposeCapture = ctx.uiConversation.events.register(createAssetCaptureDefinition({
      reloadCanvas,
      getSelectedProjectId: () => resolveActiveProjectId(),
      // P2：CS-AUTH-001 的占位移除在 definition 内完成，这里只负责续期/弹窗。
      onAuthError: () => { handleAuthRequiredError() },
      // F3：本轮失败/成功事件累计，轮末统一结算成 turnFailures（见 syncSessionActivity）。
      onToolFailure: (projectId, failure) => {
        recordTurnToolEvent(projectId, { type: 'failure', ...failure })
      },
      onToolSuccess: (projectId, toolName) => {
        recordTurnToolEvent(projectId, { type: 'success', toolName })
      },
      // P7：工作流工具（submit_storyboard_for_approval / ask_user_choice）结算后
      // 刷新工作流状态与画布 —— 审批条与分镜表节点即时出现。
      onToolFinished: (projectId, toolName) => {
        void reloadCanvas(projectId)
        void refreshWorkflow(projectId)
        // REQ-034 · B3：渲染工单结算 → 停本端 CSR 渲染轮询（成片节点由上面的 reloadCanvas 载入）。
        if (toolName === 'render_composition') stopRenderPoll()
        // REQ-022：故事板落盘后立刻让开着的覆盖层重渲染 —— 「一步一步填满」的
        // 关键一环。bump 只做一次，覆盖层按新 `?v=` 重载 iframe。
        if (toolName === 'write_storyboard') bumpStoryboardRev(projectId)
      },
      // P7 点选卡片：ask_user_choice 在 execute 开头才把问题写入 registry，
      // tool/call 事件可能先到 —— 延迟刷新一两次才能把点选卡片拉出来。
      onWorkflowToolStarted: (projectId) => {
        setTimeout(() => { void refreshWorkflow(projectId) }, 600)
        setTimeout(() => { void refreshWorkflow(projectId) }, 2500)
      },
      // 创意先行 / CV-308：Host 回写故事板（显式 storyboardRef 或自动兜底）后附注带
      // 标记 → 覆盖层立刻重渲染（与 write_storyboard 共用同一条 bump 通道）。
      onStoryboardTouched: (projectId) => { bumpStoryboardRev(projectId) },
      // 验收反馈（2026-08-24）：占位节点可能因事件丢失永远「生成中」。
      // 放置占位时起一个超时器（比 Host 侧最长视频超时更宽），到点把该
      // 占位标记为失败；正常结算（重载替换）后触发是空操作，无副作用。
      onToolCall: (projectId, info) => {
        const project = storeInstance.getSnapshot().projects.find((entry) => entry.id === projectId)
        if (project === undefined) return
        const projectNodes = storeInstance.getSnapshot().nodes[projectId] ?? []
        const size = NODE_SIZE_PENDING[info.kind]
        // CV-184：占位节点落点同样走唯一入口（此前是本文件第三份裸网格，
        // 与 Host 侧的真实产物落点各算各的）。
        // A-4：arguments 里带 shotRefs/sourceUrls/filename——占位期就预连血缘，
        // 落位锚到分镜组旁（不再丢进无来源网格的远角），成卡后位置基本不动。
        const pendingSources = resolvePendingSourceIds(projectNodes, info.arguments)
        const placement = deriveNodePlacement(projectNodes, pendingSources, size.width, size.height)
        storeInstance.actions.setPendingNode(projectId, {
          id: `pending-${info.runId}`,
          runId: info.runId,
          kind: info.kind,
          x: placement.x,
          y: placement.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          origin: 'agent',
          sourceIds: pendingSources,
          toolName: info.toolName,
          ...(info.arguments !== undefined ? { generationPrompt: info.arguments } : {}),
          isLoading: true,
          // CV-290：已耗时计时器的起点 —— 占位节点与 createdAt 同刻，retry 路径
          // 则必须用它（旧节点 createdAt 是创建时刻，见 retryNode）。
          loadingSince: Date.now(),
          progress: 0,
        })
        // CV-220：起结算上限，并让队列轮询开始跑（排队期间它会把这一切顺延）。
        armPendingTimer(projectId, info.runId)
        ensureQueuePoll()
        // REQ-034 · B3：`render_composition` 产物由本端 CSR 渲染产出 —— 起渲染工单轮询取单。
        // 2026-10-23：登记在飞 runId（轮询保活的判据，收工由结算回调清账）。
        // REQ-041 N1（2026-11-25）：单段重渲同样由宿主建工单、本端认领，判据改成
        // 集合 —— 漏了它，宿主那边建好的段渲染工单没人取，只能等超时。
        if (isRenderSettledTool(info.toolName)) {
          inflightRenderRuns.add(info.runId)
          ensureRenderPoll()
        }
      },
      onToolError: (projectId, runId, _message, code) => {
        clearPendingTimer(runId)
        // 渲染调用失败（如 manifest 校验不过，工单根本没建）也要放掉在飞计数，
        // 否则轮询会一直空转（releaseRenderRun 内部只在真命中时才收表）。
        releaseRenderRun(runId)
        // CV-528：agent 自动生成的占位节点失败 → **直接清理**，不在画布留红框。
        // 用户自己操作的现有节点（如点「重试」失败）走 retryNode 的 updateNode 写回，
        // 那条路径仍保留红卡提示；这里只撤占位，失败信息仍进事件面与会话转录。
        storeInstance.actions.removePendingByRunId(projectId, runId)
        ctx.logger.info(nodeFailureEvent({
          state: 'suppressed',
          reason: 'agent-auto',
          code,
          runId,
          projectId,
        }))
      },
      // CV-239：取消类调用（用户打断）—— 占位节点**直接移除**，不标红失败。
      // 会话转录里仍有「生成已取消」一行，叙事不丢；画布不留「生成失败」的坑。
      onToolCancelled: (projectId, runId, reason) => {
        clearPendingTimer(runId)
        releaseRenderRun(runId)
        storeInstance.actions.removePendingByRunId(projectId, runId)
        // CV-505 P0-8（D8）：用户打断与「系统撤卡」必须分开统计 —— 前者不是故障，
        // 后者是我们主动压制。`reason` 缺省（旧调用点）按撤卡记 `unknown`：宁可
        // 留一条脏数据，也不要让事件面断档。
        ctx.logger.info(nodeFailureEvent({
          state: reason === 'cancelled' ? 'cancelled' : 'suppressed',
          reason,
          runId,
          projectId,
        }))
      },
      // 2026-10-23：render_composition **成功**结算（studio 工具不走 onToolFinished，
      // 那是 workflow 工具专用回调）。不清账轮询会在工单结算后继续空转。
      onRenderToolSettled: (projectId, runId) => {
        clearPendingTimer(runId)
        releaseRenderRun(runId)
        // REQ-041：只重拉段清单，不动画布文档（无版本 / undo 污染）。
        notifySegmentMediaRefresh(projectId)
      },
    }))
    // 2026-12-22 用户验收：网页预览弹层不再展示，故不再注册 capture / 落 localStorage 台账；
    // `web_preview_open` 工具能力本身保留（agent 自检回执照旧）。
    return () => { disposeCapture() }
  }, 'canvas-studio: reload canvas on generated assets')

  // Drama 异步任务恢复（后端 0.5.0）：启动时先探一次队列快照——若 Host 正在
  // 恢复轮询 jobs.json 里的未完成任务（resumedJobs > 0），保持队列轮询；
  // 任务结算（计数下降）时 pollGenerationQueue 会自行重载画布让产物现身。
  // 此后由 queuePollNeeded 决定轮询的启停（恢复任务清零且无生成在飞即停）。
  void pollGenerationQueue().then(() => {
    if (lastResumedJobs > 0) ensureQueuePoll()
  }).catch(() => { /* 启动探测失败静默：下一次 tool/call / 项目打开自会再探 */ })
  // E-2（R-P2-02 履约「每次进入 app 需停留在首页」）：启动即置位首页意图。
  // 宿主启动期逐个恢复 workspace / 会话，每一次恢复都会触发下面的订阅 →
  // syncActiveProject 的「最近 workspace → 项目」回填——不置位就会连续加载
  // ≥2 张画布、停在最后一个映射（E-1 同区报告的「打开 App 自动加载多个画布」）。
  // 置位后所有回填在 syncActiveProject 入口被 homePinned 短路，画布只在用户
  // 点项目行时经 openProject 载入（自足：select + 绑 workspace + reload）。
  // homePinned 是瞬时内存态不持久化，天然只影响启动窗口；会话恢复
  // （alignStartupSession）不受影响——恢复的是对话，不是画布选中。
  storeInstance.actions.setHomePinned(true)
  maybeDraftLanding()
  // 会话级归属：当前 workspace 变化（含应用启动恢复会话）时，把画布选中态对齐到
  // 该 workspace 绑定的项目并载入其画布，避免「产物已写盘却显示空态」。
  // 会话级项目归属：当前 workspace 变化（含应用启动恢复会话）时，把画布选中态对齐到
  // 该 workspace 绑定的项目并载入其画布，避免「产物已写盘却显示空态」。
  ctx.effect(() => {
    syncActiveProject()
    syncHasConversation()
    alignStartupSession()
    // 会话基线晚于工作区基线到达时，alignStartupSession 需要再被触发一次。
    const unsubscribeWorkspaces = ctx.workspaces.list.subscribe(() => {
      syncActiveProject()
      syncHasConversation()
      syncSessionActivity()
      alignStartupSession()
      // 变体 A：无项目选中时保证 draft 落点（守卫内部自判，幂等）。
      maybeDraftLanding()
    })
    // CV-034：会话列表变化（含启动恢复）也触发画布对齐 —— 当前会话的 cwd
    // 是「画布跟随对话」的第一映射来源，会话晚到时必须补一次同步。
    // CV-064 二期：blank 翻转（首条消息 ACCEPTED）同样走此订阅 → 自动切 work。
    const unsubscribeSessions = sessionSvc.list.subscribe(() => {
      syncActiveProject()
      syncHasConversation()
      syncSessionActivity()
      alignStartupSession()
      maybeDraftLanding()
    })
    return () => {
      unsubscribeWorkspaces()
      unsubscribeSessions()
    }
  }, 'canvas-studio: sync canvas to active workspace')

  // P7 点选式澄清：问题卡片内联在对话区（ask_user_choice 的工具调用下方），
  // 用户点选后答案回流给模型；画布侧不再重复渲染卡片。
  ctx.effect(() => registerQuestionChatNode(ctx, {
    getSelectedProjectId: () => resolveActiveProjectId(),
    onAnswer: (projectId, value) => { void answerQuestion(projectId, value).catch(() => {}) },
  }), 'canvas-studio: question chat node')

  // 打断当前会话的运行中回合（工具生成时把 Host 侧请求取消）。
  const cancelCurrentTurn = async (): Promise<void> => {
    const current = currentSessionIdOf(sessionSvc.list.getSnapshot())
    if (current === undefined) return
    const binding = sessionSvc.binding(current)
    if (binding === undefined) return
    await binding.session.cancel()
  }

  /**
   * REQ-043（CV-521）：英文过期就**先重写再重放**（重试入口的唯一补齐点）。
   *
   * 为什么放在 `retryNode` 里而不是输入卡的发送按钮里：重试有四个入口（输入卡发送、
   * 卡面 ↻、右键菜单、节点徽章动作表），只有把它们全部收在同一条链上，「实际生效的
   * 永远是重写后的英文」才是不变量。漏一个入口，那个入口就会拿旧英文出片、照扣积分。
   *
   * 三步（顺序是硬的）：
   * 1. Host 重写（只产文本，不扣生成积分）；
   * 2. 写回节点 —— `withPromptField` 顺带刷新 `promptRev` 与 `promptSpec`，
   *    `markBriefSynced` 写入 `syncedRev` 并清掉 `forwards`（它是一次性要求）；
   * 3. **先落盘再重放**：`retryStudioNode` 从 store 快照读参数，而重放成功后
   *    `reloadCanvasQueued` 会从磁盘重读画布 —— 不先落盘，这次重写会被磁盘旧数据冲掉。
   *
   * 重写失败不吞：抛给 `retryNode` 的 catch，走既有的「写回节点错误 + 收起加载态」，
   * 节点保持「英文已过期」，本次不发请求。
   */
  const refreshBriefPromptIfStale = async (projectId: string, nodeId: string): Promise<void> => {
    const node = storeInstance.getSnapshot().nodes[projectId]?.find(entry => entry.id === nodeId)
    if (node === undefined) return
    if (!isBriefDriven(node.toolName, node.generationPrompt)) return
    if (!isBriefStale(node.generationPrompt)) return
    const rewritten = await rewriteStudioVideoPrompt(projectId, node)
    const withPrompt = withPromptField(node.generationPrompt, 'prompt', rewritten.prompt)
    if (withPrompt === null) {
      throwError('CS-NODE-001', { detail: `brief rewrite: generationPrompt unparsable (node ${nodeId})` })
    }
    const synced = markBriefSynced(withPrompt, rewritten.briefRev)
    if (synced === null) {
      throwError('CS-NODE-001', { detail: `brief rewrite: brief vanished during write-back (node ${nodeId})` })
    }
    storeInstance.actions.updateNode(projectId, nodeId, { generationPrompt: synced })
    await persistCanvasQueued(projectId)
    ctx.logger.info(`canvas-studio: brief prompt rewritten (node ${nodeId}, ${rewritten.provider}/${rewritten.model})`)
  }

  // 节点级重试：走 Host 生成路由，结果写回原节点（retryOf）。
  // 验收反馈 2026-08-25「点重试没反应」：此前失败经 markPendingError 只作用于
  // isLoading 的占位节点，对真实节点是空操作 —— 错误被静默吞掉。现在发起时
  // 立即进入加载态（画布出现进度遮罩），失败把错误写回节点本体（详情抽屉与
  // 节点徽标都会显示）；成功后排队重载画布，产物原地更新。
  //
  // 2026-09-16：参数**只能**来自节点自己保存的那份（`retryStudioNode` 不再收
  // overrides）。原 `steerNode`（调用点临时覆盖 prompt）随之下线 —— 它与
  // 「改完参数、再点重试」的新语义冲突，留着就是第二条改参数的路，且改完不留痕。
  // 判据（能不能重放）在 `isReplayable`，入口侧只负责不重复触发。
  const retryNode = async (projectId: string, nodeId: string): Promise<void> => {
    const node = storeInstance.getSnapshot().nodes[projectId]?.find((entry) => entry.id === nodeId)
    if (node === undefined) return
    // CV-505 P0-8（D8）：`retry-outcome` —— 带**原码**（点之前节点上那个码）与
    // **结果码**（这次跑出来的码）。两码分开才答得出「重试到底救回了多少」：
    // 原码 = 失败类别的分布，结果码 = 重试有没有改变类别。
    const reportRetry = (result: RetryOutcome, resultCode?: string): void => {
      ctx.logger.info(nodeFailureEvent({ state: 'retry-outcome', result, code: node.errorCode, resultCode, projectId }))
    }
    // CV-018：已在生成中的节点忽略重复触发 —— 重放不是幂等操作，双击重试
    // 按钮会派发两次 click（工具条/右键菜单连点同理），不拦就是多烧一次
    // 生成。这一处守卫覆盖全部入口（节点徽章、右键菜单、就近工具条）。
    if (node.isLoading === true) {
      reportRetry('skipped')
      return
    }
    // CV-505 P0-5：不可重放时**直接返回，不写 node.error**。
    // 旧实现把原错误盖成「该节点没有可重放的生成参数」—— 原错误（HTTP 500 /
    // 超时 / 余额不足）才是用户要的信息，而这句话说的是「按钮不该存在」，
    // 属于实现细节。P0-2 之后三个入口都按 `retryActionFor` 渲染，正常路径上
    // 已经点不到这里；仍留这条守卫是因为 host 侧 / 程序调用还会打进来
    //（`retryStudioNode` 内部另有 CS-NODE-001 兜底，防绕过）。
    if (!isReplayable(node)) {
      console.info(`canvas-studio: retry skipped, node ${nodeId} has no replayable params (tool=${node.toolName ?? '-'})`)
      reportRetry('skipped')
      return
    }
    // P2 续（2026-10-15）：登录前置闸。**位置刻意在 isReplayable 之后**——
    // 本地参数校验的结论与登录态无关，能重放才谈得上「要不要登录」。
    // 不满足时立刻返回：不进加载态、不写节点（体验层只负责别让用户白发一次，
    // 正确性由 Host 的 requireDramaAuth 兜底）。
    if (!requireSignIn()) {
      reportRetry('skipped')
      return
    }
    // CV-290：loadingSince 必写 —— 本路径作用于**已存在**的节点，createdAt 是
    // 节点创建时刻（重生成旧 BGM 时曾把已耗时算成 8262:09 ≈ 5.7 天）。
    storeInstance.actions.updateNode(projectId, nodeId, { isLoading: true, loadingSince: Date.now(), progress: 0, error: undefined })
    try {
      // REQ-043（CV-521）：母语/选项改过（英文过期）⇒ 先重写英文、写回并落盘，再重放。
      // 放在 trackClientGeneration 之外：这是一次文本改写，不该被算进「生成队列在飞」。
      await refreshBriefPromptIfStale(projectId, nodeId)
      // 重放**必须**用重写后的节点对象，不能用入口抓到的那份。
      // `updateNode` 走不可变更新（`project-store.ts` 的 `{...node, ...updates}`），
      // 所以上面写回的 `generationPrompt`（新英文 + 新 `brief.syncedRev`）不会出现在
      // 入口的 `node` 上 —— 拿旧对象去发，Host 的过期闸（`generate.ts` 的
      // `isBriefStaleParams`）会判定「英文还是旧版」并拒收（CS-USER-ERR），表现就是
      // 「重写明明成功了，紧接着的生成却 400」。
      const replayable = storeInstance.getSnapshot().nodes[projectId]?.find((entry) => entry.id === nodeId)
      if (replayable === undefined) {
        throwError('CS-NODE-001', { detail: `retry: node ${nodeId} vanished during brief rewrite` })
      }
      // CV-220：这一条是客户端侧最主要的并发来源（连点多个节点重试 / 打回重出）。
      // 进出各记一次，让队列轮询在飞期间保持存活 —— 自己造成的排队也必须被如实
      // 显示、也必须不被算进「超时」。
      await trackClientGeneration(() => retryStudioNode(projectId, replayable))
      await reloadCanvasQueued(projectId)
      reportRetry('ok')
    } catch (cause) {
      // 闸被绕过时的兜底（登录态在请求在飞期间失效 / 推送竞态）：`CS-AUTH-001` 是
      // **可恢复态**，语义与工具通道一致 —— 走唯一自愈入口（静默续期，失败才弹窗）、
      // **不写 node.error**（把「需要登录」标成「生成失败」会让用户以为节点坏了、
      // 去点重试而不是登录；asset-capture 对同码也是移除占位、不标红）。
      // 只收起加载态，别的什么都不动。
      if (isAuthRequiredError(cause)) {
        storeInstance.actions.updateNode(projectId, nodeId, { isLoading: false, loadingSince: undefined })
        handleAuthRequiredError()
        reportRetry('failed', AUTH_REQUIRED_CODE)
        return
      }
      // 码只算一次：写回节点与事件面必须是同一个值（算两次就可能不一致，
      // 排查时最怕「日志说 A、卡片说 B」）。
      const failureCode = studioErrorCodeOf(cause)
      // 控制台也留一份：节点红卡只在画布上看得到，而「点了重试没成功」的排查
      // 往往拿着 devtools 日志对时间线（HTTP 400 那行只有状态码，没有码与文案）。
      console.warn(`[canvas-studio][retry ${nodeId}] ${failureCode ?? '无码'}：${cause instanceof Error ? cause.message : String(cause)}`)
      storeInstance.actions.updateNode(projectId, nodeId, {
        isLoading: false,
        loadingSince: undefined,
        error: cause instanceof Error ? cause.message : '重试失败',
        // CV-505 P0-1/P0-7：重试是独立于工具通道的第二条失败路径，码必须一起写回，
        // 否则节点红卡永远无码、只能靠文案启发式（点重试产生的红卡尤其如此）。
        // 无码时显式写 undefined —— 顺带清掉上一次的旧码，避免拿旧码误导动作。
        errorCode: failureCode,
      })
      // CV-528：真实节点（用户自己操作的现有节点）失败保留红卡并提示 —— 这是唯一
      // 仍会「用户真看见红卡」的一态，继续带码与处置档进事件面。
      ctx.logger.info(nodeFailureEvent({
        state: 'red-shown',
        code: failureCode,
        uiKind: failureCode === undefined ? undefined : getErrorSpec(failureCode)?.uiKind,
        projectId,
      }))
      reportRetry('failed', failureCode)
    }
  }


  ctx.effect(() => {
    // layout 服务已在入口的座位一里提供（早于 uiWorkspace 激活，见上方 apply）。
    const disposeRegistration = ctx.slots.register({
      name: 'root',
      children: {
        'sidebar': { kind: 'single', scope: 'root' },
        // 注意：`sidebar.settings` 不在此声明 —— 它是 dsh-client-ui-sidebar
        // 包拥有的子槽（sidebar 包在 client.js 内 register 并 renderSlot）。
        // canvas-studio 只通过 StudioFrame 的 renderSlot('sidebar.settings') 渲染进
        // 该槽；若在此重复声明，loader 加载 sidebar 包时会报「slot already declared」。
        // 0.2.1：`conversation` + `details` 两个旧子槽被 `main`（keyed）+ `rightbar`
        // 取代。画布只渲染 `main`（entryKey 恒为保留键 `conversation`）；`rightbar`
        // 只声明不渲染 —— 与 0.1.x 声明 `details` 而不渲染同样的处理，让上游右栏
        // 插件（ui-sidebar-right）的注册有座位可落，不因缺座位在加载时报错。
        'main': { kind: 'keyed', scope: 'root' },
        'rightbar': { kind: 'single', scope: 'root' },
        'shell.overlay': { kind: 'list', scope: 'root' },
      },
      inject: () => {
        // refreshProjects / isDuplicateProjectName 在 apply 顶层定义（lobby 认领
        // 拦截分支与 inject 回调共用一份；见 maybeDraftLanding 之后的定义处）。
        // 持久化走同一条串行队列：快照在执行时刻取（而非调用时刻），
        // 并剔除瞬态占位节点 —— 生成中的占位绝不落盘（「黑色生成中图残留」
        // 的根因），队列保证最后一次保存写的永远是最新状态。
        const persistCanvas = (projectId: string, options?: StudioCanvasSaveOptions): Promise<void> => enqueueCanvasIo(async () => {
          const snapshot = storeInstance.getSnapshot()
          const nodes = (snapshot.nodes[projectId] ?? []).filter(node => !isTransientNode(node))
          // CV-242：与 persistCanvasQueued 同一删除账本协议（上送 + 成功清账）。
          const removedIds = snapshot.pendingRemovedIds[projectId] ?? []
          const sessionId = currentSessionIdOf(sessionSvc.list.getSnapshot())
          const saveOptions: StudioCanvasSaveOptions = {
            ...(options?.editCause === 'user' ? { editCause: 'user' as const } : {}),
            ...(sessionId === undefined ? {} : { sessionId }),
          }
          await saveStudioCanvas(projectId, nodes, viewOf(snapshot, projectId).view, removedIds, saveOptions)
          if (removedIds.length > 0) storeInstance.actions.clearRemovedNodes(projectId, removedIds)
        })
        /** 画布为空时预置示例节点（onboarding 示例项目 / dev-seed 共用），幂等。 */
        const seedProjectIfEmpty = async (projectId: string): Promise<void> => {
          const loaded = storeInstance.getSnapshot().nodes[projectId] ?? []
          if (loaded.length > 0) return
          const seeded = seedNodes()
          storeInstance.actions.setNodes(projectId, seeded)
          await persistCanvas(projectId)
        }
        /**
         * 打开项目：选中 → 绑定 workspace → 恢复/新建会话 → 载画布。
         *
         * @returns 是否成功绑定。原本只回 void，CV-256 起要区分「项目建成但没绑上」
         * 与「压根没建成」两种失败（REQ-005 的失败二分依赖这个信号）；既有调用点
         * 忽略返回值，行为不变。
         */
        const openProject = async (project: StudioProject): Promise<boolean> => {
          storeInstance.actions.select(project.id)
          // CV-302：列表行带来的 workflow 是权威值且**零延迟** —— 先同步落一份，
          // 覆盖层与画布同帧出现；下面那次 refreshWorkflow 只作对账（服务端可能
          // 已被 agent / 别处改过），不再是「覆盖层什么时候亮」的决定因素。
          adoptWorkflow(project)
          // CV-297：workflow 状态与 workspace 绑定 / 画布载入 / skill 清单零依赖，
          // 而覆盖层自动弹（StudioFrame 按 workflow.state==='storyboarding' 判定）
          // 只等它 —— 必须最先并行开拉，否则排在串行链尾会让用户「先进画布、
          // 过一会才弹故事板」。fire-and-forget：失败静默（refreshWorkflow 自吞）。
          void refreshWorkflow(project.id)
          try {
            // workspace.create resolves an existing registration by path, so
            // binding is idempotent; the returned workspace is then in the
            // runtime list and the shared New Session action can navigate.
            const workspace = await ctx.workspaces.create({ path: project.dir })
            // CV-033：同名孤儿 workspace 清理 —— 项目已删但 workspace 残留时
            // （历史版本删除项目不摘 workspace），重名 rename 会报
            // workspace-name-conflict。同名且 path 不属于任何现存项目的即孤儿，
            // 摘除后再改名；path 仍属现存项目的真重名照常报错。
            const projects = storeInstance.getSnapshot().projects
            const occupied = ctx.workspaces.list.getSnapshot().items.find(
              item => item.title === project.name && item.path !== project.dir,
            )
            if (occupied !== undefined && !projects.some(entry => entry.dir === occupied.path)) {
              await ctx.workspaces.delete(occupied.workspaceId)
            }
            // Keep the workspace/session title in sync with the project name
            // so the conversation header matches the project list.
            await ctx.workspaces.rename(workspace.workspaceId, project.name)
            // 切换项目时先清除当前会话选择，避免 startSession/connectWorkspace
            // 异步完成前，右侧面板仍显示上一个项目的会话内容。
            // clear() 让布局进入 no-session 空态；connectWorkspace 随后会设置正确会话。
            // 验收反馈 2026-08-25「切换后历史对话消失」：connectWorkspace 只复用
            // 工作区下的空白会话 —— 原会话一旦聊过（非 blank），startSession 每次
            // 都新开一个空会话并跳过去。这里改为恢复该工作区 updatedAt 最新的
            // 非空会话；确实没有（首次使用）才走 startSession 建空。
            if (!resumeLatestSession(workspace.workspaceId)) {
              ctx.uiWorkspace.startSession(workspace.workspaceId)
            }
            // P4+：载入持久化画布（含视口）；载入完成后补落暂存的创意节点。
            await reloadCanvasQueued(project.id).then(() => flushPendingBrief(project.id))
            // CV-243：打开项目顺手 GC 资产废料（回收站物理清 + 历史孤儿清）。
            // fire-and-forget：维护任务不阻塞打开，失败静默（下次打开再试）。
            void gcStudioAssets(project.id).catch(() => {})
            // CV-064 二期：会话已定（恢复历史 / 新建空白），现算一次「有对话」判据。
            syncHasConversation()
            // CV-066：载入已装载 skill（skills.json；失败静默 —— 下次仍会重试）。
            try {
              storeInstance.actions.setActiveSkills(project.id, await loadActiveSkills(project.id))
            } catch {
              /* 装载清单加载失败静默 */
            }
            // workflow 已在 select 后提前并行拉取（CV-297），此处不再重复发起。
            // CV-264③：REQ-005/T4 的「打开即 touch」已删除 —— 打开项目不再写
            // updatedAt（验收反馈：点哪个哪个跳第一，不稳定）。列表按「最后修改」
            // 倒序，燃料在 Host 侧真修改处落（writeCanvas / updateWorkflow 等）。
            if (devSeed) {
              await seedProjectIfEmpty(project.id)
            }
            return true
          } catch (cause) {
            failWith(cause, '项目会话绑定失败')
            return false
          }
        }
        // isDuplicateProjectName 在 apply 顶层（与 refreshProjects 一起，见其定义处）。
        /**
         * 建项目一条龙（`createProject` 与 `createProjectFromIdea` 的共用实现）。
         *
         * `nameOf` 是**惰性**取名：E11 撞名重试时要按重拉后的注册表重算一次名字，
         * 传值进去就只能拿旧名字再撞一次。失败已进 `failWith` 错误面，返回 null。
         */
        const createAndOpenByName = async (
          nameOf: () => string,
          groupId?: string | null,
          plan?: StudioProjectPlan,
        ): Promise<StudioProject | null> => {
          try {
            let project: StudioProject
            try {
              project = await createStudioProject(nameOf(), groupId, plan)
            } catch (cause) {
              if (!isDuplicateProjectName(cause)) throw cause
              // E11：本地 `projects` 快照可能已过期（另一窗口/标签页先建了同名）。
              // 重拉注册表 → 重算名字 → 自动重试一次；再失败才落 E4 错误面。
              await refreshProjects()
              project = await createStudioProject(nameOf(), groupId, plan)
            }
            await refreshProjects()
            return await openProject(project) ? project : null
          } catch (cause) {
            failWith(cause, '项目创建失败')
            return null
          }
        }
        const createProject = async (name: string, groupId?: string | null, plan?: StudioProjectPlan): Promise<void> => {
          storeInstance.actions.setCreating(true)
          try {
            await createAndOpenByName(() => name, groupId, plan)
          } finally {
            storeInstance.actions.setCreating(false)
          }
        }
        // REQ-005 v1.3（变体 A）：原 createProjectFromIdea / sendFirstMessage /
        // READY_* 就绪等待随 LobbyComposer 退役 —— 首页创意现在走宿主发送链路，
        // DivertConversation 的 lobby 分支先认领 draft 目录为项目再放行，会话
        // 一直存在（无 startSession 空窗），就绪等待不再是主链路步骤。
        /**
         * 回首页（REQ-005 §5.3）。
         *
         * `homePinned` 是瞬时标志（不持久化）：短路 `syncActiveProject` 的
         * 「最近 workspace → 项目」回填，否则任何会话/工作区变化都会把用户踢回
         * work 态。不清理当前会话 —— 用户可能马上点回项目继续聊。
         */
        const goHome = (): void => {
          storeInstance.actions.setHomePinned(true)
          storeInstance.actions.select(null)
          // 变体 A：首页宿主卡要可输入/可附件，draft 落点（workspace + blank 会话）
          // 异步就绪；失败静默进错误面，不阻塞回首页动作本身。
          void ensureDraftLanding()
        }
        // CV-091：分组 inject 回调（均经 api.ts → /canvas-studio/groups 路由）。
        const refreshGroups = async (): Promise<void> => {
          try {
            storeInstance.actions.setGroups(await listStudioGroups())
          } catch (cause) {
            failWith(cause, '分组加载失败')
          }
        }
        const createGroup = async (name: string): Promise<void> => {
          try {
            await createStudioGroup(name)
            await refreshGroups()
          } catch (cause) {
            failWith(cause, '分组创建失败')
          }
        }
        const renameGroup = async (groupId: string, name: string): Promise<void> => {
          try {
            await renameStudioGroup(groupId, name)
            await refreshGroups()
          } catch (cause) {
            failWith(cause, '分组重命名失败')
          }
        }
        const deleteGroup = async (groupId: string): Promise<void> => {
          try {
            await deleteStudioGroup(groupId)
            await refreshGroups()
          } catch (cause) {
            failWith(cause, '分组删除失败')
          }
        }
        const moveProjectToGroup = async (projectId: string, groupId: string | null): Promise<void> => {
          try {
            await moveStudioProjectToGroup(projectId, groupId)
            await refreshProjects()
          } catch (cause) {
            failWith(cause, '项目移动分组失败')
          }
        }
        /** 2026-12-22：重命名项目（只改显示名）；成功后重拉列表刷新展示。 */
        const renameProject = async (projectId: string, name: string): Promise<void> => {
          try {
            await renameStudioProject(projectId, name)
            await refreshProjects()
          } catch (cause) {
            failWith(cause, '项目重命名失败')
          }
        }
        // REQ-001：全局资产库回调（均经 api.ts → /canvas-studio/library 路由）。
        // 刷新走 refreshLibrary（失败经 failWith 归 store 错误面）；写操作的错误
        // **原样抛回调用方**（资产库页自己决定怎么呈现——重名 CS-LIB-002 这类
        // 预期错误不该炸掉项目列表的 phase，与分组 CRUD 的吞错模式刻意不同）。
        const refreshLibrary = async (): Promise<void> => {
          try {
            storeInstance.actions.setLibraryAssets(await listLibraryAssets())
          } catch (cause) {
            failWith(cause, '资产库加载失败')
          }
        }
        const createLibraryAssetAndRefresh = async (request: LibraryCreateRequest): Promise<LibraryAsset> => {
          const asset = await createLibraryAsset(request)
          await refreshLibrary()
          return asset
        }
        const updateLibraryAssetAndRefresh = async (id: string, request: LibraryUpdateRequest): Promise<LibraryAsset> => {
          const asset = await updateLibraryAsset(id, request)
          await refreshLibrary()
          return asset
        }
        const deleteLibraryAssetAndRefresh = async (id: string): Promise<void> => {
          await deleteLibraryAsset(id)
          await refreshLibrary()
        }
        const addLibraryAnchorAndRefresh = async (id: string, anchor: LibAnchorRef): Promise<LibraryAsset> => {
          const asset = await addLibraryAnchor(id, anchor)
          await refreshLibrary()
          return asset
        }
        const uploadLibraryMediaAndRefresh = async (id: string, file: File, label?: string): Promise<LibraryAsset> => {
          const asset = await uploadLibraryMedia(id, file, label)
          await refreshLibrary()
          return asset
        }
        // onboarding 欢迎屏入口：已有「示例项目」直接打开并预置节点，否则新建再预置。
        const createSampleProject = async (): Promise<void> => {
          storeInstance.actions.setCreating(true)
          try {
            const existing = storeInstance.getSnapshot().projects.find(entry => entry.name === '示例项目')
            const project = existing ?? await createStudioProject('示例项目')
            if (existing === undefined) await refreshProjects()
            await openProject(project)
            await seedProjectIfEmpty(project.id)
          } catch (cause) {
            failWith(cause, '示例项目创建失败')
          } finally {
            storeInstance.actions.setCreating(false)
          }
        }
        // 一键效果测试（2026-09-02）：串行编排「建项目 → 发测试指令 → 等回合空闲（测试驱动
        // 代答挂起问题）→ 收口门禁（代点确认落地 / 确认关键帧）」。会话绑定等待与回合空闲
        // 判据抽在 test-driver.ts（REQ-021 起与自动测试场景执行器共用同一份实现）。产物与
        // 报告由 Host 落盘（canvas.json / 效果测试报告.md），编排只负责驱动与进度回写。
        const runEffectTests = async (round: string, cases: readonly string[]): Promise<void> => {
          if (storeInstance.getSnapshot().effectTest?.running) return
          if (cases.length === 0) return
          storeInstance.actions.patchEffectTest({
            running: true, round, queue: [...cases], currentIndex: -1, currentLabel: null,
            done: [], failures: [], finished: false, message: null,
          })
          for (let index = 0; index < cases.length; index += 1) {
            const caseId = cases[index]!
            const label = `效果验证-${round}-${caseId}`
            storeInstance.actions.patchEffectTest({ currentIndex: index, currentLabel: label })
            try {
              const project = await createStudioProject(label)
              await refreshProjects()
              await openProject(project)
              const sessionId = await testDriver.waitSessionBound(project.dir, EFFECT_TEST_START_TIMEOUT_MS)
              // 发消息一律经唯一实现 `sendChatText`（内含聊天登录闸）：未登录时它弹
              // 登录窗 + 抛 CS-AUTH-001 ⇒ 落进本段 catch 的显式失败分支（错误面显示
              // 「需要登录」），而不是静默跑完却一条都没发出去。取不到会话才 CS-EFFECT-004。
              if (!await sendChatText(sessionId, `跑效果测试 ${caseId}（记为 ${round}）`)) {
                throwError('CS-EFFECT-004', { detail: 'conversation service undefined' })
              }
              await awaitTurnWithAutopilot(autopilotRuntime, sessionId, project.id, EFFECT_TEST_CASE_TIMEOUT_MS)
              await finishTurnGates(autopilotRuntime, sessionId, project.id, EFFECT_TEST_CASE_TIMEOUT_MS)
              const snapshot = storeInstance.getSnapshot().effectTest
              storeInstance.actions.patchEffectTest({ done: [...(snapshot?.done ?? []), label] })
            } catch (cause) {
              // D3 效果测试错误槽：文案交给统一错误系统决定 —— 登记的码用其
              // userMessage（开发模式附 [dev]），未登记的裸异常回退到 dev 细节
              // （面板是排障面，保留细节比隐藏更有用；用户面节点/toast 不这么做）。
              const failure = asCanvasError(cause)
              const action = routeError(failure, { devMode: isDevMode() })
              if (action.kind !== 'surface') {
                ctx.logger.warn(`[canvas-studio][${failure.code}] ${action.dev}`)
              }
              const message = action.kind === 'surface' ? action.message : action.dev
              const snapshot = storeInstance.getSnapshot().effectTest
              storeInstance.actions.patchEffectTest({
                done: [...(snapshot?.done ?? []), label],
                failures: [...(snapshot?.failures ?? []), `${label}: ${message}`],
              })
            }
          }
          const finished = storeInstance.getSnapshot().effectTest
          const succeeded = (finished?.done.length ?? 0) - (finished?.failures.length ?? 0)
          storeInstance.actions.patchEffectTest({
            running: false, currentIndex: -1, currentLabel: null, finished: true,
            message: `本轮 ${round} 完成：成功 ${succeeded} · 失败 ${finished?.failures.length ?? 0}。报告在各项目目录「效果测试报告.md」，跑 scripts/collect-effect-tests.mjs 归档。`,
          })
        }
        // ── REQ-021：应用内一键测试模式（「代驾」回归）────────────────────────
        // 场景执行器：建项目 → 逐条发送固定剧本 → 等回合空闲 → 拉持久化快照跑
        // 机器断言 → 报告覆盖写进测试项目目录。驱动与断言都是确定性代码（执行器
        // **不经过 LLM**，agent 在回合内自己调度）；回合空闲判据与 runEffectTests
        // 共用 test-driver.ts 的唯一实现。开关只控制浮窗可见（拍板④），跑不跑
        // 由用户在这里手点；同一时刻只允许一个场景在跑。
        let autoTestStopRequested = false
        /** 只读快照：报告记录「本次生效设置」（拍板：运行期间不改任何真实设置）。 */
        const autoTestEffectiveSettings = () => {
          const value = ctx.configForms
            .get<CanvasStudioConfig>('canvas-studio')
            .getSnapshot().value
          // 设置未就绪时按 schema 默认值兜底（与 host-config 的 default 同值；
          // 不 import config.ts 取 DEFAULT_RESOLUTION —— 它有 node:crypto，
          // 客户端 bundle 拖不动；档位默认值一律取 `resolution-tiers.ts` 的常量）。
          return {
            aspectRatio: value?.defaultAspectRatio ?? '16:9',
            videoProvider: value?.defaultVideoProvider ?? 'drama',
            // 历史键归一：设置文档里可能还存着旧版本写的 736p / 2k。
            // 兜底值与 host-config 的出厂默认一致：图片 720P、视频 1080P。
            imageResolution: normalizeResolutionId(value?.defaultImageResolution) ?? DEFAULT_RESOLUTION_ID,
            videoResolution: normalizeResolutionId(value?.defaultVideoResolution) ?? DEFAULT_VIDEO_RESOLUTION_ID,
          }
        }
        const runAutoTestScenario = async (scenario: AutoTestScenario): Promise<void> => {
          if (storeInstance.getSnapshot().autoTest?.running) return
          const originProjectId = storeInstance.getSnapshot().selectedProjectId
          const startedAt = Date.now()
          const logs: { at: number; text: string; kind: 'info' | 'pass' | 'fail' }[] = []
          const appendLog = (text: string, kind: 'info' | 'pass' | 'fail' = 'info'): void => {
            logs.push({ at: Date.now(), text, kind })
            storeInstance.actions.patchAutoTest({ log: [...logs] })
          }
          autoTestStopRequested = false
          storeInstance.actions.patchAutoTest({
            running: true, scenarioId: scenario.id, scenarioLabel: scenario.label, round: null,
            currentStep: '准备：创建测试项目', projectId: null, projectName: null,
            log: [], checkpoints: [], reportProjectId: null, reportProjectName: null,
            originProjectId, finished: false, ok: null, message: null,
          })
          // 开场完整性守卫：场景引用的检查点 id 必须都在注册表内 —— 两侧任何漂移
          // 当场红（fail-fast），而不是跑到一半才红。
          const integrity = scenarioCheckpointErrors(scenario, AUTO_TEST_CHECKPOINTS)
          if (integrity.length > 0) {
            appendLog(integrity.join('；'), 'fail')
            storeInstance.actions.patchAutoTest({
              running: false, finished: true, ok: false, currentStep: null,
              message: '场景定义与检查点注册表不一致（见日志），未执行。',
            })
            return
          }
          const effective = autoTestEffectiveSettings()
          // 轮次号沿用 效果验证-R#（拍板①：吃到既有启动清扫；口径与 ProjectList 一致）。
          const maxRound = storeInstance.getSnapshot().projects.reduce((acc, project) => {
            const match = /^效果验证-R(\d+)-/.exec(project.name)
            return match === null ? acc : Math.max(acc, Number(match[1]))
          }, 0)
          const round = `R${String(maxRound + 1).padStart(3, '0')}`
          const label = `效果验证-${round}-${scenario.shortName}`
          const checkpointLines: AutoTestCheckpointLine[] = []
          let project: StudioProject | null = null
          try {
            storeInstance.actions.patchAutoTest({ round })
            project = await createStudioProject(label)
            await refreshProjects()
            storeInstance.actions.patchAutoTest({ projectId: project.id, projectName: project.name })
            appendLog(`项目已创建：${project.name}`)
            await openProject(project)
            const sessionId = await testDriver.waitSessionBound(project.dir, EFFECT_TEST_START_TIMEOUT_MS)
            appendLog('会话已绑定项目目录，开始逐条发送剧本')
            for (let turn = 0; turn < scenario.scriptTurns.length; turn += 1) {
              if (autoTestStopRequested) break
              // 发送前先收口上一轮遗留的门禁（turn 0 是全新项目、尚无故事板，不做必败的
              // 落地尝试；其余轮次覆盖「上轮落地被阻断后重试 / 挂起问题代答」）。
              if (turn > 0) {
                await finishTurnGates(autopilotRuntime, sessionId, project.id, EFFECT_TEST_CASE_TIMEOUT_MS)
                if (autoTestStopRequested) break
              }
              const turnText = scenario.scriptTurns[turn]!
              const turnName = turn === 0 ? '创意剧本' : `追加指令 ${turn}`
              storeInstance.actions.patchAutoTest({ currentStep: `第 ${turn + 1} 轮：发送${turnName}，等待 agent 回合结束（上限 50 分钟）` })
              // 与 runEffectTests 同款：经唯一实现 `sendChatText`（内含聊天登录闸）。
              // 未登录抛 CS-AUTH-001 → 本段显式失败分支（**不是**静默吞错）。
              if (!await sendChatText(sessionId, turnText)) {
                throwError('CS-EFFECT-004', { detail: 'conversation service undefined' })
              }
              await awaitTurnWithAutopilot(autopilotRuntime, sessionId, project.id, EFFECT_TEST_CASE_TIMEOUT_MS)
              if (autoTestStopRequested) break
              // 回合结束先收口门禁（代点「确认落地」/「确认关键帧」并等续跑回合结束），
              // 再拉持久化快照跑断言 —— 断言看到的是阶段二推进后的最终态。
              storeInstance.actions.patchAutoTest({ currentStep: `第 ${turn + 1} 轮：收口门禁（代点确认落地 / 确认关键帧），等待续跑回合结束` })
              await finishTurnGates(autopilotRuntime, sessionId, project.id, EFFECT_TEST_CASE_TIMEOUT_MS)
              if (autoTestStopRequested) break
              appendLog(`第 ${turn + 1} 轮（${turnName}）回合结束，拉取持久化快照跑机器断言`)
              // 检查点只用持久化状态（拍板口径）：画布文档 / 产物历史 / 队列快照，
              // 不碰会话流。
              const [canvas, history] = await Promise.all([
                loadStudioCanvas(project.id),
                getStudioAssetHistory(project.id),
              ])
              const queue = await fetchStudioGenerateQueue()
              const snapshots = {
                project,
                nodes: canvas.nodes,
                history: history.entries,
                queue,
                expectedImageResolution: effective.imageResolution,
                expectedVideoResolution: effective.videoResolution,
              }
              const group = scenario.checkpointGroups.find(entry => entry.turn === turn)
              const results = runAutoTestCheckpoints(group?.checkpointIds ?? [], snapshots, turn)
              for (const result of results) {
                checkpointLines.push({ turn, ...result })
                appendLog(`[${result.pass ? 'PASS' : 'FAIL'}] ${result.label}`, result.pass ? 'pass' : 'fail')
              }
              storeInstance.actions.patchAutoTest({ checkpoints: checkpointLines.map(line => ({ ...line })) })
              // 报告覆盖写进测试项目目录（拍板②；写失败不中断场景，日志留痕，
              // 下一轮断言后会再写）。
              try {
                const markdown = buildAutoTestReport({
                  scenarioId: scenario.id,
                  scenarioLabel: scenario.label,
                  scenarioVersion: scenario.version,
                  round,
                  projectName: project.name,
                  projectDir: project.dir,
                  startedAt,
                  finishedAt: Date.now(),
                  appVersion: 'canvas-studio client (dev)',
                  effective,
                  results: checkpointLines,
                  snapshots,
                  sentTurns: [...scenario.scriptTurns],
                  // 浮窗执行日志随报告落盘（P0-a）：此前日志只活在前端内存，排障
                  // 必须去翻会话转录（R001 实证）。快照拷贝，报告拿到的是当刻定值。
                  logs: logs.map(entry => ({ ...entry })),
                })
                await saveTestReport(project.id, markdown)
                storeInstance.actions.patchAutoTest({ reportProjectId: project.id, reportProjectName: project.name })
                appendLog(`test-report.md 已更新（累计断言 ${checkpointLines.length} 条）`)
              } catch (cause) {
                appendLog(`报告写入失败：${cause instanceof Error ? cause.message : String(cause)}`, 'fail')
              }
            }
            const failed = checkpointLines.filter(entry => !entry.pass)
            const stopped = autoTestStopRequested
            storeInstance.actions.patchAutoTest({
              running: false, finished: true, currentStep: null,
              ok: failed.length === 0 && !stopped,
              message: stopped
                ? `场景已手动停止（轮次 ${round}）：断言 ${checkpointLines.length - failed.length}/${checkpointLines.length} 通过，报告已保留在测试项目目录。`
                : `场景完成（${round}）：断言 ${checkpointLines.length - failed.length}/${checkpointLines.length} 通过${failed.length > 0 ? `，失败 ${failed.length} 条` : ''}。报告在测试项目目录 test-report.md。`,
            })
          } catch (cause) {
            // 错误口径与 runEffectTests 一致：登记的码用统一错误系统的 userMessage
            // （浮窗是排障面，未登记的裸异常保留 dev 细节）。
            const failure = asCanvasError(cause)
            const action = routeError(failure, { devMode: isDevMode() })
            const message = action.kind === 'surface' ? action.message : action.dev
            appendLog(`执行中断：${message}`, 'fail')
            storeInstance.actions.patchAutoTest({
              running: false, finished: true, currentStep: null, ok: false,
              message: `场景中断（${round}）：${message}${project !== null ? '。报告与已落盘产物保留在测试项目目录。' : ''}`,
            })
          }
        }
        /** 借鉴+翻拍 3v3 执行器的依赖接线（编排主体外提到 ./experiment-runner.ts）。 */
        const experimentDeps: ExperimentDeps = {
          store: storeInstance, createProject: (label) => createStudioProject(label),
          refreshProjects, openProject, driver: testDriver, send: sendChatText,
          autopilot: autopilotRuntime,
          isStopRequested: () => autoTestStopRequested,
          clearStopRequested: () => { autoTestStopRequested = false },
        }
        /** 请求停止当前场景：取消当前回合（waitAgentTurn 随之空闲返回），执行器在两条回合之间落停。 */
        const stopAutoTest = (): void => {
          autoTestStopRequested = true
          void cancelCurrentTurn().catch(() => {})
        }
        /**
         * 清理全部历史测试项目（名字匹配 效果验证-R#；**含有内容的也删** ——
         * 既有启动清扫只回收空项目，场景项目要靠这里显式回收）。沿用
         * deleteStudioProject 的删除语义（注册表移除 + 目录彻底删除）与
         * deleteProject 的 workspace 摘除路径，不另写删除逻辑；单个失败不阻塞
         * 其余（完成后 refreshProjects，返回实删数量供浮窗汇报）。
         */
        const cleanupTestProjects = async (): Promise<number> => {
          const targets = storeInstance.getSnapshot().projects
            .filter(project => /^效果验证-R\d+/.test(project.name))
          let removed = 0
          for (const project of targets) {
            try {
              await deleteStudioProject(project.id)
              const bound = ctx.workspaces.list.getSnapshot().items.find(item => item.path === project.dir)
              if (bound !== undefined) await ctx.workspaces.delete(bound.workspaceId)
              removed += 1
            } catch (cause) {
              ctx.logger.warn(`canvas-studio: cleanup test project ${project.name} failed: ${cause instanceof Error ? cause.message : String(cause)}`)
            }
          }
          await refreshProjects()
          return removed
        }
        const deleteProject = async (projectId: string): Promise<void> => {
          try {
            // CV-033：先取项目目录 —— 删除目录后要同步摘除绑定的 DSH
            // workspace，否则 workspace 残留占用项目名，新建同名项目时
            // rename 报 workspace-name-conflict（用户实测复现）。
            const project = storeInstance.getSnapshot().projects.find(entry => entry.id === projectId)
            await deleteStudioProject(projectId)
            if (project !== undefined) {
              const bound = ctx.workspaces.list.getSnapshot().items.find(item => item.path === project.dir)
              if (bound !== undefined) {
                // CV-297：**会话也要摘**。workspace 摘了、会话还挂在 sessionSvc 里
                // （cwd 指向已删目录）⇒ 磁盘上积累「永久无效会话」；一旦被「最近会话
                // 恢复 / 首页发送」捞出来，agent 所有画布工具都会报「未绑定任何项目」，
                // 而且布局回落首页（用户看到的就是：没切页面、还在首页对话）。
                for (const sessionId of bound.sessionIds) {
                  void ctx.workspaces.archiveSession(sessionId).catch(() => {})
                }
                await ctx.workspaces.delete(bound.workspaceId)
              }
            }
            await refreshProjects()
            if (storeInstance.getSnapshot().selectedProjectId === projectId) {
              storeInstance.actions.select(null)
              storeInstance.actions.clearProject(projectId)
              // 删除后自动切换下一个项目：必须走与点击项目行相同的 openProject
              // 链路（workspace 绑定 → 恢复/新建会话 → 载入画布）。若只靠
              // syncActiveProject 的 workspace→项目映射，它只 select + 载画布、
              // 不绑会话 —— 表现为「列表选中了，对话区却停在空 Hero」（用户实测）。
              // workspaces 快照经 SSE 异步投影：被删 workspace 若还没从 items 摘除，
              // recentWorkspaceId 仍指向已删目录 → resolveActiveProjectId 返回 null。
              // 所以先等投影落地（带超时兜底），再算下一个项目。
              if (project !== undefined) {
                const deadline = Date.now() + 5000
                while (
                  ctx.workspaces.list.getSnapshot().items.some(item => item.path === project.dir)
                  && Date.now() < deadline
                ) {
                  await new Promise(resolve => { setTimeout(resolve, 100) })
                }
              }
              const nextId = resolveActiveProjectId()
              const next = nextId === null
                ? undefined
                : storeInstance.getSnapshot().projects.find(entry => entry.id === nextId)
              if (next !== undefined) await openProject(next)
              else {
                // 删除的是当前选中项目、又没有可自动切换的目标 → 落回首页。这条
                // 路径不经 goHome，必须补齐 goHome 的同款两件套：
                // ① setHomePinned(true) —— 置首页意图，防后续 workspace 抖动经
                //    syncActiveProject 把用户踢回 work 态；
                // ② ensureDraftLanding() —— 当前会话刚被上面的 CV-297 archiveSession
                //    摘掉，宿主 composer 已无会话可绑，不重绑就卡死在 inert
                //    「选择一个工作区开始」虚线卡（全控件禁用、控制条消失）。
                //    订阅侧的 maybeDraftLanding 救不了这一场：归档的 SSE 事件多半
                //    先于 select(null) 到达（那一刻 selectedProjectId 还是被删项目
                //    → 守卫拦下），之后不再有 workspaces/sessions 变化 → 永不再触发。
                //    ensureDraftLanding 幂等（draftLanding 去重 + 短路），与订阅侧
                //    重复触发安全；会话重建走 workspace.create（按 path 幂等）+
                //    startSession（复用 blank），代价约等于零。
                storeInstance.actions.setHomePinned(true)
                void ensureDraftLanding()
              }
            }
          } catch (cause) {
            failWith(cause, '项目删除失败')
          }
        }
        return {
          layout,
          actions: storeInstance.actions,
          refreshProjects,
          createProject,
          // REQ-005 / CV-256：回首页（homePinned 短路，见下方 syncActiveProject 注释）。
          // v1.3 变体 A：创意提交走宿主发送拦截（DivertConversation 的 lobby 认领），
          // createProjectFromIdea / sendFirstMessage 三态链路随 LobbyComposer 退役。
          goHome,
          // CV-277：历史面板批量清理失效产物后重载画布（服务端已移除节点）。
          reloadCanvas: reloadCanvasQueued,
          openProject,
          deleteProject,
          renameProject,
          createSampleProject,
          // CV-091：分组 CRUD + 移动（左侧栏可折叠分组）。
          refreshGroups,
          createGroup,
          renameGroup,
          deleteGroup,
          moveProjectToGroup,
          // REQ-001：全局资产库（清单缓存 + CRUD/锚点，写错误抛回调用方呈现）。
          refreshLibrary,
          createLibraryAsset: createLibraryAssetAndRefresh,
          updateLibraryAsset: updateLibraryAssetAndRefresh,
          deleteLibraryAsset: deleteLibraryAssetAndRefresh,
          addLibraryAnchor: addLibraryAnchorAndRefresh,
          uploadLibraryMedia: uploadLibraryMediaAndRefresh,
          persistCanvas,
          retryNode,
          cancelCurrentTurn,
          refreshWorkflow,
          confirmKeyframes,
          rejectKeyframes,
          landStoryboard,
          fetchStoryboardVersions,
          archiveStoryboardVersion,
          restoreStoryboardVersion,
          renameStoryboardVersion,
          fetchStoryboardDiff,
          // 一键效果测试：串行跑指定用例（建项目 → 发指令 → 等空闲）。
          runEffectTests,
          // REQ-021：自动测试场景执行器（建项目 → 逐条发送 → 机器断言 → 报告落盘）。
          runAutoTestScenario,
          runExperiment6: () => runExperiment6Impl(experimentDeps),
          stopAutoTest,
          cleanupTestProjects,
          // CV-066：装载 / 卸载 skill（store + skills.json 持久化）。
          activateSkill,
          deactivateSkill,
          // 设置弹窗：绑定 'canvas-studio' 命名空间作用域 + 惰性凭据客户端。
          settingsScope: ctx.configForms,
          // 0.2.1：凭据与模型设置走 `remote.<namespace>` 命名空间服务（子 fiber
          // inject 已等三座位就绪）。旧 `connection.api` 门面已随 0.1.x 删除。
          getCredentials: () => (ctx.get('remote.credentials') as CanvasStudioCredentials | undefined),
          // 模型设置：惰性组装三域命名空间服务（llm/settings/credentials）。
          // 与桌面 dsh 原生「模型」设置共享同一份存储，状态对等。
          getModelApi: () => ({
            llm: ctx.get('remote.llm'),
            settings: ctx.get('remote.settings'),
            credentials: ctx.get('remote.credentials'),
          }) as CanvasStudioModelApi,
          // 资产库位置：复用 dsh 官方 client API `ctx.workspaces.pickDirectory()`，
          // 它在 macOS/Linux/Windows 都走宿主原生文件夹选择器（macOS→osascript、
          // Linux→Zenity/KDialog、Windows→IFileOpenDialog），返回的路径 dsh Host
          // 已校验可写，无需额外 validate 步骤。
          getDirectoryPicker: () => ({ pick: () => ctx.uiWorkspace.pickDirectory() }),
          // CV-114：把素材插成聊天输入框里的真 chip（不可用时降级纯文本）。
          insertAssetChip: insertAssetChipForNode,
          // 2026-12-23：素材 chip + 说明一起填进输入框（图片「交给 agent 处理」卡）。
          insertAgentTask,
          // CV-124：把技能插成聊天输入框里的真 chip（同上降级策略）。
          insertSkillChip: insertSkillChipEntry,
          insertLibChip: insertLibChipForId,
          fillComposerText,
          focusComposer,
          // 主题分区复用桌面 dsh-client-ui-theme 运行时（切换全局浅色/深色/跟随系统）。
          theme: ctx.theme,
          // 无 subscribe 的 ThemeRuntime 把订阅透出来（覆盖层 iframe 靠它重渲染换色板）。
          subscribeTheme: (listener: () => void) => ctx.on('theme/change', () => { listener() }),
          // 组件经 useStudio 读取同一个实例（hooks 舱绑定为 use<Name>）。
          hooks: { studio: storeInstance },
        }
      },
    } as never, StudioFrame)
    return () => {
      disposeRegistration()
    }
  }, 'canvas-studio: studio root frame')
}
