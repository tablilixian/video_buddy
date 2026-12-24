/**
 * Host 侧视频裁剪（P5，2026-12-24）。
 *
 * 此前全仓没有「裁一段视频」的 Host 能力：`cut_audio` 传视频只裁音轨（落音频节点），
 * agent 想要视频片段只能自己拼 ffmpeg + `attach_canvas_asset` 登记成普通导入节点
 * （与「代码片段 / 成片」不可区分、没有 start/end 可回放参数）。本模块补上
 * `cut_video` 的纯能力层：入参是**项目资产文件名**（引用解析在工具层，与
 * `cut_audio` / `subtitle_burn` 同一分层），出参是新资产文件；落画布节点由工具层负责。
 *
 * ## 两个刻意的选择（与 audio-cut.ts 同款，但视频多一条）
 *
 * 1. **重编码而不是 `-c copy`**：视频 `-c copy` 只能切在关键帧上（常偏差 1–2s），
 *    与编辑卡上「0.1s 吸附」的裁剪区间对不上。统一 `libx264 -preset veryfast -crf 20`
 *    重编码（画面清晰度与 medium 无差、实测 4K 43s 约 52s），切点精确；音轨一并重编码
 *    为 AAC（`-c:a copy` 在输入侧 seek 下会与画面错位，源无音轨时 `-map 0:a:0?` 自动跳过）。
 * 2. **终点超长截到末尾 + warnings，起点越界才报错**（与 `cut_audio` 同判据）。
 * 3. **超时按「区间长度 × 分辨率」自适应**：`FFMPEG_TIMEOUT_MS`（120s）对 4K 长片段不够，
 *    上限 15 分钟（与 `subtitle-burn.ts` 的 `subtitleBurnTimeoutMs` 同一估算口径，但
 *    不跨模块耦合）。
 */
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { classifyFile, MEDIA_KIND_LABEL } from './media-extension.js'
import { FFMPEG_TIMEOUT_MS, probeMediaInfo, resolveFfmpegPath, runFfmpeg } from './ffmpeg-run.js'
import type { ProjectRegistry } from './projects.js'
import { newAssetId } from './config.js'
import { throwError } from './error-system.js'
import { isAssetFileName, resolveAssetPathIn } from './asset-path.js'
import { recordAssetHistory } from './asset-history.js'
import './errors/catalog.js'

/** 裁剪产物的扩展名（与 libx264 + aac 输出一致）。 */
export const VIDEO_CUT_OUTPUT_EXT = 'mp4'

/** 自适应超时上限（15 分钟）：防异常长片把等待无限拉长。 */
const VIDEO_CUT_MAX_TIMEOUT_MS = 15 * 60 * 1000

/** 秒值保留 3 位（凑 `-ss` / `-t` 参数与标题展示；与 cut_audio 同精度）。 */
function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** `cut_video` 的入参（文件名已在工具层解析为项目资产名）。 */
export interface CutVideoInput {
  /** 项目 `assets/` 下的文件名（纯文件名，不是路径、不是 URL）。 */
  readonly file: string
  /** 起点，秒（含）。 */
  readonly start: number
  /** 终点，秒（不含）；超过源时长时截到末尾并给出 warnings。 */
  readonly end: number
}

/** 裁剪产物。 */
export interface CutVideoResult {
  /** 新资产的同源 URL。 */
  readonly url: string
  /** 新资产文件名（`<assetId>.mp4`）。 */
  readonly assetFile: string
  /** 片段真实时长（秒，落盘后 ffmpeg 实测；探测不可用时回退区间长度）。 */
  readonly duration: number
  /** 实际生效的起点（秒）。 */
  readonly start: number
  /** 实际生效的终点（秒；被截到末尾时不等于入参 end）。 */
  readonly end: number
  /** 实测分辨率（探测不到时缺省）。 */
  readonly width?: number
  readonly height?: number
  /** 非致命提示（如终点超出源时长已被截断）。非空时必须转告用户。 */
  readonly warnings?: readonly string[]
}

/** 校验秒值入参：必须是有限数、非负（模型常把 `"12"` 这类串传进来）。 */
function requireSeconds(name: 'start' | 'end', value: unknown): number {
  const seconds = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(seconds)) {
    throwError('CS-USER-ERR', { message: `${name} 必须是数字（单位秒），实得 ${JSON.stringify(value)}`, detail: `${name}=${String(value)}` })
  }
  if (seconds < 0) {
    throwError('CS-USER-ERR', { message: `${name} 不能为负数（实得 ${seconds}s），裁切区间从 0 起算`, detail: `${name}=${seconds}` })
  }
  return seconds
}

/** 裁剪超时：按区间长度 × 像素倍率估算（下限 120s、上限 15 分钟）。 */
export function cutVideoTimeoutMs(lengthSeconds: number, width?: number, height?: number): number {
  const pixelFactor = width !== undefined && height !== undefined && width > 0 && height > 0
    ? (width * height) / (1920 * 1080)
    : 1
  const seconds = lengthSeconds > 0 ? lengthSeconds : 10
  const estimateMs = Math.ceil((seconds * pixelFactor * 2 + 60) * 1000)
  return Math.min(VIDEO_CUT_MAX_TIMEOUT_MS, Math.max(FFMPEG_TIMEOUT_MS, estimateMs))
}

