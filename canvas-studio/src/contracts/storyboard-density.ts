/**
 * 故事板「内容密度体检」—— 确定性度量与提示（不调模型、不阻断落地）。
 *
 * 设计取向（2026-12-15 方案 + 2026-12-16 正定大佛复盘 P0）：
 * - 只判「能数出来的」：字段是否存在、要点数、旁白字数、逐镜窗口利用率、
 *   因果连接词、要点词面覆盖；好不好、精不精彩属于软质量，**不由机器/模型自评**，
 *   交给用户在覆盖层裁决。
 * - 全部是 warning（不是 blocker）：存量项目不被挡、也不会把模型逼进「改了又怕不好」的循环。
 * - **逐镜窗口利用率**是 2026-12-16 补的主指标：过去只有全片 ≥2 字/秒（约口播语速一半），
 *   16s 的镜写 39 字也能过。现在按「镜长 × 路线语速 × 0.9」算窗口，逐镜要求写到窗口 60%
 *   以上，并在回执的「信息覆盖表」里列出每镜字数 / 窗口 / 利用率 / 因果句数供模型一次补齐。
 * - **结构模板校验**：T1–T6 六个模板（`structure-patterns.md` 唯一权威）；编号与规范名
 *   必须一致（如「T2 时间线演进型」会被点名：T2 是对比型、时间线是 T3）。
 * - 判据只对知识型（genre / brief 命中科普、讲解、原理、机制等）生效，其余片型返回空。
 */

export interface DensityNarrationLine {
  readonly id?: string
  readonly text: string
  readonly shotRef?: string
}

export interface DensityShot {
  readonly id: string
  readonly visual: string
  readonly acceptance?: readonly string[]
  /** 镜长（秒）；缺省不做逐镜窗口利用率检查。 */
  readonly duration?: number
  readonly narrationRef?: string
  /** 备份拍不占银幕时间，跳过窗口体检。 */
  readonly backup?: boolean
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
  /** 旁白估算语速（字/秒）；缺省按生成路线保守值 4.5（代码路线 5，由调用方按路线传入）。 */
  readonly charsPerSecond?: number
  /** 窗口余量比例，缺省 0.9（与 `duration-policy.ts` 的 `narrationWindowRatio` 同口径）。 */
  readonly windowRatio?: number
}

/** 结构模板元数据（唯一权威在 `skills/canvas-studio-creation/references/structure-patterns.md`）。 */
export interface StructureTemplate {
  readonly id: string
  readonly name: string
  readonly question: string
  /** 名称别名（只用于校验「编号与模板名是否一致」，不参与语义判断）。 */
  readonly aliases: readonly string[]
}

export const STRUCTURE_TEMPLATES: readonly StructureTemplate[] = [
  { id: 'T1', name: '陈述型', question: '是什么 / 有哪些 / 边界在哪', aliases: ['陈述', '定义'] },
  { id: 'T2', name: '对比型', question: '差在哪 / 哪个对 / 前后变化', aliases: ['对比'] },
  { id: 'T3', name: '时间线型', question: '什么时候 / 经过 / 步骤', aliases: ['时间线', '流程'] },
  { id: 'T4', name: '原理拆解型', question: '为什么 / 由哪些层构成 / 怎么运作', aliases: ['原理拆解', '拆解'] },
  { id: 'T5', name: '证据裁决型', question: '真的吗 / 是不是误区', aliases: ['证据裁决', '裁决', '辟谣', '证伪', '答疑', '误区'] },
  { id: 'T6', name: '问题解决型', question: '在限制下怎么做到的 / 难题怎么破', aliases: ['问题解决', '攻关', '破题', '解法链'] },
]

/** 知识型片型识别（保守：genre 或 brief 任一提及知识型关键词）。 */
const KNOWLEDGE_HINTS = /科普|知识|讲解|原理|机制|百科|explainer|教学|揭秘|冷知识|为什么/iu

/** 因果 / 机制连接词：知识型旁白至少要有一处（启发式，只提示）。 */
const CAUSAL_CUE = /因为|所以|导致|形成|变成|由于|从而|使得|推动|随着|首先|接着|然后|当.{0,8}时|越.{0,6}越|机制|原理/u

