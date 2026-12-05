/**
 * WN-07 变量绑定完备（CV-500 · T-07）。
 *
 * ## 只认一种语法：`data-bind="token"`
 *
 * §6.1 拍板：绑定走**属性形态**而不是 `{{token}}` 模板串 —— 属性对 diff / 工具链友好，
 * 也不会和页面里展示的代码样例打架。所以 `{{token}}` 在本路线里**唯一的身份是负样本**：
 * 它一旦残留，就意味着「这段永远注入不进去」，直接判红（防混用两套语法）。
 *
 * ## 静态能判什么、不能判什么
 *
 * 能判：残留 `{{...}}`、`data-bind` 值为空、`data-bind` 元素连占位文本都没有（注入后塌版）、
 * 以及**给了 data 之后**的键名对账（少键 = 渲染时留占位；多键 = 白准备了数据）。
 *
 * 不能判：没给 data 时「这段文字到底是不是占位」。实测 LLM 的标准写法是
 * `<span data-bind="x">___</span>`（`___` 下划线占位，见 §7.4），所以 `___` 视为**待注入**
 * 而不是残留 —— 把它判红会让 6 个真实样本里的 2 个合规样本误报（T-07 判据 5/6 会掉到 3/6）。
 */
import type { PreflightRule, RuleOutcome } from '../preflight.js'
import { resolveToken } from '../bindings.js'
import { flattenTokens } from '../data-contract.js'

/** 下划线占位（`___` / `____`）：LLM 与创作规范里的标准写法。 */
const UNDERSCORE_PLACEHOLDER = /^[_\u2014-]{2,}$/u

/** 永远注入不进去的模板串残留。 */
const TEMPLATE_RESIDUE = /\{\{\s*[A-Za-z_$][\w$.]*\s*\}\}/gu

/**
 * 遮掉「展示用」的代码区域：`<pre>` / `<code>` / `<script>` 里的内容不是在页面上渲染的
 * 文案，里面的 `{{token}}` 是代码样例。遮掉它们才不会把「讲解绑定的示例页」判红
 * —— 与 WN-02 遮 `<pre>` 的同一套防误报纪律（§8 第 2 条）。
 */
export function maskDisplayCode(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<(pre|code|script|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, ' ')
}

export interface BindingSite {
  readonly tag: string
  readonly token: string
  /** 元素里现有的文本（trim 过）。 */
  readonly text: string
  /** 是不是下划线占位（= 等着被注入）。 */
  readonly placeholder: boolean
}

const VOID_TAGS = new Set(['img', 'input', 'video', 'audio', 'source', 'br', 'hr', 'meta', 'link', 'use', 'path', 'circle', 'rect'])

/**
 * 抽所有 `data-bind` 站点与它们的现有文本。
 *
 * 只认「开标签 + 紧随的纯文本」（`<span data-bind="x">文本</span>`）；子元素嵌套时文本取
 * 第一个 `<` 之前的部分 —— 注入只替换 `textContent`（T-09），所以这里看的正是会被覆盖的那部分。
 */
export function bindingSites(html: string): BindingSite[] {
  const masked = maskDisplayCode(html)
  const sites: BindingSite[] = []
  const pattern = /<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*?data-bind\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*)>/gu
  for (const match of masked.matchAll(pattern)) {
    const tag = (match[1] ?? '').toLowerCase()
    const token = (match[3] ?? match[4] ?? match[5] ?? '').trim()
    const after = masked.slice((match.index ?? 0) + match[0].length)
    const text = (/^([^<]*)/u.exec(after)?.[1] ?? '').trim()
    sites.push({
      tag,
      token,
      text,
      placeholder: VOID_TAGS.has(tag) ? true : UNDERSCORE_PLACEHOLDER.test(text),
    })
  }
  return sites
}

/** 扫残留 `{{token}}`（已遮掉展示用的代码区域）。 */
export function templateResidues(html: string): string[] {
  const masked = maskDisplayCode(html)
  const found: string[] = []
  for (const match of masked.matchAll(TEMPLATE_RESIDUE)) {
    const token = match[0]
    if (!found.includes(token)) found.push(token)
  }
  return found
}

