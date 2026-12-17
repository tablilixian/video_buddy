/**
 * CV-069：左栏底部用户卡 + 个人信息 popover（三态常驻，竞品对标 MiniMax Design）。
 *
 * ## 唯一设置入口（2026-12-14 重排）
 *
 * 画布就是这个 app 展示出来的全部功能 ⇒ 设置**只有一张脸**：左下角齿轮 →
 * `SettingsModal`。本组件里的两处重复入口已删除：
 * - 面板内的**主题三态**（与设置页「外观」重复 ⇒ 同一项两处可改，改一处另一处
 *   显示旧值，用户分不清哪个是准的）→ 删，主题只在设置页改；
 * - 面板内的**「设置」行**（与齿轮指向同一个弹窗）→ 删，齿轮常驻。
 *
 * 诚实边界（拍板四项之一）：设置接**真实功能**（现有 SettingsModal）；
 * 积分与订阅已于 2026-11-02 接真实数据（`creditsAvailable` / `subscriptionLabel`
 * 来自 `credits-store` 与 `billing-store`，点行打开订阅页）；记忆管理、教程、
 * 更新日志仍是 **reserved 入口**（挂「待接入」角标，不伪造已生效）；「接入飞书/微信」
 * 照抄竞品「未接入」badge 语义。
 * 假数据**已全部删除**（P1 登录闭环 2026-10-15）：本组件的三态各有明确来源 ——
 * `signed-in` 取真用户（昵称 / 邮箱 / UID 全来自会话）；`signed-out` 用户条整体换成
 * 「登录 / 注册」按钮（onOpenLogin，不渲染面板）；`auth === undefined`（未配置 Supabase）
 * 走「本地模式」中性文案。**任何一态都不显示"别人的名字"** —— 那会读成账号串了。
 *
 * 关闭语义复用 CV-037 教训：window mousedown 命中卡片/面板内部时放行
 * （否则 mousedown 抢先卸载导致点击无效）；Escape 关闭。
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useStudioState, useStudioUi } from './studio-locale.js'
// 积分展示与左栏余额卡共用同一个格式化函数（整数 + 截断，2026-11-02 统一口径）。
import { formatCredits } from '../account-format.js'
import { signOutAuth, type AuthState } from './auth/auth-store.js'

export interface UserCardProps {
  /** 打开 Canvas Studio 设置弹窗（真实功能）—— 全 app 唯一设置入口。 */
  onOpenSettings(): void
  /** 登录态快照（undefined = Supabase 未配置 ⇒ 走「本地模式」中性文案）。 */
  auth?: AuthState | undefined
  /** 打开登录弹窗（未登录态点「登录」按钮）。 */
  onOpenLogin?(): void
  /**
   * 可用积分（已登录且读到余额时）；`null` = 读到失败/从未读到，显示破折号，
   * 不显示假数字。未登录时由组件自己显示「登录后查看」。
   */
  creditsAvailable?: number | null | undefined
  /** 订阅摘要（如「Plus · 生效中」）；`null` = 未订阅。undefined = 还没读到。 */
  subscriptionLabel?: string | null | undefined
  /** 打开订阅与积分全屏页（积分行 / 订阅行的真实入口）。 */
  onOpenBilling?(): void
}

/**
 * 设置齿轮 —— **唯一**物理入口，登录与否都在（登录态放在用户条右侧）。
 *
 * 点它时顺带关掉个人信息面板：两个浮层同时开着会互相盖住，用户要先关一个
 * 才能看另一个。
 */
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
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3.2" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.64 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z" />
      </svg>
    </button>
  )
}

/**
 * 首字母 + 品牌色渐变 SVG 头像（不用图片资源）。
 *
 * DD-08 / R8 起导出：左栏收起态的缩略条要复用**同一个**头像（圆形裁剪靠
 * `.csUserAvatar`，渐变 id 靠 useId）—— 复制一份出来，两处头像迟早分叉
 * （圆角/渐变方向/描边）而没有任何报错提示。
 */
