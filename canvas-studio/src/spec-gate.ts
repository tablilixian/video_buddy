/**
 * spec 编排闸（批 2-1.2 / 2.1，会话 19 病灶：绕开 scaffold 手搓 spec 68 步未出 +
 * confirm_intent_card 被模型跳过——真机 0 次调用）。
 *
 * 三态按「会话键」隔离（与 render-probe-budget.ts 同形态，仅驻内存；插件重载即重置，
 * 重启后 fail-open —— 手写 manifest 由 `meta.generatedBy` 标记的观察期 warning 兜底观测）：
 * - `confirm_intent_card` 成功 ⇒ intentCardSeen。它是阶段一（故事板阶段）唯一必调的
 *   计划内打断（真实弹卡阻塞，超时 / 故障按默认值继续）—— 会话 19 的 0 次调用是模型
 *   跳过，不是限制；
 * - `write_storyboard` 成功 ⇒ storyboardLanded；
 * - `scaffold_manifest` 成功 ⇒ scaffoldSeen。
 *
 * 检查点（唯一入口 `wrapStudioToolDefinition`，先于一切 execute 副作用）：
 * - `write_storyboard`：intentCardSeen=false ⇒ 拒收（文案说明它是阶段一首个动作）；
 * - `render_composition`：storyboardLanded=false ⇒ 放行（无故事板的流不受限）；
 *   intentCardSeen=false ⇒ 拒收；scaffoldSeen=false ⇒ 拒收（文案给 scaffold→spec→builder 正路）。
 *
 * ## 路线锁（CV-500 B1-1）
 *
 * 真机会话 `session-319fdb6e` 的 14 分钟返工是这么来的：意图卡 0.9 分钟就判了
 * `route=web-native 逐镜 HTML`，但 `code-driven-explainer` 在 S2 就被加载（触发词「科普」），
 * 于是 S56–S65 读 62KB 的 `manifest-contract.md`、手写 `build/manifest.json`、被工具拒、
 * 再改回 `web_render_timeline`。根因不在模型「不听话」，而在**路线判定只活在自由文本里**：
 * 工具层没有任何地方知道「这一片是 web-native」。所以意图卡要**持久化结构化 route**。
 *
 * 判据（{@link SpecGateVerdict.route}）：
 * - `'web-native'`：`scaffold_manifest` 与 `render_composition` 都拒，回执指向
 *   `web_write_shot_html` / `web_render_shot` / `web_render_timeline`；
 * - `'mixed'`：`render_composition` 放行（保留原 intent/scaffold 闸）——`routing.ts` 的
 *   `MIX_RULE` 明确同片允许逐镜混排，**整片一刀切会误杀混排片**；
 * - `'remotion'`：`render_composition` 放行；`web_render_timeline` 只警告不硬拒；
 * - `undefined`：完全保持旧行为（fail-open，老会话 / 模型不填 route 都不受影响）。
 *
 * 已知边界（有意为之，登记备查）：
 * - 状态按**会话键**隔离 ⇒ 同一会话先后做多个项目时，前一个项目置位的 intent/scaffold
 *   会让后一个项目免检（近似而非逐项目精确）；probe budget 同款取舍（render_composition
 *   契约要求不传 projectId，见 tool-error-boundary.sessionKeyOf 注释）。
 * - 闸对全部体裁生效：六体裁 / 复刻线的 write_storyboard 同样要求先 confirm_intent_card；
 *   拒收文案自带出口，模型可自愈。
 */

/**
 * 本片的产出路线（由意图卡显式声明）。`undefined` = 没声明 ⇒ 一切旧行为。
 *
 * `canvas` = AI 生成路线（H3 视频 / 图片生成 + 拼片）。2026-12-16 真机（正定隆兴寺会话）：
 * 模型把 route 填成「canvas（生成路线：H3 逐镜视频动画…）」，旧解析器认不出 ⇒ 返回
 * undefined fail-open，整片按生成路线跑偏、用户要的逐镜 HTML 一镜没做。现在 `canvas`
 * 也进类型并参与路线锁：生成路线片调 web-native 工具会被拒，要改道只能重调意图卡。
 */
export type RenderRoute = 'web-native' | 'remotion' | 'mixed' | 'canvas'

