/**
 * CV-500 批 C2（2026-12-03）· **拼装成片也要过交付闸**。
 *
 * ## 为什么必须补这一步
 *
 * `render_composition` 渲完会写 `deliver/final.mp4` + `card.json`（时长断言 / 响度闸 /
 * 版本锚点 / 未决项），而 `compose_video` —— 混编成片的**唯一出口** —— 从来只写画布
 * 节点：`deliver/` 停在上一版、`card.json` 里的时长断言对拼装结果一无所知。真机
 * session-9fdc64e6 里正是「拼装结果没人验」，`durationMismatch: -44s` 仍写着
 * `deliverable: true`。
 *
 * 本模块只做「拼装 → 交付」的判定与落盘，判据全部复用 `deliverable.ts`（响度闸、
 * 时长断言、blockers 语义一处不改）。**依赖方向**：只依赖纯模块，不 import
 * `host-tools.ts` —— 后者 import 本模块，反过来就是环。
 */
import { createHash } from 'node:crypto'
import type { ProjectRegistry } from './projects.js'
import { resolveAssetPathIn } from './asset-path.js'
import { probeLoudness } from './ffmpeg-run.js'
import { deliveryReceiptLines, writeDeliverable, type DeliverableResult } from './deliverable.js'

export interface ComposeDeliveryInput {
  readonly registry: ProjectRegistry
  readonly projectId: string
  /** 成片同源 URL（`/canvas-studio/assets/<pid>/<file>`）。 */
  readonly url: string
  /** 资产文件名（URL 末段）。 */
  readonly assetFile: string
  /** 落画布的成片节点 id（血缘用；没落节点传 null）。 */
  readonly nodeId: string | null
  /** 交付卡 route.label：意图卡声明的路线（`canvas` / `mixed` / `web-native` / legacy `remotion`）。缺省由交付出口回落 `canvas`，不再误标 remotion。 */
  readonly routeLabel?: string
  readonly durationSec: number
  readonly width?: number
  readonly height?: number
  /** 成片帧率（`compose.ts` 回执里的真值，不再回探）。 */
  readonly fps: number
  /** 声明的音轨构成：`none` = 本来就是无声片（不算「音轨丢失」）。 */
  readonly audioComposition: 'none' | string
  /** 目标时长（`resolveDeliveryTargetDuration` 的结果；null = 不判时长）。 */
  readonly targetDurationSec: number | null
  /** 故事板 `meta.strictDuration === true`（严格时长口径；缺省 false = 偏差 ≤30% 只提示不阻断）。 */
  readonly strictDuration?: boolean
  /** 用户确认过的时长基准（S4）；缺省不写。 */
  readonly baselineTargetDurationSec?: number
  /** PROGRESS 的「已知未决」原文；null = 未填。 */
  readonly openIssues: string | null
  readonly signal?: AbortSignal
}

export interface ComposeDeliveryOutcome {
  readonly result: DeliverableResult | null
  /** 直接并进回执的行（交付说明 / ❌ blocker / ⚠️ 提醒）。 */
  readonly lines: string[]
}

/** 拼装成片 → 权威交付（覆盖写 `deliver/final.mp4` + `card.json`）。失败只出回执行，不抛。 */
export async function deliverComposedVideo(input: ComposeDeliveryInput): Promise<ComposeDeliveryOutcome> {
  try {
    const projectDir = input.registry.projectDir(input.projectId)
    const sourceFile = resolveAssetPathIn(input.registry.assetsDir(input.projectId), input.assetFile)
    // 响度闸与 render_composition 同一判据（A1：probe 绝不抛，测不到按「未测得」记）。
    const loudness = await probeLoudness(sourceFile, undefined, input.signal)
    const result = writeDeliverable({
      projectDir,
      sourceFile,
      url: input.url,
      assetFile: input.assetFile,
      nodeId: input.nodeId,
      routeLabel: input.routeLabel ?? 'canvas',
      durationSec: input.durationSec,
      ...(input.width === undefined ? {} : { width: input.width }),
      ...(input.height === undefined ? {} : { height: input.height }),
      fps: input.fps,
      // 拼装是定稿级操作（没有 draft 档），交付面按 standard 记。
      quality: 'standard',
      // 拼装没有 manifest：用「来源 URL + 时长 + 帧率」当血缘指纹，够区分版本即可。
      manifestHash: createHash('sha256').update(`${input.url}|${String(input.durationSec)}|${String(input.fps)}`).digest('hex').slice(0, 16),
      // 拼装不写版本锚点（那是 render_composition 的职责），卡里版本号交回磁盘真值。
      anchorVersion: null,
      targetDurationSec: input.targetDurationSec,
      strictDuration: input.strictDuration === true,
      ...(input.baselineTargetDurationSec === undefined ? {} : { baselineTargetDurationSec: input.baselineTargetDurationSec }),
      openIssues: input.openIssues,
      loudness: {
        lufs: loudness.lufs ?? null,
        truePeakDbtp: loudness.truePeakDbtp ?? null,
        hasAudio: loudness.hasAudio,
        expectsAudio: input.audioComposition !== 'none',
      },
      now: Date.now(),
    })
    return { result, lines: deliveryReceiptLines(result) }
  } catch (cause) {
    // 交付面是辅助设施：拼装已经成功，不能因为写卡失败把成片判死（同 D4 纪律）。
    return {
      result: null,
      lines: [`⚠️ 拼装成片的交付卡未写成（成片本身在画布与 assets/ 上，不受影响）：${cause instanceof Error ? cause.message : String(cause)}`],
    }
  }
}
