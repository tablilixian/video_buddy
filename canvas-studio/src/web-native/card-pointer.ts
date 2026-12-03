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
 * ① 这个 shotId 能不能对位到某一镜（`shot-03` → 第 3 镜）；
 * ② 画布上有没有这张分镜卡；
 * ③ 这张卡上有没有 `segmentRef`（指回 `spec.sections[]` 的那根指针）。
 *
 * 三条任一不成立 ⇒ **不绑**并说清怎么修，绝不用「先挂上去再说」蒙混过去 —— 挂错托盘的
 * 产物比没挂更难收拾（版本链从此有两条）。
 *
 * ## 为什么用标题里的「分镜 N」而不用节点 id
 *
 * 节点 id 是 append 时现铸的（重试会换一批），标题里的镜号才是用户与故事板共用的稳定坐标；
 * `resolveShotRefs` 走的也是这条路。本模块只做**只读判定**，不写画布（写口唯一）。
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

/** `shot-03` / `shot3` / `S03` → 3；取不到返回 undefined。 */
export function shotNumberOf(shotId: string): number | undefined {
  const match = /(\d+)\s*$/u.exec(shotId)
  if (match === null) return undefined
  const value = Number(match[1])
  return Number.isInteger(value) && value > 0 ? value : undefined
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
 * `requireSegmentRef` 默认 true：spec 指针是「对着这张卡说话」能唯一落段的前提；
 * 只有调用方明确只做视觉落卡（不参与 spec 编辑）时才允许放宽。
 */
export function judgeShotCardPointer(
  nodes: readonly ShotCardNodeLike[],
  shotId: string,
  options: { readonly requireSegmentRef?: boolean } = {},
): PointerVerdict {
  const requireSegmentRef = options.requireSegmentRef !== false
  const shotNo = shotNumberOf(shotId)
  if (shotNo === undefined) {
    return {
      ok: false,
      shotNo: undefined,
      cardId: undefined,
      issues: [`shotId \`${shotId}\` 里没有镜号（形如 shot-03），无法对位画布上的分镜卡`],
      fixHint: '把镜 id 改成带序号的形式（如 `shot-03`），或先用 `list_shots` 看画布上分镜卡的编号',
    }
  }
  const card = nodes.find((node) => isShotCard(node) && cardShotNumberOf(node.title) === shotNo)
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
    shotNo,
    cardId: card.id,
    issues,
    // CV-500 P1-1：这里必须只写**真实存在的工具名**。旧文案指向 `scaffold_from_spec` /
    // `bindSegmentRefs` —— 工具表里根本没有这两个名字，模型照着修只会撞墙后躺平；
    // 而立刻能解决的动作（attach_canvas_asset 手动登记）从没出现在回执里。
    fixHint: !blocking
      ? undefined
      : '立刻可用的修法：`attach_canvas_asset({ path: \'<镜 mp4 路径>\', shotRefs: [' + String(shotNo) + '] })` 手动登记这一镜（不依赖段指针）；'
        + '或补段指针后再绑托盘：`scaffold_manifest` 建 spec（每镜一段）后用 `patch_spec_section` 对齐。不要猜一个段',
  }
}
