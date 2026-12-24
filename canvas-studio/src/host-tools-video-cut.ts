/**
 * `cut_video` 工具层（P5，2026-12-24）。
 *
 * 与 `host-tools-subtitle.ts` 同一分工：能力在 `video-cut.ts`，本层只做四件事 ——
 * 1. 从会话 cwd 解析项目；
 * 2. 把 `video` 引用（节点 id / @ref / 裸文件名 / lib:）解析成项目资产文件名；
 * 3. 调 `cutVideoSegment`（Host 侧本地 ffmpeg 重编码，不花积分）；
 * 4. 把产物落一张 `video` 节点（toolName=cut_video，血缘指向源视频，generationPrompt
 *    落 `{source, start, end}` 供编辑卡读回裁剪区间），并拼回执。
 *
 * 不接审批门：纯本地 ffmpeg、不调后端不产生生成额度（同 cut_audio / subtitle_burn）。
 */
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ProjectRegistry } from './projects.js'
import { throwError } from './error-system.js'
import { newAssetId } from './config.js'
import { deriveNodePlacement } from './canvas-placement.js'
import { DEFAULT_NODE_SIZE, frameSizeOf } from './canvas-aspect.js'
import { assetKeyFromUrl } from './generate.js'
import { findNodeByRef, parseRefTokens } from './reference-token.js'
import { isAssetFileName } from './asset-path.js'
import { classifyFile } from './media-extension.js'
import {
  AssetLibrary, libraryIdOfHandle, materializeLibraryMedia,
} from './asset-library.js'
import type { StudioCanvasNode } from './contracts/canvas.js'
import { cutVideoSegment, type CutVideoResult } from './video-cut.js'

export interface VideoCutToolDeps {
  readonly registry: ProjectRegistry
  readonly resolveProjectId: (registry: ProjectRegistry, cwd: string | undefined) => Promise<string>
  readonly library: AssetLibrary
}

/** 输出 schema（additionalProperties:false 下所有字段必须声明，否则回执被丢弃）。 */
const cutVideoResultSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    url: { type: 'string' as const, description: '裁剪后片段的同源托管 URL' },
    nodeId: { type: 'string' as const, description: '新落的画布视频节点 id（可作 compose_video 的 clipIds，或继续裁剪 / 烧字幕 / @ref 引用）' },
    duration: { type: 'number' as const, description: '片段真实时长（秒）' },
    start: { type: 'number' as const, description: '实际生效的起点（秒，含）' },
    end: { type: 'number' as const, description: '实际生效的终点（秒，不含；超源长时已被截到末尾）' },
    width: { type: 'number' as const, description: '片段分辨率宽（像素）' },
    height: { type: 'number' as const, description: '片段分辨率高（像素）' },
    warnings: { type: 'array' as const, items: { type: 'string' as const }, description: '提示，非空时必须告知用户' },
  },
}

function renderCutVideoResult(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as { url?: string; nodeId?: string; duration?: number; start?: number; end?: number; warnings?: string[] } | null | undefined
  const lines = [
    `视频已裁剪：成片节点 id=${v?.nodeId ?? '?'}，区间 ${typeof v?.start === 'number' ? v.start.toFixed(1) : '?'}–${typeof v?.end === 'number' ? v.end.toFixed(1) : '?'}s，时长 ${typeof v?.duration === 'number' ? v.duration.toFixed(2) : '?'}s。`,
    '这是本地 ffmpeg 重编码（不调用视频生成模型、不花积分）：画面与音轨都来自源视频，只保留所选区间。',
    '源视频节点保留，新片段是一张新节点（血缘指向源视频），可继续裁剪 / 烧字幕 / 作 compose_video 的 clipIds。',
    ...(v?.warnings ?? []).map((note) => `⚠️ ${note}`),
  ]
  return [{ type: 'text', text: lines.join('\n') }]
}

