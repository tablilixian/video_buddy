/**
 * CV-500 批 C3（2026-12-03）· **屏 ↔ 分镜卡对位写回画布**（`segmentRef` + 卡面 `【段】` 行）。
 *
 * 从 `host-tools.ts` 提取（两个调用点：scaffold_manifest 的 specPath 分支与 title 分支）。
 * 提取理由：它是「段指针」这一条能力的唯一实现，必须能脱离 4000 行的工具工厂单测 ——
 * 真机 P1-1（`segmentRef` 恒空 ⇒ 镜进不了托盘、`web_render_shot` 跳过自动绑画布）
 * 就是这条能力的入口从没被行为断言覆盖过。
 *
 * 三条纪律（原注释保留）：
 * 1. **不阻断** —— 写画布失败只回一行警告（spec 已落盘，manifest 已可渲）；
 * 2. **不自作聪明** —— 数量不等就不对位（错一位就会改错屏），理由随回执带出；
 * 3. **幂等** —— 段行替换不追加，重跑 scaffold 不会让卡面无限变长。
 */
import type { ProjectRegistry } from './projects.js'
import { isShotCard } from './contracts/canvas.js'
import { applySegmentBindings, planSegmentBindings, type SegmentBrief } from './segment-binding.js'

export async function bindSegmentsToCanvas(
  registry: ProjectRegistry,
  projectId: string,
  sections: readonly SegmentBrief[],
): Promise<string[]> {
  try {
    const canvas = await registry.readCanvas(projectId)
    const cards = canvas.nodes
      .filter((node) => isShotCard(node))
      .map((node) => ({ id: node.id, title: node.title ?? node.id, createdAt: node.createdAt }))
    const plan = planSegmentBindings(sections, cards)
    if (plan.bindings.length === 0) {
      return [`段指针未写入：${plan.reason ?? '无对位结果（按段改请直接给 segmentId）'}`]
    }
    const applied = applySegmentBindings(canvas.nodes, plan.bindings)
    if (applied.changed > 0) {
      await registry.writeCanvas(projectId, applied.nodes, undefined, canvas.assets, { author: 'host' })
    }
    const pairs = plan.bindings.map((binding) => `${binding.segmentId}→「${binding.nodeTitle}」`).join('，')
    return [
      `段指针已写入 ${String(plan.bindings.length)} 张分镜卡（${applied.changed === 0 ? '内容未变' : `更新 ${String(applied.changed)} 张`}）：${pairs}`
        + ' —— 之后可以直接对某张卡说「这段改一句」，只会动它对应的那一屏。',
    ]
  } catch (cause) {
    return [`⚠️ 段指针未写入（画布读写失败，不影响已生成的 manifest）：${cause instanceof Error ? cause.message : String(cause)}`]
  }
}
