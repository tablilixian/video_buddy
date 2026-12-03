import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')

const { planWindow, degradeTo1x, judgeGeometry, settleGeometry, isEvenSize, frameBudgetVerdict, TARGET_SCALE, FRAME_BUDGET_MS } =
  await import(join(LIB, 'render-host.js'))
const { shellPageHtml, shellBridgeScript } = await import(join(LIB, 'shell-page.js'))

/** 1920×1080 画幅、2x 屏的成功 probe。 */
const probe2x = { innerWidth: 1920, innerHeight: 1080, dpr: 2, captureWidth: 3840, captureHeight: 2160 }
/** 1x 屏上 supersize 成立（窗口 3840 DIP + zoom2 ⇒ 视口仍是 1920、capture 3840）。 */
const probe1xOk = { innerWidth: 1920, innerHeight: 1080, dpr: 1, captureWidth: 3840, captureHeight: 2160 }
/** 1x 屏上隐藏窗口被系统钳住：窗口只拿到 1440 DIP，zoom2 ⇒ 视口 720，capture 1440。 */
const probe1xClamped = { innerWidth: 720, innerHeight: 405, dpr: 1, captureWidth: 1440, captureHeight: 810 }
/** 降级后 1x 正常：窗口 = 画幅、capture = 画幅。 */
const probe1xDegraded = { innerWidth: 1920, innerHeight: 1080, dpr: 1, captureWidth: 1920, captureHeight: 1080 }

const CANVAS = { width: 1920, height: 1080 }

test('T-13 计划：2x 屏不 supersize（窗口 = 画幅、zoom 1、期望 2×画幅）', () => {
  const plan = planWindow(CANVAS, 2)
  assert.equal(TARGET_SCALE, 2)
  assert.equal(plan.tier, 'A-4k')
  assert.equal(plan.windowWidth, 1920)
  assert.equal(plan.windowHeight, 1080)
  assert.equal(plan.zoomFactor, 1)
  assert.equal(plan.expectedWidth, 3840)
  assert.equal(plan.expectedHeight, 2160)
  assert.equal(plan.supersized, false)
  assert.equal(plan.degraded, undefined, '未降级不许带 degraded 标记')
})

test('T-13 计划：1x 屏走 supersize（窗口 2×画幅、zoom 2、期望仍是 2×画幅）', () => {
  const plan = planWindow(CANVAS, 1)
  assert.equal(plan.tier, 'A-4k')
  assert.equal(plan.windowWidth, 3840, '1x 屏只能靠「大于屏幕的窗口」追 2x')
  assert.equal(plan.windowHeight, 2160)
  assert.equal(plan.zoomFactor, 2, 'zoom 2 把 CSS 视口除回画幅（innerWidth 才等于 1920）')
  assert.equal(plan.expectedWidth, 3840)
  assert.equal(plan.supersized, true)
  assert.equal(plan.degraded, undefined, '还没试过，不能先标降级')
})

test('T-13 判据①：2x 屏首帧全对 ⇒ ok，且回报的是 A 档 2x', () => {
  const plan = planWindow(CANVAS, 2)
  const verdict = judgeGeometry(probe2x, plan)
  assert.equal(verdict.kind, 'ok', verdict.detail)
  assert.match(verdict.detail, /A 档 2x 直出/u)
  assert.match(verdict.detail, /3840×2160/u)
})

test('T-13 判据②：1x 屏 supersize 成立 ⇒ 同 2x 断言全过', () => {
  const plan = planWindow(CANVAS, 1)
  const verdict = judgeGeometry(probe1xOk, plan)
  assert.equal(verdict.kind, 'ok', verdict.detail)
  assert.match(verdict.detail, /A 档 2x/u)
})

