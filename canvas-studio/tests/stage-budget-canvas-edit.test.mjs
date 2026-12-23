/**
 * 2026-12-23「用户手动改画布 → 等同用户动作」链路守卫与行为用例。
 *
 * 口径（拍板 D4）：
 * - 只有客户端用户直接动作的保存（`persistAfter`）带 `editCause:'user'`；
 *   视口 pan/zoom 防抖、后台 filename 回填、brief 回写、reload 均不触发；
 * - 路由 `POST /canvas-studio/canvas` 在 `writeCanvas` 成功后对合法 sessionId 调
 *   `noteUserCanvasAction`（清空 F1/F2/F3 熔断计数；不重置阶段一配额、不设 authorized）；
 * - 缺省 `editCause` / 非 `'user'` / sessionId 缺失或非法 ⇒ no-op。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildStudioCanvasSaveBody, userCanvasEditSessionOf } from '../lib/canvas-save-signal.js'
import {
  judgeStageBudget, markStoryboardDelivered, noteUserCanvasAction, recordToolOutcome,
  resetStageBudgetForTests, stageBudgetSnapshot,
} from '../lib/stage-budget.js'
import { STAGE_BUDGET_POLICY } from '../lib/stage-budget-policy.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const read = (rel) => readFileSync(resolve(ROOT, rel), 'utf8')
const KEY = 's-canvas-edit'
const base = (over = {}) => ({ creationSession: true, sessionKey: KEY, now: 1_000_000, ...over })

test('保存体：用户直接改画布才带 editCause + sessionId；缺省 / 空 removedIds 不带', () => {
  const nodes = [{ id: 'n1', x: 1, y: 2 }]
  const view = { x: 0, y: 0, zoom: 1 }
  const userBody = buildStudioCanvasSaveBody('p1', nodes, view, [], { editCause: 'user', sessionId: 's-1' })
  assert.equal(userBody.editCause, 'user')
  assert.equal(userBody.sessionId, 's-1')
  assert.ok(!('removedIds' in userBody), '空 removedIds 不上送')
  assert.equal(userEditSession(userBody), 's-1')

  const viewportBody = buildStudioCanvasSaveBody('p1', nodes, view)
  assert.ok(!('editCause' in viewportBody), '视口/系统保存不得带 editCause')
  assert.ok(!('sessionId' in viewportBody) || viewportBody.sessionId === undefined)
  assert.equal(userEditSession(viewportBody), undefined, '缺省 editCause 一律 no-op')

  const removedBody = buildStudioCanvasSaveBody('p1', nodes, view, ['n2'], { editCause: 'user', sessionId: ' s-2 ' })
  assert.deepEqual(removedBody.removedIds, ['n2'])
  assert.equal(userEditSession(removedBody), 's-2', 'sessionId 去首尾空白')
})

function userEditSession(body) {
  return userCanvasEditSessionOf(body)
}

test('保存体校验：editCause 非 user / sessionId 缺失、空串、超长、非字符串一律 no-op', () => {
  assert.equal(userCanvasEditSessionOf(null), undefined)
  assert.equal(userCanvasEditSessionOf('x'), undefined)
  assert.equal(userCanvasEditSessionOf({ editCause: 'system', sessionId: 's' }), undefined)
  assert.equal(userCanvasEditSessionOf({ sessionId: 's' }), undefined)
  assert.equal(userCanvasEditSessionOf({ editCause: 'user' }), undefined)
  assert.equal(userCanvasEditSessionOf({ editCause: 'user', sessionId: '   ' }), undefined)
  assert.equal(userCanvasEditSessionOf({ editCause: 'user', sessionId: 42 }), undefined)
  assert.equal(userCanvasEditSessionOf({ editCause: 'user', sessionId: 'x'.repeat(201) }), undefined)
  assert.equal(userCanvasEditSessionOf({ editCause: 'user', sessionId: 'x'.repeat(200) }), 'x'.repeat(200))
})

test('行为：noteUserCanvasAction 清空 F3 同目标成功计数（此前被熔断的同镜可再调）', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  judgeStageBudget('write_storyboard', {}, base())
  markStoryboardDelivered(KEY)
  const args = { shotRef: 'S1-Sh1', quality: 'high' }
  for (let i = 0; i < STAGE_BUDGET_POLICY.fuse.sameTargetSuccesses; i += 1) {
    assert.equal(judgeStageBudget('web_render_shot', args, base()).block, false)
    recordToolOutcome('web_render_shot', args, true, KEY)
  }
  assert.equal(judgeStageBudget('web_render_shot', args, base()).block, true, '同镜重复成功达阈值应先熔断')
  assert.equal(stageBudgetSnapshot(KEY).fuse.targetSuccess['web_render_shot|shot:S1-Sh1'], STAGE_BUDGET_POLICY.fuse.sameTargetSuccesses)

  noteUserCanvasAction(KEY, 1_000_700)
  assert.equal(judgeStageBudget('web_render_shot', args, base()).block, false, '用户手动改画布后计数清零，应放行')
})

test('行为：noteUserCanvasAction 同时清 F1 同参失败与 F2 连续探测；不设 authorized、不重置阶段一配额', () => {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  // 阶段一先用掉 1 次普通调用
  assert.equal(judgeStageBudget('bash', { command: 'echo first' }, base()).block, false)
  const bad = { command: 'false' }
  for (let i = 0; i < STAGE_BUDGET_POLICY.fuse.sameArgsFailures; i += 1) recordToolOutcome('bash', bad, false, KEY)
  assert.equal(judgeStageBudget('bash', bad, base()).block, true, 'F1 应先熔断')
  noteUserCanvasAction(KEY, 1_000_300)
  assert.equal(judgeStageBudget('bash', bad, base()).block, false, '画布编辑清空 F1')
  assert.equal(stageBudgetSnapshot(KEY).authorized, false, '画布编辑不等于授权')
  assert.equal(stageBudgetSnapshot(KEY).counted, 2, '画布编辑不重置阶段一已用配额（只多扣本次放行的 1 次）')

  // F2 清零
  for (let i = 0; i < STAGE_BUDGET_POLICY.fuse.probeStreak; i += 1) {
    const a = { command: `ls p/${String(i)}` }
    judgeStageBudget('bash', a, base())
    recordToolOutcome('bash', a, true, KEY)
  }
  assert.equal(stageBudgetSnapshot(KEY).fuse.probeStreak, STAGE_BUDGET_POLICY.fuse.probeStreak)
  noteUserCanvasAction(KEY, 1_000_400)
  assert.equal(stageBudgetSnapshot(KEY).fuse.probeStreak, 0)
})

test('行为：未知 sessionId 的 noteUserCanvasAction 为 no-op（不建态、不抛错）', () => {
  resetStageBudgetForTests()
  noteUserCanvasAction('no-such-session', 1_000_000)
  assert.equal(stageBudgetSnapshot('no-such-session').present, false)
  noteUserCanvasAction(undefined, 1_000_000)
  assert.equal(stageBudgetSnapshot('_current').present, false)
})

test('接线守卫：路由在 writeCanvas 成功后调 noteUserCanvasAction；仅用户显式标记触发', () => {
  const routes = read('src/routes.ts')
  const at = routes.indexOf("path: ROUTE_CANVAS")
  assert.ok(at > 0, '找不到 ROUTE_CANVAS 路由')
  const section = routes.slice(at, at + 4200)
  assert.match(section, /userCanvasEditSessionOf\(body\)/u, '路由必须解析保存体里的显式用户编辑标记')
  assert.match(section, /if \(userEditSessionId !== undefined\) noteUserCanvasAction\(userEditSessionId\)/u, '仅合法用户编辑才清熔断')
  assert.ok(section.indexOf('registry.writeCanvas(') < section.indexOf('noteUserCanvasAction('), '必须在写入成功后触发')
  assert.match(section, /editCause\?: unknown/u, '保存体类型应声明可选 editCause')
  assert.match(section, /sessionId\?: unknown/u, '保存体类型应声明可选 sessionId')
})

test('接线守卫：StudioFrame 仅 persistAfter（用户直接动作）带 editCause；视口防抖 persist 不带', () => {
  const frame = read('src/client/StudioFrame.tsx')
  const persistAt = frame.indexOf('const persist = useCallback(')
  const persistAfterAt = frame.indexOf('const persistAfter = useCallback(')
  assert.ok(persistAt > 0 && persistAfterAt > persistAt)
  const persistBlock = frame.slice(persistAt, persistAfterAt).replace(/\/\/.*$/gmu, '')
  assert.ok(!persistBlock.includes('editCause'), '视口防抖 persist 不得带 editCause')
  const persistAfterBlock = frame.slice(persistAfterAt, persistAfterAt + 700)
  assert.match(persistAfterBlock, /persistCanvas\(projectId, \{ editCause: 'user' \}\)/u, 'persistAfter 必须标 editCause: user')
  const viewChangeAt = frame.indexOf('const handleViewChange = useCallback(')
  const viewChangeBlock = frame.slice(viewChangeAt, viewChangeAt + 600)
  assert.ok(!viewChangeBlock.replace(/\/\/.*$/gmu, '').includes('editCause'), 'handleViewChange（视口/面板）不得标用户编辑')
})

test('接线守卫：客户端保存透传 opts + 自动补当前 sessionId；reload 不保存（不送授权）', () => {
  const api = read('src/client/api.ts')
  assert.match(api, /buildStudioCanvasSaveBody\(projectId, nodes, view, removedIds, options\)/u, 'api 保存体必须走统一构造')
  const index = read('src/client/index.ts')
  const queuedAt = index.indexOf('const persistCanvasQueued = (projectId: string, options?: StudioCanvasSaveOptions)')
  assert.ok(queuedAt > 0, 'persistCanvasQueued 必须接受 opts')
  const queuedBlock = index.slice(queuedAt, queuedAt + 1100)
  assert.match(queuedBlock, /options\?\.editCause === 'user' \? \{ editCause: 'user' as const \}/u, '只有显式 opts 才带 editCause')
  assert.match(queuedBlock, /currentSessionIdOf\(sessionSvc\.list\.getSnapshot\(\)\)/u, '自动补当前 sessionId')
  const secondAt = index.indexOf('const persistCanvas = (projectId: string, options?: StudioCanvasSaveOptions)')
  assert.ok(secondAt > 0, 'persistCanvas（inject）必须接受 opts')
  const secondBlock = index.slice(secondAt, secondAt + 1100)
  assert.match(secondBlock, /options\?\.editCause === 'user' \? \{ editCause: 'user' as const \}/u)
  // 系统回写（promoteDeferredAssets / brief 回写）调用 persistCanvasQueued(projectId) 不带 opts
  const reloadAt = index.indexOf('const reloadCanvasQueued = (projectId: string)')
  const reloadBlock = index.slice(reloadAt, reloadAt + 500)
  assert.ok(!reloadBlock.includes('saveStudioCanvas'), 'reload 只读盘不保存（否则模型产物落盘会被当成用户编辑）')
  const sysAt = index.indexOf('promoteDeferredAssets')
  assert.ok(sysAt < 0 || !index.slice(sysAt, sysAt + 900).includes("editCause: 'user'"), '后台回填不得带 editCause')
})

void ROOT
