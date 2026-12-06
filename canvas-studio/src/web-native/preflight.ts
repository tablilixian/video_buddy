/**
 * 预检入口与规则注册表（CV-500 · T-04）。
 *
 * 形态照 HyperFrames `shouldBlockRender`：**任一 error 级规则失败即拒绝渲染**，
 * warning 只进回执不阻断。规则表数据化（`id` / `label` / `severity` / `run`），
 * 这样 T-08 的反向变异可以逐条删实现再验红，也便于回执直接点名未过规则。
 *
 * 规则分工的边界（谁在哪一层判）：
 * - **静态**（本模块，纯函数 + 读盘）：源码里能看出来的事 —— 外链、缺文件、画幅声明、
 *   音轨、随机源、`@font-face` 缺失、动画时长声明。
 * - **运行时**（`render-seek.ts` / `render-host.ts`）：只有真起窗口才知道的事 ——
 *   `fonts.check()`、同帧连截像素全等（WN-08）。这类规则在 `runPreflight` 里返回
 *   `skipped`，由渲染侧补判并把结果并回同一张回执（否则「预检过了」会被误读成全绿）。
 */
import type { HtmlDocument } from './document.js'
import { loadHtmlDocument } from './document.js'
import { WN_01_RULE, WN_04_RULE } from './rules/media.js'
import { WN_02_RULE } from './rules/nondeterministic.js'
import { WN_03_RULE } from './rules/font.js'
import { WN_05_RULE } from './rules/canvas.js'
import { WN_06_RULE } from './rules/timing.js'
import { WN_07_RULE } from './rules/bindings.js'
import { WN_08_RULE } from './rules/idempotent.js'
import { WN_09_RULE } from './rules/audio.js'
import { WN_10_RULE } from './rules/script-purity.js'
import { WN_11_RULE, WN_12_RULE, WN_13_RULE } from './rules/authoring.js'
import { WN_14_RULE } from './rules/mechanism.js'

export type PreflightSeverity = 'error' | 'warning'

export interface RuleOutcome {
  readonly ok: boolean
  /** 人读的一句话（失败必填，通过可留一句口径说明）。 */
  readonly detail?: string
  /** 覆盖规则声明的 severity（少数情况下同一条规则的分支等级不同）。 */
  readonly severity?: PreflightSeverity
}

export interface CanvasBox {
  readonly width: number
  readonly height: number
}

export interface RuleContext {
  readonly doc: HtmlDocument
  /** `data.json` 的内容（可选）。给了 WN-07 才做键名对账；没给只判残留。 */
  readonly bindings: Readonly<Record<string, unknown>> | undefined
  /**
   * `data.json` **在盘上但读不出来**（JSON 解析失败 / 不是对象）时的原因（可选）。
   * 给了 WN-07 直接判 error：渲染时注入必然失败，占位文本会原样入片（CV-502 · S1）。
   */
  readonly bindingsError: string | undefined
  /** 分镜先定的镜时长（秒）。缺失 = 调用方没给且页面没声明。 */
  readonly shotSeconds: number | undefined
  /** 目标画幅（分镜 spec 的画幅，不是页面自称的画幅）。 */
  readonly canvas: CanvasBox
  readonly fps: number
}

export interface PreflightRule {
  readonly id: string
  readonly label: string
  readonly severity: PreflightSeverity
  /** `true` = 只有真起窗口才能判，静态跑时标 skipped。 */
  readonly runtime?: boolean
  /** 跳过的规则在回执里留一句「为什么判不了、去哪判」，避免 skipped 被读成「通过」。 */
  readonly runtimeNote?: string
  run(context: RuleContext): RuleOutcome
}

export interface RuleResult {
  readonly id: string
  readonly label: string
  readonly severity: PreflightSeverity
  readonly ok: boolean
  /** 静态跑时该规则被跳过（运行时规则）。 */
  readonly skipped: boolean
  readonly detail?: string
}

export interface PreflightResult {
  /** 没有任何 error 级失败。warning 与 skipped 都不影响它。 */
  readonly ok: boolean
  readonly results: readonly RuleResult[]
  /** 直接可贴进回执的失败行（`WN-xx 标签：详情`）。 */
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
}

