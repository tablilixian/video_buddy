/**
 * CV-492 批 2 · 意图映射表（叙事意图 → 受控标签集合）。
 *
 * ## 它是什么（设计文档 §3.3 判据 2·b，P3 拍板 B）
 *
 * 人工维护的**静态数据**：用户口诉的叙事意图（「系统一台台亮起来」）→
 * `CARD_TAG_VOCAB` 受控标签集合（标签交集判据的入口）。它是**可回归测试**的
 * 静态数据，不是模型临场发挥 —— 模型只负责把用户的话对到表里的意图条目
 * （`list_cards({ keyword })`），标签交集交给机器。
 *
 * ## 治理三件（G2 扩展，批 2 落地）
 *
 * 1. **值域校验**：`validateIntentMap()` 在模块加载期执行 —— 右值越
 *    `CARD_TAG_VOCAB` 即 `CS-DEV-ERR`（映射表是判据 2 的可信度地基，表腐化 =
 *    判据瞎）。
 * 2. **回归测试**：`tests/list-cards-gate.test.mjs` 固定意图 → 期望标签集合，
 *    防改表时静默改变判据行为。
 * 3. **漂移范式**：条目变更必须连同回归断言一起改（同 card-catalog-drift 纪律）。
 */
import { throwError } from '../error-system.js'
import { CARD_TAG_VOCAB, type CardTag } from './recipe-cards.js'

export const INTENT_MAP: Readonly<Record<string, readonly CardTag[]>> = {
  '系统一台台亮起来': ['开场', '系统上电', '群体'],
  '系统上电': ['开场', '系统上电', '群体'],
  '建立系统规模感': ['开场', '群体', '产品亮相'],
  '突出单个产品': ['单主体', '产品亮相'],
  '讲数据指标': ['数据网格', '强调'],
  '增长趋势': ['时间线', '图表'],
  '类目分布对比': ['图表', '对比'],
  '前后对比': ['对比'],
  '多事项并列清单': ['流程', '界面截图'],
  '步骤流程演示': ['流程', '交互演示'],
  '界面导览逐处讲解': ['界面截图', '交互演示', '覆盖范围'],
  '强调界面某处细节': ['界面截图', '强调'],
  '节奏快切蒙太奇': ['节奏拍', '转场'],
  '收尾落版品牌定格': ['收尾', '品牌落版'],
  '关键词条金句': ['文字', '强调'],
  '团队合影多人': ['群体', '收尾'],
  '历程时间线回顾': ['时间线', '覆盖范围'],
  // CV-498：演示原语 / 类比分屏的口诉意图（判据 2 的入口词。缺了这些词，
  // 用户说「演示一下波动」就命中不了 DEM2 —— 映射表是检索可信度的地基）。
  '物理演示': ['图形', '流程'],
  '波动传播': ['图形', '流程'],
  '粒子聚散': ['图形', '强调'],
  '左右对比': ['对比', '图形'],
  '类比说明': ['对比', '流程'],
}

const VOCAB_SET: ReadonlySet<string> = new Set(CARD_TAG_VOCAB)

/** 治理 1：值域校验（模块加载期执行，见文件尾）。返回冲突列表（测试可直接调）。 */
export function intentMapVocabularyConflicts(): string[] {
  const conflicts: string[] = []
  for (const [intent, tags] of Object.entries(INTENT_MAP)) {
    for (const tag of tags) {
      if (!VOCAB_SET.has(tag)) conflicts.push(`${intent} → ${tag}`)
    }
    if (tags.length === 0) conflicts.push(`${intent} →（空标签集合）`)
  }
  return conflicts
}

/** 治理 2 的查询入口：keyword 精确/包含命中映射表 → 合成标签集合。 */
export function intentTagsFor(keyword: string): readonly CardTag[] {
  if (INTENT_MAP[keyword] !== undefined) return INTENT_MAP[keyword]
  const hits = Object.entries(INTENT_MAP)
    .filter(([intent]) => keyword.includes(intent) || intent.includes(keyword))
    .flatMap(([, tags]) => tags)
  return [...new Set(hits)]
}

const conflicts = intentMapVocabularyConflicts()
if (conflicts.length > 0) {
  throwError('CS-DEV-ERR', {
    detail: `card-intent-map: 映射表右值越受控词表 —— ${conflicts.join('；')}（词表见 CARD_TAG_VOCAB）`,
  })
}
