import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { INSTRUMENTAL_LYRICS } from '../../contracts/canvas.js'
import { libraryMediaUrl } from '../../contracts/asset-library.js'
import type { LibraryAsset } from '../../contracts/asset-library.js'
import type { ResolveRefItem } from '../../contracts/reference.js'
import { deleteEditorDraft, getEditorDraft, setEditorDraft } from '../../editor-drafts.js'
import { CHROME_CARD_WIDTH, CHROME_CARD_WIDTH_AUDIO } from '../../canvas-aspect.js'
import { CHROME_GAP, chromeScaleOf } from '../../canvas-view.js'
import { FILM_PACES, filmPaceAt, pacingPrefixOf, parseCameraMoves, type CameraMove } from '../../camera-moves.js'
import { AUDIO_FNS, DIMS, LAYER_ORDER, audioFnDisplayName, audioFnToolName, audioLayerDisplayName, assetFileFromUrl, bodyCharCount, composeItems, composeSpeechInstruct, dimOf, estSecondsOf, layerDims, stripWs, toLocalRef, type AudioCapItem, type AudioFn, type AudioLayer, type VoiceSel } from '../../voice-dims.js'
import { generationParamOf, isReplayable, parseGenerationParams, promptFieldsOf, promptValueOf, referenceNamesOf, referenceSlotOf, resolveReferenceSummaries, typedRefSourcesOf, withCategorySources, withGenerationParam, withPromptField, withRefSources, withReferenceNames, type PromptField, type TypedRefSource } from '../../node-params.js'
import { RESOLUTION_DISPLAY, resolutionDisplay, resolutionDisplaysFor, resolutionUpgradeTargets } from '../../resolution-display.js'
import { resolveResolution } from '../../resolution-resolve.js'
import type { ResolutionId } from '../../resolution-tiers.js'
import { styleDisplayNameOf, styleIdOfPrefix } from '../../visual-styles.js'
import { FilmSetupPanel, type FilmTab } from './FilmSetupPanel.js'
import { CreditChip, CreditChipButton } from './CreditChip.js'
import type { CreditQuoteParams } from '../../contracts/account.js'
import { StylePicker } from './StylePicker.js'
import { StyleHintBar } from './StyleHintBar.js'
import type { VideoPromptSpec } from '../../prompt-spec.js'
import { segmentViewsOf } from '../../prompt-spec.js'
import {
  briefOf,
  isBriefStale,
  isSourceStale,
  mergeLoadedLook,
  parseShotCardText,
  patchBrief,
  snapshotBriefFromCard,
  withBrief,
  type BriefLook,
  type BriefRig,
  type NativeBrief,
} from '../../native-brief.js'
import { DEFAULT_RIG, parseRigPrefix, rigParts, rigSummary, rigToPrefix } from '../../camera-rig.js'
import { BriefEditor } from './BriefEditor.js'
import { RigPicker } from './RigPicker.js'
import { VoiceLayerPop } from './VoiceLayerPop.js'
import { PromptEditor, type PromptEditorHandle } from './PromptEditor.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'

/** 输入框卡形态（REQ-031 拍板「同组件两形态」；REQ-032 加 audio 第三形态）：image = CV-281 既有；video = REQ-031；audio = 本需求。 */
export type InputCardForm = 'image' | 'video' | 'audio'

/** Props for the node input card (REQ-029/031, the demo-styled editing surface). */
export interface NodeInputCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  /** 画布可视区尺寸（屏幕 px）—— 锚定与夹取都要用它。 */
  viewport: { width: number; height: number }
  /** 底部被详情抽屉遮住的高度（屏幕 px）；夹取时避开。 */
  bottomInset: number
  /** 形态：按节点 kind 判定（CanvasSurface 传入）；缺省 image。 */
  form?: InputCardForm
  /** 当前项目全部节点：参考托盘的缩略图反查 + 「画布导入」来源候选池。 */
  allNodes: readonly StudioCanvasNode[]
  /** 「选择资产」来源（全局资产库）；缺省 = 只给画布导入。 */
  libraryAssets?: readonly LibraryAsset[]
  /** 解析句柄（Host 侧惰性提升 + 回写源节点）；缺省 = 托盘只读。 */
  onResolveRefs?(refs: readonly string[]): Promise<readonly ResolveRefItem[]>
  /** 悬停放大镜的落地：打开参考源节点的大图预览（CV-044 通道复用）。 */
  onOpenPreview?(node: StudioCanvasNode): void
  /** 提示词只写 `generationPrompt`（与就地浮层同一条写回路径）。 */
  onUpdateNode(id: string, updates: Partial<StudioCanvasNode>): void
  /** 「发送」的落点 = 既有重试链路（判据唯一走 node-params.isReplayable）；缺省按钮禁用。 */
  onRetry?(id: string): void
  /** REQ-032：frame 层非阻塞提示（fn 切换 / 清空 / 歌词保存）；缺省静默。 */
  onToast?(message: string): void
  /** REQ-032 Step 3：本地上传参考音色（host 落盘返 `{url, assetFile}`，**不建节点**）。缺省 = 本地上传置灰。 */
  onUploadMedia?(file: File): Promise<{ url: string; assetFile: string } | null>
  /** 关闭（× / Esc / 选中移走共用的出口）。 */
  onClose(): void
  /**
   * 档位继承来源（2026-10-27）：节点自己没点过清晰度时的生效值来自哪。
   *
   * 为什么要传进来而不是组件内读 store/设置：本组件是纯 props 面（无 useStudio），
   * 而"真实生效值"必须涵盖项目预置与设置页两层 —— 否则 chip 又会回到
   * 「自己猜一个 736p」的老毛病（改造前它就是这么在 480p 的项目里显示 720P 的）。
   * 缺省 = 不显示继承来源，只按节点参数 + 出厂值展示（宿主的既有测试无需提供）。
   */
  resolutionInherit?: {
    /** 项目预置：`project.plan.videoResolution`（画布只会把它递给视频节点）。 */
    readonly plan?: ResolutionId
    /** 设置页默认（调用方按节点 kind 选好图片档还是视频档）。 */
    readonly settings?: ResolutionId
  } | undefined
}

/**
 * 节点输入框卡（REQ-029 / CV-281 基座 + REQ-031 / CV-282 video 形态）——
 * 演示 1:1 还原（image：`canvas-imagenode-inputbox.html`；video：`canvas-videonode-inputbox.html`）。
 *
 * ## 形态（拍板「同组件两形态」）
 *
 * `form` 由节点 kind 判定。**image 形态** = CV-281 已验收面（本文件既有路径，零改动）。
 * **video 形态**（REQ-031）：
 * - 模式 Tab「首尾帧 / 全能参考」→ 写 `channel` 参数（'fl2va'/'ref2va'，Host
 *   `effectiveCapabilityOf` 显式通道优先）；两模式参数键**不互删**（切换保留各自
 *   参考数据，发送按当前模式取用）；
 * - 首尾帧 = `filename`（首帧）/ `filenameTail`（尾帧）双特殊单值槽（仅首/尾也可生成）；
 * - 全能参考 = 三分类托盘：图片 `filenames` ≤9 / 视频 `videoRefs` ≤3 / 音频
 *   `audioRefs` ≤3（H3 官方分路上限），合计 ≤12（`H3_MAX_TOTAL_FILES`）；
 * - 头部「音频」chip = **原生音轨开关**（`generateAudio` 布尔参数）——不是音频参考
 *   槽位的显隐（那是托盘里的音频分类）。**默认开**（后端不传字段也产出原生音轨）；
 *   关 = 显式 `false`，由 Host 结算段在产物落盘后去音轨（后端没有该开关，
 *   `generate_audio` 字段被业务 API 拒收，见 `src/video-audio-strip.ts`）；
 * - 发送前校验（UI 层）：合计 >12 拦截 + **音频不能作为唯一参考**（官方硬规则，
 *   与 `audio-reference.ts` 同文案）；参考视频合计时长 ≤15s 由 Host
 *   `validateH3VideoReferences` 在生成链路强校验（UI 无实测时长，不做假校验）。
 *
 * 其余纪律与 image 形态一致（见下）。
 *
 * ## 与就地浮层关系（历史）：替换 + 迁移分批（拍板⑧，Step 5 已收口）
 *
 * 就地浮层已退役：本卡是唯一编辑面。提示词编辑复用 PromptEditor + 同一份内存
 * 草稿表；image 参考托盘走 ReferenceSlotEditor 同一套数据契约；写回同一条
 * `withPromptField` 通路 —— 两条语义红线（**编辑不触发** / **判据唯一**）原样继承。
 *
 * ## 放置
 *
 * 渲染在 `.csCanvasLayer` **之外**（屏幕坐标锚定，同工具条）。常态锚在节点正
 * 下方、水平居中，间隙 = 演示 `CHROME_GAP`(12) × 视觉比例 —— 面板/工具条按
 * 演示 `--chrome-scale` **随 z×比例补偿 k 缩放**（`chromeScaleOf`：演示节点恒
 * 620px 时 k≡1，自然像素节点下 k 把 chrome/节点比值拉回演示基准；CSS 独立
 * `scale` 属性，不进 transform 列表：入场动画与缩放共用 transform 会互相覆盖）。
 * 纵向**不做视口夹取**（演示
 * 注释：clamp 会把 UI「钉」在视口内、与图脱开），只保留横向夹取与「避开详情
 * 抽屉」顶夹（演示没有抽屉，产品独有偏差登记 §九）。演示的放大态（body.zoomed
 * / 展开钮）已按拍板移除 —— 本卡只有一种形态。
 *
 * ## 1:1 还原纪律
 *
 * 色值/圆角/阴影照抄演示（accent 固定 `#ffb066`，偏差登记见两方案 §九/§十）。
 */

/** 演示放大镜钮（悬停缩略图浮出的预览入口）。 */
const ZOOM_ICON = (
  <svg width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <circle cx="6.5" cy="6.5" r="4.5" /><path d="m10 10 3.5 3.5" />
  </svg>
)

/** 演示播放钮（音频试听）。 */
const PLAY_ICON = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M8 5.5v13l11-6.5Z" />
  </svg>
)
const PAUSE_ICON = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M7 5h3.5v14H7Zm6.5 0H17v14h-3.5Z" />
  </svg>
)

/** 演示 fn 菜单钮的六边形图标（btnClear 族同款 stroke 风格）。 */
const CUBE_ICON = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2.7 20.7 7.4v9.2L12 21.3 3.3 16.6V7.4Z" /><path d="M3.3 7.4 12 12.1l8.7-4.7M12 12.1v9.2" />
  </svg>
)

/** 演示清空钮的垃圾桶图标（btnClear 逐字）。 */
const TRASH_ICON = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 6.5h15M9.5 6.5V4.8h5v1.7M7 6.5l.9 13.2h8.2L17 6.5M10.4 10v6.6M13.6 10v6.6" />
  </svg>
)

/** 「添加参考图」菜单的三个来源（演示顺序）；local 置灰见偏差登记。 */
type RefSource = 'local' | 'library' | 'canvas'

/** 底栏弹出层：模型 / 画幅档位 / 风格 / 摄像机 / 影片设置 / 积分 / fn 菜单 / 歌词弹层
    （同一时刻只开一个）。audio 四层设置面板（REQ-032 Step 2）用 `layer:` 前缀记录
    打开的是哪一层 —— 单一 openPop 状态，天然满足「同一时刻只开一个」。 */
type ChipPop =
  | 'model' | 'spec' | 'style' | 'camera' | 'film' | 'credit' | 'fn' | 'lyr'
  | `layer:${AudioLayer}`
  | null

// ==================== audio 形态（REQ-032 / CV-287）：参数解析 / 序列化（模块级纯函数） ====================

/**
 * 音频卡内存态（七元组 + duration/ref 透传）。每次变更**整体从本态重建**参数串
 * （不 spread 旧键 —— CS-PARAM-001「fn 切换残留上一形态的键」的结构性防线）。
 */
interface AudioCardState {
  fn: AudioFn
  sel: VoiceSel
  free: string
  body: string
  lyrics: string
  lyricsOn: boolean
  ref: string | null
  duration: number | null
}

/** 生成参数里取字符串（snake/camel 兜底链按序找第一个字符串值；缺省 = 空串）。 */
function audioParamString(raw: string | undefined, keys: readonly string[]): string {
  for (const key of keys) {
    const value = generationParamOf(raw, key)
    if (typeof value === 'string') return value
  }
  return ''
}

/** 生成参数里取选中集（voice_sel 对象：dimKey → string[]；非法形状一律视同未设置）。 */
function audioParamSel(raw: string | undefined): VoiceSel {
  for (const key of ['voice_sel', 'voiceSel']) {
    const value = generationParamOf(raw, key)
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const out: Record<string, readonly string[]> = {}
      for (const [dim, words] of Object.entries(value as Record<string, unknown>)) {
        if (Array.isArray(words) && words.every(word => typeof word === 'string')) out[dim] = words as string[]
      }
      return out
    }
  }
  return {}
}

/**
 * 音频参数 → 内存态。读取优先级：蛇形（后端契约 / host 落卡）→ 驼峰（agent
 * pending 工具入参 text/instructPrompt/prompt/lyrics）；fn 缺失按 toolName 推断；
 * 歌词带 host 的 `[Instrumental]` 纯器乐哨兵时读作「无歌词」（CV-130）。
 */
function parseAudioState(raw: string | undefined, toolName: string | undefined): AudioCardState {
  const fnRaw = generationParamOf(raw, 'fn')
  const fn: AudioFn = fnRaw === 'voice' || fnRaw === 'design' || fnRaw === 'music'
    ? fnRaw
    : toolName === 'music_generation' ? 'music' : 'voice'
  const stateLyrics = audioParamString(raw, ['lyrics'])
  const hostLyrics = audioParamString(raw, ['lyrics_prompt'])
  const lyrics = stateLyrics !== '' ? stateLyrics : hostLyrics === INSTRUMENTAL_LYRICS ? '' : hostLyrics
  const lyricsOnRaw = generationParamOf(raw, 'lyrics_on') ?? generationParamOf(raw, 'lyricsOn')
  const durationRaw = generationParamOf(raw, 'duration')
  const ref = audioParamString(raw, ['refaudio'])
  return {
    fn,
    sel: audioParamSel(raw),
    free: fn === 'music'
      ? audioParamString(raw, ['caption_prompt', 'prompt'])
      : audioParamString(raw, ['voice_free', 'voiceFree', 'instruct_prompt', 'instructPrompt']),
    body: audioParamString(raw, ['txt_prompt', 'text']),
    lyrics,
    lyricsOn: typeof lyricsOnRaw === 'boolean' ? lyricsOnRaw : lyrics.trim() !== '',
    ref: ref === '' ? null : ref,
    duration: typeof durationRaw === 'number' && Number.isFinite(durationRaw) ? durationRaw : null,
  }
}

