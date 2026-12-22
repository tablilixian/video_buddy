/**
 * 意图卡体裁（genre）解析与归一化（2026-12-22）。
 *
 * 单处定义，两处消费：
 * - `skill-gate.ts` 的门禁（`write_storyboard` 前校验体裁壳是否已加载）；
 * - `host-tools.ts` 的 `confirm_intent_card` 回执（点名必须加载的体裁壳与槽位 skill）。
 *
 * 取值集合见 {@link SkillGenre}：六大体裁（各有一个 `*-format-director` 壳）+ 风格链 / 无体裁。
 */

/** 六大体裁壳 + 风格链 / 无体裁。 */
export type SkillGenre = 'product' | 'brand' | 'social' | 'explainer' | 'dataviz' | 'drama' | 'style' | 'none'

/** 意图卡可选 `genre` 值（提示词与校验用）。 */
export const GENRE_OPTIONS: readonly SkillGenre[] = ['product', 'brand', 'social', 'explainer', 'dataviz', 'drama', 'style', 'none']

/** 把 `genre` 参数 / 意图卡字段值归一化到 {@link SkillGenre}；认不出返回 undefined。 */
export function normalizeGenre(raw: unknown): SkillGenre | undefined {
  if (typeof raw !== 'string') return undefined
  const value = raw.trim().toLowerCase()
  if (value === '') return undefined
  if (value === 'none' || value.includes('无体裁') || value === 'other' || value.includes('无 ')) return 'none'
  if (value === 'style' || value.includes('风格链')) return 'style'
  // 更具体的词优先（数据可视化先于数据、社媒广告先于广告）。
  // 具体体裁名词先于「讲解」（「产品讲解」应判 product，而不是被「讲解」抢成 explainer）。
  const table: readonly [SkillGenre, readonly string[]][] = [
    ['dataviz', ['dataviz', 'data-viz', '数据可视化', '图表讲解']],
    ['product', ['product', '产品']],
    ['brand', ['brand', '品牌']],
    ['social', ['social', '社媒', '社交媒体']],
    ['drama', ['drama', '短剧', '漫剧']],
    ['explainer', ['explainer', '科普', '讲解', '知识视频', '知识型']],
  ]
  for (const [genre, keys] of table) {
    if (keys.some((key) => value === key || value.includes(key))) return genre
  }
  return undefined
}

/** 从意图卡 `fields`（JSON 字符串或数组）里找体裁字段并归一化。 */
export function intentGenreOfFields(fields: unknown): SkillGenre | undefined {
  let parsed: unknown = fields
  if (typeof fields === 'string') {
    try {
      parsed = JSON.parse(fields)
    } catch {
      return undefined
    }
  }
  if (!Array.isArray(parsed)) return undefined
  for (const raw of parsed) {
    if (typeof raw !== 'object' || raw === null) continue
    const field = raw as { key?: unknown; label?: unknown; value?: unknown }
    const key = typeof field.key === 'string' ? field.key.trim() : ''
    const label = typeof field.label === 'string' ? field.label.trim() : ''
    if (/^(genre|form)$/i.test(key) || label.includes('体裁')) {
      const genre = normalizeGenre(field.value)
      if (genre !== undefined) return genre
    }
  }
  return undefined
}

/**
 * 从 `confirm_intent_card` 参数读体裁：显式 `genre` 参数优先，其次意图卡字段。
 */
export function intentGenreOfArgs(args: unknown): SkillGenre | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const record = args as { genre?: unknown; fields?: unknown }
  const explicit = normalizeGenre(record.genre)
  if (explicit !== undefined) return explicit
  return intentGenreOfFields(record.fields)
}
