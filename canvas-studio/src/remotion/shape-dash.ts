/**
 * CV-497（K1 补刀）· shape 虚线流动的纯计算（零 Remotion 依赖，Host 可测）。
 *
 * `stroke-dashoffset = -dashFlow × 轨内本地帧` —— 纯帧函数，确定性；
 * 未声明 dash / dashFlow ⇒ undefined（不写样式，旧 manifest 逐像素不变）。
 * 供 Shape.tsx 的 rect/circle/line SVG 增强路径与 polygon 族（arrow/triangle/star）
 * 共用同一口径，避免两处公式漂移。
 */
export function shapeDashOffset(
  dash: readonly [number, number] | undefined,
  dashFlow: number | undefined,
  frame: number,
): number | undefined {
  if (dash === undefined || dashFlow === undefined || !Number.isFinite(dashFlow)) return undefined
  return -dashFlow * frame
}

/** dash 声明 ⇒ stroke-dasharray 字符串；未声明 ⇒ undefined。 */
export function shapeDashArray(dash: readonly [number, number] | undefined): string | undefined {
  return dash === undefined ? undefined : `${dash[0]} ${dash[1]}`
}
