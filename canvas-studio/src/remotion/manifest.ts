/**
 * REQ-034（Remotion 集成）· B1 契约层：`CompositionManifest` 类型与纯函数校验/派生。
 *
 * 技术事实源 = `docs/plans/remotion/remotion-integration-devdoc-2026-10-14.md` §4（v1.3）。
 * 本文件**零 Remotion 依赖**：只有纯数据契约 + 纯函数，两条渲染路线（SSR/CSR）
 * 都复用同一套，故先于 Phase 2/3 落地且不返工。
 *
 * 分层：skill（LLM）产出 JSON 字符串 → `validateManifest` 校验 → 宿主渲染。
 * `audioComposition` **不是** Manifest 输入，由 `deriveAudioComposition` 在宿主侧
 * 派生（避免模型编一个音轨构成骗过校验）。
 *
 * 2026-10-16（CV-334 · B1 批次）三处扩展，都在本文件：
 * 1. **帧级动画**（`VisualState` / `Animate`）：agent 的唯一输出通道是一段 JSON 字符串，
 *    JSON 表达得了*数据*（在哪 / 多久 / 什么色）、表达不了*程序*（怎么随时间变）。
 *    `animate` 就是把这个「程序」压成一段**可校验的声明**（插值本身在 `timing.ts`）。
 * 2. **`transform` 上提到 `BaseTrack`**：此前只有 `VideoClipTrack` 有它 —— 5 种轨里
 *    4 种改不了位置（`Shape` 只有静态 `box`、`TextCard` 位置写死在组件内）。
 * 3. **未知字段 → `warnings`**（不阻断）：此前越界字段**静默丢弃** —— 给 `textCard`
 *    塞 `animation`（少个 e）会得到 `ok=true` / `errors=[]` / `warnings=[]`，成片里
 *    没有动画、且没有任何一方告诉模型。这是最隐蔽的一类限制：不是"做不到"，
 *    是"做不到还不知道"。
 */

import type { StudioAudioComposition } from '../contracts/canvas.js'
import { trackMotionFeatures } from './motion-features.js'
import { compositionFromPresence, compositionFromTimeline } from '../audio-timeline.js'
import { timelineFromManifestAudio } from '../audio-compose.js'
import { formatMotionLint, lintMotion } from './motion-lint.js'
import { captionAudioWarnings } from './caption-audio-audit.js'
import type { SpriteRect } from './sprite.js'
import { validateSpriteRect } from './sprite.js'
import { countSpokenChars } from './word-timing.js'
import { collectAnchorIssues, KNOWN_ANCHOR_KEYS } from './anchor.js'
import {
  ANIMATE_EASINGS,
  isNonEmptyString,
  isRecord,
  validateAnimateWindows,
  validateCalloutTrack,
  validateChartTrack,
  validateDataCardProvenance,
  validateGroupPrecheck,
  validateVoiceGain,
  validateCaptionAudioFrames,
  validateColorShift,
  validateExitMotion,
  validateNonNegativeInteger,
  validateSpringConfig,
  validateStartAfter,
  validateVisualStateFields,
} from './manifest-track-validate.js'
import { validateReveal } from './reveal.js'
import { validateCameraMotion } from './camera-motion.js'
import { lintZOrder } from './manifest-lint.js'
import { flattenTracksDeep } from './group-children.js'
import { textCardCapacityWarnings, type TextFitVariant } from './text-fit-plan.js'

/**
 * 1（CV-463）· **渲染器契约版本**（K-10：单一事实源）。
 *
 * 模板 `meta.json` 里的 `contractVersion` 必须等于它，否则**拒绝编译**（不是 warning）：
 * 静默降级会产出「模板以为有这个能力、渲染器没有」的假成功，比报错难查一个量级。
 * 只在**破坏性**变更时递增（加可选字段不算）。
 */
export const MANIFEST_CONTRACT_VERSION = '1'

/** 成片顶层 Manifest（`render_composition` 的唯一入参结构）。 */
export interface CompositionManifest {
  /** 唯一 id（用 `newAssetId()` 生成，便于血缘与重试）。 */
  id: string
  meta: ManifestMeta
  /** 时间轴轨道（按 `startFrame` 排序后渲染；多轨同帧按数组顺序叠放）。 */
  tracks: CompositionTrack[]
  /** 音频层（可选；复用现有 ffmpeg 混音语义）。 */
  audio?: ManifestAudio
  /** 全局样式（字体 / 主题 / 品牌色）。 */
  global?: ManifestGlobal
}

export interface ManifestMeta {
  title: string
  /** 输出像素（1080 档：16:9 用 1920×1080、9:16 用 1080×1920；渲染尺寸 = 本值 × 质量档 scale）。 */
  width: number
  height: number
  fps: number
  /** 总时长（帧）；= max(track.endFrame)。 */
  durationInFrames: number
  backgroundColor?: string
  /**
   * 三期 W2-4：**全片调色**（对比 / 饱和 / 亮度 / 色温 / 暗角 / 颗粒）。
   *
   * 为什么是全局而不是逐轨 `fx`：调色是「全片统一」的事，逐轨调必然花；缺省不挂任何
   * 滤镜层 ⇒ 老 manifest 逐像素不变。折算在 `timing.ts` 的 `lookStyles`（纯函数）。
   */
  look?: ManifestLook
  /** 三期 W5-3：渲染质量档（也可由工具参数覆盖）。缺省 `standard`。 */
  quality?: RenderQuality
  generatedBy?: string // 批 2-1.2：builder 产物标记；缺失 ⇒ render 侧观察期 warning（P-06 观测口）
  /** 1（CV-463）：产出这份 manifest 的模板 id（`family/id`）。手写 / 自由编排没有这一项。 */
  templateId?: string
  /**
   * 1（CV-463，P-7）：模板家族（`science` / `product` / `report`）。**G2 段组合的判据** ——
   * 拼段的前提是「同族」（版式、字体尺度、构件风格一致）。手写 / 自由编排没有这一项。
   * 可选字段，不影响 `MANIFEST_CONTRACT_VERSION`（旧 manifest 缺它照样合法）。
   */
  family?: string
  /** 三期 W1-3：`off` = 跳过编排体检（lint 只告警，模型可显式关）。 */
  lint?: 'off'
  /**
   * R11 · O-2（2026-11-16）：**段表** —— 每段真实的「内容窗」。
   *
   * 为什么必须有：段渲染过去用 `planStages` 的等分起点（200/400）当段边界，而
   * `applyStageTransitions` 会把下一屏的轨整体左移 10 帧造叠化窗（190/390）——
   * 两者错位 10 帧 ⇒ 每段末尾都含下一段的入场画面 ⇒ 改 s2 必脏 s1（实测
   * `1 复用 / 2 重渲`），“改一段不动全片”根本做不到。
   *
   * 语义：`startFrame` 是该段首轨的**实际**起点（含转场预卷）；`frames` 到下一段
   * 起点（末段到片尾）；**首尾相接、无重叠、Σ = meta.durationInFrames**。
   *
   * 兼容：可选字段（旧 manifest 缺它照样合法），缺省时渲染侧回退旧边界推导。
   * ⚠️ 它**不是渲染输入**：`manifestGlobalsFingerprint` 必须排除，否则段表一改
   * 全段 hash 失效（见 shot-cache.ts）。
   */
  segments?: ManifestSegment[]
}

/** R11 · O-2：段表条目（见 `ManifestMeta.segments`）。 */
export interface ManifestSegment {
  /** 段 id（与 spec `sections[].id` 同源；空屏也保留，保证段序与 sections 一一对应）。 */
  id: string
  /** 该段首帧（含转场预卷，可能早于 stage 等分起点）。 */
  startFrame: number
  /** 段长（帧）；= 下一段 startFrame − 本段 startFrame，末段到片尾。 */
  frames: number
}

/** 三期 W5-3：三档质量预设（`draft` 半分辨率 + 低码率；`standard` 与今天完全一致）。 */
export type RenderQuality = 'draft' | 'standard' | 'high'

/**
 * 质量档 → **输出分辨率缩放**（唯一来源，O-12 复用）。
 *
 * 客户端渲染预设（`QUALITY_PRESETS.scale`）与宿主侧的「素材是否被上采样」判定
 * 必须用同一个数：draft 档实际出片是半分辨率，若拿 `meta.width` 原值去判上采样，
 * 864×480 素材进 640×360 的草稿也会被误报成糊片。
 *
 * 放在 `manifest.ts`（纯类型/常量模块）而不是客户端文件：宿主侧不能 import
 * `client/remotion-render.ts`（那会把 `@remotion/web-renderer` 拖进 host bundle）。
 */
export const RENDER_QUALITY_SCALE: Readonly<Record<RenderQuality, number>> = {
  draft: 0.5,
  standard: 1,
  high: 1,
}

/**
 * 三期 W2-4：全片调色参数。全部可选、全部有缺省中性值（缺省 = 不产生任何样式）。
 *
 * - `contrast` / `saturation` / `brightness`：CSS `filter` 倍率（1 = 不变）；
 * - `temperature`：-1（冷）~ 1（暖）。暖 = sepia + 微负角度；冷 = 低饱和 + 微正角度
 *   （角度按强度缩放，OPT-9 修复后不再使用恒定大角度 hue-rotate）；
 * - `vignette`：0–1，四角压暗强度；
 * - `grain`：0–1，胶片颗粒不透明度（按帧整数偏移，逐帧确定）。
 */
export interface ManifestLook {
  contrast?: number
  saturation?: number
  brightness?: number
  temperature?: number
  vignette?: number
  grain?: number
}

/** 轨道联合类型：视频 / 图片 / 文本卡 / 形状 / 转场 / 音频可视化 / 数据图表 / 词级字幕 / 3D 容器。 */
export type CompositionTrack =
  | VideoClipTrack
  | ImageClipTrack
  | TextCardTrack
  | ShapeTrack
  | TransitionTrack
  | AudioVizTrack
  | ChartTrack
  | CaptionTrack
  | CalloutTrack
  | GroupTrack
  // RQ-22（REQ-038）：聚合型原语 —— N 个同构元素压成 1 条轨。
  | LogoWallTrack
  | AssetGridTrack
  | ChipRowTrack
  | CodePanelTrack
  | TickerTrack
  | DotWaveTrack // CV-495：点阵波（上游 radial-wave 的一轨顶 153 点形态）。
  | ParticleFieldTrack // CV-497（K3）：散粒粒子（雪橇实验沙粒层 —— 散布/团簇 × jitter/breath）。
  | FigureTrack // CV-497（P2）：人物聚合轨（一人一轨 —— 摆动/拉行内建）。

export interface BaseTrack {
  /**
   * 轨道 id（组件层的局部标识）。
   *
   * ⚠️ B1 契约约定（2026-10-16 拍板）：**素材轨（`video` / `image`）的 `id`
   * 必须填该素材的画布节点 id** —— `collectManifestSourceIds` 直接据此产出血缘
   * `sourceIds`（见该函数）。纯呈现轨（`textCard` / `shape` / `transition`）的
   * `id` 是本地 id，不参与血缘。§4.4 示例里的 `t0` 是简化占位，不应照抄到素材轨。
   */
  id: string
  startFrame: number
  durationInFrames: number
  /**
   * 会话效率优化（2026-10-26）· **区域声明 `box`**：把内容约束到画布的一个子区域，
   * 模型不再手算 `transform.scale` + 位移（那一整类几何心算错误由此消灭）。
   *
   * - 语义与 `ShapeTrack` 的既有 `box` 完全同域（本字段就是从那里上提的）：
   *   **0–100 画布百分比，`x` / `y` 是区域中心**（渲染层 `translate(-50%,-50%)`
   *   中心对齐），`w` / `h` 是区域宽高。铺满 = `{x:50,y:50,w:100,h:100}`。
   * - 只对 **video / image / textCard / shape / chart** 生效；`transition` / `audioViz`
   *   给出 `box` 会被 `validateManifest` 拒收（它们的位置由别的字段决定）。
   * - **与位置维度互斥（video / image / textCard）**：`transform.x/y`、`animate` 的
   *   `from.to.x/y`、`exit.to.x/y`、`orbit` 与 `box` 同时声明 ⇒ 报错（位置来源必须唯一，
   *   与 orbit 的 D-02 决策同口径）；`scale` / `rotation` / `opacity` 仍可用（绕区域中心生效）。
   *   **shape 轨豁免**：沿用既有语义（box 是缺省落点，transform/animate 显式 x/y 覆盖之；
   *   出画布也不查 —— 存量示例本有 x:0,y:0 贴边写法），收紧会拒掉历史 manifest。
   * - `shape:'path'` 铺满画布，`box` 不生效（校验层 warning）。
   */
  box?: ManifestBox
  /**
   * 静态变换（百分比坐标系，相对画布）。**5 种轨通用**（CV-334 从 `VideoClipTrack` 上提）。
   *
   * 与 `animate` 的分工：`transform` 是"不动的那个姿势"，`animate` 是"从 A 姿势到 B 姿势"。
   * 两者同时给出时，`animate` 覆盖它声明过的维度，未声明的维度取 `transform` 的值。
   */
  transform?: Transform
  /**
   * 帧级动画（CV-334 新增）：一条或**多条**，多条按数组顺序叠加（后者覆盖前者声明过的维度）。
   *
   * 缺省 = 静止（与 CV-334 之前的全部老写法**行为完全一致**）。插值实现是纯函数
   * `animateStateAt`（`timing.ts`）—— 组件不得自己写插值、更不得用 CSS
   * `transition` / `@keyframes`（逐帧截图走真实时钟 ⇒ 同一份 manifest 渲两次不一样）。
   */
  animate?: Animate | Animate[]
  /**
   * 首尾淡入淡出帧数（CV-334 新增）：`0` = **硬切**；缺省 `DEFAULT_FADE_FRAMES`（6），
   * 即 CV-334 之前的强制行为。此前「硬切」只是 `TextCard` 里 `subtitle` 的**组件内特例**，
   * 契约里没有字段能关 ⇒ 「硬切入场 + 入场动画」这个最基础的组合做不出来。
   */
  fadeFrames?: number
  /**
   * 二期 A1：公转（帧级，纯函数求值）。
   *
   * **与 `transform` / `animate` 的位置维度互斥**：三者只能有一个当位置来源
   * （同时声明 ⇒ `validateManifest` 报错，而不是静默择一 —— 静默择一会让模型
   * 写了 `orbit` 却看到元素不动，误判成渲染 bug）。
   */
  orbit?: OrbitMotion
  /**
   * 二期 A2：视觉效果（`glow` / `stroke` / `shadow` / `blur` / `maskFade`）。
   * 折算在 `animated-style.ts`（唯一接线点），5 类组件共用同一份口径。
   */
  fx?: TrackFx
  /**
   * 三期 W1-1：**退场动画**。缺省无退场（与三期之前完全一致）。
   *
   * `from` 由引擎自动取「入场动画在退场起点处的读数」⇒ 不会跳变；只想写 `to`。
   */
  exit?: ExitMotion
  /**
   * 三期 W1-2：**顺序衔接**。与 `startFrame` 互斥。
   *
   * 解析发生在宿主 `normalizeManifestTiming()`（纯函数），渲染器永远看不到它。
   */
  startAfter?: StartAfter
  /**
   * CV-497（P1）：**周期重放** —— 轨内 `animate` 段序列被视作一个**周期模板**，
   * 渲染端以 `轨内本地帧 % periodFrames` 取模重放（雪橇实验的「摆动 10 循环手铺」
   * 由此一行表达，845 段 → 预期 ≤120 段）。
   *
   * - 只作用于 **animate 插值**：`fadeFrames` 淡入淡出与 `exit` 退场不吃取模（真实
   *   轨长口径不变），「入场淡入 + 周期循环 + 末段退场」三层语义互不污染；
   * - 校验（`manifest-track-validate.ts`）：`periodFrames` ≥1 整数且 ≤ 轨长；
   *   animate 段序列必须**无缝铺满** `[0, period)`（缺口帧取模后会「回到入场前」断裂）；
   * - 向后兼容：不声明 `cycle` ⇒ 求值路径与旧实现逐字节一致（老 manifest 逐像素不变）。
   */
  cycle?: { periodFrames: number }
  /**
   * 三期 W2-5：混合模式（CSS `mix-blend-mode`）。缺省 `normal` ⇒ 不写样式，
   * 老 manifest 像素不变。零运行时成本（GPU 合成）。
   *
   * 保留 · **当前不生效**（CV-477）：渲染器 4.0.535 不解析 mix-blend-mode
   * （`BLEND_SUPPORTED=false`，唯一写样式出口 `remotion/blend.ts`）。合法值放行 +
   * 「已忽略」warning，渲染器升级后整体自动生效。
   */
  blend?: TrackBlend
  /**
   * 三期 W2-3：**颜色过渡**。作用于 `shape.color` / `textCard.accentColor` /
   * `audioViz.color`；sRGB 线性插值，区间外取端点。
   */
  colorShift?: ColorShift
  /**
   * P3（2026-11-03）：**分区揭示**（卡片级）。缺省无 = 整卡随轨道出现（与之前一致）。
   * `wipe` = 帘式擦除、`spotlight` = 聚光圆扩出；纯帧函数在 `reveal.ts`，渲染端由
   * RevealShell 在轨内坐标系按帧求值 clip-path（确定性铁律同 animate）。
   */
  reveal?: TrackReveal
}

/**
 * 三期 W1-1：退场动画。
 *
 * 区间 = `[dur - gapFrames - durationInFrames, dur - gapFrames)`；`to` 必填，
 * `from` 自动取入场读数。`durationInFrames` 缺省 = 入场时长 × 0.6（clamp 4–12）——
 * 「退场比进场快」是专业动效纪律，不该让模型每次手算。
 */
export interface ExitMotion {
  /** 退场终点（只写想变的维度）。 */
  to: VisualState
  /** 退场耗时（帧）；缺省按入场时长的 0.6 倍推导。 */
  durationInFrames?: number
  /** 缓动（缺省 `easeIn`：退场加速离开，与入场的减速落位互补）。 */
  easing?: AnimateEasing
  /** 距轨道末尾提前结束的帧数（缺省 0 = 贴着轨道末尾退场）。 */
  gapFrames?: number
}

/**
 * 三期 W1-2：顺序衔接 —— 本轨从「另一条轨结束之后」开始。
 *
 * 引用必须指向**数组中更靠前**的轨（天然无环，无需拓扑排序）；与 `startFrame` 互斥。
 *
 * O-08：`gapFrames` **允许负数 = 与引用轨重叠**（`-10` = 重叠 10 帧，正好一个 10 帧
 * 叠化窗口）。原实现强制 `>= 0`，导致 `startAfter` 只能产出相邻/留空，产不出转场
 * 需要的重叠 ⇒ 只要片子用转场，顺序衔接就永远用不上。
 */
export interface StartAfter {
  trackId: string
  /**
   * 两轨之间的空档帧（缺省 0 = 紧接）；**负数 = 与引用轨重叠的帧数**。
   *
   * 解析式始终是 `引用轨.startFrame + 引用轨.durationInFrames + gapFrames`，负号自己
   * 就是减法。要与 `transition` 对齐时长：10 帧叠化就写 `-10`。
   */
  gapFrames?: number
}

/** 三期 W2-5：混合模式白名单（CSS `mix-blend-mode` 的子集）。 */
export type TrackBlend = 'normal' | 'screen' | 'multiply' | 'overlay' | 'soft-light'

/** S6（2026-11-28）：caption 播放语义（缺省 selfPlay = 本轨自播，向后兼容）。 */
export type CaptionSrcMode = 'selfPlay' | 'displayOnly'

/** 三期 W2-3：颜色过渡（sRGB 线性插值）。 */
export interface ColorShift {
  /** 起始色（`#rgb` / `#rrggbb`）。 */
  from: string
  /** 结束色（`#rgb` / `#rrggbb`）。 */
  to: string
  /** 轨内相对起始帧（缺省 0）。 */
  startFrame?: number
  /** 过渡时长（帧，缺省 = 整轨）。 */
  durationInFrames?: number
  /** 缓动（缺省 `easeInOut`）。 */
  easing?: AnimateEasing
}

/**
 * 区域声明（会话效率优化 2026-10-26）：0–100 画布百分比，**`x` / `y` 是区域中心**
 * （与 `Transform.x/y` / `orbit.center` 同域；渲染层 `translate(-50%,-50%)` 中心对齐）。
 * 铺满全屏 = `{x:50,y:50,w:100,h:100}`；右半区 = `{x:71,y:50,w:58,h:100}`。
 */
export interface ManifestBox {
  /** 区域中心的水平位置（0–100 画布百分比）。 */
  x: number
  /** 区域中心的垂直位置（0–100 画布百分比）。 */
  y: number
  /** 区域宽度（0–100 画布百分比）。 */
  w: number
  /** 区域高度（0–100 画布百分比）。 */
  h: number
}

import type { Transform, VisualState } from './manifest-transform.js'
export type { Transform, VisualState } from './manifest-transform.js'
// RQ-22（REQ-038）：聚合型原语的类型在 `manifest-aggregates.ts`（棘轮外提，同
// manifest-transform 先例）；本文件 re-export 并接线 union / TRACK_TYPES / 校验。
export type {
  AggregateFit,
  AggregateTrack,
  AssetGridTrack,
  ChipRowTrack,
  CodePanelTrack,
  DotWaveTrack,
  FigureTrack,
  ParticleFieldTrack,
  LogoWallTrack,
  TickerTrack,
} from './manifest-aggregates.js'
export { AGGREGATE_KNOWN_KEYS, AGGREGATE_TYPES, validateAggregateTrack } from './manifest-aggregates.js'
import { AGGREGATE_KNOWN_KEYS, validateAggregateTrack } from './manifest-aggregates.js'
import type { AssetGridTrack, ChipRowTrack, CodePanelTrack, DotWaveTrack, FigureTrack, LogoWallTrack, ParticleFieldTrack, TickerTrack } from './manifest-aggregates.js'

