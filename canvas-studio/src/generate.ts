/**
 * Canvas Studio P3 媒体生成（Host 侧）。
 *
 * 调用 Drama Backend（参考 WL 适配器），下载产物并落盘到项目 `assets/`，
 * 返回 webServer 托管的 URL。浏览器侧工具经 `/canvas-studio/generate` 路由
 * 调用本模块，规避渲染进程的 CORS 限制。
 */
import { constants as fsConstants, existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { isAbsolute, join, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isIP } from 'node:net'
import {
  ASSET_TRASH_DIR,
  DEFAULT_RESOLUTION,
  DRAMA_ENDPOINTS,
  newAssetId,
  sizeForAspectRatio,
} from './config.js'
import { BUSINESS_MODEL_CODES } from './config.js'
import { resolveResolution } from './resolution-resolve.js'
import { DEFAULT_VIDEO_RESOLUTION_ID, frameOf } from './resolution-tiers.js'
import type { ProjectRegistry } from './projects.js'
import { composeImagePrompt } from './prompt-injection.js'
import { isBriefDrivenParams, isBriefStaleParams, snapshotBriefFromCard, withBrief } from './native-brief.js'
import { composeVideoPrompt, hasPromptSpecSegments, type VideoPromptSpec } from './prompt-spec.js'
import { applySupersede, planSupersede } from './shot-versions.js'
import { mergeSpeechOverwriteSourceIds, planSpeechWrite, type SpeechWriteParams } from './speech-slot.js'
import type { StudioAsset, StudioCanvasNode, StudioCanvasOperationType } from './contracts/canvas.js'
import { allReferenceHandlesOf } from './node-params.js'
import { AUDIO_NODE_HEIGHT, AUDIO_NODE_WIDTH, INSTRUMENTAL_LYRICS, SEED_SHOT_TOOL, STORYBOARD_NODE_TOOL, isShotCard, isSoundSpecNode } from './contracts/canvas.js'
import type { StudioRuntimeConfig } from './host-tools.js'
import { DEFAULT_BUSINESS_API_BASE, DEFAULT_DRAMA_API_BASE } from './host-config.js'
import { DramaClient, ApiError } from './drama-management.js'
import { assetKindFromExtension, uploadAssetBytes } from './asset-upload.js'
import {
  createGenerationTask,
  downloadGenerationOutput,
  followGeneration,
  isGenerationOutputBytesIntact,
  newIdempotencyKey,
  quoteGenerationCost,
  throwIfResultUnavailable,
  IMAGE_CONTENT_LIMITS,
  type GenerationEngineDeps,
  type GenerationRef,
} from './generation-client.js'
import type { GenerationOperation, GenerationSnapshot } from './contracts/generation.js'
import { isGenerationId } from './contracts/generation.js'
import { pngValidateAndTrim } from './media-download.js'
import type { CreateGenerationBody } from './generation-client.js'
import { validateH3AudioReferences } from './audio-reference.js'
import type { AudioReferenceInput } from './audio-reference.js'
import { validateH3ReferenceBudget, validateH3VideoReferences } from './video-reference.js'
import type { VideoReferenceInput } from './video-reference.js'
// R-P1-03：图像模型路由统一决策点（endpoint 由纯函数逐次现算，见 model-route.ts）。
import { MODEL_ROUTE_TABLE, normalizeImageModelOverride, routeImageModel } from './model-route.js'
import { extractTextSpec } from './text-detection.js'
// 帧模式 ↔ 参考模式（r2v）互斥提示：音频与视频参考共用（原挂在 audio-reference 下）。
import { referenceModeNotice } from './reference-mode.js'
import { classifyFile, extensionOf } from './media-extension.js'
// 「音频」开关的真实落地点：后端没有音轨开关 ⇒ 落盘后去音轨（见模块头注释）。
import { shouldStripAudio, stripAudioTrack } from './video-audio-strip.js'
import { recordAssetHistory } from './asset-history.js'
import { frameSizeOf, DEFAULT_NODE_SIZE } from './canvas-aspect.js'
// CV-177：托盘（素材组）几何唯一口径 —— 内边距 + 顶部抓取带都算在这里。
import { groupBoxOf } from './canvas-view.js'
// CV-184：落点唯一口径（原本本文件自己有一份，已收敛到共享模块）。
import { deriveNodePlacement } from './canvas-placement.js'
import { placementResolutionWarning, placementDurationWarning } from './remotion/resolution-check.js'
// CV-507：镜头机械审计（画幅 / 台词与故事板 §03 比对）——纯函数层与故事板读取。
import { auditAspectRatio, auditDialogue, combineAuditParts, type AuditExpectedLine, type AuditUtterance, type AuditVerdict } from './shot-audit.js'
import type { ShotAuditRecord } from './contracts/canvas.js'
import { loadStoryboard } from './storyboard-store.js'
import { buildAsrTranscript } from './asr-transcript.js'
// CV-140：产物落盘后探真实时长（请求值只作 declaredDuration 留存）。
// CV-188：同一次探测顺带取**真实分辨率**（视频侧声明值以实测为准，见下方落盘段）。
// 音频侧只要时长（宽高对 mp3 无意义），故两个入口并存 —— 共用同一次 `ffmpeg -i` 实现。
import { probeMediaDuration, probeMediaInfo } from './ffmpeg-run.js'
import { postProcessSpeech } from './speech-post.js'
import { resolveLocalTtsConfig, shouldFallbackToLocalTts, synthesizeLocalSpeech, type LocalTtsEngine } from './tts-local.js'
// CV-135：长请求传输层——把 Node 内置 fetch 的隐形 300s 上限抬到 LONG_REQUEST_TIMEOUT_MS。
// CV-220：宿主侧单通道生成队列——同步单任务后端的并发收敛与位次可见。
import { acquireInFlight } from './generate-queue.js'
// 阶段 2：视频生成供应商抽象层。Drama 是首个（同步）供应商；fal 后续接入。
import { capabilityOf } from './providers/capability.js'
import type { VideoCapability } from './providers/types.js'
// CV-157（Look Phase 2）：Look 卡的 lockedPrompt 就是 5 项 tokens —— 落卡前用同一份
// 权威解析/格式化把它归一成固定行序，避免「卡里的 tokens」与「prompt 里的 tokens」字面不一致。
import { formatLookTokens, missingLookTokenKeys, parseLookTokens } from './style-tokens.js'
import { resolveProvider } from './providers/registry.js'
import { runVideo } from './providers/executor.js'
import { parseProviderParam } from './providers/selection.js'
import { readLocalAssetBytes } from './providers/reference.js'
import { registerBuiltinVideoProviders } from './providers/index.js'
// 阶段二：统一错误处理系统 —— throwError 依赖已登记的错误码（副作用自注册 catalog）。
import { makeCanvasError, sanitizeForUser, throwError } from './error-system.js'
import { isAssetFileName, resolveAssetPathIn } from './asset-path.js'
import { CanvasStudioError } from './error-system.js'
import './errors/catalog.js'
import type { ProviderContext, VideoAspectRatio, VideoProviderId, VideoReference, VideoRequest, VideoResolution } from './providers/types.js'
import { normalizeVideoAspect } from './providers/types.js'
// Drama 异步任务台账（jobs.json）：提交落地 / 状态回写 / 重启恢复（v2 = 业务 API）。
import { isTerminalJobPhase, readDramaJobs, recordGenerationIntent, recordGenerationSubmitted, updateDramaJobStatus, updateGenerationSnapshot, type DramaVideoJobRecord, type GenerationIntentRecord } from './video-jobs.js'
// CV-195：抽帧节点（extract_last_frame）的重放适配要把请求转给它的生产函数。
// 这是一个**双向**依赖（video-frames 也用本模块的 uploadBytesToDrama），ESM 的
// 函数声明提升让它在运行时无碍 —— 两边都只在函数体内互相调用，没有顶层求值顺序依赖。
import { extractLastFrame } from './video-frames.js'
// P2 登录态接线：Drama 请求的 Bearer 头单点 + 鉴权开关（见 auth-session.ts）。
import { dramaAuthHeaders, getAuthSession, isDramaAuthRequired } from './auth-session.js'
// 计费拦截（G1 + B4）的唯一实现点（2026-11-27 审查 P0-1 归位）。G1 在
// wrapStudioToolDefinition execute 前置拦；这里只在报价点用 B4。
import { assertBillableBalance, assertQuoteWithinBalance, isBillingTool } from './billing-gate.js'
import { estimateCreditNote, noteGenerationSettled } from './credit-settle.js'

// 阶段 2：注册内置视频供应商（当前仅 Drama）。放在模块加载即执行，确保无论是运行时
// 经 index.ts 装配，还是测试直连 lib/generate.js，resolveProvider 都能取到供应商。
// registerBuiltinVideoProviders 幂等（Map.set 覆盖），重复调用无副作用。
registerBuiltinVideoProviders()

/** 运行时配置（由 Host 经 setRuntimeConfig 注入；Drama 调用的基址/时长/密钥均从此读取）。 */
let current: StudioRuntimeConfig | null = null
export function setRuntimeConfig(cfg: StudioRuntimeConfig): void { current = cfg }

/**
 * 运行时配置访问器：未注入时（测试直连 lib、或早于插件装配的调用）回退到
 * 编译期默认值（与 host-config.ts schema 的 default 对齐）——否则 `current!`
 * 会在探针的 try 块里抛 TypeError，被统一 catch 误报成「Drama Backend 不可达」。
 * 密钥解析没有安全默认（默认值是凭据引用不是真实密钥），保持显式抛错。
 */
function runtime(): StudioRuntimeConfig {
  // 用 `!= null` 同时挡住 null（未注入）与 undefined（注入了 undefined 的
  // 健壮性兜底），两者都回退编译期默认值。
  if (current != null) return current
  return {
    dramaApiBase: () => DEFAULT_DRAMA_API_BASE,
    businessApiBase: () => DEFAULT_BUSINESS_API_BASE,
    maxVideoSeconds: () => 15,
    resolveDramaApiKey: () => Promise.resolve(''), // CR-033：未注入时按「未配置」处理，返回空串（后端无鉴权，不强制 key）
    resolveFalApiKey: () => Promise.resolve(''), // 阶段 4：fal key 未注入同样按「未配置」处理，空串由 fal adapter 报错
    defaultVideoProvider: () => 'drama',
    defaultAspectRatio: () => '16:9',
    defaultImageResolution: () => DEFAULT_RESOLUTION,
    defaultVideoResolution: () => DEFAULT_VIDEO_RESOLUTION_ID,
    hitlStoryboard: () => true,
    hitlKeyframe: () => false,
    autoRetry: () => true,
    maxParallel: () => 2,
    assetDir: () => '',
    autoSave: () => true,
    autoSaveInterval: () => 30,
  }
}

/** 一次生成的请求参数（来自客户端工具）。 */
export interface GenerateParams {
  prompt: string
  aspectRatio?: string
  /**
   * REQ-029 拍板④（CV-281 Step 4）：节点输入框卡「高级」手动指定的生图模型
   * （'textRender' = Qwen 文字渲染 / 'krea2' = Krea2；其余值按未指定处理）。
   * 只影响纯文生图车道，消费点在 `routeImageModel`（见 model-route.ts）。
   */
  modelOverride?: string
  /**
   * REQ-029（CV-281 Step 4）：节点卡「风格」选择的前缀（演示「参数作标记挂输入框，
   * 与预设风格叠加生效」）。生成时与 cameraPrefix 一起**前缀注入**提示词
   * （`composeImagePrompt`），后端无 style 参数（0.7.0 对拍后已移除）。
   */
  stylePrefix?: string
  /**
   * REQ-029（CV-281 Step 4）：节点卡「摄像机」参数（如「潘那维申 DXL2 · 阿莱大师
   * 定焦 · 35mm · f/4」）。生成时与 stylePrefix 一起前缀注入（`composeImagePrompt`）。
   */
  cameraPrefix?: string
  /**
   * REQ-031 拍板①（CV-282 Step 4）：节点卡影片设置「节奏」档的注入前缀
   * （如「节奏 一镜到底：单镜头到底，全程不切」，由 `camera-moves.ts` 的
   * `pacingPrefixOf` 组装；自动档 = UI 删键不出现）。后端无分镜参数，走前缀
   * 注入通道；video 车道消费（图像节点不写该参数，注入对图像车道零影响）。
   */
  pacingPrefix?: string
  /**
   * 服务器文件名**句柄**（`ref-xxxxxxxx.png`），image_generate 图生图 / video_generate /
   * image2vl 用。CV-155：这里必须是上传句柄，**后端产物名（`img_*` / `z-image_*`）
   * 会被后端拒**（约 0.1s 内笼统 500）——画布节点上的产物名请用 `@ref[节点标题]` 引用，
   * Host 会自动换成句柄。
   */
  filename?: string
  /**
   * 尾帧图的**句柄**（0.7.0 对拍 / CV-269 工具拆分：`video_generate` 的第二图片位）。
   * 只与 `filename`（首帧）联用：两者都有 = 首尾帧插值（fl2va 的 image1+image2）。
   * 仅首帧不传尾帧 = 单首帧图生视频。**工具拆分后**：首尾帧语义归 `video_generate`，
   * `video_composite` 恒为多参考通道（不再有「2 张图 = 首尾帧」的解释）。
   */
  filenameTail?: string
  /** 已上传的 Drama Backend 文件名数组（video_composite 用）。 */
  filenames?: string[]
  /**
   * CV-514（REQ-042 阶段 1）：参考句柄的**来源记录**（生成/编辑双写，显示层按
   * `sourceRef` 反查缩略图——句柄与节点 filename 不必相等，断链假阳性根治）。
   * 生成侧由 `recordRefSources` 在 @ref 解析后写入；自愈换名经
   * `replaceValuesInPromptJson` 的全值递归自动同步句柄。落进 generationPrompt
   * 随节点持久化；旧数据无此键，显示层退回 filename 相等匹配（读宽容写升级，
   * 存量不回填）。
   */
  refSources?: ReadonlyArray<{ handle: string; sourceRef: string }>
  /**
   * CV-515（REQ-042 阶段 2）：六段式提示词的**结构化快照**（PromptSpec）。工具层
   * 落盘时从定稿 prompt 反解（`parseVideoPromptSpec`）；发送侧**spec 优先**——
   * 存在即用 `composeVideoPrompt(spec)` 组装发送文本，UI 对 spec 字段（含中文
   * 场景槽 sceneZh 的英文段落）的编辑因此能进重放；`undefined` = 旧数据无快照，
   * 照旧发 `prompt` 原文（读宽容写升级，存量不回填）。随 generationPrompt
   * 自动持久化。字段语义见 `prompt-spec.ts`。
   */
  promptSpec?: VideoPromptSpec
  /**
   * REQ-042 阶段 3：提示词里的 `[Shot N]` 节拍序号（按出现顺序去重）。随
   * generationPrompt 落盘供版本对账与详情展示；**不进后端请求体**（请求体由
   * `videoRequestOf` 白名单构造），存量节点无此键。
   */
  shotBeats?: number[]
  /**
   * REQ-042 阶段 3：生成时提示词的稳定短指纹（`prompt-spec.promptRevOf`）。随
   * generationPrompt 落盘，UI 编辑 prompt 时同步刷新；用于版本链对账，
   * 不进后端请求体。旧节点无此键。
   */
  promptRev?: string
  /**
   * **内部字段（agent 工具层不暴露）**：显式指定端点通道（CV-269 工具拆分）。
   * 拆分后「选工具 = 选通道」：`video_generate` 恒 fl2va、`video_composite` 恒 ref2va，
   * 工具 execute 会带上本字段；**节点级重放不带它** —— 旧节点仍按 `capabilityOf`
   * 的参数推断路由（2 图的旧 video_composite 重放依旧走首尾帧插值，零迁移）。
   */
  channel?: 'fl2va' | 'ref2va'
  /** 【占坑·待接入】视频模型选择：h3（默认，当前后端统一走 FL2VA 即 H3 技术路线）/ seedance2（未接入，传入会被忽略并返回提示）。 */
  model?: 'h3' | 'seedance2'
  /**
   * 分辨率档位：`480p`=草稿/试拍、`720p`=默认（H3 官方推荐档）、`1080p`=交付。
   * **像素见 `resolution-tiers.ts` 的 `RESOLUTION_TIERS`**（H3 推荐表 0.4/1.0/2.0 三行），
   * 图片与视频共用同一个像素表，但默认档位可分别配置。
   * 留空 → `resolveResolution()` 逐层回落：项目预置 → 设置项 → 出厂默认。
   */
  resolution?: VideoResolution
  /**
   * H3 原生音轨（对应官方 / 上游 skill 的 `generate_audio`）。**缺省不发送**：
   * 仅显式传值时才进请求体——`true` = 请求随画同步的原生音轨，`false` = 要求静音。
   * Drama 后端尚未开放该字段，被拒时由视频自愈摘掉并回 warning（不静默丢弃）。
   */
  generateAudio?: boolean
  /**
   * 参考音频（H3 官方「audio reference / audio reuse」通道）：已上传的 Drama
   * 文件名**有序**数组，顺序即 `<Audio N>` 的引用序，不得重排、不得去重。
   *
   * 官方规格见 `audio-reference.ts`（≤3 段、单段 2–15s、**合计 ≤15s**、WAV/MP3、
   * ≤15MB/段，且**必须与图或视频同行**）——超限在**发出去之前**就拦下，
   * 不浪费一次调用。
   */
  audioRefs?: string[]
  /**
   * 参考视频（H3 官方 reference video 通道）：已上传的 Drama 文件名**有序**数组，
   * 顺序即 `<Video N>` 的引用序，不得重排、不得去重。
   *
   * 官方规格见 `video-reference.ts`（≤3 段、单段 2–15s、**合计 ≤15s**、MP4/MOV、
   * ≤50MB/段）——超限在**发出去之前**就拦下，不浪费一次调用。
   *
   * 与音频**不同**：参考视频可以作为**唯一**输入（官方只限制音频不能唯一）。
   * 带参考视频即按官方参考模式（r2v）生成，与首尾帧语义互斥 —— 后者由
   * `audioModeNotice` 同一条提示覆盖（两者都是「把帧模式改写成 r2v」）。
   */
  videoRefs?: string[]
  /**
   * 视频供应商选择（阶段 3）。留空 → 走设置项 `defaultVideoProvider`（默认 drama）。
   * 该字段随 generationPrompt 自动持久化并在重试时回传，故节点重试不会串台
   * （原片由哪家生成，重试仍走哪家）。非法值由 routes 与 generateAsset 双重校验拒绝。
   */
  provider?: VideoProviderId
  duration?: number
  /**
   * 衔接语义（C3，video 节点）：chain=与上一镜同场景连续（末帧作下镜首帧）/
   * cut=跨时空硬切 / bridge=同场景大跨度（首尾帧书挡）。只作落盘标注，
   * 不改变生成本身的行为（链帧由 agent 先调 extract_last_frame 再传首帧）。
   */
  shotTransition?: 'chain' | 'cut' | 'bridge'
  /**
   * 节点级重试锚点：设置时把结果写回该已有节点（保留 id/位置/血缘），
   * 而不是追加新节点 —— 重试不产生新边（plan §7.8 标准 2）。
   */
  retryOf?: string
  /**
   * CV-108 显式取代：本次生成的结果取代哪个已有视频节点（填节点 id，
   * 由 `list_shots` 获取）。用于「改了关键帧重新出这一镜」——输入指纹与旧版
   * 不同、无法自动判重，但语义上是同一镜位的新版本。旧版会被标记失效，
   * 不再进默认合成。
   */
  replaces?: string
  /**
   * CV-510：一镜多段中的段序号（0 起；缺省 = 单段镜）。只影响版本链判重粒度
   * 与节点落盘标注 —— 不进后端请求；同镜位异段不互相取代。
   */
  segmentIndex?: number
  /**
   * 输入参考图对应的画布产物 URL（工具结果里的 url 字段）。落盘时按 URL
   * 反查画布节点并写入 sourceIds —— 血缘边（流程箭头）的唯一来源；缺省
   * 时新节点没有边（历史行为）。
   */
  sourceUrls?: string[]
  /**
   * CV-027：已解析的分镜卡节点 id（工具层由 shotRefs 解析而来），并入血缘
   * 与落位锚点——关键帧/视频排在其所属分镜卡的右侧。
   */
  shotNodeIds?: string[]
}

/** 一次生成的产物描述（返回给模型）。 */
export interface GenerateResult {
  url: string
  /**
   * 产物在项目内的绝对路径（`read_image` / `media_probe` 可直接读）。
   *
   * A4/P1-6 真机复盘（2026-11-11）+ 2026-11-23 复发：`url` 是同源相对路径
   * `/canvas-studio/assets/<projectId>/<file>`，模型把它拼到 cwd 下会多出一层
   * projectId 目录 ⇒ `cannot read …: not found`，白耗 bash ls + 重读两轮。
   * 落盘处直接给出绝对路径，模型不必猜；解析失败一律不带（不能毁掉整条回执）。
   */
  diskPath?: string
  width: number
  height: number
  duration?: number
  /**
   * CV-155：Drama Backend 的**产物名**（不是可复用的上传句柄）。
   * 形如 `img_01287_.png` / `z-image_00852_.png`，只在产物下载通道有效；作带文件
   * 端点的入参会 500。**要链式引用请引用画布节点**（`@ref[节点标题]`），Host 会把
   * 产物名换成可用句柄（见 `isDramaProductName` / `healReferenceFilename`）。
   */
  filename?: string
  /** 占坑参数提示（如 model=seedance2 / resolution / generateAudio 暂未接入时给出），渲染时追加到返回文本。 */
  warnings?: string[]
  /** CV-108：本次产物落到的画布节点 id（供 clipIds / replaces 精确引用）。 */
  nodeId?: string
  /** CV-108：本次产出取代掉的旧节点 id（新版本作废旧版时非空）。 */
  superseded?: string[]
  /**
   * CV-507：机械审计结论（Host 在结算段自动执行，零 VLM / 零生成积分）。
   * fail 只报告不重出——重出决策权在用户（方案 D3）。
   */
  audit?: ShotAuditRecord
}

/**
 * 生成路线视频时长硬下限（秒）：CV-526 统一按 5s（fal 通道下限；H3 4s 能力先不暴露，
 * 避免「请求 4s 实得 5s」的静默漂移）。更短的叙事拍应并入相邻同场景镜作为节拍。
 */
export const MIN_VIDEO_DURATION_SECONDS = 5

/** 钳制视频时长：5–maxVideoSeconds() 取整；未提供时用各工具的默认值。maxVideoSeconds 来自设置。 */
export function clampDuration(value: number | undefined, fallback: number): number {
  return Math.min(runtime().maxVideoSeconds(), Math.max(MIN_VIDEO_DURATION_SECONDS, Math.round(value ?? fallback)))
}

/**
 * 时长上钳的当前值（P1-7，2026-11-27 审查）：报价层（`credit-quote.ts`，纯函数）
 * 必须与 `clampDuration` 用同一把尺 —— 由报价路由读这里注入 `maxVideoSeconds`。
 */
export function maxVideoSecondsNow(): number {
  return runtime().maxVideoSeconds()
}

/**
 * 生成提示词组装 —— 节点卡「节奏 / 摄像机 / 风格」参数以**前缀注入**落到提示词最前。
 *
 * CV-288 验收反馈批：**实现已移到 `src/prompt-injection.ts`**（纯函数、无运行时依赖），
 * 本处改为转出，调用点与行为**逐字节不变**。原因见该模块文件头：客户端要显示
 * 「最终提示词预览」，而本文件顶部 import `node:fs` 等 Node 内置模块、无法进浏览器
 * bundle。预览与生成共用同一个函数，杜绝「预览一套、实际另一套」。
 */
export { composeImagePrompt } from './prompt-injection.js'

/**
 * 档位决策（2026-10-27 收口）：**节点/工具参数 > 项目预置 > 全局设置 > `DEFAULT_RESOLUTION`**。
 *
 * 实现委托 `resolution-resolve.ts` 的 `resolveResolution()` —— 那是唯一判定，
 * 客户端三处读数（节点 chip / 画布角标 / 详情抽屉）调的是同一个函数，
 * 这样「UI 显示 720P、实际出 480p」这类读数说谎在结构上不再可能发生。
 *
 * ## `kind` 参数是硬边界（2026-10-27 二次拍板）
 *
 * **只有视频读项目预置**。`plan.videoResolution` 的语义就是「这个项目成片要多少」，
 * 图片档位归图片节点与会话设置管，下限 720P。签名收成 `kind` 而不是 `isVideo`
 * 布尔，是为了让调用点必须显式表态、不能顺手把一个 plan 值传进图片分支。
 *
 * **图片与视频共用同一张像素表**（`resolution-tiers.ts` 的 `frames`），这是「声明的
 * 分辨率 = 真实产物」这条不变式的前提。
 */
function resolutionOf(params: GenerateParams, kind: 'image' | 'video', planVideoResolution?: unknown): VideoResolution {
  return resolveResolution({
    nodeValue: params.resolution,
    // 图片分支**恒定**不读 plan —— 不是调用点自律，是这里结构上不给它机会。
    planValue: kind === 'video' ? planVideoResolution : undefined,
    // `?.()` 防御式调用：测试注入的 cfg mock 可能缺新字段，缺省按未配置处理。
    settingValue: kind === 'video' ? runtime().defaultVideoResolution?.() : runtime().defaultImageResolution?.(),
    // 视频出厂兜底统一 1080P（与 DEFAULT_VIDEO_RESOLUTION_ID 同源）；图片维持 720P。
    ...(kind === 'video' ? { fallbackValue: DEFAULT_VIDEO_RESOLUTION_ID } : {}),
  }).id
}

/**
 * 把视频生成工具的参数归一化为与供应商无关的 VideoRequest（阶段 2）。
 *
 * 时长已按工具默认值（video_generate=5s、video_composite=10s）经 `clampDuration` 钳制，
 * 适配器可直接使用；各供应商如需再钳（如 fal 的 [5,15]）在自身 adapter 内处理。
 * `resolution` 已由 `resolutionOf` 决策为三档之一（工具参数 > 全局设置 > 默认），
 * 图片与视频共用同一个档位。
 */
/**
 * 生效能力（CV-269 工具拆分）：显式 `channel` 优先 —— 拆分后「选工具 = 选通道」，
 * 工具 execute 会带上 channel；节点级重放不带 channel，仍按 `capabilityOf` 的
 * 参数推断路由（2 图旧 video_composite 重放依旧走首尾帧插值，零迁移）。
 */
function effectiveCapabilityOf(tool: string, params: GenerateParams): VideoCapability {
  if (params.channel === 'ref2va') return 'multi-reference'
  if (params.channel === 'fl2va') {
    const hasImage = params.filename !== undefined || params.filenameTail !== undefined
    return hasImage ? 'first-last-frame' : 'text-to-video'
  }
  return capabilityOf(tool, params)
}

function videoRequestOf(tool: string, params: GenerateParams, durationFallback?: number, planValue?: unknown): VideoRequest {
  const capability = effectiveCapabilityOf(tool, params)
  // 阶段 2.1：视频画幅三档放行（16:9 / 9:16 / 1:1）——1:1 由 drama 供应商层带
  // 联调前降级警告；历史脏值仍回落 16:9（normalizeVideoAspect 唯一实现点）。
  const aspectRatio: VideoAspectRatio = normalizeVideoAspect(params.aspectRatio)
  const fallback = durationFallback ?? (tool === 'video_generate' ? 5 : 10)
  const references: VideoReference[] =
    tool === 'video_generate'
      ? [
          ...(params.filename !== undefined ? [{ localPath: params.filename, index: 0 }] : []),
          // CV-269：尾帧位（首尾帧插值的 image2）。仅首帧 = 单首帧图生视频。
          ...(params.filenameTail !== undefined ? [{ localPath: params.filenameTail, index: 1 }] : []),
        ]
      : (params.filenames ?? []).map((localPath, index) => ({ localPath, index }))
  // 参考音频：顺序即 `<Audio N>` 的引用序（官方与 fal 都按 prompt 的引用序取素材，
  // 故此处只做透传映射，不排序、不去重）。
  const audios: VideoReference[] = (params.audioRefs ?? []).map((localPath, index) => ({ localPath, index }))
  // 参考视频：顺序即 `<Video N>` 的引用序（同音频纪律：只做透传映射，不排序不去重）。
  const videos: VideoReference[] = (params.videoRefs ?? []).map((localPath, index) => ({ localPath, index }))
  return {
    capability,
    prompt: params.prompt,
    duration: clampDuration(params.duration, fallback),
    aspectRatio,
    resolution: resolutionOf(params, 'video', planValue),
    references,
    ...(audios.length > 0 ? { audios } : {}),
    ...(videos.length > 0 ? { videos } : {}),
    // 原生音轨：缺省不发该字段（仅调用方显式指定时才进请求体）。
    ...(params.generateAudio !== undefined ? { generateAudio: params.generateAudio } : {}),
  }
}

/**
 * Drama Backend 调用超时（毫秒）：视频生成最慢，文本类最快。**各档的真正上限**。
 *
 * 注意：本表只有在传输层允许时才生效——Node 内置 fetch（undici）默认
 * `headersTimeout = bodyTimeout = 300s` 且**先于 AbortSignal** 触发（CV-133）。
 * 因此 `dramaPost` 按请求注入 `longRequestDispatcher()`，把传输层上限抬到
 * `LONG_REQUEST_TIMEOUT_MS`(1800s)，本表各档才真正可达。
 * 不变量：**本表所有取值必须严格小于 LONG_REQUEST_TIMEOUT_MS**（有单测断言）。
 *
 * 后端 0.5.0 起视频改异步：
 * - `video`（40min）= executor 轮询的**整体墙钟**（submit + 30s 间隔轮询）。
 *   放开「连续提交多镜头」后，最后一个任务要等完前面所有任务的队列，20min 不够
 *   （0.4MP/5s 单片实测 ~132s，十几个镜头排队即超）；40min 与客户端占位上限
 *   （client/index.ts 的 `PENDING_TIMEOUT_MS`，必须严格大于此值）成对调整。
 * - `videoSubmit`（60s）= 视频提交 POST 的独立短档——202 秒级返回（实测 48ms），
 *   长超时只会在后端宕机时把快失败拖成一分钟。
 */
export const DRAMA_TIMEOUT_MS = { image: 720_000, video: 2_400_000, videoSubmit: 60_000, text: 360_000 }

/** Drama 异步任务的轮询间隔（毫秒）：30s / 任务独立计时（用户拍板，2026-09-24）。 */
export const DRAMA_JOB_POLL_INTERVAL_MS = 30_000
/** 异步任务端点（状态 / 结果 / 取消）单次请求超时：查询是轻 GET，15s 足够宽。 */
const DRAMA_JOB_REQUEST_TIMEOUT_MS = 15_000

/**
 * P2 鉴权闸：鉴权开关开启（Supabase 已配置）且 Host 缓存里没有会话时，消耗型
 * Drama 请求在发出前直接抛 `CS-AUTH-001`（auth-required）——客户端收到该码会弹
 * 登录窗，登录推送会话后 agent 按恢复提示原样重试（「未登录尽量客户端拦截」的
 * Host 半边；轮询与 health 探针**不设闸**：它们不是消耗型操作，且容错语义依赖
 * 「不抛」契约）。
 */
function requireDramaAuth(): void {
  if (isDramaAuthRequired() && getAuthSession() === null) {
    throwError('CS-AUTH-001', { detail: 'no session pushed by client (not signed in)' })
  }
}

/**
 * G1 余额预检已收编进 `billing-gate.ts` 的 `assertBillableBalance`（2026-11-27
 * 审查 P0-1 归位：计费拦截的唯一入口是 `wrapStudioToolDefinition` 的 execute 前置，
 * 不在任务执行层）。此处不再各拦一遍 —— 闸散在执行层正是 video 车道抄漏 G1
 * （审查 P1-6）与两份 quote 闸漂移的根因。
 */

/**
 * Drama 异步任务端点请求（`GET /api/v1/jobs/{id}` / `.../result` / `POST .../cancel`）。
 *
 * 与生成请求（`dramaPost`）刻意不同：短超时、**不占生成队列槽位**（轮询与提交
 * 并发进行）、**不抛网络错误**（失败返回 `status: 0`，由调用方按「瞬时错误容忍」
 * 处理——轮询下一轮自会重试，整体超时兜底）。仍会透传调用方 signal 以支持打断。
 */
export async function dramaJobRequest(
  method: 'GET' | 'POST',
  path: string,
  signal?: AbortSignal,
): Promise<{ status: number; json: unknown }> {
  const timeout = AbortSignal.timeout(DRAMA_JOB_REQUEST_TIMEOUT_MS)
  const composed = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout
  try {
    const response = await fetch(`${runtime().dramaApiBase()}${path}`, {
      method,
      // P2：任务端点同样带 Bearer（头来自单点 dramaAuthHeaders）；401 会随
      // status 返回、按既有「瞬时错误容忍」处理 —— 轮询下一轮自会拿到 client
      // 刷新后重推的新 token（autoRefreshToken），无需在这里自愈。
      headers: {
        ...dramaAuthHeaders(),
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      signal: composed,
    })
    let json: unknown = null
    try {
      json = await response.json()
    } catch {
      json = null // 204 / 非 JSON 响应体：json 置空，状态码仍有效
    }
    return { status: response.status, json }
  } catch {
    return { status: 0, json: null } // 网络失败 / 超时 / 打断：交给调用方容忍或中止
  }
}

// CR-010：产物/参考图下载的硬上限——外部 URL 挂起或返回超大体时不再无限阻塞
// 或整读内存。媒体（视频）上限 512MB、超时 10 分钟；图片（参考图/单镜）上限 32MB、
// 超时 2 分钟。
const MEDIA_DOWNLOAD_MAX_BYTES = 512 * 1024 * 1024
const MEDIA_DOWNLOAD_TIMEOUT_MS = 20 * 60_000
const IMAGE_DOWNLOAD_MAX_BYTES = 32 * 1024 * 1024
const IMAGE_DOWNLOAD_TIMEOUT_MS = 4 * 60_000

/**
 * CR-010：带超时与字节上限的下载。用 AbortSignal.timeout 与调用方 signal 组合，
 * 流式读取并在超限时中止（不再 `arrayBuffer()` 整读内存）。桩环境（测试）可能
 * 不提供 `response.body`，此时回退 `arrayBuffer()` 并仍做大小校验。
 */
async function downloadBytes(
  url: string,
  signal: AbortSignal | undefined,
  opts: { maxBytes: number; timeoutMs: number; label: string },
): Promise<Buffer> {
  const timeout = AbortSignal.timeout(opts.timeoutMs)
  const composed = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout
  const response = await fetch(url, { signal: composed })
  if (!response.ok) throwError('CS-NET-007', { label: opts.label, status: response.status })
  const body = (response as { body?: ReadableStream<Uint8Array> | null }).body
  if (body === undefined || body === null) {
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.byteLength > opts.maxBytes) {
      throwError('CS-NET-008', { label: opts.label, maxBytes: opts.maxBytes })
    }
    return bytes
  }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > opts.maxBytes) {
        throwError('CS-NET-008', { label: opts.label, maxBytes: opts.maxBytes })
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}

/**
 * CR-011：SSRF 防护——只允许 http/https，且目标地址不得指向受限网段。
 * 覆盖本产品实际可被利用的攻击面：agent 参数诱导 Host 抓取云元数据
 * （169.254.169.254）、本机服务（127.0.0.1 / localhost）、内网（10/8、172.16/12、
 * 192.168/16、链路本地）。hostname 即 IP 字面量时直接判定；主机名只额外拦
 * localhost 族（DNS 级「域名解析到私网」属理论攻击面，桌面本机 app 已有
 * loopback 同源门禁兜底，不做 DNS 解析以免引入网络依赖与延迟）。
 */
async function assertSafeDownloadUrl(url: string): Promise<void> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throwError('CS-NET-009', { detail: `非法下载地址: ${url}` })
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throwError('CS-NET-009', { detail: `仅支持 http/https 下载地址，收到: ${parsed.protocol}` })
  }
  const hostname = parsed.hostname
  const lower = hostname.toLowerCase()
  if (lower === 'localhost' || lower.endsWith('.localhost')) {
    throwError('CS-NET-009', { detail: `下载地址指向受限网络: ${hostname}` })
  }
  if (isIP(hostname) !== 0 && isBlockedIp(hostname)) {
    throwError('CS-NET-009', { detail: `下载地址指向受限网络: ${hostname}` })
  }
}

