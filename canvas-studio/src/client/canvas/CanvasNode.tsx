import { memo, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { StudioCanvasNode } from '../../contracts/canvas.js'
import { INSTRUMENTAL_LYRICS, AUDIO_COMPOSITION_HINTS, AUDIO_COMPOSITION_LABELS } from '../../contracts/canvas.js'
import { retryActionFor } from '../../canvas-actions.js'
import { RETRY_ACTION_KEYS, isRetryAction } from '../../failure-action.js'
import { formatMediaDuration } from '../../canvas-aspect.js'
import { formatAudioClock } from '../../audio-card-mode.js'
import { quantizeTime } from '../../canvas-time.js'
import { generationParamsOf, isVideoGenerationNode } from '../../node-params.js'
import { audioParamText, audioPromptViewOf } from '../../audio-params.js'
import { bodyCharCount, estSecondsOf } from '../../voice-dims.js'
import { resolutionDisplay } from '../../resolution-display.js'
import { resolveResolution } from '../../resolution-resolve.js'
import type { ResolutionId } from '../../resolution-tiers.js'
import { isComposeProduct } from '../../shot-versions.js'
import { productLabelKeyOf } from '../../workflow-stage.js'
import { headTitleOf, declaredReadingsOf } from '../../node-presentation.js'
import type { CanvasSpotlightTier } from '../../canvas-lineage.js'
import { kindAccentOf, kindLabelTextOf, referenceRoleKeyOf } from './labels.js'
import { HOVER_PREVIEW_DELAY, claimHoverVideo, releaseHoverVideo, prefersReducedMotion } from './hover-video.js'
import { useWaveBars } from '../use-waveform.js'
import { useGenerationSpend } from '../spend-store.js'
import { formatCredits } from '../../account-format.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'

/**
 * Tool names for the transient (loading) node titles.
 *
 * `inpaint` 仅为**历史节点**保留：该工具已于 2026-09-11 删除，老项目里由它生成
 * 的节点仍在画布上，重试时要能显示正确的加载文案。新节点不会再产生这个 toolName。
 */
const TOOL_TITLES: Readonly<Record<string, StudioUiKey>> = {
  image_generate: 'nodeToolRunningImageGenerate',
  image_generate_withtxt: 'nodeToolRunningImageGenerateWithText',
  character_generate: 'nodeToolRunningCharacterGenerate',
  inpaint: 'nodeToolRunningInpaint',
  video_generate: 'nodeToolRunningVideoGenerate',
  video_composite: 'nodeToolRunningVideoComposite',
  tts_voiceover: 'nodeToolRunningTts',
  music_generation: 'nodeToolRunningMusic',
}

/** CV-010：超过该秒数认为「可能卡住」，overlay 追加可打断提示。 */
const LOADING_SLOW_THRESHOLD = 180

/** CV-128：全画布同一时刻只允许一个音频在响（模块级登记，显式点击播放时互停）。 */
let activeAudioEl: HTMLAudioElement | null = null
/** CV-128：音频波形条数量（高度由节点 id 确定性派生，见 waveBars）。
 * CV-290：28 → 96 —— 卡片加宽到 480 后 28 根平摊出 ~14px 的胖块，观感稀疏；
 * 96 根 + 1px 间隙在 480 宽下每根 ~3px，起伏细腻。真包络（ffmpeg 峰值，
 * 每 250 样本一片）远密于 96，重采样无精度损失；上限恰为 WAVE_BARS_MAX。 */
const AUDIO_WAVE_BARS = 96

/**
 * CR-066：全局共享的 1s ticker——所有 loading 节点订阅同一个定时器，避免每个
 * loading 节点各起一个 setInterval + 每秒各重渲染一次（批量生成时 N 个定时器）。
 * 监听器归零时自动停表。
 */
const loadingTicker = (() => {
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setInterval> | null = null
  const stopIfEmpty = (): void => {
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn)
      if (timer === null) timer = setInterval(() => { for (const l of [...listeners]) l() }, 1000)
      return () => { listeners.delete(fn); stopIfEmpty() }
    },
  }
})()

/** Resize corners (grid of 9, center omitted). */
const RESIZE_CORNERS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const
export type ResizeCorner = typeof RESIZE_CORNERS[number]

/** Props for a single canvas node box. */
export interface CanvasNodeProps {
  node: StudioCanvasNode
  selected: boolean
  /**
   * 档位继承来源（2026-10-27）：与节点输入卡**同一份**参数，保证卡上角标与
   * 输入卡 chip 显示同一个生效值（改造前角标写死 `?? '480p'`，与输入卡的
   * `?? '736p'` 互相矛盾）。缺省 = 只按节点参数与出厂值显示。
   */
  resolutionInherit?: {
    readonly plan?: ResolutionId
    /** 设置页默认（调用方按节点 kind 选好图片档还是视频档）。 */
    readonly settings?: ResolutionId
  } | undefined
  /** CV-089：主被拖节点标记 —— 仅在拖动中被按下那个节点为 true；
   * 多选拖拽时区分「主」与「随从」成员，给主节点更明显的视觉。 */
  primary?: boolean
  /**
   * CV-384 P0-1：拖拽手势进行中（主拖 + 随从 + 托盘代理，spotDragIds 命中）
   * —— 挂 `.csNodeDragging` 把这张卡**单独**提升为合成层。静态节点画进世界层
   * 的瓦片（不再每节点一层），只有被拖的卡逐帧动。R-P0-12 纪律不变：不参与的
   * 节点不传，props 全等，memo 不破。
   */
  dragging?: boolean
  /**
   * R-P0-12 二增量：拖线手势的**悬停可落目标**（高亮即所得 —— 松手连线与
   * 拖线高亮共用 CanvasSurface 的同一份命中判定 linkDropTargetAt）。
   */
  linkTarget?: boolean
  /**
   * CV-186：血缘聚光的档位 —— 拖动中按血缘距离降档。`near` = 隔一层血缘
   * （挂 `.csNodeNear`，0.75）；`dim` = 更远与无关（挂 `.csNodeDimmed`，0.42）；
   * undefined = 亮档（不挂类）。
   *
   * 判定口径在 `src/canvas-lineage.ts`（唯一实现），本组件只负责上色 —— 同一
   * 规则只准一份实现，否则漏一处就出错（CV-160 的教训）。
   */
  tier?: CanvasSpotlightTier
  /**
   * C2：该片段在**成片序列**里的序号（1 起）。口径与底部时间轴同源 —— 都由
   * `src/shot-versions.ts` 的 `isShotClip` 筛出、按 `deriveTimelineOrder` 的顺序
   * 数号。undefined = 这个节点不进成片序列（关键帧 / 参考图 / 文案 / 音频 /
   * 已作废版本），不显示镜号 chip。
   *
   * 为什么不给每张卡都编号：产品里已有的两套编号都不可替代 ——
   * 标题里的「分镜 N」来自分镜卡、由生成血缘决定；时间轴上的序号是成片顺序、
   * 可被拖拽重排。再发明一套「按阶段数」的序位，会让同一张卡上出现三个
   * 互不相干的数字。镜号 chip 只回答一个问题：**它排在成片的第几段**。
   */
  shotIndex?: number
  /**
   * CV-220：生成队列全景文案（`null` / undefined = 不显示）。
   *
   * 只在**真有等待**时才有值（判定在 `queue-view.ts`，本组件不做判定）。放在
   * 遮罩上而不是别处：用户的疑问发生在「这张卡一直转圈」的那一刻，答案就该在
   * 同一处。
   */
  queueNote?: string | null
  /** Begin a drag (also selects; multi-select via ctrl/cmd). */
  onNodePointerDown(event: React.PointerEvent, node: StudioCanvasNode): void
  /** Begin a resize gesture. */
  onResizePointerDown(event: React.PointerEvent, node: StudioCanvasNode, corner: ResizeCorner): void
  /** Begin a manual connection drag (S6). */
  onLinkPointerDown(event: React.PointerEvent, node: StudioCanvasNode): void
  /** Commit an inline rename. */
  onRenameSubmit(id: string, title: string): void
  /** CV-001：提交文本类节点（sticky/text/prompt）的内联正文编辑。 */
  onTextSubmit(id: string, text: string): void
  /** 双击节点：文本类 = 内联编辑；audio = 播放；image/video = 居中 100%（CV-286，走 onCenterNode）。 */
  onOpenDetail(node: StudioCanvasNode): void
  /** CV-130：双击音频节点 —— 打开简单播放浮层（video 的播放走就近工具条「预览」）。 */
  onOpenPlayback?(node: StudioCanvasNode): void
  /** CV-286：双击 image/video 节点 —— 节点移到视口正中 + 缩放 100%（数学在 canvas-view.centerViewOf）。 */
  onCenterNode?(node: StudioCanvasNode): void
  /**
   * 网页作品（kind='web'）预览：双击节点或卡面「打开网页」按钮 → 真实网页弹层。
   * 未注册回调时双击退回详情面板（与 audio 的 onOpenPlayback 同款降级约定）。
   */
  onOpenWebPage?(node: StudioCanvasNode): void
  /** Request the context menu at screen coordinates. */
  onContextMenu(node: StudioCanvasNode, clientX: number, clientY: number): void
  /** CV-018：失败节点就地重试（重放同参数生成）。 */
  onRetry(id: string): void
  /**
   * REQ-040 B：版本堆栈角标的被折叠历史数（链尾节点才传；>0 才显示角标）。
   * 数据 = `computeWaterfallLayout.stacks`，历程模式限定。
   */
  stackCount?: number
  /** REQ-040 B：点击角标打开版本历史浮层（CanvasSurface 受控 stackNodeId）。 */
  onOpenStack?(node: StudioCanvasNode): void
  /**
   * REQ-040 C：卡面高频操作开关（历程模式 + 单选；媒体产物才出——文本类有
   * 内联编辑，分镜卡/便签不出）。缺省/关闭时整组不渲染（memo props 纪律照旧）。
   */
  showQuickActions?: boolean
  /** REQ-040 C：卡面「改提示词」——打开与就近工具条/右键菜单同一个输入卡。 */
  onQuickEditPrompt?(node: StudioCanvasNode): void
  /** REQ-040 C：卡面「重新生成」——透传 onRetry（判据走 canvas-actions.retryActionFor，不另写一套）。 */
  onQuickRetry?(id: string): void
  /**
   * CV-013/029：媒体加载后上报真实宽高（总是上报；分辨率回填与框比例校正
   * 的决策在 frame 侧统一处理）。加载失败（无真实尺寸）不上报。
   */
  onMediaNatural?(id: string, naturalWidth: number, naturalHeight: number): void
  /**
   * CV-177：托盘（kind=group）的成员数 —— 头部抓取带上报「几张」。
   * 只在组节点上给值；其它节点不传（也就不用为此多算一份子节点表）。
   */
  groupCount?: number
}

