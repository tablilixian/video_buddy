/**
 * REQ-043（CV-521）：母语意图 → 英文六段提示词的**重写环节**（唯一实现点）。
 *
 * ## 它解决什么
 *
 * A1~A3（CV-518/519/520）之后，节点上同时存在两份东西：用户读写的**母语 brief**
 * 与真正发给后端的**英文六段**。用户改母语 / 换选项只让 `briefRev` 变，英文一个字
 * 都不动（拍板③：改母语不写 `params.prompt`）。于是必须有一步把「新的母语 + 选项」
 * 翻回英文 —— 就是本模块。
 *
 * ## 三条纪律
 *
 * 1. **重写 = 改写，不是重新创作**。输入带上节点现有的英文提示词，要求模型**保留**
 *    已有引用标签（`<Subject N>` / `<Picture N>` / `<Video N>` / `<Audio N>`）与其
 *    编号含义 —— 那些标签和后端的 `filenames` / `videoRefs` / `audioRefs` 顺序一一
 *    对应，重排或丢弃等于让参考素材错位。
 * 2. **模型选择走「用户在用的那个」**，不是目录第一行。`agentDefaultModel.currentSelection()`
 *    是桌面模型选择器写进 profile 的唯一真源（videobuddy 运行时实测 =
 *    `canvas-studio-gateway` / `deepseek-flash`，而目录第一行是 `agnes-flash`）。
 *    取不到才退网关目录首个可用模型，再退已注册路由首个模型；全都没有就报错，
 *    **不静默降级成「不重写直接发旧英文」**。
 * 3. **解析失败就是失败**。模型没按六段返回 ⇒ 抛错，节点保持过期态，不发请求、
 *    不扣生成积分。绝不把一段散文当六段塞进 `promptSpec`。
 *
 * ## 为什么不写盘
 *
 * 本模块只产文本（`prompt` + `spec`），不碰画布。写回由客户端一条通路完成
 * （`updateNode` → 撤销栈 → 落盘），与 `retryStudioNode` 的既有纪律一致：
 * Host 主动写节点会和客户端的画布快照互相覆盖。
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { throwError } from './error-system.js'
import { GATEWAY_ROUTE_NAME, readGatewayCatalog } from './gateway.js'
import { briefRevOf, type NativeBrief, type BriefLook } from './native-brief.js'
import { rigConfigText, rigParts } from './camera-rig.js'
import { CAMERA_MOVES, FILM_PACES } from './camera-moves.js'
import { VISUAL_STYLES } from './visual-styles.js'
import {
  composeVideoPrompt,
  guardSentences,
  hasPromptSpecSegments,
  parseVideoPromptSpec,
  promptRevOf,
  SIX_SEGMENT_NAMES,
  upgradeGuardSpec,
  type VideoPromptSpec,
} from './prompt-spec.js'

/** 重写用到的参考素材计数（决定 `<Picture N>` / `<Video N>` / `<Audio N>` 的编号范围）。 */
export interface BriefRewriteRefs {
  readonly images: number
  readonly videos: number
  readonly audios: number
}

/** 重写请求（Host 侧算好，纯数据）。 */
export interface BriefRewriteInput {
  /** 节点上的母语意图快照。 */
  readonly brief: NativeBrief
  /** 节点现有的英文提示词（可能是六段、可能是老形态、可能为空串）。 */
  readonly currentPrompt: string
  /** 参考素材计数。 */
  readonly refs: BriefRewriteRefs
  /** 项目画幅（护栏句用；缺省 16:9，与 `guardSentences` 一致）。 */
  readonly aspectRatio?: string | undefined
  /** 取消信号（请求断开时中断模型调用）。 */
  readonly signal?: AbortSignal | undefined
}

/** 重写文本（`briefRewriteMessages` 的输出，纯函数，可测）。 */
export interface BriefRewriteMessages {
  readonly system: string
  readonly user: string
}

/** 重写产物（路由响应体）。 */
export interface BriefRewriteResult {
  /** 组装后的六段正文（= 真正要发出去的文本）。 */
  readonly prompt: string
  /** 六段结构（写回 `params.promptSpec`；UI 分段视图与发送组装共用）。 */
  readonly spec: VideoPromptSpec
  /** `prompt` 的指纹（写回 `params.promptRev`）。 */
  readonly promptRev: string
  /** 被重写的那份 brief 的指纹（写回 `brief.syncedRev`）。 */
  readonly briefRev: string
  /** 实际使用的路由（凭证/排障可见）。 */
  readonly provider: string
  readonly model: string
}