/**
 * 缓动白名单（CV-334；三期 W2-1 扩档）。
 *
 * ⚠️ **只增不改**：老 4 档（`linear` / `easeIn` / `easeOut` / `easeInOut`）的公式一字不动
 * —— 它们决定了历史 manifest 的逐像素结果。新 7 档 + `spring` 是纯追加。
 *
 * 仍然**不开放任意贝塞尔**：模型编非法控制点的概率很高，命名曲线已覆盖 95% 场景。
 */
export type AnimateEasing =
  | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut'
  | 'easeInCubic' | 'easeOutCubic' | 'easeInOutCubic'
  | 'easeOutQuart' | 'easeOutExpo' | 'easeOutCirc' | 'easeInOutExpo'
  | 'backOut'
  | 'spring'

/** 三期 W2-2：spring 物理参数（缺省 170 / 18 / 1 ⇒ ζ≈0.69、过冲约 5%）。 */
export interface SpringConfig {
  /** 刚度（越大越快）。 */
  stiffness?: number
  /** 阻尼（越大越不过冲）。 */
  damping?: number
  /** 质量（越大越慢）。 */
  mass?: number
}

/**
 * 一条帧级动画（CV-334）：轨内**相对帧**区间 `[startFrame, startFrame + durationInFrames)`
 * 内，从 `from` 线性/缓动插值到 `to`；区间之前取 `from`、之后取 `to`（端点收敛）。
 */
export interface Animate {
  /** 起点（必填）。 */
  from: VisualState
  /** 终点（必填）。 */
  to: VisualState
  /** 轨内相对起始帧（缺省 0 —— 即轨道开始）。 */
  startFrame?: number
  /** 动画时长（帧，缺省 = 整轨长）。 */
  durationInFrames?: number
  /** 缓动（缺省 `easeInOut`；`linear` 需显式指定）。 */
  easing?: AnimateEasing
  /** 三期 W2-2：`easing: 'spring'` 时的物理参数（其它缓动下无效）。 */
  spring?: SpringConfig
}

/**
 * 二期 A1：**公转**（关系类动画的一等声明）。
 *
 * 为什么需要一等字段：JSON 表达得了"什么"，表达不了"绕谁转"。此前「行星绕太阳」只能由
 * skill 侧内联上百个关键帧（`motion-helpers.mjs` 手算像素坐标），既贵又易错，且模型
 * 几乎必然写错其中几帧。公转是**帧的函数**，一行声明即可。
 *
 * 求值在 `timing.ts` 的纯函数 `orbitStateAt`（零 Remotion 依赖，Host 可算、可单测）。
 * 坐标系与 `Transform.x/y` 同域：0–100 画布百分比。
 */
export interface OrbitMotion {
  /** 圆心（百分比坐标）。 */
  center: { x: number; y: number }
  /** 半径（与 x/y 同单位，必须 > 0 且 ≤ 100）。 */
  radius: number
  /** 起始角度（度）。0° = 正右（+x），角度增大 = 顺时针（屏幕 y 向下）。缺省 0。 */
  startAngle?: number
  /** 转一圈所需帧数（> 0）。缺省 = 本轨 `durationInFrames`。 */
  periodInFrames?: number
  /** 方向；缺省 `cw`（顺时针）。 */
  direction?: 'cw' | 'ccw'
}

/**
 * 二期 A1：**路径生长**（只用于 `shape:'path'` 轨）。
 *
 * 语义：轨内相对帧 `[startFrame, startFrame + durationInFrames)` 上，描边从 0 长到 `to`；
 * 区间之前为 0、之后恒为 `to`（端点收敛，不跳变）。求值在 `drawProgressAt`（纯函数）。
 */
export interface DrawMotion {
  /** 生长到多少比例（0–1），缺省 1 = 全画出。 */
  to?: number
  /** 轨内相对起始帧（缺省 0）。 */
  startFrame?: number
  /** 生长耗时（帧，缺省 = 整轨）。 */
  durationInFrames?: number
  /** 缓动，沿用 `AnimateEasing` 白名单（缺省 `easeInOut`）。 */
  easing?: AnimateEasing
}

/**
 * 二期 A2：**视觉效果**（单值枚举，不做组合数组 —— 组合会让模型乱搭）。
 *
 * ⚠️ 字段名用 `fx` 而不是 `effect`：`TransitionTrack.effect` 已占用该名
 * （值域 `fade|slide|zoom|dissolve`），同名同层会同时污染类型、`KNOWN_TRACK_KEYS`
 * 与工具描述。折算在 `resolveAnimatedStyle`（唯一接线点），组件只负责贴样式。
 */
export type TrackFx = 'glow' | 'stroke' | 'shadow' | 'blur' | 'maskFade' | 'outline' | 'metal'
  | 'grayscale'

/**
 * ≥95% 对齐 S1-B：**媒体轨裁切形态**（`video` / `image` 轨的 `clip` 字段）。
 * `circle` = 圆形裁切（圆形 PIP / 头像端口；#16 C 格实证 `clip-path: circle()` 真出画）。
 */
export type TrackClip = 'circle'

/** 媒体裁切白名单（校验层用）。 */
export const MEDIA_CLIPS = new Set<string>(['circle'])

export interface VideoClipTrack extends BaseTrack {
  type: 'video'
  /** 同源资产 URL（`/canvas-studio/assets/...`）或本地绝对路径。 */
  src: string
  /** 是否启用 Ken-Burns 缓慢推拉（默认 false）。 */
  kenBurns?: boolean
  /**
   * ≥95% 对齐 S1-B：裁切形态（缺省不写 = 不裁，老 manifest 逐帧不变）。
   * `circle` = 圆形（圆形 PIP / 头像端口）；配合 `box` 圈出的区域裁成圆。
   */
  clip?: TrackClip
  /**
   * 三期 W3-1：从源素材第几帧开始用（**输出合成帧**口径；源 fps 不同由宿主换算）。
   * 缺省 0 = 从头。
   */
  trimBeforeFrames?: number
  /** 三期 W3-1：播放速率（0.1–4；0.5 = 慢动作，2 = 快放）。缺省 1。 */
  playbackRate?: number
  /** 三期 W3-1：静音（关掉片段原声）。缺省 false。 */
  muted?: boolean
  /** 三期 W3-1：音量（0–1）。缺省 1。 */
  volume?: number
  /** 三期 W3-1：轨道时长超过素材时循环播放。缺省 false。 */
  loop?: boolean
}

/**
 * RQ-23（REQ-038）：**多关键帧相机**的单个关键帧（2D 轻量版，零新依赖 —— 不引入
 * `three` / `@remotion/three`，守「零打包 +0MB」路线）。
 *
 * `frame` 是**轨内本地帧**；x/y 是设计 px（1080 基准，`scaleDesignPx` 换算）；
 * `zoom` 缩放、`rotZ` 平面旋转、`rotX`/`rotY` 借 CSS `perspective()` 做伪 3D 俯仰/
 * 偏航（覆盖 80% 推镜需求；真 3D 不在本条范围，需求正本 §3 RQ-23 明确）。
 * 每个字段可缺省 —— 缺省即取静态缺省（x/y=0、zoom=1、rot=0、persp=800）。
 */
export interface CameraKey {
  /** 轨内本地帧（≥0；keys 按 frame 严格递增）。 */
  frame: number
  x?: number
  y?: number
  zoom?: number
  rotX?: number
  rotY?: number
  rotZ?: number
  /** 透视距离（px，CSS `perspective()`；缺省 800）。 */
  persp?: number
}

/** RQ-23：多关键帧相机运动 —— 段内按 `easing` 插值，相邻 key 之间线性插值字段。 */
export interface CameraMotion {
  /** 关键帧序列（1–64，frame 严格递增；≥3 帧才有「平滑多段」意义）。 */
  keys: CameraKey[]
  /** 插值缓动（沿用 `AnimateEasing` 白名单；缺省 easeInOut —— 老 animate 同缺省）。 */
  easing?: AnimateEasing
}

export interface ImageClipTrack extends BaseTrack {
  type: 'image'
  src: string
  /** 图片展示形态：`cover`（默认，填满）/ `contain`（留边）/ `kenburns`。 */
  fit?: 'cover' | 'contain' | 'kenburns'
  /**
   * ≥95% 对齐 S1-B：裁切形态（缺省不写 = 不裁，老 manifest 逐帧不变）。
   * `circle` = 圆形 PIP（竖幅人像端口之外的第二种版式）。
   */
  clip?: TrackClip
  /**
   * CV-392（REQ-036 R-2）：精灵图子区域裁切 —— 百分比 `{x,y,w,h}`（0–100，与 box
   * 同口径），圈出的**子区域**按 `fit` 语义铺进轨道层（「把圈出的区域当作这张图」；
   * kenburns 仍可叠加）。缺省不写 = 整图，老 manifest 逐帧不变。
   */
  sourceRect?: SpriteRect
  /**
   * 素材含 alpha 通道（宿主在渲染前探测 PNG colorType 4/6 / WebP alpha 位后写入，
   * 非模型输入）。为 true 时 ImageClip 不给媒体层垫底色 —— 甜品复刻会话实测：
   * 硬编码 `#05080f` 垫底会让透明产品图带一块深底，逼模型改走白底方图路径。
   * 缺省（老 manifest）＝垫底，逐帧不变。
   */
  hasAlpha?: boolean
  /**
   * RQ-23（REQ-038）：多关键帧相机（2D 轻量版）。声明即接管媒体层的位移/缩放/
   * 旋转（叠加在 `animate` 的整轨变换之上、`kenburns` 的 extraScale 之外）；
   * 插值与缺省由 `camera-motion.ts` 纯函数承担（同 manifest 全域禁随机源）。
   * 缺省不写 = 无相机层（老 manifest 逐像素不变，DOM 结构也不多一层）。
   */
  camera?: CameraMotion
  caption?: string
}

/** 三期 W4-2：文本动效预设。 */
export type TextAnimPreset = 'fadeUp' | 'maskReveal' | 'typewriter' | 'wordStagger'

/** 三期 W4-2：文本动效参数（全部有缺省值）。 */
export interface TextAnimOptions {
  /** 相邻词/字之间错开多少帧（缺省 3）。 */
  wordDelayFrames?: number
  /** 上浮距离（像素，缺省 14）。 */
  offsetY?: number
  /** 模糊强度（像素，缺省 4；0 = 不模糊）。 */
  blur?: number
}

export interface TextCardTrack extends BaseTrack {
  type: 'textCard'
  /**
   * 卡片样式：字幕条 / 数据卡 / 标题卡 / 要点列表 / 帧级时间码（≥95% 对齐 S1-B）。
   * `timecode` 渲染 `HH:MM:SS:FF`（纯帧函数 `timecode.ts`，按本画布 fps 取帧号）；
   * `text` 作为可选静态标签（如 `REC`），`accentColor` 染标签。
   */
  variant: 'subtitle' | 'dataCard' | 'title' | 'bullets' | 'timecode'
  /** 主文本（`subtitle` / `title` / `bullets` 每行一条）。 */
  text: string | string[]
  /** `dataCard` 专用：键值对（如 `[{k:'全球老龄化',v:'16%'}]`）。 */
  data?: { k: string; v: string }[]
  accentColor?: string
  /**
   * RQ-03（REQ-038）：**主文本色**（与 `accentColor` 分工 —— accent 染强调元素：
   * timecode 标签 / dataCard 边框与数值 / bullets 圆点；`color` 染正文本身）。
   * 各变体旧硬编码色成为缺省值 ⇒ 老 manifest 逐像素不变。
   */
  color?: string
  /**
   * RQ-07（REQ-038）：`title` 变体的底板（缺省 `'auto'` = 旧硬编码 `rgba(0,0,0,0.35)`
   * 暗底，老 manifest 逐像素不变）；`'none'` = 无底板（标题直接叠在画面上）。
   * 仅 `title` 变体消费，其他变体写了只收 warning 不生效。
   */
  plate?: 'auto' | 'none'
  /**
   * RQ-038 口播模板批（2026-11-13）：`subtitle` 变体的**字幕条底色**。缺省 =
   * 旧硬编码 `rgba(0,0,0,0.62)` ⇒ 老 manifest 逐像素不变。仅 subtitle 消费
   *（信息流口播的卖点花字需要可配底色 —— 白底黄底黑字是口播观感的核心）；
   * 其他变体写了只收 warning。
   */
  background?: string
  /**
   * RQ-02（REQ-038）：字距（px，可为负做紧排）。度量与渲染**同源**：折行预算
   *（`text-fit-plan.ts` → `timing.ts` 的 `wrapByWidth`）与 CSS `letter-spacing`
   * 消费同一个值。缺省不写 = 不施加（老 manifest 逐像素不变）。
   */
  letterSpacing?: number
  /**
   * RQ-02（REQ-038）：字距（em，相对**最终字号**）。源工程口径是 em 紧排
   *（`TitleCard.tsx` 正文 `-0.022em`）—— em 直接写比手算 px 更贴近设计稿。
   * 与 `letterSpacing` 同时给时 **em 优先**（px 被忽略）；渲染层落 CSS `em`
   * 串（浏览器相对最终字号换算），度量层在折行时按当前迭代字号 × em 同步折算
   * ⇒ 缩号迭代下两者口径仍一致。
   */
  letterSpacingEm?: number
  /** 三期 W4-2：入场文本动效预设（缺省无 —— 与三期之前一致）。 */
  anim?: TextAnimPreset
  /** 三期 W4-2：文本动效参数。 */
  animOptions?: TextAnimOptions
  /**
   * P2'（2026-11-03）：`dataCard` 专用 —— 数位滚动。`data[].v` 是「纯数字 ± 前后缀」
   * （如 `16%` / `¥3.2` / `45.1亿`）时，数值在前 45 帧从 0 缓出滚到目标值，前后缀原样
   * 保留；含多个数字段或非数字（`12abc34` / 纯文案）的 v 静态显示（容错，不报错）。
   * 缺省 false = 老行为（数值静态）。非 dataCard 变体写了只收 warning 不生效。
   */
  countUp?: boolean
  /**
   * B-4（CV-440，P-01/P-17）：数值型事实的溯源声明 —— 触发口径收窄（见
   * `data-provenance.ts` 的 `looksLikeNumericFact`）：温标 / 量级 / 百分比等
   * 可溯源数字缺它才 warning；BPM / 时长 / 计数等元数据豁免。
   * 特殊值 `'observed'`（自己实测 / 片内观察）与 `'inline'`（占位演示数据）
   * = 声明「非外部事实」，同样豁免 —— 给练习片一个不编造出处的诚实出口。
   */
  dataSource?: string
  /**
   * R11（2026-11-16）：**分段着色** —— 把 `text` 里出现的某个子串染成指定颜色。
   *
   * 参考片（小红书财经科普）的大标题里，两个关键词各是一种颜色（「继续」橙 /
   * 「回来」青，「还是」保持白）。此前只能用整句 `accentColor` 或 `color`，
   * 遇到这种「同一句里两色」就只能放弃 —— 而那正是这类片最强的视觉记忆点。
   *
   * 口径（都是为了让模型不容易写错）：
   * - **不改 `text`**：`text` 仍是唯一文案来源，这里只是「上色说明」，两者不会打架；
   * - 命中规则 = `text.indexOf(h.text)` **第一处**（不区分大小写不做，不做正则）；
   *   同一子串出现多次时只有第一处变色 —— 这是刻意取舍，写清比「猜意图」更可靠；
   * - 互不重叠：后声明的高亮不得与已占用的字符区间相交（校验期 warn，渲染取先声明的）；
   * - 只在 `text` 为**字符串**时生效；`string[]`（bullets 每行一条）走不进分段渲染，
   *   写了只收 warning（要逐行变色请拆成多条轨）。
   */
  highlights?: TextHighlight[]
}

/** R11 · 分段着色的一项（`text` 是 `textCard.text` 的子串）。 */
export interface TextHighlight {
  /** 要高亮的子串（非空；必须在 `text` 里出现，否则只 warn 不阻断）。 */
  text: string
  /** 高亮色（CSS 颜色串）。 */
  color: string
}

export interface ShapeTrack extends BaseTrack {
  type: 'shape'
  /**
   * 形状种类：
   * - 老 4 种（`rect` / `circle` / `line` / `gradient`）保持手写实现**不动**
   *   （换实现 = div→svg，老 manifest 像素会变，违反「旧 manifest 逐帧不变」铁律）；
   * - `path`（二期 A1）：SVG 路径，配 `d` / `strokeWidth` / `draw`；
   * - `arrow` / `triangle` / `star` / `polygon`（二期 A3）：几何由
   *   `shape-geometry.ts` 纯函数算出顶点，再以 `<polygon>` 渲染；
   * - `dotGrid`（≥95% 对齐 S1-B）：SVG `<pattern>` 平铺点阵（配 `dotRadius` /
   *   `dotSpacing`；**必须走 SVG pattern** —— CSS `radial-gradient` 平铺被
   *   web-renderer 4.0.535 整个忽略，#16 首轮实证）。缺省铺满画布（背景底纹定位），
   *   与老形状缺省的 30×20 小块不同，契约里写明。
   * - `vignette`（RQ-09，REQ-038）：**轨级暗角**（配 `strength`）。源工程 11 个场景
   *   全部挂 `Vignette strength=0.45–0.7`（`src/po/ui.tsx:48-55`），产品此前只有
   *   `meta.look.vignette` 全局一份 ⇒ 逐镜头强度不可表达。缺省铺满画布（暗角是
   *   镜头级 overlay）；中心 50%/44%、透明环 38%、半径 118%/88% = 源工程口径。
   */
  shape: 'rect' | 'circle' | 'line' | 'gradient' | 'path' | 'arrow' | 'triangle' | 'star' | 'polygon'
    | 'dotGrid'
    | 'vignette'
  color: string
  // `box` 已上提到 `BaseTrack`（会话效率优化 2026-10-26）——语义不变（0–100、x/y 中心），
  // shape 轨经继承继续持有；`path` 轨铺满画布、`box` 不生效（校验层 warning）。
  /**
   * `shape:'path'` 必填：SVG path 的 `d`。
   *
   * 坐标空间 = **0–100 双轴百分比**（`viewBox="0 0 100 100"` + `preserveAspectRatio="none"`），
   * 与 `box` 同域、**非等比** —— 16:9 画布下正圆的 `rx:ry` 比是 `1 : 0.5625`。
   */
  d?: string
  /** `shape:'path'` 的描边宽度（百分比单位，缺省 0.5；相对 100 单位盒）。 */
  strokeWidth?: number
  /** `shape:'path'` 的生长控制；缺省 = 全画出。 */
  draw?: DrawMotion
  /**
   * `shape:'dotGrid'`：相邻点位的**中心距**（px，pattern 单元边长；缺省 24）。
   * 数值越小点越密 —— 原片背景是细密点阵，常用 16–32。
   */
  dotSpacing?: number
  /** `shape:'dotGrid'`：点半径（px，缺省 2）。颜色取本轨 `color`。 */
  dotRadius?: number
  /**
   * 旋转 / 缩放轴心（P1，2026-11-03）：相对形状自身盒的百分比，CSS
   * `transform-origin` 同口径；缺省 50/50 = 盒中心 ⇒ 老 manifest 逐像素不变。
   * 典型用法：指针 = 细长 rect + `pivot:{x:50,y:100}`（绕底端）配 `animate.rotation`。
   * 轴心静止落点 = box 中心 + (pivot−50)% × 盒尺寸（`box` 仍是**中心**语义，不因 pivot 改变）；
   * `shape:'path'` 的渲染层是铺满画布的 AbsoluteFill，此时轴心按**画布百分比**解释。
   */
  pivot?: { x?: number; y?: number }
  /**
   * RQ-04（REQ-038）：`rect` 圆角（px；药丸 = 高度一半）。缺省 0 = 直角（老行为）。
   * 与 `stroke` / `dash` 任一声明 ⇒ rect/circle 切到 **SVG 像素坐标新路径**
   * （老 div 实现不支持描边/虚线/圆角）；三个都不写 ⇒ 老 div 路径，逐像素不变。
   */
  radius?: number
  /**
   * RQ-04（REQ-038）：`rect` / `circle` / `line` 的描边色（`'transparent'` 填充 + 描边 = 空心框 /
   * 命中环）。描边宽用 `strokeWidthPx` —— **刻意不复用** `shape:'path'` 的 `strokeWidth`
   *（百分比单位）：同名字段双单位必然误用（仓内先例：`fx` 刻意避开 `effect` 撞名）。
   *
   * `line` 上缺省回落 `color`（R11-DAT6）：老调用方只写 color，语义不该因为新增描边能力而断掉。
   */
  stroke?: string
  /** RQ-04（REQ-038）：`rect` / `circle` / `line` 描边宽（px，缺省 2）。见 `stroke` 注释。 */
  strokeWidthPx?: number
  /**
   * RQ-04（REQ-038）：虚线 `[dash, gap]`（px，`stroke-dasharray`）。缺省实线。
   *
   * R11-DAT6 扩到 `line`：参考均值线 / 基线的水平虚线此前没有原语（老 line 是 4px
   * 实心 div，dash 无处可落），图卡只能画实线或干脆不画。
   */
  dash?: [number, number]
  /**
   * CV-497（K1）：虚线**流动速度**（px/帧，带符号 —— 正 = 图案向路径起点方向退，
   * 负 = 向前行进方向流）。仅 `dash` 已声明的 rect / circle / line 生效（与 dash 同域，
   * 未声明 dash 时校验层 warning「已忽略」）。渲染层 `stroke-dashoffset = -dashFlow ×
   * 轨内本地帧` —— 纯帧函数，确定性铁律兼容（与 `draw` 生长同路）；雪橇实验缺口
   * K1 的正面回答：网页的「箭头虚线流动 / 水桥流动」由此一行声明表达。
   */
  dashFlow?: number
  /**
   * RQ-06（REQ-038）：`shape:'gradient'` 的渐变类型。缺省 `'linear'` = 老 div 实现
   *（`linear-gradient(135deg, color, rgba(0,0,0,0.15))`，逐像素不变）。`'radial'` 走
   * SVG `radialGradient` —— CSS `radial-gradient` 平铺被 web-renderer 4.0.535 整个忽略
   *（#16 实证，`timing.ts` fxStyles('metal') 注释同结论），必须走 SVG（与 dotGrid 同路）。
   */
  gradientType?: 'linear' | 'radial'
  /** RQ-06：radial 圆心（box 百分比，缺省 `{x:50, y:50}` = 盒中心）。 */
  gradientCenter?: { x?: number; y?: number }
  /** RQ-06：radial 半径（box 百分比，缺省 `{x:60, y:50}`；源片光晕 60%/50% 量级）。 */
  gradientRadius?: { x?: number; y?: number }
  /** RQ-06：radial 边缘色。缺省 = `color` 同 RGB 全透明（hex 可解析时）/ `'transparent'`。 */
  gradientTo?: string
  /**
   * RQ-09（REQ-038）：`shape:'vignette'` 的边缘暗度（0–1，边缘 = `color` @ 该 alpha）。
   * 缺省 0.5。源工程 11 镜头实测 0.45–0.7。
   */
  strength?: number
}

