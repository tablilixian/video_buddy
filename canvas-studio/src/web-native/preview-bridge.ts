/**
 * 弹层预览的协议层（CV-500 · T-27）。
 *
 * ## 为什么先落这一层，而不是先写 UI
 *
 * T-27 的两条判据 ——「预览第 N 帧 vs 成片第 N 帧 SSIM ≥0.999」与「拖动响应 p95 ≤100ms」
 * —— 都只能在真机上量。UI 与接线如果先写完却量不了，就是不可验收的代码；而**协议与帧算术**
 * 可以现在就钉死，因为它们是「预览 = 成片」这条等式成立的唯一依据：
 *
 * 1. **预览吃的是同一份下发内容**（seek runtime 由 S1 路由注入，D-19），所以预览必须用
 *    `shellPageHtml` 那层 shell 页 + 同一个 `SEEK_MESSAGE` 协议 —— 自己另发明一套消息，
 *    就会出现「预览能用、成片不对」这类最难查的偏差。
 * 2. **父侧不读 iframe 任何 DOM**（H2：opaque origin 下也读不到）。所有状态只能靠
 *    `postMessage` 回传的 ack/ready，且**靠 `shotId` 认来源**（`event.origin` 恒为 `"null"`，
 *    校验它等于没校验）。
 * 3. **`targetOrigin` 必须是 `'*'`**：opaque origin 下没法指定更严的目标。
 *
 * 播放/暂停也在这里定义清楚：**没有「play」消息**——预演是父侧按帧号节拍发 `seek`。
 * 因为镜页只保证「给定 t 的画面对」，不保证「自己会走时间」（页内 rAF/定时器是被 WN-02
 * 禁掉的）—— 让父侧当播放器，预览与渲染才是同一条路径。
 */

import { throwError } from '../error-system.js'
import { SEEK_MESSAGE, seekRequestOf, type SeekRequest } from './render-seek.js'

/** shell 页地址（预览与渲染窗口用的是同一个页面，只是宿主给的画幅不同）。 */
export interface PreviewUrlInput {
  /** 宿主 origin，形如 `http://127.0.0.1:43120`。 */
  readonly origin: string
  readonly projectId: string
  readonly shotId: string
  readonly canvas: { readonly width: number; readonly height: number }
}

/** 预览 URL：`<origin>/canvas-studio/web-native-shell/<pid>/<sid>?w=&h=`（T-13 的 shell 路由）。 */
export function previewUrlOf(input: PreviewUrlInput): string {
  const { origin, projectId, shotId } = input
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/u.test(origin)) {
    throwError('CS-USER-ERR', {
      message: `预览地址的宿主 origin 必须是回环 http 形态，收到「${origin}」`,
      detail: 'invalid preview origin',
    })
  }
  for (const [label, value] of [['projectId', projectId], ['shotId', shotId]] as const) {
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(value)) {
      throwError('CS-WEB-003', { detail: `预览地址的 ${label} 非法：${value}` })
    }
  }
  const { width, height } = input.canvas
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > 8192 || height > 8192) {
    throwError('CS-WEB-004', { detail: `预览画幅非法：${String(width)}×${String(height)}（1–8192 的整数）` })
  }
  return `${origin}/canvas-studio/web-native-shell/${projectId}/${shotId}?w=${String(width)}&h=${String(height)}`
}

/** 帧号钳制到 `[0, totalFrames-1]`：拖动条越界不许产生负数帧或尾帧之后的时间。 */
export function clampFrame(frame: number, totalFrames: number): number {
  if (!Number.isFinite(frame)) return 0
  const last = Math.max(0, Math.floor(totalFrames) - 1)
  return Math.min(Math.max(Math.round(frame), 0), last)
}

/** 拖动条取值（0–1000）→ 帧号；用整数刻度避免浮点漂移。 */
export function frameFromSlider(value: number, totalFrames: number): number {
  const span = Math.max(1, Math.floor(totalFrames) - 1)
  const ratio = Math.min(Math.max(value, 0), 1000) / 1000
  return clampFrame(Math.round(ratio * span), totalFrames)
}