/** True when a pointer-down target is an interactive element (no drag). */
function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.closest('textarea, input, button, select, a, [contenteditable="true"]') !== null
}

/** 声音长度读数：固定一位小数（3.0s / 15.0s），与音频编辑卡时长口径一致。 */
function audioLengthOf(seconds: number): string {
  const tenths = Math.round(seconds * 10)
  return `${Math.floor(tenths / 10)}.${tenths % 10}s`
}

/**
 * 网页节点的地址栏文案：从节点 url 摘出作品相对路径（`<webId 前 8 位>/index.html`）。
 * 卡片上只做展示（地址栏观感），不参与任何加载 —— 加载只认 `node.url`。
 */
function webAddressOf(url: string | undefined): string {
  if (url === undefined || url.length === 0) return ''
  const marker = '/canvas-studio/websites/'
  const index = url.indexOf(marker)
  const rest = index >= 0 ? url.slice(index + marker.length) : url
  const parts = rest.split('/')
  if (parts.length >= 3) return `${(parts[1] ?? '').slice(0, 8)}/${parts.slice(2).join('/')}`
  return rest
}

/**
 * One canvas node: media box or text annotation, placed at its canvas-space
 * coordinates. The surface owns pan/zoom/drag/resize gestures; this component
 * is presentational and reports pointer-downs with the intended gesture.
 * Visual state follows the reference LayerData semantics: locked (no drag),
 * loading overlay, error badge, opacity, flipX/flipY (media only), hidden
 * nodes are filtered by the surface.
 */
