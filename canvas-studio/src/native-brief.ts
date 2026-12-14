/**
 * REQ-043（CV-518）：视频节点的**母语意图快照**（generationPrompt.params.brief）。
 *
 * ## 为什么独立成模块
 *
 * 与 `prompt-spec.ts` / `prompt-injection.ts` 同款理由：Host（发送侧 / 重写路由）、
 * 客户端（NodeInputCard 母语层与选项行）、测试三方要同一份「brief ↔ 选项 id」的
 * 映射。本模块**不依赖任何运行时**（无 fs / 无网络 / 无 React），改动时勿引入副作用。
 *
 * ## 三条铁律（方案 §2）
 *
 * 1. **选项存 id 不存文本**。风格存 `styleId`（不存 50~70 字注入文案）、运镜存词条
 *    `id`（不存英文名）、节奏存档 `en`（`FILM_PACES` 无 id 字段）。历史节点不再靠
 *    正文反查选中态——那是「模型写散文 ⇒ 永远匹配不上」的根因。
 * 2. **两个写口**：agent 首次生成时落盘 / 客户端首次打开面板时从分镜卡抓快照。
 *    除此之外不许有第三个。
 * 3. **英文永远是派生**。`brief` 一变 → `briefRev ≠ promptRev` → 英文过期 → 重写。
 *    改母语与改选项**一个字都不写 `params.prompt`**（本模块也不碰 prompt 键）。
 *
 * ## 母语从哪来
 *
 * 分镜卡正文本身就是母语原文，且**带稳定字段标签**（`SHOT_TEXT_LABELS`，契约 §8.4
 * 「渲染器与解析器共享一份模板定义」）——`【视觉】… 【运镜】… 【声音】…`。所以
 * 抓快照不需要读 storyboard.json、不需要模型翻译，纯正则反解即可。
 */

import { promptRevOf } from './prompt-spec.js'
import { parseGenerationParams } from './node-params.js'
import { parseRigPrefix } from './camera-rig.js'

/** brief 结构的当前版本（不匹配一律视为「无 brief」，读宽容不猜）。 */
export const NATIVE_BRIEF_VERSION = 1

/** 摄像机四轴（结构化存放，不再拼 `' · '` 串）。 */
export interface BriefRig {
  /** 机身。 */
  body?: string | undefined
  /** 镜头。 */
  lens?: string | undefined
  /** 焦段。 */
  focal?: string | undefined
  /** 光圈。 */
  aperture?: string | undefined
}

/** 选项组：全部存 id / 结构化值，不存注入文本。 */
export interface BriefLook {
  /**
   * 风格 id（`VISUAL_STYLES[].id`）；缺省 = 无风格 / 跟随正文。
   * `| undefined` 是显式可删语义（`exactOptionalPropertyTypes` 下「传 undefined
   * 表示删键」必须写进类型，否则调用方无法表达「清空风格」）。
   */
  styleId?: string | undefined
  /** 摄像机四轴。 */
  rig?: BriefRig | undefined
  /** 运镜词条 id（`CAMERA_MOVES[].id`），有序。 */
  moves?: string[] | undefined
  /** 节奏档 `en`（`FILM_PACES[].en`）。 */
  pace?: string | undefined
}

/**
 * 节点上的母语意图快照。
 *
 * `scene` / `cameraText` / `audio` 三个母语字段**不绑定语种**——分镜里写的是什么
 * 语言，它就是用户母语（拍板：不检测、不配置）。中文用户看到中文，英文用户看到
 * 英文，同一份代码。
 */
export interface NativeBrief {
  /** 结构版本。 */
  v: 1
  /** 母语：画面（分镜 `visual` 快照）。 */
  scene: string
  /** 母语：运镜描述（分镜 `camera` 快照）。 */
  cameraText: string
  /** 母语：声音（分镜 `audio` 快照）。 */
  audio: string
  /**
   * 验收要素快照（分镜 `acceptance`）。
   *
   * ⚠️ 分镜卡正文**不渲染验收要素**（`shotCardText` 只有视觉/运镜/声音/旁白/面部/
   * promptEn 六行），所以从卡面抓快照时本字段缺省。有 Host 侧故事板上下文时才能填。
   */
  acceptance?: string[]
  /** 选项组。 */
  look: BriefLook
  /** 血统：来源分镜卡节点 id（= 视频节点 params.shotNodeIds 的一条）。 */
  sourceShotId?: string
  /** 抓快照时**分镜卡正文**的指纹；与当前卡面不等 ⇒ 「分镜已更新」。 */
  sourceHash?: string
  /** brief **内容**指纹（每次写回刷新）。单独看它不能判过期——要和 `syncedRev` 比。 */
  briefRev?: string
  /**
   * 英文**已同步到的** brief 版本（= 重写那一刻的 `briefRev`）。
   *
   * 为什么不能拿 `promptRev` 当对照：两个指纹的算法输入不同（`promptRev` 算英文正文、
   * `briefRev` 算母语与选项），永远不相等 —— 那会把每个节点都判成过期。判过期必须
   * 是同一条链上的两个快照。
   */
  syncedRev?: string
  /** 用户本次的修改要求（自然语言，喂给重写环节；重写成功后清空）。 */
  forwards?: string
}