/** IPv4/IPv6 受限网段判定（环回/私网/链路本地/ULA/保留/组播/广播）。 */
function isBlockedIp(ip: string): boolean {
  if (ip === '::1' || ip === '::') return true
  const v4 = ip.startsWith('::ffff:') ? ip.slice('::ffff:'.length) : ip
  const parts = v4.split('.').map(Number)
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const a = parts[0]!
    if (a === 0 || a === 127 || a === 10 || a === 255) return true // 保留 / 环回 / A 私网 / 广播
    if (a === 172 && parts[1]! >= 16 && parts[1]! <= 31) return true // 172.16/12
    if (a === 192 && parts[1]! === 168) return true // 192.168/16
    if (a === 169 && parts[1]! === 254) return true // 链路本地（含 169.254.169.254 云元数据）
    if (a >= 224) return true // 组播/保留
    return false
  }
  const lower = ip.toLowerCase()
  // IPv6 ULA fc00::/7、链路本地 fe80::/10。
  return lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe8')
    || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')
}

/**
 * P10 `/health` 前置探针：所有 Drama 请求先确认后端可达（结果缓存 30s），
 * 宕机时立刻给出中文提示，而不是让用户在长超时里干等。
 *
 * CV-219 修一个已证实的误判：旧判据是 `ok = response.ok`，于是 health 一返 500 就把
 * **所有**打后端的操作报成「不可达」—— 可观测性接口故障被升级成服务不可用
 * （2026-09-20 实测 `/api/v1/health` 稳定 500 而 `/view` 返 422，服务本身是活的）。
 * 现在的分层是：
 * - 收到**任何** HTTP 响应 ⇒ 服务活着，并尝试读出队列深度；
 * - 只在连接失败 / 超时（拿不到任何响应）时才抛「不可达」。
 */
const HEALTH_CACHE_MS = 30_000
const HEALTH_TIMEOUT_MS = 20_000

/**
 * 后端自报的在跑任务数；`null` = 拿不到（非 2xx，或响应里没有该字段 / 不是有效数字）。
 *
 * **含正在执行的那个** —— 2026-09-21 实测：独跑 = 1、此时再提交一个 = 2、空闲 = 0。
 * 所以判「有活在跑」用 `> 0`，判「空闲」用 `=== 0`，**不要**判 `<= 1`。
 */
export type DramaQueueDepth = number | null

let healthCache: { depth: DramaQueueDepth; checkedAt: number } | null = null

/** 清空探针缓存（测试钩子；生产代码不需要主动失效）。 */
export function resetDramaProbeCache(): void {
  healthCache = null
}

/** 探测失败时的统一中文错误（可操作：指向服务状态而非参数）。 */
function dramaUnreachableError(cause?: unknown): Error {
  const detail = cause instanceof Error ? `（${cause.message}）` : ''
  return new Error(`Drama Backend 不可达，请检查服务是否已启动后再试${detail}。`)
}

/** 从 health 响应体读队列深度；形状不对就 `null`（**不**降级成 0）。 */
export function queueDepthOf(payload: unknown): DramaQueueDepth {
  if (typeof payload !== 'object' || payload === null) return null
  const raw = (payload as { queue_task_count?: unknown }).queue_task_count
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null
  return Math.floor(raw)
}

/**
 * 确认 Drama Backend 可达，并带回**队列深度**（CV-219 的「忙/闲」双态）。
 *
 * 可达即缓存 30s —— 含「活着但健康未知」（health 返 4xx/5xx）：那种情况下拦路毫无
 * 依据，而每次都去探一个已知坏掉的接口又纯属浪费。失败（拿不到响应）不缓存，
 * 下一次调用立即重试，避免单次瞬时抖动被误判为长期不可达。
 */
export async function ensureDramaReachable(signal?: AbortSignal): Promise<DramaQueueDepth> {
  const now = Date.now()
  if (healthCache !== null && now - healthCache.checkedAt < HEALTH_CACHE_MS) {
    return healthCache.depth
  }
  let depth: DramaQueueDepth = null
  try {
    const timeout = AbortSignal.timeout(HEALTH_TIMEOUT_MS)
    const composed = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout
    const response = await fetch(`${runtime().dramaApiBase()}${DRAMA_ENDPOINTS.health}`, {
      // P2：探针同样带 Bearer（后端若对 health 校验，未登录时深度取 null 即可，
      // 「收到任何 HTTP 响应 ⇒ 服务活着」的判据不受影响）。
      headers: dramaAuthHeaders(),
      signal: composed,
    })
    // 走到这里就说明拿到了 HTTP 响应（哪怕 500）⇒ 服务活着，不再拦路。
    if (response.ok) {
      let payload: unknown = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      depth = queueDepthOf(payload)
    }
  } catch {
    healthCache = null
    throw dramaUnreachableError()
  }
  healthCache = { depth, checkedAt: Date.now() }
  return depth
}

/**
 * 将相对 URL 解析为 loopback 绝对 URL（Host 端 fetch 用）。
 * 浏览器端 <img src> 能自动解析同源相对路径，但 Node 原生 fetch 不支持，
 * 而 image_generate 返回的产物 URL 是相对路径（/canvas-studio/assets/...），
 * 后续 video_generate / video_composite 作为参考图传入时必须先补全。
 */
function resolveImageUrl(url: string, port: number): string {
  return url.startsWith('/') ? `http://127.0.0.1:${port}${url}` : url
}

/**
 * 解析 canvas-studio 资产 URL（`/canvas-studio/assets/<projectId>/<file>` 或
 * `http://127.0.0.1:<port>/canvas-studio/assets/<projectId>/<file>`），
 * 返回 projectId 与 file；非资产 URL 返回 null。
 */
function parseCanvasAsset(source: string): { projectId: string; file: string } | null {
  const m = source.match(/\/canvas-studio\/assets\/([^/]+)\/(.+?)(?:\?.*)?$/)
  return m ? { projectId: m[1]!, file: m[2]! } : null
}

/**
 * 把来源读成字节 + 扩展名。
 * 1) canvas-studio 资产 URL：host 进程本就有权直读磁盘资产，直接读盘——
 *    本地 webServer 对 loopback 请求返回 403（Electron 安全限制），无需绕经 HTTP。
 * 2) 本地文件路径 / file://：仅当落在 registry 根目录（本项目资产库）内才读盘
 *    （CR-011 白名单）；越权路径拒绝——agent 参数不可诱导 Host 读任意本地文件。
 * 3) 其它 URL：先过 SSRF 防护（禁环回/私网/链路本地/云元数据，CR-011），
 *    再带超时与字节上限下载（CR-010）。
 */
async function readSourceBytes(
  source: string,
  port: number | undefined,
  signal?: AbortSignal,
  registry?: ProjectRegistry,
  /** 当前项目 id（CR-01）：资产的 projectId 段同样来自 agent 参数，跨项目引用一律拒。 */
  projectId?: string,
): Promise<{ bytes: Buffer; ext: string }> {
  // 1) canvas-studio 资产 URL → 直接读磁盘。
  const asset = parseCanvasAsset(source)
  if (asset !== null && registry !== undefined) {
    if (projectId !== undefined && asset.projectId !== projectId) {
      throwError('CS-USER-ERR', { message: `资产 URL 属于其它项目（${asset.projectId}），当前项目是 ${projectId}；跨项目请先把素材导入本项目（上传或素材库）`, detail: `cross-project asset ref: ${asset.projectId} != ${projectId}` })
    }
    // CR-01：文件名走唯一判据 + 目录前缀复核（asset-path.ts），杜绝 `..` 穿越。
    const localPath = resolveAssetPathIn(registry.assetsDir(asset.projectId), asset.file)
    if (existsSync(localPath)) {
      const ext = extname(asset.file).replace(/^\./, '') || 'png'
      return { bytes: await readFile(localPath), ext }
    }
  }
  // 2) 本地绝对文件路径 / file:// → 仅允许读取项目资产库内的文件（CR-011 白名单）。
  const rawLocal = source.startsWith('file://') ? fileURLToPath(source) : (isAbsolute(source) ? source : '')
  if (rawLocal.length > 0) {
    if (registry === undefined) throwError('CS-DEV-ERR', { detail: '本地文件引用需要 registry 上下文' })
    const localPath = resolve(rawLocal)
    const root = resolve(registry.registryRoot)
    if (!(localPath.startsWith(root + sep) || localPath === root)) {
      throwError('CS-NET-011', { path: localPath })
    }
    if (existsSync(localPath)) {
      const ext = extname(localPath).replace(/^\./, '') || 'png'
      return { bytes: await readFile(localPath), ext }
    }
  }
  // 3) 其它 URL（含非资产匹配的相对路径补全端口后下载）。
  const url = port !== undefined && source.startsWith('/') ? resolveImageUrl(source, port) : source
  // CR-011：SSRF 防护在下载前执行；相对路径补全成的 loopback 地址同样被拦
  // （这正是「让 Host 抓取本机任意路径」的注入面，与其误读不如显式拒绝）。
  await assertSafeDownloadUrl(url)
  const buf = await downloadBytes(url, signal, {
    maxBytes: IMAGE_DOWNLOAD_MAX_BYTES,
    timeoutMs: IMAGE_DOWNLOAD_TIMEOUT_MS,
    label: '参考图下载',
  })
  let ext = 'png'
  try { ext = extname(new URL(url).pathname).replace(/^\./, '') || 'png' } catch { /* keep png */ }
  return { bytes: buf, ext }
}

/** 上传一张图（本地路径 / canvas 资产 URL / 托管 URL）到素材通道，返回 asset_id。 */
async function uploadImage(sourceUrl: string, signal?: AbortSignal, port?: number, registry?: ProjectRegistry, projectId?: string): Promise<string> {
  const asset = parseCanvasAsset(sourceUrl)
  const { bytes, ext } = await readSourceBytes(sourceUrl, port, signal, registry, projectId)
  const handle = await uploadBytesToDrama(bytes, ext, signal)
  // P0-2（断链根治）：项目资产 URL 换得的句柄补记 manifest（handle → 本地资产文件）。
  // 此前只有 promoteAssetFile 记账，upload_image 走本函数不碰 manifest —— 源节点
  // filename 一旦被自愈/重新 promote 改写，旧句柄既不能用 filename 兜底、也无法经
  // manifest 反查到源节点。外链（http/https）没有本地 assetFile，反查靠磁盘 filename
  // 命中，不在此记账。manifest 是自愈加速器，写失败不得让上传本身失败。
  if (asset !== null && registry !== undefined && projectId !== undefined && asset.projectId === projectId) {
    await recordReferenceHandle(registry, projectId, handle, asset.file).catch(() => {})
  }
  return handle
}

/**
 * 外链图片下载（2026-12-16 · R3 `download_image` 的唯一字节入口）。
 *
 * 复用 `assertSafeDownloadUrl`（CR-011 SSRF：拒环回/私网/链路本地/云元数据）与
 * `downloadBytes`（CR-010：32MB 上限 / 4min 超时 / 流式计数）。魔数校验与落盘由调用方做
 * —— 本函数只负责「安全地拿到外部字节」。
 */
export async function downloadExternalImageBytes(url: string, signal?: AbortSignal): Promise<Buffer> {
  await assertSafeDownloadUrl(url)
  return downloadBytes(url, signal, {
    maxBytes: IMAGE_DOWNLOAD_MAX_BYTES,
    timeoutMs: IMAGE_DOWNLOAD_TIMEOUT_MS,
    label: '图片下载',
  })
}

/**
 * 把文件字节上传到素材通道，返回 **asset_id**（迁移方案 B2：api(12).md §6.6 三段式
 * presign → PUT → complete 取代旧 multipart `POST /api/v1/generate/upload`——
 * 旧端点随生成后端 8082 一并退役）。
 *
 * 返回值语义变化：旧版返回服务器文件名，新版返回 DramaServer 资产 ID（B3 起
 * inputs[] 按 asset_id 引用）。出口形状不变（仍是 `(bytes, ext, signal) → string`），
 * video-frames / video-qc / video-style / host-tools 的帧图上传调用点零改动。
 *
 * 三段式引擎与全部护栏（PUT 不带鉴权头 / upload_url 安全校验 / SHA-256 校验 /
 * 429 有界重试）在 `asset-upload.ts` 唯一实现；本函数只负责装配（基址、会话、
 * 安全文件名）与鉴权闸。
 *
 * 鉴权语义变化（新后台强约束）：`/v1/assets/*` **必须**携带 Supabase JWT。开关
 * 开启（Supabase 已配置）时无会话在闸口就拦（CS-AUTH-001，零网络）；开关关闭
 * （本地/测试态）时无会话仍发 presign（token 置空），由服务端 401 打回——
 * 401 在引擎内归一成 CS-AUTH-001，客户端自愈链入口不变。
 */
export async function uploadBytesToDrama(bytes: Uint8Array, ext: string, signal?: AbortSignal): Promise<string> {
  // P2 鉴权闸：与 dramaPost 同口径（未登录先拦，客户端弹登录窗）。
  requireDramaAuth()
  const kind = assetKindFromExtension(ext)
  if (kind === null) {
    throwError('CS-USER-ERR', { message: `不支持的素材类型：.${ext}（仅接受图片/视频/音频）` })
  }
  const session = getAuthSession()
  const token = session?.accessToken ?? ''
  const filename = `ref-${newAssetId().slice(0, 8)}.${ext}`
  return uploadAssetBytes(dramaGenerationClient(), token, bytes, {
    filename,
    kind,
    ...(signal !== undefined ? { signal } : {}),
  })
}

/**
 * 生成面的业务 API 客户端（**每次调用现建**）。DramaClient 无状态（基址 + fetch），
 * 构造成本可忽略；刻意不做模块级缓存——构造时会捕获当时的 global fetch，缓存会
 * 让测试桩（与运行期的 fetch 替换）失效，这正是 upload-endpoint 契约测试钉住的坑。
 */
function dramaGenerationClient(): DramaClient {
  const baseUrl = (runtime().businessApiBase ?? (() => DEFAULT_BUSINESS_API_BASE))().replace(/\/+$/, '')
  return new DramaClient({
    baseUrl,
    // 上传与生成调用不消费设备三元组（设备登记在管理面 sync 里做），占位即可。
    deviceId: () => 'host',
    platform: () => process.platform,
    appVersion: () => '0',
  })
}

/** 生成引擎依赖现取（token 每请求现取——401 自愈链靠 client 刷新后重推）。 */
function businessEngineDeps(): GenerationEngineDeps {
  return { client: dramaGenerationClient(), token: () => getAuthSession()?.accessToken ?? '' }
}

/**
 * 【台账 v2】business 视频记录的完整恢复（Host 启动 watcher 调用）：
 * - intent 占位记录（创建响应丢失）→ 按原 key + 原 body **重放创建**（§6.8 幂等纪律）；
 * - 有 generationId → 从台账 version 游标续 `/poll` 长轮询；
 * - 终态 succeeded → content 下载 → 共享结算落盘（与正常路径同一份
 *   `persistGeneratedAsset`，字段口径不漂移）；其余终态只回写台账。
 */
export async function resumeBusinessGenerationRecord(
  registry: ProjectRegistry,
  record: DramaVideoJobRecord,
): Promise<void> {
  const projectId = record.projectId
  const deps = businessEngineDeps()
  let snapshot: GenerationSnapshot
  if (record.intent !== undefined && !isGenerationId(record.jobId)) {
    const intent = record.intent
    snapshot = await deps.client.createGeneration(
      deps.token(),
      intent.body as CreateGenerationBody,
      intent.key,
      intent.clientRunId,
    )
    await recordGenerationSubmitted(registry, projectId, {
      intentKey: intent.key,
      generationId: snapshot.id,
      version: snapshot.version,
    })
  } else {
    snapshot = await deps.client.pollGeneration(deps.token(), record.jobId, record.version ?? 0, 25)
  }
  const final = await followGeneration(deps, snapshot, {
    timeoutMs: DRAMA_TIMEOUT_MS.video,
    onSnapshot: (s) => { void updateGenerationSnapshot(registry, projectId, s.id, s).catch(() => { /* 台账失败不阻断恢复 */ }) },
  })
  await updateGenerationSnapshot(registry, projectId, final.id, final).catch(() => {})
  if (final.status !== 'succeeded') return
  // 恢复结算也要登记：这条路径的「生成结束」发生在重启之后，账可能刚落下。
  await noteGenerationSettled(undefined, null, final.id, null)
  const media = await downloadBusinessMedia(final, { label: '视频产物（恢复）', video: true })
  let params: GenerateParams
  try {
    params = JSON.parse(record.params) as GenerateParams
  } catch {
    params = { prompt: '' }
  }
  await persistGeneratedAsset({
    registry,
    tool: record.toolName,
    projectId,
    params,
    bytes: media.bytes,
    dramaFilename: final.id,
    generationId: final.id,
    isVideo: true,
    size: sizeForAspectRatio(params.aspectRatio ?? runtime().defaultAspectRatio(), resolutionOf(params, 'video')),
    warnings: [],
  })
  await updateDramaJobStatus(registry, projectId, final.id, 'settled')
}

/**
 * 协议层 ApiError → 工具上下文的 CS 码（调用侧翻译）。401 归一 CS-AUTH-001
 * （登录自愈链入口码）；其余保留 `httpStatus`——参考自愈（isBadReferenceError）
 * 按 400/404/5xx 判定「句柄失效值得一轮重传」，结构化状态码是它的判据。
 */
function businessErrorToGenerationError(tool: string, cause: unknown): Error {
  if (cause instanceof ApiError) {
    if (cause.code === 'unauthenticated' || cause.status === 401) {
      return makeCanvasError('CS-AUTH-001', { detail: `业务 API 拒绝凭据（HTTP ${cause.status}）` })
    }
    return makeCanvasError('CS-GEN-206', {
      safe: sanitizeForUser(`${tool} 生成失败：${cause.message}`),
      detail: `${cause.code}（HTTP ${cause.status}）：${cause.message}`,
      httpStatus: cause.status,
    })
  }
  // 非 ApiError（fetch 的 TypeError 等）= 网络层故障：归一 CS-NET-001（旧 dramaPost
  // 同码——用户拿到「请检查网络」而不是裸 'fetch failed'）。
  const message = cause instanceof Error ? cause.message : String(cause)
  return makeCanvasError('CS-NET-001', { cause: message })
}

/**
 * 业务 API 终态快照的「生成成功」断言：`status !== 'succeeded'` 一律在**下载之前**
 * 按后端错误上抛，绝不交给下游当成「产物结构异常」。
 *
 * 2026-11-23 真机（会话「小道士夜捉红发女鬼」17:08 / 17:28）：DramaServer 对
 * image2videoref2va 跑满 ~15.5 分钟就以 `status=timeout` + `error.deadline_exceeded`
 * 收尾。视频链路当时没有这一步，快照直接进 `downloadBusinessMedia`，而
 * `throwIfResultUnavailable` 只认 failed/expired/succeeded-未 ready，三个分支全不命中
 * ⇒ 落到「无 download_url」被判成 `CS-NET-010`「响应结构异常，不做二次扣费重试」。
 * agent 据此把它当瞬时故障，原样重试同一条 15 分钟任务，连烧两次。
 *
 * 与 CS-GEN-209（客户端预算用完、已主动 cancel）分开：后端自己判死的任务必须给
 * 「减负换参数」的指引（CS-GEN-212），不能让模型原地重试。
 *
 * 同一规则只准一份实现：图像链路、视频链路、恢复结算路径共用本函数。
 */
function assertGenerationSucceeded(final: GenerationSnapshot, label: string): void {
  if (final.status === 'succeeded') return
  const detail = final.error !== null ? `${final.error.code}: ${final.error.message}` : final.status
  if (final.status === 'timeout' || final.error?.code === 'deadline_exceeded') {
    throwError('CS-GEN-212', { label, detail })
  }
  throwError('CS-GEN-206', {
    safe: sanitizeForUser(`${label} 生成未成功（${final.status}）：${detail}`),
    detail: `terminal=${final.status} ${detail}`,
    // P1-5（2026-11-27）：终态标记 —— `isBadReferenceError` 据此永不触发句柄自愈
    // （与创建期带 httpStatus 的 206 区分；那种才是「句柄可能失效」的结构化信号）。
    phase: 'terminal',
  })
}

/** 业务 API 生成的一次产出（产物字节 + generation id 作句柄证据）。 */
interface BusinessGenerationOutcome {
  readonly bytes: Buffer
  /** 终态快照的 generation id（落 `dramaFilename`——新 API 的产物没有可复用服务端文件名）。 */
  readonly generationId: string
  /** 产物扩展名（按 content 端点 MIME 判定，落盘不假 .png）。 */
  readonly ext: string
}

/**
 * 业务 API 生成任务执行（创建 → 轮询到终态 succeeded 快照）。
 * `label` 给了 = 占用生成槽位（媒体生成语义，沿用「整段生成占一槽」；B3-3 换宽度语义）；
 * 不给 = 不占槽（理解/识别轻任务，与 callDramaRaw 同口径）。
 * 幂等键每次现铸：本函数不自动重试 POST（网络重试与自愈换键在调用侧 heal 层做）。
 */
async function runBusinessGenerationTask(opts: {
  tool: string
  model: string
  operation: GenerationOperation
  input?: Record<string, unknown>
  refs?: GenerationRef[]
  timeoutMs: number
  label?: string
  signal?: AbortSignal
  /** 非致命提示汇入调用方的 warnings（报价预估等）。 */
  warnings?: string[]
}): Promise<GenerationSnapshot> {
  const run = async (): Promise<GenerationSnapshot> => {
    // B4 quote 硬闸（拍板 ⑤）：预估 > 可用余额 → 提交前拦截（CS-BILL-002）。
    // 实现收编 `billing-gate.ts` 的 `assertQuoteWithinBalance`（与 video 车道
    // 共用同一份 —— 两处手写比较正是审查 P0-1 点名的漂移源）。G1 余额闸在
    // `wrapStudioToolDefinition` execute 前置已拦（本函数不重复拦）。
    // quote 失败（网络/形状）fail-open 不阻断——最终以创建响应为准（§6.7）。
    // 报价只用 model/operation/input，素材不就绪也可以调（Host 会剔除 inputs）。
    const deps = businessEngineDeps()
    const estimated = await quoteGenerationCost(deps, {
      model: opts.model,
      operation: opts.operation,
      ...(opts.input !== undefined ? { input: opts.input } : {}),
    })
    assertQuoteWithinBalance(estimated)
    let snapshot: GenerationSnapshot
    try {
      snapshot = await createGenerationTask(deps, {
        model: opts.model,
        operation: opts.operation,
        ...(opts.input !== undefined ? { input: opts.input } : {}),
        refs: opts.refs ?? [],
        idempotencyKey: newIdempotencyKey(),
      }, { ...(opts.signal !== undefined ? { signal: opts.signal } : {}) })
    } catch (cause) {
      throw businessErrorToGenerationError(opts.tool, cause)
    }
    // 预估积分随 warnings 回流（结果文本可读）。**先按预估写**：提交这一刻服务端
    // 还没结算，任何「实际」都是编的。生成成功后下面再按流水改写成实扣。
    const estimateNote = estimateCreditNote(estimated)
    if (estimateNote !== null && opts.warnings !== undefined) opts.warnings.push(estimateNote)
    try {
      const final = await followGeneration(deps, snapshot, {
        timeoutMs: opts.timeoutMs,
        ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
      })
      if (final.status !== 'succeeded') {
        // 终态非 succeeded（failed/canceled/timeout）：按后端 error.code/message 上抛，
        // 不下载输出（§7.6）。后端判死（deadline_exceeded）走 CS-GEN-212。
        assertGenerationSucceeded(final, opts.tool)
      }
      // 登记「这笔账迟些要对」：此刻服务端的 commit 多半还没落库，所以这里**不等**
      // （等就是拿生成耗时换一个查不到的号码）。客户端来要实扣时才现查流水。
      // 实扣回填：拿到了就把「预估」那句换成真数（拿不到保留预估，不编造）。
      await noteGenerationSettled(opts.warnings, estimateNote, final.id, estimated)
      return final
    } catch (cause) {
      // 打断（CS-GEN-207）与超时（CS-PROV-014）已是 CS 码，原样透传。
      if (cause instanceof CanvasStudioError) throw cause
      throw businessErrorToGenerationError(opts.tool, cause)
    }
  }
  if (opts.label === undefined) return run()
  // 迁移 B3-3 队列语义：**在途名额**（acquire 于创建前、release 于终态）——视频跑
  // 40 分钟只占一个名额，不再挡其它创建；宽度 = min(maxParallel, 套餐并发上限)。
  const lease = await acquireInFlight(opts.label, opts.signal)
  try {
    return await run()
  } finally {
    lease.release()
  }
}

/** 业务 API 生成的一次产出（产物字节 + generation id 作句柄证据）。 */
interface BusinessGenerationOutcome {
  readonly bytes: Buffer
  /** 终态快照的 generation id（落 `dramaFilename`——新 API 的产物没有可复用服务端文件名）。 */
  readonly generationId: string
  /** 产物扩展名（按 content 端点 MIME 判定，落盘不假 .png）。 */
  readonly ext: string
}

/**
 * 业务 API 图像链路执行：创建 → 轮询到可结算 → 取票直连下载首个二进制输出。
 */
async function runBusinessImage(
  tool: string,
  request: { model: string; operation: GenerationOperation; input: Record<string, unknown>; refs: GenerationRef[] },
  opts: { label: string; signal?: AbortSignal; warnings?: string[] },
): Promise<BusinessGenerationOutcome> {
  const final = await runBusinessGenerationTask({
    tool,
    model: request.model,
    operation: request.operation,
    input: request.input,
    refs: request.refs,
    timeoutMs: DRAMA_TIMEOUT_MS.image,
    label: opts.label,
    ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
    ...(opts.warnings !== undefined ? { warnings: opts.warnings } : {}),
  })
  const deps = businessEngineDeps()
  throwIfResultUnavailable(final, opts.label)
  const output = final.outputs.find((entry) => entry.download_url !== undefined)
  if (output?.download_url === undefined) {
    // succeeded+ready 却没有可下载输出：契约漂移，宁可报结构异常也不静默回退 content。
    throwError('CS-NET-010')
  }
  // 真机实锤（CV-468）：下载链路对较大 PNG 随机截断/混流（同一 generation 每次
  // 下载字节数不同、缺 IEND）——签名票据又给了 size_bytes/checksum 强校验。
  // 落画布前两者都过，失败重试 ×2；仍坏就抛 CS-NET-012，绝不静默落坏图。
  const isPng = output.mime_type === 'image/png'
  const download = () => downloadGenerationOutput(deps, final, output, {
    ...IMAGE_CONTENT_LIMITS,
    ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
  })
  let bytes: Buffer | null = null
  let lastBytes = 0
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await download()
    lastBytes = result.bytes.length
    if (!isGenerationOutputBytesIntact(result.bytes, result.ticket, output.mime_type)) continue
    const trimmed = isPng ? pngValidateAndTrim(result.bytes) : result.bytes
    if (trimmed !== null) {
      bytes = trimmed
      break
    }
  }
  if (bytes === null) throwError('CS-NET-012', { attempts: 3, label: opts.label, bytes: lastBytes })
  return { bytes, generationId: final.id, ext: extensionForMime(output.mime_type) }
}