export interface TransitionTrack extends BaseTrack {
  type: 'transition'
  /**
   * 作用于相邻两轨的转场类型。
   *
   * 老 4 种（`fade` / `slide` / `zoom` / `dissolve`）语义不变；二期 A4 新增
   * `wipeLeft` / `wipeRight`（`clipPath` 硬边推进）、`clock`（polygon 扇形扫描）、
   * `flipX`（2D 压扁翻面）—— 全部按帧求值，**不用** CSS transition。
   * 能力基准 #09 收口（2026-10-31）新增三种无 WebGL 近似转场：`zoomBlur`（径向
   * 模糊推近）/ `linearBlur`（方向模糊横移）/ `crossWarp`（水平挤压交换），
   * 全部 transform + `filter: blur` 白名单内，参数为基准实测值。
   */
  effect: 'fade' | 'slide' | 'zoom' | 'dissolve' | 'wipeLeft' | 'wipeRight' | 'clock' | 'flipX'
    | 'zoomBlur' | 'linearBlur' | 'crossWarp'
  /** 作用的源轨道 id（前一轨）。 */
  fromTrackId: string
  /** 作用的目标轨道 id（后一轨）。 */
  toTrackId: string
  /** 三期 W2-6：转场缓动（缺省沿用各效果的线性推进 —— 老 manifest 不变）。 */
  easing?: AnimateEasing
  /** 三期 W2-6：软化边缘（0–1；0 = 硬边，与今天一致）。只对 wipe 生效。 */
  softness?: number
  /** 三期 W2-6：方向（只对 slide / wipe 生效；缺省按效果自身语义）。 */
  direction?: 'left' | 'right' | 'up' | 'down'
}

/**
 * 二期 B1：**音频可视化**轨（波形 / 频谱柱随音频跳动）。
 *
 * 音频振幅在浏览器侧解码（`AudioViz.tsx` 用原生 `AudioContext.decodeAudioData`），
 * 解码结果只当**数据**喂给纯函数 `waveformBars`（`timing.ts`）决定每帧柱高 ——
 * 组件里不写插值，否则同一 manifest 渲两次柱高可能不同。
 */
export interface AudioVizTrack extends BaseTrack {
  type: 'audioViz'
  /** 音频资产 URL（与 `audio.bgmUrl` 同一套同源约束）。 */
  src: string
  /** 柱数（缺省 24，范围 1–128）。 */
  bars?: number
  /** 柱色（缺省主题蓝）。 */
  color?: string
  /** 形态：`bars`（单向）/ `mirror`（上下对称）/ `line`（连续波形线）。缺省 `bars`。 */
  mode?: 'bars' | 'mirror' | 'line'
  /** 振幅增益（0–4，缺省 1.6；人声/配乐响度差异大，靠它调视觉幅度）。 */
  gain?: number
  /** 波形区高度（占画布高度百分比，缺省 30）。 */
  heightPercent?: number
  /** 贴底还是贴顶（缺省 `bottom`）。 */
  position?: 'bottom' | 'top'
  /** 三期 W3-3：帧间指数平滑（0–0.9；0 = 不平滑，与今天一致）。 */
  smoothing?: number
  /** 三期 W3-3：柱体渐变（缺省纯色）。 */
  gradient?: { from?: string; to?: string }
  /**
   * 能力基准 #06 收口（2026-10-31）：**分频段**模式 —— 六级 box 低通级联（窗口随
   * 采样率缩放）拆出低/中/高能量，柱高取各自频段包络、柱色按频段族（低蓝→高红）。
   * 只对 `bars` / `mirror` 生效（`line` 模式校验层告警忽略）；`gradient` 同时给会被告警
   * 不生效（逐柱用 `bandColors`）。
   */
  bandSplit?: boolean
  /** 分频段柱色（低→高，2–6 项非空颜色；缺省 bench #06 实测六色族）。 */
  bandColors?: string[]
}

/**
 * 能力基准 #04 收口（2026-10-31）：**数据图表**轨 —— 柱状图 / 柱状+折线双轴图。
 *
 * 纯 DOM/SVG 渲染（零依赖，bench 04-chart-map 同款视觉），数据由 manifest 内联
 * `labels` + `values` 声明（**不**自动取镜头时长等时间线真值 —— 数据来源由模型/工具
 * 显式给出，校验层只查数值合法性）。动画全部纯帧函数：柱子错峰生长 + 数值标签 +
 * 折线 clip 揭示（bench 实测参数）。
 */
export interface ChartTrack extends BaseTrack {
  type: 'chart'
  /**
   * 数据来源（A2，2026-10-31）：
   * - 缺省 = 内联 `labels` / `values`（必填，当前唯一老写法）；
   * - `'timeline'` = 从 manifest 的 video 轨真值推导（按 startFrame 排序，值 = ffprobe
   *   校正后的每镜时长秒数；`dual` 的折线 = 累计时长）。**数据来源必须唯一**：
   *   该模式下再内联 labels/values/lineValues 会被拒收。
   */
  source?: 'timeline'
  /**
   * B-4（CV-440，P-01/P-17）：数据出处 —— 数据集名 + 可复核入口（如
   * `'NASA GISTEMP v4（J-D 列），https://data.giss.nasa.gov/gistemp/'`）。
   * 内联数值时观察期 warning（缺失提示补）；`source:'timeline'`（片内真值派生）豁免。
   * 观察期（P5 拍板）暂不阻断渲染。
   */
  dataSource?: string
  /**
   * B-4（CV-440，P-01/P-17）：口径 / 基准说明（如 `'1951–1980 基线距平'`）。
   * 混基准序列 = RUN-2 事故的直接根因 —— 同一图表里的数值必须同口径，
   * 不同口径的序列必须让读者可辨。观察期 warning 同上。
   */
  baseline?: string
  /** 图表标题（1–40 字，D-06）；仅在场时启用绘图区上方标题带（老 manifest 几何不变）。 */
  title?: string
  /** x 轴标签抽稀步进（≥1 整数，优先于 maxLabels）；只抽标签不改数据点，首末点强制保留（D-09）。 */
  labelEvery?: number
  /** 标签数上限（≥1 整数；未给 labelEvery 时等距取；首末点强制保留 ⇒ 1 等价 2）。 */
  maxLabels?: number
  /**
   * **柱顶数值标签**数上限（≥1 整数；缺省 = 全画，老 manifest 几何不变）。
   *
   * 只有柱子会受影响（类目标签走 `maxLabels`）。20 根柱一根一个数值时，槽宽
   * （真机 1920 画布、box 84% ≈ 67px）小于标签宽度（`42055人` ≈ 82px），
   * 相邻数字直接互相压住 —— 这是真机事故点。给了上限就按等距抽取，
   * 首末柱强制保留（首尾是两个最该被读到的数）。
   */
  maxValueLabels?: number
  /**
   * 图表形态（P2' 扩型，2026-11-03；4.1 扩型 2026-11-04）：`bars` = 柱状图；
   * `dual` = 柱状 + 折线双轴（`lineValues` 必填）；`line` = 独立折线图（主序列
   * `values` 直接画折线，左轴，折线色用 `color`，30%→55% 从左往右揭示；不画柱子）；
   * `pie` = 饼图 / `donut` = 环形图（份额 = v/sum，逐片错峰浮现，右侧图例）；
   * `gauge` = 进度环（`values` 恰 1 项 = 进度值，分母 `gaugeMax` 缺省 100，
   * 中心百分比数位滚动）。
   */
  variant: 'bars' | 'dual' | 'line' | 'pie' | 'donut' | 'gauge'
  /** 类目标签（与 `values` 一一对应；上限 32 项）。 */
  labels: string[]
  /** 主序列（柱，左轴；非负、有限，至少一个 > 0）。 */
  values: number[]
  /** `variant:'dual'` 专用：副序列（折线，右轴），长度必须与 `labels` 一致。 */
  lineValues?: number[]
  /** 折线图例文案（`dual` 时显示在右轴旁）。 */
  lineLabel?: string
  /** 主序列单位后缀（轴标签与数值标签用，如 `s` / `%`；缺省无）。 */
  unit?: string
  /** 副序列单位后缀（缺省无）。 */
  lineUnit?: string
  /** 柱色（缺省主题蓝 #4f9cf9）。 */
  color?: string
  /** 折线色（缺省琥珀 #ffb454）。 */
  lineColor?: string
  /** `variant:'gauge'` 专用：进度分母（缺省 100；`values[0]` 不得大于它）。 */
  gaugeMax?: number
  /** 扇形配色（pie / donut 逐片取用，超出长度循环；缺省内置 8 色板）。 */
  palette?: string[]
}

/**
 * 能力基准 #05 收口（2026-10-31）：**词级字幕（karaoke）**轨 —— 单句一条轨。
 *
 * `src` 为该句 TTS mp3（本轨自播），`text` 为同步文本。词级时间戳：`words` 显式声明
 * （帧，外部对齐数据的即插即用口）或缺省走能量谷推导（`word-timing.ts`，±1–3 帧）。
 * 与 `textCard` 的句级字幕**并存不替代**：句级硬切走 textCard，逐字卡拉OK走本轨。
 */
export interface CaptionTrack extends BaseTrack {
  type: 'caption'
  /**
   * 该句旁白音频 URL（本轨自播；同源约束同 `tracks[].src`）。
   * S6（2026-11-28）：`srcMode:'displayOnly'` 时**可省**——纯显示轨不挂音频；
   * selfPlay（缺省）必填。
   */
  src?: string
  /**
   * S6（2026-11-28 超级月亮会话）：字幕轨的播放语义。
   * - `selfPlay`（缺省，向后兼容）：本轨自播 `src` —— 单句一条 mp3 的卡拉OK用法；
   * - `displayOnly`：**纯显示、不挂音频** —— 多句旁白 + 逐句字幕的正解：
   *   字幕 displayOnly + 音频走 `audio.voiceOver` 连续段，**不要切音频**
   *   （mp3 帧边界量化每屏累积 260–290ms，会话实测；也不要把整段 mp3 复制给每句 src
   *   ——那是「旁白播 N 遍」事故的根源，caption-audio-audit 会在校验期点名）。
   */
  srcMode?: CaptionSrcMode
  /** 同步文本（单句；标点不参与切分，骑在前后字间隙上）。 */
  text: string
  /**
   * 显式词级时间戳（帧，**可选**）—— 与文本的口播字符（非标点）按顺序一一对应；
   * 不写 = 能量谷推导。后端将来提供词级时间戳时直接填这里。
   */
  words?: { text: string; from: number; to: number }[]
  /** 字号（px，缺省 = 画布高 × 0.11，bench 实测 120px@1080）。 */
  fontSize?: number
  /** 折行最大宽度（占画布宽百分比，缺省 66 —— bench 的 1280px@1920）。 */
  widthPercent?: number
  /** 已读字颜色（缺省白）。 */
  color?: string
  /** 当前字颜色（缺省青 #5ad2ff + 辉光）。 */
  activeColor?: string
  /** 未读字颜色（缺省 28% 白）。 */
  dimColor?: string
  /** 音频实际时长（帧，tts 真值）：词级等分基数（D-03），高亮随语音收束；缺省退回 durationInFrames。 */
  audioFrames?: number
}

/**
 * P3（2026-11-03）：**分区揭示**配置（`BaseTrack.reveal`，卡片级）。
 *
 * 长期缺口：TransitionShell 已有 clipPath/maskImage 原语（转场专用），但「一张卡
 * 自己的擦除显现 / 聚光强调」没有入口，模型只能拿 shape 轨手拼遮罩。所有内容轨
 * 通用；`transition` 轨自身不可见，给了只告警。
 */
export interface TrackReveal {
  /** 揭示形态：`wipe` 帘式擦除 / `spotlight` 聚光圆从中心扩出。 */
  kind: 'wipe' | 'spotlight'
  /** wipe 揭示行进方向（缺省 `right` = 从左往右揭开）。 */
  direction?: 'left' | 'right' | 'up' | 'down'
  /** 揭示动画时长（帧，轨内相对；缺省 18）。 */
  durationInFrames?: number
  /** 揭示起点（轨内相对帧，缺省 0 = 轨道一出现就开始揭示）。 */
  startFrame?: number
  /** spotlight 圆心（画布百分比，缺省 50/50）。 */
  center?: { x?: number; y?: number }
  /** 退场擦除（2026-11-04）：内容朝某侧擦出去。缺省 = 无退场擦除（轨尾硬切）。 */
  out?: TrackRevealOut
}

/**
 * P2（2026-11-04）：**退场擦除**配置（`BaseTrack.reveal.out`，卡片级）。
 *
 * 长期缺口：`reveal.direction` 只描述**进场**揭示方向，而 `exit` 只支持
 * opacity/scale/rotation/x/y —— **不支持 clip 退场** ⇒「朝某侧擦出去」没有表达手段。
 * 科普 0.1 验收 A5 实测：右面板要"右 wipe 出"，实现里只能写 `direction:"right"`，
 * 而那是**进场**方向 ⇒ 视觉正好相反（面板自左向右展开，而不是向右退去）。
 *
 * ⚠️ **方向语义与 `direction` 相反口径，勿混用**：
 * - `direction`（进场）= 可见区**展开**的行进方向，隐藏侧 = 该方向；
 * - `out.direction`（退场）= 内容**退去**的方向，隐藏侧 = 该方向的对侧。
 *
 * 区间锚定与 `exit` 同口径：`[轨长 - gapFrames - durationInFrames, 轨长 - gapFrames)`。
 */
export interface TrackRevealOut {
  /** 退场擦除方向：内容朝该侧退去（缺省 `right`）。 */
  direction: 'left' | 'right' | 'up' | 'down'
  /** 退场擦除时长（帧，轨内相对；缺省 18）。 */
  durationInFrames?: number
  /** 距轨道末尾的提前量（帧，缺省 0 = 贴着轨道末尾擦出去）。 */
  gapFrames?: number
}

/**
 * P3（2026-11-03）：**callout 引线标注**轨 —— 「指着一个东西讲」的原语。
 *
 * 长期缺口（shot-cards 缺口清单）：锚点标注此前只能拿 shape 轨手拼坐标（线/点/
 * 文字三轨对齐，锚点一改全盘手算）。一条轨收齐「锚点 + 引线 + 标签」；标签盒复用
 * BaseTrack 的 `box`（画布百分比中心语义，**callout 必填**）；引线自动从标签盒
 * 朝锚点一侧的边缘中点出线。动画纯帧函数：引线描边生长 → 锚点圆点弹出 → 标签
 * 淡入落位（Callout.tsx）。
 */
export interface CalloutTrack extends BaseTrack {
  type: 'callout'
  /** 锚点（画布百分比 0–100）：引线指着的那个点。 */
  anchor: { x: number; y: number }
  /** 标签文案（单行，非空；上限 80 字符，建议 ≤24 字）。 */
  text: string
  /** 引线形态：`elbow` 肘线（先直后折，缺省）/ `straight` 直线。 */
  line?: 'elbow' | 'straight'
  /** 线与标签文字颜色（缺省琥珀 #ffb454，与 chart 折线同族）。 */
  color?: string
  /** 标签底色（缺省 rgba(10,16,28,0.78) 深色玻璃）。 */
  labelBackground?: string
}

/**
 * ≥95% 对齐 S1-B（2026-11-11）：`group` 轨 —— **3D 容器**（`type:'group'`）。
 *
 * 与编译期 `groups.ts` 的「组内坐标糖」（顶层 `groups` + 轨上的 `group: id` 字段，
 * 宿主展开 box）**不是一回事**：本类型是运行时渲染的轨道 —— 子轨包进同一个 div，
 * 容器统一做 `perspective() rotateY()`，62 张卡只占 **1 个** WebGL 预合成层
 * （#14 实测 82ms/帧；扁平 62 层是 146ms/帧且没有统一灭点）。
 *
 * v1 边界（校验都在 `manifest-track-validate.ts` 的 `validateGroupTrack`）：
 * - 子轨时间**相对组起点**（child.startFrame: 0 = 与组同时出现）；
 * - 子轨坐标是**画布绝对百分比**（与顶层轨同口径，不引入第二套坐标系）；
 * - 容器 `rotateX` / `rotateY` **|角度| ≤ 30°**（#14 D 格：≈−38° 配 perspective(1200px)
 *   整块静默消失 —— 不报错不留痕，必须在契约层拦住）；
 * - 子轨禁止声明 3D 维度（preserve-3d 不被 web-renderer 支持，#12 B/C 实证）；
 * - 子轨类型白名单：video / image / textCard / shape / chart / callout（transition /
 *   caption / audioViz / 嵌套 group 不收）。
 */
export interface GroupTrack extends BaseTrack {
  type: 'group'
  /** 容器内的子轨（≥1 条；id 全 manifest 唯一，含与顶层轨互查）。 */
  children: CompositionTrack[]
}

/**
 * O-10：**单条旁白**（多句旁白各占一段时间轴）。
 *
 * 真机症状：三句旁白要落在 2.60 / 7.07 / 11.90 秒，而 `voiceOverUrl` 只收一个文件 ——
 * agent 只能自己用 ffmpeg 拼一条 `voiceover-timeline-v4.mp3`。**终端用户跑不了 ffmpeg**，
 * 于是「多句旁白」这条路对用户是断的。
 */
export interface ManifestVoiceOver {
  /** 旁白资产 URL（`tts_voiceover` 产物，同源约束同 `tracks[].src`）。 */
  src: string
  /** 该句在成片里的起始帧（缺省 0）。 */
  startFrame?: number
  /** 单句人声音量（0–2，>1 为增益补偿过轻的 TTS）；缺省走 `mix.voiceVolume`（再缺省 1）。 */
  volume?: number
}

/**
 * sfx 的锚定定位：跟随某条轨的起点/终点。模板必用 —— 换例子、卡片位移时音效跟着走。
 *
 * ⚠️ 目标轨若用 `startAfter`（顺序衔接），原始输入里可能还没有 `startFrame`。
 * 所以**校验阶段只查 trackId 存在性**，帧号解析留给渲染阶段（那时已
 * `normalizeManifestTiming`）。`resolveSfxStartFrame` 拿到没有 `startFrame` 的轨会返回 null。
 */
export interface ManifestSfxAnchor {
  /** 被锚定的轨 id。必须在 tracks[] 中存在，否则 error。 */
  trackId: string
  /** 锚到该轨的起点还是终点（end = startFrame + durationInFrames）。 */
  at: 'start' | 'end'
  /** 相对锚点的偏移（秒，可负）。缺省 0。 */
  offsetSec?: number
}

/** `KNOWN_SFX_KEYS` / 校验规则见 `validateSfxList`。 */
export interface ManifestSfx {
  /** 音效素材 URL。与 tracks[].src 同一套同源约束（`validateAssetRefField`）。 */
  src: string
  /** 三定位之一（三者必须**恰好给一个**）。模板写法：跟随轨道。 */
  anchor?: ManifestSfxAnchor
  /** 三定位之二：成片绝对帧。GT 复刻验收用它（绕开秒→帧舍入）。 */
  startFrame?: number
  /** 三定位之三：成片绝对秒，渲染时 `Math.round(startSec * fps)`。跨 fps 复用靠它。 */
  startSec?: number
  /**
   * RQ-08（REQ-038）：**源内**起始帧 —— 音效不从素材开头播，而从素材第 N 帧起播
   *（如长 impact 从第 55 帧起取尾段）。落 Remotion `<Audio trimBefore>`（帧口径，
   * 与 `VideoClipTrack.trimBeforeFrames` 同源换算）。缺省不写 = 从头播（老 manifest
   * 逐样本不变）。与成片定位（`anchor` / `startFrame` / `startSec`）正交：定位管
   * 「什么时候响」，`startFrom` 管「从素材哪一帧开始响」。
   */
  startFrom?: number
  /** 线性增益 0–2（缺省 1）。1 = 原音量。 */
  gain?: number
  /**
   * 声明用声像 −1..1（0 = 居中）。**仅在素材由本仓合成库产出时生效**（pan 在合成期
   * 烘入文件）；指向外部素材时发 warning（pan 被忽略）。MVP 不复刻 GT 声像。
   */
  pan?: number
  /** 淡入（秒，缺省 0）。 */
  fadeInSec?: number
  /**
   * 淡出（秒，缺省 0）。⚠️ 渲染器 MVP 只接**淡入**（`sfxVolumeAt`，startFrame 相对、
   * 不需要时长）；淡出区间锚在素材结尾，而素材时长渲染器不可知（只在
   * `assets/sfx/manifest.json`），所以淡出要由显式给了 `durationInFrames` 的调用方启用。
   */
  fadeOutSec?: number
  /** 可选溯源元数据：这份素材由哪个合成配方产出（渲染器不解释）。 */
  type?: string
}

