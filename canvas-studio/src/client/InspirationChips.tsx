/**
 * 2026-12-21 首页改版 · 「今日灵感」四个 prompt chip。
 *
 * 点击把对应提示词填进宿主创作输入框并聚焦（走 StudioFrame 的 handleFillPrompt，
 * 底层是宿主输入管线 + DOM 降级，不另造草稿状态）。数据来自
 * `src/lobby-showcase.ts` 的 `LOBBY_INSPIRATIONS`（本地可维护、中英对照）。
 */
import type { ReactElement } from 'react'
import { LOBBY_INSPIRATIONS } from '../lobby-showcase.js'
import { useStudioUi } from './studio-locale.js'

export interface InspirationChipsProps {
  onFillPrompt(text: string): void
}

export function InspirationChips({ onFillPrompt }: InspirationChipsProps): ReactElement {
  const { t, snapshot } = useStudioUi()
  const isEn = snapshot.active === 'en'
  return (
    <div className="csInspiration">
      <span className="csInspirationLabel">
        <svg width="13" height="13" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M11.2 1.8 4.4 11h4.2l-1 7.2L14.9 8.6h-4.3l.6-6.8Z" />
        </svg>
        {t('inspirationTitle')}
      </span>
      <div className="csInspirationChips">
        {LOBBY_INSPIRATIONS.map(item => (
          <button
            key={item.id}
            type="button"
            className="csInspirationChip"
            onClick={() => { onFillPrompt(isEn ? item.promptEn : item.promptZh) }}
          >
            {isEn ? item.labelEn : item.labelZh}
          </button>
        ))}
      </div>
    </div>
  )
}
