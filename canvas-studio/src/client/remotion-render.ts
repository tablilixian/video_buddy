/**
 * REQ-034 · B3：route B（CSR）渲染执行器 —— 在 Electron 渲染进程里用
 * `@remotion/web-renderer` 渲染**产品真实组件**（`StudioComposition` + 标准
 * `CompositionManifest`），产出 mp4 字节回写宿主。
 *
 * 与 S10 验证器（`scripts/remotion-verify/entry.tsx`）同一套 CSR 调用形态，
 * 差异只在：这里不落盘、不画日志，只把字节返回给工单桥。
 *
 * 关键纪律（spike 血泪，勿删）：
 *   - `outputTarget: 'arraybuffer'`（默认 `web-fs` 需用户手势，后台渲染不可用）。
 *   - `licenseKey` 缺省 `free-license`（Free 档消告警）；二期 P-04 起**可注入**，
 *     换档不必改渲染逻辑（见 `DEFAULT_REMOTION_LICENSE_KEY`）。
 *   - 直接吃 `StudioComposition`（不必走 bundle / `registerRoot`）。
 *
 * CV-334：字体注入 / 就绪闸门搬到 `./remotion-font-inject.js`（预览面板也要用同一套，
 * 而本模块顶层 import 了 `@remotion/web-renderer` 这个重依赖，不该被预览面板连带拉起）。
 *
 * 二期新增（同文件，都是"渲染前 / 失败后"的边缘逻辑）：
 * - **B2** 渲染前探真值时长（`probeManifestDurations`）：宿主已用 ffprobe 校正过一遍，
 *   但 ffprobe 不可用时宿主只能告警；这里用浏览器自身的解码器再兜一层。
 * - **D2** 失败分类 + 有界重试（`classifyRenderFailure` / `renderManifestOnWebWithRetry`）：
 *   只有"编码失败"可重试，能力不支持重试是纯浪费（必然再失败一次）。
 */
import {
  canRenderMediaOnWeb,
  renderMediaOnWeb,
  renderStillOnWeb,
  type CanRenderIssue,
  type CanRenderMediaOnWebResult,
  type FrameRange,
  type WebRendererHardwareAcceleration,
  type WebRendererPageResponsiveness,
} from '@remotion/web-renderer'
import { registerAacEncoder } from '@mediabunny/aac-encoder'
import { StudioComposition } from '../remotion/components/Root.js'
import { RENDER_QUALITY_SCALE, validateManifest, type CompositionManifest, type RenderQuality } from '../remotion/manifest.js'
import { reconcileManifestVideoDurations } from '../remotion/timing.js'
import { pickSampleFrames } from '../remotion/timing.js'
import { audioRenderOptions } from '../remotion/audio-options.js'
import { flattenTracksDeep } from '../remotion/group-children.js'
import {
  runSpotFramesWithTimeout,
  SPOT_FRAME_DELAYRENDER_TIMEOUT_MS,
  SPOT_FRAME_TIMEOUT_MS,
} from '../spot-frame-budget.js'
import { applyManifestFonts } from './remotion-font-inject.js'
import { auditTextFit, textFitWarnings, type TextFitReportEntry } from '../remotion/text-fit-audit.js'
import { getStudioLocaleSnapshot } from './studio-locale.js'

/** 当前界面语言是否为英文（渲染错误/告警随界面语言；历史已落库文案不回溯）。 */
function isEnglishUi(): boolean {
  return getStudioLocaleSnapshot().active === 'en'
}

function capabilityErrorMessage(detail: string): string {
  if (isEnglishUi()) {
    return `This film is not supported in the current render environment${detail.length > 0 ? ` (${detail})` : ''}. Try lowering the resolution and retrying.`
  }
  return `当前渲染环境不支持该成片${detail.length > 0 ? `（${detail}）` : ''}，请降低分辨率后重试。`
}

/**
 * 0A-8（CV-460，拍板见 D-18）：**无条件注册 WASM AAC 编码器**。
 *
 * remotion/media 只在 `canEncodeAudio('aac')` 为 false 时才注册 mediabunny 的
 * WASM AAC（ffmpeg native）回退；而本环境（Electron/Chromium）的 WebCodecs AAC
 * 声称 supported，**却忽略 bitrate 请求** —— 实测请求 128kbps、产出 ~16kbps，
 * 整片响度塌 10 LU（sfx-e2e 探针 2026-11-11 实锤，bgm/voiceOver 同样受害）。
 * 注册是幂等的（包内 `registered` 旗标），且 custom encoder 在编码器候选里**先于**
 * WebCodecs 被选中 ⇒ 注册后音频一律走忠实执行码率的 ffmpeg native AAC。
 * 包 `sideEffects: false`，注册函数必须显式调用 —— 这就是本行存在的理由。
 */
registerAacEncoder()

