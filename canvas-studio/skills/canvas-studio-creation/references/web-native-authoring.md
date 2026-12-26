# 逐镜 HTML 创作分册（web-native 路线）

> **加载时机**：意图卡裁决行走 web-native（HTML 原生渲染）之后、第一次调 `web_write_shot_html` 之前，**一次读完**。
> 工具与参数在 `toolchain-assemble.md` §「web-native 路线工具」；这一镜要画什么从分镜 spec 来（`shot-format.md`）；
> 版式照抄 `layout-recipes.md` 的配方；风格与 token 口径见 `style-presets.md`。
>
> **一句话**：HTML 是分镜的像素级展开，不是二次创作 —— 页面上出现的每一个字、每一个数字，都必须能在分镜 spec 或 `dataJson` 里找到出处。

## 0 先记这一条：数字与文案一律 `data-bind`

双盲 6 个样本里只有 2 个写了 `data-bind`（§14.4 实测），这是 LLM 写逐镜 HTML **唯一的内容短板**。
根因很朴素：「页面上看得见的一段话」读起来像正文，而它其实是**待注入的槽位**。

写死为什么不行：

- 数据改一次就得重写整页，改稿循环退化成全文重写；
- WN-07 查的是「标了 `data-bind` 但没有对应 data」，**写死的值它查不出来** —— 闸全绿而成片里的数字与分镜对不上，这是最难被发现的一类错。

### 正例（照这个写）

```html
<!-- 1. 单值：占位符写 ___（三个下划线），token 与 dataJson 的键同名 -->
<div class="kpi"><span class="num" data-bind="kpi_value">___</span></div>

<!-- 2. 数字 + 单位：拆成两个元素各绑一次，不要挤进一个 data-bind -->
<div class="kpi">
  <span class="num" data-bind="kpi_value">___</span>
  <span class="unit" data-bind="kpi_unit">___</span>
</div>

<!-- 3. 嵌套数据：token 用点号下钻，dataJson 里是嵌套对象 -->
<h1 class="title" data-bind="hero.title">___</h1>
<!-- dataJson: { "hero": { "title": "门缝里的光" } } -->

<!-- 4. 同一个 token 可以绑多处：注入按站点逐个替换 -->
<header><span data-bind="brand_name">___</span></header>
<footer><span data-bind="brand_name">___</span></footer>
```

### 反例（每一条都踩过）

| 写法 | 后果 |
|---|---|
| `<span>3 次</span>` | 数据变了页面不变；WN-07 查不出（它只看「标了没注入」） |
| `{{kpi_value}}` | **永远注入不进去**（本路线只认属性形态），残留直接判红 |
| `data-bind="kpi"` 配 `{"kpi":{"value":3}}` | 绑到对象/数组 ⇒ 判红（注入侧只收字符串/数字/布尔），改写成 `kpi.value` |
| `<div data-bind="x"><b>重点</b></div>` | 注入只替换**直接文本**、子元素原样保留 ⇒ 旧结构还在。绑到最内层纯文本元素上 |
| `<span data-bind="x"></span>` | 连占位文本都没有 ⇒ 判红（注入后塌版） |
| `<pre>` 里展示 `{{token}}` 写法 | 合法：代码块被遮罩，不算残留（讲解型页面可放心写） |

**同批写**：`dataJson` 与 HTML 放进**同一次** `web_write_shot_html` 调用。分两次写会出现「HTML 是新版、数据是上一版」的半态，WN-07 只查残留占位符，查不出错版数据。

## 0.5 固定场景镜（fixed scene，优先路径）：程序化矢量 / 3D 场景先查这里

**这是程序化脚本镜的第一检查点，不是 §2.5 的补丁**：要画程序化逐帧场景（矢量科普 / 粒子 / 几何动效 / 3D / 着色器）时，**先跑选型 CLI 核对题材再决定写不写**——只有命中 `topicMatch` 且不踩 `notFor` 才传 `web_write_shot_html({ shotId, template: "ev-<slug>" })`，不要自写 `html`/`script`；**题材不匹配不要硬套——改自写或不用**。也不要因为「没想起来」整镜自写（真机 session-4c87c29d：3 镜全自写 HTML、0 次查固定场景，根因就是入口只藏在 §2.5 里）。

**固定场景镜库（fixed scene，优先路径）**：`references/code-video-3d-templates/` 收移植好的整镜固定场景（上游 `doorlessai/explainer-video`，
MIT；`catalog.json` 逐条给 `fixedScene: true` / `topicMatch` / `notFor` / `sceneBeats` / 中文名 / 风险，`README.md` 是选型表与配额纪律，`thumbs/` 是拼版缩略图）。
它们只做 `data-shot-seconds` 等比映射、剧情与画面文字写死在脚本里，**不是可任意换题的通用模板**。

```text
node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d --keyword 光谱
web_write_shot_html({ shotId: "S1-Sh1", template: "ev-kurzgesagt-cosmos" })   // 缺省取故事板当前镜长
```

- **先核对题材再只传 `template`**：CLI 输出会列 `topicMatch` / `notFor` / `sceneBeats`，并明确提醒「题材不匹配不要硬套，改自写或不用」。命中后 Host 按白名单读取固定场景、把 `body[data-shot-seconds]` 写成故事板当前镜长（TTS 实测值），回执给固定场景名/来源/题材匹配检查/最终镜长与逐条预检。**不要再传 `html`/`script`/`dataJson`**（互斥，会被拒收）；**不要读整份固定场景 HTML**（30–50KB 白耗上下文），**不要 `@file:` 或 shell `cp`**（`@file:` 直接拒收，`cp` 绕过预检与阶段交付）。首轮画幅固定 1920×1080。
- 预检回执：固定场景镜无 `data-bind`，**WN-07 warning 是预期**；`WN-02 / WN-10` 必须 PASS、error 必须 0。
- 固定场景剧情与画面文字写在脚本里（英文硬编码，少量标签），不能换题改字；改镜长只改 `data-shot-seconds`，页内按 `[0, 镜长]` 等比映射到原场景（不截断、不重排），改完重新走 `web_write_shot_html → web_preview_open 三帧 → web_render_shot`。
- 配额：固定场景镜按 1 种镜型计入整片视觉种类；相邻两镜不连用强视觉固定场景镜；与 CSS 模板混排保持底色/字体/节奏连续点；首轮 `code-video-check.mjs` 不解析固定场景镜（见 `code-video-planning.md` §0.2）。
- 现成一例：`ev-kurzgesagt-cosmos`（`kurzgesagt-cosmos` 移植，1920×1080 / 24s / 30fps，纯 Canvas 2D 程序化矢量脚本）。来源/补丁/哈希/已知边界见该目录 README。

- 固定场景镜是**写死剧情的整段多场景动画**（场景顺序、英文标签都写在脚本里）：题材必须与 `topicMatch` 对得上、不踩 `notFor`；单镜短于原长时按 `[0, 镜长]` 等比压缩、**场景顺序不变**。**题材不匹配不要硬套**（真机 session-d1e2d3ec：把深空/晶体固定场景套进钻石题材，前 3–4s 出现无关的船与彩虹镜头）；不匹配就按 §2.2 自写或不用。

## 1 七条硬约束（预检逐条拦，别等渲染才发现）