/**
 * 交付卡 route.label 的取值：项目已声明路线时按意图卡路线如实记录；
 * 老项目/未声明路线时由具体交付出口决定回落值（compose → canvas，timeline → web-native）。
 */
export function deliveryRouteLabelOf(
  route: RenderRoute | undefined,
  fallback: 'canvas' | 'web-native',
): RenderRoute {
  return route ?? fallback
}

export interface SpecGateVerdict {
  readonly intentCardSeen: boolean
  readonly storyboardLanded: boolean
  readonly scaffoldSeen: boolean
  /** 意图卡声明的产出路线（未声明为 undefined）。 */
  readonly route: RenderRoute | undefined
  /** render_composition 是否放行（storyboard 未落地 ⇒ 一律放行）。 */
  readonly renderAllowed: boolean
  /** renderAllowed=false 时的缺项（'intent' | 'scaffold'）。 */
  readonly missing: 'none' | 'intent' | 'scaffold'
}

interface SpecGateState {
  intentCardSeen: boolean
  storyboardLanded: boolean
  scaffoldSeen: boolean
  route?: RenderRoute
}

const states = new Map<string, SpecGateState>()

function stateOf(key: string): SpecGateState {
  const found = states.get(key)
  if (found !== undefined) return found
  const fresh: SpecGateState = { intentCardSeen: false, storyboardLanded: false, scaffoldSeen: false }
  states.set(key, fresh)
  return fresh
}

/** 会话键为空时归入同一个桶（与 render-probe-budget 的 KEY_FALLBACK 同口径）。 */
function keyOf(key?: string): string {
  return key === undefined || key === '' ? '_current' : key
}

/**
 * confirm_intent_card 成功返回 ⇒ 置位。
 *
 * `route` 是本片声明的产出路线：给了就写入（此后想改只能再确认一次意图卡），
 * 没给就保持原值 —— **不清空**，避免第二次不带 route 的确认把路线锁抹掉。
 */
export function noteIntentCard(key?: string, route?: RenderRoute): void {
  const state = stateOf(keyOf(key))
  state.intentCardSeen = true
  if (route !== undefined) state.route = route
}

/** write_storyboard 成功返回 ⇒ 置位。 */
export function noteStoryboard(key?: string): void {
  stateOf(keyOf(key)).storyboardLanded = true
}

/** scaffold_manifest 成功返回 ⇒ 置位（此后 render_composition 的 scaffold 缺项解除）。 */
export function noteScaffold(key?: string): void {
  stateOf(keyOf(key)).scaffoldSeen = true
}

/** 只读快照（测试与诊断用）。 */
export function specGateSnapshot(key?: string): SpecGateVerdict {
  const state = stateOf(keyOf(key))
  const missing: SpecGateVerdict['missing'] = !state.intentCardSeen
    ? 'intent'
    : !state.scaffoldSeen ? 'scaffold' : 'none'
  return {
    intentCardSeen: state.intentCardSeen,
    storyboardLanded: state.storyboardLanded,
    scaffoldSeen: state.scaffoldSeen,
    route: state.route,
    renderAllowed: !state.storyboardLanded || (state.intentCardSeen && state.scaffoldSeen),
    missing: state.storyboardLanded ? missing : 'none',
  }
}

/** 测试辅助：清空全部状态（生产不调用）。 */
export function resetSpecGateForTests(): void {
  states.clear()
}

/**
 * 路线 → 出口链路（B1-1 回执用）。
 *
 * 与 `tool-error-boundary.ts` 的 `guardRouteLock` **必须说同一件事**：回执教它走哪条路，
 * 护栏按同一条路拦另一条路的工具。放在本模块而不是工具文件里，是因为它是纯文本映射，
 * 要能被单测直接打到（工具文件一 import 就拖着 ffmpeg / 注册表，测不动）。
 */
export function routeExitOf(route: RenderRoute): string {
  if (route === 'web-native') {
    return '`web_write_shot_html` 写镜 → `web_render_shot` 逐镜出片 → `web_render_timeline` 拼片并交付'
  }
  if (route === 'remotion') return 'legacy 路线（仅显式开启旧能力开关时可用）'
  if (route === 'canvas') {
    return 'AI 生成路线：逐镜 `image_generate` / `video_generate` / `video_composite` 生成 → `compose_video` 拼片并交付（不用逐镜 HTML）'
  }
  return '逐镜混排：HTML 镜走 `web_write_shot_html` / `web_render_shot`，生成镜走 `image_generate` / `video_generate` / `video_composite`；整片由拼装层统一收口'
}

