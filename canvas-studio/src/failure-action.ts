/**
 * CV-505 P0-3：失败 → 用户动作的**唯一码表**（纯函数，Host / 浏览器同构）。
 *
 * ## 为什么单独一个模块
 *
 * 「同一个错误码，画布红卡给一个动作、轮末动作条给另一个动作」是本批要还的债
 * （方案 §7 硬约束 3：`retryActionFor` 与 `turnNoticeActions` 共用码表，不允许
 * 出现第三套映射）。改造前有两套：`turn-notice.ts` 里三组硬编码集合，画布侧只有
 * 一句文案启发式。两边各自演化，`CS-BILL-002` 就漏成了「引导去充值却写着点重试」。
 *
 * 所以码表的家在这里：`canvas-actions.retryActionFor`（节点级）与
 * `turn-notice.turnNoticeActions`（轮末级）都从这里取集合与单一码判定，
 * 谁都不许再写第二份 `if (code === 'CS-...')`。
 *
 * ## 判据优先级（D1）
 *
 * 1. **显式码表**（`ACTION_BY_CODE`）：处置与 `recoveryHint` 语义一致，与文案无关；
 * 2. 未登记码兜底：只读注册表里的 `uiKind === 'terminal'` —— 终态失败不给重试
 *    （重试必然复发，那个按钮在骗人），其余一律 `retry`；
 * 3. **无码 / 未知码 → `retry`**：fail-open 不缩窄（方案 §2.4「保留重试」）。
 *    **绝不允许落到 `none`** —— 用户手里的红卡至少要有一个说得通的出口。
 *
 * 注意 `uiKind` **只作终态兜底**，不用来一刀切（D1 已否掉「terminal ⇒ 一律不给
 * 重试」）：`CS-GEN-211` 是 terminal 但普通重试成立，`CS-GEN-212` 是 terminal
 * 但「换参数后重试」成立 —— 这两条只能靠显式码表分档。
 */
import { classifyStudioFailure } from './error-kind.js'

/**
 * 用户能动的手（节点级 / 轮末级共用的动作词汇表）。
 *
 * - `retry`：同参数重放（只对**真能重放**的节点成立，见 `canvas-actions.retryActionFor`）；
 * - `retry-with-cost`：先改参数再重放，会再扣一次积分（D4 只改文案，不做确认框）；
 * - `settings`：打开设置页补齐配置（供应商 Key / 基址）；
 * - `billing`：打开订阅与积分页；
 * - `library`：打开素材库补齐参考素材；
 * - `ask-agent`：让 AI 接着处理（引用节点到对话），**不是**再点一次同样的按钮；
 * - `none`：此刻不该给任何动作（生成中 / 无可行动作）。
 */
export type FailureAction = 'retry' | 'retry-with-cost' | 'settings' | 'billing' | 'library' | 'ask-agent' | 'none'

/**
 * 显式码表。新增码只准加在这里 —— 这张表就是「码 → 动作」的唯一事实源。
 *
 * 每条都能对应到 `errors/catalog.ts` 里已声明的元数据与 `recoveryHint`；填表前
 * 先读那条 `recoveryHint`，动作与它不一致就是把用户往错的方向推。
 */
const ACTION_BY_CODE: Readonly<Record<string, FailureAction>> = {
  // ── 执行期失败：重放确实可能成功 ──────────────────────────────────────────
  'CS-GEN-206': 'retry',
  // ── 终态三档（D1）：按码分，不按 uiKind 一刀切 ────────────────────────────
  // 210 是服务端归档失败，重生成会再扣一次积分 ⇒ 不点重试，交给 AI 判断怎么处理。
  'CS-GEN-210': 'ask-agent',
  // 211 是结果过期，产物没了但参数没问题 ⇒ 普通重试成立。
  'CS-GEN-211': 'retry',
  // 212 是后端自己放弃的任务（超时 / 过载）⇒ 必须换参数（减参考图 / 降时长）再试。
  'CS-GEN-212': 'retry-with-cost',
  // ── 余额 / 订阅：去账单页，原样重试必然再失败 ───────────────────────────────
  'CS-BILL-001': 'billing',
  'CS-BILL-002': 'billing',
  // ── 配置缺失：去设置页。执行期缺 Key（001）留红卡；派发前的 011/012 会撤卡 ──
  'CS-PROV-001': 'settings',
  'CS-PROV-011': 'settings',
  'CS-PROV-012': 'settings',
  // ── 不可重放 / 重试前置检查失败：让 AI 重新规划，而不是再点一次同样的按钮 ──
  'CS-NODE-001': 'ask-agent',
  // ── 素材缺失：去素材库补齐（与 turn-notice 原先那 7 条同源） ────────────────
  'CS-USER-001': 'library',
  'CS-REF-001': 'library',
  'CS-REF-003': 'library',
  'CS-REF-004': 'library',
  'CS-LIB-001': 'library',
  'CS-LIB-002': 'library',
  'CS-LIB-003': 'library',
}

