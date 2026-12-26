/**
 * 静帧探测（W3 强化 P0-1）：给 `web_preview_open` 截三帧 PNG，供 `read_image` 直接看。
 *
 * ## 它补的是哪一块
 *
 * 2026-12-22 起客户端不再注册 `web_preview_open` 的弹层 capture（预览 UI 下线），但工具与
 * skill 仍写着「三帧预览是渲染前硬前置」。真机 5 个已交付会话里 agent 调了 9 次
 * `web_preview_open`，拿到的只有 URL 与文字 —— 看不到图，只能「渲一遍 mp4 再看拼版图」，
 * 27 次快速自检环（渲→看→改→再渲）就是这么来的（W3 耗时 91.1 min，非最终渲染占 48%）。
 *
 * 这里复用渲染窗口（`ShotRenderWindow`）做**只 seek + 截 PNG、不建编码器、不调 ffmpeg**
 * 的静帧探测：三帧（0 / 中段 / `frames-2`）各落一张 PNG 到 `build/web-native/`，帧 0 顺手
 * 算有效像素占比（`frame-coverage.ts` 同一口径），回执给路径与告警。单次约 2–3s。
 *
 * ## 为什么不抽 mp4 再抽帧
 *
 * 随包 ffmpeg **没有 PNG 编码器**（见 `frame-coverage.ts` 的注释），抽帧转 PNG 会静默失败；
 * 而且「先渲再抽」本来就是想省掉的那 30s+。Electron 的 `capturePage().toPNG()` 直接出 PNG。
 *
 * ## 与成片同一口径
 *
 * 窗口计划走 `planWindowForTier`（C 档 1x：静帧只看构图，不需要 2x 超采样），几何断言与
 * 降级重建照搬 `render-shot.ts` 的判据（`judgeGeometry` / `degradeTo1x` / `settleGeometry`），
 * 页面加载的是**与渲染同一个 shell URL**、同一个 `window.__wn.seek` runtime ⇒ 看到的第 N 帧
 * 就是成片的第 N 帧。
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { judgeFrameCoverage, measureCoverageOfPng, type CoverageVerdict, type FrameCoverage } from './frame-coverage.js'
import { degradeTo1x, judgeGeometry, planWindowForTier, settleGeometry, type WindowPlan } from './render-host.js'
import { frameToMs, judgeSeekAck } from './render-seek.js'
import { geometryOf, waitReady, type ShotRenderWindow } from './render-shot.js'

/** 静帧最长边（px）：够看清画面英文标签，又不至于让 `read_image` 读一张 4K 大图。 */
export const PREVIEW_STILL_MAX_EDGE = 1280

/** 静帧探测的页面就绪等待：预览是「看一眼」，不该为坏页干等整片渲染的 30s。 */
export const PREVIEW_STILL_READY_TIMEOUT_MS = 10_000

export interface PreviewStillsRequest {
  readonly projectDir: string
  readonly projectId: string
  readonly shotId: string
  readonly canvas: { readonly width: number; readonly height: number }
  readonly fps: number
  /** 镜时长（秒）；缺省 = 页面没声明 `data-shot-seconds` ⇒ 只能截第 0 帧。 */
  readonly shotSeconds?: number | undefined
  /** 与渲染同一个 shell URL（`shellUrlOf`），不另拼预览 URL。 */
  readonly shellUrl: string
  /** `data-open-black` 声明（有意黑场理由）；声明后首帧覆盖率告警按声明放行。 */
  readonly openBlack?: string | undefined
}

export interface PreviewStillsDeps {
  readonly createWindow: (plan: WindowPlan) => Promise<ShotRenderWindow> | ShotRenderWindow
  readonly displayDpr: number
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
  readonly log?: (message: string) => void
  readonly readyTimeoutMs?: number
}

export interface PreviewStill {
  readonly frame: number
  readonly timeSec: number
  readonly path: string
  readonly bytes: number
  readonly width?: number
  readonly height?: number
  readonly coverage?: FrameCoverage
  readonly seekOk: boolean
}

