# 时间轴 helper 对照：Admuse `anim.js` → web-native 纯 CSS

> Admuse 的 `anim.js`（73 行，`VKAnim`）是页面里 `<script src="anim.js">` 用的时间轴工具，所有函数都是 `t` 的纯函数。
> 我们的 web-native 页面**禁止写脚本**（WN-02），时间轴必须能被 `getAnimations()` 枚举并逐帧 seek ——
> 所以不能把 `anim.js` 引进页面，只能把它的**函数语义翻译成 CSS 关键帧**，在**构建期**展开。
>
> 构建期实现：`canvas-studio/scripts/code-video/vk-anim.mjs`（`seg / ease / keys / steps / rand / type`，ESM）。
> 页面侧写法见 `web-native-authoring.md` §3；拍点规划见 `code-video-planning.md`。

## 函数对照表

| `anim.js` / `page.js` | 语义 | 页面里怎么写（纯 CSS） | 构建期怎么展开 |
|---|---|---|---|
| `clamp(x, a, b)` / `lerp(a, b, p)` / `mix(a, b, p)` | 数值裁剪 / 线性插值 | 无需直接写：插值交给 CSS 关键帧 | `vk-anim.mjs` 同名导出，转换器采样用 |
| `seg(t, a, b)` | `t` 在 `[a, b]` 的进度 0..1，之前 0、之后 1 | 拆成一条 `@keyframes`，`a` 对应起始百分比、`b` 对应结束百分比 | 用它求每个采样点的进度 |
| `ease.linear / in / out / inOut / smooth / outBack / outElastic / outBounce` | 8 条缓动曲线 | 能对应 `cubic-bezier` 的用缓动函数；`outElastic` / `outBounce` 用**多关键帧采样**逼近（不要硬写 cubic-bezier，形状不对） | 转换器按源 fps 采样 + RDP 简化成多关键帧 |
| `keys([[t, v], ...])` | 关键帧插值，值是数字或数组，第三项是进入该帧的缓动 | 一条 `@keyframes`，每个关键帧时间写成百分比；数值用 `translate / scale / opacity / letter-spacing` 等可动画属性 | 逐属性采样 → 合并时间点 → 输出 `transform` / 标量关键帧 |
| `keys(list, {smooth: true})`（Catmull-Rom） | 数组值平滑穿过关键帧（相机路径） | 用多关键帧（每 2–3 帧一个点）+ `linear` 逼近；CSS 没有 Catmull-Rom | 按帧采样后简化，容差控制点数 |
| `beat(t, beats)` / `level(t, VK_BEATS)` | 节拍脉冲 / 音乐电平 | 不能读外部 `beats.js`；把拍点时间换算成镜局部秒后，写成等间隔 `@keyframes`（如每拍 `scale(1→1.08→1)`） | 用 `beat-analyze` 结果生成关键帧时间表 |
| `type(text, t, start, cps)` | 打字机：从 `start` 秒起每秒 `cps` 个字 | 逐字 `<span>` + 每个 `span` 的 `visibility` 窗口（`step-end`）；或 `width` + `steps(n)` 遮罩 | 按 `start + i/cps` 生成每个字的时间窗口 |
| `rand(n)` | 按编号取稳定伪随机 0..1 | **不能写随机**（WN-02）；把需要的值在写镜前算好，写成固定坐标 / 固定延迟 | 构建期用 `rand(n)` 生成固定值再落进 CSS |
| `steps([[t, state], ...])`（`page.js`） | 离散状态切换 | 状态副本 + 各自 `visibility` 窗口（`animation-timing-function: step-end`），或 `step-end` 关键帧 | 转换器把状态切成时间区间，每段一个副本 |
| `from` / `to`（图层可见窗口） | 元素只在 `[from, to]` 可见 | `@keyframes lN-vis` + `animation: ... <duration>s step-end both` | 转换器生成离散可见窗口关键帧 |

## 为什么不做「页面内脚本通道」

- WN-02 静态禁源、WN-08 运行时 seek 幂等复核、WN-10 只允许 3D 镜的 `window.__wn3d = { buildReady, renderAt(t) }`；
  2D 镜再开一个 `anim.js` 通道等于把闸绕开，且会和注入的 seek runtime 抢 `currentTime`。
- 构建期展开（转换器 / `motion` 参数）产物仍是零脚本的纯 CSS，**产物可被 `getAnimations()` 枚举**，与现有渲染链路完全兼容。

## 写法示例（`keys` → 多关键帧）

源（Admuse 风格）：

```js
const x = keys([[0.5, 1620], [1.754, 1620 - 1450 * 1.25]]);
```

翻译成 CSS（关键帧百分比按镜时长 2.708s 换算，线性运动只留首尾两点）：

```css
@keyframes l2-tf {
  0% { transform: translate(1620px, -480px); }
  18.464% { transform: translate(1620px, -480px); }
  64.771% { transform: translate(-192.5px, -480px); }
  100% { transform: translate(-192.5px, -480px); }
}
.l2 { animation: l2-tf 2.708s linear both; }
```

曲线运动（如 `outBack` 弹出）会按源 fps 采样后简化成 8–15 个关键帧，肉眼与 `anim.js` 逐帧结果一致。
