import { memo } from 'react'
import type { StudioCanvasNode, StudioCanvasOperationType } from '../../contracts/canvas.js'
import { buildEdgePath, edgeControlBounds, sourceAnchor, targetAnchor } from '../../canvas-geometry.js'
import { OPERATION_LABEL_KEYS } from './labels.js'
import { studioUiT, useStudioUi } from '../studio-locale.js'

/** Props for the bloodline edge overlay. */
export interface CanvasEdgesProps {
  nodes: readonly StudioCanvasNode[]
  /** Selected node ids (edge highlight when either endpoint is selected). */
  selectedNodeIds: readonly string[]
  /** 当前视口缩放（CV-032：线宽与 chip 反向缩放，屏幕尺寸恒定）。 */
  scale: number
  /** R-P0-12：当前选中的边（Delete 断开）。 */
  selectedEdge?: Readonly<{ sourceId: string; targetId: string }> | null
  /** 点选一条边（点击命中层）。缺省 = 边不可交互。 */
  onEdgeSelect?(sourceId: string, targetId: string): void
  /**
   * A-2 步骤二：可视区的**世界坐标**框（调用方已含描边/箭头余量）——
   * 整条落在框外的边直接跳过（曲线不可能回到框内）。缺省 = 不裁剪，
   * 既有调用方（宿主测试 / 预览台直连挂载）行为不变。
   */
  viewport?: Readonly<{ x: number; y: number; width: number; height: number }>
}

/** Edge color per operation type (reference ConnectionLines palette subset). */
const OPERATION_COLORS: Readonly<Record<StudioCanvasOperationType, string>> = {
  'text-to-image': '#22c55e',
  'image-to-image': '#3b82f6',
  'text-to-video': '#06b6d4',
  'image-to-video': '#8b5cf6',
  'mkr-video': '#a855f7',
  'style-transfer': '#f59e0b',
  'background-replace': '#f97316',
  expand: '#ec4899',
  'background-remove': '#14b8a6',
  variant: '#84cc16',
  import: '#6b7280',
  drawing: '#eab308',
  storyboard: '#f59e0b',
  'storyboard-split': '#f97316',
  look: '#0ea5e9',
  'character-sheet': '#3b82f6',
  'scene-concept': '#10b981',
  'video-clip': '#06b6d4',
  'video-composite': '#a855f7',
  'text-to-audio': '#f43f5e',
}

/** Source-role labels for multi-source operations (index-aligned). */
const SOURCE_ROLE_LABELS: Readonly<Partial<Record<StudioCanvasOperationType, readonly string[]>>> = {
  // video_generate 首尾帧书挡：血缘顺序 = [filename（首帧）, filenameTail（尾帧）]。
  'image-to-video': ['edgeFrameFirst', 'edgeFrameLast'],
}

/**
 * D-2（2026-10-02）：多参考视频（video_composite / Ref2VA）的来源边标签。
 * 参考图锚的是 `<Picture N>`（角色/场景/风格），**不是**首帧/中间帧/尾帧——
 * 旧的帧位标签会让用户把参考图误当关键帧；分镜卡（text）继承进血缘时也不能
 * 落到操作全称（此前越界回落显示旧多关键帧缩写全称，即「文本被描述成参考缩写」）。
 */
function multiReferenceChipLabel(sourceKind: string | undefined, index: number): string {
  const t = studioUiT()
  return sourceKind === 'text' ? t('edgeStoryboard') : t('edgeReference', { index: index + 1 })
}

/** Marker id suffix must stay URL-safe; operation types are already safe. */
function markerId(operation: StudioCanvasOperationType): string {
  return `cs-arrow-${operation}`
}

/** A-2 步骤二：外包盒与可视区框的相交判定（贴边相切也算命中，保守方向）。 */
function intersects(
  a: Readonly<{ x: number; y: number; width: number; height: number }>,
  b: Readonly<{ x: number; y: number; width: number; height: number }>,
): boolean {
  return a.x <= b.x + b.width
    && a.x + a.width >= b.x
    && a.y <= b.y + b.height
    && a.y + a.height >= b.y
}

