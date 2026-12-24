/**
 * P1 登录闭环：客户端登录态 store（supabase-js 唯一持有者）。
 *
 * 设计约束（方案拍板 2026-10-15）：
 * - PKCE verifier 依赖本页面 storage ⇒ supabase-js 必须留在 renderer（参考文档
 *   §0②）；`flowType:'pkce'`、`detectSessionInUrl:false` 两个配置绝不能动
 *   （回调 URL 由 Host loopback 捕获，不在本页地址栏）。
 * - 授权页必须走系统浏览器：`skipBrowserRedirect:true` + `window.open`（Electron
 *   的 setWindowOpenHandler 白名单放行 http/https → shell.openExternal）。
 * - client 是唯一 session 持有者并负责刷新（autoRefreshToken）；Host 只收推送
 *   （boot / SIGNED_IN / TOKEN_REFRESHED / SIGNED_OUT 四时机 + visibilitychange 补推）。
 * - 等待回调：轮询 `GET /canvas-studio/auth/pending`（1s，5min 上限）——PKCE code
 *   本身 5 分钟过期，超时自动复位，不再卡「等待回调」。
 *
 * 框架无关（不用 React state 存登录态）：subscribe/getSnapshot 形态直配
 * useSyncExternalStore；模块级单例，`initAuthStore` 幂等。
 */
import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js'
import { AUTH_REFRESH_EVENT } from '../../auth-refresh-contract.js'
import { fetchPendingAuthCallback, pushAuthSession, startAuthLoopback } from '../api.js'
import { onAppFocus } from '../refresh-signal.js'
import { zh as uiZh } from '../studio-ui-dicts.js'

/** 登录态。`unconfigured` = 设置里 Supabase 未配置（入口降级隐藏）。 */
export type AuthStatus = 'unconfigured' | 'signed-out' | 'signing-in' | 'signed-in'

export interface AuthUser {
  userId: string
  email: string | null
  /** 展示名：Google profile 的 full_name / name，缺省取邮箱前缀（都没有时由 UI 按语言渲染占位名）。 */
  name: string
  /** 昵称与邮箱前缀都缺失时为 true —— UI 用字典的默认用户名，而不是写死中文。 */
  isDefaultName?: boolean
}

/** 登录流程文案的字典 key（`studio.ui`）—— UI 按当前语言渲染。 */
export type AuthMessageKey =
  | 'authNoticeApplyingUrl'
  | 'authNoticeBrowserOpened'
  | 'authErrorDenied'
  | 'authErrorNoCode'
  | 'authErrorExchange'
  | 'authErrorNoUrl'
  | 'authErrorTimeout'
  | 'authErrorDetail'

export interface AuthMessageModel {
  readonly key: AuthMessageKey
  readonly params?: Readonly<Record<string, string>>
}

interface AuthMessage {
  readonly text: string
  readonly model: AuthMessageModel
}

/** 由字典 zh 真值生成兜底文案 + 供 UI 按语言渲染的结构化模型。 */
function authMessageOf(key: AuthMessageKey, params?: Record<string, string>): AuthMessage {
  const template: string = uiZh[key]
  const text = params === undefined
    ? template
    : template.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? params[name]! : match))
  const model: AuthMessageModel = params === undefined ? { key } : { key, params }
  return { text, model }
}

export interface AuthState {
  status: AuthStatus
  user: AuthUser | null
  /** 登录流程的可读错误（中文兜底 / 兼容字段；UI 用 errorModel 按当前语言渲染）。 */
  error: string | null
  /** 流程中的过程提示（中文兜底 / 兼容字段；UI 用 noticeModel 按当前语言渲染）。 */
  notice: string | null
  /** 错误的结构化文案模型（UI 按当前语言渲染）。 */
  errorModel: AuthMessageModel | null
  /** 过程提示的结构化文案模型（UI 按当前语言渲染）。 */
  noticeModel: AuthMessageModel | null
}

/** PKCE code 的有效期（Supabase 侧 5 分钟）；到点自动复位 UI。 */
const SIGNIN_TIMEOUT_MS = 5 * 60 * 1000
/** 回调轮询间隔：本机 loopback，1s 足够灵敏且无压力。 */
const POLL_INTERVAL_MS = 1000

