/**
 * 代码分镜片段轻量卡（单镜代码渲染片段，2026-12-24 视频卡改版 · Q2 独立成卡）。
 *
 * 与代码成片同族但独立成卡（判据：`attach_canvas_asset` + `videoRoute.scope='shot'`）：
 * - 头部：来源 chip「代码片段」+ 操作名「分镜渲染」+ 时长 / 时间 + 版本 chip；
 * - 信息区：渲染路线 kv（路线 / 本地渲染 / 镜号）+ 来源分镜行（点「查看」定位分镜卡）+
 *   时长 / 尺寸 / 版本；
 * - 操作：「交给 agent 改」—— 改这一镜的 HTML / 文案 / 配色 / 动效后重渲（快捷意图 4 条）；
 * - 不给提示词框、参考托盘、积分报价。
 */
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { formatCardTime, nodeSizeTextOf } from '../../image-card-mode.js'
import { formatVideoClock, videoRouteOf, videoShotCardOf } from '../../video-card-mode.js'
import { useStudioUi } from '../studio-locale.js'
import { useCardPlacement } from './use-card-placement.js'
import {
  VideoAgentBox,
  VideoCardHead,
  VideoInfoKv,
  VideoVersionChip,
  type VideoAgentIntent,
} from './VideoCardChrome.js'

/** 代码片段快捷意图（改这一镜 HTML / 文案 / 配色 / 动效）。 */
const CODE_CLIP_AGENT_INTENTS: readonly VideoAgentIntent[] = [
  { labelKey: 'vinVidCodeClipIntentHtml', textKey: 'vinVidCodeClipIntentHtmlText' },
  { labelKey: 'vinVidCodeClipIntentCopy', textKey: 'vinVidCodeClipIntentCopyText' },
  { labelKey: 'vinVidCodeClipIntentColor', textKey: 'vinVidCodeClipIntentColorText' },
  { labelKey: 'vinVidCodeClipIntentMotion', textKey: 'vinVidCodeClipIntentMotionText' },
]

export interface VideoCodeClipCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  viewport: { width: number; height: number }
  bottomInset: number
  /** 当前项目全部节点：来源分镜卡反查用。 */
  allNodes: readonly StudioCanvasNode[]
  /** 定位到来源节点（选中 + 带进视野 + 打开它的卡片）。 */
  onOpenSource?(id: string): void
  onSendToAgent?(nodeId: string, text: string): boolean
  onToast?(message: string): void
  onClose(): void
}

export function VideoCodeClipCard(props: VideoCodeClipCardProps) {
  const { node, view, viewport, bottomInset, allNodes, onOpenSource, onSendToAgent, onToast, onClose } = props
  const { t } = useStudioUi()
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: 560, viewportRatio: 0.92 })
  if (!placement.visible) return null

  const route = videoRouteOf(node)
  const isRemotion = route?.route === 'remotion'
  const routeLabel = t(isRemotion ? 'vinVidRouteRemotion' : 'vinVidRouteWebNative')
  const shot = videoShotCardOf(node, allNodes)
  const shotId = route?.shotId ?? ''
  const durationText = typeof node.duration === 'number' && node.duration > 0 ? formatVideoClock(node.duration) : ''
  const meta = [durationText, formatCardTime(node.createdAt)].filter(part => part !== '').join(' · ')
  const routeItems: { label: string; value: string }[] = [
    { label: t('vinVidCodeRouteLabel'), value: routeLabel },
    { label: t('vinVidCodeRenderLocal'), value: t('vinVidCodeRenderLocalValue') },
    { label: t('vinVidCodeClipShot'), value: shotId === '' ? '—' : shotId },
  ]
  const infoItems: { label: string; value: string }[] = [
    { label: t('vinVidInfoDuration'), value: durationText === '' ? '—' : durationText },
    { label: t('vinVidInfoSize'), value: nodeSizeTextOf(node) },
    { label: t('vinVidInfoVersion'), value: `v${node.shotVersion ?? 1}` },
  ]
  const shotName = shot === null ? '' : (shot.title ?? shot.filename ?? shot.id)
  const shotSnippet = shot?.text !== undefined ? shot.text.replace(/\s+/g, ' ').trim().slice(0, 48) : ''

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
      <VideoCardHead node={node} opLabel={t('vinVidOpCodeClip')} meta={meta}>
        <VideoVersionChip node={node} />
      </VideoCardHead>

      <section className="csAudSec">
        <div className="csAudSecLabel">{t('vinVidCodeSecRoute')}</div>
        <VideoInfoKv items={routeItems} />
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">{t('vinVidCodeClipSecSource')}</div>
        {shot !== null ? (
          onOpenSource !== undefined ? (
            <button
              type="button"
              className="csCardRefRow"
              onClick={() => { onOpenSource(shot.id) }}
            >
              <span className="csCardRefInfo">
                <span className="csCardRefName">{shotName}</span>
                <span className="csCardRefMeta">
                  {[formatCardTime(shot.createdAt), shotSnippet].filter(part => part !== '').join(' · ')}
                </span>
              </span>
              <span className="csCardRefLink">{t('vinVidCodeClipView')}</span>
            </button>
          ) : (
            <div className="csCardRefRow csCardRefRowStatic">
              <span className="csCardRefInfo">
                <span className="csCardRefName">{shotName}</span>
                <span className="csCardRefMeta">
                  {[formatCardTime(shot.createdAt), shotSnippet].filter(part => part !== '').join(' · ')}
                </span>
              </span>
            </div>
          )
        ) : (
          <div className="csCardRefRow csCardRefRowStatic">
            <span className="csCardRefInfo">
              <span className="csCardRefName">{t('vinVidCodeClipSourceMissing')}</span>
            </span>
          </div>
        )}
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">{t('vinVidCodeSecInfo')}</div>
        <VideoInfoKv items={infoItems} />
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinVidCodeClipAgentSec')}
          <span className="csAudMuted">{t('vinVidCodeClipAgentMuted')}</span>
        </div>
      </section>

      <VideoAgentBox
        node={node}
        intents={CODE_CLIP_AGENT_INTENTS}
        placeholderKey="vinVidCodeClipPlaceholder"
        ariaKey="vinVidAgentAriaInput"
        hintKey="vinVidCodeClipHint"
        footKey="vinVidCodeClipFoot"
        toastKey="vinVidSentToast"
        {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
        {...(onToast !== undefined ? { onToast } : {})}
        onClose={onClose}
      />
    </div>
  )
}
