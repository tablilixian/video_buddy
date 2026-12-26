/**
 * Canvas Studio 错误文案字典（P2，`studio.errors` namespace）。
 *
 * 设计要点：
 *  1. **中文真值不在这里重写**。`zh` 在运行时从 `errors/catalog.ts` 已注册的
 *     `userMessage` 读取；本文件只维护英文译文。这样错误码的中文口径仍只有
 *     `catalog.ts` 一份，后续改中文不会和字典漂移。
 *  2. **按错误码做 key**，而不是另造语义名。`StudioApiError.code` / 三态卡的
 *     `errorCode` 本来就是结构化字段，直接 `t(code, params)` 即可；新增错误码
 *     时只要同时补一条英文译文，占位符检查由守卫测试保证。
 *  3. **不翻译动态透传码**。`{message}` / `{rich}` 这类条目的中英模板相同，
 *     内容由调用方给出；强行改写只会破坏 agent 与后端的既有契约。
 *  4. `EN_EXTRA_ZH` 是少数没有错误码、但出现在错误链路上的 UI 文案（HTTP 兜底、
 *     toast 内部错误括注），中文单真值放在这里，原因是它们不属于 catalog。
 */
import '../errors/catalog.js'
import { getErrorSpec } from '../error-system.js'

/** 面向用户的错误码（catalog 中 audience 含 'user' 的条目）。 */
export const STUDIO_ERROR_CODES = [
  'CS-GEN-204', 'CS-GEN-205', 'CS-GEN-206', 'CS-GEN-207',
  'CS-NET-007', 'CS-NET-008',
  'CS-PROV-001',
  'CS-USER-001', 'CS-H3IR-001', 'CS-REF-001',
  'CS-COMP-001', 'CS-COMP-002',
  'CS-RENDER-002', 'CS-RENDER-TIMEOUT', 'CS-RENDER-PROBE',
  'CS-FFMPEG-003',
  'CS-STORY-001', 'CS-STORY-002',
  'CS-NODE-001',
  'CS-AUTH-001',
  'CS-BILL-001',
  'CS-USER-ERR', 'CS-USER-ABORT', 'CS-CLIENT-ERR',
  'CS-PROJ-001', 'CS-PROJ-002', 'CS-NODE-002', 'CS-NODE-003',
  'CS-PARAM-001', 'CS-PARAM-002',
  'CS-H3IR-002', 'CS-H3IR-003', 'CS-H3IR-004', 'CS-H3IR-005',
  'CS-GEN-208',
  'CS-PROV-007', 'CS-PROV-009', 'CS-PROV-010', 'CS-PROV-011', 'CS-PROV-012',
  'CS-PROV-014', 'CS-PROV-015', 'CS-PROV-016',
  'CS-REF-003', 'CS-REF-004',
  'CS-EFFECT-002', 'CS-EFFECT-003', 'CS-EFFECT-004',
  'CS-CLIENT-002',
  'CS-LIB-001', 'CS-LIB-002', 'CS-LIB-003',
  'CS-SKILL-001', 'CS-SKILL-002', 'CS-SKILL-003', 'CS-SKILL-004',
  'CS-SKILL-005', 'CS-SKILL-006', 'CS-SKILL-007', 'CS-SKILL-008',
  'CS-SKILL-009', 'CS-SKILL-010',
  'CS-SHOT-003',
  'CS-NET-012',
  'CS-NET-013',
  'CS-GEN-209', 'CS-GEN-210', 'CS-GEN-211', 'CS-GEN-212',
  'CS-BILL-002',
] as const

export type StudioErrorCodeKey = typeof STUDIO_ERROR_CODES[number]

/** 错误链路上没有独立错误码的 UI 文案（中文单真值）。 */
const EXTRA_ZH = {
  requestFailedHttp: '服务响应异常（HTTP {status}），请稍后重试。',
  errorToastInternal: '（内部错误，详情见日志）',
} as const

export type StudioErrorExtraKey = keyof typeof EXTRA_ZH
export type StudioErrorKey = StudioErrorCodeKey | StudioErrorExtraKey

