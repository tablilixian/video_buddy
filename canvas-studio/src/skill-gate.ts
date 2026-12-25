/**
 * Skill 加载门禁（2026-12-22，两场真机会话复盘）。
 *
 * ## 为什么需要它
 *
 * 2026-12-22 复盘两场真机会话（3D 罐子 / 冷泡乌龙广告）发现：总纲加载了，但
 * 体裁壳（`product-format-director`）与能力槽位 skill（`voiceover-writing` /
 * `h3-prompt-writing` / `krea2-*`）全程 0 加载，模型凭感觉直接出图 / 出视频 /
 * 配旁白，而且全部成功。原因四层叠加：系统提示词路线锁把加载窗口锁死、步骤门
 * 逼着意图卡后立刻写故事板、阶段预算把 `skill` 调用计进分册额度、**宿主侧没有
 * 任何“已加载 skill”记录与校验**。
 *
 * 本模块把 L2 体裁壳与 L3/K 能力槽位从“文本祈使句”升级为**代码事实**：
 *
 * - `skills/toolchain.md` 的《能力槽位绑定表》是槽位 → skill 的唯一事实源；
 *   本文件保存一份静态映射，`tests/skill-gate.test.mjs` 断言两者逐项一致，
 *   漂移直接红（新增槽位 skill 改绑定表 + 这里，两处同改）；
 * - `noteSkillResult` 在 `tools/post-execute` 记录本会话已成功加载 / 加载失败
 *   的 skill（按 session key 隔离、仅驻内存，插件重载即重置）；
 * - `judgeSkillGate` 在 `tools/pre-execute` 拦两类调用：
 *   1. 生成工具缺对应能力槽位 skill（`tts_*` → `voiceover-writing` 等）；
 *   2. `write_storyboard` 缺意图卡声明的体裁壳（仅当意图卡 `genre` 属于六大体裁）。
 * - **降级条款**：被点名的 skill 若本会话已尝试加载并失败过一次，直接放行
 *   （拦“没尝试加载”，不拦“加载失败”），避免模型卡死在加载错误里；
 * - **只对创作会话生效**（`agentPreset === 'canvas'`），非创作会话零行为变化；
 * - `skill` 工具本身永远放行（由调用方保证不在此表内）。
 *
 * 注意：`music_generation` / `tts_voiceover` 的描述里早就写了“写之前先加载它”，
 * 但文字没有约束力 —— 真机两场都没加载且调用成功。门禁只认“加载成功/失败过”。
 */
import { normalizeGenre, type SkillGenre } from './intent-genre.js'
import type { RenderRoute } from './spec-gate.js'

export { GENRE_OPTIONS, intentGenreOfArgs, normalizeGenre, type SkillGenre } from './intent-genre.js'

/** 六大体裁 → 体裁壳（`*-format-director`）。风格链 / 无体裁不设壳。 */
export const GENRE_DIRECTOR: Readonly<Record<Exclude<SkillGenre, 'style' | 'none'>, string>> = {
  product: 'product-format-director',
  brand: 'brand-format-director',
  social: 'social-ad-format-director',
  explainer: 'explainer-format-director',
  dataviz: 'data-viz-format-director',
  drama: 'drama-format-director',
}

/**
 * 能力槽位 → 知识型 skill（与 `skills/canvas-studio-creation/references/toolchain.md`
 * §能力槽位绑定表逐项一致；测试 `tests/skill-gate.test.mjs` 对账）。
 */
export const SLOT_SKILLS: Readonly<Record<string, string>> = {
  'video-prompt': 'h3-prompt-writing',
  'image-t2i': 'krea2-turbo-writing',
  'image-edit': 'krea2-edit-writing',
  'audio-music': 'music-prompt-writing',
  'audio-voice': 'voiceover-writing',
  'camera-language': 'cinematic-moves',
}

/** 槽位 → 工具触发说明（意图卡回执用）。 */
export const SLOT_TOOL_HINTS: Readonly<Record<string, string>> = {
  'video-prompt': 'video_generate / video_composite',
  'image-t2i': 'image_generate（无参考图）/ image_generate_withtxt / character_sheet',
  'image-edit': 'image_generate（带 filename / filenames 参考图）',
  'audio-voice': 'tts_voiceover / tts_narration',
  'audio-music': 'music_generation',
  'camera-language': '运镜词汇（可选，不单独设门禁）',
}

