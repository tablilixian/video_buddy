/**
 * seek runtime 注入（CV-500 · T-20）。
 *
 * ## 为什么在**路由下发时**注入，而不是写进镜页文件
 *
 * T-39 的写入通道把用户 HTML 原样落盘：它是创作者/LLM 的产物，diff 必须只反映「改了什么画面」。
 * 往里追加一段 60 行 runtime，会让每次改稿的 diff 都带上它，而且「脚本引用这个镜页 id」这种
 * 事实会被固化进磁盘文件 —— 镜页被复制/改名后就错了。
 *
 * 注入点放在 S1 放行路由（`route.ts`）的下发路径上：文件仍是一份纯页面，运行时按请求拼。
 * 预览弹层（T-27）与渲染窗口吃的是同一份下发结果，因此「预览看到的帧 = 成片帧」这条判据
 * 天然成立（同一段 runtime、同一条 seek 协议）。
 *
 * 幂等：探针/手工 staging 可能已经注入过一次（T-17 雪橇页就是），重复注入会让 `message`
 * 监听注册两次 ⇒ 一次 seek 回两个 ack ⇒ `judgeSeekAck` 取最后一个仍然通过，但 acks 计数
 * 会翻倍、`busy` 互斥被绕过。所以认标记跳过。
 */

import { seekRuntimeScript } from './render-seek.js'

/** 注入标记（属性形态，方便肉眼在 DevTools 里认出来）。 */
export const SEEK_RUNTIME_ATTR = 'data-wn-seek'

/** 3D 镜标记：镜页写 `data-wn-three` 声明「页内脚本会暴露 window.__wn3d」。 */
export const THREE_SCENE_ATTR = 'data-wn-three'

/** three IIFE 注入标记：注入后镜页里 `THREE` 全局可用（作者脚本靠它建场景）。 */
export const THREE_LIB_ATTR = 'data-wn-three-lib'

/** 这段页面的 seek runtime 是否已注入过。 */
export function hasSeekRuntime(html: string): boolean {
  return html.includes(SEEK_RUNTIME_ATTR)
}

/** 镜页是否声明了脚本驱动的 3D 场景（作者暴露 window.__wn3d）。 */
export function hasThreeScene(html: string): boolean {
  return new RegExp(`\\b${THREE_SCENE_ATTR}\\b(?:\\s*=|\s*>|\\s/)`, 'u').test(html)
}

/** 镜页是否含 `<video>`（逐帧渲染需对 video 做 currentTime seek；见 render-seek.ts `hasVideo`）。 */
export function hasVideoScene(html: string): boolean {
  return /<video\b/iu.test(html)
}

/** three IIFE 是否已注入过（幂等：重复注入会重复挂 THREE 全局、白付 1.25MB）。 */
export function hasThreeLib(html: string): boolean {
  return html.includes(THREE_LIB_ATTR)
}

/**
 * 把 seek runtime 注入一份 HTML 文本。
 *
 * 插在 `</body>` 之前（`<body>` 里的元素都已解析完，`getAnimations()` 才拿得到全部动画）；
 * 没有 `</body>`（片段页 / 大写标签的畸形页）就追加到末尾 —— 宁可晚一点也要注上，
 * 否则渲染窗口会一直等不到 ready 而超时。
 *
 * ## 3D 镜（脚本路）
 *
 * 镜页写 `data-wn-three` 声明页内脚本会暴露 `window.__wn3d = { buildReady, renderAt(t) }`。
 * 注入顺序有硬约束：**three IIFE 必须在作者脚本之前**——作者脚本里 `new THREE.WebGLRenderer()`
 * 需要 `THREE` 全局已存在；而 seek runtime 仍在 `</body>` 前（要等 DOM 解析完才能枚举动画）。
 * 所以 3D 镜的下发文本是：`three IIFE`（`<body>` 开头）→ 作者脚本 → `seek runtime`（`</body>` 前）。
 *
 * `threeIife` 缺省 = 不注入 three（调用方没提供产物、或镜页自带 THREE）。只有 `hasThreeScene`
 * 为真时才消费它，且 `hasThreeLib` 幂等跳过。**非 3D 镜输出与历史一字不变**（回归承诺）。
 */
export function injectSeekRuntime(html: string, shotId: string, threeIife?: string): string {
  const hasThree = hasThreeScene(html)
  let out = html

  if (hasThree && threeIife !== undefined && threeIife !== '' && !hasThreeLib(out)) {
    const libTag = `<script ${THREE_LIB_ATTR}="1">${threeIife}</script>\n`
    // 插在 <body ...> 开标签之后：作者脚本都在 body 内，保证 THREE 先于作者脚本可用。
    const bodyOpen = /\b<body\b[^>]*>/iu.exec(out)
    out = bodyOpen === null
      ? `${libTag}${out}`
      : `${out.slice(0, bodyOpen.index + bodyOpen[0].length)}\n${libTag}${out.slice(bodyOpen.index + bodyOpen[0].length)}`
  }

  if (hasSeekRuntime(out)) return out
  const hasVideo = hasVideoScene(out)
  const tag = `<script ${SEEK_RUNTIME_ATTR}="1">${seekRuntimeScript(shotId, hasThree, hasVideo)}</script>`
  const at = out.toLowerCase().lastIndexOf('</body>')
  if (at === -1) return `${out}\n${tag}\n`
  return `${out.slice(0, at)}${tag}\n${out.slice(at)}`
}
