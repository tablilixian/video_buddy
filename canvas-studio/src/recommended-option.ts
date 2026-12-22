/**
 * 推荐项挑选的**唯一实现**：带「推荐」标记的优先，否则首项。
 *
 * 工具描述要求 agent 把推荐项写成「xxx（推荐）」，所以这是**问题维度内**的默认值；
 * 而项目规格是**跨问题**的硬约束。两者都给模型，让它自己判断该听谁的（README 的
 * 「选哪一个」类问题以选项为准，「多长」类问题以规格为准）。
 *
 * 超时 / 清除 / 失败兜底 / 测试编排代答共用本函数 —— 各写一遍的话，同一份推荐项
 * 会在不同兜底路径上给出不同答案。
 *
 * 独立成纯模块（无 IO、无 node 依赖）：`studio-defaults.ts` 仍对外 re-export，
 * 宿主与测试照旧从它取；客户端测试驱动（`test-autopilot.ts`）只 import 本文件，
 * 避免把 `studio-defaults.ts` 的 `config.ts` 依赖链拖进浏览器 bundle。
 */
export function recommendedOptionOf(options: readonly string[]): string | undefined {
  return options.find((option) => option.includes('推荐')) ?? options[0]
}
