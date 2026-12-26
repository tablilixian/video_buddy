/**
 * Host 侧硬字幕烧录（把 `subtitle_burn` 从占位转正的真实能力）。
 *
 * ## 为什么存在
 *
 * 此前 `subtitle_burn` 是占位工具：用户要字幕时模型只能自己拼 ffmpeg 命令 —— 与
 * BUG-002 音频裁切同款「能力没入口」现场。这里把「结构化字幕数组 → ASS → ffmpeg
 * libass 硬烧」收成一个可单测的纯能力：入参是**项目资产文件名 + 字幕行**（不是 URL、
 * 不是节点引用 —— 引用解析在工具层），出参是新视频资产。落画布节点由工具层负责
 * （与 compose_video / cut_audio 同构：能力模块只管产物，节点与血缘归工具）。
 *
 * ## 样式（短视频双语风格：英文小字在上、中文大字在下）
 *
 * ASS 样式表固化在此，不散落：英文 Arial Rounded 26px 白字在上（MarginV=77），中文
 * PingFang SC 38px 白字在下（MarginV=30），粗黑描边、无阴影、底部居中。两行用独立
 * Style 定位，字号/描边/边距互不干扰。以 PlayResY=864 为基准（原 1080 稿 ×0.8），
 * 横竖屏等比。随包 ffmpeg 三档实测带 libass + fontconfig，中文能正确选到字体；
 * Windows 无 PingFang SC / Arial Rounded 时按 fontconfig 回退到系统中英文字体。
 *
 * ## 两个刻意的选择
 *
 * 1. **ASS 相对定位**：PlayResY 固定 864，PlayResX 按视频宽高比换算（libass 以 Y 轴
 *    为缩放基准，ScaledBorderAndShadow=yes），同一份字号在横屏 / 竖屏相对高度一致 ——
 *    竖屏 480×864 与原成片逐字复刻，横屏 1920×1080 自动等比。
 * 2. **字幕文本转义是硬要求**：ASS 的 `\` `{}` 是覆盖标签语法，用户文案含这些字符时
 *    不转义会渲染错乱甚至吞掉整行。`escapeAssText` 是唯一转义点。
 */
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { classifyFile, MEDIA_KIND_LABEL } from './media-extension.js'
import { FFMPEG_TIMEOUT_MS, FfmpegTimeoutError, probeMediaInfo, resolveFfmpegPath, runFfmpeg } from './ffmpeg-run.js'
import type { ProjectRegistry } from './projects.js'
import { newAssetId } from './config.js'
import { throwError } from './error-system.js'
import { isAssetFileName, resolveAssetPathIn } from './asset-path.js'
import { recordAssetHistory } from './asset-history.js'
import './errors/catalog.js'

/** 烧录产物扩展名（与 `-c:v libx264` 输出一致）。 */
export const SUBTITLE_BURN_OUTPUT_EXT = 'mp4'

/** ASS 虚拟画布高度基准（原成片 480×864 的 Y）；PlayResX 按视频宽高比换算。 */
const ASS_PLAY_RES_Y = 864

/** 单行字幕。start/end 单位秒；en / zh 至少给一个（两个都给 = 中英双字幕）。 */
export interface SubtitleCue {
  readonly start: number
  readonly end: number
  readonly en?: string
  readonly zh?: string
}

/** 烧录入参（文件名已在工具层解析为项目资产名）。 */
export interface SubtitleBurnInput {
  /** 项目 `assets/` 下的视频文件名（纯文件名，不是路径、不是 URL）。 */
  readonly file: string
  /** 字幕行（按时间顺序）。逐行生成 Dialogue；两语种都给时同起止各一条。 */
  readonly cues: readonly SubtitleCue[]
}

/** 烧录产物。 */
export interface SubtitleBurnResult {
  readonly url: string
  readonly assetFile: string
  /** 成片真实时长（秒；探测失败回退源视频时长，两者都未知为 0）。 */
  readonly duration: number
  readonly cueCount: number
  readonly width?: number
  readonly height?: number
  readonly warnings?: readonly string[]
}

