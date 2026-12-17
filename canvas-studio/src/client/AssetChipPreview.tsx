/**
 * CV-114：聊天输入框里素材 chip 的 hover 缩略图浮层。
 *
 * 为什么不是监听 chip 的 mouseover：chip 画在上游 composer 的**镜像层**
 * （`.backdrop`，`pointer-events: none`）里，鼠标事件全部穿透到下面的 textarea，
 * chip 元素本身永远收不到事件。所以这里做**几何命中**——按指针坐标匹配
 * chip 的 `getBoundingClientRect()`，命中即出卡。
 *
 * 卡片本身是我们自己的元素（可点）：点一下打开已有的大图/播放器浮层，
 * 等于把 chip 变成「素材入口」，与 WorkBuddy 的引用预览一致。
 */
import { useEffect, useRef, useState } from 'react'
import type { AssetHandle } from '../reference-handle.js'
import { ASSET_KIND_KEYS, findAssetByChipText, truncateLabel } from '../reference-handle.js'
import type { SkillCatalogEntry } from '../skill-catalog.js'
import { skillDisplaySummary, skillDisplayTitle } from '../skill-catalog.js'
import { findSkillByChipLabel } from '../skill-chip.js'
import { SkillIcon } from './SkillIcon.js'
import { useStudioUi, getStudioLocaleSnapshot } from './studio-locale.js'

/**
 * 素材 chip 的选择器，两种都收：
 * - `[data-decoration="chip"]`：输入框草稿里的 occurrence chip（镜像层）；
 * - `[data-ref-chip]`：**已发送气泡**里的引用 chip —— 上游 projectUserText 把
 *   文本里的 `@xxx` token 一律渲染成它（`title` 存完整原文，显示名剥掉 @）。
 */
const CHIP_SELECTOR = '[data-decoration="chip"], [data-ref-chip]'

/** 卡片宽高上限（CSS 里同为固定盒，保证定位计算一致）。 */
const CARD_WIDTH = 220
const CARD_MARGIN = 8

/** 时长徽标：秒 → `m:ss`。上传回执卡的首帧（MediaUploadBar，video 条目）复用同一份。 */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** 命中的 chip 及其屏幕位置（素材出缩略图卡；技能出说明卡，CV-124）。 */
type HoverState =
  | { readonly kind: 'asset'; readonly asset: AssetHandle; readonly top: number; readonly left: number }
  | { readonly kind: 'skill'; readonly skill: SkillCatalogEntry; readonly top: number; readonly left: number }

export interface AssetChipPreviewProps {
  /** 当前项目的可引用素材（句柄 → 素材）。 */
  assets: readonly AssetHandle[]
  /** 可用技能目录（技能 chip hover 出说明卡，CV-124）。 */
  skills: readonly SkillCatalogEntry[]
  /** 点击卡片：打开对应的预览/播放浮层。 */
  onOpen(nodeId: string): void
}

/**
 * 渲染（或不渲染）hover 缩略图卡片。常驻挂载、只在命中时出卡，
 * 不做条件渲染换容器（避免 composer 重挂载）。
 */