/** 转折 / 阻碍词：T4 逐层拆解里「本层卡在哪 → 怎么破」的信号（只计数提示，不作 warning）。 */
const TURN_CUE = /但|却|然而|于是|只好|只能|不得不|没想到|难点|难题|阻碍|卡在|瓶颈|反而|问题在于|麻烦|矛盾|反转|冲突|失败|走不通/u

/** 最小知识密度常量（与 `structure-patterns.md` §4 对齐）。 */
export const DENSITY_MIN_KEY_POINTS_SHORT = 2
export const DENSITY_MIN_KEY_POINTS_LONG = 3
export const DENSITY_MAX_KEY_POINTS = 5
/** 全片绝对下限：2 字/秒（约口播语速的一半；只是底线，逐镜窗口利用率才是主指标）。 */
export const DENSITY_CHARS_PER_SECOND = 2
export const DENSITY_MIN_NARRATION_CHARS = 24
/** 逐镜窗口利用率下限：旁白字数 / 镜窗口字数（窗口 = 镜长 × 语速 × 余量比例）。 */
export const DENSITY_WINDOW_UTILIZATION_MIN = 0.6
/** 未传语速时的保守取速（生成路线 4.5；代码路线 5）。 */
export const DENSITY_DEFAULT_SPEECH_CPS = 4.5
export const DENSITY_DEFAULT_WINDOW_RATIO = 0.9
/** 无旁白镜点名阈值（秒）：短钩子 / 转场卡允许纯画面。 */
export const DENSITY_UNNARRATED_SHOT_MIN_SEC = 8

export interface ShotDensityStat {
  readonly shotId: string
  readonly durationSec: number
  readonly lineCount: number
  readonly chars: number
  readonly causalLines: number
  /** 镜窗口上限字数 = round(镜长 × 语速 × 余量比例)。 */
  readonly windowChars: number
  /** 建议最低字数 = ceil(窗口 × 利用率下限)。 */
  readonly minChars: number
  /** chars / windowChars。 */
  readonly utilization: number
}

export interface BulletCoverage {
  readonly index: number
  readonly text: string
  /** 词面最接近的镜；完全没有旁白可对照时缺省。 */
  readonly bestShotId?: string
  /** 要点字符二元组在旁白中出现的比例（0–1，启发式「词面覆盖」，不是语义判断）。 */
  readonly coverage: number
}

export interface KnowledgeDensityReport {
  readonly warnings: readonly string[]
  readonly shots: readonly ShotDensityStat[]
  readonly bullets: readonly BulletCoverage[]
  readonly totals: {
    readonly lineCount: number
    readonly chars: number
    readonly durationSec: number
    readonly charsPerSec: number
    readonly causalLines: number
  }
  readonly structureId?: string
  readonly structureName?: string
  /** T4 层间转折句数（旁白中含 TURN_CUE 的句数）。 */
  readonly turnLines: number
}

interface DeclaredTemplate {
  readonly template: StructureTemplate
  readonly rest: string
}

function parseDeclaredStructure(structure: string): DeclaredTemplate | undefined {
  const match = /^(T[1-6])(?![0-9])/u.exec(structure)
  if (match === null) return undefined
  const template = STRUCTURE_TEMPLATES.find((item) => item.id === match[1])
  if (template === undefined) return undefined
  return { template, rest: structure.slice(match[0].length) }
}

function structureWarnings(structure: string, tag: string): { readonly warnings: readonly string[]; readonly declared?: StructureTemplate } {
  const trimmed = structure.trim()
  const names = STRUCTURE_TEMPLATES.map((item) => `${item.id} ${item.name}`).join(' / ')
  if (trimmed === '') {
    return {
      warnings: [`${tag} §00 缺 structure（结构模板）：按主问题选 ${names}，写入 creative.structure（判据见 structure-patterns.md §3 决策树）`],
    }
  }
  const declared = parseDeclaredStructure(trimmed)
  if (declared === undefined) {
    return {
      warnings: [`${tag} §00 structure「${trimmed}」不是 T1–T6 模板：请写 ${names}（编号与规范名一致，补充说明写在名称后的冒号里）`],
    }
  }
  const ownHit = declared.template.aliases.some((alias) => declared.rest.includes(alias))
  if (ownHit) return { warnings: [], declared: declared.template }
  const other = STRUCTURE_TEMPLATES.find((item) => item.id !== declared.template.id && item.aliases.some((alias) => declared.rest.includes(alias)))
  if (other !== undefined) {
    return {
      warnings: [
        `${tag} §00 structure「${trimmed}」编号与模板名不符：${declared.template.id} 是${declared.template.name}，${other.name}是 ${other.id}。`
        + ` 请写成「${declared.template.id} ${declared.template.name}」或「${other.id} ${other.name}」（补充说明只写在名称后的冒号里）`,
      ],
      declared: declared.template,
    }
  }
  return { warnings: [], declared: declared.template }
}