export function LetterAvatar(props: { name: string; size?: number }): ReactElement {
  const initial = props.name.trim().charAt(0).toUpperCase() || 'U'
  const size = props.size ?? 28
  // CR-047：useId 生成唯一渐变 id——bar 头像与面板头像同页各渲染一个实例，
  // 硬编码 id 会违反 HTML 唯一性约束（两处不同颜色时互串）。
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

/**
 * 无身份头像：中性人形剪影（未登录 / 未配置账号体系）。
 *
 * 与 `LetterAvatar` 的关系和它存在的理由一样：**只有一个实现**，用户卡与收起态
 * 缩略条共用。此前这两种状态会借用一个**真人名字的首字**（假数据的遗毒）——
 * 未登录却顶着别人的首字，是同一类误导。底色走 `--cs-shell-2`（与用户条 hover
 * 同源），剪影走宿主次级标签色，两轨主题下都成立。
 */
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
  const { onOpenSettings, auth, onOpenLogin } = props
  const { t: tState } = useStudioState()
  const { t } = useStudioUi()
  const signedIn = auth?.status === 'signed-in' && auth.user !== null
  // 计费两行（2026-11-02 接真数据）：
  //   creditsText —— 已登录且读到余额才显示数字；读到失败显示破折号（**不是 0**，
  //                  0 与「没读到」是两件事，混起来会让用户以为钱没了）；
  //   subscriptionText —— 有订阅「套餐名 · 状态」，没有就「未订阅」。
  const canOpenBilling = signedIn && props.onOpenBilling !== undefined
  const creditsText = !signedIn
    ? t('userCreditsSignedOut')
    : (props.creditsAvailable === undefined || props.creditsAvailable === null
      ? '—'
      : formatCredits(props.creditsAvailable))
  const subscriptionText = !signedIn
    ? t('userCreditsSignedOut')
    : (props.subscriptionLabel === undefined ? '—' : (props.subscriptionLabel ?? t('billNotSubscribed')))
  const subscriptionSubtle = signedIn && props.subscriptionLabel !== undefined && props.subscriptionLabel === null
  const signedOut = auth !== undefined && !signedIn
  // 三态，各自有明确的身份来源（**没有第四种"假身份态"**）：
  //   signedIn  → 真用户：昵称 / 邮箱 / UID 全部来自会话；
  //   signedOut → 用户条整体换成「登录 / 注册」按钮，不渲染面板；
  //   其余（auth === undefined，自托管未配置账号体系）→ 只说事实，不冒充某个人。
  const displayName = signedIn
    ? (auth!.user!.isDefaultName === true ? tState('authDefaultUserName') : auth!.user!.name)
    : tState('accountLocal')
  const [open, setOpen] = useState(false)
  // CV-069 修复：面板 position:fixed（.csProjects overflow-y:auto 会裁剪
  // absolute 子元素——此前面板被裁 + 点击失效），坐标按用户条实测位置计算。
  const rootRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLButtonElement>(null)
  const [panelPos, setPanelPos] = useState<{ left: number; bottom: number } | null>(null)

  const toggle = (): void => setOpen(current => !current)

  // 打开后在 paint 前量用户条位置，用 fixed 精确对齐。位置是可选的兜底：
  // 面板渲染**不依赖** panelPos（门控已去掉），只要 onClick 触发就会弹出，
  // 位置先 fallback 再被本次排版期修正，杜绝「state 时序导致打不开」。
  useLayoutEffect(() => {
    if (!open || barRef.current === null) return
    const rect = barRef.current.getBoundingClientRect()
    setPanelPos({ left: rect.left, bottom: window.innerHeight - rect.top + 8 })
  }, [open])

  // CR-048：面板打开期间窗口 resize / 侧栏滚动会改变用户条位置——监听并重算，
  // 否则 fixed 面板会对不上触发按钮。
  useEffect(() => {
    if (!open) return
    const recompute = (): void => {
      if (barRef.current === null) return
      const rect = barRef.current.getBoundingClientRect()
      setPanelPos({ left: rect.left, bottom: window.innerHeight - rect.top + 8 })
    }
    window.addEventListener('resize', recompute)
    // scroll 不冒泡——用捕获阶段监听所有容器的滚动（含 .csProjects 侧栏）。
    window.addEventListener('scroll', recompute, true)
    return () => {
      window.removeEventListener('resize', recompute)
      window.removeEventListener('scroll', recompute, true)
    }
  }, [open])

  // 关闭语义：window pointerdown 命中卡片内部时放行（CV-037 教训）；Escape 关闭。
  // 用 pointerdown 而不是 mousedown：画布表面在 pointerdown 上 preventDefault，
  // 按规范会抑制兼容性 mousedown —— 挂 mousedown 的关闭监听永远等不到事件
  // （CV-167 教训：右键菜单点空白关不掉的根因）。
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

  return (
    <div className="csUser" ref={rootRef}>
      {/* P1 登录闭环：未登录态 → 用户条切换为「登录」入口（面板不渲染）。
          signing-in 也走这里（弹窗自己显示进度，用户条保持登录入口可再点）。 */}
      {signedOut && (
        <div className="csUserSigninRow">
          <button
            type="button"
            className="csUserBar csUserBarSignin"
            onClick={() => { onOpenLogin?.() }}
          >
            <span className="csUserBarSigninLabel">{t('userSignInLabel')}</span>
          </button>
          {/* 未登录态不渲染用户面板（面板是身份/账号信息，未登录没有可显示的内容），
              但设置入口不能随面板一起消失 —— 用独立齿轮按钮承接。 */}
          <SettingsGear onOpen={() => { onOpenSettings() }} />
        </div>
      )}
      {/* 未登录态**不渲染面板**：用户条本身就是「登录 / 注册」入口，再补一个只写着
          「去登录」的面板等于两套入口。此前这里有一条面板分支，头部填的是假身份
          （未登录却顶着别人的名字 + 假 UID）—— 随假数据一并删除，不留空壳。 */}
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
          <div className="csUserHead">
            {signedIn ? <LetterAvatar name={displayName} size={40} /> : <GuestAvatar size={40} />}
            <div className="csUserHeadMeta">
              <span className="csUserName">{displayName}</span>
              <span className="csUserUid">
                {signedIn ? t('userUidValue', { id: auth!.user!.userId }) : tState('localHint')}
              </span>
            </div>
          </div>
          <div className="csUserRow">
            <span className="csUserRowLabel">{signedIn ? t('userEmailLabel') : t('userAccountSystem')}</span>
            <span className="csUserValue">
              {signedIn ? (auth!.user!.email ?? '—') : <span className="csUserBadge">{t('userNotConfigured')}</span>}
            </span>
          </div>
          {/* 积分余额：已登录读真实余额（整数展示，与左栏余额卡同一个 formatCredits），
              未登录显示「登录后查看」；点整行进订阅页。 */}
          <button
            type="button"
            className="csUserRow csUserEntry"
            {...(canOpenBilling && props.onOpenBilling !== undefined ? { onClick: props.onOpenBilling } : { disabled: true })}
            title={signedIn ? t('userViewSubscriptionCredits') : t('userViewCreditsTitle')}
          >
            <span className="csUserRowLabel">{t('userCreditsLabel')}</span>
            <span className="csUserValue">
              <span className="csUserCredits">✦ {creditsText}</span>
              {canOpenBilling && <span className="csUserChevron">›</span>}
            </span>
          </button>
          {/* 订阅：有订阅显示「套餐名 · 状态」，无订阅显示「未订阅」（不是「待接入」）。 */}
          <button
            type="button"
            className="csUserRow csUserEntry"
            {...(canOpenBilling && props.onOpenBilling !== undefined ? { onClick: props.onOpenBilling } : { disabled: true })}
            title={signedIn ? t('userViewSubscriptionPlan') : t('userViewSubscriptionTitle')}
          >
            <span className="csUserRowLabel">{t('userSubscriptionLabel')}</span>
            <span className="csUserValue">
              <span className={subscriptionSubtle ? 'csUserSubtle' : 'csUserPlan'}>{subscriptionText}</span>
              {canOpenBilling && <span className="csUserChevron">›</span>}
            </span>
          </button>
          {/* 主题三态已删（2026-12-14）：主题只在设置页「外观」里改 ——
              同一项两处可改，用户改一处、另一处显示旧值，分不清哪个是准的。 */}
          <div className="csUserGroup">
            <span className="csUserGroupLabel">{t('userHelpLabel')}</span>
            <button type="button" className="csUserEntry" disabled title={t('userMemoryTitle')}>
              <span className="csUserRowLabel">{t('userMemoryLabel')}</span>
              <span className="csUserValue"><span className="csReserved">{t('userReserved')}</span><span className="csUserChevron">›</span></span>
            </button>
            <button type="button" className="csUserEntry" disabled title={t('userExternalTitle')}>
              <span className="csUserRowLabel">{t('userExternalLabel')}</span>
              <span className="csUserValue"><span className="csUserBadge">{t('userNotConnected')}</span><span className="csUserChevron">›</span></span>
            </button>
            <button type="button" className="csUserEntry" disabled title={t('userTutorialTitle')}>
              <span className="csUserRowLabel">{t('userTutorialLabel')}</span>
              <span className="csUserValue"><span className="csReserved">{t('userReserved')}</span><span className="csUserChevron">›</span></span>
            </button>
            <button type="button" className="csUserEntry" disabled title={t('userChangelogTitle')}>
              <span className="csUserRowLabel">{t('userChangelogLabel')}</span>
              <span className="csUserValue"><span className="csReserved">{t('userReserved')}</span><span className="csUserChevron">›</span></span>
            </button>
          </div>
          {/* P1 登录闭环：已登录才出现；signOut 经 store 收尾（清本地会话 + 推 Host）。 */}
          {signedIn && (
            <button
              type="button"
              className="csUserEntry csUserSignout"
              onClick={() => { setOpen(false); void signOutAuth() }}
            >
              <span className="csUserRowLabel">{t('userSignOut')}</span>
              <span className="csUserChevron">›</span>
            </button>
          )}
          {/* 面板内的「设置」行已删（2026-12-14）：设置入口统一为左下角齿轮，
              两处指向同一个弹窗属于重复入口。 */}
        </div>
      )}
      {/* CV-069：单个用户条按钮（点开面板）。
          2026-12-14：设置齿轮**常驻**在用户条右侧（登录与否都在）——
          画布就是这个 app 的全部界面，设置只允许一个入口。
          P1 登录闭环：已登录 / 未配置账号体系（本地模式）显示用户条；未登录态见上方登录按钮。 */}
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
              {/* DD-08 / R6：副行取**真实存在**的账号信息（已登录 = 邮箱；本地模式 = 未配置说明）。
                  积分 / 订阅 / 记忆仍是 reserved，按 CV-069 的诚实边界留在面板内部。 */}
              <span className="csUserBarSub">{signedIn ? (auth!.user!.email ?? displayName) : tState('localHint')}</span>
            </span>
          </button>
          <SettingsGear onOpen={() => { setOpen(false); onOpenSettings() }} />
        </div>
      )}
    </div>
  )
}
