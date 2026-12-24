/**
 * Remotion 退出主路径（2026-12-24，Skill 系统改造 B1）。
 *
 * 设计取舍：**保留能力，只对新任务 agent 关闭**。
 * - 底层 Remotion 渲染链路、工具实现、测试全部保留，不删除；
 * - 通过环境变量 `CANVAS_STUDIO_ENABLE_LEGACY_REMOTION=1` 可为旧项目/内部排障恢复；
 * - 默认不向模型注册 Remotion 专属工具，路线锁也拒绝新任务调用，避免模型被旧文档引去写 manifest。
 */

/** 旧项目/内部排障恢复 Remotion 能力的显式开关。 */
export const LEGACY_REMOTION_ENV = 'CANVAS_STUDIO_ENABLE_LEGACY_REMOTION'

/** 仅服务于 Remotion manifest/模板/卡片/渲染链路的工具名。 */
export const REMOTION_TOOL_NAMES: ReadonlySet<string> = new Set([
  'render_composition',
  'scaffold_manifest',
  'validate_manifest',
  'list_templates',
  'list_recipes',
  'list_cards',
  'patch_segment_tracks',
  'patch_spec_section',
  'rerender_segment',
])

type EnvLike = Readonly<Record<string, string | undefined>>

/** 是否显式开启 Remotion legacy 能力（默认关闭）。 */
export function legacyRemotionEnabled(env: EnvLike = process.env): boolean {
  return env[LEGACY_REMOTION_ENV] === '1'
}

/** 判断工具是否属于已退出主路径的 Remotion 工具。 */
export function isRemotionTool(toolName: string): boolean {
  return REMOTION_TOOL_NAMES.has(toolName)
}

/**
 * 过滤模型可见的工具定义：默认隐藏 Remotion 专属工具；显式开启 legacy 开关时原样保留。
 * 不修改入参数组，返回新数组。
 */
export function filterAgentStudioTools<T extends { name: string }>(
  tools: readonly T[],
  env: EnvLike = process.env,
): T[] {
  if (legacyRemotionEnabled(env)) return [...tools]
  return tools.filter((tool) => !isRemotionTool(tool.name))
}
