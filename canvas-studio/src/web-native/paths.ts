/**
 * web-native 路径规则（CV-500 · T-02 / T-39 共用的一份纯函数）。
 *
 * 为什么单独一个模块：写盘通道（`web_write_shot_html`）与读盘通道（S1 放行路由
 * `/canvas-studio/web-native/…`）是**同一块面**的两侧 —— 写进去的 HTML 会被当同源
 * 页面下发给沙箱 iframe。两侧各写一套路径校验迟早会漂，漂的那一天就是「任意文件
 * 变同源页面」的口子（需求文档 §10「写通道与发布面不一致」）。所以规则只在这里实现。
 *
 * 规则（三条，全部纯函数、不读盘）：
 * 1. `projectId` / `shotId` 各是一段，`^[A-Za-z0-9_-]{1,64}$`；
 * 2. 其余路径段各自 `^[A-Za-z0-9._~-]{1,128}$` 且不得是 `.` / `..`（`%2e%2e%2f`
 *    在调用方 decode 一次后落到这里就是 `..`）；
 * 3. 拼出的绝对路径必须仍在 `<projectDir>/web-native/<shotId>/` 内
 *    （文本前缀校验；软链逃逸由调用方的 `realpath` 复核兜住，纯函数做不到这件事）。
 *
 * ## 为什么这里收的是「已解析项目目录」而不是 projectsRoot + projectId（CV-500 P0-1）
 *
 * 真机 session-9fdc64e6：项目的磁盘目录是 `registry.dirOf()` 记录的 `dir`（标题
 * sanitize），不是 `<projectsRoot>/<projectId>`。旧签名让调用方拿 projectId 当目录名，
 * write 渲出的镜页落在 `projects/<id>/…` 孤儿目录里，读通道（路由）同样按 id 拼路径 ——
 * 两条通道「口径一致地错」，拼起来的 URL 全 404。签名收已解析目录后，调用方**必须**先过
 * registry（路由层项目不存在直接 404 不回退），第二条口径没有存在的位置。
 */
import { join, sep } from 'node:path'

/** 项目目录下承载 web-native 全部产物的子目录名（需求文档 §4.0「落盘根」）。 */
export const WEB_NATIVE_DIR = 'web-native'

/** `projectId` / `shotId` 的单段白名单。 */
export const WEB_NATIVE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u

/** 文件路径段白名单（允许 `.` 以便 `index.html` / `tokens.css` / `a-b_c.png`）。 */
const FILE_SEGMENT_PATTERN = /^[A-Za-z0-9._~-]{1,128}$/u

export interface WebNativeTarget {
  readonly projectId: string
  readonly shotId: string
  /** 相对 `<shotDir>` 的路径段（至少一段，即文件名）。 */
  readonly segments: readonly string[]
}

export type WebNativePathFailure =
  /** 段数不足 3（缺 projectId / shotId / 文件名）。 */
  | 'short'
  /** 标识段不合白名单（含非法字符、超长、空串）。 */
  | 'identifier'
  /** 文件段非法（`..` / `.` / 非法字符 / 反斜杠 / 绝对路径残留）。 */
  | 'segment'

export type WebNativePathResult =
  | { readonly ok: true; readonly target: WebNativeTarget }
  | { readonly ok: false; readonly reason: WebNativePathFailure }

/**
 * 解析 `<prefix>` 之后的路径段。`segments` 必须是**已 decode 一次**的段列表
 * （调用方负责 decodeURIComponent 的 try/catch，见 routes.ts 的 CR-002 教训）。
 *
 * `['p1','s1','index.html']` → `{projectId:'p1', shotId:'s1', segments:['index.html']}`；
 * `['p1','s1','fonts','noto.woff2']` → segments 两段。
 */
export function parseWebNativeSegments(segments: readonly string[]): WebNativePathResult {
  const projectId = segments[0]
  const shotId = segments[1]
  if (projectId === undefined || shotId === undefined || segments.length < 3) return { ok: false, reason: 'short' }
  if (!WEB_NATIVE_ID_PATTERN.test(projectId) || !WEB_NATIVE_ID_PATTERN.test(shotId)) {
    return { ok: false, reason: 'identifier' }
  }
  const file = segments.slice(2)
  for (const segment of file) {
    if (segment === '.' || segment === '..' || !FILE_SEGMENT_PATTERN.test(segment)) {
      return { ok: false, reason: 'segment' }
    }
  }
  return { ok: true, target: { projectId, shotId, segments: file } }
}

/** `<projectDir>/web-native/<shotId>`（不读盘、不建目录）。`projectDir` 必须是 registry 解析出的项目目录。 */
export function webNativeShotDir(projectDir: string, shotId: string): string {
  return join(projectDir, WEB_NATIVE_DIR, shotId)
}

/**
 * 把目标拼成绝对路径并做**文本前缀**校验。
 *
 * 返回 `undefined` = 拼出来的路径不在 shot 目录内（只可能来自调用方绕过
 * `parseWebNativeSegments` 的误用）。软链逃逸必须由调用方再走一次 `realpath`。
 */
export function resolveWebNativeFile(projectDir: string, target: WebNativeTarget): string | undefined {
  const base = webNativeShotDir(projectDir, target.shotId)
  const joined = join(base, ...target.segments)
  return joined === base || joined.startsWith(base + sep) ? joined : undefined
}

/**
 * 读盘侧的最后一道：`realpath` 之后是否仍在 base 内（挡软链逃逸）。
 * `base` 也按 realpath 展开 —— macOS 的 `/var` → `/private/var` 会让裸前缀比较假红。
 */
export function isInsideDir(baseReal: string, candidateReal: string): boolean {
  return candidateReal === baseReal || candidateReal.startsWith(baseReal + sep)
}

/**
 * 识别「路径里带穿越意图」的原始串 —— 路由层在 decode **之前**先用它粗筛，
 * 把 `%2e%2e%2f`、`..`、绝对路径、反斜杠、NUL 直接判死，不必等 decode 抛错。
 */
export function looksTraversing(raw: string): boolean {
  if (raw.includes('\\') || raw.includes('\0')) return true
  const lower = raw.toLowerCase()
  return lower.includes('%2e') || lower.includes('%2f') || lower.includes('%5c') || lower.includes('..')
}
