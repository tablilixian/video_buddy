/**
 * REQ-028：首页 Agent 项目创建框的**规格草稿域**（纯数据 + 纯函数，无 React）。
 *
 * 放在 src/ 根而不是 client/ 里，有两个原因：
 * 1. 它要被**两侧**同时消费 —— client 组件（LobbySpecRow 弹出框）读写草稿，
 *    发送拦截分支（index.ts 的 lobby 认领）在组件树之外读同一份去 buildLobbyPlan；
 *    放 client/ 会让 Host 侧的 node:test 只能靠读源码文本守卫（lobby-stash 同款
 *    妥协），而这里的分辨率展示 ↔ 真值映射是拍板钉死的口径（2026-10-27 起
 *    展示名与内部键同名：720P = `720p`），值得一条**真 import** 的测试
 *    （tests/lobby-spec.test.mjs 从 lib/ 直连本模块）。
 * 2. 纯 TS 无依赖（VideoResolution 只 import type），client 打包时被 tsdown
 *    内联进 client.js，Host 侧走 lib/lobby-spec.js，一份实现两处消费。
 *
 * ## 演示口径（2026-10-06 拍板，1:1 复刻 video-agent-inputbox.html）
 *
 * - 分辨率**展示**跟演示：480P / 720P / 1080P（倍数 0.4× / 推荐 / 2.0×）；
 *   2026-10-27 起**内部真值键与显示名同形**（`480p` / `720p` / `1080p`），
 *   表本身收口到 `resolution-tiers.ts`，本模块只再导出 —— 改造前那层
 *   「720P ↔ 736p」翻译正是「界面说 720P、出图 1280×736」的歧义来源。
 * - 模型三选：MiniMax H3（推荐）/ SeedDance 2.0 / SeedDance 2.5。目前视频生成
 *   路由只有 H3（REQ-025 的路由决策点），SeedDance 是预留位 —— 选中值只活在本
 *   草稿里，**不落 plan**（StudioProjectPlan 无此字段，路由消费属后续 CV）。
 * - 画幅只有 16:9 / 9:16 两档（演示的合并入口没有 1:1 与「不锁定」画幅）；
 *   1:1 仅图片工具支持的提示随选项一起退出首页入口。
 * - 时长三态互不锁定：预设（10/15/30/60） / 自定义（1–600 键入，落 plan 时
 *   仍受 MAX_TARGET_DURATION=300 夹取 —— 5 分钟分镜预算是既有约束，演示的 600
 *   不跟进）/ 不锁定（AI 确定）。
 */

import type { VideoResolution } from './providers/types.js'
import type { StudioPlanAspectRatio, StudioProjectPlan, StudioWorkflowMode } from './contracts/project.js'
import { MAX_TARGET_DURATION } from './contracts/project.js'
import { DEFAULT_LOBBY_RESOLUTION, resolutionDisplay } from './resolution-display.js'

/* ------------------------------------------------------------------ *
 * 分辨率：展示口径 ↔ 真值档位
 * ------------------------------------------------------------------ *
 * REQ-029（CV-281 Step 4）：表与函数**上提至 `resolution-display.ts`**（节点输入框卡
 * 与首页同源消费，防两处映射漂移）；此处再导出保持既有 import 面与守卫不变。
 */

export { DEFAULT_LOBBY_RESOLUTION, RESOLUTION_DISPLAY, resolutionDisplay, type ResolutionDisplay } from './resolution-display.js'

/* ------------------------------------------------------------------ *
 * 画幅：演示的两档大卡
 * ------------------------------------------------------------------ */

/** 首页画幅取值（演示合并入口上段的两张比例卡；1:1 / 不锁定不在首页入口里）。 */
export type LobbyAspect = Extract<StudioPlanAspectRatio, '16:9' | '9:16'>

/** 画幅副行文案的字典 key（展示真值在 studio.ui 字典）。 */
export type LobbyAspectLabelKey = 'lobbyAspectLandscape' | 'lobbyAspectPortrait'

