/**
 * web-native 渲染宿主（CV-500 · T-13）。
 *
 * 本模块只放**能脱离 Electron 单测的判定逻辑**：窗口尺寸计划、首帧几何断言、1x 屏降级裁决。
 * 真建窗 / 真截图在 `render-host-electron.ts`（依赖注入），工单与超时在 T-14 接。
 *
 * ## H3 的因果链（三条实测结论，决定了下面的每一个分支）
 *
 * 1. **输出尺寸只由「窗口 DIP × 物理 DPR」决定**。`capturePage()` 返回的是物理像素，
 *    与 CSS 视口宽无关。1920 DIP / DPR2 → 3840×2160；1920 DIP + `deviceScaleFactor:1`
 *    → **仍是 3840×2160**（dsf 对 capture 无效）。
 * 2. **`enableDeviceEmulation` 不能改输出尺寸**，且建窗前调用直接 SIGSEGV。本模块**不出现**
 *    这个 API，判据里也钉死「不得出现改尺寸用法」。
 * 3. **`zoomFactor` 是 origin 级持久化的**，新窗口会继承上一次设置 ⇒ 每次必须显式设、
 *    设完必须断言。靠「默认值应该是 1」会得到一台机器的遗留 zoom 值，画面被放大裁切。
 *
 * ## 为什么 1x 屏要「建大于屏幕的隐藏窗口」
 *
 * 1x 屏上 DPR=1，`窗口 DIP × 1` 最多等于窗口尺寸。要出 2× 画幅只有一条路：窗口 DIP 开到
 * `2×画幅`、再 `zoomFactor: 2` 把 CSS 视口除回来，令 `innerWidth` 仍等于画幅。
 * **但「隐藏窗口的 DIP 是否被系统钳到屏幕尺寸」未验**（决策 G）—— 所以本模块把它判成
 * `retry-1x` 而不是直接 fail：被钳是环境限制，不是代码错误，处置是降级并**显式标记**。
 * 静默 1x 才是失败（回执里没有 `degraded` 却是 1x 尺寸 ⇒ `fail`）。
 */

/** A 档目标倍率：2x 直出（1x 屏走 supersize 窗口也追这个）。 */
export const TARGET_SCALE = 2

export interface CanvasSize {
  readonly width: number
  readonly height: number
}

/** 一镜的窗口计划：建多大窗口、设多少 zoom、期望截到多大。 */
export interface WindowPlan {
  /** A = 2x 直出；C = 1x 原生（仅降级时出现）。 */
  readonly tier: 'A-4k' | 'C-1080p'
  readonly canvas: CanvasSize
  /** BrowserWindow 的 `width`（DIP）。 */
  readonly windowWidth: number
  /** BrowserWindow 的 `height`（DIP）。 */
  readonly windowHeight: number
  /** `webContents.setZoomFactor()` 的值，**每次都要显式设**。 */
  readonly zoomFactor: number
  /** `capturePage().getSize()` 的期望值（物理像素）。 */
  readonly expectedWidth: number
  readonly expectedHeight: number
  readonly displayDpr: number
  /** `true` = 1x 屏的 supersize 方案（窗口大于画幅，靠 zoom 除回来）。 */
  readonly supersized: boolean
  /** 只有降级时出现；回执与交付卡必须带上它。 */
  readonly degraded?: '1x'
  /** 降级的**原因**（环境限制的具体证据），与 `degraded` 同时出现。 */
  readonly degradeReason?: string
}

/** 首帧实测到的几何（由页面自报 + 宿主截图两侧拼成）。 */
export interface GeometryProbe {
  /** shell 页 `window.innerWidth`（CSS px）。 */
  readonly innerWidth: number
  readonly innerHeight: number
  /** shell 页 `window.devicePixelRatio`（物理 DPR）。 */
  readonly dpr: number
  /** `capturePage().getSize()`。 */
  readonly captureWidth: number
  readonly captureHeight: number
}

export type GeometryVerdict =
  /** 全部对上。 */
  | { readonly kind: 'ok'; readonly detail: string }
  /** supersize 没成立（隐藏窗口被系统钳住）⇒ 可以降级到 C 档，不是错。 */
  | { readonly kind: 'retry-1x'; readonly detail: string }
  /** 降级也救不了，或本来就是代码/配置错。 */
  | { readonly kind: 'fail'; readonly detail: string }

/**
 * 按画幅与显示器 DPR 生成窗口计划。
 *
 * 2x 屏：窗口 DIP = 画幅，zoom 1 ⇒ capture = 2×画幅（实测路径）。
 * 1x 屏：窗口 DIP = 2×画幅，zoom 2 ⇒ capture 期望仍是 2×画幅（未验，可能被钳）。
 */