/** 读字符串字段（非字符串 / 空串 → undefined，不塞空串污染指纹）。 */
function str(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** 读 `look.rig`（四轴逐项读宽容，全空 → undefined）。 */
function readRig(value: unknown): BriefRig | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const rig: BriefRig = {}
  const body = str(raw.body)
  const lens = str(raw.lens)
  const focal = str(raw.focal)
  const aperture = str(raw.aperture)
  if (body !== undefined) rig.body = body
  if (lens !== undefined) rig.lens = lens
  if (focal !== undefined) rig.focal = focal
  if (aperture !== undefined) rig.aperture = aperture
  return Object.keys(rig).length === 0 ? undefined : rig
}

/** 读 `look`（逐项读宽容；全空也返回对象，让 UI 有稳定的空态）。 */
function readLook(value: unknown): BriefLook {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  const raw = value as Record<string, unknown>
  const look: BriefLook = {}
  const styleId = str(raw.styleId)
  if (styleId !== undefined) look.styleId = styleId
  const rig = readRig(raw.rig)
  if (rig !== undefined) look.rig = rig
  if (Array.isArray(raw.moves)) {
    const moves: string[] = []
    for (const entry of raw.moves as unknown[]) {
      const id = str(entry)
      if (id !== undefined && !moves.includes(id)) moves.push(id)
    }
    if (moves.length > 0) look.moves = moves
  }
  const pace = str(raw.pace)
  if (pace !== undefined) look.pace = pace
  return look
}

/**
 * 读 `generationPrompt.params.brief`。
 *
 * 返回 `null` = 没有 brief（缺省 / 非对象 / `v` 不匹配）——调用方据此走「老节点 /
 * 手搓节点」分支，**绝不猜**。`v` 校验是契约的一部分：未来结构升级时旧代码必须
 * 安静地退到 legacy 路径，而不是拿半份数据画出错的界面。
 */
export function briefOf(raw: string | undefined): NativeBrief | null {
  return briefOfParams(parseGenerationParams(raw))
}

/**
 * 同上，但从**已解析的参数对象**读（`generate.ts` 的 `generateAsset` 手上就是
 * `GenerateParams`，不必为了判前缀退场再串行化一遍）。
 */
export function briefOfParams(params: object | null | undefined): NativeBrief | null {
  if (params === null || params === undefined) return null
  const value = (params as Record<string, unknown>).brief
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.v !== NATIVE_BRIEF_VERSION) return null
  const brief: NativeBrief = {
    v: NATIVE_BRIEF_VERSION,
    // 三个母语字段允许空串：用户可能先选风格再写描述，空槽是合法中间态。
    scene: typeof record.scene === 'string' ? record.scene : '',
    cameraText: typeof record.cameraText === 'string' ? record.cameraText : '',
    audio: typeof record.audio === 'string' ? record.audio : '',
    look: readLook(record.look),
  }
  if (Array.isArray(record.acceptance)) {
    const acceptance: string[] = []
    for (const entry of record.acceptance as unknown[]) {
      const line = str(entry)
      if (line !== undefined) acceptance.push(line)
    }
    if (acceptance.length > 0) brief.acceptance = acceptance
  }
  const sourceShotId = str(record.sourceShotId)
  if (sourceShotId !== undefined) brief.sourceShotId = sourceShotId
  const sourceHash = str(record.sourceHash)
  if (sourceHash !== undefined) brief.sourceHash = sourceHash
  const briefRev = str(record.briefRev)
  if (briefRev !== undefined) brief.briefRev = briefRev
  const syncedRev = str(record.syncedRev)
  if (syncedRev !== undefined) brief.syncedRev = syncedRev
  const forwards = str(record.forwards)
  if (forwards !== undefined) brief.forwards = forwards
  return brief
}

