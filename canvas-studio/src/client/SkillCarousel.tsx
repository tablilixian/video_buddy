/**
 * lobby 推荐技能横滚（CV-065）。
 *
 * 只做横向滚动 + 左右翻页按钮，不做自动轮播（自动滚动会抢焦点、干扰输入）。
 * 滚动条隐藏，滚动位置靠 scrollBy 分页。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { SkillCatalogEntry } from '../skill-catalog.js'
import { SkillCard } from './SkillCard.js'
import { useStudioUi } from './studio-locale.js'

export interface SkillCarouselProps {
  entries: readonly SkillCatalogEntry[]
  onActivate: (entry: SkillCatalogEntry) => void
  /** 打开全屏技能广场。 */
  onOpenAll: () => void
}

/** 每次翻页滚动的距离（px）：约两张卡 + 间距。 */
const PAGE_STEP = 420

/** 推荐技能横滚条。 */
export function SkillCarousel(props: SkillCarouselProps): ReactElement {
  const { entries, onActivate, onOpenAll } = props
  const { t } = useStudioUi()
  const trackRef = useRef<HTMLDivElement>(null)
  // CR-057：滚动边界状态——到头/到尾时禁用对应箭头（此前无 disabled，滚不动仍可点）。
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)
  const updateNav = (): void => {
    const el = trackRef.current
    if (el === null) return
    setCanScrollLeft(el.scrollLeft > 1)
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
  }
  useEffect(() => {
    updateNav()
    const el = trackRef.current
    if (el === null) return
    const observer = new ResizeObserver(updateNav)
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [])
  const scrollBy = (delta: number): void => {
    trackRef.current?.scrollBy({ left: delta, behavior: 'smooth' })
  }
  return (
    <div className="csSkillCarousel">
      <button
        type="button"
        className="csCarouselNav"
        title={t('skillCarouselPrevTitle')}
        aria-label={t('skillCarouselPrevTitle')}
        disabled={!canScrollLeft}
        onClick={() => { scrollBy(-PAGE_STEP) }}
      >
        ‹
      </button>
      <div className="csCarouselTrack" ref={trackRef} onScroll={updateNav}>
        {entries.map(entry => (
          <div className="csCarouselItem" key={entry.name}>
            <SkillCard entry={entry} onActivate={onActivate} />
          </div>
        ))}
      </div>
      <button
        type="button"
        className="csCarouselNav"
        title={t('skillCarouselNextTitle')}
        aria-label={t('skillCarouselNextTitle')}
        disabled={!canScrollRight}
        onClick={() => { scrollBy(PAGE_STEP) }}
      >
        ›
      </button>
      <button type="button" className="csCarouselMore" onClick={onOpenAll}>
        {t('skillCarouselAllButton')}
      </button>
    </div>
  )
}
