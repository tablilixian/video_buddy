/**
 * token 自动续期闭环守卫（2026-12-22）。
 *
 * 症状：明明登录着，偶尔还会弹「登录过期」，要用户手动点一下。
 * 根因链：① pushSession fire-and-forget ⇒ 续期成功早于 Host 缓存落地；
 * ② 并发 refresh 互相作废 refresh token；③ 60s 硬窗把续期后的并发 401 直接当失败弹窗；
 * ④ 并发 push 乱序时旧 token 覆盖新 token；⑤ 后台节流压住 autoRefreshToken。
 *
 * 覆盖：
 * 1. 行为断言（lib/auth-session.js）：同账号旧 token 推送不得覆盖较新缓存；
 *    不同账号 / 登出后 / 同过期时间正常覆盖；dramaAuthHeaders 始终发最新 token。
 * 2. 接线守卫（剥注释读源码）：refresh 合并 in-flight、await 推送落地、迟到 401
 *    吸收额度、复用 onAppFocus + 定时兜底、两条 401 通道共用唯一自愈入口且去掉 60s 硬窗。
 *
 * 测试结束态复位（clearAuthSession + 关鉴权开关），不污染同进程其它测试文件。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  setAuthSession,
  clearAuthSession,
  dramaAuthHeaders,
  setDramaAuthRequired,
} from '../lib/auth-session.js'

const here = dirname(fileURLToPath(import.meta.url))
const readSource = (relative) => readFileSync(join(here, relative), 'utf8')
const codeOnly = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

const AUTH_STORE = codeOnly(readSource('../src/client/auth/auth-store.ts'))
const CLIENT_INDEX = codeOnly(readSource('../src/client/index.ts'))

function sessionOf(token, expiresAt, userId = 'user-1') {
  return { accessToken: token, expiresAt, userId, email: 't@example.com' }
}

test('Host 缓存防乱序：同账号明显更旧的会话推送不得覆盖较新 token', () => {
  setDramaAuthRequired(true)
  clearAuthSession()
  try {
    setAuthSession(sessionOf('new-token', 2000))
    assert.deepEqual(dramaAuthHeaders(), { authorization: 'Bearer new-token' })
    // 迟到的 visibilitychange / INITIAL_SESSION 推送带着旧 token 到达
    setAuthSession(sessionOf('old-token', 1000))
    assert.deepEqual(dramaAuthHeaders(), { authorization: 'Bearer new-token' },
      '旧 token 不得回灌覆盖已推送的新 token')
    // 同过期时间（幂等覆盖）与更新的 token 正常落地
    setAuthSession(sessionOf('new-token-2', 2000))
    assert.deepEqual(dramaAuthHeaders(), { authorization: 'Bearer new-token-2' })
    setAuthSession(sessionOf('newest-token', 3000))
    assert.deepEqual(dramaAuthHeaders(), { authorization: 'Bearer newest-token' })
  } finally {
    setDramaAuthRequired(false)
    clearAuthSession()
  }
})

test('Host 缓存防乱序：换账号 / 登出后不受旧 expiresAt 限制', () => {
  clearAuthSession()
  try {
    setAuthSession(sessionOf('user-a-token', 5000, 'user-a'))
    // 换账号：userId 不同，即便 expiresAt 更早也必须接受（避免把新账号挡在门外）
    setAuthSession(sessionOf('user-b-token', 1000, 'user-b'))
    assert.deepEqual(dramaAuthHeaders(), { authorization: 'Bearer user-b-token' })
    clearAuthSession()
    assert.deepEqual(dramaAuthHeaders(), {})
    // SIGNED_OUT 后重新登录，旧 expiresAt 不构成阻挡
    setAuthSession(sessionOf('fresh-token', 200, 'user-b'))
    assert.deepEqual(dramaAuthHeaders(), { authorization: 'Bearer fresh-token' })
  } finally {
    clearAuthSession()
  }
})

test('auth-store 续期闭环：合并并发刷新 + 等 Host 推送落地 + 迟到 401 吸收额度', () => {
  const start = AUTH_STORE.indexOf('export async function refreshAuthSessionSilently')
  assert.ok(start > 0, '找不到 refreshAuthSessionSilently（结构变了就更新本守卫）')
  const end = AUTH_STORE.indexOf('let loginPromptHandler', start)
  const body = AUTH_STORE.slice(start, end)
  assert.match(body, /if \(inFlightRefresh !== null\) return inFlightRefresh/,
    '并发 401 必须共享同一个 in-flight refresh（refresh token 一次性轮换，不容许并发刷）')
  assert.match(body, /await pushSession\('TOKEN_REFRESHED', data\.session\)/,
    '必须 await 推送落地后才返回 true（否则 Host 还握着旧 token，重试立刻再 401）')
  assert.match(body, /staleAuthErrorBudget = STALE_AUTH_ERROR_BUDGET/,
    '续期成功后必须发放迟到 401 吸收额度')
  assert.match(body, /token === tokenBefore/,
    '必须识别「刷新没换到新 token」，否则后端持续拒绝时会无限静默循环')
  assert.match(body, /RENEW_MAX_PER_WINDOW/,
    '静默续期必须有界，超限转弹登录窗')

  const consumeAt = AUTH_STORE.indexOf('export function consumeStaleAuthErrorBudget')
  assert.ok(consumeAt > 0, '找不到 consumeStaleAuthErrorBudget')
  assert.match(AUTH_STORE.slice(consumeAt), /staleAuthErrorBudget -= 1/,
    '吸收额度必须逐次消费，不能无限吸收')

  assert.match(AUTH_STORE, /onAppFocus\(sync\)/,
    '补推必须复用全应用统一的 onAppFocus（focus + visibilitychange，1s 去重）')
  assert.match(AUTH_STORE, /setInterval\(sync, AUTH_SESSION_CHECK_MS\)/,
    '必须有定时兜底，对抗后台节流压住 autoRefreshToken 定时器')
})

test('401 自愈唯一入口：去掉 60s 硬窗，先吸收迟到 401，再静默续期，失败才弹窗', () => {
  const start = AUTH_STORE.indexOf('export function handleAuthRequiredError()')
  assert.ok(start > 0, '找不到 handleAuthRequiredError（结构变了就更新本守卫）')
  const body = AUTH_STORE.slice(start)
  assert.match(body, /if \(getAuthState\(\)\.status !== 'signed-in'\)/,
    '未登录才直接弹登录窗')
  assert.match(body, /if \(consumeStaleAuthErrorBudget\(\)\) return/,
    '续期刚落地时的迟到 401 必须直接吸收（不刷、不弹窗）')
  assert.match(body, /if \(!renewed\) requestLoginPrompt\(\)/,
    '只有续期/推送确实失败才弹登录窗')

  assert.doesNotMatch(CLIENT_INDEX, /AUTH_SELF_HEAL_WINDOW_MS/,
    '60s 硬窗必须删除：它会把续期成功后的并发 401 直接当失败弹窗')
  assert.doesNotMatch(CLIENT_INDEX, /requestLoginPrompt\(\)/,
    'client/index.ts 不得再直接弹登录窗 —— 两条 401 通道都必须经 auth-store 的唯一自愈入口')
  const calls = CLIENT_INDEX.match(/handleAuthRequiredError\(\)/g) ?? []
  assert.equal(calls.length, 2,
    `工具事件通道与画布节点重试通道都必须接唯一自愈入口（实测 ${calls.length} 处）`)
})
