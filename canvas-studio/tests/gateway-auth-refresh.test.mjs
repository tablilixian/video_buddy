/**
 * 网关令牌后台续期唤醒守卫（2026-12-23，真机会话 ce97f780 复盘）。
 *
 * 症状：长回合跑到一半出现「已重试模型请求（4/4）· 失败原因：API 密钥无效 AUTH」，
 * 回到前台后重试又好了。
 * 根因：显示器熄灭/窗口失焦时 Electron 渲染端的 autoRefreshToken 定时器被后台节流
 * 压停 → access token 过期，Host 仍拿旧凭据打 /v1/llm ⇒ 401 AUTH；网关 4 次退避
 * 重试期间渲染端一直没刷新，直到用户回前台触发 focus 补推。
 *
 * 覆盖：
 * 1. 行为断言（lib/auth-refresh-wake.js）：临期判据；宿主窗口唤醒跳过 render-host /
 *    已销毁窗口、去重窗口、非 Electron 宿主返回 unavailable。
 * 2. 行为断言（lib/account-state.js）：bootstrap 在飞期间推送的新 token 立即发布，
 *    且 bootstrap 完成不得用旧 token 覆盖。
 * 3. 接线守卫（剥注释读源码）：client 监听 AUTH_REFRESH_EVENT 并走唯一续期入口；
 *    Host 监听 llm/retry 的网关 AUTH 并接临期巡检 watchdog。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AUTH_REFRESH_AHEAD_MS,
  AUTH_REFRESH_WAKE_MIN_INTERVAL_MS,
  authSessionNeedsRefresh,
  resetAuthRefreshWakeThrottleForTest,
  wakeRendererAuthRefresh,
} from '../lib/auth-refresh-wake.js'
import { AUTH_REFRESH_EVENT } from '../lib/auth-refresh-contract.js'
import { installAccountState, notifyAuthCleared, notifyAuthSession } from '../lib/account-state.js'
import { clearAuthSession, setAuthSession } from '../lib/auth-session.js'

const here = dirname(fileURLToPath(import.meta.url))
const readSource = (relative) => readFileSync(join(here, relative), 'utf8')
const codeOnly = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

test('临期判据：5 分钟内该续期；null/远期/非有限值不触发', () => {
  const now = 1_000_000_000_000
  const expSec = (ms) => (now + ms) / 1000
  assert.equal(authSessionNeedsRefresh(expSec(AUTH_REFRESH_AHEAD_MS - 1000), now), true)
  assert.equal(authSessionNeedsRefresh(expSec(AUTH_REFRESH_AHEAD_MS + 1000), now), false)
  assert.equal(authSessionNeedsRefresh(expSec(-60_000), now), true, '已过期也要立刻续期')
  assert.equal(authSessionNeedsRefresh(null, now), false)
  assert.equal(authSessionNeedsRefresh(Number.NaN, now), false)
})

test('宿主窗口唤醒：跳过 render-host / 已销毁窗口，派发 AUTH_REFRESH_EVENT，5s 内去重', () => {
  resetAuthRefreshWakeThrottleForTest()
  const calls = []
  const windowOf = (url, { destroyed = false, script = true } = {}) => ({
    isDestroyed: () => destroyed,
    webContents: {
      getURL: () => url,
      ...(script ? {
        executeJavaScript: (code) => {
          calls.push({ url, code })
          return Promise.resolve()
        },
      } : {}),
    },
  })
  const electron = {
    BrowserWindow: {
      getAllWindows: () => [
        windowOf('http://127.0.0.1:43120/'),
        windowOf('http://127.0.0.1:43120/canvas-studio/render-host'),
        windowOf('http://127.0.0.1:43120/', { destroyed: true }),
        windowOf('http://127.0.0.1:43120/setup', { script: false }),
      ],
    },
  }
  try {
    const first = wakeRendererAuthRefresh({ electron, now: () => 10_000 })
    assert.deepEqual(first, { signaled: 1, skipped: null })
    assert.equal(calls.length, 1)
    assert.match(calls[0].code, /dispatchEvent/)
    assert.ok(calls[0].code.includes(JSON.stringify(AUTH_REFRESH_EVENT)), '必须派发契约里的同名事件')

    const throttled = wakeRendererAuthRefresh({ electron, now: () => 10_000 + AUTH_REFRESH_WAKE_MIN_INTERVAL_MS - 1 })
    assert.deepEqual(throttled, { signaled: 0, skipped: 'throttled' })
    assert.equal(calls.length, 1, '去重窗口内不得重复唤醒')

    const next = wakeRendererAuthRefresh({ electron, now: () => 10_000 + AUTH_REFRESH_WAKE_MIN_INTERVAL_MS })
    assert.deepEqual(next, { signaled: 1, skipped: null })
    assert.equal(calls.length, 2)
  } finally {
    resetAuthRefreshWakeThrottleForTest()
  }
})

test('宿主窗口唤醒：非 Electron / 无窗口返回 unavailable（不吞调用方日志）', () => {
  resetAuthRefreshWakeThrottleForTest()
  try {
    assert.deepEqual(wakeRendererAuthRefresh({ electron: {}, now: () => 1 }), { signaled: 0, skipped: 'unavailable' })
    assert.deepEqual(
      wakeRendererAuthRefresh({
        electron: { BrowserWindow: { getAllWindows: () => [] } },
        now: () => 2,
      }),
      { signaled: 0, skipped: 'unavailable' },
    )
    assert.deepEqual(
      wakeRendererAuthRefresh({
        electron: {
          BrowserWindow: {
            getAllWindows: () => [{
              isDestroyed: () => false,
              webContents: { getURL: () => 'http://127.0.0.1:43120/canvas-studio/render-host' },
            }],
          },
        },
        now: () => 3,
      }),
      { signaled: 0, skipped: 'unavailable' },
    )
  } finally {
    resetAuthRefreshWakeThrottleForTest()
  }
})

test('bootstrap 在飞时推送的新 token 立即发布，且不被 bootstrap 完成后的旧 token 覆盖', async () => {
  notifyAuthCleared()
  clearAuthSession()
  const tokens = []
  let releaseSync
  const syncGate = new Promise((resolve) => { releaseSync = resolve })
  installAccountState({
    enabled: () => true,
    businessApiBase: () => 'http://business.test',
    device: { deviceId: () => 'dev-1', platform: () => 'darwin', appVersion: () => '1.0.0' },
    log: { info() {}, warn() {} },
    onSessionToken: (token) => { tokens.push(token) },
    onCatalogChanged: () => {},
  })
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url).includes('/v1/auth/sync')) {
      await syncGate
      return new Response(JSON.stringify({ user: { id: 'u-1', status: 'active' }, device: null }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({
      models: [{
        id: '1', code: 'deepseek-flash', display_name: 'DeepSeek Flash',
        modality: 'text', capabilities: {}, entitled: true, available: true, endpoints: null,
      }],
      entitlement: { features: {} },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    setAuthSession({ accessToken: 'tok-old', expiresAt: 100, userId: 'u-1', email: null })
    notifyAuthSession('tok-old')
    await new Promise((resolve) => setTimeout(resolve, 10))
    setAuthSession({ accessToken: 'tok-new', expiresAt: 200, userId: 'u-1', email: null })
    notifyAuthSession('tok-new')
    assert.ok(tokens.includes('tok-new'), 'bootstrap 在飞期间推送的新 token 必须立即发布到网关凭据')
    releaseSync()
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(tokens.at(-1), 'tok-new', 'bootstrap 完成不得用旧 token 覆盖新 token')
  } finally {
    globalThis.fetch = originalFetch
    clearAuthSession()
    notifyAuthCleared()
  }
})

test('接线守卫：client 监听 Host 唤醒事件并走唯一静默续期入口', () => {
  const authStore = codeOnly(readSource('../src/client/auth/auth-store.ts'))
  assert.match(authStore, /import \{ AUTH_REFRESH_EVENT \} from '\.\.\/\.\.\/auth-refresh-contract\.js'/,
    'client 必须从共享契约导入事件名（禁止手写字面量漂移）')
  assert.match(authStore, /window\.addEventListener\(AUTH_REFRESH_EVENT,/,
    'installAuthVisibilityPush 必须挂 Host 唤醒事件监听')
  const listenAt = authStore.indexOf('window.addEventListener(AUTH_REFRESH_EVENT,')
  assert.ok(listenAt > 0, '找不到 Host 唤醒事件监听')
  const listenerBody = authStore.slice(listenAt, listenAt + 400)
  assert.match(listenerBody, /void refreshAuthSessionSilently\(\)/,
    '收到唤醒信号必须复用 refreshAuthSessionSilently（并发合并 + 推送落地 + 有界保护）')
  assert.match(listenerBody, /state\.status !== 'signed-in'/,
    '未登录时不得尝试刷新')
})

test('接线守卫：Host 监听网关 AUTH 重试 + 主进程临期巡检', () => {
  const index = codeOnly(readSource('../src/index.ts'))
  assert.match(index, /raw\.type !== 'llm\/retry'/,
    'Host 必须在 session/event 里识别 llm/retry 事件')
  assert.match(index, /data\.provider !== GATEWAY_ROUTE_NAME/,
    '只处理 canvas-studio 网关自己的失败，不碰其它 provider')
  assert.match(index, /data\.failure\?\.code !== 'AUTH'/,
    '只在 AUTH 失败时唤醒渲染端续期')
  assert.match(index, /wakeRendererAuthRefresh\(\)/,
    '必须经 auth-refresh-wake 派发 Host → 渲染端续期信号')
  assert.match(index, /authSessionNeedsRefresh\(session\.expiresAt, Date\.now\(\)\)/,
    '主进程巡检必须按会话 expiresAt 判临期')
  assert.match(index, /AUTH_REFRESH_CHECK_INTERVAL_MS/,
    '必须有主进程定时巡检（不受渲染端后台节流）')
  assert.match(index, /ctx\.effect\(\(\) => \{[\s\S]*clearInterval\(timer\)/,
    '巡检定时器必须随插件卸载清理')
})
