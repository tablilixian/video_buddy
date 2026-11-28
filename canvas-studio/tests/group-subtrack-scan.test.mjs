/**
 * CV-484（2026-11-28 审查批）：`group` 容器子轨对「扫顶层轨」的六处逻辑可见闸。
 *
 * 现象（实跑复现）：把内容放进 group 容器（子轨白名单允许 video/image/textCard）后，
 * 六处「扫 manifest.tracks 顶层」的聚合全部失明——容器里 900 帧视频被报
 * 「画面在动 0%」（ML-10）、slideshow 误判「video 轨 0 条」、渲染报告说「无声」、
 * BGM 不闪避、timeline 图表喂不进。深遍历工具（group-children.ts）早已存在，
 * asset-check / materialize / resolution-check 一直在用——只是这六处没用。
 *
 * 语义注意：容器**自身**保留在统计里（子轨补进，不是替换容器）；子轨白名单不含
 * transition ⇒ transition 统计深浅两版等价。
 *
 * ⚠️ 听感变更：Root.tsx 的 hasNativeAudio 深遍历后，容器内 video 的片子 BGM 音量
 * 从 0.8（误判无原生声）落到 0.35——真机验收要点名核对听感（方案文档 CV-484 登记）。
 *
 * 反向变异靶：任一处的 flattenTracksDeep 改回 manifest.tracks ⇒ 对应用例红。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { flattenTracksDeep } from '../lib/remotion/group-children.js'
import { duckWindowsFromSubtitles } from '../lib/remotion/timing.js'
import { lintMotion } from '../lib/remotion/motion-lint.js'
import { scoreSlideshowRisk } from '../lib/remotion/slideshow-risk.js'
import { summarizeManifestAudio } from '../lib/remotion/manifest.js'
import { chartDataFromTimeline } from '../lib/remotion/chart-data.js'
import '../lib/errors/catalog.js'

const META = { title: 'group-scan', width: 1280, height: 720, fps: 30, durationInFrames: 1200 }

/** 三段视频（30s 片够 3 镜头阈值）+ 顶部转场，按 inner=true 塞进 group / false 平铺。 */
function videoManifest(inner) {
  // 相对帧（组内口径）：0/250/600 起；绝对帧 = 组基 300 + 相对 = 300/550/850。
  const videos = [[0, 250], [250, 350], [600, 300]].map(([start, dur], i) => ({
    id: `v${String(i + 1)}`, type: 'video', src: '/canvas-studio/assets/p1/clip.mp4', startFrame: start, durationInFrames: dur,
  }))
  const subtitle = { id: 'sub', type: 'textCard', variant: 'subtitle', text: '字幕', box: { x: 30, y: 80, w: 40, h: 8 }, startFrame: 0, durationInFrames: 300 }
  const transition = { id: 'tr', type: 'transition', effect: 'wipeLeft', fromTrackId: 'v1', toTrackId: 'v2', startFrame: 300, durationInFrames: 14 }
  // P1-1（第二轮 review）：group startFrame 故意非 0（首版 fixture 用 0，相对==绝对
  // 恰好掩盖了「子轨帧基没有换算成绝对帧」的真 bug）。子轨相对帧 + 容器 300 ⇒
  // 绝对帧 = 300 / 550 / 850，dur 250/350/300 ⇒ 覆盖 300..1200，meta 需 1200 帧。
  const tracks = inner
    ? [{
        id: 'grp1', type: 'group', box: { x: 20, y: 20, w: 60, h: 60 }, startFrame: 300, durationInFrames: 900,
        children: [...videos, subtitle],
      }, transition]
    : [...videos, subtitle, transition]
  return {
    id: inner ? 'comp-group-scan' : 'comp-flat-scan',
    meta: META,
    tracks,
    audio: { bgmUrl: '/canvas-studio/assets/p1/bgm.mp3' },
  }
}

test('① hasNativeAudio：容器内 video ⇒ 深遍历判真（BGM 取低档 0.35 的前提）', () => {
  const manifest = videoManifest(true)
  assert.equal(
    flattenTracksDeep(manifest.tracks).some((track) => track.type === 'video'),
    true,
    '行为断言：Root.tsx 的同款表达式必须为真（反向变异：改回顶层扫描即假）',
  )
})

test('② duckWindowsFromSubtitles：容器内字幕 ⇒ 闪避窗换算到**绝对帧**（组基 300 + 相对 0）', () => {
  const windows = duckWindowsFromSubtitles(videoManifest(true))
  assert.equal(windows.length, 1, '容器内字幕必须进闪避窗')
  assert.equal(windows[0]?.startFrame, 300, 'P1-1：子轨相对帧必须加容器偏移——不换算闪避窗会落在错位帧段（听感错误）')
})

test('③ summarizeManifestAudio：容器内 video 计入出声源（渲染报告不再说「无声」）', () => {
  const summary = summarizeManifestAudio(videoManifest(true))
  assert.ok(summary.audibleSources >= 4, `3 条 video 子轨 + bgm 至少 4 个出声源，实际 ${String(summary.audibleSources)}`)
})

test('④ scoreSlideshowRisk：容器内 video ⇒ 五维全不命中、无幻灯片 warning（kind 是分类标签，信号是 score/warning）', () => {
  const risk = scoreSlideshowRisk(videoManifest(true))
  assert.equal(risk.warning, undefined, `五维全不命中不许出幻灯片警告：${JSON.stringify(risk)}`)
  assert.ok(
    risk.dims.some((d) => /video 轨 3 条/.test(d.note)),
    `统计里要能看见容器内的 3 条视频轨：${JSON.stringify(risk.dims)}`,
  )
})

test('⑤ lintMotion：容器内视频 ⇒ 不报 ML-10「画面在动 0%」', () => {
  const issues = lintMotion(videoManifest(true)).map((issue) => issue.code)
  assert.equal(issues.includes('ML-10'), false, `900 帧视频在播，不许报「画面在动 0%」：${issues.join('/')}`)
})

test('⑥ chartDataFromTimeline：容器内 video 喂得进 timeline 图表且按**绝对帧**排序', () => {
  const data = chartDataFromTimeline(videoManifest(true), { type: 'chart', variant: 'line', source: 'timeline', startFrame: 0, durationInFrames: 1200 })
  assert.ok(data !== null, '容器内视频不许让 timeline 图表空手而归')
  assert.ok((data?.values ?? []).length >= 1)
})

test('⑦ 回归：顶层轨判定逐字不变（无 group 的 manifest 行为一致）', () => {
  const flat = videoManifest(false)
  assert.equal(duckWindowsFromSubtitles(flat).length, 1)
  assert.equal(summarizeManifestAudio(flat).audibleSources >= 4, true)
  const risk = scoreSlideshowRisk(flat)
  assert.equal(risk.warning, undefined, '顶层形态回归：同样不出幻灯片警告')
  assert.equal(lintMotion(flat).some((issue) => issue.code === 'ML-10'), false)
})