/**
 * 路线文本里的否定语境（CV-527）。
 *
 * 真机意图卡原文：「AI 视频生成路线（canvas / H3），不走 web-native / remotion 网页动画」。
 * 旧实现直接 `includes('web-native')` ⇒ 把「**不走** web-native」误判成 web-native 路线，
 * 路线锁随即拒绝 `render_composition`，模型只好二次 `confirm_intent_card(route:"remotion")`
 * 把整支片逼去 Remotion（CV-526 验收用例 2 的实证）。
 */
const ROUTE_NEGATION = /(?:不走|不用|不要|不做|不采用|不使用|不选|不是|并非|而非|而不是|排除|非(?=\s*(?:remotion|web-native|web_native|mixed|混排|网页|逐镜))|instead of|rather than|without|do not|don't|\bnot\b|\bno\b)/u

/** 按标点切句；每句里出现否定词时只保留否定词之前的部分。 */
function stripNegatedRouteText(text: string): string {
  return text
    .split(/[，,。;；\n]/u)
    .map((clause) => {
      const hit = ROUTE_NEGATION.exec(clause)
      return hit === null ? clause : clause.slice(0, hit.index)
    })
    .join(' ')
}

/**
 * 从意图卡字段里猜路线（`fields` 是自由文本，模型会写「web-native 逐镜 HTML」这种带后缀的值）。
 *
 * 只在**能明确认出**时返回；认不出返回 undefined（fail-open，不硬拒；未声明时下游按
 * 生成路线 `canvas` 默认处理）。顺序有意义：先认 `mixed` —— 混排片最容易被写成
 * 「web-native + Remotion 混排」，若先命中 `web-native` 就会把混排片误锁成纯 web
 * （正是本闸要避免的误杀）。
 *
 * CV-527：先剔除否定语境再匹配（「不走 web-native / remotion」必须认成**未声明**，
 * 而不是 web-native）。剔除后若没有正向命中（例如明确写了 canvas / H3 生成路线），
 * 返回 undefined，时长策略走生成路线。
 */
export function parseRenderRoute(raw: unknown): RenderRoute | undefined {
  if (typeof raw !== 'string') return undefined
  const text = stripNegatedRouteText(raw.trim().toLowerCase())
  if (text.trim() === '') return undefined
  if (text.includes('mixed') || text.includes('混排') || text.includes('混合')) return 'mixed'
  if (text.includes('web-native') || text.includes('web_native') || text.includes('webnative')
    || text.includes('web 原生') || text.includes('逐镜 html') || text.includes('逐镜html')) {
    return 'web-native'
  }
  if (text.includes('remotion')) return 'remotion'
  // 生成路线（H3 / AI 视频 / canvas）。必须排在上面三条之后：混排/代码路线里
  // 常同时出现「不用 H3」「非生成」等词，先认代码路线才不会被误锁成生成路线。
  if (text.includes('canvas') || text.includes('h3')
    || text.includes('生成路线') || text.includes('图生视频') || text.includes('文生视频')
    || text.includes('ai 视频') || text.includes('ai视频') || text.includes('视频生成')
    || text.includes('生成视频')) {
    return 'canvas'
  }
  return undefined
}

/**
 * 从 `confirm_intent_card` 的入参里取路线：显式参数优先，其次 `fields` 里 key 为 `route`
 * 的那一项（模型不一定知道有显式参数，但它一定会填意图卡字段）。
 */
export function intentRouteOfArgs(args: unknown): RenderRoute | undefined {
  const a = (args ?? {}) as { route?: unknown; fields?: unknown }
  const explicit = parseRenderRoute(a.route)
  if (explicit !== undefined) return explicit
  if (typeof a.fields !== 'string') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(a.fields)
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed)) return undefined
  for (const field of parsed as { key?: unknown; value?: unknown }[]) {
    if (typeof field?.key === 'string' && field.key.trim().toLowerCase() === 'route') {
      return parseRenderRoute(field.value)
    }
  }
  return undefined
}