export function planWindow(canvas: CanvasSize, displayDpr: number): WindowPlan {
  const base = {
    canvas: { width: canvas.width, height: canvas.height },
    expectedWidth: canvas.width * TARGET_SCALE,
    expectedHeight: canvas.height * TARGET_SCALE,
    displayDpr,
  } as const
  if (displayDpr >= TARGET_SCALE) {
    return {
      ...base,
      tier: 'A-4k',
      windowWidth: canvas.width,
      windowHeight: canvas.height,
      zoomFactor: 1,
      supersized: false,
    }
  }
  return {
    ...base,
    tier: 'A-4k',
    windowWidth: canvas.width * TARGET_SCALE,
    windowHeight: canvas.height * TARGET_SCALE,
    zoomFactor: TARGET_SCALE,
    supersized: true,
  }
}

/**
 * 按**目标档位**生成窗口计划：A 档走 `planWindow`（2x 直出），C 档窗口 = 画幅、zoom 归 1。
 *
 * 「用户主动选快速草稿」与「环境迫使降级」都会得到 C 档窗口，但语义不同 ——
 * 前者**不是降级**（回执不该打 `degraded`），后者必须打。所以这里不设 `degraded`，
 * 只有 `degradeTo1x` 设。
 */
export function planWindowForTier(
  canvas: CanvasSize,
  displayDpr: number,
  tier: 'A-4k' | 'C-1080p',
): WindowPlan {
  const plan = planWindow(canvas, displayDpr)
  if (tier === 'A-4k') return plan
  const captureScale = Math.max(1, displayDpr)
  // CV-500 批 D2（2026-12-03）：**期望截图尺寸 = 画幅 × DPR**。
  //
  // 旧写法把期望值写成画幅本身，可 `capturePage()` 返的是**物理像素** —— Retina（DPR 2）
  // 上窗口 1920 DIP 截出来就是 3840，几何判据必判 fail ⇒ draft 档在 Retina 上首次必失败
  // （真机 draft 全军覆没的根因）。这里按真实几何期望，编码阶段再 `scale` 回画幅
  //（`encode.ts` 的 `scaleTo`），产物仍是 1080p，只是用了 2× 超采样（画质更好）。
  return {
    tier: 'C-1080p',
    canvas: plan.canvas,
    windowWidth: canvas.width,
    windowHeight: canvas.height,
    zoomFactor: 1,
    expectedWidth: canvas.width * captureScale,
    expectedHeight: canvas.height * captureScale,
    displayDpr,
    supersized: false,
  }
}

/**
 * 降级到 C 档（1x 原生）：窗口 = 画幅、zoom 归 1、期望 capture = 画幅，并**打上 degraded 标记**。
 *
 * 标记不是装饰：没有它，回执与交付卡看起来和 A 档一模一样，而用户拿到的是半分辨率片子。
 */
export function degradeTo1x(plan: WindowPlan, reason: string): WindowPlan {
  return {
    ...planWindowForTier(plan.canvas, plan.displayDpr, 'C-1080p'),
    degraded: '1x',
    // 原因写进回执，否则「为什么这镜只有 1x」在日志里查不到。
    degradeReason: reason,
  }
}

/** h264 要求宽高双偶数；奇数画幅（如 1080×1919）必须在这里就拦下，别到编码器才炸。 */
export function isEvenSize(size: CanvasSize): boolean {
  return size.width % 2 === 0 && size.height % 2 === 0
}