| # | 约束 | 规则 | 踩了会怎样 |
|---|---|---|---|
| 1 | 动画可枚举 + 零不确定源 | WN-02 / WN-06 | 出现 rAF / `setInterval` / `Math.random()` / `Date.now()` 驱动时间 ⇒ error。时间轴必须能被 `getAnimations()` 枚举并 `currentTime` seek |
| 2 | 零网络引用 | WN-01 / WN-04 | 任何 `http(s)://`、`@import url(远程)`、CDN 字体 ⇒ error。沙箱 iframe 是 opaque origin，外链必挂 |
| 3 | 画幅固定 | WN-05 | `body` 上写 `data-canvas="1920x1080"`（竖屏 `1080x1920`），`overflow:hidden`，不许滚动 |
| 4 | 数字/文案绑定 | WN-07 | 见 §0 |
| 5 | 共享风格底座 | WN-01 / WN-03 / WN-04 | `<link rel="stylesheet" href="tokens.css">`；字体族与颜色只从 token 取，不写系统字体名 |
| 6 | 脚本白名单 | WN-02 / WN-08 / WN-10 | **非 3D 镜一个 `<script>` 都不要写**：seek 运行时由下发路由注入，自己写会与它抢 `currentTime`、让 ack 翻倍。**3D 镜例外**：`body` 加 `data-wn-three`，只允许写一段脚本暴露 `window.__wn3d = { buildReady, renderAt(t) }`（契约见 §2.5），仍不许碰 `currentTime` / `postMessage` |
| 7 | 零音频 | WN-09 | `<audio>`、`new AudioContext()`、带音轨的 `<video>` ⇒ error。声音唯一来源是后置 mux（§6.4），页面上做了也进不了成片 |

**三条质量 warning（WN-11/12/13，不挡渲染但会让画面错，看到就要改）：**

| 规则 | 查什么 | 正确写法 |
|---|---|---|
| WN-11 | SVG **表现属性**里写 `var()`（如 `<circle fill="var(--ds-amber)">`） | SVG 不解析 CSS 变量 ⇒ 属性落回默认值。写进 `style="fill:var(...)"` 或 CSS 类 |
| WN-12 | `<div>` 等 HTML 元素直接写在 `<svg>` 里（`<foreignObject>` 内合法） | 换成 `<g>`/`<rect>`/`<text>` 等 SVG 元素，或包进 `<foreignObject>` |
| WN-13 | `stroke-dasharray` 合计与几何长度接近却不相等（想画满整条却没对上） | 画满圆环/描边时 dasharray = 线长（圆 `2πr`、矩形 `2(w+h)`），或用 `pathLength` 统一单位 |
| WN-14 | **日晷镜**几何自洽：太阳与影子同侧 / 影子没接杆底 / 刻度或读数出画幅 / 标签实质重叠 | 见 §3.5 的参数化骨架；只在 `data-mech="sundial"` 时检查，**只告警不阻断**（几何错仍会渲，预览闸门要自己拦住） |

## 2 可直接抄的骨架

整份复制、只替换 `【】` 里的内容。这段骨架是**过闸的**：`tests/web-native-authoring.test.mjs` 会把下面这个代码块抽出来真跑一遍全规则预检，改坏了就红。

```html
<!-- @@skeleton -->
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>【镜 3 · 门缝里的光】</title>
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
  /* 整镜缓慢推近：这条是「动作撑到片尾」的锚（见 §3），时长 = 镜时长 */
  .stage { position: absolute; inset: 0; animation: push 6s var(--wn-ease) both; }
  @keyframes push { from { transform: scale(1.06); } to { transform: scale(1); } }

  /* 环境循环：整镜常驻，必须配 data-loop="true" */
  .glow {
    position: absolute; inset: -10%;
    background: radial-gradient(40% 40% at 50% 50%, var(--wn-color-accent), transparent 70%);
    opacity: .28;
    animation: breathe 6s ease-in-out infinite;
  }
  @keyframes breathe { 0%, 100% { opacity: .2; } 50% { opacity: .34; } }

  .title {
    position: absolute; left: var(--wn-space-6); top: 420px;
    font-family: var(--wn-font-display); font-size: 96px; font-weight: 700;
    letter-spacing: .02em; margin: 0;
    animation: rise .9s var(--wn-ease) .2s both;
  }
  .sub {
    position: absolute; left: var(--wn-space-6); top: 560px;
    font-size: 34px; color: var(--wn-color-muted); margin: 0;
    animation: rise .9s var(--wn-ease) .5s both;
  }
  @keyframes rise {
    from { opacity: 0; transform: translateY(48px); }
    to { opacity: 1; transform: none; }
  }
</style>
</head>
<body data-canvas="1920x1080" data-shot-seconds="6" data-loop="true">
  <div class="stage">
    <div class="glow"></div>
    <h1 class="title" data-bind="hero.title">___</h1>
    <p class="sub" data-bind="hero.subtitle">___</p>
  </div>
  <!-- 这里不要写脚本标签：seek 运行时由下发路由注入（自己写会与它抢 currentTime） -->
</body>
</html>
```

三条别改：

1. `data-canvas`、`data-shot-seconds` 写在 **`body`** 上 —— 渲染与预检都从这里读画幅与镜时长（决策 I：镜时长以分镜为准，页面声明是它的落地形态）。
2. 有 `infinite` 动画就必须有 `data-loop="true"`（漏了只告警，不阻断，但会出现在回执里）。
3. `<link rel="stylesheet" href="tokens.css">` 不能少：`tokens.css` 里带着 `@font-face` 与全部 `--wn-*`，本镜目录首次写入时自动生成。

### 2.1 起手模板库：从 Admuse 资产翻译来的 8 个成品页（先抄再改）

骨架是最小可过闸形态；要更快出片，从 `code-video-templates/README.md` 的 **8 个翻译模板**里挑一个最接近的复制再改。
**先跑选型 CLI**（把位置与强度当过滤条件，并打印整片配额提醒），别肉眼扫表：
`node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --position hook --strength 强`
这些页面由 `scripts/admuse-code-translate.mjs` 从 Admuse 的声明式页面（`PAGECFG` + `page.js` 引擎）**机械翻译**而来
（`keys()` → `@keyframes`、`from/to` → 可见窗口、文案 → `data-bind`），每个模板带同名 `data/*.json` 样例数据，
来源与丢弃图层记在 `code-video-templates/manifest.json`：

| 要什么画面 | 挑哪个（源页面） |
|---|---|
| 首帧定格 / 标题底版（0.04s 静态） | `code-video-templates/admuse-1502-6d70-c01.html`（C01） |
| 片头 / 章节标题：巨字横穿 + 三态字 + 条纹扫场（4.5s 完整镜） | `code-video-templates/admuse-1502-6d70-c02.html`（C02） |
| 静态标题版式：白字 + 描边巨字（0.17s） | `code-video-templates/admuse-1502-6d70-c03.html`（C03） |
| 强对比文字版式：色块 + 巨字（0.13s） | `code-video-templates/admuse-1502-6d70-c05.html`（C05） |
| 动感文字段落：巨字横穿 + 逐字描边闪烁 + 底色切换（2.7s 完整镜） | `code-video-templates/admuse-1502-6d70-c06.html`（C06） |
| 多拍节奏段落：横穿 → 斜纹 → 圆环斜纹字 → 条纹带收尾（2.3s 完整镜） | `code-video-templates/admuse-1502-6d70-c07.html`（C07） |
| 口号 / CTA 四态切换（实心→斜纹→实心→描边）（2.3s 完整镜） | `code-video-templates/admuse-1502-6d70-c08.html`（C08） |
| 结尾徽标：圆形弹入 + 圆环扩散 + 斜纹扫场（2.7s 完整镜） | `code-video-templates/admuse-1502-6d70-c09.html`（C09） |

