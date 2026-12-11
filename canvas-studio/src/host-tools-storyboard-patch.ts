/**
 * CV-510 · `write_storyboard` patch 模式的执行体（从 host-tools 外提，避免撞体积棘轮）。
 *
 * 只做一件事：把一次**局部修订**安全地写回已落地的故事板。
 *
 * ## 与常规写路径的分工
 *
 * 常规 `write_storyboard`（draft 模式）走全量分节合并 + normalize + 落地门禁，
 * 那些对 patch 全是障碍：patch 不改节结构，也不该重新触发落地。
 * 本模块走独立窄路：读盘 → 纯函数 patch → 追加 landed.amendments → 写回。
 *
 * ## 三条不变量
 *
 * 1. `landed.sections`（落地快照）**永不改动** —— patch 只改 live sections。
 *    产物和分镜卡按快照铸造，改快照等于让血缘失效。
 * 2. 修订留痕进 `landed.amendments[]`，不是新版本、不是新落地。
 * 3. 任何校验失败都抛错且不写盘 —— 半截 patch 比没有 patch 更危险。
 */
import { applyStoryboardPatch, type StoryboardPatchInput } from './storyboard-patch.js'
import { loadStoryboardOrFail, updateStoryboardOrFail } from './storyboard-store.js'
import { throwError } from './error-system.js'
import type { ProjectRegistry } from './projects.js'
import './errors/catalog.js'

export interface StoryboardPatchOutcome {
  readonly text: string
}

/**
 * 执行一次落地后局部修订。
 *
 * @param rawPatch patch 入参（JSON 字符串已在调用处 parse）
 * @throws 项目未落地 / patch 非法 / 目标不存在 —— 一律不写盘
 */
export async function runStoryboardPatch(
  registry: ProjectRegistry,
  projectId: string,
  rawPatch: unknown,
  expectedRevision?: number,
): Promise<StoryboardPatchOutcome> {
  const document = await loadStoryboardOrFail(registry, projectId)
  if (document.landed === null) {
    throwError('CS-USER-ERR', {
      message: '项目还没落地，不需要局部修订：请直接用 write_storyboard 整体写故事板。',
    })
  }
  if (rawPatch === null || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
    throwError('CS-USER-ERR', { message: 'patch 必须是 JSON 对象（含 shotId / shot / assets）。' })
  }
  const patch = rawPatch as StoryboardPatchInput
  if (typeof patch.shotId !== 'string' || patch.shotId.trim() === '') {
    throwError('CS-USER-ERR', { message: 'patch.shotId 不能为空 —— 局部修订必须精确指向一条已存在的分镜。' })
  }

  const result = applyStoryboardPatch(document.sections, patch)
  const now = Date.now()
  const amendment = { at: now, shotId: patch.shotId, lines: result.lines }
  const saved = await updateStoryboardOrFail(registry, projectId, (current) => ({
    ...current,
    sections: result.sections,
    landed: current.landed === null ? null : {
      ...current.landed,
      amendments: [...(current.landed.amendments ?? []), amendment],
    },
  }), expectedRevision)

  return {
    text: [
      `故事板局部修订已落盘（分镜 ${patch.shotId}，不重新落地、分镜卡与已生成片段不受影响）。`,
      ...result.lines,
      `快照保持不变，修订已记入 landed.amendments（第 ${String((document.landed.amendments?.length ?? 0) + 1)} 条）。`,
      `revision=${String(saved.revision ?? 0)} —— 下一笔请带 baseRevision=${String(saved.revision ?? 0)}。`,
      patch.shot?.segments !== undefined
        ? '下一步：按新段序重新生成各段视频（video_generate / video_composite 传 segmentIndex），再用 compose_video 的 clipIds 按段序拼接。'
        : '',
    ].filter(line => line !== '').join('\n'),
  }
}