/** 判首帧几何。三种结论见 `GeometryVerdict` 注释。 */
export function judgeGeometry(probe: GeometryProbe, plan: WindowPlan): GeometryVerdict {
  const { canvas } = plan

  // ① 画幅本身非法：与屏无关，任何机器上都是错，不要用降级掩盖。
  if (!isEvenSize(canvas)) {
    return {
      kind: 'fail',
      detail: `画幅 ${String(canvas.width)}×${String(canvas.height)} 含奇数边长，h264 不支持（yuv420p 要求双偶数）`,
    }
  }

  // ② CSS 视口必须严格等于画幅：不等于就是被裁被缩，画面内容已经错了，尺寸对也没意义。
  if (probe.innerWidth !== canvas.width || probe.innerHeight !== canvas.height) {
    const detail = `CSS 视口 ${String(probe.innerWidth)}×${String(probe.innerHeight)} 不等于画幅 `
      + `${String(canvas.width)}×${String(canvas.height)}（zoomFactor=${String(plan.zoomFactor)}）`
    return plan.supersized ? { kind: 'retry-1x', detail } : { kind: 'fail', detail }
  }

  // ③ 截图尺寸必须等于期望。
  const sizeOk = probe.captureWidth === plan.expectedWidth && probe.captureHeight === plan.expectedHeight
  if (!sizeOk) {
    const detail = `截图 ${String(probe.captureWidth)}×${String(probe.captureHeight)} 不等于期望 `
      + `${String(plan.expectedWidth)}×${String(plan.expectedHeight)}（DPR ${String(probe.dpr)}）`
    if (plan.supersized) return { kind: 'retry-1x', detail }
    // 非 supersize 却拿不到期望 = 静默降级（屏幕 DPR 报错了，或有人偷偷改了 zoom）。
    return { kind: 'fail', detail: plan.degraded === '1x' ? detail : `${detail}；且未标记降级（静默 1x 不接受）` }
  }

  const scale = probe.captureWidth / canvas.width
  if (plan.degraded === '1x') {
    return { kind: 'ok', detail: `已显式降级到 C 档 1x：${String(probe.captureWidth)}×${String(probe.captureHeight)}（degraded:'1x'）` }
  }
  if (plan.tier === 'C-1080p') {
    // CV-500 批 D2：C 档的产物是**画幅**，截帧可能是 DPR 倍的超采样 —— 编码阶段缩回去。
    return {
      kind: 'ok',
      detail: `C 档：窗口 ${String(plan.windowWidth)}×${String(plan.windowHeight)} DIP、zoom=1 ⇒ 截帧 `
        + `${String(probe.captureWidth)}×${String(probe.captureHeight)}（DPR ${String(probe.dpr)}）`
        + `，编码缩放回 ${String(canvas.width)}×${String(canvas.height)}`,
    }
  }
  return {
    kind: 'ok',
    detail: `A 档 ${String(scale)}x 直出：视口 ${String(probe.innerWidth)}×${String(probe.innerHeight)}，`
      + `截图 ${String(probe.captureWidth)}×${String(probe.captureHeight)}`,
  }
}

/**
 * 走完「先试 A 档 → 不行降 1x → 重建窗口再量」的完整裁决。
 *
 * 为什么要**第二次 probe**：降级会改窗口尺寸与 zoomFactor，量出来的 `innerWidth` / `capture`
 * 都会变。用同一份 probe 判两次等于假装重建没发生 —— 那正是「静默 1x」最容易漏的地方。
 * `second` 由调用方在重建窗口后重新采集；首轮就 ok 时它不会被读。
 *
 * 抽成纯函数是为了让「1x 屏被钳住」这条环境分支能在 node 里用假 probe 反复验，
 * 而不必真去找一台 1x 屏机器。探针只需把真 probe 喂进来。
 */
export function settleGeometry(
  plan: WindowPlan,
  first: GeometryProbe,
  second?: GeometryProbe,
): { readonly plan: WindowPlan; readonly verdict: GeometryVerdict; readonly retried: boolean } {
  const firstVerdict = judgeGeometry(first, plan)
  if (firstVerdict.kind !== 'retry-1x') return { plan, verdict: firstVerdict, retried: false }

  const degraded = degradeTo1x(plan, firstVerdict.detail)
  if (second === undefined) {
    return {
      plan: degraded,
      verdict: { kind: 'fail', detail: `${firstVerdict.detail}；已决定降级但没采到降级后的几何（不能当通过）` },
      retried: true,
    }
  }
  const secondVerdict = judgeGeometry(second, degraded)
  return {
    plan: degraded,
    verdict: secondVerdict.kind === 'fail'
      ? { kind: 'fail', detail: `${firstVerdict.detail}；降级到 1x 后仍不匹配：${secondVerdict.detail}` }
      : secondVerdict,
    retried: true,
  }
}

/**
 * 单帧预算（毫秒/帧），供上游判「会不会超 3.5 分钟」。
 *
 * 900 帧 × 120ms = 108s，正是 §6.5 实测的 4K 端到端预算；这条是**告警**不是闸，
 * 因为超时与否只有真渲才知道（T-17）。
 */
export const FRAME_BUDGET_MS = 120

/** 镜时长与帧率 → 是否落在预算内（纯算术，不读时钟）。 */
export function frameBudgetVerdict(frames: number, perFrameMs: number): string {
  const totalMs = frames * perFrameMs
  const total = `${(totalMs / 1000).toFixed(1)}s`
  return perFrameMs <= FRAME_BUDGET_MS
    ? `${String(frames)} 帧 × ${String(Math.round(perFrameMs))}ms = ${total}（预算 ${String(FRAME_BUDGET_MS)}ms/帧内）`
    : `${String(frames)} 帧 × ${String(Math.round(perFrameMs))}ms = ${total}（超 ${String(FRAME_BUDGET_MS)}ms/帧预算，需 T-29/T-30 并行解）`
}