抄模板的三条纪律（**选模板前先过 `code-video-planning.md` §0 的「整片母题表 + 模板配额」，不是每镜各挑一个最像的**）：

- **只换文案与配色**：文案改 `data-bind` 对应值并同步改 `dataJson`；配色改文件头 `:root { --src-N }`；改版式才动 CSS。
- **三样不能删**：`body` 上的 `data-canvas` / `data-shot-seconds`、每个 `data-bind` 的 `___` 占位、`href="tokens.css"`。
- **模板不替代闸门**：模板已过全规则预检，但镜长以故事板 / TTS 回写为准（§6）—— 改时长用
  `node canvas-studio/skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页> --to <秒>` 整体缩放时间轴（只缩 `animation` 时长/延迟，`@keyframes` 百分比不动），
  不要手改百分比（也别写 `canvas-studio/scripts/...`，会被创作会话守卫拒收）；改完工具会**自动压满屏斜纹（≤0.35s）并打印「时间轴自检」空拍清单**，按提示改 `-vis` 百分比 / 补层后用 `--audit` 复查到 `✅ 无空拍`；
  再走 §7 三帧预览与逐镜自评，并**加查纯底色空拍与末段裁切**（等比缩放会拉长模板原空档，见 `code-video-templates/README.md`「空拍 / 满屏斜纹层」）。

配套两份分册：写镜前填拍点表 + 十种运动结构 / 标准与精修两档见 `code-video-planning.md`；
`anim.js` 的 `seg / ease / keys / beat / type` 等函数怎么用纯 CSS 表达见 `code-video-motion-css.md`。

### 2.2 没有匹配模板时：通用配方分册

选型表里**没有**画面匹配的模板（要图 / 表 / 时间线 / 剖面 / 引文 / 实拍）时，
**不要硬套文字模板**——照 `code-video-general.md` 写。那一页给的是可直接照抄的配方：
图片位 + 图注 + 出处 · 纯 CSS 柱状图 / 折线图 / 进度条 · 时间线 · 引文 / 对比块 ·
素材接入（`web_attach_shot_asset` 三来源与相对引用写法），以及自写镜的五条硬约束
（色板字体统一 / 弱动效 / 动作撑到镜尾 / 文案全走 `data-bind` / 版面不出画幅）。

无模板路径的**整段与分步提示词**在 `code-video-prompt.md`（五步链路：定向 → 结构 → 事实 → 自写镜 → 验收）。

已经有 6 个通用版式模板（图表 / 时间线 / 分屏 / 步骤 / 终端 / 图文，`origin: rewritten`），
选型 CLI 一并能查：

```bash
node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --keyword 图表 时间线
```

## 2.5 3D 镜脚本契约与固定场景镜（fixed scene，仅 `data-wn-three` 镜，WN-10 逐条拦）

**先看固定场景镜，再考虑自己写**：需要 three.js 3D / 程序化矢量场景时，先跑 `list-web-templates.mjs --kind 3d --keyword <题材>` 看
`code-video-3d-templates/` 有没有题材匹配（`topicMatch` / `notFor`）的固定场景镜；命中就 `web_write_shot_html({ shotId, template: "ev-<slug>" })`（§0.5），不用自己写 `script`；**题材不匹配不要硬套，改自写或不用**。自写时才用下面的 **`script` 参数**，工具自动内联进 HTML、补 `data-wn-three` 标记、处理
`</script>` 转义。**不要把 `<script>` 写进 `html` 参数**——注入位、标记、转义三件事交给工具，agent 只管写 JS。

```js
// web_write_shot_html({ shotId, html, script }) 的 script 参数：
window.__wn3d = {
  buildReady: Promise.resolve(),          // 场景/纹理全部建好后 resolve
  renderAt: function (t) {                // t = 秒，纯函数：同一个 t 永远同一帧
    mesh.rotation.y = t;
    renderer.render(scene, camera);
  }
};
```

`html` 参数里只留结构（`<body data-canvas="1920x1080" data-shot-seconds="5"><canvas id="scene"></canvas></body>`），不写脚本、不写 `data-wn-three`（工具会补）。下发时路由自动在作者脚本**之前**注入 three.js IIFE（`window.THREE` 可用），在脚本之后注入 seek runtime。**不要自己引入 three.js**——外链会被 WN-01 拦，内联库会白付 684KB 且没有 sha 守。

**写代码 → 看错误 → 改稿闭环**：
1. `web_write_shot_html({ shotId, html, script })` —— 回执报脚本字节数、预检逐条结果、这是第几次改稿（触 10 次上限会醒目标醒，提示换思路）；
2. 预检有 WN-10 错误 ⇒ 改 `script` 参数重写（不是改 html），回执直接点名违反哪条契约；
3. 预检全过后 `web_render_shot({ shotId })` —— 若 3D 脚本运行时抛错 / 缺 `renderAt`，渲染回执的 seek 失败会带 **frame + reason**（`judgeSeekAck` 把 `renderAt` 的错误原样透出），照那个 reason 改 `script` 重来；
4. 改稿是循环、不硬拦：连续失败只是软提示，确认方向没问题的照常重写即可。

四条硬禁（WN-10 AST 预检，命中即 error，改稿回执直接点名）：

| 禁止 | 原因 | 正确写法 |
|---|---|---|
| `el.currentTime = t` / `++` | 时间轴由注入 runtime 独占，双写让 `driftMs` 校验失效 | 只暴露 `renderAt(t)`，由 runtime 拨动画 |
| `postMessage(...)` / `parent.postMessage(...)` | 一帧两个 ack，`judgeSeekAck` 取最后一个会误判 | 不发消息，ack 由 runtime 发 |
| `new THREE.WebGLRenderer({ antialias:true / alpha:true })` | 破坏位级确定性，同帧幂等掉档 | 不传这两个参数（runtime 侧固定） |
| `renderer.setPixelRatio(...)` | 按设备比缩放，跨机不同帧 | 不调用 |

`Math.random()` / `Date.now()` / `requestAnimationFrame` 仍按 §3 的 WN-02 禁令处理——**3D 镜不豁免**，随机布局用固定种子（如 mulberry32）在 `buildReady` 之前展开。声明了 `data-wn-three` 却没暴露 `renderAt(t)` 函数：首帧 seek 会回 `ok:false` 并点名原因，不会静默黑屏。

## 3 动画：能枚举、能 seek、动作要撑到片尾

三个判据，按顺序自查：

1. **只写 CSS** `animation` / `@keyframes`（或 WAAPI）。`@keyframes` 名字必须真实存在 —— 名字笔误是「渲染出来一动不动」的第一名原因，WN-06 直接判红并点名。
2. **首轮周期要覆盖镜时长**。finite 动画（入场、位移）最晚结束时间必须 ≥ **镜时长 × 60%**，否则判「动画过早结束，末段无内容变化」。
   - ⚠️ **有 `infinite` 也不豁免这条**（判据可绕就不是闸：挂一条看不见的 `spin 100s infinite` 不该让版面过闸）。
   - 常用配方：入场动画照常写 0.6–1.2s，另加一条**整镜长度的缓慢推拉**（骨架里的 `push 6s`）撑到片尾。
