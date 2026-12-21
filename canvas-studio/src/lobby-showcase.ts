/**
 * 2026-12-21 首页改版 · 可维护内容清单（推荐案例 / 今日灵感 / 技能分组 / 官方活动）。
 *
 * 单一事实源：组件只读本模块，不散落硬编码文案。所有中文条目都带英文对照
 * （`*Zh` / `*En`），按 `getStudioLocaleSnapshot().active` 二选一，不经过
 * `studio.ui` 字典 —— 这些是**内容数据**（案例标题、灵感提示词），不是界面
 * 固定文案，允许独立增删。
 *
 * 真实性约束：
 * - 推荐案例全部来自仓库内已有的官方技能演示素材（`assets/style-demos/*.gif`
 *   与其首帧封面 `poster-*.gif`），角标一律标「官方示例」，不伪造播放量/作者/时长；
 * - 「官方活动」当前没有真实后端内容（`LOBBY_SHOWCASE_EVENTS` 为空 ⇒ 组件不渲染
 *   活动 Tab），等后端接通再往这里补条目即可；
 * - 「今日灵感」是本地可维护的示例提示词（填入输入框后用户可自由改写），不是
 *   伪造的运营数据。
 */

/** 首页技能网格的五个业务分组（对应筛选 chips）。 */
export type LobbySkillGroupId = 'marketing' | 'animation' | 'game' | 'knowledge' | 'style'

/** chips 顺序：全部 + 五个分组。 */
export const LOBBY_SKILL_GROUP_FILTERS = ['all', 'marketing', 'animation', 'game', 'knowledge', 'style'] as const
export type LobbySkillGroupFilter = (typeof LOBBY_SKILL_GROUP_FILTERS)[number]

/** chips 文案的 studio.ui 字典 key。 */
export const LOBBY_SKILL_GROUP_KEYS = {
  all: 'skillGroupAll',
  marketing: 'skillGroupMarketing',
  animation: 'skillGroupAnimation',
  game: 'skillGroupGame',
  knowledge: 'skillGroupKnowledge',
  style: 'skillGroupStyle',
} as const satisfies Readonly<Record<LobbySkillGroupFilter, string>>

/** 技能名 → 业务分组（显式映射优先；未登记的技能按 skill-catalog 的 category 兜底）。 */
const GROUP_BY_SKILL: Readonly<Record<string, LobbySkillGroupId>> = {
  'brand-promo-video-generator': 'marketing',
  'minimalist-product-ad-generator': 'marketing',
  '3d-animation-short-generator': 'animation',
  'co-op-game-intro-generator': 'game',
  'papercraft-stop-motion-explainer': 'knowledge',
  'paper-collage-explainer-generator': 'knowledge',
  'handdrawn-live-video-generator': 'style',
  'music-video-subtitle-generator': 'style',
  'direct-street-interview-video': 'style',
  'stage-startle-to-truce-encounter': 'style',
  'action-scene-director': 'style',
  'viral-remake': 'style',
}

export function lobbySkillGroupOf(name: string, category?: string): LobbySkillGroupId {
  const mapped = GROUP_BY_SKILL[name]
  if (mapped !== undefined) return mapped
  if (category === 'marketing') return 'marketing'
  if (category === 'audio') return 'style'
  return 'style'
}

/** 今日灵感 chip（4 条）：点击把 prompt 填进首页输入框并聚焦。 */
export interface LobbyInspiration {
  id: string
  labelZh: string
  labelEn: string
  promptZh: string
  promptEn: string
}