function charCount(text: string): number {
  return Array.from(text.replace(/\s/gu, '')).length
}

function normalizeForOverlap(text: string): string {
  return text.replace(/[\s\p{P}\p{S}]/gu, '')
}

/** 字符二元组词面覆盖率（启发式，只做「要点有没有被讲到」的确定性提示）。 */
function bigramCoverage(point: string, haystack: string): number {
  const chars = Array.from(normalizeForOverlap(point))
  if (chars.length === 0) return 0
  if (chars.length === 1) return haystack.includes(chars[0] ?? '') ? 1 : 0
  const grams: string[] = []
  for (let i = 0; i < chars.length - 1; i += 1) grams.push(`${chars[i] ?? ''}${chars[i + 1] ?? ''}`)
  if (grams.length === 0) return 0
  const hit = grams.filter((gram) => haystack.includes(gram)).length
  return hit / grams.length
}

function emptyReport(): KnowledgeDensityReport {
  return {
    warnings: [],
    shots: [],
    bullets: [],
    totals: { lineCount: 0, chars: 0, durationSec: 0, charsPerSec: 0, causalLines: 0 },
    turnLines: 0,
  }
}

function isKnowledge(input: KnowledgeDensityInput): boolean {
  return KNOWLEDGE_HINTS.test(`${input.genre} ${input.brief}`)
}