/**
 * 内存态 → `generationPrompt`（整体重建）。键形（方案 §四）：
 * tts = `{fn, voice_sel, txt_prompt, instruct_prompt, voice_free, refaudio?, lyrics_prompt?, lyrics_on}`；
 * music = `{fn, voice_sel, caption_prompt, lyrics_prompt?, duration?, lyrics_on}`。
 * 歌词内容双写：`lyrics`（卡态，关开关也保留）+ `lyrics_prompt`（host 契约，仅
 * 开关开且非空才写 —— 否则 host 重放会把关掉的歌词唱出来）。
 */
function buildAudioPrompt(state: AudioCardState): string {
  const params: Record<string, unknown> = {
    fn: state.fn,
    voice_sel: state.sel,
    txt_prompt: state.body,
    lyrics_on: state.lyricsOn,
  }
  if (state.lyrics.trim() !== '') params.lyrics = state.lyrics
  if (state.lyricsOn && state.lyrics.trim() !== '') params.lyrics_prompt = state.lyrics
  if (state.ref !== null && state.ref !== '') params.refaudio = state.ref
  if (state.fn === 'music') {
    params.caption_prompt = state.free
    // Step 1 透传既有 duration（host 落卡值；D-MusicDur 由 Step 3 接管为 est 值）
    if (state.duration !== null) params.duration = state.duration
  } else {
    params.voice_free = state.free
    const instruct = composeSpeechInstruct(state.sel, state.free)
    if (instruct !== '') params.instruct_prompt = instruct
  }
  return JSON.stringify(params)
}

/** video 托盘分类定义（拍板「同组件两形态」的槽位配置化）。 */
interface TrayCategory {
  /** 参数键：omni = filenames(图)/videoRefs(视频)/audioRefs(音频)；fl = filename(首帧)/filenameTail(尾帧)。 */
  readonly key: string
  readonly labelKey: StudioUiKey
  readonly kind: 'image' | 'video' | 'audio'
  /** 数组键（多参考）vs 单字符串键（首帧/尾帧）。 */
  readonly multi: boolean
  readonly cap: number
}

/** 模型「高级」三选（拍板④：后端真实能力名；图生图/修复车道由链路自动决定）。 */
const MODEL_OPTIONS: readonly { value: string; labelKey: StudioUiKey; hintKey: StudioUiKey }[] = [
  { value: '', labelKey: 'vinModelAuto', hintKey: 'vinModelAutoHint' },
  { value: 'textRender', labelKey: 'vinModelTextRender', hintKey: 'vinModelTextRenderHint' },
  { value: 'krea2', labelKey: 'vinModelKrea', hintKey: 'vinModelKreaHint' },
]

/** 画幅三选（拍板⑤：后端 enum 只有这三种；清单数据驱动，扩 enum 时加行）。 */
const ASPECT_OPTIONS: readonly { value: string; labelKey: StudioUiKey }[] = [
  { value: '16:9', labelKey: 'vinAspectWide' },
  { value: '9:16', labelKey: 'vinAspectPortrait' },
  { value: '1:1', labelKey: 'vinAspectSquare' },
]

/**
 * 风格预设**已迁至 `src/visual-styles.ts`**（CV-288 / REQ-029 §十一）——
 * 原组件私有常量（通用 4 项、10–11 字短句）已退役：V1 实测证其**两轮一致地无效**
 * （见 docs/api-probe/style-prefix-20261009/）。本文件只消费清单，不再自持一份。
 */

/**
 * 摄像机四轴的候选清单 / 默认值 / 解析 / 拼串 / 步进**已迁至 `src/camera-rig.ts`**
 * —— 改造前这里自持一份 `CAMERA_BODIES/LENSES/FOCALS/APERTURES` 与
 * `cameraCursor` 游标，与 brief 弹层的另一套（`brief.look.rig` + 自己的 `RIG_AXES`）
 * 各改各的：label 漂成三处、hint 语义错位、清单外的值被静默改写成第 1 项。
 * 现在本文件只做**适配**：读 `cameraPrefix` → `parseRigPrefix`，写 `rigToPrefix`，
 * 面板交给共用的 `RigPicker`（tone=dark 沿用旧深色族）。
 */

/**
 * 积分读数（2026-11-24 起）：**不再有前端价目表**。
 *
 * 此前有三套前端价目（本文件一张按档位表、一张按行明细表，加上 `voice-dims` 里
 * 按字数算的公式）和真机实价全部对不上：15s 视频报 46、实扣 90
 * （−49%），TTS 100 字报 7、实扣 3（+133%）。根因不是数值错，是**两套计价**——
 * 前端自己乘除，后端按 quote 结算。
 *
 * 现在读数只有一个来源：`POST /canvas-studio/account/quote`（Host 代调后端
 * `POST /v1/generations/quote`，实测与 commit 一分不差）。参数从这里传出去，
 * 读数由 {@link CreditChip} / {@link CreditChipButton} 统一渲染。
 */

/** H3 官方分路上限与合计（与 `video-reference.ts` 常量同源口径）。 */
const VIDEO_CAPS = { images: 9, videos: 3, audios: 3, total: 12 } as const

/** 生视频模型三选（逐字取自演示；拍板：三选保留、未上线置灰——H3 是唯一可选模型）。
 *  id 沿用 CV-280 首页先例（`h3`）；`minimax-h3` 小写连字符形是上游 submodule 名，全仓禁用。 */
const VIDEO_MODELS = [
  { id: 'h3', name: 'MiniMax H3', cost: 20, capKey: 'vinCapH3', maxDur: 15, enabled: true },
  { id: 'seedance-20', name: 'SeedDance 2.0', cost: 16, capKey: 'vinCapSeedance20', maxDur: 10, enabled: false },
  { id: 'seedance-25', name: 'SeedDance 2.5', cost: 24, capKey: 'vinCapSeedance25', maxDur: 15, enabled: false },
] as const satisfies readonly { id: string; name: string; cost: number; capKey: StudioUiKey; maxDur: number; enabled: boolean }[]

/** video 画幅三选（阶段 2.1 起与 Host 枚举一致；1:1 联调就绪前成片可能降级，以实际产物为准）。 */
const VIDEO_RATIOS = [
  { value: '16:9', labelKey: 'vinRatioWide' },
  { value: '9:16', labelKey: 'vinRatioPortrait' },
  { value: '1:1', labelKey: 'vinRatioSquare' },
] as const satisfies readonly { value: string; labelKey: StudioUiKey }[]

/** 时长预设六档（拍板④；全部 ≤ H3 maxDur 15s；写 duration 参数走 Host clampDuration）。 */
const VIDEO_DURATIONS = [4, 6, 8, 10, 12, 15] as const

/**
 * 图片节点的清晰度菜单 = **图片视图**（720P / 1080P，无 480P）。
 *
 * 2026-10-27 拍板「图片下限 720P」：图片是定内容的静态依据（首帧图直接决定视频
 * 内容），降档省下的 0.6× 远小于判断失真导致的废片。视频侧仍是三档 ——
 * 视频贵在时长与重出，先出低档看内容再升档才划算。
 */
const IMAGE_RESOLUTION_DISPLAY = resolutionDisplaysFor('image')

/** video 模式（演示 Tab）：fl = 首尾帧（fl2va）；omni = 全能参考（ref2va）。 */
type VideoMode = 'fl' | 'omni'

