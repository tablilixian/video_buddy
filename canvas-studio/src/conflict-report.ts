/**
 * REQ-042 阶段 4（CV-517）：ConflictReport —— 实时计算的**统一检测器**（只读、不落盘）。
 *
 * 此前四类冲突分散在四处：风格 vs 正文在 `style-conflicts.ts`（UI 局部用）、
 * 运镜 vs 正文约束没人查（真机事故：正文 "Camera completely locked off" 与
 运镜词条同在一条提示词里，模型两头都听，出片与意图相反）、`<Picture N>`
 * dangling 只在 `h3-ir-validate` 里有记账、字数/占比在 UI 各自算一遍。
 * 本模块把它们收成一处，供「点 chip 时」（UI 实时渲染）与「发送前」（工具回执
 * warnings）两个时机共用 —— **只报不拦**，裁决权在用户（与 CV-507 一致）。
 *
 * 纯函数、无运行时依赖；已有能力（风格极性、Picture 编号）一律复用，
 * 不复制第二套词表/判据。
 */
import { detectStyleConflicts, promptCharCount, stylePrefixRatio, SOFT_PROMPT_LIMIT, RATIO_WARN, type ConflictDimensionId } from './style-conflicts.js'
import { pictureIssues } from './prompt-refs.js'

/** 本地化渲染载荷：按当前语言重建维度名与文案（中文 dimension/message 仍是工具回执与测试真值）。 */
export type ConflictIssueI18n =
  | { readonly kind: 'style'; readonly dimensionId: ConflictDimensionId; readonly userWord: string; readonly styleWord: string }
  | { readonly kind: 'aspect' }
  | { readonly kind: 'camera-motion'; readonly locked: string; readonly motion: string }
  | { readonly kind: 'picture-dangling'; readonly number: number; readonly count: number }
  | { readonly kind: 'too-long'; readonly chars: number; readonly limit: number }
  | { readonly kind: 'style-diluted' }

/** 统一冲突条目（UI 与工具回执共用一种形状）。 */
export interface ConflictIssue {
  readonly code: string
  readonly severity: 'warn' | 'info'
  /** 展示维度（风格沿用原维度名，新增项用中文档位）。 */
  readonly dimension: string
  readonly message: string
  readonly evidence: string
  /** 展示层本地化载荷（缺省 = 仅中文，展示层回退 dimension/message）。 */
  readonly i18n?: ConflictIssueI18n
}

export interface ConflictReportInput {
  readonly prompt: string
  readonly stylePrefix?: string
  readonly cameraPrefix?: string
  readonly pacingPrefix?: string
  /** 参考图张数；缺省 = 不查 Picture dangling（0 = 无参考图时查 dangling）。 */
  readonly refCount?: number
}

/** 正文里「锁死机位」的语汇（与各处 skill 的 locked-off 口径同义）。 */
const LOCKED_CAMERA_WORDS = [
  'Camera completely locked off', 'camera completely locked off',
  'camera is completely static', 'camera holds perfectly still',
  'camera remains completely still', 'no camera movement',
  'static camera', 'locked-off camera', '固定机位', '锁死机位',
]
/**
 * 前缀/节奏里明确的运镜动作词（摄像机参数本身不算运镜）。
 *
 * RV-1211：改为**词边界正则** —— `pan ` 带尾空格匹配不到 `slow pan`（词尾无空格），
 * 裸 `tilt` 又会把 `tilt-shift`（镜头类型，不是运镜）误判成运镜。
 */
const MOTION_PATTERNS: readonly RegExp[] = [
  /\bpush[ -]?in\b/u, /\bpull[ -]?back\b/u, /\bdolly\b/u, /\btruck\b/u,
  /\bpan(?![\w-])/u, /\btilt(?![\w-])/u, /\borbit\b/u, /\btracking\b/u,
  /\bfollow shot\b/u, /\bcrane\b/u, /\bzoom[ -]?in\b/u, /\bcamera moves\b/u,
  /推进/u, /拉远/u, /横移/u, /摇镜/u, /跟拍/u, /环绕/u, /升降/u, /变焦/u, /运镜/u, /快切/u,
]

