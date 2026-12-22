/**
 * CV-510 · 故事板落地后的**局部修订**（`write_storyboard` 的 patch 模式核心）。
 *
 * ## 为什么需要它
 *
 * 故事板落地（state=executing）后整体重写被锁死 —— 那个锁是对的：`landed.sections`
 * 是 WAL 快照，画布分镜卡靠 `sbRef` 按当时定稿铸造，整体重写会让产物与规划脱钩。
 * 但"改一个镜头的时长 / 把一个 10s 镜拆成两段 9s"是真实的制作需求，旧实现把它们
 * 和整体重写同等对待，agent 只能绕道 manifest + 便签，故事板、画布卡、成片三处失配。
 *
 * 本模块把守卫从「状态」移到「操作类型」：整体重写继续锁，局部修订放行。
 *
 * ## 三条硬边界（拒收比改错重要）
 *
 * 1. **不能增删镜 / 改语义 ID** —— 只按已存在的 shot id 定位，找不到就报错，绝不猜。
 *    语义 ID 一次铸造永不复用（storyboard 工具说明），改了内容不改 ID。
 * 2. **白名单字段** —— 只有 duration / frames / visual / promptEn / audio /
 *    narrationRef / facesVisible / acceptance / segments 能改；其余字段一律不动。
 * 3. **不碰 landed 快照** —— 本函数只产 live sections；`amendments[]` 追加由调用方在
 *    落盘时完成（原快照保留可回溯）。
 *
 * 纯函数，可单测；不 import Host / registry / IO。
 */
import { throwError } from './error-system.js'
import './errors/catalog.js'
import { CODE_DURATION_POLICY, resolveShotDurationFromAudio } from './duration-policy.js'
import type {
  StoryboardSections,
  StoryboardShot,
  StoryboardSegment,
  StoryboardAsset,
} from './contracts/storyboard.js'

/** 一次局部修订可改的字段（白名单；未出现的键一律不改）。 */
export interface StoryboardShotPatch {
  readonly duration?: number
  readonly frames?: number
  readonly visual?: string
  readonly promptEn?: string
  readonly audio?: string
  readonly narrationRef?: string
  readonly facesVisible?: boolean
  readonly acceptance?: readonly string[]
  /** 一镜多段；改了它时 duration 自动取各段之和（除非调用方显式给了 duration）。 */
  readonly segments?: readonly StoryboardSegment[]
  /** CV-526：生成路线长镜头（>10s）理由。 */
  readonly longShotReason?: string
}

/** §07 素材条目的局部修订（只认 name 定位，只改 status）。 */
export interface StoryboardAssetPatch {
  readonly name: string
  readonly status: StoryboardAsset['status']
}

export interface StoryboardPatchInput {
  /** 目标 shot 的语义 id（`S1-Sh1`），必须在 §04 中存在。 */
  readonly shotId: string
  readonly shot?: StoryboardShotPatch
  /** §07 素材条目的 status 修订（按 name 定位；name 不存在即拒收）。 */
  readonly assets?: readonly StoryboardAssetPatch[]
}

/** 修订结果：新的 sections（不可变更新）+ 人读摘要（进回执）。 */
export interface StoryboardPatchResult {
  readonly sections: StoryboardSections
  readonly lines: readonly string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireFinitePositive(value: unknown, label: string): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) {
    throwError('CS-USER-ERR', { message: `${label} 必须是正有限数，收到 ${String(value)}`})
  }
  return Math.round(n * 100) / 100
}

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throwError('CS-USER-ERR', { message: `${label} 必须是非空字符串`})
  }
  return value
}