/** 内容密度完整报告（确定性计数；非知识型返回空报告）。 */
export function knowledgeDensityReport(input: KnowledgeDensityInput): KnowledgeDensityReport {
  if (!isKnowledge(input)) return emptyReport()
  const warnings: string[] = []
  const tag = '[内容密度]'
  const duration = input.targetDuration > 0 ? input.targetDuration : 0
  const keyPoints = (input.keyPoints ?? []).map((item) => item.trim()).filter((item) => item !== '')
  const minPoints = duration > 0 && duration <= 15 ? DENSITY_MIN_KEY_POINTS_SHORT : DENSITY_MIN_KEY_POINTS_LONG
  const cps = input.charsPerSecond !== undefined && input.charsPerSecond > 0 ? input.charsPerSecond : DENSITY_DEFAULT_SPEECH_CPS
  const ratio = input.windowRatio !== undefined && input.windowRatio > 0 ? input.windowRatio : DENSITY_DEFAULT_WINDOW_RATIO

  // ── §00 信息骨架 ──
  if ((input.memoryPoint ?? '').trim() === '') {
    warnings.push(`${tag} §00 缺 memoryPoint（看完记住哪一件事）：一句话写清核心结论，例「气泡是水里的空气被冰晶挤出来封进冰里的」`)
  }
  const structureResult = structureWarnings(input.structure ?? '', tag)
  warnings.push(...structureResult.warnings)
  if (keyPoints.length < minPoints) {
    warnings.push(`${tag} §00 keyPoints 只有 ${String(keyPoints.length)} 条，目标 ${String(duration)}s 至少 ${String(minPoints)} 条：每条=对象+变化+原因/条件，例「水里溶着空气」「冰晶前沿把空气挤走」「气泡被冰面封住」`)
  } else if (keyPoints.length > DENSITY_MAX_KEY_POINTS) {
    warnings.push(`${tag} §00 keyPoints 有 ${String(keyPoints.length)} 条，超过 5 条：一屏一个点，合并或删到 3±2 条`)
  }

  // ── §03 旁白密度 ──
  const narration = input.narration
    .map((line) => ({ id: line.id ?? '', shotRef: line.shotRef ?? '', text: line.text.trim() }))
    .filter((line) => line.text !== '')
  const lineShotText = new Map<string, string>()

  const shotStats: ShotDensityStat[] = []
  for (const shot of input.shots) {
    if (shot.backup === true) continue
    const shotDur = shot.duration
    if (shotDur === undefined || !(shotDur > 0)) continue
    const linked = narration.filter((line) => (line.shotRef !== '' && line.shotRef === shot.id) || ((shot.narrationRef ?? '') !== '' && (shot.narrationRef ?? '') === line.id))
    const chars = linked.reduce((sum, line) => sum + charCount(line.text), 0)
    const causalLines = linked.filter((line) => CAUSAL_CUE.test(line.text)).length
    const windowChars = Math.max(0, Math.round(shotDur * cps * ratio))
    const minChars = Math.ceil(windowChars * DENSITY_WINDOW_UTILIZATION_MIN)
    const utilization = windowChars > 0 ? chars / windowChars : 0
    shotStats.push({
      shotId: shot.id.trim() === '' ? '(未编号)' : shot.id.trim(),
      durationSec: shotDur,
      lineCount: linked.length,
      chars,
      causalLines,
      windowChars,
      minChars,
      utilization,
    })
    if (linked.length > 0) lineShotText.set(shot.id.trim(), linked.map((line) => line.text).join(' '))
  }
  const anyLinked = shotStats.some((stat) => stat.lineCount > 0)

  const totalsChars = narration.reduce((sum, line) => sum + charCount(line.text), 0)
  const shotDurationSum = shotStats.reduce((sum, stat) => sum + stat.durationSec, 0)

  if (narration.length === 0) {
    warnings.push(`${tag} §03 没有旁白：知识型片建议逐句旁白讲清机制；如确实纯字卡配乐可忽略本条`)
  } else {
    const minChars = Math.max(DENSITY_MIN_NARRATION_CHARS, Math.round(duration * DENSITY_CHARS_PER_SECOND))
    if (totalsChars < minChars) {
      warnings.push(`${tag} §03 旁白共 ${String(totalsChars)} 字，目标 ${String(duration)}s 建议至少 ${String(minChars)} 字（约 2 字/秒）：每句一个机制点，别只写结论`)
    }
    const joined = narration.map((line) => line.text).join(' ')
    if (!CAUSAL_CUE.test(joined)) {
      warnings.push(`${tag} §03 旁白没有因果 / 机制连接词（因为 / 所以 / 导致 / 形成 / 当…时）：至少一处讲清「为什么会这样」`)
    }
  }

  // ── 逐镜窗口利用率（核心：逐镜写出「差多少字」）──
  if (anyLinked) {
    const thin = shotStats.filter((stat) => stat.lineCount > 0 && stat.utilization < DENSITY_WINDOW_UTILIZATION_MIN)
    for (const stat of thin.slice(0, 6)) {
      warnings.push(
        `${tag} §03 镜 ${stat.shotId}（${stat.durationSec.toFixed(1)}s）旁白 ${String(stat.chars)} 字，窗口约 ${String(stat.windowChars)} 字`
        + `（建议 ${String(stat.minChars)}–${String(stat.windowChars)} 字，利用率 ${String(Math.round(stat.utilization * 100))}%）：`
        + `至少写到窗口的 ${String(Math.round(DENSITY_WINDOW_UTILIZATION_MIN * 100))}%，把这一镜的机制点/转折写出来（约 ${(cps * ratio * DENSITY_WINDOW_UTILIZATION_MIN).toFixed(1)} 字/秒），别只写一句结论`,
      )
    }
    if (thin.length > 6) warnings.push(`${tag} §03 另有 ${String(thin.length - 6)} 个镜旁白窗口利用率偏低（见回执「信息覆盖表」逐镜数字）`)
    const silent = shotStats.filter((stat) => stat.lineCount === 0 && stat.durationSec >= DENSITY_UNNARRATED_SHOT_MIN_SEC)
    if (silent.length > 0) {
      warnings.push(`${tag} §03 镜 ${silent.slice(0, 6).map((stat) => `${stat.shotId}（${stat.durationSec.toFixed(1)}s）`).join('、')} 未关联旁白：若为纯画面过渡可忽略，否则用 narrationRef / 该句 shotRef 关联本镜，别让长镜空着`)
    }
  } else if (shotDurationSum > 0 && narration.length > 0) {
    const windowTotal = shotStats.reduce((sum, stat) => sum + stat.windowChars, 0)
    const utilization = windowTotal > 0 ? totalsChars / windowTotal : 0
    if (utilization < DENSITY_WINDOW_UTILIZATION_MIN) {
      warnings.push(
        `${tag} §03 旁白共 ${String(totalsChars)} 字 / 分镜总时长 ${shotDurationSum.toFixed(1)}s，窗口约 ${String(windowTotal)} 字（利用率 ${String(Math.round(utilization * 100))}%）：`
        + `逐镜写到窗口 ${String(Math.round(DENSITY_WINDOW_UTILIZATION_MIN * 100))}% 以上（每镜约 ${String(Math.ceil((cps * ratio * DENSITY_WINDOW_UTILIZATION_MIN) * 10) / 10)} 字/秒），并用 shotRef / narrationRef 标好每句属于哪一镜`,
      )
    }
  }

  // ── §00 要点词面覆盖（确定性启发式）──
  const bullets: BulletCoverage[] = []
  const wholeNarration = normalizeForOverlap(narration.map((line) => line.text).join(''))
  for (let index = 0; index < keyPoints.length; index += 1) {
    const point = keyPoints[index] ?? ''
    if (Array.from(normalizeForOverlap(point)).length < 2) {
      bullets.push({ index, text: point, coverage: 1 })
      continue
    }
    let bestShotId: string | undefined
    let bestCoverage = -1
    for (const stat of shotStats) {
      const shotText = lineShotText.get(stat.shotId)
      if (stat.lineCount === 0 || shotText === undefined) continue
      const coverage = bigramCoverage(point, normalizeForOverlap(shotText))
      if (coverage > bestCoverage) {
        bestCoverage = coverage
        bestShotId = stat.shotId
      }
    }
    if (bestShotId === undefined) {
      bestCoverage = bigramCoverage(point, wholeNarration)
      bullets.push({ index, text: point, coverage: bestCoverage })
    } else {
      bullets.push({ index, text: point, bestShotId, coverage: bestCoverage })
    }
    if (bestCoverage < 0.25) {
      const where = bestShotId === undefined ? '旁白里找不到对应词句' : `最接近的是 ${bestShotId}（词面覆盖 ${String(Math.round(bestCoverage * 100))}%）`
      warnings.push(`${tag} §00 要点 ${String(index + 1)}「${point}」${where}：确认这条要点在 §03 有具体旁白展开（可多句讲一个要点），或合并进其他要点`)
    }
  }

  // ── §04 画面证据 ──
  const noEvidence = input.shots.filter((shot) => shot.visual.trim() !== '' && (shot.acceptance ?? []).length === 0)
  if (noEvidence.length > 0) {
    warnings.push(`${tag} §04 镜 ${noEvidence.map((shot) => shot.id || '(未编号)').slice(0, 6).join('、')} 未写 acceptance：写「观众必须看见什么 / 几何是否成立」，不要写「展示气泡」`)
  }

  const lineCount = narration.length
  const causalLines = narration.filter((line) => CAUSAL_CUE.test(line.text)).length
  const turnLines = narration.filter((line) => TURN_CUE.test(line.text)).length
  const durationForRate = shotDurationSum > 0 ? shotDurationSum : duration
  return {
    warnings,
    shots: shotStats,
    bullets,
    totals: {
      lineCount,
      chars: totalsChars,
      durationSec: durationForRate,
      charsPerSec: durationForRate > 0 ? totalsChars / durationForRate : 0,
      causalLines,
    },
    ...(structureResult.declared === undefined ? {} : { structureId: structureResult.declared.id, structureName: structureResult.declared.name }),
    turnLines,
  }
}

