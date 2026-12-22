/**
 * 接线守卫（CV-505 P0-1）：节点错误的**码**必须从 tool/result 一路带到节点上。
 *
 * 为什么单独守：`onToolError(projectId, runId, message)` 只交文案时，节点层拿不到
 * `errorCode`，画布就只能退回字符串启发式 —— 注册表里声明的 `uiKind` 全成死配置，
 * 「余额不足给去充值、终态不给重试」这类分级永远走不到。与 `error-code-wiring.test.mjs`
 * 守项目级 `setFailed` 同型：断言的是**每个调用点**，漏改一处就红。
 *
 * 运行时行为（码真的被交出去）由 `asset-capture.test.mjs` 直连 `lib/asset-capture.js`
 * 断言；本文件守的是客户端与 store 这两处只在 bundle 里、跑不到 node --test 的接线。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/** 读源码并剥注释 —— 注释里的示例会把接线断言喂饱（本仓既定手法）。 */
function sourceOf(relative) {
  return readFileSync(new URL(`../src/${relative}`, import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
}

test('asset-capture：两处 onToolError 都带码（含 401 无移除能力的退化分支）', () => {
  const src = sourceOf('asset-capture.ts')
  const calls = [...src.matchAll(/onToolError\(projectId, runId, message[^)]*\)/g)].map((m) => m[0])
  assert.equal(calls.length, 2, `应恰好 2 处 onToolError（auth 退化 + 兜底标红），实际 ${calls.length}`)
  const offenders = calls.filter((line) => !line.includes('rawCode'))
  assert.deepEqual(
    offenders,
    [],
    `这些 onToolError 把错误码丢了（画布分级会退化成启发式）：\n${offenders.join('\n')}`,
  )
})

test('client（CV-528）：占位失败直接撤卡不标红，重试失败仍写码', () => {
  const src = sourceOf('client/index.ts')
  // CV-528（2026-12-16 用户拍板「完全不要红框」）：agent 自动生成的占位节点失败
  // 直接移除，不再走 markPendingError 标红；红卡只留给用户自己操作的现有节点。
  assert.doesNotMatch(
    src,
    /markPendingError\(/,
    '占位失败不得再标红（应 removePendingByRunId 直接清理）',
  )
  assert.match(
    src,
    /removePendingByRunId\(projectId, runId\)/,
    '占位失败（onToolError / 超时兜底）必须移除占位',
  )
  assert.match(
    src,
    /const failureCode = studioErrorCodeOf\(cause\)/,
    '重试 catch 必须把码写回节点（重试是独立于工具通道的第二条失败路径）',
  )
  assert.match(
    src,
    /errorCode: failureCode/,
    '写回节点的码必须与事件面用的是同一个值（算两次就会出现「日志说 A、卡片说 B」）',
  )
})

test('project-store：写入码 + 载入时剥除（含 error 同一处）', () => {
  const src = sourceOf('client/project-store.ts')
  assert.match(
    src,
    /markPendingError: \(draft, projectId, runId, error, code\)/,
    'markPendingError 必须接受并写入 errorCode',
  )
  assert.match(src, /errorCode: code/, 'markPendingError 必须把码落到节点上')
  assert.match(
    src,
    /const next = normalizeLoadedCanvasNodes\(nodes\)/,
    'setNodes 必须走共享载入清洗（落库与重载判变同源）',
  )
  assert.match(
    sourceOf('canvas-node-diff.ts'),
    /error: _error, errorCode: _errorCode/,
    '载入清洗必须把 errorCode 与 error 一起剥掉（否则瞬态字段会污染单一事实源）',
  )
})

test('contracts：errorCode 是可选瞬态字段（与 error 并列）', () => {
  const src = sourceOf('contracts/canvas.ts')
  assert.match(src, /error\?: string[\s\S]{0,800}?errorCode\?: string/, '契约必须声明 errorCode?: string')
})

test('CV-505 P0-5：不可重放分支只静默返回，不得覆盖节点原错误', () => {
  const src = sourceOf('client/index.ts')
  // 原错误（HTTP 500 / 余额不足 / 超时）才是用户要的信息；把它盖成
  // 「没有可重放的生成参数」= 用实现细节顶掉了诊断信息。
  assert.doesNotMatch(
    src,
    /没有可重放的生成参数/,
    'retryNode 的 !isReplayable 分支只能 return；写 error 会冲掉真正的原因',
  )
  const at = src.indexOf('if (!isReplayable(node)) {')
  assert.notEqual(at, -1, '守卫本身不能删（host 侧 / 程序调用还会打进来）')
  const branch = src.slice(at, at + 400)
  const end = branch.indexOf('return')
  assert.notEqual(end, -1, '不可重放必须立刻返回，不得进加载态')
  assert.doesNotMatch(branch.slice(0, end), /updateNode/, '分支内不得写节点（写什么都是错的：覆盖原错误 / 伪造状态）')
})

test('CV-505 P0-8：每处 onToolCancelled 调用都带 reason（漏一处事件面就少一档）', () => {
  const src = sourceOf('asset-capture.ts')
  const calls = [...src.matchAll(/onToolCancelled\(projectId, runId[^)]*\)/g)].map((m) => m[0])
  assert.ok(calls.length >= 6, `撤卡分支应至少 6 处，实际 ${calls.length}`)
  const offenders = calls.filter((call) => !/'(auth|hidden|recoverable-ai|pre-execution|no-artifact|cancelled)'/.test(call))
  assert.deepEqual(offenders, [], `这些调用没交 reason（D8 的事件面就分不出是谁撤的卡）：\n${offenders.join('\n')}`)
})

test('CV-505 P0-8：四态都真有人上报（事件面不许只落地一半）', () => {
  const client = sourceOf('client/index.ts')
  // red-shown / suppressed / cancelled 在 hooks 实现里，retry-outcome 在 retryNode 里。
  assert.match(client, /state: 'red-shown'/, '红卡出现这一态没人报 ⇒ 统计不出「哪类红卡最多」')
  assert.match(client, /state: reason === 'cancelled' \? 'cancelled' : 'suppressed'/, '撤卡与用户打断必须分档')
  assert.match(client, /state: 'retry-outcome'/, '重试结果没人报 ⇒ 答不出「重试救回了多少」')
  // 四态的名字只在 failure-event 里定义一次（格式器是唯一出口）。
  const formatter = sourceOf('failure-event.ts')
  assert.match(formatter, /export type FailureEventState = 'cancelled' \| 'suppressed' \| 'red-shown' \| 'retry-outcome'/)
})