/** 帧号 → 拖动条取值（0–1000）。 */
export function sliderFromFrame(frame: number, totalFrames: number): number {
  const span = Math.max(1, Math.floor(totalFrames) - 1)
  return Math.round((clampFrame(frame, totalFrames) / span) * 1000)
}

/** 播放推进一帧：到末帧回到 0（预览是循环看，不是「播完停住」）。 */
export function nextFrame(frame: number, totalFrames: number): number {
  const last = Math.max(0, Math.floor(totalFrames) - 1)
  const current = clampFrame(frame, totalFrames)
  return current >= last ? 0 : current + 1
}

/** 播放节拍（毫秒）：按帧率走；钳在 16–1000ms，避免掉帧时疯狂发消息。 */
export function playbackIntervalMs(fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return 33
  return Math.min(1000, Math.max(16, Math.round(1000 / fps)))
}

/** 预览用的 seek 消息（与渲染窗口**同一个**协议与帧号时钟）。 */
export function previewSeekRequest(shotId: string, frame: number, fps: number, totalFrames: number): SeekRequest {
  return seekRequestOf(shotId, clampFrame(frame, totalFrames), fps, false)
}

export type PreviewInbound = 'ack' | 'ready' | null

/**
 * 校验 iframe 回传的消息。
 *
 * 只认两种：`ack`（这一帧画好了）与 `ready`（runtime 上线）。
 * **`shotId` 必须对得上** —— 不校验 origin（opaque 下恒为 `"null"`），所以 shotId 是唯一
 * 的归属证据；对不上就整条丢掉，避免串到别的镜。
 */
export function acceptPreviewInbound(raw: unknown, shotId: string): PreviewInbound {
  if (raw === null || typeof raw !== 'object') return null
  const message = raw as { type?: unknown; shotId?: unknown }
  if (message.shotId !== shotId) return null
  if (message.type === SEEK_MESSAGE.ack) return 'ack'
  if (message.type === SEEK_MESSAGE.ready) return 'ready'
  return null
}

/**
 * p95 拖动样本的 ack 归属判定（CV-500 覆盖缺口补齐）。
 *
 * 拖动后只认**目标帧**的 ack：播放节拍 / 首帧重发回的 ack 不算这次拖动完成，
 * 提前清 pending 会把播放延迟算成拖动延迟 ⇒ p95 被 10ms 假读数污染。
 * 组件里原本直接写 `ackFrame !== pendingFrame.current`，无测试守卫；抽成纯函数
 * 才能反向变异证明它真会红（WebPreviewModal 是 tsx，node 测不到）。
 *
 * `since === null` = 没有待计时拖动；`pendingFrame === null` / `ackFrame === null`
 * = 帧号未知 —— 都按「不对位，不清 pending」保守处理。
 */
export function isTargetFrameAck(
  since: number | null,
  pendingFrame: number | null,
  ackFrame: number | null,
): boolean {
  if (since === null || pendingFrame === null || ackFrame === null) return false
  return ackFrame === pendingFrame
}

/** 发消息用的 targetOrigin：opaque origin 下只能是 `'*'`（能更严就是没有 this 限制）。 */
export const PREVIEW_TARGET_ORIGIN = '*'

/**
 * 「适配窗口」的缩放比（T-27 真机黑屏的修复核心）。
 *
 * ## 为什么预览不能直接把 iframe 设成 `width:100%`
 *
 * shell 页把镜页 iframe 钉成**画幅 px**且 `overflow:hidden`（`shell-page.ts`：H3 要求
 * `innerWidth` 严格等于画幅）。所以 shell **自身视口**必须等于画幅，否则它只是把镜页
 * 左上角一块裁出来给用户看 —— 真机实测弹层视口 593×333 对 1920×1080，只露出 31%×31%，
 * 那块恰好是纯背景色，于是「弹层黑屏、什么也没有」。
 *
 * 正确做法是让 iframe 元素保持画幅尺寸（视口语义不变、seek 帧算术与渲染一致），
 * 只把它整体 `transform: scale(k)` 缩到容器里。k 由这里算：
 * - 容器比画幅宽 ⇒ 1（不放大，避免糊）；
 * - 非法/未量到尺寸 ⇒ 1（`transform: scale(NaN)` 会让 iframe 直接消失）。
 */