/**
 * Free 档许可键（消 library.ts 告警）。
 *
 * 二期 P-04：从"写死在调用里"提成常量 + 可注入参数 —— 商用档只改注入值，
 * 不动渲染逻辑。档位口径见 devdoc §1.3.1（Free 成立前提：主体 ≤3 人）。
 */
export const DEFAULT_REMOTION_LICENSE_KEY = 'free-license'

/**
 * 三期 W5-3：三档质量预设。
 *
 * `standard` = **今天的全部默认值**（`scale 1` / `medium` 码率 / 5s 关键帧 / 每 33ms 让出
 * 主线程 / 不缓存解码），因此缺省行为与三期之前逐帧一致 —— 这是「不退步」的锚。
 *
 * `draft` 的四个杠杆：半分辨率（帧面积 1/4）、低码率、拉长关键帧间隔、关掉主线程让出
 *（`pageResponsiveness: 'disabled'`，渲染时页面会卡，但这是后台任务）。
 */
export interface QualityPreset {
  scale: number
  videoBitrate: 'low' | 'medium' | 'high'
  keyframeIntervalInSeconds: number
  pageResponsiveness: WebRendererPageResponsiveness
  hardwareAcceleration: WebRendererHardwareAcceleration
  mediaCacheSizeInBytes: number | null
}

export const QUALITY_PRESETS: Readonly<Record<RenderQuality, QualityPreset>> = {
  draft: {
    // O-12：缩放值取自 `manifest.ts` 的 `RENDER_QUALITY_SCALE`（宿主侧判「素材是否被
    // 上采样」用的是同一个数 —— 两份写死必然漂移）。
    scale: RENDER_QUALITY_SCALE.draft,
    videoBitrate: 'low',
    keyframeIntervalInSeconds: 10,
    pageResponsiveness: 'disabled',
    hardwareAcceleration: 'prefer-hardware',
    mediaCacheSizeInBytes: 128 * 1024 * 1024,
  },
  standard: {
    scale: 1,
    videoBitrate: 'medium',
    keyframeIntervalInSeconds: 5,
    pageResponsiveness: 'medium',
    hardwareAcceleration: 'no-preference',
    mediaCacheSizeInBytes: null,
  },
  high: {
    scale: 1,
    videoBitrate: 'high',
    keyframeIntervalInSeconds: 2,
    pageResponsiveness: 'medium',
    hardwareAcceleration: 'prefer-hardware',
    mediaCacheSizeInBytes: 256 * 1024 * 1024,
  },
}

/** 一期抽帧结果（JPEG 字节 + 帧号；`image_crop` 精查仍落 PNG）。 */
export interface RenderSample {
  frame: number
  bytes: Uint8Array
}

/** 三期 W6-2 / REQ-035 F-04：渲染报告（性能与质量都可复盘）。 */
export interface RenderMetrics {
  quality: RenderQuality
  frames: number
  /** 端到端总耗时（含准备 + 渲染 + 取字节）。 */
  totalMs: number
  /** 准备阶段：字体注入 + 素材时长探测 + 能力判定（与帧数无关的固定项）。 */
  prepareMs: number
  /**
   * RP-16 · `prepareMs` 三段拆解（毫秒，三段之和 ≈ `prepareMs`，差值是中间胶水）。
   *
   * 为什么拆：真机报告里「准备 19.0s」从没被归因过 —— 2026-11-07 字体探针实测
   * 随包中文字体全程仅 26–44ms（`docs/plans/2026-11-07-渲染性能优化调研与推进计划.md` §7.5），
   * 证伪了「字体吃掉 19s」的假设 ⇒ 19s 另有出处，不拆开就只能猜。
   * `prepareProbeMs` 在宿主已给 `realDurations` 时应趋近 0（短路生效的直接证据）。
   */
  prepareFontMs: number
  /** 素材时长探测段（`probeManifestDurations`；宿主给了 `realDurations` 即短路为 ≈0）。 */
  prepareProbeMs: number
  /** 能力判定段（`canRenderMediaOnWeb`：编码器 / 分辨率能不能渲）。 */
  prepareCapabilityMs: number
  /** 净渲染耗时：`renderMediaOnWeb` 从调用到返回（不含取字节）。 */
  renderMs: number
  /** 每帧净渲染耗时 = `renderMs / frames`（**不再掺准备阶段**）。 */
  msPerFrame: number
  /**
   * 全部帧**编码完成**的时刻（相对渲染开始，毫秒）。
   *
   * 原字段名 `encodeMs` 会被读成"编码耗时"，而 `@remotion/web-renderer` 的
   * `onProgress().doneIn` 语义是「从渲染开始到所有帧编码完成的时间点」——
   * 名字与语义不符曾让一次复盘凭空造出"20–34s 编码尾巴"的错误模型（REQ-035 F-04）。
   * 编码器未上报时为 `0`。
   */
  encodeDoneAtMs: number
  bytes: number
  bitrateKbps: number
  width: number
  height: number
  sampledFrames: number
  /**
   * 0B（CV-461）：**文字容量体检**（渲前在浏览器里按真实字形量出来的，逐条文字轨一条）。
   *
   * 为什么在渲前算：`renderMediaOnWeb` 跑完就结束，没有回传通道；而 prepare 阶段本来就在
   * 浏览器里注入字体（`applyManifestFonts`）⇒ 同页同字体同测量器，度量结果与渲染一致。
   * 溢出项同时进 `warnings`（模型看得见），这里给可统计的逐条明细。
   */
  textFit?: TextFitReportEntry[]
}

