/**
 * 故事板「内容密度体检」——确定性提示（不调模型、只出 warning、不阻断落地）。
 *
 * 设计取向（2026-12-15 方案）：
 * - 只判「能数出来的」：字段是否存在、要点数、旁白字数、有没有因果连接词；
 *   好不好、精不精彩属于软质量，**不由机器/模型自评**，交给用户在覆盖层裁决。
 * - 全部是 warning（不是 blocker）：存量项目不被挡、也不会把模型逼进「改了又怕不好」的循环。
 *   回执只点名缺项 + 一条示例，最多顺手补一轮，补完即收尾。
 * - 判据只对知识型（genre / brief 命中科普、讲解、原理、机制等）生效，其余片型返回空数组。
 */

export interface DensityNarrationLine {
  readonly text: string
}

export interface DensityShot {
  readonly id: string
  readonly visual: string
  readonly acceptance?: readonly string[]
}

export interface KnowledgeDensityInput {
  readonly genre: string
  readonly brief: string
  readonly memoryPoint?: string
  readonly structure?: string
  readonly keyPoints?: readonly string[]
  readonly targetDuration: number
  readonly narration: readonly DensityNarrationLine[]
  readonly shots: readonly DensityShot[]
}

/** 知识型片型识别（保守：genre 或 brief 任一提及知识型关键词）。 */
const KNOWLEDGE_HINTS = /科普|知识|讲解|原理|机制|百科|explainer|教学|揭秘|冷知识|为什么/iu

/** 因果 / 机制连接词：知识型旁白至少要有一处（启发式，只提示）。 */
const CAUSAL_CUE = /因为|所以|导致|形成|变成|由于|从而|使得|推动|随着|首先|接着|然后|当.{0,8}时|越.{0,6}越|机制|原理/u

/** 结构模板允许的写法（T1–T4 开头即可带名字）。 */
const STRUCTURE_PATTERN = /^T[1-4](?:\b|[^0-9A-Za-z]|$)/u

/** 最小知识密度常量（与 `structure-patterns.md` §4 对齐）。 */
export const DENSITY_MIN_KEY_POINTS_SHORT = 2
export const DENSITY_MIN_KEY_POINTS_LONG = 3
export const DENSITY_MAX_KEY_POINTS = 5
export const DENSITY_CHARS_PER_SECOND = 2
export const DENSITY_MIN_NARRATION_CHARS = 24

function isKnowledge(input: KnowledgeDensityInput): boolean {
  return KNOWLEDGE_HINTS.test(`${input.genre} ${input.brief}`)
}

/** 返回内容密度提示（warning；无问题或非知识型返回空数组）。 */
export function knowledgeDensityWarnings(input: KnowledgeDensityInput): string[] {
  if (!isKnowledge(input)) return []
  const warnings: string[] = []
  const tag = '[内容密度]'
  const duration = input.targetDuration > 0 ? input.targetDuration : 0
  const keyPoints = (input.keyPoints ?? []).map((item) => item.trim()).filter((item) => item !== '')
  const minPoints = duration > 0 && duration <= 15 ? DENSITY_MIN_KEY_POINTS_SHORT : DENSITY_MIN_KEY_POINTS_LONG

  // ── §00 信息骨架 ──
  if ((input.memoryPoint ?? '').trim() === '') {
    warnings.push(`${tag} §00 缺 memoryPoint（看完记住哪一件事）：一句话写清核心结论，例「气泡是水里的空气被冰晶挤出来封进冰里的」`)
  }
  const structure = (input.structure ?? '').trim()
  if (structure === '') {
    warnings.push(`${tag} §00 缺 structure（结构模板）：按信息形态选 T1 陈述 / T2 对比 / T3 时间线 / T4 原理拆解，写入 creative.structure`)
  } else if (!STRUCTURE_PATTERN.test(structure)) {
    warnings.push(`${tag} §00 structure「${structure}」不是 T1–T4 模板：请写 T1 陈述型 / T2 对比型 / T3 时间线型 / T4 原理拆解型`)
  }
  if (keyPoints.length < minPoints) {
    warnings.push(`${tag} §00 keyPoints 只有 ${String(keyPoints.length)} 条，目标 ${String(duration)}s 至少 ${String(minPoints)} 条：每条=对象+变化+原因/条件，例「水里溶着空气」「冰晶前沿把空气挤走」「气泡被冰面封住」`)
  } else if (keyPoints.length > DENSITY_MAX_KEY_POINTS) {
    warnings.push(`${tag} §00 keyPoints 有 ${String(keyPoints.length)} 条，超过 5 条：一屏一个点，合并或删到 3±2 条`)
  }

  // ── §03 旁白密度 ──
  const lines = input.narration.map((line) => line.text.trim()).filter((text) => text !== '')
  if (lines.length === 0) {
    warnings.push(`${tag} §03 没有旁白：知识型片建议逐句旁白讲清机制；如确实纯字卡配乐可忽略本条`)
  } else {
    const totalChars = lines.reduce((sum, text) => sum + Array.from(text.replace(/\s/gu, '')).length, 0)
    const minChars = Math.max(DENSITY_MIN_NARRATION_CHARS, Math.round(duration * DENSITY_CHARS_PER_SECOND))
    if (totalChars < minChars) {
      warnings.push(`${tag} §03 旁白共 ${String(totalChars)} 字，目标 ${String(duration)}s 建议至少 ${String(minChars)} 字（约 2 字/秒）：每句一个机制点，别只写结论`)
    }
    const joined = lines.join(' ')
    if (!CAUSAL_CUE.test(joined)) {
      warnings.push(`${tag} §03 旁白没有因果 / 机制连接词（因为 / 所以 / 导致 / 形成 / 当…时）：至少一处讲清「为什么会这样」`)
    }
  }

  // ── §04 画面证据 ──
  const noEvidence = input.shots.filter((shot) => shot.visual.trim() !== '' && (shot.acceptance ?? []).length === 0)
  if (noEvidence.length > 0) {
    warnings.push(`${tag} §04 镜 ${noEvidence.map((shot) => shot.id || '(未编号)').slice(0, 6).join('、')} 未写 acceptance：写「观众必须看见什么 / 几何是否成立」，不要写「展示气泡」`)
  }

  return warnings
}