3. **`infinite` 算循环视觉，不算覆盖**。慢速环境循环（呼吸、云飘、缓慢旋转）是好事，但要显式声明 `data-loop="true"`。

**首帧可见锚（2026-12-25 真机 EN 13 镜切点全黑）**：t=0 必须至少有一层底色/主体/标题锚点可见——可以保留页面底色/框架/至少一层静态锚点，或让第一条入场动画在 0s 立即生效；**不要全部元素都 `opacity:0` + 延迟入场**。切点黑帧会被整片质检/拼条查出并要求重渲。**确实是有意黑场**（如片头 0.4s 黑场转场）就在 `<body>` 上显式声明 `data-open-black="理由"`：预览静帧的「首帧自检」、渲染回执的首帧自检与 `web_render_timeline` 的切点压黑自检都按声明放行（回执照抄理由，不再反复 ⚠）；没声明就照旧告警。

禁止清单（命中即 error，静态就查得到）：`requestAnimationFrame`、`setInterval` / `setTimeout` 驱动画面、`Math.random()`、`Date.now()` / `new Date()` 当动画输入、`performance.now()`、网络时序、`<canvas>` 里自己画的逐帧循环。页面是**纯函数**：`seek(t)` 同一个 `t` 永远给同一帧。

可选但强烈建议：给叙事节拍打 `data-beat="1|2|3"`（第几拍）。抽帧评审按它取「每拍后 0.3s」的帧拼版，没打就退化成均匀抽样。

## 3.5 机制镜写镜前检查（先写清单，再写 HTML）

**适用**：这一镜要讲「东西怎么动 / 为什么成立」—— 日晷影子、滴漏水位、齿轮啮合、电路、
钟摆、轨道。观感类镜（渐变、光效、排版）不适用。

写 HTML **之前**，先在脑内（或 `write_note`）过这三行，缺一行就别开写：

1. **要素清单**：观众必须看见哪几样东西、它们之间的因果关系是什么。**先把它写进 `write_storyboard` 该 shot 的 `acceptance`（1–6 条）**，再动手写 HTML；不要只留在脑内。例如
   「太阳 / 斜杆 / 影子方向变化 / 地面刻度 —— 影子随太阳高度角改变」。
2. **机位**：俯视 / 侧视 / 透视，写清选它的理由。**逐项问「这个机位下它还看得见吗」**：
   日晷选俯视 ⇒ 杆只是一个点、太阳在画面外，因果链天然不可见 —— 这就是真机首稿返工
   156 分钟的直接原因。看不见就换机位，不要靠文字标签补。
3. **可见性证据**：渲完后对照评审图 / 大格图，逐项说出「哪一格能看到哪一项」。
   说不出 = 这一项不可见，重写这一镜；**不允许用 `acceptable` / `good enough` 放行**。

机制镜的第一版宁可多渲一次：清单不齐就重写，不算违反 §7 的「每一档只渲一次」（那条
约束的是同内容重复渲）。

**日晷镜参数化骨架（WN-14 只认这些标记）**：把下面的数字换成这一镜的真值，标记名不要改。
`sx,sy` = 太阳中心；`gx,gy` = 杆底；`tx,ty` = 影端（必须与太阳分处杆底两侧）；
`x,y,w,h` = 轴对齐包围盒（与 `data-canvas` 同坐标，不是 CSS 像素缩放后的值）。

```html
<svg data-mech="sundial" viewBox="0 0 1920 1080">
  <!-- 太阳：sx,sy -->
  <circle data-mech-role="sun" data-mech-at="360,240" r="80"></circle>
  <!-- 杆底：gx,gy（俯视图里杆是点，不要拿杆尖当锚） -->
  <circle data-mech-role="gnomon" data-mech-at="960,720" r="12"></circle>
  <!-- 影子：from 必须等于杆底，to 必须在太阳的反侧 -->
  <line data-mech-role="shadow" data-mech-from="960,720" data-mech-to="1240,820"></line>
  <!-- 刻度 / 读数：包围盒必须完整落在画幅内 -->
  <g data-mech-role="scale" data-mech-box="700,700,520,120"></g>
  <text data-mech-role="reading" data-mech-box="1360,300,180,60">10:00</text>
  <!-- 标签：两两重叠面积 ≤ 较小框的 10%，贴边不算重叠 -->
  <text data-mech-role="label" data-mech-box="200,120,220,56">太阳</text>
  <text data-mech-role="label" data-mech-box="520,120,220,56">影子</text>
</svg>
```

标记只给预检看，不改变视觉；视觉仍由页面里的 SVG/CSS 决定。WN-14 报 warning 时先改几何
再走 §7 的三帧预览，不要靠挪标签掩盖影子方向错误。

## 4 字体与颜色：只从 tokens.css 取

```css
body { font-family: var(--wn-font-body); color: var(--wn-color-fg); background: var(--wn-color-bg); }
.title { font-family: var(--wn-font-display); }
```

- 可用变量：`--wn-color-bg` / `-bg-layer` / `-fg` / `-accent` / `-accent-2` / `-muted`、`--wn-font-display` / `-body`、`--wn-radius`、`--wn-space-1…6`、`--wn-shadow`、`--wn-ease`、`--wn-motion-unit`。
- **不要写系统字体名**（`PingFang SC` / `微软雅黑` / `-apple-system` / `Helvetica` / `Arial` / `Inter`）：决策 B 之后这类页面直接判红 —— 它们在 macOS 上看着没问题，换台 Windows 整段掉字形，而且不可检测、不可复现。
- 想要新颜色：先在 `tokens.css` 里加变量（它属于整片风格），不要在单镜里硬编码 —— 跨镜色温漂移就是这么做出来的。
- 字体族**不要自己写 `@font-face`**：`tokens.css` 已经声明了 `Noto Sans SC` 400/700，重复声明会抢加载。

## 5 资产与镜头内的图

