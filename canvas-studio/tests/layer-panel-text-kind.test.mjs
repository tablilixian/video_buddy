/**
 * CV-489（2026-11-28 审查批）：图层「文本 / 便签」筛选判据闸。
 *
 * 现象：LayerPanel 的 match 只认 sticky/prompt，漏掉 `kind === 'text'`——而 text 是
 * 主力类型（分镜卡 / 创意卡 / 文案卡全是它）。用户选「文本 / 便签」时这些节点全部
 * 不被选中 ⇒ 批量删除 / 引用静默漏掉。修法：抽共享判据 isTextKindNode
 * （contracts/canvas.ts，isShotCard 同款落位），LayerPanel 消费。
 *
 * 反向变异靶：isTextKindNode 删掉 `node.kind === 'text'` 分支 ⇒ 用例 ① 红。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isTextKindNode } from '../lib/contracts/canvas.js'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'

test('① isTextKindNode：text / sticky / prompt 三类全认（删 text 分支此用例红）', () => {
  assert.equal(isTextKindNode({ kind: 'text' }), true, '分镜卡 / 创意卡 / 文案卡都是 text——主力类型')
  assert.equal(isTextKindNode({ kind: 'sticky' }), true)
  assert.equal(isTextKindNode({ kind: 'prompt' }), true)
  assert.equal(isTextKindNode({ kind: 'image' }), false)
  assert.equal(isTextKindNode({ kind: 'video' }), false)
  assert.equal(isTextKindNode({}), false)
})

test('② 防回潮：LayerPanel 的 text 筛选必须走共享判据（源码接线守卫）', () => {
  const panel = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'client', 'canvas', 'LayerPanel.tsx'), 'utf8')
  assert.match(panel, /value: 'text', labelKey: 'layerFilterText', match: isTextKindNode/u,
    'LayerPanel 的 text 筛选不许再内联手写 kind 清单（口径漂移的根源）')
  assert.doesNotMatch(panel, /node\.kind === 'sticky'/u, '旧的内联清单必须移除')
})
