/**
 * T-27 预览协议层判据（CV-500）。
 *
 * 两条 UI 判据（SSIM ≥0.999 / 拖动 p95 ≤100ms）只能在真机上量，这里钉的是它们**成立的
 * 前提**：预览与成片走同一个 seek 协议、帧号同一套时钟、拖动条不越界、消息按 shotId 认来源。
 * 这四条错一条，真机上量出来的数就没有意义（比如协议不同时，预览第 N 帧压根不是成片第 N 帧）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib/web-native')

const {
  previewUrlOf, clampFrame, frameFromSlider, sliderFromFrame, nextFrame, isTargetFrameAck,
  playbackIntervalMs, previewSeekRequest, acceptPreviewInbound, PREVIEW_TARGET_ORIGIN, PREVIEW_SANDBOX,
  fitScaleOf, fitScaleOfBox, withPreviewTimeline, parsePreviewTimeline, PREVIEW_FALLBACK_FRAMES, PREVIEW_FALLBACK_FPS,
} = await import(join(LIB, 'preview-bridge.js'))
const { SEEK_MESSAGE } = await import(join(LIB, 'render-seek.js'))

const ORIGIN = 'http://127.0.0.1:43120'
const CANVAS = { width: 1920, height: 1080 }

test('T-27 预览地址：走 shell 路由（与渲染窗口同一个页面）+ 画幅来自调用方', () => {
  const url = previewUrlOf({ origin: ORIGIN, projectId: 'p1', shotId: 'shot-03', canvas: CANVAS })
  assert.equal(url, 'http://127.0.0.1:43120/canvas-studio/web-native-shell/p1/shot-03?w=1920&h=1080')
  // 非法段/画幅/非回环 origin 一律拒（这串会拼进 URL，不许夹带路径）。
  assert.throws(() => previewUrlOf({ origin: ORIGIN, projectId: 'p1', shotId: '../etc', canvas: CANVAS }), /非法/u)
  assert.throws(() => previewUrlOf({ origin: ORIGIN, projectId: 'p1', shotId: 's1', canvas: { width: 0, height: 1080 } }), /画幅/u)
  assert.throws(() => previewUrlOf({ origin: 'https://evil.example.com', projectId: 'p1', shotId: 's1', canvas: CANVAS }), /回环/u)
})

test('T-27 帧算术：拖动条 0–1000 ↔ 帧号，两端都不越界', () => {
  assert.equal(frameFromSlider(0, 900), 0)
  assert.equal(frameFromSlider(1000, 900), 899, '最大刻度落在末帧（不是 900 —— 帧号从 0 起）')
  assert.equal(frameFromSlider(500, 900), 450)
  assert.equal(frameFromSlider(9999, 900), 899, '越界刻度钳住')
  assert.equal(frameFromSlider(-5, 900), 0)
  assert.equal(sliderFromFrame(0, 900), 0)
  assert.equal(sliderFromFrame(899, 900), 1000)
  assert.equal(clampFrame(-3, 900), 0)
  assert.equal(clampFrame(5000, 900), 899)
  // 往返一致（拖动条 → 帧 → 拖动条）：允许 1 个刻度的量化误差。
  for (const value of [0, 1, 250, 500, 750, 999, 1000]) {
    const back = sliderFromFrame(frameFromSlider(value, 900), 900)
    assert.ok(Math.abs(back - value) <= 1, `刻度 ${String(value)} 往返漂移到 ${String(back)}`)
  }
})

test('T-27 播放：按帧推进、末帧回 0（循环看），节拍跟随帧率', () => {
  assert.equal(nextFrame(0, 900), 1)
  assert.equal(nextFrame(898, 900), 899)
  assert.equal(nextFrame(899, 900), 0, '末帧之后回 0，不是停在末帧')
  assert.equal(playbackIntervalMs(30), 33)
  assert.equal(playbackIntervalMs(60), 17)
  assert.equal(playbackIntervalMs(0), 33, '帧率非法时退回 30fps 节拍，不许返回 NaN')
  assert.ok(playbackIntervalMs(1000) >= 16, '再高的帧率也要钳住，否则一帧发一条消息把主线程打满')
})

test('T-27 协议：预览发的是渲染窗口那一条 seek（同帧号时钟），且 warmup 恒 false', () => {
  const request = previewSeekRequest('shot-03', 450, 30, 900)
  assert.equal(request.type, SEEK_MESSAGE.seek, '必须是 wn:seek —— 另发明一套协议会让预览与成片分叉')
  assert.equal(request.shotId, 'shot-03')
  assert.equal(request.frame, 450)
  assert.equal(request.timeMs, 15000, '第 450 帧 @30fps = 15.000s')
  assert.equal(request.warmup, false, 'warmup 只在渲染首帧做（逐帧做会让单帧成本 ×12，见 D-13）')
  // 越界帧号在发出去之前就钳住
  assert.equal(previewSeekRequest('shot-03', 5000, 30, 900).frame, 899)
})

test('T-27 消息归属：只认 shotId 对得上的 ack/ready；origin 校验不了（opaque 下恒 null）', () => {
  assert.equal(acceptPreviewInbound({ type: SEEK_MESSAGE.ack, shotId: 'shot-03' }, 'shot-03'), 'ack')
  assert.equal(acceptPreviewInbound({ type: SEEK_MESSAGE.ready, shotId: 'shot-03' }, 'shot-03'), 'ready')
  assert.equal(acceptPreviewInbound({ type: SEEK_MESSAGE.ack, shotId: 'shot-04' }, 'shot-03'), null, '别的镜的消息必须丢')
  assert.equal(acceptPreviewInbound({ type: SEEK_MESSAGE.seek, shotId: 'shot-03' }, 'shot-03'), null, 'seek 是我们发出去的，不该被当回执')
  assert.equal(acceptPreviewInbound(null, 'shot-03'), null)
  assert.equal(acceptPreviewInbound('wn:ack', 'shot-03'), null, '字符串消息不是本协议')
  // 常量口径：两条硬约束写在常量里，改的人会看见注释。
  assert.equal(PREVIEW_TARGET_ORIGIN, '*')
  assert.equal(PREVIEW_SANDBOX, 'allow-scripts')
  assert.doesNotMatch(PREVIEW_SANDBOX, /allow-same-origin/u, 'H2 红线：给了 allow-same-origin 镜页就能反打同源写接口')
})

// ── T-27 真机黑屏（2026-12-03）：弹层视口 593×333 对画幅 1920×1080，只露出左上 31% ──
// 判据钉在「缩放比自己」上：iframe 元素必须保持画幅 px（shell 的 innerWidth 才等于画幅），
// 显示尺寸只能靠 transform 缩。任何「把 iframe 写成 width:100%」的改法都会让这个值失去意义。
test('T-27 适配缩放：容器比画幅窄才缩，绝不放大、绝不给 NaN', () => {
  // 真机实测：弹层卡片 595、stage 593。
  const k = fitScaleOf(593, 1920)
  assert.ok(Math.abs(k - 593 / 1920) < 1e-9, `593/1920 应得 ${String(593 / 1920)}，实际 ${String(k)}`)
  assert.ok(k > 0 && k < 1, '必须真的缩小，否则画面只会露出左上角一块')
  // 缩完的显示高度要落回弹层视野里（1080 × k ≈ 333，与真实 stage 高度一致）。
  assert.ok(Math.abs(1080 * k - 333.4) < 1, `缩放后高度应约 333px，实际 ${String(1080 * k)}`)

  assert.equal(fitScaleOf(1920, 1920), 1, '正好等宽时不缩')
  assert.equal(fitScaleOf(2560, 1920), 1, '容器更宽也不放大（放大会糊，且没必要）')
  // 未量到尺寸 / 脏值：退回 1。返回 NaN 会让 transform: scale(NaN) 直接把 iframe 抹掉。
  for (const [available, canvas] of [[0, 1920], [-5, 1920], [Number.NaN, 1920], [593, 0], [593, Number.NaN]]) {
    assert.equal(fitScaleOf(available, canvas), 1, `脏输入 ${String(available)}/${String(canvas)} 必须退回 1`)
  }
})

test('T-27 缩放不改变语义：iframe 元素尺寸仍是画幅（源码接线）', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../src/client/canvas/WebPreviewModal.tsx', import.meta.url), 'utf8')
  // 这条只能源码断言（React 组件没有 DOM 测试环境），但它守的是**行为契约**：
  // iframe 的 CSS 尺寸必须是画幅 px，缩小只能走 transform。
  assert.match(source, /width: `\$\{String\(width\)\}px`/u, 'iframe 宽必须是画幅 px')
  assert.match(source, /height: `\$\{String\(height\)\}px`/u, 'iframe 高必须是画幅 px')
  assert.match(source, /transform: `scale\(\$\{String\(scale\)\}\)`/u, '只能靠 transform 缩小')
  assert.doesNotMatch(source, /width:\s*'100%'/u, "iframe 一旦 `width:100%`，shell 视口就小于画幅，画面被裁成左上角")
  assert.match(source, /fitScaleOfBox\(/u, '缩放比必须走纯函数（可测），不在组件里另算一套')
})

// ── 2026-12-03 复查：弹层把总帧数/帧率写死成 90/30，超过 3s 的镜滑块拖不到后面 ──
// 帧数只能由工具层按页面声明的镜时长算好、挂在 URL 上传给弹层（它读不到页面，也不该读）。
test('T-27 帧时间线：帧数/帧率挂在 URL 上，往返一致；非法值不许污染 URL', () => {
  const base = previewUrlOf({ origin: ORIGIN, projectId: 'p1', shotId: 'shot-03', canvas: CANVAS })
  const url = withPreviewTimeline(base, { frames: 300, fps: 30 })
  assert.match(url, /[?&]frames=300/u, '帧数必须进 URL（弹层据此决定滑块上限）')
  assert.match(url, /[?&]fps=30/u, '帧率必须进 URL（播放节拍按它走）')
  assert.deepEqual(parsePreviewTimeline(url), { frames: 300, fps: 30 })

  // 没有参数的 URL（老回执 / 渲染侧）：不产生字段，弹层回退出厂值。
  assert.deepEqual(parsePreviewTimeline(base), {})
  // 脏值不写进 URL：0 / 负数 / 小数 / NaN 都当没给。
  const dirty = withPreviewTimeline(base, { frames: 0, fps: Number.NaN })
  assert.equal(dirty, base, '非法帧数/帧率不得写进 URL')
  assert.deepEqual(parsePreviewTimeline(`${base}&frames=abc&fps=-2`), {})
  assert.equal(PREVIEW_FALLBACK_FRAMES, 90)
  assert.equal(PREVIEW_FALLBACK_FPS, 30)
})

// ── 2026-12-03 真机（shot-a-portrait）：竖屏预览只露出画面中段，大字标题在视野外 ──
// 只按宽度算适配比 ⇒ 9:16 在 1080 宽的弹层里 k=1，显示高 1920px，stage 是 flex 居中的
// 滚动容器 ⇒ 顶部滚不到（经典溢出裁剪）。帧号、ack 全正常，所以看起来像「预览好了，
// 就是标题没了」——这条判据必须钉在「高度也要塞得进」。
// CV-500 覆盖缺口：React 侧 `WebPreviewModal.tsx` 的 ack 帧归属判定原本没有守卫
// （tsx 在 node 里测不到），抽成 preview-bridge 的纯函数后必须能反向变异打红。
test('p95 拖动样本：只认目标帧的 ack，播放节拍/首帧重发的 ack 不许清 pending', () => {
  assert.equal(isTargetFrameAck(1000, 42, 42), true, '目标帧 ack 才算这次拖动完成')
  assert.equal(isTargetFrameAck(1000, 42, 41), false, '上一帧（播放节拍）的 ack 不算')
  assert.equal(isTargetFrameAck(1000, 42, 43), false, '下一帧的 ack 不算')
  assert.equal(isTargetFrameAck(1000, 42, null), false, 'ack 没带帧号 ⇒ 保守不清 pending')
  assert.equal(isTargetFrameAck(1000, null, 42), false, '没有待定拖动帧 ⇒ 不算')
  assert.equal(isTargetFrameAck(null, 42, 42), false, '没有待计时起点 ⇒ 不算')
})

test('竖屏适配：宽高都要算，只按宽度会让标题顶出视野', () => {
  const portrait = { width: 1080, height: 1920 }
  // 弹层 1080 宽 / 800 高：一维算法给出 1，正是真机那个 bug。
  assert.equal(fitScaleOf(1080, 1080), 1, '一维算法在竖屏下必然返回 1（历史行为）')
  assert.equal(fitScaleOfBox({ width: 1080, height: 800 }, portrait), 800 / 1920)
  const k = fitScaleOfBox({ width: 1080, height: 800 }, portrait)
  assert.ok(1920 * k <= 800 + 1e-9, '缩放后必须塞得进容器高度，否则顶部不可达')
  assert.ok(1080 * k < 1080, '宽度自然也被压下来（等比）')

  // 横屏：高度足够时仍由宽度决定（不能因为加了高度就把画面缩得比必要更小）。
  assert.equal(fitScaleOfBox({ width: 960, height: 800 }, { width: 1920, height: 1080 }), 0.5)
  // 容器比画幅大 ⇒ 不放大。
  assert.equal(fitScaleOfBox({ width: 3000, height: 3000 }, { width: 1920, height: 1080 }), 1)
  // 未量到尺寸（首帧 clientHeight 可能为 0）⇒ 1，不许 NaN。
  assert.equal(fitScaleOfBox({ width: 0, height: 0 }, portrait), 1)
  // 单维脏值不污染另一维：宽是 NaN 时交给高度决定（0.4167），而不是整体退回 1。
  assert.equal(fitScaleOfBox({ width: Number.NaN, height: 800 }, portrait), 800 / 1920)
})
