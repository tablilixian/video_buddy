/**
 * 节点生成参数（`generationPrompt`）的解析、提示词字段映射与可重放判定的
 * **唯一实现**。纯函数、无运行时依赖 —— Host tsc 会把它打进 `lib/node-params.js`，
 * 于是 `node --test` 能直接单测（同上位模块 `canvas-view.ts` 的约定）。
 *
 * ## 为什么必须收口
 *
 * 真画布实测（7 个项目 / 139 节点）里 `generationPrompt` 有**四种不同长相**，
 * 而「重放」链路只有一条：
 *
 * | toolName | 参数结构 | 重放落点 |
 * |---|---|---|
 * | `image_generate` (45) | `{prompt, aspectRatio, resolution?, style, filename?/filenames?, ...}` | `generateAsset` 图片分支 |
 * | `video_generate` (4) / `video_composite` (6) | `{prompt, aspectRatio, duration, filenames, ...}` | `generateAsset` 视频分支 |
 * | `music_generation` (5) | `{caption_prompt, lyrics_prompt, duration, bpm, language, ...}` | `generateMusic`（CV-195） |
 * | `character_sheet` (2) | `{image, step:'four-view'}` | `generateCharacterSheet`（CV-195） |
 * | `extract_last_frame` (1) | `{videoUrl, seek}` | `extractLastFrame`（CV-195） |
 *
 * 从前「能不能重试」的判据是「有没有 toolName + 有没有 generationPrompt」——
 * 那 8 个打不通的节点因此照样显示可点的按钮，点下去落进图片分支（`params.prompt`
 * 是 undefined、又没有参考图 ⇒ 打 `txt2image`），**要么报错、要么静默出一张无
 * 提示词的图覆盖掉原节点**。判据收紧到「有没有可重放的生成参数」是本模块的职责。
 *
 * CV-195：三类「非图片/视频」产物（音频 / 四视图 / 抽帧）此前因 `generateAsset`
 * 没有对应分支而被排除。现在重放适配已补齐（`generateAsset` 顶部按 toolName
 * 委派给各自的生产函数，`retryOf` 原地下传），于是它们**重新**进入本表 ——
 * 反之若哪天撤掉某条适配，必须同步从本表删除，否则按钮又会先一步出现。
 */

import type { StudioCanvasNode } from './contracts/canvas.js'
import type { LibraryAsset } from './contracts/asset-library.js'
import { parseVideoPromptSpec, promptRevOf } from './prompt-spec.js'

/** 生成参数（`generationPrompt` 解析后的宽松形态）。 */
export type GenerationParams = Record<string, unknown>

/**
 * 解析一份 `generationPrompt`。非法（缺省 / 非 JSON / 不是对象）返回 `null`。
 *
 * 返回 `null` 的调用方一律**不得写回** —— 用半份参数覆盖原值比不编辑更坏。
 */
export function parseGenerationParams(raw: string | undefined): GenerationParams | null {
  if (raw === undefined || raw.length === 0) return null
  try {
    const value = JSON.parse(raw) as unknown
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
    return value as GenerationParams
  } catch {
    return null
  }
}

/** 解析节点上保存的生成参数（节点级重试的回放锚点）。 */
export function generationParamsOf(node: StudioCanvasNode): GenerationParams | null {
  return parseGenerationParams(node.generationPrompt)
}

/**
 * 读 generationPrompt 里的**原始**参数值（REQ-031 / CV-282：videoRefs / audioRefs /
 * channel / generateAudio 等非字符串键——`promptValueOf` 只服务字符串键）。不可解析
 * 或键缺省返回 `undefined`。
 */
export function generationParamOf(raw: string | undefined, key: string): unknown {
  const params = parseGenerationParams(raw)
  if (params === null) return undefined
  return (params as Record<string, unknown>)[key]
}

/**
 * 写 generationPrompt 里的**原始**参数值（`withPromptField` 只收字符串；本函数服务
 * 数组（videoRefs/audioRefs/filenames）与布尔（generateAudio/channel 等 JSON 原生类型）。
 *
 * `value === undefined` ⇒ **删除该键**——清空参考位必须删键而不是写空串/空数组：
 * 空串会被「已定义」判据（`params.filename !== undefined`）当成真参考透传给生成链。
 * 不可解析返回 `null`（与 `withPromptField` 同一放弃纪律）。
 */
