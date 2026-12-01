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

import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ProjectRegistry } from './projects.js'
import { resolveFfmpegPath } from './ffmpeg-run.js'
import { renderTextResult } from './tool-result-text.js'
import { throwError } from './error-system.js'
import { parseRenderQuality, receiptLines, type RenderQuality } from './web-native/render-receipt.js'
import { renderShot } from './web-native/render-shot.js'
import { createRenderWindowFactory, displayScaleFactor, shellUrlOf } from './web-native/render-window.js'
import { readShot, shotPaths, writeShot } from './web-native/workspace.js'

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
        + '② 页面禁外链、禁音轨、禁系统字体（用 `tokens.css` 的 `--wn-*`）；③ 动画只走 CSS animation/keyframes。',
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
        const canvas = parseCanvas(a.width, a.height)
        const result = await writeShot({
          projectsRoot: deps.registry.projectsRoot,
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
        const quality = parseRenderQuality(a.quality)
        const canvas = parseCanvas(a.width, a.height)
        const fps = a.fps === undefined ? 30 : Number(a.fps)
        const withCover = a.withCover !== false
        const paths = shotPaths(deps.registry.projectsRoot, projectId, shotId)
        // 产物落项目 `build/web-native/`（与成片同处，交付卡能直接指过去）。
        const outDir = join(deps.registry.projectDir(projectId), 'build', 'web-native')
        const outputPath = join(outDir, `${shotId}.mp4`)
        const coverPath = join(outDir, `${shotId}.png`)
        const shellUrl = shellUrlOf(baseUrlOf(deps.port), projectId, shotId, canvas ?? { width: 1920, height: 1080 })

        const outcome = await renderShot(
          {
            projectsRoot: deps.registry.projectsRoot,
            projectId,
            shotId,
            ...(canvas === undefined ? {} : { canvas }),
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

        const lines: string[] = []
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
        // 读一遍 data.json 是否存在，提醒「绑定是否真的注入了」（渲染走的是页面自带 data-bind）。
        const back = await readShot({ projectsRoot: deps.registry.projectsRoot, projectId, shotId }).catch(() => undefined)
        if (back?.data === undefined) {
          lines.push('⚠ 该镜没有 data.json：页面里的 `data-bind` 会以占位文本直接入片（若这是有意的静态镜，忽略本行）')
        }
        return { text: lines.join('\n') }
      },
    }),
  ]
}