/**
 * brief 的稳定短指纹（复用 `promptRevOf` 的 FNV-1a，口径与 `promptRev` 同源）。
 *
 * 只对**影响英文内容**的字段取指纹：三个母语字段 + 四个选项。刻意**不含**
 * `sourceHash`（分镜更新不是「英文过期」，是「母语过期」，两种标记的处置不同）
 * 与 `forwards`（用户的一句要求不该让英文反复失效）、`briefRev` 与 `syncedRev` 自身
 * （同步状态是元数据，不是内容 —— 算进去会让「刚同步完」又判成过期）。
 */
export function briefRevOf(brief: NativeBrief): string {
  const look = brief.look
  const material = JSON.stringify([
    brief.scene,
    brief.cameraText,
    brief.audio,
    look.styleId ?? '',
    [look.rig?.body ?? '', look.rig?.lens ?? '', look.rig?.focal ?? '', look.rig?.aperture ?? ''],
    look.moves ?? [],
    look.pace ?? '',
  ])
  return promptRevOf(material)
}

/**
 * 把 brief 写回 `generationPrompt.params.brief`，返回新的 JSON 串。
 *
 * 返回 `null` = 原参数不可解析（旧数据 / 手改），调用方必须放弃这次写入——与
 * `withPromptField` / `withGenerationParam` 同一放弃纪律。**只写 brief 键**：
 * `briefRev` 由本函数顺带刷新（内容变了指纹必变），其余键（prompt / promptSpec /
 * shotNodeIds / 参考位）原样保留。
 */
export function withBrief(raw: string | undefined, brief: NativeBrief): string | null {
  const params = parseGenerationParams(raw)
  if (params === null) return null
  const briefRev = briefRevOf(brief)
  // 显式给了 `syncedRev` 就用它（重写成功后由调用方回填）；没给 = **以本次内容为基线**
  // （载入快照 / 首次落盘）。`patchBrief` 走的是「合并后的 brief 自带旧 syncedRev」，
  // 所以改内容会自动变脏，这正是不变量：改母语 ⇒ 英文过期。
  const syncedRev = brief.syncedRev ?? briefRev
  const next: NativeBrief = { ...brief, v: NATIVE_BRIEF_VERSION, briefRev, syncedRev }
  return JSON.stringify({ ...params, brief: next })
}

/**
 * 合并式写 brief（只改传入的键）—— UI 逐字段提交时用，避免把整份对象搬来搬去。
 *
 * 无既有 brief 时以空母语三字段起底（`look` 空），因此**不会**让 legacy 节点凭空
 * 变成「有 brief」（那需要显式 `withBrief` 落快照）。
 */
export function patchBrief(
  raw: string | undefined,
  patch: Partial<Omit<NativeBrief, 'v' | 'look'>> & { look?: Partial<BriefLook> },
): string | null {
  const current = briefOf(raw)
  if (current === null) return null
  const merged: NativeBrief = {
    ...current,
    ...patch,
    look: { ...current.look, ...(patch.look ?? {}) },
  }
  // `undefined` 显式传入 = 删该键（清空风格 / 清空节奏），不写空串。
  if (patch.look !== undefined) {
    const look: BriefLook = { ...current.look, ...patch.look }
    for (const key of Object.keys(patch.look) as (keyof BriefLook)[]) {
      if (patch.look[key] === undefined) delete look[key]
    }
    merged.look = look
  }
  return withBrief(raw, merged)
}

/**
 * 重写成功后的回写：标记「英文已同步到 `syncedRev`」，并清掉本次修改要求。
 *
 * 为什么单独给一个函数而不是让调用方自己拼 `patchBrief`：这一步有两个必须同时发生的
 * 事实（同步标记 + 清 `forwards`），漏掉后者会让同一条「修改要求」在下次重写时**再被
 * 喂一遍**（用户只要不改描述，每次都收到那条已经生效过的要求）。`forwards` 是「这次
 * 的要求」，不是「持续的要求」，语义上必须一次性。
 *
 * `syncedRev` 由**重写方**给定（它重写的是哪一版 brief），不是现场重算——重写期间用户
 * 又改了母语时，现场 `briefRevOf` 已经变了，写进去会把旧英文标成「已同步」（最坏的一种
 * 静默不一致）。返回 `null` = 参数不可解析，调用方放弃写入。
 */