/** 白名单字段逐个校验 + 不可变构造新 shot；未出现的键原样保留。 */
function applyShotPatch(shot: StoryboardShot, patch: StoryboardShotPatch): StoryboardShot {
  let next: StoryboardShot = shot
  if (patch.duration !== undefined) {
    next = { ...next, duration: requireFinitePositive(patch.duration, `shot ${shot.id} 的 duration`) }
  }
  // RV-1211：frames 早在白名单里声明过，却一直没有应用分支 —— 声称能改、实际静默不改。
  if (patch.frames !== undefined) {
    if (!Number.isInteger(patch.frames) || patch.frames <= 0) {
      throwError('CS-USER-ERR', { message: `shot ${shot.id} 的 frames 必须是正整数，收到 ${String(patch.frames)}`})
    }
    next = { ...next, frames: patch.frames }
  }
  if (patch.visual !== undefined) {
    next = { ...next, visual: requireNonEmptyString(patch.visual, `shot ${shot.id} 的 visual`) }
  }
  if (patch.promptEn !== undefined) {
    next = { ...next, promptEn: requireNonEmptyString(patch.promptEn, `shot ${shot.id} 的 promptEn`) }
  }
  if (patch.audio !== undefined) {
    next = { ...next, audio: requireNonEmptyString(patch.audio, `shot ${shot.id} 的 audio`) }
  }
  if (patch.narrationRef !== undefined) {
    next = { ...next, narrationRef: requireNonEmptyString(patch.narrationRef, `shot ${shot.id} 的 narrationRef`) }
  }
  if (patch.facesVisible !== undefined) {
    if (typeof patch.facesVisible !== 'boolean') throwError('CS-USER-ERR', { message: `shot ${shot.id} 的 facesVisible 必须是 boolean`})
    next = { ...next, facesVisible: patch.facesVisible }
  }
  if (patch.longShotReason !== undefined) {
    const reason = typeof patch.longShotReason === 'string' ? patch.longShotReason.trim() : ''
    if (reason === '') throwError('CS-USER-ERR', { message: `shot ${shot.id} 的 longShotReason 必须是非空字符串（单一连续运镜 / 不切镜等理由）`})
    next = { ...next, longShotReason: reason.slice(0, 200) }
  }
  if (patch.acceptance !== undefined) {
    if (!Array.isArray(patch.acceptance)) throwError('CS-USER-ERR', { message: `shot ${shot.id} 的 acceptance 必须是数组`})
    const cleaned = [...new Set(patch.acceptance
      .filter((item): item is string => typeof item === 'string')
      .map(item => item.trim())
      .filter(item => item !== ''))].slice(0, 6).map(item => item.slice(0, 80))
    next = { ...next, acceptance: cleaned }
  }
  if (patch.segments !== undefined) {
    if (!Array.isArray(patch.segments) || patch.segments.length === 0) {
      throwError('CS-USER-ERR', { message: `shot ${shot.id} 的 segments 必须是非空数组`})
    }
    const segments: StoryboardSegment[] = patch.segments.map((raw, index) => {
      if (!isRecord(raw)) throwError('CS-USER-ERR', { message: `shot ${shot.id} 的 segments[${String(index)}] 不是对象`})
      const duration = requireFinitePositive(raw.duration, `segments[${String(index)}].duration`)
      const note = typeof raw.note === 'string' && raw.note.trim() !== '' ? raw.note.trim().slice(0, 200) : undefined
      return { index, duration, ...(note === undefined ? {} : { note }) }
    })
    const total = patch.duration === undefined
      ? Math.round(segments.reduce((sum, seg) => sum + seg.duration, 0) * 100) / 100
      : next.duration
    next = { ...next, segments, duration: total }
  }
  return next
}

/**
 * 2026-12-22 · audio-first 实测镜长锁（纯函数，返回拒收理由；null = 放行）。
 *
 * 仅对**存在已配旁白实测值**（`shot.narrationMeasuredSec > 0`，由 TTS 实测回写写入）的镜强制：
 * patch 后的镜长必须等于「实测 + 尾长，按帧向上取整」—— 禁止把实测镜长改回旧估算值
 * （改小会截旁白尾、改大留空白，且与旁白实测分叉）。没有实测值的镜不受影响。
 */
