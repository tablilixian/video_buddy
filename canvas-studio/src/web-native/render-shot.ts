/**
 * 单镜渲染编排（CV-500 · T-20）：预检门 → 隐藏窗口 → 逐帧 seek + 抓帧 → 编码 → 回执。
 *
 * ## 本模块**不 import electron**
 *
 * 建窗、截图、`executeJavaScript` 都由调用方注入（生产实现在 `render-window.ts`，探针与测试
 * 各自给假窗口）。这不是为了「解耦好看」：真起 Electron 的代码在 node 测试里跑不了，
 * 而这条链路上最容易错的三件事 —— 预检 FAIL 却启动了渲染、几何不符却继续跑完 900 帧、
 * 取消后窗口没关 —— 恰恰都能在假窗口下精确断言。
 *
 * ## 三条判据落在哪
 *
 * | §15.3 T-20 判据 | 落点 |
 * |---|---|
 * | 预检 FAIL **不启动渲染** | `shouldStartRender` 在**建窗之前**判，未过直接返回 |
 * | 回执七字段齐全 | `RenderReceipt` + `receiptLines`（缺字段 = 编译期就红） |
 * | 取消 60s 内释放 / 零残留 / 清临时产物 | `cancel()` 一次性做三件事，`judgeCancelRelease` 验 |
 *
 * ## 几何为什么要「量两次」
 *
 * 1x 屏上 A 档靠「窗口开 2×画幅 + zoom 2」追 2x，隐藏窗口的 DIP 有可能被系统钳到屏幕尺寸
 * （决策 G 的未定项）。钳住 ⇒ 视口/ap 截图对不上 ⇒ 降级到 C 档，**重建窗口再量一次**
 * （`settleGeometry` 的第二个 probe 参数）。同一份 probe 判两次等于假装重建没发生。
 */

import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { throwError } from '../error-system.js'
import { probeMediaDuration } from '../ffmpeg-run.js'
import { frameCountOf, frameToMs, judgeSeekAck } from './render-seek.js'
import { degradeTo1x, judgeGeometry, planWindowForTier, settleGeometry, type GeometryProbe, type GeometryVerdict, type WindowPlan } from './render-host.js'
import { frameBytesOf, outputSizeOf, startEncode, writeCoverFrame, type EncodeSession } from './encode.js'
import { DEFAULT_CANVAS, preflightFile, type PreflightResult } from './preflight.js'
import { loadHtmlDocument } from './document.js'
import { readShotBindings, shotPaths } from './workspace.js'
import { createProgressBridge, judgeStall } from './progress.js'
import { createStageTimer } from './render-timing.js'
import {
  bitrateMbps,
  receiptLines,
  renderPlanOf,
  ROUTE_LABEL,
  shouldStartRender,
  type RenderQuality,
  type RenderReceipt,
} from './render-receipt.js'

/** 页面就绪（seek runtime 上线）的最长等待。冷启 + 61 个动画的真机实测 < 8s，留足余量。 */
export const READY_TIMEOUT_MS = 30_000

/**
 * 停滞看门狗的轮询间隔。比 `PROGRESS_STALL_MS`（90s）小两个量级就够了 ——
 * 看门狗只负责「发现得及时」，判据本身在 `progress.ts`，两处别各写一套阈值。
 */
export const STALL_POLL_MS = 5_000

/** 宿主侧与 Electron 的**最小接触面**（生产实现见 `render-window.ts`）。 */
export interface ShotRenderWindow {
  load(url: string): Promise<void>
  /** H3：每次建窗都要显式设（origin 级持久化会继承上次的值）。 */
  setZoom(factor: number): void | Promise<void>
  /** 页内表达式求值（eval 语义：裸 `return` 是语法错）。 */
  evaluate(script: string): Promise<unknown>
  /** H5：BGRA 位图（不是 PNG）。 */
  captureBitmap(): Promise<Uint8Array>
  /** `capturePage().getSize()`（物理像素）—— 几何断言要用，不能从 BGRA 长度反推。 */
  captureSize(): Promise<{ readonly width: number; readonly height: number }>
  /** 只给封面用。 */
  capturePng(): Promise<Uint8Array>
  /**
   * 可选：截 PNG 并把最长边缩到 `maxEdge` 以内（静帧预览用 —— 3 张 4K PNG 喂给
   * `read_image` 又慢又没必要）。不实现时静帧探测回落到 `capturePng()`。
   */
  capturePngScaled?(maxEdge: number): Promise<Uint8Array>
  destroy(): void
}

