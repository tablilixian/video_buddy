/**
 * web-native 镜页素材搬运（2026-12-16 · R4 落地）：把项目资产复制 / 派生进
 * `web-native/<shotId>/assets/`，给页面一个可用的同目录相对引用。
 *
 * ## 为什么必须有这一层
 *
 * WN-01 禁外链、WN-04 要求镜目录内每个相对引用真实存在；`web_write_shot_html`
 * 只写 HTML 与 data.json，不搬素材。正定隆兴寺会话（session-ff63999d）里模型只能
 * bash `cp` —— 绕开了路径白名单与视频去音轨，模型还得自己算相对路径。
 *
 * ## 三种视频模式（确定性优先）
 *
 * - `copy`（缺省）：`ffmpeg -c copy -an` 去音轨后复制进镜目录，页面 `<video muted>` 逐帧 seek；
 * - `poster`：抽一帧 JPEG 当静态图（零运行时风险，配 CSS 动画即可）；
 * - `frames`：导出帧序列（`f_0001.jpg…`），页面用 `steps()` / `<img>` 序列播放。
 *
 * 音频不入镜页（WN-09：页面发声不会进成片，音轨唯一来源是 `web_render_timeline` 的 mux）。
 */

import { existsSync } from 'node:fs'
import { mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { throwError } from '../error-system.js'
import { resolveFfmpegPath, runFfmpeg, probeMediaInfo } from '../ffmpeg-run.js'
import { MEDIA_KIND_LABEL, MEDIA_UPLOAD_LIMITS, classifyFile, extensionOf, type MediaKind } from '../media-extension.js'
import { isAssetFileName, resolveAssetPathIn } from '../asset-path.js'
import { sniffMediaKind } from '../canvas-asset-attach.js'
import { assertSafeSegment } from './workspace.js'
import { webNativeShotDir } from './paths.js'

export const SHOT_ASSET_SUBDIR = 'assets'

export type ShotAssetVideoMode = 'copy' | 'poster' | 'frames'

export interface AttachShotAssetOptions {
  readonly projectDir: string
  readonly projectId: string
  readonly shotId: string
  /** 已解析并校验过的源文件绝对路径（必须在项目目录内、普通文件、非空）。 */
  readonly sourcePath: string
  /** 源展示名（回执用；缺省取文件名）。 */
  readonly sourceLabel?: string
  /** 目标文件名（只允许 [A-Za-z0-9._-]{1,96}；缺省由源文件名/哈希生成）。 */
  readonly name?: string | undefined
  readonly videoMode?: ShotAssetVideoMode | undefined
  /** poster 模式：抽帧时刻（秒，缺省 0）。 */
  readonly atSec?: number | undefined
  /** frames 模式：采样帧率（缺省 12）。 */
  readonly frameFps?: number | undefined
  /** frames 模式：最多帧数（缺省 300，超过即拒收——不静默截断）。 */
  readonly maxFrames?: number | undefined
  /** poster / frames 模式：输出宽度（px，等比缩放；缺省保持原尺寸）。 */
  readonly width?: number | undefined
  readonly ffmpegPath?: string
  readonly signal?: AbortSignal | undefined
}

export interface AttachShotAssetOutcome {
  readonly relativePath: string
  readonly absolutePath: string
  readonly kind: 'image' | 'video'
  readonly mode: 'image' | ShotAssetVideoMode
  readonly bytes: number
  readonly width?: number
  readonly height?: number
  readonly durationSec?: number
  /** frames 模式：导出帧数与命名模板（如 `./assets/<dir>/f_%04d.jpg`，编号从 1 起）。 */
  readonly frameCount?: number
  readonly framePattern?: string
  /** copy 模式：源视频原本是否带音轨（已被 -an 去掉）。 */
  readonly sourceHadAudio?: boolean
  readonly note: string
}

function reject(message: string, detail: string): never {
  throwError('CS-USER-ERR', { message, detail })
}

/**
 * frames 模式超上限时的可行建议：按实测 duration 反推，绝不硬编码「降 frameFps（如 8）」。
 * maxFrames < duration 时连 1fps 都装不下，必须明确告知降 fps 无解，避免模型盲试参数。
 */
export function framesLimitGuidance(duration: number, frameFps: number, maxFrames: number): string {
  const needed = Math.ceil(duration * frameFps)
  let feasibleFps = Math.floor(maxFrames / duration)
  while (feasibleFps >= 1 && Math.ceil(duration * feasibleFps) > maxFrames) feasibleFps -= 1
  const head = `帧序列超上限：视频 ${duration.toFixed(1)}s × ${String(frameFps)}fps 需 ${String(needed)} 帧 > maxFrames ${String(maxFrames)} 帧。`
  const fallback = `frames 只适合几秒短片段；要动态播放整片请用 videoMode="copy"（页面 data-wn-start/data-wn-end 截片段），只要一帧请用 videoMode="poster"。`
  if (feasibleFps < 1) {
    return `${head}当前 maxFrames 小于片长，降 frameFps 也无解（最低 1fps 仍需 ${String(Math.ceil(duration))} 帧）；`
      + `要么传 maxFrames ≥ ${String(needed)}，${fallback}`
  }
  const slowNote = feasibleFps <= 2 ? '（≤2fps 无法当视频播，别为过闸硬降）' : ''
  return `${head}可行取值：frameFps ≤ ${String(feasibleFps)}（约 ${String(Math.ceil(duration * feasibleFps))} 帧）${slowNote}，`
    + `或 maxFrames ≥ ${String(needed)}；${fallback}`
}

/** 源路径必须落在项目目录内（防任意本地文件读取；软链用 resolve 前缀 + realpath 由调用方兜底）。 */
export function assertPathInProject(projectDir: string, sourcePath: string): string {
  if (!isAbsolute(sourcePath)) reject(`path 必须是绝对路径（收到 ${sourcePath}）。`, 'relative source path')
  const root = resolve(projectDir)
  const target = resolve(sourcePath)
  if (!(target === root || target.startsWith(root + sep))) {
    reject(
      `源文件不在当前项目目录内（${target}）—— 只接受本项目资产 / 产物 / 生成文件；外部文件请先 \`download_image\` 或 \`attach_canvas_asset\` 进项目。`,
      'source path outside project',
    )
  }
  return target
}

/** 同源资产 URL → 本项目资产目录内的文件（跨项目 / 非法名直接拒收）。 */
export function assetFileFromProjectUrl(url: string, projectId: string): string | null {
  const match = /\/canvas-studio\/assets\/([^/]+)\/(.+?)(?:[?#].*)?$/u.exec(url)
  if (match === null) return null
  const owner = match[1] ?? ''
  const file = match[2] ?? ''
  if (owner !== projectId) {
    reject(
      `资产 URL 属于其它项目（${owner}），当前项目是 ${projectId} —— 跨项目素材请先复制进本项目（下载 / 上传 / 素材库）。`,
      'cross-project asset url',
    )
  }
  if (!isAssetFileName(file)) reject(`资产 URL 的文件名非法：${file}`, 'invalid asset file name')
  return file
}

/** 目标文件名归一：白名单 + 扩展名（没给扩展名就补源扩展名；给了不一致扩展名直接拒）。 */
export function normalizeAssetTargetName(raw: string | undefined, sourceExt: string, fallbackBase: string): string {
  const base = raw === undefined || raw.trim() === '' ? fallbackBase : raw.trim()
  if (!/^[A-Za-z0-9._-]{1,96}$/u.test(base) || base.startsWith('.') || base.includes('..')) {
    reject(`name 非法：${JSON.stringify(base)}（只允许 [A-Za-z0-9._-]，1–96 字符，不能以 . 开头）`, 'invalid target name')
  }
  const ext = extensionOf(base)
  if (ext === '') return `${base}${sourceExt.toLowerCase()}`
  if (ext.toLowerCase() !== sourceExt.toLowerCase()) {
    reject(
      `name 的扩展名（${ext}）与源文件（${sourceExt}）不一致 —— 不按错类型落盘；改 name 或省略让工具自动补扩展名。`,
      'target extension mismatch',
    )
  }
  return base
}


async function readHead(path: string): Promise<Uint8Array> {
  const handle = await open(path, 'r')
  try {
    const buffer = new Uint8Array(32)
    const { bytesRead } = await handle.read(buffer, 0, 32, 0)
    return buffer.slice(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** 读源文件并判类（图片 / 视频；音频与文本拒收并指路）。 */
async function inspectSource(sourcePath: string, sourceLabel: string): Promise<{
  kind: 'image' | 'video'
  ext: string
  bytes: number
}> {
  const file = basename(sourcePath)
  const ext = extname(file) || '.bin'
  const byExt = classifyFile(file)
  if (byExt === 'audio') {
    reject(
      `音频不能放进镜页（${sourceLabel}）：页面内发声不会进成片（WN-09）。旁白走 \`tts_narration\` + \`web_render_timeline({ narrations })\`，BGM 走 \`music_generation\` / \`cut_audio\` + \`web_render_timeline({ bgmPath })\`。`,
      'audio not embeddable',
    )
  }
  if (byExt === null) {
    reject(
      `不支持的镜页素材类型：${sourceLabel}（扩展名 ${ext}）。只收图片（png/jpg/webp/gif/bmp）与视频（mp4/webm/mov/m4v）；矢量图直接内联 <svg>，文本直接写进 HTML。`,
      'unsupported asset extension',
    )
  }
  if (byExt === 'text') {
    reject(`不支持的镜页素材类型：${sourceLabel}（文本）—— 文本直接写进 HTML。`, 'unsupported kind')
  }
  let info
  try {
    info = await stat(sourcePath)
  } catch (cause) {
    reject(`读不到源文件：${sourceLabel}（${cause instanceof Error ? cause.message : String(cause)}）`, 'stat failed')
  }
  if (!info.isFile()) reject(`源路径不是普通文件：${sourceLabel}`, 'not a regular file')
  if (info.size === 0) reject(`源文件是空的（0 字节）：${sourceLabel}`, 'empty source')
  const limit = MEDIA_UPLOAD_LIMITS[byExt as MediaKind]
  if (info.size > limit) {
    reject(
      `源文件 ${(info.size / 1024 / 1024).toFixed(1)}MB 超过${MEDIA_KIND_LABEL[byExt]}上限 ${(limit / 1024 / 1024).toFixed(0)}MB —— 压缩或裁短后再放（poster / frames 模式可先降低体积）。`,
      `oversize: ${info.size} > ${limit}`,
    )
  }
  const head = await readHead(sourcePath)
  const sniffed = sniffMediaKind(head)
  if (sniffed !== null && sniffed !== byExt) {
    reject(
      `文件内容看起来是${MEDIA_KIND_LABEL[sniffed]}，但扩展名说是${MEDIA_KIND_LABEL[byExt]}（${file}）。按错类型嵌进页面会拿到黑块 —— 请核实文件后重命名再试。`,
      `magic mismatch: ${sniffed} vs ${byExt}`,
    )
  }
  return { kind: byExt === 'video' ? 'video' : 'image', ext, bytes: info.size }
}

/** 回执里的相对引用（POSIX 形式，页面直接写进 src）。 */
export function relativeAssetRef(relativeFromShot: string): string {
  const posix = relativeFromShot.split(sep).join('/')
  return posix.startsWith('./') ? posix : `./${posix}`
}

async function runFfmpegOrReject(ffmpegPath: string, args: readonly string[], signal: AbortSignal | undefined, what: string): Promise<void> {
  const run = await runFfmpeg(ffmpegPath, args, 120_000, signal)
  if (run.code !== 0) {
    reject(
      `${what}失败：${run.stderr.trim().split('\n').slice(-2).join(' ').slice(0, 300) || `ffmpeg exit ${String(run.code)}`}`,
      `ffmpeg failed: ${what}`,
    )
  }
}

/**
 * 把源素材落进镜目录并返回页面可用的相对引用。**所有校验在写盘前完成**（校验不过不留半成品）。
 */
export async function attachShotAsset(options: AttachShotAssetOptions): Promise<AttachShotAssetOutcome> {
  assertSafeSegment('shotId', options.shotId)
  const projectDir = resolve(options.projectDir)
  const sourcePath = assertPathInProject(projectDir, options.sourcePath)
  if (!existsSync(sourcePath)) {
    reject(`源文件不存在：${options.sourcePath}（先确认素材真的落盘：download_image / download_video / 生成产物 / attach_canvas_asset）`, 'ENOENT')
  }
  const label = options.sourceLabel ?? basename(sourcePath)
  const inspected = await inspectSource(sourcePath, label)
  const shotDir = webNativeShotDir(projectDir, options.shotId)
  const assetsDir = join(shotDir, SHOT_ASSET_SUBDIR)
  const ext = inspected.ext.toLowerCase()
  const fallbackBase = basename(sourcePath, extname(sourcePath)) || 'asset'
  const name = normalizeAssetTargetName(options.name, ext, fallbackBase)
  const targetPath = join(assetsDir, name)
  // 目标前缀复核（防软链劫持到项目外）：父目录建好后 realpath 双侧比对。
  await mkdir(assetsDir, { recursive: true })
  const [projectReal, assetsReal] = await Promise.all([realpathOf(projectDir), realpathOf(assetsDir)])
  if (!(assetsReal === projectReal || assetsReal.startsWith(projectReal + sep))) {
    reject(`镜素材目录被软链接指到项目外：${assetsReal}（项目根 ${projectReal}），拒绝写入`, 'assets dir escaped project')
  }
  // 源路径软链也须落在项目内：resolve 前缀只能挡 `..`，project 内软链指向项目外时
  // 不查 realpath 就会把任意本地文件当「项目素材」复制进镜目录。
  const sourceReal = await realpathOf(sourcePath)
  if (!(sourceReal === projectReal || sourceReal.startsWith(projectReal + sep))) {
    reject(`源路径经软链指向项目外：${sourcePath} → ${sourceReal}（项目根 ${projectReal}），拒绝复制`, 'source escaped project via symlink')
  }

  if (inspected.kind === 'image') {
    const bytes = await readFile(sourcePath)
    await writeFile(targetPath, bytes)
    const probe = await probeMediaInfo(targetPath, options.ffmpegPath)
    const width = positive(options.width) ?? probe.width
    const height = probe.height
    return {
      relativePath: relativeAssetRef(join(SHOT_ASSET_SUBDIR, name)),
      absolutePath: targetPath,
      kind: 'image',
      mode: 'image',
      bytes: bytes.length,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      note: `图片已落镜目录：页面写 \`<img src="${relativeAssetRef(join(SHOT_ASSET_SUBDIR, name))}">\`（或 CSS \`url(...)\`）；写完 \`web_write_shot_html\` 预检 WN-04 会核对该文件存在。`,
    }
  }

  // ── 视频：三种模式 ──
  const mode: ShotAssetVideoMode = options.videoMode ?? 'copy'
  const ffmpegPath = resolveFfmpegPath(options.ffmpegPath)
  const probe = await probeMediaInfo(sourcePath, ffmpegPath, options.signal)
  if (mode === 'copy') {
    const outName = normalizeAssetTargetName(options.name, ext, fallbackBase)
    const outPath = join(assetsDir, outName)
    // 去音轨（-an）：成片音轨唯一来源是 mux；同时保住容器/编码不重编码（-c copy）。
    await runFfmpegOrReject(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', sourcePath,
      '-map', '0:v:0', '-c', 'copy', '-an',
      '-movflags', '+faststart',
      outPath,
    ], options.signal, '视频去音轨复制')
    const after = await probeMediaInfo(outPath, ffmpegPath)
    const width = after.width ?? probe.width
    const height = after.height ?? probe.height
    return {
      relativePath: relativeAssetRef(join(SHOT_ASSET_SUBDIR, outName)),
      absolutePath: outPath,
      kind: 'video',
      mode: 'copy',
      bytes: (await stat(outPath)).size,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(after.duration > 0 ? { durationSec: after.duration } : probe.duration > 0 ? { durationSec: probe.duration } : {}),
      note: `视频已去音轨复制：页面写 \`<video src="${relativeAssetRef(join(SHOT_ASSET_SUBDIR, outName))}" muted playsinline preload="auto">\`（必须 muted，WN-09 缺 muted 判 error）。逐帧渲染会对 <video> 做 currentTime seek，页面用 CSS 控制裁切/缩放/淡入；只播源片某一段加 data-wn-start/data-wn-end（源片秒）+ 可选 data-wn-delay；加 loop 循环该片段（不加播到出点定格）；声音走 web_render_timeline。`,
    }
  }
  if (mode === 'poster') {
    const outName = normalizeAssetTargetName(options.name === undefined ? undefined : stripExt(options.name), '.jpg', `${fallbackBase}-poster`)
    const outPath = join(assetsDir, outName)
    const duration = probe.duration > 0 ? probe.duration : 0
    const rawAt = typeof options.atSec === 'number' && Number.isFinite(options.atSec) && options.atSec >= 0 ? options.atSec : 0
    const at = duration > 0 ? Math.min(rawAt, Math.max(0, duration - 0.05)) : rawAt
    const width = positive(options.width)
    const vf = width === undefined ? undefined : `scale=${String(width)}:-2`
    await runFfmpegOrReject(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-ss', at.toFixed(3), '-i', sourcePath,
      '-frames:v', '1',
      ...(vf === undefined ? [] : ['-vf', vf]),
      '-c:v', 'mjpeg', '-q:v', '2',
      outPath,
    ], options.signal, '视频抽帧（poster）')
    const probeOut = await probeMediaInfo(outPath, ffmpegPath)
    const ref = relativeAssetRef(join(SHOT_ASSET_SUBDIR, outName))
    return {
      relativePath: ref,
      absolutePath: outPath,
      kind: 'image',
      mode: 'poster',
      bytes: (await stat(outPath)).size,
      ...(probeOut.width !== undefined ? { width: probeOut.width } : {}),
      ...(probeOut.height !== undefined ? { height: probeOut.height } : {}),
      note: `已抽第 ${at.toFixed(2)}s 帧为静态图：页面写 \`<img src="${ref}">\` + CSS 动画（Ken Burns / 推拉）；要整段视频动态改用 videoMode="copy"（页面 data-wn-start/data-wn-end 截片段），不要为整片导出 frames 帧序列。`,
    }
  }
  // frames
  if (options.atSec !== undefined && options.atSec !== 0) {
    reject(
      `frames 模式不支持 atSec（原本会被静默忽略）：要截源片某一段用 videoMode="copy" + 页面 data-wn-start/data-wn-end；只要一帧请用 videoMode="poster" + atSec。`,
      'frames ignores atSec',
    )
  }
  const frameFps = typeof options.frameFps === 'number' && Number.isFinite(options.frameFps) && options.frameFps > 0
    ? options.frameFps
    : 12
  const maxFrames = typeof options.maxFrames === 'number' && Number.isFinite(options.maxFrames) && options.maxFrames > 0
    ? Math.floor(options.maxFrames)
    : 300
  const duration = probe.duration > 0 ? probe.duration : 0
  if (duration > 0 && Math.ceil(duration * frameFps) > maxFrames) {
    reject(framesLimitGuidance(duration, frameFps, maxFrames), 'frames exceed maxFrames')
  }
  const dirBase = normalizeAssetTargetName(options.name === undefined ? undefined : stripExt(options.name), '', `${fallbackBase}-frames`)
  const framesDir = join(assetsDir, dirBase)
  await mkdir(framesDir, { recursive: true })
  const width = positive(options.width)
  const vf = `fps=${String(frameFps)}${width === undefined ? '' : `,scale=${String(width)}:-2`}`
  await runFfmpegOrReject(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', sourcePath,
    '-vf', vf,
    '-frames:v', String(maxFrames),
    '-c:v', 'mjpeg', '-q:v', '2',
    '-start_number', '1',
    join(framesDir, 'f_%04d.jpg'),
  ], options.signal, '视频抽帧序列（frames）')
  const { readdir } = await import('node:fs/promises')
  const files = (await readdir(framesDir)).filter((entry) => /^f_\d{4}\.jpg$/u.test(entry)).sort()
  if (files.length === 0) reject('帧序列导出为空 —— 源视频可能没有可解码的视频帧；改用 poster 或 copy。', 'no frames')
  const first = files[0] as string
  const framePattern = relativeAssetRef(join(SHOT_ASSET_SUBDIR, dirBase, 'f_%04d.jpg'))
  const firstRef = relativeAssetRef(join(SHOT_ASSET_SUBDIR, dirBase, first))
  const totalBytes = (await Promise.all(files.map(async (entry) => (await stat(join(framesDir, entry))).size))).reduce((a, b) => a + b, 0)
  return {
    relativePath: firstRef,
    absolutePath: join(framesDir, first),
    kind: 'image',
    mode: 'frames',
    bytes: totalBytes,
    ...(probe.width !== undefined ? { width: probe.width } : {}),
    ...(probe.height !== undefined ? { height: probe.height } : {}),
    ...(duration > 0 ? { durationSec: duration } : {}),
    frameCount: files.length,
    framePattern,
    note: `已导出 ${String(files.length)} 帧（${String(frameFps)}fps，首帧 ${firstRef}，模板 ${framePattern}）：页面用 CSS \`steps(${String(files.length)})\` 背景精灵或 \`<img>\` 序列动画播放；帧序列是高清栅格，控制总字节（可降 width / frameFps）。`,
  }
}

function stripExt(name: string): string {
  const ext = extensionOf(name)
  return ext === '' ? name : name.slice(0, -ext.length)
}

function positive(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

async function realpathOf(path: string): Promise<string> {
  const { realpath } = await import('node:fs/promises')
  try {
    return await realpath(path)
  } catch {
    return resolve(path)
  }
}

/** 清理未完成的帧目录（工具层失败兜底用；不删已成功的素材）。 */
export async function removeQuietly(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true }).catch(() => undefined)
}

export { resolveAssetPathIn }