export function withGenerationParam(raw: string | undefined, key: string, value: unknown): string | null {
  const params = parseGenerationParams(raw)
  if (params === null) return null
  if (value === undefined) {
    const rest = { ...params } as Record<string, unknown>
    delete rest[key]
    return JSON.stringify(rest)
  }
  return JSON.stringify({ ...params, [key]: value })
}

/** CV-242：详情面板「生成时用的参考图」匹配结果——node 为 null 表示句柄已断链（画布上无节点持有）。 */
export interface ReferenceSummary {
  name: string
  node: StudioCanvasNode | null
  /**
   * CV-514（REQ-042 阶段 1）：句柄来源。`'canvas'` = 来源节点命中（node 为该节点）；
   * `'lib'` = 来源是资产库（node 恒 null，lib 回填库资产）；缺省 = 旧数据无来源记录
   * （filename 相等匹配的旧路径）。来源记录存在但节点已删除 = **真断链**（node null
   * 且 source 为 null）——与「无记录匹配不上」区分开，占位文案可以说清楚差在哪。
   */
  source?: 'canvas' | 'lib' | null
  /** 来源引用原文（画布节点 id 或 `lib:<id>`）；无来源记录时缺省。 */
  sourceRef?: string
  /** sourceRef 指向资产库且调用方传了 `libAssets` 时回填（缩略图/名称用）；否则缺省。 */
  lib?: LibraryAsset | null
}

/**
 * CV-514：参考位的**结构化来源记录**（generationPrompt.params.refSources[]）。
 *
 * 显示与生成从此解耦：生成用 `handle`（Drama 句柄，后端契约不变），显示按
 * `sourceRef`（画布节点 id / `lib:<id>`）反查——不再拿句柄去猜 `node.filename`
 * 完全相等。旧数据没有 refSources 时，读路径退回 filename 相等匹配（宽容旧数据），
 * 写路径在生成与编辑两处升级（LEGACY_REFERENCE_KEYS 同款纪律），存量不回填。
 */
export interface TypedRefSource {
  /** Drama 句柄（与 filenames/filename/audioRefs/videoRefs 里的值一一对应）。 */
  readonly handle: string
  /** 来源：画布节点 id 或 `lib:<资产id>`。 */
  readonly sourceRef: string
}

/**
 * 读 params.refSources（宽容：非法形状逐项丢弃、按 handle 去重保序）。
 *
 * 只做形状校验，不校验 sourceRef 指向是否存在——那是显示层反查时的事。
 */
export function typedRefSourcesOf(raw: string | undefined): readonly TypedRefSource[] {
  const params = parseGenerationParams(raw)
  if (params === null || !Array.isArray(params.refSources)) return []
  const out: TypedRefSource[] = []
  for (const entry of params.refSources as unknown[]) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const handle = (entry as Record<string, unknown>).handle
    const sourceRef = (entry as Record<string, unknown>).sourceRef
    if (typeof handle !== 'string' || handle.length === 0) continue
    if (typeof sourceRef !== 'string' || sourceRef.length === 0) continue
    if (out.some(existing => existing.handle === handle)) continue
    out.push({ handle, sourceRef })
  }
  return out
}

/**
 * 写 params.refSources，返回新 JSON 串（其余键原样保留；与 withPromptField 同一
 * 放弃纪律：参数不可解析返回 `null`）。同 handle 后写覆盖先写（同一句柄换了来源
 * 以最新为准）；空数组 = 删键（不留 `refSources: []` 噪音）。
 */
export function withRefSources(
  raw: string | undefined,
  sources: readonly TypedRefSource[],
): string | null {
  const params = parseGenerationParams(raw)
  if (params === null) return null
  const merged = new Map<string, string>()
  for (const entry of sources) {
    if (entry.handle.length === 0 || entry.sourceRef.length === 0) continue
    merged.set(entry.handle, entry.sourceRef)
  }
  const next: GenerationParams = { ...params }
  if (merged.size === 0) delete next.refSources
  else next.refSources = [...merged].map(([handle, sourceRef]) => ({ handle, sourceRef }))
  return JSON.stringify(next)
}

