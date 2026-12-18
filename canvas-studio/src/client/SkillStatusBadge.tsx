/**
 * CV-332：用户 skill 的「生效状态」呈现。
 *
 * ## 为什么单独一个组件
 *
 * 用户上传后最常问的是「**我传了为什么没用**」。这句问话背后有三种完全不同的成因，
 * 处置也完全不同：
 *
 * | 现象 | 真因 | 用户该做什么 |
 * |---|---|---|
 * | 已生效 | — | 没事 |
 * | 未装载 | 模型能看到，但不一定会用 | 点「装载」 |
 * | 有冲突 | 同名条目赢了它 | 改 `frontmatter.name` 重传 |
 * | 扫描中 | 上游发现还没跑完（≤300ms） | **等**（不是失败） |
 * | 未进列表 | frontmatter 被上游丢弃 | 查导入时的提示 |
 *
 * 前四种里任何一种被含糊成一句「未生效」，用户就只能在三种错的方向里瞎试。
 * 所以这里的判据**全部来自 Host**（`SkillListItem.status` / `catalogState`），
 * 组件只负责翻译成人话 —— 前端不重算规则，否则两处判定必然漂移。
 *
 * ## ⚠️「扫描中」不是失败
 *
 * 落盘完成 ≠ 立即可见：上游 Chokidar 需要 ≤ ~300ms 才更新 catalog。此时
 * `snapshot()` 返回 `complete: false`（**发现未完成**，上游注释原文：incomplete
 * observations are never cached）。把这一态显示成红字 = 每次导入都先闪一次假失败。
 *
 * ## CV-533：卡片角标不再显示「未装载」
 *
 * 卡片上的角标只有标记 + 三个字、没有解释正文。「⚠️ 未装载」的真实含义是
 * 「模型能看到它，但**本项目还没装载**，点「使用」即可」—— 而用户在卡片上
 * 读到的就是「技能没生效」，2026-12-18 真机反馈原话：「容易让用户不好理解」。
 *
 * 所以**卡片（compact）藏掉这一态**，其余四态照旧：
 *
 * - 「有冲突」必须留着（不显示 = 用户永远不知道自己被顶掉了）；
 * - 「扫描中」必须留着（不显示 = 导入后的短暂窗口看起来像「什么都没发生」）；
 * - 「已生效」留着（好消息）；
 * - 「未进列表」留着（真失败，红字提示去改 frontmatter）。
 *
 * **详情卡不藏**：那里有完整解释正文，是回答「我传了为什么没用」的地方；
 * 藏掉反而把问题重新变成谜。
 */
import type { ReactElement } from 'react'
import type { SkillListItem } from '../contracts/skill.js'
import { RichText, plainText } from './rich-text.js'
import { useStudioUi, type StudioUiTranslate } from './studio-locale.js'

export interface SkillStatusBadgeProps {
  readonly item: SkillListItem
  /** 紧凑模式（卡片上用，只出一个小标）；缺省是详情卡里的完整条。 */
  readonly compact?: boolean
}

/**
 * 角标的五种形态 —— **判定唯一实现**。
 *
 * 标签、样式类、卡片可见性都从这里派生，避免三处各判一次、判出三种结果。
 * 顺序即优先级（与 Host 侧 `catalogState` / `status` 的语义一致）：
 * 扫描中 → 未进列表 → 有冲突 → 已生效 → 未装载。
 */
export type SkillStatusKind = 'scanning' | 'missing' | 'conflict' | 'active' | 'unloaded'

/** 判定一条用户技能的角标形态。 */
export function classifyStatus(item: SkillListItem): SkillStatusKind {
  // ① 上游扫描未完成：**优先于一切**，此时 status 不可信（catalog 还没跑完）。
  if (item.catalogState === 'unknown') return 'scanning'
  // ② complete 却是 missing：上游确实没接它 —— 多半 frontmatter 不合法被整条丢弃。
  if (item.catalogState === 'missing') return 'missing'
  // ③ 同名但赢家不是它。
  if (item.status === 'conflict') return 'conflict'
  // ④ 已装载进本项目。
  if (item.status === 'active') return 'active'
  // ⑤ 在目录里、但本项目没装载。
  return 'unloaded'
}