/** Host 推送失败时的有限重试次数 / 间隔（ack 闭环，避免静默丢推送）。 */
const PUSH_RETRY_COUNT = 2
const PUSH_RETRY_DELAY_MS = 150
/** 续期刚落地时，允许吸收多少个「旧 token 在途请求」迟到的 401。 */
const STALE_AUTH_ERROR_BUDGET = 8
/** 静默续期的有界窗口：60s 内超过 3 次 = 新 token 仍被拒，转弹登录窗。 */
const RENEW_WINDOW_MS = 60_000
const RENEW_MAX_PER_WINDOW = 3
/** 后台节流下 autoRefreshToken 定时器可能被压后，显式补扫的间隔。 */
const AUTH_SESSION_CHECK_MS = 5 * 60 * 1000

let client: SupabaseClient | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let pollDeadline = 0
/** 合并并发 refreshSession：refresh token 是一次性轮换的，不容许两个持有者同时刷。 */
let inFlightRefresh: Promise<boolean> | null = null
/** 最近一次成功推给 Host 的 access token（用于识别「刷新没换到新 token」）。 */
let lastPushedToken: string | null = null
/** 本轮续期后剩余的「迟到 401」吸收额度。 */
let staleAuthErrorBudget = 0
let renewWindowStart = 0
let renewCountInWindow = 0
/** 登出 / 重配时递增，作废在途的续期与推送（防旧会话回灌）。 */
let authEpoch = 0
let visibilityPushInstalled = false
let state: AuthState = {
  status: 'unconfigured',
  user: null,
  error: null,
  notice: null,
  errorModel: null,
  noticeModel: null,
}
const listeners = new Set<() => void>()

function setState(next: AuthState): void {
  state = next
  for (const listener of listeners) listener()
}

/** useSyncExternalStore 三件套之一：读快照。 */
export function getAuthState(): AuthState {
  return state
}

/** useSyncExternalStore 三件套之二：订阅。 */
export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Supabase 会话 → 展示用户（Google profile 元数据）。 */
function userOf(session: Session): AuthUser {
  const meta = (session.user.user_metadata ?? {}) as {
    full_name?: unknown
    name?: unknown
    email?: unknown
  }
  const email = typeof meta.email === 'string' && meta.email !== '' ? meta.email : session.user.email ?? null
  const rawName = typeof meta.full_name === 'string' && meta.full_name !== ''
    ? meta.full_name
    : typeof meta.name === 'string' && meta.name !== '' ? meta.name : ''
  const emailPrefix = email !== null ? email.split('@', 1)[0] ?? '' : ''
  const name = rawName !== '' ? rawName : (emailPrefix !== '' ? emailPrefix : 'User')
  return { userId: session.user.id, email, name, isDefaultName: rawName === '' && emailPrefix === '' }
}

/** 四时机推送：把最新会话覆盖进 Host 内存缓存（SIGNED_OUT 清空）；有限重试并返回是否落地。 */
async function pushSession(event: string, session: Session | null): Promise<boolean> {
  const payload = session === null ? null : {
    accessToken: session.access_token,
    expiresAt: typeof session.expires_at === 'number' ? session.expires_at : null,
    userId: session.user.id,
    email: userOf(session).email,
  }
  for (let attempt = 0; attempt <= PUSH_RETRY_COUNT; attempt += 1) {
    try {
      await pushAuthSession(event, payload)
      if (payload !== null) lastPushedToken = payload.accessToken
      return true
    } catch {
      if (attempt < PUSH_RETRY_COUNT) {
        await new Promise((resolve) => { setTimeout(resolve, PUSH_RETRY_DELAY_MS) })
      }
    }
  }
  return false
}

/** 初始化（幂等）：建 supabase client + 订阅 auth 事件 + 恢复既有会话。 */
export function initAuthStore(config: { supabaseUrl: string; supabasePublishableKey: string }): void {
  if (client !== null) return
  const url = config.supabaseUrl.trim()
  const key = config.supabasePublishableKey.trim()
  if (url === '' || key === '') {
    setState({ status: 'unconfigured', user: null, error: null, notice: null, errorModel: null, noticeModel: null })
    return
  }
  client = createClient(url, key, {
    auth: {
      flowType: 'pkce',
      detectSessionInUrl: false, // 回调由 Host loopback 捕获，不在本页地址栏
      persistSession: true,
      autoRefreshToken: true, // 刷新归 client；Host 只收推送
    },
  })
  client.auth.onAuthStateChange((event, session) => {
    void pushSession(event, session)
    if (event === 'SIGNED_OUT') {
      authEpoch += 1
      staleAuthErrorBudget = 0
      lastPushedToken = null
      stopPolling()
      setState({ status: 'signed-out', user: null, error: null, notice: null, errorModel: null, noticeModel: null })
      return
    }
    if (session !== null) {
      stopPolling()
      setState({ status: 'signed-in', user: userOf(session), error: null, notice: null, errorModel: null, noticeModel: null })
    }
  })
  // 冷启动恢复：有既有会话 → signed-in（onAuthStateChange 的 INITIAL_SESSION 也会
  // 触发同一 setState，这里显式再走一次是无害幂等）。
  void client.auth.getSession().then(({ data }) => {
    if (data.session !== null) {
      void pushSession('INITIAL_SESSION', data.session)
      setState({ status: 'signed-in', user: userOf(data.session), error: null, notice: null, errorModel: null, noticeModel: null })
    } else {
      setState({ status: 'signed-out', user: null, error: null, notice: null, errorModel: null, noticeModel: null })
    }
  }).catch(() => {
    setState({ status: 'signed-out', user: null, error: null, notice: null, errorModel: null, noticeModel: null })
  })
}

