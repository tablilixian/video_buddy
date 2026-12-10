/**
 * CV-511（2026-12-10）：镜位框（橙框）几何不变式 —— **相邻框不重叠**。
 *
 * ## 这条测试盯什么
 *
 * 用户真机截图报「分镜托盘处有重叠」。复算结论：相邻镜位框**恒定重叠 24px**，
 * 且下一镜的框顶线恒定穿进上一镜托盘底部 16px。
 *
 * ## 为什么以前测不出来
 *
 * 镜位框的几何**只住在 client**（`CanvasSurface.tsx`），布局侧的几何
 * （`groupBoxOf` / `planShotTrayRow` / `computeShotLanes` / `computeShotSegmentSlots`）
 * 全在根级 `canvas-view.ts`。于是「框怎么画」成了全仓唯一一份没有单测的几何：
 * CV-469（`22e220e6f1`，2026-11-25「分镜托盘横排」）把托盘 chrome 伸进上一行的
 * 行距，从那天起相邻框恒定重叠 24px，而源码里那句「仍余 12px，栈式不互相顶」的
 * 注释**直到两个月后才被用户截图撞出来**。
 *
 * CV-511 起框的几何搬到根级（`computeShotBoxes`），本测试守住「相邻框不重叠」。
 *
 * ## 判据怎么来的（代数，与素材尺寸无关）
 *
 * ```
 * H_tray    = 成员高 + 2×GROUP_PADDING + GROUP_HEAD_HEIGHT = m + 48
 * rowHeight = 成员高 + GROUP_PADDING + GROUP_HEAD_HEIGHT   = m + 36   ← CV-511 修完
 * G         = ARRANGE_GAP_Y = 48
 * D1（下一镜框顶穿进上一镜托盘底） = H_tray − rowHeight − G + SHOT_BOX_HEAD
 * D2（相邻框重叠）                  = D1 + SHOT_BOX_PAD_Y
 * ```
 *
 * 修完：D1 = (m+48) − (m+36) − 48 + 28 = **−8**、D2 = **0** ⇒ 框间留 12px 缝。
 * 修之前（CV-469 口径 `rowHeight = m + 12`）：D1 = **+16**、D2 = **+24** ⇒
 * 与用户项目实测的 852 / 868 / 876 三个数**逐字对上**。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  GROUP_HEAD_HEIGHT,
  GROUP_PADDING,
  SHOT_BOX_HEAD,
  SHOT_BOX_PAD_X,
  SHOT_BOX_PAD_Y,
  computeArrangeLayout,
  computeShotBoxes,
  computeShotLanes,
} from '../lib/canvas-view.js'

const readSource = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const codeOnly = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

const VIEW_CODE = codeOnly(readSource('../src/canvas-view.ts'))
const SURFACE_CODE = codeOnly(readSource('../src/client/canvas/CanvasSurface.tsx'))

/** 最小节点壳：排布只读 id / kind / title / x / y / width / height / sourceIds / parentId / createdAt。 */
const node = (id, width = 260, height = 180, extra = {}) => ({
  id, kind: 'image', title: id, x: 0, y: 0, width, height,
  zIndex: 0, createdAt: 1, origin: 'agent', sourceIds: [], ...extra,
})
/** 分镜卡：标题带「分镜 N」⇒ 镜号解析的锚。 */
const cardNode = (id, shot, extra = {}) =>
  node(id, 300, 200, {
    kind: 'text', toolName: 'submit_storyboard_for_approval',
    title: `分镜 ${shot} · 机位`, ...extra,
  })
/** 竖版视频成员（432×816）—— 用户项目的真实尺寸。 */
const portraitMember = (id, cardId, trayId, extra = {}) =>
  node(id, 432, 816, {
    kind: 'video', toolName: 'video_generate',
    sourceIds: [cardId], parentId: trayId, ...extra,
  })

/**
 * 两镜的最小场景：每镜一张分镜卡 + 一个分镜素材托盘（托盘内一张竖版视频）。
 * 尺寸与用户项目实测一致（成员 432×816 / 托盘框 456×864）。
 */
function buildScene() {
  const card1 = cardNode('card1', 1, { createdAt: 1 })
  const card2 = cardNode('card2', 2, { createdAt: 2 })
  const tray1 = node('tray1', 456, 864, {
    kind: 'group', title: '分镜 1 · 素材', createdAt: 3, zIndex: -1,
  })
  const tray2 = node('tray2', 456, 864, {
    kind: 'group', title: '分镜 2 · 素材', createdAt: 4, zIndex: -1,
  })
  const member1 = portraitMember('member1', 'card1', 'tray1', { createdAt: 5 })
  const member2 = portraitMember('member2', 'card2', 'tray2', { createdAt: 6 })
  return { nodes: [card1, card2, tray1, tray2, member1, member2], card1, card2, tray1, tray2 }
}

/** 跑一遍整理布局，把新坐标贴回节点（镜位框按**当前坐标**算，不是按布局结果）。 */
function arrange(nodes) {
  const positions = computeArrangeLayout(nodes)
  return nodes.map(node => ({ ...node, ...(positions.get(node.id) ?? {}) }))
}

