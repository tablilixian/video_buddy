# code video 通用配方（无模板时照抄）

> **什么时候用**：选型表（`code-video-templates/README.md`）里**没有**画面匹配的模板时——
> 要**图 / 表 / 时间线 / 剖面 / 实拍 / 引文**，或者这一镜的结构根本不是「一句话砸出来」。
>
> **先查再写**：`node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --keyword <词>`
> 查得到就别自写；查不到再看这一页。**硬套文字模板是不硬套纪律的破口**（`code-video-planning.md` §0.2 第 7 条）。
> 已有 6 个通用版式模板（图表 / 时间线 / 分屏 / 步骤 / 终端 / 图文，`origin: rewritten`）：能用模板就用模板；
> 这一页给的是**模板没有的形状**（折线、进度条、引文、剖面…）的配方。

## 1 自写镜的五条硬约束

| # | 约束 | 怎么落地 |
|---|---|---|
| 1 | **色板字体整片统一** | 只用 `var(--wn-color-*)` 与 `var(--wn-font-display/body)`；要自定义色就整片一起改（§0.2 第 4 条） |
| 2 | **动效强度服从全片梯度** | 讲事实/数据的镜一律**弱动效**：淡入 + 位移 ≤48px，**不要**巨字横穿 / 满屏斜纹（§0.2 第 3 条） |
| 3 | **动作撑到镜尾** | 至少一条 finite 动画的结束时间落在镜时长 60% 之后（WN-06）；用 `code-video-retime.mjs --audit` 查空拍 |
| 4 | **文案全走 data-bind** | 每个数字与文案一个 `data-bind` 键 + `dataJson` 同名键；`{{token}}` 永远不会被注入（WN-07） |
| 5 | **版面不出画幅** | 排版用 flex / grid 均分，**别手写 `left` 偏移**；偏移算错就把元素顶出画幅、字被裁掉半个，而静态预检（WN 规则）查不出来——**只能出帧看** |

## 2 配方 A：图片位 + 图注 + 出处

```html
<div class="slot"><img class="pic" src="./assets/photo.png" alt=""></div>
<p class="caption" data-bind="fig.caption">___</p>
<p class="source" data-bind="fig.source">___</p>
```
```css
.slot { position: absolute; left: 110px; top: 210px; width: 860px; height: 560px;
        border: 3px dashed var(--wn-color-muted); border-radius: 16px; overflow: hidden; }
.pic { width: 100%; height: 100%; object-fit: cover; display: block; }
.caption { position: absolute; left: 110px; top: 800px; width: 860px; margin: 0;
           font-size: 30px; line-height: 1.5; }
.source  { position: absolute; left: 110px; top: 880px; width: 860px; margin: 0;
           font-size: 26px; color: var(--wn-color-muted); }
```

- **先有图再写页面**：素材走 `web_attach_shot_asset`（见 §6），拿到 `./assets/xxx.png` 再写 `src`。
- **图注与出处是硬要求**：有图必配图注；引用的资料必写出处（科普片的可信度全在这两行）。没有素材就用纯 CSS 占位框，别引不存在的文件（WN-04）。

## 3 配方 B：纯 CSS 图表

### B1 柱状图

```html
<div class="col"><span class="val" data-bind="d.v1">___</span><span class="bar" style="height: 62%;"></span><span class="lab" data-bind="d.l1">___</span></div>
```
```css
.plot { position: absolute; left: 110px; right: 110px; bottom: 200px; height: 460px; display: flex; justify-content: space-between; align-items: flex-end; }
.col  { position: relative; width: 260px; height: 460px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
.bar  { width: 200px; transform-origin: bottom center;
        background: linear-gradient(180deg, var(--wn-color-accent), var(--wn-color-accent-2));
        animation: grow .9s var(--wn-ease) .45s both; }
@keyframes grow { from { transform: scaleY(0); } to { transform: scaleY(1); } }
```

> 柱高是**百分比**（相对 460px 的柱区），改占比改 `height` 即可；柱区必须有确定高度，否则百分比失效。**多根柱子用 flex 均分，别手写 `left` 偏移**（第 5 条硬约束）；完整可用版见 `code-video-templates/rewritten-chart-bar.html`。

### B2 折线图（趋势）

```html
<svg class="line-chart" viewBox="0 0 1200 420" preserveAspectRatio="none" aria-hidden="true">
  <polyline class="trend" points="0,320 300,240 600,270 900,140 1200,90"></polyline>
  <g class="pts"><circle cx="0" cy="320" r="10"></circle><circle cx="300" cy="240" r="10"></circle></g>
</svg>
```
```css
.trend { fill: none; stroke: var(--wn-color-accent); stroke-width: 6; stroke-linecap: round;
         stroke-dasharray: 1400; stroke-dashoffset: 1400; animation: draw 1.6s var(--wn-ease) .4s both; }
@keyframes draw { to { stroke-dashoffset: 0; } }
.pts circle { fill: var(--wn-color-accent); }
```

