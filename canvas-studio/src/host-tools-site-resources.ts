/**
 * 站点资源提取工具组（2026-12-24 · 官网推广片素材链路）。
 *
 * 三个工具补齐 `web_fetch`（只给正文）→ `download_image`（要直链）之间与
 * 「挑视频哪一秒入镜」的两处空缺：
 *
 * - `site_probe`：只读静态解析，一次给出标题 / 品牌色候选 / 图片与视频直链清单；
 * - `download_site_video`：官网公开 mp4/webm 直链 → 逐跳 SSRF 护栏 → 魔数校验 →
 *   项目资产 + 画布视频节点，随后直接 `web_attach_shot_asset({ videoMode: "copy" })`；
 * - `video_contact_sheet`：一次 ffmpeg 拼贴 + 格号→秒数映射，替代多次 bash tile + 读图。
 *
 * 严禁浏览器渲染、网页截图、JS 执行（延续 site-promo-video 的真实性底线）。
 */
import { mkdir } from 'node:fs/promises'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ProjectRegistry } from './projects.js'
import { throwError } from './error-system.js'
import { renderTextResult } from './tool-result-text.js'
import { downloadExternalBytes } from './net-guard.js'
import { saveLocalAssetBytes } from './generate.js'
import { newAssetId } from './config.js'
import { deriveNodePlacement } from './canvas-placement.js'
import { DEFAULT_NODE_SIZE, frameSizeOf } from './canvas-aspect.js'
import { resolveAssetPathIn } from './asset-path.js'
import { probeMediaInfo } from './ffmpeg-run.js'
import type { StudioCanvasNode } from './contracts/canvas.js'
import { probeSite } from './web-native/site-probe.js'
import { makeVideoContactSheet } from './web-native/video-contact-sheet.js'
import { assetFileFromProjectUrl, assertPathInProject } from './web-native/attach-asset.js'
import { lookupSiteVideo, rememberSiteVideo } from './web-native/site-download-cache.js'

export interface SiteResourceToolsDeps {
  registry: ProjectRegistry
  resolveProjectId(registry: ProjectRegistry, cwd: string | undefined): Promise<string>
}

const SITE_VIDEO_MAX_BYTES = 128 * 1024 * 1024
const SITE_VIDEO_TIMEOUT_MS = 4 * 60_000

const SITE_RESOURCE_COLOR_SCHEMA = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    hex: { type: 'string' as const },
    source: { type: 'string' as const },
    confidence: { type: 'string' as const },
  },
}

const SITE_RESOURCE_ASSET_SCHEMA = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    url: { type: 'string' as const },
    role: { type: 'string' as const },
    sameOrigin: { type: 'boolean' as const },
    confidence: { type: 'string' as const },
  },
}

/** 视频魔数：MP4 偏移 4 为 `ftyp`；WebM 开头 1A 45 DF A3。 */
export function detectSiteVideoExt(bytes: Uint8Array): 'mp4' | 'webm' | null {
  if (bytes.length < 12) return null
  if (Buffer.from(bytes.subarray(4, 8)).toString('latin1') === 'ftyp') return 'mp4'
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm'
  return null
}

