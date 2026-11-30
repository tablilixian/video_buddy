/**
 * RQ-10（REQ-038）· **卡 → 可执行配方生成器**注册表。
 *
 * ## 它解决什么（需求正本 §2.2 的断点）
 *
 * `recipes.ts` 的 `segments[].card` 早就写好了卡 id（与 `shot-cards.md` 完全对应），
 * 但 `planRecipe()` 不读它 —— 每段只吐一张占位文字卡 ⇒ 产品自产 5.8KB / 16 轨
 * / 0.04 轨/秒（E10）。本模块把断点接上：**注册表 = 卡编号 → 生成器函数**，
 * `planRecipe` 按 `segment.card` 查表生成完整版式轨；**查不到回落占位轨**
 *（老行为逐像素不变 —— RQ-10 验收 1）。
 *
 * ## 素材契约（RQ-21 的卡级机读声明）
 *
 * 每张卡**必须**声明 `assets`（不需要素材就给空数组 —— 「缺声明即校验失败」在
 * `registerCard` 里执行）。`source` 三路（user / library / generated）即 RQ-21 的
 * 分流依据；`fallback` 描述缺素材时的降级（生成器按 `assetSrc(slot) === undefined`
 * 自行落降级版式 —— 缺素材降级出片，不整片停摆）。
 *
 * ## 品牌红线（SB-5）
 *
 * `kind: 'logo' | 'ui'` 的素材 **禁止** `source: 'generated'`（AI 近似重画 = 品牌事故
 * 入口）—— `registerCard` 拒收，红线在注册期就拦住，不留到渲染。
 */

// 副作用 import：装载错误码注册表（throwError 依赖它；模块顶层 registerCard 在加载期就会抛）。
import '../errors/catalog.js'
import { throwError } from '../error-system.js'
import type { RecipeData } from './recipe-data.js'
import { readDataStr } from './recipe-data.js'

// CV-498：嵌套数据通道的类型从 `recipe-data.ts` 单点定义，卡作者只 import 本模块。
export type { RecipeData, RecipeDataScalar, RecipeDataValue } from './recipe-data.js'

/** RQ-21 · 卡级机读素材声明（每张注册卡必带，可空数组）。 */
export interface CardAssetDecl {
  /** 内容槽位名（生成器内 `ctx.assetSrc(slot)` 取用；如 'productImage'）。 */
  readonly slot: string
  readonly kind: 'logo' | 'image' | 'audio' | 'font' | 'ui'
  /** 供给三路（RQ-21）：user = 必须用户给；library = 资产库复用；generated = 可生成。 */
  readonly source: 'user' | 'library' | 'generated'
  /** 是否阻断：true = 没有就该换卡/停下问；false = 按 fallback 降级出片。 */
  readonly required: boolean
  /** 缺素材时的降级策略说明（生成器必须实现对应降级版式）。 */
  readonly fallback?: string
}

/** 卡生成器的上下文（纯数据；时间轴已按权重切好）。 */
export interface CardRenderContext {
  /** 段 id（轨 id 前缀用）。 */
  readonly segmentId: string
  readonly label: string
  readonly copy: string
  /** 段内时间轴（本地坐标已折算成 manifest 绝对帧）。 */
  readonly startFrame: number
  readonly durationInFrames: number
  /** 段序号（0 起）与总段数（角标 '01 / 04' 用）。 */
  readonly index: number
  readonly sectionCount: number
  /** 素材槽位 → 同源 URL。未给（或槽位缺）返回 undefined ⇒ 生成器落降级版式。 */
  readonly assetSrc: (slot: string) => string | undefined
  /** 强调色（主题接线；缺省产品蓝）。 */
  readonly accentColor: string
  /**
   * B5（O-9 / P2-9）：多单元屏的单元下标（0 基）与总数；单单元屏 = 0 / 1。
   *
   * 一屏多单元时**只有首个单元**出屏级底板与眉标（`planFromSpec` 按轨 id 后缀统一裁），
   * 否则一屏会有两层 `#0d1322` 底板叠在一起、两个「01 / 03 · 段名」眉标叠在同一位置
   * ——真机会话的 s2 就是这样：明明只有一句话，画面重复两遍。
   */
  readonly unitIndex?: number
  readonly unitCount?: number
  /**
   * B5（O-10）：数据来源（数据集 + 可复核入口 / `observed` / `inline`）。
   * 带数值的卡（B1 数据卡 / A4 要点）把它写进数据轨的 `dataSource` —— 编译与渲染两侧
   * 都会对「数值型事实缺 dataSource」报警，此前 spec 无处填，告警只能常驻。
   */
  readonly dataSource?: string
  /**
   * R11（2026-11-16）：**分段着色**（`textCard.highlights` 的 spec 入口）。
   *
   * 参考片的大标题里两个关键词各一色（「继续」橙 /「回来」青），此前只能整句一色。
   * 卡把它原样写进标题轨的 `highlights`；不支持的卡（没有标题槽的）忽略即可。
   */
  readonly highlights?: readonly { readonly text: string; readonly color: string }[]
  /**
   * D5（2026-11-26）：结构化数值参数通道 —— 演示卡（ORB1/DAT7）读轨道半径、周期、
   * 对齐次数等物理量的唯一入口（不经 copy 字符串解析）。键非空、值为有限数或短
   * 字符串，由 `validateContentSpec` 形状校验把关；缺省无 ⇒ 既有卡零影响。
   *
   * CV-498：放宽为**嵌套结构**（对象 / 数组，深度 ≤4 / 数组 ≤64 / 叶子 ≤256）——
   * ANA1 类比分屏卡的双面板参数集（`left` / `right` + `keys:[[比例,位移]]` 折线）
   * 扁平标量表达不了。扁平标量是它的子集 ⇒ 既有卡零影响。
   */
  readonly data?: RecipeData
  /**
   * D5：合成帧率（spec `meta.fps`，缺省 30）——卡把「秒」换算成帧的依据
   * （如 ORB1 的 `periodSec`）。既有卡不读它，缺省行为不变。
   */
  readonly fps?: number
}

export type CardTrackGenerator = (ctx: CardRenderContext) => Record<string, unknown>[]