export interface RenderManifestOnWebOptions {
  signal?: AbortSignal
  /** 0–1 进度回调（二期 1b 起由工单桥真实消费：本地角标 + 回传宿主）。 */
  onProgress?: (progress: number) => void
  /** 许可键（缺省 `free-license`）；商用档从设置注入。 */
  licenseKey?: string
  /**
   * 三期 W5-3：质量档（缺省 `standard`）。`draft` 同时会跳过「渲染前预览闸门」
   *（它本身就是预览）—— 那个决策在客户端工单桥里做，不在渲染器里。
   */
  quality?: RenderQuality | undefined
  /**
   * 三期 W5-4：宿主 ffprobe 已探到的真值时长（`src → 秒`）。
   *
   * 非空 ⇒ **跳过**浏览器侧的 `probeManifestDurations`（原来每次渲染都白等一遍）。
   */
  realDurations?: Record<string, number> | undefined
  /** 三期 W6-1：抽帧目标（绝对帧号）；缺省自动取 4 张 + 转场中点（上限 8）。 */
  sampleFrames?: readonly number[] | undefined
  /** 三期 W6-1：只要单帧、不要编码成片时使用（`renderStillOnWeb` 兜底路径）。 */
  frameRange?: FrameRange | undefined
  /** R11-C3：无声渲染（audioCodec null，段视频不编码音轨）。 */
  muteAudio?: boolean | undefined
}

/**
 * spot-check 的渲染选项（REQ-041 F3 从 `RenderManifestOnWebOptions` 里拆出来）。
 *
 * 拆的理由：spot 多了三件整片渲染没有的事 —— **单帧预算**、**边渲边交**、**逐帧开渲回调**。
 * 挤进整片的选项里会让「渲染整片要不要单帧超时」这种问题永远悬着（答案是不要：整片的
 * 进度回调本身就是活性证据，静帧没有）。
 */
export interface SpotRenderOptions {
  signal?: AbortSignal
  /** 0–1 进度（每渲完一帧推进一次；被放弃的帧也推进，进度不会卡住）。 */
  onProgress?: (progress: number) => void
  /** 许可键（缺省 `free-license`）。 */
  licenseKey?: string
  /** 质量档（缺省取 `manifest.meta.quality`，再缺省 `standard`）。 */
  quality?: RenderQuality | undefined
  /** 单帧预算（毫秒；缺省 `SPOT_FRAME_TIMEOUT_MS`，测试注入短值）。 */
  perFrameTimeoutMs?: number
  /**
   * 每渲出一张**立刻**回调（执行器据此边渲边传）。
   *
   * 为什么不是渲完统一交：真机事故里第 5 帧把渲染器按死，宿主 30s 判死整张工单 ——
   * 已经渲好的 4 张跟着一起没了，模型看到「一张都没有」。边渲边传之后，最坏情况也
   * 只剩「最后那一帧没有」。
   */
  onSample?: (sample: RenderSample, index: number, total: number) => void
  /** 每帧开渲前回调（记录「正在渲哪一帧」，用于进度文案）。 */
  onFrameStart?: (frame: number, index: number, total: number) => void
}

export interface RenderedManifest {
  bytes: Uint8Array
  /** 渲染期非致命告警（能力探测的 warning + 后续字体 / 编码降级）。 */
  warnings: string[]
  /** 三期 W6-1：抽帧（PNG 字节）。 */
  samples: RenderSample[]
  /** 三期 W6-2：渲染报告。 */
  metrics: RenderMetrics
}

/** 渲染失败时抛出的可读错误（宿主会把它作为 `CS-RENDER-002` 的原因透传）。 */
export class WebRenderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebRenderError'
  }
}

/**
 * 三期 W6-1：抽帧位置的选择口径在 `timing.ts` 的 `pickSampleFrames`（宿主 / 客户端共用，
 * 纯函数可单测）。这里只做 re-export，方便既有调用方从本模块取。
 */
export { pickSampleFrames } from '../remotion/timing.js'

