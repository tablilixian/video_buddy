/**
 * 2026-12-22：项目行菜单「打开所在文件夹」的客户端实现。
 *
 * 复用上游 open-in-app 宿主路由（web-app 组合默认挂载，桌面壳同样继承）：
 *   GET  /open-in-app/apps  → 当前平台探测到的可启动应用 id（文件管理器为
 *                              finder / explorer / filemanager 三者之一）
 *   POST /open-in-app/open  → { app, path }；Host 校验 path 必须是存在的绝对目录
 * 不在本插件里自己 spawn 系统命令，也不另造一套「打开路径」白名单。
 *
 * 可用性探测结果在模块内缓存（一次会话只探一次；失败不缓存，下次重新探测 ——
 * 宿主路由可能比客户端晚就绪）。菜单据此把入口置灰并提示原因。
 */

/** 上游 open-in-app 共享路由（与 @deepseek-ai/dsh-host-open-in-app/shared 同值）。 */
const OPEN_IN_APP_APPS_ROUTE = '/open-in-app/apps'
const OPEN_IN_APP_OPEN_ROUTE = '/open-in-app/open'

/** 各平台文件管理器在 catalog 里的 id（apps 只列当前平台可用的，故按存在性挑）。 */
const FILE_MANAGER_APPS = ['finder', 'explorer', 'filemanager'] as const

/** 打开文件夹失败的原因（调用方据此选提示文案）。 */
export type FolderOpenFailure = 'no-local-dir' | 'no-file-manager' | 'failed'

export type FolderOpenOutcome = { ok: true } | { ok: false; reason: FolderOpenFailure }

/** 缓存的探测 Promise（null = 尚未探测或上次失败已清空）。 */
let fileManagerProbe: Promise<string | null> | null = null

/**
 * 探测当前环境可用的文件管理器 app id；null = 当前环境不支持打开文件夹
 * （例如纯浏览器预览，没有 open-in-app 宿主路由）。
 */
export function resolveFileManagerApp(): Promise<string | null> {
  if (fileManagerProbe === null) {
    fileManagerProbe = fetch(OPEN_IN_APP_APPS_ROUTE, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return null
        const payload = await response.json() as { apps?: unknown }
        const apps = Array.isArray(payload.apps)
          ? payload.apps.filter((entry): entry is string => typeof entry === 'string')
          : []
        return FILE_MANAGER_APPS.find(id => apps.includes(id)) ?? null
      })
      .catch(() => null)
  }
  const pending = fileManagerProbe
  return pending.then((app) => {
    // 失败不永久缓存：下一次打开菜单允许重新探测。
    if (app === null && fileManagerProbe === pending) fileManagerProbe = null
    return app
  })
}

/** 在系统文件管理器里打开项目目录。 */
export async function openProjectFolder(dir: string): Promise<FolderOpenOutcome> {
  if (typeof dir !== 'string' || dir.trim() === '') return { ok: false, reason: 'no-local-dir' }
  const app = await resolveFileManagerApp()
  if (app === null) return { ok: false, reason: 'no-file-manager' }
  try {
    const response = await fetch(OPEN_IN_APP_OPEN_ROUTE, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app, path: dir }),
    })
    if (response.ok) return { ok: true }
    // 404 = Host 实测目录已不存在（项目目录被外部删除）。
    if (response.status === 404) return { ok: false, reason: 'no-local-dir' }
    // 502 等启动失败：清掉缓存，下次重新探测启动器。
    fileManagerProbe = null
    return { ok: false, reason: 'failed' }
  } catch {
    fileManagerProbe = null
    return { ok: false, reason: 'failed' }
  }
}
