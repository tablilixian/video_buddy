/**
 * 移植署名 · HyperFrames（https://github.com/heygen-com/hyperframes，Apache-2.0）
 * 上游路径：packages/core/src/runtime/applyVariableBindings.ts
 * 上游 commit：740b389（v0.10.4）
 * 本文件为定向移植/同构改写，非逐字节复制；对账见
 * docs/plans/HTML原生渲染路线-需求文档-20261201.md §13-E。
 */
/**
 * 变量注入（CV-500 · T-09）。
 *
 * ## 为什么是「替换 data-bind 元素的直接文本」而不是字符串模板
 *
 * 数据契约（§6.1）的全部意义是**防 LLM 编数字**：澄清阶段把数字结构化成 `data.json`，
 * 渲染前注进页面。要成立就必须有一条**单一、可验证**的注入规则 —— 属性形态只需一次
 * 属性扫描，而 `{{token}}` 要处理「文本里、属性里、CSS 里、注释里」四种位置，每种都能漏。
 *
 * 三条硬边界（照 HF `applyVariableBindings` 的语义，只保留本路线需要的一通道）：
 * 1. **只替换直接文本**：`<div data-bind="x">旧<b>粗</b></div>` → `新<b>粗</b>`，
 *    子元素保留缩进与内联样式。删子节点会让「数字 + 单位」这类常见排版整块消失。
 * 2. **未命中的 token 必须抛错**：静默保留占位会让成片出现 `___` 而没人报错；
 *    §6.1 要求绑定残留在 WN-07 拦截，注入侧先响一次，两道网同结论。
 * 3. **值按文本处理并转义**：`data.json` 里写 `<b>x</b>` 是文案不是标签。
 *
 * 幂等：同一份 (html, data) 注入两次结果相同 —— 重渲与改稿循环都会重复调用。
 */

/** 注入值允许的类型：字符串 / 数字 / 布尔。对象与数组一律拒绝（该在契约层就拆平）。 */
import { throwError } from '../error-system.js'

export type BindingData = Readonly<Record<string, unknown>>

export interface InjectedBinding {
  readonly token: string
  readonly value: string
  readonly tag: string
}

export interface ApplyBindingsResult {
  readonly html: string
  readonly injected: readonly InjectedBinding[]
}

const VOID_TAGS = new Set(['img', 'input', 'video', 'audio', 'source', 'br', 'hr', 'meta', 'link'])

/** 开标签 + 紧随其后的纯文本（注入要一起吃掉，否则会留下旧文案）。 */
const BIND_SITE = /<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*?data-bind\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*)>([^<]*)/gu

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }

/** 值按文本语义转义（只转三个会改结构的字符；引号在文本节点里无害，不动它）。 */
export function escapeBindingText(value: string): string {
  return value.replace(/[&<>]/gu, (char) => ESCAPES[char] ?? char)
}

/**
 * 解析 token：先按字面整键查（`data-bind="kpi.value"` 与 `{"kpi.value": 1}` 都支持），
 * 再按 `.` 逐层下钻（`{"kpi": {"value": 1}}`）。整键优先 —— 如果创作者真的用了带点的键名，
 * 硬拆层会把它变成 `undefined`。
 */
export function resolveToken(data: BindingData, token: string): { found: boolean; value: unknown } {
  if (Object.hasOwn(data, token)) return { found: true, value: data[token] }
  if (!token.includes('.')) return { found: false, value: undefined }
  let current: unknown = data
  for (const segment of token.split('.')) {
    if (current === null || typeof current !== 'object') return { found: false, value: undefined }
    const record = current as Record<string, unknown>
    if (!Object.hasOwn(record, segment)) return { found: false, value: undefined }
    current = record[segment]
  }
  return { found: true, value: current }
}

/** 值 → 文本。类型不对要抛错：`[object Object]` 进画面比缺字更难查。 */
export function formatBindingValue(value: unknown, token: string): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throwError('CS-WEB-003', { detail: `data-bind="${token}" 的值不是有限数字：${String(value)}` })
    }
    return String(value)
  }
  if (typeof value === 'boolean') return String(value)
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  throwError('CS-WEB-003', {
    detail: `data-bind="${token}" 的值类型不支持（${kind}）：data.json 只接受字符串 / 数字 / 布尔，`
      + '对象与数组请在契约层拆平',
  })
}

/**
 * 注入一遍。**未命中的 token 抛错**（错误信息带全部缺键，便于一次补齐）。
 */
export function applyBindings(html: string, data: BindingData): ApplyBindingsResult {
  const missing: string[] = []
  const injected: InjectedBinding[] = []

  const output = html.replace(BIND_SITE, (whole, tag: string, _attrs: string, dq?: string, sq?: string, bare?: string, text?: string) => {
    const token = (dq ?? sq ?? bare ?? '').trim()
    if (token === '') {
      throwError('CS-WEB-003', { detail: '发现 data-bind 属性但没有 token（值为空），无法定位要注入哪个字段' })
    }
    const lower = tag.toLowerCase()
    if (VOID_TAGS.has(lower)) {
      throwError('CS-WEB-003', {
        detail: `data-bind 只能用在文本容器上，<${lower}> 是空元素：`
          + '注入只替换直接文本（§6.1），媒体地址请走资产引用而不是绑定',
      })
    }
    const resolved = resolveToken(data, token)
    if (!resolved.found) {
      if (!missing.includes(token)) missing.push(token)
      return whole
    }
    const value = escapeBindingText(formatBindingValue(resolved.value, token))
    injected.push({ token, value, tag: lower })
    // 保留原开标签（属性顺序不动，diff 友好），只把紧随的文本换掉。
    return `${whole.slice(0, whole.length - (text ?? '').length)}${value}`
  })

  if (missing.length > 0) {
    throwError('CS-WEB-003', {
      detail: `data.json 缺 ${String(missing.length)} 个 token：${missing.join('、')}`
        + '（未命中的 token 不许静默保留占位，否则成片会带着 ___ 出片）',
    })
  }
  return { html: output, injected }
}

/** 注入后的自查用摘要（工具回执里一句话说清注了几个字段）。 */
export function bindingsNote(result: ApplyBindingsResult): string {
  if (result.injected.length === 0) return '未注入任何字段（页面没有 data-bind）'
  const tokens = result.injected.map((entry) => entry.token)
  return `已注入 ${String(tokens.length)} 处：${tokens.join('、')}`
}
