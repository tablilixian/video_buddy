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

/** 这段页面的 seek runtime 是否已注入过。 */
export function hasSeekRuntime(html: string): boolean {
  return html.includes(SEEK_RUNTIME_ATTR)
}

/**
 * 把 seek runtime 注入一份 HTML 文本。
 *
 * 插在 `</body>` 之前（`<body>` 里的元素都已解析完，`getAnimations()` 才拿得到全部动画）；
 * 没有 `</body>`（片段页 / 大写标签的畸形页）就追加到末尾 —— 宁可晚一点也要注上，
 * 否则渲染窗口会一直等不到 ready 而超时。
 */
export function injectSeekRuntime(html: string, shotId: string): string {
  if (hasSeekRuntime(html)) return html
  const tag = `<script ${SEEK_RUNTIME_ATTR}="1">${seekRuntimeScript(shotId)}</script>`
  const at = html.toLowerCase().lastIndexOf('</body>')
  if (at === -1) return `${html}\n${tag}\n`
  return `${html.slice(0, at)}${tag}\n${html.slice(at)}`
}