/** 从终态快照取内联文本输出（image2vl / video2vl；§6.10 文本不调 content 端点）。 */
function textOutputOf(final: GenerationSnapshot): string {
  const text = final.outputs.find((entry) => typeof entry.text === 'string')?.text
  if (text === undefined) throwError('CS-NET-010')
  return text
}

/** 从终态快照取内联 JSON 输出的字符串字段（asr2txt 的 txt / txt_word / txt_segment）。 */
function jsonTextFieldOf(final: GenerationSnapshot, key: string): string {
  const output = final.outputs.find((entry) => typeof (entry as unknown as Record<string, unknown>)[key] === 'string')
  const value = output === undefined ? undefined : (output as unknown as Record<string, string>)[key]
  return typeof value === 'string' ? value : ''
}

/** MIME → 资产扩展名（content 端点不回文件名，按产物 MIME 定落盘扩展名）。 */
function extensionForMime(mime: string): string {
  const table: Record<string, string> = {
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/webm': 'webm',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
  }
  return table[mime.toLowerCase()] ?? 'bin'
}

/**
 * 下载首个二进制输出（音频/视频链路；图片档限长 32MB/4min，视频走 media 档）。
 * 2026-11-23 换代：只有 ready 且带 download_url 的产物可取票；票据
 * size_bytes/checksum + MP4 结构校验失败重试 ×2，抛错发生在落盘与 markJobSettled
 * 之前，坏产物不会进画布、job 不会记结算。
 */
async function downloadBusinessMedia(
  final: GenerationSnapshot,
  opts: { label: string; video?: boolean; signal?: AbortSignal },
): Promise<{ bytes: Buffer; ext: string }> {
  // 下载段的前置不变量：拿到的必须是**生成成功**的终态快照。缺这一步时后端判死
  // 的任务会一路落到下面的「无 download_url」分支，被误报成结构异常（见
  // assertGenerationSucceeded 注释里的真机记录）。本函数也是恢复结算（重启后
  // 续跑）与音频/配音链路的下载入口，故闸设在这里，四个调用点同一份判据。
  assertGenerationSucceeded(final, opts.label)
  throwIfResultUnavailable(final, opts.label)
  const output = final.outputs.find((entry) => entry.download_url !== undefined)
  if (output?.download_url === undefined) throwError('CS-NET-010')
  const deps = businessEngineDeps()
  const download = () => downloadGenerationOutput(deps, final, output, {
    maxBytes: opts.video === true ? MEDIA_DOWNLOAD_MAX_BYTES : IMAGE_DOWNLOAD_MAX_BYTES,
    timeoutMs: opts.video === true ? MEDIA_DOWNLOAD_TIMEOUT_MS : IMAGE_DOWNLOAD_TIMEOUT_MS,
    ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
  })
  let bytes: Buffer | null = null
  let lastBytes = 0
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await download()
    lastBytes = result.bytes.length
    if (!isGenerationOutputBytesIntact(result.bytes, result.ticket, output.mime_type)) continue
    bytes = result.bytes
    break
  }
  if (bytes === null) throwError('CS-NET-012', { attempts: 3, label: opts.label, bytes: lastBytes })
  return { bytes, ext: extensionForMime(output.mime_type) }
}

/**
 * 文件上传（PUT 直传段）的硬上限（毫秒）。不变量同 DRAMA_TIMEOUT_MS：
 * **必须严格小于 LONG_REQUEST_TIMEOUT_MS**(1800s)，否则传输层会先于本超时触发、
 * 报错误导。常量与实现都收在 `asset-upload.ts`（三段式唯一实现），这里按既有
 * import 路径再出口（`tests/long-request.test.mjs` 的不变量断言不搬家）。
 */
export { ASSET_PUT_TIMEOUT_MS as UPLOAD_TIMEOUT_MS } from './asset-upload.js'

/** 同源资产 url → `<projectId>/<assetFile>` 键（null = 非画布资产 url）；文件段走 `asset-path.ts` 唯一判据。 */
export function assetKeyFromUrl(url: string): string | null {
  const [, projectId = '', file = ''] = /^\/canvas-studio\/assets\/([^/]+)\/([^/]+)$/u.exec(url) ?? []
  return projectId !== '' && !projectId.includes('..') && isAssetFileName(file) ? `${projectId}/${file}` : null
}

/**
 * 2026-09-05 体验优化：Drama 上传与发送解耦后的「后台提升」通道。同一磁盘资产
 * （projectId/assetFile）的并发提升合并为一次网络上传（in-flight 去重）——后台
 * 预热与 @ref 惰性兜底同时触发时不会重复上传。
 */
const promoteInflight = new Map<string, Promise<string>>()

/**
 * CV-242：参考句柄 → 本地资产文件的落盘映射（`<项目>/assets/reference-manifest.json`）。
 *
 * 为什么需要：`healReferenceFilename` 靠「按 filename 反查画布节点」定位本地资产重传，
 * 但节点可能已被用户删除（删除只改画布内存态，磁盘 asset 仍在，见 BUG-005）——反查
 * 不中就只剩原始 500。`promoteAssetFile` 是「本地资产 → Drama 句柄」的唯一入口，在
 * 这里顺手记账，heal 就多一条不依赖画布的自愈路径。
 *
 * 放 assets/（registry 对外暴露的最深目录，真实类与全部测试桩都有 assetsDir）；
 * 写入经模块级串行队列（manifest 极小，全局一条链足够）；文件缺失/损坏按空表起底，
 * 旧项目天然兼容（查不到 → heal 走原路径报错）。
 */
interface ReferenceManifest {
  /** v2 起增加 `assetIds`（file → asset_id 反向缓存，业务 API 句柄可复用）。 */
  version: 1 | 2
  handles: Record<string, string>
  /** B3-2 迁移新增：本地资产文件 → 最近一次上传的 asset_id（resolveRefFilenames 复用，免重复上传）。 */
  assetIds?: Record<string, string>
}

function referenceManifestFile(registry: ProjectRegistry, projectId: string): string {
  return join(registry.assetsDir(projectId), 'reference-manifest.json')
}

/** manifest 读改写串行链：同进程内绝不并发撕档。 */
let manifestQueue: Promise<unknown> = Promise.resolve()

async function recordReferenceHandle(
  registry: ProjectRegistry,
  projectId: string,
  handle: string,
  assetFile: string,
): Promise<void> {
  const run = manifestQueue.then(async () => {
    const file = referenceManifestFile(registry, projectId)
    let manifest: ReferenceManifest = { version: 2, handles: {} }
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as ReferenceManifest
      if (parsed !== null && typeof parsed === 'object'
        && parsed.handles !== null && typeof parsed.handles === 'object') {
        manifest = {
          version: 2,
          handles: parsed.handles,
          ...(parsed.assetIds !== null && typeof parsed.assetIds === 'object' ? { assetIds: parsed.assetIds } : {}),
        }
      }
    } catch {
      // 缺失/损坏按空表起底——映射是自愈加速器，不是事实源，丢了可重新积累。
    }
    if (manifest.handles[handle] === assetFile
      && manifest.assetIds?.[assetFile] === handle) return
    manifest.handles[handle] = assetFile
    // B3-2：反向缓存（file → 最近一次上传的 asset_id）——resolveRefFilenames
    // 复用句柄免重复上传；自愈（fresh）重传后覆盖为新 asset_id。
    manifest.assetIds = { ...(manifest.assetIds ?? {}), [assetFile]: handle }
    // AR-03：队列防并发撕档，原子写防「写一半进程没了」——半截 JSON 读回即空表，
    // 虽可自愈但会白白丢一批句柄映射。与 canvas / 注册表同口径。
    await writeFileAtomic(file, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
  })
  manifestQueue = run.catch(() => {})
  return run
}

/**
 * D4 配套（2026-12-24）：原地覆写同名资产后，作废其在参考句柄 manifest 中的反查缓存。
 *
 * `assetIds[file]` 指向的是**旧内容**上传得到的后端 asset_id（服务端按内容存证）。
 * 同名覆写换了字节后若不清它，后续 `@ref` / `refaudio` 仍会 promote 出旧句柄，
 * 克隆到被覆盖前的旧音频；下次引用会重新上传当前文件并写回新句柄。
 */
export async function forgetPromotedAssetFile(
  registry: ProjectRegistry,
  projectId: string,
  assetFile: string,
): Promise<void> {
  const run = manifestQueue.then(async () => {
    const file = referenceManifestFile(registry, projectId)
    let manifest: ReferenceManifest
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as ReferenceManifest
      if (parsed === null || typeof parsed !== 'object'
        || parsed.handles === null || typeof parsed.handles !== 'object') return
      manifest = {
        version: 2,
        handles: { ...parsed.handles },
        ...(parsed.assetIds !== null && typeof parsed.assetIds === 'object' ? { assetIds: { ...parsed.assetIds } } : {}),
      }
    } catch {
      return
    }
    let changed = false
    if (manifest.assetIds !== undefined && manifest.assetIds[assetFile] !== undefined) {
      delete manifest.assetIds[assetFile]
      changed = true
    }
    for (const [handle, targetFile] of Object.entries(manifest.handles)) {
      if (targetFile === assetFile) {
        delete manifest.handles[handle]
        changed = true
      }
    }
    if (!changed) return
    await writeFileAtomic(file, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
  })
  manifestQueue = run.catch(() => {})
  return run
}

async function lookupReferenceAssetFile(
  registry: ProjectRegistry,
  projectId: string,
  handle: string,
): Promise<string | null> {
  try {
    const parsed = JSON.parse(await readFile(referenceManifestFile(registry, projectId), 'utf8')) as ReferenceManifest
    const assetFile = parsed?.handles?.[handle]
    return typeof assetFile === 'string' && assetFile.length > 0 ? assetFile : null
  } catch {
    return null
  }
}

/**
 * 【B3-2】反向缓存读取：本地资产文件 → 最近一次上传的 asset_id。
 * 业务 API 的 asset 服务端稳定（ready 且未过期即可复用），同一文件的重复引用
 * 不必重传。自愈（fresh）路径绕过本缓存——缓存里的 id 刚在服务端 404 过。
 */
async function lookupCachedAssetId(
  registry: ProjectRegistry,
  projectId: string,
  assetFile: string,
): Promise<string | null> {
  try {
    const parsed = JSON.parse(await readFile(referenceManifestFile(registry, projectId), 'utf8')) as ReferenceManifest
    const assetId = parsed?.assetIds?.[assetFile]
    return typeof assetId === 'string' && assetId.length > 0 ? assetId : null
  } catch {
    return null
  }
}

/**
 * CV-243：manifest 读改写（经模块级串行队列）。`asset-gc.ts` 的剪枝复用同一条
 * 队列——避免与 promote 记账并发时互相撕档。
 *
 * @param keepFile - 返回 `true` 的 assetFile 条目保留；`false` 的剪掉。
 */
export async function pruneReferenceManifest(
  registry: ProjectRegistry,
  projectId: string,
  keepFile: (assetFile: string) => boolean,
): Promise<void> {
  const run = manifestQueue.then(async () => {
    const file = referenceManifestFile(registry, projectId)
    let manifest: ReferenceManifest
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as ReferenceManifest
      if (parsed !== null && typeof parsed === 'object'
        && parsed.handles !== null && typeof parsed.handles === 'object') {
        manifest = { version: 1, handles: parsed.handles }
      } else {
        return
      }
    } catch {
      return // 缺失/损坏：无可剪枝
    }
    const nextHandles: Record<string, string> = {}
    let changed = false
    for (const [handle, assetFile] of Object.entries(manifest.handles)) {
      if (keepFile(assetFile)) nextHandles[handle] = assetFile
      else changed = true
    }
    const nextAssetIds: Record<string, string> = {}
    for (const [assetFile, assetId] of Object.entries(manifest.assetIds ?? {})) {
      if (keepFile(assetFile)) nextAssetIds[assetFile] = assetId
      else changed = true
    }
    if (!changed) return
    await writeFileAtomic(
      file,
      `${JSON.stringify({ version: 2 as const, handles: nextHandles, assetIds: nextAssetIds }, null, 2)}\n`,
      { mode: 0o600, dirMode: 0o700 },
    )
  })
  manifestQueue = run.catch(() => {})
  return run
}

/**
 * 把已落盘的项目资产（assets/<assetFile>）上传到 Drama 拿服务器 filename。
 * 只做网络上传（读盘 + uploadBytesToDrama），不写画布——回写由调用方负责
 * （host-tools 惰性兜底 / 客户端后台回填各有自己的持久化时序）。
 */
export async function promoteAssetFile(
  registry: ProjectRegistry,
  projectId: string,
  assetFile: string,
  signal?: AbortSignal,
  opts: { fresh?: boolean } = {},
): Promise<string> {
  // CR-01/CR-02：防路径穿越的统一准入点（`assetFile` 必须是由 Host 生成的纯文件名）。
  const rootPath = resolveAssetPathIn(registry.assetsDir(projectId), assetFile)
  const key = `${projectId}/${assetFile}`
  const inflight = promoteInflight.get(key)
  if (inflight !== undefined) return inflight
  const pending = (async () => {
    const project = (await registry.list()).find((entry) => entry.id === projectId)
    if (!project) throwError('CS-PROJ-001', { id: projectId })
    // B3-2：反向缓存快路径——同一文件的 asset_id 服务端稳定（ready 未过期即可复用），
    // 重复引用不重传（presign+complete 有 30 次/分钟配额，视频重传尤其浪费）。
    // `fresh: true`（自愈）绕过——缓存里的 id 刚在服务端 404/失效过，必须重传换新。
    if (opts.fresh !== true) {
      const cached = await lookupCachedAssetId(registry, projectId, assetFile)
      if (cached !== null) return cached
    }
    // TODO(P1-2 遗留): 这里仍把整份资产 readFile 进内存再上传；512MB 视频会整包
    // 占堆。后续参考 `saveLocalAssetFromFile` / `receiveUploadToTemp` 的流式思路，
    // 让上传层接受文件路径并边读边传，避免整包 Buffer。
    let bytes: Buffer
    try {
      bytes = await readFile(rootPath)
    } catch (error) {
      // CV-243：根目录 miss → 回收站兜底。删除节点的文件会移入 `.trash/`，
      // 若用户马上 undo（节点带着原 url 回来）并再引用，从这里仍能读到字节
      // 完成重传自愈——文件生命周期由 asset-gc.ts 统一管理，这里只读。
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      bytes = await readFile(join(registry.assetsDir(projectId), ASSET_TRASH_DIR, assetFile))
    }
    const ext = assetFile.includes('.') ? (assetFile.split('.').pop() ?? 'png') : 'png'
    const filename = await uploadBytesToDrama(bytes, ext, signal)
    // CV-242：记账「句柄 → 本地资产」，供 heal 在节点被删后仍能反查重传。
    await recordReferenceHandle(registry, projectId, filename, assetFile)
    return filename
  })()
  promoteInflight.set(key, pending)
  try {
    return await pending
  } finally {
    // 结算后摘除：后续调用以画布里的 filename 为准；仍缺失则重新上传。
    promoteInflight.delete(key)
  }
}

/**
 * CV-155：参考名自愈 —— 把「按 filename 反查画布节点 → 从本地资产重传 → 回写节点
 * filename → 返回新句柄」这条确定性修复路径抽成**单一实现**。
 *
 * 为什么需要：`ref-*` 句柄是后端 `temp/` 里的临时文件，后端重启清存储后「名字还在、
 * 文件没了」；更常见的是**产物名**（`img_*` / `z-image_*`）根本不能被带文件端点消费
 * （见 `isDramaProductName`）——两种情形后端都只报笼统的 500。而本地资产还在盘上，
 * 重传一次即可修复，不必依赖模型自觉。
 *
 * 覆盖范围：`runGeneration` 自有一套（要处理多个 filename + sourceUrls 兜底），
 * 这里覆盖它之外的带图入口 —— `analyzeImage`（`image2vl` / `qc_shot` 共用）与
 * `generateCharacterSheet`。**analyzeImage 此前直连 callDramaRaw、没有任何自愈**，
 * 而 `qc_shot` 的输入恒为「刚生成的产物名」→ 该工具在当前实现下结构性 0 成功。
 *
 * 返回新 filename；反查不中 / 节点没有本地资产 / 上传失败一律返回 **null**，
 * 由调用方保留并抛出**原始错误**（不掩盖真因）。
 *
 * 匹配不限于 `filename` 字段：也认节点的本地资产文件名（`url` 末段）—— 实测
 * Agent 会把画布上的资产文件名当 filename 传进来（`bb465e619602.png` 一类）。
 */
export async function healReferenceFilename(
  registry: ProjectRegistry,
  projectId: string,
  filename: string,
  signal?: AbortSignal,
  opts: { fresh?: boolean } = {},
): Promise<string | null> {
  try {
    const doc = await registry.readCanvas(projectId)
    const node = doc.nodes.find((entry) => entry.filename === filename
      || (entry.url !== undefined && entry.url.split('/').pop() === filename))
    const file = node?.url?.split('/').pop()
    if (node === undefined || file === undefined || file.length === 0) {
      // CV-242：画布反查不中（节点已被删除 / 句柄本就无锚点）→ 落盘映射兜底。
      // 映射由 promoteAssetFile 成功时记账；查得到磁盘文件就重传换新句柄返回
      //（调用方换名重试），查不到返回 null，调用方抛原始错误（不掩盖真因）。
      const mapped = await lookupReferenceAssetFile(registry, projectId, filename)
      if (mapped === null) return null
      return await promoteAssetFile(registry, projectId, mapped, signal, opts)
    }
    const fresh = await promoteAssetFile(registry, projectId, file, signal, opts)
    await registry.writeCanvas(projectId, doc.nodes.map((entry) => (entry.id === node.id ? { ...entry, filename: fresh } : entry)))
    return fresh
  } catch {
    return null
  }
}

/**
 * 两段式上传的快速段（CV-241）：只做「白名单校验 + base64 校验 + 项目 assets
 * 落盘」，**不上传 Drama、不同步 promote**。返回同源 url 与磁盘文件名；后端
 * 提升由消费侧惰性兜底（`host-tools` 的 `resolveRefFilenames`）或显式
 * `/canvas-studio/promote` 接力 —— 上传路径永不阻塞在公网往返上（§5.4）。
 *
 * 扩展名白名单与 `classifyFile` 同源（`media-extension.ts`）；**未知扩展名直接
 * 拒绝**，不再静默回退 `.png`（假 png 会让全链路 Content-Type / 播放器错位）。
 */
export async function saveLocalAsset(
  registry: ProjectRegistry,
  projectId: string,
  name: string,
  dataBase64: string,
): Promise<{ url: string; assetFile: string }> {
  if (typeof dataBase64 !== 'string' || dataBase64.length === 0) {
    throwError('CS-USER-ERR', { message: 'dataBase64 不能为空' })
  }
  let bytes: Buffer
  try {
    // CR-015：Buffer.from 对非法 base64 不抛错（`@@!!` 也能解出字节）——用
    // 字符集+填充+round-trip 严格校验，无效 base64 直接拒绝而非以损坏字节写盘。
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64) || dataBase64.length % 4 !== 0) {
      throwError('CS-USER-ERR', { message: '上传的 base64 数据无效，请确认编码正确', detail: 'not strict base64' })
    }
    bytes = Buffer.from(dataBase64, 'base64')
    if (bytes.length === 0 || bytes.toString('base64') !== dataBase64) {
      throwError('CS-USER-ERR', { message: '上传的 base64 数据无效，请确认编码正确', detail: 'round-trip mismatch' })
    }
  } catch {
    throwError('CS-USER-ERR', { message: '上传的 base64 数据无效，请确认编码正确', detail: 'invalid base64' })
  }
  return saveLocalAssetBytes(registry, projectId, name, bytes)
}

/**
 * 本地资产落盘的公共前置：项目存在 + 白名单分类 + 落盘目录与后缀（bytes / file
 * 两条入口共用，防口径漂移）。**不建目录、不取文件名**——内容校验（空文件等）
 * 由调用方先做完再落盘。
 */
async function resolveLocalAssetTarget(
  registry: ProjectRegistry,
  projectId: string,
  name: string,
): Promise<{ directory: string; ext: string }> {
  const project = (await registry.list()).find((entry) => entry.id === projectId)
  if (!project) throwError('CS-PROJ-001', { id: projectId })
  const kind = classifyFile(name)
  if (kind === null) {
    throwError('CS-USER-ERR', {
      message: `不支持的文件类型：${name}（仅支持图片 / 视频 / 音频 / 文本）`,
      detail: 'unknown extension',
    })
  }
  // classifyFile 已确认在白名单内；extensionOf 输出小写含点，去掉点作落盘后缀。
  return { directory: registry.assetsDir(projectId), ext: extensionOf(name).slice(1) }
}

/**
 * 原始字节快速段（CV-241 Step 2 `/upload-media`）：与 `saveLocalAsset` 同一套
 * 白名单 + 落盘，只是不经 base64 —— octet-stream 直传避免 4/3 膨胀与
 * `readJson` 的 16MB JSON 天花板。同样**不 promote**。
 */
export async function saveLocalAssetBytes(
  registry: ProjectRegistry,
  projectId: string,
  name: string,
  bytes: Uint8Array,
): Promise<{ url: string; assetFile: string }> {
  const { directory, ext } = await resolveLocalAssetTarget(registry, projectId, name)
  if (bytes.length === 0) {
    throwError('CS-USER-ERR', { message: '上传内容为空，请重新选择文件', detail: 'empty body' })
  }

  const assetId = newAssetId()
  const file = `${assetId}.${ext}`
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, file), bytes)
  // CV-246：上传产物入历史账（失败不阻断上传主流程）。
  await recordAssetHistory(registry, projectId, { file, tool: 'upload', size: bytes.length }).catch(() => {})
  return { url: `/canvas-studio/assets/${projectId}/${file}`, assetFile: file }
}

/**
 * 文件流式落盘段（P1-2）：与 `saveLocalAssetBytes` 同一套项目/白名单/命名/
 * 资产历史，但从源文件直接复制，不把整文件读进内存（512MB 成片登记不再瞬时
 * 占 ~1GB）。支持 CoW 的文件系统上 `COPYFILE_FICLONE` 为克隆（零额外磁盘
 * 拷贝），不支持时自动回落普通复制。源文件保持不动，由调用方负责清理。
 */
export async function saveLocalAssetFromFile(
  registry: ProjectRegistry,
  projectId: string,
  name: string,
  sourcePath: string,
): Promise<{ url: string; assetFile: string }> {
  const { directory, ext } = await resolveLocalAssetTarget(registry, projectId, name)
  const info = await stat(sourcePath).catch(() => null)
  if (info === null) {
    throwError('CS-USER-ERR', { message: `源文件不存在或不可读：${sourcePath}`, detail: 'source stat failed' })
  }
  if (!info.isFile()) {
    throwError('CS-USER-ERR', { message: `源路径不是普通文件：${sourcePath}`, detail: 'not a regular file' })
  }
  if (info.size === 0) {
    throwError('CS-USER-ERR', { message: '上传内容为空，请重新选择文件', detail: 'empty source' })
  }

  const assetId = newAssetId()
  const file = `${assetId}.${ext}`
  const target = join(directory, file)
  await mkdir(directory, { recursive: true })
  try {
    await copyFile(sourcePath, target, fsConstants.COPYFILE_FICLONE)
  } catch (cause) {
    await rm(target, { force: true }).catch(() => undefined)
    throw cause
  }
  // CV-246：上传产物入历史账（失败不阻断上传主流程）；size 取源文件 stat 真值。
  await recordAssetHistory(registry, projectId, { file, tool: 'upload', size: info.size }).catch(() => {})
  return { url: `/canvas-studio/assets/${projectId}/${file}`, assetFile: file }
}

/** 统一解析失败响应：优先结构化字段，否则带出响应体片段（便于定位 500 真因）。 */
/**
 * 生成类型的中文标签 —— 队列快照里给人看的那个词（CV-220）。
 *
 * 从 `endpoint` 派生，而不是让 6 个调用点各传一个字符串：各传一份必然分叉，
 * 而且新增端点时会静默漏标。`tests/generate-queue.test.mjs` 有一条守卫遍历
 * `DRAMA_ENDPOINTS` 里所有**生成**端点，断言没有一个落到兜底值。
 */
export function generationLabelOf(endpoint: string): string {
  if (endpoint === DRAMA_ENDPOINTS.videoFl2va || endpoint === DRAMA_ENDPOINTS.videoRef2va) return '视频生成'
  if (endpoint === DRAMA_ENDPOINTS.image2fix) return '图内文字修复'
  if (endpoint === DRAMA_ENDPOINTS.character) return '角色四视图'
  if (endpoint === DRAMA_ENDPOINTS.txt2audio) return '音乐生成'
  if (endpoint === DRAMA_ENDPOINTS.txt2imageWithtxt) return '文字生图'
  if (endpoint === DRAMA_ENDPOINTS.txt2image || endpoint === DRAMA_ENDPOINTS.image2image) {
    return '图片生成'
  }
  return '生成'
}

/**
 * 判断错误是否由「参考图 filename 失效」导致（触发重新上传容错）。
 *
 * CV-238：**结构化优先** —— 生成请求的非 2xx 响应会以 `CS-GEN-206` 抛出，并把 HTTP
 * 状态码带在 `params.httpStatus` 上；按状态码判定（400 / 404 / 5xx = 参考文件可能
 * 失效，值得一轮重传换句柄；**422 除外**——那是参数校验错误（字段缺失/类型错），
 * 重传救不了）。为什么不能只靠消息正则：0.5.0 后端把「参考文件不存在」包成
 * **502 + body detail**（“请求失败: 400 Client Error: Bad Request for url: …”），
 * `describeError` 用 detail 替换默认文案后，消息里既没有「HTTP 502」也没有
 * 「HTTP 400」——正则全部失配，自愈被跳过（2026-09-24 会话 21 连败的放大器）。
 *
 * 「Internal Server Error / HTTP 500」等消息字样保留为**兜底**：只有没有结构化
 * 状态码的错误（上传失败等）才走正则。误判的代价只是多一次重传 + 一次重试，
 * 重试仍失败时抛出的仍是原始错误——两个方向都安全。
 */
/**
 * 「已过创建阶段」的错误码：任务已经建好、失败发生在轮询终态或产物下载，
 * 与参考句柄无关。句柄自愈（`isBadReferenceError`）必须放过它们。
 */
const POST_CREATE_ERROR_CODES = new Set([
  'CS-GEN-206', // 终态 failed/canceled 的通用包装（message 内嵌服务端 error.message，兜底正则命中率高）——P1-5（2026-11-27 审查）：2026-11-23 修复漏了它，句柄自愈会把「生成失败」改写成「素材失效」再白跑一轮
  'CS-GEN-209', // 客户端预算用完（已 cancel）
  'CS-GEN-210', // result_status=failed（服务端归档失败）
  'CS-GEN-211', // result_status=expired
  'CS-GEN-212', // 后端判定超时（deadline_exceeded）
  'CS-NET-010', // 终态不可下载 / 响应结构异常
  'CS-NET-012', // 产物字节不完整
])

/**
 * 「这是参考句柄失效吗」判定（导出供单测：P1-5 的反例必须能钉住）。
 */
export function isBadReferenceError(e: unknown): boolean {
  if (!(e instanceof Error)) return false
  const csError = e instanceof CanvasStudioError ? e : null
  // 判序（P1-5 修正，2026-11-27）——关键是区分**创建期**与**创建后**的同名 206：
  //
  // ① `phase:'terminal'`（`assertGenerationSucceeded` 的 206 打的标）⇒ 永不自愈：
  //    任务已经建好、失败在轮询终态，重传句柄救不了，按文案猜会把码改写掉
  //    （212 事件：「后端超时」被说成「素材失效」，模型照着重传素材）。
  // ② `httpStatus`（`businessErrorToGenerationError` 的 206 = **创建期**非 2xx 响应）
  //    ⇒ 按状态判（CV-238 结构化优先）：400 / 404 / 5xx = 句柄可能失效，值得一轮重传。
  //    这是设计语义 —— 曾把 206 一刀切进排除集，创建期 500 的自愈全灭（回归红 7 条）。
  // ③ 其余创建后包装码（209/210/211/212/NET-010/012，天然无 httpStatus）⇒ 排除。
  // ④ 最后才按文案兜底正则猜（老裸 Error / 无码错误）。
  if (csError?.params?.phase === 'terminal') return false
  const status = csError?.params?.httpStatus
  if (typeof status === 'number') {
    return status === 400 || status === 404 || status >= 500
  }
  if (csError !== null && POST_CREATE_ERROR_CODES.has(csError.code)) return false
  return /HTTP 400|HTTP 404|HTTP 5\d\d|not (found|exist)|file (not|doesn')|invalid|no (such|file)|internal server error|参考图|filename|image.*(missing|not)/i.test(e.message)
}

/**
 * CV-155：判断文件名是否是 Drama 后端的**产物名**（生成结果的服务器文件名）。
 *
 * 后端有两类文件名，**可消费性完全不同**：
 * - `ref-<uuid8>.<ext>`：**上传句柄**，落在后端 `temp/`，可作带文件端点的入参；
 * - `img_01287_.png` / `z-image_00852_.png`：**产物名**，只在产物下载通道有效，
 *   拿去当 `image` / `filename(s)` 入参会**约 0.1 秒内 500**（后端把「文件不存在」
 *   与「服务端错误」统一报成笼统的 `Internal Server Error`，看不出真因）。
 *
 * 判据取产物名共有的「计数器段」形态（ComfyUI 工作流 `prefix_%0Nd_` 约定）：
 * 要求「下划线 + 4 位以上数字」，`ref-<8hex>` 这类句柄天然不含该形态，不会误伤。
 * 有意取窄：漏判由 `healReferenceFilename` 的失败自愈兜底。⚠️ 不要信「误判两个方向
 * 都安全」的旧话（原注释如此，已被 212 事件证伪）——误判进自愈的代价是多跑一轮
 * 必败任务，且兜底正则会把终态错误码改写成「素材失效」（见 `isBadReferenceError`）。
 *
 * 纯函数，供落盘前的主动换名与单测使用。
 */
export function isDramaProductName(filename: string): boolean {
  return /_\d{4,}_?\.[A-Za-z0-9]+$/u.test(filename)
}

/**
 * CV-238：判断一个裸字符串是否「长得像画布节点 id」——2026-09-24 会话事故的形态：
 * 模型把生成结果的资产 URL basename（= 节点 id，如 `3fec15c4-1324-4538-…`）当成
 * Drama filename 传给带文件端点。这类值既不是 `@ref`（Host 不解析）、也不是
 * `ref-*` 句柄，原样穿透到后端只会得到不可行动的 502（且当时的错误形态让自愈
 * 判据失配）⇒ 必须在发请求**之前**按形态拦下，报错直接教模型正确取法。
 *
 * 判据：basename 去掉扩展名后是标准 UUID（8-4-4-4-12 hex）。真实句柄是
 * `ref-<8hex>.<ext>`、产物名带计数器段，都不会命中；画布本地产物**恰好**以
 * 节点 id 命名（assetId = 节点 id），所以它本来就属于「不该当 Drama 句柄传」的值。
 *
 * 纯函数，供 `resolveRefValue` 的前置校验与单测使用。
 */
export function looksLikeCanvasNodeId(value: string): boolean {
  const basename = value.split('/').pop() ?? value
  const stem = basename.replace(/\.[A-Za-z0-9]+$/, '')
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stem)
}

