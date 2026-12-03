/**
 * CV-500 批 C3（2026-12-03）· **段指针的来源**（纯读盘，不写任何文件）。
 *
 * ## 解决什么
 *
 * `segmentRef`（`spec:<段id>`）只在 `scaffold_manifest({ specPath })` 分支被写回过 ——
 * 走 `scaffold_manifest({ title, ... })` 的片子和纯 web-native 的片子**永远没有段指针**。
 * 后果不是 UI 少一格，而是三件事同时失效：
 *
 * 1. `web_render_shot` 的绑定前置判据（`judgeShotCardPointer`）恒判「segmentRef 为空」⇒
 *    每镜渲完都跳过自动绑画布（真机 session-9fdc64e6 的 P1-1）；
 * 2. 画布的段产物虚拟格（`canvas-view` 读 `segmentRef`）永远空 ⇒ HTML 镜进不了托盘；
 * 3. 「对着这张卡说改一句」没有落点（R11 判据）。
 *
 * ## 为什么是「按序对位」而不是「造段」
 *
 * 宿主**不发明段**：段 id 必须来自真实事实源（`build/spec.json` 的 `sections`，或
 * `build/manifest.json` 的 `meta.segments`）。没有事实源时宁可留空 + 给一句可执行的
 * 下一步 —— 编一个 `spec:s1` 只会让「改这一段」改到不存在的屏上，比空指针更难查。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SegmentBrief } from './segment-binding.js'

/** 读 `build/spec.json` 的 sections（模型/工具写下的屏表），形状不合规按「没有」处理。 */
function fromSpecJson(projectDir: string): SegmentBrief[] | null {
  try {
    const parsed = JSON.parse(readFileSync(join(projectDir, 'build', 'spec.json'), 'utf8')) as unknown
    if (typeof parsed !== 'object' || parsed === null) return null
    const sections = (parsed as { sections?: unknown }).sections
    if (!Array.isArray(sections)) return null
    const briefs: SegmentBrief[] = []
    for (const entry of sections) {
      if (typeof entry !== 'object' || entry === null) continue
      const row = entry as Record<string, unknown>
      const id = typeof row.id === 'string' ? row.id.trim() : ''
      if (id === '') continue
      briefs.push({
        id,
        ...(typeof row.card === 'string' ? { card: row.card } : {}),
        ...(typeof row.label === 'string' ? { label: row.label } : {}),
        ...(typeof row.copy === 'string' ? { copy: row.copy } : {}),
      })
    }
    return briefs.length > 0 ? briefs : null
  } catch {
    return null
  }
}

/** 读渲后 manifest 的 `meta.segments`（spec 编译产物都带它；手写 manifest 可能没有）。 */
function fromManifest(projectDir: string): SegmentBrief[] | null {
  try {
    const parsed = JSON.parse(readFileSync(join(projectDir, 'build', 'manifest.json'), 'utf8')) as unknown
    if (typeof parsed !== 'object' || parsed === null) return null
    const segments = ((parsed as { meta?: { segments?: unknown } }).meta ?? {}).segments
    if (!Array.isArray(segments)) return null
    const briefs: SegmentBrief[] = []
    for (const entry of segments) {
      if (typeof entry !== 'object' || entry === null) continue
      const id = (entry as { id?: unknown }).id
      if (typeof id === 'string' && id.trim() !== '') briefs.push({ id: id.trim() })
    }
    return briefs.length > 0 ? briefs : null
  } catch {
    return null
  }
}

/**
 * 项目现有的段表（`spec.json` 优先 —— 它带 label/copy，卡面段行可读；manifest 只有 id）。
 * 两者都没有 ⇒ null（调用方据此给「如何建立段指针」的一句话，而不是编一个段）。
 */
export function readProjectSections(projectDir: string): SegmentBrief[] | null {
  return fromSpecJson(projectDir) ?? fromManifest(projectDir)
}
