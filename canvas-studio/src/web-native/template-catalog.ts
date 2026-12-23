/**
 * 脚本镜模板目录（CV-539）：`web_write_shot_html({ template })` 的白名单加载与实例化辅助。
 *
 * ## 为什么要有白名单目录
 *
 * 真机会话 `session-d5158017` 里，Agent 不愿把 40KB 模板 HTML 内联进工具参数，先传
 * `"@file:.../ev-kurzgesagt-cosmos.html"` 被当成普通字符串写成 160B 废页，后来用 shell `cp`
 * 绕过工具与预检。模板 HTML 30–60KB，以后会更多：让 Agent 按名实例化，Host 读目录、改时长、
 * 走同一套预检 —— 上下文里不出现整份模板，也不存在“传一个路径当 HTML”的歧义。
 *
 * ## 安全边界（三条都在读盘之前）
 *
 * 1. 模板名只认 `^ev-[a-z0-9-]+$`（无 `/`、`\`、`.`、`..`、绝对路径）；
 * 2. 必须命中 `catalog.json` 的 `templates[].name`，且 `file` 必须恰为 `${name}.html`；
 * 3. 解析后的文件路径必须仍在模板目录内（`resolve` 后比前缀 + realpath 不逃逸）。
 *
 * 目录位置随包：`<pkg>/skills/canvas-studio-creation/references/code-video-3d-templates/`。
 * 纯函数 + 可选 `rootDir` 参数便于测试 fixture，不在这里缓存（模板可能在开发期重生成）。
 */
import { existsSync } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { throwError } from '../error-system.js'

/** 随包模板目录：`lib/web-native/*.js` → 包根 → `skills/.../code-video-3d-templates`。 */
export const THREE_TEMPLATE_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'skills',
  'canvas-studio-creation',
  'references',
  'code-video-3d-templates',
)

/** 模板名白名单：只允许 `ev-<小写 slug>`；`.` `/` `\` 一律进不来。 */
export const THREE_TEMPLATE_NAME_PATTERN = /^ev-[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** 首轮固定画幅（与模板 HTML 的 `data-canvas` / `manifest.canvas` 同源）。 */
export const THREE_TEMPLATE_CANVAS = { width: 1920, height: 1080 } as const

export interface ThreeTemplateUpstream {
  readonly repo?: string
  readonly slug?: string
  readonly commit?: string
}

export interface ThreeTemplateCatalogEntry {
  readonly name: string
  readonly file: string
  readonly slug?: string
  readonly titleZh?: string
  readonly titleEn?: string
  readonly duration?: number
  readonly fps?: number
  readonly canvas?: { readonly width: number; readonly height: number }
  readonly family?: string
  readonly position?: readonly string[]
  readonly strength?: string
  readonly fullShot?: boolean
  /** 固定场景镜（脚本剧情写死，不是可换题模板）；目录每条都必须为 true。 */
  readonly fixedScene?: boolean
  /** 题材必须匹配的关键词（中文短语）；不命中不要硬套。 */
  readonly topicMatch?: readonly string[]
  /** 明确不适用/不适配的题材。 */
  readonly notFor?: readonly string[]
  /** 按时间分段的画面剧情（如 0–4.5s：…）。 */
  readonly sceneBeats?: readonly string[]
  readonly scene?: string
  readonly useCase?: string
  readonly keywords?: readonly string[]
  readonly notes?: string
  readonly limits?: readonly string[]
  readonly thumb?: string
  readonly risk?: Readonly<Record<string, unknown>>
  readonly upstream?: ThreeTemplateUpstream
}

export interface ThreeTemplateCatalog {
  readonly version?: string
  readonly note?: string
  readonly labels?: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly templates?: readonly ThreeTemplateCatalogEntry[]
}

export interface LoadedThreeTemplate {
  readonly entry: ThreeTemplateCatalogEntry
  readonly html: string
  readonly dir: string
  readonly filePath: string
}

/** 模板名是否合法（不含路径分隔符/穿越片段）。 */
export function isSafeTemplateName(name: string): boolean {
  return THREE_TEMPLATE_NAME_PATTERN.test(name)
}

/** 读 `catalog.json`（不存在/坏 JSON/缺 templates 都直接报错，不静默空目录）。 */
export async function loadTemplateCatalog(rootDir: string = THREE_TEMPLATE_DIR): Promise<ThreeTemplateCatalog> {
  const catalogPath = join(rootDir, 'catalog.json')
  if (!existsSync(catalogPath)) {
    throwError('CS-WEB-004', {
      detail: `脚本镜模板目录缺失：找不到 ${catalogPath}（安装包缺文件或目录被修改）；先确认模板目录随包完整`,
    })
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(catalogPath, 'utf8'))
  } catch (cause) {
    throwError('CS-WEB-004', {
      detail: `脚本镜模板目录 catalog.json 读不出来：${cause instanceof Error ? cause.message : String(cause)}`,
    })
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throwError('CS-WEB-004', { detail: '脚本镜模板目录 catalog.json 顶层必须是对象' })
  }
  const catalog = parsed as ThreeTemplateCatalog
  if (!Array.isArray(catalog.templates)) {
    throwError('CS-WEB-004', { detail: '脚本镜模板目录 catalog.json 缺少 templates 数组' })
  }
  return catalog
}

