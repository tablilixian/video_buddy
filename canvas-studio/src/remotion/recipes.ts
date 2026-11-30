/**
 * **片型配方（recipe）**：一支片子该有哪些段、每段多长、要什么素材。
 *
 * ## 它解决什么
 *
 * 过去每支片子都从"往空 tracks 里堆"开始：结构靠试、时长靠凑、素材靠边做边找。
 * 会话 #5（187.6 分钟）里这三件事全发生了。recipe 给的是**起点**：
 * 段序列（按权重分时间）+ 每段用哪张卡 + 这段需不需要素材。
 *
 * ## 为什么不是"模板工程"
 *
 * shotcraft 的模板是一支完整 Remotion 工程（含 TSX）。我们的产物是 manifest DSL，
 * 搬不了也不该搬。所以这里只固化**结构**：段 / 权重 / 卡片 / 素材需求。
 * 具体画面由卡片册（`shot-cards.md`）填，配色由主题（`themes.ts`）给。
 *
 * ## 边界
 *
 * - 生成的 tracks 是**合法可渲的最小占位**（每段一张文字卡），不含图片轨 ——
 *   图片必须指向真实素材，占位写不进去（校验会拒）。
 * - 有素材需求的段会在返回里列成 §07 清单片段，让 agent/用户先备齐
 *   （`status:"pending"` 会阻断落地，见 `validateForSeed`）。
 */
import type { StoryboardAssetSource } from '../contracts/storyboard.js'
import { getCard, lookupCardId } from './recipe-cards-all.js'
import type { RecipeData } from './recipe-data.js'

export interface RecipeAssetNeed {
  /** 素材名（写进 §07 的 `name`）。 */
  readonly name: string
  readonly type: 'image' | 'video'
  readonly source: StoryboardAssetSource
  /** 这条素材服务哪一段（段 id）。 */
  readonly segmentId: string
  /** 为什么需要它 / 拿到之后怎么用。 */
  readonly note: string
}

export interface RecipeSegment {
  readonly id: string
  readonly label: string
  /** 用哪张卡（对应 `shot-cards.md` 的编号，给人看）。 */
  readonly card: string
  /** 时长权重（同一 recipe 内归一化到总时长）。 */
  readonly weight: number
  readonly copy: string
  /**
   * D5 / CV-498：结构化参数（键 → 有限数 / 短字符串，或嵌套对象 / 数组）；
   * 透传进卡的 `ctx.data`。演示类配方靠它把双面板参数集 / 拉行折线喂给 DEM·ANA 卡。
   */
  readonly data?: RecipeData
}

export interface Recipe {
  readonly id: string
  readonly title: string
  /** 这套配方适合什么片、有什么注意点。 */
  readonly note: string
  /** 推荐主题（`scaffold_manifest` 的 theme 取值）。 */
  readonly theme: string
  readonly segments: readonly RecipeSegment[]
  readonly assets: readonly RecipeAssetNeed[]
}