/** 返回内容密度提示（warning；无问题或非知识型返回空数组）。 */
export function knowledgeDensityWarnings(input: KnowledgeDensityInput): string[] {
  return [...knowledgeDensityReport(input).warnings]
}

/**
 * 落地阻断项：知识型故事板里「已配旁白、但逐镜窗口利用率 < 60%」的薄镜（2026-12-17）。
 *
 * 为什么从 warning 升级为落地 blocker：
 * - 正定大佛第 4 轮：回执已准确点名 `S1-Sh3 34 字/72 窗 47% ← 偏低`，模型收到后直接跳过
 *   去做别的（找图），首版 storyboard 499 字（3.01 字/秒）；落地后 write_storyboard 只能
 *   patch（白名单不含 §03），再也没机会补旁白；
 * - `write_storyboard` 在预算里是控制工具（不扣次），落地前补旁白几乎零成本，所以把
 *   「旁白过薄」挡在落地这一步是最高性价比的位置（覆盖表 + 这句 blocker 一起给方向）。
 *
 * 只拦 lineCount > 0 的镜（完全没写旁白的镜仍按 warning 处理，纯画面过渡镜不受影响）；
 * 非知识型 `report.shots` 为空天然放行。
 */
export function densityLandingBlockers(report: KnowledgeDensityReport): string[] {
  return report.shots
    .filter((stat) => stat.lineCount > 0 && stat.utilization < DENSITY_WINDOW_UTILIZATION_MIN)
    .map((stat) => {
      const pct = Math.round(stat.utilization * 100)
      const need = Math.max(stat.minChars, 1)
      const missing = Math.max(1, need - stat.chars)
      return `§03 旁白过薄：镜 ${stat.shotId}（${stat.durationSec.toFixed(1)}s）现有 ${String(stat.chars)} 字 / 窗口 ${String(stat.windowChars)} 字`
        + `（利用率 ${String(pct)}%，需 ≥${String(Math.round(DENSITY_WINDOW_UTILIZATION_MIN * 100))}% ≈ ${String(need)} 字，至少再补 ${String(missing)} 字）`
        + ` —— 落地前先补这一镜的机制点/转折（write_storyboard 改 §03 不扣预算；别只写结论）`
    })
}

