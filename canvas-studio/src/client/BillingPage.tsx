/**
 * 订阅与积分全屏页（方案 P3 / `订阅与积分接入方案-20261102.md` §4）。
 *
 * 形态沿用资产库全屏页（`.csLibOverlay` 那套）：盖住三栏、显式关闭、Esc 可退。
 * 不塞进设置弹窗的原因很实际 —— 套餐墙需要横向空间，500px 的弹窗只能把它压成
 * 一行残废卡片。
 *
 * 这个组件**不自己发请求**：数据与动作全部来自 `billing-store`（由 StudioFrame
 * 传入）。理由与 `CreditsCard` 一致 —— 同一份状态被「左栏余额卡」「用户菜单」
 * 「这个页面」三处读，各自持有一份必然漂移。
 *
 * 2026-12-11 全页复刻交互稿 `docs/ui-billing-redesign-2026-12-11.html`：
 * - **第一屏**（`.csBillHero`）双栏：左侧积分总览卡（大数字 / 冻结与周期发放 /
 *   套餐与下次发放 / 管理订阅），右侧当前订阅卡（价格 + 权益 + 升级入口）；
 * - **购买区**：页签切换套餐 / 积分包，套餐可选、结账条汇总，周期条只在目录真的
 *   有第二个 `billing_period` 时出现；
 * - **流水区**：页签筛选 + 导出 + 按天分组 + 类型图标 + 逐行展开详情。
 *
 * 三条**不照抄**的纪律（交互稿是演示数据，抄了就是造假）：
 * 1. **不虚构商品与价格**：没有「原价 / 省 X%」—— 客户端手里没有折扣概念，价格
 *    一律来自服务端已发布版本；
 * 2. **不虚构用量**：「本周期已用」这类后端不提供的指标不显示，换成真实可得的
 *    「周期发放」；
 * 3. **不模拟支付**：结账条触发既有的 `onBuy`（`startCheckout` → 系统浏览器
 *    Stripe 托管页），页面继续靠 pending 轮询与横幅收敛，不弹应用内假收银台。
 *
 * 文案纪律：所有用户可见文字都在这里，**不出现英文 code**；服务端 message 只用于
 * 开发者排查（`title`），不直接展示。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import { formatCredits, formatPrice } from '../account-format.js'
import type { CreditLedgerEntry } from '../contracts/account.js'
import type {
  BillingCreditPack,
  BillingPlan,
  BillingProductKind,
  BillingSnapshot,
  BillingSubscription,
} from '../contracts/billing.js'
import { billingPeriods, isCurrentPlan, isHighestPlan, purchasablePlans, resolveSelection } from '../billing-selection.js'
import {
  LEDGER_FILTERS,
  filterLedgerEntries,
  groupLedgerByDay,
  ledgerCounts,
  ledgerFilterLabel,
} from '../ledger-view.js'
import type { LedgerFilter } from '../ledger-view.js'
import { getLedgerState, refreshLedger, subscribeLedger } from './ledger-store.js'
import { installBillingStyles } from './styles-billing.js'
import type { BillingState } from './billing-store.js'
import { canBuy, dismissNotice, hasIdempotencyKey } from './billing-store.js'
// 文案映射与用户菜单共用一份（唯一实现点，避免两处对同一订阅给出不同叫法）。
import {
  canManageSubscription,
  cancelsAtPeriodEnd,
  cycleLabel,
  cycleNote,
  periodLabel,
  periodUnit,
  reasonLabel,
  statusLabel,
} from './billing-copy.js'
import { useStudioBilling } from './studio-locale.js'

// 样式随模块加载注入（幂等）：本页是全屏浮层，首帧就要有样式，不能等 effect。
installBillingStyles()

export interface BillingPageProps {
  state: BillingState
  /** 已登录（来自 auth store；Host 快照里的 `signedIn` 是同一事实的另一份投影）。 */
  signedIn: boolean
  /** 本地模式（未配置账号体系）：整页只显示「未配置」。 */
  localMode: boolean
  onClose(): void
  onSignIn(): void
  onRefresh(): void
  onBuy(kind: 'plan' | 'credit_pack', code: string): void
  onPortal(): void
  onDismissError(): void
}

/* ── 图标（交互稿里的 SVG symbol 内联版；不引图标库）─────────────────────── */