/* ============================ 选项 → 指令文本 ============================ */

const STYLE_BY_ID = new Map(VISUAL_STYLES.map(style => [style.id, style]))
const MOVE_BY_ID = new Map(CAMERA_MOVES.map(move => [move.id, move]))
const PACE_BY_EN = new Map(FILM_PACES.map(pace => [pace.en, pace]))

/**
 * 把四组选项摊成给模型看的**指令行**。
 *
 * 刻意带上 id / 英文名 / 中文描述三样：模型写英文时需要英文名（`Slow Zoom In`），
 * 需要中文描述里的具体语义（「低饱和青橙色调」「浅景深」），而 id 只是给人对账用。
 * 缺省一律写「跟随正文」—— 宁可少一条约束，也不让模型拿空选项瞎编。
 */
export function lookInstructionLines(look: BriefLook): string[] {
  const lines: string[] = []
  const style = look.styleId === undefined ? undefined : STYLE_BY_ID.get(look.styleId)
  if (style !== undefined) {
    lines.push(`风格（画面质感）：${style.name} —— ${style.prefix}`)
  } else if (look.styleId !== undefined) {
    lines.push(`风格（画面质感）：${look.styleId}`)
  } else {
    lines.push('风格（画面质感）：跟随正文（不要额外发明风格）')
  }
  // 摄像机四轴：**带轴名**。可以只填关心的轴，所以位置不再能表达语义 ——
  // 「ARRI Alexa 35 / 24mm」到底是机身+焦距还是机身+镜头，只有轴名能说清。
  // 轴名与顺序的唯一来源是 `camera-rig.ts`（与 UI 面板同源，杜绝「相机 / 机型 / 机身」三套措辞）。
  lines.push(rigParts(look.rig).length === 0
    ? '摄像机：跟随正文（不要额外发明器材）'
    : `摄像机：${rigConfigText(look.rig ?? {}, 'rewrite')}`)
  const moves = (look.moves ?? []).map(id => MOVE_BY_ID.get(id)?.en ?? id)
  lines.push(moves.length === 0
    ? '运镜：跟随正文（不要额外发明运镜）'
    : `运镜（按选择顺序，逐一落到镜头的机位动作）：${moves.join(', ')}`)
  const pace = look.pace === undefined ? undefined : PACE_BY_EN.get(look.pace)
  lines.push(pace === undefined
    ? '节奏：跟随正文'
    : `节奏：${pace.name}（${pace.en}）—— ${pace.tip}`)
  return lines
}

/** 参考素材计数 → 编号说明（告诉模型可用哪些标签、各自几个）。 */
function referenceLines(refs: BriefRewriteRefs): string[] {
  const lines: string[] = []
  lines.push(refs.images > 0
    ? `参考图 ${String(refs.images)} 张 → 允许使用 <Picture 1>…<Picture ${String(refs.images)}>`
    : '参考图 0 张 → 不要出现 <Picture N>')
  lines.push(refs.videos > 0
    ? `参考视频 ${String(refs.videos)} 段 → 允许使用 <Video 1>…<Video ${String(refs.videos)}>`
    : '参考视频 0 段 → 不要出现 <Video N>')
  lines.push(refs.audios > 0
    ? `参考音频 ${String(refs.audios)} 段 → 允许使用 <Audio 1>…<Audio ${String(refs.audios)}>`
    : '参考音频 0 段 → 不要出现 <Audio N>')
  return lines
}

/* ============================== 指令组装 ============================== */

/**
 * 六段格式契约（给模型的 system）。
 *
 * 与 `skills/h3-prompt-writing/references/format-ref2va.md` 同源，只保留「重写」真正
 * 需要的那几条：段名 / 顺序 / 英文 / 护栏句 / 引用标签守恒。详细创作纪律（
 * `chinese-input.md` 的语义映射表、`creative-mechanisms.md`）不进 system —— 那是
 * agent 写分镜时用的，塞进来只会把一次 5s 的重写变成 60s 的长文生成。
 */
