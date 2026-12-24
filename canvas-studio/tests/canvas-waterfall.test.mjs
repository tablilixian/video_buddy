/**
 * REQ-036：历程瀑布流布局纯函数。
 *
 * 守卫分四层：
 *   - **归节**：2026-12-24 八节归属表逐分支（创意 / 素材 / 定妆 / 分镜托盘 /
 *     待归属 / 声音 / 成片 / 其他兜底），文本类与辅助卡默认隐藏、分镜卡恒为托盘头；
 *   - **血缘**：镜号沿血缘传播（与 CV-223 整理布局共享 deriveShotSemantics，
 *     这里只验瀑布流侧的消费，不重复语义本身）；
 *   - **排序**：节内 createdAt、order 覆盖、被取代节点紧跟取代者、compose 恒末尾；
 *   - **纯度与性质**：入参不被修改、全部盒子两两不重叠（12 镜高压）、import 面
 *     白名单（纯函数不许长出 IO / Host 依赖）。
 *
 * 运行：node --test tests/canvas-waterfall.test.mjs（需先 build，import 的是 lib 产物）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { computeWaterfallLayout, SECTION_HEAD_H, thumbWidthFromViewport } from '../lib/canvas-waterfall.js'
import { deriveShotSemantics, normalizeCanvasView } from '../lib/canvas-view.js'

const readSource = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** 只剥块注释与整行注释（与 canvas-arrange.test.mjs 同款，注释里别写"斜杠+星号"序列）。 */
const codeOnly = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

const WF_CODE = codeOnly(readSource('../src/canvas-waterfall.ts'))
const VIEW_CODE = codeOnly(readSource('../src/canvas-view.ts'))

/** 最小节点壳：布局只读 id/kind/title/toolName/origin/sourceIds/supersededBy/createdAt
 *  与瞬态 isLoading/error（REQ-040 A 状态统计）；x/y/w/h 不进算法，进纯度校验。 */
let seq = 0
const node = (id, extra = {}) => ({
  id, kind: 'image', title: id, x: seq * 37, y: seq * 53, width: 260, height: 180,
  zIndex: 0, createdAt: ++seq * 10, origin: 'agent', sourceIds: [], ...extra,
})
const cardNode = (id, shot, extra = {}) =>
  node(id, { kind: 'text', toolName: 'submit_storyboard_for_approval', title: `分镜 ${shot} · 机位`, ...extra })
const videoNode = (id, extra = {}) =>
  node(id, { kind: 'video', toolName: 'video_composite', ...extra })
const sectionOf = (layout, stage) => layout.sections.find(section => section.stage === stage)
const trayOf = (layout, shot) => layout.trays.find(tray => tray.shot === shot)

test('2026-12-24 归节：八节各就各位，节的纵向顺序固定', () => {
  const brief = node('brief', { kind: 'text', toolName: 'user_brief' })
  const text = node('text1', { kind: 'text' })
  const asset = node('asset1', { toolName: undefined, origin: 'manual' })
  const look = node('look1', { toolName: 'image_generate', operationType: 'look', mediaWidth: 768, mediaHeight: 1376 })
  const card = cardNode('card1', 1, { sourceIds: ['brief'] })
  const kf = node('kf1', { toolName: 'image_generate', sourceIds: ['card1'] })
  const video = videoNode('video1', { sourceIds: ['card1'] })
  const orphan = node('orphan1', { kind: 'video', toolName: 'attach_canvas_asset', videoRoute: { route: 'web-native', scope: 'shot', shotId: 'S9' } })
  const bgm = node('bgm', { kind: 'audio', toolName: 'music_generation' })
  const copy = node('copy', { kind: 'text', toolName: 'write_script' })
  const final = node('final', { kind: 'video', toolName: 'compose' })
  const sticky = node('note', { kind: 'sticky', toolName: 'write_note' })
  const layout = computeWaterfallLayout([brief, text, asset, look, card, kf, video, orphan, bgm, copy, final, sticky], { showText: true })

  assert.deepEqual(
    layout.sections.map(section => section.stage),
    ['creative', 'asset', 'look', 'shots', 'orphan', 'audio', 'film', 'other'],
    '空节塌缩，八节顺序固定',
  )
  assert.deepEqual(sectionOf(layout, 'creative').nodeIds, ['brief', 'text1', 'copy'], '纯文字策划 → 创意')
  assert.ok(sectionOf(layout, 'asset').nodeIds.includes('asset1'), '未绑镜图 → 素材 / 定妆按各自口径')
  assert.ok(sectionOf(layout, 'look').nodeIds.includes('look1'), '未绑镜设定图 → 定妆')
  assert.ok(sectionOf(layout, 'audio').nodeIds.includes('bgm'), 'music_generation → 声音')
  assert.ok(sectionOf(layout, 'film').nodeIds.includes('final'), 'compose → 成片')
  assert.ok(sectionOf(layout, 'other').nodeIds.includes('note'), '便签 → 其他')
})

test('REQ-036 分镜托盘：同镜聚合、镜号升序、卡为头、镜内产物有序', () => {
  const card1 = cardNode('card1', 1)
  const card2 = cardNode('card2', 2)
  const video2 = videoNode('video2', { sourceIds: ['card2'], createdAt: 1 })
  const kf2 = node('kf2', { toolName: 'image_generate', sourceIds: ['card2'], createdAt: 2 })
  const kf1 = node('kf1', { toolName: 'image_generate', sourceIds: ['card1'] })
  const voice2 = node('voice2', { kind: 'audio', toolName: 'tts_voiceover', sourceIds: ['card2'], createdAt: 3 })
  const frame2 = node('frame2', { toolName: 'extract_last_frame', sourceIds: ['video2'] })
  const layout = computeWaterfallLayout(
    [video2, kf2, card2, voice2, card1, kf1, frame2],
    { showAuxiliary: true },
  )

  assert.deepEqual(layout.trays.map(tray => tray.shot), [1, 2], '镜号升序')
  assert.equal(trayOf(layout, 1).cardId, 'card1', '镜 1 卡为头')
  assert.equal(trayOf(layout, 2).cardId, 'card2', '镜 2 卡为头')
  // 镜内产物按 role：关键帧 → 视频 → 末帧 → 配音（卡为第一格，参与同一次排序）。
  const tray2Ids = trayOf(layout, 2).nodeIds
  const idx = (id) => tray2Ids.indexOf(id)
  assert.equal(tray2Ids[0], 'card2', '卡是第一格（不再是头带）')
  assert.ok(idx('kf2') < idx('video2'), '关键帧在视频前')
  assert.ok(idx('video2') < idx('frame2'), '视频在末帧前')
  assert.ok(idx('frame2') < idx('voice2'), '末帧在配音前')
  // 位置次序与 nodeIds 一致（y 单调）。
  assert.ok(layout.boxes.get('kf2').y < layout.boxes.get('video2').y
    || (layout.boxes.get('kf2').y === layout.boxes.get('video2').y
      && layout.boxes.get('kf2').x < layout.boxes.get('video2').x), '网格次序可读')
  // REQ-036 一行一镜（2026-11-24）：卡与媒体同高（TRAY_HEAD_H 已退役），与同镜视频同 y。
  assert.equal(layout.boxes.get('card2').height, layout.boxes.get('kf2').height, '卡与媒体等高')
  assert.equal(layout.boxes.get('card2').height, Math.round(360 * 9 / 16), '卡高 = 媒体 16:9 格高')
  assert.equal(layout.boxes.get('card2').y, layout.boxes.get('video2').y, '卡与视频同排')
})

