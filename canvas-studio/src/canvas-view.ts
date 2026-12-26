/**
 * Pure canvas-view helpers shared by the Host persistence layer and the
 * browser store: viewport validation for `canvas.json` v3 documents and the
 * overlap-free auto-arrange grid. Kept free of runtime imports so the Host
 * tsc emit (`lib/canvas-view.js`) is directly testable under `node --test`.
 */
import type { StudioCanvasNode, StudioCanvasView } from './contracts/canvas.js'
import { VIEW_DEFAULTS, isShotCard, SEED_SHOT_TOOL, SEED_ANCHOR_TOOL } from './contracts/canvas.js'
import { legacyNaturalFrameSizeOf } from './canvas-aspect.js'
import { resolveSupersedeChainEnd } from './canvas-supersede-chain.js'

/** Zoom clamp range (matches the surface wheel/zoom clamp). */
export const MIN_VIEW_SCALE = 0.1
export const MAX_VIEW_SCALE = 5

/** Clamp a zoom factor into the supported range. */
export function clampViewScale(scale: number): number {
  return Math.min(MAX_VIEW_SCALE, Math.max(MIN_VIEW_SCALE, scale))
}

/** 画布可视区尺寸（「适配视野」与「整理布局」共用的唯一口径）。 */
export interface CanvasViewport {
  width: number
  height: number
}

/** 适配视野时给内容留的边距 —— 画布与整理布局共用一份，避免两处各写一个数。 */
export const FIT_PADDING = 60

/**
 * **适配视野的缩放下限**（CV-284：0.3 → 0.1）。
 * 自然像素规则下 1080p 的节点就有 1920px 宽，0.3 的下限会让 fit 视图大面积
 * 被下限挡住（clamped）—— 1920×1080 的卡在 0.1 下是 192px 宽，尚可辨认，
 * 「装不下」时优先让用户看见全貌；真正想细看的人还有滚轮/缩放按钮。
 */
export const FIT_MIN_SCALE = 0.1

/** 适配视野的结果：视口位移、比例，以及「是否被下限挡住（内容大于视口）」。 */
export interface FitResult {
  x: number
  y: number
  scale: number
  /** true = 按内容算出的比例低于 FIT_MIN_SCALE，已被抬到下限、内容会超出视口。 */
  clamped: boolean
}

/** 内容盒放进可视区能放到多大（不含上下限）。 */
function rawFitScale(box: { width: number; height: number }, viewport: CanvasViewport): number {
  const usableWidth = Math.max(1, viewport.width - FIT_PADDING * 2)
  const usableHeight = Math.max(1, viewport.height - FIT_PADDING * 2)
  return Math.min(usableWidth / Math.max(1, box.width), usableHeight / Math.max(1, box.height))
}

/**
 * CV-185：适配视野的**唯一实现**（原来这段数学写在 CanvasSurface 的 JSX 里，
 * 既没法单测，也没法被整理布局引用）。装得下就居中；装不下（比例被
 * FIT_MIN_SCALE 抬过）就**对齐内容左上角**—— 排完的布局是从左上开始读的，
 * 停在中间会让用户两头都要找。
 */
export function computeFitView(box: CanvasBox, viewport: CanvasViewport): FitResult {
  const raw = rawFitScale(box, viewport)
  const scale = clampViewScale(Math.max(raw, FIT_MIN_SCALE))
  const clamped = raw < FIT_MIN_SCALE
  if (clamped) {
    return { x: FIT_PADDING - box.x * scale, y: FIT_PADDING - box.y * scale, scale, clamped }
  }
  return {
    x: viewport.width / 2 - (box.x + box.width / 2) * scale,
    y: viewport.height / 2 - (box.y + box.height / 2) * scale,
    scale,
    clamped,
  }
}

/**
 * CV-286：把一个盒子的**中心**对齐到视口中心的视图（双击 image/video 节点
 * = 节点居中 + 100%，scale 传 1）。与 computeFitView 的居中分支同式，但
 * scale 由调用方指定（fit 是「算到装得下」，这里是「固定比例摆正中」）。
 */
export function centerViewOf(
  box: CanvasBox,
  viewport: CanvasViewport,
  scale = 1,
): { x: number; y: number; scale: number } {
  const s = clampViewScale(scale)
  return {
    x: viewport.width / 2 - (box.x + box.width / 2) * s,
    y: viewport.height / 2 - (box.y + box.height / 2) * s,
    scale: s,
  }
}

/**
 * Coerce an unknown parsed `view` value into a safe viewport. Returns
 * `undefined` when the value is absent or not an object, so callers can
 * distinguish "no saved view" (fit content instead) from a default one.
 * Invalid individual fields fall back to their defaults; scale is clamped.
 */
export function normalizeCanvasView(value: unknown): StudioCanvasView | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const numberOr = (candidate: unknown, fallback: number): number =>
    typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : fallback
  const boolOr = (candidate: unknown, fallback: boolean): boolean =>
    typeof candidate === 'boolean' ? candidate : fallback
  // P9.1 时间轴顺序：仅接受全字符串数组；非法（含混入非字符串）整体丢弃，
  // 客户端回退 createdAt 派生。
  const timeline = Array.isArray(raw.timeline) && raw.timeline.every(id => typeof id === 'string')
    ? raw.timeline as string[]
    : undefined
  // CV-006 合成勾选态：与 timeline 同一容忍策略——非法整体丢弃，缺省 = 全部纳入/
  // 不使用 BGM（老文档零迁移）。引用悬空不在此校验（节点表不在这里），客户端解析。
  const composeExcluded = Array.isArray(raw.composeExcluded) && raw.composeExcluded.every(id => typeof id === 'string')
    ? raw.composeExcluded as string[]
    : undefined
  const composeBgmNodeId = typeof raw.composeBgmNodeId === 'string' ? raw.composeBgmNodeId : undefined
  // REQ-036：历程瀑布流三字段 —— 与 timeline / composeExcluded 同一容忍策略，
  // 非法整体丢弃。REQ-040 A 期（2026-11-16 用户拍板 D1）：`waterfall` **缺省 = 开**
  // —— 历程视图升级为默认主视图，老文档 / 无 view 字段都进历程；**显式 false**
  // （用户切到自由画布）必须保真落盘，否则「切回自由画布」的选择无法记忆。
  // 故 waterfall 恒落字段（true / false 都不条件展开），showText / order 维持旧口径。
  const waterfall = boolOr(raw.waterfall, true)
  const waterfallShowText = boolOr(raw.waterfallShowText, false)
  const waterfallOrder = Array.isArray(raw.waterfallOrder) && raw.waterfallOrder.every(id => typeof id === 'string')
    ? raw.waterfallOrder as string[]
    : undefined
  return {
    x: numberOr(raw.x, VIEW_DEFAULTS.x),
    y: numberOr(raw.y, VIEW_DEFAULTS.y),
    scale: clampViewScale(numberOr(raw.scale, VIEW_DEFAULTS.scale)),
    layersOpen: boolOr(raw.layersOpen, VIEW_DEFAULTS.layersOpen),
    minimapVisible: boolOr(raw.minimapVisible, VIEW_DEFAULTS.minimapVisible),
    ...(timeline !== undefined ? { timeline } : {}),
    ...(composeExcluded !== undefined ? { composeExcluded } : {}),
    ...(composeBgmNodeId !== undefined ? { composeBgmNodeId } : {}),
    waterfall,
    ...(waterfallShowText ? { waterfallShowText } : {}),
    ...(waterfallOrder !== undefined ? { waterfallOrder } : {}),
  }
}

/**
 * CV-184：把一个世界坐标包围盒「带进视野」所需的**视图平移量**（不改缩放）。
 *
 * 屏幕坐标 = 世界坐标 × scale + view 偏移。轴向两端都不够就贴边，够就 0 ——
 * 返回的位移量因此是**最小值**：只在真的看不到时才动镜头，且动得刚好够。
 *
 * 比视野还大的盒子（放大后的关键帧很常见）不能贴边（贴边等于整个挪出去），
 * 规则改为：与可视区**完全不相交**才居中，否则不动 —— 用户已经在看它了。
 *
 * 纯函数，Host 与 client 共用，可直接单测。
 */
export function revealOffsetOf(
  box: { x: number; y: number; width: number; height: number },
  view: StudioCanvasView,
  viewport: { width: number; height: number },
  padding = 48,
): { dx: number; dy: number } {
  const axis = (worldStart: number, worldSize: number, offset: number, extent: number): number => {
    const scaled = worldSize * view.scale
    const screenStart = worldStart * view.scale + offset
    const screenEnd = screenStart + scaled
    const span = extent - padding * 2
    if (scaled > span) {
      const intersects = screenStart < extent - padding && screenEnd > padding
      if (intersects) return 0
      return extent / 2 - (worldStart + worldSize / 2) * view.scale - offset
    }
    if (screenStart < padding) return padding - screenStart
    if (screenEnd > extent - padding) return extent - padding - screenEnd
    return 0
  }
  return {
    dx: axis(box.x, box.width, view.x, viewport.width),
    dy: axis(box.y, box.height, view.y, viewport.height),
  }
}

/**
 * CV-284：内容在当前缩放下**装得进视口吗**（含 reveal 同款左右/上下 padding）。
 *
 * 自然像素规则下 1080p 节点（1968×1128 含 chrome）在 100% 视图比常见视口还大
 * —— `revealOffsetOf` 是纯平移，装不下时只能露一角，调用方据此改走
 * `computeFitView`（缩放），否则「带进视野」会被读成「只挪了一点、没反应」。
 */
export function fitsViewport(
  box: { x: number; y: number; width: number; height: number },
  view: StudioCanvasView,
  viewport: { width: number; height: number },
  padding = 48,
): boolean {
  return box.width * view.scale <= viewport.width - padding * 2
    && box.height * view.scale <= viewport.height - padding * 2
}

