/**
 * `blend` 字段的唯一写样式出口（CV-477，2026-11-28 审查批）。
 *
 * 事实：渲染器 `@remotion/web-renderer` 4.0.535 **从不解析** `mix-blend-mode`
 * （dist 全文 0 命中；对照组 transform 97 / borderRadius 93 命中——探针没坏）。
 * ⇒ `TrackBlend` 的 5 档没有任何一档能生效（normal 除外，等于无）。
 *
 * 此前 7 处组件各自裸写 `mixBlendMode`，`validateManifest` 又对合法值放行零告警
 * ——模型设了任何一档都得不到效果且**没有任何一方告诉它**，正是本仓反复治理的
 * 「契约字段静默失效」。本模块收口后：
 *  - 渲染层经 `blendStyle()` 唯一出口（升级渲染器后把 `BLEND_SUPPORTED` 翻 true
 *    即整体生效，不需要再动 7 处组件）；
 *  - 校验层（manifest.ts）对非 normal 值出「已忽略」warning（与 plate/background
 *    同族口径）——不再静默。
 *
 * ⚠️ 不要动 `components/Root.tsx` 的两处裸 `mixBlendMode`：那是 `meta.look.vignette`
 * （multiply）/ `meta.look.grain`（overlay）的**内建 look 视觉**，不是模型可设字段；
 * 它们当前是普通 alpha 叠加（观感偏灰/偏浮），改动会造成成片像素回归（CV-477 的
 * md5 红线）。仓库结论文档 `docs/plans/渲染能力边界与修复清单-20261030.md` §3.1。
 */

import type { CSSProperties } from 'react'
import type { TrackBlend } from './manifest.js'

/** 实测 4.0.535 不解析 mix-blend-mode ⇒ 关闸。渲染器升级支持后翻 true。 */
export const BLEND_SUPPORTED = false

/** 仅供测试翻转（证明闸是活的、不是恒空函数）；生产代码不许调用。 */
let blendSupportedForTests: boolean | undefined
export function setBlendSupportForTests(value: boolean): void {
  blendSupportedForTests = value
}

/**
 * blend 字段 → style。不支持时恒返回 `{}`（成片像素与「没设 blend」完全一致）；
 * 支持后非 normal 才写 `mixBlendMode`。
 */
export function blendStyle(b: TrackBlend | undefined): CSSProperties {
  const supported = blendSupportedForTests ?? BLEND_SUPPORTED
  if (supported !== true) return {}
  if (b === undefined || b === 'normal') return {}
  return { mixBlendMode: b }
}
