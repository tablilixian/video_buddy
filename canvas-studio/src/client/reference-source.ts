/**
 * CV-114：画布素材接入聊天输入框的引用管线。
 *
 * 两件事，都只碰**公开服务名**（运行时 `ctx.get` 惰性取，不写进 `inject`——
 * 声明 `conversation` 会让依赖图成环，见 client/index.ts 顶部注释）：
 *
 * 1. `registerCanvasAssetSource`：向上游 `@` 触发管线注册「画布素材」候选源，
 *    于是在输入框打 `@` 能搜到画布素材并选中插入 chip；
 * 2. `insertAssetChip`：右键 / 参考托盘 / 详情面板的「引用到对话」直接插入
 *    **同一种 chip**（走 `conversation.input.shell(id).insertReference`），
 *    与打 `@` 选中产生的东西完全一致。
 *
 * 上游类型面刻意不引入依赖，只本地收窄成最小结构（runtime facade）：
 * 拿不到服务或签名漂移时静默失败，调用方降级回纯文本注入，行为不退化。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { AssetHandle } from '../reference-handle.js'
import { ASSET_KIND_KEYS, filterAssetHandles, filterLibraryAssets, truncateLabel } from '../reference-handle.js'
import { formatRefToken } from '../reference-token.js'
import type { SkillRefEntry } from '../skill-chip.js'
import { filterSkillEntries, formatSkillToken, skillChipLabel } from '../skill-chip.js'
import type { LibraryAsset } from '../contracts/asset-library.js'
import { LIB_CATEGORY_KEYS } from '../contracts/asset-library.js'
import { skillDisplaySummary, skillDisplayTitle } from '../skill-catalog.js'
import { getStudioLocaleSnapshot, studioUiT } from './studio-locale.js'

/**
 * 触发源名字（occurrence 的 source，也是提交时序列化器的路由键）。
 * 改名会让已插入但未发送的 chip 失去 owner → 渲染成 invalid，勿动。
 */
export const CANVAS_ASSET_SOURCE = 'canvas-asset'

/** CV-124：技能触发源名字（occurrence 的 source，提交时序列化器的路由键）。 */
export const CANVAS_SKILL_SOURCE = 'canvas-skill'

/** REQ-001：全局资产库触发源名字（同上：路由键，勿动）。 */
export const LIB_ASSET_SOURCE = 'lib-asset'

/** 候选分组标题（与上游「文件 / 会话」区分；按当前语言）。 */
const assetSectionLabel = (): string => studioUiT()('refSectionCanvasAssets')

/** 技能候选分组标题（按当前语言）。 */
const skillSectionLabel = (): string => studioUiT()('refSectionSkills')

/** REQ-001：资产库候选分组标题（`showGroupTitle:false` 时由候选项自带；按当前语言）。 */
const libSectionLabel = (): string => studioUiT()('refSectionLibrary')

/** 输入框 DOM 查询（与 StudioFrame 现有注入路径同一选择器）。 */
const COMPOSER_INPUT_SELECTOR =
  '.csConversation textarea, .csConversation [contenteditable="true"], .csConversation input[type="text"]'

// --- 上游服务面的本地最小收窄（不 import 上游包，避免打包第二份实例） ---

interface MenuCandidate {
  readonly name: string
  readonly description?: string
  readonly hint?: string
  readonly section?: string
  readonly value?: string
}

interface CandidateRequestLike {
  readonly query: string
  readonly signal: AbortSignal
}

interface InputTriggerSourceLike {
  /** 上游 TriggerChar = '/' | '@'（types.ts:24）。 */
  readonly trigger: '@' | '/'
  readonly name: string
  readonly order?: number
  readonly showGroupTitle?: boolean
  candidates(session: { readonly sessionId: string }, req: CandidateRequestLike): Promise<readonly MenuCandidate[]>
  onPick(pick: { readonly candidate: MenuCandidate }): unknown
  readonly codec: {
    clipboardText(ref: string): string
    serialize(ref: string, signal: AbortSignal): Promise<string>
  }
}

