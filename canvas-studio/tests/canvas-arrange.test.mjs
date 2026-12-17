/**
 * CV-223：「整理布局」镜位泳道 + CV-185 适配视野。
 *
 * 用户的问题是「整理布局点下去怎么工作」。分镜是短片画布的主角，排布主干
 * 从「按工具固定列」（CV-185）升级为「**按镜号分行**」：一个镜 = 一行，行内
 * 从左到右 分镜卡 → 场景图×k → 关键帧 → 视频/托盘 → 末帧；创意/源素材占
 * 头部行，文案/BGM/成片占右上尾区。守卫分三层：
 *
 *   - **镜位行**：同镜同行、镜号沿血缘继承（视频←卡 / 末帧←视频 / 托盘←子代）、
 *     链式镜自然落在下一行（不拉列）、全局锚（≥8 消费者）不进镜位行；
 *   - **兜底与钉扎**：无镜号节点按泳道落位不重叠、被取代节点钉在取代者正下方
 *     且取代者所在行加高、组随行（托盘与成员相对偏移不变）；
 *   - **静态**：适配数学（CV-185）只有一份实现，三层接线不回退。
 *
 * 运行：node --test tests/canvas-arrange.test.mjs（需先 build，import 的是 lib 产物）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  FIT_MIN_SCALE,
  FIT_PADDING,
  MAX_VIEW_SCALE,
  SEGMENT_CELL_HEIGHT,
  SEGMENT_CELL_WIDTH,
  computeArrangeLayout,
  computeFitView,
  computeShotLanes,
  computeShotSegmentSlots,
} from '../lib/canvas-view.js'

const readSource = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** 只剥块注释与整行注释，不做行内剥除（`https://` 的 `//` 会长在行中间）。
 *
 *  ⚠️ 块注释那条正则是非贪婪但**没有行首约束**的：产品代码里只要在 `//` 注释中写下
 *  "斜杠 + 星号" 这样的序列（典型是写 MIME 通配），它就会从那里一路吃到下一个注释
 *  结束符，把中间的真实代码整段剥掉。实测踩过一次 —— routes.ts 的音频类型表就是
 *  这么被吃掉的，守卫当场变红（也正说明它读的是真实源码）。所以注释里别写那个序列。 */
const codeOnly = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

const VIEW_CODE = codeOnly(readSource('../src/canvas-view.ts'))
const SURFACE_CODE = codeOnly(readSource('../src/client/canvas/CanvasSurface.tsx'))
const STORE_CODE = codeOnly(readSource('../src/client/project-store.ts'))
const FRAME_CODE = codeOnly(readSource('../src/client/StudioFrame.tsx'))
const TOOLBAR_CODE = codeOnly(readSource('../src/client/canvas/CanvasToolbar.tsx'))
const ROUTES_CODE = codeOnly(readSource('../src/routes.ts'))
// 参考视频接线（2026-09-22）跨 6 个文件，每一环缺了都表现为「参考视频没生效」，
// 但故障点完全不同 —— 所以逐环钉住，而不是只断一个总效果。
const GENERATE_CODE = codeOnly(readSource('../src/generate.ts'))
const HOST_TOOLS_CODE = codeOnly(readSource('../src/host-tools.ts'))
const DRAMA_CODE = codeOnly(readSource('../src/providers/business.ts'))
const FAL_CODE = codeOnly(readSource('../src/providers/fal.ts'))
const CAPABILITY_CODE = codeOnly(readSource('../src/providers/capability.ts'))

/** 最小节点壳：排布只读 id / kind / title / x / y / width / height / sourceIds / parentId / createdAt。 */
const node = (id, width = 260, height = 180, extra = {}) => ({
  id, kind: 'image', title: id, x: 0, y: 0, width, height,
  zIndex: 0, createdAt: 1, origin: 'agent', sourceIds: [], ...extra,
})
const cardNode = (id, shot, extra = {}) =>
  node(id, 260, 180, { kind: 'text', toolName: 'submit_storyboard_for_approval', title: `分镜 ${shot} · 机位`, ...extra })
const videoNode = (id, extra = {}) =>
  node(id, 480, 270, { kind: 'video', toolName: 'video_composite', ...extra })

test('CV-223 镜位行：同镜的卡·绑镜的图·视频同行，泳道从左到右', () => {
  const brief = node('brief', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 1 })
  const card = cardNode('card1', 1, { createdAt: 2, sourceIds: ['brief'] })
  const scene = node('scene1', 260, 180, {
    toolName: 'image_generate', createdAt: 3, sourceIds: ['card1'],
  })
  const video = videoNode('video1', { createdAt: 4, sourceIds: ['card1', 'scene1'] })
  const positions = computeArrangeLayout([brief, card, scene, video])

  const yOf = (id) => positions.get(id).y
  const xOf = (id) => positions.get(id).x
  assert.equal(yOf('card1'), yOf('scene1'), '场景图与分镜卡同镜同行')
  assert.equal(yOf('scene1'), yOf('video1'), '视频与分镜卡同镜同行')
  assert.ok(xOf('brief') < xOf('card1'), '创意在最左源区')
  assert.ok(xOf('card1') < xOf('scene1'), '场景图在卡右侧')
  assert.ok(xOf('scene1') < xOf('video1'), '视频在场景图右侧')
  assert.equal(yOf('card1'), yOf('brief'), '镜 1 与创意同行（头部与镜位共享行区间）')
  assert.ok(xOf('brief') + brief.width <= xOf('card1'), '同行不重叠：头部与镜位按泳道 X 分离')
})

