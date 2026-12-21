/**
 * 制作六阶段（C1 / DD-05）——「现在拍到哪里」的**唯一派生实现**。
 *
 * ## 为什么是派生，而不是扩契约
 *
 * `StudioWorkflowState` 只有 3 个值（REQ-022：`storyboarding` / `keyframe_review` /
 * `executing`），**推不出**设计稿的六段「剧本 → 分镜 → 定妆 → 关键帧 → 镜头 → 成片」
 * —— 定妆、镜头、成片这三段在 state 里没有独立取值（见 visual-direction-ui-closeout.md §5 Q1）。
 *
 * 两条路：
 * - 路线 ii：扩 `workflow.state` 契约。Host 路由 + 状态机 + 唤醒逻辑全动，并把
 *   「画布上已经有成片、state 还停在 executing」这类不一致变成必须由状态机保证的
 *   强约束。
 * - **路线 i（本实现，已拍板）**：state 给**地板**，画布产物给**证据**，取较大值。
 *   纯函数、零契约风险、`node --test` 可直连。
 *
 * 选路线 i 的核心理由不是省事，而是**证据比状态更可信**：state 是 agent 流程的
 * 副产物，会因重放 / 中断 / 多轮对话停在半路；而「画布上有没有成片节点」是事实。
 * 只看 state 的轨道会在「已经出片了但 state 没跟上」时说谎。
 *
 * ## 单调性（阶段只前进不后退）
 *
 * **非审阅态**下结果 = `max(state 地板, 最强产物证据)`。中途删掉几张关键帧不会让
 * 轨道倒回「分镜」，因为后段证据（镜头 / 成片）还在。这正是「进度」的语义：进度
 * 不会因为删了一份草稿就回退。
 *
 * ## 审阅态例外（DD-09 修复：轨道与审批条必须说同一句话）
 *
 * 实测症状：审批条写着「剧本已提交到画布，请确认故事方向后批准」，同一屏的轨道
 * 却显示 `剧本✓ 分镜✓ 定妆✓ ⬤关键帧` —— 两个进度指示当着用户的面互相矛盾。
 * 根因是证据跑在审批前面：Look 采集出的基调样张（`text-to-image`）被算进关键帧，
 * 样张 14:20 出、剧本 14:22 才写，于是**剧本还没落盘，轨道就跳到「关键帧」**。
 *
 * 所以审阅态（REQ-022 后只剩 `keyframe_review`）下，
 * **阶段以「正在审的那一项」为准**，不吃证据超越：审阅是**阻塞点**，它定义了
 * 「现在在哪」；证据说的是「做到过什么」，那是另一个问题，仍然照常体现在
 * `idsByStage`（点阶段聚焦照样能选中后续产物，功能不丢）。
 *
 * 注意审阅态的地板本来就正好等于审阅项所在段（`STATE_FLOOR`：3），
 * 所以本例外不需要第二张表 —— 复用同一张 `STATE_FLOOR`，两份表迟早分叉。
 *
 * 这条例外不会让轨道"倒车"到用户困惑的地步：B 批门禁（`approval-gate.ts`）上线
 * 后，审阅态下 agent 本就调不动生成工具，后续产物不会在等待期间产生；真出现了
 * 倒车，恰恰说明那批产物是越权产出的，倒回去反而是有信息量的信号。
 *
 * ## 铁律
 *
 * - 本模块是六阶段判定的**唯一实现**。`StudioFrame` 只允许 import，不得自己
 *   遍历 `nodes` 推阶段（同一规则两份实现是 CV-160 的教训）。
 * - 成片 / 逐镜片段判定复用 `shot-versions.ts` 的权威口径，不在这里重写
 *   `toolName === 'compose'` 或 `kind === 'video'`。
 * - 纯函数、无 DOM、无 React。
 */
import type { StudioCanvasNode, StudioCanvasOperationType } from './contracts/canvas.js'
import type { StudioWorkflowState } from './contracts/project.js'
import { BRIEF_NODE_TOOL, INSTRUMENTAL_LYRICS, isShotCard } from './contracts/canvas.js'
import { isComposeProduct } from './shot-versions.js'
import { generationParamsOf } from './node-params.js'