test('T-13 判据②分支：1x 屏隐藏窗口被钳 ⇒ retry-1x，降级后 ok 且带 degraded', () => {
  const plan = planWindow(CANVAS, 1)
  const first = judgeGeometry(probe1xClamped, plan)
  assert.equal(first.kind, 'retry-1x', '被钳是环境限制，不是代码错，要能降级')

  // 降级会重建窗口，量出来的是**另一份** probe —— 用同一份判两次等于假装重建没发生。
  const settled = settleGeometry(plan, probe1xClamped, probe1xDegraded)
  assert.equal(settled.retried, true)
  assert.equal(settled.plan.tier, 'C-1080p')
  assert.equal(settled.plan.degraded, '1x')
  assert.match(String(settled.plan.degradeReason), /CSS 视口/u, '降级原因要写清楚被钳在哪')
  assert.equal(settled.verdict.kind, 'ok', settled.verdict.detail)
  assert.match(settled.verdict.detail, /降级/u)
  assert.match(settled.verdict.detail, /degraded:'1x'/u, '回执必须显式带标记，供交付卡透出')
})

test('T-13 判据③：静默 1x 算失败 —— 非 supersize 计划拿到 1x 截图必须红', () => {
  // 2x 屏计划（窗口 = 画幅）却只截到 1920×1080：屏幕 DPR 报错了，或有人偷偷把 zoom 改成 0.5。
  const plan = planWindow(CANVAS, 2)
  const verdict = judgeGeometry(probe1xDegraded, plan)
  assert.equal(verdict.kind, 'fail', '静默降级是失败，不能当成「差不多」')
  assert.match(verdict.detail, /静默 1x 不接受/u)
})

test('T-13 判据④：CSS 视口不等于画幅 ⇒ 2x 屏直接 fail（画面已被裁/缩）', () => {
  const plan = planWindow(CANVAS, 2)
  const verdict = judgeGeometry({ ...probe2x, innerWidth: 1904 }, plan)
  assert.equal(verdict.kind, 'fail')
  assert.match(verdict.detail, /CSS 视口 1904×1080 不等于画幅/u)
  assert.match(verdict.detail, /zoomFactor=1/u, '要带出当时的 zoom，否则查不出是继承值还是没设')
})

test('T-13 判据⑤：奇数画幅任何机器都 fail（h264 双偶数），不许用降级掩盖', () => {
  const odd = { width: 1080, height: 1919 }
  assert.equal(isEvenSize(odd), false)
  const plan = planWindow(odd, 2)
  const verdict = judgeGeometry({ ...probe2x, innerWidth: 1080, innerHeight: 1919 }, plan)
  assert.equal(verdict.kind, 'fail')
  assert.match(verdict.detail, /奇数边长/u)
  assert.match(verdict.detail, /yuv420p/u)
})

test('T-13 判据⑥：降级后仍不匹配 ⇒ fail（不是所有不匹配都该降级）', () => {
  const plan = planWindow(CANVAS, 1)
  // iframe 有 2px border 导致的偏移：降级也救不了。
  const settled = settleGeometry(plan, probe1xClamped, { ...probe1xDegraded, innerWidth: 1916 })
  assert.equal(settled.verdict.kind, 'fail')
  assert.match(settled.verdict.detail, /降级到 1x 后仍不匹配/u)
  assert.match(settled.verdict.detail, /CSS 视口/u)
})