/**
 * A-2 步骤二：单条血缘边（命中层 + 可见线 + chip）。memo 化后拖拽帧里与被拖
 * 节点无关的边 props 全等（d / 坐标 / inv / 高亮态不变）、整条跳过重渲染；
 * key = `${sourceId}->${targetId}`（原渲染序不变，React 按 key 复用）。
 */
const CanvasEdge = memo(function CanvasEdge(props: {
  sourceId: string
  targetId: string
  /** 贝塞尔 `d`（buildEdgePath 产物，与起草线同一份几何）。 */
  d: string
  color: string
  marker: string
  highlighted: boolean
  /** CV-032：1/scale 反向补偿（屏幕尺寸恒定）。拖拽期间 scale 不变。 */
  inv: number
  chipLabel: string
  chipX: number
  chipY: number
  chipWidth: number
  chipHeight: number
  showChip: boolean
  onEdgeSelect?(sourceId: string, targetId: string): void
}) {
  const { sourceId, targetId, d, color, marker, highlighted, inv, chipLabel, chipX, chipY, chipWidth, chipHeight, showChip, onEdgeSelect } = props
  return (
    <g>
      {/* 命中层：透明宽笔画吃住点击（可见线只有 3.5 单位宽，难点中）。 */}
      <path
        d={d}
        stroke="transparent"
        strokeWidth={16 * inv}
        fill="none"
        style={{ pointerEvents: onEdgeSelect === undefined ? 'none' : 'stroke', cursor: 'pointer' }}
        onPointerDown={event => {
          if (onEdgeSelect === undefined) return
          event.stopPropagation()
          onEdgeSelect(sourceId, targetId)
        }}
      />
      <path
        className="csEdge"
        d={d}
        stroke={color}
        strokeWidth={(highlighted ? 5 : 3.5) * inv}
        opacity={highlighted ? 1 : 0.6}
        markerEnd={`url(#${marker})`}
        style={{ pointerEvents: 'none' }}
      />
      {showChip && (
        <g>
          <rect
            x={chipX - chipWidth / 2}
            y={chipY - chipHeight / 2}
            width={chipWidth}
            height={chipHeight}
            rx={4 * inv}
            fill="#1f2937"
            stroke={color}
            strokeWidth={1 * inv}
            opacity={0.9}
          />
          <text
            x={chipX}
            y={chipY + 4 * inv}
            fill={color}
            fontSize={10 * inv}
            textAnchor="middle"
            className="csEdgeChipText"
          >
            {chipLabel}
          </text>
        </g>
      )}
    </g>
  )
})

/**
 * Bloodline edges: every node draws a bezier from each of its `sourceIds`
 * sources to its own left edge, colored by the target node's operationType
 * with an arrow marker and a Chinese operation chip at the midpoint (the
 * reference ConnectionLines rendering, adapted to canvas-space coordinates —
 * this SVG sits inside the transformed layer, so no manual offset/scale).
 * CV-032：线宽 / 箭头 / chip 均按 1/scale 反向补偿，小缩放下保持屏幕尺寸
 * 恒定（此前 3.5 用户单位宽度在 0.3x 缩放下不足 1px，几乎不可见）；箭头
 * marker 默认随 strokeWidth 缩放，无需单独补偿。CV-014：chip 低缩放隐藏
 * （scale < 0.6）只留线，选中节点相关边的 chip 始终保留。
 * There is no separate edge table — edges are derived from the node graph at
 * render time (plan §7.3).
 *
 * A-2 步骤二（bug-analysis/A-2.md 热点 2）：拖拽每帧 nodes 引用必变，顶层
 * memo 挡不住；两层收口 —— ① 视口裁剪：给了 `viewport` 时先用
 * edgeControlBounds 粗剔除，框外边不建 path 不出 DOM；② 按边 memo：框内边
 * 抽成 CanvasEdge 子组件，未受拖拽影响的边 props 全等跳过重渲染。
 */
