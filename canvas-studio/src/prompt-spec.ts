/**
 * REQ-042 阶段 2（CV-515）：六段式提示词的**结构化快照**（PromptSpec）与组装。
 *
 * ## 为什么独立成模块
 *
 * 与 `prompt-injection.ts` 同款理由：Host（generate.ts 发送侧 / host-tools.ts 落盘侧）、
 * 客户端（NodeInputCard 中文场景槽 / PromptEditor 分段视图 / StyleHintBar 预览）、
 * 测试三方都要同一份「六段 ↔ 结构化字段」的映射。本模块**不依赖任何运行时**
 * （无 fs / 无网络 / 无 React），改动时勿引入副作用。
 *
 * ## 数据契约（方案 §2①）
 *
 * - `parseVideoPromptSpec`：把模型写的六段式 prompt 反解成 spec（读宽容——段名不齐
 *   或非六段式返回 `null`，调用方透传 legacy，绝不猜）。
 * - `composeVideoPrompt`：把 spec 组装回六段式发送文本（**组装唯一入口**）。
 *   六段段名 / 顺序 / 段间空行与 H3-Context-IR Ref2VA 契约逐字节同构
 *   （`skills/h3-prompt-writing/references/format-ref2va.md`）。
 * - guard（拍板②折中）：画幅 + 无字护栏系统模板句**强制**、质感句保留模型写。
 *   模板句熔在 `detailed_description` 开头（现状形态）；parse 时按模板句式剥离进
 *   `guard` 键，剥离不出 = `''`（legacy 原样，compose 不补写——重放逐字节同构）；
 *   新数据的「强制」在工具层写路径（`upgradeGuardSpec`），不在 compose（compose 保持
 *   纯组装，发送形态永远 = spec 说的是什么）。
 * - `sceneZh`：中文场景描述（P1 痛点的编辑口）。**只显示与编辑，不进发送文本**——
 *   英文是发送产物（拍板①），zh→en 改写走对话 agent（skill 纪律），系统不机翻。
 */

/** 六段段名（顺序不可变）。 */
export const SIX_SEGMENT_NAMES = [
  'subject_definitions',
  'summary',
  'retention_analysis',
  'detailed_description',
  'overall_soundscape',
  'non_diegetic_music',
] as const

/**
 * 六段式提示词的结构化快照（generationPrompt.params.promptSpec）。
 *
 * 每个键 = 对应段的**段体**（不含段名行、不含段间分隔空行）。键缺省 = 该段不存在
 * （compose 跳过）。`guard` 特殊：它是 `detailed_description` 开头的系统护栏句，
 * 不独立成段；`''` = legacy 原样（开头无模板句），非空 = 模板句已就位。
 */
export interface VideoPromptSpec {
  /** `subject_definitions` 段体（`<Subject N>` / `<Picture N>` … 定义行）。 */
  subjects?: string
  /** `summary` 段体（含 `[task type]` 前缀）。 */
  summary?: string
  /** `retention_analysis` 段体（逐标签档位行）。 */
  retention?: string
  /** `detailed_description` 段体（`[Shot N]` 节拍 + 台词；**不含** guard 句）。 */
  description?: string
  /** `overall_soundscape` 段体。 */
  soundscape?: string
  /** `non_diegetic_music` 段体。 */
  music?: string
  /**
   * 系统护栏句（画幅 + 无字护栏；拍板②系统模板强制，质感句保留模型写在
   * `description` 开头）。`''` = legacy 原样不补；缺省 = parse 没跑到（非六段不落 spec）。
   */
  guard?: string
  /**
   * 中文场景描述（P1 编辑口）。只给用户看与改，**不进发送文本**（英文只作发送
   * 产物，拍板①）；zh→en 改写走对话 agent。旧数据没有这个键。
   */
  sceneZh?: string
}

/** 段名行：整行只有 `段名:`（允许尾随空白）。 */
const SEGMENT_HEAD_RE = /^\s*([a-z_]+):\s*$/

/**
 * 系统护栏模板句（拍板②：画幅 + 无字护栏强制）。句式**固定**——parse 靠它精确
 * 剥离，改句式必须同步 `GUARD_SENTENCE_RE` 与测试的反向变异锚。
 */
export function guardSentences(aspectRatio?: string): string {
  const ratio = aspectRatio !== undefined && /^\d+:\d+$/.test(aspectRatio.trim()) ? aspectRatio.trim() : '16:9'
  return `The target video is in ${ratio} aspect ratio. No on-screen text, subtitles, captions, or watermarks appear in any frame of the video.`
}