test('CV-223 镜号沿血缘继承：视频←卡、末帧←视频、托盘←子代视频', () => {
  const card1 = cardNode('card1', 1, { createdAt: 1 })
  const card2 = cardNode('card2', 2, { createdAt: 2 })
  const video1 = videoNode('video1', { createdAt: 3, sourceIds: ['card1'] })
  const frame1 = node('frame1', 260, 180, { toolName: 'extract_last_frame', createdAt: 4, sourceIds: ['video1'] })
  const tray = node('tray', 552, 366, { kind: 'group', title: '分镜 2 · 素材', createdAt: 5, zIndex: -1 })
  const member = videoNode('member', { createdAt: 6, sourceIds: ['card2'], parentId: 'tray', x: 12, y: 48 })
  const positions = computeArrangeLayout([card1, card2, video1, frame1, tray, member])

  assert.equal(positions.get('video1').y, positions.get('card1').y, '视频继承分镜卡镜号 → 同行')
  assert.equal(positions.get('frame1').y, positions.get('video1').y, '末帧继承视频镜号 → 同行')
  assert.ok(positions.get('frame1').x > positions.get('video1').x, '末帧在视频右侧泳道')
  // 2026-11-25 一行一镜：托盘框顶让出「内边距 12 + 抓取带 24」，成员顶边与同行
  // 分镜卡同线（托盘不再竖着堆，成员内部横排）。
  assert.equal(positions.get('tray').y, positions.get('card2').y - 36, '托盘框落在镜 2 那一行（框头在行顶上方）')
  assert.ok(positions.get('card2').y > positions.get('card1').y, '镜 2 在镜 1 下一行')
  assert.equal(positions.get('member').y, positions.get('card2').y, '成员与分镜卡同线（行内横排）')
})

test('CV-223 链式镜不拉列：末帧与视频同行，下一镜在下一行且视频同列', () => {
  const card1 = cardNode('card1', 1, { createdAt: 1 })
  const video1 = videoNode('video1', { createdAt: 2, sourceIds: ['card1'] })
  const frame1 = node('frame1', 260, 180, { toolName: 'extract_last_frame', createdAt: 3, sourceIds: ['video1'] })
  const card2 = cardNode('card2', 2, { createdAt: 4 })
  const video2 = videoNode('video2', { createdAt: 5, sourceIds: ['card2', 'frame1'] })
  const positions = computeArrangeLayout([card1, video1, frame1, card2, video2])

  assert.equal(positions.get('frame1').y, positions.get('video1').y, '末帧与它的视频同镜同行')
  assert.ok(positions.get('card2').y > positions.get('card1').y, '链式下一镜在下一行')
  assert.equal(positions.get('video2').x, positions.get('video1').x, '18 镜链不会把视频拉成 18 列')
})

test('CV-223 图按「有没有绑镜」归属：不绑镜的一律留创意区', () => {
  // 2026-09-22 拍板。旧实现有一条推断：「无血缘的 image_generate 图被镜位视频消费
  // ⇒ 判为该镜的场景图」。实测它把 9 张跨镜色彩参考图塞进了分镜栏（其中一张被 6 个
  // 镜共用，却被安到「镜 3」那一行）——「被当参考用了」不等于「是这一镜的场景图」。
  // 归属只看有没有绑镜：agent 传了 shotRefs ⇒ 血缘含分镜卡 ⇒ 关键帧；否则创意区。
  const brief = node('brief', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 1 })
  const style = node('style', 260, 180, { toolName: 'image_generate', createdAt: 2 })
  const scene1 = node('scene1', 260, 180, { toolName: 'image_generate', createdAt: 3 })
  const card1 = cardNode('card1', 1, { createdAt: 4 })
  const video1 = videoNode('video1', { createdAt: 5, sourceIds: ['card1', 'style', 'scene1'] })
  const nodes = [brief, style, scene1, card1, video1]
  // 再造 7 个镜位，把 style 的消费者堆到 8 个 —— 覆盖旧实现的「全局锚阈值」边界
  for (let shot = 2; shot <= 8; shot += 1) {
    nodes.push(cardNode(`card${shot}`, shot, { createdAt: 20 + shot }))
    nodes.push(videoNode(`video${shot}`, { createdAt: 40 + shot, sourceIds: [`card${shot}`, 'style'] }))
  }
  const positions = computeArrangeLayout(nodes)

  assert.equal(positions.get('style').x, positions.get('brief').x, '被 8 个镜共用的色彩参考仍在创意区')
  assert.equal(positions.get('scene1').x, positions.get('brief').x, '只被 1 个镜用到的参考图也在创意区')
  assert.ok(positions.get('video1').x > positions.get('brief').x, '视频仍在分镜区（镜号来自 shotRefs）')
})

test('CV-223 修：源素材数量不推高镜位区起点（头部与镜位共享行区间）', () => {
  // 桌面验收实测：真实画布有 6 个源素材，旧实现让镜位区整体让出 headRows 行 ⇒
  // 分镜区被推下六行、与头部之间空出一大片。头部只占 LANE_SOURCE / LANE_SCRIPT，
  // 镜位占 LANE_CARD~FRAME，X 本就分离 ⇒ 共享行区间是安全的。
  const briefs = [1, 2, 3, 4, 5, 6].map((index) =>
    node(`brief${index}`, 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: index }))
  const card1 = cardNode('card1', 1, { createdAt: 20 })
  const card2 = cardNode('card2', 2, { createdAt: 21 })
  const positions = computeArrangeLayout([...briefs, card1, card2])

  assert.ok(positions.get('card1').y < positions.get('brief6').y,
    '镜 1 不因源素材多而被推到最末源素材行之下')
  assert.ok(positions.get('brief1').x + 260 <= positions.get('card1').x,
    '共享行不等于重叠：头部与镜位仍按泳道 X 分离')
})

test('CV-223 每栏独立纵向游标：创意栏的行距不跟随分镜栏', () => {
  // 验收反馈「分镜和参考混到一起」的根因是**全局行号**：创意栏的第 3 个素材会与
  // 分镜栏的第 3 行硬对齐在一条水平线上。现在每栏各有一根纵向游标，行高序列不同
  // ⇒ 排几行就自然错开。这条断言就是钉住「两栏行距互不影响」。
  const brief1 = node('b1', 260, 100, { kind: 'text', toolName: 'user_brief', createdAt: 1 })
  const brief2 = node('b2', 260, 100, { kind: 'text', toolName: 'user_brief', createdAt: 2 })
  const card1 = cardNode('card1', 1, { createdAt: 3 })
  const card2 = cardNode('card2', 2, { createdAt: 4 })
  const video1 = videoNode('video1', { createdAt: 5, sourceIds: ['card1'] })
  const positions = computeArrangeLayout([brief1, brief2, card1, card2, video1])

  const creativeStep = positions.get('b2').y - positions.get('b1').y
  const shotStep = positions.get('card2').y - positions.get('card1').y
  assert.equal(creativeStep, 100 + 48, '创意栏按自己的单元高向下排')
  assert.equal(shotStep, 270 + 48, '分镜栏按自己的行高（行内最高的视频 270）向下排')
  assert.notEqual(creativeStep, shotStep,
    '两栏行距必须不同 —— 相等就说明又退回共用一套全局行（那正是「混」的根因）')
})