/**
 * 把参数里的参考句柄（filename / filenames 去重后）逐个反查画布节点。
 *
 * CV-514 反查序：① `refSources` 里该句柄的 `sourceRef` 指向画布节点 → 按 **节点 id**
 * 命中（节点改名/换 filename 不再断链——显示与生成从此解耦）；② sourceRef 是
 * `lib:<id>` → node 恒 null，调用方传了 `libAssets` 时回填库资产（缩略图可用）；
 * ③ 无来源记录（旧数据）→ 退回旧的 filename 相等匹配；④ 有记录但节点已删除 →
 * **真断链**（node null 且 source null——与 ③ 的「匹配不上」语义不同）。
 */
export function resolveReferenceSummaries(
  names: readonly string[],
  nodes: readonly StudioCanvasNode[],
  refSources: readonly TypedRefSource[] = [],
  libAssets?: readonly LibraryAsset[],
): ReferenceSummary[] {
  return names.map((name) => {
    const typed = refSources.find(entry => entry.handle === name)
    if (typed !== undefined) {
      if (typed.sourceRef.startsWith('lib:')) {
        const lib = libAssets?.find(asset => asset.id === typed.sourceRef.slice('lib:'.length)) ?? null
        return { name, node: null, source: 'lib' as const, sourceRef: typed.sourceRef, lib }
      }
      const byId = nodes.find(candidate => candidate.id === typed.sourceRef)
      if (byId !== undefined) return { name, node: byId, source: 'canvas' as const, sourceRef: typed.sourceRef }
      return { name, node: null, source: null, sourceRef: typed.sourceRef }
    }
    const byName = nodes.find(candidate => candidate.filename === name) ?? null
    return { name, node: byName, ...(byName !== null ? { source: 'canvas' as const } : {}) }
  })
}

/**
 * `generateAsset` 真有分支的工具 —— 只有这些能原样重放。
 * 与 `src/generate.ts` 的 `if (tool === …)` 分发一一对应；新增分支必须同步这里，
 * 否则新工具的「重试」按钮会先一步出现在画布上（有按钮、打不通）。
 *
 * CV-195：后三项走 `generateAsset` 顶部的委派分支（各自的生产函数），
 * 不在下面那条 if/else 链里，但同样是「真能重放」的 —— 判据是**能不能打通**，
 * 不是**在哪条分支里**。
 */
const REPLAYABLE_TOOLS: readonly string[] = [
  'image_generate',
  'image_generate_withtxt',
  'image_fix',
  'character_generate',
  'video_generate',
  'video_composite',
  'music_generation',
  'tts_voiceover',
  'character_sheet',
  'extract_last_frame',
]

/**
 * 能否原地重放（重试）。
 *
 * 两个条件缺一不可：① toolName 在 `generateAsset` 的真实分支里；② 参数可解析。
 * 只看「有没有 generationPrompt」会把音频 / 四视图 / 抽帧那 8 个节点放进来。
 */
export function isReplayable(node: StudioCanvasNode): boolean {
  if (node.toolName === undefined) return false
  if (!REPLAYABLE_TOOLS.includes(node.toolName)) return false
  return generationParamsOf(node) !== null
}

/**
 * P2（2026-12-24）：视频生成类工具（**唯一判据**）。
 *
 * 只有 `video_generate` / `video_composite` 的 `generationPrompt` 才带
 * `aspectRatio / duration / resolution` 这类生成读数。此前画布角标与输入卡只看
 * 「generationPrompt 非空」，于是 `download_video`（参数只有 `{sourceSite}`）、
 * `subtitle_burn`（`{video, cues}`）、`cut_video`（`{source, start, end}`）这些
 * 节点会显示假读数（如「16:9 · 5s · 720P」）甚至假提示词框。判据收到工具名后，
 * 非生成类视频节点一律不出生成读数。
 */
export const VIDEO_GENERATION_TOOLS: readonly string[] = ['video_generate', 'video_composite']

