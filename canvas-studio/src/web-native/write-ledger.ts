/**
 * 镜页写入台账（W3 强化 P0-3）：记录「最近一次**管线写入**后 `index.html` 的内容指纹」。
 *
 * 真机 5 会话里 35 条 bash + 6 次 edit 直接改 `web-native/<shotId>/index.html`，绕过了
 * `web_write_shot_html` 的预检 / 绑定摘要 / 渲染指纹。渲染回执拿盘上 HTML 的 sha256 与
 * 台账比对，不一致就点名「被外部改过」并提示改用 `patch` / 覆盖写。
 *
 * 台账落 `build/web-native/<shotId>.write-state.json`（派生目录，删 build 一起清；缺失
 * ⇒ 判不出 ⇒ 不报，不制造误报）。写入失败一律吞掉：台账是旁证，不连累写盘主链。
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

export type WriteLedgerVia = 'write' | 'patch' | 'shot-seconds'

export interface WriteLedgerEntry {
  readonly ts: number
  readonly htmlSha256: string
  readonly via: WriteLedgerVia
}

export interface ExternalEditVerdict {
  readonly external: boolean
  /** 为空串 = 无外部改动或判不出（台账缺失）。 */
  readonly note: string
}

export function writeLedgerPathOf(projectDir: string, shotId: string): string {
  return join(projectDir, 'build', 'web-native', `${shotId}.write-state.json`)
}

export function sha256OfText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** 记一次管线写入（`writeShot` / `updateShotSecondsDeclaration` 调用）。永不抛。 */
export async function recordWriteLedger(options: {
  readonly projectDir: string
  readonly shotId: string
  readonly html: string
  readonly via: WriteLedgerVia
  readonly now?: () => number
}): Promise<void> {
  try {
    const path = writeLedgerPathOf(options.projectDir, options.shotId)
    const entry: WriteLedgerEntry = {
      ts: (options.now ?? Date.now)(),
      htmlSha256: sha256OfText(options.html),
      via: options.via,
    }
    // 状态档一律走原子写（AR-03：裸 writeFile 中断会留半截 JSON）；按需建父目录。
    await writeFileAtomic(path, `${JSON.stringify(entry)}\n`, { mode: 0o600, dirMode: 0o700 })
  } catch { /* 台账失败不连累写盘 */ }
}

export async function readWriteLedger(projectDir: string, shotId: string): Promise<WriteLedgerEntry | undefined> {
  try {
    const raw = await readFile(writeLedgerPathOf(projectDir, shotId), 'utf8')
    const parsed = JSON.parse(raw) as Partial<WriteLedgerEntry>
    if (typeof parsed.htmlSha256 !== 'string' || typeof parsed.ts !== 'number') return undefined
    const via: WriteLedgerVia = parsed.via === 'patch' || parsed.via === 'shot-seconds' ? parsed.via : 'write'
    return { ts: parsed.ts, htmlSha256: parsed.htmlSha256, via }
  } catch {
    return undefined
  }
}

/**
 * 判「当前 index.html 是否在最近一次管线写入之后被外部改过」。
 *
 * 台账缺失 / 当前文件读不到 ⇒ 判不出，`external:false`（不制造误报）。
 */
export function judgeExternalEdit(input: {
  readonly ledger: WriteLedgerEntry | undefined
  readonly currentSha: string | undefined
  readonly shotId: string
}): ExternalEditVerdict {
  if (input.ledger === undefined || input.currentSha === undefined) return { external: false, note: '' }
  if (input.ledger.htmlSha256 === input.currentSha) return { external: false, note: '' }
  return {
    external: true,
    note: `⚠ 检测到 \`${input.shotId}/index.html\` 在最近一次管线写入之后被**外部改过**（内容指纹与写入台账不一致）`
      + ' —— bash/sed/edit 直改绕过了 WN 预检与绑定摘要；本次渲染前已按盘上内容重跑预检兜底。'
      + `改稿请用 \`web_write_shot_html({ shotId: "${input.shotId}", patch: [{ find, replace }] })\` 局部补丁或整份覆盖写。`,
  }
}