export function markBriefSynced(raw: string | undefined, syncedRev: string): string | null {
  const params = parseGenerationParams(raw)
  if (params === null) return null
  const brief = briefOfParams(params)
  if (brief === null) return null
  const next: NativeBrief = { ...brief, briefRev: briefRevOf(brief), syncedRev }
  delete next.forwards
  return JSON.stringify({ ...params, brief: next })
}

/**
 * 英文是否过期（`briefRev ≠ promptRev`）。
 *
 * `promptRev` 由 `withPromptField` 在提示词变更时刷新（CV-516）；本判据与它同源，
 * 不发明第二套版本链。无 brief 的节点恒返回 `false`（legacy 不参与）。
 */
export function isBriefStale(raw: string | undefined): boolean {
  return isBriefStaleParams(parseGenerationParams(raw))
}

/**
 * 同上，吃已解析参数（发送侧唯一调用形态 —— `generate.ts` 手上就是
 * `GenerateParams`，为了判一次过期再串行化一遍是白花钱）。
 */
export function isBriefStaleParams(params: object | null | undefined): boolean {
  const brief = briefOfParams(params)
  if (brief === null) return false
  // 没有同步记录 = 不敢假设英文是新的（宁可多标一次过期，也不放旧英文出去）。
  if (brief.syncedRev === undefined) return true
  return brief.syncedRev !== briefRevOf(brief)
}

/* =========================== 分镜卡正文反解 ===========================
 *
 * 卡面模板在 `storyboard-seed.ts` 的 `shotCardText`：`【镜 N】视觉` / `【运镜】` /
 * `【声音】` / `【旁白】` / `【面部】` / `【英文 prompt】`。契约 §8.4 明确要求渲染器
 * 与解析器共享这一份定义 —— 所以反解用同一批标签，不另抄一套名字。
 */

/** 卡面字段标签（与 `SHOT_TEXT_LABELS` 逐字符同构，此处只取反解用到的四项）。 */
export const SHOT_CARD_LABELS = {
  visual: '视觉',
  camera: '运镜',
  audio: '声音',
} as const

/**
 * 卡面第一行的视觉标签形态：`【镜 3】画面…`。
 *
 * ⚠️ 别按 `SHOT_TEXT_LABELS.visual`（`视觉`）去反解：`shotCardText` 的第一行是把
 * **镜号**和画面拼在一起的 `【镜 N】…`，`视觉` 这个键在模板里根本没被渲染出来。
 * 按 `视觉` 找会永远匹配不上——这正是「写得进、读不回」的经典形态。
 */
const VISUAL_LINE_RE = /^\s*【镜\s*(\d+)】([\s\S]*)$/u
const VISUAL_LABEL_LINE_RE = /^\s*【视觉】([\s\S]*)$/u

/** 卡面反解结果。 */
export interface ShotCardFields {
  /** 母语画面。 */
  visual: string
  /** 母语运镜描述。 */
  camera: string
  /** 母语声音。 */
  audio: string
}

/**
 * 从分镜卡正文反解母语三字段。
 *
 * 返回 `null` = 不像分镜卡（连【视觉】都没有）——调用方走「无血缘」分支，不猜。
 * 宽容面：字段顺序无关、缺字段给空串（老卡可能没有运镜/声音行）、`—` 占位符
 * 视为空（`shotCardText` 对空值渲染 `—`）。
 */
export function parseShotCardText(text: string): ShotCardFields | null {
  const lines = text.split('\n')
  const clean = (body: string): string => {
    const trimmed = body.trim()
    return trimmed === '—' ? '' : trimmed
  }
  const pickLabel = (label: string): string | undefined => {
    for (const line of lines) {
      const match = new RegExp(`^\\s*【${label}】([\\s\\S]*)$`, 'u').exec(line)
      if (match === null) continue
      return clean(match[1] as string)
    }
    return undefined
  }
  // 视觉先按卡面真实形态（`【镜 N】画面`）找，再退一步认 `【视觉】`（未来模板若拆分）。
  let visual: string | undefined
  for (const line of lines) {
    const match = VISUAL_LINE_RE.exec(line) ?? VISUAL_LABEL_LINE_RE.exec(line)
    if (match === null) continue
    visual = clean(match[match.length - 1] as string)
    break
  }
  if (visual === undefined) return null
  return {
    visual,
    camera: pickLabel(SHOT_CARD_LABELS.camera) ?? '',
    audio: pickLabel(SHOT_CARD_LABELS.audio) ?? '',
  }
}