// ─────────────────── L0 注册元数据（CV-492 · 设计文档 §3.1 五层卡资产） ───────────────────
//
// 卡目录此前只有「卡号 + 中文名 + 素材需求」，没有「适用场景」这一维 —— agent 选卡
// 靠翻目录 + 卡名语义猜（session 2a475a33：53 分钟零产物、14 次 bash 枚举卡）。
// 本组字段是选卡机器判据（list_cards 五判据，CV-493）的数据地基：
// - `intent` = 什么时候用 / 什么时候别用 / 需要什么画面状态 / 检索标签（受控词表）；
// - `energy` = 叙事能量档（枚举 5 档；注意：这是「叙事能量」，与版面层 autoStages
//   的「屏数节奏」口径不互换 —— 设计文档 §3.1 分工注记）；
// - `duration` = 建议时长区间（**秒**，fps 无关；判据按 meta.fps 换算帧比较）。
// 全部注册期强校验（CS-DEV-ERR）：intent 是唯一不能自动化的人写内容，没有门禁它
// 会在 200 张时退化成「很炫」这类空洞词（设计文档 §5.1）。

/** 受控意图词表（23 词）：`intent.tags` 只能取这里的词 —— 标签交集判据的前提。 */
export const CARD_TAG_VOCAB = [
  '开场', '收尾', '转场', '产品亮相', '数据网格', '对比', '群体', '单主体', '文字', '图形',
  '系统上电', '节点地图', '覆盖范围', '时间线', '流程', '强调', '铺垫', '呼吸',
  '界面截图', '交互演示', '图表', '品牌落版', '节奏拍',
] as const
export type CardTag = (typeof CARD_TAG_VOCAB)[number]
const CARD_TAG_VOCAB_SET: ReadonlySet<string> = new Set(CARD_TAG_VOCAB)

/** 叙事能量档（受控枚举；上游 151 张卡 24 种自由写法是教训 —— 自由文本没法机判）。 */
export type CardEnergy = '低' | '中低' | '中' | '中高' | '高'
const CARD_ENERGY_SET: ReadonlySet<string> = new Set(['低', '中低', '中', '中高', '高'])

/** 适用场景三要素 + 检索标签。 */
export interface CardIntent {
  /** 什么时候用：一句可执行的话（不是「很炫」这种形容词）。 */
  readonly use: string
  /** 什么时候别用：反例，须含可判定条件（时长数字界/素材/画面状态/主体构成/信息承载）。 */
  readonly notUse: string
  /** 需要什么画面状态：素材类型/数量/前置条件。 */
  readonly needs: string
  /** 检索标签：受控词表（`CARD_TAG_VOCAB`）子集，机器可判的意图词。 */
  readonly tags: readonly CardTag[]
}

/** 变体预设（批 3a 定形，P4-A 拍板）：一组 data 覆盖，不是第二套生成器。 */
export interface CardVariant {
  readonly id: string
  readonly label: string
  /**
   * 键 ⊆ 本卡 `dataKeys`（registerCard 校验）；值在编译期合并进段 data。
   * CV-498：值放宽到嵌套结构（与 `ctx.data` 同口径）—— 演示卡的变体预设要能带
   * `keys:[[比例,位移]]` 折线（走了停停 vs 匀速），扁平标量表达不了。
   */
  readonly overrides: RecipeData
}

export interface CardDefinition {
  /** 卡编号（'A2'；`segment.card` 按空白切分取首段匹配）。 */
  readonly id: string
  readonly title: string
  /** 适用场景三要素 + 检索标签（人写，注册期强校验）。 */
  readonly intent: CardIntent
  /** 叙事能量档：单档，或多段卡用数组表达能量曲线。 */
  readonly energy: CardEnergy | readonly CardEnergy[]
  /** 建议时长区间（秒；0 < min ≤ max，fps 无关）。 */
  readonly duration: { readonly min: number; readonly max: number }
  readonly assets: readonly CardAssetDecl[]
  /**
   * D5（2026-11-26）：本卡消费的 `ctx.data` 键 —— 机器生成的规则表据此出「data 键」列。
   * 声明即接口（与 `assets` 同级信任注册表）；键的产物响应由卡的确定性单测与
   * 反向变异保证，不在生成器里做行为探测（copy 规则那次教训：行为只能跑出来，
   * 接口声明可以写出来）。
   */
  readonly dataKeys?: readonly string[]
  /** 变体预设（可选；批 3a 接 spec 编译链路）。 */
  readonly variants?: readonly CardVariant[]
  readonly generate: CardTrackGenerator
}

/**
 * `notUse` 的结构化可判定检查（CV-492 拍板，弃关键词黑名单）：须命中至少一类 ——
 * ① 时长/数量数字界（含数字）② 素材条件 ③ 画面状态（底色/明暗）
 * ④ 主体构成 ⑤ 信息承载（读字/读数）。
 * 关键词黑名单（「不适合/别用」）连自家 FX6 样例都过不了 —— 结构化条件才拦得住
 * 「边界模糊」的反例，而反例是排除力的唯一来源（设计文档 §3.1）。
 */
export function intentNotUseIsConcrete(notUse: string): boolean {
  if (/\d/.test(notUse)) return true
  const CONCRETE = [
    /素材/, /图/, /logo/i, /视频/, /音频/, /截图/, /照片/, /底图/, /宽图/, /长图/,
    /白底/, /深色底/, /深底/, /浅底/, /亮底/, /暗底/, /底色/, /暗场/, /浅色/,
    /单主体/, /单个主角/, /单个数/, /群体/, /多主体/, /群舞/, /主角/, /满屏/, /一屏/,
    /读字/, /读数/, /读文案/, /传达/, /文字为主/, /信息/,
  ]
  return CONCRETE.some((pattern) => pattern.test(notUse))
}

/** 卡号 → 类目前缀（G3 同质化分组用；`CAM1` → `CAM`，`A2` → `A`）。 */
export function cardCategoryOf(id: string): string {
  return (id.match(/^[A-Z]+/)?.[0]) ?? id
}

/** G3 冲突条目：同组内某卡的 `notUse` 没有互指任何组内其他卡。 */
export interface IntentGroupConflict {
  /** 组键（类目 + 排序后的 tags）。 */
  readonly group: string
  /** 没写互指的卡。 */
  readonly card: string
  /** 组内其他卡（它至少要提及一张）。 */
  readonly members: readonly string[]
}

/**
 * G3 同质化 · 确定性互指判（设计文档 §5 G3，CV-492 拍板）：
 * 同一「tags 全同 + 同级类目」组内的卡，`notUse` 必须**显式互指**（至少提及一张
 * 组内其他卡的卡号或卡名，写明「X 场景选我、Y 场景选它」）。
 * 语义级「高度重合」不做机检（仓内无 embedding 基建，没有可执行定义）——
 * 互指纪律 + 渲染取证（G5）兜底。
 */