/** 六段展示名（顺序即阶段序）。 */
export const WORKFLOW_STAGE_LABELS = ['剧本', '分镜', '定妆', '关键帧', '镜头', '成片'] as const
export type WorkflowStageLabel = (typeof WORKFLOW_STAGE_LABELS)[number]
export const WORKFLOW_STAGE_COUNT = WORKFLOW_STAGE_LABELS.length

/** 与 WORKFLOW_STAGE_LABELS 同序的 studio.ui 字典 key（展示真值在字典里）。 */
export type WorkflowStageKey =
  | 'stageScript'
  | 'stageStoryboard'
  | 'stageLook'
  | 'stageKeyframe'
  | 'stageShot'
  | 'stageFilm'
export const WORKFLOW_STAGE_KEYS = [
  'stageScript', 'stageStoryboard', 'stageLook', 'stageKeyframe', 'stageShot', 'stageFilm',
] as const satisfies readonly WorkflowStageKey[]

/**
 * 2026-12-21 首页流水线（`PipelineStrip`）六站文案 key，与制作六阶段**同序同数**。
 *
 * 首页无项目（lobby）时没有可信的阶段进度，只展示「这条流水线会经过哪六站」的
 * 静态说明（不挂动画、不标当前站）。文案仍住在 studio.ui 字典里；站名用用户视角
 * 的产物词（创意 / 角色 / 场景 / 成片），与制作阶段的内部名（剧本 / 定妆 / 镜头）
 * 同序对应。入口守卫 `tests/lobby-redesign.test.mjs` 钉死两者长度一致。
 */
export type LobbyPipelineStageKey =
  | 'lobbyPipeCreative'
  | 'lobbyPipeStoryboard'
  | 'lobbyPipeCharacter'
  | 'lobbyPipeScene'
  | 'lobbyPipeKeyframe'
  | 'lobbyPipeFilm'
export const LOBBY_PIPELINE_STAGE_KEYS = [
  'lobbyPipeCreative', 'lobbyPipeStoryboard', 'lobbyPipeCharacter', 'lobbyPipeScene', 'lobbyPipeKeyframe', 'lobbyPipeFilm',
] as const satisfies readonly LobbyPipelineStageKey[]

/** 产物名字典 key（节点头部类型标签；中文真值仍由 productLabelOf 给测试）。 */
export type ProductLabelKey =
  | WorkflowStageKey
  | 'productRole'
  | 'productScene'
  | 'productClip'
  | 'productSong'
  | 'productBgm'
  | 'productVoice'
  | 'productTimbre'
  | 'productAudio'
  | 'productReference'
  | 'productImport'
  | 'productSticky'
  | 'productText'
  | 'productPrompt'
  | 'productGroup'

const PRODUCT_LABEL_ZH: Readonly<Record<ProductLabelKey, string>> = {
  stageScript: '剧本',
  stageStoryboard: '分镜',
  stageLook: '定妆',
  stageKeyframe: '关键帧',
  stageShot: '镜头',
  stageFilm: '成片',
  productRole: '角色',
  productScene: '场景',
  productClip: '片段',
  productSong: '歌曲',
  productBgm: 'BGM',
  productVoice: '台词',
  productTimbre: '音色',
  productAudio: '音频',
  productReference: '参考',
  productImport: '导入',
  productSticky: '便签',
  productText: '文本',
  productPrompt: '提示',
  productGroup: '分组',
}

/** 阶段下标 → 字典 key（越界收口到第一段，与 workflowStateStageLabel 同纪律）。 */
export function workflowStageKey(index: number): WorkflowStageKey {
  return WORKFLOW_STAGE_KEYS[index] ?? WORKFLOW_STAGE_KEYS[STAGE_SCRIPT]!
}

/** 阶段序号的具名常量（避免消费方各写一遍魔数）。 */
export const STAGE_SCRIPT = 0
export const STAGE_STORYBOARD = 1
export const STAGE_LOOK = 2
export const STAGE_KEYFRAME = 3
export const STAGE_SHOT = 4
export const STAGE_FILM = 5