/**
 * 把一帧 `VideoFrame` 画进 `OffscreenCanvas` 并编码成 **JPEG q0.85**（异步，但不阻塞取帧）。
 *
 * CV-447（P1-B）：此前是 PNG —— 1280×720 单帧 ≈500KB，base64 后 ≈670KB，2MiB 的图片
 * 回灌预算只装得下 3 张，探针循环每轮 2–5 张就撞 `IMAGE_OFFLOAD_REQUIRED`（真机 51 次
 * read_image → 39 次失败重试）。JPEG q0.85 单帧 ≈170KB，同样预算装 12 张；判据类结论
 * （元素存在 / 字号 / 位置）足够，像素级精读走 `image_crop`（它输出仍是 PNG）。
 */
async function frameToImage(frame: VideoFrame): Promise<Uint8Array | null> {
  try {
    const width = Math.max(1, frame.displayWidth)
    const height = Math.max(1, frame.displayHeight)
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (context === null) return null
    context.drawImage(frame, 0, 0, width, height)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
    return new Uint8Array(await blob.arrayBuffer())
  } catch {
    return null
  }
}

/**
 * 在渲染进程里把一个 `CompositionManifest` 渲染成 mp4 字节。
 *
 * @throws {WebRenderError} 能力不支持 / 编码器未产出字节（调用方据此回 `CS-RENDER-002`）。
 */
export async function renderManifestOnWeb(
  manifest: CompositionManifest,
  options: RenderManifestOnWebOptions = {},
): Promise<RenderedManifest> {
  const { width, height, fps, durationInFrames } = manifest.meta
  const quality: RenderQuality = options.quality ?? manifest.meta.quality ?? 'standard'
  const preset = QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.standard
  const startedAt = Date.now()
  // R1：字体面先就绪再渲染（顺序不可颠倒 —— 渲染期才注入会拍到回退字体的帧）。
  const fontStartedAt = Date.now()
  const fontWarnings = await applyManifestFonts(manifest)
  const prepareFontMs = Date.now() - fontStartedAt
  // 三期 W5-4：宿主已探到的真值直接复用；没给才在浏览器里再探一遍（二期 B2 兜底）。
  const probeStartedAt = Date.now()
  const hostDurations = options.realDurations ?? {}
  const probed: ManifestDurationProbe = Object.keys(hostDurations).length > 0
    ? { realDurations: hostDurations, warnings: [] }
    : await probeManifestDurations(manifest, options.signal)
  const probedManifest = applyProbedDurations(manifest, probed, fontWarnings)
  const prepareProbeMs = Date.now() - probeStartedAt
  // 0B（CV-461）：文字容量体检 —— 必须在字体就绪之后（否则量到的是回退字体），
  // 且用**校正后**的 manifest（`probedManifest` 只改 video 时长，与文字无关，但口径要一致）。
  // 只读、不阻塞：量不出来就不报（`auditTextFit` 从不抛），耗时并入 prepareMs 的胶水段。
  const textFit = auditTextFit(probedManifest, width, height)
  const textFitNotes = textFitWarnings(textFit, getStudioLocaleSnapshot().active)
  const capabilityStartedAt = Date.now()
  const capability: CanRenderMediaOnWebResult = await canRenderMediaOnWeb({ container: 'mp4', videoCodec: 'h264', width, height })
  const prepareCapabilityMs = Date.now() - capabilityStartedAt
  if (!capability.canRender) {
    const detail = capability.issues.map((issue: CanRenderIssue) => issue.message).join(isEnglishUi() ? '; ' : '；')
    throw new WebRenderError(capabilityErrorMessage(detail))
  }
  const warnings = [
    ...fontWarnings,
    ...capability.issues
      .filter((issue: CanRenderIssue) => issue.severity === 'warning')
      .map((issue: CanRenderIssue) => issue.message),
    ...textFitNotes,
  ]

  const { signal } = options
  const frames = Math.max(1, Math.round(durationInFrames))
  const sampleFrames = options.frameRange === undefined
    ? (options.sampleFrames ?? pickSampleFrames(probedManifest))
    : []
  const sampleSet = new Set(sampleFrames)
  const pendingSamples: { frame: number; promise: Promise<Uint8Array | null> }[] = []
  let frameIndex = 0
  // REQ-035 F-04：`doneIn` 是"编码完成的时刻"而不是"编码耗时"，字段名必须说清这一点。
  let encodeDoneAtMs = 0
  // 准备阶段到此为止（字体 + 时长探测 + 能力判定）；它和帧数无关，必须单独计量，
  // 否则 `msPerFrame` 会把固定开销摊到每一帧上。真机曾报「准备 19.0s」，但字体那部分
  // 经 §7.5 探针实测只有 26–44ms ⇒ 19s 出处待三段拆解归因（RP-16），别再先验地赖字体。
  const renderStartedAt = Date.now()
  const prepareMs = renderStartedAt - startedAt
  const result = await renderMediaOnWeb({
    composition: {
      id: 'studio-composition',
      component: StudioComposition,
      width,
      height,
      fps,
      durationInFrames: frames,
      defaultProps: { manifest: probedManifest },
      calculateMetadata: null,
    },
    inputProps: { manifest: probedManifest },
    container: 'mp4',
    videoCodec: 'h264',
    // R11-C3 / P1-4：muteAudio ⇒ **不建音轨**。参数走 `audioRenderOptions` 唯一构造点：
    // 直接写 `audioCodec: null` 会被 web-renderer 的 `?? default` 吃成 aac（实测段产物
    // 带 -91dB 静音轨、拼接点定格 40ms）。真正关断的开关是 `muted: true`。
    ...audioRenderOptions(options.muteAudio ?? false),
    outputTarget: 'arraybuffer',
    licenseKey: options.licenseKey ?? DEFAULT_REMOTION_LICENSE_KEY,
    // ── 三期 W5-3：质量档（`standard` 与今天的默认值完全一致） ──
    scale: preset.scale,
    videoBitrate: preset.videoBitrate,
    keyframeIntervalInSeconds: preset.keyframeIntervalInSeconds,
    pageResponsiveness: preset.pageResponsiveness,
    hardwareAcceleration: preset.hardwareAcceleration,
    mediaCacheSizeInBytes: preset.mediaCacheSizeInBytes,
    ...(options.frameRange === undefined ? {} : { frameRange: options.frameRange }),
    // ── 三期 W6-1：抽帧（回调必须**同步返回** frame；编码异步攒着，渲染结束后统一收） ──
    ...(sampleSet.size === 0 ? {} : {
      onFrame: (frame: VideoFrame): VideoFrame => {
        const index = frameIndex
        frameIndex += 1
        if (sampleSet.has(index)) {
          pendingSamples.push({ frame: index, promise: frameToImage(frame) })
        }
        return frame
      },
    }),
    ...(options.onProgress !== undefined
      ? {
        onProgress: (progress: { progress: number; doneIn: number | null }) => {
          if (typeof progress.doneIn === 'number' && Number.isFinite(progress.doneIn)) encodeDoneAtMs = progress.doneIn
          options.onProgress?.(progress.progress)
        },
      }
      : {}),
    ...(signal === undefined ? {} : { signal }),
  })
  const renderMs = Date.now() - renderStartedAt
  const blob = await result.getBlob()
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (bytes.length === 0) {
    throw new WebRenderError(isEnglishUi()
      ? 'Render output is empty (the encoder produced no bytes), please retry.'
      : '渲染产物为空（编码器未产出字节），请重试。')
  }
  const samples: RenderSample[] = []
  for (const entry of pendingSamples) {
    const image = await entry.promise
    if (image !== null && image.length > 0) samples.push({ frame: entry.frame, bytes: image })
  }
  samples.sort((a, b) => a.frame - b.frame)
  const totalMs = Date.now() - startedAt
  const seconds = frames / (Number.isFinite(fps) && fps > 0 ? fps : 30)
  const metrics: RenderMetrics = {
    quality,
    frames,
    totalMs,
    prepareMs,
    prepareFontMs,
    prepareProbeMs,
    prepareCapabilityMs,
    renderMs,
    msPerFrame: Math.round((renderMs / frames) * 100) / 100,
    encodeDoneAtMs,
    bytes: bytes.length,
    bitrateKbps: seconds > 0 ? Math.round((bytes.length * 8) / seconds / 1000) : 0,
    width: Math.max(1, Math.round(width * preset.scale)),
    height: Math.max(1, Math.round(height * preset.scale)),
    sampledFrames: samples.length,
    ...(textFit.length > 0 ? { textFit } : {}),
  }
  return { bytes, warnings, samples, metrics }
}