export interface ManifestAudio {
  /** BGM 资产 URL（复用 `compose_video` 的 `bgmNodeId` 语义）。 */
  bgmUrl?: string
  /**
   * 旁白资产 URL（`tts_voiceover` 产物）。**单轨兼容入口** —— 只有一句旁白时用这个；
   * 多句请用 `voiceOver` 数组（两者**互斥**，同时给会拒收）。
   */
  voiceOverUrl?: string
  /**
   * O-10：**多轨旁白**。`[{src, startFrame?, volume?}]`，宿主/渲染器按 `startFrame` 排到
   * 时间轴，不需要 agent 自己用 ffmpeg 拼一条长音轨。
   */
  voiceOver?: ManifestVoiceOver[]
  /** 混音音量：`bgmVolume` 0–1；`voiceVolume` 0–2（>1 为增益），缺省走 `BGM_MIX_VOLUME` / 1.0。 */
  mix?: { bgmVolume?: number; voiceVolume?: number }
  /** 三期 W3-2：BGM 淡入（秒，缺省 0）。 */
  fadeInSeconds?: number
  /** 三期 W3-2：BGM 淡出（秒，缺省 0）。 */
  fadeOutSeconds?: number
  /**
   * 三期 W3-2：BGM 自动闪避（D-09 选 A：以字幕窗口为依据，零音频分析）。
   *
   * 近似说明：旁白间隙不恢复 —— 字幕连续时 BGM 全程压低。
   */
  duck?: { amount?: number }
  /**
   * 音效事件轨。定位三选一（`anchor` / `startFrame` / `startSec`，互斥）。
   * 素材由程序化合成库离线产出（零授权）；**运行时只引用文件，不做实时合成**
   * —— 浏览器里跑不了我们的 DSP，且合成必须确定性。
   */
  sfx?: ManifestSfx[]
}

export interface ManifestGlobal {
  /** 缺省字体族名；未随包且未缓存时走 §8 解析/下载链。 */
  fontFamily?: string
  /** 可选：动态字体描述（多语言扩展；随包子集未命中时按需下载并缓存）。 */
  fonts?: ManifestFont[]
  theme?: 'light' | 'dark'
  brandColor?: string
  /** 品牌 logo 图同源 URL（同 `tracks[].src` 约束；品牌宣传 / 产品讲解体裁的固定 logo 位，六大体裁路线阶段 1.1）。 */
  logo?: string
}

export interface ManifestFont {
  /** 字体族名（与 CSS `font-family` / `global.fontFamily` 对应）。 */
  family: string
  /** 字重，默认 400。 */
  weight?: number
  /** 字体文件同源 URL（同 `tracks[].src` 约束）；缺省由宿主字体解析表解析。 */
  src?: string
}

/** 校验结论：`ok=false` 时 `errors` 非空（拒绝渲染）；`warnings` 一律随渲染结果回传。 */
export interface ManifestValidation {
  ok: boolean
  errors: string[]
  warnings: string[]
}

// RQ-22（REQ-038）：聚合型原语 5 种（TRACK_TYPES 与 union 同步扩容）。
const TRACK_TYPES = new Set(['video', 'image', 'textCard', 'shape', 'transition', 'audioViz', 'chart', 'caption', 'callout', 'group',
  'logoWall', 'assetGrid', 'chipRow', 'codePanel', 'ticker', 'dotWave', 'particleField', 'figure'])
export const TEXT_VARIANTS = new Set(['subtitle', 'dataCard', 'title', 'bullets', 'timecode'])
const SHAPES = new Set([
  'rect', 'circle', 'line', 'gradient',
  // 二期 A1 / A3
  'path', 'arrow', 'triangle', 'star', 'polygon',
  // ≥95% 对齐 S1-B：SVG pattern 点阵（CSS radial-gradient 平铺被 web-renderer 忽略）
  'dotGrid',
  // RQ-09（REQ-038）：轨级暗角（逐镜头强度；源工程 11 场景全挂 0.45–0.7）
  'vignette',
])
const EFFECTS = new Set([
  'fade', 'slide', 'zoom', 'dissolve',
  // 二期 A4
  'wipeLeft', 'wipeRight', 'clock', 'flipX',
  // 能力基准 #09 收口（2026-10-31）：无 WebGL 近似转场
  'zoomBlur', 'linearBlur', 'crossWarp',
])
const IMAGE_FITS = new Set(['cover', 'contain', 'kenburns'])
/** 二期 A2：视觉效果白名单（与 `TrackFx` 同域）。RQ-05（REQ-038）增 `grayscale`。 */
const TRACK_FX = new Set(['glow', 'stroke', 'shadow', 'blur', 'maskFade', 'outline', 'metal', 'grayscale'])
/** 二期 A1：公转方向白名单。 */
const ORBIT_DIRECTIONS = new Set(['cw', 'ccw'])
/** 二期 B1：音频可视化形态白名单。 */
const AUDIO_VIZ_MODES = new Set(['bars', 'mirror', 'line'])
/** 三期 W2-5：混合模式白名单。 */
const TRACK_BLENDS = new Set(['normal', 'screen', 'multiply', 'overlay', 'soft-light'])
/** 三期 W2-6：转场方向白名单。 */
const TRANSITION_DIRECTIONS = new Set(['left', 'right', 'up', 'down'])
/** 三期 W4-2：文本动效预设白名单。 */
const TEXT_ANIM_PRESETS = new Set(['fadeUp', 'maskReveal', 'typewriter', 'wordStagger'])
/** RQ-07（REQ-038）：`title` 底板白名单（缺省 auto = 旧硬编码暗底）。 */
const TEXT_CARD_PLATES = new Set(['auto', 'none'])
/** RQ-06（REQ-038）：`shape:'gradient'` 渐变类型白名单（缺省 linear = 老 div 实现）。 */
const GRADIENT_TYPES = new Set(['linear', 'radial'])
/** 三期 W5-3：质量档白名单。 */
const RENDER_QUALITIES = new Set(['draft', 'standard', 'high'])

/**
 * 同源资产 URL 前缀（`urlToAssetPath` 反查的锚点；`materialize.ts` 物化后的落点）。
 *
 * 导出供 `asset-check.ts` / `materialize.ts` 复用 —— 此前两处各自硬编码过一份，
 * 前缀一旦改动会静默错配。
 */
export const ASSET_URL_PREFIX = '/canvas-studio/assets/'

/**
 * 是否为本仓允许的素材引用（防外链泄露，devdoc §4.3 规则 7）：
 * - 同源资产 URL：以 `/canvas-studio/assets/` 开头；
 * - 本地绝对路径：以 `/` 开头（但不能是 `//host` 协议相对 URL）；
 * - 其余（含任何 `scheme://`、协议相对 `//`）一律拒绝。
 *
 * ⚠️ 本函数**只看形状、不看落点** —— 绝对路径是否真的可用由 `materialize.ts` 判定：
 * route B（CSR）渲染在浏览器环境，只有**本项目资产目录内**的绝对路径能被物化成同源
 * URL；域外路径会被显式拒收（不放行到渲染，避免静默 404）。
 */
export function isAllowedManifestAssetRef(ref: string): boolean {
  if (ref.startsWith(ASSET_URL_PREFIX)) return true
  if (!ref.startsWith('/')) return false
  return !ref.startsWith('//')
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

// ─────────────────────── CV-334 · 契约外字段告警（不阻断） ───────────────────────
//
// 背景：工具入参是 `manifest: string`，JSON Schema 管不进字符串内部；`validateManifest`
// 此前只查"已知字段是否合法"，**从不看未知键** ⇒ 模型写 `animation`（少个 e）、
// `enterAnimation`、`motion` 都得到 `ok=true` / `warnings=[]`，模型以为做了动画、
// 成片里没有、没有任何一方告诉它。
//
// 处置：跑完既有校验后追加一趟"契约外字段"扫描，命中即 push 一条 warning。
// **只告警、绝不阻断** —— 老输入里可能带着无伤大雅的额外键，拒收会造出假缺陷。

/** 顶层 / 各层已知键表（用于"契约外字段"告警的唯一事实源）。 */
const KNOWN_MANIFEST_KEYS = new Set(['id', 'meta', 'tracks', 'audio', 'global'])
const KNOWN_META_KEYS = new Set(['title', 'width', 'height', 'fps', 'durationInFrames', 'backgroundColor', 'look', 'quality', 'lint', 'generatedBy', 'templateId', 'family', 'segments'])
/** P-02 漂移检查数据面（见 KNOWN_TRACK_KEYS 注释）。 */
export const KNOWN_BASE_TRACK_KEYS = new Set([
  'id', 'type', 'startFrame', 'durationInFrames', 'transform', 'animate', 'fadeFrames',
  // 会话效率优化 2026-10-26：区域声明 box（自 ShapeTrack 上提，video/image/textCard/shape 生效）
  'box',
  // 二期 A1 / A2
  'orbit', 'fx',
  // 三期 W1-1 / W1-2 / W2-3 / W2-5 / P3 揭示
  'exit', 'startAfter', 'colorShift', 'blend', 'reveal',
  // CV-497（P1）：周期重放 —— 轨内 animate 段序列为周期模板，本地帧取模（校验铺满）
  'cycle',
])
/**
 * P-02 漂移检查的数据面：实现里真实读取的 `track.X` 必须能在
 * `KNOWN_BASE_TRACK_KEYS ∪ KNOWN_TRACK_KEYS[轨型]` 里找到登记，漏登记即
 * `tests/manifest-fields-drift.test.mjs` 红（「加字段漏登记」从机制上不可能再悄悄发生）。
 */
export const KNOWN_TRACK_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  video: new Set(['src', 'kenBurns', 'trimBeforeFrames', 'playbackRate', 'muted', 'volume', 'loop', 'clip']),
  // P-02：sourceRect（CV-392 精灵图子区域裁切）/ hasAlpha（复刻批）实现真实读取
  // （sprite.ts / ImageClip.tsx），此前漏登记 ⇒ 每次使用都被告警「不会生效」。
  // REQ-038 批 6：camera（RQ-23 多关键帧相机）实现真实读取（camera-motion.ts / ImageClip.tsx）。
  image: new Set(['src', 'fit', 'caption', 'sourceRect', 'hasAlpha', 'clip', 'camera']),
  // RQ-03/RQ-07（REQ-038）：color / plate 实现真实读取（TextCard.tsx）。
  // RQ-02（REQ-038 批 3）：letterSpacing / letterSpacingEm —— 度量与渲染同源。
  textCard: new Set(['variant', 'text', 'data', 'accentColor', 'color', 'plate', 'background', 'letterSpacing', 'letterSpacingEm', 'anim', 'animOptions', 'countUp', 'dataSource', 'highlights']),
  // REQ-038 批 2：radius/stroke/strokeWidthPx/dash（RQ-04）与 gradientType/gradientCenter/
  // gradientRadius/gradientTo（RQ-06）实现真实读取（Shape.tsx SVG 新路径）。
  // REQ-038 批 3：strength（RQ-09 轨级暗角）。
  shape: new Set(['shape', 'color', 'd', 'strokeWidth', 'draw', 'pivot', 'dotRadius', 'dotSpacing',
    'radius', 'stroke', 'strokeWidthPx', 'dash', 'dashFlow', 'gradientType', 'gradientCenter', 'gradientRadius', 'gradientTo',
    'strength']),
  transition: new Set(['effect', 'fromTrackId', 'toTrackId', 'easing', 'softness', 'direction']),
  audioViz: new Set(['src', 'bars', 'color', 'mode', 'gain', 'heightPercent', 'position', 'smoothing', 'gradient', 'bandSplit', 'bandColors']),
  // P-02：gaugeMax / palette（4.1 扩型）实现真实读取（chart-pie.ts），此前漏登记同病。
  chart: new Set(['source', 'variant', 'labels', 'values', 'lineValues', 'lineLabel', 'unit', 'lineUnit', 'color', 'lineColor', 'dataSource', 'baseline', 'title', 'labelEvery', 'maxLabels', 'maxValueLabels', 'gaugeMax', 'palette']),
  caption: new Set(['src', 'srcMode', 'text', 'words', 'fontSize', 'widthPercent', 'color', 'activeColor', 'dimColor', 'audioFrames']),
  callout: new Set(['anchor', 'text', 'line', 'color', 'labelBackground']),
  // ≥95% 对齐 S1-B：group 3D 容器（children 白名单 / 角度 / id 唯一性校验在 validateGroupTrack）。
  group: new Set(['children']),
  // RQ-22（REQ-038）：聚合型原语 —— 键集在 manifest-aggregates.ts（实现真实读取）。
  ...AGGREGATE_KNOWN_KEYS,
}
// CV-497（K2）：opacity 进 Transform 合法键集 —— 校验（0–1）在 manifest-track-validate
// 的既有 opacity 分支；生效链路 animateStateAt 的 base = { ...transform } 天然合并。
const KNOWN_TRANSFORM_KEYS = new Set(['x', 'y', 'scale', 'rotation', 'rotateX', 'rotateY', 'z', 'perspective', 'opacity'])
const KNOWN_VISUAL_STATE_KEYS = new Set(['x', 'y', 'scale', 'rotation', 'rotateX', 'rotateY', 'z', 'opacity'])
// REQ-036 C4（CV-400）：相对锚定 —— animate / draw / colorShift 的 startFrame 可改用
// anchor（锚 caption 轨句/词窗口），二者互斥（校验在 collectAnchorIssues，单一实现）。
const KNOWN_ANIMATE_KEYS = new Set(['from', 'to', 'startFrame', 'durationInFrames', 'easing', 'spring', 'anchor'])
const KNOWN_ORBIT_KEYS = new Set(['center', 'radius', 'startAngle', 'periodInFrames', 'direction'])
const KNOWN_ORBIT_CENTER_KEYS = new Set(['x', 'y'])
const KNOWN_DRAW_KEYS = new Set(['to', 'startFrame', 'durationInFrames', 'easing', 'anchor'])
const KNOWN_EXIT_KEYS = new Set(['to', 'durationInFrames', 'easing', 'gapFrames'])
const KNOWN_START_AFTER_KEYS = new Set(['trackId', 'gapFrames'])
const KNOWN_COLOR_SHIFT_KEYS = new Set(['from', 'to', 'startFrame', 'durationInFrames', 'easing', 'anchor'])
const KNOWN_LOOK_KEYS = new Set(['contrast', 'saturation', 'brightness', 'temperature', 'vignette', 'grain'])
const KNOWN_TEXT_ANIM_OPTIONS_KEYS = new Set(['wordDelayFrames', 'offsetY', 'blur'])
const KNOWN_SPRING_KEYS = new Set(['stiffness', 'damping', 'mass'])
/** P3：reveal 子键 / callout 锚点子键（unknown-fields 扫描用；两处都是 {x,y} 百分比点）。 */
const KNOWN_REVEAL_KEYS = new Set(['kind', 'direction', 'durationInFrames', 'startFrame', 'center', 'out'])
const KNOWN_REVEAL_OUT_KEYS = new Set(['direction', 'durationInFrames', 'gapFrames'])
const KNOWN_PERCENT_POINT_KEYS = new Set(['x', 'y'])
/** O-10：多轨旁白的条数上限（防一份 manifest 塞进上百条把渲染器音频层压垮）。 */
const MAX_VOICE_OVER_CLIPS = 64

const KNOWN_AUDIO_KEYS = new Set(['bgmUrl', 'voiceOverUrl', 'voiceOver', 'mix', 'fadeInSeconds', 'fadeOutSeconds', 'duck', 'sfx'])
/** sfx 单条的已知键（契约外字段只告警不阻断，与 KNOWN_* 同策略）。RQ-08 增 startFrom。 */
const KNOWN_SFX_KEYS = new Set(['src', 'anchor', 'startFrame', 'startSec', 'startFrom', 'gain', 'pan', 'fadeInSec', 'fadeOutSec', 'type'])
/** sfx 条数上限（对齐 MAX_VOICE_OVER_CLIPS 的量级）。 */
const MAX_SFX_EVENTS = 64
const KNOWN_MIX_KEYS = new Set(['bgmVolume', 'voiceVolume'])
const KNOWN_DUCK_KEYS = new Set(['amount'])
const KNOWN_GLOBAL_KEYS = new Set(['fontFamily', 'fonts', 'theme', 'brandColor', 'logo'])
const KNOWN_FONT_KEYS = new Set(['family', 'weight', 'src'])

/**
 * 契约外字段告警条数上限：整段写错字段名时（模型偶尔会自造一套命名）不刷屏。
 * 超出部分折成一条汇总，仍然让模型知道"还有 n 处"。
 */
const MAX_UNKNOWN_FIELD_WARNINGS = 12

/** P-03：受限编辑距离（只用于 ≤2 的近似判定，短串双行 DP，超 cap 剪枝）。 */
function levenshteinWithin(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i += 1) {
    const cur: number[] = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      const up = prev[j] ?? cap + 1
      const left = cur[j - 1] ?? cap + 1
      const diag = prev[j - 1] ?? cap + 1
      const d = Math.min(up + 1, left + 1, diag + cost)
      cur.push(d)
      if (d < rowMin) rowMin = d
    }
    if (rowMin > cap) return cap + 1
    prev = cur
  }
  return prev[b.length] ?? cap + 1
}

/**
 * P-03：在已知键里找编辑距离 ≤2 的近似键（「你是不是想写 X」定向提示）。
 * 没有近亲返回 null —— 对自造词不猜，避免误导。
 */
function nearestKnownKey(key: string, known: ReadonlySet<string>): string | null {
  let best: string | null = null
  let bestDist = 3
  for (const candidate of known) {
    const dist = levenshteinWithin(key.toLowerCase(), candidate.toLowerCase(), 2)
    if (dist < bestDist) {
      bestDist = dist
      best = candidate
    }
  }
  return best
}

function warnUnknownKeys(
  value: unknown,
  known: ReadonlySet<string>,
  at: string,
  sink: string[],
): void {
  if (!isRecord(value)) return
  for (const key of Object.keys(value)) {
    if (known.has(key)) continue
    // P-03（P-03 复核）：旧文案断言「已忽略 + 它不会生效」对所有未知字段一刀切，
    // 但「契约外」只说明**本版本没登记**，对拼写近亲说「不会生效」是在替引擎撒谎
    //（可能存在同名能力换了归属）。改为不越界表述 + 编辑距离 ≤2 的定向提示。
    const near = nearestKnownKey(key, known)
    sink.push(
      `${at} 含契约外字段 "${key}"（本版本不保证生效；字段全表见 manifest-fields.generated.md）`
      + (near !== null ? `——你是不是想写 "${near}"？` : ''),
    )
  }
}

/** 扫描全份 manifest 的契约外字段，产出告警（纯函数，不阻断）。 */
export function collectUnknownFieldWarnings(input: unknown): string[] {
  const found: string[] = []
  if (!isRecord(input)) return found

  warnUnknownKeys(input, KNOWN_MANIFEST_KEYS, 'manifest', found)
  warnUnknownKeys(input.meta, KNOWN_META_KEYS, 'meta', found)
  if (isRecord(input.meta) && isRecord(input.meta.look)) {
    warnUnknownKeys(input.meta.look, KNOWN_LOOK_KEYS, 'meta.look', found)
  }

  if (Array.isArray(input.tracks)) {
    for (let i = 0; i < input.tracks.length; i += 1) {
      const track = input.tracks[i]
      const at = `tracks[${i}]`
      if (!isRecord(track)) continue
      // ⚠️ 公共字段与该 kind 专有字段**必须合并成一趟扫描**。分两趟各扫一遍同一个
      // track 对象时，每趟都会把「对方集合里有、自己集合里没有」的字段报成契约外
      // ——合法 manifest 会被报出 18 条假告警（base 趟报 src/fit，extra 趟报
      // id/type/startFrame/durationInFrames，两趟相加恰为全部字段数）。
      const extra = isNonEmptyString(track.type) ? KNOWN_TRACK_KEYS[track.type] : undefined
      const knownTrackKeys =
        extra === undefined ? KNOWN_BASE_TRACK_KEYS : new Set([...KNOWN_BASE_TRACK_KEYS, ...extra])
      warnUnknownKeys(track, knownTrackKeys, at, found)
      warnUnknownKeys(track.transform, KNOWN_TRANSFORM_KEYS, `${at}.transform`, found)
      warnAnimateKeys(track.animate, at, found)
      // 二期 A1：`orbit` / `draw` 的子对象也要扫 —— 否则 `orbit:{centerX:…}` 这类
      // 少一层嵌套的写法会被静默忽略（正是本机制要消灭的那类"做不到还不知道"）。
      if (isRecord(track.orbit)) {
        warnUnknownKeys(track.orbit, KNOWN_ORBIT_KEYS, `${at}.orbit`, found)
        warnUnknownKeys(track.orbit.center, KNOWN_ORBIT_CENTER_KEYS, `${at}.orbit.center`, found)
      }
      if (isRecord(track.draw)) {
        warnUnknownKeys(track.draw, KNOWN_DRAW_KEYS, `${at}.draw`, found)
        if (isRecord(track.draw.anchor)) warnUnknownKeys(track.draw.anchor, KNOWN_ANCHOR_KEYS, `${at}.draw.anchor`, found)
      }
      // 三期：新增字段的子对象同扫（否则 `exit:{target:{…}}` 会被静默忽略）。
      if (isRecord(track.exit)) warnUnknownKeys(track.exit, KNOWN_EXIT_KEYS, `${at}.exit`, found)
      if (isRecord(track.exit) && isRecord(track.exit.to)) {
        warnUnknownKeys(track.exit.to, KNOWN_VISUAL_STATE_KEYS, `${at}.exit.to`, found)
      }
      if (isRecord(track.startAfter)) {
        warnUnknownKeys(track.startAfter, KNOWN_START_AFTER_KEYS, `${at}.startAfter`, found)
      }
      if (isRecord(track.colorShift)) {
        warnUnknownKeys(track.colorShift, KNOWN_COLOR_SHIFT_KEYS, `${at}.colorShift`, found)
        if (isRecord(track.colorShift.anchor)) warnUnknownKeys(track.colorShift.anchor, KNOWN_ANCHOR_KEYS, `${at}.colorShift.anchor`, found)
      }
      if (isRecord(track.animOptions)) {
        warnUnknownKeys(track.animOptions, KNOWN_TEXT_ANIM_OPTIONS_KEYS, `${at}.animOptions`, found)
      }
      // P3：reveal / callout.anchor 子对象同扫（口径同 orbit.center）。
      if (isRecord(track.reveal)) {
        warnUnknownKeys(track.reveal, KNOWN_REVEAL_KEYS, `${at}.reveal`, found)
        warnUnknownKeys(track.reveal.center, KNOWN_PERCENT_POINT_KEYS, `${at}.reveal.center`, found)
        warnUnknownKeys(track.reveal.out, KNOWN_REVEAL_OUT_KEYS, `${at}.reveal.out`, found)
      }
      if (isRecord(track.anchor)) {
        warnUnknownKeys(track.anchor, KNOWN_PERCENT_POINT_KEYS, `${at}.anchor`, found)
      }
      if (isRecord(track.gradient)) {
        // 渐变只有两个键，单独扫一遍即可（避免把它当成契约外字段整条报掉）。
        for (const key of Object.keys(track.gradient)) {
          if (key !== 'from' && key !== 'to') {
            found.push(`${at}.gradient 含契约外字段 "${key}"（已忽略）。`)
          }
        }
      }
    }
  }

  if (isRecord(input.audio)) {
    warnUnknownKeys(input.audio, KNOWN_AUDIO_KEYS, 'audio', found)
    warnUnknownKeys(input.audio.mix, KNOWN_MIX_KEYS, 'audio.mix', found)
    warnUnknownKeys(input.audio.duck, KNOWN_DUCK_KEYS, 'audio.duck', found)
  }

  if (isRecord(input.global)) {
    warnUnknownKeys(input.global, KNOWN_GLOBAL_KEYS, 'global', found)
    if (Array.isArray(input.global.fonts)) {
      for (let i = 0; i < input.global.fonts.length; i += 1) {
        warnUnknownKeys(input.global.fonts[i], KNOWN_FONT_KEYS, `global.fonts[${i}]`, found)
      }
    }
  }

  if (found.length <= MAX_UNKNOWN_FIELD_WARNINGS) return found
  const head = found.slice(0, MAX_UNKNOWN_FIELD_WARNINGS)
  head.push(`另有 ${found.length - MAX_UNKNOWN_FIELD_WARNINGS} 处契约外字段（已忽略）。`)
  return head
}

