/**
 * TTS 重复配音统一方案（2026-12-24）· 语音写入槽位决策（纯函数）。
 *
 * 把「一镜至多一条 active 配音节点」从文案口径变成写入层不变量：`generateSpeech`
 * 在合成前调用 {@link planSpeechWrite}，一次算出三态——
 * - `overwrite`：同镜重配 / 显式 `replaces`（`retryOf`）→ 原地覆盖现有节点；
 * - `reuse`：同镜同参数重复调用 → 直接复用现有节点（0 额度、0 新节点）；
 * - `append`：无镜通铺（或同镜尚无 active 配音）→ 新增节点。
 * 非法 `replaces` 目标（不存在 / 非配音 / 已作废 / 被取代）直接 `reject`。
 *
 * 不碰 `planSupersede`：音频不进版本取代链（D1 = A）。
 * 不动存量重复：同镜多候选只覆盖最新一条并 warning，其余保持原样（D2 = A）。
 */
import type { StudioCanvasNode } from './contracts/canvas.js'
import { isShotCard } from './contracts/canvas.js'

/** `generateSpeech` 的写入决策入参（只取与签名/槽位有关的部分）。 */
export interface SpeechWriteParams {
  readonly text: string
  readonly instructPrompt?: string
  readonly refaudio?: string
  readonly speed?: number
  readonly pitchSemitones?: number
  readonly shotNodeIds?: readonly string[]
  readonly retryOf?: string
}

/** 内容签名：同镜同参数幂等复用的判据。 */
export interface SpeechSignature {
  readonly text: string
  readonly instructPrompt: string
  readonly refaudioIdentity: string | undefined
  readonly speed: number | null
  readonly pitchSemitones: number | null
  readonly shotNodeIds: readonly string[]
}

/** 写入决策结果（判别联合）。 */
export type SpeechWritePlan =
  | { readonly action: 'reject'; readonly reason: string }
  | { readonly action: 'reuse'; readonly target: StudioCanvasNode; readonly warnings: string[] }
  | { readonly action: 'overwrite'; readonly target: StudioCanvasNode; readonly mode: 'explicit' | 'slot'; readonly warnings: string[] }
  | { readonly action: 'append'; readonly warnings: string[] }

/** 是否活跃配音节点（可作复用/覆盖目标）。 */
export function isActiveSpeechNode(node: StudioCanvasNode): boolean {
  return node.kind === 'audio' && node.toolName === 'tts_voiceover'
    && node.retired !== true && node.supersededBy === undefined
}

/** 节点当前修订标识（生成 id；老节点没有时退化为 url）。 */
export function speechRevisionOf(node: StudioCanvasNode): string {
  if (typeof node.generationId === 'string' && node.generationId.length > 0) return node.generationId
  return node.url ?? ''
}

/** 音色锚的稳定身份（`node:<id>@<revision>`）：同节点同版本身份一致，覆写后修订变则身份变。 */
export function speechAnchorIdentity(nodeId: string, revision: string): string {
  return `node:${nodeId}@${revision}`
}

/**
 * 把 refaudio 入参归一成稳定身份（缓存 key / 签名比较用）：
 * - `lib:<id>` / `local:<file>` 保持原样；
 * - 画布节点 id 或节点 `filename`（promote 句柄）→ `node:<id>@<revision>`；
 * - 其它外部句柄原样返回。
 */
export function stableRefaudioIdentity(refaudio: string | undefined, nodes: readonly StudioCanvasNode[]): string | undefined {
  if (refaudio === undefined) return undefined
  const raw = refaudio.trim()
  if (raw === '') return undefined
  if (raw.startsWith('lib:') || raw.startsWith('local:')) return raw
  const byId = nodes.find((node) => node.id === raw)
  if (byId !== undefined) return speechAnchorIdentity(byId.id, speechRevisionOf(byId))
  const byHandle = nodes.find((node) => node.kind === 'audio' && node.filename === raw)
    ?? nodes.find((node) => node.filename === raw)
  if (byHandle !== undefined) return speechAnchorIdentity(byHandle.id, speechRevisionOf(byHandle))
  return raw
}

