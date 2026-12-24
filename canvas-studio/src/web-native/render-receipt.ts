/**
 * `web_render_shot` 的回执与两道门（CV-500 · T-20）。
 *
 * ## 为什么回执字段要单独一层
 *
 * §6.2 点名要求回执含七个字段（预检结果 / 帧数 / 时长真值 / 产物路径 / 实际编码分辨率 /
 * 码率 / 路线标注）。这七项里有四项**不是「渲染器知道的值」**：
 *
 * - 时长真值：编码器只知道自己喂了几帧，容器里的实际时长要 ffprobe 复核
 *   （H3 按时长量化输出的老教训：请求 5s 实际 5.167s）；
 * - 实际编码分辨率：A/C 档切换（决策 I 的降级）会改它，回执必须报**实际**而不是声明值；
 * - 码率：`size*8/duration`，不是 crf；体积随内容复杂度波动三个数量级，只能提示不能当闸；
 * - 路线标注：A/B 对照时这行是判据的一部分（「这条片走的是 web-native 不是 Remotion」）。
 *
 * 把这些塞进渲染主流程，会让「回执缺字段」这种缺陷只能靠真渲一次才发现。抽出来之后
 * 全部可单测，且渲染器只负责把事实填进来。
 *
 * ## 两道门
 *
 * 1. **预检门**：`preflight.ok === false` ⇒ **不启动渲染**（`shouldStartRender`）。文档
 *    §15.3 T-20 明写，理由是渲一镜 4K 要 2 分钟，拿它去验一条已知会错的页是纯浪费；
 * 2. **取消门**：渲染中取消 ⇒ 60s 内释放窗口 / 子进程零残留 / 临时产物清理 / 工单回可派发。
 *    这是四个可观测事实，`judgeCancelRelease` 一次判全。
 */

import type { PreflightResult } from './preflight.js'
import { timingLines, type RenderTimings } from './render-timing.js'

/** 路线标注（回执里那一行「这条片是谁渲的」）。 */
export const ROUTE_LABEL = 'web-native（内置 Chromium 逐帧）'

/** 工具层 `quality` 三档 → 编码档位。 */
export type RenderQuality = 'high' | 'standard' | 'draft'

export interface RenderPlan {
  /** A 档 = 2x 直出 4K；C 档 = 1x 原生（「快速草稿」）。B 档降采样已取消（§6.2）。 */
  readonly tier: 'A-4k' | 'C-1080p'
  readonly encodeQuality: 'high' | 'standard'
  /** 抓帧窗口相对画幅的倍数：A=2 / C=1（与 `planWindow` 的 supersize 口径一致）。 */
  readonly captureScale: 2 | 1
  readonly label: string
}

/**
 * 档位决策（**唯一入口**，别再在调用方各判一次）。
 *
 * `draft` 直接落 C 档（1x 原生）而不是 2x 抓帧后降采样 —— 后者实测更慢 7.7s（§6.2 表）。
 */
export function renderPlanOf(quality: RenderQuality = 'high'): RenderPlan {
  if (quality === 'draft') {
    return { tier: 'C-1080p', encodeQuality: 'standard', captureScale: 1, label: 'C 档（1x 采集 / 快速草稿）' }
  }
  return {
    tier: 'A-4k',
    encodeQuality: quality === 'standard' ? 'standard' : 'high',
    captureScale: 2,
    label: quality === 'standard' ? 'A 档（2x 采集超采样 / crf23）' : 'A 档（2x 采集超采样 / crf18）',
  }
}

/** `quality` 入参归一（模型常写大写或写中文同义词；不认识就说清楚，不静默取默认）。 */
export function parseRenderQuality(raw: unknown): { quality: RenderQuality; fellBack: boolean } {
  if (raw === undefined || raw === null || raw === '') return { quality: 'high', fellBack: false }
  const text = String(raw).trim().toLowerCase()
  if (text === 'high' || text === '高' || text === '高清') return { quality: 'high', fellBack: false }
  if (text === 'standard' || text === '中' || text === '标准') return { quality: 'standard', fellBack: false }
  if (text === 'draft' || text === '低' || text === '草稿' || text === '快速草稿') return { quality: 'draft', fellBack: false }
  return { quality: 'high', fellBack: true }
}

