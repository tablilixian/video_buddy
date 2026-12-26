/**
 * W5 成片合成去重（2026-12-26）· **内容没变就不重拼**。
 *
 * ## 病灶（5 个已交付会话统计）
 *
 * `web_render_timeline` 每次调用都从 concat 一路跑到混音/烧字幕/交付：
 * 纯复用镜重拼平均 28s（带字幕烧录 31.6–105.0s），而真机会话里 4 次重拼
 * 只是改了 `PROGRESS.md`（没动镜页 / 音源 / 字幕）—— 模型被「交付卡未决项为空」
 * 的回执推着整条 timeline 重跑一遍，只为刷新 `card.json`。
 *
 * ## 三层判据
 *
 * 1. **全量指纹命中**（{@link computeTimelineFingerprint}）：各镜 mp4 文件戳 +
 *    旁白/BGM 文件戳 + 字幕 cues + shotIds/quality/fps/outputName/bgmVolume/输出规格
 *    完全一致 ⇒ 0 耗时返回上次交付摘要（`force: true` 可强制重拼）；
 * 2. **仅 `build/PROGRESS.md`「已知未决」变了** ⇒ card-only 刷新（只重写交付卡，
 *    不重跑 concat / 混音 / 烧字幕）；
 * 3. 其余情况才走完整合成。
 *
 * 状态落 `build/web-native/<name>.timeline-state.json`（`writeFileAtomic`，AR-03）。
 * 文件戳用 `size:mtimeMs`：mp4 重渲 / 音源重合成都会变，且不必把几百 MB 成片
 * 读进内存算 sha256。
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { computeShotContentDigest } from './source-fingerprint.js'
import { shotPaths } from './workspace.js'

export const TIMELINE_STATE_VERSION = 1

/** 落盘的状态档（只存恢复 no-op / card-only 所需的最小事实）。 */
export interface TimelineState {
  readonly version: number
  readonly fingerprint: string
  readonly outputName: string
  readonly filmPath: string
  readonly deliverablePath: string
  readonly assetUrl: string | null
  readonly assetFile: string | null
  readonly nodeId: string | null
  readonly durationSec: number
  readonly width: number
  readonly height: number
  readonly fps: number
  readonly hasAudio: boolean
  readonly loudnessLine?: string
  readonly openIssuesHash: string
  readonly summaryLines: readonly string[]
  readonly updatedAt: number
}

export interface TimelineFingerprintInput {
  readonly shotIds: readonly string[]
  /** 与 `shotIds` 同序的各镜 mp4 路径（`build/web-native/<shotId>.mp4`）。 */
  readonly shotPaths: readonly string[]
  readonly quality: string
  readonly fps: number
  readonly width: number
  readonly height: number
  readonly outputName: string
  readonly narrationPath?: string | undefined
  readonly narrations: readonly { readonly path: string; readonly shotId: string }[]
  readonly bgmPath?: string | undefined
  readonly bgmVolume?: number | undefined
  readonly subtitleCues: readonly unknown[]
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** 文件戳（`size:mtimeMs`）；文件不在返回 `missing`。 */
export async function fileStamp(path: string): Promise<string> {
  try {
    const info = await stat(path)
    return `${String(info.size)}:${String(info.mtimeMs)}`
  } catch {
    return 'missing'
  }
}

/** 字幕 cues 的规范化 JSON（只取会改变画面的字段，键序固定）。 */
function canonicalCues(cues: readonly unknown[]): string {
  return JSON.stringify(cues.map((cue) => {
    const record = (cue !== null && typeof cue === 'object' ? cue : {}) as Record<string, unknown>
    return {
      start: typeof record.start === 'number' ? record.start : 0,
      end: typeof record.end === 'number' ? record.end : 0,
      zh: typeof record.zh === 'string' ? record.zh : '',
      en: typeof record.en === 'string' ? record.en : '',
      text: typeof record.text === 'string' ? record.text : '',
    }
  }))
}

/** 全量内容指纹：任一输入变了就不是同一个成片。 */
export async function computeTimelineFingerprint(input: TimelineFingerprintInput): Promise<string> {
  const shotStamps = await Promise.all(input.shotPaths.map((path) => fileStamp(path)))
  const narrations = await Promise.all([...input.narrations]
    .sort((a, b) => a.shotId.localeCompare(b.shotId) || a.path.localeCompare(b.path))
    .map(async (item) => ({ shotId: item.shotId, path: item.path, stamp: await fileStamp(item.path) })))
  const payload = {
    v: TIMELINE_STATE_VERSION,
    shotIds: input.shotIds,
    shotStamps,
    quality: input.quality,
    fps: input.fps,
    size: `${String(input.width)}x${String(input.height)}`,
    outputName: input.outputName,
    narrationPath: input.narrationPath ?? '',
    narrationPathStamp: input.narrationPath === undefined ? '' : await fileStamp(input.narrationPath),
    narrations,
    bgmPath: input.bgmPath ?? '',
    bgmStamp: input.bgmPath === undefined ? '' : await fileStamp(input.bgmPath),
    bgmVolume: input.bgmVolume ?? null,
    cues: sha256(canonicalCues(input.subtitleCues)),
  }
  return sha256(JSON.stringify(payload))
}

/** 「已知未决」文本的哈希（card-only 判定用；空值归一成空串）。 */
export function hashOpenIssues(openIssues: string | null | undefined): string {
  return sha256((openIssues ?? '').trim())
}

/** 状态档路径：`build/web-native/<name>.timeline-state.json`（`<name>` 去掉 `.mp4`）。 */
export function timelineStatePath(outDir: string, normalizedOutputName: string): string {
  const base = normalizedOutputName.replace(/\.mp4$/iu, '')
  return join(outDir, `${base}.timeline-state.json`)
}

export async function readTimelineState(path: string): Promise<TimelineState | null> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<TimelineState>
    if (parsed.version !== TIMELINE_STATE_VERSION) return null
    if (typeof parsed.fingerprint !== 'string' || parsed.fingerprint === '') return null
    if (typeof parsed.filmPath !== 'string' || typeof parsed.outputName !== 'string') return null
    if (typeof parsed.durationSec !== 'number' || typeof parsed.fps !== 'number') return null
    return {
      version: TIMELINE_STATE_VERSION,
      fingerprint: parsed.fingerprint,
      outputName: parsed.outputName,
      filmPath: parsed.filmPath,
      deliverablePath: typeof parsed.deliverablePath === 'string' ? parsed.deliverablePath : '',
      assetUrl: typeof parsed.assetUrl === 'string' ? parsed.assetUrl : null,
      assetFile: typeof parsed.assetFile === 'string' ? parsed.assetFile : null,
      nodeId: typeof parsed.nodeId === 'string' ? parsed.nodeId : null,
      durationSec: parsed.durationSec,
      width: typeof parsed.width === 'number' ? parsed.width : 0,
      height: typeof parsed.height === 'number' ? parsed.height : 0,
      fps: parsed.fps,
      hasAudio: parsed.hasAudio === true,
      ...(typeof parsed.loudnessLine === 'string' ? { loudnessLine: parsed.loudnessLine } : {}),
      openIssuesHash: typeof parsed.openIssuesHash === 'string' ? parsed.openIssuesHash : '',
      summaryLines: Array.isArray(parsed.summaryLines)
        ? parsed.summaryLines.filter((line): line is string => typeof line === 'string')
        : [],
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    }
  } catch {
    return null
  }
}