/** 可用模板名清单（错误回执里列出，方便 Agent 改传正确的名字）。 */
export function templateNamesOf(catalog: ThreeTemplateCatalog): string[] {
  return (catalog.templates ?? []).map((entry) => entry.name).filter((name) => typeof name === 'string' && name !== '')
}

/**
 * 按名解析白名单模板：校验名字形态 → 命中目录 → 校验 `file` 与目录内路径 → 读 HTML。
 * 任何一步失败都在读盘/写盘之前抛 `CS-WEB-004`（不落盘、不返回假回执）。
 */
export async function resolveThreeTemplate(
  requestedName: string,
  rootDir: string = THREE_TEMPLATE_DIR,
): Promise<LoadedThreeTemplate> {
  const name = typeof requestedName === 'string' ? requestedName.trim() : ''
  if (name === '' || !isSafeTemplateName(name)) {
    throwError('CS-WEB-004', {
      detail: `脚本镜模板名非法：${JSON.stringify(requestedName)} —— 只接受 \`ev-<slug>\` 名字（不接受路径、\`../\` 或绝对路径）；`
        + '先跑 `node skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d --keyword <题材>` 查可选模板',
    })
  }
  const catalog = await loadTemplateCatalog(rootDir)
  const entry = (catalog.templates ?? []).find((item) => item.name === name)
  if (entry === undefined) {
    const available = templateNamesOf(catalog)
    throwError('CS-WEB-004', {
      detail: `未知脚本镜模板：${name}（不在 code-video-3d-templates/catalog.json 白名单）。`
        + `可用：${available.length > 0 ? available.join('、') : '（目录为空）'}；`
        + '先跑 `node skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d --keyword <题材>` 选型，不要凭文件名猜',
    })
  }
  const file = typeof entry.file === 'string' ? entry.file.trim() : ''
  if (!/^ev-[a-z0-9-]+\.html$/u.test(file) || file !== `${name}.html`) {
    throwError('CS-WEB-004', {
      detail: `模板目录条目 ${name} 的 file 非法：${JSON.stringify(entry.file)}（白名单只允许同名 \`${name}.html\`，不接受路径）`,
    })
  }
  const dir = resolve(rootDir)
  const filePath = resolve(dir, file)
  if (!filePath.startsWith(`${dir}${sep}`)) {
    throwError('CS-WEB-004', { detail: `模板路径越界：${filePath} 不在模板目录 ${dir} 内` })
  }
  if (!existsSync(filePath)) {
    throwError('CS-WEB-004', {
      detail: `模板目录登记了 ${name}，但文件不存在：${filePath}（模板目录不完整，重跑生成器或检查安装包）`,
    })
  }
  // 软链逃逸检查：文件 realpath 必须仍在模板目录 realpath 内。
  const [dirReal, fileReal] = await Promise.all([realpath(dir), realpath(filePath)])
  if (!fileReal.startsWith(`${dirReal}${sep}`)) {
    throwError('CS-WEB-004', { detail: `模板文件被软链指向目录外：${fileReal}（模板目录 ${dirReal}），拒绝读取` })
  }
  const html = await readFile(fileReal, 'utf8')
  return { entry, html, dir, filePath }
}

/** 把模板 HTML 的 `body[data-shot-seconds]` 改成最终镜长（保留其它字节不变）。 */
export function applyShotSecondsDeclaration(html: string, shotSeconds: number): string {
  if (!Number.isFinite(shotSeconds) || shotSeconds <= 0) {
    throwError('CS-WEB-004', { detail: `模板镜时长非法：${String(shotSeconds)}` })
  }
  const value = String(Math.round(shotSeconds * 100) / 100)
  const quoted = /(data-shot-seconds\s*=\s*)(["'])([^"']*)(\2)/u
  if (quoted.test(html)) {
    return html.replace(quoted, (_match, prefix: string, quote: string) => `${prefix}${quote}${value}${quote}`)
  }
  const bare = /(data-shot-seconds\s*=\s*)([0-9]+(?:\.[0-9]+)?)/u
  if (bare.test(html)) {
    return html.replace(bare, (_match, prefix: string) => `${prefix}${value}`)
  }
  throwError('CS-WEB-004', { detail: '模板 HTML 缺 data-shot-seconds 声明，无法写入镜时长' })
}

/** 回执用来源标识：`repo @ commit短哈希 · slug <slug>`（缺字段时降级，不编造）。 */
export function templateSourceLabel(entry: ThreeTemplateCatalogEntry): string {
  const repo = entry.upstream?.repo ?? 'doorlessai/explainer-video'
  const commit = entry.upstream?.commit ?? ''
  const short = commit.slice(0, 12)
  const slug = entry.upstream?.slug ?? entry.slug ?? ''
  const parts = [repo + (short === '' ? '' : ` @ ${short}`)]
  if (slug !== '') parts.push(`slug ${slug}`)
  return parts.join(' · ')
}