/** guard 模板句的剥离正则（行首锚定 + 句式全匹配；风格句「The target video is in a …」不命中）。 */
const GUARD_SENTENCE_RE = /^The target video is in (?:\d+:\d+) aspect ratio\. No on-screen text, subtitles, captions, or watermarks appear in any frame of the video\.\s*/

/**
 * 把六段式 prompt 反解成 spec。
 *
 * 返回 `null` = 不是六段式（三段式 base / 纯文本 / 段名不齐或乱序）——调用方透传
 * legacy，绝不猜。宽容面：段名行允许首尾空白；段体原样保留（除段间分隔空行外
 * 逐字节不动）；guard 模板句按句式剥离进 `guard` 键（剥离不出 = `''`）。
 */
export function parseVideoPromptSpec(prompt: string): VideoPromptSpec | null {
  const lines = prompt.split('\n')
  // 按段名行切块：head 行号 + 段体行区间。段间分隔空行归「结构」，不进段体。
  interface Block { name: string; head: number; bodyStart: number; bodyEnd: number }
  const blocks: Block[] = []
  let current: Block | null = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string
    const match = SEGMENT_HEAD_RE.exec(line)
    if (match === null) continue
    if (current !== null) {
      let bodyEnd = index
      while (bodyEnd > current.bodyStart && (lines[bodyEnd - 1] as string).trim() === '') bodyEnd -= 1
      current.bodyEnd = bodyEnd
      blocks.push(current)
    }
    current = { name: match[1] as string, head: index, bodyStart: index + 1, bodyEnd: index + 1 }
  }
  if (current !== null) {
    let bodyEnd = lines.length
    while (bodyEnd > current.bodyStart && (lines[bodyEnd - 1] as string).trim() === '') bodyEnd -= 1
    current.bodyEnd = bodyEnd
    blocks.push(current)
  }
  // 段名齐、顺序对、无段名外的行（第一块之前不许有正文）才认六段式。
  if (blocks.length !== SIX_SEGMENT_NAMES.length) return null
  if (blocks[0] !== undefined && blocks[0].head !== 0) return null
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index] as Block
    if (block.name !== SIX_SEGMENT_NAMES[index]) return null
  }
  const bodyOf = (block: Block): string => lines.slice(block.bodyStart, block.bodyEnd).join('\n')
  const description = bodyOf(blocks[3] as Block)
  // guard 剥离：description 开头命中模板句 → 剥进 guard 键（guard 不含尾随分隔空白，
  // 分隔由 compose 重组时补一个空格）；其余（质感句/正文）原样保留。
  const guardMatch = GUARD_SENTENCE_RE.exec(description)
  const guard = guardMatch === null ? '' : guardMatch[0].replace(/\s+$/, '')
  const spec: VideoPromptSpec = {
    subjects: bodyOf(blocks[0] as Block),
    summary: bodyOf(blocks[1] as Block),
    retention: bodyOf(blocks[2] as Block),
    description: guardMatch === null ? description : description.slice(guardMatch[0].length),
    soundscape: bodyOf(blocks[4] as Block),
    music: bodyOf(blocks[5] as Block),
    guard,
  }
  return spec
}

/** 六段键 ↔ spec 键的组装顺序（与段名顺序一一对应）。 */
const SPEC_KEYS: readonly (keyof Omit<VideoPromptSpec, 'guard' | 'sceneZh'>)[] = [
  'subjects',
  'summary',
  'retention',
  'description',
  'soundscape',
  'music',
]

/**
 * 把 spec 组装成六段式发送文本（**组装唯一入口**）。
 *
 * 形态与 H3-Context-IR 契约逐字节同构：段名行独占一行、段体从下一行开始、
 * 段间恰好一个空行、无尾随换行。`guard` 非空时拼在 `detailed_description` 段体
 * 最前（与现状「guard 熔在开头句」的形态一致）。段体为空的段跳过（不发明段名）。
 * `sceneZh` 不参与组装（中文不发送，拍板①）。
 */
export function composeVideoPrompt(spec: VideoPromptSpec): string {
  const blocks: string[] = []
  for (let index = 0; index < SPEC_KEYS.length; index += 1) {
    const key = SPEC_KEYS[index] as keyof Omit<VideoPromptSpec, 'guard' | 'sceneZh'>
    const name = SIX_SEGMENT_NAMES[index] as string
    let body = spec[key]
    if (typeof body !== 'string') continue
    if (key === 'description' && typeof spec.guard === 'string' && spec.guard !== '') {
      // guard 拼回段体最前：parse 剥离时吃掉了句尾分隔空白，这里按需补一个空格
      // （body 已带前导空白或为空则直接拼接），形态与现状「guard 熔在开头句」一致。
      body = body.length === 0 || /^\s/.test(body) ? `${spec.guard}${body}` : `${spec.guard} ${body}`
    }
    if (body.trim() === '') continue
    blocks.push(`${name}:\n${body}`)
  }
  return blocks.join('\n\n')
}

