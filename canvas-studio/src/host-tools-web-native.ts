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

import { deliveryRouteLabelOf, specGateSnapshot } from './spec-gate.js'
import { sessionKeyOf } from './tool-error-boundary.js'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readFile, rm } from 'node:fs/promises'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ProjectRegistry } from './projects.js'
import { probeMediaDuration, resolveFfmpegPath } from './ffmpeg-run.js'
import { burnSubtitlesToFile, parseSubtitleCuesParam } from './subtitle-burn.js'
import { renderTextResult } from './tool-result-text.js'
import { throwError } from './error-system.js'
import { bitrateMbps, parseRenderQuality, judgeBindableRender, receiptLines, type RenderQuality, type RenderReceipt } from './web-native/render-receipt.js'
import { renderShot, type RenderShotDeps, type RenderShotOutcome, type RenderShotRequest } from './web-native/render-shot.js'
import { createRenderWindowFactory, displayScaleFactor, shellUrlOf } from './web-native/render-window.js'
import { readShot, readShotDeclaration, shotPaths, updateShotSecondsDeclaration, writeShot } from './web-native/workspace.js'
import { loadHtmlDocument } from './web-native/document.js'
import { findHook, judgeHookAlignment } from './web-native/hook-alignment.js'
import { recheckShot } from './web-native/script-recheck.js'
import { applyRenderVersion, planRenderVersion, renderVersionNote } from './web-native/render-version.js'
import { concatTimeline, judgeSegmentReuse, normalizeTimelineOutputName, probeSegment, TIMELINE_ROUTE_LABEL } from './web-native/timeline.js'
// T-30 分片并行：帧区间切片与拼接顺序都是纯函数，编排在本文件尾部。
import { assembleOrder, buildChunkSlices, judgeWorthSharding, parseShardCount, shardPathOf, type ShardSlice } from './web-native/shard.js'
import { frameCountOf } from './web-native/render-seek.js'
import { clampFrame, PREVIEW_FALLBACK_FPS, withPreviewTimeline } from './web-native/preview-bridge.js'
import { DEFAULT_CANVAS, preflightFixLines, type PreflightResult } from './web-native/preflight.js'
import {
  applyShotSecondsDeclaration, resolveThreeTemplate, templateSourceLabel, THREE_TEMPLATE_CANVAS,
  type LoadedThreeTemplate,
} from './web-native/template-catalog.js'
import {
  judgeConvergence, judgeRenderBudget, judgeRewriteBudget, metricsNote, readMetrics, recordMetricsEvent, summarizeMetrics,
} from './web-native/metrics.js'
import { judgeShotCardPointer } from './web-native/card-pointer.js'
import {
  cutTimesOf, judgeFrameCoverage, measureCoverageAtTime, measureCoverageOfPng, summarizeCutCoverage,
} from './web-native/frame-coverage.js'
import { muxWebNativeFilm } from './web-native/mux.js'
// CV-500 收尾：HTML 路线的权威交付面（写 deliver/final.mp4 + card.json）。
import { deliverWebNativeFilm } from './web-native-delivery.js'
// CV-525：交付闸唯一判据（未决项只收交付 blocker）。
import { deliverDurationToleranceSec, evaluateLoudnessGate, shouldDowngradeDurationMismatch } from './deliverable.js'
import { resolveDeliveryStrictDuration, resolveDeliveryTargetDuration } from './delivery-target.js'
import { appendDeliveryOpenIssues, planDeliveryGaps, pruneResolvedDeliveryBlockers, readDeliveryOpenIssues } from './render-anchor.js'
import {
  reviewShotSnapshot, snapshotReviewNote, writeSnapshotManifest, type SnapshotReview,
} from './web-native/snapshot-review.js'
import { attachCanvasAsset } from './canvas-asset-attach.js'
import { normalizeObjectContainerParam } from './param-guard.js'
import { WEB_ROUTE_SUMMARY } from './web-native/routing.js'
import {
  describeOutputSpec,
  outputAspectRatioOfCanvas,
  resolveOutputSpec,
  type OutputSpec,
} from './output-spec.js'
import { loadStoryboard } from './storyboard-store.js'
import { judgeShotIdAgainstStoryboard } from './web-native/shot-id.js'
import {
  clearRenderFingerprint, computeRenderFingerprint, judgeRenderReuse, newestAssetMtimeMs, readRenderFingerprint, writeRenderFingerprint,
} from './web-native/source-fingerprint.js'
import {
  probePreviewStills,
  type PreviewStillsDeps, type PreviewStillsOutcome, type PreviewStillsRequest,
} from './web-native/preview-stills.js'
import { applyHtmlPatch, parseHtmlPatchParam } from './web-native/html-patch.js'
import { judgeExternalEdit, readWriteLedger, sha256OfText } from './web-native/write-ledger.js'
import { resolveAssetPathIn } from './asset-path.js'
import {
  computeTimelineFingerprint, hashOpenIssues, readTimelineState, stateArtifactsExist, timelineStatePath,
  TIMELINE_STATE_VERSION, writeTimelineState, type TimelineState,
} from './web-native/timeline-state.js'

export interface WebNativeToolDeps {
  readonly registry: ProjectRegistry
  readonly resolveProjectId: (registry: ProjectRegistry, cwd: string | undefined) => Promise<string>
  /** 宿主 HTTP 端口（渲染窗口要从这里取 shell 页与镜页，不能走 `file://`）。 */
  readonly port: number | (() => number | undefined)
  /** 设置页「视频默认分辨率」——项目 plan 没显式选过清晰度时，成片输出规格沿用它。 */
  readonly defaultVideoResolution?: () => unknown
  /**
   * 注入点（测试用假静帧探测）：缺省走 `probePreviewStills` + 真 Electron 渲染窗口。
   * 不注入时在无 Electron 的环境（node 测试）会优雅降级成「静帧未截到」，不影响回执其余部分。
   */
  readonly previewStills?: (request: PreviewStillsRequest, deps: PreviewStillsDeps) => Promise<PreviewStillsOutcome>
}

/** `web_preview_open` 回执里的三帧静帧段（纯函数，便于断言文案）。 */
export function previewStillsLines(outcome: PreviewStillsOutcome): string[] {
  if (!outcome.ok) {
    return [`⚠ 三帧静帧未截到：${outcome.note}`]
  }
  const lines: string[] = [
    `三帧静帧（${outcome.note}；用 \`read_image\` 逐张看：第 0 帧看构图 / 中段看因果 / 末段前看动画是否撑到片尾）：`,
  ]
  for (const still of outcome.stills) {
    const size = still.width === undefined || still.height === undefined
      ? ''
      : `，${String(still.width)}×${String(still.height)}`
    const coverage = still.coverage === undefined
      ? ''
      : `，有效像素 ${(still.coverage.coverage * 100).toFixed(1)}%`
    const seek = still.seekOk ? '' : '　⚠ seek 回执未过'
    lines.push(`  - 第 ${String(still.frame)} 帧（${still.timeSec.toFixed(2)}s）：\`${still.path}\`（${String(still.bytes)}B${size}${coverage}）${seek}`)
  }
  if (outcome.coverageVerdict !== undefined) lines.push(`首帧自检：${outcome.coverageVerdict.note}`)
  if (outcome.geometryNote !== undefined) lines.push(`⚠ ${outcome.geometryNote}`)
  if (outcome.seekNote !== undefined) lines.push(`⚠ ${outcome.seekNote}`)
  return lines
}

/**
 * 解析本项目成片输出规格：画幅/清晰度优先取创建页写入的 `plan`，缺省再取设置页。
 * 老项目没有 plan 画幅时用设计画布反推，避免横竖屏被默认 16:9 拉反。
 */
