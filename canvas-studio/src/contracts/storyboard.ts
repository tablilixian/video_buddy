/**
 * REQ-022（CV-293）· `storyboard.json` 的 wire 契约 —— 类型 + 宽松归一化 + `validateForSeed`。
 *
 * 这是「拍摄定稿」阶段产物（storyboard）与画布（canvas）之间唯一的**数据形状事实源**，
 * 设计与字段口径见 `docs/plans/REQ-022-storyboard数据契约.md`（v2.0 定稿）§4/§7.1。
 *
 * ## 三条纪律
 *
 * 1. **storyboard.json 与 canvas.json 同级、独立文件**（`join(dirOf(projectId),'storyboard.json')`）。
 *    它是用户创作资产的 SSOT，读损坏时**显式报错 + `.corrupt` 备份，绝不静默重置**
 *    （与 canvas.json 的「降级空文档」刻意不同）。
 * 2. **本文件只放纯类型与纯函数**：无 IO、无 React、无 cordis —— 与 `contracts/project.ts`
 *    同款（两侧（Host / 浏览器）都能 import，构建期擦除）。落盘与串行队列在
 *    `storyboard-store.ts`。
 * 3. **`validateForSeed` 是唯一完成度判据**（纯函数、全入口共用一份）：blocker 缺一不让落地，
 *    warning 只进确认清单放行。任何新的「能不能落地」判断都必须长在这里，不得旁开第二份。
 *
 * ## 与契约的对应
 *
 * - §4.2 `sections` 九节 → `StoryboardSections`（语义 ID 一次铸造、永不复用）。
 * - §4.3 必填底线 → `validateForSeed` 的 blocker 表。
 * - §4.4 `versions`：全量快照 + `final` 冻结 + `sourceVersion` 审计。
 * - §4.5/§4.6 `bindings` / `actuals`：**版本快照之外**，不进 diff、不进 seed 投影。
 */

/** 当前 schema 版本（写入时固定，读取时只做容忍性检查）。 */
import {
  densityLandingBlockers,
  knowledgeDensityReport,
  type KnowledgeDensityInput,
  type KnowledgeDensityReport,
} from './storyboard-density.js'
import { durationWarningsForStoryboard, resolveDurationPolicy } from '../duration-policy.js'

export const STORYBOARD_SCHEMA_VERSION = 2

/** 全片 shot 上限（样板上限口径，契约 §4.2）。超限只告警不阻断——它是预算提示，不是合法性。 */
export const STORYBOARD_MAX_SHOTS = 15

/** 落地偏差容忍度：Σ shot 时长与 `meta.targetDuration` 相对偏差超过此值即告警（契约 §7.1）。 */
export const STORYBOARD_DURATION_TOLERANCE = 0.1

/** Q4：机制镜关键词（最小集）—— 缺验收要素时点名，避免「看不懂也算过」。 */
const MECHANISM_VISUAL_HINTS = ['齿轮', '日晷', '滴漏', '水位', '电路', '摆', '轨道'] as const

// ────────────────────────────── sections 各节 ──────────────────────────────

/** §01 事实核验状态；`pending` 的条目在 seed 时被显式丢弃（契约 §7.4）。 */
export type StoryboardFactStatus = 'verified' | 'pending'

/** §01 一条事实锚点（搜索核实所得，必须带来源）。 */
export interface StoryboardFact {
  readonly claim: string
  readonly source: string
  readonly status: StoryboardFactStatus
}

/** §02 视觉规范的一个 token（= Look 卡前置）。 */
export interface StoryboardVisualToken {
  readonly k: string
  readonly v: string
}

/** §03 一句旁白（**只写一次**，分镜/shot 引用句号）。 */
export interface StoryboardNarrationLine {
  readonly id: string
  readonly text: string
  readonly duration: number
  readonly shotRef?: string
  /** 2026-12-22：`duration` 是否为 TTS 实测写回值（audio-first 写回时标 true；缺省 = 估算/手写）。 */
  readonly measured?: boolean
}

/**
 * §04 一个 shot 的**分段拍法**（CV-510：一镜多段拼接）。
 *
 * 场景：故事板阶段一条 shot 定 10s，实际拍摄发现单段生成不够，改由两段 9s
 * 首尾相接构成同一镜。段仍是这一镜的一部分——故事板只有一条 shot、画布只有
 * 一张分镜卡，只有产线上有多段视频节点。
 *
 * - `index` 从 0 起、必须连续无重复；段序即成片拼接序，不依赖生成时间。
 * - `duration` 是该段目标时长（秒）；单段受生成侧上限约束（当前 15s）。
 * - 缺省（数组不存在）= 单段镜，行为与存量逐字段一致。
 */
export interface StoryboardSegment {
  readonly index: number
  readonly duration: number
  readonly note?: string
}

/** §04 一个 shot（一次连续画面）。`backup` 标记备份拍，单条重出不牵连。 */
export interface StoryboardShot {
  readonly id: string
  readonly duration: number
  /** 一镜多段拼接；缺省 = 单段。段时长之和才是本镜真实银幕时长。 */
  readonly segments?: readonly StoryboardSegment[]
  readonly frames: number
  readonly camera: string
  readonly visual: string
  readonly audio: string
  readonly narrationRef?: string
  readonly promptEn?: string
  /**
   * O-11：本镜**是否呈现面部**（缺省 true）。
   *
   * 手部微距 / 背影 / 空镜写 `false` 后，`qc_shot` 会自动关掉「外貌（脸型/发型/发色）」
   * 这一组核对项 —— 否则质检员会拿别的镜的语汇判它 FAIL（真机实测：手部微距被判
   * 「未呈现面部与发型」「与期望的中长焦中景交替、固定机位不符」，那是**另一镜**的描述）。
   */
  readonly facesVisible?: boolean
  /**
   * 本镜效果图引用（历史通道：`image_generate` 的 `storyboardRef=<shot id>` 由 Host 回写）。
   * 2026-10-22 起该通道停用 —— 落地前绑镜出图被门禁拦、落地后不再回写（见
   * `host-tools.ts` 的 `attachImageToStoryboard`）；字段保留用于读存量数据与渲染。
   * 只存引用不存副本；渲染层按画布节点解析出缩略图。agent 手写 storyboard 段时仍可显式给。
   */
  readonly refImage?: StoryboardAssetRef
  readonly backup: boolean
  /**
   * Q4：本镜**验收要素** —— 出片前写、出片后逐项对照（观众必须看见什么 / 几何是否成立）。
   *
   * 1–6 条、每条 ≤80 字；缺省 = 没写（不阻断存量项目）。归一化只收非空字符串、
   * 去重后截断，避免脏数据把故事板撑坏。意图卡 12 字段上限不为它让路。
   */
  readonly acceptance?: readonly string[]
  /**
   * CV-526：生成路线长镜头（>10s）的**理由**（单一连续运镜、不切镜等）。
   * 只在 duration > 10s 且生成路线时校验提示；代码路线不要求。
   */
  readonly longShotReason?: string
  /**
   * 2026-12-22（audio-first 翻转闭环）：本镜旁白 TTS **实测总时长**（秒，同镜多段求和）。
   * 唯一写入方：`applyNarrationDurationWriteback`（代码路线 audio-first）。存在即表示镜长已由
   * 实测 + 尾长锁定 —— `write_storyboard patch` / `web_write_shot_html` 显式 shotSeconds
   * 不得把镜长改回去（只对存在实测值的镜强制）。
   */
  readonly narrationMeasuredSec?: number
}