/** 角标的展示三要素（标记 / 短标签 / 解释）。 */
interface StatusView {
  readonly mark: string
  readonly label: string
  readonly detail: string
}

/**
 * 形态 → 展示三要素。
 *
 * 用 `Record` 而不是 `switch`：联合类型新增一个形态时，这张表**编译不过**，
 * 不会被一个 `default` 悄悄兜成另一种文案。
 */
const VIEWS: Record<SkillStatusKind, (item: SkillListItem, t: StudioUiTranslate) => StatusView> = {
  scanning: (_item, t) => ({
    mark: '…',
    label: t('skillStatusScanning'),
    detail: t('skillStatusScanningDetail'),
  }),
  missing: (_item, t) => ({
    mark: '⛔',
    label: t('skillStatusMissing'),
    detail: t('skillStatusMissingDetail'),
  }),
  conflict: (item, t) => ({
    mark: '⛔',
    label: t('skillStatusConflict'),
    // 点名赢家（没有就只说「同名条目」）—— 用户要知道该改哪个 `name`。
    detail: t('skillStatusConflictDetail', {
      conflict: item.conflictWith ?? t('skillStatusConflictSameName'),
    }),
  }),
  active: (_item, t) => ({
    mark: '✓',
    label: t('skillStatusActive'),
    detail: t('skillStatusActiveDetail'),
  }),
  unloaded: (_item, t) => ({
    mark: '⚠️',
    label: t('skillStatusUnloaded'),
    detail: t('skillStatusUnloadedDetail'),
  }),
}

/**
 * 状态标记的样式类（与短标签同一套判定，不重复计算规则）。
 *
 * 同样用 `Record`：形态与样式一一对应，加形态时这张表也会编译不过。
 */
const CLASS_NAMES: Record<SkillStatusKind, string> = {
  scanning: 'isPending',
  missing: 'isBad',
  conflict: 'isBad',
  active: 'isGood',
  unloaded: 'isWarn',
}

/** 状态标记的样式类（给外部用；判定与本组件同源）。 */
export function statusClassName(item: SkillListItem): string {
  return CLASS_NAMES[classifyStatus(item)]
}

/**
 * 紧凑模式（卡片角标）下**藏掉**的形态。
 *
 * CV-533：只藏「未装载」—— 它的正文解释在卡片上放不下，孤零零一个 ⚠️ 会被
 * 读成「技能没生效」。其余四态各自都有明确含义与处置动作（见文件头注释），
 * 藏掉它们等于把问题重新变成谜。
 */
export function hiddenOnCard(kind: SkillStatusKind): boolean {
  return kind === 'unloaded'
}

/** 生效状态条（详情卡 + 卡片角标共用同一份判据）。 */
export function SkillStatusBadge(props: SkillStatusBadgeProps): ReactElement | null {
  const { item, compact } = props
  const { t } = useStudioUi()
  const kind = classifyStatus(item)
  // CV-533：卡片上不渲染「未装载」。
  if (compact === true && hiddenOnCard(kind)) return null
  const view = VIEWS[kind](item, t)
  const className = `csSkillStatus ${CLASS_NAMES[kind]}`
  if (compact === true) {
    // 紧凑模式放不下正文，`detail` 只能进 `title` —— 属性值是纯字符串，
    // 标记在那里不会被渲染，所以要先还原成纯文本（否则提示里是一串反引号）。
    return (
      <span className={className} title={plainText(view.detail)}>
        {view.mark} {view.label}
      </span>
    )
  }
  return (
    <div className={`${className} csSkillStatusFull`}>
      <span className="csSkillStatusLabel">{view.mark} {view.label}</span>
      <span className="csSkillStatusDetail"><RichText text={view.detail} /></span>
    </div>
  )
}
