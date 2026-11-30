/**
 * CV-492 批 2 · 卡检索工具组：`list_cards`（只读）—— 五层卡资产 L2 判据层。
 *
 * 为什么要有它：模板档 / 配方档都有机器五判据（`list_templates` / `list_recipes`），
 * 唯独**单镜头选卡**（自由编排档）此前靠 agent 整读 `card-catalog.generated.md`
 * 靠卡名猜 —— session 2a475a33 的「53 分钟零产物、14 次 bash 枚举卡」就是这个缺口
 * 的病发实录。本工具把选卡从「翻文档」变成「查接口」。
 *
 * 卡级五判据（设计文档 §3.3）：素材 / 意图 / 能量 / 时长 / 互斥，逐条 ✅/❌/—，
 * 裁决口径沿用铁律：**0✅ 不选（落自由编排并告知）/ 1✅ 自主选 / ≥2✅ 列给用户**。
 *
 * 意图判据的纪律（设计文档 §3.3 拍板 P3-B）：机器只做**标签交集 + 人工映射表**
 * （`card-intent-map.ts`，右值受控词表校验）；模型只在 ≥2✅ 终选时参与并记录依据。
 *
 * 降级链冷启动：模板档 / 配方档 0✅ 落自由编排时，把上一档已判定的主题标签与
 * 已固化卡号带给 `themeTags` / `usedCards` —— 降级不是重来，意图上下文跟着走。
 *
 * 输出是文本清单（同 list_templates 口径）：✅/❌ 贴着卡显示，模型不用自己推理。
 */
import { readFileSync } from 'node:fs'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { renderTextResult } from './tool-result-text.js'
import {
  getCard,
  registeredCardIds,
  cardCategoryOf,
  CARD_TAG_VOCAB,
  type CardDefinition,
} from './remotion/recipe-cards-all.js'
import { intentTagsFor } from './remotion/card-intent-map.js'
import { specLeadCards } from './remotion/content-spec.js'

/** 能量档序（判据 3 的距离计算；差 ≤1 档带注通过，差 >1 档 ❌）。 */
// CV-496：导出给 list_recipes 的判据 4 能量匹配共用（单一事实源，list_cards 判据 3 同款序）。
export const ENERGY_ORDER = ['低', '中低', '中', '中高', '高'] as const

export interface CardQuery {
  /** 期望叙事能量档（判据 3）；缺省不参与判定。 */
  energy?: string
  /** 预估段长（秒，判据 4）；缺省不参与判定。 */
  durationSeconds?: number
  /** 手上素材槽名（判据 1：卡 required 槽必须都在其中）。 */
  availableSlots?: readonly string[]
  /** 全片已用卡号（判据 5 互斥：同 id ❌，同类目带注）。 */
  usedCards?: readonly string[]
}

export interface CardCheck {
  readonly mark: '✅' | '❌' | '—'
  readonly line: string
}

const clampEnergyIndex = (level: string): number => {
  const index = (ENERGY_ORDER as readonly string[]).indexOf(level)
  return index < 0 ? ENERGY_ORDER.indexOf('中') : index
}

/** 卡在能量曲线上的档位（多段卡取首档 —— 判据比的是「起手强度」）。 */
export function cardEnergyLevel(card: CardDefinition): string {
  const level = Array.isArray(card.energy) ? card.energy[0] : card.energy
  return level ?? '中'
}

/**
 * 卡级五判据（纯函数，反向变异的靶子）。
 * `intentHit` = themeTags 与卡 tags 的交集数（判据 2 的命中证据）。
 */
