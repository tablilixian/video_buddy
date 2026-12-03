/**
 * web-native 工具组（CV-500 · T-20 / T-39 的工具面）。
 *
 * 为什么单独一个模块：`host-tools.ts` 已 5.4k 行、`createStudioTools` 单函数 3k+ 行，都靠
 * `file-size-guard` 的棘轮活着。新工具按既有惯例外置（`defineTemplateTools` / `defineCardTools`
 * / `defineArtifactTools` 同款），主文件只留一行接线。
 *
 * ## 命名空间为什么独立（`web_*`）
 *
 * §2.4 拍板：web-native 与 Remotion 是**两条产出路线**，工具名不许混用。`render_composition`
 * 永远渲 manifest，`web_render_shot` 永远渲一镜 HTML —— 一个名字对一条路线，模型不必先猜
 * 「这个参数是给谁的」。
 *
 * ## 这一层只做四件事
 *
 * 1. 从会话 cwd 解析项目（与其余工具同一入口 `resolveProjectId`）；
 * 2. 把参数归一（时间轴/画幅/画质），非法就说清楚；
 * 3. 调 `writeShot` / `renderShot`（判据全在那两层，工具不做第二套判定）；
 * 4. 把回执拼成人话（七字段来自 `receiptLines`，不在这里另写一份）。
 */

import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ProjectRegistry } from './projects.js'
import { resolveFfmpegPath } from './ffmpeg-run.js'
import { renderTextResult } from './tool-result-text.js'
import { throwError } from './error-system.js'
import { parseRenderQuality, judgeBindableRender, receiptLines, type RenderQuality } from './web-native/render-receipt.js'
import { renderShot } from './web-native/render-shot.js'
import { createRenderWindowFactory, displayScaleFactor, shellUrlOf } from './web-native/render-window.js'
import { readShot, readShotDeclaration, shotPaths, writeShot } from './web-native/workspace.js'
import { concatTimeline, judgeSegmentReuse, probeSegment, TIMELINE_ROUTE_LABEL } from './web-native/timeline.js'
import { clampFrame, PREVIEW_FALLBACK_FPS, withPreviewTimeline } from './web-native/preview-bridge.js'
import { DEFAULT_CANVAS } from './web-native/preflight.js'
import { recordMetricsEvent } from './web-native/metrics.js'
import { judgeShotCardPointer } from './web-native/card-pointer.js'
import { muxWebNativeFilm } from './web-native/mux.js'
import {
  reviewShotSnapshot, snapshotReviewNote, writeSnapshotManifest, type SnapshotReview,
} from './web-native/snapshot-review.js'
import { attachCanvasAsset } from './canvas-asset-attach.js'
import { WEB_ROUTE_SUMMARY } from './web-native/routing.js'

export interface WebNativeToolDeps {
  readonly registry: ProjectRegistry
  readonly resolveProjectId: (registry: ProjectRegistry, cwd: string | undefined) => Promise<string>
  /** 宿主 HTTP 端口（渲染窗口要从这里取 shell 页与镜页，不能走 `file://`）。 */
  readonly port: number | (() => number | undefined)
}

/** 画幅参数归一：`width`/`height` 都必须给正整数，缺一个就一起不认。 */
function parseCanvas(widthRaw: unknown, heightRaw: unknown): { width: number; height: number } | undefined {
  if (widthRaw === undefined || heightRaw === undefined) return undefined
  const width = Number(widthRaw)
  const height = Number(heightRaw)
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throwError('CS-WEB-004', {
      detail: `画幅非法：width=${String(widthRaw)} height=${String(heightRaw)}（要正整数像素，如 1920/1080）`,
    })
  }
  return { width, height }
}

/** 镜时长归一（秒）。给了就必须是正有限数 —— 静默取默认会让成片少半秒。 */
function parseShotSeconds(raw: unknown, label: string): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) {
    throwError('CS-WEB-004', { detail: `${label} 非法：${String(raw)}（要正有限数，单位秒）` })
  }
  return value
}