/**
 * 从分镜卡正文生成一份 brief 快照。
 *
 * `sourceShotId` = 卡节点 id；`sourceHash` = 卡正文指纹；`look` 留空（选项本来就
 * 不在卡上）。返回 `null` = 卡正文不像分镜卡。
 */
export function snapshotBriefFromCard(cardText: string, cardNodeId: string): NativeBrief | null {
  const fields = parseShotCardText(cardText)
  if (fields === null) return null
  return {
    v: NATIVE_BRIEF_VERSION,
    scene: fields.visual,
    cameraText: fields.camera,
    audio: fields.audio,
    look: {},
    sourceShotId: cardNodeId,
    sourceHash: promptRevOf(cardText),
  }
}

/**
 * 载入分镜时的 `look` 合并（**唯一一次跨通道搬运**，修的是产生路径）。
 *
 * 场景：用户在「无 brief」状态下用底栏面板设过摄像机（存成 `params.cameraPrefix`
 * 拼串），然后点「从分镜载入」。改造前这里保留 `look` 却**不搬**前缀 —— 于是
 * 前缀被发送侧 `retirePrefixes` 退场、底栏整块又被 `brief !== null` 摘掉、
 * `brief.look.rig` 还是空的 ⇒ 值在库里、发送不生效、界面上没有入口能改回来。
 * **那不是「清空」，是蒸发。**
 *
 * 规则：
 * - `look.rig` 已有值 ⇒ 一律不动（用户手填的比旧前缀可信）；
 * - `rig` 为空且 `cameraPrefix` 非空 ⇒ `parseRigPrefix` 搬进来；
 * - 前缀本身**不删**（退场 ≠ 删除），历史重放仍能读到原值。
 */
export function mergeLoadedLook(
  previousLook: BriefLook | undefined,
  params: object | null | undefined,
): BriefLook {
  const look: BriefLook = { ...(previousLook ?? {}) }
  if (readRig(look.rig) !== undefined) return look
  const raw = params !== null && typeof params === 'object'
    ? (params as Record<string, unknown>).cameraPrefix
    : undefined
  const migrated = parseRigPrefix(typeof raw === 'string' ? raw : '')
  if (Object.keys(migrated).length === 0) return look
  return { ...look, rig: migrated }
}

/**
 * 分镜是否已更新（`sourceHash ≠ 当前卡正文指纹`）。
 *
 * 无 brief / 无 sourceHash 恒 `false`（没有快照就谈不上过期）。翻页只做**标记**，
 * 不自动覆盖——用户改过的节点被上游冲掉比标记不刷新更坏。
 */
export function isSourceStale(brief: NativeBrief, cardText: string | undefined): boolean {
  if (brief.sourceHash === undefined) return false
  if (cardText === undefined) return false
  return brief.sourceHash !== promptRevOf(cardText)
}

/**
 * 视频节点是否走 brief 通道（发送侧前缀退场的唯一判据）。
 *
 * 只认 `toolName` 是两条视频生成车道 + brief 合法。图片四车道与老视频节点
 * 恒 `false` ⇒ `composeImagePrompt` 行为逐字节不变（方案 §3）。
 */
export function isBriefDriven(toolName: string | undefined, raw: string | undefined): boolean {
  return isBriefDrivenParams(toolName, parseGenerationParams(raw))
}

/** 同上，吃已解析参数（发送侧唯一调用形态）。 */
export function isBriefDrivenParams(
  toolName: string | undefined,
  params: object | null | undefined,
): boolean {
  if (toolName !== 'video_generate' && toolName !== 'video_composite') return false
  return briefOfParams(params) !== null
}

/** 风格 / 运镜 / 节奏的 id → 显示名（UI 与重写指令共用；找不到 id 原样回显）。 */
export function lookLabelsOf(
  look: BriefLook,
  resolve: {
    style?: (id: string) => string | undefined
    move?: (id: string) => string | undefined
    pace?: (en: string) => string | undefined
  },
): { style?: string; moves: string[]; pace?: string } {
  const out: { style?: string; moves: string[]; pace?: string } = { moves: [] }
  if (look.styleId !== undefined) out.style = resolve.style?.(look.styleId) ?? look.styleId
  if (look.pace !== undefined) out.pace = resolve.pace?.(look.pace) ?? look.pace
  for (const id of look.moves ?? []) out.moves.push(resolve.move?.(id) ?? id)
  return out
}