/** 统一检测：风格 × 正文（收编 detectStyleConflicts）+ 运镜 × 锁定 + 参考位 + 篇幅。 */
export function detectPromptConflicts(input: ConflictReportInput): ConflictIssue[] {
  const issues: ConflictIssue[] = []
  const stylePrefix = input.stylePrefix ?? ''
  const prompt = input.prompt
  const body = prompt.trim()
  // ① 风格 × 正文——直接复用既有检测器（不复制词表、不另造第二套口径）。
  for (const conflict of detectStyleConflicts(stylePrefix, body)) {
    issues.push({
      code: `style-${conflict.dimension}`,
      severity: 'warn',
      dimension: conflict.dimension,
      message: conflict.message,
      evidence: conflict.evidence,
      i18n: conflict.dimensionId === 'aspect'
        ? { kind: 'aspect' }
        : {
            kind: 'style',
            dimensionId: conflict.dimensionId,
            userWord: conflict.userWord ?? '',
            styleWord: conflict.styleWord ?? '',
          },
    })
  }
  // ② 运镜词条 × 正文「锁死机位」约束：典型矛盾「Camera completely locked off」
  //    vs chip 写「push in」。写错两边都不报错，成片必然与文字承诺不符。
  const prefixes = [input.cameraPrefix ?? '', input.pacingPrefix ?? ''].join(' ')
  if (body !== '' && prefixes !== '') {
    const locked = LOCKED_CAMERA_WORDS.find(word => body.toLowerCase().includes(word.toLowerCase()))
    const lower = prefixes.toLowerCase()
    const motion = MOTION_PATTERNS.map(re => lower.match(re)?.[0]).find(hit => hit !== undefined)
    if (locked !== undefined && motion !== undefined) {
      issues.push({
        code: 'camera-locked-vs-motion', severity: 'warn', dimension: '运镜',
        message: `正文写了「${locked}」，但运镜/节奏前缀写了「${motion}」——同一条视频不能既锁死机位又推轨运动，二选一`,
        evidence: locked,
        i18n: { kind: 'camera-motion', locked, motion },
      })
    }
  }
  // ③ `<Picture N>` dangling：复用 prompt-refs 的唯一实现（不另写正则）。
  if (input.refCount !== undefined) {
    const { dangling } = pictureIssues(body, input.refCount)
    for (const number of dangling) {
      issues.push({
        code: 'picture-dangling', severity: 'warn', dimension: '参考位',
        message: `<Picture ${String(number)}> 没有对应的第 ${String(number)} 张参考图（只给了 ${String(input.refCount)} 张）——该标记不会生效`,
        evidence: `<Picture ${String(number)}>`,
        i18n: { kind: 'picture-dangling', number, count: input.refCount },
      })
    }
  }
  // ④ 字数 / 风格占比（软限制，只提示不拦）。
  const chars = promptCharCount(body)
  if (chars > SOFT_PROMPT_LIMIT) {
    issues.push({
      code: 'prompt-too-long', severity: 'info', dimension: '篇幅',
      message: `合成提示词 ${String(chars)} 字，超过约 ${String(SOFT_PROMPT_LIMIT)} 字软限制（仅提示，不拦截）`,
      evidence: '',
      i18n: { kind: 'too-long', chars, limit: SOFT_PROMPT_LIMIT },
    })
  }
  if (stylePrefix.trim() !== '' && stylePrefixRatio(stylePrefix, body) < RATIO_WARN && chars > 0) {
    issues.push({
      code: 'style-diluted', severity: 'info', dimension: '风格权重',
      message: '提示词较长，风格前缀权重可能被稀释',
      evidence: '',
      i18n: { kind: 'style-diluted' },
    })
  }
  return issues
}

/** 只取用户可见文案（发送前回执 / UI 列表共用）。 */
export function conflictLines(issues: readonly ConflictIssue[]): string[] {
  return issues.map(issue => `${issue.dimension}：${issue.message}`)
}

// ── i18n（P6c）：中文 dimension/message 保留为真值；展示层按当前语言取英文 ──

const DIMENSION_EN: Readonly<Record<ConflictDimensionId, string>> = {
  color: 'Color direction',
  light: 'Light and tone',
  depth: 'Depth and framing',
  medium: 'Medium',
  aspect: 'Aspect ratio',
}

/** 冲突条目维度名（按语言）；无本地化载荷时回退中文 dimension。 */
export function conflictDimensionText(issue: ConflictIssue, lang: string): string {
  if (lang !== 'en' || issue.i18n === undefined) return issue.dimension
  switch (issue.i18n.kind) {
    case 'style': return DIMENSION_EN[issue.i18n.dimensionId]
    case 'aspect': return 'Aspect ratio'
    case 'camera-motion': return 'Camera motion'
    case 'picture-dangling': return 'Reference slots'
    case 'too-long': return 'Length'
    case 'style-diluted': return 'Style weight'
  }
}

/** 冲突条目说明（按语言）；无本地化载荷时回退中文 message。 */
export function conflictMessageText(issue: ConflictIssue, lang: string): string {
  if (lang !== 'en' || issue.i18n === undefined) return issue.message
  const payload = issue.i18n
  switch (payload.kind) {
    case 'style': {
      const dimension = DIMENSION_EN[payload.dimensionId].toLowerCase()
      return `Your prompt says "${payload.userWord}", the opposite of this style's ${dimension} (${payload.styleWord}) — pick one`
    }
    case 'aspect': return 'The style description should not include aspect-ratio information'
    case 'camera-motion':
      return `The prompt says "${payload.locked}" but the camera/pacing prefix says "${payload.motion}" — one video cannot both lock the camera and move it; pick one`
    case 'picture-dangling':
      return `<Picture ${payload.number}> has no matching reference image #${payload.number} (only ${payload.count} supplied) — this tag will have no effect`
    case 'too-long':
      return `Composited prompt is ${payload.chars} chars, over the soft limit of about ${payload.limit} (warning only, not blocked)`
    case 'style-diluted':
      return 'The prompt is long; the style prefix weight may be diluted'
  }
}
