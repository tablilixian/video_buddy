---
name: site-promo-video
description: 网站推广视频（官网 / 落地页 / SaaS / 产品官网推广片）的做法与配方：给一个网址，用 site_probe + web_fetch 拿静态资源清单与官网文案，用 download_image / download_site_video 借官网真实素材（logo、界面图、站点视频），按「钩子 → 首屏 → 核心能力 → 证据 → CTA」写分镜，用逐镜 HTML（web-native）让官网首屏与站点视频真实播放。适用于「给这个网站做一段推广视频 / 官网宣传片 / 网站介绍视频 / website promo / landing page promo」；也适用于已有官网链接的品牌或产品推广。不适用于：没有真实网站、品牌资产要自造的虚构概念片（走 brand-promo-video-generator）；实拍质感产品广告（走 minimalist-product-ad-generator）；需要浏览器实况录屏的演示（本技能不提供网页截图工具，只能用手上的官网素材或用户上传的截图与录屏）。
---

# 网站推广片（site-promo-video）

**定位**：把一个网址变成一条推广短片的知识叠加包。不写外部脚本、不依赖本机浏览器，用 VideoBuddy 自己的工具链出片：`web_fetch` 取站点正文事实、`site_probe` 取静态资源清单（图片 / 视频直链 + 品牌色候选）、`download_image` / `download_site_video` 取官网素材、`video_contact_sheet` 选视频片段、`inspect_image` 核验主色、`web_write_shot_html` 写逐镜 HTML、`tts_narration` + `music_generation` + `web_render_timeline` 出声与交付。

**本 skill 只提供网站推广片的知识与该体裁的特殊约束；流程、审批门禁与工具契约一律以 `canvas-studio-creation` 为准。**

## 何时用 / 何时不用

**用**：

- 用户给出一个网址（官网 / 落地页 / SaaS / 应用官网 / 产品官网 / 活动页），要「做一段推广视频」「把网站内容更好地展示出来」「官网宣传片」「网站介绍视频」。
- 已有官网链接与可下载的官网素材（logo、图标、首屏图、界面截图、站点视频），要一条 15–60s 的推广片。
- 体裁壳 `product-format-director`（按 `canvas-studio-creation/references/clarification.md` 互斥判据：官网素材真实、要展示功能/能力 ⇒ `product`；只有官网只有品牌叙事、无产品功能页才 `brand-format-director`）定向三问里「素材现实 = 官网链接」的分支：壳照常先加载做定向，本 skill 作为执行知识叠加。

**不用**：

- 没有真实网站、品牌资产要自造 ⇒ `brand-promo-video-generator`（风格知识）。
- 实拍质感的产品广告 / 电商主图视频 ⇒ `minimalist-product-ad-generator`。
- 需要「真实浏览器里点来点去」的录屏演示：本 skill 不提供网页截图/录屏工具，只走 `references/site-assets.md` 的降级路径。

## 一句话路线（先记这五步）

1. **抓站点事实与资源清单（并行第一步）**：`web_fetch` 读官网首页（必要时再读 1 个关键子页）记下品牌名、一句话定位、3–4 个核心能力、可核对的数字、CTA 与网址；**同一次调用 `site_probe({ url })`** 拿静态资源清单（`images[]` / `videos[]` / `brandColors` 候选）。`web_search` 只用来补官网查不到的公开事实。**禁止用 `bash curl` + `grep` 从 HTML/CSS/JS 里刨素材直链。**
2. **取品牌视觉与真实素材**：把 `site_probe` 的图片直链喂给 `download_image`、视频直链喂给 `download_site_video`；`inspect_image` 对下载的官网 PNG 取主色与点缀色，`site_probe.brandColors` 仅作候选提示、不得直接当官方色值写进 tokens。视频较长时先 `video_contact_sheet({ nodeId })` 一次出拼贴图 + `read_image` 一次选段。**若 `videos[]` 为空且页面没有 `<video>`/`<canvas>`（真机 PlaysOut 就是这种站）**：不要在找视频上反复空转，更不要伪造官网视频或界面截图；改用官网真实图片 + HTML/CSS/SVG 图形动效（大数据、等距架构、封面墙、节点地图、遮罩字）完成，可做概念性示意图但标注清楚。
3. **写分镜**：按 `canvas-studio-creation` 阶段一调 `confirm_intent_card`（`route` 填 `web-native`，`genre` 默认填 `product`——按互斥判据：真实官网素材 + 功能/能力展示 ⇒ `product`；纯品牌叙事官网才 `brand`）→ 加载对应体裁壳 → `write_storyboard`。场景按「钩子 → 官网首屏 → 核心能力 → 证据 → CTA」展开，细则见 `references/workflow-and-storyboard.md`。
4. **逐镜 HTML**：`tts_narration` 旁白先行定镜长 → `web_write_shot_html` 写每镜（`data-bind` + `dataJson`、只动 CSS 动画）→ `web_render_shot`（定稿直接 high；`web_preview_open` 可选，仅给用户弹层看）。配方见 `references/motion-recipes.md`。
5. **出声与交付**：`music_generation` 出 BGM → `web_render_timeline` 一次拼片混音 → 只对成片调一次 `media_probe`。见 `references/sound-and-delivery.md`。

