/**
 * CV-507 · 镜头机械审计（纯函数层，零 ffmpeg / 零 VLM / 零生成积分依赖）。
 *
 * ## 为什么存在
 *
 * 《The Cycle of Love》会话（2026-12-08）证实：agent 逐帧目测自检漏掉 4 个主要缺陷、
 * 误判 2 次（其中 1 次触发重出白烧积分），而台词重复这类**结构性缺陷**在 ASR 转写里
 * 白纸黑字存在——只是没人主动看数据。本模块把「可机械判定的事实核对」从 agent 的
 * 目测里剥离出来：
 *
 * - **台词审计**：ASR 句段 ↔ 故事板 §03 台词的序列比对（重复 / 颠倒判 FAIL，
 *   缺句 / 多句判 WARN）——重复与颠倒是**序列结构**特征，对 ASR 措辞误差不敏感；
 * - **画幅审计**：实测宽高比 vs 请求画幅（横竖屏级错误一票 FAIL）。
 *
 * 视觉裁决（好不好看 / 表演对不对）**不在本模块职责内**——那归用户（方案 D3/D4）。
 *
 * 判级哲学：**FAIL 只给结构性问题**（重复 / 颠倒 / 画幅偏离），一切措辞级差异
 * （缺句 / 多句 / ASR 写错字）最多 WARN——ASR 中文准确率有限（CV-448），把措辞
 * 差异判 FAIL 会制造恒假的警报，训练 agent 无视整条审计。
 */

import type { ShotAuditRecord } from './contracts/canvas.js'

/** 故事板 §03 里绑定到某镜的一句期望台词。 */
export interface AuditExpectedLine {
  readonly id: string
  readonly text: string
}

/** ASR 识别出的一段话（带时间窗）。 */
export interface AuditUtterance {
  readonly startSec: number
  readonly endSec: number
  readonly text: string
}

export type AuditVerdict = 'pass' | 'fail' | 'warn' | 'skipped'

export interface DialogueAuditIssue {
  readonly kind: 'repetition' | 'order' | 'missing' | 'extra' | 'empty'
  readonly message: string
}

export interface DialogueAuditResult {
  readonly verdict: AuditVerdict
  readonly summary: string
  readonly issues: readonly DialogueAuditIssue[]
}

/** 台词匹配阈值：覆盖率（LCS / 较短串长度）达到该值视为同一句。 */
const MATCH_COVERAGE = 0.6
/** 覆盖率匹配的最短归一化长度（更短的串只在**完全相等**时才算匹配，防「嗯」乱配）。 */
const MIN_COVERAGE_LEN = 2
/** 无匹配句段的归一化长度下限——更短的噪声（单字语气词）不计为「故事板外语句」。 */
const MIN_EXTRA_LEN = 2
/** occurrence 合并的时间窗（秒）：间隔 ≤ 此值的同句句段视为一次连续「说出」。 */
const OCCURRENCE_GAP_SEC = 1.5

/**
 * 台词比对归一化：去标点 / 符号 / 空白，全角→半角，小写。
 * 刻意**不做**数字与日期归一（「五月十二号」↔「5月12号」）——那类差异交给
 * 覆盖率匹配吸收，字符级改写在这里做不穷尽且容易引入新误配。
 */
export function normalizeDialogueText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, '')
}

/** LCS 长度（经典 DP；台词串都是短串，O(n·m) 足够）。 */
function lcsLength(a: string, b: string): number {
  if (a.length === 0 || b.length === 0) return 0
  let prev = new Array<number>(b.length + 1).fill(0) as number[]
  for (let i = 1; i <= a.length; i += 1) {
    const cur: number[] = [0]
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!)
    }
    prev = cur
  }
  return prev[b.length]!
}

/**
 * 覆盖率相似度：LCS / 较短串长度。
 *
 * 为什么不用编辑距离相似度：ASR 常把一句长台词**拆成两个句段**（「可惜…」+
 * 「家里…」），短句段对长期望行的编辑距离相似度天然低；覆盖率度量的恰是
 * 「短串是否按序包含在长串里」，拆句不影响判定。
 */
export function dialogueCoverage(a: string, b: string): number {
  const minLen = Math.min(a.length, b.length)
  if (minLen === 0) return 0
  return lcsLength(a, b) / minLen
}

/** 单个 utterance 到期望行的匹配结果（occurrence 分组的依据）。 */
interface UtteranceMatch {
  readonly utterance: AuditUtterance
  /** 匹配到的期望行 id；null = 故事板外语句。 */
  readonly lineId: string | null
}