/**
 * 从 PNG 字节解析真实像素（IHDR：宽高在固定偏移 16/20，大端）。
 *
 * **用于「手里已有字节、但必须知道真实分辨率」的两处**：
 * - `image_fix`（CV-202）：image2fix 端点不收 width/height，产物尺寸跟随输入图 ——
 *   image_generate 那条「声明 = 真实」（P0-c 探针）的前提在这里不成立，落盘必须实测。
 * - `character_sheet`（CV-229）：四视图拼图的分辨率只有下载完才知道，此前一律写占位
 *   尺寸、指望客户端校正兜回来（实测未落地，定妆照卡一直偏小）。
 *
 * 产物都是 PNG，直接解析头部零开销（不走 ffmpeg 探测）。非 PNG（magic 不符 / 字节
 * 过短 / 尺寸非法）返回 null，调用方回退档位声明值或占位尺寸
 * （与视频侧探测失败的处置同型，不另报 warning）。
 *
 * 纯函数，单测直连。
 */
export function pngSizeOf(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null
  const width = (bytes[16]! << 24) | (bytes[17]! << 16) | (bytes[18]! << 8) | bytes[19]!
  const height = (bytes[20]! << 24) | (bytes[21]! << 16) | (bytes[22]! << 8) | bytes[23]!
  if (width <= 0 || height <= 0) return null
  return { width, height }
}

/**
 * 生成工具名 → 画布操作类型（边颜色/标签的语义来源）。
 *
 * **DD-09 修复：图片产物的「定妆 / 关键帧」分野靠 `shotRefs`（`params.shotNodeIds`）。**
 *
 * 过去 `image_generate` 无脑返回 `text-to-image`，而 `text-to-image` 属关键帧段
 * —— 于是 Look 采集的基调样张、第 5 步的定妆照、第 5 步的场景概念图**全部冒充
 * 关键帧**，真正的「定妆」段永远是空的（实测：样张 14:20 出、剧本 14:22 才写，
 * 轨道已经把自己算成关键帧）。
 *
 * 判据取 `shotNodeIds` 而不是新增工具参数：**绑定到「某一镜」的图才是关键帧**，
 * 这是逐镜出图（标准工作流第 6 步）无论如何都要传的绑定键，模型忘传时最多把
 * 那张图算成「定妆」（而忘传 shotRefs 本来就意味着它没连到分镜卡，画布上也
 * 认不出它是哪一镜的产物）。
 */
export function operationTypeOf(tool: string, params: GenerateParams): StudioCanvasOperationType {
  const shotBound = (params.shotNodeIds?.length ?? 0) > 0
  if (tool === 'image_generate') {
    if (!shotBound) return 'look'
    return params.filename !== undefined ? 'image-to-image' : 'text-to-image'
  }
  if (tool === 'image_generate_withtxt') {
    // CV-270：纯文生（无参考图槽位）—— 绑镜 = 关键帧段，不绑 = Look 样张段。
    return shotBound ? 'text-to-image' : 'look'
  }
  if (tool === 'character_generate') return shotBound ? 'text-to-image' : 'character-sheet'
  if (tool === 'image_fix') return 'image-to-image'
  if (tool === 'video_generate') return 'image-to-video'
  if (tool === 'video_composite') return 'mkr-video'
  return 'import'
}

/** 把生成参数序列化为 generationPrompt（节点重试时原样重放；retryOf 不入档）。 */
export function generationPromptOf(params: GenerateParams): string {
  const { retryOf: _retryOf, ...rest } = params
  return JSON.stringify(rest)
}

/**
 * REQ-043 写口①（2026-12-24）：视频节点**首次生成落盘**时，把所属分镜卡的母语原文
 * 同批落成 `params.brief` 快照 —— 与客户端「从分镜载入」同一份 `snapshotBriefFromCard`
 * （卡面反解，不读 storyboard.json、不调模型）。
 *
 * - 本次英文就是 agent 按这张卡写的 prompt ⇒ `withBrief` 把 `syncedRev` 设成当前
 *   `briefRev`（视为已同步），`isBriefStale` 为 false；
 * - 无分镜卡 / 卡面反解不出（不是分镜卡）/ 参数不可解析 ⇒ **原样返回**，不落 brief
 *   （节点仍走 legacy 英文层，不猜）；
 * - 只在**新节点分支**调用：重试分支不重抓，否则会把用户改过的母语 brief 冲回卡面原文。
 */
export function attachBriefSnapshot(
  generationPrompt: string,
  shotCard: { readonly id: string; readonly text?: string | undefined } | undefined,
): string {
  if (shotCard?.text === undefined) return generationPrompt
  const snapshot = snapshotBriefFromCard(shotCard.text, shotCard.id)
  if (snapshot === null) return generationPrompt
  return withBrief(generationPrompt, snapshot) ?? generationPrompt
}

/**
 * 对 generationPrompt（JSON 串）做**精确值替换**：只替换「整个字符串值」命中的
 * 旧句柄 / 旧 URL，不做全局子串替换（后端句柄形如 `ref-*.png` / `img_*.png`，
 * 子串替换在名字互为前缀时会互相误伤）。JSON 解析失败时原样返回（宽容旧数据），
 * 无命中时原串返回（不重排序化键序）。
 *
 * 两个消费方**必须共用这一份**，否则三份记录（实际提交 / 详情读数 / 血缘连线）
 * 再度漂移（A-1 复核 2026-10-02）：
 * - **A-1 路径 A**：自愈换名重试成功后，落卡的 generationPrompt 与血缘反查要用
 *   新句柄——否则详情抽屉显示「已断链」、连线缺失，而实际提交用的是新句柄；
 * - **C-10**：节点原地重写（重试）换了 filename / url 后，引用它的其他节点的
 *   generationPrompt 同步改写，否则断链（CV-055「下游过时」先修「断」再谈标记）。
 */
export function replaceValuesInPromptJson(raw: string, replacements: ReadonlyMap<string, string> | undefined): string
export function replaceValuesInPromptJson(raw: string | undefined, replacements: ReadonlyMap<string, string> | undefined): string | undefined
export function replaceValuesInPromptJson(
  raw: string | undefined,
  replacements: ReadonlyMap<string, string> | undefined,
): string | undefined {
  if (raw === undefined || replacements === undefined || replacements.size === 0) return raw
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return raw
  }
  let changed = false
  const visit = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const next = replacements.get(value)
      if (next === undefined) return value
      changed = true
      return next
    }
    if (Array.isArray(value)) return value.map(visit)
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [key, inner] of Object.entries(value)) out[key] = visit(inner)
      return out
    }
    return value
  }
  const next = visit(parsed)
  return changed ? JSON.stringify(next) : raw
}

/**
 * B-4（2026-10-03）：「彻底删除」的**解引用**改写——与 replaceValuesInPromptJson
 * 同族但语义是「移除」：`filenames` 数组里的命中值**删元素**（重放语义退化为
 * 「少一张参考」的合法请求，置空会把空串打给后端）；标量 `filename`（首帧位）
 * 替换为 `[已删除:<值>]` 标记——「首帧没了」不得静默降级成文生视频，重放时
 * 得到指名道姓的失败。JSON 解析失败原样返回（宽容旧数据）。
 */
export function unlinkValuesInPromptJson(
  raw: string | undefined,
  values: ReadonlySet<string>,
): string | undefined {
  if (raw === undefined || values.size === 0) return raw
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return raw
  }
  let changed = false
  const visit = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (!values.has(value)) return value
      changed = true
      return `[已删除:${value}]`
    }
    if (Array.isArray(value)) {
      const kept: unknown[] = []
      for (const entry of value) {
        if (typeof entry === 'string' && values.has(entry)) {
          changed = true
          continue
        }
        kept.push(visit(entry))
      }
      return kept
    }
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [key, inner] of Object.entries(value)) out[key] = visit(inner)
      return out
    }
    return value
  }
  const next = visit(parsed)
  return changed ? JSON.stringify(next) : raw
}

/**
 * B-4：从 reference-manifest（CV-242）收集指向指定资产文件的**全部历史句柄**。
 * 自愈/覆盖换名会让 prompt 里存着旧句柄——解引用必须按 manifest 全历史取数，
 * 否则改写只命中最新一版。
 */
export async function handlesOfAssetFile(
  registry: ProjectRegistry,
  projectId: string,
  assetFile: string,
): Promise<string[]> {
  try {
    const parsed = JSON.parse(await readFile(referenceManifestFile(registry, projectId), 'utf8')) as ReferenceManifest
    const handles = parsed?.handles ?? {}
    return Object.entries(handles)
      .filter(([, file]) => file === assetFile)
      .map(([handle]) => handle)
  } catch {
    return []
  }
}

/** CV-080：提示词摘要（节点标题用）——压平空白后取前 max 字（默认 12）。 */
export function promptSummary(prompt: string, max = 12): string {
  const cleaned = prompt.replace(/\s+/gu, ' ').trim()
  if (cleaned.length === 0) return ''
  return cleaned.length <= max ? cleaned : `${cleaned.slice(0, max)}…`
}

export interface MediaNodeTitleInput {
  isVideo: boolean
  /** 血缘里分镜卡节点（toolName=submit_storyboard_for_approval）的标题集合。 */
  shotTitles: readonly string[]
  /** 生成提示词原文（params.prompt）。 */
  prompt: string
}

/**
 * CV-080：生成节点标题（图层列表 / 节点头部显示，替代泛化的「图片 / 视频」）。
 * 规则：① 血缘含分镜卡时按镜号命名「分镜 N · 关键帧/视频」；② 否则用提示词
 * 摘要（前 12 字）；③ 两者皆缺返回 undefined，节点保持无 title（渲染层回退
 * 现有泛化标签，行为不变）。纯函数，单测直连。
 */
export function mediaNodeTitle(input: MediaNodeTitleInput): string | undefined {
  for (const shotTitle of input.shotTitles) {
    const match = /分镜\s*(\d+)/u.exec(shotTitle)
    if (match !== null) return `分镜 ${match[1]} · ${input.isVideo ? '视频' : '关键帧'}`
  }
  const summary = promptSummary(input.prompt)
  return summary.length > 0 ? summary : undefined
}

/**
 * CV-079：把新生成的关键帧/视频并入其分镜卡的「素材组」（自动编组）。
 * - 组不存在：新建 kind=group 节点（sourceIds 记住分镜卡 id，后续同镜产物
 *   据此找到组并入），组标题「分镜 N · 素材」；新节点 parentId 指向组。
 * - 组已存在：新节点并入，组框扩到新成员包围盒。
 * 纯函数：返回完整的新节点数组（其余节点原样 + 新节点 + 组），调用方整体
 * 写盘（writeCanvas 替代 appendCanvasNode）。
 *
 * CV-177：组框几何改调 groupBoxOf（唯一的几何口径，含 24px 抓取带）。改前
 * 这里自己算一遍 min/max，与 client 的 groupSelected 各写一份 —— 两处只要
 * 有一处没跟上（比如抓取带），同一张托盘在生成前后就会是两个高度。
 */
export function attachShotGroup(
  nodes: readonly StudioCanvasNode[],
  shotCard: StudioCanvasNode,
  newNode: StudioCanvasNode,
): StudioCanvasNode[] {
  const existing = nodes.find(node => node.kind === 'group' && node.sourceIds.includes(shotCard.id))
  const match = /分镜\s*(\d+)/u.exec(shotCard.title ?? '')
  const groupTitle = match !== null ? `分镜 ${match[1]} · 素材` : (shotCard.title ?? '分镜素材')
  const parentId = existing?.id ?? `grp-${newNode.id}`
  const members = [...nodes.filter(node => node.parentId === parentId), newNode]
  const withParent: StudioCanvasNode = { ...newNode, parentId }
  // members 至少含 newNode，groupBoxOf 不会为 null —— 兜底保留原行为。
  const box = groupBoxOf(members)
  if (box === null) return [...nodes, withParent]
  const group: StudioCanvasNode = existing !== undefined
    ? { ...existing, ...box }
    : {
        id: parentId,
        kind: 'group',
        title: groupTitle,
        ...box,
        createdAt: Date.now(),
        origin: 'agent',
        sourceIds: [shotCard.id],
        zIndex: -1,
      }
  return [...nodes.filter(node => node.id !== group.id), withParent, group]
}

/**
 * 按画布产物 URL 反查节点 id（血缘 sourceIds 的来源）。URL 兼容两种形态：
 * 工具结果里的同源相对路径（/canvas-studio/assets/...）与早期版本写死的
 * http://127.0.0.1:<port> 绝对路径 —— 都归一化到相对路径后精确匹配。
 */
