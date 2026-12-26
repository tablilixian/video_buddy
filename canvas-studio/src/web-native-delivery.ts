/**
 * CV-500 收尾（2026-12-03 用户拍板「无条件写」）· **HTML 路线也要有权威交付面**。
 *
 * ## 为什么必须补
 *
 * `web_render_timeline` 拼完只把成片落在 `build/web-native/timeline-*.mp4`，
 * 而 `deliver/final.mp4` 与 `card.json` 一直由 `render_composition` / `compose_video`
 * 独占。于是纯 HTML 片走完创作 → 预检 → 渲染 → 拼片全链，**交付面仍然是空的**：
 * 下游拿片的人要么翻 build 目录猜哪支是最终版，要么根本不知道这片存在。
 *
 * ## 与 compose-delivery 的关系
 *
 * 判据一个字都没重写：响度闸、时长断言、blockers 语义全部复用 `deliverable.ts`。
 * 差异只有两处：
 * 1. 产物先**发布到 assets/** —— `writeDeliverable` 的 `sourceFile` 只认 assets 下的
 *    路径（`resolveAssetPathIn` 带穿越校验），build 目录的 mp4 不能直接塞给它；
 * 2. 卡上标 `route: web-native` —— 两条路线共用同一个 final.mp4，读卡必须分得清。
 *
 * ## 失败不判死
 *
 * 拼片已经成功，写卡失败只是「交付面这一层没记上」，成片本身在 assets 与 build 里
 * 完好。沿用 compose 的 D4 纪律：回一行告警，不改判成片。
 */
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { ProjectRegistry } from './projects.js'
import { resolveAssetPathIn } from './asset-path.js'
import { saveLocalAssetFromFile } from './generate.js'
import { attachCanvasAsset } from './canvas-asset-attach.js'
import { probeLoudness } from './ffmpeg-run.js'
import { deliveryReceiptLines, writeDeliverable, type DeliverableResult } from './deliverable.js'

export interface WebNativeDeliveryInput {
  readonly registry: ProjectRegistry
  readonly projectId: string
  /** 拼好的成片绝对路径（`build/web-native/timeline-*.mp4`）。 */
  readonly filmPath: string
  readonly durationSec: number
  readonly width?: number
  readonly height?: number
  readonly fps: number
  /**
   * 这支片预期有没有音轨。决定响度闸的「缺音轨算不算阻断」——
   * 纯 BGM 片与无声片判据不同，不能按「测到静音就拒」一刀切。
   */
  readonly hasAudio: boolean
  readonly targetDurationSec: number | null
  /** 故事板 `meta.strictDuration === true`（严格时长口径；缺省 false = 偏差 ≤30% 只提示不阻断）。 */
  readonly strictDuration?: boolean
  readonly baselineTargetDurationSec?: number
  readonly openIssues: string | null
  /** CV-525：自动落画布节点时的标题（缺省 `成片`）。 */
  readonly canvasTitle?: string
  /** 交付卡 route.label：`web-native`（纯代码）或 `mixed`（混排）；缺省 `web-native`。 */
  readonly routeLabel?: string
  /**
   * W5 P0-2：仅刷新交付卡（card-only）—— 成片与 assets 资产都没变，复用上次交付的
   * 资产与节点，不重新落盘 / 不新建节点（只重写 card.json 与 deliver/final.mp4）。
   */
  readonly existingDelivery?: {
    readonly url: string
    readonly assetFile: string
    readonly nodeId: string | null
  }
  readonly signal?: AbortSignal
}

export interface WebNativeDeliveryOutcome {
  readonly result: DeliverableResult | null
  /** 发布到 assets 后的访问地址；失败为 null（成片仍在 build 里）。 */
  readonly url: string | null
  /** 落盘后的资产文件名（W5 状态档记录用）；失败为 null。 */
  readonly assetFile?: string | null
  /** 成片画布节点 id（复用或新建）；失败为 null。 */
  readonly nodeId?: string | null
  readonly lines: string[]
}

