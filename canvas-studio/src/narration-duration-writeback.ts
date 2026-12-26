/**
 * CV-526 · 代码路线：TTS 实测时长 → 自动回写镜长（故事板 + web-native 镜页声明）。
 *
 * 只做「代码路线」：web-native / remotion 重渲近乎免费，镜长可以向旁白实测看齐；
 * 生成路线不自动回写（重生成贵，是文字向镜长看齐）。
 *
 * 2026-12-17 audio-first：代码路线改为「旁白实测 + 尾长 = 镜长」**无条件写回**
 * （`planShotDurationFromAudio`），只对过短 / 超软上限告警；`CANVAS_STUDIO_AUDIO_FIRST=0`
 * 关闭开关时退回旧路径（`planShotDurationWriteback`：实测落在 [2s, 20s] 且偏差 ≤±15% 才写回）。
 *
 * 2026-12-22 翻转闭环（只影响后续新流程，不改历史产物）：
 * - 总时长目标随实测同步（`judgeAudioFirstTargetDrift`）：±10% 静默采纳、10–30% 采纳 + 提示、
 *   >30% 采纳 + 提示（不报错、不阻断）；同步写 `meta.targetDuration` 与项目 plan；
 * - 写回时给 shot 记 `narrationMeasuredSec`、给 §03 旁白句记 `measured:true`，供 patch /
 *   显式 shotSeconds 拒收「把实测镜长改回去」；
 * - 文案去掉诱导重试的「删稿重配 / 调 speed」措辞，改确定性回执。
 */
import type { ProjectRegistry } from './projects.js'
import { loadStoryboard, updateStoryboardOrFail } from './storyboard-store.js'
import { updateShotSecondsDeclaration } from './web-native/workspace.js'
import { shotIdOfSbRef } from './web-native/card-pointer.js'
import {
  judgeAudioFirstTargetDrift,
  planShotDurationFromAudio,
  planShotDurationWriteback,
  type AudioFirstTargetDriftTier,
  type DurationPolicy,
  type ShotDurationWritebackPlan,
} from './duration-policy.js'

export interface NarrationDurationWritebackInput {
  readonly registry: ProjectRegistry
  readonly projectId: string
  /** 与 clips 对齐的每句原始 shotRef（'' = 未写）。 */
  readonly lineRefs: readonly string[]
  /** 与 clips 对齐的 shotRef 解析后的分镜卡节点 id（undefined = 没解析到）。 */
  readonly lineCardIds: readonly (string | undefined)[]
  /** `tts_narration` 的 clips（取实测 duration）。 */
  readonly clips: readonly { readonly duration: number }[]
  readonly policy: DurationPolicy
  /** 帧率（audio-first 镜长按帧向上取整；缺省 30）。 */
  readonly fps?: number
}

export interface NarrationDurationWritebackOutcome {
  readonly notes: string[]
  readonly warnings: string[]
}

