/**
 * web-native 媒体素材工具（2026-12-16 · R3 `download_image` + R4 `web_attach_shot_asset`）。
 *
 * ## 为什么单独一个模块
 *
 * `host-tools-web-native.ts` 已 1.2k 行、`host-tools.ts` 在行数棘轮下只减不增；
 * 按既有惯例（`host-tools-remake.ts` / `host-tools-artifact.ts`）外置，工厂注入
 * registry 与项目解析，主文件只留一行 spread。
 *
 * ## 两个工具的分工
 *
 * - `download_image`：外链图片 → SSRF 护栏下载 → 魔数校验 → 项目资产落盘 → 画布参考节点；
 * - `web_attach_shot_asset`：项目里已有素材（画布节点 / 同源资产 URL / 项目内本地路径）→
 *   复制 / 派生进 `web-native/<shotId>/assets/` → 返回页面可用的相对引用。
 *
 * 判据与 IO 在 `web-native/attach-asset.ts`，本文件只做参数收窄与回执文案。
 */
import { basename } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ProjectRegistry } from './projects.js'
import { throwError } from './error-system.js'
import { renderTextResult } from './tool-result-text.js'
import { saveLocalAssetBytes, downloadExternalImageBytes } from './generate.js'
import { newAssetId } from './config.js'
import { deriveNodePlacement } from './canvas-placement.js'
import { DEFAULT_NODE_SIZE, frameSizeOf } from './canvas-aspect.js'
import { resolveAssetPathIn } from './asset-path.js'
import { probeMediaInfo } from './ffmpeg-run.js'
import type { StudioCanvasNode } from './contracts/canvas.js'
import { assertShotIdInStoryboard } from './host-tools-web-native.js'
import {
  attachShotAsset,
  assetFileFromProjectUrl,
  assertPathInProject,
  type ShotAssetVideoMode,
} from './web-native/attach-asset.js'

export interface WebMediaToolsDeps {
  registry: ProjectRegistry
  resolveProjectId(registry: ProjectRegistry, cwd: string | undefined): Promise<string>
}