test('REQ-036 一行一镜：卡在网格首格、同排同 y 且 x 递增；行框宽统一到节宽、高 = PAD*2 + cellH', () => {
  // 2026-11-24 用户拍板：分镜节从「每镜一个扁头带 + 产物竖排」改成一行一镜的行式表格。
  const cellW = 380
  const card1 = cardNode('card1', 1)
  const kf1 = node('kf1', { toolName: 'image_generate', sourceIds: ['card1'], createdAt: 1 })
  const video1 = videoNode('video1', { sourceIds: ['card1'], createdAt: 2 })
  const voice1 = node('voice1', { kind: 'audio', toolName: 'tts_voiceover', sourceIds: ['card1'], createdAt: 3 })
  // 镜 2 只有卡 + 一条视频 —— 产物少的镜，行框宽度不许缩回内容宽（否则细长条重现）。
  const card2 = cardNode('card2', 2)
  const video2 = videoNode('video2', { sourceIds: ['card2'], createdAt: 4 })
  const layout = computeWaterfallLayout([card1, kf1, video1, voice1, card2, video2], { thumbWidth: cellW })
  const pos = (id) => layout.positions.get(id)

  assert.deepEqual([...trayOf(layout, 1).nodeIds], ['card1', 'kf1', 'video1', 'voice1'], '格序：卡 → 关键帧 → 视频 → 配音')
  assert.equal(pos('card1').y, pos('kf1').y, '卡与关键帧同一排')
  assert.equal(pos('card1').y, pos('video1').y, '卡与同镜视频同一 y（不再是头带 + 网格两段）')
  assert.ok(pos('card1').x < pos('kf1').x && pos('kf1').x < pos('video1').x, 'x 递增：卡 < 帧 < 视频')

  const cellH = Math.round(cellW * 9 / 16)
  const sectionWidth = 4 * cellW + 3 * 24 + 32
  const tray1 = trayOf(layout, 1)
  const tray2 = trayOf(layout, 2)
  assert.equal(tray1.box.width, sectionWidth, '4 格行 = 节宽（1624 @380 档）')
  assert.equal(tray2.box.width, sectionWidth, '2 格行也铺到节宽（不从内容缩）')
  assert.equal(tray1.box.height, 32 + cellH, '行高 = PAD*2 + cellH = 246')
  assert.equal(tray2.box.height, 32 + cellH, '单排行等高')
  assert.equal(layout.boxes.get('card1').height, cellH, '卡与媒体等高（TRAY_HEAD_H 退役）')

  // 配音是行内普通格：宽 = cellW（不再是托盘内宽），盒高仍给足固有 168 并居中。
  assert.equal(layout.boxes.get('voice1').width, cellW, '配音格宽 = cellW')
  assert.equal(layout.boxes.get('voice1').height, 168, '配音盒高 = 168（卡内部布局不动）')
  assert.ok(layout.boxes.get('voice1').y > layout.boxes.get('video1').y, '168 居中在 214 的媒体排里')

  // 第 5 件折到**同一行框内**的第二排，行框随之变高（一行=一镜不破）。
  const frame1 = node('frame1', { toolName: 'extract_last_frame', sourceIds: ['video1'] })
  const five = computeWaterfallLayout([card1, kf1, video1, voice1, frame1], { showAuxiliary: true, thumbWidth: cellW })
  const folded = trayOf(five, 1)
  assert.equal(folded.nodeIds.length, 5, '5 件仍属同一个托盘的成员')
  assert.equal(five.positions.get('frame1').y, five.positions.get('card1').y, '第 4 件仍在第一排')
  assert.ok(five.positions.get('voice1').y > five.positions.get('card1').y, '第 5 件落到第二排')
  assert.ok(five.boxes.get('voice1').y + 168 <= folded.box.y + folded.box.height, '第二排仍在行框内')
  assert.ok(folded.box.height > tray1.box.height, '折行后行框变高（不强制等高）')
})

test('REQ-036 血缘消费：视频←卡、末帧←视频、绑镜图是关键帧（共享语义的一份实现）', () => {
  const card1 = cardNode('card1', 1)
  const video1 = videoNode('video1', { sourceIds: ['card1'] })
  const frame1 = node('frame1', { toolName: 'extract_last_frame', sourceIds: ['video1'] })
  const kf1 = node('kf1', { toolName: 'image_generate', sourceIds: ['card1'] })
  const nodes = [card1, video1, frame1, kf1]
  const semantics = deriveShotSemantics(nodes)
  assert.equal(semantics.shotNo.get('video1'), 1, '视频继承卡镜号')
  assert.equal(semantics.shotNo.get('frame1'), 1, '末帧继承视频镜号')
  assert.ok(semantics.keyframes.has('kf1'), '绑镜图判为关键帧')

  const layout = computeWaterfallLayout(nodes, { showAuxiliary: true })
  const tray = trayOf(layout, 1)
  assert.deepEqual([...tray.nodeIds], ['card1', 'kf1', 'video1', 'frame1'], '四类成员同托盘，次序 卡→帧→视频→末帧')
})