/** 该节点是否视频生成类（`video_generate` / `video_composite`）—— 角标/读数判据。 */
export function isVideoGenerationNode(node: Pick<StudioCanvasNode, 'toolName'>): boolean {
  return node.toolName !== undefined && VIDEO_GENERATION_TOOLS.includes(node.toolName)
}

/** 生成参数里一段可编辑的自由文本。 */
export interface PromptField {
  /** 在 `generationPrompt` 里的键名。 */
  key: string
  /** 界面标签。 */
  label: string
}

const PROMPT_ONLY: readonly PromptField[] = [{ key: 'prompt', label: '提示词' }]

/**
 * toolName → 可编辑的自由文本字段。
 *
 * ⚠️ 这张表按**真画布实测**抄，不按工具命名习惯猜：
 * - 图片 / 视频三个工具共用 `prompt` 一个键；
 * - `music_generation` 的自由文本是 `caption_prompt`（音乐描述）与 `lyrics_prompt`
 *   （歌词）**两个**键，没有 `prompt` —— 只给一个「提示词」输入框会让用户改了个寂寞；
 * - `character_sheet`（四视图）与 `extract_last_frame`（抽帧）的参数里**没有自由
 *   文本**（前者只有 `image`/`step`，后者只有 `videoUrl`/`seek`）。显式声明成空表，
 *   而不是让它掉进下面的 `prompt` 兜底 —— 那会给用户一个「能改但改了没用」的框。
 */
const PROMPT_FIELDS_BY_TOOL: Readonly<Record<string, readonly PromptField[]>> = {
  image_generate: PROMPT_ONLY,
  image_generate_withtxt: PROMPT_ONLY,
  image_fix: PROMPT_ONLY,
  character_generate: PROMPT_ONLY,
  video_generate: PROMPT_ONLY,
  video_composite: PROMPT_ONLY,
  music_generation: [
    { key: 'caption_prompt', label: '音乐描述' },
    { key: 'lyrics_prompt', label: '歌词' },
  ],
  // CV-271：配音的两段自由文本（键 = Drama 请求体蛇形，与 generateSpeech 的
  // generationPrompt 一致）—— 只给一个「提示词」框会漏掉声音设计。
  tts_voiceover: [
    { key: 'txt_prompt', label: '朗读文本' },
    { key: 'instruct_prompt', label: '声音设计' },
  ],
  character_sheet: [],
  extract_last_frame: [],
}

/**
 * 某个节点上**可编辑的提示词字段**（空数组 = 该节点没有提示词可改，编辑器不出现）。
 *
 * 未登记的工具走宽容兜底：参数里真有一个字符串 `prompt` 才给编辑框（历史工具，
 * 如已下线的 `style_transfer`）。反过来，参数里没有 `prompt` 就什么都不给 ——
 * **不假设人人都有 `prompt`** 是这张表存在的全部理由。
 */
export function promptFieldsOf(node: StudioCanvasNode): readonly PromptField[] {
  if (node.toolName !== undefined) {
    const declared = PROMPT_FIELDS_BY_TOOL[node.toolName]
    if (declared !== undefined) return declared
  }
  const params = generationParamsOf(node)
  if (params !== null && typeof params.prompt === 'string') return PROMPT_ONLY
  return []
}

/** 读某个提示词字段的当前值（缺省 / 非字符串一律空串）。 */
export function promptValueOf(node: StudioCanvasNode, key: string): string {
  const params = generationParamsOf(node)
  const value = params === null ? undefined : params[key]
  return typeof value === 'string' ? value : ''
}

/**
 * 把某个提示词字段写回 `generationPrompt`，返回**新的 JSON 串**。
 *
 * 返回 `null` = 原参数不可解析（旧数据 / 手改），调用方必须放弃这次写入。
 * 其余键原样保留（`filename` / `sourceUrls` / `shotNodeIds` … 都是重放要用的）。
 *
 * CV-515（REQ-042 阶段 2）：`key === 'prompt'` 时**同步刷新 PromptSpec 段体**——
 * 发送侧 spec 优先（generate.ts video 车道），段体编辑只写 prompt 字符串会让
 * spec 陈旧、重放发旧内容。规则：编辑后的 prompt 能反解成六段 → 全量刷新段体
 * （sceneZh 保留）；反解不出（用户整篇改坏结构）→ spec 降级只留 sceneZh
 * （无段体的 spec 不参与发送组装，见 `hasPromptSpecSegments`）。
 */