function stopPolling(): void {
  if (pollTimer !== null) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

/** 回调 URL 校验 + code 换会话（对应参考文档 handleCallback）。 */
async function handleCallback(raw: string): Promise<void> {
  if (client === null) return
  const callback = new URL(raw)
  const denied = callback.searchParams.get('error_description')
    ?? callback.searchParams.get('error_code')
    ?? callback.searchParams.get('error')
  if (denied !== null) {
    stopPolling()
    const message = authMessageOf('authErrorDenied', { detail: denied })
    setState({
      status: 'signed-out', user: null,
      error: message.text, notice: null,
      errorModel: message.model, noticeModel: null,
    })
    return
  }
  const code = callback.searchParams.get('code')
  if (code === null) {
    stopPolling()
    const message = authMessageOf('authErrorNoCode')
    setState({
      status: 'signed-out', user: null,
      error: message.text, notice: null,
      errorModel: message.model, noticeModel: null,
    })
    return
  }
  const { error } = await client.auth.exchangeCodeForSession(code)
  if (error !== null) {
    stopPolling()
    const message = authMessageOf('authErrorExchange', { detail: error.message })
    setState({
      status: 'signed-out', user: null,
      error: message.text, notice: null,
      errorModel: message.model, noticeModel: null,
    })
  }
  // 成功路径由 onAuthStateChange(SIGNED_IN) 收尾（停轮询 + 切态）。
}

/**
 * Google 登录全流程：起 loopback → 申请授权地址 → 系统浏览器打开 → 轮询回调 →
 * 换会话。状态经 store 推给 UI；任何失败落回 signed-out 并带可读 error。
 */
export async function beginGoogleSignIn(): Promise<void> {
  if (client === null || state.status === 'signing-in' || state.status === 'signed-in') return
  const applying = authMessageOf('authNoticeApplyingUrl')
  setState({
    ...state,
    status: 'signing-in',
    error: null,
    errorModel: null,
    notice: applying.text,
    noticeModel: applying.model,
  })
  // 全流程不裸抛（error-system-guards 守卫）：任何失败直接落 signed-out + 可读 error。
  const fail = (message: AuthMessage): void => {
    stopPolling()
    setState({
      status: 'signed-out', user: null,
      error: message.text, notice: null,
      errorModel: message.model, noticeModel: null,
    })
  }
  /** 外部原因（Supabase / 网络）原样展示：模型用 {detail} 直通，不翻译服务端原文。 */
  const failRaw = (detail: string): void => {
    fail(authMessageOf('authErrorDetail', { detail }))
  }
  try {
    const redirectTo = await startAuthLoopback()
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true }, // 两个都不能动（参考文档 §4 坑 1）
    })
    if (error !== null) { failRaw(error.message); return }
    if (data.url === null) { fail(authMessageOf('authErrorNoUrl')); return }
    window.open(data.url, '_blank', 'noopener')
    const opened = authMessageOf('authNoticeBrowserOpened')
    setState({
      ...state,
      notice: opened.text,
      noticeModel: opened.model,
    })
    // 轮询回调（1s），5min 超时复位（PKCE code 过期 + 用户关浏览器的退路）。
    pollDeadline = Date.now() + SIGNIN_TIMEOUT_MS
    stopPolling()
    pollTimer = setInterval(() => {
      void (async () => {
        if (client === null) { stopPolling(); return }
        if (Date.now() > pollDeadline) {
          fail(authMessageOf('authErrorTimeout'))
          return
        }
        try {
          const { active, callbackUrl } = await fetchPendingAuthCallback()
          if (active && callbackUrl !== null) await handleCallback(callbackUrl)
        } catch {
          // 单次轮询失败（webserver 抖动）：忽略，下一轮重试；超时兜底在上方。
        }
      })()
    }, POLL_INTERVAL_MS)
  } catch (cause) {
    failRaw(cause instanceof Error ? cause.message : String(cause))
  }
}