interface InputTriggersServiceLike {
  registerSource(src: InputTriggerSourceLike): () => void
}

interface InputStateLike {
  readonly draft: string
  readonly draftRev: number
}

interface SessionInputShellLike {
  readonly state: { getSnapshot(): InputStateLike }
  /** 2026-12-21：检测坐标选区（草稿含 chip 时 draft.length ≠ 编辑器偏移，按 draft.length
   *  传 span 会 CAS 失败/越界 —— 技能卡 / 案例填词在已有提示词时插不进去）。 */
  readonly actions?: {
    captureInsertion(): { readonly start: number; readonly end: number; readonly draftRev: number }
    /** 2026-12-23：在指定 span 写纯文本（同 rev CAS；chip + 说明一起填时用）。 */
    insertText?(text: string, span: { readonly start: number; readonly end: number; readonly draftRev: number }): boolean
  }
  insertReference(reference: unknown, span: { readonly start: number; readonly end: number; readonly draftRev: number }): boolean
  /** 旧 facade 顶层入口（actions 缺失时兜底）。 */
  insertText?(text: string, span: { readonly start: number; readonly end: number; readonly draftRev: number }): boolean
}

interface ConversationInputLike {
  shell(id: string): SessionInputShellLike | undefined
}

/** 当前会话 id 的解析（由 apply 世界注入，避免本模块依赖 sessions 服务）。 */
export interface CanvasAssetSourceDeps {
  /** 当前项目可引用素材（每次调用读最新快照）。 */
  assets(): readonly AssetHandle[]
  /** 当前会话 id；无会话时返回 undefined。 */
  sessionId(): string | undefined
}

/**
 * 注册 `@` 画布素材源。
 * @returns disposer；上游服务不可用时返回 null（调用方照旧，不注册）。
 */
export function registerCanvasAssetSource(
  ctx: ClientContext,
  deps: CanvasAssetSourceDeps,
): (() => void) | null {
  const service = ctx.get('inputTriggers') as unknown as InputTriggersServiceLike | undefined
  if (service === undefined || typeof service.registerSource !== 'function') return null
  const source: InputTriggerSourceLike = {
    trigger: '@',
    name: CANVAS_ASSET_SOURCE,
    // 排在工作区文件源之前：画布素材才是本场景的主角。
    order: -1,
    // 不渲染 source 名当组标题（它是内部 id，原文显示很难看），改由候选项
    // 自带 section 行——菜单里呈现为「画布素材」小标题 + 候选。
    showGroupTitle: false,
    async candidates(_session, { query }) {
      return filterAssetHandles(deps.assets(), query).map((asset): MenuCandidate => {
        const description = asset.title === '' ? undefined : truncateLabel(asset.title, 24)
        return {
          name: asset.handle,
          hint: studioUiT()(ASSET_KIND_KEYS[asset.kind]),
          section: assetSectionLabel(),
          value: asset.nodeId,
          // exactOptionalPropertyTypes：无标题时整体不挂该字段，不写 undefined。
          ...(description === undefined ? {} : { description }),
        }
      })
    },
    onPick({ candidate }) {
      const nodeId = candidate.value
      if (nodeId === undefined) return undefined
      const asset = deps.assets().find((item) => item.nodeId === nodeId)
      return {
        insert: {
          source: CANVAS_ASSET_SOURCE,
          ref: nodeId,
          // chip 显示短句柄；模型收到的是 codec 序列化的 `@ref[nodeId]`。
          label: asset?.handle ?? candidate.name,
          appearance: 'file',
          clipboardText: formatRefToken(nodeId),
        },
      }
    },
    codec: {
      clipboardText: (ref) => formatRefToken(ref),
      serialize: (ref) => Promise.resolve(formatRefToken(ref)),
    },
  }
  try {
    return service.registerSource(source)
  } catch {
    // 同名重复注册（HMR / 重复 apply）不致命：放弃注册，画布引用仍走纯文本降级。
    return null
  }
}

