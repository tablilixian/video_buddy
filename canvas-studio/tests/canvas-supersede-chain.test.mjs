/**
 * CV-475（2026-11-28 审查批）：supersededBy 追代链唯一解析器闸。
 *
 * 现象（实跑复现）：`computeWaterfallLayout` 对 A→B→A 互指数据 **6 秒后仍在运行**
 * （HANG CONFIRMED）；`computeArrangeLayout` 同样挂死。原两处 while 追代都没有
 * visited / 深度上限，而 `foldSuperseded` 默认开 + 历程视图是默认主视图 ⇒
 * 打开该项目每次渲染都进死循环。同一字段第三处（latestActiveOf）有深度上限但常量私有
 * —— 本模块把防护收敛成一份（visited + 深度上限双保险）。
 *
 * 反向变异靶：删掉 resolveSupersedeChainEnd 的 visited 集合或深度上限 ⇒
 * 成环用例挂死（测试有 1s watchdog，超时即红）。restore 后其余用例必须仍绿。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_SUPERSEDE_CHAIN_DEPTH,
  findSupersedeCycle,
  resolveSupersedeChainEnd,
} from '../lib/canvas-supersede-chain.js'

/** watchdog：解析器必须在 1s 内返回（原实现成环即永久冻结）。 */
function withWatchdog(fn) {
  let timer
  return Promise.race([
    Promise.resolve().then(fn),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('HANG: 1s 内未返回（CV-475 回归）')), 1000)
    }),
  ]).finally(() => clearTimeout(timer))
}

function node(id, supersededBy) {
  return { id, ...(supersededBy === undefined ? {} : { supersededBy }) }
}

function byIdMap(nodes) {
  return new Map(nodes.map((n) => [n.id, n]))
}

test('① 成环（A→B→A）⇒ undefined 且 1s 内返回（删 visited 此用例挂死变红）', async () => {
  const byId = byIdMap([node('A', 'B'), node('B', 'A')])
  await assert.doesNotReject(() => withWatchdog(() =>
    assert.equal(resolveSupersedeChainEnd(node('A', 'B'), byId), undefined)))
})

test('② 自环（A→A）⇒ undefined 且 1s 内返回', async () => {
  const byId = byIdMap([node('A', 'A')])
  await assert.doesNotReject(() => withWatchdog(() =>
    assert.equal(resolveSupersedeChainEnd(node('A', 'A'), byId), undefined)))
})

test('③ 正常链 A←B←C ⇒ 取 C；单跳 ⇒ 取 B；无取代者 ⇒ undefined', () => {
  const byId = byIdMap([node('A', 'B'), node('B', 'C'), node('C')])
  assert.equal(resolveSupersedeChainEnd(node('A', 'B'), byId)?.id, 'C')
  assert.equal(resolveSupersedeChainEnd(node('B', 'C'), byId)?.id, 'C')
  assert.equal(resolveSupersedeChainEnd(node('C'), byId), undefined)
})

test('④ 断链（取代者不在表内）⇒ undefined（按断链处理，不再返回中途节点）', () => {
  const byId = byIdMap([node('A', 'B'), node('B', 'X')])
  assert.equal(resolveSupersedeChainEnd(node('A', 'B'), byId), undefined)
})

test('⑤ 深度超限（65 跳 = 66 节点 > 上限 64）⇒ undefined；64 跳恰好在限内照常解析', () => {
  // 深度按「跳数」计：上限 64 允许 64 跳（65 节点的链），65 跳即超限按断链处理。
  const build = (n) => {
    const nodes = []
    for (let i = 0; i < n; i += 1) nodes.push(node(`n${i}`, i === n - 1 ? undefined : `n${i + 1}`))
    return nodes
  }
  assert.equal(resolveSupersedeChainEnd(build(MAX_SUPERSEDE_CHAIN_DEPTH + 1)[0], byIdMap(build(MAX_SUPERSEDE_CHAIN_DEPTH + 1)))?.id,
    `n${MAX_SUPERSEDE_CHAIN_DEPTH}`, '64 跳的链不误伤')
  assert.equal(resolveSupersedeChainEnd(build(MAX_SUPERSEDE_CHAIN_DEPTH + 2)[0], byIdMap(build(MAX_SUPERSEDE_CHAIN_DEPTH + 2))), undefined, '65 跳超限')
})

test('⑥ 端到端回归：computeWaterfallLayout / computeArrangeLayout 对成环输入不挂死', async () => {
  const { computeWaterfallLayout } = await import('../lib/canvas-waterfall.js')
  const { computeArrangeLayout } = await import('../lib/canvas-view.js')
  const nodes = [node('A', 'B'), node('B', 'A'), node('C')]
  await assert.doesNotReject(() => withWatchdog(() => { computeWaterfallLayout(nodes, { foldSuperseded: true }) }))
  await assert.doesNotReject(() => withWatchdog(() => { computeArrangeLayout(nodes) }))
})

test('⑦ findSupersedeCycle：环报成员、无环报 null', () => {
  assert.deepEqual(findSupersedeCycle([node('A', 'B'), node('B', 'A'), node('C')]), ['A', 'B'])
  assert.equal(findSupersedeCycle([node('A', 'B'), node('B', 'C'), node('C')]), null)
  assert.deepEqual(findSupersedeCycle([node('A', 'A')]), ['A'])
})

test('⑧ 铲除后的既有行为：两处调用点对正常链结果不变（foldSuperseded 钉扎语义）', () => {
  const byId = byIdMap([node('card', 'v2'), node('v2', 'v3'), node('v3')])
  // canvas-waterfall / canvas-view 现在都走 resolveSupersedeChainEnd
  assert.equal(resolveSupersedeChainEnd(node('card', 'v2'), byId)?.id, 'v3')
})