test('REQ-036 默认隐藏：文本类与辅助卡不进布局，开关各自放开；分镜卡永不受文本开关影响', () => {
  const brief = node('brief', { kind: 'text', toolName: 'user_brief' })
  const card = cardNode('card1', 1)
  const kf = node('kf1', { toolName: 'image_generate', sourceIds: ['card1'] })
  const frame = node('frame1', { toolName: 'extract_last_frame', sourceIds: ['kf1'] })
  const sticky = node('note', { kind: 'sticky' })
  const prompt = node('prompt1', { kind: 'prompt' })

  const off = computeWaterfallLayout([brief, card, kf, frame, sticky, prompt])
  assert.ok(sectionOf(off, 'shots').nodeIds.includes('card1'), '分镜卡不受文本开关影响（归属锚点）')
  const offIds = off.sections.flatMap(section => section.nodeIds)
  assert.ok(!offIds.includes('brief') && !offIds.includes('note') && !offIds.includes('prompt1'), '文本类默认隐藏')
  assert.ok(!offIds.includes('frame1'), '辅助卡默认隐藏')

  const on = computeWaterfallLayout([brief, card, kf, frame, sticky, prompt], { showText: true, showAuxiliary: true })
  const onIds = on.sections.flatMap(section => section.nodeIds)
  assert.ok(onIds.includes('brief') && onIds.includes('note') && onIds.includes('prompt1') && onIds.includes('frame1'), '开关放开后全部进布局')
})

test('2026-12-24 兜底：未知节点进「其他」节，绝不丢节点；手动上传素材进素材节', () => {
  const uploadV = node('upv', { kind: 'video', toolName: undefined, origin: 'manual' })
  const uploadA = node('upa', { kind: 'audio', origin: 'manual' })
  const prompt = node('prompt1', { kind: 'prompt', toolName: 'prompt' })
  const weird = node('weird', { kind: 'text', toolName: 'totally_unknown_tool' })
  const layout = computeWaterfallLayout([uploadV, uploadA, prompt, weird], { showText: true })

  assert.ok(sectionOf(layout, 'asset').nodeIds.includes('upv'), '手动上传视频 → 素材')
  assert.ok(sectionOf(layout, 'asset').nodeIds.includes('upa'), '手动上传音频 → 素材')
  assert.ok(sectionOf(layout, 'other').nodeIds.includes('prompt1'), '提示卡 → 其他兜底')
  assert.ok(sectionOf(layout, 'other').nodeIds.includes('weird'), '未知工具 → 其他兜底')
  const all = layout.sections.flatMap(section => section.nodeIds)
  assert.equal(all.length, 4, '一个不少')
})

test('REQ-036 排序：节内按 createdAt；order 覆盖；被取代节点紧跟取代者；compose 恒末尾', () => {
  const oldLook = node('lookOld', { toolName: 'image_generate', operationType: 'look', createdAt: 1, supersededBy: 'lookNew' })
  const newLook = node('lookNew', { toolName: 'image_generate', operationType: 'look', createdAt: 5 })
  const other = node('other1', { toolName: 'image_generate', operationType: 'look', createdAt: 3 })
  const creative = computeWaterfallLayout([oldLook, newLook, other])
  const ids = sectionOf(creative, 'look').nodeIds
  assert.ok(Math.abs(ids.indexOf('lookOld') - ids.indexOf('lookNew')) === 1, '被取代版本紧跟取代者')
  assert.ok(ids.indexOf('other1') < ids.indexOf('lookNew'), '取代者按自身 createdAt 排（other1 更早）')

  const ordered = computeWaterfallLayout([oldLook, newLook, other], { order: ['other1', 'lookNew'] })
  const orderedIds = sectionOf(ordered, 'look').nodeIds
  assert.ok(orderedIds.indexOf('other1') < orderedIds.indexOf('lookNew'), 'order 覆盖生效')
  assert.ok(orderedIds.indexOf('lookOld') === orderedIds.indexOf('lookNew') + 1, 'order 下仍紧跟取代者')
  assert.ok(orderedIds.indexOf('lookOld') > orderedIds.indexOf('other1'), '未列入 order 的按 createdAt 追后')

  const subtitle = node('subtitle', { kind: 'video', toolName: 'subtitle_burn', createdAt: 100 })
  const final = node('final', { kind: 'video', toolName: 'compose', createdAt: 2 })
  const film = computeWaterfallLayout([final, subtitle])
  const filmIds = sectionOf(film, 'film').nodeIds
  assert.equal(filmIds[filmIds.length - 1], 'final', 'compose 恒排成片节末尾（终点语义）')
})

test('2026-12-24 素材：上传 / 下载 / Agent 导入（含附加音频）统一进素材节', () => {
  const manualImg = node('manualImg', { kind: 'image', origin: 'manual' })
  const downloadImg = node('downloadImg', { kind: 'image', toolName: 'download_image' })
  const importedImg = node('importedImg', { kind: 'image', toolName: 'attach_canvas_asset' })
  const uploadVideo = node('uploadVideo', { kind: 'video', toolName: 'upload_video', origin: 'manual' })
  const downloadVideo = node('downloadVideo', { kind: 'video', toolName: 'download_video' })
  const manualAudio = node('manualAudio', { kind: 'audio', origin: 'manual' })
  const attachedAudio = node('attachedAudio', { kind: 'audio', toolName: 'attach_canvas_asset' })
  const legacyRef = node('legacyRef', { kind: 'video', toolName: 'attach_canvas_asset', title: '官网首页 banner.mp4' })
  const testVideo = node('testVideo', { kind: 'video', toolName: 'attach_canvas_asset', title: '测试视频节点修改' })
  const layout = computeWaterfallLayout([
    manualImg, downloadImg, importedImg, uploadVideo, downloadVideo, manualAudio, attachedAudio, legacyRef, testVideo,
  ])

  assert.deepEqual(layout.sections.map(section => section.stage), ['asset'], '以上全部归素材，不混入创意/声音/成片')
  const assetIds = sectionOf(layout, 'asset').nodeIds
  for (const id of ['manualImg', 'downloadImg', 'importedImg', 'uploadVideo', 'downloadVideo',
    'manualAudio', 'attachedAudio', 'legacyRef', 'testVideo']) {
    assert.ok(assetIds.includes(id), `${id} 必须进素材节`)
  }
})

