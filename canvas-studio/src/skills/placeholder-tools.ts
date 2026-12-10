/**
 * Canvas Studio 占位工具集 —— **已清空**（subtitle_burn 转正）。
 *
 * 沿革：曾有三个占位工具拦截上游 skill 期望但 canvas-studio 不具备的能力：
 * - `music_generation` → CV-125 转正（Drama txt2audio，见 host-tools.ts）；
 * - `tts_voiceover` → CV-271 转正（Drama txt2speech / VoxCPM2，见 host-tools.ts）；
 * - `subtitle_burn` → 转正（Host 侧 ffmpeg + libass 硬烧，见 host-tools-subtitle.ts /
 *   subtitle-burn.ts）。
 *
 * `createPlaceholderTools()` 保留空实现，是因为装配处 `index.ts` 仍调用它并展开注册 ——
 * 返回空数组即零注册，删函数会破坏那个调用点。注释与函数都留着，是为了让「占位是负债，
 * 转正是目标」这条历史在代码里可读，避免后来者以为这里漏了实现。
 *
 * 工具名 `subtitle_burn` 在 tool-registry.test.mjs 的名单里仍在（从占位位挪到真实位），
 * 工具总数不变。
 */

/** 已无占位工具，返回空数组（装配处展开注册零条）。 */
export function createPlaceholderTools(): [] {
  return []
}
