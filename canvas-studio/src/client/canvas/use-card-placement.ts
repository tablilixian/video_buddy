/**
 * 轻量卡片（四视图重新生成卡 / 交给 agent 处理卡）的**放置与锚定**。
 *
 * 与 NodeInputCard 的定位规则逐项一致（锚在节点正下方、随画布缩放走 CSS 独立
 * `scale`、横向夹取、详情抽屉顶夹），只是卡宽由调用方给定 —— 轻量卡有自己的
 * 固定宽度（460 / 560），不复用输入卡的 760/792。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { CHROME_GAP, chromeScaleOf } from '../../canvas-view.js'

export interface CardPlacementOptions {
  readonly node: StudioCanvasNode
  readonly view: StudioCanvasView
  readonly viewport: { readonly width: number; readonly height: number }
  readonly bottomInset: number
  /** 卡片基准宽度上限（px）。 */
  readonly widthMax: number
  /** 视口宽度占比上限（视觉宽 ≤ 视口宽 × 该比例）。 */
  readonly viewportRatio: number
}

export interface CardPlacement {
  readonly rootRef: React.RefObject<HTMLDivElement>
  readonly entered: boolean
  /** 节点整个滚出视野 ⇒ false（调用方直接不渲染）。 */
  readonly visible: boolean
  readonly style: { readonly left: number; readonly top: number; readonly width: string; readonly scale: string }
}

export function useCardPlacement(options: CardPlacementOptions): CardPlacement {
  const { node, view, viewport, bottomInset, widthMax, viewportRatio } = options
  const rootRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [entered, setEntered] = useState(false)
  useEffect(() => { setEntered(true) }, [])

  useLayoutEffect(() => {
    const el = rootRef.current
    if (el === null) return
    const next = { width: el.offsetWidth, height: el.offsetHeight }
    setSize(previous => (previous.width === next.width && previous.height === next.height ? previous : next))
  })

  const scale = view.scale
  const effScale = scale * chromeScaleOf(node.width)
  const anchorX = view.x + (node.x + node.width / 2) * scale
  const nodeBottom = view.y + (node.y + node.height) * scale
  const nodeTop = view.y + node.y * scale
  const visible = !(nodeBottom < 0 || nodeTop > viewport.height)
  const top = nodeBottom + CHROME_GAP * effScale
  const half = size.width / 2
  const clampedLeft = size.width > 0
    ? Math.min(Math.max(anchorX, half * effScale + 8), Math.max(viewport.width - half * effScale - 8, half * effScale + 8))
    : anchorX
  const maxTop = viewport.height - bottomInset - size.height * effScale - 8
  const clampedTop = bottomInset > 0 && size.height > 0 && maxTop > 0 ? Math.min(top, maxTop) : top
  const layoutWidth = Math.min(widthMax, (viewport.width * viewportRatio) / Math.max(effScale, 1e-6))
  return {
    rootRef,
    entered,
    visible,
    style: { left: clampedLeft, top: clampedTop, width: `${Math.round(layoutWidth)}px`, scale: `${effScale}` },
  }
}