test('CV-511 不变式：相邻镜位框不重叠，且下一镜的框顶不穿上一镜的托盘', () => {
  const { nodes, tray1 } = buildScene()
  const placed = arrange(nodes)
  const boxes = computeShotBoxes(computeShotLanes(placed), placed)

  assert.equal(boxes.length, 2, '两个镜 ⇒ 两个镜位框')
  const [first, second] = boxes

  // ① 相邻框不重叠。
  const overlap = (first.y + first.height) - second.y
  assert.ok(
    overlap <= 0,
    `相邻镜位框重叠 ${overlap}px —— 恒定 24px 的老账（CV-469 口径）又回来了`,
  )
  assert.equal(overlap, -12, '修完留 12px 缝（= ARRANGE_GAP_Y 的一半，不是 0）')

  // ② 下一镜的框顶不得穿进上一镜的托盘。
  const trayBottom = placed.find(node => node.id === tray1.id).y + tray1.height
  assert.ok(
    second.y >= trayBottom,
    `镜 2 的框顶 (${second.y}) 穿进镜 1 托盘底 (${trayBottom}) ${trayBottom - second.y}px`,
  )
})

test('CV-511 行高口径：托盘间距 = ARRANGE_GAP_Y（48），托盘框顶让出 36px', () => {
  const { nodes, tray1, tray2 } = buildScene()
  const placed = arrange(nodes)
  const at = (id) => placed.find(node => node.id === id)

  const trayGap = at('tray2').y - (at('tray1').y + tray1.height)
  assert.equal(trayGap, 48, '相邻托盘之间正好一个行距（ARRANGE_GAP_Y）')

  const rowOf = (id) => at(id).y
  assert.equal(
    at('tray1').y,
    rowOf('card1') - (GROUP_PADDING + GROUP_HEAD_HEIGHT),
    '托盘框顶让出「内边距 + 抓取带」，成员顶边与同行分镜卡同线',
  )
  assert.equal(
    at('member1').y,
    rowOf('card1'),
    '成员顶边与同行分镜卡同线（CV-469 的成果不丢）',
  )
})

test('CV-511 反向对照：CV-469 口径的行高确实违反不变式（证明这条判据有鉴别力）', () => {
  // 旧口径：rowHeight = 成员高 + GROUP_PADDING（抓取带不在行高里 ⇒ 伸进上一行行距）。
  const memberHeight = 816
  const legacyRowHeight = memberHeight + GROUP_PADDING
  const legacyPitch = legacyRowHeight + 48          // ARRANGE_GAP_Y
  const rowTop = 40                                  // ARRANGE_ORIGIN
  const trayHeight = memberHeight + 2 * GROUP_PADDING + GROUP_HEAD_HEIGHT
  const trayTop = rowTop - (GROUP_PADDING + GROUP_HEAD_HEIGHT)

  // 旧口径下镜 2 的托盘顶与镜 2 的框顶。
  const legacyTray2Top = rowTop + legacyPitch - (GROUP_PADDING + GROUP_HEAD_HEIGHT)
  const legacyBox2Top = legacyTray2Top - SHOT_BOX_HEAD
  const legacyBox1Bottom = trayTop + trayHeight + SHOT_BOX_PAD_Y

  assert.equal(legacyBox2Top, 852, '旧口径下镜 2 的框顶 = 852（与用户项目实测逐字对上）')
  assert.equal(trayTop + trayHeight, 868, '旧口径下镜 1 托盘底 = 868（同上）')
  assert.equal(legacyBox1Bottom, 876, '旧口径下镜 1 框底 = 876（同上）')

  // ① 旧口径：相邻框重叠 24px。
  assert.equal(legacyBox1Bottom - legacyBox2Top, 24, '旧口径相邻框重叠 24px')
  // ② 旧口径：镜 2 的框顶穿进镜 1 托盘底 16px。
  assert.equal(trayTop + trayHeight - legacyBox2Top, 16, '旧口径框顶穿托盘 16px')
})

test('CV-511 接线：镜位框的几何只有一份实现，且住在根级（可单测）', () => {
  assert.match(VIEW_CODE, /export function computeShotBoxes\(/,
    '镜位框几何必须在 canvas-view.ts（根级）—— 它此前漏在 client，两个月没人能测')
  assert.match(VIEW_CODE, /export const SHOT_BOX_HEAD/,
    '框的 chrome 常量必须在根级导出')
  assert.match(SURFACE_CODE, /computeShotBoxes\(/,
    'CanvasSurface 必须调根级的 computeShotBoxes')
  assert.ok(
    !/const SHOT_BOX_PAD_X\s*=/.test(SURFACE_CODE),
    'client 不得再留一份 chrome 常量 —— 两份实现必然漂移',
  )
  assert.ok(
    !/const nodeById = new Map\(visibleNodes\.map/.test(SURFACE_CODE),
    'client 不得再自己算镜位框包围盒',
  )
})

test('CV-511 chrome 常量：框头 28 放 chip、左右 12、底部 8', () => {
  assert.equal(SHOT_BOX_HEAD, 28, '框头高度不得变（chip 的画布占位按它算）')
  assert.equal(SHOT_BOX_PAD_X, 12, '左右留白不得变')
  assert.equal(SHOT_BOX_PAD_Y, 8, '底部留白不得变')
})
