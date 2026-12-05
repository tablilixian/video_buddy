/**
 * 渲染路线裁决（§2.4）的唯一事实源 —— CV-500 真机回灌。
 *
 * 为什么单独一层：判据原来有三份散文副本，互相打架，真机会话直接走错路
 * （2026-12-02 session-9003dd38：60 次工具调用 **0 次** `web_*`，整支片被
 * `clarification.md` 入口分流 #6 锁成 `code-driven-explainer`）：
 *
 * 1. `clarification.md` #6（CV-319）把「代码动效 / 字卡 / 落版 / 图表」整包判给
 *    模板档（Remotion），且写在最上游、先执行；
 * 2. `intent-card.md` 裁决行（T-32）反过来把这些画面判给 web-native，但它在下游，
 *    永远读不到；
 * 3. 工具描述（T-32）又加了两条反推力：「模板/卡有 ✅ 就走 `render_composition`」
 *    （`list_*` 几乎恒有 ✅ ⇒ web-native 不可达）与「同一支片不要两条路线混拼」
 *    （直接判掉 §2.3 的逐镜混排与 T-36 验收）。
 *
 * 解法与 `model-route.ts` 同构：判据写成**结构化的表**（{@link SHOT_ROUTE_RULES}），
 * 模型可读的散文由 {@link WEB_ROUTE_SUMMARY} 生成，工具描述只许插值、
 * 不许各写一份；`tests/web-native-routing.test.mjs` 断言「描述层插值了本串」
 * 且「skill 分册的表格与本表同口径」——两边改一边就红。
 *
 * 注意本表按**镜**判（不是按片）：同片允许混排，见 {@link MIX_RULE}。
 */

/** 两条产出路线：一个工具名只对一条路线，模型不必先猜参数归谁。 */
export type RenderRoute = 'web-native' | 'remotion'

export interface ShotRouteRule {
  /** 稳定 id，供测试与文档对账。 */
  readonly id: string
  /** 画面特征的人话（会进描述层与分册）。 */
  readonly label: string
  readonly route: RenderRoute
  /** 需求词信号：自查与测试用，不是运行时判据（判据仍是模型读懂 label）。 */
  readonly signals: readonly string[]
}

/**
 * §2.4 判据表（顺序即优先级：视觉风格优先于数据讲解，因为「观感优先」是
 * 用户显式声明，能压过题材默认）。
 */
export const SHOT_ROUTE_RULES: readonly ShotRouteRule[] = [
  {
    id: 'visual-style',
    route: 'web-native',
    label: '视觉风格复杂（渐变 / 光效粒子 / 混合模式 / 复杂排版 / 大字标题动效 / 人物动画）、要复刻已有网页、或用户声明观感优先',
    signals: ['渐变', '光效', '粒子', '混合模式', '复刻网页', '观感', '氛围', '大字标题', '复杂排版'],
  },
  {
    id: 'data-explain',
    route: 'remotion',
    label: '数据 / 图表 / 流程讲解，数字必须精确、字幕要可读、音频编排密集',
    signals: ['数据', '图表', '数字精确', '讲解', '字幕'],
  },
  {
    id: 'data-versioning',
    route: 'web-native',
    label: '一镜多语言 / 多数据版本反复重出',
    signals: ['多语言', '多版本', '数据版本', '版本反复', '重出', '译文'],
  },
  {
    id: 'template-slot',
    route: 'remotion',
    label: '模板 / 配方 / 卡恰好 1✅（只对数据讲解类镜生效，视觉风格镜不因模板命中改道）',
    signals: ['模板', '配方', '卡'],
  },
  {
    id: 'transition-audio',
    route: 'remotion',
    label: '要转场编排 / 多轨叠加 / 帧级音画对齐',
    signals: ['转场', '多轨', '帧级'],
  },
]

/**
 * 混排纪律（§2.3 / 【v6】 / 决策 D=A）：同片逐镜路由是允许的，硬边界只有三条。
 * `web_render_timeline` 的画面轨只做 `concat -c copy`（音轨与响度在它自己的 mux 阶段加），
 * 所以只接**纯 web-native** 片；混排成片由拼装层统一拼，转场不归镜内。
 */
export const MIX_RULE =
  '**混排（§2.3）**：同片允许逐镜混排，硬边界 = 同 fps + 同画幅 + 硬切（跨 fps / 跨画幅会拒跑，不隐式重采样）；'
  + 'web-native 镜 mp4 经 `attach_canvas_asset` 带 `shotRefs` 入分镜托盘，成片由拼装层统一拼'
  + '（`compose_video` / manifest video 轨）；`web_render_timeline` 只接**纯 web-native** 片。'
  + '转场不归镜内（决策 D=A）：两路镜各出硬切 mp4，xfade 另立 CV。'

/**
 * 按需求特征词判单镜路线。**判据本身仍是 label 的语义**（模型读）；
 * 本函数只用于两件事：① 描述层/分册的散文生成；② 测试把「判据是否自洽」变成可断言的行为
 * （视觉镜必须判 web-native，模板命中不得把视觉镜改道）。
 *
 * 计分规则：命中信号多者胜；平局取表内更靠前者（`visual-style` 在首，显式观感优先）。
 */
export function routeOfFeatures(features: readonly string[]): { route: RenderRoute; ruleId: string } {
  const joined = features.join(' ')
  let best: { route: RenderRoute; ruleId: string } = {
    route: SHOT_ROUTE_RULES[0]!.route,
    ruleId: SHOT_ROUTE_RULES[0]!.id,
  }
  let bestScore = 0
  for (const rule of SHOT_ROUTE_RULES) {
    const score = rule.signals.filter((signal) => joined.includes(signal)).length
    if (score > bestScore) {
      bestScore = score
      best = { route: rule.route, ruleId: rule.id }
    }
  }
  return best
}

/**
 * 工具描述层的路线摘要（`web_write_shot_html` / `web_render_shot` / `web_render_timeline`
 * 三处插值，测试断言 ≥2 处）。散文由 {@link SHOT_ROUTE_RULES} 生成 —— 改表即改文案，
 * 不会再出现「描述层与分册各说各话」。
 */
export const WEB_ROUTE_SUMMARY =
  '【渲染路线 §2.4 · 按**镜**判，不按整片判】'
  + '① 视觉风格复杂（渐变 / 光效粒子 / 混合模式 / 复杂排版 / 大字标题动效 / 人物动画）、'
  + '要复刻已有网页、或用户声明观感优先 → **web-native**（`web_write_shot_html` + `web_render_shot`）；'
  + '② 数据 / 图表 / 流程讲解、数字必须精确、字幕要可读、多轨音频编排 → **Remotion**（`render_composition`）；'
  + '③ 一镜多语言 / 多数据版本反复重出 → **web-native**（改 `dataJson` 重渲，HTML 不动）；'
  + '④ 模板 / 配方 / 卡命中（`list_*` 有 ✅）**只对数据讲解类镜生效**——视觉风格镜不因模板有 ✅ 改道，'
  + '也不许用「已经有模板」为由把观感优先的镜拽回 Remotion。'
  + MIX_RULE