export function gateCard(
  card: CardDefinition,
  query: CardQuery,
  themeTags: readonly string[],
): { checks: CardCheck[]; pass: boolean; intentHit: number } {
  const checks: CardCheck[] = []

  // 1 · 素材：required 槽缺失 → ❌（换卡/问）；可缺省槽缺失 → ✅ 带降级注（RQ-21：缺素材
  // 降级出片不阻断 —— 本仓 60 张卡全部可缺省，required 分支是为新卡留的机检位）。
  const requiredSlots = card.assets.filter((decl) => decl.required).map((decl) => decl.slot)
  const optionalSlots = card.assets.filter((decl) => !decl.required).map((decl) => decl.slot)
  if (query.availableSlots === undefined) {
    checks.push({ mark: '—', line: `素材：未给 availableSlots ⇒ 不判；卡需 ${String(requiredSlots.length)} 个必填槽` })
  } else {
    const missingRequired = requiredSlots.filter((slot) => !query.availableSlots?.includes(slot))
    if (missingRequired.length > 0) {
      checks.push({ mark: '❌', line: `素材：缺必填槽 ${missingRequired.map((slot) => `\`${slot}\``).join('/')} —— 没有就该换卡或停下问` })
    } else {
      const missingOptional = optionalSlots.filter((slot) => !query.availableSlots?.includes(slot))
      checks.push({
        mark: '✅',
        line: `素材：必填槽 ${requiredSlots.length === 0 ? '无（零素材）' : '全供给'}`
          + (missingOptional.length > 0 ? `；缺可缺省槽 ${missingOptional.map((slot) => `\`${slot}\``).join('/')} ⇒ 落降级版式（观感打折不阻断）` : '；可缺省槽全供给'),
      })
    }
  }

  // 2 · 意图：themeTags（可经映射表合成）∩ 卡 tags，命中 ≥1 ✅。
  const hit = themeTags.filter((tag) => card.intent.tags.includes(tag as never)).length
  checks.push({
    mark: hit > 0 ? '✅' : '❌',
    line: `意图：标签交集 ${String(hit)}（你的 [${themeTags.join('/') || '—'}] ∩ 卡 [${card.intent.tags.join('/')}]）`
      + (hit > 0 ? '' : ' —— 语义不相关，选它就是按名字猜'),
  })

  // 3 · 能量：期望档与卡首档的距离（差 ≤1 档 ✅ 带注，>1 ❌）。
  if (query.energy === undefined) {
    checks.push({ mark: '—', line: `能量：未给期望档 ⇒ 不判（卡 ${cardEnergyLevel(card)}）` })
  } else {
    const delta = Math.abs(clampEnergyIndex(query.energy) - clampEnergyIndex(cardEnergyLevel(card)))
    const ok = delta <= 1
    checks.push({
      mark: ok ? '✅' : '❌',
      line: `能量：期望 ${query.energy} vs 卡 ${cardEnergyLevel(card)}（差 ${String(delta)} 档${ok ? (delta === 0 ? '' : '，邻近档带注通过') : '，叙事强度错位'}）`,
    })
  }

  // 4 · 时长：预估段长落卡区间内（秒口径；fps 无关，编译期再换算帧）。
  if (query.durationSeconds === undefined || !Number.isFinite(query.durationSeconds) || query.durationSeconds <= 0) {
    checks.push({ mark: '—', line: `时长：未给 durationSeconds ⇒ 不判（卡 ${String(card.duration.min)}–${String(card.duration.max)}s）` })
  } else {
    const { min, max } = card.duration
    const seconds = query.durationSeconds
    const ok = seconds >= min && seconds <= max
    checks.push({
      mark: ok ? '✅' : '❌',
      line: `时长：预估 ${String(seconds)}s ${ok ? '∈' : '∉'} [${String(min)}, ${String(max)}]s`
        + (ok ? '' : seconds < min ? ' —— 太短，卡的节拍走不完' : ' —— 太长，卡会空转或需拆段'),
    })
  }

  // 5 · 互斥：同 id 全片只当一次主角（滚动判据，入参带 usedCards）；同类目带注。
  const used = query.usedCards ?? []
  if (used.includes(card.id)) {
    checks.push({ mark: '❌', line: `互斥：${card.id} 全片已用过（一种手法全片只当一次主角）` })
  } else {
    const sameCategory = used.filter((id) => cardCategoryOf(id) === cardCategoryOf(card.id))
    checks.push({
      mark: '✅',
      line: `互斥：${card.id} 未用过${sameCategory.length > 0 ? `；同类目已用 ${sameCategory.join('/')}（同类手法连排会腻，除非有意重复）` : ''}`,
    })
  }

  return { checks, pass: checks.every((check) => check.mark !== '❌'), intentHit: hit }
}

export function defineCardTools() {
  return [
    defineTool({
      name: 'list_cards',
      description:
        '**列出候选卡并做卡级五判据适配判定**（单镜头选卡的机器入口；模板档/配方档是 `list_templates`/`list_recipes`，'
        + '自由编排档内的单镜头选卡**先调这个，不要整读卡目录靠卡名猜**）。'
        + '五判据：素材（required 槽在不在手上）/ 意图（标签交集 + 人工映射表）/ 能量 / 时长 / 互斥（全片已用集合）。'
        + '**恰好 1 张卡通过判据**才可自主选择；0 张落自由编排原语并明确告知；≥2 张把候选（id + 一句差异）列给用户挑。'
        + '`themeTags` 从用户输入/段落意图抽取、取受控词表（工具回执里列全表）；`keyword` 可给叙事短语（如「系统上电」），'
        + '命中人工映射表会合成标签 —— 意图判据只做标签交集 + 映射表，模型只在 ≥2✅ 终选并**记录依据**。'
        + '模板/配方 0✅ 降级进自由编排时，把上一档主题标签与已固化卡号带给 `themeTags`/`usedCards`（冷启动，不从零猜）。'
        + '**每一屏/每一段选卡都要重新调本工具**并把全片已用卡号传 `usedCards`（滚动互斥）——**不要复用上一段的候选集**（第一段检索对了，第三段照样可能撞卡：工具不被调用就不判互斥）；首尾呼应等有意重复须在回复里显式声明重复意图。',
      parameters: {
        keyword: {
          type: 'string' as const,
          description: '可选：叙事短语（自由文本）。命中意图映射表（card-intent-map）时合成受控标签参与判据 2',
        },
        themeTags: {
          type: 'array' as const,
          items: { type: 'string' as const },
          description: '可选：从用户输入/段落意图抽取的受控标签（判据 2 主入口；回执列全词表）',
        },
        energy: {
          type: 'string' as const,
          description: '可选：这一拍期望的叙事能量档（低/中低/中/中高/高）—— 判据 3',
        },
        durationSeconds: {
          type: 'number' as const,
          description: '可选：预估段长（秒）—— 判据 4；秒口径与卡时长区间同单位',
        },
        usedCards: {
          type: 'array' as const,
          items: { type: 'string' as const },
          description: '可选：全片已用卡号（滚动判据 5 互斥；降级链冷启动时传配方/模板已固化的卡）',
        },
        availableSlots: {
          type: 'array' as const,
          items: { type: 'string' as const },
          description: '可选：手上素材槽名列表 —— 判据 1 会查卡 required 槽是否都有供给（缺可缺省槽会带降级注）',
        },
        specPath: {
          type: 'string' as const,
          description: '可选：正在写 spec 时传 spec JSON 的路径 —— 工具会读它，把已当段落主角的卡**自动并入 usedCards**（判据 5 兜底：忘了传 usedCards 也不漏判互斥），回执注明补入哪几张',
        },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '候选卡清单（判据逐条 ✅/❌ + 裁决结论 + 受控词表）' },
          },
        },
        render: renderTextResult,
      },
      async execute(args) {
        const a = args as {
          keyword?: unknown; themeTags?: unknown; energy?: unknown; durationSeconds?: unknown
          usedCards?: unknown; availableSlots?: unknown; specPath?: unknown
        }
        const keyword = typeof a.keyword === 'string' && a.keyword.trim() !== '' ? a.keyword.trim() : undefined
        const mapped = keyword === undefined ? [] : intentTagsFor(keyword)
        const rawTags = Array.isArray(a.themeTags)
          ? a.themeTags.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
          : []
        const themeTags = [...new Set([...rawTags, ...mapped])].filter((tag) => (CARD_TAG_VOCAB as readonly string[]).includes(tag))
        // CV-499：`specPath` 给了就读 spec **自动补齐 `usedCards`** —— 模型「整支片只查一次」
        // 是常态（真机 session-c59eaebb：全程只检索 1 次，第三段同卡当主角），指望它自己
        // 记得传全片已用集合不可靠。判据提取走 `specLeadCards`（与 spec 校验的互斥告警同源）。
        // 读失败**不抛**：本工具只读，选卡不该因为路径写错就整段卡死；回执如实说没补上。
        const declaredUsed = Array.isArray(a.usedCards)
          ? a.usedCards.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
          : []
        let autoUsed: string[] = []
        let specNote: string | undefined
        if (typeof a.specPath === 'string' && a.specPath.trim() !== '') {
          try {
            const parsed: unknown = JSON.parse(readFileSync(a.specPath.trim(), 'utf8'))
            autoUsed = [...new Set(specLeadCards(parsed).map((item) => item.card))]
            specNote = autoUsed.length > 0
              ? `specPath 已读 ⇒ 自动补入 ${String(autoUsed.length)} 张已用主角卡（${autoUsed.join(' / ')}）；判据 5 按「显式 usedCards ∪ spec 已用」判，选中后写进对应 section/unit 的 card 字段。`
              : 'specPath 已读 ⇒ spec 里还没有主角卡（新片骨架）；判据 5 只按显式 usedCards 判，选中后写进对应 section/unit 的 card 字段。'
          } catch {
            specNote = 'specPath 已给但读不出来（路径不存在 / 不是合法 JSON）—— 判据 5 只按显式 usedCards 判，**别指望它兜底**；修好路径再查一次。'
          }
        }
        const usedCardsAll = [...new Set([...declaredUsed, ...autoUsed])]
        const query: CardQuery = {
          ...(typeof a.energy === 'string' && a.energy.trim() !== '' ? { energy: a.energy.trim() } : {}),
          ...(typeof a.durationSeconds === 'number' && Number.isFinite(a.durationSeconds) && a.durationSeconds > 0
            ? { durationSeconds: a.durationSeconds }
            : {}),
          ...(Array.isArray(a.availableSlots) ? { availableSlots: a.availableSlots.filter((item): item is string => typeof item === 'string') } : {}),
          ...(usedCardsAll.length > 0 ? { usedCards: usedCardsAll } : {}),
        }
        const hasSignal = themeTags.length > 0 || Object.keys(query).length > 0

        const scored = registeredCardIds()
          .map((id) => getCard(id))
          .filter((card): card is CardDefinition => card !== undefined)
          .map((card) => ({ card, ...gateCard(card, query, themeTags) }))
        const passing = scored
          .filter((entry) => entry.pass)
          .sort((x, y) => y.intentHit - x.intentHit || x.card.id.localeCompare(y.card.id))
        // 检索返回条数上限（G1 增长机制：200 张规模下也不许整表外吹）。
        const top = passing.slice(0, 8)
        const nearMiss = passing.length === 0
          ? [...scored].sort((x, y) => y.intentHit - x.intentHit || x.card.id.localeCompare(y.card.id)).slice(0, 3)
          : []

        const blocks = top.map((entry, index) => {
          const card = entry.card
          const verdict = entry.pass ? '✅ 通过（五判据无 ❌）' : '❌ 未通过（见 ❌ 项）'
          return [
            `${String(index + 1)}. **${card.title}** \`${card.id}\` · 能量 ${Array.isArray(card.energy) ? card.energy.join('→') : card.energy} · ${String(card.duration.min)}–${String(card.duration.max)}s`,
            `   何时用：${card.intent.use}`,
            `   别用：${card.intent.notUse}`,
            ...(hasSignal ? ['   判据：', ...entry.checks.map((check) => `     ${check.mark} ${check.line}`)] : []),
            `   ${verdict}`,
          ].join('\n')
        })

        const tail = !hasSignal
          ? ['未给任何判据信号（themeTags/keyword/energy/durationSeconds/availableSlots/usedCards）⇒ 未做适配判定，'
            + '只按检索顺序列卡。给 1 个信号即可起判（如 themeTags: ["开场","群体"]）。']
          : passing.length === 1
            ? [`判据结论：**恰好 1 张卡通过**（\`${passing[0]?.card.id ?? ''}\`）⇒ 自主选它，并在 storyboard/spec 里记录选择依据（对齐上游 pipeline 阶段 2）。`]
            : passing.length === 0
              ? ['判据结论：**0 张卡通过 ⇒ 不硬套卡**；落自由编排原语（`scaffold_manifest({ title, durationSeconds })`），',
                '并在回复里明确告知用户「没有适配卡」+ 上面的 ❌ 原因。最接近的三张已列出 —— 若语义确实贴近，可放宽信号重查。']
              : [`判据结论：**${String(passing.length)} 张卡通过**（${passing.slice(0, 8).map((entry) => `\`${entry.card.id}\``).join(' / ')}${passing.length > 8 ? ' …' : ''}）`,
                '⇒ 把候选（id + 一句差异）列给用户挑，**不要自己拍**（模型的偏好不可复现）。']

          return {
            text: [
              `卡库共 ${String(scored.length)} 张；判据信号：标签 [${themeTags.join('/') || '—'}]`
                + `${keyword === undefined ? '' : `（keyword「${keyword}」${mapped.length > 0 ? `映射 → ${mapped.join('/')}` : '未命中映射表'}）`}`
                + `${query.energy === undefined ? '' : ` · 能量 ${query.energy}`}`
                + `${query.durationSeconds === undefined ? '' : ` · 时长 ${String(query.durationSeconds)}s`}`
                + `${query.usedCards === undefined ? '' : ` · 已用 [${(query.usedCards ?? []).join('/')}]`}`,
              `受控词表（${String(CARD_TAG_VOCAB.length)}）：${CARD_TAG_VOCAB.join('/')}`,
              '',
              ...(blocks.length > 0 ? blocks : ['（无通过判据的卡 —— 见下方最接近候选）']),
              ...(nearMiss.length > 0
                ? ['', '最接近的候选（按意图命中数，判据未全过）：',
                  ...nearMiss.map((entry) => `· \`${entry.card.id}\` ${entry.card.title} —— 意图命中 ${String(entry.intentHit)}；`
                    + entry.checks.filter((check) => check.mark === '❌').map((check) => check.line).join('；'))]
                : []),
              '',
              ...tail,
              ...(specNote === undefined ? [] : ['', specNote]),
            ].join('\n'),
          }
      },
    }),
  ]
}