function bestMatchLine(
  utterance: AuditUtterance,
  expected: readonly AuditExpectedLine[],
  normalized: readonly string[],
): string | null {
  const text = normalizeDialogueText(utterance.text)
  if (text.length === 0) return null
  // ① 完全相等（含「嗯」这类单字句——覆盖率匹配的长度下限会挡住它们）。
  const exact = expected.findIndex((_, index) => normalized[index] === text)
  if (exact >= 0) return expected[exact]!.id
  // ② 覆盖率匹配：只在串够长时启用，防两字噪声乱配。
  if (text.length < MIN_COVERAGE_LEN) return null
  let bestId: string | null = null
  let bestScore = 0
  for (let index = 0; index < expected.length; index += 1) {
    const line = normalized[index]!
    if (line.length === 0) continue
    const score = dialogueCoverage(text, line)
    if (score > bestScore) {
      bestScore = score
      bestId = expected[index]!.id
    }
  }
  return bestScore >= MATCH_COVERAGE ? bestId : null
}

/**
 * 台词审计：ASR 句段 ↔ 故事板 §03 期望台词。
 *
 * 判定口径（方案 D2）：
 * - **重复**（同一期望行出现在 ≥2 个不相邻的时间区域）= FAIL；
 * - **顺序颠倒**（occurrence 序列的行序出现回退）= FAIL；
 * - 缺句 / 故事板外语句 / 全程未识别到台词 = WARN；
 * - 期望行为空 = skipped（调用方不该走到这里，防御性兜底）。
 */
export function auditDialogue(
  expected: readonly AuditExpectedLine[],
  utterances: readonly AuditUtterance[],
): DialogueAuditResult {
  if (expected.length === 0) {
    return { verdict: 'skipped', summary: '该镜在故事板 §03 无绑定台词，跳过台词审计', issues: [] }
  }
  const normalized = expected.map((line) => normalizeDialogueText(line.text))
  const matches: UtteranceMatch[] = utterances.map((utterance) => ({
    utterance,
    lineId: bestMatchLine(utterance, expected, normalized),
  }))

  // occurrence = 时间上**连续**、命中同一行的句段合并成一次「说出」（吸收 ASR 拆句）。
  // 连续判据是**时间窗**（间隔 ≤ OCCURRENCE_GAP_SEC）而不是句段列表相邻——真机事故
  // 实证：同一句说两遍时，两遍的句段在列表里也相邻，按列表相邻合并会把重复漏成 pass。
  interface Occurrence { readonly lineId: string; readonly lineIndex: number; readonly startSec: number; readonly endSec: number; readonly parts: string[] }
  const occurrences: Occurrence[] = []
  for (const match of matches) {
    if (match.lineId === null) continue
    const last = occurrences[occurrences.length - 1]
    if (last !== undefined
      && last.lineId === match.lineId
      && match.utterance.startSec - last.endSec <= OCCURRENCE_GAP_SEC) {
      occurrences[occurrences.length - 1] = {
        ...last,
        endSec: Math.max(last.endSec, match.utterance.endSec),
        parts: [...last.parts, match.utterance.text],
      }
    } else {
      const lineIndex = expected.findIndex((line) => line.id === match.lineId)
      occurrences.push({
        lineId: match.lineId,
        lineIndex,
        startSec: match.utterance.startSec,
        endSec: match.utterance.endSec,
        parts: [match.utterance.text],
      })
    }
  }

  const issues: DialogueAuditIssue[] = []

  // ① 重复：同一行出现 ≥2 个 occurrence。
  const counts = new Map<string, Occurrence[]>()
  for (const occurrence of occurrences) {
    const list = counts.get(occurrence.lineId) ?? []
    list.push(occurrence)
    counts.set(occurrence.lineId, list)
  }
  for (const [lineId, list] of counts) {
    if (list.length < 2) continue
    const line = expected.find((entry) => entry.id === lineId)
    const ranges = list.map((occurrence) => `${occurrence.startSec.toFixed(1)}–${occurrence.endSec.toFixed(1)}s`).join('、')
    issues.push({
      kind: 'repetition',
      message: `台词「${(line?.text ?? lineId).slice(0, 40)}」在音频中出现了 ${String(list.length)} 次（${ranges}）`,
    })
  }

  // ② 顺序：occurrence 的行序出现回退（重复存在时顺序本身已不可信，跳过防双报）。
  const hasRepetition = issues.length > 0
  if (!hasRepetition) {
    for (let index = 1; index < occurrences.length; index += 1) {
      if (occurrences[index]!.lineIndex < occurrences[index - 1]!.lineIndex) {
        issues.push({
          kind: 'order',
          message: `台词顺序与故事板不符：「${expected[occurrences[index]!.lineIndex]!.text.slice(0, 24)}」（期望第 ${String(occurrences[index]!.lineIndex + 1)} 句）出现在「${expected[occurrences[index - 1]!.lineIndex]!.text.slice(0, 24)}」（第 ${String(occurrences[index - 1]!.lineIndex + 1)} 句）之前`,
        })
      }
    }
  }

  // ③ 缺句：期望行 0 次 occurrence。
  const missing = expected.filter((line) => !counts.has(line.id))
  for (const line of missing) {
    issues.push({ kind: 'missing', message: `故事板台词「${line.text.slice(0, 40)}」未在音频中识别到（可能拆进了相邻镜，或 ASR 未识别）` })
  }

  // ④ 故事板外语句：无匹配且够长的句段（单字语气词噪声不计）。
  for (const match of matches) {
    if (match.lineId !== null) continue
    const text = normalizeDialogueText(match.utterance.text)
    if (text.length < MIN_EXTRA_LEN) continue
    issues.push({
      kind: 'extra',
      message: `音频中出现故事板外的语句：「${match.utterance.text.trim().slice(0, 40)}」（${match.utterance.startSec.toFixed(1)}–${match.utterance.endSec.toFixed(1)}s）`,
    })
  }

  // ⑤ 全程未识别到台词。
  if (utterances.length === 0) {
    issues.push({ kind: 'empty', message: '音频中未识别到任何台词（可能纯环境声，或 ASR 未识别）' })
  }

  const hasFail = issues.some((issue) => issue.kind === 'repetition' || issue.kind === 'order')
  const verdict: AuditVerdict = hasFail ? 'fail' : (issues.length > 0 ? 'warn' : 'pass')
  const matchedCount = occurrences.length
  const summary = hasFail
    ? `台词审计 FAIL：${issues.filter((issue) => issue.kind === 'repetition' || issue.kind === 'order').map((issue) => issue.message).join('；')}`
    : verdict === 'warn'
      ? `台词审计 WARN：${issues.map((issue) => issue.message).join('；')}`
      : `台词审计通过：${String(matchedCount)}/${String(expected.length)} 句按序匹配`
  return { verdict, summary, issues }
}