/** 退出登录：supabase 清会话，SIGNED_OUT 事件统一收尾（含清 Host 缓存）。 */
export async function signOutAuth(): Promise<void> {
  if (client === null) return
  await client.auth.signOut()
  // 竞态窗收口（2026-10-15）：`onAuthStateChange` 里的推送是 **fire-and-forget**
  //（见 pushSession），`await signOut()` 只保证 supabase 自己清了会话，不保证
  // Host 内存缓存已清 —— 「退出登录 → 立刻点重试/发消息」时，Host 里还挂着旧
  // token，请求会带着它出去。这里显式再推一次 null 并**等它落地**（幂等覆盖）。
  await pushAuthSession('SIGNED_OUT', null).catch(() => undefined)
}

// ── L1 前置闸（2026-10-15，P2 续）────────────────────────────────────────────

/**
 * 「这个入口是否需要登录」的**唯一纯判据**（无副作用，可安全用于后台任务）。
 *
 * - `unconfigured`：本环境没配 Supabase（免登录部署 / 测试直连）→ 放行；
 * - `signed-in`：放行；
 * - `signed-out` / `signing-in`：需要登录。
 *
 * 权威**不在**这里 —— Host 的 `requireDramaAuth`（generate.ts）才是正确性层，
 * 它在消耗型请求发出前 fail-fast 抛 `CS-AUTH-001`、零网络。本函数是体验层：
 * 让用户在**发请求之前**就看到登录窗，而不是收到一个 400 回执自己去猜（P2 上线
 * 后实测：画布节点的「发送/重试」点了像没反应 —— 闸生效、但这条链没接登录窗）。
 */
export function needsSignIn(): boolean {
  const status = getAuthState().status
  return status !== 'unconfigured' && status !== 'signed-in'
}

/**
 * 消耗型 UI 入口的前置闸：需要登录则弹登录窗并返回 `false`，否则放行返回 `true`。
 *
 * 每个「点了就会打后端 / 花额度 / 发消息给 LLM」的入口都在发请求前调一次：
 * 画布节点重试、参考句柄解析、**聊天发送**（用户输入那条在 `conversation.sendSession`
 * 包装里、程序代发那条在 `sendChatText` 唯一实现里），并遵守两条纪律：
 * ① 拒收先于副作用 —— 不满足时**不写任何节点/画布状态**（不改 isLoading、不标红）；
 *    聊天则保留草稿（返回 `{kind:'error'}`，宿主 SubmitOutcome 契约）。
 * ② 同一判据只此一份 —— 调用点不得另抄一遍 `getAuthState().status` 比较。
 *
 * 只读/零成本入口（轮询队列、拉列表、看画布）**不要**挂它。边界（2026-10-15 定稿）：
 * 未登录仍可**浏览画布 / 看已有产物 / 改参数**；**需要登录**的是**生成、参考解析与聊天**
 *（聊天会产出剧本、且要整体迁到后台 ⇒ 按消耗型对待；现在登录也没有门槛）。
 */
export function requireSignIn(): boolean {
  if (!needsSignIn()) return true
  requestLoginPrompt()
  return false
}

// ── P2 401 自愈链（2026-10-15）───────────────────────────────────────────────

/**
 * 静默续期：工具报 `CS-AUTH-001` 时由客户端调用 —— 刷新会话并**等待 Host 推送落地**。
 *
 * 闭环四件事（2026-12-22）：
 * ① 合并并发 refreshSession（refresh token 一次性轮换，并发刷会互相作废）；
 * ② 推送带有限重试、await 确认落地后才返回 true —— 否则「续期成功」早于 Host
 *    缓存更新，agent 立刻重试仍带旧 token，第二个 401 直接弹窗；
 * ③ 成功后续发 `consumeStaleAuthErrorBudget` 额度，吸收旧 token 在途请求的迟到 401；
 * ④ 60s 内成功续期超 3 次 = 新 token 不被后端认可，放弃静默转弹登录窗（有界，不无限循环）。
 *
 * 返回 false = 无法静默续期（未配置 / 无会话 / 刷新或推送失败 / 换不到新 token），
 * 调用方应转弹登录窗。
 */