function warnAnimateKeys(value: unknown, at: string, sink: string[]): void {
  const list = Array.isArray(value) ? value : [value]
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    if (!isRecord(item)) continue
    const label = Array.isArray(value) ? `${at}.animate[${i}]` : `${at}.animate`
    warnUnknownKeys(item, KNOWN_ANIMATE_KEYS, label, sink)
    warnUnknownKeys(item.from, KNOWN_VISUAL_STATE_KEYS, `${label}.from`, sink)
    warnUnknownKeys(item.to, KNOWN_VISUAL_STATE_KEYS, `${label}.to`, sink)
    if (isRecord(item.spring)) warnUnknownKeys(item.spring, KNOWN_SPRING_KEYS, `${label}.spring`, sink)
    if (isRecord(item.anchor)) warnUnknownKeys(item.anchor, KNOWN_ANCHOR_KEYS, `${label}.anchor`, sink)
  }
}

// ───────────────────────────── CV-334 · animate 校验 ─────────────────────────────

function validateAnimateList(value: unknown, at: string, errors: string[]): void {
  if (value === undefined) return
  const list = Array.isArray(value) ? value : [value]
  if (list.length === 0) {
    errors.push(`${at}.animate 不能是空数组（不写即为静止）`)
    return
  }
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    const label = Array.isArray(value) ? `${at}.animate[${i}]` : `${at}.animate`
    if (!isRecord(item)) {
      errors.push(`${label} 必须是对象`)
      continue
    }
    if (item.from === undefined) errors.push(`${label}.from 缺失（动画起点必填，写 {} 表示"不覆盖"）`)
    else validateVisualStateFields(item.from, `${label}.from`, errors)
    if (item.to === undefined) errors.push(`${label}.to 缺失（动画终点必填）`)
    else validateVisualStateFields(item.to, `${label}.to`, errors)

    const start = item.startFrame
    if (start !== undefined && (typeof start !== 'number' || !Number.isFinite(start) || start < 0 || !Number.isInteger(start))) {
      errors.push(`${label}.startFrame 必须是 >= 0 的整数（轨内相对帧）`)
    }
    const duration = item.durationInFrames
    if (duration !== undefined && (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || !Number.isInteger(duration))) {
      errors.push(`${label}.durationInFrames 必须是正整数（帧）`)
    }
    const easing = item.easing
    if (easing !== undefined && (typeof easing !== 'string' || !ANIMATE_EASINGS.has(easing))) {
      errors.push(`${label}.easing 非法（${String(easing)}）—— 白名单：${[...ANIMATE_EASINGS].join(' / ')}`)
    }
    if (item.spring !== undefined) validateSpringConfig(item.spring, `${label}.spring`, errors)
  }
}

/**
 * 二期 A1：校验 `orbit`（公转）取值。
 *
 * 防的具体事故：
 * - `radius: 0` ⇒ 元素钉死在圆心（看起来"没动画"）；
 * - `periodInFrames` 缺省且轨道时长非法 ⇒ 除零 ⇒ `NaN` 坐标 ⇒ `translate(NaN%)` 整层消失
 *   （比报错更糟：画面全黑但没有错误信息）；
 * - `center` 越界 ⇒ 元素转到画外，人只会看到"东西不见了"。
 */
function validateOrbitMotion(value: unknown, at: string, trackDuration: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${at}.orbit 必须是对象（如 {"center":{"x":50,"y":50},"radius":22}）`)
    return
  }
  const center = value.center
  if (!isRecord(center)) {
    errors.push(`${at}.orbit.center 必须是对象（{"x":50,"y":50}）`)
  } else {
    for (const key of ['x', 'y'] as const) {
      const raw = center[key]
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 100) {
        errors.push(`${at}.orbit.center.${key} 必须是 0–100 的数值（画布百分比）`)
      }
    }
  }
  const radius = value.radius
  if (typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0 || radius > 100) {
    errors.push(`${at}.orbit.radius 必须是 (0, 100] 的数值（百分比单位），当前为 ${String(radius)}`)
  }
  const startAngle = value.startAngle
  if (startAngle !== undefined && (typeof startAngle !== 'number' || !Number.isFinite(startAngle))) {
    errors.push(`${at}.orbit.startAngle 必须是有限数（度；内部按 360 取模）`)
  }
  const period = value.periodInFrames
  if (period === undefined) {
    const usable = typeof trackDuration === 'number' && Number.isFinite(trackDuration) && trackDuration > 0
    if (!usable) {
      errors.push(`${at}.orbit 未给 periodInFrames，而本轨 durationInFrames 非法（${String(trackDuration)}）—— 请显式给 periodInFrames（正整数帧）`)
    }
  } else if (typeof period !== 'number' || !Number.isFinite(period) || period <= 0) {
    errors.push(`${at}.orbit.periodInFrames 必须是 > 0 的数值（帧）`)
  }
  const direction = value.direction
  if (direction !== undefined && (typeof direction !== 'string' || !ORBIT_DIRECTIONS.has(direction))) {
    errors.push(`${at}.orbit.direction 非法（${String(direction)}）—— 只允许 cw / ccw`)
  }
}

/** 二期 A1：校验 `draw`（路径生长）取值。 */
function validateDrawMotion(value: unknown, at: string, trackDuration: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${at}.draw 必须是对象（如 {"to":1,"easing":"easeInOut"}）`)
    return
  }
  const to = value.to
  if (to !== undefined && (typeof to !== 'number' || !Number.isFinite(to) || to < 0 || to > 1)) {
    errors.push(`${at}.draw.to 必须是 0–1 的数值（生长比例）`)
  }
  const start = value.startFrame
  if (start !== undefined && (typeof start !== 'number' || !Number.isFinite(start) || start < 0 || !Number.isInteger(start))) {
    errors.push(`${at}.draw.startFrame 必须是 >= 0 的整数（轨内相对帧）`)
  }
  const duration = value.durationInFrames
  if (duration !== undefined) {
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || !Number.isInteger(duration)) {
      errors.push(`${at}.draw.durationInFrames 必须是正整数（帧）`)
    }
  } else if (typeof trackDuration !== 'number' || !Number.isFinite(trackDuration) || trackDuration <= 0) {
    errors.push(`${at}.draw 未给 durationInFrames，而本轨 durationInFrames 非法（${String(trackDuration)}）`)
  }
  const easing = value.easing
  if (easing !== undefined && (typeof easing !== 'string' || !ANIMATE_EASINGS.has(easing))) {
    errors.push(`${at}.draw.easing 非法（${String(easing)}）—— 白名单：${[...ANIMATE_EASINGS].join(' / ')}`)
  }
}

// ───────────────────── 三期 · 编排 / 表现力字段校验（W1-1 / W1-2 / W2-3 / W2-5） ─────────────────────

/** 三期 W2-4：`meta.look` 校验（全部数值 + 取值域）。 */
function validateLook(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push('meta.look 必须是对象（如 {"contrast":1.06,"vignette":0.35,"grain":0.16}）')
    return
  }
  const ranges: Readonly<Record<string, [number, number]>> = {
    contrast: [0, 4], saturation: [0, 4], brightness: [0, 4],
    temperature: [-1, 1], vignette: [0, 1], grain: [0, 1],
  }
  for (const [key, [min, max]] of Object.entries(ranges)) {
    const raw = value[key]
    if (raw === undefined) continue
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) {
      errors.push(`meta.look.${key} 必须是 ${min}–${max} 的数值`)
    }
  }
}

/**
 * 二期 A1：位置来源互斥检查（D-02 选 C）。
 *
 * 三者只能有一个决定 `x` / `y`：`orbit` ｜ `transform`（含 `animate` 声明过的维度）｜ 缺省 50/50。
 * 同时声明时**报错而非静默择一** —— 否则模型写了 `orbit`、`animate` 又把 x 钉在起点，
 * 画面整段不动，看起来像渲染 bug。
 */
function orbitPositionConflict(track: Record<string, unknown>): string | null {
  const transform = track.transform
  if (isRecord(transform) && (transform.x !== undefined || transform.y !== undefined)) {
    return '位置已由 orbit 决定，请移除 transform 的 x / y'
  }
  const raw = track.animate
  const list = Array.isArray(raw) ? raw : (raw === undefined ? [] : [raw])
  for (const item of list) {
    if (!isRecord(item)) continue
    for (const side of ['from', 'to'] as const) {
      const state = item[side]
      if (isRecord(state) && (state.x !== undefined || state.y !== undefined)) {
        return '位置已由 orbit 决定，请移除 animate 中 from / to 的 x / y'
      }
    }
  }
  return null
}

// ─────────────────── 会话效率优化 2026-10-26 · `box` 区域声明校验 ───────────────────

/** 浮点容差：x+w 这类求和允许 0.01 的长尾（0–100 百分比域）。 */
const BOX_EDGE_TOLERANCE = 0.01

/**
 * 校验 `box` 区域取值（fail-closed，错误信息自带修正指引 —— 模型收到 rejection
 * 后无需重读文档即可自纠）。
 *
 * 拦的事故：
 * - 单位写错（0–1 比例值：`w:0.58` 会被当成 0.58% 宽，渲染出来一条缝）；
 * - 出画布（内容不可见，人只会看到「东西不见了」）；
 * - 零/负宽高（除法与裁剪都会出 NaN 或空层）。
 */
