/**
 * REQ-041 F4 的实现，2026-12-03 从 `host-tools.ts` 外提（CV-500 收尾）。
 *
 * ## 为什么外提
 *
 * `host-tools-web-native.ts` 也要用它（HTML 路线的权威交付要判时长），但
 * `host-tools.ts` 已经 import 了 `host-tools-web-native.ts` —— 反向 import 就是环。
 * 依赖方向不变：本模块只依赖 `projects` / `storyboard-store` 两个更底层的模块。
 *
 * ## 口径（一个字的语义都没改）
 *
 * `plan.targetDuration` 是产出规格的唯一事实源；但**故事板后写**，它声明的目标总时长
 * 是更近的一次决定 —— 两者不一致时以故事板为准，并顺手把 plan 自愈回来（本修复之前
 * 写的故事板不会经过 `write_storyboard` 的回写，老项目只能靠这里对齐）。
 *
 * 真机事故（2026-11-25）：plan=15（建项目锁的）、故事板=60、成片=80.02 ⇒ 交付卡
 * `delta 65s / durationMismatch` 每版必红，把注意力全引到「片子超长」这个假结论上。
 */
import type { ProjectRegistry } from './projects.js'
import { loadStoryboard } from './storyboard-store.js'

export async function resolveDeliveryTargetDuration(
  registry: ProjectRegistry,
  projectId: string,
): Promise<number | null> {
  const project = await registry.getProject(projectId)
  const planTarget = typeof project?.plan?.targetDuration === 'number' ? project.plan.targetDuration : null
  const storyboardTarget = await loadStoryboard(registry, projectId)
    .then((load) => (load.status === 'ok' && Number.isFinite(load.document.meta.targetDuration) && load.document.meta.targetDuration > 0
      ? load.document.meta.targetDuration
      : null))
    .catch(() => null)
  if (storyboardTarget === null) return planTarget
  if (planTarget === storyboardTarget) return planTarget
  // 自愈：写失败不影响断言（仍按故事板判，那是更近的决定）。
  await registry.setPlanTargetDuration(projectId, storyboardTarget).catch(() => null)
  return storyboardTarget
}

/**
 * 故事板 `meta.strictDuration === true`（严格按时长口径）读取（只读，不写盘）。
 *
 * 2026-12-22：交付时长断言按它分级 —— 默认（false）偏差 ≤30% 只给 `ℹ` 提示、不阻断交付；
 * 仅 strictDuration 或偏差 >30% 才进 blockers。读不到 / 无故事板 / 解析失败一律 false。
 */
export async function resolveDeliveryStrictDuration(
  registry: ProjectRegistry,
  projectId: string,
): Promise<boolean> {
  return loadStoryboard(registry, projectId)
    .then((load) => load.status === 'ok' && load.document.meta.strictDuration === true)
    .catch(() => false)
}
