/**
 * CV-511（2026-12-10）：分镜托盘空位 —— **作废成员不占位** + **废弃节点可见性收口**。
 *
 * ## 这条测试盯什么
 *
 * 用户真机截图报「分镜托盘上有空位」。复算结论：分镜 1 的托盘存盘宽 1344px，
 * 但里面 3 个成员有 2 个是作废的（`retired=true`），存活成员只占 432px ⇒ 右边
 * 空出 900px（占框宽 67%）。
 *
 * ## 根因不是「托盘只扩张不收缩」
 *
 * 那条纪律本身没错（收缩是用户的显式动作）。真正的根因是**废弃节点的可见性在
 * 两个地方各有一份开关、默认值还相反**：
 *
 * | 开关 | 位置 | 默认 | 管什么 |
 * |---|---|---|---|
 * | `showDeprecatedNodes` | `CanvasSurface.tsx` 内部 state | false | **渲染**过滤 |
 * | `hideRetired` | `StudioFrame.tsx` state | false | 喂给 `autoArrange` 的 `only` 集合 |
 *
 * 渲染侧「不画」、布局侧「占位」⇒ **看不见却占着位**。同类开关「辅助卡」
 * （`showAuxiliary`）早就收口成一份 prop 下传了，只有废弃节点这一支还劈着。
 * 连带后果：工具栏眼睛按钮的图标状态与实际显示**相反**（显示「睁眼」，但节点
 * 其实早已被隐藏）。
 *
 * CV-511 起收口成一份 `showDeprecated`，语义与 `showAuxiliary` 对齐（true = 显示）。
 *
 * ## 本文件的三层断言
 *
 * ① 纯函数层：`tidyGroupLayout` 按**可见成员**排 ⇒ 框收得回来；
 * ② 接线层（源码结构断言）：`tidyGroup` 必须过滤作废成员 + 全部作废时边界不塌；
 * ③ 接线层：三个文件共用同一份 `showDeprecated`，不再有第二份开关。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  GROUP_HEAD_HEIGHT,
  GROUP_PADDING,
  GROUP_TIDY_GAP,
  tidyGroupLayout,
} from '../lib/canvas-view.js'
import { isDeprecatedNode } from '../lib/shot-versions.js'

const readSource = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const codeOnly = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => !line.trim().startsWith('//'))
    .join('\n')

const STORE_CODE = codeOnly(readSource('../src/client/project-store.ts'))
const FRAME_CODE = codeOnly(readSource('../src/client/StudioFrame.tsx'))
const SURFACE_CODE = codeOnly(readSource('../src/client/canvas/CanvasSurface.tsx'))
const TOOLBAR_CODE = codeOnly(readSource('../src/client/canvas/CanvasToolbar.tsx'))

const node = (id, x, y, width, height, extra = {}) => ({
  id, kind: 'image', title: id, x, y, width, height,
  zIndex: 0, createdAt: 1, origin: 'agent', sourceIds: [], ...extra,
})
const group = (id, x, y, width, height, extra = {}) =>
  node(id, x, y, width, height, { kind: 'group', title: '分镜 1 · 素材', zIndex: -1, ...extra })

test('CV-511 纯函数层：按可见成员排 ⇒ 托盘框收得回来（作废成员不占框宽）', () => {
  const tray = group('g', 1868, 4, 1344, 864)
  // 用户项目实测：分镜 1 托盘存盘宽 1344px，3 个成员，其中 2 个作废。
  const live = node('live', 1880, 40, 432, 816, { kind: 'video', parentId: 'g' })
  const dead1 = node('dead1', 2324, 40, 432, 816, { kind: 'video', parentId: 'g', retired: true })
  const dead2 = node('dead2', 2768, 40, 432, 816, { kind: 'video', parentId: 'g', retired: true })

  // 全部成员排（含作废）⇒ 框宽 1344（用户项目存盘的旧宽）。
  const withAll = tidyGroupLayout(tray, [live, dead1, dead2], { mode: 'shot' })
  assert.equal(
    withAll.box.width,
    432 * 3 + GROUP_TIDY_GAP * 2 + GROUP_PADDING * 2,
    '含作废成员时框宽按三个成员算（这就是存盘旧宽的由来）',
  )

  // 只按可见成员排 ⇒ 框收成一张卡的宽度。
  const withLive = tidyGroupLayout(tray, [live], { mode: 'shot' })
  assert.equal(
    withLive.box.width,
    432 + GROUP_PADDING * 2,
    '按可见成员排 ⇒ 框宽 = 一张卡 + 左右内边距（900px 空面板消失）',
  )
  assert.ok(
    withLive.box.width < withAll.box.width,
    '可见成员少 ⇒ 框必须更窄，否则空位收不回来',
  )
})

test('CV-511 纯函数层：作废判定共用 isDeprecatedNode（retired / supersededBy 都算）', () => {
  const base = node('n', 0, 0, 10, 10)
  assert.equal(isDeprecatedNode(base), false, '普通节点不是作废节点')
  assert.equal(isDeprecatedNode({ ...base, retired: true }), true, '手动作废')
  assert.equal(isDeprecatedNode({ ...base, supersededBy: 'other' }), true, '被新版取代')
  assert.equal(
    isDeprecatedNode({ ...base, supersededBy: undefined }),
    false,
    'supersededBy 为 undefined 不算作废',
  )
})

test('CV-511 接线：「整理托盘」按可见成员排，且全部作废时托盘不塌', () => {
  assert.match(STORE_CODE, /const members = allMembers\.filter\(node => !isDeprecatedNode\(node\) && !isAgentReviewNode\(node\) && !isShotCoverNode\(node\)\)/,
    '整理托盘必须过滤作废成员（以及 agent 自检评审图）—— 此前取的是全部成员，点多少次都收不回来')
  assert.match(STORE_CODE, /const allMembers = existing\.filter\(node => node\.parentId === groupId\)/,
    '必须先取全部成员（用来判「全部作废」）')
  assert.match(STORE_CODE, /if \(members\.length === 0\) return/,
    '全部成员都作废 ⇒ 直接不动这个托盘（框既不塌成空框，也不消失）')
  assert.match(STORE_CODE, /import \{ isDeprecatedNode \} from '\.\.\/shot-versions\.js'/,
    '作废判定必须走共享谓词，不得内联')
})

test('CV-511 接线：废弃节点可见性只有一份（渲染 / 布局 / 工具栏共用）', () => {
  // ① 宿主持有唯一一份状态
  assert.match(FRAME_CODE, /const \[showDeprecated, setShowDeprecated\] = useState\(false\)/,
    '宿主持有废弃节点可见性（true = 显示）')
  assert.ok(
    !/hideRetired/.test(FRAME_CODE),
    '宿主不得再留第二个开关（hideRetired）—— 两份开关默认值相反就是本 bug 的根因',
  )

  // ② 渲染层吃宿主那份，且不再自己持 state
  assert.match(SURFACE_CODE, /showDeprecated: showDeprecatedProp/,
    'CanvasSurface 必须吃宿主的 showDeprecated')
  assert.match(SURFACE_CODE, /onShowDeprecatedChange/,
    'CanvasSurface 必须把变更出口交给宿主')
  assert.match(SURFACE_CODE, /const showDeprecated = showDeprecatedProp \?\? uncontrolledShowDeprecated/,
    '画布优先吃宿主那份（非受控兜底只服务预览台直接挂画布的用法）')
  assert.ok(
    !/showDeprecatedNodes/.test(SURFACE_CODE),
    '旧的内部开关名必须彻底退役（注释里也不留）',
  )

  // ③ 布局过滤用同一份
  assert.match(FRAME_CODE, /if \(!showDeprecated && isDeprecatedNode\(node\)\) return false/,
    '布局侧可见集合必须与渲染侧同一份开关 ⇒「看不见 = 不占位」')
  assert.match(FRAME_CODE, /const restricted = !showDeprecated \|\| !showAuxiliary/,
    '整理布局的收窄条件必须认这一份开关')

  // ④ 工具栏的 props 语义与 showAuxiliary 对齐（true = 显示）
  assert.match(TOOLBAR_CODE, /showDeprecated: boolean/,
    '工具栏 prop 必须是「显示」语义，与 showAuxiliary 对齐')
  assert.match(TOOLBAR_CODE, /onToggleShowDeprecated\(\): void/,
    '工具栏走 toggle 出口')
  assert.ok(
    !/hideRetired/.test(TOOLBAR_CODE),
    '工具栏不得再留「隐藏」语义的 prop',
  )
  assert.match(TOOLBAR_CODE, /aria-pressed=\{showDeprecated\}/,
    'aria-pressed 跟 showAuxiliary 同一套约定')
})

test('CV-511 接线：宿主把同一份状态接到画布与工具栏两处入口', () => {
  assert.match(FRAME_CODE, /showDeprecated=\{showDeprecated\}/,
    '宿主必须把可见性传给画布与工具栏')
  assert.match(FRAME_CODE, /onShowDeprecatedChange=\{setShowDeprecated\}/,
    '画布的变更出口必须回到宿主 state')
  assert.match(FRAME_CODE, /onToggleShowDeprecated=\{\(\) => \{/,
    '工具栏的 toggle 出口必须翻宿主 state')
})

test('CV-511 边界：画布「带进视野」聚焦到废弃节点时是「打开」开关，不是「翻转」', () => {
  // 翻转语义会把已经打开的开关关掉 —— 所以这两处必须走「置值」出口。
  const reveals = SURFACE_CODE.match(/setShowDeprecated\(true\)/g) ?? []
  assert.equal(reveals.length, 2,
    '两处「带进视野」入口都要把可见性置为 true（revealNodes / revealNodesOrFit）')
  const flips = SURFACE_CODE.match(/setShowDeprecated\(!showDeprecated\)/g) ?? []
  assert.equal(flips.length, 1,
    '「翻转」只允许出现在浮层按钮那一处 —— 聚焦入口要的是「打开」，不是翻转')
})
