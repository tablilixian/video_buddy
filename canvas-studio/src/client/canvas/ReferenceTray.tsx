import { useState } from 'react'
import type { StudioCanvasNode } from '../../contracts/canvas.js'
import { kindAccentOf } from './labels.js'
import { useStudioUi } from '../studio-locale.js'

/** 参考角色 → 中文标签（与 Runway 式参考分类对齐；`source` = 用户提供的源参考，REQ-037/CV-405）。 */
const ROLE_LABELS: Record<string, string> = {
  image: 'refRoleComposition',
  character: 'refRoleCharacter',
  style: 'refRoleStyle',
  frame: 'refRoleFrame',
  source: 'refRoleSource',
}

/** 素材四分区（REQ-037/CV-406）：固定顺序，空分区不渲染。
 * 注意：托盘四分区按**素材类型**（image/video/audio/text 精确匹配）划分，与
 * LayerPanel 的「文本 / 便签」筛选（isTextKindNode，含 sticky/prompt）是两个口径——
 * 后者是**类型筛选**（CV-489），前者是**素材分区**。别把两份清单强行合一。 */
const KIND_SECTIONS: ReadonlyArray<{ kind: StudioCanvasNode['kind']; labelKey: 'refKindImage' | 'refKindVideo' | 'refKindAudio' | 'refKindText' }> = [
  { kind: 'image', labelKey: 'refKindImage' },
  { kind: 'video', labelKey: 'refKindVideo' },
  { kind: 'audio', labelKey: 'refKindAudio' },
  { kind: 'text', labelKey: 'refKindText' },
]

/** Props for the reference tray. */
export interface ReferenceTrayProps {
  /** 当前项目标记为参考素材的节点（REQ-037/CV-406 起四类全收，不限图片）。 */
  nodes: readonly StudioCanvasNode[]
  /** 更新某参考节点的字段（角色/强度/标记）。 */
  onUpdateNode(id: string, updates: Partial<StudioCanvasNode>): void
  /** 把该节点作为 @ref 引用标记复制到聊天输入框。 */
  onReferenceToChat(node: StudioCanvasNode): void
  /** 查看：视频/音频进播放浮层、图片进预览浮层；文本在托盘内展开，不走此回调。 */
  onOpenNode(node: StudioCanvasNode): void
}

/**
 * 参考素材托盘（左侧栏，复用画布作为素材库）：列出所有标记为参考的节点，
 * 按 图片/视频/音频/文本 四分区展示（REQ-037/CV-406，原「参考图托盘」升级）。
 * 每项带预览（图缩略 / 音视频播放 / 文本展开）、角色 chip、强度滑块、
 * 「引用到对话」与「移除」操作；节点即画布节点，不另开素材库。
 *
 * ⚠️ 2026-11-24 用户拍板：**暂不挂载**。原挂载点 `StudioFrame` 的浮动层
 * （`.csReferenceFloat`，画布左上角）会盖住画布内容，已从渲染树摘除。
 * 组件本体与样式保留，日后要走工具栏 / 抽屉入口时直接复用这个组件，
 * 不要再把它塞回画布上方的绝对定位浮层。
 */
export function ReferenceTray(props: ReferenceTrayProps) {
  const { nodes, onUpdateNode, onReferenceToChat, onOpenNode } = props
  const { t } = useStudioUi()
  const [open, setOpen] = useState(true)
  // 文本项的在托盘内展开态（一次一条；文本不跳浮层，展开即查看）。
  const [expandedTextId, setExpandedTextId] = useState<string | null>(null)
  if (nodes.length === 0) return null
  return (
    <section className="csReferenceTray">
      <header className="csReferenceHeader" onClick={() => { setOpen(prev => !prev) }}>
        <span>{t('refTrayTitle', { count: nodes.length })}</span>
        <span className="csReferenceToggle">{open ? '−' : '+'}</span>
      </header>
      {open && KIND_SECTIONS.map(({ kind, labelKey }) => {
        const items = nodes.filter(node => node.kind === kind)
        if (items.length === 0) return null
        return (
          <div key={kind} className="csReferenceGroup">
            <div className="csReferenceGroupLabel">{t(labelKey)}（{items.length}）</div>
            <div className="csReferenceList">
              {items.map((node) => {
                const role = node.referenceRole ?? 'image'
                return (
                  // CV-197：托盘项的左缘 3px 类型色条（图 / 视频 / 音频）。
                  <div
                    key={node.id}
                    className={['csReferenceItem', kindAccentOf(node.kind)].filter(Boolean).join(' ')}
                  >
                    {node.kind === 'image' && node.url !== undefined && (
                      <img className="csReferenceThumb" src={node.url} alt={node.title ?? ''} />
                    )}
                    <div className="csReferenceMeta">
                      <div className="csReferenceTitleRow">
                        <span className="csReferenceTitle" title={node.title ?? ''}>{node.title ?? t('refUntitled')}</span>
                        <span className="csReferenceChip">{t((ROLE_LABELS[role] ?? 'refRoleComposition') as Parameters<typeof t>[0])}</span>
                      </div>
                      {node.kind === 'text' && typeof node.text === 'string' && node.text !== '' && (
                        <p
                          className={expandedTextId === node.id ? 'csReferenceTextBody is-open' : 'csReferenceTextBody'}
                          onClick={() => { setExpandedTextId(prev => (prev === node.id ? null : node.id)) }}
                          title={expandedTextId === node.id ? t('refCollapse') : t('refExpandFull')}
                        >
                          {expandedTextId === node.id ? node.text : node.text.length > 60 ? `${node.text.slice(0, 60)}…` : node.text}
                        </p>
                      )}
                      <input
                        className="csReferenceRange"
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round((node.referenceStrength ?? 1) * 100)}
                        onChange={event => { onUpdateNode(node.id, { referenceStrength: Number(event.target.value) / 100 }) }}
                      />
                      <div className="csReferenceActions">
                        {node.kind !== 'text' && (
                          <button type="button" className="csReferenceButton" onClick={() => { onOpenNode(node) }}>
                            {node.kind === 'video' || node.kind === 'audio' ? t('refPlay') : t('refView')}
                          </button>
                        )}
                        <button type="button" className="csReferenceButton" onClick={() => { onReferenceToChat(node) }}>
                          {t('refQuoteToChat')}
                        </button>
                        <button type="button" className="csReferenceButton" onClick={() => { onUpdateNode(node.id, { isReference: false }) }}>
                          {t('refRemove')}
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </section>
  )
}