export const WN_07_RULE: PreflightRule = {
  id: 'WN-07',
  label: '变量绑定完备',
  severity: 'error',
  run(context): RuleOutcome {
    const residues = templateResidues(context.doc.html)
    if (residues.length > 0) {
      return {
        ok: false,
        detail: `发现 ${String(residues.length)} 处 {{token}} 模板残留：${residues.slice(0, 5).join('、')}`
          + '（本路线只认 data-bind 属性，模板串永远不会被注入）',
      }
    }

    // CV-502 · S1：盘上的 data.json 读不出来（解析失败 / 不是对象）⇒ 渲染时注入必然失败，
    // 占位文本会原样入片。写入侧永远不会给出这种 data（契约校验先拒），它只出现在
    // 「写入之后被脚本改坏」的镜上 —— 而那正是渲染前预检要看盘上真值的原因。
    if (context.bindingsError !== undefined) {
      return {
        ok: false,
        detail: `${context.bindingsError}（渲染时无法注入，页面里的占位文本会原样入片）—— 修好 data.json 再渲`,
      }
    }

    const sites = bindingSites(context.doc.html)
    if (sites.length === 0) {
      return { ok: false, severity: 'warning', detail: '页面没有任何 data-bind：文案与数字全部写死在 HTML 里，数据无法随分镜更新（不阻断渲染）' }
    }

    const empty = sites.filter((site) => site.token === '')
    if (empty.length > 0) {
      return { ok: false, detail: `有 ${String(empty.length)} 处 data-bind 属性值为空（无法定位 token）` }
    }

    const blank = sites.filter((site) => !site.placeholder && site.text === '')
    if (blank.length > 0) {
      const named = blank.slice(0, 5).map((site) => `${site.tag}[${site.token}]`).join('、')
      return {
        ok: false,
        detail: `已标 data-bind 但没写占位文本：${named}`
          + '（注入前是空的，注入后可能塌版；写 `___` 占位即可被识别）',
      }
    }

    const data = context.bindings
    const pending = sites.filter((site) => site.placeholder).length
    if (data === undefined) {
      return {
        ok: true,
        detail: `0 残留；${String(sites.length)} 处 data-bind（其中 ${String(pending)} 处待注入）`
          + '；未提供 data.json，键名对账留到渲染前 applyBindings 判',
      }
    }

    // 对账用 `resolveToken`，**不用 `token in data`**：注入侧允许 `data-bind="hero.title"`
    // 命中 `{"hero":{"title":"…"}}`（整键优先 + 点号下钻，见 `bindings.resolveToken`）。
    // 早先用 `in` 只认顶层键，于是嵌套 data 会被判「缺 token」而注入其实成功 ——
    // 两道网结论相反，创作者根本无法同时满足（T-39 实测踩到）。
    const tokens = [...new Set(sites.map((site) => site.token))]
    const missing = tokens.filter((token) => !resolveToken(data, token).found)
    if (missing.length > 0) {
      return {
        ok: false,
        detail: `data.json 缺 ${String(missing.length)} 个 token：${missing.slice(0, 5).join('、')}`
          + '（渲染时这些位置会留着占位文本）',
      }
    }

    // 绑到了对象/数组：注入侧会抛（`[object Object]` 进画面更难查），静态这里先判掉。
    const nonScalar = tokens.filter((token) => {
      const value = resolveToken(data, token).value
      return typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean'
    })
    if (nonScalar.length > 0) {
      return {
        ok: false,
        detail: `有 ${String(nonScalar.length)} 个 token 绑到了对象/数组：${nonScalar.slice(0, 5).join('、')}`
          + '（data.json 只放标量，请在契约里拆成 a.b 这类具名键）',
      }
    }

    // 「没用上的键」同样按扁表比：嵌套 data 的叶子才可能与 `data-bind` 对上。
    const used = new Set(tokens)
    const unused = [...flattenTokens(data as Record<string, unknown>).keys()].filter((key) => !used.has(key))
    if (unused.length > 0) {
      return {
        ok: false,
        severity: 'warning',
        detail: `data.json 有 ${String(unused.length)} 个 token 页面没用到：${unused.slice(0, 5).join('、')}（不阻断渲染）`,
      }
    }

    return {
      ok: true,
      detail: `0 残留；${String(sites.length)} 处 data-bind 与 data.json 的 ${String(flattenTokens(data as Record<string, unknown>).size)} 个 token 一一对上`,
    }
  },
}