/**
 * 六段段名的母语标签（REQ-043 / CV-520）。
 *
 * 段名是给 H3 的**契约键**（`subject_definitions` 这类），用户不需要认识它们。
 * 母语编辑面把段名换成这组标签，英文段落只作只读派生产物展示。
 */
export const SEGMENT_LABELS_ZH: Readonly<Record<(typeof SIX_SEGMENT_NAMES)[number], string>> = {
  subject_definitions: '人物定义',
  summary: '概览',
  retention_analysis: '留存分析',
  detailed_description: '详细描述',
  overall_soundscape: '环境音',
  non_diegetic_music: '非叙事音乐',
}

/** 段名 → studio.ui 字典 key（UI 按当前语言渲染标签）。 */
export type SegmentLabelKey =
  | 'briefSegSubjects'
  | 'briefSegSummary'
  | 'briefSegRetention'
  | 'briefSegDescription'
  | 'briefSegSoundscape'
  | 'briefSegMusic'

export const SEGMENT_LABEL_KEYS: Readonly<Record<(typeof SIX_SEGMENT_NAMES)[number], SegmentLabelKey>> = {
  subject_definitions: 'briefSegSubjects',
  summary: 'briefSegSummary',
  retention_analysis: 'briefSegRetention',
  detailed_description: 'briefSegDescription',
  overall_soundscape: 'briefSegSoundscape',
  non_diegetic_music: 'briefSegMusic',
}

/** 只读英文层的一段视图（段名键 + 母语标签 + 段体）。 */
export interface SegmentView {
  readonly key: string
  /** 中文真值（测试用；UI 渲染走 labelKey）。 */
  readonly zh: string
  readonly labelKey: SegmentLabelKey
  readonly en: string
}

/**
 * 把 spec 摊成「段名 → 母语标签 → 段体」的展示列表（只列有段体的段）。
 *
 * `guard` 拼回 `description`（与 `composeVideoPrompt` 的发送形态一致）—— 用户看到
 * 的这段应当等于真正发出去的那段，不是 parse 剥离后的中间态。
 */
export function segmentViewsOf(spec: VideoPromptSpec): SegmentView[] {
  const out: SegmentView[] = []
  for (let index = 0; index < SPEC_KEYS.length; index += 1) {
    const key = SPEC_KEYS[index] as keyof Omit<VideoPromptSpec, 'guard' | 'sceneZh'>
    let body = spec[key]
    if (typeof body !== 'string' || body.trim() === '') continue
    if (key === 'description' && typeof spec.guard === 'string' && spec.guard !== '') {
      body = body.length === 0 || /^\s/.test(body) ? `${spec.guard}${body}` : `${spec.guard} ${body}`
    }
    const name = SIX_SEGMENT_NAMES[index] as (typeof SIX_SEGMENT_NAMES)[number]
    out.push({ key: name, zh: SEGMENT_LABELS_ZH[name], labelKey: SEGMENT_LABEL_KEYS[name], en: body })
  }
  return out
}

/**
 * 写路径的 guard 强制（拍板②）：spec 六段齐但开头无护栏句（`guard === ''`）时，
 * 补系统模板句并重组 `description`。质感句（模型写）保留在 `description` 开头——
 * 模板句拼在它之前，形态与现状「guard 熔在开头」一致。已有护栏句或非空 guard
 * 原样返回（不重复注入）。返回 `null` = 传入不是合法 spec（防御，调用方透传）。
 */
export function upgradeGuardSpec(spec: VideoPromptSpec, aspectRatio?: string): VideoPromptSpec {
  if (spec.guard !== '') return spec
  const template = guardSentences(aspectRatio)
  return { ...spec, guard: template }
}

/**
 * spec 是否带**至少一个六段段体**（`guard` / `sceneZh` 不算段体）。
 *
 * 发送侧的降级判据：手搭的 spec（如旧节点 UI 只写了 sceneZh）没有段体，compose
 * 会得空串——这种 spec **不参与发送组装**，照旧发 prompt 原文；sceneZh 只是
 * 跟随节点的中文备注。工具层落盘的快照六段齐全，恒为 true。
 */
