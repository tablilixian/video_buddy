/**
 * WN-14 · 机制镜几何自洽（CV-502 · B）。
 *
 * 日晷首稿的返工不是代码问题：太阳在影子同侧、影子没接到杆底、读数被画幅裁掉、
 * 两个标签叠在一起。WN-11/12/13 只查「写法会不会让浏览器画错」，查不了「画对了但因果不成立」。
 *
 * 判据边界：
 * - **opt-in**：只有元素带 `data-mech="sundial"` 才跑，其它镜一律放行（零误报优先）。
 * - **只 warning**：几何不成立仍可渲染；让创作者看回执决定要不要重写，不抢预览闸门的活。
 * - **纯函数**：只读 `HtmlElement` 属性表，不读盘、不算 CSS transform。标记属性是契约的一部分：
 *   `data-mech-at="x,y"`（点）/ `data-mech-from` + `data-mech-to`（影子两端）/
 *   `data-mech-box="x,y,w,h"`（刻度 / 读数 / 标签的轴对齐框），坐标与 `data-canvas` 同口径。
 *   CSS 位移、SVG transform 不做推断 —— 猜错比漏报更贵。
 */
import type { HtmlElement } from '../document.js'
import { attributeOf } from '../document.js'
import type { CanvasBox } from '../preflight.js'
import type { PreflightRule, RuleOutcome } from '../preflight.js'

export interface GeometryPoint {
  readonly x: number
  readonly y: number
}

export interface GeometryBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type SundialGeometryCode =
  | 'sun-shadow-same-side'
  | 'shadow-not-anchored'
  | 'out-of-canvas'
  | 'label-overlap'

export interface SundialGeometryIssue {
  readonly code: SundialGeometryCode
  readonly detail: string
}

function pointOf(element: HtmlElement, attribute: string): GeometryPoint | undefined {
  const raw = attributeOf(element, attribute)
  if (raw === undefined) return undefined
  const matched = /^\s*([-+]?(?:\d+\.?\d*|\.\d+))\s*,\s*([-+]?(?:\d+\.?\d*|\.\d+))\s*$/u.exec(raw)
  if (matched === null) return undefined
  const x = Number(matched[1])
  const y = Number(matched[2])
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined
}

function boxOf(element: HtmlElement, attribute: string): GeometryBox | undefined {
  const raw = attributeOf(element, attribute)
  if (raw === undefined) return undefined
  const parts = raw.split(',').map((part) => part.trim())
  if (parts.length !== 4) return undefined
  const values = parts.map(Number)
  if (values.some((value) => !Number.isFinite(value))) return undefined
  const [x, y, width, height] = values as [number, number, number, number]
  return width > 0 && height > 0 ? { x, y, width, height } : undefined
}

const lengthOf = (point: GeometryPoint): number => Math.hypot(point.x, point.y)

/** 交集面积占较小框的比例；> threshold 才算「叠在一起」（贴边不算）。 */
export function overlapRatio(a: GeometryBox, b: GeometryBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (width <= 0 || height <= 0) return 0
  const smaller = Math.min(a.width * a.height, b.width * b.height)
  return smaller > 0 ? (width * height) / smaller : 0
}

/**
 * 一次纯几何检查。任一项缺标记 / 数值不可解析 ⇒ 跳过那一项（宁可漏报，不把「看不懂」当成错）。
 */