/** §04 一个分镜（叙事单元，含 ≥1 shot）。 */
export interface StoryboardScene {
  readonly id: string
  readonly title: string
  readonly shots: readonly StoryboardShot[]
}

/** §05 角色的人读描述 —— **只上 storyboard.html，不上画布**（req3「干净落地」）。 */
export interface StoryboardCharacterProfile {
  readonly temperament: string
  readonly face: string
  readonly costume: string
}

/** §05 角色配色。 */
export interface StoryboardCharacterPalette {
  readonly base: string
  readonly accent: string
}

/** §05 角色的机读生成锚点 —— 落画布、可改可回写（L 类）。 */
export interface StoryboardCharacterGen {
  readonly lockedPrompt: string
  readonly negativePrompt: string
}

/** §05 一个角色（`profile` 人读 / `gen` 机读分离）。 */
export interface StoryboardCharacter {
  readonly id: string
  readonly label: string
  readonly name: string
  readonly tags: readonly string[]
  readonly profile: StoryboardCharacterProfile
  readonly palette: StoryboardCharacterPalette
  readonly appearsIn: readonly string[]
  readonly gen: StoryboardCharacterGen
}

/** §06 BGM 参数（预算表，不是「配个 BGM」）。 */
export interface StoryboardBgm {
  readonly bpm: number
  readonly lufs: number
  readonly sidechain: string
}

/** §06 声音设计。 */
export interface StoryboardSound {
  readonly bgm: StoryboardBgm
  readonly sfx: readonly string[]
}

/** §07 素材类型。 */
export type StoryboardAssetType = 'text' | 'image' | 'video' | 'audio'

/**
 * §07 素材就绪状态。
 *
 * `waived` = **明确放弃**（这个素材不要了 / 用别的方式表达）。它既不算 ready 也不算
 * pending —— 加这个值是为了给「素材凑不齐」留一**条可执行的出路**：否则门禁一旦把
 * pending 当阻断项，用户就是被永久卡在落地前（这正是 CV-367 里「不豁免存量」学到的教训：
 * 拦截必须配出路，否则等于功能不可用）。
 */
export type StoryboardAssetStatus = 'ready' | 'pending' | 'waived'

/** §07 素材来源（决定"去哪里拿"，减少每次临时找）。 */
export type StoryboardAssetSource = 'generated' | 'user' | 'library' | 'stock'

/** §07 素材引用（**只存引用不存副本**；seed 不造新节点，只校验引用）。 */
export interface StoryboardAssetRef {
  readonly kind: 'canvasNode' | 'file'
  readonly id: string
}

/** §07 一条素材清单项。 */
export interface StoryboardAsset {
  readonly name: string
  readonly type: StoryboardAssetType
  readonly status: StoryboardAssetStatus
  readonly ref: StoryboardAssetRef
  /**
   * 这条素材服务于哪些 shot（语义 ID）。空 = 全片通用（背景/主题图）。
   *
   * 为什么要有它：没有归属的清单只能回答"还差几张图"，回答不了"哪个镜头拍不了" ——
   * 而后者才是"素材没备齐就不能落地"这条门禁真正要拦的东西。
   */
  readonly neededBy: readonly string[]
  /** 去哪儿拿（自产 / 用户给 / 资产库 / 外部素材）。缺省 `generated`。 */
  readonly source: StoryboardAssetSource
}

/** `sections` 九节（规划内容，**进入版本快照**）。 */
export interface StoryboardSections {
  readonly '00_creative': {
    readonly brief: string
    /** 看完记住哪一件事（知识型信息骨架）。 */
    readonly memoryPoint?: string
    /** 结构模板（T1–T6，见 `structure-patterns.md`）。 */
    readonly structure?: string
    /** 要点清单（3±2 条；≤15s 至少 2 条）。 */
    readonly keyPoints?: readonly string[]
  }
  readonly '01_facts': { readonly facts: readonly StoryboardFact[] }
  readonly '02_visual': {
    readonly tokens: readonly StoryboardVisualToken[]
    /**
     * 基调样张引用（②-2 确认的那张）。
     *
     * 两条回写通道：`image_generate storyboardRef='look'` 显式挂（重出样张唯一路径）；
     * CV-306 起再加一条**兜底** —— 故事板已建、还没分镜（`§04 scenes.length === 0`）、
     * 本图未绑镜、且这里尚为空时由 Host 自动挂上（见 `host-tools.autoAttachLookSample`）。
     * 自动通道**永不覆盖**已有值。
     */
    readonly lookRef?: StoryboardAssetRef
  }
  readonly '03_narration': { readonly lines: readonly StoryboardNarrationLine[] }
  readonly '04_storyboard': { readonly scenes: readonly StoryboardScene[] }
  readonly '05_characters': readonly StoryboardCharacter[]
  readonly '06_sound': StoryboardSound
  readonly '07_assets': readonly StoryboardAsset[]
  readonly '08_constraints': readonly string[]
}

// ───────────────────────── 版本 / 关联 / 实况（快照之外） ─────────────────────────

/**
 * 版本是怎么产生的 —— UI 据此区分「机器打点」与「用户自己存的那版」。
 * `auto` 只出现在三个时刻：首稿 / 回退前 / 落地固化。
 */
export type StoryboardVersionKind = 'auto' | 'manual'

/** 一个历史版本（**全量快照**，非 delta：体量小、`render(version)` 与 diff 最省事）。 */
export interface StoryboardVersion {
  readonly version: string
  readonly kind: StoryboardVersionKind
  /** 人读名。用户存档时可自定义（`rename` 接口），否则给默认名。 */
  readonly label: string
  /** 可选备注（用户存档时写「这版是什么」）。 */
  readonly note?: string
  readonly createdAt: number
  /** 父版本号；首稿为 `null`。用于 UI 画版本链。 */
  readonly parent: string | null
  readonly snapshot: StoryboardSections
}

/**
 * 版本仓库。
 *
 * 与「活副本」的关系：活副本是顶层 `sections`（持续变），本结构只记**里程碑**。
 * `write_storyboard` 的整体重写**不产生版本** —— 否则「分次写」会刷出满屏机械命名的
 * 版本，把里程碑列表淹掉。打点只发生在四个时刻（首稿 / 用户存档 / 回退前 / 落地固化）。
 */
export interface StoryboardVersions {
  /** 单调计数器：下一个版本号是 `v{seq+1}`。**只增不减**（不提供删除版本的能力）。 */
  readonly seq: number
  /** 活副本派生自哪一版；`null` = 尚无版本（还没首稿）。 */
  readonly baseline: string | null
  readonly history: readonly StoryboardVersion[]
}

/**
 * 落地产物 —— **不是「一个版本」**，所以刻意不放在 `versions` 里：
 * 它是 seed 的输入 + 来源审计，落地即冻结、生命周期与版本历史完全不同。
 */
export interface StoryboardLanded {
  readonly at: number
  /** 落的是哪一版（`"v3"`）；活副本直接落地时记 `"live"`。 */
  readonly sourceVersion: string
  readonly sections: StoryboardSections
  /**
   * CV-510：落地后的局部修订记录（**原 sections 快照不动**，追加此处可回溯）。
   * 缺省 = 从未修订；每条记修订时刻、目标 shot 与人读摘要。
   */
  readonly amendments?: readonly StoryboardAmendment[]
}

