/**
 * 按镜路线台账（CV-500 B1-3）：混排片里按 `shotId` 判断这一镜走哪条路。
 *
 * ## 为什么整片路线锁不够
 *
 * `routing.ts` 的 `MIX_RULE` 明确同片允许逐镜混排（一镜 HTML、一镜 manifest）。整片
 * `route` 只能回答「这一片大概走哪条路」，回答不了「这一镜是哪条路」。台账补的就是这层
 * **过程事实**：`web_write_shot_html` 成功 ⇒ 这一镜是 web-native 镜。
 *
 * ## 台账只做提示，绝不做硬闸
 *
 * 只驻内存、插件重载即重置、读不到就 fail-open —— 它没有任何资格拒一个渲染。
 * 判定产物归属的唯一硬判据仍然是盘上有没有那一镜的 HTML / mp4。
 *
 * 定向跑：node --test tests/web-native-route-ledger.test.mjs
 */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  noteRemotionSeen,
  noteShotRoute,
  remotionSeenOf,
  resetRouteLedgerForTests,
  routeLedgerSnapshot,
  shotRouteOf,
} from '../lib/web-native/route-ledger.js'
import { resetSpecGateForTests } from '../lib/spec-gate.js'
import { wrapStudioToolDefinition } from '../lib/tool-error-boundary.js'

// 2026-12-24 B1：本文件后半验证「Remotion legacy 能力保留」的台账接线；默认关闭时会被路线锁拦下。
// 与 spec-gate/预算单测一样，这里显式打开 legacy 开关，确保旧能力没有被删除。
process.env.CANVAS_STUDIO_ENABLE_LEGACY_REMOTION = '1'

beforeEach(() => {
  resetRouteLedgerForTests()
  resetSpecGateForTests()
})

const tool = (name) => wrapStudioToolDefinition({
  name,
  execute: async () => ({ text: `${name} ok` }),
})

test('B1-3 写入 / 读取：只记 web-native 镜', () => {
  noteShotRoute('s1', 'shot-03', 'web-native')
  assert.equal(shotRouteOf('s1', 'shot-03'), 'web-native')
  assert.equal(shotRouteOf('s1', 'shot-04'), undefined, '没记过的镜不许猜')
  // 非 web-native 的声明不该进「web 镜」台账 —— 那会让混排里的 manifest 镜被误认成 HTML 镜。
  noteShotRoute('s1', 'shot-05', 'remotion')
  assert.equal(shotRouteOf('s1', 'shot-05'), undefined)
  noteShotRoute('s1', '  ', 'web-native')
  assert.deepEqual(routeLedgerSnapshot('s1').shots, ['shot-03'], '空 shotId 不写台账')
})

test('B1-3 会话隔离：s1 的台账不能给 s2 用（跨会话串状态会让新片误判）', () => {
  noteShotRoute('s1', 'shot-01', 'web-native')
  noteRemotionSeen('s1')
  assert.equal(shotRouteOf('s2', 'shot-01'), undefined)
  assert.equal(remotionSeenOf('s2'), false)
  assert.deepEqual(routeLedgerSnapshot('s2'), { shots: [], remotionSeen: false })
})

test('B1-3 接线：web_write_shot_html 成功即记账（唯一入口，工具文件不必知道台账）', async () => {
  await tool('web_write_shot_html').execute({ shotId: 'shot-02', html: '<html></html>' }, {})
  assert.equal(shotRouteOf(undefined, 'shot-02'), 'web-native')
})

test('B1-3 接线：scaffold_manifest 成功 ⇒ 记项目级 remotionSeen', async () => {
  assert.equal(remotionSeenOf(undefined), false)
  await tool('scaffold_manifest').execute({}, {})
  assert.equal(remotionSeenOf(undefined), true)
})

test('B1-3 定向告警：Remotion 骨架存在 + 该镜没有 HTML 写入记录 ⇒ 回执提示走 render_composition', async () => {
  await tool('scaffold_manifest').execute({}, {})
  const result = await tool('web_render_shot').execute({ shotId: 'shot-07' }, {})
  assert.match(result.text, /⚠/u, '可疑用法要留一句可 grep 的告警')
  assert.match(result.text, /render_composition/u, '告警必须给正确出口')
  assert.match(result.text, /忽略本行/u, '同时要说明「确实是 HTML 镜就忽略」——不能制造无解告警')
})

test('B1-3 不误伤：同一镜写过 HTML ⇒ 即使本会话有 Remotion 骨架也不告警', async () => {
  await tool('scaffold_manifest').execute({}, {})
  await tool('web_write_shot_html').execute({ shotId: 'shot-03', html: '<html></html>' }, {})
  const result = await tool('web_render_shot').execute({ shotId: 'shot-03' }, {})
  assert.doesNotMatch(result.text, /⚠/u, '混排片里的 HTML 镜不该被台账误伤')
})

test('B1-3 不误伤：本会话没走过 Remotion ⇒ 一句都不多说', async () => {
  const result = await tool('web_render_shot').execute({ shotId: 'shot-01' }, {})
  assert.doesNotMatch(result.text, /⚠/u, '纯 web 片不该看到 manifest 提示')
})