- 图片、视频一律**本地相对路径**，放在本镜目录里：`<img src="pic.png">`、`<img src="assets/pic.png">`。禁止 `http(s)://`、`//cdn…`、`data:` 之外的远程形态。
- 引用文件必须真的存在（WN-04 逐个查）。`web_write_shot_html` 只写 HTML 与 `data.json`，**不搬素材** —— 用 `web_attach_shot_asset({ shotId, nodeId|assetUrl|path, ... })` 把图片/视频搬进 `web-native/<shotId>/assets/` 并返回页面可直接写的相对引用（如 `./assets/xxx.png`）。外链图片先 `download_image(url)` 落成本地资产（SSRF 护栏 + 魔数校验 + 画布参考节点）。
- **图片嵌入**：`<img src="./assets/…">` 或 CSS `url(./assets/…)`（PNG/JPG/WEBP/GIF/BMP 均可；矢量图直接内联 `<svg>`）。
- **视频嵌入**：`web_attach_shot_asset` 的 `videoMode`：`copy`（缺省，ffmpeg `-c copy -an` 去音轨，页面 `<video src="./assets/…" muted playsinline preload="auto">`，逐帧渲染会对 `<video>` 做 `currentTime` seek，**必须 muted**——WN-09 缺 muted 判 error）；`poster`（抽 `atSec` 一帧 PNG 当静态图，配 CSS 动画，零运行时风险）；`frames`（导帧序列 `f_%04d.jpg`，编号从 1 起，页面用 `steps()` 或 `<img>` 序列播放）。**`copy` 模式可选片段参数**（源片秒）：`data-wn-start`（入点，缺省 0）/ `data-wn-end`（出点，缺省片长）/ `data-wn-delay`（镜内起始秒，缺省 0，之前停在入点）；带 `loop` 就在 `[start,end)` 内循环，不带则播到出点定格。例：`<video src="./assets/demo.mp4" muted playsinline preload="auto" data-wn-start="12" data-wn-end="17" loop>`。
- **音频不入镜页**：页面 `<audio>` / WebAudio 由 WN-09 硬拒（页面发声不会进成片）。旁白走 `tts_narration` + `web_render_timeline({ narrations })`，BGM 走 `bgmPath`。
- 镜目录 `assets/**` 已纳入 `web_render_shot` 指纹与 `web_render_timeline` 复用判据：换素材自动触发该镜重渲。
- 拿不准就别用图：纯排版 + 动效的镜头本来就更稳，也更快渲。
- 首选矢量做法（CSS 渐变、`clip-path`、内联 `<svg>`）：零资产、零缺失、任何分辨率都不糊。

## 6 声音：页面上一条都不能有

`<audio>`、`new AudioContext()`、`new OfflineAudioContext()`、带音轨的 `<video>` 全部禁止（WN-09 判红）。
原因不是洁癖：页面内的音频**按墙钟播放**，逐帧渲染时既不进成片也不同步。

- 旁白 / BGM 一律交给 `web_render_timeline`（`narrationPath` / `narrations` / `bgmPath`：工具内混音，响度自动校正到 −16 LUFS、真峰目标 −2 dBTP（交付闸 −1.5 dBTP），并写交付卡）。`tts_narration` 的多段旁白直接传 `narrations: [{ path, shotId }]`，按各镜起点自动落位；**不要自己用 ffmpeg 拼接旁白、拼片或混音** —— 那样会跳过响度判据、真峰复测与交付卡。
- **BGM 长度对齐成片（CV-529）**：`bgmPath` 尽量与成片等长（各镜秒数之和）。**超长 BGM 会被自动截到成片长度并告警**（淡出按成片末尾算），混完还会实测成片时长、偏差 >0.25s 进交付 blocker（修复前 39s BGM 把 30s 片拖成 39.008s 却仍报 30s 通过）。要保留原曲自身的尾部衰减，先用 `cut_audio` 裁到成片时长再传；偏短让 `music_generation` 按成片时长重生成（或循环前先确认工具支持）。
- **旁白一次定稿、成片只拼一次、成片只 probe 一次**：`tts_narration` 会真合成花额度 —— 按路线一次定稿（代码路线 audio-first 不按窗口拦截：知识型每镜 ≥30 字、整片 ≥4.0 字/秒；网站/品牌/社媒/UGC 等非知识型短句体裁不设下限；生成路线按窗口），**全片一次批量、统一一个 `speed`**（禁止逐段调速或逐句改用 `tts_voiceover`，否则有的段落快有的段落慢），别先合短稿再扩写重配（session-3db418cc 多花 95 秒 + 一轮）；实测超出旧目标属正常，无需重配。旁白、BGM、镜头定稿后再调一次 `web_render_timeline`，成片落 `deliver/final.mp4` 后回执已含实测时长 / 分辨率 / 响度 / 真峰（W6 已并入 W5 回执），无需再调 `media_probe`；仅需独立复核时才探这一个文件一次（不要逐个探中间 mp3 / 混音中间件）。
- **代码路线 audio-first 镜时长与 TTS 回写（CV-526 · 2026-12-17）**：web-native 一知识点一镜，写故事板时镜长是**估算占位**（**目标时长是节奏参考**；知识型每镜旁白 ≥30 字、整片 ≥4.0 字/秒、每镜 ≥1 句因果/转折、要点词面覆盖 ≥35%，非知识型短句体裁只给估算不设下限；回执「⏱ 时长估算」仅预览）。**落地后先 `tts_narration`（一镜一段 `shotRef`：同镜多句合并成一条 `text`，同一 `shotRef` 只出现一次；全片一次批量、统一一个 `speed`）合成旁白**：代码路线不按镜窗口拦截，**合成后按实测秒数 + 0.7s 尾长、按 `fps` 帧向上取整无条件自动写回**故事板 `shot.duration` / `shot.frames`（记 `shot.narrationMeasuredSec`）、§03 旁白句 `duration`（标 `measured:true`）与镜页 `data-shot-seconds`（源文件 mtime 变化 ⇒ `web_render_shot` / `web_render_timeline` 自动重渲该镜），回执给写回明细与 amendments，过短 <1.5s / 过长 >20s 只提示；总时长目标按实测同步（±10% 静默 / 10–30% 提示 / >30% 仅提示不阻断）。已实测镜的镜长锁定：patch 改镜长会被拒收，`web_write_shot_html` / `web_render_shot` 显式 `shotSeconds` 不采用（以故事板实测值为准）；未实测镜可显式指定（回执提示不同）。`meta.strictDuration` 不由故事板自行开启（写了会被忽略，默认一律 audio-first）。`CANVAS_STUDIO_AUDIO_FIRST=0` 可回退旧窗口口径（±15% 才回写）。生成路线仍按 `镜长 × 4.5 字/秒 × 0.9` 控字数、超窗 15% 合成前拒收。
- 字幕也归 mux 那一层，**不要在页面上画字幕**（画进去就锁死了，改文案得重渲整镜）。

## 7 落盘与改稿循环

```
# W0 旁白先行：一镜一段 shotRef 合成（同镜多句合并成一条 text，同一 shotRef 只出现一次）→ 实测时长 + 0.7s 尾自动写回故事板镜长/帧数
tts_narration({ lines: [{ text, shotRef: "shot-03" }, ...], fps: 30 })   ← 一镜一条：同一 shotRef 只出现一次
web_write_shot_html({ shotId: "shot-03", html, dataJson })      ← 不传 shotSeconds：缺省取故事板当前镜长（TTS 回写值）
  → 回执：落点 / 字节数 / 预检逐条 / 绑定摘要（注入几个字段、缺哪些）
web_preview_open({ shotId: "shot-03", atFrame: 0 })            ← 开场帧：要素是否都在画幅内（回执给三张 PNG 路径 → read_image 逐张看）
web_preview_open({ shotId: "shot-03", atFrame: 90 })           ← 中段帧：因果/几何是否成立
web_preview_open({ shotId: "shot-03", atFrame: 170 })          ← 末段帧：动画是否撑到片尾
web_render_shot({ shotId: "shot-03", quality: "high" })        ← 逐镜定稿（必做）：出该镜 mp4 + 落画布节点 + 绑分镜卡（托盘可见）+ 版本链 + 首帧封面（评审拼版图/评审大图只落盘、不落画布）
# 每一镜都过一遍上面四步（W0 旁白先行 → W1 写 → W2 三帧预览 → W3 web_render_shot）→ BGM（§6）
web_render_timeline({ shotIds: [...], quality: "high", narrations: [...], ... })  ← 一次拼片 + 混音 + 响度校正 + 写交付卡（复用 W3 已渲的镜，不重渲）
```

