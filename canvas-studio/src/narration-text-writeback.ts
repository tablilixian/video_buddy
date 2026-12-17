/**
 * 2026-12-17：`tts_narration` 实际配音稿 → 回写故事板 §03。
 *
 * 背景（正定大佛第 4 轮）：模型在配音阶段按 voiceover-writing 重写了一版更长的旁白
 * （631 字符 / 3.80 字符/秒），但 storyboard.json 的 §03 还是覆盖表里那份 499 字符的旧稿；
 * 落地后 `write_storyboard` 只能 patch（白名单不含 §03），故事板与成片从此分叉。
 * 这里在合成成功后把「实际用的文本」写回 §03（带 landed.amendments 留痕），保证故事板与成片同源。
 * 只改「该镜在 §03 恰好一句」的情形；多句 / 找不到就警告，不猜。
 */
import type { ProjectRegistry } from './projects.js'
import { loadStoryboard, updateStoryboardOrFail } from './storyboard-store.js'

export interface NarrationTextWritebackLine {
  readonly text: string
  readonly shotRef?: string
}

export interface NarrationTextWritebackOutcome {
  readonly notes: string[]
  readonly warnings: string[]
}

export async function applyNarrationTextWriteback(input: {
  readonly registry: ProjectRegistry
  readonly projectId: string
  readonly lines: readonly NarrationTextWritebackLine[]
}): Promise<NarrationTextWritebackOutcome> {
  const notes: string[] = []
  const warnings: string[] = []
  let document
  try {
    const loaded = await loadStoryboard(input.registry, input.projectId)
    if (loaded.status !== 'ok') return { notes, warnings }
    document = loaded.document
  } catch {
    return { notes, warnings }
  }
  const sections = document.sections
  const storyLines = sections['03_narration'].lines
  if (storyLines.length === 0) return { notes, warnings }
  const shots = sections['04_storyboard'].scenes.flatMap((scene) => scene.shots)

  // 镜 → §03 句：句的 shotRef 直接指镜，或 shot.narrationRef 反指该句。
  const linkedLinesOfShot = (shotRef: string): typeof storyLines => {
    const lower = shotRef.toLowerCase()
    const shot = shots.find((item) => item.id.toLowerCase() === lower)
    const resolved = shot?.id ?? shotRef
    const ids = new Set<string>()
    for (const line of storyLines) {
      if (line.shotRef === resolved || line.shotRef === shotRef) ids.add(line.id)
    }
    if (shot?.narrationRef !== undefined && shot.narrationRef !== '') ids.add(shot.narrationRef)
    return storyLines.filter((line) => ids.has(line.id))
  }

  const updates = new Map<string, { lineId: string; shotId: string; before: string; after: string }>()
  const touchedShots = new Set<string>()
  for (const inputLine of input.lines) {
    const shotRef = (inputLine.shotRef ?? '').trim()
    const text = inputLine.text.trim()
    if (shotRef === '' || text === '') continue
    const linked = linkedLinesOfShot(shotRef)
    if (linked.length === 0) {
      warnings.push(`旁白文本未同步：镜 ${shotRef} 在 §03 找不到对应旁白句（先把 storyboard 的 §03/narrationRef 对齐再配音）`)
      continue
    }
    if (linked.length > 1) {
      warnings.push(`旁白文本未同步：镜 ${shotRef} 对应 §03 的 ${String(linked.length)} 句旁白，无法判断改哪一句（请直接对齐 §03）`)
      continue
    }
    const target = linked[0]
    if (target === undefined) continue
    if (target.text.trim() === text) continue
    if (updates.has(target.id)) {
      warnings.push(`旁白文本未同步：镜 ${shotRef} 本次给了多段配音稿，§03 只有一句 ${target.id}，无法一一对应`)
      updates.delete(target.id)
      continue
    }
    updates.set(target.id, { lineId: target.id, shotId: shotRef, before: target.text.trim(), after: text })
    touchedShots.add(shotRef)
  }
  if (updates.size === 0) return { notes, warnings }

  try {
    await updateStoryboardOrFail(input.registry, input.projectId, (current) => {
      const oldLines = current.sections['03_narration'].lines
      const nextLines = oldLines.map((line) => {
        const next = updates.get(line.id)
        return next === undefined ? line : { ...line, text: next.after }
      })
      const amendmentLines = [...updates.values()].map((next) =>
        `旁白 ${next.lineId} 文本按实际配音稿回写（${String(next.before.length)}→${String(next.after.length)} 字，tts_narration）`)
      return {
        ...current,
        sections: {
          ...current.sections,
          '03_narration': { ...current.sections['03_narration'], lines: nextLines },
        },
        landed: current.landed === null ? null : {
          ...current.landed,
          amendments: [
            ...(current.landed.amendments ?? []),
            { at: Date.now(), shotId: [...touchedShots].join(','), lines: amendmentLines },
          ],
        },
      }
    })
    const summary = [...updates.values()]
      .map((next) => `${next.lineId} ${String(next.before.length)}→${String(next.after.length)} 字`)
      .join('、')
    notes.push(
      `旁白文本同步：${String(updates.size)} 句按本次实际配音稿回写了 §03（${summary}）`
      + ' —— 故事板与成片旁白已同源（前文覆盖表/旁白字数以回写后为准）。',
    )
  } catch (cause) {
    warnings.push(`旁白文本同步未落故事板：${cause instanceof Error ? cause.message : String(cause)}`)
  }
  return { notes, warnings }
}