export interface PreviewStillsOutcome {
  readonly ok: boolean
  readonly stills: readonly PreviewStill[]
  /** 该镜总帧数（页面声明了 `data-shot-seconds` 时才有）。 */
  readonly frames?: number
  /** 首帧覆盖率判定（< 2% 给 warning 文案；未算出时为 undefined）。 */
  readonly coverageVerdict?: CoverageVerdict
  /** 几何断言未过时的说明（静帧照常截）。 */
  readonly geometryNote?: string
  /** seek 回执未过的帧（成片可能错位）。 */
  readonly seekNote?: string
  readonly elapsedMs: number
  readonly note: string
}

/** 三帧取样：`0` / `Math.floor(frames*0.5)` / `frames-2`（与 `web-native-authoring.md` §7 同一口径）。 */
export function previewStillFrames(totalFrames: number): number[] {
  if (!Number.isFinite(totalFrames) || totalFrames <= 0) return [0]
  const last = Math.max(0, Math.floor(totalFrames) - 1)
  const mid = Math.floor(totalFrames * 0.5)
  const tail = Math.max(0, Math.floor(totalFrames) - 2)
  const unique: number[] = []
  for (const frame of [0, mid, tail]) {
    const clamped = Math.min(Math.max(0, frame), last)
    if (!unique.includes(clamped)) unique.push(clamped)
  }
  return unique
}

/** 静帧落盘路径：`<project>/build/web-native/<shotId>-still-f<frame>.png`（与成片同处，重看覆盖）。 */
export function stillPathOf(projectDir: string, shotId: string, frame: number): string {
  return join(projectDir, 'build', 'web-native', `${shotId}-still-f${String(frame)}.png`)
}

/** 读 PNG IHDR 的宽高（判据只用来回执，解不出就返回 undefined）。 */
export function pngSizeOf(buf: Uint8Array): { readonly width: number; readonly height: number } | undefined {
  if (buf.length < 24) return undefined
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i < signature.length; i += 1) {
    if (buf[i] !== signature[i]) return undefined
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  if (width <= 0 || height <= 0) return undefined
  return { width, height }
}

const sleepDefault = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms) })

/**
 * 截三帧静帧。**永不抛错**（预览是旁路：探测失败也要让 `web_preview_open` 照常回 URL），
 * 失败原因写在 `note` 里。
 */
