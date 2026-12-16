/**
 * 多镜串接（CV-500 · T-21）：`-f concat -c copy`，**不走 `compose_video`**。
 *
 * ## 为什么不用 `compose_video`
 *
 * 那条链会把输入按 25fps 时间基重采样，而 web-native 的每一镜都是 30fps 定帧渲染的产物。
 * 重采样会：① 让「第 N 帧 = HTML 在第 N 帧的样子」这条等价关系断掉（A/B 对照直接失效）；
 * ② 无谓地重编一遍，画质与耗时双输。concat 解复用器 + `-c copy` 是零重编码的接法，
 * 前提是**所有分镜参数一致** —— 所以参数一致性检查是本模块的主要职责。
 *
 * ## 判据（§15.3 T-21）
 *
 * - 总时长 = 各镜之和 **±1 帧**（0.033s @30fps）：concat 会在段边界按帧对齐，多/少一帧是
 *   正常量化误差，多到两帧说明有段时长声明错了；
 * - 帧率仍是 30，无重采样：成片 fps 与输入 fps 相等。
 *
 * ## 为什么要单独写「一致性检查」
 *
 * A 档 4K 与 C 档 1080p 混在一起、或者 16:9 片子里插一镜 9:16，concat 会直接失败
 * （或更糟：静默产出错帧）。这类混合在真机上很常见（某一镜编码超时降级了），
 * 所以错误信息必须点名**哪一镜**不一样、该怎么修。
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { throwError } from '../error-system.js'
import { probeMediaInfo, runFfmpeg } from '../ffmpeg-run.js'

/** 一段待串接的分镜（参数来自各路探测，不是调用方口述）。 */
export interface TimelineSegment {
  readonly shotId: string
  readonly path: string
  readonly width: number
  readonly height: number
  readonly fps: number
  readonly durationSeconds: number
}

export interface TimelinePlan {
  readonly ok: boolean
  /** 不一致/缺失的具体说明（点名到镜）。 */
  readonly issues: readonly string[]
  readonly width: number | undefined
  readonly height: number | undefined
  readonly fps: number | undefined
  readonly totalSeconds: number
}

/** 从 `ffmpeg -i` 的 stderr 读视频流帧率（`23.98 fps` / `30 fps`）。探不到返回 0。 */
export function parseFfmpegFps(stderr: string): number {
  const line = stderr.split('\n').find((entry) => /Video:/.test(entry)) ?? ''
  const match = /([\d.]+)\s*fps/u.exec(line)
  if (match === null) return 0
  const value = Number(match[1])
  return Number.isFinite(value) ? value : 0
}

/**
 * 一致性检查：尺寸与帧率必须**全部相同**（concat `-c copy` 的硬前提）。
 *
 * 空列表、缺文件都算 issue（工具层据此拒跑，别把 ffmpeg 的报错原样丢给模型）。
 */
export function planTimeline(segments: readonly TimelineSegment[]): TimelinePlan {
  const issues: string[] = []
  if (segments.length === 0) {
    issues.push('没有可串接的分镜（shotIds 为空）')
    return { ok: false, issues, width: undefined, height: undefined, fps: undefined, totalSeconds: 0 }
  }
  const first = segments[0] as TimelineSegment
  for (const segment of segments) {
    if (segment.width !== first.width || segment.height !== first.height) {
      issues.push(`\`${segment.shotId}\` 尺寸 ${String(segment.width)}×${String(segment.height)} ≠ `
        + `\`${first.shotId}\` 的 ${String(first.width)}×${String(first.height)}（多半是某镜走了 1x 降级 —— 重渲成同一档再拼）`)
    }
    if (Math.abs(segment.fps - first.fps) > 0.01) {
      issues.push(`\`${segment.shotId}\` 帧率 ${String(segment.fps)} ≠ \`${first.shotId}\` 的 ${String(first.fps)}（concat 不重采样，帧率必须一致）`)
    }
    if (segment.durationSeconds <= 0) {
      issues.push(`\`${segment.shotId}\` 时长探测为 0（文件坏或还没渲染完）`)
    }
    if (!existsSync(segment.path)) {
      issues.push(`\`${segment.shotId}\` 产物不存在：${segment.path}`)
    }
  }
  const totalSeconds = segments.reduce((sum, segment) => sum + segment.durationSeconds, 0)
  return {
    ok: issues.length === 0,
    issues,
    width: first.width,
    height: first.height,
    fps: first.fps,
    totalSeconds: Math.round(totalSeconds * 1000) / 1000,
  }
}