export function AssetChipPreview({ assets, skills, onOpen }: AssetChipPreviewProps) {
  const { t, snapshot } = useStudioUi()
  const [hover, setHover] = useState<HoverState | null>(null)
  // 回调里读最新素材表，避免因依赖变化反复重建监听。
  const assetsRef = useRef(assets)
  assetsRef.current = assets
  const skillsRef = useRef(skills)
  skillsRef.current = skills
  const hoverRef = useRef<HoverState | null>(null)
  hoverRef.current = hover

  useEffect(() => {
    /** 按指针坐标找命中的 chip（backdrop 不可交互，只能几何匹配）。 */
    const hitTest = (x: number, y: number): HoverState | null => {
      const chips = document.querySelectorAll(CHIP_SELECTOR)
      for (const chip of chips) {
        const rect = chip.getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) continue
        if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue
        // 气泡 chip 的 title 是完整原文（含 @），比显示名可靠；输入框 chip 无 title。
        const label = chip.getAttribute('title') ?? chip.textContent ?? ''
        // 先认素材（@ref[id] / 短句柄 / node id / 文件名），再认技能 chip（⚡短标题）。
        const asset = findAssetByChipText(assetsRef.current, label)
        if (asset !== undefined) return { kind: 'asset', asset, top: rect.top, left: rect.left }
        const skill = findSkillByChipLabel(skillsRef.current, label) as SkillCatalogEntry | undefined
        if (skill !== undefined) return { kind: 'skill', skill, top: rect.top, left: rect.left }
        // chip 显示名按当前语言（⚡EN 标题）时，用本地化标题再匹配一次。
        const lang = getStudioLocaleSnapshot().active
        const localized = skillsRef.current.map(entry => ({
          name: entry.name,
          title: skillDisplayTitle(entry, lang),
          ...(entry.summary === undefined ? {} : { summary: skillDisplaySummary(entry, lang) }),
        }))
        const hit = findSkillByChipLabel(localized, label) as SkillCatalogEntry | undefined
        if (hit !== undefined) return { kind: 'skill', skill: hit, top: rect.top, left: rect.left }
      }
      return null
    }
    const onMove = (event: PointerEvent): void => {
      const next = hitTest(event.clientX, event.clientY)
      const current = hoverRef.current
      if (next === null && current === null) return
      // 同一 chip 内移动不触发重渲染（避免每帧 setState）。
      const nextId = next === null ? null : next.kind === 'asset' ? next.asset.nodeId : next.skill.name
      const currentId = current === null ? null : current.kind === 'asset' ? current.asset.nodeId : current.skill.name
      if (nextId !== null && nextId === currentId) return
      setHover(next)
    }
    // 滚动 / 失焦一律收起（chip 位置已变，浮层会错位）；点在卡片自身上不收，
    // 否则 pointerdown 先把卡收了，click 就永远打不到「打开」。
    const dismiss = (event?: Event): void => {
      const target = event?.target
      if (target instanceof Element && target.closest('.csChipPreview') !== null) return
      if (hoverRef.current !== null) setHover(null)
    }
    document.addEventListener('pointermove', onMove, true)
    document.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('blur', dismiss)
    document.addEventListener('scroll', dismiss, true)
    return () => {
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('blur', dismiss)
      document.removeEventListener('scroll', dismiss, true)
    }
  }, [])

  if (hover === null) return null
  if (hover.kind === 'skill') {
    const { skill, top, left } = hover
    const clampedLeft = Math.min(Math.max(left, CARD_MARGIN), window.innerWidth - CARD_WIDTH - CARD_MARGIN)
    return (
      <div
        className="csChipPreview"
        style={{ left: `${clampedLeft}px`, top: `${top - CARD_MARGIN}px`, width: `${CARD_WIDTH}px` }}
        onPointerDown={(event) => { event.preventDefault() }}
      >
        <div className="csChipPreviewSkill">
          <SkillIcon id={skill.icon} size={22} />
          <div className="csChipPreviewSkillBody">
            <div className="csChipPreviewTitle">{skillDisplayTitle(skill, snapshot.active)}</div>
            {skill.summary !== undefined && (
              <div className="csChipPreviewSummary">{truncateLabel(skillDisplaySummary(skill, snapshot.active), 60)}</div>
            )}
          </div>
        </div>
        <div className="csChipPreviewFoot">
          <span className="csChipPreviewHandle">{skill.name}</span>
        </div>
      </div>
    )
  }
  const { asset, top, left } = hover
  const clampedLeft = Math.min(Math.max(left, CARD_MARGIN), window.innerWidth - CARD_WIDTH - CARD_MARGIN)
  const isVideo = asset.kind === 'video'
  const isAudio = asset.kind === 'audio'
  // 分镜卡不是媒体（url 恒空）：出「分镜卡 + 标题」的文字卡，不显示破图/无预览。
  const isShot = asset.kind === 'shot'
  return (
    <div
      className="csChipPreview"
      style={{ left: `${clampedLeft}px`, top: `${top - CARD_MARGIN}px`, width: `${CARD_WIDTH}px` }}
      onPointerDown={(event) => { event.preventDefault() }}
      onClick={() => { onOpen(asset.nodeId) }}
      title={isShot ? t('skillHoverShotTitle') : t('skillHoverOpenTitle')}
    >
      {isShot ? (
        <div className="csChipPreviewEmpty csChipPreviewShot">
          <span className="csChipPreviewShotTitle">{truncateLabel(asset.title === '' ? t('skillShotCardFallback') : asset.title, 28)}</span>
          <span className="csChipPreviewBadge" aria-hidden>{t(ASSET_KIND_KEYS[asset.kind])}</span>
        </div>
      ) : asset.url === null ? (
        <div className="csChipPreviewEmpty">{t('chipPreviewNoPreview')}</div>
      ) : isAudio ? (
        // 音频没有首帧可取：出音符占位（mp3 当 <img src> 只会是一张破图），
        // 时长徽标沿用视频那套；点击仍走 onOpen → 播放器浮层（StudioFrame 已分流）。
        <div className="csChipPreviewMedia csChipPreviewAudio">
          <span className="csChipPreviewAudioIcon" aria-hidden>♪</span>
          <span className="csChipPreviewBadge" aria-hidden>{t(ASSET_KIND_KEYS[asset.kind])}</span>
          {asset.duration !== undefined && (
            <span className="csChipPreviewDuration">{formatDuration(asset.duration)}</span>
          )}
        </div>
      ) : isVideo ? (
        <div className="csChipPreviewMedia">
          {/* 取首帧做封面：#t=0.1 让浏览器直接 seek 到第一帧，无需服务端抽帧。 */}
          <video
            className="csChipPreviewVideo"
            src={`${asset.url}#t=0.1`}
            muted
            playsInline
            preload="metadata"
          />
          <span className="csChipPreviewBadge" aria-hidden>▶</span>
          {asset.duration !== undefined && (
            <span className="csChipPreviewDuration">{formatDuration(asset.duration)}</span>
          )}
        </div>
      ) : (
        <img className="csChipPreviewImage" src={asset.url} alt="" />
      )}
      <div className="csChipPreviewFoot">
        <span className="csChipPreviewHandle">{asset.handle}</span>
        <span className="csChipPreviewTitle">{truncateLabel(asset.title === '' ? t('chipPreviewUntitled') : asset.title, 18)}</span>
      </div>
    </div>
  )
}