export const LOBBY_INSPIRATIONS: readonly LobbyInspiration[] = [
  {
    id: 'cyberpunk-rain',
    labelZh: '赛博朋克雨夜预告片',
    labelEn: 'Cyberpunk rainy-night teaser',
    promptZh: '制作一条 15 秒赛博朋克概念预告：雨夜霓虹巷子里，一个穿风衣的人回头看向镜头，电影感运镜，冷色调。',
    promptEn: 'Make a 15-second cyberpunk concept teaser: in a rainy neon alley, a figure in a trench coat turns to look at the camera, cinematic camera moves, cool palette.',
  },
  {
    id: 'earbud-ad',
    labelZh: '新品耳机 15s 广告',
    labelEn: '15s earbud launch ad',
    promptZh: '制作一条 15 秒耳机广告：极简高级感，微距特写，光影流动，结尾出现品牌 logo。',
    promptEn: 'Make a 15-second earbud ad: minimalist premium look, macro close-ups, flowing light, brand logo at the end.',
  },
  {
    id: 'cozy-3d-animation',
    labelZh: '治愈系 3D 动画短片',
    labelEn: 'Cozy 3D animated short',
    promptZh: '制作一条治愈系 3D 动画短片：小女孩和毛绒怪兽在游乐园冒险，角色保持一致，皮克斯风格。',
    promptEn: 'Make a cozy 3D animated short: a little girl and a plush monster explore an amusement park, consistent characters, Pixar-style look.',
  },
  {
    id: 'coop-game-intro',
    labelZh: '双人合作游戏开场',
    labelEn: 'Co-op game intro',
    promptZh: '制作双人合作游戏的开场动画：两名赛博朋克角色背靠背迎战，霓虹城市夜景，高燃运镜与卡点转场。',
    promptEn: 'Make a co-op game opening animation: two cyberpunk heroes stand back to back facing enemies, neon city at night, high-energy moves and beat-matched transitions.',
  },
]

/**
 * 推荐案例：全部对应仓库内已有的官方技能演示（style-demos）。`skillName` 对应
 * `src/skill-catalog.ts` 的注册名（「用同款技能」据此激活真实技能）；`prompt*`
 * 是「以此为参考创作」填进输入框的参考提示词。
 */
export interface LobbyCase {
  id: string
  skillName: string
  titleZh: string
  titleEn: string
  styleZh: string
  styleEn: string
  modelLabel: string
  /** 动态演示 GIF（assets/style-demos/<demo>）。 */
  demo: string
  /** 首帧静态封面（assets/style-demos/<poster>，单帧 GIF，体积小）。 */
  poster: string
  promptZh: string
  promptEn: string
}

