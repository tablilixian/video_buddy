/**
 * 脚本化改稿自动复检（CV-502 · N5 / D9）。
 *
 * ## 它补的是哪一块
 *
 * 真机 T6：agent 用 Python 生成器产出 HTML，再 `cp` 进 `web-native/shot-02/`。生成器新增了
 * `lbAxis` 这个 `data-bind`，而盘上 `data.json` 还是上一次写入的 17 个键 —— 下发路由调
 * `applyBindings` 时缺键抛错、整页原样下发，18 处 `___` 全部入片；而当时的预检不读盘上
 * `data.json`，回执写着「全过」。
 *
 * 注意：**不是 `cp` 绕过了注入**（注入本来就在下发时），而是「HTML 与 data.json 的键对不上 +
 * 注入全有或全无 + 失败被吞」三件事叠加。S1 已让渲染前预检读盘上 data，本模块把同一套判据
 * **提前到脚本改稿之后**，并把「注入试算」直接摆到回执里。
 *
 * ## 边界
 *
 * - 只提示、不拦截（D2）；不把注入结果写回 HTML（注入是下发时行为，写回会烘死数据）；
 * - 第一轮覆盖 bash / write / edit；脚本内部写但命令文本没提到目标文件的情况不覆盖（渲染前 S1 兜底）；
 * - 判据全部复用：`readShotBindings`（S1）/ `preflightFile` / `applyBindings` / `bindingSites`。
 */
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { applyBindings, resolveToken } from './bindings.js'
import { DEFAULT_CANVAS, DEFAULT_FPS, preflightFile, type PreflightResult } from './preflight.js'
import { bindingSites } from './rules/bindings.js'
import { readShotBindings, readShotDeclaration, shotPaths } from './workspace.js'

/**
 * 复检只用到 `shotPaths` 的盘路径部分（`projectId` 只进 URL）。
 * 中间件手上只有 `projectDir`，所以用一个固定安全段占位，不伪造真实项目 id。
 */
export const RECHECK_PROJECT_ID = 'recheck'

const SHOT_FILE_PATTERN = 'web-native/([A-Za-z0-9_-]{1,64})/(index\\.html|data\\.json|tokens\\.css)'