export function intentGroupConflicts(list?: readonly CardDefinition[]): IntentGroupConflict[] {
  const cards = list ?? [...REGISTRY.values()]
  const groups = new Map<string, CardDefinition[]>()
  for (const card of cards) {
    const key = `${cardCategoryOf(card.id)}::${[...card.intent.tags].sort().join('+')}`
    const bucket = groups.get(key)
    if (bucket === undefined) groups.set(key, [card])
    else bucket.push(card)
  }
  const conflicts: IntentGroupConflict[] = []
  for (const [key, members] of groups) {
    if (members.length < 2) continue
    for (const card of members) {
      const unmentioned = members.filter((other) => other.id !== card.id
        && !card.intent.notUse.includes(other.id)
        && !card.intent.notUse.includes(other.title))
      if (unmentioned.length === members.length - 1) {
        conflicts.push({ group: key, card: card.id, members: members.map((m) => m.id) })
      }
    }
  }
  return conflicts
}

/**
 * G3 图检（全注册表）：在注册表总装入口（`recipe-cards-all.ts`）模块加载期执行 ——
 * 单卡注册期无法查「双向互指」（后注册的卡还不存在），图检必须在全部注册之后跑。
 * 冲突即 `CS-DEV-ERR`（模块加载期就炸，与既有注册期防呆同一口径）。
 */
export function assertIntentGraph(): void {
  const conflicts = intentGroupConflicts()
  if (conflicts.length > 0) {
    const detail = conflicts
      .map((c) => `${c.card}（组 ${c.group}，成员 ${c.members.join('/')}）的 notUse 未互指组内其他卡`)
      .join('；')
    throwError('CS-DEV-ERR', { detail: `assertIntentGraph: G3 同质化互指缺失 —— ${detail}` })
  }
}

const REGISTRY = new Map<string, CardDefinition>()

const KNOWN_CARD_KINDS = new Set(['logo', 'image', 'audio', 'font', 'ui'])
const KNOWN_CARD_SOURCES = new Set(['user', 'library', 'generated'])

/**
 * 注册一张卡。冲突 id 抛错（防静默覆盖）；`assets` 缺失抛错（RQ-21「缺声明即校验
 * 失败」的注册期执行）；品牌红线（logo/ui × generated）抛错（SB-5）；
 * L0 元数据（intent / energy / duration / variants，CV-492）缺失或越界同样抛错
 * （CS-DEV-ERR：模块加载期就炸，不进用户视线）。
 * G3 同质化互指是**全注册表图检**，在 `recipe-cards-all.ts` 总装后跑 `assertIntentGraph()`。
 */
export function registerCard(card: CardDefinition): void {
  // 注册期防呆走 CS-DEV-ERR（开发者错误：模块加载期就炸，不进用户视线）——
  // 静态守卫要求 src/ 零裸 throw，全部收进 error-system。
  const devFail = (detail: string): never => throwError('CS-DEV-ERR', { detail: `registerCard: ${detail}` })
  // 2026-11-13 SSR 消化批:放宽为 1–3 个大写字母 + 序号(如 A2 / P1 / CAM1 / TYP05)
  // —— 类目前缀隔离上游 10 类目与既有 A/P 卡,不撞号。
  if (!/^[A-Z]{1,3}\d+$/.test(card.id)) {
    devFail(`卡编号必须是「1–3 位大写字母 + 数字」形态（如 A2 / CAM1），收到 "${card.id}"`)
  }
  if (REGISTRY.has(card.id)) {
    devFail(`卡 ${card.id} 已注册（${REGISTRY.get(card.id)?.title}），不允许静默覆盖`)
  }
  if (!Array.isArray(card.assets)) {
    devFail(`卡 ${card.id} 缺 assets 声明（不需要素材就给空数组 —— RQ-21 机读契约）`)
  }
  for (const decl of card.assets) {
    if (!KNOWN_CARD_KINDS.has(decl.kind)) {
      devFail(`卡 ${card.id} 的 assets[${decl.slot}].kind 非法（${String(decl.kind)}）`)
    }
    if (!KNOWN_CARD_SOURCES.has(decl.source)) {
      devFail(`卡 ${card.id} 的 assets[${decl.slot}].source 非法（${String(decl.source)}）`)
    }
    if (decl.source === 'generated' && (decl.kind === 'logo' || decl.kind === 'ui')) {
      devFail(`卡 ${card.id} 的 assets[${decl.slot}] 是 ${decl.kind}，禁止 generated 通道（品牌红线 SB-5：logo/UI 禁 AI 近似重画）`)
    }
  }
  if (card.dataKeys !== undefined
    && (!Array.isArray(card.dataKeys) || card.dataKeys.some((key) => typeof key !== 'string' || key.trim() === ''))) {
    devFail(`卡 ${card.id} 的 dataKeys 必须是非空字符串数组（消费的 ctx.data 键）`)
  }

  // ── L0 注册元数据强校验（CV-492）：intent / energy / duration / variants ──
  const intent = card.intent
  if (intent === undefined) {
    devFail(`卡 ${card.id} 缺 intent（use/notUse/needs/tags）—— 没有适用场景这一维，agent 只能看名字猜卡`)
  }
  if (intent.use.trim() === '') devFail(`卡 ${card.id} 的 intent.use 为空`)
  for (const hollow of ['炫', '高级', '大气', '好看', '漂亮']) {
    if (intent.use.includes(hollow)) {
      devFail(`卡 ${card.id} 的 intent.use 含空洞词「${hollow}」—— 写具体场景，不写形容词（机检为启发式，语义质量靠起草评审兜底）`)
    }
  }
  if (intent.notUse.trim() === '') devFail(`卡 ${card.id} 的 intent.notUse 为空（反例是排除力的唯一来源）`)
  if (!intentNotUseIsConcrete(intent.notUse)) {
    devFail(`卡 ${card.id} 的 intent.notUse 没有可判定条件 —— 须含至少一类：时长/数量数字界、素材条件、画面状态、主体构成、信息承载`)
  }
  if (intent.needs.trim() === '') devFail(`卡 ${card.id} 的 intent.needs 为空`)
  if (!Array.isArray(intent.tags) || intent.tags.length === 0) {
    devFail(`卡 ${card.id} 的 intent.tags 为空（机器检索的入口）`)
  }
  const unknownTags = intent.tags.filter((tag) => !CARD_TAG_VOCAB_SET.has(tag))
  if (unknownTags.length > 0) {
    devFail(`卡 ${card.id} 的 intent.tags 越受控词表：${unknownTags.join('/')}（词表见 CARD_TAG_VOCAB，共 ${String(CARD_TAG_VOCAB.length)} 词）`)
  }
  if (new Set(intent.tags).size !== intent.tags.length) devFail(`卡 ${card.id} 的 intent.tags 有重复`)

  const energyList: readonly string[] = card.energy === undefined
    ? []
    : Array.isArray(card.energy) ? card.energy : [card.energy]
  if (energyList.length === 0) devFail(`卡 ${card.id} 缺 energy（'低'|'中低'|'中'|'中高'|'高'，多段卡用数组表达曲线）`)
  const badEnergy = energyList.filter((level) => !CARD_ENERGY_SET.has(level))
  if (badEnergy.length > 0) devFail(`卡 ${card.id} 的 energy 越枚举：${badEnergy.join('/')}`)

  const duration = card.duration
  if (duration === undefined
    || typeof duration.min !== 'number' || typeof duration.max !== 'number'
    || !Number.isFinite(duration.min) || !Number.isFinite(duration.max)
    || duration.min <= 0 || duration.min > duration.max) {
    devFail(`卡 ${card.id} 的 duration 必须是 0 < min ≤ max 的秒区间（fps 无关）`)
  }

  if (card.variants !== undefined) {
    if (!Array.isArray(card.variants)) devFail(`卡 ${card.id} 的 variants 必须是数组`)
    const variantIds = new Set<string>()
    for (const variant of card.variants) {
      if (typeof variant.id !== 'string' || variant.id.trim() === '') devFail(`卡 ${card.id} 有 variants 项缺 id`)
      if (variantIds.has(variant.id)) devFail(`卡 ${card.id} 的 variants id 重复：${variant.id}`)
      variantIds.add(variant.id)
      if (typeof variant.label !== 'string' || variant.label.trim() === '') devFail(`卡 ${card.id} 的 variant ${variant.id} 缺 label`)
      for (const key of Object.keys(variant.overrides)) {
        if (card.dataKeys === undefined || !card.dataKeys.includes(key)) {
          devFail(`卡 ${card.id} 的 variant ${variant.id} overrides 键「${key}」不在 dataKeys 里（P4-A：overrides 键 ⊆ dataKeys）`)
        }
      }
    }
  }

  REGISTRY.set(card.id, card)
}