export interface PreflightGate {
  /** 能不能启动渲染。 */
  readonly start: boolean
  /** 挡住的规则行（`WN-xx 标签：详情`）；能启动时为空数组。 */
  readonly blockers: readonly string[]
  /** 一句话（工具回执直接用）。 */
  readonly note: string
}

/**
 * 预检门：**有 error 级失败就不启动渲染**。
 *
 * warning 与 skipped 都不挡（WN-08 seek 幂等静态恒 skipped，拿它挡等于全片渲不了）。
 */
export function shouldStartRender(preflight: PreflightResult): PreflightGate {
  if (preflight.ok) {
    return { start: true, blockers: [], note: '预检全过' }
  }
  return {
    start: false,
    blockers: preflight.errors,
    note: `预检未过 ${String(preflight.errors.length)} 条，**未启动渲染**（不拿 2 分钟去验一条已知会错的页）：`
      + preflight.errors.join('；'),
  }
}

/** 码率（Mbps，1 Mb = 1e6 bit —— 与播放器/交付卡同一口径，不用 MiB）。 */
export function bitrateMbps(bytes: number, seconds: number): number {
  if (!Number.isFinite(bytes) || !Number.isFinite(seconds) || seconds <= 0 || bytes < 0) return 0
  return Math.round((bytes * 8) / seconds / 1e6 * 100) / 100
}

/** 回执事实（渲染器只管填这些；文案由 `receiptLines` 生成）。 */
export interface RenderReceipt {
  readonly shot: string
  readonly preflightOk: boolean
  readonly preflightErrors: readonly string[]
  readonly frames: number
  /** 容器真值（ffprobe）；探不到时回退 `frames / fps` 并置 `durationProbed=false`。 */
  readonly durationSeconds: number
  readonly durationProbed: boolean
  readonly outputPath: string
  readonly width: number
  readonly height: number
  readonly bytes: number
  readonly bitrateMbps: number
  readonly plan: RenderPlan
  /** 窗口是否降级到 1x（决策 G：降级必须留痕，不许静默）。 */
  readonly degraded: boolean
  readonly degradeReason?: string | undefined
  readonly coverPath?: string | undefined
  readonly elapsedMs: number
  /**
   * B4-1 逐段计时。可选：回执的**七字段判据**（T-20）不含它，缺了不影响「回执合格」；
   * 只在真渲染路径上填 —— 测试与探针构造的假回执不必伪造时间分布。
   */
  readonly timings?: RenderTimings | undefined
  readonly route: string
}

/**
 * 回执正文（**七字段齐全**是 T-20 判据；顺序固定便于人眼与测试同时核对）。
 */
export function receiptLines(receipt: RenderReceipt): string[] {
  const lines = [
    `**路线**：${receipt.route}`,
    `**预检**：${receipt.preflightOk
      ? '全过'
      : `未过 ${String(receipt.preflightErrors.length)} 条 —— ${receipt.preflightErrors.join('；')}`}`,
    `**帧数**：${String(receipt.frames)}`,
    `**时长（真值）**：${receipt.durationSeconds.toFixed(3)}s`
      + `${receipt.durationProbed ? '' : '（⚠ ffprobe 未探到，按帧数/帧率推算）'}`,
    `**产物**：${receipt.outputPath}`,
    `**实际编码分辨率**：${String(receipt.width)}×${String(receipt.height)}（${receipt.plan.label}）`,
    `**码率**：${receipt.bitrateMbps.toFixed(2)} Mbps（${(receipt.bytes / 1024 / 1024).toFixed(2)}MB）`,
    `**耗时**：${(receipt.elapsedMs / 1000).toFixed(1)}s`,
  ]
  if (receipt.degraded) {
    lines.push(`**⚠ 降级到 1x**：${receipt.degradeReason ?? '原因未记录'}（成片分辨率按实际值交付，不要声称 4K）`)
  }
  if (receipt.coverPath !== undefined) lines.push(`**封面**：${receipt.coverPath}`)
  if (receipt.timings !== undefined) lines.push(...timingLines(receipt.timings))
  return lines
}