export async function refreshAuthSessionSilently(): Promise<boolean> {
  if (client === null) return false
  if (inFlightRefresh !== null) return inFlightRefresh
  const task = (async (): Promise<boolean> => {
    const epoch = authEpoch
    const tokenBefore = lastPushedToken
    try {
      const { data, error } = await client!.auth.refreshSession()
      if (epoch !== authEpoch) return false
      if (error !== null || data.session === null) return false
      const token = data.session.access_token
      // onAuthStateChange 可能已抢先推送成功；以「最终 token 是否落地」为准。
      const pushed = await pushSession('TOKEN_REFRESHED', data.session)
      if (epoch !== authEpoch) return false
      if ((!pushed && lastPushedToken !== token) || token === tokenBefore) return false
      const now = Date.now()
      if (now - renewWindowStart > RENEW_WINDOW_MS) {
        renewWindowStart = now
        renewCountInWindow = 0
      }
      renewCountInWindow += 1
      if (renewCountInWindow > RENEW_MAX_PER_WINDOW) {
        staleAuthErrorBudget = 0
        return false
      }
      staleAuthErrorBudget = STALE_AUTH_ERROR_BUDGET
      return true
    } catch {
      return false
    }
  })()
  inFlightRefresh = task
  try {
    return await task
  } finally {
    inFlightRefresh = null
  }
}

/** 续期刚落地时，消费一个「旧 token 在途请求的迟到 401」吸收额度；无额度返回 false。 */
export function consumeStaleAuthErrorBudget(): boolean {
  if (staleAuthErrorBudget <= 0) return false
  staleAuthErrorBudget -= 1
  return true
}

/**
 * 「弹登录窗」的桥（非 React → React）：asset-capture / 自愈逻辑都在 React 之外，
 * 登录窗开关是 StudioFrame 的 state。StudioFrame 挂载时注册 handler，这里只存
 * 引用、触发时调用（幂等：重复触发 = 重复 setLoginOpen(true)，无害）。
 */
let loginPromptHandler: (() => void) | null = null

/** StudioFrame 挂载时注册（卸载时传 null 注销）。 */
export function setLoginPromptHandler(handler: (() => void) | null): void {
  loginPromptHandler = handler
}

/** 请求弹出登录窗（未注册 handler 时静默忽略 —— 无 UI 的环境无窗可弹）。 */
export function requestLoginPrompt(): void {
  loginPromptHandler?.()
}

/**
 * `CS-AUTH-001` 的唯一自愈入口（工具事件通道与画布节点重试通道共用）：
 * 已登录 → 静默续期并等 Host 落地（吸收旧 token 的迟到 401）；
 * 未登录 / 续期失败 / 新 token 持续被拒 → 才弹登录窗。
 */
export function handleAuthRequiredError(): void {
  if (getAuthState().status !== 'signed-in') {
    requestLoginPrompt()
    return
  }
  if (consumeStaleAuthErrorBudget()) return
  void refreshAuthSessionSilently().then((renewed) => {
    if (!renewed) requestLoginPrompt()
  })
}

/**
 * 回到应用 / 定时补推 / Host 唤醒：复用全应用统一的 `onAppFocus`（focus +
 * visibilitychange，1s 去重），外加 5 分钟定时扫一次 —— Electron 主窗口未关
 * `backgroundThrottling`，后台时 autoRefreshToken 定时器可能被节流，回到前台或
 * 定时扫描能把最新会话补推给 Host。
 *
 * 2026-12-23：显示器熄灭/窗口失焦时渲染端定时器会被压停，只靠 focus/定时扫描仍会
 * 出现「token 已过期、Host 还在用旧凭据打网关 401 AUTH」的窗口。Host 主进程侧改用
 * 不受节流的巡检/网关 AUTH 事件经 executeJavaScript 派发 `AUTH_REFRESH_EVENT`，这里
 * 收到后立即静默续期并等推送落地（复用唯一续期实现，含并发合并与有界保护）。
 */
export function installAuthVisibilityPush(): void {
  if (visibilityPushInstalled) return
  visibilityPushInstalled = true
  const sync = (): void => {
    if (client === null || state.status !== 'signed-in') return
    void client.auth.getSession().then(({ data }) => {
      if (data.session !== null) void pushSession('TOKEN_REFRESHED', data.session)
    }).catch(() => undefined)
  }
  onAppFocus(sync)
  setInterval(sync, AUTH_SESSION_CHECK_MS)
  window.addEventListener(AUTH_REFRESH_EVENT, () => {
    if (client === null || state.status !== 'signed-in') return
    void refreshAuthSessionSilently()
  })
}