test('2026-12-24 定妆：未绑镜设定图进定妆（含四视图单节点），绑镜关键帧仍归分镜；固定格高', () => {
  const look = node('look', { toolName: 'image_generate', operationType: 'look', mediaWidth: 768, mediaHeight: 1376 })
  const scene = node('scene', { toolName: 'image_generate', operationType: 'scene-concept', mediaWidth: 1920, mediaHeight: 1080 })
  const sheet = node('sheet', { toolName: 'character_sheet', operationType: 'character-sheet', mediaWidth: 1536, mediaHeight: 1024 })
  const card = cardNode('card1', 1)
  // 绑了分镜卡的关键帧即使 operationType='look' 也归分镜（分镜优先硬边界）。
  const kfLook = node('kfLook', { toolName: 'image_generate', operationType: 'look', sourceIds: ['card1'] })
  const layout = computeWaterfallLayout([look, scene, sheet, card, kfLook], { thumbWidth: 360 })

  assert.deepEqual(layout.sections.map(section => section.stage), ['look', 'shots'])
  assert.deepEqual([...sectionOf(layout, 'look').nodeIds].sort(), ['look', 'scene', 'sheet'],
    '四视图整张只算 1 个节点；绑镜的 look 关键帧不得进定妆')
  assert.deepEqual(trayOf(layout, 1).nodeIds, ['card1', 'kfLook'], 'look 关键帧仍留在镜 1 托盘')
  const expectedH = Math.round(360 * 2 / 3)
  for (const id of ['look', 'scene', 'sheet']) {
    assert.equal(layout.boxes.get(id).height, expectedH, `${id} 定妆卡固定高度，不被竖图/真实分辨率拉长`)
  }
  // 定妆可整节收起：节点无盒/无坐标，节头与统计仍在。
  const folded = computeWaterfallLayout([look, scene, sheet], { thumbWidth: 360, collapsedStages: new Set(['look']) })
  const lookSection = sectionOf(folded, 'look')
  assert.equal(lookSection.collapsed, true)
  assert.equal(lookSection.box.height, SECTION_HEAD_H, '折叠态只占节头高度')
  assert.equal(lookSection.stats.total, 3, '折叠不丢统计')
  assert.equal(folded.boxes.size, 0, '折叠节不产出节点盒')
  // 媒体 contain 是定妆卡不被裁切的 CSS 前提（四视图完整显示）。
  const styles = readSource('../src/client/styles.ts')
  const mediaRule = styles.match(/\.csNodeMedia\s*\{([^}]*)\}/)
  assert.ok(mediaRule && /object-fit:\s*contain/.test(mediaRule[1]), '定妆媒体必须 object-fit: contain')
})

test('2026-12-24 待归属 / 声音：显式逐镜标记缺锚点才进待归属；未绑 TTS 留声音', () => {
  const card = cardNode('card1', 1)
  const boundTts = node('boundTts', { kind: 'audio', toolName: 'tts_voiceover', sourceIds: ['card1'] })
  const routeBound = node('routeBound', {
    kind: 'video', toolName: 'attach_canvas_asset', sourceIds: ['card1'],
    videoRoute: { route: 'web-native', scope: 'shot', shotId: 'S1-Sh1' },
  })
  const routeOrphan = node('routeOrphan', {
    kind: 'video', toolName: 'attach_canvas_asset', title: 'S9-Sh1 成片',
    videoRoute: { route: 'web-native', scope: 'shot', shotId: 'S9-Sh1' },
  })
  const promptOrphan = node('promptOrphan', {
    kind: 'video', toolName: 'video_generate',
    generationPrompt: JSON.stringify({ shotNodeIds: ['card-missing'] }),
  })
  const frameOrphan = node('frameOrphan', {
    kind: 'image', toolName: 'extract_last_frame', sourceIds: ['video-not-shot'],
  })
  const music = node('music', { kind: 'audio', toolName: 'music_generation' })
  const ttsUnbound = node('ttsUnbound', { kind: 'audio', toolName: 'tts_voiceover' })
  const cutAudio = node('cutAudio', { kind: 'audio', toolName: 'cut_audio' })
  const attachedAudio = node('attachedAudio', { kind: 'audio', toolName: 'attach_canvas_asset' })
  const layout = computeWaterfallLayout(
    [card, boundTts, routeBound, routeOrphan, promptOrphan, frameOrphan, music, ttsUnbound, cutAudio, attachedAudio],
    { showAuxiliary: true },
  )

  assert.deepEqual(layout.sections.map(section => section.stage), ['asset', 'shots', 'orphan', 'audio'])
  assert.deepEqual(trayOf(layout, 1).nodeIds, ['card1', 'routeBound', 'boundTts'], '绑镜配音/代码镜片段仍在分镜')
  assert.deepEqual([...sectionOf(layout, 'orphan').nodeIds].sort(), ['frameOrphan', 'promptOrphan', 'routeOrphan'])
  assert.ok(!sectionOf(layout, 'orphan').nodeIds.includes('ttsUnbound'), '无逐镜标记的未绑 TTS 不判待归属')
  assert.deepEqual([...sectionOf(layout, 'audio').nodeIds].sort(), ['cutAudio', 'music', 'ttsUnbound'])
  assert.ok(sectionOf(layout, 'asset').nodeIds.includes('attachedAudio'), '附加音频是外部素材，进素材不进声音')
})

test('2026-12-24 成片：只收交付物；历史无路由导入视频靠「· 成片」标题兜底', () => {
  const compose = node('compose', { kind: 'video', toolName: 'compose' })
  const subtitle = node('subtitle', { kind: 'video', toolName: 'subtitle_burn' })
  const routedFilm = node('routedFilm', {
    kind: 'video', toolName: 'attach_canvas_asset',
    videoRoute: { route: 'web-native', scope: 'film' },
  })
  const legacyFilm = node('legacyFilm', { kind: 'video', toolName: 'attach_canvas_asset', title: '项目 · 成片' })
  const reference = node('reference', { kind: 'video', toolName: 'attach_canvas_asset', title: '官网能力视频 01 短剧' })
  const testVideo = node('testVideo', { kind: 'video', toolName: 'attach_canvas_asset', title: '测试视频节点修改' })
  const shotTitleOrphan = node('shotTitleOrphan', {
    kind: 'video', toolName: 'attach_canvas_asset', title: '漏传血缘 · 成片',
    videoRoute: { route: 'web-native', scope: 'shot', shotId: 'S9-Sh1' },
  })
  const layout = computeWaterfallLayout([compose, subtitle, routedFilm, legacyFilm, reference, testVideo, shotTitleOrphan])

  assert.deepEqual([...sectionOf(layout, 'film').nodeIds].sort(), ['compose', 'legacyFilm', 'routedFilm', 'subtitle'])
  assert.deepEqual([...sectionOf(layout, 'asset').nodeIds].sort(), ['reference', 'testVideo'])
  assert.deepEqual(sectionOf(layout, 'orphan').nodeIds, ['shotTitleOrphan'], '有 shot scope 的标题带「成片」也不得冒充成片')
  // 成片版本栈沿用现有折叠机制（主版本留在格内，历史折叠进 stacks）。
  const oldFilm = node('oldFilm', { kind: 'video', toolName: 'compose', supersededBy: 'newFilm' })
  const newFilm = node('newFilm', { kind: 'video', toolName: 'compose' })
  const folded = computeWaterfallLayout([oldFilm, newFilm], { foldSuperseded: true })
  assert.deepEqual(sectionOf(folded, 'film').nodeIds, ['newFilm'])
  assert.equal(folded.stacks.get('newFilm').count, 1)
})