/** ASS 样式表（原成片逐字复刻，唯一定义点）。 */
const ASS_STYLE_HEADER = [
  '[Script Info]',
  'ScriptType: v4.00+',
  'PlayResX: 480',
  `PlayResY: ${String(ASS_PLAY_RES_Y)}`,
  'WrapStyle: 2',
  'ScaledBorderAndShadow: yes',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  'Style: EN,Arial Rounded MT Bold,26,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,0,2,30,30,77,1',
  'Style: ZH,PingFang SC,38,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2.4,0,2,30,30,30,1',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
]

/** 秒 → ASS 时间戳 `H:MM:SS.cc`（厘秒两位）。负数 / 非有限数按 0 处理。 */
export function assTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  return `${String(hours)}:${String(minutes).padStart(2, '0')}:${secs.toFixed(2).padStart(5, '0')}`
}

/**
 * ASS 文本转义（唯一转义点）。`\` `{}` 是 libass 覆盖标签语法，必须转义；换行转
 * `\N`。顺序要紧：先处理 `\` 自身，否则后续插入的反斜杠会被二次转义。
 */
export function escapeAssText(text: string): string {
  return text
    .replace(/\\/gu, '\\\\')
    .replace(/\{/gu, '\\{')
    .replace(/\}/gu, '\\}')
    .replace(/\r\n|\r|\n/gu, '\\N')
}

/**
 * 纯函数：字幕数组 → 完整 ASS 文本（可单测，不碰文件系统）。
 *
 * @param playResX 虚拟画布宽度；缺省 480（竖屏原片）。工具层按探测的视频宽高比换算。
 * @throws 字幕行非法（起止非数字 / end ≤ start / 文本为空 / 两语种都没有）
 */
export function buildAss(cues: readonly SubtitleCue[], playResX = 480): string {
  const header = ASS_STYLE_HEADER.map((line) => (line === 'PlayResX: 480' ? `PlayResX: ${String(playResX)}` : line))
  const lines: string[] = [...header]
  for (const [index, cue] of cues.entries()) {
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end)) {
      throwError('CS-USER-ERR', { message: `第 ${index + 1} 行字幕的起止时间必须是数字`, detail: `cue ${index}: ${JSON.stringify(cue)}` })
    }
    if (cue.start < 0 || cue.end <= cue.start) {
      throwError('CS-USER-ERR', { message: `第 ${index + 1} 行字幕时间无效：起点须 ≥0 且终点须大于起点（${cue.start} → ${cue.end}）`, detail: `cue ${index}: bad range` })
    }
    const en = typeof cue.en === 'string' ? cue.en.trim() : ''
    const zh = typeof cue.zh === 'string' ? cue.zh.trim() : ''
    if (en === '' && zh === '') {
      throwError('CS-USER-ERR', { message: `第 ${index + 1} 行字幕没有文本：en / zh 至少填一个`, detail: `cue ${index}: empty text` })
    }
    const start = assTimestamp(cue.start)
    const end = assTimestamp(cue.end)
    if (en !== '') lines.push(`Dialogue: 0,${start},${end},EN,,0,0,0,,${escapeAssText(en)}`)
    if (zh !== '') lines.push(`Dialogue: 0,${start},${end},ZH,,0,0,0,,${escapeAssText(zh)}`)
  }
  return `${lines.join('\n')}\n`
}

/** 按视频真实宽高比算 ASS PlayResX（Y 固定 864）；探测不到时回退 480（竖屏原片）。 */
export function assPlayResX(width: number | undefined, height: number | undefined): number {
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return 480
  return Math.max(1, Math.round(ASS_PLAY_RES_Y * width / height))
}

/** 把项目资产文件名解析成磁盘路径，只放行视频文件（音频/图片/文本都拒）。 */
async function resolveSourcePath(registry: ProjectRegistry, projectId: string, file: string): Promise<string> {
  const name = file.trim()
  if (!isAssetFileName(name)) {
    throwError('CS-USER-ERR', { message: `视频文件名不合法：${file}（只接受项目资产的纯文件名，不含路径）`, detail: `invalid asset name: ${file}` })
  }
  const kind = classifyFile(name)
  if (kind !== 'video') {
    const label = kind === null ? '未知类型' : `${MEDIA_KIND_LABEL[kind]}文件`
    throwError('CS-USER-ERR', { message: `字幕只能烧进视频（${label}：${name} 不在可烧范围）`, detail: `classified as ${String(kind)}` })
  }
  const project = (await registry.list()).find((entry) => entry.id === projectId)
  if (project === undefined) throwError('CS-PROJ-001', { id: projectId })
  const path = resolveAssetPathIn(registry.assetsDir(projectId), name)
  const info = await stat(path).catch(() => null)
  if (info === null) {
    throwError('CS-USER-ERR', { message: `找不到视频文件 ${name}（它可能已被删除，请重新上传或重新生成）`, detail: `missing asset: ${path}` })
  }
  return path
}