/**
 * 登录失效。**不在**上面那张表里：它既不是节点动作也不是轮末动作的一种
 * —— `asset-capture` 第二道闸会把占位撤掉并弹登录窗（`CS-AUTH-001` 从不留在
 * 红卡上），轮末动作条则用它出「重新登录」。
 */
export const AUTH_CODES: ReadonlySet<string> = new Set(['CS-AUTH-001'])

/** 从显式码表按动作反查集合（集合与表同源，不另抄一份清单）。 */
function codesFor(action: FailureAction): ReadonlySet<string> {
  return new Set(Object.keys(ACTION_BY_CODE).filter((code) => ACTION_BY_CODE[code] === action))
}

/** 余额 / 订阅不足（轮末动作条 → 「查看积分 / 订阅」）。 */
export const BILL_CODES: ReadonlySet<string> = codesFor('billing')
/** 配置缺失（轮末动作条 → 「打开设置」）。 */
export const SETTINGS_CODES: ReadonlySet<string> = codesFor('settings')
/** 参考素材缺失（轮末动作条 → 「打开素材库」）。 */
export const MATERIAL_CODES: ReadonlySet<string> = codesFor('library')
/** 终态里「只能让 AI 处理」的码（节点红卡不给重试）。 */
export const ASK_AGENT_CODES: ReadonlySet<string> = codesFor('ask-agent')
/** 重放会再扣费、需先改参数的码（D4 文案「会计费」）。 */
export const COST_RETRY_CODES: ReadonlySet<string> = codesFor('retry-with-cost')

/**
 * 一个错误码该给什么动作。
 *
 * @param code - 结构化错误码（`node.errorCode` / `StudioApiError.code`；可为空）
 * @param message - 展示文案，仅在无码 / 未登记码时用于 `uiKind` 兜底判定
 *
 * 有码就只读码（下游不再靠字符串猜 —— `error-system` §6-1）。无码或未登记的码
 * 只问一件事：注册表说它是终态吗？是 ⇒ `ask-agent`；不是 ⇒ `retry`（fail-open）。
 */
export function failureActionOf(
  code: string | null | undefined,
  message?: string | null,
): FailureAction {
  if (typeof code === 'string') {
    const explicit = ACTION_BY_CODE[code]
    if (explicit !== undefined) return explicit
  }
  return classifyStudioFailure(code, message) === 'terminal' ? 'ask-agent' : 'retry'
}

/** 这个动作是不是「点一下就会跑一次生成」（用来决定要不要挂重试按钮 / 计费文案）。 */
export function isRetryAction(action: FailureAction): action is 'retry' | 'retry-with-cost' {
  return action === 'retry' || action === 'retry-with-cost'
}

/**
 * 重试类动作的文案（D4：**只改文案、不做二次确认**）。
 *
 * 三个入口（头部徽章 / 右键菜单 / 就近工具条）文案不同但语义必须一致，所以措辞
 * 也收在一处：`CS-GEN-212` 的「会计费」这件事只在这张表里写一次，改口径不会
 * 出现「徽章说了、菜单没说」。**成本提示是唯一的防线**（D4 明确不加确认框）。
 */
export type RetryActionKind = 'retry' | 'retry-with-cost'

export const RETRY_ACTION_COPY: Readonly<Record<RetryActionKind, {
  /** 头部徽章（渲染成「生成失败 · ……」）。 */
  readonly badge: string
  /** 右键菜单项。 */
  readonly menu: string
  /** 就近工具条按钮。 */
  readonly bar: string
  /** 悬停说明。 */
  readonly title: string
}>> = {
  retry: {
    badge: '点击重试',
    menu: '重试（同参数重新生成）',
    bar: '重试',
    title: '点击重试（同参数重新生成）',
  },
  'retry-with-cost': {
    badge: '换参数后重试（会计费）',
    menu: '换参数后重试（会计费）',
    bar: '换参数后重试（会计费）',
    title: '换参数后重试：同参数重放会再扣一次积分，建议先调小参考图数量 / 时长',
  },
}

/** 重试动作文案的字典 key（`studio.ui`）—— UI 按当前语言渲染。 */
export type RetryActionCopyKey =
  | 'retryBadge' | 'retryMenu' | 'retryBar' | 'retryTitle'
  | 'retryCostBadge' | 'retryCostMenu' | 'retryCostBar' | 'retryCostTitle'

export const RETRY_ACTION_KEYS: Readonly<Record<RetryActionKind, {
  readonly badge: RetryActionCopyKey
  readonly menu: RetryActionCopyKey
  readonly bar: RetryActionCopyKey
  readonly title: RetryActionCopyKey
}>> = {
  retry: { badge: 'retryBadge', menu: 'retryMenu', bar: 'retryBar', title: 'retryTitle' },
  'retry-with-cost': {
    badge: 'retryCostBadge',
    menu: 'retryCostMenu',
    bar: 'retryCostBar',
    title: 'retryCostTitle',
  },
}
