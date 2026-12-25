# 逐镜 HTML 配方（网站推广片 · web-native 路线）

> 先读 `canvas-studio-creation/references/web-native-authoring.md` 的硬约束与骨架；本册只给网站推广片可直接抄的 CSS 配方。
> 原则：**每镜一个 HTML 页**（不是整片一页）；页面只做画面，旁白 / BGM / 字幕归后置混音。

## 1 一镜骨架（照抄后替换【】）

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>【S1-Sh1 · 定位钩子】</title>
<link rel="stylesheet" href="tokens.css">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; overflow: hidden; }
  body {
    width: 1920px; height: 1080px;
    font-family: var(--wn-font-body);
    color: var(--wn-color-fg);
    background: var(--wn-color-bg);
    -webkit-font-smoothing: antialiased;
  }
  .stage { position: absolute; inset: 0; animation: push 6s var(--wn-ease) both; }
  @keyframes push { from { transform: scale(1.06); } to { transform: scale(1); } }
</style>
</head>
<body data-canvas="1920x1080" data-shot-seconds="6">
  <div class="stage">
    <!-- 画面内容：文字一律 data-bind，素材一律 ./assets/… -->
  </div>
</body>
</html>
```

- `data-shot-seconds` 写这一镜的当前镜长（旁白先行后以故事板回写值为准；`web_write_shot_html` 缺省也取故事板当前镜长）。
- 动画秒数直接写这一镜的实测秒数（上例 6s 对应 6s 镜）；finite 动画总覆盖 ≥ 镜长 60%（WN-06）。
- 非 3D 镜**零 `<script>`**；不用 `Math.random()` / `Date.now()` / `setTimeout` / `requestAnimationFrame`；动画全部是 CSS `@keyframes` / `animation` / `transition`，可被 `getAnimations()` 枚举并 seek（WN-02 / WN-08）。
- 同一镜里动画层别太多：1 个主推近 + 1 组文字入场 + 1 组元素错峰就够，越多越容易错过节拍。

## 2 文案绑定（每镜必做）

页面上的每个字、每个数字都绑 `data-bind`，`dataJson` 与 HTML 放进**同一次** `web_write_shot_html`：

```html
<h1 class="line"><span data-bind="heroLine1">___</span></h1>
<h1 class="line"><span data-bind="heroLine2">___</span></h1>
<div class="stat"><span class="num" data-bind="statNum">___</span><span class="unit" data-bind="statUnit">___</span></div>
```

```json
{ "heroLine1": "把想法变成短片", "heroLine2": "一个网址就够了", "statNum": "30", "statUnit": "秒" }
```

- 占位符写 `___`（三个下划线）；token 只用字母 / 数字 / 点号（嵌套写 `hero.title`）；`dataJson` 只放字符串、数字、布尔。
- 绑到最内层纯文本元素上；不要写 `{{token}}`，也不要写死正文。
- 品牌名可以一个 token 绑多处（页眉页脚各一处）。

## 3 动画配方（可直接抄）

### R1 遮罩升行（标题 / 定位句）

```css
.line { overflow: hidden; height: 1.16em; margin: 0; font-family: var(--wn-font-display); font-size: 132px; font-weight: 700; line-height: 1.16; }
.line > span { display: block; transform: translateY(112%); animation: riseUp .9s var(--wn-ease) both; }
.line:nth-of-type(2) > span { animation-delay: .18s; }
@keyframes riseUp { to { transform: translateY(0); } }
```

### R2 字距收拢的小字（kicker / 品牌名）

```css
.kicker { font-size: 30px; letter-spacing: .5em; color: var(--wn-color-muted); animation: trackIn 1.1s var(--wn-ease) both; }
@keyframes trackIn { from { letter-spacing: .5em; opacity: 0; } to { letter-spacing: .16em; opacity: 1; } }
```

### R3 整镜缓慢推近（动作锚）

每个内容镜都留一层 `push`，时长 = 镜长，保证末段画面仍在动（WN-06 / 三帧预览的尾帧不空）：

```css
.stage { animation: push 6s linear both; }
@keyframes push { from { transform: scale(1.07); } to { transform: scale(1); } }
```

### R4 卖点 chips 错峰

```html
<li class="chip" style="--i:0"><span data-bind="chip1">___</span></li>
<li class="chip" style="--i:1"><span data-bind="chip2">___</span></li>
<li class="chip" style="--i:2"><span data-bind="chip3">___</span></li>
```

```css
.chip { list-style: none; padding: 14px 26px; border-radius: 999px; background: var(--wn-color-bg-layer); border: 1px solid var(--wn-color-accent); font-size: 34px; opacity: 0; animation: fadeUp .7s var(--wn-ease) both; animation-delay: calc(.55s + var(--i) * .14s); }
@keyframes fadeUp { from { opacity: 0; transform: translateY(26px); } to { opacity: 1; transform: translateY(0); } }
```

### R5 三张卡片依次点亮（能力 B / C 镜）

```css
.fcard { opacity: .28; transform: translateY(24px) scale(.98); animation: lit 1.4s var(--wn-ease) both; }
.fcard:nth-child(1) { animation-delay: .5s; }
.fcard:nth-child(2) { animation-delay: 1.1s; }
.fcard:nth-child(3) { animation-delay: 1.7s; }
@keyframes lit { to { opacity: 1; transform: translateY(0) scale(1); border-color: var(--wn-color-accent); } }
```

### R6 面板轮播（三块界面依次切换）

三块面板绝对定位叠放，同一段 keyframes + 各自延迟；总时长 = 镜长，延迟 = 第 i 块 × 镜长/3：

```css
.pv { position: absolute; inset: 0; opacity: 0; animation: panelShow 7.2s linear both; animation-delay: calc(var(--i) * 2.4s); }
@keyframes panelShow {
  0% { opacity: 0; transform: translateY(18px) scale(.98); }
  2.5% { opacity: 1; transform: translateY(0) scale(1); }
  31% { opacity: 1; transform: translateY(0) scale(1); }
  34% { opacity: 0; transform: translateY(-14px) scale(.98); }
  100% { opacity: 0; transform: translateY(-14px) scale(.98); }
}
```

- 每个面板只在自己那三分之一里亮：`0%` 必须写 `opacity: 0`（带延迟的面板在延迟期间用 `both` 填 0% 状态，否则会三块同时出现）。
- 面板里可以放 `<img src="./assets/pv1.png">` 或 `<video muted ...>`。

### R7 站点视频真实播放（首屏 / 演示面板）

```html
<div class="panel">
  <video class="site-video" src="./assets/site-demo.mp4" muted playsinline preload="auto"
         data-wn-start="2" data-wn-end="8" data-wn-delay="0.4" loop></video>