export async function writeTimelineState(path: string, state: TimelineState): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFileAtomic(path, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
}

/** 状态档存在且成片/交付件仍在盘上（no-op 前置条件）。 */
export function stateArtifactsExist(state: TimelineState): boolean {
  if (state.filmPath === '' || !existsSync(state.filmPath)) return false
  if (state.deliverablePath === '') return false
  return existsSync(state.deliverablePath)
}

/**
 * F3 内容令牌（W5 P0-4）：把 `web_render_timeline` 的目标键从「参数哈希」升级为
 * 「全镜源摘要 + 音源文件戳 + 字幕 + 参数」——改过任一镜页后重拼是新目标（重新计次），
 * 内容没变反复拼仍熔断；改 `outputName` 也绕不过（base 目标键只认 shotIds）。
 */
export async function computeTimelineContentToken(
  projectDir: string,
  projectId: string,
  args: unknown,
): Promise<string | undefined> {
  const record = (args !== null && typeof args === 'object' ? args : null) as Record<string, unknown> | null
  if (record === null) return undefined
  const shotIds = Array.isArray(record.shotIds)
    ? record.shotIds.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
    : []
  if (shotIds.length === 0) return undefined
  const shots: string[] = []
  for (const shotId of shotIds) {
    let digest = 'nodigest'
    try {
      digest = (await computeShotContentDigest(shotPaths(projectDir, projectId, shotId))) ?? 'nodigest'
    } catch {
      // 读盘失败 fail open：保留 nodigest，不阻断调用。
    }
    shots.push(`${shotId}:${digest}`)
  }
  const audioStamp = async (value: unknown): Promise<string> => {
    if (typeof value !== 'string' || value.trim() === '') return ''
    const path = value.trim()
    return `${path}:${await fileStamp(path)}`
  }
  const narration = Array.isArray(record.narrations)
    ? await Promise.all(record.narrations.map(async (item) => {
      const entry = (item !== null && typeof item === 'object' ? item : {}) as Record<string, unknown>
      return {
        shotId: typeof entry.shotId === 'string' ? entry.shotId : '',
        audio: await audioStamp(entry.path),
      }
    }))
    : []
  const cues = Array.isArray(record.subtitles) ? sha256(canonicalCues(record.subtitles)) : ''
  const payload = {
    shots,
    narrationPath: await audioStamp(record.narrationPath),
    narration,
    bgmPath: await audioStamp(record.bgmPath),
    bgmVolume: typeof record.bgmVolume === 'number' ? record.bgmVolume : null,
    quality: typeof record.quality === 'string' ? record.quality : 'high',
    fps: typeof record.fps === 'number' ? record.fps : null,
    subtitles: cues,
  }
  return sha256(JSON.stringify(payload)).slice(0, 32)
}