## 站点信息提取（官网 → 可用素材与事实）

| 要什么 | 怎么拿 | 落到哪 |
|---|---|---|
| 品牌名 / 一句话定位 / 导航项 | `web_fetch({ url })` 返回的 markdown 正文（标题、首屏文案、导航、页脚） | 故事板 `creative.brief` 与画面 `dataJson` |
| 3–4 个核心能力 / 功能名 | 首页功能段；不够再 `web_fetch` 一个功能子页 | 一镜一个能力（见分镜骨架） |
| 可核对的数字（用户数、模板数、时长等） | 官网原话；查不到就不写，不编造 | 证据镜 `data-bind` 或改场景镜 |
| 网址 / CTA 文案 | 首页按钮与页脚 | 结尾 CTA 镜 |
| logo / 图标 / OG 图 | `site_probe({ url }).images[]` 的图片直链 → `download_image({ url })` | `web_attach_shot_asset` 入镜 |
| 品牌主色 / 点缀色 | `site_probe.brandColors` 只是候选提示；正式写 tokens 前用 `inspect_image({ filePath, mode: "colors" })` 或 `mode: "sample"` 对下载 PNG 取色（非 PNG 用 `read_image` 目测近似） | `tokens.css` 的 `--wn-color-*` |
| 站点视频 | `site_probe({ url }).videos[]` → `download_site_video({ url })` 建节点（或用户上传）→ `video_contact_sheet({ nodeId })` 选段 → `web_attach_shot_asset({ shotId, nodeId, videoMode: "copy" })` | 镜内 `<video muted ...>` |

- `web_fetch` 返回的是转成 markdown 的正文（脚本、样式、隐藏节点已移除）；`site_probe` 只解析静态 HTML/CSS/JS 的资源与 CSS 变量，**两者都不截图、不执行 JS**——别假装看到了页面配色，也别编造精确色值；取色只认 `inspect_image` 的数值或用户给的值。
- `site_probe` 中 `confidence: "medium"` 的 JS 字面量资源必须下载后核实内容与版权；跨域直链只用于推广用户给定站点本身。
- 抓取只做「首页 + 最多 1 个关键子页」；不要把整站正文读进上下文，只留事实表。字段细节、降级路径与版权口径见 `references/site-assets.md`。

## 分镜骨架（16:9 与 9:16）

**16:9（默认约 40–48s，6 镜，每镜 6–8s）**

| 镜 | 目标 | 画面主体 | 文案要点 |
|---|---|---|---|
| S1-Sh1 | 钩子 / 冷开场 | 品牌色底 + 一句话定位分两行遮罩升起 | 官网一句话定位（动词开头） |
| S1-Sh2 | 官网首屏 | 首屏卡片（真实截图或站点视频真实播放）+ 3 个卖点 chips 错峰出现 | 首屏主标题 + 3 个能力词 |
| S1-Sh3 | 核心能力 A | 界面图 / 截图 + 一句收益 | 一个能力名 + 它替用户省了什么 |
| S1-Sh4 | 核心能力 B / C | 三张卡片依次点亮（或步骤条推进） | 3 个子能力，每个 ≤6 字 |
| S1-Sh5 | 证据 / 数据 | 大数字 + 单位 + 一句出处（官网原话）；无官网数字则改「使用场景」镜 | 一个可核对数字 + 出处 |
| S1-Sh6 | CTA | 网址大字 + 按钮 + logo | 一句行动号召 + 网址 |

**9:16（默认约 30–36s，5 镜，每镜 6–7s）**

| 镜 | 目标 | 画面主体 | 文案要点 |
|---|---|---|---|
| S1-Sh1 | 钩子 | 竖屏两行大字定位 + 品牌名小字 | 一句话定位（≤20 字） |
| S1-Sh2 | 官网首屏 | 首屏卡片居中（高 ≤1100px）+ chips 竖排或 2×2 | 首屏主标题 + 3 个能力词 |
| S1-Sh3 | 核心能力 | 竖版界面图在上、一句收益在下 | 一个能力名 + 一句收益 |
| S1-Sh4 | 证据 / 场景 | 大数字卡或一张场景卡 | 可核对数字 + 出处 |
| S1-Sh5 | CTA | 网址 + 按钮 + logo | 行动号召 + 网址 |