/** 命令里的写入意图（避免 `cat` / `ls` / `grep` / `ffprobe` 这类只读命令也触发复检）。 */
const WRITE_INTENT = /(^|[\s;&|(])(cp|mv|rm|tee|truncate)\s|sed\s+(-[^\s]*\s+)*-i|>>?\s*[^&|]|\bwrite_text\b|\bwriteFileSync\b|\bwriteFile\b|\bjson\.dump\b|\bopen\s*\([^)]*['"]w|\.write\s*\(/u

/** 文本里出现的镜文件路径 → shotId（写工具用；不做写入意图判断，工具本身就是写入）。 */
export function detectShotIdsInText(text: string): string[] {
  const pattern = new RegExp(SHOT_FILE_PATTERN, 'gu')
  const shots: string[] = []
  for (const match of text.matchAll(pattern)) {
    const shotId = match[1]
    if (shotId !== undefined && !shots.includes(shotId)) shots.push(shotId)
  }
  return shots
}

/**
 * write / edit 的文件路径 → shotId。除了完整路径，也认「cwd 已在镜目录、只写裸文件名」。
 */
export function detectShotIdsInPath(path: string, cwd?: string | undefined): string[] {
  const direct = detectShotIdsInText(path)
  if (direct.length > 0) return direct
  if (!/^(index\.html|data\.json|tokens\.css)$/u.test(basename(path))) return []
  const shot = /web-native\/([A-Za-z0-9_-]{1,64})$/u.exec((cwd ?? '').replace(/\/+$/u, ''))?.[1]
  return shot === undefined ? [] : [shot]
}

/**
 * bash 命令 → 被改动的镜（纯函数）。
 *
 * 同时认两种写法：
 * - 命令里直接出现 `web-native/<shot>/<file>`；
 * - 先 `cd .../web-native/<shot>`，再操作裸文件名（`index.html` 等）。
 *
 * 只读命令（没有写入意图）返回空数组 —— 这是「不制造噪音」的主要闸。
 */
export function detectTouchedShots(command: string): string[] {
  if (!WRITE_INTENT.test(command)) return []
  const shots = detectShotIdsInText(command)
  // `cd <...>/web-native/<shot>` 后写裸文件名的形态。
  const cdPattern = /cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/gu
  for (const match of command.matchAll(cdPattern)) {
    const path = (match[1] ?? match[2] ?? match[3] ?? '').replace(/\/+$/u, '')
    const shot = /web-native\/([A-Za-z0-9_-]{1,64})$/u.exec(path)?.[1]
    if (shot !== undefined && !shots.includes(shot)) shots.push(shot)
  }
  return shots
}

export interface ShotRecheck {
  readonly shotId: string
  readonly htmlExists: boolean
  /** 盘上三份源文件的 mtime+size 指纹（去重用）。 */
  readonly fingerprint: string
  readonly preflight: PreflightResult | undefined
  /** 页面里 `data-bind` 的处数。 */
  readonly binds: number
  /** 按当前 `data.json` 真正能注入的处数。 */
  readonly injectable: number
  /** 缺的 token（data.json 没有 / 文件缺失 / 解析失败）。 */
  readonly missing: readonly string[]
  /** 绑到了对象 / 数组的 token（注入会抛）。 */
  readonly invalid: readonly string[]
  /** `data.json` 读不出来时的原因。 */
  readonly dataError: string | undefined
  readonly ok: boolean
  /** bash / write 回执用的多行说明。 */
  readonly lines: readonly string[]
  /** 预览回执用的一行摘要。 */
  readonly compact: string
}

async function fingerprintOf(paths: { htmlPath: string; dataPath: string; tokensPath: string }): Promise<string> {
  const parts: string[] = []
  for (const path of [paths.htmlPath, paths.dataPath, paths.tokensPath]) {
    try {
      const info = await stat(path)
      parts.push(`${info.mtimeMs}:${info.size}`)
    } catch {
      parts.push('-')
    }
  }
  return parts.join('|')
}

function scalarOf(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

/**
 * 复检一镜（只读盘，不启动窗口 / ffmpeg）。
 *
 * 失败也返回结构化结果，从不抛 —— 调用方（bash / write 中间件）不该因为辅助设施失败而陪葬。
 */
export async function recheckShot(options: {
  readonly projectDir: string
  readonly shotId: string
  readonly projectId?: string | undefined
  readonly fps?: number | undefined
}): Promise<ShotRecheck> {
  const projectId = options.projectId ?? RECHECK_PROJECT_ID
  const paths = shotPaths(options.projectDir, projectId, options.shotId)
  const fingerprint = await fingerprintOf(paths)
  let html: string
  try {
    html = await readFile(paths.htmlPath, 'utf8')
  } catch {
    return {
      shotId: options.shotId, htmlExists: false, fingerprint,
      preflight: undefined, binds: 0, injectable: 0, missing: [], invalid: [],
      dataError: undefined, ok: true, lines: [], compact: '',
    }
  }

  const dataOnDisk = await readShotBindings(paths.dataPath)
  const declaration = await readShotDeclaration({ projectDir: options.projectDir, projectId, shotId: options.shotId })
  const preflight = await preflightFile(paths.htmlPath, {
    ...(declaration.shotSeconds === undefined ? {} : { shotSeconds: declaration.shotSeconds }),
    canvas: declaration.canvas ?? DEFAULT_CANVAS,
    fps: options.fps ?? DEFAULT_FPS,
    ...(dataOnDisk.bindings === undefined ? {} : { bindings: dataOnDisk.bindings }),
    ...(dataOnDisk.error === undefined ? {} : { bindingsError: dataOnDisk.error }),
  })

  const sites = bindingSites(html)
  const tokens = [...new Set(sites.map((site) => site.token).filter((token) => token !== ''))]
  const data = dataOnDisk.bindings
  const dataError = dataOnDisk.error
    ?? (data === undefined && tokens.length > 0 ? '镜目录里没有 data.json（页面里的占位不会注入）' : undefined)
  const missing = data === undefined ? tokens : tokens.filter((token) => !resolveToken(data, token).found)
  const invalid = data === undefined
    ? []
    : tokens.filter((token) => {
        const resolved = resolveToken(data, token)
        return resolved.found && !scalarOf(resolved.value)
      })
  const injectable = data === undefined
    ? 0
    : sites.filter((site) => {
        const resolved = resolveToken(data, site.token)
        return resolved.found && scalarOf(resolved.value)
      }).length

  // 真正跑一遍注入（不复用上面的逐项判断）：证明「现在这一页会不会整页不注入」。
  let injectionError: string | undefined
  let injected = 0
  if (data !== undefined) {
    try {
      injected = applyBindings(html, data).injected.length
    } catch (cause) {
      injectionError = cause instanceof Error ? cause.message : String(cause)
    }
  }
  const ok = preflight.ok && missing.length === 0 && invalid.length === 0
    && dataError === undefined && injectionError === undefined

  const lines: string[] = []
  const details: string[] = []
  if (dataError !== undefined) details.push(`  · ${dataError}`)
  if (missing.length > 0) {
    details.push(`  · 注入试算：${String(sites.length)} 处 data-bind，${String(injectable)} 处可注入；缺 ${missing.slice(0, 8).join('、')}`)
  }
  if (invalid.length > 0) {
    details.push(`  · 绑到对象/数组：${invalid.slice(0, 8).join('、')}（data.json 只能放字符串 / 数字 / 布尔）`)
  }
  if (injectionError !== undefined && missing.length === 0 && invalid.length === 0) {
    details.push(`  · 注入抛错：${injectionError.slice(0, 200)}`)
  }
  for (const error of preflight.errors.slice(0, 3)) details.push(`  · ${error}`)
  if (!ok) {
    lines.push(
      `⚠ 脚本改稿复检 · ${options.shotId}：预检未过`,
      ...details,
      `  · 渲染 / 预览时整页不会注入，${String(sites.length)} 处占位会原样入片。`
        + '把缺的 key 补进 `data.json`（或改掉这些 data-bind）后直接 `web_render_shot`。',
    )
  } else {
    lines.push(
      `⚙ 脚本改稿复检 · ${options.shotId}：预检全过 · 注入试算 ${String(injected)}/${String(sites.length)}`
        + `${sites.length === 0 ? '（页面没有 data-bind）' : ' · 0 残留占位'}`,
    )
  }

  const compact = !ok
    ? `⚠ 注入自检：${String(sites.length)} 处 data-bind，${String(injectable)} 处可注入`
      + `${missing.length === 0 ? '' : `（缺 ${missing.slice(0, 6).join('、')}）`}`
      + ' —— 缺的会以占位文本显示；补 `data.json` 后再渲染'
    : sites.length === 0
      ? '注入自检：页面没有 data-bind（静态镜）'
      : `注入自检：${String(injected)}/${String(sites.length)} 可注入，0 残留占位`

  return {
    shotId: options.shotId,
    htmlExists: true,
    fingerprint,
    preflight,
    binds: sites.length,
    injectable,
    missing,
    invalid,
    dataError,
    ok,
    lines,
    compact,
  }
}

/** 进程内指纹缓存：同一镜连续脚本改稿时不重复贴长文。 */
const recheckCache = new Map<string, string>()

/** 测试 / 重载用：清空去重缓存。 */
export function clearScriptRecheckCache(): void {
  recheckCache.clear()
}

/**
 * 批量复检（中间件入口）：指纹没变的镜直接跳过，返回要追加的回执行。
 */
export async function recheckTouchedShots(options: {
  readonly projectDir: string
  readonly shotIds: readonly string[]
  readonly fps?: number | undefined
}): Promise<string[]> {
  const lines: string[] = []
  for (const shotId of options.shotIds) {
    try {
      const result = await recheckShot({
        projectDir: options.projectDir,
        shotId,
        ...(options.fps === undefined ? {} : { fps: options.fps }),
      })
      if (!result.htmlExists) continue
      const key = `${options.projectDir}::${shotId}`
      if (recheckCache.get(key) === result.fingerprint) continue
      recheckCache.set(key, result.fingerprint)
      lines.push(...result.lines)
    } catch {
      // 复检是辅助设施：读盘异常就跳过，不连累命令结果。
    }
  }
  return lines
}