</div>
```

```css
.panel { position: absolute; left: 220px; top: 210px; width: 1480px; height: 640px; border-radius: 22px; overflow: hidden; box-shadow: var(--wn-shadow); opacity: 0; animation: fadeUp .8s var(--wn-ease) .2s both; }
.site-video { width: 100%; height: 100%; object-fit: cover; /* 仅当 .panel 与源视频同为 16:9；不同比例改 contain/分屏 */ display: block; }
```

- 必须 `muted`（WN-09）；片段用 `data-wn-start` / `data-wn-end` / `data-wn-delay`（源片秒）；不要靠 `autoplay`。
- 视频卡片不要盖住标题与 chips：16:9 首屏卡常用 `left: 120px; top: 300px; width: 1680px; height: 600px`，chips 放在卡上方或下方独立一行。
- **竖屏/异比例容器禁止 cover 硬裁**：16:9 素材放 9:16 时用完整原比例画框、上下留黑或分屏；禁止超尺寸 wrapper + 负偏移放大取局部（真机英文版 `.pan` 2560×1440、`left:-640; top:-300` 只剩原片 36%×37%），放大上限 1.25×，720p 原片不要放大到 2–4×。视频是画面主角，占主要视觉面积，不要缩成标题下的邮票小卡。
- 视频文件先 `web_attach_shot_asset({ shotId, nodeId, videoMode: "copy" })`；拿不到文件按 `references/site-assets.md` 改 `poster` 或纯排版。
- 叠层（底图 + 视频 + 透明 UI 层）的写法与前提见 `references/site-assets.md` 第 5 节。

### R8 证据数字卡（不能 JS 计数，就用揭幕）

```css
.stat { opacity: 0; transform: translateY(30px) scale(.94); animation: statIn 1s var(--wn-ease) .4s both; }
@keyframes statIn { to { opacity: 1; transform: translateY(0) scale(1); } }
.num { font-family: var(--wn-font-display); font-size: 240px; font-weight: 700; color: var(--wn-color-accent); line-height: 1; }
.unit { font-size: 56px; color: var(--wn-color-muted); margin-left: 16px; }
```

- 数字只来自官网事实表；出处句放在数字下方（也走 `data-bind`）。
- 没有可核对数字就删掉这一镜或改成「使用场景」镜，不编造。

### R9 CTA 收尾（网址 + 按钮 + logo）

```css
.cta { opacity: 0; animation: fadeUp .8s var(--wn-ease) .5s both; }
.cta-btn { display: inline-block; padding: 24px 56px; border-radius: 999px; background: var(--wn-color-accent); color: var(--wn-color-bg); font-size: 44px; font-weight: 700; animation: breathe 2.4s ease-in-out 1.4s both; }
@keyframes breathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.04); } }
```

## 4 WN 规则速查（预检报错先查这里）

| 规则 | 查什么 | 正确写法 |
|---|---|---|
| WN-01 | 网络引用 | 删掉 `http(s)://`、`@import` 远程、CDN 字体；素材一律 `./assets/…` |
| WN-02 / WN-06 | 时间驱动 / 动画覆盖 | 只用 CSS 动画；finite 动画撑到镜长 60% 以上；删 `rAF` / `setTimeout` / `Math.random` / `Date.now` |
| WN-03 | 字体 | 只用 `var(--wn-font-display)` / `var(--wn-font-body)`；删系统字体名与 `@font-face` |
| WN-04 | 本地资产 | 先 `web_attach_shot_asset` 再写 `src`；路径大小写逐字一致 |
| WN-05 | 画幅 | `body[data-canvas="1920x1080"]`（竖屏 `1080x1920`） |
| WN-07 | 变量绑定 | 每个 `data-bind` 键在 `dataJson` 里有值；占位写 `___`；不留 `{{token}}`；绑最内层纯文本 |
| WN-08 | seek 幂等 | 动画只由 CSS 时间驱动，不依赖事件回调改状态 |
| WN-09 | 音频 | 删 `<audio>` / `AudioContext`；`<video>` 必须 `muted`；声音交给 `web_render_timeline` |
| WN-11 / WN-12 / WN-13 | SVG 质量 warning | SVG 里用 `style="fill:var(--wn-color-accent)"` 或 CSS 类；不在 `<svg>` 里直接放 `<div>`；`stroke-dasharray` 等于线长 |