export interface PreflightOptions {
  readonly shotSeconds?: number
  readonly canvas?: CanvasBox
  readonly fps?: number
  /** `data.json` 内容；给了 WN-07 才能做键名对账（少键 = 渲染时留占位）。 */
  readonly bindings?: Readonly<Record<string, unknown>>
  /** `data.json` 在盘上但读不出来时的原因；给了 WN-07 判 error（见 {@link RuleContext.bindingsError}）。 */
  readonly bindingsError?: string
  /** 只跑这些规则（T-07 用样本判单条规则时必需）。 */
  readonly only?: readonly string[]
  /** 跳过这些规则。 */
  readonly skip?: readonly string[]
}

/**
 * 规则全集。**顺序即回执顺序**，按「先看能不能渲（阻断）→ 再看画得好不好」排，
 * 与文档 §5 的表一致。
 */
export const PREFLIGHT_RULES: readonly PreflightRule[] = [
  WN_01_RULE,
  WN_02_RULE,
  WN_03_RULE,
  WN_04_RULE,
  WN_05_RULE,
  WN_06_RULE,
  WN_07_RULE,
  WN_08_RULE,
  WN_09_RULE,
  WN_10_RULE,
  // CV-502 · J6：三条质量 warning（能渲但画面会错）。
  WN_11_RULE,
  WN_12_RULE,
  WN_13_RULE,
  // CV-502 · B：机制镜几何自洽（日晷），opt-in + 只告警。
  WN_14_RULE,
]

export const DEFAULT_CANVAS: CanvasBox = { width: 1920, height: 1080 }
export const DEFAULT_FPS = 30

function selected(rules: readonly PreflightRule[], options: PreflightOptions): PreflightRule[] {
  const only = options.only
  const skip = options.skip
  return rules.filter((rule) => {
    if (only !== undefined && only.length > 0 && !only.includes(rule.id)) return false
    if (skip !== undefined && skip.includes(rule.id)) return false
    return true
  })
}

/** 跑一遍静态预检。`only` 为空/缺省 = 全跑。 */
export function runPreflight(doc: HtmlDocument, options: PreflightOptions = {}): PreflightResult {
  const context: RuleContext = {
    doc,
    bindings: options.bindings,
    bindingsError: options.bindingsError,
    shotSeconds: options.shotSeconds ?? doc.declaredShotSeconds,
    canvas: options.canvas ?? doc.declaredCanvas ?? DEFAULT_CANVAS,
    fps: options.fps ?? DEFAULT_FPS,
  }
  const results: RuleResult[] = []
  for (const rule of selected(PREFLIGHT_RULES, options)) {
    if (rule.runtime === true) {
      results.push({
        id: rule.id,
        label: rule.label,
        severity: rule.severity,
        ok: true,
        skipped: true,
        ...(rule.runtimeNote === undefined ? {} : { detail: rule.runtimeNote }),
      })
      continue
    }
    let outcome: RuleOutcome
    try {
      outcome = rule.run(context)
    } catch (cause) {
      // 规则自身抛错绝不能被当成「通过」——那是把闸变成装饰。
      outcome = { ok: false, detail: `规则执行异常：${cause instanceof Error ? cause.message : String(cause)}` }
    }
    results.push({
      id: rule.id,
      label: rule.label,
      severity: outcome.severity ?? rule.severity,
      ok: outcome.ok,
      skipped: false,
      ...(outcome.detail === undefined ? {} : { detail: outcome.detail }),
    })
  }

  const failed = results.filter((result) => !result.skipped && !result.ok)
  const errors = failed
    .filter((result) => result.severity === 'error')
    .map((result) => `${result.id} ${result.label}：${result.detail ?? '未通过'}`)
  const warnings = failed
    .filter((result) => result.severity === 'warning')
    .map((result) => `${result.id} ${result.label}：${result.detail ?? '未通过'}`)
  return { ok: errors.length === 0, results, errors, warnings }
}

/** 便捷入口：读盘 + 预检（工具与探针都走这一条，避免两处装配漂）。 */
export async function preflightFile(htmlPath: string, options: PreflightOptions = {}): Promise<PreflightResult> {
  const doc = await loadHtmlDocument(htmlPath)
  return runPreflight(doc, options)
}