**标准链路（CV-529 + audio-first 2026-12-17）**：`W0 旁白先行（tts_narration 一镜一段 shotRef → 实测时长自动写回镜长）→ W1 web_write_shot_html（缺省取故事板当前镜长）→ W2 三帧预览 → W3 逐镜 web_render_shot（必做）→ W4 BGM → W5 web_render_timeline 一次拼片混音交付 → W6 已并入 W5 回执（仅独立复核才 `media_probe`）`。**W0 先于 W1**：代码路线镜长以旁白实测为准，先合旁白再写页面（否则页面按旧估算镜长写、TTS 回写后还得改页面重渲）。**W3 不可跳过**：`web_render_timeline` 不落逐镜节点、不绑分镜托盘（逐镜 mp4 只落 `build/web-native/`，画布上只有成片节点）；跳过 W3 直接 timeline ⇒ 分镜托盘没有片段、没有逐镜版本链。**顺序不要反**：先 timeline 再补 `web_render_shot` 会重渲该镜（timeline 不写渲染指纹）。返工环：改某镜 HTML → 三帧预览 → `web_render_shot`（只重渲这一镜）→ 若动了时长/音频 → 再 `web_render_timeline` 一次。

**W7 整片质检（多镜片的交付前必做，§8.1 有清单）**：`node canvas-studio/skills/canvas-studio-creation/tools/code-video-check.mjs --project <项目目录> --strip` —— 模板配额 / 母题次数 / 色板 / 空拍 / 成片无字帧 / 交付卡 / 响度一条命令核完，并出整片首中尾拼条。**有 FAIL 别交付**（退出码非 0；`FILM-SKIP` 也是 FAIL——成片抽帧没跑成等于无字帧没验，先修 ffmpeg 环境重跑）。

**渲染前预览闸门（CV-502 · A）**：`web_render_shot` 之前的**三帧预览是硬前置**，不是可选项。一次预览调用就在回执里给出三张静帧 PNG 的**绝对路径**（复用渲染窗口只 seek + 截 PNG，不建编码器、不调 ffmpeg，约 2–3s）：三帧取 `0` / `Math.floor(frames*0.5)` / `frames-2`（`frames = shotSeconds*fps`，示例 6s@30fps 即 0 / 90 / 170），**直接 `read_image` 逐张看**并对照 §3.5 的要素清单与故事板 `acceptance`：头帧看构图、中帧看因果、尾帧看动作是否还在；回执的「首帧自检」给出首帧有效像素占比（< 2% 告警——先确认是不是有意黑场，不是就先改入场动画/首帧布局，不要等渲完才发现全空；确实是有意黑场就在 `<body>` 上声明 `data-open-black="理由"`，告警按声明放行）。任一看不见就改 HTML 覆盖写 + 再预览看新三帧；**预览不产生 mp4，也不会触发版本链**，试错成本远低于渲一遍（真机 27 次「渲→看→改→再渲」平均每次 47s，就是拿渲染当预览用出来的）。禁止「先渲 draft 看看再说」——那是把预览闸门倒过来用；定稿直接缺省 `high` 渲一次（回执自带评审拼版图，可 `read_image` 核对 `acceptance`——只读观察、不据此重渲），**不要 draft→high 重复渲**（session-3db418cc 3 镜多渲 5 次 draft 白花约 2.5 分钟）。

- `ok:false` **不代表写入失败**：改稿是循环（写 → 看哪条没过 → 改 → 再写），预检 FAIL 也照样落盘，只是这一镜不会被渲染。
- 回执里 **error 挡渲染、warning 不挡**（例如 infinite 漏声明 `data-loop`）。别把 warning 当成「等会儿再说」——它每次都会出现在回执里。
- 改稿 = 再调一次同一工具**覆盖写**（不要新增 `shotId`，那会多出一镜）。
- **改稿一律走 `web_write_shot_html`：改几处用 `patch: [{ find, replace, all? }]`（每条 `find` 须恰好命中 1 处，未命中/多处命中整批不落盘并点名第几条），重写整页用 `html` 覆盖写；不要用 `bash` / `sed -i` 直接改 `web-native/<shotId>/index.html`（`edit` 工具同理）**（2026-12-22 session-603d7fe5 有 3 次 sed 直改；5 会话统计 35 条 bash + 6 次 edit 直改）：WN 预检、渲染指纹、绑定摘要与写入台账都只在 `web_write_shot_html` 里跑，直改会绕开预检（坏规则要到渲染/拼片才炸），`data-shot-seconds` 也不会同步，`web_render_shot` 回执会点名「外部改动」。
- **输出规格**：成片画幅与像素尺寸由项目创建页锁定的输出规格决定（缺省 1080P · 16:9 ⇒ 1920×1088；竖屏 ⇒ 1088×1920；480P/720P 按档位表 `864×480` / `1376×768`）。`width`/`height` 只是设计画布尺寸，不是成片分辨率；`quality` 只控采集倍率与编码质量，**不会把 1080P 变成 4K**。
- `quality`：缺省 `high`（2x 采集超采样 + crf18，回执自带抽帧评审拼版图可核对 `acceptance`（只读观察、不据此重渲））；`standard`（2x 采集 + crf23）；`draft`（1x 采集 + crf23）只用于临时看节奏/排查，**不要用它代替预览，也不要 draft 后再逐镜 high**。三档成片尺寸一致；盘上旧产物尺寸不符合项目输出规格时，`web_render_timeline` 会自动重渲。
- **无变更不重渲（CV-502 · C）**：`web_render_shot` 对 `index.html` + `data.json` + `tokens.css` 与渲染参数做指纹；三者未变时直接复用上一次成片，回执写明「源码未变」，**不启动渲染、不新增版本节点**。只有改了页面 / 数据 / 全局色 / 档位 / 画幅 / 帧率才需要重渲；确需同稿重渲才传 `force:true`（回执会说明是强制）。别用「再渲一次看看」当调试手段——写稿循环靠三帧预览，交付前核对靠评审大图（只读观察，不据此重渲）。
- **每一档只渲一次**（CV-500 真机 session-f5535cf0：3 镜渲了 9 次）。改稿后先判断改的是**页面内容**还是**镜 id**：内容改了才重渲，且只渲当前需要的那一档；不要用新 id 重渲已渲过的镜（那是「多出一镜」不是「重渲」）。draft 看过没问题就直接 high，不要 draft→draft、high→high 来回重试。
  - **边界（Q2）**：这条约束的是**同内容重复渲**。因用户指令改稿、机械审计 FAIL（经用户确认）、或写稿阶段预检 / 三帧预览（含首帧自检告警且未声明 `data-open-black`）发现**验收要素缺失、几何不成立、机位看不见**（§3.5 / §8 第 12–13 条）而改页面再渲 —— 这不算违规；但**不得凭读评审图后的目测结论自行重渲**（CV-507，见 §7.7）。
  - **不要在 draft 上打转**：调试一律用上面的三帧预览；`draft` 不是交付档，不要 draft→draft / draft→high 来回试。