export const LOBBY_CASES: readonly LobbyCase[] = [
  {
    id: 'brand-promo',
    skillName: 'brand-promo-video-generator',
    titleZh: '品牌宣传片',
    titleEn: 'Brand promo film',
    styleZh: '品牌营销',
    styleEn: 'Marketing',
    modelLabel: 'H3',
    demo: 'brand-promo-video-generator.gif',
    poster: 'poster-brand-promo-video-generator.gif',
    promptZh: '为我的品牌制作一条 30 秒宣传片：突出新品卖点，电影感运镜，节奏明快，结尾带品牌 logo 和行动号召。',
    promptEn: 'Make a 30-second brand promo: highlight the new product’s selling points, cinematic camera moves, brisk pacing, ending with brand logo and call to action.',
  },
  {
    id: 'minimal-product-ad',
    skillName: 'minimalist-product-ad-generator',
    titleZh: '极简产品广告',
    titleEn: 'Minimalist product ad',
    styleZh: '品牌营销',
    styleEn: 'Marketing',
    modelLabel: 'H3',
    demo: 'minimalist-product-ad-generator.gif',
    poster: 'poster-minimalist-product-ad-generator.gif',
    promptZh: '用这张产品图制作一条 15 秒极简产品广告：纯色背景、柔和光影、微距特写，高级感分镜。',
    promptEn: 'Use this product shot to make a 15-second minimalist product ad: plain backdrop, soft light, macro close-ups, premium storyboard.',
  },
  {
    id: '3d-animation-short',
    skillName: '3d-animation-short-generator',
    titleZh: '3D 动画短片',
    titleEn: '3D animated short',
    styleZh: '动画',
    styleEn: 'Animation',
    modelLabel: 'H3',
    demo: '3d-animation-short-generator.gif',
    poster: 'poster-3d-animation-short-generator.gif',
    promptZh: '制作一条 30 秒 3D 动画短片：一个小女孩和毛绒怪兽在游乐园冒险，角色保持一致，皮克斯风格。',
    promptEn: 'Make a 30-second 3D animated short: a little girl and a plush monster explore an amusement park, consistent characters, Pixar-style look.',
  },
  {
    id: 'coop-game-intro',
    skillName: 'co-op-game-intro-generator',
    titleZh: '双人游戏开场',
    titleEn: 'Co-op game intro',
    styleZh: '游戏',
    styleEn: 'Games',
    modelLabel: 'H3',
    demo: 'co-op-game-intro-generator.gif',
    poster: 'poster-co-op-game-intro-generator.gif',
    promptZh: '制作双人合作游戏的开场动画：两名赛博朋克角色背靠背迎战，霓虹城市夜景，高燃运镜与卡点转场。',
    promptEn: 'Make a co-op game opening animation: two cyberpunk heroes stand back to back facing enemies, neon city at night, high-energy moves and beat-matched transitions.',
  },
  {
    id: 'handdrawn-live',
    skillName: 'handdrawn-live-video-generator',
    titleZh: '手绘发光动画',
    titleEn: 'Hand-drawn glow animation',
    styleZh: '风格实验',
    styleEn: 'Style lab',
    modelLabel: 'H3',
    demo: 'handdrawn-live-video-generator.gif',
    poster: 'poster-handdrawn-live-video-generator.gif',
    promptZh: '制作一条手绘发光动画：手绘线稿在城市夜景中逐帧亮起，与真实街景融合，梦幻氛围。',
    promptEn: 'Make a hand-drawn glow animation: sketch lines light up frame by frame over a city night scene, blending into real streets, dreamy mood.',
  },
  {
    id: 'papercraft-explainer',
    skillName: 'papercraft-stop-motion-explainer',
    titleZh: '纸艺定格科普',
    titleEn: 'Papercraft stop-motion explainer',
    styleZh: '知识科普',
    styleEn: 'Knowledge',
    modelLabel: 'H3',
    demo: 'papercraft-stop-motion-explainer.gif',
    poster: 'poster-papercraft-stop-motion-explainer.gif',
    promptZh: '制作一条纸艺定格风格科普短片：解释「为什么天空是蓝色的」，轻松有趣，适合短视频平台。',
    promptEn: 'Make a papercraft stop-motion explainer short: explain “why the sky is blue”, light and fun, suited to short-video platforms.',
  },
]

/** 官方活动：后端未接通前保持空表（组件据此隐藏「官方活动」Tab，不造假活动）。 */
export interface LobbyEvent {
  id: string
  tagZh: string
  tagEn: string
  titleZh: string
  titleEn: string
  descZh: string
  descEn: string
  href: string
}

export const LOBBY_EVENTS: readonly LobbyEvent[] = []

/**
 * 演示 GIF → 首帧静态封面（assets/style-demos/poster-*.gif）。
 * 只有从官方演示 GIF 抽过首帧的技能才有封面；没有的返回 null（卡片回退渐变底）。
 */
const POSTER_BY_DEMO: Readonly<Record<string, string>> = {
  'brand-promo-video-generator.gif': 'poster-brand-promo-video-generator.gif',
  'minimalist-product-ad-generator.gif': 'poster-minimalist-product-ad-generator.gif',
  '3d-animation-short-generator.gif': 'poster-3d-animation-short-generator.gif',
  'co-op-game-intro-generator.gif': 'poster-co-op-game-intro-generator.gif',
  'handdrawn-live-video-generator.gif': 'poster-handdrawn-live-video-generator.gif',
  'music-video-subtitle-generator.gif': 'poster-music-video-subtitle-generator.gif',
  'papercraft-stop-motion-explainer.gif': 'poster-papercraft-stop-motion-explainer.gif',
  'paper-collage-explainer-generator.gif': 'poster-paper-collage-explainer-generator.gif',
}

export function posterOfDemo(demo: string | undefined): string | null {
  if (demo === undefined) return null
  return POSTER_BY_DEMO[demo] ?? null
}
