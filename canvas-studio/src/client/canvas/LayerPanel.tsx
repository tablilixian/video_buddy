import { isTextKindNode } from '../../contracts/canvas.js'
import { useState } from 'react'
import type { StudioCanvasNode } from '../../contracts/canvas.js'
import { kindAccentOf, kindLabelTextOf } from './labels.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'

/** 按类型选择的档位定义（框选退役后的替代品，2026-09-12 拍板）。 */
interface TypeFilter {
  value: string
  labelKey: StudioUiKey
  match(node: StudioCanvasNode): boolean
}

const TYPE_FILTERS: readonly TypeFilter[] = [
  // 参考图优先于图片档：isReference 的图片归「参考图」，不重复计入「图片」。
  { value: 'reference', labelKey: 'layerFilterReference', match: node => node.isReference === true },
  { value: 'image', labelKey: 'layerFilterImage', match: node => node.kind === 'image' && node.isReference !== true },
  { value: 'video', labelKey: 'layerFilterVideo', match: node => node.kind === 'video' },
  { value: 'text', labelKey: 'layerFilterText', match: isTextKindNode },
  { value: 'audio', labelKey: 'layerFilterAudio', match: node => node.kind === 'audio' },
]

/** Props for the layer list panel. */
export interface LayerPanelProps {
  nodes: readonly StudioCanvasNode[]
  selectedNodeIds: readonly string[]
  onSelect(id: string, multi: boolean): void
  /** 按类型 / 反选 / 清除：传入的 id 集合**整体替换**当前选区（走 store.selectNodes）。 */
  onSelectIds(ids: readonly string[]): void
  onDelete(ids: string[]): void
  onToggleLock(id: string): void
  onToggleVisibility(id: string): void
  onReorder(id: string, direction: 'front' | 'back' | 'forward' | 'backward'): void
}

/**
 * The layer list: every node as a row with thumbnail/kind, lock and visibility
 * toggles, z-order buttons, and delete. Click selects (ctrl/cmd multi-select);
 * group members indent under their group row. The header carries type-based
 * selection (marquee box-select was retired) plus invert/clear. Rendered with
 * the DSH theme tokens.
 */
