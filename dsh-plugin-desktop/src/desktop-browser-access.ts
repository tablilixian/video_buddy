/** Generation-scoped capability separating Electron from ordinary browsers. */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'

/** Header attached only by the Electron renderer's native network session. */
export const DESKTOP_RENDERER_ACCESS_HEADER = 'x-dsh-desktop-renderer'

const ACCESS_TOKEN_BYTES = 32
const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u
const DESKTOP_MARKER_PREFIX = 'dsh-desktop-'

/** Header value retained only in main-process and Host-generation memory. */
export interface DesktopRendererAccessHeader {
  readonly name: typeof DESKTOP_RENDERER_ACCESS_HEADER
  readonly value: string
}

/** Browser-access policy fixed for one Desktop Host generation. */
export interface DesktopBrowserAccess {
  /** Whether marker-free ordinary-browser traffic may reach the Web carrier. */
  readonly ordinaryBrowserEnabled: boolean
  /** Ephemeral capability proving that a request came from the Electron renderer. */
  readonly rendererHeader: DesktopRendererAccessHeader
}

/** Request classes understood by the Desktop-owned WebServer gate. */
export type DesktopBrowserAccessDecision = 'renderer' | 'browser' | 'denied'

/** Create one unpredictable renderer capability for a Desktop Host generation. */
export function createDesktopBrowserAccess(
  ordinaryBrowserEnabled: boolean,
  token: string = randomBytes(ACCESS_TOKEN_BYTES).toString('base64url'),
): DesktopBrowserAccess {
  if (typeof ordinaryBrowserEnabled !== 'boolean') {
    throw new TypeError('dsh-plugin-desktop: ordinary browser access must be a boolean')
  }
  if (!ACCESS_TOKEN_PATTERN.test(token)) {
    throw new TypeError('dsh-plugin-desktop: renderer access token must be 32 base64url bytes')
  }
  return Object.freeze({
    ordinaryBrowserEnabled,
    rendererHeader: Object.freeze({
      name: DESKTOP_RENDERER_ACCESS_HEADER,
      value: token,
    }),
  })
}

function exactHeaderValue(headers: IncomingHttpHeaders): string | undefined {
  const value = headers[DESKTOP_RENDERER_ACCESS_HEADER]
  return typeof value === 'string' ? value : undefined
}