/** CV-510：一次落地后局部修订的留痕（审计用，不是新的落地）。 */
export interface StoryboardAmendment {
  readonly at: number
  readonly shotId: string
  readonly lines: readonly string[]
}

/** 语义 ID ↔ 画布 UUID 的反查项（`bindings` 块，**版本快照之外**）。 */
export interface StoryboardBinding {
  readonly canvasNodeId?: string
  readonly canvasAssetId?: string
  readonly seededFrom?: string
}

/** A 类实况里的质检结论镜像（`qc_shot` 落盘时双写）。 */
export interface StoryboardQc {
  readonly verdict: string
}

/** A 类实况（`actuals` 块，**版本快照之外**，永不触碰 `sections`）。 */
export interface StoryboardActual {
  readonly actualDuration?: number
  readonly qc?: StoryboardQc
  readonly framingNote?: string
}

/** 顶层元信息（参数条的量化对齐来源）。 */
export interface StoryboardMeta {
  readonly genre: string
  readonly targetDuration: number
  readonly aspect: string
  readonly audience?: string
  /**
   * 2026-12-22：用户**显式要求严格时长**（按稿控时长）时置 `true`。
   * 缺省/false = audio-first（代码路线镜长随旁白实测走）；true = 退回旧的
   * `durationAuthority:'planned'` 口径（旁白按镜长控字数，超窗提示/拒收）。生成路线恒为 planned。
   */
  readonly strictDuration?: boolean
}

/** `storyboard.json` 顶层文档。 */
export interface StoryboardDocument {
  readonly schemaVersion: number
  /**
   * REQ-042 阶段 3（CV-516）：活副本的**单调写序号**（每次写盘 +1，与
   * `versions.baseline` 无关 —— 分次写不产生版本，光靠版本号比不出冲突）。
   * agent 写回时带 `baseRevision`，磁盘值不一致即拒绝合并、要求重读。
   * 存量文件无此键 ⇒ 读宽容作 0，写升级由存储层统一打点。
   */
  readonly revision?: number
  readonly projectId: string
  readonly title: string
  readonly meta: StoryboardMeta
  readonly sections: StoryboardSections
  readonly versions: StoryboardVersions
  /** 落地产物；`null` = 尚未落地（未落地前可反复改活副本）。 */
  readonly landed: StoryboardLanded | null
  readonly bindings: Readonly<Record<string, StoryboardBinding>>
  readonly actuals: Readonly<Record<string, StoryboardActual>>
}

// ────────────────────────────── 默认构造 ──────────────────────────────

/** 空 `sections`（新建 storyboard 的起点；各节都给出合法空值，避免读侧到处判 undefined）。 */
export function emptyStoryboardSections(): StoryboardSections {
  return {
    '00_creative': { brief: '' },
    '01_facts': { facts: [] },
    '02_visual': { tokens: [] },
    '03_narration': { lines: [] },
    '04_storyboard': { scenes: [] },
    '05_characters': [],
    '06_sound': { bgm: { bpm: 0, lufs: 0, sidechain: '' }, sfx: [] },
    '07_assets': [],
    '08_constraints': [],
  }
}

/**
 * 新建一份 storyboard 文档（首稿）。
 *
 * 首稿即自动 checkpoint v1（契约 §5）：`versions.history` 只放一条 v1，`current='v1'`，
 * `final` 为空（尚未落地）。`bindings` / `actuals` 此刻都是空块 —— 它们要等 seed 才被写。
 */
export function createStoryboard(input: {
  readonly projectId: string
  readonly title: string
  readonly meta: StoryboardMeta
  readonly sections: StoryboardSections
  readonly now?: number
}): StoryboardDocument {
  const now = input.now ?? Date.now()
  return {
    schemaVersion: STORYBOARD_SCHEMA_VERSION,
    // 存储层写盘时统一 +1 ⇒ 首稿落盘后 revision=1。
    revision: 0,
    projectId: input.projectId,
    title: input.title,
    meta: input.meta,
    sections: input.sections,
    versions: {
      seq: 1,
      baseline: 'v1',
      history: [{ version: 'v1', kind: 'auto', label: '初稿', createdAt: now, parent: null, snapshot: input.sections }],
    },
    landed: null,
    bindings: {},
    actuals: {},
  }
}

// ────────────────────────────── 分节合并（CV-296：分次写不再冲掉前笔） ──────────────────────────────

/** 九个分节键（顺序即节序；与渲染 tab、归一化共用同一顺序）。 */
export const STORYBOARD_SECTION_KEYS = [
  '00_creative',
  '01_facts',
  '02_visual',
  '03_narration',
  '04_storyboard',
  '05_characters',
  '06_sound',
  '07_assets',
  '08_constraints',
] as const

/** `write_storyboard` 的分节入参：键 = 工具参数名，值 = 已 JSON.parse 的内容；`undefined` = 本次未传。 */
export type StoryboardWriteInput = {
  readonly title?: unknown
  readonly meta?: unknown
} & Partial<Record<(typeof STORYBOARD_SECTION_KEYS)[number], unknown>>

/**
 * `§02.lookRef` / `§04.shots[].refImage` 是**挂图通道的产物引用** —— 唯一写入方是
 * `attachStoryboardImage`（agent 经 `image_generate` 的 `storyboardRef` 触发；2026-10-22
 * 起只有 `'look'` 形态生效，shot id 形态被门禁 / 降级关闭），
 * 它们的值 agent 手里没有，因此「传了 = 替换该节」这条节级语义**不能套在它们头上**。
 *
 * 实证事故（2026-10-12「下雨天」项目）：18:02 出基调样张 → Host 自动挂 `lookRef`
 * （覆盖层已能看到图）→ 18:04 agent 写 `visual` 时只带 5 条 tokens → 整节替换 ⇒
 * 样张从故事板上消失。全量扫描 9 个项目，**8 个中招**（唯一没中的那个还没写分镜）。
 * `§04` 的逐镜效果图 `refImage` 与 tokens 同节，同理会因重传 `storyboard` 而丢。
 *
 * 三值语义（与「清空某一节必须显式传空内容」同族）：
 * - **键缺失** → 保留现值；
 * - **显式 `null`** → 清空（`normalizeAssetRef` / `normalizeShot` 把 `null` 归一成「没有」）；
 * - **给引用对象** → 覆盖（纠错通道：agent 可用工具回执里给出的画布节点 id 重贴）。
 */
function keepLookRef(incoming: unknown, current: unknown): unknown {
  if (!isRecord(incoming)) return incoming
  if (isRecord(current) && incoming.lookRef === undefined && current.lookRef !== undefined) {
    return { ...incoming, lookRef: current.lookRef }
  }
  return incoming
}

/** 从现值 `§04` 里收集「shot id → 效果图引用」（id 是契约里的稳定主键，一铸永不复用）。 */
function shotRefImagesOf(section: unknown): Map<string, unknown> {
  const index = new Map<string, unknown>()
  if (!isRecord(section) || !Array.isArray(section.scenes)) return index
  for (const scene of section.scenes) {
    if (!isRecord(scene) || !Array.isArray(scene.shots)) continue
    for (const shot of scene.shots) {
      if (!isRecord(shot)) continue
      const id = str(shot.id)
      if (id !== '' && shot.refImage !== undefined) index.set(id, shot.refImage)
    }
  }
  return index
}

