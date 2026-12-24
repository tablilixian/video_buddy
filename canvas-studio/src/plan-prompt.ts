/**
 * CV-099：把「创建项目时锁定的产出规格（画幅 / 目标总时长）」注入 system prompt，
 * 让 agent 在需求澄清阶段跳过已预置要素（不再追问画幅 / 时长 / 镜头节奏）。
 *
 * 实现要点：
 * - 小节 text 是**同步** provider（PromptSection.text 的函数形态不允许 async），
 *   而项目解析（registry.list）是异步的 → 用模块级 per-cwd 缓存桥接。
 * - 缓存预热点：`agent/created` 事件（会话发布早于首轮 assemble，正常路径下
 *   首轮就能读到）；provider 内部对未命中 cwd 再做一次兜底自愈刷新（下一轮生效）。
 * - 预置在项目创建后即固定，会话期内不变，无需监听逐次更新。
 *
 * 注意：本小节与 `storyboard-discipline-prompt.ts` 同型，注册时带 `interpolate: false`。
 * 预置文本目前由枚举/数字生成、不含花括号，但这是唯一防止「将来某天数据里出现
 * `{{token}}` 就把整块 system prompt 打挂」的闸；删掉标志会复现真机报错。
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ProjectRegistry } from './projects.js'
import type { StudioProjectPlan } from './contracts/project.js'
import { describeOutputSpec, resolveOutputSpec } from './output-spec.js'

/** system prompt 小节名（命名空间化防冲突；重名注册会抛错）。 */
export const PLAN_SECTION_NAME = 'canvas-studio:project-plan'

/**
 * 小节顺序。约定：100–199 为工具使用指引带；skill 路由小节取 150，
 * 本段是其直接下游（先路由到总纲、再看项目预置），取 151。
 */
export const PLAN_SECTION_ORDER = 151

/**
 * cwd → 预置小节文本（**无预置的项目也入表**，值为空串 —— 防止每轮 assemble 重跑
 * `registry.list()`）。键是项目目录路径；`refreshPlanPromptCache` 负责在「cwd 不对应
 * 任何项目」时删除条目，故表长以「当前存在的项目数」为界，不需要额外淘汰策略。
 */
const cache = new Map<string, string>()

/** 从 assemble 上下文里取会话 cwd（agent 由 dispatch 注入，非 AssembleContext 声明字段）。 */
function agentCwdOf(context: unknown): string | undefined {
  const agent = (context as { agent?: { session?: { header?: { cwd?: string } } } }).agent
  return agent?.session?.header?.cwd
}

/**
 * 由项目预置生成小节正文。纯函数，可单测。
 * @returns 空串表示该项目无任何预置（调用方跳过注入）。
 */
export function planSectionText(plan: StudioProjectPlan | undefined): string {
  if (!plan || (plan.aspectRatio === undefined && plan.targetDuration === undefined && plan.videoResolution === undefined)) return ''
  const lines: string[] = []
  if (plan.aspectRatio !== undefined) {
    lines.push(`- 画幅：${plan.aspectRatio}——生成工具未显式指定 aspectRatio 时按此兜底（视频只支持 16:9 / 9:16 两档，1:1 仅对图片生效）；成片输出规格的清晰度${plan.videoResolution === undefined ? '未在创建页显式锁定，按设置页「视频默认分辨率」（缺省 1080P）执行' : '见下一行'}。`)
  }
  if (plan.videoResolution !== undefined) {
    // 清晰度也进提示词：只在生成链兜底是不够的 —— agent 会自己"贴心地"传一个
    // resolution（工具描述允许显式覆盖），那样项目预置就被绕过。写清"已锁定"它才不传。
    // 2026-10-27 二次拍板：这一项**只管视频**，图片档位由图片节点自己定（下限 720P），
    // 所以措辞必须点名视频 —— 否则 agent 会以为出图也该按这个档。
    // 2026-12-24：输出规格统一为 OutputSpec，web-native 渲染与 compose_video 也按同一尺寸出片。
    const spec = resolveOutputSpec({
      aspectRatio: plan.aspectRatio,
      resolution: plan.videoResolution,
    })
    lines.push(
      `- 视频输出规格：${describeOutputSpec(spec)}——已锁定。web-native 渲染（\`web_render_shot\` / \`web_render_timeline\`）与 \`compose_video\` 都按 ${spec.width}×${spec.height} 出片；视频生成工具**不要**再传 resolution，也不要把 quality=high 当成 4K；用户明确要求换档时以用户为准。图片清晰度不受此项约束（在图片节点里定，下限 720P）。`,
    )
  }
  if (plan.targetDuration !== undefined) {
    const total = plan.targetDuration
    // 镜头/生成单元数（CV-526）：下限按单段上限 15s 切分，上限按生成路线常规 6–8s 的保守值 6s 推；
    // 代码路线由知识点/叙事节拍决定镜数，不受此式限制。
    const minShots = Math.max(1, Math.ceil(total / 15))
    const maxShots = Math.max(minShots, Math.ceil(total / 6))
    const hint = minShots === maxShots ? `${minShots} 镜` : `${minShots}–${maxShots} 镜`
    lines.push(`- 目标总时长：${total} 秒 → 建议镜头/生成单元数 ≈ ${hint}（生成路线按单段 5–15 秒、常规 6–8 秒估，短拍并入相邻同场景单元；代码路线按知识点一镜、不受此式限制；单段硬上限 15 秒）。`)
  }
  return `## VideoBuddy 项目预置（本会话绑定的项目）

本项目创建时已锁定以下产出规格，视为用户已确认的事实：

${lines.join('\n')}

规则：
1. 需求澄清**跳过**上述已锁定要素，不要就画幅、总时长或镜头节奏向用户提问。
2. 用户在对话中明确给出不同画幅 / 分辨率 / 时长时，以用户最新指示为准；否则必须按项目输出规格制作。
3. 剧本节拍与分镜数量须与目标总时长对齐（各段时长之和 ≈ 目标总时长）。
4. 全链路输出规格统一：生成、web-native 渲染、合成成片都按同一画幅与像素尺寸，不要把高清档 quality 当成分辨率选项。`
}

