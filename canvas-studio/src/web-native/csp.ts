/**
 * 镜页与 shell 页的 CSP（CV-500 · T-28 / 需求 §7.3）。
 *
 * ## 为什么这里不能抄一句 `default-src 'self'`
 *
 * H2 把用户 HTML 塞进 `sandbox="allow-scripts"`（**不给** `allow-same-origin`）的 iframe，
 * 它的 origin 是 **opaque（`null`）**。而 CSP 里的 `'self'` 在 opaque origin 下**匹配不到任何
 * URL** —— §7.3 的实测表（字体宽度差 + `naturalWidth`）：
 *
 * | CSP | 字体 | 图片 |
 * |---|---|---|
 * | 无 CSP | ✅ | ✅ |
 * | `default-src 'self' data: blob:` | ❌ 0 | ❌ 0 |
 * | `default-src 'self' …; script-src 'unsafe-inline'` | ❌ 0 | ❌ |
 * | `default-src http://host …; script-src 'unsafe-inline'` | ❌ 0（样式被拦） | ✅ |
 * | **显式分项（本文件 shotCsp）** | ✅ | ✅ |
 *
 * 所以镜页的宿主 origin 必须**写死成 `http://127.0.0.1:<port>`**，且
 * `style-src 'unsafe-inline'`（`@font-face` 在 `<style>` 里）与 `script-src 'unsafe-inline'`
 * （seek runtime 内联）缺一不可。
 *
 * ## 为什么还要 `connect-src 'none'`
 *
 * WN-01 只扫 `http(s)://`，扫不到 `fetch('/canvas-studio/...')` 这种相对路径。沙箱（opaque
 * origin）挡住了响应读取，`connect-src 'none'` 再把请求本身按死 —— 三道叠加才成立（§7.3）。
 */

import { throwError } from '../error-system.js'

/**
 * 只接受「回环 http + 端口」形态的 origin：这串会**原样进响应头**，不许有别的花样
 * （一个分号就能追加 `script-src 'unsafe-eval'`）。
 *
 * 用通用 `CS-USER-ERR` 而不是新增错误码：一是 `catalog.ts#SPECS` 是「只准减不准增」的棘轮，
 * 二是这条属于内部不变量（origin 由 `webNativeAuthority()` 拼出来，走到这里说明代码被改坏了），
 * 报给用户的那句话必须自己写清，模板化的 userMessage 反而更含糊。
 */
export function assertLoopbackOrigin(origin: string): string {
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/u.test(origin)) {
    throwError('CS-USER-ERR', {
      message: `CSP 的宿主 origin 必须是回环 http 形态（http://127.0.0.1:<port>），收到「${origin}」—— 这串要原样写进响应头，不允许夹带指令。`,
      detail: 'invalid csp origin',
    })
  }
  return origin
}

/**
 * 镜页 CSP（**显式分项**）。
 *
 * `frame-src 'none'`：镜页自己不该嵌任何 iframe（嵌了就是绕开沙箱的第二条路）。
 * `base-uri` / `form-action` 收死，避免相对路径被 `<base>` 改道。
 *
 * ## 为什么 `style-src` 必须带宿主 origin（2026-12-03 真机黑屏面里的第二个坑）
 *
 * 只写 `'unsafe-inline'` 只放行 `<style>` 与 `style=`，**不放行外部样式表** ——
 * 而镜页的 `tokens.css`（`--wn-*` 变量 + `@font-face`）正是 `<link rel=stylesheet>`。
 * 被拦之后 `var(--wn-color-muted)` / `var(--wn-font-body)` / `var(--wn-ease)` 全部失效：
 * 小字退化成近黑色、字体掉回系统栈、缓动退回 `ease` —— 画面「看着像对的」但每一处都偏。
 */
export function shotCsp(origin: string): string {
  const host = assertLoopbackOrigin(origin)
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    `style-src ${host} 'unsafe-inline'`,
    `font-src ${host}`,
    `img-src ${host} data: blob:`,
    `media-src ${host}`,
    "connect-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
}

/**
 * shell 页 CSP。它是**宿主自己拼的同源页**（不是用户 HTML），可以用 `'self'`；
 * 但它必须能嵌镜页 iframe ⇒ `frame-src` 指向宿主自己。
 */
export function shellCsp(origin: string): string {
  const host = assertLoopbackOrigin(origin)
  return [
    "default-src 'self'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    `frame-src ${host}`,
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
}

/** 一条断言用的口径：镜页 CSP 里**不许**出现 `default-src 'self'`（§7.3 硬要求）。 */
export function usesSelfAsDefault(csp: string): boolean {
  return /default-src\s+'self'/u.test(csp)
}