/**
 * 把项目资产文件名解析成磁盘路径，并做三道校验（与 cut_audio 同一分工，但只收视频）：
 * ① 纯文件名；② 扩展名分类必须是 video；③ 文件真实存在。
 */
async function resolveSourcePath(registry: ProjectRegistry, projectId: string, file: string): Promise<string> {
  const name = file.trim()
  if (!isAssetFileName(name)) {
    throwError('CS-USER-ERR', { message: `视频文件名不合法：${file}（只接受项目资产的纯文件名，不含路径）`, detail: `invalid asset name: ${file}` })
  }
  const kind = classifyFile(name)
  if (kind !== 'video') {
    const label = kind === null ? '未知类型' : `${MEDIA_KIND_LABEL[kind]}文件`
    throwError('CS-USER-ERR', {
      message: `只能裁切视频文件（${label}：${name} 不在可裁范围）。音频请用 cut_audio`,
      detail: `classified as ${String(kind)}`,
    })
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
 * 把 `[start, end)` 区间从源视频裁成一个新的 mp4 资产。
 *
 * @param signal 中断信号（与 `runFfmpeg` 的 abort 语义对齐：拒绝原因 = `signal.reason`）。
 * @param ffmpegPath 显式 ffmpeg 路径（测试替身注入点；缺省走解析链）。
 */
export async function cutVideoSegment(
  registry: ProjectRegistry,
  projectId: string,
  input: CutVideoInput,
  signal?: AbortSignal,
  ffmpegPath?: string,
): Promise<CutVideoResult> {
  const start = requireSeconds('start', input.start)
  const end = requireSeconds('end', input.end)
  if (start >= end) {
    throwError('CS-USER-ERR', { message: `裁切区间无效：起点 ${start}s 必须小于终点 ${end}s（单位秒，左闭右开）`, detail: `start=${start} end=${end}` })
  }

  const ffmpeg = resolveFfmpegPath(ffmpegPath)
  const source = await resolveSourcePath(registry, projectId, input.file)

  const warnings: string[] = []
  const sourceInfo = await probeMediaInfo(source, ffmpeg, signal)
  const sourceDuration = sourceInfo.duration
  if (sourceDuration > 0 && start >= sourceDuration) {
    throwError('CS-USER-ERR', {
      message: `起点 ${start}s 超出源视频总长（${sourceDuration.toFixed(1)}s）；可用区间是 0 ～ ${round3(sourceDuration)}s`,
      detail: `start=${start} sourceDuration=${sourceDuration}`,
    })
  }
  let effectiveEnd = end
  if (sourceDuration > 0 && end > sourceDuration) {
    effectiveEnd = sourceDuration
    warnings.push(`终点 ${end}s 超出源视频时长（${sourceDuration.toFixed(1)}s），已截到末尾`)
  }
  const length = round3(effectiveEnd - start)
  if (!(length > 0)) {
    throwError('CS-USER-ERR', { message: `裁切区间无效：起点 ${start}s 之后已无可裁内容`, detail: `start=${start} effectiveEnd=${effectiveEnd}` })
  }

  const directory = registry.assetsDir(projectId)
  await mkdir(directory, { recursive: true })
  const assetFile = `${newAssetId()}.${VIDEO_CUT_OUTPUT_EXT}`
  const target = join(directory, assetFile)

  const run = await runFfmpeg(ffmpeg, [
    '-hide_banner', '-v', 'error', '-y',
    // `-ss` 放 `-i` 前：输入侧快速 seek（解码从切点开始），配合重编码切点仍精确；
    // `-t` 是时长语义（不受 `-ss` 是否重置时间轴影响）。
    '-ss', String(start),
    '-i', source,
    '-t', String(length),
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    target,
  ], cutVideoTimeoutMs(length, sourceInfo.width, sourceInfo.height), signal)

  if (run.code !== 0) {
    await rm(target, { force: true }).catch(() => undefined)
    const detail = run.stderr.slice(-400)
    const noVideo = /matches no streams|does not contain any stream|Stream map '0:v:0'|Output file does not contain any stream/u.test(run.stderr)
    throwError('CS-USER-ERR', {
      message: noVideo
        ? '裁切失败：源文件没有可裁的视频轨'
        : `视频裁切失败（ffmpeg 退出码 ${run.code}）：${detail.slice(-200) || '无输出'}`,
      detail: `ffmpeg exit ${run.code}: ${detail}`,
    })
  }

  const info = await stat(target).catch(() => null)
  if (info === null || info.size === 0) {
    await rm(target, { force: true }).catch(() => undefined)
    throwError('CS-USER-ERR', { message: '裁切失败：没有产出视频文件（源文件可能损坏或不含可解码视频轨）', detail: `empty output: ${target}` })
  }

  await recordAssetHistory(registry, projectId, { file: assetFile, tool: 'cut_video', size: info.size }).catch(() => {})

  const probed = await probeMediaInfo(target, ffmpeg, signal)
  const duration = probed.duration > 0 ? round3(probed.duration) : length
  const width = probed.width ?? sourceInfo.width
  const height = probed.height ?? sourceInfo.height
  return {
    url: `/canvas-studio/assets/${projectId}/${assetFile}`,
    assetFile,
    duration,
    start: round3(start),
    end: round3(effectiveEnd),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  }
}