/**
 * 把 `video` 引用解析成项目资产文件名（与 subtitle_burn 同一套分工）：
 * - `lib:<id>` → 物化资产库的视频媒体进当前项目；
 * - 裸文件名（`clip.mp4`）→ 直接当 assets/ 下的文件（不产生血缘）；
 * - 节点 id / `@ref[标题]` → 画布节点，校验本地 URL 后取资产名（产生血缘）。
 */
async function resolveVideoSource(
  nodes: readonly StudioCanvasNode[],
  projectId: string,
  value: string,
  library: AssetLibrary,
  registry: ProjectRegistry,
): Promise<{ file: string; source: StudioCanvasNode | undefined }> {
  const refTokens = parseRefTokens(value)
  if (refTokens.length > 1) {
    throwError('CS-USER-ERR', {
      message: `video 只接受一个引用，收到 ${String(refTokens.length)} 个：${refTokens.join('、')}。请只保留要裁剪的那一条视频。`,
      detail: `ambiguous video refs: ${refTokens.join(',')}`,
    })
  }
  const token = (refTokens[0] ?? value).trim()
  if (token === '') {
    throwError('CS-USER-ERR', { message: 'video 不能为空：请传画布视频节点的 id、@ref[显示名]，或项目本地视频文件名', detail: 'empty video ref' })
  }
  const libId = libraryIdOfHandle(token)
  if (libId !== undefined) {
    const asset = await library.require(libId)
    const media = asset.media.find((entry) => entry.kind === 'video')
    if (media === undefined) {
      throwError('CS-USER-ERR', {
        message: `资产库资产「${asset.name}」没有视频媒体，无法裁剪；要裁的素材需先补上传视频`,
        detail: `library asset has no video media: ${asset.id}`,
      })
    }
    const { file } = await materializeLibraryMedia(library, registry, projectId, asset.id, media)
    return { file, source: undefined }
  }
  // 带媒体扩展名的裸文件名优先当文件（与 cut_audio / subtitle_burn 同口径）。
  const bareFileName = refTokens.length === 0 && isAssetFileName(token) && classifyFile(token) !== null
  if (bareFileName) return { file: token, source: undefined }
  const node = findNodeByRef(nodes, token)
  if (node === undefined) {
    if (!isAssetFileName(token) || classifyFile(token) !== 'video') {
      throwError('CS-USER-ERR', {
        message: `画布上没有可引用的节点「${token}」，它也不是项目本地视频文件名；请传节点 id 本身（不要加 .mp4 / local: / assets/ 前缀）、@ref[节点标题]，或 assets/ 下的纯文件名（如 <nodeId>.mp4）`,
        detail: `no node for ref and not a cuttable plain video name: ${token}`,
      })
    }
    return { file: token, source: undefined }
  }
  if (node.kind !== 'video') {
    throwError('CS-USER-ERR', {
      message: `节点「${node.title}」不是视频（kind=${node.kind}），cut_video 只能裁视频节点；音频请用 cut_audio`,
      detail: `node ${node.id} kind=${node.kind}`,
    })
  }
  if (node.url === undefined) {
    throwError('CS-USER-ERR', { message: `节点「${node.title}」还没有媒体文件（可能尚未生成完成），无法裁剪`, detail: `node ${node.id} has no url` })
  }
  const key = assetKeyFromUrl(node.url)
  if (key === null || !key.startsWith(`${projectId}/`)) {
    throwError('CS-USER-ERR', { message: `节点「${node.title}」的文件不是本项目本地资产，无法裁剪；请改用本地上传/生成的视频节点`, detail: `non-local url on node ${node.id}` })
  }
  return { file: key.slice(projectId.length + 1), source: node }
}

/** 秒值展示（1 位小数，标题用）。 */
function secondsLabel(value: number): string {
  return value.toFixed(1)
}