const REWRITE_SYSTEM = [
  '你是 AI 视频生成模型（H3 / Ref2VA）的提示词工程师。你唯一的任务是：把导演用母语写下的镜头意图，连同结构化选项，改写成一个英文六段式提示词。',
  '',
  '输出格式（严格遵守，其余什么都不要输出：不要解释、不要标题、不要 Markdown 代码块）：',
  '六段，段名单独成行、全小写、以冒号结尾，正文从下一行开始，段与段之间恰好一个空行，顺序不可变：',
  'subject_definitions:',
  'summary:',
  'retention_analysis:',
  'detailed_description:',
  'overall_soundscape:',
  'non_diegetic_music:',
  '',
  '规则：',
  '1. 全部用英文写。只有 <d></d> 内的台词/歌词、以及画面里真实可见的文字保留原语言。',
  '2. 输入里已出现的引用标签（<Subject N> / <Picture N> / <Video N> / <Audio N>）必须原样保留其编号与含义，不得新增、删除、重排；没有对应素材的标签一律不许出现。',
  '3. 母语描述里的每一条可见信息（人、物、场景、光线、材质、动作、情绪、时间地点前提）都必须落到 detailed_description；不许提炼成剧情梗概。',
  '4. 风格 / 摄像机 / 运镜 / 节奏是**指令**，不是要照抄的文本：风格写成 [Shot 1] 之前的一句英文风格句；摄像机（机身/镜头/焦段/光圈）写进镜头语汇；运镜逐条写进对应镜头的机位动作；节奏决定切镜密度与镜头长度。风格描述是中文时按语义译写，不保留中文。',
  '5. 不要写画幅比例（画幅由下面的护栏句统一给出），不要写负向清单（除输入明确要求的排除项）。',
  '6. detailed_description 的第一句必须是给定的护栏句，一个字都不许改；随后是风格句，再是 [Shot N] 节拍。',
  '7. 如果输入给了「用户本次的修改要求」，以它为准；与母语描述冲突时听它的。',
  // 2026-12-14 验收问题 ①：母语「运镜」写「轻微推进」+ 选项选「左摇/焦点转移」时，
  // 模型会收到两条互斥的运镜要求，而此前没有任何优先级 —— 同一份输入两次重写出
  // 不同的机位动作。规则 8 把这件事钉死：选项是用户在面板上点出来的，算"明确指定"。
  '8. 结构化选项（风格 / 摄像机 / 运镜 / 节奏）与母语描述冲突时，以选项为准：母语只补充选项说不出来的细节（起幅、落幅、速度感受、与表演的配合）。',
].join('\n')

/**
 * 组装 system + user 消息（纯函数）。
 *
 * 为什么把「现有英文」也塞进去：重写是**改写**，模型需要看见既有的
 * `<Subject 1>` 定义、`[Shot 2]` 节拍编号、台词 `<d>`，否则每次重写都会得到一份
 * 编号全新的提示词 —— 后端看到的参考素材顺序与它以为的对不上。
 */
export function briefRewriteMessages(input: BriefRewriteInput): BriefRewriteMessages {
  const guard = guardSentences(input.aspectRatio)
  const { brief } = input
  const userLines: string[] = []
  // 选了运镜选项 ⇒ 机位动作由选项说了算，母语那段降级成「细节补充」。标签必须跟着说，
  // 否则模型把两段都当硬要求（用户看到的就是「我明明选了左摇，出来还是缓慢推进」）。
  const movesChosen = (brief.look.moves ?? []).length > 0
  userLines.push('# 本镜母语意图（这是用户的语言，不是要翻译的文本，是要表达的意图）')
  userLines.push(`画面：${brief.scene.trim() === '' ? '（未填写）' : brief.scene}`)
  const cameraText = brief.cameraText.trim() === '' ? '（未填写）' : brief.cameraText
  userLines.push(movesChosen
    ? `运镜描述（母语原文；机位动作以「结构化选项」的运镜为准，这里只取选项没说的细节）：${cameraText}`
    : `运镜描述：${cameraText}`)
  userLines.push(`声音：${brief.audio.trim() === '' ? '（未填写）' : brief.audio}`)
  if (brief.acceptance !== undefined && brief.acceptance.length > 0) {
    userLines.push('验收要素（必须能在成片里看到/听到）：')
    for (const line of brief.acceptance) userLines.push(`- ${line}`)
  }
  if (brief.forwards !== undefined && brief.forwards.trim() !== '') {
    userLines.push('')
    userLines.push('# 用户本次的修改要求（最高优先级）')
    userLines.push(brief.forwards)
  }
  userLines.push('')
  userLines.push('# 结构化选项（指令；不要照抄这些字，要把含义写进英文）')
  for (const line of lookInstructionLines(brief.look)) userLines.push(line)
  userLines.push('')
  userLines.push('# 参考素材（编号必须与这里一致）')
  for (const line of referenceLines(input.refs)) userLines.push(line)
  userLines.push('')
  userLines.push('# 系统护栏句（detailed_description 的第一句，逐字照抄）')
  userLines.push(guard)
  userLines.push('')
  userLines.push('# 现有英文提示词（在其基础上改写；为空则从头写）')
  const current = input.currentPrompt.trim()
  userLines.push(current === '' ? '（空）' : current)
  userLines.push('')
  userLines.push('# 输出')
  userLines.push('只输出六段式提示词正文。')
  return { system: REWRITE_SYSTEM, user: userLines.join('\n') }
}

