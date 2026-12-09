/**
 * P0-1（2026-12-09）：节拍分析回写故事板的**纯函数**合并。
 *
 * 背景（《The Cycle of Love》会话）：`analyze_beats` 原实现先用 `mergeStoryboardWrite`
 * 合并 §06，再用 `normalizeStoryboard({ projectId, title, meta, sections })` 生成一份
 * **新文档**并 `updateStoryboard(() => normalized)` 整体替换。新文档默认
 * `landed: null` / 空 `versions` / 空 `bindings` / 空 `actuals` ⇒ 一次节拍回填把
 * 落地状态、版本历史、画布反查表全部冲掉，`video_composite` 与 `write_storyboard`
 * 随即互相矛盾。
 *
 * 本模块只做一件事：把 bpm/lufs 合进 §06_sound，然后**保留 current 的所有外层字段**。
 * 这样 `landed` / `versions` / `bindings` / `actuals` 不会被节拍分析触碰。
 */
import {
  mergeStoryboardWrite,
  normalizeStoryboard,
  type StoryboardDocument,
  type StoryboardSound,
} from './contracts/storyboard.js'

/** 节拍分析里要回填的字段（bpm / 实测响度）。 */
export interface BeatSoundAnalysis {
  bpm?: number
  lufs?: number
}

/**
 * 把节拍分析结果合并进故事板 §06_sound.bgm，保留文档其余字段。
 *
 * 合并失败（归一化不通过）时返回原文档 —— 节拍分析是可降级的附属信息，
 * 不能因为 §06 形状异常而丢掉落地状态。
 */
export function mergeBeatAnalysisIntoStoryboard(
  current: StoryboardDocument,
  analysis: BeatSoundAnalysis,
): StoryboardDocument {
  const sound = current.sections['06_sound'] as StoryboardSound | undefined
  const merged = mergeStoryboardWrite(current, {
    title: current.title,
    meta: current.meta,
    '06_sound': {
      ...sound,
      bgm: {
        ...(sound?.bgm ?? { bpm: 0, lufs: 0, sidechain: '' }),
        ...(typeof analysis.bpm === 'number' && analysis.bpm > 0 ? { bpm: analysis.bpm } : {}),
        ...(analysis.lufs !== undefined ? { lufs: analysis.lufs } : {}),
      },
    },
  })
  const normalized = normalizeStoryboard({
    projectId: current.projectId,
    title: current.title,
    meta: current.meta,
    sections: merged.sections,
  })
  return normalized === undefined ? current : { ...current, sections: normalized.sections }
}
