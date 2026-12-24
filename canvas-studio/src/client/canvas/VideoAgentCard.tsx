/**
 * 视频节点「交给 agent」卡（2026-12-24 视频卡改版）。
 *
 * 服务对象：**没有可编辑生成参数的视频** —— 用户上传（`upload_video`）、
 * agent 下载（`download_video`）、导入素材（`attach_canvas_asset` 无 `videoRoute`）、
 * 字幕烧录（`subtitle_burn`，已拍板 Q3 统一走本卡）。
 *
 * 交互纪律与 `ImageAgentCard` / `AudioAgentCard` 一致：
 * - 固定参考行只读展示「将以这支视频作为引用交给 agent」（首帧缩略图 + 标题 + 时长 / 尺寸 + 来源）；
 * - 快捷意图 chips 只把整句填入输入框（不自动发送，用户可改）；
 * - 「发送给 agent」= 把节点引用 + 用户说明填入对话输入框并聚焦（不自动提交）；
 * - 空文本禁用、⌘/Ctrl+Enter 发送、Esc 关卡。
 */
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { formatCardTime, nodeSizeTextOf } from '../../image-card-mode.js'
import { formatVideoClock, videoSourceTagOf } from '../../video-card-mode.js'
import { useStudioUi } from '../studio-locale.js'
import { useCardPlacement } from './use-card-placement.js'
import {
  VIDEO_SOURCE_LABEL_KEYS,
  VideoAgentBox,
  VideoCardHead,
  VideoThumb,
  type VideoAgentIntent,
} from './VideoCardChrome.js'

/** 通用视频快捷意图（生成 / 成片 / 代码 / 裁剪产物）。 */
const VIDEO_AGENT_INTENTS_GENERAL: readonly VideoAgentIntent[] = [
  { labelKey: 'vinVidAgentIntentTrim', textKey: 'vinVidAgentIntentTrimText' },
  { labelKey: 'vinVidAgentIntentTranscode', textKey: 'vinVidAgentIntentTranscodeText' },
  { labelKey: 'vinVidAgentIntentFrames', textKey: 'vinVidAgentIntentFramesText' },
  { labelKey: 'vinVidAgentIntentSubtitle', textKey: 'vinVidAgentIntentSubtitleText' },
  { labelKey: 'vinVidAgentIntentRecut', textKey: 'vinVidAgentIntentRecutText' },
]

/** 上传 / 下载 / 导入素材：偏向参考视频的用法。 */
const VIDEO_AGENT_INTENTS_REFERENCE: readonly VideoAgentIntent[] = [
  { labelKey: 'vinVidAgentIntentStyle', textKey: 'vinVidAgentIntentStyleText' },
  { labelKey: 'vinVidAgentIntentSameStyle', textKey: 'vinVidAgentIntentSameStyleText' },
  { labelKey: 'vinVidAgentIntentAnalyze', textKey: 'vinVidAgentIntentAnalyzeText' },
  { labelKey: 'vinVidAgentIntentTrim', textKey: 'vinVidAgentIntentTrimText' },
  { labelKey: 'vinVidAgentIntentTranscode', textKey: 'vinVidAgentIntentTranscodeText' },
]

/** 字幕烧录（Q3）：围绕字幕重做。 */
const VIDEO_AGENT_INTENTS_SUBTITLE: readonly VideoAgentIntent[] = [
  { labelKey: 'vinVidAgentIntentResubtitle', textKey: 'vinVidAgentIntentResubtitleText' },
  { labelKey: 'vinVidAgentIntentCues', textKey: 'vinVidAgentIntentCuesText' },
  { labelKey: 'vinVidAgentIntentSrt', textKey: 'vinVidAgentIntentSrtText' },
]

/** 按来源挑快捷意图：字幕烧录 → 字幕组；上传 / 下载 / 导入 → 参考组；其余 → 通用组。 */
function intentsOf(node: StudioCanvasNode): readonly VideoAgentIntent[] {
  const tag = videoSourceTagOf(node)
  if (tag === 'subtitle') return VIDEO_AGENT_INTENTS_SUBTITLE
  if (tag === 'upload' || tag === 'download' || tag === 'imported') return VIDEO_AGENT_INTENTS_REFERENCE
  return VIDEO_AGENT_INTENTS_GENERAL
}

export interface VideoAgentCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  viewport: { width: number; height: number }
  bottomInset: number
  /** 把节点引用 + 说明填入对话输入框；false = 输入管线不可用。 */
  onSendToAgent?(nodeId: string, text: string): boolean
  onToast?(message: string): void
  onClose(): void
}

export function VideoAgentCard(props: VideoAgentCardProps) {
  const { node, view, viewport, bottomInset, onSendToAgent, onToast, onClose } = props
  const { t } = useStudioUi()
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: 560, viewportRatio: 0.92 })
  if (!placement.visible) return null

  const sourceLabel = t(VIDEO_SOURCE_LABEL_KEYS[videoSourceTagOf(node)])
  const title = node.title ?? node.filename ?? t('kindVideo')
  const durationText = typeof node.duration === 'number' && node.duration > 0 ? formatVideoClock(node.duration) : ''
  const sizeText = nodeSizeTextOf(node)
  const meta = [durationText, sizeText, sourceLabel, formatCardTime(node.createdAt)].filter(part => part !== '').join(' · ')

  return (
    <div
      ref={placement.rootRef}
      className={'csNodeInputCard csVidCard csCardAgent' + (placement.entered ? ' csNodeInputCardIn' : '')}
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
      <VideoCardHead node={node} opLabel={t('vinVidOpAgent')} meta={meta} />

      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinVidAgentSecVideo')}
          <span className="csAudMuted">{t('vinVidAgentSecVideoMuted')}</span>
        </div>
        <div className="csCardRefRow csCardRefRowStatic">
          <VideoThumb node={node} />
          <span className="csCardRefInfo">
            <span className="csCardRefLabel">{t('vinVidAgentRefLabel')}</span>
            <span className="csCardRefName">{title}</span>
            <span className="csCardRefMeta">
              {[durationText, sizeText, sourceLabel].filter(part => part !== '').join(' · ')}
            </span>
          </span>
        </div>
      </section>

      <VideoAgentBox
        node={node}
        intents={intentsOf(node)}
        placeholderKey="vinVidAgentPlaceholder"
        ariaKey="vinVidAgentAriaInput"
        hintKey="vinVidAgentHint"
        footKey="vinVidAgentFoot"
        toastKey="vinVidAgentSentToast"
        {...(onSendToAgent !== undefined ? { onSendToAgent } : {})}
        {...(onToast !== undefined ? { onToast } : {})}
        onClose={onClose}
      />
    </div>
  )
}
