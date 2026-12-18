/**
 * CV-069：左栏底部用户卡 + 个人信息 popover（三态常驻，竞品对标 MiniMax Design）。
 *
 * ## 2026-12-18 用户面板收口
 *
 * - 弹层整体上移，底部账户条（头像 + 姓名 + 邮箱）完整露出；
 * - 套餐 / 积分卡从左侧栏搬进弹层（同一个 CreditsCard，不再两处显示）；
 * - 面板内恢复「设置」行，底部账户条不再挂齿轮（未登录态仍保留独立齿轮，
 *   否则没有面板可点）；
 * - 设置页的「外观」页签迁到面板内，只保留亮暗模式 + 多语言，品牌配色不进来；
 * - 未接入项（记忆 / 外部接入 / 教程 / 更新日志）全部隐藏 —— 不摆不能点的入口。
 *
 * 三态各有明确来源：signed-in 取真用户；signed-out 用户条换成登录按钮；
 * auth === undefined（未配置 Supabase）走「本地模式」中性文案。任何一态都不显示
 * 别人的名字。
 *
 * 关闭语义复用 CV-037 教训：window pointerdown 命中卡片/面板内部时放行；Escape 关闭。
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import type { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
import { useStudioState, useStudioUi, setStudioLocale, useStudioLocale } from './studio-locale.js'
import type { AccountCreditsView } from '../contracts/account.js'
import { signOutAuth, type AuthState } from './auth/auth-store.js'
import { CreditsCard } from './CreditsCard.js'

/**
 * 弹层底边与用户条顶部的间距。
 *
 * 参考图是「贴近但不遮住」账户条，16px 已经足够完整露出头像 + 名称 + 邮箱；
 * 不再额外堆叠 LIFT —— 那会在测量路径修好后把面板抬到悬空。
 */
const USER_PANEL_GAP = 16

export interface UserCardProps {
  /** 打开 Canvas Studio 设置弹窗（面板内「设置」行）。 */
  onOpenSettings(): void
  /** 登录态快照（undefined = Supabase 未配置 ⇒ 走「本地模式」中性文案）。 */
  auth?: AuthState | undefined
  /** 打开登录弹窗（未登录态点「登录」按钮）。 */
  onOpenLogin?(): void
  /** 积分余额 Host 视图（null = 首帧还没读到）。 */
  creditsView?: AccountCreditsView | null
  /** 余额请求在飞。 */
  creditsLoading?: boolean
  /** 余额请求失败信息。 */
  creditsFailure?: string | null
  /** 点积分数字强刷余额。 */
  onRefreshCredits?(): void
  /** 当前套餐名；null = 未订阅，undefined = 还没读到。 */
  planName?: string | null | undefined
  /** 打开订阅与积分全屏页。 */
  onOpenBilling?(): void
  /** 打开积分包购买区（当前与订阅页同页）。 */
  onBuyCredits?(): void
  /** 宿主主题运行时（外观面板的亮暗模式切换）。 */
  theme: ThemeRuntime
}

/** 齿轮图标：未登录态独立入口 / 已登录态面板内「设置」行共用同一个 SVG。 */
function GearGlyph(): ReactElement {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.64 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z" />
    </svg>
  )
}

/**
 * 设置齿轮 —— **未登录态唯一入口**。
 *
 * 已登录态齿轮收进面板内「设置」行（参考图 1），账户条只保留身份信息；
 * 未登录态没有面板可开，齿轮必须独立留在账户条右侧。
 */
function AppearanceGlyph(): ReactElement {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.9 1.4-1.9-.4-1 .2-1.9 1.3-1.9h1.7A3.6 3.6 0 0 0 20 13.6C20 7.7 16.6 3 12 3Z" />
      <circle cx="7.6" cy="11.2" r="1" fill="currentColor" stroke="none" />
      <circle cx="10.4" cy="7.3" r="1" fill="currentColor" stroke="none" />
      <circle cx="15.2" cy="7.8" r="1" fill="currentColor" stroke="none" />
    </svg>
  )
}

function SignoutGlyph(): ReactElement {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4" />
      <path d="M14 8l4 4-4 4M18 12H9" />
    </svg>
  )
}

function SettingsGear(props: { onOpen: () => void }): ReactElement {
  const { t } = useStudioUi()
  return (
    <button
      type="button"
      className="csUserSettingsBtn"
      aria-label={t('setNavTitle')}
      title={t('setNavTitle')}
      onClick={props.onOpen}
    >
      <GearGlyph />
    </button>
  )
}

/**
 * 首字母 + 品牌色渐变 SVG 头像（不用图片资源）。
 *
 * DD-08 / R8 起导出：左栏收起态的缩略条要复用**同一个**头像（圆形裁剪靠
 * `.csUserAvatar`，渐变 id 靠 useId）—— 复制一份出来，两处头像迟早分叉。
 */
