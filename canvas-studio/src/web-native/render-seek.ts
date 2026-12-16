/**
 * 移植署名 · HyperFrames（https://github.com/heygen-com/hyperframes，Apache-2.0）
 * 上游路径：packages/engine/src/services/frameCapture.ts
 * 上游 commit：740b389（v0.10.4）
 * 本文件为定向移植/同构改写，非逐字节复制；对账见
 * docs/plans/HTML原生渲染路线-需求文档-20261201.md §13-E。
 */
/**
 * seek 协议 + 帧就绪双门（CV-500 · T-10）。
 *
 * ## 为什么 seek 之后不能立刻截图
 *
 * 探针首测就踩过：`capturePage()` 抢在 GPU 合成之前，截到上一帧（WebGL 立方体残影）。
 * 时间轴 seek 只改了动画的 `currentTime`，**合成层是否已提交是另一件事**。所以有两道门
 * （§6.2 帧就绪双门）：
 * 1. **固定预热 tick** —— 照 HyperFrames `LOCKED_WARMUP_TICKS = 60`（原注释：
 *    "so `frameTimeTicks` is identical across hosts"）。连**次数**都要锁死：可变次数意味着
 *    同一帧在不同机器上走完的 tick 不同，位级差异会从「舍入」变成「不可复现」。
 * 2. **两拍 rAF** —— 一拍照在合成前，两拍保证「本帧已提交」（浏览器只保证 rAF 回调在
 *    合成前执行，第二拍才落在提交之后）。
 *
 * ## 为什么协议是 postMessage 而不是 `executeJavaScript` 直操作
 *
 * H2 要求用户 HTML 跑在 `sandbox="allow-scripts"` 的 opaque origin iframe 里，父页读不到
 * 它的 DOM/变量（也**不该**读：读得到就意味着 LLM 的 JS 能反打父页）。唯一通道是
 * postMessage：`seek` 进去、`ack` 回来，`ack` 里带**回读的 `currentTime`** 做校验
 * —— 不校验就只能相信它「应该」到位了，而 seek 失败在画面上常常是「看着正常」的。
 *
 * 本模块只产出**可测的纯函数 + 注入脚本字符串**；真窗口里的执行在 T-13 宿主。
 */

import { throwError } from '../error-system.js'

/**
 * 固定预热 tick 数（照 HF `frameTimeTicks` 的锁死策略，不许按机器/负载调整）。
 *
 * ⚠ **只能在镜页首帧做，不能逐帧做**：实测 60 次 rAF ≈ **1.1s/帧**（T-10 探针 120 帧 sweep
 * 1098.5ms/帧）。900 帧就是 16 分钟，而 §6.5 的预算是 3.5 分钟 —— 逐帧预热的代价是 5 倍超支。
 * 预热要解决的问题（`capturePage()` 抢在合成层提交前）只发生在**加载/稳定期**；逐帧只需
 * 保证「本帧已提交」，那由两拍 rAF 负责（执行记录 M-09 / D-13）。
 */
export const WARMUP_TICKS = 60

/** 回读 `currentTime` 的容差：同帧 seek 的读回偏差应远小于一帧，取 1ms。 */
export const READBACK_TOLERANCE_MS = 1

/** 控制桥的消息类型（父页与镜页共用）。 */
export const SEEK_MESSAGE = {
  seek: 'wn:seek',
  ack: 'wn:ack',
  ready: 'wn:ready',
} as const

export interface SeekRequest {
  readonly type: typeof SEEK_MESSAGE.seek
  readonly shotId: string
  readonly frame: number
  readonly timeMs: number
  /** `true` = 走 60 次预热 tick。**只在镜页首帧传 true**（见 WARMUP_TICKS 的成本注释）。 */
  readonly warmup: boolean
}

/** 帧号 → 时间轴毫秒。**全局帧号时钟**（含 delay 相位自然正确，真机实证）。 */
export function frameToMs(frame: number, fps: number): number {
  if (!Number.isFinite(frame) || frame < 0) throwError('CS-WEB-004', { detail: `帧号非法：${String(frame)}` })
  if (!Number.isFinite(fps) || fps <= 0) throwError('CS-WEB-004', { detail: `帧率非法：${String(fps)}` })
  return (frame / fps) * 1000
}

