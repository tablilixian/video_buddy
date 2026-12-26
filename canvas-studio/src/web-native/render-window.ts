/**
 * 渲染窗口的 **Electron 实现**（CV-500 · T-20）—— 全仓唯一在建窗处写 electron 的地方之一
 * （另一处是 `render-host/window.ts` 的 Remotion 渲染宿主，两者互不复用：那条链是「页面自取
 * 工单」，本链是「宿主直接驱动逐帧」）。
 *
 * 三条硬约束在这里落地（与 `render-host.ts` 的判定层一一对应）：
 * - **H1**：`show:false` + `backgroundThrottling:false`。隐藏窗口照样满帧跑 rAF；
 *   最小化的可见窗口 rAF 会掉到 3/s（O-04 Q2 实测）。
 * - **H3**：`zoomFactor` 是 origin 级持久化的，**每次建窗都要显式设**，且必须 `loadURL`
 *   之后设（导航会把它重置回默认 —— 1x 屏实测踩过：设早了 `innerWidth` 拿到 3840）。
 * - **H5**：抓帧走 `toBitmap()`（BGRA 直喂），`toPNG()` 只给封面。
 *
 * 不 import `electron` 的类型包（本包不是 Electron 应用，靠宿主注入）：全部用结构性声明，
 * 取模块走 `resolveElectron()` 的三级退化链。
 */

import { throwError } from '../error-system.js'
import { resolveElectron, type ElectronModuleLike } from '../render-host/window.js'
import type { WindowPlan } from './render-host.js'
import type { ShotRenderWindow } from './render-shot.js'

interface NativeImageLike {
  toBitmap(): Uint8Array
  toPNG(): Uint8Array
  getSize(): { readonly width: number; readonly height: number }
  /** Electron `NativeImage.resize`（静帧预览缩略用；假实现可不提供）。 */
  resize?(options: { width?: number; height?: number; quality?: 'good' | 'better' | 'best' }): NativeImageLike
}

interface RenderWebContentsLike {
  setBackgroundThrottling?(allowed: boolean): void
  setZoomFactor?(factor: number): void
  executeJavaScript?(code: string, userGesture?: boolean): Promise<unknown>
  capturePage?(): Promise<NativeImageLike>
  on?(event: string, listener: (...args: unknown[]) => void): void
  getURL?(): string
  session?: unknown
}

interface RenderBrowserWindowLike {
  loadURL(url: string): Promise<void>
  destroy(): void
  isDestroyed(): boolean
  webContents: RenderWebContentsLike
}

interface RenderElectronLike {
  BrowserWindow?: (new (options: Record<string, unknown>) => RenderBrowserWindowLike) & {
    getAllWindows?(): { webContents?: RenderWebContentsLike }[]
  }
  screen?: { getPrimaryDisplay(): { scaleFactor: number } }
}

function requireElectron(electron?: ElectronModuleLike): RenderElectronLike {
  const resolved = electron !== undefined
    ? { electron, via: 'fallback' as const }
    : resolveElectron()
  if (resolved === undefined) {
    throwError('CS-WEB-005', {
      detail: '取不到 electron 运行时 —— web-native 渲染必须在 Electron 主进程里跑（纯 CLI 宿主无此能力）',
    })
  }
  return resolved.electron as RenderElectronLike
}

/**
 * 主显示器 DPR（`display.scaleFactor`）。
 *
 * 不能用页内 `window.devicePixelRatio` 反推：它**包含 page zoom**（1x 屏 + zoom2 时页内仍报 2，
 * T-13 实测 M-11）。物理 DPR 只有主进程知道。
 */
export function displayScaleFactor(electron?: ElectronModuleLike): number {
  const mod = requireElectron(electron)
  const factor = mod.screen?.getPrimaryDisplay().scaleFactor
  return typeof factor === 'number' && factor > 0 ? factor : 1
}

