/**
 * 代码成片轻量卡（web-native 整片 / Remotion 代码合成，2026-12-24 视频卡改版 · Q2）。
 *
 * 代码成片节点上**没有任何可改参数**，改的是源码 / spec：
 * - 头部：来源 chip「代码成片」+ 路线（web-native / Remotion）+ 时长 / 尺寸 / 时间 + 版本；
 * - 信息区：渲染路线 kv（路线 / 本地渲染）+ 来源片段（可点定位）+ 时长 / 尺寸 / 版本；
 * - 操作：「交给 agent 改」—— web-native：改镜页 HTML / data.json → `web_render_shot` /
 *   `web_render_timeline`；Remotion：`patch_spec_section` → `rerender_segment` /
 *   `render_composition`；不给提示词框、参考托盘、积分报价。
 */
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { formatCardTime, nodeSizeTextOf } from '../../image-card-mode.js'
import { formatVideoClock, videoRouteOf, videoSourceNodesOf } from '../../video-card-mode.js'
import { useStudioUi } from '../studio-locale.js'
import { useCardPlacement } from './use-card-placement.js'
import {
  VideoAgentBox,
  VideoCardHead,
  VideoInfoKv,
  VideoThumb,
  VideoVersionChip,
  type VideoAgentIntent,
} from './VideoCardChrome.js'

/** web-native 路线快捷意图。 */
const CODE_AGENT_INTENTS_WEB_NATIVE: readonly VideoAgentIntent[] = [
  { labelKey: 'vinVidCodeIntentEditHtml', textKey: 'vinVidCodeIntentEditHtmlText' },
  { labelKey: 'vinVidCodeIntentData', textKey: 'vinVidCodeIntentDataText' },
  { labelKey: 'vinVidCodeIntentStyle', textKey: 'vinVidCodeIntentStyleText' },
  { labelKey: 'vinVidCodeIntentRerender', textKey: 'vinVidCodeIntentRerenderText' },
]

/** Remotion 路线快捷意图。 */
const CODE_AGENT_INTENTS_REMOTION: readonly VideoAgentIntent[] = [
  { labelKey: 'vinVidCodeIntentSpec', textKey: 'vinVidCodeIntentSpecText' },
  { labelKey: 'vinVidCodeIntentStyle', textKey: 'vinVidCodeIntentStyleText' },
  { labelKey: 'vinVidCodeIntentRerender', textKey: 'vinVidCodeIntentRerenderText' },
]

export interface VideoCodeCardProps {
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

export function VideoCodeCard(props: VideoCodeCardProps) {
  const { node, view, viewport, bottomInset, allNodes, onOpenSource, onSendToAgent, onToast, onClose } = props
  const { t } = useStudioUi()
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: 560, viewportRatio: 0.92 })
  if (!placement.visible) return null

  const route = videoRouteOf(node)
  const isRemotion = route?.route === 'remotion'
  const routeLabel = t(isRemotion ? 'vinVidRouteRemotion' : 'vinVidRouteWebNative')
  const clips = videoSourceNodesOf(node, allNodes)
  const durationText = typeof node.duration === 'number' && node.duration > 0 ? formatVideoClock(node.duration) : ''
  const meta = [durationText, nodeSizeTextOf(node), formatCardTime(node.createdAt)].filter(part => part !== '').join(' · ')
  const routeItems: { label: string; value: string }[] = [
    { label: t('vinVidCodeRouteLabel'), value: routeLabel },
    { label: t('vinVidCodeRenderLocal'), value: t('vinVidCodeRenderLocalValue') },
  ]
  const infoItems: { label: string; value: string }[] = [
    { label: t('vinVidInfoDuration'), value: durationText === '' ? '—' : durationText },
    { label: t('vinVidInfoSize'), value: nodeSizeTextOf(node) },
    { label: t('vinVidInfoVersion'), value: `v${node.shotVersion ?? 1}` },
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
      <VideoCardHead node={node} opLabel={t('vinVidOpCode')} meta={meta}>
        <VideoVersionChip node={node} />
      </VideoCardHead>

      <section className="csAudSec">
        <div className="csAudSecLabel">{t('vinVidCodeSecRoute')}</div>
        <VideoInfoKv items={routeItems} />
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">{t('vinVidCodeSecSource')}</div>
        {clips.length === 0 && (
          <div className="csCardRefRow csCardRefRowStatic">
            <span className="csCardRefInfo">
              <span className="csCardRefName">{t('vinVidCodeSourceMissing')}</span>
            </span>
          </div>
        )}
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
              </span>
            </div>
          )
        ))}
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">{t('vinVidCodeSecInfo')}</div>
        <VideoInfoKv items={infoItems} />
      </section>

      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinVidCodeAgentSec')}
          <span className="csAudMuted">{t('vinVidCodeAgentMuted')}</span>
        </div>
      </section>

      <VideoAgentBox
        node={node}
        intents={isRemotion ? CODE_AGENT_INTENTS_REMOTION : CODE_AGENT_INTENTS_WEB_NATIVE}
        placeholderKey="vinVidCodePlaceholder"
        ariaKey="vinVidAgentAriaInput"
        hintKey="vinVidCodeHint"
        footKey="vinVidCodeFoot"
        toastKey="vinVidSentToast"
        {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
        {...(onToast !== undefined ? { onToast } : {})}
        onClose={onClose}
      />
    </div>
  )
}
