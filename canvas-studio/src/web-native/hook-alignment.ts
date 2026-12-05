/**
 * 画面 hook 与旁白的音画对齐（CV-502 · N3 / 复盘 §3.4）。
 *
 * 真机镜 6：追问句在画面上 56.2s 出现，旁白 56.1s 已结束 —— 观众看到问题，
 * 但没有人念出来。旧检查只验「旁白不跨屏」（上界），没人验「hook 和旁白是否对上」。
 *
 * 判据（D 方案原文）：镜页用 `data-hook="<文案>"` 声明画面提问 / 钩子，CSS 动画的
 * `delay` 就是它的出现时刻；与旁白起点偏差 > 1s 报 warning。
 *
 * ## 已知边界
 *
 * 只读**静态 CSS**（内联 `<style>` + tokens.css）：`style=""` 里的 `animation-delay`、
 * JS 动态加的类、`@media` 覆盖都判不到；判不到时按「立即出现（0ms）」处理并如实
 * 在回执里标出口径，不假装判过。
 */
import { parseAttributes } from './document.js'
import { analyzeAnimations } from './rules/timing.js'

/** 允许的偏差（秒）。 */
export const HOOK_TOLERANCE_MS = 1_000

export interface HookDeclaration {
  readonly text: string
  /** 出现时刻（毫秒，镜内相对时间）。0 = 首帧就在。 */
  readonly appearanceMs: number
  /** 匹配到的动画选择器（回执点名用）；没有动画时为 undefined。 */
  readonly selector?: string | undefined
  readonly tag: string
}

const TAG_PATTERN = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*?)(\/?)>/gu

/** 找第一个声明 `data-hook` 的元素，并用静态 CSS 推断它的出现时刻。 */
export function findHook(html: string, cssText: string): HookDeclaration | undefined {
  for (const match of html.matchAll(TAG_PATTERN)) {
    const tag = (match[1] ?? '').toLowerCase()
    const attributes = parseAttributes(match[2] ?? '')
    const hook = attributes.find((attribute) => attribute.name === 'data-hook')
    if (hook === undefined) continue
    const classes = (attributes.find((attribute) => attribute.name === 'class')?.value ?? '')
      .split(/\s+/u)
      .filter((entry) => entry !== '')
    const id = attributes.find((attribute) => attribute.name === 'id')?.value ?? ''
    const matchers = [
      ...classes.map((name) => `.${name}`),
      ...(id === '' ? [] : [`#${id}`]),
      '[data-hook]',
    ]
    const animations = analyzeAnimations(cssText).samples
    const matched = animations.filter((sample) => matchers.some((matcher) => sample.selector.includes(matcher)))
    const appearanceMs = matched.length === 0 ? 0 : Math.min(...matched.map((sample) => sample.delayMs))
    return {
      text: hook.value,
      appearanceMs,
      ...(matched[0] === undefined ? {} : { selector: matched[0].selector }),
      tag,
    }
  }
  return undefined
}

export interface HookAlignmentFacts {
  readonly hookText: string
  /** hook 出现时刻（镜内相对毫秒）。 */
  readonly appearanceMs: number
  /** 这一镜旁白的起点（镜内相对毫秒，N1 下恒为 0）。 */
  readonly narrationStartMs?: number
  /** 这一镜旁白的结束时刻（镜内相对毫秒）；未知则不判「已结束」。 */
  readonly narrationEndMs?: number | undefined
  readonly toleranceMs?: number
}

export interface HookAlignmentVerdict {
  readonly ok: boolean
  readonly note: string
  /** 偏差（毫秒，正 = hook 晚于旁白起点）。 */
  readonly deviationMs: number
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`
}

/**
 * 判 hook 是否与旁白起点对齐（纯函数）。
 *
 * `appearanceMs` 是静态 CSS 能读到的**最早**动画延迟；读不到按 0 处理（首帧就在），
 * 那属于「没声明出现时刻」，不是缺陷。
 */
export function judgeHookAlignment(facts: HookAlignmentFacts): HookAlignmentVerdict {
  const tolerance = facts.toleranceMs ?? HOOK_TOLERANCE_MS
  const start = facts.narrationStartMs ?? 0
  const deviationMs = facts.appearanceMs - start
  if (Math.abs(deviationMs) <= tolerance) {
    return {
      ok: true,
      deviationMs,
      note: `hook「${facts.hookText}」在 ${seconds(facts.appearanceMs)} 出现，与旁白起点偏差 ${seconds(Math.abs(deviationMs))}（≤ 1s）`,
    }
  }
  const ended = facts.narrationEndMs !== undefined && facts.appearanceMs > facts.narrationEndMs
  return {
    ok: false,
    deviationMs,
    note: `⚠ hook 音画错位：画面「${facts.hookText}」在 ${seconds(facts.appearanceMs)} 出现，`
      + `旁白起点 ${seconds(start)}，偏差 ${seconds(Math.abs(deviationMs))} > 1s`
      + (ended ? '，且旁白在 hook 出现前已结束' : '')
      + ' —— 把 hook 的动画 `delay` 调到旁白开口处，或补一句旁白；不要靠观众自己读画面。',
  }
}