// ───────────────── V1（复刻提效）：spot-check —— 只渲指定帧，不编码成片 ─────────────────

/** spot-check 渲染结果（静帧 + 告警 + 计量；无成片字节）。 */
export interface SpotRenderResult {
  samples: RenderSample[]
  warnings: string[]
  metrics: RenderMetrics
}

/**
 * 只渲染 `frames` 里的若干帧（每帧走 `renderStillOnWeb` 单帧渲染，不启动编码器）。
 *
 * 为什么存在：复刻 / 调版会话的验证循环是「改一个细节 → 验证一次」，整片 450 帧
 * 编码是这条循环里最贵的一步（甜品复刻会话 46 次渲染里绝大多数只为看几个画面）。
 * spot-check 把单次验证成本从整片降到 N 张静帧。
 *
 * 每帧独立渲染：字体注入一次、能力判定一次、逐帧 `renderStillOnWeb`（互不共享
 * 渲染状态，帧号大也不受前面帧的影响）。
 */
export async function renderSpotFramesOnWeb(
  manifest: CompositionManifest,
  frames: readonly number[],
  options: SpotRenderOptions = {},
): Promise<SpotRenderResult> {
  if (frames.length === 0) {
    throw new WebRenderError(isEnglishUi()
      ? 'No spot-check target frames; pass 1–8 frame numbers.'
      : 'spot-check 目标帧为空，请传 1–8 个帧号。')
  }
  const { width, height, fps, durationInFrames } = manifest.meta
  const quality: RenderQuality = options.quality ?? manifest.meta.quality ?? 'standard'
  const preset = QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.standard
  const startedAt = Date.now()
  const perFrameTimeoutMs = Math.max(1, Math.round(options.perFrameTimeoutMs ?? SPOT_FRAME_TIMEOUT_MS))
  // Remotion 自己的 delayRender 闸门要比我们的硬预算先响（见 SPOT_FRAME_* 常量注释）。
  const delayRenderTimeoutInMilliseconds = Math.min(SPOT_FRAME_DELAYRENDER_TIMEOUT_MS, perFrameTimeoutMs)
  // 与整片渲染同一顺序：字体面先就绪（否则拍到回退字体的帧），再判能力。
  const fontWarnings = await applyManifestFonts(manifest)
  // A4 补漏（2026-11-11 真机复盘）：文字容量体检原本只挂在整片渲染上，而 **spot-check
  // 才是迭代环的主通道**（改一处验一处）。缺了它，探针回执恒为「⚪ 未实测」⇒ A4 的
  // 自检行在迭代期失效，模型退回逐张 read_image（真机实测 3 次探针 3 次 ⚪、9 张图）。
  // `auditTextFit` 是纯函数（同一份字形预算，不渲染），与整片渲染是同口径而非第二套判断。
  const textFit = auditTextFit(manifest, width, height)
  const textFitNotes = textFitWarnings(textFit, getStudioLocaleSnapshot().active)
  const capability: CanRenderMediaOnWebResult = await canRenderMediaOnWeb({ container: 'mp4', videoCodec: 'h264', width, height })
  if (!capability.canRender) {
    const detail = capability.issues.map((issue: CanRenderIssue) => issue.message).join(isEnglishUi() ? '; ' : '；')
    throw new WebRenderError(capabilityErrorMessage(detail))
  }
  const warnings = [
    ...fontWarnings,
    ...capability.issues
      .filter((issue: CanRenderIssue) => issue.severity === 'warning')
      .map((issue: CanRenderIssue) => issue.message),
    ...textFitNotes,
  ]
  const { signal } = options
  const samples: RenderSample[] = []
  const total = frames.length
  const composition = {
    id: 'studio-composition',
    component: StudioComposition,
    width,
    height,
    fps,
    durationInFrames: Math.max(1, Math.round(durationInFrames)),
    defaultProps: { manifest },
    calculateMetadata: null,
  } as const
  // REQ-041 F3：逐帧独立计预算 —— 一帧卡死只丢这一帧（口径在 `spot-frame-budget.ts`）。
  //
  // 边渲边传（2026-11-27 审查 P0-2 修复）：`onSample` 在**每帧字节到手时**立刻回调，
  // 不等整批 —— 此前回调在批末回放、且 `run.aborted` 抛在交付之前，同步卡死时已渲帧
  // 全丢（`spot-upload-ledger` 口径 1「渲出一张就立刻发」就是缺的那条）。回调放进
  // renderOne 闭包后，任何中途死亡（取消 / 看门狗撤单 / 页面崩）都已经把前面的帧
  // 逐张交出去了；`onProgress` 同样逐帧推进（此前批内进度恒 0、末尾瞬跳 100%）。
  let settled = 0
  const run = await runSpotFramesWithTimeout(frames, async (frame, frameSignal) => {
    const still = await renderStillOnWeb({
      composition,
      inputProps: { manifest },
      frame,
      licenseKey: options.licenseKey ?? DEFAULT_REMOTION_LICENSE_KEY,
      scale: preset.scale,
      delayRenderTimeoutInMilliseconds,
      signal: frameSignal,
    })
    const blob = await still.blob({ format: 'jpeg', quality: 0.85 })
    const bytes = new Uint8Array(await blob.arrayBuffer())
    // 这一帧的字节到手就交（执行器立刻回写宿主），不攒批、不等 run 返回。
    if (bytes.length > 0) {
      const sample: RenderSample = { frame, bytes }
      samples.push(sample)
      options.onSample?.(sample, samples.length - 1, total)
    }
    settled += 1
    options.onProgress?.(settled / total)
    return bytes
  }, {
    timeoutMs: perFrameTimeoutMs,
    ...(signal === undefined ? {} : { signal }),
    ...(options.onFrameStart === undefined ? {} : { onFrameStart: options.onFrameStart }),
  })
  // 中途取消：已渲帧已在上面逐帧交出（执行器 ledger 逐张上传，盘上是真的），
  // 这里如实抛出取消 —— 不要把 `run.done` 扣下来不交（那是 P0-2 的事故形态）。
  if (run.aborted) throw new WebRenderError(isEnglishUi() ? 'Render cancelled.' : '渲染已取消。')
  // 被放弃的帧也推进进度：进度条不能卡在「渲到一半」，否则宿主看到的是「没动静」。
  for (let index = 0; index < run.skipped.length; index += 1) {
    settled += 1
    options.onProgress?.(settled / total)
  }
  // 一帧都没渲出来 ⇒ 这是失败，不是「成功但没图」（否则模型会以为画面就是这样）。
  if (samples.length === 0) {
    const detail = run.skipped.map((skip) => skip.message).join(isEnglishUi() ? '; ' : '；')
    throw new WebRenderError(isEnglishUi()
      ? `No still frames were rendered: ${detail}. Try fewer target frames or quality:"draft"; rendering also stalls when the canvas page is hidden or in the background, so keep it visible.`
      : `静帧一张都没渲出来：${detail}。请降低目标帧数或换 quality:"draft" 再试；画布页被切到后台/隐藏时渲染不推进，也请保持画布页可见。`)
  }
  const skipWarnings = run.skipped.map((skip) => (isEnglishUi()
    ? `⚠️ ${skip.message}; the other ${samples.length} frames were rendered`
    : `⚠️ ${skip.message}；其余 ${samples.length} 张已渲出`))
  const totalMs = Date.now() - startedAt
  const metrics: RenderMetrics = {
    quality,
    frames: total,
    totalMs,
    // spot 口径：字体 + 能力判定的耗时**已经含在 `renderMs`（= `totalMs`）里**，
    // 没有独立"准备阶段"⇒ `prepareMs` 与三段拆解一律 0，保持「三段之和 ≈ prepareMs」不变。
    prepareMs: 0,
    prepareFontMs: 0,
    prepareProbeMs: 0,
    prepareCapabilityMs: 0,
    renderMs: totalMs,
    msPerFrame: Math.round((totalMs / total) * 100) / 100,
    encodeDoneAtMs: 0,
    bytes: 0,
    bitrateKbps: 0,
    width: Math.max(1, Math.round(width * preset.scale)),
    height: Math.max(1, Math.round(height * preset.scale)),
    sampledFrames: samples.length,
    // A4：spot 与整片同口径上报 —— 只渲几张静帧不影响「字放不放得下」的判定。
    ...(textFit.length > 0 ? { textFit } : {}),
  }
  return { samples, warnings: [...warnings, ...skipWarnings], metrics }
}

