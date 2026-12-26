/**
 * 官网视频下载缓存（W5 · 2026-12-26）。
 *
 * 真机会话 7caf2dd1：`download_site_video` 15 次调用里 8 次恰好 240s 超时（同 URL 反复重试，
 * 单会话烧掉 32 分钟）。除把超时映射成可读错误码 + 进 F4 熔断外，这里再补一条：
 * **同 URL 之前已成功下载过 ⇒ 直接复用现有节点与本地文件，不再发网络请求**。
 *
 * 缓存落 `<项目目录>/build/site-video-cache.json`（`writeFileAtomic`，AR-03）；
 * 命中前调用方还要核对节点仍在画布上、本地文件仍在盘上，任一不在就回落重新下载。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

export interface SiteVideoCacheEntry {
  readonly url: string
  readonly nodeId: string
  readonly localPath: string
  readonly assetUrl: string
  readonly bytes: number
  readonly durationSec: number
  readonly width?: number
  readonly height?: number
  readonly title: string
  readonly cachedAt: number
}

interface SiteVideoCacheFile {
  readonly version: number
  readonly entries: Record<string, SiteVideoCacheEntry>
}

const CACHE_VERSION = 1

function cachePathOf(projectDir: string): string {
  return join(projectDir, 'build', 'site-video-cache.json')
}

async function readCache(projectDir: string): Promise<Record<string, SiteVideoCacheEntry>> {
  try {
    const parsed = JSON.parse(await readFile(cachePathOf(projectDir), 'utf8')) as Partial<SiteVideoCacheFile>
    if (parsed.version !== CACHE_VERSION || parsed.entries === null || typeof parsed.entries !== 'object') return {}
    return parsed.entries as Record<string, SiteVideoCacheEntry>
  } catch {
    return {}
  }
}

/** 查同 URL 的已成功下载记录（本地文件不在盘上视为未命中）。 */
export async function lookupSiteVideo(projectDir: string, url: string): Promise<SiteVideoCacheEntry | null> {
  const entries = await readCache(projectDir)
  const hit = entries[url]
  if (hit === undefined || typeof hit.localPath !== 'string' || hit.localPath === '') return null
  if (!existsSync(hit.localPath)) return null
  return hit
}

/** 记一条成功下载（按 URL 去重覆盖）。失败不阻断下载主流程。 */
export async function rememberSiteVideo(projectDir: string, entry: SiteVideoCacheEntry): Promise<void> {
  const path = cachePathOf(projectDir)
  const entries = await readCache(projectDir)
  const next: SiteVideoCacheFile = { version: CACHE_VERSION, entries: { ...entries, [entry.url]: entry } }
  await mkdir(dirname(path), { recursive: true })
  await writeFileAtomic(path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
}