test('2026-12-24 折叠：创意/其他默认折叠只留节头，分镜不受折叠影响', () => {
  const brief = node('brief', { kind: 'text', toolName: 'user_brief' })
  const note = node('note', { kind: 'sticky', toolName: 'write_note' })
  const card = cardNode('card1', 1)
  const layout = computeWaterfallLayout([brief, note, card], {
    showText: true,
    collapsedStages: new Set(['creative', 'other', 'shots']),
  })

  assert.deepEqual(layout.sections.map(section => section.stage), ['creative', 'shots', 'other'])
  assert.equal(sectionOf(layout, 'creative').collapsed, true)
  assert.equal(sectionOf(layout, 'other').collapsed, true)
  assert.equal(sectionOf(layout, 'creative').box.height, SECTION_HEAD_H)
  assert.equal(sectionOf(layout, 'other').box.height, SECTION_HEAD_H)
  assert.ok(!layout.boxes.has('brief') && !layout.boxes.has('note'), '折叠节节点不参与渲染')
  assert.equal(sectionOf(layout, 'creative').stats.total, 1, '折叠节仍统计节点')
  assert.equal(sectionOf(layout, 'shots').collapsed, false, '分镜节忽略折叠参数（硬边界）')
  assert.ok(layout.boxes.has('card1'), '分镜卡仍有盒')
})

test('2026-12-24 分镜不变量：外围八节增删不改变分镜托盘几何与列分配', () => {
  const shots = [
    ...shotsOf(6, shot => (shot === 2 ? 2 : 1)),
  ]
  const card1 = shots.find(item => item.id === 'card1')
  const card1WithSeg = { ...card1, segmentRef: 'spec:s1' }
  const shotNodes = [card1WithSeg, ...shots.filter(item => item.id !== 'card1')]
  const options = { thumbWidth: 380, segmentRefsWithMedia: new Set(['spec:s1']) }
  const base = computeWaterfallLayout(shotNodes, options)
  const extras = [
    node('brief', { kind: 'text', toolName: 'user_brief' }),
    node('asset', { kind: 'image', toolName: 'download_image' }),
    node('look', { kind: 'image', toolName: 'image_generate', operationType: 'look' }),
    node('audio', { kind: 'audio', toolName: 'music_generation' }),
    node('film', { kind: 'video', toolName: 'compose' }),
    node('orphan', { kind: 'video', toolName: 'attach_canvas_asset', videoRoute: { route: 'web-native', scope: 'shot' } }),
    node('note', { kind: 'sticky', toolName: 'write_note' }),
  ]
  const withExtras = computeWaterfallLayout([...shotNodes, ...extras], { ...options, showText: true })
  const shotsY = (layout) => sectionOf(layout, 'shots').box.y
  const relative = (layout) => layout.trays.map(tray => ({
    shot: tray.shot,
    cardId: tray.cardId,
    nodeIds: tray.nodeIds,
    x: tray.box.x,
    y: tray.box.y - shotsY(layout),
    width: tray.box.width,
    height: tray.box.height,
  }))

  assert.deepEqual(relative(withExtras), relative(base), '分镜托盘 nodeIds / 相对坐标 / 宽高 / 列分配必须逐字一致')
  assert.equal(columnsOf(base).length, 2, '6 镜两列不变')
  assert.equal(columnsOf(withExtras).length, 2)
  const segmentRelative = (layout) => layout.segmentCells.map(cell => ({
    id: cell.id, shot: cell.shot, ref: cell.ref,
    x: cell.box.x, y: cell.box.y - shotsY(layout), width: cell.box.width, height: cell.box.height,
  }))
  assert.deepEqual(segmentRelative(withExtras), segmentRelative(base), '段产物格几何也不受外围节影响')
})

test('REQ-036 hiddenIds：显式排除优先于一切', () => {
  const card = cardNode('card1', 1)
  const kf = node('kf1', { toolName: 'image_generate', sourceIds: ['card1'] })
  const layout = computeWaterfallLayout([card, kf], { hiddenIds: new Set(['kf1']) })
  assert.ok(!layout.sections.flatMap(s => s.nodeIds).includes('kf1'), '被排除节点不进布局')
  assert.ok(!layout.positions.has('kf1'), '无坐标')
  assert.ok(trayOf(layout, 1).nodeIds.length === 1, '托盘只剩卡头')
})

test('CV-508 媒体格高按**档位比例**派生（16:9 → 9/16，1:1 → 1，9:16 → 16/9）', () => {
  // 素材已按三档归一，格高跟着档位走 ⇒ 与画布上的档位框同一套比例，
  // 同一档的格高恒定（旧口径按真实比例派生 ⇒ 列高忽高忽低）。
  const portrait = node('p1', { toolName: 'image_generate', mediaWidth: 768, mediaHeight: 1376 })
  const extreme = node('p2', { toolName: 'image_generate', mediaWidth: 300, mediaHeight: 1200 })
  const landscape = node('l1', { toolName: 'image_generate', mediaWidth: 1920, mediaHeight: 1080 })
  const square = node('s1', { toolName: 'image_generate', mediaWidth: 1024, mediaHeight: 1024 })
  const unknown = node('u1', { toolName: 'image_generate' })
  const layout = computeWaterfallLayout([portrait, extreme, landscape, square, unknown])
  const box = (id) => layout.boxes.get(id)
  assert.equal(box('p1').width, 360, '格宽不变（竖版只变高）')
  assert.equal(box('p1').height, 640, '竖档 → 360×640（16:9 镜像）')
  assert.equal(box('p2').height, 640, '1:4 极端长图归竖档，同高，不撑爆行')
  assert.equal(box('l1').height, Math.round(360 * 9 / 16), '横档维持 16:9')
  assert.equal(box('s1').height, 360, '方形档 → 360×360（与画布上的方形档同比例）')
  assert.equal(box('u1').height, Math.round(360 * 9 / 16), '分辨率未知（未加载/老数据）维持 16:9 缺省')
  // 竖卡确实更高 —— 行高取 max，同行横卡落位不重叠由「高压」性质测试兜底。
  assert.ok(box('p1').height > box('l1').height, '竖版格高于横版格')
})