/**
 * 画幅审计：实测宽高比 vs 请求画幅。
 * 偏差 > 5% = 横竖屏级错误（2026-12-08 会话实证：9:16 项目被拉成 1920×1080），
 * 一票 FAIL。无法解析请求画幅返回 null（不猜）。
 */
export function auditAspectRatio(
  requested: string,
  width: number,
  height: number,
): string | null {
  const parsed = /^(\d+(?:\.\d+)?)\s*[:xX×]\s*(\d+(?:\.\d+)?)$/.exec(requested.trim())
  if (parsed === null || width <= 0 || height <= 0) return null
  const expected = Number(parsed[1]) / Number(parsed[2])
  if (!Number.isFinite(expected) || expected <= 0) return null
  const actual = width / height
  const deviation = Math.abs(actual - expected) / expected
  if (deviation <= 0.05) return null
  return `画幅偏离：请求 ${requested.trim()}（比值 ${expected.toFixed(4)}），实测 ${String(width)}×${String(height)}（比值 ${actual.toFixed(4)}，偏差 ${String(Math.round(deviation * 100))}%）——横竖屏级错误，先核对生成参数再决定是否重出`
}

/** 汇总各审计分项为一条节点记录 / 回执摘要（纯函数，供结算段调用）。 */
export function combineAuditParts(parts: ReadonlyArray<{ readonly name: string; readonly verdict: AuditVerdict; readonly summary: string; readonly issues?: ReadonlyArray<{ readonly message: string }> }>): ShotAuditRecord {
  const details: string[] = []
  for (const part of parts) {
    details.push(`【${part.name}】${part.summary}`)
    for (const issue of part.issues ?? []) details.push(issue.message)
  }
  const rank = (verdict: AuditVerdict): number => (verdict === 'fail' ? 3 : verdict === 'warn' ? 2 : verdict === 'pass' ? 1 : 0)
  const verdict = parts.reduce<AuditVerdict>((worst, part) => (rank(part.verdict) > rank(worst) ? part.verdict : worst), 'skipped')
  const summary = verdict === 'skipped'
    ? '机械审计未执行'
    : parts.map((part) => `${part.name} ${part.verdict === 'skipped' ? '跳过' : part.verdict === 'fail' ? 'FAIL' : part.verdict === 'warn' ? 'WARN' : '通过'}`).join('，')
  return { at: Date.now(), verdict, summary, details }
}