function urlTail(url: string): string {
  try {
    const decoded = decodeURIComponent(url.split(/[?#]/u)[0]?.split('/').pop() ?? '')
    return decoded.replace(/[^\w.\-一-龥]/gu, '_').slice(0, 80)
  } catch {
    return 'site-video'
  }
}

export function defineSiteResourceTools(deps: SiteResourceToolsDeps): ReturnType<typeof defineTool>[] {
  const { registry, resolveProjectId } = deps
  return [
    defineTool({
      name: 'site_probe',
      description:
        '**只读探测网站静态资源清单**（不落盘、不下载、不截图、不执行 JS）：一次给出页面标题、简介、'
        + '品牌色候选（meta theme-color / CSS 变量）、图片直链 `images[]`、视频直链 `videos[]`、同源导航链接与告警。'
        + '\n\n**什么时候用**：用户给官网 / 落地页 / SaaS 网址要做推广片时，**第一步与 `web_fetch` 并行调用** —— '
        + '`web_fetch` 只返 markdown 正文（脚本、样式、图片/视频地址全部被剥离），`site_probe` 专门补资源与视觉令牌。'
        + '最多解析 1 个首页（可选 `maxPages` 到 3 个同源子页）、每页 4 份同源 CSS 与 4 份同源 JS；'
        + '整次探测有 45 秒总墙钟预算：站点慢/子页/子资源超时只跳过并在 `warnings` 标 `[超时/慢]`，返回已抓到部分（`status: "partial"`、`budgetExceeded: true`）；首页超时/不可达会直接报错「未走通」，不会假装空结果。'
        + '来自 JS 字符串的资源标 `confidence: "medium"`，下载后必须核实。'
        + '\n\n**返回怎么用**：`images[].url` 喂给 `download_image`；`videos[].url` 喂给 `download_site_video`；'
        + '`brandColors` 只是候选提示，正式写 tokens 前仍须 `inspect_image` 对下载的官网 PNG 取色或采用用户给的值；'
        + '正文事实仍以 `web_fetch` 为准。'
        + '\n\n**边界**：只做静态 HTML/CSS/JS 解析，无网页截图、无浏览器渲染、无登录墙绕过；'
        + '取不到直链就请用户上传，不编造素材、不写 bash curl 从源码里刨资源。',
      parameters: {
        url: { type: 'string' as const, required: true, description: '用户给定的官网 http/https 地址（SSRF 护栏拒环回 / 私网 / 云元数据）' },
        maxPages: { type: 'number' as const, description: '可选：同源导航页数上限 1–3（缺省 1，只抓首页）' },
        maxAssets: { type: 'number' as const, description: '可选：图片+视频直链总数上限（缺省 40）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            finalUrl: { type: 'string' as const },
            title: { type: 'string' as const },
            description: { type: 'string' as const },
            brandColors: { type: 'array' as const, items: SITE_RESOURCE_COLOR_SCHEMA },
            images: { type: 'array' as const, items: SITE_RESOURCE_ASSET_SCHEMA },
            videos: { type: 'array' as const, items: SITE_RESOURCE_ASSET_SCHEMA },
            links: { type: 'array' as const, items: { type: 'string' as const } },
            warnings: { type: 'array' as const, items: { type: 'string' as const } },
            pageCount: { type: 'number' as const },
            status: { type: 'string' as const, description: 'complete=全部走完；partial=部分子页/子资源因慢或未走通被跳过，已返回已抓到部分' },
            budgetExceeded: { type: 'boolean' as const, description: 'true=总时长预算触顶提前返回（站点慢，不是完全不可用）' },
            durationMs: { type: 'number' as const },
            slowSkips: { type: 'number' as const, description: '因超时/总预算跳过的子页+子资源数' },
            failedSkips: { type: 'number' as const, description: '因 HTTP 失败/地址/内容类型未走通跳过的子页+子资源数' },
            text: { type: 'string' as const, description: '可读回执：标题 / 品牌色 / 图片与视频清单 + 慢/未走通诊断 + 下一步' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { url?: unknown; maxPages?: unknown; maxAssets?: unknown }
        const url = typeof a.url === 'string' ? a.url.trim() : ''
        if (url === '') throwError('CS-USER-ERR', { message: 'url 不能为空：传用户给定的官网 http/https 地址。' })
        if (!/^https?:\/\//iu.test(url)) {
          throwError('CS-USER-ERR', { message: `url 必须是 http/https 站点地址（收到 ${url.slice(0, 80)}）。` })
        }
        const maxPages = typeof a.maxPages === 'number' && Number.isFinite(a.maxPages) ? a.maxPages : 1
        const maxAssets = typeof a.maxAssets === 'number' && Number.isFinite(a.maxAssets) ? a.maxAssets : 40
        const result = await probeSite(url, exec.signal, { maxPages, maxAssets })
        const colorLine = result.brandColors.slice(0, 6).map((c) => `${c.hex}(${c.source})`).join('、') || '未发现'
        const imgLines = result.images.slice(0, 12).map((i) => `  - [${i.confidence}/${i.role}${i.sameOrigin ? '' : '/跨域'}] ${i.url}`)
        const vidLines = result.videos.slice(0, 12).map((v) => `  - [${v.confidence}/${v.role}${v.sameOrigin ? '' : '/跨域'}] ${v.url}`)
        const seconds = (result.durationMs / 1000).toFixed(1)
        const header = result.status === 'partial'
          ? `⚠️ 站点静态资源探测部分完成（站点偏慢或部分子页/资源未走通，已返回已抓到部分 · ${String(result.pageCount)} 页 · ${seconds}s · 只解析静态 HTML/CSS/JS，无截图、无 JS 执行）`
          : `✅ 站点静态资源探测完成（${String(result.pageCount)} 页 · ${seconds}s · 只解析静态 HTML/CSS/JS，无截图、无 JS 执行）`
        const diagnose = `诊断：status=${result.status} · 慢跳过 ${String(result.slowSkips)} · 未走通 ${String(result.failedSkips)}`
          + `${result.budgetExceeded ? ' · ⏱ 已触发总时长预算并提前返回（慢，不是无限制卡住）' : ''}`
        const nextStep = result.budgetExceeded
          ? '下一步：不要再反复调 site_probe 等更久；先用上面已返回的资源（`download_image` / `download_site_video`），缺的让用户上传，正文事实用 `web_fetch`。'
          : '下一步：`download_image({ url })` 下图片 → `inspect_image` 取真实主色；`download_site_video({ url })` 下官网视频 → `web_attach_shot_asset({ shotId, nodeId, videoMode: "copy" })`；正文事实仍以 `web_fetch` 为准。'
        const text = [
          header,
          diagnose,
          `页面：${result.title || '（无标题）'} · ${result.finalUrl}`,
          `简介：${result.description || '（未提供）'}`,
          `品牌色候选（不得直接写 tokens，须 inspect_image 核验）：${colorLine}`,
          `图片直链 ${String(result.images.length)} 条：\n${imgLines.join('\n') || '  （无）'}`,
          `视频直链 ${String(result.videos.length)} 条：\n${vidLines.join('\n') || '  （无）'}`,
          nextStep,
          ...result.warnings.map((w) => `⚠️ ${w}`),
        ].join('\n')
        return {
          finalUrl: result.finalUrl,
          title: result.title,
          description: result.description,
          brandColors: result.brandColors,
          images: result.images,
          videos: result.videos,
          links: result.links,
          warnings: result.warnings,
          pageCount: result.pageCount,
          status: result.status,
          budgetExceeded: result.budgetExceeded,
          durationMs: result.durationMs,
          slowSkips: result.slowSkips,
          failedSkips: result.failedSkips,
          text,
        }
      },
    }),
    defineTool({
      name: 'download_site_video',
      description:
        '**下载官网公开视频直链**（mp4 / webm）进项目资产并建画布视频参考节点：逐跳 SSRF 护栏（含重定向后复核）→ '
        + '128MB / 4min 上限 → 魔数校验（只收 ftyp MP4 / EBML WebM）→ 落盘 → `probeMediaInfo` 实测时长与分辨率。'
        + '\n\n**同 URL 不重复下**：该 URL 之前已成功下载过会直接复用现有节点与本地文件（0 网络耗时）；'
        + '下载超时（4 分钟）会报 `CS-NET-013`：先重试一次，仍超时换更小的直链 / 让用户上传，不要同 URL 硬重试（同工具连败会被熔断）。'
        + '\n\n**什么时候用**：`site_probe({ url })` 返回 `videos[]` 后，把官网自托管的 `.mp4` / `.webm` 直链喂进来。'
        + '不要拿它试抖音 / B 站 / YouTube 页面（那类走 `download_video`），也不要拿它抓网页 HTML（走 `web_fetch` / `site_probe`）。'
        + '\n\n**返回**：`nodeId` / `localPath` / `url` / `bytes` / `durationSec` / 分辨率。'
        + '下一步直接 `web_attach_shot_asset({ shotId, nodeId: "<返回 id>", videoMode: "copy" })`，'
        + '页面 `<video muted>` 配 `data-wn-start` / `data-wn-end` 取片段；要挑片段可先 `video_contact_sheet`。'
        + '\n\n**边界**：只下用户给定站点的公开文件，不绕过登录墙、不搬第三方 / 付费内容；失败时别用 bash curl 硬绕护栏。',
      parameters: {
        url: { type: 'string' as const, required: true, description: '官网公开 mp4 / webm 文件直链（http/https，不是网页地址）' },
        title: { type: 'string' as const, description: '可选：画布节点显示名（缺省用链接末段文件名）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            nodeId: { type: 'string' as const },
            localPath: { type: 'string' as const },
            url: { type: 'string' as const },
            bytes: { type: 'number' as const },
            durationSec: { type: 'number' as const },
            width: { type: 'number' as const },
            height: { type: 'number' as const },
            text: { type: 'string' as const },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { url?: unknown; title?: unknown }
        const url = typeof a.url === 'string' ? a.url.trim() : ''
        if (url === '') throwError('CS-USER-ERR', { message: 'url 不能为空：传官网公开 mp4 / webm 直链。' })
        if (!/^https?:\/\//iu.test(url)) {
          throwError('CS-USER-ERR', { message: `url 必须是 http/https 视频直链（收到 ${url.slice(0, 80)}）。` })
        }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const projectDir = registry.projectDir(projectId)
        // W5：同 URL 之前已成功下载过 ⇒ 直接复用（不重复发 4 分钟网络请求）。
        const cached = await lookupSiteVideo(projectDir, url)
        if (cached !== null) {
          const doc = await registry.readCanvas(projectId).catch(() => undefined)
          const nodeStillThere = doc === undefined || doc.nodes.some((entry) => entry.id === cached.nodeId)
          if (nodeStillThere) {
            const dims = cached.width !== undefined && cached.height !== undefined
              ? `${String(cached.width)}×${String(cached.height)}`
              : '尺寸未测'
            const text = [
              `♻️ 复用已下载的官网视频节点（同 URL 之前已成功下载，未重新下载）：${cached.title}`,
              `节点：\`${cached.nodeId}\`（@ref[${cached.title}] 或 @ref[${cached.nodeId}] 可引用）`,
              `本地路径：${cached.localPath}（${(cached.bytes / 1024 / 1024).toFixed(2)}MB · ${cached.durationSec.toFixed(2)}s · ${dims}）`,
              `同源 URL：${cached.assetUrl}`,
              '下一步：`web_attach_shot_asset({ shotId, nodeId: "' + cached.nodeId + '", videoMode: "copy" })`；'
                + '确需重新下载请换一个 URL（或先删除旧节点再调）。',
            ].join('\n')
            return {
              nodeId: cached.nodeId,
              localPath: cached.localPath,
              url: cached.assetUrl,
              bytes: cached.bytes,
              durationSec: cached.durationSec,
              ...(cached.width !== undefined ? { width: cached.width } : {}),
              ...(cached.height !== undefined ? { height: cached.height } : {}),
              text,
            }
          }
        }
        const res = await downloadExternalBytes(url, exec.signal, {
          maxBytes: SITE_VIDEO_MAX_BYTES,
          timeoutMs: SITE_VIDEO_TIMEOUT_MS,
          label: '站点视频下载',
        })
        const ext = detectSiteVideoExt(res.bytes)
        if (ext === null) {
          throwError('CS-USER-ERR', {
            message: '下载到的内容不是可识别的 MP4 / WebM 视频（魔数校验未过）—— 链接可能指向网页、图片或需登录。'
              + '网页用 site_probe / web_fetch，图片用 download_image；拿不到公开直链请用户上传视频。',
            detail: 'magic not site video',
          })
        }
        const saved = await saveLocalAssetBytes(registry, projectId, `site-video.${ext}`, res.bytes)
        const localPath = resolveAssetPathIn(registry.assetsDir(projectId), saved.assetFile)
        const probe = await probeMediaInfo(localPath, undefined, exec.signal)
        const box = probe.width !== undefined && probe.height !== undefined && probe.width > 0 && probe.height > 0
          ? frameSizeOf({ width: probe.width, height: probe.height })
          : { ...DEFAULT_NODE_SIZE }
        const existing = await registry.readCanvas(projectId).then((doc) => doc.nodes).catch(() => [])
        const placement = deriveNodePlacement(existing, [], box.width, box.height)
        const title = typeof a.title === 'string' && a.title.trim() !== ''
          ? a.title.trim()
          : (urlTail(res.finalUrl) || '官网视频')
        const node: StudioCanvasNode = {
          id: newAssetId(),
          kind: 'video',
          title,
          url: saved.url,
          x: placement.x,
          y: placement.y,
          width: box.width,
          height: box.height,
          createdAt: Date.now(),
          toolName: 'download_site_video',
          origin: 'agent',
          sourceIds: [],
          operationType: 'import',
          isReference: true,
          referenceRole: 'source',
        }
        await registry.appendCanvasNode(projectId, node)
        // W5：记下成功下载（同 URL 再次调用直接复用节点，不再赌 4 分钟超时）。
        await rememberSiteVideo(projectDir, {
          url,
          nodeId: node.id,
          localPath,
          assetUrl: saved.url,
          bytes: res.bytes.length,
          durationSec: probe.duration,
          ...(probe.width !== undefined ? { width: probe.width } : {}),
          ...(probe.height !== undefined ? { height: probe.height } : {}),
          title,
          cachedAt: Date.now(),
        }).catch(() => undefined)
        const dims = probe.width !== undefined && probe.height !== undefined ? `${String(probe.width)}×${String(probe.height)}` : '尺寸未测'
        const text = [
          `✅ 已下载官网视频并落画布参考节点：${title}`,
          `节点：\`${node.id}\`（@ref[${title}] 或 @ref[${node.id}] 可引用）`,
          `本地路径：${localPath}（${(res.bytes.length / 1024 / 1024).toFixed(2)}MB · ${probe.duration.toFixed(2)}s · ${dims}）`,
          `同源 URL：${saved.url}`,
          '下一步：`web_attach_shot_asset({ shotId, nodeId: "' + node.id + '", videoMode: "copy" })` → '
            + '页面 `<video src="./assets/…" muted playsinline preload="auto" data-wn-start="…" data-wn-end="…">`；'
            + '若需挑片段先 `video_contact_sheet({ nodeId: "' + node.id + '" })` 一次出拼贴图再 `read_image`。',
        ].join('\n')
        return {
          nodeId: node.id,
          localPath,
          url: saved.url,
          bytes: res.bytes.length,
          durationSec: probe.duration,
          ...(probe.width !== undefined ? { width: probe.width } : {}),
          ...(probe.height !== undefined ? { height: probe.height } : {}),
          text,
        }
      },
    }),
    defineTool({
      name: 'video_contact_sheet',
      description:
        '**一次生成视频选段拼贴图**（本地 ffmpeg，不花钱）：把项目里已有视频按全片均匀采样拼成一张图，'
        + '回执附「第 N 格 ≈ 第 X 秒」映射，模型只需 `read_image` 一次即可选定 `data-wn-start` / `data-wn-end`。'
        + '\n\n**什么时候用**：`download_site_video` 或用户上传的视频较长、不知道哪几秒适合入镜时调一次；'
        + '不要反复 `bash ffmpeg tile` + 多次 `read_image` 逐帧翻找。'
        + '\n\n**来源三选一**：`nodeId`（画布视频节点）/ `assetUrl`（同源资产 URL）/ `path`（项目内绝对路径）。'
        + '返回 `sheetPath` 与 `timeline`，拼贴图落在项目 `assets/contact-sheets/` 下（不进镜页资源目录）。',
      parameters: {
        nodeId: { type: 'string' as const, description: '来源①：画布视频节点 id（与 assetUrl / path 三选一）' },
        assetUrl: { type: 'string' as const, description: '来源②：同源 /canvas-studio/assets/<projectId>/<file>' },
        path: { type: 'string' as const, description: '来源③：项目目录内本地绝对路径' },
        fps: { type: 'number' as const, description: '可选：每秒采样帧数（缺省 1/3，即每 3 秒一格）' },
        cols: { type: 'number' as const, description: '可选：拼贴列数 1–8（缺省 4）' },
        rows: { type: 'number' as const, description: '可选：拼贴行数 1–8（缺省 4）' },
        width: { type: 'number' as const, description: '可选：单格宽 px 120–960（缺省 320）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            sheetPath: { type: 'string' as const },
            frameCount: { type: 'number' as const },
            timeline: {
              type: 'array' as const,
              items: {
                type: 'object' as const,
                additionalProperties: false,
                properties: {
                  index: { type: 'number' as const },
                  atSec: { type: 'number' as const },
                },
              },
            },
            text: { type: 'string' as const },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as Record<string, unknown>
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const projectDir = registry.projectDir(projectId)
        const nodeId = typeof a.nodeId === 'string' ? a.nodeId.trim() : ''
        const assetUrl = typeof a.assetUrl === 'string' ? a.assetUrl.trim() : ''
        const localInput = typeof a.path === 'string' ? a.path.trim() : ''
        const given = [nodeId, assetUrl, localInput].filter((entry) => entry !== '')
        if (given.length !== 1) {
          throwError('CS-USER-ERR', {
            message: `来源必须且只能给一个：nodeId / assetUrl / path（收到 ${String(given.length)} 个）。`,
          })
        }
        let sourcePath: string
        if (nodeId !== '') {
          const doc = await registry.readCanvas(projectId)
          const node = doc.nodes.find((entry) => entry.id === nodeId)
          if (node === undefined || typeof node.url !== 'string') {
            throwError('CS-USER-ERR', { message: `画布节点不存在或没有资产 URL：${nodeId}` })
          }
          const file = assetFileFromProjectUrl(node.url, projectId)
          if (file === null) throwError('CS-USER-ERR', { message: `节点 ${nodeId} 不是本项目托管资产。` })
          sourcePath = resolveAssetPathIn(registry.assetsDir(projectId), file)
        } else if (assetUrl !== '') {
          const file = assetFileFromProjectUrl(assetUrl, projectId)
          if (file === null) throwError('CS-USER-ERR', { message: `assetUrl 不是本项目资产地址：${assetUrl.slice(0, 100)}` })
          sourcePath = resolveAssetPathIn(registry.assetsDir(projectId), file)
        } else {
          sourcePath = assertPathInProject(projectDir, localInput)
        }
        const sheetDir = resolveAssetPathIn(registry.assetsDir(projectId), 'contact-sheets')
        await mkdir(sheetDir, { recursive: true })
        const sheetName = `sheet-${newAssetId()}.jpg`
        const sheetPath = resolveAssetPathIn(sheetDir, sheetName)
        const num = (key: string): number | undefined => typeof a[key] === 'number' && Number.isFinite(a[key])
          ? a[key] as number
          : undefined
        const opts: { fps?: number; cols?: number; rows?: number; width?: number } = {}
        const fps = num('fps'), cols = num('cols'), rows = num('rows'), width = num('width')
        if (fps !== undefined) opts.fps = fps
        if (cols !== undefined) opts.cols = cols
        if (rows !== undefined) opts.rows = rows
        if (width !== undefined) opts.width = width
        try {
          const plan = await makeVideoContactSheet(sourcePath, sheetPath, opts, exec.signal)
          const mapping = plan.timeline.map((t) => `第 ${String(t.index)} 格 ≈ ${t.atSec.toFixed(1)}s`).join('；')
          const text = [
            `✅ 视频选段拼贴图已生成：${sheetPath}（${String(plan.frameCount)} 格，${String(plan.cols)}×${String(plan.rows)}）`,
            `时间映射：${mapping}`,
            '下一步：`read_image({ file_path: "' + sheetPath + '" })` 看一次图，选定片段后写进镜页 '
              + '`data-wn-start` / `data-wn-end`；不要重复抽帧或多次 bash ffmpeg tile。',
          ].join('\n')
          return { sheetPath, frameCount: plan.frameCount, timeline: plan.timeline, text }
        } catch (err) {
          throwError('CS-USER-ERR', {
            message: `视频拼贴图生成失败：${err instanceof Error ? err.message : String(err)}`,
            detail: 'video contact sheet failed',
          })
        }
      },
    }),
  ]
}