/** 镜时长 → 总帧数（向下取整：半帧不算一帧）。 */
export function frameCountOf(shotSeconds: number, fps: number): number {
  if (!Number.isFinite(shotSeconds) || shotSeconds <= 0) {
    throwError('CS-WEB-004', { detail: `镜时长非法：${String(shotSeconds)}` })
  }
  if (!Number.isFinite(fps) || fps <= 0) throwError('CS-WEB-004', { detail: `帧率非法：${String(fps)}` })
  return Math.floor(shotSeconds * fps)
}

export function seekRequestOf(shotId: string, frame: number, fps: number, warmup = false): SeekRequest {
  return { type: SEEK_MESSAGE.seek, shotId, frame, timeMs: frameToMs(frame, fps), warmup }
}

/**
 * 镜页内联的 seek runtime（§6.6 第 6 条：只允许这一段自研 JS，且必须内联）。
 *
 * 生成的是一段**自求值**代码（`new Function` 可直接跑），不是模块：沙箱下不能外链，
 * 也不该依赖任何全局变量。`shotId` 用来拒收别的镜页发来的消息（预览同时开多个镜）。
 */
export function seekRuntimeScript(shotId: string, hasThree = false, hasVideo = false): string {
  // 注意：模板串里不能出现反引号/`${`（本仓铁律），下面的拼接全部用 + 。
  // hasThree=false 时三个条件片段全是空串 ⇒ 输出与历史一字不变（既有镜回归承诺）。
  // 3D 分支照 S0 探针已验 9/9 的同构接线：applyTime 后调 renderAt(t 秒)，ready 等 buildReady，
  // ack 带 webgl:true。作者脚本不碰 currentTime，时间轴仍由本 runtime 独占（§3.5 受控白名单）。
  // 契约门（L2-d）：作者脚本声明了 data-wn-three 却没暴露 renderAt(t) 函数 ⇒ 每帧静默黑屏。
  // 显式发 ok=false 的 ack 并 return（不抛裸 Error：src/ 全局禁裸抛守卫），
  // 渲染侧 judgeSeekAck 立刻拒收，而不是渲完 576 帧才发现全黑。
  const threeRender = hasThree
    ? '      if (!window.__wn3d || typeof window.__wn3d.renderAt !== "function") {\n'
      + '        parent.postMessage({ type: "' + SEEK_MESSAGE.ack + '", shotId: SHOT_ID, frame: data.frame, ok: false, reason: "data-wn-three 镜缺 renderAt(t) 函数" }, "*");\n'
      + '        busy = false; return;\n'
      + '      }\n'
      + '      window.__wn3d.renderAt(data.timeMs / 1000);\n'
    : ''
  const threeAck = hasThree ? '        webgl: true,\n' : ''
  // 2026-12-16（R4）：页面含 `<video>` 时逐帧 seek。只改 `currentTime` 不够——视频帧要等
  // `seeked` 事件 + 可选 rVFC，否则截到的是上一帧；没 muted 的视频还可能真实播放（墙钟漂移）。
  // hasVideo=false 时下面所有片段都是空串 ⇒ 输出与历史一字不变（既有镜零回归）。
  const videoFns = hasVideo
    ? '  function videoList() { try { return document.querySelectorAll("video") } catch (e) { return [] } }\n'
      + '  function waitVideoEvent(target, name, ms) { return new Promise(function (resolve) { var done = false; function finish(ok) { if (done) return; done = true; target.removeEventListener(name, on); clearTimeout(timer); resolve(ok) } function on() { finish(true) } var timer = setTimeout(function () { finish(false) }, ms); target.addEventListener(name, on, { once: true }) }) }\n'
      + '  async function seekVideos(timeSec) {\n'
      + '    var list = videoList();\n'
      + '    var maxDrift = 0;\n'
      + '    for (var i = 0; i < list.length; i += 1) {\n'
      + '      var v = list[i];\n'
      + '      try { v.pause() } catch (e) {}\n'
      + '      if (v.readyState < 1) { await waitVideoEvent(v, "loadedmetadata", 10000) }\n'
      + '      if (v.readyState < 1) throw { message: "video#" + i + " 元数据未就绪（需 preload=auto 且素材须落镜目录）" };\n'
      + '      var dur = isFinite(v.duration) && v.duration > 0 ? v.duration : undefined;\n'
      + '      var target = dur === undefined ? timeSec : Math.min(timeSec, Math.max(0, dur - 0.001));\n'
      + '      if (v.readyState < 2) { await waitVideoEvent(v, "loadeddata", 5000) }\n'
      + '      if (Math.abs(v.currentTime - target) > 0.04) {\n'
      + '        var seeked = waitVideoEvent(v, "seeked", 3000);\n'
      + '        try { v.currentTime = target } catch (e) {}\n'
      + '        var ok = await seeked;\n'
      + '        if (!ok && Math.abs(v.currentTime - target) > 0.1) throw { message: "video#" + i + " seek 超时（target=" + target.toFixed(3) + "s）" };\n'
      + '        if (typeof v.requestVideoFrameCallback === "function") {\n'
      + '          await new Promise(function (resolve) { var done = false; var timer = setTimeout(function () { if (!done) { done = true; resolve(null) } }, 500); try { v.requestVideoFrameCallback(function () { if (!done) { done = true; clearTimeout(timer); resolve(null) } }) } catch (e) { if (!done) { done = true; clearTimeout(timer); resolve(null) } } });\n'
      + '        }\n'
      + '      }\n'
      + '      var drift = Math.abs(v.currentTime - target);\n'
      + '      if (drift > maxDrift) maxDrift = drift;\n'
      + '    }\n'
      + '    return { count: list.length, driftMs: maxDrift * 1000 };\n'
      + '  }\n'
    : ''
  const videoSeekCall = hasVideo ? '      var videoSeek = await seekVideos(data.timeMs / 1000);\n' : ''
  const videoAck = hasVideo
    ? '        videoSeeked: videoSeek.count,\n        videoDriftMs: videoSeek.driftMs,\n'
    : ''
  // ready 时序不能被契约门破坏：`waitReady()` 只认 wn:ready（ack 不置 READY），
  // 缺 renderAt 时若改发 ack，渲染侧会等满 15s 超时。所以这里照常发 ready，
  // 让首帧 seek 的 threeRender 抛错 → ack.ok=false 明确报错（渲染侧立刻拒收）。
  const readyLine = hasThree
    ? '  try { if (window.__wn3d && window.__wn3d.buildReady && typeof window.__wn3d.buildReady.then === "function") { window.__wn3d.buildReady.then(function () { parent.postMessage({ type: "' + SEEK_MESSAGE.ready + '", shotId: SHOT_ID }, "*") }) } else { parent.postMessage({ type: "' + SEEK_MESSAGE.ready + '", shotId: SHOT_ID }, "*") } } catch (e) {}\n'
    : '  try { parent.postMessage({ type: "' + SEEK_MESSAGE.ready + '", shotId: SHOT_ID }, "*") } catch (e) {}\n'
  return '(function () {\n'
    + '  var SHOT_ID = ' + JSON.stringify(shotId) + ';\n'
    + '  var WARMUP = ' + String(WARMUP_TICKS) + ';\n'
    + '  var busy = false;\n'
    + '  function nextFrame() { return new Promise(function (r) { requestAnimationFrame(function () { r(null) }) }) }\n'
    + '  function animations() {\n'
    + '    try { return document.getAnimations() } catch (e) { return [] }\n'
    + '  }\n'
    + '  function pauseAll() {\n'
    + '    var list = animations();\n'
    + '    for (var i = 0; i < list.length; i += 1) {\n'
    // pseudoElement 上的动画（::before 等）无法单独 seek，跳过并把数量报回去。
    + '      try { if (!list[i].pseudoElement) list[i].pause() } catch (e) {}\n'
    + '    }\n'
    + '    return list.length;\n'
    + '  }\n'
    + '  function applyTime(timeMs) {\n'
    + '    var list = animations(); var dived = 0; var drift = 0;\n'
    + '    for (var i = 0; i < list.length; i += 1) {\n'
    + '      if (list[i].pseudoElement) continue;\n'
    + '      try {\n'
    + '        list[i].currentTime = timeMs;\n'
    + '        dived += 1;\n'
    + '        var now = typeof list[i].currentTime === "number" ? list[i].currentTime : NaN;\n'
    + '        if (!isNaN(now)) { var d = Math.abs(now - timeMs); if (d > drift) drift = d; }\n'
    + '      } catch (e) {}\n'
    + '    }\n'
    + '    return { seeked: dived, driftMs: drift };\n'
    + '  }\n'
    + videoFns
    + '  async function handle(data) {\n'
    + '    if (!data || data.type !== "' + SEEK_MESSAGE.seek + '" || data.shotId !== SHOT_ID) return;\n'
    + '    if (busy) { parent.postMessage({ type: "' + SEEK_MESSAGE.ack + '", shotId: SHOT_ID, frame: data.frame, ok: false, reason: "busy" }, "*"); return; }\n'
    + '    busy = true;\n'
    + '    try {\n'
    + '      var total = pauseAll();\n'
    + '      var applied = applyTime(data.timeMs);\n'
    + threeRender
    + videoSeekCall
    // 门 ①（仅首帧，由调用方显式声明）：固定次数预热 tick，次数锁死、跨机一致。
    // 逐帧做它是 1.1s/帧（实测），900 帧会从 3.5 分钟变成 16 分钟 —— 见 WARMUP_TICKS 注释。
    + '      if (data.warmup === true) { for (var t = 0; t < WARMUP; t += 1) await nextFrame(); }\n'
    // 门 ②：两拍 rAF 确认合成层已提交
    + '      await nextFrame(); await nextFrame();\n'
    + '      parent.postMessage({\n'
    + '        type: "' + SEEK_MESSAGE.ack + '", shotId: SHOT_ID, frame: data.frame, ok: true,\n'
    + '        animations: total, seeked: applied.seeked, driftMs: applied.driftMs,\n'
    + threeAck
    + videoAck
    + '        warmupTicks: data.warmup === true ? WARMUP : 0\n'
    + '      }, "*");\n'
    + '    } catch (err) {\n'
    + '      parent.postMessage({ type: "' + SEEK_MESSAGE.ack + '", shotId: SHOT_ID, frame: data.frame, ok: false, reason: String(err && err.message || err) }, "*");\n'
    + '    } finally { busy = false }\n'
    + '  }\n'
    + '  addEventListener("message", function (event) { handle(event.data) });\n'
    + readyLine
    + '})();\n'
}