export function checkSundialGeometry(
  elements: readonly HtmlElement[],
  canvas: CanvasBox,
): readonly SundialGeometryIssue[] {
  const root = elements.find((element) => (attributeOf(element, 'data-mech') ?? '').split(/\s+/u).includes('sundial'))
  if (root === undefined) return []

  const roles = new Map<string, HtmlElement[]>()
  for (const element of elements) {
    const role = attributeOf(element, 'data-mech-role')
    if (role === undefined) continue
    const bucket = roles.get(role) ?? []
    bucket.push(element)
    roles.set(role, bucket)
  }
  const first = (role: string): HtmlElement | undefined => roles.get(role)?.[0]
  const issues: SundialGeometryIssue[] = []

  const sun = first('sun')
  const gnomon = first('gnomon')
  const shadow = first('shadow')
  const sunAt = sun === undefined ? undefined : pointOf(sun, 'data-mech-at')
  const gnomonAt = gnomon === undefined ? undefined : pointOf(gnomon, 'data-mech-at')
  const shadowFrom = shadow === undefined ? undefined : pointOf(shadow, 'data-mech-from')
  const shadowTo = shadow === undefined ? undefined : pointOf(shadow, 'data-mech-to')
  if (sunAt !== undefined && gnomonAt !== undefined && shadowFrom !== undefined && shadowTo !== undefined) {
    const sunVector = { x: sunAt.x - gnomonAt.x, y: sunAt.y - gnomonAt.y }
    const shadowVector = { x: shadowTo.x - shadowFrom.x, y: shadowTo.y - shadowFrom.y }
    if (lengthOf(sunVector) > 1 && lengthOf(shadowVector) > 1) {
      const dot = sunVector.x * shadowVector.x + sunVector.y * shadowVector.y
      if (dot >= 0) {
        issues.push({
          code: 'sun-shadow-same-side',
          detail: '太阳与影子落在杆底的同一侧（点积 ≥ 0）——影子必须背向太阳；把 data-mech-to 移到杆底另一侧',
        })
      }
    }
    const tolerance = Math.max(8, Math.min(canvas.width, canvas.height) * 0.01)
    const anchorGap = Math.hypot(shadowFrom.x - gnomonAt.x, shadowFrom.y - gnomonAt.y)
    if (anchorGap > tolerance) {
      issues.push({
        code: 'shadow-not-anchored',
        detail: '影子起点离杆底 ' + String(Math.round(anchorGap)) + 'px（容差 ' + String(Math.round(tolerance)) + 'px）——'
          + '把 data-mech-from 写成杆底的 data-mech-at，否则影子像悬空',
      })
    }
  }

  const margin = Math.min(canvas.width, canvas.height) * 0.01
  const inCanvas = (box: GeometryBox): boolean => box.x >= -margin && box.y >= -margin
    && box.x + box.width <= canvas.width + margin && box.y + box.height <= canvas.height + margin
  for (const role of ['scale', 'reading'] as const) {
    for (const element of roles.get(role) ?? []) {
      const box = boxOf(element, 'data-mech-box')
      if (box !== undefined && !inCanvas(box)) {
        issues.push({
          code: 'out-of-canvas',
          detail: `${role === 'scale' ? '刻度' : '读数'}框 (${String(box.x)},${String(box.y)},${String(box.width)},${String(box.height)})`
            + ` 超出画幅 ${String(canvas.width)}×${String(canvas.height)} —— 收紧坐标或换机位`,
        })
      }
    }
  }

  const labels = (roles.get('label') ?? [])
    .map((element) => boxOf(element, 'data-mech-box'))
    .filter((box): box is GeometryBox => box !== undefined)
  for (let i = 0; i < labels.length; i += 1) {
    for (let j = i + 1; j < labels.length; j += 1) {
      const a = labels[i]!
      const b = labels[j]!
      if (overlapRatio(a, b) <= 0.1) continue
      issues.push({
        code: 'label-overlap',
        detail: `第 ${String(i + 1)} / ${String(j + 1)} 个标签框重叠 ${String(Math.round(overlapRatio(a, b) * 100))}%`
          + ' —— 拉开 data-mech-box 或删掉一个标签，别靠文字补因果',
      })
    }
  }
  return issues
}

export const WN_14_RULE: PreflightRule = {
  id: 'WN-14',
  label: '机制镜几何自洽（日晷）',
  severity: 'warning',
  run(context): RuleOutcome {
    const issues = checkSundialGeometry(context.doc.elements, context.canvas)
    if (issues.length === 0) {
      return { ok: true, detail: '非日晷镜或未标记几何锚点，跳过（标记后只告警不阻断）' }
    }
    return {
      ok: false,
      detail: issues.map((issue) => issue.detail).join('；'),
    }
  },
}