- SVG 里**不要用 `var()` 写表现属性**（WN-11 会判红）：颜色写在 CSS 里（`.trend { stroke: … }`）。
- `stroke-dasharray` 的长度要与路径实长相当（WN-13），否则线画不满/画过头。
- **折线的点是数据**：坐标要按真实数值换算，别随手编（`knowledge-sources.md` 的事实核查覆盖这一步）。

### B3 进度条

```css
.track { position: absolute; left: 110px; top: 640px; width: 1200px; height: 28px;
         background: var(--wn-color-bg-layer); border-radius: 999px; overflow: hidden; }
.fill  { display: block; height: 100%; width: 0; background: var(--wn-color-accent);
         border-radius: 999px; animation: fillBar 1.4s var(--wn-ease) .5s both; }
@keyframes fillBar { from { width: 0; } to { width: 78%; } }
```

> 进度条的终点宽度**要跟旁白里的数字一致**（旁白说 78% 就画 78%）；文案里的数字仍走 `data-bind`。

## 4 配方 C：时间线

```html
<div class="rail"></div>
<div class="node"><span class="dot"></span><span class="when" data-bind="t.time">___</span><span class="what" data-bind="t.text">___</span></div>
```
```css
.rail { position: absolute; left: 160px; right: 160px; top: 620px; height: 4px;
        background: var(--wn-color-muted); opacity: .5; transform-origin: left center;
        animation: growX 1.6s var(--wn-ease) .5s both; }
.dot  { position: absolute; left: 0; top: -14px; width: 32px; height: 32px; border-radius: 50%;
        background: var(--wn-color-accent); animation: pop .6s var(--wn-ease) .6s both; }
.when { position: absolute; bottom: 72px; font-family: var(--wn-font-display); font-size: 46px; font-weight: 700; color: var(--wn-color-accent); }
.what { position: absolute; top: 60px; width: 380px; font-size: 30px; line-height: 1.5; }
```

- **节点数固定 3–4 个**：多了字就挤、少了信息就薄；多于 4 个改用竖排时间线或拆镜。
- 时间**必须来自核查过的史实**（`knowledge-sources.md`）；时间线是最容易被编造的版式。
- 完整可用版见 `code-video-templates/rewritten-timeline.html`。

## 5 配方 D：引文 / 对比块

```html
<blockquote class="quote" data-bind="q.text">___</blockquote>
<p class="quote-by" data-bind="q.by">___</p>
```
```css
.quote { position: absolute; left: 200px; top: 380px; width: 1100px; margin: 0;
         padding-left: 48px; border-left: 8px solid var(--wn-color-accent);
         font-family: var(--wn-font-display); font-size: 56px; line-height: 1.4; }
.quote-by { position: absolute; left: 248px; top: 660px; margin: 0; font-size: 30px; color: var(--wn-color-muted); }
```

- **引文必须逐字**：加引号的内容要么原文，要么明确改写（别把改写当引文）。
- **对比块**（A vs B / 前 vs 后）用 `rewritten-split-compare.html`，不要自己拼两个框——那正是真机 2026-12-21
  「每镜各拼一个」的病根（整片像 4 个片头）。

## 6 素材接入（`web_attach_shot_asset`）

```bash
# 来源三选一：nodeId（画布节点）/ assetUrl（同源 /canvas-studio/assets/...）/ path（项目目录内的本地绝对路径）
web_attach_shot_asset({ shotId: "S1-Sh1", nodeId: "<节点 id>" })
# → 返回 { relativePath: "./assets/xxx.png", absolutePath, kind, bytes }
```

- 页面里写 **返回的相对引用**：`./assets/xxx.png`（相对镜目录 `web-native/<shotId>/index.html`）。
- 外部 http(s) 链接会被拒：先 `download_image` 落成本地资产，再 attach。
- 视频用 `videoMode: "poster"` 抽一帧静态图最省事（零风险）；`"copy"` 去音轨后页面写
  `<video … muted playsinline preload="auto">`（缺 muted 判 error）；片段用 `data-wn-start`/`data-wn-end`（源片秒）+`data-wn-delay`，`loop` 循环该片段。
- **音频不进镜页**：旁白走 `tts_narration` + `web_render_timeline({ narrations })`，BGM 走 `bgmPath`。

## 7 自写镜的交付前检查

| 检查 | 工具 / 判据 |
|---|---|
| 空拍 / 满屏斜纹 | `node canvas-studio/skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页> --audit` → 改到 `✅ 无空拍` |
| 整片配额 / 母题 / 色板 / 成片无字帧 / 交付卡 | `node canvas-studio/skills/canvas-studio-creation/tools/code-video-check.mjs --project <项目目录> --strip` |
| 母题表与模板配额 | `code-video-planning.md` §0.1（色板 / 字体 / 贯穿母题 / 每镜模板·位置·强度·连续点） |

**别把自写镜当成「不用管闸的镜」**：真机 2026-12-21 的四类硬伤（模板配额超限、母题重复、
成片无字帧、交付卡未填）全部出自自写页面。**能用模板就用模板，自写的部分才照这一页。**