export function resolveSourceIds(nodes: readonly StudioCanvasNode[], urls: readonly string[] | undefined): string[] {
  if (urls === undefined || urls.length === 0) return []
  const relative = (value: string): string => value.replace(/^https?:\/\/127\.0\.0\.1:\d+(\/canvas-studio\/.*)$/, '$1')
  const byUrl = new Map(nodes.map((node) => [node.url !== undefined ? relative(node.url) : '', node.id]))
  const ids: string[] = []
  for (const url of urls) {
    if (typeof url !== 'string' || url.length === 0) continue
    const id = byUrl.get(relative(url))
    if (id !== undefined && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/**
 * 按 Drama filename 反查画布节点 id（血缘自动补全）。生成参数里的
 * filename/filenames 都是素材节点落盘时写入的 Drama 文件名，
 * 据此可以确定性地还原「这次生成参考了哪些节点」——不依赖模型自觉填写
 * sourceUrls。与 URL 反查结果取并集后作为节点血缘。
 */
export function resolveSourceIdsByFilename(
  nodes: readonly StudioCanvasNode[],
  filenames: readonly (string | undefined)[],
): string[] {
  const byFilename = new Map(nodes.map((node) => [node.filename ?? '', node.id] as const))
  const out: string[] = []
  for (const name of filenames) {
    if (name === undefined || name.length === 0) continue
    const id = byFilename.get(name)
    if (id !== undefined && !out.includes(id)) out.push(id)
  }
  return out
}

/** 合并两种血缘来源（URL 反查 + filename 反查），去重保序。 */
export function mergeSourceIds(primary: readonly string[], secondary: readonly string[]): string[] {
  return [...primary, ...secondary.filter((id) => !primary.includes(id))]
}

/**
 * CV-031：从已解析的来源节点继承分镜卡血缘。视频经关键帧生成时
 * （video_generate / video_composite），模型常漏传 shotRefs，导致视频只连
 * 关键帧、不连分镜卡。只要关键帧节点已连着所属分镜卡
 * （toolName=submit_storyboard_for_approval），就把该卡并入新节点父集合 ——
 * 「分镜 → 关键帧 → 视频」叙事链不因模型漏参断链。只上溯一层且只认分镜卡，
 * 不扩散到创意等其它上游。
 */
export function inheritShotCardIds(nodes: readonly StudioCanvasNode[], sourceIds: readonly string[]): string[] {
  const byId = new Map(nodes.map((node) => [node.id, node] as const))
  const out: string[] = []
  for (const id of sourceIds) {
    const source = byId.get(id)
    if (source === undefined) continue
    for (const parentId of source.sourceIds) {
      const parent = byId.get(parentId)
      if (parent === undefined || !isShotCard(parent)) continue
      if (sourceIds.includes(parent.id) || out.includes(parent.id)) continue
      out.push(parent.id)
    }
  }
  return out
}

/** 真实分辨率 → 画布显示框：统一走 src/canvas-aspect.ts 的 frameSizeOf
 *  （画面 + 镜头条 chrome）。 */

/**
 * CV-155：带图端点的自愈上下文。由 Host 调用点提供（它本来就有 registry 与
 * projectId），不传即关闭自愈 —— 行为与修复前完全一致，纯逻辑层不必依赖注册表。
 */
export interface AnalyzeHealContext {
  registry: ProjectRegistry
  projectId: string
}

/** 图像分析（VLM）：调用 Drama Backend 的 image2vl 接口，使用已上传的文件名。 */
export async function analyzeImage(
  filename: string,
  prompt: string,
  systemPrompt: string,
  signal?: AbortSignal,
  heal?: AnalyzeHealContext,
): Promise<string> {
  const call = async (handle: string): Promise<string> => {
    // 迁移 B3-2：业务 API image.qwen3-vl @ image2vl；文本输出内联在快照（不调 content 端点）。
    const final = await runBusinessGenerationTask({
      tool: 'image2vl',
      model: BUSINESS_MODEL_CODES.image2vl,
      operation: 'image2vl',
      input: { prompt, system_prompt: systemPrompt },
      refs: [{ assetId: handle, role: 'image' }],
      // 真机实锤（CV-468）：服务端排队时 360s（text 档）不够，image2vl 提到 image 档。
      timeoutMs: DRAMA_TIMEOUT_MS.image,
      ...(signal !== undefined ? { signal } : {}),
    })
    return textOutputOf(final)
  }
  try {
    return await call(filename)
  } catch (cause) {
    // CV-155：`isBadReferenceError` 早已把笼统的 500 算进「参考名失效」，缺的只是
    // 接线 —— 此前这里直连 callDramaRaw、没有任何自愈，而 qc_shot 的输入恒为刚
    // 生成的**产物名** → 该工具在当前实现下结构性 0 成功（C4 质检闭环从未真正跑
    // 起来，Look Phase 4 的风格质检基准也就无从生效）。补上「反查画布节点 → 本地
    // 资产重传 → 换名重试一次」，与 runGeneration 同一不变式。
    if (heal === undefined || !isBadReferenceError(cause)) throw cause
    const fresh = await healReferenceFilename(heal.registry, heal.projectId, filename, signal, { fresh: true })
    if (fresh === null) throw cause
    return call(fresh)
  }
}

/**
 * 视频理解（VLM）：调用 Drama Backend 的 video2vl 接口（Qwen3-VL-4B），入参是已上传的
 * 视频文件名，返回逐镜头 / 按时间轴的文本分析。
 *
 * 与 `analyzeImage` **同一套纪律**，刻意不复用同一个函数：两者的入参字段名（`video`
 * vs `image`）、超时档（视频档 600s vs 文本档 180s）都不同，硬合并要开分支，反而更难读。
 * 自愈逻辑则共用同一份实现（`healReferenceFilename` + `isBadReferenceError`）。
 *
 * @param filename - 视频**句柄**（`upload_image` 返回名，或经 `@ref` 解析后的句柄）。
 *   生成产物名一定 500（2026-09-22 探针：0.1s 前置拒绝），靠 `heal` 换名重试。
 * @param prompt - 用户提示词（要分析什么：镜头运动 / 分镜拆解 / 主体动作…）。
 * @param systemPrompt - 系统提示词。
 * @param signal - 中止信号。
 * @param heal - 自愈上下文（registry + projectId）；不传即关闭自愈。
 */
export async function analyzeVideo(
  filename: string,
  prompt: string,
  systemPrompt: string,
  signal?: AbortSignal,
  heal?: AnalyzeHealContext,
): Promise<string> {
  const call = async (handle: string): Promise<string> => {
    // 迁移 B3-2：业务 API video.qwen3-vl @ video2vl；视频档超时（耗时随片长增长）。
    const final = await runBusinessGenerationTask({
      tool: 'video2vl',
      model: BUSINESS_MODEL_CODES.video2vl,
      operation: 'video2vl',
      input: { prompt, system_prompt: systemPrompt },
      refs: [{ assetId: handle, role: 'video' }],
      timeoutMs: DRAMA_TIMEOUT_MS.video,
      ...(signal !== undefined ? { signal } : {}),
    })
    return textOutputOf(final)
  }
  try {
    return await call(filename)
  } catch (cause) {
    // CV-155 同型自愈：产物名（`MiniMax_H3_*.mp4` / 旧版 `*-audio.mp4`）不可直接入参，
    // 反查画布节点 → 本地资产重传 → 换名重试一次。本工具最常被喂的正是「刚生成的视频」。
    if (heal === undefined || !isBadReferenceError(cause)) throw cause
    const fresh = await healReferenceFilename(heal.registry, heal.projectId, filename, signal, { fresh: true })
    if (fresh === null) throw cause
    return call(fresh)
  }
}

/**
 * 视频容器扩展名 → `asr2txt` 的 `video` 字段（其余一律走 `audio`）。
 *
 * 后端要求 `video` / `audio` 二选一（同传时优先吃 `audio`）。本工具对外只有单个
 * `filename` 入参（拍板：模型不必自己判断媒体类型），字段路由在这一处收口。
 */
const ASR_VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|flv|ts|mts|m2ts|wmv|3gp|rmvb)$/iu

/** ASR 原始产出（后端 `asr2txt` 的三个行式字符串字段）。 */
export interface AsrRawText {
  /** 整篇识别文本（无时间戳）。 */
  txt: string
  /** 词级时间戳行（每行 `(起, 止) 词`）。 */
  txtWord: string
  /** 句段级时间戳行（每行 `(起, 止) 文本`）。 */
  txtSegment: string
}

/**
 * 语音识别（ASR）：调用 Drama Backend 的 `asr2txt` 接口，入参是已上传的句柄。
 *
 * 与 `analyzeImage` / `analyzeVideo` **同一套纪律**（同型自愈：产物名被后端 0.1s
 * 前置 500 → 反查画布节点 → 本地资产重传 → 换名重试一次），只是入参字段按扩展名
 * 在 `audio` / `video` 之间路由。
 *
 * 超时显式用 `image` 档（720s）而不是文本档 360s：后端是**同步阻塞**，ASR 耗时随
 * 片长线性增长（识别一小时口播远超文本档），按文本档跑等于长片必被自己掐断。
 *
 * @param filename - 媒体**句柄**（`upload_image` 返回名，或经 `@ref` 解析后的句柄）。
 * @param signal - 中止信号。
 * @param heal - 自愈上下文（registry + projectId）；不传即关闭自愈。
 */
export async function transcribeAudio(
  filename: string,
  signal?: AbortSignal,
  heal?: AnalyzeHealContext,
): Promise<AsrRawText> {
  const call = async (target: string): Promise<AsrRawText> => {
    // 迁移 B3-2：role 必须与素材 MIME 一致（视频容器 → video，其余 audio）；**不传 input**。
    const final = await runBusinessGenerationTask({
      tool: 'asr2txt',
      model: BUSINESS_MODEL_CODES.asr2txt,
      operation: 'asr2txt',
      refs: [{ assetId: target, role: ASR_VIDEO_EXT.test(target) ? 'video' : 'audio' }],
      timeoutMs: DRAMA_TIMEOUT_MS.image,
      ...(signal !== undefined ? { signal } : {}),
    })
    const out: AsrRawText = {
      txt: jsonTextFieldOf(final, 'txt'),
      txtWord: jsonTextFieldOf(final, 'txt_word'),
      txtSegment: jsonTextFieldOf(final, 'txt_segment'),
    }
    if (out.txt.trim() === '' && out.txtWord.trim() === '' && out.txtSegment.trim() === '') {
      // 200 但三字段全空 = 识别没吐东西（多为素材无人声），不是网络/后端故障；
      // 直接把原始响应体截一段进 dev 详情，省一轮「到底传了什么」的排查。
      throwError('CS-USER-ERR', {
        message: '识别完成但没有返回任何文本 —— 该素材可能没有可识别的人声（纯音乐 / 静音），或句柄已失效。请确认素材含语音后重试，或先用 upload_image 重新上传。',
        detail: `asr2txt 空响应：${JSON.stringify(final.outputs).slice(0, 500)}`,
      })
    }
    return out
  }
  try {
    return await call(filename)
  } catch (cause) {
    // 与 analyzeImage / analyzeVideo 同一不变式：产物名入参必 500，靠自愈换名重试一次。
    if (heal === undefined || !isBadReferenceError(cause)) throw cause
    const fresh = await healReferenceFilename(heal.registry, heal.projectId, filename, signal, { fresh: true })
    if (fresh === null) throw cause
    return call(fresh)
  }
}

/**
 * 节点级重试的**原地重写**（唯一实现）。
 *
 * 把新产物的字段写回既有节点，保留 id / 位置 / 血缘 / 编组，边不增加
 * （plan §7.8 标准 2）。返回被更新的节点 id。
 *
 * 目标不存在时抛错 —— 静默改错节点、或悄悄退回「追加新节点」都会让用户
 * 「点了重试，画布上却多出一张卡」。
 *
 * CV-195：图片 / 视频之外的三类产物（音频 / 四视图 / 抽帧）也走这里，
 * 于是「重试 = 原地换一版」对**全部**可重放节点是同一条实现。
 *
 * @param registry - 项目注册表。
 * @param projectId - 目标项目 id。
 * @param retryOf - 被原地重写的节点 id。
 * @param patch - 要覆盖到该节点上的字段（未列出的字段一律原样保留）。
 */
export async function overwriteNodeAsset(
  registry: ProjectRegistry,
  projectId: string,
  retryOf: string,
  patch: Partial<StudioCanvasNode>,
): Promise<string> {
  const nodes = (await registry.readCanvas(projectId)).nodes
  const target = nodes.find((node) => node.id === retryOf)
  if (target === undefined) throwError('CS-NODE-002', { id: retryOf })
  // `error` 是上一次生成留下的失败态；重试已成功就必须清掉，否则节点继续挂在
  // 报错样式里（旧实现同样清它）。
  const { error: _staleError, ...rest } = target
  const updated: StudioCanvasNode = { ...rest, ...patch }
  // C-10（2026-10-02 复核）：原地重写常伴随句柄 / URL 更换（重试 = 新产物新句柄）。
  // 旧值若还被其他节点的 generationPrompt 引用（视频的 filenames、音频的 audioRefs、
  // 血缘的 sourceUrls），不同步就会断链——详情显示「参考已断链」、连线消失、重放按
  // 旧名失败。与 A-1 的自愈换名共用同一份「精确值替换」实现（CV-055 的「下游过时」
  // 先修「断」，过时标记仍是 backlog）。
  const replacements = new Map<string, string>()
  if (target.filename !== undefined && updated.filename !== undefined && updated.filename !== target.filename) {
    replacements.set(target.filename, updated.filename)
  }
  if (target.url !== undefined && updated.url !== undefined && updated.url !== target.url) {
    replacements.set(target.url, updated.url)
  }
  const nextNodes = nodes.map((node) => {
    if (node.id === target.id) return updated
    if (replacements.size === 0 || node.generationPrompt === undefined) return node
    const generationPrompt = replaceValuesInPromptJson(node.generationPrompt, replacements)
    return generationPrompt === node.generationPrompt ? node : { ...node, generationPrompt }
  })
  await registry.writeCanvas(projectId, nextNodes)
  return target.id
}

/**
 * 旁路产物（音频 / 四视图 / 抽帧）节点上存的参数 —— 它们是各自的**后端契约形态**，
 * 不属于 `GenerateParams`（那是图片 / 视频的入参）。
 *
 * 显式列出读得到的键，而不是拿 `Record<string, unknown>` 兜住一切：后者拼错键名
 * 不会报错，只会静默变成「参数缺失 → 报错重试失败」。
 */
interface DetachedReplayParams {
  /** 节点级重试锚点（`POST /canvas-studio/generate` 由客户端补上）。 */
  retryOf?: unknown
  // —— music_generation：Drama txt2audio 请求体（蛇形旧键 + 新键 prompt/lyrics）
  caption_prompt?: unknown
  prompt?: unknown
  lyrics_prompt?: unknown
  lyrics?: unknown
  lyrics_on?: unknown
  duration?: unknown
  // —— character_sheet：`{image, step:'four-view'}`
  image?: unknown
  step?: unknown
  // —— extract_last_frame：`{videoUrl, seek}`
  videoUrl?: unknown
  seek?: unknown
  // —— tts_voiceover（CV-271）：Drama txt2speech 请求体（蛇形旧键 + 新键 prompt/system_prompt）
  txt_prompt?: unknown
  text?: unknown
  instruct_prompt?: unknown
  system_prompt?: unknown
  refaudio?: unknown
  speed?: unknown
  pitchSemitones?: unknown
  shotNodeIds?: unknown
}

/** 从宽松节点参数里取字符串（缺省 / 非字符串一律 undefined）。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/** 从宽松节点参数里取有限数（缺省 / 非数字 / NaN 一律 undefined）。 */
function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * CV-195：三类「旁路产物」的重放适配 —— 音频 / 四视图 / 抽帧。
 *
 * 这三个工具各有独立的生产函数（`generateMusic` / `generateCharacterSheet` /
 * `extractLastFrame`），**不走**本模块下方那条画幅 / 档位 / 血缘装配链；而它们
 * 落在节点上的 `generationPrompt` 又是各自的后端契约形态（蛇形键、或只有定位用
 * 的最小信息），与生产函数的入参不通用。本函数只做两件事：
 * ① 翻译参数；② 把 `retryOf` 原样下传 —— 由生产函数调用 `overwriteNodeAsset`
 * 落地为原地重写。
 *
 * **只支持重放**（必须带 `retryOf`）：这三类产物的「首次生成」路径是各自工具的
 * `execute`，不经过本模块的路由；此处放行无 `retryOf` 的请求只会在 (0,0) 悄悄
 * 多出一张卡。缺失时直接报错，而不是猜一个落点。
 *
 * 返回值里的 width/height 是**节点框**尺寸（这三类没有「媒体分辨率」概念，
 * 音频更是没有），仅供调用方核对，客户端重试只用 url。
 */
async function replayDetachedAsset(
  registry: ProjectRegistry,
  tool: string,
  projectId: string,
  params: DetachedReplayParams,
  signal?: AbortSignal,
): Promise<GenerateResult> {
  const retryOf = textOf(params.retryOf)
  if (retryOf === undefined) {
    throwError('CS-NODE-003', { tool })
  }
  const target = (await registry.readCanvas(projectId)).nodes.find((node) => node.id === retryOf)
  if (target === undefined) throwError('CS-NODE-002', { id: retryOf })

  if (tool === 'music_generation') {
    // 节点上存的键是 Drama 请求体：卡态旧键 caption_prompt / lyrics_prompt，或
    // host 落盘新键 prompt / lyrics（CV-550 A1：两套都认，缺一不可）。
    const captionPrompt = textOf(params.caption_prompt) ?? textOf(params.prompt)
    if (captionPrompt === undefined || captionPrompt.trim() === '') {
      throwError('CS-PARAM-001', { tool: 'music_generation', param: 'caption_prompt' })
    }
    // 歌词开关关着（卡态 lyrics_on:false）⇒ 按纯器乐重放，不能把卡态保留的
    // `lyrics` 又唱出来（buildAudioPrompt 只在开关开时才写 lyrics_prompt）。
    const lyrics = params.lyrics_on === false
      ? undefined
      : textOf(params.lyrics_prompt) ?? textOf(params.lyrics)
    const duration = numberOf(params.duration)
    // 0.7.0 对拍：旧节点参数里可能残留 bpm / keyscale / language / timesignature
    //（Yue2 工作流不消费），重放时直接忽略，不往请求体带。
    const result = await generateMusic(registry, projectId, {
      captionPrompt,
      ...(lyrics !== undefined ? { lyricsPrompt: lyrics } : {}),
      ...(duration !== undefined ? { duration } : {}),
      retryOf,
    }, signal)
    return {
      url: result.url,
      width: target.width,
      height: target.height,
      duration: result.duration,
      nodeId: result.nodeId,
    }
  }

  if (tool === 'tts_voiceover') {
    // CV-271：节点上存的键是 Drama 请求体；CV-550 A1：卡态旧键 txt_prompt /
    // instruct_prompt 与 host 落盘新键 prompt / system_prompt 两套都认。
    const text = textOf(params.txt_prompt) ?? textOf(params.prompt) ?? textOf(params.text)
    if (text === undefined || text.trim() === '') {
      throwError('CS-PARAM-001', { tool: 'tts_voiceover', param: 'txt_prompt' })
    }
    const instruct = textOf(params.instruct_prompt) ?? textOf(params.system_prompt)
    const refaudio = textOf(params.refaudio)
    // CV-550 A2：宿主后处理参数与显式绑镜随参数透传（重试不丢音色/变速/变调/绑镜）。
    const speed = numberOf(params.speed)
    const pitchSemitones = numberOf(params.pitchSemitones)
    const shotNodeIds = Array.isArray(params.shotNodeIds)
      ? params.shotNodeIds.filter((id): id is string => typeof id === 'string')
      : undefined
    const result = await generateSpeech(registry, projectId, {
      text,
      ...(instruct !== undefined ? { instructPrompt: instruct } : {}),
      ...(refaudio !== undefined ? { refaudio } : {}),
      ...(speed !== undefined ? { speed } : {}),
      ...(pitchSemitones !== undefined ? { pitchSemitones } : {}),
      ...(shotNodeIds !== undefined && shotNodeIds.length > 0 ? { shotNodeIds } : {}),
      retryOf,
    }, signal)
    return {
      url: result.url,
      width: target.width,
      height: target.height,
      duration: result.duration,
      nodeId: result.nodeId,
    }
  }

  if (tool === 'character_sheet') {
    // 节点上只存了 `{image, step}` —— assetName / lockedPrompt 不在里面（它们属于
    // 资产卡，而且用户在卡上改冻结描述后节点不该跟着漂）。反查锚点包含本节点的
    // 那张卡即可拿回同一份输入；卡没了就重放不了（重建会变成另一张卡，语义不同）。
    const image = textOf(params.image)
    if (image === undefined || image === '') {
      throwError('CS-PARAM-001', { tool: 'character_sheet', param: 'image' })
    }
    const canvas = await registry.readCanvas(projectId)
    const asset = canvas.assets?.find((entry) => entry.anchorNodeIds.includes(retryOf))
    if (asset === undefined) {
      throwError('CS-USER-ERR', { message: '四视图节点的资产卡已不存在（可能已被删除或换了锚点），无法重试' })
    }
    const result = await generateCharacterSheet(registry, projectId, {
      filename: image,
      assetName: asset.name,
      lockedPrompt: asset.lockedPrompt,
      ...(asset.negativePrompt !== undefined ? { negativePrompt: asset.negativePrompt } : {}),
      retryOf,
    }, signal)
    return { url: result.url, width: target.width, height: target.height, nodeId: retryOf }
  }

  // extract_last_frame
  const videoUrl = textOf(params.videoUrl)
  if (videoUrl === undefined || videoUrl === '') {
    throwError('CS-PARAM-001', { tool: 'frame_extract', param: 'videoUrl' })
  }
  // 节点上的 `seek` 是**上一次的推导结果**（= 时长 - ε）：重试时重新探测时长再
  // 推一遍，而不是回放旧数值 —— 源视频被替换过后旧 seek 可能落到片尾之外。
  const result = await extractLastFrame(registry, projectId, videoUrl, { retryOf }, signal)
  return {
    url: result.url,
    width: result.width ?? target.width,
    height: result.height ?? target.height,
    duration: result.duration,
    filename: result.filename,
    nodeId: result.nodeId,
  }
}

/**
 * 同一资产的多个候选节点里确定性选源（P0-1）：
 * ① 未废弃优先（`retired !== true && supersededBy === undefined`）；
 * ② `createdAt` 新者优先；
 * ③ 仍并列按节点 `id` 字典序 —— 同一输入重复调用必须选同一节点，避免每次生成
 *    来源漂移（显示命中哪个节点必须可复现）。
 */
function pickSourceNode<T extends StudioCanvasNode>(candidates: readonly T[]): T {
  const retiredRank = (node: T): number => (node.retired === true || node.supersededBy !== undefined ? 1 : 0)
  return [...candidates].sort((a, b) => {
    const byActive = retiredRank(a) - retiredRank(b)
    if (byActive !== 0) return byActive
    const byTime = (b.createdAt ?? 0) - (a.createdAt ?? 0)
    if (byTime !== 0) return byTime
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })[0]!
}

/**
 * 参考句柄 → 画布源节点 id 的确定性反查（P0-1 / 断链根治的唯一反查实现）。
 *
 * ① 磁盘上的 `node.filename === handle` 精确命中（Host 视角最新字段）；
 * ② `reference-manifest.json.handles[handle] → assetFile`，再按节点 `url` 的
 *    assetKey（`<projectId>/<assetFile>`）命中（源节点 filename 已被改写/自愈后
 *    仍能追回源节点——前提是上传路径已记账，见 uploadImage / promoteAssetFile）。
 * 未命中返回 `null`，不伪造来源（外部无锚点句柄保持无缩略图占位）。
 */
export async function resolveReferenceSourceId(
  registry: ProjectRegistry,
  projectId: string,
  handle: string,
  nodes: readonly StudioCanvasNode[],
): Promise<string | null> {
  const byName = nodes.filter((node) => node.filename === handle)
  if (byName.length > 0) return pickSourceNode(byName).id
  const assetFile = await lookupReferenceAssetFile(registry, projectId, handle)
  if (assetFile === null) return null
  const key = `${projectId}/${assetFile}`
  const byAsset = nodes.filter((node) => node.url !== undefined && assetKeyFromUrl(node.url) === key)
  return byAsset.length > 0 ? pickSourceNode(byAsset).id : null
}

/**
 * P0-1（断链根治）：生成入口统一补齐 `params.refSources`。
 *
 * 为什么必须钉在生成入口而不是各调用点：`refSources` 是显示层缩略图的来源索引，
 * 旧口径靠各工具/UI「记得调 recordRefSources」，裸句柄直通（`sourceRef: null`）与
 * 路由重试（`/generate` 直调 generateAsset）都漏记 ⇒ 源节点 filename 一改就显示
 * 「参考已断链」。这里扫描本次参数里**所有会被显示的参考句柄**（allReferenceHandlesOf），
 * 已有条目一律保留（不覆盖解析链/UI 已记的来源），缺失的逐句柄反查：
 * - `lib:` 句柄 → 来源即自身（资产库回填，不依赖画布节点）；
 * - 其它 → resolveReferenceSourceId（磁盘 filename → manifest → assetKey）；
 * - 未命中保持缺失（外部无锚点句柄，不伪造来源）。
 * 只有新增条目才写回 `params.refSources`（不留空数组噪音）；顺序按首次遍历稳定。
 *
 * `nodes` 可选：调用方已读过画布时传入，避免二次读盘。
 */
export async function attachMissingReferenceSources(
  registry: ProjectRegistry,
  projectId: string,
  params: GenerateParams,
  nodes?: readonly StudioCanvasNode[],
): Promise<void> {
  const handles = allReferenceHandlesOf(JSON.stringify(params))
  if (handles.length === 0) return
  const existing = new Map<string, string>()
  for (const entry of Array.isArray(params.refSources) ? params.refSources : []) {
    if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
      const handle = (entry as Record<string, unknown>).handle
      const sourceRef = (entry as Record<string, unknown>).sourceRef
      if (typeof handle === 'string' && handle.length > 0 && typeof sourceRef === 'string' && sourceRef.length > 0) {
        if (!existing.has(handle)) existing.set(handle, sourceRef)
      }
    }
  }
  const missing = handles.filter((handle) => !existing.has(handle))
  if (missing.length === 0) return
  const canvasNodes = nodes ?? (await registry.readCanvas(projectId)).nodes
  const merged = new Map(existing)
  for (const handle of missing) {
    const sourceRef = handle.startsWith('lib:')
      ? handle
      : await resolveReferenceSourceId(registry, projectId, handle, canvasNodes)
    if (sourceRef !== null) merged.set(handle, sourceRef)
  }
  if (merged.size === existing.size) return
  params.refSources = [...merged].map(([handle, sourceRef]) => ({ handle, sourceRef }))
}

/**
 * 执行一次生成并落盘。
 * @param registry - 项目注册表（提供 assetsDir）。
 * @param tool - 生成工具名（image_generate / character_generate / video_generate /
 *   video_composite，以及 CV-195 起可重放的 music_generation / character_sheet /
 *   extract_last_frame）。
 * @param projectId - 目标项目 id。
 * @param params - 生成参数。
 * @param signal - 取消信号。
 */
export async function generateAsset(
  registry: ProjectRegistry,
  tool: string,
  projectId: string,
  params: GenerateParams,
  signal?: AbortSignal,
): Promise<GenerateResult> {
  // CV-479（2026-11-28）：generateAsset 是通用分发器（body.tool 任意字符串），.wrap 层
  // 的 G1 只拦「已注册工具」；直调本函数的路径（host-tools 转发工具 / generateCharacterSheet）
  // 也要过闸 —— 分派口兜底，名单由 BILLING_TOOL_NAMES 单一事实源驱动。
  if (isBillingTool(tool)) assertBillableBalance()
  // P0-1（断链根治）：所有工具 / 路由重试 / 重放都必经本入口 —— 缺失的参考来源
  // 在落卡前一次性补齐（先于 replayDetachedAsset 分流与任何 generationPromptOf）。
  await attachMissingReferenceSources(registry, projectId, params)
  // CV-195：三类旁路产物先分流 —— 它们没有画幅 / 档位 / 血缘装配那一套，混进
  // 下面的链会掉进图片分支（无 prompt、无参考图 ⇒ 打 txt2image）。
  // CV-271：tts_voiceover 同型加入（语音合成走独立生产函数 generateSpeech）。
  if (tool === 'music_generation' || tool === 'character_sheet' || tool === 'extract_last_frame' || tool === 'tts_voiceover') {
    return replayDetachedAsset(registry, tool, projectId, params, signal)
  }

  const projects = await registry.list()
  const project = projects.find((entry) => entry.id === projectId)
  if (!project) throwError('CS-PROJ-001', { id: projectId })

  // CV-099：项目预置兜底，优先级 = 显式工具参数 > 项目 plan > 全局设置。
  // 画幅：未显式指定时补项目预置（仍缺省由 runtime().defaultAspectRatio() 兜底）。
  // 时长：单镜兜底（5/10s）钳到不超过目标总时长——单镜长过总时长必然超产；
  //       更长的目标总时长不在此拆镜，由 systemPrompt 引导 agent 按分镜规划。
  if (params.aspectRatio === undefined && project.plan?.aspectRatio !== undefined) {
    params.aspectRatio = project.plan.aspectRatio
  }
  const planTotal = project.plan?.targetDuration
  const perShotFallback = (base: number): number => (planTotal !== undefined ? Math.min(base, planTotal) : base)

  // CV-187：档位驱动像素 —— 图片与视频共用同一个档位（`resolutionOf`），
  // 像素取自 config.ts 的 OUTPUT_SIZE（H3 推荐表）。
  // CV-188 起 `size` 的定位收窄为「**档位声明值**」：图片侧实测 = 声明（P0 探针：
  // 图片端点逐字节按请求出图），视频侧的真实像素以落盘后的 ffmpeg 实测为准
  // （见下方 `mediaSize`）—— 于是这个推算值不再冒充真值。
  const isVideo = tool === 'video_generate' || tool === 'video_composite'
  const size = sizeForAspectRatio(params.aspectRatio ?? runtime().defaultAspectRatio(), resolutionOf(params, isVideo ? 'video' : 'image', project.plan?.videoResolution))
  // CV-028：画布显示框用预览尺寸；size（档位声明值）只进 Drama 请求体与节点框换算。
  // C10：previewSizeOf 得到的是**画面**尺寸，节点框还要加镜头条 chrome —— 走
  // frameSizeOf。直接写 previewSizeOf 会让新节点的画面被头/脚挤掉 48px。
  // CV-188：框仍按**声明值**算比例 —— 媒体分辨率只定比例、不定尺寸，而档位之间的
  // 比例差 <1%（864×480 = 1.800 vs 1376×768 ≈ 1.792，差 0.46%），低于客户端 5% 的校正阈值，
  // 不值得为此多探一次再回头改几何（真偏了客户端自会校正）。
  // image_fix 例外（CV-202）：产物尺寸跟随输入图，声明值无意义 —— 实测在共享结算
  // `persistGeneratedAsset` 内覆盖（display 已随之移入）。
  // 占坑参数提示：model 尚未接入任何供应商（请求体不携带该字段），显式传入时
  // 收集提示并随结果返回，避免 agent 误以为已生效。
  // resolution 由各供应商真实消费（fal 升档映射、Drama 按档发 megapixels），不再统一提示「已忽略」。
  const warnings: string[] = []
  if (isVideo) {
    if (params.model === 'seedance2') warnings.push('model=seedance2 暂未接入，当前后端统一走 FL2VA（H3 技术路线），本次按 h3 生成')
    // generateAudio / audioRefs 不再是占坑：已按 H3 官方标准透传给供应商
    // （见 providers/drama.ts、providers/fal.ts）。后端拒收时由视频自愈摘字段并回
    // warning，不再在此处假定「后端一定不支持」。
  }
  // 迁移 B3-2：CV-219 的提交前探针（/api/v1/health 队列深度）随后端 8082 退役——
  // 新业务 API 没有 health 端点，「后面排着几个」在异步并发模型下也不再是有效语义
  //（创建失败会带结构化错误即时反馈，探活由 presign/poll 的退避兜底）。
  let mediaUrl: string | undefined
  // 迁移 B3-2：业务 API 链路（图像）直接拿产物字节（content 端点下载），
  // 共享结算段的 downloadBytes(mediaUrl) 只服务仍走 full_url 的旧链路（视频/fal）。
  let mediaBytes: Buffer | undefined
  // 产物扩展名（按 content 端点 MIME 判定；legacy/fal 路径缺省 undefined = 旧口径）。
  let mediaExt: string | undefined
  // 生成类节点也持久化后端产物名。CV-155 更正：产物名**不可**直接作下游入参，
  // 原注释「让生成图可直接被后端链路引用，省掉重复 upload_image」是错的 —— 消费
  // 产物只有两条路：`@ref[...]`（resolveRefFilenames 会换成句柄）或 upload_image。
  let dramaFilename: string | undefined
  // 业务 API 的 generation id（落节点 `generationId`，见 contracts/canvas.ts 该字段注）。
  //
  // 为什么不复用 `dramaFilename` 判：legacy/fal 链路的 `dramaFilename` 是 ComfyUI
  // 产物名，与后端生成 id 毫无关系；拿它当积分流水的索引键会静默查不到账
  //（流水按 `generation_id` 匹配），表现为「所有旧链路节点都显示不出消耗」。
  // ⇒ 只在这条链真的知道生成 id 的地方显式赋值，不知道就留 undefined。
  let generationId: string | undefined
  // BUG-019：图像分支的路由证据（routeImageModel 现算的 Drama 端点），随节点
  // 落 `routeModel` 字段 —— 路由断言 / 产物索引读结构化字段，不再从 filename
  // 猜（不同后端对图片端点回的 filename 形态不同：产物名或 ref-* 句柄，
  // R001/R002 实证）。视频链路 Phase 3 收编前不落，视频路由从 toolName 直接读。
  let routeEndpoint: string | undefined

  // —— Drama 异步任务台账（仅视频分支使用，jobs.json）：
  // job_id 一到手就落地，状态流转持续回写；写盘失败只吞掉（台账是「重启恢复」
  // 的凭据，不是生成的前置条件）。所有台账操作经同一条 promise 链串行，
  // 保证「先落 job_id 再回写状态」的顺序不被异步乱序打断。
  let trackedJobId: string | undefined
  let ledgerChain: Promise<void> = Promise.resolve()
  const enqueueLedger = (op: () => Promise<void>): void => {
    ledgerChain = ledgerChain.then(op).catch(() => { /* 台账写失败不阻断生成 */ })
  }
  /** 结算成功后的终态回写（在视频分支之后的共享结算段调用）。 */
  const markJobSettled = (): void => {
    if (trackedJobId === undefined) return
    const jobId = trackedJobId
    enqueueLedger(() => updateDramaJobStatus(registry, projectId, jobId, 'settled'))
  }
  /** 本轮未结算（超时 / 打断 / 落盘失败）时的台账收尾：按现状落终态或不动。 */
  const markJobAbandoned = (): void => {
    if (trackedJobId === undefined) return
    const jobId = trackedJobId
    enqueueLedger(async () => {
      const jobs = await readDramaJobs(registry, projectId)
      const record = jobs.find((entry) => entry.jobId === jobId)
      if (record === undefined || isTerminalJobPhase(record.status)) return
      if (record.status === 'completed') {
        // 后端已完成、产物结算失败：保持 completed（重启后恢复扫描会重试结算）。
        await updateDramaJobStatus(registry, projectId, jobId, 'completed', {
          executionError: '任务已完成但产物落盘失败；重启应用后可自动恢复结算。',
        })
      } else {
        await updateDramaJobStatus(registry, projectId, jobId, 'cancelled', {
          executionError: '生成中止（超时或被打断），已请求后端取消任务。',
        })
      }
    })
  }

  // —— 参考图容错：filename 是 Drama temp/ 里的临时文件名，后端重启清存储
  // 后「名字还在、文件没了」（实测报笼统的 500 Internal Server Error）。
  // 此时不依赖模型自觉，Host 确定性自愈：按文件名反查画布节点的本地资产
  // （readCanvas + assetsDir），重传拿新 filename 并回写节点（与 host-tools
  // 的 backfillUploadFilename 同一不变式：节点 filename 必须是后端当前可用
  // 的名字），再带新名重试一次；反查不中时回退 sourceUrls 逐个重传（旧行为）。
  /**
   * 解析参考素材（音频 / 参考视频）的**实测规格**（时长 / 字节数），供 H3 官方
   * 规格预检使用。两种素材的规格字段同构（label / seconds / bytes），故**共用同一份
   * 实现** —— 分开写两份必然漂移（本仓铁律：同一规则只准一份实现）。
   *
   * - 时长优先取画布节点的 `duration`（音频 CV-128 / 视频落盘时均已记录真实时长）；
   *   拿不到就留 undefined 跳过时长项——**不猜**，避免误拦合法请求。
   * - 字节数从本地资产读（节点 url 的文件名 → assetsDir）；读不到同样跳过。
   */
  const collectReferenceInputs = async (
    names: readonly string[],
  ): Promise<Array<{ label: string; seconds?: number; bytes?: number }>> => {
    if (names.length === 0) return []
    const doc = await registry.readCanvas(projectId)
    const byFilename = new Map(doc.nodes.map((node) => [node.filename ?? '', node] as const))
    const inputs: Array<{ label: string; seconds?: number; bytes?: number }> = []
    for (const name of names) {
      const node = byFilename.get(name)
      const file = node?.url?.split('/').pop()
      let bytes: number | undefined
      if (file !== undefined && file.length > 0) {
        try {
          bytes = (await readLocalAssetBytes(registry, projectId, file)).bytes.byteLength
        } catch { /* 本地资产缺失：跳过大小项，不阻断（后端仍会校验） */ }
      }
      const seconds = typeof node?.duration === 'number' && node.duration > 0 ? node.duration : undefined
      inputs.push({
        label: name,
        ...(seconds !== undefined ? { seconds } : {}),
        ...(bytes !== undefined ? { bytes } : {}),
      })
    }
    return inputs
  }
  const collectAudioInputs = (): Promise<AudioReferenceInput[]> =>
    collectReferenceInputs(params.audioRefs ?? [])
  const collectVideoInputs = (): Promise<VideoReferenceInput[]> =>
    collectReferenceInputs(params.videoRefs ?? [])
  // A-1 路径 A：本次生成中自愈换名的 旧句柄 → 新句柄 映射（图像 heal 与视频
  // provider 的 onHealed 共同记账）。落卡时 generationPrompt 与血缘反查据此同步。
  const healedNames = new Map<string, string>()
  /**
   * 业务 API 参考自愈（迁移 B3-2）：引用句柄（asset_id）失效（400/404/5xx）时按
   * manifest 反查本地资产重传换新 asset_id，**换新幂等键**重试一次——素材变了
   * 幂等键必须换（同 key 异 body 服务端 409）。与 withReferenceHeal 同一不变式：
   * 只救「句柄失效」，参数错误（422）不救；任一引用无法恢复 → 包装成「reference
   * heal exhausted」的 CS-USER-ERR，原始报错保留在消息尾部。
   */
  const runBusinessImageWithHeal = async (
    tool: string,
    build: () => { model: string; operation: GenerationOperation; input: Record<string, unknown>; refs: GenerationRef[] },
    label: string,
  ): Promise<BusinessGenerationOutcome> => {
    const request = build()
    try {
      return await runBusinessImage(tool, request, {
        label,
        ...(signal !== undefined ? { signal } : {}),
        warnings,
      })
    } catch (error) {
      if (!isBadReferenceError(error) || request.refs.length === 0) throw error
      const mapping = new Map<string, string>()
      const healedRefs: GenerationRef[] = []
      for (const ref of request.refs) {
        const fresh = await healReferenceFilename(registry, projectId, ref.assetId, signal, { fresh: true })
        if (fresh === null || fresh === ref.assetId) {
          throwError('CS-USER-ERR', {
            message: `参考文件句柄已失效，且画布上找不到可自动恢复的源文件（它可能已被重生成、删除或从未上传成功）。请重新上传该素材取得新句柄，或对来源节点重试后再生成。后端原始报错：${error instanceof Error ? error.message : String(error)}`,
            detail: 'reference heal exhausted: no recoverable source',
          })
        }
        mapping.set(ref.assetId, fresh)
        healedRefs.push({ assetId: fresh, role: ref.role })
      }
      // A-1 路径 A：记账换名映射——落卡的 generationPrompt 与血缘反查据此同步。
      for (const [oldN, newN] of mapping) healedNames.set(oldN, newN)
      return await runBusinessImage(tool, { ...request, refs: healedRefs }, {
        label,
        ...(signal !== undefined ? { signal } : {}),
        warnings,
      })
    }
  }

  if (tool === 'image_generate') {
    // 迁移 B3-2（2026-11-22）：图像链路走业务 API（POST /v1/generations + poll +
    // content），模型 code 由路由现算（探测报告 docs/api-probe/generation-migration-20261122）。
    // 参考图上限 4 不变：image2image 目录规格 inputs[] 图 1-4（CV-153/CV-189 的
    // 具名槽位历史被 inputs[] 白名单取代，超限仍显式告警）。
    const providedRefs = params.filenames ?? []
    const refs = providedRefs.slice(0, 4)
    if (providedRefs.length > refs.length) {
      const dropped = providedRefs.slice(refs.length)
      warnings.push(
        `参考图最多 4 张生效（image2image 规格上限 4），本次已忽略后 ${dropped.length} 张：${dropped.join('、')}`,
      )
    }
    const hasRef = refs.length > 0 || params.filename !== undefined
    // R-P1-03：模型/operation 由路由现算（带参考 → Qwen 图生图；纯文生按「含可显示
    // 文字」改道）。REQ-029 拍板④：节点卡「高级」手动指定在纯文生车道压过文字判据与设置页。
    const imageOverride = normalizeImageModelOverride(params.modelOverride)
    const route = routeImageModel({
      tool: 'image_generate',
      prompt: params.prompt,
      hasReferences: hasRef,
      ...(imageOverride !== undefined ? { override: imageOverride } : {}),
    })
    // REQ-029（CV-281 Step 4）：摄像机/风格前缀注入（仅生成车道）。
    const imagePrompt = composeImagePrompt(params)
    routeEndpoint = route.model
    const imageRefs: GenerationRef[] = []
    if (params.filename !== undefined) imageRefs.push({ assetId: params.filename, role: 'image' })
    for (const ref of refs) imageRefs.push({ assetId: ref, role: 'image' })
    if (!hasRef && route.reason === 'text-render') {
      // 拍板第一版（2026-10-04）：提示词含未被否定的引号文字 → Qwen 文字渲染链路。
      // agent 无需选对工具——调 image_generate 也会被改道；warnings 让改道可读。
      warnings.push(
        `提示词检出待显示的文字（如「${extractTextSpec(params.prompt).renderableTexts[0]}」），`
        + '已自动改走 Qwen 文字渲染链路（逐字正确，比 Krea2 慢约 20s）。',
      )
    }
    const outcome = await runBusinessImageWithHeal(
      tool,
      () => ({
        model: route.model,
        operation: route.operation,
        input: { prompt: imagePrompt, width: size.width, height: size.height },
        refs: imageRefs,
      }),
      '图片生成',
    )
    mediaBytes = outcome.bytes
    mediaExt = outcome.ext
    dramaFilename = outcome.generationId
    generationId = outcome.generationId
  } else if (tool === 'image_generate_withtxt') {
    // CV-270：文字渲染特化（image.qwen-image-2.1，中文逐字正确）。**纯文生**。
    // R-P1-03 / C-12：模型不随工具名写死——路由逐次现算（含可显示文字才落 Qwen）。
    // REQ-029 拍板④：节点覆盖同样在本车道生效；摄像机/风格前缀随卡注入。
    const withtxtOverride = normalizeImageModelOverride(params.modelOverride)
    const route = routeImageModel({
      tool: 'image_generate_withtxt',
      prompt: params.prompt,
      hasReferences: false,
      ...(withtxtOverride !== undefined ? { override: withtxtOverride } : {}),
    })
    routeEndpoint = route.model
    if (route.reason === 'default-t2i') {
      warnings.push('提示词未检出待显示的文字，已按模型路由改走 Krea2 文生图链路（比 Qwen 快）。')
    }
    const outcome = await runBusinessImageWithHeal(
      tool,
      () => ({
        model: route.model,
        operation: route.operation,
        input: { prompt: composeImagePrompt(params), width: size.width, height: size.height },
        refs: [],
      }),
      '文字生图',
    )
    mediaBytes = outcome.bytes
    mediaExt = outcome.ext
    dramaFilename = outcome.generationId
    generationId = outcome.generationId
  } else if (tool === 'character_generate') {
    // 基于角色设计图生成角色四视图：image.krea2 @ image2character（恰 1 张参考、无 prompt）。
    if (!params.filename) {
      throwError('CS-PARAM-001', { tool: 'character_generate', param: 'filename' })
    }
    const route = routeImageModel({ tool: 'character_generate', prompt: '', hasReferences: true })
    routeEndpoint = route.model
    const outcome = await runBusinessImageWithHeal(
      tool,
      () => ({
        model: route.model,
        operation: route.operation,
        input: {},
        refs: [{ assetId: params.filename!, role: 'image' }],
      }),
      '角色四视图',
    )
    mediaBytes = outcome.bytes
    mediaExt = outcome.ext
    dramaFilename = outcome.generationId
    generationId = outcome.generationId
  } else if (tool === 'video_generate' || tool === 'video_composite') {
    // 阶段 2：经「能力路由 + 供应商注册表 + 统一执行器」驱动，行为与改造前逐字节一致。
    // Drama 是同步供应商，executor 在 submit 内即拿到结果，不会进入轮询（零额外开销）。
    // 阶段 3：provider 优先级 = 参数显式指定（含重试回传）> 设置项 defaultVideoProvider > 'drama'。
    // parseProviderParam 对非法值抛错（约束 4：路由 provider 字段必须枚举校验）。
    if (tool === 'video_composite') {
      const filenames = params.filenames ?? []
      if (filenames.length < 1) throwError('CS-PARAM-001', { tool: 'video_composite', param: 'filenames' })
    }
    // —— H3 官方参考素材预检：规格不合就**不发出去**（官方是硬校验，超限会被截断
    // 或整单被拒——既白等一次调用，也可能悄悄产出不符预期的结果）。
    //
    // 先收视频再校验音频，因为「音频必须有视觉素材同行」这条官方硬规则里的
    // **视觉素材 = 图 + 参考视频**（官方原文：at least one reference_image or
    // reference_video）——先把 videoRefs 数算进去，否则「一段视频 + 一段音频」
    // 这个合法组合会被误判成 audio-only。
    const imageCount = (params.filename !== undefined ? 1 : 0) + (params.filenames?.length ?? 0)
    const videoInputs = await collectVideoInputs()
    const visualCount = imageCount + videoInputs.length
    const audioInputs = await collectAudioInputs()
    const audioIssues = validateH3AudioReferences(audioInputs, visualCount)
    if (audioIssues.length > 0) {
      throwError(
        'CS-H3IR-002',
        { kind: 'audio', detail: audioIssues.map((issue) => `- ${issue.message}`).join('\n') },
      )
    }
    const videoIssues = validateH3VideoReferences(videoInputs)
    if (videoIssues.length > 0) {
      throwError(
        'CS-H3IR-002',
        { kind: 'video', detail: videoIssues.map((issue) => `- ${issue.message}`).join('\n') },
      )
    }
    // 官方的**文件总数**上限（图 + 视频 + 音频 ≤ 12）：单看每一路都不超（9/3/3），
    // 合起来可能到 15。跨模态，故单独校验一次。
    const budgetIssues = validateH3ReferenceBudget({
      images: imageCount,
      videos: videoInputs.length,
      audios: audioInputs.length,
    })
    if (budgetIssues.length > 0) {
      throwError(
        'CS-H3IR-003',
        { detail: budgetIssues.map((issue) => `- ${issue.message}`).join('\n') },
      )
    }
    // 官方：帧模式（首尾帧）与参考模式（r2v）互斥。带参考音频/视频一律走 r2v——
    // 若调用方原本会是首尾帧插值，把语义变更说清楚，而不是静默按原意图生成。
    // （剥掉两类参考后重算能力 = 调用方原意图。）
    // CV-269：显式通道（拆分后的新调用）下不存在「带参考改写帧模式」这回事 ——
    // video_composite 的契约本来就是多参考通道，加音频/视频不改变语义，不广播。
    // 旧节点重放（无 channel）保留原提示：带参考音频/视频把帧模式改写成 r2v 要说清楚。
    const refKinds: string[] = []
    if (audioInputs.length > 0) refKinds.push('参考音频')
    if (videoInputs.length > 0) refKinds.push('参考视频')
    const modeNotice = refKinds.length > 0 && params.channel === undefined
      ? referenceModeNotice(
          capabilityOf(tool, { ...params, audioRefs: [], videoRefs: [] }),
          visualCount,
          refKinds.join('/'),
        )
      : undefined
    if (modeNotice !== undefined) warnings.push(modeNotice)
    const preferred =
      parseProviderParam(params.provider) ?? runtime().defaultVideoProvider?.() ?? 'drama'
    const provider = resolveProvider(effectiveCapabilityOf(tool, params), preferred)
    // REQ-031 Step 4（H1）：video 车道同样吃前缀注入（节奏/摄像机/风格，导演层→
    // 摄影层→美术层）—— 与图像车道共用同一组装函数；image_fix 不注入的纪律不变。
    // 只改请求体 prompt：错误路径/台账里的 params 保持原样。
    // CV-515（REQ-042 阶段 2）：带 PromptSpec 快照的节点 **spec 优先**——发送文本 =
    // composeVideoPrompt(spec)（六段重组，含 UI 对段体/护栏句的编辑），否则照旧发
    // prompt 原文。手搭 spec（只有 sceneZh、无段体）不参与组装（compose 会得空串）。
    // 前缀注入只作用于「组装结果的最前」，与现状形态逐字节同构。
    // REQ-043（CV-521）兜底闸：**英文过期不许发**。
    //
    // 正常路径上客户端已经先把母语重写成新英文并写回（`refreshBriefPromptIfStale`），
    // 走到这里还过期 = 有入口绕过了那条链。此时发出去的英文**不包含用户刚改的描述**，
    // 却照扣一次生成积分 —— 这是本需求最不能接受的一种失败。宁可拒绝并说清楚，
    // 让用户重试（重试会重新走重写）。
    if (isBriefDrivenParams(tool, params) && isBriefStaleParams(params)) {
      throwError('CS-USER-ERR', {
        message: '这个节点的描述已改、英文提示词还是旧版：本次生成未发起。请重新点一次「重新生成」，系统会先按新描述重写提示词。',
        detail: 'brief stale at generation entry: brief.syncedRev !== briefRevOf(brief); client rewrite step was bypassed',
      })
    }
    const sendPrompt = params.promptSpec !== undefined && hasPromptSpecSegments(params.promptSpec)
      ? composeVideoPrompt(params.promptSpec)
      : params.prompt
    // REQ-043（CV-519）：走母语意图通道（`params.brief` 合法）的视频节点 **前缀退场**
    // ——风格/摄像机/运镜/节奏已由重写环节写进六段正文，这里再拼一遍就是同一件事两处
    // 描述。判据唯一 `isBriefDrivenParams`（客户端预览走同一个，不存在两套）。
    // 图片四车道与老视频节点（无 brief）`retirePrefixes=false`，行为逐字节不变。
    const req = videoRequestOf(
      tool,
      {
        ...params,
        prompt: composeImagePrompt({
          ...params,
          prompt: sendPrompt,
          retirePrefixes: isBriefDrivenParams(tool, params),
        }),
      },
      perShotFallback(tool === 'video_generate' ? 5 : 10),
      // 项目预置档位：与下方 size 的决策同源，避免「请求发 1080P、节点框按 720P 算」。
      project.plan?.videoResolution,
    )
    const ctx: ProviderContext = {
      ...(signal !== undefined ? { signal } : {}),
      timeoutMs: DRAMA_TIMEOUT_MS.video,
      // 阶段 4：fal 注入 —— key 解析（空串 = 未配置，adapter 报错）与参考图字节读取
      // （本地资产字节 → adapter 内转 base64 data URI）。均为 `?.()` 防御式调用：
      // 测试注入的 cfg mock 可能缺新字段，缺省按「未配置」处理。
      falApiKey: () => runtime().resolveFalApiKey?.() ?? Promise.resolve(''),
      readReferenceBytes: (ref) => readLocalAssetBytes(registry, projectId, ref.localPath),
      // 迁移 B3-3（2026-11-22）：视频主链路 = 业务 API 全异步（drama provider 已换
      // business 实现）。businessRun 闭包 = 在途名额（acquire 创建前 / release 终态）
      // + 幂等创建（intent 先于 POST 落台账 v2）+ /poll 长轮询（状态增量回写台账）
      // + content 下载产物字节。legacy 8082 注入面（dramaPostWithFallback/
      // dramaJobRequest/30s 轮询）随老端口退役，B5 清理批删除。
      businessRun: async (breq) => {
        // B4 quote 硬闸对视频同样生效（视频是最贵的生成；预估 30 积分/片起）。
        // 放在 acquire 之前：余额不足快速失败，不占在途名额。实现与图像车道
        // 共用 `billing-gate.ts` 的 `assertQuoteWithinBalance`（审查 P0-1：此前
        // 两处手写比较可独立漂移）；G1 余额闸同样收口在 wrap 前置（P1-6：本
        // 车道此前漏抄 G1，余额 0 + 报价 fail-open 会放行建单）。
        const quoteDeps = businessEngineDeps()
        const estimated = await quoteGenerationCost(quoteDeps, {
          model: breq.model,
          operation: breq.operation,
          input: breq.input,
        })
        assertQuoteWithinBalance(estimated)
        // 先按预估写；生成成功后按流水改写成实扣（见 credit-settle.ts）。
        const videoEstimateNote = estimateCreditNote(estimated)
        if (videoEstimateNote !== null) warnings.push(videoEstimateNote)
        const lease = await acquireInFlight('视频生成', signal)
        try {
          const deps = businessEngineDeps()
          const intentKey = newIdempotencyKey()
          // intent **先于 POST** 落台账（响应丢失时按原 key+body 重放的唯一凭据）。
          const persistIntent = (intent: GenerationIntentRecord): void => {
            enqueueLedger(() => recordGenerationIntent(registry, projectId, {
              intent,
              toolName: tool,
              params: JSON.stringify(params),
            }))
          }
          let snapshot: GenerationSnapshot
          try {
            snapshot = await createGenerationTask(deps, {
              model: breq.model,
              operation: breq.operation,
              input: breq.input,
              refs: [...breq.refs],
              idempotencyKey: intentKey,
            }, {
              ...(signal !== undefined ? { signal } : {}),
              persistIntent,
            })
          } catch (cause) {
            throw businessErrorToGenerationError(tool, cause)
          }
          trackedJobId = snapshot.id
          enqueueLedger(() => recordGenerationSubmitted(registry, projectId, {
            intentKey,
            generationId: snapshot.id,
            version: snapshot.version,
          }))
          const final = await followGeneration(deps, snapshot, {
            timeoutMs: DRAMA_TIMEOUT_MS.video,
            ...(signal !== undefined ? { signal } : {}),
            onSnapshot: (s) => {
              enqueueLedger(() => updateGenerationSnapshot(registry, projectId, s.id, s).catch(() => { /* 台账失败不阻断 */ }))
            },
          }).catch((cause) => {
            if (cause instanceof CanvasStudioError) throw cause
            throw businessErrorToGenerationError(tool, cause)
          })
          enqueueLedger(() => updateGenerationSnapshot(registry, projectId, final.id, final).catch(() => {}))
          const media = await downloadBusinessMedia(final, {
            label: '视频产物',
            video: true,
            ...(signal !== undefined ? { signal } : {}),
          })
          await noteGenerationSettled(warnings, videoEstimateNote, final.id, estimated)
          return { bytes: media.bytes, ext: media.ext, generationId: final.id }
        } finally {
          lease.release()
        }
      },
      healBusinessRef: (handle) => healReferenceFilename(registry, projectId, handle, signal, { fresh: true }),
      isBadReferenceError,
      onHealed: (oldHandle, newHandle) => { healedNames.set(oldHandle, newHandle) },
    }
    let outcome: Awaited<ReturnType<typeof runVideo>>
    try {
      outcome = await runVideo(provider, req, ctx)
    } catch (error) {
      // 台账收尾：任务已提交但本轮未结算 —— 按台账现状落终态（后端取消已由
      // executor 经 provider.cancel 尽力发出）。已是终态（failed/cancelled）不动。
      markJobAbandoned()
      // 用户打断 / 取消（CS-GEN-207）：**原样透传**，不套「音频参数」指导 ——
      // 打断不是后端错误（CV-239；此前「生成已取消」被包上音频提示，纯属误导）。
      if (signal?.aborted === true) throw error
      // 2026-11-23 换代实证（真机 L239）：**已归类的 CanvasStudioError 一律原样透传**。
      // 此前这里无条件套 CS-GEN-206 + 「笼统 500 多半由音频/参考字段导致」，把
      // CS-GEN-210（result_status=failed，产物归档失败）改写成「生成失败」并给出
      // 失效的排查方向 —— 业务 API 已拒收 generate_audio（business.ts:76），该字段
      // 根本没送到后端，不可能是 500 的成因。保留错误码原貌，模型才能按 210 文案
      // 「反馈 DramaServer、不重生成」正确决策。
      // 只有未归类的裸错误（legacy/fal 适配器的原始 Error）才走下方音频诊断提示。
      if (error instanceof CanvasStudioError) throw error
      // 后端尚未开放音频入参时，笼统的 500 会被误读成「参考图失效」或「提示词问题」
      // ——那两条自愈路径都救不了音频字段。此处把音频参数显式点出来，让 agent
      // 能一眼定位到真正原因，而不是在错误方向上反复重试。
      const audioCount = params.audioRefs?.length ?? 0
      const videoCount = params.videoRefs?.length ?? 0
      if (audioCount === 0 && videoCount === 0 && params.generateAudio === undefined) throw error
      const detail = error instanceof Error ? error.message : String(error)
      const carried: string[] = []
      if (audioCount > 0) carried.push(`参考音频 ${audioCount} 段`)
      if (videoCount > 0) carried.push(`参考视频 ${videoCount} 段`)
      if (params.generateAudio !== undefined) carried.push(`generateAudio=${params.generateAudio}`)
      throwError('CS-GEN-206', {
        safe: sanitizeForUser(
          `视频生成失败：${detail}。本次带了 H3 参考素材（${carried.join('、')}）`
          + '——后端尚未开放音频/参考视频入参时，笼统 500 多半由这些字段导致；'
          + '请勿按「参考图失效」或「提示词问题」方向重试。',
        ),
        detail: `${detail}（carried: ${carried.join('、')}）`,
      })
    }
    // 迁移 B3-3：business 产物字节已由 content 端点下载（outcome.bytes），跳过
    // full_url 下载；legacy/fal 路径仍走 mediaUrl。
    if (outcome.bytes !== undefined) {
      mediaBytes = Buffer.from(outcome.bytes)
      dramaFilename = outcome.filename
      // executor 只对 business 供应商填 `generationId`（判据 = settled.bytes）。
      generationId = outcome.generationId
    } else {
      mediaUrl = outcome.url
      if (outcome.filename !== undefined) dramaFilename = outcome.filename
    }
    // 供应商在 submit 阶段产生的非致命提示（音轨开关不受支持 / 参考超限）汇入 warnings。
    if (outcome.warnings !== undefined) warnings.push(...outcome.warnings)
  } else {
    throwError('CS-GEN-208', { tool })
  }

  const finalFilename = dramaFilename
  // CR-010：产物下载带超时与字节上限（视频最慢，用媒体档参数），不再无限阻塞/整读。
  // 迁移 B3-2：业务 API 链路（图像）的产物字节已在分支内经 content 端点下载；
  // downloadBytes(full_url) 只服务仍走产物 URL 的旧链路（视频 legacy/fal）。
  // 旧链路不变式：mediaBytes 为空时必然是 legacy 分支，mediaUrl 必已赋值。
  const bytes = mediaBytes !== undefined
    ? mediaBytes
    : await downloadBytes(mediaUrl!, signal, {
    maxBytes: MEDIA_DOWNLOAD_MAX_BYTES,
    timeoutMs: MEDIA_DOWNLOAD_TIMEOUT_MS,
    label: '产物下载',
  })

  // 结算段（资产落盘 + 画布节点写入）抽为共享函数 `persistGeneratedAsset`：
  // 正常生成与「重启恢复结算」（settleDramaVideoJob / video-jobs.ts 恢复轮询）
  // 共用同一份实现，两处各写一份必然漂移。视频任务到此即结算完成，台账置 settled。
  const result = await persistGeneratedAsset({
    registry,
    tool,
    projectId,
    params,
    bytes,
    dramaFilename: finalFilename,
    ...(generationId !== undefined ? { generationId } : {}),
    // BUG-019：图像路由证据随节点落盘（视频分支为 undefined，不落）。
    ...(routeEndpoint !== undefined ? { routeModel: routeEndpoint } : {}),
    ...(mediaExt !== undefined ? { ext: mediaExt } : {}),
    isVideo,
    size,
    warnings,
    // A-1 路径 A：自愈换名映射——落卡时把 generationPrompt 与血缘同步到新句柄。
    ...(healedNames.size > 0 ? { healedNames } : {}),
    ...(signal !== undefined ? { signal } : {}),
  })
  markJobSettled()
  return result
}

/** 共享结算的入参（正常生成与恢复结算共用）。 */
interface PersistAssetOptions {
  readonly registry: ProjectRegistry
  readonly tool: string
  readonly projectId: string
  readonly params: GenerateParams
  /** 已下载的产物字节（下载由调用方完成：正常路径走 mediaUrl，恢复路径走 result.full_url）。 */
  readonly bytes: Uint8Array
  readonly dramaFilename?: string | undefined
  /**
   * 业务 API 的 generation id（落节点 `generationId`）。
   *
   * 只有业务链路知道它；legacy/fal 与「旧台账恢复结算」路径没有 ⇒ 缺省 undefined
   * = 节点不带该字段（也就不会去流水里查一个不存在的 id）。
   */
  readonly generationId?: string | undefined
  /**
   * BUG-019：图像路由证据（generateAsset 图像分支现算的 Drama 端点）。随节点
   * 落 `routeModel`；恢复结算路径与视频分支无此上下文，缺省不落。
   */
  readonly routeModel?: string | undefined
  readonly isVideo: boolean
  /** 档位声明尺寸（真实像素以落盘后的 ffmpeg 实测为准，见函数体内 mediaSize）。 */
  readonly size: { width: number; height: number }
  /** 生成过程中累积的非致命提示，随结果原样回传（恢复路径传空数组）。 */
  readonly warnings: string[]
  /**
   * A-1 路径 A：本次生成中自愈换名的 旧句柄 → 新句柄 映射（正常路径由
   * `withReferenceHeal` 记账；恢复结算路径无自愈上下文，缺省为空）。落卡时
   * generationPrompt 与血缘反查据此同步到新句柄。
   */
  readonly healedNames?: ReadonlyMap<string, string>
  /** 产物扩展名（业务 API 按 content 端点 MIME 判定；缺省 = 旧口径 isVideo?'mp4':'png'）。 */
  readonly ext?: string | undefined
  readonly signal?: AbortSignal
}

/**
 * CV-507：机械审计的单次超时上限。ASR 是后端同步阻塞调用（耗时随片长线性增长），
 * 给 120s 硬顶——超时审计降级为 skipped，绝不拖住生成结算。
 */
const SHOT_AUDIT_TIMEOUT_MS = 120_000

/** 机械审计结果：节点记录 + 回执附带的本镜验收要素（方案 D6）。 */
interface ShotAuditOutcome {
  readonly record: ShotAuditRecord
  /** 本镜验收要素（故事板 §04 acceptance），只进回执不进节点记录。 */
  readonly acceptance: readonly string[]
}

interface ShotAuditInput {
  readonly registry: ProjectRegistry
  readonly projectId: string
  /** 产物在 Drama Backend 的文件名（asr2txt 句柄；句柄失效由 transcribeAudio 的自愈重传兜底）。 */
  readonly filename?: string
  readonly requestedAspect?: string
  readonly width: number
  readonly height: number
  /** 产物血缘关联的分镜卡节点 id（显式 shotRefs ∪ 血缘反查），用于反查 shot id。 */
  readonly boundShotCardIds: readonly string[]
  readonly signal?: AbortSignal
}

/**
 * CV-507：镜头机械审计（Host 自动、零 VLM、零生成积分）。
 *
 * 两个分项（方案 §2）：① 画幅（实测宽高比 vs 请求画幅，横竖屏级错误一票 FAIL）；
 * ② 台词（ASR 句段 ↔ 故事板 §03 绑定台词，重复 / 顺序颠倒 FAIL，缺句 / 多句 WARN）。
 * 任何失败都降级为「未审计」分项，**绝不抛错**——审计是结算段的附属信息，
 * 不能连累一次已经成功的生成（与 `autoAttachLookSample` 同一兜底取向）。
 */
async function runShotAudit(input: ShotAuditInput): Promise<ShotAuditOutcome> {
  const parts: Array<{ readonly name: string; readonly verdict: AuditVerdict; readonly summary: string; readonly issues?: ReadonlyArray<{ readonly message: string }> }> = []
  let acceptance: string[] = []

  // ── ① 画幅审计 ──
  if (input.requestedAspect !== undefined) {
    const issue = auditAspectRatio(input.requestedAspect, input.width, input.height)
    parts.push({
      name: '画幅',
      verdict: issue === null ? 'pass' : 'fail',
      summary: issue ?? `实测 ${String(input.width)}×${String(input.height)} 与请求画幅一致`,
      ...(issue !== null ? { issues: [{ message: issue }] } : {}),
    })
  }

  // ── ② 台词审计 ──
  try {
    const load = await loadStoryboard(input.registry, input.projectId)
    if (load.status !== 'ok') {
      parts.push({ name: '台词', verdict: 'skipped', summary: '故事板不存在，跳过台词审计' })
    } else {
      const document = load.document
      // 分镜卡节点 id → shot 语义 id：反查表（bindings）是唯一权威映射。
      const boundIds = new Set(input.boundShotCardIds)
      const shotIds = new Set<string>()
      for (const [key, binding] of Object.entries(document.bindings)) {
        if (binding.canvasNodeId === undefined || !boundIds.has(binding.canvasNodeId)) continue
        const parsed = /^04:.+\/shots\/(.+)$/.exec(key)
        if (parsed !== null) shotIds.add(parsed[1]!)
      }
      const expected: AuditExpectedLine[] = document.sections['03_narration'].lines
        .filter((line) => line.shotRef !== undefined && shotIds.has(line.shotRef) && line.text.trim() !== '')
        .map((line) => ({ id: line.id, text: line.text }))
      // D6：验收要素随回执展示（纯文本，零成本）。
      for (const scene of document.sections['04_storyboard'].scenes) {
        for (const shot of scene.shots) {
          if (!shotIds.has(shot.id) || shot.acceptance === undefined) continue
          for (const item of shot.acceptance) acceptance.push(`本镜验收要素（请对照验收）：${item}`)
        }
      }
      if (expected.length === 0 || input.filename === undefined) {
        parts.push({
          name: '台词',
          verdict: 'skipped',
          summary: expected.length === 0 ? '绑定镜头在 §03 无台词，跳过台词审计' : '产物句柄缺失，跳过台词审计',
        })
      } else {
        // 产物名作句柄首调可能被后端 0.1s 前置 500 拒收——transcribeAudio 的
        // 自愈路径（反查画布节点 → 本地资产重传 → 换名重试）会兜住。
        let utterances: AuditUtterance[] | null = null
        let asrError: string | undefined
        try {
          const auditSignal = input.signal !== undefined
            ? AbortSignal.any([input.signal, AbortSignal.timeout(SHOT_AUDIT_TIMEOUT_MS)])
            : AbortSignal.timeout(SHOT_AUDIT_TIMEOUT_MS)
          const raw = await transcribeAudio(input.filename, auditSignal, { registry: input.registry, projectId: input.projectId })
          const { doc } = buildAsrTranscript(raw.txtWord, raw.txtSegment)
          utterances = doc === null
            ? []
            : doc.segments.map((segment) => ({ startSec: segment.start, endSec: segment.end, text: segment.text }))
        } catch (cause) {
          asrError = (cause instanceof Error ? cause.message : String(cause)).slice(0, 80)
        }
        if (utterances === null) {
          parts.push({ name: '台词', verdict: 'skipped', summary: `台词审计跳过（ASR 未出结果：${asrError ?? '未知原因'}）` })
        } else {
          const result = auditDialogue(expected, utterances)
          parts.push({ name: '台词', verdict: result.verdict, summary: result.summary, issues: result.issues })
        }
      }
    }
  } catch (cause) {
    parts.push({ name: '台词', verdict: 'skipped', summary: `台词审计跳过（${(cause instanceof Error ? cause.message : String(cause)).slice(0, 80)}）` })
  }

  return { record: combineAuditParts(parts), acceptance }
}

/** 把审计结论写回产物节点：审计在节点落盘前执行，结论经 `auditNodeField` 嵌入节点对象，无需独立写盘。 */

/**
 * 共享结算：把已下载的产物字节落盘为资产，并写入画布节点（Host 是画布唯一真相源）。
 *
 * 资产命名 / ffmpeg 实测时长与分辨率 / 血缘反查 / 分镜编组 / 版本取代 / 节点重试
 * 原地更新——正常生成与重启恢复两条路径必须走同一份实现，否则「恢复出来的节点」
 * 与「正常生成的节点」字段口径必然分叉。
 */
async function persistGeneratedAsset(options: PersistAssetOptions): Promise<GenerateResult> {
  const { registry, tool, projectId, params, dramaFilename, generationId, routeModel, isVideo, size, warnings, healedNames, ext, signal } = options
  // 结算过程中可能被改写（去音轨后字节长度变了），故不留 const 绑定。
  let bytes = options.bytes
  const finalFilename = dramaFilename

  // CV-099 的单镜兜底（时长钳制）依赖项目 plan：结算可由恢复路径触发（无原调用
  // 闭包），故在此按 registry 现状重取，与 generateAsset 头部的口径一致。
  const projects = await registry.list()
  const project = projects.find((entry) => entry.id === projectId)
  const planTotal = project?.plan?.targetDuration
  const perShotFallback = (base: number): number => (planTotal !== undefined ? Math.min(base, planTotal) : base)

  const assetId = newAssetId()
  const extension = ext ?? (isVideo ? 'mp4' : 'png')
  const filename = `${assetId}.${extension}`
  const directory = registry.assetsDir(projectId)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, filename), bytes)
  // 「音频」开关：后端没有音轨开关，且实测产物**默认自带原生音轨**（
  // av-timeline-plan §4.5）——所以「关」只能在这里落地：产物先落盘，再就地
  // 流拷贝摘掉音轨，后续探测/资产历史/节点读的都是同一路径。
  // 放在 recordAssetHistory 之前，让资产账的字节大小是真实（去音轨后）值。
  if (shouldStripAudio({ isVideo, ...(params.generateAudio === undefined ? {} : { generateAudio: params.generateAudio }) })) {
    const stripped = await stripAudioTrack({
      path: join(directory, filename),
      bytes,
      ...(signal !== undefined ? { signal } : {}),
    })
    bytes = stripped.bytes
    if (stripped.note !== undefined) warnings.push(stripped.note)
  }
  // CV-246：生成产物入历史账（图/视频统一走这里，失败不阻断生成主流程）。
  await recordAssetHistory(registry, projectId, { file: filename, tool, size: bytes.length }).catch(() => {})

  // 同源相对路径：渲染进程与 webServer 同源，相对 URL 自动解析到当前端口，
  // 桌面重启换端口也不失效（此前写死 127.0.0.1:<port> 在端口变化后会 404）。
  const url = `/canvas-studio/assets/${projectId}/${filename}`
  // 绝对路径随回执一起给模型：相对 URL 拼到 cwd 会多一层 projectId（真机 L72 实测
  // read_image not found），模型不该猜落盘位置。只在上一步 writeFile 成功后给。
  const diskPath = join(directory, filename)

  // CV-140：把「请求时长」换成「真实时长」。`duration` 是画布角标 / 时间线 /
  // list_shots / 合成时长锚点的共同数据源——存请求值等于拿没校准的尺子量音画
  // 同步（实测请求 5s → 真实 5.167s，H3 按帧率量化成 124 帧）。产物刚落本地盘，
  // 就地探测；ffmpeg 不可用或探测失败时回退请求值并留 warning，不阻断生成。
  const declaredDuration = isVideo
    ? clampDuration(params.duration, perShotFallback(tool === 'video_composite' ? 10 : 5))
    : undefined
  let mediaDuration = declaredDuration
  // CV-188：视频侧的真实分辨率**以实测为准**。
  //
  // 为什么不能信 `size`（档位表推算值）：视频端点的像素由**供应商**决定，Drama 现按档
  // 发 `megapixels`（默认 720p→1.0MP）但后端实际口径仍可能与档位不符，落盘必须以 ffmpeg
  // 实测值为准。拿 `size` 落 `mediaWidth/mediaHeight` 会让详情面板给每个视频显示一个假数字，
  // 而且后端哪天改了档位口径，这个假数字会**静默**跟着错（客户端只在 mediaWidth
  // 为 undefined 时用自然尺寸回填 ⇒ 已写入的错值永不被纠正）。
  // 与 CV-140 的时长共用同一次 `ffmpeg -i`，零额外开销；探测失败才回退声明值。
  let mediaSize = size
  let display = frameSizeOf(size)
  if (tool === 'image_fix') {
    // image2fix 不收 width/height，产物尺寸跟随输入图 —— 与 image_generate 的
    // 「声明 = 真实」（P0-c）不同，这里必须实测（CV-202）。产物是 ComfyUI PNG，
    // 直接解析 IHDR 零开销；非 PNG 解析失败时回退档位声明值（与视频侧探测失败
    // 的处置同型，不另报 warning —— 失败时框比例按默认画幅算，客户端 5% 阈值外
    // 自会校正）。
    const real = pngSizeOf(bytes)
    if (real !== null) {
      mediaSize = real
      display = frameSizeOf(real)
    }
  }
  if (isVideo && declaredDuration !== undefined) {
    const probed = await probeMediaInfo(join(directory, filename), undefined, signal)
    if (probed.duration > 0) {
      mediaDuration = probed.duration
    } else {
      warnings.push(`未能探测产物真实时长，本次按请求值 ${declaredDuration}s 记录（后续音画对齐可能偏一帧量级）。`)
    }
    // 分辨率侧**不单独报 warning**：时长与分辨率出自同一次 `ffmpeg -i`，探测不通时
    // 上面那条已经说了「探测不可用」——再加一条只是把同一件事说两遍。回退值是档位
    // 声明值（与用户选的档自洽），不是旧的硬编码 1280×720。
    if (probed.width !== undefined && probed.height !== undefined && probed.width > 0 && probed.height > 0) {
      mediaSize = { width: probed.width, height: probed.height }
    }
  }
  // 两个字段同写同不写，避免出现「有 duration 无 declaredDuration」的半截节点。
  const durationFields = mediaDuration === undefined
    ? {}
    : { duration: mediaDuration, ...(declaredDuration !== undefined ? { declaredDuration } : {}) }

  // Persist a canvas node the moment the asset lands on disk (Host is the
  // source of truth). The client reloads the canvas document on tool/result,
  // so a successful generation shows on the canvas even if the conversation
  // event's rendered text carries no usable URL.
  // 血缘：sourceUrls（agent 显式提供）与 filename 反查（确定性，不依赖模型
  // 自觉）取并集——生成参数里的 filename(s) 都是素材节点的
  // Drama 文件名，可精确还原参考了哪些画布节点；shotNodeIds 是分镜卡
  // （CV-027），让关键帧/视频连到所属分镜并右侧落位。
  const canvasNodes = (await registry.readCanvas(projectId)).nodes
  // OPT-13+14（2026-10-26）：**素材落位预对账** —— 分辨率与分镜窗口在落位时就给
  // 决策点，不拖到渲染 warning 里重复出现（session 实证：同一「上采样 1.5×」提示
  // 在 5 次渲染里重复、无人执行「重出」建议 —— 发现太晚，决策成本已被稀释）。
  // 窗口来源 = 分镜卡节点自带的 declaredDuration/declaredFrames（seed 落卡时写入），
  // 不需要读 storyboard 文件。纯函数判定在 resolution-check.ts（与渲染链核对同域）。
  if (isVideo && mediaDuration !== undefined && mediaDuration > 0) {
    // 交付基线取**项目声明的视频档位**（`plan.videoResolution`），没声明就不判。
    //
    // 改造前这里不传 baseline、走写死的 1280×720 —— 那时 480P 只是「草稿档」，
    // 拿 720p 当基线尚可。2026-10-27 拍板后 480P 成了**正式默认档**，纯 480P 项目
    // 每一镜都会收到「素材 864×480 低于 1280×720 基线，上采样 1.5×」的误报，
    // 而成片本来就是 864×480，压根没有上采样。误报的代价比漏报大得多（agent 会
    // 学会无视整条体检），所以：项目没声明交付档就**不判**。
    // `?.()` 防御式调用：测试注入的 registry mock 可能不带 getProject。
    const deliveryId = (await registry.getProject?.(projectId))?.plan?.videoResolution
    const resolutionNote = deliveryId === undefined
      ? null
      : placementResolutionWarning(mediaSize.width, mediaSize.height, frameOf(deliveryId, params.aspectRatio))
    if (resolutionNote !== null) warnings.push(resolutionNote)
    const boundShotCards = (params.shotNodeIds ?? [])
      .map((id) => canvasNodes.find((node) => node.id === id))
      .filter((node): node is StudioCanvasNode => node !== undefined)
    for (const card of boundShotCards) {
      const windowSec = typeof card.declaredDuration === 'number' && card.declaredDuration > 0
        ? card.declaredDuration
        : typeof card.declaredFrames === 'number' && card.declaredFrames > 0
          ? card.declaredFrames / 24 // CV-142：declaredFrames 是 24fps 帧数
          : undefined
      if (windowSec === undefined) continue
      const durationNote = placementDurationWarning(mediaDuration, windowSec)
      if (durationNote !== null) warnings.push(durationNote)
    }
  }
  // A-1 路径 A：血缘反查用自愈后的新句柄——画布上的源节点 filename 已被自愈改写，
  // 用旧句柄查不中（连线缺失）。
  const healedName = (name: string | undefined): string | undefined =>
    name === undefined ? undefined : healedNames?.get(name) ?? name
  const lineageNames = [healedName(params.filename), healedName(params.filenameTail), ...(params.filenames ?? []).map(healedName)]
  const resolvedSources = mergeSourceIds(
    mergeSourceIds(
      resolveSourceIds(canvasNodes, params.sourceUrls),
      resolveSourceIdsByFilename(canvasNodes, lineageNames),
    ),
    params.shotNodeIds ?? [],
  )
  // CV-031：来源节点（关键帧）挂着分镜卡时自动继承——模型漏传 shotRefs 也
  // 不断链（实测各项目视频全部只连关键帧，即此根因）。
  const sourceIds = mergeSourceIds(resolvedSources, inheritShotCardIds(canvasNodes, resolvedSources))

  // CV-507：镜头机械审计（零 VLM / 零生成积分）——画幅 + 台词与故事板 §03 比对。
  // 刻意跑在节点落盘**之前**、把结论直接嵌进节点对象：单次写盘、无二次读改写窗口
  //（工具结果返回前客户端不会刷新画布，ASR 的几秒延迟不拖慢任何可见性）。
  // 整段兜底 try/catch：审计是附属信息，任何意外都不能连累一次已经成功的生成。
  // **FAIL 只报告不重出**——重出决策权在用户（方案 D3），agent 也不得基于目测发起重出。
  let auditOutcome: ShotAuditOutcome | undefined
  if (isVideo) {
    try {
      const explicitShotIds = params.shotNodeIds ?? []
      const lineageShotIds = sourceIds.filter((id) => canvasNodes.some((candidate) => candidate.id === id && isShotCard(candidate)))
      auditOutcome = await runShotAudit({
        registry,
        projectId,
        ...(finalFilename !== undefined ? { filename: finalFilename } : {}),
        ...(params.aspectRatio !== undefined ? { requestedAspect: params.aspectRatio } : {}),
        width: mediaSize.width,
        height: mediaSize.height,
        boundShotCardIds: [...new Set([...explicitShotIds, ...lineageShotIds])],
        ...(signal !== undefined ? { signal } : {}),
      })
    } catch (cause) {
      warnings.push(`机械审计执行失败（不阻断生成）：${cause instanceof Error ? cause.message : String(cause)}`)
      auditOutcome = undefined
    }
  }
  // 全部分项都 skipped（无故事板 / 无画幅 / 无台词）时不写 shotAudit、不进回执——
  // 纯噪音；部分执行（如画幅通过 + 台词跳过）照常记录。
  const auditNodeField = auditOutcome !== undefined && auditOutcome.record.verdict !== 'skipped'
    ? { shotAudit: auditOutcome.record }
    : {}

  // CV-108：本次产物的落点节点 id 与被取代的旧版 id（回传给工具，供 agent
  // 精确引用 clipIds / replaces，无需再猜节点是哪张卡）。
  let createdNodeId: string | undefined
  let supersededIds: string[] = []
  // 节点级重试（params.retryOf）：原地更新已有节点，保留 id/位置/血缘/编组，
  // 边不增加（plan §7.8 标准 2）。普通生成则追加新节点。
  // CV-195：写入收敛到 `overwriteNodeAsset` —— 与音频 / 四视图 / 抽帧共用同一份
  // 「原地换一版」实现（旧版这里是内联的第二份）。
  if (params.retryOf !== undefined) {
    createdNodeId = await overwriteNodeAsset(registry, projectId, params.retryOf, {
      url,
      ...(finalFilename !== undefined ? { filename: finalFilename } : {}),
      // 重出 = 新的一笔账：覆盖掉旧 id，否则「重试后耗多少」会永远显示第一次的数
      //（旧 generationId 指向的那笔 commit 与本次无关）。
      ...(generationId !== undefined ? { generationId } : {}),
      // BUG-019：重试原地重写同样刷新路由证据（路由按当次提交现算，可能改道）。
      ...(routeModel !== undefined ? { routeModel } : {}),
      width: display.width,
      height: display.height,
      mediaWidth: mediaSize.width,
      mediaHeight: mediaSize.height,
      operationType: operationTypeOf(tool, params),
      toolName: tool,
      // A-1 路径 A：重试原地重写同样用自愈后的句柄（详情读数与实际提交一致）。
      generationPrompt: replaceValuesInPromptJson(generationPromptOf(params), healedNames),
      ...(isVideo ? { duration: clampDuration(params.duration, perShotFallback(tool === 'video_composite' ? 10 : 5)) } : {}),
      ...(isVideo && params.shotTransition !== undefined ? { shotTransition: params.shotTransition } : {}),
      ...(isVideo && params.segmentIndex !== undefined ? { segmentIndex: params.segmentIndex } : {}),
      ...auditNodeField,
    })
  } else {
    // CV-024：落点 = 血缘来源右侧（自动反查的 sourceIds），不再全叠在原点。
    const placement = deriveNodePlacement(canvasNodes, sourceIds, display.width, display.height)
    // CV-080：按血缘里的分镜卡镜号 / 提示词摘要命名（无 title 时渲染层回退泛化标签）。
    const shotCards = sourceIds
      .map((id) => canvasNodes.find((node) => node.id === id))
      .filter((node): node is StudioCanvasNode => node !== undefined && isShotCard(node))
    // REQ-043 写口①（2026-12-24）：视频节点首次生成时，把所属分镜卡的母语原文同批落成
    // `params.brief` 快照（见 `attachBriefSnapshot`）。无分镜卡 / 卡面反解失败 ⇒ 不落
    // brief，节点仍走 legacy 英文层。重试分支不重抓（保留用户改过的 brief）。
    const baseGenerationPrompt = replaceValuesInPromptJson(generationPromptOf(params), healedNames)
    const nodeGenerationPrompt = isVideo
      ? attachBriefSnapshot(baseGenerationPrompt, shotCards[0])
      : baseGenerationPrompt
    const nodeTitle = mediaNodeTitle({ isVideo, shotTitles: shotCards.map(node => node.title ?? ''), prompt: params.prompt })
    // CV-108：同镜位版本链。视频产物落盘前先算取代关系——指纹相同（同参考图
    // + 同时长 + 同分镜卡）视为重复生成，agent 显式传 replaces 视为返工新版，
    // 命中者一律标记失效，不再进默认合成。图片侧（CV-159）只吃显式 replaces
    //（样张重出取代旧样张，旧图退出参考池），不做指纹判重——参考图多版本是有意的。
    // CV-108：指纹用**请求值**（declaredDuration）而非探测真值——同样输入必然
    // 落到同一个请求时长，指纹稳定；真值含帧量化尾数，不参与判重。
    const nodeDuration = declaredDuration
    const supersedePlan = isVideo
      ? planSupersede(canvasNodes, {
          toolName: tool,
          ...(params.filename !== undefined ? { filename: params.filename } : {}),
          ...(params.filenames !== undefined ? { filenames: params.filenames } : {}),
          ...(nodeDuration !== undefined ? { duration: nodeDuration } : {}),
          ...(params.shotNodeIds !== undefined ? { shotNodeIds: params.shotNodeIds } : {}),
          // CV-222/CV-277：血缘派生的分镜卡只作**兜底**——`shotNodeIds`（显式
          // shotRefs）非空时 planSupersede 只用显式；显式为空且本列表恰好一张时
          // 才回退，多张一律拒绝自动取代（多张 = 跨了多个镜位，判不准）。
          ...(shotCards.length > 0 ? { anchorShotCardIds: shotCards.map((node) => node.id) } : {}),
          ...(params.segmentIndex !== undefined ? { segmentIndex: params.segmentIndex } : {}),
        }, params.replaces)
      : planSupersede(canvasNodes, {}, params.replaces, 'image')
    const node: StudioCanvasNode = {
      id: assetId,
      kind: isVideo ? 'video' : 'image',
      url,
      ...(finalFilename !== undefined ? { filename: finalFilename } : {}),
      // BUG-019：模型路由证据（图像链路；见 contracts/canvas.ts routeModel 注）。
      ...(routeModel !== undefined ? { routeModel } : {}),
      ...(nodeTitle !== undefined ? { title: nodeTitle } : {}),
      // 图片产物默认成为可复用参考（参考托盘 / list_references 来源）；
      // 视频暂不直接作为工具参考图，故不标记。
      ...(isVideo ? {} : { isReference: true, referenceRole: 'image' as const }),
      x: placement.x,
      y: placement.y,
      width: display.width,
      height: display.height,
      createdAt: Date.now(),
      toolName: tool,
      ...(generationId !== undefined ? { generationId } : {}),
      runId: assetId,
      origin: 'agent',
      sourceIds,
      operationType: operationTypeOf(tool, params),
      // A-1 路径 A：同上——新节点落卡也用自愈后的句柄。
      generationPrompt: nodeGenerationPrompt,
      mediaWidth: mediaSize.width,
      mediaHeight: mediaSize.height,
      ...durationFields,
      ...(isVideo && params.shotTransition !== undefined ? { shotTransition: params.shotTransition } : {}),
      ...(isVideo && params.segmentIndex !== undefined ? { segmentIndex: params.segmentIndex } : {}),
      ...auditNodeField,
      ...(supersedePlan.supersedeIds.length > 0
        ? { shotVersion: supersedePlan.version, supersedes: supersedePlan.supersedeIds }
        : {}),
    }
    // CV-079：有分镜卡血缘时并入「分镜 N · 素材」组（不存在则建组）；无
    // 分镜卡保持 appendCanvasNode 旧行为。整体写盘替代单节点追加。
    const shotCard = shotCards[0]
    if (shotCard !== undefined) {
      await registry.writeCanvas(projectId, attachShotGroup(canvasNodes, shotCard, node))
    } else {
      await registry.appendCanvasNode(projectId, node)
    }
    // CV-108：把被取代的旧版标记失效（新节点已落盘，二次写盘补 supersededBy）。
    if (supersedePlan.supersedeIds.length > 0) {
      const persisted = (await registry.readCanvas(projectId)).nodes
      // D-3（2026-10-03）：supersede 下游改写——旧版的 filename/url 若还被其他
      // 节点的 generationPrompt 引用，同步改写为新版（与 overwriteNodeAsset/C-10
      // 同一份 replaceValuesInPromptJson 实现），否则「重出样张 / 返工」后下游
      // 视频永远引用旧图（用户要求：画布先于视频生成调整引用）。
      const replacements = new Map<string, string>()
      for (const oldId of supersedePlan.supersedeIds) {
        const oldNode = persisted.find(candidate => candidate.id === oldId)
        if (oldNode === undefined) continue
        if (oldNode.filename !== undefined && node.filename !== undefined && oldNode.filename !== node.filename) {
          replacements.set(oldNode.filename, node.filename)
        }
        if (oldNode.url !== undefined && node.url !== undefined && oldNode.url !== node.url) {
          replacements.set(oldNode.url, node.url)
        }
      }
      const rewritten = replacements.size > 0
        ? persisted.map(candidate => {
            if (candidate.id === node.id || candidate.generationPrompt === undefined) return candidate
            const generationPrompt = replaceValuesInPromptJson(candidate.generationPrompt, replacements)
            return generationPrompt === candidate.generationPrompt ? candidate : { ...candidate, generationPrompt }
          })
        : persisted
      await registry.writeCanvas(projectId, applySupersede(rewritten, node.id, supersedePlan.supersedeIds))
    }
    supersededIds = supersedePlan.supersedeIds
    createdNodeId = node.id
  }

  // CV-188：视频侧回**实测**像素（图片侧实测 = 声明，见 P0 探针结论）；
  // `mediaSize` 在探测失败时已回退 `size`，故此处恒有值。
  const result: GenerateResult = { url, diskPath, width: mediaSize.width, height: mediaSize.height }
  // CV-140：回传真实时长（探测失败时即请求值），下游按它算成片总长。
  if (isVideo && mediaDuration !== undefined) result.duration = mediaDuration
  if (finalFilename !== undefined) result.filename = finalFilename
  if (createdNodeId !== undefined) result.nodeId = createdNodeId
  if (supersededIds.length > 0) result.superseded = supersededIds
  if (auditOutcome !== undefined && auditOutcome.record.verdict !== 'skipped') {
    // D6：验收要素只进回执（供用户对照验收），不进节点审计记录。
    const receiptDetails = auditOutcome.acceptance.length > 0
      ? [...auditOutcome.record.details, ...auditOutcome.acceptance]
      : auditOutcome.record.details
    result.audit = { ...auditOutcome.record, details: receiptDetails }
  }
  if (warnings.length > 0) result.warnings = warnings
  return result
}