/** 逐镜效果图按 shot id 保留：同 id 且本次没给 `refImage` 时继承现值；镜被删则不复活。 */
function keepShotRefImages(incoming: unknown, current: unknown): unknown {
  if (!isRecord(incoming) || !Array.isArray(incoming.scenes)) return incoming
  const prev = shotRefImagesOf(current)
  if (prev.size === 0) return incoming
  return {
    ...incoming,
    scenes: incoming.scenes.map((scene) => {
      if (!isRecord(scene) || !Array.isArray(scene.shots)) return scene
      return {
        ...scene,
        shots: scene.shots.map((shot) => {
          if (!isRecord(shot) || shot.refImage !== undefined) return shot
          const kept = prev.get(str(shot.id))
          return kept === undefined ? shot : { ...shot, refImage: kept }
        }),
      }
    }),
  }
}

/** 按节分派引用保留（九节里只有 §02 / §04 / §07 含 Host 独占的引用或登记）。 */
function keepHostRefs(key: string, incoming: unknown, current: unknown): unknown {
  if (key === '02_visual') return keepLookRef(incoming, current)
  if (key === '04_storyboard') return keepShotRefImages(incoming, current)
  if (key === '07_assets') return keepUserAssets(incoming, current)
  return incoming
}

/** §07 用户登记条目的匹配键（name + ref 唯一确定一条；ref 缺失的脏数据不保护）。 */
function userAssetKey(asset: unknown): string | null {
  if (!isRecord(asset) || asset.source !== 'user') return null
  const name = typeof asset.name === 'string' ? asset.name : ''
  const ref = isRecord(asset.ref) ? asset.ref : undefined
  const id = typeof ref?.id === 'string' ? ref.id : ''
  const kind = typeof ref?.kind === 'string' ? ref.kind : ''
  return name === '' || id === '' || kind === '' ? null : `${name}\u241F${kind}:${id}`
}

/**
 * §07 用户参考登记保护（CV-459）：`source:"user"` 的条目（Host 在「开始创作 / 落画布」
 * 时确定性登记，见 `register-user-refs` 路由；或 agent 按纪律补登的口述参考）**不归
 * agent 管** —— agent 重传 `assets` 段（节级替换语义）不得把它们冲掉，否则用户参考
 * 又一次「登记了也会消失」（CV-309 lookRef 同款病灶，登记链路里不允许再留概率性环节）。
 *
 * 口径：agent 写的条目里已有同键（name + ref）的 → 不重复补；没提到的 user 条目 →
 * 追加保留（**含显式清空**：`"[]"` 清不掉 user 条目）。agent 无法移除用户参考 ——
 * 移除是 Host / 用户的操作（本期未做 UI，账实漂移由 CV-408 失效对账兜底）。
 * 非条目级影响：agent 自己新增 / 更新的非 user 条目照常按节级替换语义走。
 */
function keepUserAssets(incoming: unknown, current: unknown): unknown {
  if (!Array.isArray(incoming)) return incoming
  if (!Array.isArray(current)) return incoming
  const incomingKeys = new Set<string>()
  for (const asset of incoming) {
    const key = userAssetKey(asset)
    if (key !== null) incomingKeys.add(key)
  }
  const kept = current.filter((asset) => {
    const key = userAssetKey(asset)
    return key !== null && !incomingKeys.has(key)
  })
  return kept.length === 0 ? incoming : [...incoming, ...kept]
}

/**
 * 分节合并（纯函数）：**没传 = 保留现值；传了 = 替换该节**。
 *
 * 修复的语义缺陷：此前每次调用都整体替换 `sections`，而 skill 又叫模型「分次写」
 * （第一笔 meta+creative+visual、第二笔 storyboard……）—— 后一笔会把没传的节
 * **静默清空**（实证：射雕项目 v1 已填 §00，落地前固化版里被冲掉）。
 * 合并语义下「分次写」真正成立；「整体重写」= 九节全传；显式清空 = 传空内容
 * （`"[]"` / `{"brief":""}`），空串参数仍在工具层被拒，不会误清。
 *
 * **节级之上再补一层字段级保留（CV-309）**：传了的节里，Host 独占的引用字段
 * （`lookRef` / `refImage`）仍按 `keepHostRefs` 的语义处理 —— 见上一个注释块。
 *
 * `current === undefined`（首稿）时缺省节给 `undefined`，交给 `normalizeStoryboard`
 * 归一化成合法空值 —— 与旧首稿行为一致。
 */
export function mergeStoryboardWrite(
  current: Pick<StoryboardDocument, 'title' | 'meta' | 'sections'> | undefined,
  input: StoryboardWriteInput,
): { title: unknown; meta: unknown; sections: Record<string, unknown> } {
  const sections: Record<string, unknown> = {}
  for (const key of STORYBOARD_SECTION_KEYS) {
    sections[key] = input[key] === undefined
      ? current?.sections[key]
      : keepHostRefs(key, input[key], current?.sections[key])
  }
  return {
    title: input.title !== undefined ? input.title : current?.title,
    meta: input.meta !== undefined ? input.meta : current?.meta,
    sections,
  }
}

// ────────────────────────────── 效果图回写（纯函数） ──────────────────────────────

/** 回写结果：改后的 sections + 命中语义（调用方据此给 agent 不同的回执文案）。 */
export interface AttachImageResult {
  readonly sections: StoryboardSections
  /** `'shot'` = 挂到了某 shot 的 refImage；`'look'` = 挂到了 §02 的 lookRef；`'miss'` = 没找到目标。 */
  readonly hit: 'shot' | 'look' | 'miss'
}

/**
 * 把一张生成图的画布节点引用挂进 sections（纯函数，不 IO）。
 *
 * `storyboardRef` 两种形态：
 * - 语义 shot id（`S1-Sh1`）→ 挂到该 shot 的 `refImage`（同 shot 重出图时后者覆盖前者）；
 *   **2026-10-22 起调用方已不再走到这里**（落地前被门禁拦、落地后降级为附注），
 *   保留分支只为读旧路径 / 直接调用此纯函数的测试；
 * - `'look'` → 挂到 §02 视觉规范的 `lookRef`（基调样张不属某一镜，挂基调层）。
 *
 * 没找到目标返回原 sections + `miss` —— 调用方降级为提示文本，绝不抛错
 * （生成已完成，回写失败不该让整次工具调用失败）。
 */
export function attachStoryboardImage(
  sections: StoryboardSections,
  storyboardRef: string,
  image: StoryboardAssetRef,
): AttachImageResult {
  const ref = storyboardRef.trim()
  if (ref === '') return { sections, hit: 'miss' }
  if (ref === 'look') {
    return {
      sections: { ...sections, '02_visual': { ...sections['02_visual'], lookRef: image } },
      hit: 'look',
    }
  }
  let found = false
  const scenes = sections['04_storyboard'].scenes.map((scene) => ({
    ...scene,
    shots: scene.shots.map((shot) => {
      if (shot.id !== ref) return shot
      found = true
      return { ...shot, refImage: image }
    }),
  }))
  if (!found) return { sections, hit: 'miss' }
  return { sections: { ...sections, '04_storyboard': { scenes } }, hit: 'shot' }
}