/** 画幅候选（value 即 plan 字段值；labelKey 是大卡副行）。 */
export const LOBBY_ASPECTS: readonly { value: LobbyAspect; labelKey: LobbyAspectLabelKey }[] = [
  { value: '16:9', labelKey: 'lobbyAspectLandscape' },
  { value: '9:16', labelKey: 'lobbyAspectPortrait' },
]

/* ------------------------------------------------------------------ *
 * 模型三选
 * ------------------------------------------------------------------ */

/** 首页可选的生成模型 id（稳定机器名；展示名走 label）。'h3' 刻意不用
 * 「厂商名 + 型号」拼机器名 —— 那串拼写是 skills 守卫的上游禁用名（见
 * skills-single-source.test.mjs 的 FORBIDDEN 表），家族短名即可消歧。 */
export type LobbyModelId = 'h3' | 'seeddance-2.0' | 'seeddance-2.5'

export interface LobbyModelOption {
  readonly id: LobbyModelId
  readonly label: string
  /** 菜单右侧 meta 的字典 key；推荐档才有，其余省略。 */
  readonly metaKey?: 'lobbyModelRecommended'
}

/** 模型三选（演示顺序与 meta 逐字对齐；meta 展示真值在 studio.ui 字典）。 */
export const LOBBY_MODELS: readonly LobbyModelOption[] = [
  { id: 'h3', label: 'MiniMax H3', metaKey: 'lobbyModelRecommended' },
  { id: 'seeddance-2.0', label: 'SeedDance 2.0' },
  { id: 'seeddance-2.5', label: 'SeedDance 2.5' },
]

export const DEFAULT_LOBBY_MODEL: LobbyModelId = 'h3'

/** 模型 id → 展示名（未知 id 回落默认，防脏数据把 chip 渲染成 undefined）。 */
export function lobbyModelLabel(id: string | undefined): string {
  return LOBBY_MODELS.find((model) => model.id === id)?.label
    ?? (LOBBY_MODELS.find((model) => model.id === DEFAULT_LOBBY_MODEL)?.label as string)
}

/* ------------------------------------------------------------------ *
 * 时长三态（预设 / 自定义 / 不锁定，互不锁定）
 * ------------------------------------------------------------------ */

/** 时长预设档位（演示 10/15/30/60；原 15/30/60 基础上补 10s 短档）。 */
export const LOBBY_DURATION_PRESETS: readonly number[] = [10, 15, 30, 60]

/** 时长的「自定义」哨兵值（选中后该行才激活数字输入框）。 */
export const LOBBY_DURATION_CUSTOM = 'custom'

/** 自定义秒数下限（演示 1–600；上限仍受 MAX_TARGET_DURATION 夹取）。 */
export const MIN_LOBBY_DURATION = 1

/* ------------------------------------------------------------------ *
 * 草稿类型
 * ------------------------------------------------------------------ */

/**
 * 首页输入框的规格草稿（store.lobbySpec）。
 *
 * 与 v1.3 的 ProjectSpecDraft 相比的三处形状变化（REQ-028 重塑）：
 * - `aspect` 收窄为 `'16:9' | '9:16'`（合并入口常显真值，不再有「不锁定画幅」）；
 * - 新增 `resolution`（真值档位，常显）与 `model`（三选，暂不落 plan）；
 * - 时长仍走 `duration`（`''` = 不锁定）+ `durationCustom` 两字段，语义不变。
 */