test('REQ-036 音频格高：瀑布流盒高给足音频卡固有高度 168，不再被裁下半截', () => {
  // 2026-10-27 修正：AUDIO_H 曾手写 96 < 卡固有 168（chrome 48 + 波形/控制/歌词），
  // overflow:hidden 把卡下半截裁掉。盒高必须等于 contracts 的 AUDIO_NODE_HEIGHT。
  const bgm = node('bgm', { kind: 'audio', toolName: 'music_generation' })
  const voice = node('voice', { kind: 'audio', toolName: 'tts_voiceover', sourceIds: ['card1'] })
  const card = cardNode('card1', 1)
  const layout = computeWaterfallLayout([bgm, card, voice])
  assert.equal(layout.boxes.get('bgm').height, 168, '音频节网格格高 = 168')
  // REQ-036 一行一镜（2026-11-24）：配音是行内普通格，格宽 = cellW（不再铺满内宽），
  // 盒高仍给足固有 168 —— 落在媒体排（203）里纵向居中，卡内部布局不动。
  assert.equal(layout.boxes.get('voice').width, 360, '托盘内配音格宽 = cellW')
  assert.equal(layout.boxes.get('voice').height, 168, '托盘内配音盒高 = 168（居中在媒体排里）')
  const tray = trayOf(layout, 1)
  assert.ok(layout.boxes.get('voice').y > layout.boxes.get('card1').y, '居中：比同排媒体格低一点')
  assert.ok(layout.boxes.get('voice').y + 168 < tray.box.y + tray.box.height, '配音仍在行框内')
})

test('REQ-036 纯度：入参不被修改；空输入返回空布局', () => {
  const card = cardNode('card1', 1)
  const kf = node('kf1', { toolName: 'image_generate', sourceIds: ['card1'] })
  const nodes = [card, kf]
  const before = JSON.stringify(nodes)
  computeWaterfallLayout(nodes, { order: ['kf1'] })
  assert.equal(JSON.stringify(nodes), before, '输入零改动')

  const empty = computeWaterfallLayout([])
  assert.deepEqual(empty.sections, [], '空输入 → 空节')
  assert.equal(empty.positions.size, 0, '空输入 → 无坐标')
})

test('REQ-036 性质：12 镜高压数据下全部盒子两两不重叠', () => {
  const nodes = []
  nodes.push(node('brief', { kind: 'text', toolName: 'user_brief' }))
  nodes.push(node('bgm', { kind: 'audio', toolName: 'music_generation' }))
  nodes.push(node('final', { kind: 'video', toolName: 'compose' }))
  for (let shot = 1; shot <= 12; shot += 1) {
    const card = cardNode(`card${shot}`, shot)
    nodes.push(card)
    const kfs = shot % 3 === 2 ? 2 : 1
    for (let k = 0; k < kfs; k += 1) {
      nodes.push(node(`kf${shot}_${k}`, { toolName: 'image_generate', sourceIds: [`card${shot}`] }))
    }
    nodes.push(videoNode(`video${shot}`, { sourceIds: [`card${shot}`] }))
    nodes.push(node(`frame${shot}`, { toolName: 'extract_last_frame', sourceIds: [`video${shot}`] }))
    if (shot % 2 === 1) nodes.push(node(`voice${shot}`, { kind: 'audio', toolName: 'tts_voiceover', sourceIds: [`card${shot}`] }))
  }
  const layout = computeWaterfallLayout(nodes, { showAuxiliary: true })
  const boxes = [...layout.boxes.values()]
  assert.equal(boxes.length, nodes.length - 1, 'brief 被文本开关隐藏，其余全部有盒')
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]
      const b = boxes[j]
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width
        && a.y < b.y + b.height && b.y < a.y + a.height
      assert.ok(!overlap, `盒 ${i} 与盒 ${j} 重叠: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`)
    }
  }
  assert.equal(layout.trays.length, 12, '12 个托盘')
  // 托盘框之间也不重叠（托盘框 = 成员盒的并集 + 头部，这里直接验成员并集落在各自框内）。
  for (const tray of layout.trays) {
    for (const id of tray.nodeIds) {
      const box = layout.boxes.get(id)
      assert.ok(box.x >= tray.box.x && box.x + box.width <= tray.box.x + tray.box.width
        && box.y >= tray.box.y && box.y + box.height <= tray.box.y + tray.box.height, `镜 ${tray.shot} 成员 ${id} 超出托盘框`)
    }
  }
})

