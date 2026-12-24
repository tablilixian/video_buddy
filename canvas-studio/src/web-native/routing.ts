/**
 * web-native 路线的渲染口径（2026-12-24 B1 修订，原 §2.4 路线裁决的简化版）。
 *
 * 背景：Remotion 已退出新任务主路径（能力保留，仅 legacy 开关下可用）。
 * 因此 web-native 路线内不再存在「逐镜判给 Remotion」的分支：代码路线的每一镜都由
 * 逐镜 HTML 出片；需要生成镜头时，在意图卡把整片路线切到 `mixed`，由阶段流程按镜混排。
 *
 * 仍然保留结构化表 + 描述层插值，防止工具描述与分册各写一套口径。
 */

/** web-native 路线内部的镜头出口（Remotion 已退出主路径，不再作为路线分支）。 */
export type RenderRoute = 'web-native'

export interface ShotRouteRule {
  /** 稳定 id，供测试与文档对账。 */
  readonly id: string
  /** 画面特征的人话（会进描述层与分册）。 */
  readonly label: string
  readonly route: RenderRoute
  /** 需求词信号：自查与测试用，不是运行时判据（判据仍是模型读懂 label）。 */
  readonly signals: readonly string[]
}

/** web-native 路线下的画面处理建议（顺序即描述优先级）。 */
export const SHOT_ROUTE_RULES: readonly ShotRouteRule[] = [
  {
    id: 'visual-style',
    route: 'web-native',
    label: '视觉风格复杂（渐变 / 光效粒子 / 混合模式 / 复杂排版 / 大字标题动效 / 人物动画）、要复刻已有网页、或用户声明观感优先',
    signals: ['渐变', '光效', '粒子', '混合模式', '复刻网页', '观感', '氛围', '大字标题', '复杂排版'],
  },
  {
    id: 'data-explain',
    route: 'web-native',
    label: '数据 / 图表 / 流程讲解、数字必须精确、字幕要可读、转场与多轨音频编排',
    signals: ['数据', '图表', '数字精确', '讲解', '字幕', '转场', '多轨'],
  },
  {
    id: 'data-versioning',
    route: 'web-native',
    label: '一镜多语言 / 多数据版本反复重出（改 dataJson 重渲，HTML 不动）',
    signals: ['多语言', '多版本', '数据版本', '版本反复', '重出', '译文'],
  },
]

/**
 * 混排纪律：mixed 路线允许同一支片逐镜混排（web-native HTML 镜 + canvas 生成镜），
 * 硬边界 = 同 fps + 同画幅 + 硬切（跨 fps / 跨画幅会拒跑，不隐式重采样）；
 * `web_render_timeline` 只接纯 web-native 镜，含生成镜时由拼装层按混排收口。
 */
export const MIX_RULE =
  '**混排（route=mixed）**：同片允许逐镜混排（部分镜走 web-native HTML、部分镜走 canvas 生成），'
  + '硬边界 = 同 fps + 同画幅 + 硬切（跨 fps / 跨画幅会拒跑，不隐式重采样）；'
  + 'web-native 镜 mp4 经 `attach_canvas_asset` 带 `shotRefs` 入分镜托盘，成片由拼装层统一拼；'
  + '`web_render_timeline` 只接**纯 web-native** 片。'
  + '转场不归镜内（决策 D=A）：两路镜各出硬切 mp4，xfade 另立 CV。'

/**
 * 按需求特征词判单镜处理方式。Remotion 退出后，web-native 路线下所有镜都走 web-native。
 * 保留函数供描述层/分册/测试对账。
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
 * 三处插值，测试断言 ≥2 处）。散文由 {@link SHOT_ROUTE_RULES} 生成 —— 改表即改文案。
 */
export const WEB_ROUTE_SUMMARY =
  '【渲染路线 · web-native 路线逐镜 HTML】'
  + '① 视觉风格复杂（渐变 / 光效粒子 / 混合模式 / 复杂排版 / 大字标题动效 / 人物动画）、'
  + '要复刻已有网页、或用户声明观感优先 → **web-native**（`web_write_shot_html` + `web_render_shot`）；'
  + '② 数据 / 图表 / 流程讲解、数字必须精确、字幕要可读、转场与多轨音频编排 → 同样用 **web-native** 逐镜 HTML（`data-bind` / `dataJson` 精确排版）；'
  + '③ 一镜多语言 / 多数据版本反复重出 → **web-native**（改 `dataJson` 重渲，HTML 不动）；'
  + '④ 需要混入生成镜头时走意图卡 `route: "mixed"` 逐镜混排。'
  + MIX_RULE