export async function applyNarrationDurationWriteback(
  input: NarrationDurationWritebackInput,
): Promise<NarrationDurationWritebackOutcome> {
  const notes: string[] = []
  const warnings: string[] = []
  const audioFirst = input.policy.route === 'code' && input.policy.durationAuthority === 'audio'
  if (input.policy.route !== 'code') return { notes, warnings }
  if (!audioFirst && input.policy.writebackMaxDeltaRatio <= 0) return { notes, warnings }
  if (input.lineRefs.length === 0) return { notes, warnings }

  let document
  try {
    const loaded = await loadStoryboard(input.registry, input.projectId)
    if (loaded.status !== 'ok') return { notes, warnings }
    document = loaded.document
  } catch {
    return { notes, warnings }
  }
  const shots = document.sections['04_storyboard'].scenes.flatMap((scene) => scene.shots)
  const shotById = new Map(shots.map((shot) => [shot.id, shot]))

  // 分镜卡节点 id → 故事板镜 id（卡上的 sbRef 末段最权威，与 web-native 同源）。
  const cardToShot = new Map<string, string>()
  if (input.lineCardIds.some((id) => id !== undefined && id !== '')) {
    try {
      const canvas = await input.registry.readCanvas(input.projectId)
      for (const node of canvas.nodes ?? []) {
        if (typeof node.sbRef !== 'string' || node.sbRef === '') continue
        const shotId = shotIdOfSbRef(node.sbRef)
        if (shotId !== undefined) cardToShot.set(node.id, shotId)
      }
    } catch {
      // 读不到画布时退回「shotRef 直接写镜 id」的匹配，不影响主流程。
    }
  }
  const shotIdOfLine = (index: number): string | undefined => {
    const cardId = input.lineCardIds[index]
    if (cardId !== undefined && cardId !== '') {
      const viaCard = cardToShot.get(cardId)
      if (viaCard !== undefined && shotById.has(viaCard)) return viaCard
    }
    const raw = (input.lineRefs[index] ?? '').trim()
    if (raw === '') return undefined
    if (shotById.has(raw)) return raw
    const lower = raw.toLowerCase()
    return shots.find((shot) => shot.id.toLowerCase() === lower)?.id
  }

  const actualByShot = new Map<string, number>()
  const lineIndicesByShot = new Map<string, number[]>()
  input.clips.forEach((clip, index) => {
    if (!(clip.duration > 0)) return
    const shotId = shotIdOfLine(index)
    if (shotId === undefined) return
    actualByShot.set(shotId, (actualByShot.get(shotId) ?? 0) + clip.duration)
    const indices = lineIndicesByShot.get(shotId) ?? []
    indices.push(index)
    lineIndicesByShot.set(shotId, indices)
  })
  if (actualByShot.size === 0) return { notes, warnings }

  const fps = input.fps !== undefined && input.fps > 0 ? input.fps : 30
  let plan: ShotDurationWritebackPlan
  if (audioFirst) {
    // audio-first：旁白实测是时长权威 —— 镜长 = 实测 + 尾长，无条件写回（只告警不拦截）。
    plan = planShotDurationFromAudio(
      [...actualByShot.entries()].map(([shotId, audioSec]) => ({
        shotId,
        plannedSec: shotById.get(shotId)?.duration ?? 0,
        audioSec,
      })),
      input.policy,
      fps,
    )
  } else {
    const entries = [...actualByShot.entries()]
      .map(([shotId, actualSec]) => ({
        shotId,
        plannedSec: shotById.get(shotId)?.duration ?? 0,
        actualSec,
      }))
      .filter((entry) => entry.plannedSec > 0)
    if (entries.length === 0) return { notes, warnings }
    plan = planShotDurationWriteback(entries, input.policy)
  }
  notes.push(...plan.notes)
  warnings.push(...plan.warnings)
  if (plan.updates.length === 0) return { notes, warnings }

  const updateByShot = new Map(plan.updates.map((update) => [update.shotId, update]))

  // 总时长目标（audio-first）：按实测重算并判定采纳带（±10% 静默 / 10–30% 提示 / >30% 仅提示）。
  const audioFirstNextTotal = shots.reduce((sum, shot) => {
    const update = updateByShot.get(shot.id)
    return sum + (update === undefined ? shot.duration : update.actualSec)
  }, 0)
  let targetUpdate: {
    readonly from: number
    readonly to: number
    readonly driftRatio: number
    readonly tier: AudioFirstTargetDriftTier
  } | undefined
  if (audioFirst) {
    const verdict = judgeAudioFirstTargetDrift(document.meta.targetDuration, audioFirstNextTotal)
    if (verdict !== undefined && Math.abs(verdict.nextTargetSec - document.meta.targetDuration) >= 0.005) {
      targetUpdate = {
        from: document.meta.targetDuration,
        to: verdict.nextTargetSec,
        driftRatio: verdict.driftRatio,
        tier: verdict.tier,
      }
    }
  }

  // 1) 写回故事板（活副本 + landed.amendments 留痕；landed 快照不动）。
  let storyboardWritten = false
  try {
    await updateStoryboardOrFail(input.registry, input.projectId, (current) => {
      const sections = current.sections
      const lineTracksShot = (shotId: string): boolean =>
        audioFirst ? actualByShot.has(shotId) : updateByShot.has(shotId)
      const nextScenes = sections['04_storyboard'].scenes.map((scene) => ({
        ...scene,
        shots: scene.shots.map((shot) => {
          const update = updateByShot.get(shot.id)
          const measuredSec = audioFirst ? actualByShot.get(shot.id) : undefined
          const withMeasured = measuredSec !== undefined && measuredSec > 0
            ? { narrationMeasuredSec: Number(measuredSec.toFixed(2)) }
            : {}
          if (update === undefined) {
            return measuredSec === undefined ? shot : { ...shot, ...withMeasured }
          }
          const duration = Number(update.actualSec.toFixed(2))
          return {
            ...shot,
            duration,
            frames: Math.round(duration * fps),
            ...withMeasured,
          }
        }),
      }))
      const nextLines = sections['03_narration'].lines.map((line) => {
        let shotId: string | undefined
        if (line.shotRef !== undefined && line.shotRef !== '' && lineTracksShot(line.shotRef)) {
          shotId = line.shotRef
        } else {
          const viaShot = sections['04_storyboard'].scenes
            .flatMap((scene) => scene.shots)
            .find((shot) => shot.narrationRef === line.id && lineTracksShot(shot.id))?.id
          shotId = viaShot
        }
        if (shotId === undefined) return line
        const actual = actualByShot.get(shotId)
        if (actual === undefined) return line
        return {
          ...line,
          duration: Number(actual.toFixed(2)),
          ...(audioFirst ? { measured: true } : {}),
        }
      })
      const amendmentLines = plan.updates.map((update) => {
        const audioSec = actualByShot.get(update.shotId) ?? 0
        if (audioFirst) {
          return `镜 ${update.shotId} 镜长按旁白实测确定：计划 ${update.plannedSec.toFixed(2)}s → 音频 ${audioSec.toFixed(2)}s + 尾 ${input.policy.tailSec.toFixed(1)}s = ${update.actualSec.toFixed(2)}s（audio-first 自动）`
        }
        const pct = Math.round((Math.abs(update.actualSec - update.plannedSec) / update.plannedSec) * 100)
        return `镜 ${update.shotId} 镜长按旁白实测回写：${update.plannedSec.toFixed(1)}s → ${update.actualSec.toFixed(2)}s（偏差 ${String(pct)}%，CV-526 自动）`
      })
      if (targetUpdate !== undefined) {
        amendmentLines.push(
          `目标总时长按旁白实测同步：${targetUpdate.from.toFixed(2)}s → ${targetUpdate.to.toFixed(2)}s`
          + `（偏差 ${String(Math.round(targetUpdate.driftRatio * 100))}%${targetUpdate.tier === 'hint' ? '，超 ±30% 仅提示' : ''}）`,
        )
      }
      return {
        ...current,
        ...(targetUpdate === undefined ? {} : {
          meta: { ...current.meta, targetDuration: targetUpdate.to },
        }),
        sections: {
          ...sections,
          '04_storyboard': { ...sections['04_storyboard'], scenes: nextScenes },
          '03_narration': { ...sections['03_narration'], lines: nextLines },
        },
        landed: current.landed === null ? null : {
          ...current.landed,
          amendments: [
            ...(current.landed.amendments ?? []),
            {
              at: Date.now(),
              shotId: plan.updates.map((update) => update.shotId).join(',') || 'meta',
              lines: amendmentLines,
            },
          ],
        },
      }
    })
    storyboardWritten = true
  } catch (cause) {
    warnings.push(`时长回写未落故事板：${cause instanceof Error ? cause.message : String(cause)}`)
  }

  // 1b) audio-first：项目规格的目标时长同步到新值（不一致会在后续交付断言里变成假红）。
  if (storyboardWritten && targetUpdate !== undefined
    && typeof input.registry.setPlanTargetDuration === 'function') {
    await input.registry.setPlanTargetDuration(input.projectId, targetUpdate.to).catch(() => null)
  }

  // 2) 同步 web-native 镜页的 data-shot-seconds（源文件 mtime 变化 ⇒ 拼片时自动重渲该镜）。
  const projectDir = input.registry.projectDir(input.projectId)
  let pendingShotPages = 0
  for (const update of plan.updates) {
    const audioSec = actualByShot.get(update.shotId) ?? 0
    const pct = update.plannedSec > 0
      ? Math.round((Math.abs(update.actualSec - update.plannedSec) / update.plannedSec) * 100)
      : 0
    let pageNote = '镜页 data-shot-seconds 已同步（重渲/拼片会自动按新时长）'
    try {
      const page = await updateShotSecondsDeclaration({
        projectDir,
        projectId: input.projectId,
        shotId: update.shotId,
        shotSeconds: update.actualSec,
      })
      if (!page.updated) {
        // 2026-12-26（W0 强化 P1-1）：W0 在 W1 之前，镜页本来就不存在 —— 这是正常前置状态，
        // 不是失败。不再逐镜报「镜页未同步」WARN（真机 9 镜 18 条把回执淹成噪音）。
        if ((page.reason ?? '').startsWith('镜页不存在')) {
          pendingShotPages += 1
          pageNote = '镜页尚未创建（W1 写入时自动读取故事板锁定镜长）'
        } else {
          pageNote = `镜页未同步（${page.reason ?? '未知原因'}）`
          warnings.push(`时长回写：镜 ${update.shotId} 的 web-native 镜页未同步 data-shot-seconds（${page.reason ?? '未知原因'}）—— 故事板已更新为 ${update.actualSec.toFixed(2)}s（仅提示，重渲按页面声明）。`)
        }
      }
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      pageNote = `镜页同步失败（${reason}）`
      warnings.push(`时长回写：镜 ${update.shotId} 的 web-native 镜页同步失败：${reason}`)
    }
    if (audioFirst) {
      notes.push(
        `时长写回（audio-first）：镜 ${update.shotId} 镜长 ${update.plannedSec.toFixed(2)}s → ${update.actualSec.toFixed(2)}s`
        + `（音频 ${audioSec.toFixed(2)}s + 尾 ${input.policy.tailSec.toFixed(1)}s）—— ${pageNote}；旁白句 duration 已同步。`,
      )
    } else {
      notes.push(
        `时长回写：镜 ${update.shotId} 镜长 ${update.plannedSec.toFixed(1)}s → ${update.actualSec.toFixed(2)}s（旁白实测偏差 ${String(pct)}%，≤${String(input.policy.writebackMaxSec)}s）—— ${pageNote}；旁白句 duration 已同步。`,
      )
    }
  }
  if (pendingShotPages > 0) {
    notes.push(`时长写回：${String(pendingShotPages)} 镜的 web-native 镜页尚未创建（W0 在 W1 之前属正常前置；W1 写入时自动读取故事板锁定镜长）。`)
  }

  // 3) audio-first：目标总时长已按实测同步（targetUpdate 见上）；这里只出非阻断提示。
  if (targetUpdate !== undefined) {
    const pct = String(Math.round(targetUpdate.driftRatio * 100))
    if (targetUpdate.tier === 'note') {
      warnings.push(
        `总时长按旁白实测为 ${audioFirstNextTotal.toFixed(2)}s，与原目标 ${targetUpdate.from.toFixed(1)}s 偏差 ${pct}%：`
        + `已按实测同步目标时长为 ${targetUpdate.to.toFixed(2)}s（audio-first，仅提示，不阻断）。`,
      )
    } else if (targetUpdate.tier === 'hint') {
      warnings.push(
        `总时长按旁白实测为 ${audioFirstNextTotal.toFixed(2)}s，与原目标 ${targetUpdate.from.toFixed(1)}s 偏差 ${pct}%（超出 ±30%）：`
        + `已按实测同步目标时长为 ${targetUpdate.to.toFixed(2)}s（仅提示，不阻断后续流程）。`,
      )
    }
  }
  return { notes, warnings }
}