/** 魔数 → 扩展名（只认图片五种；svg / 未知内容一律拒收，防把 HTML/脚本当图落盘）。 */
export function detectImageExt(bytes: Uint8Array): 'png' | 'jpg' | 'webp' | 'gif' | 'bmp' | null {
  if (bytes.length < 12) return null
  const ascii = (from: number, to: number): string => Buffer.from(bytes.subarray(from, to)).toString('latin1')
  if (bytes[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (ascii(0, 4) === 'GIF8') return 'gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp'
  if (ascii(0, 2) === 'BM') return 'bmp'
  return null
}

export function defineWebMediaTools(deps: WebMediaToolsDeps): ReturnType<typeof defineTool>[] {
  const { registry, resolveProjectId } = deps
  return [
    defineTool({
      name: 'download_image',
      description:
        '把**外部图片链接**（http/https）下载进项目：SSRF 护栏（拒环回 / 私网 / 链路本地 / 云元数据）→ 32MB / 4min 上限 → '
        + '魔数校验（只收 png / jpg / webp / gif / bmp；svg 与未知内容拒收）→ 落项目资产目录 → 建**画布图片参考节点**（进素材托盘 / `@ref` 可用 / 故事板 §07 可登记）。'
        + '\n\n**什么时候用**：用户发来图片链接（文物照片 / 地图 / 参考图）或 `web_search` 拿到图片链接，要让画面用它 —— 先下载成本地资产，'
        + '再用 `web_attach_shot_asset` 搬进镜页，或 `@ref[节点标题]` / `@ref[节点 id]` 作生成参考。'
        + '\n\n**返回**：`nodeId`（画布节点 id）、`localPath`（绝对路径）、`url`（同源托管地址）、尺寸与字节。'
        + '不花钱、不依赖 Drama 后端；要 Drama `asset_id` 做生成输入时再对节点调 `upload_image`。'
        + '\n\n**边界**：只下图片，不抓视频页（视频页用 `download_video`）也不抓网页 HTML（`web_fetch` 取资料，文字写进 HTML）。',
      parameters: {
        url: { type: 'string' as const, required: true, description: '外部图片链接（http/https；直链图片文件，不是网页地址）' },
        title: { type: 'string' as const, description: '可选：画布节点显示名（缺省用链接末段文件名）；`@ref[标题]` 依赖它，标题太泛时优先用节点 id 引用' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            nodeId: { type: 'string' as const, description: '新建画布参考节点 id（`@ref[节点 id]` 可直接引用）' },
            localPath: { type: 'string' as const, description: '落盘绝对路径（`<项目>/assets/<assetId>.<ext>`）' },
            url: { type: 'string' as const, description: '同源资产 URL（`/canvas-studio/assets/<projectId>/<file>`）' },
            bytes: { type: 'number' as const, description: '图片字节数' },
            width: { type: 'number' as const, description: '像素宽（ffmpeg 实测；测不到不返回）' },
            height: { type: 'number' as const, description: '像素高' },
            text: { type: 'string' as const, description: '回执：节点 / 路径 / 尺寸 + 下一步' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { url?: unknown; title?: unknown }
        const url = typeof a.url === 'string' ? a.url.trim() : ''
        if (url === '') throwError('CS-USER-ERR', { message: 'url 不能为空：传外部图片链接（http/https 直链）。' })
        if (!/^https?:\/\//iu.test(url)) {
          throwError('CS-USER-ERR', {
            message: `url 必须是 http/https 外部链接（收到 ${url.slice(0, 80)}）。同源资产直接 @ref 节点或用 web_attach_shot_asset。`,
            detail: 'invalid image url protocol',
          })
        }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const bytes = await downloadExternalImageBytes(url, exec.signal)
        const ext = detectImageExt(bytes)
        if (ext === null) {
          throwError('CS-USER-ERR', {
            message: `下载到的内容不是可识别的图片（只收 png / jpg / webp / gif / bmp，魔数校验未过）—— 链接可能指向网页 / SVG / 视频；网页用 web_fetch 取文字，视频用 download_video。`,
            detail: 'magic not image',
          })
        }
        const saved = await saveLocalAssetBytes(registry, projectId, `download.${ext}`, bytes)
        const localPath = resolveAssetPathIn(registry.assetsDir(projectId), saved.assetFile)
        const probe = await probeMediaInfo(localPath, undefined, exec.signal)
        const width = probe.width
        const height = probe.height
        const box = width !== undefined && height !== undefined && width > 0 && height > 0
          ? frameSizeOf({ width, height })
          : { ...DEFAULT_NODE_SIZE }
        const existing = await registry.readCanvas(projectId).then((doc) => doc.nodes).catch(() => [])
        const placement = deriveNodePlacement(existing, [], box.width, box.height)
        const tail = (() => {
          try {
            return decodeURIComponent(url.split(/[?#]/u)[0]?.split('/').pop() ?? '')
          } catch {
            return url.split(/[?#]/u)[0]?.split('/').pop() ?? '外部图片'
          }
        })()
        const title = typeof a.title === 'string' && a.title.trim() !== ''
          ? a.title.trim()
          : (tail !== '' ? tail : '外部参考图')
        const node: StudioCanvasNode = {
          id: newAssetId(),
          kind: 'image',
          title,
          url: saved.url,
          x: placement.x,
          y: placement.y,
          width: box.width,
          height: box.height,
          createdAt: Date.now(),
          toolName: 'download_image',
          origin: 'agent',
          sourceIds: [],
          operationType: 'import',
          isReference: true,
          referenceRole: 'image',
        }
        await registry.appendCanvasNode(projectId, node)
        const size = width !== undefined && height !== undefined ? `${String(width)}×${String(height)}` : '尺寸未测'
        return {
          nodeId: node.id,
          localPath,
          url: saved.url,
          bytes: bytes.length,
          ...(width !== undefined ? { width } : {}),
          ...(height !== undefined ? { height } : {}),
          text: [
            `✅ 已下载图片并落画布参考节点：${title}`,
            `节点：\`${node.id}\`（@ref[${title}] 或 @ref[${node.id}] 可引用）`,
            `本地路径：${localPath}（${(bytes.length / 1024).toFixed(1)}KB · ${size}）`,
            `同源 URL：${saved.url}`,
            '下一步：要嵌进 web-native 镜页 → `web_attach_shot_asset({ shotId, nodeId: "' + node.id + '" })` 取相对引用；'
              + '要做生成参考 → 直接 `@ref` 节点或 `upload_image(url)` 拿后端句柄。',
          ].join('\n'),
        }
      },
    }),
    defineTool({
      name: 'web_attach_shot_asset',
      description:
        '**把项目里的素材搬进 web-native 镜目录**（`web-native/<shotId>/assets/`），返回页面可直接写进 `src` 的相对引用（如 `./assets/xxx.png`）—— '
        + '免预算交付物、不用 bash `cp`、不手算相对路径。'
        + '\n\n**来源三选一**：`nodeId`（画布节点 id：生成产物 / `download_image` / `attach_canvas_asset` 的节点）、'
        + '`assetUrl`（同源 `/canvas-studio/assets/<projectId>/<file>`）、`path`（项目目录内的本地绝对路径）。'
        + '外部 http(s) 链接会被拒 —— 先用 `download_image` 落成本地资产。'
        + '\n\n**图片**：原样复制（png/jpg/webp/gif/bmp）。页面写 `<img src="./assets/…">` 或 CSS `url(...)`。'
        + '\n**视频**（`videoMode`）：'
        + '`copy`（缺省）用 ffmpeg `-c copy -an` **去音轨**复制，页面 `<video src="./assets/…" muted playsinline preload="auto">`（逐帧渲染会对 video 做 currentTime seek；必须带 muted，WN-09 缺 muted 判 error）；'
        + '`poster`（+`atSec`）抽一帧 PNG 当静态图（零风险，配 CSS 动画）；'
        + '`frames`（+`frameFps` / `maxFrames` / `width`）导出帧序列 `f_0001.jpg…`，页面用 `steps()` 或 `<img>` 序列播放（只适合几秒短片段，且不支持 `atSec`；整片动态请用 `copy` + 页面 `data-wn-start`/`data-wn-end` 截片段）。'
        + '\n\n**音频不入镜页**（WN-09：页面发声进不了成片）—— 旁白走 `tts_narration` + `web_render_timeline({ narrations })`，BGM 走 `bgmPath`。'
        + '\n\n**缓存**：镜目录 `assets/**` 已纳入 `web_render_shot` 指纹与 `web_render_timeline` 复用判据 —— 换素材后自动重渲该镜。',
      parameters: {
        shotId: { type: 'string' as const, required: true, description: '镜 id（与已落地故事板 shots[].id 逐字一致）' },
        nodeId: { type: 'string' as const, description: '来源①：画布节点 id（与 assetUrl / path 三选一）' },
        assetUrl: { type: 'string' as const, description: '来源②：同源托管 URL（`/canvas-studio/assets/<projectId>/<file>`，仅当前项目）' },
        path: { type: 'string' as const, description: '来源③：项目目录内的本地绝对路径（项目外路径拒收）' },
        name: { type: 'string' as const, description: '可选：落进 `assets/` 后的文件名（`[A-Za-z0-9._-]{1,96}`；扩展名须与源一致或省略自动补；缺省沿用源名）' },
        videoMode: { type: 'string' as const, description: '可选（视频）：`copy`（缺省，去音轨复制）/ `poster`（抽一帧静态图）/ `frames`（帧序列）' },
        atSec: { type: 'number' as const, description: '可选（仅 poster 有效）：抽帧时刻秒（缺省 0）；frames 模式传 atSec 会拒收' },
        frameFps: { type: 'number' as const, description: '可选（frames）：采样帧率（缺省 12）' },
        maxFrames: { type: 'number' as const, description: '可选（frames）：最多帧数（缺省 300；超限拒收，不静默截断）' },
        width: { type: 'number' as const, description: '可选（poster / frames / image 复用尺寸注释）：输出宽度 px（等比缩放；缺省原尺寸）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            relativePath: { type: 'string' as const, description: '页面可直接引用的相对引用（如 `./assets/xxx.png`）' },
            absolutePath: { type: 'string' as const, description: '落盘绝对路径' },
            kind: { type: 'string' as const, description: 'image / video' },
            mode: { type: 'string' as const, description: 'image / copy / poster / frames' },
            bytes: { type: 'number' as const, description: '落盘字节数（frames 为全部帧合计）' },
            frameCount: { type: 'number' as const, description: 'frames 模式帧数' },
            framePattern: { type: 'string' as const, description: 'frames 模式命名模板（如 `./assets/xxx/f_%04d.jpg`，编号从 1 起）' },
            text: { type: 'string' as const, description: '回执：相对引用 + 用法 + 下一步' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as Record<string, unknown>
        const shotId = typeof a.shotId === 'string' ? a.shotId.trim() : ''
        if (shotId === '') throwError('CS-WEB-004', { detail: 'web_attach_shot_asset 缺 shotId' })
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const projectDir = registry.projectDir(projectId)
        await assertShotIdInStoryboard(deps, projectId, shotId)
        const nodeId = typeof a.nodeId === 'string' ? a.nodeId.trim() : ''
        const assetUrl = typeof a.assetUrl === 'string' ? a.assetUrl.trim() : ''
        const localInput = typeof a.path === 'string' ? a.path.trim() : ''
        const given = [nodeId, assetUrl, localInput].filter((entry) => entry !== '')
        if (given.length === 0) {
          throwError('CS-WEB-004', {
            detail: '必须给来源三选一：nodeId（画布节点 id）/ assetUrl（同源 /canvas-studio/assets/...）/ path（项目目录内本地绝对路径）',
          })
        }
        if (given.length > 1) {
          throwError('CS-WEB-004', {
            detail: `nodeId / assetUrl / path 只能给一个（收到 ${String(given.length)} 个）—— 不确定就用画布节点 id`,
          })
        }
        let sourcePath: string
        let sourceLabel: string
        if (nodeId !== '') {
          const doc = await registry.readCanvas(projectId)
          const node = doc.nodes.find((entry) => entry.id === nodeId)
          if (node === undefined) {
            throwError('CS-WEB-004', {
              detail: `画布节点不存在：${nodeId} —— 用 list_references / 画布节点 id 核对；外链图片先 download_image 落节点。`,
            })
          }
          if (typeof node.url !== 'string' || node.url.trim() === '') {
            throwError('CS-WEB-004', { detail: `节点 \`${nodeId}\` 没有本地资产 URL（可能是便签/文本节点），不能当镜页素材。` })
          }
          const file = assetFileFromProjectUrl(node.url, projectId)
          if (file === null) {
            throwError('CS-WEB-004', {
              detail: `节点 \`${nodeId}\` 的 url 不是本项目托管资产（${node.url.slice(0, 100)}）—— 外链先用 download_image 下载。`,
            })
          }
          sourcePath = resolveAssetPathIn(registry.assetsDir(projectId), file)
          sourceLabel = typeof node.title === 'string' && node.title.trim() !== '' ? node.title.trim() : file
        } else if (assetUrl !== '') {
          if (/^https?:\/\//iu.test(assetUrl)) {
            throwError('CS-WEB-004', {
              detail: 'assetUrl 只收同源 `/canvas-studio/assets/<projectId>/<file>` 路径（不是 http(s) 外链）—— 外链图片先调 download_image。',
            })
          }
          const file = assetFileFromProjectUrl(assetUrl, projectId)
          if (file === null) {
            throwError('CS-WEB-004', {
              detail: `assetUrl 不是本项目资产地址：${assetUrl.slice(0, 100)}（应为 /canvas-studio/assets/${projectId}/<file>）`,
            })
          }
          sourcePath = resolveAssetPathIn(registry.assetsDir(projectId), file)
          sourceLabel = file
        } else {
          if (/^https?:\/\//iu.test(localInput)) {
            throwError('CS-WEB-004', { detail: 'path 只收本地绝对路径；外链图片先调 download_image 落盘再传 nodeId。' })
          }
          sourcePath = assertPathInProject(projectDir, localInput)
          sourceLabel = basename(sourcePath)
        }
        const videoModeRaw = typeof a.videoMode === 'string' ? a.videoMode.trim() : ''
        if (videoModeRaw !== '' && videoModeRaw !== 'copy' && videoModeRaw !== 'poster' && videoModeRaw !== 'frames') {
          throwError('CS-WEB-004', { detail: `videoMode 只支持 copy / poster / frames（收到 ${videoModeRaw}）` })
        }
        const outcome = await attachShotAsset({
          projectDir,
          projectId,
          shotId,
          sourcePath,
          sourceLabel,
          ...(typeof a.name === 'string' && a.name.trim() !== '' ? { name: a.name.trim() } : {}),
          ...(videoModeRaw === '' ? {} : { videoMode: videoModeRaw as ShotAssetVideoMode }),
          ...(typeof a.atSec === 'number' ? { atSec: a.atSec } : {}),
          ...(typeof a.frameFps === 'number' ? { frameFps: a.frameFps } : {}),
          ...(typeof a.maxFrames === 'number' ? { maxFrames: a.maxFrames } : {}),
          ...(typeof a.width === 'number' ? { width: a.width } : {}),
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
        })
        const dims = outcome.width !== undefined && outcome.height !== undefined ? ` · ${String(outcome.width)}×${String(outcome.height)}` : ''
        const frames = outcome.frameCount !== undefined ? ` · ${String(outcome.frameCount)} 帧` : ''
        const lines = [
          `✅ 素材已落镜目录：\`${outcome.relativePath}\`（${outcome.kind} / ${outcome.mode} · ${(outcome.bytes / 1024).toFixed(1)}KB${dims}${frames}）`,
          `绝对路径：\`${outcome.absolutePath}\``,
          outcome.note,
          '下一步：把引用写进这一镜的 HTML 后 `web_write_shot_html({ shotId: "' + shotId + '", html, dataJson })`（WN-04 核对本地资产齐全）→ 三帧预览 → `web_render_shot`。',
        ]
        return {
          relativePath: outcome.relativePath,
          absolutePath: outcome.absolutePath,
          kind: outcome.kind,
          mode: outcome.mode,
          bytes: outcome.bytes,
          ...(outcome.frameCount === undefined ? {} : { frameCount: outcome.frameCount }),
          ...(outcome.framePattern === undefined ? {} : { framePattern: outcome.framePattern }),
          text: lines.join('\n'),
        }
      },
    }),
  ]
}
