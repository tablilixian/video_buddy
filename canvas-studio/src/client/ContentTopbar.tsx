/**
 * 2026-12-21 首页改版 · 内容区顶栏（大厅专属）。
 *
 * 只放大厅（`mode === 'lobby'`）主栏顶部，work 态仍由 .csCanvas 内的
 * CanvasToolbar 承担。内容全部来自真实状态：
 * - 积分余额：`creditsState.view`（Host `/v1/credits/balance`，未读到显示 `—` 不造假）；
 * - 「升级套餐」：打开订阅与积分全屏页（BillingPage，真实入口）；
 * - 主题切换：太阳 / 月亮按钮调 `ctx.theme.setTheme('light' | 'dark')`（走 StudioFrame 传进来的回调）；
 * - 头像：已登录显示真名首字（LetterAvatar），未登录显示访客头像；点它打开左栏用户面板。
 *
 * 明确**不渲染**：全局搜索、邀请有礼、通知中心、活动入口 —— 后端尚未就绪的入口
 * 一律不摆（见交接文档 §2.3）。本地模式（未配置账号体系）连积分/升级都不渲染。
 */
import type { ReactElement } from 'react'
import { formatCredits } from '../account-format.js'
import type { AccountCreditsView } from '../contracts/account.js'
import { LetterAvatar, GuestAvatar } from './UserCard.js'
import { useStudioUi } from './studio-locale.js'

export interface ContentTopbarProps {
  /** 已登录（auth.status === 'signed-in'）。 */
  signedIn: boolean
  /** 本地模式（auth.status === 'unconfigured'）：账号与计费都不适用。 */
  localMode: boolean
  userName?: string | undefined
  creditsView: AccountCreditsView | null
  creditsLoading: boolean
  creditsFailure: string | null
  planName: string | null | undefined
  /** 当前是否亮色主题（决定按钮显示月亮还是太阳）。 */
  themeLight: boolean
  onToggleTheme(): void
  onOpenBilling(): void
  onOpenUser(): void
}

function BoltGlyph(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path d="M11.2 1.8 4.4 11h4.2l-1 7.2L14.9 8.6h-4.3l.6-6.8Z" />
    </svg>
  )
}

function SunGlyph(): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <circle cx="10" cy="10" r="3.6" />
      <path d="M10 2.4v2M10 15.6v2M2.4 10h2M15.6 10h2M4.6 4.6l1.4 1.4M14 14l1.4 1.4M15.4 4.6 14 6M6 14l-1.4 1.4" />
    </svg>
  )
}

function MoonGlyph(): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16.4 12.4A6.8 6.8 0 0 1 7.6 3.6a6.8 6.8 0 1 0 8.8 8.8Z" />
    </svg>
  )
}

export function ContentTopbar(props: ContentTopbarProps): ReactElement {
  const {
    signedIn, localMode, userName, creditsView, creditsLoading, creditsFailure,
    themeLight, onToggleTheme, onOpenBilling, onOpenUser,
  } = props
  const { t } = useStudioUi()
  // 余额：只认 Host 视图的 available_balance（enabled 且已读到才显示数字）。
  const balanceText = creditsView !== null && creditsView.enabled && creditsView.balance !== null
    ? formatCredits(creditsView.balance.available_balance)
    : '—'
  const stale = creditsFailure !== null || (creditsView?.error != null)
  const themeLabel = themeLight ? t('topbarThemeDark') : t('topbarThemeLight')
  return (
    <header className="csTopbar">
      <div className="csTopbarLeft">
        <span className="csTopbarCrumb">{t('navHome')}</span>
      </div>
      <div className="csTopbarActions">
        {!localMode && (
          <>
            <button
              type="button"
              className={stale ? 'csTopbarPill csTopbarPillStale' : 'csTopbarPill'}
              title={t('topbarCreditsTitle')}
              aria-busy={creditsLoading}
              onClick={onOpenBilling}
            >
              <BoltGlyph />
              <b className="csTopbarPillNum">{balanceText}</b>
              <span className="csTopbarPillUnit">{t('creditsUnit')}</span>
            </button>
            <button type="button" className="csTopbarUpgrade" onClick={onOpenBilling}>
              {t('creditsUpgrade')}
            </button>
          </>
        )}
        <button
          type="button"
          className="csTopbarIconBtn"
          title={themeLabel}
          aria-label={themeLabel}
          onClick={onToggleTheme}
        >
          {themeLight ? <MoonGlyph /> : <SunGlyph />}
        </button>
        <button
          type="button"
          className="csTopbarAvatar"
          title={signedIn && userName !== undefined ? userName : t('topbarAccount')}
          aria-label={t('topbarAccount')}
          onClick={onOpenUser}
        >
          {signedIn ? <LetterAvatar name={userName ?? ''} size={28} /> : <GuestAvatar size={28} />}
        </button>
      </div>
    </header>
  )
}
