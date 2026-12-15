/**
 * 分镜卡指针前置校验（CV-500 · T-22）。
 *
 * ## 为什么这条判据必须前置
 *
 * 真机教训（session-a9ab6265）：手写 manifest 路线的分镜卡**指针为空**，托盘不认这些产物，
 * 于是模型开始「伪造一个 group 节点冒充托盘」—— 用户看到的是一堆散在图上的 mp4，
 * 而每一镜的版本关系（replaces）彻底失效。
 *
 * web-native 镜同样是「一镜一产物」，同样要进分镜托盘。所以绑卡之前先问三个问题：
 * ① 这个 shotId 能不能对位到某一镜（`S2-Sh1` → sbRef 末段为 `S2-Sh1` 的卡；
 *    `shot-03` → 第 3 镜）；
 * ② 画布上有没有这张分镜卡；
 * ③ 这张卡上有没有 `segmentRef`（指回 `spec.sections[]` 的那根指针）。
 *
 * 三条任一不成立 ⇒ **不绑**并说清怎么修，绝不用「先挂上去再说」蒙混过去 —— 挂错托盘的
 * 产物比没挂更难收拾（版本链从此有两条）。
 *
 * ## 为什么对位要先看 `sbRef` / 标题里的镜 id，而不是镜号
 *
 * 节点 id 是 append 时现铸的（重试会换一批），`sbRef` 末段与标题里的镜 id 段才是用户与
 * 故事板共用的稳定坐标（`resolveShotRefs` 走的也是这条路）。镜号只在 shotId 自带全局号
 * （`shot-03`）时才作兜底 —— 故事板镜 id 是 `S{场次}-Sh{场内镜序}`，尾数字不是全局镜号，
 * 见 `SCENE_SCOPED_SHOT_ID`。本模块只做**只读判定**，不写画布（写口唯一）。
 */

import { isShotCard } from '../contracts/canvas.js'

/** 分镜卡在画布上的最小形状（只读判定用，避免依赖 StudioCanvasNode 全量字段）。 */
export interface ShotCardNodeLike {
  readonly id: string
  readonly title?: string | undefined
  readonly toolName?: string | undefined
  /** 段指针：指回 `spec.sections[]`（`segmentRef`，见 contracts/canvas.ts R11-B3）。 */
  readonly segmentRef?: string | undefined
  /** 故事板指针（`sbRef`，指回故事板的某镜）。 */
  readonly sbRef?: string | undefined
}

/**
 * 场次内镜 id 形态（`S2-Sh1` = 第 2 场第 1 镜）。
 *
 * 尾数字是「**场内**第几镜」，不是全局镜号 —— 拿它当镜号会把 `S2-Sh1` / `S3-Sh1`
 * 全部对到「分镜 1」上。2026-12-15 真机（冰块气泡会话，故事板镜 id 正是
 * `S1-Sh1`/`S2-Sh1`/…）：5 镜只建出 2 个托盘，S2/S3 的成片与封面全挤进分镜 1/2。
 * 这类 id 只允许按**结构**对卡（`sbRef` 末段 / 标题里的镜 id 段），不参与数字匹配。
 */
const SCENE_SCOPED_SHOT_ID = /^S\d+-Sh\d+$/iu

/** `shot-03` / `shot3` / `S03` → 3；`S2-Sh1` 这类场次内镜 id 与取不到的都返回 undefined。 */
export function shotNumberOf(shotId: string): number | undefined {
  const trimmed = shotId.trim()
  if (SCENE_SCOPED_SHOT_ID.test(trimmed)) return undefined
  const match = /(\d+)\s*$/u.exec(trimmed)
  if (match === null) return undefined
  const value = Number(match[1])
  return Number.isInteger(value) && value > 0 ? value : undefined
}

/**
 * `sbRef` 末段 = 故事板镜 id（`04:S2/shots/S2-Sh1` → `S2-Sh1`）。
 *
 * 这是分镜卡能给出的**最权威**镜标识（`storyboard-seed` 落地时写在卡上，与
 * `web_render_shot` 的 `shotId` 同源），对卡必须优先走它。
 */
export function shotIdOfSbRef(sbRef: string | undefined): string | undefined {
  if (sbRef === undefined) return undefined
  const tail = sbRef.split('/').filter((part) => part !== '').pop()
  return tail === undefined || tail === '' ? undefined : tail
}

/** 标题里的镜 id 段（`分镜 3 · S2-Sh1 · 固定` → `S2-Sh1`）；运镜名不算。 */
function titleShotIdOf(title: string | undefined): string | undefined {
  if (title === undefined) return undefined
  return title.split('·').map((part) => part.trim()).find((part) => SCENE_SCOPED_SHOT_ID.test(part))
}