export interface RenderWindowOptions {
  /** 注入（测试/宿主）：缺省走 `resolveElectron()`。 */
  readonly electron?: ElectronModuleLike
  /** 与主窗口同分区才能拿到同一套缓存；不给就借现有窗口的 session（同 P0-5 那条教训）。 */
  readonly partition?: string
}

/** 建一个隐藏渲染窗口的工厂（`RenderShotDeps.createWindow` 的生产实现）。 */
export function createRenderWindowFactory(
  options: RenderWindowOptions = {},
): (plan: WindowPlan) => ShotRenderWindow {
  return (plan) => {
    const mod = requireElectron(options.electron)
    const BrowserWindow = mod.BrowserWindow
    if (BrowserWindow === undefined) {
      throwError('CS-WEB-005', { detail: 'electron.BrowserWindow 不可用（宿主未加载窗口模块）' })
    }
    // 借宿主 session：默认 session 与主窗口是两套 cookie 存储，宿主按 cookie 判权时
    // 连 HTML 本身都 403（render-host 的 P0-5 实录）。显式 partition 优先。
    const borrowed = options.partition === undefined
      ? (BrowserWindow.getAllWindows?.() ?? [])
        .map((win) => win.webContents?.session)
        .find((session) => session !== undefined && session !== null)
      : undefined

    const win = new BrowserWindow({
      show: false,
      width: plan.windowWidth,
      height: plan.windowHeight,
      useContentSize: true,
      webPreferences: {
        backgroundThrottling: false,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        ...(options.partition === undefined ? {} : { partition: options.partition }),
        ...(borrowed === undefined ? {} : { session: borrowed }),
      },
    })
    win.webContents.setBackgroundThrottling?.(false)

    return {
      load: async (url: string) => { await win.loadURL(url) },
      // 必须在 load 之后（导航会重置 zoom）；调用方（render-shot）已按这个顺序调。
      setZoom: (factor: number) => { win.webContents.setZoomFactor?.(factor) },
      evaluate: async (script: string) => {
        const run = win.webContents.executeJavaScript
        if (run === undefined) throwError('CS-WEB-005', { detail: 'webContents.executeJavaScript 不可用' })
        return await run.call(win.webContents, script, true)
      },
      captureBitmap: async () => {
        const capture = win.webContents.capturePage
        if (capture === undefined) throwError('CS-WEB-005', { detail: 'webContents.capturePage 不可用' })
        return (await capture.call(win.webContents)).toBitmap()
      },
      captureSize: async () => {
        const capture = win.webContents.capturePage
        if (capture === undefined) throwError('CS-WEB-005', { detail: 'webContents.capturePage 不可用' })
        return (await capture.call(win.webContents)).getSize()
      },
      capturePng: async () => {
        const capture = win.webContents.capturePage
        if (capture === undefined) throwError('CS-WEB-005', { detail: 'webContents.capturePage 不可用' })
        return (await capture.call(win.webContents)).toPNG()
      },
      capturePngScaled: async (maxEdge: number) => {
        const capture = win.webContents.capturePage
        if (capture === undefined) throwError('CS-WEB-005', { detail: 'webContents.capturePage 不可用' })
        const image = await capture.call(win.webContents)
        const { width, height } = image.getSize()
        const longest = Math.max(width, height)
        const scale = maxEdge > 0 && longest > maxEdge ? maxEdge / longest : 1
        if (scale >= 1 || typeof image.resize !== 'function') return image.toPNG()
        const resized = image.resize({
          width: Math.max(1, Math.round(width * scale)),
          height: Math.max(1, Math.round(height * scale)),
          quality: 'good',
        })
        return resized.toPNG()
      },
      destroy: () => { if (!win.isDestroyed()) win.destroy() },
    }
  }
}

/** shell 页 URL（与 `route.ts` 的 `ROUTE_WEB_NATIVE_SHELL` 同形）。 */
export function shellUrlOf(base: string, projectId: string, shotId: string, canvas: { width: number; height: number }): string {
  return `${base}/canvas-studio/web-native-shell/${projectId}/${shotId}?w=${String(canvas.width)}&h=${String(canvas.height)}`
}
