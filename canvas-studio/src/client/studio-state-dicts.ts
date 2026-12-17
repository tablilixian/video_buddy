/**
 * Canvas Studio「三态 / 账号 / 加载 / 错误卡」文案字典（`studio.state` namespace）。
 *
 * 与 `studio-locale-dicts.ts`（studio.common，欢迎屏）分 namespace 的理由：
 * 一个 namespace 一个 owner、key 集合适中更好维护；三态文案由 `brand-copy.ts`
 * 集中定义，本字典的 zh 值直接**引用那些常量**——中文真值仍只有 brand-copy
 * 一份，避免翻译字典与常量表两处中文各自漂移（守卫测试钉住这一点）。
 *
 * en 用 `Record<StudioStateKey, string>` 锁死与 zh 完全一致的 key 集。
 * 纯函数 `error-card-plan.ts` 不 import 本字典（它要保持 Host 侧可用），
 * 而是返回「文案 key」，由 React 组件 `StudioErrorState` 用 t(key) 渲染。
 */
import {
  ACCOUNT_COPY, EMPTY_COPY, ERROR_COPY, LOADING_COPY, LOBBY_COPY, SLATE_COPY,
} from '../brand-copy.js'

/** 中文真值：直接引用 brand-copy 常量（单一真值源）。 */
export const zh = {
  // 空态
  canvasEmptyTitle: EMPTY_COPY.canvasEmptyTitle,
  canvasEmptyHint: EMPTY_COPY.canvasEmptyHint,
  noProject: EMPTY_COPY.noProject,
  projectEmpty: EMPTY_COPY.projectEmpty,
  // 创作台引导
  lobbyHint: LOBBY_COPY.hint,
  // 开拍前条
  slateTag: SLATE_COPY.tag,
  slatePlanUnset: SLATE_COPY.planUnset,
  slateTitle: '待开拍项目',
  // 账号态（greet 在 studio.common，不重复）
  signedOut: ACCOUNT_COPY.signedOut,
  accountLocal: ACCOUNT_COPY.local,
  localHint: ACCOUNT_COPY.localHint,
  authDefaultUserName: '用户',
  // 加载态（stage 函数无调用点，不纳入）
  loadingProjects: LOADING_COPY.projects,
  loadingCanvas: LOADING_COPY.canvas,
  // 错误卡三态 + 按钮 + 关闭
  errorRetryable: ERROR_COPY.retryable,
  errorRetry: ERROR_COPY.retry,
  errorConfigTitle: ERROR_COPY.configTitle,
  errorConfigHint: ERROR_COPY.configHint,
  errorOpenSettings: ERROR_COPY.openSettings,
  errorUnreachableTitle: ERROR_COPY.unreachableTitle,
  errorUnreachableHint: ERROR_COPY.unreachableHint,
  errorTerminalTitle: ERROR_COPY.terminalTitle,
  errorTerminalHint: ERROR_COPY.terminalHint,
  errorDismiss: ERROR_COPY.dismiss,
  errorCloseLabel: ERROR_COPY.closeLabel,
} as const

export type StudioStateKey = keyof typeof zh

/**
 * 英文版。翻译纪律：
 * - 按钮/胶囊等窄容器文案尽量短（Retry / Dismiss / Open settings）；
 * - 标题短句自然表达，不逐字直译；
 * - 含 {n}/{safe}/{label} 占位符的错误文案在 errors/catalog（P2 处理），这里只放
 *   ERROR_COPY 里的静态提示句。
 */
export const en: Record<StudioStateKey, string> = {
  canvasEmptyTitle: 'Your canvas is empty',
  canvasEmptyHint: 'Describe your idea in the chat on the right — the agent will set everything up. You can also drop in images or right-click to add assets.',
  noProject: 'Open or create a project to start creating',
  projectEmpty: 'No projects yet — describe your idea in the studio and press Enter to create',
  lobbyHint: 'Describe your idea — storyboard, character design, scenes and final cut, all arranged by the agent. Press Enter to start.',
  slateTag: 'Not started',
  slatePlanUnset: 'Specs pending · confirmed by AI',
  slateTitle: 'Project not started',
  signedOut: 'Not signed in',
  accountLocal: 'Local mode',
  localHint: 'No account system configured',
  authDefaultUserName: 'User',
  loadingProjects: 'Loading projects…',
  loadingCanvas: 'Loading canvas…',
  errorRetryable: 'Something went wrong. Retry?',
  errorRetry: 'Retry',
  errorConfigTitle: 'Configuration missing',
  errorConfigHint: 'Check the Drama API base URL and key in settings.',
  errorOpenSettings: 'Open settings',
  errorUnreachableTitle: 'Service unreachable',
  errorUnreachableHint: 'The generation service did not respond. Make sure the Drama backend is running, then retry.',
  errorTerminalTitle: 'No retry needed',
  errorTerminalHint: 'This step is complete or can no longer be run. Continue with the instructions above.',
  errorDismiss: 'Got it',
  errorCloseLabel: 'Dismiss',
}