export function withPromptField(raw: string | undefined, key: string, value: string): string | null {
  const params = parseGenerationParams(raw)
  if (params === null) return null
  if (key !== 'prompt') return JSON.stringify({ ...params, [key]: value })
  const previous = params.promptSpec
  const sceneZh = previous !== null && typeof previous === 'object' && !Array.isArray(previous) && typeof (previous as Record<string, unknown>).sceneZh === 'string'
    ? (previous as Record<string, unknown>).sceneZh
    : undefined
  const parsed = parseVideoPromptSpec(value)
  const nextSpec: Record<string, unknown> | undefined = parsed !== null
    ? { ...parsed, ...(sceneZh !== undefined ? { sceneZh } : {}) }
    : (sceneZh !== undefined ? { sceneZh } : undefined)
  const rest: Record<string, unknown> = { ...params, prompt: value }
  // CV-516：提示词一改，指纹必须跟着改 —— 否则版本对账拿旧 rev 当真相，
  // 旧提示词回写覆盖新版照样查不出来。
  rest.promptRev = promptRevOf(value)
  if (nextSpec !== undefined) rest.promptSpec = nextSpec
  else delete rest.promptSpec
  return JSON.stringify(rest)
}

/* ===================== REQ-003：图片参考位（槽位表 + 读写） =====================
 *
 * 详情抽屉里那块「生成时用的参考图」此前是**只读**的（REQ-003 的核心缺口）。
 * 要让它可增删换重排，先得有一份「哪个工具用什么键、几张、顺序有没有语义」的
 * 唯一事实源 —— 就是下面的 `REFERENCE_SLOTS`。
 *
 * 为什么不能写一套通用 UI 蒙上去：参考位在不同工具里形态不同，而且是**后端契约**
 * 的一部分（见 `host-tools.ts` 各工具的 `filename` / `filenames` 描述）：
 *
 * | 工具 | 键 | 语义 |
 * |---|---|---|
 * | `image_generate` | `filename`（单）或 `filenames`（多，≤4） | 二选一；顺序无语义 |
 * | `video_composite` | `filenames`（≤9） | **顺序即位次**：恒为多参考（`<Picture N>`；CV-269 拆分后 2 张图不再解释为首尾帧） |
 * | `video_generate` | `filename`（单，可选） | 就是 `<Picture 1>`（首帧）；另有 `filenameTail`（尾帧位，暂不进通用编辑区，CV-269） |
 * | `image_fix` / `character_generate` / `character_sheet` | `filename`（单，必填） | 只换不空 |
 *
 * 写回契约与 `withPromptField` **完全一致**（不可解析返回 `null`、其余键原样保留），
 * 因为两者动的是同一个 `generationPrompt` 串。
 */

/** 图片参考位规格。`keys` 是写参考用的键；两个键时表示**二选一**。 */
export interface ReferenceSlot {
  readonly keys: readonly string[]
  /** 必填：不允许清空（必填单槽"只换不空"，避免重试时才报参数错）。 */
  readonly required: boolean
  readonly max: number
  /** 位次有语义（`video_composite` 的顺序就是提示词里 `<Picture N>` 的编号）。 */
  readonly ordered: boolean
}

/** 槽位表 = 唯一事实源（REQ-003 方案 §4.1）。不在表里的工具**不出**参考编辑区。 */
export const REFERENCE_SLOTS: Readonly<Record<string, ReferenceSlot>> = {
  image_generate: { keys: ['filename', 'filenames'], required: false, max: 4, ordered: false },
  video_composite: { keys: ['filenames'], required: true, max: 9, ordered: true },
  video_generate: { keys: ['filename'], required: false, max: 1, ordered: false },
  image_fix: { keys: ['filename'], required: true, max: 1, ordered: false },
  character_generate: { keys: ['filename'], required: true, max: 1, ordered: false },
  // 四视图节点的参数是 `{image, step:'four-view'}`（不是 filename）—— 槽位键必须
  // 跟真实参数对齐，否则读路径恒 0 张、写回还会多写一个生成链不读的 filename 键。
  character_sheet: { keys: ['image'], required: true, max: 1, ordered: false },
}

