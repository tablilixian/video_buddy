import { describe, expect, it } from 'vitest'
import {
  createDesktopBrowserAccess,
  decideDesktopBrowserAccess,
  DESKTOP_RENDERER_ACCESS_HEADER,
  desktopBrowserUrlHasRendererMarkers,
  OPAQUE_SANDBOX_PATH_PREFIXES,
  requestComesFromOpaqueSandboxFrame,
  requestRidesRendererSession,
} from '../src/desktop-browser-access.ts'

const RENDERER_TOKEN = Buffer.alloc(32, 7).toString('base64url')

describe('Desktop browser access policy', () => {
  it('creates an opaque generation-scoped renderer capability', () => {
    const first = createDesktopBrowserAccess(false)
    const second = createDesktopBrowserAccess(false)

    expect(first.rendererHeader.name).toBe(DESKTOP_RENDERER_ACCESS_HEADER)
    expect(first.rendererHeader.value).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    expect(first.rendererHeader.value).not.toBe(second.rendererHeader.value)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.rendererHeader)).toBe(true)
  })

  it('rejects invalid injected test tokens', () => {
    expect(() => createDesktopBrowserAccess(false, 'short')).toThrow('32 base64url bytes')
  })

  it('always permits an Electron request carrying the exact capability', () => {
    const access = createDesktopBrowserAccess(false, RENDERER_TOKEN)

    expect(decideDesktopBrowserAccess(access, {
      headers: { [DESKTOP_RENDERER_ACCESS_HEADER]: RENDERER_TOKEN },
      url: '/?dsh-desktop-mode=compatibility',
    })).toBe('renderer')
    expect(decideDesktopBrowserAccess(access, {
      headers: { [DESKTOP_RENDERER_ACCESS_HEADER]: `${RENDERER_TOKEN}x` },
      url: '/',
    })).toBe('denied')
    expect(decideDesktopBrowserAccess(access, {
      headers: { [DESKTOP_RENDERER_ACCESS_HEADER]: [RENDERER_TOKEN] },
      url: '/',
    })).toBe('denied')
    expect(() => decideDesktopBrowserAccess(access, {
      headers: { [DESKTOP_RENDERER_ACCESS_HEADER]: '你'.repeat(43) },
      url: '/',
    })).not.toThrow()
    expect(decideDesktopBrowserAccess(access, {
      headers: { [DESKTOP_RENDERER_ACCESS_HEADER]: '你'.repeat(43) },
      url: '/',
    })).toBe('denied')
  })

  it('allows only marker-free ordinary-browser traffic when enabled', () => {
    const access = createDesktopBrowserAccess(true, RENDERER_TOKEN)

    for (const url of ['/', '/assets/index.js', '/api/events.sse', '/?workspace=one']) {
      expect(decideDesktopBrowserAccess(access, { headers: {}, url })).toBe('browser')
    }
    for (const url of [
      '/?dsh-desktop-mode=compatibility',
      '/?dsh-desktop-platform=win32',
      '/?other=1&dsh-desktop-future=value',
    ]) {
      expect(decideDesktopBrowserAccess(access, { headers: {}, url })).toBe('denied')
    }
  })

  it('fails closed for malformed URLs and Desktop marker attempts', () => {
    expect(desktopBrowserUrlHasRendererMarkers('http://[')).toBe(true)
    expect(desktopBrowserUrlHasRendererMarkers('/?desktop-mode=compatibility')).toBe(false)
    expect(desktopBrowserUrlHasRendererMarkers('/?dsh-desktop-mode=compatibility')).toBe(true)
  })
})

describe('Renderer-session qualification for the capability filter', () => {
  const rendererSession = { cookies: 'renderer-partition' }
  const otherSession = { cookies: 'default-partition' }

  it('qualifies every webContents on the renderer session, not just the main window', () => {
    const windows = new Map<number, { session: unknown }>([
      [1, { session: rendererSession }],
      [7, { session: rendererSession }],
    ])
    const sessionOf = (id: number) => windows.get(id)

    expect(requestRidesRendererSession([1, 1], sessionOf, rendererSession)).toBe(true)
    expect(requestRidesRendererSession([7, 7], sessionOf, rendererSession)).toBe(true)
    expect(requestRidesRendererSession([undefined, 7], sessionOf, rendererSession)).toBe(true)
  })

  it('denies webContents on any other session and requests without a webContentsId', () => {
    const sessionOf = (id: number) => ({ session: otherSession, id })
    expect(requestRidesRendererSession([1, 1], sessionOf, rendererSession)).toBe(false)
    expect(requestRidesRendererSession([undefined, undefined], sessionOf, rendererSession)).toBe(false)
    expect(requestRidesRendererSession([], sessionOf, rendererSession)).toBe(false)
  })

  it('fails closed for unknown or already-destroyed webContents ids', () => {
    expect(requestRidesRendererSession([3, undefined], () => undefined, rendererSession)).toBe(false)
  })
})

