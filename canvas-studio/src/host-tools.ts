/**
 * Canvas Studio P3 媒体生成工具（Host 侧）。
 *
 * `ctx.tools` 是 Host 服务，因此工具定义必须注册在 Host（浏览器客户端没有
 * `tools` 服务，之前在客户端注册正是桌面闪退的根因）。每个工具的 `execute`
 * 从会话工作区解析绑定的项目（`exec.agent.session.header.cwd`，即项目拥有的
 * 目录），再调用 Host 的 `generateAsset` —— 外部 API 调用与落盘都在 Host 完成，
 * 既规避浏览器 CORS，也避免跨进程 HTTP 往返。
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ProjectRegistry } from './projects.js'
import { normalizeWorkflow, PLAN_ASPECT_RATIOS, type StudioIntentField, type StudioPlanAspectRatio } from './contracts/project.js'
import type { StudioCanvasNode } from './contracts/canvas.js'
import { isActiveShot, isShotClip, shotStatusOf } from './shot-versions.js'
import { composedSourceIds } from './compose-selection.js'
import { BRIEF_NODE_TOOL, AUDIO_COMPOSITION_LABELS, STORYBOARD_NODE_TOOL, isShotCard, AUDIO_NODE_WIDTH, AUDIO_NODE_HEIGHT } from './contracts/canvas.js'
import { approvalGateMessage } from './approval-gate.js'
import { withParamFixHint } from './param-fix-hints.js'
// REQ-022（CV-293）：拍摄定稿 —— 形状与判定在 contracts/storyboard.ts，
// 落盘在 storyboard-store.ts，渲染在 storyboard-render.ts（工具只负责收参 + 组装 + 落盘）。
import { loadStoryboard, saveStoryboard, updateStoryboard } from './storyboard-store.js'
import { resolveDeliveryStrictDuration, resolveDeliveryTargetDuration } from './delivery-target.js'
import { assertStoryboardLanded, enforceAssetReadinessEnabled, withStoryboardGate } from './storyboard-gate.js'
import { sectionsFromShotCards } from './storyboard-adopt.js'
import { layoutTableToManifestSnippet, loadLayoutFile, normalizeLayoutTable, saveLayoutFile } from './layout-table.js'
// 渲染前 manifest 变换管线的唯一实现点（2026-11-27 审查 P1-2，与 rerender_segment 共用）。
import { prepareRenderManifest } from './prepare-render-manifest.js'
// 骨架优先出片（2026-11-05）：真成片落锚点（build/PROGRESS.md + 版本快照）。
// 核心逻辑在 render-anchor.ts —— 这里只是接线，省掉本文件的行数棘轮压力。
import { appendDeliveryOpenIssues, planDeliveryGaps, readDeliveryOpenIssues, segmentDriftNote, writeRenderAnchor } from './render-anchor.js'
import { intentGenreOfArgs, mustLoadLines } from './skill-gate.js'
import { resolveAssetPathIn } from './asset-path.js'
import { classifyFile } from './media-extension.js'
import { deliveryReceiptLines, isDeliverableRender, writeDeliverable } from './deliverable.js'
// CV-500 批 C2：拼装成片的交付面（写卡 + 响度闸；实现外置，避免 host-tools 体积棘轮）。
import { deliverComposedVideo } from './compose-delivery.js'
import { auditManifestFile, formatManifestAudit } from './manifest-audit.js'
import { frameCountNote, noteFrameRender } from './render-probe-budget.js'
import { lintEscalationNote } from './lint-consumption.js'
// R11-B2：分镜渲染编排整体搬进 shot-render.ts（宿主服务注入 + 可测装配）；
// 段级抽帧在 shot-frames.ts（宿主 ffmpeg，失败只记一行不影响出片）。
import { segmentRenderOptions } from './shot-cache.js'
import { readProjectSpec, runShotRender } from './shot-render.js'
import { mergeProjectOverrides, overrideTrackIds } from './segment-overrides-io.js'
import { withoutOverrideTracks } from './segment-overrides.js'
import type { ShotRenderDeps } from './shot-render.js'
import { fillMissingSegments } from './segment-render.js'
import { defineRerenderSegmentTool } from './host-tools-rerender.js'
import { definePatchSegmentTracksTool } from './host-tools-overrides.js'
import { writeRenderedManifest } from './rendered-manifest.js'
import { publishSegmentPreview } from './segment-preview-publish.js'
import { sampleSegmentFrame } from './shot-frames.js'
import type { SegmentPointer } from './segment-artifacts.js'
import { concatShots } from './shot-concat.js'
import { probeLoudness, probeMediaInfo } from './ffmpeg-run.js'
import { saveLocalAssetBytes } from './generate.js'
import { composeVideoPrompt, parseVideoPromptSpec, promptRevOf, shotBeatNotice, shotBeatsOf, upgradeGuardSpec } from './prompt-spec.js'
import { sessionKeyOf } from './tool-error-boundary.js'
import { legacyRemotionEnabled } from './remotion-retirement.js'
// CV-500 B1-1：意图卡的路线声明（`route`）读写都在 spec-gate.ts，这里只做回执说明。
import { deliveryRouteLabelOf, intentRouteOfArgs, routeExitOf, specGateSnapshot } from './spec-gate.js'
import { resolveDurationPolicy, storyboardNarrationAlignment, judgeNarrationWindows } from './duration-policy.js'
import { auditionReport, judgeVoiceoverBypass, resolveW0DurationRoute } from './w0-guard.js'
import { applyNarrationDurationWriteback } from './narration-duration-writeback.js'
import { applyNarrationTextWriteback } from './narration-text-writeback.js'
import { shotIdOfSbRef } from './web-native/card-pointer.js'
// P1-3（2026-11-05）：scaffold_manifest 的落盘实现（包含校验 / 前 N 行回显）。
import { MANIFEST_PREVIEW_LINES, writeManifestFile } from './manifest-file.js'
import { droppedTracksNote } from './manifest-overwrite.js'
// A4/P1-6（2026-11-11 真机复盘）：抽帧 URL → 磁盘绝对路径。回执里只给 `/canvas-studio/assets/…`
// 时 `read_image` 直接 not found（真机浪费 2 次调用：读图失败 + `find` 找路径）。
import { urlToAssetPath } from './compose.js'
import { THEMES, resolveTheme, themeGuidance } from './remotion/themes.js'
import { RECIPES, planRecipe, recipeAssetsJson } from './remotion/recipes.js'
import { normalizeObjectContainerParam } from './param-guard.js'
// 1（CV-463）· 模板库：`list_templates` 工具组 + 模板通道编排（判据全在 remotion/template-*.ts 纯函数里）
import { defineTemplateTools, defineRecipeTools } from './host-tools-template.js'
// CV-493 批 2 · 卡检索：`list_cards` 五判据（判据在 host-tools-cards.ts，映射表在 remotion/card-intent-map.ts）。
import { defineCardTools } from './host-tools-cards.js'
import { defineWebNativeTools } from './host-tools-web-native.js'
import { defineWebMediaTools } from './host-tools-web-media.js'
import { defineSiteResourceTools } from './host-tools-site-resources.js'
// subtitle_burn 转正（原占位）：硬字幕烧录工具外置，主文件只留一行接线。
import { defineSubtitleTools } from './host-tools-subtitle.js'
// P5（2026-12-24）：cut_video 外置（Host 侧 ffmpeg 视频裁剪），主文件只留一行接线。
import { defineVideoCutTools } from './host-tools-video-cut.js'
import { scaffoldFromTemplate } from './template-scaffold.js'
// R7（REQ-038 · RQ-27）· 起点 D：内容规格（屏表）。逻辑在 host-tools-spec.ts ——
// 这里只接线，避免又给本文件的函数长度闸加压。
import { OUTPUT_ASPECT_SIZES, readContentSpecFile, resolveOutputAspect, scaffoldFromSpec } from './host-tools-spec.js'
// CV-500 批 C3：段表事实源（spec.json / manifest.meta.segments）—— 只读，不发明段。
import { readProjectSections } from './spec-sections.js'
import type { SpecPatchSet } from './host-tools-spec-patch.js'
import { patchSpecSection, resolveSegmentIdFromNode } from './host-tools-spec-patch.js'
import { runStoryboardPatch } from './host-tools-storyboard-patch.js'
import { bindSegmentsToCanvas } from './segment-bind-canvas.js'
import { attachStoryboardImage, createStoryboard, mergeStoryboardWrite, normalizeStoryboard, shouldAutoAttachLook, STORYBOARD_SECTION_KEYS, storyboardDensityReport, validateForSeed } from './contracts/storyboard.js'
import { formatDensityCoverage } from './contracts/storyboard-density.js'
import { filledSectionCount, STORYBOARD_SECTION_TABS, summarizeStoryboard } from './storyboard-render.js'
// CV-308：故事板回写附注的**唯一写法** —— 与客户端触发覆盖层重载的判据共用一个模块
// （读法 `touchedStoryboard` 同处，见 tool-result-text.ts）。
import { renderTextResult, storyboardTouchedNote } from './tool-result-text.js'
// CV-448：asr2txt 行串 → `transcriptPath` 转写 JSON（归组与落盘的唯一实现）。
import { buildAsrTranscript, writeAsrTranscript } from './asr-transcript.js'
// CV-545：纯器乐 BGM caption 易人声化词 / 排除词静态体检（回执提示，不是闸）。
import { lintInstrumentalCaption } from './music-caption-lint.js'
// 2026-12-22：两阶段划分 —— 提问/意图卡等待期间暂停阶段一墙钟计时（`beginUserWaitTiming`）。
import { beginUserWaitTiming, endUserWaitTiming } from './stage-budget.js'
import { intentCardDurationSeconds, recommendedOptionOf } from './studio-defaults.js'
import { approvalNotice } from './approval-notice.js'
import type { StudioAudioComposition } from './contracts/canvas.js'
import { findNodeByRef, parseRefTokens } from './reference-token.js'
// REQ-003（§4.3）：参考句柄解析抽到独立模块 —— 路由侧（resolve-refs）与工具侧共用**同一份**实现。
// CV-376：`resolveShotRefs`（分镜卡引用）同源搬过去 —— 它与 `@ref` 一样是「句柄 → 节点」的
// 解析，留在这里只会让两套匹配判据各自漂移；顺带解掉本文件的行数棘轮（4401/4401 加不动）。
import { normalizeAudioRefToken, resolveRefEntries, type ResolvedRefEntry, resolveShotRefMap, resolveShotRefs } from './reference-resolve.js'
import { assertReplacesActive } from './version-chain-guard.js'
import { conflictLines, detectPromptConflicts } from './conflict-report.js'
// 既有测试从 host-tools 取这个纯函数（tests/filename-consumability.test.mjs）—— 保持转出。
export { refCandidatePool } from './reference-resolve.js'
// REQ-001：全局资产库（`@ref[lib:<id>]` 的解析 / 物化 / usage 回写都在这条链上）。
import { AssetLibrary, collectNodeMediaSources, libraryIdOfHandle, materializeLibraryMedia } from './asset-library.js'
import { LIB_CATEGORIES, LIB_CATEGORY_LABELS } from './contracts/asset-library.js'
// P1-1（2026-10-26）：多段旁白批量合成 + 帧级排期。排帧是纯函数（`voice-timeline.ts`），
// 编排（锚传递 / 串行 / 进度报错）在 `narration.ts`，工具层只做引用解析与结果渲染。
import { generateNarration, readMeasuredNarrationCps, type NarrationDeps } from './narration.js'
import { readNarrationCache, writeNarrationCache, speechCacheEntryMatchesNode } from './tts-cache.js'
import { refaudioIdentityOfResolution } from './speech-slot.js'
import { DEFAULT_VOICE_GAP_SECONDS, MAX_NARRATION_LINES, VOICE_FPS, type VoiceFps } from './voice-timeline.js'
import { OUTPUT_SIZE, newAssetId, DRAMA_SERIAL_HINT, DRAMA_VIDEO_ASYNC_HINT } from './config.js'
import { generationParamsOf } from './node-params.js'
import { DEFAULT_VIDEO_RESOLUTION_ID, normalizeResolutionId, resolutionRank } from './resolution-tiers.js'
import type { VideoProviderId, VideoResolution } from './providers/types.js'
import { runShotQc, renderQcText, defaultQcExpect, deriveQcContext, DEFAULT_QC_BUDGET, type QcShotResult } from './quality-check.js'
import { runVideoShotQc, aggregateVideoQc, buildVideoQcRecord, validateQcTargetInput, VIDEO_QC_BUDGET } from './video-qc.js'
import { generateAsset, assetKeyFromUrl, promoteAssetFile, uploadImage, analyzeImage, analyzeVideo, transcribeAudio, type AsrRawText, looksLikeCanvasNodeId, generateCharacterSheet, generateMusic, generateSpeech, setRuntimeConfig, clampDuration, registerLookCard, resumeBusinessGenerationRecord, type GenerateParams, type GenerateResult, type CharacterSheetResult, type MusicResult, type SpeechResult, type LookCardResult } from './generate.js'
// Drama 异步任务恢复轮询（后端 0.5.0）：Host 装配时启动，从 jobs.json 续查未完成任务。
import { startDramaJobResumeWatcher } from './video-jobs.js'
// CV-230：video2vl 的提示词（角色设定 / 官方分镜拆解模板）单一源。
import { VIDEO_ANALYST_SYSTEM_PROMPT, VIDEO_SHOT_BREAKDOWN_PROMPT, VIDEO_SHOT_BREAKDOWN_FOCUS_PREFIX } from './video-analysis.js'
// R-P1-03：路由决策与 description 判据摘要（与执行时同一份事实）。
import { ROUTE_SUMMARY } from './model-route.js'
// CV-184：落点唯一口径（原先从 generate.js 转出，已独立成模块）。
import { boxesOverlap, deriveNodePlacement, PLACEMENT_SCAN } from './canvas-placement.js'
import { DEFAULT_NODE_SIZE } from './canvas-aspect.js'
import { assertH3IrPrompt, prepareH3IrPrompt } from './h3-ir-validate.js'
import { extractLastFrame } from './video-frames.js'
import { composeStudioVideo, appendComposedVideoNode, resolveComposeAspect } from './compose.js'
import { defineAudioTools, generateMusicWithVariants } from './host-tools-audio.js'
import { defineVoiceTools } from './host-tools-voice.js'
import { defineArtifactTools } from './host-tools-artifact.js'
import { defineRemakeTools } from './host-tools-remake.js'
import { defineDataTools } from './host-tools-data.js'
// 2026-12-19：阶段预算控制工具（用户明确要求继续时直接加额，不再二次弹卡）。
import { defineBudgetTools } from './host-tools-budget.js'
import { defineSeriesTools } from './host-tools-series.js'
// 2026-11-10 香水样本 P0-2：本地现成产物 → 画布节点（attach_canvas_asset）。
// 与 upload_image 的分工写在该工具描述与 canvas-asset-attach.ts 头注。
import { defineCanvasAssetTools } from './host-tools-canvas-asset.js'
import { nonImageUploadReason } from './canvas-asset-attach.js'
// BUG-002：音频裁切（Host 侧本地 ffmpeg）。能力在 audio-cut.ts，节点与血缘在下面的
// cut_audio 工具里 —— 与 compose_video / compose.ts 的分层一致。
import { cutAudioSegment } from './audio-cut.js'
import { isAssetFileName } from './asset-path.js'
// REQ-034 · B3：代码驱动合成（route B / CSR）。工具只做「校验 + 素材核对 + 工单编排 + 落节点」；
// 真渲染由画布客户端渲染进程跑 `@remotion/web-renderer`（见 src/client/remotion-render.ts）。
import { collectAnimationWindows, collectManifestSourceIds, deriveAudioComposition, manifestTruncationError, validateManifest, type CompositionManifest, type RenderQuality } from './remotion/manifest.js'
import { decodePng, dominantColors, luminanceBBox, luminanceGrid, profileImage, samplePixels } from './inspect-image.js'
import { checkManifestResolution } from './remotion/resolution-check.js'
import { formatResolvedStarts, normalizeManifestTiming } from './remotion/normalize-timing.js'
import { lintMotion } from './remotion/motion-lint.js'
import { lintReceiptLines, writeLintReport } from './lint-report.js'
// RP-16 撞行数棘轮（5,022 > 登记 5,008）：报告形状 + 一行文本外提，与 render-budget /
// render-diagnostics 同款拆法。不改白名单登记数，只把成块代码搬走。
import { formatRenderReport, formatRenderVerdict, type ComposeRenderReport } from './render-report-text.js'
import { readPendingFactWarning } from './data-provenance-file.js'
import { runRenderJobWithStuckRetry, type RenderJobDiagnostics, type RenderJobOutcome } from './remotion/render-job.js'
import { pickSampleFrames } from './remotion/timing.js'
import { MAX_SPOT_FRAMES, withStructuralSpotFrames } from './remotion/spot-frames.js'
import { scoreSlideshowRisk, SLIDESHOW_RISK_WARNING_THRESHOLD } from './remotion/slideshow-risk.js'
// CV-217：占位载荷守卫。模型有「先落占位节点、稍后回填」的坏习惯（实测两复现），
// 而 write_script 每次调用都 append 新节点 ⇒ 占位卡永久留在画布上。
import { STUB_PAYLOAD_RULE, stubPayloadMessage, stubTextReason } from './text-guard.js'
import { throwError, isAbortCause } from './error-system.js'
import { waitQuestionAnswer } from './question-wait.js'
// B3：拆解回核 —— 拆解表边界 vs 参考视频真实切换点的机器比对（自评 verified 不算证据）。
import { verifyTeardown, type TeardownSegment } from './teardown-verify.js'
// 复刻提效批四：Q2/Q3 双闸（render_composition 的 timingSegments 入参解析 + 覆盖核对）
// 与 C4 拆解成果跨项目落库（teardown_store 工具）。
import { parseTimingSegments, checkElementCoverage, coverageWarningText } from './timing-segments.js'
import { saveTeardown, loadTeardown, listTeardowns } from './teardown-store.js'
import { assertLookBudget, chargeLookBudget, lookBudgetApplies } from './look-budget.js'
import './errors/catalog.js'

/** 产物结果 schema（工具返回给模型的结构）。 */
const resultSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    url: { type: 'string' as const, description: '产物托管 URL，可在画布中直接引用' },
    diskPath: { type: 'string' as const, description: '产物在项目内的绝对路径，read_image / media_probe 可直接读；有值时优先用它，不要把 url 拼到 cwd 后当路径' },
    width: { type: 'integer' as const, description: '产物宽度（像素）。**视频是 ffmpeg 实测的真实产物像素**（与画布节点 mediaWidth 同源；探测不可用时才回退本次档位声明值）；图片侧后端按请求尺寸逐字节出图，两者相等。要判断实际出了多大分辨率，以此为准' },
    height: { type: 'integer' as const, description: '产物高度（像素）。口径同 width' },
    duration: { type: 'number' as const, description: '视频时长（秒）；图片无此项' },
    // CV-155：这个字段是**后端产物名**（形如 img_01287_.png），只在产物下载通道有效。
    // 原描述写「供下游以 filename 链式引用」是错的 —— 照它做会 500（见 docs/api-probe/
    // 2026-09-11-filename-consumability.md）。要把它当输入用，只能引用画布节点。
    filename: { type: 'string' as const, description: 'Drama Backend 的产物名（图片类产物，形如 img_01287_.png）。⚠️ 产物名不能直接当其它工具的 filename / filenames 入参（会 500）。要把它用作输入：引用画布节点 @ref[节点标题]（Host 会自动换成可用句柄），或先调 upload_image(url=...)。' },
    warnings: { type: 'array' as const, items: { type: 'string' as const }, description: '提示（可选）：本次未生效或被后端拒绝的参数说明（如 model 未接入），或产物探测失败时的回退说明。非空时必须告知用户，不要声称已按该参数生成' },
    // REQ-041 F6：手工轨覆盖的合并结果 —— 画面里有一层不在 spec 里这个事实，必须能回给模型。
    overrideLines: {
      type: 'array' as const,
      items: { type: 'string' as const },
      description: '本次并入的段级手工轨覆盖（`build/overrides/`，不在 spec 里、重编 manifest 不会丢），以及没能并入的原因。要改这些轨用 `patch_segment_tracks`，不要手改 manifest',
    },
    nodeId: { type: 'string' as const, description: '本次产物落到的画布节点 id；可填进 compose_video 的 clipIds 精确指定拼接范围，或填进 video_generate / video_composite 的 replaces 声明「这版取代哪版」' },
    audit: {
      type: 'object' as const,
      additionalProperties: false,
      properties: {
        // CV-507 漏声明 ⇒ 每次视频生成的回执都被 `additionalProperties:false` 整条拒掉，
        // 产物已落盘却报「invalid output」（真机 12 次复现）。由 AuditSchemaCoverage 守卫钉死。
        at: { type: 'integer' as const, description: '机械审计时间戳（epoch millis）' },
        verdict: { type: 'string' as const, enum: ['pass', 'fail', 'warn', 'skipped'], description: '机械审计结论' },
        summary: { type: 'string' as const, description: '一句话结论' },
        details: { type: 'array' as const, items: { type: 'string' as const }, description: '逐条明细（FAIL/WARN 的问题与时间点；末尾附本镜验收要素供用户对照）' },
      },
      description: 'CV-507 机械审计（Host 在结算段自动执行，零 VLM / 零生成积分）：画幅与台词（ASR ↔ 故事板 §03）的机械比对。**verdict=fail 时不要自行重出**——先向用户报告并询问；你自己目测发现的问题只能写成一句观察提请用户留意，禁止基于目测发起重出（方案 D3）',
    },
    superseded: { type: 'array' as const, items: { type: 'string' as const }, description: '本次产物取代掉的旧节点 id（同一镜位出了新版时非空；旧版自动失效，不再进默认合成）' },
    clipCount: { type: 'integer' as const, description: '成片合成专用：本次纳入拼接的片段数' },
    skippedCount: { type: 'integer' as const, description: '成片合成专用：被跳过的失效片段数（已作废 / 被新版取代）' },
    // CV-146：CV-143 新增字段，当时漏声明 → compose_video 2/2 全败（产物已生成却被 schema 校验丢弃）。
    // CV-334（D6）：扩到 8 值 —— 加「旁白位」，否则纯代码片的旁白只能显示成「纯 BGM」。
    audioComposition: {
      type: 'string' as const,
      // 0A（CV-460）：扩到 9 值 —— 加 sfx（只有音效）。sfx 不参与正交展开，
      // 只在「三者皆无」时出现，但它必须能阻止纯音效片被标成 none。
      enum: ['native', 'native+bgm', 'native+voiceOver', 'native+bgm+voiceOver', 'bgm', 'voiceOver', 'bgm+voiceOver', 'sfx', 'none'] as const,
      description: '成片合成专用：成片音轨构成。native=保留环境声 / native+bgm=环境声+BGM / native+voiceOver=环境声+旁白 / native+bgm+voiceOver=三者叠混 / bgm=纯 BGM / voiceOver=只有旁白（纯代码片）/ bgm+voiceOver=BGM+旁白 / sfx=只有音效（无原生声、无 BGM、无旁白） / none=无声（多镜拼接且未给 BGM）。必须如实转述给用户',
    },
    frames: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        additionalProperties: false,
        properties: {
          frame: { type: 'integer' as const, description: '绝对帧号' },
          url: { type: 'string' as const, description: '抽帧 JPEG 的同源 URL（画布引用用；读图请用 path）' },
          path: { type: 'string' as const, description: '同一张图的项目内绝对路径 —— **read_image 直接传它**（URL 不是磁盘路径，会 not found）' },
        },
      },
      description: 'render_composition 专用：渲后抽帧（4 张均匀分布 + 转场中点，上限 8）。**先看这几张图再向用户汇报** —— 字压边、元素出画、转场叠影都只能在这上面看出来',
    },
    report: {
      type: 'object' as const,
      additionalProperties: false,
      properties: {
        quality: { type: 'string' as const, description: '本次质量档：draft / standard / high' },
        frames: { type: 'integer' as const, description: '渲染帧数' },
        totalMs: { type: 'number' as const, description: '总耗时（毫秒，含准备/渲染/取字节）' },
        prepareMs: { type: 'number' as const, description: '准备阶段耗时（毫秒：字体注入 + 素材时长探测 + 能力判定，与帧数无关）' },
        prepareFontMs: { type: 'number' as const, description: '准备·**字体注入段**耗时（毫秒；与另两段之和 ≈ prepareMs）——RP-16 拆解，用于定位准备段真元凶' },
        prepareProbeMs: { type: 'number' as const, description: '准备·**素材时长探测段**耗时（毫秒；宿主给了 realDurations 即应 ≈0，非 0 说明短路没生效）' },
        prepareCapabilityMs: { type: 'number' as const, description: '准备·**能力判定段**耗时（毫秒）' },
        renderMs: { type: 'number' as const, description: '净渲染耗时（毫秒：renderMediaOnWeb 调用到返回）' },
        msPerFrame: { type: 'number' as const, description: '每帧净渲染耗时（毫秒，= renderMs / frames）' },
        encodeDoneAtMs: { type: 'number' as const, description: '全部帧编码完成的时刻（毫秒，相对渲染开始）——**这是时间点，不是编码耗时**' },
        bytes: { type: 'integer' as const, description: '成片字节数' },
        bitrateKbps: { type: 'number' as const, description: '成片码率（kbps，按成片时长折算）' },
        width: { type: 'integer' as const, description: '成片真实宽度（像素）' },
        height: { type: 'integer' as const, description: '成片真实高度（像素）' },
        sampledFrames: { type: 'integer' as const, description: '实际落盘抽帧数' },
        animationWindows: {
          type: 'array' as const,
          items: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              id: { type: 'string' as const, description: '轨 id' },
              start: { type: 'integer' as const, description: '窗口起点（绝对帧）' },
              end: { type: 'integer' as const, description: '窗口终点（绝对帧）' },
              kinds: { type: 'array' as const, items: { type: 'string' as const }, description: '动画种类（animate / exit / orbit）' },
            },
          },
          description: 'OPT-15 动画窗口表（仅带动画的轨）。**QC 铁律：抽帧号落在某轨窗口内 = 该帧在动画飞行中，先看窗口末帧再下结论**——动画中段的位移/透明度不是布局 bug',
        },
        audio: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            mutedVideoTracks: { type: 'integer' as const, description: '声明了 muted:true 的 video 轨数' },
            audibleSources: { type: 'integer' as const, description: '成片可能出声的源数量（未静音 video 轨 + BGM + 旁白）。**0 = 平台保证成片无声，无需再做任何音频验证**' },
          },
          description: 'OPT-11 音频平台保证：由 manifest 确定性推导（非探测）。audibleSources=0 时不要再用 ffprobe 采电平验证静音',
        },
        lint: {
          type: 'array' as const,
          items: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              code: { type: 'string' as const, description: '编排体检编号（ML-01 … ML-13）' },
              at: { type: 'string' as const, description: '定位（轨 id / 轨道序号 / 帧号）' },
              message: { type: 'string' as const, description: '回执主文案（哪里 + 为什么不好）' },
            },
          },
          description: '编排体检回执（与 warnings 里的文案同源；返回文本已给前 5 条原文，此处是全量计数与定位）',
        },
        lintPath: { type: 'string' as const, description: '编排体检完整清单的落盘路径（项目 build/ 下 markdown，含每条的建议）。落盘失败缺省' },
        loudnessLufs: { type: 'number' as const, description: '成片综合响度（LUFS，BS.1770）。无声片缺省。复刻场景用它和参考片对齐观感（差 3dB 以上听感明显不同）' },
        // 0B（CV-461）：文字容量体检。`additionalProperties:false` ⇒ 漏声明 = 字段被静默剥掉
        // （CV-146 教训），所以必须在这里显式登记。
        // P0-1（REQ-038 R11 二轮，2026-11-16）：R11 给 TextFitReportEntry 加的
        // `heightLimited`（必填）/ `boxHeightPx` 没登记到这里 ⇒ 竖屏回执被整条拒收
        // （CV-146 → RQ-19 后第三次同类事故）。守卫见 tests/tool-output-schema-drift.test.mjs。
        textFit: {
          type: 'array' as const,
          items: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              id: { type: 'string' as const, description: '轨 id' },
              variant: { type: 'string' as const, description: '排版形态：subtitle / title / bullets / dataCard / caption' },
              // `number` 不是 `integer`：缩号触底时字号来自 `base × 0.55`，理论上可出小数
              // （plan 层已取整，契约上不指望它恒为整型 —— 像素字号是渲染值不是计数）。
              fontPx: { type: 'number' as const, description: '实际采用的字号（px）' },
              baseFontPx: { type: 'number' as const, description: '基准字号（px）：未缩号时的值' },
              maxLines: { type: 'integer' as const, description: '该轨允许的最大行数' },
              lines: { type: 'array' as const, items: { type: 'string' as const }, description: '渲前实测的折行结果（诊断：算法认为断在哪）' },
              overflow: { type: 'boolean' as const, description: '超出行数上限 ⇒ **成片会被 overflow:hidden 裁掉**；true 时 warnings 里必有可执行建议' },
              atMinFont: { type: 'boolean' as const, description: '已缩到字号下限（base×0.55）仍溢出 ⇒ 最严重档' },
              maxWidthPx: { type: 'integer' as const, description: '折行可用宽（px）——判断「是不是 box 太窄」看它' },
              heightLimited: { type: 'boolean' as const, description: '盒高压低了字号/行数上限（R11）；true 且不溢出 = 字被压小了但没裁。竖屏 + 格位投影是主要来源' },
              boxHeightPx: { type: 'integer' as const, description: '盒高（px）。无 box 时缺省' },
            },
          },
          description: '文字容量体检（渲前在浏览器里按真实字形实测，逐条文字轨一条）。文字放不下时这里给实测值，warnings 给可执行建议（改短到 N 字 / 加大 box）。**overflow=true 的轨道必须处理或如实告知用户「这段字会被裁」**',
        },
        // RQ-19：配方密度（宿主由 manifest 确定性推导）。2026-11-13 真机教训（用例 1）：
        // 当初只加在 `RenderJobReport`（remotion 侧），本 schema 漏声明 ⇒
        // `additionalProperties:false` 把整个回执拒掉 —— 8 次成功渲染 8 次回执全丢，
        // agent 只能 ls/ffprobe/读 canvas.json 自证（CV-146 同款教训第三次复发）。
        recipeDensity: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            tracksPerSec: { type: 'number' as const, description: '轨/秒（tracks ÷ 成片秒数）——配方密度的主指标' },
            bytesPerTrack: { type: 'number' as const, description: '每轨字节（manifest 序列化体积 ÷ 轨数）' },
            textTracks: { type: 'integer' as const, description: '文字轨条数（textCard + caption）' },
            tracksByType: {
              type: 'object' as const,
              // dsh-tools 的 schema 类型里 additionalProperties 只收 boolean：
              // true = 开放对象（键 = 轨型、值 = 条数）。`as const` 必须 ——
              // 不写会被拓宽成 boolean，编译期推断落进 Record<string, never> 分支。
              additionalProperties: true as const,
              description: '各轨型条数（键 = 轨型，值 = 条数；聚合原语 logoWall 等按展开前口径计）',
            },
            recipeCoverage: { type: 'number' as const, description: '配方覆盖率：meta.generatedBy 以 recipe:/spec:/template: 开头 = 1，手写 = 0' },
          },
          description: '配方密度报告（RQ-19）：判断这条片的编排密度与来源（模板/配方/手写）。宿主推导，勿自行复算',
        },
      },
      description: '渲染报告：耗时 / 码率 / 字节 / 抽帧数 / 编排体检计数 / 文字容量体检。用于判断「这条片花了多久、质量档是否生效、有没有字被裁」',
    },
    // REQ-035 F-01：工单生命周期。`additionalProperties: false` 下漏声明 = 字段被静默丢弃
    // （CV-146 教训），所以必须在这里显式登记。
    job: {
      type: 'object' as const,
      additionalProperties: false,
      properties: {
        id: { type: 'string' as const, description: '工单 id' },
        path: { type: 'string' as const, description: '执行者：render-host（隐藏渲染窗口）/ client（画布页）' },
        claimedAt: { type: 'number' as const, description: '被认领的时刻（毫秒时间戳）；未认领时该字段缺省' },
        firstFrameAt: { type: 'number' as const, description: '第一帧进度上报的时刻（毫秒时间戳）；一帧没出时缺省' },
        settled: { type: 'string' as const, description: '结算方式：ok / failed / timeout / cancelled' },
        takeover: { type: 'boolean' as const, description: '是否发生过滞留改派（画布页卡住 → 隐藏窗口接管）' },
        waitedMs: { type: 'number' as const, description: '从派发到结算的毫秒数' },
        maxProgress: { type: 'number' as const, description: '到过的最大进度（0–1）' },
        fallbackReason: { type: 'string' as const, description: '执行器为画布页时的回退原因（为什么没派给隐藏窗口）。有值时先判断该查执行器还是改画面，不要急着改 manifest' },
      },
      description: '工单生命周期：谁认领、有没有出首帧、是否改派过。失败时它决定「该改画面还是该查执行器」',
    },
    probe: { type: 'boolean' as const, description: '本次为探针渲染（未落画布节点、未抽帧、跳过体检）' },
    spot: { type: 'boolean' as const, description: '本次为 spot-check（只渲指定帧的静帧，无成片 URL；用 frames[] 看画面）。改一处验证一处时用它，别整片重渲' },
    // 骨架优先出片（2026-11-05）：每次真成片都落一版锚点。压缩丢上下文后，
    // 模型靠它（和 build/PROGRESS.md）续做，而不是回去重读源码、重推整片。
    anchor: {
      type: 'object' as const,
      additionalProperties: false,
      properties: {
        version: { type: 'integer' as const, description: '本次成片的版本号（对应 build/versions/vN.json 快照）' },
        progressPath: { type: 'string' as const, description: '锚点文件绝对路径（build/PROGRESS.md：当前最佳成片 / 版本时间线 / 下一步）' },
        trackCount: { type: 'integer' as const, description: '本版轨道数' },
      },
      description: '出片锚点：本次成片已存成第 N 版快照。要接着改，读 progressPath 或该版快照，不要重推整片',
    },
  },
}

/**
 * `look_card` 的 output schema（CV-157）。
 *
 * 与 `musicResultSchema` 同一处境：`additionalProperties: false` 下漏声明字段 = 产物在
 * 返回给模型前被静默丢弃（CV-146 教训）→ 由下面的 `LookCardSchemaCoverage` 编译期守卫兜住。
 */
const lookCardSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    assetId: { type: 'string' as const, description: '建立的 Look 卡 id' },
    name: { type: 'string' as const, description: 'Look 卡显示名（已归一，含 `Look · ` 前缀）' },
    lockedPrompt: { type: 'string' as const, description: '冻结后的 5 项 tokens（逐镜逐字节复用；补齐字段时同名重调本工具覆盖）' },
    anchors: { type: 'array' as const, description: '锚点摘要（title / url / 后端产物名）；无锚点时为[]。要把它作参考图，请用 @ref[title]' },
    warnings: { type: 'array' as const, items: { type: 'string' as const }, description: '非致命提示（tokens 未解析到全部 5 项 / 锚点没对应上画布节点）' },
  },
}

/**
 * `music_generation` 的 output schema。
 *
 * CV-146：此前它是内联在工具定义里的，且漏了 `declaredDuration` 等 CV-127b/140 新增字段
 * → 后端已生成音频（耗时 26–64s）却在返回给模型前被 schema 校验丢弃，4/4 全败。
 * 提升为具名常量是为了让下面的编译期覆盖守卫能引用它。
 */
const musicResultSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    url: { type: 'string' as const, description: '音频画布托管 URL' },
    filename: { type: 'string' as const, description: 'Drama 侧 mp3 文件名' },
    nodeId: { type: 'string' as const, description: '画布音频节点 id（作 compose_video 的 bgmNodeId）' },
    duration: { type: 'number' as const, description: '音频**真实**时长（秒，落盘后 ffprobe 实测；探测失败时回退为请求值）。这是成片时长守卫的判据来源' },
    declaredDuration: { type: 'number' as const, description: 'CV-140：发起请求时指定的时长（秒）。与 duration 可能差几十毫秒（实测 30 → 30.024）' },
    lyrics: { type: 'string' as const, description: 'CV-130：实际提交的歌词（已随画布节点落盘；纯器乐为 [Instrumental]）。不要向用户复述一份与它不同的歌词' },
    instrumental: { type: 'boolean' as const, description: '2026-12-24：本次是否按纯器乐模式生成（后端 instrumental 开关回显；true 时请求体 lyrics 为空串）' },
    attempts: { type: 'number' as const, description: '实际尝试次数（>1 = 首次失败后重试成功）' },
    variants: { type: 'array' as const, items: { type: 'object' as const, additionalProperties: true, properties: { nodeId: { type: 'string' as const }, url: { type: 'string' as const }, duration: { type: 'number' as const }, caption: { type: 'string' as const } } }, description: 'D-06：多版抽卡时的其余变体（并列落画布；音频抽屉试听后选定，其余作废）' },
  },
}

/**
 * `cut_audio` 的 output schema（BUG-002：agent 侧的音频裁切入口）。
 *
 * 与另外两份具名 schema 同理：`additionalProperties: false` 下漏声明字段 = 产物在
 * 返回给模型前被丢弃，故同样挂 CV-146 编译期覆盖守卫。
 */
const cutAudioResultSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    url: { type: 'string' as const, description: '裁剪产物的同源托管 URL' },
    nodeId: { type: 'string' as const, description: '新落的画布音频节点 id（作 compose_video 的 bgmNodeId，或用 @ref[新节点标题] 作 video_generate / video_composite 的 audioRefs）' },
    duration: { type: 'number' as const, description: '片段**真实**时长（秒，落盘后 ffmpeg 实测）。要判断裁出来的到底多长，以此为准' },
    start: { type: 'number' as const, description: '实际生效的起点（秒）' },
    end: { type: 'number' as const, description: '实际生效的终点（秒）；被截到源文件末尾时不等于你传入的 end' },
    warnings: { type: 'array' as const, items: { type: 'string' as const }, description: '提示（如终点超出源时长已被截到末尾）。非空时必须告知用户' },
  },
}

/** `cut_audio` 返回给模型的结构（由 `renderCutAudioResult` 消费）。 */
interface CutAudioToolResult {
  url: string
  nodeId: string
  duration: number
  start: number
  end: number
  warnings?: string[]
}

/** `compose_video` 返回给模型的结构（由 `renderComposeResult` 消费）。 */
interface ComposeToolResult {
  /** spot-check 模式缺省（只产静帧，无成片 URL）。 */
  url?: string
  width?: number
  height?: number
  duration?: number
  /** 探针渲染不落节点 ⇒ 这里可能缺省（REQ-035 F-05）。 */
  nodeId?: string
  clipCount: number
  skippedCount: number
  audioComposition: StudioAudioComposition
  warnings?: string[]
  /**
   * REQ-041 F6：本次并入的段级手工轨覆盖（以及**没能并入**的原因）。
   *
   * 单独一栏而不是塞 warnings：它不是降级/告警，而是「这次画面里有一层不在 spec 里」
   * 这个事实 —— 模型与用户都需要知道改效果的正确入口是 `patch_segment_tracks`。
   */
  overrideLines?: string[]
  /**
   * 三期 W6-1：渲后抽帧（绝对帧号 + 同源 URL；agent 可直接看图）。
   * `path` = 同一张图的项目内绝对路径（A4/P1-6：`read_image` 只认磁盘路径，
   * 给 URL 会 not found；解析失败时缺省，回执退回用 URL）。
   */
  frames?: { frame: number; url: string; path?: string }[]
  /** 三期 W6-2 / REQ-035 F-04：渲染报告（性能与质量可复盘）。形状见 `render-report-text.ts`。 */
  report?: ComposeRenderReport
  /** REQ-035 F-01：工单生命周期（谁认领、有没有出首帧、是否改派过）。 */
  job?: {
    id: string
    /** `render-host`（隐藏渲染窗口）/ `client`（画布页）。 */
    path: string
    /** 未认领时**缺省**（schema 是 additionalProperties:false 的严格对象，不能传 null）。 */
    claimedAt?: number
    /** 一帧没出时缺省。 */
    firstFrameAt?: number
    settled: string
    takeover: boolean
    waitedMs: number
    maxProgress: number
    fallbackReason?: string
  }
  /** REQ-035 F-05：本次是探针渲染（未落画布节点、未抽帧、跳过体检）。 */
  probe?: boolean
  /** V1：本次是 spot-check（只渲指定帧静帧，无成片 URL；画面看 frames[]）。 */
  spot?: boolean
  /** 骨架优先出片：本次成片已落的锚点版本（probe / spot 缺省）。 */
  anchor?: { version: number; progressPath: string; trackCount: number }
}

/** 校验用：取 schema 已声明的属性名。 */
type SchemaPropsOf<S> = S extends { properties: infer P } ? keyof P : never
/** 结果类型里有、而 schema 没声明的字段。 */
type MissingInSchema<S, R> = Exclude<keyof R, SchemaPropsOf<S>>
/** `T` 必须是 `never` —— 否则此处编译失败，错误信息里就是漏掉的字段名。 */
type MustBeNever<T extends never> = T

/**
 * CV-146 编译期守卫：`additionalProperties: false` 的 output schema **必须**声明结果类型的
 * 全部字段。漏一个，产物就会在返回给模型前被 schema 校验丢掉 —— 外部 API 的时间照花，
 * 用户什么都拿不到，是性价比最高的一类 bug。
 *
 * 结果类型新增字段而 schema 没跟上时，下面两行会让 `tsc` 直接失败，
 * 无需等到真机验收才发现。
 */
/**
 * CV-146 编译期守卫的载体类型（无运行时形态，无需被 import）。
 *
 * 结果类型新增字段而 schema 没跟上时，`MustBeNever` 的约束会让 `tsc` 在本行失败，
 * 错误信息里就是漏掉的字段名 —— 不必等到真机验收才发现产物被丢弃。
 * 导出只是为了让本文件顶层声明不触发 `noUnusedLocals`；约束检查与是否引用无关。
 */
export type MusicSchemaCoverage = MustBeNever<MissingInSchema<typeof musicResultSchema, MusicResult>>
export type ComposeSchemaCoverage = MustBeNever<MissingInSchema<typeof resultSchema, ComposeToolResult>>
/**
 * CV-146 守卫**下沉到 report 层**（2026-11-13 真机教训）：顶层守卫只查 `keyof ComposeToolResult`，
 * report 的嵌套字段漏声明它看不见 —— RQ-19 的 `recipeDensity` 就这样漏过编译期、
 * 只在真机上以「8 次成功渲染 8 次回执全丢」的形式炸出来。本类型把
 * `ComposeRenderReport` 的全部字段钉死在 `resultSchema.properties.report.properties` 上，
 * 以后 report 加字段而 schema 不跟上 ⇒ `tsc` 在本行失败，错误信息里就是漏掉的字段名。
 */
type RenderReportSchemaProps = typeof resultSchema.properties.report.properties
export type RenderReportSchemaCoverage = MustBeNever<Exclude<keyof ComposeRenderReport, keyof RenderReportSchemaProps>>
/**
 * audit 层守卫（CV-507 真机教训）：`GenerateResult.audit` 是 `ShotAuditRecord`，其字段必须
 * 全部出现在 `resultSchema.properties.audit.properties` 里。`at` 当初漏声明 ⇒ 12 次视频
 * 生成回执全被拒（产物已落盘却报 invalid output）。顶层 ComposeSchemaCoverage 看不见
 * 嵌套字段，故单独下沉一层。
 */
type AuditSchemaProps = typeof resultSchema.properties.audit.properties
export type AuditSchemaCoverage = MustBeNever<Exclude<keyof NonNullable<GenerateResult['audit']>, keyof AuditSchemaProps>>
/** CV-157 同款守卫：`look_card` 结果字段必须全部出现在 schema 里。 */
export type LookCardSchemaCoverage = MustBeNever<MissingInSchema<typeof lookCardSchema, LookCardResult>>
/** BUG-002 同款守卫：`cut_audio` 结果字段必须全部出现在 schema 里。 */
export type CutAudioSchemaCoverage = MustBeNever<MissingInSchema<typeof cutAudioResultSchema, CutAudioToolResult>>

/**
 * `tts_voiceover` 的 output schema（CV-271：占位升真 —— Drama `txt2speech` / VoxCPM2）。
 *
 * 与另外几份具名 schema 同理：`additionalProperties: false` 下漏声明字段 = 产物在
 * 返回给模型前被丢弃，故同样挂 CV-146 编译期覆盖守卫。
 */
const speechResultSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    url: { type: 'string' as const, description: '配音音频的画布托管 URL' },
    filename: { type: 'string' as const, description: 'Drama 侧产物名（实测 mp3，voxcpm_* 前缀）' },
    nodeId: { type: 'string' as const, description: '画布音频节点 id' },
    duration: { type: 'number' as const, description: '配音**真实**时长（秒，落盘后 ffprobe 实测）；0 = 探测失败（不伪造）。⚠️ 响应里的 `duration` 是生成耗时（探针实测与真值差 2.8 倍），与本字段无关' },
    text: { type: 'string' as const, description: '实际合成的文本（已随画布节点落盘）' },
    warnings: { type: 'array' as const, description: 'O-09：语速/音高后处理的非致命提示（越界被夹取 / ffmpeg 不可用）。非空时必须转告用户，不要说「已按 0.8 倍速」却没生效' },
  },
}
/** CV-271 同款守卫：`tts_voiceover` 结果字段必须全部出现在 schema 里。 */
export type SpeechSchemaCoverage = MustBeNever<MissingInSchema<typeof speechResultSchema, SpeechResult>>

/**
 * `tts_narration`（2026-10-26，P1-1）结果：批量合成 + 帧级排期的回执。
 *
 * 设计要点：`voiceOver` 是**已经算好帧号的 manifest 片段**（`src` 直接取产物同源
 * URL），模型要做的事从「算 N 段帧号再抄数组」降级为「抄一个现成数组」。
 */
export interface NarrationToolResult {
  /** 音色锚节点 id（`first-line` 时 = 第一段自己的节点）。 */
  anchorNodeId: string
  /** `given` = 沿用了调用方给的参考音；`first-line` = 拿第一段当锚。 */
  anchorSource: 'given' | 'first-line'
  /** 成片帧率（帧号只在同 fps 下成立）。 */
  fps: number
  clips: {
    index: number
    nodeId: string
    url: string
    duration: number
    startFrame: number
    endFrame: number
    text: string
  }[]
  /** 可直接抄进 `manifest.audio.voiceOver` 的数组。 */
  voiceOver: { src: string; startFrame: number }[]
  /** 旁白总占帧（最后一段 endFrame）——与 `meta.durationInFrames` 对照。 */
  totalFrames: number
  /** 合成前的时长估算（秒，按 `estimatedCharsPerSecond` 算）；实际时长看 `clips[].duration`。 */
  estimatedSeconds: number
  /** 估算用的语速（字/秒，已乘 speed）：优先取本项目已合成配音的实测值，没有样本用默认值。 */
  estimatedCharsPerSecond: number
  /** 语速来源：`measured` = 本项目已合成配音的实测值；`default` = 默认值。 */
  charsPerSecondSource: 'default' | 'measured'
  /** 命中文本+音色缓存、未重新合成的段数（CV-502 · E）。 */
  cacheHits: number
  warnings: string[]
}

const narrationResultSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    anchorNodeId: { type: 'string' as const, description: '音色锚的画布节点 id（多段音色一致的来源）' },
    anchorSource: { type: 'string' as const, enum: ['given', 'first-line'] as const, description: '锚来源：given=沿用你传的参考音 / first-line=拿第一段当锚（零额外合成）' },
    fps: { type: 'integer' as const, description: '排期所用帧率——manifest 的 meta.fps 必须与它相同，否则整条旁白按比例错位' },
    clips: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        additionalProperties: false,
        properties: {
          index: { type: 'integer' as const, description: '段序号（0 起，与入参 lines 对齐）' },
          nodeId: { type: 'string' as const, description: '该段落的画布音频节点 id' },
          url: { type: 'string' as const, description: '同源 URL（`audio.voiceOver[].src` 直接用它）' },
          duration: { type: 'number' as const, description: 'ffprobe 实测真值（秒）；0 = 探测失败' },
          startFrame: { type: 'integer' as const, description: '绝对起始帧' },
          endFrame: { type: 'integer' as const, description: '绝对结束帧（不含）' },
          text: { type: 'string' as const, description: '该段原文（核对顺序用）' },
        },
      },
      description: '逐段回执（顺序 = 入参顺序）',
    },
    voiceOver: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        additionalProperties: false,
        properties: {
          src: { type: 'string' as const, description: '同源 URL（禁止换成 @ref / 节点 id，manifest 会拒收）' },
          startFrame: { type: 'integer' as const, description: '绝对帧号' },
        },
      },
      description: '**直接抄进 manifest.audio.voiceOver 的数组**（帧号已算好，不要再改数字）',
    },
    totalFrames: { type: 'integer' as const, description: '旁白总占帧（最后一段 endFrame）；manifest 的 durationInFrames 必须 ≥ 它' },
    estimatedSeconds: { type: 'number' as const, description: '合成前的时长估算（秒，按 estimatedCharsPerSecond 算）；真实时长看 clips[].duration。估算与真值差得远时以真值为准' },
    estimatedCharsPerSecond: { type: 'number' as const, description: '估算用的语速（字/秒，已乘 speed）。优先取本项目已合成配音的实测值；没有实测样本时是默认值 5' },
    charsPerSecondSource: { type: 'string' as const, enum: ['default', 'measured'] as const, description: '语速来源：measured = 本项目已合成配音的实测值；default = 默认值（本项目还没有足够的实测样本）' },
    cacheHits: { type: 'integer' as const, description: '命中文本+音色缓存、未重新合成的段数（CV-502 · E）。复用的仍是画布上原有节点，没有新增画布节点' },
    warnings: { type: 'array' as const, items: { type: 'string' as const }, description: '非致命提示（缓存复用 / 时长探测失败 / 段间隔为负 / 后处理未生效 / 预算贴线）。非空时必须转告用户' },
  },
}
/** CV-146 同款守卫：`tts_narration` 结果字段必须全部出现在 schema 里。 */
export type NarrationSchemaCoverage = MustBeNever<MissingInSchema<typeof narrationResultSchema, NarrationToolResult>>

/** `list_library_assets` 的一条摘要（只给 agent 用得上的字段，不搬整份库文档）。 */
export interface LibraryAssetSummary {
  id: string
  category: string
  categoryLabel: string
  name: string
  description: string
  tags: string[]
  mediaCount: number
  /** 是否含音频媒体（音色类条目必须有音频才能当 refaudio）。 */
  hasAudio: boolean
  /** 引用句柄 `lib:<id>` —— 任何 `@ref` / refaudio / 参考图参数都能直接用。 */
  refHandle: string
}

export interface LibraryListToolResult {
  total: number
  /** 命中数超过 limit 时为 true（此时只返回前 limit 条）。 */
  truncated: boolean
  assets: LibraryAssetSummary[]
}

const libraryListSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    total: { type: 'integer' as const, description: '命中的库条目总数（过滤后、截断前）' },
    truncated: { type: 'boolean' as const, description: 'true = 命中数超过 limit，只回了前 limit 条（用 q 收窄或调大 limit 再看）' },
    assets: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        additionalProperties: false,
        properties: {
          id: { type: 'string' as const, description: '库资产 id' },
          category: { type: 'string' as const, description: '分类键（character / scene / prop / group / voice）' },
          categoryLabel: { type: 'string' as const, description: '分类中文名（角色 / 场景 / 物件 / 群像 / 音色）' },
          name: { type: 'string' as const, description: '库内名称' },
          description: { type: 'string' as const, description: '描述（可能为空）' },
          tags: { type: 'array' as const, items: { type: 'string' as const }, description: '标签' },
          mediaCount: { type: 'integer' as const, description: '媒体文件数' },
          hasAudio: { type: 'boolean' as const, description: '是否含音频媒体（音色条目必须为 true 才能当 refaudio 用）' },
          refHandle: { type: 'string' as const, description: '引用句柄 `lib:<id>`——直接填进 refaudio / 参考图参数，不要用名称' },
        },
      },
      description: '库条目摘要（按更新时间倒序）',
    },
  },
}
export type LibraryListSchemaCoverage = MustBeNever<MissingInSchema<typeof libraryListSchema, LibraryListToolResult>>

export interface LibraryAddToolResult {
  id: string
  name: string
  category: string
  categoryLabel: string
  mediaCount: number
  refHandle: string
  /** 一句话说明这个条目以后怎么被引用（音色类会说明 refaudio 怎么传）。 */
  note: string
}

const libraryAddSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    id: { type: 'string' as const, description: '新库资产 id' },
    name: { type: 'string' as const, description: '入库名称（全局唯一，重名会报错）' },
    category: { type: 'string' as const, description: '分类键' },
    categoryLabel: { type: 'string' as const, description: '分类中文名' },
    mediaCount: { type: 'integer' as const, description: '拷入库的媒体文件数（0 = 纯元数据条目）' },
    refHandle: { type: 'string' as const, description: '引用句柄 `lib:<id>`' },
    note: { type: 'string' as const, description: '以后怎么引用这个条目（必须转述给用户）' },
  },
}
export type LibraryAddSchemaCoverage = MustBeNever<MissingInSchema<typeof libraryAddSchema, LibraryAddToolResult>>

/** S2b（2026-10-28）：compose_video 的多句旁白参数描述（模块级常量 —— createStudioTools
 *  有函数跨度棘轮，新增参数描述放外面）。 */
const COMPOSE_VOICE_OVER_PARAM = {
  type: 'array' as const,
  items: { type: 'string' as const },
  description: '可选：多句旁白节点 id 数组（tts_voiceover 产物，与 bgmNodeId 并存）。按数组顺序**零间隙顺序排布**（第一句从 0s 起、后续句紧跟前一句结束处）；每句满音量、不加淡入淡出、允许短于成片。需要各自指定起点时，拆成多段分别调用配音工具生成，再按镜头/时间轴编排。多镜成片（≥2 段）时旁白走独立装配轨，结果文本逐句回显起止',
}

/**
 * REQ-035 F-18：救回"通篇用中文弯引号当 JSON 分隔符"的输入。
 *
 * 只在**通篇没有 ASCII 双引号**时才替换 —— 那种情况下弯引号只可能是分隔符；
 * 一旦出现过 `"`，弯引号更可能是正文内容（中文文案里太常见），宁可不猜：
 * 误改正文比让模型改一次 JSON 贵得多。
 *
 * @returns 修正后**且已能 parse** 的文本；不适用或仍解析不了返回 `null`。
 */
export function relaxJsonSmartQuotes(raw: string): string | null {
  if (raw.includes('"')) return null
  if (!/[\u201c\u201d]/u.test(raw)) return null
  const relaxed = raw.replace(/[\u201c\u201d]/gu, '"')
  try {
    JSON.parse(relaxed)
    return relaxed
  } catch {
    return null
  }
}

/**
 * REQ-035 F-15：落库的**瞬时**文件错误（并发写 / 句柄耗尽）重试一次就成，
 * 不该把一次抖动变成"用户的选择丢了"（事故里表现为返回 `interrupted`）。
 */
function isTransientFsError(cause: unknown): boolean {
  const code = (cause as { code?: unknown } | null)?.code
  return code === 'EAGAIN' || code === 'EBUSY' || code === 'EMFILE' || code === 'ENFILE'
}

/**
 * REQ-035 F-14：把成串的编排体检告警折叠成一行计数。
 *
 * 为什么：体检文案每条都带「问题 + 建议」两段，25 轨的片子一次能刷 8–12 条；
 * 这些文本全部进上下文，是 2026-10-24 会话 5 次压缩的直接推手之一。而 agent 真正
 * 需要的是**哪几类**（然后去 `report.lint[]` 拿定位），不是每条的完整措辞。
 *
 * 只在 ≥3 条时折叠：1–2 条保留原文（此时细节比上下文更值钱）。
 */
export function collapseLintWarnings(warnings: readonly string[]): string[] {
  const lint = warnings.filter((w) => w.startsWith('[编排体检'))
  if (lint.length < 3) return [...warnings]
  const rest = warnings.filter((w) => !w.startsWith('[编排体检'))
  const counts = new Map<string, number>()
  for (const text of lint) {
    const code = /ML-\d{2}/u.exec(text)?.[0] ?? '其它'
    counts.set(code, (counts.get(code) ?? 0) + 1)
  }
  const brief = [...counts.entries()].map(([code, n]) => (n > 1 ? `${code}×${n}` : code)).join(' / ')
  // S7（2026-11-28 超级月亮会话）：折叠把**全部**原文折掉了 ⇒ agent 只看到裸编号，
  // 同一批条目 20+ 轮无人消费。折叠保留首条全文（第 1 条是 agent 最可能先修的），
  // 其余照旧计数折叠——上下文预算只多一行，可行动性从零到一。
  return [
    `[编排体检] 命中 ${lint.length} 条：${brief}（首条原文见下一行；完整清单落盘路径见下方渲染报告——其余已折叠省上下文）`,
    lint[0] as string,
    ...rest,
  ]
}

/** 把产物结果渲染成模型可读的文本块。 */
function renderResult(args: unknown, value: unknown): ContentBlock[] {
  const result = value as GenerateResult
  // P1-4（2026-11-10）：draft 是半分辨率草稿（0.5 scale），落的是会被就地替换的
  // 草稿节点、不进版本链。回执原先只给尺寸数字，模型可能把粗片当交付档 ⇒ 首行标注。
  const draftTag = (args as { quality?: unknown } | null)?.quality === 'draft'
    ? '[草稿 draft · 半分辨率 · 勿作交付] '
    : ''
  const duration = result.duration !== undefined ? `, ${result.duration}s` : ''
  // CV-155：标签从「Drama 文件名」改为「后端产物名」并附上正确用法 —— 旧措辞让模型
  // 以为这个值可以链式传下去，实测它就是 image2vl / qc_shot 那 13 次 0.1s 500 的来源。
  const name = result.filename !== undefined
    ? `, 后端产物名: ${result.filename}（要作输入请用 @ref[节点标题]，勿直接当 filename 传）`
    : ''
  const warnings = result.warnings !== undefined && result.warnings.length > 0 ? `；注意: ${result.warnings.join('；')}` : ''
  const nodeId = result.nodeId !== undefined ? `；画布节点 id: ${result.nodeId}` : ''
  // A4/P1-6（2026-11-11）+ 2026-11-23 复发：url 是同源相对路径，模型拼到 cwd 下
  // 会多一层 projectId ⇒ read_image not found（真机白耗 bash ls + 重读两轮）。
  // 生成侧已把落盘绝对路径写进 diskPath，有就给模型，别让它猜。
  const disk = result.diskPath !== undefined && result.diskPath !== ''
    ? `；本地路径: ${result.diskPath}（read_image / media_probe 用这个，勿拼 url）` : ''
  const superseded = result.superseded !== undefined && result.superseded.length > 0
    ? `；已取代 ${result.superseded.length} 个旧版本（不再进默认合成）`
    : ''
  // CV-507：机械审计行——FAIL/WARN 明细 + 验收要素都进回执；PASS 只给一行摘要省上下文。
  const audit = result.audit !== undefined
    ? `；机械审计: ${result.audit.summary}` + (result.audit.verdict === 'pass' || result.audit.verdict === 'skipped'
      ? ''
      : `（${result.audit.details.slice(0, 4).join('；')}${result.audit.details.length > 4 ? `；等 ${String(result.audit.details.length)} 条` : ''}）`)
    : ''
  return [{ type: 'text', text: `${draftTag}已生成产物: ${result.url} (${result.width}x${result.height}${duration}${name})${warnings}${audit}${disk}${nodeId}${superseded}` }]
}

/** 分镜卡标题（节点血缘里 toolName 为分镜卡（`isShotCard`）的祖先）。 */
function shotCardTitleOf(nodes: readonly StudioCanvasNode[], node: StudioCanvasNode): string | undefined {
  for (const id of node.sourceIds) {
    const found = nodes.find((candidate) => candidate.id === id)
    if (found !== undefined && isShotCard(found)) return found.title
  }
  return undefined
}

/**
 * 抽帧同源 URL → 项目内绝对路径（`read_image` / `media_probe` 能直接吃的那种）。
 *
 * A4/P1-6（2026-11-11 真机复盘）：回执原先只给 `/canvas-studio/assets/<id>/x.jpg`，
 * 模型当作绝对路径去读 ⇒ `cannot read …: not found`，再 `find` 一次才拿到真路径。
 * 解析失败一律返回 undefined（回执退回给 URL）——一条辅助信息不能毁掉整条回执。
 */
function sampleDiskPath(assetsDir: string, url: string): string | undefined {
  try {
    return urlToAssetPath(assetsDir, url)
  } catch {
    return undefined
  }
}

/** CV-108：成片合成结果——补上「纳入 / 跳过」片段数，让「哪些镜进了成片」可核对。 */
function renderComposeResult(args: unknown, value: unknown): ContentBlock[] {
  const v0 = value as { spot?: boolean }
  // V1：spot-check 结果没有成片 URL，走专用文案（不进「已生成产物」模板）。
  if (v0.spot === true) {
    const v = value as Pick<ComposeToolResult, 'frames' | 'warnings' | 'report' | 'job' | 'overrideLines'>
    const lines = ['spot-check 完成（只渲指定帧，未编码成片）：']
    const spotFrames = [...(v.frames ?? [])].sort((a, b) => a.frame - b.frame)
    if (spotFrames.length > 0) {
      lines.push(`静帧 ${spotFrames.length} 张（画面类判据请逐张 read_image 看图取证后再汇报；确实没做成要明说"未做画面自检"）：`)
      for (const sample of spotFrames) lines.push(`- 第 ${sample.frame} 帧: ${sample.path ?? sample.url}`)
    }
    // 静帧是**合并后**的画面：手工轨若没并进来，这张图看不出差异，必须说清。
    for (const line of v.overrideLines ?? []) lines.push(line)
    for (const warning of v.warnings ?? []) lines.push(`⚠️ ${warning}`)
    if (v.report !== undefined) {
      const verdict = formatRenderVerdict(v.report)
      if (verdict !== '') lines.push(verdict)
      lines.push(formatRenderReport(v.report))
      lines.push(...lintReceiptLines(v.report.lint ?? [], v.report.lintPath))
    }
    if (v.job !== undefined) lines.push(formatRenderJobDiagnostics(v.job))
    return [{ type: 'text', text: lines.join('\n') }]
  }
  const blocks = renderResult(args, value)
  const v = value as {
    clipCount?: number
    skippedCount?: number
    audioComposition?: StudioAudioComposition
    warnings?: string[]
    frames?: ComposeToolResult['frames']
    report?: ComposeToolResult['report']
    job?: ComposeToolResult['job']
    probe?: boolean
    anchor?: ComposeToolResult['anchor']
    overrideLines?: string[]
  }
  if (v.clipCount === undefined) return blocks
  const skipped = v.skippedCount === undefined || v.skippedCount === 0 ? '' : `，跳过 ${v.skippedCount} 段失效片段`
  // CV-143：把音轨构成写进结果——agent 需要知道环境声是留是丢，才能向用户解释听感。
  const audio = v.audioComposition === undefined ? '' : `，音轨 ${AUDIO_COMPOSITION_LABELS[v.audioComposition]}`
  const first = blocks[0]
  const base = first !== undefined && first.type === 'text' ? first.text : ''
  const lines = [`${base}（纳入 ${v.clipCount} 段${skipped}${audio}）`]
  // CV-138 / CV-141：降级与「成片无声」这类事实不能被吞掉——模型看不见就等于用户不知道。
  for (const warning of v.warnings ?? []) lines.push(`⚠️ ${warning}`)
  // REQ-041 F6：手工轨覆盖是「画面里有一层不在 spec 里」的事实，必须进可见回执 ——
  // 否则模型改效果时仍会去手改 manifest（那正是真机要把第 2 屏椭圆轨道「重编后恢复」的起因）。
  for (const line of v.overrideLines ?? []) lines.push(line)
  // A4（2026-11-11）：自检行必须排在抽帧之前 —— 它决定「要看几张图」，排在后面等于
  // 判据晚到一步（真机会话实测：8 次 read_image 全发生在读完报告之前）。
  const verdict = v.report === undefined ? '' : formatRenderVerdict(v.report)
  if (verdict !== '') lines.push(verdict)
  // REQ-034 O-01：抽帧与报告必须进可见文本。schema 里早就有这两个字段，但文本渲染一直漏写
  // ⇒ 8 张抽帧已经落盘，模型却不知道，自己 ls 资产目录、翻 /tmp、再用 ffmpeg 重抽一遍。
  // `compose_video` 没这两个字段，自动跳过。
  //
  // REQ-035 F-07：这句"先看这几张图"在**无图像输入**时期是不可执行的指令
  // （2026-10-24 事故里 26 张抽帧 0 次被消费，agent 只能自写 PNG 解码器）。
  // 2026-11-04 起网关模型行声明了 image input，恢复成无条件取证的硬要求；
  // 仍保留"未做画面自检"的诚实出口，防止能力声明失效时又变成空话。
  const frames = v.frames ?? []
  if (frames.length > 0) {
    const listed = [...frames].sort((a, b) => a.frame - b.frame)
    lines.push(`抽帧 ${listed.length} 张（按上面的自检行决定看几张：全绿就看第 1 张确认构图，有红项按红项改 —— `
      + '**不要为了「看得仔细」逐张翻图**，判据比肉眼可靠且便宜；一张都没看要明说"未做画面自检"）：')
    for (const sample of listed) lines.push(`- 第 ${sample.frame} 帧: ${sample.path ?? sample.url}`)
  }
  if (v.report !== undefined) {
    lines.push(formatRenderReport(v.report))
    // B-3（CV-439）：折叠行的「计数」在这里接上「前 N 条原文 + 落盘路径」——
    // 会话 15 实测折叠后 13 条定位没人读；要修哪条，看这里即可，不必翻结构化字段。
    lines.push(...lintReceiptLines(v.report.lint ?? [], v.report.lintPath))
  }
  if (v.job !== undefined) lines.push(formatRenderJobDiagnostics(v.job))
  // 骨架优先出片：锚点是「下一轮从哪儿接着改」的唯一答案 —— 必须进可见文本，
  // 否则模型只看到 report.job 里的结构化字段，仍会回去重推整片（CV-108 同款教训）。
  if (v.anchor !== undefined) {
    lines.push(`锚点 v${String(v.anchor.version)} · ${String(v.anchor.trackCount)} 轨 · 已写入 ${v.anchor.progressPath}`
      + '（下一轮读它或该版快照续做，**不要重推整片**）')
  }
  // 收尾交付反指令（2026-11-13 真机用例 1）：交付环节此前零指引 ⇒ 模型带着其他环境
  // 的先验幻觉调用不存在的 `present` 工具（UNKNOWN_TOOL + 一次 write_note 兜底）。
  // 这句话必须出现在回执尾部 = 幻觉发生的精确时刻；草稿 / 探针渲染不是交付时点，不占口。
  if (v.probe !== true && v.report?.quality !== 'draft') {
    lines.push('成片已落项目资产并在画布可见。收尾交付：`write_note` 落交付卡（片长 / 分辨率 / 音轨 / 成片路径）'
      + '+ 回复 1-3 行结论即可 —— **工具清单里没有 present / show / deliver 类工具，勿调用**。')
  }
  return [{ type: 'text', text: lines.join('\n') }]
}

/** REQ-035 F-01：把诊断快照转成 schema 友好的载荷（null 一律改缺省）。 */
function jobDiagnosticsPayload(d: RenderJobDiagnostics): NonNullable<ComposeToolResult['job']> {
  return {
    id: d.id,
    path: d.path,
    settled: d.settled,
    takeover: d.takeover,
    waitedMs: Math.round(d.waitedMs),
    maxProgress: d.maxProgress,
    ...(d.claimedAt === null ? {} : { claimedAt: d.claimedAt }),
    ...(d.firstFrameAt === null ? {} : { firstFrameAt: d.firstFrameAt }),
    ...(d.fallbackReason === undefined ? {} : { fallbackReason: d.fallbackReason }),
  }
}

/**
 * REQ-035 F-01：工单生命周期 → 一行文本。
 *
 * 为什么要进模型可见文本：失败时它决定"该改画面还是该查执行器"，成功时它解释
 * "这次为什么快/慢"。此前这条信息只存在于宿主内存与日志里。
 */
function formatRenderJobDiagnostics(job: NonNullable<ComposeToolResult['job']>): string {
  const who = job.path === 'render-host' ? '隐藏渲染窗口' : '画布页'
  const claimed = job.claimedAt === undefined
    ? '未认领'
    : `已于 ${new Date(job.claimedAt).toLocaleTimeString('zh-CN', { hour12: false })} 认领`
  const first = job.firstFrameAt === undefined ? '无首帧' : '已出首帧'
  const takeover = job.takeover ? ' · 曾改派' : ''
  // CV-447（P0-B）：成功单也带回退原因 —— 解释「这次为什么走画布页/为什么慢」。
  const fallback = job.fallbackReason === undefined ? '' : ` · 回退原因：${job.fallbackReason}`
  return `工单：${who} · ${claimed} · ${first} · 进度 ${Math.round(job.maxProgress * 100)}% · 用时 ${(job.waitedMs / 1000).toFixed(1)}s${takeover}${fallback}`
}

/** 秒值展示：整数不带小数尾巴，小数留一位（标题与结果文案共用，避免两处漂移）。 */
function cutSecondsLabel(seconds: number): string {
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1)
}

/** BUG-002：裁剪结果——说清「裁了哪一段、真实多长、新节点在哪」，并转达 warnings。 */
function renderCutAudioResult(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as CutAudioToolResult
  const lines = [
    `已裁剪音频: ${v.url}（${cutSecondsLabel(v.start)}–${cutSecondsLabel(v.end)}s，真实时长 ${v.duration}s）；画布节点 id: ${v.nodeId}`,
  ]
  for (const warning of v.warnings ?? []) lines.push(`⚠️ ${warning}`)
  return [{ type: 'text', text: lines.join('\n') }]
}

/**
 * `cut_audio` 入参解析：三种形态都认 —— 画布节点 id、`@ref[显示名]`、项目本地
 * 资产文件名。**不走 `resolveRefValue`**：那条链把引用换成 Drama 后端句柄
 * （asset_id）并可能触发 promote 上传，而裁切只需要本地磁盘文件；这里反其道取节点
 * `url` 的 basename，零网络往返（与 BUG-009「上传永不阻塞公网往返」同一取向）。
 *
 * @returns 文件名（供 `cutAudioSegment`）与源节点（供血缘 sourceIds；裸文件名无源节点）。
 */
async function resolveCutAudioSource(
  nodes: readonly StudioCanvasNode[],
  projectId: string,
  value: string,
  library: AssetLibrary,
  registry: ProjectRegistry,
): Promise<{ file: string; source: StudioCanvasNode | undefined }> {
  const refTokens = parseRefTokens(value)
  const token = (refTokens[0] ?? value).trim()
  if (token === '') {
    throwError('CS-USER-ERR', { message: 'audio 不能为空：请传画布音频/视频节点的 id、@ref[显示名]，或项目本地音频文件名', detail: 'empty audio ref' })
  }
  // REQ-001（§8-D 旁路①）：`lib:<id>` → 物化进当前项目 assets 后按本地文件裁切。
  // 不走 Drama 句柄（本链的既定取向），也必须在 findNodeByRef / 文件名回落之前拦 ——
  // `isAssetFileName` 不含 `:`，不拦会被误报成「画布上没有可引用的节点」。
  const libId = libraryIdOfHandle(token)
  if (libId !== undefined) {
    const asset = await library.require(libId)
    const media = asset.media.find((entry) => entry.kind === 'audio')
      ?? asset.media.find((entry) => entry.kind === 'video')
    if (media === undefined) {
      throwError('CS-USER-ERR', {
        message: `资产库资产「${asset.name}」没有音频/视频媒体，无法裁切；可裁的素材需先补上传音视频`,
        detail: `library asset has no cuttable media: ${asset.id}`,
      })
    }
    const { file } = await materializeLibraryMedia(library, registry, projectId, asset.id, media)
    return { file, source: undefined }
  }
  // CV-376：**带媒体扩展名的裸文件名优先当文件**。`findNodeByRef` 现在也认资产文件名
  // （模型常把工具返回的 URL 末段当句柄），不先拦就会把 `song.mp3` 解析成那个节点 ——
  // 本链的分工是「`@ref[...]` 才是引用节点，裸文件名就是 assets/ 下的文件」，且裸名不该
  // 产生血缘。但必须带媒体扩展名：裸节点 id（`2b97416c-…`）形状也过 `isAssetFileName`，
  // 若走这条分支会被 `classifyFile` 判「未知类型」永远裁不了（2026-12-15 真机 session-3db418cc
  // 连试 3 次 id / local: / assets/ 前缀，第 4 次加 `.mp3` 才成功）。
  const bareFileName = refTokens.length === 0 && isAssetFileName(token) && classifyFile(token) !== null
  if (bareFileName) return { file: token, source: undefined }
  const node = findNodeByRef(nodes, token)
  if (node === undefined) {
    // 没命中节点时回落成「文件名」。但中文/带空格/无扩展名的串不可能是可裁资产名 ——
    // 硬走下游会把「你引用的东西不存在」说成文件名问题，模型会照着去改文件名而不是
    // 去核对节点标题或直接传节点 id。这里先分诊。
    if (!isAssetFileName(token) || classifyFile(token) === null) {
      throwError('CS-USER-ERR', {
        message: `画布上没有可引用的节点「${token}」，它也不是项目资产文件名；请传节点 id 本身（不要加 .mp3 / local: / assets/ 前缀）、@ref[节点标题]，或 assets/ 下的纯文件名（如 <nodeId>.mp3）`,
        detail: `no node for ref and not a cuttable plain asset name: ${token}`,
      })
    }
    return { file: token, source: undefined }
  }
  if (node.url === undefined) {
    throwError('CS-USER-ERR', { message: `节点「${node.title}」还没有媒体文件（可能尚未生成完成），无法裁切`, detail: `node ${node.id} has no url` })
  }
  const key = assetKeyFromUrl(node.url)
  if (key === null || !key.startsWith(`${projectId}/`)) {
    throwError('CS-USER-ERR', { message: `节点「${node.title}」的文件不是本项目本地资产，无法裁切；请改用本地上传的音频节点`, detail: `non-local url on node ${node.id}` })
  }
  return { file: key.slice(projectId.length + 1), source: node }
}

/** CV-108：给模型看的镜头清单（id / 版本 / 状态），供 replaces 与 clipIds 精确引用。 */
function renderShotList(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as {
    shots: Array<{ id: string; title: string; status: string; version: number; duration?: number; shotCard?: string; supersededBy?: string }>
  }
  if (v.shots.length === 0) return [{ type: 'text', text: '画布上还没有视频片段。' }]
  const lines = v.shots.map((shot) => {
    const tag = shot.status === 'active' ? `v${shot.version}` : `v${shot.version}（${shot.status === 'retired' ? '已作废' : '已失效'}）`
    const duration = shot.duration === undefined ? '' : ` ${shot.duration}s`
    const card = shot.shotCard === undefined ? '' : ` · ${shot.shotCard}`
    return `- ${shot.title || '未命名片段'}${card} · ${tag}${duration} · id=${shot.id}`
  })
  return [{ type: 'text', text: `当前镜头清单（${v.shots.length} 段）：\n${lines.join('\n')}\n\n重出某镜时把旧版 id 传给 video_generate / video_composite 的 replaces；精确合成时把要用的 id 传给 compose_video 的 clipIds。` }]
}


/** 把上传结果渲染成模型可读的文本块。 */
function renderUploadResult(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as { filename: string }
  return [{ type: 'text', text: `已上传到 Drama Backend: ${v.filename}` }]
}

/** 把 character_sheet 结果渲染成模型可读的文本块（含 SAME 块注入纪律提示）。 */
function renderCharacterSheetResult(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as CharacterSheetResult
  return [{
    type: 'text',
    text: [
      `已建立一致性资产卡「${v.name}」（id=${v.assetId}）。`,
      `四视图拼图（资产卡唯一锚点）: ${v.url}`,
      // CV-155：原文案「可直接用于 image_generate 的 filenames」是错的 —— 这是后端
      // 产物名，直接传会 500；正确用法是引用画布节点让 Host 换句柄。
      `锚点后端产物名: ${v.filename}（**作参考请用 @ref[节点标题]，勿直接当 filenames 传**；四视图拼图整图作参考，官方 reference-sheet 用法，拼图自带视角/身份标签）。`,
      '后续所有含该角色的镜头，prompt 必须以该角色的锁定描述开头逐字节复用，参考图使用该锚点 filename。',
    ].join('\n'),
  }]
}

/** 把 look_card 结果渲染成模型可读的文本块（含逐镜注入纪律与锚点用法）。 */
function renderLookCardResult(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as LookCardResult
  const lines = [
    `已建立 Look 卡「${v.name}」（id=${v.assetId}）—— 全片视觉基调的权威来源。`,
    '冻结的 5 项 tokens（每镜 prompt 以它开头逐字节复用）：',
    v.lockedPrompt,
  ]
  const anchor = v.anchors[0]
  if (anchor !== undefined) {
    // CV-155 同一条纪律：锚点上的 filename 是**后端产物名**，作参考图必须走 @ref 换句柄。
    const title = anchor.title === '' ? '' : `（标题「${anchor.title}」）`
    lines.push(`视觉锚点${title}: ${anchor.url} —— 要把它作参考图，请用 @ref[${anchor.title}]，不要直接把产物名 ${anchor.filename ?? ''} 填进 filename / filenames。`)
  } else {
    lines.push('本卡无视觉锚点（仅文字 tokens）—— 符合「Look 优先走文字注入、不占参考图席位」的默认策略（后端 image2image 只有 4 个图片槽位）。')
  }
  lines.push('逐镜注入顺序：Look tokens → 该角色 lockedPrompt → 本镜 NEW ACTION / CAMERA。tokens 或样张改动后**同名重调本工具覆盖**，不要新建第二张卡。')
  for (const warning of v.warnings ?? []) lines.push(`⚠️ ${warning}`)
  return [{ type: 'text', text: lines.join('\n') }]
}

/** 把 music_generation 结果渲染成模型可读的文本块（含 compose 接入指引）。 */
function renderMusicResult(args: unknown, value: unknown): ContentBlock[] {
  const v = value as MusicResult
  const prompt = (args as { prompt?: unknown } | null | undefined)?.prompt
  const lines = [
    `BGM 已生成并落到画布（节点 id=${v.nodeId}）。`,
    `音频: ${v.url}（后端产物名 ${v.filename}）`,
    // CV-127：回显规格，供成片时长对齐。0.7.0 对拍后不再有 bpm 回显（后端不消费）。
    `成片合成时传 compose_video 的 bgmNodeId=${v.nodeId} 即可混音（自动淡入淡出）；不要把音频节点传给 clipIds（clipIds 只收视频片段）。`,
  ]
  // CV-130：歌词随节点落盘，回显首行让模型确认「唱的就是这份词」；纯器乐不刷屏。
  if (v.lyrics !== '[Instrumental]') {
    const firstLine = v.lyrics.split('\n').map(line => line.trim()).find(line => line.length > 0) ?? ''
    lines.push(
      `歌词已随节点上画布（双击节点打开播放器窗口看全文）${firstLine.length > 0 ? `；首行：${firstLine}` : ''}。`
      + '若用户要求改词，重新调用 music_generation 并传入新的 lyrics，不要在对话里贴词交差。',
    )
  } else {
    lines.push('已按纯器乐模式生成（instrumental=true，请求体 lyrics 为空串；后端走官方纯器乐链路：写谱 → 把 Vocal 轨音符移入 Ins 轨 → 重新渲染，保证无 Vocal）。')
    // CV-545 体检保留为 prompt 质量提示（不再作为「可能有人声」的告警）。
    const lint = lintInstrumentalCaption(prompt)
    if (lint.risky.length > 0) {
      lines.push(`ℹ️ prompt 含易人声化词：${lint.risky.map((term) => `\`${term}\``).join('、')}——纯器乐已由 instrumental 开关保证无人声，不影响交付；若想编曲更干净可换有明确起音的乐器（见 music-prompt-writing）。`)
    }
    if (lint.missingExclusions.length > 0) {
      lines.push(`ℹ️ prompt 未写排除词：${lint.missingExclusions.map((term) => `\`${term}\``).join('、')}——instrumental 开关已保证纯器乐，排除词仅为提示词质量加分项（非必需）。`)
    }
  }
  if (v.attempts > 1) {
    lines.push(`（首次请求失败，共尝试 ${v.attempts} 次后成功——后端偶发 500，非参数问题。）`)
  }
  if (Array.isArray(v.variants) && v.variants.length > 0) { // D-06：抽卡回显——全部节点 id 并列，选定后其余作废
    lines.push(`多版抽卡（${v.variants.length + 1} 版并列落画布）：主选 ${v.nodeId}；其余变体 ${v.variants.map((variant) => `${variant.nodeId}（${variant.duration.toFixed(1)}s）`).join('、')}。用时间轴「音频」抽屉并排试听后定稿，未选中变体请作废（画布右键作废），避免后续合成误用。`)
  }
  return [{ type: 'text', text: lines.join('\n') }]
}

/** 把 tts_voiceover 结果渲染成模型可读的文本块（含文本回显与时长口径）。 */
function renderSpeechResult(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as SpeechResult
  const durationNote = v.duration > 0 ? `配音真实时长 ${v.duration}s（ffprobe 实测）。` : '时长探测失败（未伪造，节点不显示角标）。'
  const warnNote = v.warnings !== undefined && v.warnings.length > 0 ? `\n⚠️ ${v.warnings.join('；')}` : ''
  return [{ type: 'text', text: `配音已生成并落到画布（节点 id=${v.nodeId}）。\n音频: ${v.url}（后端产物名 ${v.filename}）\n${durationNote}${warnNote}文本已随节点落盘（双击节点打开播放器窗口看全文）。若要改词，重新调用 tts_voiceover 并传新的 text；不要在对话里贴文本交差。\n要把这段旁白混进成片：传 compose_video 的 bgmNodeId=${v.nodeId}（旁白节点会被**自动识别为旁白轨**：满音量、不加淡入淡出、允许短于成片，音轨构成报「旁白」而非「纯 BGM」）；**多句旁白**：多镜成片直接给 compose_video 传 voiceOverNodeIds: [本节点id, ...] 数组（按顺序零间隙排布，结果文本逐句回显起止）；需要各自指定起点时，拆成多段分别调用配音工具生成，再按镜头/时间轴编排。` }]
}

/** 结果文本里的一句话截断（表格单元格用：竖线会撕裂 markdown 表）。 */
function clipCell(text: string, limit: number): string {
  const flat = text.replace(/\|/gu, '／').replace(/\n+/gu, ' ')
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

/**
 * 把 `tts_narration` 的结果渲染成模型可读的文本块。
 *
 * 这份文本承担一件事：**把「帧号已验证」这件事说清楚**，并给出可直接抄的
 * `voiceOver` 数组。模型看到数字之后最常见的两种回退是 ① 自己再算一遍（错位）
 * ② 把 `src` 换成 `@ref[...]`（manifest 拒收）—— 两条都在这里点名禁止。
 */
function renderNarrationResult(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as NarrationToolResult
  const rows = v.clips.map((clip) => `| ${clip.index + 1} | ${clip.startFrame} | ${clip.endFrame} | ${clip.duration > 0 ? `${clip.duration}s` : '探测失败'} | \`${clip.nodeId}\` | ${clipCell(clip.text, 28)} |`)
  const anchorNote = v.anchorSource === 'given'
    ? `沿用你提供的参考音（锚节点 ${v.anchorNodeId} = 第一段产物）`
    : `第一段即锚（节点 ${v.anchorNodeId}），后 ${v.clips.length - 1} 段都克隆它 —— 零额外合成`
  const warnNote = v.warnings.length > 0 ? `\n⚠️ ${v.warnings.join('\n⚠️ ')}\n` : ''
  const measuredTotalSec = v.clips.reduce((sum, clip) => sum + (clip.duration > 0 ? clip.duration : 0), 0)
  return [{
    type: 'text',
    text: `旁白已批量合成 ${v.clips.length} 段，帧号已按 ${v.fps}fps 算好。\n`
      + `音色锚：${anchorNote}。\n\n`
      + '| # | 起帧 | 结束帧 | 时长 | 节点 | 文本 |\n|---|---|---|---|---|---|\n'
      + `${rows.join('\n')}\n\n`
      + `旁白总占 0–${v.totalFrames} 帧（${(v.totalFrames / v.fps).toFixed(2)}s）。\n`
      + `缓存复用 ${v.cacheHits}/${v.clips.length} 段（文本+音色+镜位未变，未重新合成、未新增画布节点）。\n`
      + `各段实测合计 ${measuredTotalSec.toFixed(2)}s 为旁白真实总时长（合成前估算 ${v.estimatedSeconds.toFixed(1)}s，${v.estimatedCharsPerSecond.toFixed(2)} 字/秒${v.charsPerSecondSource === 'measured' ? '，本项目实测语速' : '，默认语速'}，仅参考；以各段 duration 之和为准，无需据此调 speed 或重配）。\n`
      + `${warnNote}\n`
      + '**下一步：把各段旁白接入对应镜头/成片**（web-native 路线用 `web_render_timeline` 的旁白轨；生成路线用 `compose_video` 的 `voiceOverNodeIds` 或按镜音频节点）。\n'
      + '**各段旁白的起点帧与同源 URL 参考**（帧号已按当前 fps 算好，不要自己再加一遍；`src` 是同源 URL，不要换成 @ref / 节点 id）：\n'
      + '```json\n' + JSON.stringify(v.voiceOver, null, 2) + '\n```\n'
      + `请确认成片帧率 = ${v.fps}、总帧数 ≥ ${v.totalFrames}（不够就补片尾静帧或删句）。想让某一段单独移位时，要同步检查后面的段有没有被压到一起。\n`
      + '本片是「旁白 + 有声视频轨」时注意：视频轨原生对白与旁白会同时出声，需要二选一就把视频轨 `muted` 掉。',
  }]
}

/** 把 `list_library_assets` 结果渲染成模型可读的文本块（含可直接用的 `lib:` 句柄）。 */
function renderLibraryList(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as LibraryListToolResult
  if (v.assets.length === 0) {
    return [{
      type: 'text',
      text: '资产库里没有匹配的条目。\n'
        + '不要编造 id：可以先用 `add_to_library` 把画布上已有的节点存进去（音色用 category="voice"），或用 `list_references` 看本项目的参考素材。',
    }]
  }
  const rows = v.assets.map((asset) => `| \`${asset.refHandle}\` | ${asset.categoryLabel} | ${clipCell(asset.name, 24)} | ${asset.mediaCount}${asset.hasAudio ? '（含音频）' : ''} | ${clipCell(asset.description, 30)} |`)
  return [{
    type: 'text',
    text: `资产库命中 ${v.total} 条${v.truncated ? `（只回了前 ${v.assets.length} 条，用 q 收窄）` : ''}。\n\n`
      + '| 引用句柄 | 分类 | 名称 | 媒体 | 描述 |\n|---|---|---|---|---|\n'
      + `${rows.join('\n')}\n\n`
      + '引用时**一律用第一列的 `lib:<id>` 句柄**（不是名称、不是 id 裸值）：\n'
      + '- 音色 → `tts_voiceover` / `tts_narration` 的 `refaudio: "lib:<id>"`（该条目必须含音频）\n'
      + '- 角色/场景/物件 → 生成类工具的参考图参数、`@ref[lib:<id>]`\n'
      + '句柄解析由 Host 负责物化（库文件会拷进当前项目的 assets 再换后端句柄），你不必也不该自己拷文件。',
  }]
}

/** 把 `add_to_library` 结果渲染成模型可读的文本块。 */
function renderLibraryCreated(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as LibraryAddToolResult
  return [{
    type: 'text',
    text: `已存入资产库：${v.categoryLabel}「${v.name}」（id \`${v.id}\`，媒体 ${v.mediaCount} 份）。\n`
      + `以后引用它用 \`${v.refHandle}\`：${v.note}\n`
      + '跨项目可用（资产库是全局的）；用户也能在资产库界面里改名 / 试听 / 删除。',
  }]
}

/**
 * CR-001：compose_video 缺省选片——只取「逐镜视频片段」并按生成顺序排序，
 * 排除成片节点（toolName='compose'）。否则二次合成会把上一版成片当片段再拼
 * 一次，递归叠加。
 *
 * CV-108：再排除失效版本（被新版取代 / 已作废）——返工、重复生成的旧片段
 * 不再混入成片（此前一段镜头出 2~3 版时全部被拼进去）。
 * 纯函数便于单测；显式传 clipIds 时不经过此逻辑。
 */
export function defaultComposeClips(nodes: readonly StudioCanvasNode[]): string[] {
  return nodes
    .filter(isShotClip)
    .sort((left, right) => left.createdAt - right.createdAt)
    .map(node => node.id)
}

/**
 * 单条画布文本节点的截断上限（字符）。write_script 文案可能上千字且对白需要
 * 被逐字引用，400 会砍掉关键信息；2000 能完整容纳绝大多数便签/文案/分镜表，
 * 同时防止粘贴的超长文本节点撑爆工具结果。截断时显式标注剩余长度。
 */
const NOTE_TEXT_LIMIT = 2000
/** 最多返回的画布文本节点条数（按创建时间倒序取最新）。 */
const MAX_NOTES_RETURNED = 10

interface CanvasNote {
  title: string
  source: string
  text: string
  /** P2-3：文本附件在 assets/ 下的落盘文件名（拿不到 url 时缺省）。 */
  file?: string
}

function clipNoteText(text: string): string {
  return text.length > NOTE_TEXT_LIMIT
    ? `${text.slice(0, NOTE_TEXT_LIMIT)}…（已截断，全文 ${text.length} 字符）`
    : text
}

/**
 * P2-3（2026-11-10）：把画布文本节点转成回执条目，并给出 assets/ 落盘文件名。
 *
 * md / txt 附件落盘在 assets/ 下，但 `notes[].text` 只给 2000 字预览；模型过去要先
 * `bash find *.md` 才能拿到全文。这里与图片「本地图」同口径直接把文件名带回执。
 * 放在模块级而非 `createStudioTools` 内联：`file-size-guard` 的函数跨度棘轮只准减不准增。
 */
function canvasNoteOf(node: StudioCanvasNode) {
  const parts = (node.url ?? '').split('/').filter(Boolean)
  const idx = parts.indexOf('assets')
  const localFile = idx >= 0 ? parts[idx + 2] : parts.at(-1)
  const file = typeof localFile === 'string' && /\.(md|txt|markdown)$/i.test(localFile) ? localFile : null
  return {
    title: node.title ?? '文本',
    source: node.toolName ?? node.kind,
    text: clipNoteText(node.text!.trim()),
    ...(file !== null ? { file } : {}),
  }
}

/** 把参考图列表与画布文本节点渲染成模型可读的文本块。 */
function renderReferenceList(_args: unknown, value: unknown): ContentBlock[] {
  const v = value as {
    references: Array<{ id: string; kind?: string; title: string; role: string; strength: number; filename: string | null; url?: string; status?: string }>
    notes: CanvasNote[]
    assets: Array<{
      id: string
      name: string
      role: string
      lockedPrompt: string
      negativePrompt: string | null
      anchors: Array<{ id: string; title: string; filename: string | null }>
    }>
    library?: Array<{ category: string; name: string; aliases: string[]; description: string; id: string; media: number }>
  }
  const parts: string[] = []
  // 资产卡优先：它是跨镜头一致性的权威锚点，agent 读到这里就该拿 lockedPrompt
  // 与锚点分图，而不是临场回忆或改用别的参考图。
  if (v.assets.length > 0) {
    const lines = v.assets.map((a) => {
      // CV-277：锚点分图补节点 id —— 标题取自提示词前 12 字，可能带省略号且不唯一，
      // `@ref[标题]` 走精确匹配易失配；`@ref[<节点 id>]` 是稳定写法。
      const anchors = a.anchors.length > 0
        ? a.anchors.map((p) => `${p.filename !== null ? p.filename : `${p.title}（需 upload_image）`}（id=${p.id}）`).join('、')
        : '无分图（锚点缺失）'
      const negative = a.negativePrompt !== null ? `\n   负面约束：${a.negativePrompt}` : ''
      return `- [${a.role}] ${a.name}（id=${a.id}）\n   lockedPrompt（逐字节复用）：${a.lockedPrompt}\n   锚点分图 filename：${anchors}${negative}`
    })
    parts.push(`一致性资产卡（${v.assets.length}）：\n${lines.join('\n')}`)
  }
  if (v.references.length === 0) {
    parts.push('当前项目没有标记为参考的素材。可先用上传功能添加参考，或生成一张图后它默认成为参考；链接类参考用 download_video 落盘。')
  } else {
    const lines = v.references.map((r, i) => {
      const kind = r.kind ?? 'image'
      // REQ-037/CV-406：filename 只对图片类有意义（后端上传句柄）；视频/音频/文本
      // 节点用 url 直连，不需要（也拿不到）Drama filename，不误导 agent 去跑 upload_image。
      const name = kind !== 'image'
        ? `kind=${kind}`
        : r.filename !== null ? `filename=${r.filename}` : '需先 upload_image(url) 取文件名'
      const badge = r.status === 'superseded' ? '，已被新版取代' : r.status === 'retired' ? '，已作废' : ''
      // CV-277：节点标题取自提示词前 12 字（`promptSummary`），可能带省略号且不唯一 ——
      // `@ref[标题]` 走的是**标题精确匹配**（`findNodeByRef`），标题被截断/改名就会
      // 解析失败（揽月湾实测：agent 因标题截断不敢用 @ref，绕道 upload_image 多跑
      // 一趟）。补 id 作第二抓手，模型可用 `@ref[<节点 id>]` 稳定命中。
      // 写法对齐 `describeShotCards`（提交分镜后的回执同款）。
      // D6（2026-11-04）：模型过去要 list_references + bash ls 两步才能把 @ref[id]
      // 变成 read_image 的本地路径。url 里已带 assets 文件名，回执直接给出，省掉探测。
      const urlParts = (r.url ?? '').split('/').filter(Boolean)
      const assetIdx = urlParts.indexOf('assets')
      const localFile = assetIdx >= 0 ? urlParts[assetIdx + 2] : urlParts.at(-1)
      const localHint = localFile && /\.(png|jpe?g|webp|gif)$/i.test(localFile)
        ? `，本地图 assets/${localFile}`
        : ''
      return `${i + 1}. [${r.role}] ${r.title}（id=${r.id}${badge}，强度 ${r.strength}，${name}${localHint}）`
    })
    parts.push(`可用参考素材（${v.references.length}）：\n${lines.join('\n')}\n读图：需要直接看某张本地图时，用 read_image(file_path=<会话 cwd>/assets/<上面「本地图」给的文件名>)，不必再 bash ls 探测；产物 URL / filename 句柄不是本地图片路径。`)
  }
  // REQ-001：全局资产库（跨项目四分类）。id 是 `lib:<uuid>` —— agent 拿到后在任意
  // filename / ref 参数里逐字写 `@ref[lib:<id>]`（或裸 `lib:<id>`），解析链自动
  // 物化到当前项目（system prompt 截断时这里是第二查询通道）。
  if (v.library !== undefined && v.library.length > 0) {
    const lines = v.library.map((item) => {
      const aliases = item.aliases.length > 0 ? `（别名：${item.aliases.join('、')}）` : ''
      const description = item.description !== '' ? ` — ${item.description}` : ''
      const media = item.media > 0 ? `，媒体 ${item.media} 份` : '，无媒体（不可作文件引用）'
      return `- [${item.category}] ${item.name}${aliases} id=${item.id}${description}${media}`
    })
    parts.push(
      `全局资产库（${v.library.length}，跨项目可引用）：\n${lines.join('\n')}`
      + '\n引用写法：在任意 filename / ref 参数里逐字使用 `@ref[lib:<id>]`（或裸 `lib:<id>`），Host 会自动把媒体物化到当前项目——不要改写、不要翻译 id。',
    )
  }
  if (v.notes.length > 0) {
    const lines = v.notes.map((n, i) => {
      // P2-3（2026-11-10）：md/txt 附件正文回执只给 2000 字预览，模型过去要
      // `bash find *.md` 才能拿到全文路径 ⇒ 直接把本地文路径随节点给出。
      const hint = n.file !== undefined
        ? `\n   本地文 assets/${n.file}（上面是 2000 字预览；全文用 read(file_path=<会话 cwd>/assets/${n.file})，不必 bash find）`
        : ''
      return `${i + 1}. 【${n.source}】${n.title}：${n.text}${hint}`
    })
    parts.push(`画布文本节点（${v.notes.length}）：\n${lines.join('\n')}`)
  }
  return [{ type: 'text', text: parts.join('\n\n') }]
}

/**
 * 解析 `inspect_image` 的 `points` 入参：`"30,40;50,60"`（画布百分比，x/y 中心语义）。
 *
 * 越界坐标**不在这里拒收** —— 交由 `samplePixels` 夹回并标记 `clamped`，因为「我要的是
 * 屏幕边缘」与「我给错坐标了」必须能从结果里分辨，而不是在入口一起报错。
 * 非法项（非数字 / 缺一维）静默跳过：一条写错的点不该让整批测量失败。
 */
function parseSamplePoints(raw: unknown): { x: number; y: number }[] {
  if (typeof raw !== 'string' || raw.trim() === '') return []
  const points: { x: number; y: number }[] = []
  for (const chunk of raw.split(';')) {
    const [rawX, rawY] = chunk.split(',')
    const x = Number(rawX)
    const y = Number(rawY)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    points.push({ x, y })
    if (points.length >= 32) break
  }
  return points
}

/**
 * 布局表的统一输出形态（read / write / clear 三处共用 —— 三份文案必然漂移）。
 */
function renderLayoutTable(
  table: ReturnType<typeof normalizeLayoutTable>['table'],
  dropped: readonly string[],
): string {
  const names = Object.keys(table)
  return [
    names.length === 0
      ? '布局表为空（还没量过任何区域）。'
      : `布局表共 ${String(names.length)} 块（画布百分比，x/y 是中心，与 web-native HTML 的 box 同口径）：\n${layoutTableToManifestSnippet(table)}`,
    ...(dropped.length === 0 ? [] : [`⚠️ 已丢弃 ${String(dropped.length)} 条非法条目：${dropped.join('；')}`]),
    ...(names.length === 0 ? [] : ['把上面的片段**展开进 manifest** —— `render_composition` 不读 layout.json，manifest 里写下的数字才是真值。']),
  ].join('\n\n')
}

/**
 * 从会话工作区目录解析绑定的 Canvas Studio 项目 id。
 * 项目的工作区目录即 `project.dir`；精确匹配优先，否则取最长前缀匹配
 * （会话 cwd 落在项目目录内的子路径时也能命中）。
 */
export async function resolveProjectId(registry: ProjectRegistry, cwd: string | undefined): Promise<string> {
  if (!cwd) {
    throwError('CS-USER-ERR', { message: '当前会话未绑定工作区，请先在左侧打开或创建一个 VideoBuddy 项目' })
  }
  const projects = await registry.list()
  let match: string | null = null
  let bestLength = -1
  for (const project of projects) {
    const dir = project.dir
    if (dir === cwd || cwd.startsWith(dir + sep)) {
      if (dir.length > bestLength) {
        bestLength = dir.length
        match = project.id
      }
    }
  }
  if (match === null) {
    throwError('CS-USER-ERR', { message: '当前会话工作区未绑定任何 VideoBuddy 项目，请先在左侧打开或创建一个项目' })
  }
  return match
}

/**
 * REQ-034 · B3：`render_composition` 的 `projectId` 收口（纯函数，便于单测）。
 *
 * 该工具是唯一「可选显式 projectId」的工具，模型很容易按习惯填 `"current"` /
 * `"default"` 这类**伪 id**。若不校验：宿主会把渲染工单登记到这个伪 id 名下，
 * 而画布客户端永远用真实项目 id 轮询 ⇒ 两边对不上 ⇒ 白等到 `CS-RENDER-TIMEOUT`
 * （2026-10-16 桌面验收实测踩中，一次 10 分钟）。故显式传入的 id 必须是注册表里的
 * 真项目，否则**当场快速失败**（省略参数则按 cwd 解析，不会走这里）。
 *
 * @param explicit - 显式传入的 projectId（未传为 null）
 * @param knownProjectIds - 注册表现有项目 id 集合
 */
export function assertRenderCompositionProjectId(
  explicit: string | null,
  knownProjectIds: readonly string[],
): void {
  if (explicit === null) return
  if (knownProjectIds.includes(explicit)) return
  throwError('CS-USER-ERR', {
    message: `projectId「${explicit}」不是有效的 VideoBuddy 项目 id。请**省略 projectId 参数**（会自动取当前会话项目）后重试。`,
  })
}

/**
 * REQ-041 F3：`spotFrames` 条数守卫（纯函数，便于单测）。
 *
 * 2026-11-25 真机：一次传 9 帧，`normalizeSpotFrames` **静默**截到 8 ⇒ 模型以为 9 处
 * 都验过了，最后一帧从没渲过（`skill` 契约本来就是 1–8）。越界是脏参数：入口拒收并
 * 告诉它怎么办（0 帧 / 末帧 / 场景边界由 `withStructuralSpotFrames` 自动补，别自己填满）。
 */
export function assertSpotFrameCount(frames: readonly unknown[], limit: number = MAX_SPOT_FRAMES): void {
  if (frames.length <= limit) return
  throwError('CS-USER-ERR', {
    message: `spotFrames 一次最多 ${limit} 帧（这次传了 ${frames.length}）。请只保留判据帧`
      + `（0 帧、末帧与各场景边界由工具自动补，不必自己填），或拆成两次调用。`,
  })
}

/**
 * REQ-041 F4：交付卡的时长断言按谁判。
 *
 * 2026-12-03 外提到 `delivery-target.ts`（CV-500 收尾）：HTML 路线的权威交付也要判
 * 时长，而 `host-tools-web-native.ts` 已经 import 本文件 —— 反向 import 会成环。
 * 口径与自愈逻辑一个字没动，这里只把它留在本文件的导出面上。
 */
export { resolveDeliveryStrictDuration, resolveDeliveryTargetDuration }

/**
 * `value` 是不是**本项目画布上真实存在**的节点 id（CS-USER-002 的唯一判据）。
 *
 * 只比 id、不比形态：`input.asset_id` 与画布节点 id 都是 UUID，形态完全同形，
 * 形态判据无法区分（2026-11-23 真机：刚上传拿到的 asset_id 被误拦）。带扩展名的
 * 值（`<nodeId>.png`，画布资产的本地落盘名）按去扩展名后的 stem 判定。
 */
async function isProjectNodeId(
  registry: ProjectRegistry,
  projectId: string,
  value: string,
): Promise<boolean> {
  const stem = (value.split('/').pop() ?? value).replace(/\.[A-Za-z0-9]+$/, '')
  const canvas = await registry.readCanvas(projectId)
  return canvas.nodes.some((node) => node.id === stem)
}

/**
 * 单个参考参数的解析结果（CV-514）：`value` = 可下发句柄（与旧 resolveRefValue
 * 返回值一致）；`sourceRef` = 句柄来源（画布节点 id / `lib:<id>`），裸句柄直通
 * （无 @ref、无 lib 前缀、原样放行）时为 null —— 没有来源可记，显示层退回
 * 旧的 filename 相等匹配。
 */
interface RefValueResult {
  readonly value: string
  readonly sourceRef: string | null
}

/** 解析单个 filename 参数（带来源版，{@link resolveRefValue} 的实现体）。 */
async function resolveRefEntryValue(
  registry: ProjectRegistry,
  projectId: string,
  value: string,
  library: AssetLibrary,
  expectKind?: 'image' | 'audio' | 'video',
): Promise<RefValueResult> {
  const tokens = parseRefTokens(value)
  if (tokens.length === 0) {
    // REQ-001（§8-D）：裸 `lib:<id>`（不带 @ref）同样要拦 —— 不拦就会原样穿透
    // 到后端，拿句柄当文件名吃 500。合法裸值不命中，维持既有原样放行。
    const bareLib = value.trim()
    if (libraryIdOfHandle(bareLib) !== undefined) {
      const entries = await resolveRefEntries(registry, projectId, [bareLib], library, expectKind)
      return { value: (entries[0] as ResolvedRefEntry).handle, sourceRef: bareLib }
    }
    // CV-238：裸值校验 —— 「画布节点 id 当句柄传」（2026-09-24 会话 21 连败根因：
    // 模型把资产 URL basename 当 filename，原样穿透到后端拿到不可行动的 502，盲试
    // 15+ 轮）。在发请求之前拦下，报错本身教模型正确取法。
    //
    // 2026-11-23 收窄成**语义判据**：B3 迁移后参考句柄本身就是 asset_id（UUID），
    // 与画布节点 id 完全同形。纯形态判据会把 upload_image / @ref 解析出来的合法
    // 句柄一起拒掉 —— 真机（会话「小道士夜捉红发女鬼」17:27）刚上传拿到的 asset_id
    // 被这条守卫判成「画布节点 id」，而文案又让模型「先调 upload_image 取句柄」，
    // 直接形成死循环。改为「该 UUID 真在本项目画布里」才拦：合法裸值（asset_id /
    // ref-* 句柄 / 产物名）照旧放行。
    if (looksLikeCanvasNodeId(value) && await isProjectNodeId(registry, projectId, value)) {
      throwError('CS-USER-002', { value })
    }
    return { value, sourceRef: null }
  }
  // CR-031：单值参数内出现多个 @ref 是歧义（一个 filename 只能解析一个参考），
  // 显式报错而非静默取第一个（此前 resolved[0] 会静默丢弃其余 token）。
  if (tokens.length > 1) {
    throwError('CS-AGENT-FIX', { message: `参数 "${value}" 包含多个 @ref 引用（${tokens.join('、')}）；单个 filename 参数只能引用一个参考，请拆分后分别传入。` })
  }
  const entries = await resolveRefEntries(registry, projectId, tokens, library, expectKind)
  const entry = entries[0] as ResolvedRefEntry
  return { value: entry.handle, sourceRef: entry.sourceRef }
}

/** 解析单个 filename 参数：含 @ref token 时解析为 Drama 文件名，否则原样返回。 */
async function resolveRefValue(
  registry: ProjectRegistry,
  projectId: string,
  value: string,
  library: AssetLibrary,
  expectKind?: 'image' | 'audio' | 'video',
): Promise<string> {
  return (await resolveRefEntryValue(registry, projectId, value, library, expectKind)).value
}

/** 数组版带来源解析（{@link resolveRefEntryValue} 的 Promise.all 壳）。 */
function resolveRefEntryValues(
  registry: ProjectRegistry,
  projectId: string,
  values: string[],
  library: AssetLibrary,
  expectKind?: 'image' | 'audio' | 'video',
): Promise<RefValueResult[]> {
  return Promise.all(values.map((value) => resolveRefEntryValue(registry, projectId, value, library, expectKind)))
}

/**
 * 把带来源的解析结果记进 `params.refSources`（CV-514）。
 *
 * 生成落卡的显示层（详情抽屉 / 节点卡参考托盘）按 `sourceRef` 反查缩略图——
 * 句柄与节点 filename 从此不必相等，断链假阳性（句柄有效但显示「已断链」）
 * 从根上消失。`sourceRef: null`（裸句柄直通）没有来源可记，逐项跳过；同句柄
 * 后写覆盖先写；一条来源都没有时不动 params（不写空数组噪音）。
 * 自愈换名（healedNames）经 `replaceValuesInPromptJson` 的全值递归自动同步
 * refSources 里的句柄，无需额外接线。
 */
function recordRefSources(params: GenerateParams, results: readonly RefValueResult[]): void {
  const merged = new Map<string, string>()
  const existing = Array.isArray(params.refSources) ? params.refSources as unknown[] : []
  for (const entry of existing) {
    if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
      const handle = (entry as Record<string, unknown>).handle
      const sourceRef = (entry as Record<string, unknown>).sourceRef
      if (typeof handle === 'string' && handle.length > 0 && typeof sourceRef === 'string' && sourceRef.length > 0) {
        merged.set(handle, sourceRef)
      }
    }
  }
  for (const result of results) {
    if (result.sourceRef !== null) merged.set(result.value, result.sourceRef)
  }
  if (merged.size === 0) return
  params.refSources = [...merged].map(([handle, sourceRef]) => ({ handle, sourceRef }))
}

/**
 * 把定稿 prompt 反解成 PromptSpec 快照并做 guard 强制（CV-515 / REQ-042 阶段 2）。
 *
 * 六段式（Ref2VA 形态）→ `params.promptSpec` 落盘 + `params.prompt` 重组为
 * spec 的规范形态（两者从此一致）；开头无护栏句时补系统模板句（拍板②：画幅 +
 * 无字护栏强制，质感句保留模型写在 description 开头）。三段式 base / 纯文本 /
 * 段名乱序 → parse 返回 null，params 不动（读宽容写升级，存量不回填）。
 * 发送侧 spec 优先（generate.ts video 车道），UI 编辑 spec 字段因此能进重放。
 */
function snapshotPromptSpec(params: GenerateParams, aspectRatio?: string, shotRefs?: readonly unknown[]): string[] {
  // REQ-042 阶段 3：节拍对账独立于六段式判定 —— 三段式 / 纯文本也记拍子，
  // 只是没有 spec 快照。告警随工具回执带出，绝不硬拦（片内多切镜合法）。
  const beats = shotBeatsOf(params.prompt)
  if (beats.length > 0) params.shotBeats = beats
  // RV-1211：对账优先用 agent 写的镜号（shotRefs），比只数卡片张数能抓到 [1,3] ↔ {1,2}。
  const notice = shotBeatNotice(beats, params.shotNodeIds, shotRefs)
  const spec = parseVideoPromptSpec(params.prompt)
  if (spec !== null) {
    const upgraded = upgradeGuardSpec(spec, aspectRatio)
    params.promptSpec = upgraded
    params.prompt = composeVideoPrompt(upgraded)
  }
  // CV-516：最终发送形态（spec 组装后）才算指纹 —— 与用户看到的发送全文一致。
  params.promptRev = promptRevOf(params.prompt)
  return notice === null ? [] : [notice]
}

/**
 * 把**刚合成出来的画布音频节点**换成可作 `refaudio` 的后端句柄（音色锚复用用）。
 *
 * 为什么不复用 `resolveRefValue`：它按 `@ref[显示名]` 解析，而锚是**同一轮调用里刚
 * 落的节点**（标题还是默认的「配音」，按名解析会歧义）；裸节点 id 又会被
 * `looksLikeCanvasNodeId` 拦成 `CS-USER-002`（那条守卫防的是模型把节点 id 当句柄
 * 传给后端，这里是我们自己取到的真节点）。所以直接走「节点 → 项目资产文件名 →
 * promote」这条最短路径，一次 promote 拿到句柄，后续 N 段共用。
 */
async function anchorHandleOf(
  registry: ProjectRegistry,
  projectId: string,
  nodeId: string,
  signal?: AbortSignal,
): Promise<string> {
  const document = await registry.readCanvas(projectId)
  const node = document.nodes.find((entry) => entry.id === nodeId)
  if (node === undefined) {
    throwError('CS-AGENT-FIX', { message: `音色锚节点 ${nodeId} 不在画布上（可能已被删除）——换一个锚，或直接给 voice.refaudio。` })
  }
  const key = node.url !== undefined ? assetKeyFromUrl(node.url) : null
  const file = key !== null && key.startsWith(`${projectId}/`) ? key.slice(projectId.length + 1) : null
  if (file === null) {
    throwError('CS-AGENT-FIX', { message: `音色锚节点 ${nodeId} 没有可用的本地音频文件（url 缺失或不在本项目资产目录）——换一个锚。` })
  }
  return promoteAssetFile(registry, projectId, file, signal)
}

/**
 * CV-157：把 Look 卡的锚点引用解析成画布节点 id。
 *
 * Agent 手里可能只有三种东西之一，三种都要认：`@ref[节点标题]`、画布节点 id、
 * `upload_image` 得到的文件名（以及本地资产名）。先走 `findNodeByRef`（id 精确 → 标题）；
 * 不中再走 `resolveRefValue` —— 对 `@ref` 它顺带把节点上的**产物名换成可用句柄并回写**，
 * 于是「解析后的名字」就等于节点上的 `filename`，可直接反查。查不到返回 null，
 * 由 `registerLookCard` 出一条可操作 warning（**不阻断落卡**：tokens 文字注入才是主路径）。
 */
async function resolveAnchorNodeId(registry: ProjectRegistry, projectId: string, ref: string, library: AssetLibrary): Promise<string | null> {
  // REQ-001（§8-D 旁路②）：`lib:<id>`（裸句柄或 @ref 内 token）→ 该资产在**本项目**
  // 的画布锚点节点。未知 id / 本项目无锚点 / 锚点节点已删 → null：与既有「未命中」
  // 同一档，由 registerLookCard 记 anchorRef + 出 warning，不阻断落卡（look 卡的
  // tokens 文字注入才是主路径）。
  const libHandle = parseRefTokens(ref).find((token) => libraryIdOfHandle(token) !== undefined)
    ?? (libraryIdOfHandle(ref.trim()) !== undefined ? ref.trim() : undefined)
  if (libHandle !== undefined) {
    const id = libraryIdOfHandle(libHandle)
    const asset = id === undefined ? undefined : await library.get(id)
    const anchor = asset?.anchors.find((entry) => entry.projectId === projectId)
    if (anchor === undefined) return null
    const canvas = await registry.readCanvas(projectId)
    return canvas.nodes.some((node) => node.id === anchor.nodeId) ? anchor.nodeId : null
  }
  const before = await registry.readCanvas(projectId)
  const byRef = findNodeByRef(before.nodes, ref)
  if (byRef !== undefined) return byRef.id
  const resolved = parseRefTokens(ref).length > 0 ? await resolveRefValue(registry, projectId, ref, library) : ref
  const after = await registry.readCanvas(projectId)
  const localName = (url: string): string | null => url.split('/').pop() ?? null
  const hit = after.nodes.find((node) => node.filename === resolved)
    ?? after.nodes.find((node) => node.filename === ref)
    ?? after.nodes.find((node) => node.url !== undefined && localName(node.url) === ref)
  return hit?.id ?? null
}

/**
 * P7 / DD-09 审批门禁的**执行侧**：判定不放行就抛错。
 *
 * 判定本身在 `approval-gate.ts`（纯函数、逐格单测）；这里只负责取项目与工作流。
 * `shotBound` = 本次调用是否绑定了分镜卡 —— 它是「逐镜关键帧」与「Look 图」的
 * 分野（与 `generate.ts` 的 `operationTypeOf` 同一判据，避免一个放行一个拦）。
 */
async function assertApprovalAllowed(
  registry: ProjectRegistry,
  projectId: string,
  tool: string,
  shotBound: boolean,
): Promise<void> {
  const workflow = normalizeWorkflow((await registry.getProject(projectId))?.workflow)
  const message = approvalGateMessage({ tool, state: workflow.state, shotBound })
  if (message !== null) throwError('CS-USER-ERR', { message })
}

/**
 * 分镜渲染 / 单段重渲的宿主注入 —— **唯一构造点**（REQ-041 第 2 批）。
 *
 * 为什么必须抽出来：`render_composition` 原本在 execute 里内联了 40 行注入代码。
 * `rerender_segment` 需要的正是同一批能力（渲一段 / 解析产物路径 / 抽帧），
 * 复制一份必然在下次改 ffmpeg、预览闸、缓存目录时漂移 —— 那时两条路径的
 * 「段」就不再是同一个东西。
 *
 * 作业参数只在 `renderSegment` 里由纯函数 `segmentRenderOptions` 产出
 * （`frameRange` 闭区间 + `muteAudio: true` + 剥 audio）。**禁止**在这里内联拼对象：
 * C5 接线时漏传这两个字段，真机渲出的是整片且带声、还进了缓存。
 */
function buildShotRenderDeps(input: {
  registry: ProjectRegistry
  projectId: string
  signal: AbortSignal
  manifest: CompositionManifest
  quality: RenderQuality
  realDurations?: Record<string, number>
  timingSegments?: ShotRenderDeps['timingSegments']
}): ShotRenderDeps {
  const projectDir = input.registry.projectDir(input.projectId)
  const assetsDir = input.registry.assetsDir(input.projectId)
  return {
    projectDir,
    assetsDir,
    projectId: input.projectId,
    quality: input.quality,
    signal: input.signal,
    renderSegment: (segment) => runRenderJobWithStuckRetry({
      projectId: input.projectId,
      signal: input.signal,
      ...segmentRenderOptions(input.manifest, segment, input.quality, input.realDurations),
    }),
    resolveAsset: (assetFile) => resolveAssetPathIn(assetsDir, assetFile),
    saveMerged: (bytes, name) => saveLocalAssetBytes(input.registry, input.projectId, name, bytes),
    probeMedia: (absPath) => probeMediaInfo(absPath),
    concat: (args) => concatShots({ ...args, segmentFiles: [...args.segmentFiles] }),
    // B2：段级抽帧补上此前恒空的 frames[]（模型不再自己抽 1080p PNG）。
    sampleFrame: (args) => sampleSegmentFrame({
      registry: input.registry,
      projectId: input.projectId,
      fps: input.manifest.meta.fps,
      signal: input.signal,
      artifact: args.artifact,
      file: args.file,
    }),
    loadSpec: () => readProjectSpec(projectDir),
    // REQ-041：用户最常做的是先「草稿快渲一版」看画面；shot-render 缺省
    // 在 draft 不发段，这里显式打开 —— 不改其缺省语义（其它调用方不变）。
    // 段的 assets 副本 + ref 指针是分镜卡出画面的唯一来源，draft 必须发。
    publishSegments: true,
    // B4：Q2 时序回核接进分镜路径 —— 此前绕过 commitRenderJob，
    // 用户传了拆解表也永远没有 report.timingCheck（界面像回核过，其实没有）。
    ...(input.timingSegments === undefined ? {} : { timingSegments: input.timingSegments }),
  }
}

/**
 * REQ-022（创意先行）：把生成图的画布节点引用回写进故事板（`storyboardRef` 通道）。
 *
 * - `storyboardRef` = shot 语义 id（`S1-Sh1`）→ 挂该 shot 的 `refImage`；
 * - `'look'` → 挂 §02 视觉规范的 `lookRef`（基调样张）。
 *
 * 2026-10-22 起 **shot id 形态在 agent 通道上已关闭**：落地前它被门禁当成「绑镜出图」
 * 直接拦（`approval-gate.ts` 的 shotBound），落地后本函数把回写降级为附注。因此实际
 * 走到这里的只有 `'look'`；shot 分支保留给纯函数直调与存量数据。
 *
 * **绝不抛错**：故事板缺失 / 损坏 / 目标语义 id 不存在时降级为返回一句提示文本
 * （生成已完成，回写失败不该让整次工具调用失败）。返回追加进工具结果的附注。
 *
 * CV-308：**真写成了盘**的附注一律以 `STORYBOARD_TOUCH_MARKER` 开头 —— 覆盖层是
 * iframe、不会自己重载，客户端靠这个标记决定要不要重载（见 `tool-result-text.ts`）。
 * 没写成的两种（目标不存在 / 故事板不可读）**不带标记**，不会骗客户端去重载。
 */
async function attachImageToStoryboard(
  registry: ProjectRegistry,
  projectId: string,
  storyboardRef: string,
  nodeId: string,
): Promise<string | undefined> {
  let note: string | undefined
  const next = await updateStoryboard(registry, projectId, (current) => {
    // 2026-10-22 拍板：落地后 shot id 形态不再回写 —— 分镜卡已按落地那一刻的定稿
    // 铸成，refImage 属于落地前的审阅语义；落地后逐镜关联走 `shotRefs`（分镜卡节点）。
    // 生成已完成，故降级为附注而不是抛错（与前两个降级分支同一取向）。
    if (current.landed !== null && storyboardRef !== 'look') {
      note = `项目已落地，逐镜效果图不再回写故事板（refImage 属落地前审阅语义）；本图只落在画布节点 ${nodeId}，请用 shotRefs 关联分镜卡。`
      return current
    }
    const result = attachStoryboardImage(current.sections, storyboardRef, { kind: 'canvasNode', id: nodeId })
    if (result.hit === 'miss') {
      note = `未找到故事板目标「${storyboardRef}」（不是 shot 语义 id 也不是 look），效果图只落在画布节点 ${nodeId} 上。`
      return current
    }
    note = result.hit === 'look'
      ? storyboardTouchedNote(`基调样张已挂到 §02 视觉规范（lookRef → ${nodeId}）。`)
      : storyboardTouchedNote(`效果图已挂到分镜 ${storyboardRef}（refImage → ${nodeId}）。`)
    return { ...current, sections: result.sections }
  })
  if (next === undefined) {
    return `故事板当前不可读（尚未创建或已损坏），效果图只落在画布节点 ${nodeId} 上，未回写故事板。`
  }
  return note
}

/**
 * CV-306：基调样张的**自动兜底回写** —— 补 `storyboardRef` 漏传的洞。
 *
 * `storyboardRef` 是可选参数，agent 漏传时图只落在**被故事板覆盖层挡住的**画布上，
 * 用户在拍摄定稿里看不到（看起来像「没生成」）。这里让产生路径自己兜住，不再依赖
 * agent 每次记得传参。
 *
 * 三条判据**全中**才挂（宁可漏挂，不可误挂）—— 判据与「不覆盖已有样张」的唯一定义在
 * `contracts/storyboard.shouldAutoAttachLook`，本函数只做 IO。
 *
 * 与前一个入口同样**绝不抛错**：故事板不可读 / 判据不满足都静默返回 `undefined`。
 *
 * CV-308：兜底路径没有 `storyboardRef` 入参可依，所以「该不该让覆盖层重载」只能由
 * **本函数自己的附注**（带 `STORYBOARD_TOUCH_MARKER`）说 —— 客户端据此重载。
 */
async function autoAttachLookSample(
  registry: ProjectRegistry,
  projectId: string,
  nodeId: string,
  shotBound: boolean,
): Promise<string | undefined> {
  if (shotBound) return undefined
  try {
    // 先读一次做闸门：绝大多数调用（分镜已存在的逐镜出图）在这里就返回，**零写入**。
    const load = await loadStoryboard(registry, projectId)
    if (load.status !== 'ok') return undefined
    if (!shouldAutoAttachLook(load.document.sections, shotBound)) return undefined
    // 再走读改写：闸门在 `mutate` 内**再判一次**（两次读之间可能有人插队写盘），
    // 不满足就原样返回 `current` —— 结论仍幂等，绝不误挂。
    let note: string | undefined
    await updateStoryboard(registry, projectId, (current) => {
      if (!shouldAutoAttachLook(current.sections, shotBound)) return current
      const result = attachStoryboardImage(current.sections, 'look', { kind: 'canvasNode', id: nodeId })
      if (result.hit !== 'look') return current
      note = storyboardTouchedNote(`基调样张已自动挂到 §02 视觉规范（lookRef → ${nodeId}）。`)
      return { ...current, sections: result.sections }
    })
    return note
  } catch {
    // 兜底通道**绝不抛错**：registry 不完整 / 读不到 / 写不动都只意味着「这次没兜上」，
    // 不能连累一次已经完成的生成（与 `attachImageToStoryboard` 同一取向）。
    return undefined
  }
}

/** 解析项目后调用 Host 的 generateAsset 执行一次生成。 */
function runGeneration(
  registry: ProjectRegistry,
  tool: string,
  params: GenerateParams,
  signal: AbortSignal,
  cwd: string | undefined,
  shotBound: boolean = (params.shotNodeIds?.length ?? 0) > 0,
): Promise<GenerateResult> {
  return resolveProjectId(registry, cwd).then(async (projectId) => {
    // P7 硬门禁（DD-09 起收口到 approval-gate.ts）：产线动作必须先经相应审批放行。
    // 门禁只约束 agent 的工具调用；画布上用户手动发起的节点重试走 /generate 路由，不经此处。
    //
    // 2026-09-14 实测的漏网：旧门禁只有 video_generate / video_composite，于是
    // agent 在「分镜待批准」的 3 分 58 秒里跑完了第 4~5 步（含 2 次 image_generate
    // 定妆照与 character_sheet 建卡）。现在 image_generate 带 shotRefs 与
    // character_sheet 都在门禁内。
    //
    // 2026-10-22 真机漏网：绑镜有两条通道，`shotRefs` 之外的 `storyboardRef=<shot id>`
    // 过去不进 shotBound，storyboarding 态被 agent 当成绕道（详见 approval-gate.ts
    // 头注释）。shot id 形态的 storyboardRef 由调用方并入 shotBound 一起判。
    // 故事板强约束 L1 的**参数形态补充**（2026-10-25）：绑分镜出图同样要求故事板已落地。
    //
    // 为什么不并进 `STORYBOARD_GATED_TOOLS`：那张表按**工具名**无条件拦，会把 Look 阶段的
    // 样张 / 定妆照一起拦掉（它们在澄清期就得能出）。绑镜是**参数**形态，只能在这里判
    // （`shotBound` 已由调用方把两条通道 —— `shotRefs` 与 shot 形态的 `storyboardRef` —— 并进来）。
    //
    // 2026-12-22：模式已移除，审批门禁对所有人一视同仁（旧 auto 放行旁路已删）。
    if (shotBound) {
      await assertStoryboardLanded(registry, projectId, `${tool}（绑分镜出图）`)
    }
    await assertApprovalAllowed(registry, projectId, tool, shotBound)
    // B4-2（2026-10-25）：**出图工具未显式指定画幅时，跟随项目预置画幅**（设置里的 plan），
    // 而不是全局默认 16:9。病史：竖屏（9:16）项目里出一张 16:9 的图再裁，素材有效像素
    // 白丢一半，且 agent 要额外做一次裁切 —— 是过去反复返工的一个来源。
    // 只作用于出图类：视频轨的画幅由首帧/端点决定（i2v 无 aspectRatio），填了反而是假承诺。
    const isImageTool = tool.startsWith('image_') || tool === 'character_generate'
    if (isImageTool && params.aspectRatio === undefined) {
      const planAspect = (await registry.getProject(projectId))?.plan?.aspectRatio
      // 就地补默认（而不是另造一个 params 副本）：`generateAsset` 的调用形态是运行期
      // 守卫钉住的形状，改动它会连带让「门禁必须在 generateAsset 之前」这类顺序断言失效。
      if (planAspect !== undefined) params.aspectRatio = planAspect
    }
    return generateAsset(registry, tool, projectId, params, signal)
  })
}

/**
 * `storyboardRef` 是否为 **shot id 形态**（绑到某一镜）。`'look'` 与空值是样张
 * 通道，不算绑镜 —— 门禁判据（shotBound）与落地后回写降级共用这一份判定。
 */
function isShotIdStoryboardRef(value: string | undefined): boolean {
  const v = value?.trim()
  return v !== undefined && v !== '' && v !== 'look'
}

/**
 * renderResult 在无真实分辨率时的兜底尺寸（成片探测失败时）。
 * CV-187：与视频默认档同源（`OUTPUT_SIZE[DEFAULT_VIDEO_RESOLUTION_ID]` = 1080P）——不再硬编码，
 * 也不再用旧图片默认 720P，避免合成节点回退尺寸与项目输出规格不一致。
 */
const COMPOSED_FALLBACK = { ...OUTPUT_SIZE[DEFAULT_VIDEO_RESOLUTION_ID] }

/**
 * resolution 工具参数的枚举与描述（CV-187）—— **video_generate / video_composite
 * / image_generate 三处共用同一份**。
 *
 * 为什么提成常量：同一 enum 抄多遍是这类参数最典型的漂移路径（改了 video_generate
 * 忘了 video_composite，agent 于是按两份不同的档位表说话）。枚举**派生自
 * `OUTPUT_SIZE` 的键**——档位表是唯一事实来源，新增档位只需改那张表（fal / drama
 * 的映射表都是 `Record<VideoResolution, …>`，漏改会直接编译失败）。
 */
const RESOLUTION_ENUM = Object.keys(OUTPUT_SIZE) as VideoResolution[]

/**
 * 视频侧 resolution 参数描述。
 *
 * 要点：三档 + 像素 + 档位性质（原生 vs 上采样）+ 谁生效 + i2v 画幅实情 + 缺省走设置。
 * 不写「升档」措辞——CV-187 起已无隐式升档。
 *
 * 「480P/768P 原生、2K/4K 上采样」出自 fal 官方端点 schema 的 resolution 描述原文
 * （`480P and 768P are native generation modes; 2K and 4K upscale a 768P base result.`）
 * —— 三档的**端点可用性**已按该 schema 逐端点确认（i2v / t2v / ref2v 都收 resolution，
 * 枚举 480P/768P/2K/4K、默认 2K；i2v 只是没有 aspect_ratio，画幅跟随首帧）。
 *
 * ⚠️ 视频出厂默认是 **1080P**（`DEFAULT_VIDEO_RESOLUTION_ID`，与图片默认 720P 是两个字段）——
 * 本描述与注释必须和 `resolution-tiers.ts` 同源，不能再写旧的 480P 出厂默认。修法：描述只讲机制
 * （缺省走项目预置/设置页、传参即显式覆盖），并写明「未经用户要求不要传」。
 */
const RESOLUTION_PARAM_DESC =
  '分辨率档位：480P(864×480) / 720P(1376×768) / 1080P(1920×1088)，宽高均为 32 的倍数（H3 规格）。'
  + '⚠️ 按 H3 规格，480P / 720P 是**原生生成**档，1080P 是在 720P 基础上**上采样**——'
  + '1080P 不带来更多真实细节，只是画幅更大、更贵。'
  + '缺省（不传）的取值顺序：**项目预置（创建页选择的清晰度） → 设置页「视频默认分辨率」→ 出厂 1080P**。'
  + '本项目的成片输出规格（画幅/分辨率）由创建页锁定，web-native 与 compose_video 也按同一规格出片；'
  + '本参数是**显式覆盖**：一旦传值就以传参为准、盖过项目预置与设置——'
  + '除非用户明确要求更高档位，否则不要传，让项目/用户默认生效。'
  + '⚠️ 首帧图生视频（i2v）的**画幅**跟随首帧图（该端点无 aspectRatio）；'
  + '故首帧图要按目标画幅出好，建议 image_generate 的 resolution 与这里保持一致。'

/**
 * image_generate 的 resolution 参数描述（CV-187 图片与视频共用同一个档位）。
 *
 * 为什么不复用视频侧描述：图片侧没有供应商差异、没有 i2v 画幅问题，但多一条
 * 「它决定后续视频首帧规格」——这是本参数在图片上真正的价值点，必须说清。
 */
const IMAGE_RESOLUTION_PARAM_DESC =
  '输出分辨率档位：480P(864×480) / 720P(1376×768) / 1080P(1920×1088)，16:9 基准，'
  + '竖屏自动反宽高；1:1 画幅三档共用 1024×1024。'
  + '缺省（不传）的取值顺序：**项目预置 → 设置页「图片默认分辨率」→ 出厂 720P**。'
  + '本参数同样是**显式覆盖**——用户明确要求档位、或确需 480P 提速试拍时才传。'
  + '本参数只决定图片产物像素——但图片的**画幅比例**会决定其后续作首帧时的视频画幅'
  + '（i2v 无画幅参数，跟随首帧）。'

/**
 * ask_user_choice / confirm_intent_card 的等待上限、轮询与打断归类都搬进了
 * `question-wait.ts`（S2，2026-11-28：两份轮询实现必分叉 + 超时不清卡 + 600s 过长）。
 * `sleep` 仍留本文件：F-15 落库抖动重试要用。
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

/**
 * 解析分镜表 markdown 表格为逐镜单元格行。容错策略：
 * - 只认含 `|` 的行；行首尾 `|` 可省略；
 * - 丢弃分隔行（`---`）与表头行（首列为「镜号」）；少于 3 列的行丢弃；
 * - 解析不出任何数据行时返回空数组（调用方回退整表单节点落盘）。
 */
/**
 * A-8：镜号单元格的**整格**形态（放行「1」「01」「第1镜」「1.」；拒绝「1/2/3/6」
 * 「镜：生成路径」这类策略笔记/范围写法）。解析校验与镜号提取共用同一份。
 */
const SHOT_NUMBER_CELL_PATTERN = /^(?:第)?\s*\d{1,3}\s*(?:镜|号)?\s*[.、：:]?\s*$/u

export function parseStoryboardShots(storyboard: string): string[][] {
  const rows = storyboard
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes('|'))
  const dataRows = rows
    .map((line) => line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim()))
    .filter((cells) => cells.length >= 3)
    .filter((cells) => !cells.every((cell) => cell.length === 0 || /^:?-+:?$/.test(cell)))
    .filter((cells) => cells[0] !== '镜号')
  // A-8（2026-10-03）：镜号**整格**合法性校验 —— 此前策略笔记行（「镜：生成路径」）
  // 会照常建卡、「1/2/3/6」会被 /\d+/ 子串匹配读成镜 1 **原地覆写真分镜卡**。
  // 整表拒绝（all-or-nothing，防半落卡），报错指名道姓并给可行动出路。
  for (const cells of dataRows) {
    if (SHOT_NUMBER_CELL_PATTERN.test(cells[0] ?? '')) continue
    throwError('CS-USER-ERR', {
      message: `分镜表镜号「${cells[0] ?? ''}」不是合法镜号（应为单个数字，可写「1」「01」「第1镜」）——该行疑似把生成策略/说明写进了表格；策略说明请写在表格外正文，然后重提完整分镜表。${STORYBOARD_PARSE_HINT}`,
      detail: `invalid shot number cell: ${cells[0] ?? ''}`,
    })
  }
  return dataRows
}

/**
 * BUG-008：分镜表解析失败时给模型的 6 列格式引导。
 *
 * 两个消费点共用一份文案：① 防堆卡闸门（画布已有分镜节点时解析失败 → 抛错）
 * 的报错正文；② 无卡时的整表回退降级提示（auto 未落卡 notice / confirm 回退
 * 节点的 deferred）。文案落一处，改格式口径不会两处分叉。
 */
export const STORYBOARD_PARSE_HINT =
  '请按 6 列 markdown 表格重提**完整**分镜表（每镜一行）：| 镜号 | 景别 | 镜头运动 | 时长 | 画面描述 | 声音 |，镜号用数字（如 1）；修改既有分镜也是重提完整表——画布会按镜号原地更新既有卡片，不会产生重复卡。'

/** CV-142：H3 输出的声明帧率（实测 24fps）——把分镜表的秒值换算成帧数用。 */
export const DECLARED_FPS = 24

/**
 * CV-142：从分镜表「时长」单元格解析秒数（纯函数）。解析不出返回 0。
 *
 * 容错写入形式：`5s` / `5 秒` / `约 5 秒` / `5.5s` / `00:05`（时间码按 mm:ss 或
 * mm:ss:ff）。取第一个数字；时间码优先判定，避免 `00:05` 被读成 0。
 */
export function parseShotDurationSeconds(text: string): number {
  const trimmed = text.trim()
  if (trimmed.length === 0) return 0
  const clock = /^(\d+):(\d{1,2})(?::(\d{1,2}))?/u.exec(trimmed)
  if (clock !== null) {
    const total = Number(clock[1]) * 60 + Number(clock[2]) + (clock[3] === undefined ? 0 : Number(clock[3]) / DECLARED_FPS)
    return total > 0 ? total : 0
  }
  const match = /(\d+(?:\.\d+)?)/u.exec(trimmed)
  if (match === null) return 0
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 ? value : 0
}

/** 把一行分镜单元格格式化为逐镜卡片正文（缺失列自动跳过）。 */
export function formatStoryboardShot(cells: string[]): { title: string; text: string } {
  const [no = '', scene = '', move = '', duration = ''] = cells
  const rest = cells.slice(4)
  const sound = rest.length >= 2 ? rest[rest.length - 1]! : ''
  const visual = rest.length >= 2 ? rest.slice(0, -1).join(' | ') : (rest[0] ?? '')
  const meta = [scene, move, duration].filter((part) => part.length > 0).join(' · ')
  const title = `分镜 ${no || '?'}${scene.length > 0 ? ` · ${scene}` : ''}`
  const lines = [
    `【镜 ${no || '?'}】${meta}`,
    ...(visual.length > 0 ? [`画面：${visual}`] : []),
    ...(sound.length > 0 ? [`声音：${sound}`] : []),
  ]
  return { title, text: lines.filter((line) => line.trim().length > 0).join('\n') }
}

/** 分镜卡尺寸与批内网格步距（CV-050：抽成常量，尺寸与落点不再两处各写一份数字）。 */
const SHOT_CARD_SIZE = { width: 360, height: 220 } as const
/** 批内网格的横向/纵向步距（= 卡尺寸 + 40 间隙）。 */
const SHOT_CARD_STEP_X = SHOT_CARD_SIZE.width + 40
const SHOT_CARD_STEP_Y = SHOT_CARD_SIZE.height + 40
/** 每行放几张卡。 */
const SHOT_CARD_COLUMNS = 3

/**
 * 从分镜表单元格取镜号（第 1 列）。取不到数字时返回 `undefined` —— 不猜，
 * 猜出来的号会把两张不相干的卡并成一张。
 */
function shotNumberOfCell(cell: string | undefined): number | undefined {
  if (cell === undefined) return undefined
  // A-8：整格匹配（与 parseStoryboardShots 的校验同一形态）——「1/2/3/6」不再被
  // 子串匹配读成镜 1。校验在前，走到这里的首格都合法；本收紧是双保险。
  const match = SHOT_NUMBER_CELL_PATTERN.exec(cell)
  if (match === null) return undefined
  const value = Number(/\d+/.exec(match[0])![0])
  return Number.isSafeInteger(value) ? value : undefined
}

/**
 * 从已落卡的**标题**取镜号（`分镜 3 · 特写` → 3）。
 *
 * CV-050：镜号的落点就是标题（`formatStoryboardShot` 固定产出 `分镜 N …` 前缀，
 * `resolveShotRefs` 也按同一形状解析「分镜 N」简写）—— 重提匹配**复用这一份**，
 * 不另立一套编号字段（存量卡上不会有那个字段，等于两套判据必然分叉）。
 */
export function shotCardNumberOf(title: string | undefined): number | undefined {
  if (title === undefined) return undefined
  const match = /^分镜\s*(\d+)(?:\s|·|$)/.exec(title.trim())
  return match === null ? undefined : Number(match[1])
}

/**
 * 新卡落点：批内网格（每行 3 张、与原实现同步距），**格子被占则顺延到下一格**。 *
 * 为什么必须查占用：重提时旧卡原地不动，新卡若照旧按「第 index 格」摆放，会直接
 * 压在某个被复用的旧卡上（镜号增删后 index 与「这个格子空不空」毫无关系）。
 * 「被占」的判据用共享的 `boxesOverlap`，不在这里另写一份相交判定。
 */
function placeShotCard(
  occupied: readonly StudioCanvasNode[],
  base: { x: number; y: number },
  index: number,
): { x: number; y: number } {
  for (let step = 0; step < PLACEMENT_SCAN; step += 1) {
    const cell = index + step
    const position = {
      x: base.x + (cell % SHOT_CARD_COLUMNS) * SHOT_CARD_STEP_X,
      y: base.y + Math.floor(cell / SHOT_CARD_COLUMNS) * SHOT_CARD_STEP_Y,
    }
    if (!occupied.some((node) => boxesOverlap({ ...position, ...SHOT_CARD_SIZE }, node))) return position
  }
  // 扫描上限内全被占（正常画布不会出现）：确定性优先，横向接在最后一张之后。
  return { x: base.x + index * SHOT_CARD_STEP_X, y: base.y }
}

/** `mergeShotCards` 的结果。 */
export interface ShotCardMerge {
  /** 待写盘的完整节点数组（既有节点**原地替换** + 追加新卡）。 */
  next: StudioCanvasNode[]
  /** 本轮分镜表对应的卡片（新 + 复用），顺序与分镜表一致 —— 供工具结果列 id。 */
  cards: StudioCanvasNode[]
  /** 本轮**新建**的卡（重提且镜号未变时为空）。 */
  created: StudioCanvasNode[]
  /** 本轮**原地更新**的卡（复用 id 与位置，只换文案）。 */
  updated: StudioCanvasNode[]
}

/**
 * CV-026/027 + CV-050：把一轮分镜表**合并**进画布卡片。
 *
 * 从前这里是 `buildShotCards` —— 无脑 `[...existing, ...新整套]`。于是「打回后
 * AI 重新提交分镜」每打回一次就多出一整套**同名**分镜卡（打回两次 = 三套），
 * 而且下游关键帧的 `shotRefs` 按标题匹配会命中**第一张**（旧的）卡，产物连到
 * 早已作废的卡上。
 *
 * 现在按**镜号**对齐（方案 A，2026-09-01 拍板）：
 * - 镜号已在画布上 → **复用那张卡**（id / 位置 / 血缘 / 尺寸全部不动），只换
 *   标题、正文与声明时长；
 * - 镜号是新的 → 新建卡，落点避开全部既有卡与本批新卡；
 * - 画布上多出来的旧镜号卡 → **原样保留**（不静默删除：下游可能已经按它连了边，
 *   删掉就是断链。要不要清理由用户决定）。
 *
 * @param existing - 当前画布节点（含上一轮的分镜卡）。
 * @param sourceIds - 卡片血缘（剧本节点；无剧本时回退创意节点）。
 * @param shots - 本轮解析出的逐镜单元格（`parseStoryboardShots` 产物）。
 * @param mint - 新建卡的 id 工厂（测试可注入确定性实现）。
 */
export function mergeShotCards(
  existing: readonly StudioCanvasNode[],
  sourceIds: readonly string[],
  shots: readonly string[][],
  mint: () => string,
): ShotCardMerge {
  const createdAt = Date.now()
  // 同号多张（历史堆积的画布）只认**第一张**：这正是下游 shotRefs 会命中的那张，
  // 与它对齐才能把产物连回同一条链，而不是又开一条。
  const byNumber = new Map<number, StudioCanvasNode>()
  for (const node of existing) {
    if (!isShotCard(node)) continue
    const no = shotCardNumberOf(node.title)
    if (no === undefined || byNumber.has(no)) continue
    byNumber.set(no, node)
  }

  const base = deriveNodePlacement(existing, sourceIds, SHOT_CARD_SIZE.width, SHOT_CARD_SIZE.height)
  const occupied: StudioCanvasNode[] = [...existing]
  const cards: StudioCanvasNode[] = []
  const created: StudioCanvasNode[] = []
  const updated: StudioCanvasNode[] = []

  shots.forEach((cells, index) => {
    const shot = formatStoryboardShot(cells)
    // CV-142：把「时长」列解析成结构化数字落卡——合成时据此校验「分镜表声明」
    // 与「实际生成请求」是否一致（此前这个数只以文本形式躺在卡片正文里，
    // 没有任何工程校验，agent 传错 duration 也没人发现）。
    const declared = parseShotDurationSeconds(cells[3] ?? '')
    const durationFields = declared > 0
      ? { declaredDuration: declared, declaredFrames: Math.round(declared * DECLARED_FPS) }
      : {}
    const no = shotNumberOfCell(cells[0])
    const hit = no === undefined ? undefined : byNumber.get(no)
    if (hit !== undefined && no !== undefined) {
      // 同号只配对一次：一张旧卡不能同时代表新表里的两行。
      byNumber.delete(no)
      // 先摘掉旧的声明时长字段再铺新的 —— 新表该行没写时长时必须**删掉**旧值，
      // 否则卡片会带着上一版的时长参与合成校验（错值不会自己消失）。
      const { declaredDuration: _oldDuration, declaredFrames: _oldFrames, ...rest } = hit
      const merged: StudioCanvasNode = { ...rest, title: shot.title, text: shot.text, sourceIds: [...sourceIds], ...durationFields }
      updated.push(merged)
      cards.push(merged)
      occupied.push(merged)
      return
    }
    const position = placeShotCard(occupied, base, index)
    const node: StudioCanvasNode = {
      id: mint(),
      kind: 'text',
      title: shot.title,
      text: shot.text,
      x: position.x,
      y: position.y,
      ...SHOT_CARD_SIZE,
      createdAt: createdAt + index,
      toolName: STORYBOARD_NODE_TOOL,
      origin: 'agent',
      sourceIds: [...sourceIds],
      operationType: 'storyboard',
      ...durationFields,
    }
    created.push(node)
    cards.push(node)
    occupied.push(node)
  })

  const replacement = new Map(updated.map((node) => [node.id, node]))
  return {
    next: [...existing.map((node) => replacement.get(node.id) ?? node), ...created],
    cards,
    created,
    updated,
  }
}

/**
 * CV-031b：upload_image 上传的是画布资产 URL 时，把 Drama 新 filename 回写
 * 到对应节点。生成产物落盘自带初始 filename，但模型按 skill 第 7 步重新
 * upload 拿到的是新名字——不回写的话，下游 video_generate 用新 filename
 * 反查不中关键帧，视频就会只连分镜卡、漏连关键帧（VideoOut 项目实测）。
 * 按资产 URL 末段文件名精确匹配节点 url；非画布资产（外部图）不处理。
 */
async function backfillUploadFilename(
  registry: ProjectRegistry,
  projectId: string,
  imageUrl: string,
  filename: string,
): Promise<void> {
  const file = imageUrl.split('/').pop()
  if (!file) return
  const doc = await registry.readCanvas(projectId)
  const target = doc.nodes.find((node) => node.url !== undefined && node.url.split('/').pop() === file)
  if (target === undefined || target.filename === filename) return
  await registry.writeCanvas(projectId, doc.nodes.map((node) => (node.id === target.id ? { ...node, filename } : node)))
}

/**
 * REQ-037/CV-408（R3）：`upload_image` 收到**外部图片链接**时补一个画布图片节点。
 *
 * 立项痛点：用户发图片链接让 agent 参考——过去 `upload_image` 只把字节传后端拿
 * filename，画布无痕，用户回看「没地方看」。本函数给外链落一个与上传附件同形态的
 * 参考节点（`isReference` + `referenceRole:'image'`），素材托盘 / `list_references`
 * / 故事板 §07 登记链路随即可用。
 *
 * 判据与去重：
 * - 只处理 `http(s)://` 外链；本地路径与画布同源 URL 不在此列（产物 URL 本就有节点）。
 * - 按「精确 URL 或 URL 末段」双口径查重——与 `backfillUploadFilename` 的匹配口径
 *   一致，命中即跳过（产物 / 重复导入都不建新节点）。
 * - filename 直接带上（刚传完 Drama，后端句柄现成），agent 省一步。
 * - 节点尺寸用缺省框（媒体真实比例由客户端加载后自适应校正，同客户端导入路径）。
 */
async function ensureExternalImageNode(
  registry: ProjectRegistry,
  projectId: string,
  imageUrl: string,
  filename: string,
): Promise<void> {
  if (!/^https?:\/\//u.test(imageUrl)) return
  const doc = await registry.readCanvas(projectId)
  const file = imageUrl.split('/').pop() ?? ''
  const exists = doc.nodes.some((node) => node.url === imageUrl
    || (file !== '' && node.url !== undefined && node.url.split('/').pop() === file))
  if (exists) return
  const size = { width: DEFAULT_NODE_SIZE.width, height: DEFAULT_NODE_SIZE.height }
  const placement = deriveNodePlacement(doc.nodes, [], size.width, size.height)
  const node: StudioCanvasNode = {
    id: newAssetId(),
    kind: 'image',
    title: file !== '' ? decodeURIComponent(file) : '外部参考图',
    url: imageUrl,
    filename,
    isReference: true,
    referenceRole: 'image',
    x: placement.x,
    y: placement.y,
    width: size.width,
    height: size.height,
    createdAt: Date.now(),
    origin: 'agent',
    sourceIds: [],
    operationType: 'import',
  }
  await registry.appendCanvasNode(projectId, node)
}

/**
 * 创建 P3 媒体生成工具集（供 Host 的 `ctx.tools.register` 逐条注册）。
 *
 * 媒体生成工具集（供 Host 的 `ctx.tools.register` 逐条注册）。工具总数不在此处
 * 写死 —— `tests/skill.test.mjs` 按 `name:` 实扫并要求每个工具在 toolchain.md 与
 * docs/canvas-studio-tools.md 各有一行登记，写死的数字只会腐烂。
 * image_generate（文生图 / 图生图）、image_fix（图内文字修复）、character_generate（角色立绘）、
 * character_sheet（一致性资产卡）、look_card、upload_image、list_references、list_shots、
 * extract_last_frame、qc_shot、image2vl、video2vl、
 * video_generate、video_composite、music_generation、cut_audio、compose_video、
 * write_screenplay、write_script、ask_user_choice，
 * 以及 P7 三个审批门禁 submit_screenplay_for_approval / submit_storyboard_for_approval /
 * submit_keyframes_for_approval（另有 2 个占位工具见 `skills/placeholder-tools.ts`）。
 *
 * @param registry - 项目注册表。
 */
/** 运行时配置：Host 把 settings 解析后的 Drama 基址 / 时长 / 密钥解析器透传给生成闭包。 */
export interface StudioRuntimeConfig {
  /** 返回当前 Drama Backend API 基址。 */
  dramaApiBase: () => string
  /**
   * DramaServer 业务 API 基址（迁移方案 B2 起素材上传/B3 起生成调用走这里；
   * 与管理面同源）。可选：未注入时按编译期默认值兜底（generate.ts runtime()）。
   */
  businessApiBase?: () => string
  /** 返回当前单段视频时长上限（秒）。 */
  maxVideoSeconds: () => number
  /** 解析 dramaApiKey 凭据引用为真实密钥（未配置时返回空串）。 */
  resolveDramaApiKey: () => Promise<string>
  /** 解析 falApiKey 凭据引用为真实密钥（未配置时返回空串；空串由 fal adapter 报错）。 */
  resolveFalApiKey: () => Promise<string>
  /** 默认视频供应商（设置项）。agent 未显式指定 provider 时走此项。 */
  defaultVideoProvider: () => VideoProviderId

  // —— 设置页扩展字段（画幅比例 / 分辨率档位已接入 generate.ts；其余待管线消费）——
  /** 返回默认画幅比例（agent 未指定 aspectRatio 时兜底）。 */
  defaultAspectRatio: () => '16:9' | '9:16' | '1:1'
  /**
   * 返回默认图片分辨率档位（agent 未指定 resolution 时图片生成兜底）。
   * 像素对照见 `config.ts` 的 `OUTPUT_SIZE`。
   */
  defaultImageResolution: () => VideoResolution
  /**
   * 返回默认视频分辨率档位（agent 未指定 resolution 时视频生成兜底）。
   * 像素对照见 `config.ts` 的 `OUTPUT_SIZE`。
   */
  defaultVideoResolution: () => VideoResolution
  /** 分镜 HITL 门禁开关。 */
  hitlStoryboard: () => boolean
  /** 关键帧 HITL 门禁开关。 */
  hitlKeyframe: () => boolean
  /** 生成失败自动重试开关。 */
  autoRetry: () => boolean
  /** 最大并行生成数。 */
  maxParallel: () => number
  /** 资产库位置（留空 = 项目默认）。 */
  assetDir: () => string
  /** 画布自动保存开关。 */
  autoSave: () => boolean
  /** 自动保存间隔（秒）。 */
  autoSaveInterval: () => number
}


// `write_storyboard` 在**已落地**项目上的拒收文案（模块级：函数内一改就撞体积棘轮）。
// 三句都有代价，别删：①不许指路到不存在的工具（CV-304/SB-04 —— 旧文案让 agent 去找
// 「结构修订」这个还没实现的工具，查不到就绕圈）；②「已落地」⇒ 写入一定成功过
// （2026-11-27 超级月亮：模型不知上一笔已成功，把误报当失败反复重试）；③阶段二已解锁。
const STORYBOARD_LOCKED_MESSAGE = '故事板只能在「拍摄定稿」阶段（落画布之前）整体重写；当前项目已落地，画布上的分镜卡是按当时的定稿铸的，整体重写会让产物与规划失去对应。因而不接受本次整体重写。\n'
  + '**局部修改请改用本工具的 `mode:"patch"`**（落地后仍可用）：传 `shotId` + `shot`（duration/visual/promptEn/audio/narrationRef/facesVisible/acceptance/segments 白名单）或 `assets`（§07 素材 status）。一镜拆多段就改 `shot.segments`（如两段各 9s）；改完按新段序重新生成各段视频并显式 clipIds 拼接。patch 不改分镜卡、不重新落地、不增删镜头。若 patch 也不适合你的改动，请把「想改哪些分镜、怎么改」直接告诉用户，由用户决定怎么继续。\n'
  + '**如果你是因为上一次调用返回了错误才来重试的：那次写入很可能已经成功**（本项目已落地，说明故事板当时已落盘并完成落地）。先看画布上的分镜卡与「拍摄定稿」覆盖层，确认现状后再决定要不要改。\n'
  + '**注意：本项目阶段二已解锁** —— 不要再要求用户点「确认落地」，也不要以此为由拒绝旁白 / manifest / 渲染，需要推进时直接调对应工具。'

/**
 * @param library - REQ-001 全局资产库实例。**必须与 routes.ts 共用同一实例**
 *   （`src/index.ts` 传入）：两个实例各有内存缓存，同 id 写入「内存为准」的合流
 *   会让旧缓存覆盖另一侧的新条目；测试直连缺省时自建（库链路只在 `lib:` 引用
 *   时才触达）。
 */
export function createStudioTools(registry: ProjectRegistry, port: number | (() => number | undefined), cfg?: StudioRuntimeConfig, library: AssetLibrary = new AssetLibrary()) {
  // 0.2.1：Host 侧 `webServer.port` 在 listen 前为 `undefined`，而工具在装配期即注册；
  // 故生产路径传 getter（执行时读取最新端口），测试仍可直接传 number。
  const portOf = typeof port === 'function' ? port : (): number => port
  // 运行时配置写入 generate.ts 模块级 current，供 Drama 调用读取；未提供时
  // 不写入（测试直连场景由 generate.ts 的编译期默认值兜底）。
  if (cfg !== undefined) setRuntimeConfig(cfg)
  // 异步视频任务恢复（迁移 B3-3）：Host 装配时扫描所有项目的 jobs.json，对
  // **business 非终态记录**逐个起独立恢复（长轮询到终态 → content 下载 → 共享结算
  // 落盘节点）；v1 旧记录原样保留不处置（拍板 ③）。幂等装配由调用方保证
  // （createStudioTools 每进程调用一次）。
  startDramaJobResumeWatcher({
    registry,
    resumeBusiness: (record) => resumeBusinessGenerationRecord(registry, record),
  })
  const tools = [
    defineTool({
      name: 'image_generate',
      description:
        '根据提示词生成一张图片。可传 filename（单参考图生图）或 filenames（最多 4 张参考图，多参考融合图生图），两者都来自 upload_image 拿到的素材句柄（asset_id）；都不传则为纯文生图。返回图片的托管 URL 与尺寸。动漫画风等风格表达**直接写进 prompt**（0.7.0 对拍：txt2imageanime 端点已从后端移除，不再有 style 参数）。参考图也可来自画布参考托盘：对话里用 @ref[参考图显示名] 直接引用（Host 自动换素材句柄），或先调 list_references 列出当前项目可用参考及其 filename/role。若 filename/filenames 直接传 @ref[显示名]，Host 会自动解析为对应素材句柄（asset_id），无需手动 upload_image。'
        + '⚠️ **调用前必须先加载能力槽位 skill**：无参考图（文生图）→ `skill(name="krea2-turbo-writing")`；带 filename / filenames 参考图（图生图 / 改图）→ `skill(name="krea2-edit-writing")`。未加载对应 skill 会被宿主拒收（写完提示词规范再调本工具）。'
        + '\n\n' + ROUTE_SUMMARY
        + '\n\n' + DRAMA_SERIAL_HINT,
      parameters: {
        prompt: { type: 'string' as const, required: true, description: '生成提示词' },
        aspectRatio: { type: 'string' as const, enum: ['16:9', '9:16', '1:1'], description: '宽高比，默认 16:9。**传了 shotRefs（分镜效果图）时必传**——从分镜 meta.aspect 取，Host 会拒收缺省调用' },
        resolution: { type: 'string' as const, enum: RESOLUTION_ENUM, description: IMAGE_RESOLUTION_PARAM_DESC },
        filename: { type: 'string' as const, description: '可选单参考图：已上传的素材句柄（来自 upload_image 工具，用于图生图）' },
        filenames: { type: 'array' as const, description: '可选多参考图（最多 4 张，来自 upload_image 工具）；与 filename 二选一，多参考融合图生图' },
        replaces: { type: 'string' as const, description: '可选：本次生成的图取代哪个已有图片节点（填节点 id，来自此前工具结果的 nodeId 或 list_references）。旧图自动标记失效并退出参考池；重出样张 / 重做参考图时应传，避免画布上堆废图' },
        sourceUrls: { type: 'array' as const, description: '本图参考的画布产物 URL 数组（此前工具结果里的 url），用于在画布上画出流程箭头；没有参考图可省略' },
        shotRefs: { type: 'array' as const, description: '可选：要关联的分镜卡（镜号（「分镜 N」/ 裸数字 / 「S1-Sh1」）或节点 id，来自提交分镜的工具结果；运镜名与标题前缀不再认）。画布会把本图连到对应分镜卡并排在其右侧' },
        storyboardRef: { type: 'string' as const, description: '可选：把本图挂进故事板（拍摄定稿覆盖层）——**只准传 `look`**（基调样张，挂到 §02 视觉规范）。**shot 语义 id 形态已停用**：落地前传 shot id 会被门禁拦截（逐镜效果图必须等用户点「确认落地」），落地后逐镜关联请改用 `shotRefs`（分镜卡）。没传时若「故事板已建、§02 尚无样张、本图也未绑镜」，Host 会自动兜底挂为样张；「换一批」重出样张必须显式传 `look`，否则不会覆盖用户已确认的那张' },
      },
      output: { schema: resultSchema, render: renderResult },
      async execute(args, exec) {
        const a = args as { prompt: string; aspectRatio?: string; resolution?: VideoResolution; filename?: string; filenames?: string[]; replaces?: string; sourceUrls?: string[]; shotRefs?: unknown[]; storyboardRef?: string }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const params: GenerateParams = { prompt: a.prompt }
        if (a.aspectRatio !== undefined) params.aspectRatio = a.aspectRatio
        if (a.resolution !== undefined) params.resolution = a.resolution
        if (a.filename !== undefined) {
          const resolved = await resolveRefEntryValue(registry, projectId, a.filename, library, 'image')
          params.filename = resolved.value
          recordRefSources(params, [resolved])
        }
        if (Array.isArray(a.filenames) && a.filenames.length > 0) {
          const resolved = await resolveRefEntryValues(registry, projectId, a.filenames, library, 'image')
          params.filenames = resolved.map(entry => entry.value)
          recordRefSources(params, resolved)
        }
        // RV-1211：废弃图片节点不能当 replaces 目标（与视频两路同口径，花钱前拦）。
        await assertReplacesActive(registry, projectId, a.replaces, 'image')
        if (a.replaces !== undefined) params.replaces = a.replaces
        if (a.sourceUrls !== undefined) params.sourceUrls = a.sourceUrls
        if (Array.isArray(a.shotRefs) && a.shotRefs.length > 0) params.shotNodeIds = await resolveShotRefs(registry, projectId, a.shotRefs, { strict: true })
        // 2026-10-22 门禁补丁：绑镜有两条通道，shot id 形态的 storyboardRef 也算绑镜。
        const shotBound = (params.shotNodeIds?.length ?? 0) > 0 || isShotIdStoryboardRef(a.storyboardRef)
        // 落地前软预算（2026-10-22 拍板）：只管 confirm+storyboarding 下**不绑镜**的出图；
        // 绑镜调用由门禁在 runGeneration 里拦截，轮不到预算。
        const budgetWorkflow = normalizeWorkflow((await registry.getProject(projectId))?.workflow)
        const budgetApplies = lookBudgetApplies(budgetWorkflow.state) && !shotBound
        if (budgetApplies) assertLookBudget(projectId)
        let result = await runGeneration(registry, 'image_generate', params, exec.signal, exec.agent?.session.header.cwd, shotBound)
        if (budgetApplies) chargeLookBudget(projectId)
        // 创意先行：storyboardRef 命中时把本图引用回写进故事板（覆盖层即刻可见）。
        // 回写用**最终**产物节点（auto-fix 会换新节点）；失败降级为附注，不阻断生成。
        if (a.storyboardRef !== undefined && a.storyboardRef.trim() !== '' && result.nodeId !== undefined) {
          const note = await attachImageToStoryboard(registry, projectId, a.storyboardRef, result.nodeId)
          if (note !== undefined) result = { ...result, warnings: [...(result.warnings ?? []), note] }
        } else if (result.nodeId !== undefined) {
          // CV-306：没传 storyboardRef 时的兜底 —— 故事板已建、还没分镜、本图也未绑镜
          // ⇒ 这是澄清 ②-2 的基调样张，自动挂到 §02 lookRef（判据与「不覆盖已有样张」
          // 见 `autoAttachLookSample`）。同一张图不会既走显式通道又走兜底。
          const autoNote = await autoAttachLookSample(registry, projectId, result.nodeId, (params.shotNodeIds?.length ?? 0) > 0)
          if (autoNote !== undefined) result = { ...result, warnings: [...(result.warnings ?? []), autoNote] }
        }
        return result
      },
    }),
    defineTool({
      name: 'image_generate_withtxt',
      description:
        '根据提示词生成一张**画面里有要读的文字**的图片：中文海报 / 片名字幕卡 / 标语招牌 / 封面标题等。⚠️ **调用前必须先 `skill(name="krea2-turbo-writing")` 加载文生图槽位 skill**（未加载会被宿主拒收）。走 Qwen Image 2.1 文字渲染链路（image.qwen-image-2.1），中文可做到逐字正确（探针实测《剑归江湖》四字无错字）。本工具与 image_generate 在纯文生图上**等价**——模型由 Host 按提示词现算（含可显示文字自动走本链路，无字自动改走 Krea2），按习惯选用即可；带参考图请用 image_generate；已出图的文字错了也用本链路重出（Boogu 改字特化已随后台改版下线）。**prompt 纪律**：要渲染的文字**逐字写清**内容 + 位置 / 字体 / 大小 / 颜色 / 排版关系（如：片名《剑归江湖》用大字竖排在画面右侧），其余画面描述正常写。实测约 20s（比 Krea2 慢，无字图不要用本工具）。'
        + '\n\n' + ROUTE_SUMMARY
        + '\n\n' + DRAMA_SERIAL_HINT,
      parameters: {
        prompt: { type: 'string' as const, required: true, description: '生成提示词：包含**要渲染到画面里的文字**（逐字写清内容与位置/字体/排版）+ 其余画面描述' },
        aspectRatio: { type: 'string' as const, enum: ['16:9', '9:16', '1:1'], description: '宽高比，默认 16:9。**传了 shotRefs（分镜效果图）时必传**——从分镜 meta.aspect 取，Host 会拒收缺省调用' },
        resolution: { type: 'string' as const, enum: RESOLUTION_ENUM, description: IMAGE_RESOLUTION_PARAM_DESC },
        replaces: { type: 'string' as const, description: '可选：本次生成的图取代哪个已有图片节点（填节点 id，来自此前工具结果的 nodeId 或 list_references）。旧图自动标记失效并退出参考池' },
        sourceUrls: { type: 'array' as const, description: '本图参考的画布产物 URL 数组（此前工具结果里的 url），用于在画布上画出流程箭头；没有参考图可省略' },
        shotRefs: { type: 'array' as const, description: '可选：要关联的分镜卡（镜号（「分镜 N」/ 裸数字 / 「S1-Sh1」）或节点 id，来自提交分镜的工具结果；运镜名与标题前缀不再认）。生成带字幕/招牌等文字的关键帧时应传' },
      },
      output: { schema: resultSchema, render: renderResult },
      async execute(args, exec) {
        const a = args as { prompt: string; aspectRatio?: string; resolution?: VideoResolution; replaces?: string; sourceUrls?: string[]; shotRefs?: unknown[] }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const params: GenerateParams = { prompt: a.prompt }
        if (a.aspectRatio !== undefined) params.aspectRatio = a.aspectRatio
        if (a.resolution !== undefined) params.resolution = a.resolution
        // RV-1211：废弃图片节点不能当 replaces 目标（与视频两路同口径，花钱前拦）。
        await assertReplacesActive(registry, projectId, a.replaces, 'image')
        if (a.replaces !== undefined) params.replaces = a.replaces
        if (a.sourceUrls !== undefined) params.sourceUrls = a.sourceUrls
        if (Array.isArray(a.shotRefs) && a.shotRefs.length > 0) params.shotNodeIds = await resolveShotRefs(registry, projectId, a.shotRefs, { strict: true })
        // 落地前软预算（同 image_generate）：不绑镜的带字图也占样张预算。
        const budgetWorkflow = normalizeWorkflow((await registry.getProject(projectId))?.workflow)
        const budgetApplies = lookBudgetApplies(budgetWorkflow.state) && (params.shotNodeIds?.length ?? 0) === 0
        if (budgetApplies) assertLookBudget(projectId)
        const withtxtResult = await runGeneration(registry, 'image_generate_withtxt', params, exec.signal, exec.agent?.session.header.cwd)
        if (budgetApplies) chargeLookBudget(projectId)
        return withtxtResult
      },
    }),
    defineTool({
      name: 'character_generate',
      description:
        '基于一张角色设计图生成角色立绘图（四视图：正面特写 / 正面全身 / 侧面全身 / 背面全身）。必须提供 filename（角色设计图，来自 upload_image 工具返回的素材句柄）。返回角色立绘的托管 URL 与尺寸。设计图也可来自画布参考托盘：对话里用 @ref[显示名] 引用，或先调 list_references 列出（role=character 的参考即角色设计图）。filename 也可直接传 @ref[显示名]，Host 会自动解析为对应素材句柄（asset_id）。',
      parameters: {
        filename: { type: 'string' as const, required: true, description: '角色设计图：已上传的素材句柄（来自 upload_image 工具）' },
        aspectRatio: { type: 'string' as const, enum: ['16:9', '9:16', '1:1'], description: '宽高比，默认 16:9。**传了 shotRefs（分镜效果图）时必传**——从分镜 meta.aspect 取，Host 会拒收缺省调用' },
        sourceUrls: { type: 'array' as const, description: '设计图对应的画布产物 URL 数组（此前工具结果里的 url），用于画布流程箭头' },
        shotRefs: { type: 'array' as const, description: '可选：要关联的分镜卡（镜号（「分镜 N」/ 裸数字 / 「S1-Sh1」）或节点 id，来自提交分镜的工具结果；运镜名与标题前缀不再认）' },
      },
      output: { schema: resultSchema, render: renderResult },
      async execute(args, exec) {
        const a = args as { filename: string; aspectRatio?: string; sourceUrls?: string[]; shotRefs?: unknown[] }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const resolvedCharacterRef = await resolveRefEntryValue(registry, projectId, a.filename, library, 'image')
        const params: GenerateParams = { prompt: '', filename: resolvedCharacterRef.value }
        recordRefSources(params, [resolvedCharacterRef])
        if (a.aspectRatio !== undefined) params.aspectRatio = a.aspectRatio
        if (a.sourceUrls !== undefined) params.sourceUrls = a.sourceUrls
        if (Array.isArray(a.shotRefs) && a.shotRefs.length > 0) params.shotNodeIds = await resolveShotRefs(registry, projectId, a.shotRefs, { strict: true })
        // 落地前软预算（同 image_generate）：不绑镜的定妆照/立绘也占样张预算。
        const budgetWorkflow = normalizeWorkflow((await registry.getProject(projectId))?.workflow)
        const budgetApplies = lookBudgetApplies(budgetWorkflow.state) && (params.shotNodeIds?.length ?? 0) === 0
        if (budgetApplies) assertLookBudget(projectId)
        const charResult = await runGeneration(registry, 'character_generate', params, exec.signal, exec.agent?.session.header.cwd)
        if (budgetApplies) chargeLookBudget(projectId)
        return charResult
      },
    }),
    defineTool({
      name: 'character_sheet',
      description:
        '⚠️ **调用前必须先 `skill(name="krea2-turbo-writing")` 加载图像槽位 skill**（lockedPrompt 是图像提示词；未加载会被宿主拒收）。基于角色设计图/定妆照建立项目级一致性资产卡：调业务 API image2character 生成白底四视图立绘（正面特写/侧面全身/背面全身），整图直接作为资产卡唯一锚点（官方 reference-sheet 用法：拼图自带角色/视角标签，下游直接整图作参考，不再切分）。返回资产卡 id 与拼图的 Drama filename（可直接用于 image_generate 的 filenames / video_composite 的 filenames，作角色一致性锚点）。filename 为设计图素材句柄（来自 upload_image，支持 @ref[显示名] 自动解析）；name 为资产卡显示名；lockedPrompt 为该角色冻结的外貌/发型/服装/配色/光感固定描述（SAME 块）——必须先与用户确认后再传入，冻结后所有含该角色的镜头 prompt 都以它开头逐字节复用。需要多角色时逐个角色分别调用本工具。**同名资产卡会整体覆盖**——重调时传相同 name 即更新 lockedPrompt 与锚点（冻结描述写错时的纠正路径），因此 name 取稳定角色名（如「女主」），不要带序号或版本号。',
      parameters: {
        filename: { type: 'string' as const, required: true, description: '角色设计图/定妆照的 Drama Backend 文件名。合法形态：`upload_image` 返回的素材句柄（asset_id），或 `@ref[画布节点显示名]`（Host 自动换句柄）。⚠️ 反例（C-14）：不能传画布节点 id（形如 `6511xxxx-…` 的 UUID，会被 CS-USER-002 拒绝）；也不能传生成工具结果里的产物名（形如 `img_01287_.png`，CV-155）' },
        name: { type: 'string' as const, required: true, description: '资产卡显示名（如「女主」「侦探」）' },
        lockedPrompt: { type: 'string' as const, required: true, description: '冻结 SAME 块：该角色外貌/发型/服装/配色/光感的固定描述，已与用户确认；后续镜头 prompt 逐字节复用' },
        negativePrompt: { type: 'string' as const, description: '可选负面约束（如「不更换服装」「不摘眼镜」）' },
        sourceUrls: { type: 'array' as const, description: '设计图对应的画布产物 URL 数组（此前工具结果里的 url），用于画布流程箭头；没有可省略' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            url: { type: 'string' as const, description: '四视图拼图的画布托管 URL（资产卡唯一锚点）' },
            assetId: { type: 'string' as const, description: '建立的资产卡 id' },
            name: { type: 'string' as const, description: '资产卡显示名' },
            // CV-155：产物名不能直接入参 —— 要作参考请引用画布节点让 Host 换句柄。
            filename: { type: 'string' as const, description: '四视图拼图的后端产物名（**不可**直接作生成工具的 filenames；要作参考请用 @ref[节点标题]）' },
          },
        },
        render: renderCharacterSheetResult,
      },
      async execute(args, exec) {
        const a = args as { filename: string; name: string; lockedPrompt: string; negativePrompt?: string; sourceUrls?: string[] }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        // 不走 runGeneration，门禁要单独接（否则这是审批期里最大的一扇后门）。
        await assertApprovalAllowed(registry, projectId, 'character_sheet', false)
        const resolvedFilename = await resolveRefValue(registry, projectId, a.filename, library, 'image')
        const result = await generateCharacterSheet(registry, projectId, {
          filename: resolvedFilename,
          assetName: a.name,
          lockedPrompt: a.lockedPrompt,
          ...(a.negativePrompt !== undefined ? { negativePrompt: a.negativePrompt } : {}),
          ...(Array.isArray(a.sourceUrls) && a.sourceUrls.length > 0 ? { sourceUrls: a.sourceUrls } : {}),
        }, exec.signal)
        return result
      },
    }),
    defineTool({
      name: 'look_card',
      description:
        '建立项目级 Look 卡（全片视觉基调的权威来源，与角色卡平级）：把澄清第 ② 步采集到的 **5 项 tokens**（色彩/光线/材质/镜头语汇/节奏）冻结成 lockedPrompt，此后**每一镜**的 prompt 都以它开头逐字节复用。**调用时机**：②-1 采集出 tokens、②-2 基调样张已与用户确认之后——tokens 必须先与用户确认（照角色卡纪律），确认前不要落卡。name 写短名（如「雨夜霓虹」）即可，`Look · ` 前缀会自动补上（注册表按名字覆盖，撞名会换掉另一张卡）；**同名重调 = 整体覆盖**，tokens 或样张改动后重调本工具，不要新建第二张卡。referenceFilename 传样张或参考图（`@ref[节点标题]` / 画布节点 id / upload_image 得到的文件名），登记为卡片的视觉锚点；**Look 默认走文字注入、不占参考图席位**（后端 image2image 只有 4 个图片槽位），只有确需视觉锚点时才用它——且应占第 4 个席位（image4），挤占前 3 个会牺牲角色/场景参考位。返回 assetId / name / lockedPrompt / anchors；lockedPrompt 没解析到全部 5 个字段时返回 warning（按原样落卡，补齐后同名重调覆盖）。**本工具不调用任何后端生成**，样张由 image_generate 产出、本工具只把素材登记成卡。',
      parameters: {
        name: { type: 'string' as const, required: true, description: 'Look 卡名（如「雨夜霓虹」）。`Look · ` 前缀会自动补上；同名重调即整体覆盖' },
        lockedPrompt: { type: 'string' as const, required: true, description: '5 项 tokens 文本：固定 5 行「色彩：…」「光线：…」「材质：…」「镜头语汇：…」「节奏：…」，顺序固定、不增不减；已与用户确认，逐镜逐字节复用' },
        referenceFilename: { type: 'string' as const, description: '可选：样张 / 参考图，作本卡的视觉锚点。可传 `@ref[节点标题]`、画布节点 id，或 upload_image 得到的文件名（指向 ②-2 已落画布的那张样张最省事）' },
        negativePrompt: { type: 'string' as const, description: '可选：风格负面约束（如「不要高饱和」「不要现代玻璃幕墙」）' },
      },
      output: { schema: lookCardSchema, render: renderLookCardResult },
      async execute(args, exec) {
        const a = args as { name: string; lockedPrompt: string; referenceFilename?: string; negativePrompt?: string }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const anchorNodeId = a.referenceFilename === undefined
          ? null
          : await resolveAnchorNodeId(registry, projectId, a.referenceFilename, library)
        return registerLookCard(registry, projectId, {
          name: a.name,
          lockedPrompt: a.lockedPrompt,
          ...(anchorNodeId !== null
            ? { anchorNodeId }
            : a.referenceFilename !== undefined ? { anchorRef: a.referenceFilename } : {}),
          ...(a.negativePrompt !== undefined ? { negativePrompt: a.negativePrompt } : {}),
        })
      },
    }),
    defineTool({
      name: 'list_shots',
      description:
        '列出当前项目画布上的视频片段（逐镜产物），含节点 id / 分镜卡 / 版本号 / 状态 / 时长 / CV-510 段号 segmentIndex（一镜多段时按它给 compose_video 的 clipIds 排序，别按创建时间——并发生成或重出会让时间序 ≠ 段序）。用户要求「某镜返工」「最后只合成合理的分镜」时必须先调本工具定位节点 id：① 重出某镜时把旧版 id 填进 video_generate / video_composite 的 replaces，旧版自动失效；② 精确合成时把要用的 id 填进 compose_video 的 clipIds。compose 缺省只收有效片段（未被取代、未作废），失效片段需显式指定才会被拼进去。',
      parameters: {
        includeRetired: { type: 'boolean' as const, description: '可选：是否一并列出已失效 / 已作废的片段（默认 false，只列有效片段）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            shots: { type: 'array' as const, description: '视频片段列表（每项含 id / title / status / version / duration / url / shotCard）' },
          },
        },
        render: renderShotList,
      },
      async execute(args, exec) {
        const a = args as { includeRetired?: boolean }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const nodes = (await registry.readCanvas(projectId)).nodes
        const shots = nodes
          .filter((node) => node.kind === 'video' && node.toolName !== 'compose')
          .filter((node) => a.includeRetired === true || isActiveShot(node))
          .sort((left, right) => left.createdAt - right.createdAt)
          .map((node) => ({
            id: node.id,
            title: node.title ?? '',
            status: shotStatusOf(node),
            version: node.shotVersion ?? 1,
            // CV-510：一镜多段的段号（0 起）；agent 按它给 compose_video 的 clipIds 排序，
            // 别按 createdAt（并发生成 / 重出会让时间序 ≠ 段序）。
            ...(node.segmentIndex !== undefined ? { segmentIndex: node.segmentIndex } : {}),
            ...(node.duration !== undefined ? { duration: node.duration } : {}),
            url: node.url ?? '',
            ...(() => {
              const card = shotCardTitleOf(nodes, node)
              return card === undefined ? {} : { shotCard: card }
            })(),
            ...(node.supersededBy !== undefined ? { supersededBy: node.supersededBy } : {}),
          }))
        return { shots }
      },
    }),
    defineTool({
      name: 'extract_last_frame',
      description:
        '抽取画布上某个视频片段的**真实末帧**（该片段的结束画面），用于「同场景连续镜头」的像素级衔接：把上一镜的末帧当作下一镜的首帧输入。传 videoUrl（video_generate / video_composite 返回的 url 字段）；返回末帧图的 url 与 filename —— 该 filename 可直接填进 video_generate 的 filename（首帧）或 video_composite 的 filenames[0]（chain 链帧放第一张）。末帧图会落到画布并标记为 frame 参考（可用 @ref 引用）。只在衔接语义为 chain（与上一镜同场景连续）时调用；跨时空硬切（cut）不要链帧。',
      parameters: {
        videoUrl: { type: 'string' as const, required: true, description: '视频片段的同源 URL（video_generate / video_composite 工具返回的 url 字段）' },
      },
      output: { schema: resultSchema, render: renderResult },
      async execute(args, exec) {
        const a = args as { videoUrl: string }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        await assertApprovalAllowed(registry, projectId, 'extract_last_frame', false)
        const result = await extractLastFrame(registry, projectId, a.videoUrl, {}, exec.signal)
        return {
          url: result.url,
          ...(result.width !== undefined ? { width: result.width } : {}),
          ...(result.height !== undefined ? { height: result.height } : {}),
          duration: result.duration,
          filename: result.filename,
        }
      },
    }),
    defineTool({
      name: 'qc_shot',
      description:
        '对单个镜头产物做**一致性质检（opt-in：仅当用户明确要求「质检 / 出质检报告」时才调用；正常生成流程不要调它——机械核对（画幅 / 台词与故事板比对）由 Host 在产物结算时自动执行并写进生成回执「机械审计」行，无需你代劳）**：视觉模型对照固定要素描述核对画面（外貌/发型发色/服装/核心道具），基准里带 Look 卡时还逐项核对风格维度（色彩/光线/材质/镜头语汇；「节奏」单帧不可判，不参与判定），返回 PASS / FAIL / WARN 与漂移项，结论写回该画布节点。判定基准缺省自动取本项目全部一致性资产卡的 lockedPrompt（**角色/场景卡按逐项一致、Look 风格卡按整体调性分组判定**，可先调 list_references 查看），也可显式传 expect。⚠️ **CV-240：质检不参与生成过程**——本工具仅在**成片交付后**按用户要求产出《质检报告》：逐镜运行后把结果汇总成报告随交付输出，**仅供参考，不触发返工**（PASS/FAIL 都不需要据此重出镜头，用户主动要求重做才传 `replaces`）。⚠️ **CV-507：不要用本工具（或自己 read_image 抽帧）代替机械审计或代替用户验收**——画面好不好、表演对不对，裁决权在用户；你目测发现的可疑点只能写成一句观察提请用户留意，禁止基于目测发起重出。FAIL/WARN 一律不自动重跑（CV-214：VLM 识别不可靠，自动重跑会烧预算把对的图改坏）。'
        + '⚠️ **O-11：基准只按本镜判** —— 传了 shotRefs 时，Host 会从**该镜分镜卡正文**取它自己的「运镜 / 视觉」作为本镜基准，质检员不得拿别的镜的景别/机位语汇评价本镜；分镜卡里声明 `facesVisible:false`（微距 / 背影 / 空镜）会自动跳过外貌核对（也可显式传 facesVisible:false）。'
        + '⚠️ **图片镜头传 filename，视频镜头传 videoRefs（二选一）**：视频镜头 Host 自动抽首/中/末三帧逐帧核对后聚合（最差档），无需再自己抽帧上传。',
      parameters: {
        // CV-155：旧描述把「生成产物返回的 filename」（= 产物名，不能入参）列为推荐来源，
        // 实测它就是本工具 0/5 全败的直接原因。改为只推荐能真正用的来源。
        filename: { type: 'string' as const, description: '被检镜头图的**可用句柄**（`upload_image` 的返回，或 `@ref[显示名]`——Host 会把画布节点上的产物名自动换成句柄）。⚠️ 不要把生成工具结果里的产物名（形如 img_01287_.png）直接传进来。**与 videoRefs 二选一**：图片镜头必传。' },
        videoRefs: { type: 'array' as const, description: '视频镜头被检对象（与 filename 二选一）：画布**视频节点**的 id / 标题 / url。Host 自动抽首/中/末三帧逐帧质检并按最差档聚合，结论写回视频节点' },
        expect: { type: 'string' as const, description: '判定基准：该镜必须保持的固定要素描述。缺省拼接本项目全部一致性资产卡的 lockedPrompt' },
        shotRefs: { type: 'array' as const, description: '该镜所属分镜卡（镜号（「分镜 N」/ 裸数字 / 「S1-Sh1」）或节点 id；运镜名与标题前缀不再认）。**务必传**——重跑会生成新节点，不传则每次质检都算第 1 次，重跑预算会失效' },
        budget: { type: 'number' as const, description: `重跑预算，默认 ${DEFAULT_QC_BUDGET}。FAIL 次数达到预算时 exhausted=true，应停止自动重跑并把该镜上报用户仲裁` },
        facesVisible: { type: 'boolean' as const, description: '可选：本镜是否呈现面部（缺省 true）。微距 / 背影 / 空镜传 false ⇒ 跳过「人物外貌（脸型/发型/发色）」核对，避免质检员拿别的镜的语汇判 FAIL。分镜卡上声明过 facesVisible:false 时自动生效，不必再传' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            verdict: { type: 'string' as const, description: 'pass=一致 / fail=漂移 / warn=判定不明确' },
            drifts: { type: 'array' as const, description: '漂移项列表（fail 时非空）' },
            reason: { type: 'string' as const, description: '一句话判定理由' },
            attempts: { type: 'number' as const, description: '该镜第几次质检（跨重跑累计）' },
            budget: { type: 'number' as const, description: '重跑预算' },
            exhausted: { type: 'boolean' as const, description: 'FAIL 且已用尽预算：停止自动重跑，交用户仲裁' },
            nodeId: { type: 'string' as const, description: '结论落盘的画布节点 id（未匹配到时为 null）' },
          },
        },
        render: (_args: unknown, value: unknown): ContentBlock[] => {
          return [{ type: 'text', text: renderQcText(value as QcShotResult) }]
        },
      },
      async execute(args, exec) {
        const a = args as { filename?: string; videoRefs?: unknown[]; expect?: string; shotRefs?: unknown[]; budget?: number; facesVisible?: boolean }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        await assertApprovalAllowed(registry, projectId, 'qc_shot', false)
        // OPT-10：图片镜头 filename / 视频镜头 videoRefs，二选一（都传或都缺都拒）。
        const { videoRefs, filename: filenameArg } = validateQcTargetInput(a.filename, a.videoRefs)
        const doc = await registry.readCanvas(projectId)
        const expect = (a.expect ?? '').trim().length > 0 ? a.expect!.trim() : defaultQcExpect(doc.assets)
        if (expect.length === 0) {
          throwError('CS-USER-ERR', { message: '缺少质检判定基准：请传 expect（该镜必须保持的固定要素描述），或先用 character_sheet 建立一致性资产卡' })
        }
        const shotCardIds = Array.isArray(a.shotRefs) && a.shotRefs.length > 0
          ? await resolveShotRefs(registry, projectId, a.shotRefs, { strict: true })
          : []
        // O-11：从**该镜的分镜卡正文**派生逐镜上下文 —— 镜自己的运镜/视觉，以及
        // 「本镜不看脸」的声明。多卡时取首个非空 shotFocus；只有**全部**卡都声明不看脸
        // 才关外貌核对（保守：任一张要看脸就核对）。
        const cardContexts = shotCardIds
          .map((id) => doc.nodes.find((node) => node.id === id))
          .map((node) => (node === undefined ? null : deriveQcContext(node.text ?? '')))
          .filter((ctx): ctx is ReturnType<typeof deriveQcContext> => ctx !== null)
        const cardFocus = cardContexts.find((ctx) => ctx.shotFocus.length > 0)?.shotFocus
        const cardNoFace = cardContexts.length > 0 && cardContexts.every((ctx) => ctx.noFace)
        // 显式参数优先于卡上声明。
        const facesVisible = a.facesVisible !== undefined ? a.facesVisible : (cardNoFace ? false : undefined)
        const qcOptions = {
          // CV-155：带上 registry/projectId，让 analyzeImage 拿到产物名（本工具最常见
          // 的输入）时能自愈换句柄。不传 = 关掉自愈，qc_shot 会退回 0 成功。
          analyze: (name: string, prompt: string, systemPrompt: string, signal?: AbortSignal) =>
            analyzeImage(name, prompt, systemPrompt, signal, { registry, projectId }),
          expect,
          shotCardIds,
          ...(a.budget !== undefined ? { budget: a.budget } : {}),
          ...(facesVisible !== undefined ? { facesVisible } : {}),
          ...(cardFocus !== undefined ? { shotFocus: cardFocus } : {}),
          signal: exec.signal,
        }

        // OPT-10：视频镜头 —— 抽帧逐帧质检 + 最差档聚合，结论写回每个源视频节点。
        if (videoRefs.length > 0) {
          const results = []
          for (const ref of videoRefs) {
            results.push(await runVideoShotQc(doc.nodes, registry, projectId, ref, qcOptions))
          }
          const merged = aggregateVideoQc(results.flatMap((result) => result.frames))
          const record = buildVideoQcRecord(merged, expect, Date.now())
          const nodeIds = results.map((result) => result.nodeId).filter((id): id is string => id !== null)
          if (nodeIds.length > 0) {
            const nodes = doc.nodes.map((node) => (nodeIds.includes(node.id) ? { ...node, qc: record } : node))
            await registry.writeCanvas(projectId, nodes, doc.view, doc.assets)
          }
          return {
            verdict: merged.verdict,
            drifts: merged.drifts,
            reason: merged.reason,
            attempts: 1,
            budget: VIDEO_QC_BUDGET,
            exhausted: false,
            ...(nodeIds.length > 0 ? { nodeId: nodeIds[0] as string } : {}),
          }
        }

        const filename = await resolveRefValue(registry, projectId, filenameArg, library, 'image')
        const result = await runShotQc(doc.nodes, filename, qcOptions)
        if (result.nodeId !== null) {
          const nodes = doc.nodes.map((node) => (node.id === result.nodeId ? { ...node, qc: result.record } : node))
          await registry.writeCanvas(projectId, nodes, doc.view, doc.assets)
        }
        return {
          verdict: result.verdict,
          drifts: result.drifts,
          reason: result.reason,
          attempts: result.attempts,
          budget: result.budget,
          exhausted: result.exhausted,
          ...(result.nodeId !== null ? { nodeId: result.nodeId } : {}),
        }
      },
    }),
    defineTool({
      name: 'upload_image',
      description:
        '将**图片**上传到 Drama Backend 素材通道，返回该素材的 **asset_id**（UUID 形态，例如 `c2700b9e-4dee-4e9b-be77-388bfc3bd514`）。这个 asset_id 可直接填进其他工具的 filename / filenames 参数。'
        + '\n\n⚠️ 若图已经在画布上（生成产物、对话附件、参考托盘），**优先用 `@ref[画布节点 id]`**，Host 会自动换成 asset_id，不必重复上传。'
        + '\n\n⚠️ **仅图片**（png / jpg / webp / gif / bmp）。mp4 / mov / mp3 等非图片一律拒收 —— 本工具**只上传、不创建画布节点**：'
        + '要把现成的视频 / 音频挂到画布，用 `attach_canvas_asset`（本地路径 → 画布节点）；视频页链接用 `download_video`。'
        + '\n\nREQ-037/CV-408：传外部图片链接（http/https）时会自动落一个参考图片节点（进素材托盘、可登记故事板 §07）；产物 URL 与重复导入会按 URL 去重，不建新节点。要**落成本地资产**（嵌 web-native 镜页 / 不依赖后端）用 `download_image`（返回本地路径与节点 id，再 `web_attach_shot_asset` 搬进镜目录）。'
        + '\n\n' + DRAMA_SERIAL_HINT,
      parameters: {
        imageUrl: { type: 'string' as const, required: true, description: '**仅图片** URL（通常是 image_generate 的产物 URL）。视频 / 音频会被硬拒，改走 attach_canvas_asset' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            filename: { type: 'string' as const, description: 'Drama Backend 素材的 asset_id（UUID）；可直接作其他工具的 filename / filenames' },
          },
        },
        render: renderUploadResult,
      },
      async execute(args, exec) {
        const a = args as { imageUrl: string }
        // P2-3（2026-11-10 香水样本）：先按类型拦。此前 `.mp4` 也能「成功」拿到句柄，
        // 模型据此以为画布有节点 —— 契约含糊直接制造了 5 步无效流程 + 一次越权改盘。
        const refused = nonImageUploadReason(a.imageUrl)
        if (refused !== null) throwError('CS-USER-ERR', { message: refused, detail: 'non-image upload rejected' })
        // CR-01：先解析项目再上传（跨项目资产一律拒读）；CV-031b：回写 filename 保住 filename→节点血缘。
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const filename = await uploadImage(a.imageUrl, exec.signal, portOf(), registry, projectId)
        await backfillUploadFilename(registry, projectId, a.imageUrl, filename)
        // REQ-037/CV-408：外部图片链接补画布参考节点（产物 URL 已有节点会按 URL 去重跳过），
        // 否则「链接参考」在画布 / 素材托盘 / 故事板 §07 三处全部无痕。
        await ensureExternalImageNode(registry, projectId, a.imageUrl, filename)
        return { filename }
      },
    }),
    defineTool({
      name: 'list_references',
      description:
        '列出当前项目可复用的参考素材（画布上标记为参考的节点，REQ-037/CV-406 起图片/视频/音频/文本四类全收；视频参考典型来源 = download_video 产物）。每项含 id（**画布节点 id**）、kind（节点类型）、title（显示名）、url（同源托管地址）、filename（Drama Backend 文件名，仅图片需要；为空时需先调 upload_image(url) 取文件名）、role（image/character/style/frame/source）、strength（0–1 参考强度）。'
        + '⚠️ **引用写法**：title 取自提示词前 12 字，可能带省略号且不唯一，**优先用 `@ref[<节点 id>]`**（稳定、精确匹配）；仅在 id 不可得时才用 `@ref[title]`。'
        + '同时返回：① assets —— 项目一致性资产卡（id/name/role/lockedPrompt/negativePrompt + 锚点分图 filename 与节点 id），跨镜头生成同一角色/场景时**必须**先读它，以 lockedPrompt 逐字节复用 + 锚点分图作参考图（这是全片一致性的权威来源，不要临场改写描述或换用别的参考图）；② notes —— 画布上的文本类节点（参考视频上传后的风格归纳便签、write_script 文案、已提交的分镜表），供读取既有创作上下文；③ library —— **全局资产库清单**（角色/场景/物件/群像四分类，含 id=lib:<id> 与别名）。用户提到既定角色/场景/物件/群像（按名称或别名，如「女主」「雨夜巷弄」）时先查 library：在任意 filename / ref 参数里逐字使用 `@ref[lib:<id>]`（或裸 `lib:<id>`）引用，系统自动物化媒体到当前项目，不要改写 id。当用户要「用参考图/角色图/风格图生成」却没给具体文件名时，调本工具拿可用参考，再按 role 选对应工具：character→image_generate(filename)、style→image_generate(filename 风格参考)、frame→video_generate(filename 首帧)、image→通用参考；项目里上传过参考视频时，先用 notes 读风格归纳便签，再定风格策略。被取代 / 已作废的图片默认**不列**（它们已退出参考池；includeRetired=true 可连同失效参考一并读出，用于恢复旧版）。',
      parameters: {
        includeRetired: { type: 'boolean' as const, description: '可选：是否一并列出已失效（被取代 / 作废）的参考图（默认 false，只列有效参考）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            references: { type: 'array' as const, description: '当前项目可用的参考素材列表（图片/视频/音频/文本，含 kind 字段）' },
            assets: { type: 'array' as const, description: '项目一致性资产卡列表（含冻结 lockedPrompt 与锚点分图 filename）' },
            notes: { type: 'array' as const, description: '画布文本类节点列表（风格归纳便签/文案/分镜表）' },
            // REQ-001：additionalProperties:false —— 不在这里声明的字段会被静默丢弃
            // （CV-146 同款坑），render 与 schema 必须同步加。
            library: { type: 'array' as const, description: '全局资产库条目（四分类，id=lib:<id> 可直接用于 @ref[lib:…] 引用）' },
          },
        },
        render: renderReferenceList,
      },
      async execute(args, exec) {
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const document = await registry.readCanvas(projectId)
        const nodes = document.nodes
        const nodeById = new Map(nodes.map((node) => [node.id, node]))
        const includeRetired = (args as { includeRetired?: boolean } | undefined)?.includeRetired === true
        const refs = nodes
          // CV-159：失效参考（被样张重出取代 / 手动作废）默认不列——它们已退出
          // 参考池，列出来只会诱导 agent 把废图填进 filenames。
          // REQ-037/CV-406：isReference 泛化到四类节点（视频参考典型 = download_video 产物）。
          .filter((node) => node.isReference === true
            && (includeRetired || shotStatusOf(node) === 'active'))
          .map((node) => ({
            id: node.id,
            kind: node.kind,
            title: node.title ?? node.url ?? '',
            url: node.url ?? '',
            filename: node.filename ?? null,
            role: node.referenceRole ?? 'image',
            strength: node.referenceStrength ?? 1,
            ...(node.assetId !== undefined ? { assetId: node.assetId } : {}),
            ...(includeRetired ? { status: shotStatusOf(node) } : {}),
          }))
        // 一致性资产卡（C1 数据 / C2 注入纪律的权威来源）：把锚点节点 id 翻译成
        // agent 可直接填进 filenames 的 Drama filename，免去再查一次画布。
        const assets = (document.assets ?? []).map((asset) => ({
          id: asset.id,
          name: asset.name,
          role: asset.role,
          lockedPrompt: asset.lockedPrompt,
          negativePrompt: asset.negativePrompt ?? null,
          anchors: asset.anchorNodeIds.map((id) => nodeById.get(id)).filter((node): node is StudioCanvasNode => node !== undefined)
            .map((node) => ({
              id: node.id,
              title: node.title ?? node.url ?? '',
              url: node.url ?? '',
              filename: node.filename ?? null,
            })),
        }))
        // 画布文本节点（风格归纳便签 / write_script 文案 / 分镜表）：Agent 唯一
        // 的读回通道。只取最新 MAX_NOTES_RETURNED 条并逐条截断，防止撑爆结果。
        const notes = nodes
          .filter((node) => (node.kind === 'text' || node.kind === 'sticky' || node.kind === 'prompt')
            && typeof node.text === 'string' && node.text.trim().length > 0)
          .sort((left, right) => right.createdAt - left.createdAt)
          .slice(0, MAX_NOTES_RETURNED)
          .map(canvasNoteOf)
        // REQ-001：全局资产库清单（四分类分组字段由 render 排版；id 带 `lib:` 前缀
        // —— agent 拿到即可逐字填 `@ref[lib:<id>]`，无需再拼命名空间）。
        const libraryItems = (await library.list()).map((asset) => ({
          category: LIB_CATEGORY_LABELS[asset.category],
          name: asset.name,
          aliases: asset.aliases,
          id: `lib:${asset.id}`,
          description: asset.description,
          media: asset.media.length,
        }))
        return { references: refs, assets, notes, library: libraryItems }
      },
    }),
    defineTool({
      name: 'video_generate',
      description:
        '【适用范围：首尾帧通道】⚠️ **调用前必须先 `skill(name="h3-prompt-writing")` 加载视频提示词槽位 skill**（未加载会被宿主拒收）。根据提示词生成视频 —— 三种形态：① 不传图 = 纯文生视频；② 只传 filename = 首帧图生视频（图定开场）；③ filename + filenameTail 都传 = 首尾帧插值（两帧书挡，中间由模型演绎）。返回视频的托管 URL、尺寸与时长。0.7.0 对拍（CV-269 工具拆分）：**本工具只走 `image2videofl2va` 一个端点** —— 要做多参考合成（多张参考图 / 参考视频 / 参考音频）请用 `video_composite`，那不是本工具的职责。首帧 / 尾帧图来自 upload_image 句柄，也可传 @ref[显示名]（含画布参考托盘，role=frame 的参考即首帧图）；Host 自动换句柄。prompt 写成 H3-Context-IR 简报时会先做本地格式预检与**自动修复**（纯格式问题就地修复并经 warnings 透明展示，结构错误才报错且不会调用后端；素材标签编号不连续只提示不阻断；纯文本提示词不受影响）。视频供应商可在设置页切换（默认 Drama，另有 fal MiniMax H3 需配 Key），也可用 provider 参数对本次生成临时指定——除非用户明确要求切换，否则不要主动询问用哪家。'
        + '\n\n' + DRAMA_VIDEO_ASYNC_HINT,
      parameters: {
        prompt: { type: 'string' as const, required: true, description: '生成提示词' },
        // CV-155：明确「句柄」而非「Drama 文件名」——产物名会被后端拒。
        filename: { type: 'string' as const, description: '可选：首帧图的**句柄**（upload_image 返回，或 @ref[显示名]——Host 会把画布节点上的产物名自动换成句柄），用作视频首帧；不传且不传 filenameTail 则为纯文生视频。⚠️ 生成工具结果里的产物名（形如 img_01287_.png）不能直接传' },
        // 0.7.0 对拍（CV-269）：fl2va 端点原生就是 image1+image2 两个图片位 ——
        // 尾帧位从 video_composite 的「2 张图」语义里拆出来，归位到本工具。
        filenameTail: { type: 'string' as const, description: '可选：尾帧图的**句柄**（同 filename 的来源纪律）。与 filename 联用 = 首尾帧插值（filename 定开场、filenameTail 定收尾，中间由模型演绎）；只传 filename 不传它 = 单首帧图生视频。**只传 filenameTail 不传 filename 不合法**（会按纯文生处理，尾帧被忽略）' },
        aspectRatio: { type: 'string' as const, enum: ['16:9', '9:16', '1:1'], description: '宽高比，默认 16:9。16:9 横屏 / 9:16 竖屏 / 1:1 方幅（1:1 已放行提交；后台联调就绪前可能被静默降级，成片画幅以实际产物为准）' },
        duration: { type: 'number' as const, description: '视频时长（秒），默认 5；生成单元硬边界 5–15（fal 下限 5s，更短会被钳到 5；<5s 的叙事拍请并入相邻同场景镜作为节拍）。常规展示 5–8 / 信息密集 8–10 / 长镜头 10–15（长镜头 prompt 写单一连续运镜、不切镜，故事板写 longShotReason）；>15 用 segments 拆段' },
        model: { type: 'string' as const, enum: ['h3', 'seedance2'], description: '【占坑·待接入】视频模型选择：默认 h3（当前后端统一走 FL2VA，即 H3 技术路线）；seedance2 尚未接入，传了会收到提示并按 h3 生成' },
        resolution: { type: 'string' as const, enum: RESOLUTION_ENUM, description: RESOLUTION_PARAM_DESC },
        generateAudio: { type: 'boolean' as const, description: '原生音轨开关（对应官方 / 上游 skill 的 generate_audio）。不传 = 保留后端默认行为（实测 H3 默认就产出随画同步的原生音轨，含台词/音效/环境声，不是后期配音）；传 false = 静音。注意后端**没有**该字段（业务 API 会 400 拒收 generate_audio），所以静音是在产物落盘后用 ffmpeg 去掉音轨实现的，速度为流拷贝、画质无损；ffmpeg 不可用时会保留原音轨并明确回 warning' },
        provider: { type: 'string' as const, enum: ['drama', 'fal'], description: '视频供应商：drama（默认，自架后端）/ fal（MiniMax H3，需在设置 → VideoBuddy 填写 fal API Key）。留空则用设置页的「默认视频供应商」；重试节点时会自动沿用该片原来的供应商' },
        sourceUrls: { type: 'array' as const, description: '首帧图对应的画布产物 URL（此前工具结果里的 url），用于画布流程箭头' },
        shotRefs: { type: 'array' as const, description: '可选：要关联的分镜卡（镜号（「分镜 N」/ 裸数字 / 「S1-Sh1」）或节点 id，来自提交分镜的工具结果；运镜名与标题前缀不再认）。画布会把本段视频连到对应分镜卡并排在其右侧' },
        shotTransition: { type: 'string' as const, enum: ['chain', 'cut', 'bridge'], description: '可选：本镜与上镜的衔接语义（随节点落盘，便于回溯）。chain=与上一镜同场景连续（生成前先对上一镜调 extract_last_frame 取末帧作本镜首帧）；cut=跨时空硬切（默认，不链帧）；bridge=同场景大跨度（首尾帧书挡）' },
        replaces: { type: 'string' as const, description: '可选：本次生成取代哪个已有视频节点（填其画布节点 id，用 list_shots 查）。用于「改了关键帧重出这一镜」——旧版自动失效、不再进默认合成。同镜位重复生成（含换参考组合）也会自动取代旧版，无需显式传' },
        segmentIndex: { type: 'number' as const, description: 'CV-510：一镜多段时本段是第几段（0 起，连续）。一条 shot 拆两段就分别传 0 和 1；同镜位异段不互相取代（版本链按 (镜位, 段号) 判重），缺省 = 单段镜。改完用 compose_video 的 clipIds 按段序拼接' },
        // CV-264/CV-269：irMode 声明参数已彻底移除 —— 拆分后「选工具 = 选模式」
        // （本工具恒 fl2va），不需要也不允许模型申报模式；模板写错位次仍被
        // CS-H3IR-001 硬拦。旧节点重放走 capabilityOf 参数推断，不经过这里。
      },
      output: { schema: resultSchema, render: renderResult },
      async execute(args, exec) {
        const a = args as { prompt: string; filename?: string; filenameTail?: string; aspectRatio?: string; duration?: number; model?: 'h3' | 'seedance2'; resolution?: VideoResolution; generateAudio?: boolean; provider?: 'drama' | 'fal'; sourceUrls?: string[]; shotRefs?: unknown[]; shotTransition?: 'chain' | 'cut' | 'bridge'; replaces?: string; segmentIndex?: number }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        // CV-516：废弃节点不能当 replaces 目标 —— 花钱前拦，文案指路 list_shots。
        await assertReplacesActive(registry, projectId, a.replaces)
        const videoRefResults: RefValueResult[] = []
        if (a.filename !== undefined) {
          const resolved = await resolveRefEntryValue(registry, projectId, a.filename, library, 'image')
          videoRefResults.push(resolved)
        }
        if (a.filenameTail !== undefined) {
          const resolved = await resolveRefEntryValue(registry, projectId, a.filenameTail, library, 'image')
          videoRefResults.push(resolved)
        }
        // CV-269 工具拆分：选工具 = 选通道，显式带 channel（重放层不带，仍按参数推断）。
        const filename = videoRefResults[0]?.value
        const filenameTail = videoRefResults[1]?.value
        const params: GenerateParams = { prompt: a.prompt, channel: 'fl2va', ...(filename !== undefined ? { filename } : {}), ...(filenameTail !== undefined ? { filenameTail } : {}) }
        recordRefSources(params, videoRefResults)
        if (a.aspectRatio !== undefined) params.aspectRatio = a.aspectRatio
        if (a.duration !== undefined) params.duration = a.duration
        if (a.model !== undefined) params.model = a.model
        if (a.resolution !== undefined) params.resolution = a.resolution
        if (a.generateAudio !== undefined) params.generateAudio = a.generateAudio
        if (a.provider !== undefined) params.provider = a.provider
        if (a.shotTransition !== undefined) params.shotTransition = a.shotTransition
        if (a.sourceUrls !== undefined) params.sourceUrls = a.sourceUrls
        if (Array.isArray(a.shotRefs) && a.shotRefs.length > 0) params.shotNodeIds = await resolveShotRefs(registry, projectId, a.shotRefs, { strict: true })
        if (a.replaces !== undefined) params.replaces = a.replaces
        if (a.segmentIndex !== undefined) params.segmentIndex = a.segmentIndex
        // CV-119：prompt 若为 H3-Context-IR 简报，先本地预检（纯文本直接透传）。
        // CV-269 拆分后模式**由工具身份固定**（不再从素材数量推）：无图 = T2VA、
        // 仅首帧 = I2VA、首帧+尾帧 = FL2VA —— 与本工具唯一的 fl2va 端点一一对应。
        // CV-196：先修后拦 —— 纯格式问题（围栏/空行/段序/对齐行）就地修复并
        // 经 warnings 透明展示；修不了的结构错误才报错取消（不发后端）。
        const irOpts = {
          ...(filenameTail !== undefined
            ? { mode: 'FL2VA' as const, pictures: 2 }
            : filename !== undefined
              ? { mode: 'I2VA' as const, pictures: 1 }
              : { mode: 'T2VA' as const }),
          duration: clampDuration(a.duration, 5),
        }
        const prepared = prepareH3IrPrompt(a.prompt, irOpts)
        // CV-236：预检的**软警告要带出去**。只有 ERROR 才抛错取消；通过时返回的提示
        //（如素材标签编号不连续）必须并进 result.warnings —— 否则 WARN 在「一次通过」
        // 的调用里整批丢弃，用户与模型都看不到。
        const irNotes = assertH3IrPrompt(prepared.text, irOpts)
        params.prompt = prepared.text
        // CV-515：PromptSpec 快照 + guard 强制（六段式才落；三段式/纯文本不动）。
        const specNotes = snapshotPromptSpec(params, a.aspectRatio, a.shotRefs)
        // CV-517：发送前统一冲突检测（只报不拦）——若重放节点带前缀，锁定机位 ×
        // 运动前缀当场提示；H3 六段式天然长，篇幅类 info 不进模型回执。
        const conflictNotes = conflictLines(detectPromptConflicts({
          prompt: params.prompt,
          ...(params.stylePrefix === undefined ? {} : { stylePrefix: params.stylePrefix }),
          ...(params.cameraPrefix === undefined ? {} : { cameraPrefix: params.cameraPrefix }),
          ...(params.pacingPrefix === undefined ? {} : { pacingPrefix: params.pacingPrefix }),
          refCount: [params.filename, params.filenameTail].filter(value => value !== undefined).length,
        }).filter(issue => issue.severity === 'warn'))
        const result = await runGeneration(registry, 'video_generate', params, exec.signal, exec.agent?.session.header.cwd)
        const precheckNotes = [
          ...(prepared.repairs.length > 0 ? [`预检自动修复（不影响语义）：${prepared.repairs.join('；')}`] : []),
          ...irNotes,
          ...specNotes,
          ...conflictNotes,
        ]
        if (precheckNotes.length > 0) {
          result.warnings = [...(result.warnings ?? []), ...precheckNotes]
        }
        return result
      },
    }),
    defineTool({
      name: 'video_composite',
      description:
        '【适用范围：多参考通道】⚠️ **调用前必须先 `skill(name="h3-prompt-writing")` 加载视频提示词槽位 skill**（未加载会被宿主拒收）。把多份参考素材合成一段视频 —— 三路参考：参考图（filenames，1~9 张，第 N 张即提示词里的 `<Picture N>`，锁定角色/场景/风格）、参考视频（videoRefs，≤3 段，Drama 后端 video1–video3，参考「怎么动」）、参考音频（audioRefs，≤3 段，audio1–audio3，参考「听什么」）；图+视频+音频合计 ≤12 个文件。返回视频的托管 URL、尺寸与时长。0.7.0 对拍（CV-269 工具拆分）：**本工具只走 `image2videoref2va` 一个端点，恒为多参考模式** —— 要做纯文生视频 / 单首帧 / 首尾帧插值请用 `video_generate`（两张图的首尾帧书挡也归它）。参考图来自画布参考托盘或资产库：先调 list_references 列出（role=character/image 的参考即可用），filenames 可直接传 @ref[显示名] 由 Host 换句柄。prompt 写成 H3-Context-IR 简报时会按 Ref2VA 预检与**自动修复**（纯格式问题就地修复并经 warnings 透明展示，结构错误才报错且不会调用后端；**素材标签编号不连续只出提示、不阻断生成**；纯文本提示词不受影响）。视频供应商可在设置页切换（默认 Drama，另有 fal MiniMax H3 需配 Key）；**参考视频目前仅 Drama 支持**：provider=fal 时带 videoRefs 会直接报错（fal 侧字段名未经实测，不猜）。'
        + '\n\n' + DRAMA_VIDEO_ASYNC_HINT,
      parameters: {
        prompt: { type: 'string' as const, required: true, description: '生成提示词' },
        // CV-155：同 video_generate —— 收句柄，不收产物名。
        filenames: { type: 'array' as const, required: true, description: '参考图的**句柄**数组，1~9 张（upload_image 返回，或 @ref[显示名]——Host 会把画布节点上的产物名自动换成句柄）。⚠️ 生成工具结果里的产物名不能直接传。**顺序即 `<Picture N>` 的位次**（第 N 张 = `<Picture N>`，锁定角色/场景/风格锚点）。**两张图不再解释为首尾帧插值**（CV-269 拆分后本工具恒为多参考通道；要首尾帧书挡请用 video_generate 传 filename + filenameTail）。**写 IR 简报时每一张参考图都应在简报里出现一次**：要么单独立 `<Picture N>` 条目（充当某镜关键帧/构图锚点时），要么在对应 `<Subject N>` 里 inline 注明出处（如「…in <Picture 3>」）——跳号意味着有一张素材压根没被引用；漏引只出一句提示、**不阻断生成**，但那张参考图对本次生成也就没起作用了' },
        aspectRatio: { type: 'string' as const, enum: ['16:9', '9:16', '1:1'], description: '宽高比，默认 16:9。16:9 横屏 / 9:16 竖屏 / 1:1 方幅（1:1 已放行提交；后台联调就绪前可能被静默降级，成片画幅以实际产物为准）' },
        duration: { type: 'number' as const, description: '视频时长（秒），默认 10；生成单元硬边界 5–15（fal 下限 5s，更短会被钳到 5 并提示）；常规展示 5–8 / 信息密集 8–10 / 长镜头 10–15（故事板写 longShotReason、prompt 单一连续运镜不切镜）；>15 用 segments 拆段。本工具恒为多参考通道（1~9 张；参考 ≥3 张效果更稳）' },
        model: { type: 'string' as const, enum: ['h3', 'seedance2'], description: '【占坑·待接入】视频模型选择：默认 h3（当前后端统一走 FL2VA/REF2VA，即 H3 技术路线）；seedance2 尚未接入，传了会收到提示并按 h3 生成' },
        resolution: { type: 'string' as const, enum: RESOLUTION_ENUM, description: RESOLUTION_PARAM_DESC },
        generateAudio: { type: 'boolean' as const, description: '原生音轨开关（对应官方 / 上游 skill 的 generate_audio）。不传 = 保留后端默认行为（实测 H3 默认就产出随画同步的原生音轨，含台词/音效/环境声，不是后期配音）；传 false = 静音。注意后端**没有**该字段（业务 API 会 400 拒收 generate_audio），所以静音是在产物落盘后用 ffmpeg 去掉音轨实现的，速度为流拷贝、画质无损；ffmpeg 不可用时会保留原音轨并明确回 warning' },
        audioRefs: { type: 'array' as const, description: '可选：参考音频（H3 官方 audio reference / audio reuse 通道）。**有序数组，顺序即提示词里 <Audio N> 的引用序**。填画布音频节点的 @ref[显示名] 或 upload_image 得到的文件名。官方硬规格：≤3 段、单段 2–15s、**合计 ≤15s**、WAV/MP3、单段 ≤15MB，且**音频不能是唯一输入**（filenames 至少 1 张图，或参考视频 ≥1 段）——不合规会在生成前直接报错。带音频时按参考模式（r2v）生成，与首尾帧插值语义互斥。音乐本身超 15s 时先用 cut_audio 裁出最想要的 ≤15s 片段再引用' },
        videoRefs: { type: 'array' as const, description: '可选：参考视频（H3 官方 reference video 通道，Drama 后端的 video1–video3）。**有序数组，顺序即提示词里 <Video N> 的引用序**。填画布视频节点的 @ref[显示名]，或 upload_video 返回的**句柄**（⚠️ 生成产物名形如 MiniMax_H3_ref2va_00020_.mp4 实测不可入参，与图片的 CV-155 同型）。官方规格：≤3 段、单段 2–15s、**合计 ≤15s**、MP4/MOV（H.264/H.265）、单段 ≤50MB，且图 + 视频 + 音频**合计 ≤12 个文件**——不合规会在生成前直接报错。与音频**不同**：参考视频可以作为唯一输入。带参考视频时按参考模式（r2v）生成，与首尾帧插值语义互斥。⚠️ 目前**只有 Drama 支持**：provider=fal 时带 videoRefs 会直接报错' },
        provider: { type: 'string' as const, enum: ['drama', 'fal'], description: '视频供应商：drama（默认，自架后端）/ fal（MiniMax H3，需在设置 → VideoBuddy 填写 fal API Key）。留空则用设置页的「默认视频供应商」；重试节点时会自动沿用该片原来的供应商' },
        sourceUrls: { type: 'array' as const, description: '输入图对应的画布产物 URL 数组（按 filenames 同序），用于画布流程箭头' },
        shotRefs: { type: 'array' as const, description: '可选：要关联的分镜卡（镜号（「分镜 N」/ 裸数字 / 「S1-Sh1」）或节点 id，来自提交分镜的工具结果；运镜名与标题前缀不再认）。画布会把本段视频连到对应分镜卡并排在其右侧' },
        shotTransition: { type: 'string' as const, enum: ['chain', 'cut', 'bridge'], description: '可选：本镜与上镜的衔接语义（随节点落盘）。chain=与上一镜同场景连续（filenames 首张放上一镜末帧，用 extract_last_frame 取）；cut=跨时空硬切（默认）；bridge=同场景大跨度（首尾帧书挡）' },
        replaces: { type: 'string' as const, description: '可选：本次生成取代哪个已有视频节点（填其画布节点 id，用 list_shots 查）。用于「改了关键帧重出这一镜」——旧版自动失效、不再进默认合成。同镜位重复生成（含换参考组合）也会自动取代旧版，无需显式传' },
        segmentIndex: { type: 'number' as const, description: 'CV-510：一镜多段时本段是第几段（0 起，连续）。一条 shot 拆两段就分别传 0 和 1；同镜位异段不互相取代（版本链按 (镜位, 段号) 判重），缺省 = 单段镜。改完用 compose_video 的 clipIds 按段序拼接' },
        // CV-264/CV-269：irMode 参数移除（同 video_generate 处注释 —— 拆分后模式由工具身份固定）。
      },
      output: { schema: resultSchema, render: renderResult },
      async execute(args, exec) {
        const a = args as { prompt: string; filenames: string[]; aspectRatio?: string; duration?: number; model?: 'h3' | 'seedance2'; resolution?: VideoResolution; generateAudio?: boolean; audioRefs?: string[]; videoRefs?: string[]; provider?: 'drama' | 'fal'; sourceUrls?: string[]; shotRefs?: unknown[]; shotTransition?: 'chain' | 'cut' | 'bridge'; replaces?: string; segmentIndex?: number }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        // CV-516：同 video_generate —— replaces 目标必须当前有效。
        await assertReplacesActive(registry, projectId, a.replaces)
        const filenameResults = await resolveRefEntryValues(registry, projectId, a.filenames, library, 'image')
        const filenames = filenameResults.map(entry => entry.value)
        // CV-269 工具拆分：本工具恒为多参考通道，显式带 channel（重放层不带）。
        const params: GenerateParams = { prompt: a.prompt, filenames, channel: 'ref2va' }
        recordRefSources(params, filenameResults)
        if (a.aspectRatio !== undefined) params.aspectRatio = a.aspectRatio
        if (a.duration !== undefined) params.duration = a.duration
        if (a.model !== undefined) params.model = a.model
        if (a.resolution !== undefined) params.resolution = a.resolution
        if (a.generateAudio !== undefined) params.generateAudio = a.generateAudio
        // 参考音频：顺序即 <Audio N> 引用序（官方与 fal 都按 prompt 引用序取素材）。
        if (Array.isArray(a.audioRefs) && a.audioRefs.length > 0) {
          const audioResults = await resolveRefEntryValues(registry, projectId, a.audioRefs, library, 'audio')
          params.audioRefs = audioResults.map(entry => entry.value)
          recordRefSources(params, audioResults)
        }
        // 参考视频：同一套 @ref 解析，顺序即 <Video N> 引用序。
        if (Array.isArray(a.videoRefs) && a.videoRefs.length > 0) {
          const videoRefResults = await resolveRefEntryValues(registry, projectId, a.videoRefs, library, 'video')
          params.videoRefs = videoRefResults.map(entry => entry.value)
          recordRefSources(params, videoRefResults)
        }
        if (a.provider !== undefined) params.provider = a.provider
        if (a.shotTransition !== undefined) params.shotTransition = a.shotTransition
        if (a.sourceUrls !== undefined) params.sourceUrls = a.sourceUrls
        if (Array.isArray(a.shotRefs) && a.shotRefs.length > 0) params.shotNodeIds = await resolveShotRefs(registry, projectId, a.shotRefs, { strict: true })
        if (a.replaces !== undefined) params.replaces = a.replaces
        if (a.segmentIndex !== undefined) params.segmentIndex = a.segmentIndex
        // CV-119：多参考合成的 IR 预检。CV-269 拆分后模式**由工具身份固定**（不再
        // 从素材数量推）：本工具恒为 Ref2VA，参考图计 `<Picture N>` 上界，参考音频 /
        // 参考视频分别计入 `<Audio N>` / `<Video N>` 的标签上界（否则合法的
        // `<Audio 1>` 会被判成越界）。
        const audioCount = Array.isArray(a.audioRefs) ? a.audioRefs.length : 0
        const videoCount = Array.isArray(a.videoRefs) ? a.videoRefs.length : 0
        const compositeIrOpts = {
          mode: 'Ref2VA' as const,
          pictures: filenames.length,
          ...(audioCount > 0 ? { audios: audioCount } : {}),
          ...(videoCount > 0 ? { videos: videoCount } : {}),
          duration: clampDuration(a.duration, 10),
        }
        const prepared = prepareH3IrPrompt(a.prompt, compositeIrOpts)
        // CV-236：同 video_generate —— 软警告必须随结果带出去。
        const irNotes = assertH3IrPrompt(prepared.text, compositeIrOpts)
        params.prompt = prepared.text
        // CV-515：PromptSpec 快照 + guard 强制（Ref2VA 六段式主车道；非六段不动）。
        const specNotes = snapshotPromptSpec(params, a.aspectRatio, a.shotRefs)
        // CV-517：多参考车道额外查 `<Picture N>` dangling（refCount = 实际张数）。
        const conflictNotes = conflictLines(detectPromptConflicts({
          prompt: params.prompt,
          ...(params.stylePrefix === undefined ? {} : { stylePrefix: params.stylePrefix }),
          ...(params.cameraPrefix === undefined ? {} : { cameraPrefix: params.cameraPrefix }),
          ...(params.pacingPrefix === undefined ? {} : { pacingPrefix: params.pacingPrefix }),
          refCount: filenames.length,
        }).filter(issue => issue.severity === 'warn'))
        const result = await runGeneration(registry, 'video_composite', params, exec.signal, exec.agent?.session.header.cwd)
        const precheckNotes = [
          ...(prepared.repairs.length > 0 ? [`预检自动修复（不影响语义）：${prepared.repairs.join('；')}`] : []),
          ...irNotes,
          ...specNotes,
          ...conflictNotes,
        ]
        if (precheckNotes.length > 0) {
          result.warnings = [...(result.warnings ?? []), ...precheckNotes]
        }
        return result
      },
    }),
    defineTool({
      name: 'video_rerender',
      description:
        '【同参数重出 · 只换清晰度】把画布上一段**已有视频**按它自己保存的那份生成参数重新出一次，只改清晰度档位 —— 提示词、参考图/视频/音频、时长、画幅、供应商全部沿用节点快照，**不接收也不允许重写提示词**（所以不会漂移）。'
        + '\n\n典型用法：先用 480P 出一版看内容（便宜），用户确认可用后调本工具出 720P/1080P 定稿 —— 不重新编排、不改提示词，出来的就是同一个镜头的更清晰版本。'
        + '\n\n**硬约束**：① 只能**升档**（目标必须高于该节点当前档，降档请改参数后走普通重试）；② 只能作用于**视频**节点；③ 节点必须有可重放的生成参数（agent 生成的视频节点都有）。结果**原地覆盖**该节点，旧版不保留。'
        + '\n\n⚠️ 换档 = 用新的推理规格重新生成（不是把旧片放大），构图/动作会有细微差异 —— 出完要让用户再看一眼，不要声称「完全一样只是更清晰」。'
        + '\n\n除非用户明确要求更高清晰度（或同意为定稿花钱），否则不要主动调用。',
      parameters: {
        nodeId: { type: 'string' as const, required: true, description: '要重出的**视频节点 id**（画布节点 id；list_shots 或生成工具结果里能查到）' },
        resolution: { type: 'string' as const, enum: RESOLUTION_ENUM, required: true, description: `目标清晰度档位，必须高于该节点当前档：${RESOLUTION_ENUM.map((id) => `${id}(${OUTPUT_SIZE[id].width}×${OUTPUT_SIZE[id].height})`).join(' / ')}（16:9 基准，竖屏取反宽高）` },
      },
      output: { schema: resultSchema, render: renderResult },
      async execute(args, exec) {
        const a = args as { nodeId: string; resolution: VideoResolution }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const canvas = await registry.readCanvas(projectId)
        const node = canvas.nodes.find(candidate => candidate.id === a.nodeId)
        if (node === undefined) {
          throwError('CS-USER-ERR', { message: `画布上找不到节点 ${a.nodeId}；先用 list_shots 查当前镜头的节点 id` })
        }
        if (node.kind !== 'video') {
          throwError('CS-USER-ERR', { message: `节点「${node.title}」不是视频节点（kind=${node.kind}）。本工具只用于把已有视频按同参数重出更高清晰度；图片要换档请改参数后用 image_generate 重出` })
        }
        if (node.toolName === undefined) {
          throwError('CS-USER-ERR', { message: `节点「${node.title}」没有记录工具名，无法重放` })
        }
        const base = generationParamsOf(node)
        if (base === null) {
          throwError('CS-USER-ERR', { message: `节点「${node.title}」没有可重放的生成参数（旧数据或手工创建），无法按同参数重出` })
        }
        const target = normalizeResolutionId(a.resolution)
        if (target === undefined) {
          throwError('CS-USER-ERR', { message: `清晰度档位 "${a.resolution}" 不合法，只接受 ${RESOLUTION_ENUM.join(' / ')}` })
        }
        // 只准向上：降档没有用户价值（换档必重跑推理、画面会重新演绎，花同样的钱看一眼更糊的版本），
        // 而且真降档的语义是「改参数」不是「重出」，走普通重试那条路更诚实。
        const current = normalizeResolutionId(base.resolution)
        if (current !== undefined && resolutionRank(target) <= resolutionRank(current)) {
          throwError('CS-USER-ERR', { message: `只能升档：该节点当前是 ${current}，目标是 ${target}。要降档请先改节点参数再重试` })
        }
        // 参数整份沿用节点快照，只覆盖清晰度 + 带上 retryOf（原地覆盖该节点）。
        const params = { ...base, resolution: target, retryOf: node.id } as GenerateParams
        const result = await runGeneration(registry, node.toolName, params, exec.signal, exec.agent?.session.header.cwd)
        const notes = [
          `已按节点保存的同一份参数重出（提示词未改动），清晰度 ${current ?? '继承值'} → ${target}。`,
          '换档是重新推理而不是放大，构图与动作可能有细微差异 —— 请再看一眼再定稿。',
        ]
        result.warnings = [...(result.warnings ?? []), ...notes]
        return result
      },
    }),
    defineTool({
      name: 'image2vl',
      description:
        '分析一张图片的内容，返回详细的画面描述。必须提供 filename（upload_image 返回的 Drama Backend 文件名，或 @ref[显示名] 引用标记——含对话附件素材）。可用于分析已生成的图片与用户上传的参考素材，为后续视频生成提供参考。⚠️ **CV-214 VLM 不可靠警告**：VL 描述有非平凡出错率——**非 ASCII 文字（中日韩阿拉伯西里尔）的字形复述经常丢字 / 编字**（CV-212 的设计原因）；抽象维度（节奏 / 材质质感）单帧不可判；具体细节（精确色号、领口形状）容易判错。**不要**凭 image2vl 输出做"确定无疑"的下游决策（如"这件衣服是蓝色的所以改 prompt"），文字结果只作辅助参考。**需要严格判断时**：① 用 `qc_shot` 的 expect 模式做对照判定（限定基准描述更稳定）；② 不可靠产出宁愿复跑也不要拿着当事实。⚠️ **本工具不是「你自己看图」**：2026-11-04 起创作模型已能直接读本地图（`read_image(file_path=…)`，画面类判据优先走它）；本工具走的是后端 VLM，返回的是另一个模型的文字转述，只作辅助参考。⚠️ **不做像素级定位**：本工具只回自然语言描述，拿不到坐标 / 边界框；问"屏幕在画面哪个位置、占多大"只会得到含糊甚至编造的比例。定位请用 `inspect_image`（`grid` 看分布、`bbox-*` + `region` 拿画布百分比矩形）。',
      parameters: {
        // CV-155：补上「产物名不可直接用」——本工具最常被喂的就是刚生成图的产物名。
        filename: { type: 'string' as const, required: true, description: '可用句柄（`upload_image` 的返回），或 `@ref[显示名]` 引用标记（Host 会把画布节点上的产物名自动换成句柄）。⚠️ 生成工具结果里的产物名（形如 img_01287_.png）不能直接传。' },
        prompt: { type: 'string' as const, required: true, description: '分析提示词，描述需要分析的内容' },
        systemPrompt: { type: 'string' as const, description: '系统提示词，设定分析角色和风格' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '画面分析结果' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { filename: string; prompt: string; systemPrompt?: string }
        // 2026-09-05：filename 支持 @ref[标题] token（对话附件素材的 VLM 分析路径）。
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const filename = await resolveRefValue(registry, projectId, a.filename, library, 'image')
        // CV-155：传自愈上下文 —— 本工具最常被喂的就是「刚生成图的产物名」
        // （`img_*` / `z-image_*`），那类名字作 image 入参必然 500，靠这里的自愈换句柄。
        const text = await analyzeImage(
          filename,
          a.prompt,
          a.systemPrompt ?? '你是一个专业的影视镜头分析师。请从电影摄影的角度分析这张画面。',
          exec.signal,
          { registry, projectId },
        )
        return { text }
      },
    }),
    defineTool({
      name: 'video2vl',
      description:
        '理解一段视频的内容，返回**按时间轴 / 逐镜头**的文字分析。'
        + '\n\n**默认行为 = 分镜拆解**（`mode` 缺省 `shot-breakdown`）：Host 会用**后端同事按 Qwen3-VL 实测调优的官方模板**发请求（角色设定 + 九项字段：分镜时间点 / 主体画面 / 运镜方式 / 镜头作用 / 运动节奏 / 人物与关键物件 / 景别 / 音效 / 新画面即切镜，并带「直接输出、不要注释」收口）。'
        + '\n⚠️ **要做分镜拆解就什么都不用传**（最多用 `prompt` 补一句额外关注点）—— **不要自己重写这段模板**，抄写必然漏项改味。'
        + '\n要问**别的**问题（如「这段片子的运镜适合参考吗」「有没有穿帮」）→ 传 `mode: "free"` + `prompt`，此时 prompt 原样发出、不套模板。'
        + '\n\n**输入纪律**：`video` 必须是**句柄**——画布视频节点的 `@ref[显示名]`（Host 自动换名）或 `upload_image` 返回的文件名。⚠️ 生成工具结果里的**产物名不能直接传**（会被后端前置 500，2026-09-22 实测 0.1s 拒绝）；好在传 `@ref` 时 Host 会自愈换名，所以**优先用 `@ref`**。'
        + '\n\n⚠️ **与抽帧 ≠ 二选一**：拆帧图（右键「拆分视频」）给的是**可引用的参考图**，video2vl 给的是**文字描述**。要「参考画面」用帧图，要「参考运镜/节奏/时长分配」用 video2vl。两者都在时先读便签与帧图，别重复分析。'
        + '\n\n⚠️ **VLM 输出不可当事实**（同 image2vl）：描述有非平凡出错率，抽象维度（节奏 / 质感）与精确细节（色号 / 领口）容易判错。它是**辅助参考**，不要拿它的结论去做「确定无疑」的下游决策。'
        + '\n\n📌 **本工具是保底通道**：视频没有本地可读帧时走这里；三种情况才用 —— ① 只有远端句柄 / 产物 URL；② `read_image` 报能力声明失效；③ 需要第二意见。降级时要在交付里明写「未做画面自检」。'
        + '\n\n' + DRAMA_SERIAL_HINT,
      parameters: {
        video: { type: 'string' as const, required: true, description: '视频句柄：画布视频节点的 `@ref[显示名]`，或 `upload_image` 的返回名。⚠️ 产物名（形如 MiniMax_H3_ref2va_00020_.mp4）不能直接传。' },
        mode: { type: 'string' as const, description: '`shot-breakdown`（缺省，用官方分镜拆解模板）/ `free`（自由问答，按 prompt 原样发出，此时 prompt 必填）' },
        prompt: { type: 'string' as const, description: '`free` 模式：完整问题（必填）。`shot-breakdown` 模式：可选的**额外关注点**一句（会追加在官方模板之后，如「尤其注意转场方式」）；**不要把模板本身抄进来**。' },
        systemPrompt: { type: 'string' as const, description: '系统提示词，设定分析角色（缺省即官方模板配套的电影分镜分析设计师角色）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '视频分析结果（逐镜头 / 按时间轴）' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { video: string; mode?: string; prompt?: string; systemPrompt?: string }
        const mode = a.mode === 'free' ? 'free' : 'shot-breakdown'
        const focus = (a.prompt ?? '').trim()
        // CV-230：两种模式的 prompt 组装规则都在这里收口 ——
        // shot-breakdown 用**代码里的官方模板**（不让模型照抄长模板，抄必漂移），
        // 额外关注点作为末行附句；free 则原样发出（此时 prompt 是必需项）。
        if (mode === 'free' && focus.length === 0) {
          throwError('CS-USER-ERR', { message: 'mode=free 必须提供 prompt；若要做分镜拆解，请改用默认模式（不传 mode，也不要把模板抄进 prompt）。' })
        }
        const prompt = mode === 'free'
          ? focus
          : `${VIDEO_SHOT_BREAKDOWN_PROMPT}${focus.length > 0 ? `\n${VIDEO_SHOT_BREAKDOWN_FOCUS_PREFIX}${focus}` : ''}`
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        // 与 image2vl 同一条解析链：@ref[标题] → 句柄（产物名会被主动重传换名）。
        const video = await resolveRefValue(registry, projectId, a.video, library, 'video')
        // 自愈上下文必传：本工具最常被喂「刚生成的视频产物名」，那类名字作 video 入参必然 500。
        const text = await analyzeVideo(
          video,
          prompt,
          a.systemPrompt ?? VIDEO_ANALYST_SYSTEM_PROMPT,
          exec.signal,
          { registry, projectId },
        )
        return { text }
      },
    }),
    defineTool({
      name: 'asr2txt',
      description:
        '语音识别（ASR）：把**音频或视频里的语音转成文字**，返回 ① 整篇识别文本；② 词级时间戳；③ 句段级时间戳，并把②③落成一份词级转写 JSON（回执里给绝对路径）。'
        + '\n\n**输入**：只要一个 `filename` —— `upload_image` 返回的 Drama Backend 句柄，或画布素材的 `@ref[显示名]`（优先 `@ref`）。⚠️ 生成工具结果里的**产物名不能直接当句柄传**（后端 0.1s 前置 500）；真传了 Host 会反查重传换名重试一次，但别依赖它。'
        + '\n\n**用在**：口播 / 访谈 / 白板讲解视频出**逐句台词与时间点**；给字幕排版、拆解表对口播节奏、`evidence_grid` 叠台词词标签（把回执里的转写 JSON 路径原样填进它的 `transcriptPath`）。'
        + '\n\n⚠️ **模型能力边界（fast-Whisper-large-v3-turbo-ct2）**：支持 99 国语言，**中文准确度一般**，**不支持方言**（方言 / 重口音内容会整段错写）；人名、地名、数字、英文缩写容易写错，**无标点或标点不准**。转写结果是**辅助参考**——要逐字准确（字幕定稿、引语核对）必须人工校对，别拿它当事实直接交付。'
        + '\n\n' + DRAMA_SERIAL_HINT,
      parameters: {
        filename: { type: 'string' as const, required: true, description: '媒体句柄：`upload_image` 的返回名（音频或视频均可），或 `@ref[显示名]` 引用标记。⚠️ 生成工具结果里的产物名（形如 MiniMax_H3_ref2va_00020_.mp4 / voxcpm_00001_.flac）不能直接传。' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '识别文本 + 转写 JSON 路径（可直接作 evidence_grid 的 transcriptPath）' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { filename: string }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        // 与 image2vl 同一条解析链；**刻意不传 expectKind** —— 本参数音频视频都收，
        // 单 kind 过滤会把另一半合法输入拦在门外（字段路由在 transcribeAudio 里按扩展名做）。
        const filename = await resolveRefValue(registry, projectId, a.filename, library)
        const raw: AsrRawText = await transcribeAudio(filename, exec.signal, { registry, projectId })
        const { doc, stats } = buildAsrTranscript(raw.txtWord, raw.txtSegment)
        const lines: string[] = []
        if (doc === null) {
          // 后端没给词级时间戳（txt_word 缺失/解析不出）：照样回文本，但明说没落盘，
          // 不能让模型拿着一个不存在的路径去填 transcriptPath。
          lines.push('⚠️ 后端未返回词级时间戳，本次**未生成转写 JSON**（无法作 evidence_grid 的 transcriptPath）。')
          lines.push('', raw.txt.trim() || '(整篇文本也为空)')
          return { text: lines.join('\n') }
        }
        const transcriptPath = await writeAsrTranscript(doc)
        lines.push(`识别完成：${String(stats.segments)} 句段 · ${String(stats.words)} 词${stats.dropped > 0 ? `（另有 ${String(stats.dropped)} 个无词句段已丢弃）` : ''}。`)
        lines.push('', raw.txt.trim(), '', `词级转写 JSON：${transcriptPath}`, '——把它原样填进 `evidence_grid` 的 `transcriptPath`，即可在每格叠台词词标签。')
        return { text: lines.join('\n') }
      },
    }),
    defineTool({
      name: 'submit_keyframes_for_approval',
      description:
        '把全部关键帧生成结果提交给用户确认。**调用本工具后必须立即结束回合** —— 本工具会直接终止本回合（带 concludesTurn），此后视频生成/成片合成都会被门禁拒绝；不要读文件、不要加载 skill、不要做后续步骤的准备。用户在画布上方点「确认关键帧」后才继续；用户也可能点「打回重出」并按意见重出关键帧——那时你会收到带意见的重做指令，照它重出后**必须再次调用本工具**重新提交确认（用户仍有第二次裁决权）。用户可能直接在画布上对关键帧二次编辑（右键重试/修改提示词），编辑完成后仍需再次点击确认。',
      parameters: {
        summary: { type: 'string' as const, description: '一句话概述关键帧完成情况（如「8 镜关键帧已出齐」），展示在确认提示里' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '提交结果与下一步指引' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { summary?: string }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const summary = a.summary !== undefined ? { summary: a.summary } : {}
        await registry.updateWorkflow(projectId, { state: 'keyframe_review' })
        // DD-09：同 submit_storyboard_for_approval —— 提交即结束回合。
        exec.concludeTurn()
        return { text: approvalNotice({ gate: 'keyframes', ...summary }) }
      },
    }),
    defineTool({
      name: 'ask_user_choice',
      description:
        '向用户提出一道点选题：选项卡片会内联显示在对话区（本工具调用卡片下方），用户点击后选择自动作为本工具结果返回（无需用户打字）。需求澄清阶段必须用本工具逐项提问（一次一个问题），不要用文本列表提问。列举类问题（如「需要调整哪些视觉细节？」）传 multiSelect=true 让用户勾选多项，答案以「、」拼接返回。问题会阻塞到用户作答或超时；超时返回提示时，采用带「推荐」标记的选项继续。故事板阶段最多用本工具问 3 次（意图卡不计），只问只有用户能答的（Look 样张确认 / 音色人格 / 素材口径等）；不要用它逐段确认，也不要为了「等用户确认」反复调用。',
      parameters: {
        question: { type: 'string' as const, required: true, description: '问题文本（简短一句话）' },
        options: {
          type: 'array' as const,
          required: true,
          description: '候选项数组（2–6 个短标签）；推荐的选项末尾加「（推荐）」',
        },
        allowFreeText: { type: 'boolean' as const, description: '自由输入框开关，缺省开启（卡片自带「或输入自定义答案」输入框）；仅想隐藏输入框的纯封闭单选题才显式传 false' },
        multiSelect: { type: 'boolean' as const, description: 'true 时为多选题：选项可勾选多项，确认后答案以「、」拼接为单个字符串返回（适合「需要调整哪些…」类列举问题）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '用户的选择 / 超时或取消说明' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { question: string; options: string[]; allowFreeText?: boolean; multiSelect?: boolean }
        const options = Array.isArray(a.options) ? a.options.map(String).filter((option) => option.length > 0) : []
        if (a.question.trim().length === 0) throwError('CS-USER-ERR', { message: 'question 不能为空' })
        if (options.length < 2) throwError('CS-USER-ERR', { message: 'options 至少需要两个候选项' })
        // 兜底文案（failText）：轮询内故障与前置调用故障共用同一句（S2，2026-11-28 ——
        // 此前三个前置调用裸奔在 try 外，抛非打断错误会直穿边界把 turn 带崩）。
        const failText = () => {
          const recommended = recommendedOptionOf(options) ?? ''
          return { text: `提问失败（内部错误），未能收到用户作答。已改用默认项继续：「${recommended}」，并在回复中说明该选择采用了默认假设。` }
        }
        let projectIdOuter: string | undefined
        try {
          const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
          projectIdOuter = projectId
          const pending = {
            id: randomUUID(),
            question: a.question.trim(),
            options,
            ...(a.allowFreeText === false ? { allowFreeText: false } : {}),
            ...(a.multiSelect === true ? { multiSelect: true } : {}),
          }
          // F-15：落库抖动重试一次 —— 否则卡片没挂上，模型只能拿到一个 interrupted。
          try {
            await registry.setPendingQuestion(projectId, pending)
          } catch (first) {
            if (!isTransientFsError(first)) throw first
            await sleep(120)
            await registry.setPendingQuestion(projectId, pending)
          }
          // 轮询 / 超时清卡 / 打断收口都在 question-wait.ts（唯一实现）。
          // 2026-12-22（D9）：等待用户作答期间暂停阶段一墙钟计时。
          const waitSessionKey = sessionKeyOf(exec)
          beginUserWaitTiming(waitSessionKey)
          let outcome: Awaited<ReturnType<typeof waitQuestionAnswer>>
          try {
            outcome = await waitQuestionAnswer({
              readPending: async () => normalizeWorkflow((await registry.getProject(projectId))?.workflow).pendingQuestion,
              clearPending: () => registry.setPendingQuestion(projectId, null),
              signal: exec.signal,
            }, pending.id)
          } finally {
            endUserWaitTiming(waitSessionKey)
          }
          switch (outcome.kind) {
            case 'answered':
              return { text: `用户的选择：${outcome.answer}` }
            case 'cleared':
              return { text: '问题已被清除（用户跳过）。请采用推荐项继续，并在回复中说明该要素采用了默认假设。' }
            case 'timeout':
              return { text: `用户暂未回答（超过等待上限）。请采用推荐项继续：「${recommendedOptionOf(options) ?? ''}」，并在回复中说明这是默认假设。` }
            case 'failed':
              return failText()
            case 'aborted':
              // 用户主动打断 = 用户意图，照旧外抛（边界归类为 CS-USER-ABORT，不再报「内部错误」）。
              throw outcome.cause
          }
        } catch (cause) {
          // 打断 / 出错都要把挂起的问题清掉，避免卡片残留（轮询内已清过，这里兜前置段）。
          if (projectIdOuter !== undefined) await registry.setPendingQuestion(projectIdOuter, null).catch(() => {})
          if (isAbortCause(cause, exec.signal)) throw cause
          // 其它故障**不得**把 turn 带崩。
          // 事故（科普 0.1 验收 A8 收口）：工具报「操作未完成（内部错误）」⇒ 4 个方案全丢、
          // turn 静默结束 —— 用户拿到的是"需要你定方向"然后**没有下文**，整批验收卡死。
          // 兜底口径同超时路径：把推荐项交回给模型，让它按默认假设继续走，
          // 决策不因一次工具故障卡死。
          return failText()
        }
      },
    }),
    defineTool({
      name: 'confirm_intent_card',
      description:
        '阶段一需求澄清的**一次性字段级意图卡**：把 explicit / inferred / conflict / needsUser / defaults 五段字段一次提交，'
        + '卡片内联在对话区，用户逐字段核对、改完一次提交（**不是**整包「同意 / 不同意」）。这是故事板阶段唯一必调的计划内打断（真实弹卡阻塞，用户核对后才继续）；'
        + '阶段一的逐项澄清用 `ask_user_choice`（≤3 问），不要用它逐段确认。'
        + '用户答案以 JSON 字符串回流（{key: value}）；超时 / 内部错误按默认值继续，不把 turn 带崩。'
        + '知识型需求（科普 / 讲解 / 原理 / 机制，含 web-native）fields 必带 memoryPoint（记住哪一件事）/ structure（T1–T6 模板：T1 陈述 / T2 对比 / T3 时间线 / T4 原理拆解 / T5 证据裁决 / T6 问题解决，编号+规范名）/ keyPoints（要点清单 2–5 条）三字段，并在调用前先加载 explainer-format-director 完成定向。'
        + 'choice 字段请填 options 候选项（1–8 条），客户端渲染成可点选 chip；needsUser/inferred 默认展开，'
        + 'explicit/conflict/defaults 收进折叠区（显式与缺省只读，冲突可改）。'
        + '路线修正只重调本工具并提交**一个** key=route 的字段（同时传 route 参数，question 写「只需确认路线改动」）；'
        + '不要把原卡全字段再发一遍，否则会多弹一张完整卡。',
      parameters: {
        fields: {
          type: 'string' as const,
          required: true,
          description: 'JSON 字符串：意图卡字段数组，每项 {key,label,value,source,reason?,confidence?,kind?,options?}；source 取 explicit|inferred|conflict|needsUser|defaults，kind 取 choice|text|readonly，options 为 1–8 条候选字符串。1–16 项、key 唯一',
        },
        question: { type: 'string' as const, description: '卡片标题，缺省「请核对本次制作的意图与假设」' },
        route: {
          type: 'string' as const,
          description: '可选：本片产出路线 —— 只能填三种：`web-native`（逐镜 HTML：web_write_shot_html → web_render_shot → web_render_timeline）、`canvas`（H3 AI 生成：image_generate / video_generate / video_composite → compose_video，留空默认按它处理）、`mixed`（同片逐镜混排：部分镜 web-native、部分镜 canvas 生成）。**建议填**：填了工具层才不会再把你拽去做另一条路；'
            + '不填则路线只活在对话里，工具层不做任何判断（时长按生成路线口径）。也可以把它作为 fields 里 key=route 的一项。'
            + '**硬规则（原话判据）**：用户原话出现「用代码（做/制作）」「HTML / 网页动画」「逐镜代码动画」「不要 / 不用大模型（生成）视频」「直接从网上找图贴进网页」等任一信号 ⇒ `route` **必须**填 `web-native`，不得填 `canvas`；只有用户明确要 AI 生成视频 / 写实镜头成片、且没有“用代码”信号时才填 `canvas`。拿不准就填 `web-native`（工具层只按 web-native 放行，不拦你改道）。',
        },
        genre: {
          type: 'string' as const,
          description: '可选（强烈建议填）：本片体裁 —— product（产品讲解）/ brand（品牌宣传）/ social（社媒广告）/ explainer（科普讲解）/ dataviz（数据可视化）/ drama（短剧）/ style（风格链，如 3D 动画 / 手绘 / MV / 纸艺等）/ none（无体裁）。也可在 `fields` 里放 `{key:"genre", label:"体裁", value:…}`；两处都认。宿主据此点名必须加载的体裁壳（`<genre>-format-director`）并校验：六大体裁未加载对应壳时 `write_storyboard` 会被拒收。',
        },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '用户核对后的意图卡 JSON / 默认值说明' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { fields: string; question?: string; route?: string }
        let parsedFields: unknown
        try {
          parsedFields = JSON.parse(a.fields)
        } catch {
          throwError('CS-USER-ERR', { message: 'fields 必须是合法 JSON 数组字符串' })
        }
        if (!Array.isArray(parsedFields)) throwError('CS-USER-ERR', { message: 'fields 必须是数组' })
        const fields: StudioIntentField[] = (parsedFields as Record<string, unknown>[]).map((raw) => ({
          key: String(raw?.key ?? ''),
          label: String(raw?.label ?? ''),
          value: String(raw?.value ?? ''),
          source: String(raw?.source ?? 'inferred'),
          ...(typeof raw?.reason === 'string' ? { reason: raw.reason } : {}),
          ...(typeof raw?.confidence === 'string' ? { confidence: raw.confidence } : {}),
          ...(typeof raw?.kind === 'string' ? { kind: raw.kind } : {}),
          ...(Array.isArray(raw?.options) && raw.options.every(o => typeof o === 'string')
            ? { options: (raw.options as string[]).filter(o => o.trim() !== '').map(o => o.trim()) }
            : {}),
        }))
        if (fields.length === 0 || fields.length > 16) throwError('CS-AGENT-FIX', { message: 'fields 需要 1–16 项' })
        if (fields.some(field => (field.options?.length ?? 0) > 8)) {
          throwError('CS-USER-ERR', { message: '每个字段的 options 最多 8 项' })
        }
        if (fields.some(field => field.key.trim() === '' || field.label.trim() === '')) {
          throwError('CS-USER-ERR', { message: '每个字段都要有 key 与 label' })
        }
        if (new Set(fields.map(field => field.key)).size !== fields.length) {
          throwError('CS-USER-ERR', { message: 'fields 的 key 不能重复' })
        }
        const question = (a.question ?? '').trim() || '请核对本次制作的意图与假设'
        const defaultAnswers = Object.fromEntries(fields.map(field => [field.key, field.value]))
        const defaultJson = JSON.stringify(defaultAnswers)
        // CV-500 B1-1：路线声明必须在回执里被复述 —— 工具层会用同一份 route 拒另一条路的
        // 工具（见 tool-error-boundary 的 guardRouteLock）。不写出来的约束等于没有约束。
        const declaredRoute = intentRouteOfArgs(a)
        if (declaredRoute === 'remotion' && !legacyRemotionEnabled()) {
          throwError('CS-AGENT-FIX', {
            message: '`route: remotion` 已退出新任务主路径，不能写入意图卡。请改用 `web-native`（逐镜 HTML）、`canvas`（H3 生成）或 `mixed`（两者逐镜混排）；能力本身保留，仅旧项目/内部排障在显式开关下可用。',
          })
        }
        const routeLine = declaredRoute === undefined
          ? '\n**路线**：本次没有声明 `route`（按生成路线 `canvas` 默认处理，工具层不做路线判断）。若已想清楚走 `web-native`（逐镜 HTML）/ `canvas`（生成）/ `mixed`（逐镜混排），重调本工具并传 `route`。'
          : `\n**路线已锁定：${declaredRoute}** —— 出口是 ${routeExitOf(declaredRoute)}。`
            + '工具层会按这条路线拒收另一条路的工具；要改路线就重调本工具并换成新的 `route`。'
            + (declaredRoute === 'canvas'
              ? '\n⚠ 生成路线（canvas）已锁定：`web_write_shot_html` / `web_render_shot` / `web_render_timeline` 会被拒。若用户原话其实要「用代码做 / 网页动画 / 逐镜 HTML」，立刻重调本工具并传 `route: "web-native"`（单字段卡），不要先跑生成。'
              : '')
            + (declaredRoute === 'mixed'
              ? '\n⚠ 混排路线（mixed）已锁定：部分镜走 web-native HTML、部分镜走生成；请逐镜记录制作方式，成片统一画幅/fps 后由拼装层收口。'
              : '')
        const mustLoad = mustLoadLines(intentGenreOfArgs(a), declaredRoute).join('\n')
        const conclude = (answers: string, prefix: string): { text: string } => ({
          text: `${prefix}（JSON）：${answers}\n请按此执行：explicit 项锁定不改，inferred 项带默认依据，`
            + 'conflict 项按裁决结果；把假设清单用 write_note 落便签，**先按下方「必须加载的 skill」清单加载对应 skill（体裁壳优先）再写故事板**，不要重新规划。'
            + '\n**体裁一致**：`write_storyboard` 的 `meta.genre` 必须与意图卡里的 `genre` 保持一致（体裁壳门禁按它判）。'
            + routeLine + '\n\n' + mustLoad,
        })
        // S2（2026-11-28）：resolveProjectId → getProject → 落卡 → 轮询整段
        // 包进同一个兜底——此前三个前置调用裸奔在 try 外，抛非打断错误会直穿边界；
        // 打断照旧外抛（边界归类为 CS-USER-ABORT），其它故障一律按默认值继续。
        let projectIdOuter: string | undefined
        try {
          const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
          projectIdOuter = projectId
          // 复用 pendingQuestion 落盘 / 轮询通道：答案仍走既有 answer 动作（JSON 字符串），
          // 不为一张卡片新增契约字段、路由与 API。
          const pending = {
            id: randomUUID(),
            question,
            options: ['按卡片继续（推荐）', '全部改用默认值'],
            fields,
          }
          try {
            await registry.setPendingQuestion(projectId, pending)
          } catch (first) {
            if (!isTransientFsError(first)) throw first
            await sleep(120)
            await registry.setPendingQuestion(projectId, pending)
          }
          // 轮询 / 超时清卡 / 打断收口都在 question-wait.ts（唯一实现）。
          // 2026-12-22（D9）：等待用户核对期间暂停阶段一墙钟计时。
          const waitSessionKey = sessionKeyOf(exec)
          beginUserWaitTiming(waitSessionKey)
          let outcome: Awaited<ReturnType<typeof waitQuestionAnswer>>
          try {
            outcome = await waitQuestionAnswer({
              readPending: async () => normalizeWorkflow((await registry.getProject(projectId))?.workflow).pendingQuestion,
              clearPending: () => registry.setPendingQuestion(projectId, null),
              signal: exec.signal,
            }, pending.id)
          } finally {
            endUserWaitTiming(waitSessionKey)
          }
          switch (outcome.kind) {
            case 'answered': {
              // S4（2026-11-28 拍 3）：用户确认的时长 → 静默更新时长基准（漂移提示的锚点）。
              // 只有**确认**才动基准：超时/清除走的是默认值，不算确认。失败静默（提示性锚点）。
              const confirmed = outcome.answer.startsWith('{')
                ? (() => { try { return JSON.parse(outcome.answer) as unknown } catch { return undefined } })()
                : undefined
              const seconds = intentCardDurationSeconds(confirmed)
              if (seconds !== undefined) await registry.setPlanBaselineFromIntentCard(projectId, seconds).catch(() => {})
              return conclude(outcome.answer.startsWith('{') ? outcome.answer : defaultJson, '用户核对后的意图卡')
            }
            case 'cleared':
              return conclude(defaultJson, '意图卡已被清除，全部采用默认值')
            case 'timeout':
              return conclude(defaultJson, '用户暂未核对（超过等待上限），已按默认值继续')
            case 'failed':
              return conclude(defaultJson, '意图卡提交失败（内部错误），已按默认值继续')
            case 'aborted':
              throw outcome.cause
          }
        } catch (cause) {
          // 打断 / 出错都要把挂起的卡清掉（waitQuestionAnswer 已清过一次，这里兜前置段）。
          if (projectIdOuter !== undefined) await registry.setPendingQuestion(projectIdOuter, null).catch(() => {})
          if (isAbortCause(cause, exec.signal)) throw cause
          return conclude(defaultJson, '意图卡提交失败（内部错误），已按默认值继续')
        }
      },
    }),
    defineTool({
      name: 'write_script',
      description:
        '把成片文案落为画布节点（标题「文案」，kind=text），文案须覆盖：广告词、对白、背景音乐（BGM 说明）、音效（SFX）、字幕等。先写文案，再用其中的对白/BGM/音效去驱动各镜头的 H3 视频提示词（对白→<d>[语言]…</d>，BGM→non_diegetic_music:，音效→overall_soundscape:）；合成成片时把本节点 id 作为 scriptId 传入 compose_video，成片详情即展示该文案。返回节点 id 供后续引用。做法上**每次调用都会新建一张「文案」节点**，因此只在文案定稿时调用一次；要改就再调一次（会多一张卡，旧的可作废）。\n\n'
        + STUB_PAYLOAD_RULE,
      parameters: {
        script: { type: 'string' as const, required: true, description: '完整文案：广告词 / 对白 / 背景音乐 / 音效 / 字幕等（可分段标题）' },
        shotRefs: { type: 'array' as const, description: '可选：文案要跟随的分镜卡（镜号（「分镜 N」/ 裸数字 / 「S1-Sh1」）或节点 id；运镜名与标题前缀不再认）——传了文案卡落在该分镜组旁；不传则自动锚到镜号最大的分镜卡（无分镜卡时才挂创意卡右侧）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '落盘结果说明（含节点 id）' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as { script: string; shotRefs?: unknown[] }
        // CV-217：占位载荷直接拒收（不落节点）。模型实测会先发 {"script":"占位"}
        // 想「占个位置」——本工具每次调用都 append，占位卡没人替换，永久留画布。
        const stubReason = stubTextReason(a.script)
        if (stubReason !== null) {
          throwError('CS-USER-ERR', { message: stubPayloadMessage('文案', '广告词 / 对白 / BGM / SFX / 字幕', stubReason) })
        }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const existing = (await registry.readCanvas(projectId)).nodes
        // CV-025：文案挂接创意血缘（创意 → 文案）。
        // A-5（2026-10-03）：落位优先级 shotRefs 指定 > 镜号最大的分镜卡 > 创意卡
        // ——文案卡落在它服务的分镜组旁，不再孤悬在创意卡的血缘走廊里。
        const brief = existing.find((node) => node.toolName === BRIEF_NODE_TOOL)
        let sourceIds: string[] = []
        if (Array.isArray(a.shotRefs) && a.shotRefs.length > 0) {
          sourceIds = await resolveShotRefs(registry, projectId, a.shotRefs, { strict: true })
        }
        if (sourceIds.length === 0) {
          const nearest = existing
            .filter((node) => isShotCard(node))
            .reduce<{ node: StudioCanvasNode; no: number } | undefined>((best, node) => {
              const no = shotCardNumberOf(node.title) ?? -1
              return best === undefined || no > best.no ? { node, no } : best
            }, undefined)
          if (nearest !== undefined) sourceIds = [nearest.node.id]
        }
        if (sourceIds.length === 0 && brief !== undefined) sourceIds = [brief.id]
        // A-5：卡片高度按文案量自适应（长文案不再挤在 280px 里被静默裁掉；
        // 渲染层另有 line-clamp 折叠 + 选中展开兜底）。
        const cardHeight = Math.min(280 + Math.ceil(a.script.length / 30) * 20, 720)
        const placement = deriveNodePlacement(existing, sourceIds, 360, cardHeight)
        const node: StudioCanvasNode = {
          id: newAssetId(),
          kind: 'text',
          title: '文案',
          text: a.script,
          x: placement.x,
          y: placement.y,
          width: 360,
          height: cardHeight,
          createdAt: Date.now(),
          toolName: 'write_script',
          origin: 'agent',
          sourceIds,
        }
        await registry.appendCanvasNode(projectId, node)
        return { text: `文案已落到画布（节点 id=${node.id}），合成成片时可作为 scriptId 传入 compose_video。` }
      },
    }),
    defineTool({
      name: 'music_generation',
      description:
        '生成 BGM 音乐（Drama txt2audio，Yue2 工作流）：按文本描述生成一段音乐/器乐，音频节点自动落画布，可直接作 compose_video 的 bgmNodeId 混音（自动淡入淡出）。prompt 为音频整体描述 tags（情绪/风格/乐器/节奏/速度，如「uplifting electronic pop, bright piano arpeggios, 128 BPM」）——节奏/调性等音乐特征**一律写进 prompt**（0.7.0 对拍：后端 Yue2 工作流不消费 bpm/keyscale/language/timesignature 元数据参数，工具不再声明它们，写了也没用）。**纯器乐 BGM（默认路径）**：不传 lyrics（或显式 instrumental:true）→ 后端按官方纯器乐链路生成（写谱 → 把 Vocal 轨音符移入 Ins 轨 → 重新渲染），请求体发 instrumental:true + lyrics:""，**由后端保证无 Vocal**；有歌词才是歌曲（传 lyrics 即自动 instrumental:false，也可显式传 instrumental:false）。纯器乐的 prompt 仍建议用有明确起音的乐器（warm analog synth arpeggio / plucked strings / felt piano），排除词（instrumental, no vocals, no choir, no hum, no wordless vocal, no vocal pad, no ad-libs）与易唱化词（ambient pad / synth pad / soft strings 长音铺底）规避是**提示词质量加分项**，不再承担「防人声」职责（instrumental 开关已保证）。duration 单位秒（BGM 建议与成片时长一致，实测精确生效，≤300 秒稳定）。⚠️ **调用前必须先 `skill(name="music-prompt-writing")` 加载音乐提示词槽位 skill**（未加载会被宿主拒收；prompt 写法：Caption 维度、Lyrics 结构标记、时长边界），不要凭感觉写「好听的音乐」。上游 skill（如 minimalist-product-ad-generator）中出现的 `music-2.6` 即本工具。后端偶发 500 时本工具会自动同参数重试，重试成功属正常现象。**只要长曲里的一段（如「只留副歌 15 秒」）→ 用 cut_audio 裁切**，本工具只能整段生成。',
      parameters: {
        prompt: { type: 'string' as const, required: true, description: '音频整体描述 tags（情绪/风格/乐器/节奏）；写法见技能 music-prompt-writing——CV-209 五维必写（剧情/对白/风格/环境/起止形态）' },
        lyrics: { type: 'string' as const, description: '歌词（[Verse]/[Chorus] 结构标记，每行 6–10 音节）；**纯器乐 BGM 留空**（不传即按 instrumental:true 生成，请求体 lyrics 为空串，节点显示为纯器乐）。传了歌词就是歌曲（instrumental 自动 false）。有歌词时会原样落进音频节点并显示在画布上（卡片首行 + 双击播放器窗口看全文），所以要写完整的成品歌词，不要写占位' },
        instrumental: { type: 'boolean' as const, description: '可选：纯器乐开关（后端 txt2audio.input.instrumental，默认按有无歌词推导：无歌词→true、有歌词→false）。true=纯器乐（不提交歌词内容，统一发 lyrics:""；后端保证无 Vocal）；false=歌曲（需同时给 lyrics）' },
        duration: { type: 'number' as const, description: '音频时长（秒），默认 30；BGM 建议按 toolchain.md §"BGM 时长铁律"余量梯度（宁可比视频长也不要短，≤300 稳定）' },
        // CV-209：余量生成开关 —— true 时工具会按成片真值自动计算 `T × 1.3` 这类含余量时长，
        // 免去 agent 关心余量数。同时可显式传 filmDuration 注入真值。
        durationMargin: { type: 'number' as const, description: '可选：CV-209 时长余量倍率（1.2 / 1.3 / 1.5），与 filmDuration 联用时按 `filmDuration * margin` 取 ceil 秒；不传缺省 1.3（30% 余量）' },
        filmDuration: { type: 'number' as const, description: '可选：成片真实时长（秒）；与 durationMargin 联用，按余量倍率计算 BGM 时长' },
        sourceUrls: { type: 'array' as const, description: '可选：关联的画布产物 URL 数组（画血缘箭头）' },
        sourceNodeIds: { type: 'array' as const, description: '可选：显式关联的画布节点 id 数组（与 sourceUrls 取并集，过滤不存在的 id）' },
        variants: { type: 'integer' as const, description: '可选：多版抽卡份数（D-06 拍板：**仅显式请求**，2–3；不进默认路径）。内部循环生成 N 版（caption 微扰：BPM 数字 ±3 / 编曲变体词），并列落画布，结果文本回显全部节点 id；**3 次调用 = 3 倍耗时与额度**。选定后用时间轴音频抽屉试听对比，其余变体作废' },
      },
      output: { schema: musicResultSchema, render: renderMusicResult },
      async execute(args, exec) {
        const a = args as { prompt: string; lyrics?: string; instrumental?: boolean; duration?: number; sourceUrls?: string[]; sourceNodeIds?: string[]; durationMargin?: number; filmDuration?: number; variants?: number }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        await assertApprovalAllowed(registry, projectId, 'music_generation', false)
        // CV-209：余量梯度 —— 当显式传了 `filmDuration` 但没传 `duration` 时，
        // 按 `filmDuration` 与（可选的）`durationMargin` 计算目标时长。
        let resolvedDuration = a.duration
        if (resolvedDuration === undefined && a.filmDuration !== undefined && a.filmDuration > 0) {
          // 默认 1.3（30% 余量）；显式 durationMargin 覆盖（1.2/1.3/1.5）
          const margin = a.durationMargin ?? 1.3
          resolvedDuration = Math.ceil(a.filmDuration * margin)
        }
        // 2026-12-24：纯器乐开关推导 —— 未显式传时按有无歌词；instrumental=true 时丢弃歌词（请求体统一 lyrics:""）。
        const hasLyrics = a.lyrics !== undefined && a.lyrics.trim() !== ''
        const instrumental = a.instrumental ?? !hasLyrics
        // D-06：多版抽卡——仅显式请求（variants 2–3），caption 微扰循环生成（实现在 host-tools-audio.ts）。
        const params = { captionPrompt: a.prompt, ...(hasLyrics && !instrumental ? { lyricsPrompt: a.lyrics } : {}), instrumental, ...(resolvedDuration !== undefined ? { duration: resolvedDuration } : {}), ...(Array.isArray(a.sourceUrls) && a.sourceUrls.length > 0 ? { sourceUrls: a.sourceUrls } : {}), ...(Array.isArray(a.sourceNodeIds) && a.sourceNodeIds.length > 0 ? { sourceNodeIds: a.sourceNodeIds } : {}) }
        return generateMusicWithVariants({ registry, signal: exec.signal, generate: generateMusic }, projectId, params, Math.min(3, Math.max(0, Math.round(a.variants ?? 1))), a.prompt)
      },
    }),
    // S5：节拍分析 / 卡点吸附两件工具在 host-tools-audio.ts（本文件函数跨度棘轮待拆，新工具外置）。
    ...defineAudioTools({ registry, resolveProjectId, assertApprovalAllowed }),
    // 真人音色模板发现（list_voice_templates）：与音频工具同批外置，主文件只留 spread。
    ...defineVoiceTools(),
    defineTool({
      name: 'tts_voiceover',
      description:
        '生成配音（**CV-271 占位升真**：Drama txt2speech / VoxCPM2）——把一段文本合成语音，音频节点自动落画布。'
        + '⚠️ **反判据（REQ-017）**：要画面里的角色开口说这句话（对白，要口型）→ **不要用本工具**，把 `<d>[语言]原话</d>` 写进视频提示词（h3-prompt-writing），角色原生说出口；本工具产的是独立配音音频（旁白/画外音/配音资产），进不了口型。'
        + '**这句话属于某一镜时必须传 `shotRefs`**（「分镜 N · 景别」标题 / 「分镜 N」镜号 / 节点 id）：配音按镜绑定后才会进该镜那一行（历程视图「一行一镜」的配音格、排在该镜视频之后）；不绑就只落「音频」节，用户会看到「这镜没有配音」。**只有整片通铺、不属于任何单镜的旁白才不传**——拿不准就传。'
        + '**instruct_prompt 声音设计**用自然语言写（语言 / 性别 / 年龄 / 语气 / 情感 / 语速 / 方言，支持 30 种语言 + 9 种中文方言，如「60岁女人笑着说，慢速，四川话」）；'
        + '⚠️ **调用前必须先 `skill(name="voiceover-writing")` 加载配音写作槽位 skill**（未加载会被宿主拒收）。'
        + '⚠️ **时长由文本长度决定，无时长参数**——要控时长只能增删文本或 `speed`（写稿可按「每秒约 4 字」保守估；`tts_narration` 的预算预检默认按 5 字/秒、有本项目实测语速时用实测）。'
        + '⛔ **超长稿不许改用本工具逐段合成**：`tts_narration` 的预算预检拒收后，换本工具一段段配 = 绕过预检，'
        + '本工具无预算检查，钱照花、超时长照样到最后才发现（真机 2026-12-04 白合 9 段）。先按拒收回执提速、删稿或加长目标时长。'
        + '**O-09：音色/语速的真实边界** —— 后端没有 `voiceId` 参数，音色（年龄/沙哑/气声）只能靠 instructPrompt 自然语言引导，超出音域时用 `speed`（变速不变调）与 `pitchSemitones`（变调不变速，负数更低沉）补，**不要为「60 岁沙哑」反复重试烧额度**：重试两次音色没变就说明这条路到顶了，改用 pitchSemitones:-3 + speed:0.9 这类确定性参数，或如实告知用户需要后处理。'
        + 'refaudio 传参考音频（`upload_image` 句柄 / `@ref[音频节点标题]` / 节点 id / `lib:<资产库音色id>` / `local:<项目内文件名>`）克隆其音色；**克隆已实测生效且稳定**。'
        + '⛔ **代码路线（web-native / mixed）多段旁白必须用 `tts_narration` 一次批量合成**（一镜一段 `shotRef`、全片统一一个 `speed`）：本工具逐段调用时各段可传不同 `speed`，会出现有的段落快、有的段落慢；换音色/单句补丁才用本工具，且**必须传 `shotRefs`**（同镜默认原地覆盖旧配音，代码路线合成后还会按实测 + 0.7s 尾长回写镜长）。'
        + '⚠️ **多段旁白必须同音色（音色锚流程）**：先合成第一句作锚（首句语气中性时零额外成本；首句是哭喊/耳语就单造一条中性锚卡，节点名「音色锚 · 角色」），后段每段传**同一个 refaudio** + 与锚**逐字相同**的 instructPrompt。'
        + '**只靠 instructPrompt 复用不足**——2026-10-26 实测同一串指令连发 3 次，基频极差 45.1%、时长极差 8.2%；不用 refaudio 就是每次抽一个新音色。详见技能 voiceover-writing §零。'
        + '产物 voxcpm_* 前缀 mp3，结果里的 duration 是 ffprobe 实测真值（后端响应里的 duration 是生成耗时，勿混）。'
        + '**改词/重配 = 重新调用本工具传新 text**：同镜（shotRefs 指向同一镜）已有一条活跃配音时默认**原地覆盖**该节点（节点 id/文件路径/血缘保留，不堆新卡）；**同镜同参数重复调用直接复用现有节点（0 额度）**。要强制换一版或改绑镜传 `replaces`；**无 shotRefs 的整片通铺配音**仍须传 `replaces` 才会覆盖（否则会新增一条）。节点重试按钮同样原地重放。'
        + '进成片：**单段**旁白传 `compose_video` 的 `bgmNodeId`（自动识别旁白轨、从 0 秒铺起）；**多句**旁白用 `compose_video` 的 `voiceOverNodeIds` 按顺序排布，或按镜分别生成后在时间轴拼装阶段落位。'
        + '\n\n' + DRAMA_SERIAL_HINT,
      parameters: {
        text: { type: 'string' as const, required: true, description: '要合成的文本（要念的话）。成品台词/旁白，不要写占位' },
        instructPrompt: { type: 'string' as const, description: '可选：声音设计指令（自然语言：语言/性别/年龄/语气/情感/语速/方言，如「30岁女性，温柔坚定，普通话，稍慢」）。缺省用后端默认音色' },
        speed: { type: 'number' as const, description: '可选（O-09）：语速倍率 0.5–2.0（0.8 = 放慢 20%）。宿主侧 ffmpeg 变速不变调（`atempo`），**不是**后端参数；与 instructPrompt 里的「稍慢」可叠加，但别用两次描述同一件事。缺省 1。**同片多段旁白必须统一语速**（逐段传不同 speed 会造成有的段落快有的段落慢），多段请用 `tts_narration` 的全局 speed' },
        pitchSemitones: { type: 'number' as const, description: '可选（O-09）：音高偏移半音 -12 ~ +12（负数 = 更低沉苍老，-3 约等于「低一档」）。宿主侧变调不变速；**音色本身（沙哑/气声）仍靠 instructPrompt 描述**，它只调基频。缺省 0' },
        refaudio: { type: 'string' as const, description: '可选：参考音频（**音色锚**）——`upload_image` 句柄 / `@ref[音频节点标题]` / 音频节点 id / `lib:<资产库音色id>` / `local:<项目内文件名>`；提供后克隆其音色。多段旁白每段都传同一个锚' },
        replaces: { type: 'string' as const, description: '可选：强制重配目标音频节点 id —— 仅接受活跃的 tts_voiceover 配音节点；原地重写该节点（保留位置，非镜血缘保留，分镜卡换成本次 shotRefs），不堆新卡。同镜重配默认自动覆盖、同参数直接复用，所以常规改词可不传；要强制换一版、改绑镜，或无 shotRefs 的通铺配音要替换旧条时才传' },
        sourceUrls: { type: 'array' as const, description: '可选：关联的画布产物 URL 数组（画血缘箭头）' },
        sourceNodeIds: { type: 'array' as const, description: '可选：显式关联的画布节点 id 数组（与 sourceUrls 取并集）' },
        shotRefs: { type: 'array' as const, description: '可选：**这句配音属于哪一镜**（镜号（「分镜 N」/ 裸数字 / sbRef 末段「S1-Sh1」）或节点 id；运镜名与标题前缀不再认）—— 来自分镜提交的工具结果。传了画布就把配音并进该镜（历程视图一行一镜里排在镜视频之后）；镜内旁白/台词/画外音都应传，整片通铺旁白才不传' },
      },
      output: { schema: speechResultSchema, render: renderSpeechResult },
      async execute(args, exec) {
        const a = args as { text: string; instructPrompt?: string; refaudio?: string; replaces?: string; speed?: number; pitchSemitones?: number; sourceUrls?: string[]; sourceNodeIds?: string[]; shotRefs?: unknown[] }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        await assertApprovalAllowed(registry, projectId, 'tts_voiceover', false)
        // 2026-12-26（W0 强化 P0-1/P0-2）：route 兜底 + 防绕道。
        // 代码路线 + 故事板已有旁白稿时，无 shotRefs 且无 replaces 的 tts_voiceover 一律拒收
        // （真机 da5f7832 被拒后 64 次逐段 tts_voiceover，96.5 分钟）。
        const route = resolveW0DurationRoute(specGateSnapshot(sessionKeyOf(exec)).route, registry.projectDir(projectId))
        if (resolveDurationPolicy(route).route === 'code'
          && !(Array.isArray(a.shotRefs) && a.shotRefs.length > 0)
          && a.replaces === undefined) {
          let hasStoryboardNarration = false
          try {
            const loaded = await loadStoryboard(registry, projectId)
            if (loaded.status === 'ok') {
              hasStoryboardNarration = loaded.document.sections['03_narration'].lines.some((line) => line.text.trim() !== '')
            }
          } catch { /* 读不到故事板时不拦 */ }
          const bypass = judgeVoiceoverBypass({ route: 'code', hasStoryboardNarration, shotRefCount: 0, hasReplaces: false })
          if (bypass.reject) throwError('CS-AGENT-FIX', { message: bypass.message ?? 'tts_voiceover 绕过 tts_narration：请改用 tts_narration 一次批量合成' })
        }
        const refaudio = a.refaudio !== undefined
          ? await resolveRefValue(registry, projectId, await normalizeAudioRefToken(registry, projectId, a.refaudio), library, 'audio')
          : undefined
        // D-08（2026-11-24）：配音**没有**绑镜入口是真缺陷 —— 图片/视频都有 shotRefs，
        // 唯独配音只能靠 sourceUrls / sourceNodeIds 自己拼，模型无从知道「这句属于哪一镜」
        // ⇒ 4 条旁白全部留在「音频」节，历程视图的镜行永远缺配音格。
        // 与出图/出片同一条通道：`resolveShotRefs` 把「分镜 2」这类写法解析成卡节点 id，
        // 交给 generateSpeech 并入 sourceIds（绑镜语义单列一支，见 SpeechParams.shotNodeIds）。
        // 解析失败直接抛（`CS-USER-ERR`）—— 静默丢绑镜会让缺陷以「查不出原因」的形态复现。
        const shotNodeIds = Array.isArray(a.shotRefs) && a.shotRefs.length > 0
          ? await resolveShotRefs(registry, projectId, a.shotRefs, { strict: true })
          : []
        const result = await generateSpeech(registry, projectId, {
          text: a.text,
          ...(a.instructPrompt !== undefined ? { instructPrompt: a.instructPrompt } : {}),
          ...(refaudio !== undefined ? { refaudio } : {}),
          ...(a.speed !== undefined ? { speed: a.speed } : {}),
          ...(a.pitchSemitones !== undefined ? { pitchSemitones: a.pitchSemitones } : {}),
          ...(a.replaces !== undefined ? { retryOf: a.replaces } : {}),
          ...(Array.isArray(a.sourceUrls) && a.sourceUrls.length > 0 ? { sourceUrls: a.sourceUrls } : {}),
          ...(Array.isArray(a.sourceNodeIds) && a.sourceNodeIds.length > 0 ? { sourceNodeIds: a.sourceNodeIds } : {}),
          ...(shotNodeIds.length > 0 ? { shotNodeIds } : {}),
        }, exec.signal)
        // 2026-12-25：代码路线上多段旁白主路径是 tts_narration（一次批量、全片统一语速）；
        // tts_voiceover 仅作换音色/单句补丁。带 shotRefs 时补上 audio-first 镜长回写，
        // 避免「voiceover 配完镜长不跟实测走」；未绑镜则明确提示会漏托盘与回写。
        const extraWarnings: string[] = []
        if (shotNodeIds.length > 0) {
          try {
            const strictDuration = await resolveDeliveryStrictDuration(registry, projectId)
            const policy = resolveDurationPolicy(route, undefined, strictDuration)
            if (policy.route === 'code') {
              const writeback = await applyNarrationDurationWriteback({
                registry,
                projectId,
                lineRefs: shotNodeIds.map(() => ''),
                lineCardIds: shotNodeIds,
                clips: shotNodeIds.map((_, index) => ({ duration: index === 0 ? result.duration : 0 })),
                policy,
                fps: 30,
              })
              extraWarnings.push(...writeback.notes, ...writeback.warnings)
            }
          } catch { /* 时长回写失败不影响已落盘的配音 */ }
        } else if (resolveDurationPolicy(route).route === 'code') {
          extraWarnings.push(
            '代码路线（web-native / mixed）旁白未带 shotRefs：不会并入分镜托盘、也不会回写镜长；'
            + '多段旁白请改用 tts_narration 一次批量合成（全片统一语速），单句补配请传 shotRefs。',
          )
        }
        // 修订号只供内部旁白缓存锚/校验用，不进对外工具输出 schema。
        const { generationId: _revision, ...publicResult } = result
        return extraWarnings.length > 0
          ? { ...publicResult, warnings: [...(result.warnings ?? []), ...extraWarnings] }
          : publicResult
      },
    }),
    defineTool({
      name: 'tts_narration',
      description:
        '⚠️ **调用前必须先 `skill(name="voiceover-writing")` 加载配音写作槽位 skill**（未加载会被宿主拒收）。**多段旁白一条命令搞定**：给一串台词，本工具串行合成 → 用 ffprobe 真值算出每段的绝对帧号 → 直接回一个可抄进 manifest 的 `audio.voiceOver[]`。'
        + '凡是「旁白分好几段、要按时序铺进时间轴」都用本工具，**不要再手工一段段调 tts_voiceover 再自己算帧号**（手算累加 + 秒帧换算是本项目最高频的错位来源，且只有整片渲完才发现）。'
        + '**音色锚（本工具的核心）**：`voice.refaudio` 给参考音（`lib:<音色id>` / `@ref[音频节点标题]` / 节点 id / `upload_image` 句柄）⇒ 每段都克隆它；**不给就自动拿第一段当锚**（先合成第一段，再把它的句柄喂给后面所有段，零额外合成）。'
        + '⚠️ **别只靠 instructPrompt 求一致**：2026-10-26 实测同一串指令连发 3 次，基频极差 45.1%、时长极差 8.2%——不传参考音就是每段抽一个新音色。'
        + '⚠️ `fps` 必须与成片 `manifest.meta.fps` **完全一致**（24/25/30/60），否则整条旁白按比例错位。'
        + '返回值里 `voiceOver` 的 `src` 已经是同源 URL，**禁止改成 @ref / 节点 id**（manifest 的 `validateAssetRefField` 只认同源 URL）。'
        + '⚠️ **不是事务**：第 k 段失败时前 k-1 段已落卡、额度已花（回滚不退），报错里会给出已完成节点，**不要整批重跑**，用剩下的文本再调一次（锚传已完成的第一段）。'
        + '**一镜一段绑镜（镜内旁白必做）**：`lines[k].shotRef` 写这一段属于哪一镜，**同一 `shotRef` 只能出现一次**（同一批里重复会被**合成前整批拒收、0 额度**）——同镜多句合并成一条 `text`（句号连接），不要一句一条：`web_render_timeline.narrations` 同一镜只能一段，一句一条会在分镜托盘堆一堆废音频、镜长被反复回写（真机 session-603d7fe5 把 23 句返工成 8 段、多花约 14 分钟）。不写 ⇒ 这段音频的血缘为空 ⇒ 判不到镜，历程视图「一行一镜」里看不到它，全堆进「音频」节。整批 ref 会在**任何一段合成之前**统一校验，写错镜号直接报错、不花钱。'
        + '时长仍由文本决定（没有「拉伸/压缩时长」的参数）；预算预检的估算语速**优先用本项目已合成配音的实测值**，没有实测样本时按每秒约 5 字估，传了 `speed` 会按倍率折算。'
        + '给了 `maxSeconds`（或本片已有交付目标时长）时会**在合成前**先估一遍：估算超出目标 15% 以内放行并带警告，超过就直接拒收并告诉你能放多少字 —— 一段都不合成、额度不花。'
        + '**拆成多次调用不放宽预算**（各次合计仍受同一上限约束；写了 `shotRef` 的段，同一镜以最新一次计）。'
        + '同一批文本+音色+镜位重复调用会命中缓存：未变更段直接复用画布上原来的音频节点，只重合成真正改动的段，帧号仍按真值重排。'
        + '**同镜改稿重跑即可原地替换**：同一 `shotRef` 的段落重跑时会自动原地覆盖该镜现有配音节点（节点 id/文件路径不变、不堆新卡；同参走缓存直接复用 0 额度）；改稿后索引锚变了的后段会正确重合成。无需先调 tts_voiceover 的 replaces。'
        + '**逐镜窗口预检（CV-526 / audio-first 2026-12-17）**：写了 `shotRef` 的段会按所属镜时长逐句判（代码路线 5 字/秒、生成路线 4.5 字/秒，优先用本项目实测语速）：生成路线任一句估算超过镜窗口 15% 会在合成前**整批拒收（0 额度）**；代码路线 audio-first **不按镜窗口拦截**，合成后按实测时长 + 尾长（0.7s）**无条件回写故事板镜长与镜页 `data-shot-seconds`**（只对过短/超 20s 告警）——所以代码路线请先把 §03 旁白定稿（知识型讲清机制；网站/品牌/社媒等短句体裁不必补字），再调本工具出音频，镜长会自己跟上。'
        + '**全片统一语速（一次定稿）**：`speed` 是全片级参数 —— 一次批量合成、统一一个 `speed`，**禁止逐段调速或为追旧目标时长反复重配**（各段语速不同会让观众感到有的段落快、有的段落慢；audio-first 下总目标会随实测自动同步，实测超出旧目标属正常，无需重配）。确实要个别段调整时改写该段文本，而不是改 `speed`。'
        + '**先定稿再合成（省钱省轮次）**：本工具会真合成、花额度；调用前按总时长预算预检语速（本项目实测字/秒，无样本约 5 字/秒）把旁白一次定稿。预检拒收是 0 额度，按回执「最多约 N 字」改定稿再一次过；**不要先合短稿再扩写重配**（真机 session-3db418cc 先合 52 字、再扩 95 字被拒、再缩回 73 字重配，多花 95 秒 + 一轮往返）。'
        + '**故事板阶段试音（2026-12-26）**：`audition: true` 只合成 1 句代表台词（lines 必须 1 段；可传 maxSeconds 当目标时长）→ 返回实测时长 / 等效字每秒 / 建议 speed，不绑镜、不回写镜长、不改 §03、不走预算台账；确认音色与语速后再一次批量合成全片（镜长仍以 W0 实测 + 0.7s 尾自动回写）。'
        + '**本地兜底（PR0 2026-12-17）**：远端语音合成失败（网络/生成/归档类，如 CS-GEN-210）时宿主会自动切本地 TTS（本地 edge 服务优先、macOS say 兜底），产物照常落盘并标 `localTts`，回执给明确警告；**不要用 bash 自己调 TTS 服务绕过本工具**（会丢绑镜/回写/缓存）。'
        + '另：要画面里的角色**开口说话（对口型）**不要用 TTS，写 `<d>[语言]原话</d>` 给视频模型。写法见技能 voiceover-writing。'
        + '**返回结构（契约，免查源码）**：`{ clips: [{ index, nodeId, url, duration, startFrame, endFrame, text }], voiceOver: [{ src, startFrame }], totalFrames, anchorNodeId, warnings, … }` —— **没有 `path` 字段**。'
        + '每段音频的本地绝对路径 = `<项目目录>/assets/<clips[i].nodeId>.mp3`（`nodeId` 即回执表格「节点」列 = 画布音频节点 id）；'
        + '`web_render_timeline` 的 `narrations[].path` 就填这个绝对路径、`shotId` 填该段 `shotRef`（或该段所属镜 id）。'
        + '\n\n' + DRAMA_SERIAL_HINT,
      parameters: {
        lines: {
          type: 'array' as const,
          required: true,
          items: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              text: { type: 'string' as const, required: true, description: '这一段的台词（要念的话）。不能为空串' },
              gapSeconds: { type: 'number' as const, description: `可选：这一段**之前**的间隔（秒），覆盖全局 gapSeconds。负数 = 与上一段重叠。缺省 ${DEFAULT_VOICE_GAP_SECONDS}` },
              instructPrompt: { type: 'string' as const, description: '可选：这一段单独的声音设计（**一般不要写**——逐段改写会让音色漂移；只在「这一句是耳语」这类真需要时用）' },
              shotRef: { type: 'string' as const, description: '可选：**这一段旁白属于哪一镜**（「分镜 N · 景别」标题、「分镜 N」镜号、sbRef 里的镜号「S1-Sh1」，或卡节点 id）—— 来自分镜提交的工具结果。**镜内旁白/独白/画外音必须按镜写：一镜一段，同一 shotRef 只能出现一次（同镜多句合并成一条 text，句号连接）**，这段才会并进该镜（历程视图一行一镜里排在镜视频之后），也才会做逐镜窗口时长预检与实测镜长回写（代码路线 audio-first：合成后镜长 = 实测 + 0.7s 自动回写；生成路线：超窗 15% 合成前拒收）' },
            },
          },
          description: `按顺序要念的段（1–${MAX_NARRATION_LINES} 段）。每段一个对象；顺序即时间顺序。**拆段单位是「镜」不是「句」**：一镜一段（同镜多句合并成一条 text，句号连接），同一 shotRef 只出现一次；只有整片通铺、不绑镜的旁白才按语义断句（不要把一段话切成词组）`,
        },
        voice: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            instructPrompt: { type: 'string' as const, description: '整条旁白的声音设计（七维：语言/性别/年龄/语气/情感/语速/方言，如「32岁女性，压低声音，克制紧绷，普通话，中速」）。**全片写一份**，逐段复用' },
            refaudio: { type: 'string' as const, description: '音色锚：`lib:<音色id>` / `@ref[音频节点标题]` / 音频节点 id / upload_image 句柄。给 ⇒ 每段克隆它；不给 ⇒ 自动拿第一段当锚' },
          },
          description: '整条旁白的音色设定（锚在这里）。音色一致靠 refaudio，不靠逐字复用 instructPrompt',
        },
        fps: { type: 'integer' as const, required: true, enum: VOICE_FPS, description: '成片帧率（24/25/30/60）。必须与成片时间轴/合成工具的 fps 相同——帧号只在同 fps 下成立' },
        startFrame: { type: 'integer' as const, description: '可选：第一段的起始帧（旁白不从头开始时用，如 `round(3.5 × fps)`）。缺省 0' },
        gapSeconds: { type: 'number' as const, description: `可选：全局段间隔（秒）。缺省 ${DEFAULT_VOICE_GAP_SECONDS}（≈一句换气的停顿）` },
        speed: { type: 'number' as const, description: '可选：全片统一语速倍率 0.5–2.0（宿主 ffmpeg 变速不变调，非后端参数）。缺省 1；**全片只定一次**，不要逐段重配调速（各段语速不同会出现有的段落快有的段落慢）。预算预检的估算按它折算（1.2 倍速 ⇒ 同样的字只占 1/1.2 的时间）' },
        pitchSemitones: { type: 'number' as const, description: '可选：全片音高偏移半音 -12 ~ +12（负数 = 更低沉；只调基频，沙哑/气声仍靠 instructPrompt）' },
        maxSeconds: {
          type: 'number' as const,
          description: '可选：目标时长上限（秒）——**合成前**预检用。超了直接拒收并给「删到多少字 / 拆几段」，'
            + '一段都不会合成（额度不花）。缺省取本片的交付目标时长；两者都有时取更严的一个。'
            + '它不是「拉伸/压缩时长」的参数，真实时长仍由文本决定',
        },
        audition: {
          type: 'boolean' as const,
          description: '可选：试音模式（故事板阶段用）—— 只合成 1 句代表台词（lines 必须 1 段），不绑镜、不回写镜长、不改 §03、不走预算/拆批台账；回执给实测时长与等效字/秒（传 maxSeconds 时还给建议 speed）。用于 W0 批量合成前定音色/语速，避免全片重配。',
        },
      },
      output: { schema: narrationResultSchema, render: renderNarrationResult },
      async execute(args, exec) {
        const a = args as {
          lines: { text: string; gapSeconds?: number; instructPrompt?: string; shotRef?: string }[]
          voice?: { instructPrompt?: string; refaudio?: string }
          fps: number
          startFrame?: number
          gapSeconds?: number
          speed?: number
          pitchSemitones?: number
          maxSeconds?: number
          audition?: boolean
        }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        await assertApprovalAllowed(registry, projectId, 'tts_narration', false)
        // D-08 逐句绑镜（2026-11-24）：整批**先解析完再合成**。
        // ① 一次 `readCanvas` 解掉所有 ref（N 段旁白不该读 N 次画布）；
        // ② 第 k 段镜号写错时，必须在这一批花钱之前报错 —— 否则前 k-1 段已落卡、
        //    额度已花，报错只能让人拿着剩下的文本重跑（narration 不是事务）。
        // 只收集非空 ref；全都空（整片通铺旁白）时一次盘都不读。
        const lineShotRefs = a.lines.map(line => (typeof line.shotRef === 'string' ? line.shotRef.trim() : ''))
        const shotRefMap = lineShotRefs.some(ref => ref !== '')
          ? await resolveShotRefMap(registry, projectId, lineShotRefs.filter(ref => ref !== ''))
          : new Map<string, string>()
        // 2026-12-24（D5）：同一批里多条旁白解析到同一张分镜卡 ⇒ 合成前整批拒收（0 额度）。
        // 文案早就写「同一 shotRef 只能出现一次」，但代码层不去重、不拒收；现在与
        // web_render_timeline.narrations 的「同一镜只能一段」同口径，提前在这里拦下。
        const shotRefOccurrences = new Map<string, number[]>()
        lineShotRefs.forEach((ref, index) => {
          if (ref === '') return
          const cardId = shotRefMap.get(ref)
          if (cardId === undefined) return
          const list = shotRefOccurrences.get(cardId) ?? []
          list.push(index)
          shotRefOccurrences.set(cardId, list)
        })
        const duplicatedShotRefs = [...shotRefOccurrences.entries()].filter(([, indexes]) => indexes.length > 1)
        if (duplicatedShotRefs.length > 0) {
          const detail = duplicatedShotRefs.map(([cardId, indexes]) => {
            const firstRef = lineShotRefs[indexes[0] ?? 0] ?? cardId
            const lineNos = indexes.map((index) => index + 1).join('、')
            return `「${firstRef}」出现在第 ${lineNos} 段（同一张分镜卡 ${cardId}）`
          }).join('；')
          throwError('CS-AGENT-FIX', {
            message: `同一批旁白里同一镜出现多次：${detail}。一镜一段——同镜多句请合并成一条 text（句号连接），或拆成两次调用；本批未合成任何一段（0 额度）。`,
          })
        }
        // 锚只解析一次：N 段共用同一个后端句柄（每段各解析一次会重复 promote，白等网络）。
        // D7：同时算稳定身份（node:<id>@<rev> / lib:<id> / 句柄）供缓存 key 用，消掉换写法 miss。
        const rawRef = a.voice?.refaudio
        let refaudio: string | undefined
        let refaudioIdentity: string | undefined
        if (rawRef !== undefined && rawRef.trim() !== '') {
          const refToken = await normalizeAudioRefToken(registry, projectId, rawRef)
          const resolvedRef = await resolveRefEntryValue(registry, projectId, refToken, library, 'audio')
          refaudio = resolvedRef.value
          try {
            const refNodes = (await registry.readCanvas(projectId)).nodes
            refaudioIdentity = refaudioIdentityOfResolution(resolvedRef, refNodes)
          } catch {
            refaudioIdentity = resolvedRef.sourceRef ?? resolvedRef.value
          }
        }
        const instruct = a.voice?.instructPrompt
        // CV-500 B2-2：目标时长上限 = min(交付目标时长, 显式 maxSeconds)。
        // 取更严的那个而不是让显式参数覆盖项目目标 —— 否则「传个大数」就能绕过预检，
        // 而超时长的旁白最终仍会在混音阶段被拒（那时额度已经花了）。
        const deliveryTargetRaw = await resolveDeliveryTargetDuration(registry, projectId).catch(() => null)
        const deliveryTarget = deliveryTargetRaw === null || !(deliveryTargetRaw > 0) ? undefined : deliveryTargetRaw
        const explicitMax = typeof a.maxSeconds === 'number' && Number.isFinite(a.maxSeconds) && a.maxSeconds > 0
          ? a.maxSeconds
          : undefined
        const maxSeconds = deliveryTarget === undefined
          ? explicitMax
          : explicitMax === undefined ? deliveryTarget : Math.min(deliveryTarget, explicitMax)
        // CV-502 · E：缓存只存「文本 + 音色 + 镜位」对应的真值句柄，产物仍是画布节点。
        // 命中时先查画布：节点被删/退休/被取代 ⇒ 当 miss 重合成，绝不把幽灵节点交给配音轨。
        const projectDir = registry.projectDir(projectId)
        // CV-526：逐镜窗口预检（合成前 0 额度）与代码路线实测回写都按意图卡路线取策略。
        // 2026-12-22：故事板 meta.strictDuration === true 时退回旧 planned 口径（按稿控时长）。
        // 2026-12-26（W0 强化 P0-1）：意图卡未声明 route 时，项目已有 web-native 镜页目录按代码路线处理
        // （否则会退回 canvas → planned 硬拒，逼模型绕道 tts_voiceover）。
        const durationRoute = resolveW0DurationRoute(specGateSnapshot(sessionKeyOf(exec)).route, projectDir) ?? 'canvas'
        let sbShots: readonly { id: string; duration: number; narrationRef?: string }[] = []
        let strictDuration = false
        try {
          const loaded = await loadStoryboard(registry, projectId)
          if (loaded.status === 'ok') {
            sbShots = loaded.document.sections['04_storyboard'].scenes.flatMap((scene) => scene.shots)
            strictDuration = loaded.document.meta.strictDuration === true
          }
        } catch { /* 无故事板时跳过逐镜窗口预检（总时长预算仍生效） */ }
        const durationPolicy = resolveDurationPolicy(durationRoute, undefined, strictDuration)
        const sbShotById = new Map(sbShots.map((shot) => [shot.id, shot]))
        const cardToShot = new Map<string, string>()
        if (shotRefMap.size > 0) {
          try {
            const canvas = await registry.readCanvas(projectId)
            for (const node of canvas.nodes ?? []) {
              const shotId = shotIdOfSbRef(node.sbRef)
              if (shotId !== undefined) cardToShot.set(node.id, shotId)
            }
          } catch { /* 画布读不到时退回 shotRef 直接写镜 id 的匹配 */ }
        }
        const lineShotIds = lineShotRefs.map((ref) => {
          if (ref === '') return undefined
          const cardId = shotRefMap.get(ref)
          if (cardId !== undefined) {
            const viaCard = cardToShot.get(cardId)
            if (viaCard !== undefined && sbShotById.has(viaCard)) return viaCard
          }
          if (sbShotById.has(ref)) return ref
          const lower = ref.toLowerCase()
          return sbShots.find((shot) => shot.id.toLowerCase() === lower)?.id
        })
        // 2026-12-26（W0 强化）：旁白合成依赖抽成一份，试音（audition）与批量合成共用。
        const narrationDeps: NarrationDeps = {
          synthesize: (params) => generateSpeech(registry, projectId, params, exec.signal),
          resolveHandle: (nodeId) => anchorHandleOf(registry, projectId, nodeId, exec.signal),
          // CV-502 · S5：估算语速优先用本项目已合成配音的实测值（画布节点反推），没有样本回落默认值。
          measureCharsPerSecond: () => readMeasuredNarrationCps(registry, projectId),
          cacheGet: async (key) => {
            const cached = await readNarrationCache(projectDir, key)
            if (cached === undefined) return undefined
            // D7：不仅看节点是否活跃，还要核对修订号 / URL / 文本 —— 原地覆盖后旧条目必 miss。
            const nodes = (await registry.readCanvas(projectId)).nodes
            const node = nodes.find((entry) => entry.id === cached.nodeId)
            return speechCacheEntryMatchesNode(cached, node) ? cached : undefined
          },
          cacheSet: (key, entry) => writeNarrationCache(projectDir, key, entry, { now: () => Date.now() }),
        }
        // 2026-12-26（W0 强化）：故事板阶段试音 —— 只合成 1 句代表台词，不绑镜、不回写镜长、
        // 不改 §03、不走预算/拆批台账；返回实测时长与等效字/秒（供定音色 / speed 档 / 校准估算）。
        if (a.audition === true) {
          if (a.lines.length !== 1) {
            throwError('CS-AGENT-FIX', {
              message: `试音（audition:true）只合成 1 句代表台词（收到 ${String(a.lines.length)} 段）—— 建议用首镜或最长镜的台词；确认音色/语速后再用 tts_narration 批量合成全片。`,
            })
          }
          const line = a.lines[0]!
          const audition = await generateNarration(narrationDeps, {
            lines: [{
              text: line.text,
              ...(line.instructPrompt !== undefined ? { instructPrompt: line.instructPrompt } : {}),
            }],
            ...(instruct !== undefined || refaudio !== undefined
              ? {
                voice: {
                  ...(instruct !== undefined && instruct.trim() !== '' ? { instructPrompt: instruct } : {}),
                  ...(refaudio !== undefined ? { refaudio } : {}),
                  ...(refaudioIdentity !== undefined ? { refaudioIdentity } : {}),
                },
              }
              : {}),
            fps: a.fps as VoiceFps,
            ...(a.speed !== undefined ? { speed: a.speed } : {}),
            ...(a.pitchSemitones !== undefined ? { pitchSemitones: a.pitchSemitones } : {}),
            audioFirst: true,
          })
          const report = auditionReport({
            text: line.text,
            durationSec: audition.clips[0]?.duration ?? 0,
            ...(typeof a.maxSeconds === 'number' && a.maxSeconds > 0 ? { targetSec: a.maxSeconds } : {}),
          })
          audition.warnings.push(
            ...report.lines,
            `试音节点：\`${audition.anchorNodeId}\`（画布可试听；可直接作 W0 的 voice.refaudio 锚）。`
            + '试音不写回镜长、不改故事板；确认后请用 tts_narration 一次批量合成全片。',
          )
          return audition
        }
        const windowCheck = judgeNarrationWindows({
          lines: a.lines.map((line, index) => {
            const shotId = lineShotIds[index]
            const shot = shotId === undefined ? undefined : sbShotById.get(shotId)
            return {
              text: line.text,
              ...(shot === undefined ? {} : { windowSec: shot.duration, shotId: shot.id }),
            }
          }),
          policy: durationPolicy,
          ...(a.speed === undefined ? {} : { speed: a.speed }),
        })
        if (windowCheck.rejectMessage !== null) {
          throwError('CS-AGENT-FIX', { message: windowCheck.rejectMessage })
        }
        const narration = await generateNarration(narrationDeps, {
          lines: a.lines.map((line, index) => {
            const shotCardId = shotRefMap.get(lineShotRefs[index] ?? '')
            return {
              text: line.text,
              ...(line.gapSeconds !== undefined ? { gapSeconds: line.gapSeconds } : {}),
              ...(line.instructPrompt !== undefined ? { instructPrompt: line.instructPrompt } : {}),
              // 逐段各绑自己那一镜（不共用），未写 shotRef 的段落保持无血缘（整片通铺旁白）。
              ...(shotCardId !== undefined ? { shotNodeIds: [shotCardId] } : {}),
            }
          }),
          ...(instruct !== undefined || refaudio !== undefined
            ? {
              voice: {
                ...(instruct !== undefined && instruct.trim() !== '' ? { instructPrompt: instruct } : {}),
                ...(refaudio !== undefined ? { refaudio } : {}),
                ...(refaudioIdentity !== undefined ? { refaudioIdentity } : {}),
              },
            }
            : {}),
          fps: a.fps as VoiceFps,
          ...(a.startFrame !== undefined ? { startFrame: a.startFrame } : {}),
          ...(a.gapSeconds !== undefined ? { gapSeconds: a.gapSeconds } : {}),
          ...(a.speed !== undefined ? { speed: a.speed } : {}),
          ...(a.pitchSemitones !== undefined ? { pitchSemitones: a.pitchSemitones } : {}),
          ...(maxSeconds === undefined ? {} : { maxSeconds, budgetKey: projectId }),
          // 2026-12-22：代码路线 audio-first 下预算估算超出只给中性 ℹ 回执、不拒收；
          // 生成路线 / strictDuration / AUDIO_FIRST=0 退回 planned 口径（保留预检拒收）。
          audioFirst: durationPolicy.durationAuthority === 'audio',
        })
        if (windowCheck.warnings.length > 0) narration.warnings.push(...windowCheck.warnings)
        // 2026-12-17：配音稿与故事板 §03 文本对齐（模型常在配音阶段重写更长稿；落地后 §03 没法用 patch 改）。
        const textWriteback = await applyNarrationTextWriteback({
          registry,
          projectId,
          lines: a.lines.map((line, index) => ({ text: line.text, shotRef: lineShotRefs[index] ?? '' })),
        })
        narration.warnings.push(...textWriteback.notes, ...textWriteback.warnings)
        // CV-526：代码路线按 TTS ffprobe 实测回写镜长（audio-first：实测 + 尾长无条件写回；
        // 开关关闭时退回 ±15% 且 ≤20s 才写回。故事板 + web-native 镜页声明）。
        if (durationPolicy.route === 'code' && lineShotIds.some((shotId) => shotId !== undefined)) {
          const writeback = await applyNarrationDurationWriteback({
            registry,
            projectId,
            lineRefs: lineShotRefs,
            lineCardIds: lineShotRefs.map((ref) => shotRefMap.get(ref)),
            clips: narration.clips,
            policy: durationPolicy,
            fps: a.fps,
          })
          narration.warnings.push(...writeback.notes, ...writeback.warnings)
        }
        return narration
      },
    }),
    defineTool({
      name: 'list_library_assets',
      description:
        '**列全局资产库**（跨项目的角色 / 场景 / 物件 / 群像 / **音色**），返回可直接使用的引用句柄 `lib:<id>`。'
        + '用途：① 用户说「用我库里那个音色 / 上次那个女主」→ 先查再引用，**不要编 id**；② 复用音色的唯一正路（多段旁白要同音色时，把音色入库一次，之后每次 `refaudio: "lib:<id>"`）；'
        + '③ 查重——入库前先看有没有同名条目（`add_to_library` 重名会直接报错）。'
        + '`category` 过滤：character / scene / prop / group / voice（音色）。`q` 模糊搜名称/别名/标签/描述。'
        + '返回的 `refHandle` 直接填进 `refaudio` / 参考图参数；**不要用名称当引用**（名称是自然语言匹配用的，不是句柄）。',
      parameters: {
        category: { type: 'string' as const, enum: LIB_CATEGORIES, description: '可选：按分类过滤。要音色就传 voice' },
        q: { type: 'string' as const, description: '可选：模糊搜索（名称 / 别名 / 标签 / 描述，大小写不敏感）' },
        limit: { type: 'integer' as const, description: '可选：最多返回几条（1–100，缺省 30）。命中被截断时返回 truncated=true' },
      },
      output: { schema: libraryListSchema, render: renderLibraryList },
      async execute(args) {
        const a = args as { category?: string; q?: string; limit?: number }
        const rawLimit = typeof a.limit === 'number' && Number.isFinite(a.limit) ? Math.round(a.limit) : 30
        const limit = Math.min(100, Math.max(1, rawLimit))
        const filtered = await library.list({
          ...(a.category !== undefined ? { category: a.category as (typeof LIB_CATEGORIES)[number] } : {}),
          ...(a.q !== undefined && a.q.trim() !== '' ? { q: a.q.trim() } : {}),
        })
        const page = filtered.slice(0, limit)
        return {
          total: filtered.length,
          truncated: filtered.length > page.length,
          assets: page.map((asset) => ({
            id: asset.id,
            category: asset.category,
            categoryLabel: LIB_CATEGORY_LABELS[asset.category],
            name: asset.name,
            description: asset.description,
            tags: [...asset.tags],
            mediaCount: asset.media.length,
            hasAudio: asset.media.some((media) => media.kind === 'audio'),
            refHandle: `lib:${asset.id}`,
          })),
        }
      },
    }),
    defineTool({
      name: 'add_to_library',
      description:
        '**把画布上已有的节点存入全局资产库**（跨项目复用）。'
        + '最常用的两种：① `category="voice"` + 一个音频节点 ⇒ 存成**音色**，之后任何项目都能 `refaudio: "lib:<id>"` 复现同一音色（多段旁白音色一致的推荐做法：先造一条中性锚卡，入库，全片引用）；② 角色/场景/物件 ⇒ 存参考图，之后跨项目直接引用。'
        + '入参只要「节点 id + 分类 + 名称」——媒体由 Host 从项目 assets 拷入库（视频节点不支持入库，视频走画布引用 / 抽帧）。'
        + '⚠️ 名称全局唯一（大小写不敏感），重名会报错；入库前可先 `list_library_assets` 查一下。'
        + '⚠️ 入库是**快照**：之后画布上改那个节点不会同步回库，要更新就重新入库（新名称或先删旧条目）。',
      parameters: {
        nodeId: { type: 'string' as const, required: true, description: '要入库的画布节点 id（音频 / 图片节点；视频不支持）' },
        category: { type: 'string' as const, required: true, enum: LIB_CATEGORIES, description: '分类：character 角色 / scene 场景 / prop 物件 / group 群像 / voice 音色' },
        name: { type: 'string' as const, required: true, description: '库内名称（≤80 字符，全局唯一）。建议写成可自然语言指代的名字，如「音色锚 · 女主」「女主 · 林夏」' },
        description: { type: 'string' as const, description: '可选：描述（音色建议写清年龄/语气/方言，以后自己或用户都能看懂该用在哪）' },
        tags: { type: 'array' as const, items: { type: 'string' as const }, description: '可选：标签（便于 q 搜索，如 ["女主","低沉"]）' },
        aliases: { type: 'array' as const, items: { type: 'string' as const }, description: '可选：别名 / 外号（自然语言匹配与 @ 菜单过滤都算上）' },
      },
      output: { schema: libraryAddSchema, render: renderLibraryCreated },
      async execute(args, exec) {
        const a = args as { nodeId: string; category: string; name: string; description?: string; tags?: string[]; aliases?: string[] }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        // 视频节点在 `collectNodeMediaSources` 里统一拒绝（单点，路由与工具共用同一判据）。
        const { node, sources } = await collectNodeMediaSources(registry, projectId, a.nodeId)
        const asset = await library.create({
          category: a.category as (typeof LIB_CATEGORIES)[number],
          name: a.name,
          ...(a.description !== undefined ? { description: a.description } : {}),
          ...(Array.isArray(a.tags) ? { tags: a.tags } : {}),
          ...(Array.isArray(a.aliases) ? { aliases: a.aliases } : {}),
          sourceProjectId: projectId,
          anchors: [{ projectId, nodeId: node.id }],
          media: sources,
        })
        const hasAudio = asset.media.some((media) => media.kind === 'audio')
        const note = asset.category === 'voice'
          ? hasAudio
            ? `以后合成时传 \`refaudio: "lib:${asset.id}"\`（tts_voiceover / tts_narration 的 voice.refaudio），即可复现这个音色。`
            : '⚠️ 这条音色没有音频媒体（节点无 url）——当 refaudio 用会失败，请换一个有音频的节点重新入库。'
          : `以后在任何项目里用 \`lib:${asset.id}\`（参考图参数或 @ref[lib:${asset.id}]）引用它。`
        return {
          id: asset.id,
          name: asset.name,
          category: asset.category,
          categoryLabel: LIB_CATEGORY_LABELS[asset.category],
          mediaCount: asset.media.length,
          refHandle: `lib:${asset.id}`,
          note,
        }
      },
    }),
    defineTool({
      name: 'cut_audio',
      description:
        '裁切音频片段（**Host 侧本地 ffmpeg，不调后端、不占后端单任务、秒级完成**）。'
        + '把一段音频从 start 裁到 end，产物写成**新的音频节点**落到画布（血缘指向源节点），可直接作 compose_video 的 bgmNodeId 混音，或用 @ref[新节点标题] 作 video_generate / video_composite 的参考音频（audioRefs 合计 ≤15s —— 音乐超长时正是先用本工具裁短）。'
        + '⚠️ **用户说「把这首音乐裁一下 / 只要 12 到 20 秒 / 这段 BGM 太长了 / 只留副歌那 15 秒」时用本工具**，不要试图自己拼 ffmpeg 命令、也不要去找 ffmpeg 在哪 —— 路径与调用都封装在这里。'
        + 'audio 传画布音频节点（或带音轨的视频节点）的 **id 本身**（不要加 `.mp3` / `local:` / `assets/` 前缀）、@ref[显示名]，或项目本地资产文件名（如 `<nodeId>.mp3`）；start/end 单位秒，区间左闭右开（0 ≤ start < end）。'
        + '源文件总长可探测时：start 越界直接报错并给出可用区间；end 超长**自动截到末尾**并在 warnings 里说明（不打断调用）。'
        + '重复裁切互不影响：每次都落一张新卡，源节点保留。',
      parameters: {
        audio: { type: 'string' as const, required: true, description: '要裁的素材：画布音频节点 id 本身（首选；裸 id 直接传，不要加 .mp3 / local: / assets/ 前缀）、@ref[显示名]（含视频节点 = 抽它的音轨），或项目本地资产文件名（如 <nodeId>.mp3）' },
        start: { type: 'number' as const, required: true, description: '起点（秒，含）' },
        end: { type: 'number' as const, required: true, description: '终点（秒，不含）。超过源文件总长时自动截到末尾并给出 warnings' },
      },
      output: { schema: cutAudioResultSchema, render: renderCutAudioResult },
      async execute(args, exec) {
        const a = args as { audio: string; start: number; end: number }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const doc = await registry.readCanvas(projectId)
        const { file, source } = await resolveCutAudioSource(doc.nodes, projectId, a.audio, library, registry)
        // 不接审批门（与写入类工具同列）：本工具不调后端、不产生生成产物，只是把
        // 已存在的本地文件切一段 —— 审阅期拦它没有意义，还会逼模型绕路。
        const result = await cutAudioSegment(registry, projectId, { file, start: a.start, end: a.end }, exec.signal)
        const sourceIds = source !== undefined ? [source.id] : []
        const placement = deriveNodePlacement(doc.nodes, sourceIds, AUDIO_NODE_WIDTH, AUDIO_NODE_HEIGHT)
        const node: StudioCanvasNode = {
          id: newAssetId(),
          kind: 'audio',
          url: result.url,
          x: placement.x,
          y: placement.y,
          width: AUDIO_NODE_WIDTH,
          height: AUDIO_NODE_HEIGHT,
          createdAt: Date.now(),
          title: `${source?.title ?? '音频'} · 裁剪 ${cutSecondsLabel(result.start)}–${cutSecondsLabel(result.end)}s`,
          duration: result.duration,
          toolName: 'cut_audio',
          origin: 'agent',
          sourceIds,
        }
        await registry.appendCanvasNode(projectId, node)
        const payload: CutAudioToolResult = {
          url: result.url,
          nodeId: node.id,
          duration: result.duration,
          start: result.start,
          end: result.end,
          ...(result.warnings !== undefined && result.warnings.length > 0 ? { warnings: [...result.warnings] } : {}),
        }
        return payload
      },
    }),
    defineTool({
      name: 'compose_video',
      description:
        '把画布上已有的视频片段拼接成最终成片（Host 侧 ffmpeg concat，可选混 BGM 或旁白）。这是「成片合成」步骤——严禁再用 video_generate / video_composite 从图片关键帧重新生成视频。clipIds 缺省取时间轴上全部视频片段（按生成顺序）；**只给 1 个片段也合法**（= 一镜整出，此时保留该镜原生环境声）；bgmNodeId 指定混入的音频/视频节点（**既可以是 BGM，也可以是 tts_voiceover 的旁白**——按节点来源自动区分，旁白走满音量、无淡入淡出、允许短于成片）；scriptId 指定 write_script 写的「文案」节点，成片详情里展示广告词/对白/字幕。**成片画幅与分辨率按项目创建页锁定的输出规格（画幅 + 清晰度；缺省 1080P）出片**，各片段统一缩放到该尺寸。成片会作为 video-composite 节点落到画布（血缘指向各源片段）。返回成片 url / 真实时长 / 分辨率 / 音轨构成。'
        + '\n\n⚠️ 本工具**只做已有片段的顺序拼接**：一旦需要「字幕卡 / 数据卡 / 标题卡 / 形状 / 图文幻灯片 / 逐帧精确的时间轴与转场」，改用 web-native 逐镜 HTML（`web_write_shot_html` → `web_render_shot` → `web_render_timeline`），或在意图卡把整片路线切 `route: "mixed"`，让这类信息镜走 HTML、生成镜走 canvas，最后按混排拼装；素材全是视频片段且只要顺序拼接时，仍用本工具。'
        + '\n\n⚠️ 音轨策略（S2b 2026-10-28 收口）：**各镜原生环境声全程保留**——多镜成片走「视频母版 + 音轨从零装配」：原生声按各镜真实时长落位、BGM 铺底（0.35）、多句旁白用 voiceOverNodeIds 顺序排布（满音量），结果文本逐段回显起止与是否补静音。**BGM 短于成片默认自动补静音并明确告知**（不再是报错；旧行为可用环境变量 CANVAS_STUDIO_AUDIO_AUTOPAD=0 回退）；旁白不受此限（话说完就静是正常形态，短于成片只提示不报错）。**声音规划（人声/旁白/BGM 时长、多句旁白写法）见技能 canvas-studio-creation 第 2d 步与 references/audio-first.md。**',
      parameters: {
        clipIds: { type: 'array' as const, description: '可选：参与拼接的视频片段节点 id；缺省取时间轴全部视频。各镜原生环境声在拼接时串接保留（多镜不丢环境声）；给了 BGM/旁白则叠混' },
        bgmNodeId: { type: 'string' as const, description: '可选：混入的音频/视频节点 id。**BGM（music_generation 产物）**必须不短于成片真实时长，否则合成报错；**旁白（tts_voiceover 产物，含 cut_audio 裁过的旁白）**自动按旁白处理：满音量、无淡入淡出、允许短于成片，音轨构成报「旁白」' },
        scriptId: { type: 'string' as const, description: '可选：文案节点 id（write_script 产物），成片详情展示广告词/对白/字幕' },
        voiceOverNodeIds: COMPOSE_VOICE_OVER_PARAM,
        colorGrade: { type: 'boolean' as const, description: '可选：统一调色开关（默认开）。各镜统一叠加中性调色 preset 治色调漂移；片段已色调一致时传 false 关闭' },
        fps: { type: 'number' as const, description: '可选：成片帧率。缺省取各段实测一致值（同 fps 时零重采样）；**各段帧率不一致时必须显式给**，否则拒收 —— 混编硬边界要求同 fps，宿主不会替你猜一个帧率' },
        aspectRatio: { type: 'string' as const, description: '可选：成片画幅（16:9 / 9:16 / 1:1）。缺省按**故事板 meta.aspect**，再退项目预置；分辨率档位仍按项目创建页锁定的输出规格（只按所选画幅旋转为对应宽高），不要通过传画幅来绕过项目规格' },
      },
      output: { schema: resultSchema, render: renderComposeResult },
      async execute(args, exec) {
        const a = args as { clipIds?: string[]; bgmNodeId?: string; scriptId?: string; colorGrade?: boolean; fps?: number; aspectRatio?: string; voiceOverNodeIds?: string[] }
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        await assertApprovalAllowed(registry, projectId, 'compose_video', false)
        const doc = await registry.readCanvas(projectId)
        // CR-001：缺省选片只取「逐镜视频片段」，排除成片节点（toolName='compose'）。
        const clipIds = Array.isArray(a.clipIds) && a.clipIds.length > 0
          ? a.clipIds
          : defaultComposeClips(doc.nodes)
        // CV-141：单片段也放行——「一镜整出」是合法形态（保留原生环境声），
        // 此前硬卡 ≥2 把这条路封死了。
        if (clipIds.length < 1) {
          throwError('CS-USER-ERR', { message: '没有可合成的视频片段；请先用 video_generate / video_composite 生成逐镜视频片段（不要再回头用图片重新生成）。' })
        }
        const script = a.scriptId === undefined ? undefined : doc.nodes.find((node) => node.id === a.scriptId)?.text
        // P0-2：画幅只解析一次，优先级 = 显式参数 > 故事板 meta.aspect > 项目预置。
        // 故事板是更近的一次用户确认；项目预置可能还是建项目时的 16:9。
        const storyboardForAspect = await loadStoryboard(registry, projectId)
        const projectForAspect = await registry.getProject(projectId)
        const aspectRatio = resolveComposeAspect({
          ...(a.aspectRatio === undefined ? {} : { explicit: a.aspectRatio }),
          ...(storyboardForAspect.status === 'ok' ? { storyboard: storyboardForAspect.document.meta.aspect } : {}),
          ...(projectForAspect?.plan?.aspectRatio === undefined ? {} : { plan: projectForAspect.plan.aspectRatio }),
        })
        // 只有「没有显式指定」时才按故事板自愈项目规格；显式参数是本次合成的意图，
        // 不应顺手改项目长期规格。
        let aspectSyncNote: string | undefined
        if (a.aspectRatio === undefined && aspectRatio !== undefined
          && projectForAspect?.plan?.aspectRatio !== aspectRatio) {
          const synced = await registry.setPlanAspectRatio(projectId, aspectRatio).catch(() => null)
          if (synced !== null) {
            aspectSyncNote = `画幅已按故事板写回项目规格：${synced.from ?? '未锁定'} → ${synced.to}`
          }
        }
        const result = await composeStudioVideo(
          registry,
          projectId,
          clipIds,
          a.bgmNodeId,
          {
            ...(a.colorGrade === false ? { colorGrade: false } : {}),
            ...(typeof a.fps === 'number' && a.fps > 0 ? { fps: a.fps } : {}),
            ...(aspectRatio === undefined ? {} : { aspectRatio }),
            ...(cfg?.defaultVideoResolution === undefined ? {} : { settingVideoResolution: cfg.defaultVideoResolution() }),
            ...(Array.isArray(a.voiceOverNodeIds) && a.voiceOverNodeIds.length > 0 ? { voiceOverNodeIds: a.voiceOverNodeIds } : {}),
          },
          exec.signal,
        )
        if (aspectSyncNote !== undefined) {
          result.warnings = [...(result.warnings ?? []), aspectSyncNote]
        }
        const composedNode = await appendComposedVideoNode(registry, projectId, {
          url: result.url,
          duration: result.duration,
          audioComposition: result.audioComposition,
          ...(result.width !== undefined ? { width: result.width } : {}),
          ...(result.height !== undefined ? { height: result.height } : {}),
          sourceIds: composedSourceIds(clipIds, a.bgmNodeId, a.scriptId, a.voiceOverNodeIds),
          ...(script !== undefined ? { script } : {}),
        })
        // CV-500 批 C2：拼装成片**过交付闸**。此前 `compose_video` 只落画布节点 ——
        // 混编是成片的唯一出口之一，却从来不写 `deliver/`：卡里的时长断言与响度闸对
        // 拼装结果一无所知（真机 16s 单镜顶 60s 整片那次的 card.json 就是这么来的）。
        const baselineTarget = projectForAspect?.plan?.baselineTargetDuration
        // B2-3（CV-500）：交付前把「本轮未决项」写进 PROGRESS 的「已知未决」。
        // 与 web-native 路线同一条纪律：模型没写、但这一轮确实有告警 ⇒ 宿主代写；
        // 代写不进去就阻断并点名，别让 `deliveredWithGaps` 变成永远 true 的装饰字段。
        const deliveryProjectDir = registry.projectDir(projectId)
        const gapPlan = planDeliveryGaps(readDeliveryOpenIssues(deliveryProjectDir), result.warnings ?? [])
        let deliveryOpenIssues = readDeliveryOpenIssues(deliveryProjectDir)
        if (gapPlan.kind === 'write') {
          const written = appendDeliveryOpenIssues(deliveryProjectDir, gapPlan.issues)
          if (!written.ok) {
            throwError('CS-USER-ERR', {
              message: `交付被阻断：本轮有 ${String(gapPlan.issues.length)} 条未决项，但写不进 \`build/PROGRESS.md\` 的「已知未决」`
                + `（${written.reason ?? '未知原因'}）。成片已落画布节点 \`${composedNode.id}\`，没有丢。`
                + `请手动把下面几条写进 \`build/PROGRESS.md\` 的「## 已知未决」段后重跑 \`compose_video\`：\n`
                + gapPlan.issues.map((item) => `- ${item}`).join('\n'),
            })
          }
          deliveryOpenIssues = readDeliveryOpenIssues(deliveryProjectDir)
        }
        const delivery = await deliverComposedVideo({
          registry,
          projectId,
          url: result.url,
          routeLabel: deliveryRouteLabelOf(specGateSnapshot(sessionKeyOf(exec)).route, 'canvas'),
          assetFile: result.url.split('/').pop() ?? '',
          nodeId: composedNode.id,
          durationSec: result.duration,
          ...(result.width === undefined ? {} : { width: result.width }),
          ...(result.height === undefined ? {} : { height: result.height }),
          fps: result.fps ?? 30,
          audioComposition: result.audioComposition,
          targetDurationSec: await resolveDeliveryTargetDuration(registry, projectId),
          strictDuration: await resolveDeliveryStrictDuration(registry, projectId),
          ...(typeof baselineTarget === 'number' && baselineTarget > 0 ? { baselineTargetDurationSec: baselineTarget } : {}),
          // CV-500 P1-3：PROGRESS.md 优先（模型手写的真值），回落 anchor-state.json。
          // B2-3：读的是上面可能刚代写进去的那几条。
          openIssues: deliveryOpenIssues,
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
        })
        const totalShots = doc.nodes.filter((node) => node.kind === 'video' && node.toolName !== 'compose').length
        // CV-277：缺省选片只收到 1 段、但画布上有多条逐镜视频时，明说「其余是失效
        // 版本」并给出两条可行动出口。不改判定（`isShotClip` 是全仓唯一口径）——
        // 缺省选到单镜本身合法（CV-141 一镜整出），只有「明显不是用户意图」时才提示。
        const explicitClips = Array.isArray(a.clipIds) && a.clipIds.length > 0
        const quietSingleClip = !explicitClips && clipIds.length === 1 && totalShots > 1
        const staleClipNote = quietSingleClip
          ? [
            `缺省选片只收到 1 段有效片段，但画布上共有 ${totalShots} 段逐镜视频（其余为失效/已被取代版本，不进合成）。`
            + '若本次只想出一镜整出可忽略；若应多镜全入片，请调 list_shots(includeRetired=true) 核对后用 clipIds 显式指定全部有效片段的 id。',
          ]
          : []
        const extraLines = [...staleClipNote, ...delivery.lines]
        // 显式标注类型：既让编译期守卫能覆盖它，也做一层 excess property 检查。
        const payload: ComposeToolResult = {
          url: result.url,
          width: result.width ?? COMPOSED_FALLBACK.width,
          height: result.height ?? COMPOSED_FALLBACK.height,
          duration: result.duration,
          nodeId: composedNode.id,
          clipCount: clipIds.length,
          skippedCount: Math.max(0, totalShots - clipIds.length),
          audioComposition: result.audioComposition,
          ...(result.warnings !== undefined || extraLines.length > 0
            ? { warnings: [...extraLines, ...(result.warnings ?? [])] }
            : {}),
        }
        return payload
      },
    }),
    defineTool({
      name: 'render_composition',
      description:
        '用代码驱动合成（Remotion）把 CompositionManifest 渲成成片——字幕卡 / 数据卡 / 标题卡 / 形状 / 图文幻灯片 / 转场这类「生成模型画不出来、代码能精确画」的动画。'
        + '与 compose_video 并列：那个只拼已有片段，本工具额外支持文本卡 / 形状 / 转场并逐帧控制。'
        + '入参两条通道：`manifest`（内联 JSON 字符串）或 `manifestPath`（manifest 文件的**绝对路径**，与 manifest 二选一）。'
        + '长片必须走 manifestPath —— 内联超 ~30KB 会被入参截断，「尾部完整性校验」当场拒收（meta.durationInFrames 必须等于全部轨道的最大结束帧，缩水即拒收），白烧一轮。'
        + '渲染前宿主会校验结构 + 核对素材（缺失或外链直接硬失败），再过审批门（同 compose_video）。'
        + '执行者优先用宿主内置的**隐藏渲染窗口**（Electron + Remotion Web 渲染器）；未就绪时回退**画布页**，回退原因会写进 `工单：…` 诊断行。渲染在飞时宿主窗口会临时放开后台节流，切窗口 / 最小化通常不影响；**关掉整个 App 会中断渲染**。'
        + '硬边界（**组装细节一律看 skill 的 `code-driven-explainer/references/manifest-contract.md`，本描述不重复，避免两处漂移**；声音规划（人声/旁白/BGM 时长）见 canvas-studio-creation 第 2d 步与 references/audio-first.md）：'
        + '① meta.durationInFrames 必须等于全部轨道的最大结束帧；'
        + '② `src` 只接同源 `/canvas-studio/assets/...` 或本项目资产目录内的绝对路径，外链一律拒收；'
        + '③ video 轨时长以 ffprobe 真值为准并据此校正帧号，校正后不自洽会连明细拒收；'
        + '④ 不要传 `projectId`（省略即当前项目）；'
        + '⑤ `box` 区域声明（video / image / textCard / shape / chart / caption 通用）：画布百分比，**x/y 是区域中心**：铺满全屏写 {x:50,y:50,w:100,h:100}（写成 0,0 只占左上四分之一），右半区写 {x:71,y:50,w:58,h:100}；box 与 transform / animate 的 x/y 互斥（scale/rotation/opacity 可同用；shape 轨豁免互斥与出画布检查），出画布会被拒收。分屏 / 画中画等常见布局直接抄 skill 的 `canvas-studio-creation/references/layout-recipes.md`，不要手算 transform.scale。'
        + '质量档 `quality`：draft（半分辨率 + 低码率 + 不抢主线程，快 2.5×+；画布上只保留一个草稿节点、反复迭代不堆卡）/ standard（缺省）/ high（交付）。'
        + '**只渲其中一段时必须在 manifest 的 meta 里写 `scope: "segment"`**：宿主据此不写 deliver/final.mp4、不建画布「成片」节点、不写 PROGRESS 锚点、也不覆盖 build/manifest.json（快照落 build/manifest-segment-<id>.json）。段产物用 `attach_canvas_asset({ path, shotRefs })` 登记后再 `compose_video` 统一拼装 —— 混编片只有拼装层能出成片；把一段当整片渲会覆盖用户手里的成片。'
        + '调试用 `probe:true`：不落画布节点、不抽帧、跳过体检 —— 反复调参时用它，否则成片节点会被试错产物覆盖。'
        + '返回：成片 url / 真实时长与像素 / warnings（时长校正、上采样、体检提示）/ frames[] 抽帧 / report{}（quality、帧数、总耗时、准备、渲染、msPerFrame、码率、体检命中）/ `工单：…` 诊断行（谁认领、有没有出首帧、是否改派过）。'
        + '看到「[编排体检 ML-xx]」是**只提示不拒收**的观感体检，照建议改即可，别当渲染失败。',
      parameters: {
        manifest: { type: 'string' as const, description: 'CompositionManifest JSON 字符串（结构见本工具说明）；解析 / 校验失败会显式报错且不渲染。与 manifestPath 二选一；**长片（轨道多、JSON 超 ~30KB）请改用 manifestPath 落盘传路径**，避免入参截断' },
        manifestPath: { type: 'string' as const, description: '可选：manifest JSON 文件的**绝对路径**（如先写入项目 build/ 目录再引用），与 manifest 二选一。长片 manifest 建议走这里——入参截断会在渲染前被「尾部完整性校验」拦下报错，浪费一轮；文件方式则无入参体积风险' },
        projectId: { type: 'string' as const, description: '可选：目标项目 id；缺省取当前会话项目' },
        quality: {
          type: 'string' as const,
          enum: ['draft', 'standard', 'high'] as const,
          description: '可选：渲染质量档。draft = 半分辨率 + 低码率 + 不抢主线程（迭代预览，跳过渲染前预览闸门，快 2.5×+）；**草稿会就地替换上一版草稿**（画布上只保留一个「草稿成片」预览节点，反复迭代不堆卡），定稿后渲 standard/high 才进版本链留档。standard = 与原来完全一致（缺省）；high = 高码率 + 短关键帧（交付/发布）',
        },
        probe: {
          type: 'boolean' as const,
          description: '可选：**探针渲染（调试用）**。为 true 时不落画布节点、不抽帧、跳过编排体检，只在返回里给 url 与工单诊断。反复调参 / 验链路时用它 —— 否则每次试错都会把画布上的成片节点覆盖成试错产物（REQ-035 F-05）。',
        },
        spotFrames: {
          type: 'array' as const,
          items: { type: 'integer' as const },
          description: '可选：**spot-check（快验）**—— 传 1–8 个绝对帧号，只渲这些帧的静帧返回（frames[]），**不编码成片、不落画布节点**。改一处验证一处的正确姿势：调完 manifest 只看目标帧，比整片重渲快一个量级（复刻会话实测：验证循环里绝大多数渲染只为看几个画面）。帧号会被钳到片长内并去重排序',
        },
        timingSegments: {
          type: 'array' as const,
          description: '可选：**复刻时序/覆盖双闸** —— 传拆解段数组 [{label, startSec, endSec, elements?}]（elements = 该段「元素与动效」列逐元素一条；素材内部运动不单列）。渲完后宿主自动：① 实测成片画面切换点与拆解段比对，漂移超 ±0.3s 报警（细节在 report.timingCheck 逐段）；② 数每段时间窗内的动画轨，少于 elements 数报警（有元素没落地）。与 verify_teardown 配套：表先回核，片渲完再回核',
          items: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              label: { type: 'string' as const, description: '段名/镜序（与拆解表一致，结果定位用）' },
              startSec: { type: 'number' as const, description: '起始秒（0.1s 精度）' },
              endSec: { type: 'number' as const, description: '结束秒' },
              elements: { type: 'array' as const, items: { type: 'string' as const }, description: '可选：该段动效元素清单（每个会动的元素一条）' },
            },
          },
        },
      },
      output: { schema: resultSchema, render: renderComposeResult },
      async execute(args, exec) {
        const a = args as { manifest?: unknown; manifestPath?: unknown; projectId?: unknown; quality?: unknown; probe?: unknown; spotFrames?: unknown; timingSegments?: unknown }
        const explicitProjectId = typeof a.projectId === 'string' && a.projectId.length > 0 ? a.projectId : null
        assertRenderCompositionProjectId(explicitProjectId, (await registry.list()).map((entry) => entry.id))
        const projectId = explicitProjectId ?? await resolveProjectId(registry, exec.agent?.session.header.cwd)
        await assertApprovalAllowed(registry, projectId, 'render_composition', false)
        // CV-360：入参获取双通道 —— 内联 JSON 字符串（老用法）或 manifestPath 文件引用。
        // 背景：长片的内联 manifest 过大时会被工具入参截断（真机复盘：agent 手工截断后
        // 仍发起调用，白烧一次渲染窗口）；落盘 + 传路径彻底绕开入参体积问题。
        const hasInline = typeof a.manifest === 'string' && a.manifest.trim() !== ''
        const hasPath = typeof a.manifestPath === 'string' && a.manifestPath.trim() !== ''
        if (hasInline && hasPath) {
          throwError('CS-USER-ERR', { message: 'manifest 与 manifestPath 二选一，不要同时传。' })
        }
        let manifestJson = ''
        if (hasPath) {
          const p = (a.manifestPath as string).trim()
          if (!p.startsWith(sep)) {
            throwError('CS-USER-ERR', { message: `manifestPath 必须是绝对路径（收到 ${p}）。` })
          }
          let stat: { size: number; isFile: () => boolean }
          try {
            stat = statSync(p)
          } catch {
            throwError('CS-USER-ERR', { message: `manifestPath 文件不存在或不可读：${p}。请先确认已写入磁盘。` })
          }
          if (!stat.isFile()) {
            throwError('CS-USER-ERR', { message: `manifestPath 不是普通文件：${p}` })
          }
          const MAX_MANIFEST_BYTES = 8 * 1024 * 1024
          if (stat.size > MAX_MANIFEST_BYTES) {
            throwError('CS-USER-ERR', { message: `manifest 文件过大（${stat.size} 字节 > 8MB 上限）：${p}` })
          }
          try {
            manifestJson = readFileSync(p, 'utf8')
          } catch (cause) {
            throwError('CS-USER-ERR', { message: `manifestPath 读取失败：${p}（${cause instanceof Error ? cause.message : String(cause)}）` })
          }
        } else if (hasInline) {
          manifestJson = a.manifest as string
        } else {
          throwError('CS-USER-ERR', { message: '缺少 manifest（CompositionManifest JSON 字符串）或 manifestPath（manifest JSON 文件的绝对路径），二选一。' })
        }
        // 1) 解析 + 顺序衔接解析 + 校验（宿主侧纯函数，无浏览器 —— 与渲染路线无关）
        let parsed: unknown
        try {
          parsed = JSON.parse(manifestJson)
        } catch {
          throwError('CS-USER-ERR', { message: 'manifest 不是合法 JSON。请检查后重试'
            + (hasPath ? '（文件内容损坏？重新写入后再试）。' : '。') })
        }
        // 三期 W1-2：`startAfter` 在**校验之前**解析成数字帧 —— 校验层允许 startFrame 缺省，
        // 但渲染器只认数字。解析失败（自引用 / 前向引用）直接拒收，零副作用。
        const normalized = normalizeManifestTiming(parsed as CompositionManifest)
        if (normalized.errors.length > 0) {
          throwError('CS-USER-ERR', { message: `manifest 顺序衔接解析失败：${normalized.errors.join('；')}` })
        }
        // REQ-041 F6：段级手工轨覆盖在**校验之前**并入 —— 让它和 manifest 自带轨走同一套
        // 规则（box / orbit / 未知字段 / 时长自洽），而不是合并完再想办法「相信它」。
        // 坏 override 逐份跳过并进回执（辅助设施不陪葬），绝不因此拦片。
        const overrides = mergeProjectOverrides({
          projectDir: registry.projectDir(projectId),
          manifest: normalized.manifest,
          spec: readProjectSpec(registry.projectDir(projectId)),
        })
        // CV-360：尾部截断检测（宿主入口专属，客户端校正路径不用 —— 真值校正会合法缩短轨道）。
        // 真机教训：截断的 manifest（meta 声明 60s、轨道只排到 21s）通过了当时的校验，
        // 照样发起渲染白烧一次窗口。这里按「总时长应 = 最大结束帧」的明文契约硬拦。
        // 判据只看时序 —— 后面管线的组展开只改 box 不改帧窗，等价。
        const truncation = manifestTruncationError(overrides.manifest)
        if (truncation !== null) {
          throwError('CS-USER-ERR', { message: truncation })
        }
        // 变换管线收口 `prepare-render-manifest.ts`（2026-11-27 审查 P1-2）：组展开 →
        // 校验 → 素材物化（R3：域内本地绝对路径 → 同源 URL，域外显式拒收）→ 素材核对
        // （缺盘硬失败 + 相近文件名提示）→ alpha 标记 → video 时长真值回核 → 复校。
        // `rerender_segment` 走**同一函数**：两条路径对同一手工轨必须算出同一个段 hash，
        // 否则互不命中还会互删缓存（「改一屏每次整片重渲」/ 单段重渲缺图）。
        const prepared = await prepareRenderManifest({
          manifest: overrides.manifest,
          assetsDir: registry.assetsDir(projectId),
          projectId,
        })
        const source = prepared.manifest
        // CV-500 批 C1（2026-12-03）：**这份 manifest 是整片还是一段**，由 manifest 自己声明
        // （`meta.scope`，缺省 film）。宿主不靠「一段的时长 / 轨数」去猜 —— 猜错一次就是
        // 拿 16s 单镜覆盖 60s 成片（真机 session-9fdc64e6 的机制）。
        const scope: 'film' | 'segment' = source.meta.scope === 'segment' ? 'segment' : 'film'
        const segmentScoped = scope === 'segment'
        // 音轨构成由宿主派生（非 Manifest 输入），避免模型编一个骗过校验。
        const audioComposition = deriveAudioComposition(source)
        const renderManifest: CompositionManifest = source
        // 3) 建「渲染工单」→ 等画布客户端 CSR 渲染 → 收成片字节（宿主在结算时落盘 + 探真值）
        //    三期 W5-3：质量档由工具参数决定（缺省 standard = 与原来完全一致）；
        //    W5-4：把宿主探到的真值透传给客户端 ⇒ 不再二次探测；
        //    W6-1：抽帧位置在宿主算好（与客户端同一纯函数）。
        const quality: RenderQuality | undefined =
          a.quality === 'draft' || a.quality === 'standard' || a.quality === 'high' ? a.quality : undefined
        if (a.quality !== undefined && quality === undefined) {
          throwError('CS-USER-ERR', { message: withParamFixHint(`quality 非法（${String(a.quality)}）—— 只允许 draft / standard / high`) })
        }
        // REQ-035 F-05：探针渲染 —— 不落节点 / 不抽帧 / 跳过体检。
        // 2026-10-24 事故里 6 次成功全写同一个画布节点，最后把成片节点覆盖成 10 帧黑屏。
        const probe = a.probe === true
        // V1：spot-check —— 只渲指定帧静帧。入参宽容（非法数组降级为不启用），
        // 真正的收口在 `normalizeSpotFrames`（钳帧号 / 去重 / 上限 8）。
        if (a.spotFrames !== undefined && !Array.isArray(a.spotFrames)) {
          throwError('CS-USER-ERR', { message: 'spotFrames 必须是帧号数组（如 [30, 120, 360]）。' })
        }
        // REQ-041 F3（2026-11-25 真机）：一次传了 9 帧，`normalizeSpotFrames` 静默截到 8 ——
        // 模型以为 9 处都验过了，实际最后一帧从没渲过。越界属于**脏参数**：在入口拒收并
        // 说清怎么办，比静默丢帧诚实（skill 契约本来就是 1–8 帧）。
        if (Array.isArray(a.spotFrames)) assertSpotFrameCount(a.spotFrames)
        const spot = Array.isArray(a.spotFrames) && a.spotFrames.length > 0
        // Q2/Q3（复刻提效批四）：拆解段双闸 —— 入参解析（形状非法显式拒收，零副作用）
        // + Q3 元素覆盖核对（纯函数；probe 跳过 —— 诊断渲不刷纪律告警）。
        // Q2 时序回核在 commitRenderJob（成片落盘后跑 verifyTeardown），见 render-job.ts。
        const timingSegments = parseTimingSegments(a.timingSegments)
        const coverageWarnings = timingSegments !== undefined && !probe
          ? checkElementCoverage(renderManifest, timingSegments, renderManifest.meta.fps).map((issue) => coverageWarningText(issue))
          : []
        // ── RQ-038 R11：分镜渲染（决策 + 脏段渲 + 段产物 + 拼接）───────────────
        // 逻辑全在 shot-render.ts：宿主服务以注入方式传入（渲染 / 存盘 / 探测 / 拼接 /
        // 抽帧），因此那 100 行装配逻辑可以被假渲染器驱动的集成测试覆盖 —— P0 就
        // 出在这段「纯装配」上，纯函数测试挡不住。这里只接宿主实现与**回退**：
        // 任何失败都落回整片渲染，回执带原因（铁律 4，不静默）。
        let shotOutcome: RenderJobOutcome | null = null
        const shotReceipt: string[] = []
        let shotPointers: SegmentPointer[] = []
        if (!probe && !spot) {
          try {
            const shot = await runShotRender(renderManifest, buildShotRenderDeps({
              registry,
              projectId,
              signal: exec.signal,
              manifest: renderManifest,
              quality: quality ?? 'standard',
              ...(prepared.realDurations === undefined ? {} : { realDurations: prepared.realDurations }),
              ...(timingSegments === undefined ? {} : { timingSegments }),
            }))
            shotOutcome = shot.outcome
            shotPointers = shot.segments
            shotReceipt.push(...shot.receipt)
          } catch (cause) {
            shotReceipt.push(`⚠️ 分镜渲染失败，已回退整片渲染：${cause instanceof Error ? cause.message : String(cause)}`)
          }
        }

        const job = shotOutcome ?? (await runRenderJobWithStuckRetry({
          projectId,
          manifest: renderManifest,
          fps: source.meta.fps,
          signal: exec.signal,
          ...(quality !== undefined ? { quality } : {}),
          // CV-373：探针贯通到客户端 —— 诊断渲跳过预览闸门，不再弹「帧 3/9」打断用户。
          ...(probe ? { probe } : {}),
          ...(spot ? { spotFrames: withStructuralSpotFrames(renderManifest, a.spotFrames as number[]) } : {}),
          ...(timingSegments !== undefined ? { timingSegments } : {}),
          realDurations: prepared.realDurations,
          // R11-B4：probe 也返抽帧。批注预算的铁律是「额度只在对图片有产出时扣」，
          // 而 probe 此前恒传空数组 ⇒ 扣掉唯一一次批注额度却一张图都不给（真机会话
          // 6f8ba13c：step41 probe 吃满额度、step43 想看画面直接被拒，之后 4 次盲改）。
          // spot 仍走空数组：它的画面由 spotFrames 静帧通道返回，再抽样是重复。
          sampleFrames: spot ? [] : pickSampleFrames(renderManifest),
          }))
        // REQ-041 第 2 批（2026-11-25）：把**实际渲出去的那份** manifest 落盘一次。
        // 段清单的派生读法读的是 `build/manifest.json`，而它此前只在 scaffold /
        // patch_spec_section(writeTo) 时写 —— reconcile（按 ffprobe 真值改轨道时长、
        // 组展开、alpha 标记、同源 URL 物化）之后的事实从来没有落过盘 ⇒ 派生按旧帧窗
        // 算段、渲染按新帧窗出片，卡上会出现「这一段其实是隔壁那一段的画面」。
        // 只在渲成之后写（渲挂的 reconcile 结果不该覆盖用户手里的文件）；写失败只记一行。
        if (!probe && !spot) {
          // REQ-041 F6：手工轨**不进** `build/manifest.json` —— 这份文件同时是下一次渲染的
          // 输入，手工轨一旦写进去就成了「删掉 override 也还在」的僵尸轨。它的住所只有
          // `build/overrides/`，两处都在就必然有一处变成谎话。
          const persisted = writeRenderedManifest({
            projectDir: registry.projectDir(projectId),
            manifest: withoutOverrideTracks(renderManifest, overrides.trackIds),
            // CV-500 批 C1：段渲染改写 `build/manifest-segment-<id>.json`，
            // **不碰** `build/manifest.json`（整片事实源 + 下一次渲染的输入）。
            scope,
          })
          if (persisted.note !== undefined) shotReceipt.push(`ℹ️ ${persisted.note}`)
          if (segmentScoped) {
            shotReceipt.push(`ℹ️ 段级渲染（meta.scope=segment）：manifest 快照落 ${persisted.path}，未动 build/manifest.json`)
          }
          // P2-1：渲后快照覆盖 `build/manifest.json` 时对旧文件跑丢轨点名（override 轨豁免）。
          if (persisted.droppedNote !== undefined) shotReceipt.push(persisted.droppedNote)
        }
        // REQ-041 P0-b/P1：整片路径（含带 audio 的片子）渲完后，从段缓存按帧窗
        // 旁路发布无声段 + 合成带声预览副本。失败全部收敛成一行 note，成片不陪葬。
        // probe/spot 是诊断单，不发段；分镜路径已自己发过，不重复。
        if (shotOutcome === null && !probe && !spot && !segmentScoped) {
          // REQ-041 P0-3（方案 c，2026-11-25）：带 audio 的片子走整片路径 ⇒ 一段都
          // 没渲过 ⇒ 缓存空 ⇒ 下面只读缓存的旁路发不出任何段（「新项目带旁白一段都
          // 没有」的根因）。这里先用客户端 CSR 把**缓存里没有的段**渲一遍（无声、
          // 帧窗闭区间、作业参数走 `segmentRenderOptions`），再交给同一套发布。
          // 成片已在盘上：本步只写段产物，任何失败都退化成一行 note。
          try {
            const filled = await fillMissingSegments({
              ...buildShotRenderDeps({
                registry,
                projectId,
                signal: exec.signal,
                manifest: renderManifest,
                quality: quality ?? 'standard',
                ...(prepared.realDurations === undefined ? {} : { realDurations: prepared.realDurations }),
              }),
              manifest: renderManifest,
              spec: readProjectSpec(registry.projectDir(projectId)),
            })
            if (filled.rendered > 0) {
              // §十 5 的实测面：用户问「补段会不会拖慢出片」时有数可看。
              // F1 之后「重渲」可能来自内容变更（stale）或画质升档；分说一句，
              // 否则用户会以为「我什么都没改，怎么又渲了一遍」。
              const why = filled.staleCount > 0
                ? `（其中 ${String(filled.staleCount)} 段是内容/画质变更后的重渲：${filled.staleIds.join('、')}）`
                : '（首次补段）'
              shotReceipt.push(
                `ℹ️ 段补渲：${String(filled.rendered)} 段 / ${(filled.elapsedMs / 1000).toFixed(1)}s${why}`
                + '——内容不变时缓存按内容命中、零成本',
              )
            }
            if (filled.pointers.length > 0 && shotPointers.length === 0) shotPointers = filled.pointers
            if (filled.note !== undefined) shotReceipt.push(`ℹ️ 段补渲：${filled.note}`)
          } catch (cause) {
            shotReceipt.push(`ℹ️ 段补渲失败（成片不受影响）：${cause instanceof Error ? cause.message : String(cause)}`)
          }
          try {
            const preview = await publishSegmentPreview({
              projectDir: registry.projectDir(projectId),
              assetsDir: registry.assetsDir(projectId),
              manifest: renderManifest,
              spec: readProjectSpec(registry.projectDir(projectId)),
              // 复审 #5：旁白 URL 里的 projectId 必须与本次渲染的项目一致，否则
              // 跨项目同名文件会被当成本片台词合进去（宁可无声，不给错的声音）。
              projectId,
              signal: exec.signal,
            })
            if (preview.pointers.length > 0 && shotPointers.length === 0) shotPointers = preview.pointers
            if (preview.note !== undefined) shotReceipt.push(`ℹ️ 段预览：${preview.note}`)
            // 复审 #4：合声是 N 次串行 ffmpeg，原来只有失败有痕迹。给一行实测，
            // 用户问「发段会不会拖慢 draft」时有数可看（§十.5 单段耗时）。
            if (preview.voiceCost !== undefined) {
              const cost = preview.voiceCost
              shotReceipt.push(
                `ℹ️ 段合声：${String(cost.merged)} 段 / ${(cost.totalMs / 1000).toFixed(1)}s`
                + `（均 ${String(Math.round(cost.totalMs / cost.merged))}ms，最长 ${String(cost.maxMs)}ms）`,
              )
            }
          } catch (cause) {
            shotReceipt.push(`ℹ️ 段预览旁路失败（成片不受影响）：${cause instanceof Error ? cause.message : String(cause)}`)
          }
        }
        if (segmentScoped) {
          shotReceipt.push(
            'ℹ️ 段级渲染（meta.scope=segment）：这次产出的是一**段**，不是成片 —— '
            + '未写 deliver/、未建画布成片节点、未写 PROGRESS。把它交给拼装层：'
            + "`attach_canvas_asset({ path: '<段 mp4>', shotRefs: [<镜号>] })` 登记，再由 `compose_video` 统一出片。",
          )
        }
        // 4) 落节点（复用 compose.ts 的落节点逻辑，不重复实现）；探针 / spot-check / 段级渲染不落。
        //    段级渲染产品**不是成片**：建「成片」节点会让画布角标、缺省选片（isShotClip 排除
        //    compose 节点）与交付卡全都把它当成这支片子。
        const composedNode = probe || spot || segmentScoped
          ? null
          : await appendComposedVideoNode(registry, projectId, {
            url: job.url,
            duration: job.duration,
            audioComposition,
            // P1：render_composition 是 Remotion 代码合成路线（代码成片卡判据）。
            videoRoute: { route: 'remotion', scope: 'film' },
            // 三期 W5-4：草稿档打标 —— 画布角标据此区分「快速看一版」与交付档。
            ...(job.quality === 'draft' ? { draft: true } : {}),
            ...(job.width !== undefined ? { width: job.width } : {}),
            ...(job.height !== undefined ? { height: job.height } : {}),
            sourceIds: collectManifestSourceIds(renderManifest),
          })
        // RQ-R8/P1-18（2026-11-14 复盘 #18/#2）：权威交付路径 —— 定稿档（standard/high，
        // 非 probe/spot）自动落 deliver/final.mp4（覆盖写）+ card.json（规格/版本/未决项/
        // 时长断言）。draft 不落；复制不改画布节点（落节点逻辑零改动）。写盘失败不阻断
        // 渲染（同锚点纪律），失败原因进回执。
        // 骨架优先出片（2026-11-05）：每次真成片落一版锚点 —— 压缩丢上下文后，
        // 「当前最好的是哪一版」由磁盘回答，不由模型的记忆回答（今天 8 次压缩后
        // 模型回读源码重推整片，正是因为这个答案原本不存在）。
        // 两条不写规则：probe / spot 不是成片；写盘失败不阻断渲染（辅助设施不陪葬）。
        //
        // ⚠️ 顺序（REQ-041 F5）：**锚点必须先于交付卡落盘**。交付卡要写「本版是第几版」，
        // 而卡此前读的是「写锚点之前」的状态 ⇒ 永远差一档（真机：card.json 写
        // `anchorVersion: 7`，同一秒落盘的快照却是 `build/versions/v8.json`）。
        let anchor: ComposeToolResult['anchor']
        let anchorVersion: number | null = null
        // CV-500 批 C1：段级渲染不写「当前最佳成片」锚点（PROGRESS 会被单镜顶掉，
        // 下一会话读到的「当前最好的一版」就是那条 16s 的单镜）。
        if (!probe && !spot && !segmentScoped) {
          try {
            const written = writeRenderAnchor({
              projectDir: registry.projectDir(projectId),
              manifest: renderManifest,
              quality: job.quality ?? quality ?? 'standard',
              durationSec: job.duration ?? 0,
              ...(job.width === undefined ? {} : { width: job.width }),
              ...(job.height === undefined ? {} : { height: job.height }),
              trackCount: renderManifest.tracks.length,
              sampledFrames: job.frames.map((sample) => sample.frame),
            })
            anchor = { version: written.version, progressPath: written.progressPath, trackCount: written.trackCount }
            anchorVersion = written.version
            // M1 达成时刻只记一次：每版都刷新会让「首片 T+Nmin」永远显示成 0。
            const workflow = normalizeWorkflow((await registry.getProject(projectId))?.workflow)
            if (workflow.firstDraftAt === undefined) {
              await registry.updateWorkflow(projectId, { firstDraftAt: Date.now() })
            }
          } catch (cause) {
            console.info('[canvas-studio] 出片锚点写入失败（不影响成片）', cause)
          }
        }
        let delivery: ReturnType<typeof writeDeliverable> | null = null
        // CV-500 批 C1：段产物不是成片 ⇒ 不进交付面（`isDeliverableRender` 的 scope 判据在这里收口）。
        if (isDeliverableRender(job.quality, probe === true, spot, scope)) {
          try {
            // REQ-041 F4：时长断言按「故事板优先、plan 自愈」判（唯一实现点）。
            const target = await resolveDeliveryTargetDuration(registry, projectId)
            // 2026-12-22：故事板 meta.strictDuration === true ⇒ 时长失配仍阻断；缺省 false 偏差 ≤30% 只给 ℹ。
            const strictDuration = await resolveDeliveryStrictDuration(registry, projectId)
            // S4：时长基准进交付卡（「片子超长」判据的历史锚点；缺省不传 = 老项目无基准）。
            const baselineTarget = (await registry.getProject(projectId))?.plan?.baselineTargetDuration
            const finalSource = resolveAssetPathIn(registry.assetsDir(projectId), job.assetFile)
            // A1（2026-11-24）：交付前实测成片响度 + 真峰 + 有无音轨。
            // 为什么在这里量：`media-probe` 早就把 lufs 测出来了，却只写进拆解表、从没
            // 拿它做阈值判断 —— 2026-11-04 科普 0.1 那次「TTS −27 LUFS → 成片 −22 → 
            // loudnorm 重混 → −14，自检全绿但片子是废的」缺的就是这一行判断。
            // probe 绝不抛；失败即「未测得」（卡里单列 unmeasured，不当成合格）。
            const loudnessProbe = await probeLoudness(finalSource)
            delivery = writeDeliverable({
              projectDir: registry.projectDir(projectId),
              sourceFile: finalSource,
              url: job.url,
              assetFile: job.assetFile,
              nodeId: composedNode?.id ?? null,
              durationSec: job.duration,
              ...(job.width !== undefined ? { width: job.width } : {}),
              ...(job.height !== undefined ? { height: job.height } : {}),
              fps: source.meta.fps,
              // isDeliverableRender 已保证此处 quality ∈ {standard, high}（TS 无法跨函数收窄）
              quality: job.quality as 'standard' | 'high',
              manifestHash: createHash('sha256').update(JSON.stringify(renderManifest)).digest('hex').slice(0, 16),
              anchorVersion,
              targetDurationSec: target,
              strictDuration,
              ...(typeof baselineTarget === 'number' && baselineTarget > 0
                ? { baselineTargetDurationSec: baselineTarget }
                : {}),
              // CV-500 P1-3：PROGRESS.md 优先 —— compose_video 路径不写锚点，只读 anchorState 恒 null。
              openIssues: readDeliveryOpenIssues(registry.projectDir(projectId)),
              // A1：`expectsAudio` 取自这次渲染**声明**的音轨构成（'none' = 本来就无声片）。
              // 声明有轨而实测无轨是真矛盾（旁白/BGM 全丢），那是硬 blocker；判定全在
              // deliverable.ts 的 evaluateLoudnessGate（纯函数，可反向变异）。
              loudness: {
                lufs: loudnessProbe.lufs ?? null,
                truePeakDbtp: loudnessProbe.truePeakDbtp ?? null,
                hasAudio: loudnessProbe.hasAudio,
                expectsAudio: audioComposition !== 'none',
              },
              // R11-B2：段产物清单进卡 —— 压缩丢上下文后，磁盘上的卡才是「哪一段是哪个
              // 文件」的唯一答案（只在回执里说一次等于一次性信息）。
              ...(shotPointers.length > 0 ? { segments: shotPointers } : {}),
              now: Date.now(),
            })
          } catch (cause) {
            delivery = {
              written: false,
              finalPath: '',
              cardPath: '',
              deliveredWithGaps: false,
              durationMismatch: false,
              deltaSec: null,
              durationDowngraded: false,
              durationNotes: [],
              rejected: false,
              blockers: [],
              finalIsStale: false,
              loudness: null,
              note: `权威交付前置读取失败（成片不受影响）：${cause instanceof Error ? cause.message : String(cause)}`,
            }
          }
        }
        // 5) 质量护栏：probe 真值核对（步骤 2）+ 幻灯片风险评分（§9.2，仅提示不阻断）
        //    评分对象用 `renderManifest`（真正被渲染的那份）—— 校正改过时长，拿校正前的
        //    `source` 打分与成片不是同一份数据。
        const risk = scoreSlideshowRisk(renderManifest)
        // 三期 W1-3：取一次体检结果，既给报告里的计数，也让「置顶提醒」有统一来源。
        // F-05：探针渲染跳过体检 —— 调试期的画面本来就不完整，体检只会生产噪声。
        // spot-check 同理：它验证的是目标帧画面，体检说的是全片编排。
        const lintIssues = probe || spot ? [] : lintMotion(renderManifest)
        // S7：同一批 ML 编号连续命中 ≥5 轮 ⇒ 升级（要么处置，要么进未决项）。只提示不阻断。
        // P2-5：probe/spot **不调用**（跳过计数而非清零）——探针是调试密集期最高频动作，
        // 若按「空 issues = 全绿」清零，「连续 5 轮」永远到不了。
        const lintEscalation = probe || spot ? undefined : lintEscalationNote(sessionKeyOf(exec), lintIssues)
        // B-3（CV-439）：折叠只留计数 ⇒ 完整清单落盘，前 N 条原文 + 路径进渲染报告
        //（会话 15：13 条 report.lint[] 躺在结构化字段里没人读）。落盘失败不阻断渲染。
        const lintPath = lintIssues.length > 0
          ? writeLintReport(registry.projectDir(projectId), lintIssues, job.job?.id ?? String(Date.now()))
          : null
        // OPT-15：动画窗口表 —— QC 抽帧号对窗口用，防止把动画中段当布局 bug 排查。
        const animationWindows = probe || spot ? [] : collectAnimationWindows(renderManifest)
        const resolvedNote = formatResolvedStarts(normalized.resolved)
        // B-4/CV-447（P1-D）：facts pending 桥 —— 优先读 build/fact-snapshot.json（落盘真值），
        // 快照缺失回落 storyboard；探针 / spot 不出（它们不交付，提醒是噪声）。
        const pendingFactNote = probe || spot ? '' : readPendingFactWarning(registry.projectDir(projectId), registry.storyboardFile(projectId))
        // P1-4（2026-11-05）：段边界相对 v1 变化 —— 只报告不拒收。重排有时合法（旁白重合成），
        // 拒收会把合法返工挡死；但模型改了 8 次帧表一次都没说，所以这里让它变成可见的事实。
        const segmentDrift = probe || spot ? '' : segmentDriftNote(registry.projectDir(projectId), renderManifest)
        // RQ-R9/P2-4：渲染次数软计数（只统计不拦截，>12 给转定稿建议）
        const framesNote = frameCountNote(noteFrameRender(a, sessionKeyOf(exec)))
        const warnings = [
          framesNote,
          ...shotReceipt,
          ...prepared.validationWarnings,
          ...prepared.revalidationWarnings.filter((w) => !prepared.validationWarnings.includes(w)),
          ...(risk.score >= SLIDESHOW_RISK_WARNING_THRESHOLD && risk.warning !== undefined ? [risk.warning] : []),
          ...prepared.reconciledWarnings,
          // O-12：素材真实像素 vs 成片分辨率（上采样 = 细节在出片时就没了）。
          // 放在 reconciled 之后：判的是**真正要渲染的**那份排布。
          ...checkManifestResolution(renderManifest, prepared.realSizes, quality),
          ...(resolvedNote.length > 0 ? [`顺序衔接已解析：${resolvedNote}`] : []),
          ...(pendingFactNote !== '' ? [pendingFactNote] : []),
          ...(lintEscalation !== undefined ? [lintEscalation] : []),
          ...(segmentDrift !== '' ? [segmentDrift] : []),
          ...coverageWarnings,
          ...job.warnings,
          ...deliveryReceiptLines(delivery),
        ]
        // F-05：探针渲染跳过体检 —— `validateManifest` 末尾会把体检文案并进 warnings，
        // 只跳过 `lintMotion()` 不够，这里要一并滤掉（否则探针照样刷一屏告警）。
        // F-14：≥3 条时折叠成一行计数 —— 逐条措辞不该占掉上下文预算。
        const effectiveWarnings = probe
          ? warnings.filter((w) => !w.startsWith('[编排体检'))
          : collapseLintWarnings(warnings)
        const payload: ComposeToolResult = {
          // spot-check 无成片：这三个字段缺省（渲染文案走 spot 专用分支）。
          ...(job.spot === true ? {} : {
            url: job.url,
            width: job.width ?? COMPOSED_FALLBACK.width,
            height: job.height ?? COMPOSED_FALLBACK.height,
            duration: job.duration,
          }),
          ...(composedNode === null ? {} : { nodeId: composedNode.id }),
          clipCount: source.tracks.length,
          skippedCount: 0,
          audioComposition,
          // F-01：工单生命周期 —— 成功也要回，才能解释"这次为什么快/慢、走的是哪条路"。
          job: jobDiagnosticsPayload(job.job),
          ...(probe ? { probe: true } : {}),
          ...(job.spot === true ? { spot: true } : {}),
          ...(anchor === undefined ? {} : { anchor }),
          ...(effectiveWarnings.length > 0 ? { warnings: effectiveWarnings } : {}),
          ...(overrides.lines.length > 0 ? { overrideLines: overrides.lines } : {}),
          ...(job.frames.length > 0
            ? {
              frames: job.frames.map((sample) => {
                const diskPath = sampleDiskPath(registry.assetsDir(projectId), sample.url)
                return {
                  frame: sample.frame,
                  url: sample.url,
                  ...(diskPath === undefined ? {} : { path: diskPath }),
                }
              }),
            }
            : {}),
          // 三期 W1-3 / W6-2：编排体检的可计数回执。文案已由 `validateManifest` 末尾
          // 并入 `warnings`（模型读一处即可）；这里只再取一次编号与定位，让报告可统计。
          // 为什么敢重复求值：`lintMotion` 是**纯函数**（无 IO / 无随机），对同一份
          // `renderManifest` 结果必然一致 —— 不会出现「报告 3 条、warnings 4 条」的分叉。
          report: {
            ...job.report,
            ...(animationWindows.length > 0 ? { animationWindows } : {}),
            ...(lintIssues.length > 0
              ? { lint: lintIssues.map((issue) => ({ code: issue.code, at: issue.at, message: issue.message })) }
              : {}),
            ...(lintPath !== null ? { lintPath } : {}),
          },
        }
        return payload
      },
    }),
    defineTool({
      name: 'write_storyboard',
      description:
        '产出 / 更新本项目的「拍摄定稿」故事板（storyboard.json，全片规划的唯一事实源）。**这是两阶段流程的阶段一终点**：在此之前一切都在拍前规划，落地之后才进画布产出。**分节合并语义：本次传了的分节替换对应节内容，没传的分节保留现值不动（不会把之前写的冲掉）**；要把某一节清空必须显式传空内容（如 `"[]"` / `{"brief":""}`），空串会被拒收。**例外：图片引用不归本工具管** —— `§02` 的基调样张引用 `lookRef` 与 `§04` 各 shot 的效果图引用 `refImage` 由 Host 的挂图通道维护（你在 `image_generate` 里传 `storyboardRef` 即自动写入），**重写这两节也不会冲掉它们**，你也不必在 JSON 里带这类字段（确需纠错时可显式传引用对象覆盖，传 `null` 清空）。各入参收一段 **JSON 字符串**（不是散文），解析不出会显式报错且不落盘；内容按契约 §4 的字段口径写。**强烈建议分次写**：先落 `meta`+`creative`+`visual` 骨架，再补 `storyboard`，再补 `characters`/`narration`/`sound`，最后 `facts`/`assets`/`constraints`；用户在覆盖层里能看到「已填充 n/9 节」一节节涨上去。整体重写 = 九节全传（当前活副本会先自动存成一版，不丢内容）。首稿会自动存为版本 v1。本工具**只写 JSON 不落画布**，也不生成任何图片/视频。落画布只有一条路：**用户在覆盖层点「确认落地」**（Host 不会自动落地）；收尾笔传 `awaitingLanding:true` 且阻断项清零后 Host 结束本回合、把裁决权交给覆盖层。写完后请让用户在画布顶条「拍摄定稿」里审阅。\n\n**CV-510 落地后改分镜**：项目已落地（executing）时本工具的整体重写会被拒；要改一个镜头（含"10s 镜拆两段 9s"）请传 `mode:"patch"` + `patch`（JSON 字符串，见 patch 参数），只改白名单字段、不增删镜头、不重新落地、不动已生成片段。一镜多段：改 `shot.segments` 后按段序重新生成视频（传 segmentIndex）、用 compose_video 的 clipIds 拼接。'
        + '\n\n字段口径（各段 JSON 的键名与形态）：'
        + '\n- meta：{"genre":"民国悬疑","targetDuration":30,"aspect":"16:9","audience":"可选"}（不要写 `strictDuration`；代码路线固定 audio-first，镜长按旁白实测自动写回）'
        + '\n- creative：{"brief":"一句话意图（季节/时间/地域前提也写这里，它决定全片用词）","memoryPoint":"看完记住哪一件事","structure":"T4 原理拆解型","keyPoints":["要点1","要点2","要点3"]}（**知识型必填后三项信息骨架**；`structure` 写「编号 + 规范名」：T1 陈述型 / T2 对比型 / T3 时间线型 / T4 原理拆解型 / T5 证据裁决型 / T6 问题解决型，按 `structure-patterns.md` §3 决策树选，禁止编号与名称混写；≤15s 至少 2 条要点，>15s 至少 3 条、最多 5 条）'
        + '\n- facts：{"facts":[{"claim":"…","source":"https://…","status":"verified|pending"}]}（搜索核实所得，搜不到标 pending，**不虚构**）'
        + '\n- visual：{"tokens":[{"k":"色彩","v":"…"}]}（5 项 tokens：色彩/光线/材质/镜头语汇/节奏，= Look 卡前置）'
        + '\n- narration：{"lines":[{"id":"V1","text":"…","duration":2.5,"shotRef":"S1-Sh1"}]}（**旁白只在这里写一次**，分镜按句号引用）'
        + '\n- storyboard：{"scenes":[{"id":"S1","title":"开场","shots":[{"id":"S1-Sh1","duration":2.5,"frames":60,"camera":"Push in","visual":"…","audio":"…","narrationRef":"V1","promptEn":"…","facesVisible"? true,"backup":false,"acceptance":["太阳在画面内","杆与地面接触","影子方向随高度角变化"]}]}]}（**两级结构**：分镜=叙事单元、shot=一次连续画面；**主拍不写 `backup` 或写 `backup:false`**——主拍占银幕时间并落分镜卡；只有同一镜的备选拍法才标 `backup:true`（不占银幕时间、不落分镜卡）；**不要把主拍标成 backup，更不要全片都是 backup**（全 backup 落地会得到 0 张分镜卡，后续按镜出片/配音全部找不到卡，且会被校验阻断）；全片 shot 上限 15；一个 shot 只允许一个运镜动词。**`facesVisible:false` 只给微距 / 背影 / 空镜**：它会让 `qc_shot` 跳过外貌核对，不要拿它掩盖「该露脸却没露脸」。**`acceptance` = 本镜验收要素**：1–6 条、每条 ≤80 字，写「观众必须看见什么 / 几何是否成立」；出片后逐项对照，缺省只 warning 不阻断，但机制镜必须写）。**`segments`（CV-510 一镜多段）**：可选数组 `[{"index":0,"duration":9,"note":"…"},{"index":1,"duration":9}]`，段序即拼接序；一条 shot 拆多段时 storyboard 仍只写一条 shot，段时长之和才是本镜真实银幕时长；缺省 = 单段）。**时长口径（CV-526 / audio-first 2026-12-17，按路线）**：代码路线（web-native）一知识点一镜，**旁白实测是时长权威**——写故事板时镜长先按「旁白字数 ÷ 5.0 字/秒 + 0.7s 尾」估算占位（2–20s，钩子/转场卡 1.5–3s），TTS 合成后按实测 + 0.7s 尾**无条件自动写回**镜长（故事板 + 镜页 `data-shot-seconds`）；小知识点就用短镜，不硬撑时长，但每镜旁白要 ≥30 字讲清机制点；生成路线（canvas/H3）生成单元硬边界 5–15s，常规 5–8 / 密集 8–10 / 长镜头 10–15（>10s 必须写 `longShotReason` 且 prompt 明确单一连续运镜不切镜；>15s 用 `segments` 拆段；<5s 的短拍并入相邻同场景镜作为节拍），旁白按「镜长 × 4.5 字/秒 × 0.9」写，超窗 15% 会在 `tts_narration` 合成前拒收；mixed 路线逐镜按该镜制作方式套用对应口径）'
        + '\n- characters：[{"id":"C1","label":"ROLE A","name":"苏婉","tags":["女","26岁"],"profile":{"temperament":"…","face":"…","costume":"…"},"palette":{"base":"…","accent":"…"},"appearsIn":["S1"],"gen":{"lockedPrompt":"英文冻结主体段","negativePrompt":"…"}}]（profile 人读；gen 机读、要落画布，**lockedPrompt 必填**）'
        + '\n- sound：{"bgm":{"bpm":52,"lufs":-16,"sidechain":"1.5–3kHz 避让人声"},"sfx":["雨声床"]}'
        + '\n- assets：**bare 数组，不要包 `{"assets":[…]}` 外壳**（wrapper 会被 normalizeStoryboard 静默清空成 `[]`，见 contracts/storyboard.ts:709-710）：[{"name":"…","type":"image|video|audio|text","status":"ready|pending|waived","ref":{"kind":"canvasNode|file","id":"…"},"neededBy":["S1-Sh1"],"source":"generated|user|library|stock"}]（**只存引用不存副本**。`neededBy` = 这条素材服务哪些 shot，空表示全片通用；`source` = 去哪儿拿。**`status:"pending"` 会阻断落地** —— 先备齐再动手；确实不要了就标 `"waived"`，那是唯一的「放弃」写法。**用户提供的参考素材必须登记**（REQ-037/CV-405）：用户上传 / 链接下载（download_video 产物）的素材一律写一条 `source:"user"`、`ref:{kind:"canvasNode",id:<节点id>}`、`status:"ready"`——这是用户在故事板里回看自己参考的唯一位置，漏登 = 用户找不到自己给的素材；口述的文字参考先落便签节点再引用）'
        + '\n- constraints：**bare 数组，不要包 `{"constraints":[…]}` 外壳**（同 assets，wrapper 会被静默清空）：["每个 shot prompt 只保留一个 camera motion 动词"]'
        + '\n\n语义 ID（S1 / S1-Sh1 / C1 / V1）**一次铸造、永不复用**；改了内容不要改已有 ID，只增不重排。'
        + '\n\n**最小可抄示例与逐节 JSON 骨架**见 `skills/canvas-studio-creation/references/tool-contracts.md` §1.3（15s 科普两镜、短稿一笔九节齐传）。'
        + '别为确认字段形态去读源码或提前读下游分册；按示例写完即交付。',
      parameters: {
        title: { type: 'string' as const, description: '片名（如「《雨夜来信》」）' },
        meta: { type: 'string' as const, description: 'JSON：题材 / 目标总时长（秒）/ 画幅。**不要写 `strictDuration`**：严格控时长不由故事板开启；当前一律 audio-first，镜长与目标总时长随旁白实测自动同步（写了也会被忽略）' },
        creative: { type: 'string' as const, description: 'JSON：创意理解（对用户原始创意的理解，**以用户原话为锚不偏离**；`brief` 一句话意图 + 季节/时间/地域前提；**知识型再加信息骨架** `memoryPoint` 记住哪一件事 / `structure` 结构模板 T1–T6（编号+规范名） / `keyPoints` 要点清单 2–5 条）' },
        visual: { type: 'string' as const, description: 'JSON：视觉规范 5 项 tokens（`{"tokens":[{"k":"色彩","v":"…"}]}`）。基调样张引用 `lookRef` 由 Host 维护，不用你传' },
        storyboard: { type: 'string' as const, description: 'JSON：两级分镜脚本（scenes[].shots[]）；每个 shot 建议带 `acceptance`（1–6 条验收要素，每条 ≤80 字）' },
        narration: { type: 'string' as const, description: '可选 JSON：逐句旁白（无旁白片省略）' },
        characters: { type: 'string' as const, description: '可选 JSON：角色设定数组（人读 profile 与机读 gen 分离）' },
        sound: { type: 'string' as const, description: '可选 JSON：声音设计（BGM 参数 + 音效点）' },
        facts: { type: 'string' as const, description: '可选 JSON：素材与事实锚点（每条带来源 URL）' },
        assets: { type: 'string' as const, description: '可选 JSON：素材采购单（只存引用）。**`status:"pending"` 会阻断落地**（先备齐再动手）；每条可写 `neededBy`（服务哪些 shot）与 `source`（generated/user/library/stock）；确实不要的标 `"waived"`。**对话上传的附件 Host 已在落卡同拍自动登记（`source:"user"`），勿重复写**；仍需你登记的：口述的文字参考（先 write_note 落便签）与 download_video / 链接下载的素材，同样 `source:"user"`（故事板「参考素材」节即渲染这批条目）' },
        constraints: { type: 'string' as const, description: '可选 JSON：硬约束（可执行的生成纪律，落地后逐次注入）' },
        awaitingLanding: { type: 'boolean' as const, description: '**收尾笔必传 true**：本次写完后，本次规划已没有更多要写的节（该空的节已显式传过空内容）。阻断项清零后 Host 自动结束你的回合、把裁决权交给覆盖层（用户点「确认落地」后才落画布、进入产出阶段；Host 不自动落地）。有阻断项时本参数无效（会照常报阻断清单）。中间笔不要传，否则会把自己还没写的节砍在半路' },
        baseRevision: { type: 'number' as const, description: 'CV-516：乐观写回基准 —— 填**上一笔 write_storyboard 回执里的 revision**。磁盘 revision 与它不一致时整笔拒绝（不合并、不落盘），防止旧版本提示词/分镜写回覆盖新稿；不传 = 沿用旧行为（存量调用零改动）' },
        mode: { type: 'string' as const, enum: ['draft', 'patch'], description: 'CV-510：**落地后要改分镜就用 `patch`**（draft 是默认的整体写）。patch 模式只接受 `patch` 入参，走白名单局部修订：不重新落地、不增删镜头、不改语义 ID。draft 模式在已落地项目上仍被拒（会指路 patch）。存量调用不传 = draft，行为逐字段不变' },
        patch: { type: 'string' as const, description: 'CV-510：仅 mode=patch 时必填，JSON 字符串：`{"shotId":"S1-Sh1","shot":{"duration":18,"segments":[{"index":0,"duration":9},{"index":1,"duration":9}]}}`。`shot` 白名单：duration/frames/visual/promptEn/audio/narrationRef/facesVisible/acceptance/segments/longShotReason；`assets` 可选：`[{"name":"素材名","status":"ready|pending|waived"}]`。目标 shot 必须已存在（不做模糊匹配、不新增）；改 segments 时 duration 自动取各段之和' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '落盘结果说明（含版本号与完成度）' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as Record<string, unknown>
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        // RV-1211：CAS 基准在模式分流之前收口 —— patch / draft 走同一个 revision 闸门。
        const expectedRevision = typeof a.baseRevision === 'number' ? a.baseRevision : undefined

        // CV-510：patch 模式走独立窄路（落地后局部修订），不进下面的整体写流程。
        // parse 失败显式报错且不写盘；执行体在外提模块里，本文件只留接线。
        if (a.mode === 'patch') {
          let patchInput: unknown
          try {
            patchInput = typeof a.patch === 'string' ? JSON.parse(a.patch) : undefined
          } catch (cause) {
            throwError('CS-USER-ERR', { message: `patch 不是合法 JSON，已拒收：${String(cause)}` })
          }
          const outcome = await runStoryboardPatch(registry, projectId, patchInput, expectedRevision)
          return { text: outcome.text }
        }

        // 阶段纪律（CV-304 / 评审 SB-03）：只有规划期（`storyboarding`）能整体重写故事板
        // —— 三态取值已穷尽，按**白名单**放行；`keyframe_review` 与 `executing` 一律拒，
        // `workflow` 缺失（三态之前的老项目）保持放行，不给存量项目凭空制造新红字。
        // 文案与三条来由见 `STORYBOARD_LOCKED_MESSAGE`（抽到模块级是为了不撞体积棘轮）。
        const workflow = normalizeWorkflow((await registry.getProject(projectId))?.workflow)
        const state = workflow.state
        if (state !== 'storyboarding') {
          throwError('CS-USER-ERR', { message: STORYBOARD_LOCKED_MESSAGE })
        }

        const parseNotes: string[] = []
        const parse = (label: string, raw: unknown): unknown => {
          if (raw === undefined) return undefined
          if (typeof raw !== 'string' || raw.trim() === '') {
            throwError('CS-USER-ERR', { message: `${label} 必须是 JSON 字符串（收到空值）。请检查后重试。` })
          }
          try {
            return JSON.parse(raw) as unknown
          } catch (cause) {
            // REQ-035 F-18：模型偶尔把 JSON 的分隔符写成中文弯引号（“…”），整段就解析不了。
            const relaxed = relaxJsonSmartQuotes(raw)
            if (relaxed !== null) {
              parseNotes.push(`${label}：把中文弯引号当作 JSON 分隔符自动修正了（正文若有弯引号请自行核对）`)
              return JSON.parse(relaxed) as unknown
            }
            throwError('CS-USER-ERR', {
              message: `${label} 不是合法 JSON，已拒绝落盘：${String(cause)}。请修正该段后重试；**不要**用占位内容顶替。`,
            })
          }
        }

        // 先读现文档再合并：合并基底 = 现活副本；没有文档 = 首稿（缺省节归一化成空值）。
        const load2 = await loadStoryboard(registry, projectId)
        if (load2.status === 'corrupt') {
          throwError('CS-USER-ERR', {
            message: `已有故事板文件读不出来（已留证为 ${load2.backup}），为免覆盖损坏内容，本次不落盘。请先处理该文件。`,
          })
        }
        if (load2.status === 'stale') {
          throwError('CS-USER-ERR', {
            message: `这个项目的故事板是旧格式（schemaVersion ${String(load2.found)}，当前需要 ${String(load2.expected)}）。本轮数据结构已升级，请直接用本工具重新写一份（新写的内容即 v1）。`,
          })
        }

        // RV-1211：revision 的 compare-and-set 已下沉到 storyboard-store 的队列内
        // （assertExpectedRevision）——比与写同一队列任务，杜绝「读后被人改」的窗口。
        let savedRevision = 0
        // 2026-12-25：严格时长口径只能来自存量显式配置，禁止模型经故事板自行开启。
        // 真机（2026-12-25 英文 60s / UGC 24s）：详细提示词带时间表，模型把「约 60s」误当
        // 严格时长写入 strictDuration:true，直接关掉 audio-first，随后英文按中文 5 字/秒
        // 被预检误拒，转而用 30+ 次 tts_voiceover 逐句绕过、反复重配。
        let parsedMeta = a.meta === undefined ? undefined : parse('meta', a.meta)
        if (parsedMeta !== null && typeof parsedMeta === 'object' && !Array.isArray(parsedMeta)
          && (parsedMeta as Record<string, unknown>).strictDuration === true
          && !(load2.status === 'ok' && load2.document.meta.strictDuration === true)) {
          const { strictDuration: _ignored, ...rest } = parsedMeta as Record<string, unknown>
          parsedMeta = rest
          parseNotes.push(
            'meta.strictDuration 已忽略：严格时长只能来自存量/显式项目配置，故事板写入不能自行开启；'
            + '代码路线默认 audio-first（镜长随旁白实测走，目标总时长自动同步）',
          )
        }
        // CV-296 分节合并：没传的分节保留现值（不再被整体替换冲掉），传了的替换该节。
        // 全部仍经 normalizeStoryboard 一条归一化路径收口（与读盘同源，不另写第二套形状）。
        const writeInput = {
          ...(a.title === undefined ? {} : { title: a.title }),
          ...(parsedMeta === undefined ? {} : { meta: parsedMeta }),
          ...(a.creative === undefined ? {} : { '00_creative': parse('creative', a.creative) }),
          ...(a.facts === undefined ? {} : { '01_facts': parse('facts', a.facts) }),
          ...(a.visual === undefined ? {} : { '02_visual': parse('visual', a.visual) }),
          ...(a.narration === undefined ? {} : { '03_narration': parse('narration', a.narration) }),
          ...(a.storyboard === undefined ? {} : { '04_storyboard': parse('storyboard', a.storyboard) }),
          ...(a.characters === undefined ? {} : { '05_characters': parse('characters', a.characters) }),
          ...(a.sound === undefined ? {} : { '06_sound': parse('sound', a.sound) }),
          ...(a.assets === undefined ? {} : { '07_assets': parse('assets', a.assets) }),
          ...(a.constraints === undefined ? {} : { '08_constraints': parse('constraints', a.constraints) }),
        }
        const merged = mergeStoryboardWrite(load2.status === 'ok' ? load2.document : undefined, writeInput)
        const normalized = normalizeStoryboard({
          projectId,
          title: merged.title,
          meta: merged.meta,
          sections: merged.sections,
        })
        if (normalized === undefined) {
          throwError('CS-DEV-ERR', { detail: 'storyboard 归一化失败（入参组装异常）' })
        }

        // 落地完成度只报不拦：blocker 是「能不能落地」的判据，不是「能不能存」的判据。
        const preview = { ...normalized, sections: normalized.sections }
        // CV-526：按意图卡路线（web-native/remotion/mixed=代码路线；未声明/canvas=生成路线）做时长/旁白窗口校验。
        const durationRoute = specGateSnapshot(sessionKeyOf(exec)).route ?? 'canvas'
        // 2026-12-17（正定大佛第 4 轮）：知识型薄镜（已配旁白但窗口利用率 <60%）升级为落地阻断项 ——
        // 落地后 write_storyboard 只能 patch（白名单不含 §03），补旁白只能在落地前；本工具是控制
        // 工具不扣预算，所以在这里挡住「带薄镜落地」成本最低。补完 §03 再传 awaitingLanding。
        const { blockers, warnings } = validateForSeed(preview, {
          enforceAssetReadiness: enforceAssetReadinessEnabled(),
          route: durationRoute,
          enforceDensity: true,
        })

        // REQ-022（方案 §3.2）：重复调用**不打点**。打点只发生在 首稿 / 用户手动存档 /
        // 回退前 / 落地固化 四个时刻 —— 否则「分次写」的每一笔都会刷出一条机械命名的
        // 版本，把用户真正想留的里程碑淹掉。
        let versionNote: string
        if (load2.status === 'missing') {
          const saved = await saveStoryboard(registry, projectId, createStoryboard({
            projectId,
            title: normalized.title,
            meta: normalized.meta,
            sections: normalized.sections,
          }), expectedRevision)
          savedRevision = saved.revision ?? 0
          versionNote = '首稿已存为 **v1**'
        } else {
          // 骨架预建（项目创建时 ensureStoryboardSkeleton 落的空壳）：agent 的第一笔
          // 真实内容**就地填进 v1 快照**，而不是留下「v1 = 空壳、活副本才有内容」的
          // 怪版本。判据：v1 是唯一版本且其快照一节未填。
          const isPristineSkeleton = load2.document.versions.history.length === 1
            && load2.document.versions.history[0]?.version === load2.document.versions.baseline
            && filledSectionCount(load2.document.sections) === 0
          const saved = await updateStoryboard(registry, projectId, (current) => ({
            ...current,
            title: normalized.title,
            meta: normalized.meta,
            sections: normalized.sections,
            ...(isPristineSkeleton ? {
              versions: {
                ...current.versions,
                history: current.versions.history.map((entry) => entry.version === current.versions.baseline
                  ? { ...entry, label: '初稿', snapshot: structuredClone(normalized.sections) }
                  : entry),
              },
            } : {}),
          }), expectedRevision)
          savedRevision = saved?.revision ?? 0
          versionNote = isPristineSkeleton
            ? '首稿已存为 **v1**（骨架壳就地填满）'
            : '活副本已更新（**不产生新版本**；要留里程碑请让用户在覆盖层点「存档为新版本」）'
        }

        // REQ-041 F4：故事板一声明目标总时长，就把项目锁定规格对齐。
        // 真机事故（2026-11-25 超级月亮）：plan 停在 15s、故事板写 60s、成片 80s ⇒ 每一版
        // 交付卡都带 `durationMismatch: delta 65s` 的**假红**。`plan` 仍是唯一事实源
        //（交付断言 / 首页 chip / 提示词都读它），所以要在声明点回写，而不是让两边各漂。
        let targetSyncNote: string | undefined
        try {
          const synced = await registry.setPlanTargetDuration(projectId, normalized.meta.targetDuration)
          if (synced !== null) {
            targetSyncNote = `⏱ 目标时长已按故事板写回项目规格：${synced.from === null ? '未锁定' : `${String(synced.from)}s`}`
              + ` → ${String(synced.to)}s（交付卡的时长断言从此按新值判，之前的红标是旧值造成的）`
            // S4（2026-11-28 拍 3）：漂移可追溯——每次写回都带基准；偏离 ≥2 倍追加显式提醒
            //（只提示不阻断：故事板阶段用户有权改主意）。
            if (synced.baseline !== undefined && synced.to !== synced.baseline) {
              targetSyncNote += `（基准 ${String(synced.baseline)}s）`
            }
            if (synced.deviationFromBaseline !== undefined && synced.deviationFromBaseline >= 2) {
              targetSyncNote += `\n⚠️ 目标时长已偏离基准 ${String(Math.round(synced.deviationFromBaseline * 10) / 10)} 倍`
                + `（${String(synced.baseline)}s → ${String(synced.to)}s）；若这是用户明确要求，忽略本行；否则请重新对齐分镜时长`
            }
          }
        } catch (cause) {
          targetSyncNote = `⚠️ 目标时长回写项目规格失败（故事板已保存，交付断言仍按旧值）：${cause instanceof Error ? cause.message : String(cause)}`
        }

        // P0-2：画幅同样在声明点回写。故事板 `meta.aspect` 是更近的一次用户确认，
        // `plan.aspectRatio` 只是建项目时的预置（本次事故：plan 16:9 / 故事板 9:16）。
        // 只写合法值；回写失败不阻断落盘，合成侧仍按故事板解析。
        let aspectSyncNote: string | undefined
        if ((PLAN_ASPECT_RATIOS as readonly string[]).includes(normalized.meta.aspect)) {
          try {
            const synced = await registry.setPlanAspectRatio(projectId, normalized.meta.aspect as StudioPlanAspectRatio)
            if (synced !== null) {
              aspectSyncNote = `🖼 画幅已按故事板写回项目规格：${synced.from ?? '未锁定'} → ${synced.to}（合成/交付从此按新画幅）`
            }
          } catch (cause) {
            aspectSyncNote = `⚠️ 画幅回写项目规格失败（故事板已保存，合成仍按故事板 meta 解析）：${cause instanceof Error ? cause.message : String(cause)}`
          }
        }

        const summary = summarizeStoryboard(normalized.sections)
        // 内容密度体检（知识型）：warning 单列 + 「信息覆盖表」逐镜数字；薄镜已另行进 blockers（enforceDensity）。
        const densityNotes = warnings.filter((line) => line.startsWith('[内容密度]'))
        const durationNotes = warnings.filter((line) => line.startsWith('[时长]'))
        const otherWarnings = warnings.filter((line) => !line.startsWith('[内容密度]') && !line.startsWith('[时长]'))
        const strictDuration = normalized.meta.strictDuration === true
        const durationPolicy = resolveDurationPolicy(durationRoute, undefined, strictDuration)
        const alignmentLines = storyboardNarrationAlignment(normalized.sections, durationRoute, strictDuration)
        // P0（2026-12-16 复盘）：信息覆盖表 —— 逐镜字数 / 窗口 / 利用率 / 因果句 + 要点落点，确定性计数。
        const coverageLines = formatDensityCoverage(storyboardDensityReport(normalized, durationRoute))

        // ── 故事板落地：一律由用户手动确认（2026-12-22 两阶段划分） ────────────
        //
        // 阶段一（`storyboarding`）只产出 storyboard.json；落画布的唯一入口是用户在
        // 覆盖层点「确认落地」（`POST /storyboard/land` → `landStoryboard`）。Host 不再
        // 自动落地，也不存在按模式分支的旁路。
        //
        // P0-2（2026-10-22 拍板，审计收尾）：显式收尾信号 + 硬停。模型在收尾笔传
        // `awaitingLanding:true`，且落地阻断项清零（与落地闸同一份 `validateForSeed`）
        // 时自动结束回合 —— 「提示词停不住」是 2026-09-14 与 2026-10-22 两次真机事故
        // 的共同根因，停止指令必须有 concludeTurn 这一级硬兜底。刻意**不做**「写齐自动
        // 判定」：哪些节合法留空由片型决定（真机实例：纯产品广告 5/9 就是终态），自动
        // 判定要么永不触发、要么把旁白/声音砍在半路。
        const concludedForLanding = a.awaitingLanding === true
          && state === 'storyboarding'
          && blockers.length === 0
        if (concludedForLanding) {
          // 2026-12-25：落「阶段一已收尾、待确认落地」标记 —— 左栏据此显示「待你决策」
          // （故事板已就绪，等待你确认落地）。没有它，阶段一的 completed 回合会被结算成
          // lastRun=done，被误显示成「已完成 / 成片已就绪」。下一轮 turn/start 清掉。
          // 尽力而为：标记只是徽标信号，写失败不该把已落盘的故事板变成一次失败的工具调用。
          try {
            await registry.updateWorkflow(projectId, { awaitingLandingAt: Date.now() })
          } catch (cause) {
            console.warn('[canvas-studio] 标记待确认落地失败（故事板已落盘，不影响本轮收尾）', cause)
          }
          exec.concludeTurn()
        }
        // CV-296：把「本次没传、保留现值」的节明说 —— agent 漏传时能自查，用户也能看懂哪几节没动。
        // 首稿（missing）全部是空值，没有「保留」可言，不列。
        const inputKeys = new Set(Object.keys(writeInput))
        // 2026-11-06 §12.5：回执的「下一步」必须知道本项目是否已落地 —— 已落地或半落地
        // 时再说「请点确认落地」＝把用户推回一个已经按过的按钮（真机 #137/#147/#152 白等两轮）。
        const landedVersion = load2.status === 'ok' ? load2.document.landed?.sourceVersion : undefined
        const keptLabels = load2.status === 'ok'
          ? STORYBOARD_SECTION_KEYS
            .filter((key) => !inputKeys.has(key))
            .map((key) => STORYBOARD_SECTION_TABS[STORYBOARD_SECTION_KEYS.indexOf(key)]?.label ?? key)
          : []
        return {
          text: [
            `故事板已落盘（${versionNote}；revision=${String(savedRevision)} —— 下一笔请带 baseRevision=${String(savedRevision)}）。`,
            `分镜 ${String(summary.scenes)} · shot ${String(summary.shots)} · Σ shot ${summary.shotDuration.toFixed(1)}s`
              + ` · 目标 ${normalized.meta.targetDuration.toFixed(1)}s · 旁白 ${summary.narrationDuration.toFixed(1)}s`
              + ` · 角色 ${String(summary.characters)} · 硬约束 ${String(summary.constraints)}`,
            ...(targetSyncNote === undefined ? [] : [targetSyncNote]),
            ...(aspectSyncNote === undefined ? [] : [aspectSyncNote]),
            ...(keptLabels.length === 0 ? [] : [`以下分节本次未传、**保留现值**未动：${keptLabels.join('、')}。如需清空某一节，必须显式传空内容（如 "[]"）。`]),
            blockers.length === 0
              ? '落地完成度：无阻断项。'
              : `落地阻断项 ${String(blockers.length)} 条（不影响落盘，但落地前必须补）：${blockers.join('；')}`,
            ...(alignmentLines.length === 0 ? [] : [
              durationPolicy.durationAuthority === 'audio'
                ? `⏱ 时长估算（${durationPolicy.label} · audio-first：旁白实测定镜长；下表仅估算预览，TTS 后按实测 + ${durationPolicy.tailSec.toFixed(1)}s 尾自动写回）\n${alignmentLines.join('\n')}`
                : `⏱ 时长对齐（${durationPolicy.label}；旁白 vs 镜窗口）\n${alignmentLines.join('\n')}`,
            ]),
            ...(durationNotes.length === 0 ? [] : [
              `⏱ 时长校验 ${String(durationNotes.length)} 条（只提示、不阻断；按提示一次改对，**不要反复自评改写**）：${durationNotes.join('；')}`,
            ]),
            ...(coverageLines.length === 0 ? [] : [
              `📊 信息覆盖表（确定性计数；交付前把这表补齐——可以一次补多镜，不必反复自评）\n${coverageLines.join('\n')}`,
            ]),
            ...(densityNotes.length === 0 ? [] : [
              `内容密度体检 ${String(densityNotes.length)} 条（薄镜未补齐会挡在落地闸，见上方阻断项；按上面覆盖表的逐镜数字一次补齐再交付，补完即收尾）\n${densityNotes.map((line) => `· ${line}`).join('\n')}`,
            ]),
            ...(otherWarnings.length === 0 ? [] : [`提示 ${String(otherWarnings.length)} 条：${otherWarnings.join('；')}`]),
            // F-18：自动修过什么必须说出来，不能让"悄悄改了输入"变成新的坑。
            ...(parseNotes.length === 0 ? [] : [`已自动修正：${parseNotes.join('；')}`]),
            // 下一步指引：只按「是否已落地」分流 —— 已落地（阶段二）与未落地（阶段一）。
            ...(landedVersion !== undefined
              ? [`✅ 本项目拍摄定稿已落地（${landedVersion}），**阶段二已解锁**：画布已可开工，直接进入产出阶段。不要再要求用户点「确认落地」，也不要以「未落地」为由拒绝旁白 / manifest / 渲染。`]
              : [concludedForLanding
                ? '故事板已达可落地标准，本回合到此结束。请在画布顶条「拍摄定稿」覆盖层审阅：确认无误点「确认落地」；要改哪一节直接告诉我。'
                : '请在画布顶条「拍摄定稿」中审阅；用户点「确认落地」后才会落画布。']),
          ].join('\n'),
        }
      },
    }),
    defineTool({
      // 故事板强约束 L4（2026-10-25）：既然拍板「不豁免存量」，就必须给存量一条**能走通**的路。
      // 没有这个工具，L1 上线那一刻所有「画布已有分镜卡、但没有 storyboard.json」的老项目
      // 会永久停摆 —— 而 CS-STORY-001 的文案会把 agent 指过来，指向不存在的工具正是 CV-304 那类错。
      name: 'adopt_canvas_as_storyboard',
      description:
        '把**画布上已有的分镜卡**反推成一份故事板骨架（storyboard.json）—— 只给「故事板强制之前就落了画布」的老项目用。'
        + '为什么需要它：故事板已落地是产线工具的前置（未落地时 `video_generate` 等生成工具会被拦），而老项目没有 §04 分镜数据。'
        + '行为：读画布 → 按分镜卡的 `sbRef` / 卡面正文反推 §04（scene·shot 号、时长、运镜、视觉、声音、英文 prompt）→ 用项目预置补 `meta`（画幅 / 目标时长）→ 落盘 → 返回**还缺哪些阻断项**。'
        + '**只还原卡上真有的事实**：§02 视觉规范 / §05 角色 / §03 旁白原文都拿不到，会留空并在阻断项里点名 —— 之后用 `write_storyboard` 补齐再落地。'
        + '不覆盖已落地的项目（无需迁移）；本工具**不落画布**（落地仍走用户手动确认）。',
      parameters: {},
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '反推结果（分镜数量、剩余阻断项与下一步）' },
          },
        },
        render: renderTextResult,
      },
      async execute(_args, exec) {
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const project = await registry.getProject(projectId)
        const canvas = await registry.readCanvas(projectId)

        const adopted = sectionsFromShotCards(canvas.nodes)
        if (adopted.shots === 0) {
          throwError('CS-USER-ERR', {
            message: '画布上没有可反推的分镜卡：需要「分镜 N · 场景-镜号 · 运镜」这类卡（或带 sbRef 的结构化卡）。'
              + '这类项目请直接用 write_storyboard 写一份新故事板，不要用本工具。',
          })
        }

        const loaded = await loadStoryboard(registry, projectId)
        if (loaded.status === 'corrupt') {
          throwError('CS-USER-ERR', {
            message: `已有故事板文件读不出来（已留证为 ${loaded.backup}），为免覆盖，本次不落盘。请先处理该文件。`,
          })
        }
        if (loaded.status === 'stale') {
          throwError('CS-USER-ERR', {
            message: `这个项目的故事板是旧格式（schemaVersion ${String(loaded.found)}），不需要迁移画布 —— 请直接用 write_storyboard 重新写一份。`,
          })
        }
        if (loaded.status === 'ok' && loaded.document.landed !== null) {
          throwError('CS-USER-ERR', {
            message: `本项目已经落地过故事板（${loaded.document.landed.sourceVersion}），无需迁移。`,
          })
        }

        const base = loaded.status === 'ok' ? loaded.document : undefined
        const totalDuration = adopted.storyboard.scenes
          .flatMap((scene) => scene.shots)
          .reduce((sum, shot) => sum + shot.duration, 0)
        // meta 的全片规格取项目预置（`plan`）；没有预置时按卡上时长合计兜底。
        const meta = {
          genre: '',
          targetDuration: project?.plan?.targetDuration ?? Math.max(1, Math.round(totalDuration)),
          aspect: project?.plan?.aspectRatio ?? '16:9',
        }
        const merged = mergeStoryboardWrite(base, {
          title: base?.title ?? project?.name ?? '未命名项目',
          meta,
          '04_storyboard': adopted.storyboard,
        })
        const normalized = normalizeStoryboard({
          projectId,
          title: merged.title,
          meta: merged.meta,
          sections: merged.sections,
        })
        if (normalized === undefined) {
          throwError('CS-DEV-ERR', { detail: 'adopt_canvas_as_storyboard 归一化失败（反推结果不合法）' })
        }

        if (base === undefined) {
          await saveStoryboard(registry, projectId, createStoryboard({
            projectId,
            title: normalized.title,
            meta: normalized.meta,
            sections: normalized.sections,
          }))
        } else {
          await updateStoryboard(registry, projectId, (current) => ({
            ...current,
            title: normalized.title,
            meta: normalized.meta,
            sections: normalized.sections,
          }))
        }

        const { blockers, warnings } = validateForSeed(normalized, { enforceAssetReadiness: enforceAssetReadinessEnabled() })
        return {
          text: [
            `已从画布反推故事板：${String(adopted.scenes)} 个分镜 · ${String(adopted.shots)} 个 shot（Σ ${totalDuration.toFixed(1)}s，目标 ${normalized.meta.targetDuration.toFixed(1)}s）。`,
            ...(adopted.warnings.length === 0 ? [] : [`反推提示：${adopted.warnings.join('；')}`]),
            blockers.length === 0
              ? '落地完成度：无阻断项 —— 现在可以落地了（请用户在画布顶条「拍摄定稿」点「确认落地」）。'
              : `还差 ${String(blockers.length)} 条阻断项（补齐后才能落地）：\n- ${blockers.join('\n- ')}\n`
                + '用 write_storyboard **只传缺的那几节**（分节合并、不动已反推的 §04），补齐后再落地。',
            ...(warnings.length === 0 ? [] : [`提示 ${String(warnings.length)} 条：${warnings.join('；')}`]),
          ].join('\n'),
        }
      },
    }),
    defineTool({
      // 2026-10-25（shotcraft 本地化 P0-a）：项目级布局坐标表。
      // 病史：会话 #5 里 88 次 python3，大量是**每镜重算**「表盘在哪、占多大」。
      name: 'layout_table',
      description:
        '项目级**布局坐标表**（项目目录 `layout.json`）：把「表盘区 / 左栏 / 字幕带 / 安全边」这类区域一次量清，**全片复用**。'
        + '为什么值得用：不这么做时同一块区域会在每个 shot 里被重新手算一遍（实测一支片子为此跑了 88 次 python3）。'
        + '用法：`action:"read"` 看全表；`action:"write"` 写一块（`name` + `rect`{x,y,w,h}，画布百分比、**x/y 是中心**、与 web-native HTML 的 box 同口径；同名覆盖、其它块保留）；`action:"clear"` 清空。'
        + '数据从哪来：先用 `inspect_image` 的 `bbox-dark` / `bbox-bright` / `sample` 量出矩形，再写进来。'
        + '⚠️ 它是**工作台，不是渲染输入**：`render_composition` 不读它 —— 你必须把这些数字**展开**进 manifest 的 `box` / `transform`（本工具会直接给可粘片段），否则会出现「layout 说 30、manifest 写 32」的两套事实。',
      parameters: {
        action: {
          type: 'string' as const,
          required: true,
          enum: ['read', 'write', 'clear'] as const,
          description: 'read = 看全表 + 可粘片段；write = 写 / 覆盖一块；clear = 清空整表',
        },
        name: { type: 'string' as const, description: 'write 必填：块名（英文字母开头，如 dialArea / leftRail / subtitleBand / safeArea）' },
        rect: {
          type: 'object' as const,
          additionalProperties: false,
          description: 'write 必填：画布百分比矩形。x/y 是**中心**、w/h 是宽高；整个矩形必须落在 0–100 内',
          properties: {
            x: { type: 'number' as const, description: '中心 x（0-100 百分比）' },
            y: { type: 'number' as const, description: '中心 y（0-100 百分比）' },
            w: { type: 'number' as const, description: '宽度（百分比，必须 > 0）' },
            h: { type: 'number' as const, description: '高度（百分比，必须 > 0）' },
          },
        },
        note: { type: 'string' as const, description: '可选：这块是什么 / 量自哪张图（下次复用不靠记忆）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '当前全表 + 可直接粘进 manifest 的 box 片段' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as Record<string, unknown>
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        const file = join(registry.dirOf(projectId), 'layout.json')
        const loaded = loadLayoutFile(file)

        if (a.action === 'read') {
          return { text: renderLayoutTable(loaded.table, loaded.dropped) }
        }
        if (a.action === 'clear') {
          await saveLayoutFile(file, {})
          return { text: '布局表已清空（layout.json 写成空对象）。' }
        }
        if (a.action === 'write') {
          const name = typeof a.name === 'string' ? a.name.trim() : ''
          if (name === '') {
            throwError('CS-USER-ERR', { message: 'action:"write" 需要 name（如 "dialArea"）。' })
          }
          const { table, dropped } = normalizeLayoutTable({
            [name]: { rect: a.rect, ...(a.note === undefined ? {} : { note: a.note }) },
          })
          const entry = table[name]
          if (entry === undefined) {
            throwError('CS-USER-ERR', {
              message: `写入被拒：${dropped.join('；') || 'name 或 rect 不合法'}。rect 需要 x/y/w/h 四个数字、w/h > 0，且整个矩形落在 0–100 内（x/y 是中心）。`,
            })
          }
          const next = { ...loaded.table, [name]: entry }
          await saveLayoutFile(file, next)
          return { text: renderLayoutTable(next, loaded.dropped) }
        }
        throwError('CS-USER-ERR', { message: 'action 只能是 "read" / "write" / "clear"。' })
      },
    }),
    defineTool({
      name: 'validate_manifest',
      description:
        '**离线 manifest 体检**（毫秒级、零副作用：不渲染、不落盘、不建节点）。什么时候用：'
        + '① 手写 / 脚本生成的 manifest 在 `render_composition` 之前**先过一遍**（schema 全量错误'
        + '一次列全 + 编排体检 + 文字容量预估，别用渲染试错）；② 渲染报错后用它定位全部问题；'
        + '③ spec 通道产物自查（scaffold 回执已带体检，通常不必再跑）。'
        + '只读校验，不改 manifest —— 修完用本工具确认全绿再渲染。',
      parameters: {
        manifestPath: {
          type: 'string' as const,
          required: true,
          description: 'manifest 文件的**绝对路径**（相对路径会被拒收 —— 歧义读上一版是最贵的错）',
        },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '三段式体检报告（schema / 编排体检 / 文字容量）' },
          },
        },
        render: renderTextResult,
      },
      async execute(args) {
        const a = args as { manifestPath?: unknown }
        if (typeof a.manifestPath !== 'string' || a.manifestPath.trim() === '') {
          throwError('CS-USER-ERR', { message: 'manifestPath 必须是非空字符串（绝对路径）。' })
        }
        const result = auditManifestFile(a.manifestPath.trim())
        return { text: formatManifestAudit(result, a.manifestPath.trim()) }
      },
    }),
    defineTool({
      // REQ-035 B2-3（D11 · 做成 host 工具而非 skill 脚本）：结构骨架一次算对，
      // 省掉「时长不自洽 → 校验失败 → 改 → 再失败」的循环（事故里这个循环烧了 3 轮）。
      name: 'scaffold_manifest',
      description:
        '生成一份**结构合法**的 CompositionManifest 骨架（全片底色 + 片头标题 + 片尾落版），之后你在这上面加自己的轨道。'
        + '存在的理由：手写 manifest 最容易死在「时长自洽」这一类 —— `meta.durationInFrames` 必须**等于**全部轨道最大结束帧，'
        + '`exit.durationInFrames` 不能超过所在轨道时长。这里一次算对，且返回前已跑过 `validateManifest`（不会给出非法 JSON）。'
        + '用法：传 `title` + `durationSeconds`（可选 `fps` / `aspect`）→ 拿到 JSON → 替换文案、往 `tracks` 里追加轨道。'
        + '**起点 A（推荐）：传 `templateId` + `slots`** —— 用 `list_templates` 挑一个模板，只填内容、不动结构；'
        + '槽位超字数/行数/条目数会在**编译前**被拦下并给出「改到多少字」的建议（不会出片后才发现字被裁）。'
        + '`templateId` 与 `recipe` / `title` 互斥；加 `dryRun: true` 只看槽位合同（= describe_template，不编译不落盘）。'
        + '**起点 D（唯一能做「一屏多元素」）：传 `specPath`** —— 内容规格（屏表）JSON 的绝对路径。'
        + '`sections[]` 每屏可含 1–4 个 `units`（各带 `cell` 格位）+ 顶层 `carry[]` 跨屏常驻层；'
        + '与 templateId / recipe / title / durationSeconds / theme 全互斥。数据汇报、45 秒以上的片优先用它 ——'
        + 'recipe 的段是**整屏互斥**单位，做不出并置，也留不住跨屏底板（真机 45s 片因此 51% 的秒数只有 1 个元素）。'
        + '**模板带配乐位时**（`dryRun` 会列出来）：先生成一条 ≥ 模板时长的纯器乐，再把产物 URL 传给 `bgmUrl` 重编 —— '
        + '音量/淡入淡出按模板建议值自动写入 `audio`，**不要手改 manifest 的 audio 段**（那是改错 JSON 的第一高发地）。'
        + '**改了末尾轨时长就必须同步 `meta.durationInFrames`**（保持等于最大结束帧），或整片重跑本工具。'
        + '时机字段提示（REQ-036 C4）：animate / draw / colorShift 的 `startFrame` 可改用 `anchor`（锚 caption 轨的句/词窗口），'
        + '批量换文案时时机自动跟对不漂移 —— 字段语义见 manifest-contract.md §anchor；与 startFrame 互斥，同时写会被校验拒收。'
        + '**强烈建议传 `writeTo`**（相对项目根或绝对路径，须在项目内）：直接把骨架落盘到 build/manifest.json，'
        + '返回路径 + 轨数 + 字节数，只回显前 40 行 —— 省掉「60KB JSON 回显 + 模型抄一遍写盘」这一步，而那正是抄错括号与截断的主要来源。'
        + '落了盘就用 `render_composition({ manifestPath })` 出片，别再内联整份。'
        + '**落了盘之后的下一条命令必须是 `render_composition`（draft）**：先看到动起来的效果，再决定改哪里。'
        + '画幅 / 字号 / 版式不满意**都改 spec 重跑本工具** —— 不要在这一步去读或改宿主源码、不要另写生成器、'
        + '不要手搓 manifest 绕过版式（真机有过 100 分钟零出片，全耗在这条路上，而那份 manifest 当时已合法可渲）。'
        + '回执里「会被裁掉」= 必须改；「盒高只有 Npx」= 字被压小了，加高该单元的 cell.h 即可。'
        + '**卡号只查 `card-catalog.generated.md`、copy 怎么写查 `card-rules.generated.md`、能力边界只查 `spec-capability.generated.md`**：'
        + '别用 bash 去 `grep src/remotion/**` 枚举卡、确认「能不能表达」或查「copy 怎么拆」——那三份是机器生成的权威清单，源码是实现不是规格。'
        + '表达不了或渲染坏了的唯一合法路径是四级降级：'
        + '**第 0 档（渲染坏了：抽帧见内容缺失 / 被裁 / 遮挡）= 2 分钟内换 rules 表「同义卡」列的同义卡，不读渲染器不追根因**；'
        + '① 加单元 → ② carry → ③ write_note 记一句后继续出片，'
        + '**不是**手搓 manifest / 后处理注入 / 读源码改渲染（真机 45 分钟耗在「找不到合法出口」、13.9 分钟耗在「A4 裁字诊断」上）。'
        + '不传 `writeTo` 则只产出 JSON：不落盘、不渲染、不动画布。',
      parameters: {
        title: { type: 'string' as const, description: '片名（写进 meta.title 与片头卡文案）。**传 templateId 时可省**（模板自带文案骨架）' },
        durationSeconds: { type: 'number' as const, description: '目标总时长（秒，必须 > 0）；按 fps 折成整数帧。**传 templateId 时可省**（模板是屏级版式单元，时长已固化）' },
        templateId: {
          type: 'string' as const,
          description: '可选：**模板 id**（`list_templates` 返回的 `family/id`）。给了它就走模板通道：只填 `slots`、不动结构；'
            + '与 `recipe` / `title` / `durationSeconds` 互斥（模板是屏级版式单元，时长与结构都由模板定；≥45s 多屏片模板只占 1–3 屏，主力走 spec 通道）',
        },
        slots: {
          // CV-496：同 assetSlots —— oneOf 放行「对象 JSON 字符串」，execute 归一自愈/可读拒收。
          oneOf: [
            { type: 'object' as const, additionalProperties: true },
            { type: 'string' as const },
          ],
          description: '模板通道必填：槽位填参 `{ slotId: 值 }`（传对象或它的 JSON 字符串都行）。每个槽的字数/行数上限由模板的 slots.json 声明，'
            + '超限会被编译期拒收并告诉你「改到多少字」。不传 `dryRun` 时会走完整编译 + 校验',
        },
        dryRun: {
          type: 'boolean' as const,
          description: '可选（配合 templateId）：true = 只看模板说明书（槽位合同 / 构件 / 音效 / 配乐位 / 用法），不编译、不落盘、不渲染',
        },
        bgmUrl: {
          type: 'string' as const,
          description: '可选（配合 templateId）：**已生成的配乐地址**。模板声明了配乐位时一次编进产物'
            + '（音量 / 淡入淡出按模板建议值），省掉「渲完发现没声音再手改 JSON」。先按 `dryRun` 给的提示生成一条'
            + '≥ 模板时长的纯器乐，再把它的产物 URL 传这里重编（slots 原样重发即可）',
        },
        // P1-3（2026-11-05）：生成即落盘。真机事故里 205 步全在绕 build/manifest.json 这一个文件。
        writeTo: {
          type: 'string' as const,
          description: '可选：落盘路径 —— 建议直接 `build/manifest.json`（相对项目根）。必须落在本项目目录内，'
            + '跨项目/跨仓/`..` 逃逸一律 CS-USER-ERR 拒收且零副作用；给了它就不再回显完整 JSON（只给前 40 行核对）',
        },
        fps: { type: 'number' as const, description: '可选：24 / 25 / 30 / 60，缺省 30' },
        aspect: { type: 'string' as const, description: '可选：16:9 / 9:16 / 1:1，缺省 16:9（对应 1920×1080 / 1080×1920 / 1080×1080 —— 1080 档，竖版与横版同面积）。**specPath 分支同样生效**：竖屏片（小红书 / 抖音）必须显式传 9:16' },
        theme: {
          type: 'string' as const,
          enum: ['cold-tech', 'ink-press', 'warm-ember', 'neon-data'] as const,
          description: '可选：视觉主题（缺省 cold-tech）。一次展开成底色 / 背景层 / 强调色 / 动效基线建议 —— manifest 里只存**颜色值**，不存 themeId（避免「主题说 A、轨道写 B」两套事实）',
        },
        recipe: {
          type: 'string' as const,
          enum: ['explainer-cards', 'demo-explainer', 'product-walkthrough', 'story-arc', 'product-promo-60s'] as const,
          description: '可选：**片型配方**（结构起点）—— 给出段序列 + 时间轴 + 素材需求，并接管 tracks 骨架。explainer-cards = 零素材科普图卡；demo-explainer = 6 段演示科普（hook/subject/demo/analogy/anchor/outro，零素材，39s+，类比段用 ANA1 双面板）；product-walkthrough = 需 1 张产品图；story-arc = 需 2 张场景图；product-promo-60s = 12 段 60s 产品促销。给了它就不按「片头+片尾」三轨出，而是按段出占位卡。选配方前先 `list_recipes({requirements})` 按五判据判定',
        },
        assetSlots: {
          // CV-496：oneOf 放行「对象 JSON 字符串」（真机 5 连败形态），execute 归一自愈/可读拒收。
          oneOf: [
            { type: 'object' as const, additionalProperties: true },
            { type: 'string' as const },
          ],
          description: '可选：配方段槽位素材表 `{ "<段id>": { "<槽名>": "<同源URL>" } }` —— 传对象或它的 JSON 字符串都行（字符串会被自动解析；不是合法对象 JSON 的串会被拒收）。不给则配方素材全走降级版式（占位/纯色）。**仅 recipe 分支消费**（templateId / specPath 分支忽略）。槽名以 `list_recipes` 回执的素材清单为准',
        },
        accentColor: {
          type: 'string' as const,
          description: '可选：配方强调色（CSS 颜色串，如 `#4f9cf9`）—— 透传进各段卡的生成器；缺省用主题强调色。**仅 recipe 分支消费**',
        },
        specPath: {
          type: 'string' as const,
          description: '可选：**内容规格（屏表）起点** —— spec JSON 的绝对路径（≤8MB）。'
            + 'spec 以「屏」为单位：每屏 1–4 个单元（units，各占格位 cell）+ 跨屏常驻层（carry）。'
            + '与 templateId / recipe / title / durationSeconds / theme 全部互斥（片名、时长、主题都在 spec.meta 里）。'
            + '这是**唯一能做「一屏多元素」的起点**：recipe 的段是整屏互斥单位，做不出并置。'
            + '校验失败即拒收且零副作用；字段语义见 skill 的 references/content-spec.md',
        },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: 'Manifest JSON 骨架 + 下一步怎么改' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as {
          title?: unknown; durationSeconds?: unknown; fps?: unknown; aspect?: unknown; theme?: unknown
          recipe?: unknown; writeTo?: unknown; templateId?: unknown; slots?: unknown; dryRun?: unknown
          bgmUrl?: unknown; specPath?: unknown; assetSlots?: unknown; accentColor?: unknown
        }
        const writeToRaw = typeof a.writeTo === 'string' ? a.writeTo.trim() : ''
        const templateId = typeof a.templateId === 'string' ? a.templateId.trim() : ''
        // 1（CV-463）· 起点 A：模板通道。与 recipe / title 三方互斥（模板是整片：结构、时长、文案位都由模板定）。
        if (templateId !== '') {
          if (a.recipe !== undefined) {
            throwError('CS-USER-ERR', {
              message: 'templateId 与 recipe 互斥 —— 模板本身就是结构起点，两个都给等于两个结构来源。只能选一种。',
            })
          }
          if (a.title !== undefined || a.durationSeconds !== undefined) {
            throwError('CS-USER-ERR', {
              message: 'templateId 与 title / durationSeconds 互斥 —— 模板是整片，时长与片名由模板定；'
                + '要改文案请用 slots（`dryRun: true` 可看完整槽位合同）。',
            })
          }
          const slots = normalizeObjectContainerParam('slots', a.slots) ?? {}
          const dryRun = a.dryRun === true
          const projectDir = dryRun || writeToRaw === ''
            ? undefined
            : registry.projectDir(await resolveProjectId(registry, exec.agent?.session.header.cwd))
          return scaffoldFromTemplate({
            templateId,
            slots,
            ...(writeToRaw === '' ? {} : { writeTo: writeToRaw }),
            ...(dryRun ? { dryRun: true } : {}),
            // A1：配乐位 —— 模板声明的音量/淡入淡出在编译期写入，模型不用碰 manifest.audio。
            ...(typeof a.bgmUrl === 'string' && a.bgmUrl.trim() !== '' ? { bgmUrl: a.bgmUrl.trim() } : {}),
            ...(projectDir === undefined ? {} : { projectDir }),
          })
        }
        // 2（REQ-038 R7 · RQ-27）· 起点 D：内容规格（屏表）。与另外三个起点互斥。
        // 存在的理由：spec 通道在 2026-11-12 就实现了，但没有入口 —— 模型在真机里看不见它，
        // 于是自己写生成器。这一步就是把「有代码、无入口」接上。
        const specPath = typeof a.specPath === 'string' ? a.specPath.trim() : ''
        if (specPath !== '') {
          if (templateId !== '') {
            throwError('CS-USER-ERR', {
              message: 'specPath 与 templateId 互斥 —— 模板是整片结构，spec 也是结构起点，两个都给等于两个事实来源。',
            })
          }
          if (a.recipe !== undefined) {
            throwError('CS-USER-ERR', {
              message: 'specPath 与 recipe 互斥 —— recipe 是段结构起点（每段一张卡），spec 自带屏表与格位。二选一。',
            })
          }
          if (a.title !== undefined || a.durationSeconds !== undefined || a.theme !== undefined) {
            throwError('CS-USER-ERR', {
              message: 'specPath 与 title / durationSeconds / theme 互斥 —— 片名、时长、主题都写在 spec 的 meta 里'
                + '（同一份事实只留一个来源，否则「spec 说 45s、参数说 60s」无法裁决）。',
            })
          }
          const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
          const specProjectDir = writeToRaw === '' ? undefined : registry.projectDir(projectId)
          // 画幅：此前在 spec 分支被静默忽略（竖屏片传 9:16 还是出横屏，且不报错）。
          // 值域由 resolveOutputAspect 收口 —— 非法值拒收，不静默回退。
          const specAspect = resolveOutputAspect(a.aspect)
          const scaffolded = scaffoldFromSpec({
            specPath,
            aspect: specAspect,
            ...(writeToRaw === '' ? {} : { writeTo: writeToRaw }),
            ...(specProjectDir === undefined ? {} : { projectDir: specProjectDir }),
          })
          // B3（O-1）：spec 编译完成后立刻把「屏 ↔ 分镜卡」的对位写回画布 ——
          // 这是两条平行数据唯一的交汇点（分镜卡落地在前，spec 写在后面）。
          // 只在真的写进项目时做：dry（无 writeTo）不碰画布。
          if (specProjectDir === undefined) return scaffolded
          const specForBinding = readContentSpecFile(specPath)
          const bindingLines = await bindSegmentsToCanvas(registry, projectId, specForBinding.sections)
          return { text: [scaffolded.text, ...bindingLines].join('\n') }
        }
        const title = typeof a.title === 'string' ? a.title.trim() : ''
        if (title.length === 0) throwError('CS-USER-ERR', { message: 'title 不能为空' })
        const seconds = typeof a.durationSeconds === 'number' && Number.isFinite(a.durationSeconds) ? a.durationSeconds : 0
        if (seconds <= 0) throwError('CS-USER-ERR', { message: 'durationSeconds 必须是正数（秒）' })
        if (seconds > 1800) throwError('CS-USER-ERR', { message: 'durationSeconds 上限 1800 秒（30 分钟）；更长的片子请分段出片再拼' })
        const fps = a.fps === 24 || a.fps === 25 || a.fps === 30 || a.fps === 60 ? a.fps : 30
        const SIZES = OUTPUT_ASPECT_SIZES as Record<string, { width: number; height: number }>
        const aspect = typeof a.aspect === 'string' && SIZES[a.aspect] !== undefined ? a.aspect : '16:9'
        const size = SIZES[aspect] ?? { width: 1920, height: 1080 }
        // 片型配方（2026-10-25）：先解析 recipe，再定主题 —— recipe 自带的推荐主题只作**缺省**
        // （显式传 theme 优先），这样「选配方」和「改配色」互不干扰。
        const recipe = a.recipe === undefined
          ? undefined
          : (RECIPES[String(a.recipe)] ?? (throwError('CS-USER-ERR', {
            message: `没有这个 recipe：${String(a.recipe)}。可选：${Object.keys(RECIPES).join(' / ')}`,
          }) as never))
        // 主题（2026-10-25）：只在这里展开成颜色值 —— manifest 不记 themeId，
        // 所以不存在「主题说 A、轨道写 B」的漂移面。不传 = cold-tech = 与既有骨架同色。
        const { theme, fellBack } = resolveTheme(a.theme ?? recipe?.theme)
        const total = Math.max(fps, Math.round(seconds * fps))
        // 片头/片尾各不超过全片 1/3，且不超过 2.5s —— 短片（<5s）也不会被两卡占满。
        const cap = Math.max(2, Math.floor(total / 3))
        const head = Math.min(Math.round(fps * 2.5), cap)
        const tail = Math.min(Math.round(fps * 2.5), cap)
        const exitFrames = Math.min(10, head, tail)
        // 片型配方（2026-10-25）：给了 recipe 就让它接管段结构与时间轴，
        // 否则走原来的「底色 + 片头 + 片尾」三轨骨架。
        // 参数接线（2026-11-26 D1 实施）：assetSlots / accentColor / fps 从工具入参
        // 直通 planRecipe —— 不接则配方素材永远降级、卡内秒→帧换算缺基准。
        // CV-496：assetSlots 字符串自愈归一（对象直传不受影响）—— 替代此前的静默丢弃。
        const assetSlotsNormalized = normalizeObjectContainerParam('assetSlots', a.assetSlots)
        const plan = recipe === undefined ? undefined : planRecipe({
          title,
          totalFrames: total,
          recipe,
          fps,
          ...(assetSlotsNormalized !== undefined
            ? { assetSlots: assetSlotsNormalized as Record<string, Record<string, string>> }
            : {}),
          ...(typeof a.accentColor === 'string' && a.accentColor.trim() !== ''
            ? { accentColor: a.accentColor.trim() }
            : {}),
        })
        const manifest = {
          // `manifest.id` 必填 —— 这正是事故里第一轮报错（"manifest.id 必须是非空字符串"）。
          id: `comp-${Date.now().toString(36)}`,
          meta: {
            title,
            width: size.width,
            height: size.height,
            fps,
            durationInFrames: total,
            backgroundColor: theme.backgroundColor,
            // K-9（CV-463）：本工具就是 builder —— 不写这个标记，`render-job.ts` 会对**每份**
            // scaffold 产物发「缺 generatedBy，疑似手写绕过校验」的假告警（模板片全带假告警）。
            generatedBy: 'manifest-builder' as const,
          },
          tracks: plan === undefined ? [
            {
              id: 'bg',
              type: 'shape' as const,
              shape: 'gradient' as const,
              color: theme.backgroundLayer,
              box: { x: 50, y: 50, w: 100, h: 100 },
              startFrame: 0,
              durationInFrames: total,
              fadeFrames: 0,
            },
            {
              id: 'title',
              type: 'textCard' as const,
              variant: 'title' as const,
              text: title,
              startFrame: 0,
              durationInFrames: head,
              fadeFrames: 0,
              exit: { to: { opacity: 0, y: 44 }, durationInFrames: exitFrames },
            },
            {
              id: 'ending',
              type: 'textCard' as const,
              variant: 'title' as const,
              text: title,
              startFrame: total - tail,
              durationInFrames: tail,
              fadeFrames: 0,
            },
          ] : plan.tracks,
        }
        // 出厂自检：骨架必须自己能过校验，否则这个工具就没意义。
        const check = validateManifest(manifest as unknown as CompositionManifest)
        if (!check.ok) {
          throwError('CS-DEV-ERR', { message: `骨架生成后校验失败（这是产品缺陷，请报给开发）：${check.errors.join('；')}` })
        }
        const json = JSON.stringify(manifest, null, 2)
        // RQ-20（REQ-038）：落盘统一紧凑 JSON（E11：缩进白占 33%），可读副本 .pretty.json。
        const compactJson = JSON.stringify(manifest)
        // 主题/配方说明两处共用：落盘分支与回显分支都要给（模型拿到路径后仍要知道素材清单）。
        const hints = [
          ...(fellBack ? [`⚠️ 没找到主题 \`${String(a.theme)}\`，已回落到 ${theme.id}（可选：${Object.keys(THEMES).join(' / ')}）`] : []),
          themeGuidance(theme),
          ...(plan === undefined || recipe === undefined ? [] : [
            `**配方 ${recipe.id}**（${recipe.title}）段结构与时间轴：`,
            ...plan.timeline.map((slot) =>
              `· ${slot.id}「${slot.label}」（${slot.card}）帧 ${String(slot.startFrame)}–${String(slot.startFrame + slot.durationInFrames - 1)}`),
            `素材清单（**先备齐再动手**：status 为 "pending" 会阻断落地）：\n${recipeAssetsJson(recipe)}`,
            recipe.note,
          ]),
        ]
        const writeTo = writeToRaw
        if (writeTo !== '') {
          // P1-3：生成即落盘。校验/包含判定全在 writeManifestFile 里（拒收零副作用）。
          const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
          const written = writeManifestFile({
            projectDir: registry.projectDir(projectId),
            writeTo,
            json,
            compactJson,
            trackCount: (manifest.tracks as unknown[]).length,
          })
          // CV-500 批 C3：**标题起点也写段指针**。此前只有 specPath 分支调 bindSegmentsToCanvas，
          // 于是非 spec 片的分镜卡 segmentRef 恒空 ⇒ 镜进不了托盘、「对着这张卡改一句」没有落点。
          // 段 id 只认事实源（build/spec.json 的 sections 或渲后 manifest 的 meta.segments）；
          // 都没有就什么都不写（不发明段，见 spec-sections.ts 头注）。
          const sections = readProjectSections(registry.projectDir(projectId))
          const bindingLines = sections === null
            ? []
            : await bindSegmentsToCanvas(registry, projectId, sections)
          return {
            text: [
              `已写入 ${written.path}（${written.trackCount} 轨 · ${written.bytes.toLocaleString('en-US')} 字节），已通过 validateManifest；`
                + '本轮**不回显完整 JSON**（它就是刚写进去的那份）。',
              `前 ${MANIFEST_PREVIEW_LINES} 行供核对结构（**不要据此重传整份**）：`,
              '```json',
              written.preview,
              '```',
              ...(droppedTracksNote(written.droppedTracks, { exempt: overrideTrackIds(registry.projectDir(projectId)) }) === ''
                ? []
                : [droppedTracksNote(written.droppedTracks, { exempt: overrideTrackIds(registry.projectDir(projectId)) })]),
              ...hints,
              ...bindingLines,
              `下一步：直接 \`render_composition({ manifestPath: ${JSON.stringify(written.path)}, quality: "draft" })\` 出片 —— 不要先美化、不要先读源码。`,
              `改文案/加轨请改这个小文件；改末尾轨时长仍要同步 \`meta.durationInFrames\`（当前 ${String(total)}，必须始终 = 最大结束帧）。`,
            ].join('\n'),
          }
        }
        return {
          text: [
            `已生成 ${size.width}×${size.height} @${fps}fps · ${total} 帧（${seconds}s · ${aspect}）的骨架，已通过 validateManifest：`,
            '```json',
            json,
            '```',
            ...hints,
            '下一步：① 改 `text` 文案；② 往 `tracks` 追加你的轨（每轨需要唯一 id、startFrame、durationInFrames）；',
            `③ **任何改动末尾轨时长的操作都要同步 meta.durationInFrames**（当前 ${total}，必须始终 = 最大结束帧），否则会被尾部完整性校验拒收。`,
            '提示：下次传 `writeTo: "build/manifest.json"` 可直接落盘，省掉「回显 + 抄写」这一步。',
          ].join('\n'),
        }
      },
    }),
    // 1（CV-463）：模板库清单（只读；模板是随包资产，不依赖项目注册表）。
    ...defineTemplateTools(), ...defineRecipeTools(),
    // CV-493 批 2：卡检索清单（只读；单镜头选卡的机器入口，治「翻目录猜卡」老病）。
    ...defineCardTools(), ...defineWebNativeTools({
      registry,
      resolveProjectId,
      port,
      defaultVideoResolution: () => cfg?.defaultVideoResolution?.(),
    }),
    // 2026-12-16（R3/R4）：外链图片下载 + 镜页素材搬运（web-native 素材嵌入）。
    ...defineWebMediaTools({ registry, resolveProjectId }),
    // 2026-12-24：站点静态资源探测 + 官网视频下载 + 视频选段拼贴（官网推广片素材链路）。
    ...defineSiteResourceTools({ registry, resolveProjectId }),
    // subtitle_burn 转正：Host 侧 ffmpeg 硬字幕烧录（原 skills/placeholder-tools.ts 占位）。
    ...defineSubtitleTools({ registry, resolveProjectId, library }),
    // P5（2026-12-24）：视频裁剪（cut_video，Host 侧 ffmpeg 重编码，不花积分）。
    ...defineVideoCutTools({ registry, resolveProjectId, library }),
    // 2026-11-02：素材加工与便签类工具外置到 host-tools-artifact.ts（行数 / 函数跨度双棘轮）。
    ...defineArtifactTools({ registry, resolveProjectId }),
    // 4.2（2026-11-04）：数据导入组外置到 host-tools-data.ts（纯文本解析，零后端槽位）。
    ...defineDataTools(),
    // 2026-12-19：阶段预算控制工具（extend_stage_budget）。
    ...defineBudgetTools(),
    // 3.1（2026-11-04）：短剧 episodic 组外置到 host-tools-series.ts（方案 docs/plans/短剧episodic方案-20261104.md）。
    ...defineSeriesTools({ registry, resolveProjectId, library }),
    defineTool({
      name: 'verify_teardown',
      description:
        '拆解回核（爆款复刻）：用 ffmpeg 低帧率抽帧实测参考视频的画面切换点，与拆解表的段起点做机器比对。'
        + '每个表边界三态：matched（报实测切换时刻与偏差）/ unmatched（窗口内无切换 —— 边界可疑）/ extraSwitches（实测有切换但表里没有 —— 漏段/漏镜候选）。'
        + '纪律：拆解表落定后、进映射前**必须过一遍本工具**；有 unmatched 或 extraSwitches 就先改表再核，**不要带着可疑拆解进合成**（自评 verified 不算证据 —— 甜品会话 v2 拆解归段错误整片返工的教训）。',
      parameters: {
        videoPath: { type: 'string' as const, description: '参考视频的绝对路径（已落盘的本地文件；画布上传的视频节点产物路径即可）' },
        segments: {
          type: 'array' as const,
          description: '拆解表段落（与你的拆解表一一对应，0.1s 精度）：[{label, startSec, endSec}]，至少 2 段；首段是开场不核入点',
          items: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              label: { type: 'string' as const, description: '段名/镜序说明（结果回读定位用）' },
              startSec: { type: 'number' as const, description: '起始秒' },
              endSec: { type: 'number' as const, description: '结束秒' },
            },
          },
        },
        tolerance: { type: 'number' as const, description: '可选：匹配窗口（秒），缺省 1.0；拆解表精度高可收紧到 0.5' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '逐边界核对结论 + 修正指引' },
          },
        },
        render: renderTextResult,
      },
      async execute(args) {
        const a = args as { videoPath?: unknown; segments?: unknown; tolerance?: unknown }
        const videoPath = typeof a.videoPath === 'string' ? a.videoPath.trim() : ''
        if (videoPath === '' || !videoPath.startsWith(sep)) {
          throwError('CS-USER-ERR', { message: '缺少 videoPath 或不是绝对路径 —— 参考视频要先落盘（画布上传产物路径即可）。' })
        }
        const segments: TeardownSegment[] = []
        if (Array.isArray(a.segments)) {
          for (const raw of a.segments) {
            if (typeof raw !== 'object' || raw === null) continue
            const r = raw as Record<string, unknown>
            const label = typeof r.label === 'string' ? r.label : `段${segments.length + 1}`
            const startSec = typeof r.startSec === 'number' && Number.isFinite(r.startSec) ? r.startSec : Number.NaN
            const endSec = typeof r.endSec === 'number' && Number.isFinite(r.endSec) ? r.endSec : Number.NaN
            segments.push({ label, startSec, endSec })
          }
        }
        if (segments.length < 2) {
          throwError('CS-USER-ERR', { message: 'segments 至少要 2 段（[{label,startSec,endSec}]）—— 少于 2 段没有可核的边界。' })
        }
        const tolerance = typeof a.tolerance === 'number' && Number.isFinite(a.tolerance) && a.tolerance > 0
          ? a.tolerance
          : undefined
        let result
        try {
          result = await verifyTeardown({ videoPath, segments, ...(tolerance !== undefined ? { toleranceSec: tolerance } : {}) })
        } catch (error) {
          throwError('CS-USER-ERR', { message: error instanceof Error ? error.message : String(error), detail: 'verify_teardown failed' })
        }
        const lines = result.boundaries.map((b) => {
          if (b.status === 'matched') {
            const delta = b.deltaSec ?? 0
            const drift = Math.abs(delta) <= 0.3 ? '' : ` ⚠️偏差${delta > 0 ? '+' : ''}${delta.toFixed(2)}s`
            return `  ✅ ${b.label}：表 ${b.tableSec.toFixed(1)}s ↔ 实测 ${b.measuredSec?.toFixed(1)}s${drift}`
          }
          return `  ❌ ${b.label}：表 ${b.tableSec.toFixed(1)}s —— ±${(tolerance ?? 1).toFixed(1)}s 内没找到画面切换，边界可疑`
        })
        const extras = result.extraSwitches.length > 0
          ? [`  ➕ 实测有切换但表里没有：${result.extraSwitches.map((s) => s.timeSec.toFixed(1)).join('s、')}s —— 疑似漏段/漏镜`]
          : []
        const head = result.ok
          ? `✅ 回核通过：${result.boundaries.length} 处边界全部对上（抽样 ${result.sampleFps}fps、${result.frameCount} 帧）。拆解表可以进映射。`
          : `❌ 回核未过：${result.boundaries.filter((b) => b.status === 'unmatched').length} 处边界可疑、${result.extraSwitches.length} 处表外切换。`
        const next = result.ok
          ? (result.boundaries.some((b) => Math.abs(b.deltaSec ?? 0) > 0.3)
            ? '建议：把偏差 >0.3s 的段起点按实测时刻校准后再进映射（时序闸口径 ±0.3s）。'
            : '直接进映射。')
          : '先修拆解表（对照实测切换时刻改 startSec / 补漏段），修完重新 verify_teardown —— unmatched 的拆解不要进映射。'
        return { text: [head, ...lines, ...extras, next].join('\n') }
      },
    }),
    defineTool({
      name: 'teardown_store',
      description:
        '**拆解成果跨项目落库**（治「换会话 / 换 project dir 知识蒸发」）：把爆款拆解表按参考视频指纹（文件名+字节数）存进宿主级目录，同一支参考片在任何新会话都能取回。'
        + '甜品复刻实测：v1 拆对的段落 v2 全部重拆还拆错 —— 根因就是拆解产物只活在当时的 project dir 里。'
        + '三个动作：`save`（拆解表 verify_teardown **回核通过后**落库；同参考片重复 save 覆盖旧档）；`load`（**拆解前先查** —— 同参考片已有拆解直接取回核对复用，禁止整表重拆）；`list`（列最近库存）。'
        + '复用不等于盲用：取回的拆解仍要过 verify_teardown 回核对版（参考片可能换版），对得上再进映射。',
      parameters: {
        action: { type: 'string' as const, required: true, enum: ['save', 'load', 'list'], description: 'save = 落库（需 videoPath + segments）；load = 取回（需 videoPath）；list = 列最近 20 条' },
        videoPath: { type: 'string' as const, description: 'save / load 必传：参考视频绝对路径。指纹 = 文件名+字节数，同一份文件在任何项目目录指纹一致；重编码 = 新条目' },
        segments: {
          type: 'array' as const,
          description: 'save 必传：拆解段 [{label, startSec, endSec}]（与 verify_teardown 同构，≥2 段）',
          items: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              label: { type: 'string' as const, description: '段名/镜序说明' },
              startSec: { type: 'number' as const, description: '起始秒' },
              endSec: { type: 'number' as const, description: '结束秒' },
            },
          },
        },
        note: { type: 'string' as const, description: 'save 可选：一句话沉淀（参考片响度实测 / 缓动拟合结论 / 精灵图做法），load 时随拆解一起取回' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '落库 / 取回结果 + 下一步指引' },
          },
        },
        render: renderTextResult,
      },
      async execute(args) {
        const a = args as { action?: unknown; videoPath?: unknown; segments?: unknown; note?: unknown }
        const action = a.action === 'save' || a.action === 'load' || a.action === 'list' ? a.action : null
        if (action === null) {
          throwError('CS-USER-ERR', { message: 'action 只允许 save / load / list。' })
        }
        if (action === 'list') {
          const entries = await listTeardowns()
          if (entries.length === 0) {
            return { text: '拆解库为空 —— 第一支拆完回核通过的参考片 save 之后这里就有了。' }
          }
          const lines = entries.map((e) =>
            `  ${e.key} · ${e.videoName} · ${e.savedAt.slice(0, 10)} · ${e.segmentCount} 段${e.note !== undefined ? ` · ${e.note}` : ''}`)
          return { text: `拆解库 ${entries.length} 条（同参考片先 load 再拆，禁止重拆）：\n${lines.join('\n')}` }
        }
        const videoPath = typeof a.videoPath === 'string' ? a.videoPath.trim() : ''
        if (videoPath === '' || !videoPath.startsWith(sep)) {
          throwError('CS-USER-ERR', { message: 'save / load 都需要 videoPath（参考视频的绝对路径）。' })
        }
        if (action === 'load') {
          const hit = await loadTeardown(videoPath)
          if (!hit.found) {
            return {
              text: `库里没有这条参考片的拆解（key=${hit.key}${hit.corrupt === true ? '，旧档损坏' : ''}）。按 §1 正常拆解，落表回核通过后 save 入库。`,
            }
          }
          const segLines = (hit.segments ?? []).map((s) => `  ${s.startSec.toFixed(1)}–${s.endSec.toFixed(1)}s ${s.label}`)
          return {
            text: [
              `✅ 命中库存（${hit.savedAt?.slice(0, 10) ?? '?'} 存，${hit.segments?.length ?? 0} 段${hit.note !== undefined ? ` · ${hit.note}` : ''}）：`,
              ...segLines,
              '先核对与本次参考片是否同一版（verify_teardown 回核），对得上就复用，不要整表重拆。',
            ].join('\n'),
          }
        }
        // save
        const segments: TeardownSegment[] = []
        if (Array.isArray(a.segments)) {
          for (const raw of a.segments) {
            if (typeof raw !== 'object' || raw === null) continue
            const r = raw as Record<string, unknown>
            const label = typeof r.label === 'string' && r.label.trim() !== '' ? r.label.trim() : `段${segments.length + 1}`
            const startSec = typeof r.startSec === 'number' && Number.isFinite(r.startSec) ? r.startSec : Number.NaN
            const endSec = typeof r.endSec === 'number' && Number.isFinite(r.endSec) ? r.endSec : Number.NaN
            segments.push({ label, startSec, endSec })
          }
        }
        const saved = await saveTeardown({
          videoPath,
          segments,
          ...(typeof a.note === 'string' && a.note.trim() !== '' ? { note: a.note } : {}),
        })
        return {
          text: `✅ 已${saved.updated ? `更新（覆盖 ${saved.priorSavedAt?.slice(0, 10) ?? '?'} 旧档）` : '入库'} key=${saved.key}`
            + `（${saved.segments.length} 段，来源 ${saved.videoName}）。以后任何会话 / 项目里 load 同一支视频即可取回 —— 先核对再复用。`,
        }
      },
    }),
    // 2026-11-03：REQ-036 复刻客户端能力批（media_probe / evidence_grid / download_video）
    // 外置到 host-tools-remake.ts（行数棘轮，host-tools-artifact 同款先例）。
    ...defineRemakeTools({ registry, resolveProjectId }),
    // 2026-11-10 香水样本 P0-2：本地现成产物 → 画布节点（外置，判据见 canvas-asset-attach.ts）。
    ...defineCanvasAssetTools({ registry, resolveProjectId }),
    defineTool({
      name: 'inspect_image',
      description:
        '像素级图像分析（只支持 PNG，零外部依赖）：给出「亮度阈值包围盒 / 主色分布 / 基础信息」三类真值。'
        + '用途：把代码 UI 精准落进素材上的物理区域（如手表屏幕暗区 bbox → 直接换算成 render_composition 轨道的画布百分比 x/y/w/h）；'
        + '核对素材构图（表体在右 1/3？）与主色（背景色 / 主题色提取）。'
        + '⚠️ 能力边界（**别按旧说辞理解**）：bbox 给的是"满足阈值的像素的整体包络"，不是连通域。深色目标落在深色背景上时它会退化成整张图 —— 这时用 mode:"grid" 看空间分布，或先用 region 限定目标附近再跑 bbox。'
        + '用法：先 mode:"profile" 看尺寸 → mode:"grid"（32×18 亮度表 + 最暗/最亮块坐标）看"目标在画面哪一块" → 用 region 圈出目标附近 → mode:"bbox-dark"（threshold 缺省 40）或 "bbox-bright"（缺省 215）拿精确矩形 → 直接填进轨道 transform/box。'
        + '要「这个点是什么颜色 / 多亮」（判断纯色还是渐变、表盘底色与主题色差多少、发光边缘色值）用 mode:"sample" + points（"30,40;50,60"）—— **不要**再手搓 PNG 解码脚本。'
        + 'mode:"colors" 返回量化主色 top-N（每通道 16 级）。返回的 bbox 中心/宽高已是画布百分比（与 web-native HTML 的 box 同口径：x/y 是中心、w/h 是宽高），无需再换算。'
        + 'JPG/WEBP/隔行 PNG 会显式报错并给替代路径。',
      parameters: {
        filePath: { type: 'string' as const, description: '图像文件的绝对路径（PNG）。项目资产、画布素材、截图落盘文件均可' },
        mode: {
          type: 'string' as const,
          enum: ['profile', 'bbox-dark', 'bbox-bright', 'colors', 'grid', 'sample'] as const,
          description: 'profile = 尺寸/位深/色彩类型；grid = 亮度网格（空间分布，定位"目标在画面哪一块"首选）；bbox-dark / bbox-bright = 亮度阈值包围盒（含画布百分比中心与宽高）；colors = 主色 top-N；sample = 逐点取色（配 points 用，答"这个点是什么颜色、多亮"）',
        },
        threshold: { type: 'number' as const, description: '可选：亮度阈值 0-255（bbox 模式用）。dark 缺省 40（≤ 阈值算命中），bright 缺省 215（≥ 阈值算命中）。屏幕纯黑用 30-60；浅灰界面提到 120-180' },
        region: {
          type: 'object' as const,
          additionalProperties: false,
          description: '可选（bbox 模式用）：把扫描限定在这块矩形内。画布百分比，x/y 是**中心**（与 web-native HTML 的 box 同口径）。例：{"x":64,"y":50,"w":30,"h":55} = 画面右侧那块竖长区域',
          properties: {
            x: { type: 'number' as const, description: '中心 x（0-100 百分比）' },
            y: { type: 'number' as const, description: '中心 y（0-100 百分比）' },
            w: { type: 'number' as const, description: '宽度（百分比）' },
            h: { type: 'number' as const, description: '高度（百分比）' },
          },
        },
        cols: { type: 'number' as const, description: '可选：grid 模式的列数 4-96，缺省 32' },
        rows: { type: 'number' as const, description: '可选：grid 模式的行数 4-96，缺省 18' },
        topN: { type: 'number' as const, description: '可选：colors 模式返回的主色数量，1-16，缺省 8' },
        points: { type: 'string' as const, description: 'sample 模式必填：逐点取色坐标，画布百分比、x/y 是中心（与 web-native HTML 的 box 同口径）。格式 "30,40;50,60"，最多 32 点' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '分析结果（bbox 含画布百分比中心与宽高，可直接填 web-native HTML 的 transform/box）' },
          },
        },
        render: renderTextResult,
      },
      async execute(args) {
        const a = args as { filePath?: unknown; mode?: unknown; threshold?: unknown; topN?: unknown; cols?: unknown; rows?: unknown; region?: unknown }
        const filePath = typeof a.filePath === 'string' ? a.filePath.trim() : ''
        if (filePath === '' || !filePath.startsWith(sep)) {
          throwError('CS-USER-ERR', { message: '缺少 filePath 或不是绝对路径。' })
        }
        const mode = a.mode === 'bbox-dark' || a.mode === 'bbox-bright' || a.mode === 'colors' || a.mode === 'profile' || a.mode === 'grid' || a.mode === 'sample'
          ? a.mode
          : undefined
        if (mode === undefined) {
          throwError('CS-USER-ERR', { message: `mode 非法（${String(a.mode)}）—— 只允许 profile / bbox-dark / bbox-bright / colors / grid` })
        }
        let buf: Uint8Array
        let stat: { size: number; isFile: () => boolean }
        try {
          stat = statSync(filePath)
        } catch (cause) {
          throwError('CS-USER-ERR', { message: `文件不存在或不可读：${filePath}（${cause instanceof Error ? cause.message : String(cause)}）。请确认路径（可先 ls）。` })
        }
        if (!stat.isFile()) {
          throwError('CS-USER-ERR', { message: `filePath 不是普通文件：${filePath}` })
        }
        if (stat.size > 64 * 1024 * 1024) {
          throwError('CS-USER-ERR', { message: `文件过大（${stat.size} 字节 > 64MB 上限）：${filePath}` })
        }
        try {
          buf = readFileSync(filePath)
        } catch (cause) {
          throwError('CS-USER-ERR', { message: `文件读取失败：${filePath}（${cause instanceof Error ? cause.message : String(cause)}）` })
        }
        const threshold = typeof a.threshold === 'number' && Number.isFinite(a.threshold)
          ? Math.max(0, Math.min(255, Math.round(a.threshold)))
          : undefined
        const topN = typeof a.topN === 'number' && Number.isFinite(a.topN)
          ? Math.max(1, Math.min(16, Math.round(a.topN)))
          : 8
        const cols = typeof a.cols === 'number' && Number.isFinite(a.cols)
          ? Math.max(4, Math.min(96, Math.round(a.cols)))
          : 32
        const rows = typeof a.rows === 'number' && Number.isFinite(a.rows)
          ? Math.max(4, Math.min(96, Math.round(a.rows)))
          : 18
        // REQ-035 F-06：扫描区（画布百分比，x/y = 中心，与 web-native HTML 的 box 同口径）。
        // 深色屏幕落在深色背景上时，全图 bbox 会退化成整张图，必须能限定区域。
        const regionPct = ((): { x: number; y: number; w: number; h: number } | undefined => {
          const raw = (a as { region?: unknown }).region
          if (typeof raw !== 'object' || raw === null) return undefined
          const r = raw as Record<string, unknown>
          const num = (key: string): number | undefined =>
            typeof r[key] === 'number' && Number.isFinite(r[key]) ? r[key] as number : undefined
          const x = num('x')
          const y = num('y')
          const w = num('w')
          const h = num('h')
          if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined
          if (w <= 0 || h <= 0) return undefined
          return { x, y, w, h }
        })()
        if (mode === 'profile') {
          const profile = profileImage(buf)
          return {
            text: `格式 ${profile.format} · ${profile.width}×${profile.height} · ${profile.bitDepth}bit · ${profile.colorType} · ${(profile.bytes / 1024).toFixed(1)}KB`,
          }
        }
        let decoded
        try {
          decoded = decodePng(buf)
        } catch (cause) {
          throwError('CS-USER-ERR', { message: cause instanceof Error ? cause.message : String(cause) })
        }
        // mode:"sample"（2026-10-25）：逐点取色。与 bbox/grid 的分工 —— 那两个答「区域」，
        // 这个答「这个点是什么颜色、多亮」。会话 #5 里 agent 为了这个问题手搓了十几个
        // PNG 解码脚本，本模式就是为了让那种脚本不再出现。
        if (mode === 'sample') {
          const points = parseSamplePoints((a as { points?: unknown }).points)
          if (points.length === 0) {
            throwError('CS-USER-ERR', {
              message: 'mode:"sample" 需要 points：画布百分比坐标串，格式 "30,40;50,60"（x,y 为中心语义），最多 32 点。',
            })
          }
          const sampled = samplePixels(decoded, points)
          return {
            text: [
              `${decoded.width}×${decoded.height} 逐点取色（${String(sampled.length)} 点）：`,
              ...sampled.map((p) =>
                `· (${String(p.x)}%, ${String(p.y)}%) → 像素 (${String(p.pixelX)}, ${String(p.pixelY)}) `
                + `${p.hex} rgb(${String(p.r)},${String(p.g)},${String(p.b)}) 亮度 ${String(p.luminance)}`
                + (p.clamped ? ' ⚠️ 坐标越界，已夹回图内边缘' : '')),
              '用途：判断某区域是纯色还是渐变、表盘底色与主题色差多少、发光边缘的实际色值。',
            ].join('\n'),
          }
        }
        // 百分比 → 像素（中心语义）；越界一律 clamp 到图内，不报错（画布外没有像素可扫）。
        const pixelRegion = regionPct === undefined
          ? undefined
          : {
            x0: Math.max(0, Math.round(((regionPct.x - regionPct.w / 2) / 100) * decoded.width)),
            y0: Math.max(0, Math.round(((regionPct.y - regionPct.h / 2) / 100) * decoded.height)),
            x1: Math.min(decoded.width - 1, Math.round(((regionPct.x + regionPct.w / 2) / 100) * decoded.width) - 1),
            y1: Math.min(decoded.height - 1, Math.round(((regionPct.y + regionPct.h / 2) / 100) * decoded.height) - 1),
          }
        if (mode === 'colors') {
          const colors = dominantColors(decoded, topN)
          if (colors.length === 0) {
            return { text: '全图透明（无有效像素）' }
          }
          return {
            text: [
              `${decoded.width}×${decoded.height} 主色 top-${colors.length}（每通道 16 级量化，占比为非透明像素）：`,
              ...colors.map((c) => `- ${c.hex}  ${c.pct}%`),
            ].join('\n'),
          }
        }
        if (mode === 'grid') {
          const grid = luminanceGrid(decoded, cols, rows)
          const open = ' .:-=+*#%@'
          const table = grid.matrix.map((line) => line
            .map((lum) => open[Math.min(open.length - 1, Math.floor((lum / 255) * (open.length - 1)))])
            .join(''))
          return {
            text: [
              `${decoded.width}×${decoded.height} 亮度网格 ${grid.cols}×${grid.rows}（行从上到下、列从左到右；字符越靠后越亮）：`,
              ...table.map((line, index) => `r${String(index).padStart(2, '0')} ${line}`),
              '',
              `最暗块 r${grid.darkest.row}c${grid.darkest.col}：亮度 ${grid.darkest.meanLum}，中心 cx=${grid.darkest.centerX} cy=${grid.darkest.centerY}，块尺寸 w=${grid.darkest.widthPct} h=${grid.darkest.heightPct}`,
              `最亮块 r${grid.brightest.row}c${grid.brightest.col}：亮度 ${grid.brightest.meanLum}，中心 cx=${grid.brightest.centerX} cy=${grid.brightest.centerY}`,
              '要更精确的矩形：用同一 region 限定这块区域再跑 bbox-dark（threshold 收到目标像素值附近）。',
            ].join('\n'),
          }
        }
        const polarity = mode === 'bbox-dark' ? 'dark' as const : 'bright' as const
        const effective = threshold ?? (polarity === 'dark' ? 40 : 215)
        const bbox = luminanceBBox(decoded, polarity, effective, pixelRegion)
        if (bbox === null) {
          return { text: `无命中像素（${polarity}，阈值 ${effective}）——阈值不合合适：dark 调高 / bright 调低后重试` }
        }
        const degraded = bbox.coveragePct > 90
        return {
          text: [
            `${decoded.width}×${decoded.height} 中亮度${polarity === 'dark' ? ' ≤' : ' ≥'}${bbox.threshold} 的包围盒${pixelRegion === undefined ? '' : '（限定 region）'}：`,
            `像素范围 x ${bbox.x0}-${bbox.x1}，y ${bbox.y0}-${bbox.y1}`,
            `画布百分比（web-native HTML box 口径，x/y=中心）：cx=${bbox.centerX} cy=${bbox.centerY} w=${bbox.widthPct} h=${bbox.heightPct}`,
            `命中覆盖 ${bbox.coveragePct}%（分母是扫描区）`,
            degraded
              ? '⚠️ 包围盒已退化成整块扫描区（覆盖率 >90%）——阈值把背景也算进来了。**这次结果不能用来定位**：改用 mode:"grid" 先看大概位置，或用 region 限定目标附近后再跑 bbox-dark。'
              : '要更小的框：收紧 threshold（dark 调低 / bright 调高），或用 region 限定目标附近。',
          ].join('\n'),
        }
      },
    }),
    defineTool({
      // R11-B3（O-1）· 段级原子改。为什么是宿主工具而不是「让模型重写 spec」：
      // 重写一份 spec 的代价不只是 token —— 段表可能整体漂移（缓存全废）、正文之外的
      // 字段可能被顺手改掉（真机会话里 −60 被写成 −64 就是这么来的）。
      name: 'patch_spec_section',
      description:
        '**段级原子改**：只改 spec 某一屏里的**一个**字段（文案 / 标签 / 单元文案 / 单元卡 / 数据来源），'
        + '整份复校后写回 spec，可选立刻重编 manifest。'
        + '存在的理由：R11 的判据是「改一段的代价 = 1 段渲染 + 1 次确认」—— '
        + '整份 spec 重写会让段表与缓存整体失效，直接改 manifest 又会在下次重编时被覆盖（排版是 spec 的产物）。'
        + '**一次只改一处**：多字段补丁的 diff 无法一眼核对「范围有没有跑出去」，而范围不误解正是这个功能的承诺。'
        + '**units 型屏改 `copy` 会被拒收**（那一屏没有屏级文案槽，`copy` 不上屏 —— 改了看不到效果），'
        + '请用 `unitIndex` + `unitCopy` 指定要改的单元（拒收回执会把各单元文案列出来）。'
        + '定位方式二选一：`segmentId`（spec 段 id，scaffold 回执的屏表里有）或 `shotNodeId`'
        + '（画布分镜卡节点 id，靠卡上 `segmentRef` 找段 —— 卡没有指针时会明确告诉你原因，绝不猜一个段去改）。'
        + '**建议传 `writeTo`**：改完直接重编到 build/manifest.json，下一步就能出片。'
        + '回执给出唯一一行 diff + 影响面（下一次只有这一段重渲），以及重编后的屏表与体检。',
      parameters: {
        specPath: { type: 'string' as const, description: 'spec JSON 的绝对路径（与 scaffold_manifest 的 specPath 是同一份）' },
        segmentId: { type: 'string' as const, description: '要改的段 id（spec.sections[].id）；与 shotNodeId 二选一' },
        shotNodeId: { type: 'string' as const, description: '画布分镜卡节点 id（用户说「这张卡 / 这一段」且你知道卡 id 时用它）；与 segmentId 二选一' },
        copy: { type: 'string' as const, description: '改屏级文案（仅**单单元**屏；units 型屏会被拒收并列出各单元文案）' },
        label: { type: 'string' as const, description: '改屏级标签（眉标用）' },
        unitIndex: { type: 'number' as const, description: '单元下标（0 基）；unitCopy / unitCard 必带' },
        unitCopy: { type: 'string' as const, description: '改某个单元的文案（units 型屏的**实际上屏**字段）' },
        unitCard: { type: 'string' as const, description: '换某个单元的卡编号（如 B1 → A4）：改版式不改文案' },
        dataSource: {
          type: 'string' as const,
          description: '该屏数据来源（数据集 + 可复核 URL，或 `observed` / `inline`）；'
            + '编译期透传到数据轨的 dataSource，消掉「数值型事实缺来源」这条一直填不上的告警',
        },
        writeTo: { type: 'string' as const, description: '改完重编的 manifest 落盘路径（建议 build/manifest.json，相对项目根）；缺省只改 spec 不重编' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: 'diff 一行 + 影响面 +（若重编）屏表与体检' },
          },
        },
        render: renderTextResult,
      },
      async execute(args, exec) {
        const a = args as {
          specPath?: unknown; segmentId?: unknown; shotNodeId?: unknown
          copy?: unknown; label?: unknown; unitIndex?: unknown; unitCopy?: unknown; unitCard?: unknown
          dataSource?: unknown; writeTo?: unknown
        }
        const specPath = typeof a.specPath === 'string' ? a.specPath.trim() : ''
        if (specPath === '') throwError('CS-USER-ERR', { message: 'specPath 不能为空' })
        const segmentIdArg = typeof a.segmentId === 'string' ? a.segmentId.trim() : ''
        const shotNodeId = typeof a.shotNodeId === 'string' ? a.shotNodeId.trim() : ''
        if (segmentIdArg !== '' && shotNodeId !== '') {
          throwError('CS-USER-ERR', {
            message: 'segmentId 与 shotNodeId 二选一 —— 两个都给等于两个目标来源，'
              + '一旦它们指向不同的段，「改哪一屏」就无解。',
          })
        }
        if (segmentIdArg === '' && shotNodeId === '') {
          throwError('CS-USER-ERR', {
            message: '必须给 segmentId 或 shotNodeId —— 段级改的前提是**唯一确定的目标段**。'
              + '不知道段 id 就先跑 scaffold_manifest 看屏表，或用画布上的分镜卡节点 id。',
          })
        }
        const writeTo = typeof a.writeTo === 'string' ? a.writeTo.trim() : ''
        const projectId = await resolveProjectId(registry, exec.agent?.session.header.cwd)
        let segmentId = segmentIdArg
        let via: { nodeId: string; nodeTitle: string } | undefined
        if (segmentId === '') {
          // 先读 spec 拿段表（同时过一遍校验）：节点指针是否有效，只能对着当前 spec 判。
          const spec = readContentSpecFile(specPath)
          const canvas = await registry.readCanvas(projectId)
          const node = canvas.nodes.find((candidate) => candidate.id === shotNodeId)
          if (node === undefined) {
            throwError('CS-USER-ERR', {
              message: `画布上没有节点 ${shotNodeId} —— 节点 id 抄错，或这张卡已被删除。`
                + '先核对画布上的卡片 id，不要换一个「看起来像」的 id 重试。',
            })
          }
          const resolved = resolveSegmentIdFromNode(node, spec.sections.map((section) => section.id))
          if ('reason' in resolved) throwError('CS-USER-ERR', { message: resolved.reason })
          segmentId = resolved.segmentId
          via = { nodeId: node.id, nodeTitle: node.title ?? node.id }
        }
        const set: SpecPatchSet = {
          ...(typeof a.copy === 'string' ? { copy: a.copy } : {}),
          ...(typeof a.label === 'string' ? { label: a.label } : {}),
          ...(typeof a.unitIndex === 'number' ? { unitIndex: a.unitIndex } : {}),
          ...(typeof a.unitCopy === 'string' ? { unitCopy: a.unitCopy } : {}),
          ...(typeof a.unitCard === 'string' ? { unitCard: a.unitCard } : {}),
          ...(typeof a.dataSource === 'string' ? { dataSource: a.dataSource } : {}),
        }
        return patchSpecSection({
          specPath,
          segmentId,
          set,
          ...(writeTo === '' ? {} : { writeTo, projectDir: registry.projectDir(projectId) }),
          ...(via === undefined ? {} : { via }),
        })
      },
    }),
    // REQ-041 第 2 批（2026-11-25）· N1：单段重渲。紧随 patch_spec_section ——
    // agent 处理一句意见的动作序列就是「改 spec（可 writeTo 重编）→ 只重渲这一段」。
    // 实现与 deps 装配在 host-tools-rerender.ts；这里只注入宿主能力，其中
    // `buildSegmentRenderIo` 复用与 render_composition **同一个** buildShotRenderDeps
    // （复制注入代码必然在下次改 ffmpeg / 预览闸 / 缓存目录时漂移）。
    defineRerenderSegmentTool({
      registry,
      resolveProjectId: (cwd) => resolveProjectId(registry, cwd),
      assertApprovalAllowed: (projectId, tool) => assertApprovalAllowed(registry, projectId, tool, false),
      buildSegmentRenderIo: (renderInput) => buildShotRenderDeps({
        registry,
        projectId: renderInput.projectId,
        signal: renderInput.signal,
        manifest: renderInput.manifest,
        quality: renderInput.quality,
      }),
    }),
    // REQ-041 F6（2026-11-26）· 段级手工轨写入口。与 rerender_segment 配对：
    // 「patch 手工轨 → 只重渲这一段」。它不挂故事板闸（同 patch_spec_section：编辑类，
    // 不产出媒体），也不写画布 —— 手工轨的住所只有 build/overrides/。
    definePatchSegmentTracksTool({
      registry,
      resolveProjectId: (cwd) => resolveProjectId(registry, cwd),
    }),
  ]
  // 故事板强约束 L1：**单一放行点**。所有产出类工具在这里统一套「故事板已落地」前置，
  // 与 mode / state 彻底解耦（判据只看 `storyboard.json.landed`）。
  // 名单与闸的判定在 `storyboard-gate.ts`，八条矩阵与「新工具不能漏」见
  // `tests/storyboard-gate.test.mjs`。
  return withStoryboardGate(tools, async (toolName, exec) => {
    const cwd = (exec as { agent?: { session?: { header?: { cwd?: string } } } } | undefined)
      ?.agent?.session?.header?.cwd
    const projectId = await resolveProjectId(registry, cwd)
    await assertStoryboardLanded(registry, projectId, toolName)
  })
}