/**
 * 历史遗留参考键：`styleFilename` 的生产者是早期的媒体工具集，随 CV-147「工具集
 * 收敛 26→22」退役。老节点的参数里可能仍有它 —— 读路径**保持宽容**（否则那些
 * 节点的参考图会凭空消失），写路径**一律删掉**（否则刚被删掉的那张会在下一次
 * 渲染时"复活"）。
 */
const LEGACY_REFERENCE_KEYS: readonly string[] = ['styleFilename']

/**
 * 位次读数（中文），位次无语义的槽返回 `null`。
 *
 * 放在这里而不是 UI 里：它是**槽位表的下游规则**（`ordered` + 张数 → 模式名），
 * 与 `REFERENCE_SLOTS` 必须一起演进；放 UI 就只能靠渲染台间接验。
 *
 * `avCount`（audioRefs + videoRefs 段数，见 `audioVideoRefCountOf`）非空时
 * **一律**是多参考 r2v（`providers/capability.ts` 的 `capabilityOf`：带参考
 * 音频/视频即强制 multi-reference，与张数无关）——不把这段计入，就会出现
 * 「2 图 + 1 段参考音频」显示 FL2VA、实际走 r2v 的读数说谎（A-1 复核 hotfix ②）。
 */
export function referenceModeLabel(ordered: boolean, count: number, avCount = 0): string | null {
  if (!ordered) return null
  if (avCount > 0) return `${count} 图 + ${avCount} 段音/视频 · 多参考 Ref2VA`
  if (count <= 1) return `${count} 张 · 首帧 I2VA`
  if (count === 2) return '2 张 · 首尾帧 FL2VA'
  return `${count} 张 · 多参考 Ref2VA`
}

/**
 * 节点 generationPrompt 里 audioRefs + videoRefs 的段数（A-1 复核 hotfix ②）。
 *
 * `referenceNamesOf` 只读图片键（filename/styleFilename/filenames），音/视频参考
 * 在读数里完全不可见——这里单独给计数，供模式读数与详情侧「还有 N 段音/视频参考」
 * 使用。三类参考的完整三段式展示归 CV-268（待拍板），本函数只保读数不说谎。
 */
export function audioVideoRefCountOf(raw: string | undefined): number {
  const params = parseGenerationParams(raw)
  if (params === null) return 0
  const count = (key: string): number => (Array.isArray(params[key]) ? (params[key] as unknown[]).length : 0)
  return count('audioRefs') + count('videoRefs')
}

/** 该节点的图片参考位规格；不可编辑返回 `null`（UI 据此决定出不出这块）。 */
export function referenceSlotOf(node: Pick<StudioCanvasNode, 'toolName'>): ReferenceSlot | null {
  if (node.toolName === undefined) return null
  return REFERENCE_SLOTS[node.toolName] ?? null
}

/**
 * 按**参数顺序**抽出现有参考句柄（`filename` → 历史键 → `filenames[]`），去重保序。
 *
 * 这是详情抽屉「生成时用的参考图」的数据来源（此前内联写在 `NodeDetailDrawer`
 * 里，收口到这里以便单测直连、并与写路径共用同一份规则）。
 */
export function referenceNamesOf(raw: string | undefined): readonly string[] {
  const params = parseGenerationParams(raw)
  if (params === null) return []
  const names: string[] = []
  const push = (value: unknown): void => {
    if (typeof value !== 'string' || value.length === 0) return
    if (!names.includes(value)) names.push(value)
  }
  push(params.filename)
  // 四视图（character_sheet）的参考位键是 `image`，只认 step 哨兵避免误读其它工具的
  // 同名键（如分析类工具的 image URL）。
  if (params.step === 'four-view') push(params.image)
  for (const key of LEGACY_REFERENCE_KEYS) push(params[key])
  if (Array.isArray(params.filenames)) params.filenames.forEach(push)
  return names
}