/** 一帧的秒数（判据的容差单位）。 */
export function frameSeconds(fps: number): number {
  return fps > 0 ? 1 / fps : 0
}

/** mtime 比较的容差：同一次操作里「写 HTML → 渲 mp4」，文件系统时间戳精度可能只到秒。 */
export const SEGMENT_STALE_TOLERANCE_MS = 2_000

export interface SegmentReuseFacts {
  /** 该镜的 mp4 是否已经在盘上。 */
  readonly mp4Exists: boolean
  /** mp4 与源页面（index.html）的 mtime（毫秒）；任一不可读 = 判不出。 */
  readonly mp4MtimeMs?: number | undefined
  readonly htmlMtimeMs?: number | undefined
  /**
   * `data.json` / `tokens.css` 的 mtime（毫秒，CV-502 · S2）。
   *
   * 渲染注入读的是**盘上 data.json**、样式读的是 **tokens.css**：只改一句文案、换一个
   * 全局色，`index.html` 一个字节都不动，画面却变了。旧判定只比 index.html，这类镜会被
   * 当成「复用现成成片」拼进新片 —— 回执写着「复用」，用户看到的却是上一版的文字。
   */
  readonly dataMtimeMs?: number | undefined
  readonly tokensMtimeMs?: number | undefined
  /** 镜目录 `assets/**` 的最新 mtime（2026-12-16 · R4：换素材也要重渲）。 */
  readonly assetMtimeMs?: number | undefined
}

export interface SegmentReuseVerdict {
  /** true ⇒ 直接用现成 mp4；false ⇒ 必须先重渲这一镜。 */
  readonly reuse: boolean
  readonly note: string
}

/**
 * 「现成 mp4 还能不能拿来拼片」的判据。
 *
 * ## 为什么不能只看「文件存在」
 *
 * 改稿循环是「写 HTML → 预览 → 再写 → 出片」。若上一轮的 mp4 还在，而 HTML 已经改过，
 * 直接复用就是把**旧画面**拼进新片：回执写着「已渲 N 帧」，用户看到的却是上一版。
 * 这类错误比缺文件更贵 —— 它看起来成功了。所以判据是 mtime 先后，不是存在与否。
 *
 * 参与比较的是**三份会改变画面的源文件**：index.html、data.json、tokens.css，任一比 mp4
 * 新就要重渲，回执点名是哪几份改过。
 */
export function judgeSegmentReuse(facts: SegmentReuseFacts): SegmentReuseVerdict {
  if (!facts.mp4Exists) return { reuse: false, note: '还没有成片，先渲这一镜' }
  const mp4MtimeMs = facts.mp4MtimeMs
  const sources: ReadonlyArray<readonly [string, number | undefined]> = [
    ['index.html', facts.htmlMtimeMs],
    ['data.json', facts.dataMtimeMs],
    ['tokens.css', facts.tokensMtimeMs],
    ['assets/**', facts.assetMtimeMs],
  ]
  const comparable = mp4MtimeMs === undefined
    ? []
    : sources.filter((entry): entry is readonly [string, number] => entry[1] !== undefined)
  if (comparable.length === 0) {
    return { reuse: true, note: '复用现成成片（源页面时间不可比）' }
  }
  const changed = comparable
    .filter(([, mtimeMs]) => mtimeMs - (mp4MtimeMs as number) > SEGMENT_STALE_TOLERANCE_MS)
    .map(([name]) => name)
  if (changed.length === 0) return { reuse: true, note: '复用现成成片' }
  return {
    reuse: false,
    note: `镜页在上次渲染之后改过（${changed.join('、')} 比 mp4 新）⇒ 重渲这一镜，不拿旧画面拼片`,
  }
}

