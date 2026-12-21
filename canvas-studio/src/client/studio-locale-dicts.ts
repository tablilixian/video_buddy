/**
 * Canvas Studio 自有文案字典（`studio.common` namespace，中英双语）。
 *
 * 为什么新建字典而不是把文案塞进 `brand-copy.ts`：
 * - `brand-copy.ts` 是品牌语气资产（主名 / tagline / 定位），含产品拍板注释，
 *   是**单一中文真值**，不宜被翻译键挤占；本字典只放真正需要随语言切换的
 *   界面文案，两者职责分离。
 * - upstream `@deepseek-ai/dsh-client-locale` 的 `LocaleRuntime` 只认
 *   「namespace → 扁平 key→模板串」字典；按它的纪律，`zh` 是 key 集合的
 *   唯一真值（仓库中文优先），`en` 用 Record 锁死与 zh 完全一致的 key 集
 *   —— 缺一个或不多一个 key 都是编译错误。
 * - 模板串用 `{name}` 占位（如 `greeting`），由 `t(key, params)` 注入，
 *   中英语序差异交给各自的模板，不在 JSX 里拼字符串。
 *
 * 注册点见 `studio-locale.ts` 的 `installStudioLocale()`。
 */

/** 中文真值：key 集合的唯一来源。 */
export const zh = {
  /** 未登录 / 未配置账号体系时首屏问候的中性称呼。 */
  greet: '创作者',
  /** 首屏问候整句；{name} = 真名或中性称呼，{welcome} = welcome 文案。 */
  greeting: '你好，{name}，{welcome}。',
  /** welcome 短句（问候句内嵌 + 创作台引导复用）。 */
  welcome: '从一句话创意开始',
  /** tagline 行；{tagline} = 该语言的品牌 tagline（来自 brand-copy）。 */
  tagline: '{tagline}',
  /** 首屏「资产库」入口按钮。 */
  library: '资产库',
  /** 品牌副标题（英文界面隐藏该标签，留主名即可）。 */
  brandNameZh: 'AI 视频工作台',
  /** 首屏主标题（把灵感，拍成片）：前半句。 */
  heroTitleLead: '把灵感，',
  /** 首屏主标题：渐变强调的后半句。 */
  heroTitleGrad: '拍成片',
  /** 首屏副文案。 */
  heroSub: '一句话生成分镜、角色、场景与成片 — 导演、摄影、剪辑，交给 VideoBuddy Agent。',
} as const

/** 本 namespace 的字典 key 联合；供 `LocaleNamespaceMap` 合并使用。 */
export type StudioCommonKey = keyof typeof zh

/** 英文版：Record 强制与 zh 的 key 集合逐一对应。 */
export const en: Record<StudioCommonKey, string> = {
  greet: 'creator',
  greeting: 'Hello, {name} — {welcome}',
  welcome: 'start with a single idea',
  tagline: '{tagline}',
  library: 'Asset library',
  brandNameZh: '',
  heroTitleLead: 'Turn inspiration into ',
  heroTitleGrad: 'a finished film',
  heroSub: 'One line in — storyboard, characters, scenes and a finished cut out. Direction, cinematography and editing go to VideoBuddy Agent.',
}
