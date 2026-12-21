/**
 * 大厅首屏 Hero（2026-12-21 改版）。
 *
 * 结构：问候行（小字，身份 + 语言切换真值经 `useStudioLocale`）→ 居中主标题
 * 「把灵感，拍成片」（后半句走渐变）→ 副文案 → 资产库入口（`csWelcomeSample`）。
 *
 * 守卫约定（`tests/studio-locale.test.mjs` / `tests/user-identity-switch.test.mjs`
 * / `tests/visual-tokens.test.mjs`）：
 * - 问候整句必须是 `t('greeting', { name: greet, welcome: t('welcome') })`，且渲染在
 *   `<p className="csLobbyGreet">` 里（`userName` 未传时兜底 `t('greet')`）；
 * - tagline 必须经 `t('tagline', { tagline: ... })` 渲染（视觉上作为屏幕阅读器描述，
 *   不重复占据首屏）；
 * - 资产库按钮必须保留 `csWelcomeSample` 类名并经 `t('library')` 渲染。
 *
 * 首屏的其余内容（输入卡、今日灵感、流水线、案例、技能网格）是独立组件：
 * 输入卡是宿主 `.csChat`（常驻挂载，由 StudioFrame 的 CSS grid 重排到 Hero 下方），
 * 其余在 `<LobbySections>`。
 */
import type { ReactElement } from 'react'
import { BRAND } from '../brand-copy.js'
import { useStudioLocale } from './studio-locale.js'

export interface LobbyHeroProps {
  onOpenLibrary: () => void
  userName?: string | undefined
}

export function LobbyHero({ onOpenLibrary, userName }: LobbyHeroProps): ReactElement {
  const { t, snapshot } = useStudioLocale()
  const isEnglish = snapshot.active === 'en'
  const greet = userName !== undefined && userName !== '' ? userName : t('greet')
  return (
    <section className="csLobbyHero">
      <p className="csLobbyGreet">{t('greeting', { name: greet, welcome: t('welcome') })}</p>
      <h1 className="csHeroTitle">
        {t('heroTitleLead')}
        <span className="csHeroGrad">{t('heroTitleGrad')}</span>
      </h1>
      <p className="csHeroSub">{t('heroSub')}</p>
      <p className="csLobbyTagline">{t('tagline', { tagline: isEnglish ? BRAND.tagline : BRAND.taglineZh })}</p>
      <div className="csLobbyActions">
        <div className="csLobbyButtons">
          <button type="button" className="csWelcomeSample" onClick={onOpenLibrary}>
            <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 6.2A1.7 1.7 0 0 1 4.7 4.5h3.2l1.6 1.8h5.8A1.7 1.7 0 0 1 17 8v6.3a1.7 1.7 0 0 1-1.7 1.7H4.7A1.7 1.7 0 0 1 3 14.3V6.2Z" />
            </svg>
            {t('library')}
          </button>
        </div>
      </div>
    </section>
  )
}