**文案纪律**：

- 画面文字只用官网原话或官网事实的压缩：不改写卖点、不编造数字 / 排名 / 客户 logo。
- 一句一行：16:9 大字每行 ≤14 字，9:16 每行 ≤10 字；数字与单位拆成两个 `data-bind`。
- 每镜一个信息点；旁白一镜一段（**网站推广片允许短句**：非知识型不设 30 字 / 因果 / 字速门禁、不补字凑密度）；全片一次 `tts_narration`、统一一个 `speed`（禁止逐句改用 `tts_voiceover` 或逐段调速），镜长以实测 + 0.7s 尾自动回写为准。
- **主底策略**：全片固定一个主底色（例如官网深色底），用强调色、构图、景别与动效区分段落；**不要逐镜在浅底/深底之间来回硬切**；如确有反白段落，最多在章节边界 1–2 次并配统一转场。
- **版式原型轮换**：6 镜（或更多）在统一设计系统下轮换 2–3 种版式原型（Hero 大标题 / 数据横幅 / 三栏能力 / 封面墙 / 架构或流程 / CTA），不要每镜都套同一个 eyebrow + 大标题 + 卡片模板。
- **语义警惕**：英文多义词（如 `line` = 一句文案、`cut` = 剪辑/结尾）先判断含义；不要把词面字画成线条/几何图形当母题（真机英文站把 "A line" 造了整片橙色 cut line）。视觉母题优先来自字体、构图、色块、转场或声音节拍。
- 语言口径跟官网与投放场景走（官网中文用中文，全球站英文用英文），不机械跟对话语言。
- 画面内不画字幕（字幕归成片后置层）。完整分镜模板与 `write_storyboard` 字段见 `references/workflow-and-storyboard.md`。

## 逐镜 HTML 要点（web-native 路线）

- `body` 写 `data-canvas="1920x1080"`（竖屏 `1080x1920`）与 `data-shot-seconds`；`<link rel="stylesheet" href="tokens.css">`；颜色与字体只取 `var(--wn-color-*)` / `var(--wn-font-display|body)`。
- 非 3D 镜**零 `<script>`**：动画只用 CSS `@keyframes` / `animation`，finite 动画撑到镜长 60% 以上；不用 `Math.random()` / `Date.now()` / `setTimeout` / `requestAnimationFrame` 驱动时间。
- 页面上的每个字、每个数字都走 `data-bind="token"` + 占位 `___`，`dataJson` 与 HTML 放进**同一次** `web_write_shot_html` 调用；嵌套键用 `a.b`。
- 素材一律本地相对路径 `./assets/…`：先 `web_attach_shot_asset` 搬进镜目录，再写 `src`；页面零外链、零音频。
- **站点视频真实播放**：`<video src="./assets/site-demo.mp4" muted playsinline preload="auto" data-wn-start="0" data-wn-end="6" data-wn-delay="0.4"></video>`——必须 `muted`；宿主逐帧对 `<video>` 做 `currentTime` seek，不要依赖 `autoplay`。带 `loop` 在 `[start, end)` 内循环，不带则播到出点定格。
- **16:9 素材进 9:16 必须完整可读**：优先用完整 16:9 原比例画框/上下留黑边/分屏；轻裁时关键主体与界面要完整（可见关键内容 ≥80%、整体放大 ≤1.25×）。禁止超尺寸 wrapper 放大局部 + 负偏移裁切、禁止把 16:9 视频 `object-fit: cover` 塞进 9:16 容器；720p 源片不要放大超过 1.25×。视频是这一镜的主角，占主要视觉面积，不要缩成标题下的邮票小卡。
- **首帧必须是可见完成态**：t=0 至少底色/主体/一层文案可见，不要所有元素都从 `opacity:0` + 延迟入场（真机英文版 13 个切点全黑就是被这条坑的）。
- 面板叠层（底图 + 视频 + 透明 UI 层）：底图 `<img>` 垫底、`<video muted>` 居中、透明 UI PNG `<img>` 绝对定位在上层（`pointer-events:none`）；透明 PNG 用 `web_attach_shot_asset` 原样复制，alpha 不丢。
- 模型自查画面**只能**靠 `web_render_shot` 回执的评审拼版图 `read_image`（一镜一次、只读观察，不据此反复重渲）；`web_preview_open` 回执只有地址、模型看不到图，它是给用户看的弹层，不要拿它当自查。定稿直接 `web_render_shot({ shotId, quality: "high" })`，不要先渲 `draft`。可抄的 CSS 配方与叠层写法见 `references/motion-recipes.md`。