/** 查卡（编号精确）。 */
export function getCard(id: string): CardDefinition | undefined {
  return REGISTRY.get(id)
}

/**
 * `segment.card`（如 'A2 标题逐字'）→ 卡编号。按空白切首段；已是纯编号则原样。
 * 查不到返回 null（调用方回落占位轨）。
 */
export function lookupCardId(card: string): string | null {
  const first = card.trim().split(/[\s:：]/)[0] ?? ''
  return /^[A-Z]{1,3}\d+$/.test(first) && REGISTRY.has(first) ? first : null
}

/** 已注册卡编号（确定性顺序，测试与文档用）。 */
export function registeredCardIds(): string[] {
  return [...REGISTRY.keys()].sort()
}

/**
 * D5：`ctx.data` 宽容读数 —— 值域是「有限数 / 短字符串」（`validateContentSpec`
 * 形状校验把关），数字字符串同样收；越界 clamp，缺省 / 非数回落 fallback。
 * 演示卡读轨道半径、周期、对齐次数等物理量的公共入口。
 */
export function readDataNum(
  data: RecipeData | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = data?.[key]
  const value = typeof raw === 'number'
    ? raw
    : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

/** 段轨道通用前缀的 id 拼装（确定性；同段多轨不撞 id）。 */
const tid = (ctx: CardRenderContext, part: string): string => `${ctx.segmentId}-${part}`

/** 段底板（每卡第一轨：段内渐变底，弱化跳变感）。 */
function sectionBase(ctx: CardRenderContext): Record<string, unknown> {
  return {
    id: tid(ctx, 'base'),
    type: 'shape',
    shape: 'gradient',
    color: '#0d1322',
    box: { x: 50, y: 50, w: 100, h: 100 },
    startFrame: ctx.startFrame,
    durationInFrames: ctx.durationInFrames,
    fadeFrames: 0,
  }
}

/** 眉标（小标签：段序 + 段名）。 */
function eyebrow(ctx: CardRenderContext): Record<string, unknown> {
  const num = String(ctx.index + 1).padStart(2, '0')
  return {
    id: tid(ctx, 'eyebrow'),
    type: 'textCard',
    variant: 'subtitle',
    text: `${num} / ${String(ctx.sectionCount).padStart(2, '0')} · ${ctx.label}`,
    box: { x: 50, y: 12, w: 40, h: 6 },
    startFrame: ctx.startFrame + 6,
    durationInFrames: Math.max(6, ctx.durationInFrames - 12),
    fadeFrames: 0,
  }
}

/** 强调装饰线（卡通用第二装饰；accent 色细条）。 */
function accentLine(ctx: CardRenderContext, box: { x: number; y: number; w: number; h: number }): Record<string, unknown> {
  return {
    id: tid(ctx, 'accent'),
    type: 'shape',
    shape: 'rect',
    color: ctx.accentColor,
    box,
    startFrame: ctx.startFrame + 4,
    durationInFrames: Math.max(6, ctx.durationInFrames - 8),
    fadeFrames: 6,
  }
}

/**
 * 段色刻度（左下短横）。
 *
 * B5（O-9）：它此前是 `text: ctx.copy` —— 把**整行标题文案**在左下角又放了一遍
 * （s1 底部 y=92 重复标题 13 字）。摘要重复不只是难看：它让「一屏只有一句话」的
 * 密度问题在画面上翻倍显形，也让人误以为角标是第二处信息。现在只留一根 accent
 * 短横作视觉刻度，文字信息全部交给眉标与主标题。
 */
function cornerMark(ctx: CardRenderContext): Record<string, unknown> {
  return {
    id: tid(ctx, 'corner'),
    type: 'shape',
    shape: 'rect',
    color: ctx.accentColor,
    box: { x: 50, y: 92, w: 5.5, h: 0.35 },
    startFrame: ctx.startFrame + 10,
    durationInFrames: Math.max(6, ctx.durationInFrames - 20),
    fadeFrames: 6,
  }
}

/**
 * 段装饰三件套（playsout 设计语言的代码化）：点阵底纹（dotGrid）/ 径向光晕
 *（gradient radial）/ 逐段暗角（vignette）—— 全部消费批 2/3 的原语与 playsout
 * 实测参数量级（光晕 60%/50%、暗角 0.45–0.7 取 0.55）。每卡至少挂 vignette。
 */
function decorDots(ctx: CardRenderContext): Record<string, unknown> {
  return {
    id: tid(ctx, 'dots'),
    type: 'shape',
    shape: 'dotGrid',
    color: 'rgba(152,163,255,0.18)',
    dotSpacing: 28,
    dotRadius: 1.6,
    box: { x: 50, y: 50, w: 100, h: 100 },
    startFrame: ctx.startFrame,
    durationInFrames: ctx.durationInFrames,
    fadeFrames: 0,
  }
}

function decorGlow(ctx: CardRenderContext): Record<string, unknown> {
  return {
    id: tid(ctx, 'glow'),
    type: 'shape',
    shape: 'gradient',
    gradientType: 'radial',
    gradientRadius: { x: 60, y: 50 },
    color: 'rgba(79,156,249,0.16)',
    box: { x: 50, y: 44, w: 100, h: 100 },
    startFrame: ctx.startFrame,
    durationInFrames: ctx.durationInFrames,
    fadeFrames: 0,
  }
}

function decorVignette(ctx: CardRenderContext): Record<string, unknown> {
  return {
    id: tid(ctx, 'vignette'),
    type: 'shape',
    shape: 'vignette',
    color: '#000000',
    strength: 0.55,
    box: { x: 50, y: 50, w: 100, h: 100 },
    startFrame: ctx.startFrame,
    durationInFrames: ctx.durationInFrames,
    fadeFrames: 0,
  }
}

// ─────────────────── 内置卡（`shot-cards.md` A1/A2/A4/A5/B1/C2/E1） ───────────────────

/** 标题卡骨架（A1/A2/A5 共用）：底板 + 点阵 + 光晕 + 眉标 + 主标题 + 装饰线 + 角标 + 暗角。 */
function titleCardTracks(ctx: CardRenderContext, anim: 'maskReveal' | 'typewriter' | undefined, withExit: boolean): Record<string, unknown>[] {
  const dur = ctx.durationInFrames
  const tracks: Record<string, unknown>[] = [
    sectionBase(ctx),
    decorDots(ctx),
    decorGlow(ctx),
    eyebrow(ctx),
    {
      id: tid(ctx, 'title'),
      type: 'textCard',
      variant: 'title',
      text: ctx.copy,
      box: { x: 50, y: 46, w: 76, h: 30 },
      plate: 'none',
      letterSpacingEm: -0.022,
      // R11：分段着色（spec 的 `highlights` 原样落到标题轨）。
      ...(ctx.highlights === undefined ? {} : { highlights: ctx.highlights }),
      startFrame: ctx.startFrame + 6,
      durationInFrames: Math.max(12, dur - 12),
      fadeFrames: 0,
      ...(anim === undefined ? {} : { anim }),
      // exit 只动 opacity/scale —— 带 box 的轨位置由 box 决定（exit.to 的 x/y 会被
      // validateManifest 拒收，A5 卡首版踩过：「位置已由 box 决定」）。
      ...(withExit ? { exit: { durationInFrames: Math.max(8, Math.round(dur * 0.24)), to: { opacity: 0, scale: 0.96 } } } : {}),
    },
    accentLine(ctx, { x: 50, y: 66, w: 12, h: 0.8 }),
    cornerMark(ctx),
    decorVignette(ctx),
  ]
  return tracks
}

registerCard({
  id: 'A1',
  title: '标题遮罩揭示',
  intent: {
    use: '一屏只讲一句话的开场或转段标题，遮罩擦入给「翻页」的章节感。',
    notUse: '需要读多条要点的段（它是单行标题卡，多行用 A4）；时长不足 2s 的快节奏段（遮罩擦入需要约 0.6s 呼吸）。',
    needs: '一句 ≤30 字的整句 copy；零素材。',
    tags: ['开场', '文字', '单主体'],
  },
  energy: '中',
  duration: { min: 2, max: 5 },
  assets: [],
  generate: (ctx) => titleCardTracks(ctx, 'maskReveal', false),
})

registerCard({
  id: 'A2',
  title: '标题逐字打出',
  intent: {
    use: '开场/转段的一句话标题，逐字打字机给「正在生成」的过程感；全仓最通用的默认标题卡。',
    notUse: '需要读多条要点的段（多行用 A4）；同一支片里已用 A2 当主角的段（同手法全片只当一次主角）；时长不足 1.5s 的段（打字打不完）。',
    needs: '一句 ≤30 字整句；零素材。',
    tags: ['开场', '文字', '单主体', '铺垫'],
  },
  energy: '中',
  duration: { min: 1.5, max: 5 },
  assets: [],
  generate: (ctx) => titleCardTracks(ctx, 'typewriter', false),
})

registerCard({
  id: 'A4',
  title: '要点逐词落位',
  intent: {
    use: '一屏讲 3–6 条要点，逐条错峰落位；讲解段的主力卡。',
    notUse: '只有一句话的标题段（单句用 A2/A1）；超过 6 条的清单（第 7 条起被静默截断，改用 UI4 数据行或拆屏）。',
    needs: '3–6 条要点（分号/换行分隔）；零素材。',
    tags: ['文字', '流程', '铺垫'],
  },
  energy: '中',
  duration: { min: 3, max: 8 },
  assets: [],
  generate: (ctx) => [
    sectionBase(ctx),
    decorDots(ctx),
    decorGlow(ctx),
    eyebrow(ctx),
    {
      id: tid(ctx, 'bullets'),
      type: 'textCard',
      variant: 'bullets',
      text: ctx.copy.split(/[；;\n]/).map((line) => line.trim()).filter((line) => line.length > 0).slice(0, 6),
      anim: 'wordStagger',
      // B5（O-10）：要点里常带数值，来源同样要能落轨。
      ...(ctx.dataSource === undefined ? {} : { dataSource: ctx.dataSource }),
      box: { x: 44, y: 52, w: 64, h: 46 },
      startFrame: ctx.startFrame + 6,
      durationInFrames: Math.max(12, ctx.durationInFrames - 12),
      fadeFrames: 0,
    },
    accentLine(ctx, { x: 50, y: 20, w: 10, h: 0.8 }),
    decorVignette(ctx),
  ],
})

registerCard({
  id: 'A5',
  title: '收尾落版',
  intent: {
    use: '结论/收尾落版：一句结论 + 行动号召，带退场动画给「收束感」。',
    notUse: '片中段的正文讲解（它是收尾卡，退场动画出现在段中会显得突兀）；超过 6 条要点的段（要点用 A4 或拆屏）。',
    needs: '一句收束语；零素材。',
    tags: ['收尾', '文字', '品牌落版'],
  },
  energy: '中低',
  duration: { min: 2.5, max: 6 },
  assets: [],
  generate: (ctx) => titleCardTracks(ctx, undefined, true),
})

/**
 * A6 · **结论条**（R11，2026-11-16）。
 *
 * 参考片（小红书财经科普）每屏底部都有一条**黑底圆角条 + 白字单句** —— 它不是卡片，
 * 是「这一屏到底说了什么」的一句话总结，独立于主卡存在。此前没有对应原语：
 * `A4` 是卡内逐条 bullets（多条并列），`A2` 是整屏大标题（抢占主视觉），两者都替代不了。
 *
 * 两个槽位各司其职：`label` = 上方标题（可空，空了就只剩那条结论，适合并进多单元屏的
 * 下半格）；`copy` = 条上的那句话。字号交给 `subtitle` 的宽度预算（不按盒高，按 `maxWidthPx`），
 * 所以换画幅不会突然放大或缩小 —— 这也是这里不用 `title` 变体的原因（`title` 按盒高推，竖屏会撑爆）。
 */
registerCard({
  id: 'A6',
  title: '结论条',
  intent: {
    use: '一屏底部的一句话结论条：标题在上、黑底结论条在下；适合多单元屏的下半格。',
    notUse: '需要大字主视觉的段（它只是底部一条，主标题段用 A2）；label 与 copy 全空的占位段（条上无字）。',
    needs: '一句结论 copy（label 可空，空了只剩结论条）；零素材。',
    tags: ['文字', '强调', '收尾'],
  },
  energy: '低',
  duration: { min: 2, max: 6 },
  assets: [],
  generate: (ctx) => {
    const hasTitle = ctx.label.trim() !== ''
    const barTop = hasTitle ? 62 : 58
    const tracks: Record<string, unknown>[] = [
      sectionBase(ctx),
      decorDots(ctx),
      decorGlow(ctx),
      eyebrow(ctx),
    ]
    if (hasTitle) {
      tracks.push({
        id: tid(ctx, 'kicker'),
        type: 'textCard',
        variant: 'title',
        text: ctx.label,
        box: { x: 50, y: 40, w: 74, h: 22 },
        plate: 'none',
        letterSpacingEm: -0.022,
        ...(ctx.highlights === undefined ? {} : { highlights: ctx.highlights }),
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(12, ctx.durationInFrames - 12),
        fadeFrames: 0,
      })
    }
    tracks.push(
      // 底板：深色玻璃 + 大圆角。`radius` 是 px（契约），跨画幅不会跟着盒高变 ——
      // 取 48 是「横屏接近药丸、竖屏仍是圆角矩形」的折中，不是精确药丸。
      {
        id: tid(ctx, 'bar'),
        type: 'shape',
        shape: 'rect',
        color: 'rgba(6,8,12,0.88)',
        radius: 48,
        box: { x: 50, y: barTop, w: 76, h: 10 },
        startFrame: ctx.startFrame + 8,
        durationInFrames: Math.max(10, ctx.durationInFrames - 16),
        fadeFrames: 6,
      },
      {
        id: tid(ctx, 'verdict'),
        type: 'textCard',
        variant: 'subtitle',
        text: ctx.copy,
        box: { x: 50, y: barTop, w: 70, h: 10 },
        startFrame: ctx.startFrame + 12,
        durationInFrames: Math.max(10, ctx.durationInFrames - 20),
        fadeFrames: 0,
      },
      decorVignette(ctx),
    )
    return tracks
  },
})

registerCard({
  id: 'B1',
  title: '数据卡',
  // CV-498：配方路径（`planRecipe` → 卡 generate）拿不到 `ctx.dataSource`（那是 spec
  // 通道的屏/单元级字段），于是数据卡只要 copy 里带数值事实，校验就永远报「缺
  // dataSource」而**无处填**（告警与通道脱节）。开放一个 data 键作为同义入口。
  dataKeys: ['dataSource'],
  intent: {
    use: '2–4 个关键指标的大数字展示（「指标:数值」对），建立可信度的数据锚点。',
    notUse: '连续趋势或离散分布的数值列（趋势用 DAT6 折线、分布用 DAT3 柱状）；超过 4 个指标（第 5 个起被截断，拆屏或用 UI5）。',
    needs: '2–4 组「指标:数值」copy；零素材；copy 含数值事实时用 `dataSource` 声明来源（`observed` / `inline` / 数据集名 + 可复核入口）。',
    tags: ['数据网格', '强调'],
  },
  energy: '中',
  duration: { min: 2.5, max: 6 },
  assets: [],
  generate: (ctx) => {
    // spec 通道优先（单元级 > 屏级，B5/O-10 既有口径），配方通道回落 `data.dataSource`。
    const dataSource = ctx.dataSource ?? readDataStr(ctx.data, 'dataSource', '', 160)
    return [
      sectionBase(ctx),
      decorDots(ctx),
      eyebrow(ctx),
      {
        id: tid(ctx, 'data'),
        type: 'textCard',
        variant: 'dataCard',
        text: ctx.label,
        data: ctx.copy.split(/[；;\n]/).map((pair) => pair.trim()).filter((pair) => pair.length > 0).slice(0, 4)
          .map((pair) => {
            const sep = pair.lastIndexOf(':') >= 0 ? pair.lastIndexOf(':') : pair.lastIndexOf('：')
            return sep > 0
              ? { k: pair.slice(0, sep).trim(), v: pair.slice(sep + 1).trim() }
              : { k: pair, v: '—' }
          }),
        accentColor: ctx.accentColor,
        countUp: true,
        // B5（O-10）：数据来源直通数据轨；没填就不写（渲染侧照旧告警，不假装有来源）。
        ...(dataSource === '' ? {} : { dataSource }),
        box: { x: 50, y: 54, w: 52, h: 56 },
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(12, ctx.durationInFrames - 12),
        fadeFrames: 0,
      },
      accentLine(ctx, { x: 50, y: 18, w: 10, h: 0.8 }),
      decorVignette(ctx),
    ]
  },
})

registerCard({
  id: 'C2',
  title: '左右分栏（讲解 + 视觉主体）',
  intent: {
    use: '左侧一句话讲解 + 右侧产品图/主视觉的分栏版式；产品介绍段的主力卡。',
    notUse: '零素材且无产品图的段（右栏只出占位色块，观感是「缺图」）；长句讲解段（左栏文字只占 44% 宽，超过 40 字会挤）。',
    needs: '1 张产品图（可缺省，缺图降级色块占位）+ 一句 ≤40 字讲解。',
    tags: ['产品亮相', '单主体', '图形'],
  },
  energy: '中',
  duration: { min: 3, max: 8 },
  assets: [{
    slot: 'mainVisual',
    kind: 'image',
    source: 'user',
    required: false,
    fallback: '缺图降级为纯文字版式（右栏出强调色块占位），出片不阻断 —— RQ-21 fallback 口径',
  }],
  generate: (ctx) => {
    const src = ctx.assetSrc('mainVisual')
    const rightBox = { x: 74, y: 54, w: 34, h: 56 }
    const visual: Record<string, unknown> = src === undefined
      // 降级：强调色块占位（可渲、可见、不冒充真图）。
      ? {
        id: tid(ctx, 'visual-fallback'),
        type: 'shape',
        shape: 'rect',
        color: ctx.accentColor,
        box: rightBox,
        radius: 24,
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(12, ctx.durationInFrames - 12),
        fadeFrames: 6,
      }
      : {
        id: tid(ctx, 'visual'),
        type: 'image',
        src,
        fit: 'contain',
        box: rightBox,
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(12, ctx.durationInFrames - 12),
        fadeFrames: 6,
      }
    return [
      sectionBase(ctx),
      decorDots(ctx),
      eyebrow(ctx),
      {
        id: tid(ctx, 'copy'),
        type: 'textCard',
        variant: 'title',
        text: ctx.copy,
        box: { x: 34, y: 50, w: 44, h: 40 },
        plate: 'none',
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(12, ctx.durationInFrames - 12),
        fadeFrames: 0,
      },
      visual,
      accentLine(ctx, { x: 55, y: 54, w: 0.6, h: 40 }),
      decorVignette(ctx),
    ]
  },
})

registerCard({
  id: 'E1',
  title: '素材推拉',
  intent: {
    use: '一张场景图铺满全屏配一行字幕，Ken Burns 推拉给呼吸感；叙事场景段的主力。',
    notUse: '需要读大段文字的段（字幕只有一行 subtitle）；零素材段（缺图降级为 A2 标题卡，等价于换了卡，不如直接用 A2）。',
    needs: '1 张场景图（可缺省）+ 一行字幕。',
    tags: ['单主体', '覆盖范围', '铺垫'],
  },
  energy: '低',
  duration: { min: 3, max: 8 },
  assets: [{
    slot: 'scene',
    kind: 'image',
    source: 'user',
    required: false,
    fallback: '缺图降级为标题卡（A2 结构），出片不阻断',
  }],
  generate: (ctx) => {
    const src = ctx.assetSrc('scene')
    if (src === undefined) return titleCardTracks(ctx, 'typewriter', false)
    return [
      {
        id: tid(ctx, 'scene'),
        type: 'image',
        src,
        fit: 'kenburns',
        box: { x: 50, y: 50, w: 100, h: 100 },
        startFrame: ctx.startFrame,
        durationInFrames: ctx.durationInFrames,
        fadeFrames: 0,
      },
      {
        id: tid(ctx, 'scrim'),
        type: 'shape',
        shape: 'vignette',
        color: '#000000',
        strength: 0.55,
        box: { x: 50, y: 50, w: 100, h: 100 },
        startFrame: ctx.startFrame,
        durationInFrames: ctx.durationInFrames,
        fadeFrames: 0,
      },
      eyebrow(ctx),
      {
        id: tid(ctx, 'caption'),
        type: 'textCard',
        variant: 'subtitle',
        text: ctx.copy,
        startFrame: ctx.startFrame + 8,
        durationInFrames: Math.max(10, ctx.durationInFrames - 16),
        fadeFrames: 0,
      },
    ]
  },
})

// ─────────────────── RQ-11② · P 类体裁卡（产品宣传片；SB-2：先 3 张样卡） ───────────────────
//
// P 卡 = 「参数化生成器 + 内容槽位」：输入 spec 的 copy / assetSlots / accentColor，
// 输出完整版式轨。运动语法从 shotcraft 手法库取（shotcraft-catalog.md），不重复发明。
// 每卡声明 ≥5 个可换参视觉维度（RQ-11 验收 3 的参数化率口径，维度清单见
// skills/.../product-promo-cards.md 的卡条目）；换参必须**真实驱动画面**
//（维度直接进轨参数，渲染即生效 —— paramEffective 的像素级判定由
// scripts/pixel-audit 在真机跑）。

/** P 卡公共底：暗底 + 点阵 + 暗角（playsout 设计语言的段级三件套，SB-6）。 */
function promoBase(ctx: CardRenderContext, opts: { dots?: boolean } = {}): Record<string, unknown>[] {
  const base: Record<string, unknown>[] = [
    {
      id: tid(ctx, 'p-base'),
      type: 'shape',
      shape: 'gradient',
      color: '#07070f',
      box: { x: 50, y: 50, w: 100, h: 100 },
      startFrame: ctx.startFrame,
      durationInFrames: ctx.durationInFrames,
      fadeFrames: 0,
    },
    decorVignette(ctx),
  ]
  if (opts.dots !== false) base.push({ ...decorDots(ctx), id: tid(ctx, 'p-dots') })
  return base
}

registerCard({
  id: 'P1',
  title: 'P1 · 伙伴墙开场（logoWall）',
  intent: {
    use: '品牌/产品开场：大标题 + 合作伙伴 logo 墙错峰展开，给「生态规模」背书。',
    notUse: '没有 logo 素材的段（logoWall 不出轨，只剩标题 —— 等价于 A2，不如直接用 A2）；需要讲要点的段（它只承载一句开场 copy）。',
    needs: '合作伙伴 logo 图列表（逗号/换行分隔，可缺省）+ 一句开场 copy。',
    tags: ['开场', '群体', '产品亮相'],
  },
  energy: '中高',
  duration: { min: 3, max: 6 },
  assets: [{
    slot: 'partnerLogos',
    kind: 'logo',
    source: 'user',
    required: false,
    fallback: 'logo 缺席降级为纯标题开场（logoWall 不出轨）—— 品牌/UI 禁 AI 重画（SB-5）',
  }],
  generate: (ctx) => {
    const logos = (ctx.assetSrc('partnerLogos') ?? '').split(/[,\n]/).map((line) => line.trim()).filter((line) => line.length > 0)
    const tracks: Record<string, unknown>[] = [
      ...promoBase(ctx),
      {
        id: tid(ctx, 'p-title'),
        type: 'textCard',
        variant: 'title',
        text: ctx.copy,
        box: { x: 50, y: 30, w: 76, h: 24 },
        plate: 'none',
        letterSpacingEm: -0.022,
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(12, ctx.durationInFrames - 12),
        fadeFrames: 0,
        anim: 'maskReveal',
      },
      accentLine(ctx, { x: 50, y: 45, w: 12, h: 0.8 }),
    ]
    // logo 墙 = **1 条轨**（RQ-22 判据：21 元素手搓 21 轨 → 1 条）。
    if (logos.length > 0) {
      tracks.push({
        id: tid(ctx, 'p-logowall'),
        type: 'logoWall',
        logos,
        columns: 7,
        cellW: 150,
        cellH: 84,
        gapX: 36,
        gapY: 28,
        radius: 10,
        grayscale: true,
        unitStagger: 3,
        box: { x: 50, y: 70, w: 78, h: 34 },
        startFrame: ctx.startFrame + 14,
        durationInFrames: Math.max(12, ctx.durationInFrames - 24),
        fadeFrames: 0,
      })
    }
    return tracks
  },
})

registerCard({
  id: 'P3',
  title: 'P3 · 芯片条 + 数据卡',
  intent: {
    use: '顶部能力/亮点芯片条 + 下方 3 指标数据卡的组合版式；促销片「规模与性能」拍。',
    notUse: '单指标的强调段（单指标用 B1，版式更聚焦）；芯片超过 8 条（截断）；无「键:值」形态文案的段（数据卡读不出数值）。',
    needs: '3–8 条芯片文案（前 3 条同时进数据卡，需「键:值」形态）；零素材。',
    tags: ['数据网格', '产品亮相', '流程'],
  },
  energy: '中',
  duration: { min: 3, max: 7 },
  assets: [],
  generate: (ctx) => {
    const chips = ctx.copy.split(/[；;\n]/).map((line) => line.trim()).filter((line) => line.length > 0).slice(0, 8)
    return [
      ...promoBase(ctx),
      eyebrow(ctx),
      {
        id: tid(ctx, 'p-chips'),
        type: 'chipRow',
        chips,
        gap: 14,
        radius: 999,
        fontPx: 24,
        color: '#ECECF2',
        background: 'rgba(152,163,255,0.14)',
        border: 'rgba(152,163,255,0.4)',
        unitStagger: 4,
        box: { x: 50, y: 24, w: 76, h: 8 },
        startFrame: ctx.startFrame + 6,
        durationInFrames: Math.max(12, ctx.durationInFrames - 12),
        fadeFrames: 0,
      },
      {
        id: tid(ctx, 'p-data'),
        type: 'textCard',
        variant: 'dataCard',
        text: ctx.label,
        data: chips.slice(0, 3).map((chip) => {
          const sep = chip.lastIndexOf(':') >= 0 ? chip.lastIndexOf(':') : chip.lastIndexOf('：')
          return sep > 0 ? { k: chip.slice(0, sep).trim(), v: chip.slice(sep + 1).trim() } : { k: chip, v: '—' }
        }),
        accentColor: ctx.accentColor,
        countUp: true,
        box: { x: 50, y: 58, w: 50, h: 56 },
        startFrame: ctx.startFrame + 12,
        durationInFrames: Math.max(12, ctx.durationInFrames - 20),
        fadeFrames: 0,
      },
      decorGlow(ctx),
    ]
  },
})

/** CV-494 批 3a：P5 参数缺省（单一事实源，同 CAM1_DEFAULTS 口径）。 */
export const P5_DEFAULTS = {
  /** 代码字号（px，1080 基准）；>26 行数一屏装不下会裁尾。 */
  fontPx: 20,
  /** 代码滚动速度（屏高/秒）；0 = 不滚（短代码用）。 */
  scrollSpeed: 0.8,
} as const

registerCard({
  id: 'P5',
  title: 'P5 · 代码面板演示',
  dataKeys: ['fontPx', 'scrollSpeed'],
  intent: {
    use: '开发者产品演示：代码面板逐行滚动 + 右侧「接入」标题；技术叙事的能力拍。',
    notUse: '无代码内容的段（面板空转）；需要展示真实运行界面截图的段（界面演示用 CAM2/INT1）。',
    needs: '一段短代码 copy + label 作面板标题；零素材。',
    tags: ['流程', '单主体', '图形'],
  },
  energy: '中',
  duration: { min: 4, max: 8 },
  assets: [],
  generate: (ctx) => [
    ...promoBase(ctx, { dots: false }),
    eyebrow(ctx),
    {
      id: tid(ctx, 'p-code'),
      type: 'codePanel',
      code: ctx.copy,
      title: ctx.label,
      fontPx: readDataNum(ctx.data, 'fontPx', P5_DEFAULTS.fontPx, 12, 32),
      lineHeight: 1.55,
      background: '#0D1117',
      radius: 16,
      color: '#D4D4D8',
      accentColor: ctx.accentColor,
      padding: 28,
      scrollSpeed: readDataNum(ctx.data, 'scrollSpeed', P5_DEFAULTS.scrollSpeed, 0, 3),
      box: { x: 44, y: 56, w: 62, h: 62 },
      startFrame: ctx.startFrame + 6,
      durationInFrames: Math.max(12, ctx.durationInFrames - 12),
      fadeFrames: 0,
    },
    {
      id: tid(ctx, 'p-codecopy'),
      type: 'textCard',
      variant: 'title',
      text: `${ctx.label} · 接入`,
      box: { x: 82, y: 40, w: 26, h: 40 },
      plate: 'none',
      startFrame: ctx.startFrame + 16,
      durationInFrames: Math.max(10, ctx.durationInFrames - 24),
      fadeFrames: 6,
    },
  ],
})
