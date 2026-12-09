/**
 * CV-508：媒体时间读数的**唯一实现**（0.01 秒精度）。
 *
 * ## 为什么单独立一个模块
 *
 * 这个读数此前散在三个地方各写一份：视频浮层、音频浮层各有一份逐字重复的
 * `formatTime`（`Math.floor` 取整 ⇒ `m:ss`），详情抽屉还有一份**同名但用途
 * 不同**的（那是日期格式化，不是媒体时间）。三份同名函数会让「改一处、漏一处」
 * 变成默认结果 —— 所以：
 *
 * - 媒体时间读数只从这里出（`formatMediaTime`）；
 * - 详情抽屉那份**改名** `formatDateTime`，不再与媒体时间同名（改名不改语义）；
 * - 节点上的时长角标（`formatMediaDuration`，`m:ss` 整数秒）留在 `canvas-aspect.ts`
 *   不动 —— 角标要的是「这段有多长」，不是「现在播到哪」，两种格式两种用途。
 *
 * ## 精度这件事有个陷阱：瓶颈不在格式化，在采样频率
 *
 * `HTMLMediaElement` 的 `timeupdate` 事件约 **4Hz**（≈250ms 一跳）。把秒级
 * `formatTime` 换成两位小数、但值仍然每 250ms 才更新一次，用户看到的还是
 * 「1:23.00 → 1:23.25 → 1:23.50」—— **假精度**。真正让读数细到 0.01 秒的是
 * `requestAnimationFrame` 轮询 `currentTime`（浏览器内部精度远细于 10ms）。
 *
 * 采样器 `createMediaClock` 照 `canvas-gesture-raf.ts` 的先例做：**调度可注入**
 * ⇒ 单测在 Node 里用假时钟驱动，不需要真浏览器。
 *
 * 纯模块：不碰 React / DOM 状态；`schedule` 不注入时默认用 `requestAnimationFrame`，
 * 非浏览器环境（Node 单测）不排帧（单测一律注入假调度器）。
 */
import type { FrameScheduler } from './canvas-gesture-raf.js'

/** 量化粒度：0.01 秒（1 厘秒）。 */
export const MEDIA_TIME_QUANTUM = 0.01

/** 厘秒比例因子（1 秒 = 100 厘秒）。 */
const CENTIS_PER_SECOND = 100

/**
 * 秒 → 量化到 0.01 秒（就近取整）。
 *
 * 非法输入（NaN / Infinity / 负数 / 非数）一律归零 —— 时间不可能为负，
 * 而一个 NaN 读数渲染到界面上是「NaN:NaN」，比显示 0 更糟。
 *
 * ## 那个 1e-9 偏置是干什么的
 *
 * 12.345 在 double 里其实是 12.344999999999998863…，直接 `Math.round(x * 100)`
 * 会得到 1234 ⇒ 12.34，而**用户直觉是 12.35**（十进制正好一半 ⇒ 进位）。
 * 加一个远小于量化粒度（1e-9 厘秒 = 1e-11 秒）的偏置，把「正好一半」推向进位，
 * 同时不影响真正偏离一半的值（12.3449999999 仍然归 12.34）。
 */
export function quantizeTime(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  const scaled = seconds * CENTIS_PER_SECOND
  const rounded = Math.round(scaled + (scaled >= 0 ? 1e-9 : -1e-9))
  return rounded / CENTIS_PER_SECOND
}

/**
 * 秒 → `m:ss.cc`（0.01 秒）。超一小时兜底 `h:mm:ss.cc`。
 *
 * - `0` → `0:00.00`
 * - `12.345` → `0:12.35`（十进制正好一半 ⇒ 进位）
 * - `59.999` → `1:00.00`（**进位到分钟**，不是 `0:59.99`）
 * - `3671.234` → `1:01:11.23`
 * - `NaN` / 负数 → `0:00.00`
 */
export function formatMediaTime(seconds: number): string {
  const centis = Math.round(quantizeTime(seconds) * CENTIS_PER_SECOND)
  const cc = centis % CENTIS_PER_SECOND
  const totalSeconds = Math.floor(centis / CENTIS_PER_SECOND)
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  const ss = String(s).padStart(2, '0')
  const hundredths = String(cc).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}.${hundredths}` : `${mm}:${ss}.${hundredths}`
}

/**
 * 时钟调度器：排一帧回调，返回取消函数。
 *
 * 沿用 `canvas-gesture-raf.ts` 的 `FrameScheduler` 形状（同一份语义：排帧 +
 * 返回取消），这样两个模块的注入式单测写法一致。
 */
export type MediaClockScheduler = FrameScheduler

/**
 * 默认调度器：`requestAnimationFrame`。
 *
 * **非浏览器环境不排帧**（返回空取消函数）—— 与 `canvas-gesture-raf.ts` 的
 * 微任务兜底不同：时钟是**无条件连续**跑的，退化成微任务会变成永不停歇的
 * 微任务循环（把事件循环吃干）。Node 单测一律注入假调度器。
 */
const defaultClockScheduler: MediaClockScheduler = (callback) => {
  if (typeof requestAnimationFrame !== 'function') return () => {}
  const id = requestAnimationFrame(callback)
  return () => { cancelAnimationFrame(id) }
}

export interface MediaClockOptions {
  /** 读当前播放位置（秒）。实现方自己去拿媒体元素。 */
  readTime(): number
  /** 读数变化时回调（传入**已量化**到 0.01 秒的值）。 */
  onTick(time: number): void
  /** 帧调度（可注入假时钟以便单测）。 */
  schedule?: MediaClockScheduler
}

export interface MediaClock {
  /** 开始轮询（幂等：已在跑时直接返回）。 */
  start(): void
  /** 停止轮询（幂等）。 */
  stop(): void
  /** 是否正在轮询。 */
  readonly running: boolean
}

/**
 * 播放位置时钟：按帧轮询媒体位置，**只在量化后的值变化时**回调。
 *
 * 「只在变化时回调」是省 re-render 的关键：0.01 秒粒度下，一帧内 `currentTime`
 * 常常没跨过一个厘秒，每帧都 `setState` 会白烧一轮渲染。
 *
 * 播完（`readTime` 到头）不自动停 —— 调用方在 `onPause` / `onEnded` 里停。
 */
export function createMediaClock(options: MediaClockOptions): MediaClock {
  const schedule = options.schedule ?? defaultClockScheduler
  let cancelScheduled: (() => void) | null = null
  let lastTick = Number.NaN
  let running = false

  const frame = (): void => {
    cancelScheduled = null
    if (!running) return
    const value = quantizeTime(options.readTime())
    if (value !== lastTick) {
      lastTick = value
      options.onTick(value)
    }
    // onTick 里可能已经 stop()（例如播放结束），停了就不要再排下一帧。
    if (running) cancelScheduled = schedule(frame)
  }

  return {
    get running(): boolean {
      return running
    },
    start(): void {
      if (running) return
      running = true
      lastTick = Number.NaN
      cancelScheduled = schedule(frame)
    },
    stop(): void {
      running = false
      if (cancelScheduled !== null) {
        cancelScheduled()
        cancelScheduled = null
      }
    },
  }
}
