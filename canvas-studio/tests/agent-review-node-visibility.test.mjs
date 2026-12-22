/**
 * 2026-12-21 / 2026-12-22 用户验收：分镜托盘里 `web_render_shot` 落的「抽帧评审（N 格）」
 * 「评审大图（2×2）」「S*-Sh* 封面」都是自检伴随图，不给用户看。
 *
 * 两层保证：
 * 1. 产生路径 —— `web_render_shot` 不再把这些图落成画布节点（文件仍落盘，回执给磁盘路径）；
 * 2. 存量 —— `isAgentReviewNode` / `isShotCoverNode` 识别，画布 / 历程 / 布局 / 整理 / 图层面板
 *    全部过滤，不占槽位、不撑托盘宽（数据不删不改，版本链仍认它们随新成片被取代）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib')
const SRC = resolve(HERE, '../src')
const { isAgentReviewNode, isShotCoverNode, computeArrangeLayout, computeShotLanes } = await import(resolve(LIB, 'canvas-view.js'))
const { computeWaterfallLayout } = await import(resolve(LIB, 'canvas-waterfall.js'))

const read = (rel) => readFileSync(resolve(SRC, rel), 'utf8')

const img = (id, title, over = {}) => ({
  id, kind: 'image', toolName: 'attach_canvas_asset', title,
  x: 0, y: 0, width: 768, height: 480, createdAt: 1, ...over,
})

test('谓词：只认自检伴随图（评审图 + 首帧封面），用户图 / 视频不受影响', () => {
  assert.equal(isAgentReviewNode(img('r1', 'S1-Sh1 抽帧评审（11 格）')), true)
  assert.equal(isAgentReviewNode(img('r2', 'S1-Sh1 评审大图（2×2）')), true)
  assert.equal(isAgentReviewNode(img('c1', 'S1-Sh1 封面')), false, '封面归 isShotCoverNode，两个谓词各管一类')
  assert.equal(isShotCoverNode(img('c1', 'S1-Sh1 封面')), true)
  assert.equal(isShotCoverNode(img('c2', 'S12-Sh10 封面')), true)
  assert.equal(isShotCoverNode(img('u1', '我的分镜草图')), false)
  assert.equal(isShotCoverNode(img('u2', '我的封面')), false, '普通用户封面图不能误伤')
  assert.equal(isShotCoverNode({ ...img('v1', 'S1-Sh1 成片'), kind: 'video' }), false)
  assert.equal(isShotCoverNode(img('u3', 'S1-Sh1 封面', { toolName: 'image_generate' })), false,
    '只过滤 attach_canvas_asset 伴随图，用户自己生成的同名图不隐藏')
  assert.equal(isAgentReviewNode(img('t1', '抽帧评审（5 格）', { toolName: 'image_generate' })), false,
    '只过滤 attach_canvas_asset 伴随图，用户自己生成的同名图不隐藏')
})

test('布局：评审图不占槽位、不撑托盘宽（整理布局 / 镜位框）', () => {
  const card = {
    id: 'card-1', kind: 'text', toolName: 'seedStoryboardShot', title: '分镜 1 · S1-Sh1 · 缓慢推近',
    x: 0, y: 0, width: 300, height: 200, createdAt: 1,
  }
  const group = {
    id: 'grp-1', kind: 'group', title: '分镜 1 · 素材', x: 3084, y: 4, width: 3276, height: 528,
    sourceIds: ['card-1'], createdAt: 2,
  }
  const kids = [
    img('video-1', 'S1-Sh1 成片', { kind: 'video', parentId: 'grp-1', sourceIds: ['card-1'], x: 3096, y: 40, createdAt: 3 }),
    img('cover-1', 'S1-Sh1 封面', { parentId: 'grp-1', sourceIds: ['card-1'], x: 3924, y: 40, createdAt: 4 }),
    img('grid-1', 'S1-Sh1 抽帧评审（11 格）', { parentId: 'grp-1', sourceIds: ['card-1'], x: 4752, y: 40, createdAt: 5 }),
    img('large-1', 'S1-Sh1 评审大图（2×2）', { parentId: 'grp-1', sourceIds: ['card-1'], x: 5580, y: 40, createdAt: 6 }),
  ]
  const nodes = [card, group, ...kids]

  const positions = computeArrangeLayout(nodes)
  assert.ok(positions.has('video-1'), '成片照常参与布局')
  assert.equal(positions.has('cover-1'), false, '首帧封面不得占槽位')
  assert.equal(positions.has('grid-1'), false, '抽帧评审图不得占槽位')
  assert.equal(positions.has('large-1'), false, '评审大图不得占槽位')

  // 托盘里只剩成片：与「从未落过隐藏伴随图」的位置逐字段一致，不被旧封面 / 评审图撑开。
  const clean = computeArrangeLayout([card, group, kids[0]])
  assert.deepEqual(positions.get('video-1'), clean.get('video-1'), '成片位置不被隐藏成员撑开')

  const lanes = computeShotLanes(nodes)
  assert.equal(lanes.length, 1)
  assert.ok(!lanes[0].nodeIds.includes('cover-1') && !lanes[0].nodeIds.includes('grid-1') && !lanes[0].nodeIds.includes('large-1'))
})

test('历程视图：评审图不进瀑布流', () => {
  const card = {
    id: 'card-1', kind: 'text', toolName: 'seedStoryboardShot', title: '分镜 1 · S1-Sh1 · 缓慢推近',
    x: 0, y: 0, width: 300, height: 200, createdAt: 1,
  }
  const nodes = [
    card,
    img('video-1', 'S1-Sh1 成片', { kind: 'video', sourceIds: ['card-1'], x: 400, y: 0, createdAt: 2 }),
    img('cover-1', 'S1-Sh1 封面', { sourceIds: ['card-1'], x: 800, y: 0, createdAt: 3 }),
    img('grid-1', 'S1-Sh1 抽帧评审（11 格）', { sourceIds: ['card-1'], x: 1200, y: 0, createdAt: 4 }),
    img('large-1', 'S1-Sh1 评审大图（2×2）', { sourceIds: ['card-1'], x: 2000, y: 0, createdAt: 5 }),
  ]
  const layout = computeWaterfallLayout(nodes, { showText: true, showAuxiliary: true })
  assert.ok(layout.boxes.has('video-1'))
  assert.equal(layout.boxes.has('cover-1'), false, '首帧封面不得出现在历程视图')
  assert.equal(layout.boxes.has('grid-1'), false, '抽帧评审图不得出现在历程视图')
  assert.equal(layout.boxes.has('large-1'), false, '评审大图不得出现在历程视图')
})

test('产生路径：web_render_shot 不再把首帧封面 / 评审图落成画布节点，回执改为给磁盘路径', () => {
  const host = read('host-tools-web-native.ts')
  assert.doesNotMatch(host, /title:\s*`\$\{shotId\} 抽帧评审/, '抽帧评审图不得再 attachCanvasAsset 落卡')
  assert.doesNotMatch(host, /title:\s*`\$\{shotId\} 评审大图/, '评审大图不得再 attachCanvasAsset 落卡')
  assert.doesNotMatch(host, /title:\s*`\$\{shotId\} 封面`/, '首帧封面不得再 attachCanvasAsset 落卡')
  assert.match(host, /measureCoverageOfPng\(await readFile\(coverPath\)\)/, '封面 PNG 仍要落盘做首帧空白自检')
  assert.match(host, /首帧封面已出：\\`\$\{coverPath\}\\`/, '回执必须给出首帧封面磁盘路径')
  assert.match(host, /抽帧拼版图已出：\\`\$\{snapshotPath\}\\`/, '回执必须给出抽帧拼版图磁盘路径（agent 用 read_image 读）')
  assert.match(host, /评审大图已出：\\`\$\{largeSnapshotPath\}\\`/, '回执必须给出评审大图磁盘路径')
})

test('展示过滤接线：画布 / 时间轴布局 / 历程 / 整理托盘 / 图层面板都并行过滤两个谓词', () => {
  assert.match(read('client/canvas/CanvasSurface.tsx'), /!isAgentReviewNode\(node\)\s*\n\s*&& !isShotCoverNode\(node\)/, '画布可见节点必须过滤评审图与首帧封面')
  assert.match(read('client/StudioFrame.tsx'), /if \(isAgentReviewNode\(node\) \|\| isShotCoverNode\(node\)\) return false/, '布局可见集必须过滤评审图与首帧封面')
  assert.match(read('client/StudioFrame.tsx'), /nodes=\{nodes\.filter\(node => !isAgentReviewNode\(node\) && !isShotCoverNode\(node\)\)\}/, '图层面板不得列出评审图与首帧封面')
  assert.match(read('canvas-waterfall.ts'), /if \(isAgentReviewNode\(node\) \|\| isShotCoverNode\(node\)\) return false/, '历程视图必须过滤评审图与首帧封面')
  assert.match(read('canvas-view.ts'), /const nodes = allNodes\.filter\(node => !isAgentReviewNode\(node\) && !isShotCoverNode\(node\)\)/, '整理布局必须忽略评审图与首帧封面')
  const store = read('client/project-store.ts')
  assert.match(store, /!isDeprecatedNode\(node\) && !isAgentReviewNode\(node\) && !isShotCoverNode\(node\)/, '整理托盘成员不得含评审图与首帧封面')
  assert.match(store, /&& !isAgentReviewNode\(n\)\s*\n\s*&& !isShotCoverNode\(n\)/, '自动整理托盘成员不得含评审图与首帧封面')
})