/**
 * 六大体裁中额外需要前置定向壳的体裁（dataviz 同时是知识型讲解，按知识型纪律
 * 需要先由 `explainer-format-director` 完成受众/记忆点/结构定向）。
 */
export function requiredDirectorsFor(genre: SkillGenre): string[] {
  if (genre === 'style' || genre === 'none') return []
  const primary = GENRE_DIRECTOR[genre]
  return genre === 'dataviz' ? [primary, GENRE_DIRECTOR.explainer] : [primary]
}

/**
 * 体裁壳路由表指定的下游 executor（当前仅 brand 的生成链在宿主侧可确定；
 * web-native 路线不需要生成 executor）。
 */
export function requiredExecutorFor(genre: SkillGenre, route: RenderRoute | undefined): string | undefined {
  if (genre === 'brand' && (route === 'canvas' || route === 'mixed')) return 'brand-promo-video-generator'
  if (genre === 'social' && (route === 'canvas' || route === 'mixed')) return 'ugc-selling-video-generator'
  return undefined
}

/** 工具调用参数里取 skill 名（`skill` 工具唯一参数 `name`）。 */
export function skillNameOfArgs(args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const name = (args as { name?: unknown }).name
  if (typeof name !== 'string') return undefined
  const trimmed = name.trim()
  return trimmed === '' ? undefined : trimmed
}

interface SkillGateState {
  /** 本会话已成功加载过的 skill 名。 */
  readonly loaded: Set<string>
  /** 本会话尝试加载但失败的 skill 名（失败一次即降级放行）。 */
  readonly failed: Set<string>
  /** 意图卡声明的体裁（最近一次成功确认）。 */
  genre?: SkillGenre
  /** 意图卡声明的路线（最近一次成功确认；用于体裁下游 executor 门禁）。 */
  route?: RenderRoute
  /** 是否已成功确认过意图卡（用于回执提示）。 */
  intentSeen: boolean
}

const states = new Map<string, SkillGateState>()
const FALLBACK_KEY = '_current'

function keyOf(sessionKey?: string): string {
  return sessionKey !== undefined && sessionKey !== '' ? sessionKey : FALLBACK_KEY
}

function stateOf(sessionKey?: string, create = false): SkillGateState | undefined {
  const key = keyOf(sessionKey)
  let state = states.get(key)
  if (state === undefined && create) {
    state = { loaded: new Set(), failed: new Set(), intentSeen: false }
    states.set(key, state)
  }
  return state
}

/** 记录一次 `skill` 工具调用结果（`tools/post-execute` 调用）。 */
export function noteSkillResult(sessionKey: string | undefined, skillName: string, ok: boolean): void {
  const name = skillName.trim()
  if (name === '') return
  const state = stateOf(sessionKey, true) as SkillGateState
  if (ok) {
    state.loaded.add(name)
    return
  }
  // 加载失败一次即记入 failed：门禁据此放行，不拦「加载失败」。
  state.failed.add(name)
}

/** 记录意图卡声明的体裁与路线（`confirm_intent_card` 成功时调用）。 */
export function noteIntentGenre(
  sessionKey: string | undefined,
  genre: SkillGenre | undefined,
  route?: RenderRoute,
): void {
  const state = stateOf(sessionKey, true) as SkillGateState
  state.intentSeen = true
  if (genre !== undefined) state.genre = genre
  if (route !== undefined) state.route = route
}

/**
 * 从故事板 `meta` 读体裁并归一化（D4 持久事实源回退）。
 *
 * 会话内存表（`noteIntentGenre`）在插件重载 / 重启后丢失，会让体裁壳门禁 fail-open；
 * `storyboard.meta.genre` 本就随故事板落盘，作为持久事实源在内存未命中时回退读。
 */
export function genreFromStoryboardMeta(meta: { genre?: unknown } | undefined): SkillGenre | undefined {
  if (meta === undefined) return undefined
  return normalizeGenre(meta.genre)
}

/** 某 skill 是否已满足（加载成功过，或尝试加载失败过一次）。 */
function satisfied(state: SkillGateState | undefined, skillName: string): boolean {
  if (state === undefined) return false
  return state.loaded.has(skillName) || state.failed.has(skillName)
}

/** 工具参数里是否带了参考图（决定 image_generate 走 `image-edit` 还是 `image-t2i` 槽位）。 */
function hasImageReference(args: unknown): boolean {
  if (typeof args !== 'object' || args === null) return false
  const record = args as { filename?: unknown; filenames?: unknown }
  if (typeof record.filename === 'string' && record.filename.trim() !== '') return true
  if (Array.isArray(record.filenames) && record.filenames.length > 0) return true
  if (typeof record.filenames === 'string' && record.filenames.trim() !== '') return true
  return false
}

