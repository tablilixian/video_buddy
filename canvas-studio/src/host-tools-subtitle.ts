/**
 * `subtitle_burn` 工具层（从占位转正）。
 *
 * 为什么单独一个模块：host-tools.ts 已 5.4k 行顶着行数棘轮，新工具按既有惯例外置
 * （defineWebNativeTools / defineAudioTools 同款），主文件只留一行接线。
 *
 * 这一层只做四件事（判据全在 subtitle-burn.ts / reference-resolve.ts，不在此另写一份）：
 * 1. 从会话 cwd 解析项目；
 * 2. 把 `video` 引用（节点 id / @ref / 裸文件名 / lib:）解析成项目资产文件名；
 * 3. 调 `burnSubtitles`；
 * 4. 把产物落一张 `video` 节点（toolName=subtitle_burn，血缘指向源视频），并拼回执。
 *
 * 不接审批门：纯本地 ffmpeg、不调后端不产生生成额度，拦它只会逼模型绕路（同 cut_audio）。
 */
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ProjectRegistry } from './projects.js'
import { throwError } from './error-system.js'
import { newAssetId } from './config.js'
import { deriveNodePlacement } from './canvas-placement.js'
import { DEFAULT_NODE_SIZE } from './canvas-aspect.js'
import { assetKeyFromUrl } from './generate.js'
import { findNodeByRef, parseRefTokens } from './reference-token.js'
import { isAssetFileName } from './asset-path.js'
import { classifyFile } from './media-extension.js'
import {
  AssetLibrary, libraryIdOfHandle, materializeLibraryMedia,
} from './asset-library.js'
import type { StudioCanvasNode } from './contracts/canvas.js'
import { burnSubtitles, type SubtitleBurnResult, type SubtitleCue } from './subtitle-burn.js'

export interface SubtitleToolDeps {
  readonly registry: ProjectRegistry
  readonly resolveProjectId: (registry: ProjectRegistry, cwd: string | undefined) => Promise<string>
  readonly library: AssetLibrary
}

/** 输出 schema（additionalProperties:false 下所有字段必须声明，否则回执被丢弃）。 */
const subtitleBurnResultSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    url: { type: 'string' as const, description: '烧字幕后成片的同源托管 URL' },
    nodeId: { type: 'string' as const, description: '新落的画布视频节点 id（可作 compose_video 的 clipIds，或用 @ref[标题] 继续引用）' },
    duration: { type: 'number' as const, description: '成片真实时长（秒）' },
    cueCount: { type: 'integer' as const, description: '烧录的字幕行数（中英双行各算一行）' },
    warnings: { type: 'array' as const, items: { type: 'string' as const }, description: '提示，非空时必须告知用户' },
  },
}

function renderSubtitleBurnResult(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as { url?: string; nodeId?: string; duration?: number; cueCount?: number; warnings?: string[] } | null | undefined
  const lines = [
    `字幕已硬烧进画面：成片节点 id=${v?.nodeId ?? '?'}，${v?.cueCount ?? 0} 行字幕，时长 ${typeof v?.duration === 'number' ? v.duration.toFixed(2) : '?'}s。`,
    '这是本地 ffmpeg 烧录（不调用视频生成模型）：画面内容、声音与原视频一致，只有字幕被写进像素。',
    ...(v?.warnings ?? []).map((note) => `⚠️ ${note}`),
  ]
  return [{ type: 'text', text: lines.join('\n') }]
}

