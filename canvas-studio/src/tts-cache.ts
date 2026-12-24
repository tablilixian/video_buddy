/**
 * CV-502 · E：逐段旁白合成缓存（文本 + 音色 hash）。
 *
 * 日晷 15s 会话 TTS 4 次 ×60s；改文案 / 改机位后整批重配，钱和时间都白花。缓存按段命中，
 * 只重合成真正变更的段。key 必须包含：**文本、声音设计、音色锚、语速/音高、逐段镜位、锚种子**。
 * 漏掉任何一项都会把不同声音 / 不同镜的旁白当成同一段，那比多花 60s 更贵。
 *
 * 锚种子取显式 `refaudio`；没给时首段用自己的文本，后续段用**首段实际节点 id**：
 * 首段改稿或重配换了节点 ⇒ 克隆源变了 ⇒ 后续段全批 miss，否则一份稿子里混两个音色。
 * 缓存落 `<project>/build/tts-cache/<key>.json`，只存真值时长与节点句柄，不存音频二进制；
 * 产物是画布节点，读取失败一律 miss（fail open 到合成）。
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const TTS_CACHE_VERSION = 2

export interface NarrationCacheFacts {
  readonly text: string
  readonly instructPrompt: string | undefined
  readonly refaudio: string | undefined
  readonly speed: number | undefined
  readonly pitchSemitones: number | undefined
  readonly shotNodeIds: readonly string[] | undefined
  /** 显式音色锚；无显式锚时首段用自身文本、后续段用首段实际节点 id。 */
  readonly anchorSeed: string
}

/** 纯函数：同一段文本 + 同一套音色参数 ⇒ 同一 key。 */
export function narrationCacheKeyOf(facts: NarrationCacheFacts): string {
  const payload = JSON.stringify({
    v: TTS_CACHE_VERSION,
    text: facts.text,
    instructPrompt: facts.instructPrompt ?? null,
    refaudio: facts.refaudio ?? null,
    speed: facts.speed ?? null,
    pitchSemitones: facts.pitchSemitones ?? null,
    shotNodeIds: [...(facts.shotNodeIds ?? [])].sort(),
    anchorSeed: facts.anchorSeed,
  })
  return createHash('sha256').update(payload).digest('hex')
}

export interface SpeechCacheEntry {
  readonly nodeId: string
  readonly url: string
  readonly filename?: string
  readonly duration: number
  readonly text: string
  /** 落盘时的节点修订号（= 节点 generationId）：原地覆盖后必须变，旧音频不能冒充新音频。 */
  readonly generationId: string
  readonly warnings?: readonly string[]
}

interface SpeechCacheFile extends SpeechCacheEntry {
  readonly version: number
  readonly key: string
  readonly createdAt: number
}

function cacheFile(projectDir: string, key: string): string {
  return join(projectDir, 'build', 'tts-cache', `${key}.json`)
}

/** 形状不合法 / 版本不符 / key 对不上都当 miss，绝不拿半截缓存冒充真值。 */
export function isUsableCacheEntry(value: unknown, key: string): value is SpeechCacheEntry {
  if (value === null || typeof value !== 'object') return false
  const entry = value as Partial<SpeechCacheFile>
  return entry.version === TTS_CACHE_VERSION && entry.key === key
    && typeof entry.nodeId === 'string' && entry.nodeId.length > 0
    && typeof entry.url === 'string' && entry.url.length > 0
    && typeof entry.duration === 'number' && Number.isFinite(entry.duration)
    && typeof entry.text === 'string'
    && typeof entry.generationId === 'string' && entry.generationId.length > 0
}

/**
 * 缓存条目是否仍对应画布上那个音频节点（D7）：节点活跃、修订号 / URL / 歌词文本全同。
 * 原地覆盖会换 generationId 与 lyrics —— 任一不符即 miss，绝不拿旧条目冒充新音频。
 */
export function speechCacheEntryMatchesNode(
  entry: SpeechCacheEntry,
  node: { readonly kind: string; readonly toolName?: string; readonly retired?: boolean; readonly supersededBy?: string; readonly generationId?: string; readonly url?: string; readonly lyrics?: string } | undefined,
): boolean {
  if (node === undefined) return false
  if (node.kind !== 'audio' || node.toolName !== 'tts_voiceover') return false
  if (node.retired === true || node.supersededBy !== undefined) return false
  return node.generationId === entry.generationId
    && node.url === entry.url
    && node.lyrics === entry.text
}

export async function readNarrationCache(
  projectDir: string,
  key: string,
  read: (path: string, encoding: 'utf8') => Promise<string> = readFile,
): Promise<SpeechCacheEntry | undefined> {
  try {
    const parsed: unknown = JSON.parse(await read(cacheFile(projectDir, key), 'utf8'))
    return isUsableCacheEntry(parsed, key) ? parsed : undefined
  } catch {
    return undefined
  }
}

export async function writeNarrationCache(
  projectDir: string,
  key: string,
  entry: SpeechCacheEntry,
  options: {
    readonly now: () => number
    readonly mkdir?: (path: string, opts: { recursive: boolean }) => Promise<unknown>
    readonly write?: (path: string, content: string, encoding: 'utf8') => Promise<void>
  },
): Promise<void> {
  const file = cacheFile(projectDir, key)
  const makeDir = options.mkdir ?? mkdir
  const save = options.write ?? writeFile
  await makeDir(dirname(file), { recursive: true })
  const payload: SpeechCacheFile = {
    version: TTS_CACHE_VERSION,
    key,
    ...entry,
    createdAt: options.now(),
  }
  await save(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
}