export interface RenderShotDeps {
  readonly createWindow: (plan: WindowPlan) => Promise<ShotRenderWindow> | ShotRenderWindow
  /** `display.scaleFactor`（主进程侧取；本模块不碰 electron）。 */
  readonly displayDpr: number
  readonly ffmpegPath: string
  /** 注入点（测试换假实现；缺省用真实现）。 */
  readonly probe?: typeof preflightFile
  readonly startEncode?: (options: Parameters<typeof startEncode>[0]) => EncodeSession
  readonly probeDuration?: (path: string, ffmpegPath?: string) => Promise<number>
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
  readonly log?: (message: string) => void
  /**
   * 看门狗轮询间隔（缺省 `STALL_POLL_MS`）。注入点只为一个理由：让「挂死会释放窗口」
   * 这条能跑成秒级的行为测试 —— 真等 90s 才判死的用例没人会在冒烟里留着。
   */
  readonly stallPollMs?: number
}

export interface RenderShotRequest {
  /** 项目磁盘目录（`registry.dirOf(projectId)`），见 `paths.ts` 头注。 */
  readonly projectDir: string
  readonly projectId: string
  readonly shotId: string
  /** 设计画布（页面布局坐标系）；缺省用页面 `data-canvas` 声明，再缺省 1920×1080（`DEFAULT_CANVAS`）。 */
  readonly canvas?: { readonly width: number; readonly height: number } | undefined
  /**
   * 成片输出尺寸（项目 OutputSpec 的宽高）；缺省沿用旧的「档位 × 画幅」换算。
   * 传入后编码器会缩放到该尺寸，回执也按产物真实尺寸上报。
   */
  readonly outputSize?: { readonly width: number; readonly height: number } | undefined
  readonly fps: number
  /** 镜时长（秒）；缺省读页面 `data-shot-seconds`（决策 I：以分镜为准）。 */
  readonly shotSeconds?: number | undefined
  readonly quality?: RenderQuality
  readonly shellUrl: string
  readonly outputPath: string
  readonly coverPath?: string | undefined
  readonly signal?: AbortSignal | undefined
  readonly onProgress?: (info: { readonly frame: number; readonly totalFrames: number }) => void
  /**
   * 只渲一段帧区间（T-30 分片并行用；缺省 = 全片）。
   *
   * 语义是**绝对帧号**：`fromFrame` 含、`toFrameExclusive` 不含，`seek` 直接跳到绝对帧，
   * 不做「片内从 0 开始」的换算 —— 页面动画只认绝对时间，片内相对帧会让每片的第 0 帧
   * 都变成片头（拼出来一段一段重播）。
   *
   * 分片时 `totalFrames` 仍是全片帧数：进度桥报的是「全片完成到几成」，不是「本片」。
   */
  readonly frameRange?: { readonly fromFrame: number; readonly toFrameExclusive: number }
}

export interface RenderShotOutcome {
  /** 是否真的启动了渲染（预检未过 = false）。 */
  readonly started: boolean
  readonly ok: boolean
  readonly cancelled: boolean
  readonly preflight: PreflightResult
  readonly receipt?: RenderReceipt | undefined
  /** 窗口已销毁 / 临时产物已清（取消判据的两个可观测事实）。 */
  readonly windowReleased: boolean
  readonly tempCleaned: boolean
  readonly note: string
}

const sleepDefault = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms) })

/**
 * 读页面自报的就绪状态（`window.__wn.ready()` 返回 `"1"`）。
 *
 * `timeoutMs` 缺省 `READY_TIMEOUT_MS`（整片渲染）；静帧探测（`preview-stills.ts`）用更短的
 * 超时 —— 预览是「看一眼」，不该为坏页干等 30s。
 */
export async function waitReady(
  win: ShotRenderWindow,
  sleep: (ms: number) => Promise<void>,
  now: () => number,
  timeoutMs: number = READY_TIMEOUT_MS,
): Promise<boolean> {
  const deadline = now() + timeoutMs
  while (now() < deadline) {
    if (await win.evaluate('window.__wn && window.__wn.ready() === "1"') === true) return true
    await sleep(100)
  }
  return false
}