## 声音与交付

- 调 `tts_narration` 前先加载 `voiceover-writing`，调 `music_generation` 前先加载 `music-prompt-writing`（能力槽位门禁）。
- 旁白**一镜一段**：每项写 `shotRef`（镜 id 与故事板逐字一致），同镜多句合并成一条 `text`，同一 `shotRef` 只出现一次；`fps` 与成片一致（默认 30）。合成后按实测秒数 + 0.7s 尾长自动写回镜长，所以**旁白先于写 HTML**。
- BGM：`music_generation` 纯器乐（`lyrics` 留空），时长按各镜实测之和生成；超长先 `cut_audio` 裁到成片时长再传 `bgmPath`。
- 成片：`web_render_timeline({ shotIds, narrations: [{ path, shotId }], bgmPath, bgmVolume, quality: "high" })` 一次拼片混音，自动校正到 −16 LUFS / 真峰目标 −2 dBTP（交付闸 −1.5 dBTP）；落 `deliver/final.mp4` 后只调一次 `media_probe`。参数与旁白写法见 `references/sound-and-delivery.md`。

## 硬性规则

1. **官网内容真实**：logo、界面、截图、站点视频一律来自官网或用户授权素材；不用生成模型重绘、近似或补全品牌标识。
2. **数字与卖点只写官网能核对的**；查不到就改场景镜或写「官网未提供」，不编造。
3. **没有浏览器截图工具**：不假装截了官网；用 `site_probe` 拿静态资源直链 + `download_image` / `download_site_video` 下载真实官网素材；拿不到就请用户上传截图 / 录屏，或改纯排版 + 品牌色 + 官网文案（见 `references/site-assets.md`）。**禁止用 `bash curl` 从页面源码里刨素材**。
4. 一镜一个信息点；`data-bind` 与 `dataJson` 同批写，页面不写死正文与数字。
5. 非 3D 镜页面零 `<script>`、零音频、零外链、零系统字体名。
6. 站点视频必须 `muted`，片段用 `data-wn-start` / `data-wn-end` / `data-wn-delay` 控；逐帧由宿主 seek，不依赖 `autoplay`。
7. 旁白先行定镜长；已实测镜的镜长锁定，不再手改。
8. 只调一次 `web_render_timeline`；不手写 ffmpeg 拼片或混音；不在页面上画字幕。
9. 模型自查走 `web_render_shot` 的评审拼版图 `read_image`（`web_preview_open` 是给用户看的弹层，回执不含图）；不先渲 `draft`；逐镜 `web_render_shot` 不可跳过。
10. 交付前复述未决项：官网未提供的数字、缺的素材、未做的画面自检。
11. 全片固定主底色（不逐镜明暗翻转）、版式原型轮换、首帧有可见锚点、字幕/CTA 不溢出/重叠；成片拼条逐镜检查底色连续性、黑帧切点与视频裁切，有 FAIL 不交付。

## 工程纪律（与其他创作 skill 统一）

- **画面判据取证层级**：本地图片（官网素材、用户截图）首选 `read_image(file_path=…)` 看图本身；精确颜色 / 坐标 / alpha 用 `inspect_image`；`image2vl` / `video2vl` 是后端 VLM 文字转述，仅保底且**不可当事实**，降级必须明写「未做画面自检」。
- **交付前复述未决项**：渲染回执的体检告警逐条状态（回执「体检 N 条」段与落盘清单）、未核源的官网事实、缺的素材——没做的明说，不冒充结论。

## 分册（按需读，不要一次全读）

| 分册 | 何时读 |
|---|---|
| `references/workflow-and-storyboard.md` | 阶段一写故事板前：站点事实表模板、16:9 / 9:16 分镜表、`write_storyboard` 字段映射、品牌色映射到 tokens |
| `references/site-assets.md` | 准备素材时：官网图片 / 图标 / 视频的获取与入镜、无截图工具时的降级路径、版权与真实性口径 |
| `references/motion-recipes.md` | 写逐镜 HTML 时：可抄的 CSS 动画配方、面板叠层、站点视频片段播放、WN 规则速查 |
| `references/sound-and-delivery.md` | 旁白 / BGM / 成片阶段：旁白写法、配乐提示词、`web_render_timeline` 参数与响度闸、交付清单 |
| `references/troubleshooting.md` | 回执报错或画面不对时：症状 → 原因 → 修法 |