test('REQ-036 静态守卫：瀑布流纯函数 import 面白名单 + 镜号语义单一实现', () => {
  const imports = [...new Set([...WF_CODE.matchAll(/from '([^']+)'/g)].map(match => match[1]))]
  // CV-475（2026-11-28）：追代链解析收口到 canvas-supersede-chain.ts（根级纯模块，无 IO），
  // 加入白名单——纯度约束不变（仍不许 IO / Host 依赖）。
  // CV-508：格高按档位派生 ⇒ 增列 canvas-aspect（根级纯模块，仍无 IO / Host 依赖）。
  assert.deepEqual(imports, ['./canvas-aspect.js', './contracts/canvas.js', './canvas-view.js', './shot-versions.js', './canvas-supersede-chain.js', './node-params.js'],
    'canvas-waterfall 只许依赖 canvas-aspect / contracts / canvas-view / shot-versions / canvas-supersede-chain / node-params（纯函数不许长出 IO / Host 依赖）')
  assert.ok(WF_CODE.includes('export function computeWaterfallLayout'), '唯一入口')
  assert.ok(VIEW_CODE.includes('deriveShotSemantics(nodes)'), '整理布局已切换到共享镜号语义（抽取干净，无第二份实现）')
})

test('REQ-040 B 版本堆栈折叠：被取代链不进布局、折叠进链尾 stacks（新→旧）；retired 隐藏；链尾不在场保持可见', () => {
  // 链：v1 ← v2 ← v3（v3 = 链尾，当前生效版本）。fold 开：v1/v2 无格位，v3 名下 2 历史。
  const v1 = node('v1', { kind: 'video', toolName: 'video_generate', shotVersion: 1, supersededBy: 'v2', createdAt: 10 })
  const v2 = node('v2', { kind: 'video', toolName: 'video_generate', shotVersion: 2, supersededBy: 'v3', createdAt: 20 })
  const v3 = node('v3', { kind: 'video', toolName: 'video_generate', shotVersion: 3, createdAt: 30 })
  const folded = computeWaterfallLayout([v1, v2, v3], { foldSuperseded: true })
  assert.equal(folded.boxes.size, 1, '折叠后只有链尾有格位')
  assert.ok(folded.boxes.has('v3'))
  assert.equal(folded.boxes.has('v1'), false)
  assert.equal(folded.boxes.has('v2'), false)
  const stack = folded.stacks.get('v3')
  assert.ok(stack, '链尾名下有堆栈')
  assert.equal(stack.count, 2, '两个历史版本')
  assert.deepEqual([...stack.supersededIds], ['v2', 'v1'], '历史成员新→旧')
  // stats 只数当前生效版本（推进读数不被历史稀释）。
  assert.deepEqual(folded.stats, { total: 1, done: 1, running: 0, failed: 0 })
  // fold 关：旧行为——三个都进布局（被取代者紧跟取代者），无 stacks。
  const flat = computeWaterfallLayout([v1, v2, v3], { foldSuperseded: false })
  assert.equal(flat.boxes.size, 3, '关闭折叠 = 平铺钉扎旧行为')
  assert.equal(flat.stacks.size, 0)
  // retired（手动作废、无替代者）折叠模式下隐藏。
  const retiredNode = node('dead', { retired: true })
  const withRetired = computeWaterfallLayout([v3, retiredNode], { foldSuperseded: true })
  assert.equal(withRetired.boxes.has('dead'), false, 'retired 无格位')
  assert.equal(withRetired.stacks.size, 0, 'retired 不入堆栈（无「当前生效版本」卡可挂）')
  // 链尾不在场（取代者被删）：保持可见，兜底不丢节点。
  const orphan = node('orphan', { kind: 'video', toolName: 'video_generate', supersededBy: 'gone' })
  const fallback = computeWaterfallLayout([orphan], { foldSuperseded: true })
  assert.equal(fallback.boxes.has('orphan'), true, '链尾解析不出 → 不折叠、保持可见')
  // 纯度：入参不被修改（supersededBy/shotVersion 原样）。
  assert.equal(v1.supersededBy, 'v2')
  assert.equal(v3.shotVersion, 3)
})

test('REQ-040 A normalizeCanvasView：waterfall 缺省 = 开（D1 默认主视图），显式 false 保真落盘', () => {
  const on = normalizeCanvasView({ x: 1, y: 2, scale: 1, layersOpen: false, minimapVisible: false, waterfall: true, waterfallShowText: true, waterfallOrder: ['b', 'a'] })
  assert.equal(on.waterfall, true)
  assert.equal(on.waterfallShowText, true)
  assert.deepEqual(on.waterfallOrder, ['b', 'a'])

  const missing = normalizeCanvasView({})
  assert.equal(missing.waterfall, true, '缺省 = 开（历程视图为默认主视图，老文档零迁移进历程）')
  assert.equal(missing.waterfallShowText, undefined)
  assert.equal(missing.waterfallOrder, undefined)

  const invalid = normalizeCanvasView({ waterfall: 'yes', waterfallShowText: 1, waterfallOrder: ['b', 3] })
  assert.equal(invalid.waterfall, true, '非布尔丢弃 → 回落缺省（开）')
  assert.equal(invalid.waterfallShowText, undefined, '非布尔丢弃')
  assert.equal(invalid.waterfallOrder, undefined, '混入非字符串整体丢弃')

  const falseIsOff = normalizeCanvasView({ waterfall: false })
  assert.equal(falseIsOff.waterfall, false, '显式 false 保真落盘（「切到自由画布」的选择必须可记忆）')
})

test('REQ-040 A 状态统计：全局/节/托盘三层数据 + 活动行摘要（判据 = isLoading / error 瞬态字段）', () => {
  const card = cardNode('card1', 1)
  const kfDone = node('kfDone', { toolName: 'image_generate', sourceIds: ['card1'] })
  const kfRunning = node('kfRunning', { toolName: 'image_generate', sourceIds: ['card1'], isLoading: true })
  const videoFail = videoNode('videoFail', { sourceIds: ['card1'], error: 'CS-GEN-500' })
  const bgm = node('bgm', { kind: 'audio', toolName: 'music_generation', isLoading: true })
  const layout = computeWaterfallLayout([card, kfDone, kfRunning, videoFail, bgm])

  // 全局：total 5 = done 2（card/kfDone）+ running 2（kfRunning/bgm）+ failed 1。
  assert.deepEqual(layout.stats, { total: 5, done: 2, running: 2, failed: 1 }, '全局统计三态口径')
  assert.deepEqual([...layout.runningIds].sort(), ['bgm', 'kfRunning'], 'runningIds = 全部 isLoading 节点')
  assert.ok(layout.activity.includes('kfRunning'), '活动行取第一个生成中节点')
  assert.ok(layout.activity.includes('等 2 个'), '多个生成中附「等 N 个」')

  // 托盘层：镜 1 = 卡(done) + 关键帧(done/running) + 视频(failed)。
  const tray = trayOf(layout, 1)
  assert.deepEqual(tray.stats, { total: 4, done: 2, running: 1, failed: 1 }, '托盘统计')
  // 节层：分镜节 4 项；音频节 1 项 1 生成中。
  assert.deepEqual(sectionOf(layout, 'shots').stats, { total: 4, done: 2, running: 1, failed: 1 }, '分镜节统计')
  assert.deepEqual(sectionOf(layout, 'audio').stats, { total: 1, done: 0, running: 1, failed: 0 }, '音频节统计')

  // 空闲：无生成/失败 → activity null。
  const idle = computeWaterfallLayout([card, kfDone])
  assert.equal(idle.activity, null, '空闲无活动行')
  assert.deepEqual(idle.stats, { total: 2, done: 2, running: 0, failed: 0 })

  // 失败中又在生成（重试在途）：isLoading 优先，不重复计数。
  const retrying = computeWaterfallLayout([videoNode('v', { isLoading: true, error: '旧错误' })])
  assert.deepEqual(retrying.stats, { total: 1, done: 0, running: 1, failed: 0 }, 'isLoading 优先于 error')
})

test('REQ-040 A 视口档位：thumbWidthFromViewport 阶梯 + 钳制', () => {
  assert.equal(thumbWidthFromViewport(0), 240, '零宽兜底最小档')
  assert.equal(thumbWidthFromViewport(500), 240)
  assert.equal(thumbWidthFromViewport(900), 300)
  assert.equal(thumbWidthFromViewport(1300), 380)
  assert.equal(thumbWidthFromViewport(1800), 480)
  assert.equal(thumbWidthFromViewport(4000), 480, '大屏钳上限')
})

/** 分列测试用：n 个镜，每镜一张卡 + 可选若干关键帧（格数不同 ⇒ 托盘宽窄不同）。 */
const shotsOf = (count, framesByShot = () => 1) => {
  const result = []
  for (let shot = 1; shot <= count; shot += 1) {
    const card = cardNode(`card${shot}`, shot)
    result.push(card)
    for (let k = 0; k < framesByShot(shot); k += 1) {
      result.push(node(`kf${shot}_${k}`, { toolName: 'image_generate', sourceIds: [`card${shot}`] }))
    }
  }
  return result
}
const columnsOf = (layout) => [...new Set(layout.trays.map(tray => tray.box.x))].sort((a, b) => a - b)

test('分列阈值：≤5 单列 / >5 两列 / >10 三列，行数不再堆成长条', () => {
  assert.equal(columnsOf(computeWaterfallLayout(shotsOf(5))).length, 1, '5 镜单列')
  assert.equal(columnsOf(computeWaterfallLayout(shotsOf(6))).length, 2, '6 镜两列')
  assert.equal(columnsOf(computeWaterfallLayout(shotsOf(10))).length, 2, '10 镜两列（阈值边界）')
  assert.equal(columnsOf(computeWaterfallLayout(shotsOf(11))).length, 3, '11 镜三列')
  assert.equal(columnsOf(computeWaterfallLayout(shotsOf(19))).length, 3, '19 镜三列（截图那版）')
})

test('分列分配：轮询（镜号横向递增），各列数量差 ≤1', () => {
  const layout = computeWaterfallLayout(shotsOf(11))
  const xs = columnsOf(layout)
  const numInColumn = (x) => layout.trays.filter(tray => tray.box.x === x).length
  assert.deepEqual(xs.map(numInColumn), [4, 4, 3], '11 镜 → 4/4/3，差 ≤1')

  // 轮询：镜 1/4/7/10 首列、2/5/8/11 次列、3/6/9 第三列 —— 横向读镜号即叙事顺序。
  const columnIndexOf = (shot) => xs.indexOf(trayOf(layout, shot).box.x)
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(columnIndexOf),
    [0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1],
    '轮询分配，非分段（后者的列内镜号是 1-4/5-8，读起来要竖扫一列再跳列）',
  )
  // 同列内 y 严格递增（每列各自纵向流，不与邻列串行）。
  for (const x of xs) {
    const col = layout.trays.filter(tray => tray.box.x === x)
    for (let i = 1; i < col.length; i += 1) {
      assert.ok(col[i].box.y > col[i - 1].box.y, `列 x=${x} 内托盘 y 递增`)
    }
  }
})

test('分列宽度：列宽统一到节内最宽托盘，窄托盘不被挤；高度按各列实际累加', () => {
  // 镜 1 六格（4 格折两排：宽 1624@380 且更高），镜 2-12 各两格（宽 840）—— 宽高都不一。
  const nodes = shotsOf(12, shot => (shot === 1 ? 5 : 1))
  const layout = computeWaterfallLayout(nodes, { thumbWidth: 380 })
  const xs = columnsOf(layout)
  assert.equal(xs.length, 3, '12 镜三列')

  const wide = trayOf(layout, 1).box
  const narrow = trayOf(layout, 2).box
  assert.equal(wide.width, narrow.width, '宽窄托盘的列宽一致（列宽 = 节内 max 内容宽，不是各自内容宽）')
  assert.equal(wide.width, 4 * 380 + 3 * 24 + 32, '列宽取到最宽那镜（4 格）')
  assert.ok(wide.x !== narrow.x, '宽镜与窄镜分到了不同列（轮询），但列宽相同')

  // 每列高度 = 该列托盘实高之和 + 列内间距（各列可不同，不强行拉平）。
  const colHeight = (x) => {
    const col = layout.trays.filter(tray => tray.box.x === x)
    const first = col[0].box
    const last = col[col.length - 1].box
    return last.y + last.height - first.y
  }
  const heights = xs.map(colHeight)
  assert.ok(heights.some(h => h !== heights[0]), '列高按各自托盘实高累加（镜 1 那列含更宽的托盘，格数也不同）')

  // 单列节宽 = 列宽 × 列数 + 列间距；所有成员盒仍落在各自托盘框内（宽度不一不错位）。
  const section = layout.sections.find(s => s.stage === 'shots')
  assert.equal(section.box.width, wide.width * 3 + 72 * 2, '节宽 = 3 列 + 2 个列间距')
  for (const tray of layout.trays) {
    for (const id of tray.nodeIds) {
      const box = layout.boxes.get(id)
      assert.ok(box.x >= tray.box.x && box.x + box.width <= tray.box.x + tray.box.width,
        `镜 ${tray.shot} 成员 ${id} 落在列框内`)
    }
  }
})

test('布局稳定：新增节点只在自己格位落位，不推移既有卡片（固定列宽/格距）', () => {
  const cards = [1, 2, 3, 4, 5, 6].map(shot => cardNode(`card${shot}`, shot))
  const base = computeWaterfallLayout(cards, { thumbWidth: 380 })
  assert.equal(columnsOf(base).length, 2, '6 镜两列（有列位移可验）')
  const before = new Map([...base.positions])

  // 给镜 1 补一张关键帧 + 一条视频：只应新增自己的格位，既有卡片坐标不动（含另一列）。
  const kf1 = node('kf1', { toolName: 'image_generate', sourceIds: ['card1'] })
  const video1 = videoNode('video1', { sourceIds: ['card1'] })
  const next = computeWaterfallLayout([...cards, kf1, video1], { thumbWidth: 380 })

  assert.deepEqual(next.trays.map(tray => tray.box.x), base.trays.map(tray => tray.box.x),
    '任一托盘增格不得改变列宽 → 同节所有托盘列位不动')
  for (const shot of [1, 2, 3, 4, 5, 6]) {
    assert.deepEqual(next.positions.get(`card${shot}`), before.get(`card${shot}`),
      `镜 ${shot} 分镜卡坐标不得因同节其他镜新增产物而移动`)
  }
  assert.equal(trayOf(next, 1).box.width, trayOf(base, 1).box.width, '托盘框宽不随格数变化')
})

test('分列静态守卫：列数阈值与轮询分配只有一份实现', () => {
  assert.match(WF_CODE, /shots\.length > 10 \? 3 : shots\.length > 5 \? 2 : 1/, '列数阈值必须在布局里显式存在')
  assert.match(WF_CODE, /columns\[index % columnCount\]/, '分配必须是轮询（index % 列数），不许回退分段')
  assert.match(WF_CODE, /tray\.column \* \(tray\.width \+ COLUMN_GAP\)/, '落位 x 必须按列号算，不能全堆在 x=0')
})