export function fitScaleOf(availableWidth: number, canvasWidth: number): number {
  if (!Number.isFinite(availableWidth) || !Number.isFinite(canvasWidth)) return 1
  if (availableWidth <= 0 || canvasWidth <= 0) return 1
  return Math.min(1, availableWidth / canvasWidth)
}

/**
 * 二维适配比：宽和高都要塞进容器，取两者更严的那个。
 *
 * 只按宽度算会漏掉竖屏：9:16 的镜在 1080px 宽的弹层里算出 k=1，显示高度 1920px，
 * 竖直方向远超出卡片（`.csModal` max-height 约一屏减 48），而 stage 是
 * `align-items:center` 的滚动容器 ⇒ **顶部不可达**（flex 居中的经典溢出裁剪）：
 * 用户看到的是画面中部，大字标题滚到视野外，但帧号、ack 全都正常 —— 看起来像
 * 「预览好了，就是标题没了」。真机 2026-12-03 的 shot-a-portrait 就是这个现象。
 *
 * 语义不变：算出来的仍是「显示缩放」，iframe 元素尺寸依旧是画幅 px。
 */
export function fitScaleOfBox(
  available: { readonly width: number; readonly height: number },
  canvas: { readonly width: number; readonly height: number },
): number {
  return Math.min(
    fitScaleOf(available.width, canvas.width),
    fitScaleOf(available.height, canvas.height),
  )
}

/** iframe 的 sandbox 取值：H2 红线 —— 只要 allow-scripts，**绝不**给 allow-same-origin。 */
export const PREVIEW_SANDBOX = 'allow-scripts'

/** 弹层在拿不到页面时长时的出厂帧数（与工具层缺省 3s@30fps 同一口径）。 */
export const PREVIEW_FALLBACK_FRAMES = 90
/** 弹层缺省帧率（与 `web_render_shot` 的 fps 缺省一致）。 */
export const PREVIEW_FALLBACK_FPS = 30

export interface PreviewTimeline {
  readonly frames?: number
  readonly fps?: number
}

/**
 * 把「这一镜有多少帧、多少 fps」挂到 shell URL 上。
 *
 * ## 为什么必须从 URL 走
 *
 * 弹层只拿到工具回执里那几行文本（`web-preview-capture.ts` 的解析），它读不到页面、
 * 也不该读（H2：opaque origin）。此前帧数/帧率在弹层里被写死成 `90 / 30`，后果是
 * **任何超过 3 秒的镜，滑块只能拖到第 90 帧**，`atFrame: 200` 还会被钳成 89 ——
 * 回执说「停在第 200 帧」，画面停在第 89 帧。
 *
 * 帧数 = `floor(镜时长 × fps)`，由工具层用页面声明算出来，不在这里猜。
 */
export function withPreviewTimeline(url: string, timeline: PreviewTimeline): string {
  const params: string[] = []
  if (timeline.frames !== undefined && Number.isInteger(timeline.frames) && timeline.frames > 0) {
    params.push(`frames=${String(timeline.frames)}`)
  }
  if (timeline.fps !== undefined && Number.isFinite(timeline.fps) && timeline.fps > 0) {
    params.push(`fps=${String(timeline.fps)}`)
  }
  if (params.length === 0) return url
  return `${url}${url.includes('?') ? '&' : '?'}${params.join('&')}`
}

/** 从 shell URL 取回帧数/帧率（非法或缺省时字段不出现，调用方回退出厂值）。 */
export function parsePreviewTimeline(url: string): PreviewTimeline {
  const query = url.indexOf('?')
  if (query === -1) return {}
  const search = new URLSearchParams(url.slice(query + 1))
  const framesRaw = Number(search.get('frames') ?? '')
  const fpsRaw = Number(search.get('fps') ?? '')
  return {
    ...(Number.isInteger(framesRaw) && framesRaw > 0 ? { frames: framesRaw } : {}),
    ...(Number.isFinite(fpsRaw) && fpsRaw > 0 ? { fps: fpsRaw } : {}),
  }
}