/**
 * CV-306：基调样张**自动兜底挂载**的判据（纯函数，与 IO 分离以便逐格单测）。
 *
 * 三条**全中**才为真（宁可漏挂，不可误挂）：
 * 1. `shotBound === false` —— 本图未绑分镜；
 * 2. `§04_storyboard.scenes` 为空 —— 还没有分镜；定妆照与逐镜关键帧都要等分镜存在
 *    才可能产出，所以此刻的未绑镜图只可能是澄清 ②-2 的基调样张；
 * 3. `§02_visual.lookRef` 尚为空 —— 已有样张时**不自动覆盖**（「换一批」重出样张
 *    必须由 agent 显式传 `storyboardRef='look'`，否则会把用户已确认的那张悄悄换掉）。
 *
 * 唯一实现在此：`host-tools.autoAttachLookSample` 的闸门与写前复查都调它。
 */
export function shouldAutoAttachLook(sections: StoryboardSections, shotBound: boolean): boolean {
  return !shotBound
    && sections['04_storyboard'].scenes.length === 0
    && sections['02_visual'].lookRef === undefined
}

// ────────────────────────────── 宽松归一化 ──────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** 取字符串字段；非字符串或缺失 → 空串（storyboard 是创作资产，宁可留空让 blocker 说话，也不猜值）。 */
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 取字符串数组；逐项 String 化，非数组 → 空数组。 */
const strList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((item) => (typeof item === 'string' ? item : String(item))) : []

/** 取有限数字；非法 → 0。 */
const num = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

/**
 * 取枚举值；不在允许集合内 → `fallback`。
 *
 * 泛型收口到字面量联合，避免调用方拿到 `string` 后再各自断言。
 */
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function normalizeFact(value: unknown): StoryboardFact {
  const record = isRecord(value) ? value : {}
  return {
    claim: str(record.claim),
    source: str(record.source),
    status: oneOf(record.status, ['verified', 'pending'] as const, 'pending'),
  }
}

function normalizeNarrationLine(value: unknown): StoryboardNarrationLine {
  const record = isRecord(value) ? value : {}
  const shotRef = str(record.shotRef)
  return {
    id: str(record.id),
    text: str(record.text),
    duration: num(record.duration),
    ...(shotRef === '' ? {} : { shotRef }),
    ...(record.measured === true ? { measured: true } : {}),
  }
}

function normalizeAssetRef(value: unknown): StoryboardAssetRef | undefined {
  const ref = isRecord(value) ? value : undefined
  if (ref === undefined) return undefined
  const id = str(ref.id)
  if (id === '') return undefined
  return { kind: oneOf(ref.kind, ['canvasNode', 'file'] as const, 'canvasNode'), id }
}

/** Q4：验收要素归一化 —— 只收 string、trim、去空去重、截 6 条 / 每条 80 字。 */
function normalizeAcceptance(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const cleaned = [...new Set(value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item !== ''))]
  if (cleaned.length === 0) return undefined
  return cleaned.slice(0, 6).map((item) => item.slice(0, 80))
}

/**
 * 分段归一化：只接受「index 从 0 连续、duration 正有限数」的干净数组。
 * 任一处脏 ⇒ 整段丢弃（退回单段语义）——半截分段比没有分段更危险：段序错位
 * 会让两段视频拼进错误的镜位。最多 16 段，防脏数据撑爆故事板。
 */
function normalizeSegments(value: unknown): readonly StoryboardSegment[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const sorted = [...value].sort((a, b) =>
    (isRecord(a) ? Number(a.index) : 0) - (isRecord(b) ? Number(b.index) : 0))
  const cleaned: StoryboardSegment[] = []
  for (let i = 0; i < Math.min(sorted.length, 16); i += 1) {
    const record = sorted[i]
    if (!isRecord(record)) return undefined
    if (record.index !== i) return undefined
    const duration = Number(record.duration)
    if (!Number.isFinite(duration) || duration <= 0) return undefined
    const note = str(record.note)
    cleaned.push({ index: i, duration: Math.round(duration * 100) / 100, ...(note === '' ? {} : { note: note.slice(0, 200) }) })
  }
  return cleaned.length > 0 ? cleaned : undefined
}

function normalizeShot(value: unknown): StoryboardShot {
  const record = isRecord(value) ? value : {}
  const narrationRef = str(record.narrationRef)
  const promptEn = str(record.promptEn)
  const longShotReason = str(record.longShotReason).trim()
  const refImage = normalizeAssetRef(record.refImage)
  const acceptance = normalizeAcceptance(record.acceptance)
  const segments = normalizeSegments(record.segments)
  const narrationMeasuredSec = num(record.narrationMeasuredSec)
  return {
    id: str(record.id),
    duration: num(record.duration),
    frames: num(record.frames),
    camera: str(record.camera),
    visual: str(record.visual),
    audio: str(record.audio),
    ...(narrationRef === '' ? {} : { narrationRef }),
    ...(promptEn === '' ? {} : { promptEn }),
    ...(segments === undefined ? {} : { segments }),
    // O-11：只保留显式 `false`（老稿没有这个键 ⇒ 形态一字不变，仍是「默认要看脸」）。
    ...(record.facesVisible === false ? { facesVisible: false } : {}),
    ...(refImage === undefined ? {} : { refImage }),
    backup: record.backup === true,
    ...(acceptance === undefined ? {} : { acceptance }),
    ...(longShotReason === '' ? {} : { longShotReason: longShotReason.slice(0, 200) }),
    ...(narrationMeasuredSec > 0 ? { narrationMeasuredSec: Math.round(narrationMeasuredSec * 100) / 100 } : {}),
  }
}

function normalizeScene(value: unknown): StoryboardScene {
  const record = isRecord(value) ? value : {}
  return {
    id: str(record.id),
    title: str(record.title),
    shots: Array.isArray(record.shots) ? record.shots.map(normalizeShot) : [],
  }
}

function normalizeCharacter(value: unknown): StoryboardCharacter {
  const record = isRecord(value) ? value : {}
  const profile = isRecord(record.profile) ? record.profile : {}
  const palette = isRecord(record.palette) ? record.palette : {}
  const gen = isRecord(record.gen) ? record.gen : {}
  return {
    id: str(record.id),
    label: str(record.label),
    name: str(record.name),
    tags: strList(record.tags),
    profile: {
      temperament: str(profile.temperament),
      face: str(profile.face),
      costume: str(profile.costume),
    },
    palette: { base: str(palette.base), accent: str(palette.accent) },
    appearsIn: strList(record.appearsIn),
    gen: { lockedPrompt: str(gen.lockedPrompt), negativePrompt: str(gen.negativePrompt) },
  }
}

function normalizeAsset(value: unknown): StoryboardAsset {
  const record = isRecord(value) ? value : {}
  const ref = isRecord(record.ref) ? record.ref : {}
  return {
    name: str(record.name),
    type: oneOf(record.type, ['text', 'image', 'video', 'audio'] as const, 'image'),
    status: oneOf(record.status, ['ready', 'pending', 'waived'] as const, 'pending'),
    ref: { kind: oneOf(ref.kind, ['canvasNode', 'file'] as const, 'file'), id: str(ref.id) },
    neededBy: Array.isArray(record.neededBy)
      ? record.neededBy.map((id) => str(id)).filter((id) => id !== '')
      : [],
    source: oneOf(record.source, ['generated', 'user', 'library', 'stock'] as const, 'generated'),
  }
}