export interface SkillRequirement {
  readonly slot: string
  readonly skill: string
}

/**
 * 某次工具调用需要的能力槽位 skill。
 * 返回 undefined 表示该工具不受槽位门禁约束。
 */
export function requiredSlotSkill(name: string, args: unknown): SkillRequirement | undefined {
  switch (name) {
    case 'tts_voiceover':
    case 'tts_narration':
      return { slot: 'audio-voice', skill: SLOT_SKILLS['audio-voice'] as string }
    case 'music_generation':
      return { slot: 'audio-music', skill: SLOT_SKILLS['audio-music'] as string }
    case 'image_generate':
      return hasImageReference(args)
        ? { slot: 'image-edit', skill: SLOT_SKILLS['image-edit'] as string }
        : { slot: 'image-t2i', skill: SLOT_SKILLS['image-t2i'] as string }
    case 'image_generate_withtxt':
    case 'character_sheet':
      return { slot: 'image-t2i', skill: SLOT_SKILLS['image-t2i'] as string }
    case 'video_generate':
    case 'video_composite':
      return { slot: 'video-prompt', skill: SLOT_SKILLS['video-prompt'] as string }
    default:
      return undefined
  }
}

export interface SkillGateOptions {
  /** 仅创作会话生效（`agentPreset === 'canvas'`）。 */
  readonly creationSession: boolean
  /** 会话键（`exec.agent.session.header.id`）；缺省落兜底桶。 */
  readonly sessionKey?: string | undefined
  /**
   * 会话内存表未命中时的体裁回退（D4：由调用方读 `storyboard.meta.genre` 经
   * {@link genreFromStoryboardMeta} 归一后传入；内存表命中优先）。
   */
  readonly fallbackGenre?: SkillGenre | undefined
}

export interface SkillGateVerdict {
  /** true ⇒ 在派发前拒掉。 */
  readonly block: boolean
  /** 拒收时给模型看的原因（放行时为空串）。 */
  readonly reason: string
}

const ALLOW: SkillGateVerdict = { block: false, reason: '' }

/** 生成工具缺槽位 skill 的拒收回执。 */
export function slotSkillRejectText(toolName: string, requirement: SkillRequirement): string {
  return [
    `⛔ 调用 \`${toolName}\` 之前必须先加载能力槽位 skill：\`skill(name="${requirement.skill}")\`。`,
    `本次调用属于 \`${requirement.slot}\` 槽位（写提示词前先按该 skill 的规范改写），宿主会校验：未加载对应 skill 的生成调用会被拒收。`,
    '现在先调用 `skill` 加载它，然后照原参数重试本工具即可；若是 skill 加载本身失败，同一次调用重试无需再加载（宿主会自动放行）。',
  ].join('\n')
}

/** `write_storyboard` 缺体裁壳 / 下游 executor 的拒收回执。 */
export function genreShellRejectText(genre: SkillGenre, directors: readonly string[], executor?: string): string {
  const shells = directors.map((director) => `\`skill(name="${director}")\``).join('、')
  const lines = [
    `⛔ 意图卡已声明体裁 \`genre=${genre}\`，写故事板之前必须先完成体裁壳定向：${shells}。`,
    '宿主会校验：命中六大体裁（product / brand / social / explainer / dataviz / drama）而对应 `*-format-director` 未加载时，`write_storyboard` 会被拒收。',
  ]
  if (executor !== undefined) {
    lines.push(
      `⛔ 该体裁在生成路线下的下游 executor 也必须先加载：\`skill(name="${executor}")\`（按体裁壳路由表选定并声明链路后再写故事板）。`,
    )
  }
  lines.push('现在先加载上面的 skill、按定向三问补全意图卡 / 故事板结论，再重试 `write_storyboard`；若加载失败一次，宿主会自动放行。')
  return lines.join('\n')
}

/**
 * 判一次工具调用是否被 skill 门禁拦下（在 `tools/pre-execute` 调用；只读状态、不计数）。
 */