/** 页面里的拍点数（`data-beat` 去重计数）—— 抽帧评审按它决定「每拍后 0.3s」取几帧。 */
export function countBeats(html: string): number {
  const values = new Set<string>()
  for (const match of html.matchAll(/data-beat\s*=\s*["']([^"']*)["']/gu)) values.add(match[1] ?? '')
  return values.size
}

/** 文件 mtime（毫秒）；读不到返回 undefined（判不出就不拿时间当判据）。 */
function mtimeOf(path: string): number | undefined {
  try { return statSync(path).mtimeMs } catch { return undefined }
}

/** 端口 → base URL（拿不到端口就是宿主还没起 HTTP 服务，渲不了）。 */
function baseUrlOf(port: number | (() => number | undefined)): string {
  const value = typeof port === 'function' ? port() : port
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throwError('CS-WEB-005', {
      detail: '宿主 HTTP 端口未知 —— web-native 渲染要经 S1 放行路由加载镜页（不能走 file://，H2 要求沙箱 iframe）',
    })
  }
  return `http://127.0.0.1:${String(value)}`
}

export function defineWebNativeTools(deps: WebNativeToolDeps) {
  return [
    defineTool({
      name: 'web_write_shot_html',
      description:
        '**写一镜的 HTML 到项目里（web-native 路线的唯一写入通道）**。落 `<project>/web-native/<shotId>/index.html`'
        + '（+ 可选 `data.json`），首次写入自动生成 `tokens.css` 与随包字体，写完立即跑 WN 九条预检并回执。'
        + '**预检不过也照样写入**（改稿是循环：写入 → 看报错 → 改 → 再写），但回执会说清哪几条没过、该镜不会被渲染。'
        + '路径锁死：`shotId` 只允许 `[A-Za-z0-9_-]{1,64}`，跨项目写入直接拒。'
        + '纪律：① 数字/文案一律用 `data-bind="token"` + `data.json` 绑定，不要把值写死在 HTML 里；'
        + '② 页面禁外链、禁音轨、禁系统字体（用 `tokens.css` 的 `--wn-*`）；③ 动画只走 CSS animation/keyframes。'
        + '**路由（§2.4）**：本通道只服务 web-native 路线。数据 / 图表 / 讲解类镜若模板 / 配方 / 卡'
        + '（`list_*` 有五判据 ✅）命中，仍走 `render_composition` + manifest，不要在这里手写 HTML 绕开机器判定；'
        + '视觉风格类镜（渐变 / 光效 / 复杂排版 / 复刻网页 / 观感优先）不查模板、不改道。'
        + WEB_ROUTE_SUMMARY,
      parameters: {
        shotId: { type: 'string' as const, description: '镜 id（只允许字母数字下划线连字符，1–64 字符）' },
        html: { type: 'string' as const, description: '整份 HTML 文本（含 <!DOCTYPE html>；画幅写在 body 的 data-canvas="1920x1080"）' },
        dataJson: {
          type: 'object' as const,
          additionalProperties: true,
          description: '可选：与页面 `data-bind` 一一对应的变量表（只放字符串/数字/布尔；嵌套对象按 a.b 路径绑定）',
        },
        shotSeconds: { type: 'number' as const, description: '可选：镜时长（秒）。缺省读页面 data-shot-seconds —— 两者都没有则后续渲染会拒' },
        width: { type: 'number' as const, description: '可选：目标画幅宽（与 height 成对给；缺省用页面 data-canvas）' },
        height: { type: 'number' as const, description: '可选：目标画幅高' },
        fps: { type: 'number' as const, description: '可选：帧率（缺省 30）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: { text: { type: 'string' as const, description: '回执：落点 / 字节数 / 预检逐条 / 绑定摘要' } },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as Record<string, unknown>
        const shotId = typeof a.shotId === 'string' ? a.shotId.trim() : ''
        const html = typeof a.html === 'string' ? a.html : ''
        if (shotId === '') throwError('CS-WEB-004', { detail: 'web_write_shot_html 缺 shotId' })
        if (html.trim() === '') throwError('CS-WEB-004', { detail: 'web_write_shot_html 的 html 是空的' })
        const projectId = await deps.resolveProjectId(deps.registry, exec.agent?.session.header.cwd)
        // CV-500 P0-1：盘路径统一走 registry 解析的项目目录（标题 sanitize），不拿 projectId 拼。
        const projectDir = deps.registry.projectDir(projectId)
        const canvas = parseCanvas(a.width, a.height)
        // 首写 vs 改稿：一次通过率的分母只算首写（写十遍才过不等于十镜）。
        const firstWrite = !existsSync(join(shotPaths(projectDir, projectId, shotId).dir, 'index.html'))
        const result = await writeShot({
          projectDir,
          projectId,
          shotId,
          currentProjectId: projectId,
          html,
          ...(a.dataJson === undefined || a.dataJson === null ? {} : { data: a.dataJson as Record<string, unknown> }),
          ...(parseShotSeconds(a.shotSeconds, 'shotSeconds') === undefined
            ? {}
            : { shotSeconds: parseShotSeconds(a.shotSeconds, 'shotSeconds') as number }),
          ...(canvas === undefined ? {} : { canvas }),
          ...(a.fps === undefined ? {} : { fps: Number(a.fps) }),
        })
        void recordMetricsEvent(deps.registry.projectDir(projectId), {
          ts: Date.now(), kind: 'write', shotId, ok: result.ok, firstWrite,
          ...(result.ok ? {} : {
            failedRules: result.preflight.results
              .filter((entry) => !entry.skipped && !entry.ok && entry.severity === 'error')
              .map((entry) => entry.id),
          }),
        })
        const lines = [
          result.note,
          `落点：\`${result.shotDir}\`（HTML ${String(result.htmlBytes)}B${result.dataBytes === 0 ? '' : ` · data.json ${String(result.dataBytes)}B`}）`,
        ]
        if (result.bindings !== undefined) lines.push(result.bindings.note)
        lines.push(...(result.ok
          ? ['下一步：`web_render_shot({ shotId })` 出片（预检已过，会真渲）。']
          : [
            '**该镜当前不会被渲染**（预检有 error）。逐条改完再写一次即可 —— 不要为了过预检把 `data-bind` 删掉改成硬编码文案。',
          ]))
        return { text: lines.join('\n') }
      },
    }),
    defineTool({
      name: 'web_render_shot',
      description:
        '**渲染一镜 HTML 成 mp4**（web-native 路线；Remotion 路线用 `render_composition`，两者不要混用）。'
        + '流程：预检 → 隐藏窗口逐帧 seek + 截帧 → 随包 ffmpeg 编码 → 回执。**预检有 error 时不启动渲染**'
        + '（先在 `web_write_shot_html` 的回执里改完再渲）。'
        + '**路由（§2.4，先判再动手）**：' + WEB_ROUTE_SUMMARY
        + '回执含七字段：预检结果 / 帧数 / 时长真值 / 产物路径 / 实际编码分辨率 / 码率 / 路线标注。'
        + '`quality`: `high`（默认，2x 直出）/ `standard`（2x，crf23）/ `draft`（1x 原生，快速草稿）。'
        + '取消（用户中断）会释放窗口、终止 ffmpeg 并清掉半截产物，直接重跑即可。',
      parameters: {
        shotId: { type: 'string' as const, description: '镜 id（须先由 web_write_shot_html 写过）' },
        quality: { type: 'string' as const, description: 'high | standard | draft（缺省 high）' },
        shotSeconds: { type: 'number' as const, description: '可选：镜时长（秒），须与 data.json 的绑定一致；缺省读页面 data-shot-seconds' },
        width: { type: 'number' as const, description: '可选：画幅宽（缺省用页面 data-canvas）' },
        height: { type: 'number' as const, description: '可选：画幅高' },
        fps: { type: 'number' as const, description: '可选：帧率（缺省 30）' },
        withCover: { type: 'boolean' as const, description: '可选：是否顺手落首帧 PNG 当封面（缺省 true）' },
        withSnapshot: {
          type: 'boolean' as const,
          description: '可选：是否出抽帧评审拼版图（缺省 true，约 +1s；拼版图 ≤25 格，人眼一次扫完接缝与残影）',
        },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: { text: { type: 'string' as const, description: '回执七字段 + 降级/告警注' } },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as Record<string, unknown>
        const shotId = typeof a.shotId === 'string' ? a.shotId.trim() : ''
        if (shotId === '') throwError('CS-WEB-004', { detail: 'web_render_shot 缺 shotId' })
        const projectId = await deps.resolveProjectId(deps.registry, exec.agent?.session.header.cwd)
        const projectDir = deps.registry.projectDir(projectId)
        const quality = parseRenderQuality(a.quality)
        // 画幅三处必须同源：shell 的 `?w=&h=`、渲染计划的画幅、回执里写的画幅。
        // 显式参数 > 页面 `data-canvas` 声明 > 出厂 1920×1080（`DEFAULT_CANVAS`）。
        // 写死 1920×1080 会让竖屏镜在横屏 iframe 里渲染 —— 几何断言过得去，画面是裁的。
        const explicitCanvas = parseCanvas(a.width, a.height)
        const declaration = await readShotDeclaration({ projectDir, projectId, shotId })
        const canvas = explicitCanvas ?? declaration.canvas ?? DEFAULT_CANVAS
        const fps = a.fps === undefined ? 30 : Number(a.fps)
        const withCover = a.withCover !== false
        const withSnapshot = a.withSnapshot !== false
        const paths = shotPaths(projectDir, projectId, shotId)
        // 产物落项目 `build/web-native/`（与成片同处，交付卡能直接指过去）。
        const outDir = join(deps.registry.projectDir(projectId), 'build', 'web-native')
        const outputPath = join(outDir, `${shotId}.mp4`)
        const coverPath = join(outDir, `${shotId}.png`)
        const shellUrl = shellUrlOf(baseUrlOf(deps.port), projectId, shotId, canvas)

        const outcome = await renderShot(
          {
            projectDir,
            projectId,
            shotId,
            canvas,
            fps,
            ...(parseShotSeconds(a.shotSeconds, 'shotSeconds') === undefined
              ? {}
              : { shotSeconds: parseShotSeconds(a.shotSeconds, 'shotSeconds') as number }),
            // quality 归一后是确定值（未识别时回落 high 并带 fellBack 标记，见 parseRenderQuality）。
            quality: quality.quality as RenderQuality,
            shellUrl,
            outputPath,
            ...(withCover ? { coverPath } : {}),
            ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          },
          {
            createWindow: createRenderWindowFactory(),
            displayDpr: displayScaleFactor(),
            ffmpegPath: resolveFfmpegPath(),
            // 渲染细节走宿主日志（`[canvas-studio]` 前缀便于真机 grep），不回灌工具回执。
            log: (message) => { console.info(message) },
          },
        )

        void recordMetricsEvent(deps.registry.projectDir(projectId), {
          ts: Date.now(),
          kind: 'render',
          shotId,
          // 只有 `ok` 才算「产出成片」：丢帧/回执未过的片子不进一次通过率的分子，
          // 否则收敛判据会把「渲坏了」统计成「渲成了」。
          ok: outcome.ok,
          durationMs: outcome.receipt?.elapsedMs ?? 0,
          degraded: outcome.receipt?.degraded === true,
          cancelled: outcome.cancelled,
        })
        const lines: string[] = []
        let snapshotNote: SnapshotReview | undefined
        if (quality.fellBack) lines.push(`⚠ 未识别的 quality（${String(a.quality)}），已按 high 处理`)
        if (!outcome.started) {
          lines.push(outcome.note)
          lines.push(`（镜页仍在 \`${paths.dir}\`，改完再调 \`web_render_shot\` 即可 —— 本轮没有启动渲染，零耗时）`)
          return { text: lines.join('\n') }
        }
        if (outcome.receipt !== undefined) {
          lines.push(...receiptLines(outcome.receipt))
        } else {
          lines.push(outcome.note)
        }
        if (outcome.cancelled) lines.push('（已取消：窗口与子进程都已清理，该镜未产出。）')
        // 读一遍镜页：拍点数（抽帧评审的抽样点）与 data.json 是否真存在，都要从这里看。
        const back = await readShot({ projectDir, projectId, shotId }).catch(() => undefined)
        // T-33：抽帧评审（§5.4）。只出拼版图，不做自动阈值 —— WN 判「能不能渲」，
        // 好不好看靠人眼一次扫完。失败不断链：渲染已经成功，图出不来只是少一个入口。
        const snapshotPath = join(outDir, `${shotId}-snapshot.png`)
        const beatCount = countBeats(back?.html ?? '')
        if (outcome.receipt !== undefined && withSnapshot) {
          const review = await reviewShotSnapshot({
            sourcePath: outputPath,
            outPath: snapshotPath,
            durationSec: outcome.receipt.durationSeconds,
            beatCount,
            ffmpegPath: resolveFfmpegPath(),
          })
          if (review.ok) {
            snapshotNote = review
            lines.push(snapshotReviewNote(review))
            await writeSnapshotManifest(snapshotPath, review)
          } else {
            lines.push(`⚠ ${snapshotReviewNote(review)}`)
          }
        }
        // T-22：绑分镜托盘**前**先校验指针（真机教训 session-a9ab6265：指针为空的卡进不了托盘，
        // 模型于是伪造 group 节点冒充托盘，版本链从此两条）。指针不全 ⇒ 不绑，并说清怎么修。
        // 另外：成片不完整（ok:false）同样不绑 —— 丢帧/错位的片子不该成为「这一镜的成片」。
        const bindable = judgeBindableRender(outcome)
        if (bindable.note !== '') lines.push(bindable.note)
        if (bindable.bind) {
          const nodes = await deps.registry.readCanvas(projectId).then((canvas) => canvas.nodes ?? []).catch(() => [])
          const pointer = judgeShotCardPointer(nodes as readonly { id: string; title?: string; toolName?: string; segmentRef?: string; sbRef?: string }[], shotId)
          if (!pointer.ok) {
            lines.push(`⚠ 未绑分镜托盘：${pointer.issues.join('；')}`, `修法：${pointer.fixHint ?? ''}`)
          } else {
            try {
              const bound = await attachCanvasAsset(deps.registry, projectId, {
                path: outputPath,
                kind: 'video',
                title: `${shotId} 成片`,
                shotRefs: [pointer.shotNo],
              }, { ...(exec.signal === undefined ? {} : { signal: exec.signal }) })
              lines.push(`已绑分镜托盘：\`${bound.nodeId}\` → 分镜 ${String(bound.shotNo ?? pointer.shotNo)}（版本语义按既有 replaces 规则）`)
              if (withCover && existsSync(coverPath)) {
                const cover = await attachCanvasAsset(deps.registry, projectId, {
                  path: coverPath,
                  kind: 'image',
                  title: `${shotId} 封面`,
                  shotRefs: [pointer.shotNo],
                }, { ...(exec.signal === undefined ? {} : { signal: exec.signal }) })
                lines.push(`首帧封面已落卡：\`${cover.nodeId}\``)
              }
              if (snapshotNote !== undefined) {
                const grid = await attachCanvasAsset(deps.registry, projectId, {
                  path: snapshotPath,
                  kind: 'image',
                  title: `${shotId} 抽帧评审（${String(snapshotNote.extracted)} 格）`,
                  shotRefs: [pointer.shotNo],
                }, { ...(exec.signal === undefined ? {} : { signal: exec.signal }) })
                lines.push(`抽帧拼版图已落卡：\`${grid.nodeId}\`（人眼判接缝与残影，机器不判质量）`)
              }
            } catch (cause) {
              lines.push(`⚠ 绑卡失败（成片已在盘上，不影响使用）：${cause instanceof Error ? cause.message : String(cause)}`)
            }
          }
        }
        // data.json 是否存在，决定「绑定是否真的注入了」（渲染走的是页面自带 data-bind）。
        if (back?.data === undefined) {
          lines.push('⚠ 该镜没有 data.json：页面里的 `data-bind` 会以占位文本直接入片（若这是有意的静态镜，忽略本行）')
        }
        return { text: lines.join('\n') }
      },
    }),
    defineTool({
      name: 'web_preview_open',
      description:
        '**打开某一镜的弹层预览**（改完 HTML 想先看一眼，不想先渲 2 分钟时用）。'
        + '返回该镜的预览地址（宿主 shell 页 + 沙箱 iframe），客户端弹层据此加载；`atFrame` 可指定停在第几帧。'
        + '预览与成片吃**同一份下发内容**（seek runtime 由路由注入）⇒「预览第 N 帧 = 成片第 N 帧」成立。'
        + '边界：预览不产生 mp4；要成片仍须 `web_render_shot`。',
      parameters: {
        shotId: { type: 'string' as const, description: '镜 id（须已由 web_write_shot_html 写过）' },
        atFrame: { type: 'number' as const, description: '可选：打开后停在第几帧（从 0 开始；缺省第 0 帧）' },
        width: { type: 'number' as const, description: '可选：画幅宽（缺省用页面 data-canvas）' },
        height: { type: 'number' as const, description: '可选：画幅高' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: { text: { type: 'string' as const, description: '预览地址 + 画幅 + 该镜现状（是否过了预检）' } },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as Record<string, unknown>
        const shotId = typeof a.shotId === 'string' ? a.shotId.trim() : ''
        if (shotId === '') throwError('CS-WEB-004', { detail: 'web_preview_open 缺 shotId' })
        const projectId = await deps.resolveProjectId(deps.registry, exec.agent?.session.header.cwd)
        const projectDir = deps.registry.projectDir(projectId)
        // 镜页必须存在：否则弹层只会给用户一个 404 的 iframe（比报错更难查）。
        const shot = await readShot({ projectDir, projectId, shotId }).catch(() => undefined)
        if (shot === undefined) {
          throwError('CS-WEB-004', {
            detail: `该镜还没有 HTML：先调 web_write_shot_html({ shotId: "${shotId}", html, dataJson }) 落盘再预览`,
          })
        }
        const explicitCanvas = parseCanvas(a.width, a.height)
        // 画幅与帧数都来自页面声明（与渲染同一口径）：写死 1920×1080 会让竖屏镜被塞进
        // 横屏 iframe（画面裁掉下半截），写死 90 帧会让滑块拖不到第 3 秒之后。
        const declaration = await readShotDeclaration({ projectDir, projectId, shotId })
        const canvas = explicitCanvas ?? declaration.canvas ?? DEFAULT_CANVAS
        const fps = PREVIEW_FALLBACK_FPS
        const frames = declaration.shotSeconds === undefined
          ? undefined
          : Math.max(1, Math.floor(declaration.shotSeconds * fps))
        const atFrame = frames === undefined
          ? Math.max(0, Math.trunc(Number(a.atFrame ?? 0)))
          : clampFrame(Number(a.atFrame ?? 0), frames)
        const url = withPreviewTimeline(shellUrlOf(baseUrlOf(deps.port), projectId, shotId, canvas), {
          ...(frames === undefined ? {} : { frames }),
          fps,
        })
        return {
          text: [
            `预览地址：${url}`,
            `镜：${projectId}/${shotId}　画幅：${String(canvas.width)}×${String(canvas.height)}`
              + `（${explicitCanvas === undefined ? '页面声明' : '显式参数'}）　停在第 ${String(atFrame)} 帧`
              + (frames === undefined
                ? '（页面没写 data-shot-seconds：滑块只能按出厂 90 帧）'
                : `（共 ${String(frames)} 帧 @ ${String(fps)}fps）`),
            shot.data === undefined
              ? '⚠ 该镜没有 data.json：`data-bind` 会以占位文本显示（有意的静态镜可忽略）'
              : `data.json 已就位（${String(Buffer.byteLength(shot.data))}B）—— 预览里的数字就是成片里的数字`,
            '改完 HTML 重新 `web_write_shot_html` 再刷新预览即可（不用重渲）；确认观感后再 `web_render_shot` 出片。',
          ].join('\n'),
        }
      },
    }),
    defineTool({
      name: 'web_render_timeline',
      description:
        '**把多镜 HTML 串成一条成片**（web-native 路线；不走 `compose_video`，避免 25fps 重采样）。'
        + '逐镜：已有 mp4 就用现成的，缺的当场渲（等同 `web_render_shot`）；然后 `-f concat -c copy` 零重编码拼接。'
        + '判据：成片总时长 = 各镜之和 ±1 帧；帧率与分辨率必须全一致（混了 1x 降级镜会点名拒跑）。'
        + '**边界：只接纯 web-native 片**（本工具只做 `concat -c copy`，不认 Remotion 产物）；'
        + '与 Remotion 镜混排的成片由拼装层统一拼（`attach_canvas_asset` 带 `shotRefs` 入托盘 → 拼装层，§2.3）。'
        + '回执：每镜时长 / 总和 / 成片真值（ffprobe）/ 差几帧 / 分辨率 / 帧率 / 路线标注。'
        + '**音频在后（mux 阶段）**：这条链路只接画面，旁白/BGM 由后续混音加。',
      parameters: {
        shotIds: {
          type: 'array' as const,
          items: { type: 'string' as const },
          description: '按播放顺序排列的镜 id（≥1；顺序即成片顺序，不是文件名的字典序）',
        },
        quality: { type: 'string' as const, description: 'high | standard | draft（只对本次要渲的镜生效）' },
        fps: { type: 'number' as const, description: '可选：帧率（缺省 30，必须与各镜一致）' },
        outputName: { type: 'string' as const, description: '可选：成片文件名（缺省 timeline-<镜数>shots.mp4，落在项目 build/web-native/）' },
        narrationPath: { type: 'string' as const, description: '可选：旁白音频绝对路径（`tts_narration` 产物）。给了就在拼接后混音并复测响度' },
        bgmPath: { type: 'string' as const, description: '可选：BGM 音频绝对路径（`music_generation` 产物）' },
        bgmVolume: { type: 'number' as const, description: '可选：BGM 混音音量（缺省 0.35）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: { text: { type: 'string' as const, description: '回执：逐镜时长 + 成片真值 + 判据结论' } },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as Record<string, unknown>
        const shotIds = Array.isArray(a.shotIds)
          ? a.shotIds.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
          : []
        if (shotIds.length === 0) throwError('CS-WEB-004', { detail: 'web_render_timeline 需要至少 1 个 shotId' })
        const dup = shotIds.length !== new Set(shotIds).size
        const projectId = await deps.resolveProjectId(deps.registry, exec.agent?.session.header.cwd)
        const projectDir = deps.registry.projectDir(projectId)
        const quality = parseRenderQuality(a.quality)
        const fps = a.fps === undefined ? 30 : Number(a.fps)
        const outDir = join(deps.registry.projectDir(projectId), 'build', 'web-native')
        const base = baseUrlOf(deps.port)
        const renderDeps = {
          createWindow: createRenderWindowFactory(),
          displayDpr: displayScaleFactor(),
          ffmpegPath: resolveFfmpegPath(),
          log: (message: string) => { console.info(message) },
        }
        const lines: string[] = []
        if (dup) lines.push('⚠ shotIds 里有重复镜：会按原样重复拼接（有意重复请忽略本行）')

        const segments = []
        for (const shotId of shotIds) {
          const outputPath = join(outDir, `${shotId}.mp4`)
          const htmlPath = shotPaths(projectDir, projectId, shotId).htmlPath
          // 「文件存在」不等于「还是这一版」：HTML 改过就必须重渲，否则旧画面会被拼进新片。
          const reuse = judgeSegmentReuse({
            mp4Exists: existsSync(outputPath),
            ...(mtimeOf(outputPath) === undefined ? {} : { mp4MtimeMs: mtimeOf(outputPath) as number }),
            ...(mtimeOf(htmlPath) === undefined ? {} : { htmlMtimeMs: mtimeOf(htmlPath) as number }),
          })
          if (!reuse.reuse) {
            lines.push(`· \`${shotId}\` ${reuse.note} …`)
            // 画幅取页面声明（竖屏镜塞进 1920×1080 的 shell 会只渲出上半截）。
            const shotCanvas = (await readShotDeclaration({ projectDir, projectId, shotId })).canvas ?? DEFAULT_CANVAS
            const outcome = await renderShot(
              {
                projectDir,
                projectId,
                shotId,
                canvas: shotCanvas,
                fps,
                quality: quality.quality,
                shellUrl: shellUrlOf(base, projectId, shotId, shotCanvas),
                outputPath,
                ...(exec.signal === undefined ? {} : { signal: exec.signal }),
              },
              renderDeps,
            )
            if (outcome.receipt === undefined) {
              lines.push(`✗ \`${shotId}\` 渲染未产出（${outcome.note.split('\n')[0] ?? ''}）—— 整条时间轴不拼`)
              return { text: lines.join('\n') }
            }
            lines.push(`· \`${shotId}\` 已渲：${String(outcome.receipt.frames)} 帧 / ${outcome.receipt.durationSeconds.toFixed(3)}s / `
              + `${String(outcome.receipt.width)}×${String(outcome.receipt.height)}`
              + (outcome.ok ? '' : '（⚠ 该镜成片不完整，见上面的告警）'))
          } else {
            lines.push(`· \`${shotId}\` ${reuse.note}`)
          }
          segments.push(await probeSegment(shotId, outputPath, renderDeps.ffmpegPath))
        }

        const outputPath = join(outDir, typeof a.outputName === 'string' && a.outputName.trim() !== ''
          ? a.outputName.trim()
          : `timeline-${String(shotIds.length)}shots.mp4`)
        const result = await concatTimeline({
          segments,
          outputPath,
          ffmpegPath: renderDeps.ffmpegPath,
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
        })
        // T-23：给了音源就混音（画面 -c:v copy，音轨 loudnorm 到 −16 LUFS / 真峰 ≤ −2 dBTP）
        if (typeof a.narrationPath === 'string' || typeof a.bgmPath === 'string') {
          const mixedPath = outputPath.replace(/\.mp4$/u, '-mix.mp4')
          try {
            const mixed = await muxWebNativeFilm({
              videoPath: outputPath,
              outputPath: mixedPath,
              filmSeconds: result.probedSeconds,
              ...(typeof a.narrationPath === 'string' ? { narrationPath: a.narrationPath } : {}),
              ...(typeof a.bgmPath === 'string' ? { bgmPath: a.bgmPath } : {}),
              ...(typeof a.bgmVolume === 'number' ? { bgmVolume: a.bgmVolume } : {}),
              ffmpegPath: renderDeps.ffmpegPath,
              ...(exec.signal === undefined ? {} : { signal: exec.signal }),
            })
            lines.push(`**混音**：${mixedPath}`, `**响度（复测）**：${mixed.verdict.ok ? '✅' : '❌'} ${mixed.verdict.detail}`)
            if (!mixed.verdict.ok) lines.push(`⚠ 响度未达标：${mixed.verdict.issues.join('；')} —— 换音源或调 bgmVolume 后重混`)
            lines.push(...mixed.warnings.map((warning) => `⚠ ${warning}`))
          } catch (cause) {
            lines.push(`⚠ 混音失败（画面成片不受影响）：${cause instanceof Error ? cause.message : String(cause)}`)
          }
        }
        lines.push(
          '',
          `**路线**：${TIMELINE_ROUTE_LABEL}`,
          `**逐镜**：${segments.map((segment) => `${segment.shotId} ${segment.durationSeconds.toFixed(3)}s`).join(' + ')}`,
          `**总时长（各镜之和）**：${result.expectedSeconds.toFixed(3)}s`,
          `**总时长（成片真值）**：${result.probedSeconds.toFixed(3)}s`,
          `**判据**：${result.verdict.ok ? '✅' : '❌'} ${result.verdict.detail}`,
          `**分辨率 / 帧率**：${String(result.width)}×${String(result.height)} @ ${String(result.fps)}fps（未重采样）`,
          `**产物**：${result.outputPath}（${(result.bytes / 1024 / 1024).toFixed(2)}MB）`,
          result.verdict.ok ? '' : '⚠ 差值超 1 帧：多半是有镜的 `data-shot-seconds` 与实际帧数不一致，重渲该镜再拼。',
        )
        return { text: lines.filter((line) => line !== '').join('\n') }
      },
    }),
  ]
}
