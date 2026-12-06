/**
 * CV-502 · C：`web_render_shot` 的源码指纹与无变更复用判据。
 *
 * `judgeSegmentReuse`（timeline）按 mtime 判旧片，解决的是「拼片时别拿旧画面」；本模块
 * 解决的是「同内容重复调用渲染工具」——日晷会话 13 次渲染里混着同稿重渲，每次 25s。
 *
 * 判据有三条硬边界：
 * 1. 参与指纹的是**会改变像素的三份源文件** `index.html` / `data.json` / `tokens.css`
 *    + 渲染参数（镜 id / 档位 / fps / 镜时长 / 画幅）。少一份、少一个参数都可能把不同画面
 *    当成同一张；`data.json` 缺失用固定哨兵入账，与「空对象」区分。
 * 2. sidecar 是**提示性缓存**：读不出来、版本不符、产物 mp4 不在 ⇒ 一律重渲（fail open）。
 *    缓存只藏在 `build/web-native/<shotId>.mp4.fingerprint.json`，不进画布、不进交付卡。
 * 3. 复用时**不绑卡、不写版本链**：这是「沿用上一次成片」，不是新产物；否则一次无变更
 *    调用又会多一张活动成片，正是 T1 修的那个毛病。
 */
import { createHash } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'

export const SOURCE_FINGERPRINT_VERSION = 1
const MISSING_SENTINEL = '<missing>'

export interface RenderFingerprintParams {
  readonly shotId: string
  readonly quality: string
  readonly fps: number
  readonly shotSeconds: number | undefined
  readonly canvas: { readonly width: number; readonly height: number }
}

/** 源码 + 参数指纹；顺序固定，改一处就变。 */
export function sourceFingerprintOf(parts: readonly { readonly name: string; readonly content: string }[]): string {
  const hash = createHash('sha256')
  hash.update(`v${String(SOURCE_FINGERPRINT_VERSION)}\n`)
  for (const part of parts) {
    hash.update(`${part.name.length}:${part.name}|${part.content.length}:${part.content}\n`)
  }
  return hash.digest('hex')
}

/**
 * 读盘算指纹。任一必读文件读失败（非 ENOENT）返回 null —— 交给调用方 fail open 重渲。
 */
export async function computeRenderFingerprint(
  paths: { readonly htmlPath: string; readonly dataPath: string; readonly tokensPath: string },
  params: RenderFingerprintParams,
  read: (path: string, encoding: 'utf8') => Promise<string> = readFile,
): Promise<string | null> {
  const contentOf = async (path: string): Promise<string | null> => {
    try {
      return await read(path, 'utf8')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return MISSING_SENTINEL
      return null
    }
  }
  const html = await contentOf(paths.htmlPath)
  const data = await contentOf(paths.dataPath)
  const tokens = await contentOf(paths.tokensPath)
  if (html === null || data === null || tokens === null) return null
  return sourceFingerprintOf([
    { name: 'index.html', content: html },
    { name: 'data.json', content: data },
    { name: 'tokens.css', content: tokens },
    {
      name: 'render-params',
      content: JSON.stringify({
        shotId: params.shotId,
        quality: params.quality,
        fps: params.fps,
        shotSeconds: params.shotSeconds ?? null,
        canvas: params.canvas,
      }),
    },
  ])
}

export interface RenderReuseFacts {
  readonly fingerprint: string | null
  readonly previous: string | undefined
  readonly outputExists: boolean
  readonly force: boolean
}

export interface RenderReuseVerdict {
  readonly reuse: boolean
  readonly note: string
}

/** 未变更 ⇒ 复用；指纹算不出来 / 缓存缺失 / 强制重渲 ⇒ 照旧渲染。 */
export function judgeRenderReuse(facts: RenderReuseFacts): RenderReuseVerdict {
  if (facts.force) return { reuse: false, note: '显式 force:true —— 即使源码未变也重渲' }
  if (facts.fingerprint === null) return { reuse: false, note: '' }
  if (!facts.outputExists) return { reuse: false, note: '' }
  if (facts.previous === undefined || facts.previous !== facts.fingerprint) return { reuse: false, note: '' }
  return {
    reuse: true,
    note: '源码未变（index.html + data.json + tokens.css 指纹一致）⇒ 复用上一次成片，未启动渲染、未新增版本节点。'
      + '改任一源文件或渲染参数后再渲；确需同稿重渲传 force:true。',
  }
}

export function renderFingerprintPath(outputPath: string): string {
  return `${outputPath}.fingerprint.json`
}

interface FingerprintSidecar {
  readonly version: number
  readonly fingerprint: string
  readonly shotId?: string
  readonly createdAt?: number
}

/** 缓存损坏 / 版本不符一律当「没有」（fail open，绝不把坏缓存说成命中）。 */
export async function readRenderFingerprint(
  outputPath: string,
  read: (path: string, encoding: 'utf8') => Promise<string> = readFile,
): Promise<string | undefined> {
  const file = renderFingerprintPath(outputPath)
  if (!existsSync(file)) return undefined
  try {
    const parsed: unknown = JSON.parse(await read(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return undefined
    const sidecar = parsed as Partial<FingerprintSidecar>
    if (sidecar.version !== SOURCE_FINGERPRINT_VERSION) return undefined
    return typeof sidecar.fingerprint === 'string' && sidecar.fingerprint.length > 0 ? sidecar.fingerprint : undefined
  } catch {
    return undefined
  }
}

export async function writeRenderFingerprint(
  outputPath: string,
  fingerprint: string,
  meta: { readonly shotId: string; readonly now: () => number },
  write: (path: string, content: string, encoding: 'utf8') => Promise<void> = writeFile,
): Promise<void> {
  const sidecar: FingerprintSidecar = {
    version: SOURCE_FINGERPRINT_VERSION,
    fingerprint,
    shotId: meta.shotId,
    createdAt: meta.now(),
  }
  await write(renderFingerprintPath(outputPath), `${JSON.stringify(sidecar, null, 2)}\n`, 'utf8')
}

/** 渲染失败 / 预检挡下时清掉旧缓存，避免下次「复用」一份已经不存在的片。 */
export async function clearRenderFingerprint(
  outputPath: string,
  remove: (path: string, options: { force: boolean }) => Promise<void> = rm,
): Promise<void> {
  await remove(renderFingerprintPath(outputPath), { force: true })
}
