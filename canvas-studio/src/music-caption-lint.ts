/**
 * CV-545：纯器乐 BGM caption 静态体检（客户端预检提示，不是闸）。
 *
 * 背景：Drama `txt2audio` 只吃 prompt/lyrics/duration，没有谱面层人声开关，提示词只能
 * 「降低概率」不能保证无人声（官方 YuE2 纯器乐靠谱面层把 Vocal 音符移到 Ins 轨）。
 * 既然后端管不住，客户端至少在**回执**里把风险说清楚：
 *  - prompt 里还留着易人声化词（ambient / synth pad / choir / vocal / humming…）⇒ 更可能带人声；
 *  - 没写 C-7 必写排除词（`instrumental`、`no vocals`）⇒ 下次改词补上。
 *
 * 只做提示不拒收：词表是启发式（`no vocal pad` 这类否定短语先剥掉再扫），
 * 既不保证「没命中就没人声」，也不替用户做决定。
 */

/** 体检结果：risky = 命中的易人声化词（去重、按出现顺序）；missingExclusions = 缺的必写排除词。 */
export interface InstrumentalCaptionLint {
  risky: string[]
  missingExclusions: string[]
}

/**
 * C-7 必写排除词组合里的关键标记（`instrumental, no vocals` + 一组 `no …` 排除词）。
 * 这里只查最核心的两枚：`instrumental` 与 `no vocals`；其余排除词缺失只影响概率，不逐个报。
 */
const REQUIRED_EXCLUSIONS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'instrumental', pattern: /\binstrumental\b/u },
  { label: 'no vocals', pattern: /\bno\s+vocals?\b/u },
]

/**
 * 易人声化词（顺序有讲究：长短语排前面，`ambient pad` 不会被拆成 `ambient` + `pad`）。
 * 依据：session-603d7fe5（`gentle synth pad` 出无词哼唱）+ 官方「提示词 no vocals 不可靠」。
 */
const RISK_PATTERN = /\b(ambient pads?|ambient|synth pads?|choir pads?|vocal pads?|pads?|choir|vocals?|voice|humming|wordless|oohs?|singing)\b/gu

/** 剥掉否定短语（`no vocals` / `no choir` / `no vocal pad` / `no hum` …）再扫风险词，免得排除词自己命中。
 * 长短语必须排在短词前面：否则 `no vocal pad` 会先被 `vocals?` 吃掉 `no vocal`，剩个 `pad` 误报。 */
const NEGATED_PHRASE = /\bno\s+(?:vocal\s+pads?|wordless\s+vocal|ad-?libs?|vocals?|voice|choir|humming|hum|singing)\b/gu

/**
 * 体检一条纯器乐 caption（prompt）。传空/非字符串返回空结果（没有可查的文本）。
 * 纯函数：同输入同输出，供回执与测试共用。
 */
export function lintInstrumentalCaption(prompt: unknown): InstrumentalCaptionLint {
  if (typeof prompt !== 'string' || prompt.trim() === '') return { risky: [], missingExclusions: [] }
  const text = prompt.toLowerCase()
  const missingExclusions = REQUIRED_EXCLUSIONS
    .filter((entry) => !entry.pattern.test(text))
    .map((entry) => entry.label)
  const cleaned = text.replace(NEGATED_PHRASE, ' ')
  const risky: string[] = []
  const seen = new Set<string>()
  for (const match of cleaned.matchAll(RISK_PATTERN)) {
    const term = (match[1] ?? '').replace(/\s+/gu, ' ').trim()
    if (term === '' || seen.has(term)) continue
    seen.add(term)
    risky.push(term)
  }
  return { risky, missingExclusions }
}
