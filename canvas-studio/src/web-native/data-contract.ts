/**
 * `data.json` 契约（CV-500 · T-19）。
 *
 * ## 为什么要有独立一层校验
 *
 * `bindings.ts` 的 `applyBindings` 只在**注入那一刻**发现「这个 token 没有值」，
 * 而那时 HTML 已经写好了、目录也已经建了、渲染窗口可能已经开了。契约层要更早：
 *
 * - 文件级：是不是合法 JSON、顶层是不是对象、有没有控制字符；
 * - 值级：只允许 string / number(有限) / boolean —— 对象与数组会被 `applyBindings` 拒，
 *   但在**写入时**就该拒，而不是等渲染；
 * - 键级：token 名必须是合法标识符路径（`a` / `a.b.c`），否则 `data-bind` 里根本写不出来。
 *
 * ## 为什么不在这一层做「必填项」判断
 *
 * 必填项由**分镜**决定（这一镜要 kpi_value，那一镜可能不要），不是全局常量。
 * 所以 `checkMissingTokens(data, tokens)` 的 `tokens` 由调用方从 HTML 的 `data-bind`
 * 里抽（`bindings` 模块已有 `collectBindTokens`）。契约层只做「形状对」，
 * 引用完整性交给 `WN-07`（同一个结论，两处不能各说一套）。
 */

import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { throwError } from '../error-system.js'

/** token 名允许的形态：标识符，可带 `.` 前缀/后缀（`hero.title` / `kpi.value.2024`）。 */
const TOKEN_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*$/u

/** 值允许的类型（`data.json` 只放标量；对象/数组请在契约层拆平）。 */
export type DataValue = string | number | boolean

export interface DataContractIssue {
  /** 出问题的位置（`['kpi_value']` / `['hero','title']`），便于一次报全。 */
  readonly path: readonly string[]
  readonly message: string
}

export interface DataContract {
  /** 原样保留的嵌套结构（只含通过校验的标量）。 */
  readonly values: Readonly<Record<string, unknown>>
  /** 全部叶子 token（点号路径，供与 `data-bind` 对账）。 */
  readonly tokens: readonly string[]
}

export interface DataContractVerdict {
  readonly ok: boolean
  readonly issues: readonly DataContractIssue[]
  readonly contract: DataContract | undefined
}

/** 把嵌套对象压成「点号路径 → 标量」的扁表（与 `bindings.resolveToken` 的查找语义一致）。 */
export function flattenTokens(values: Record<string, unknown>): Map<string, DataValue> {
  const out = new Map<string, DataValue>()
  const walk = (node: Record<string, unknown>, prefix: string): void => {
    for (const [key, value] of Object.entries(node)) {
      const path = prefix === '' ? key : `${prefix}.${key}`
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        walk(value as Record<string, unknown>, path)
        continue
      }
      if (typeof value === 'string' || typeof value === 'boolean') out.set(path, value)
      else if (typeof value === 'number' && Number.isFinite(value)) out.set(path, value)
    }
  }
  walk(values, '')
  return out
}

/**
 * 校验 `data.json` 的内容。**一次报全**所有问题 —— 一个个报会让创作者来回改五遍。
 */