export async function probePreviewStills(
  request: PreviewStillsRequest,
  deps: PreviewStillsDeps,
): Promise<PreviewStillsOutcome> {
  const now = deps.now ?? (() => Date.now())
  const sleep = deps.sleep ?? sleepDefault
  const log = deps.log ?? (() => {})
  const startedAt = now()
  const shot = `${request.projectId}/${request.shotId}`
  const frames = request.shotSeconds === undefined
    ? undefined
    : Math.max(1, Math.floor(request.shotSeconds * request.fps))
  const sampleFrames = frames === undefined ? [0] : previewStillFrames(frames)
  const readyTimeoutMs = deps.readyTimeoutMs ?? PREVIEW_STILL_READY_TIMEOUT_MS
  let win: ShotRenderWindow | undefined

  const fail = (note: string): PreviewStillsOutcome => ({
    ok: false,
    stills: [],
    ...(frames === undefined ? {} : { frames }),
    elapsedMs: now() - startedAt,
    note,
  })

  try {
    const basePlan = planWindowForTier(request.canvas, deps.displayDpr, 'C-1080p')
    let windowPlan = basePlan
    win = await deps.createWindow(windowPlan)
    await win.load(request.shellUrl)
    await win.setZoom(windowPlan.zoomFactor)
    if (!await waitReady(win, sleep, now, readyTimeoutMs)) {
      return fail(`镜页 ${String(readyTimeoutMs / 1000)}s 内未就绪（seek runtime 未上线）—— 没截到静帧；先看预检 / 页面语法错 / 下发路由`)
    }

    // 几何断言与降级：与 renderShot 同一套判据（A 档不成立就降 C 档重建再量）。
    const firstProbe = await geometryOf(win)
    let verdict = judgeGeometry(firstProbe, windowPlan)
    if (verdict.kind === 'retry-1x') {
      log(`[canvas-studio] ${shot} 静帧探测：A 档几何不成立（${verdict.detail}）⇒ 降 C 档重建窗口`)
      win.destroy()
      win = undefined
      windowPlan = degradeTo1x(basePlan, verdict.detail)
      win = await deps.createWindow(windowPlan)
      await win.load(request.shellUrl)
      await win.setZoom(windowPlan.zoomFactor)
      if (!await waitReady(win, sleep, now, readyTimeoutMs)) {
        return fail('降 C 档后镜页仍不就绪（环境异常，不是页面问题）—— 没截到静帧')
      }
      const settled = settleGeometry(basePlan, firstProbe, await geometryOf(win))
      windowPlan = settled.plan
      verdict = settled.verdict
    }
    const geometryNote = verdict.kind === 'fail'
      ? `几何断言未过：${verdict.detail}（静帧照常截了，画幅可能被裁/被缩）`
      : undefined
    const active = win

    await mkdir(join(request.projectDir, 'build', 'web-native'), { recursive: true })
    const stills: PreviewStill[] = []
    const ackFailures: string[] = []
    for (let index = 0; index < sampleFrames.length; index += 1) {
      const frame = sampleFrames[index] ?? 0
      const raw = await active.evaluate(
        `window.__wn.seek(${String(frame)}, ${String(frameToMs(frame, request.fps))}, ${index === 0 ? 'true' : 'false'})`,
      )
      const ack = judgeSeekAck(typeof raw === 'string' ? raw : undefined, frame)
      if (!ack.ok) ackFailures.push(`第 ${String(frame)} 帧：${ack.detail}`)
      const png = active.capturePngScaled !== undefined
        ? await active.capturePngScaled(PREVIEW_STILL_MAX_EDGE)
        : await active.capturePng()
      const path = stillPathOf(request.projectDir, request.shotId, frame)
      await writeFile(path, png)
      const size = pngSizeOf(png)
      const coverage = measureCoverageOfPng(png)
      stills.push({
        frame,
        timeSec: frame / request.fps,
        path,
        bytes: png.length,
        ...(size === undefined ? {} : { width: size.width, height: size.height }),
        ...(coverage === undefined ? {} : { coverage }),
        seekOk: ack.ok,
      })
    }

    const first = stills.find((entry) => entry.frame === 0) ?? stills[0]
    const coverageVerdict = first?.coverage === undefined
      ? undefined
      : judgeFrameCoverage(first.coverage, '首帧', request.openBlack === undefined ? {} : { openBlack: request.openBlack })
    const elapsedMs = now() - startedAt
    log(`[canvas-studio] ${shot} 静帧探测完成：${String(stills.length)} 帧 / ${String(elapsedMs)}ms`)
    return {
      ok: true,
      stills,
      ...(frames === undefined ? {} : { frames }),
      ...(coverageVerdict === undefined ? {} : { coverageVerdict }),
      ...(geometryNote === undefined ? {} : { geometryNote }),
      ...(ackFailures.length === 0 ? {} : { seekNote: `${String(ackFailures.length)} 帧 seek 回执未过（${ackFailures[0] ?? ''}）—— 成片可能错位` }),
      elapsedMs,
      note: `已截 ${String(stills.length)} 帧静帧（未编码 mp4，耗时 ${(elapsedMs / 1000).toFixed(1)}s）`,
    }
  } catch (cause) {
    return fail(`静帧探测不可用：${cause instanceof Error ? cause.message : String(cause)}`)
  } finally {
    if (win !== undefined) {
      try { win.destroy() } catch { /* 已在销毁中 */ }
    }
  }
}