## 5 版式避坑（网站推广片高频）

- **全片主底**：选一个主底色贯穿全片，用强调色/构图/景别/动效区分段落；不要逐镜在浅底/深底之间硬切（真机中文版每镜翻转明暗底 → 风格跳）。若确需反白段落，只在章节边界最多 1–2 次并配统一转场。
- **首帧可见锚点**：入场动画不要全部从 `opacity:0` + 延迟开始；t=0 至少保留底色/框架/标题锚/主体一层可见，否则切点成黑帧（真机英文版 13 个切点全黑）。
- **版式原型轮换**：6 镜以上在统一设计系统下轮换 2–3 种版式原型，不要每镜都是 eyebrow + 大标题 + 卡片 + chips；母题来自字体/构图/色块/转场/声音，不要默认把词面画成线条（`A line` = 一句文案，不是线条）。
- **字幕/CTA 安全区**：横屏四周留 ≥5% 安全边距，竖屏顶部 14% / 底部 35% / 两侧 6%；长句提前拆短，字幕不单行溢出、不与按钮/主体重叠。
- **文字溢出**：先算再写——16:9 大字 132px 时每行 ≤12 字；长句拆两行手动 `<br>` 或两个 `<span>`，别指望自动换行。
- **颜色**：全部用 `var(--wn-color-*)`；要新颜色改 `tokens.css`，不在单镜硬编码。
- **竖屏（1080×1920）**：重新排版——单列布局，首屏卡 `left: 60px; width: 960px; height: auto`，chips 2×2 或竖排，底部留 220px 给平台 UI。
- **卡片别盖住导航**：首屏卡从 `top: 300px` 往下放；顶栏与角标各占自己的区域。
- **图别拉伸**：`img { object-fit: cover }` 或 `contain`，不要同时写死宽高与不设 `object-fit`。
- **末帧别空**：三帧预览的最后一帧必须还能看见主体与文案（靠 R3 推近或末段小动作）。
- **改稿循环**：`web_write_shot_html` 覆盖写同一 `shotId` → 定稿 `web_render_shot({ shotId, quality: "high" })` → `read_image` 看回执拼版图（一镜一次）；不先渲 `draft`。`web_preview_open` 是给用户看的弹层（回执只有地址、模型看不到图），不要拿它当自查。