export async function deliverWebNativeFilm(input: WebNativeDeliveryInput): Promise<WebNativeDeliveryOutcome> {
  try {
    // CV-525：成片先**自动落画布**（失败不阻塞交付，回退到旧的「只发布资产」路径）。
    // 此前 nodeId 恒 null ⇒ 纯 web-native 片永远不在画布上，模型只能翻 canvas.json /
    // 手工 attach_canvas_asset（还烧 S4 预算）。现在 attach 同时完成资产落盘与节点登记，
    // 节点刷新由 `asset-capture.ts` 的 WORKFLOW_TOOLS（含 web_render_timeline）触达客户端。
    let saved: { url: string; assetFile: string }
    let nodeId: string | null = null
    let nodeReused = false
    const notes: string[] = []
    const canvasTitle = typeof input.canvasTitle === 'string' && input.canvasTitle.trim() !== ''
      ? input.canvasTitle.trim()
      : '成片'
    if (input.existingDelivery !== undefined) {
      // W5 P0-2：card-only 刷新 —— 资产与节点原样复用，只重写交付卡。
      saved = { url: input.existingDelivery.url, assetFile: input.existingDelivery.assetFile }
      nodeId = input.existingDelivery.nodeId
      nodeReused = nodeId !== null
    } else {
      try {
        // W5 P1-1：成片节点去重 —— 已有 web-native 成片节点就原地更新，不再每次新建
        // （真机 5 片曾累积 21 张成片节点）。stub registry 没有 readCanvas 时跳过（旧行为）。
        let reuseNodeId: string | undefined
        if (typeof input.registry.readCanvas === 'function') {
          try {
            const doc = await input.registry.readCanvas(input.projectId)
            const existingFilm = doc.nodes.find(
              (node) => node.videoRoute?.route === 'web-native' && node.videoRoute?.scope === 'film',
            )
            reuseNodeId = existingFilm?.id
          } catch {
            reuseNodeId = undefined
          }
        }
        const attached = await attachCanvasAsset(
          input.registry,
          input.projectId,
          {
            path: input.filmPath,
            kind: 'video',
            title: canvasTitle,
            duration: input.durationSec,
            ...(input.width === undefined ? {} : { width: input.width }),
            ...(input.height === undefined ? {} : { height: input.height }),
            // P1：标记这是 web-native 逐镜 HTML 拼出的整片（代码成片卡判据）。
            videoRoute: { route: 'web-native', scope: 'film' },
            ...(reuseNodeId === undefined ? {} : { reuseNodeId }),
          },
          { ...(input.signal === undefined ? {} : { signal: input.signal }) },
        )
        saved = { url: attached.url, assetFile: attached.assetFile }
        nodeId = attached.nodeId
        nodeReused = reuseNodeId !== undefined && attached.nodeId === reuseNodeId
      } catch (cause) {
        // 落画布失败不能毁掉已拼好的成片：回退到旧的「只发布资产、不建节点」路径。
        // P1-2：仍走文件复制（不 readFile 整包，4K/512MB 成片不占内存）。
        notes.push(`⚠ 成片自动落画布失败（成片交付不受影响）：${cause instanceof Error ? cause.message : String(cause)}`)
        saved = await saveLocalAssetFromFile(input.registry, input.projectId, basename(input.filmPath), input.filmPath)
      }
    }
    const sourceFile = resolveAssetPathIn(input.registry.assetsDir(input.projectId), saved.assetFile)
    // 响度闸与 render_composition / compose_video 同一判据（probe 绝不抛，测不到按未测得记）。
    const loudness = await probeLoudness(sourceFile, undefined, input.signal)
    const result = writeDeliverable({
      projectDir: input.registry.projectDir(input.projectId),
      sourceFile,
      url: saved.url,
      assetFile: saved.assetFile,
      // CV-525：nodeId 指向自动落画布的成片节点（落画布失败时为 null —— 回执会说明）。
      nodeId,
      routeLabel: input.routeLabel ?? 'web-native',
      durationSec: input.durationSec,
      ...(input.width === undefined ? {} : { width: input.width }),
      ...(input.height === undefined ? {} : { height: input.height }),
      fps: input.fps,
      // 拼片是定稿级操作（没有 draft 档），交付面按 standard 记。
      quality: 'standard',
      // 没有 manifest：用「资产名 + 时长 + 帧率」当血缘指纹 —— 三者任一变化就是另一支片。
      manifestHash: createHash('sha256')
        .update(`${saved.assetFile}|${input.durationSec.toFixed(3)}|${String(input.fps)}`)
        .digest('hex')
        .slice(0, 16),
      // 拼片不写版本锚点（那是 render_composition 的职责），卡里版本号交回磁盘真值。
      anchorVersion: null,
      targetDurationSec: input.targetDurationSec,
      strictDuration: input.strictDuration === true,
      ...(input.baselineTargetDurationSec === undefined ? {} : { baselineTargetDurationSec: input.baselineTargetDurationSec }),
      openIssues: input.openIssues,
      loudness: {
        lufs: loudness.lufs ?? null,
        truePeakDbtp: loudness.truePeakDbtp ?? null,
        hasAudio: loudness.hasAudio,
        expectsAudio: input.hasAudio,
      },
      now: Date.now(),
    })
    return {
      result,
      url: saved.url,
      assetFile: saved.assetFile,
      nodeId,
      lines: [
        ...deliveryReceiptLines(result),
        ...(nodeId === null ? [] : [`📌 成片已落画布节点：\`${nodeId}\`（自动；无需再调 attach_canvas_asset${nodeReused ? '；已复用现有成片节点，未新增' : ''}）`]),
        ...notes,
      ],
    }
  } catch (cause) {
    // 交付面是辅助设施：拼片已经成功，不能因为写卡失败把成片判死（同 compose 的 D4）。
    return {
      result: null,
      url: null,
      assetFile: null,
      nodeId: null,
      lines: [
        `⚠️ 成片的交付卡未写成（成片本身在 build/web-native 与 assets 上，不受影响）：`
        + `${cause instanceof Error ? cause.message : String(cause)}`,
      ],
    }
  }
}
