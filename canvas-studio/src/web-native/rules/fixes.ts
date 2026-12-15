/**
 * WN 规则的最小修法表（P1-2：让报错便宜且可行动）。
 *
 * ## 为什么要有它
 *
 * 预检失败是「模型写 HTML → 回执教它改 → 再写」的迭代回路，不是故障。回路跑得动
 * 的前提是回执里**直接给出怎么改**：只报「缺 N 个本地资产」或「WN-07 未通过」，
 * 模型要么猜、要么回去翻实现或长篇文档（真机 session-88feed01 的 34 分钟就是这么来的）。
 *
 * 所以每条规则至少一句**可执行的最小修法**，随 `errors` / `warnings` 回执一起返回：
 * `WN-xx 标签：详情 → 修法：……`。个别分支有更贴切的修法时，规则可在 `RuleOutcome.fix`
 * 里覆盖本表的默认文案（`preflight.ts` 先取 outcome.fix，再回退到这里）。
 *
 * 纯数据、无依赖：测试可以直接按规则 id 断言「每条 error 级规则都有修法」。
 */
export const RULE_FIX_HINTS: Readonly<Record<string, string>> = {
  'WN-01': '删掉外链，改用同目录相对路径或 data: 内联（图标/字体/图片都拷进镜页同目录；CSS url() 同样改本地）',
  'WN-02': '去掉不确定源与时钟驱动：动画改用 CSS @keyframes（可被 getAnimations()/seek 枚举），随机数换种子化 PRNG 或固定值，Date.now()/performance.now() 换帧号或 renderAt(t)',
  'WN-03': '字体只用 tokens.css 的 --wn-font-display / --wn-font-body（@font-face 随包字体已注入），删掉系统字体名、远程字体与外链字体',
  'WN-04': '把缺失文件拷进镜页同目录（路径相对 web-native/<shotId>/index.html），或改为 data: 内联；删掉指向不存在文件的引用',
  'WN-05': '把 body 的 data-canvas 改成与分镜一致的 `WxH`（如 1920x1080 / 1080x1920），或干脆不声明（按渲染窗口铺满）',
  'WN-06': '让有限动画总时长 ≥ 镜长的 60%：加长 animation-duration / 关键帧末态落在镜长 60% 之后，删掉无限循环或过短的动画',
  'WN-07': '文案与数字一律改 `<span data-bind="token">___</span>` + dataJson 同名键（只放标量）；删掉全部 {{token}} 模板残留；dataJson 补上缺的键、删掉页面没用的键',
  'WN-08': '去掉依赖时间/随机的实现：动画只用纯 CSS（或 renderAt(t) 纯函数），同一时间点 seek 两次像素必须完全相同',
  'WN-09': '删掉 <audio> 元素与所有 WebAudio 调用（new AudioContext 等）；声音只由 tts_narration / music_generation 经 web_render_timeline 后置混音，页面保持静音',
  'WN-10': '3D 脚本只暴露 `window.__wn3d = { buildReady, renderAt(t) }`，不要碰 currentTime / postMessage / Math.random / Date.now；renderer 固定 antialias:false，改 script 参数重传',
  'WN-11': 'SVG 表现属性（fill / stroke 等）里不要写 var()：颜色写进 style 属性或 CSS class，或改用字面值',
  'WN-12': '<svg> 里不要直接放 <div> 等 HTML 元素：叠 HTML 用 <foreignObject>，或把 HTML 移到 <svg> 外面',
  'WN-13': '想画满整条时 stroke-dasharray 的周期必须等于几何线长；否则改成与线长一致的 dasharray，或拆成短虚线',
  'WN-14': '按回执点名项改几何锚点：影子背向太阳（data-mech-to 移到杆底另一侧）、影子起点贴杆底、标签框别重叠、刻度与读数一一对应',
}

/** 某条规则的默认修法（未登记返回 undefined）。 */
export function ruleFixHint(id: string): string | undefined {
  return RULE_FIX_HINTS[id]
}