/**
 * `workflow.state` 给出的**地板值**（即「至少走到哪」）。
 *
 * REQ-022 三态化后只剩三个键：`storyboarding`（还没落画布 ⇒ 地板 0）、
 * `keyframe_review`（站在关键帧等确认 ⇒ 地板 3）、`executing`（已落地 ⇒ 地板 4）。
 * 过去的 `awaiting_approval` 地板 1 随「分镜门」一起删掉 —— 那个门已由拍摄定稿的
 * 落地按钮取代，不再存在「站在分镜段等批准」这个状态。
 */
const STATE_FLOOR: Readonly<Record<StudioWorkflowState, number>> = {
  storyboarding: STAGE_SCRIPT,
  keyframe_review: STAGE_KEYFRAME,
  executing: STAGE_SHOT,
}

/**
 * 待批准态 —— 决定审批条显隐（与阶段派生无关，随 state 走）。
 *
 * REQ-022 后只剩关键帧一个门：剧本门与分镜门被「拍摄定稿」取代，落地走覆盖层里的
 * 确认按钮（不是对话流里的审批条）。
 */
const APPROVAL_STATES: ReadonlySet<string> = new Set([
  'keyframe_review',
])

/**
 * 图片类产物的 `operationType` → 阶段。
 *
 * 只收**制作产物**。`import` / `drawing` 不在表内 —— 手动导入的素材不属于任何
 * 制作阶段（它没有「被哪一步做出来」这回事），硬塞进某一段会让轨道虚报进度。
 * 注意 `import` 同时是剧本卡（`user_brief`）的 operationType，所以那一类必须靠
 * `toolName` 判，不能靠 operationType（见 `stageOfNode`）。
 *
 * **本表不许有死键**（DD-09 修复）：每个键都必须同时满足
 * ① 有真实生产者写入它（`generate.ts` / 工具层），且
 * ② 生产者写的节点 `kind` 能走到本表（即 `stageOfNode` 的 `kind === 'image'`
 * 闸门放得过）。过去这里躺着 4 个死键：
 * - `storyboard` / `storyboard-split` —— 生产者写的是 **text 节点**，被 `kind`
 *   闸门拦下，16 张分镜卡一张都没进「分镜」段；现已改按 `toolName` 判（见
 *   `isShotCard`）。
 * - `character-sheet` / `scene-concept` —— type union、标签、连线颜色都写好了，
 *   全仓却没有任何生产者 → 「定妆」段永远是空的、格子永远点不动。现已由
 *   `character_sheet` 工具与 Look 图片路径真正写入。
 * `tests/workflow-stage.test.mjs` 有一条守卫按上面两条逐键体检，加键必须过它。
 */
const OPERATION_STAGE: Readonly<Partial<Record<StudioCanvasOperationType, number>>> = {
  // DD-09 修复：Look 阶段的图片产物（基调样张 / 定妆照）落「定妆」，不再冒充关键帧。
  look: STAGE_LOOK,
  'character-sheet': STAGE_LOOK,
  'scene-concept': STAGE_LOOK,
  'text-to-image': STAGE_KEYFRAME,
  'image-to-image': STAGE_KEYFRAME,
  variant: STAGE_KEYFRAME,
  expand: STAGE_KEYFRAME,
  'style-transfer': STAGE_KEYFRAME,
  'background-replace': STAGE_KEYFRAME,
  'background-remove': STAGE_KEYFRAME,
  'text-to-video': STAGE_SHOT,
  'image-to-video': STAGE_SHOT,
  'mkr-video': STAGE_SHOT,
  'video-clip': STAGE_SHOT,
  'video-composite': STAGE_SHOT,
  // 六段模型里没有独立的「配乐」段：BGM 是镜头阶段的伴生素材（音乐生成与
  // 镜头产出并行），归到镜头段最贴近用户心智 —— 它绝不早于分镜出现。
  'text-to-audio': STAGE_SHOT,
}

