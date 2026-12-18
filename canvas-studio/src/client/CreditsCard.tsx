/**
 * 用户弹层里的套餐 / 积分卡（2026-12-18 按参考图重排）。
 *
 * 形态：灰底上层「套餐名 + 升级套餐」，白底下层「积分余额 + 购买积分」。
 * 数字来自 `/v1/credits/balance`（`available_balance`），不造总额度分母；
 * 套餐名来自 billing-store 的订阅快照，读不到就显示「未订阅 / —」。
 *
 * 两个按钮都是真实入口：打开订阅与积分全屏页（套餐墙 + 积分包都在那一页）。
 */
import type { ReactElement } from 'react'
import { formatCredits } from '../account-format.js'
import type { AccountCreditsView } from '../contracts/account.js'
import { useStudioUi } from './studio-locale.js'

export interface CreditsCardProps {
  /** Host 视图；null = 还没问过（首帧，**不能当成 0**）。 */
  view: AccountCreditsView | null
  /** 是否已登录（client 侧 auth-store）。 */
  signedIn: boolean
  /** 本地模式（未配置账号体系）：整卡隐藏，与登录入口的既有语义一致。 */
  localMode: boolean
  /** 请求在飞：只影响 `aria-busy` / 轻提示，不换数字、不闪骨架。 */
  loading: boolean
  /** client 侧请求失败（连不上 Host）；Host 视图内的 error 是服务端失败。 */
  failure: string | null
  /** 当前套餐名；null = 未订阅，undefined = 还没读到。 */
  planName?: string | null | undefined
  onRefresh(): void
  onSignIn(): void
  /** 打开订阅与积分全屏页（升级套餐）。 */
  onOpenBilling(): void
  /** 打开积分包购买区（当前与升级套餐同一页，按钮语义独立保留）。 */
  onBuyCredits(): void
}

function PlanGlyph(): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8.5 6.2 4h11.6L20 8.5a2.5 2.5 0 0 1 0 5L18 18H6l-2-4.5a2.5 2.5 0 0 1 0-5Z" />
      <path d="M9 8h6" />
    </svg>
  )
}

function SparkGlyph(): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 1.5 9.7 6l4.5 1.6L9.7 9.2 8 13.7 6.3 9.2 1.8 7.6 6.3 6 8 1.5Z" />
    </svg>
  )
}

/** 更新时间 → `HH:MM:SS`；解析失败返回 null（不显示假时间）。 */
function clockOf(iso: string | null): string | null {
  if (iso === null) return null
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return null
  return at.toLocaleTimeString('zh-CN', { hour12: false })
}

export function CreditsCard({
  view, signedIn, localMode, loading, failure, planName,
  onRefresh, onSignIn, onOpenBilling, onBuyCredits,
}: CreditsCardProps): ReactElement | null {
  // hooks 必须在所有 early return 之前调用（React hooks 规则）。
  const { t } = useStudioUi()
  // 未配置账号体系 = 本地模式：没有登录、也就没有余额，整卡隐藏。
  if (localMode) return null

  if (!signedIn) {
    return (
      <div className="csCredits">
        <div className="csCreditsRow csCreditsPlanRow">
          <span className="csCreditsPlan"><PlanGlyph />{t('creditsSignedOutValue')}</span>
          <button type="button" className="csCreditsUpgrade" onClick={onSignIn} title={t('creditsUpgradeTitle')}>
            {t('creditsUpgrade')}
          </button>
        </div>
        <div className="csCreditsRow csCreditsBalanceRow">
          <span className="csCreditsBalanceText"><SparkGlyph />{t('userCreditsLabel')}</span>
          <button type="button" className="csCreditsBuy" onClick={onBuyCredits} title={t('creditsUpgradeTitle')}>
            {t('creditsBuy')}
          </button>
        </div>
      </div>
    )
  }

  // 已登录但管理面被关掉（`businessApiBase` 清空）：没有任何可展示的数字。
  if (view !== null && !view.enabled) return null

  const balance = view?.balance ?? null
  const restricted = view?.disabled === true
  // Host 侧错误优先于 client 侧（前者带服务端错误码，信息更具体）。
  const problem = restricted
    ? t('creditsRestrictedUnavailable')
    : (view?.error?.message ?? failure ?? null)
  const clock = clockOf(view?.fetchedAt ?? null)

  const value = restricted ? '—' : (balance === null ? '—' : formatCredits(balance.available_balance))
  const frozenLine = balance !== null && balance.frozen_balance > 0
    ? t('creditsFrozen', { amount: formatCredits(balance.frozen_balance) })
    : null
  // 提示行只放一条：受限 > 失败 > 冻结。三条都塞会变成一堵小字墙。
  const hint = restricted || problem !== null || frozenLine !== null

  const title = restricted
    ? t('creditsRestrictedTitle')
    : (balance === null
      ? t('creditsReadTitle')
      : t('creditsAvailableTitle', {
        updated: clock === null ? '' : t('creditsUpdated', { clock }),
        action: loading ? t('creditsRefreshing') : t('creditsRefreshHint'),
      }))

  const planText = planName === undefined
    ? '—'
    : (planName === null ? t('billNotSubscribed') : planName)

  return (
    <div className={problem === null ? 'csCredits' : 'csCredits csCreditsStale'}>
      <div className="csCreditsRow csCreditsPlanRow">
        <span className="csCreditsPlan"><PlanGlyph />{planText}</span>
        <button type="button" className="csCreditsUpgrade" onClick={onOpenBilling} title={t('creditsUpgradeTitle')}>
          {t('creditsUpgrade')}
        </button>
      </div>
      <div className="csCreditsRow csCreditsBalanceRow">
        <button
          type="button"
          className="csCreditsRowBtn csCreditsBalanceBtn"
          title={title}
          aria-busy={loading}
          disabled={restricted}
          onClick={onRefresh}
        >
          <SparkGlyph />
          <span>{t('userCreditsLabel')}</span>
          <span className="csCreditsVal">{value}</span>
        </button>
        <button type="button" className="csCreditsBuy" onClick={onBuyCredits} title={t('creditsUpgradeTitle')}>
          {t('creditsBuy')}
        </button>
      </div>
      {hint && (
        <p className={problem === null ? 'csCreditsHint' : 'csCreditsHint csCreditsHintWarn'}>
          {restricted
            ? t('creditsRestrictedUnavailable')
            : (problem !== null
              ? (balance === null ? t('creditsReadFailed') : t('creditsRefreshFailed'))
              : frozenLine)}
        </p>
      )}
    </div>
  )
}
