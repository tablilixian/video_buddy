/**
 * 移植署名 · HyperFrames（https://github.com/heygen-com/hyperframes，Apache-2.0）
 * 上游路径：packages/core/src/runtime/filmBridge.ts
 * 上游 commit：740b389（v0.10.4）
 * 本文件为定向移植/同构改写，非逐字节复制；对账见
 * docs/plans/HTML原生渲染路线-需求文档-20261201.md §13-E。
 */
/**
 * web-native 的 shell 页（CV-500 · T-13）。
 *
 * ## 为什么必须多一层 shell 页
 *
 * H2 要求用户 HTML 跑在 `sandbox="allow-scripts"`（**不给** `allow-same-origin`）的 iframe 里。
 * 但宿主只能对**顶层** `webContents` 做 `executeJavaScript` / `capturePage`，而顶层若是用户
 * HTML，它就是一个同源页面 —— LLM 写的 JS 可以直接打 `/canvas-studio/**` 写接口（WN-01 只扫
 * `http(s)://`，扫不到 `fetch('/canvas-studio/...')` 这种相对路径）。
 *
 * 所以顶层是**宿主自己拼的**同源 shell 页，用户 HTML 只作为它内部的一个 opaque origin iframe
 * 存在。宿主 ↔ 镜页之间唯一的通道是 shell 页转发 postMessage：宿主 `executeJavaScript` 调
 * `window.__wn.seek(...)`，shell 页转给 iframe，iframe 按 T-10 的 ack 协议回话。
 *
 * ## 几何为什么要在这里先量一次
 *
 * H3 的判据是 `innerWidth === 画幅`。`innerWidth` 是**页面自己的视口宽**，宿主侧拿不到
 * （`webContents` 没有这个 API），只能进页面读。而 iframe 的视口宽又取决于 shell 页的
 * `100vw` 与窗口 zoomFactor 的除法关系 —— 链路上任何一环错（body 有滚动条、iframe 有
 * border、`100vw` 被写成 `100%`）都会让镜页按错误画幅渲染，画面被裁或被缩。
 * 这个量必须**由页面自己报回来**，不能在宿主侧「推算」。
 */

import { SEEK_MESSAGE } from './render-seek.js'

export interface ShellPageOptions {
  /** 镜页在 S1 放行路由下的 URL（`/canvas-studio/web-native/<pid>/<sid>/index.html`）。 */
  readonly shotUrl: string
  readonly shotId: string
  /** 画幅（CSS px）。iframe 会被显式钉成这个尺寸，不依赖 `100vw` 的推断。 */
  readonly canvas: { readonly width: number; readonly height: number }
}

/**
 * shell 页的内联桥接脚本。
 *
 * 写作纪律（本仓铁律）：模板串里不出现反引号与 `${`，全部用 `+` 拼接。
 * 这段脚本只做五件事，**不碰镜页 DOM**（H2 下也碰不到）：
 * 1. `seek` —— 转发给 iframe 并等 ack（页内 1ms 轮询，见 T-10 的 D-14）；
 * 2. `geometry` —— 回报 shell 页与 iframe 的视口尺寸、DPR；
 * 3. `ready` —— iframe 首帧脚本是否已上线；
 * 4. `probeFonts` —— 让镜页自报字体是否真的加载（跨 origin 时父页 `document.fonts` 查不到子帧）；
 * 5. **双向中继** —— 弹层预览（T-27）的父窗口既不是宿主也不是镜页，它只认识这一层：
 *    父窗口发来的 `seek` 要往下递给镜页，镜页回的 `ack`/`ready` 要往上转给父窗口。
 *    此前只做了「收」没做「转」，预览侧 `ackCount` 恒 0（拖动与播放全部失效）。
 */