// ───────────────── 二期 D2：失败分类 + 有界重试（红线：重试前必须中断上一次） ─────────────────

export type RenderFailureKind = 'cancelled' | 'capability' | 'encode' | 'resource' | 'timeout' | 'unknown'

/**
 * 把渲染失败归因到一类（纯判定，不抛错）。
 *
 * 为什么要分类：`capability`（环境不支持）重试是纯浪费 —— 必然再失败一次，还白等
 * 一整轮编码；只有 `encode`（编码器中途失败 / 产物为空）值得重试。
 */
export function classifyRenderFailure(cause: unknown): RenderFailureKind {
  const name = (cause as { name?: string } | null)?.name ?? ''
  if (name === 'AbortError') return 'cancelled'
  const message = cause instanceof Error ? cause.message : String(cause)
  if (/不支持|not supported|canRender|cannot render/i.test(message)) return 'capability'
  if (/timeout|超时/i.test(message)) return 'timeout'
  if (/编码|encoder|codec|产物为空|arraybuffer/i.test(message)) return 'encode'
  if (/404|fetch|加载|decode|解码|缺失|not found/i.test(message)) return 'resource'
  return 'unknown'
}

/** 只有 `encode` 可重试（最多一次）—— 其余重试只会把同一次失败再走一遍。 */
export function isRetryableRenderFailure(kind: RenderFailureKind): boolean {
  return kind === 'encode'
}