/** 取消失效的最长释放时间（§15.3 T-20 判据：60s 内释放窗口）。 */
export const CANCEL_RELEASE_BUDGET_MS = 60_000

/** 一次渲染结果的「能不能当这一镜的成片用」三要素（`RenderShotOutcome` 天然满足）。 */
export interface BindableFacts {
  readonly ok: boolean
  readonly cancelled: boolean
  readonly receipt?: unknown
}

export interface BindableVerdict {
  /** true ⇒ 允许绑分镜托盘 / 首帧封面 / 抽帧拼版图。 */
  readonly bind: boolean
  /** 不绑时的回执行（**没出片**时为空：预检/取消各有一条自有文案，不重复报）。 */
  readonly note: string
}

/**
 * 成片能不能绑进分镜卡（T-22 自动绑卡的前置判据）。
 *
 * ## 为什么 `ok:false` 不能绑
 *
 * `ok` 为 false 的两种情形是「管道中途丢帧」与「部分帧 seek 回执未过」—— 文件确实写出来了，
 * 但画面可能个别帧错位。绑进托盘意味着它成为「这一镜的成片」，封面与拼版图也跟着落卡；
 * 用户之后点开看到的就是这份不确定的片子。回执已经要求重跑，绑卡必须跟着一起停。
 */
export function judgeBindableRender(outcome: BindableFacts): BindableVerdict {
  // 没出片（预检未过 / 取消 / 就绪或几何失败）：调用方已有对应文案，这里不抢话。
  if (outcome.receipt === undefined || outcome.cancelled) return { bind: false, note: '' }
  if (outcome.ok) return { bind: true, note: '' }
  return {
    bind: false,
    note: '⚠ 成片不完整（帧数不足或 seek 回执未过）—— **未绑分镜托盘/封面**：'
      + '盘上这份别当这一镜的成片，按上面的告警修好后重渲一次即会自动绑卡。',
  }
}

export interface CancelFacts {
  /** 从发出取消到工具返回的墙钟毫秒。 */
  readonly elapsedMs: number
  /** 隐藏窗口是否已销毁（`isDestroyed()`）。 */
  readonly windowReleased: boolean
  /** ffmpeg 子进程是否还有活的（`kill(pid, 0)` 那一层由调用方判）。 */
  readonly childAlive: boolean
  /** 临时产物（半截 mp4 / 中间 png）是否已清掉。 */
  readonly tempCleaned: boolean
  /** 工单是否回到可派发（未占着渲染槽）。 */
  readonly jobRequeued: boolean
}

export interface CancelVerdict {
  readonly ok: boolean
  readonly issues: readonly string[]
}

/**
 * 取消是否「干净」（四个事实逐个判，不合并成一个布尔 —— 排查要知道是哪个漏了）。
 */
export function judgeCancelRelease(facts: CancelFacts): CancelVerdict {
  const issues: string[] = []
  if (facts.elapsedMs > CANCEL_RELEASE_BUDGET_MS) {
    issues.push(`释放用了 ${(facts.elapsedMs / 1000).toFixed(1)}s，超过 ${String(CANCEL_RELEASE_BUDGET_MS / 1000)}s 预算`)
  }
  if (!facts.windowReleased) issues.push('隐藏窗口未销毁（下次渲染会撞「窗口已存在」或堆内存）')
  if (facts.childAlive) issues.push('ffmpeg 子进程仍活着（零残留不成立）')
  if (!facts.tempCleaned) issues.push('临时产物未清理（半截 mp4 会让下一次渲染的 `-y` 覆盖失败或留脏帧）')
  if (!facts.jobRequeued) issues.push('工单未回到可派发（渲染槽被占，后续单排不上）')
  return { ok: issues.length === 0, issues }
}