/** 产物档位（CV-502 · J4）：draft = 1x 原生，full = 2x 直出，unknown = 判不出。 */
export type ArtifactTier = 'draft' | 'full' | 'unknown'

export interface ArtifactTierVerdict {
  readonly tier: ArtifactTier
  readonly note: string
}

/**
 * 按「产物尺寸 vs 画幅」推断现成 mp4 是哪一档。
 *
 * 为什么只能推断：`web_render_shot` 的回执不落盘、历史渲染事件也不带档位（J4 之前）。
 * 1x = 草稿档或 Retina 降级档，2x = 正式档；其它尺寸（自定义 scale / 旧版本）判不出，
 * 判不出就不升级、只提示 —— 猜错会把用户满意的片子无谓重渲一遍。
 */
export function judgeArtifactTier(
  artifact: { readonly width: number; readonly height: number },
  canvas: { readonly width: number; readonly height: number },
): ArtifactTierVerdict {
  const { width, height } = artifact
  if (!(width > 0) || !(height > 0)) {
    return { tier: 'unknown', note: '产物尺寸探测为 0，判不出档位' }
  }
  if (width === canvas.width && height === canvas.height) {
    return { tier: 'draft', note: `产物 ${String(width)}×${String(height)} 是画幅原生 1x（草稿档或降级档）` }
  }
  if (width === canvas.width * 2 && height === canvas.height * 2) {
    return { tier: 'full', note: `产物 ${String(width)}×${String(height)} 是画幅 2x（正式档）` }
  }
  return {
    tier: 'unknown',
    note: `产物 ${String(width)}×${String(height)} 既不是画幅 1x 也不是 2x，判不出档位`,
  }
}

export interface DurationVerdict {
  readonly ok: boolean
  readonly deltaFrames: number
  readonly detail: string
}

/**
 * 总时长判据：成片时长必须落在「各镜之和 ±1 帧」。
 *
 * 容差用帧算而不是用秒算：0.05s 在 30fps 是 1.5 帧、在 60fps 是 3 帧 —— 用秒做容差等于
 * 帧率越高越松，那不是判据。
 */
export function judgeConcatDuration(expectedSeconds: number, probedSeconds: number, fps: number): DurationVerdict {
  const frame = frameSeconds(fps)
  if (frame === 0) {
    return { ok: false, deltaFrames: 0, detail: '帧率未知，无法按帧判时长' }
  }
  const deltaSeconds = probedSeconds - expectedSeconds
  const deltaFrames = Math.round(deltaSeconds / frame)
  const detail = `期望 ${expectedSeconds.toFixed(3)}s，实测 ${probedSeconds.toFixed(3)}s`
    + `（差 ${deltaFrames >= 0 ? '+' : ''}${String(deltaFrames)} 帧，容差 ±1 帧）`
  return { ok: Math.abs(deltaSeconds) <= frame * 1.5, deltaFrames, detail }
}