export function LayerPanel(props: LayerPanelProps) {
  const { t } = useStudioUi()
  const { nodes, selectedNodeIds, onSelect, onSelectIds, onDelete, onToggleLock, onToggleVisibility, onReorder } = props
  const [query, setQuery] = useState('')
  const [typeValue, setTypeValue] = useState('')
  const selected = new Set(selectedNodeIds)

  const ordered = [...nodes].sort((left, right) => (left.zIndex ?? 0) - (right.zIndex ?? 0))
  // 批量选择只在可见节点上进行 —— 隐藏图层被「全选」悄悄圈进来再被批量删除
  // 是用户感知不到的事故源。
  const selectable = ordered.filter(node => node.visible !== false)
  const selectType = (value: string): void => {
    setTypeValue('')
    if (value === 'all') {
      onSelectIds(selectable.map(node => node.id))
      return
    }
    const filter = TYPE_FILTERS.find(candidate => candidate.value === value)
    if (filter === undefined) return
    onSelectIds(selectable.filter(node => filter.match(node)).map(node => node.id))
  }
  const invertSelection = (): void => {
    onSelectIds(selectable.filter(node => !selected.has(node.id)).map(node => node.id))
  }
  const filtered = query.trim().length > 0
    ? ordered.filter(node => (node.title ?? '').toLowerCase().includes(query.trim().toLowerCase()))
    : ordered
  const grouped = filtered.filter(node => node.parentId === undefined)
  const membersByGroup = new Map<string, StudioCanvasNode[]>()
  for (const node of filtered) {
    if (node.parentId === undefined) continue
    const list = membersByGroup.get(node.parentId) ?? []
    list.push(node)
    membersByGroup.set(node.parentId, list)
  }

  const renderRow = (node: StudioCanvasNode, depth: number): React.ReactNode => {
    const isSelected = selected.has(node.id)
    return (
      <div key={node.id}>
        <div
          // CV-197：类型色彩身份挂在行上 —— 左缘 3px 色条 + 缩略块牌面都由它驱动。
          className={[
            'csLayerRow',
            isSelected ? 'csLayerRowActive' : '',
            kindAccentOf(node.kind),
          ].filter(Boolean).join(' ')}
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
          onClick={event => { onSelect(node.id, event.ctrlKey || event.metaKey) }}
        >
          <span className="csLayerThumb">
            {node.kind === 'image' && node.url !== undefined
              ? <img src={node.url} alt="" draggable={false} />
              : node.kind === 'video' && node.url !== undefined
                ? <video src={node.url} muted preload="metadata" />
                : node.kind === 'audio' && node.url !== undefined
                  ? <span className="csLayerThumbKind csLayerThumbAudio">♪</span>
                  : <span className="csLayerThumbKind">{kindLabelTextOf(node.kind, t)}</span>}
          </span>
          <span className="csLayerTitle">{node.title ?? kindLabelTextOf(node.kind, t)}</span>
          <span className="csLayerActions">
            <button
              type="button"
              className={node.locked ? 'csLayerAction csLayerActionActive' : 'csLayerAction'}
              title={node.locked ? t('layerUnlock') : t('layerLock')}
              onClick={event => { event.stopPropagation(); onToggleLock(node.id) }}
            >
              {node.locked ? '🔒' : '🔓'}
            </button>
            <button
              type="button"
              className={node.visible === false ? 'csLayerAction' : 'csLayerAction csLayerActionActive'}
              title={node.visible === false ? t('layerShow') : t('layerHide')}
              onClick={event => { event.stopPropagation(); onToggleVisibility(node.id) }}
            >
              {node.visible === false ? '👁️‍🗨️' : '👁️'}
            </button>
            <button type="button" className="csLayerAction" title={t('layerFront')} onClick={event => { event.stopPropagation(); onReorder(node.id, 'front') }}>↑↑</button>
            <button type="button" className="csLayerAction" title={t('layerBack')} onClick={event => { event.stopPropagation(); onReorder(node.id, 'back') }}>↓↓</button>
            <button
              type="button"
              className="csLayerAction csLayerActionDanger"
              title={t('delete')}
              onClick={event => { event.stopPropagation(); onDelete([node.id]) }}
            >
              ×
            </button>
          </span>
        </div>
        {(membersByGroup.get(node.id) ?? []).map(member => renderRow(member, depth + 1))}
      </div>
    )
  }

  return (
    <aside className="csLayerPanel">
      <header className="csLayerPanelHeader">
        <span>{t('layerTitle')}</span>
        <input
          className="csLayerSearch"
          placeholder={t('layerSearch')}
          value={query}
          onChange={event => { setQuery(event.target.value) }}
        />
      </header>
      <div className="csLayerQuickSelect">
        <select
          className="csLayerTypeSelect"
          value={typeValue}
          onChange={event => { selectType(event.target.value) }}
          title={t('layerTypeTitle')}
        >
          <option value="" disabled>{t('layerTypePlaceholder')}</option>
          <option value="all">{t('layerAllNodes')}</option>
          {TYPE_FILTERS.map(filter => (
            <option key={filter.value} value={filter.value}>{t(filter.labelKey)}</option>
          ))}
        </select>
        <button type="button" className="csLayerAction" title={t('layerInvertTitle')} onClick={invertSelection}>{t('layerInvert')}</button>
        <button type="button" className="csLayerAction" title={t('layerClearTitle')} onClick={() => { onSelectIds([]) }}>{t('layerClear')}</button>
      </div>
      <div className="csLayerList">
        {grouped.length === 0 ? <div className="csLayerEmpty">{t('layerEmpty')}</div> : grouped.map(node => renderRow(node, 0))}
      </div>
    </aside>
  )
}