- 多镜串片用 `web_render_timeline({ shotIds: [...] })`：零重编码拼接，尺寸/帧率不一致会**点名到镜**拒跑；`index.html` / `data.json` / `tokens.css` 任一改过的镜会自动重渲（只改文案、只换全局色也算改稿）。给了 `narrationPath` / `narrations` / `bgmPath` 就地混音并自动校正响度，拼完自动交付（多段旁白直接传 `narrations: [{ path, shotId }]`，不必先拼成一个文件）。成片的拼片、混音、响度都交给它，不要手写 ffmpeg。**它不落逐镜节点、不绑分镜托盘**：逐镜片段要进托盘必须先逐镜 `web_render_shot`（W3 必做）；`web_render_shot` 渲过的镜会被 timeline 复用（不重渲），反之先 timeline 再补 `web_render_shot` 会重渲该镜。BGM 超长会自动截到成片长度并告警（要保留原曲尾部衰减先 `cut_audio`），混后复测时长。

## 7.5 渲前绑卡前置（CV-500 真机 session-f5535cf0 与 B3-1 修正）

第一镜 `web_render_shot` **之前**确认画布上**有这一镜的分镜卡**（`list_shots` 看卡，标题要含「分镜 N」）—— 没有就会被 T-22 守卫拒绑托盘，渲出来的片只在 `build/web-native/` 里，托盘看不到。

- **`segmentRef` 不是前置条件**（CV-500 · B3-1 已放宽）：纯 web-native 片本来就没有 `build/spec.json` 的 `sections`，去造一个 `spec:s1` 只会让版本链多出一条。回执会提示「卡已对位；web-native 不要求 segmentRef」。
- 找不到分镜卡仍是**硬拒**：先去 `storyboard` 把那几镜建出来，别靠新建 group 节点冒充托盘。
- 老项目没有 `sbRef` 只会**提示**，不锁死 —— `sbRef` 是版本溯源，不是绑定硬闸。

### 7.6 「对着卡改一句」在 web-native 走故事板（B3-3 决策 A）

web-native 的 SSOT 是**故事板 + 镜目录的 HTML**，没有「段」这一层：

- 要改一句台词 / 一个数字 → 改**故事板**那一镜（或重写这一镜的 HTML 覆盖写），然后按 §7 重渲这一镜；
- **按段修改**：重写对应镜的 HTML 并重渲该镜（`web_write_shot_html` 覆盖同 id → `web_render_shot`），不重写整片；不要改回旧的段落模型。

### 7.7 首稿齐后先逐镜自评，再交付（Q5）

所有镜的**首稿**写完、成片档（`high`）渲过之后，**先别交给用户**。按下面顺序自己点一遍名：

1. **逐镜对照清单**：先 `read_image` 这一镜的 **J5 评审大图**（`build/web-native/<shotId>-snapshot-large.jpg`，2×2 @960px；回执里叫「评审大图（2×2）」），再打开故事板里这一镜的 `acceptance`（Q4；没写就先按 §3.5 在脑内列出来），每条写成「✅ 证据：哪一格看到什么」或「❌ 缺什么」。**先大图后原图**（§7.8），别一上来读全尺寸原图。
2. **只核对、不重渲（CV-507）**：评审拼版图 / J5 评审大图是机械审计产物，可读，但只用于 `acceptance` 逐条核对与写一句观察。发现 ❌ 或可疑点时：把「哪一镜哪一项 ❌ + 哪一格看到什么」写成一句观察附在交付回复或便签里，**由用户裁决**；**不得据此发起重渲**——重渲只由用户指令、机械审计 FAIL（经用户确认）、或写稿循环里预检 WN 规则 / 三帧预览（含首帧自检告警且未声明 `data-open-black`）发现**验收要素缺失、几何不成立、机位看不见**（§7 Q2 / §3.5）而改稿触发，评审图本身不是触发条件。
3. **全 ✅ 才进交稿自检**（§8）→ 交付。交付回复里用一行说明「首稿自评 N 镜，M 镜有 ❌ 已列为待用户裁决」。

示例（可直接照这个形状写）：

```
S1-Sh1 验收：①太阳在画面内 ✅（第 1.2s 左上）②影子方向随高度角变化 ✅（第 4s 偏转约 30°）③地面刻度 ✅（第 0.8s 可见）
S1-Sh2 验收：①齿轮互相啮合 ❌（中心距大于半径和，悬空）⇒ 观察记录，验收时请留意（不据此重渲）
```

禁止用 `acceptable` / `good enough` / 「大致 OK」放行 —— 说不出「哪一格看到哪一项」就是没做到。


### 7.8 取证顺序：先读 J5 评审大图，再按需裁原图（CV-502 · D）

日晷 15s 会话里 `read_image` 读了 13 次全尺寸原图，还触发 2 次 offload 重试 —— 上下文被图吃满，
每轮 prefill 变慢。取证顺序固定为三级，**不许跳级**：

1. **一级（默认）**：`read_image(file_path="<项目>/build/web-native/<shotId>-snapshot-large.jpg")`。
   这是 J5 的 2×2 @960px 大格图（首 / 1/3 / 2/3 / 末四帧），一图看完整镜的构图与动作。
   对照 `acceptance` 逐格打勾；**同一张图只读一次**，看过的结果在本轮内直接复用，不要重读。大图只用于核对与写观察，**不得据此发起重渲**（CV-507，见 §7.7）。
2. **二级（按需）**：某一格看不清细节（刻度数字、影子落点、标签边缘）时，才从原抽帧拼版
   `build/web-native/<shotId>-snapshot.jpg` 或原画幅帧里 `image_crop(rect:{x,y,w,h})` 裁出那一块，
   再 `read_image` 裁图。`rect` 的 x/y 是**左上角**像素；一次只裁一个可疑区，别把整帧读进来。
3. **三级（保底）**：只有裁图仍判不了、且会话确实声明了图像输入，才读原画幅帧；出现
   `IMAGE_OFFLOAD_REQUIRED` 即停止加图，按已看到的证据交付并如实说明哪些项未做画面自检。

大图看不清 ≠ 没问题；但**原图读不动也不是靠多试几次解决** —— 重试只会再触发一次 offload。
预览闸门（§7）与逐镜自评（§7.7）都按这个顺序取证。

## 8 交稿自检（13 条，逐条过一遍再调工具）

1. `body` 上有 `data-canvas` 与 `data-shot-seconds`，数值与分镜一致。
2. 页面上每个数字/文案都有 `data-bind`，`dataJson` 同批给出，键名对得上（含点号嵌套）。
3. 没有 `{{token}}` 残留，没有把值写死的正文块。
4. 动画全是 CSS，`@keyframes` 名字都对得上，finite 动画撑到镜时长 60% 之后。
5. 有 `infinite` 就写了 `data-loop="true"`。
6. 零 `http(s)://`、零远程字体、零 `<script>`、零音轨。
7. 字体走 `var(--wn-font-body)` / `var(--wn-font-display)`，没有系统字体名。
8. 引用的每个本地文件都真的在镜目录里（不确定就改成纯 CSS 画）。
9. `overflow:hidden`，没有任何元素靠滚动才能看全。
10. 成片档渲过一遍（`quality:"high"`，缺省；看评审大图核对并记录观察，不据此重渲）：入场落定、无残影、末段还在动。
11. **机制镜**（§3.5）：要素清单、机位、逐项可见性都写过；渲后能指着某一格说「这一项在这里」，没有用 `good enough` 放行。