/** 注册诊断日志前缀（桌面 devtools 控制台可查）。 */
const LOG = '[canvas-studio] @ 画布素材源'
const SKILL_LOG = '[canvas-studio] / 技能源'

/**
 * 「等服务就绪再注册」的共用骨架（CV-114/123）。
 *
 * 为什么不能直接在 apply 里 `ctx.get('inputTriggers')`：服务读取要求提供方的
 * fiber 已 ACTIVE，而 canvas-studio 的 client apply 常常跑在 ui-input-trigger
 * 之前（roster 顺序 + 我们没声明该依赖）→ 那一刻 get 恒为 undefined，注册被
 * 静默跳过，菜单里自然没有对应分组。上游 ui-reference 就是靠静态声明
 * `inject: ['inputTriggers']` 规避的，这里用等价的运行时写法 `ctx.inject`，
 * 服务一到就注册；再加短轮询兜底，任何一环失灵都能在控制台看到原因。
 */
function registerSourceWhenReady(
  ctx: ClientContext,
  log: string,
  label: string,
  tryRegister: (scope: ClientContext) => (() => void) | null,
): void {
  let disposed = false
  let off: (() => void) | null = null
  let attempts = 0
  const attempt = (scope: ClientContext): boolean => {
    attempts += 1
    const next = tryRegister(scope)
    if (next === null) {
      console.info(`${log}: inputTriggers 不可用（第 ${attempts} 次尝试）`)
      return false
    }
    off = next
    console.info(`${log}: 注册成功（第 ${attempts} 次尝试）`)
    return true
  }
  ctx.inject(['inputTriggers'], (scope: ClientContext) => {
    if (disposed || off !== null) return
    attempt(scope)
  })
  // 兜底：`ctx.inject` 理论上足够，但桌面冷启动 roster 长、服务重挂载都可能让它
  // 落在空档里，这里短轮询几次；全部失败就在控制台留痕，不再静默跳过。
  let tries = 0
  const timer = setInterval(() => {
    if (disposed || off !== null) {
      clearInterval(timer)
      return
    }
    tries += 1
    if (attempt(ctx) || tries >= 8) {
      clearInterval(timer)
      if (off === null) console.info(`${log}: 注册失败 —— 菜单不会出现「${label}」分组`)
    }
  }, 800)
  ctx.effect(() => () => {
    disposed = true
    clearInterval(timer)
    off?.()
  }, 'canvas-studio: 输入框触发源')
}

/** 等服务就绪后注册 `@` 画布素材源（调用方唯一入口）。 */
export function registerCanvasAssetSourceWhenReady(
  ctx: ClientContext,
  deps: CanvasAssetSourceDeps,
): void {
  registerSourceWhenReady(ctx, LOG, assetSectionLabel(), (scope) => registerCanvasAssetSource(scope, deps))
}

/** REQ-001：`@` 资产库源的依赖（由 apply 世界注入）。 */
export interface LibAssetSourceDeps {
  /** 全局资产库清单（每次调用读 store 最新快照）。 */
  library(): readonly LibraryAsset[]
  /** 当前会话 id；无会话时返回 undefined。 */
  sessionId(): string | undefined
}

/** 注册日志前缀（REQ-001 资产库源）。 */
const LIB_LOG = '[canvas-studio] @ 资产库源'

/**
 * REQ-001：注册 `@` 全局资产库源（验收②a）。
 *
 * 硬约束（方案 §3.5 / §8.3）：
 * - `order: -2` 排在画布素材（-1）之前 → 菜单呈现 资产库 / 画布素材 / 工作区文件；
 * - `showGroupTitle:false` + 候选项自带 `section:'资产库'`——否则上游把内部 id
 *   `lib-asset` 当组标题显示（`MenuView.tsx:84-95`）；
 * - 序列化 `serialize(ref)` → `formatRefToken('lib:<id>')` = `@ref[lib:<id>]`
 *   （codec 固定形态，序列化零改动）；chip 显示 `asset.name`，显示与模型文本解耦。
 *
 * @returns disposer；上游服务不可用时返回 null。
 */