export function judgeSkillGate(name: string, args: unknown, options: SkillGateOptions): SkillGateVerdict {
  if (!options.creationSession) return ALLOW
  const state = stateOf(options.sessionKey, false)

  if (name === 'write_storyboard') {
    const genre = state?.genre ?? options.fallbackGenre
    if (genre !== undefined && genre !== 'style' && genre !== 'none') {
      const directors = requiredDirectorsFor(genre)
      if (directors.some((director) => !satisfied(state, director))) {
        return { block: true, reason: genreShellRejectText(genre, directors) }
      }
      const executor = requiredExecutorFor(genre, state?.route)
      if (executor !== undefined && !satisfied(state, executor)) {
        return { block: true, reason: genreShellRejectText(genre, directors, executor) }
      }
    }
    return ALLOW
  }

  const requirement = requiredSlotSkill(name, args)
  if (requirement === undefined) return ALLOW
  if (satisfied(state, requirement.skill)) return ALLOW
  return { block: true, reason: slotSkillRejectText(name, requirement) }
}

/**
 * 意图卡回执里的「下一步必须加载」清单（`confirm_intent_card` 返回文本用）。
 *
 * 按意图卡声明的体裁 + 路线点名当前必须加载的 skill，模型不用自己去 catalog 里猜。
 */
export function mustLoadLines(genre: SkillGenre | undefined, route?: string): string[] {
  const lines: string[] = []
  if (genre !== undefined && genre !== 'style' && genre !== 'none') {
    const directors = requiredDirectorsFor(genre)
    lines.push(
      `## 下一步必须加载的 skill（宿主校验，非建议）`,
      `- 体裁壳：${directors.map((director) => `\`skill(name="${director}")\``).join(' + ')}（意图卡 genre=${genre}）—— \`write_storyboard\` 之前必须加载，未加载会被拒收；完成定向三问后再写故事板。`,
    )
    const executor = requiredExecutorFor(genre, route as RenderRoute | undefined)
    if (executor !== undefined) {
      lines.push(`- 体裁下游 executor：\`skill(name="${executor}")\`（${genre} 壳生成链；当前 route=${String(route)}）—— \`write_storyboard\` 之前必须加载，未加载会被拒收。`)
    } else if (genre !== 'dataviz' && genre !== 'explainer') {
      lines.push('- 按体裁壳定向结果选定下游 executor/风格链后，先加载对应 executor skill 再写故事板；不要直接跳过体裁壳路由。')
    }
  } else {
    lines.push(
      '## 下一步必须加载的 skill（宿主校验，非建议）',
      '- 体裁：本次未声明六大体裁（style / none / 缺省）—— 无需体裁壳；若实际命中产品 / 品牌 / 社媒 / 科普 / 数据可视化 / 短剧，请重调意图卡补 `genre`。',
    )
  }
  lines.push('- 能力槽位（写提示词前必须加载；未加载时对应生成工具会被宿主拒收）：')
  for (const slot of ['image-t2i', 'image-edit', 'video-prompt', 'audio-voice', 'audio-music'] as const) {
    const hint = SLOT_TOOL_HINTS[slot] ?? ''
    lines.push(`  · ${hint} → \`skill(name="${SLOT_SKILLS[slot]}")\``)
  }
  lines.push('- 加载顺序：先体裁壳（完成定向）→ 再按本阶段要调用的生成工具加载对应槽位 skill；加载失败一次宿主即降级放行，不要反复重试同一个失败名。')
  if (route === 'mixed' || route === 'canvas') {
    lines.push('- 生成槽位提前量：无参考图生图先加载 `krea2-turbo-writing`（不要只加载 `krea2-edit-writing`）；带参考图改图才用 `krea2-edit-writing`；视频生成/合成前加载 `h3-prompt-writing`。')
  }
  if (route === 'mixed') {
    lines.push('- 路线提示：mixed（逐镜混排）请在故事板里逐镜记录制作方式（web-native HTML / canvas 生成），成片统一画幅/fps 后由拼装层收口。')
  }
  lines.push('- 故事板落地后、进入制作前：先读 `references/step-cards.md` 对应步骤（阶段导航入口），按步骤门/回执逐镜推进。')
  return lines
}

/** 只读快照（测试与诊断用）。 */
export function skillGateSnapshot(sessionKey?: string): {
  loaded: string[]
  failed: string[]
  genre: SkillGenre | undefined
  intentSeen: boolean
} {
  const state = stateOf(sessionKey, false)
  if (state === undefined) return { loaded: [], failed: [], genre: undefined, intentSeen: false }
  return { loaded: [...state.loaded], failed: [...state.failed], genre: state.genre, intentSeen: state.intentSeen }
}

/** 测试用：清空全部会话的 skill 门禁状态。 */
export function resetSkillGateForTests(): void {
  states.clear()
}