/**
 * 单个节点归属哪个阶段。`null` = 不属于任何制作阶段（便签 / 文案 / 导入素材 /
 * 分组节点）。这类节点不参与进度判定，也不会被「点阶段 → 聚焦产物」选中。
 *
 * 判定优先级（从强到弱）：
 * 1. **成片** —— `isComposeProduct`（全仓唯一口径）。成片是终点产物，压过一切。
 * 2. **剧本卡 / 分镜卡** —— `toolName` 判定（`BRIEF_NODE_TOOL` /
 *    `isShotCard`）。必须排在 operationType 之前：剧本卡的
 *    operationType 是 `import`（与手动导入同值），分镜卡是 text 节点（根本走不到
 *    operationType 分支）。这两类都是**文本形态的制作产物**，只能靠 toolName 认。
 * 3. **视频类** —— 非成片的 `kind === 'video'` 一律算镜头。不查 operationType：
 *    视频端点会随供应商增加（H3 就换过两轮），逐个列举迟早漏一个，而「画布上
 *    能播的片段 = 镜头段产物」这个语义不会漏。
 * 4. **图片类** —— 查 `OPERATION_STAGE`。
 */
export function stageOfNode(node: StudioCanvasNode): number | null {
  if (isComposeProduct(node)) return STAGE_FILM
  if (node.toolName === BRIEF_NODE_TOOL) return STAGE_SCRIPT
  if (isShotCard(node)) return STAGE_STORYBOARD
  if (node.kind === 'video') return STAGE_SHOT
  if (node.kind !== 'image') return null
  const byOperation = node.operationType === undefined
    ? undefined
    : OPERATION_STAGE[node.operationType]
  return byOperation ?? null
}

/** 六阶段的派生结果。 */
export interface WorkflowStageView {
  /** 当前阶段 0..5（`max(地板, 证据)`）。 */
  readonly stage: number
  /** 每阶段的产物节点 id，下标与 `WORKFLOW_STAGE_LABELS` 对齐。 */
  readonly idsByStage: readonly (readonly string[])[]
  /** 是否有待批准项（REQ-022 后只剩 `keyframe_review`）。 */
  readonly approvalPending: boolean
}

/**
 * C10：节点头部要显示的**产物名** —— 六段的细分，不是第二套阶段模型。
 *
 * 六段名是为**轨道**（一条横轴上六个刻度）取的，一格一个词；卡片头部问的是
 * 另一个问题：「这一步做出来的**东西**叫什么」。两者大多同字（剧本 / 分镜 /
 * 关键帧 / 成片），但有两处必须分开，否则卡片会说谎：
 *
 * - `定妆` 是一格，格里的产物是**角色**或**场景**两种卡。标成「定妆」等于把
 *   两种东西压成一个词，用户看卡面认不出这是角色表还是场景图。
 * - `镜头` 是一格，格里的产物是**片段**，还可能是并行产出的 **BGM**。
 *
 * 因此本表**只收与阶段名不同字的那几个**，其余交给 `WORKFLOW_STAGE_LABELS`
 * 兜底 —— 不抄一份全表，就不会出现「轨道改了名、卡片没跟着改」。
 *
 * 未进表但在 `OPERATION_STAGE` 里的（`text-to-image` 等）走阶段名兜底 = 关键帧。
 */
const OPERATION_PRODUCT: Readonly<Partial<Record<StudioCanvasOperationType, ProductLabelKey>>> = {
  'character-sheet': 'productRole',
  'scene-concept': 'productScene',
  'video-clip': 'productClip',
  // text-to-audio 不进表：音频走 audioProductLabelKeyOf 的四分判定（见下）。
}

/** 与阶段无关的产物名（模板 / 手动素材）。 */
const KIND_PRODUCT: Readonly<Record<string, ProductLabelKey>> = {
  sticky: 'productSticky',
  text: 'productText',
  prompt: 'productPrompt',
  group: 'productGroup',
  audio: 'productAudio',
}