/** 归一化 `sections`（缺节给合法空值，不抛）。 */
export function normalizeStoryboardSections(value: unknown): StoryboardSections {
  const record = isRecord(value) ? value : {}
  const creative = isRecord(record['00_creative']) ? record['00_creative'] : {}
  const facts = isRecord(record['01_facts']) ? record['01_facts'] : {}
  const visual = isRecord(record['02_visual']) ? record['02_visual'] : {}
  const lookRef = normalizeAssetRef(visual.lookRef)
  const narration = isRecord(record['03_narration']) ? record['03_narration'] : {}
  const storyboard = isRecord(record['04_storyboard']) ? record['04_storyboard'] : {}
  const sound = isRecord(record['06_sound']) ? record['06_sound'] : {}
  const bgm = isRecord(sound.bgm) ? sound.bgm : {}
  return {
    '00_creative': (() => {
      const memoryPoint = str(creative.memoryPoint).trim()
      const structure = str(creative.structure).trim()
      const keyPoints = (Array.isArray(creative.keyPoints) ? creative.keyPoints : [])
        .map((item) => str(item).trim())
        .filter((item) => item !== '')
        .slice(0, 8)
      return {
        brief: str(creative.brief),
        ...(memoryPoint === '' ? {} : { memoryPoint }),
        ...(structure === '' ? {} : { structure }),
        ...(keyPoints.length === 0 ? {} : { keyPoints }),
      }
    })(),
    '01_facts': { facts: Array.isArray(facts.facts) ? facts.facts.map(normalizeFact) : [] },
    '02_visual': {
      tokens: Array.isArray(visual.tokens) ? visual.tokens.map((item) => {
        const token = isRecord(item) ? item : {}
        return { k: str(token.k), v: str(token.v) }
      }) : [],
      ...(lookRef === undefined ? {} : { lookRef }),
    },
    '03_narration': { lines: Array.isArray(narration.lines) ? narration.lines.map(normalizeNarrationLine) : [] },
    '04_storyboard': { scenes: Array.isArray(storyboard.scenes) ? storyboard.scenes.map(normalizeScene) : [] },
    '05_characters': Array.isArray(record['05_characters']) ? record['05_characters'].map(normalizeCharacter) : [],
    '06_sound': {
      bgm: { bpm: num(bgm.bpm), lufs: num(bgm.lufs), sidechain: str(bgm.sidechain) },
      sfx: strList(sound.sfx),
    },
    '07_assets': Array.isArray(record['07_assets']) ? record['07_assets'].map(normalizeAsset) : [],
    '08_constraints': strList(record['08_constraints']),
  }
}

function normalizeMeta(value: unknown): StoryboardMeta {
  const record = isRecord(value) ? value : {}
  const audience = str(record.audience)
  return {
    genre: str(record.genre),
    targetDuration: num(record.targetDuration),
    aspect: str(record.aspect),
    ...(audience === '' ? {} : { audience }),
    ...(record.strictDuration === true ? { strictDuration: true } : {}),
  }
}

function normalizeVersions(value: unknown): StoryboardVersions {
  const record = isRecord(value) ? value : {}
  const history: StoryboardVersion[] = Array.isArray(record.history)
    ? record.history.map((item) => {
      const entry = isRecord(item) ? item : {}
      const note = str(entry.note)
      const parent = str(entry.parent)
      return {
        version: str(entry.version),
        kind: oneOf(entry.kind, ['auto', 'manual'] as const, 'auto'),
        label: str(entry.label),
        ...(note === '' ? {} : { note }),
        createdAt: num(entry.createdAt),
        parent: parent === '' ? null : parent,
        snapshot: normalizeStoryboardSections(entry.snapshot),
      }
    })
    : []
  // 不变量：`baseline` 必须指向 history 里真实存在的版本，否则降级为 null（容错读，不崩）。
  const rawBaseline = str(record.baseline)
  const baseline = rawBaseline !== '' && history.some((entry) => entry.version === rawBaseline)
    ? rawBaseline
    : null
  const seq = num(record.seq)
  return {
    // `seq` 兜底取 history 长度：保证「下一个版本号」永远大于所有已存在版本号。
    seq: seq > 0 ? Math.max(seq, history.length) : history.length,
    baseline,
    history,
  }
}

/** 归一化落地产物（缺字段 / 非对象 → `null`，即「视为未落地」）。 */
function normalizeLanded(value: unknown): StoryboardLanded | null {
  if (!isRecord(value)) return null
  const amendments = Array.isArray(value.amendments)
    ? value.amendments.flatMap((item) => {
      if (!isRecord(item)) return []
      const lines = Array.isArray(item.lines)
        ? item.lines.filter((line): line is string => typeof line === 'string').slice(0, 40)
        : []
      return lines.length > 0
        ? [{ at: num(item.at), shotId: str(item.shotId), lines }]
        : []
    }).slice(0, 200)
    : []
  return {
    at: num(value.at),
    sourceVersion: str(value.sourceVersion),
    sections: normalizeStoryboardSections(value.sections),
    ...(amendments.length > 0 ? { amendments } : {}),
  }
}

function normalizeBindings(value: unknown): Record<string, StoryboardBinding> {
  if (!isRecord(value)) return {}
  const out: Record<string, StoryboardBinding> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!isRecord(item)) continue
    const canvasNodeId = str(item.canvasNodeId)
    const canvasAssetId = str(item.canvasAssetId)
    const seededFrom = str(item.seededFrom)
    out[key] = {
      ...(canvasNodeId === '' ? {} : { canvasNodeId }),
      ...(canvasAssetId === '' ? {} : { canvasAssetId }),
      ...(seededFrom === '' ? {} : { seededFrom }),
    }
  }
  return out
}

function normalizeActuals(value: unknown): Record<string, StoryboardActual> {
  if (!isRecord(value)) return {}
  const out: Record<string, StoryboardActual> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!isRecord(item)) continue
    const framingNote = str(item.framingNote)
    const qc = isRecord(item.qc) ? { verdict: str(item.qc.verdict) } : undefined
    const hasDuration = typeof item.actualDuration === 'number' && Number.isFinite(item.actualDuration)
    out[key] = {
      ...(hasDuration ? { actualDuration: item.actualDuration as number } : {}),
      ...(qc === undefined ? {} : { qc }),
      ...(framingNote === '' ? {} : { framingNote }),
    }
  }
  return out
}

/**
 * 宽松归一化一份未知的 `storyboard.json`。
 *
 * 与 `normalizeWorkflow` 同款取向：**字段级降级、绝不抛**。但有一条刻意不同——
 * 顶层不是对象（即文件根本不是 storyboard）时返回 `undefined`，让调用方走「损坏」
 * 分支（显式报错 + `.corrupt` 备份），而不是静默给一份空文档。
 */
export function normalizeStoryboard(value: unknown): StoryboardDocument | undefined {
  if (!isRecord(value)) return undefined
  const sections = normalizeStoryboardSections(value.sections)
  return {
    schemaVersion: num(value.schemaVersion) || STORYBOARD_SCHEMA_VERSION,
    ...(num(value.revision) > 0 ? { revision: num(value.revision) } : {}),
    projectId: str(value.projectId),
    title: str(value.title),
    meta: normalizeMeta(value.meta),
    sections,
    versions: normalizeVersions(value.versions),
    landed: normalizeLanded(value.landed),
    bindings: normalizeBindings(value.bindings),
    actuals: normalizeActuals(value.actuals),
  }
}

// ────────────────────────────── 完成度校验 ──────────────────────────────