/** 把值夹进 [min, max]（max < min 时取 min —— 窗口比控件还小时不许倒挂）。 */
function clampTo(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** 输入框卡 / 就近工具条与节点边缘的间隙（演示 CHROME_GAP，屏幕 px @比例=1；随视觉比例缩放）。 */
export const CHROME_GAP = 12
/** 就近操作条与画布边缘的安全边距。 */
export const NODE_ACTION_MARGIN = 8

/**
 * chrome 比例补偿的分母 —— **横档媒体区宽度**（CV-508 起 768）。
 *
 * 补偿的由来：演示稿把节点钉死在 620px 固定盒上，工具条/输入卡的字号都是针对
 * 那个基准调的观感；CV-284 起节点宽度随图变（自然像素 1280/1920），同样的绝对
 * CSS px 相对节点就越看越小。chrome 需要一个与节点宽度成正比的补偿系数把比值
 * 拉回基准 —— 见 `chromeScaleOf`。
 *
 * CV-508：节点宽度固定成三档（768 / 576 / 432）后，补偿系数也变成三个固定值。
 * 分母取**横档**宽 768 ⇒ 横档恰好 1:1（头 26 / 脚 22 px，与演示稿观感一致），
 * 方形 0.75×、竖档 0.75×（被下限夹住）。
 */
export const CHROME_REF_WIDTH = 768
/** 补偿系数下限：小节点（占位 308 / 极窄图）不缩到读不清字（14.5px×0.75 ≈ 10.9px）。 */
const CHROME_SCALE_MIN = 0.75
/**
 * 补偿系数上限：防超大节点/超宽容器把 chrome 放大成怪物字号。
 * 620×4 = 2480 —— 常见生成尺寸（512~2048）全部落在**精确补偿区**（465~2480px
 * 宽的节点比值与演示 1:1），只有超出此带才允许比值回退。
 */
const CHROME_SCALE_MAX = 4

/**
 * chrome 比例补偿系数 k = clamp(节点宽 / 620, 0.75, 4)。
 *
 * 卡与工具条的视觉比例 = `view.scale × k`（演示 `--chrome-scale` 语义的扩展：
 * 演示里 k 恒为 1，因为它的节点恒为 620）。间隙 CHROME_GAP 同乘 k ——
 * 保持「间隙/节点」比值与演示一致（12/620）。
 *
 * 纯函数：非法宽度（0 / 负 / 非有限）回退 1（不做补偿，等价旧口径）。
 */
export function chromeScaleOf(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return 1
  return clampTo(width / CHROME_REF_WIDTH, CHROME_SCALE_MIN, CHROME_SCALE_MAX)
}

/** 就近操作条的落点结果。 */
export interface NodeActionAnchorResult {
  /**
   * 屏幕坐标：工具条的**定位点** = 被横向夹过的节点中心（不是左上角）。
   * CSS `translate: -50% 0` 按定位点水平居中 —— 与演示 `--chrome-x` 同式。
   * `visible === false` 时无意义。
   */
  x: number
  /**
   * 屏幕坐标：工具条布局顶 = nodeTop − CHROME_GAP×visualScale − barH
   * （演示 `--tb-top`，visualScale = z×k）。工具条 transform-origin 为底边 ⇒
   * 布局底不随 scale 动，视觉底 = y + barHeight = nodeTop − CHROME_GAP×visualScale。
   */
  y: number
  /** 节点与可视区是否相交 —— 完全在视野外时不该冒出工具条。 */
  visible: boolean
  /**
   * 工具条的**最终视觉比例**（已含 z×k 与视口适配上限），调用方直接写进
   * 独立 `scale` 属性 —— 与 y/半宽夹取用的倍率严格同源。
   *
   * 视口适配上限 = (viewport宽 − 2×边距) / bar 布局宽：k 与 z 相乘后工具条
   * 可能在中等缩放下就比视口还宽（夹取只能居中、救不了两侧裁切），此时优先
   * 「整条留在屏内」（产品偏差：演示无限定，登记同 §九 口径）。
   */
  visualScale: number
}

/**
 * 就近操作条（节点工具条）的**屏幕几何唯一实现**。
 *
 * 为什么必须有这个纯函数：工具条渲染在 `.csCanvasLayer` **之外**（与 minimap 同层），
 * 尺寸因此不随画布缩放变形地量取（但视觉上随 z×k 视觉比例缩放 —— 独立 `scale` 属性）；
 * 位置只能由「节点矩形 × 视图变换」现算；而「贴顶翻到下方、贴边往里夹」这类边界
 * 一旦写进 JSX 就既没法单测、也会在下一处复用（比如 hover 卡）时被抄成第二份。
 * 屏幕坐标 = 世界坐标 × scale + view 偏移，与 `revealOffsetOf` 同一约定。
 *
 * 拍板（CV-283）：恒在节点上方，**不做纵向视口夹取、不再翻到下方**（演示同式：
 * 钉在视口会与图脱开）；只保留横向夹取（按工具条视觉半宽，偏差登记 §九）。
 *
 * @param box 节点在**画布坐标**下的矩形。
 * @param bar 工具条自身布局尺寸（屏幕 px @z=1，实测 offsetWidth/Height 回填）。
 */
export function nodeActionAnchor(
  box: CanvasBox,
  view: StudioCanvasView,
  viewport: CanvasViewport,
  bar: CanvasViewport,
): NodeActionAnchorResult {
  const left = box.x * view.scale + view.x
  const top = box.y * view.scale + view.y
  const width = box.width * view.scale
  const height = box.height * view.scale
  const visible = left < viewport.width && top < viewport.height
    && left + width > 0 && top + height > 0
  // 视觉比例 = z × 比例补偿 k，再按视口宽度封顶（见 NodeActionAnchorResult.visualScale）。
  const uncapped = view.scale * chromeScaleOf(box.width)
  const fit = bar.width > 0 && viewport.width > 2 * NODE_ACTION_MARGIN
    ? (viewport.width - 2 * NODE_ACTION_MARGIN) / bar.width
    : uncapped
  const visualScale = Math.max(Math.min(uncapped, fit), 0.05)
  // 纵向：恒贴节点上方，间隙 = CHROME_GAP×视觉比例（演示 placeChrome 的 --tb-top，
  // 演示中比例恒 z 因其 k=1）。bar.height 不乘：transform-origin 在底边，
  // 布局底本身不随 scale 移动，视觉底 = y + bar.height。
  const y = top - CHROME_GAP * visualScale - bar.height
  // 横向：与节点同轴居中（x 是定位点，CSS translate -50% 居中），按**视觉**半宽
  // （布局半宽×视觉比例）夹进视口两侧安全边距内。
  const center = left + width / 2
  const halfVisual = bar.width * visualScale / 2
  const minX = NODE_ACTION_MARGIN + halfVisual
  const maxX = Math.max(minX, viewport.width - NODE_ACTION_MARGIN - halfVisual)
  const x = clampTo(center, minX, maxX)
  return { x, y, visible, visualScale }
}

/**
 * P9.1 时间轴的有效顺序：优先持久化的 `timeline`（自动剔除已删除的节点 id），
 * 没入过列的节点（新建/旧文档）按 createdAt 追加在后。纯函数 —— Host 单测
 * 可直接跑，客户端渲染与 compose 的 clipIds 都以它为准。
 */
export function deriveTimelineOrder(
  nodes: readonly StudioCanvasNode[],
  timeline: readonly string[] | undefined,
): StudioCanvasNode[] {
  const byId = new Map(nodes.map(node => [node.id, node] as const))
  const ordered: StudioCanvasNode[] = []
  const seen = new Set<string>()
  if (timeline !== undefined) {
    for (const id of timeline) {
      if (seen.has(id)) continue
      const node = byId.get(id)
      if (node !== undefined) {
        ordered.push(node)
        seen.add(id)
      }
    }
  }
  for (const node of [...nodes].sort((left, right) => left.createdAt - right.createdAt)) {
    if (!seen.has(node.id)) {
      ordered.push(node)
      seen.add(node.id)
    }
  }
  return ordered
}

/* ===================== CV-223：镜位泳道布局 =====================
   分镜是短片画布的主角，「整理布局」的主干从 CV-185 的「按工具固定列」升级为
   「按镜号分行」：一个镜 = 一行，行内从左到右是 分镜卡 → 场景图×k → 关键帧 →
   视频/托盘 → 末帧；创意与源素材占头部行，文案/BGM/成片占右上尾区（demo
   canvas-layout-v2.html 定稿方案的移植）。镜号解析不出来的节点仍按泳道兜底
   落位，保证任何画布都不重叠。

   链式镜（下一镜用上一镜末帧续拍）不需要特殊处理：末帧与它的视频同镜同行，
   下一镜在下一行 —— 血缘边自然竖向衔接，不会把 18 个镜拉成 18 列。

   **分栏（验收反馈后确定）**：整块画布从左到右是
   ① 创意（创意 / 参考图 / 剧本 / 定妆照）→ ② 分镜（卡 → 场景图×k → 关键帧 →
   视频·托盘 → 末帧，按镜号纵向）→ ③ 音乐 → ④ 文案·成片（没有内容的栏自然塌缩）。
   **每栏各有一根纵向游标**：顶对齐、按自己的行高序列向下排，只有分镜栏内部按镜号
   成行。这一条是关键 —— 早期用"全局行号"时，创意栏的第 3 个素材会与分镜栏的第 3
   行硬对齐在一条水平线上，看过去糊成一团；各栏行高序列不同，排几行就自然错开。

   ⚠️ **分镜行里目前只有「绑镜的图」**：图的归属只看**有没有绑镜**（agent 传 shotRefs
   ⇒ 解析进 shotNodeIds ⇒ 并入 sourceIds ⇒ 血缘含分镜卡），绑了进关键帧泳道、没绑
   一律创意栏 ⇒ **LANE_SCENE（场景图泳道）暂时空置**（下面那些「场景子泳道行内横排」
   的分支代码就是给它留的）。等 agent 能在生成时声明"这张是场景参考还是构图关键帧"，
   它才会重新有内容。 */

/** 泳道之间、以及同行同泳道相邻单元之间的横向间距。
    验收反馈「节点左右太挤」⇒ 由 48 放宽到 80（行内更松，血缘边有走线余量）。
    只放宽横向：纵向仍走 ARRANGE_GAP_Y，保持行距紧凑。 */
const ARRANGE_GAP_X = 80
/** 分块（栏）之间额外拉开的横向间距 —— 要比栏内大，"几大块"才看得出来。 */
const ARRANGE_ZONE_GAP = 140
const ARRANGE_GAP_Y = 48
const ARRANGE_ORIGIN = 40
/** 同镜多张场景图行内横排的子泳道间距。 */
const ARRANGE_SCENE_GAP = 12
/** 被取代节点钉在取代者正下方时的间距。 */
const ARRANGE_SUPERSEDE_GAP = 6

/**
 * 段产物虚拟格的尺寸（自由画布的「片段」格）。
 *
 * 布局（reserve）与渲染（摆格）必须同一份常量 —— 两端各写一个数字，永远是
 * 「预留了一格 480、画出来 960」这类错位。尺寸取 480×270（= 视频卡契约宽），
 * 与同行的台词卡同宽，行高不至于被这一格撑爆。
 */
export const SEGMENT_CELL_WIDTH = 768
export const SEGMENT_CELL_HEIGHT = 432

/** 泳道号：决定 X 分栏，从左到右。 */
const LANE_SOURCE = 0 // ① 创意·源：创意 / 上传素材 / 全局锚（风格·场景锚）
const LANE_SCRIPT = 1 // ② 剧本·定妆
const LANE_CARD = 2   // ③ 分镜卡
const LANE_SCENE = 3  // ④ 场景图（行内横排子泳道）
const LANE_KF = 4     // ⑤ 关键帧
const LANE_SHOT = 5   // ⑥ 镜头视频 / 素材托盘
const LANE_SEGMENT = 6 // ⑦ 段产物（虚拟格，不是节点；2026-11-25 起自由画布也排它）
const LANE_FRAME = 7  // ⑧ 末帧
const LANE_VOICE = 8  // ⑨ 配音（绑镜的台词）
const LANE_MUSIC = 9  // ⑩ 音乐（独立分栏，留给无 toolName 的 agent 音频）
const LANE_POST = 10  // ⑪ 后期：文案 + BGM（写脚本与配乐同列，边竖着走而非右→左）
const LANE_FILM = 11  // ⑫ 成片（兜底泳道）

/** 分块：栏间 X 分离，**每栏顶对齐、用自己的纵向游标向下排**。
    只有分镜栏内部按镜号成行（同镜横向排开），其余栏都是「素材堆」。
    2026-11-25：分镜栏扩到 LANE_VOICE —— 段产物格与「绑镜的台词」都属这一行。 */
const ZONE_CREATIVE = 0 // 创意：LANE_SOURCE + LANE_SCRIPT
const ZONE_SHOT = 1     // 分镜：LANE_CARD ~ LANE_VOICE
const ZONE_MUSIC = 2    // 音乐
const ZONE_FILM = 3     // 文案·成片
const zoneOfLane = (lane: number): number =>
  lane <= LANE_SCRIPT ? ZONE_CREATIVE
    : lane <= LANE_VOICE ? ZONE_SHOT
      : lane === LANE_MUSIC ? ZONE_MUSIC : ZONE_FILM

/** 镜号解析：title 里的「分镜 N」。解析不出返回 undefined。 */
function shotNumberOfTitle(title: string | undefined): number | undefined {
  const match = /分镜\s*(\d+)/.exec(title ?? '')
  return match !== null ? Number(match[1]) : undefined
}

/**
 * 镜号传播与关键帧判据的**共享语义**（REQ-036 抽公共）。
 *
 * `arrangeCanvas`（CV-223 整理布局）与 `computeWaterfallLayout`（REQ-036 历程
 * 瀑布流）都要回答同一组问题——「这个节点属于第几镜」「这张图是不是绑镜关键帧」。
 * 语义只有一份：本函数是唯一实现，两个布局函数共同调用（CV-224 注释的既定
 * 纪律：渲染层/布局层自己再解析一遍镜号，就是第二份实现，那条路不走）。
 *
 * 四趟传播（前三趟与原 arrangeCanvas 内联版逐语义一致）：
 *   ① 分镜卡：title 解析「分镜 N」→ 登记镜号；
 *   ② 视频：血缘里能找到已登记的分镜卡 → 继承镜号（compose 成片除外）；
 *   ③ 末帧（extract_last_frame）：血缘里的视频已登记 → 继承；其余 image：
 *      血缘直接引用分镜卡 ⇒ 判为**绑镜关键帧**并继承镜号（2026-09-22 拍板：
 *      图只看「有没有绑镜」，不看「被谁消费」）；
 *   ④ 音频（配音）：血缘里能追到已登记镜号的节点 → 继承（2026-11-25 并入；
 *      此前只有瀑布流分类内单独走查，整理布局漏掉 ⇒ 台词不进镜位行）。
 */
export interface ShotSemantics {
  /** nodeId → 镜号（含沿血缘传播所得）。 */
  readonly shotNo: ReadonlyMap<string, number>
  /** 绑镜关键帧 image 的 id 集合（血缘直接引用分镜卡的图）。 */
  readonly keyframes: ReadonlySet<string>
}

export function deriveShotSemantics(nodes: readonly StudioCanvasNode[]): ShotSemantics {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const shotNo = new Map<string, number>()
  const keyframes = new Set<string>()
  for (const node of nodes) {
    if (!isShotCard(node)) continue
    const no = shotNumberOfTitle(node.title)
    if (no !== undefined) shotNo.set(node.id, no)
  }
  for (const node of nodes) {
    if (node.kind !== 'video' || node.toolName === 'compose') continue
    const card = node.sourceIds.map(id => byId.get(id)).find(src => src !== undefined && shotNo.has(src.id))
    if (card !== undefined) shotNo.set(node.id, shotNo.get(card.id)!)
  }
  for (const node of nodes) {
    if (node.toolName === 'extract_last_frame') {
      const video = node.sourceIds.map(id => byId.get(id)).find(src => src !== undefined && shotNo.has(src.id))
      if (video !== undefined) shotNo.set(node.id, shotNo.get(video.id)!)
      continue
    }
    if (node.kind !== 'image') continue
    // 图引用分镜卡 = 绑了镜 = 该镜的关键帧（构图参考）。
    const card = node.sourceIds.map(id => byId.get(id)).find(src => src !== undefined
      && isShotCard(src) && shotNo.has(src.id))
    if (card !== undefined) {
      keyframes.add(node.id)
      // 顺手继承镜号 —— 不继承的话关键帧就没有行、会被下面的兜底排到画布最后
      // （原实现的隐藏缺陷：罗大佑画布一张关键帧都没有，所以一直没暴露）。
      shotNo.set(node.id, shotNo.get(card.id)!)
    }
  }
  // ④ 音频归镜（2026-11-25 并入；此前只在瀑布流分类内单独走查，整理布局没有）。
  // 配音（tts_voiceover）的血缘是 agent 现算的（generate.ts resolveSourceIds），
  // 不在前三趟传播链上 —— 漏掉它，整理布局会把台词甩到音乐列，分镜行中间空
  // 一条泳道（真机 canvas.json 复现：11 条配音 sourceIds 全部指向分镜卡，
  // 却全部排在 x=4060 的独立列）。
  // 用户上传的音频不归镜（laneOfNode 同口径：manual 归创意栏）。
  for (const node of nodes) {
    if (node.kind !== 'audio' || node.origin === 'manual' || shotNo.has(node.id)) continue
    const source = node.sourceIds.map(id => byId.get(id)).find(src => src !== undefined && shotNo.has(src.id))
    if (source !== undefined) shotNo.set(node.id, shotNo.get(source.id)!)
  }
  return { shotNo, keyframes }
}

/** One top-level layout unit: a node plus the children that travel with it. */
interface ArrangeUnit {
  node: StudioCanvasNode
  /** Child nodes (parentId === unit.id) translated with the unit. */
  children: StudioCanvasNode[]
  /** 泳道号（决定 X 分栏）。 */
  lane: number
  /** 镜号（仅托盘组在此解析；其余节点查 shotNo 表）。 */
  shot?: number
}

/** 单个节点的泳道（组的泳道另行按子代推断）。 */
function laneOfNode(
  node: StudioCanvasNode,
  shotNo: ReadonlyMap<string, number>,
  keyframes: ReadonlySet<string>,
  byId?: ReadonlyMap<string, StudioCanvasNode>,
  visited: ReadonlySet<string> = new Set(),
): number {
  switch (node.toolName) {
    case 'user_brief':                     return LANE_SOURCE
    case 'write_screenplay':
    case 'character_sheet':
    // 拍摄定稿是分镜卡的血缘父。旧实现没这一支 ⇒ text 兜底到最右的成片泳道 ⇒
    // 定稿→每张分镜卡全成右→左反向边（真实画布 4 条）。归剧本·定稿栏即消。
    case SEED_ANCHOR_TOOL:                 return LANE_SCRIPT
    case SEED_SHOT_TOOL:
    case 'submit_storyboard_for_approval': return LANE_CARD
    case 'extract_last_frame':             return LANE_FRAME
    // 文案与 BGM 同列（后期），成片另起一列。旧实现两者都在 LANE_FILM ⇒
    // 文案→成片竖线、文案→BGM 反向；拆开后前者跨列、后者同列竖线。
    case 'write_script':
    case 'music_generation':               return LANE_POST
    case 'compose':                        return LANE_FILM
    // 用户上传的参考视频：抽帧后的帧图与「风格归纳」便签都挂这个 toolName，同在创意栏。
    case 'upload_video':                   return LANE_SOURCE
    default: break
  }
  // 网页作品（kind=web）是用户上传的源素材（同上传图片/视频/音频），归创意·源栏，
  // 不落进成片栏 —— 它不参与生成与成片。
  if (node.kind === 'web') return LANE_SOURCE
  // 图只有两种归宿（2026-09-22 拍板）：**绑了镜的图** → 分镜区（关键帧泳道），其余
  // 一律创意区。判据与 generate.ts 的 operationTypeOf 同源 —— 没绑镜的 image_generate
  // 产物在那里被记成 'look'，含义正是「定妆 / 基调样张 / 场景概念图」。
  if (node.kind === 'image') {
    return keyframes.has(node.id) ? LANE_KF : LANE_SOURCE
  }
  // 音频按**来源**分栏（2026-09-22 与用户拍板）：用户上传的进创意栏（"我给的输入"），
  // agent 生成的音乐进音乐栏 —— 与图片 / 视频同一套规则，栏位静态可预测，不随血缘变化
  // 跳栏。上传音频的入口已实现（CV-241 单按钮「上传文件」/ 拖放分发，origin='manual'），
  // 若将来再出带 toolName 的新入口，须在 switch 里显式归位，否则会掉到成片栏去。
  if (node.kind === 'audio') {
    if (node.origin === 'manual') return LANE_SOURCE
    // 2026-11-25：绑镜的配音单独成列（排在段产物 / 末帧之后），与预览视图的
    // 「… → 视频 → 段 → 末帧 → 配音」同序；无镜号的 agent 音频仍是音乐栏。
    if (shotNo.has(node.id)) return LANE_VOICE
    return LANE_MUSIC
  }
  if (node.kind === 'video') {
    if (shotNo.has(node.id)) return LANE_SHOT
    // 手动上传的媒体素材（无 toolName）属于源素材，不是成片。
    if (node.toolName === undefined && node.origin === 'manual') return LANE_SOURCE
    return LANE_FILM
  }
  // 无 toolName 的文本便签（真实画布的「旁白与声音」）跟随血缘来源同列。旧实现
  // 兜底到最右成片列 ⇒ 从定稿拉一条横穿全图的长线。visited 防 A→B→A 环。
  if (node.kind === 'text' && node.toolName === undefined
    && byId !== undefined && !visited.has(node.id)) {
    const seen = new Set(visited)
    seen.add(node.id)
    for (const id of node.sourceIds) {
      const source = byId.get(id)
      if (source === undefined || source.id === node.id) continue
      return laneOfNode(source, shotNo, keyframes, byId, seen)
    }
  }
  return LANE_FILM
}

/**
 * 镜位行分组（CV-224 渲染层用）：哪些节点属于同一个镜。
 *
 * **只给成员、不给框坐标** —— 框必须跟着节点**当前的**坐标走。若这里返回"整理后"
 * 的框坐标，用户还没点整理布局时框就会画在空地上（节点还在原处），那是必然错位。
 * 渲染层拿到成员列表后自己算包围盒即可（min/max 是画图的本职）。
 */
export interface ShotLane {
  /** 镜号。 */
  readonly shot: number
  /** 该镜行内的顶层单元 id：分镜卡 / 关键帧 / 视频 / 托盘 / 末帧。 */
  readonly nodeIds: readonly string[]
}

/** 布局核心的完整产出。两个导出函数取的是**同一份**结果，不做第二遍计算。 */
interface ArrangeResult {
  readonly positions: Map<string, { x: number; y: number }>
  readonly shotLanes: readonly ShotLane[]
}

/**
 * 分镜素材托盘的**行内顺序**（2026-11-25 拍板：与视图预览的一行一镜同序）：
 * 关键帧 → 视频 → 末帧 → 台词 → 其余。
 *
 * 托盘里没有分镜卡（它是组的归属锚点、在行内第一格），所以只排它的产物类成员。
 * 「整理托盘」（tidyShotGroupLayout）与「整理布局」（planShotTrayRow）共用这一份
 * 顺序 —— 两个入口排出来的托盘必须是同一个形状，否则用户点哪个都对不上。
 */
const SHOT_TRAY_ORDER = { keyframe: 1, video: 2, frame: 3, voice: 4, other: 5 } as const

function shotTrayRoleOf(node: StudioCanvasNode): number {
  if (node.kind === 'audio') return SHOT_TRAY_ORDER.voice
  if (node.toolName === 'extract_last_frame') return SHOT_TRAY_ORDER.frame
  if (node.kind === 'video') return SHOT_TRAY_ORDER.video
  if (node.kind === 'image') return SHOT_TRAY_ORDER.keyframe
  return SHOT_TRAY_ORDER.other
}

/** 分镜托盘在「一行一镜」里的排法：行内顺序 + 托盘自身尺寸。 */
interface ShotTrayPlan {
  readonly order: readonly StudioCanvasNode[]
  /** 托盘框宽（成员宽之和 + 间距 + 左右内边距）。 */
  readonly width: number
  /**
   * 行高占用：最高成员 + **托盘整圈 chrome**（上下内边距 + 抓取带）。
   *
   * 口径 = `groupBoxOf` 的高度公式（`GROUP_PADDING * 2 + GROUP_HEAD_HEIGHT`）——
   * 这一行连托盘自己的 chrome 一起算，**没有任何 chrome 伸进别行的行距**。
   *
   * CV-511：抓取带必须算进行高 —— 缺了它，抓取带就伸进上一行的行距，去挤镜位框的
   * chrome。详见 `planShotTrayRow` 的说明。
   */
  readonly rowHeight: number
}

/**
 * 分镜素材托盘的行内排布（2026-11-25）。
 *
 * 用户口径：普通画布里的「分镜托盘」要和视图预览的一行一镜一致 —— 托盘内部
 * 不再竖着堆（那会让镜位框变成一条竖长条），改成**一行横排**，顺序与预览相同。
 * 只对分镜素材组生效（`isShotMaterialGroup`）；参考托盘等其余托盘维持「组随行」
 * 的相对偏移，不动。
 *
 * ## CV-511：行高必须含托盘自己的整圈 chrome
 *
 * 整理布局的行距是 `ARRANGE_GAP_Y = 48`。同一份 48px 里要装下**两笔** chrome：
 *
 * | 谁 | 占多少 |
 * |---|---|
 * | 镜位框自己的上下 chrome（`SHOT_BOX_HEAD` 28 + `SHOT_BOX_PAD_Y` 8） | 36px |
 * | 分镜托盘自己的 chrome（`GROUP_HEAD_HEIGHT` 24 + 上下内边距 24） | 48px |
 *
 * 合计 84px > 48px，差额 24px —— 就是**相邻镜位框恒定重叠的量**，且下一镜的框顶
 * 恒定穿进上一镜托盘底 16px。这两个数与素材尺寸、托盘宽度、成员数量**全都无关**
 * （代数式：`D2 = H_tray + PAD_Y − rowHeight − G + HEAD`）。
 *
 * 修法：**行高 = 托盘框高**（`m + 12` → `m + 48`）。托盘的 chrome 由自己那一行
 * 全额承担，不再有 chrome 伸进别行的行距 ⇒ 相邻镜位框留 12px 缝（不再重叠），
 * 托盘与下一托盘的间距回到 48px（`ARRANGE_GAP_Y` 语义不变）。
 *
 * 数字对照（成员 432×816 ⇒ m = 816，行顶 40）：
 *
 * | | 修前（CV-469 口径） | 修后 |
 * |---|---|---|
 * | 行高 | 828 | 864 |
 * | 行距（pitch） | 876 | 912 |
 * | 托盘间距 | 12 | 48 |
 * | 镜 1 框底 | 876 | 876 |
 * | 镜 2 框顶 | 852 | 888 |
 * | 相邻框重叠 | **24px** | **0（留 12px 缝）** |
 * | 框顶穿托盘底 | **16px** | **0（余 20px）** |
 */
function planShotTrayRow(members: readonly StudioCanvasNode[]): ShotTrayPlan | null {
  if (members.length === 0) return null
  const order = [...members].sort((left, right) =>
    shotTrayRoleOf(left) - shotTrayRoleOf(right) || left.createdAt - right.createdAt)
  const contentWidth = order.reduce((sum, member) => sum + member.width, 0)
    + GROUP_TIDY_GAP * (order.length - 1)
  return {
    order,
    width: contentWidth + GROUP_PADDING * 2,
    // CV-511：行高 = 托盘框高（成员高 + 上下内边距 + 抓取带）—— 口径与
    // `groupBoxOf` 一致。修前是「成员高 + 上内边距」，抓取带与下内边距都伸进
    // 邻行的行距，把镜位框的 chrome 挤掉 24px（相邻框恒重叠 24px）。
    rowHeight: Math.max(...order.map(member => member.height))
      + GROUP_PADDING * 2 + GROUP_HEAD_HEIGHT,
  }
}

/**
 * 整理布局的核心（CV-223）：一次算出**节点坐标**与**镜位框**。
 *
 *   - **分栏**：① 创意 → ② 分镜 → ③ 音乐 → ④ 文案·成片；各栏顶对齐、各有纵向
 *     游标（所以创意栏的第 3 个素材不会与分镜栏的第 3 行硬对齐成一条线）。
 *   - **分镜栏内：行 = 镜号 - 1**。该镜的分镜卡、关键帧、视频/托盘、末帧落在同一行，
 *     行内按泳道从左到右；镜号沿血缘继承（视频←卡、末帧←视频、托盘←子代视频）。
 *   - **组随行**（沿用 CV-185 机制）：托盘与成员保持相对偏移。
 *   - **版本钉扎**：顶层被取代节点钉在其取代者正下方（取代者所在行相应加高）。
 *   - **镜位框**：每个镜一个框 = 该镜行内单元的水平并集 + 左右留白 + 顶部框头。
 *
 * @param nodes 全部画布节点。
 */
function arrangeCanvas(allNodes: readonly StudioCanvasNode[]): ArrangeResult {
  // agent 自检用的评审图（抽帧评审 / 评审大图）不参与布局：不占槽位、不撑托盘宽。
  const nodes = allNodes.filter(node => !isAgentReviewNode(node) && !isShotCoverNode(node))
  const positions = new Map<string, { x: number; y: number }>()
  if (nodes.length === 0) return { positions, shotLanes: [] }
  const byId = new Map(nodes.map((node) => [node.id, node]))

  // ---- 镜号解析（血缘传播）----
  // REQ-036 抽公共：三趟传播收进 `deriveShotSemantics`（本文件上方），这里与
  // 历程瀑布流共用同一份实现。图只认「有没有绑镜」：agent 传了 shotRefs ⇒
  // 解析进 shotNodeIds ⇒ 并入 sourceIds（generate.ts）⇒ 这里认出它引用分镜卡
  // ⇒ 关键帧。其余图一律创意区，**不看它被谁消费** —— 那趟"被视频消费过的
  // 无血缘图 = 该镜场景图"的推断已于 2026-09-22 删除，因为它把"被当参考用了"
  // 读成了"是这一镜的场景图"，实测把 9 张跨镜色彩参考图塞进了分镜栏（其中一张
  // 被 6 个镜共用，却被安到"镜 3"那一行）。
  const { shotNo, keyframes } = deriveShotSemantics(nodes)

  // ---- 顶层单元 + 组随行（沿用既有机制：成员相对偏移保持）----
  const units: ArrangeUnit[] = []
  const childrenByParent = new Map<string, StudioCanvasNode[]>()
  for (const node of nodes) {
    if (node.parentId === undefined || !byId.has(node.parentId)) {
      units.push({ node, children: [], lane: LANE_FILM })
    } else {
      const siblings = childrenByParent.get(node.parentId) ?? []
      siblings.push(node)
      childrenByParent.set(node.parentId, siblings)
    }
  }
  for (const unit of units) unit.children = childrenByParent.get(unit.node.id) ?? []

  // 顶层单元的镜号：托盘（组）从 title / 子代视频 / 血缘卡继承。
  for (const unit of units) {
    if (unit.node.kind !== 'group') continue
    const own = shotNumberOfTitle(unit.node.title)
    if (own !== undefined) { unit.shot = own; continue }
    const childShots = unit.children
      .map(child => shotNo.get(child.id))
      .filter((value): value is number => value !== undefined)
    if (childShots.length > 0) { unit.shot = Math.min(...childShots); continue }
    const card = unit.node.sourceIds
      .map(id => byId.get(id))
      .find(src => src !== undefined && shotNo.has(src.id))
    const cardShot = card !== undefined ? shotNo.get(card.id) : undefined
    if (cardShot !== undefined) unit.shot = cardShot
  }
  for (const unit of units) {
    if (unit.shot !== undefined) { unit.lane = LANE_SHOT; continue }
    unit.lane = unit.node.kind === 'group' && unit.children.length > 0
      // 组按子代归泳道：参考托盘（图片成员）归源素材区，镜头托盘归镜位泳道。
      ? Math.min(...unit.children.map(child => laneOfNode(child, shotNo, keyframes, byId)))
      : laneOfNode(unit.node, shotNo, keyframes, byId)
  }

  // ---- 一行一镜：分镜素材托盘内部也横排（2026-11-25 拍板）----
  // 托盘在行内仍只占一格（LANE_SHOT），但它的成员不再保持「竖着堆」的相对偏移 ——
  // 那会把镜位框撑成竖长条，与预览视图的一行一镜对不上。尺寸也换成横排后的，
  // 行高/泳道宽/错开步进全部走下面两个取值器（缺省仍是节点自身的盒）。
  const shotTrayPlans = new Map<string, ShotTrayPlan>()
  for (const unit of units) {
    if (unit.node.kind !== 'group' || unit.children.length === 0) continue
    if (!isShotMaterialGroup(unit.node, nodes)) continue
    const plan = planShotTrayRow(unit.children)
    if (plan !== null) shotTrayPlans.set(unit.node.id, plan)
  }
  const unitWidthOf = (unit: ArrangeUnit): number => shotTrayPlans.get(unit.node.id)?.width ?? unit.node.width
  const unitHeightOf = (unit: ArrangeUnit): number => shotTrayPlans.get(unit.node.id)?.rowHeight ?? unit.node.height

  // 被取代的顶层单元不参与行分配，最终钉在其取代者正下方；取代者丢失时按普通节点处理。
  const isSuperseded = (unit: ArrangeUnit): boolean =>
    unit.node.supersededBy !== undefined && byId.has(unit.node.supersededBy)
  // 取代链尽头（A←B←C 时取 C）——钉扎与加高都以链尾为准。
  // CV-475：实现收口到 canvas-supersede-chain.ts（原实现无 visited / 深度上限，成环即冻结）。
  const resolveSuccessor = (unit: ArrangeUnit): StudioCanvasNode | undefined =>
    resolveSupersedeChainEnd(unit.node, byId)
  const topUnitIdOf = (node: StudioCanvasNode): string => {
    let current = node
    while (current.parentId !== undefined) {
      const parent = byId.get(current.parentId)
      if (parent === undefined) break
      current = parent
    }
    return current.id
  }

  // ---- 行分配：**每栏独立编号** ----
  //
  // 这里曾经是一套**全局行号**（头部让位给镜位、尾区从 0 起……），于是「第几栏」与
  // 「第几行」被绑死：创意栏的第 3 个素材会与分镜栏的第 3 行硬对齐在一条水平线上，
  // 整片看上去糊成一团（验收反馈「分镜和参考混到一起」）。
  //
  // 现在改成**每栏自己的纵向游标**：只有分镜栏按镜号成行（同镜在行内横向排开），
  // 其余栏都是「素材堆」—— 顶对齐、按 createdAt 依次向下。各栏行高序列不同，排几行
  // 就自然错开，不再有「同一水平带」的读感。
  const rowOf = new Map<string, number>()
  /** 排布组：**按分栏** —— 同一栏共用一个行号空间与行高序列（所以同行必然同 Y）；
      分镜栏内部再按镜号成行。早先按「每条泳道一组」让创意栏的两列各排各的，父子
      （角色概念图 → 角色四视图）就落到了不同水平线上（验收反馈「父子要在同一水平线」）。 */
  const groupOfUnit = (unit: ArrangeUnit): string => `zone-${zoneOfLane(unit.lane)}`
  /** 行的唯一键：`组#行号`。分栏之间行号可以重号，互不影响。 */
  const rowKey = (unit: ArrangeUnit, row: number): string => `${groupOfUnit(unit)}#${row}`
  const isComposeUnit = (unit: ArrangeUnit): boolean => unit.node.toolName === 'compose'

  // 分镜栏：行号 = 镜号 - 1（镜 1 落在第 0 行，与创意栏首行顶对齐）。
  const shotNumbers = [...new Set(units
    .filter(unit => !isSuperseded(unit))
    .map(unit => unit.shot ?? shotNo.get(unit.node.id))
    .filter((value): value is number => value !== undefined))]
    .sort((left, right) => left - right)
  const shotRow = new Map<number, number>()
  // 镜号从 1 起算；Math.max 兜住异常镜号（0 / 负数），免得算出取不到 rowY 的负行。
  for (const shot of shotNumbers) shotRow.set(shot, Math.max(0, shot - 1))

  /**
   * 段产物虚拟格：每镜一格（该镜的分镜卡带 `segmentRef`）。
   *
   * 2026-11-25：用户要求自由画布也显示「片段」格（历程视图早就有）。它不是节点、
   * 不落盘、不进 positions，但**必须占位** —— 否则台词卡会贴到分镜卡右边，
   * 这一格只能叠在别人身上。所以布局在 LANE_SEGMENT 里给它留宽、行高按它封顶，
   * 渲染层再用 `computeShotSegmentSlots` 按当前坐标把它摆进去。
   */
  const segmentSlotShots: { shot: number; ref: string }[] = []
  {
    const seen = new Set<number>()
    for (const unit of units) {
      if (!isShotCard(unit.node) || unit.node.segmentRef === undefined) continue
      const shot = shotNo.get(unit.node.id)
      if (shot === undefined || seen.has(shot)) continue
      seen.add(shot)
      segmentSlotShots.push({ shot, ref: unit.node.segmentRef })
    }
  }

  // 逐单元落行：分镜栏查镜号表；其余栏在**本栏内**依次向下（各栏游标互不干扰）。
  // 成片（compose）恒排在成片栏末尾 —— 它是终点，不该被后落的文案压到中间。
  const zoneCursor = new Map<number, number>()
  const characterSheets: ArrangeUnit[] = []
  for (const unit of [...units].sort((left, right) => {
    const leftCompose = isComposeUnit(left) ? 1 : 0
    const rightCompose = isComposeUnit(right) ? 1 : 0
    return leftCompose !== rightCompose
      ? leftCompose - rightCompose
      : left.node.createdAt - right.node.createdAt
  })) {
    if (isSuperseded(unit) || rowOf.has(unit.node.id)) continue
    // 角色四视图要跟随血缘里的父（角色概念图），延后到下面统一处理。
    if (unit.node.toolName === 'character_sheet') { characterSheets.push(unit); continue }
    const shot = unit.shot ?? shotNo.get(unit.node.id)
    const shotRowIndex = shot !== undefined ? shotRow.get(shot) : undefined
    if (shotRowIndex !== undefined && zoneOfLane(unit.lane) === ZONE_SHOT) {
      rowOf.set(unit.node.id, shotRowIndex)
      continue
    }
    const zone = zoneOfLane(unit.lane)
    const index = zoneCursor.get(zone) ?? 0
    zoneCursor.set(zone, index + 1)
    rowOf.set(unit.node.id, index)
  }

  // 角色四视图 / 定妆照：与它的父（角色概念图）落在**同一条水平线**上 —— 父子之间那条
  // 血缘边才读得出来（验收反馈）。父丢失时退回本栏的下一个空行。
  for (const unit of characterSheets) {
    const src = unit.node.sourceIds.map(id => byId.get(id)).find(src => src !== undefined)
    const srcRow = src !== undefined ? rowOf.get(src.id) : undefined
    if (srcRow !== undefined) { rowOf.set(unit.node.id, srcRow); continue }
    const zone = zoneOfLane(unit.lane)
    const index = zoneCursor.get(zone) ?? 0
    zoneCursor.set(zone, index + 1)
    rowOf.set(unit.node.id, index)
  }

  if (units.every(unit => isSuperseded(unit))) return { positions, shotLanes: [] }

  // ---- 行高与泳道宽（按实际单元尺寸自适应）----
  // 行高按 `组#行号` 索引：分栏之间行号可以重号，各栏只受自己栏内最高单元影响。
  const rowHeights = new Map<string, number>()
  const unitOfId = new Map(units.map(unit => [unit.node.id, unit]))
  /** 泳道内「同一行横向并排」占用的总宽 —— stagger 会把同行同泳道的单元依次错开。 */
  const laneRowWidths = new Map<string, number>()
  for (const unit of units) {
    if (isSuperseded(unit)) continue // 钉在取代者下方，不占自己的行列
    const row = rowOf.get(unit.node.id)
    if (row === undefined) continue
    const key = rowKey(unit, row)
    rowHeights.set(key, Math.max(rowHeights.get(key) ?? 0, unitHeightOf(unit)))
    const laneKey = `${unit.lane}#${row}`
    laneRowWidths.set(laneKey, (laneRowWidths.get(laneKey) ?? 0) + unitWidthOf(unit) + ARRANGE_GAP_X)
  }
  // 段产物虚拟格占位：行高按它封顶、LANE_SEGMENT 留出整格宽 —— 后面的末帧/配音
  // 列才不会压到这一格上（渲染层按当前坐标在预留的槽位里摆它）。
  for (const slot of segmentSlotShots) {
    const row = shotRow.get(slot.shot)
    if (row === undefined) continue
    const key = `zone-${ZONE_SHOT}#${row}`
    rowHeights.set(key, Math.max(rowHeights.get(key) ?? 0, SEGMENT_CELL_HEIGHT))
    const laneKey = `${LANE_SEGMENT}#${row}`
    laneRowWidths.set(laneKey, (laneRowWidths.get(laneKey) ?? 0) + SEGMENT_CELL_WIDTH + ARRANGE_GAP_X)
  }
  // 泳道宽度 = 该泳道**最挤的那一行**并排后的总宽。只看「单个单元的最大宽度」会让错开的
  // 第二个单元伸出本栏、压进右邻栏（验收反馈「有节点突出去、每个区域不是矩形」）。
  const laneWidths = new Map<number, number>()
  for (const [laneKey, width] of laneRowWidths) {
    const laneText = laneKey.split('#')[0]
    if (laneText === undefined) continue
    const lane = Number(laneText)
    laneWidths.set(lane, Math.max(laneWidths.get(lane) ?? 0, width - ARRANGE_GAP_X))
  }
  // 场景泳道按「每镜最多几张」开子泳道，行内横排、跨镜对齐。
  const sceneWidth = laneWidths.get(LANE_SCENE)
  let maxScenes = 1
  if (sceneWidth !== undefined) {
    const scenesByShot = new Map<number, number>()
    for (const unit of units) {
      if (unit.lane !== LANE_SCENE) continue
      const shot = unit.shot ?? shotNo.get(unit.node.id)
      if (shot === undefined) continue
      const count = (scenesByShot.get(shot) ?? 0) + 1
      scenesByShot.set(shot, count)
      maxScenes = Math.max(maxScenes, count)
    }
    laneWidths.set(LANE_SCENE, maxScenes * (sceneWidth + ARRANGE_SCENE_GAP))
  }
  // 被取代单元钉在取代者下方：先给取代者所在行加高，避免压到下一行。
  for (const unit of units) {
    if (!isSuperseded(unit)) continue
    const successor = resolveSuccessor(unit)
    if (successor === undefined) continue
    const ownerId = topUnitIdOf(successor)
    const ownerRow = rowOf.get(ownerId)
    const ownerUnit = unitOfId.get(ownerId)
    if (ownerRow === undefined || ownerUnit === undefined) continue
    const key = rowKey(ownerUnit, ownerRow)
    rowHeights.set(key, (rowHeights.get(key) ?? 0) + unit.node.height + ARRANGE_SUPERSEDE_GAP)
  }

  // 泳道 X：按泳道最大宽度逐栏累加（空泳道塌缩成一段间隙）。
  // 跨分块时多让出 ARRANGE_ZONE_GAP - ARRANGE_GAP_X，让「创意 | 分镜 | 音乐 | 成片」
  // 在视觉上成块 —— 栏间距 > 栏内间距，眼睛才能把它们读成几大块而不是一串等距的列。
  //
  // 2026-11-25：**空泳道不再留列距**（原为每空列仍推进 ARRANGE_GAP_X）。真机上
  // 「只有分镜卡 + 台词」的项目里，中间三个空泳道把两格撑开 240px 的空带，镜位
  // 行看起来是断开的。列宽本身来自有内容的泳道，所以对齐语义不变。
  const laneX = new Map<number, number>()
  let cursorX = ARRANGE_ORIGIN
  let previousZone = zoneOfLane(LANE_SOURCE)
  for (let lane = LANE_SOURCE; lane <= LANE_FILM; lane += 1) {
    const zone = zoneOfLane(lane)
    if (zone !== previousZone) cursorX += ARRANGE_ZONE_GAP - ARRANGE_GAP_X
    laneX.set(lane, cursorX)
    const laneWidth = laneWidths.get(lane) ?? 0
    cursorX += laneWidth > 0 ? laneWidth + ARRANGE_GAP_X : 0
    previousZone = zone
  }
  // 行 Y：**每组独立累加** —— 每栏都从 ARRANGE_ORIGIN 顶对齐、用自己的行高序列向下排，
  // 所以创意栏的第 3 个素材不会与分镜栏的第 3 行落在同一条水平线上。
  const rowY = new Map<string, number>()
  {
    const maxRowOfGroup = new Map<string, number>()
    for (const key of rowHeights.keys()) {
      const [group, rowText] = key.split('#')
      if (group === undefined || rowText === undefined) continue
      maxRowOfGroup.set(group, Math.max(maxRowOfGroup.get(group) ?? -1, Number(rowText)))
    }
    for (const [group, maxRow] of maxRowOfGroup) {
      let cursorY = ARRANGE_ORIGIN
      for (let row = 0; row <= maxRow; row += 1) {
        rowY.set(`${group}#${row}`, cursorY)
        cursorY += (rowHeights.get(`${group}#${row}`) ?? 0) + ARRANGE_GAP_Y
      }
    }
  }
  // 场景子泳道：每镜内的场景图按 createdAt 依次向右排。
  const sceneStep = sceneWidth !== undefined ? sceneWidth + ARRANGE_SCENE_GAP : 0
  const sceneIndexByNode = new Map<string, number>()
  {
    const scenesByShot = new Map<number, StudioCanvasNode[]>()
    for (const unit of units) {
      if (unit.lane !== LANE_SCENE) continue
      const shot = unit.shot ?? shotNo.get(unit.node.id)
      if (shot === undefined) continue
      const list = scenesByShot.get(shot) ?? []
      list.push(unit.node)
      scenesByShot.set(shot, list)
    }
    for (const list of scenesByShot.values()) {
      list.sort((left, right) => left.createdAt - right.createdAt)
        .forEach((node, index) => sceneIndexByNode.set(node.id, index))
    }
  }

  // 逐单元落位：同一行同一泳道出现多个单元（重复卡 / 多托盘等）时横向错开。
  const stagger = new Map<string, number>()
  for (const unit of [...units].sort((left, right) => left.node.createdAt - right.node.createdAt)) {
    if (isSuperseded(unit)) continue
    const row = rowOf.get(unit.node.id)
    if (row === undefined) continue
    const baseX = laneX.get(unit.lane) ?? ARRANGE_ORIGIN
    const y = rowY.get(rowKey(unit, row)) ?? ARRANGE_ORIGIN
    // 分镜托盘：成员在行内横排，顶边与同行的分镜卡同线；托盘框顶 = 行顶让出
    // 「内边距 + 抓取带」，那 36px 落在上一行的行距里（行距 48，仍留 12px）。
    const trayPlan = shotTrayPlans.get(unit.node.id)
    if (trayPlan !== undefined) {
      const key = `${rowKey(unit, row)}:${unit.lane}`
      const offset = stagger.get(key) ?? 0
      const x = baseX + offset
      stagger.set(key, offset + trayPlan.width + ARRANGE_GAP_X)
      positions.set(unit.node.id, { x, y: y - GROUP_PADDING - GROUP_HEAD_HEIGHT })
      let childX = x + GROUP_PADDING
      for (const child of trayPlan.order) {
        positions.set(child.id, { x: childX, y })
        childX += child.width + GROUP_TIDY_GAP
      }
      continue
    }
    let x: number
    if (unit.lane === LANE_SCENE) {
      const sceneIndex = sceneIndexByNode.get(unit.node.id) ?? 0
      x = baseX + sceneIndex * sceneStep
    } else {
      const key = `${rowKey(unit, row)}:${unit.lane}`
      const offset = stagger.get(key) ?? 0
      x = baseX + offset
      stagger.set(key, offset + unitWidthOf(unit) + ARRANGE_GAP_X)
    }
    positions.set(unit.node.id, { x, y })
    const deltaX = x - unit.node.x
    const deltaY = y - unit.node.y
    for (const child of unit.children) {
      positions.set(child.id, { x: child.x + deltaX, y: child.y + deltaY })
    }
  }

  // 被取代的顶层单元：钉在（取代链尾的）取代者正下方；链上多个一起钉时纵向续接。
  const pinCount = new Map<string, number>()
  for (const unit of units) {
    if (!isSuperseded(unit)) continue
    const successor = resolveSuccessor(unit)
    const succPos = successor !== undefined ? positions.get(successor.id) : undefined
    if (successor === undefined || succPos === undefined) continue
    const index = pinCount.get(successor.id) ?? 0
    pinCount.set(successor.id, index + 1)
    positions.set(unit.node.id, {
      x: succPos.x,
      y: succPos.y + successor.height + ARRANGE_SUPERSEDE_GAP
        + index * (unit.node.height + ARRANGE_SUPERSEDE_GAP),
    })
  }
  // ---- 镜位行分组（渲染层据此画「这一镜」的框）----
  // 只收分镜栏（ZONE_SHOT）的单元 —— 框就是「这一镜」的范围，别的栏的内容不进来
  // （验收要求「每个区域都是矩形，且没有别的区域的内容」）。
  const shotLanes: ShotLane[] = []
  {
    const members = new Map<number, string[]>()
    for (const unit of units) {
      if (isSuperseded(unit)) continue // 被取代的旧版本不进框：它是失效版本，本来就该在框外
      if (zoneOfLane(unit.lane) !== ZONE_SHOT) continue
      const shot = unit.shot ?? shotNo.get(unit.node.id)
      if (shot === undefined) continue
      const list = members.get(shot)
      if (list === undefined) members.set(shot, [unit.node.id])
      else list.push(unit.node.id)
    }
    for (const shot of [...members.keys()].sort((left, right) => left - right)) {
      shotLanes.push({ shot, nodeIds: members.get(shot)! })
    }
  }

  return { positions, shotLanes }
}

/**
 * 镜位行分组（CV-224 渲染层用）：与 `computeArrangeLayout` **同一份实现**，只是把
 * 「哪些节点属于同一个镜」也带出来。**不带坐标** —— 框要跟节点当前的坐标走，
 * 渲染层自己算包围盒。渲染层若自己解析镜号，就成了第二份实现，那条路不走。
 */
export function computeShotLanes(nodes: readonly StudioCanvasNode[]): readonly ShotLane[] {
  return arrangeCanvas(nodes).shotLanes
}

/**
 * 整理布局：返回每个被移动节点的新坐标（画布空间）。需要镜位框时用 computeShotLanes。
 *
 * @param nodes 全部画布节点。
 * @param options CV-244：`only` 给定节点 id 集合时，**排布只对该子集计算**——
 *   隐藏节点（retired / superseded）不占槽位、不撑行高、不参与钉扎加高。
 *   这是 BUG-004「隐藏废弃素材后仍留空洞」的根修：此前是「全量算坐标、只对
 *   可见子集应用」，隐藏节点的槽位照常被预留，落成的布局满是空洞。
 *   不传 `only` 行为逐字节不变。
 * @returns the new canvas-space position per moved node id.
 */
export function computeArrangeLayout(
  nodes: readonly StudioCanvasNode[],
  options?: { only?: ReadonlySet<string> },
): Map<string, { x: number; y: number }> {
  const only = options?.only
  const input = only !== undefined ? nodes.filter(node => only.has(node.id)) : nodes
  return arrangeCanvas(input).positions
}

/** 自由画布上的段产物虚拟格（不是节点，只用于渲染）。 */
export interface ShotSegmentSlot {
  /** 镜号。 */
  readonly shot: number
  /** `spec:<原始 id>` —— 渲染层按它去段清单取 URL。 */
  readonly ref: string
  /** 归属分镜卡 id（点这一格 = 选中这张卡，工具条也锚到这张卡）。 */
  readonly cardId: string
  /** 当前坐标下的格位（画布空间）。 */
  readonly box: CanvasBox
}

/**
 * 段产物虚拟格在当前坐标下的落点（自由画布，2026-11-25）。
 *
 * ## 为什么在渲染侧现算，而不是用整理布局的结果
 *
 * 与镜位框同一条纪律：框/格必须跟着节点**当前的**坐标走。用户还没点「整理布局」
 * 时，格若按整理后的坐标画，就会飘在空地上。这里只用「这一镜行内各节点的当前
 * 右边界」推出 x，所以无论排没排过，格都紧跟在视频/关键帧之后。
 *
 * ## 顺序与不重叠
 *
 * 位置 = 行内最右的非音频节点（卡 / 关键帧 / 视频 / 末帧 / 托盘成员）+ 一个行距，
 * 即预览视图的「… → 视频 → 段 → 末帧 → 配音」同序；整理布局会在 LANE_SEGMENT
 * 预留整格宽，所以落点 ≤ 预留槽位，不会压到右侧的台词卡。
 *
 * @param segmentRefsWithMedia 有可播段产物的 ref 集合；不传 = 带 segmentRef 就出格。
 */
export function computeShotSegmentSlots(
  nodes: readonly StudioCanvasNode[],
  segmentRefsWithMedia?: ReadonlySet<string>,
): readonly ShotSegmentSlot[] {
  const { shotNo } = deriveShotSemantics(nodes)
  const cards = new Map<number, StudioCanvasNode>()
  for (const node of nodes) {
    if (!isShotCard(node) || node.segmentRef === undefined) continue
    const shot = shotNo.get(node.id)
    if (shot === undefined || cards.has(shot)) continue
    if (segmentRefsWithMedia !== undefined && !segmentRefsWithMedia.has(node.segmentRef)) continue
    cards.set(shot, node)
  }
  const slots: ShotSegmentSlot[] = []
  for (const [shot, card] of [...cards.entries()].sort((left, right) => left[0] - right[0])) {
    let right = card.x + card.width
    for (const node of nodes) {
      if (node.id === card.id || node.kind === 'audio') continue
      if (shotNo.get(node.id) !== shot) continue
      right = Math.max(right, node.x + node.width)
    }
    slots.push({
      shot,
      ref: card.segmentRef!,
      cardId: card.id,
      box: {
        x: right + ARRANGE_GAP_X,
        y: card.y,
        width: SEGMENT_CELL_WIDTH,
        height: SEGMENT_CELL_HEIGHT,
      },
    })
  }
  return slots
}

/* ===================== CV-511：镜位框（橙框）几何 =====================
   框的几何此前只在 client（CanvasSurface）里 —— 布局侧的几何（`groupBoxOf` /
   `planShotTrayRow` / `computeShotLanes` / `computeShotSegmentSlots`）全在根级，
   唯独「框怎么画」漏在 client，于是**没人能测**：CV-469 让托盘 chrome 伸进上一行
   的行距，相邻镜位框从此恒定重叠 24px，而源码里那句「仍余 12px，栈式不互相顶」
   的注释直到两个月后被用户截图撞出来才被发现。
   搬到根级后，「相邻框不重叠」成为一条**可单测的不变式**。 */

/** 镜位框左右留白。 */
export const SHOT_BOX_PAD_X = 12
/** 镜位框顶部框头高度（放「镜 N」chip）。 */
export const SHOT_BOX_HEAD = 28
/** 镜位框底部留白。 */
export const SHOT_BOX_PAD_Y = 8

/**
 * 镜位框（画布空间矩形）。
 *
 * 字段刻意**可变**：段产物虚拟格要把所在镜的框往外撑（它不是节点，但确实占一格）。
 */
export interface ShotBox {
  shot: number
  x: number
  y: number
  width: number
  height: number
}

/**
 * 镜位框几何：按**成员当前坐标**现算包围盒，上下留 chrome。
 *
 * ## 为什么框不按「整理后坐标」算
 *
 * 与 `computeShotSegmentSlots` 同一条纪律：用户还没点「整理布局」时，框若按布局
 * 算出的坐标画，就会飘在空地上（节点还在原处）。所以框永远跟着节点**当前**坐标走。
 *
 * ## CV-511：这条函数是「相邻框不重叠」不变式的唯一实现
 *
 * 框的上下 chrome（`SHOT_BOX_HEAD` 28 + `SHOT_BOX_PAD_Y` 8 = 36）要落在整理布局的
 * 行距里，而同一份行距里还有分镜托盘自己的 chrome（`GROUP_HEAD_HEIGHT` 24 +
 * `GROUP_PADDING` 12 = 36）—— 48px 的行距装不下 72px。修法在布局侧
 * （`planShotTrayRow` 的行高补上抓取带），本函数只负责画，两边的账在
 * `planShotTrayRow` 的注释里对齐。
 */
export function computeShotBoxes(
  lanes: readonly ShotLane[],
  nodes: readonly StudioCanvasNode[],
  segmentSlots: readonly ShotSegmentSlot[] = [],
): ShotBox[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const boxes: ShotBox[] = []
  for (const lane of lanes) {
    const members = lane.nodeIds
      .map((id) => nodeById.get(id))
      .filter((node): node is StudioCanvasNode => node !== undefined)
    if (members.length === 0) continue
    const left = Math.min(...members.map((node) => node.x))
    const right = Math.max(...members.map((node) => node.x + node.width))
    const top = Math.min(...members.map((node) => node.y))
    const bottom = Math.max(...members.map((node) => node.y + node.height))
    boxes.push({
      shot: lane.shot,
      x: left - SHOT_BOX_PAD_X,
      y: top - SHOT_BOX_HEAD,
      width: right - left + SHOT_BOX_PAD_X * 2,
      height: bottom - top + SHOT_BOX_HEAD + SHOT_BOX_PAD_Y,
    })
  }
  // 2026-11-25：段产物格不是节点，但它在镜位行里占一格 —— 不收进包围盒的话，
  // 「只有分镜卡 + 片段」的镜位框会把这一格漏在框外（历程视图的托盘宽度是
  // 布局直接给的，自由画布这边只能在这里补）。
  for (const slot of segmentSlots) {
    const laneBox = boxes.find(box => box.shot === slot.shot)
    if (laneBox === undefined) continue
    const left = Math.min(laneBox.x, slot.box.x - SHOT_BOX_PAD_X)
    const right = Math.max(laneBox.x + laneBox.width, slot.box.x + slot.box.width + SHOT_BOX_PAD_X)
    const top = Math.min(laneBox.y, slot.box.y - SHOT_BOX_HEAD)
    const bottom = Math.max(laneBox.y + laneBox.height, slot.box.y + slot.box.height + SHOT_BOX_PAD_Y)
    laneBox.x = left
    laneBox.y = top
    laneBox.width = right - left
    laneBox.height = bottom - top
  }
  return boxes
}

/* ===================== CV-177：托盘（素材组）几何与排版 =====================
   托盘 = kind='group' 的容器节点，成员靠 parentId 挂进来（CV-079 自动编组 /
   手动编组）。几何与排版收在这一份纯函数里，Host（生成时自动编组）与 client
   （手动编组 / 整理托盘 / 载入规范化）都调这里 —— 改前是两处各算一遍
   （generate.ts 的 GROUP_PADDING 与 project-store 里硬编码的 -12 / +24），
   只要加一条抓取带就会当场分叉。 */

/** 托盘内边距：成员四周留白（canvas 空间像素）。 */
export const GROUP_PADDING = 12

/**
 * 托盘顶部抓取带高度。组框**没有 resize 把手**（showResize 只给媒体节点），
 * 所以「哪里能按住托盘拖」只能由代码保证 —— 这条 24px 的带子就是答案：
 * 不管托盘里是一张还是多张，缩放多少，顶部永远有一块可抓区。
 */
export const GROUP_HEAD_HEIGHT = 24

/** 「整理托盘」时成员之间的间距。 */
export const GROUP_TIDY_GAP = 12

/** 矩形盒（canvas 空间）。 */
export interface CanvasBox {
  x: number
  y: number
  width: number
  height: number
}

/**
 * 成员包围盒 → 托盘几何：四周留 GROUP_PADDING，顶部再让出 GROUP_HEAD_HEIGHT
 * 的抓取带。空成员返回 null（由调用方决定怎么处理）。
 */
export function groupBoxOf(members: readonly StudioCanvasNode[]): CanvasBox | null {
  if (members.length === 0) return null
  const minX = Math.min(...members.map(member => member.x))
  const minY = Math.min(...members.map(member => member.y))
  const maxX = Math.max(...members.map(member => member.x + member.width))
  const maxY = Math.max(...members.map(member => member.y + member.height))
  return {
    x: minX - GROUP_PADDING,
    y: minY - GROUP_PADDING - GROUP_HEAD_HEIGHT,
    width: maxX - minX + GROUP_PADDING * 2,
    height: maxY - minY + GROUP_PADDING * 2 + GROUP_HEAD_HEIGHT,
  }
}

/**
 * 分镜卡（文本卡）的标准几何 —— `seedStoryboardShot` 落卡即 300×200。
 *
 * 只给「旧脏数据自愈」用（见 healShotCardGeometry）；正常尺寸由落卡方给定，
 * 用户手动拉大/缩小也一律尊重，不在这里回写。
 */
const SHOT_CARD_SIZE = { width: 300, height: 200 } as const

/**
 * 载入清洗：把**被旧版本写坏尺寸**的分镜卡恢复成文本卡尺寸。
 *
 * ## 为什么会有这种脏数据
 *
 * CV-214 / REQ-041 早期，段产物（这一屏渲出来的视频）挂进分镜卡体区，客户端
 * 的「自然尺寸自愈」把它的 960×540 连同 48px chrome 写进了文本卡 ⇒ 卡片变成
 * 960×588：正文只占顶部一小块，下面一大片空白，整理布局也被这一格撑宽。
 * 代码侧已加守卫（StudioFrame.handleMediaNatural 非媒体节点早退），但**已经
 * 写坏的存量不会自己回去** —— 用户在真机上看到的仍是那批大卡。
 *
 * ## 判据（宁可漏修，不可误伤）
 *
 * 三个条件同时成立才算旧 bug 产物：
 *   ① 是分镜卡（`isShotCard`，文本卡里唯一会带段视频的一类）；
 *   ② 带 `mediaWidth / mediaHeight`（文本卡本身没有媒体语义，正常落卡不写这两个字段）；
 *   ③ 几何**恰好等于**该媒体的 `frameSizeOf`（±1px）—— 用户手动拉成别的尺寸不命中。
 *
 * 命中后只改 width/height 并摘掉两个媒体字段；位置不动（整理布局会重排）。
 * 纯函数、幂等：修完条件不再成立，重复调用无变化。
 */
export function healShotCardGeometry(nodes: readonly StudioCanvasNode[]): StudioCanvasNode[] {
  if (!nodes.some(node => isShotCard(node) && node.mediaWidth !== undefined)) return [...nodes]
  return nodes.map(node => {
    if (!isShotCard(node)) return node
    const { mediaWidth, mediaHeight } = node
    if (mediaWidth === undefined || mediaHeight === undefined || mediaWidth <= 0 || mediaHeight <= 0) return node
    // CV-508：判据必须按**旧（v6 自然像素）语义**算 —— 本函数认的是
    // 「旧 bug 写坏的尺寸」。`frameSizeOf` 的语义已换成档位固定框，用它判
    // 会同时漏修（认不出旧脏数据）与误伤（把恰好等于新档位框的分镜卡当成
    // 脏数据清掉 mediaWidth）。冻结的旧语义见 canvas-aspect 的
    // `legacyNaturalFrameSizeOf`。
    const frame = legacyNaturalFrameSizeOf({ width: mediaWidth, height: mediaHeight })
    if (Math.abs(node.width - frame.width) > 1 || Math.abs(node.height - frame.height) > 1) return node
    const { mediaWidth: _mediaWidth, mediaHeight: _mediaHeight, ...rest } = node
    return { ...rest, width: SHOT_CARD_SIZE.width, height: SHOT_CARD_SIZE.height }
  })
}

/**
 * 载入清洗：托盘几何只**扩张**不收缩。两件事一次做完：
 * ① 旧文档的托盘是按「成员包围盒 + 12px」存盘的，没有抓取带的位置 ——
 *    一亮相就补齐 24px，否则绘制出来的头部带会压住成员顶部；
 * ② 成员被单独拖到框外时，框重新包住它 —— 与 attachShotGroup「只扩张」
 *    的既有语义一致，不引入新解释。
 * 收缩是**用户的显式动作**，只走「整理托盘」（tidyGroupLayout）。
 */
export function normalizeGroupBoxes(nodes: readonly StudioCanvasNode[]): StudioCanvasNode[] {
  if (!nodes.some(node => node.kind === 'group')) return [...nodes]
  const membersByParent = new Map<string, StudioCanvasNode[]>()
  for (const node of nodes) {
    if (node.parentId === undefined) continue
    const list = membersByParent.get(node.parentId)
    if (list === undefined) membersByParent.set(node.parentId, [node])
    else list.push(node)
  }
  return nodes.map(node => {
    if (node.kind !== 'group') return node
    const box = groupBoxOf(membersByParent.get(node.id) ?? [])
    if (box === null) return node
    const minX = Math.min(node.x, box.x)
    const minY = Math.min(node.y, box.y)
    const maxX = Math.max(node.x + node.width, box.x + box.width)
    const maxY = Math.max(node.y + node.height, box.y + box.height)
    const grown = minX !== node.x || minY !== node.y
      || maxX !== node.x + node.width || maxY !== node.y + node.height
    return grown ? { ...node, x: minX, y: minY, width: maxX - minX, height: maxY - minY } : node
  })
}

/**
 * 单成员托盘：拖这个成员 == 拖它的托盘。
 *
 * 为什么需要：托盘的可抓区是成员四周的边环（12px）加顶部抓取带，缩放到 50%
 * 时边环只剩 6px，用户实际只能按住成员图片 —— 而 store.moveNode 的跟随规则
 * 只有一条（parentId === id），拖成员只动成员自己，于是「图片被拖出托盘、
 * 托盘原地不动」。多成员托盘保留「成员可单独拖走」（确认过的语义），被拖
 * 出去的成员靠「整理托盘」收回。
 *
 * @returns 组内只有这一个成员时返回该托盘，否则 undefined。
 */
export function singleMemberGroupOf(
  nodes: readonly StudioCanvasNode[],
  node: StudioCanvasNode,
): StudioCanvasNode | undefined {
  if (node.parentId === undefined) return undefined
  const group = nodes.find(candidate => candidate.id === node.parentId && candidate.kind === 'group')
  if (group === undefined) return undefined
  const memberCount = nodes.filter(candidate => candidate.parentId === group.id).length
  return memberCount === 1 ? group : undefined
}

/** 「整理托盘」的结果：成员新位置 + 整理后的托盘几何。 */
export interface TidyGroupResult {
  positions: Map<string, { x: number; y: number }>
  box: CanvasBox | null
}

/**
 * 「整理托盘」：以**托盘左上角为锚**，把成员按当前阅读顺序重排成网格 ——
 * ≤3 张排一行，更多则列数取 ceil(sqrt(n))（接近正方形）；格子尺寸取成员的
 * 最大宽 / 最大高，格内居中，间距 GROUP_TIDY_GAP。
 *
 * 锚在托盘而不是成员包围盒上，有三个后果，都是要的：
 * ① 被单独拖出托盘的成员会被**收回**（这就是多成员托盘的「复位」路径）；
 * ② 只有一张时，「整理」= 把它放回托盘内的标准位置，幂等；
 * ③ 返回的 box 由新位置重算，所以整理后托盘必定恰好贴合 —— 画布上**唯一**
 *    能收缩托盘的路径（其余路径只扩张）。
 *
 * A-10：`mode: 'shot'` 角色分列变体（见 tidyShotGroupLayout）——分镜素材组
 * 用它，其余托盘维持 grid（缺省行为逐字节不变）。
 */
export function tidyGroupLayout(
  group: StudioCanvasNode,
  members: readonly StudioCanvasNode[],
  options: { mode?: 'grid' | 'shot' } = {},
): TidyGroupResult {
  const positions = new Map<string, { x: number; y: number }>()
  if (members.length === 0) return { positions, box: null }
  if (options.mode === 'shot') return tidyShotGroupLayout(group, members)

  const ordered = readingOrder(members)
  const columns = ordered.length <= 3 ? ordered.length : Math.ceil(Math.sqrt(ordered.length))
  const cellWidth = Math.max(...ordered.map(member => member.width))
  const cellHeight = Math.max(...ordered.map(member => member.height))
  const originX = group.x + GROUP_PADDING
  const originY = group.y + GROUP_PADDING + GROUP_HEAD_HEIGHT

  ordered.forEach((member, index) => {
    const row = Math.floor(index / columns)
    const column = index % columns
    positions.set(member.id, {
      x: originX + column * (cellWidth + GROUP_TIDY_GAP) + (cellWidth - member.width) / 2,
      y: originY + row * (cellHeight + GROUP_TIDY_GAP) + (cellHeight - member.height) / 2,
    })
  })

  const moved = members.map(member => {
    const position = positions.get(member.id)
    return position === undefined ? member : { ...member, x: position.x, y: position.y }
  })
  return { positions, box: groupBoxOf(moved) }
}

/**
 * A-10 修订（2026-11-25）：分镜素材组的 **一行一镜** 排版。
 *
 * 用户口径：普通画布里的「分镜托盘」要和视图预览的一行一镜一致 —— 成员在
 * **同一行**从左到右排，序 = 关键帧 → 视频 → 末帧 → 台词（与预览视图同序）；
 * 不再按角色分列纵排（那会把托盘撑成一条竖长条，镜位框也跟着变形）。
 *
 * 锚与收框口径不变（托盘左上角 + groupBoxOf）：所以成员恒落在
 * `group.x + GROUP_PADDING` / `group.y + GROUP_PADDING + GROUP_HEAD_HEIGHT`。
 * 「组随行」的整理布局把托盘框顶放在行顶上方 36px，成员顶边正好与同行分镜卡同线。
 */
function tidyShotGroupLayout(
  group: StudioCanvasNode,
  members: readonly StudioCanvasNode[],
): TidyGroupResult {
  const positions = new Map<string, { x: number; y: number }>()
  const ordered = [...members].sort((left, right) =>
    shotTrayRoleOf(left) - shotTrayRoleOf(right) || left.createdAt - right.createdAt)
  const originX = group.x + GROUP_PADDING
  const originY = group.y + GROUP_PADDING + GROUP_HEAD_HEIGHT
  let x = originX
  for (const member of ordered) {
    positions.set(member.id, { x, y: originY })
    x += member.width + GROUP_TIDY_GAP
  }

  const moved = members.map(member => {
    const position = positions.get(member.id)
    return position === undefined ? member : { ...member, x: position.x, y: position.y }
  })
  return { positions, box: groupBoxOf(moved) }
}

/**
 * A-10：这个托盘是不是分镜素材组（决定「整理」走 shot 分列还是 grid）。
 * 两条判据取并（attachShotGroup 的两条落笔）：组标题「分镜 N · 素材」，或
 * sourceIds 指向分镜卡节点（toolName=submit_storyboard_for_approval）——
 * 后者防用户改过标题；`allNodes` 缺省时只看标题（调用方没有全量表的场合）。
 */
export function isShotMaterialGroup(
  group: StudioCanvasNode,
  allNodes?: readonly StudioCanvasNode[],
): boolean {
  if (group.kind !== 'group') return false
  if (/^分镜\s*\d+\s*·\s*素材$/u.test(group.title ?? '')) return true
  if (allNodes === undefined) return false
  return group.sourceIds.some(sourceId =>
    allNodes.some(node => node.id === sourceId && isShotCard(node)))
}

/**
 * D-1：辅助卡判别 —— extract_last_frame 产物（chain 流程的像素级衔接输入，
 * 对下游工具有用、对人眼无用）。两条判据取并：`auxiliary === true`（落卡即
 * 写入）或 `toolName === 'extract_last_frame'`（兜底，老项目已存在的末帧卡
 * 没有新字段，也让它们同样收起）。参考托盘 / 图层面板 / list_references
 * **不经此判定** —— @ref 引用与节点级重试不受影响，只是画布与整理布局
 * 默认不占位（工具栏开关恢复显示）。
 */
export function isAuxiliaryNode(node: StudioCanvasNode): boolean {
  return node.auxiliary === true || node.toolName === 'extract_last_frame'
}

/**
 * 2026-12-21 用户验收：`web_render_shot` 落的「抽帧评审（N 格）」「评审大图（2×2）」
 * 是 **agent 自检用** 的伴随图，不给用户看。产生路径（host-tools-web-native.ts）已
 * 停止把它们落成画布节点（文件仍落盘、回执给路径）；这里按标题识别**存量节点**，
 * 画布 / 历程 / 布局 / 图层面板统一过滤 —— 数据不删不改，只是不展示。
 */
export function isAgentReviewNode(node: StudioCanvasNode): boolean {
  if (node.kind !== 'image') return false
  if (node.toolName !== undefined && node.toolName !== 'attach_canvas_asset') return false
  const title = node.title ?? ''
  return /(?:^|\s)抽帧评审（[^）]*格）\s*$/u.test(title) || /(?:^|\s)评审大图（2×2）\s*$/u.test(title)
}

/**
 * 2026-12-22 用户验收：`web_render_shot` 落的首帧封面也不在分镜托盘显示。
 * 产生路径已停止把封面落成画布节点（PNG 仍落盘供首帧自检，回执给磁盘路径）；
 * 这里按标题识别**存量节点**，与 `isAgentReviewNode` 并列过滤，数据不删不改。
 * `render-version.ts` 的 `isRenderCompanion` 仍认封面，旧封面照旧随新成片被取代。
 */
export function isShotCoverNode(node: StudioCanvasNode): boolean {
  if (node.kind !== 'image') return false
  if (node.toolName !== undefined && node.toolName !== 'attach_canvas_asset') return false
  return /^S\d+-Sh\d+ 封面$/u.test(node.title ?? '')
}

/**
 * 阅读顺序：先按 y 分「行」（**垂直区间有重叠**即同一行），行内按 x，最后用
 * createdAt 兜底。不按「y 完全相等」判行 —— 手工摆过的成员几乎不可能对齐，
 * 只有按垂直重叠分簇才能把视觉上的一行认出来。
 */
function readingOrder(members: readonly StudioCanvasNode[]): StudioCanvasNode[] {
  const sorted = [...members].sort((left, right) => left.y - right.y || left.x - right.x)
  const rows: StudioCanvasNode[][] = []
  let rowTop = 0
  let rowBottom = 0
  for (const member of sorted) {
    const row = rows[rows.length - 1]
    if (row !== undefined && member.y < rowBottom && member.y + member.height > rowTop) {
      row.push(member)
      rowTop = Math.min(rowTop, member.y)
      rowBottom = Math.max(rowBottom, member.y + member.height)
      continue
    }
    rows.push([member])
    rowTop = member.y
    rowBottom = member.y + member.height
  }
  return rows.flatMap(row => row.sort((left, right) => left.x - right.x || left.createdAt - right.createdAt))
}