/**
 * 音频节点四分产物名（CV-291）：语音生成 / 音色设计 / 音乐生成共用 kind='audio'，
 * 落卡后头部一律「BGM」，隔天回看认不出谁是谁。判定链（从强到弱）：
 * 1. `generationPrompt.fn`（REQ-032 落盘的三值参数）——music 再按 `lyrics` 分
 *    「歌曲」（真歌词）/「BGM」（纯器乐 `[Instrumental]` 或缺失）；
 * 2. `toolName` 兜底（REQ-032 前的老节点无 fn）：`music_generation` 走同一歌词
 *    判定（CV-130 起歌词随节点落盘）；`tts_voiceover` →「台词」——design 是
 *    REQ-032 新功能，存量里读到 tts_voiceover 的必然是语音，回落无损；
 * 3. 都没有 →「音频」。
 * 判据全部来自已落盘数据，老节点无需迁移。
 */
function audioProductLabelKeyOf(node: StudioCanvasNode): ProductLabelKey {
  const fn = generationParamsOf(node)?.fn
  if (fn === 'voice') return 'productVoice'
  if (fn === 'design') return 'productTimbre'
  if (fn === 'music' || (fn === undefined && node.toolName === 'music_generation')) {
    const lyrics = node.lyrics
    return lyrics !== undefined && lyrics !== '' && lyrics !== INSTRUMENTAL_LYRICS ? 'productSong' : 'productBgm'
  }
  if (fn === undefined && node.toolName === 'tts_voiceover') return 'productVoice'
  return 'productAudio'
}

/**
 * C10：单个节点在卡片头部显示的产物名（简称「类型」）。
 *
 * 判定优先级（从强到弱）——**与 `stageOfNode` 逐条对齐**，两者若给出互相矛盾的
 * 答案（比如 `stageOfNode` 说这是剧本段、头部却写着「文本」），阶段轨道与卡片
 * 就会各说各话。所以这里复用同一个 `isComposeProduct` / `BRIEF_NODE_TOOL` 判据，
 * 而不是另写一遍。
 *
 * 1. 成片 —— `isComposeProduct`（全仓唯一口径），压过一切。
 * 2. 剧本卡 / 分镜卡 —— `toolName` 判定。必须排在 operationType 之前：剧本卡的
 *    operationType 是 `import`（与手动导入素材同值）；分镜卡是 text 节点，本来就
 *    走不到 operationType 分支（过去因此被标成「文本」）。
 * 3. 音频 —— `text-to-audio` / `kind:'audio'` 四分成 BGM / 歌曲 / 台词 / 音色
 *    （`audioProductLabelOf`，CV-291；阶段归属不变，仍按 `OPERATION_STAGE` 归镜头段）。
 * 4. `OPERATION_PRODUCT` —— 与阶段名不同字的产物（角色 / 场景 / 片段）。
 * 5. 视频 —— 非成片的视频一律「片段」（与 `stageOfNode` 的「不查 operationType」
 *    同一理由：端点会随供应商换，逐个列举迟早漏一个）。
 * 6. 参考图 —— 标记为参考的素材。
 * 7. 导入 —— 手动素材（`import` 同时是剧本卡的值，故只能排在第 2 条之后）。
 * 8. 阶段名兜底 —— `WORKFLOW_STAGE_LABELS[stage]`。
 * 9. `KIND_PRODUCT` —— 便签 / 文本 / 提示 / 分组。
 *
 * 返回 `null` = 交调用方兜底（目前只有 `kind: 'image'` 且没有任何判据命中的
 * 裸图片节点，客户端用 `KIND_LABEL` 显示「图片」）。
 */