async function resolveProjectOutputSpec(
  deps: Pick<WebNativeToolDeps, 'registry' | 'defaultVideoResolution'>,
  projectId: string,
  canvas?: { readonly width: number; readonly height: number },
): Promise<OutputSpec> {
  const project = typeof deps.registry.getProject === 'function'
    ? await deps.registry.getProject(projectId).catch(() => null)
    : null
  const plan = project?.plan
  const storyboard = await loadStoryboard(deps.registry, projectId).catch(() => null)
  const storyboardAspect = storyboard?.status === 'ok' ? storyboard.document.meta.aspect : undefined
  const settingResolution = deps.defaultVideoResolution?.()
  return resolveOutputSpec({
    // 画幅优先级与 compose_video 一致：故事板 meta.aspect（最近一次用户确认）> 项目预置。
    ...(plan?.aspectRatio === undefined ? {} : { aspectRatio: plan.aspectRatio }),
    ...(storyboardAspect === undefined ? {} : { aspectRatio: storyboardAspect }),
    ...(canvas === undefined ? {} : { canvasAspect: outputAspectRatioOfCanvas(canvas) }),
    ...(plan?.videoResolution === undefined ? {} : { resolution: plan.videoResolution }),
    ...(settingResolution === undefined ? {} : { settingResolution }),
  })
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

/**
 * W0–W7 收尾 P1：W7 整片质检是 skills 内 CLI（不是画布工具），W5 回执不提醒模型就跳过
 * （5 会话 3 次跳过，跳过率 60%）。所有交付回执（正常 / no-op / card-only）末尾都带这一行。
 */
export function w7CheckHint(projectDir?: string): string {
  const target = projectDir !== undefined && projectDir !== '' ? `"${projectDir}"` : '<项目目录>'
  return '**下一步 · W7 整片质检（多镜必做）**：`node canvas-studio/skills/canvas-studio-creation/tools/code-video-check.mjs --project '
    + target
    + ' --strip` —— 一条命令核完模板配额 / 色板 / 空拍 / 成片无字帧 / 交付卡 / 响度并出整片拼条；FAIL > 0 先按提示修，别带着 FAIL 交付。'
}

/**
 * W5 P0-1：成片内容未变时的 0 耗时回执。
 *
 * 只回上次已判过的摘要 + 明确告知「未重拼」与出口（`force: true` / 改 PROGRESS 只刷卡），
 * 避免模型把「没有输出」当成失败再拼一遍。
 */
function timelineNoOpReceipt(state: TimelineState, projectDir?: string): string {
  const dims = state.width > 0 && state.height > 0 ? ` · ${String(state.width)}×${String(state.height)} @${String(state.fps)}fps` : ` @${String(state.fps)}fps`
  const probe = `已探 \`deliver/final.mp4\`：${state.durationSec.toFixed(2)}s${dims} · ${state.loudnessLine ?? '无音轨'}`
    + ' —— 无需再调 `media_probe`（W6 已并入回执）'
  return [
    '♻️ 成片与上次完全一致（镜片 / 音源 / 字幕 / 参数都未变），**未重拼**（0 耗时）',
    `上次交付：\`deliver/final.mp4\`（产物：\`${state.filmPath}\`）`,
    probe,
    ...state.summaryLines,
    '要强制重拼：同一调用加 `force: true`；只改了 `build/PROGRESS.md`「已知未决」时，再调一次会自动只刷新交付卡（不重拼）。',
    w7CheckHint(projectDir),
  ].join('\n')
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

/** 读已落地故事板的镜号表（没有 / 读不到 / registry 没这个方法 ⇒ 空数组 = 不在这一层校验）。 */
async function storyboardShotIdsOf(
  deps: { readonly registry: WebNativeToolDeps['registry'] },
  projectId: string,
): Promise<string[]> {
  try {
    const registry = deps.registry as unknown as { storyboardFile?: unknown }
    if (typeof registry.storyboardFile !== 'function') return []
    const loaded = await loadStoryboard(deps.registry, projectId)
    if (loaded.status !== 'ok') return []
    const ids: string[] = []
    for (const scene of loaded.document.sections['04_storyboard'].scenes) {
      for (const shot of scene.shots) {
        const id = typeof shot.id === 'string' ? shot.id.trim() : ''
        if (id !== '' && !ids.includes(id)) ids.push(id)
      }
    }
    return ids
  } catch {
    return []
  }
}

/** 镜号必须与已落地故事板逐字一致（大小写不符直接拒收并给出正确镜号，避免先落错目录再改名）。 */
export async function assertShotIdInStoryboard(
  deps: { readonly registry: WebNativeToolDeps['registry'] },
  projectId: string,
  shotId: string,
): Promise<void> {
  const verdict = judgeShotIdAgainstStoryboard(shotId, await storyboardShotIdsOf(deps, projectId))
  if (!verdict.ok) throwError('CS-WEB-004', { detail: verdict.note })
}

/**
 * audio-first（PR1 2026-12-17）：读故事板该镜当前时长与旁白实测标记。
 *
 * TTS 实测回写后，故事板 `shot.duration` 是镜长的权威值（音频 + 尾长）；
 * `web_write_shot_html` 缺省 `shotSeconds` 时优先用它，避免模型按旧估算写页面声明。
 * `measuredSec` 存在（`shot.narrationMeasuredSec > 0`）⇒ 该镜镜长已被实测锁定，
 * 显式传入的 `shotSeconds` 不采用（禁止把实测镜长改回去）。
 */
async function storyboardShotDurationInfoOf(
  deps: { readonly registry: WebNativeToolDeps['registry'] },
  projectId: string,
  shotId: string,
): Promise<{ readonly duration?: number; readonly measuredSec?: number; readonly hasNarrationLine?: boolean }> {
  try {
    const registry = deps.registry as unknown as { storyboardFile?: unknown }
    if (typeof registry.storyboardFile !== 'function') return {}
    const loaded = await loadStoryboard(deps.registry, projectId)
    if (loaded.status !== 'ok') return {}
    const narrationLines = loaded.document.sections['03_narration'].lines
    for (const scene of loaded.document.sections['04_storyboard'].scenes) {
      for (const shot of scene.shots) {
        if (typeof shot.id === 'string' && shot.id.trim() === shotId) {
          const measuredSec = typeof shot.narrationMeasuredSec === 'number' && shot.narrationMeasuredSec > 0
            ? shot.narrationMeasuredSec
            : undefined
          // 2026-12-26（W0 强化 P1-2）：该镜是否已规划旁白（§03 行绑定本镜或 shot.narrationRef）。
          const hasNarrationLine = narrationLines.some((line) => line.text.trim() !== ''
            && (line.shotRef === shot.id || (shot.narrationRef !== undefined && shot.narrationRef === line.id)))
          return {
            ...(shot.duration > 0 ? { duration: shot.duration } : {}),
            ...(measuredSec === undefined ? {} : { measuredSec }),
            ...(hasNarrationLine ? { hasNarrationLine: true } : {}),
          }
        }
      }
    }
    return {}
  } catch {
    return {}
  }
}

/**
 * 镜时长回执提示（纯函数，2026-12-22）：显式 `shotSeconds` 与故事板当前镜长不一致时给一句说明。
 *
 * - 已实测镜（`narrationMeasuredSec > 0`）：镜长已锁定，按故事板值写入 / 渲染，传入值未采用（`⏱`）；
 * - 未实测镜：按传入值写入 / 渲染，只给 `ℹ` 提示。
 * 未传或一致（差 ≤0.1s）返回 undefined。
 */
export function shotSecondsOverrideNote(input: {
  readonly explicitSeconds: number | undefined
  readonly storyboardSeconds: number | undefined
  readonly measuredLocked: boolean
  readonly action?: '写入' | '渲染'
}): string | undefined {
  const { explicitSeconds, storyboardSeconds, measuredLocked } = input
  if (explicitSeconds === undefined || storyboardSeconds === undefined) return undefined
  if (Math.abs(explicitSeconds - storyboardSeconds) <= 0.1) return undefined
  const action = input.action ?? '写入'
  if (measuredLocked) {
    return `⏱ 镜时长按故事板实测锁定值 ${storyboardSeconds.toFixed(2)}s ${action}（传入 ${explicitSeconds.toFixed(2)}s 未采用：该镜旁白已实测，镜长 = 实测 + 尾长，以故事板权威值为准）。`
  }
  return `ℹ 镜时长 ${explicitSeconds.toFixed(2)}s 与故事板当前镜长 ${storyboardSeconds.toFixed(2)}s 不同（该镜尚未记录旁白实测，按传入值${action === '写入' ? '写入镜页' : '渲染'}）。`
}

/** 模板写入回执的逐条预检行（WN-07 是模板无 data-bind 的预期 warning，不当成异常）。 */
export function preflightRuleSummary(preflight: PreflightResult): string {
  const items = preflight.results.map((entry) => {
    if (entry.skipped) return `${entry.id} SKIP`
    if (entry.ok) return `${entry.id} PASS`
    if (entry.severity === 'warning') {
      return `${entry.id} WARNING${entry.id === 'WN-07' ? '（无 data-bind，预期）' : ''}`
    }
    return `${entry.id} FAIL`
  })
  return `预检逐条：${items.join(' / ')}`
}

export function defineWebNativeTools(deps: WebNativeToolDeps) {
  return [
    defineTool({
      name: 'web_write_shot_html',
      description:
        '**写一镜的 HTML 到项目里（web-native 路线的唯一写入通道）**。落 `<project>/web-native/<shotId>/index.html`'
        + '（+ 可选 `data.json`），首次写入自动生成 `tokens.css` 与随包字体，写完立即跑 WN 预检并回执'
        + '（含 WN-11/12/13 三条质量 warning：SVG 属性里的 var()、svg 内游离 div、虚线周期与线长不符 —— 不挡渲染，但会让画面错）。'
        + '**预检不过也照样写入**（改稿是循环：写入 → 看报错 → 改 → 再写），但回执会说清哪几条没过、该镜不会被渲染。'
        + '**改稿优先用 `patch` 局部补丁**：`patch: [{ find, replace, all? }]` 只改现有 HTML 的几处（每条 `find` 必须恰好命中 1 处，否则整批不落盘并点名第几条），不必重传整份 HTML；'
        + '补丁写入与整份写入走**同一套** WN 预检 / 绑定摘要 / 渲染指纹。**不要用 `bash`/`sed -i`/`edit` 直改 `web-native/<shotId>/index.html`** —— 直改绕过预检，渲染回执会点名「外部改动」。'
        + '路径锁死：`shotId` 只允许 `[A-Za-z0-9_-]{1,64}`，跨项目写入直接拒；**镜号必须与已落地故事板 `04_storyboard.scenes[].shots[].id` 逐字一致**（大小写不符直接拒收并给出正确镜号）。'
        + '纪律：① 数字/文案一律用 `data-bind="token"` + `data.json` 绑定，不要把值写死在 HTML 里；'
        + '② 页面禁外链、禁音轨、禁系统字体（用 `tokens.css` 的 `--wn-*`）；③ 非 3D 镜动画只走 CSS animation/keyframes。'
        + '**3D 镜（three.js）**：传可选 `script` 参数写纯 JS 场景代码（暴露 `window.__wn3d = { buildReady, renderAt(t) }`），'
        + '工具自动内联进 HTML、补 `data-wn-three`、处理 `</script>` 转义，不必自己拼标签。'
        + '**固定场景镜（fixed scene，程序化 Canvas/WebGL 场景）**：传可选 `template: "ev-<slug>"`（先跑 `list-web-templates.mjs --kind 3d --keyword <题材>` 选型），'
        + 'Host 按 `code-video-3d-templates/catalog.json` 白名单读取模板、按故事板实测镜长写好 `data-shot-seconds`、走同一套 WN 全规则预检并回执逐条结果'
        + '（模板无 `data-bind`，WN-07 warning 是预期；WN-02/WN-10 必须 PASS）。`template` 与 `html`/`script`/`dataJson` 互斥；首轮固定 1920×1080。'
        + '**是固定剧情多场景动画，不是可换题模板**：先用 catalog 的 `topicMatch`/`notFor`/`sceneBeats` 核对题材，不匹配不要硬套（改自写或不用）。'
        + '**不要读整份模板 HTML 内联传 `html`，也不要传 `@file:` 文件引用（工具不解析文件引用，会直接拒收）**；'
        + '模板是整镜脚本，不能改文案（没有 data-bind），改镜长只传 `shotSeconds` 或按故事板 TTS 实测回写。'
        + '脚本只暴露 `renderAt(t)`：禁碰 `currentTime`、禁自己发 `postMessage`、禁 `Math.random`/`Date.now`（WN-10 逐条拦）。'
        + '**路由（§2.4）**：本通道只服务 web-native 路线。数据 / 图表 / 讲解类镜若模板 / 配方 / 卡'
        + '（`list_*` 有五判据 ✅）命中，仍走 `render_composition` + manifest，不要在这里手写 HTML 绕开机器判定；'
        + '视觉风格类镜（渐变 / 光效 / 复杂排版 / 复刻网页 / 观感优先）不查模板、不改道。'
        + WEB_ROUTE_SUMMARY,
      parameters: {
        shotId: { type: 'string' as const, description: '镜 id：与已落地故事板 shots[].id 逐字一致（如 S1-Sh1，大小写敏感）；只允许字母数字下划线连字符，1–64 字符' },
        html: { type: 'string' as const, description: '整份 HTML 文本（含 <!DOCTYPE html>；画幅写在 body 的 data-canvas="1920x1080"）。非 3D 镜一个 <script> 都不要写。**不接受 `@file:` 文件引用**（不解析、直接拒收）——套用脚本镜模板改传 `template`' },
        template: {
          type: 'string' as const,
          description: '可选：固定场景镜名 `ev-<slug>`（白名单来自 code-video-3d-templates/catalog.json；先跑 `list-web-templates.mjs --kind 3d --keyword <题材>` 并按 topicMatch/notFor/sceneBeats 核对题材匹配）。'
            + '与 `html` / `script` / `dataJson` 互斥；Host 读取模板 HTML、替换 `body[data-shot-seconds]`（缺省取故事板镜长/实测锁定值，否则模板原时长）、落盘 `<project>/web-native/<shotId>/index.html` 并回执逐条预检。'
            + '不要读整份模板 HTML 内联，也不要传 `@file:`；首轮固定 1920×1080；模板无 `data-bind`（WN-07 warning 预期），改镜长用 `shotSeconds`',
        },
        script: {
          type: 'string' as const,
          description: '可选：3D 镜的作者脚本（纯 JS，暴露 window.__wn3d = { buildReady, renderAt(t) }）。'
            + '给了就自动内联并标 data-wn-three；不要自己把 <script> 写进 html。'
            + 'renderAt(t) 必须是纯函数（同一 t 同一帧）；随机布局用固定种子在 buildReady 前展开',
        },
        patch: {
          type: 'array' as const,
          description: '可选：局部补丁数组 `[{ find, replace, all? }]` —— 只改**已有** HTML 的几处（改稿首选，替代 bash/sed/edit 直改）。'
            + '每条按顺序在上一条结果上替换；`find` 缺省必须**恰好命中 1 处**（0 处或 >1 处整批不落盘并点名第几条），传 `all:true` 才全部替换；'
            + '`replace` 传空串即删除。与 `html` / `template` / `script` 互斥，可与 `dataJson` / `shotSeconds` 同传；补丁后照常跑 WN 预检并回执',
          items: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              find: { type: 'string' as const, description: '要替换的原文片段（必须与盘上 HTML 逐字一致，含空白）' },
              replace: { type: 'string' as const, description: '替换成的新片段（删除就传空串 ""）' },
              all: { type: 'boolean' as const, description: '可选：true = 替换全部命中；缺省 false = 必须恰好 1 处' },
            },
          },
        },
        dataJson: {
          // 同 CV-496 assetSlots/slots：模型会把对象转成 JSON 字符串再传（真机 9 连败），
          // oneOf 放行字符串进 execute 再由 normalizeObjectContainerParam 归一/可读拒收。
          oneOf: [
            { type: 'object' as const, additionalProperties: true },
            { type: 'string' as const },
          ],
          description: '可选：与页面 `data-bind` 一一对应的变量表（只放字符串/数字/布尔；嵌套对象按 a.b 路径绑定）。传对象或它的 JSON 字符串都行（字符串会自动解析）',
        },
        shotSeconds: { type: 'number' as const, description: '可选：镜时长（秒）。缺省取故事板该镜当前时长（audio-first：TTS 实测回写后的权威值），再退页面 data-shot-seconds。**该镜已有旁白实测时传入值不采用**（镜长由实测 + 尾长锁定，以故事板为准）' },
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
        const rawHtml = typeof a.html === 'string' ? a.html : ''
        const templateName = typeof a.template === 'string' ? a.template.trim() : ''
        const scriptInput = typeof a.script === 'string' && a.script.trim() !== '' ? a.script : undefined
        if (shotId === '') throwError('CS-WEB-004', { detail: 'web_write_shot_html 缺 shotId' })
        // 真机 session-d5158017：模型把模板路径写成 `@file:` 当 HTML 传，被当成普通字符串写成 160B 废页
        // 还回「预检全过」。本工具不解析任何文件引用 —— 在落盘之前直接拒收（不写半截文件）。
        if (rawHtml.trim().startsWith('@file:')) {
          throwError('CS-WEB-004', {
            detail: '`web_write_shot_html` 不解析文件引用（`@file:`），不会读盘也不会落盘。'
              + '要套用脚本镜模板请改传 `template: "ev-<slug>"`（Host 按 catalog 白名单读取模板并改好 data-shot-seconds，不用读整份 HTML）；'
              + '要自写页面请传完整 HTML 字符串（以 `<!DOCTYPE html>` 开头）',
          })
        }
        const hasTemplate = templateName !== ''
        // W3 强化 P0-3：局部补丁（改稿首选）—— 只改现有 HTML 的几处，仍走整条写入管线。
        const patchEdits = parseHtmlPatchParam(a.patch)
        const hasPatch = patchEdits.length > 0
        if (hasTemplate) {
          const conflicts: string[] = []
          if (rawHtml.trim() !== '') conflicts.push('`html`（模板自带整份 HTML，不要同时传）')
          if (scriptInput !== undefined) conflicts.push('`script`（模板已自带内联脚本与 data-wn-three，再传会重复/破坏契约）')
          if (hasPatch) conflicts.push('`patch`（模板是整镜脚本，不能打补丁；改镜长用 shotSeconds）')
          if (a.dataJson !== undefined && a.dataJson !== null && a.dataJson !== '') {
            conflicts.push('`dataJson`（脚本镜模板没有 data-bind，不接收 data.json；改镜长用 shotSeconds）')
          }
          if (conflicts.length > 0) {
            throwError('CS-WEB-004', {
              detail: `web_write_shot_html 参数互斥：\`template\` 不能与 ${conflicts.join('、')} 同传。`
                + '只传 `{ shotId, template, shotSeconds? }` 即可（或去掉 template 改传完整 html 自写）',
            })
          }
        }
        if (hasPatch) {
          const conflicts: string[] = []
          if (rawHtml.trim() !== '') conflicts.push('`html`（patch 改现有页面，与整份覆盖写二选一）')
          if (scriptInput !== undefined) conflicts.push('`script`（3D 脚本重写请传整份 html/script；patch 只改现有 HTML）')
          if (conflicts.length > 0) {
            throwError('CS-WEB-004', {
              detail: `web_write_shot_html 参数互斥：\`patch\` 不能与 ${conflicts.join('、')} 同传。`
                + '改几处用 `patch`，重写整页用 `html`（二选一）',
            })
          }
        }
        if (rawHtml.trim() === '' && !hasTemplate && !hasPatch) {
          throwError('CS-WEB-004', {
            detail: 'web_write_shot_html 需要 `html`（完整 HTML 字符串）或 `template`（脚本镜模板名 `ev-<slug>`）或 `patch`（改已有页面的几处）之一',
          })
        }
        const projectId = await deps.resolveProjectId(deps.registry, exec.agent?.session.header.cwd)
        // CV-500 P0-1：盘路径统一走 registry 解析的项目目录（标题 sanitize），不拿 projectId 拼。
        const projectDir = deps.registry.projectDir(projectId)
        await assertShotIdInStoryboard(deps, projectId, shotId)
        // P0-3：局部补丁在**写盘之前**整批试算 —— 任一未命中 / 多处命中直接拒收，文件一字不动。
        let patchedHtml: string | undefined
        let patchNote = ''
        if (hasPatch) {
          const paths = shotPaths(projectDir, projectId, shotId)
          const current = await readFile(paths.htmlPath, 'utf8').catch(() => undefined)
          if (current === undefined) {
            throwError('CS-WEB-004', {
              detail: `该镜还没有 HTML（${paths.htmlPath}）—— \`patch\` 只能改已有页面；首写请传完整 \`html\``,
            })
          }
          const patched = applyHtmlPatch(current, patchEdits)
          if (!patched.ok) throwError('CS-WEB-004', { detail: `${patched.note}（文件未改动）` })
          patchedHtml = patched.html
          patchNote = patched.note
        }
        const canvas = parseCanvas(a.width, a.height)
        // 脚本镜模板白名单 / 画幅校验：全部在写盘之前完成，失败不落盘。
        let resolvedTemplate: LoadedThreeTemplate | undefined
        if (hasTemplate) {
          resolvedTemplate = await resolveThreeTemplate(templateName)
          if (canvas !== undefined
            && (canvas.width !== THREE_TEMPLATE_CANVAS.width || canvas.height !== THREE_TEMPLATE_CANVAS.height)) {
            throwError('CS-WEB-004', {
              detail: `脚本镜模板画幅固定 ${String(THREE_TEMPLATE_CANVAS.width)}×${String(THREE_TEMPLATE_CANVAS.height)}（首轮不支持改画幅）：`
                + `收到 width=${String(canvas.width)} height=${String(canvas.height)}。去掉 width/height 按模板原画幅写入`,
            })
          }
        }
        // 首写 vs 改稿：一次通过率的分母只算首写（写十遍才过不等于十镜）。
        const firstWrite = !existsSync(join(shotPaths(projectDir, projectId, shotId).dir, 'index.html'))
        // L3 改稿闭环：写入前读该镜改稿预算，回执置顶报「第几次/失败几次/是否触上限」。
        // 软提示不拦截（铁律：预检 FAIL 也要写），但要让 agent 看见自己在不在打转。
        const budget = judgeRewriteBudget(await readMetrics(projectDir), shotId)
        const script = scriptInput
        const dataJson = resolvedTemplate === undefined
          ? normalizeObjectContainerParam('dataJson', a.dataJson, '{ "键": "值" }')
          : undefined
        // audio-first（PR1）：缺省取故事板当前镜长（TTS 实测回写后的权威值）；
        // 2026-12-22：已配旁白实测的镜（narrationMeasuredSec > 0）镜长已锁定 —— 显式 shotSeconds
        // 不采用（禁止把实测镜长改回去）；未实测的镜仍允许显式指定。
        const explicitSeconds = parseShotSeconds(a.shotSeconds, 'shotSeconds')
        const sbShotInfo = await storyboardShotDurationInfoOf(deps, projectId, shotId)
        const storyboardSeconds = sbShotInfo.duration
        const measuredLocked = sbShotInfo.measuredSec !== undefined
        let effectiveSeconds = explicitSeconds ?? storyboardSeconds
        if (measuredLocked && storyboardSeconds !== undefined) effectiveSeconds = storyboardSeconds
        // 模板实例化：Host 读取模板 HTML，替换 body[data-shot-seconds]，后续写盘/预检/回执走同一套路径。
        let html = patchedHtml ?? rawHtml
        let templateSeconds: number | undefined
        if (resolvedTemplate !== undefined) {
          let targetSeconds = effectiveSeconds
          if (targetSeconds === undefined) {
            const declared = typeof resolvedTemplate.entry.duration === 'number' && resolvedTemplate.entry.duration > 0
              ? resolvedTemplate.entry.duration
              : Number(/data-shot-seconds\s*=\s*["']([0-9.]+)["']/u.exec(resolvedTemplate.html)?.[1] ?? Number.NaN)
            if (!Number.isFinite(declared) || declared <= 0) {
              throwError('CS-WEB-004', {
                detail: `模板 ${resolvedTemplate.entry.name} 缺默认镜长（catalog.duration / data-shot-seconds 都没有），请显式传 shotSeconds`,
              })
            }
            targetSeconds = declared
          }
          html = applyShotSecondsDeclaration(resolvedTemplate.html, targetSeconds)
          templateSeconds = targetSeconds
        }
        const result = await writeShot({
          projectDir,
          projectId,
          shotId,
          currentProjectId: projectId,
          html,
          ...(script === undefined ? {} : { script }),
          ...(dataJson === undefined ? {} : { data: dataJson }),
          ...(resolvedTemplate === undefined
            ? (effectiveSeconds === undefined ? {} : { shotSeconds: effectiveSeconds })
            : (templateSeconds === undefined ? {} : { shotSeconds: templateSeconds })),
          ...(resolvedTemplate === undefined
            ? (canvas === undefined ? {} : { canvas })
            : { canvas: { width: THREE_TEMPLATE_CANVAS.width, height: THREE_TEMPLATE_CANVAS.height } }),
          ...(a.fps === undefined ? {} : { fps: Number(a.fps) }),
          via: hasPatch ? 'patch' : 'write',
        })
        // 实测锁定的镜：页面上若自己写了不同的 data-shot-seconds，统一改回故事板实测值
        // （否则页面声明与权威镜长分叉，渲染仍按故事板锁值，但读页面的人会误判）。
        if (measuredLocked && storyboardSeconds !== undefined) {
          await updateShotSecondsDeclaration({
            projectDir, projectId, shotId, shotSeconds: storyboardSeconds,
          }).catch(() => null)
        }
        void recordMetricsEvent(deps.registry.projectDir(projectId), {
          ts: Date.now(), kind: 'write', shotId, ok: result.ok, firstWrite,
          ...(result.ok ? {} : {
            failedRules: result.preflight.results
              .filter((entry) => !entry.skipped && !entry.ok && entry.severity === 'error')
              .map((entry) => entry.id),
          }),
        })
        const lines = [
          ...(budget.note === '' ? [] : [budget.note]),
          result.note,
          `落点：\`${result.shotDir}\`（HTML ${String(result.htmlBytes)}B${result.dataBytes === 0 ? '' : ` · data.json ${String(result.dataBytes)}B`}`
            + `${result.scriptBytes === 0 ? '' : ` · 内联脚本 ${String(result.scriptBytes)}B`}）`,
        ]
        if (hasPatch) {
          lines.push(`🔧 补丁写入：${patchNote}（走与整份写入同一套预检 / 绑定摘要 / 指纹；无需 bash/sed/edit 直改）`)
        }
        if (result.bindings !== undefined) lines.push(result.bindings.note)
        // 模板实例化回执：模板名 + 上游来源标识 + 最终镜长 + 逐条预检（WN-07 是预期 warning）。
        if (resolvedTemplate !== undefined) {
          const entry = resolvedTemplate.entry
          const title = entry.titleZh ?? entry.titleEn ?? ''
          lines.push(
            `固定场景镜：\`${entry.name}\`（来源：${templateSourceLabel(entry)}${title === '' ? '' : ` · ${title}`}）`,
            `最终 data-shot-seconds：${String(templateSeconds ?? '')}s（已写入 body 声明；页内 renderAt 按它等比映射到模板原场景时长）`,
            `题材匹配检查：适用 ${(entry.topicMatch ?? []).join(' / ') || '（未登记）'}；不适用 ${(entry.notFor ?? []).join(' / ') || '（未登记）'}；场景分段 ${(entry.sceneBeats ?? []).join('；') || '（未登记）'}。题材不匹配不要硬套——改自写或不用。`,
            preflightRuleSummary(result.preflight),
          )
        }
        // audio-first：镜时长与故事板（TTS 实测回写后的权威值）对齐提示。
        if (storyboardSeconds !== undefined) {
          if (explicitSeconds === undefined) {
            lines.push(`⏱ 镜时长缺省取故事板当前镜长 ${storyboardSeconds.toFixed(2)}s（audio-first：TTS 实测回写值；页面 data-shot-seconds 请与之一致）。`)
          } else {
            const overrideNote = shotSecondsOverrideNote({ explicitSeconds, storyboardSeconds, measuredLocked, action: '写入' })
            if (overrideNote !== undefined) lines.push(overrideNote)
          }
        }
        // 2026-12-26（W0 强化 P1-2）：该镜有旁白规划但尚未跑 W0 —— 镜长只是估算占位，
        // 先旁白后写 HTML 可避免 CSS 硬编码秒数后因实测镜长变化重改重渲。
        if (!measuredLocked && sbShotInfo.hasNarrationLine === true) {
          lines.push(`⏳ 该镜旁白尚未实测（W0 未跑）：当前镜长 ${storyboardSeconds === undefined ? '（未定）' : `${storyboardSeconds.toFixed(2)}s`} 只是估算占位；`
            + '建议先 `tts_narration` 合成旁白（实测 + 0.7s 尾自动锁定镜长）再写 HTML，CSS 动画请读 `data-shot-seconds` 相对排布，镜长变化无需重改。')
        }
        // 3D 脚本镜的改稿闭环：WN-10 的错误要连「怎么改」一起回，不能只报规则 id。
        // 这样 agent 拿到回执就知道改 script 参数重传，而不是去改 html 里的 <script>。
        const scriptFailed = result.preflight.results.some(
          (entry) => entry.id === 'WN-10' && !entry.skipped && !entry.ok && entry.severity === 'error',
        )
        lines.push(...(result.ok
          ? [resolvedTemplate !== undefined
            ? '下一步：先 `web_preview_open({ shotId, atFrame })` 看三帧（0 / 中段 / 末段前）—— 回执给三张 PNG 路径，用 `read_image` 逐张核对构图与画面英文标签是否违和 → 定稿直接 `web_render_shot({ shotId, quality: "high" })` 一次出片（缺省就是 high，含评审拼版图；**不要先渲 draft**）。多镜成片用 `web_render_timeline({ shotIds, quality: "high", ... })`。'
            : script === undefined
              ? '下一步：先 `web_preview_open({ shotId, atFrame })` 看三帧（0 / 中段 / 末段前）—— 回执给三张 PNG 路径，用 `read_image` 逐张核对构图与画面英文标签是否违和 → 定稿直接 `web_render_shot({ shotId, quality: "high" })` 一次出片（缺省就是 high，含评审拼版图；**不要先渲 draft**）。多镜成片用 `web_render_timeline({ shotIds, quality: "high", ... })`。'
              : '下一步：先 `web_preview_open({ shotId })`（回执给三张 PNG 路径，`read_image` 核对）；定稿直接 `web_render_shot({ shotId, quality: "high" })` 一次出片（3D 脚本有问题会在渲染回执里点名 frame + reason，改 `script` 参数重写即可；不要先渲 draft）。']
          : [
            '**该镜当前不会被渲染**（预检有 error）。逐条改完再写一次即可 —— 不要为了过预检把 `data-bind` 删掉改成硬编码文案。',
            ...(scriptFailed
              ? ['3D 脚本违反 WN-10 接口契约：改 `script` 参数重传（不是改 html）。只暴露 `renderAt(t)`、不碰 `currentTime`/`postMessage`、renderer 固定 `antialias:false`。']
              : []),
            ...((): string[] => {
              const fixLines = preflightFixLines(result.preflight, 'error')
              return fixLines.length === 0
                ? []
                : ['**按规则给的最小修法（照改后重写同一 shotId）**：', ...fixLines]
            })(),
            ...((): string[] => {
              const warnLines = preflightFixLines(result.preflight, 'warning')
              return warnLines.length === 0
                ? []
                : ['质量 warning（不挡渲染，但画面会错；顺手一起改）：', ...warnLines]
            })(),
          ]))
        return { text: lines.join('\n') }
      },
    }),
    defineTool({
      name: 'web_render_shot',
      description:
        '**渲染一镜 HTML 成 mp4**（web-native 路线专用）。'
        + '流程：预检 → 隐藏窗口逐帧 seek + 截帧 → 随包 ffmpeg 编码 → 回执。**预检有 error 时不启动渲染**'
        + '（先在 `web_write_shot_html` 的回执里改完再渲）。'
        + '**路由（§2.4，先判再动手）**：' + WEB_ROUTE_SUMMARY
        + '**输出尺寸按项目输出规格（创建页选择的画幅+清晰度；缺省 1080P）**：`width`/`height` 只决定设计画布，最终成片会缩放到项目规格尺寸；`quality` 只控编码质量/采集倍率，不会把 1080P 变成 4K。'
        + '回执含七字段：预检结果 / 帧数 / 时长真值 / 产物路径 / 实际编码分辨率 / 码率 / 路线标注。'
        + '`quality`: `high`（默认，2x 采集超采样 / crf18）/ `standard`（2x 采集超采样 / crf23）/ `draft`（1x 采集 / crf23，仅临时看节奏）；三者成片尺寸均按项目输出规格。'
        + '**定稿一次到位**：预览构图用 `web_preview_open`（不产 mp4，约 2–3s 出三帧 PNG 供 `read_image` 看）；定稿直接缺省 high 一次出片（含抽帧评审拼版图，可 `read_image` 核对 acceptance：只读观察、不据此重渲）—— **不要「先 draft 再 high」**（真机 session-3db418cc 3 镜多渲 5 次 draft 白花 ~2.5 分钟）。'
        + '取消（用户中断）会释放窗口、终止 ffmpeg 并清掉半截产物，直接重跑即可。'
        + '**无变更不重渲**：三份源文件 + 渲染参数（含输出尺寸）指纹未变时复用上一次成片（不新增版本节点），回执说明；确需重渲传 `force:true`。',
      parameters: {
        shotId: { type: 'string' as const, description: '镜 id（须先由 web_write_shot_html 写过）' },
        quality: { type: 'string' as const, description: 'high | standard | draft（缺省 high）。预览用 web_preview_open，不要用 draft 替代预览；定稿一次 high 出片，不要 draft→high 重复渲' },
        shotSeconds: { type: 'number' as const, description: '可选：镜时长（秒），须与 data.json 的绑定一致；缺省读页面 data-shot-seconds。**该镜已有旁白实测时忽略显式传入**（以故事板锁定值为准）；未实测镜与故事板镜长不同时按传入值渲染并给 ℹ 提示' },
        width: { type: 'number' as const, description: '可选：设计画布宽（缺省用页面 data-canvas；不是成片输出分辨率，成片尺寸按项目输出规格）' },
        height: { type: 'number' as const, description: '可选：设计画布高（不是成片输出分辨率）' },
        fps: { type: 'number' as const, description: '可选：帧率（缺省 30；成片按项目输出规格）' },
        withCover: { type: 'boolean' as const, description: '可选：是否顺手出首帧 PNG 做空白自检（缺省 true；PNG 落盘给回执路径，不落画布节点）' },
        withSnapshot: {
          type: 'boolean' as const,
          description: '可选：是否出抽帧评审拼版图（缺省 true，约 +1s；拼版图 ≤25 格，人眼一次扫完接缝与残影）',
        },
        shards: {
          type: 'number' as const,
          description: '可选：分片并行数（缺省 1 = 单实例）。≥2 时按帧区间并行渲染再拼接；'
            + '只在你确实要压墙钟时传 —— 拼接路径尚未真机验收，不值得分片时会被自动回落到单实例',
        },
        force: {
          type: 'boolean' as const,
          description: '可选：源码未变时也强制重渲（缺省 false）。默认对 index.html + data.json + tokens.css 做指纹，'
            + '未变则复用上一次成片并回执说明，不再写新版本节点',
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
        await assertShotIdInStoryboard(deps, projectId, shotId)
        const quality = parseRenderQuality(a.quality)
        // 画幅三处必须同源：shell 的 `?w=&h=`、渲染计划的画幅、回执里写的画幅。
        // 显式参数 > 页面 `data-canvas` 声明 > 出厂 1920×1080（`DEFAULT_CANVAS`）。
        // 写死 1920×1080 会让竖屏镜在横屏 iframe 里渲染 —— 几何断言过得去，画面是裁的。
        const explicitCanvas = parseCanvas(a.width, a.height)
        const declaration = await readShotDeclaration({ projectDir, projectId, shotId })
        const canvas = explicitCanvas ?? declaration.canvas ?? DEFAULT_CANVAS
        const outputSpec = await resolveProjectOutputSpec(deps, projectId, canvas)
        const outputSize = { width: outputSpec.width, height: outputSpec.height }
        const fps = a.fps === undefined ? outputSpec.fps : Number(a.fps)
        // 镜时长只解析一次：原来在 request 里调了两次 parseShotSeconds，分片分支还要用第三次。
        // 2026-12-22：该镜已有旁白实测（narrationMeasuredSec > 0）⇒ 镜长锁定以故事板为准，
        // 显式 shotSeconds 不采用（防止渲染参数把实测镜长改回去）。
        const measuredInfo = await storyboardShotDurationInfoOf(deps, projectId, shotId)
        const measuredLocked = measuredInfo.measuredSec !== undefined
        const storyboardLockedSeconds = measuredLocked ? measuredInfo.duration : undefined
        const explicitShotSeconds = parseShotSeconds(a.shotSeconds, 'shotSeconds')
        const resolvedShotSeconds = storyboardLockedSeconds ?? (explicitShotSeconds ?? declaration.shotSeconds)
        const withCover = a.withCover !== false
        const withSnapshot = a.withSnapshot !== false
        const paths = shotPaths(projectDir, projectId, shotId)
        // 产物落项目 `build/web-native/`（与成片同处，交付卡能直接指过去）。
        const outDir = join(deps.registry.projectDir(projectId), 'build', 'web-native')
        const outputPath = join(outDir, `${shotId}.mp4`)
        const coverPath = join(outDir, `${shotId}.png`)
        const shellUrl = shellUrlOf(baseUrlOf(deps.port), projectId, shotId, canvas)
        // W3 强化 P0-3：盘上 index.html 与「最近一次管线写入台账」比对 —— 不一致 = 被 bash/sed/edit
        // 直改过（绕过 WN 预检与绑定摘要）。台账缺失判不出，不报。
        const currentHtmlText = await readFile(paths.htmlPath, 'utf8').catch(() => undefined)
        const externalEdit = judgeExternalEdit({
          ledger: await readWriteLedger(projectDir, shotId),
          currentSha: currentHtmlText === undefined ? undefined : sha256OfText(currentHtmlText),
          shotId,
        })

        // CV-502 · C：三份源文件 + 渲染参数的指纹。失败一律 fail open（算不出就照旧渲），
        // 命中则复用上一次成片并**直接返回** —— 后面的绑卡 / 版本链 / 指标计数都不该发生。
        const forceRerender = a.force === true
        const fingerprint = await computeRenderFingerprint(paths, {
          shotId,
          quality: quality.quality,
          fps,
          shotSeconds: resolvedShotSeconds,
          canvas,
          outputSize,
        }).catch(() => null)
        const previous = await readRenderFingerprint(outputPath).catch(() => undefined)
        const reuse = judgeRenderReuse({
          fingerprint,
          previous,
          outputExists: existsSync(outputPath),
          force: forceRerender,
        })
        if (reuse.reuse) {
          return { text: `${reuse.note}\n产物：\`${outputPath}\`（本次零渲染、零新增版本节点）` }
        }

        const renderDeps = {
          createWindow: createRenderWindowFactory(),
          displayDpr: displayScaleFactor(),
          ffmpegPath: resolveFfmpegPath(),
          // 渲染细节走宿主日志（`[canvas-studio]` 前缀便于真机 grep），不回灌工具回执。
          log: (message: string) => { console.info(message) },
        }
        const renderRequest = {
          projectDir,
          projectId,
          shotId,
          canvas,
          outputSize,
          fps,
          ...(resolvedShotSeconds === undefined ? {} : { shotSeconds: resolvedShotSeconds }),
          // quality 归一后是确定值（未识别时回落 high 并带 fellBack 标记，见 parseRenderQuality）。
          quality: quality.quality as RenderQuality,
          shellUrl,
          outputPath,
          ...(withCover ? { coverPath } : {}),
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
        }
        // T-30 分片并行：**默认关**（用户 2026-12-03 拍板）。只有显式传 shards≥2 才走 ——
        // 拼接路径还没真机验收过，默认开等于让所有长片去承担一个没验过的风险。
        const shardCount = parseShardCount(a.shards)
        const outcome = shardCount >= 2 && resolvedShotSeconds !== undefined
          ? await renderShotSharded({
              request: renderRequest,
              deps: renderDeps,
              shardCount,
              fps,
              ffmpegPath: renderDeps.ffmpegPath,
              ...(exec.signal === undefined ? {} : { signal: exec.signal }),
            })
          : await renderShot(renderRequest, renderDeps)

        // CV-502 · J3：同一镜渲到第 6 次就提示（D7：只提示不拦截）。
        // 在本次渲染**之前**读 —— 含本次的次数由 judgeRenderBudget 内部 +1。
        const renderBudget = judgeRenderBudget(await readMetrics(deps.registry.projectDir(projectId)), shotId)
        const lines: string[] = []
        let snapshotNote: SnapshotReview | undefined
        if (quality.fellBack) lines.push(`⚠ 未识别的 quality（${String(a.quality)}），已按 high 处理`)
        if (externalEdit.external) lines.push(externalEdit.note)
        if (!outcome.started) {
          // 预检现在挡下了：旧缓存必须清掉，否则下次源文件修好后 mp4 仍在、指纹仍是旧值，
          // 会被误当成「源码未变」复用一份本不该存在的片。
          await clearRenderFingerprint(outputPath).catch(() => {})
          lines.push(outcome.note)
          lines.push(`（镜页仍在 \`${paths.dir}\`，改完再调 \`web_render_shot\` 即可 —— 本轮没有启动渲染，零耗时）`)
          return { text: lines.join('\n') }
        }
        if (renderBudget.exceeded) lines.push(renderBudget.note)
        // 只有真启动过渲染才记事件：预检挡下的不算「渲染尝试」，否则渲染次数会被预检失败撑大。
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
          // CV-502 · J4：从本批起把档位落进事件，历史产物才不用再按分辨率猜。
          quality: quality.quality,
        })
        if (outcome.receipt !== undefined) {
          lines.push(...receiptLines(outcome.receipt))
        } else {
          lines.push(outcome.note)
        }
        // 2026-12-22：显式 shotSeconds 与故事板镜长不一致时给一句说明（已实测镜不采用 / 未实测镜 ℹ 提示）。
        const shotSecondsNote = shotSecondsOverrideNote({
          explicitSeconds: explicitShotSeconds,
          storyboardSeconds: measuredInfo.duration,
          measuredLocked,
          action: '渲染',
        })
        if (shotSecondsNote !== undefined) lines.push(shotSecondsNote)
        if (quality.quality === 'draft' && outcome.ok) {
          lines.push('（draft 草稿档：只用于临时看节奏/排查；定稿成片请直接 `web_render_timeline({ shotIds, quality: "high", ... })` —— 它只把草稿镜按 high 重渲、正式档复用，不必逐镜再调 `web_render_shot high`。）')
        }
        // CV-502 · J1：封面就是第 0 帧，顺手判「画面是不是空的」（D3：<2% 只 warning）。
        // W3 强化 P0-2：页面声明了 `data-open-black` 就按有意黑场放行（不再反复告警）；
        // 回执把首帧图路径直接挂在自检行上 —— 不必等绑卡成功才给路径，随时 `read_image` 核对。
        if (withCover && existsSync(coverPath)) {
          const cover = measureCoverageOfPng(await readFile(coverPath))
          if (cover !== undefined) {
            const verdict = judgeFrameCoverage(
              cover,
              '首帧',
              declaration.openBlack === undefined ? {} : { openBlack: declaration.openBlack },
            )
            lines.push(`**首帧自检**：${verdict.note}（首帧图：\`${coverPath}\`，可 \`read_image\` 核对）`)
          }
        }
        if (outcome.cancelled) lines.push('（已取消：窗口与子进程都已清理，该镜未产出。）')
        // 读一遍镜页：拍点数（抽帧评审的抽样点）与 data.json 是否真存在，都要从这里看。
        const back = await readShot({ projectDir, projectId, shotId }).catch(() => undefined)
        // L3 闭环：3D 镜渲染失败（含 renderAt 抛错/缺入口 → seek ack.ok=false）
        // 时，把「改 script 参数重写」这个可照做的动作明确回给 agent。
        // ack 的 reason 已由 judgeSeekAck 透进 outcome.note（上面已回），这里只补动作。
        const isThreeShot = back?.html.includes('data-wn-three') === true
        if (isThreeShot && outcome.receipt !== undefined && !outcome.ok && !outcome.cancelled) {
          lines.push('**3D 脚本镜渲染未过**：上面的 seek 失败带 frame 与 reason —— 改 `script` 参数重写该镜（'
            + '确认 `renderAt(t)` 是纯函数、不碰 `currentTime`、renderer 固定 `antialias:false`），不要改 html 里的脚本。')
        }
        // T-33：抽帧评审（§5.4）。只出拼版图，不做自动阈值 —— WN 判「能不能渲」，
        // 好不好看靠人眼一次扫完。失败不断链：渲染已经成功，图出不来只是少一个入口。
        const snapshotPath = join(outDir, `${shotId}-snapshot.jpg`)
        // CV-502 · N4：大格图（2×2 @960px）与手机口径小图各司其职。
        const largeSnapshotPath = join(outDir, `${shotId}-snapshot-large.jpg`)
        const beatCount = countBeats(back?.html ?? '')
        if (outcome.receipt !== undefined && withSnapshot) {
          const review = await reviewShotSnapshot({
            sourcePath: outputPath,
            outPath: snapshotPath,
            largeOutPath: largeSnapshotPath,
            sourceSize: { width: outcome.receipt.width, height: outcome.receipt.height },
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
          // CV-500 B3-1：web-native **不把 `segmentRef` 当硬闸**。
          //
          // 真机 session-319fdb6e：纯 web-native 片没有 `build/spec.json` 的 `sections`、
          // 也没有 manifest `meta.segments`（`spec-sections.ts` 原注释就预警过「纯 web-native
          // 的片子永远没有段指针」），于是每一镜的回执都是「segmentRef 为空」，模型只好手工
          // `attach_canvas_asset` 绑了 6 次。段指针是「对着这张卡改一段」的前提，不是
          // 「这一镜有产物」的前提 —— HTML 镜的事实源是盘上的镜页，不是 spec 段。
          //
          // 所以只要求「找得到这一镜的分镜卡」（标题镜号对位），`sbRef` 缺失仍然只提示。
          // 绝不为消警告去伪造 `spec:sN`：编出来的段指针会让「改一段」改到不存在的段。
          const pointer = judgeShotCardPointer(
            nodes as readonly { id: string; title?: string; toolName?: string; segmentRef?: string; sbRef?: string }[],
            shotId,
            { requireSegmentRef: false },
          )
          if (!pointer.ok) {
            lines.push(`⚠ 未绑分镜托盘：${pointer.issues.join('；')}`, `修法：${pointer.fixHint ?? ''}`)
          } else {
            // 绑托盘一律用**分镜卡 id**，不再把镜号回传给 `attach_canvas_asset`：故事板镜 id 是
            // `S{场次}-Sh{场内镜序}`，镜号与它是两套坐标，来回换算就是「绑错托盘」的温床
            // （2026-12-15 冰块气泡会话：S2-Sh1/S3-Sh1 的尾数字都是 1 ⇒ 全绑到分镜 1）。
            const trayRef = pointer.cardId ?? ''
            const trayLabel = pointer.shotNo === undefined
              ? `分镜卡 \`${String(pointer.cardId)}\``
              : `分镜 ${String(pointer.shotNo)}`
            if (pointer.issues.length > 0) {
              // sbRef 缺失这类「提示级」问题照旧说出来，但不能挡住绑卡。
              lines.push(`· 分镜卡已对位（\`${String(pointer.cardId)}\` → ${trayLabel}）：${pointer.issues.join('；')}`)
            }
            try {
              const bound = await attachCanvasAsset(deps.registry, projectId, {
                path: outputPath,
                kind: 'video',
                title: `${shotId} 成片`,
                shotRefs: [trayRef],
                // P1：标记这是 web-native 逐镜 HTML 渲染出的单镜片段（代码片段卡判据）。
                videoRoute: { route: 'web-native', scope: 'shot', shotId },
              }, { ...(exec.signal === undefined ? {} : { signal: exec.signal }) })
              // CV-502 · T1：新成片落卡后补版本链（旧成片 + 伴随图一起取代）。
              // 只在这条「按分镜渲染」的路径上做；手工 attach_canvas_asset 不自动取代。
              let versionNote = '版本链未写入'
              const cardId = pointer.cardId
              if (cardId !== undefined) {
                try {
                  const canvasBefore = await deps.registry.readCanvas(projectId)
                  const facts = { shotId, shotCardIds: [cardId], newVideoId: bound.nodeId }
                  const plan = planRenderVersion(canvasBefore.nodes, facts)
                  await deps.registry.mutateCanvasNodes(projectId, (nodes) => applyRenderVersion(nodes, facts, plan))
                  versionNote = renderVersionNote(plan)
                } catch (cause) {
                  versionNote = `版本链写入失败（不影响产物）：${cause instanceof Error ? cause.message : String(cause)}`
                }
              }
              lines.push(`已绑分镜托盘：\`${bound.nodeId}\` → ${trayLabel}（${versionNote}）`)
              if (withCover && existsSync(coverPath)) {
                // 2026-12-22 用户验收：首帧封面不再落成画布节点（分镜托盘只留成片）。
                // PNG 仍落盘供上面的 `measureCoverageOfPng` 首帧自检，回执直接给磁盘路径。
                lines.push(`首帧封面已出：\`${coverPath}\`（首帧自检用；不落画布）`)
              }
              if (snapshotNote !== undefined) {
                // 2026-12-21 用户验收：抽帧评审拼版图 / 2×2 评审大图是 **agent 核对 acceptance 用** 的
                // 伴随图（CV-507：只读观察、不据此重渲），不再落成画布节点 —— 用户不需要在分镜
                // 托盘里看到它们。文件仍落盘（`build/web-native/<shotId>-snapshot*.jpg`），回执直接
                // 给磁盘路径，agent 照旧 `read_image(file_path=…)` 对照 acceptance 逐条核对。
                lines.push(`抽帧拼版图已出：\`${snapshotPath}\`（agent 核对 acceptance 用：只读观察、不据此重渲；不落画布）`)
                // CV-502 · Q3：大格图看「要素是否可见 / 几何是否成立」，缩略图看不清不等于没问题。
                if (snapshotNote.largeMontagePath !== undefined) {
                  lines.push(`评审大图已出：\`${largeSnapshotPath}\`（单格 960px，看原分辨率关键区；agent 核对 acceptance 用：只读观察、不据此重渲；不落画布）`)
                }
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
        // CV-502 · J5：回执统一两段式，说清「机器判了什么、人眼还要判什么」。
        if (outcome.receipt !== undefined) {
          lines.push(
            '',
            '**机器已判**：预检 / 帧数与时长真值 / 首帧有效像素（<2% 已告警）'
              + `${snapshotNote === undefined ? '' : ' / 抽帧拼版图已生成'}`,
            '**人眼只判**：要素是否可见 / 几何是否成立（看原分辨率关键区或大格图；缩略图看不清 ≠ 没问题）',
          )
        }
        // W3 强化 P1-2：成功回执末行把「先看三帧再渲 + patch 改稿」再点一次 —— 预览闸门
        // 与改稿纪律不能只躺在文档里（W3 5 会话 52 次非最终渲染 = 43.7 分钟，大半是拿渲染当预览）。
        if (outcome.ok && outcome.receipt !== undefined) {
          lines.push('**下次先看三帧再渲**：改稿用 `web_write_shot_html({ shotId, patch: [{ find, replace }] })`（不用 bash/sed 直改）→ `web_preview_open({ shotId })` 拿三张 PNG 路径 → `read_image` 逐张看 → 没问题再 `web_render_shot`（缺省 high，不先渲 draft）。')
        }
        // 只有成功产出才记指纹；失败 / 取消清掉旧指纹，绝不把半截片留给下一次复用。
        if (fingerprint !== null) {
          if (outcome.ok) {
            await writeRenderFingerprint(outputPath, fingerprint, { shotId, now: () => Date.now() }).catch(() => {})
          } else {
            await clearRenderFingerprint(outputPath).catch(() => {})
          }
        }
        return { text: lines.join('\n') }
      },
    }),
    defineTool({
      name: 'web_preview_open',
      description:
        '**打开某一镜的预览并截三帧静帧图**（改完 HTML 想先看一眼，不想先渲 2 分钟时用）。'
        + '复用渲染窗口只 seek + 截 PNG（不建编码器、不调 ffmpeg，约 2–3s）⇒ 回执给出 0 / 中段 / 末段前三张 PNG 的绝对路径，'
        + '**直接 `read_image` 逐张看**（构图、画面英文标签是否违和、是否空拍）；首帧顺手算有效像素占比（< 2% 告警）。'
        + '同时返回该镜的预览地址（宿主 shell 页 + 沙箱 iframe）与画幅/帧数；`atFrame` 可指定停在第几帧。'
        + '预览与成片吃**同一份下发内容**（seek runtime 由路由注入）⇒「预览第 N 帧 = 成片第 N 帧」成立。'
        + '边界：预览不产生 mp4（也不触发版本链）；要成片仍须 `web_render_shot`。',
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
          properties: { text: { type: 'string' as const, description: '预览地址 + 画幅 + 三帧静帧路径与首帧自检 + 该镜现状（是否过了预检）' } },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as Record<string, unknown>
        const shotId = typeof a.shotId === 'string' ? a.shotId.trim() : ''
        if (shotId === '') throwError('CS-WEB-004', { detail: 'web_preview_open 缺 shotId' })
        const projectId = await deps.resolveProjectId(deps.registry, exec.agent?.session.header.cwd)
        const projectDir = deps.registry.projectDir(projectId)
        await assertShotIdInStoryboard(deps, projectId, shotId)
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
        // CV-502 · N5：预览不经过渲染前预检 —— 这里补一次注入自检，用户点开前就知道会不会满屏 `___`。
        const recheck = await recheckShot({ projectDir, projectId, shotId }).catch(() => undefined)
        // W3 强化 P0-1：三帧静帧（只 seek + 截 PNG，不编码 mp4）。失败不影响预览地址回执。
        const stillsRequest: PreviewStillsRequest = {
          projectDir,
          projectId,
          shotId,
          canvas,
          fps,
          ...(declaration.shotSeconds === undefined ? {} : { shotSeconds: declaration.shotSeconds }),
          ...(declaration.openBlack === undefined ? {} : { openBlack: declaration.openBlack }),
          shellUrl: shellUrlOf(baseUrlOf(deps.port), projectId, shotId, canvas),
        }
        let stills: PreviewStillsOutcome
        try {
          const probe = deps.previewStills ?? probePreviewStills
          const stillsDeps: PreviewStillsDeps = {
            createWindow: createRenderWindowFactory(),
            displayDpr: deps.previewStills !== undefined ? 1 : displayScaleFactor(),
            log: (message: string) => { console.info(message) },
          }
          stills = await probe(stillsRequest, stillsDeps)
        } catch (cause) {
          stills = {
            ok: false,
            stills: [],
            elapsedMs: 0,
            note: `静帧探测不可用：${cause instanceof Error ? cause.message : String(cause)}`,
          }
        }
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
            ...(recheck?.htmlExists === true ? [recheck.compact] : []),
            ...previewStillsLines(stills),
            '改完 HTML 重新 `web_write_shot_html` 再 `web_preview_open` 截三帧 `read_image` 核对（不用重渲）；三帧都没问题再直接 `web_render_shot({ shotId, quality: "high" })` 一次出片（缺省就是 high，含评审拼版图；**不要先渲 draft 再 high**）。',
          ].join('\n'),
        }
      },
    }),
    defineTool({
      name: 'web_render_timeline',
      description:
        '**把多镜 HTML 串成一条成片**（web-native 路线；不走 `compose_video`，避免 25fps 重采样）。'
        + '逐镜：已有 mp4 就用现成的（`index.html` / `data.json` / `tokens.css` 任一改过就重渲），缺的当场渲（等同 `web_render_shot`）；'
        + '然后画面轨 `-f concat -c copy` 零重编码拼接。'
        + '判据：成片总时长 = 各镜之和 ±1 帧；帧率与分辨率必须全一致（混了 1x 降级镜会点名拒跑）。'
        + '**边界：只接纯 web-native 片**（不认 Remotion 产物）；'
        + '与 Remotion 镜混排的成片由拼装层统一拼（`attach_canvas_asset` 带 `shotRefs` 入托盘 → 拼装层，§2.3）。'
        // CV-502 · S3：原描述把画面与音频写成两步（旁白/BGM 留给「后续混音」），与下面的参数和实现
        // （给了音源就地混音 + 自动校正响度）自相矛盾；真机 2026-12-04 模型推理里计划调用本工具，
        // 下一步却改走手写 ffmpeg。描述必须与实现说同一件事（一致性闸见 tests/web-native-contract-sync）。
        + '**音频就在本工具里加**：给了 `narrationPath` / `bgmPath`，拼接后就地混音，并把成片响度自动校正到 −16 LUFS / 真峰目标 −2 dBTP（交付闸 −1.5 dBTP）'
        + '（复测的是编码后的成片）；没给音源就是无声纯拼接。'
        + '拼完自动交付：`deliver/final.mp4` + `card.json`（时长断言、未决项登记都在这里），并自动把成片落成画布节点（`card.json` 的 `pointers.nodeId` 指向它，刷新画布即出现）。'
        + '⛔ **成片的拼片、混音、响度都交给本工具，不要自己用 ffmpeg 做** —— 手工管线会跳过响度判据、真峰复测与交付卡'
        + '（真机 2026-12-04：手工拼的成片真峰 −1.5 dBTP 超标）。'
        + '`tts_narration` 出的多段旁白：直接传 `narrations: [{ path, shotId }]`，工具按各镜起点自动落位'
        + '（与 `narrationPath` 互斥，单文件旁白仍走 `narrationPath`）；不要因为「旁白要拼接」就整条管线手写。'
        + '**字幕一次烧**：要成片硬字幕就传 `subtitles: [{ start, end, zh, en? }]`，拼片/混音完成后一次重编码烧进成片（veryfast，4K 43s 约 1 分钟）—— 不要另调 `subtitle_burn` 烧整片，更不要分镜烧字幕再 `compose_video`（会丢时间轴对齐）。'
        + '**输出规格**：成片画幅与分辨率按项目创建页锁定的输出规格（缺省 1080P）出片；逐镜统一缩放到同一输出尺寸后再拼，`quality` 只控采集/编码档（不会把 1080P 变 4K）。'
        + '**一次到位**：成片质量缺省 high —— 盘上尺寸不符合项目输出规格的旧镜会按规格自动重渲，符合规格且源文件未变的复用，**不必逐镜再调 `web_render_shot high`**。'
        + '**定稿后只调一次**：等旁白合成定稿（`tts_narration`）、BGM 定长（`music_generation` / `cut_audio`）与镜头 HTML 都定稿后再拼；`bgmVolume` 是创作比例、响度由工具自动校正到 −16 LUFS，不要为试响度反复混。'
        + '**内容没变不重拼**：镜片 / 旁白 / BGM / 字幕 / 参数与上次成片完全一致时直接返回上次交付摘要（0 耗时，`force: true` 强制重拼）；只改了 `build/PROGRESS.md`「已知未决」时只刷新交付卡（不重拼）。'
        + '回执已含 `deliver/final.mp4` 的实测时长 / 分辨率 / 响度 / 真峰，**无需再调 `media_probe`**（W6 已并入）。'
        + '给了旁白时会按镜窗口统计覆盖度（<60% 告警）；镜页声明了 `data-hook` 的，会按 CSS delay 检查出现时刻与旁白起点（偏差 >1s 告警）。'
        + '回执：每镜时长 / 总和 / 成片真值（ffprobe）/ 差几帧 / 分辨率 / 帧率 / 路线标注 / 混音与响度判据 / 交付。'
        + '**音频路径从哪拿**：`tts_narration` 回执的 `clips[i].nodeId` → 绝对路径 = `<项目目录>/assets/<nodeId>.mp3`（返回里没有 path 字段，按此规则拼）；`music_generation` 的 `nodeId` 同理拼 `bgmPath`。',
      parameters: {
        shotIds: {
          type: 'array' as const,
          items: { type: 'string' as const },
          description: '按播放顺序排列的镜 id（≥1；顺序即成片顺序，不是文件名的字典序）',
        },
        quality: {
          type: 'string' as const,
          description: 'high | standard | draft（缺省 high）。只控制采集倍率与编码质量；成片尺寸始终按项目输出规格，尺寸不符的旧镜会自动重渲',
        },
        fps: { type: 'number' as const, description: '可选：帧率（缺省 30，必须与各镜一致）' },
        outputName: { type: 'string' as const, description: '可选：成片文件名（缺省 timeline-<镜数>shots.mp4，缺 `.mp4` 扩展名会自动补，落在项目 build/web-native/）' },
        narrationPath: { type: 'string' as const, description: '可选：旁白音频**绝对路径**（单个文件）。给了就在拼接后混音，并把成片响度自动校正到 −16 LUFS / 真峰目标 −2 dBTP（交付闸 −1.5 dBTP）。多段旁白用 `narrations`，本参数只收单个文件；两者互斥。路径 = `<项目目录>/assets/<tts_narration 回执的 clips[i].nodeId>.mp3`' },
        narrations: {
          type: 'array' as const,
          items: { type: 'object' as const, additionalProperties: true },
          description: '可选：逐镜旁白数组（CV-502 · N1）—— 每项 `{ path, shotId }`，按 `shotId` 在 `shotIds` 里的镜起点自动落位。'
            + '`tts_narration` 的每段产物直接传进来即可，不必先手工拼成一个文件；与 `narrationPath` 互斥。'
            + '`path` 是**本地绝对路径**（`<项目目录>/assets/<clips[i].nodeId>.mp3`），不是 url / @ref / 节点 id；`shotId` = 该段 `shotRef`（须在 `shotIds` 里）。'
            + '同一镜只能给一段；旁白长于该镜会提示（不拦截、给出超窗百分比；代码路线 audio-first 下镜长已按 TTS 实测自动回写）',
        },
        subtitles: {
          type: 'array' as const,
          items: { type: 'object' as const, additionalProperties: true },
          description: '可选：成片字幕数组 `[{ start, end, zh?, en?, text? }]`（秒；`text` 是 `zh` 简写，与 `subtitle_burn` 同格式）。'
            + '给了就在拼片/混音完成后**一次**重编码烧进成片（veryfast，4K 43s 约 1 分钟），交付即带字幕版。'
            + '**不要**另调 `subtitle_burn` 烧整片，更不要分镜烧字幕再 `compose_video`。',
        },
        bgmPath: { type: 'string' as const, description: '可选：BGM 音频**绝对路径**（`<项目目录>/assets/<music_generation 回执的 nodeId>.mp3`，或 `cut_audio` 产物节点同理）' },
        bgmVolume: {
          type: 'number' as const,
          description: '可选：BGM 混音音量（缺省 0.35）——这是**人声与 BGM 的创作比例**，不是响度旋钮。'
            + '响度对齐（−16 LUFS / 真峰目标 −2 dBTP，交付闸 −1.5 dBTP）由 mux 在混完后自动校正，不需要你手调这个值；'
            + '调它只会改变旁白与 BGM 的相对大小',
        },
        force: {
          type: 'boolean' as const,
          description: '可选：强制重拼（缺省 false）。镜片 / 旁白 / BGM / 字幕 / 参数与上次成片完全一致时默认直接返回上次交付摘要（不重跑 concat/混音/烧字幕）；确需重拼时传 true',
        },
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
        const firstDeclaration = await readShotDeclaration({ projectDir, projectId, shotId: shotIds[0]! }).catch(() => undefined)
        const outputSpec = await resolveProjectOutputSpec(deps, projectId, firstDeclaration?.canvas ?? DEFAULT_CANVAS)
        const outputSize = { width: outputSpec.width, height: outputSpec.height }
        const fps = a.fps === undefined ? outputSpec.fps : Number(a.fps)
        const outDir = join(deps.registry.projectDir(projectId), 'build', 'web-native')
        const base = baseUrlOf(deps.port)
        const lines: string[] = []
        if (dup) lines.push('⚠ shotIds 里有重复镜：会按原样重复拼接（有意重复请忽略本行）')

        // CV-502 · N1：逐镜旁白（`{ path, shotId }`），与单文件 `narrationPath` 互斥。
        const narrationSpecs: { path: string; shotId: string }[] = []
        if (a.narrations !== undefined && a.narrations !== null) {
          if (!Array.isArray(a.narrations)) {
            throwError('CS-WEB-004', { detail: 'narrations 必须是数组，形如 [{ path, shotId }, …]：path = <项目目录>/assets/<tts_narration 回执 clips[i].nodeId>.mp3，shotId = 该段 shotRef' })
          }
          const seen = new Set<string>()
          for (const item of a.narrations) {
            if (item === null || typeof item !== 'object') {
              throwError('CS-WEB-004', { detail: 'narrations 的每一项都必须是对象 { path, shotId }（path 为本地绝对路径，shotId 为该段所属镜 id）' })
            }
            const record = item as Record<string, unknown>
            const path = typeof record.path === 'string' ? record.path.trim() : ''
            const shotId = typeof record.shotId === 'string' ? record.shotId.trim() : ''
            if (path === '' || shotId === '') {
              throwError('CS-WEB-004', { detail: 'narrations 的每一项都要有非空的 path 与 shotId —— path = <项目目录>/assets/<tts_narration 回执 clips[i].nodeId>.mp3（绝对路径，不是 url / @ref / 节点 id）' })
            }
            if (!shotIds.includes(shotId)) {
              const caseMatch = shotIds.find((id) => id.toLowerCase() === shotId.toLowerCase())
              throwError('CS-WEB-004', { detail: caseMatch === undefined
                ? `narrations 的 shotId \`${shotId}\` 不在 shotIds 里（旁白只能落在本次要拼的镜上）—— 传该段 shotRef 对应的镜 id，且必须出现在 shotIds 数组中`
                : `narrations 的 shotId \`${shotId}\` 与 shotIds 里的大小写不一致：应逐字写 \`${caseMatch}\`` })
            }
            if (seen.has(shotId)) {
              throwError('CS-WEB-004', { detail: `镜 \`${shotId}\` 给了多段旁白 —— 同一镜只能落一段（要合并请先合成一个文件）` })
            }
            if (!existsSync(path)) {
              throwError('CS-WEB-004', { detail: `旁白文件不存在：${path} —— path 必须是本地绝对路径 <项目目录>/assets/<clips[i].nodeId>.mp3；不要传 url / @ref / 节点 id（也没有 path 字段，按 nodeId 拼）` })
            }
            seen.add(shotId)
            narrationSpecs.push({ path, shotId })
          }
        }
        if (narrationSpecs.length > 0 && typeof a.narrationPath === 'string' && a.narrationPath.trim() !== '') {
          throwError('CS-WEB-004', { detail: 'narrationPath 与 narrations 互斥：单文件旁白与逐镜旁白只能给一种' })
        }
        // 第 1 批 P0（2026-12-24）：成片字幕一次烧（入参在渲染前校验，坏 cue 不白渲镜头）。
        const subtitleCues = a.subtitles === undefined || a.subtitles === null ? [] : parseSubtitleCuesParam(a.subtitles)

        for (const shotId of shotIds) await assertShotIdInStoryboard(deps, projectId, shotId)

        // W5 P0-1/P0-2：成片去重前置判据（内容指纹 / card-only）—— 必须在渲染依赖与逐镜循环之前，
        // 命中时 0 耗时返回（不碰 Electron / ffmpeg）。
        const force = a.force === true
        const requestedOutput = typeof a.outputName === 'string' ? a.outputName.trim() : ''
        const normalizedOutput = normalizeTimelineOutputName(requestedOutput, shotIds.length)
        const outputPath = join(outDir, normalizedOutput)
        const narrationPathArg = typeof a.narrationPath === 'string' && a.narrationPath.trim() !== ''
          ? a.narrationPath.trim()
          : undefined
        const bgmPathArg = typeof a.bgmPath === 'string' && a.bgmPath.trim() !== ''
          ? a.bgmPath.trim()
          : undefined
        const bgmVolumeArg = typeof a.bgmVolume === 'number' && Number.isFinite(a.bgmVolume) ? a.bgmVolume : undefined
        const statePath = timelineStatePath(outDir, normalizedOutput)
        const fingerprintInput = {
          shotIds,
          shotPaths: shotIds.map((shotId) => join(outDir, `${shotId}.mp4`)),
          quality: quality.quality,
          fps,
          width: outputSize.width,
          height: outputSize.height,
          outputName: normalizedOutput,
          ...(narrationPathArg === undefined ? {} : { narrationPath: narrationPathArg }),
          narrations: narrationSpecs,
          ...(bgmPathArg === undefined ? {} : { bgmPath: bgmPathArg }),
          ...(bgmVolumeArg === undefined ? {} : { bgmVolume: bgmVolumeArg }),
          subtitleCues,
        }
        const fingerprint = await computeTimelineFingerprint(fingerprintInput)
        const prior = force ? null : await readTimelineState(statePath)
        if (prior !== null && prior.fingerprint === fingerprint && stateArtifactsExist(prior)) {
          const assetsDir = deps.registry.assetsDir(projectId)
          const assetOk = prior.assetFile === null || existsSync(resolveAssetPathIn(assetsDir, prior.assetFile))
          if (assetOk) {
            const currentOpenIssues = readDeliveryOpenIssues(projectDir)
            if (hashOpenIssues(currentOpenIssues) === prior.openIssuesHash) {
              return { text: timelineNoOpReceipt(prior, projectDir) }
            }
            // 仅 `build/PROGRESS.md`「已知未决」变了 ⇒ card-only 刷新（不重拼 / 不重混 / 不重烧字幕）。
            const projectRecord = await deps.registry.getProject(projectId)
            const baselineTarget = projectRecord?.plan?.baselineTargetDuration
            const projectName = typeof projectRecord?.name === 'string' ? projectRecord.name.trim() : ''
            const deliveryTargetSec = await resolveDeliveryTargetDuration(deps.registry, projectId)
            const deliveryStrictDuration = await resolveDeliveryStrictDuration(deps.registry, projectId).catch(() => false)
            const delivery = await deliverWebNativeFilm({
              registry: deps.registry,
              projectId,
              filmPath: prior.filmPath,
              routeLabel: deliveryRouteLabelOf(specGateSnapshot(sessionKeyOf(exec)).route, 'web-native'),
              durationSec: prior.durationSec,
              ...(prior.width > 0 ? { width: prior.width } : {}),
              ...(prior.height > 0 ? { height: prior.height } : {}),
              fps: prior.fps,
              hasAudio: prior.hasAudio,
              targetDurationSec: deliveryTargetSec,
              strictDuration: deliveryStrictDuration,
              canvasTitle: projectName === '' ? '成片' : `${projectName} · 成片`,
              ...(typeof baselineTarget === 'number' && baselineTarget > 0 ? { baselineTargetDurationSec: baselineTarget } : {}),
              openIssues: currentOpenIssues,
              ...(prior.assetUrl !== null && prior.assetFile !== null
                ? { existingDelivery: { url: prior.assetUrl, assetFile: prior.assetFile, nodeId: prior.nodeId } }
                : {}),
              ...(exec.signal === undefined ? {} : { signal: exec.signal }),
            })
            if (delivery.result !== null && delivery.result.written !== false) {
              try {
                await writeTimelineState(statePath, {
                  ...prior,
                  openIssuesHash: hashOpenIssues(readDeliveryOpenIssues(projectDir)),
                  updatedAt: Date.now(),
                })
              } catch {
                // 状态档写失败不影响本次交付卡刷新。
              }
            }
            return {
              text: [
                '♻️ 成片未重拼（镜片 / 音源 / 字幕 / 参数与上次一致）—— 仅刷新交付卡（`build/PROGRESS.md`「已知未决」有变动）',
                `产物：\`${prior.filmPath}\``,
                ...(prior.loudnessLine === undefined ? [] : [`已探 \`deliver/final.mp4\`：${prior.durationSec.toFixed(2)}s · ${prior.loudnessLine} —— 无需再调 \`media_probe\``]),
                '',
                '**交付**：',
                ...delivery.lines,
                '',
                w7CheckHint(projectDir),
              ].join('\n'),
            }
          }
        }

        // 镜号先校验、渲染依赖后解析：坏镜号必须在 Electron/ffmpeg 之前拒掉，
        // 否则纯 Node 宿主会把「镜号写错」误报成「渲染组件不可用」（CI 无 electron 时尤其明显）。
        const renderDeps = {
          createWindow: createRenderWindowFactory(),
          displayDpr: displayScaleFactor(),
          ffmpegPath: resolveFfmpegPath(),
          log: (message: string) => { console.info(message) },
        }

        const segments = []
        // 成片规格唯一：所有镜都按项目 OutputSpec 的宽高出片；旧产物尺寸不符就不能复用。
        const draftShots: string[] = []
        // W5 P1-3：全复用镜合并成一行回执（旧实现逐镜一行，22 次调用回执 2.0–3.2k 字符）。
        const reusedShots: { shotId: string; note: string }[] = []
        for (const shotId of shotIds) {
          const shotOutputPath = join(outDir, `${shotId}.mp4`)
          // 「文件存在」不等于「还是这一版」：源文件改过就必须重渲，否则旧画面会被拼进新片。
          // 参与比较的是三份会改变画面的源文件（CV-502 · S2）：只改 data.json 的文案、
          // 或只改 tokens.css 的全局色，index.html 一个字节都不动，画面却变了。
          const shotFiles = shotPaths(projectDir, projectId, shotId)
          const [mp4Mtime, htmlMtime, dataMtime, tokensMtime] = [
            mtimeOf(shotOutputPath), mtimeOf(shotFiles.htmlPath), mtimeOf(shotFiles.dataPath), mtimeOf(shotFiles.tokensPath),
          ]
          const assetMtime = await newestAssetMtimeMs(shotFiles.dir).catch(() => undefined)
          // 画幅提前读：竖屏镜塞进 1920×1080 的 shell 会只渲出上半截，所以渲染与输出规格同源。
          const shotCanvas = (await readShotDeclaration({ projectDir, projectId, shotId })).canvas ?? DEFAULT_CANVAS
          const reuse = judgeSegmentReuse({
            mp4Exists: existsSync(shotOutputPath),
            ...(mp4Mtime === undefined ? {} : { mp4MtimeMs: mp4Mtime }),
            ...(htmlMtime === undefined ? {} : { htmlMtimeMs: htmlMtime }),
            ...(dataMtime === undefined ? {} : { dataMtimeMs: dataMtime }),
            ...(tokensMtime === undefined ? {} : { tokensMtimeMs: tokensMtime }),
            ...(assetMtime === undefined ? {} : { assetMtimeMs: assetMtime }),
          })
          if (reuse.reuse) {
            const existing = await probeSegment(shotId, shotOutputPath, renderDeps.ffmpegPath)
            const specMatch = existing.width === outputSize.width
              && existing.height === outputSize.height
              && Math.abs(existing.fps - fps) < 0.01
            if (specMatch) {
              if (quality.quality === 'draft') draftShots.push(shotId)
              reusedShots.push({ shotId, note: reuse.note })
              segments.push(existing)
              continue
            }
            lines.push(`· \`${shotId}\` 现成产物 ${String(existing.width)}×${String(existing.height)}@${existing.fps.toFixed(2)}fps ≠ 项目输出规格 ${String(outputSize.width)}×${String(outputSize.height)}@${String(fps)}fps ⇒ 重渲`)
          } else {
            lines.push(`· \`${shotId}\` ${reuse.note} …`)
          }
          const outcome = await renderShot(
            {
              projectDir,
              projectId,
              shotId,
              canvas: shotCanvas,
              outputSize,
              fps,
              quality: quality.quality,
              shellUrl: shellUrlOf(base, projectId, shotId, shotCanvas),
              outputPath: shotOutputPath,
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
          segments.push(await probeSegment(shotId, shotOutputPath, renderDeps.ffmpegPath))
        }
        if (reusedShots.length > 0) {
          const notes = [...new Set(reusedShots.map((item) => item.note))]
          lines.push(`· 复用现成成片 ${String(reusedShots.length)} 镜：${reusedShots.map((item) => item.shotId).join('、')}`
            + `（${notes.join('；')}，${String(outputSize.width)}×${String(outputSize.height)} @${String(fps)}fps）`)
        }
        if (draftShots.length > 0) {
          lines.push(
            `⚠ 含 ${String(draftShots.length)} 镜草稿编码档（quality=draft，crf23）：${draftShots.join('、')}；`
            + `成片分辨率仍按项目输出规格 ${String(outputSize.width)}×${String(outputSize.height)}，定稿可重调 high 重渲。`,
          )
        }

        // CV-502 · N1 / N2：各镜在成片里的时间窗（前缀和），旁白落位与覆盖度共用。
        const shotWindows: { shotId: string; startSec: number; endSec: number }[] = []
        const shotStartById = new Map<string, number>()
        let cursor = 0
        for (const segment of segments) {
          shotWindows.push({ shotId: segment.shotId, startSec: cursor, endSec: cursor + segment.durationSeconds })
          if (!shotStartById.has(segment.shotId)) shotStartById.set(segment.shotId, cursor)
          cursor += segment.durationSeconds
        }
        // 逐镜旁白：ffprobe 时长用于「超出本镜」提示与 mux 的成片长度校验。
        const muxNarrations: { path: string; shotId: string; startSec: number; durationSec?: number }[] = []
        for (const spec of narrationSpecs) {
          const startSec = shotStartById.get(spec.shotId)
          if (startSec === undefined) continue
          const duration = await probeMediaDuration(spec.path, renderDeps.ffmpegPath)
          const durationSec = duration > 0 ? duration : undefined
          muxNarrations.push({
            path: spec.path, shotId: spec.shotId, startSec,
            ...(durationSec === undefined ? {} : { durationSec }),
          })
          const window = shotWindows.find((entry) => entry.shotId === spec.shotId)
          if (window !== undefined && durationSec !== undefined && durationSec > window.endSec - window.startSec + 0.5) {
            const windowSec = window.endSec - window.startSec
            const overPct = windowSec > 0 ? Math.round((durationSec / windowSec - 1) * 100) : 0
            lines.push(
              `⚠ 镜 \`${spec.shotId}\` 旁白 ${durationSec.toFixed(1)}s 长于该镜 ${windowSec.toFixed(1)}s（超 ${String(overPct)}%），`
              + '会压到下一镜开头（不拦截；audio-first 下镜长已按旁白实测自动回写，若本镜仍偏短通常是镜页 data-shot-seconds 未同步——仅提示，渲染照常输出）',
            )
          }
        }
        // CV-502 · N3：有旁白的镜，检查 data-hook 的出现时刻是否与旁白起点对齐（>1s warning）。
        for (const narration of muxNarrations) {
          try {
            const doc = await loadHtmlDocument(shotPaths(projectDir, projectId, narration.shotId).htmlPath)
            const hook = findHook(doc.html, doc.cssText)
            if (hook === undefined) continue
            const verdict = judgeHookAlignment({
              hookText: hook.text,
              appearanceMs: hook.appearanceMs,
              narrationStartMs: 0,
              ...(narration.durationSec === undefined ? {} : { narrationEndMs: narration.durationSec * 1000 }),
            })
            lines.push(verdict.ok
              ? `· hook 对齐：\`${narration.shotId}\` ${verdict.note}`
              : verdict.note)
          } catch {
            // 镜页读不到就不判（渲染那一步会先报错）。
          }
        }

        if (requestedOutput !== '' && requestedOutput !== normalizedOutput) {
          lines.push(`· outputName 缺少视频扩展名，已规范化为 \`${normalizedOutput}\`（原值 \`${requestedOutput}\`）`)
        }
        const result = await concatTimeline({
          segments,
          outputPath,
          ffmpegPath: renderDeps.ffmpegPath,
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
        })
        // CV-502 · J1：拼完逐切点取「切后首帧」，压黑的切点汇总成一行（D3：只 warning）。
        // 取切点后连续 2 帧的最低占比：按前缀和取整可能取到上一镜的末帧（§10.1 实现提示）。
        // W3 强化 P0-2：切后那一镜声明了 `data-open-black` ⇒ 该切点按有意黑场放行（不告警）。
        const cuts = cutTimesOf(segments.map((segment) => segment.durationSeconds))
        if (cuts.length > 0) {
          const frameSec = fps > 0 ? 1 / fps : 0.033
          const measured = await Promise.all(cuts.map(async (cut) => {
            const values: number[] = []
            for (const offset of [0, frameSec]) {
              const coverage = await measureCoverageAtTime(outputPath, cut + offset, renderDeps.ffmpegPath)
              if (coverage !== undefined) values.push(coverage.coverage)
            }
            return values.length === 0 ? undefined : Math.min(...values)
          }))
          const openBlack = await Promise.all(segments.slice(1).map(async (segment) => {
            const decl = await readShotDeclaration({ projectDir, projectId, shotId: segment.shotId }).catch(() => undefined)
            return decl?.openBlack !== undefined
          }))
          // 未测到（undefined）单独计数，不能静默过滤后仍报「全部通过」（假绿）。
          lines.push(summarizeCutCoverage(cuts, measured, { openBlack }).note)
        }
        // T-23：给了音源就混音（画面 -c:v copy，音轨 loudnorm 到 −16 LUFS / 真峰 ≤ −2 dBTP）
        const hasAudioSource = typeof a.narrationPath === 'string'
          || muxNarrations.length > 0
          || typeof a.bgmPath === 'string'
        // 交付的源：混音成功用混音版（带音轨），混音失败或没给音源就用纯拼接版。
        let filmPath = outputPath
        // CV-529：成片真值时长（混音后以混音产物实测为准，混音前 = 拼接结果实测）。
        let filmDurationSec = result.probedSeconds
        // CV-525：交付 blocker 只认交付闸（evaluateLoudnessGate，与 deliverable.ts 同一判据），
        // 不再把 mux 内部 ⚠ 当「已知未决」来源（真机会话里假「响度未达标」写进卡）。
        let muxDeliveryBlockers: string[] = []
        let muxFailed = false
        // W5 P1-2（W6 并入）：混音实测的响度/真峰摘要，回执与状态档共用。
        let loudnessLine: string | undefined
        if (hasAudioSource) {
          const mixedPath = outputPath.replace(/\.mp4$/u, '-mix.mp4')
          try {
            const mixed = await muxWebNativeFilm({
              videoPath: outputPath,
              outputPath: mixedPath,
              filmSeconds: result.probedSeconds,
              // CV-502 · N2：各镜时间窗（前缀和），供 mux 统计逐镜旁白占用率。
              shotWindows,
              ...(typeof a.narrationPath === 'string' ? { narrationPath: a.narrationPath } : {}),
              ...(muxNarrations.length === 0 ? {} : { narrations: muxNarrations }),
              ...(typeof a.bgmPath === 'string' ? { bgmPath: a.bgmPath } : {}),
              ...(typeof a.bgmVolume === 'number' ? { bgmVolume: a.bgmVolume } : {}),
              ffmpegPath: renderDeps.ffmpegPath,
              ...(exec.signal === undefined ? {} : { signal: exec.signal }),
            })
            const mixedVerdict = mixed.verdict
            lines.push(
              `**混音**：${mixedPath}`,
              ...mixed.receipt.map((line) => `· ${line}`),
              `**响度判据**：${mixedVerdict.ok ? '✅' : '❌'} ${mixedVerdict.detail}`,
            )
            // 真峰落在 −2 ~ −1.5 余量区间：只提示，不判 ❌（CV-525 三态口径）。
            for (const warning of mixedVerdict.warnings) lines.push(`· 余量提示：${warning}`)
            loudnessLine = `响度 ${typeof mixed.probe.lufs === 'number' ? `${mixed.probe.lufs.toFixed(1)} LUFS` : '未测得'}`
              + ` / 真峰 ${typeof mixed.probe.truePeakDbtp === 'number' ? `${mixed.probe.truePeakDbtp.toFixed(2)} dBTP` : '未测得'}`
            muxDeliveryBlockers = evaluateLoudnessGate({
              lufs: mixed.probe.lufs ?? null,
              truePeakDbtp: mixed.probe.truePeakDbtp ?? null,
              hasAudio: mixed.probe.hasAudio,
              expectsAudio: true,
            }).blockers
            if (!mixedVerdict.ok) {
              lines.push(
                `⚠ 响度未达标：${mixedVerdict.issues.join('；')} —— 首混偏差已由 mux 自动校正过一轮；`
                + '仍不达标说明是**音源本身**的问题（电平过轻 / 只有 BGM / 音源被削波），换音源或重配 TTS 后重混。'
                + '不要手写 ffmpeg 试 `bgmVolume` —— 它改的是人声与 BGM 的比例，不是响度校正旋钮。',
              )
            }
            lines.push(...mixed.warnings.map((warning) => `⚠ ${warning}`))
            // CV-529：混音后成片真实时长（旧实现只信混音前画面时长，BGM 拖长 9s 仍报 30s 通过）。
            if (mixed.durationSeconds !== undefined) filmDurationSec = mixed.durationSeconds
            if (mixed.durationMismatchSeconds !== undefined && Math.abs(mixed.durationMismatchSeconds) > 0.25) {
              muxDeliveryBlockers.push(
                `混音后成片时长 ${mixed.durationSeconds?.toFixed(2)}s 与画面 ${result.probedSeconds.toFixed(2)}s 不一致`
                + `（差 ${mixed.durationMismatchSeconds > 0 ? '+' : ''}${mixed.durationMismatchSeconds.toFixed(2)}s）`,
              )
            }
            filmPath = mixedPath
          } catch (cause) {
            muxFailed = true
            lines.push(`⚠ 混音失败（画面成片不受影响）：${cause instanceof Error ? cause.message : String(cause)}`)
          }
        }
        // 第 1 批 P0（2026-12-24）：成片字幕在最终 filmPath（混音后）上一次烧入 ——
        // 交付的就是带字幕版；不再让模型烧整片/分镜烧再拼（真机 2026-12-24 整片烧字幕 32 分钟空转）。
        if (subtitleCues.length > 0) {
          const burnedPath = filmPath.endsWith('.mp4') ? `${filmPath.slice(0, -4)}-sub.mp4` : `${filmPath}-sub.mp4`
          const burned = await burnSubtitlesToFile({
            inputPath: filmPath,
            outputPath: burnedPath,
            cues: subtitleCues,
            ffmpegPath: renderDeps.ffmpegPath,
            ...(typeof result.width === 'number' && result.width > 0 ? { width: result.width } : {}),
            ...(typeof result.height === 'number' && result.height > 0 ? { height: result.height } : {}),
            ...(filmDurationSec > 0 ? { durationSeconds: filmDurationSec } : {}),
            ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          })
          filmPath = burnedPath
          if (burned.duration > 0) filmDurationSec = burned.duration
          lines.push(
            `**字幕**：已烧入成片（${String(burned.cueCount)} 行 Dialogue，`
            + (burned.cached === true ? '复用上次烧录缓存（源片/字幕未变，未重编码）' : 'veryfast 一次重编码')
            + `）→ ${burnedPath}`,
          )
        }
        // CV-500 收尾（2026-12-03 用户拍板「无条件写」）：拼完就交付。
        // 用户手里的东西是「这支片」，不是「build 目录里某个 mp4」—— 没有
        // deliver/final.mp4 与 card.json，下游只能翻目录猜哪支是最终版，
        // 响度与时长断言也无处落盘。与 compose_video 同判据，差异只有 route 标注。
        //
        // B2-3：交付前先把「本轮未决项」落到 PROGRESS 的「已知未决」。
        // 真机 T1/S68 的回执就是「⚠️ 交付卡未决项为空——把未决项写进 PROGRESS 再交付」，
        // 然后模型没写、照样交付 ⇒ `deliveredWithGaps` 成了永远 true 的装饰字段。
        // 读入口早就有（B2-3 的缺口是**写**），所以这里补写；写不进去就阻断并点名。
        const deliveryTargetSec = await resolveDeliveryTargetDuration(deps.registry, projectId)
        // 2026-12-22：故事板 meta.strictDuration === true ⇒ 时长失配仍算 blocker；缺省 false 偏差 ≤30%
        // 只给 ℹ 提示（与 deliverable.ts 的 shouldDowngradeDurationMismatch 同一判据，不重复写一套）。
        const deliveryStrictDuration = await resolveDeliveryStrictDuration(deps.registry, projectId).catch(() => false)
        // CV-525：自动写入「已知未决」的只收**交付 blocker**（时长断言 / 音轨 / 真峰 / 响度闸）。
        // mux / 切点自检 / 旁白覆盖等回执告警不进未决项——它们由回执告知模型，由模型决定是否写。
        const specMismatch = result.width !== outputSize.width || result.height !== outputSize.height
        if (specMismatch) {
          lines.push(`⚠ 成片尺寸 ${String(result.width)}×${String(result.height)} 与项目输出规格 ${String(outputSize.width)}×${String(outputSize.height)} 不一致（${describeOutputSpec(outputSpec)}）`)
        }
        const deliveryBlockers: string[] = []
        if (specMismatch) {
          deliveryBlockers.push(`成片尺寸 ${String(result.width)}×${String(result.height)} 与项目输出规格 ${String(outputSize.width)}×${String(outputSize.height)}（${describeOutputSpec(outputSpec)}）不一致`)
        }
        if (deliveryTargetSec !== null) {
          const delta = Math.round((filmDurationSec - deliveryTargetSec) * 10) / 10
          const durationToleranceSec = deliverDurationToleranceSec(deliveryTargetSec)
          const downgraded = shouldDowngradeDurationMismatch({
            deltaSec: delta,
            targetDurationSec: deliveryTargetSec,
            strictDuration: deliveryStrictDuration,
          })
          if (Math.abs(delta) > durationToleranceSec && !downgraded) {
            deliveryBlockers.push(
              `时长断言：成片 ${filmDurationSec.toFixed(1)}s 与目标 ${String(deliveryTargetSec)}s 相差 ${String(delta)}s`
              + `（容忍 ±${String(durationToleranceSec)}s）`,
            )
          }
        }
        if (muxFailed) deliveryBlockers.push('渲染声明有音轨，但混音失败 —— 成片无音轨')
        deliveryBlockers.push(...muxDeliveryBlockers)
        // 2026-12-24 用例 4：上轮真峰 blocker 在本轮重渲达标后必须清掉，不能把旧警告继续挂进卡。
        const prunedOpenIssues = pruneResolvedDeliveryBlockers(projectDir, deliveryBlockers)
        const openIssuesBefore = prunedOpenIssues.openIssues
        if (prunedOpenIssues.removed.length > 0) {
          lines.push(`**未决项**：已清理上轮遗留、本轮已解决的自动告警 ${String(prunedOpenIssues.removed.length)} 条：${prunedOpenIssues.removed.join('；')}`)
        }
        const gapPlan = planDeliveryGaps(openIssuesBefore, deliveryBlockers)
        let openIssues = openIssuesBefore
        if (gapPlan.kind === 'already-filled') {
          const count = gapPlan.openIssues.split('\n').filter((line) => line.trim() !== '').length
          lines.push(`**未决项**：沿用 \`build/PROGRESS.md\`「已知未决」已写的 ${String(count)} 条（未改动你写的内容）`)
        } else if (gapPlan.kind === 'write') {
          const written = appendDeliveryOpenIssues(projectDir, gapPlan.issues)
          if (!written.ok) {
            // 写不进去就**不交付**：让 deliveredWithGaps 保持诚实，而不是写一个永远 true 的字段。
            throwError('CS-USER-ERR', {
              message: `交付被阻断：本轮有 ${String(gapPlan.issues.length)} 条未决项，但写不进 \`build/PROGRESS.md\` 的「已知未决」`
                + `（${written.reason ?? '未知原因'}）。成片已在 \`${filmPath}\`，没有丢。`
                + '两条修法：① 手动把下面这几条写进 `build/PROGRESS.md` 的「## 已知未决」段，再调一次 `web_render_timeline`'
                + '（已渲的镜会被复用，不会重渲）；② 修好 `build/` 目录的写权限后重试。'
                + `\n缺的就是这几条：\n${gapPlan.issues.map((item) => `- ${item}`).join('\n')}`,
            })
          }
          openIssues = readDeliveryOpenIssues(projectDir)
          lines.push(`**未决项**：自动写入 ${String(written.appended.length)} 条到 \`${written.path}\` 的「已知未决」`
            + '（只追加，不覆盖你写的）')
        }
        const projectRecord = await deps.registry.getProject(projectId)
        const baselineTarget = projectRecord?.plan?.baselineTargetDuration
        const projectName = typeof projectRecord?.name === 'string' ? projectRecord.name.trim() : ''
        const delivery = await deliverWebNativeFilm({
          registry: deps.registry,
          projectId,
          filmPath,
          routeLabel: deliveryRouteLabelOf(specGateSnapshot(sessionKeyOf(exec)).route, 'web-native'),
          durationSec: filmDurationSec,
          ...(typeof result.width === 'number' ? { width: result.width } : {}),
          ...(typeof result.height === 'number' ? { height: result.height } : {}),
          fps: typeof result.fps === 'number' ? result.fps : fps,
          hasAudio: hasAudioSource,
          targetDurationSec: deliveryTargetSec,
          strictDuration: deliveryStrictDuration,
          // CV-525：自动落画布时的节点标题（成片归属清楚，不让用户看到一坨 build 文件名）。
          canvasTitle: projectName === '' ? '成片' : `${projectName} · 成片`,
          ...(typeof baselineTarget === 'number' && baselineTarget > 0 ? { baselineTargetDurationSec: baselineTarget } : {}),
          // CV-500 P1-3：直接读 PROGRESS.md 的「已知未决」——拼片不写锚点，只读 anchor-state 恒 null。
          // B2-3：读回的是**刚写进去的那几行**（写在上面的分支里），所以卡里不会再是「（未填）」。
          openIssues,
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
        })
        lines.push('', '**交付**：', ...delivery.lines)
        if (delivery.result !== null) {
          // W5 P1-2（W6 并入）：时长 / 分辨率 / 响度 / 真峰都在本回执里，模型不必再 media_probe。
          const probeParts = [
            `${filmDurationSec.toFixed(2)}s`,
            `${String(result.width)}×${String(result.height)} @${String(result.fps)}fps`,
            hasAudioSource ? (loudnessLine ?? '有音轨（响度未测得）') : '无音轨',
          ]
          lines.push(`（已探 \`deliver/final.mp4\`：${probeParts.join(' · ')} —— 参数已实测，无需再调 \`media_probe\`；不要逐个探中间 mp3 / build 里的混音中间件。）`)
        }
        // W5 P0-1：记下本次成片的内容指纹与交付摘要（下次同内容调用 0 耗时返回 / 仅刷新卡）。
        if (delivery.result !== null && delivery.result.written && !delivery.result.rejected) {
          const finalFingerprint = await computeTimelineFingerprint({
            ...fingerprintInput,
            shotPaths: segments.map((segment) => segment.path),
          })
          const summaryLines = [
            `**路线**：${TIMELINE_ROUTE_LABEL}`,
            `**逐镜**：${segments.map((segment) => `${segment.shotId} ${segment.durationSeconds.toFixed(3)}s`).join(' + ')}`,
            `**总时长（成片真值）**：${filmDurationSec.toFixed(3)}s`,
            `**判据**：${result.verdict.ok ? '✅' : '❌'} ${result.verdict.detail}`,
            `**分辨率 / 帧率**：${String(result.width)}×${String(result.height)} @ ${String(result.fps)}fps（未重采样）`,
          ]
          try {
            await writeTimelineState(statePath, {
              version: TIMELINE_STATE_VERSION,
              fingerprint: finalFingerprint,
              outputName: normalizedOutput,
              filmPath,
              deliverablePath: join(projectDir, 'deliver', 'final.mp4'),
              assetUrl: delivery.url,
              assetFile: delivery.assetFile ?? null,
              nodeId: delivery.nodeId ?? null,
              durationSec: filmDurationSec,
              width: typeof result.width === 'number' ? result.width : outputSize.width,
              height: typeof result.height === 'number' ? result.height : outputSize.height,
              fps: typeof result.fps === 'number' ? result.fps : fps,
              hasAudio: hasAudioSource,
              ...(loudnessLine === undefined ? {} : { loudnessLine }),
              openIssuesHash: hashOpenIssues(readDeliveryOpenIssues(projectDir)),
              summaryLines,
              updatedAt: Date.now(),
            })
          } catch {
            // 状态档写失败不影响成片交付（下次只是不能 0 耗时复用）。
          }
        }

        // T-34 收尾（2026-12-03）：指标从「只写不读」变成「每次拼片报一次」。
        // §2.5 的收敛条件本来就是「≥3 个真机轮次」累计出来的结论，不报出来就永远得
        // 手工 grep metrics.jsonl —— 而没人会为一个「顺手看一眼」去翻 JSONL。
        try {
          const summary = summarizeMetrics(await readMetrics(projectDir))
          lines.push('', `**收敛（§2.5）**：${metricsNote(summary)}`, `**收敛判定**：${judgeConvergence(summary).detail}`)
        } catch {
          // 指标是旁证：读不出来不该让拼片失败（拼片本身的结论已经在上面了）。
        }

        lines.push(
          '',
          `**路线**：${TIMELINE_ROUTE_LABEL}`,
          `**逐镜**：${segments.map((segment) => `${segment.shotId} ${segment.durationSeconds.toFixed(3)}s`).join(' + ')}`,
          `**总时长（各镜之和）**：${result.expectedSeconds.toFixed(3)}s`,
          `**总时长（成片真值）**：${result.probedSeconds.toFixed(3)}s`,
          `**判据**：${result.verdict.ok ? '✅' : '❌'} ${result.verdict.detail}`,
          `**输出规格**：${describeOutputSpec(outputSpec)}`,
          `**分辨率 / 帧率**：${String(result.width)}×${String(result.height)} @ ${String(result.fps)}fps（未重采样）`,
          `**产物**：${result.outputPath}（${(result.bytes / 1024 / 1024).toFixed(2)}MB）`,
          result.verdict.ok ? '' : '⚠ 差值超 1 帧：多半是有镜的 `data-shot-seconds` 与实际帧数不一致，重渲该镜再拼。',
        )
        // CV-502 · J5：与 `web_render_shot` 同一套两段式；只列真的判过的项。
        const judged = ['逐镜时长', '拼接总时长']
        if (hasAudioSource) judged.push('响度与真峰')
        if (cuts.length > 0) judged.push('切点有效像素')
        if (subtitleCues.length > 0) judged.push('字幕烧录')
        judged.push('交付卡')
        lines.push(
          '',
          `**机器已判**：${judged.join(' / ')}`,
          '**人眼只判**：要素是否可见 / 几何是否成立（看原分辨率关键区；缩略图看不清 ≠ 没问题）',
          '',
          w7CheckHint(projectDir),
        )
        return { text: lines.filter((line) => line !== '').join('\n') }
      },
    }),
  ]
}

interface ShardedRenderInput {
  readonly request: RenderShotRequest
  readonly deps: RenderShotDeps
  readonly shardCount: number
  readonly fps: number
  readonly ffmpegPath: string
  readonly signal?: AbortSignal | undefined
}

/**
 * T-30 分片并行：按帧区间并发渲染，再按片号拼接（2026-12-03 接线）。
 *
 * 只在调用方**显式**传 `shards >= 2` 时进入（用户拍板默认关）。三道自检：
 *
 * 1. **不值得分就不分**：`judgeWorthSharding` 算「每片省下的墙钟 vs 开窗口的启动开销」，
 *    短片分片只会更慢。判据在 `shard.ts`，这里不另算一套。
 * 2. **任一片失败就整镜失败**：半截分片拼出来的片子比没有更坏 —— 它看起来是成片，
 *    实际中间少一段。失败时把所有分片清掉，不留垃圾给下一次渲染。
 * 3. **拼接帧数必须等于计划帧数**：`concatTimeline` 的时长判据给 ±1 帧容差，
 *    「少一片」刚好能落在容差边缘看起来通过，所以这里单独比帧数。
 *
 * 回执的来源：`plan` / `preflight` / `route` / `degraded` 取第 0 片（三片同参数渲染，
 * 这几项必然一致）；`frames` / `durationSeconds` / `bytes` / `bitrateMbps` / 尺寸取
 * **拼接后的真值** —— 报分片的数字等于报了个局部。
 */
async function renderShotSharded(input: ShardedRenderInput): Promise<RenderShotOutcome> {
  const { request } = input
  const shotSeconds = request.shotSeconds
  // 兜底：镜时长未知时单实例会给出准确报错，这里不抢它的台词。
  if (shotSeconds === undefined) return renderShot(request, input.deps)

  const totalFrames = frameCountOf(shotSeconds, input.fps)
  const plan = buildChunkSlices(totalFrames, input.fps, input.shardCount)
  if (!plan.ok) return renderShot(request, input.deps)
  const worth = judgeWorthSharding(plan)
  if (!worth.worth) {
    // 不值得分：直接把判断留在日志里，回执与单实例完全一致（模型不必理解分片）。
    console.info(`[canvas-studio] 分片跳过（回落单实例）：${worth.detail}`)
    return renderShot(request, input.deps)
  }
  console.info(`[canvas-studio] 分片 ${String(plan.slices.length)} 片：${worth.detail}`)

  const startedAll = Date.now()
  const { coverPath, ...baseRequest } = request
  type Part = {
    readonly slice: ShardSlice
    readonly partPath: string
    readonly outcome?: RenderShotOutcome | undefined
    readonly error?: unknown
  }

  const parts: readonly Part[] = await Promise.all(plan.slices.map(async (slice): Promise<Part> => {
    const partPath = shardPathOf(request.outputPath, slice.index)
    const partRequest: RenderShotRequest = {
      ...baseRequest,
      outputPath: partPath,
      frameRange: { fromFrame: slice.fromFrame, toFrameExclusive: slice.toFrameExclusive },
      // 封面只由第 0 片落（它包含第 0 帧）—— 否则三片会互相覆盖同一个 PNG。
      ...(slice.index === 0 && coverPath !== undefined ? { coverPath } : {}),
    }
    try {
      return { slice, partPath, outcome: await renderShot(partRequest, input.deps) }
    } catch (cause) {
      return { slice, partPath, error: cause }
    }
  }))

  const cleanupParts = async (): Promise<void> => {
    for (const part of parts) await rm(part.partPath, { force: true }).catch(() => undefined)
  }

  const failed = parts.find((part) => part.outcome === undefined || part.outcome.receipt === undefined)
  if (failed !== undefined) {
    await cleanupParts()
    if (failed.outcome === undefined) throw failed.error
    return {
      ...failed.outcome,
      note: `分片渲染中断（片 ${String(failed.slice.index + 1)}/${String(plan.slices.length)}）：${failed.outcome.note}\n`
        + '整镜不产出，全部分片已清理 —— 修完直接重跑，不会读到半截分片。',
    }
  }

  const segments = []
  for (const slice of assembleOrder(plan.slices)) {
    const part = parts.find((item) => item.slice.index === slice.index)
    if (part === undefined) continue
    segments.push(await probeSegment(`${request.shotId}-p${String(slice.index + 1)}`, part.partPath, input.ffmpegPath))
  }
  const joined = await concatTimeline({
    segments,
    outputPath: request.outputPath,
    ffmpegPath: input.ffmpegPath,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  })
  await cleanupParts()

  const first = parts[0]
  const firstOutcome = first?.outcome
  if (firstOutcome === undefined || firstOutcome.receipt === undefined) {
    // 不可达：上面的 `failed` 已经逐片要求了 receipt，first 必然在其中。真走到这里
    // 说明并行装配那段被改坏了 —— 但**裸抛内部异常**是更坏的选择：模型会照着
    // `Cannot read properties of undefined` 编一个理由。如实判失败 + 点名内部契约。
    await cleanupParts()
    return {
      started: true, ok: false, cancelled: false,
      // 预检结论未取得：如实报「没拿到」，不假装 ok。
      preflight: { ok: false, results: [], errors: ['分片回执缺失：预检结论未取得'], warnings: [] },
      windowReleased: true, tempCleaned: true,
      note: '分片结果装配失败：第 1 片缺回执（内部契约违反，分片链路的缺陷，不是你的页面问题）。'
        + '该镜未产出，去掉 `shards` 参数按单实例重跑即可拿到成片；若单实例也复现再查页面。',
    }
  }
  const frames = Math.round(joined.probedSeconds * input.fps)
  const allPartsOk = parts.every((part) => part.outcome?.ok === true)
  const receipt: RenderReceipt = {
    ...firstOutcome.receipt,
    frames,
    durationSeconds: joined.probedSeconds,
    durationProbed: true,
    outputPath: request.outputPath,
    width: joined.width,
    height: joined.height,
    bytes: joined.bytes,
    bitrateMbps: bitrateMbps(joined.bytes, joined.probedSeconds),
    ...(coverPath === undefined ? {} : { coverPath }),
    elapsedMs: Date.now() - startedAll,
  }
  const notes = [
    `分片：${String(plan.slices.length)} 片并行（${plan.slices.map((slice) => `${String(slice.frames)}帧`).join(' + ')}），墙钟 ${(receipt.elapsedMs / 1000).toFixed(1)}s`,
    `拼接：${joined.verdict.ok ? '✅' : '❌'} ${joined.verdict.detail}`,
  ]
  if (frames !== totalFrames) {
    notes.push(`⚠ 拼接帧数 ${String(frames)} ≠ 计划 ${String(totalFrames)} —— 逐片帧数有丢，按整镜重跑`)
  }
  return {
    started: true,
    ok: allPartsOk && joined.verdict.ok && frames === totalFrames,
    cancelled: false,
    preflight: firstOutcome.preflight,
    receipt,
    windowReleased: true,
    tempCleaned: true,
    note: notes.join('\n'),
  }
}