/** ffconcat 里的路径转义：单引号是分隔符，必须 `'\''` 收尾再续。 */
export function escapeConcatPath(path: string): string {
  return path.replace(/'/gu, "'\\''")
}

/** `concat` 列表文件正文（`-safe 0` 下允许绝对路径）。 */
export function concatListContent(paths: readonly string[]): string {
  return `${paths.map((path) => `file '${escapeConcatPath(path)}'`).join('\n')}\n`
}

/** concat 的 ffmpeg 参数（零重编码；`-c copy` 是这条判据的核心）。 */
export function concatArgs(listPath: string, outputPath: string): string[] {
  return [
    '-y',
    '-hide_banner',
    '-loglevel', 'error',
    '-f', 'concat',
    '-safe', '0',
    '-i', listPath,
    '-c', 'copy',
    // 音轨由 mux 阶段给（T-23）；这里只接画面，避免把某镜的静音轨拼进来。
    '-an',
    '-movflags', '+faststart',
    outputPath,
  ]
}

export interface ConcatOptions {
  readonly segments: readonly TimelineSegment[]
  readonly outputPath: string
  readonly ffmpegPath: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal | undefined
}

export interface ConcatResult {
  readonly outputPath: string
  readonly bytes: number
  readonly probedSeconds: number
  readonly expectedSeconds: number
  readonly width: number
  readonly height: number
  readonly fps: number
  readonly verdict: DurationVerdict
  readonly listPath: string
}

/**
 * 真串接。列表文件写在输出目录里（**用后即删**：它是实现细节，不该留在交付目录）。
 */
export async function concatTimeline(options: ConcatOptions): Promise<ConcatResult> {
  const plan = planTimeline(options.segments)
  if (!plan.ok) {
    throwError('CS-WEB-004', { detail: `分镜参数不一致，不能零重编码串接：${plan.issues.join('；')}` })
  }
  const outDir = dirname(options.outputPath)
  await mkdir(outDir, { recursive: true })
  const listPath = join(outDir, `.concat-${String(Date.now())}.txt`)
  await writeFile(listPath, concatListContent(options.segments.map((segment) => segment.path)), 'utf8')
  try {
    const run = await runFfmpeg(
      options.ffmpegPath,
      concatArgs(listPath, options.outputPath),
      options.timeoutMs ?? 120_000,
      options.signal,
    )
    if (run.code !== 0) {
      throwError('CS-WEB-006', { detail: `concat 失败 exit ${String(run.code)}：${run.stderr.slice(-400)}` })
    }
  } finally {
    await unlink(listPath).catch(() => undefined)
  }
  const info = await probeMediaInfo(options.outputPath, options.ffmpegPath)
  const fps = plan.fps ?? 0
  const size = (await stat(options.outputPath)).size
  return {
    outputPath: options.outputPath,
    bytes: size,
    probedSeconds: info.duration,
    expectedSeconds: plan.totalSeconds,
    width: info.width ?? plan.width ?? 0,
    height: info.height ?? plan.height ?? 0,
    fps,
    verdict: judgeConcatDuration(plan.totalSeconds, info.duration, fps),
    listPath,
  }
}

/** 探测一段成片的「参数三件套 + 时长」（串接前必须先探，别信调用方口述）。 */
export async function probeSegment(
  shotId: string,
  path: string,
  ffmpegPath: string,
): Promise<TimelineSegment> {
  const info = await probeMediaInfo(path, ffmpegPath)
  // fps 不在 `probeMediaInfo` 的返回里（那个结构服务的是生成侧），单独再跑一次 `-i` 读帧率。
  const run = await runFfmpeg(ffmpegPath, ['-hide_banner', '-i', path], 30_000)
  const fps = parseFfmpegFps(run.stderr)
  return {
    shotId,
    path,
    width: info.width ?? 0,
    height: info.height ?? 0,
    fps,
    durationSeconds: info.duration,
  }
}

/** 读一份 mp4 的字节数（回执用；文件不在就返回 0）。 */
export async function fileBytes(path: string): Promise<number> {
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

/**
 * 成片输出文件名归一（CV-525）：`outputName` 缺视频扩展名时补 `.mp4`。
 *
 * 2026-12-15 真机：传 `outputName: "ice-bubbles-15s"`（没写 `.mp4`），一路拼到
 * `concatTimeline` 才被 ffmpeg 以「Unable to find a suitable output format」拒掉，
 * 白跑一次 S4 调用。这里在参数解析阶段就地规范化：已有 `.mp4` 原样；其他情况
 * （无扩展名 / 其他视频扩展名）一律补 / 改为 `.mp4`。空值回落缺省名。
 */
export function normalizeTimelineOutputName(raw: string, shotCount: number): string {
  const fallback = `timeline-${String(shotCount)}shots.mp4`
  const trimmed = raw.trim()
  if (trimmed === '') return fallback
  if (/\.mp4$/iu.test(trimmed)) return trimmed
  return `${trimmed.replace(/\.(?:mov|m4v|mkv|webm|avi)$/iu, '')}.mp4`
}

/** 读文本（测试与排障用）。 */
export async function readText(path: string): Promise<string> {
  return await readFile(path, 'utf8')
}

/** 回执七字段里的「路线标注」在本链路的形态。 */
export const TIMELINE_ROUTE_LABEL = 'web-native concat（零重编码，未经 compose_video）'