/** 中文：`catalog.ts` 的 `userMessage` 是唯一真值；extra 是本文件的小补充。 */
export const zh: Record<StudioErrorKey, string> = {
  ...Object.fromEntries(
    STUDIO_ERROR_CODES.map(code => [code, getErrorSpec(code)?.userMessage ?? code]),
  ) as Record<StudioErrorCodeKey, string>,
  ...EXTRA_ZH,
}

/** 英文译文：与 zh 同 key 集合，占位符名逐一对应。 */
export const en: Record<StudioErrorKey, string> = {
  'CS-GEN-204': 'The Drama backend did not respond within {n} seconds (retries stopped): {note}\nThis may exceed the duration limit for this tier. Try again later or shorten the duration.',
  'CS-GEN-205': 'The upload did not finish within {n} seconds: the backend may be busy or the file too large. Try again later, or compress the asset before uploading.',
  'CS-GEN-206': 'Generation failed (the backend returned an error): {safe}',
  'CS-GEN-207': 'Generation cancelled.',
  'CS-NET-007': 'Failed to download "{label}". Try again later or check that the asset source is reachable.',
  'CS-NET-008': 'The download of "{label}" exceeds the size limit. Compress it and try again.',
  'CS-PROV-001': 'The video provider (fal) has no API key configured. Generation stopped. Configure it in Settings and try again.',
  'CS-USER-001': 'Reference image @ref[{ref}] was not found on the current project canvas. Generate or upload that node first. {hint}',
  'CS-H3IR-001': '{rich}',
  'CS-REF-001': 'Reference image "{name}" is {mb} MB after encoding, above the per-image limit. Compress it and try again.',
  'CS-COMP-001': 'Select at least one storyboard clip before composing.',
  'CS-COMP-002': 'Clip "{clipId}" failed to transcode and was skipped in this composition.',
  'CS-RENDER-002': '{message}',
  'CS-RENDER-TIMEOUT': 'Final render timed out (no result within {seconds} seconds): {diagnosis}',
  'CS-RENDER-PROBE': '{message}',
  'CS-FFMPEG-003': 'Video processing timed out ({seconds}s, source {width}×{height} / {duration}s): stopped automatically. Lower the resolution or trim the video and try again.',
  'CS-STORY-001': 'This project has no locked storyboard yet, so the production tool "{tool}" is unavailable.\n',
  'CS-STORY-002': 'This project is locked ({version}); version writes are frozen. The version list remains read-only.',
  'CS-NODE-001': 'This node has no generation parameters to replay (only agent-generated media nodes support retry).',
  'CS-AUTH-001': 'This action requires sign-in (you are not signed in or your session has expired).',
  'CS-BILL-001': 'Insufficient credits: {balance} available. This generation was not started.',
  'CS-USER-ERR': '{message}',
  'CS-USER-ABORT': 'This turn was cancelled at your request. This is not a failure; do not retry. Continue or wrap up from the current state.',
  'CS-CLIENT-ERR': '{message}',
  'CS-PROJ-001': 'Project not found ({id}). Check the project id or create a project first.',
  'CS-PROJ-002': 'The canvas file is damaged and no backup could be kept ({reason}), so **this change was not saved**.',
  'CS-NODE-002': 'Retry target node not found ({id}); retry is not possible.',
  'CS-NODE-003': '{tool} only supports in-place retry (retryOf is missing). Use the corresponding tool call for first-time generation.',
  'CS-PARAM-001': '"{tool}" is missing required parameter "{param}"; cannot continue.',
  'CS-PARAM-002': '"{tool}" has placeholder value "{value}" for {param} — this call was not executed (no node created, no generation started).\n',
  'CS-H3IR-002': 'Reference {kind} does not meet the official H3 specification (generation not started):\n{detail}',
  'CS-H3IR-003': 'The total number of reference assets exceeds the official H3 limit (generation not started):\n{detail}',
  'CS-H3IR-004': 'Unknown H3 IR mode "{mode}" (expected T2VA / I2VA / L2VA / FL2VA / Ref2VA).',
  'CS-H3IR-005': '{rich}',
  'CS-GEN-208': 'Unknown generation tool: {tool}.',
  'CS-PROV-007': 'The fal provider does not support reference video (received {n} clip(s)). Use the drama provider instead (provider: "drama").',
  'CS-PROV-009': 'Invalid video provider "{value}" (only drama / fal are supported).',
  'CS-PROV-010': '"{tool}" is not a video generation tool; capabilities cannot be resolved.',
  'CS-PROV-011': 'No available video provider supports "{op}". Check provider configuration.',
  'CS-PROV-012': 'No video providers are registered. Check provider wiring (drama / fal).',
  'CS-PROV-014': 'Video generation timed out ({seconds} seconds); the task was cancelled. Try again later or shorten the duration.',
  'CS-PROV-015': 'The video generation task failed in the background. Retry or adjust the prompt and try again. {detail}',
  'CS-PROV-016': 'The video generation task was lost (the backend no longer has it; it may have been cleared after a restart). Generate it again.',
  'CS-REF-003': 'Reference images total {mb} MB, above the fal per-request limit. Use fewer or smaller images.',
  'CS-REF-004': 'The reference handle contains [ or ], so an @ref marker cannot be generated. Rename that node first.',
  'CS-EFFECT-002': 'The effect test command was sent, but the turn did not start. Start the test again.',
  'CS-EFFECT-003': 'Timed out waiting for the agent turn to finish. Start the test again.',
  'CS-EFFECT-004': 'The session service is not ready. Try again later.',
  'CS-CLIENT-002': 'The configuration was overwritten by another change. Refresh and try again.',
  'CS-LIB-001': 'This asset does not exist or has been deleted.',
  'CS-LIB-002': 'An asset named "{name}" already exists. Use a different name.',
  'CS-LIB-003': 'Could not add to the asset library: the source canvas node or its media file is missing.',
  'CS-SKILL-001': '{message}',
  'CS-SKILL-002': '{message}',
  'CS-SKILL-003': '{message}',
  'CS-SKILL-004': '{message}',
  'CS-SKILL-005': '{message}',
  'CS-SKILL-006': '{message}',
  'CS-SKILL-007': '{message}',
  'CS-SKILL-008': 'Skill write failed; this import was not applied (temporary files were rolled back).',
  'CS-SKILL-009': 'Trash operation failed; the skill was not deleted.',
  'CS-SKILL-010': 'Import blocked by safety checks: a path outside the skill directory was detected. No files were written.',
  'CS-SHOT-003': '{message}',
  'CS-NET-012': 'The generated output is incomplete or failed verification (multiple attempts failed), so this result was discarded. Try again later; if it keeps happening, report it to DramaServer. Do not regenerate blindly — you may be charged twice.',
  'CS-NET-013': 'Download "{label}" timed out (not completed within {seconds} seconds) and was aborted. Please retry later, choose a smaller file, or use another source.',
  'CS-GEN-209': '{tool} timed out (no result within {seconds} seconds); its background task was cancelled automatically. You can try again later.',
  'CS-GEN-210': '{label} was generated successfully, but its result file could not be prepared; this output is unavailable. Do not regenerate immediately — you may be charged twice. Report it to DramaServer later.',
  'CS-GEN-211': 'The result file for {label} has expired and cannot be downloaded. It will not be regenerated automatically; start a new generation if you still need it.',
  'CS-GEN-212': 'The backend marked {label} as timed out ({detail}); no output was produced. Retrying unchanged will likely time out again: reduce reference images or shorten the duration first.',
  'CS-BILL-002': 'This generation would cost about {estimated} credits, but only {available} are available. Add credits or lower the settings (duration / resolution) before trying again.',
  requestFailedHttp: 'Service responded unexpectedly (HTTP {status}). Please try again later.',
  errorToastInternal: ' (internal error; see logs for details)',
}

/** 该字符串是否是字典里的 key（错误码或 extra）。 */
export function isStudioErrorKey(value: string): value is StudioErrorKey {
  return Object.prototype.hasOwnProperty.call(en, value)
}