/** 把报告格式化成回执里的「信息覆盖表」逐行（确定性计数；无分镜且无要点时返回空）。 */
export function formatDensityCoverage(report: KnowledgeDensityReport): string[] {
  if (report.shots.length === 0 && report.bullets.length === 0) return []
  const out: string[] = []
  const totals = report.totals
  out.push(
    `信息覆盖表（确定性计数；窗口 = 镜长 × 该路线语速 × 0.9）：要点 ${String(report.bullets.length)} 条 · 旁白 ${String(totals.lineCount)} 句`
    + `（因果句 ${String(totals.causalLines)}）· ${String(totals.chars)} 字 / ${totals.durationSec.toFixed(1)}s = ${totals.charsPerSec.toFixed(2)} 字/秒`,
  )
  for (const shot of report.shots) {
    if (shot.lineCount === 0) {
      if (shot.durationSec >= DENSITY_UNNARRATED_SHOT_MIN_SEC) {
        out.push(`· ${shot.shotId} ${shot.durationSec.toFixed(1)}s 无旁白（纯画面过渡可忽略；否则用 narrationRef / shotRef 关联本镜）`)
      }
      continue
    }
    const flag = shot.utilization < DENSITY_WINDOW_UTILIZATION_MIN ? ' ← 偏低（至少写到窗口 60%）' : ''
    out.push(
      `· ${shot.shotId} ${shot.durationSec.toFixed(1)}s 旁白 ${String(shot.chars)} 字 / 窗口 ${String(shot.windowChars)} 字`
      + `（建议 ${String(shot.minChars)}–${String(shot.windowChars)} 字）· 利用率 ${String(Math.round(shot.utilization * 100))}% · 因果句 ${String(shot.causalLines)}${flag}`,
    )
  }
  for (const bullet of report.bullets) {
    const pct = `${String(Math.round(bullet.coverage * 100))}%`
    const where = bullet.bestShotId === undefined ? `旁白词面覆盖 ${pct}` : `→ ${bullet.bestShotId}（词面覆盖 ${pct}）`
    out.push(`· 要点 ${String(bullet.index + 1)}「${bullet.text}」${where}`)
  }
  if (report.structureId === 'T4') {
    out.push(
      `· 结构检查：T4 原理拆解型 · 层间转折句 ${String(report.turnLines)}（每层建议至少 1 处「阻碍 → 办法」转折词：但/却/然而/于是/只好/只能/难点/卡在）`,
    )
  }
  return out
}