const ICON_PATHS: Readonly<Record<string, readonly string[]>> = {
  coin: [
    'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0',
    'M12 7.2v9.6',
    'M14.8 9.3c-.5-.8-1.5-1.2-2.8-1.2-1.7 0-2.9.8-2.9 1.9 0 1.2 1.2 1.7 2.9 2 1.7.3 2.9.8 2.9 2 0 1.1-1.2 1.9-2.9 1.9-1.3 0-2.3-.4-2.8-1.2',
  ],
  check: ['M20 6L9 17l-5-5'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 5v6h-6'],
  sparkle: [
    'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3',
    'M19 16l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8',
  ],
  users: [
    'M15 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    'M2.5 20.5v-1.6a6.5 6.5 0 0 1 13 0v1.6',
    'M16 3.6a3 3 0 0 1 0 5.8',
    'M21.5 20.5v-1.6a5 5 0 0 0-4-4.9',
  ],
  calendar: [
    'M6 5h12a2.5 2.5 0 0 1 2.5 2.5v11A2.5 2.5 0 0 1 18 21H6a2.5 2.5 0 0 1-2.5-2.5v-11A2.5 2.5 0 0 1 6 5',
    'M16 3v4',
    'M8 3v4',
    'M3.5 10.5h17',
  ],
  clock: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', 'M12 7v5.2l3.2 1.9'],
  download: ['M12 3v12', 'M7.5 10.5L12 15l4.5-4.5', 'M4 20.5h16'],
  chevron: ['M6 9l6 6 6-6'],
  shield: ['M12 3l8 3v5.6c0 5-3.4 8.2-8 9.4-4.6-1.2-8-4.4-8-9.4V6l8-3', 'M9 12l2 2 4-4'],
  lock: ['M7 10.5h10a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-2.5 2.5H7A2.5 2.5 0 0 1 4.5 18v-5A2.5 2.5 0 0 1 7 10.5', 'M8 10.5V7.8a4 4 0 0 1 8 0v2.7'],
  undo: ['M9 14l-4-4 4-4', 'M5 10h9.5a5 5 0 0 1 0 10H11'],
  arrow: ['M5 12h14', 'M13 6l6 6-6 6'],
  info: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', 'M12 11v5', 'M12 7.8v.2'],
  crown: ['M3 7.5l4.2 4L12 4.5l4.8 7L21 7.5l-2 11H5l-2-11', 'M5 18.5h14'],
}

function Icon({ name }: { name: string }): ReactElement {
  const paths = ICON_PATHS[name] ?? []
  return (
    <svg className="csBillIcon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {paths.map((d) => <path key={d} d={d} />)}
    </svg>
  )
}

/* ── 格式化与文案 ────────────────────────────────────────────────────────── */

/** ISO → 本地「2026/11/02 10:08」；解析失败原样返回（不显示 Invalid Date）。 */
function dateTimeLabel(iso: string | undefined): string {
  if (iso === undefined || iso === '') return '—'
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return iso
  const date = new Date(time)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** ISO → 「2026/11/02」；只给「下次发放」这类只需要日期的位置用。 */
function dateOnlyLabel(iso: string | undefined): string {
  if (iso === undefined || iso === '') return '—'
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return iso
  const date = new Date(time)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`
}

/** ISO → 「10:08」（流水表的时间列）。 */
function timeLabel(iso: string): string {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return iso
  const date = new Date(time)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * 流水条目的中文名。
 *
 * 契约里 `entry_type` 刻意**不枚举**（后端已经在加新类型），所以查不到就原样显示
 * ——「条目类型多了个 `refund`」的后果应该是「多一行写着 refund」，而不是整页渲染
 * 空白。
 */
const ENTRY_LABELS: Readonly<Record<string, string>> = {
  grant: '积分发放',
  hold: '冻结',
  commit: '生成消耗',
  release: '退回',
}

/** 条目类型 → 图标（未知类型给时钟，仍是可读的「一条记录」）。 */
const ENTRY_ICONS: Readonly<Record<string, string>> = {
  grant: 'coin',
  hold: 'lock',
  commit: 'sparkle',
  release: 'undo',
}

/** 流水金额（`commit` 是负数、`grant` 是正数，符号本身就是语义，不在这里翻转）。 */
function amountLabel(entry: CreditLedgerEntry): string {
  const value = entry.amount
  if (!Number.isFinite(value)) return '—'
  const sign = value < 0 ? '−' : value > 0 ? '+' : ''
  return `${sign}${formatQuoteAmount(Math.abs(value))}`
}

/**
 * 金额显示：**4 位小数**（与预估同口径）。
 *
 * 不用 `formatCredits` 的取整：流水是账本，把 −21.1354 显示成 −21 会让用户对不上
 * 余额的最后两位，而「为什么差 0.1354」是最难解释的一类客服问题。
 */
function formatQuoteAmount(value: number): string {
  return value.toFixed(4)
}

/** 冻结条目上真正被占住的金额（`amount` 恒为 0，冻结数在 metadata 里）。 */
function holdAmountOf(entry: CreditLedgerEntry): number | null {
  const meta = entry.metadata
  if (meta === undefined || meta === null) return null
  const frozen = meta['frozen_amount']
  return typeof frozen === 'number' && Number.isFinite(frozen) ? Math.abs(frozen) : null
}

/** 条目的关联对象（展开行与类型副标题共用一份）。 */
function relatedOf(entry: CreditLedgerEntry): string {
  if (entry.generation_id !== undefined && entry.generation_id !== '') return `任务 ${entry.generation_id}`
  if (entry.llm_request_id !== undefined && entry.llm_request_id !== '') return `请求 ${entry.llm_request_id}`
  if (entry.hold_id !== undefined && entry.hold_id !== '') return `预占 ${entry.hold_id}`
  return '—'
}

/** 展开行的人话说明（按类型给语义，不暴露服务端字段名）。 */
function ledgerNoteOf(entry: CreditLedgerEntry): string {
  switch (entry.entry_type) {
    case 'commit':
      return `任务完成结算，实际消耗 ${formatQuoteAmount(Math.abs(entry.amount))} 积分。`
    case 'grant':
      return `积分到账 ${formatQuoteAmount(Math.abs(entry.amount))} 积分。`
    case 'hold': {
      const frozen = holdAmountOf(entry)
      return frozen === null
        ? '提交任务时预占额度，任务结束后按实际消耗结算。'
        : `提交任务时预占 ${formatQuoteAmount(frozen)} 积分，任务结束后按实际消耗结算。`
    }
    case 'release':
      return '预占额度已释放，未产生额外扣费。'
    default:
      return '服务端记账条目。'
  }
}

/**
 * 导出**已加载**的流水为 CSV（客户端生成，不经服务端）。
 *
 * 为什么不加导出接口：流水本来就在手里，多一个接口就多一处权限面；而「导出的是
 * 已加载的这一页」对用户是可解释的（按钮就在列表下面）。
 */
function exportLedger(entries: readonly CreditLedgerEntry[]): void {
  const header = ['时间', '类型', '积分', '余额', '关联']
  const rows = entries.map((entry) => [
    dateTimeLabel(entry.created_at),
    ENTRY_LABELS[entry.entry_type] ?? entry.entry_type,
    amountLabel(entry),
    formatQuoteAmount(entry.lot_balance_after),
    relatedOf(entry),
  ])
  const csv = '\ufeff' + [header, ...rows]
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'VideoBuddy-积分流水.csv'
  link.style.display = 'none'
  // 先入 DOM 再点：Safari 对未挂载节点的 click() 不保证触发下载。
  document.body.appendChild(link)
  link.click()
  link.remove()
  // 立刻 revoke 会让部分浏览器读到已失效的 URL；等下载真的开始再释放。
  window.setTimeout(() => { URL.revokeObjectURL(url) }, 1000)
}

/* ── 流水区 ──────────────────────────────────────────────────────────────── */

interface LedgerSectionProps {
  /**
   * 结算信号：支付 / Portal 轮询收敛时 billing store 会换一个新的 `notice` 对象。
   * 流水不能用 TTL 缓存回答「刚买的那笔到账没有」，所以这时必须 force 重拉。
   */
  settleSignal: BillingState['notice']
}

function LedgerSection({ settleSignal }: LedgerSectionProps): ReactElement {
  const state = useSyncExternalStore(subscribeLedger, getLedgerState, getLedgerState)
  const view = state.view
  const entries = view?.entries ?? []
  const [filter, setFilter] = useState<LedgerFilter>('all')
  const [expanded, setExpanded] = useState<readonly number[]>([])

  // 打开账务页才拉流水：这些条目在别处不显示，没必要随页面存活一直轮询。
  useEffect(() => { void refreshLedger(false) }, [])
  // 支付 / 管理订阅回来：余额已经变了，流水也必须绕开 TTL 重拉一次。
  useEffect(() => {
    if (settleSignal === null) return
    void refreshLedger(true)
  }, [settleSignal])

  if (view !== null && view.enabled === false) {
    return (
      <section className="csBillSection">
        <h3 className="csBillSectionTitle">积分流水</h3>
        <p className="csBillHint">当前构建未配置账号与计费服务，流水不可用。</p>
      </section>
    )
  }
  if (view !== null && !view.signedIn) {
    return (
      <section className="csBillSection">
        <h3 className="csBillSectionTitle">积分流水</h3>
        <p className="csBillHint">登录后可查看积分流水。</p>
      </section>
    )
  }

  const counts = ledgerCounts(entries)
  const filtered = filterLedgerEntries(entries, filter)
  const groups = groupLedgerByDay(filtered)
  const toggle = (id: number): void => {
    setExpanded((current) => current.includes(id)
      ? current.filter((item) => item !== id)
      : [...current, id])
  }

  return (
    <section className="csBillSection">
      <div className="csBillSectionHead">
        <div>
          <h3 className="csBillSectionTitle">积分流水</h3>
          <p className="csBillSectionSub">
            {entries.length === 0
              ? '还没有积分记录'
              : view?.hasMore === true
                ? `已加载 ${counts.all} 笔，还能往前加载`
                : `共 ${counts.all} 笔记录`}
          </p>
        </div>
        <div className="csBillTools">
          <button
            type="button"
            className="csBillBtn csBillBtnGhost"
            disabled={entries.length === 0}
            onClick={() => { exportLedger(entries) }}
          >
            <Icon name="download" />导出
          </button>
          <div className="csBillFilters" role="tablist" aria-label="流水筛选">
            {LEDGER_FILTERS.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                className="csBillFilter"
                aria-selected={filter === item}
                onClick={() => { setFilter(item) }}
              >
                {ledgerFilterLabel(item)}
                <span className="csBillFilterCount">{counts[item]}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {state.failure !== null && (
        <div className="csBillNotice csBillNoticeWarn">无法连接本地服务：{state.failure}</div>
      )}
      {view?.error != null && (
        <div className="csBillNotice csBillNoticeWarn" title={view.error.message}>
          流水读取失败，下方可能是上次成功获取的记录。
        </div>
      )}

      {entries.length === 0 ? (
        <p className="csBillHint">
          {state.loading
            ? '正在读取…'
            : view?.error != null ? '暂时读不到流水，点右上角刷新重试。' : '还没有积分记录。生成图片或视频后，这里会逐笔列出消耗。'}
        </p>
      ) : filtered.length === 0 ? (
        <p className="csBillHint">这个类型还没有记录。</p>
      ) : (
        <>
          <div className="csLedgerCard">
            <div className="csLedgerHead" aria-hidden="true">
              <span>时间</span>
              <span>类型</span>
              <span className="csLedgerRight">积分</span>
              <span className="csLedgerRight">余额</span>
              <span />
            </div>
            {groups.map((group) => (
              <div key={group.key}>
                <div className="csLedgerDay">
                  <span>{group.label}</span>
                  <span>{group.entries.length} 笔</span>
                </div>
                {group.entries.map((entry) => {
                  const open = expanded.includes(entry.id)
                  const frozen = entry.entry_type === 'hold' ? holdAmountOf(entry) : null
                  return (
                    <div key={entry.id}>
                      <button
                        type="button"
                        className="csLedgerRow"
                        aria-expanded={open}
                        onClick={() => { toggle(entry.id) }}
                      >
                        <span className="csLedgerTime">{timeLabel(entry.created_at)}</span>
                        <span className="csLedgerType">
                          <span className="csLedgerTypeIcon" data-kind={entry.entry_type}>
                            <Icon name={ENTRY_ICONS[entry.entry_type] ?? 'clock'} />
                          </span>
                          <span className="csLedgerTypeText">
                            <span className="csLedgerTypeLabel">{ENTRY_LABELS[entry.entry_type] ?? entry.entry_type}</span>
                            <span className="csLedgerTypeMeta">{relatedOf(entry)}</span>
                          </span>
                        </span>
                        <span
                          className="csLedgerAmount csLedgerValue"
                          data-kind={entry.entry_type}
                          title={frozen !== null ? `冻结 ${formatQuoteAmount(frozen)} 积分（尚未结算）` : undefined}
                        >
                          {frozen !== null ? `冻结 ${formatQuoteAmount(frozen)}` : amountLabel(entry)}
                        </span>
                        <span className="csLedgerAmount csLedgerBalance">{formatQuoteAmount(entry.lot_balance_after)}</span>
                        <span className="csLedgerChev"><Icon name="chevron" /></span>
                      </button>
                      {open && (
                        <div className="csLedgerDetail">
                          <div><span>记账时间</span>{dateTimeLabel(entry.created_at)}</div>
                          <div><span>关联</span>{relatedOf(entry)}</div>
                          <div className="csLedgerDetailWide"><span>说明</span>{ledgerNoteOf(entry)}</div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
          {view?.hasMore === true && (
            <button
              type="button"
              className="csBillBtn csBillLoadMore"
              disabled={state.loadingMore}
              onClick={() => { void refreshLedger(false, true) }}
            >
              {state.loadingMore ? '读取中…' : '加载更早的记录'}
            </button>
          )}
          <p className="csBillHint">
            流水由服务端记账：「冻结」是提交时占住的额度，「生成消耗」才是真正扣掉的；
            任务失败会自动退回，那一笔会显示为「退回」。
          </p>
        </>
      )}
    </section>
  )
}

/* ── 购买区 ──────────────────────────────────────────────────────────────── */

type PurchaseMode = 'plans' | 'packs'

/** 套餐权益行：只写服务端给得出来的事实（积分与并发），不编造未接入的能力。 */
function planFacts(plan: BillingPlan): string[] {
  const facts = [`${periodLabel(plan.billing_period)}发放 ${formatCredits(plan.period_credits)} 积分`]
  const concurrency = Number(plan.entitlements['concurrent_generations'])
  if (Number.isFinite(concurrency) && concurrency > 0) facts.push(`并发生成 ${concurrency} 个`)
  return facts
}

interface PlanCardProps {
  plan: BillingPlan
  subscription: BillingSubscription | null
  selected: boolean
  onPick(code: string): void
}

function PlanCard({ plan, subscription, selected, onPick }: PlanCardProps): ReactElement {
  const current = isCurrentPlan(plan, subscription)
  // RV-1211：当前套餐能看见、能管理，但不进购买链路（结账条也按同一判据）。
  const buyable = plan.purchasable && !current
  // 锁定卡只在底部说一次原因：徽标再重复同一句只是噪音（CV-516 补二）。
  const badge = current ? '当前套餐' : null
  const status = current
    ? (subscription?.current_period_end !== undefined
      ? `${cancelsAtPeriodEnd(subscription) ? '使用中 · 到期后停止续费' : '使用中 · 本周期至'} ${dateOnlyLabel(subscription.current_period_end)}`
      : '使用中')
    : buyable ? '在系统浏览器完成支付' : reasonLabel(plan.unavailable_reason)

  return (
    <article
      className={[
        'csBillCard',
        selected ? 'is-selected' : '',
        current ? 'is-current' : '',
        buyable ? '' : 'is-locked',
      ].filter(Boolean).join(' ')}
      role="radio"
      aria-checked={selected}
      aria-disabled={!buyable}
      tabIndex={buyable ? 0 : -1}
      onClick={() => { if (buyable) onPick(plan.code) }}
      onKeyDown={(event) => {
        if (!buyable) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onPick(plan.code)
        }
      }}
    >
      <div className="csBillCardHead">
        <span className="csBillCardName">{plan.name}</span>
        <span className="csBillCardTags">
          {badge !== null && (
            <span className={current ? 'csBillTag csBillTagAccent' : 'csBillTag'}>{badge}</span>
          )}
          {buyable && <span className="csBillPick" aria-hidden="true"><Icon name="check" /></span>}
        </span>
      </div>
      <div className="csBillCardCredits">
        {formatCredits(plan.period_credits)}
        <span>积分 / {periodUnit(plan.billing_period)}</span>
      </div>
      <div className="csBillPrice">
        <strong>{formatPrice(plan.price_cents, plan.currency)}</strong>
        <span>/{periodUnit(plan.billing_period)}</span>
      </div>
      <ul className="csBillFacts">
        {planFacts(plan).map((fact) => <li key={fact}>{fact}</li>)}
      </ul>
      <div className="csBillCardFoot">
        <span>{status}</span>
        <b>+{formatCredits(plan.period_credits)} 积分</b>
      </div>
    </article>
  )
}

interface PackCardProps {
  pack: BillingCreditPack
  /** 当前可用余额；null = 读不到（此时不写「支付后可用 N 积分」）。 */
  available: number | null
  selected: boolean
  onPick(code: string): void
}

function PackCard({ pack, available, selected, onPick }: PackCardProps): ReactElement {
  const buyable = pack.purchasable

  return (
    <article
      className={[
        'csBillCard',
        selected ? 'is-selected' : '',
        buyable ? '' : 'is-locked',
      ].filter(Boolean).join(' ')}
      role="radio"
      aria-checked={selected}
      aria-disabled={!buyable}
      tabIndex={buyable ? 0 : -1}
      onClick={() => { if (buyable) onPick(pack.code) }}
      onKeyDown={(event) => {
        if (!buyable) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onPick(pack.code)
        }
      }}
    >
      <div className="csBillCardHead">
        <span className="csBillCardName">{pack.name}</span>
        <span className="csBillCardTags">
          {!buyable && <span className="csBillTag">{reasonLabel(pack.unavailable_reason)}</span>}
          {buyable && <span className="csBillPick" aria-hidden="true"><Icon name="check" /></span>}
        </span>
      </div>
      <div className="csBillCardCredits">
        {formatCredits(pack.credit_amount)}
        <span>积分</span>
      </div>
      <div className="csBillPrice">
        <strong>{formatPrice(pack.price_cents, pack.currency)}</strong>
      </div>
      <div className="csBillBenefits">
        <span>图片生成通用</span>
        <span>视频生成通用</span>
        <span>立即到账</span>
      </div>
      <div className="csBillCardFoot">
        <span>
          {pack.validity_days !== undefined && pack.validity_days > 0
            ? `${pack.validity_days} 天内有效`
            : '永久有效，不过期'}
        </span>
        {available !== null && <b>支付后可用 {formatCredits(available + pack.credit_amount)} 积分</b>}
      </div>
    </article>
  )
}

interface PurchaseCheckoutProps {
  mode: PurchaseMode
  plan: BillingPlan | null
  pack: BillingCreditPack | null
  subscription: BillingSubscription | null
  /** 当前订阅在目录里的条目（已下架时为 null，只显示名称与周期）。 */
  currentPlan: BillingPlan | null
  /** 当前可用余额；null = 读不到。 */
  available: number | null
  buyable: boolean
  buying: boolean
  onBuy(): void
}

/**
 * 结账条：整页唯一的购买入口。
 *
 * 三种形态 —— 选中套餐 / 选中积分包 / 无可购买项（已有订阅或全部下架）。
 * 主按钮只调 `onBuy`（真实 Stripe Checkout），**不在这里模拟支付结果**。
 */
function PurchaseCheckout({
  mode, plan, pack, subscription, currentPlan, available, buyable, buying, onBuy,
}: PurchaseCheckoutProps): ReactElement {
  const isPlan = mode === 'plans'

  if (!isPlan && pack !== null) {
    return (
      <div className="csBillCheckout">
        <div className="csBillCheckoutInfo">
          <span className="csBillCheckoutLabel">已选积分包</span>
          <strong className="csBillCheckoutName">{pack.name}</strong>
          <span className="csBillCheckoutMeta">
            一次到账 {formatCredits(pack.credit_amount)} 积分
            {pack.validity_days !== undefined && pack.validity_days > 0
              ? ` · ${pack.validity_days} 天内有效`
              : ' · 永久有效'}
          </span>
        </div>
        <div className="csBillCheckoutPrice">
          <div className="csBillCheckoutAmount">
            <strong>{formatPrice(pack.price_cents, pack.currency)}</strong>
          </div>
          <span className="csBillCheckoutHint">
            {available === null
              ? '不影响当前订阅状态'
              : `支付后可用 ${formatCredits(available + pack.credit_amount)} 积分`}
          </span>
        </div>
        <button
          type="button"
          className="csBillBtn csBillBtnPrimary csBillCheckoutBtn"
          disabled={!buyable}
          aria-busy={buying}
          onClick={onBuy}
        >
          {buying ? '打开支付页…' : '立即支付'}
          <Icon name="arrow" />
        </button>
      </div>
    )
  }

  if (isPlan && plan !== null) {
    const concurrency = Number(plan.entitlements['concurrent_generations'])
    return (
      <div className="csBillCheckout">
        <div className="csBillCheckoutInfo">
          <span className="csBillCheckoutLabel">已选订阅方案</span>
          <strong className="csBillCheckoutName">
            {plan.name} · {periodUnit(plan.billing_period)}付
          </strong>
          <span className="csBillCheckoutMeta">
            {periodLabel(plan.billing_period)}发放 {formatCredits(plan.period_credits)} 积分
            {Number.isFinite(concurrency) && concurrency > 0 ? ` · 并发生成 ${concurrency} 个` : ''}
          </span>
        </div>
        <div className="csBillCheckoutPrice">
          <div className="csBillCheckoutAmount">
            <strong>{formatPrice(plan.price_cents, plan.currency)}</strong>
            <span className="csBillPriceUnit">/{periodUnit(plan.billing_period)}</span>
          </div>
          <span className="csBillCheckoutHint">在系统浏览器完成支付</span>
        </div>
        <button
          type="button"
          className="csBillBtn csBillBtnPrimary csBillCheckoutBtn"
          disabled={!buyable}
          aria-busy={buying}
          onClick={onBuy}
        >
          {buying ? '打开支付页…' : '订阅并支付'}
          <Icon name="arrow" />
        </button>
      </div>
    )
  }

  // 无可购买项：已有订阅时给「当前订阅」摘要，否则是一句可重试的空态。
  const subscribed = isPlan && subscription !== null
  const name = subscribed
    ? subscription.plan_name
    : (isPlan ? '暂无可购买的套餐' : '暂无可购买的积分包')
  const meta = subscribed
    ? `${periodLabel(subscription.billing_period)}发放 ${formatCredits(subscription.period_credits)} 积分${subscription.current_period_end !== undefined ? ` · 本周期至 ${dateOnlyLabel(subscription.current_period_end)}` : ''}${cancelsAtPeriodEnd(subscription) ? ' · 到期后停止续费' : ''}`
    : '可稍后点右上角刷新重试。'
  return (
    <div className="csBillCheckout">
      <div className="csBillCheckoutInfo">
        <span className="csBillCheckoutLabel">{subscribed ? '当前订阅' : (isPlan ? '订阅套餐' : '积分包')}</span>
        <strong className="csBillCheckoutName">{name}</strong>
        <span className="csBillCheckoutMeta">{meta}</span>
      </div>
      {subscribed && currentPlan !== null && (
        <div className="csBillCheckoutPrice">
          <div className="csBillCheckoutAmount">
            <strong>{formatPrice(currentPlan.price_cents, currentPlan.currency)}</strong>
            <span className="csBillPriceUnit">/{periodUnit(currentPlan.billing_period)}</span>
          </div>
          <span className="csBillCheckoutHint">已生效，可选择其他套餐升级</span>
        </div>
      )}
      <button type="button" className="csBillBtn csBillCheckoutBtn" disabled>
        {subscribed ? '当前套餐' : '暂不可购买'}
      </button>
    </div>
  )
}

/* ── 页面 ────────────────────────────────────────────────────────────────── */

export function BillingPage(props: BillingPageProps): ReactElement {
  const { state, signedIn, localMode, onClose } = props
  // P2：状态胶囊/周期按钮由 billing-copy 取当前语言；订阅 revision 才能在语言
  // 切换时立即换文案（本页其余内联文案仍属 P3 长尾）。
  useStudioBilling()
  const view: BillingSnapshot | null = state.view

  // 购买区选择只活在本页（关页即重置）：它是「这一屏想买什么」，不属于全局账单状态。
  const [mode, setMode] = useState<PurchaseMode>('plans')
  const [period, setPeriod] = useState<string | null>(null)
  const [pickedPlan, setPickedPlan] = useState<string | null>(null)
  const [pickedPack, setPickedPack] = useState<string | null>(null)
  const purchaseRef = useRef<HTMLElement | null>(null)

  // Esc 关闭：全屏页没有「点外面」这种退路，键盘必须能用。
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [onClose])

  const pending = view?.pending_checkout ?? null
  const subscription = view?.subscription ?? null
  const plans = view?.plans ?? []
  const packs = view?.credit_packs ?? []
  const error = view?.error ?? null
  const wallet = view?.credits ?? null
  const disabled = view?.disabled === true
  const notConfigured = localMode || (view !== null && !view.enabled)

  /** pending 的商品名：目录里按 code 查；查不到（已下架）就用 code 兜底。 */
  const pendingName = ((): string => {
    if (pending == null) return ''
    const pool: (BillingPlan | BillingCreditPack)[] = pending.kind === 'plan' ? plans : packs
    return pool.find((item) => item.code === pending.product_code)?.name ?? pending.product_code
  })()

  // ── 购买区派生状态（不存 state：目录刷新后旧选择必须自动失效）──────────────
  const periods = billingPeriods(plans)
  const activePeriod = period !== null && periods.includes(period) ? period : (periods[0] ?? null)
  const periodPlans = activePeriod === null
    ? plans
    : plans.filter((plan) => plan.billing_period === activePeriod)
  // RV-1211：候选先剔除当前套餐 —— 否则 resolveSelection 会把「正在用」的套餐
  // 当成第一个可购买项，结账条点了必然 409。
  const planCode = resolveSelection(purchasablePlans(periodPlans, subscription), pickedPlan)
  const packCode = resolveSelection(packs, pickedPack)
  const selectedPlan = planCode === null ? null : (periodPlans.find((plan) => plan.code === planCode) ?? null)
  const selectedPack = packCode === null ? null : (packs.find((pack) => pack.code === packCode) ?? null)
  const isPlanMode = mode === 'plans'
  const selectedKind: BillingProductKind = isPlanMode ? 'plan' : 'credit_pack'
  const selectedProduct = isPlanMode ? selectedPlan : selectedPack
  const selectedCode = selectedProduct?.code ?? null
  const selectedBuyable = selectedProduct !== null
    && selectedProduct.purchasable
    && (isPlanMode ? (selectedPlan !== null && !isCurrentPlan(selectedPlan, subscription)) : true)
    && selectedCode !== null
    && canBuy(selectedKind, selectedCode)
    && !disabled
  const selectedBuying = selectedCode !== null && state.buying === `${selectedKind}:${selectedCode}`
  const currentPlan = subscription === null
    ? null
    : (plans.find((plan) => plan.code === subscription.plan_code) ?? null)
  const upgradable = purchasablePlans(plans, subscription).length > 0
  // 「最高」只能由目录价格证明：没有可买项可能是已有订阅 / 价格未配置 / 商品下架，
  // 一律说成「已是最高套餐」会把 Starter 用户骗成封顶（CV-516 补二）。
  const atHighestPlan = isHighestPlan(currentPlan, plans)

  const pickPlan = (code: string): void => {
    const plan = periodPlans.find((item) => item.code === code)
    if (plan === undefined || !plan.purchasable || isCurrentPlan(plan, subscription)) return
    setPickedPlan(code)
  }
  const pickPack = (code: string): void => {
    const pack = packs.find((item) => item.code === code)
    if (pack === undefined || !pack.purchasable) return
    setPickedPack(code)
  }

  const jumpToPurchase = (): void => {
    purchaseRef.current?.scrollIntoView({ block: 'start' })
  }

  const available = wallet === null ? null : wallet.available_balance
  const concurrencyValue = currentPlan === null
    ? null
    : Number(currentPlan.entitlements['concurrent_generations'])
  const concurrency = concurrencyValue !== null && Number.isFinite(concurrencyValue) && concurrencyValue > 0
    ? concurrencyValue
    : null
  const accountBadge = disabled ? '账号受限' : error !== null ? '读取异常' : '账户正常'
  const accountBadgeWarn = disabled || error !== null

  return (
    <div className="csBillOverlay" role="dialog" aria-modal="true" aria-label="订阅与积分">
      <header className="csBillBar">
        <div className="csBillBrand">
          <span className="csBillBrandMark"><Icon name="coin" /></span>
          <div>
            <div className="csBillTitle">订阅与积分</div>
            <div className="csBillStamp">
              <span className="csBillLiveDot" />
              {view?.fetchedAt != null ? `更新于 ${dateTimeLabel(view.fetchedAt)}` : '尚未加载'}
            </div>
          </div>
        </div>
        <div className="csBillBarActions">
          <button
            type="button"
            className="csBillBtn csBillBtnGhost"
            onClick={() => { props.onRefresh(); void refreshLedger(true) }}
            disabled={state.loading}
            aria-busy={state.loading}
          >
            <Icon name="refresh" />
            {state.loading ? '刷新中…' : '刷新'}
          </button>
          <button type="button" className="csBillIconBtn" onClick={onClose} aria-label="关闭">
            <Icon name="close" />
          </button>
        </div>
      </header>

      <div className="csBillBody">
        {/* 优先级：未配置 > 未登录 > 账号受限 > 服务端读取失败 > client 连不上 > 写动作失败 > 待支付 > 提示 */}
        {notConfigured && (
          <div className="csBillNotice">
            当前构建未配置账号与计费服务（`businessApiBase` / `supabaseUrl` 为空），订阅功能不可用。
          </div>
        )}

        {!notConfigured && !signedIn && (
          <div className="csBillNotice">
            登录后即可查看订阅与积分。
            <button type="button" className="csBillBtn csBillBtnInline" onClick={props.onSignIn}>去登录</button>
          </div>
        )}

        {disabled && (
          <div className="csBillNotice csBillNoticeWarn">
            当前账号受限，订阅与积分暂不可用。请联系客服处理。
          </div>
        )}

        {error !== null && error.status !== 401 && (
          <div className="csBillNotice csBillNoticeWarn" title={error.message}>
            读取失败：{error.code === 'unavailable' ? '支付服务暂时不可用，请稍后重试。' : '暂时无法获取订阅信息。'}
            {error.retryAfterSeconds !== null ? `（${error.retryAfterSeconds} 秒后自动解除限制）` : ''}
            {view?.fetchedAt != null ? ' 下方显示的是上次成功获取的数据。' : ''}
          </div>
        )}

        {state.failure !== null && (
          <div className="csBillNotice csBillNoticeWarn">无法连接本地服务：{state.failure}</div>
        )}

        {state.actionError !== null && (
          <div className="csBillNotice csBillNoticeWarn">
            <span>{state.actionError.message}</span>
            <button type="button" className="csBillBtn csBillBtnInline" onClick={props.onDismissError}>知道了</button>
          </div>
        )}

        {state.notice !== null && (
          state.notice.level === 'warn' ? (
            <div className="csBillNotice csBillNoticeWarn">
              <span>{state.notice.message}</span>
              <button type="button" className="csBillBtn csBillBtnInline" onClick={dismissNotice}>知道了</button>
            </div>
          ) : (
            <div className="csBillBanner" role="status">
              <Icon name="check" />
              <span>{state.notice.message}</span>
              <span className="csBillBannerSpacer" />
              <button
                type="button"
                className="csBillBtn csBillBtnInline"
                onClick={() => { document.getElementById('csBillLedger')?.scrollIntoView({ block: 'start' }) }}
              >
                查看流水
              </button>
              <button
                type="button"
                className="csBillBannerClose"
                onClick={dismissNotice}
                aria-label="关闭提示"
              >
                <Icon name="close" />
              </button>
            </div>
          )
        )}

        {pending != null && (
          <div className="csBillNotice csBillNoticePending">
            <span>
              待支付：{pendingName}
              {pending.expires_at !== undefined ? ` · 有效至 ${dateTimeLabel(pending.expires_at)}` : ''}
            </span>
            <span className="csBillPendingActions">
              <button type="button" className="csBillBtn csBillBtnInline" onClick={props.onRefresh}>刷新状态</button>
              {hasIdempotencyKey(pending.kind, pending.product_code) && (
                <button
                  type="button"
                  className="csBillBtn csBillBtnInline"
                  onClick={() => { props.onBuy(pending.kind, pending.product_code) }}
                >
                  继续支付
                </button>
              )}
            </span>
          </div>
        )}

        {/* 第一屏：左积分总览 / 右当前订阅。定位是「不滚动就能看到重点」，
            所以这两块必须并排且在所有通知之下、购买区之上。 */}
        <section className="csBillHero">
          <article className="csBillBalanceCard">
            <div className="csBillBalanceHead">
              <div>
                <div className="csBillEyebrow">
                  可用积分
                  <span
                    className="csBillInfo"
                    title="冻结中的积分不参与可用余额计算，任务结束或失败后自动结算。"
                  >
                    <Icon name="info" />
                  </span>
                </div>
                <div className="csBillAmount">
                  <strong>{available === null ? '—' : formatCredits(available)}</strong>
                  <span>积分</span>
                </div>
              </div>
              <span className={accountBadgeWarn ? 'csBillBadge csBillBadgeWarn' : 'csBillBadge'}>{accountBadge}</span>
            </div>

            <div className="csBillChips">
              <span className="csBillChip csBillChipAmber">
                <Icon name="lock" />冻结中 <b>{wallet === null ? '—' : formatCredits(wallet.frozen_balance)}</b>
              </span>
              {subscription !== null && (
                <span className="csBillChip">
                  <Icon name="coin" />周期发放 <b>{formatCredits(subscription.period_credits)}</b>
                </span>
              )}
              <span className="csBillChip"><Icon name="clock" />流水实时同步</span>
            </div>

            <div className="csBillWalletSub">
              <span className="csBillPlanChip">
                <Icon name="crown" /><b>{subscription?.plan_name ?? '未订阅'}</b>
              </span>
              {subscription?.current_period_end !== undefined && (
                <span className="csBillWalletSubText">
                  {cancelsAtPeriodEnd(subscription) ? '到期后停止续费' : '下次发放'}{' '}
                  <b>{dateOnlyLabel(subscription.current_period_end)}</b>
                </span>
              )}
              {canManageSubscription(subscription) && (
                <button type="button" className="csBillLink" onClick={props.onPortal} disabled={state.portal}>
                  管理订阅<Icon name="arrow" />
                </button>
              )}
            </div>
          </article>

          <aside className="csBillSubPanel">
            <div className="csBillSubTop">
              <span className="csBillEyebrow">当前订阅</span>
              <span className={subscription !== null && subscription.status === 'active' ? 'csBillPill csBillPillActive' : 'csBillPill'}>
                {subscription === null
                  ? '未订阅'
                  : (cancelsAtPeriodEnd(subscription) ? '已取消续费' : statusLabel(subscription))}
              </span>
            </div>

            {subscription === null ? (
              <>
                <div className="csBillSubName">未订阅</div>
                <p className="csBillHint">
                  订阅按周期发放积分，并提高并发上限。也可以只买一次性积分包（不影响订阅状态）。
                </p>
                <div className="csBillSubActions">
                  <button type="button" className="csBillBtn csBillBtnPrimary" onClick={jumpToPurchase}>
                    去选购<Icon name="arrow" />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="csBillSubName">
                  {subscription.plan_name}
                  {currentPlan !== null && (
                    <span className="csBillSubPrice">
                      {formatPrice(currentPlan.price_cents, currentPlan.currency)} / {periodUnit(subscription.billing_period)}
                    </span>
                  )}
                </div>
                <ul className="csBillSubList">
                  <li>
                    <Icon name="coin" />
                    <span>{periodLabel(subscription.billing_period)}发放</span>
                    <b>{formatCredits(subscription.period_credits)}</b>
                    <span>积分</span>
                  </li>
                  {concurrency !== null && (
                    <li>
                      <Icon name="users" />
                      <span>并发生成</span>
                      <b>{concurrency}</b>
                      <span>个任务</span>
                    </li>
                  )}
                  {subscription.current_period_end !== undefined && (
                    <li>
                      <Icon name="calendar" />
                      <span>{cancelsAtPeriodEnd(subscription) ? '到期日' : '下次发放'}</span>
                      <b>{dateOnlyLabel(subscription.current_period_end)}</b>
                    </li>
                  )}
                </ul>
                <div className="csBillSubActions">
                  {canManageSubscription(subscription) && (
                    <button
                      type="button"
                      className="csBillBtn"
                      onClick={props.onPortal}
                      disabled={state.portal}
                    >
                      {state.portal ? '打开中…' : '管理订阅'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="csBillBtn csBillBtnPrimary"
                    onClick={jumpToPurchase}
                    disabled={!upgradable}
                  >
                    {upgradable ? '升级套餐' : (atHighestPlan ? '已是最高套餐' : '暂无可升级套餐')}
                    {upgradable && <Icon name="arrow" />}
                  </button>
                </div>
              </>
            )}
          </aside>
        </section>

        {/* 购买区：页签 + 周期筛选 + 可选卡片 + 结账条。
            选中项只决定「结账条展示什么」，真正下单仍是 onBuy → Stripe 托管页。 */}
        <section className="csBillSection csBillPurchase" ref={purchaseRef}>
          <div className="csBillPurchaseHead">
            <div>
              <h3 className="csBillSectionTitle">{isPlanMode ? '订阅套餐' : '积分包'}</h3>
              <p className="csBillSectionSub">
                {isPlanMode
                  ? '选择周期与套餐，积分按周期发放，可随时关闭续费'
                  : '一次性购买，立即到账，不影响当前订阅'}
              </p>
            </div>
            <div className="csBillTools">
              <span className="csBillMiniNote"><Icon name="shield" />Stripe 安全支付</span>
              <div className="csBillTabs" role="tablist" aria-label="购买类型">
                <button
                  type="button"
                  role="tab"
                  className="csBillTab"
                  aria-selected={isPlanMode}
                  onClick={() => { setMode('plans') }}
                >
                  订阅套餐
                </button>
                <button
                  type="button"
                  role="tab"
                  className="csBillTab"
                  aria-selected={!isPlanMode}
                  onClick={() => { setMode('packs') }}
                >
                  积分包
                </button>
              </div>
            </div>
          </div>

          {isPlanMode && periods.length > 1 && (
            <div className="csBillCycleRow">
              <div className="csBillCycles" role="radiogroup" aria-label="订阅周期">
                {periods.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="csBillCycle"
                    role="radio"
                    aria-checked={item === activePeriod}
                    onClick={() => { setPeriod(item) }}
                  >
                    {cycleLabel(item)}
                  </button>
                ))}
              </div>
              {activePeriod !== null && cycleNote(activePeriod) !== '' && (
                <span className="csBillCycleNote">{cycleNote(activePeriod)}</span>
              )}
            </div>
          )}

          {isPlanMode ? (
            plans.length === 0 ? (
              <p className="csBillHint">
                {error === null ? '当前没有可购买的套餐。' : '暂时读不到套餐列表，请点右上角刷新重试。'}
              </p>
            ) : (
              <div className="csBillGrid" role="radiogroup" aria-label="选择套餐">
                {periodPlans.map((plan) => (
                  <PlanCard
                    key={plan.code}
                    plan={plan}
                    subscription={subscription}
                    selected={plan.code === selectedPlan?.code}
                    onPick={pickPlan}
                  />
                ))}
              </div>
            )
          ) : (
            packs.length === 0 ? (
              <p className="csBillHint">
                {error === null ? '当前没有可购买的积分包。' : '暂时读不到积分包列表，请点右上角刷新重试。'}
              </p>
            ) : (
              <div className="csBillGrid" role="radiogroup" aria-label="选择积分包">
                {packs.map((pack) => (
                  <PackCard
                    key={pack.code}
                    pack={pack}
                    available={available}
                    selected={pack.code === selectedPack?.code}
                    onPick={pickPack}
                  />
                ))}
              </div>
            )
          )}

          <PurchaseCheckout
            mode={mode}
            plan={selectedPlan}
            pack={selectedPack}
            subscription={subscription}
            currentPlan={currentPlan}
            available={available}
            buyable={selectedBuyable}
            buying={selectedBuying}
            onBuy={() => {
              if (selectedCode !== null) props.onBuy(selectedKind, selectedCode)
            }}
          />
        </section>

        <div id="csBillLedger">
          <LedgerSection settleSignal={state.notice} />
        </div>

        <p className="csBillFoot">
          支付在系统浏览器完成（Stripe 托管页），本应用不接触银行卡信息；积分到账以服务端为准，
          支付后切回本窗口会自动刷新。订阅与积分按账号记录，同一账号在其它桌面客户端通用。
        </p>
      </div>
    </div>
  )
}
