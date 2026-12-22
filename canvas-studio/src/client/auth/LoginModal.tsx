/**
 * P1 登录闭环：登录弹窗（左渠道 / 右循环视频，对齐产品参考稿）。
 *
 * - 左栏：品牌 logo + 产品名 + 登录说明 + 协议勾选 + Google 主按钮 + 首次登录说明；
 *   不设独立「注册」入口 —— Google OAuth 首次登录自动建号，此前占位 tab 已移除。
 * - 右栏：`<video muted autoplay loop playsinline>`（不静音会被 Chromium 自动播放
 *   策略拦）；资产走 Host 静态路由 `/canvas-studio/auth/video`（包内 assets/login/）。
 * - 流程状态全部来自 auth-store（useSyncExternalStore），本组件不持有登录逻辑。
 *
 * 协议勾选未勾时禁用登录按钮，并以可读文案说明禁用原因（不只靠透明度降权）。
 */
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { LogoMark } from '../brand/LogoMark.js'
import { AUTH_INTRO_VIDEO_URL } from '../api.js'
import { beginGoogleSignIn, getAuthState, subscribeAuth, type AuthState } from './auth-store.js'
import { useStudioUi } from '../studio-locale.js'

export interface LoginModalProps {
  /** 关闭弹窗（点背景 / 关闭按钮 / Esc）。signing-in 期间仍可关：流程继续，不因此中断。 */
  onClose(): void
}

/** Google「G」四色标（inline SVG，公开通用形状）。 */
function GoogleIcon(): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.4 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.7-.4-3.9z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.4 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.6 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.5l6.2 5.2C36.9 40.2 44 35 44 24c0-1.3-.1-2.7-.4-3.9z"/>
    </svg>
  )
}

export function LoginModal(props: LoginModalProps): ReactElement {
  const { t } = useStudioUi()
  const { onClose } = props
  // 登录流程是异步状态机：订阅 store（signing-in / error / notice 都从这里来）。
  const [auth, setAuth] = useState<AuthState>(getAuthState)
  useEffect(() => subscribeAuth(() => { setAuth(getAuthState()) }), [])
  // 协议勾选：登录前置条件，放在主按钮之前，避免「按钮为何不可点」的困惑。
  const [agreed, setAgreed] = useState(false)

  // Esc 关闭（与 SettingsModal 同款）。
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [onClose])

  // 登录成功即自动收起：signed-in 到达时弹窗使命完成（2026-10-15 实测漏了这层
  // 联动，登录成功后弹窗残留）。onClose 幂等（setLoginOpen(false)），重复触发无害。
  const signedIn = auth.status === 'signed-in'
  useEffect(() => {
    if (signedIn) onClose()
  }, [signedIn, onClose])

  const busy = auth.status === 'signing-in'
  const unconfigured = auth.status === 'unconfigured'
  const disabled = !agreed || busy || unconfigured
  const disabledReason = busy
    ? null
    : (unconfigured ? t('loginUnconfiguredHint') : (agreed ? null : t('loginAgreementRequired')))
  const noticeText = auth.noticeModel === null
    ? auth.notice
    : t(auth.noticeModel.key, auth.noticeModel.params)
  const errorText = auth.errorModel === null
    ? auth.error
    : t(auth.errorModel.key, auth.errorModel.params)

  return (
    <div className="csLoginBackdrop" role="presentation" onClick={onClose}>
      <div
        className="csLoginModal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cs-login-title"
        onClick={(event) => { event.stopPropagation() }}
      >
        {/* 左栏：品牌、协议前置、主 CTA 与状态反馈 */}
        <div className="csLoginLeft">
          <button type="button" className="csClose csLoginClose" aria-label={t('loginClose')} onClick={onClose}>
            <span className="csCloseIcon">×</span>
          </button>
          <div className="csLoginBrand">
            <LogoMark size={44} />
            <span className="csLoginBrandName" id="cs-login-title">VideoBuddy</span>
            <span className="csLoginBrandSub">{t('loginBrandSub')}</span>
          </div>
          <p className="csLoginHeading">{t('loginTitle')}</p>
          <label className="csLoginAgreement">
            <input type="checkbox" checked={agreed} onChange={(event) => { setAgreed(event.target.checked) }} />
            <span>
              {t('loginAgreementPrefix')}
              <a href="#" onClick={(event) => { event.preventDefault() }}>{t('loginTerms')}</a>
              {t('loginAgreementAnd')}
              <a href="#" onClick={(event) => { event.preventDefault() }}>{t('loginPrivacy')}</a>
              {t('loginAgreementSuffix')}
            </span>
          </label>
          <button
            type="button"
            className="csLoginCta"
            disabled={disabled}
            onClick={() => { void beginGoogleSignIn() }}
          >
            <span className="csLoginCtaIcon"><GoogleIcon /></span>
            <span>{t('loginGoogleSignIn')}</span>
          </button>
          {disabledReason !== null && <p className="csLoginReason" role="status">{disabledReason}</p>}
          {busy && noticeText !== null && <p className="csLoginNotice" role="status">{noticeText}</p>}
          {errorText !== null && <p className="csLoginError" role="alert">{errorText}</p>}
          <p className="csLoginFirstTime">{t('loginFirstTimeHint')}</p>
        </div>
        {/* 右栏：循环视频（静音自动播放；无声设计，不设控制条） */}
        <div className="csLoginRight">
          <video
            className="csLoginVideo"
            src={AUTH_INTRO_VIDEO_URL}
            autoPlay
            loop
            muted
            playsInline
            aria-hidden="true"
          />
        </div>
      </div>
    </div>
  )
}