/**
 * 解析后的 refaudio 来源 → 稳定身份（host-tools 算 narration 缓存 key 用）。
 * `sourceRef` 为画布节点 id / `lib:<id>`；裸句柄时按 {@link stableRefaudioIdentity} 兜底。
 */
export function refaudioIdentityOfResolution(
  resolved: { readonly value: string; readonly sourceRef: string | null },
  nodes: readonly StudioCanvasNode[],
): string {
  if (resolved.sourceRef !== null && resolved.sourceRef.startsWith('lib:')) return resolved.sourceRef
  if (resolved.sourceRef !== null) {
    const node = nodes.find((entry) => entry.id === resolved.sourceRef)
    if (node !== undefined) return speechAnchorIdentity(node.id, speechRevisionOf(node) || resolved.value)
  }
  return stableRefaudioIdentity(resolved.value, nodes) ?? resolved.value
}

/**
 * 节点的「绑镜集」：`sourceIds` 里的分镜卡 id（与托盘归镜同一份事实）。
 * 存量一条挂两镜的节点会得到两张卡 ⇒ 不命中单镜槽位（精确相等），按存量不动处理。
 */
export function speechShotSlotOf(node: StudioCanvasNode, nodes: readonly StudioCanvasNode[]): string[] {
  const shotIds = new Set(nodes.filter((entry) => isShotCard(entry)).map((entry) => entry.id))
  return [...new Set(node.sourceIds ?? [])].filter((id) => shotIds.has(id)).sort()
}