**内容项（Q1：技术合规只是入场券，非机制镜也要过）**

12. **验收要素对照（Q4）**：故事板这一镜的 `acceptance` 每条都能在画面里指出对应对象（「哪一秒 / 哪一格看到什么」）；写不出对应关系的，要么这条要素没做到，要么要素本身写空了 —— 在自评记录里如实标 ❌ 并在交付时说明（由用户裁决是否改镜），不要跳过。
13. **内容三问**：① 这一镜观众必须看见什么？② 画面里真的看见了吗？③ 有没有用 `acceptable` / `good enough` / 「大致 OK」替自己放行？三问里任何一问含糊 ⇒ 如实标 ❌ 并写观察交用户裁决，不得放行。

### 8.1 整片交付前必看：质检 + 整片拼条（多镜片才跑）

单镜过了不等于整片过了——真机 2026-12-21 的 4 镜 30s 片单镜全过闸，整片却有 4 种模板、母题重复 3 镜、
成片约 15% 无字帧、交付卡未决项还是「（未填）」。交付前跑一次：

```bash
node canvas-studio/skills/canvas-studio-creation/tools/code-video-check.mjs --project <项目目录> --strip
```

一条命令核完：模板配额（≤2 种 / 上限 3 种）· 相邻镜不同模板 · 同模板镜数 · 强母题次数与连用 ·
**各镜底色一致**（底色跳了判红；本地色增删只告警）· 逐镜空拍与满屏斜纹 · 成片每 0.2s 抽帧的无字帧 · J5 大图在不在 ·
`deliver/card.json` 字段（未决项 / 时长 / 响度）· **整片首/中/尾拼条**。

**判据口径（2026-12-25 复盘修订，误报已修）**：

- **底色只认真正的底层**：静态 `opacity:0` / `visibility:hidden` 的动画盖层、带 `border-radius` 的满幅面板（`.win` / `.card` / `.frame`）、
  嵌套选择器满幅层（`.preview .screen`）不算底色；近色（色距 ≤ 32，如 `#000` vs `#111210`）不算跳色。
- **色板只算页面真的用到的色**：`:root` 里定义了却没用 `var(--x)` 引用的变量（`--bg2`、`--cyan` 等）不进色板集合。
- **成片抽帧**：色板近色先合并、色板外像素单列「其他」簇、满屏斜纹要求两色各 ≥40%（暗底 UI 面板不再误判斜纹）；
  抽帧改流式逐帧处理，竖屏/长片不再因内存上限被跳过。
- **`FILM-SKIP` 判红**：成片抽帧没跑成（ffmpeg 缺失/失败）是 FAIL（成片未验不能当通过），不是 WARN。
- **`_` / `.` 开头目录**（`_src`、`.DS_Store`）不当镜目录，不报 SHOT-HTML；`<canvas>` / 纯脚本驱动镜跳过 CSS 时间轴空拍审计。

- **有 FAIL 不要交付**：退出码非 0 就是有 FAIL；先按提示回 §0.1 重排（模板与配额）或回 §7 改镜，别逐镜硬修。
- **拼条要人眼过一遍**（工具给不了结论的三件事 + 三次修订新增项）：像不像同一个人做的、有无跳戏、母题是不是在重复；此外必须沿拼条检查 **相邻镜是否浅/深底翻转**（整屏 `.paperbg` 等覆盖层未必被 tokens 底色检查拦住）、**切点是否全黑**、**16:9 素材在竖屏里是否只剩局部/主体被裁**、**字幕是否单行溢出或与 CTA 重叠**。有任一项就按 §7 改对应镜再重渲，不要交付。
- **视频取景硬规则（16:9 → 9:16）**：优先完整 16:9 原比例画框 / 上下留黑 / 分屏；轻裁必须保留关键主体与 UI（可见关键内容 ≥80%、整体放大 ≤1.25×）；禁止超尺寸 wrapper 放大局部、负偏移裁切、把 16:9 视频 `object-fit: cover` 塞进 9:16 容器；视频是画面主角，占主要视觉面积，不要缩成标题下的邮票小卡。
- 工具在 `skills/` 下，创作会话可直接跑；**不要写 `canvas-studio/scripts/...`**（会被禁读源码守卫拒收）。

## 9 预检错误 → 最小修法（P1-2：先写一版，让回执教你改）

预检失败是**改稿循环**的正常一环，不是故障：`web_write_shot_html` 回执会按规则给出「详情 → 修法」，
照改、写回同一个 `shotId` 再调即可。**不要为了躲开报错去提前读源码或整篇翻文档**；也不要删 `data-bind` 改成硬编码。

| 规则 | 回执常见说法 | 最小修法 |
|---|---|---|
| WN-01 | 外部网络引用（`<link href>` / `url()` / `<img src>`） | 删外链：文件拷进镜页同目录用相对路径，或 `data:` 内联 |
| WN-02 | `Math.random()` / `Date.now()` / `setTimeout` / `requestAnimationFrame` | 动画改用 CSS `@keyframes`（可 seek）；随机换固定值或种子化 PRNG；时间换帧号 / `renderAt(t)` |
| WN-03 | 字体未生效 / 无字体来源 | 只用 `var(--wn-font-display)` / `var(--wn-font-body)`，删系统字体名与远程字体 |
| WN-04 | 缺 N 个本地资产 | 文件拷进 `web-native/<shotId>/` 同目录或 `data:` 内联；删掉不存在文件的引用 |
| WN-05 | 页面声明 WxH ≠ 分镜 WxH | 改 `body[data-canvas]` 与分镜一致，或不声明 |
| WN-06 | 动画时长不足镜长 60% | 加长 `animation-duration` 让终态落在 60% 之后；删无限循环/过短动画 |
| WN-07 | `{{token}}` 残留 / `data-bind` 为空 / 缺占位文本 / dataJson 缺键/多键/非标量 | 全部改 `<span data-bind="k">___</span>` + dataJson 同名标量键；删模板串；补齐缺键、删多余键 |
| WN-08 | seek 不幂等（同帧两次像素不同） | 去掉时间/随机依赖，只用纯 CSS 或 `renderAt(t)` 纯函数 |
| WN-09 | `<audio>` / `AudioContext` / `<video>` | 删 `<audio>` 与 WebAudio；声音交给 `tts_narration` + `web_render_timeline` 后置混音 |
| WN-10 | 3D 脚本越界 | 只暴露 `window.__wn3d = { buildReady, renderAt(t) }`，不碰 `currentTime`/`postMessage`/随机/时钟；改 `script` 参数重传 |
| WN-11 | SVG 表现属性写 `var()` | 颜色挪进 `style` / class，或写字面值 |
| WN-12 | `<svg>` 内有 `<div>` | 叠 HTML 用 `<foreignObject>`，或把 HTML 移出 `<svg>` |
| WN-13 | `stroke-dasharray` 与线长对不上 | 周期改成等于几何线长，或拆短虚线 |
| WN-14 | 机制镜几何锚点问题 | 按回执点名项改 `data-mech-*` 锚点（影子背向太阳 / 起点贴杆底 / 标签不重叠） |
