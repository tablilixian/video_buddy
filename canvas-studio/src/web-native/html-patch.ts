/**
 * 镜页局部补丁（W3 强化 P0-3）：`web_write_shot_html({ shotId, patch: [{ find, replace, all? }] })`。
 *
 * ## 它补的是哪一块
 *
 * 真机 5 个已交付会话里，改 `web-native/<shotId>/index.html` 走的是 **35 条 bash 变更命令
 * + 6 次 edit 直改**（sed -i / python / 编辑器直改），只有 20 次非最终渲染走正规
 * `web_write_shot_html`。绕道的原因很实在：`web_write_shot_html` 只收整份 HTML，改一个
 * 像素值也要把几百行重传一遍（还容易抄丢行）。但直改会**绕过 WN 预检、绑定摘要与渲染
 * 指纹**，坏规则要到渲染/拼片才炸。
 *
 * 补丁是纯函数：逐条按顺序在**上一条的结果**上替换；每条 `find` 必须**恰好命中 1 处**
 * （`all: true` 才允许多处）—— 未命中 / 多处命中都整批拒收、不落盘，并点名第几条。
 * 落盘仍由 `writeShot` 走同一套预检 / 绑定 / 指纹链（`host-tools-web-native.ts`）。
 */

import { throwError } from '../error-system.js'

export interface HtmlPatchEdit {
  readonly find: string
  readonly replace: string
  readonly all?: boolean
}

export interface HtmlPatchApplied {
  readonly index: number
  readonly count: number
  readonly all: boolean
}

export interface HtmlPatchOutcome {
  readonly ok: boolean
  /** 全部命中时是补丁后的 HTML；任一未命中时是**原样** HTML（整批不落盘）。 */
  readonly html: string
  readonly applied: readonly HtmlPatchApplied[]
  readonly note: string
}

const MAX_CLIP = 60

function clip(text: string): string {
  const flat = text.replace(/\n/gu, '\\n')
  return flat.length <= MAX_CLIP ? flat : `${flat.slice(0, MAX_CLIP)}…`
}

/** 入参归一：形状不对直接抛 `CS-WEB-004`（在落盘之前拒收，零副作用）。 */
export function parseHtmlPatchParam(raw: unknown): HtmlPatchEdit[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    throwError('CS-WEB-004', { detail: '`patch` 必须是数组：[{ find, replace, all? }]（每条替换一处原文片段）' })
  }
  const edits: HtmlPatchEdit[] = []
  raw.forEach((entry, index) => {
    const label = `patch[${String(index)}]`
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throwError('CS-WEB-004', { detail: `${label} 必须是对象 { find, replace, all? }` })
    }
    const record = entry as Record<string, unknown>
    if (typeof record.find !== 'string' || record.find === '') {
      throwError('CS-WEB-004', { detail: `${label}.find 必须是非空字符串（要替换的原文片段）` })
    }
    if (typeof record.replace !== 'string') {
      throwError('CS-WEB-004', { detail: `${label}.replace 必须是字符串（删除就传空串 ""）` })
    }
    if (record.all !== undefined && typeof record.all !== 'boolean') {
      throwError('CS-WEB-004', { detail: `${label}.all 只能是布尔（缺省 false = 必须恰好命中 1 处）` })
    }
    edits.push({ find: record.find, replace: record.replace, ...(record.all === true ? { all: true } : {}) })
  })
  return edits
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0
  let from = 0
  for (;;) {
    const at = haystack.indexOf(needle, from)
    if (at < 0) return count
    count += 1
    from = at + needle.length
  }
}

/** 应用补丁（纯函数）。任一未命中 / 多处命中 ⇒ `ok:false` 且 `html` 为原文。 */
export function applyHtmlPatch(html: string, edits: readonly HtmlPatchEdit[]): HtmlPatchOutcome {
  if (edits.length === 0) {
    return { ok: false, html, applied: [], note: 'patch 为空：没有可应用的补丁' }
  }
  let current = html
  const applied: HtmlPatchApplied[] = []
  for (let index = 0; index < edits.length; index += 1) {
    const edit = edits[index] as HtmlPatchEdit
    const count = countOccurrences(current, edit.find)
    const all = edit.all === true
    if (count === 0) {
      return {
        ok: false,
        html,
        applied,
        note: `patch[${String(index)}] 未命中：当前 HTML 里找不到 find 片段（「${clip(edit.find)}」）—— 整批未落盘；`
          + '先用 `web_write_shot_html` 整份覆盖写，或按盘上现有原文核对 find',
      }
    }
    if (!all && count > 1) {
      return {
        ok: false,
        html,
        applied,
        note: `patch[${String(index)}] 命中 ${String(count)} 处（缺省只允许 1 处，避免改错位置）：「${clip(edit.find)}」—— `
          + '写更长的上下文唯一定位，或传 all:true 全部替换；整批未落盘',
      }
    }
    // 用函数 replacer：字符串替换会把 `$&` / `$1` 当替换模式（CSS/JS 里不罕见）。
    current = all
      ? current.split(edit.find).join(edit.replace)
      : current.replace(edit.find, () => edit.replace)
    applied.push({ index, count: all ? count : 1, all })
  }
  const replaced = applied.reduce((sum, entry) => sum + entry.count, 0)
  return { ok: true, html: current, applied, note: `${String(edits.length)} 条补丁命中 ${String(replaced)} 处` }
}