/**
 * ffmpeg `ass=` 滤镜的参数路径转义。filtergraph 里 `:` `\` `'` `[` `]` `,` 都是分隔符
 * 或特殊字符，项目路径含中文/空格时不转义会让 ffmpeg 把路径截断。
 */
export function escapeFilterPath(path: string): string {
  return path
    .replace(/\\/gu, '\\\\')
    .replace(/:/gu, '\\:')
    .replace(/'/gu, "\\'")
    .replace(/\[/gu, '\\[')
    .replace(/\]/gu, '\\]')
    .replace(/,/gu, '\\,')
}

/**
 * RV-1211：回执报**实际生成的 Dialogue 行数**（中英双语各算一行），不是 cue 条数。
 * 与 `buildAss` 同判据（trim 后非空才出 Dialogue），不做第二套口径。
 */
export function subtitleLineCount(cues: readonly SubtitleCue[]): number {
  let lines = 0
  for (const cue of cues) {
    if ((cue.en ?? '').trim() !== '') lines += 1
    if ((cue.zh ?? '').trim() !== '') lines += 1
  }
  return lines
}

/**
 * 解析 `subtitles` 入参（`web_render_timeline({ subtitles })` 用）：`[{ start, end, zh?, en?, text? }]`，
 * `text` 是 `zh` 的简写（模型常写 text）；校验统一走 `buildAss`（起止非法/空文本一律早拒，
 * 别等镜头渲完才发现字幕写错）。任何非法入参直接抛 CS-USER-ERR。
 */
export function parseSubtitleCuesParam(raw: unknown): SubtitleCue[] {
  if (!Array.isArray(raw)) {
    throwError('CS-USER-ERR', {
      message: 'subtitles 必须是数组：每项 `{ start, end, zh?, en?, text? }`（秒；text 可作 zh 简写）',
      detail: `subtitles must be array, got ${typeof raw}`,
    })
  }
  const cues: SubtitleCue[] = []
  for (const [index, item] of raw.entries()) {
    if (item === null || typeof item !== 'object') {
      throwError('CS-USER-ERR', { message: `第 ${index + 1} 条字幕必须是对象 { start, end, zh, en? }`, detail: `subtitle[${index}] not object` })
    }
    const record = item as Record<string, unknown>
    const start = Number(record.start)
    const end = Number(record.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      throwError('CS-USER-ERR', {
        message: `第 ${index + 1} 条字幕缺少数字 start / end（秒）`,
        detail: `subtitle[${index}]: start=${String(record.start)} end=${String(record.end)}`,
      })
    }
    const zh = typeof record.zh === 'string' ? record.zh : typeof record.text === 'string' ? record.text : ''
    const en = typeof record.en === 'string' ? record.en : ''
    cues.push({
      start,
      end,
      ...(zh.trim() === '' ? {} : { zh }),
      ...(en.trim() === '' ? {} : { en }),
    })
  }
  if (cues.length === 0) {
    throwError('CS-USER-ERR', { message: 'subtitles 数组为空：至少给一行字幕（start / end / zh 或 en）', detail: 'empty subtitles' })
  }
  // 与 subtitle_burn 同一校验（起止范围/空文本）：buildAss 是唯一判据点。
  buildAss(cues, 480)
  return cues
}

/** 自适应超时上限（15 分钟）：防异常长片把等待无限拉长；正常 4K 43s 只需约 52s。 */
const SUBTITLE_BURN_MAX_TIMEOUT_MS = 15 * 60 * 1000

/**
 * 烧录超时（毫秒）：按「源分辨率 × 时长」估算，不再写死 120s。
 *
 * 2026-12-24 实测（同一内置 ffmpeg、43s 片）：4K medium 221s / veryfast 52s，1080p medium 23s。
 * 旧实现 120s 上限在 4K 整片上必然超时；按像素倍率与时长给足余量（预算 ≈ 时长 × 倍率 × 2 + 60s，
 * 4K 43s ⇒ 404s，实测 52s 的约 8 倍），下限保留 120s、上限 15 分钟。
 * 探测不到尺寸/时长时按 1080p、30s 计 ⇒ 落在 120s 下限。
 */
export function subtitleBurnTimeoutMs(source: {
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly durationSeconds?: number | undefined
}): number {
  const width = source.width ?? 0
  const height = source.height ?? 0
  const pixelFactor = width > 0 && height > 0 ? (width * height) / (1920 * 1080) : 1
  const durationSeconds = source.durationSeconds !== undefined && source.durationSeconds > 0 ? source.durationSeconds : 30
  const estimateMs = Math.ceil((durationSeconds * pixelFactor * 2 + 60) * 1000)
  return Math.min(SUBTITLE_BURN_MAX_TIMEOUT_MS, Math.max(FFMPEG_TIMEOUT_MS, estimateMs))
}

/** `burnSubtitlesToFile` 入参（纯文件路径；不碰项目资产目录，供字幕烧录与时间轴一次烧共用）。 */
export interface BurnSubtitlesToFileOptions {
  readonly inputPath: string
  readonly outputPath: string
  readonly cues: readonly SubtitleCue[]
  readonly ffmpegPath: string
  /** 源分辨率（缺省自动探测；给了也仍用于 PlayResX 与超时估算）。 */
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly durationSeconds?: number | undefined
  /** 显式超时覆盖（缺省用 {@link subtitleBurnTimeoutMs} 自适应）。 */
  readonly timeoutMs?: number | undefined
  readonly signal?: AbortSignal | undefined
}

export interface BurnSubtitlesToFileResult {
  /** 实际生成的 Dialogue 行数（中英双语各算一行）。 */
  readonly cueCount: number
  readonly duration: number
  readonly width?: number
  readonly height?: number
  /** W5 P0-3：true = 命中字幕烧录缓存（源片/字幕/画幅未变，未重新编码）。 */
  readonly cached?: boolean
}

/** 字幕烧录缓存版本（改 ffmpeg 参数时递增，旧 sidecar 自动失效）。 */
const BURN_CACHE_VERSION = 1

function burnCacheKeyOf(
  inputStamp: string,
  cues: readonly SubtitleCue[],
  width: number | undefined,
  height: number | undefined,
): string {
  const canonical = cues.map((cue) => ({ start: cue.start, end: cue.end, en: cue.en ?? '', zh: cue.zh ?? '' }))
  return createHash('sha256')
    .update(`${String(BURN_CACHE_VERSION)}|${inputStamp}|${String(width ?? '')}x${String(height ?? '')}|${JSON.stringify(canonical)}`)
    .digest('hex')
}

/**
 * 把字幕硬烧进一个本地文件（唯一编码实现点：veryfast 重编码 + 自适应超时 + CS-FFMPEG-003）。
 *
 * `burnSubtitles`（落资产）与 `web_render_timeline({ subtitles })`（成片一次烧）都走这里，
 * 不各写一份 ffmpeg 参数。编码用 `-preset veryfast`：字幕是叠加文字，清晰度不受 preset 影响；
 * 4K 43s 由 medium 221s 降到 veryfast 52s（实测），体积还更小（81MB vs 96MB）。
 */
export async function burnSubtitlesToFile(options: BurnSubtitlesToFileOptions): Promise<BurnSubtitlesToFileResult> {
  const { cues, ffmpegPath } = options
  if (!Array.isArray(cues) || cues.length === 0) {
    throwError('CS-USER-ERR', { message: '字幕数组为空：至少给一行字幕（start / end / en 或 zh）', detail: 'empty cues' })
  }
  let width = options.width
  let height = options.height
  let durationSeconds = options.durationSeconds
  if (width === undefined || height === undefined || durationSeconds === undefined || durationSeconds <= 0) {
    const info = await probeMediaInfo(options.inputPath, ffmpegPath, options.signal)
    width = width ?? info.width
    height = height ?? info.height
    if (durationSeconds === undefined || durationSeconds <= 0) {
      durationSeconds = info.duration > 0 ? info.duration : undefined
    }
  }
  // W5 P0-3：字幕烧录指纹缓存 —— 源片文件戳 + 字幕 cues + 画幅一致且上次产物还在时，
  // 直接复用上次烧录结果（不重跑 libx264；带字幕纯重拼 31.6–105.0s → 0 耗时）。
  const cachePath = `${options.outputPath}.burn-cache.json`
  const inputStamp = await stat(options.inputPath)
    .then((info) => `${String(info.size)}:${String(info.mtimeMs)}`)
    .catch(() => 'missing')
  const cacheKey = burnCacheKeyOf(inputStamp, cues, width, height)
  try {
    const outStat = await stat(options.outputPath)
    if (outStat.size > 0) {
      const cached = JSON.parse(await readFile(cachePath, 'utf8')) as {
        key?: unknown; duration?: unknown; width?: unknown; height?: unknown; cueCount?: unknown
      }
      if (cached.key === cacheKey && typeof cached.duration === 'number' && cached.duration > 0) {
        return {
          cueCount: typeof cached.cueCount === 'number' ? cached.cueCount : subtitleLineCount(cues),
          duration: cached.duration,
          ...(typeof cached.width === 'number' ? { width: cached.width } : width !== undefined ? { width } : {}),
          ...(typeof cached.height === 'number' ? { height: cached.height } : height !== undefined ? { height } : {}),
          cached: true,
        }
      }
    }
  } catch {
    // 缓存未命中（首次 / 产物被删 / sidecar 损坏）⇒ 走正常烧录。
  }
  const ass = buildAss(cues, assPlayResX(width, height))
  const timeoutMs = options.timeoutMs ?? subtitleBurnTimeoutMs({
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
  })
  const assFile = join(tmpdir(), `cs-sub-${newAssetId()}.ass`)
  await writeFile(assFile, ass, 'utf8')

  try {
    let run: Awaited<ReturnType<typeof runFfmpeg>>
    try {
      run = await runFfmpeg(ffmpegPath, [
        '-hide_banner', '-v', 'error', '-y',
        '-i', options.inputPath,
        '-vf', `ass=${escapeFilterPath(assFile)}`,
        '-c:v', 'libx264',
        '-crf', '20',
        '-preset', 'veryfast',
        '-pix_fmt', 'yuv420p',
        // 原音轨直通（字幕烧录只动画面；无音轨的源也照常出片）。
        '-c:a', 'copy',
        '-movflags', '+faststart',
        options.outputPath,
      ], timeoutMs, options.signal)
    } catch (cause) {
      // 超时转成可读错误（CS-FFMPEG-003）：带源分辨率/时长与下一步，不落 CS-UNC-000。
      if (cause instanceof FfmpegTimeoutError) {
        throwError('CS-FFMPEG-003', {
          seconds: String(Math.round(cause.timeoutMs / 1000)),
          width: width ?? '未知',
          height: height ?? '未知',
          duration: durationSeconds !== undefined ? durationSeconds.toFixed(1) : '未知',
          detail: cause.message,
        })
      }
      throw cause
    }

    if (run.code !== 0) {
      const detail = run.stderr.slice(-400)
      throwError('CS-USER-ERR', {
        message: `字幕烧录失败（ffmpeg 退出码 ${run.code}）：${detail.slice(-200) || '无输出'}`,
        detail: `ffmpeg exit ${run.code}: ${detail}`,
      })
    }

    const outputStat = await stat(options.outputPath).catch(() => null)
    if (outputStat === null || outputStat.size === 0) {
      throwError('CS-USER-ERR', { message: '字幕烧录失败：没有产出视频文件（源视频可能损坏或不含可解码画面）', detail: `empty output: ${options.outputPath}` })
    }

    const finalInfo = await probeMediaInfo(options.outputPath, ffmpegPath, options.signal)
    const result: BurnSubtitlesToFileResult = {
      cueCount: subtitleLineCount(cues),
      duration: finalInfo.duration > 0 ? finalInfo.duration : durationSeconds ?? 0,
      ...(finalInfo.width !== undefined ? { width: finalInfo.width } : width !== undefined ? { width } : {}),
      ...(finalInfo.height !== undefined ? { height: finalInfo.height } : height !== undefined ? { height } : {}),
    }
    await writeFileAtomic(cachePath, `${JSON.stringify({
      version: BURN_CACHE_VERSION,
      key: cacheKey,
      duration: result.duration,
      width: result.width ?? null,
      height: result.height ?? null,
      cueCount: result.cueCount,
    })}\n`, { mode: 0o600, dirMode: 0o700 }).catch(() => undefined)
    return result
  } finally {
    await rm(assFile, { force: true }).catch(() => undefined)
  }
}

/**
 * 把字幕硬烧进一段本地视频，产出一个新的 mp4 资产。
 *
 * @param signal 中断信号（与 `runFfmpeg` 的 abort 语义对齐）。
 * @param ffmpegPath 显式 ffmpeg 路径（测试替身注入点；缺省走 CV-201 解析链）。
 */
export async function burnSubtitles(
  registry: ProjectRegistry,
  projectId: string,
  input: SubtitleBurnInput,
  signal?: AbortSignal,
  ffmpegPath?: string,
): Promise<SubtitleBurnResult> {
  const file = input.file.trim()
  if (!Array.isArray(input.cues) || input.cues.length === 0) {
    throwError('CS-USER-ERR', { message: '字幕数组为空：至少给一行字幕（start / end / en 或 zh）', detail: 'empty cues' })
  }

  // 先解析 ffmpeg：二进制缺失时应在做任何探测之前失败（探测会吞掉 CS-FFMPEG-001
  // 返回 0，把「没有 ffmpeg」伪装成「时长未知」）—— 与 audio-cut 同款顺序。
  const ffmpeg = resolveFfmpegPath(ffmpegPath)
  const source = await resolveSourcePath(registry, projectId, file)
  const sourceInfo = await probeMediaInfo(source, ffmpeg, signal)

  // 输出是中间产物，写到系统临时目录（ASCII 名），成功后拷进 assets —— 不污染
  // 项目目录、不留半成品；失败时 finally 清掉整个临时目录。
  const tempDir = join(tmpdir(), `cs-sub-${newAssetId()}`)
  await mkdir(tempDir, { recursive: true })
  const outputFile = join(tempDir, 'out.mp4')

  try {
    const burned = await burnSubtitlesToFile({
      inputPath: source,
      outputPath: outputFile,
      cues: input.cues,
      ffmpegPath: ffmpeg,
      ...(sourceInfo.width === undefined ? {} : { width: sourceInfo.width }),
      ...(sourceInfo.height === undefined ? {} : { height: sourceInfo.height }),
      ...(sourceInfo.duration > 0 ? { durationSeconds: sourceInfo.duration } : {}),
      ...(signal === undefined ? {} : { signal }),
    })

    const outputStat = await stat(outputFile)
    const directory = registry.assetsDir(projectId)
    await mkdir(directory, { recursive: true })
    const assetFile = `${newAssetId()}.${SUBTITLE_BURN_OUTPUT_EXT}`
    await copyFile(outputFile, join(directory, assetFile))

    // 产物入历史账（失败不阻断烧录主流程，与 compose / cut_audio 同款）。
    await recordAssetHistory(registry, projectId, { file: assetFile, tool: 'subtitle_burn', size: outputStat.size }).catch(() => {})

    const finalInfo = await probeMediaInfo(join(directory, assetFile), ffmpeg, signal)
    const duration = finalInfo.duration > 0 ? finalInfo.duration : sourceInfo.duration
    const warnings: string[] = []
    if (duration <= 0) warnings.push('成片时长未能实测（探测失败），请播放确认')

    return {
      url: `/canvas-studio/assets/${projectId}/${assetFile}`,
      assetFile,
      duration,
      cueCount: burned.cueCount,
      ...(finalInfo.width !== undefined ? { width: finalInfo.width } : sourceInfo.width !== undefined ? { width: sourceInfo.width } : {}),
      ...(finalInfo.height !== undefined ? { height: finalInfo.height } : sourceInfo.height !== undefined ? { height: sourceInfo.height } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