export function defineVideoCutTools(deps: VideoCutToolDeps) {
  const { registry, resolveProjectId, library } = deps
  return [
    defineTool({
      name: 'cut_video',
      description:
        '裁切视频片段（**Host 侧本地 ffmpeg 重编码，不调后端、不占生成额度、不花积分**）。'
        + '把一段视频从 start 裁到 end，产物写成**新的视频节点**落到画布（血缘指向源视频），可继续裁剪 / 烧字幕 / 作 compose_video 的 clipIds。'
        + '⚠️ **用户明确说「把这段视频裁成 3 秒 / 只要 2 到 5 秒 / 掐头去尾 / 剪一段出来」时用本工具**，不要再自己拼 ffmpeg 命令、也不要再走 attach_canvas_asset 手工登记。'
        + 'video 传画布视频节点的 **id 本身**（不要加 `.mp4` / `local:` / `assets/` 前缀）、@ref[显示名]，或项目本地视频文件名（如 `<nodeId>.mp4`）；start/end 单位秒，区间左闭右开（0 ≤ start < end）。'
        + '源视频总长可探测时：start 越界直接报错并给出可用区间；end 超长**自动截到末尾**并在 warnings 里说明（不打断调用）。'
        + '只裁视频（音频请用 cut_audio）；重复裁剪互不影响：每次都落一张新卡，源节点保留。',
      parameters: {
        video: { type: 'string' as const, required: true, description: '要裁的视频：画布视频节点 id 本身（首选；裸 id 直接传，不要加 .mp4 / local: / assets/ 前缀）、@ref[显示名]，或项目本地视频文件名（如 <nodeId>.mp4）' },
        start: { type: 'number' as const, required: true, description: '起点（秒，含）' },
        end: { type: 'number' as const, required: true, description: '终点（秒，不含）。超过源视频总长时自动截到末尾并给出 warnings' },
      },
      output: { schema: cutVideoResultSchema, render: renderCutVideoResult },
      async execute(args, exec) {
        const a = args as { video: string; start: number; end: number }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const document = await registry.readCanvas(projectId)
        const { file, source } = await resolveVideoSource(document.nodes, projectId, a.video, library, registry)
        const result: CutVideoResult = await cutVideoSegment(registry, projectId, { file, start: a.start, end: a.end }, exec.signal)
        const sourceIds = source !== undefined ? [source.id] : []
        const size = result.width !== undefined && result.height !== undefined && result.width > 0 && result.height > 0
          ? frameSizeOf({ width: result.width, height: result.height })
          : { ...DEFAULT_NODE_SIZE }
        const placement = deriveNodePlacement(document.nodes, sourceIds, size.width, size.height)
        const node: StudioCanvasNode = {
          id: newAssetId(),
          kind: 'video',
          url: result.url,
          x: placement.x,
          y: placement.y,
          width: size.width,
          height: size.height,
          createdAt: Date.now(),
          title: `${source?.title ?? '视频'} · 裁剪 ${secondsLabel(result.start)}–${secondsLabel(result.end)}s`,
          duration: result.duration,
          ...(result.width !== undefined ? { mediaWidth: result.width } : {}),
          ...(result.height !== undefined ? { mediaHeight: result.height } : {}),
          toolName: 'cut_video',
          origin: 'agent',
          sourceIds,
          // P5：裁剪区间与源视频落盘（编辑卡的裁剪卡按它回显起止点；不进 REPLAYABLE_TOOLS）。
          generationPrompt: JSON.stringify({
            source: source?.id ?? file,
            start: result.start,
            end: result.end,
          }),
        }
        await registry.appendCanvasNode(projectId, node)
        return {
          url: result.url,
          nodeId: node.id,
          duration: result.duration,
          start: result.start,
          end: result.end,
          ...(result.width !== undefined ? { width: result.width } : {}),
          ...(result.height !== undefined ? { height: result.height } : {}),
          ...(result.warnings !== undefined && result.warnings.length > 0 ? { warnings: [...result.warnings] } : {}),
        }
      },
    }),
  ]
}