export function registerLibAssetSource(
  ctx: ClientContext,
  deps: LibAssetSourceDeps,
): (() => void) | null {
  const service = ctx.get('inputTriggers') as unknown as InputTriggersServiceLike | undefined
  if (service === undefined || typeof service.registerSource !== 'function') return null
  const source: InputTriggerSourceLike = {
    trigger: '@',
    name: LIB_ASSET_SOURCE,
    order: -2,
    showGroupTitle: false,
    async candidates(_session, { query }) {
      return filterLibraryAssets(deps.library(), query).map((asset): MenuCandidate => {
        const aliases = asset.aliases.length > 0 ? `（${asset.aliases.join('、')}）` : ''
        const raw = `${aliases}${asset.description === '' ? '' : ` · ${asset.description}`}`
        const description = raw.trim().length > 0 ? truncateLabel(raw.trim(), 30) : undefined
        return {
          // 候选显示名 = 资产名；value 才是身份（`lib:<id>`），显示与身份解耦。
          name: asset.name,
          hint: studioUiT()(LIB_CATEGORY_KEYS[asset.category]),
          section: libSectionLabel(),
          value: `lib:${asset.id}`,
          ...(description === undefined ? {} : { description }),
        }
      })
    },
    onPick({ candidate }) {
      const ref = candidate.value
      if (ref === undefined) return undefined
      const asset = deps.library().find((item) => `lib:${item.id}` === ref)
      return {
        insert: {
          source: LIB_ASSET_SOURCE,
          ref,
          label: asset?.name ?? candidate.name,
          appearance: 'file',
          clipboardText: formatRefToken(ref),
        },
      }
    },
    codec: {
      clipboardText: (ref) => formatRefToken(ref),
      serialize: (ref) => Promise.resolve(formatRefToken(ref)),
    },
  }
  try {
    return service.registerSource(source)
  } catch {
    // 同名重复注册（HMR / 重复 apply）不致命：放弃注册，资产库候选退化为不可选。
    return null
  }
}

/** 等服务就绪后注册 `@` 资产库源（调用方唯一入口）。 */
export function registerLibAssetSourceWhenReady(
  ctx: ClientContext,
  deps: LibAssetSourceDeps,
): void {
  registerSourceWhenReady(ctx, LIB_LOG, libSectionLabel(), (scope) => registerLibAssetSource(scope, deps))
}

/** `/` 技能源的依赖（由 apply 世界注入）。 */
export interface CanvasSkillSourceDeps {
  /** 可用技能目录（每次调用读最新快照）。 */
  skills(): readonly SkillRefEntry[]
  /** 当前会话 id；无会话时返回 undefined。 */
  sessionId(): string | undefined
}

/** 技能目录里找注册名对应的条目（序列化时补人读标题用）。 */
function skillTitleOf(skills: readonly SkillRefEntry[], ref: string): string {
  return skills.find((skill) => skill.name === ref)?.title ?? ref
}

/** 展示用技能条目：标题/摘要按当前语言（内置目录有英文表；用户技能回退自身文案）。 */
function localizedSkillRef(skill: SkillRefEntry): SkillRefEntry {
  const lang = getStudioLocaleSnapshot().active
  return {
    ...skill,
    title: skillDisplayTitle(skill, lang),
    ...(skill.summary === undefined
      ? {}
      : { summary: skillDisplaySummary({ name: skill.name, summary: skill.summary }, lang) }),
  }
}

/**
 * CV-124：注册 `/` 技能源——输入框行首打 `/` 弹出技能候选，选中插入 chip
 * （显示 `⚡短标题`，提交时序列化成 `使用技能「标题」（name）：`，与「使用」
 * 按钮历史注入的纯文本逐字一致，agent 侧零改动）。
 * @returns disposer；上游服务不可用时返回 null（调用方照旧，不注册）。
 */