function sameToken(actual: string | undefined, expected: string): boolean {
  if (actual === undefined || !ACCESS_TOKEN_PATTERN.test(actual) || actual.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
}

/** Whether an uncredentialed URL is attempting to activate Desktop-only client effects. */
export function desktopBrowserUrlHasRendererMarkers(rawUrl: string | undefined): boolean {
  let url: URL
  try {
    url = new URL(rawUrl ?? '/', 'http://dsh.invalid')
  } catch {
    return true
  }
  return [...url.searchParams.keys()].some(key => key.startsWith(DESKTOP_MARKER_PREFIX))
}

/** Classify one HTTP or upgrade request without exposing the renderer token. */
export function decideDesktopBrowserAccess(
  access: DesktopBrowserAccess,
  request: { readonly headers: IncomingHttpHeaders; readonly url?: string | undefined },
): DesktopBrowserAccessDecision {
  if (sameToken(exactHeaderValue(request.headers), access.rendererHeader.value)) return 'renderer'
  if (!access.ordinaryBrowserEnabled || desktopBrowserUrlHasRendererMarkers(request.url)) return 'denied'
  return 'browser'
}

/**
 * Whether a request's webContents lives on the renderer session. The capability
 * identifies the session, not the main window alone: first-party windows hosted
 * in the same session (the canvas plugin's hidden render host) carry their own
 * webContentsId and must qualify too. Main-process `session.fetch` provides no
 * webContentsId and never qualifies.
 */
export function requestRidesRendererSession(
  providedWebContentsIds: readonly (number | undefined)[],
  sessionOf: (webContentsId: number) => { readonly session: unknown } | undefined,
  rendererSession: unknown,
): boolean {
  const ids = providedWebContentsIds.filter((value): value is number => value !== undefined)
  return ids.length > 0 && ids.every(id => sessionOf(id)?.session === rendererSession)
}

/** Frame metadata the renderer-header gate actually reads (Electron's Frame is a superset). */
export interface RendererRequestFrame {
  readonly origin: string
  readonly detached?: boolean
  readonly top?: RendererRequestFrame | null
  readonly parent?: RendererRequestFrame | null
}

/** Request metadata the renderer-header gate actually reads. */
export interface RendererRequestDetails {
  readonly url?: string
  readonly resourceType?: string
  readonly frame?: RendererRequestFrame | null
}

/**
 * Local page paths allowed to use the opaque-sandbox exception (CV-500 A1).
 * Lives next to the gate so the spec can assert against the real list —
 * `electron-shell-generation.ts` imports Electron and must stay un-importable
 * from unit tests.
 *
 * Keep this list explicit: a generic "opaque origin is fine" rule would hand
 * the renderer capability to every sandboxed iframe on a host page.
 *
 * `/canvas-studio/web-native-shell/` hosts the shell page that the preview
 * modal embeds in a sandboxed iframe; without it the modal's iframe receives a
 * plain-text 403 and paints black (render windows are unaffected — they load
 * the shell page as mainFrame, which never reaches this gate).
 *
 * `/canvas-studio/websites/` hosts uploaded single-file web works that the
 * canvas node preview modal embeds in a `sandbox="allow-scripts ..."` iframe
 * (opaque origin, no `allow-same-origin`). Its document request arrives with
 * frame origin `"null"`; without this prefix the modal shows plain-text
 * `forbidden`. The route itself is GET-only static serving with an explicit
 * CSP, so granting the capability only reaches that read path.
 */
export const OPAQUE_SANDBOX_PATH_PREFIXES: readonly string[] = [
  '/canvas-studio/web-native/',
  '/canvas-studio/web-native-shell/',
  '/canvas-studio/websites/',
]

/**
 * Narrow exception for host-assembled shell pages that embed user HTML in a
 * `sandbox="allow-scripts"` iframe (no `allow-same-origin`). Chromium reports
 * that frame's origin as the literal string `"null"`, so ordinary origin
 * equality rejects the iframe's own document request even though the top frame
 * is our own renderer page. Without this exception the local HTML renderer
 * gets a 403 from the Desktop WebServer, paints a white page, and never signals
 * readiness.
 *
 * Deliberately constrained — this is not a general opaque-origin bypass:
 * - only a request whose top frame is the renderer origin qualifies;
 * - only allowlisted local page paths qualify (never `/api/*` or arbitrary URLs);
 * - `mainFrame` requests are handled by the ordinary rule and never reach here;
 * - path traversal (raw or percent-encoded) is rejected.
 */
export function requestComesFromOpaqueSandboxFrame(
  details: RendererRequestDetails,
  origin: string,
  pathPrefixes: readonly string[],
): boolean {
  if (details.resourceType === 'mainFrame') return false
  const frame = details.frame
  if (frame === undefined || frame === null || frame.detached || frame.origin !== 'null') return false
  const top = frame.top ?? (frame.parent === null ? frame : undefined)
  if (top === undefined || top.detached || top.origin !== origin) return false
  let pathname: string
  try {
    const request = new URL(details.url ?? '', origin)
    // Fail closed here too: never rely on the caller's carrier-origin check
    // to keep a same-path URL on a foreign host out of the exception.
    if (request.origin !== origin) return false
    pathname = request.pathname
  } catch {
    return false
  }
  if (/%2e|[.]{2}/iu.test(pathname)) return false
  return pathPrefixes.some(prefix => pathname.startsWith(prefix))
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Launcher-owned request gate present only in a Desktop Host generation. */
    desktopBrowserAccess: DesktopBrowserAccess
  }
}