/** `validateForSeed` 的结果：blockers 缺一不让落地；warnings 只进确认清单。 */
export interface StoryboardValidation {
  readonly blockers: readonly string[]
  readonly warnings: readonly string[]
}

/** 遍历所有分镜与 shot（供校验与 seed 共用，避免两处各写一遍遍历）。 */
export function forEachShot(
  sections: StoryboardSections,
  visit: (shot: StoryboardShot, scene: StoryboardScene) => void,
): void {
  for (const scene of sections['04_storyboard'].scenes) {
    for (const shot of scene.shots) visit(shot, scene)
  }
}

/** 收集全文语义 ID（分镜 / shot / 角色 / 旁白），供唯一性校验与 seed 铸造对照。 */
export function collectSemanticIds(sections: StoryboardSections): string[] {
  const ids: string[] = []
  for (const scene of sections['04_storyboard'].scenes) {
    ids.push(scene.id)
    for (const shot of scene.shots) ids.push(shot.id)
  }
  for (const character of sections['05_characters']) ids.push(character.id)
  for (const line of sections['03_narration'].lines) ids.push(line.id)
  return ids
}

/** 语义 ID 的书写约定（契约 §4.2）：`C1` / `S1` / `S1-Sh1` / `V1`。 */
const ID_PATTERN = /^(?:C\d+|S\d+-Sh\d+|S\d+|V\d+)$/u

/**
 * 落地前的完成度校验（契约 §7.1）。
 *
 * **纯函数、全入口共用一份** —— 修改后实时算、点击落地时兜底，两处必须同源；
 * 旁开第二份迟早一份放过一份拦。
 *
 * CV-304（评审 SB-04）：这里过去还写了个第三处「`revise_storyboard` 前置校验」——
 * 那个工具**尚未实现**（REQ-022 排期 P2）。契约注释提到不存在的调用方，会把下一个
 * 读它的人（含 agent）引到死胡同；等它真上线时再补回这一行。
 *
 * 判据只回答「能不能落地」，**不回答「好不好」**：时长偏差、待核实条数、缺 `promptEn`
 * 都是 warning（列进确认清单让用户自己拍板），不是 blocker。
 */
/**
 * 从故事板文档组装内容密度体检输入（`validateForSeed` 与 `write_storyboard` 回执共用同一份口径）。
 *
 * 语速 / 窗口余量按 `route` 取 `duration-policy.ts`（代码路线 5 字/秒、生成路线 4.5，余量 0.9），
 * 与 TTS 预检、时长对齐同一口径，避免体检标准与现实脱节。
 */
export function storyboardDensityInput(document: StoryboardDocument, route?: string): KnowledgeDensityInput {
  const { sections, meta } = document
  const policy = resolveDurationPolicy(route, undefined, meta.strictDuration === true)
  const creative = sections['00_creative']
  const shots = sections['04_storyboard'].scenes.flatMap((scene) => scene.shots)
  return {
    genre: meta.genre,
    brief: creative.brief,
    ...(creative.memoryPoint === undefined ? {} : { memoryPoint: creative.memoryPoint }),
    ...(creative.structure === undefined ? {} : { structure: creative.structure }),
    ...(creative.keyPoints === undefined ? {} : { keyPoints: creative.keyPoints }),
    targetDuration: meta.targetDuration,
    narration: sections['03_narration'].lines,
    shots,
    charsPerSecond: policy.narrationCps,
    windowRatio: policy.narrationWindowRatio,
    durationAuthority: policy.durationAuthority,
    tailSec: policy.tailSec,
  }
}

/** 内容密度完整报告（`validateForSeed` 用其 warnings；`write_storyboard` 回执用其覆盖表）。 */
export function storyboardDensityReport(document: StoryboardDocument, route?: string): KnowledgeDensityReport {
  return knowledgeDensityReport(storyboardDensityInput(document, route))
}

export interface ValidateForSeedOptions {
  /**
   * §07 有 pending 素材时是否算阻断项（**默认 true**：先备齐再动手）。
   *
   * 关掉（`CANVAS_STUDIO_ENFORCE_ASSET_READINESS=0`）就退回旧行为 —— 素材只提示不拦。
   * 之所以做成选项而不是读 env：本函数是纯函数，被落地闸与工具入口共用（同一份判据），
   * env 由调用方读，保证"两处同一个值"这件事可被测试直接验。
   */
  readonly enforceAssetReadiness?: boolean
  /**
   * CV-526：本片时长路线（`web-native` / `remotion` / `mixed` = 代码路线；未传 / `canvas` = 生成路线）。
   * 不传时跳过路线专属的时长/旁白校验（存量直接调用保持不变）；`write_storyboard` 总是传。
   */
  readonly route?: string
  /**
   * 2026-12-17：知识型「已配旁白但窗口利用率 < 60%」的薄镜是否算落地阻断项。
   * `write_storyboard` 传 true（落地前必须把薄镜旁白补够；write_storyboard 本身不扣预算，补稿免费）；
   * 其它调用（如画布反推 / 落地落料复核）不传，保持只 warning。
   */
  readonly enforceDensity?: boolean
}