export const RECIPES: Readonly<Record<string, Recipe>> = {
  'explainer-cards': {
    id: 'explainer-cards',
    title: '科普图卡（零素材）',
    note: '纯代码绘制，**不需要任何外部素材** —— 适合原理讲解、数据解读、概念拆解。这是最省素材组织成本的一档，超过一半的科普片都能用它。',
    theme: 'cold-tech',
    segments: [
      { id: 'hook', label: '开场提问', card: 'A2 标题逐字', weight: 15, copy: '把观众的问题原样问出来' },
      { id: 'data', label: '数据锚点', card: 'B1 数据卡', weight: 25, copy: '给 2–3 个硬数字建立可信度' },
      { id: 'body', label: '要点展开', card: 'A4 要点逐词', weight: 35, copy: '3–5 条，每条一个动作/因果' },
      { id: 'outro', label: '收尾落版', card: 'A5 收尾落版', weight: 25, copy: '一句结论 + 一个可行动建议' },
    ],
    assets: [],
  },
  'product-walkthrough': {
    id: 'product-walkthrough',
    title: '产品讲解（1 张产品图）',
    note: '左讲解右产品，适合硬件/App 讲解。**只需要 1 张竖构产品图**（最好是干净背景或纯色），其它全靠代码绘制。',
    theme: 'ink-press',
    segments: [
      { id: 'hook', label: '开场定位', card: 'A1 标题遮罩', weight: 15, copy: '一句话说清它解决什么问题' },
      { id: 'showcase', label: '产品亮相', card: 'C2 左右分栏', weight: 30, copy: '左侧讲这屏在做什么，右侧产品图' },
      { id: 'spec', label: '参数对比', card: 'B1 数据卡', weight: 30, copy: '2–3 个关键指标，不要念全表' },
      { id: 'outro', label: '收尾落版', card: 'A5 收尾落版', weight: 25, copy: '价格/上手方式/一句话结论' },
    ],
    assets: [
      {
        name: '产品图（竖构）',
        type: 'image',
        source: 'user',
        segmentId: 'showcase',
        note: '右侧 30–42% 画布宽度，`fit:"contain"` 否则边缘会被裁；如果要"产品图里某块区域填内容"，那是抠图需求，当前没有工具，改用纯色遮罩 + 代码绘制。',
      },
    ],
  },
  'story-arc': {
    id: 'story-arc',
    title: '人物故事（2 张实拍/氛围图）',
    note: '有情绪线的叙事片。**素材成本最高的一档**（每段一张图），排期时先确认素材能否拿到，拿不到就退回 `explainer-cards`。',
    theme: 'warm-ember',
    segments: [
      { id: 'hook', label: '开场悬念', card: 'A2 标题逐字', weight: 12, copy: '先给一个反常细节' },
      { id: 'scene1', label: '场景一', card: 'E1 素材推拉', weight: 30, copy: '时间/地点/人物状态' },
      { id: 'scene2', label: '场景二', card: 'E1 素材推拉', weight: 30, copy: '转折发生的那一刻' },
      { id: 'outro', label: '收尾落版', card: 'A5 收尾落版', weight: 28, copy: '回到开场那个细节，给它新含义' },
    ],
    assets: [
      { name: '场景一图', type: 'image', source: 'user', segmentId: 'scene1', note: '氛围/环境图，`fit:"kenburns"` 会缓慢推进 8%。' },
      { name: '场景二图', type: 'image', source: 'user', segmentId: 'scene2', note: '与场景一有明显色温或构图差异，否则看不出转折。' },
    ],
  },
  'demo-explainer': {
    id: 'demo-explainer',
    title: '演示类科普（6 段 · 双面板类比 · 零素材）',
    note: '物理 / 机制演示片的骨架：**hook 10% / subject 20% / demo 25% / analogy 25% / anchor 12% / outro 8%**。'
      + '适用 **39s+**（39s ÷ 6.5s 屏 = 6 屏，正好容纳 6 段；更短会撞判据 1 的段数上限）。**零素材**。'
      + 'subject 与 demo 用**同一张 DEM1**（两种参数化 = 「演示 → 变体」两拍，靠段 `data` 区分），'
      + 'analogy 用 **ANA1 双面板**（左右同构、参数不同 + 中轴关系式），anchor 用 B1 给硬数字。'
      + '演示参数全走段 `data`（嵌套通道：面板子对象 / keyframes 折线）—— 换题材只改 data，不换卡。',
    theme: 'cold-tech',
    segments: [
      { id: 'hook', label: '开场提问', card: 'A2 标题逐字', weight: 10, copy: '把观众的问题原样问出来' },
      {
        id: 'subject',
        label: '演示主体',
        card: 'DEM1 循环运动演示',
        weight: 20,
        copy: '一句话说清要演示的是什么；caption 写这一刻在看什么',
        data: { path: 'orbit', periodSec: 4, bodies: 1, radius: 16, radiusY: 9 },
      },
      {
        id: 'demo',
        label: '演示变体',
        card: 'DEM1 循环运动演示',
        weight: 25,
        copy: '换一组参数再看一遍 —— 差别就是结论',
        data: { path: 'line', span: 0.3, periodSec: 2.6, arrowLen: 10, count: 100 },
      },
      {
        id: 'analogy',
        label: '类比对照',
        card: 'ANA1 类比分屏（双面板 + 中轴关系式）',
        weight: 25,
        copy: '左右两套参数摆在一屏，中轴写清它们的关系式',
        data: {
          panel: 'orbit',
          ratioText: '',
          accentA: '#4f9cf9',
          accentB: '#e8b04b',
          left: { title: 'A', caption: '参数组 A' },
          right: { title: 'B', caption: '参数组 B' },
        },
      },
      { id: 'anchor', label: '数据锚点', card: 'B1 数据卡', weight: 12, copy: '指标一:数值一；指标二:数值二' },
      { id: 'outro', label: '收尾落版', card: 'A5 收尾落版', weight: 8, copy: '一句结论 + 一个可行动建议' },
    ],
    assets: [],
  },
'product-promo-60s': {
    id: 'product-promo-60s',
    title: '产品宣传片（60s · P 类体裁卡）',
    note: 'RQ-11② 的 P 类体裁骨架：12 段位沿 playsout 复刻的时轴结构（open 0 / t1 150 / hero 204 / metrics 444 / t2 612 / sdk 666 / prism 834 / compute 1002 / catalogue 1170 / audience 1338 / t3 1506 / outro 1560，TOTAL 1800），按权重近似归一。**卡内容 = 设计输入（SB-2：先 3 张样卡 P1/P3/P5 跑判据分布，其余段位先用 A2/B1/E1 兜底，扩卡走注册表）**。素材：partner logo / 产品 UI 截图必须真实（user 通道，SB-5 红线）。',
    theme: 'cold-tech',
    segments: [
      { id: 'open', label: '伙伴墙开场', card: 'P1 伙伴墙开场', weight: 140, copy: '把产品的一句话价值说清' },
      { id: 't1', label: '呼吸字卡', card: 'A2 标题逐字', weight: 54, copy: '承接开场的问题' },
      { id: 'hero', label: '产品亮相', card: 'C2 左右分栏', weight: 240, copy: '主视觉 + 核心卖点' },
      { id: 'metrics', label: '数据卡', card: 'P3 芯片条 + 数据卡', weight: 168, copy: '指标一:数值一;指标二:数值二;指标三:数值三' },
      { id: 't2', label: '转场字卡', card: 'A5 收尾落版', weight: 54, copy: '从数据到能力' },
      { id: 'sdk', label: '代码演示', card: 'P5 代码面板演示', weight: 168, copy: 'const app = create()\napp.use(core())\napp.run()' },
      { id: 'prism', label: '能力拆解', card: 'A4 要点逐词', weight: 168, copy: '能力一；能力二；能力三' },
      { id: 'compute', label: '规模与性能', card: 'B1 数据卡', weight: 168, copy: '规模:数字;吞吐:数字' },
      { id: 'catalogue', label: '目录墙', card: 'E1 素材推拉', weight: 168, copy: '全能力目录一屏' },
      { id: 'audience', label: '人群与场景', card: 'C2 左右分栏', weight: 168, copy: '谁在用、用在哪' },
      { id: 't3', label: '收束字卡', card: 'A2 标题逐字', weight: 54, copy: '一句话收束' },
      { id: 'outro', label: '落版', card: 'A5 收尾落版', weight: 240, copy: '品牌落版 + 行动号召' },
    ],
    assets: [
      {
        name: '伙伴 logo 墙素材（多张，P1 的 partnerLogos 槽位）',
        type: 'image',
        source: 'user',
        segmentId: 'open',
        note: '合作方 logo 必须真实素材（user 通道）；AI 近似重画 = 品牌事故（SB-5）。缺了走 P1 降级（纯标题开场）。',
      },
      {
        name: '产品 UI 截图（hero 的 mainVisual 槽位）',
        type: 'image',
        source: 'user',
        segmentId: 'hero',
        note: '真实页面截图走 RQ-24 采集链自产（scripts/page-capture/）—— 它是 user 通道里产品自己能解决的那部分。',
      },
      // CV-496（3.2-2）：audience（C2·mainVisual）与 catalogue（E1·scene）也吃图槽 ——
      // 此前不声明 ⇒ pending 拦不住、判据 2 不数它们（真机验收 T13 实证）。补齐后
      // 判据 2 的素材口径变为 4 条（验收输入要相应给 assetCount ≥ 4）。
      {
        name: '人群与场景图（audience 的 mainVisual 槽位）',
        type: 'image',
        source: 'user',
        segmentId: 'audience',
        note: '「谁在用、用在哪」的一张场景/人群图；真实素材或自产截图均可，缺了走 C2 降级色块。',
      },
      {
        name: '目录墙素材（catalogue 的 scene 槽位）',
        type: 'image',
        source: 'user',
        segmentId: 'catalogue',
        note: '「全能力目录一屏」的素材图（UI 截图可复用 hero 的采集链产物），缺了走 E1 降级。',
      },
    ],
  },
}