export function CanvasEdgesInner(props: CanvasEdgesProps) {
  const { nodes, selectedNodeIds, scale, selectedEdge, onEdgeSelect, viewport } = props
  const { t } = useStudioUi()
  const inv = 1 / Math.max(scale, 0.05)
  const chipsVisible = scale >= 0.6
  const byId = new Map(nodes.map(node => [node.id, node]))
  const selected = new Set(selectedNodeIds)
  // CR-059：`import` 常驻集合（节点无 operationType 时 operation 回落 'import'，
  // 箭头同样引用 cs-arrow-import），保证该 marker 恰好生成一次，不再需要多余的
  // 显式 <marker> 定义，消除 SVG id 重复。
  const operationTypes = new Set<StudioCanvasOperationType>([
    ...nodes.map((node) => node.operationType).filter(Boolean) as StudioCanvasOperationType[],
    'import',
  ])
  const paths: React.ReactNode[] = []

  for (const node of nodes) {
    if (node.sourceIds.length === 0) continue
    const operation = node.operationType ?? 'import'
    const color = OPERATION_COLORS[operation] ?? '#6b7280'
    const label = t(OPERATION_LABEL_KEYS[operation] ?? 'edgeOperationFallback')
    const roles = SOURCE_ROLE_LABELS[operation]
    const to = targetAnchor(node)

    node.sourceIds.forEach((sourceId, index) => {
      const source = byId.get(sourceId)
      if (source === undefined) return
      const from = sourceAnchor(source)
      // A-2：视口裁剪 —— 控制点包围盒整块落在可视区外（含余量）的边整条跳过。
      // 选中态不豁免：框外的边本就看不见也点不到，Delete 走 selectedEdge 记录
      // （不依赖 DOM 在场）。
      if (viewport !== undefined && !intersects(edgeControlBounds(from, to), viewport)) return
      const d = buildEdgePath(from, to)
      // R-P0-12：边可点选——选中态高亮，Delete 断开（CanvasSurface 键盘处理）。
      const edgeSelected = selectedEdge != null
        && selectedEdge.sourceId === sourceId
        && selectedEdge.targetId === node.id
      const highlighted = edgeSelected || selected.has(node.id) || selected.has(source.id)
      const midX = (from.x + to.x) / 2
      const midY = (from.y + to.y) / 2
      const chipLabel = operation === 'mkr-video'
        ? multiReferenceChipLabel(source.kind, index)
        : roles?.[index] !== undefined ? t(roles[index] as Parameters<typeof t>[0]) : label
      // CV-032：屏幕尺寸恒定（用户单位 = 屏幕像素 / scale）。
      const chipWidth = Math.max(chipLabel.length * 8 + 16, 50) * inv
      const chipHeight = 20 * inv
      const showChip = chipsVisible || highlighted
      paths.push(
        <CanvasEdge
          key={`${sourceId}->${node.id}`}
          sourceId={sourceId}
          targetId={node.id}
          d={d}
          color={color}
          marker={markerId(operation)}
          highlighted={highlighted}
          inv={inv}
          chipLabel={chipLabel}
          chipX={midX}
          chipY={midY}
          chipWidth={chipWidth}
          chipHeight={chipHeight}
          showChip={showChip}
          {...(onEdgeSelect !== undefined ? { onEdgeSelect } : {})}
        />,
      )
    })
  }

  return (
    <svg className="csEdges" width={1} height={1}>
      <defs>
        {[...operationTypes].map(operation => (
          <marker
            key={markerId(operation)}
            id={markerId(operation)}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill={OPERATION_COLORS[operation] ?? '#6b7280'} />
          </marker>
        ))}
      </defs>
      {paths}
    </svg>
  )
}

// CR-063：edges 只依赖 nodes/selectedNodeIds/scale——memo 后无关重渲染不再
// 每帧重建 byId Map 与全部 path（拖拽时只有被移动节点的边需要重算，但 nodes
// 引用变化会让本组件重渲染；本 memo 主要挡「无关重渲染」的浪费）。
// A-2 后拖拽帧的真实收口在循环内：视口裁剪 + 按边 memo（见 CanvasEdge）。
export const CanvasEdges = memo(CanvasEdgesInner)