export function validateForSeed(
  document: StoryboardDocument,
  options: ValidateForSeedOptions = {},
): StoryboardValidation {
  const blockers: string[] = []
  const warnings: string[] = []
  const { sections, meta, title } = document
  const enforceAssetReadiness = options.enforceAssetReadiness ?? true

  // ── meta / 标题 ──
  if (title.trim() === '') blockers.push('缺少标题（title）')
  if (meta.aspect.trim() === '') blockers.push('缺少画幅（meta.aspect）')
  if (!(meta.targetDuration > 0)) blockers.push('缺少目标时长（meta.targetDuration）')
  if (meta.genre.trim() === '') warnings.push('未填写题材（meta.genre）')

  // ── §02 视觉规范 ──
  const tokens = sections['02_visual'].tokens
  if (tokens.length === 0) blockers.push('§02 视觉规范至少需要 1 个 token（否则 Look 卡无内容）')

  // ── §04 分镜 ──
  const scenes = sections['04_storyboard'].scenes
  if (scenes.length === 0) blockers.push('§04 分镜至少要 1 个分镜（scene）')
  let shotCount = 0
  let backupCount = 0
  let totalDuration = 0
  let missingPrompt = 0
  let missingAcceptance = 0
  const mechanismMissing: string[] = []
  for (const scene of scenes) {
    if (scene.id.trim() === '') blockers.push('存在未编号的分镜（scene.id 为空）')
    if (scene.shots.length === 0) blockers.push(`分镜 ${scene.id || '(未命名)'} 至少要 1 个 shot`)
    for (const shot of scene.shots) {
      shotCount += 1
      if (shot.backup) backupCount += 1
      totalDuration += shot.duration
      const label = shot.id || '(未编号)'
      if (shot.id.trim() === '') blockers.push(`分镜 ${scene.id || '(未命名)'} 存在未编号的 shot`)
      if (!(shot.duration > 0)) blockers.push(`shot ${label} 的时长必须大于 0`)
      if (shot.visual.trim() === '') blockers.push(`shot ${label} 缺少画面描述（visual）`)
      if (shot.promptEn === undefined || shot.promptEn.trim() === '') missingPrompt += 1
      // Q4：缺验收要素只 warning（存量项目不能被挡），机制镜额外点名。
      if (shot.acceptance === undefined) {
        missingAcceptance += 1
        if (MECHANISM_VISUAL_HINTS.some((hint) => shot.visual.includes(hint))) mechanismMissing.push(label)
      }
    }
  }
  // CV-527：全片 shot 都标 `backup:true` ⇒ 落地时一张分镜卡都不会铸（备份拍不占银幕时间、
  // 不落卡），后续 video_generate / tts_narration 按 shotRef 找卡必然全部失败。真机用例 2
  // 的首稿 8 条 shot 全 backup，0 分镜卡 + 连败 3 次耗尽 S2 窗口。至少保留一条主拍。
  if (shotCount > 0 && backupCount === shotCount) {
    blockers.push(
      `§04 全部 ${String(shotCount)} 条 shot 都标了 backup:true —— 备份拍不占银幕时间、不落分镜卡，落地会得到 0 张卡`
      + '（后续按镜出片 / 配音全部找不到卡）。至少保留一条主拍：把主拍的 `backup` 改成 `false`（或删掉该字段），'
      + '只有同一镜的备选拍法才标 `backup:true`',
    )
  }
  if (shotCount > STORYBOARD_MAX_SHOTS) {
    warnings.push(`shot 数 ${shotCount} 超过建议上限 ${STORYBOARD_MAX_SHOTS}`)
  }
  if (missingPrompt > 0) warnings.push(`${missingPrompt} 个 shot 缺英文 prompt（promptEn）`)
  if (missingAcceptance > 0) {
    warnings.push(`${missingAcceptance} 个 shot 未写验收要素（建议每镜 3–5 条：观众必须看见什么 / 几何是否成立）`)
  }
  if (mechanismMissing.length > 0) {
    warnings.push(`机制镜 ${mechanismMissing.join('、')} 缺验收要素（Q4）：渲后无法逐项对照`)
  }

  // ── 内容密度体检（知识型）：普通调用只 warning；write_storyboard 传 enforceDensity 时薄镜进 blockers ──
  const densityReport = knowledgeDensityReport(storyboardDensityInput(document, options.route))
  warnings.push(...densityReport.warnings)
  if (options.enforceDensity === true) blockers.push(...densityLandingBlockers(densityReport))

  // ── §03 旁白引用 ──
  const narrationIds = new Set(sections['03_narration'].lines.map((line) => line.id))
  for (const line of sections['03_narration'].lines) {
    if (line.id.trim() === '') blockers.push('存在未编号的旁白句（§03 id 为空）')
    if (line.text.trim() === '') blockers.push(`旁白 ${line.id || '(未命名)'} 内容为空`)
    if (line.shotRef !== undefined && line.shotRef !== '' && !allShotIds(sections).has(line.shotRef)) {
      warnings.push(`旁白 ${line.id} 引用了不存在的 shot（${line.shotRef}）`)
    }
  }
  forEachShot(sections, (shot) => {
    if (shot.narrationRef !== undefined && shot.narrationRef !== '' && !narrationIds.has(shot.narrationRef)) {
      blockers.push(`shot ${shot.id} 引用了不存在的旁白句（${shot.narrationRef}）`)
    }
  })

  // ── §05 角色 ──
  const sceneIds = new Set(scenes.map((scene) => scene.id))
  for (const character of sections['05_characters']) {
    if (character.id.trim() === '') blockers.push('存在未编号的角色（§05 id 为空）')
    if (character.gen.lockedPrompt.trim() === '') {
      blockers.push(`角色 ${character.label || character.id || '(未命名)'} 缺少锁定提示词（gen.lockedPrompt）`)
    }
    for (const sceneRef of character.appearsIn) {
      if (!sceneIds.has(sceneRef)) warnings.push(`角色 ${character.id} 的 appearsIn 引用了不存在的分镜（${sceneRef}）`)
    }
  }

  // ── 语义 ID 唯一性 / 书写约定 ──
  const seen = new Set<string>()
  const duplicated = new Set<string>()
  for (const id of collectSemanticIds(sections)) {
    if (seen.has(id)) duplicated.add(id)
    seen.add(id)
  }
  for (const id of duplicated) blockers.push(`语义 ID 重复（${id}）——一次铸造、永不复用`)
  for (const id of seen) {
    if (id !== '' && !ID_PATTERN.test(id)) warnings.push(`语义 ID 不符合书写约定（${id}）`)
  }

  // ── 时长预算偏差 ──
  if (meta.targetDuration > 0 && shotCount > 0) {
    const deviation = Math.abs(totalDuration - meta.targetDuration) / meta.targetDuration
    if (deviation > STORYBOARD_DURATION_TOLERANCE) {
      warnings.push(
        `Σ shot 时长 ${totalDuration.toFixed(1)}s 与目标 ${meta.targetDuration.toFixed(1)}s 偏差 ${(deviation * 100).toFixed(0)}%`,
      )
    }
  }
  // ── CV-526：双路线时长 / 旁白窗口对齐（只 warning，不阻断落地）──
  if (options.route !== undefined) {
    warnings.push(...durationWarningsForStoryboard(sections, {
      route: options.route,
      strictDuration: meta.strictDuration === true,
    }))
  }

  // ── §01 待核实 / §07 素材就绪 ──
  const pendingFacts = sections['01_facts'].facts.filter((fact) => fact.status === 'pending').length
  if (pendingFacts > 0) warnings.push(`§01 还有 ${pendingFacts} 条事实待核实（落地时会被丢弃）`)
  // §07 从「提示」升成「门禁」（2026-10-25）：素材清单过去只在完成度里展示，落地与出片
  // 都不读 ⇒ 素材只能边做边找（会话 #5 里 4 次用户纠正全在这里：裁不下来 / 背景色 /
  // 换工具 / 直接给图）。现在 pending 算阻断项：**先备齐再动手**。
  // 出路是 `status:'waived'`（明确放弃）—— 拦截必须配一条走得通的动作，否则就是功能不可用。
  const knownShots = allShotIds(sections)
  const assets = sections['07_assets']
  // 幽灵引用对所有条目都查（ready 的清单也可能指着一个已被删掉的 shot）。
  for (const asset of assets) {
    const label = asset.name.trim() === '' ? '(未命名素材)' : asset.name
    const ghostRefs = (asset.neededBy ?? []).filter((id) => !knownShots.has(id))
    if (ghostRefs.length > 0) {
      warnings.push(`素材「${label}」标了不存在的 shot（${ghostRefs.join('、')}）`)
    }
  }
  const pendingAssets = assets.filter((asset) => asset.status === 'pending')
  for (const asset of pendingAssets) {
    const label = asset.name.trim() === '' ? '(未命名素材)' : asset.name
    if (enforceAssetReadiness) {
      const where = asset.source === 'user'
        ? '需要用户提供'
        : asset.source === 'library'
          ? '要从资产库取'
          : asset.source === 'stock'
            ? '要外部素材库'
            : '要生成'
      blockers.push(`§07 素材「${label}」（${asset.type}）未就绪：${where}；确实不要了就把 status 改成 "waived"`)
    }
  }
  if (pendingAssets.length > 0 && !enforceAssetReadiness) {
    warnings.push(`§07 还有 ${pendingAssets.length} 条素材待上传`)
  }

  return { blockers, warnings }
}

/** §04 全部 shot id 集合（引用校验用）。 */
function allShotIds(sections: StoryboardSections): Set<string> {
  const ids = new Set<string>()
  forEachShot(sections, (shot) => { if (shot.id !== '') ids.add(shot.id) })
  return ids
}
