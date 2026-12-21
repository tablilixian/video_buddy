/**
 * 2026-12-21 首页改版 · 推荐案例画廊。
 *
 * 桌面 5 列、窄屏 3 / 2 列（容器查询，见 styles.ts `.csCaseGrid`）。每张卡：
 * 16:10 缩略图（首帧静态封面 `poster-*.gif` 打底，卡片进入视口即自动挂载动态 GIF
 * 自动播放，离开视口卸载；hover / focus 兜底强制播放；prefers-reduced-motion 下
 * 只留静态封面）+ 「官方示例」角标 + 模型 / 风格标签 + hover 播放提示。
 * 点任意卡在该卡上方挂载 `CasePreviewModal`（卸载即释放媒体）。
 *
 * 数据来自 `src/lobby-showcase.ts` 的 `LOBBY_CASES`（全部对应仓库内官方技能
 * 演示素材，不伪造案例）；「官方活动」Tab 只在 `LOBBY_EVENTS` 非空时出现。
 */
import { useState } from 'react'
import type { ReactElement } from 'react'
import { LOBBY_CASES, LOBBY_EVENTS, type LobbyCase } from '../lobby-showcase.js'
import { CasePreviewModal } from './CasePreviewModal.js'
import { useStudioUi } from './studio-locale.js'
import { useInView } from './use-in-view.js'

export interface CaseGalleryProps {
  onUseSkill(skillName: string): void
  onFillPrompt(text: string): void
}

function CaseCard(props: {
  item: LobbyCase
  isEn: boolean
  onOpen(): void
}): ReactElement {
  const { item, isEn, onOpen } = props
  const { t } = useStudioUi()
  const [playing, setPlaying] = useState(false)
  const [cardRef, inView] = useInView<HTMLButtonElement>()
  // 2026-12-21：进入视口自动播放演示（不再等 hover）；hover / focus 兜底强制播。
  const live = inView || playing
  const title = isEn ? item.titleEn : item.titleZh
  const style = isEn ? item.styleEn : item.styleZh
  return (
    <button
      ref={cardRef}
      type="button"
      className="csCaseCard"
      title={t('casePlayTitle')}
      onClick={onOpen}
      onMouseEnter={() => { setPlaying(true) }}
      onMouseLeave={() => { setPlaying(false) }}
      onFocus={() => { setPlaying(true) }}
      onBlur={() => { setPlaying(false) }}
    >
      <span className="csCaseThumb">
        <img className="csCaseThumbImg" src={`/canvas-studio/style-demos/${item.poster}`} alt="" draggable={false} loading="lazy" />
        {live && (
          <img
            className="csCaseThumbLive"
            src={`/canvas-studio/style-demos/${item.demo}`}
            alt=""
            draggable={false}
          />
        )}
        <span className="csCaseShade" aria-hidden="true" />
        <span className="csCaseBadge">{t('caseBadgeOfficial')}</span>
        <span className="csCasePlay" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
            <path d="M5 3.4v9.2l7.4-4.6L5 3.4Z" />
          </svg>
        </span>
      </span>
      <span className="csCaseMeta">
        <span className="csCaseTitle">{title}</span>
        <span className="csCaseSub">
          <b>{item.modelLabel}</b>
          <i aria-hidden="true" />
          <span>{style}</span>
        </span>
      </span>
    </button>
  )
}

export function CaseGallery(props: CaseGalleryProps): ReactElement {
  const { onUseSkill, onFillPrompt } = props
  const { t, snapshot } = useStudioUi()
  const isEn = snapshot.active === 'en'
  const [tab, setTab] = useState<'cases' | 'events'>('cases')
  const [active, setActive] = useState<LobbyCase | null>(null)
  const hasEvents = LOBBY_EVENTS.length > 0
  return (
    <section className="csLobbySection" aria-label={t('casesTitle')}>
      <header className="csLobbySectionHead">
        <div className="csLobbySectionLeft">
          <h2 className="csLobbySectionTitle">
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
              <rect x="2.6" y="4.4" width="14.8" height="11.2" rx="2" />
              <path d="M2.8 8h14.4M7 4.6l-1.4 3.2M11 4.6l-1.4 3.2M15 4.6l-1.4 3.2" />
            </svg>
            {t('casesTitle')}
          </h2>
          <span className="csLobbyPill">{t('casesOfficialPill')}</span>
          {hasEvents && (
            <div className="csLobbyTabs" role="tablist" aria-label={t('casesTitle')}>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'cases'}
                className={tab === 'cases' ? 'csLobbyTab csLobbyTabActive' : 'csLobbyTab'}
                onClick={() => { setTab('cases') }}
              >
                {t('casesTabCases')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'events'}
                className={tab === 'events' ? 'csLobbyTab csLobbyTabActive' : 'csLobbyTab'}
                onClick={() => { setTab('events') }}
              >
                {t('casesTabEvents')}
              </button>
            </div>
          )}
          <span className="csLobbySectionHint">{t('casesHint')}</span>
        </div>
      </header>
      {tab === 'cases' || !hasEvents ? (
        <div className="csCaseGrid">
          {LOBBY_CASES.map(item => (
            <CaseCard key={item.id} item={item} isEn={isEn} onOpen={() => { setActive(item) }} />
          ))}
        </div>
      ) : (
        <div className="csEventGrid">
          {LOBBY_EVENTS.map(event => (
            <a key={event.id} className="csEventCard" href={event.href}>
              <span className="csEventTag">{isEn ? event.tagEn : event.tagZh}</span>
              <span className="csEventTitle">{isEn ? event.titleEn : event.titleZh}</span>
              <span className="csEventDesc">{isEn ? event.descEn : event.descZh}</span>
            </a>
          ))}
        </div>
      )}
      {active !== null && (
        <CasePreviewModal
          item={active}
          isEn={isEn}
          onClose={() => { setActive(null) }}
          onUseSkill={(skillName) => { setActive(null); onUseSkill(skillName) }}
          onUseReference={(prompt) => { setActive(null); onFillPrompt(prompt) }}
        />
      )}
    </section>
  )
}