export function validateDataContract(raw: unknown): DataContractVerdict {
  const issues: DataContractIssue[] = []
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      issues: [{ path: [], message: `data.json 顶层必须是对象，实际是 ${Array.isArray(raw) ? 'array' : raw === null ? 'null' : typeof raw}` }],
      contract: undefined,
    }
  }

  const walk = (node: Record<string, unknown>, prefix: readonly string[]): void => {
    for (const [key, value] of Object.entries(node)) {
      const path = [...prefix, key]
      const dotted = path.join('.')
      if (!TOKEN_PATTERN.test(dotted)) {
        issues.push({ path, message: `token 名不合规："${dotted}"（只允许标识符与点号分段，如 kpi.value）` })
        continue
      }
      if (value === null) {
        issues.push({ path, message: `token "${dotted}" 是 null：渲染时会变成空文本，请写真实值或删掉这个键` })
        continue
      }
      if (typeof value === 'string') {
        // 控制字符会让文本在某些字体下塌成方块，且 JSON 里看不见。
        if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(value)) {
          issues.push({ path, message: `token "${dotted}" 含控制字符（JSON 里不可见，渲染会出方块）` })
        }
        continue
      }
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
          issues.push({ path, message: `token "${dotted}" 不是有限数字：${String(value)}` })
        }
        continue
      }
      if (typeof value === 'boolean') continue
      if (Array.isArray(value)) {
        issues.push({
          path,
          message: `token "${dotted}" 是数组：data.json 只放标量，数组请拆成 ${dotted}.0 / ${dotted}.1 这类具名键`,
        })
        continue
      }
      if (typeof value === 'object') {
        walk(value as Record<string, unknown>, path)
        continue
      }
      issues.push({ path, message: `token "${dotted}" 的类型不支持：${typeof value}` })
    }
  }
  walk(raw as Record<string, unknown>, [])

  if (Object.keys(raw).length === 0) {
    issues.push({ path: [], message: 'data.json 是空对象：页面若有 data-bind，渲染时必然缺键' })
  }

  const values = raw as Record<string, unknown>
  return {
    ok: issues.length === 0,
    issues,
    contract: issues.length === 0 ? { values, tokens: [...flattenTokens(values).keys()] } : undefined,
  }
}

/** 解析 + 校验一段 JSON 文本（`json` 语法错也归到 `issues`，不抛）。 */
export function parseDataJson(text: string): DataContractVerdict {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (cause) {
    return {
      ok: false,
      issues: [{ path: [], message: `data.json 不是合法 JSON：${cause instanceof Error ? cause.message : String(cause)}` }],
      contract: undefined,
    }
  }
  return validateDataContract(parsed)
}

/**
 * 与 HTML 里的 `data-bind` 对账：`tokens` 是页面**需要**的，返回其中缺的。
 *
 * 与 WN-07 同结论（同一个 `missing` 列表），区别是这里在**写入时**就能报。
 */
export function checkMissingTokens(
  contract: DataContract,
  tokens: readonly string[],
): string[] {
  const have = new Set(contract.tokens)
  const missing: string[] = []
  for (const token of tokens) {
    if (token === '' || have.has(token)) continue
    if (!missing.includes(token)) missing.push(token)
  }
  return missing
}

/** 读 + 校验一个 `data.json` 文件。文件不存在时给出明确原因（而不是 ENOENT 堆栈）。 */
export async function readDataContractFile(path: string): Promise<DataContractVerdict> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (cause) {
    const code = (cause as { code?: string }).code
    return {
      ok: false,
      issues: [{
        path: [],
        message: code === 'ENOENT'
          ? `data.json 不存在：${path}（没有它就无法注入，页面会带着 ___ 出片）`
          : `data.json 读取失败：${cause instanceof Error ? cause.message : String(cause)}`,
      }],
      contract: undefined,
    }
  }
  return parseDataJson(text)
}

/**
 * 写 `data.json`。**先校验再落盘** —— 写一份自己都校验不过的契约，等于把错误推到渲染期。
 * 缩进 2 空格（可读、diff 友好；每镜的文件不大）。
 */
export async function writeDataContractFile(
  path: string,
  values: Readonly<Record<string, unknown>>,
): Promise<DataContract> {
  const verdict = validateDataContract(values)
  if (!verdict.ok || verdict.contract === undefined) {
    throwError('CS-WEB-003', { detail: `data.json 校验未过，拒绝写入：${verdict.issues.map((issue) => issue.message).join('；')}` })
  }
  await writeFileAtomic(path, `${JSON.stringify(values, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
  return verdict.contract
}

/** 回执里一句话说清契约规模（工具结果里给 Agent 看的）。 */
export function dataContractNote(contract: DataContract): string {
  return `data.json 契约：${String(contract.tokens.length)} 个 token（${contract.tokens.slice(0, 6).join('、')}${contract.tokens.length > 6 ? ' …' : ''}）`
}