/** 项目目录 → 项目（与 host-tools.resolveProjectId 同规则：精确匹配优先，取最长前缀）。 */
async function projectOf(registry: ProjectRegistry, cwd: string) {
  const projects = await registry.list()
  let match = null
  let bestLength = -1
  for (const project of projects) {
    if (cwd === project.dir || cwd.startsWith(project.dir + '/')) {
      if (project.dir.length > bestLength) {
        bestLength = project.dir.length
        match = project
      }
    }
  }
  return match
}

/**
 * 刷新某 cwd 的预置缓存文本。
 *
 * AR-09：三种情形分开处理（与 `storyboard-discipline-prompt.ts` 同口径）——
 * - **cwd 不对应任何项目**（如项目已删、或非项目目录）：`delete` 掉条目，**不**留空串。
 *   此前一律 `set(cwd, '')`，于是「被删项目的目录路径」上会长期留一条空/旧条目；
 *   而目录名是可复用的（删掉后同名可再建），配上「自愈只覆盖未命中、不覆盖陈旧命中」
 *   的刷新语义，新项目就有机会读到旧项目的预置。清掉比留着便宜。
 * - **项目存在但无预置**：仍然写入空串 —— 这是**刻意**的（注释原意：防止每轮 assemble
 *   都重跑一次 `registry.list()` 解析）。
 * @returns 是否存在有效预置文本。
 */
export async function refreshPlanPromptCache(registry: ProjectRegistry, cwd: string | undefined): Promise<boolean> {
  if (!cwd) return false
  try {
    const project = await projectOf(registry, cwd)
    if (project === null || project === undefined) {
      cache.delete(cwd)
      return false
    }
    const text = planSectionText(project.plan)
    cache.set(cwd, text)
    return text !== ''
  } catch {
    return false
  }
}

/** 读取缓存文本（未预热返回空串）。 */
export function cachedPlanSectionText(cwd: string | undefined): string {
  if (!cwd) return ''
  return cache.get(cwd) ?? ''
}

/**
 * 注册项目预置小节 + `agent/created` 缓存预热。
 * @returns 联合 disposer（同时移除小节与事件监听）。
 */
export function registerProjectPlanPrompt(ctx: Pick<Context, 'systemPrompt' | 'on'>, registry: ProjectRegistry): () => void {
  const disposeSection = ctx.systemPrompt.section({
    name: PLAN_SECTION_NAME,
    order: PLAN_SECTION_ORDER,
    // 同故事板纪律：字面文本，不做变量插值。
    interpolate: false,
    text: (context) => {
      const cwd = agentCwdOf(context)
      if (cwd === undefined) return ''
      if (!cache.has(cwd)) {
        // 兜底自愈：预热未覆盖（如测试直连、事件错过）时异步刷新，下一轮生效。
        void refreshPlanPromptCache(registry, cwd)
        return ''
      }
      return cache.get(cwd) ?? ''
    },
  })
  const disposeListener = ctx.on('agent/created', ({ agent }) => {
    void refreshPlanPromptCache(registry, agent?.session?.header?.cwd)
    return undefined
  })
  return () => { disposeSection(); disposeListener() }
}