/**
 * 恢复结算：把「重启前已提交、后端已完成」的异步视频任务产物下载并落盘。
 *
 * 由 video-jobs.ts 的恢复轮询在任务 `completed` 后回调（`deps.settle` 注入——
 * video-jobs 不 import 本模块，避免成环）。成功后把台账置 `settled`（终态）；
 * 失败时保持 `completed`，恢复循环下一轮重试 / 重启后再试。
 */
export async function settleDramaVideoJob(
  record: DramaVideoJobRecord,
  registry: ProjectRegistry,
  signal?: AbortSignal,
): Promise<void> {
  const result = record.result
  if (result === undefined) {
    // 台账记录缺产物：数据完整性问题（正常流不可能发生——completed 才会带 result）。
    throwError('CS-DEV-ERR', { detail: '恢复结算：台账记录缺少产物信息（result），无法下载落盘' })
  }
  const params = JSON.parse(record.params) as GenerateParams
  const bytes = await downloadBytes(result.fullUrl, signal, {
    maxBytes: MEDIA_DOWNLOAD_MAX_BYTES,
    timeoutMs: MEDIA_DOWNLOAD_TIMEOUT_MS,
    label: '恢复结算下载',
  })
  // 恢复结算这条路径没有 project 对象，但档位决策必须与初次生成同源 —— 同样读项目预置，
  // 否则「项目锁 1080P」的片子一旦走到恢复路径，节点框会按设置页档位算（比例差虽 <1%，
  // 但读数会与同一项目的其它节点不一致）。
  const planResolution = (await registry.getProject(record.projectId))?.plan?.videoResolution
  await persistGeneratedAsset({
    registry,
    tool: record.toolName,
    projectId: record.projectId,
    params,
    bytes,
    dramaFilename: result.filename,
    isVideo: true,
    size: sizeForAspectRatio(params.aspectRatio ?? runtime().defaultAspectRatio(), resolutionOf(params, 'video', planResolution)),
    warnings: [],
    ...(signal !== undefined ? { signal } : {}),
  })
  await updateDramaJobStatus(registry, record.projectId, record.jobId, 'settled')
}

