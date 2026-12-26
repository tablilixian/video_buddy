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
import { createReadStream, existsSync } from 'node:fs'
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const SOURCE_FINGERPRINT_VERSION = 2
const MISSING_SENTINEL = '<missing>'

export interface RenderFingerprintParams {
  readonly shotId: string
  readonly quality: string
  readonly fps: number
  readonly shotSeconds: number | undefined
  readonly canvas: { readonly width: number; readonly height: number }
  /** 成片输出尺寸（项目 OutputSpec）：尺寸变了旧产物不能复用。 */
  readonly outputSize?: { readonly width: number; readonly height: number }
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

/** 镜目录里的素材子目录名（`web_attach_shot_asset` 落点）。 */
export const SHOT_ASSETS_DIR = 'assets'

async function sha256OfFile(path: string): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('error', reject)
    stream.on('data', (chunk) => { hash.update(chunk) })
    stream.on('end', () => { resolve(hash.digest('hex')) })
  })
}

async function walkFiles(root: string, prefix: string): Promise<string[]> {
  let entries: { name: string; isDirectory(): boolean; isFile(): boolean }[]
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const out: string[] = []
  for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      out.push(...await walkFiles(join(root, entry.name), rel))
    } else if (entry.isFile()) {
      out.push(rel)
    }
  }
  return out
}

/**
 * 2026-12-16（R4）：镜目录 `assets/**` 的内容摘要。素材变更（换图 / 重切帧序列 / 重导出 video）
 * 必须换指纹 —— 否则 `web_render_shot` 会把「素材变了但三份源文件没动」当成源码未变复用旧片。
 */
export async function shotAssetsDigest(shotDir: string): Promise<{ name: string; content: string }[]> {
  const root = join(shotDir, SHOT_ASSETS_DIR)
  const files = await walkFiles(root, '')
  const parts: { name: string; content: string }[] = []
  for (const rel of files) {
    const full = join(root, rel)
    try {
      const info = await stat(full)
      const digest = await sha256OfFile(full)
      parts.push({ name: `asset:${rel}`, content: `${String(info.size)}:${digest}` })
    } catch {
      parts.push({ name: `asset:${rel}`, content: '<unreadable>' })
    }
  }
  return parts.length === 0 ? [{ name: 'assets', content: '<none>' }] : parts
}

/** 镜目录 `assets/**` 的最新 mtime（ms）；无素材返回 undefined（供 timeline 复用判据）。 */
export async function newestAssetMtimeMs(shotDir: string): Promise<number | undefined> {
  const root = join(shotDir, SHOT_ASSETS_DIR)
  if (!existsSync(root)) return undefined
  const files = await walkFiles(root, '')
  let newest: number | undefined
  for (const rel of files) {
    try {
      const info = await stat(join(root, rel))
      if (newest === undefined || info.mtimeMs > newest) newest = info.mtimeMs
    } catch { /* 读不到就不参与比较 */ }
  }
  return newest
}

/**
 * 只算**镜页源内容**（index.html + data.json + tokens.css + assets/**）的摘要，不含渲染参数。
 *
 * W3 强化 P1-1：给 F3 同目标熔断当「内容令牌」—— 改稿（内容变）⇒ 新令牌 ⇒ 计次重置；
 * 同内容反复渲仍是同一令牌 ⇒ 照旧熔断。读失败返回 null（调用方 fail open：不传令牌）。
 */
export async function computeShotContentDigest(
  paths: {
    readonly htmlPath: string
    readonly dataPath: string
    readonly tokensPath: string
    readonly dir?: string
  },
  read: (path: string, encoding: 'utf8') => Promise<string> = readFile,
): Promise<string | null> {
  const parts = await sourcePartsOf(paths, read)
  return parts === null ? null : sourceFingerprintOf(parts)
}

async function sourcePartsOf(
  paths: {
    readonly htmlPath: string
    readonly dataPath: string
    readonly tokensPath: string
    readonly dir?: string
  },
  read: (path: string, encoding: 'utf8') => Promise<string> = readFile,
): Promise<{ name: string; content: string }[] | null> {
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
  // 2026-12-16（R4）：镜目录 assets/** 一并入账（素材增删改换指纹）。读目录失败不挡渲染（fail open：空摘要）。
  const assets = await shotAssetsDigest(paths.dir ?? dirname(paths.htmlPath)).catch(() => [])
  return [
    { name: 'index.html', content: html },
    { name: 'data.json', content: data },
    { name: 'tokens.css', content: tokens },
    ...assets,
  ]
}

/**
 * 读盘算指纹。任一必读文件读失败（非 ENOENT）返回 null —— 交给调用方 fail open 重渲。
 */
export async function computeRenderFingerprint(
  paths: {
    readonly htmlPath: string
    readonly dataPath: string
    readonly tokensPath: string
    /** 镜目录（`shotPaths(...).dir`）；缺省取 htmlPath 所在目录。 */
    readonly dir?: string
  },
  params: RenderFingerprintParams,
  read: (path: string, encoding: 'utf8') => Promise<string> = readFile,
): Promise<string | null> {
  const parts = await sourcePartsOf(paths, read)
  if (parts === null) return null
  return sourceFingerprintOf([
    ...parts,
    {
      name: 'render-params',
      content: JSON.stringify({
        shotId: params.shotId,
        quality: params.quality,
        fps: params.fps,
        shotSeconds: params.shotSeconds ?? null,
        canvas: params.canvas,
        outputSize: params.outputSize ?? null,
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