export interface SeekAck {
  readonly ok: boolean
  readonly detail: string
  readonly animations: number
  readonly driftMs: number
}

/**
 * 判 ack。**没有回执一律判失败** —— 「父页没收到消息」与「帧就到了」在渲染侧是两种完全
 * 不同的状态，混起来会让串帧变成静默缺陷（T-17 的 SSIM 对照就是据此定位的）。
 */
export function judgeSeekAck(raw: string | undefined, expectedFrame: number): SeekAck {
  if (raw === undefined || raw.trim() === '') {
    return { ok: false, detail: '没有收到 seek 回执（iframe 未就绪 / 脚本未内联 / 消息被 CSP 拦）', animations: 0, driftMs: 0 }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, detail: `seek 回执不是 JSON：${raw.slice(0, 80)}`, animations: 0, driftMs: 0 }
  }
  if (parsed === null || typeof parsed !== 'object') {
    return { ok: false, detail: 'seek 回执不是对象', animations: 0, driftMs: 0 }
  }
  const ack = parsed as Record<string, unknown>
  const animations = typeof ack.animations === 'number' ? ack.animations : 0
  const driftMs = typeof ack.driftMs === 'number' ? ack.driftMs : Number.POSITIVE_INFINITY
  if (ack.ok !== true) {
    const reason = typeof ack.reason === 'string' ? ack.reason : '未说明原因'
    return { ok: false, detail: `seek 失败：${reason}`, animations, driftMs }
  }
  if (ack.frame !== expectedFrame) {
    return { ok: false, detail: `seek 回执的帧号不符：期望 ${String(expectedFrame)}，回执 ${String(ack.frame)}`, animations, driftMs }
  }
  if (!Number.isFinite(driftMs)) {
    return { ok: false, detail: 'seek 回执缺 driftMs（无法证明动画真的到位）', animations, driftMs: 0 }
  }
  if (driftMs > READBACK_TOLERANCE_MS) {
    return {
      ok: false,
      detail: `回读 currentTime 偏差 ${driftMs.toFixed(2)}ms 超过 ${String(READBACK_TOLERANCE_MS)}ms（动画没到位）`,
      animations,
      driftMs,
    }
  }
  return {
    ok: true,
    detail: animations === 0
      ? '静态镜（无动画）seek 到位'
      : `${String(animations)} 个动画 seek 到位，回读偏差 ${driftMs.toFixed(2)}ms`,
    animations,
    driftMs,
  }
}