// 导出供 host-tools.ts 中 upload_image 工具使用。
export { uploadImage, resolveImageUrl }

/**
 * C1：基于角色设计图/定妆照生成四视图立绘（白底：正面特写/侧面全身/背面全身，
 * Drama `image2character` qwen_4view_char_2step 工作流），并建立项目级
 * 一致性资产卡（StudioAsset）。CV-122：锚点 = 四视图拼图整图（上游官方
 * reference-sheet 用法——拼图自带角色/视角标签，下游直接整图作参考），
 * 不再切分：2026-09-11 收敛时 `image2splitegrid` 端点与 storyboard_split 工具
 * 已一并删除，由此砍掉整类切分 500 故障与逐片下载/上传开销。
 */
export interface CharacterSheetParams {
  /** 角色设计图/定妆照在 Drama Backend 的服务器文件名（来自 upload_image）。 */
  filename: string
  /** 资产卡显示名（如「女主」）。 */
  assetName: string
  /** 冻结的 SAME 块文本：外貌/发型/服装/配色/光感固定描述。 */
  lockedPrompt: string
  /** 负面约束（如「不更换服装」），可选。 */
  negativePrompt?: string
  /** 设计图的画布产物 URL（反查节点、画血缘箭头），可选。 */
  sourceUrls?: string[]
  /**
   * CV-195：节点级重试的**原地重写**目标（节点 id，即资产卡锚点节点）。
   * 给了就复用该节点 id 重出四视图（资产卡锚点不变、不会多出第二张卡）；
   * 不给就新铸节点。只由 `generateAsset` 的重放适配传入。
   */
  retryOf?: string
}

export interface CharacterSheetResult {
  /** 四视图拼图的同源 URL（画布节点已落盘，即资产卡唯一锚点）。 */
  url: string
  /** 建立/更新的资产卡 id。 */
  assetId: string
  /** 资产卡显示名。 */
  name: string
  /** 四视图拼图的 Drama 文件名（可直接用于 image_generate / video_composite 的 filenames）。 */
  filename: string
}

/**
 * C2：资产卡槽位解析——**同名即覆盖**（复用原 id），不同名才新建。
 * 冻结的 lockedPrompt 写错时，重调 character_sheet 传同名即可整体更新，
 * 不会在注册表里堆积同角色的多张卡。
 * @param assets - 项目现有资产卡。
 * @param name - 本次资产卡显示名。
 * @param mint - 新建时生成 id 的回调（测试可注入确定性 id）。
 */
export function resolveAssetSlot(
  assets: readonly StudioAsset[] | undefined,
  name: string,
  mint: () => string,
): { id: string; replacing: boolean } {
  const hit = assets?.find((entry) => entry.name === name)
  return hit !== undefined ? { id: hit.id, replacing: true } : { id: mint(), replacing: false }
}

export async function generateCharacterSheet(
  registry: ProjectRegistry,
  projectId: string,
  params: CharacterSheetParams,
  signal?: AbortSignal,
): Promise<CharacterSheetResult> {
  // 1) 四视图立绘（确定性 ComfyUI 工作流，图片级超时）。
  // CV-155：参考图容错与 runGeneration.callWithFallback 同一不变式（输入 filename
  // 是 Drama temp/ 临时名，后端重启清存储后「名字还在、文件没了」，实测报笼统的
  // 500 Internal Server Error）。自愈已抽到 healReferenceFilename —— 与 analyzeImage
  // **共用同一份实现**，避免两处各写一遍后再度漂移（CV-116 式）。反查不中时抛原始错误。
  // 迁移 B3-2：业务 API image.krea2 @ image2character（恰 1 张参考、无 prompt），
  // 产物经 content 端点下载（字节直用，跳过 remote URL 二次下载）。
  const fetchSheet = async (image: string): Promise<BusinessGenerationOutcome> => {
    const final = await runBusinessImage('character_sheet', {
      model: MODEL_ROUTE_TABLE.character4v.model,
      operation: 'image2character',
      input: {},
      refs: [{ assetId: image, role: 'image' }],
    }, { label: '角色四视图', ...(signal !== undefined ? { signal } : {}) })
    return { bytes: final.bytes, generationId: final.generationId, ext: final.ext }
  }
  const sheet = await fetchSheet(params.filename).catch(async (cause) => {
    if (!isBadReferenceError(cause)) throw cause
    const fresh = await healReferenceFilename(registry, projectId, params.filename, signal, { fresh: true })
    if (fresh === null) throw cause
    return fetchSheet(fresh)
  })
  const sheetBytesDirect = sheet.bytes
  const sheetExt = sheet.ext
  const sheetDramaName = sheet.generationId

  // 2) 拼图下载落盘 + 落画布节点（资产卡唯一锚点）。资产卡 id 在此提前生成，
  // 拼图节点携带，保证节点 → 资产卡的双向可追溯。
  const canvas = await registry.readCanvas(projectId)
  // P0-1（断链根治）：四视图节点的 generationPrompt 是非标准形态 `{image, step}`，
  // 不经过 generationPromptOf —— 单独补齐参考位来源记录（只落 generationPrompt，
  // 不进后端请求体；未命中时不留 refSources 键，旧形状不变）。
  const sheetRefParams: GenerateParams = { prompt: '', filename: params.filename }
  await attachMissingReferenceSources(registry, projectId, sheetRefParams, canvas.nodes)
  const sheetGenerationPrompt = JSON.stringify({
    image: params.filename,
    step: 'four-view',
    ...(sheetRefParams.refSources !== undefined ? { refSources: sheetRefParams.refSources } : {}),
  })
  const sourceIds = mergeSourceIds(
    resolveSourceIds(canvas.nodes, params.sourceUrls),
    resolveSourceIdsByFilename(canvas.nodes, [params.filename]),
  )
  // C2：同名卡命中即覆盖（冻结文案写错时重调即可更新），不另建卡。
  const slot = resolveAssetSlot(canvas.assets, params.assetName, newAssetId)
  const assetId = slot.id
  const directory = registry.assetsDir(projectId)
  await mkdir(directory, { recursive: true })
  const sheetBytes = sheetBytesDirect
  // CV-195：重试时**复用原节点 id**（既作节点 id 也作文件名）。资源路由是
  // no-store，同名文件不会被浏览器缓存 ⇒ 重出后画布上那张图立刻更新；同时资产卡
  // 的锚点节点 id 不变，不会多出第二张卡。
  const sheetNodeId = params.retryOf ?? newAssetId()
  const sheetFile = `${sheetNodeId}.${sheetExt ?? 'png'}`
  await writeFile(join(directory, sheetFile), sheetBytes)
  // CV-246：角色四视图入历史账（失败不阻断主流程）。
  await recordAssetHistory(registry, projectId, { file: sheetFile, tool: 'character', size: sheetBytes.length }).catch(() => {})
  const sheetUrl = `/canvas-studio/assets/${projectId}/${sheetFile}`
  // CV-229：四视图拼图的**节点框必须落盘即正确**。
  //
  // 拼图分辨率只有下载完才知道（后端产物 1808×1024），此前一律写 DEFAULT_NODE_SIZE
  // （占位 260×228），指望客户端「媒体长边 480」的校正兜回来。实测那张网并没有落地
  // （画布上 6/6 个定妆照/末帧节点至今没有 mediaWidth，见 STATUS §4 CV-229），于是
  // 定妆照卡一直比同画布的普通图片卡小一圈（用户报障），而且详情面板读不到分辨率。
  // 字节就在手里，就地解析 IHDR 换算成节点框 —— 与 image_fix（CV-202）同一手法，
  // 非 PNG 解析失败时回退占位尺寸。
  const sheetSize = pngSizeOf(sheetBytes)
  const sheetBox = sheetSize !== null ? frameSizeOf(sheetSize) : { ...DEFAULT_NODE_SIZE }
  // 落点：血缘来源右侧（与普通媒体卡同一条 `deriveNodePlacement` 口径）。
  // 2026-12-15 真机：此前写死 `(0,0)`，新出的定妆照直接叠在画布原点，只有用户手点
  // 「整理布局」才会归位（那次画布上 6 个节点压在原点）。
  const sheetPlacement = deriveNodePlacement(canvas.nodes, sourceIds, sheetBox.width, sheetBox.height)
  // D-3（2026-10-03）：给新拼图换 Drama 句柄并写回节点——下游改写需要「可用的
  // 新句柄」，否则 filenames 里只能继续留旧句柄（= 旧形象仍在被引用）。与
  // 「节点 filename 恒为后端当前可用名」的不变式一致；manifest 记账由
  // promoteAssetFile 顺手完成（未来自愈可用）。
  const sheetHandle = await promoteAssetFile(registry, projectId, sheetFile).catch(() => undefined)
  const sheetNode: StudioCanvasNode = {
    id: sheetNodeId,
    kind: 'image',
    url: sheetUrl,
    ...(sheetHandle !== undefined ? { filename: sheetHandle } : {}),
    isReference: true,
    referenceRole: 'character',
    x: sheetPlacement.x,
    y: sheetPlacement.y,
    // C10：用统一出口（画面 + 镜头条 chrome），不写 260×180 —— 那是画面尺寸。
    // CV-229：尺寸优先取**实测**（拼图 IHDR），解析不出才回退占位。
    width: sheetBox.width,
    height: sheetBox.height,
    ...(sheetSize !== null ? { mediaWidth: sheetSize.width, mediaHeight: sheetSize.height } : {}),
    createdAt: Date.now(),
    toolName: 'character_sheet',
    generationId: sheet.generationId,
    runId: sheetNodeId,
    origin: 'agent',
    sourceIds,
    // DD-09 修复：资产卡四视图拼图属「定妆」段（过去写 text-to-image → 被算成
    // 关键帧，而定妆段永远是空的）。
    operationType: 'character-sheet',
    generationPrompt: sheetGenerationPrompt,
    assetId,
  }
  // CV-195：节点级重试原地重写（id 已复用，故资产卡锚点无需搬动）。
  if (params.retryOf !== undefined) {
    await overwriteNodeAsset(registry, projectId, params.retryOf, {
      url: sheetUrl,
      assetId,
      // CV-229：重出后拼图分辨率同样以实测为准（与图片侧 retryOf 同一处置）。
      width: sheetBox.width,
      height: sheetBox.height,
      ...(sheetSize !== null ? { mediaWidth: sheetSize.width, mediaHeight: sheetSize.height } : {}),
      generationId: sheet.generationId,
      generationPrompt: sheetGenerationPrompt,
    })
  } else {
    await registry.appendCanvasNode(projectId, sheetNode)
  }

  // 3) 建立资产卡。锚点 = 四视图拼图整图单节点（CV-122：不再切分——
  // 上游官方 reference-sheet 用法，拼图整图直接作下游参考）。
  const anchorNodeIds = [sheetNodeId]
  // 覆盖场景：先把不再属于本卡的旧锚点节点摘干净，再写卡片，避免旧分图
  // 继续以 assetId 冒充当前锚点（同名覆盖的语义 = 换掉锚点与冻结描述）。
  // D-3（2026-10-03）：覆盖前记录旧锚点——新拼图落地后把下游 generationPrompt
  // 的旧句柄/旧 URL 改写为新版（用户要求「画布先于视频生成调整引用」），旧锚点
  // 节点标 supersededBy 退出参考池（list_references 的 active 过滤即时生效）。
  const replacedAnchorNodes = slot.replacing
    ? (await registry.readCanvas(projectId)).nodes
        .filter(node => node.assetId === assetId && !anchorNodeIds.includes(node.id))
    : []
  if (slot.replacing) await registry.releaseAssetNodes(projectId, assetId, anchorNodeIds)

  // D-3：覆盖后的下游改写——旧锚点的句柄/URL 同步为新拼图，旧锚点标
  // supersededBy 退出参考池（与 supersede 路径同一份 replaceValuesInPromptJson）。
  if (replacedAnchorNodes.length > 0) {
    const persisted = (await registry.readCanvas(projectId)).nodes
    const replacements = new Map<string, string>()
    for (const oldNode of replacedAnchorNodes) {
      if (oldNode.filename !== undefined && sheetNode.filename !== undefined && oldNode.filename !== sheetNode.filename) {
        replacements.set(oldNode.filename, sheetNode.filename)
      }
      if (oldNode.url !== undefined && oldNode.url !== sheetUrl) {
        replacements.set(oldNode.url, sheetUrl)
      }
    }
    const rewrite = (candidate: StudioCanvasNode): StudioCanvasNode => {
      const isOld = replacedAnchorNodes.some(oldNode => oldNode.id === candidate.id)
      if (!isOld && candidate.generationPrompt === undefined) return candidate
      const next: StudioCanvasNode = { ...candidate }
      if (candidate.generationPrompt !== undefined) {
        const generationPrompt = replaceValuesInPromptJson(candidate.generationPrompt, replacements)
        if (generationPrompt !== candidate.generationPrompt) next.generationPrompt = generationPrompt
      }
      if (isOld && candidate.supersededBy === undefined) next.supersededBy = sheetNodeId
      return next
    }
    await registry.writeCanvas(projectId, persisted.map(rewrite))
  }
  await registry.upsertAsset(projectId, {
    id: assetId,
    name: params.assetName,
    role: 'character',
    anchorNodeIds,
    lockedPrompt: params.lockedPrompt,
    ...(params.negativePrompt !== undefined ? { negativePrompt: params.negativePrompt } : {}),
    createdAt: Date.now(),
  })

  return { url: sheetUrl, assetId, name: params.assetName, filename: sheetDramaName ?? params.filename }
}

// ---------------------------------------------------------------------------
// CV-157（Look Phase 2）：Look 卡 —— 全片视觉基调的资产化
// ---------------------------------------------------------------------------

/**
 * Look 卡名前缀：与角色卡/场景卡共用一份 `assets` 注册表且「同名即整体覆盖」，
 * 撞名会静默换掉另一张卡（角色卡被 Look tokens 覆盖 = 全片角色描述错乱）。
 */
export const LOOK_CARD_PREFIX = 'Look · '

/** 归一 Look 卡名（幂等）：缺前缀则补上，已带前缀原样返回。 */
export function normalizeLookCardName(name: string): string {
  const trimmed = name.trim()
  return trimmed.startsWith(LOOK_CARD_PREFIX) ? trimmed : `${LOOK_CARD_PREFIX}${trimmed}`
}

export interface LookCardParams {
  /** 卡片显示名（可带或不带 `Look · ` 前缀，落卡前统一归一）。 */
  name: string
  /** 5 项 tokens 文本（`色彩：…` 等 5 行）。 */
  lockedPrompt: string
  /** 锚点画布节点 id（Host 侧已解析：`@ref` / 节点 id / 文件名 → 节点）。 */
  anchorNodeId?: string
  /** 锚点解析失败时原样带下来，用于给一条可操作提示（不阻断落卡）。 */
  anchorRef?: string
  negativePrompt?: string
}

/**
 * 锚点摘要（与 `list_references` 的 assets[].anchors 同形）。
 *
 * 用 type alias 而非 interface：interface 不获得**隐式索引签名**，会被工具 output
 * schema 的 `JsonValue` 约束拒收（`anchors: JsonValue[]`），type alias 可以。
 */
export type LookCardAnchor = {
  title: string
  url: string
  filename: string | null
}

export interface LookCardResult {
  assetId: string
  name: string
  lockedPrompt: string
  anchors: LookCardAnchor[]
  /** 非致命提示（tokens 不全 / 锚点没对应上画布节点）。 */
  warnings?: string[]
}

/**
 * 建立/覆盖一张 Look 卡（纯注册表操作，**不调用任何后端生成**）。
 *
 * 与 `generateCharacterSheet` 的关键差异：角色卡的四视图拼图是**本工具当场生成**的，
 * 所以锚点是一个新节点；Look 卡的样张在澄清 ②-2 阶段已由 `image_generate` 落到画布上，
 * 因此这里是**复用既有节点作锚点**（不重下载、不新建节点）。
 *
 * tokens 处理取「能完全理解才改写」：5 项齐全 → 归一成权威行序（逐镜注入是逐字节复用，
 * 行序/标点漂移会让卡与 prompt 对不上）；缺项 → 原样保留 + 告警，不去改写看不懂的输入。
 */
export async function registerLookCard(
  registry: ProjectRegistry,
  projectId: string,
  params: LookCardParams,
): Promise<LookCardResult> {
  const name = normalizeLookCardName(params.name)
  const warnings: string[] = []

  const parsed = parseLookTokens(params.lockedPrompt)
  const missing = missingLookTokenKeys(parsed)
  const lockedPrompt = missing.length === 0 ? formatLookTokens(parsed) : params.lockedPrompt.trim()
  if (missing.length > 0) {
    warnings.push(
      `lockedPrompt 里没解析到这些 Look 字段：${missing.join('、')}`
      + '（应为 5 行「字段：结论」，字段名 = 色彩/光线/材质/镜头语汇/节奏，见 references/look.md）。'
      + '本次按原样落卡，补齐后**同名重调本工具**即可整体覆盖。',
    )
  }

  const canvas = await registry.readCanvas(projectId)
  const slot = resolveAssetSlot(canvas.assets, name, newAssetId)
  const anchorNodeIds: string[] = []
  if (params.anchorNodeId !== undefined) {
    if (canvas.nodes.some((node) => node.id === params.anchorNodeId)) anchorNodeIds.push(params.anchorNodeId)
    else warnings.push(`锚点节点 ${params.anchorNodeId} 不在当前画布上，本卡暂无可视锚点（tokens 文字注入不受影响）。`)
  } else if (params.anchorRef !== undefined) {
    warnings.push(
      `没能把锚点「${params.anchorRef}」对应到画布节点（本卡暂无可视锚点，tokens 文字注入不受影响）。`
      + '请确认该素材已在画布上；推荐直接传 @ref[节点标题]。',
    )
  }

  // 同名覆盖：先把不再属于本卡的旧锚点摘干净，再写卡（与 character_sheet 同一语义）。
  if (slot.replacing) await registry.releaseAssetNodes(projectId, slot.id, anchorNodeIds)
  await registry.upsertAsset(projectId, {
    id: slot.id,
    name,
    role: 'style',
    anchorNodeIds,
    lockedPrompt,
    ...(params.negativePrompt !== undefined ? { negativePrompt: params.negativePrompt } : {}),
    createdAt: Date.now(),
  })

  const after = await registry.readCanvas(projectId)
  const byId = new Map(after.nodes.map((node) => [node.id, node]))
  const anchors: LookCardAnchor[] = anchorNodeIds.flatMap((id) => {
    const node = byId.get(id)
    if (node === undefined) return []
    return [{ title: node.title ?? node.url ?? '', url: node.url ?? '', filename: node.filename ?? null }]
  })

  return { assetId: slot.id, name, lockedPrompt, anchors, ...(warnings.length > 0 ? { warnings } : {}) }
}

/**
 * CV-125：文本生成音乐（Drama `txt2audio`，ACE Step Audio 工作流）。
 * 返回 mp3 产物：下载落盘 + 落画布节点（kind=video 复用 BGM 既有消费路径——
 * HTML video 元素可直接播放 mp3，compose_video 的 bgmNodeId 混音走 ffmpeg amix
 * 对音频容器同样适用）。节点可直接作 compose_video 的 bgmNodeId。
 */

/**
 * 纯器乐的 lyrics 占位值（本体已移到共享契约 `contracts/canvas.ts`，因为客户端
 * 渲染音频卡片时也要用它区分「纯器乐」与「真歌词」）。此处转出保持既有导入面
 * 不变（`lib/generate.js` 的 INSTRUMENTAL_LYRICS 仍可用）。
 */
export { INSTRUMENTAL_LYRICS }
/** 音乐默认时长（秒），与 music_generation 工具描述声明的缺省一致。 */
export const DEFAULT_MUSIC_DURATION = 30
/** 音乐默认速度，与工具描述声明的缺省一致。 */

/**
 * CV-127b：音乐生成的「可降级」字段，按丢弃优先级排序。
 *
 * 这三个都是**非核心元数据**：后端不接受时摘掉仍能出音频（由后端自行推断），
 * 而 caption / lyrics / duration 摘掉会直接改变作品本身，不可降级。
 */
/** CV-127b：txt2audio 实测存在**偶发 500**（同参数一次 200 一次 500）—— 同参数重试自愈的上限。 */
const MUSIC_MAX_ATTEMPTS = 3