export function LetterAvatar(props: { name: string; size?: number }): ReactElement {
  const initial = props.name.trim().charAt(0).toUpperCase() || 'U'
  const size = props.size ?? 28
  const gradientId = useId()
  return (
    <svg className="csUserAvatar" width={size} height={size} viewBox="0 0 36 36" aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--cs-accent, #6c5ce7)" />
          <stop offset="100%" stopColor="color-mix(in srgb, var(--cs-accent, #6c5ce7) 60%, #000)" />
        </linearGradient>
      </defs>
      <circle cx="18" cy="18" r="18" fill={`url(#${gradientId})`} />
      <text x="18" y="24" textAnchor="middle" fontSize="16" fontWeight="600" fill="#fff">{initial}</text>
    </svg>
  )
}

/** 无身份头像：中性人形剪影（未登录 / 未配置账号体系）。 */
export function GuestAvatar(props: { size?: number }): ReactElement {
  const size = props.size ?? 28
  return (
    <svg className="csUserAvatar" width={size} height={size} viewBox="0 0 36 36" aria-hidden="true">
      <circle cx="18" cy="18" r="18" fill="var(--cs-shell-2, var(--dsw-alias-bg-layer-1))" />
      <circle cx="18" cy="14.4" r="5.2" fill="var(--dsw-alias-label-tertiary)" />
      <path
        d="M8.6 31c1.5-5.2 5.1-7.8 9.4-7.8s7.9 2.6 9.4 7.8z"
        fill="var(--dsw-alias-label-tertiary)"
      />
    </svg>
  )
}