export function registerCanvasSkillSource(
  ctx: ClientContext,
  deps: CanvasSkillSourceDeps,
): (() => void) | null {
  const service = ctx.get('inputTriggers') as unknown as InputTriggersServiceLike | undefined
  if (service === undefined || typeof service.registerSource !== 'function') return null
  const source = {
    trigger: '/' as const,
    name: CANVAS_SKILL_SOURCE,
    showGroupTitle: false,
    async candidates(_session: unknown, { query }: CandidateRequestLike) {
      const all = deps.skills()
      const localized = all.map(localizedSkillRef)
      const matched = new Set([
        ...filterSkillEntries(all, query).map((skill) => skill.name),
        ...filterSkillEntries(localized, query).map((skill) => skill.name),
      ])
      return all.filter((skill) => matched.has(skill.name)).slice(0, 30).map((skill) => {
        const display = localizedSkillRef(skill)
        return {
          name: display.title,
          hint: studioUiT()('refCandidateHintSkill'),
          section: skillSectionLabel(),
          value: skill.name,
          ...(display.summary === undefined ? {} : { description: truncateLabel(display.summary, 30) }),
        }
      })
    },
    onPick({ candidate }: { readonly candidate: MenuCandidate }) {
      const name = candidate.value
      if (name === undefined) return undefined
      const title = skillTitleOf(deps.skills(), name)
      const displayTitle = skillDisplayTitle({ name, title }, getStudioLocaleSnapshot().active)
      return {
        insert: {
          source: CANVAS_SKILL_SOURCE,
          ref: name,
          // ⚡ 占上游 chip 渲染的图标位（appearance 省略 → label[0] 当字形）。
          label: skillChipLabel(displayTitle),
          clipboardText: formatSkillToken(name, title),
        },
      }
    },
    codec: {
      clipboardText: (ref: string) => formatSkillToken(ref, skillTitleOf(deps.skills(), ref)),
      serialize: (ref: string) => Promise.resolve(formatSkillToken(ref, skillTitleOf(deps.skills(), ref))),
    },
  }
  try {
    return service.registerSource(source)
  } catch {
    // 同名重复注册（HMR / 重复 apply）不致命：放弃注册，技能仍走纯文本降级。
    return null
  }
}

/** 等服务就绪后注册 `/` 技能源（调用方唯一入口）。 */
export function registerCanvasSkillSourceWhenReady(
  ctx: ClientContext,
  deps: CanvasSkillSourceDeps,
): void {
  registerSourceWhenReady(ctx, SKILL_LOG, skillSectionLabel(), (scope) => registerCanvasSkillSource(scope, deps))
}

/** 读取作曲框光标（草稿坐标）；拿不到时返回 null，由调用方追加到末尾。 */
function composerCaret(): number | null {
  const input = document.querySelector(COMPOSER_INPUT_SELECTOR)
  if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
    return input.selectionStart
  }
  return null
}

/**
 * 往当前会话输入框插一个 occurrence chip 的共用通道（CV-114/123）。
 *
 * 走 `conversation.input.shell(id).insertReference`：与用户在输入框打 `@`/`/`
 * 选中候选走的是同一条通路，产物（occurrence chip）完全一致。
 * 上游服务缺失 / 会话未绑定 / draftRev CAS 失败 → 返回 false，调用方降级。
 */
function insertOccurrence(ctx: ClientContext, sessionId: string | undefined, reference: unknown): boolean {
  if (sessionId === undefined) return false
  try {
    const conversation = ctx.get('conversation') as unknown as { input?: ConversationInputLike } | undefined
    const shell = conversation?.input?.shell?.(sessionId)
    if (shell === undefined) return false
    const state = shell.state.getSnapshot()
    const actions = shell.actions
    if (actions !== undefined && typeof actions.captureInsertion === 'function') {
      const captured = actions.captureInsertion()
      return shell.insertReference(reference, {
        start: captured.end,
        end: captured.end,
        draftRev: captured.draftRev,
      }) === true
    }
    const caret = composerCaret()
    const at = caret === null ? state.draft.length : Math.min(Math.max(caret, 0), state.draft.length)
    return shell.insertReference(reference, { start: at, end: at, draftRev: state.draftRev }) === true
  } catch {
    return false
  }
}