function measuredDurationRejectReason(original: StoryboardShot, updated: StoryboardShot): string | null {
  const measuredSec = original.narrationMeasuredSec
  if (typeof measuredSec !== 'number' || !(measuredSec > 0)) return null
  const expected = resolveShotDurationFromAudio(measuredSec, CODE_DURATION_POLICY)
  if (expected === undefined) return null
  if (Math.abs(updated.duration - expected) <= 0.05) return null
  return `镜 ${original.id} 的镜长已由旁白实测锁定：实测 ${measuredSec.toFixed(2)}s + 尾 ${CODE_DURATION_POLICY.tailSec.toFixed(1)}s = ${expected.toFixed(2)}s（audio-first 自动回写），`
    + `不能通过 patch 改成 ${updated.duration.toFixed(2)}s。要改镜长请重新配旁白（tts_narration 会按新实测自动写回故事板）。`
}

/**
 * 应用局部修订。返回新 sections；不改入参。
 *
 * @throws 目标 shot 不存在 / 字段值非法 / §07 素材 name 不存在 / 实测镜长被改回 —— 一律拒收，不"尽量理解"。
 */
export function applyStoryboardPatch(
  sections: StoryboardSections,
  input: StoryboardPatchInput,
): StoryboardPatchResult {
  const lines: string[] = []
  const sceneIndex = sections['04_storyboard'].scenes.findIndex(scene =>
    scene.shots.some(shot => shot.id === input.shotId))
  if (sceneIndex < 0) {
    throwError('CS-USER-ERR', { message: `找不到分镜 ${input.shotId}：局部修订只认已存在的语义 ID，不做模糊匹配，也不新增镜头`})
  }
  const scene = sections['04_storyboard'].scenes[sceneIndex]!
  const shotIndex = scene.shots.findIndex(shot => shot.id === input.shotId)
  const original = scene.shots[shotIndex]!

  let nextShots = scene.shots
  if (input.shot !== undefined) {
    const updated = applyShotPatch(original, input.shot)
    const reject = measuredDurationRejectReason(original, updated)
    if (reject !== null) throwError('CS-USER-ERR', { message: reject })
    nextShots = scene.shots.map((shot, i) => i === shotIndex ? updated : shot)
    lines.push(`分镜 ${input.shotId}：`, ...updatedLines(original, updated))
  }

  let nextScenes = sections['04_storyboard'].scenes
  if (nextShots !== scene.shots) {
    nextScenes = sections['04_storyboard'].scenes.map((s, i) =>
      i === sceneIndex ? { ...s, shots: nextShots } : s)
  }

  let nextAssets = sections['07_assets']
  if (input.assets !== undefined && input.assets.length > 0) {
    const byName = new Map(nextAssets.map(asset => [asset.name, asset]))
    for (const patch of input.assets) {
      const found = byName.get(patch.name)
      if (found === undefined) throwError('CS-USER-ERR', { message: `§07 素材「${patch.name}」不存在，拒绝修订（不做新增）`})
      if (patch.status !== 'ready' && patch.status !== 'pending' && patch.status !== 'waived') {
        throwError('CS-USER-ERR', { message: `§07 素材「${patch.name}」的 status 非法：${String(patch.status)}`})
      }
    }
    const patches = new Map(input.assets.map(patch => [patch.name, patch.status]))
    nextAssets = nextAssets.map(asset =>
      patches.has(asset.name) ? { ...asset, status: patches.get(asset.name)! } : asset)
  }

  const nextSections: StoryboardSections = {
    ...sections,
    '04_storyboard': { ...sections['04_storyboard'], scenes: nextScenes },
    '07_assets': nextAssets,
  }
  return { sections: nextSections, lines }
}

/** 回执用的差异摘要（从新旧 shot 逐字段比，避免重新跑一遍校验逻辑）。 */
function updatedLines(before: StoryboardShot, after: StoryboardShot): string[] {
  const out: string[] = []
  const fields: readonly (keyof StoryboardShot)[] = [
    'duration', 'frames', 'visual', 'promptEn', 'audio', 'narrationRef', 'facesVisible', 'acceptance', 'segments', 'longShotReason',
  ]
  for (const key of fields) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue
    if (key === 'segments' && after.segments !== undefined) {
      const segs = after.segments
      out.push(`  - segments 拆成 ${String(segs.length)} 段（${segs.map(s => String(s.duration)).join('+')}s，合计 ${String(after.duration)}s）`)
    } else {
      out.push(`  - ${String(key)} 已更新`)
    }
  }
  return out
}