export interface LobbySpecDraft {
  /** 画幅（合并入口上段两卡之一；常显真值，无空串档）。 */
  readonly aspect: LobbyAspect
  /** 输出**视频**清晰度档位（真值；chip 展示名经 resolutionDisplay 映射）。图片不受它影响。 */
  readonly resolution: VideoResolution
  /** 目标时长：`''` = 不锁定、数字串 = 秒、`'custom'` = 读 durationCustom。 */
  readonly duration: string
  /** duration === 'custom' 时的秒数草稿（未填 / 非法则该项被丢弃）。 */
  readonly durationCustom: string
  readonly mode: StudioWorkflowMode
  /** 生成模型（三选；路由消费属后续 CV，暂不落 plan）。 */
  readonly model: LobbyModelId
  /**
   * 用户是否动过执行模式。false 时首页规格行挂载会按设置页「默认执行模式」
   * 对齐一次（CV-196 口径）；动过就不再覆盖用户的选择。
   */
  readonly modeDirty?: boolean
  /**
   * 用户是否**显式选过**视频清晰度（与 `modeDirty` 同一套口径：false 时首页挂载会按
   * 设置页「视频默认分辨率」对齐一次）。
   *
   * 它同时决定 `buildLobbyPlan` 要不要写 `plan.videoResolution` —— 没选过就不写，
   * 让缺省链（设置页 → 出厂 480P）自己生效；写死等于顶掉用户的设置页偏好。
   */
  readonly resolutionDirty?: boolean
}

/** 首页草稿默认值（演示的初始态：16:9 · 720P · 15s · MiniMax H3 · 自动执行）。 */
export function defaultLobbySpec(mode: StudioWorkflowMode): LobbySpecDraft {
  return {
    aspect: '16:9',
    resolution: DEFAULT_LOBBY_RESOLUTION,
    duration: '15',
    durationCustom: '',
    mode,
    model: DEFAULT_LOBBY_MODEL,
  }
}

/* ------------------------------------------------------------------ *
 * 组装与读数
 * ------------------------------------------------------------------ */

/**
 * 把草稿组装成项目预置规格（lobby 认领分支 → createStudioProjectClaimDir）。
 *
 * 画幅**恒写**（草稿没有空串档）；自定义秒数非法（非数字 / 低于下限）时该项被丢弃
 * 而不是让创建失败 —— 规格是伴随参数，不该拦住开工。超上限仍按 MAX_TARGET_DURATION
 * 夹取（contracts 的既有纪律，演示的 600 不改变分镜预算）。
 *
 * 2026-10-27：清晰度**只在用户显式选过时才落 plan**（`plan.videoResolution`）。
 *
 * 为什么不是恒写：视频出厂默认是 480P、设置页还有一个「视频默认分辨率」，而
 * plan 的优先级高于设置页。恒写等于「永远都有选择」—— 首页默认档会顶掉用户
 * 在设置页的偏好，「没选就用 480P」这条永远走不到。所以未动过（`resolutionDirty`
 * 不为 true）就**不写该键**，让缺省链（设置页 → 出厂）自己生效。
 *
 * **只作用于视频**：图片档位不进 plan（见 `StudioProjectPlan.videoResolution`
 * 的注释）。模型（`spec.model`）也不落 plan：SeedDance 两档是路由预留位。
 */
export function buildLobbyPlan(spec: LobbySpecDraft): StudioProjectPlan | undefined {
  const plan: StudioProjectPlan = {}
  plan.aspectRatio = spec.aspect
  if (spec.resolutionDirty === true) plan.videoResolution = spec.resolution
  const seconds = Number.parseInt(spec.duration === LOBBY_DURATION_CUSTOM ? spec.durationCustom : spec.duration, 10)
  if (Number.isFinite(seconds) && seconds > 0) plan.targetDuration = Math.min(MAX_TARGET_DURATION, seconds)
  return plan
}

/**
 * 时长 chip 的收起态读数（三态随动，演示逐字口径）：
 * 预设 → `15s`；自定义 → `45s`（秒数未填时只写「自定义」）；不锁定 → `不锁定`。
 *
 * 自定义态**不写「自定义」前缀**：chip 文字牵一发而动全身 ——「自定义 300s」
 * 比「15s」长一倍，会把整条工具行的 chip 组挤到换行（宿主 .row flex-wrap）。
 * 自定义语义改由 chip 的无障碍标签承载（`LobbySpecRow` 的 chipLabel 补「自定义」），
 * chip 可见读数只留纯秒数，与预设档等宽。空态仍写「自定义」—— 没有秒数可显示，
 * 这正是它区别于预设的地方，且三字不撑宽。
 */
