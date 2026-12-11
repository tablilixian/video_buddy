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
import { copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { classifyFile, MEDIA_KIND_LABEL } from './media-extension.js'
import { FFMPEG_TIMEOUT_MS, probeMediaInfo, resolveFfmpegPath, runFfmpeg } from './ffmpeg-run.js'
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
  const ass = buildAss(input.cues, assPlayResX(sourceInfo.width, sourceInfo.height))

  // ASS 与输出是中间产物，写到系统临时目录（ASCII 名），成功后拷进 assets —— 不污染
  // 项目目录、不留半成品；失败时 finally 清掉整个临时目录。
  const tempDir = join(tmpdir(), `cs-sub-${newAssetId()}`)
  await mkdir(tempDir, { recursive: true })
  const assFile = join(tempDir, 'sub.ass')
  const outputFile = join(tempDir, 'out.mp4')
  await writeFile(assFile, ass, 'utf8')

  try {
    const run = await runFfmpeg(ffmpeg, [
      '-hide_banner', '-v', 'error', '-y',
      '-i', source,
      '-vf', `ass=${escapeFilterPath(assFile)}`,
      '-c:v', 'libx264',
      '-crf', '20',
      '-preset', 'medium',
      '-pix_fmt', 'yuv420p',
      // 原音轨直通（字幕烧录只动画面；无音轨的源也照常出片）。
      '-c:a', 'copy',
      '-movflags', '+faststart',
      outputFile,
    ], FFMPEG_TIMEOUT_MS, signal)

    if (run.code !== 0) {
      const detail = run.stderr.slice(-400)
      throwError('CS-USER-ERR', {
        message: `字幕烧录失败（ffmpeg 退出码 ${run.code}）：${detail.slice(-200) || '无输出'}`,
        detail: `ffmpeg exit ${run.code}: ${detail}`,
      })
    }

    const outputStat = await stat(outputFile).catch(() => null)
    if (outputStat === null || outputStat.size === 0) {
      throwError('CS-USER-ERR', { message: '字幕烧录失败：没有产出视频文件（源视频可能损坏或不含可解码画面）', detail: `empty output: ${outputFile}` })
    }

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
      cueCount: subtitleLineCount(input.cues),
      ...(finalInfo.width !== undefined ? { width: finalInfo.width } : sourceInfo.width !== undefined ? { width: sourceInfo.width } : {}),
      ...(finalInfo.height !== undefined ? { height: finalInfo.height } : sourceInfo.height !== undefined ? { height: sourceInfo.height } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