/** 从分镜卡标题里读镜号（`分镜 3 · 开场` / `S3 开场`）。 */
export function cardShotNumberOf(title: string | undefined): number | undefined {
  if (title === undefined) return undefined
  const cn = /分镜\s*(\d+)/u.exec(title)
  if (cn !== null) return Number(cn[1])
  const short = /(?:^|\s)S(\d+)(?:\s|$)/u.exec(title)
  return short === null ? undefined : Number(short[1])
}

export interface PointerVerdict {
  readonly ok: boolean
  /** 对位到的镜号（拿不到时 undefined）。 */
  readonly shotNo: number | undefined
  /** 对位到的分镜卡 id（画布上没有时为 undefined）。 */
  readonly cardId: string | undefined
  readonly issues: readonly string[]
  /** 给模型看的修法（ok 时为空）。 */
  readonly fixHint: string | undefined
}

/**
 * 判这张分镜卡能不能承接 web-native 产物。
 *
 * 对位分两级，**顺序不能换**：
 * 1. **结构对位**（`sbRef` 末段 == shotId，其次标题里的镜 id 段 == shotId）——
 *    `S2-Sh1` 这类场次内镜 id 的唯一正确路线，与 `resolveShotRefs` 的 tier 3/4 同源；
 * 2. 退回镜号：只有 shotId 自己带全局镜号（`shot-03` / `3`）时成立；`Sx-Shy` 由
 *    `shotNumberOf` 直接返回 undefined，绝不按尾数字猜（猜错 = 绑错托盘，见
 *    `SCENE_SCOPED_SHOT_ID` 的注释）。
 *
 * `requireSegmentRef` 默认 true：spec 指针是「对着这张卡说话」能唯一落段的前提；
 * 只有调用方明确只做视觉落卡（不参与 spec 编辑）时才允许放宽。
 */
export function judgeShotCardPointer(
  nodes: readonly ShotCardNodeLike[],
  shotId: string,
  options: { readonly requireSegmentRef?: boolean } = {},
): PointerVerdict {
  const requireSegmentRef = options.requireSegmentRef !== false
  const wanted = shotId.trim()
  const cards = nodes.filter((node) => isShotCard(node))
  const exact = cards.find((node) => shotIdOfSbRef(node.sbRef) === wanted)
    ?? cards.find((node) => titleShotIdOf(node.title) === wanted)
  const shotNo = exact !== undefined
    ? cardShotNumberOf(exact.title) ?? shotNumberOf(shotId)
    : shotNumberOf(shotId)
  if (exact === undefined && shotNo === undefined) {
    return {
      ok: false,
      shotNo: undefined,
      cardId: undefined,
      issues: [`shotId \`${shotId}\` 里没有镜号（形如 shot-03），也不是画布上任何分镜卡的 sbRef 镜 id，无法对位`],
      fixHint: '用故事板里的镜 id（`list_shots` 可见，如 `S2-Sh1`）或形如 `shot-03` 的镜号；不要猜',
    }
  }
  const card = exact ?? cards.find((node) => cardShotNumberOf(node.title) === shotNo)
  if (card === undefined) {
    return {
      ok: false,
      shotNo,
      cardId: undefined,
      issues: [`画布上没有第 ${String(shotNo)} 镜的分镜卡（标题需含「分镜 ${String(shotNo)}」）`],
      fixHint: '先写分镜（`write_storyboard` 落地会自动建分镜卡），再渲这一镜；不要手工 append 假卡',
    }
  }
  const issues: string[] = []
  let blocking = false
  if (requireSegmentRef && (card.segmentRef === undefined || card.segmentRef.trim() === '')) {
    issues.push(`分镜卡 \`${card.id}\` 的 \`segmentRef\` 为空（没指回 spec 段）`)
    blocking = true
  }
  if (card.sbRef === undefined || card.sbRef.trim() === '') {
    // 故事板指针缺失只作提示：老项目里确实存在没有 sbRef 的卡，硬拒会把它们全锁死。
    issues.push(`分镜卡 \`${card.id}\` 没有 \`sbRef\`（故事板指针为空，版本溯源会断，不阻断绑卡）`)
  }
  return {
    ok: !blocking,
    // 结构命中的卡可能没有「分镜 N」标题（老项目），此时镜号缺失但不影响绑卡。
    shotNo: shotNo ?? cardShotNumberOf(card.title),
    cardId: card.id,
    issues,
    // CV-500 P1-1：这里必须只写**真实存在的工具名**。旧文案指向 `scaffold_from_spec` /
    // `bindSegmentRefs` —— 工具表里根本没有这两个名字，模型照着修只会撞墙后躺平；
    // 而立刻能解决的动作（attach_canvas_asset 手动登记）从没出现在回执里。
    fixHint: !blocking
      ? undefined
      : '立刻可用的修法：`attach_canvas_asset({ path: \'<镜 mp4 路径>\', shotRefs: [\'' + card.id + '\'] })` 手动登记这一镜（不依赖段指针）；'
        + '或补段指针后再绑托盘：`scaffold_manifest` 建 spec（每镜一段）后用 `patch_spec_section` 对齐。不要猜一个段',
  }
}
