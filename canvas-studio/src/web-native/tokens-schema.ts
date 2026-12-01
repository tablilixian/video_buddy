/**
 * `tokens.css` 的变量白名单（CV-500 · T-38）。
 *
 * §6.6 的口径：镜页样式**只准**用这些变量及其派生值。为什么要有白名单而不是「随便写 CSS」：
 * 跨镜视觉一致靠的是同一份底座；一旦允许每镜自定义主色，二十个镜就是二十套配色，
 * 「风格统一」只剩嘴上说。
 *
 * 但白名单**不是硬闸**：`--wn-*` 之外的自定义属性不阻断；`color` / `font-family` 直接写
 * 字面量只给 warning。理由是「过闸但难看」不能反过来做成「过闸但写不出样式」
 * —— 规则太紧时创作者只会绕过它（§6.6 第 1 条）。
 */
import { GENERIC_FAMILIES } from './rules/font.js'

/** 全部受支持的 `--wn-*` 变量（顺序即 `tokens.css` 里的输出顺序）。 */
export const TOKEN_VARIABLES = [
  '--wn-color-bg',
  '--wn-color-bg-layer',
  '--wn-color-fg',
  '--wn-color-accent',
  '--wn-color-accent-2',
  '--wn-color-muted',
  '--wn-font-display',
  '--wn-font-body',
  '--wn-radius',
  '--wn-space-1',
  '--wn-space-2',
  '--wn-space-3',
  '--wn-space-4',
  '--wn-space-5',
  '--wn-space-6',
  '--wn-shadow',
  '--wn-ease',
  '--wn-motion-unit',
] as const

export type TokenVariable = typeof TOKEN_VARIABLES[number]

export const TOKEN_SET: ReadonlySet<string> = new Set(TOKEN_VARIABLES)

/**
 * **HTML 专属**变量：`ThemePreset` 里没有对应项（它只管颜色与帧数动效基线）。
 * 边界必须写明 —— 把排版类变量说成「与 Remotion 一一对应」是假的（§6.6 第 4 条）。
 */
export const HTML_ONLY_VARIABLES: ReadonlySet<string> = new Set<TokenVariable>([
  '--wn-radius',
  '--wn-space-1',
  '--wn-space-2',
  '--wn-space-3',
  '--wn-space-4',
  '--wn-space-5',
  '--wn-space-6',
  '--wn-shadow',
  '--wn-font-display',
  '--wn-font-body',
  '--wn-color-accent-2',
  '--wn-color-muted',
])

/** 与 `ThemePreset` 逐项对账的变量（`tests/web-native-tokens.test.mjs` 钉死这条对应关系）。 */
export const THEME_ALIGNED_VARIABLES: ReadonlySet<string> = new Set<TokenVariable>([
  '--wn-color-bg',
  '--wn-color-bg-layer',
  '--wn-color-fg',
  '--wn-color-accent',
  '--wn-ease',
  '--wn-motion-unit',
])

/** 页面允许直接写的通用族（不算「系统字体」，见 WN-03 的 GENERIC_FAMILIES）。 */
export const SAFE_GENERIC_FAMILIES: ReadonlySet<string> = GENERIC_FAMILIES

export interface TokenMapEntry {
  readonly name: string
  readonly value: string
}

/** 白名单校验：回执里点名未知变量（不阻断，供创作者自查）。 */
export function unknownTokenVariables(names: readonly string[]): string[] {
  return names.filter((name) => name.startsWith('--wn-') && !TOKEN_SET.has(name))
}
