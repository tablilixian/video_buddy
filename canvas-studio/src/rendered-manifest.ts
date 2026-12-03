/**
 * REQ-041 第 2 批（2026-11-25）· **渲后 manifest 落盘**（`build/manifest.json`）。
 *
 * ## 解决什么
 *
 * 段清单有两条读法：
 * ① `deliver/card.json` 的段指针（只有 standard/high 才写卡，draft 没有）；
 * ② 派生：`build/spec.json` + **`build/manifest.json`**（`segment-media.ts`
 *    的 `derivedRowsFromBuild`）。
 *
 * `build/manifest.json` 此前只在 `scaffold_manifest` / `patch_spec_section(writeTo)`
 * 时写，而**实际渲染的 manifest 是宿主 reconcile 之后的**：`normalizeManifestTiming`
 * 解析 `startAfter`、`expandGroups` 把组内百分比摊成画布坐标、`materializeManifestSources`
 * 把域内绝对路径换成同源 URL、alpha 标记给透明图轨写 `hasAlpha`、
 * `reconcileManifestVideoDurations` 按 ffprobe 真值改写 video 轨 `durationInFrames`。
 * 模型声明 125 帧、真值 3.0s ⇒ 校正成 90 帧后**切段边界整体前移**：派生读盘按旧帧窗
 * 算段，渲染按新帧窗出片 ⇒ 段行与真实产物错位（表现是「卡上这一段其实是隔壁那一段
 * 的画面」）。
 *
 * 所以渲染成功后宿主落盘一次「**渲了什么**」—— 派生读法一行不改，事实源从此一致。
 * 副作用如实记账：落盘的是**展开后**的 manifest，`groups` 这层写作者糖不会保留
 * （它本来就是「写作者糖」，渲染器/校验器/客户端都不认它）。
 *
 * ## 纪律
 *
 * - **只在渲染成功后写**：渲挂了的 reconciliation 结果不该覆盖用户手里的 manifest；
 * - **不抛**：写盘失败只回一句 note（成片已经好了，段清单退化为「少了 draft 段行」）；
 * - 不写画布、不动 `canvas.json`（D15）。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CompositionManifest } from './remotion/manifest.js'
import { diffOverwrittenTracks, droppedTracksNote } from './manifest-overwrite.js'
import { overrideTrackIds } from './segment-overrides-io.js'

/** `build/manifest.json` 的绝对路径（派生读盘与宿主落盘必须同一条路径）。 */
export function renderedManifestPath(projectDir: string): string {
  return join(projectDir, 'build', 'manifest.json')
}

/**
 * CV-500 批 C：**段级**渲染的 manifest 快照路径（`build/manifest-segment-<id>.json`）。
 *
 * 段渲染不许碰 `build/manifest.json` —— 那份文件是整片事实源，也是下一次渲染的输入；
 * 一段顶掉整份，后续所有派生（段清单、段媒体、时长断言）都按单镜帧窗算。
 * 文件名里的 id 只作区分用：非法字符一律换成 `-`，避免模型给的 id 带 `/` 或空格。
 */
export function renderedSegmentManifestPath(projectDir: string, manifestId: string): string {
  const safe = manifestId.replace(/[^A-Za-z0-9_-]/gu, '-').slice(0, 40)
  return join(projectDir, 'build', `manifest-segment-${safe === '' ? 'seg' : safe}.json`)
}

/**
 * 把**实际渲出去的那份** manifest 落盘。返回 `note` 表示没写成（原因），调用方
 * 把它并进回执，不要抛。`droppedNote` 是 P2-1（2026-11-27 审查）的丢轨点名：
 * 渲后快照整份覆盖 `build/manifest.json`，此前**不跑** `diffOverwrittenTracks` ——
 * 模型手改 manifest 加的轨会被静默冲掉，`droppedTracksNote` 全程不响（它只护
 * scaffold/patch 的 `writeManifestFile`）。这里照抄同一套点名，override 轨豁免
 * （它们的住所在 `build/overrides/`，本来就该被快照剔掉）。
 */
export function writeRenderedManifest(input: {
  projectDir: string
  manifest: CompositionManifest
  /**
   * CV-500 批 C：`segment` = 这次渲的是一段，快照落 `build/manifest-segment-<id>.json`，
   * **不动** `build/manifest.json`（整片事实源）。缺省 `film`。
   */
  scope?: 'film' | 'segment'
}): { path: string; note?: string; droppedNote?: string } {
  const path = input.scope === 'segment'
    ? renderedSegmentManifestPath(input.projectDir, input.manifest.id)
    : renderedManifestPath(input.projectDir)
  let previous: string | undefined
  try {
    previous = readFileSync(path, 'utf8')
  } catch {
    previous = undefined
  }
  const nextJson = JSON.stringify(input.manifest, null, 2)
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${nextJson}\n`, 'utf8')
    const droppedNote = droppedTracksNote(diffOverwrittenTracks(previous, nextJson), {
      exempt: overrideTrackIds(input.projectDir),
    })
    return { path, ...(droppedNote === '' ? {} : { droppedNote }) }
  } catch (cause) {
    return { path, note: `渲后 manifest 落盘失败（${cause instanceof Error ? cause.message : String(cause)}）：段清单将退回上一版帧窗` }
  }
}