export function NodeInputCard(props: NodeInputCardProps) {
  const { t, snapshot } = useStudioUi()
  const { node, view, viewport, bottomInset, allNodes, libraryAssets, onResolveRefs, onOpenPreview, onUpdateNode, onRetry, onToast, onUploadMedia, onClose } = props
  const form: InputCardForm = props.form ?? 'image'
  const isVideo = form === 'video'
  const isAudio = form === 'audio'
  const rootRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  // 入场动画：演示「未选中态停在锚点上，16px 下坠偏移 + 渐隐」——挂载次帧才挂
  // In 类，让过渡从偏移态走到落位（不写从视口外滑入，丢贴合感）。
  const [entered, setEntered] = useState(false)
  useEffect(() => { setEntered(true) }, [])

  const fieldRefs = useRef(new Map<string, PromptEditorHandle>())
  // 同一事件里连续提交多个字段时，后一个必须看到前一个写完的 JSON（浮层同款）。
  const rawRef = useRef(node.generationPrompt)
  rawRef.current = node.generationPrompt
  // 槽位表里没有的工具（generationPrompt 不可解析等）退到单一 prompt 字段；
  // 写回由 withPromptField 兜底（不可解析返回 null ⇒ 放弃写入，不留半截状态）。
  const parsedFields = promptFieldsOf(node)
  const promptFields: readonly PromptField[] = parsedFields.length > 0 ? parsedFields : [{ key: 'prompt', label: t('vinPromptFallback') }]

  // ---- 草稿（与浮层同一份内存表：重开回填；显式取消才丢弃）----
  // 演示没有「未保存」读数胶囊 —— 草稿机制保留，只撤展示（CV-283 拍板）。
  const seed = useRef(getEditorDraft(node.id))
  const [fieldDrafts, setFieldDrafts] = useState<Record<string, string>>({})
  const reportField = useCallback((key: string, next: string): void => {
    setFieldDrafts(previous => (previous[key] === next ? previous : { ...previous, [key]: next }))
  }, [])

  // ---- F1/F3 同款字段提交：只写 generationPrompt，不发生成请求 ----
  const commitPrompt = (key: string, next: string): void => {
    const raw = withPromptField(rawRef.current, key, next)
    if (raw === null) return
    rawRef.current = raw
    onUpdateNode(node.id, { generationPrompt: raw })
  }
  /** 原始参数写回（video 形态：channel/generateAudio/参考数组键）；undefined = 删键。 */
  const commitRaw = (key: string, value: unknown): boolean => {
    const raw = withGenerationParam(rawRef.current, key, value)
    if (raw === null) return false
    rawRef.current = raw
    onUpdateNode(node.id, { generationPrompt: raw })
    return true
  }
  /** 把每个字段编辑器里的当前草稿落成字段（「发送」先落字段再重试，C4 同款）。 */
  const commitAll = (): void => {
    for (const field of promptFields) fieldRefs.current.get(field.key)?.commit()
  }

  // ==================== REQ-043（CV-520）：母语编辑面 ====================
  /**
   * 本节点是否走母语意图通道（`params.brief` 合法）。
   *
   * 判据唯一 `briefOf`：没有 brief 的视频节点（手搓 / 老节点）**继续走现状 UI**
   * ——英文提示词可编辑 + 前缀 chips，逐字节零改动。这正是拍板「手搓节点不弹母语
   * 编辑面」的落地形态：不弹的前提是压根不进入这条分支，而不是弹出来再藏。
   */
  const brief = isVideo ? briefOf(node.generationPrompt) : null

  /** 写回 `params.brief`（只动 brief 键；briefRev 由 withBrief 顺带刷新）。 */
  const commitBrief = (patch: Partial<Pick<NativeBrief, 'scene' | 'cameraText' | 'audio'>>): void => {
    const raw = patchBrief(rawRef.current, patch)
    if (raw === null) return
    rawRef.current = raw
    onUpdateNode(node.id, { generationPrompt: raw })
  }

  /** 写回 `params.brief.look`（选项存 id；undefined = 删键）。 */
  const commitLook = (patch: Partial<BriefLook>): void => {
    const raw = patchBrief(rawRef.current, { look: patch })
    if (raw === null) return
    rawRef.current = raw
    onUpdateNode(node.id, { generationPrompt: raw })
  }

  /** 英文层的展示列表（段名 + 母语标签 + 段体）；无 spec 时为空。 */
  const briefSegments = useMemo(() => {
    const rawSpec = generationParamOf(rawRef.current, 'promptSpec')
    if (rawSpec === null || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) return []
    return segmentViewsOf(rawSpec as VideoPromptSpec)
  }, [node.generationPrompt])

  /**
   * 从分镜卡抓一份母语快照写进本节点（首次载入 / 重新载入共用一条实现）。
   *
   * 血统 = `params.shotNodeIds` 指向的分镜卡节点（与发送侧同一份血缘字段）。
   * 已存在的 brief 保留 `look`（分镜卡上本来就没有风格/运镜，重载不该把它们清掉）。
   */
  const loadBriefFromShot = (): boolean => {
    const shotIds = generationParamOf(rawRef.current, 'shotNodeIds')
    const ids = Array.isArray(shotIds) ? shotIds.filter((id): id is string => typeof id === 'string') : []
    const card = allNodes.find(entry => ids.includes(entry.id))
    if (card?.text === undefined) return false
    const snapshot = snapshotBriefFromCard(card.text, card.id)
    if (snapshot === null) return false
    // 载入 = 唯一一次跨通道搬运：旧前缀（无 brief 时设的摄像机）必须迁进 look.rig，
    // 否则它会「有值但退场」—— 界面上再没有入口能改回来（D4）。
    const raw = withBrief(rawRef.current, {
      ...snapshot,
      look: mergeLoadedLook(brief?.look, parseGenerationParams(rawRef.current)),
    })
    if (raw === null) return false
    rawRef.current = raw
    onUpdateNode(node.id, { generationPrompt: raw })
    return true
  }

  /** 能否提供「从分镜载入母语」入口：视频 + 有分镜血缘 + 卡面上真能反解出母语。 */
  const shotCard = useMemo(() => {
    if (!isVideo) return null
    const shotIds = generationParamOf(node.generationPrompt, 'shotNodeIds')
    const ids = Array.isArray(shotIds) ? shotIds.filter((id): id is string => typeof id === 'string') : []
    const card = allNodes.find(entry => ids.includes(entry.id))
    if (card?.text === undefined) return null
    return parseShotCardText(card.text) === null ? null : card
  }, [isVideo, node.generationPrompt, allNodes])

  /** Esc / × / 选中移走 —— 草稿保留（重开回填），与浮层同一纪律。
      audio 形态：文本域还没 blur 时 Esc 直接关卡（keyDown 先于 blur），把内存态
      落一次参数（commitAudio 串一致时自动跳过，不会产生重复撤销快照）。 */
  const closeKeepingDraft = (): void => {
    if (isAudio) commitAudio(audio)
    const dirty = promptFields.some(field => fieldDrafts[field.key] !== undefined && fieldDrafts[field.key] !== promptValueOf(node, field.key))
    if (dirty) setEditorDraft(node.id, { prompt: fieldDrafts })
    else deleteEditorDraft(node.id)
    onClose()
  }

  // ==================== video 形态：模式 Tab + 三分类托盘（CV-282 Step 1） ====================
  const initialChannel = generationParamOf(node.generationPrompt, 'channel')
  const [mode, setModeState] = useState<VideoMode>(initialChannel === 'fl2va' ? 'fl' : 'omni')
  /**
   * 「音频」= 原生音轨开关。
   *
   * **默认开**：实测后端不传字段也产出原生音轨（docs/av-timeline-plan.md §4.5，
   * fl2va 产物 AAC 32kHz 且有真实声音）——所以「缺省」不等于静音，初值必须按
   * `=== false` 判，写成 `=== true` 会让每个节点开局显示「关」却实际有声。
   */
  const [audioOn, setAudioOn] = useState(() => generationParamOf(node.generationPrompt, 'generateAudio') !== false)
  const [videoMenuFor, setVideoMenuFor] = useState<TrayCategory | null>(null)
  const [playingKey, setPlayingKey] = useState<string | null>(null)
  const playingAudioRef = useRef<HTMLAudioElement | null>(null)
  // 卸载时停掉试听（不留悬挂的 Audio 元素）。
  useEffect(() => () => { playingAudioRef.current?.pause() }, [])

  /** video 托盘分类（按当前模式）：fl = 首帧/尾帧双单值槽；omni = 图/视频/音频三分类。 */
  const videoCategories: readonly TrayCategory[] = mode === 'fl'
    ? [
        { key: 'filename', labelKey: 'vinCatFirst', kind: 'image', multi: false, cap: 1 },
        { key: 'filenameTail', labelKey: 'vinCatLast', kind: 'image', multi: false, cap: 1 },
      ]
    : [
        { key: 'filenames', labelKey: 'vinCatImage', kind: 'image', multi: true, cap: VIDEO_CAPS.images },
        { key: 'videoRefs', labelKey: 'vinCatVideo', kind: 'video', multi: true, cap: VIDEO_CAPS.videos },
        { key: 'audioRefs', labelKey: 'vinCatAudio', kind: 'audio', multi: true, cap: VIDEO_CAPS.audios },
      ]

  /** 分类当前句柄列表（单值键 = 空串视同未设置）。 */
  const categoryNames = (cat: TrayCategory): readonly string[] => {
    const value = generationParamOf(rawRef.current, cat.key)
    if (cat.multi) return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
    return typeof value === 'string' && value !== '' ? [value] : []
  }
  const videoTotal = videoCategories.reduce((sum, cat) => sum + categoryNames(cat).length, 0)

  /**
   * 分类写回：multi 空数组 / single 空串都**删键**（空值不许「已定义」透传给生成链）。
   *
   * CV-5xx：走 `withCategorySources` 而非裸 `commitRaw` —— 写分类句柄的同时同步
   * `refSources`（保留仍被任一分类引用的来源 + 本轮新解析的 learned）。否则
   * sourceRef 回写换名后 UI 反查只能靠 filename 兜底，句柄有效却显示「已断链」。
   */
  const commitCategory = (cat: TrayCategory, names: readonly string[], learned: readonly TypedRefSource[] = []): boolean => {
    const value = cat.multi ? (names.length > 0 ? [...names] : undefined) : (names[0] ?? undefined)
    const raw = withCategorySources(rawRef.current, cat.key, value, learned)
    if (raw === null) return false
    rawRef.current = raw
    onUpdateNode(node.id, { generationPrompt: raw })
    return true
  }

  const switchMode = (next: VideoMode): void => {
    if (next === mode) return
    setModeState(next)
    // 两模式参数键不互删（filenames/videoRefs/audioRefs 与 filename/filenameTail 各自保留）。
    commitRaw('channel', next === 'fl' ? 'fl2va' : 'ref2va')
  }
  const toggleAudio = (): void => {
    const next = !audioOn
    setAudioOn(next)
    // 开 = 删键（后端默认就产出原生音轨，不必发字段）；关 = 显式 false，
    // 这才是结算段去音轨的唯一触发条件（缺省不等于静音）。
    commitRaw('generateAudio', next ? undefined : false)
  }

  // ---- video 候选池：按模态过滤（画布节点 kind / 资产库 media.kind）；已被任意
  //      video 分类占用的句柄不再出现（同一文件不作两种参考）。 ----
  const videoTaken = useMemo(
    () => new Set(videoCategories.flatMap(cat => [...categoryNames(cat)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [node.generationPrompt, mode],
  )
  const videoCandidates = useMemo(() => {
    const build = (kind: 'image' | 'video' | 'audio') => {
      const fromCanvas = allNodes
        .filter(candidate => candidate.id !== node.id
          && candidate.url !== undefined
          && candidate.kind === kind
          && !(candidate.filename !== undefined && videoTaken.has(candidate.filename)))
        .map(candidate => ({
          ref: candidate.id,
          label: candidate.title ?? candidate.filename ?? t('refUndefinedName'),
          url: candidate.url as string,
        }))
      const fromLibrary = (libraryAssets ?? []).flatMap(asset => {
        const media = asset.media.find(entry => entry.kind === kind)
        if (media === undefined) return []
        const handle = `lib:${asset.id}`
        if (videoTaken.has(handle)) return []
        return [{ ref: handle, label: asset.name, url: libraryMediaUrl(asset.id, media.file) }]
      })
      return [...fromCanvas, ...fromLibrary]
    }
    return { image: build('image'), video: build('video'), audio: build('audio') }
  }, [allNodes, libraryAssets, node.id, videoTaken, t])

  /** 分类解析落位：句柄换好 → 上限/合计复核 → 写回（超限显式报错，不写半截）。 */
  const resolveIntoCategory = async (cat: TrayCategory, refs: readonly string[]): Promise<void> => {
    if (onResolveRefs === undefined || refs.length === 0) return
    setBusy(true)
    try {
      const items = await onResolveRefs(refs)
      const handles: string[] = []
      const failures: string[] = []
      /** 本轮解析到的来源（item.ref = 节点 id 或 lib:<id>，ResolveRefItem 契约回显）——与 image 形态 resolveAndCommit 同款，供 refSources 反查。 */
      const learned: TypedRefSource[] = []
      for (const item of items) {
        if (item.handle !== undefined) {
          handles.push(item.handle)
          learned.push({ handle: item.handle, sourceRef: item.ref })
        } else failures.push(t('refFailureItem', { label: item.ref, error: item.error?.message ?? t('refResolveFailed') }))
      }
      const current = categoryNames(cat)
      const room = cat.cap - current.length
      if (handles.length > room) {
        setError(t('vinCatLimitError', { label: t(cat.labelKey), cap: cat.cap }))
        setBusy(false)
        return
      }
      if (videoTotal + handles.length > VIDEO_CAPS.total) {
        setError(t('vinTotalLimitError', { count: videoTotal + handles.length, max: VIDEO_CAPS.total }))
        setBusy(false)
        return
      }
      if (handles.length > 0) commitCategory(cat, [...current, ...handles], learned)
      setError(failures.length > 0 ? failures.join(t('refFailureSep')) : null)
      setVideoMenuFor(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('vinResolveRefsFailed'))
    } finally {
      setBusy(false)
    }
  }
  const removeCategoryAt = (cat: TrayCategory, index: number): void => {
    commitCategory(cat, categoryNames(cat).filter((_, current) => current !== index))
  }
  /** 音频试听：一次只播一条；再点暂停。 */
  const togglePlay = (key: string, url: string): void => {
    if (playingKey === key) {
      playingAudioRef.current?.pause()
      setPlayingKey(null)
      return
    }
    playingAudioRef.current?.pause()
    const el = new Audio(url)
    el.addEventListener('ended', () => { setPlayingKey(previous => (previous === key ? null : previous)) })
    void el.play().catch(() => { setError(t('vinPlayFailed')) })
    playingAudioRef.current = el
    setPlayingKey(key)
  }

  // ==================== audio 形态：七元组状态 + 整体重写写回（REQ-032 Step 1） ====================
  const [audio, setAudio] = useState<AudioCardState>(() => parseAudioState(node.generationPrompt, node.toolName))
  /** chips 渲染条目（层序遍历 sel，自由段垫底 —— 演示 renderCaption 同序）。 */
  const audioItems = useMemo(() => composeItems(audio.sel, audio.free), [audio.sel, audio.free])
  /** 文本域草稿：onChange 只进内存态（updateNode 每次调用都进撤销栈，逐键写回会把
      undo 拆成单字级）；blur / 离散动作（chips ×、确定、fn 切换、清空）才落参数。 */
  const [lyricsDraft, setLyricsDraft] = useState(() => audio.lyrics)
  /** 唯一写回口：整体重建参数串 + 同步 toolName（fn 决定工具；键形随 fn 原子重写）。
      串与当前一致则跳过写回 —— blur 无改动时不留空的撤销快照。 */
  const commitAudio = (next: AudioCardState, toastText?: string): void => {
    setAudio(next)
    const raw = buildAudioPrompt(next)
    if (rawRef.current !== raw) {
      rawRef.current = raw
      onUpdateNode(node.id, { toolName: audioFnToolName(next.fn), generationPrompt: raw })
    }
    if (toastText !== undefined) onToast?.(toastText)
  }
  /** 词条 ×（演示 caption click data-rm）：单删一个词，层空则删键。 */
  const removeAudioTok = (dim: string, word: string): void => {
    const words = (audio.sel[dim] ?? []).filter(item => item !== word)
    const sel: Record<string, readonly string[]> = { ...audio.sel }
    if (words.length > 0) sel[dim] = words
    else delete sel[dim]
    commitAudio({ ...audio, sel })
  }
  /**
   * 面板选词（演示 `chooseWord` :1267-1290）：语义全在这里，控件只报事件 ——
   * - 已选 → 取消（再点一次）；未选且 `many` 满额 → **拒绝 + toast**（不静默丢弃）；
   * - 未选且 `many` 未满 / `one` / `seg` → 追加；`one`/`seg` 是「替换」（先清再放一个）；
   * - `excl` 互斥组（lang ↔ dialect）：本次真选中时，清掉同组另一维。
   */
  const chooseAudioWord = (dimKey: string, word: string): void => {
    const dim = dimOf(dimKey)
    if (dim === null) return
    const cur = audio.sel[dimKey] ?? []
    const max = dim.mode === 'many' ? (dim.max ?? 3) : 1
    let next: readonly string[]
    if (cur.includes(word)) {
      next = cur.filter(item => item !== word)
    } else if (dim.mode === 'many') {
      if (cur.length >= max) {
        onToast?.(t('vinToastLimitWords', { name: dim.n, max }))
        return
      }
      next = [...cur, word]
    } else {
      next = [word]
    }
    const sel: Record<string, readonly string[]> = { ...audio.sel }
    if (next.length > 0) sel[dimKey] = next
    else delete sel[dimKey]
    // 互斥组：本次真的选中了一个词时，同组其余维度一律清空（演示 :1285-1289）。
    if (next.length > 0 && dim.excl !== undefined) {
      for (const other of DIMS) {
        if (other.k !== dimKey && other.excl === dim.excl) delete sel[other.k]
      }
    }
    commitAudio({ ...audio, sel })
  }
  /** 滑杆取档（演示 `setSlide` :1292-1297）：写**档位词**永不写数字；回拖到空则删键。 */
  const setAudioSlide = (dimKey: string, stop: string | null): void => {
    const sel: Record<string, readonly string[]> = { ...audio.sel }
    if (stop === null) delete sel[dimKey]
    else sel[dimKey] = [stop]
    commitAudio({ ...audio, sel })
  }
  /** 清空本层（演示 `.pclr`）：只删本层各维的键，不动自由段/正文/其他层。 */
  const clearAudioLayer = (layer: AudioLayer): void => {
    const sel: Record<string, readonly string[]> = { ...audio.sel }
    let touched = false
    for (const d of layerDims(layer)) {
      if (sel[d.k] !== undefined) { delete sel[d.k]; touched = true }
    }
    if (!touched) return
    commitAudio({ ...audio, sel })
  }

  // ==================== 参考音色槽（REQ-032 Step 3，演示 .ref-slot :932）====================
  /** 仅 voice 模式渲染（design/music 隐藏槽，但状态保留、发送不带 —— §六）。 */
  const refSlotVisible = isAudio && audio.fn === 'voice'
  /**
   * 三来源候选池：画布 kind==='audio' 且有 url 的节点 + 资产库里带音频媒体的条目 + 本地上传。
   * 资产库侧**不按分类过滤**（角色/场景资产也可以带音色样本，多一条候选比漏一条好）；
   * 「音色」分类只是给用户一个专门的收纳 tab。
   */
  const audioRefCandidates = useMemo(() => {
    const fromCanvas = allNodes
      .filter(candidate => candidate.id !== node.id
        && candidate.kind === 'audio'
        && candidate.url !== undefined)
      .map(candidate => ({
        ref: candidate.id,
        label: candidate.title ?? candidate.filename ?? t('refUndefinedName'),
        url: candidate.url as string,
        source: 'canvas' as const,
      }))
    const fromLibrary = (libraryAssets ?? []).flatMap(asset => {
      const media = asset.media.find(entry => entry.kind === 'audio')
      if (media === undefined) return []
      return [{
        ref: `lib:${asset.id}`,
        label: asset.name,
        url: libraryMediaUrl(asset.id, media.file),
        assetFile: media.file,
        source: 'library' as const,
      }]
    })
    return [...fromCanvas, ...fromLibrary]
  }, [allNodes, libraryAssets, node.id, t])

  /** 已选参考音色的显示名（local: 查不到时退回 basename）。 */
  const audioRefLabel = audio.ref === null
    ? null
    : (audioRefCandidates.find(candidate =>
        candidate.ref === audio.ref
        || (candidate.source === 'library' && audio.ref === toLocalRef(candidate.assetFile))
        || (candidate.source === 'canvas' && audio.ref === toLocalRef(assetFileFromUrl(candidate.url)))
      )?.label ?? assetFileFromUrl(audio.ref))

  /** 选一个参考音色（单选 0/1）：存 `local:<assetFile>`；再点已选 = 取消。 */
  const pickAudioRef = (candidate: { ref: string; label: string; url: string; source: 'canvas' | 'library'; assetFile?: string }): void => {
    const next = candidate.source === 'library'
      ? toLocalRef(candidate.assetFile ?? assetFileFromUrl(candidate.url))
      : toLocalRef(assetFileFromUrl(candidate.url))
    commitAudio({ ...audio, ref: audio.ref === next ? null : next })
  }
  /** 清除参考音色（演示 refX :2177）。 */
  const clearAudioRef = (): void => {
    if (audio.ref === null) return
    commitAudio({ ...audio, ref: null }, t('vinToastRefCleared'))
  }
  /** 本地上传（B1：**真通道**——accept audio/* → uploadStudioMedia 落盘返 assetFile，不建节点）。 */
  const uploadAudioRef = async (file: File): Promise<void> => {
    if (onUploadMedia === undefined) return
    try {
      const uploaded = await onUploadMedia(file)
      if (uploaded === null) return
      commitAudio({ ...audio, ref: toLocalRef(uploaded.assetFile) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('vinUploadRefFailed'))
    }
  }
  /** 参考音色选择器开关（本地上传 / 选择资产 / 画布导入 —— 三来源内联菜单）。 */
  const [audioRefMenu, setAudioRefMenu] = useState<'src' | 'library' | 'canvas' | null>(null)

  /** fn 切换（演示 setFn）：参数整体按新形态重建，不合并旧键；toast 报所切功能。 */
  const switchAudioFn = (next: AudioFn): void => {
    if (next === audio.fn) return
    setOpenPop(null)
    commitAudio({ ...audio, fn: next }, t('vinToastFn', { name: audioFnDisplayName(next, snapshot.active) }))
  }
  /** 清空（演示 btnClear）：music 清描述+歌词；其余清词条+描述+正文。 */
  const clearAudio = (): void => {
    if (audio.fn === 'music') {
      commitAudio({ ...audio, free: '', lyrics: '', lyricsOn: false }, t('vinToastClearedMusic'))
    } else {
      commitAudio({ ...audio, sel: {}, free: '', body: '' }, t('vinToastClearedSpeech'))
    }
  }
  /** 歌词弹层「确定」（演示 lyrOk）：只剥尾空白；有词且开关关着则自动打开开关。 */
  const confirmLyrics = (): void => {
    const lyrics = lyricsDraft.replace(/\s+$/, '')
    setOpenPop(null)
    commitAudio(
      { ...audio, lyrics, lyricsOn: lyrics !== '' ? true : audio.lyricsOn },
      lyrics !== ''
        ? t('vinToastLyricsSaved', { count: stripWs(lyrics).length })
        : t('vinToastLyricsEmpty'),
    )
  }
  /** 歌词开关（演示 lyrSw）：关 = 只写开关（歌词文本保留在卡态）；开 = 顺带弹编辑层。 */
  const toggleLyrics = (): void => {
    const next = !audio.lyricsOn
    if (next) {
      setLyricsDraft(audio.lyrics)
      setOpenPop('lyr')
    } else {
      setOpenPop(null)
    }
    commitAudio({ ...audio, lyricsOn: next })
  }
  // 双分支口径（演示 est/credit 共用同一 n）：music = 描述+歌词仅去空白（标点
  // 保留，它们对节奏有贡献）；voice/design = 正文去空白去标点（探针 139 净字真值）。
  const audioChars = audio.fn === 'music'
    ? stripWs(audio.free).length + stripWs(audio.lyrics).length
    : bodyCharCount(audio.body)
  const audioEst = estSecondsOf(audioChars)
  /**
   * 音频预估参数：`music` 按时长（秒 × 1），`voice` / `design` 走 `txt2speech` 固定价。
   *
   * 时长取 `audioEst`（发送时 music 正是把它当 duration 提交，见 `send` 的
   * `D-MusicDur` 分支），所以这里报的价与真正提交的那一次同参数。
   */
  const audioQuoteParams: CreditQuoteParams | null = audioEst === 0
    // 没写正文 = 不可提交，报价也就没有意义（显示 `—` 而不是报一个 0 或固定价）。
    ? null
    : audio.fn === 'music'
      ? { kind: 'audio', audioFn: 'music', prompt: audio.free, lyrics: audio.lyrics, duration: audioEst }
      : { kind: 'audio', audioFn: audio.fn, prompt: audio.body }
  // 发送前校验（产品收严：探针实证 host 重放缺 txt_prompt 直接 422 —— voice/design
  // 正文必填；music 描述必填与演示 generate 同文案）。
  const audioIssue: string | null = !isAudio ? null
    : audio.fn === 'music'
      ? (audio.free.trim() === '' ? t('vinIssueMusicDesc') : null)
      : (audio.body.trim() === '' ? t('vinIssueSpeechBody') : null)
  // 描述区条目 + 分隔符（演示 renderCaption :1247-1254）：层内「，」、跨层「；」，
  // 自由段前导自带标点则不补；自由段永远垫底。
  const audioCaptionRows: readonly { sep: string | null; item: AudioCapItem }[] = (() => {
    let prevL: AudioLayer | null = null
    return audioItems.map((item, index) => {
      let sep: string | null = null
      if (index > 0 && !(item.t === 'free' && /^[，,；;。、]/.test(item.s ?? ''))) {
        sep = item.t === 'tok' && prevL !== null && item.L !== prevL ? '；' : '，'
      }
      if (item.t === 'tok') prevL = item.L ?? null
      return { sep, item }
    })
  })()
  // 自由段前补「，」的前提是前面真有词条（只写自由段时不补前导逗号）
  const audioFreeSep = audioItems.some(item => item.t === 'tok') && audio.free !== '' && !/^[，,；;。、]/.test(audio.free)
  const audioBodyPlaceholder = audio.fn === 'design' ? t('vinPlaceholderDesign') : t('vinPlaceholderVoice')

  // ==================== image 形态托盘（CV-281 既有路径，零改动） ====================
  const slot = referenceSlotOf(node)
  const names = useMemo(() => referenceNamesOf(node.generationPrompt), [node.generationPrompt])
  const refCap = slot?.max ?? 4
  const refCount = names.length
  const canEdit = onResolveRefs !== undefined
  // 必填单槽「只换不空」（image_fix / character 系）：删成空一定在重试时报参数错。
  const canDelete = !(slot?.required === true && refCount <= 1)
  const atMax = slot !== null && refCount >= slot.max
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** 添加菜单：null = 关着；否则展示对应来源的候选（local 置灰见偏差登记）。 */
  const [refMenu, setRefMenu] = useState<RefSource | null>(null)
  // CV-514：显示按 refSources.sourceRef 反查（节点 id 命中不受 filename 改名影响；
  // lib 来源用 libraryAssets 回填缩略图）——「刚解析完反查不到缩略图」的 localThumbs
  // 兜底随来源记录的落地一并退役。
  const summaries = useMemo(
    () => resolveReferenceSummaries(names, allNodes, typedRefSourcesOf(node.generationPrompt), libraryAssets),
    [names, allNodes, node.generationPrompt, libraryAssets],
  )
  const thumbOf = (name: string): { url: string; label: string } | null => {
    const hit = summaries.find(summary => summary.name === name)
    if (hit === undefined) return null
    if (hit.node !== null && hit.node.url !== undefined) {
      return { url: hit.node.url, label: hit.node.title ?? hit.node.filename ?? name }
    }
    if (hit.lib !== undefined && hit.lib !== null) {
      const media = hit.lib.media.find(entry => entry.kind === 'image')
      if (media !== undefined) return { url: libraryMediaUrl(hit.lib.id, media.file), label: hit.lib.name }
    }
    return null
  }

  /** 候选池（画布图片节点 + 资产库图片媒体）；只收图片——`<img>` 渲染视频必破图
      （ReferenceSlotEditor 同款纪律），视频/音频参考走生成参数的 videoRefs/audioRefs。 */
  const candidates = useMemo(() => {
    const taken = new Set(names)
    const fromCanvas = allNodes
      .filter(candidate => candidate.id !== node.id
        && candidate.url !== undefined
        && candidate.kind === 'image'
        && !(candidate.filename !== undefined && taken.has(candidate.filename)))
      .map(candidate => ({
        ref: candidate.id,
        label: candidate.title ?? candidate.filename ?? t('refUndefinedName'),
        url: candidate.url as string,
        source: 'canvas' as const,
      }))
    const fromLibrary = (libraryAssets ?? []).flatMap(asset => {
      const media = asset.media.find(entry => entry.kind === 'image')
      if (media === undefined) return []
      const handle = `lib:${asset.id}`
      if (taken.has(handle)) return []
      return [{ ref: handle, label: asset.name, url: libraryMediaUrl(asset.id, media.file), source: 'library' as const }]
    })
    return [...fromCanvas, ...fromLibrary]
  }, [allNodes, libraryAssets, node.id, names, t])
  const menuCandidates = refMenu === 'canvas'
    ? candidates.filter(candidate => candidate.source === 'canvas')
    : refMenu === 'library'
      ? candidates.filter(candidate => candidate.source === 'library')
      : []

  /** 唯一的写入口：归一化失败一律**不写**，并把理由说出来（红线③同款）。
      CV-514：refSources 与参考位同一笔写入同步维护——保留仍在新参考位里的
      旧来源 + 本次新解析的来源（同句柄后写覆盖先写），不再两条路各写各的。 */
  const commitRefs = (next: readonly string[], learnedSources?: readonly TypedRefSource[]): boolean => {
    if (slot === null) return false
    let raw = withReferenceNames(node.generationPrompt, slot, next)
    if (raw === null) {
      setError(refCount >= slot.max && next.length > slot.max
        ? t('refErrorMax', { max: slot.max })
        : slot.required && next.length === 0
          ? t('refErrorRequired')
          : t('refErrorUnparseable'))
      return false
    }
    const kept = typedRefSourcesOf(node.generationPrompt).filter(entry => next.includes(entry.handle))
    const withSources = withRefSources(raw, learnedSources !== undefined ? [...kept, ...learnedSources] : kept)
    if (withSources !== null) raw = withSources
    setError(null)
    onUpdateNode(node.id, { generationPrompt: raw })
    return true
  }

  const resolveAndCommit = async (refs: readonly string[]): Promise<void> => {
    if (onResolveRefs === undefined || refs.length === 0) return
    setBusy(true)
    try {
      const items = await onResolveRefs(refs)
      const handles: string[] = []
      const failures: string[] = []
      /** 本轮解析到的来源（item.ref = 节点 id 或 lib:<id>，ResolveRefItem 契约回显）。 */
      const learned: TypedRefSource[] = []
      for (const item of items) {
        if (item.handle !== undefined) {
          handles.push(item.handle)
          learned.push({ handle: item.handle, sourceRef: item.ref })
        } else {
          failures.push(t('refFailureItem', { label: candidates.find(candidate => candidate.ref === item.ref)?.label ?? item.ref, error: item.error?.message ?? t('refResolveFailed') }))
        }
      }
      if (handles.length > 0) commitRefs([...names, ...handles], learned)
      setError(failures.length > 0 ? failures.join(t('refFailureSep')) : null)
      setRefMenu(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('refResolveError'))
    } finally {
      setBusy(false)
    }
  }

  const removeRefAt = (index: number): void => {
    commitRefs(names.filter((_, current) => current !== index))
  }

  // ---- 底栏 chips（Step 4 转真）：参数全部挂 generationPrompt（同一写回通路）----
  const [openPop, setOpenPop] = useState<ChipPop>(null)
  const togglePop = (pop: Exclude<ChipPop, null>): void => {
    setOpenPop(previous => (previous === pop ? null : pop))
  }
  const modelOverride = promptValueOf(node, 'modelOverride')
  const modelLabel = t(MODEL_OPTIONS.find(option => option.value === modelOverride)?.labelKey ?? 'vinModelAuto')
  const aspectRatio = promptValueOf(node, 'aspectRatio') || '16:9'
  /**
   * 生效档位（2026-10-27）：走唯一 resolver —— 节点显式 > 项目预置 > 设置页 > 出厂。
   *
   * 改造前这里是 `promptValueOf(node,'resolution') || '736p'`：节点没点过档位时**假装**
   * 是 720P，而视频的真实缺省是设置页的 480P ⇒ 「chip 说 720P、出片 480P」。
   * 现在读数就是即将生效的值，且能看出它是不是继承来的。
   */
  /** 节点上**硬指定**的档位（空串 = 没点过，走继承）——菜单高亮与「跟随」项都看它。 */
  const resolutionExplicit = promptValueOf(node, 'resolution')
  const resolutionResolved = resolveResolution({
    nodeValue: resolutionExplicit || undefined,
    planValue: props.resolutionInherit?.plan,
    settingValue: props.resolutionInherit?.settings,
  })
  const resolution = resolutionResolved.id
  /** 节点未点时显示「跟随 X」；点了就只显示档位本身（这一格已是硬指定）。 */
  const resolutionFollow = resolutionResolved.source === 'plan'
    ? t('vinFollowPlan')
    : resolutionResolved.source === 'settings' ? t('vinFollowDefault') : null
  const specLabel = `${aspectRatio} · ${resolutionFollow === null ? '' : `${resolutionFollow} `}${resolutionDisplay(resolution).label}`
  /**
   * 视频节点的「升档重出」候选（严格更高档）。
   *
   * 基于**生效档**（resolver 结果）而不是硬指定档：节点没设过、继承项目 480P 时，
   * 用户看到的也是 480P，那「升 720P」就该拿 480P 当起点。
   */
  const upgradeTargets = isVideo ? resolutionUpgradeTargets(resolution, aspectRatio) : []
  const stylePrefix = promptValueOf(node, 'stylePrefix')
  /**
   * CV-288 · D2：选中态读 `styleId`（身份），**不再拿注入文本反查名字**——
   * 前缀文案一改就会让历史节点的标签漂移。
   *
   * N1（拍板）：历史节点**不迁移、不清理**。老数据只有 `stylePrefix` 没有 `styleId`，
   * 这里按文本反查一次兜底（「认得就标出来」）；认不出就显示「风格」——
   * **但注入照旧**（`stylePrefix` 字段原样保留，老节点继续用旧文本出图，不清理）。
   */
  const styleId = promptValueOf(node, 'styleId') || styleIdOfPrefix(stylePrefix) || ''
  const styleLabel = (styleId === '' ? undefined : styleDisplayNameOf(styleId, snapshot.active)) ?? t('detailParamStyle')
  /** 选风格：写 id（身份）+ 文本快照（注入），无风格则两个键都清掉。 */
  const selectStyle = (style: { id: string; prefix: string } | undefined): void => {
    if (style === undefined) {
      // 无风格 = 不注入前缀 ⇒ 删键（沿用 withGenerationParam 的空值纪律：空串会被
      // 「已定义」判据当真值透传给生成链）。
      if (commitRaw('styleId', undefined) && commitRaw('stylePrefix', undefined)) setOpenPop(null)
      return
    }
    if (commitRaw('styleId', style.id) && commitRaw('stylePrefix', style.prefix)) setOpenPop(null)
  }
  const cameraPrefix = promptValueOf(node, 'cameraPrefix')
  /**
   * 摄像机四轴：**受控派生**，不留第二份游标。
   *
   * 改造前是 `useState(cameraCursor)` + `Math.max(0, LIST.indexOf(part))` 反解——
   * 清单外的值（手输的 `T2.0`、换过清单的历史值）会被读成第 1 项，用户按一下步进
   * 就把原值永久覆盖。现在显示的唯一来源就是 `cameraPrefix`：解析不吞值、步进是
   * 明确改写（从第 1 项起）。
   */
  const cameraRig = parseRigPrefix(cameraPrefix)
  const cameraOn = rigParts(cameraRig).length > 0
  /** chip 文案 = 值摘要（不再写「摄像机 · 开」：开关态不是用户要看的信息）。 */
  const cameraLabel = rigSummary(cameraRig, t('rigCamera'))
  /** 四轴写回：唯一写键 `cameraPrefix`，定长四段由 `rigToPrefix` 保证（禁 filter+join）。 */
  const commitCamera = (next: BriefRig): void => {
    commitPrompt('cameraPrefix', rigToPrefix(next))
  }
  // ---- 预估积分参数（三形态共用一套推导，读数由 CreditChip 渲染）----
  //
  // 这里只声明「要生成什么」，模型/input/单价全在 Host（`src/credit-quote.ts`）现推。
  // 图片按**面积**计价 ⇒ 只需要档位 + 画幅 + 有没有参考图（参考会改走 image2image，
  // 同尺寸 ×1.25）；prompt 只影响模型路由（Krea2 / Qwen 同价）。
  const promptText = promptValueOf(node, 'prompt')
  // 工具名只认这三条（角色四视图固定 30，与面积无关）；其余（历史 image_fix 等）按
  // 文生/图生处理 —— 那些链路已下线，报个价总比不报好。
  const imageTool = node.toolName === 'character_generate'
    ? 'character_generate' as const
    : node.toolName === 'image_generate_withtxt'
      ? 'image_generate_withtxt' as const
      : 'image_generate' as const
  const imageQuoteParams: CreditQuoteParams = {
    kind: 'image',
    prompt: promptText,
    resolution,
    aspectRatio,
    imageTool,
    ...(refCount > 0 ? { hasImages: true } : {}),
    ...(modelOverride === 'textRender' || modelOverride === 'krea2' ? { modelOverride } : {}),
  }

  // ---- video 形态底栏（CV-282 Step 2）：时长读数 + 积分读数 ----
  // P1-7（2026-11-27 审查）：缺省时长按车道分（composite 10s / 其余 5s，与
  // `host-tools.ts` 两条车道的 clampDuration fallback 同源），并把 videoTool 带给
  // 报价 —— 此前一律按 5s 报，composite 会「预估 30、实扣 60」。
  const videoTool = node.toolName === 'video_composite' ? 'video_composite' as const : 'video_generate' as const
  const durationRaw = generationParamOf(rawRef.current, 'duration')
  const duration = typeof durationRaw === 'number' ? durationRaw : (videoTool === 'video_composite' ? 10 : 5)
  const generationParamCount = (key: string): number => {
    const value = generationParamOf(rawRef.current, key)
    return Array.isArray(value) ? value.filter(item => typeof item === 'string').length : 0
  }
  const generationParamHas = (key: string): boolean => typeof generationParamOf(rawRef.current, key) === 'string'
  // 视频计价只有**时长**一维（6 积分/秒，实测 480P 与 1080P 同价）⇒ 参数只带时长与模式。
  const videoQuoteParams: CreditQuoteParams = {
    kind: 'video',
    prompt: promptText,
    resolution,
    aspectRatio,
    duration,
    videoTool,
    videoMode: mode === 'fl' ? 'fl' : 'omni',
  }
  /**
   * 明细弹层里的**事实行**（不是金额行）。
   *
   * 后端只给总数，逐项金额必须等价目表（方案 B 层）。这里列「模型 / 时长 / 画幅 /
   * 清晰度 / 参考个数」，让用户能核对「我提交的是什么」，而不是看一串自己乘出来、
   * 与实扣对不上的数。清晰度行**明确标注不影响计价** —— 那正是旧 UI 多收的钱。
   */
  const videoCreditRows: ReadonlyArray<readonly [string, string]> = (() => {
    const rows: Array<readonly [string, string]> = [
      [t('vinRowModel'), 'MiniMax H3'],
      [t('detailParamDuration'), `${duration}s`],
      [t('detailParamAspect'), aspectRatio],
      [t('vinRowResolution'), t('vinNoPriceTag', { label: resolutionDisplay(resolution).label })],
    ]
    if (mode === 'fl') {
      const frames = [generationParamHas('filename') ? t('vinCatFirst') : null, generationParamHas('filenameTail') ? t('vinCatLast') : null]
        .filter((item): item is string => item !== null)
      if (frames.length > 0) rows.push([t('vinRowRefFrames'), frames.join(' + ')])
    } else {
      const images = generationParamCount('filenames')
      const videos = generationParamCount('videoRefs')
      const audios = generationParamCount('audioRefs')
      const refs = [images > 0 ? t('vinRefImageCount', { count: images }) : null, videos > 0 ? t('vinRefVideoCount', { count: videos }) : null, audios > 0 ? t('vinRefAudioCount', { count: audios }) : null]
        .filter((item): item is string => item !== null)
      if (refs.length > 0) rows.push([t('vinRowRefAssets'), refs.join(' · ')])
    }
    // 原生音轨：默认就开（后端默认行为），所以开/关都要显示 —— 只写「开」时
    // 用户看到的是常驻行，会以为这条在报错。
    rows.push([t('vinRowNativeAudio'), audioOn ? t('vinOn') : t('vinOff')])
    return rows
  })()
  /**
   * 摄像机面板（image/video 两形态共用，副文案按形态区分）。
   *
   * 与 brief 侧是**同一个组件**：只差 tone（dark = 旧深色族）与 channel（prefix =
   * 写 `cameraPrefix`）。开关已删 —— 关闭 = 清空，两个控件管一件事只会让人猜。
   */
  const cameraPopNode = (subtitle: string) => (
    <RigPicker
      tone="dark"
      channel="prefix"
      value={cameraRig}
      onChange={commitCamera}
      subtitle={subtitle}
      onReset={() => { commitPrompt('cameraPrefix', rigToPrefix({ ...DEFAULT_RIG })) }}
      onClear={() => { commitPrompt('cameraPrefix', '') }}
      clearLabel={t('vinClearPrefix')}
      onDone={() => { setOpenPop(null) }}
      disabled={!canEdit || busy || node.isLoading === true}
    />
  )

  // ---- 影片设置（CV-282 Step 3）：运镜文本插入 + 节奏前缀注入（即时生效，无确定钮）----
  const [filmTab, setFilmTab] = useState<FilmTab>('moves')
  /** 已插运镜回显（F26 唯一事实源 = 提示词文本，草稿优先——退格删除后回显即消失）。 */
  const promptDraftOrSaved = fieldDrafts['prompt'] ?? promptValueOf(node, 'prompt')
  const selectedMoves = useMemo(() => parseCameraMoves(promptDraftOrSaved), [promptDraftOrSaved])
  /** 点卡片 = 官方英文名追加进提示词草稿（拍板②；可重复、退格可删，发送时统一落字段）。 */
  const insertMove = (move: CameraMove): void => {
    fieldRefs.current.get('prompt')?.appendText(move.en)
  }
  /** 节奏档下标（已存前缀反解；「自动」= 删键即 undefined 恰好匹配。手改过的前缀
      匹配不到档位时读作自动，原值保留到用户下一次选择）。 */
  const pacingRaw = generationParamOf(rawRef.current, 'pacingPrefix')
  const paceIndex = Math.max(0, FILM_PACES.findIndex(pace => pacingPrefixOf(pace) === pacingRaw))
  const changePace = (index: number): void => {
    commitRaw('pacingPrefix', pacingPrefixOf(filmPaceAt(index)))
  }

  // ---- 发送：判据唯一走 isReplayable（红线②）；先落字段再重试（C4 同款）----
  // video 形态发送前追加官方硬规则校验（音频不能唯一 / 合计 12；时长合计由 Host 强校验）。
  // audio 形态双分支校验（body/caption 必填）+ 参数整体重写后同样落这条链。
  /** 英文是否过期（brief 通道专属；无 brief 的节点恒 false，不参与）。 */
  const briefStale = brief !== null && isBriefStale(node.generationPrompt)
  const canSend = onRetry !== undefined && node.isLoading !== true && isReplayable(node)
  const send = (): void => {
    if (!canSend) return
    // REQ-043（CV-521）：母语/选项改过之后**允许发送** —— 英文过期的补齐点在
    // `retryNode` → `refreshBriefPromptIfStale`（Host 重写 → 写回 → 落盘 → 重放）。
    // 这里刻意不再拦：拦截曾是 A1~A3 阶段的临时兜底（那时还没有重写通道），
    // 留着会挡住唯一正确的路径，还让用户以为「改了不能发」。
    if (isVideo) {
      const omniNames = (key: string): readonly string[] => {
        const value = generationParamOf(rawRef.current, key)
        return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
      }
      const images = mode === 'omni' ? omniNames('filenames').length : (typeof generationParamOf(rawRef.current, 'filename') === 'string' ? 1 : 0) + (typeof generationParamOf(rawRef.current, 'filenameTail') === 'string' ? 1 : 0)
      const videos = mode === 'omni' ? omniNames('videoRefs').length : 0
      const audios = mode === 'omni' ? omniNames('audioRefs').length : 0
      if (audios > 0 && images + videos === 0) {
        setError(t('vinAudioOnlyRefError'))
        return
      }
      const total = images + videos + audios
      if (total > VIDEO_CAPS.total) {
        setError(t('vinTotalBreakdownError', { total, images, videos, audios, max: VIDEO_CAPS.total }))
        return
      }
    }
    if (isAudio) {
      // 双分支校验（防御性；按钮禁用已拦）+ 参数整体重写（fn 切换原子性 / instruct_prompt 重算）
      if (audioIssue !== null) {
        setError(audioIssue)
        return
      }
      // 发送语义（§六）：仅 voice 携带 refaudio（design/music 隐藏槽但状态保留，
      // 发送不带）；music 带 duration（D-MusicDur：= estSeconds 估算变承诺，探针 4 证实精确生效）。
      const next: AudioCardState = audio.fn === 'music'
        ? { ...audio, duration: audioEst, ref: null }
        : audio.fn === 'voice'
          ? audio
          : { ...audio, ref: null }
      commitAudio(next)
    }
    commitAll()
    onRetry?.(node.id)
    deleteEditorDraft(node.id)
    onClose()
  }

  /**
   * 升档重出（2026-10-27）：**先写参数、再按新参数重放**。
   *
   * 为什么不是「重放时覆盖 resolution」：`retryStudioNode` 刻意不收 overrides
   * （那会造出第二条改参数的路，且改完不留痕）。先写参数 → 进撤销栈、能落盘，
   * 重放读的就是这份 —— prompt 全程在磁盘快照里，不经 agent 复述，零漂移。
   *
   * 顺序也是硬的：`retryNode` 从 store 快照取节点，写在前它才读得到新档位。
   */
  const upgradeResolution = (target: ResolutionId): void => {
    const next = withGenerationParam(node.generationPrompt, 'resolution', target)
    if (next === null) {
      setError(t('vinUpgradeParseError'))
      return
    }
    onUpdateNode(node.id, { generationPrompt: next })
    onRetry?.(node.id)
    onClose()
  }
  const canUpgrade = onRetry !== undefined && node.isLoading !== true && isReplayable(node)

  // ---- 放置：先量再放（浮层同款 layout effect 手法）----
  useLayoutEffect(() => {
    const el = rootRef.current
    if (el === null) return
    const next = { width: el.offsetWidth, height: el.offsetHeight }
    setSize(previous => (previous.width === next.width && previous.height === next.height ? previous : next))
  })

  const scale = view.scale
  // 比例补偿 k（CV-285）：演示节点恒 620px，其 chrome 字号/尺寸按 620 基准调观感；
  // 自然像素节点下 chrome 与节点比值 = 基准/节点宽，越看越小 —— 乘 k 拉回演示比值。
  const effScale = scale * chromeScaleOf(node.width)
  const anchorX = view.x + (node.x + node.width / 2) * scale
  const nodeBottom = view.y + (node.y + node.height) * scale
  const nodeTop = view.y + node.y * scale
  // E7 同款：节点整个滚出视野 ⇒ 卡退场。
  if (nodeBottom < 0 || nodeTop > viewport.height) return null
  // 间隙 = 演示 CHROME_GAP(12)×视觉比例（面板随视觉比例缩放，间隙同比，
  // 保持「间隙/节点」比值 = 演示 12/620）。
  const top = nodeBottom + CHROME_GAP * effScale
  // 横向夹取：卡心不越出视口两侧（按**视觉**半宽 = 布局半宽×视觉比例；演示不夹，
  // 产品保留 —— 否则节点贴边时 ×/发送钮会甩出视口，偏差登记 §九）。
  const half = size.width / 2
  const clampedLeft = size.width > 0
    ? Math.min(Math.max(anchorX, half * effScale + 8), Math.max(viewport.width - half * effScale - 8, half * effScale + 8))
    : anchorX
  // 纵向不做视口夹取（演示：钉在视口会与图脱开）——只在**详情抽屉打开时**
  // 顶夹避让（视觉高 = 布局高×视觉比例；抽屉是产品独有面，演示没有）。
  const maxTop = viewport.height - bottomInset - size.height * effScale - 8
  const clampedTop = bottomInset > 0 && size.height > 0 && maxTop > 0 ? Math.min(top, maxTop) : top
  // 布局宽按视觉比例反推：视觉宽 = 布局宽×effScale ≤ 可视区宽百分比（演示
  // min(792|760px, 93|92vw) 的同式收敛，只是 vw 要除掉 k——k>1 时不反推会整卡甩出视口）。
  // 字号不缩、只收行宽（与演示窄窗下 min() 收缩同语义）。
  const cardWidthMax = isAudio ? CHROME_CARD_WIDTH_AUDIO : CHROME_CARD_WIDTH
  const cardViewportRatio = isAudio ? 0.93 : 0.92
  const layoutWidth = Math.min(cardWidthMax, (viewport.width * cardViewportRatio) / Math.max(effScale, 1e-6))

  return (
    <div
      ref={rootRef}
      className={'csNodeInputCard' + (entered ? ' csNodeInputCardIn' : '')}
      // 随画布缩放走 CSS 独立 `scale` 属性（演示 --chrome-scale × 比例补偿 k）：
      // 不进 transform 列表，入场动画（transform translateY）与缩放互不覆盖，
      // 缩放变化也不吃 transition。width 内联反推值（见 layoutWidth 注释）。
      style={{ left: clampedLeft, top: clampedTop, width: `${Math.round(layoutWidth)}px`, scale: `${effScale}` }}
      aria-label={t('vinAriaCard', { name: node.title ?? node.kind })}
      // 与浮层同一套手势守卫：卡上的按下/双击/右键不能落进画布空白语义
      // （CV-286 起单击空白在 pointerup 清选、卸载本卡），也不能触发画布平移。
      onPointerDown={event => { event.stopPropagation() }}
      onDoubleClick={event => { event.stopPropagation() }}
      onContextMenu={event => { event.stopPropagation() }}
      onKeyDown={event => {
        // F6 同款：Esc 关卡 —— bare 编辑器**不再吞** Esc（CV-283：编辑态下 Esc
        // 直接冒泡到这里，关卡且保草稿）。弹出层开着时先收弹出层。
        if (event.key === 'Escape') {
          event.stopPropagation()
          if (refMenu !== null) { setRefMenu(null); return }
          if (videoMenuFor !== null) { setVideoMenuFor(null); return }
          if (openPop !== null) { setOpenPop(null); return }
          closeKeepingDraft()
        }
      }}
    >
      <div className="csInputCardAct">
        {/* 演示 p-act：audio 形态多一个清空钮（btnClear 逐字）；放大态已按拍板移除。 */}
        {isAudio && (
          <button
            type="button"
            className="csInputCardIb"
            title={audio.fn === 'music' ? t('vinClearMusic') : t('vinClearSpeech')}
            aria-label={t('vinClear')}
            onClick={clearAudio}
          >{TRASH_ICON}</button>
        )}
        <button type="button" className="csInputCardIb" aria-label={t('setClose')} onClick={closeKeepingDraft}>×</button>
      </div>

      {/* video 形态头部（演示主态）：模式 Tab + 原生音频开关 + 模式说明行。 */}
      {isVideo && (
        <div className="csInputCardHead">
          <div className="csModeTabs">
            <button
              type="button"
              className={mode === 'fl' ? 'csModeTab on' : 'csModeTab'}
              onClick={() => { switchMode('fl') }}
            >{t('vinModeFrames')}</button>
            <button
              type="button"
              className={mode === 'omni' ? 'csModeTab on' : 'csModeTab'}
              onClick={() => { switchMode('omni') }}
            >{t('vinModeOmni')}</button>
          </div>
          <button
            type="button"
            className={audioOn ? 'csAudioChip on' : 'csAudioChip'}
            title={audioOn ? t('vinAudioOnTitle') : t('vinAudioOffTitle')}
            aria-pressed={audioOn}
            onClick={() => { toggleAudio() }}
          >{t('vinAudioOnText')} <span className="csAudioDot" /></button>
          <span className="csTrayHint">
            {mode === 'omni' ? t('vinTrayHintOmni') : t('vinTrayHintFrames')}
          </span>
        </div>
      )}

      {/* 参考托盘：image = CV-281 既有单托盘；video = 分类托盘（fl 双槽 / omni 三分类）；
          audio 不渲染托盘（参考音色 ref-slot 是 Step 3，refaudio 参数已随态透传）。 */}
      {isAudio ? null : isVideo ? (
        <div className="csInputCardRefs csVideoTray">
          {videoCategories.map(cat => {
            const items = categoryNames(cat)
            const catFull = items.length >= cat.cap
            return (
              <div className="csTrayGroup" key={cat.key}>
                <span className="csTrayGroupLabel">{t(cat.labelKey)} <b>{items.length}/{cat.cap}</b></span>
                <div className="csRefStrip">
                  {items.map((name, index) => {
                    const thumb = thumbOf(name)
                    const key = `${cat.key}-${name}-${index}`
                    return (
                      <div className="csRefItem" key={key} title={name}>
                        {cat.kind === 'audio'
                          ? (
                            <button
                              type="button"
                              className="csRefItemFill csAudioTile"
                              aria-label={playingKey === key ? t('vinAriaPausePreview') : t('detailColPreview')}
                              onClick={() => { if (thumb !== null) togglePlay(key, thumb.url) }}
                            >
                              <span className="csAudioIcon">{playingKey === key ? PAUSE_ICON : PLAY_ICON}</span>
                            </button>
                          )
                          : thumb === null
                            ? <span className="csRefItemFill csRefItemBroken">{t('refBrokenTop')}<br />{t('refBrokenBottom')}</span>
                            : cat.kind === 'video'
                              ? <video className="csRefItemFill" src={thumb.url} muted preload="metadata" />
                              : <img className="csRefItemFill" src={thumb.url} alt={thumb.label} />}
                        {cat.kind !== 'audio' && (
                          <button
                            type="button"
                            className="csRefItemPv"
                            aria-label={t('vinAriaZoomPreview', { label: thumb?.label ?? name })}
                            disabled={thumb === null || onOpenPreview === undefined}
                            title={thumb?.label ?? t('detailRefBroken')}
                            onClick={() => {
                              const source = summaries.find(summary => summary.name === name)?.node ?? null
                              if (source !== null && source.url !== undefined) onOpenPreview?.(source)
                            }}
                          >
                            <span className="csRefItemRing">{ZOOM_ICON}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="csRefItemRm"
                          aria-label={t('vinAriaRemoveCategory', { label: t(cat.labelKey), index: index + 1 })}
                          disabled={!canEdit || busy}
                          title={t('vinRemoveOne')}
                          onClick={() => { removeCategoryAt(cat, index) }}
                        >×</button>
                      </div>
                    )
                  })}
                  {!catFull && (
                    <button
                      type="button"
                      className="csRefAdd"
                      disabled={!canEdit || busy}
                      title={!canEdit ? t('refAddTitleNoEdit') : t('vinAddCategoryRef', { label: t(cat.labelKey) })}
                      onClick={() => { setVideoMenuFor(previous => (previous === null ? cat : null)) }}
                    >
                      <span className="csRefAddPlus">+</span>
                      <span className="csRefAddCount">{items.length}/{cat.cap}</span>
                    </button>
                  )}
                  {/* 分类三来源菜单（与本地上传偏差登记同 image 形态）。 */}
                  {videoMenuFor?.key === cat.key && (
                    <div className="csRefMenuPop">
                      {(() => {
                        const pool = videoCandidates[cat.kind]
                        if (refMenu === 'canvas' || refMenu === 'library') {
                          const list = pool.filter(candidate => (refMenu === 'canvas'
                            ? !candidate.ref.startsWith('lib:')
                            : candidate.ref.startsWith('lib:')))
                          return (
                            <>
                              <div className="csRefMenuHead">
                                <span>{refMenu === 'canvas' ? t('vinImportFromCanvas') : t('vinChooseFromLibrary')}</span>
                                <button type="button" className="csInputCardIb" aria-label={t('vinBack')} onClick={() => { setRefMenu(null) }}>‹</button>
                              </div>
                              {list.length === 0
                                ? <div className="csRefMenuHint">{t('vinNoCategoryAssets', { label: t(cat.labelKey) })}</div>
                                : list.map(candidate => (
                                  <button
                                    type="button"
                                    className="csRefMenuItem"
                                    key={candidate.ref}
                                    disabled={busy}
                                    title={candidate.label}
                                    onClick={() => { void resolveIntoCategory(cat, [candidate.ref]) }}
                                  >
                                    <span className="csRefMenuItemLabel">{candidate.label}</span>
                                  </button>
                                ))}
                            </>
                          )
                        }
                        return (
                          <>
                            <button type="button" className="csRefMenuItem" disabled title={t('vinLocalPendingTitle')}>{t('vinLocalPending')}</button>
                            <button
                              type="button"
                              className="csRefMenuItem"
                              disabled={!canEdit || busy || (libraryAssets ?? []).length === 0}
                              onClick={() => { setRefMenu('library') }}
                            >{t('vinChooseAsset')}</button>
                            <button
                              type="button"
                              className="csRefMenuItem"
                              disabled={!canEdit || busy}
                              onClick={() => { setRefMenu('canvas') }}
                            >{t('vinCanvasImport')}</button>
                            <div className="csRefMenuHint">{t('vinLimitTotal', { cap: cat.cap, total: VIDEO_CAPS.total })}</div>
                          </>
                        )
                      })()}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="csInputCardRefs">
          <div className="csRefStrip">
            {names.map((name, index) => {
              const thumb = thumbOf(name)
              return (
                <div className="csRefItem" key={`${name}-${index}`} title={name}>
                  {thumb === null
                    ? <span className="csRefItemFill csRefItemBroken">{t('refBrokenTop')}<br />{t('refBrokenBottom')}</span>
                    : <img className="csRefItemFill" src={thumb.url} alt={thumb.label} />}
                  <span className="csRefItemIx">{t('vinRefImageIndex', { index: index + 1 })}</span>
                  <button
                    type="button"
                    className="csRefItemPv"
                    aria-label={t('vinAriaZoomPreview', { label: thumb?.label ?? name })}
                    disabled={thumb === null || onOpenPreview === undefined}
                    title={thumb?.label ?? t('detailRefBroken')}
                    onClick={() => {
                      const source = summaries.find(summary => summary.name === name)?.node ?? null
                      if (source !== null && source.url !== undefined) onOpenPreview?.(source)
                    }}
                  >
                    <span className="csRefItemRing">{ZOOM_ICON}</span>
                  </button>
                  <button
                    type="button"
                    className="csRefItemRm"
                    aria-label={t('vinAriaRemoveRefIndex', { index: index + 1 })}
                    disabled={!canEdit || !canDelete || busy}
                    title={!canDelete ? t('refDeleteRequiredTitle') : t('vinRemoveThis')}
                    onClick={() => { removeRefAt(index) }}
                  >×</button>
                </div>
              )
            })}
          </div>
          <button
            type="button"
            className={atMax ? 'csRefAdd full' : 'csRefAdd'}
            disabled={!canEdit || busy}
            title={!canEdit
              ? t('refAddTitleNoEdit')
              : atMax ? t('vinAtMaxBlocked', { count: refCap }) : t('refAddTitle')}
            onClick={() => { setRefMenu(previous => (previous === null ? 'canvas' : null)) }}
          >
            <span className="csRefAddPlus">+</span>
            <span className="csRefAddCount">{refCount}/{refCap}</span>
          </button>
          {refMenu !== null && (
            <div className="csRefMenuPop">
              {refMenu === 'canvas' || refMenu === 'library' ? (
                <>
                  <div className="csRefMenuHead">
                    <span>{refMenu === 'canvas' ? t('vinImportFromCanvas') : t('vinChooseFromLibrary')}</span>
                    <button type="button" className="csInputCardIb" aria-label={t('vinBack')} onClick={() => { setRefMenu(null) }}>‹</button>
                  </div>
                  {menuCandidates.length === 0
                    ? <div className="csRefMenuHint">{t('vinNoCandidates')}</div>
                    : menuCandidates.map(candidate => (
                      <button
                        type="button"
                        className="csRefMenuItem"
                        key={candidate.ref}
                        disabled={busy || atMax}
                        title={atMax ? t('refAtMaxTitle', { count: refCap }) : candidate.label}
                        onClick={() => { void resolveAndCommit([candidate.ref]) }}
                      >
                        <img className="csRefMenuItemThumb" src={candidate.url} alt="" />
                        <span className="csRefMenuItemLabel">{candidate.label}</span>
                      </button>
                    ))}
                </>
              ) : (
                <>
                  <button type="button" className="csRefMenuItem" disabled title={t('vinLocalPendingTitle')}>{t('vinLocalPending')}</button>
                  <button
                    type="button"
                    className="csRefMenuItem"
                    disabled={!canEdit || busy || (libraryAssets ?? []).length === 0}
                    onClick={() => { setRefMenu('library') }}
                  >{t('vinChooseAsset')}</button>
                  <button
                    type="button"
                    className="csRefMenuItem"
                    disabled={!canEdit || busy}
                    onClick={() => { setRefMenu('canvas') }}
                  >{t('vinCanvasImport')}</button>
                  <div className="csRefMenuHint">{t('vinLimitRefBlocked', { cap: refCap })}</div>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {busy && <div className="csRefMenuHint">{t('refResolving')}</div>}
      {error !== null && <div className="csRefMenuError">{error}</div>}

      {/* video 形态：摄像机标记 chip（演示 cam-chip——开启后挂在输入框上方，悬停出 × 移除）。 */}
      {isVideo && cameraOn && (
        <div className="csCamMarkerRow">
          <span className="csCamMarker">
            <span className="csCamMarkerLbl">{t('vinCamera')}</span>
            <span className="csCamMarkerSliders">⚙</span>
            <button
              type="button"
              className="csCamMarkerX"
              aria-label={t('vinRemoveCamera')}
              title={t('vinRemoveCamera')}
              onClick={() => { commitPrompt('cameraPrefix', '') }}
            >×</button>
          </span>
        </div>
      )}
      {/* audio 形态主体（REQ-032 Step 1，演示 .p-body 1:1）：描述区（词条 chips +
          自由段 textarea，括号括起）→ 正文 / 音乐描述。层 pill 面板 Step 2 接线。 */}
      {isAudio && (
        <div className="csAudioBody">
          {audio.fn !== 'music' ? (
            <div className="csAudioCapWrap">
              {/* 参考音色槽（演示 .ref-slot :932，住在描述框里）：+ ↔ 已选（波形 art +
                  title）；× 清除 toast；三来源内联菜单（本地上传 / 选择资产 / 画布导入）。 */}
              {refSlotVisible && (
                <span className="csAudioRefSlotWrap">
                  <button
                    type="button"
                    className={audio.ref !== null ? 'csAudioRefSlot has' : 'csAudioRefSlot'}
                    title={audio.ref !== null ? t('vinRefAudioTitle', { label: audioRefLabel ?? '' }) : t('vinRefAudioAdd')}
                    aria-expanded={audioRefMenu !== null}
                    onClick={() => { setAudioRefMenu(previous => (previous === null ? 'src' : null)) }}
                  >
                    {audio.ref === null
                      ? <span className="csAudioRefPlus">+</span>
                      : <span className="csAudioRefWave"><i /><i /><i /><i /><i /><i /><i /><i /></span>}
                    <span className="csAudioRefLb">{t('vinRefAudioLabel')}</span>
                    {audio.ref !== null && (
                      <i
                        className="csAudioRefX"
                        role="button"
                        tabIndex={0}
                        title={t('vinRefAudioClear')}
                        aria-label={t('vinRefAudioClear')}
                        onClick={event => { event.stopPropagation(); clearAudioRef() }}
                        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.stopPropagation(); clearAudioRef() } }}
                      >×</i>
                    )}
                  </button>
                  {audioRefMenu !== null && (
                    <span className="csAudioRefPop">
                      <span className="csAudioRefPopHead">{t('vinRefAudioHead')}</span>
                      {audioRefMenu === 'src' ? (
                        <>
                          <button
                            type="button"
                            className="csAudioRefPopItem"
                            disabled={onUploadMedia === undefined}
                            title={onUploadMedia === undefined ? t('vinLocalPending') : t('vinAudioHint')}
                            onClick={() => {
                              setAudioRefMenu(null)
                              const input = document.createElement('input')
                              input.type = 'file'
                              input.accept = 'audio/*'
                              input.onchange = () => { const file = input.files?.[0]; if (file !== undefined) void uploadAudioRef(file) }
                              input.click()
                            }}
                          >{t('vinLocalPending')}</button>
                          <button
                            type="button"
                            className="csAudioRefPopItem"
                            disabled={(libraryAssets ?? []).length === 0}
                            onClick={() => { setAudioRefMenu('library') }}
                          >{t('vinChooseAsset')}</button>
                          <button
                            type="button"
                            className="csAudioRefPopItem"
                            onClick={() => { setAudioRefMenu('canvas') }}
                          >{t('vinCanvasImport')}</button>
                          <span className="csAudioRefPopHint">{t('vinAudioHint')}</span>
                        </>
                      ) : (
                        <>
                          <span className="csAudioRefPopHead">
                            {audioRefMenu === 'canvas' ? t('vinImportFromCanvas') : t('vinChooseFromLibrary')}
                            <button type="button" className="csInputCardIb" aria-label={t('vinBack')} onClick={() => { setAudioRefMenu('src') }}>‹</button>
                          </span>
                          {(() => {
                            const pool = audioRefCandidates.filter(candidate => candidate.source === audioRefMenu)
                            return pool.length === 0
                              ? <span className="csAudioRefPopEmpty">{t('vinRefAudioEmpty')}</span>
                              : pool.map(candidate => (
                                <button
                                  type="button"
                                  key={candidate.ref}
                                  className={audio.ref === toLocalRef(candidate.source === 'library' ? (candidate.assetFile ?? '') : assetFileFromUrl(candidate.url)) ? 'csAudioRefPopItem on' : 'csAudioRefPopItem'}
                                  onClick={() => { pickAudioRef(candidate); setAudioRefMenu(null) }}
                                >
                                  <span className="csAudioRefWave sm"><i /><i /><i /><i /><i /><i /><i /><i /></span>
                                  <span className="csAudioRefPopLabel">{candidate.label}</span>
                                </button>
                              ))
                          })()}
                        </>
                      )}
                    </span>
                  )}
                </span>
              )}
              {audioCaptionRows.map(({ sep, item }, index) => (
                item.t === 'tok' ? (
                  <span key={`${item.dim ?? 'x'}-${item.w ?? 'x'}-${String(index)}`}>
                    {sep !== null && <span className="csAudioSep">{sep}</span>}
                    <span className="csAudioTok">
                      {item.w}
                      <button
                        type="button"
                        className="csAudioTokX"
                        aria-label={t('vinAriaRemoveToken', { word: item.w ?? '' })}
                        onClick={() => { removeAudioTok(item.dim ?? '', item.w ?? '') }}
                      >×</button>
                    </span>
                  </span>
                ) : null
              ))}
              {audioFreeSep && <span className="csAudioSep">，</span>}
              <textarea
                className="csAudioCapFree"
                value={audio.free}
                placeholder={audioItems.length === 0 ? t('vinPlaceholderCap') : ''}
                onChange={event => { setAudio(previous => ({ ...previous, free: event.target.value })) }}
                onBlur={() => { commitAudio(audio) }}
              />
            </div>
          ) : (
            <div className="csAudioMusicWrap">
              <textarea
                className="csAudioMusicDesc"
                value={audio.free}
                placeholder={t('vinPlaceholderMusic')}
                onChange={event => { setAudio(previous => ({ ...previous, free: event.target.value })) }}
                onBlur={() => { commitAudio(audio) }}
              />
            </div>
          )}
          {audio.fn !== 'music' && (
            <div className="csAudioBodyWrap">
              <textarea
                className="csAudioBodyText"
                value={audio.body}
                placeholder={audioBodyPlaceholder}
                onChange={event => { setAudio(previous => ({ ...previous, body: event.target.value })) }}
                onBlur={() => { commitAudio(audio) }}
              />
            </div>
          )}
        </div>
      )}
      {/* REQ-043（CV-520）：走母语意图通道的视频节点 —— 三层结构替换现状提示词区。
          brief 存在才进这条分支；手搓 / 老节点继续走下面的现状 UI（零改动）。 */}
      {brief !== null && (
        <BriefEditor
          brief={brief}
          hasLineage={brief.sourceShotId !== undefined}
          segments={briefSegments}
          stale={briefStale}
          sourceStale={brief.sourceShotId !== undefined && isSourceStale(
            brief,
            allNodes.find(entry => entry.id === brief.sourceShotId)?.text,
          )}
          rewriting={node.isLoading === true}
          disabled={node.isLoading === true}
          onBriefChange={commitBrief}
          onLookChange={commitLook}
          onReloadFromShot={() => { loadBriefFromShot() }}
        />
      )}

      {/* 视频节点有分镜血缘但**还没有** brief（老节点 / agent 早期产出）：给一个显式
          载入入口，而不是打开面板就偷偷写盘。写了 brief 才进母语编辑面 —— 拍板
          「无母语原文就别给空槽」的读法是「不凭空造」，不是「永远锁死」。 */}
      {isVideo && brief === null && shotCard !== null && (
        <div className="csBriefSeed">
          <span className="csBriefSeedText">{t('vinBriefSeedText')}</span>
          <button type="button" className="csBriefSeedBtn" onClick={() => { loadBriefFromShot() }}>
            {t('vinBriefSeedButton')}
          </button>
        </div>
      )}

      {brief === null && !isAudio && (
      <div className="csInputCardPromptWrap">
        {promptFields.map(field => (
          <PromptEditor
            key={field.key}
            ref={handle => {
              if (handle === null) fieldRefs.current.delete(field.key)
              else fieldRefs.current.set(field.key, handle)
            }}
            nodeId={node.id}
            label={field.label}
            value={promptValueOf(node, field.key)}
            onCommit={next => { commitPrompt(field.key, next) }}
            autoEdit
            bare
            onEnterSend={send}
            {...(seed.current !== undefined && seed.current.prompt[field.key] !== undefined
              ? { seedDraft: seed.current.prompt[field.key] }
              : {})}
            {...(node.isLoading === true ? { disabled: true } : {})}
            onDraftChange={next => { reportField(field.key, next) }}
          />
        ))}
      </div>
      )}

      {/* CV-515（REQ-042 阶段 2 / P1 痛点）：中文场景描述槽（视频节点专属）。
          REQ-043：母语通道接管后本槽退场（`brief.scene` 就是母语画面，二者语义重叠）。
          只对**无 brief** 的视频节点保留（读兼容老节点，写路径不再新增）。 */}
      {isVideo && brief === null && (
        <SceneZhSlot nodeId={node.id} raw={node.generationPrompt} onUpdateNode={onUpdateNode} />
      )}

      {/* 风格提示条（CV-288 验收反馈批）：冲突提示 + 最终提示词预览。
          挂在提示词编辑区正下方、两形态共用这一处（image/video 走同一分支）；
          三前缀全空时组件自行返回 null，不占地方。纯只读展示，不改生成语义。
          CV-513 U1：必须传 pacingPrefix —— 视频车道生成时三个前缀都注入，
          预览漏传任何一个，预览就与真实发送不一致。
          REQ-043（CV-519）：brief 通道下前缀**已退场**，提示条同退（它展示的正是
          前缀拼装结果，留着就是展示一个不再发生的行为）。 */}
      {brief === null && !isAudio && (
      <StyleHintBar
        stylePrefix={stylePrefix}
        cameraPrefix={cameraPrefix}
        {...(typeof pacingRaw === 'string' ? { pacingPrefix: pacingRaw } : {})}
        prompt={promptDraftOrSaved}
        {...(() => {
          const rawSpec = generationParamOf(rawRef.current, 'promptSpec')
          return rawSpec !== null && typeof rawSpec === 'object' && !Array.isArray(rawSpec)
            ? { promptSpec: rawSpec as VideoPromptSpec }
            : {}
        })()}
      />
      )}

      {/* 底栏 chips 双分支：image = CV-281 Step 4 口径（零改动）；video = 本需求 Step 2
          （模型三选置灰 / 画幅·时长·清晰度三段 / 运镜占位 / 积分明细 costRows）。 */}
      {form === 'image' ? (
      <div className="csInputCardFoot">
        <div className="csInputCardFootLeft">
          <span className="csInputSel">
            <button
              type="button"
              className={openPop === 'model' ? 'csInputPill csInputPillOn' : 'csInputPill'}
              title={t('vinModelTitleImage')}
              onClick={() => { togglePop('model') }}
            >
              {modelLabel} <span className="csInputPillCaret">▾</span>
            </button>
            {openPop === 'model' && (
              <span className="csChipPop">
                {MODEL_OPTIONS.map(option => (
                  <button
                    type="button"
                    className={modelOverride === option.value ? 'csChipMenuItem csChipMenuItemOn' : 'csChipMenuItem'}
                    key={option.value || 'auto'}
                    onClick={() => { commitPrompt('modelOverride', option.value); setOpenPop(null) }}
                  >
                    <span className="csChipMenuItemLabel">{t(option.labelKey)}</span>
                    <span className="csChipMenuItemHint">{t(option.hintKey)}</span>
                  </button>
                ))}
              </span>
            )}
          </span>
          <span className="csInputSel">
            <button
              type="button"
              className={openPop === 'spec' ? 'csInputPill csInputPillOn' : 'csInputPill'}
              title={t('vinSpecTitleImage')}
              onClick={() => { togglePop('spec') }}
            >
              {specLabel} <span className="csInputPillCaret">▾</span>
            </button>
            {openPop === 'spec' && (
              <span className="csChipPop">
                <span className="csChipPopSection">{t('vinSectionAspect')}</span>
                {ASPECT_OPTIONS.map(option => (
                  <button
                    type="button"
                    className={aspectRatio === option.value ? 'csChipMenuItem csChipMenuItemOn' : 'csChipMenuItem'}
                    key={option.value}
                    onClick={() => { commitPrompt('aspectRatio', option.value) }}
                  >
                    <span className="csChipMenuItemLabel">{t(option.labelKey)}</span>
                  </button>
                ))}
                <span className="csChipPopSection">{t('vinSectionResolution')}</span>
                {IMAGE_RESOLUTION_DISPLAY.map(display => (
                  <button
                    type="button"
                    className={resolutionExplicit === display.value ? 'csChipMenuItem csChipMenuItemOn' : 'csChipMenuItem'}
                    key={display.value}
                    onClick={() => { commitPrompt('resolution', display.value) }}
                  >
                    <span className="csChipMenuItemLabel">{display.label}</span>
                    <span className="csChipMenuItemHint">{display.meta}</span>
                  </button>
                ))}
                {/* 存量节点身上可能躺着已停用的档（480P 图片）。按铁律不动存量数据，
                    但菜单里既然选不到它，就必须明说一句 —— 否则用户看着 chip 上的
                    480P、在菜单里找不到对应项，只会以为界面坏了。 */}
                {resolutionExplicit !== '' && !IMAGE_RESOLUTION_DISPLAY.some(display => display.value === resolutionExplicit) && (
                  <div className="csChipMenuItemHint" style={{ padding: '4px 10px 6px' }}>
                    {t('vinDeprecatedRes', { resolution: resolutionExplicit })}
                  </div>
                )}
                {/* 继承项：只有节点被硬指定过才出现 —— 点了就是把键删掉、回到项目/设置。
                    改造前只能改不能清，用户想「恢复项目默认」没有任何入口。 */}
                {resolutionExplicit !== '' && (
                  <button
                    type="button"
                    className="csChipMenuItem"
                    onClick={() => { commitRaw('resolution', undefined) }}
                  >
                    <span className="csChipMenuItemLabel">{t('vinFollowProjectDefault')}</span>
                    <span className="csChipMenuItemHint">{t('vinCurrentIs', { label: resolutionDisplay(resolution).label })}</span>
                  </button>
                )}
              </span>
            )}
          </span>
          <span className="csInputSel">
            <button
              type="button"
              className={openPop === 'style' ? 'csInputPill csInputPillOn' : 'csInputPill'}
              title={t('vinStyleTitleImage')}
              onClick={() => { togglePop('style') }}
            >
              {styleLabel} <span className="csInputPillCaret">▾</span>
            </button>
            {openPop === 'style' && (
              <StylePicker selectedId={styleId} onSelect={selectStyle} />
            )}
          </span>
          <span className="csInputSel">
            <button
              type="button"
              className={openPop === 'camera' ? 'csInputPill csInputPillOn' : cameraOn ? 'csInputPill csInputPillAccent' : 'csInputPill'}
              title={t('vinCameraTitle')}
              aria-haspopup="dialog"
              aria-expanded={openPop === 'camera'}
              disabled={!canEdit || busy || node.isLoading === true}
              onClick={() => { togglePop('camera') }}
            >
              {cameraLabel} <span className="csInputPillCaret">▾</span>
            </button>
            {openPop === 'camera' && cameraPopNode(t('vinCameraSubImage'))}
          </span>
        </div>
        <div className="csInputCardFootRight">
          <span className="csInputPill csInputPillIcon" title={t('vinEnhanceTitle')}>✦</span>
          {/* 预估：服务端报价（图片按像素面积计价；值精确，展示与视频同尺取整）。 */}
          <CreditChip params={imageQuoteParams} hint={t('vinQuoteImageHint')} />
          <button
            type="button"
            className="csInputSend"
            disabled={!canSend}
            title={!canSend
              ? onRetry === undefined
                ? t('vinSendNoRetry')
                : node.isLoading === true ? t('vinSendBusy') : t('vinSendNotReplayable')
              : t('vinSendTitle')}
            aria-label={t('vinSend')}
            onClick={send}
          >↑</button>
        </div>
      </div>
      ) : form === 'audio' ? (
        <div className="csInputCardFoot csAudioFoot">
          <div className="csAudioFootLeft">
            {/* 节点功能菜单（演示 .fmenus：向上展开，三项 + 对勾高亮，切换即重写工具名）。 */}
            <div className={openPop === 'fn' ? 'csAudioFnMenus open' : 'csAudioFnMenus'}>
              <button
                type="button"
                className="csAudioFnBtn"
                aria-haspopup="true"
                aria-expanded={openPop === 'fn'}
                title={t('vinFnTitle')}
                onClick={() => { togglePop('fn') }}
              >
                <span className="csAudioFnIcon">{CUBE_ICON}</span>
                <span>{audioFnDisplayName(audio.fn, snapshot.active)}</span>
                <svg className="csAudioFnCaret" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 9l7 7 7-7" /></svg>
              </button>
              {openPop === 'fn' && (
                <div className="csAudioFnPop" role="group" aria-label={t('vinFnAria')}>
                  {AUDIO_FNS.map(item => (
                    <button
                      key={item.k}
                      type="button"
                      className={item.k === audio.fn ? 'csAudioFnItem on' : 'csAudioFnItem'}
                      role="menuitemradio"
                      aria-checked={item.k === audio.fn}
                      onClick={() => { switchAudioFn(item.k) }}
                    >{audioFnDisplayName(item.k, snapshot.active)}</button>
                  ))}
                </div>
              )}
            </div>
            {/* 人声歌词（仅音乐生成）：chip 开弹层 + 侧拨开关（演示 .lyr-sel）。 */}
            {audio.fn === 'music' && (
              <span className="csAudioLyricSel">
                <button
                  type="button"
                  className={audio.lyricsOn ? 'csInputPill csInputPillAccent' : 'csInputPill'}
                  onClick={() => {
                    if (openPop === 'lyr') { setOpenPop(null); return }
                    setLyricsDraft(audio.lyrics)
                    setOpenPop('lyr')
                  }}
                >
                  {t('vinLyrics')} <span className="csInputPillCaret">▾</span>
                </button>
                <button
                  type="button"
                  className={audio.lyricsOn ? 'csAudioLyricSwitch on' : 'csAudioLyricSwitch'}
                  role="switch"
                  aria-checked={audio.lyricsOn}
                  title={t('vinLyricsToggleTitle')}
                  onClick={toggleLyrics}
                ><i /></button>
                {openPop === 'lyr' && (
                  <span className="csAudioLyrPop">
                    <span className="csAudioLyrHead">{t('vinLyrics')}</span>
                    <textarea
                      className="csAudioLyrText"
                      value={lyricsDraft}
                      placeholder={t('vinLyricsPlaceholder')}
                      onChange={event => { setLyricsDraft(event.target.value) }}
                    />
                    <span className="csAudioLyrFoot">
                      <span className="csAudioLyrHint">{lyricsDraft !== '' ? t('vinLyricsHintFilled', { count: stripWs(lyricsDraft).length }) : t('vinLyricsHintEmpty')}</span>
                      <button type="button" className="csAudioLyrOk" onClick={confirmLyrics}>{t('vinOk')}</button>
                    </span>
                  </span>
                )}
              </span>
            )}
            {/* 四层层 pill（演示 :991-1020）：点击开/关本层设置面板；本层已选词条则
                加 .has 高亮（accent 描边）。同一时刻只开一层 —— openPop 是单值。 */}
            {audio.fn !== 'music' && (
              <div className="csAudioLayerRow">
                {LAYER_ORDER.map(layer => {
                  const open = openPop === `layer:${layer}`
                  const has = layerDims(layer).some(d => (audio.sel[d.k] ?? []).length > 0)
                  return (
                    <span key={layer} className="csInputSel">
                      <button
                        type="button"
                        className={
                          'csInputPill csAudioLayerPill'
                          + (open ? ' csInputPillOn' : '')
                          + (has ? ' csAudioLayerPillHas' : '')
                        }
                        aria-expanded={open}
                        title={t('vinLayerLibTitle', { name: audioLayerDisplayName(layer as AudioLayer, snapshot.active) })}
                        onClick={() => { setOpenPop(open ? null : `layer:${layer}`) }}
                      >
                        {audioLayerDisplayName(layer as AudioLayer, snapshot.active)} <span className="csInputPillCaret">▾</span>
                      </button>
                      {open && (
                        <VoiceLayerPop
                          layer={layer}
                          sel={audio.sel}
                          onChoose={chooseAudioWord}
                          onSlide={setAudioSlide}
                          onClear={() => { clearAudioLayer(layer) }}
                          onClose={() => { setOpenPop(null) }}
                        />
                      )}
                    </span>
                  )
                })}
              </div>
            )}
          </div>
          <div className="csInputCardFootRight">
            {/* 预估：服务端报价（TTS / 音色设计固定价，音乐按时长）。0 字不报（`—`）。 */}
            <CreditChip
              params={audioQuoteParams}
              hint={audioEst === 0
                ? t('vinQuoteEmpty')
                : t('vinQuoteAudio', { seconds: audioEst })}
            />
            <button
              type="button"
              className="csInputSend"
              disabled={!canSend || audioIssue !== null}
              title={!canSend
                ? onRetry === undefined
                  ? t('vinSendNoRetry')
                  : node.isLoading === true ? t('vinSendBusy') : t('vinSendNotReplayable')
                : audioIssue ?? t('vinSendTitleAudio')}
              aria-label={t('vinSend')}
              onClick={send}
            >↑</button>
          </div>
        </div>
      ) : (
        <div className="csInputCardFoot">
          <div className="csInputCardFootLeft">
            <span className="csInputSel">
              <button
                type="button"
                className={openPop === 'model' ? 'csInputPill csInputPillOn' : 'csInputPill'}
                title={t('vinVideoModelTitle')}
                onClick={() => { togglePop('model') }}
              >
                MiniMax H3 <span className="csInputPillCaret">▾</span>
              </button>
              {openPop === 'model' && (
                <span className="csChipPop csModelPop">
                  <span className="csChipPopSection">{t('vinSectionVideoModel')}</span>
                  {VIDEO_MODELS.map(m => (
                    m.enabled ? (
                      <button type="button" className="csChipMenuItem csChipMenuItemOn" key={m.id} title={t('vinVideoModelBenchmark', { cost: m.cost, maxDur: m.maxDur })}>
                        <span className="csModelCheck">✓</span>
                        <span className="csModelRow">
                          <span className="csChipMenuItemLabel">{m.name}</span>
                          <span className="csModelCap">{t(m.capKey)}</span>
                        </span>
                        <span className="csChipMenuItemHint">{m.cost}</span>
                      </button>
                    ) : (
                      <button type="button" className="csChipMenuItem csChipMenuItemOff" key={m.id} disabled title={t('vinVideoModelUnavailableTitle')}>
                        <span className="csModelCheck" />
                        <span className="csModelRow">
                          <span className="csChipMenuItemLabel">{m.name}</span>
                          <span className="csModelCap">{t(m.capKey)}</span>
                        </span>
                        <span className="csChipMenuItemHint">{t('vinComingSoon')}</span>
                      </button>
                    )
                  ))}
                </span>
              )}
            </span>
            <span className="csInputSel">
              <button
                type="button"
                className={openPop === 'spec' ? 'csInputPill csInputPillOn' : 'csInputPill'}
                title={t('vinSpecTitleVideo')}
                onClick={() => { togglePop('spec') }}
              >
                {aspectRatio} · {duration}s · {resolutionFollow === null ? '' : `${resolutionFollow} `}{resolutionDisplay(resolution).label} <span className="csInputPillCaret">▾</span>
              </button>
              {openPop === 'spec' && (
                <span className="csChipPop">
                  <span className="csChipPopSection">{t('vinSectionAspect')}</span>
                  {VIDEO_RATIOS.map(option => (
                    <button
                      type="button"
                      className={aspectRatio === option.value ? 'csChipMenuItem csChipMenuItemOn' : 'csChipMenuItem'}
                      key={option.value}
                      onClick={() => { commitRaw('aspectRatio', option.value) }}
                    >
                      <span className="csChipMenuItemLabel">{t(option.labelKey)}</span>
                    </button>
                  ))}
                  <span className="csChipPopSection">{t('vinSectionDuration')}</span>
                  {VIDEO_DURATIONS.map(d => (
                    <button
                      type="button"
                      className={duration === d ? 'csChipMenuItem csChipMenuItemOn' : 'csChipMenuItem'}
                      key={d}
                      onClick={() => { commitRaw('duration', d) }}
                    >
                      <span className="csChipMenuItemLabel">{d}s</span>
                    </button>
                  ))}
                  <span className="csChipPopSection">{t('vinSectionResolution')}</span>
                  {RESOLUTION_DISPLAY.map(display => (
                    <button
                      type="button"
                      className={resolutionExplicit === display.value ? 'csChipMenuItem csChipMenuItemOn' : 'csChipMenuItem'}
                      key={display.value}
                      onClick={() => { commitRaw('resolution', display.value) }}
                    >
                      <span className="csChipMenuItemLabel">{display.label}</span>
                      <span className="csChipMenuItemHint">{display.meta}</span>
                    </button>
                  ))}
                  {resolutionExplicit !== '' && (
                    <button
                      type="button"
                      className="csChipMenuItem"
                      onClick={() => { commitRaw('resolution', undefined) }}
                    >
                      <span className="csChipMenuItemLabel">{t('vinFollowProjectDefault')}</span>
                      <span className="csChipMenuItemHint">{t('vinCurrentIs', { label: resolutionDisplay(resolution).label })}</span>
                    </button>
                  )}
                  {/* 升档重出（2026-10-27 拍板）：480P 试片看内容 → 确认后同一份参数再出高清。
                      只列严格更高的档，且必须真的能重放（isReplayable）——有按钮、打不通
                      是这类入口最容易犯的错。像素按当前画幅算，竖屏显示 768×1376。 */}
                  {canUpgrade && upgradeTargets.length > 0 && (
                    <>
                      <span className="csChipPopSection">{t('vinSectionUpgrade')}</span>
                      {upgradeTargets.map(target => (
                        <button
                          type="button"
                          className="csChipMenuItem"
                          key={target.value}
                          onClick={() => { upgradeResolution(target.value) }}
                        >
                          <span className="csChipMenuItemLabel">
                            {t('vinUpgradeAction', { label: target.label, width: target.frame.width, height: target.frame.height })}
                          </span>
                        </button>
                      ))}
                    </>
                  )}
                </span>
              )}
            </span>
            {/* REQ-043（CV-519）：走母语意图通道时，风格 / 摄像机 / 运镜三个前缀 chip
                整体退场 —— 它们已搬到上方「选项行」（存 id、进重写指令），底栏再留一份
                就是同一件事两处描述。发送侧同时不再拼前缀（`composeImagePrompt` 短路）。 */}
            {brief === null && (
            <>
            <span className="csInputSel">
              <button
                type="button"
                className={openPop === 'style' ? 'csInputPill csInputPillOn' : 'csInputPill'}
                title={t('vinStyleTitleVideo')}
                onClick={() => { togglePop('style') }}
              >
                {styleLabel} <span className="csInputPillCaret">▾</span>
              </button>
              {openPop === 'style' && (
                <StylePicker selectedId={styleId} onSelect={selectStyle} />
              )}
            </span>
            <span className="csInputSel">
              <button
                type="button"
                className={openPop === 'camera' ? 'csInputPill csInputPillOn' : cameraOn ? 'csInputPill csInputPillAccent' : 'csInputPill'}
                title={t('vinCameraTitle')}
                aria-haspopup="dialog"
                aria-expanded={openPop === 'camera'}
                disabled={!canEdit || busy || node.isLoading === true}
                onClick={() => { togglePop('camera') }}
              >
                {cameraLabel} <span className="csInputPillCaret">▾</span>
              </button>
              {openPop === 'camera' && cameraPopNode(t('vinCameraSubVideo'))}
            </span>
            <span className="csInputSel">
              <button
                type="button"
                className={openPop === 'film' ? 'csInputPill csInputPillOn' : 'csInputPill'}
                title={t('vinFilmTitle')}
                onClick={() => { togglePop('film') }}
              >
                {t('vinFilmChip')} <span className="csInputPillCaret">▾</span>
              </button>
              {openPop === 'film' && (
                <span className="csChipPop csFilmPop">
                  <FilmSetupPanel
                    tab={filmTab}
                    onTabChange={setFilmTab}
                    selectedMoves={selectedMoves.map(move => move.en)}
                    onInsertMove={insertMove}
                    paceIndex={paceIndex}
                    onPaceChange={changePace}
                  />
                </span>
              )}
            </span>
            </>
            )}
          </div>
          <div className="csInputCardFootRight">
            <span className="csInputPill csInputPillIcon" title={t('vinEnhanceTitle')}>✦</span>
            {/* 预估：服务端报价（视频 = 时长 × 6，清晰度不影响计价）。
                弹层 = chip 内部的金额拆解行（价目表）+ 这里的参数行。 */}
            <CreditChipButton
              params={videoQuoteParams}
              open={openPop === 'credit'}
              onToggle={() => { togglePop('credit') }}
              rows={videoCreditRows}
              foot={t('vinQuoteVideoFoot')}
            />
            <button
              type="button"
              className="csInputSend"
              disabled={!canSend}
              title={!canSend
                ? onRetry === undefined
                  ? t('vinSendNoRetry')
                  : node.isLoading === true ? t('vinSendBusy') : t('vinSendNotReplayable')
                : t('vinSendTitle')}
              aria-label={t('vinSend')}
              onClick={send}
            >↑</button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ===================== CV-515（REQ-042 阶段 2）：中文场景描述槽 ===================== */

/**
 * P1 痛点的中文编辑口（promptSpec.sceneZh）：用户用母语描述「这段拍的是什么」，
 * 看得懂、敢改。
 *
 * 三条纪律（拍板①）：
 * 1. **只存 promptSpec，不进发送文本**——英文是发送产物，系统不做机翻；
 * 2. zh→en 改写走对话 agent：改完中文回对话说「按中文场景重写英文提示词」，
 *    agent 改写英文段落（经 PromptEditor 提交 → `withPromptField` 同步 spec 段体）；
 * 3. 写回只走 `generationPrompt`（与卡上其它编辑同一条通路），不触发任何生成。
 *
 * 空值语义：清空 = 删除 sceneZh 键（`withGenerationParam(undefined)` 纪律）；
 * 原 generationPrompt 不可解析（极端旧数据）→ 输入框置灰不给写。
 */
function SceneZhSlot({ nodeId, raw, onUpdateNode }: {
  nodeId: string
  raw: string | undefined
  onUpdateNode(id: string, updates: Partial<StudioCanvasNode>): void
}) {
  const { t } = useStudioUi()
  const specRaw = generationParamOf(raw, 'promptSpec')
  const spec = specRaw !== null && typeof specRaw === 'object' && !Array.isArray(specRaw)
    ? specRaw as Record<string, unknown>
    : null
  const savedZh = typeof spec?.sceneZh === 'string' ? spec.sceneZh : ''
  const [open, setOpen] = useState(savedZh.length > 0)
  const [draft, setDraft] = useState(savedZh)
  // RV-1211：agent 在对话里改写 spec 后 savedZh 会变。未编辑态必须跟随外部值，
  // 否则下一次 onBlur 用旧 draft 写回，直接把 agent 刚写的新中文覆盖掉。
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    if (!dirty) setDraft(savedZh)
  }, [savedZh, dirty])
  const writable = raw !== undefined && generationParamOf(raw, 'prompt') !== undefined
  const commit = (): void => {
    const next = draft.trim()
    setDirty(false)
    if (next === savedZh) return
    const base = spec ?? {}
    const nextSpec = next.length === 0 ? { ...base, sceneZh: undefined } : { ...base, sceneZh: next }
    const updated = withGenerationParam(raw, 'promptSpec', nextSpec)
    if (updated === null) return
    onUpdateNode(nodeId, { generationPrompt: updated })
  }
  return (
    <div className="csSceneZh">
      <button
        type="button"
        className="csSceneZhHead"
        title={open ? t('vinSceneCollapse') : t('vinSceneExpand')}
        onClick={() => { setOpen(previous => !previous) }}
      >
        <span className="csPromptSegMark">{open ? '▾' : '▸'}</span>
        <span className="csSceneZhLabel">{t('vinSceneTitle')}</span>
        {savedZh.length > 0 && !open && <span className="csPromptSegCount">{t('promptCharCount', { count: savedZh.length })}</span>}
      </button>
      {open && (
        <textarea
          className="csSceneZhArea"
          value={draft}
          disabled={!writable}
          rows={2}
          placeholder={writable ? t('vinScenePlaceholder') : t('vinSceneLocked')}
          onChange={event => { setDraft(event.target.value); setDirty(true) }}
          onBlur={commit}
        />
      )}
    </div>
  )
}