/**
 * 渲染一镜。**预检未过直接返回，不建窗**。
 *
 * 抛错只用于「根本没法开始」的入参错误（镜时长缺失 / 画幅奇数）：那必须让调用方看见，
 * 不能伪装成一次「渲了但失败」。
 */
export async function renderShot(request: RenderShotRequest, deps: RenderShotDeps): Promise<RenderShotOutcome> {
  const now = deps.now ?? (() => Date.now())
  const sleep = deps.sleep ?? sleepDefault
  const log = deps.log ?? (() => {})
  const paths = shotPaths(request.projectDir, request.projectId, request.shotId)
  const shot = `${request.projectId}/${request.shotId}`
  // B4-1：从**预检之前**就开始记 —— 预检也是墙钟的一部分，不记就会让分母比实际小，
  // 所有百分比一起偏大。快照里的 totalMs 与本函数的 elapsedMs 口径不同（后者从建窗前
  // 起算），两处都保留：一个给「本次渲染花在哪」，一个给回执的「耗时」。
  const timer = createStageTimer(now)

  // CV-502 · S1：预检对的是**盘上**的 data.json，不是「上次写入时传的那份」。
  // 此前这里不传 `bindings`，WN-07 在没给 data 时直接放行，键名对账被留给下发时的
  // `applyBindings` —— 而它抛的错被路由吞掉、页面原样下发 ⇒ 占位文本入片，回执却写
  // 「预检全过」（真机 2026-12-04：15 次写入预检全过，文字没了是用户看出来的）。
  // 文件不存在 = 有意的静态镜，照旧不判；文件在但读不出来 ⇒ `bindingsError` 判 error。
  const dataOnDisk = await readShotBindings(paths.dataPath)
  const preflight = await timer.wrap('preflight', async () => (deps.probe ?? preflightFile)(paths.htmlPath, {
    ...(request.shotSeconds === undefined ? {} : { shotSeconds: request.shotSeconds }),
    ...(request.canvas === undefined ? {} : { canvas: request.canvas }),
    fps: request.fps,
    ...(dataOnDisk.bindings === undefined ? {} : { bindings: dataOnDisk.bindings }),
    ...(dataOnDisk.error === undefined ? {} : { bindingsError: dataOnDisk.error }),
  }))
  const gate = shouldStartRender(preflight)
  if (!gate.start) {
    log(`[canvas-studio] ${shot} ${gate.note}`)
    return {
      started: false, ok: false, cancelled: false, preflight,
      windowReleased: true, tempCleaned: true, note: gate.note,
    }
  }

  // 帧数：分镜给的时长优先，其次页面声明（决策 I 的闭环）。
  const doc = await loadHtmlDocument(paths.htmlPath)
  const shotSeconds = request.shotSeconds ?? doc.declaredShotSeconds
  if (shotSeconds === undefined) {
    throwError('CS-WEB-004', {
      detail: `镜时长未知：${shot} 既没传 shotSeconds，页面也没有 data-shot-seconds`,
    })
  }
  // 画幅：调用方给的优先，其次页面声明，最后出厂默认（与预检同一套回退，两处不许各说一套）。
  const canvas = request.canvas ?? doc.declaredCanvas ?? DEFAULT_CANVAS
  const totalFrames = frameCountOf(shotSeconds, request.fps)
  // T-30 分片：帧区间缺省是全片。越界一律拒 —— 静默钳到全片会让「分片拼起来比计划
  // 少一截」看起来像成功（拼接那侧只比总时长，差一帧内也算过）。
  const fromFrame = request.frameRange?.fromFrame ?? 0
  const endFrame = request.frameRange?.toFrameExclusive ?? totalFrames
  if (!Number.isInteger(fromFrame) || !Number.isInteger(endFrame)
    || fromFrame < 0 || endFrame > totalFrames || fromFrame >= endFrame) {
    throwError('CS-WEB-004', {
      detail: `帧区间非法：[${String(fromFrame)}, ${String(endFrame)}) —— 必须落在 [0, ${String(totalFrames)}) 内且起小于止`,
    })
  }
  const expectedFrames = endFrame - fromFrame
  const quality = request.quality ?? 'high'
  const planInfo = renderPlanOf(quality)
  let windowPlan = planWindowForTier(canvas, deps.displayDpr, planInfo.tier)
  log(`[canvas-studio] ${shot} 计划：${windowPlan.tier} 窗口 ${String(windowPlan.windowWidth)}×${String(windowPlan.windowHeight)} DIP `
    + `zoom=${String(windowPlan.zoomFactor)} ⇒ 期望 ${String(windowPlan.expectedWidth)}×${String(windowPlan.expectedHeight)}；`
    + `${String(totalFrames)} 帧 @${String(request.fps)}fps`)

  // TS 会在第一次 `=== true` 之后把 `aborted` 收窄成 `false|undefined`（signal 是 readonly），
  // 所以取消检查统一走这个函数，避免「第一处判过、后面全被当成不可能」。
  const isAborted = (): boolean => request.signal?.aborted === true
  const startedAt = now()
  let win = await deps.createWindow(windowPlan)
  let windowReleased = false
  let tempCleaned = false
  let encode: EncodeSession | undefined
  // T-14 收尾：看门狗状态放在 try 外 —— catch 要读 `stallDetail` 才能把「页面挂死」
  // （可重跑）与「其他异常」（要改代码）分开报，否则只会抛出「Object has been destroyed」。
  let stallDetail = ''
  let watchdog: ReturnType<typeof setInterval> | undefined

  const release = async (reason: string): Promise<void> => {
    if (!windowReleased) {
      try { win.destroy() } catch { /* 已在销毁中 */ }
      windowReleased = true
      log(`[canvas-studio] ${shot} 窗口已释放（${reason}）`)
    }
  }
  const cleanup = async (): Promise<void> => {
    // 半截 mp4 必须删：它会让下一次渲染的 `-y` 与「产物存在即成功」的判断同时失真。
    if (existsSync(request.outputPath)) {
      await rm(request.outputPath, { force: true }).catch(() => undefined)
    }
    if (request.coverPath !== undefined && existsSync(request.coverPath)) {
      await rm(request.coverPath, { force: true }).catch(() => undefined)
    }
    tempCleaned = true
  }
  const cancel = async (why: string): Promise<RenderShotOutcome> => {
    const reason = why === '' ? '用户取消' : why
    // 取消也要停看门狗：它是 ref 着的 interval，漏停会让**进程永远退不出去**
    // （取消后的等待者早已返回，没人再需要它判停滞）。真机侧表现为渲染进程残留；
    // 冒烟侧表现为 `node --test` 跑到最后一批就不再前进（零输出、无失败）。
    if (watchdog !== undefined) clearInterval(watchdog)
    await encode?.abort(reason).catch(() => undefined)
    await release(`cancelled: ${reason}`)
    await cleanup()
    const elapsed = now() - startedAt
    return {
      started: true, ok: false, cancelled: true, preflight,
      windowReleased, tempCleaned,
      note: `已取消（${reason}）：窗口已释放、ffmpeg 已终止、临时产物已清理；耗时 ${(elapsed / 1000).toFixed(1)}s。该镜未产出，可直接重跑`,
    }
  }

  try {
    // ── 就绪门 ──
    // B4-1：`load` 含 load + setZoom + waitReady —— 三者都是「一次性的环境成本」，
    // 拆开记没有意义（分片并行也得每片付一次，正是要观察的那笔固定开销）。
    const ready = await timer.wrap('load', async () => {
      await win.load(request.shellUrl)
      await win.setZoom(windowPlan.zoomFactor)
      return await waitReady(win, sleep, now)
    })
    if (!ready) {
      await release('ready-timeout')
      await cleanup()
      return {
        started: true, ok: false, cancelled: false, preflight, windowReleased, tempCleaned,
        note: `镜页 ${String(READY_TIMEOUT_MS / 1000)}s 内未就绪（seek runtime 未上线）—— 先查桌面壳 renderer token 闸：`
          + '镜页跑在 `sandbox="allow-scripts"` 的 opaque iframe 里，若 `frame.origin="null"` 的子框架请求被桌面壳判 403，'
          + '页面会白页且 runtime 永不 ready（真机已复现）；排除后再查页面语法错、`data-shot-seconds` 缺失、下发路由没注入 runtime',
      }
    }
    if (isAborted()) return await cancel('准备阶段收到取消')

    // ── 几何门（A 档不过就重建窗口降 C 档，再量一次）──
    //
    // 注意别直接拿 `settleGeometry(plan, first)` 当判据：**只有一份 probe 时它会把
    // retry-1x 折成 fail**（「决定降级但没采到降级后的几何不能当通过」）。这里要先用
    // `judgeGeometry` 问「是不是该降级」，降级 → 重建 → 采第二份 → 再交给 `settleGeometry`。
    const aPlan = windowPlan
    // B4-1：几何段包含「量 → 可能降级重建 → 再量」，降级那条路的重建成本算在这里
    // （不算 `load`）：它由几何断言触发，混进加载会让「加载为什么忽快忽慢」查不清。
    const geometryStartedAt = now()
    const first = await geometryOf(win)
    let verdict: GeometryVerdict = judgeGeometry(first, aPlan)
    if (verdict.kind === 'retry-1x') {
      log(`[canvas-studio] ${shot} A 档几何不成立（${verdict.detail}）⇒ 降 C 档重建窗口`)
      await release('degrade-1x')
      windowPlan = degradeTo1x(aPlan, verdict.detail)
      win = await deps.createWindow(windowPlan)
      windowReleased = false
      await win.load(request.shellUrl)
      await win.setZoom(windowPlan.zoomFactor)
      if (!await waitReady(win, sleep, now)) {
        await release('ready-timeout-1x')
        await cleanup()
        return {
          started: true, ok: false, cancelled: false, preflight, windowReleased, tempCleaned,
          note: '降 C 档后镜页仍不就绪（环境异常，不是页面问题）',
        }
      }
      const settled = settleGeometry(aPlan, first, await geometryOf(win))
      windowPlan = settled.plan
      verdict = settled.verdict
    }
    if (verdict.kind === 'fail') {
      await release('geometry-fail')
      await cleanup()
      return {
        started: true, ok: false, cancelled: false, preflight, windowReleased, tempCleaned,
        note: `几何断言未过，已在写第一帧之前停下：${verdict.detail}`,
      }
    }
    log(`[canvas-studio] ${shot} 几何：${verdict.detail}`)
    timer.add('geometry', now() - geometryStartedAt)

    // ── 编码 + 逐帧 ──
    const outW = windowPlan.expectedWidth
    const outH = windowPlan.expectedHeight
    const expectedBytes = frameBytesOf(outW, outH)
    // CV-500 批 D2：C 档在 Retina 上截到的是「画幅 × DPR」，产物必须是画幅 ——
    // 交给编码器 `scale` 回去（唯一换算点 `outputSizeOf`，别在调用方各乘一次）。
    // 2026-12-03：规格必须取**降级后的实际档位**。用 `planInfo.tier` 时，1x 屏降 C 档那条路
    // 会按 A-4k 算出 3840×2160，把 1920 的采集图放大成 4K 糊片，回执还写着「已出 4K」。
    const effectiveTier = windowPlan.degraded === '1x' ? 'C-1080p' : planInfo.tier
    // 成片尺寸以项目 OutputSpec 为准；只有旧调用方没传 outputSize 时才回落到档位换算。
    const finalSize = request.outputSize ?? outputSizeOf(effectiveTier, canvas)
    const scaleTo = finalSize.width === outW && finalSize.height === outH ? undefined : finalSize
    encode = (deps.startEncode ?? startEncode)({
      ffmpegPath: deps.ffmpegPath,
      outputPath: request.outputPath,
      width: outW,
      height: outH,
      fps: request.fps,
      quality: planInfo.encodeQuality,
      ...(scaleTo === undefined ? {} : { scaleTo }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    })
    // 局部别名：`encode` 是可选的模块级变量，进入箭头函数后 TS 收窄会失效
    // （`timer.wrap('encode', () => encode.pushFrame(...))` 直接报 possibly undefined）。
    const encoder = encode
    const bridge = createProgressBridge({
      totalFrames,
      // 看门狗拿 `now()` 算「距上次进度多久」，桥必须用**同一个时钟**记账 ——
      // 不传的话桥走 `Date.now`，两个时钟一比就是两套时间轴（测试注入虚拟时钟时
      // 直接算出负数 idle，判据永远不成立，退化成永久挂死）。
      now,
      report: (progress) => {
        log(`[canvas-studio] ${shot} 进度 ${String(Math.round(progress * 0.1) * 10)}%`)
      },
    })

    // ── 停滞看门狗（T-14 收尾，2026-12-03）──
    //
    // 为什么必须是**独立定时器**，而不是在循环里顺手判一下：主循环卡在
    // `await win.evaluate(...)` 上，页面挂死时那个 promise **永不 settle** ——
    // 把 judgeStall 放进循环等于让挂死的帧自己报挂死，那行代码永远不会执行。
    // 唯一能解开的手段是销毁窗口：evaluate 会以「对象已销毁」reject，主循环的
    // await 才返回，catch 才有机会判 stalled 并给可照做的告警。
    //
    // 判据只看「上次进度变化距今多久」（progress.ts 的口径），不看到底跑了多久：
    // 长片本来就慢，按墙钟判会把正常渲染误杀。
    watchdog = setInterval(() => {
      if (stallDetail !== '') return
      const verdict = judgeStall({
        renderedFrames: Math.floor(bridge.maxProgress() * totalFrames),
        totalFrames,
        lastProgressAt: bridge.lastReportAt(),
        now: now(),
      })
      if (!verdict.stalled) return
      stallDetail = verdict.detail
      log(`[canvas-studio] ${shot} ${verdict.detail} ⇒ 销毁窗口释放`)
      try { win.destroy() } catch { /* 已在销毁中 */ }
    }, deps.stallPollMs ?? STALL_POLL_MS)

    let badAck = 0
    let firstAckDetail = ''
    for (let frame = fromFrame; frame < endFrame; frame += 1) {
      if (isAborted()) return await cancel(`第 ${String(frame)} 帧处收到取消`)
      // B4-1：三段分开记 —— seek（页面内脚本）、抓帧（宿主 BGRA 拷贝）、编码推送（管道写）
      // 是三种完全不同的成本。合成一个「逐帧循环耗时」就查不出瓶颈在哪一段。
      const raw = await timer.wrap('seek', async () => win.evaluate(
        // 门① 的预热必须给**本次渲染的第一帧**，不是绝对第 0 帧：分片时第 1 片从第 360 帧
        // 开窗，`frame === 0` 永远为假 ⇒ 那一片整片缺少固定次数预热 tick，而合成的首帧
        // 恰好是最容易「合成层还没提交」的一帧。分片默认关，所以这条只在显式开片时踩到。
        `window.__wn.seek(${String(frame)}, ${String(frameToMs(frame, request.fps))}, ${frame === fromFrame ? 'true' : 'false'})`,
      ))
      const ack = judgeSeekAck(typeof raw === 'string' ? raw : undefined, frame)
      if (!ack.ok) {
        badAck += 1
        if (firstAckDetail === '') firstAckDetail = `第 ${String(frame)} 帧：${ack.detail}`
      }
      const bitmap = await timer.wrap('capture', async () => win.captureBitmap())
      if (bitmap.length !== expectedBytes) {
        // 尺寸不符会让整片错位，且只在播放时才发现 ⇒ 立刻停，不吞。
        if (watchdog !== undefined) clearInterval(watchdog)
        await encode.abort('frame-size-mismatch').catch(() => undefined)
        await release('frame-size-mismatch')
        await cleanup()
        return {
          started: true, ok: false, cancelled: false, preflight, windowReleased, tempCleaned,
          note: `第 ${String(frame)} 帧位图 ${String(bitmap.length)}B ≠ 期望 ${String(expectedBytes)}B（${String(outW)}×${String(outH)}）`,
        }
      }
      if (frame === 0 && request.coverPath !== undefined) {
        await writeCoverFrame(await win.capturePng(), request.coverPath)
      }
      await timer.wrap('encode', async () => encoder.pushFrame(bitmap))
      bridge.onFrame(frame)
      request.onProgress?.({ frame, totalFrames })
    }

    const encoded = await timer.wrap('finish', async () => encoder.finish())
    await release('rendered')
    const probed = await timer.wrap('probe', async () => (deps.probeDuration ?? probeMediaDuration)(request.outputPath, deps.ffmpegPath))
    const durationSeconds = probed > 0 ? probed : encoded.frames / request.fps
    const receipt: RenderReceipt = {
      shot,
      preflightOk: preflight.ok,
      preflightErrors: preflight.errors,
      frames: encoded.frames,
      durationSeconds,
      durationProbed: probed > 0,
      outputPath: request.outputPath,
      // 2026-12-03 真机：draft 档在 Retina 上是「采集 2160×3840 → 缩到 1080×1920 出片」，
      // 回执却报了采集尺寸（2160×3840），与盘上的 mp4 对不上 —— 判据「回执要诚实」当场挂。
      // 上报**产物**尺寸：缩放过就是 `finalSize`，没缩过才等于采集尺寸。
      width: finalSize.width,
      height: finalSize.height,
      bytes: encoded.bytes,
      bitrateMbps: bitrateMbps(encoded.bytes, durationSeconds),
      // 降级时档位标注必须跟着变：A 档的标签配 1080p 的尺寸，回执自相矛盾（真机最容易
      // 照着标签写「已出 4K」）。`degraded` 与 `label` 两处都改。
      plan: windowPlan.degraded === '1x'
        ? { ...planInfo, tier: 'C-1080p' as const, captureScale: 1 as const, label: `${planInfo.label} → 降级 C 档（1x 原生）` }
        : { ...planInfo, tier: windowPlan.tier },
      degraded: windowPlan.degraded === '1x',
      ...(windowPlan.degradeReason === undefined ? {} : { degradeReason: windowPlan.degradeReason }),
      ...(request.coverPath === undefined ? {} : { coverPath: request.coverPath }),
      elapsedMs: now() - startedAt,
      // B4-1：逐段计时（**帧数用本片的**，分片时才算得出真的每帧均摊）。
      timings: timer.snapshot(expectedFrames),
      route: ROUTE_LABEL,
    }
    const notes = [receiptLines(receipt).join('\n')]
    if (watchdog !== undefined) clearInterval(watchdog)
    if (encoded.frames !== expectedFrames) {
      notes.push(`⚠ 编码帧数 ${String(encoded.frames)} ≠ 计划 ${String(expectedFrames)}（管道中途丢帧，需重跑）`)
    }
    if (badAck > 0) {
      notes.push(`⚠ ${String(badAck)} 帧 seek 回执未过（首个：${firstAckDetail}）—— 成片可能有个别帧错位`)
    }
    return {
      started: true,
      ok: encoded.frames === expectedFrames && badAck === 0,
      cancelled: false,
      preflight,
      receipt,
      windowReleased,
      tempCleaned,
      note: notes.join('\n'),
    }
  } catch (cause) {
    if (watchdog !== undefined) clearInterval(watchdog)
    await encode?.abort(cause).catch(() => undefined)
    await release('error')
    await cleanup()
    // 停滞是可重跑的问题，不是代码 bug：给一条能照做的告警，别把
    // 「Object has been destroyed」这种内部异常原样抛给模型（它只会照着编一个理由）。
    if (stallDetail !== '') {
      return {
        started: true, ok: false, cancelled: false, preflight, windowReleased, tempCleaned,
        note: `渲染停滞：${stallDetail}\n`
          + '窗口已销毁、ffmpeg 已终止、临时产物已清理，该镜未产出。两条排查方向：'
          + '① 用 `web_preview_open` 打开这镜，把进度条拖到停滞帧附近看是否卡死（多半是无限循环或同步长任务）；'
          + '② 把该帧附近的动画改成纯函数插值（WN-02 只查不确定性，查不出死循环）。改完直接重跑，不用清缓存。',
      }
    }
    throw cause
  }
}

/**
 * 采一次几何：页内读视口/DPR，宿主读 `capturePage().getSize()`。
 *
 * 为什么两者都要：视口对但截图不对 = 静默 1x（隐藏的降级，必须抓出来）；
 * 截图对但视口不对 = 画面被裁（尺寸对也没意义）。判据在 `judgeGeometry`。
 */
export async function geometryOf(win: ShotRenderWindow): Promise<GeometryProbe> {
  const raw = await win.evaluate('window.__wn.geometry()')
  let parsed: { innerWidth?: unknown; innerHeight?: unknown; dpr?: unknown } = {}
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) as typeof parsed : {}
  } catch {
    parsed = {}
  }
  const size = await win.captureSize()
  return {
    innerWidth: Number(parsed.innerWidth ?? 0),
    innerHeight: Number(parsed.innerHeight ?? 0),
    dpr: Number(parsed.dpr ?? 0),
    captureWidth: size.width,
    captureHeight: size.height,
  }
}