export interface RetryRenderOptions extends RenderManifestOnWebOptions {
  /** 总尝试次数（含首次），缺省 2。 */
  maxAttempts?: number
  /** 重试前等待毫秒（缺省 600；给编码器释放资源的时间）。 */
  retryDelayMs?: number
}

/**
 * 带**有界重试**的渲染。
 *
 * 红线（计划 §七）：重试前必须确保上一次渲染已经中止 —— 否则两个编码器同时跑，
 * CPU 打满、两个都会失败。实现上靠两点：① 只在 `renderManifestOnWeb` **已抛出**
 * （意味着本次调用结束）后才重试；② 每次重试都复用同一个 `signal`，调用方 abort 时
 * 立即停手，绝不在 abort 之后继续起第二次。
 */
export async function renderManifestOnWebWithRetry(
  manifest: CompositionManifest,
  options: RetryRenderOptions = {},
): Promise<RenderedManifest> {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 2))
  const delayMs = Math.max(0, options.retryDelayMs ?? 600)
  let attempt = 0
  for (;;) {
    try {
      return await renderManifestOnWeb(manifest, options)
    } catch (cause) {
      const kind = classifyRenderFailure(cause)
      const aborted = options.signal?.aborted === true
      if (aborted || !isRetryableRenderFailure(kind) || attempt >= maxAttempts - 1) {
        if (cause instanceof WebRenderError) throw cause
        const message = cause instanceof Error ? cause.message : String(cause)
        throw new WebRenderError(isEnglishUi()
          ? `Render failed (${kind}): ${message}`
          : `渲染失败（${kind}）：${message}`)
      }
      attempt += 1
      if (delayMs > 0) await new Promise<void>((resolve) => { setTimeout(resolve, delayMs) })
      if (options.signal?.aborted === true) {
        throw new WebRenderError(isEnglishUi()
          ? 'Render cancelled (received abort signal before retry).'
          : '渲染已取消（重试前收到中断信号）。')
      }
    }
  }
}

