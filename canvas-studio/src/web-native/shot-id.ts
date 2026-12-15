/**
 * 镜号与已落地故事板的对账（2026-12-15，session-3db418cc 真机教训）。
 *
 * 真机：故事板里是 `S1-Sh1` / `S1-Sh2` / `S1-Sh3`，模型先按小写 `s1-sh1` 写了三镜 HTML
 * 并出片；发现大小写不一致后又用两条 `cd …/web-native && mv …` 改名（两条都受 PTY
 * 120s 超时，白耗 4 分钟），之后才用大写镜号重写/重渲。目录大小写敏感，但镜号在
 * 创作链路里**必须与故事板 `04_storyboard.scenes[].shots[].id` 逐字一致** —— 否则
 * 故事板、镜页、旁白 shotRef、timeline 四处对不上。
 *
 * 本模块只做纯判定；工具层拿已落地故事板的镜号表调用它，大小写不一致时直接拒收并
 * 给出正确镜号，让模型当场改参数，而不是先落错目录再想办法改名。
 */

export type ShotIdVerdict =
  | { readonly ok: true }
  | {
    readonly ok: false
    readonly kind: 'case-mismatch' | 'unknown'
    readonly validIds: readonly string[]
    readonly correct?: string
    readonly note: string
  }

/**
 * 判一次 `shotId` 是否在故事板镜号表里。
 *
 * - 镜号表为空（故事板还没写 / 读不到）⇒ 放行（不在这一层设第二道门）；
 * - 逐字一致 ⇒ 放行；
 * - 仅大小写不同 ⇒ 拒收并点名正确写法（`case-mismatch`）；
 * - 完全不在表里 ⇒ 拒收并列出可选镜号（`unknown`）。
 */
export function judgeShotIdAgainstStoryboard(
  shotId: string,
  validIds: readonly string[],
): ShotIdVerdict {
  if (validIds.length === 0) return { ok: true }
  if (validIds.includes(shotId)) return { ok: true }
  const lower = shotId.toLowerCase()
  const caseMatch = validIds.find((id) => id.toLowerCase() === lower)
  if (caseMatch !== undefined) {
    return {
      ok: false,
      kind: 'case-mismatch',
      validIds,
      correct: caseMatch,
      note: `shotId \`${shotId}\` 与故事板镜号大小写不一致：故事板里是 \`${caseMatch}\`。`
        + `镜号必须逐字一致（目录大小写敏感，不要另建小写目录再改名）；请改用 \`${caseMatch}\` 重调。`,
    }
  }
  const shown = validIds.slice(0, 12).join('、') + (validIds.length > 12 ? ` 等 ${String(validIds.length)} 个` : '')
  return {
    ok: false,
    kind: 'unknown',
    validIds,
    note: `shotId \`${shotId}\` 不在已落地故事板里（现有镜号：${shown}）。`
      + '镜号必须与故事板 `04_storyboard.scenes[].shots[].id` 逐字一致；改用上述镜号，或先把这一镜写进故事板。',
  }
}