export interface MusicParams {
  /** 音频整体描述（tags：情绪/风格/乐器/节奏）。 */
  captionPrompt: string
  /** 歌词提示词（有歌声时给歌词结构，纯器乐留空）。 */
  lyricsPrompt?: string
  /** 音频时长（秒），默认 30。 */
  duration?: number
  /** 关联的画布产物 URL（画血缘箭头），可选。 */
  sourceUrls?: string[]
  /** CV-206：显式关联的画布节点 id（与 sourceUrls 取并集，过滤不存在的 id）。 */
  sourceNodeIds?: string[]
  /**
   * CV-195：节点级重试的**原地重写**目标（节点 id）。给了就更新该节点（保留
   * id / 位置 / 血缘），不给就追加新节点。只由 `generateAsset` 的重放适配传入，
   * agent 工具路径不传。
   */
  retryOf?: string
}

export interface MusicResult {
  /** 音频的同源 URL（画布节点已落盘）。 */
  url: string
  /** Drama 侧文件名（mp3）。 */
  filename: string
  /** 画布节点 id（可直接作 compose_video 的 bgmNodeId）。 */
  nodeId: string
  /**
   * CV-140：**真实**音频时长（秒，落盘后 ffprobe 实测；探测失败回退请求值）。
   * 这是成片时长守卫的判据来源，也是画布角标/时间线显示的值。
   * ⚠️ 响应里的 `duration` 字段是**生成耗时**（30s 音频返回 8.56），不是音频
   * 时长 —— 本字段与它无关，勿改用响应值。请求值见 `declaredDuration`。
   */
  duration: number
  /** CV-140：下当时的请求时长（秒）。真实值与它可能差几十毫秒（实测 30→30.024）。 */
  declaredDuration: number
  /**
   * CV-130：实际提交给后端的歌词（纯器乐为 `[Instrumental]`）。已随画布节点
   * 落盘，这里回显供模型知道自己「唱的是什么」，避免复述用户输入时不一致。
   */
  lyrics: string
  /** CV-127b：实际尝试次数（>1 表示首次失败后重试成功）。 */
  attempts: number
  /** D-06：其余变体摘要（nodeId/url/duration/caption；variants>1 时非空，仅显式请求）。 */
  variants?: Array<{ nodeId: string; url: string; duration: number; caption: string }>
}

export async function generateMusic(
  registry: ProjectRegistry,
  projectId: string,
  params: MusicParams,
  signal?: AbortSignal,
): Promise<MusicResult> {
  const duration = params.duration !== undefined ? Math.max(1, Math.round(params.duration)) : DEFAULT_MUSIC_DURATION
  // CV-130：先把「生效歌词」定下来——纯器乐显式填 [Instrumental]。空串一并兜住
  // ——agent 显式传 "" 时也要按纯器乐处理（此前 `??` 只在 undefined 时生效）。
  // 定成局部变量是为了后面原样写进节点 `lyrics`：画布上显示的就是真正提交给
  // 后端的那份歌词，不是参数拼串，也不是原始输入。
  const effectiveLyrics = params.lyricsPrompt !== undefined && params.lyricsPrompt.trim() !== ''
    ? params.lyricsPrompt
    : INSTRUMENTAL_LYRICS
  // 0.7.0 对拍（2026-09-30）：后端 Yue2 工作流**不消费** bpm / keyscale / language /
  // timesignature（api.md 明文「兼容字段」）—— 请求体只发三个真实生效的参数，
  // 工具层不再声明这四个软参数，「快失败摘字段」降级机制随之退役。
  // 迁移 B3-2（2026-11-22）：业务 API audio.yue2 @ txt2audio——标准字段
  // prompt（tags 描述）/ lyrics / duration（bpm/keyscale 等软参数旧后端本就不
  // 消费，新 API 白名单同样只有这三项）。
  const body: Record<string, unknown> = {
    prompt: params.captionPrompt,
    lyrics: effectiveLyrics,
    duration,
  }
  // CV-127b：txt2audio 实测存在**偶发 500**（同参数一次 200 一次 500）且一律
  // 不返回原因，所以这里保留**同参数**有界重试自愈——纯文本输入同样会失败。
  // 超时沿用 image 档（360s）。
  let attempts = 0
  let media: { bytes: Buffer; ext: string } | undefined
  // 最后一次**成功**那笔的 generation id（同参数重试期间前几次 500 不产生产物；
  // 取成功那次才对得上流水里的 commit）。
  let musicGenerationId: string | undefined
  for (;;) {
    attempts += 1
    try {
      const final = await runBusinessGenerationTask({
        tool: 'music_generation',
        model: BUSINESS_MODEL_CODES.txt2audio,
        operation: 'txt2audio',
        input: body,
        timeoutMs: DRAMA_TIMEOUT_MS.image,
        label: '音乐生成',
        ...(signal !== undefined ? { signal } : {}),
      })
      media = await downloadBusinessMedia(final, { label: '音频', ...(signal !== undefined ? { signal } : {}) })
      musicGenerationId = final.id
      break
    } catch (error) {
      if (attempts >= MUSIC_MAX_ATTEMPTS) throw error
    }
  }
  const canvas = await registry.readCanvas(projectId)
  let sourceIds = resolveSourceIds(canvas.nodes, params.sourceUrls)
  // CV-206：显式节点 id 与 URL 反查取并集，过滤画布中不存在的 id。
  if (Array.isArray(params.sourceNodeIds) && params.sourceNodeIds.length > 0) {
    const validIds = new Set(canvas.nodes.map(n => n.id))
    sourceIds = mergeSourceIds(sourceIds, params.sourceNodeIds.filter(id => validIds.has(id)))
  }
  // CV-206 兜底 + CV-221 放宽：BGM 无显式血缘时按 文案 → 剧本 → 声音便签 → 分镜卡
  // 逐级找场上最新的内容祖先挂上（候选取 max createdAt —— 配乐类项目有多版文案
  // 时挂最新策略，而非最旧）。**时序自限性**让两类 BGM 用法都成立：配乐类
  // （剧本/文案先行）agent 忘传来源时有保底血缘；音乐先行类（先定 BGM 再按
  // 音乐做 MV）落盘时场上只有创意 → 兜底全扑空 → 保持空血缘，那正是「源
  // BGM」的正确形态，不硬造血缘。
  //
  // 2026-11-24 补档（真实画布取证）：在「剧本」与「分镜」之间插入 seed 的
  // 「旁白与声音」便签。此前这条链一路落到 `SEED_SHOT_TOOL`，于是「《赤发》」
  // 项目里 BGM 的血缘指向了「分镜 5」——而它 generationPrompt 里的 92 BPM 明明
  // 抄自那张便签。便签是 BGM/旁白/音效参数的唯一定义处，比任何一镜都更配当出处；
  // 分镜卡只是「这一镜要什么声音」，不是「整片 BGM 是什么」。
  if (sourceIds.length === 0) {
    const newestBy = (predicate: (node: StudioCanvasNode) => boolean): StudioCanvasNode | undefined =>
      canvas.nodes.filter(predicate).sort((left, right) => right.createdAt - left.createdAt)[0]
    const fallbackNode = [
      newestBy((node) => node.toolName === 'write_script'),
      newestBy((node) => node.toolName === 'write_screenplay'),
      newestBy(isSoundSpecNode),
      newestBy((node) => node.toolName === STORYBOARD_NODE_TOOL),
      newestBy((node) => node.toolName === SEED_SHOT_TOOL),
    ].find((node) => node !== undefined)
    if (fallbackNode !== undefined) sourceIds = [fallbackNode.id]
  }
  const directory = registry.assetsDir(projectId)
  await mkdir(directory, { recursive: true })
  // 迁移 B3-2：产物字节已在分支内经 content 端点下载（扩展名按产物 MIME 定）。
  const bytes = media!.bytes
  const nodeId = newAssetId()
  const file = `${nodeId}.${media!.ext}`
  await writeFile(join(directory, file), bytes)
  // CV-246：音乐产物入历史账（失败不阻断主流程）。
  await recordAssetHistory(registry, projectId, { file, tool: 'music_generation', size: bytes.length }).catch(() => {})
  const url = `/canvas-studio/assets/${projectId}/${file}`
  // CV-140：探测真实音频时长，取代原先「≈请求值 ±0.03s」的估算——compose 的
  // BGM 时长守卫要拿它跟成片真值比，估算值会在边界上误判（15.024 与 15.000 之
  // 差正是「BGM 比成片短」这类报错能不能触发的分野）。探测失败仍回退请求值。
  const probedDuration = await probeMediaDuration(join(directory, file), undefined, signal)
  const realDuration = probedDuration > 0 ? probedDuration : duration
  // 落点：血缘来源右侧。2026-12-15 真机：此前写死 `(0,0)`，新出的 BGM 叠在画布原点，
  // 只有用户手点「整理布局」才归位（同批 5 条配音也压在原点）。
  const placement = deriveNodePlacement(canvas.nodes, sourceIds, AUDIO_NODE_WIDTH, AUDIO_NODE_HEIGHT)
  // CV-128：独立 kind='audio'（此前复用 kind='video'，会被取镜逻辑当成一镜）。
  const node: StudioCanvasNode = {
    id: nodeId,
    kind: 'audio',
    url,
    x: placement.x,
    y: placement.y,
    // CV-130：尺寸取契约常量（与 client NODE_SIZE.audio / 占位节点同源），
    // 卡片四行 = 标题 + 波形 + 播放条 + 歌词摘要。
    width: AUDIO_NODE_WIDTH,
    height: AUDIO_NODE_HEIGHT,
    createdAt: Date.now(),
    title: 'BGM',
    // CV-140：真实时长（ffprobe 实测；探测失败回退请求值）。节点角标、时间线
    // 与 compose 的时长守卫都读它。
    duration: realDuration,
    /** 请求时长，见 `duration` 注释。 */
    declaredDuration: duration,
    // CV-130：歌词随节点落盘 —— 画布卡片显示首行、播放器窗口显示全文。
    // 纯器乐存 [Instrumental] 占位串，UI 侧识别后渲染成「纯器乐」。
    lyrics: effectiveLyrics,
    toolName: 'music_generation',
    ...(musicGenerationId !== undefined ? { generationId: musicGenerationId } : {}),
    runId: nodeId,
    origin: 'agent',
    sourceIds,
    operationType: 'text-to-audio',
    // 记最终生效的请求体，便于回溯「到底按什么参数生成的」与节点级重放。
    generationPrompt: JSON.stringify(body),
  }
  // CV-195：节点级重试原地重写 —— 复用旧节点 id / 位置 / 血缘，只换产物与参数。
  // 产物文件名仍是**新铸**的 id（文件命名从不与节点 id 绑定），旧音频留在盘上可
  // 回溯；资源路由是 no-store，故不存在「URL 没变、音频没换」的缓存假象。
  if (params.retryOf !== undefined) {
    await overwriteNodeAsset(registry, projectId, params.retryOf, {
      url,
      duration: realDuration,
      declaredDuration: duration,
      lyrics: effectiveLyrics,
      toolName: 'music_generation',
      ...(musicGenerationId !== undefined ? { generationId: musicGenerationId } : {}),
      operationType: 'text-to-audio',
      generationPrompt: JSON.stringify(body),
    })
  } else {
    await registry.appendCanvasNode(projectId, node)
  }
  return { url, filename: file, nodeId: params.retryOf ?? nodeId, duration: realDuration, declaredDuration: duration, lyrics: effectiveLyrics, attempts }
}

/** CV-271：语音合成入参（`tts_voiceover`，Drama `txt2speech` / VoxCPM2）。 */
export interface SpeechParams {
  /** 要合成的文本（要念的话）。 */
  text: string
  /** 声音设计指令（自然语言：语言/性别/年龄/语气/情感/语速/方言）。缺省由后端默认音色。 */
  instructPrompt?: string
  /** 参考音频（**上传句柄**，Drama filename）——提供后克隆其音色生成后续语音。 */
  refaudio?: string
  /**
   * O-09：语速倍率（0.5–2.0）。**宿主侧 ffmpeg 后处理**（`atempo`，变速不变调），
   * 不透传给后端 —— `txt2speech` 没有这个字段（见 `speech-post.ts` 文件头）。
   */
  speed?: number
  /** O-09：音高偏移（半音，-12 ~ +12）。宿主侧 `asetrate` 变调不变速。 */
  pitchSemitones?: number
  /** 关联的画布产物 URL（画血缘箭头），可选。 */
  sourceUrls?: string[]
  /** CV-206：显式关联的画布节点 id（与 sourceUrls 取并集，过滤不存在的 id）。 */
  sourceNodeIds?: string[]
  /**
   * D-08（2026-11-24）：**显式绑镜声明** —— 调用方（`tts_voiceover` 的 `shotRefs`）已经
   * `resolveShotRefs` 解析成**分镜卡节点 id**。落血缘的语义与 sourceNodeIds 相同，单列
   * 一支只为两件事：① 「这句属于哪一镜」是设计声明，与「泛指来源」区分开；
   * ② 落盘时写进 `generationPrompt.shotNodeIds`，审计/重放能看清当初声明的哪一镜。
   */
  shotNodeIds?: string[]
  /** CV-195：节点级重试的原地重写目标（节点 id）。只由 `generateAsset` 的重放适配传入。 */
  retryOf?: string
}

/** CV-271：语音合成结果（由 `renderSpeechResult` 消费；schema 见 host-tools 的 `speechResultSchema`）。 */
export interface SpeechResult {
  /** 音频的同源 URL（画布节点已落盘）。 */
  url: string
  /** Drama 侧文件名（**实测 mp3**；后端 0.8.0 文档写 flac，以探针为准）。 */
  filename: string
  /** 画布音频节点 id。 */
  nodeId: string
  /**
   * **真实**音频时长（秒，落盘后 ffprobe 实测）。⚠️ 响应里的 `duration` 是**生成
   * 耗时**（探针 22 字文本：响应 14.34 vs 真值 5.16），不是音频时长 —— 与音乐 /
   * 视频端点同一口径，勿混用。
   */
  duration: number
  /** 实际提交的合成文本（已随画布节点落盘）。 */
  text: string
  /** O-09：语速/音高后处理的非致命提示（越界夹取 / ffmpeg 不可用）。非空时必须转告用户。 */
  warnings?: string[]
}

/**
 * CV-271：语音合成（`tts_voiceover`，Drama `txt2speech` / VoxCPM2 / `tts_cpm.json`）。
 *
 * 与 `generateMusic` 同型的旁路音频生产函数：同步端点、产物落**音频节点**。
 * 与音乐生成的三点差异：
 * ① **无时长入参** —— 合成时长由文本长度决定，节点 `duration` 只能落盘后 ffprobe
 *    实测（探测失败不伪造，省略字段）；② **无重试自愈** —— txt2audio 的偶发 500
 *    在 txt2speech 无同型证据（探针单发即成），不引入没有依据的重试机制；
 * ③ 合成文本写进节点 `lyrics` 字段（音频卡片复用歌词摘要位显示「念的是什么」，
 *    UI 无需为配音新开显示通道）。
 */
/**
 * REQ-032 Step 4（H3）：参考音色 `local:<assetFile>` 前缀判定。
 *
 * 卡直发把三来源（上传/资产/画布）统一归一成项目内 `assetFile`，存
 * `local:<assetFile>`（客户端约定）；发送时 host 遇前缀剥掉 → promoteAssetFile
 * 现换新鲜 Drama 句柄（每次发送现换，避开句柄时效）。**非前缀原样透传**（agent
 * 路径零改动）。纯函数，供单测锁定前缀语义（与客户端 voice-dims 同一口径）。
 */
export function isLocalRefaudio(refaudio: string): boolean {
  return /^local:[A-Za-z0-9._-]+$/u.test(refaudio) && !refaudio.includes('..')
}

/** 剥 `local:` 前缀 → 项目内 `assetFile`（仅在 isLocalRefaudio 判真后调用）。 */
export function stripLocalRefaudio(refaudio: string): string {
  return refaudio.startsWith('local:') ? refaudio.slice('local:'.length) : refaudio
}

/**
 * REQ-032 Step 4（H3）：陈旧/失效参考音色句柄的 500 → 中文归一。
 *
 * 探针 2：坏句柄 0.06s 快失败、只报笼统 500。文案与卡端「已清除参考音色」同源
 * （用户可预期的下一步 = 重新选一个）。不掩盖真因之外的其它错误（原样抛出）。
 */
function normalizeRefaudioError(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error)
  if (/refaudio|参考音色|ref[-_ ]?audio/iu.test(message)) {
    throwError('CS-USER-ERR', { message: '参考音色失效，请重新选择' })
  }
  throw error
}

/**
 * TTS 2026-12-24：内部返回多带修订号 `generationId`（供旁白缓存锚/校验用）；
 * 不进对外 output schema（`tts_voiceover` 工具在返回前剥掉，SpeechResult 本身不含此字段）。
 */
export interface SpeechResultInternal extends SpeechResult {
  generationId?: string
}

/** 同源资产 URL → 项目内文件名（非本项目资产返回 null）。 */
function speechFileOfUrl(url: string | undefined, projectId: string): string | null {
  if (url === undefined) return null
  const key = assetKeyFromUrl(url)
  if (key === null || !key.startsWith(`${projectId}/`)) return null
  return key.slice(projectId.length + 1)
}

/**
 * CV-271：语音合成（`tts_voiceover`，Drama `txt2speech` / VoxCPM2 / `tts_cpm.json`）。
 *
 * 与 `generateMusic` 同型的旁路音频生产函数：同步端点、产物落**音频节点**。
 * 与音乐生成的三点差异：
 * ① **无时长入参** —— 合成时长由文本长度决定，节点 `duration` 只能落盘后 ffprobe
 *    实测（探测失败不伪造，省略字段）；② **无重试自愈** —— txt2audio 的偶发 500
 *    在 txt2speech 无同型证据（探针单发即成），不引入没有依据的重试机制；
 * ③ 合成文本写进节点 `lyrics` 字段（音频卡片复用歌词摘要位显示「念的是什么」，
 *    UI 无需为配音新开显示通道）。
 *
 * 2026-12-24（TTS 重复配音统一方案）：写入前经 `planSpeechWrite` 决策三态——
 * 同镜重配原地覆盖该镜现有节点（节点 id / 文件路径不变，不堆新卡）、同镜同参数直接复用
 * （0 额度）、显式 `replaces`/`retryOf` 强制覆盖；无镜通铺仍新增。先合成成功再覆写，
 * 失败不毁旧音。
 */
export async function generateSpeech(
  registry: ProjectRegistry,
  projectId: string,
  params: SpeechParams,
  signal?: AbortSignal,
): Promise<SpeechResultInternal> {
  // 合成前先读画布做写入决策：复用（0 额度）与 replaces 目标校验都不能等到合成之后。
  const preCanvas = await registry.readCanvas(projectId)
  const planParams: SpeechWriteParams = {
    text: params.text,
    ...(params.instructPrompt !== undefined ? { instructPrompt: params.instructPrompt } : {}),
    ...(params.refaudio !== undefined ? { refaudio: params.refaudio } : {}),
    ...(params.speed !== undefined ? { speed: params.speed } : {}),
    ...(params.pitchSemitones !== undefined ? { pitchSemitones: params.pitchSemitones } : {}),
    ...(params.shotNodeIds !== undefined ? { shotNodeIds: params.shotNodeIds } : {}),
    ...(params.retryOf !== undefined ? { retryOf: params.retryOf } : {}),
  }
  const plan = planSpeechWrite(preCanvas.nodes, planParams)
  if (plan.action === 'reject') {
    throwError('CS-AGENT-FIX', { message: plan.reason })
  }
  if (plan.action === 'reuse') {
    const target = plan.target
    const reusedUrl = target.url as string
    return {
      url: reusedUrl,
      filename: speechFileOfUrl(reusedUrl, projectId) ?? reusedUrl.split('/').pop() ?? '',
      nodeId: target.id,
      duration: target.duration ?? 0,
      text: target.lyrics ?? params.text,
      generationId: typeof target.generationId === 'string' && target.generationId.length > 0
        ? target.generationId
        : reusedUrl,
      ...(plan.warnings.length > 0 ? { warnings: [...plan.warnings] } : {}),
    }
  }
  const planWarnings: string[] = [...plan.warnings]

  // REQ-032 Step 4（H3）：参考音色 `local:<assetFile>` → 现换新鲜 Drama 句柄。
  // 每次发送都 promote（避开句柄时效），非前缀（agent 直传句柄）原样透传。
  let refaudio = params.refaudio
  if (refaudio !== undefined && refaudio !== '' && isLocalRefaudio(refaudio)) {
    try {
      refaudio = await promoteAssetFile(registry, projectId, stripLocalRefaudio(refaudio), signal)
    } catch (error) {
      normalizeRefaudioError(error)
    }
  }
  // 迁移 B3-2（2026-11-22）：业务 API audio.voxcpm2 @ txt2speech——标准字段
  // prompt（合成文本）/ system_prompt（声音设计）；参考音色 = 恰 1 个 audio 引用。
  const body: Record<string, unknown> = {
    prompt: params.text,
    ...(params.instructPrompt !== undefined && params.instructPrompt.trim() !== '' ? { system_prompt: params.instructPrompt } : {}),
  }
  // PR0（2026-12-17）：远端失败（网络/生成/归档类）时切本地 TTS 兜底 —— audio-first 下
  // 旁白音频决定全片镜长，TTS 是关键路径，不能因为后端归档故障整条链路卡死。
  const warnings: string[] = [...planWarnings]
  let final: GenerationSnapshot | undefined
  let produced: { bytes: Buffer; ext: string }
  let localTtsEngine: LocalTtsEngine | undefined
  try {
    final = await runBusinessGenerationTask({
      tool: 'tts_voiceover',
      model: BUSINESS_MODEL_CODES.txt2speech,
      operation: 'txt2speech',
      input: body,
      ...(refaudio !== undefined && refaudio !== ''
        ? { refs: [{ assetId: refaudio, role: 'audio' as const }] }
        : {}),
      timeoutMs: DRAMA_TIMEOUT_MS.image,
      label: '语音合成',
      ...(signal !== undefined ? { signal } : {}),
    })
    produced = await downloadBusinessMedia(final, { label: '配音', ...(signal !== undefined ? { signal } : {}) })
  } catch (cause) {
    if (!shouldFallbackToLocalTts(cause)) throw cause
    const local = await synthesizeLocalSpeech(
      params.text,
      resolveLocalTtsConfig(),
      signal === undefined ? {} : { signal },
    )
    if (local.output === undefined) {
      if (local.errors.length > 0) {
        warnings.push(`本地 TTS 兜底也未成功：${local.errors.join('；')}`)
      }
      throw cause
    }
    produced = { bytes: local.output.bytes, ext: local.output.ext }
    localTtsEngine = local.output.engine
    const reason = cause instanceof Error ? cause.message : String(cause)
    warnings.push(
      `⚠ 远端语音合成失败（${reason.slice(0, 160)}），已自动切换本地 TTS 兜底（引擎 ${local.output.engine}，`
      + '本地默认音色，非项目克隆音色；后端恢复后如需克隆音色请重配）',
    )
  }
  const canvas = await registry.readCanvas(projectId)
  // 合成期间目标可能被并发删除/作废：不能盲写旧快照；目标没了就退回新增（不丢已花额度的产物）。
  let overwriteTarget: StudioCanvasNode | undefined
  if (plan.action === 'overwrite') {
    const fresh = canvas.nodes.find((node) => node.id === plan.target.id)
    const invalid = fresh === undefined || fresh.kind !== 'audio' || fresh.toolName !== 'tts_voiceover'
      || fresh.retired === true || fresh.supersededBy !== undefined
    if (invalid) {
      warnings.push(`覆盖目标节点 ${plan.target.id} 在合成期间已失效（被删除/作废/取代），本次改为新增配音节点。`)
    } else {
      overwriteTarget = fresh
    }
  }
  const overwrite = overwriteTarget !== undefined
  let sourceIds = resolveSourceIds(canvas.nodes, params.sourceUrls)
  // 显式声明两支同权：`shotNodeIds`（绑镜）与 `sourceNodeIds`（泛指来源）一起并入，
  // 去重后过滤指向已删节点的幽灵 id（与 music_generation 同口径）。
  const declaredIds = [...new Set([...(params.shotNodeIds ?? []), ...(params.sourceNodeIds ?? [])])]
  if (declaredIds.length > 0) {
    const validIds = new Set(canvas.nodes.map(n => n.id))
    sourceIds = mergeSourceIds(sourceIds, declaredIds.filter(id => validIds.has(id)))
  }
  // D-08（2026-11-24）：绑镜的**显式声明**随节点落盘 —— 与出图/出片同口径
  // （`generationPrompt.shotNodeIds`，见 shot-versions.ts `shotAnchorCardsOf`）。
  // 只用来看「这条配音当初声明的哪一镜」，**不进请求体**（后端没有该字段）。
  const promptPayload = localTtsEngine === undefined ? body : { ...body, localTts: localTtsEngine }
  // CV-550 A2：参考音色（原样存调用方传的形态：`local:` 重试时再 promote，避免存
  // 会过期的新鲜句柄）、宿主后处理参数、显式绑镜一并随节点落盘 —— 否则编辑卡改词
  // 重发 / 节点重试会丢音色克隆与变速变调。
  const generationPrompt = JSON.stringify({
    ...promptPayload,
    ...(params.shotNodeIds !== undefined && params.shotNodeIds.length > 0 ? { shotNodeIds: params.shotNodeIds } : {}),
    ...(params.refaudio !== undefined && params.refaudio !== '' ? { refaudio: params.refaudio } : {}),
    ...(params.speed !== undefined ? { speed: params.speed } : {}),
    ...(params.pitchSemitones !== undefined ? { pitchSemitones: params.pitchSemitones } : {}),
  })
  const directory = registry.assetsDir(projectId)
  await mkdir(directory, { recursive: true })
  // 迁移 B3-2：产物字节已在分支内经 content 端点下载。
  const bytes = produced.bytes
  let nodeId: string
  let file: string
  let url: string
  if (overwrite) {
    nodeId = overwriteTarget!.id
    const originalUrl = overwriteTarget!.url as string
    const currentFile = speechFileOfUrl(originalUrl, projectId)
    const currentExt = currentFile !== null && currentFile.includes('.')
      ? currentFile.split('.').pop()!.toLowerCase()
      : ''
    if (currentFile !== null && currentExt === produced.ext.toLowerCase()) {
      // D4：沿用目标原文件名 `<nodeId>.<ext>` 同名覆写，保住 web_render_timeline.narrations.path 口径。
      file = currentFile
      url = originalUrl
    } else {
      // 极端分支（本地兜底产物扩展名与远端不一致 / 目标不是项目内资产）：退回新文件名 + 改 URL。
      file = `${overwriteTarget!.id}.${produced.ext}`
      url = `/canvas-studio/assets/${projectId}/${file}`
      warnings.push(
        `覆盖产物扩展名与目标节点原文件不一致（原 ${currentExt === '' ? '无扩展名/非项目内资产' : currentExt}，新 ${produced.ext}），`
        + `已退回新文件名 ${file} 并更新节点 URL；旧时间轴的绝对路径需重跑时间轴。`,
      )
    }
  } else {
    nodeId = newAssetId()
    file = `${nodeId}.${produced.ext}`
    url = `/canvas-studio/assets/${projectId}/${file}`
  }
  const finalPath = join(directory, file)
  const tempFile = join(directory, `.tmp-${newAssetId()}-${file}`)
  await writeFile(tempFile, bytes)
  try {
    let sourcePath = tempFile
    // O-09：语速 / 音高在**宿主侧**用 ffmpeg 后处理（后端没有这两个字段）。
    // 先写临时文件再 rename 覆盖 —— ffmpeg 不能同文件读写。失败不阻断交付（TTS 已成功），
    // 只把原因放进 warnings 让模型如实告知用户。临时文件对旧音零影响（失败不毁旧音）。
    if (params.speed !== undefined || params.pitchSemitones !== undefined) {
      const postPath = join(directory, `.tmp-${newAssetId()}-${file}.post.mp3`)
      const post = await postProcessSpeech(tempFile, postPath, {
        ...(params.speed !== undefined ? { speed: params.speed } : {}),
        ...(params.pitchSemitones !== undefined ? { pitchSemitones: params.pitchSemitones } : {}),
      })
      warnings.push(...post.warnings)
      if (post.applied) {
        await rm(tempFile, { force: true }).catch(() => {})
        sourcePath = postPath
      } else {
        await rm(postPath, { force: true }).catch(() => {})
      }
    }
    await rename(sourcePath, finalPath)
  } finally {
    await rm(tempFile, { force: true }).catch(() => {})
  }
  await recordAssetHistory(registry, projectId, { file, tool: 'tts_voiceover', size: bytes.length }).catch(() => {})
  if (overwrite) {
    // 同名覆写换了内容 ⇒ 作废该文件旧的后端句柄缓存，后续参考/克隆才会重新上传新音频。
    await forgetPromotedAssetFile(registry, projectId, file).catch(() => {})
  }
  // 真实时长以 ffprobe 实测为准（响应 duration 是生成耗时，探针实测差 2.8 倍）；
  // 探测失败不伪造时长 —— 节点省略 duration 字段（角标不显示，好过显示错值）。
  const probedDuration = await probeMediaDuration(finalPath, undefined, signal)
  // 本地兜底也要每次换修订（D7）：`local-${nodeId}` 原地覆写时永远不变会骗过缓存。
  const generationId = final?.id ?? `local-${newAssetId()}`
  if (overwrite) {
    const target = overwriteTarget!
    // D6：本次带镜重配时，新镜集替换旧分镜卡、非分镜血缘保留（不再并集保留旧镜卡 ⇒ 一条配音挂两镜）。
    const retrySourceIds = params.shotNodeIds !== undefined && params.shotNodeIds.length > 0
      ? mergeSpeechOverwriteSourceIds(target.sourceIds ?? [], sourceIds, canvas.nodes)
      : undefined
    await overwriteNodeAsset(registry, projectId, target.id, {
      url,
      ...(probedDuration > 0 ? { duration: probedDuration } : {}),
      lyrics: params.text,
      toolName: 'tts_voiceover',
      ...(target.title === undefined ? { title: '配音' } : {}),
      generationId,
      operationType: 'text-to-audio',
      generationPrompt,
      ...(retrySourceIds !== undefined ? { sourceIds: retrySourceIds } : {}),
    })
  } else {
    // 落点：血缘来源右侧（绑了分镜卡就贴着自己那张卡）。2026-12-15 真机：此前写死
    // `(0,0)`，一批配音生成完全叠在画布原点，只有用户手点「整理布局」才归位。
    const placement = deriveNodePlacement(canvas.nodes, sourceIds, AUDIO_NODE_WIDTH, AUDIO_NODE_HEIGHT)
    const node: StudioCanvasNode = {
      id: nodeId,
      kind: 'audio',
      url,
      x: placement.x,
      y: placement.y,
      width: AUDIO_NODE_WIDTH,
      height: AUDIO_NODE_HEIGHT,
      createdAt: Date.now(),
      title: '配音',
      ...(probedDuration > 0 ? { duration: probedDuration } : {}),
      // 复用歌词位显示「念的是什么」：卡片首行摘要 + 播放器窗口全文（与音乐同通道）。
      lyrics: params.text,
      toolName: 'tts_voiceover',
      generationId,
      runId: nodeId,
      origin: 'agent',
      sourceIds,
      operationType: 'text-to-audio',
      generationPrompt,
    }
    await registry.appendCanvasNode(projectId, node)
  }
  return {
    url,
    filename: file,
    nodeId: overwrite ? overwriteTarget!.id : nodeId,
    ...(probedDuration > 0 ? { duration: probedDuration } : { duration: 0 }),
    text: params.text,
    generationId,
    ...(warnings.length > 0 ? { warnings } : {}),
  }
}