/**
 * 把 `video` 引用解析成项目资产文件名（与 cut_audio 同一套分工）：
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
  // CR-031 单值歧义纪律：video 只接受一个来源。之前多写 @ref 会静默取第一个，
  // 用户以为烧的是另一条视频 —— 这类错不能靠"尽量理解"，必须当场拒收。
  if (refTokens.length > 1) {
    throwError('CS-USER-ERR', {
      message: `video 只接受一个引用，收到 ${String(refTokens.length)} 个：${refTokens.join('、')}。请只保留要烧字幕的那一条视频。`,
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
        message: `资产库资产「${asset.name}」没有视频媒体，无法烧字幕；要烧的素材需先补上传视频`,
        detail: `library asset has no video media: ${asset.id}`,
      })
    }
    const { file } = await materializeLibraryMedia(library, registry, projectId, asset.id, media)
    return { file, source: undefined }
  }
  // CV-529：**带媒体扩展名的裸文件名优先当文件**（与 cut_audio 的 CV-376 同一分工）。
  // 旧实现只判 `isAssetFileName` 就跳过节点查找 —— 裸节点 id（uuid）形状也过 `isAssetFileName`，
  // 会被当文件名送进 `resolveSourcePath`，`classifyFile` 判 null 后报「字幕只能烧进视频
  // （未知类型：… 不在可烧范围）」（2026-12-16 真机用例 1 连撞两次，模型只好改传资产文件名）。
  const bareFileName = refTokens.length === 0 && isAssetFileName(token) && classifyFile(token) !== null
  if (bareFileName) return { file: token, source: undefined }
  const node = findNodeByRef(nodes, token)
  if (node === undefined) {
    if (!isAssetFileName(token) || classifyFile(token) !== 'video') {
      throwError('CS-USER-ERR', {
        message: `画布上没有可引用的节点「${token}」，它也不是项目本地视频文件名；请传节点 id 本身（不要加 .mp4 / local: / assets/ 前缀）、@ref[节点标题]，或 assets/ 下的纯文件名（如 <nodeId>.mp4）`,
        detail: `no node for ref and not a burnable plain video name: ${token}`,
      })
    }
    return { file: token, source: undefined }
  }
  if (node.url === undefined) {
    throwError('CS-USER-ERR', { message: `节点「${node.title}」还没有媒体文件（可能尚未生成完成），无法烧字幕`, detail: `node ${node.id} has no url` })
  }
  const key = assetKeyFromUrl(node.url)
  if (key === null || !key.startsWith(`${projectId}/`)) {
    throwError('CS-USER-ERR', { message: `节点「${node.title}」的文件不是本项目本地资产，无法烧字幕；请改用本地上传/生成的视频节点`, detail: `non-local url on node ${node.id}` })
  }
  return { file: key.slice(projectId.length + 1), source: node }
}

export function defineSubtitleTools(deps: SubtitleToolDeps) {
  const { registry, resolveProjectId, library } = deps
  return [
    defineTool({
      name: 'subtitle_burn',
      description:
        '把结构化字幕**硬烧进一段已有视频的画面**（Host 侧本地 ffmpeg + libass，不调后端、不占生成额度、不调用视频生成模型）。'
        + '⚠️ **用户明确要「字幕 / 烧字幕 / 中英双字幕 / 硬字幕」时用本工具**，不要再自己拼 ffmpeg 命令、也不要去找 ffmpeg 路径 —— 路径与调用都封装在这里。'
        + '**只动画面**：原视频的画面内容与音轨原样保留，字幕被写进像素（成片不可关闭字幕）。'
        + 'video 传画布视频节点 id / @ref[显示名] / 项目本地视频文件名；cues 是字幕数组，每项 {start,end,en?,zh?}（秒），en/zh 至少给一个，两个都给就是中英双字幕。'
        + '默认样式复刻实测中英成片：英文白 34px 在上、中文米黄 27px 在下、PingFang SC + 黑描边；横竖屏自动等比适配。'
        + '字幕时间必须自己给准（start < end、单位秒、从 0 起算）—— 本工具不做语音识别，需要自动对时间轴请先用 asr2txt。'
        + '产物落成一张新的 video 节点（血缘指向源视频），可继续作 compose_video 的 clipIds 或 @ref 引用。',
      parameters: {
        video: { type: 'string' as const, required: true, description: '要烧字幕的视频：画布视频节点 id / @ref[显示名]（首选，产生血缘），或项目本地视频文件名' },
        cues: {
          type: 'array' as const,
          required: true,
          description: '字幕数组（按时间顺序）。每项 {start,end,en?,zh?}：start/end 为秒（0 起算、start < end），en 英文字幕、zh 中文字幕，至少给一个；两个都给 = 中英双行',
          items: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              start: { type: 'number' as const, required: true, description: '起始秒（含）' },
              end: { type: 'number' as const, required: true, description: '结束秒（不含），必须大于 start' },
              en: { type: 'string' as const, description: '英文字幕文本（可选；与 zh 至少有一个）' },
              zh: { type: 'string' as const, description: '中文字幕文本（可选；与 en 至少有一个）' },
            },
          },
        },
      },
      output: { schema: subtitleBurnResultSchema, render: renderSubtitleBurnResult },
      async execute(args, exec) {
        const a = args as { video: string; cues: SubtitleCue[] }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const document = await registry.readCanvas(projectId)
        const { file, source } = await resolveVideoSource(document.nodes, projectId, a.video, library, registry)
        const result: SubtitleBurnResult = await burnSubtitles(registry, projectId, { file, cues: a.cues }, exec.signal)
        const sourceIds = source !== undefined ? [source.id] : []
        // P4（2026-12-24）：把「烧的是哪条视频 + 完整 cues」落进 generationPrompt ——
        // 此前字幕节点只有 toolName='subtitle_burn'，字幕内容与时间轴不落盘，编辑卡
        // 既读不到 cues 也无法原地重烧。注意：不写 `prompt` 键（promptFieldsOf 按工具名
        // 空表 + 无 prompt 兜底 ⇒ 不会出现假提示词框），也不进 REPLAYABLE_TOOLS。
        const recordedCues = a.cues.map((cue) => ({
          start: cue.start,
          end: cue.end,
          ...(typeof cue.zh === 'string' && cue.zh.trim() !== '' ? { zh: cue.zh } : {}),
          ...(typeof cue.en === 'string' && cue.en.trim() !== '' ? { en: cue.en } : {}),
        }))

        // 落一张新 video 节点（不进 compose 版本链：字幕片是源视频的衍生，不是"又一次成片"）。
        const size = result.width !== undefined && result.height !== undefined && result.width > 0 && result.height > 0
          ? scaleBox(result.width, result.height)
          : DEFAULT_NODE_SIZE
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
          title: `${source?.title ?? '视频'} · 字幕`,
          duration: result.duration,
          ...(result.width !== undefined ? { mediaWidth: result.width } : {}),
          ...(result.height !== undefined ? { mediaHeight: result.height } : {}),
          toolName: 'subtitle_burn',
          origin: 'agent',
          sourceIds,
          generationPrompt: JSON.stringify({
            video: source?.id ?? file,
            cues: recordedCues,
          }),
        }
        await registry.appendCanvasNode(projectId, node)
        return {
          url: result.url,
          nodeId: node.id,
          duration: result.duration,
          cueCount: result.cueCount,
          ...(result.warnings !== undefined && result.warnings.length > 0 ? { warnings: [...result.warnings] } : {}),
        }
      },
    }),
  ]
}

/** 按成片真实分辨率换算显示框（等比、封顶 480 宽，与 compose 同风格）。 */
function scaleBox(width: number, height: number): { width: number; height: number } {
  const maxW = 480
  const maxH = 480
  const scale = Math.min(maxW / width, maxH / height, 1)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