// ───────────────── 二期 B2：渲染前探真值时长（浏览器解码器兜底） ─────────────────

export interface ManifestDurationProbe {
  /** `src → 真实秒数`（探不到的不入表）。 */
  realDurations: Record<string, number>
  warnings: string[]
}

/** 用原生 `<video>` 的 `loadedmetadata` 探时长（超时 / 出错返回 `undefined`，不抛错）。 */
function probeVideoDuration(src: string, signal?: AbortSignal): Promise<number | undefined> {
  return new Promise<number | undefined>((resolve) => {
    const element = document.createElement('video')
    let settled = false
    const finish = (value: number | undefined): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      element.removeAttribute('src')
      resolve(value)
    }
    const timer = setTimeout(() => finish(undefined), 8000)
    element.preload = 'metadata'
    element.muted = true
    element.onloadedmetadata = () => finish(Number.isFinite(element.duration) && element.duration > 0 ? element.duration : undefined)
    element.onerror = () => finish(undefined)
    if (signal !== undefined) {
      if (signal.aborted) { finish(undefined); return }
      signal.addEventListener('abort', () => finish(undefined), { once: true })
    }
    element.src = src
  })
}

/**
 * 探一份 manifest 里所有 video 轨的真实时长。
 *
 * 只探 `video` 轨：`audio` 不影响画面排布（音频时长由 `<Audio>` 自己播到进程结束，
 * 短了只是没声，不会出现黑帧）；探它只增加渲染前等待。
 */
export async function probeManifestDurations(
  manifest: CompositionManifest,
  signal?: AbortSignal,
): Promise<ManifestDurationProbe> {
  const realDurations: Record<string, number> = {}
  const warnings: string[] = []
  // S1-B：容器子轨的 video 同样要探真值时长（回核链按 src 对账，漏子轨 = 校正盲区）。
  for (const track of flattenTracksDeep(manifest.tracks)) {
    if (track.type !== 'video') continue
    if (realDurations[track.src] !== undefined) continue
    const seconds = await probeVideoDuration(track.src, signal)
    if (seconds === undefined) {
      warnings.push(isEnglishUi()
        ? `Could not probe the real duration of "${track.src}" (browser decoder unavailable); rendered with the manifest-declared value.`
        : `未能探测「${track.src}」的真实时长（浏览器解码器不可用），已按 manifest 声明值渲染。`)
      continue
    }
    realDurations[track.src] = seconds
  }
  return { realDurations, warnings }
}

/**
 * 把探测到的真值套回 manifest（**只在结果仍自洽时**改）。
 *
 * 为什么加这道自洽检查：改短 video 轨会让原本重叠的相邻轨不再重叠（转场失效），
 * 宿主侧刚为此加过"校正后复校"。这里若盲目改写，等于从客户端把那个洞重新打开。
 * 因此：校正结果必须仍能通过 `validateManifest`，否则**保留原样**并明确告警。
 */
function applyProbedDurations(
  manifest: CompositionManifest,
  probe: ManifestDurationProbe,
  warnings: string[],
): CompositionManifest {
  if (Object.keys(probe.realDurations).length === 0) {
    warnings.push(...probe.warnings)
    return manifest
  }
  const corrected = reconcileManifestVideoDurations(manifest, probe.realDurations, manifest.meta.fps)
  const candidate: CompositionManifest = { ...manifest, tracks: corrected.tracks }
  if (corrected.warnings.length === 0) {
    warnings.push(...probe.warnings)
    return manifest
  }
  if (validateManifest(candidate).ok) {
    warnings.push(
      ...probe.warnings,
      ...corrected.warnings,
      isEnglishUi()
        ? 'Video tracks were corrected to the real durations probed by the browser.'
        : '已按浏览器探测到的真实时长校正 video 轨。',
    )
    return candidate
  }
  warnings.push(
    ...probe.warnings,
    ...corrected.warnings,
    isEnglishUi()
      ? 'After correcting to the browser-probed real durations, the track layout and transitions are no longer consistent; kept the host-corrected durations instead (check the real duration of that clip).'
      : '按浏览器探测到的真实时长校正后，轨道排布与转场不再自洽，已保留宿主校正后的时长（请检查该片段的真实时长）。',
  )
  return manifest
}