/**
 * 归一化写回参考位，返回**新的 JSON 串**；拒绝写入时返回 `null`。
 *
 * 归一化规则（方案 §4.1）：
 * - **0 张**：必填槽拒绝（`null`）；可选槽删掉全部参考键（含历史键）；
 * - **1 张**：写单值键（`filename`；槽只有 `filenames` 时写 `filenames: [x]`），删掉另一个键；
 * - **≥2 张**：只写 `filenames`（保序），删掉 `filename`；
 * - **超上限** / **参数不可解析**：`null` —— 调用方必须放弃写入并给出理由，
 *   绝不静默截断（静默采样是 Host 侧行为，UI 不替用户做决定）。
 */
export function withReferenceNames(
  raw: string | undefined,
  slot: ReferenceSlot,
  names: readonly string[],
): string | null {
  const params = parseGenerationParams(raw)
  if (params === null) return null
  const unique = names.filter((name, index) => name.length > 0 && names.indexOf(name) === index)
  if (unique.length > slot.max) return null
  if (unique.length === 0 && slot.required) return null
  const next: GenerationParams = { ...params }
  for (const key of slot.keys) delete next[key]
  for (const key of LEGACY_REFERENCE_KEYS) delete next[key]
  if (unique.length === 1) {
    // 单值键 = 槽位声明的非数组键（filename / image / …）；只有纯数组槽才写 filenames。
    const single = slot.keys.find(key => key !== 'filenames') ?? 'filenames'
    next[single] = single === 'filenames' ? [...unique] : unique[0]
  } else   if (unique.length > 1) {
    next.filenames = [...unique]
  }
  return JSON.stringify(next)
}

/**
 * 读节点当前持有的**全部**参考句柄（跨 video 两模式 + image 槽 + 历史键），去重保序。
 *
 * `referenceNamesOf` 只服务 image 详情托盘（filename / filenames / 历史键），不含
 * video 托盘的 `filenameTail` / `videoRefs` / `audioRefs`。来源维护必须看到全部分类：
 * 删掉某一类的一项时，其他类里仍被引用的句柄来源不能被连带清掉。
 */
export function allReferenceHandlesOf(raw: string | undefined): readonly string[] {
  const params = parseGenerationParams(raw)
  if (params === null) return []
  const out: string[] = []
  const push = (value: unknown): void => {
    if (typeof value !== 'string' || value.length === 0) return
    if (!out.includes(value)) out.push(value)
  }
  push(params.filename)
  if (params.step === 'four-view') push(params.image)
  push(params.filenameTail)
  for (const key of LEGACY_REFERENCE_KEYS) push(params[key])
  for (const key of ['filenames', 'videoRefs', 'audioRefs']) {
    const list = params[key]
    if (Array.isArray(list)) list.forEach(push)
  }
  return out
}

/**
 * video 全能参考托盘的**唯一写入口**：写分类参数键的同时同步维护 `refSources`。
 *
 * `commitCategory` 此前只写句柄（filenames/videoRefs/audioRefs），不带来源；而
 * `resolveRefEntries` 在解析时会 Host 侧回写源节点 `filename = asset_id`，客户端
 * store 不知情。UI 反查缩略图只能退回 `node.filename === handle` 兜底 → 源节点一旦
 * 自愈换名，句柄还有效却显示「参考已断链」（image 槽走 `commitRefs` 有记来源，
 * 不受影响；vide 托盘这条漏了）。
 *
 * 与 image 槽 `commitRefs` 同口径：保留仍被**任一**分类引用的旧来源 +
 * 本轮新解析的 `learned`（同句柄后写覆盖先写）；写回后没有任何来源则删键。
 */
export function withCategorySources(
  raw: string | undefined,
  key: string,
  value: unknown,
  learned: readonly TypedRefSource[] = [],
): string | null {
  const written = withGenerationParam(raw, key, value)
  if (written === null) return null
  const liveHandles = allReferenceHandlesOf(written)
  const kept = typedRefSourcesOf(written).filter(entry => liveHandles.includes(entry.handle))
  return withRefSources(written, [...kept, ...learned])
}