test('CV-223 角色四视图与它的父（角色概念图）落在同一条水平线上', () => {
  // 验收反馈：四视图与概念图之间那条血缘边要读得出来，两者必须同行。改「每栏独立
  // 游标」那轮曾把创意栏的两列各排各的（lane-0 / lane-1），父子就此错开。
  const brief = node('brief', 260, 200, { kind: 'text', toolName: 'user_brief', createdAt: 1 })
  const concept = node('concept', 260, 320, { toolName: 'image_generate', createdAt: 2 })
  const other = node('other', 260, 200, { kind: 'text', toolName: 'user_brief', createdAt: 3 })
  const sheet = node('sheet', 480, 260, {
    toolName: 'character_sheet', createdAt: 4, sourceIds: ['concept'],
  })
  const positions = computeArrangeLayout([brief, concept, other, sheet])

  assert.equal(positions.get('sheet').y, positions.get('concept').y,
    '四视图与它的角色概念图同行（父子同一条水平线）')
  assert.ok(positions.get('sheet').x > positions.get('concept').x,
    '四视图在概念图右侧（剧本·定妆列），不是同列堆叠')
})

test('CV-223 同行同泳道多个单元时，泳道按并排总宽让位', () => {
  // 同一镜两条视频（重跑 / 变体）落在同一行同一泳道 ⇒ stagger 横向错开。该泳道必须按
  // 「并排后的总宽」让位，否则第二条视频会伸进右邻栏（验收反馈「节点突出去、每个区域
  // 不是矩形」）。旧实现只取"单个单元的最大宽度"，正是漏了这一层。
  const card1 = cardNode('card1', 1, { createdAt: 1 })
  const v1 = videoNode('v1', { createdAt: 2, sourceIds: ['card1'] })
  const v2 = videoNode('v2', { createdAt: 3, sourceIds: ['card1'] })
  const script = node('script', 260, 180, { kind: 'text', toolName: 'write_script', createdAt: 4 })
  const positions = computeArrangeLayout([card1, v1, v2, script])

  const videosRight = Math.max(
    positions.get('v1').x + v1.width,
    positions.get('v2').x + v2.width,
  )
  assert.ok(positions.get('v2').x > positions.get('v1').x, '同一行同一泳道的第二条横向错开')
  assert.ok(positions.get('script').x >= videosRight,
    '右邻栏必须让到两条并排视频的右侧 —— 不能压在第二条视频上')
})

test('CV-224 镜位行分组：一个镜一组，成员只收分镜栏的顶层单元', () => {
  // 只给成员、不给框坐标 —— 框必须跟节点**当前**坐标走（渲染层算包围盒）；若这里
  // 返回整理后的框坐标，用户还没点整理布局时框就会画在空地上。这条钉住分组本身：
  // 分镜栏的卡/关键帧/视频归各自的镜，别的栏（创意）的节点一个都不许进来。
  const brief = node('brief', 260, 200, { kind: 'text', toolName: 'user_brief', createdAt: 1 })
  const card1 = cardNode('card1', 1, { createdAt: 2 })
  const kf1 = node('kf1', 260, 180, { toolName: 'image_generate', createdAt: 3, sourceIds: ['card1'] })
  const v1 = videoNode('v1', { createdAt: 4, sourceIds: ['card1'] })
  const card2 = cardNode('card2', 2, { createdAt: 5 })
  const v2 = videoNode('v2', { createdAt: 6, sourceIds: ['card2'] })
  const lanes = computeShotLanes([brief, card1, kf1, v1, card2, v2])

  assert.equal(lanes.length, 2, '两个镜两组')
  assert.deepEqual(lanes.map((lane) => lane.shot), [1, 2], '按镜号升序')
  assert.deepEqual([...lanes[0].nodeIds].sort(), ['card1', 'kf1', 'v1'].sort(), '镜 1 收卡 / 关键帧 / 视频')
  assert.deepEqual([...lanes[1].nodeIds].sort(), ['card2', 'v2'].sort(), '镜 2 收卡 / 视频')
  assert.ok(!lanes.some((lane) => lane.nodeIds.includes('brief')),
    '创意栏的节点不进任何镜位行 —— 每栏是矩形，不含别的栏的内容')
})