export interface RecipePlanInput {
  readonly title: string
  readonly totalFrames: number
  readonly recipe: Recipe
  /**
   * RQ-10（REQ-038）：素材槽位表（segmentId → slot → 同源 URL）。
   * 卡生成器经 `ctx.assetSrc(slot)` 取用；未给（或槽位缺）⇒ 生成器落降级版式。
   */
  readonly assetSlots?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** RQ-10：卡生成器的强调色（缺省 #4f9cf9）。 */
  readonly accentColor?: string
  /** D5：合成帧率（缺省 30）——卡把「秒」换算成帧的依据（如 ORB1 的 periodSec）。 */
  readonly fps?: number
}

export interface RecipePlan {
  readonly tracks: readonly Record<string, unknown>[]
  /** 段的时间轴（人读，也给 agent 对照）。 */
  readonly timeline: readonly { id: string; label: string; card: string; startFrame: number; durationInFrames: number }[]
}

/**
 * 按权重把总时长切给各段，并生成段轨。
 *
 * RQ-10（REQ-038）接线：`segment.card` 查 `recipe-cards.ts` 注册表 ——
 * 已注册卡走**生成器**（完整版式，多轨）；未注册卡**回落占位文字卡**
 *（下面的原实现，老 manifest 逐像素不变 —— RQ-10 验收 1 的回落路径）。
 *
 * 时间轴算法刻意简单：前 n-1 段向下取整，余数全给最后一段 —— 保证
 * `Σ = totalFrames`（时长自洽是硬约束，差一帧都会被打回）。
 */