export function UserCard(props: UserCardProps): ReactElement {
  const { onOpenSettings, auth, onOpenLogin, theme } = props
  const { t: tState } = useStudioState()
  const { t } = useStudioUi()
  const signedIn = auth?.status === 'signed-in' && auth.user !== null
  const signedOut = auth !== undefined && !signedIn

  const displayName = signedIn
    ? (auth!.user!.isDefaultName === true ? tState('authDefaultUserName') : auth!.user!.name)
    : tState('accountLocal')

  const [open, setOpen] = useState(false)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const [panelPos, setPanelPos] = useState<{ left: number; bottom: number } | null>(null)

  const toggle = (): void => setOpen(current => !current)

  const measure = (): void => {
    if (rootRef.current === null) return
    const userRect = rootRef.current.getBoundingClientRect()
    // 从 root 内实时取用户条，不再依赖一个可能没绑上的 barRef —— 之前正是
    // barRef.current === null 让整个 measure() 提前返回，面板一直吃 bottom:24。
    const barRect = rootRef.current.querySelector<HTMLButtonElement>('.csUserBar')?.getBoundingClientRect() ?? userRect
    // 锚点锁的是弹层底边：bottom 越大，底边越高。16px 间距 = 参考图的贴近效果。
    const bottom = Math.min(
      window.innerHeight - 16,
      window.innerHeight - barRect.top + USER_PANEL_GAP,
    )
    setPanelPos({ left: barRect.left, bottom })
  }

  useLayoutEffect(() => { if (open) measure() }, [open])
  useEffect(() => {
    if (!open) return
    const recompute = (): void => { measure() }
    window.addEventListener('resize', recompute)
    window.addEventListener('scroll', recompute, true)
    return () => {
      window.removeEventListener('resize', recompute)
      window.removeEventListener('scroll', recompute, true)
    }
  }, [open])
  useEffect(() => { if (!open) setAppearanceOpen(false) }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current !== null && event.target instanceof Node && rootRef.current.contains(event.target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // ── 外观：亮暗模式（ThemeRuntime）+ 多语言（LocaleRuntime）──
  // ThemeRuntime 不暴露 subscribe，沿用设置页原有做法：setTheme 同步 publish，
  // onClick 后强制重渲染，并用 rAF 兜宿主异步刷 body 的 race。
  const subscribe = useMemo(() => (listener: () => void) => {
    void listener
    return () => { /* ThemeRuntime 不暴露订阅；由 onClick 的 forceTick 驱动 */ }
  }, [])
  const getSnapshot = useMemo(() => () => theme.getTheme(), [theme])
  const themeSnap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const [, forceTick] = useState(0)
  const selectTheme = (id: string): void => {
    theme.setTheme(id)
    forceTick((n) => n + 1)
    requestAnimationFrame(() => { forceTick((n) => n + 1) })
  }
  const themeLabel = (id: string): string => {
    if (id === 'light') return t('setThemeLight')
    if (id === 'dark') return t('setThemeDark')
    if (id === 'system') return t('setThemeSystem')
    return id
  }
  const themeOptions = [
    ...themeSnap.themes.map(definition => ({ id: definition.id, label: themeLabel(definition.id) })),
    { id: 'system', label: t('setThemeSystem') },
  ]
  const activeTheme = themeSnap.preference === 'system' ? 'system' : themeSnap.active.id
  const { snapshot: localeSnapshot } = useStudioLocale()
  const localeOptions = localeSnapshot.locales.map(definition => ({ id: definition.id, label: definition.label }))

  const openBilling = props.onOpenBilling ?? (() => {})
  const buyCredits = props.onBuyCredits ?? openBilling
  const refreshCredits = props.onRefreshCredits ?? (() => {})

  return (
    <div className="csUser" ref={rootRef}>
      {signedOut && (
        <div className="csUserSigninRow">
          <button
            type="button"
            className="csUserBar csUserBarSignin"
            onClick={() => { onOpenLogin?.() }}
          >
            <span className="csUserBarSigninLabel">{t('userSignInLabel')}</span>
          </button>
          {/* 未登录态没有面板可开，齿轮独立保留。 */}
          <SettingsGear onOpen={() => { onOpenSettings() }} />
        </div>
      )}
      {!signedOut && open && (
        <div
          className="csUserPanel"
          role="dialog"
          aria-label={t('userInfoAria')}
          style={{
            left: panelPos?.left ?? 12,
            bottom: panelPos?.bottom ?? 24,
          }}
        >
          {appearanceOpen ? (
            <>
              <button type="button" className="csUserEntry csUserBack" onClick={() => setAppearanceOpen(false)}>
                <span className="csUserRowLabel">‹ {t('userAppearanceLabel')}</span>
              </button>
              <div className="csUserGroup">
                <span className="csUserGroupLabel">{t('userThemeModeLabel')}</span>
                <div className="csUserAppearanceOptions">
                  {themeOptions.map(option => (
                    <button
                      key={option.id}
                      type="button"
                      className={activeTheme === option.id ? 'csUserAppearanceBtn csUserAppearanceActive' : 'csUserAppearanceBtn'}
                      onClick={() => { selectTheme(option.id) }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <span className="csUserGroupLabel">{t('userLanguageLabel')}</span>
                <div className="csUserAppearanceOptions">
                  {localeOptions.map(option => (
                    <button
                      key={option.id}
                      type="button"
                      className={localeSnapshot.active === option.id ? 'csUserAppearanceBtn csUserAppearanceActive' : 'csUserAppearanceBtn'}
                      onClick={() => { setStudioLocale(option.id) }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* 参考图布局：头像居中，下面只放账号标识（邮箱）；UID 不再露出。 */}
              <div className="csUserHead">
                {signedIn ? <LetterAvatar name={displayName} size={52} /> : <GuestAvatar size={52} />}
                <span className="csUserAccount">
                  {signedIn ? (auth!.user!.email ?? displayName) : tState('localHint')}
                </span>
              </div>
              {/* 套餐 / 积分卡：从左侧栏搬入，整卡只在登录态面板里出现。 */}
              {signedIn && (
                <CreditsCard
                  view={props.creditsView ?? null}
                  signedIn={signedIn}
                  localMode={false}
                  loading={props.creditsLoading ?? false}
                  failure={props.creditsFailure ?? null}
                  planName={props.planName}
                  onRefresh={refreshCredits}
                  onSignIn={() => { setOpen(false); onOpenLogin?.() }}
                  onOpenBilling={openBilling}
                  onBuyCredits={buyCredits}
                />
              )}
              <div className="csUserGroup">
                <button
                  type="button"
                  className="csUserEntry"
                  onClick={() => { setOpen(false); onOpenSettings() }}
                >
                  <span className="csUserEntryLeft"><span className="csUserEntryIcon"><GearGlyph /></span><span className="csUserRowLabel">{t('setNavTitle')}</span></span>
                  <span className="csUserChevron">›</span>
                </button>
                <button type="button" className="csUserEntry" onClick={() => { setAppearanceOpen(true) }}>
                  <span className="csUserEntryLeft"><span className="csUserEntryIcon"><AppearanceGlyph /></span><span className="csUserRowLabel">{t('userAppearanceLabel')}</span></span>
                  <span className="csUserChevron">›</span>
                </button>
              </div>
              {signedIn && (
                <div className="csUserGroup">
                  <button
                    type="button"
                    className="csUserEntry csUserSignout"
                    onClick={() => { setOpen(false); void signOutAuth() }}
                  >
                    <span className="csUserEntryLeft"><span className="csUserEntryIcon"><SignoutGlyph /></span><span className="csUserRowLabel">{t('userSignOut')}</span></span>
                    <span className="csUserChevron">›</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {!signedOut && (
        <div className="csUserBarRow">
          <button
            type="button"
            className="csUserBar"
            aria-expanded={open}
            onClick={toggle}
          >
            {signedIn ? <LetterAvatar name={displayName} size={30} /> : <GuestAvatar size={30} />}
            <span className="csUserBarMeta">
              <span className="csUserBarName">{displayName}</span>
              <span className="csUserBarSub">{signedIn ? (auth!.user!.email ?? displayName) : tState('localHint')}</span>
            </span>
          </button>
        </div>
      )}
    </div>
  )
}