export type LobbyDurationChip =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'key'; readonly key: 'lobbyDurationChipUnlocked' | 'lobbyDurationChipCustom' }

/** 时长 chip 的展示模型：数字读数直接给文本，空态/未填秒数交给字典 key。 */
export function durationChipOf(spec: Pick<LobbySpecDraft, 'duration' | 'durationCustom'>): LobbyDurationChip {
  if (spec.duration === '') return { kind: 'key', key: 'lobbyDurationChipUnlocked' }
  if (spec.duration === LOBBY_DURATION_CUSTOM) {
    const seconds = Number.parseInt(spec.durationCustom, 10)
    return Number.isFinite(seconds) && seconds > 0
      ? { kind: 'text', text: `${String(seconds)}s` }
      : { kind: 'key', key: 'lobbyDurationChipCustom' }
  }
  return { kind: 'text', text: `${spec.duration}s` }
}

/**
 * 画幅·清晰度 chip 的收起态读数（统一为 `16:9 · 480P`）——
 * 不写「默认」前缀：它比纯档位多两个中文字，把比率 chip 从 66px 撑到 94px，
 * 是工具行换行的第二大来源（第一是时长「不锁定」）。且 i18n 下 `Default`
 * 比中文更宽，留着等于给翻译后埋雷。
 *
 * 去掉后「跟随默认」与「显式选同一档」在 chip 上读数相同 —— 两者出片结果本就
 * 一致，唯一区别（设置页默认值变了是否跟随）由面板里
 * 「跟随默认 · 480P / 设置页」那行的选中态承载，点开即可确认。
 */
export function formatChipLabel(spec: Pick<LobbySpecDraft, 'aspect' | 'resolution' | 'resolutionDirty'>): string {
  return `${spec.aspect} · ${resolutionDisplay(spec.resolution).label}`
}

/* ------------------------------------------------------------------ *
 * 执行模式：演示命名与诚实脚注
 * ------------------------------------------------------------------ */

/**
 * 首页执行模式的展示口径。
 *
 * 演示把两项命名为「自动执行 / 询问执行」（绿点 / 琥珀点读模式），与画布顶部分段
 * 的「放手跑 / 逐步确认」（ModeSwitch 的 MODE_COPY）是**同一对模式**的两个名字：
 * `auto` / `confirm` 字段值与认领链路完全不变，只有首页这张脸按演示呈现。
 *
 * 脚注与 hover 气泡**刻意没有照抄**演示的「先出分镜表，确认后才渲染」—— 那句
 * 描述的是 REQ-022 两阶段语义（仅设计、未立项）；今天的 `auto` 是「不再询问，
 * 直接跑到成片」，照抄等于把没做的功能说成已有。文案取自 MODE_COPY.switchTo
 * 的同源语义，等 REQ-022 立项后再对齐演示原句。
 */
export type LobbyModeCopyKeys = {
  /** chip 主文案的字典 key（演示菜单只写模式名，不带副标题）。 */
  readonly name: 'lobbyModeAutoName' | 'lobbyModeConfirmName'
  /** hover 气泡 reason 的字典 key。 */
  readonly reason: 'lobbyModeAutoReason' | 'lobbyModeConfirmReason'
  /** 面板底部脚注的字典 key（差异写脚注，不写进菜单行）。 */
  readonly foot: 'lobbyModeAutoFoot' | 'lobbyModeConfirmFoot'
}

export const LOBBY_MODE_COPY_KEYS: Readonly<Record<StudioWorkflowMode, LobbyModeCopyKeys>> = {
  auto: {
    name: 'lobbyModeAutoName',
    reason: 'lobbyModeAutoReason',
    foot: 'lobbyModeAutoFoot',
  },
  confirm: {
    name: 'lobbyModeConfirmName',
    reason: 'lobbyModeConfirmReason',
    foot: 'lobbyModeConfirmFoot',
  },
}