describe('Opaque sandbox exception for locally hosted shot pages', () => {
  const ORIGIN = 'http://127.0.0.1:56806'
  const PREFIXES = ['/canvas-studio/web-native/']
  const shotUrl = `${ORIGIN}/canvas-studio/web-native/project-1/cv500a/index.html?from=shot`
  const opaqueFrame = {
    origin: 'null',
    top: { origin: ORIGIN },
  }

  it('admits the shot document and its subresources from a sandbox iframe whose top is the renderer', () => {
    for (const resourceType of ['subFrame', 'stylesheet', 'image', 'font', 'script']) {
      expect(requestComesFromOpaqueSandboxFrame(
        { url: shotUrl, resourceType, frame: opaqueFrame }, ORIGIN, PREFIXES,
      )).toBe(true)
    }
  })

  it('never extends the exception to other paths or the main frame', () => {
    for (const url of [
      `${ORIGIN}/api/events`,
      `${ORIGIN}/canvas-studio/other/page`,
      `${ORIGIN}/canvas-studio/web-native-shell/project-1/cv500a`,
      'https://example.test/canvas-studio/web-native/x/index.html',
    ]) {
      expect(requestComesFromOpaqueSandboxFrame(
        { url, resourceType: 'subFrame', frame: opaqueFrame }, ORIGIN, PREFIXES,
      )).toBe(false)
    }
    expect(requestComesFromOpaqueSandboxFrame(
      { url: shotUrl, resourceType: 'mainFrame', frame: opaqueFrame }, ORIGIN, PREFIXES,
    )).toBe(false)
  })

  it('requires an opaque frame, a live top frame on the renderer origin, and no traversal', () => {
    expect(requestComesFromOpaqueSandboxFrame(
      { url: shotUrl, resourceType: 'subFrame', frame: { origin: ORIGIN, top: { origin: ORIGIN } } }, ORIGIN, PREFIXES,
    )).toBe(false)
    expect(requestComesFromOpaqueSandboxFrame(
      { url: shotUrl, resourceType: 'subFrame', frame: { origin: 'null', top: { origin: 'https://evil.test' } } }, ORIGIN, PREFIXES,
    )).toBe(false)
    expect(requestComesFromOpaqueSandboxFrame(
      { url: shotUrl, resourceType: 'subFrame', frame: { origin: 'null', top: { origin: ORIGIN, detached: true } } }, ORIGIN, PREFIXES,
    )).toBe(false)
    expect(requestComesFromOpaqueSandboxFrame(
      { url: shotUrl, resourceType: 'subFrame', frame: { origin: 'null', detached: true, top: { origin: ORIGIN } } }, ORIGIN, PREFIXES,
    )).toBe(false)
    for (const url of [
      `${ORIGIN}/canvas-studio/web-native/../admin/index.html`,
      `${ORIGIN}/canvas-studio/web-native/%2e%2e/admin/index.html`,
    ]) {
      expect(requestComesFromOpaqueSandboxFrame(
        { url, resourceType: 'subFrame', frame: opaqueFrame }, ORIGIN, PREFIXES,
      )).toBe(false)
    }
    expect(requestComesFromOpaqueSandboxFrame(
      { url: 'not a url', resourceType: 'subFrame', frame: opaqueFrame }, ORIGIN, PREFIXES,
    )).toBe(false)
  })
})

// CV-500 A1：预览弹层的壳页前缀必须在**真实白名单**里 —— 生产消费方
// `electron-shell-generation.ts` 传的就是这份常量，spec 若用本地拷贝，白名单漏了
// shell 前缀（403 全黑的那个 bug）照样全绿。所以这里直接 import 真常量断言。
describe('Real opaque-sandbox allowlist covers the preview shell page', () => {
  const ORIGIN = 'http://127.0.0.1:56806'
  const opaqueFrame = {
    origin: 'null',
    top: { origin: ORIGIN },
  }
  const shellUrl = `${ORIGIN}/canvas-studio/web-native-shell/project-1/cv500a?w=1920&h=1080`
  const shellSubresourceUrl = `${ORIGIN}/canvas-studio/web-native/project-1/cv500a/index.html`
  const websiteUrl = `${ORIGIN}/canvas-studio/websites/p1/2520aa4d-f07d-4e15-a9c9-ad6e8780277f/index.html`

  it('admits the shell page (with its size query), shot pages, and website works from a sandbox iframe', () => {
    for (const url of [shellUrl, shellSubresourceUrl, websiteUrl]) {
      expect(requestComesFromOpaqueSandboxFrame(
        { url, resourceType: 'subFrame', frame: opaqueFrame }, ORIGIN, OPAQUE_SANDBOX_PATH_PREFIXES,
      )).toBe(true)
    }
  })

  it('keeps the allowlist minimal: non-listed local paths and api routes stay denied', () => {
    for (const url of [
      `${ORIGIN}/api/events`,
      `${ORIGIN}/canvas-studio/other/page`,
      `${ORIGIN}/canvas-studio/web-native-shellx/project-1/cv500a`,
      `${ORIGIN}/canvas-studio/websitesx/p1/index.html`,
      `${ORIGIN}/canvas-studio/upload-website?projectId=p1&name=x.html`,
      'https://example.test/canvas-studio/web-native-shell/project-1/cv500a',
      'https://example.test/canvas-studio/websites/p1/index.html',
    ]) {
      expect(requestComesFromOpaqueSandboxFrame(
        { url, resourceType: 'subFrame', frame: opaqueFrame }, ORIGIN, OPAQUE_SANDBOX_PATH_PREFIXES,
      )).toBe(false)
    }
    expect(OPAQUE_SANDBOX_PATH_PREFIXES).toEqual([
      '/canvas-studio/web-native/',
      '/canvas-studio/web-native-shell/',
      '/canvas-studio/websites/',
    ])
  })
})