function promptRecordOf(node: StudioCanvasNode): Record<string, unknown> | undefined {
  if (typeof node.generationPrompt !== 'string' || node.generationPrompt.length === 0) return undefined
  try {
    const parsed: unknown = JSON.parse(node.generationPrompt)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

function textFieldOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function numberFieldOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 调用参数 → 内容签名。 */
export function speechSignatureOfParams(params: SpeechWriteParams, nodes: readonly StudioCanvasNode[]): SpeechSignature {
  return {
    text: params.text.trim(),
    instructPrompt: (params.instructPrompt ?? '').trim(),
    refaudioIdentity: stableRefaudioIdentity(params.refaudio, nodes),
    speed: params.speed ?? null,
    pitchSemitones: params.pitchSemitones ?? null,
    shotNodeIds: [...new Set(params.shotNodeIds ?? [])].sort(),
  }
}

/**
 * 节点落盘参数 → 内容签名（无法确定时返回 undefined ⇒ 按「不同」处理，宁重配不误复用）。
 * 旧卡态键 `txt_prompt`/`instruct_prompt` 与宿主新键 `prompt`/`system_prompt` 都认。
 */
export function speechSignatureOfNode(node: StudioCanvasNode, nodes: readonly StudioCanvasNode[]): SpeechSignature | undefined {
  const record = promptRecordOf(node)
  if (record === undefined) return undefined
  const rawText = textFieldOf(record.prompt) ?? textFieldOf(record.txt_prompt) ?? textFieldOf(node.lyrics)
  if (rawText === undefined) return undefined
  return {
    text: rawText.trim(),
    instructPrompt: (textFieldOf(record.system_prompt) ?? textFieldOf(record.instruct_prompt) ?? '').trim(),
    refaudioIdentity: stableRefaudioIdentity(textFieldOf(record.refaudio), nodes),
    speed: numberFieldOf(record.speed) ?? null,
    pitchSemitones: numberFieldOf(record.pitchSemitones) ?? null,
    shotNodeIds: speechShotSlotOf(node, nodes),
  }
}

/** 两个签名是否等价（全部字段一致）。 */
export function sameSpeechSignature(a: SpeechSignature, b: SpeechSignature): boolean {
  return a.text === b.text
    && a.instructPrompt === b.instructPrompt
    && a.refaudioIdentity === b.refaudioIdentity
    && a.speed === b.speed
    && a.pitchSemitones === b.pitchSemitones
    && a.shotNodeIds.length === b.shotNodeIds.length
    && a.shotNodeIds.every((id, index) => id === b.shotNodeIds[index])
}

/** 校验 `replaces`/`retryOf` 目标；合法返回 null，否则返回给模型看的原因。 */
export function validateSpeechTarget(node: StudioCanvasNode | undefined, id: string): string | null {
  if (node === undefined) {
    return `replaces 目标节点 ${id} 不存在（可能已被删除）——改传当前活跃配音节点 id，或省略 replaces 让同镜槽位自动覆盖。`
  }
  if (node.kind !== 'audio' || node.toolName !== 'tts_voiceover') {
    return `replaces 目标 ${id} 不是配音音频节点（kind=${node.kind}${node.toolName === undefined ? '' : `，toolName=${node.toolName}`}）；只能覆盖活跃的 tts_voiceover 配音节点。`
  }
  if (!isActiveSpeechNode(node)) {
    return `replaces 目标 ${id} 已作废或被取代，不能覆盖；请指向当前活跃配音节点，或省略 replaces。`
  }
  return null
}

function shotSetKey(ids: readonly string[]): string {
  return [...ids].sort().join('\u0000')
}

function slotDuplicateWarning(shotNodeIds: readonly string[], targetId: string, remaining: number): string {
  return `同一镜（${shotNodeIds.join('、')}）发现 ${String(remaining + 1)} 条 active 配音（存量重复）；`
    + `本次只原地覆盖最新一条 ${targetId}，其余 ${String(remaining)} 条未改动（守「不动历史数据」；`
    + '可用音频节点右键「作废」收起旧条）。'
}

/** 唯一写入决策点：同镜覆盖 / 同参数复用 / 新增 / 拒绝。 */
export function planSpeechWrite(nodes: readonly StudioCanvasNode[], params: SpeechWriteParams): SpeechWritePlan {
  if (params.retryOf !== undefined) {
    const target = nodes.find((node) => node.id === params.retryOf)
    const invalid = validateSpeechTarget(target, params.retryOf)
    if (invalid !== null) return { action: 'reject', reason: invalid }
    return { action: 'overwrite', target: target as StudioCanvasNode, mode: 'explicit', warnings: [] }
  }
  const wanted = [...new Set(params.shotNodeIds ?? [])]
  if (wanted.length === 0) return { action: 'append', warnings: [] }
  // 镜集精确相等才命中槽位（多镜共享/跨镜组合不自动覆盖，须显式 replaces）。
  const wantedKey = shotSetKey(wanted)
  const candidates = nodes.filter((node) => {
    if (!isActiveSpeechNode(node) || typeof node.url !== 'string' || node.url === '') return false
    return shotSetKey(speechShotSlotOf(node, nodes)) === wantedKey
  })
  if (candidates.length === 0) return { action: 'append', warnings: [] }
  const sorted = [...candidates].sort((a, b) => {
    const timeDiff = (b.createdAt ?? 0) - (a.createdAt ?? 0)
    return timeDiff !== 0 ? timeDiff : b.id.localeCompare(a.id)
  })
  const target = sorted[0] as StudioCanvasNode
  const warnings: string[] = []
  if (candidates.length > 1) warnings.push(slotDuplicateWarning(wanted, target.id, candidates.length - 1))
  const nodeSignature = speechSignatureOfNode(target, nodes)
  const wantedSignature = speechSignatureOfParams(params, nodes)
  if (nodeSignature !== undefined && sameSpeechSignature(nodeSignature, wantedSignature)) {
    warnings.push(`同镜同参数已有配音节点 ${target.id}，直接复用（0 额度，未重新合成；节点与文件路径不变）。`)
    return { action: 'reuse', target, warnings }
  }
  return { action: 'overwrite', target, mode: 'slot', warnings }
}

/**
 * 带镜重配时的血缘合并（D6）：旧 `sourceIds` 里的分镜卡全部换成本次新镜集，非分镜血缘保留。
 * 防「一条配音同时挂两镜」；无新镜时调用方不应调用（旧血缘原样保留）。
 */
export function mergeSpeechOverwriteSourceIds(
  previous: readonly string[],
  next: readonly string[],
  nodes: readonly StudioCanvasNode[],
): string[] {
  const shotIds = new Set(nodes.filter((node) => isShotCard(node)).map((node) => node.id))
  const out: string[] = []
  for (const id of [...previous.filter((id) => !shotIds.has(id)), ...next]) {
    if (!out.includes(id)) out.push(id)
  }
  return out
}