export function productLabelKeyOf(node: StudioCanvasNode): ProductLabelKey | null {
  if (isComposeProduct(node)) return 'stageFilm'
  if (node.toolName === BRIEF_NODE_TOOL) return 'stageScript'
  if (isShotCard(node)) return 'stageStoryboard'
  // CV-291：音频（含 text-to-audio 与裸 audio）先于 OPERATION_PRODUCT 分流 ——
  // 三种生成功能四分成 BGM / 歌曲 / 台词 / 音色（判定链见 audioProductLabelKeyOf）。
  if (node.operationType === 'text-to-audio' || node.kind === 'audio') {
    return audioProductLabelKeyOf(node)
  }
  const byOperation = node.operationType === undefined ? undefined : OPERATION_PRODUCT[node.operationType]
  if (byOperation !== undefined) return byOperation
  if (node.kind === 'video') return 'productClip'
  if (node.isReference === true) return 'productReference'
  if (node.operationType === 'import') return 'productImport'
  const stage = stageOfNode(node)
  if (stage !== null) return workflowStageKey(stage)
  return KIND_PRODUCT[node.kind] ?? null
}

export function productLabelOf(node: StudioCanvasNode): string | null {
  const key = productLabelKeyOf(node)
  return key === null ? null : PRODUCT_LABEL_ZH[key]
}

/**
 * 派生当前阶段 + 每阶段产物索引。
 *
 * **已作废 / 被取代的节点照常计入**（它们仍是那一步的产物，聚焦时看到灰显卡片
 * 是有信息量的）；**不可见节点也计入** —— 「看不见」是显隐开关，不是「没做过」。
 */
export function deriveWorkflowStage(
  state: StudioWorkflowState | undefined,
  nodes: readonly StudioCanvasNode[],
): WorkflowStageView {
  const buckets: string[][] = WORKFLOW_STAGE_LABELS.map(() => [])
  let evidence = STAGE_SCRIPT
  for (const node of nodes) {
    const stage = stageOfNode(node)
    if (stage === null) continue
    buckets[stage]!.push(node.id)
    if (stage > evidence) evidence = stage
  }

  const floor = state === undefined ? STAGE_SCRIPT : STATE_FLOOR[state] ?? STAGE_SCRIPT
  // 审阅态例外（见文件头）：用户在等一个决策，此刻「现在在哪」只能由正在审的那
  // 一项定义 —— 与审批条说同一句话。地板恰好就是审阅项所在段，所以复用 floor。
  const reviewing = state !== undefined && APPROVAL_STATES.has(state)
  const stage = reviewing
    ? floor
    : Math.min(WORKFLOW_STAGE_COUNT - 1, Math.max(floor, evidence))

  return {
    stage,
    idsByStage: buckets,
    approvalPending: state !== undefined && APPROVAL_STATES.has(state),
  }
}

/**
 * DD-08 / R3：`workflow.state` → 该状态**站在哪一段**的展示名。
 *
 * 侧栏项目卡副行要写「关键帧」这类阶段词，必须与底部六段轨道**说同一个词**。
 * 复用同一张 `STATE_FLOOR`，而不是另写一张 state→文案映射表 —— 两份表迟早
 * 分叉，届时「列表说分镜、轨道说定妆」这种矛盾没有任何报错能提示。
 *
 * 注意它给的是 state 的**地板**（不看产物证据）：侧栏只列出项目记录里的 state，
 * 手上没有该项目的画布节点（列表页不加载每个项目的画布）。这是刻意的取舍 ——
 * 为了拿证据而要遍历 N 个项目的画布，代价远大于它带来的精度。
 */
export function workflowStateStageLabel(state: StudioWorkflowState | undefined): WorkflowStageLabel {
  const index: number = state === undefined ? STAGE_SCRIPT : (STATE_FLOOR[state] ?? STAGE_SCRIPT)
  // 越界在本域内不可能发生（index 取自上表的取值范围），但 noUncheckedIndexedAccess
  // 要求显式收口 —— 兜底也用列表首项，而不是另写一个中文字面量（否则等于开了第二份标签表）。
  return WORKFLOW_STAGE_LABELS[index] ?? WORKFLOW_STAGE_LABELS[STAGE_SCRIPT]!
}

/** 与 `workflowStateStageLabel` 同判定的字典 key（UI 按当前语言渲染阶段名用）。 */
export function workflowStateStageKey(state: StudioWorkflowState | undefined): WorkflowStageKey {
  const index: number = state === undefined ? STAGE_SCRIPT : (STATE_FLOOR[state] ?? STAGE_SCRIPT)
  return workflowStageKey(index)
}
