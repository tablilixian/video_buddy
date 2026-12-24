/**
 * Host → 渲染端的登录态续期唤醒（2026-12-23，真机会话 ce97f780 复盘）。
 *
 * 事故链：显示器 18:47 熄灭 → Electron 主窗口后台节流把渲染端 `autoRefreshToken`
 * 定时器压停 → 18:54 左右 access token 过期，Host 仍拿旧凭据请求网关 ⇒ 401
 * `AUTH` → 网关重试 4 次（18:54:30 ~ 18:56:24）期间渲染端一直没刷新 → 回合失败；
 * 用户 18:56:55 回到前台触发 focus 补推才拿到新 token。
 *
 * 本模块是 Host 侧「叫醒渲染端」的唯一实现：
 * - `authSessionNeedsRefresh`：主进程巡检判据（临期前主动续期，避免先吃一个 401）；
 * - `wakeRendererAuthRefresh`：经 Electron `webContents.executeJavaScript` 向宿主窗口
 *   派发 `AUTH_REFRESH_EVENT`。executeJavaScript 走 IPC/主线程任务，不受 Chromium
 *   后台定时器节流影响（即使窗口隐藏 / 显示器熄灭也能执行）；跳过 render-host 窗口
 *   与已销毁窗口；同一信号 5s 内去重，避免重试风暴刷屏。
 *
 * 非 Electron 宿主（纯 CLI / 浏览器开发模式）没有可通知的窗口：返回 unavailable，
 * 调用方只记日志，不影响原有 focus/定时补推行为。
 */
import { AUTH_REFRESH_EVENT } from './auth-refresh-contract.js'
import { resolveElectron, type ElectronModuleLike } from './render-host/window.js'

/** 令牌到期前多久开始主动唤醒渲染端续期（5 分钟；supabase 自身阈值是 90s）。 */
export const AUTH_REFRESH_AHEAD_MS = 5 * 60_000
/** 主进程巡检间隔（主进程定时器不受渲染端后台节流）。 */
export const AUTH_REFRESH_CHECK_INTERVAL_MS = 60_000
/** 同一唤醒信号的最小间隔（重试退避 10s 起，5s 去重不会挡住下一轮有效唤醒）。 */
export const AUTH_REFRESH_WAKE_MIN_INTERVAL_MS = 5_000

export type AuthRefreshWakeSkip = 'throttled' | 'unavailable' | null

export interface AuthRefreshWakeResult {
  /** 实际派发了信号的宿主窗口数。 */
  readonly signaled: number
  /** null = 已派发；throttled = 去重窗口内跳过；unavailable = 非 Electron 或无窗口。 */
  readonly skipped: AuthRefreshWakeSkip
}

export interface AuthRefreshWakeOptions {
  /** 注入 electron（测试）；缺省走 resolveElectron() 三级退化链。 */
  readonly electron?: ElectronModuleLike | undefined
  /** 注入时钟（测试）；缺省 Date.now。 */
  readonly now?: (() => number) | undefined
}

let lastSignaledAt = Number.NEGATIVE_INFINITY

/**
 * 会话是否已进入「该续期」窗口。
 * `expiresAt` 是 epoch 秒（JWT exp，来自渲染端推送的 Supabase session.expires_at）。
 */
export function authSessionNeedsRefresh(
  expiresAt: number | null,
  now: number,
  aheadMs: number = AUTH_REFRESH_AHEAD_MS,
): boolean {
  if (expiresAt === null || !Number.isFinite(expiresAt)) return false
  return expiresAt * 1000 - now <= aheadMs
}

/**
 * 通知所有宿主窗口的渲染端立即刷新登录态。
 * 失败只吞掉（信号是尽力而为），由调用方根据返回值记录日志。
 */
export function wakeRendererAuthRefresh(options: AuthRefreshWakeOptions = {}): AuthRefreshWakeResult {
  const now = options.now?.() ?? Date.now()
  if (now - lastSignaledAt < AUTH_REFRESH_WAKE_MIN_INTERVAL_MS) {
    return { signaled: 0, skipped: 'throttled' }
  }
  const electron = options.electron ?? resolveElectron()?.electron
  const BrowserWindow = electron?.BrowserWindow
  if (BrowserWindow?.getAllWindows === undefined) {
    return { signaled: 0, skipped: 'unavailable' }
  }
  const script = `window.dispatchEvent(new Event(${JSON.stringify(AUTH_REFRESH_EVENT)}))`
  let signaled = 0
  for (const win of BrowserWindow.getAllWindows()) {
    if (win === undefined || win === null) continue
    if (typeof win.isDestroyed === 'function' && win.isDestroyed()) continue
    const contents = win.webContents
    if (contents === undefined || contents === null) continue
    const url = typeof contents.getURL === 'function' ? contents.getURL() : ''
    if (url.includes('/render-host')) continue
    if (typeof contents.executeJavaScript !== 'function') continue
    try {
      const pending = contents.executeJavaScript(script)
      if (pending !== undefined && pending !== null && typeof pending.catch === 'function') {
        void pending.catch(() => undefined)
      }
      signaled += 1
    } catch {
      // 单个窗口执行失败不影响其它窗口
    }
  }
  if (signaled === 0) return { signaled: 0, skipped: 'unavailable' }
  lastSignaledAt = now
  return { signaled, skipped: null }
}

/** 仅测试用：复位模块级去重时间戳。 */
export function resetAuthRefreshWakeThrottleForTest(): void {
  lastSignaledAt = Number.NEGATIVE_INFINITY
}