export function planRecipe(input: RecipePlanInput): RecipePlan {
  const { recipe, totalFrames } = input
  const totalWeight = recipe.segments.reduce((sum, segment) => sum + Math.max(0, segment.weight), 0) || 1
  const timeline: { id: string; label: string; card: string; startFrame: number; durationInFrames: number }[] = []
  let cursor = 0
  recipe.segments.forEach((segment, index) => {
    const isLast = index === recipe.segments.length - 1
    const span = isLast
      ? Math.max(1, totalFrames - cursor)
      : Math.max(1, Math.round((Math.max(0, segment.weight) / totalWeight) * totalFrames))
    timeline.push({
      id: segment.id,
      label: segment.label,
      card: segment.card,
      startFrame: cursor,
      durationInFrames: span,
    })
    cursor += span
  })

  const assetSlots = input.assetSlots ?? {}
  const accentColor = input.accentColor ?? '#4f9cf9'
  const tracks: Record<string, unknown>[] = [
    {
      id: 'bg',
      type: 'shape',
      shape: 'gradient',
      color: '#111827',
      box: { x: 50, y: 50, w: 100, h: 100 },
      startFrame: 0,
      durationInFrames: totalFrames,
      fadeFrames: 0,
    },
    ...recipe.segments.flatMap((segment, index) => {
      const slot = timeline[index] as RecipePlan['timeline'][number]
      // RQ-10：查卡注册表 —— 命中走生成器（完整版式），未命中回落占位轨。
      const cardId = lookupCardId(segment.card)
      const card = cardId === null ? undefined : getCard(cardId)
      if (card !== undefined) {
        const slots = assetSlots[segment.id] ?? {}
        return card.generate({
          segmentId: segment.id,
          label: segment.label,
          copy: segment.copy,
          startFrame: slot.startFrame,
          durationInFrames: slot.durationInFrames,
          index,
          sectionCount: recipe.segments.length,
          assetSrc: (name: string) => slots[name],
          accentColor,
          // D5：配方段的结构化数值直通卡（演示卡读物理量，不 parse copy）。
          ...(segment.data === undefined ? {} : { data: segment.data }),
          fps: input.fps ?? 30,
        })
      }
      // 占位用 `subtitle` variant：它自带压暗与底边定位，不会盖住后面要加的视觉主体。
      return [{
        id: `seg-${segment.id}`,
        type: 'textCard',
        variant: 'subtitle',
        text: `【${segment.label}】${segment.copy}`,
        startFrame: slot.startFrame,
        durationInFrames: slot.durationInFrames,
        fadeFrames: 0,
      }]
    }),
  ]

  return { tracks, timeline }
}

/** 把配方的素材需求渲染成可直接填进 §07 的 JSON（`pending` ⇒ 会阻断落地）。 */
/**
 * 配方素材 → §07 条目映射（CV-496 单一事实源：`recipeAssetsJson` 回执与 seed 编译器
 * 共用同一份 —— 此前回执是老映射（neededBy 恒 `[]`、note 不截断），seed 里是修好的
 * 映射，两套口径并存会让「回执备料清单」与「落地拦截清单」对不上）。
 *
 * `neededBy` 指向本配方批次的对应 shot（`S<n>-Sh1`，按段序号铸 —— 与 seed 的 §04 同一
 * 铸法）；note 截断到 80 字（防整段 note 变清单名）。
 */
export function recipeAssetSeedEntries(recipe: Recipe) {
  return recipe.assets.map((asset) => {
    const note = asset.note.length > 80 ? `${asset.note.slice(0, 79)}…` : asset.note
    // neededBy 的目标 = 该素材声明所在段对应的 shot id（段序号铸 S<n>，与 §04 同源）。
    const shotIndex = recipe.segments.findIndex((segment) => segment.id === asset.segmentId)
    return {
      name: `${note}（${asset.name}）`,
      type: asset.type,
      status: 'pending' as const,
      ref: { kind: 'file' as const, id: '' },
      neededBy: shotIndex < 0 ? [] : [`S${String(shotIndex + 1)}-Sh1`],
      source: asset.source,
    }
  })
}

export function recipeAssetsJson(recipe: Recipe): string {
  if (recipe.assets.length === 0) return '（这套配方不需要外部素材）'
  return JSON.stringify({ assets: recipeAssetSeedEntries(recipe) }, null, 2)
}