/* ============================== 回复解析 ============================== */

/**
 * 去掉 Markdown 代码围栏（模型最常见的多余包装）。
 *
 * 按**行**剔除而不是只认「整段被一对围栏包住」：模型常写成「先一句寒暄，再贴围栏」，
 * 此时首行不是 ``` 但围栏行还在 —— 留着它们会把围栏当正文写进
 * `non_diegetic_music` 的段体里（后端收到一串反引号）。
 */
function stripFence(text: string): string {
  return text
    .split('\n')
    .filter(line => !/^\s*```/u.test(line))
    .join('\n')
    .trim()
}

/**
 * 把「段名可能带 Markdown 装饰 / 前面有寒暄 / 段名与正文同行」的回复规范成六段文本。
 *
 * 只在 `parseVideoPromptSpec` 直接失败时才走：先把 `## detailed_description`、
 * `**summary**:` 这类装饰还原成裸段名行，再重建成「段名行 + 段体 + 空行」的规范形态，
 * 交给同一个 `parseVideoPromptSpec` 判定 —— **不另写一套段解析**，否则两套实现迟早漂移。
 */
function canonicalizeSegments(text: string): string | null {
  const names = SIX_SEGMENT_NAMES.join('|')
  // 两种段名行：带冒号（可带内联正文）与 Markdown 标题式（无冒号，标题后不接正文）。
  // 后者必须要求「名字之后就没有内容了」—— 否则正文里一句 `the summary of the film`
  // 会把整段切成两半。
  const headWithColon = new RegExp(`^\\s*(?:#{1,6}\\s*|[-*+]\\s*|\\*\\*)?\\s*(${names})\\s*\\*{0,2}\\s*[:：]\\s*(.*)$`, 'u')
  const headBare = new RegExp(`^\\s*(?:#{1,6}\\s*|[-*+]\\s*|\\*\\*)?\\s*(${names})\\s*\\*{0,2}\\s*$`, 'u')
  const lines = text.split('\n')
  const blocks: { name: string; body: string[] }[] = []
  let current: { name: string; body: string[] } | null = null
  for (const line of lines) {
    const withColon = headWithColon.exec(line)
    const bare = withColon === null ? headBare.exec(line) : null
    const match = withColon ?? bare
    if (match !== null) {
      if (current !== null) blocks.push(current)
      current = { name: match[1] as string, body: [] }
      const inline = (match[2] ?? '').trim()
      if (inline !== '') current.body.push(inline)
      continue
    }
    if (current !== null) current.body.push(line)
  }
  if (current !== null) blocks.push(current)
  if (blocks.length === 0) return null
  const ordered = SIX_SEGMENT_NAMES
    .map(name => blocks.find(block => block.name === name))
    .filter((block): block is { name: string; body: string[] } => block !== undefined)
  const chunks: string[] = []
  for (const block of ordered) {
    const body = block.body.join('\n').replace(/^\n+|\n+$/gu, '')
    if (body.trim() === '') continue
    chunks.push(`${block.name}:\n${body}`)
  }
  return chunks.length === 0 ? null : chunks.join('\n\n')
}

/** 解析产物（`spec` 已过 guard 强制）。 */
export interface BriefRewriteReply {
  readonly prompt: string
  readonly spec: VideoPromptSpec
}

/**
 * 解析模型回复 → 六段 spec + 组装文本。
 *
 * 返回 `null` = 不合格（连 `detailed_description` 都没写出来 / 段数太少）：调用方据此
 * **放弃本次发送**，而不是退化成「把模型原文当提示词发出去」—— 那种兜底会把一次格式
 * 事故变成一次静默的劣化生成，还照扣积分。
 */
export function parseBriefRewriteReply(text: string, aspectRatio?: string): BriefRewriteReply | null {
  const cleaned = stripFence(text)
  if (cleaned === '') return null
  const parsed = parseVideoPromptSpec(cleaned) ?? (() => {
    const canonical = canonicalizeSegments(cleaned)
    return canonical === null ? null : parseVideoPromptSpec(canonical)
  })()
  if (parsed === null) return null
  // 骨架判定：summary 与 detailed_description 是「这条片子拍什么」的载体，缺一条
  // 就不是合格产物（其余段允许空，`composeVideoPrompt` 会跳过空段）。
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : ''
  const description = typeof parsed.description === 'string' ? parsed.description.trim() : ''
  if (summary === '' || description === '') return null
  const spec = upgradeGuardSpec(parsed, aspectRatio)
  if (!hasPromptSpecSegments(spec)) return null
  const prompt = composeVideoPrompt(spec)
  if (prompt.trim() === '') return null
  return { prompt, spec }
}

/* ============================== 模型路由 ============================== */

/**
 * `agentDefaultModel` 服务的最小结构（本仓不依赖 `@deepseek-ai/dsh-agent-default-model`，
 * 只用它的一个方法；类型写在本地，避免为了一个 getter 拖进整个包）。
 */
interface AgentDefaultModelLike {
  currentSelection(): { provider?: unknown; model?: unknown }
}

/** 选中的路由 + 它从哪来（排障用；不进 UI）。 */
export interface RewriteRoute {
  readonly provider: string
  readonly model: string
  readonly source: 'default-selection' | 'gateway-catalog' | 'first-routable'
}

/** 读字符串字段（非字符串 / 空串 → undefined）。 */
function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/**
 * 选重写用的模型。
 *
 * 顺序（拍板 A′，2026-12-12）：
 * 1. **用户当前在用的模型**（`agentDefaultModel.currentSelection()`）—— 桌面模型选择器
 *    每次切换都会 `saveSelection` 写回 profile，所以它就是「默认模型配置」的真源；
 * 2. 网关目录（`~/.videobuddy/canvas-studio/gateway-catalog.json`）里首个
 *    `available !== false` 的模型（**不是**首个文本模型，目录里 `available` 才是
 *    「这套餐能用」的判据）；
 * 3. 已注册路由里第一个能列模型的 provider 的首个模型。
 *
 * 第 2/3 档仍用 `ctx.llm.listModels` 选目录里的可用模型；**第 1 档不走这道校验**
 * （用户拍板 2026-12-14「重写直接用 agent 当前模型」）：listModels 是 advisory，
 * pi-ai 在凭证未随本次调用解析时返回空表，会把 agent 正在用的模型误判成不可用。
 * 第 1 档只校验 `listProviders()` 里 provider 真实注册（同步、稳定），model 发不
 * 出去由 `stream` 明确报错，不静默降级。
 */
export async function resolveRewriteRoute(ctx: Context, diag?: string[]): Promise<RewriteRoute | null> {
  const note = (line: string): void => {
    if (diag !== undefined) diag.push(line)
  }
  // cordis 里 `ctx.llm` 是**属性访问**，要求插件在 `inject` 里声明 llm，否则直接抛
  // 「cannot get property "llm" without inject」（canvas-studio 的 inject 不含 llm）。
  // 改用 `ctx.get('llm')`（显式反射取，不经过 inject 守卫）——与本插件读
  // credentials / settings / agentDefaultModel 的方式一致。
  const llm = ctx.get('llm') as Context['llm'] | undefined
  note(`⓪ ctx.get('llm') => ${llm === undefined ? 'undefined（llm 服务未就绪）' : 'ok'}`)
  let providers: string[] = []
  try {
    providers = llm === undefined ? [] : llm.listProviders().map(provider => provider.id)
  } catch (cause) {
    note(`listProviders 抛错: ${cause instanceof Error ? cause.message : String(cause)}`)
    providers = []
  }
  note(`① listProviders() => [${providers.join(', ')}] (共 ${providers.length})`)
  if (providers.length === 0) return null
  const listed = async (provider: string, model: string): Promise<boolean> => {
    try {
      if (llm === undefined) return false
      const models = await llm.listModels(provider)
      note(`   listModels(${provider}) => [${models.map(entry => entry.id).join(', ')}] (共 ${models.length})`)
      return models.some(entry => entry.id === model)
    } catch (cause) {
      note(`   listModels(${provider}) 抛错: ${cause instanceof Error ? cause.message : String(cause)}`)
      return false
    }
  }
  // ① 用户默认模型 = agent 当前在用的那个（用户拍板 2026-12-14：重写直接用它）
  //
  // 只校验 provider 真实注册（providers = listProviders 同步读已注册 adapter，
  // 稳定可靠），**不再用 listed() 校验 model**：
  // - `ctx.llm.listModels()` 是 advisory（llm/src/index.ts:256「core routing accepts
  //   unlisted model ids」）；pi-ai adapter 在凭证未随本次调用解析时返回空表
  //   （llm-pi-ai/adapter.ts:295-308），拿它当准入闸会把 agent 正在用的模型
  //   误判成「没有可用模型」—— 2026-12-14 真机 CS-USER-ERR 就是这个成因。
  // - model 是 agentDefaultModel 里用户/agent 已选定的那个，本身可发；若真的
  //   发不出去，`ctx.llm.stream` 会明确回 finish/error（rewriteVideoBrief 抛
  //   CS-USER-ERR），不会静默失败。
  const defaults = ctx.get('agentDefaultModel') as AgentDefaultModelLike | undefined
  note(`② agentDefaultModel 服务: ${defaults === undefined ? 'undefined（未注册/取不到）' : typeof defaults.currentSelection === 'function' ? 'currentSelection 可用' : 'currentSelection 不是函数'}`)
  if (defaults !== undefined && typeof defaults.currentSelection === 'function') {
    try {
      const selection = defaults.currentSelection()
      const provider = nonEmpty(selection.provider)
      const model = nonEmpty(selection.model)
      note(`   agent 当前选择: provider=${provider ?? '空'} model=${model ?? '空'}；该 provider 已注册? ${provider !== undefined ? String(providers.includes(provider)) : 'n/a'}`)
      if (provider !== undefined && model !== undefined && providers.includes(provider)) {
        note(`   => 命中第一档 default-selection ${provider}/${model}`)
        return { provider, model, source: 'default-selection' }
      }
    } catch (cause) {
      note(`   currentSelection() 抛错: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
  // ③ 网关目录（登录后 Host 写入的缓存；未登录 / 首次启动时没有这个文件）
  try {
    const catalog = readGatewayCatalog(dshHomePath('canvas-studio'))
    const first = catalog?.models.find(model => model.available !== false)
    note(`③ gateway-catalog: 文件=${catalog === undefined ? '无' : '有'} 首个可用模型=${first?.code ?? '空'}；${GATEWAY_ROUTE_NAME} 已注册? ${String(providers.includes(GATEWAY_ROUTE_NAME))}`)
    if (first !== undefined && providers.includes(GATEWAY_ROUTE_NAME)) {
      if (await listed(GATEWAY_ROUTE_NAME, first.code)) {
        note(`   => 命中第二档 gateway-catalog ${GATEWAY_ROUTE_NAME}/${first.code}`)
        return { provider: GATEWAY_ROUTE_NAME, model: first.code, source: 'gateway-catalog' }
      }
    }
  } catch (cause) {
    note(`   gateway-catalog 读取抛错: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
  // ④ 已注册路由的首个模型（本地 pi-ai / 自带 key 的部署）
  for (const provider of providers) {
    try {
      if (llm === undefined) break
      const models = await llm.listModels(provider)
      const first = models[0]
      if (first !== undefined) {
        note(`   => 命中第三档 first-routable ${provider}/${first.id}`)
        return { provider, model: first.id, source: 'first-routable' }
      }
    } catch (cause) {
      note(`   first-routable ${provider} 抛错: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
  note('④ 三档全落空 => 返回 null')
  return null
}

/* ============================== 重写主流程 ============================== */

/**
 * 调模型把 brief 重写成英文六段。
 *
 * 失败一律抛已注册码的错误（`CS-USER-ERR` 用户可读 / `CS-USER-ABORT` 用户打断），
 * 路由层原样转成 HTTP 错误体 —— 客户端据此**不发请求**，节点保持「英文已过期」。
 */
export async function rewriteVideoBrief(ctx: Context, input: BriefRewriteInput): Promise<BriefRewriteResult> {
  const diag: string[] = []
  const route = await resolveRewriteRoute(ctx, diag)
  if (route === null) {
    const trace = diag.join(' | ')
    // host 启动终端日志（DevTools 看不到 host 侧，双保险）。
    try {
      ctx.logger?.warn(`[canvas-studio][rewrite-route] 模型路由诊断: ${trace}`)
    } catch {
      // 没有 logger 的调用方（测试）忽略。
    }
    // 逐档诊断走 host 日志（上面那条 warn）+ `detail`（devMode 给开发者看），
    // **不再拼进 userMessage**：响应体只取 userMessage（`sendRouteFailure`），把内部
    // 档位名塞进去等于把实现细节长期摆在用户面前。2026-12-14 定位 inject 缺 llm 时
    // 曾临时拼过一次，真因修掉后已撤回。
    throwError('CS-USER-ERR', {
      message: '没有可用的文本模型，无法按你的描述重写提示词。请在「设置 → 模型」里选择一个模型后重试。',
      detail: `resolveRewriteRoute: no routable provider/model (诊断: ${trace})`,
    })
  }
  const { system, user } = briefRewriteMessages(input)
  // 同 resolveRewriteRoute：用 get 显式取（属性访问受 cordis inject 守卫）。
  const llm = ctx.get('llm') as Context['llm'] | undefined
  if (llm === undefined) {
    throwError('CS-USER-ERR', { message: '模型服务未就绪，无法重写提示词，请重启应用后重试。' })
  }
  let text = ''
  const chunks = llm.stream({
    provider: route.provider,
    model: route.model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
    temperature: 0.4,
    maxTokens: 6000,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  })
  for await (const chunk of chunks) {
    if (chunk.type === 'text-delta') {
      text += chunk.text
      continue
    }
    if (chunk.type !== 'finish') continue
    if (chunk.reason.kind === 'aborted') {
      throwError('CS-USER-ABORT', { detail: `rewrite aborted: ${chunk.reason.failure.code}` })
    }
    if (chunk.reason.kind === 'error') {
      throwError('CS-USER-ERR', {
        message: '提示词重写没有完成（模型调用失败），本次不发送、不扣生成积分。请稍后重试。',
        detail: `llm.stream failed: ${chunk.reason.failure.code} ${chunk.reason.failure.message}`,
      })
    }
  }
  const reply = parseBriefRewriteReply(text, input.aspectRatio)
  if (reply === null) {
    throwError('CS-USER-ERR', {
      message: '提示词重写失败：模型没有按六段格式返回，本次不发送、不扣生成积分。请重试一次。',
      detail: `brief rewrite reply not six-segment (len=${String(text.length)}): ${text.slice(0, 400)}`,
    })
  }
  return {
    prompt: reply.prompt,
    spec: reply.spec,
    promptRev: promptRevOf(reply.prompt),
    briefRev: briefRevOf(input.brief),
    provider: route.provider,
    model: route.model,
  }
}

/* ============================== 参数小工具 ============================== */

/** 从生成参数里数参考素材（与工具描述的顺序口径一致：数组长度即编号个数）。 */
export function referenceCountsOf(params: Record<string, unknown> | null | undefined): BriefRewriteRefs {
  if (params === null || params === undefined) return { images: 0, videos: 0, audios: 0 }
  const listLength = (value: unknown): number => (Array.isArray(value) ? value.filter(entry => typeof entry === 'string' && entry !== '').length : 0)
  const single = (value: unknown): number => (typeof value === 'string' && value.trim() !== '' ? 1 : 0)
  const filenames = listLength(params.filenames)
  return {
    images: filenames > 0 ? filenames : single(params.filename) + single(params.filenameTail),
    videos: listLength(params.videoRefs),
    audios: listLength(params.audioRefs),
  }
}
