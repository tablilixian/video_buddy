/**
 * WN-01 无网络引用 / WN-04 本地资产齐全（CV-500 · T-04）。
 *
 * 两条规则共用 `resources.ts` 那一张引用表 —— 它们看的是同一批引用，只是判据不同：
 * WN-01 问「这条引用要不要出网」，WN-04 问「本地那条文件在不在」。
 *
 * WN-01 的豁免（§1.3.1 第 1 条，**必须显式写在这里**）：
 * - `data:` 内联 —— 本路线与 HyperFrames 的 `base64_media_prohibited` **方向相反**：
 *   沙箱 opaque origin 下外链必挂，只能内联，所以内联是本路线的目标而非缺陷；
 * - 同目录相对路径 —— 走 S1 放行路由供（§5.5）；
 * - `#fragment`（SVG `use`）、`xmlns`（内联 SVG 必带 `http://www.w3.org/2000/svg`，
 *   抽取层就没把它当引用，见 `resources.ts` 头注释）。
 */
import { existsSync } from 'node:fs'
import { localPathOf } from '../document.js'
import { collectResourceRefs, isExternalReference } from '../resources.js'
import type { PreflightRule, RuleOutcome } from '../preflight.js'

/** 回执里最多点名前几条，避免一条坏页面把回执刷成墙。 */
const MAX_LISTED = 5

function listOf(items: readonly string[]): string {
  const shown = items.slice(0, MAX_LISTED).join('；')
  return items.length > MAX_LISTED ? `${shown}；等 ${items.length} 条` : shown
}

export const WN_01_RULE: PreflightRule = {
  id: 'WN-01',
  label: '无网络引用',
  severity: 'error',
  run(context): RuleOutcome {
    const external = collectResourceRefs(context.doc)
      .filter((ref) => isExternalReference(ref.reference))
      .map((ref) => `${ref.where} ${ref.reference.trim()}`)
    if (external.length > 0) {
      return {
        ok: false,
        detail: `发现 ${external.length} 条外部网络引用（沙箱下必挂，且破坏确定性）：${listOf(external)}`,
      }
    }
    return { ok: true, detail: '零外链（data: 与同目录相对路径免检）' }
  },
}

export const WN_04_RULE: PreflightRule = {
  id: 'WN-04',
  label: '本地资产齐全',
  severity: 'error',
  run(context): RuleOutcome {
    const { doc } = context
    // 去重：`<link rel=stylesheet>` 既在 `linkedStyles` 里（要读内容）也在引用表里（要判存在），
    // 不去重就会在回执里报两遍 —— 同一件事报两遍只会让人以为有两处坏。
    const missing: string[] = []
    const seen = new Set<string>()
    // 外链样式文件读不到也算缺资产：页面自包含是本路线的硬约束（§4.1 第 2 条）。
    for (const style of doc.linkedStyles) {
      if (!style.missing) continue
      const line = `<link href> ${style.href}`
      if (seen.has(line)) continue
      seen.add(line)
      missing.push(line)
    }
    for (const ref of collectResourceRefs(doc)) {
      const reference = ref.reference.trim()
      if (reference === '' || reference.startsWith('#') || reference.startsWith('data:')) continue
      if (isExternalReference(reference)) continue // 归 WN-01 判，这里不重复报
      const local = localPathOf(doc.dir, reference)
      if (local === undefined) continue
      if (existsSync(local)) continue
      const line = `${ref.where} ${reference}`
      if (seen.has(line)) continue
      seen.add(line)
      missing.push(line)
    }
    if (missing.length > 0) {
      return { ok: false, detail: `缺 ${missing.length} 个本地资产：${listOf(missing)}` }
    }
    return { ok: true, detail: '全部本地引用均可解析' }
  },
}