function validateBoxRegion(value: unknown, at: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${at}.box 必须是对象（如 {"x":71,"y":50,"w":58,"h":100}；x/y 是区域中心，0–100 画布百分比）`)
    return
  }
  for (const key of ['x', 'y', 'w', 'h'] as const) {
    const raw = value[key]
    if (raw === undefined) {
      errors.push(`${at}.box.${key} 缺失（box 必须给全 x/y/w/h 四个分量；x/y 是区域中心，0–100 画布百分比）`)
      continue
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      errors.push(`${at}.box.${key} 必须是有限数（0–100 画布百分比），当前为 ${String(raw)}`)
    }
  }
  const x = value.x
  const y = value.y
  const w = value.w
  const h = value.h
  if (typeof w === 'number' && Number.isFinite(w) && w <= 0) {
    errors.push(`${at}.box.w 必须是 > 0 的数值（画布百分比宽度；右半区写 58，不要写 0.58）`)
  } else if (typeof w === 'number' && Number.isFinite(w) && w > 0 && w <= 1) {
    // 会话效率优化 2026-10-26：0–1 比例值（OPT-2 要拦的典型心算单位错）。≤1% 宽
    //（1280 画布上 ≈13px）在真实布局里不可能是有意为之，宁可拒收让模型改成 58，
    // 也不放行一条 7px 的缝。
    errors.push(`${at}.box.w = ${w} 疑似 0–1 比例值 —— 本契约 box 用 0–100 画布百分比（右半区写 w:58，不是 0.58）`)
  }
  if (typeof h === 'number' && Number.isFinite(h) && h <= 0) {
    errors.push(`${at}.box.h 必须是 > 0 的数值（画布百分比高度）`)
  } else if (typeof h === 'number' && Number.isFinite(h) && h > 0 && h <= 1) {
    errors.push(`${at}.box.h = ${h} 疑似 0–1 比例值 —— 本契约 box 用 0–100 画布百分比（全高写 h:100，不是 1）`)
  }
  if (typeof x === 'number' && Number.isFinite(x) && typeof w === 'number' && Number.isFinite(w) && w > 0) {
    const left = x - w / 2
    const right = x + w / 2
    if (left < -BOX_EDGE_TOLERANCE || right > 100 + BOX_EDGE_TOLERANCE) {
      errors.push(`${at}.box 水平方向出画布：区域 [${left.toFixed(2)}, ${right.toFixed(2)}] 超出 [0, 100]。请缩小 w 或把中心 x 移回画内（右半区示例：x:71, w:58 → [42, 100]）`)
    }
  }
  if (typeof y === 'number' && Number.isFinite(y) && typeof h === 'number' && Number.isFinite(h) && h > 0) {
    const top = y - h / 2
    const bottom = y + h / 2
    if (top < -BOX_EDGE_TOLERANCE || bottom > 100 + BOX_EDGE_TOLERANCE) {
      errors.push(`${at}.box 垂直方向出画布：区域 [${top.toFixed(2)}, ${bottom.toFixed(2)}] 超出 [0, 100]。请缩小 h 或把中心 y 移回画内`)
    }
  }
}

/**
 * `box` 与位置维度的互斥检查（与 orbit 的 D-02 同口径：位置来源必须唯一，
 * 报错而非静默择一 —— 静默择一会让模型看到「写了 box 内容却不动/乱动」）。
 *
 * `box` 在场时：`transform.x/y`、`animate.from/to.x/y`、`exit.to.x/y`、`orbit`
 * 任一出现即冲突；`scale` / `rotation` / `opacity` 不受影响（绕区域中心生效）。
 */
function boxPositionConflict(track: Record<string, unknown>): string | null {
  const transform = track.transform
  if (isRecord(transform) && (transform.x !== undefined || transform.y !== undefined)) {
    return '位置已由 box 决定，请移除 transform 的 x / y（scale / rotation 可保留）'
  }
  const raw = track.animate
  const list = Array.isArray(raw) ? raw : (raw === undefined ? [] : [raw])
  for (const item of list) {
    if (!isRecord(item)) continue
    for (const side of ['from', 'to'] as const) {
      const state = item[side]
      if (isRecord(state) && (state.x !== undefined || state.y !== undefined)) {
        return '位置已由 box 决定，请移除 animate 中 from / to 的 x / y（scale / rotation / opacity 可保留）'
      }
    }
  }
  if (isRecord(track.exit) && isRecord(track.exit.to) &&
    (track.exit.to.x !== undefined || track.exit.to.y !== undefined)) {
    return '位置已由 box 决定，请移除 exit.to 的 x / y（opacity / scale 可保留）'
  }
  if (track.orbit !== undefined) {
    return '位置已由 box 决定，orbit 与 box 不能同时声明（二者都决定位置）'
  }
  return null
}

/**
 * 校验一段未知输入是否为合法 `CompositionManifest`（纯函数）。
 *
 * 规则（devdoc §4.3）：
 * 1. 结构：`meta` 必填，`width/height/fps/durationInFrames` 为有限正数，`tracks` 为数组；
 * 2. 轨道：`id` 非空且唯一、`startFrame >= 0`、`durationInFrames > 0`、`type` 合法；
 * 3. `transition` 的 `fromTrackId` / `toTrackId` 必须存在且不相同；
 * 4. `transition` 的 from/to 两轨必须重叠：首尾相接（无重叠）→ warning（退化为硬切），
 *    完全不相交 → error；
 * 5. 总时长 = max(startFrame + durationInFrames)，与 `meta.durationInFrames` 偏差 > 1 帧 → warning；
 * 6. 任一轨道 `endFrame > meta.durationInFrames` → warning（渲染层按 meta 裁切）；
 * 7. 素材引用必须以 `/canvas-studio/assets/` 开头或为本地绝对路径（防外链）。
 * 8. **CV-334**：`transform` / `animate` / `fadeFrames` 取值合法；**契约外字段 → warning**（不阻断）。
 */
/** 取一个「四项都是有限数」的 box（`textCard` 的容量粗判只认这个形态，残缺 box 跳过不猜）。 */
function finiteBox(value: unknown): { x: number; y: number; w: number; h: number } | undefined {
  if (!isRecord(value)) return undefined
  const { x, y, w, h } = value
  const nums = [x, y, w, h]
  if (!nums.every((entry) => typeof entry === 'number' && Number.isFinite(entry))) return undefined
  return { x: x as number, y: y as number, w: w as number, h: h as number }
}

/**
 * ≥95% 对齐 S1-B：group 容器子轨校验（主循环**之后**的第二趟扫，由 validateManifest 调用）。
 *
 * 为什么放在主循环外：子轨 id 与顶层 id 全量互查需要 kindById 先收齐 —— 「子轨在前、
 * 顶层轨在后」的单趟序会漏判重名；transition 指向子轨的判定同理（组可能排在 transition
 * 之后）。整段外提的另一个原因是 validateManifest 的函数跨度闸（600 行）。
 *
 * 子轨逐条走**完整**校验器：合成一份只含子轨的 manifest 复用 validateManifest 全部规则
 * （src 同源 / variant / chart / callout / 契约外字段告警……），不复制第二份口径。
 * meta 沿用父 manifest 的画布与 fps；durationInFrames 用组时长 ⇒ 子轨越组窗口会自然
 * 产出「按 meta 裁切」警告（与预检的越窗告警同义，两条都留着 —— 预检那条文案带组语义）。
 */
function validateGroupContainerTracks(
  input: Record<string, unknown>,
  kindById: ReadonlyMap<string, string>,
  meta: Record<string, unknown>,
  errors: string[],
  warnings: string[],
): void {
  const tracks = Array.isArray(input.tracks) ? input.tracks : []
  const childIds = new Set<string>()
  for (let i = 0; i < tracks.length; i += 1) {
    const track = tracks[i]
    if (!isRecord(track) || track.type !== 'group') continue
    const at = `tracks[${i}]`
    validateGroupPrecheck(track, at, kindById, childIds, errors, warnings)
    const metaBasicsOk = isFinitePositive(meta.width) && isFinitePositive(meta.height) &&
      isFinitePositive(meta.fps) && isFinitePositive(meta.durationInFrames)
    if (metaBasicsOk && Array.isArray(track.children) && track.children.length > 0 && track.children.length <= 96) {
      const groupDuration = typeof track.durationInFrames === 'number' && Number.isFinite(track.durationInFrames)
        ? Math.max(1, Math.floor(track.durationInFrames))
        : meta.durationInFrames
      // 子轨逐条走**完整**校验器：合成一份只含子轨的 manifest 复用 validateManifest 全部
      // 规则（src 同源 / variant / chart / callout / 契约外字段告警……），不复制第二份口径。
      // meta 沿用父 manifest 的画布与 fps；durationInFrames 用组时长 ⇒ 子轨越组窗口会自然
      // 产出「按 meta 裁切」警告（与预检的越窗告警同义，两条都留着 —— 预检那条文案带组语义）。
      // groupSubCheck：豁免 manifest 级聚合体检（ML-08/ML-10，语义见 lintMotion 头注）。
      const sub = validateManifest({
        id: `group-children-check-${String(i)}`,
        meta: {
          title: 'group children check',
          width: meta.width,
          height: meta.height,
          fps: meta.fps,
          durationInFrames: groupDuration,
          // 编排体检（ML-*）只对整片语义生效；子轨是容器内局部编排，父 manifest 关了
          // 体检就一起关（否则「卡片静止在墙上」这种设计意图会被子轨体检误报 ML-10）。
          ...(meta.lint === 'off' ? { lint: 'off' } : {}),
        },
        tracks: track.children,
      }, { groupSubCheck: true })
      for (const message of sub.errors) errors.push(`${at} 的子轨：${message}`)
      for (const message of sub.warnings) warnings.push(`${at} 的子轨：${message}`)
    }
  }
  // transition 指向子轨：子轨 id 不进 kindById ⇒ 存在性校验只查顶层；但「组出现在
  // transition 之后」的写法在单趟序里无法判，这里用全量 childIds 补一刀（fail-fast）。
  if (childIds.size > 0) {
    for (let i = 0; i < tracks.length; i += 1) {
      const track = tracks[i]
      if (!isRecord(track) || track.type !== 'transition') continue
      for (const key of ['fromTrackId', 'toTrackId'] as const) {
        if (isNonEmptyString(track[key]) && childIds.has(track[key] as string)) {
          errors.push(`tracks[${i}].${key}（${String(track[key])}）指向 group 子轨 —— 转场只能作用于顶层轨（子轨时间相对组起点，窗口无法对齐）`)
        }
      }
    }
  }
}

export function validateManifest(
  input: unknown,
  opts?: { groupSubCheck?: boolean },
): ManifestValidation {
  const errors: string[] = []
  const warnings: string[] = []

  if (!isRecord(input)) {
    return { ok: false, errors: ['manifest 必须是 JSON 对象'], warnings }
  }
  if (!isNonEmptyString(input.id)) errors.push('manifest.id 必须是非空字符串')

  const meta = input.meta
  if (!isRecord(meta)) {
    return { ok: false, errors: [...errors, 'manifest.meta 缺失或不是对象'], warnings }
  }
  if (!isNonEmptyString(meta.title)) errors.push('meta.title 必须是非空字符串')
  if (!isFinitePositive(meta.width)) errors.push('meta.width 必须是有限正数')
  if (!isFinitePositive(meta.height)) errors.push('meta.height 必须是有限正数')
  if (!isFinitePositive(meta.fps)) errors.push('meta.fps 必须是有限正数')
  if (!isFinitePositive(meta.durationInFrames) || !Number.isInteger(meta.durationInFrames)) {
    errors.push('meta.durationInFrames 必须是正整数（帧）')
  }
  // 三期 W2-4 / W5-3：全片调色与质量档。
  if (meta.look !== undefined) validateLook(meta.look, errors)
  if (meta.quality !== undefined && (typeof meta.quality !== 'string' || !RENDER_QUALITIES.has(meta.quality))) {
    errors.push(`meta.quality 非法（${String(meta.quality)}）—— 只允许 draft / standard / high`)
  }
  if (meta.lint !== undefined && meta.lint !== 'off') {
    errors.push(`meta.lint 只允许 "off"（缺省开启体检）`)
  }

  if (!Array.isArray(input.tracks)) {
    return { ok: false, errors: [...errors, 'manifest.tracks 必须是数组'], warnings }
  }

  const kindById = new Map<string, string>()
  let maxEnd = 0

  for (let i = 0; i < input.tracks.length; i += 1) {
    const track = input.tracks[i]
    const at = `tracks[${i}]`
    if (!isRecord(track)) {
      errors.push(`${at} 必须是对象`)
      continue
    }
    const id = track.id
    if (!isNonEmptyString(id)) {
      errors.push(`${at}.id 必须是非空字符串`)
    } else if (kindById.has(id)) {
      errors.push(`${at}.id 重复（${id}）：轨道 id 必须唯一 —— 给重复的那条轨换唯一 id；video/image 轨填画布节点 id（list_shots / list_references 取），纯呈现轨用本地唯一 id`)
    }

    const type = track.type
    if (!isNonEmptyString(type) || !TRACK_TYPES.has(type)) {
      errors.push(`${at}.type 非法（${String(type)}）`)
      continue
    }
    if (isNonEmptyString(id)) kindById.set(id, type)

    const start = track.startFrame
    const duration = track.durationInFrames
    // 三期 W1-2：`startAfter` 与 `startFrame` 互斥；用 `startAfter` 时 startFrame 允许缺省
    //（由 `normalizeManifestTiming` 在渲染前解析）。渲染器看到的 manifest 必有数字 startFrame。
    const usesStartAfter = track.startAfter !== undefined
    if (usesStartAfter) {
      validateStartAfter(track.startAfter, at, errors)
      if (track.startFrame !== undefined) {
        errors.push(`${at} 不能同时给 startFrame 与 startAfter（二选一：绝对帧或顺序衔接）`)
      }
    } else if (typeof start !== 'number' || !Number.isFinite(start) || start < 0 || !Number.isInteger(start)) {
      errors.push(`${at}.startFrame 必须是 >= 0 的整数（帧），或改用 startAfter 顺序衔接`)
    }
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || !Number.isInteger(duration)) {
      errors.push(`${at}.durationInFrames 必须是正整数（帧）`)
    }
    if (
      typeof start === 'number' && Number.isFinite(start) &&
      typeof duration === 'number' && Number.isFinite(duration)
    ) {
      const end = start + duration
      if (end > maxEnd) maxEnd = end
      if (typeof meta.durationInFrames === 'number' && end > meta.durationInFrames) {
        warnings.push(`${at}(${String(id)}) 结束帧 ${end} 超出总时长 ${meta.durationInFrames}，渲染将按 meta 裁切`)
      }
    }

    // CV-334：三处新增字段（5 种轨通用）—— 校验放在类型分支之前，避免各分支各写一遍。
    if (track.transform !== undefined) validateVisualStateFields(track.transform, `${at}.transform`, errors, 'transform')
    validateAnimateList(track.animate, at, errors)
    validateAnimateWindows(track, at, duration, errors, warnings)
    // CV-497（P1）：cycle 周期重放校验 —— period ≥1 整数且 ≤ 轨长；animate 段序列
    // 必须无缝铺满 [0, period)（缺口帧取模后会「回到入场前」断裂，宁拒不静默）。
    const cycle = (track as { cycle?: { periodFrames?: unknown } }).cycle
    if (cycle !== undefined) {
      const p = cycle.periodFrames
      if (typeof p !== 'number' || !Number.isInteger(p) || p < 1) {
        errors.push(`${at}.cycle.periodFrames 必须是 ≥1 的整数（帧）`)
      } else if (typeof duration === 'number' && Number.isFinite(duration) && p > duration) {
        errors.push(`${at}.cycle.periodFrames ${String(p)} 超过轨道时长 ${String(duration)} —— 周期必须 ≤ 轨长`)
      } else if (track.animate === undefined) {
        errors.push(`${at}.cycle 必须配合 animate 段序列使用（没有段就没有可重放的模板）`)
      } else {
        const list = Array.isArray(track.animate) ? track.animate : [track.animate]
        const windows = list.map((seg) => {
          const start = Math.max(0, Math.min(seg.startFrame ?? 0, p))
          const end = Math.min(p, Math.max(start, (seg.startFrame ?? 0) + (seg.durationInFrames ?? duration ?? p)))
          return [start, end] as const
        }).sort((a, b) => a[0] - b[0])
        let cursor = 0
        for (const [start, end] of windows) {
          if (start > cursor) break
          cursor = Math.max(cursor, end)
        }
        if (cursor < p) {
          errors.push(`${at}.cycle.periodFrames = ${String(p)} 但 animate 段序列只铺到 ${String(cursor)}`
            + ' —— 周期模板必须无缝铺满 [0, period)（缺口帧取模后会断裂）')
        }
      }
    }
    const fadeFrames = track.fadeFrames
    if (fadeFrames !== undefined) {
      if (typeof fadeFrames !== 'number' || !Number.isFinite(fadeFrames) || fadeFrames < 0 || !Number.isInteger(fadeFrames)) {
        errors.push(`${at}.fadeFrames 必须是 >= 0 的整数（0 = 硬切）`)
      } else if (typeof duration === 'number' && Number.isFinite(duration) && fadeFrames > duration) {
        warnings.push(`${at}.fadeFrames ${fadeFrames} 超过轨道时长 ${duration}，渲染时按轨道时长折半处理`)
      }
    }

    // 二期 A1 / A2：`orbit` / `fx` 也是「5 种轨通用」的字段，同样放在类型分支之前。
    if (track.orbit !== undefined) {
      validateOrbitMotion(track.orbit, at, duration, errors)
      const conflict = orbitPositionConflict(track)
      if (conflict !== null) errors.push(`${at}(${String(id)}) ${conflict}`)
    }
    if (track.fx !== undefined && (typeof track.fx !== 'string' || !TRACK_FX.has(track.fx))) {
      errors.push(`${at}.fx 非法（${String(track.fx)}）—— 白名单：glow / stroke / shadow / blur / maskFade / outline / metal`)
    }

    // 会话效率优化 2026-10-26：`box` 区域声明（video/image/textCard/shape 生效）。
    // 放在通用字段区（与 transform/orbit 同层），type 此刻已验证过、可直接引用。
    if (track.box !== undefined) {
      if (type === 'transition' || type === 'audioViz') {
        errors.push(`${at}.box 只支持 video / image / textCard / shape / chart / callout 轨（${type} 轨的位置由其它字段决定，box 不适用）`)
      } else {
        // 以下两查只对**新获得 box 的三类轨**生效；shape 保持既有语义不动——
        // ① box 是缺省落点、transform/animate 显式 x/y 时覆盖（manifest-contract.md
        //    「shape 特例表」第 9 条的存量合法写法）；② 契约示例本就有 x:0,y:0 这类
        //    中心落在画外/贴边的写法（orbit 节「直接写 0 即可」）。收紧会拒掉历史 manifest。
        if (type !== 'shape') {
          validateBoxRegion(track.box, at, errors)
          const conflict = boxPositionConflict(track)
          if (conflict !== null) errors.push(`${at}(${String(id)}) ${conflict}`)
        }
        if (type === 'shape' && track.shape === 'path') {
          warnings.push(`${at} 是 shape:'path'（铺满画布），box 不生效（已忽略）`)
        }
      }
    }

    // 三期：`exit` / `blend` / `colorShift` 同样是「所有内容轨通用」的字段。
    if (track.exit !== undefined) validateExitMotion(track.exit, at, duration, errors)
    if (track.blend !== undefined && (typeof track.blend !== 'string' || !TRACK_BLENDS.has(track.blend))) {
      errors.push(`${at}.blend 非法（${String(track.blend)}）—— 白名单：normal / screen / multiply / overlay / soft-light`)
    } else if (track.blend !== undefined && track.blend !== 'normal') {
      // CV-477：blend 是对外契约字段，渲染器 4.0.535 却不解析 ⇒ 整字段静默失效。
      // 合法值放行 + 显式「已忽略」warning（与 plate/background 同族口径），
      // 不许再出现「校验通过、零告警、画面毫无变化」。
      warnings.push(`${at}.blend='${String(track.blend)}' 当前不生效（渲染器不解析 mix-blend-mode，BLEND_SUPPORTED=false）——字段保留，渲染器升级后自动生效`)
    }
    if (track.colorShift !== undefined) validateColorShift(track.colorShift, at, errors)

    // P3（2026-11-03）：分区揭示 —— 校验主体在 reveal.ts（纯函数模块），这里只接线。
    if (track.reveal !== undefined) {
      // 传 box 上下文：reveal.ts 据此判「揭示方向与本卡所在侧是否同向」（语义告警）。
      validateReveal(track.reveal, at, errors, warnings, { box: isRecord(track.box) ? track.box : undefined })
      if (type === 'transition') {
        warnings.push(`${at} 是 transition 轨（自身不可见），reveal 不生效（已忽略）`)
      }
    }

    switch (type) {
      // RQ-22（REQ-038）：聚合型原语 —— 本族字段的校验在 manifest-aggregates.ts
      //（validateAggregateTrack），通用字段（box/animate/fx/exit…）由上方通用段照常处理。
      case 'logoWall':
      case 'assetGrid':
      case 'chipRow':
      case 'codePanel':
      case 'ticker':
      case 'dotWave':
      case 'particleField':
      case 'figure':
        validateAggregateTrack(track, at, errors, warnings)
        break
      case 'video':
      case 'image':
        // 模板骨架态的 {{slot}} 占位符合法（compileTemplate 期整值替换，渲染器不会
        // 见到它）—— 否则带 src 槽位的模板骨架过不了自洽校验。
        const isTemplatePlaceholder = typeof track.src === 'string' && /^\{\{[A-Za-z0-9_.-]+\}\}$/.test(track.src)
        if (!isTemplatePlaceholder && (!isNonEmptyString(track.src) || !isAllowedManifestAssetRef(track.src))) {
          errors.push(`${at}.src 必须是 ${ASSET_URL_PREFIX} 开头的同源资产 URL（或以 / 开头的绝对路径，须位于本项目资产目录内，宿主会物化为同源 URL）`)
        }
        if (type === 'image' && track.fit !== undefined && (typeof track.fit !== 'string' || !IMAGE_FITS.has(track.fit))) {
          errors.push(`${at}.fit 非法（${String(track.fit)}）`)
        }
        // ≥95% 对齐 S1-B：媒体轨圆形裁切（缺省不写 = 不裁，老 manifest 逐帧不变）。
        if (track.clip !== undefined && (typeof track.clip !== 'string' || !MEDIA_CLIPS.has(track.clip))) {
          errors.push(`${at}.clip 非法（${String(track.clip)}）—— 白名单：circle`)
        }
        if (type === 'image' && track.sourceRect !== undefined) {
          validateSpriteRect(track.sourceRect, at, errors)
        }
        // RQ-23（REQ-038）：多关键帧相机 —— keys 形状 / 取值域 / frame 严格递增。
        if (type === 'image' && track.camera !== undefined) {
          validateCameraMotion(track.camera, at, errors)
        }
        // 三期 W3-1：裁剪 / 速率 / 静音 / 音量 / 循环（只对 video 有意义）。
        if (type === 'video') {
          validateNonNegativeInteger(track.trimBeforeFrames, `${at}.trimBeforeFrames`, errors)
          const rate = track.playbackRate
          if (rate !== undefined && (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0.1 || rate > 4)) {
            errors.push(`${at}.playbackRate 必须是 0.1–4 的数值`)
          }
          if (track.muted !== undefined && typeof track.muted !== 'boolean') {
            errors.push(`${at}.muted 必须是布尔值`)
          }
          validateUnitInterval(track.volume, `${at}.volume`, errors)
          if (track.loop !== undefined && typeof track.loop !== 'boolean') {
            errors.push(`${at}.loop 必须是布尔值`)
          }
        }
        break
      case 'textCard': {
        if (typeof track.variant !== 'string' || !TEXT_VARIANTS.has(track.variant)) {
          errors.push(`${at}.variant 非法（${String(track.variant)}）`)
        }
        const text = track.text
        const textOk = isNonEmptyString(text) ||
          (Array.isArray(text) && text.length > 0 && text.every((line) => isNonEmptyString(line)))
        if (!textOk) errors.push(`${at}.text 必须是非空字符串或非空字符串数组`)
        // 三期 W4-2：文本动效预设。
        if (track.anim !== undefined && (typeof track.anim !== 'string' || !TEXT_ANIM_PRESETS.has(track.anim))) {
          errors.push(`${at}.anim 非法（${String(track.anim)}）—— 只允许 fadeUp / maskReveal / typewriter / wordStagger`)
        }
        // RQ-03（REQ-038）：主文本色（与 accentColor 分工；旧硬编码色即缺省 ⇒ 老值不变）。
        if (track.color !== undefined && !isNonEmptyString(track.color)) {
          errors.push(`${at}.color 必须是非空字符串（主文本色；强调色请用 accentColor）`)
        }
        // RQ-07（REQ-038）：title 底板 —— 'none' 去掉旧硬编码暗底；其他变体只告警不生效。
        if (track.plate !== undefined) {
          if (typeof track.plate !== 'string' || !TEXT_CARD_PLATES.has(track.plate)) {
            errors.push(`${at}.plate 非法（${String(track.plate)}）—— 白名单：auto / none`)
          } else if (track.plate === 'none' && track.variant !== 'title') {
            warnings.push(`${at} 是 variant:'${String(track.variant)}'，plate:'none' 只在 variant:'title' 下生效（已忽略）`)
          }
        }
        // RQ-038 口播模板批：subtitle 字幕条底色（缺省 = 旧硬编码底，老值不变）。
        if (track.background !== undefined) {
          if (!isNonEmptyString(track.background)) {
            errors.push(`${at}.background 必须是非空字符串（字幕条底色；'transparent' = 无底）`)
          } else if (track.variant !== 'subtitle') {
            warnings.push(`${at} 是 variant:'${String(track.variant)}'，background 只在 variant:'subtitle' 下生效（已忽略）`)
          }
        }
        // RQ-02（REQ-038）：字距（px / em 二选一；同时给 em 优先）。度量与渲染同源消费。
        // track 在本函数是 Record<string, unknown>（input: unknown），先收窄成 number。
        const letterSpacing = typeof track.letterSpacing === 'number' && Number.isFinite(track.letterSpacing)
          ? track.letterSpacing
          : undefined
        if (track.letterSpacing !== undefined && letterSpacing === undefined) {
          errors.push(`${at}.letterSpacing 必须是 |值| ≤ 200 的有限数（px，可为负做紧排；源片 -0.022em @86px ≈ -1.9px）`)
        } else if (letterSpacing !== undefined && Math.abs(letterSpacing) > 200) {
          errors.push(`${at}.letterSpacing 必须是 |值| ≤ 200 的有限数（px，可为负做紧排；源片 -0.022em @86px ≈ -1.9px）`)
        }
        const letterSpacingEm = typeof track.letterSpacingEm === 'number' && Number.isFinite(track.letterSpacingEm)
          ? track.letterSpacingEm
          : undefined
        if (track.letterSpacingEm !== undefined && letterSpacingEm === undefined) {
          errors.push(`${at}.letterSpacingEm 必须是 |值| ≤ 2 的有限数（em，相对字号；源片 -0.022）`)
        } else if (letterSpacingEm !== undefined && Math.abs(letterSpacingEm) > 2) {
          errors.push(`${at}.letterSpacingEm 必须是 |值| ≤ 2 的有限数（em，相对字号；源片 -0.022）`)
        }
        if (letterSpacing !== undefined && letterSpacingEm !== undefined) {
          warnings.push(`${at} 同时给了 letterSpacing 与 letterSpacingEm —— em 优先，px 被忽略`)
        }
        // R11：分段着色 —— 子串必须真的在 text 里。「写了但画面没变」是最难查的一类，
        // 所以找不到时明确告知，而不是静默放过。
        const highlights = track.highlights
        if (highlights !== undefined) {
          if (!Array.isArray(highlights) || highlights.length === 0) {
            errors.push(`${at}.highlights 必须是非空数组（如 [{ text: '继续', color: '#F5A623' }]）`)
          } else if (highlights.length > 6) {
            errors.push(`${at}.highlights 最多 6 项（一屏标题挂 6 个以上高亮 = 没有重点）`)
          } else if (typeof text !== 'string') {
            warnings.push(`${at}.highlights 只在 text 为字符串时生效（当前是数组）—— 要逐行变色请拆成多条轨`)
          } else {
            const taken: Array<[number, number]> = []
            for (const [index, entry] of highlights.entries()) {
              if (!isRecord(entry)) {
                errors.push(`${at}.highlights[${String(index)}] 必须是 { text, color } 对象`)
                continue
              }
              if (!isNonEmptyString(entry.text)) {
                errors.push(`${at}.highlights[${String(index)}].text 必须是非空字符串`)
                continue
              }
              if (!isNonEmptyString(entry.color)) {
                errors.push(`${at}.highlights[${String(index)}].color 必须是非空字符串（CSS 颜色）`)
                continue
              }
              const start = text.indexOf(entry.text)
              if (start < 0) {
                warnings.push(`${at}.highlights[${String(index)}] 的「${entry.text}」在 text 里找不到 —— 这一段不会变色`)
                continue
              }
              const end = start + entry.text.length
              if (taken.some(([from, to]) => start < to && end > from)) {
                warnings.push(`${at}.highlights[${String(index)}] 与前面某项的区间重叠 —— 先声明的优先，这一项被跳过`)
                continue
              }
              taken.push([start, end])
            }
          }
        }
        if (track.animOptions !== undefined) {
          if (!isRecord(track.animOptions)) {
            errors.push(`${at}.animOptions 必须是对象`)
          } else {
            validateNonNegativeInteger(track.animOptions.wordDelayFrames, `${at}.animOptions.wordDelayFrames`, errors)
            const offsetY = track.animOptions.offsetY
            if (offsetY !== undefined && (typeof offsetY !== 'number' || !Number.isFinite(offsetY))) {
              errors.push(`${at}.animOptions.offsetY 必须是有限数（像素）`)
            }
            const blur = track.animOptions.blur
            if (blur !== undefined && (typeof blur !== 'number' || !Number.isFinite(blur) || blur < 0 || blur > 32)) {
              errors.push(`${at}.animOptions.blur 必须是 0–32 的数值（像素）`)
            }
          }
        }
        // P2'（2026-11-03）：数位滚动 —— dataCard 专用能力，其他变体只告警不生效。
        if (track.countUp !== undefined) {
          if (typeof track.countUp !== 'boolean') {
            errors.push(`${at}.countUp 必须是布尔值（true = dataCard 数值前 45 帧滚动）`)
          } else if (track.countUp && track.variant !== 'dataCard') {
            warnings.push(`${at} 是 variant:'${String(track.variant)}'，countUp 只在 variant:'dataCard' 下生效（已忽略）`)
          }
        }
        // B-4（CV-440，P-01/P-17）：数值型事实溯源观察期（收窄口径，见本函数文档）。
        if (track.variant === 'dataCard' && track.data !== undefined) {
          validateDataCardProvenance(track, at, warnings)
        }
        // 0B（CV-461）：**文字容量静态合同**（Node 侧无 canvas，只能按字符宽估算）。
        // 级别是 **warning 不 error**：这里的折行是估算，让它有权拒收一份能渲的 manifest 不值
        // （`render_composition` 以 errors 非空为拒收判据）。真实测量在浏览器 prepare 阶段，
        // 结论进 `report.textFit`。拍板与理由见 `决策日志.md` D-19。
        if (textOk && typeof track.variant === 'string' && TEXT_VARIANTS.has(track.variant)) {
          const box = finiteBox(track.box)
          for (const note of textCardCapacityWarnings({
            id: isNonEmptyString(id) ? id : '',
            variant: track.variant as TextFitVariant,
            text: text as string | string[],
            ...(box === undefined ? {} : { box }),
            canvasWidth: typeof meta.width === 'number' ? meta.width : 1920,
            canvasHeight: typeof meta.height === 'number' ? meta.height : 1080,
            dataRows: Array.isArray(track.data) ? track.data.length : 0,
            // RQ-02（REQ-038）：字距进静态粗判 —— 组件 / 体检 / 校验三处同源。
            ...(letterSpacing === undefined ? {} : { letterSpacingPx: letterSpacing }),
            ...(letterSpacingEm === undefined ? {} : { letterSpacingEm }),
          })) {
            warnings.push(`${at} ${note}`)
          }
        }
        break
      }
      case 'shape': {
        if (typeof track.shape !== 'string' || !SHAPES.has(track.shape)) {
          errors.push(`${at}.shape 非法（${String(track.shape)}）`)
        }
        if (!isNonEmptyString(track.color)) errors.push(`${at}.color 必须是非空字符串`)
        // P1（2026-11-03）：旋转/缩放轴心 —— 盒形状按自身盒百分比、path 按画布百分比。
        if (track.pivot !== undefined) {
          if (!isRecord(track.pivot)) {
            errors.push(`${at}.pivot 必须是对象（{ x?, y? }，百分比 0–100）`)
          } else {
            for (const axis of ['x', 'y'] as const) {
              const value = track.pivot[axis]
              if (value === undefined) continue
              if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
                errors.push(`${at}.pivot.${axis} 必须是 0–100 的有限数（百分比；缺省 50 = 盒中心）`)
              }
            }
          }
        }
        if (track.shape === 'path') {
          if (!isNonEmptyString(track.d)) {
            errors.push(`${at}.d 缺失：shape:'path' 必须给 SVG path 的 d（坐标空间 0–100 双轴百分比）`)
          }
          const strokeWidth = track.strokeWidth
          if (strokeWidth !== undefined) {
            if (typeof strokeWidth !== 'number' || !Number.isFinite(strokeWidth) || strokeWidth <= 0 || strokeWidth > 100) {
              errors.push(`${at}.strokeWidth 必须是 (0, 100] 的数值（百分比单位，缺省 0.5）`)
            }
          }
          if (track.draw !== undefined) validateDrawMotion(track.draw, at, duration, errors)
        } else if (track.shape === 'dotGrid') {
          // ≥95% 对齐 S1-B：SVG pattern 点阵参数（颜色取 color，无需额外字段）。
          const dotRadius = track.dotRadius
          if (dotRadius !== undefined && (typeof dotRadius !== 'number' || !Number.isFinite(dotRadius) || dotRadius <= 0 || dotRadius > 50)) {
            errors.push(`${at}.dotRadius 必须是 (0, 50] 的数值（px，点半径；缺省 2）`)
          }
          const dotSpacing = track.dotSpacing
          if (dotSpacing !== undefined && (typeof dotSpacing !== 'number' || !Number.isFinite(dotSpacing) || dotSpacing < 4 || dotSpacing > 200)) {
            errors.push(`${at}.dotSpacing 必须是 [4, 200] 的数值（px，相邻点位中心距；缺省 24）`)
          }
          if (track.d !== undefined) {
            warnings.push(`${at} 是 shape:'dotGrid'，d 只在 shape:'path' 上生效（已忽略）`)
          }
        } else {
          // 容忍模型冗余：不阻断，但要告诉它"写了也不会生效"（否则成片里没有生长效果却没人说）。
          if (track.d !== undefined) {
            warnings.push(`${at} 是 shape:'${String(track.shape)}'，d 只在 shape:'path' 上生效（已忽略）`)
          }
          if (track.draw !== undefined) {
            warnings.push(`${at} 的 draw 只在 shape:'path' 上生效（已忽略）`)
          }
          if (track.dotRadius !== undefined || track.dotSpacing !== undefined) {
            warnings.push(`${at} 的 dotRadius/dotSpacing 只在 shape:'dotGrid' 上生效（已忽略）`)
          }
          // RQ-04（REQ-038）：rect/circle SVG 新路径字段 —— 校验 + 冗余告知。
          // R11-DAT6：`line` 也吃 stroke / strokeWidthPx / dash（参考均值虚线），
          // 只有 radius 对线没有意义（明确告知，不静默）。
          if (track.shape === 'rect' || track.shape === 'circle' || track.shape === 'line') {
            const radius = track.radius
            if (radius !== undefined && track.shape === 'line') {
              warnings.push(`${at} 是 shape:'line'，radius 只在 rect 上生效（已忽略）`)
            } else if (radius !== undefined && (typeof radius !== 'number' || !Number.isFinite(radius) || radius < 0)) {
              errors.push(`${at}.radius 必须是 >= 0 的有限数（px，rect 圆角；药丸 = 盒高一半）`)
            }
            if (track.stroke !== undefined && !isNonEmptyString(track.stroke)) {
              errors.push(`${at}.stroke 必须是非空字符串（描边色；空心框配 color:'transparent'）`)
            }
            const strokeWidthPx = track.strokeWidthPx
            if (strokeWidthPx !== undefined && (typeof strokeWidthPx !== 'number' || !Number.isFinite(strokeWidthPx) || strokeWidthPx <= 0 || strokeWidthPx > 200)) {
              errors.push(`${at}.strokeWidthPx 必须是 (0, 200] 的数值（px；缺省 2）`)
            }
            const dash = track.dash
            if (dash !== undefined) {
              if (!Array.isArray(dash) || dash.length !== 2 || dash.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v <= 0)) {
                errors.push(`${at}.dash 必须是 [dash, gap] 两个正数（px，stroke-dasharray）`)
              } else if (track.stroke === undefined && track.shape !== 'line') {
                // line 的 stroke 缺省回落 color（老调用方只写 color），不算漏写。
                warnings.push(`${at} 写了 dash 但没写 stroke —— 虚线只在声明描边色时画出`)
              }
            }
            // CV-497（K1）：dashFlow 与 dash 同域 —— 数值任意符号（方向语义），
            // 未声明 dash 时放行但告知不生效（与 strokeWidthPx 无 stroke 的告知同款）。
            const dashFlow = track.dashFlow
            if (dashFlow !== undefined && (typeof dashFlow !== 'number' || !Number.isFinite(dashFlow))) {
              errors.push(`${at}.dashFlow 必须是有限数（px/帧，带符号方向）`)
            } else if (dashFlow !== undefined && dash === undefined) {
              warnings.push(`${at} 写了 dashFlow 但没写 dash —— 流动只在虚线上有意义（已忽略）`)
            }
            if (track.strokeWidthPx !== undefined && track.stroke === undefined) {
              warnings.push(`${at} 写了 strokeWidthPx 但没写 stroke —— 描边宽只在声明描边色时生效`)
            }
            if (track.gradientType !== undefined || track.gradientCenter !== undefined || track.gradientRadius !== undefined || track.gradientTo !== undefined) {
              warnings.push(`${at} 的 gradientType/gradientCenter/gradientRadius/gradientTo 只在 shape:'gradient' 上生效（已忽略）`)
            }
          } else if (track.shape === 'gradient') {
            // RQ-06（REQ-038）：radial 渐变参数。
            if (track.gradientType !== undefined && (typeof track.gradientType !== 'string' || !GRADIENT_TYPES.has(track.gradientType))) {
              errors.push(`${at}.gradientType 非法（${String(track.gradientType)}）—— 白名单：linear / radial`)
            }
            for (const [field, def] of [['gradientCenter', { x: 50, y: 50 }], ['gradientRadius', { x: 60, y: 50 }]] as const) {
              const value = track[field]
              if (value === undefined) continue
              if (!isRecord(value)) {
                errors.push(`${at}.${field} 必须是对象（{ x?, y? }，box 百分比，缺省 ${def.x}/${def.y}）`)
              } else {
                for (const axis of ['x', 'y'] as const) {
                  const v = value[axis]
                  if (v === undefined) continue
                  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 200) {
                    errors.push(`${at}.${field}.${axis} 必须是 (0, 200] 的有限数（box 百分比）`)
                  }
                }
              }
            }
            if (track.gradientTo !== undefined && !isNonEmptyString(track.gradientTo)) {
              errors.push(`${at}.gradientTo 必须是非空字符串（radial 边缘色；缺省同 color 全透明）`)
            }
            if (track.radius !== undefined || track.stroke !== undefined || track.dash !== undefined) {
              warnings.push(`${at} 的 radius/stroke/dash 只在 shape:'rect'/'circle' 上生效（已忽略）`)
            }
          } else if (track.shape === 'vignette') {
            // RQ-09（REQ-038）：轨级暗角 —— 边缘暗度 0–1（缺省 0.5）。
            const strength = track.strength
            if (strength !== undefined && (typeof strength !== 'number' || !Number.isFinite(strength) || strength < 0 || strength > 1)) {
              errors.push(`${at}.strength 必须是 0–1 的数值（vignette 边缘暗度；源工程 11 镜头 0.45–0.7）`)
            }
            if (track.radius !== undefined || track.stroke !== undefined || track.dash !== undefined) {
              warnings.push(`${at} 的 radius/stroke/dash 只在 shape:'rect'/'circle' 上生效（已忽略）`)
            }
            if (track.gradientType !== undefined || track.gradientCenter !== undefined || track.gradientRadius !== undefined || track.gradientTo !== undefined) {
              warnings.push(`${at} 的 gradientType/gradientCenter/gradientRadius/gradientTo 只在 shape:'gradient' 上生效（已忽略）`)
            }
          } else {
            // 其他形状（triangle / star / polygon / arrow）写了新字段：不阻断，只告知不生效。
            // `line` 不在这里 —— 它已进上面的 rect/circle/line 分支（R11：参考均值虚线）。
            if (track.radius !== undefined || track.stroke !== undefined || track.dash !== undefined) {
              warnings.push(`${at} 的 radius/stroke/dash 只在 shape:'rect'/'circle'/'line' 上生效（已忽略）`)
            }
            if (track.gradientType !== undefined || track.gradientCenter !== undefined || track.gradientRadius !== undefined || track.gradientTo !== undefined) {
              warnings.push(`${at} 的 gradientType/gradientCenter/gradientRadius/gradientTo 只在 shape:'gradient' 上生效（已忽略）`)
            }
          }
        }
        break
      }
      case 'audioViz': {
        if (!isNonEmptyString(track.src) || !isAllowedManifestAssetRef(track.src)) {
          errors.push(`${at}.src 必须是 ${ASSET_URL_PREFIX} 开头的同源资产 URL（或以 / 开头的绝对路径，须位于本项目资产目录内）`)
        }
        const bars = track.bars
        if (bars !== undefined) {
          if (typeof bars !== 'number' || !Number.isInteger(bars) || bars < 1 || bars > 128) {
            errors.push(`${at}.bars 必须是 1–128 的整数（柱数）`)
          }
        }
        const mode = track.mode
        if (mode !== undefined && (typeof mode !== 'string' || !AUDIO_VIZ_MODES.has(mode))) {
          // 三期 W3-3 加了 `line`：文案从白名单现算，别再手写一份（手写的那份已经漏了它）。
          errors.push(`${at}.mode 非法（${String(mode)}）—— 只允许 ${[...AUDIO_VIZ_MODES].join(' / ')}`)
        }
        const gain = track.gain
        if (gain !== undefined && (typeof gain !== 'number' || !Number.isFinite(gain) || gain < 0 || gain > 4)) {
          errors.push(`${at}.gain 必须是 0–4 的数值`)
        }
        const heightPercent = track.heightPercent
        if (heightPercent !== undefined && (typeof heightPercent !== 'number' || !Number.isFinite(heightPercent) || heightPercent <= 0 || heightPercent > 100)) {
          errors.push(`${at}.heightPercent 必须是 (0, 100] 的数值（占画布高度百分比）`)
        }
        const position = track.position
        if (position !== undefined && position !== 'bottom' && position !== 'top') {
          errors.push(`${at}.position 只允许 bottom / top`)
        }
        // 三期 W3-3：平滑与渐变。
        const smoothing = track.smoothing
        if (smoothing !== undefined && (typeof smoothing !== 'number' || !Number.isFinite(smoothing) || smoothing < 0 || smoothing > 0.9)) {
          errors.push(`${at}.smoothing 必须是 0–0.9 的数值`)
        }
        if (track.gradient !== undefined) {
          if (!isRecord(track.gradient)) {
            errors.push(`${at}.gradient 必须是对象（如 {"from":"#4f9cf9","to":"#0b1220"}）`)
          } else {
            for (const key of ['from', 'to'] as const) {
              const raw = track.gradient[key]
              if (raw !== undefined && (typeof raw !== 'string' || raw.length === 0)) {
                errors.push(`${at}.gradient.${key} 必须是非空颜色字符串`)
              }
            }
          }
        }
        // 能力基准 #06 收口（2026-10-31）：分频段模式。
        if (track.bandSplit !== undefined && typeof track.bandSplit !== 'boolean') {
          errors.push(`${at}.bandSplit 必须是布尔值`)
        }
        if (track.bandColors !== undefined) {
          const ok =
            Array.isArray(track.bandColors) && track.bandColors.length >= 2 && track.bandColors.length <= 6 &&
            track.bandColors.every((c) => isNonEmptyString(c))
          if (!ok) {
            errors.push(`${at}.bandColors 必须是 2–6 个非空颜色字符串的数组（低→高，按频段族取色）`)
          }
        }
        if (track.bandSplit === true) {
          if (track.mode === 'line') {
            warnings.push(`${at} 的 bandSplit 在 mode:'line' 下不生效（连续波形线不分频段，已忽略）`)
          }
          if (track.gradient !== undefined) {
            warnings.push(`${at} 的 bandSplit 逐柱用 bandColors 取色，gradient 不生效（已忽略）`)
          }
        }
        break
      }
      case 'chart':
        // P3（2026-11-03）：校验主体外提到 manifest-track-validate.ts（棘轮合规），语义逐字不变。
        validateChartTrack(
          track, at, errors, warnings,
          input.tracks.some((t) => isRecord(t) && t.type === 'video'),
        )
        break
      case 'callout':
        validateCalloutTrack(track, at, errors)
        break
      case 'caption': {
        // S6（2026-11-28）：srcMode:'displayOnly' 的纯显示轨 src 可省（无音频可挂）。
        if (track.srcMode !== 'displayOnly' && (!isNonEmptyString(track.src) || !isAllowedManifestAssetRef(track.src))) {
          errors.push(`${at}.src 必须是 ${ASSET_URL_PREFIX} 开头的同源资产 URL（或以 / 开头的绝对路径，须位于本项目资产目录内；纯显示轨请传 srcMode:'displayOnly'，src 可省）`)
        }
        if (!isNonEmptyString(track.text)) {
          errors.push(`${at}.text 必须是非空字符串（单句同步文本）`)
        } else if (track.text.includes('\n')) {
          errors.push(`${at}.text 不应含换行（单句一条 caption 轨；折行由渲染层按宽度自动做）`)
        }
        // S6（2026-11-28）：srcMode 白名单 + src 必填豁免。
        if (track.srcMode !== undefined && track.srcMode !== 'selfPlay' && track.srcMode !== 'displayOnly') {
          errors.push(`${at}.srcMode 非法（${String(track.srcMode)}）—— 白名单：selfPlay（缺省，本轨自播）/ displayOnly（纯显示，src 可省）`)
        }
        if (!isNonEmptyString(track.src) && track.srcMode !== 'displayOnly') {
          errors.push(`${at}.src 必须是非空字符串（本轨自播的该句旁白 URL；纯显示轨请传 srcMode:'displayOnly'，src 可省）`)
        }
        // 双重播放告警：caption 轨自播旁白，同一 src 再挂 audio.voiceOver 会叠两次人声。
        // displayOnly 不自播 ⇒ 不存在双重播放（豁免；它正是「字幕显示 + voiceOver 发声」的正解）。
        const audio0 = input.audio
        if (isRecord(audio0) && isNonEmptyString(track.src) && track.srcMode !== 'displayOnly') {
          const dup = (isNonEmptyString(audio0.bgmUrl) && audio0.bgmUrl === track.src) ||
            (isNonEmptyString(audio0.voiceOverUrl) && audio0.voiceOverUrl === track.src) ||
            (Array.isArray(audio0.voiceOver) && audio0.voiceOver.some((v) => isRecord(v) && v.src === track.src))
          if (dup) {
            warnings.push(`${at}(${String(id)}) 的 src 同时出现在 audio.voiceOver/bgmUrl —— caption 轨自带播放，会双重人声；从 audio 里去掉这条 src`)
          }
        }
        const spokenCount = isNonEmptyString(track.text) ? countSpokenChars(track.text) : 0
        if (track.words !== undefined) {
          const words = track.words
          if (!Array.isArray(words)) {
            errors.push(`${at}.words 必须是数组（[{text,from,to}]，与口播字符按顺序一一对应）`)
          } else {
            if (spokenCount > 0 && words.length !== spokenCount) {
              errors.push(`${at}.words 长度（${String(words.length)}）必须与口播字符数（${String(spokenCount)}，不含标点）一致`)
            }
            words.forEach((w, i) => {
              if (!isRecord(w) || !isNonEmptyString(w.text)) {
                errors.push(`${at}.words[${String(i)}].text 必须是非空字符串`)
                return
              }
              for (const key of ['from', 'to'] as const) {
                if (typeof w[key] !== 'number' || !Number.isFinite(w[key]) || w[key] < 0) {
                  errors.push(`${at}.words[${String(i)}].${key} 必须是非负有限数（帧）`)
                }
              }
              if (typeof w.from === 'number' && typeof w.to === 'number' && w.from > w.to) {
                errors.push(`${at}.words[${String(i)}].from 不能大于 to`)
              }
            })
            const sorted = words.every((w, i) =>
              i === 0 || !isRecord(words[i - 1]) ||
              (typeof (words[i - 1] as { from?: unknown }).from === 'number' &&
                typeof (w as { from?: unknown }).from === 'number' &&
                (words[i - 1] as { from: number }).from <= (w as { from: number }).from)
            )
            if (words.length > 1 && !sorted) {
              warnings.push(`${at}.words 未按 from 升序 —— 高亮推进会跳字，建议按顺序给`)
            }
          }
        }
        if (track.fontSize !== undefined && (typeof track.fontSize !== 'number' || !Number.isFinite(track.fontSize) || track.fontSize < 8 || track.fontSize > 400)) {
          errors.push(`${at}.fontSize 必须是 8–400 的数值（px）`)
        }
        validateCaptionAudioFrames(track, at, errors, warnings)
        if (track.widthPercent !== undefined && (typeof track.widthPercent !== 'number' || !Number.isFinite(track.widthPercent) || track.widthPercent < 10 || track.widthPercent > 100)) {
          errors.push(`${at}.widthPercent 必须是 10–100 的数值（折行宽度占画布宽百分比）`)
        }
        for (const key of ['color', 'activeColor', 'dimColor'] as const) {
          if (track[key] !== undefined && !isNonEmptyString(track[key])) {
            errors.push(`${at}.${key} 必须是非空颜色字符串`)
          }
        }
        break
      }
      case 'transition':
        if (typeof track.effect !== 'string' || !EFFECTS.has(track.effect)) {
          errors.push(`${at}.effect 非法（${String(track.effect)}）`)
        }
        if (!isNonEmptyString(track.fromTrackId)) errors.push(`${at}.fromTrackId 必须是非空字符串`)
        if (!isNonEmptyString(track.toTrackId)) errors.push(`${at}.toTrackId 必须是非空字符串`)
        // 三期 W2-6：转场参数化。
        if (track.easing !== undefined && (typeof track.easing !== 'string' || !ANIMATE_EASINGS.has(track.easing))) {
          errors.push(`${at}.easing 非法（${String(track.easing)}）—— 白名单：${[...ANIMATE_EASINGS].join(' / ')}`)
        }
        const softness = track.softness
        if (softness !== undefined && (typeof softness !== 'number' || !Number.isFinite(softness) || softness < 0 || softness > 1)) {
          errors.push(`${at}.softness 必须是 0–1 的数值`)
        }
        if (track.direction !== undefined && (typeof track.direction !== 'string' || !TRANSITION_DIRECTIONS.has(track.direction))) {
          errors.push(`${at}.direction 只允许 left / right / up / down`)
        }
        break
      case 'group':
        // ≥95% 对齐 S1-B：容器通用字段（transform/animate/fx/…）在类型分支之前已查过；
        // children 的准入与角度在主循环**之后**的第二趟扫（validateGroupPrecheck +
        // 合成 manifest 复用本函数全量校验子轨），因为子轨 id 要与顶层 id 全量互查。
        break
      default:
        break
    }
  }

  if (errors.length === 0 && typeof meta.durationInFrames === 'number') {
    if (Math.abs(maxEnd - meta.durationInFrames) > 1) {
      warnings.push(`轨道总时长 ${maxEnd} 与 meta.durationInFrames ${meta.durationInFrames} 偏差超过 1 帧`)
    }
    validateTransitions(input.tracks, errors, warnings)
  }

  // ≥95% 对齐 S1-B：group 容器子轨（主体在下方独立函数 —— validateManifest 的函数跨度
  // 有 600 行闸，第二趟扫整体外提，语义不变）。
  validateGroupContainerTracks(input, kindById, meta, errors, warnings)

  const audio = input.audio
  if (audio !== undefined) {
    if (!isRecord(audio)) {
      errors.push('audio 必须是对象')
    } else {
      validateAssetRefField(audio.bgmUrl, 'audio.bgmUrl', errors)
      validateAssetRefField(audio.voiceOverUrl, 'audio.voiceOverUrl', errors)
      // sfx 事件轨（0A）：三定位互斥 + 同源 + 范围校验。
      validateSfxList(audio.sfx, input.tracks, input.meta, errors, warnings)
      // O-10：多轨旁白。与单轨 `voiceOverUrl` 互斥（同时给会重复播放同一句）。
      if (audio.voiceOver !== undefined) {
        if (audio.voiceOverUrl !== undefined) {
          errors.push('audio.voiceOverUrl 与 audio.voiceOver 二选一（单句用 voiceOverUrl，多句用 voiceOver 数组）')
        }
        if (!Array.isArray(audio.voiceOver)) {
          errors.push('audio.voiceOver 必须是数组（如 [{"src":"…","startFrame":78}]）')
        } else if (audio.voiceOver.length === 0) {
          errors.push('audio.voiceOver 为空数组 —— 没有旁白就不要写这个字段')
        } else if (audio.voiceOver.length > MAX_VOICE_OVER_CLIPS) {
          errors.push(`audio.voiceOver 最多 ${MAX_VOICE_OVER_CLIPS} 条（当前 ${audio.voiceOver.length} 条）`)
        } else {
          audio.voiceOver.forEach((clip, index) => {
            const at = `audio.voiceOver[${index}]`
            if (!isRecord(clip)) {
              errors.push(`${at} 必须是对象（如 {"src":"…","startFrame":0}）`)
              return
            }
            validateAssetRefField(clip.src, `${at}.src`, errors)
            validateNonNegativeInteger(clip.startFrame, `${at}.startFrame`, errors)
            validateVoiceGain(clip.volume, `${at}.volume`, errors)
          })
        }
      }
      // 三期 W3-2：音量包络 + 闪避。
      for (const key of ['fadeInSeconds', 'fadeOutSeconds'] as const) {
        const raw = audio[key]
        if (raw !== undefined && (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 30)) {
          errors.push(`audio.${key} 必须是 0–30 的数值（秒）`)
        }
      }
      if (audio.duck !== undefined) {
        if (!isRecord(audio.duck)) {
          errors.push('audio.duck 必须是对象（如 {"amount":0.55}）')
        } else {
          validateUnitInterval(audio.duck.amount, 'audio.duck.amount', errors)
        }
      }
      const mix = audio.mix
      if (mix !== undefined) {
        if (!isRecord(mix)) {
          errors.push('audio.mix 必须是对象')
        } else {
          validateUnitInterval(mix.bgmVolume, 'audio.mix.bgmVolume', errors)
          validateVoiceGain(mix.voiceVolume, 'audio.mix.voiceVolume', errors)
        }
      }
    }
  }

  const global = input.global
  if (global !== undefined) {
    if (!isRecord(global)) {
      errors.push('global 必须是对象')
    } else {
      if (global.theme !== undefined && global.theme !== 'light' && global.theme !== 'dark') {
        errors.push(`global.theme 非法（${String(global.theme)}）`)
      }
      if (global.fonts !== undefined) {
        if (!Array.isArray(global.fonts)) {
          errors.push('global.fonts 必须是数组')
        } else {
          for (let i = 0; i < global.fonts.length; i += 1) {
            const font = global.fonts[i]
            if (!isRecord(font) || !isNonEmptyString(font.family)) {
              errors.push(`global.fonts[${i}].family 必须是非空字符串`)
              continue
            }
            if (font.src !== undefined) validateAssetRefField(font.src, `global.fonts[${i}].src`, errors)
          }
        }
      }
    }
  }

  // REQ-036 C4（CV-400）：锚字段 fail-fast 校验（与客户端组合期同一份实现 ——
  // ref 轨不存在 / 被锚轨无 src / phrase·word 越界 / 与 startFrame 互斥，全在这里硬失败）。
  errors.push(...collectAnchorIssues(input.tracks))

  // CV-334：契约外字段扫描（**只告警、永不阻断**）。放在最后 —— 它不依赖上面的结论，
  // 且当上面已经报错时这些告警不再是重点，但仍随结果回传，便于模型一次看清全部偏差。
  warnings.push(...collectUnknownFieldWarnings(input))

  // 三期 W1-3：编排体检（只 warning，D-10 选 A）。结构合法之后再跑 —— 结构都错时
  // 再报「6 个元素同帧入场」只会淹没真问题。
  if (errors.length === 0) {
    warnings.push(...formatMotionLint(lintMotion(input as unknown as CompositionManifest, { groupSubCheck: opts?.groupSubCheck === true })))
    warnings.push(...lintZOrder(input.tracks as unknown[]))
  }

  // S6（2026-11-28 超级月亮会话）：跨轨审计——同一 src 被 ≥2 条 selfPlay caption 引用
  // = 整段旁白重复播放 N 遍。写 manifest 那一刻就报（warnings 透传渲染预检回执），
  // 不再等渲完 84s 靠耳朵发现。
  warnings.push(...captionAudioWarnings(input))
  return { ok: errors.length === 0, errors, warnings }
}

/**
 * OPT-15（2026-10-26）：收集**带动画轨的动画窗口表**（纯函数，进渲染报告）。
 *
 * 背景：QC 曾把 maskReveal **动画中段**的标题判成「偏移 ~100px」—— 末帧其实是
 * 居中的，agent 烧了 ~4 轮排查一个不存在的 bug。有了窗口表，agent 拿抽帧的
 * 绝对帧号一对就知道「这帧在动画飞行中」，先看窗口末帧再下结论。
 */
export interface TrackAnimationWindow {
  /** 轨 id。 */
  id: string
  /** 窗口起点（绝对帧）。 */
  start: number
  /** 窗口终点（绝对帧）。 */
  end: number
  /** 动画种类（animate / exit / orbit，按轨实际声明）。 */
  kinds: string[]
}

export function collectAnimationWindows(manifest: CompositionManifest): TrackAnimationWindow[] {
  const out: TrackAnimationWindow[] = []
  for (const track of manifest.tracks) {
    // #11：窗口种类统一取自动效特征 SSOT（含 CV-428 的 reveal.out），不再各自读字段。
    const kinds = trackMotionFeatures(track).windowKinds
    if (kinds.length === 0) continue
    const start = track.startFrame
    out.push({ id: track.id, start, end: start + track.durationInFrames, kinds })
  }
  return out
}

/**
 * OPT-11（2026-10-26）：成片音频构成摘要（**纯函数，由 manifest 确定性推导**）。
 *
 * 背景：真机上 agent 为了确认 `muted:true` 是否真静音，要自己 ffprobe 采电平
 * 对比（session 实证 ~1.5min）。其实「成片有没有任何出声源」是 manifest 的
 * 确定性推论，不需要探测 —— 挂进渲染报告后，`audibleSources === 0` 即平台
 * 保证成片无声，agent 无需再做任何音频验证。
 *
 * 统计口径：出声源 = 未 muted 的 video 轨 + `audio.bgmUrl` + `audio.voiceOverUrl`
 * + `audio.voiceOver[]` 条数 + `caption` 轨数（自播旁白）。image/textCard/shape/chart
 * 天然无声，不计。
 */
export interface ManifestAudioSummary {
  /** 声明了 `muted: true` 的 video 轨数。 */
  mutedVideoTracks: number
  /** 成片可能出声的源数量；`0` ⇒ 成片必然无声（平台保证）。 */
  audibleSources: number
}

// sfx 定位换算的**唯一实现**在 `audio-timeline.ts`（纯函数层）。放那里而不是这里的原因：
// manifest → audio-compose → audio-timeline 已是既有依赖方向，反向 import 会成环，
// 而 audio-compose 派生 segments 时也必须用同一份换算（否则渲染与派生两套口径）。
export { resolveSfxStartFrame } from '../audio-timeline.js'
export type { SfxLocateInput, SfxResolveContext } from '../audio-timeline.js'

function validateSfxList(
  value: unknown,
  tracks: unknown,
  meta: unknown,
  errors: string[],
  warnings: string[],
): void {
  if (value === undefined) return
  if (!Array.isArray(value)) {
    errors.push('audio.sfx 必须是数组（如 [{"src":"…","startSec":0.58}]）')
    return
  }
  if (value.length === 0) {
    errors.push('audio.sfx 为空数组 —— 没有音效就不要写这个字段')
    return
  }
  if (value.length > MAX_SFX_EVENTS) {
    errors.push(`audio.sfx 最多 ${MAX_SFX_EVENTS} 条（当前 ${value.length} 条）`)
    return
  }

  const trackIds = new Set<string>()
  if (Array.isArray(tracks)) {
    for (const track of tracks) {
      if (isRecord(track) && isNonEmptyString(track.id)) trackIds.add(track.id)
    }
  }

  const fps = isRecord(meta) && typeof meta.fps === 'number' && Number.isFinite(meta.fps) && meta.fps > 0
    ? meta.fps
    : null
  const totalFrames = isRecord(meta) && typeof meta.durationInFrames === 'number' && Number.isFinite(meta.durationInFrames)
    ? meta.durationInFrames
    : null

  for (let index = 0; index < value.length; index += 1) {
    const item: unknown = value[index]
    const at = `audio.sfx[${index}]`
    if (!isRecord(item)) {
      errors.push(`${at} 必须是对象`)
      continue
    }

    validateAssetRefField(item.src, `${at}.src`, errors)

    const hasAnchor = item.anchor !== undefined
    const hasFrame = item.startFrame !== undefined
    const hasSec = item.startSec !== undefined
    const given = (hasAnchor ? 1 : 0) + (hasFrame ? 1 : 0) + (hasSec ? 1 : 0)
    if (given !== 1) {
      errors.push(`${at} 必须且只能用一种定位：anchor / startFrame / startSec（当前给了 ${given} 个）`)
    }

    if (hasSec) {
      const sec = item.startSec
      if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) {
        errors.push(`${at}.startSec 必须是 ≥0 的有限数（秒）`)
      }
    }

    if (hasFrame) {
      const frame = item.startFrame
      if (typeof frame !== 'number' || !Number.isInteger(frame) || frame < 0) {
        errors.push(`${at}.startFrame 必须是非负整数`)
      }
    }

    // RQ-08（REQ-038）：源内起始帧 —— 与成片定位正交，可与之同时给。
    if (item.startFrom !== undefined) {
      const from = item.startFrom
      if (typeof from !== 'number' || !Number.isInteger(from) || from < 0) {
        errors.push(`${at}.startFrom 必须是非负整数（源内起始帧；缺省不写 = 从素材开头播）`)
      }
    }

    if (hasAnchor) {
      const anchor = item.anchor
      if (!isRecord(anchor)) {
        errors.push(`${at}.anchor 必须是对象（如 {"trackId":"b2-card-1","at":"start"}）`)
      } else {
        if (!isNonEmptyString(anchor.trackId)) {
          errors.push(`${at}.anchor.trackId 必须是非空字符串`)
        } else if (trackIds.size > 0 && !trackIds.has(anchor.trackId)) {
          errors.push(`${at}.anchor.trackId "${anchor.trackId}" 在 tracks[] 中不存在`)
        }
        if (anchor.at !== 'start' && anchor.at !== 'end') {
          errors.push(`${at}.anchor.at 必须是 "start" 或 "end"`)
        }
        if (anchor.offsetSec !== undefined
          && (typeof anchor.offsetSec !== 'number' || !Number.isFinite(anchor.offsetSec))) {
          errors.push(`${at}.anchor.offsetSec 必须是有限数（秒，可负）`)
        }
        for (const key of Object.keys(anchor)) {
          if (key !== 'trackId' && key !== 'at' && key !== 'offsetSec') {
            warnings.push(`${at}.anchor 含契约外字段 "${key}"（已忽略）。`)
          }
        }
      }
    }

    if (item.gain !== undefined) {
      const gain = item.gain
      if (typeof gain !== 'number' || !Number.isFinite(gain) || gain < 0 || gain > 2) {
        errors.push(`${at}.gain 必须在 0–2（1 = 原音量）`)
      }
    }

    if (item.pan !== undefined) {
      const pan = item.pan
      if (typeof pan !== 'number' || !Number.isFinite(pan) || pan < -1 || pan > 1) {
        errors.push(`${at}.pan 必须在 −1..1（0 = 居中）`)
      }
    }

    for (const key of ['fadeInSec', 'fadeOutSec'] as const) {
      const raw = item[key]
      if (raw !== undefined && (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 30)) {
        errors.push(`${at}.${key} 必须是 0–30 的数值（秒）`)
      }
    }

    // 超时长只 warning：音频轨短于成片是常态，但**完全落在片外**的音效不会响，
    // 模型排查"没声音"要花很久，所以必须留一条痕迹。anchor 定位跳过（帧号运行时才定）。
    if (fps !== null && totalFrames !== null && totalFrames > 0) {
      const sec = item.startSec
      const frame = item.startFrame
      if (typeof sec === 'number' && Number.isFinite(sec) && sec >= 0) {
        const resolved = Math.round(sec * fps)
        if (resolved >= totalFrames) {
          warnings.push(`${at}.startSec ${sec}s 换算为第 ${resolved} 帧，超出成片 ${totalFrames} 帧（该音效不会响）`)
        }
      } else if (typeof frame === 'number' && Number.isInteger(frame) && frame >= 0 && frame >= totalFrames) {
        warnings.push(`${at}.startFrame ${frame} 超出成片 ${totalFrames} 帧（该音效不会响）`)
      }
    }

    for (const key of Object.keys(item)) {
      if (!KNOWN_SFX_KEYS.has(key)) {
        warnings.push(`${at} 含契约外字段 "${key}"（已忽略）。`)
      }
    }
  }
}

export function summarizeManifestAudio(manifest: CompositionManifest): ManifestAudioSummary {
  let mutedVideoTracks = 0
  let audibleSources = 0
  // CV-484：容器里的 video 也出声——只扫顶层会把组内视频的片报成「无声」。
  // caption 不在子轨白名单（GROUP_CHILD_TYPES 不收）⇒ caption 分支现状为死代码，
  // 保留以防白名单将来扩入（计数口径已就位）。
  for (const track of flattenTracksDeep(manifest.tracks)) {
    if (track.type === 'video') {
      if (track.muted === true) mutedVideoTracks += 1
      else audibleSources += 1
    } else if (track.type === 'caption') {
      // caption 轨自带旁白播放（<Audio>）—— 计入出声源。
      // S6：srcMode:'displayOnly'（或缺 src）的纯显示轨不挂音频，不计入。
      const srcMode = (track as { srcMode?: unknown }).srcMode
      const src = (track as { src?: unknown }).src
      if (srcMode !== 'displayOnly' && typeof src === 'string' && src !== '') audibleSources += 1
    }
  }
  const audio = manifest.audio
  if (audio !== undefined) {
    if (audio.bgmUrl !== undefined) audibleSources += 1
    if (audio.voiceOverUrl !== undefined) audibleSources += 1
    if (Array.isArray(audio.voiceOver)) audibleSources += audio.voiceOver.length
    // 0A：sfx 也是出声源。**必须算** —— 否则「只有音效」的片会被判 none，
    // 画布角标显示"无声"，而实际有 7 个音效点（CV-334 踩过同类坑）。
    if (Array.isArray(audio.sfx)) audibleSources += audio.sfx.length
  }
  return { mutedVideoTracks, audibleSources }
}

/**
 * CV-360 · manifest **尾部截断**检测（独立纯函数，只在宿主工具入口调用）。
 *
 * 为什么不并进 `validateManifest`：它还被客户端校正路径复用
 * （`client/remotion-render.ts` 的「校正结果必须仍能通过校验，否则保留原样」），
 * 而 ffprobe 真值校正会合法地缩短 video 轨 ⇒ 共享语义下「缩水」可能是正常产物。
 * 截断检测只该拦**工具入口**那份用户声明的 manifest。
 *
 * 判据：`meta.durationInFrames` 应等于全部轨道的最大结束帧（工具说明的明文契约，
 * 字幕规则也要求末句卡到达总时长）。`maxEnd < 总时长` 时，成片尾部就是一段
 * 无内容的背景色 —— 真机上这正是「manifest 被截断后尾部轨道丢失」的症状
 * （CV-360 复盘：宿主校验只查超长不查缩水，截断的 manifest 照样放行烧掉一次渲染）。
 *
 * 结构不合法（缺 meta / 缺 tracks / 非正整数）时返回 null —— 那些由 `validateManifest` 报。
 */
export function manifestTruncationError(input: unknown): string | null {
  if (!isRecord(input)) return null
  const meta = input.meta
  if (!isRecord(meta)) return null
  const total = meta.durationInFrames
  if (typeof total !== 'number' || !Number.isFinite(total) || total <= 0 || !Array.isArray(input.tracks)) return null
  let maxEnd = 0
  for (const track of input.tracks) {
    if (!isRecord(track)) continue
    const start = track.startFrame
    const duration = track.durationInFrames
    if (typeof start === 'number' && Number.isFinite(start)
      && typeof duration === 'number' && Number.isFinite(duration)) {
      const end = start + duration
      if (end > maxEnd) maxEnd = end
    }
  }
  // maxEnd === 0 ⇒ 没有任何可判定的数字轨，结构问题交给 validateManifest。
  if (maxEnd === 0 || maxEnd >= total) return null
  return `manifest 尾部完整性校验失败：meta.durationInFrames(${total}) 大于全部轨道的最大结束帧(${maxEnd})`
    + `——最后 ${total - maxEnd} 帧没有任何轨道覆盖。两种可能：`
    + `① manifest 尾部轨道被截断（入参过大被截断的典型症状，最常见）；② 总时长多报。`
    + `请核对 tracks[] 是否完整后重传完整 manifest，不要原样重试；`
    + `若尾部空白确属有意（极少见），把 meta.durationInFrames 改成 ${maxEnd} 使其自洽。`
}

function validateTransitions(
  tracks: readonly unknown[],
  errors: string[],
  warnings: string[],
): void {
  const byId = new Map<string, Record<string, unknown>>()
  for (const track of tracks) {
    if (isRecord(track) && isNonEmptyString(track.id)) byId.set(track.id, track)
  }
  for (const track of tracks) {
    if (!isRecord(track) || track.type !== 'transition') continue
    const at = `transition ${String(track.id)}`
    const fromId = track.fromTrackId
    const toId = track.toTrackId
    if (!isNonEmptyString(fromId) || !isNonEmptyString(toId)) continue
    if (fromId === toId) {
      errors.push(`${at}: fromTrackId 与 toTrackId 不能相同`)
      continue
    }
    if (!byId.has(fromId) || !byId.has(toId)) {
      errors.push(`${at}: 引用了不存在的轨道（from=${fromId}, to=${toId}）`)
      continue
    }
    const from = byId.get(fromId)!
    const to = byId.get(toId)!
    const fromStart = from.startFrame
    const toStart = to.startFrame
    // 三期 W1-2：`startAfter` 轨在**归一化之前**没有数值 startFrame。
    // 不跳过的后果是实测过的：`undefined + n = NaN` ⇒ `overlapEnd > overlapStart` 为 false
    // ⇒ 落到「两轨完全不相交」分支，把一份完全合法的 manifest 直接拒收。
    // 真正的重叠判定发生在归一化之后的第二次校验（`render_composition` 正是这么排的）。
    if (typeof fromStart !== 'number' || !Number.isFinite(fromStart) ||
      typeof toStart !== 'number' || !Number.isFinite(toStart)) {
      continue
    }
    const fromEnd = fromStart + (from.durationInFrames as number)
    const toEnd = toStart + (to.durationInFrames as number)
    const overlapStart = Math.max(fromStart, toStart)
    const overlapEnd = Math.min(fromEnd, toEnd)
    if (overlapEnd > overlapStart) {
      const tStart = track.startFrame as number
      const tEnd = tStart + (track.durationInFrames as number)
      if (tEnd <= overlapStart || tStart >= overlapEnd) {
        warnings.push(`${at}: 转场窗口 [${tStart}, ${tEnd}) 不在两轨重叠区 [${overlapStart}, ${overlapEnd})，过渡可能不可见`)
      }
      continue
    }
    if (fromEnd === toStart || toEnd === fromStart) {
      warnings.push(`${at}: from/to 两轨首尾相接无重叠，转场退化为硬切`)
    } else {
      errors.push(`${at}: from/to 两轨完全不相交，转场无意义`)
    }
  }
}

function validateAssetRefField(value: unknown, label: string, errors: string[]): void {
  if (value === undefined) return
  if (!isNonEmptyString(value) || !isAllowedManifestAssetRef(value)) {
    errors.push(`${label} 必须是 /canvas-studio/assets/ 同源 URL 或本地绝对路径`)
  }
}

function validateUnitInterval(value: unknown, label: string, errors: string[]): void {
  if (value === undefined) return
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    errors.push(`${label} 必须是 0–1 的数值`)
  }
}

/**
 * 宿主侧派生音轨构成（纯函数，落节点前调用；skill/LLM 不产出此值）。
 *
 * S2b 起**改走统一模型**：manifest → `timelineFromManifestAudio`（audio-compose.ts，
 * 与 compose 装配路径的适配器同层）→ `compositionFromTimeline`（同一个派生实现）。
 * 派生结果与旧三布尔口径逐值一致：
 *
 * | 原生声 | BGM | 旁白 | 结论 |
 * |---|---|---|---|
 * | ✓ |   |   | `native` |
 * | ✓ | ✓ |   | `native+bgm` |
 * | ✓ |   | ✓ | `native+voiceOver` |
 * | ✓ | ✓ | ✓ | `native+bgm+voiceOver` |
 * |   | ✓ |   | `bgm` |
 * |   |   | ✓ | `voiceOver` |
 * |   | ✓ | ✓ | `bgm+voiceOver` |
 * |   |   |   | `none` |
 */
export function deriveAudioComposition(manifest: CompositionManifest): StudioAudioComposition {
  return compositionFromTimeline(timelineFromManifestAudio(manifest))
}

/**
 * O-10：是否带旁白（单轨 `voiceOverUrl` 或多轨 `voiceOver[]` 任一非空）。
 *
 * 单独抽出来是因为三个消费方（音轨构成、幻灯片风险评分、工具结果文案）都要同一个
 * 结论；散写三份 `voiceOverUrl !== undefined` 必然在加多轨那天漏一处。
 */
export function hasVoiceOverAudio(audio: ManifestAudio | undefined): boolean {
  if (audio === undefined) return false
  if (isNonEmptyString(audio.voiceOverUrl)) return true
  return Array.isArray(audio.voiceOver) && audio.voiceOver.some((clip) => isNonEmptyString(clip.src))
}

/**
 * 三布尔 → 8 值音轨构成的**兼容包装**（CV-334 · D6 引入；S1 起分类实现迁往
 * `src/audio-timeline.ts` 的 `compositionFromPresence` —— 时间轴成为唯一事实源后，
 * 三布尔是它的退化入参，保留本签名让既有调用点/老单测不动）。
 *
 * 为什么单独抽出来：`compose_video`（ffmpeg 拼接路径）与 `render_composition`
 * （manifest 路径）都要报「音轨构成」，而角标文案与工具结果必须说同一句话 ——
 * 两份 if 链一旦分叉，模型读到的和用户看到的就会不一致（这正是 D6 的原始症状）。
 * 两条路径都经它（或它指向的唯一实现），判定只有一处。
 */
export function audioCompositionFrom(input: {
  hasNative: boolean
  hasBgm: boolean
  hasVoiceOver: boolean
}): StudioAudioComposition {
  return compositionFromPresence(input)
}

/**
 * 收集 Manifest 引用的素材画布节点 id（用于 `appendComposedVideoNode` 的血缘 `sourceIds`）。
 *
 * B1 契约约定：`video` / `image` 轨的 `id` 即素材画布节点 id（见 `BaseTrack.id`），
 * 按轨道顺序去重返回；纯呈现轨（`textCard` / `shape` / `transition`）不参与血缘。
 * 音频（`audio.bgmUrl` / `voiceOverUrl`）只有 URL、无节点 id，故不并入。
 */
export function collectManifestSourceIds(manifest: CompositionManifest): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  // S1-B：容器子轨的素材 id 同样进血缘（子轨素材是真实渲染、真实占坑的）。
  for (const track of flattenTracksDeep(manifest.tracks)) {
    if (track.type !== 'video' && track.type !== 'image') continue
    if (seen.has(track.id)) continue
    seen.add(track.id)
    ids.push(track.id)
  }
  return ids
}