export function hasPromptSpecSegments(spec: VideoPromptSpec): boolean {
  return SPEC_KEYS.some(key => typeof spec[key] === 'string')
}

/**
 * REQ-042 阶段 3：从提示词提取 `[Shot N]` 节拍序号（按出现顺序去重）。
 *
 * `[Shot N]` 是 H3 **一条视频内部的切镜节拍**（`format-ref2va.md`），不是故事板
 * 的 shot.id（`S1-Sh1`）；一条 clip 写多个节拍完全合法，所以本函数只做**对账**，
 * 不做「节拍数 == 分镜卡数」的硬判据。六段式 / 三段式 / 纯文本一视同仁。
 */
export function shotBeatsOf(prompt: string): number[] {
  const out: number[] = []
  for (const match of prompt.matchAll(/\[Shot\s+(\d+)\]/gu)) {
    const number = Number(match[1])
    if (Number.isInteger(number) && number > 0 && !out.includes(number)) out.push(number)
  }
  return out
}

/**
 * REQ-042 阶段 3：提示词的稳定短指纹（FNV-1a 32 位，8 位十六进制）。
 *
 * 随 generationPrompt 落盘（`promptRev`）并在编辑 prompt 时同步刷新，
 * 让「旧版本提示词回写覆盖新版」可检测：重新计算当前 prompt 的 rev 与
 * 节点上记的 rev 一比即知，不必靠猜 replaces 链。纯确定性，无运行时依赖。
 */
export function promptRevOf(prompt: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < prompt.length; index += 1) {
    hash ^= prompt.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * 从 agent 传入的 shotRefs 里解析**卡的实际镜号**（`S1-Sh1` / `分镜 1` / 裸数字）。
 * 节点 id 不可解析就跳过 —— 读宽容，不让解析失败反而制造新告警。
 */
export function shotNumbersOf(refs: readonly unknown[] | undefined): number[] {
  if (!Array.isArray(refs)) return []
  const out: number[] = []
  for (const raw of refs) {
    const value = String(raw ?? '').trim()
    if (value === '') continue
    const match = /(?:^|[\s/·-])[Ss]h(\d+)\b/u.exec(value)
      ?? /分镜\s*(\d+)/u.exec(value)
      ?? /^(\d+)$/u.exec(value)
    if (match === null) continue
    const number = Number(match[1])
    if (Number.isInteger(number) && number > 0 && !out.includes(number)) out.push(number)
  }
  return out
}

/**
 * 节拍 ↔ 绑镜声明的对账告警（**只报不拦**）。
 *
 * 两条判据（优先用镜号集合，拿不到才退回数量）：
 * - `shotRefs` 能解析出镜号时比较**编号**：`[Shot 1,3]` 对 `S1-Sh1,S1-Sh2`
 *   必须报（数量同为 2，只比数量会漏）；
 * - 全是节点 id（解析不出镜号）时沿用数量对账。
 *
 * 文案明说两者层级不同，让 agent/用户自行判断是有意的多切镜还是写错了镜号 ——
 * 硬拦会误杀合法多节拍片。
 */
export function shotBeatNotice(
  beats: readonly number[],
  shotNodeIds: readonly string[] | undefined,
  shotRefs?: readonly unknown[],
): string | null {
  if (beats.length === 0) return null
  const bound = shotNodeIds?.length ?? 0
  const known = shotNumbersOf(shotRefs)
  if (known.length === 0) {
    if (bound === 0 || beats.length === bound) return null
    return `提示词写了 ${String(beats.length)} 个 [Shot] 节拍（${beats.map(String).join(', ')}），但 shotRefs 指向 ${String(bound)} 张分镜卡。[Shot N] 是片内切镜节拍、不是镜号；若是有意的多切镜可忽略，否则请核对 shotRefs。`
  }
  const unknownBeats = beats.filter(number => !known.includes(number))
  if (unknownBeats.length === 0) return null
  const unused = known.filter(number => !beats.includes(number))
  return `提示词的 [Shot] 节拍（${beats.map(String).join(', ')}）与 shotRefs 声明的镜号（${known.map(String).join(', ')}）对不上：节拍 ${unknownBeats.map(String).join(', ')} 没有对应分镜卡${unused.length > 0 ? `，分镜 ${unused.map(String).join(', ')} 本条提示词没拍` : ''}。[Shot N] 是片内切镜节拍、不是镜号；若是有意的多切镜可忽略，否则请核对 shotRefs。`
}