/**
 * 把一个画布素材作为**真 chip** 插入当前会话的输入框。
 */
export function insertAssetChip(
  ctx: ClientContext,
  sessionId: string | undefined,
  asset: AssetHandle,
): boolean {
  return insertOccurrence(ctx, sessionId, assetChipReference(asset))
}

/** 画布素材 chip 的引用描述（与 `@` 选中候选同一产物）。 */
function assetChipReference(asset: AssetHandle): Record<string, unknown> {
  return {
    source: CANVAS_ASSET_SOURCE,
    ref: asset.nodeId,
    label: asset.handle,
    appearance: 'file',
    clipboardText: formatRefToken(asset.nodeId),
  }
}

/**
 * 2026-12-23：把画布素材 chip + 一段说明一起填进当前会话输入框（图片「交给
 * agent 处理」卡）。不自动提交 —— 与「引用到对话 / 填充提示词」同一纪律：
 * 不替用户按回车。
 *
 * 两步都走同一 rev CAS：先插 chip（带分隔空格），再用 chip 之后的实时插入点
 * `insertText` 写说明；任一步不可用 / 失败返回 false，由调用方提示重试。
 */
export function insertAssetChipWithText(
  ctx: ClientContext,
  sessionId: string | undefined,
  asset: AssetHandle,
  text: string,
): boolean {
  if (sessionId === undefined) return false
  try {
    const conversation = ctx.get('conversation') as unknown as { input?: ConversationInputLike } | undefined
    const shell = conversation?.input?.shell?.(sessionId)
    if (shell === undefined) return false
    const state = shell.state.getSnapshot()
    const actions = shell.actions
    const spanAtInsertion = (): { start: number; end: number; draftRev: number } => {
      if (actions !== undefined && typeof actions.captureInsertion === 'function') {
        const captured = actions.captureInsertion()
        return { start: captured.end, end: captured.end, draftRev: captured.draftRev }
      }
      const caret = composerCaret()
      const at = caret === null ? state.draft.length : Math.min(Math.max(caret, 0), state.draft.length)
      return { start: at, end: at, draftRev: state.draftRev }
    }
    const body = text.trim()
    const insertText = actions !== undefined && typeof actions.insertText === 'function'
      ? actions.insertText.bind(actions)
      : typeof shell.insertText === 'function'
        ? shell.insertText.bind(shell)
        : undefined
    if (body !== '' && insertText === undefined) return false
    if (shell.insertReference(assetChipReference(asset), spanAtInsertion()) !== true) return false
    if (body === '' || insertText === undefined) return true
    return insertText(body, spanAtInsertion()) === true
  } catch {
    return false
  }
}

/**
 * REQ-001：把一个库资产作为**真 chip** 插入输入框（资产库详情抽屉的「引用到
 * 对话」入口；与 `@` 菜单选中产物完全一致）。显示名 = 资产名，序列化 =
 * `@ref[lib:<id>]`。
 */
export function insertLibChip(
  ctx: ClientContext,
  sessionId: string | undefined,
  asset: LibraryAsset,
): boolean {
  const ref = `lib:${asset.id}`
  return insertOccurrence(ctx, sessionId, {
    source: LIB_ASSET_SOURCE,
    ref,
    label: asset.name === '' ? ref : asset.name,
    appearance: 'file',
    clipboardText: formatRefToken(ref),
  })
}

/**
 * CV-124：把一个技能作为**真 chip** 插入当前会话的输入框（「使用」按钮入口）。
 * 显示 `⚡短标题`，提交时序列化成 `使用技能「标题」（name）：`。
 */
export function insertSkillChip(
  ctx: ClientContext,
  sessionId: string | undefined,
  skill: SkillRefEntry,
): boolean {
  const displayTitle = skillDisplayTitle(skill, getStudioLocaleSnapshot().active)
  return insertOccurrence(ctx, sessionId, {
    source: CANVAS_SKILL_SOURCE,
    ref: skill.name,
    label: skillChipLabel(displayTitle),
    clipboardText: formatSkillToken(skill.name, skill.title),
  })
}