test('T-13 判据⑦：源码里不出现 enableDeviceEmulation（H3 明令不得用于改尺寸）', () => {
  // 闸的是**用法**，不是「提不得」：本模块注释里必须能写清「为什么不用它」。
  // 只剥注释不剥字符串 —— 真出现在字符串里同样是用法（动态调用）。
  const stripComments = (code) => code
    .replace(/\/\*[\s\S]*?\*\//gu, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/gu, '$1 ')
  for (const rel of ['render-host.ts', 'shell-page.ts']) {
    const source = stripComments(readFileSync(join(LIB, '..', '..', 'src', 'web-native', rel), 'utf8'))
    assert.doesNotMatch(source, /enableDeviceEmulation/u, `${rel} 出现了 enableDeviceEmulation 用法`)
    assert.doesNotMatch(source, /setDeviceScaleFactor/u, `${rel} 试图改 DPR 影响截图尺寸`)
  }
})

test('T-13 shell 页：iframe 是 allow-scripts 且不含 allow-same-origin（H2）', () => {
  const html = shellPageHtml({
    shotUrl: '/canvas-studio/web-native/p1/s1/index.html',
    shotId: 's1',
    canvas: CANVAS,
  })
  assert.match(html, /<iframe id="shot" sandbox="allow-scripts" src="\/canvas-studio\/web-native\/p1\/s1\/index\.html"><\/iframe>/u)
  assert.doesNotMatch(html, /allow-same-origin/u, '给了 allow-same-origin 就等于把同源写接口递给 LLM 的 JS')
  // 显式 px 而不是 100vw：H3 判据是 innerWidth 严格等于画幅。
  assert.match(html, /width: 1920px; height: 1080px;/u)
  assert.doesNotMatch(html, /100vw/u)
})

test('T-13 shell 页：URL 里的引号/尖括号被转义（不让 mirror 页面拆标签）', () => {
  const html = shellPageHtml({
    shotUrl: '/x/"><script>alert(1)</script>',
    shotId: 's1',
    canvas: CANVAS,
  })
  assert.doesNotMatch(html, /"><script>/u)
  assert.match(html, /&quot;&gt;&lt;script&gt;/u)
})

test('T-13 shell 桥接：脚本可求值，且 seek 只用 postMessage 转发（不读 iframe DOM）', () => {
  const script = shellBridgeScript('shot-07')
  // 模板串纪律：生成的脚本本身不能再套模板串（会提前展开）。
  assert.doesNotMatch(script, /\$\{/u)
  const fn = new Function(script)
  assert.equal(typeof fn, 'function', '必须能被浏览器直接求值')

  // 跨 origin 只有 postMessage 一条路（具体的转发行为见下面三条「中继」测试：
  // 这里只守住「不碰 DOM」这条红线 —— 转发实现可重构，通道不许换）。
  assert.match(script, /\.postMessage\(/u, '跨 origin 只有 postMessage 一条路')
  assert.match(script, /shotId: SHOT_ID/u, 'ack 要靠 shotId 认来源（opaque origin 下 event.origin 恒为 null）')
  assert.match(script, /setInterval\(function \(\)/u, '等 ack 要在页内轮询（D-14）')
  assert.doesNotMatch(script, /contentDocument|contentWindow\.document/u, '父页读子帧 DOM 在 H2 下不可能，也不该试')
})

test('T-13 shell 桥接：geometry 回报的是 innerWidth 与 DPR（首帧断言的原始数据）', () => {
  const script = shellBridgeScript('s1')
  assert.match(script, /innerWidth: window\.innerWidth/u)
  assert.match(script, /dpr: window\.devicePixelRatio/u)
  assert.match(script, /getBoundingClientRect/u, 'iframe 实际盒宽要和视口宽分开报，才能定位是谁错了')
})

test('T-13 预算口径：120ms/帧是告警线（900 帧 = 108s），超了要指 T-29/T-30', () => {
  assert.equal(FRAME_BUDGET_MS, 120)
  const inBudget = frameBudgetVerdict(900, 93)
  assert.match(inBudget, /83\.7s/u)
  assert.match(inBudget, /预算 120ms\/帧内/u)

  const over = frameBudgetVerdict(900, 300)
  assert.match(over, /270\.0s/u)
  assert.match(over, /T-29\/T-30/u, '超预算要指向并行方案，不是干等')
})

test('T-13 degradeTo1x 不改画幅，只改窗口与期望尺寸（降级≠改片子尺寸）', () => {
  const plan = planWindow(CANVAS, 1)
  const degraded = degradeTo1x(plan, '测试原因')
  assert.deepEqual(degraded.canvas, CANVAS, '画幅是分镜契约，降级不许动它')
  assert.equal(degraded.windowWidth, 1920)
  assert.equal(degraded.zoomFactor, 1)
  assert.equal(degraded.expectedWidth, 1920)
  assert.equal(degraded.degradeReason, '测试原因')
})

// ═══════════════════════════════════════════════════════════════════════════
// T-14 · 帧进度 → 工单进度桥 + 停滞判死
// ═══════════════════════════════════════════════════════════════════════════
const { createProgressBridge, judgeStall, PROGRESS_STALL_MS, FIRST_FRAME_GRACE_MS, PROGRESS_REPORT_INTERVAL_MS } =
  await import(join(LIB, 'progress.js'))
const { CLIENT_PROGRESS_STALL_MS } = await import(resolve(HERE, '../lib/remotion/render-job.js'))
import '../lib/errors/catalog.js'

test('T-14 进度桥：900 帧只上报有限次（按秒节流），但最后一帧必报', () => {
  let clockValue = 0
  const reports = []
  const bridge = createProgressBridge({
    totalFrames: 900,
    now: () => clockValue,
    report: (progress, frame) => reports.push({ progress, frame }),
  })
  // 逐帧推进，每帧 93ms（T-10 实测口径）。
  for (let frame = 0; frame < 900; frame += 1) {
    bridge.onFrame(frame)
    clockValue += 93
  }
  // 900 × 93ms = 83.7s ⇒ 约 84 次上报（1s 一次）；不节流的话是 900 次。
  assert.ok(reports.length >= 80 && reports.length <= 90, `上报次数异常：${String(reports.length)}`)
  assert.equal(bridge.maxProgress(), 1, '最后一帧必须让进度到 1，否则工单永远停在 99.x%')
  assert.equal(reports[reports.length - 1].frame, 899, '最后一帧必须真的出现在上报里')
  assert.equal(reports[reports.length - 1].progress, 1)
})

test('T-14 进度桥：帧号乱序到达也不让进度倒退（T-30 分片后必然乱序）', () => {
  let clockValue = 0
  const reports = []
  const bridge = createProgressBridge({
    totalFrames: 100,
    now: () => clockValue,
    intervalMs: 0,
    report: (progress) => reports.push(progress),
  })
  bridge.onFrame(59)   // 60%
  bridge.onFrame(3)    // 乱序回来一个早期帧
  assert.equal(bridge.maxProgress(), 0.6, '后期帧先到，早期帧不能把水位拉回去')
  for (const value of reports) assert.ok(value <= bridge.maxProgress())
})

test('T-14 停滞判据：慢但在动不算失败（拒绝按墙钟判死）', () => {
  // 场景：10 分钟才渲到 450/900 帧，但 1s 前刚有进度 —— 慢机器，工作正常。
  const verdict = judgeStall({
    renderedFrames: 450,
    totalFrames: 900,
    lastProgressAt: 600_000,
    now: 601_000,
  })
  assert.equal(verdict.stalled, false, '「总耗时超预算」不是失败理由')
  assert.match(verdict.detail, /450\/900/u)
  assert.match(verdict.detail, /阈値 90s|阈值 90s/u)
})

test('T-14 停滞判据：90s 无进度 ⇒ 判失败并释放渲染窗口', () => {
  const verdict = judgeStall({
    renderedFrames: 450,
    totalFrames: 900,
    lastProgressAt: 0,
    now: 90_000,
  })
  assert.equal(verdict.stalled, true)
  assert.match(verdict.detail, /渲染停滞/u)
  assert.match(verdict.detail, /判失败并释放渲染窗口/u)
})

test('T-14 停滞判据：首帧前用更长宽限（冷启+字体+预热是秒级）', () => {
  const early = judgeStall({ renderedFrames: 0, totalFrames: 900, lastProgressAt: 0, now: 10_000 })
  assert.equal(early.stalled, false, '刚起来 10s 就判死会误杀正常冷启')
  assert.match(early.detail, /宽限 20s/u)

  const late = judgeStall({ renderedFrames: 0, totalFrames: 900, lastProgressAt: 0, now: 21_000 })
  assert.equal(late.stalled, true)
  assert.match(late.detail, /冷启失败/u)
})

test('T-14 阈值与工单看门狗对齐（两处不等会导致双写）', () => {
  assert.equal(PROGRESS_STALL_MS, 90_000)
  assert.equal(PROGRESS_STALL_MS, CLIENT_PROGRESS_STALL_MS, '渲染侧阈值必须等于看门狗阈值')
  assert.ok(FIRST_FRAME_GRACE_MS < PROGRESS_STALL_MS, '首帧宽限不能比总停滞阈值还长')
  assert.ok(PROGRESS_REPORT_INTERVAL_MS < PROGRESS_STALL_MS / 10, '上报间隔要远小于阈值，否则看门狗看不到心跳')
})

test('T-14 进度桥：总帧数非法直接抛（不许静默算出 NaN 进度）', () => {
  assert.throws(() => createProgressBridge({ totalFrames: 0, report: () => {} }), /总帧数非法/u)
  assert.throws(() => createProgressBridge({ totalFrames: Number.NaN, report: () => {} }), /总帧数非法/u)
})

// ── 2026-12-03 真机黑屏：预览弹层 → shell → 镜页的消息链断在 shell 这一层 ──
// 原来的桥只「收」不「转」：父窗口发的 seek 没人往下递，镜页回的 ack 也上不去，
// 弹层 ackCount 恒 0（拖动条、播放按钮全不动，p95 永远是「—」）。
// 这里用最小 DOM stub 把脚本真跑起来，断言的是**消息去哪了**，不是源码里有没有那行字。
function runShellBridge(shotId) {
  const toShot = []
  const toParent = []
  const listeners = []
  const timers = []
  const shotWindow = { postMessage: (data, target) => { toShot.push({ data, target }) } }
  const frame = { contentWindow: shotWindow }
  const parent = { postMessage: (data, target) => { toParent.push({ data, target }) } }
  const sandbox = {
    document: { getElementById: (id) => (id === 'shot' ? frame : null) },
    addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn) },
    setInterval: (fn) => { timers.push(fn); return timers.length },
    setTimeout: () => 0,
    clearInterval: () => {},
    JSON, Promise, String, Number, Math, Array, isNaN,
    parent,
  }
  sandbox.window = sandbox
  const keys = Object.keys(sandbox)
  new Function(...keys, shellBridgeScript(shotId))(...keys.map((key) => sandbox[key]))
  const emit = (data, source) => { for (const fn of listeners) fn({ data, source }) }
  return { toShot, toParent, emit, timers, api: sandbox.__wn, shotWindow, parent }
}

test('T-27 中继：父窗口发的 seek 必须递到镜页，且只有 parent 发的才算', () => {
  const bridge = runShellBridge('shot-07')
  const seek = { type: 'wn:seek', shotId: 'shot-07', frame: 45, timeMs: 1500, warmup: false }

  bridge.emit(seek, bridge.parent)
  assert.equal(bridge.toShot.length, 1, '父窗口（弹层）发的 seek 必须转发给镜页，否则拖动条按不动')
  assert.deepEqual(bridge.toShot[0].data, seek, '转发要原样：帧号/时间/暖机标记一个都不能改')
  assert.equal(bridge.toShot[0].target, '*', 'opaque origin 下只能按 * 投递')

  // 页面里别的 iframe 不该能指挥镜页跳帧。
  bridge.emit({ ...seek, frame: 60 }, { postMessage: () => {} })
  assert.equal(bridge.toShot.length, 1, '非 parent 来源的 seek 必须丢掉')

  // 别的镜的 seek 也丢掉（归属只认 shotId）。
  bridge.emit({ ...seek, shotId: 'shot-08' }, bridge.parent)
  assert.equal(bridge.toShot.length, 1, '串镜的 seek 必须丢掉')
})

test('T-27 中继：镜页的 ack/ready 必须往上报给弹层父窗口（同时仍记进 ACKS/READY）', () => {
  const bridge = runShellBridge('shot-07')
  const ack = { type: 'wn:ack', shotId: 'shot-07', frame: 45, ok: true, animations: 3, driftMs: 0.2 }
  bridge.emit(ack, bridge.shotWindow)
  assert.equal(bridge.toParent.length, 1, 'ack 不往上报，弹层就永远显示 ack 0')
  assert.deepEqual(bridge.toParent[0].data, ack)

  bridge.emit({ type: 'wn:ready', shotId: 'shot-07' }, bridge.shotWindow)
  assert.equal(bridge.toParent.length, 2, 'ready 同样要上报（弹层用它判断是否重发首帧）')
  assert.equal(bridge.toParent[1].data.type, 'wn:ready')

  // 宿主那一侧的判据没被破坏：ack 仍进 ACKS、ready 仍置位。
  assert.equal(bridge.api.acks(), '1')
  assert.equal(bridge.api.ready(), '1')
})

test('T-13 不回归：宿主 __wn.seek 仍能拿到镜页 ack（渲染路径没被中继改坏）', async () => {
  const bridge = runShellBridge('shot-07')
  const pending = bridge.api.seek(30, 1000, false)
  assert.equal(bridge.toShot.length, 1, '宿主 seek 仍要下发给镜页')
  assert.equal(bridge.toShot[0].data.warmup, false, 'warmup 标记原样带下去（首帧 60 tick 只在首帧做）')
  bridge.emit({ type: 'wn:ack', shotId: 'shot-07', frame: 30, ok: true, animations: 1, driftMs: 0 }, bridge.shotWindow)
  for (const tick of bridge.timers) tick()
  const raw = await pending
  assert.match(raw, /"frame":30/u, '宿主等的 ack 必须能在 ACKS 里被页内轮询拿到')
})

// ── 2026-12-03 复查：ack 只按「数量变多」resolve，会把上一帧的迟到回执当成本帧的 ──
// 后果不是少一帧，而是**从那一刻起每一帧都错位一帧**（本帧 ack 留给下一帧消费），
// `judgeSeekAck` 只会报「帧号不符」，排查时看不出根因。
test('T-27 串帧防护：迟到的旧帧 ack 不许当本帧回执，必须等帧号对上', async () => {
  const bridge = runShellBridge('shot-07')
  const pending = bridge.api.seek(10, 333, false)
  assert.equal(bridge.toShot.length, 1, 'seek 先下发')

  // 上一帧（9）的 ack 迟到一步
  bridge.emit({ type: 'wn:ack', shotId: 'shot-07', frame: 9, ok: true, animations: 1, driftMs: 0 }, bridge.shotWindow)
  for (const tick of bridge.timers) tick()
  let settled = false
  void pending.then(() => { settled = true })
  await new Promise((done) => setImmediate(done))
  assert.equal(settled, false, '帧号不符的 ack 不能 resolve —— 否则整片从这里开始错位一帧')

  // 本帧 ack 到达才放行
  bridge.emit({ type: 'wn:ack', shotId: 'shot-07', frame: 10, ok: true, animations: 1, driftMs: 0 }, bridge.shotWindow)
  for (const tick of bridge.timers) tick()
  const raw = await pending
  assert.match(raw, /"frame":10/u, '拿到的必须是本帧的回执')
  assert.equal(bridge.api.acks(), '2', 'ack 计数仍要能报到（弹层 header 用它）')
})
