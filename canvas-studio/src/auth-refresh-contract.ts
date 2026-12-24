/**
 * Host → 渲染端「请刷新登录态」信号契约（纯模块，Host / Client 共用）。
 *
 * 为什么需要它：渲染端是 Supabase 会话的唯一持有者与刷新者（refresh token 一次性
 * 轮换，Host 只做被动缓存）。Electron 主窗口未关后台节流，显示器休眠/窗口失焦时
 * 渲染端的 `autoRefreshToken` 定时器会被压后甚至停摆，access token 过期后 Host 仍
 * 拿着旧凭据打 `/v1/llm` ⇒ 网关 401 `AUTH`，重试 4 次全败（2026-12-23 18:54 真机
 * 会话 ce97f780：显示器 18:47 熄灭，token 过期后 4 次重试全 401，用户回到前台
 * 18:56:55 才刷新成功）。
 *
 * Host 在主进程侧用不受渲染端节流影响的定时器/事件发现「临期」或「网关 AUTH」，
 * 经 Electron `webContents.executeJavaScript` 向宿主窗口派发本事件；渲染端监听后
 * 立即 `refreshAuthSessionSilently()`（刷新并等 Host 推送落地）。
 *
 * 本模块无任何 import，客户端需在 `tsconfig.client.json` 的 include 里显式追加。
 */

/** 渲染端监听的窗口事件名（Host 通过 executeJavaScript 派发同名 Event）。 */
export const AUTH_REFRESH_EVENT = 'canvas-studio:auth-refresh'