export function CanvasNodeInner(props: CanvasNodeProps) {
  const { node, selected, primary = false, dragging = false, linkTarget = false, tier, shotIndex, groupCount, queueNote, onNodePointerDown, onResizePointerDown, onLinkPointerDown, onRenameSubmit, onTextSubmit, onOpenDetail, onOpenPlayback, onOpenWebPage, onCenterNode, onContextMenu, onRetry, onMediaNatural, stackCount, onOpenStack, showQuickActions, onQuickEditPrompt, onQuickRetry } = props
  const { t, snapshot } = useStudioUi()
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleInput, setTitleInput] = useState('')
  // CV-001：文本类节点双击进入内联正文编辑（失焦/Enter 提交，Escape 取消）。
  const [editingBody, setEditingBody] = useState(false)
  const [bodyInput, setBodyInput] = useState('')
  // 媒体加载失败兜底（验收反馈的「黑图」：URL 失效/产物损坏时不再静默黑块）。
  const [mediaFailed, setMediaFailed] = useState(false)
  // 失败状态必须跟着媒体 URL 走（覆写同名文件后 URL 会变；不重置的话一次 404
  // 会让这张卡永远显示「加载失败」）。
  const mediaUrl = node.url
  useEffect(() => { setMediaFailed(false) }, [mediaUrl])
  // CV-083：视频时长角标（loadedmetadata 现算显示，不落盘——重载后重新
  // 读取 metadata 时长自然恢复，省一条契约字段）。
  const [durationLabel, setDurationLabel] = useState<string | null>(null)
  // CV-089：媒体真实分辨率（视频 = videoWidth/Height，图片 = naturalWidth/Height）。
  // 加载失败（无尺寸）时不显示分辨率角标。
  const [mediaDims, setMediaDims] = useState<{ width: number; height: number } | null>(null)
  // CV-082：hover 自动播放（muted + loop）。videoRef 持有元素；hoverTimer
  // 承载 150ms 启动延迟；卸载/离开时统一 stopHoverPreview 清理。
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const hoverTimer = useRef<number | null>(null)
  // CV-128：音频节点就地播放（<audio> + 自绘播放按钮）。音频不做 hover 自动
  // 播放（声音突然响起体验差），改为显式点击播放；全画布同时只允许一个在响。
  const audioRef = useRef<HTMLAudioElement | null>(null)
  // CV-130：进度条可拖动 —— 需要指针横坐标 → 秒数的换算基准，故进度条自身要 ref
  // （与 VideoPlayerModal 同款 pointer capture 手势）。audioDuration 用于换算与
  // aria-valuemax；拖动期间置 seeking 标志，避免 timeupdate 覆写手势位置。
  const audioProgressRef = useRef<HTMLDivElement | null>(null)
  const audioSeekingRef = useRef(false)
  const [audioPlaying, setAudioPlaying] = useState(false)
  const [audioProgress, setAudioProgress] = useState(0)
  const [audioDuration, setAudioDuration] = useState(0)
  const isAudio = node.kind === 'audio'
  // C3：波形条走统一出口 useWaveBars —— 先按节点 id 确定性降级（CV-128：
  // 同一节点每次渲染一致），再异步向 Host 要真包络覆盖。旧的两套伪随机公式
  // 已消灭（另一套在 AudioPlayerModal，同样已收口）。
  const waveBars = useWaveBars(isAudio ? node.url : undefined, AUDIO_WAVE_BARS)
  // CV-010：loading 节点已耗时计时（以节点创建时刻为起点，每秒跳动）。
  // CR-066：订阅全局共享 ticker，不再每节点各起一个 setInterval。
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (node.isLoading !== true) return
    setNow(Date.now())
    return loadingTicker.subscribe(() => { setNow(Date.now()) })
  }, [node.isLoading])

  // CV-082：可 hover 预览的判定（loading/失败/错误节点不播；系统偏好减少
  // 动效时不自动播——这是展示增强，不是功能必需）。
  // REQ-041（2026-11-25 真机纠正）：段产物**不再挂在分镜卡里** —— 它在历程视图
  // 里自成一格（`SegmentCell.tsx`），所以这里只判 video 节点。
  const canHoverPreview = !mediaFailed && node.isLoading !== true && node.error === undefined
    && node.kind === 'video' && node.url !== undefined

  const stopHoverPreview = (): void => {
    if (hoverTimer.current !== null) {
      clearTimeout(hoverTimer.current)
      hoverTimer.current = null
    }
    const el = videoRef.current
    if (el !== null && !el.paused) {
      el.pause()
      el.currentTime = 0
    }
    if (el !== null) releaseHoverVideo(el)
  }

  const handleVideoEnter = (): void => {
    if (!canHoverPreview || prefersReducedMotion) return
    if (hoverTimer.current !== null) return
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null
      const el = videoRef.current
      if (el === null) return
      claimHoverVideo(el)
    }, HOVER_PREVIEW_DELAY)
  }

  // 卸载时清理（节点删除/隐藏时若正在播放必须停掉，否则声音/解码泄漏）。
  useEffect(() => { return () => {
    if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
    const v = videoRef.current
    if (v !== null && !v.paused) v.pause()
    if (v !== null) releaseHoverVideo(v)
    const a = audioRef.current
    if (a !== null && !a.paused) a.pause()
    if (a !== null && activeAudioEl === a) activeAudioEl = null
  } }, [])

  // CV-128：音频显式点击播放（不 hover 自动播放，避免声音突然响起）。
  // 全画布单实例：播放前先把其它正在响的音频停下。
  const handleAudioToggle = (): void => {
    const el = audioRef.current
    if (el === null) return
    if (!el.paused) {
      el.pause()
      return
    }
    if (activeAudioEl !== null && activeAudioEl !== el) activeAudioEl.pause()
    activeAudioEl = el
    el.play().catch(() => { /* 自动播放被拒时静默（保持波形/按钮原状） */ })
  }

  // CV-130：按指针横坐标 seek（pointer capture，拖出条外仍跟踪）。置 seeking
  // 标志让 timeupdate 让位给手势，否则拖到一半会被回放位置拽回去。
  const seekAudioToClientX = (clientX: number): void => {
    const el = audioRef.current
    const bar = audioProgressRef.current
    if (el === null || bar === null || audioDuration <= 0) return
    const rect = bar.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    // CV-508：落点量化到 0.01 秒（与预览浮层同一口径；卡上不显示时间文本，
    // 但 seek 落点精度不该比浮层粗）。
    el.currentTime = quantizeTime(ratio * audioDuration)
    setAudioProgress(ratio)
  }

  // CV-130：歌词摘要。卡片只有一行位置 → 取首个「非结构标记」的歌词行；
  // [Instrumental] 是占位串而非歌词，不能原样展示给用户。
  const audioLyrics = node.lyrics?.trim() ?? ''
  const lyricsIsInstrumental = audioLyrics.length === 0 || audioLyrics === INSTRUMENTAL_LYRICS
  const lyricsHeadline = lyricsIsInstrumental
    ? ''
    : (() => {
        const lines = audioLyrics.split('\n').map(line => line.trim()).filter(line => line.length > 0)
        return lines.find(line => !line.startsWith('[')) ?? lines[0] ?? ''
      })()

  // CV-128：订阅音频元素事件驱动进度条与按钮状态（timeupdate/ended/play/pause/
  // loadedmetadata）。loadedmetadata 现算时长角标（与视频同理，不落盘）。
  useEffect(() => {
    const el = audioRef.current
    if (el === null) return
    // CV-130：拖动进度期间不让 timeupdate 覆盖手势位置（seek 语义）。
    const onTime = (): void => {
      if (audioSeekingRef.current) return
      if (el.duration > 0) setAudioProgress(el.currentTime / el.duration)
    }
    const onEnded = (): void => { setAudioPlaying(false); setAudioProgress(0); if (activeAudioEl === el) activeAudioEl = null }
    const onPlay = (): void => setAudioPlaying(true)
    const onPause = (): void => setAudioPlaying(false)
    const onMeta = (): void => {
      if (!Number.isFinite(el.duration)) return
      setDurationLabel(formatMediaDuration(el.duration))
      setAudioDuration(el.duration)
    }
    el.addEventListener('timeupdate', onTime)
    el.addEventListener('ended', onEnded)
    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('loadedmetadata', onMeta)
    return () => {
      el.removeEventListener('timeupdate', onTime)
      el.removeEventListener('ended', onEnded)
      el.removeEventListener('play', onPlay)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('loadedmetadata', onMeta)
    }
  }, [node.id])

  // CR-068：canHoverPreview 翻假（媒体加载失败/节点报错/进入 loading）时取消
  // 已排的 hover 播放 timer——否则到点仍会对已失败的媒体意外 play。
  useEffect(() => {
    if (!canHoverPreview) stopHoverPreview()
  }, [canHoverPreview])

  const isMedia = node.kind === 'image' || node.kind === 'video'
  const isGroup = node.kind === 'group'
  const opacity = node.opacity ?? 1
  // CV-108：失效版本（被新版取代 / 手动作废）——灰显 + 角标，但仍留在画布上可回溯、可恢复。
  const retired = node.supersededBy !== undefined || node.retired === true
  /* C10：镜头条的头 / 脚。
     位置语义从「四角里挑一个」改成**固定两行**：
       头部 = 「这是什么产物」：类型标签 + 标题 + 身份（镜号 / 版本 / 锁 / 失效）
       脚部 = 「读什么数」    ：左读数（音轨构成 / 时长 / 分辨率 / 声明时长 / 字数）
                              右素材角色（金色书签）
     为什么拆成一组布尔量而不是把条件散在 JSX 里：「这条行要不要渲染」与
     「里面有几枚牌面」是两件事，混着写很容易出现「行渲染了但是空的」。
     **脚部永远渲染**（非分组节点）：它的 22px 是几何契约的一部分
     （canvas-aspect 的 NODE_FOOT_HEIGHT），时有时无会让体区高度跳一下 ——
     而且是在媒体 metadata 到达的那一刻跳，正好被用户看见。 */
  const showShotIdx = shotIndex !== undefined
  const showVersion = node.shotVersion !== undefined && node.shotVersion > 1 && !retired
  /* 三期 W5-4：草稿档角标。草稿片与交付片是同一条链上的两种画质，视觉上必须分开 ——
     否则「快速看一版」的半分辨率粗片会被当成最终成片交付出去。 */
  const showDraft = node.draft === true && !retired
  // 2026-12-25：音频精简卡（方案 B）—— 仅生成类音频（配音 / 音色 / 配乐 / 歌曲）
  // 收成「一行摘要 + 脚部声音长度」；上传 / 裁剪 / 导入音频沿用原卡面。
  const audioView = node.kind === 'audio' ? audioPromptViewOf(node.generationPrompt, node.toolName) : null
  const isGeneratedAudio = audioView !== null && (
    node.toolName === 'tts_voiceover' || node.toolName === 'music_generation'
    || audioView.fn === 'music' || audioView.fn === 'design'
  )
  /* REQ-040 C：卡面高频操作（历程模式 + 单选；媒体产物才出——文本类有内联编辑，
     分镜卡 / 便签不出；生成中的卡不出，避免和遮罩打架）。2026-12-25：生成类音频
     的 ✎ / ↻ 收进编辑卡与右键菜单，卡面不再重复露出。重新生成的判据唯一
     走 retryActionFor（渲染点内联判定，与就近工具条同一份实现，不另写一套）。 */
  const quickActs = showQuickActions === true && !isGroup && !retired && node.isLoading !== true
    && (node.kind === 'image' || node.kind === 'video' || (node.kind === 'audio' && !isGeneratedAudio))
  const isReference = node.isReference === true
  const showAudioMix = node.audioComposition !== undefined
  const showDuration = node.kind === 'video' && durationLabel !== null
  const showDims = mediaDims !== null
  // 实扣角标（2026-11-24）：只读流水里的 commit 金额，节点本身不存数字。
  // 老节点（无 generationId）恒为 unknown ⇒ 什么都不渲染，逐像素不变。
  const spend = useGenerationSpend(node.generationId)
  /* CV-289：resize 手柄扩到音频卡。isMedia 本身不能扩——672/801 两处渲染分支
     （媒体窗口 / 失败告警）按 image‖video 取镜，audio 有自己的体区分支，
     误扩会把 mp3 塞进 <video> 标签。音频在 resize 手势里走自由缩放
     （lockedResizeAspect 对 audio 返回 null，无自然比例可锁）。 */
  const showResize = !node.locked && (isMedia || isAudio)
  /* 头部类型标签：产物名（剧本 / 分镜 / 关键帧 / 角色 / 场景 / 片段 / 成片 / BGM …）。
     派生口径在 src/workflow-stage.ts 的 productLabelOf —— 与阶段轨道逐条对齐，
     不在这里另写一遍判据（那会让卡片与轨道各说各话）。 */
  const productKey = productLabelKeyOf(node)
  const headLabel = productKey !== null ? t(productKey) : kindLabelTextOf(node.kind, t)
  const headTitle = headTitleOf(node, headLabel)
  /* CV-505 P0-2：头部徽章 / 卡面「重新生成」的动作来自**动作表**（码 → 动作的唯一
     实现在 failure-action），不再只看「有没有 toolName + prompt」。只有 `retry` /
     `retry-with-cost` 渲染成按钮：余额不足 / 缺配置 / 终态归档失败 / 不可重放节点在
     画布上没有可执行入口，就渲染成不可点文本 —— 一个「点了必然再失败（或再扣费）」
     的按钮比没有按钮更坏。健康节点（无 error）同样过这张表，答案自然是 `retry`。 */
  const failureAction = retryActionFor(node)
  const retryKeys = node.error !== undefined && isRetryAction(failureAction)
    ? RETRY_ACTION_KEYS[failureAction]
    : null
  /** 脚部读数：声明值来自契约（node-presentation），实测值来自媒体元素。 */
  const declaredReadings = declaredReadingsOf(node, snapshot.active)
  // CV-010：已耗时（以本次生成开始时刻为起点；间隔 1s 的 now 驱动重渲染）。
  // CV-290：起点改读 loadingSince —— 重试/重生成发生在旧节点上时 createdAt
  // 是节点**创建**时刻（可能数天前），8262:09 就是这么来的；字段缺省（旧在途
  // 会话）回落 createdAt 保持可用。≥1h 进小时位（H:MM:SS），分钟位才不无限涨。
  const loadingStart = node.loadingSince ?? node.createdAt
  const loadingSeconds = node.isLoading === true ? Math.max(0, Math.floor((now - loadingStart) / 1000)) : 0
  const loadingLabel = loadingSeconds >= 3600
    ? `${Math.floor(loadingSeconds / 3600)}:${String(Math.floor((loadingSeconds % 3600) / 60)).padStart(2, '0')}:${String(loadingSeconds % 60).padStart(2, '0')}`
    : `${String(Math.floor(loadingSeconds / 60)).padStart(2, '0')}:${String(loadingSeconds % 60).padStart(2, '0')}`
  // F2（REQ-031 Step 5）：video 节点右下角标「16:9 · 5s · 720P」——读**生成参数**
  // （aspectRatio/duration/resolution），与演示一致；缺省读数与 UI 缺省同值
  // （16:9 / 5s / 480p）。无生成参数（上传素材）不显示；生成中让位给进度环。
  const videoBadge = (() => {
    if (node.kind !== 'video') return null
    // P2（2026-12-24）：只有视频生成类（video_generate / video_composite）才出生成读数；
    // 下载 / 字幕烧录 / 裁剪等节点的 generationPrompt 不带 aspectRatio/duration/resolution，
    // 此前只看「非空」会显示假角标（如「16:9 · 5s · 720P」）。
    if (!isVideoGenerationNode(node)) return null
    const params = generationParamsOf(node)
    if (params === null) return null
    const aspect = typeof params.aspectRatio === 'string' && params.aspectRatio !== '' ? params.aspectRatio : '16:9'
    const duration = typeof params.duration === 'number' && params.duration > 0 ? Math.round(params.duration) : 5
    // 生效档位走唯一 resolver（节点显式 > 项目预置 > 设置页 > 出厂）——与输入卡 chip
    // 同一份判定。改造前这里写死 `?? '480p'`，而输入卡写死 `?? '736p'`，
    // 于是同一个节点两处读数互相矛盾（且都与项目预置无关）。
    const resolution = resolveResolution({
      nodeValue: params.resolution,
      planValue: props.resolutionInherit?.plan,
      settingValue: props.resolutionInherit?.settings,
    }).id
    return `${aspect} · ${duration}s · ${resolutionDisplay(resolution).label}`
  })()
  // F3（REQ-031 Step 5）：video 生成中的进度环副文案「{模型} · {模式} · {时长}s」
  // ——环只是动画，**无假百分比**（后端 202+轮询没有进度回调，拍板③）。
  const videoRingSub = (() => {
    if (node.kind !== 'video' || node.isLoading !== true) return null
    const params = generationParamsOf(node)
    if (params === null) return null
    const channel = params.channel === 'fl2va' ? t('nodeMusicChannelDual') : t('nodeMusicChannelReference')
    const fallback = node.toolName === 'video_composite' ? 10 : 5
    const duration = typeof params.duration === 'number' && params.duration > 0 ? Math.round(params.duration) : fallback
    return `MiniMax H3 · ${channel} · ${duration}s`
  })()
  // REQ-032 F4：audio 生成中副文案 = 读 generationPrompt 回显（缺参回退，不猜）。
  // 三格式（演示 :1781-1785）：voice `{功能} · {参考 X/无参考音色} · {N 词条} · {est}s`、
  // design `{功能} · {N 词条} · {est}s`、music `{功能} · {含人声歌词/纯音乐} · {est}s`。
  // CV-550 A1：新旧两套键形统一由 audioPromptViewOf 读取（host 落盘节点也能回显）。
  const audioProgSub = (() => {
    if (node.kind !== 'audio' || node.isLoading !== true) return null
    const view = audioPromptViewOf(node.generationPrompt, node.toolName)
    if (view === null) return null
    const fn = view.fn
    // 净字口径与语音端一致（estSecondsOf / bodyCharCount，客户端 voice-dims）。
    const raw = fn === 'music' ? view.desc + view.lyrics : view.body
    const est = estSecondsOf(bodyCharCount(raw))
    const params = generationParamsOf(node)
    const selRaw = params === null ? undefined : params.voice_sel
    const sel = selRaw !== null && typeof selRaw === 'object' && !Array.isArray(selRaw)
      ? Object.keys(selRaw as Record<string, unknown>).length
      : 0
    if (fn === 'music') {
      const vocal = view.lyrics !== '' ? t('nodeMusicVocalLyrics') : t('nodeMusicVocalInstrumental')
      return t('nodeMusicSummary', { vocal, est })
    }
    const hasRef = view.ref !== ''
    const ref = fn === 'voice' ? (hasRef ? t('nodeVoiceRefPresent') : t('nodeVoiceRefAbsent')) : null
    const parts = [fn === 'voice' ? t('nodeVoiceModeVoice') : t('nodeVoiceModeDesign'), ref, t('nodeVoiceEntryCount', { count: sel }), `${est}s`].filter(p => p !== null && p !== '')
    return parts.join(' · ')
  })()
  // 2026-12-25（方案 B）：一行摘要取代旧的字幕条 + 歌词占位行 ——
  // 配音=旁白（要念的正文）、歌曲=歌词首行、BGM=音乐描述（优先中文自由描述），
  // 全文与声音描述仍在编辑卡 / 播放器里，不在卡面重复堆两遍。
  const audioSummary = (() => {
    if (audioView === null || !isGeneratedAudio) return null
    const fn = audioView.fn
    if (fn === 'music') {
      if (audioView.lyrics !== '') return { tag: t('nodeAudioSummaryLyrics'), text: lyricsHeadline }
      const desc = audioParamText(generationParamsOf(node), ['voice_free', 'caption_prompt', 'prompt']).trim()
      return desc !== '' ? { tag: t('nodeAudioSummaryDesc'), text: desc } : null
    }
    if (fn === 'design') {
      return audioView.desc.trim() !== '' ? { tag: t('nodeAudioSummaryDesc'), text: audioView.desc.trim() } : null
    }
    const text = audioView.body.trim() || (lyricsIsInstrumental ? '' : audioLyrics)
    return text !== '' ? { tag: t('nodeAudioSummaryNarration'), text } : null
  })()
  // 声音长度：ffprobe 实测 node.duration 优先，其次媒体 metadata，最后显式声明时长。
  const audioSeconds = typeof node.duration === 'number' && Number.isFinite(node.duration) && node.duration > 0
    ? node.duration
    : audioDuration > 0 ? audioDuration : audioView?.duration ?? 0
  const audioLengthText = node.kind === 'audio' && node.url !== undefined && audioSeconds > 0
    ? audioLengthOf(audioSeconds) : null
  const flipTransform = (node.flipX ? 'scaleX(-1) ' : '') + (node.flipY ? 'scaleY(-1)' : '')

  // CV-044：画布内视频不挂原生 controls（缩略预览，真正的播放走工具条「预览」），
  // 因此也不存在原生「双击=桌面全屏」的 shadow DOM 内部 handler——双击正常
  // 到达 handleDoubleClick（image/video 在其中 stopPropagation 后调 onCenterNode，
  // 不再放行冒泡）。
  // （此前试图在 capture 阶段拦截 / 覆盖 requestFullscreen 均无效：原生控件的
  // 双击全屏走 C++ 内部路径，不经过 JS 的 requestFullscreen，也非可取消默认动作。）

  const handleNodePointerDown = (event: React.PointerEvent): void => {
    // 2026-09-13（CV-169）：**shiftKey 不再提前 return**。改前这里是
    // `if (event.button !== 0 || event.shiftKey) return`，而 return 发生在
    // stopPropagation 之前 —— Shift+按节点会把事件放行到画布容器，容器的
    // 空白分支判「左键且无 Ctrl/Cmd」→ **清空整个选区并开始平移**。
    // 用户视角就是「按住 Shift 点一下图层，别的图层的选中全没了」。
    // Shift 在节点上本来没有语义（平移由空白拖拽 / 中键承担），一律按普通
    // 左键点击处理。
    if (event.button !== 0) return
    event.stopPropagation()
    if (isInteractiveTarget(event.target)) return
    onNodePointerDown(event, node)
  }

  const handleResizePointerDown = (event: React.PointerEvent, corner: ResizeCorner): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    if (node.locked) return
    onResizePointerDown(event, node, corner)
  }

  const handleLinkPointerDown = (event: React.PointerEvent): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    onLinkPointerDown(event, node)
  }

  const handleDoubleClick = (event: React.MouseEvent): void => {
    // CV-286（推翻 CV-283 拍板②「image/video 双击 = 视图复位」）：**image/video
    // 双击 = 该节点移到视口正中 + 100%** —— 旧口径放行冒泡到画布根 resetZoom，
    // 而那个出口钉死世界原点、与双击位置无关，点哪儿画布都落到同一处。改走
    // 节点级 onCenterNode（canvas-view.centerViewOf 纯函数）。audio 无演示覆盖，
    // 保留播放；预览仍走工具条。
    if (node.kind === 'image' || node.kind === 'video') {
      event.stopPropagation()
      onCenterNode?.(node)
      return
    }
    event.stopPropagation()
    if (node.locked || editingBody) return
    // D1 方案 A：文本类节点双击=节点内联编辑；其余节点双击=详情面板。
    // CV-241 Q3：带 url 的文字**素材 chip**（上传落卡）双击开详情只读预览 ——
    // 不进内联编辑（正文来自文件，改了也不会写回文件）。
    if (node.kind === 'sticky' || node.kind === 'text' || node.kind === 'prompt') {
      if (node.kind === 'text' && node.url !== undefined) {
        onOpenDetail(node)
        return
      }
      setBodyInput(node.text ?? node.title ?? '')
      setEditingBody(true)
      return
    }
    // CV-130：音频节点双击 = 打开简单播放器窗口（可拖进度 + 看完整歌词），
    // 未注册回调时退回详情面板（行为不退化）。
    if (node.kind === 'audio' && node.url !== undefined && onOpenPlayback !== undefined) {
      onOpenPlayback(node)
      return
    }
    // 网页作品双击 = 打开真实网页预览弹层（画布卡面本身不跑活页面）。
    if (node.kind === 'web' && node.url !== undefined && onOpenWebPage !== undefined) {
      onOpenWebPage(node)
      return
    }
    onOpenDetail(node)
  }

  const handleRenameSubmit = (): void => {
    setEditingTitle(false)
    if (titleInput.trim().length > 0) onRenameSubmit(node.id, titleInput.trim())
  }

  const handleBodySubmit = (): void => {
    setEditingBody(false)
    if (bodyInput !== (node.text ?? node.title ?? '')) onTextSubmit(node.id, bodyInput)
  }

  const handleBodyKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey) {
      // Enter 提交；Shift+Enter 换行（便签多行内容）。
      event.preventDefault()
      handleBodySubmit()
      return
    }
    if (event.key === 'Escape') {
      event.stopPropagation()
      setEditingBody(false)
    }
  }

  const handleContextMenu = (event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    onContextMenu(node, event.clientX, event.clientY)
  }

  // CV-013/029：媒体真实宽高就绪后上报 frame（总是上报，无论框比例是否
  // 偏差——分辨率回填不依赖裁切问题存在）。CV-089：同时回填本地 mediaDims
  // 用于节点右下角分辨率角标。
  const handleMediaLoad = (event: React.SyntheticEvent<HTMLImageElement | HTMLVideoElement>): void => {
    const element = event.currentTarget
    const naturalWidth = element instanceof HTMLVideoElement ? element.videoWidth : element.naturalWidth
    const naturalHeight = element instanceof HTMLVideoElement ? element.videoHeight : element.naturalHeight
    if (naturalWidth <= 0 || naturalHeight <= 0) return
    setMediaDims({ width: naturalWidth, height: naturalHeight })
    if (onMediaNatural !== undefined) onMediaNatural(node.id, naturalWidth, naturalHeight)
  }

  // CV-083：视频 metadata 就绪 → 分辨率上报 + 时长角标现算。
  const handleVideoMetadata = (event: React.SyntheticEvent<HTMLVideoElement>): void => {
    setDurationLabel(formatMediaDuration(event.currentTarget.duration))
    handleMediaLoad(event)
  }

  const className = [
    'csNode',
    selected ? 'csNodeSelected' : '',
    selected && primary ? 'csNodePrimary' : '',
    // CV-384 P0-1：拖拽中的节点才提升合成层（styles-canvas-perf.ts）。
    dragging ? 'csNodeDragging' : '',
    // R-P0-12 二增量：拖线悬停的可落目标 —— accent 环随光标在卡间移动。
    linkTarget ? 'csNodeLinkTarget' : '',
    node.locked ? 'csNodeLocked' : '',
    node.error !== undefined ? 'csNodeError' : '',
    node.isLoading ? 'csNodeLoading' : '',
    // CV-108：失效版本（被新版取代 / 已作废）灰显 + 虚线框，一眼区分「还在用」和「历史版本」。
    retired ? 'csNodeRetired' : '',
    // DD-03：成片节点（kind=video + toolName=compose）用青色描边 —— 「已冲印
    // 的成品」与「待用的素材」在画布上一眼可分。判定复用 shot-versions 的
    // isComposeProduct（全仓唯一口径），不在这里重写 `toolName === 'compose'`。
    isComposeProduct(node) ? 'csNodeFilm' : '',
    // CV-197：类型色彩身份（图 = accent / 视频 = teal / 音频 = gold；非媒体空串）。
    // 判据唯一在 labels.ts 的 kindAccentOf —— 五处表面共用，这里只负责挂上去。
    kindAccentOf(node.kind),
    // CV-183：托盘卡标记（**外层卡**；内层那个布局 div 是 csNodeGroup）。
    // CSS 靠它豁免「拖动置顶」：托盘一旦拿到 csNodePrimary 会被抬到 z-index 3，
    // 而不透明卡身当场盖住它自己的成员图（真机现象：拖托盘时图片消失、
    // 松手又回来）。见 styles.ts 的 .csNodeTray 规则。
    isGroup ? 'csNodeTray' : '',
    // CV-186：血缘聚光的档位（拖动中）。亮档不挂类 —— 判定与档位边界都在
    // canvas-lineage.ts（唯一实现）。选中项永不被压暗（它必在 lit 集里），
    // 这里再挡一道，避免上游传参出错时把正在操作的卡片压灰。
    tier !== undefined && !selected ? (tier === 'near' ? 'csNodeNear' : 'csNodeDimmed') : '',
  ].filter(Boolean).join(' ')

  return (
    <div
      className={className}
      // CR-081 / CV-384：节点位移走 transform，不用 left/top 逐帧改布局——
      // 改 transform 永不触发布局重绘。CV-384 起定位用 **2D translate**：
      // translate3d 是 3D 变换，会和 will-change 一样强制每节点常驻合成层，
      // 节点一多就把合成器瓦片内存预算摊爆（拖缩全员重光栅 = 抖动根源）；
      // 拖拽中的节点由 .csNodeDragging 单独提升（styles-canvas-perf.ts）。
      // DD-03：**不透明度的唯一出口是 `--cs-node-opacity`**。数据层（node.opacity）
      // 只写这个变量，状态层与血缘层各自只写一个乘数，最终 opacity 由
      // `.csNode` 一条 calc 统一算。改前这里是裸 `opacity`（inline），
      // 会静默压掉 .csNodeLocked(0.75) / .csNodeRetired(0.45) —— 那两个规则
      // 一直是死代码，失效版本从来没真的灰过（只有 grayscale 生效）。
      style={{
        left: 0,
        top: 0,
        transform: `translate(${node.x}px, ${node.y}px)`,
        width: node.width,
        height: node.height,
        // CV-384 P0-3：content-visibility: auto（styles-canvas-perf.ts）的
        // 占位尺寸按节点真实尺寸填 —— 离屏跳渲染时框不塌。
        containIntrinsicSize: `${node.width}px ${node.height}px`,
        '--cs-node-opacity': opacity,
      } as CSSProperties}
      onPointerDown={handleNodePointerDown}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      data-node-id={node.id}
    >
      {/* ================= C10：头部（镜头条） =================
          分组卡没有头 —— 它是容器不是产物，给它一个「类型 + 标题」会让人以为
          它能被生成。其余节点一律有头，卡片之间才好左右扫读。 */}
      {!isGroup && (
        <div className="csNodeHead">
          <span className="csNodeHeadKind">
            {/* CV-197：视频常驻 ▶ —— 与「悬停自动播放」（CV-082）互为表里：
                静止时也认得出这是视频，不必等鼠标扫过去。文字标签仍在，
                图标只是让它在缩略图尺寸下也能一眼分出来。 */}
            {node.kind === 'video' && <span className="csNodeHeadKindMark" aria-hidden>▶</span>}
            {headLabel}
          </span>
          {/* 失败时标题槽让给告警：长标题压不掉它，它也顺带成为「这张卡坏了」
              的第一现场（放大看画面才知道坏了，就太晚了）。
              CV-505：只有动作表说「能重试」时才出可点徽章（`retry-with-cost` 的文案
              自带「会计费」，D4 只做提示不做确认框）；其余动作在这里是纯文本 +
              原文悬停 —— 主行动由轮末动作条 / 右键菜单承担。 */}
          {node.error !== undefined
            ? (retryKeys !== null
              ? (
                <button
                  type="button"
                  className="csNodeHeadAlert"
                  title={`${node.error}\n${t(retryKeys.title)}`}
                  onClick={() => { onRetry(node.id) }}
                >
                  {t('nodeFailBadge', { badge: t(retryKeys.badge) })}
                </button>
              )
              : <span className="csNodeHeadAlert" title={node.error}>{t('nodeFailTitle', { error: node.error })}</span>)
            : (headTitle.length > 0
              ? <span className="csNodeHeadTitle" title={node.title ?? undefined}>{headTitle}</span>
              : null)}
          <div className="csNodeHeadChips">
            {/* CV-108：失效版本直接标出状态；版本号（有效时）与镜号同列。 */}
            {retired && (
              <span className="csNodeBadge csNodeBadgeRetired" title={node.retired === true ? t('nodeRetiredTipRetired') : t('nodeRetiredTipSuperseded')}>
                {node.retired === true ? t('nodeRetiredBadgeRetired') : t('nodeRetiredBadgeInvalid')}
                {node.shotVersion !== undefined ? ` · v${node.shotVersion}` : ''}
              </span>
            )}
            {/* REQ-040 B：版本堆栈角标 —— 被折叠的历史版本数（点击展开浮层可回滚）。
                与 showVersion（vN）互补：历史收进这里，画布上只显当前生效版本。 */}
            {stackCount !== undefined && stackCount > 0 && (
              <button
                type="button"
                className="csNodeBadge csNodeBadgeStack"
                title={t('nodeHistoryTitle', { count: stackCount })}
                onClick={event => { event.stopPropagation(); onOpenStack?.(node) }}
              >
                {node.shotVersion !== undefined && node.shotVersion > 1 ? `v${node.shotVersion} · ` : ''}{t('nodeHistoryBadge', { count: stackCount })}
              </button>
            )}
            {/* C2：镜号 chip —— 编号与底部成片时间轴同源（同一次 isShotClip 筛选、
                同一个 deriveTimelineOrder 顺序），所以卡上的 #N 与时间轴上的 N 是
                同一个数。拖拽重排时间轴后两者一起变，不会各说各话。 */}
            {showShotIdx && (
              <span className="csNodeBadge csNodeShotIdx" title={t('nodeSegmentTitle', { index: shotIndex })}>
                #{shotIndex}
              </span>
            )}
            {/* CV-108：版本链角标——「同一镜位重出过」的身份标记。
                REQ-040 B：有堆栈角标时版本号并入「vN · k 历史」（避免双 vN 并排）。 */}
            {showVersion && !(stackCount !== undefined && stackCount > 0) && (
              <span className="csNodeBadge csNodeBadgeVersion" title={t('nodeVersionTitle', { version: node.shotVersion })}>v{node.shotVersion}</span>
            )}
            {/* 三期 W5-4：草稿档 chip —— 半分辨率 / 低码率 / 10s 关键帧间隔渲出来的
                快速版。它与交付档走同一条落盘链，唯一差别是画质，所以只能靠角标认。 */}
            {showDraft && (
              <span className="csNodeBadge csNodeBadgeDraft" title={t('nodeDraftTitle')}>{t('nodeDraftBadge')}</span>
            )}
            {node.locked === true && <span className="csNodeBadge csNodeBadgeLock" title={t('nodeLockedTitle')}>🔒</span>}
          </div>
        </div>
      )}
      {/* REQ-040 C：卡面高频操作 —— hover 右上浮出（对齐交互原型 .acts 形态）。
          改提示词打开与就近工具条 / 右键菜单**同一个**输入卡；重新生成判据唯一
          retryActionFor（CV-505：码说「去充值 / 让 AI 处理」时不出现）。按钮在
          isInteractiveTarget 白名单内，不触发拖拽 / 框选。 */}
      {quickActs && (onQuickEditPrompt !== undefined || onQuickRetry !== undefined) && (
        <div className="csNodeQuickActs">
          {onQuickEditPrompt !== undefined && (
            <button type="button" className="csNodeQuickAct" title={t('nodeQuickEditTitle')} onClick={event => { event.stopPropagation(); onQuickEditPrompt(node) }}>✎</button>
          )}
          {onQuickRetry !== undefined && isRetryAction(failureAction) && (
            <button type="button" className="csNodeQuickAct" title={t('nodeQuickRetryTitle')} onClick={event => { event.stopPropagation(); onQuickRetry(node.id) }}>↻</button>
          )}
        </div>
      )}
      {isGroup
        ? (
          /* CV-177：托盘 = 顶部抓取带 + 主体留白。
             为什么要有这条带子：组框**没有 resize 把手**（showResize 只给媒体
             节点），所以「从哪儿按住托盘」只能由代码保证。改前托盘只比成员大
             12px，缩放 50% 时那圈边环只剩 6px，用户实际只能按住成员图片 ——
             而拖成员只动成员自己（store.moveNode 的跟随规则只有 parentId），
             于是「图片被拖出托盘、托盘原地不动」。
             带子高度是硬契约：CSS 的 24px 必须等于 canvas-view 的
             GROUP_HEAD_HEIGHT（有测试盯着这两个数）。 */
          <div className="csNodeGroup">
            <div className="csGroupHead">
              <span className="csNodeKind">{node.title ?? t('nodeGroupFallback')}</span>
              {/* 一张还是多张，决定了拖成员是否等价于拖托盘 —— 顺手写在带子上。 */}
              {(groupCount ?? 0) > 0 && <span className="csGroupCount">{t('nodeGroupCount', { count: groupCount ?? 0 })}</span>}
            </div>
          </div>
        )
        : null}
      {isMedia && node.url !== undefined && !mediaFailed
        ? (
          <div
            className="csNodeMediaBox"
            style={flipTransform ? { transform: flipTransform } : undefined}
            onPointerEnter={handleVideoEnter}
            onPointerLeave={stopHoverPreview}
          >
            {node.kind === 'image'
              ? (
                <img
                  className="csNodeMedia"
                  src={node.url}
                  alt={node.title ?? 'image'}
                  draggable={false}
                  onLoad={handleMediaLoad}
                  onError={() => { setMediaFailed(true) }}
                />
              )
              : (
                <video
                  ref={videoRef}
                  className="csNodeMedia"
                  src={node.url}
                  preload="metadata"
                  onLoadedMetadata={handleVideoMetadata}
                  onError={() => { setMediaFailed(true) }}
                />
              )}
            {/* CV-083 / CV-089：时长与分辨率角标已迁出媒体框 —— C2 起由底部角标带
                统一承载（见文件末尾的两条 .csNodeBadgeBand）。理由有两条，都不是
                审美：① 媒体框在 node.flipX/flipY 时带 scaleX(-1)/scaleY(-1)，
                挂在它里面的文字会跟着镜像，翻转过的视频时长曾显示成反写的数字；
                ② 分辨率角标与音轨构成角标此前都钉在右下角，实测互相压住。 */}
          </div>
        )
        : null}
      {isAudio && node.url !== undefined && !mediaFailed
        ? (
          <div className="csNodeAudioBox">
            {/* C10：卡内标题行已删 —— 标题进头部、时长进脚部、「这是音频」由头部的
                BGM 标签回答。同一张卡上写两遍标题，第二遍是噪音。 */}
            <div className="csNodeAudioWave" aria-hidden>
              {waveBars.map((height, index) => (
                <span
                  key={index}
                  className="csNodeAudioBar"
                  style={{
                    height: `${height}%`,
                    opacity: audioPlaying && (index / waveBars.length) <= audioProgress ? 0.95 : 0.4,
                  }}
                />
              ))}
            </div>
            <div className="csNodeAudioControls">
              <button
                type="button"
                className="csNodeAudioPlay"
                onClick={handleAudioToggle}
                // 双击按钮不该顺带弹出播放器窗口（连点播放是常见操作）。
                onDoubleClick={event => { event.stopPropagation() }}
                title={audioPlaying ? t('nodeAudioPause') : t('nodeAudioPlay')}
              >
                {audioPlaying ? '⏸' : '▶'}
              </button>
              {/* CV-130：可拖进度条（pointer capture）。stopPropagation 阻止
                  冒泡到节点根 —— 否则按下进度条会被当成「拖拽节点」。 */}
              <div
                ref={audioProgressRef}
                className="csNodeAudioProgress"
                role="slider"
                aria-label={t('nodePlaybackProgressAria')}
                aria-valuemin={0}
                aria-valuemax={Math.round(audioDuration)}
                aria-valuenow={Math.round(audioProgress * audioDuration)}
                onPointerDown={event => {
                  event.stopPropagation()
                  audioSeekingRef.current = true
                  event.currentTarget.setPointerCapture(event.pointerId)
                  seekAudioToClientX(event.clientX)
                }}
                onPointerMove={event => {
                  if (audioSeekingRef.current) seekAudioToClientX(event.clientX)
                }}
                onPointerUp={event => {
                  audioSeekingRef.current = false
                  event.currentTarget.releasePointerCapture(event.pointerId)
                }}
                onDoubleClick={event => { event.stopPropagation() }}
              >
                <div className="csNodeAudioProgressFill" style={{ width: `${audioProgress * 100}%` }} />
              </div>
              {audioDuration > 0 && (
                <span className="csNodeAudioTime" aria-hidden>
                  {formatAudioClock(audioProgress * audioDuration)} / {formatAudioClock(audioDuration)}
                </span>
              )}
            </div>
            {/* 2026-12-25（方案 B）：一行摘要（旁白 / 描述 / 歌词），悬停显示全文。 */}
            {audioSummary !== null && (
              <div className="csNodeAudioSummary" title={audioSummary.text}>
                <span className="csNodeAudioSummaryTag">{audioSummary.tag}</span>
                <span className="csNodeAudioSummaryText">{audioSummary.text}</span>
              </div>
            )}
            {/* preload=metadata：轻量取时长/可播，不提前拉全文件。 */}
            <audio
              ref={audioRef}
              className="csNodeAudioEl"
              src={node.url}
              preload="metadata"
              onError={() => { setMediaFailed(true) }}
            />
          </div>
        )
        : null}
      {/* C10：加载失败卡 —— 只留一句说明，居中。
          告警牌面是 inline-flex，在 flex 列里默认被拉伸成满宽；不给它居中，
          失败卡会读成「一行被拉长的字」而不是「这张卡坏了」。
          用 .csNodeAlert（不占标题格的那一种）：这里的正文本身就是告警，
          头部还留着类型标签与标题，两处不该长得不一样。 */}
      {isAudio && mediaFailed && (
        <div className="csNodeText csNodeTextAlert">
          <span className="csNodeAlert">{t('nodeAudioLoadFailed', { title: node.title ?? node.kind })}</span>
        </div>
      )}
      {isMedia && mediaFailed && node.isLoading !== true && (
        <div className="csNodeText csNodeTextAlert">
          <span className="csNodeAlert">{t('nodeMediaLoadFailed', { title: node.title ?? node.kind })}</span>
        </div>
      )}
      {/* F1（REQ-031 Step 5）：video 空态 —— 橙色摄像机图标 + 引导语（演示 1:1）。
          无产物、未在生成时渲染；点节点本身即选中开输入框卡（该语义由 CanvasSurface 承载）。 */}
      {node.kind === 'video' && node.url === undefined && node.isLoading !== true && (
        <div className="csNodeVideoEmpty">
          <span className="csNodeVideoEmptyIcon" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="6" width="13" height="12" rx="2.5" />
              <path d="M16 10.5 21 8v8l-5-2.5" />
              <path d="m8.5 10 3.5 2-3.5 2Z" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <span className="csNodeVideoEmptyText">{t('nodeVideoEmpty')}</span>
        </div>
      )}
      {/* F1（REQ-032 Step 5）：audio 空态 —— 麦克风图标 + 引导语（演示 1:1）。
          无产物、未在生成时渲染；点节点本身即选中开输入框卡（CanvasSurface 承载）。 */}
      {node.kind === 'audio' && node.url === undefined && node.isLoading !== true && (
        <div className="csNodeAudioEmpty">
          <span className="csNodeAudioEmptyIcon" aria-hidden>
            <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="17" y="6.5" width="14" height="23" rx="7" />
              <path d="M9.5 22.5a14.5 14.5 0 0 0 29 0" />
              <path d="M24 37v4.5" />
              <path d="M17.5 41.5h13" />
              <path d="M37.6 6.2l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <span className="csNodeAudioEmptyText">{t('nodeAudioEmpty')}</span>
        </div>
      )}
      {node.kind === 'sticky' || node.kind === 'text' || node.kind === 'prompt'
        ? (
          <div className="csNodeText">
            {/* REQ-041（2026-11-25 真机纠正）：段产物**不再画在这里**。
                分镜卡回到纯文案卡 —— 一行一镜的格序是
                文字卡 → 关键帧 → 视频 → 音频，段产物属于「视频」那一格，
                由历程视图的 `SegmentCell` 渲染（`SegmentCell.tsx`）。
                上一版把 960×540 的段视频塞进 380×214 的格子体区，正文一展开
                就把画面压成一条亮带、文字骑在画面上 —— 结构错位，样式补不回来。 */}
            {/* C10：正文卡不再自己顶一个类型标签 —— 头部已经有「便签 / 文本 / 提示」，
                而且头部那一个是**派生出来的**（剧本卡会显示「剧本」而不是「文本」）。
                两处并存时，同一张卡会同时宣称自己是「文本」和「剧本」。 */}
            {editingBody
              ? (
                <textarea
                  className="csNodeBodyEdit"
                  value={bodyInput}
                  autoFocus
                  onChange={event => { setBodyInput(event.target.value) }}
                  onBlur={handleBodySubmit}
                  onKeyDown={handleBodyKeyDown}
                />
              )
              : <p className="csNodeBody">{node.text ?? node.title ?? ''}</p>}
          </div>
        )
        : null}
      {/* 网页作品（kind='web'）：卡片是静态「浏览器窗口」观感 —— 不跑活页面
          （N 个节点同时跑 Chromium 会拖垮画布且与拖拽手势打架）；双击或点
          「打开网页」才在弹层 iframe 里加载真实页面。 */}
      {node.kind === 'web'
        ? (
          <div className="csNodeWeb">
            <div className="csNodeWebBar" aria-hidden>
              <span className="csNodeWebDots"><i /><i /><i /></span>
              <span className="csNodeWebAddr">{webAddressOf(node.url)}</span>
            </div>
            <div className="csNodeWebBody">
              <span className="csNodeWebGlyph" aria-hidden>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M3.6 9h16.8M3.6 15h16.8" />
                  <path d="M12 3c2.6 2.5 3.9 5.5 3.9 9s-1.3 6.5-3.9 9c-2.6-2.5-3.9-5.5-3.9-9s1.3-6.5 3.9-9Z" />
                </svg>
              </span>
              <span className="csNodeWebHint">{t('nodeWebHint')}</span>
              {node.url !== undefined && onOpenWebPage !== undefined && (
                <button
                  type="button"
                  className="csNodeWebOpen"
                  onDoubleClick={event => { event.stopPropagation() }}
                  onClick={event => { event.stopPropagation(); onOpenWebPage(node) }}
                >
                  {t('nodeWebOpen')}
                </button>
              )}
            </div>
          </div>
        )
        : null}
      {/* CV-089：删 csNodeRing 死元素（空样式，不提供任何视觉）。 */}
      {node.isLoading && (
        <div className="csNodeOverlay">
          {/* F3：video 生成中 = 进度环（行进语义 csAdvanceSpin）+「生成中…」+ 参数副文案；
              其余类型维持原线性进度条。环不含百分比数字（后端无进度回调，拍板③）。 */}
          {node.kind === 'video' && <span className="csNodeVideoRing" aria-hidden />}
          <span className="csNodeOverlayLabel">
            {t(node.kind === 'video' ? 'nodeRunningLabel' : (TOOL_TITLES[node.toolName ?? ''] ?? 'nodeRunningLabel'))} · {loadingLabel}
          </span>
          {videoRingSub !== null && <span className="csNodeVideoRingSub">{videoRingSub}</span>}
          {audioProgSub !== null && <span className="csNodeVideoRingSub">{audioProgSub}</span>}
          {node.kind !== 'video' && <span className="csNodeProgress"><span className="csNodeProgressBar" /></span>}
          {queueNote != null && (
            <span className="csNodeOverlayHint">{queueNote}</span>
          )}
          {loadingSeconds >= LOADING_SLOW_THRESHOLD && (
            <span className="csNodeOverlayHint">{t('nodeOverlayLongHint')}</span>
          )}
        </div>
      )}
      {/* F2：video 参数角标（画幅 · 时长 · 清晰度）—— 钉在卡右下、脚部读数行上方。
          与脚部「实测读数」分工：这里读**声明的生成参数**（演示口径），生成中让位进度环。 */}
      {videoBadge !== null && node.isLoading !== true && (
        <span className="csNodeVideoBadge" title={t('nodeVideoBadgeTitle')}>{videoBadge}</span>
      )}
      {/* ================= C10：脚部（读数行） =================
          左 = 读数，右 = 素材角色。读数顺序按 node-presentation 的 READING_ORDER:
          音轨构成 → 时长 → 分辨率 → 声明时长 → 字数。
          顺序统一是**跨卡片可扫读**的前提：一排卡片里「时长」永远在「分辨率」
          左边，眼睛才不用每张卡重新找一遍。
          **永远渲染**（非分组节点）：这 22px 是几何契约（NODE_FOOT_HEIGHT）
          的一部分，时有时无会让体区在媒体 metadata 到达的那一刻跳一下。
          分组卡没有脚 —— 它没有产物，也就没有可读的数。 */}
      {!isGroup && (
        <div className="csNodeFoot">
          <span className="csNodeFootReadings">
            {/* 2026-12-25（方案 B）：音频声音长度一等读数（ffprobe 实测优先）。 */}
            {audioLengthText !== null && (
              <span className="csNodeAudioLength">{t('nodeAudioLength', { seconds: audioLengthText })}</span>
            )}
            {/* CV-143：成片音轨构成读数——不用回放听就能确认「环境声有没有被丢、
                BGM 有没有混进去」。单镜保留环境声、多镜全丢是自动策略，用户必须能
                一眼看到结论。 */}
            {showAudioMix && node.audioComposition !== undefined && (
              <span
                className="csNodeAudioMix"
                data-audio={node.audioComposition}
                title={AUDIO_COMPOSITION_HINTS[node.audioComposition]}
              >
                {AUDIO_COMPOSITION_LABELS[node.audioComposition]}
              </span>
            )}
            {/* CV-083：时长（m:ss，metadata 就绪后显示）。 */}
            {showDuration && <span className="csNodeDuration">{durationLabel}</span>}
            {/* CV-089：分辨率（图片视频都用；与时长同排，便于左右扫读）。 */}
            {showDims && mediaDims !== null && (
              <span className="csNodeMediaDims">{mediaDims.width} × {mediaDims.height}</span>
            )}
            {/* 2026-11-24：本次生成**真实消耗**（流水 commit 金额）。只在已结算时
                出现——「结算中」放脚部会让一排卡片反复闪，详情面板里说更合适。
                2026-12-15：与预估 chip 同尺 —— 走 formatCredits（整数、截断），
                不再吐 21.1354；否则同卡「预估 21 / 实扣 21.1354」并列对不上。
                账本精确值留在「积分流水」页（toFixed(4)，那是账，不是读数）。 */}
            {spend.phase === 'settled' && spend.credits !== null && (
              <span
                className="csNodeSpend"
                title={t('nodeSpendTitle', { credits: formatCredits(spend.credits) })}
              >
                ✦ {formatCredits(spend.credits)}
              </span>
            )}
            {/* C10：卡自带读数（不依赖媒体加载）—— 分镜卡的「3.2s」声明时长、
                文案卡的「128 字」。派生口径在 node-presentation，纯函数可直测。 */}
            {declaredReadings.map(reading => (
              <span key={reading.key} className={reading.key === 'declared-duration' ? 'csNodeDuration' : 'csNodeChars'}>
                {reading.text}
              </span>
            ))}
          </span>
          {/* CV-011：参考图素材角色（带色点），不用切托盘/详情就能认出参考节点。 */}
          {isReference && (
            <span className="csNodeRefBadge" data-role={node.referenceRole ?? 'image'} title={t('nodeRefBadgeTitle', { role: t(referenceRoleKeyOf(node.referenceRole)) })}>
              <span className="csNodeRefDot" />
              {t('nodeRefBadgeText', { role: t(referenceRoleKeyOf(node.referenceRole)) })}
            </span>
          )}
        </div>
      )}
      {editingTitle && (
        <input
          className="csNodeRename"
          value={titleInput}
          autoFocus
          onChange={event => { setTitleInput(event.target.value) }}
          onBlur={handleRenameSubmit}
          onKeyDown={event => {
            if (event.key === 'Enter') handleRenameSubmit()
            if (event.key === 'Escape') setEditingTitle(false)
          }}
        />
      )}
      {showResize && (
        <>
          {RESIZE_CORNERS.map(corner => (
            <div
              key={corner}
              className={`csNodeResize csNodeResize${corner.toUpperCase()}`}
              onPointerDown={event => { handleResizePointerDown(event, corner) }}
            />
          ))}
          <div
            className="csNodeLinkHandle"
            title={t('nodeDragHandleTitle')}
            onPointerDown={handleLinkPointerDown}
          />
        </>
      )}
    </div>
  )
}

// CR-063：memo 化——store 的 moveNode 只对「被移动节点及其子节点」产生新对象
// 引用（未变节点引用稳定），因此拖拽时未移动的节点不再重渲染。
export const CanvasNode = memo(CanvasNodeInner)