test('CV-224 接线：镜位框几何由 computeShotLanes 提供，渲染层不自己解析镜号', () => {
  // 镜号传播住在 canvas-view.ts（四趟血缘传播那一套）。渲染层若按标题自己解析一遍，
  // 就成了第二份实现 —— 布局改了它不跟着改，迟早漂移。这条断言把门堵死。
  assert.match(VIEW_CODE, /export function computeShotLanes/, '唯一实现必须住在 canvas-view.ts')
  assert.match(SURFACE_CODE, /computeShotLanes\(visibleNodes\)/,
    'CanvasSurface 必须用共享的镜位行分组（且输入是可见节点集）')
  // CV-511：框的几何也搬到了根级（computeShotBoxes）—— 此前只有 client 一份实现，
  // 「相邻框不重叠」这条不变式没法单测（CV-469 引入的 24px 恒定重叠两个月无人发现）。
  assert.match(VIEW_CODE, /export function computeShotBoxes/, '框的几何必须在 canvas-view.ts（根级）')
  assert.match(SURFACE_CODE, /computeShotBoxes\(computeShotLanes\(visibleNodes\), visibleNodes/,
    '渲染层必须用根级实现算框，且输入是可见节点集 + 当前坐标')
  assert.doesNotMatch(SURFACE_CODE, /shotNumberOfTitle/,
    '渲染层不得自己解析镜号 —— 那是第二份实现')
})

test('上传音频接线：入口 + 落卡 + 托管 Content-Type 三处齐备', () => {
  // 三处缺一不可：没有入口传不进来；落卡不是 audio 节点就进不了音频渲染；托管表不认
  // 音频扩展名 ⇒ 拿 `application/octet-stream` 兜底，播放器与波形都取不到类型。
  // CV-241 D3：工具栏收成**一个**「上传文件」入口（onUploadFile），四类在
  // StudioFrame.handleDroppedFiles 按扩展名分发 —— 音频仍走这条入口，不再有独立按钮。
  assert.match(TOOLBAR_CODE, /onUploadFile/, '工具栏必须有统一上传入口 onUploadFile')
  assert.match(TOOLBAR_CODE, /mediaAcceptAttribute\(\)/, 'accept 必须取自 mediaAcceptAttribute（四类白名单同源）')
  assert.match(TOOLBAR_CODE, /t\('uploadFiles'\)|t\('uploadTitle'\)/, '统一入口文案是「上传文件」（走 studio.ui 字典）')
  assert.doesNotMatch(TOOLBAR_CODE, /onUploadAudio|onUploadImage|onUploadVideo/,
    '三旧按钮（图片/视频/音频）必须删净（typecheck 之外再钉一道）')
  assert.match(STORE_CODE, /addAudioNode: \(draft, projectId, url, title, filename, at\) => \{[\s\S]{0,900}?kind: 'audio'/,
    '落卡必须是 audio 节点（addAudioNode 实现）')
  assert.match(STORE_CODE, /addAudioNode: \(draft, projectId, url, title, filename, at\) => \{[\s\S]{0,1400}?origin: 'manual'/,
    "origin: 'manual' 是布局判它进创意栏的判据，不能少")
  assert.match(ROUTES_CODE, /'\.mp3': 'audio\/mpeg'/,
    '托管 asset 的类型表必须认音频 —— 否则播放器拿不到 Content-Type')
})

test('参考视频接线：能力路由 + Drama 落字段 + fal 明确拒收（三环缺一不可）', () => {
  // 这三环的故障表现各不相同，但都表现为「参考视频没生效」：
  // ① 能力路由漏了 → 请求落到 FL2VA 端点，而 video1..3 只对 ref2va 有意义 ⇒ 字段被静默忽略
  assert.match(CAPABILITY_CODE, /\(params\.videoRefs\?\.length \?\? 0\) > 0\) return 'multi-reference'/,
    '带参考视频必须解析为 multi-reference（官方参考模式 r2v）')
  // ② 业务 API 不落字段 → 参数根本没进请求体（迁移 B3-3：inputs[] role/ordinal）
  assert.match(DRAMA_CODE, /refs\.push\(\{ assetId: ref\.localPath, role: 'video' \}\)/,
    'business provider 必须把参考视频落成 inputs[] 的 video 角色')
  // ③ fal 静默丢参数 → 用户以为参考视频生效了，实际没有。宁可明确失败。
  assert.match(FAL_CODE, /throwError\('CS-PROV-007'/,
    'fal 侧字段名未经实测，必须明确报错（CS-PROV-007）而不是丢弃')
})

test('参考视频接线：video_composite 独家收参数（CV-269 拆分），上层做官方规格预检', () => {
  // CV-269 拆分：video_generate 恒为首尾帧通道（fl2va），参考视频/音频只在
  // video_composite（恒 ref2va）上声明 —— 「选工具 = 选通道」。
  // 2026-10-26 基线修正：镜头质检工具（check_shot）同日批次的合法接线也声明了
  // videoRefs（视频镜头被检对象），守卫基线 1 → 2 —— 任何**第三处**（尤其
  // video_generate 首尾帧通道收回 videoRefs）仍会被此计数当场抓出。
  const declared = (HOST_TOOLS_CODE.match(/videoRefs: \{ type: 'array' as const/g) ?? []).length
  assert.equal(declared, 2, 'videoRefs 只许两处：video_composite（生成）+ 镜头质检；video_generate 不收')
  const resolved = (HOST_TOOLS_CODE.match(/resolveRefEntryValues\(registry, projectId, a\.videoRefs, library, 'video'\)/g) ?? []).length
  assert.equal(resolved, 1, 'video_composite 必须做 @ref 解析（否则 @ref[显示名] 传不进去）——CV-514 起走带来源版（解析结果同时记 refSources）')
  // 不预检就会白打一次后端（后端是同步阻塞的，一次几百万毫秒）
  assert.match(GENERATE_CODE, /validateH3VideoReferences\(videoInputs\)/,
    '上层必须按官方规格预检参考视频')
  assert.match(GENERATE_CODE, /validateH3ReferenceBudget\(\{/,
    '跨模态文件总数（图 + 视频 + 音频 ≤ 12）也要预检 —— 每路都不超、合起来会超')
  // 这条最隐蔽：视觉素材 = 图 + **参考视频**。漏了视频数，合法的
  // 「一段参考视频 + 一段参考音频」会被 audio-reference 判成 audio-only 直接拒。
  assert.match(GENERATE_CODE, /const visualCount = imageCount \+ videoInputs\.length/,
    'audio-only 判定的视觉素材数必须含参考视频')
  // 迁移 B3-3：自愈换到业务链路（provider 的 healBusinessRef + onHealed 记账），
  // 注入面守卫 = generate.ts 视频分支必须把 heal/isBadReferenceError 注入 ctx。
  assert.match(GENERATE_CODE, /healBusinessRef: \(handle\) => healReferenceFilename/,
    '视频分支必须注入 business 自愈（参考视频/音频失效可恢复）')
  assert.match(GENERATE_CODE, /isBadReferenceError,/, '视频分支必须注入句柄失效判定')
})

test('CV-223 分栏：用户上传的素材（图 / 视频 / 音频）一律归创意栏', () => {
  // 2026-09-22 拍板「**按来源分栏**」：用户给的一律进创意栏，agent 产出的进各自产物栏。
  // 音频的上传入口还没做，这条断言先把规则钉住 —— 将来它带着 toolName 走进 switch，
  // 若不显式归位就会掉到成片栏去。
  const uploadedAudio = node('a1', 260, 100, {
    kind: 'audio', toolName: 'upload_audio', origin: 'manual', createdAt: 1,
  })
  const uploadedVideo = node('v1', 480, 270, {
    kind: 'video', toolName: 'upload_video', origin: 'manual', createdAt: 2,
  })
  const uploadedImage = node('i1', 260, 180, {
    toolName: 'upload_image', origin: 'manual', createdAt: 3,
  })
  const generatedMusic = node('m1', 260, 100, {
    kind: 'audio', toolName: 'music_generation', origin: 'agent', createdAt: 4,
  })
  const positions = computeArrangeLayout([uploadedAudio, uploadedVideo, uploadedImage, generatedMusic])

  const xOf = (id) => positions.get(id).x
  assert.equal(xOf('a1'), xOf('i1'), '上传音频与上传图片同栏（创意栏）')
  assert.equal(xOf('v1'), xOf('i1'), '上传视频也在创意栏')
  assert.ok(xOf('m1') > xOf('v1'), 'agent 生成的音乐在更靠右的音乐栏')
})

test('CV-223 同镜多张绑镜的图同行、行内横向错开', () => {
  // 绑镜的图统一走关键帧泳道；同一镜有多张时在同一行内错开。（「场景图子泳道」
  // 暂时空置，要等 agent 能在生成时声明"这张是场景参考还是构图关键帧"。）
  const card1 = cardNode('card1', 1, { createdAt: 1 })
  const card2 = cardNode('card2', 2, { createdAt: 2 })
  const kfA = node('kfA', 260, 180, { toolName: 'image_generate', createdAt: 3, sourceIds: ['card1'] })
  const kfB = node('kfB', 260, 180, { toolName: 'image_generate', createdAt: 4, sourceIds: ['card1'] })
  const kfC = node('kfC', 260, 180, { toolName: 'image_generate', createdAt: 5, sourceIds: ['card2'] })
  const positions = computeArrangeLayout([card1, card2, kfA, kfB, kfC])

  assert.equal(positions.get('kfA').y, positions.get('card1').y, '绑镜的图与该镜同行')
  assert.equal(positions.get('kfB').y, positions.get('kfA').y, '同镜两张图同行')
  assert.ok(positions.get('kfB').x > positions.get('kfA').x, '同行内横向错开')
  assert.ok(positions.get('kfC').y > positions.get('kfA').y, '镜 2 的图在下一行')
})

test('CV-185 组随行：非分镜托盘保持相对偏移，且不与其他单元重叠', () => {
  const tray = node('g', 552, 600, { kind: 'group', title: '参考素材', zIndex: -1 })
  const memberA = node('a', 270, 528, { x: 100, y: 200, parentId: 'g' })
  const memberB = node('b', 270, 528, { x: 382, y: 200, parentId: 'g' })
  // 无关节点放成片泳道（最右栏），这样「不重叠」检查才有意义（同栏必然同列堆叠）。
  const other = videoNode('other', { x: 2000, y: 3000, toolName: 'compose' })
  const positions = computeArrangeLayout([tray, memberA, memberB, other])

  // 断言**相对偏移不变**，不要用「另一个成员推出来的 delta」—— 那样两边一起错时
  // 期望值会跟着错，断言恒真（第一版就是这么写的，被反向验证当场抓出来）。
  const trayX = positions.get('g').x
  const trayY = positions.get('g').y
  assert.equal(positions.get('a').x - trayX, memberA.x - tray.x, '成员 A 相对托盘的偏移不变')
  assert.equal(positions.get('a').y - trayY, memberA.y - tray.y)
  assert.equal(positions.get('b').x - trayX, memberB.x - tray.x, '成员 B 相对托盘的偏移不变')
  assert.equal(positions.get('b').y - trayY, memberB.y - tray.y)
  assert.ok(trayY > positions.get('other').y || trayX + tray.width <= positions.get('other').x
    || positions.get('other').x + 480 <= trayX, '托盘与无关节点不重叠')

  const trayBox = { x: trayX, y: trayY, width: 552, height: 600 }
  const otherBox = { ...positions.get('other'), width: 480, height: 270 }
  const overlaps = trayBox.x < otherBox.x + otherBox.width && otherBox.x < trayBox.x + trayBox.width
    && trayBox.y < otherBox.y + otherBox.height && otherBox.y < trayBox.y + trayBox.height
  assert.equal(overlaps, false, '托盘矩形与无关节点矩形不相交')
})

test('2026-11-25 一行一镜：分镜素材托盘成员在行内横排，序 = 关键帧 → 视频 → 台词', () => {
  // 真实形态：分镜卡在行首（组的 sourceIds 锚点），产物挂 parentId 进来。
  const card = cardNode('card1', 1, { createdAt: 1 })
  const tray = node('g', 600, 700, {
    kind: 'group', title: '分镜 1 · 素材', zIndex: -1, createdAt: 2, sourceIds: ['card1'],
    x: 1000, y: 1000,
  })
  const video = videoNode('v1', { createdAt: 3, parentId: 'g', sourceIds: ['card1'], x: 1012, y: 1360, width: 480, height: 270 })
  // 关键帧用绑镜的图（sourceIds 直接引用分镜卡 ⇒ 关键帧 + 继承镜号）。
  const kf = node('kf1', 260, 146, { createdAt: 4, parentId: 'g', sourceIds: ['card1'], x: 1012, y: 1036 })
  const voice = node('aud1', 480, 168, {
    kind: 'audio', createdAt: 5, parentId: 'g', sourceIds: ['card1'], x: 1012, y: 1650, width: 480, height: 168,
  })
  const positions = computeArrangeLayout([card, tray, video, kf, voice])

  const yOf = (id) => positions.get(id).y
  assert.equal(yOf('kf1'), yOf('v1'), '关键帧与视频在托盘内同一行')
  assert.equal(yOf('kf1'), yOf('aud1'), '台词也在同一行（不再竖着堆成一列）')
  assert.ok(positions.get('kf1').x < positions.get('v1').x, '关键帧在视频左侧')
  assert.ok(positions.get('v1').x < positions.get('aud1').x, '台词在视频右侧')
  // 托盘框顶比成员顶边高一个「内边距 + 抓取带」——成员顶边与同行分镜卡同线。
  assert.equal(positions.get('g').y, yOf('v1') - 36, '托盘框顶让出内边距 12 + 抓取带 24')
  // 分镜卡也在同一行（组随行：托盘落在该镜那一行）。
  assert.equal(yOf('card1'), yOf('v1'), '分镜卡与托盘成员同一行')
  assert.ok(positions.get('card1').x < positions.get('g').x, '分镜卡在托盘左侧（行内第一格）')
})

test('CV-223 版本钉扎：被取代节点钉在取代者正下方，取代者所在行加高', () => {
  const v1 = videoNode('v1', { createdAt: 1, supersededBy: 'v2' })
  const v2 = videoNode('v2', { createdAt: 2 })
  const script = node('script', 260, 180, { kind: 'text', toolName: 'write_script', createdAt: 3 })
  const positions = computeArrangeLayout([v1, v2, script])

  const v1p = positions.get('v1')
  const v2p = positions.get('v2')
  assert.equal(v1p.x, v2p.x, '被取代节点与取代者对齐 X')
  assert.equal(v1p.y, v2p.y + 270 + 6, '钉在取代者正下方（间隙 6px）')
  assert.ok(positions.get('script').y >= v1p.y + 270, '取代者所在行已加高，下一行不压被取代节点')
})

test('小画布不退化：同泳道节点同列纵排', () => {
  const three = [
    node('a', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 1 }),
    node('b', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 2 }),
    node('c', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 3 }),
  ]
  const positions = computeArrangeLayout(three)
  assert.equal(new Set([...positions.values()].map((p) => p.x)).size, 1, '3 个同泳道节点必须落在同一列')
  assert.equal(new Set([...positions.values()].map((p) => p.y)).size, 3, '列内纵向堆叠')
})

test('CV-223 制作流程从左到右：创意 < 剧本 < 分镜卡 < 视频 < 成片', () => {
  const brief = node('brief', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 1 })
  const screenplay = node('sc', 260, 180, { kind: 'text', toolName: 'write_screenplay', createdAt: 2, sourceIds: ['brief'] })
  const card = cardNode('sb', 1, { createdAt: 3, sourceIds: ['sc'] })
  const video = videoNode('clip', { createdAt: 4, sourceIds: ['sb'] })
  const composed = videoNode('out', { createdAt: 5, toolName: 'compose', sourceIds: ['clip'] })
  const positions = computeArrangeLayout([brief, screenplay, card, video, composed])

  const xOf = (id) => positions.get(id).x
  assert.ok(xOf('brief') < xOf('sc'), '创意在剧本左侧')
  assert.ok(xOf('sc') < xOf('sb'), '剧本在分镜卡左侧')
  assert.ok(xOf('sb') < xOf('clip'), '分镜卡在分镜视频左侧')
  assert.ok(xOf('clip') < xOf('out'), '分镜视频在成片左侧')
})

test('CV-223 尾区：compose 恒在文案之后（最后一行）', () => {
  const scriptA = node('sa', 260, 180, { kind: 'text', toolName: 'write_script', createdAt: 1 })
  const scriptB = node('sb', 260, 180, { kind: 'text', toolName: 'write_script', createdAt: 2 })
  const composed = videoNode('out', { createdAt: 1, toolName: 'compose' })
  const positions = computeArrangeLayout([composed, scriptA, scriptB])

  assert.ok(positions.get('out').y > positions.get('sa').y, '成片在文案 A 下一行')
  assert.ok(positions.get('out').y > positions.get('sb').y, '成片在文案 B 下一行')
})

test('CV-185 computeFitView：装得下居中，装不下缩到可读下限并对齐左上角', () => {
  const viewport = { width: 1000, height: 600 }

  const small = { x: 0, y: 0, width: 400, height: 200 }
  const fit = computeFitView(small, viewport)
  assert.equal(fit.clamped, false)
  assert.equal(fit.scale, Math.min((1000 - 120) / 400, (600 - 120) / 200), '比例 = 两轴较小者')
  assert.equal(fit.x, 500 - 200 * fit.scale, '装得下 → 内容居中')
  assert.equal(fit.y, 300 - 100 * fit.scale)

  // CV-284：可读下限降到 0.1（自然像素的 1080p 卡本身就比视口大）——
  // 触发 clamped 的内容必须比 880/0.1=8800 宽、480/0.1=4800 高。
  const huge = { x: 0, y: 0, width: 80000, height: 40000 }
  const clamped = computeFitView(huge, viewport)
  assert.equal(clamped.clamped, true, '内容远大于视口 → 必须报 clamped')
  assert.equal(clamped.scale, FIT_MIN_SCALE, '被下限挡住时就停在下限')
  assert.equal(huge.x * clamped.scale + clamped.x, FIT_PADDING, '对齐内容左上角（从阅读起点看）')
  assert.equal(huge.y * clamped.scale + clamped.y, FIT_PADDING)

  const tiny = computeFitView({ x: 0, y: 0, width: 4, height: 2 }, viewport)
  assert.equal(tiny.scale, MAX_VIEW_SCALE, '再小也不放大超过缩放上限')

  const offset = { x: 3000, y: 2000, width: 80000, height: 40000 }
  const offsetFit = computeFitView(offset, viewport)
  assert.equal(offset.x * offsetFit.scale + offsetFit.x, FIT_PADDING, '下限态用内容自身坐标对齐')
})

test('CV-185 适配数学只有一份实现（原来写在 CanvasSurface 的 JSX 里）', () => {
  assert.match(VIEW_CODE, /export function computeFitView/, '唯一实现必须住在 canvas-view.ts')
  assert.match(VIEW_CODE, /export const FIT_MIN_SCALE/, '可读下限必须可被断言/复用')
  assert.match(SURFACE_CODE, /computeFitView\(/, 'CanvasSurface 必须用共享实现')
  assert.doesNotMatch(SURFACE_CODE, /\/ bounds\.width/,
    '画布侧不得再自带一份「按包围盒算比例」的数学（就是被收敛掉的那份）')
  assert.doesNotMatch(SURFACE_CODE, /const padding = 60/,
    '内边距也是共享常量（FIT_PADDING），不得在画布侧重写一个 60')
})

test('CV-223 排布接线：排布按镜位泳道（CV-223），被下限挡住必须出声', () => {
  assert.match(SURFACE_CODE, /viewportSize\(\): \{ width: number; height: number \} \| null/,
    'CanvasSurface 必须暴露视口尺寸 —— 适配视野需要')
  assert.match(SURFACE_CODE, /if \(result\.clamped\) onFitClampedRef\.current\?\.\(result\)/,
    '被下限挡住时必须回调出去（画布这层不认识 toast）')

  assert.match(STORE_CODE, /autoArrange: \(draft: ProjectStoreState, projectId: string, visibleIds\?: readonly string\[\], recordHistory\?: boolean,\s*\n?\s*options\?: \{ layoutOverVisible\?: boolean \}\) => void/,
    'store 动作签名：visibleIds 支持只排可见节点（隐藏废弃素材）；recordHistory 供**自动**整理不记撤销栈（CV-228）；options.layoutOverVisible 供 CV-244 隐藏态只对可见子集计算排布')
  assert.match(STORE_CODE, /computeArrangeLayout\(layoutInput\)/, '排布由 computeArrangeLayout 统一给出（CV-244：layoutInput 在隐藏态收敛为可见子集）')

  assert.match(FRAME_CODE, /actions\.autoArrange\(projectId, ids, true/,
    'StudioFrame 整理布局时传入可见节点集（隐藏废弃素材时只排可见节点）')
  assert.match(FRAME_CODE, /fittedProjectRef\.current === projectId[\s\S]{0,120}suppressFitHintRef\.current = true/,
    '打开项目时的自动适配不得弹提示（只有用户主动适配才提示）')
  assert.match(FRAME_CODE, /pushToast\(t\('toastContentReadable'\), 'info'\)/,
    '「内容多于视口」必须有一句人话 —— 否则「只看到一半」会被读成「节点丢了」')
})

// ===== CV-244：only 模式（隐藏废弃素材）不留槽位 =====
//
// BUG-004：关「废弃素材」后布局不回收空间。旧实现全量算坐标、只对可见节点
// 应用 —— retired 的槽位照常预留、superseded 照常撑行高，隐藏后满屏空洞。
// CV-244 让 only 模式直接**对可见子集计算排布**（不是只过滤结果）。

test('CV-244 only 模式：retired 夹在中间不留槽位，可见节点收紧到相邻', () => {
  const a = node('a', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 1 })
  const retired = node('r', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 2, retired: true })
  const b = node('b', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 3 })

  const full = computeArrangeLayout([a, retired, b])
  const only = computeArrangeLayout([a, retired, b], { only: new Set(['a', 'b']) })

  assert.ok(!only.has('r'), '被隐藏节点不进 positions')
  const gapFull = full.get('b').y - full.get('a').y
  const gapOnly = only.get('b').y - only.get('a').y
  assert.ok(gapOnly < gapFull, '隐藏 retired 后两个可见节点行距收紧（不再隔一整行）')
  // 收紧后的行距必须等于全量排布的「相邻行距」—— 中间没有多出的空槽位
  const adjacentGap = full.get('r').y - full.get('a').y
  assert.equal(gapOnly, adjacentGap, '收紧后行距 === 相邻行距（布局无洞）')
})

test('CV-244 only 模式：被取代节点隐藏后，取代者所在行不再加高', () => {
  const v1 = videoNode('v1', { createdAt: 1, supersededBy: 'v2' })
  const v2 = videoNode('v2', { createdAt: 2 })
  const script = node('script', 260, 180, { kind: 'text', toolName: 'write_script', createdAt: 3 })

  const full = computeArrangeLayout([v1, v2, script])
  const raisedGap = full.get('script').y - full.get('v2').y // 加高：给钉扎的 v1 留位
  const only = computeArrangeLayout([v1, v2, script], { only: new Set(['v2', 'script']) })

  assert.ok(!only.has('v1'), '被取代（隐藏）节点不进 positions')
  const onlyGap = only.get('script').y - only.get('v2').y
  assert.ok(onlyGap < raisedGap, '取代者所在行不再为隐藏的被取代节点加高')
})

test('CV-244 only 传全量集合与不传等价：钉扎语义不受影响（回归守卫）', () => {
  const v1 = videoNode('v1', { createdAt: 1, supersededBy: 'v2' })
  const v2 = videoNode('v2', { createdAt: 2 })
  const all = new Set(['v1', 'v2'])

  const full = computeArrangeLayout([v1, v2])
  const explicit = computeArrangeLayout([v1, v2], { only: all })

  assert.equal(explicit.get('v1').y, full.get('v1').y, '坐标与全量排布一致')
  assert.equal(explicit.get('v1').y, full.get('v2').y + 270 + 6, '钉扎仍在取代者正下方（间隙 6px）')
})

// ===== 整理画布排布三修（2026-11-23，坐标层，不动数据结构）=====
//
// 真实画布「生成一段苹果手机广告」改前基线：32 边 = 顺向 21 / 同列 6 / 反向 5。
// 反向 5 条里 4 条 = 拍摄定稿 → 分镜卡、1 条 = 文案 → BGM。三修后反向归零。
// 断言全部走 computeArrangeLayout 的真实坐标，不读源码文本（行为断言，不是「源码里有这行」）。

test('整理排布：拍摄定稿归剧本栏，恒在所有分镜卡左侧（消 4 条反向边）', () => {
  const brief = node('brief', 260, 180, { kind: 'text', toolName: 'user_brief', createdAt: 1 })
  const anchor = node('anchor', 260, 180, {
    kind: 'text', toolName: 'seedCanvasFromStoryboard', createdAt: 2, sourceIds: ['brief'],
  })
  const card1 = cardNode('card1', 1, { createdAt: 3, sourceIds: ['anchor'] })
  const card2 = cardNode('card2', 2, { createdAt: 4, sourceIds: ['anchor'] })
  const positions = computeArrangeLayout([brief, anchor, card1, card2])

  const xOf = (id) => positions.get(id).x
  assert.ok(xOf('anchor') < xOf('card1'), '定稿在镜 1 卡左侧 —— 不能再兜底到最右成片列')
  assert.ok(xOf('anchor') < xOf('card2'), '定稿在镜 2 卡左侧')
  assert.ok(xOf('brief') < xOf('anchor'), '定稿仍在剧本栏（创意右侧）')
})

test('整理排布：文案与 BGM 同列、成片另起一列（消同列竖穿 + 文案→BGM 反向）', () => {
  const script = node('script', 260, 180, { kind: 'text', toolName: 'write_script', createdAt: 1 })
  const bgm = node('bgm', 260, 100, { kind: 'audio', toolName: 'music_generation', createdAt: 2, sourceIds: ['script'] })
  const film = node('film', 260, 180, { kind: 'video', toolName: 'compose', createdAt: 3, sourceIds: ['script'] })
  const positions = computeArrangeLayout([script, bgm, film])

  const xOf = (id) => positions.get(id).x
  assert.equal(xOf('bgm'), xOf('script'), 'BGM 与文案同列（竖线），不是右→左反向')
  assert.ok(xOf('film') > xOf('script'), '成片在文案右侧独立列，不再是同列竖穿')
})

test('整理排布：无 toolName 的便签跟随血缘来源同列，不横穿全图', () => {
  const anchor = node('anchor', 260, 180, {
    kind: 'text', toolName: 'seedCanvasFromStoryboard', createdAt: 1,
  })
  const note = node('note', 260, 180, { kind: 'text', createdAt: 2, sourceIds: ['anchor'] })
  const film = node('film', 260, 180, { kind: 'video', toolName: 'compose', createdAt: 3, sourceIds: ['anchor'] })
  const positions = computeArrangeLayout([anchor, note, film])

  assert.equal(positions.get('note').x, positions.get('anchor').x, '便签跟随来源同列')
  assert.ok(positions.get('note').x < positions.get('film').x, '便签不落最右成片列')
})

test('整理排布：便签血缘成环不栈溢出（递归跟随带 visited）', () => {
  const a = node('a', 260, 180, { kind: 'text', createdAt: 1, sourceIds: ['b'] })
  const b = node('b', 260, 180, { kind: 'text', createdAt: 2, sourceIds: ['a'] })
  const positions = computeArrangeLayout([a, b])

  assert.ok(positions.has('a') && positions.has('b'), '成环血缘仍能落位，不无限递归')
})

test('2026-11-25 音频归镜：配音血缘指向分镜卡 ⇒ 与分镜卡同一行、并进镜位框', () => {
  const card = cardNode('card1', 1, { createdAt: 1 })
  const voice = node('aud', 480, 168, {
    kind: 'audio', toolName: 'tts_voiceover', createdAt: 2, sourceIds: ['card1'],
  })
  const bgm = node('bgm', 480, 168, {
    kind: 'audio', toolName: 'music_generation', createdAt: 3, sourceIds: [],
  })
  const positions = computeArrangeLayout([card, voice, bgm])

  assert.equal(positions.get('aud').y, positions.get('card1').y, '绑了镜的配音与分镜卡同一行')
  assert.ok(positions.get('aud').x > positions.get('card1').x, '配音排在分镜卡右侧（镜位泳道）')
  const lanes = computeShotLanes([card, voice, bgm])
  const lane = lanes.find(entry => entry.shot === 1)
  assert.ok(lane !== undefined, '镜 1 必须有镜位行')
  assert.ok(lane.nodeIds.includes('aud'), '镜位框必须包住这条配音（真机里它在独立一列，框里只有文本卡）')
})

test('2026-11-25 空泳道不留列距：只有分镜卡 + 台词时，中间不再空出一条空白带', () => {
  const card = cardNode('card1', 1, { createdAt: 1 })
  const voice = node('aud', 480, 168, {
    kind: 'audio', toolName: 'tts_voiceover', createdAt: 2, sourceIds: ['card1'],
  })
  const positions = computeArrangeLayout([card, voice])
  const gap = positions.get('aud').x - (positions.get('card1').x + 260)
  // 中间三条空泳道（场景 / 关键帧 / 末帧）此前各推进一个 ARRANGE_GAP_X，
  // 真机上表现为 240px 的空档；现在只剩相邻泳道的一个行距。
  assert.ok(gap <= 81, `空泳道不该占列距（实际 ${gap}px）`)
  assert.ok(gap >= 79, '相邻泳道仍保留一个 ARRANGE_GAP_X')
})

/* ============ 2026-11-25：自由画布的「片段」虚拟格（与历程视图对齐） ============ */

/** 把布局结果叠加到节点上（模拟渲染时的当前坐标）。 */
const placed = (nodes, positions) => nodes.map(node => ({ ...node, ...(positions.get(node.id) ?? {}) }))

test('段产物格：布局在分镜卡与台词之间预留整格，渲染侧落点不压台词', () => {
  const card = cardNode('card1', 1, { createdAt: 1, segmentRef: 'spec:s1' })
  const voice = node('aud', 480, 168, {
    kind: 'audio', toolName: 'tts_voiceover', createdAt: 2, sourceIds: ['card1'],
  })
  const nodes = [card, voice]
  const positions = computeArrangeLayout(nodes)
  const slots = computeShotSegmentSlots(placed(nodes, positions))
  assert.equal(slots.length, 1, '带 segmentRef 的分镜卡必须出一格')
  const slot = slots[0]
  assert.equal(slot.shot, 1)
  assert.equal(slot.ref, 'spec:s1')
  assert.equal(slot.cardId, 'card1', '点这一格 = 选中这张卡')
  assert.equal(slot.box.width, SEGMENT_CELL_WIDTH)
  assert.equal(slot.box.height, SEGMENT_CELL_HEIGHT)

  const cardPos = positions.get('card1')
  const voicePos = positions.get('aud')
  assert.ok(slot.box.x > cardPos.x + 260, '格子在分镜卡右侧')
  assert.ok(slot.box.x + slot.box.width <= voicePos.x, '整格（含行距）不压台词 —— 布局预留了它的位置')
  assert.equal(slot.box.y, cardPos.y, '与分镜卡同一行')
  assert.equal(voicePos.y, cardPos.y, '台词也在这一行')
})

test('段产物格：无 segmentRef 不出格；有媒体过滤时按清单裁格', () => {
  const plain = cardNode('card1', 1, { createdAt: 1 })
  const withSeg = cardNode('card2', 2, { createdAt: 2, segmentRef: 'spec:s2' })
  const nodes = [plain, withSeg]
  assert.deepEqual(computeShotSegmentSlots(nodes).map(slot => slot.shot), [2], '没段产物的镜不凭空造格')
  assert.equal(computeShotSegmentSlots(nodes, new Set()).length, 0, '清单为空 ⇒ 一格都不出')
  assert.equal(computeShotSegmentSlots(nodes, new Set(['spec:s2'])).length, 1)
})

test('段产物格：镜位框把这一格算进去（只有卡 + 段时不漏在框外）', () => {
  const card = cardNode('card1', 1, { createdAt: 1, segmentRef: 'spec:s1' })
  const nodes = [card]
  const positions = computeArrangeLayout(nodes)
  const slots = computeShotSegmentSlots(placed(nodes, positions))
  const lane = computeShotLanes(nodes).find(entry => entry.shot === 1)
  assert.ok(lane !== undefined, '只有分镜卡也要有镜位行（段产物格据此进框）')
  assert.ok(slots[0].box.x > positions.get('card1').x + 260, '格子落在卡右侧')
})
