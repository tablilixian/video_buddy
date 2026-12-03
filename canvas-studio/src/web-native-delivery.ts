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
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { ProjectRegistry } from './projects.js'
import { resolveAssetPathIn } from './asset-path.js'
import { saveLocalAssetBytes } from './generate.js'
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
  readonly baselineTargetDurationSec?: number
  readonly openIssues: string | null
  readonly signal?: AbortSignal
}

export interface WebNativeDeliveryOutcome {
  readonly result: DeliverableResult | null
  /** 发布到 assets 后的访问地址；失败为 null（成片仍在 build 里）。 */
  readonly url: string | null
  readonly lines: string[]
}

export async function deliverWebNativeFilm(input: WebNativeDeliveryInput): Promise<WebNativeDeliveryOutcome> {
  try {
    const bytes = await readFile(input.filmPath)
    const saved = await saveLocalAssetBytes(input.registry, input.projectId, basename(input.filmPath), bytes)
    const sourceFile = resolveAssetPathIn(input.registry.assetsDir(input.projectId), saved.assetFile)
    // 响度闸与 render_composition / compose_video 同一判据（probe 绝不抛，测不到按未测得记）。
    const loudness = await probeLoudness(sourceFile, undefined, input.signal)
    const result = writeDeliverable({
      projectDir: input.registry.projectDir(input.projectId),
      sourceFile,
      url: saved.url,
      assetFile: saved.assetFile,
      // 拼片没有单一来源节点：成片由 N 支镜拼成，指到任何一支都是错的。
      nodeId: null,
      routeLabel: 'web-native',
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
    return { result, url: saved.url, lines: deliveryReceiptLines(result) }
  } catch (cause) {
    // 交付面是辅助设施：拼片已经成功，不能因为写卡失败把成片判死（同 compose 的 D4）。
    return {
      result: null,
      url: null,
      lines: [
        `⚠️ 成片的交付卡未写成（成片本身在 build/web-native 与 assets 上，不受影响）：`
        + `${cause instanceof Error ? cause.message : String(cause)}`,
      ],
    }
  }
}
