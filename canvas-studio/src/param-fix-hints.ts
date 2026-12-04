/**
 * 参数错 → 当场给可抄的正确写法（对标 HyperFrames `check --json` 的 `Fix:` 行）。
 *
 * ## 为什么单独一层
 *
 * 真机 8 秒片 81 分钟里，91.6% 是模型推理，前 17 分钟全在 grep 源码确认
 * 「这个参数该传什么形态」。原因是失败调用只说 `quality 非法` / `x 非法（只允许…）`
 * 这类**判错但不给正确答案**的文案，模型只能翻实现猜写法，猜出来的经常还是错的。
 *
 * HyperFrames 的做法是每条 violation 都带一行 `Fix:`。本模块把这条纪律收成
 * 一张按文案特征匹配的规则表：命中就追加一句可直接复制的参数写法，未命中
 * **逐字保留原文案**（不改码、不改其它错误的行为）。
 *
 * ## 约束
 *
 * - 纯函数、零依赖、不抛错——挂在产生错误文案的路径上，不能反过来制造失败。
 * - 只认既有的错误文案特征；新错误要加 Fix 就在这里登记一条规则。
 * - 文案是给 agent 抄的，不承诺用户可读；与错误系统的 audience 声明无关。
 */

interface FixRule {
  /** 命中已有错误文案的特征（宁可窄，不可把无关错误也贴上 Fix）。 */
  readonly pattern: RegExp
  /** 可直接复制的写法。 */
  readonly fix: string
}

const FIX_RULES: readonly FixRule[] = [
  {
    pattern: /quality 非法/u,
    fix: '可抄写法：quality: "high"（交付档）；先 "draft" 看节奏，通过后再 "high"，每一档只渲一次。',
  },
  {
    pattern: /只允许 \[A-Za-z0-9_-\]/u,
    fix: '可抄写法：shotId: "shot-1"（只用字母 / 数字 / 连字符 / 下划线，1–64 字符；改稿覆盖写同一个 id）。',
  },
  {
    pattern: /必须是 \/canvas-studio\/assets\/ 同源 URL/u,
    fix: '可抄写法：src 直接抄 tts_narration 返回值里的同源 URL（形如 /canvas-studio/assets/<projectId>/<file>），不要写 @ref[...] 或节点 id。',
  },
]

/** 命中时返回可抄写法，否则 `null`（调用方据此决定要不要改原文案）。 */
export function paramFixHint(message: string): string | null {
  for (const rule of FIX_RULES) {
    if (rule.pattern.test(message)) return rule.fix
  }
  return null
}

/** 给错误文案追加一行 `Fix`；未命中时原文案逐字不变。 */
export function withParamFixHint(message: string): string {
  const hint = paramFixHint(message)
  return hint === null ? message : `${message}\n${hint}`
}
