/**
 * 成片轻量卡（`compose` 拼装成片，2026-12-24 视频卡改版 · 已拍板 Q1）。
 *
 * 成片不是改提示词，而是「让 agent 改片」：
 * - 头部：来源 chip「成片 · 拼装」+ 操作名 + 时长 / 时间 + 版本 chip；
 * - 信息区：来源片段列表（缩略图 + 标题 + 时长，点击定位）、音轨构成、时长 / 分辨率 / 版本；
 * - 操作：只给「交给 agent」—— 换选片 / 换 BGM / 重剪 / 加字幕 / 改画幅导出统一走 agent；
 * - **不给「重新合成」按钮**（Q1）；不给提示词框、不给积分报价（本地 ffmpeg 不花积分）。
 */
import type { StudioAudioComposition, StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { formatCardTime, nodeSizeTextOf } from '../../image-card-mode.js'
import { formatVideoClock, videoSourceNodesOf } from '../../video-card-mode.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'
import { useCardPlacement } from './use-card-placement.js'
import {
  VideoAgentBox,
  VideoCardHead,
  VideoInfoKv,
  VideoThumb,
  VideoVersionChip,
  type VideoAgentIntent,
} from './VideoCardChrome.js'

/** 音轨构成 → 字典 key（复用既有 audioComp* 文案）。 */
const AUDIO_COMPOSITION_LABEL_KEYS: Readonly<Record<StudioAudioComposition, StudioUiKey>> = {
  native: 'audioCompNative',
  'native+bgm': 'audioCompNativeBgm',
  'native+voiceOver': 'audioCompNativeVoiceOver',
  'native+bgm+voiceOver': 'audioCompNativeBgmVoiceOver',
  bgm: 'audioCompBgm',
  voiceOver: 'audioCompVoiceOver',
  'bgm+voiceOver': 'audioCompBgmVoiceOver',
  sfx: 'audioCompSfx',
  none: 'audioCompNone',
}

/** 成片快捷意图（只填文本，不发送；与原型一致）。 */
const COMPOSE_AGENT_INTENTS: readonly VideoAgentIntent[] = [
  { labelKey: 'vinVidComposeIntentReselect', textKey: 'vinVidComposeIntentReselectText' },
  { labelKey: 'vinVidComposeIntentBgm', textKey: 'vinVidComposeIntentBgmText' },
  { labelKey: 'vinVidComposeIntentRecut', textKey: 'vinVidComposeIntentRecutText' },
  { labelKey: 'vinVidComposeIntentSubtitle', textKey: 'vinVidComposeIntentSubtitleText' },
  { labelKey: 'vinVidComposeIntentAspect', textKey: 'vinVidComposeIntentAspectText' },
]

export interface VideoComposeCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  viewport: { width: number; height: number }
  bottomInset: number
  /** 当前项目全部节点：来源片段反查用。 */
  allNodes: readonly StudioCanvasNode[]
  /** 定位到来源节点（选中 + 带进视野 + 打开它的卡片）。 */
  onOpenSource?(id: string): void
  onSendToAgent?(nodeId: string, text: string): boolean
  onToast?(message: string): void
  onClose(): void
}