export function shellBridgeScript(shotId: string): string {
  return '(function () {\n'
    + '  var SHOT_ID = ' + JSON.stringify(shotId) + ';\n'
    // 只留**最后一条** ack 与总数，不再累积数组：预览拖几分钟就能攒上万条（无界增长），
    // 而消费侧只关心「我这一帧的 ack 到了没有」。
    + '  var LAST = null;\n'
    + '  var COUNT = 0;\n'
    + '  var READY = false;\n'
    + '  var frame = document.getElementById("shot");\n'
    + '  function json(v) { try { return JSON.stringify(v) } catch (e) { return "" } }\n'
    // 每次现取 contentWindow：iframe 重载后旧引用会指向死窗口。
    + '  function shotWindow() { return frame ? frame.contentWindow : null }\n'
    + '  function deliver(d) { var w = shotWindow(); if (w) { w.postMessage(d, "*") } }\n'
    + '  addEventListener("message", function (event) {\n'
    // 不校验 event.origin：opaque origin 下它恒为 "null"，校验等于没校验；用 shotId 认来源。
    + '    var d = event.data;\n'
    + '    if (!d || d.shotId !== SHOT_ID) return;\n'
    // 镜页 → 本页：记进 ACKS/READY（宿主的 __wn.seek 等它），并**向上**转给弹层父窗口。
    // 收集这一侧**不按 event.source 过滤**：渲染链路的判据是「有没有 ack」，不是「谁发的」，
    // 多一道来源判断只会在个别 webContents 形态下把 ack 吞掉、让渲染等满 15s 超时。
    + '    if (d.type === "' + SEEK_MESSAGE.ack + '") {\n'
    + '      COUNT += 1; LAST = d;\n'
    + '      try { if (parent !== window) { parent.postMessage(d, "*") } } catch (e) {}\n'
    + '      return;\n'
    + '    }\n'
    + '    if (d.type === "' + SEEK_MESSAGE.ready + '") {\n'
    + '      READY = true; try { if (parent !== window) { parent.postMessage(d, "*") } } catch (e) {}\n'
    + '      return;\n'
    + '    }\n'
    // 弹层父窗口 → 本页：**向下**递给镜页（宿主走 __wn.seek，不经过这里）。
    // 只认 parent 这一个来源：页面里若还有别的 iframe，它不该能指挥镜页跳帧。
    + '    if (d.type === "' + SEEK_MESSAGE.seek + '" && event.source === parent) { deliver(d) }\n'
    + '  });\n'
    + '  window.__wn = {\n'
    + '    geometry: function () {\n'
    + '      var box = frame ? frame.getBoundingClientRect() : { width: 0, height: 0 };\n'
    + '      return json({\n'
    + '        innerWidth: window.innerWidth, innerHeight: window.innerHeight,\n'
    + '        dpr: window.devicePixelRatio,\n'
    + '        iframeWidth: Math.round(box.width), iframeHeight: Math.round(box.height)\n'
    + '      });\n'
    + '    },\n'
    + '    ready: function () { return READY ? "1" : "" },\n'
    // 等 ack 必须在页内轮询：宿主侧 20ms 粒度轮询会把每帧成本抬高 8ms（T-10 实测 D-14）。
    + '    seek: function (frameNo, timeMs, warmup) {\n'
    + '      return new Promise(function (resolve) {\n'
    + '        if (!shotWindow()) { resolve(""); return; }\n'
    + '        var before = LAST;\n'
    + '        deliver({ type: "' + SEEK_MESSAGE.seek + '", shotId: SHOT_ID,\n'
    + '          frame: frameNo, timeMs: timeMs, warmup: warmup === true });\n'
    + '        var timer = setInterval(function () {\n'
    // 只认**帧号对得上**的那条 ack。旧写法「数量变多就 resolve」有一处致命后果：
    // 某一帧 seek 超过 15s 超时后，它的迟到 ack 会让**下一帧**立刻 resolve，而下一帧的
    // 真 ack 又留给再下一帧 —— 从那一刻起整片每一帧都错位一帧，且 `judgeSeekAck` 只会
    // 报「帧号不符」，排查时看不出根因。
    + '          if (LAST !== before && LAST && LAST.frame === frameNo) { clearInterval(timer); resolve(json(LAST)); }\n'
    + '        }, 1);\n'
    + '        setTimeout(function () { clearInterval(timer); resolve("") }, 15000);\n'
    + '      });\n'
    + '    },\n'
    + '    acks: function () { return String(COUNT) }\n'
    + '  };\n'
    + '})();\n'
}

/** shell 页 HTML（无外部依赖，纯字符串）。 */
export function shellPageHtml(options: ShellPageOptions): string {
  const { shotUrl, shotId, canvas } = options
  // 显式 px 而不是 100vw：`100vw` 含滚动条宽（即便 overflow:hidden，某些缩放下仍会被算进去），
  // 而 H3 的判据是「innerWidth 严格等于画幅」——差 1px 就得整片重渲。
  return '<!DOCTYPE html>\n'
    + '<html lang="zh-CN"><head><meta charset="UTF-8">\n'
    + '<title>web-native shell</title>\n'
    + '<style>\n'
    + '  html, body { margin: 0; padding: 0; background: #000; overflow: hidden; }\n'
    + '  #shot { display: block; border: 0; width: ' + String(canvas.width) + 'px; height: '
    + String(canvas.height) + 'px; }\n'
    + '</style>\n'
    + '</head><body>\n'
    // allow-scripts 但**不给** allow-same-origin：opaque origin，反打同源接口被 CORS 拦死（H2）。
    + '<iframe id="shot" sandbox="allow-scripts" src="' + escapeHtml(shotUrl) + '"></iframe>\n'
    + '<script>' + shellBridgeScript(shotId) + '</script>\n'
    + '</body></html>\n'
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
}
