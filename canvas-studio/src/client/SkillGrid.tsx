/**
 * 2026-12-21 首页改版 · 推荐技能网格（替换原横滚 SkillCarousel 在首页的位置）。
 *
 * - 桌面 4 列 × 2 行、平板 2 列（CSS grid `auto-fill` + 最小列宽，见 styles.ts）；
 * - 分类 chips：全部 / 品牌营销 / 动画 / 游戏 / 知识科普 / 风格实验，选中态走
 *   `aria-pressed`（不另造选中类）；分组映射见 `src/lobby-showcase.ts`；
 * - 卡：横向 84×56 缩略图 + 标题（含 H3 角标）+ 简介 + 标签（分类 / 试跑）。
 *   缩略图首帧静态封面打底，卡片进入视口即自动挂载动态 GIF 自动播放，离开视口
 *   卸载；hover / focus 兜底强制播（prefers-reduced-motion 下只留静态封面）；
 * - **整卡是按钮**：点击走 `onActivate(entry)`（与「使用」按钮同一入口：插技能
 *   chip 并聚焦宿主输入框；work 态同时装载到项目）；
 * - 右上「技能广场」→ `onOpenAll()` 开既有 SkillMarket 全屏页。
 */
import { useState } from 'react'
import type { ReactElement } from 'react'
import { SKILL_CATEGORY_KEYS, skillDisplaySummary, skillDisplayTitle, type SkillCatalogEntry } from '../skill-catalog.js'
import {
  LOBBY_SKILL_GROUP_FILTERS,
  LOBBY_SKILL_GROUP_KEYS,
  lobbySkillGroupOf,
  posterOfDemo,
  type LobbySkillGroupFilter,
} from '../lobby-showcase.js'
import { SkillIcon } from './SkillIcon.js'
import { useStudioUi } from './studio-locale.js'
import { useInView } from './use-in-view.js'

export interface SkillGridProps {
  entries: readonly SkillCatalogEntry[]
  onActivate(entry: SkillCatalogEntry): void
  onOpenAll(): void
}

function thumbStyle(hue: number): Record<string, string> {
  return {
    background: `linear-gradient(135deg, hsl(${hue} 70% 56%), hsl(${(hue + 42) % 360} 62% 42%))`,
  }
}

function LobbySkillCard(props: { entry: SkillCatalogEntry; onActivate(entry: SkillCatalogEntry): void }): ReactElement {
  const { entry, onActivate } = props
  const { t, snapshot } = useStudioUi()
  const [playing, setPlaying] = useState(false)
  const [cardRef, inView] = useInView<HTMLButtonElement>()
  const poster = posterOfDemo(entry.demo)
  // 2026-12-21：进入视口自动播放演示（不再等 hover）；hover / focus 兜底强制播。
  const live = (inView || playing) && entry.demo !== undefined
  return (
    <button
      ref={cardRef}
      type="button"
      className="csLobbySkillCard"
      title={t('skillCardPlayTitle')}
      onClick={() => { onActivate(entry) }}
      onMouseEnter={() => { setPlaying(true) }}
      onMouseLeave={() => { setPlaying(false) }}
      onFocus={() => { setPlaying(true) }}
      onBlur={() => { setPlaying(false) }}
    >
      <span className="csLobbySkillThumb" style={thumbStyle(entry.hue)}>
        <SkillIcon id={entry.icon} size={20} />
        {poster !== null && (
          <img className="csLobbySkillThumbImg" src={`/canvas-studio/style-demos/${poster}`} alt="" draggable={false} loading="lazy" />
        )}
        {live && (
          <img
            className="csLobbySkillThumbLive"
            src={`/canvas-studio/style-demos/${entry.demo ?? ''}`}
            alt=""
            draggable={false}
          />
        )}
      </span>
      <span className="csLobbySkillInfo">
        <span className="csLobbySkillTitleRow">
          <span className="csLobbySkillTitle">{skillDisplayTitle(entry, snapshot.active)}</span>
          {entry.h3 === true && <span className="csSkillH3 csLobbySkillH3" title={t('skillH3Title')}>H3</span>}
        </span>
        <span className="csLobbySkillDesc">{skillDisplaySummary(entry, snapshot.active)}</span>
        <span className="csLobbySkillTags">
          <span className="csLobbySkillTag">{t(SKILL_CATEGORY_KEYS[entry.category])}</span>
          {entry.stage === 'preview' && <span className="csLobbySkillTag">{t('skillMarketPreview')}</span>}
        </span>
      </span>
    </button>
  )
}

export function SkillGrid(props: SkillGridProps): ReactElement {
  const { entries, onActivate, onOpenAll } = props
  const { t } = useStudioUi()
  const [group, setGroup] = useState<LobbySkillGroupFilter>('all')
  const visible = group === 'all'
    ? entries
    : entries.filter(entry => lobbySkillGroupOf(entry.name, entry.category) === group)
  return (
    <section className="csLobbySection" aria-label={t('skillsSectionTitle')}>
      <header className="csLobbySectionHead">
        <div className="csLobbySectionLeft">
          <h2 className="csLobbySectionTitle">
            <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path d="M10 2.5 11.6 7l4.4 1.6-4.4 1.6L10 14.7 8.4 10.2 4 8.6 8.4 7 10 2.5Z" />
              <path d="M15.8 12.6l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" opacity=".7" />
            </svg>
            {t('skillsSectionTitle')}
          </h2>
          <span className="csLobbyPill">{t('skillsCount', { count: entries.length })}</span>
          <div className="csLobbyFilterChips" role="group" aria-label={t('skillGroupsAria')}>
            {LOBBY_SKILL_GROUP_FILTERS.map(id => (
              <button
                key={id}
                type="button"
                className="csLobbyFilterChip"
                aria-pressed={group === id}
                onClick={() => { setGroup(id) }}
              >
                {t(LOBBY_SKILL_GROUP_KEYS[id])}
              </button>
            ))}
          </div>
        </div>
        <button type="button" className="csLobbySectionLink" onClick={onOpenAll}>
          {t('skillsOpenAll')}
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 8h9.5M9 4.5 12.5 8 9 11.5" />
          </svg>
        </button>
      </header>
      <div className="csLobbySkillGrid">
        {visible.map(entry => (
          <LobbySkillCard key={entry.name} entry={entry} onActivate={onActivate} />
        ))}
      </div>
    </section>
  )
}