export function VideoComposeCard(props: VideoComposeCardProps) {
  const { node, view, viewport, bottomInset, allNodes, onOpenSource, onSendToAgent, onToast, onClose } = props
  const { t } = useStudioUi()
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: 560, viewportRatio: 0.92 })
  if (!placement.visible) return null

  const clips = videoSourceNodesOf(node, allNodes)
  const missingCount = Math.max(0, node.sourceIds.length - clips.length)
  const durationText = typeof node.duration === 'number' && node.duration > 0 ? formatVideoClock(node.duration) : ''
  const meta = [durationText, formatCardTime(node.createdAt)].filter(part => part !== '').join(' · ')
  const infoItems: { label: string; value: string }[] = [
    { label: t('vinVidInfoDuration'), value: durationText === '' ? '—' : durationText },
    { label: t('vinVidInfoSize'), value: nodeSizeTextOf(node) },
    { label: t('vinVidInfoVersion'), value: `v${node.shotVersion ?? 1}` },
    ...(node.audioComposition !== undefined
      ? [{ label: t('vinVidInfoAudio'), value: t(AUDIO_COMPOSITION_LABEL_KEYS[node.audioComposition]) }]
      : []),
  ]

  return (
    <div
      ref={placement.rootRef}
      className={'csNodeInputCard csVidCard csVidLiteCard' + (placement.entered ? ' csNodeInputCardIn' : '')}
      style={placement.style}
      aria-label={t('vinAriaCard', { name: node.title ?? node.kind })}
      onPointerDown={event => { event.stopPropagation() }}
      onDoubleClick={event => { event.stopPropagation() }}
      onContextMenu={event => { event.stopPropagation() }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="csInputCardAct">
        <button type="button" className="csInputCardIb" aria-label={t('setClose')} onClick={onClose}>×</button>
      </div>
      <VideoCardHead node={node} opLabel={t('vinVidOpCompose')} meta={meta}>
        <VideoVersionChip node={node} />
      </VideoCardHead>

      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinVidComposeSecClips')}
          <span className="csAudMuted">{t('vinVidComposeClipsMuted')}</span>
        </div>
        {clips.map(clip => (
          onOpenSource !== undefined ? (
            <button
              key={clip.id}
              type="button"
              className="csCardRefRow"
              onClick={() => { onOpenSource(clip.id) }}
            >
              <VideoThumb node={clip} />
              <span className="csCardRefInfo">
                <span className="csCardRefName">{clip.title ?? clip.filename ?? t('kindVideo')}</span>
                <span className="csCardRefMeta">
                  {[
                    typeof clip.duration === 'number' && clip.duration > 0 ? formatVideoClock(clip.duration) : '',
                    nodeSizeTextOf(clip),
                  ].filter(part => part !== '').join(' · ')}
                </span>
              </span>
              <span className="csCardRefLink">›</span>
            </button>
          ) : (
            <div key={clip.id} className="csCardRefRow csCardRefRowStatic">
              <VideoThumb node={clip} />
              <span className="csCardRefInfo">
                <span className="csCardRefName">{clip.title ?? clip.filename ?? t('kindVideo')}</span>
                <span className="csCardRefMeta">
                  {[
                    typeof clip.duration === 'number' && clip.duration > 0 ? formatVideoClock(clip.duration) : '',
                    nodeSizeTextOf(clip),
                  ].filter(part => part !== '').join(' · ')}
                </span>
              </span>
            </div>
          )
        ))}
        {clips.length === 0 && (
          <div className="csCardRefRow csCardRefRowStatic">
            <span className="csCardRefInfo">
              <span className="csCardRefName">{t('vinVidComposeClipMissing')}</span>
            </span>
          </div>
        )}
        {clips.length > 0 && missingCount > 0 && (
          <div className="csAudHintLine">{t('vinVidComposeClipMissingCount', { count: missingCount })}</div>
        )}
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">{t('vinVidComposeSecInfo')}</div>
        <VideoInfoKv items={infoItems} />
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinVidComposeAgentSec')}
          <span className="csAudMuted">{t('vinVidComposeAgentMuted')}</span>
        </div>
      </section>

      <VideoAgentBox
        node={node}
        intents={COMPOSE_AGENT_INTENTS}
        placeholderKey="vinVidComposePlaceholder"
        ariaKey="vinVidAgentAriaInput"
        hintKey="vinVidComposeHint"
        footKey="vinVidComposeFoot"
        toastKey="vinVidSentToast"
        {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
        {...(onToast !== undefined ? { onToast } : {})}
        onClose={onClose}
      />
    </div>
  )
}
